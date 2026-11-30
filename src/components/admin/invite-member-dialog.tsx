'use client'

import { useState, useMemo, useTransition, useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { Mail, Check, Copy, Link as LinkIcon, Send, Eye, Ban } from 'lucide-react'
import { CertRingAvatar } from '@/components/ui/cert-ring-avatar'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { createInvitation, createInvitationLink, type InvitationDelivery, listTeamShareLinks, revokeInviteLink } from '@/app/invite/actions'
import type { Employee } from '@/types/database'
import { NewcomerIssueNotice } from './newcomer-issue-notice'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  teamId: string
  teamName: string
  inviterName: string
  candidates: Employee[]
  /** true: リーダーとして招待 / false: メンバーとして招待 */
  asManager?: boolean
  /** 運用管理者（アカウントを発行できる）なら true。新しく入る方の案内の行き先が変わる */
  canIssueAccounts?: boolean
}

export function InviteMemberDialog({ open, onOpenChange, teamId, teamName, inviterName, candidates, asManager = false, canIssueAccounts = false }: Props) {
  const joinLabel = asManager ? 'リーダー' : 'メンバー'
  const [mode, setMode] = useState<'member' | 'link'>('member')

  // 共通
  const [message, setMessage] = useState('')
  const [isPending, startTransition] = useTransition()

  // メンバー指定モード
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [sentInviteUrl, setSentInviteUrl] = useState<string | null>(null)
  const [delivery, setDelivery] = useState<InvitationDelivery | null>(null)

  // リンク発行モード
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null)

  // 現在有効な共有リンク一覧（再利用可能リンク）
  type ShareLink = { id: string; asManager: boolean; createdAt: string; expiresAt: string }
  const [activeLinks, setActiveLinks] = useState<ShareLink[]>([])
  const [confirmingRevokeId, setConfirmingRevokeId] = useState<string | null>(null)

  const loadLinks = useCallback(async () => {
    const res = await listTeamShareLinks(teamId)
    if (!res.error) setActiveLinks(res.links ?? [])
  }, [teamId])

  useEffect(() => {
    if (open && mode === 'link') loadLinks()
  }, [open, mode, loadLinks])

  const handleRevoke = (id: string) => {
    startTransition(async () => {
      const res = await revokeInviteLink(id)
      if (res.error) { toast.error(res.error); return }
      toast.success('リンクを無効化しました')
      setConfirmingRevokeId(null)
      await loadLinks()
    })
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return candidates
    return candidates.filter(c =>
      c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)
    )
  }, [candidates, search])

  const selected = candidates.find(c => c.id === selectedId) ?? null

  const reset = () => {
    setSelectedId(null)
    setMessage('')
    setSearch('')
    setSentInviteUrl(null)
    setDelivery(null)
    setGeneratedUrl(null)
    setConfirmingRevokeId(null)
    setMode('member')
  }

  const handleSubmitMember = () => {
    if (!selectedId) return
    startTransition(async () => {
      const res = await createInvitation({
        teamId,
        targetEmployeeId: selectedId,
        customMessage: message.trim() || undefined,
        asManager,
      })
      if (res.error) {
        toast.error(res.error)
        return
      }
      const url = `${window.location.origin}/invite/${res.invitationId}`
      setSentInviteUrl(url)
      setDelivery(res.delivery ?? null)
      const d = res.delivery
      if (!d || d.mail === 'sent' || d.line === 'sent') toast.success(`${selected?.name}さんに招待を送信しました`)
      else toast.warning('招待を作成しました（通知は送っていません。招待URLを直接お渡しください）')
    })
  }

  const handleGenerateLink = () => {
    startTransition(async () => {
      const res = await createInvitationLink({
        teamId,
        customMessage: message.trim() || undefined,
        asManager,
      })
      if (res.error) {
        toast.error(res.error)
        return
      }
      const url = `${window.location.origin}/invite/${res.invitationId}`
      setGeneratedUrl(url)
      toast.success('招待リンクを発行しました')
      loadLinks()
    })
  }

  const copy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`${label}をコピーしました`)
    } catch {
      toast.error('コピーに失敗しました')
    }
  }

  // LINE公式のShare URL: モバイルはLINEアプリ、デスクトップはLINE Webで開く
  const openLineShare = (text: string) => {
    const shareUrl = `https://line.me/R/msg/text/?${encodeURIComponent(text)}`
    window.open(shareUrl, '_blank', 'noopener,noreferrer')
  }

  // LINE等にコピペするための案内文
  // URLに ?openExternalBrowser=1 を付けると、LINE等で開かれても外部ブラウザ（Safari/Chrome）で開く
  const appendLineOpenExternal = (url: string) => {
    const separator = url.includes('?') ? '&' : '?'
    return `${url}${separator}openExternalBrowser=1`
  }
  const buildShareText = (url: string) => {
    const externalUrl = appendLineOpenExternal(url)
    const lines = [
      `${inviterName}さんから、以下のチームへの${asManager ? 'リーダー' : 'メンバー'}参加依頼です。`,
      '内容をご確認の上、下記の招待リンクから参加手続きをお願いします。',
      '',
      `■ 参加先: ${teamName}（${joinLabel}として参加）`,
      '',
    ]
    if (message.trim()) {
      lines.push('■ メッセージ', message.trim(), '')
    }
    lines.push('■ 参加方法', '下記のリンクを開き、Googleアカウントでログインしてください。', '※ すでに Mission Board を使っている方向けのリンクです。はじめて使う方は、このリンクでは参加できません。店長か運用管理者に「アカウントの発行」を頼んでください（あなた専用のリンクが届きます）。', '', '▼ 参加する（ウェルカムページ）', externalUrl)
    return lines.join('\n')
  }

  return (
    <Dialog open={open} onOpenChange={v => { onOpenChange(v); if (!v) reset() }}>
      <DialogContent className="max-w-sm max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base flex items-center gap-2">
            <Mail className="w-4 h-4 text-orange-500" />
            「{teamName}」に{joinLabel}として招待
          </DialogTitle>
        </DialogHeader>

        {/* ==== 送信/発行完了画面 ==== */}
        {sentInviteUrl ? (
          <div className="space-y-3">
            {(() => {
              const d = delivery
              const mailSent = !d || d.mail === 'sent'
              const lineSent = !!d && d.line === 'sent'
              const anySent = mailSent || lineSent
              const mailReason =
                d?.mail === 'paused' ? 'メール通知が一括休止中のため'
                  : d?.mail === 'unconfigured' ? 'この環境ではメール送信が設定されていないため'
                    : d?.mail === 'none' ? 'メールアドレスが未登録のため'
                      : d?.mail === 'failed' ? 'メールの送信に失敗したため'
                        : ''
              return (
                <>
                  <div className={`flex items-center gap-2 rounded-lg px-3 py-2 ${anySent ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
                    <Check className="w-4 h-4" />
                    <span className="text-sm">{anySent ? '招待を送信しました' : '招待を作成しました（通知は送っていません）'}</span>
                  </div>
                  <div className="text-xs text-gray-600 space-y-1">
                    {mailSent && <p>{selected?.name}さんにメールで参加依頼をお送りしました。</p>}
                    {!mailSent && (
                      <p className="text-amber-800">
                        {mailReason}、<span className="font-semibold">招待メールは送っていません</span>。
                        {d?.mail === 'paused' && (d.canResumeMail
                          ? '再開は 設定 → メール通知 から。'
                          : 'メール通知の再開は運用管理者が行います。急ぐときは運用管理者にご連絡ください。')}
                      </p>
                    )}
                    {lineSent && <p>LINE には届いています。</p>}
                    {d?.line === 'paused' && <p className="text-amber-800">LINE通知も一括休止中のため送っていません{d.canResumeMail ? '（設定 → LINE通知 から再開できます）' : ''}。</p>}
                    {d?.line === 'failed' && <p className="text-amber-800">LINE の送信に失敗しました。</p>}
                    {!anySent && (
                      <p className="font-medium text-gray-800">下の招待URLをコピーして、LINE などで {selected?.name}さんに直接お渡しください。</p>
                    )}
                  </div>
                </>
              )
            })()}
            <div className="border border-gray-200 rounded-lg p-2 bg-gray-50">
              <p className="text-[10px] text-gray-500 mb-1">招待URL</p>
              <div className="flex items-center gap-2">
                <code className="text-[11px] text-gray-700 break-all flex-1">{sentInviteUrl}</code>
                <Button size="sm" variant="outline" className="h-7 px-2 flex-shrink-0" onClick={() => copy(sentInviteUrl, 'URL')}>
                  <Copy className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </div>
        ) : generatedUrl ? (
          <div className="space-y-3">
            <div className="flex items-center gap-2 bg-emerald-50 text-emerald-700 rounded-lg px-3 py-2">
              <Check className="w-4 h-4" />
              <span className="text-sm">招待リンクを発行しました</span>
            </div>
            <p className="text-xs text-gray-600">
              下記の「案内文をコピー」で本文ごと LINE 等に貼り付けて送信できます。
            </p>

            <div className="border border-gray-200 rounded-lg p-2 bg-gray-50">
              <p className="text-[10px] text-gray-500 mb-1">招待URL</p>
              <div className="flex items-center gap-2">
                <code className="text-[11px] text-gray-700 break-all flex-1">{generatedUrl}</code>
                <Button size="sm" variant="outline" className="h-7 px-2 flex-shrink-0" onClick={() => copy(generatedUrl, 'URL')}>
                  <Copy className="w-3 h-3" />
                </Button>
              </div>
            </div>

            <div className="border border-orange-200 rounded-lg p-2 bg-orange-50">
              <p className="text-[10px] text-orange-600 font-medium mb-1">LINE等に送る案内文</p>
              <pre className="text-[11px] text-gray-700 whitespace-pre-wrap break-all mb-2">{buildShareText(generatedUrl)}</pre>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  className="h-8 text-xs bg-emerald-500 hover:bg-emerald-600"
                  onClick={() => openLineShare(buildShareText(generatedUrl))}
                >
                  <Send className="w-3 h-3 mr-1" />LINEで送る
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => copy(buildShareText(generatedUrl), '案内文')}
                >
                  <Copy className="w-3 h-3 mr-1" />コピー
                </Button>
              </div>
            </div>
          </div>
        ) : (
          /* ==== 入力画面 ==== */
          <div className="space-y-3">
          <NewcomerIssueNotice canIssue={canIssueAccounts} />
          <Tabs value={mode} onValueChange={v => setMode(v as 'member' | 'link')}>
            <TabsList className="grid grid-cols-2 w-full">
              <TabsTrigger value="member" className="text-xs">
                <Mail className="w-3 h-3 mr-1" />メンバーに送る
              </TabsTrigger>
              <TabsTrigger value="link" className="text-xs">
                <LinkIcon className="w-3 h-3 mr-1" />リンクを発行
              </TabsTrigger>
            </TabsList>

            <TabsContent value="member" className="space-y-3 mt-3">
              <div>
                <p className="text-xs font-medium text-gray-600 mb-1.5">招待先メンバー（登録済みの人）</p>
                <Input
                  type="text"
                  placeholder="名前 または メールで検索"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="h-9 text-sm mb-2"
                />
                <div className="border border-gray-200 rounded-lg overflow-y-auto max-h-48 divide-y divide-gray-100">
                  {filtered.length === 0 && (
                    <p className="text-xs text-gray-400 text-center py-4">該当するメンバーがいません</p>
                  )}
                  {filtered.map(emp => {
                    const isSelected = selectedId === emp.id
                    return (
                      <label
                        key={emp.id}
                        className={`flex items-center gap-3 px-3 py-2 cursor-pointer transition-colors ${
                          isSelected ? 'bg-orange-50' : 'hover:bg-gray-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="invite-target"
                          checked={isSelected}
                          onChange={() => setSelectedId(emp.id)}
                          className="accent-orange-500"
                        />
                        <CertRingAvatar employeeId={emp.id} src={emp.avatar_url} name={emp.name} size={24} className="flex-shrink-0" fallbackClassName="bg-orange-200 text-orange-700" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-gray-800 truncate">{emp.name}</p>
                          {emp.email && <p className="text-[10px] text-gray-500 truncate">{emp.email}</p>}
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

              <div>
                <p className="text-xs font-medium text-gray-600 mb-1.5">メッセージ（任意）</p>
                <Textarea
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  placeholder="例）〇〇習得カリキュラムで一緒に働きましょう！"
                  rows={3}
                  className="text-sm"
                />
              </div>
            </TabsContent>

            <TabsContent value="link" className="space-y-3 mt-3">
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-2.5 text-xs text-blue-700 space-y-1">
                <p className="font-medium">LINE等で送る招待リンクを発行します</p>
                <p className="text-[11px]">
                  すでに Mission Board のアカウントがある方が、リンクを開いてログインすると、このチームに参加できます（承認不要）。
                </p>
                <p className="text-[11px]">
                  このリンクは<span className="font-medium">複数人が使えます</span>。
                  同じ店舗・チームに入る方みんなに、同じリンクを配ってOKです（30日間有効）。
                </p>
              </div>

              <div>
                <p className="text-xs font-medium text-gray-600 mb-1.5">メッセージ（任意）</p>
                <Textarea
                  value={message}
                  onChange={e => setMessage(e.target.value)}
                  placeholder="例）〇〇習得カリキュラムで一緒に働きましょう！"
                  rows={3}
                  className="text-sm"
                />
              </div>

              {activeLinks.length > 0 && (
                <div className="space-y-2 border-t border-gray-100 pt-3">
                  <p className="text-xs font-medium text-gray-600">現在有効な共有リンク</p>
                  <p className="text-[11px] text-gray-400">
                    漏れた・配り直したい時は「無効化」で停止できます（既に参加済みの方には影響しません）。
                  </p>
                  {activeLinks.map(l => {
                    const url = appendLineOpenExternal(`${window.location.origin}/invite/${l.id}`)
                    return (
                      <div key={l.id} className="border border-gray-200 rounded-lg p-2 space-y-1.5">
                        <p className="text-[11px] text-gray-500">
                          {l.asManager ? 'リーダー' : 'メンバー'}用 ・ {new Date(l.createdAt).toLocaleDateString('ja-JP')}発行
                        </p>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => copy(url, '招待リンク')}
                          >
                            <Copy className="w-3 h-3 mr-1" />コピー
                          </Button>
                          {confirmingRevokeId === l.id ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2 text-[11px] bg-red-600 hover:bg-red-700"
                                disabled={isPending}
                                onClick={() => handleRevoke(l.id)}
                              >
                                無効化する
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setConfirmingRevokeId(null)}
                              >
                                やめる
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px] text-red-600 hover:bg-red-50"
                              onClick={() => setConfirmingRevokeId(l.id)}
                            >
                              <Ban className="w-3 h-3 mr-1" />無効化
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </TabsContent>
          </Tabs>
          </div>
        )}

        <DialogFooter>
          {sentInviteUrl || generatedUrl ? (
            <div className="w-full space-y-2">
              <Button
                variant="outline"
                onClick={() => {
                  const base = sentInviteUrl || generatedUrl!
                  const previewUrl = `${base}${base.includes('?') ? '&' : '?'}preview=1`
                  window.open(previewUrl, '_blank', 'noopener,noreferrer')
                }}
                className="w-full border-blue-200 text-blue-600 hover:bg-blue-50"
              >
                <Eye className="w-4 h-4 mr-1" />
                ウェルカムページを確認する
              </Button>
              <Button onClick={() => onOpenChange(false)} className="w-full">閉じる</Button>
            </div>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>
                キャンセル
              </Button>
              {mode === 'member' ? (
                <Button
                  onClick={handleSubmitMember}
                  disabled={!selectedId || isPending}
                  className="bg-orange-500 hover:bg-orange-600"
                >
                  {isPending ? '送信中...' : '招待を送信'}
                </Button>
              ) : (
                <Button
                  onClick={handleGenerateLink}
                  disabled={isPending}
                  className="bg-orange-500 hover:bg-orange-600"
                >
                  {isPending ? '発行中...' : 'リンクを発行'}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
