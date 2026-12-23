'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRealEmployee } from '@/lib/supabase/auth-cache'
import { canAdminister } from '@/lib/permissions'
import { writeAuditLog } from '@/lib/audit'
import { getStoreLeaveContext, validateStoreLeaveDate, STORE_LEAVE_VIA } from '@/lib/store-leave'
import { notifyStoreLeave } from '@/lib/notifications/store-leave'

/**
 * 店長が、自分の店舗のメンバーの退職日を入れる・変える・取り消す（2026-12-23）。
 * 権限の判定は src/lib/store-leave.ts。ログインしている本人（view-as ではなく本人）で判定する。
 * システム管理者も使える（プレビューで店長の画面を見ながら試すため）。
 * 退職日の記録は監査ログ（update_left_at・via=store_leader）に残し、運用管理者にメールで知らせる。
 */
export async function setLeftAtByStoreLeader(employeeId: string, leftAt: string | null): Promise<{ error?: string }> {
  const me = await getRealEmployee()
  if (!me) return { error: '認証エラー' }
  if (typeof employeeId !== 'string' || !/^[0-9a-f-]{36}$/i.test(employeeId)) return { error: '対象が見つかりません' }

  const db = createAdminClient()
  const { data: target } = await db
    .from('employees')
    .select('id, name, role, system_permission, status, left_at, hire_date')
    .eq('id', employeeId)
    .single()
  if (!target) return { error: '対象が見つかりません' }

  const isAdmin = canAdminister(me)
  const ctx = await getStoreLeaveContext(me, target)
  if (!isAdmin && !ctx.allowed) return { error: 'この方の退職日を入れる権限がありません（自分の店舗のメンバーだけです）' }

  const previous = target.left_at ?? null
  // すでに退職日が入っていて、それを入れたのがこの店長でなければ、店長は変えられない（運用管理者が直す）
  if (!isAdmin && previous && !ctx.setByActor) {
    return { error: 'この方の退職日は、ほかの方が入れています。変えるときは運用管理者に頼んでください' }
  }
  if (leftAt === null) {
    if (!previous) return {}
  } else {
    if (typeof leftAt !== 'string') return { error: '退職日を正しく入れてください' }
    const err = validateStoreLeaveDate(leftAt, target.hire_date ?? null)
    if (err) return { error: err }
    if (previous === leftAt) return {}
  }

  const { error } = await db.from('employees').update({ left_at: leftAt }).eq('id', employeeId)
  if (error) {
    console.error('[setLeftAtByStoreLeader]', error)
    return { error: '保存できませんでした' }
  }

  await writeAuditLog({
    action: 'update_left_at',
    actorId: me.id,
    targetId: employeeId,
    details: { from: previous, to: leftAt, via: STORE_LEAVE_VIA, store_ids: ctx.storeIds },
  }).catch(console.error)

  // 店舗名: 管理者がプレビューで使ったときは、対象の方の店舗を引く
  let storeNames = ctx.storeNames
  if (storeNames.length === 0) {
    const { data: rows } = await db.from('team_members').select('teams!inner(name, type)').eq('employee_id', employeeId).eq('teams.type', 'store')
    storeNames = ((rows ?? []) as unknown as Array<{ teams: { name: string } | { name: string }[] }>)
      .map(r => (Array.isArray(r.teams) ? r.teams[0]?.name : r.teams?.name))
      .filter((x): x is string => !!x)
  }

  await notifyStoreLeave({
    kind: leftAt === null ? 'cancelled' : previous ? 'changed' : 'set',
    leaderName: me.name,
    employeeId,
    employeeName: target.name,
    storeNames,
    leftAt,
    previousLeftAt: previous,
  }).catch(e => console.error('[notifyStoreLeave]', e))

  revalidatePath(`/admin/employees/${employeeId}`)
  return {}
}
