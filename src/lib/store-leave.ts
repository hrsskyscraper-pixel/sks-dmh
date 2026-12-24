import { createAdminClient } from '@/lib/supabase/admin'
import { canAdminister, canApprove, getSystemPermission } from '@/lib/permissions'
import { todayJst } from '@/lib/left'

/**
 * 店長が、自分の店舗のメンバーの退職日を入れて止める（2026-12-23 原島さん依頼）。
 *
 * - 止められるのは「自分がリーダーをしている店舗」に、メンバーとして所属している方だけ。
 * - 相手はメンバー権限（training_member）の方だけ。リーダー・運用管理者・開発者は止められない。
 * - 自分自身は止められない。どこかのチームのリーダー（team_managers）をしている方も止められない。
 * - その店舗の店長（自分を含む）が足したメンバーは止められない（他店舗の方を足してから止める、を防ぐ。2026-12-23 点検）。
 * - 店長として入れる・変える・取り消すのは、1日に STORE_LEAVE_DAILY_LIMIT 回まで（通知メールの連打を防ぐ）。
 * - 取り消し・変更は、その退職日を店長として入れた本人だけ（ほかの人が入れた日は、運用管理者が直す）。
 * - システム管理者（運用管理者・開発者）は、プロフィールの編集でいつでも直せる。この仕組みでも同じことができる。
 *
 * 退職日は「削除」ではない。その日から本人はログインしても使えなくなり、記録（スキル・申請）は残る。
 */

export const STORE_LEAVE_VIA = 'store_leader'

/** 入れられる退職日の幅（今日から何日前〜何日後まで） */
export const STORE_LEAVE_PAST_DAYS = 365
export const STORE_LEAVE_FUTURE_DAYS = 183
/** 店長1人が、24時間に入れる・変える・取り消すできる回数 */
export const STORE_LEAVE_DAILY_LIMIT = 10
/** left_at を変える記録（どれかが最後なら、その記録が「いまの退職日を入れた記録」） */
export const LEFT_AT_AUDIT_ACTIONS = ['update_left_at', 'roster_review_apply', 'roster_import']

type Perm = Parameters<typeof getSystemPermission>[0]
type Actor = NonNullable<Perm> & { id: string }

export interface StoreLeaveContext {
  /** 店長として止められるか（システム管理者は false。管理者はプロフィールの編集で直す） */
  allowed: boolean
  /** 対象の方がメンバーとして所属している、自分がリーダーの店舗の名前 */
  storeNames: string[]
  storeIds: string[]
  /** いまの退職日を、この店長が入れたか（取り消し・変更できるか） */
  setByActor: boolean
}

function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function storeLeaveDateRange(): { min: string; max: string } {
  const today = todayJst()
  return { min: addDays(today, -STORE_LEAVE_PAST_DAYS), max: addDays(today, STORE_LEAVE_FUTURE_DAYS) }
}

/** 退職日の形と幅を確かめる。だめならエラーの文を返す */
export function validateStoreLeaveDate(date: string, hireDate: string | null): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00Z`).getTime())) return '退職日を正しく入れてください'
  const { min, max } = storeLeaveDateRange()
  if (date < min) return '1年より前の退職日は、運用管理者に頼んでください'
  if (date > max) return '退職日は、半年先までの日付にしてください'
  if (hireDate && date < hireDate) return `入社日（${hireDate}）より前の日付です`
  return null
}

/**
 * actor が target を店長として止められるか。
 * target の情報は呼ぶ側で取っておく（system_permission・status）。
 */
export async function getStoreLeaveContext(
  actor: Actor,
  target: { id: string; role?: string | null; system_permission?: string | null; status: string; left_at?: string | null },
): Promise<StoreLeaveContext> {
  const none: StoreLeaveContext = { allowed: false, storeNames: [], storeIds: [], setByActor: false }
  if (canAdminister(actor) || !canApprove(actor)) return none
  if (actor.id === target.id) return none
  if (target.status !== 'approved') return none
  if (getSystemPermission(target as Perm) !== 'training_member') return none

  const db = createAdminClient()
  const { data: myTeams } = await db.from('team_managers').select('team_id, teams!inner(id, name, type)').eq('employee_id', actor.id).eq('teams.type', 'store')
  const myStores = new Map<string, string>()
  for (const r of (myTeams ?? []) as unknown as Array<{ team_id: string; teams: { id: string; name: string } | { id: string; name: string }[] }>) {
    const t = Array.isArray(r.teams) ? r.teams[0] : r.teams
    if (t) myStores.set(t.id, t.name)
  }
  if (myStores.size === 0) return none
  const { data: rows } = await db.from('team_members').select('team_id').eq('employee_id', target.id).in('team_id', [...myStores.keys()])
  let storeIds = [...new Set((rows ?? []).map(r => r.team_id))]
  if (storeIds.length === 0) return none

  const [{ data: mgrRows }, { data: addRows }, { data: storeMgrs }] = await Promise.all([
    // リーダーをしている方は止めない（メンバー権限のままの店舗リーダーも含む）
    db.from('team_managers').select('team_id').eq('employee_id', target.id).limit(1),
    // その店舗にこの方を足した記録
    db.from('team_change_requests').select('team_id, requested_by')
      .eq('request_type', 'add_member').in('team_id', storeIds)
      .eq('payload->>employee_id', target.id),
    db.from('team_managers').select('team_id, employee_id').in('team_id', storeIds),
  ])
  if ((mgrRows?.length ?? 0) > 0) return none
  // その店舗の店長（だれでも）が足したメンバーは、店長からは止めない（店長2人で組んで、他店舗の方を足して止める、も防ぐ）。
  // 運用管理者が足した方は、これまでどおり止められる
  const mgrKey = new Set((storeMgrs ?? []).map(r => `${r.team_id}:${r.employee_id}`))
  const addedTeams = new Set((addRows ?? []).filter(r => r.requested_by && (r.requested_by === actor.id || mgrKey.has(`${r.team_id}:${r.requested_by}`))).map(r => r.team_id))
  storeIds = storeIds.filter(id => !addedTeams.has(id))
  if (storeIds.length === 0) return none

  let setByActor = false
  if (target.left_at) {
    // いまの退職日を入れた記録（left_at を変えた最後の記録。名簿の取り込み・在職者の確認も含む）が、この店長によるものか
    const { data: last } = await db
      .from('admin_audit_log')
      .select('actor_id, details')
      .in('action', LEFT_AT_AUDIT_ACTIONS)
      .eq('target_id', target.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const d = (last?.details ?? {}) as { to?: unknown; via?: string }
    setByActor = !!last && last.actor_id === actor.id && d.via === STORE_LEAVE_VIA && d.to === target.left_at
  }
  return { allowed: true, storeNames: storeIds.map(id => myStores.get(id)!).filter(Boolean), storeIds, setByActor }
}

/** この店長が、この24時間に店長として入れた・変えた・取り消した回数 */
export async function countStoreLeaveToday(actorId: string): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await createAdminClient()
    .from('admin_audit_log')
    .select('id', { count: 'exact', head: true })
    .eq('action', 'update_left_at').eq('actor_id', actorId).eq('details->>via', STORE_LEAVE_VIA)
    .gte('created_at', since)
  return count ?? 0
}
