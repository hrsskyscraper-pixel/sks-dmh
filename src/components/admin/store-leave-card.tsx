'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { setLeftAtByStoreLeader } from '@/app/(dashboard)/admin/employees/[id]/leave-actions'
import { fmtJstDate } from '@/lib/store-leave-format'

/**
 * 店長が、自分の店舗のメンバーの退職日を入れて止める（2026-12-23）。
 * 「削除」ではなく退職日を入れる。その日から本人は使えなくなり、記録は残る。入れると運用管理者に知らせが届く。
 * 取り消し・変更は、その退職日を入れた店長本人だけ（ほかの人が入れた日は、運用管理者に頼む）。
 */
export function StoreLeaveCard({ employeeId, employeeName, storeNames, leftAt, canChange, minDate, maxDate, today, notifyLabel }: {
  employeeId: string
  employeeName: string
  storeNames: string[]
  leftAt: string | null
  /** いまの退職日を、この店長が入れたか（システム管理者は、いつでも true） */
  canChange: boolean
  minDate: string
  maxDate: string
  today: string
  /** 知らせが届く相手の呼び名（例: 原島 愛里さん） */
  notifyLabel: string
}) {
  const router = useRouter()
  const [date, setDate] = useState(leftAt ?? '')
  const [confirm, setConfirm] = useState<null | 'set' | 'cancel'>(null)
  const [pending, setPending] = useState(false)
  const store = storeNames.join('・')
  const stopped = !!leftAt && leftAt <= today

  const run = async (value: string | null) => {
    setPending(true)
    try {
      const { error, notified } = await setLeftAtByStoreLeader(employeeId, value)
      if (error) { toast.error(error); return }
      const done = value ? `${employeeName}さんの退職日を入れました。` : `${employeeName}さんの退職日を取り消しました。`
      if (notified && notified > 0) toast.success(`${done}${notifyLabel}にメールで知らせました`)
      else toast.warning(`${done}知らせのメールは送れませんでした。運用管理者に直接伝えてください`)
      setConfirm(null)
      router.refresh()
    } finally {
      setPending(false)
    }
  }

  const dateOk = !!date && date >= minDate && date <= maxDate && date !== leftAt
  const willStopNow = !!date && date <= today

  return (
    <div className="rounded-xl border border-rose-200 bg-white p-4 space-y-3">
      <div className="flex items-start gap-3">
        <div className="w-9 h-9 rounded-lg bg-rose-50 flex items-center justify-center flex-shrink-0">
          <UserX className="w-5 h-5 text-rose-600" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-800">退職した方を止める（店長）</p>
          <p className="text-xs text-gray-500 leading-relaxed">
            {store} のメンバーが退職したら、退職日を入れてください。その日から、この方は Mission Board を使えなくなります。
            スキル・申請の記録は残ります。入れると、{notifyLabel}にメールで知らせが届きます。
          </p>
        </div>
      </div>

      {leftAt && (
        <p className={`text-xs rounded-md px-3 py-2 ${stopped ? 'bg-gray-100 text-gray-700' : 'bg-amber-50 text-amber-900'}`}>
          退職日: <span className="font-semibold">{fmtJstDate(leftAt)}</span>
          {stopped ? '（止まっています）' : '（この日から止まります）'}
        </p>
      )}

      {(!leftAt || canChange) ? (
        <div className="space-y-2">
          <label className="block text-xs font-medium text-gray-600" htmlFor="store-leave-date">{leftAt ? '退職日を変える' : '退職日'}</label>
          <div className="flex gap-2">
            <Input id="store-leave-date" type="date" value={date} min={minDate} max={maxDate} onChange={e => setDate(e.target.value)} className="h-9 text-sm flex-1" disabled={pending} />
            <Button size="sm" className="h-9 bg-rose-600 hover:bg-rose-700 text-white" disabled={!dateOk || pending} onClick={() => setConfirm('set')}>
              {leftAt ? '変える' : '退職日を入れる'}
            </Button>
          </div>
          {leftAt && canChange && (
            <button type="button" className="text-xs text-gray-500 underline hover:text-gray-700 disabled:opacity-50" disabled={pending} onClick={() => setConfirm('cancel')}>
              退職日を取り消す（間違えたとき）
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-gray-500">この退職日は、ほかの方（運用管理者など）が入れています。変えるときは運用管理者に頼んでください。</p>
      )}

      <ConfirmDialog
        open={confirm === 'set'}
        onOpenChange={o => { if (!pending && !o) setConfirm(null) }}
        title={`${employeeName}さんの退職日を入れますか`}
        confirmLabel={willStopNow ? '退職日を入れて止める' : '退職日を入れる'}
        destructive
        onConfirm={() => run(date)}
        pending={pending}
      >
        <p>{employeeName}さん（{store}）の退職日を <span className="font-semibold">{date ? fmtJstDate(date) : ''}</span> にします。</p>
        <p>{willStopNow ? 'すぐに' : 'その日から'}、{employeeName}さんはログインしても Mission Board を使えなくなります。</p>
        <p className="text-gray-500">スキル・申請の記録は残ります。{notifyLabel}にメールで知らせが届きます。間違えたときは、ここから取り消せます。</p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'cancel'}
        onOpenChange={o => { if (!pending && !o) setConfirm(null) }}
        title={`${employeeName}さんの退職日を取り消しますか`}
        confirmLabel="退職日を取り消す"
        onConfirm={() => run(null)}
        pending={pending}
      >
        <p>{employeeName}さんは、これまでどおり Mission Board を使えるようになります。</p>
        <p className="text-gray-500">{notifyLabel}にメールで知らせが届きます。</p>
      </ConfirmDialog>
    </div>
  )
}
