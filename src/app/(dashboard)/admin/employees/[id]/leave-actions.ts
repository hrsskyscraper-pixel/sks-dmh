'use server'

import { revalidatePath } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRealEmployee } from '@/lib/supabase/auth-cache'
import { canAdminister } from '@/lib/permissions'
import { getStoreLeaveContext, validateStoreLeaveDate, countStoreLeaveToday, STORE_LEAVE_VIA, STORE_LEAVE_DAILY_LIMIT } from '@/lib/store-leave'
import { notifyStoreLeave } from '@/lib/notifications/store-leave'

/**
 * 店長が、自分の店舗のメンバーの退職日を入れる・変える・取り消す（2026-12-23）。
 * 権限の判定は src/lib/store-leave.ts。ログインしている本人（view-as ではなく本人）で判定する。
 * システム管理者も使える（プレビューで店長の画面を見ながら試すため）。そのときの記録は via=admin、メールも「システム管理者が」になる。
 * 退職日の記録は監査ログ（update_left_at）に残し、運用管理者にメールで知らせる。記録を書けなければ、退職日も元に戻す。
 *
 * 戻り値の notified: メールを送った相手の数（0 なら、届け先のメールが見つからなかった）
 */
export async function setLeftAtByStoreLeader(employeeId: string, leftAt: string | null): Promise<{ error?: string; notified?: number }> {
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

  // 1日の回数の上限（通知メールの連打で送信枠を使い切らないように）
  if (!isAdmin && (await countStoreLeaveToday(me.id)) >= STORE_LEAVE_DAILY_LIMIT) {
    return { error: `退職日を入れる・取り消すのは、1日に${STORE_LEAVE_DAILY_LIMIT}回までです。続きは運用管理者に頼んでください` }
  }

  // 読んだときの値から変わっていなければ書く（同時にほかの人が変えていたら上書きしない）
  let upd = db.from('employees').update({ left_at: leftAt }).eq('id', employeeId)
  upd = previous === null ? upd.is('left_at', null) : upd.eq('left_at', previous)
  const { data: updated, error } = await upd.select('id')
  if (error) {
    console.error('[setLeftAtByStoreLeader]', error)
    return { error: '保存できませんでした' }
  }
  if (!updated || updated.length === 0) {
    return { error: 'ちょうど同じときに、ほかの方がこの方の退職日を変えました。画面を開き直して確かめてください' }
  }

  const via = isAdmin ? 'admin' : STORE_LEAVE_VIA
  const { error: auditError } = await db.from('admin_audit_log').insert({
    action: 'update_left_at',
    actor_id: me.id,
    target_id: employeeId,
    details: { from: previous, to: leftAt, via, store_ids: ctx.storeIds },
  })
  if (auditError) {
    // 記録が無いと、誰が入れたか追えず、店長が取り消せなくなる。退職日を元に戻して、やり直してもらう
    console.error('[setLeftAtByStoreLeader] audit', auditError)
    let undo = db.from('employees').update({ left_at: previous }).eq('id', employeeId)
    undo = leftAt === null ? undo.is('left_at', null) : undo.eq('left_at', leftAt)
    await undo.then(({ error: e }) => { if (e) console.error('[setLeftAtByStoreLeader] undo', e) }, console.error)
    return { error: '記録を残せなかったので、保存を取りやめました。時間をおいてもう一度お試しください' }
  }

  // 店舗名: 管理者が使ったときは、対象の方の店舗を引く
  let storeNames = ctx.storeNames
  if (storeNames.length === 0) {
    const { data: rows } = await db.from('team_members').select('teams!inner(name, type)').eq('employee_id', employeeId).eq('teams.type', 'store')
    storeNames = ((rows ?? []) as unknown as Array<{ teams: { name: string } | { name: string }[] }>)
      .map(r => (Array.isArray(r.teams) ? r.teams[0]?.name : r.teams?.name))
      .filter((x): x is string => !!x)
  }

  let notified = 0
  try {
    const res = await notifyStoreLeave({
      kind: leftAt === null ? 'cancelled' : previous ? 'changed' : 'set',
      by: isAdmin ? 'admin' : 'store_leader',
      leaderName: me.name,
      employeeId,
      employeeName: target.name,
      storeNames,
      leftAt,
      previousLeftAt: previous,
    })
    notified = res.emailCount
  } catch (e) {
    console.error('[notifyStoreLeave]', e)
  }

  revalidatePath(`/admin/employees/${employeeId}`)
  return { notified }
}
