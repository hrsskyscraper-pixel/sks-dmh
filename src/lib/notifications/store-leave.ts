import { notifyRecipients } from './improvement'
import { getOpsTeamRecipients, type Recipient } from '@/lib/improvements'
import { getLeftNotifyRecipientIds } from '@/lib/settings'
import { createAdminClient } from '@/lib/supabase/admin'
import { fmtJstDate } from '@/lib/store-leave-format'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://sks-dmh.vercel.app'

/** 退職の通知先（設定 → 退職の通知先）。未設定なら運営チームの通知先 */
async function getLeftNotifyRecipients(): Promise<Recipient[]> {
  const ids = await getLeftNotifyRecipientIds()
  if (ids.length > 0) {
    const { data } = await createAdminClient().from('employees').select('id, name, email, line_user_id').eq('status', 'approved').in('id', ids)
    if (data && data.length > 0) return data as Recipient[]
  }
  return getOpsTeamRecipients()
}

/**
 * 店長が退職日を入れた・変えた・取り消したことを、運用管理者（設定の「退職の通知先」）にメールで知らせる。
 * 一括休止に関係なく届ける（件数が少なく、取り違えに気づく手段のため）。LINE には送らない（無料枠を使わない）。
 */
export async function notifyStoreLeave(p: {
  kind: 'set' | 'changed' | 'cancelled'
  leaderName: string
  employeeId: string
  employeeName: string
  storeNames: string[]
  leftAt: string | null
  previousLeftAt: string | null
}) {
  const recipients = await getLeftNotifyRecipients()
  const url = `${APP_URL}/admin/employees/${p.employeeId}`
  const store = p.storeNames.join('・') || '（店舗不明）'
  const head =
    p.kind === 'set' ? '店長が退職日を入れました'
    : p.kind === 'changed' ? '店長が退職日を変えました'
    : '店長が退職日を取り消しました'
  const subject = `【Mission Board】${head}: ${p.employeeName}さん（${store}）`
  const lines = [
    `${p.leaderName}さん（${store} の店長）が、${p.employeeName}さんの${p.kind === 'cancelled' ? '退職日を取り消しました。' : '退職日を入れました。'}`,
    '',
    `対象: ${p.employeeName}さん`,
    `店舗: ${store}`,
    ...(p.kind === 'cancelled'
      ? [`取り消した退職日: ${p.previousLeftAt ? fmtJstDate(p.previousLeftAt) : '—'}`, '', `${p.employeeName}さんは、これまでどおり Mission Board を使えます。`]
      : [
          ...(p.kind === 'changed' && p.previousLeftAt ? [`前の退職日: ${fmtJstDate(p.previousLeftAt)}`] : []),
          `退職日: ${p.leftAt ? fmtJstDate(p.leftAt) : '—'}`,
          '',
          `${p.employeeName}さんは、退職日から Mission Board を使えなくなります（ログインしても入れません）。スキル・申請の記録は残ります。`,
        ]),
    '',
    '違っているときは、下のページの「プロフィールを編集」で退職日を直してください。',
    url,
    '',
    '※ このメールは Mission Board から自動で送っています。届け先は「設定 → 退職の通知先」で変えられます。',
  ]
  await notifyRecipients(recipients, subject, lines.join('\n'), '', { important: true, line: false, category: 'store_leave' })
}
