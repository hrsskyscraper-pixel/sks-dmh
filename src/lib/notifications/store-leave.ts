import { notifyRecipients } from './improvement'
import { getOpsTeamRecipients, type Recipient } from '@/lib/improvements'
import { getLeftNotifyRecipientIds } from '@/lib/settings'
import { createAdminClient } from '@/lib/supabase/admin'
import { fmtJstDate } from '@/lib/store-leave-format'
import { notLeftFilter } from '@/lib/left'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://sks-dmh.vercel.app'

/**
 * 設定「退職の通知先」に選ばれていて、いまも運用管理者・開発者で、退職していない方。
 * 保存のときにも確かめているが、あとで権限が変わった・退職した方には送らない。
 */
export async function getConfiguredLeftNotifyRecipients(): Promise<Recipient[]> {
  const ids = await getLeftNotifyRecipientIds()
  if (ids.length === 0) return []
  const { data } = await createAdminClient()
    .from('employees').select('id, name, email, line_user_id')
    .eq('status', 'approved').in('id', ids).in('system_permission', ['ops_admin', 'developer']).or(notLeftFilter())
  return (data ?? []) as Recipient[]
}

/** 退職の通知先（設定 → 退職の通知先）。未設定なら運営チームの通知先 */
async function getLeftNotifyRecipients(): Promise<Recipient[]> {
  const configured = await getConfiguredLeftNotifyRecipients()
  if (configured.length > 0) return configured
  return getOpsTeamRecipients()
}

/** メールに入れる名前: 改行・制御文字を除き、長さを切る（氏名に文や URL を入れて誘導されないように） */
function clean(s: string, max = 40): string {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/https?:\/\/\S*/gi, '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max)}…` : t
}

/**
 * 店長が退職日を入れた・変えた・取り消したことを、運用管理者（設定の「退職の通知先」）にメールで知らせる。
 * 一括休止に関係なく届ける（件数が少なく、取り違えに気づく手段のため）。LINE には送らない（無料枠を使わない）。
 */
export async function notifyStoreLeave(p: {
  kind: 'set' | 'changed' | 'cancelled'
  /** 店長として（store_leader）か、システム管理者が使ったか（admin） */
  by: 'store_leader' | 'admin'
  leaderName: string
  employeeId: string
  employeeName: string
  storeNames: string[]
  leftAt: string | null
  previousLeftAt: string | null
}): Promise<{ emailCount: number }> {
  const recipients = await getLeftNotifyRecipients()
  const emailCount = new Set(recipients.map(r => r.email).filter(Boolean)).size
  const url = `${APP_URL}/admin/employees/${p.employeeId}`
  const store = p.storeNames.map(n => clean(n)).join('・') || '（店舗不明）'
  const employeeName = clean(p.employeeName)
  const who = p.by === 'admin' ? 'システム管理者' : '店長'
  const verb = p.kind === 'set' ? '退職日を入れました' : p.kind === 'changed' ? '退職日を変えました' : '退職日を取り消しました'
  const subject = `【Mission Board】${who}が${verb}: ${employeeName}さん（${store}）`
  const lines = [
    `${clean(p.leaderName)}さん（${p.by === 'admin' ? 'システム管理者' : `${store} の店長`}）が、${employeeName}さんの${verb}。`,
    '',
    `対象: ${employeeName}さん`,
    `店舗: ${store}`,
    ...(p.kind === 'cancelled'
      ? [`取り消した退職日: ${p.previousLeftAt ? fmtJstDate(p.previousLeftAt) : '—'}`, '', `${employeeName}さんは、これまでどおり Mission Board を使えます。`]
      : [
          ...(p.kind === 'changed' && p.previousLeftAt ? [`前の退職日: ${fmtJstDate(p.previousLeftAt)}`] : []),
          `退職日: ${p.leftAt ? fmtJstDate(p.leftAt) : '—'}`,
          '',
          `${employeeName}さんは、退職日から Mission Board を使えなくなります（ログインしても入れません）。スキル・申請の記録は残ります。`,
        ]),
    '',
    '違っているときは、下のページの「プロフィールを編集」で退職日を直してください。',
    url,
    '',
    '※ このメールは Mission Board から自動で送っています。届け先は「設定 → 退職の通知先」で変えられます。',
  ]
  if (emailCount === 0) return { emailCount: 0 }
  await notifyRecipients(recipients, subject, lines.join('\n'), '', { important: true, line: false, category: 'store_leave' })
  return { emailCount }
}
