import Link from 'next/link'
import { AlertTriangle, ArrowRight } from 'lucide-react'

/**
 * 招待リンクを作る画面のいちばん上に出す「新しく入る方は、こちらではありません」の案内（2026-11-30）。
 * 新しく入る方（まだアカウントの無い方）は招待リンクでは参加できない（2026-10-27〜）。
 * 2026-11-29、運用管理者がチーム招待リンクを新しく入る方へ送り、本人が「招待を開けませんでした」で止まったため、
 * リンクを作る前に気づけるよう、発行の画面への入口を先に出す。
 * 運用管理者には「アカウントの発行」、それ以外（リーダー）には「発行の依頼」へ案内する。
 */
export function NewcomerIssueNotice({ canIssue }: { canIssue: boolean }) {
  const href = canIssue ? '/admin/account-issue' : '/account-request'
  return (
    <div className="border-2 border-amber-300 bg-amber-50 rounded-lg p-2.5 space-y-1.5">
      <p className="text-xs font-bold text-amber-900 flex items-start gap-1.5">
        <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-amber-600" />
        新しく入る方ですか？
      </p>
      <p className="text-[11px] text-amber-900 leading-relaxed">
        はじめて Mission Board を使う方は、招待リンクでは参加できません。
        {canIssue
          ? '「アカウントの発行」で発行し、表示される本人専用のリンクを送ってください。'
          : '運用管理者にアカウントの発行を依頼してください。発行されると、本人専用のリンクが届きます。'}
      </p>
      <Link
        href={href}
        className="flex items-center justify-center gap-1 w-full h-8 rounded-md bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
      >
        {canIssue ? 'アカウントの発行へ' : 'アカウントの発行を依頼する'}
        <ArrowRight className="w-3.5 h-3.5" />
      </Link>
      <p className="text-[10px] text-amber-800">招待リンクは、すでに Mission Board を使っている方が、別の店舗・チームに入る・リーダーになるときに使います。</p>
    </div>
  )
}
