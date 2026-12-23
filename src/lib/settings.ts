import { createAdminClient } from '@/lib/supabase/admin'
import type { Json } from '@/types/database'
import { notLeftFilter } from '@/lib/left'

/**
 * アプリ全体の設定（app_settings テーブル）の読み書き。
 *
 * app_settings は RLS で service-role 専用にしているため、必ず admin client 経由で扱う。
 * 更新はサーバーアクション側でロールチェックを済ませてから呼ぶこと。
 *
 * キー:
 * - email_notifications_enabled : メール通知の一括スイッチ（既定 true）
 * - line_notifications_enabled  : LINE 通知の一括スイッチ（既定 true）。2026-09-20 追加。
 *   LINE の無料枠（月200通）は毎月リセットされ、上限までは届き超えた分は失敗する。
 *   「月初だけ届く」状態を避けるため、メールと同じく明示的に止められるようにした。
 * - ops_team_recipient_ids      : 改善提案・Q&A の通知を「一括休止に関係なく」届ける運営チームの社員ID配列。
 *   未設定なら 運用管理者＋開発者 を宛先にする（従来どおり）。
 * - left_notify_recipient_ids   : 店長が退職日を入れた・取り消したときの通知先の社員ID配列（2026-12-23）。
 *   未設定なら運営チームの通知先（ops_team_recipient_ids → 運用管理者＋開発者）。
 */

export const EMAIL_NOTIFICATIONS_ENABLED = 'email_notifications_enabled'
export const LINE_NOTIFICATIONS_ENABLED = 'line_notifications_enabled'
export const OPS_TEAM_RECIPIENT_IDS = 'ops_team_recipient_ids'
/** Q&A の投稿を非表示にできる社員ID配列（2026-10-21 原島さん確定 A-8） */
export const QA_MODERATOR_IDS = 'qa_moderator_ids'
/** 店長が退職日を入れた（止めた・取り消した）ときの通知先（2026-12-23 追加）。未設定なら運営チームの通知先 */
export const LEFT_NOTIFY_RECIPIENT_IDS = 'left_notify_recipient_ids'
/** 級ごとの上がる金額（円）。キーは社内資格名（2026-10-22 原島さん確定 A-5。メイトさんご本人の演出にだけ出す） */
export const GRADE_WAGE_UPS = 'grade_wage_ups'

/** 管理者の申請（B-④-3。2026-10-23 原島さん確定）: 対象の役職ID配列と、その申請を承認する社員ID配列 */
export const SENIOR_REVIEW_ROLE_IDS = 'senior_review_role_ids'
export const SENIOR_REVIEW_APPROVER_IDS = 'senior_review_approver_ids'

export type SettingMeta ={ updatedBy: string | null; updatedAt: string | null }

/**
 * 真偽の設定を読む。既定は「有効」。行が無い場合・取得に失敗した場合も有効として扱う（fail-open）。
 * 一時的なDBエラーで招待メール等が黙って消えるほうが害が大きいため。失敗時は必ずログに残す。
 */
async function getBoolSetting(key: string): Promise<boolean> {
  try {
    const db = createAdminClient()
    const { data, error } = await db.from('app_settings').select('value').eq('key', key).maybeSingle()
    if (error) {
      console.error(`[設定] ${key} の取得に失敗（有効として続行）:`, error.message)
      return true
    }
    if (!data) return true
    return data.value !== false
  } catch (e) {
    console.error(`[設定] ${key} の取得に失敗（有効として続行）:`, e)
    return true
  }
}

async function setSetting(key: string, value: Json, actorId: string): Promise<{ error?: string }> {
  const db = createAdminClient()
  const { error } = await db
    .from('app_settings')
    .upsert({ key, value, updated_by: actorId, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return { error: error.message }
  return {}
}

async function getSettingRow(key: string): Promise<{ value: unknown; updatedBy: string | null; updatedAt: string | null } | null> {
  try {
    const db = createAdminClient()
    const { data } = await db.from('app_settings').select('value, updated_by, updated_at').eq('key', key).maybeSingle()
    if (!data) return null
    let updatedBy: string | null = null
    if (data.updated_by) {
      const { data: emp } = await db.from('employees').select('name').eq('id', data.updated_by).maybeSingle()
      updatedBy = emp?.name ?? null
    }
    return { value: data.value, updatedBy, updatedAt: data.updated_at }
  } catch (e) {
    console.error(`[設定] ${key} の取得に失敗:`, e)
    return null
  }
}

// ---------- メール ----------
export const isEmailNotificationsEnabled = () => getBoolSetting(EMAIL_NOTIFICATIONS_ENABLED)
export const setEmailNotificationsEnabled = (enabled: boolean, actorId: string) => setSetting(EMAIL_NOTIFICATIONS_ENABLED, enabled, actorId)
export async function getEmailNotificationsSetting(): Promise<{ enabled: boolean } & SettingMeta> {
  const row = await getSettingRow(EMAIL_NOTIFICATIONS_ENABLED)
  return row ? { enabled: row.value !== false, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : { enabled: true, updatedBy: null, updatedAt: null }
}

// ---------- LINE ----------
export const isLineNotificationsEnabled = () => getBoolSetting(LINE_NOTIFICATIONS_ENABLED)
export const setLineNotificationsEnabled = (enabled: boolean, actorId: string) => setSetting(LINE_NOTIFICATIONS_ENABLED, enabled, actorId)
export async function getLineNotificationsSetting(): Promise<{ enabled: boolean } & SettingMeta> {
  const row = await getSettingRow(LINE_NOTIFICATIONS_ENABLED)
  return row ? { enabled: row.value !== false, updatedBy: row.updatedBy, updatedAt: row.updatedAt } : { enabled: true, updatedBy: null, updatedAt: null }
}

// ---------- 運営チームの通知先（改善提案・Q&A） ----------
export async function getOpsTeamRecipientIds(): Promise<string[]> {
  const row = await getSettingRow(OPS_TEAM_RECIPIENT_IDS)
  const v = row?.value
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}
export const setOpsTeamRecipientIds = (ids: string[], actorId: string) => setSetting(OPS_TEAM_RECIPIENT_IDS, ids, actorId)
export async function getOpsTeamRecipientSetting(): Promise<{ ids: string[] } & SettingMeta> {
  const row = await getSettingRow(OPS_TEAM_RECIPIENT_IDS)
  const v = row?.value
  return { ids: Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [], updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null }
}

// ---------- Q&A の投稿を非表示にできる人 ----------
export async function getQaModeratorIds(): Promise<string[]> {
  const row = await getSettingRow(QA_MODERATOR_IDS)
  const v = row?.value
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}
export const setQaModeratorIds = (ids: string[], actorId: string) => setSetting(QA_MODERATOR_IDS, ids, actorId)
export async function getQaModeratorSetting(): Promise<{ ids: string[] } & SettingMeta> {
  const row = await getSettingRow(QA_MODERATOR_IDS)
  const v = row?.value
  return { ids: Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [], updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null }
}

// ---------- 店長が退職日を入れたときの通知先 ----------
export async function getLeftNotifyRecipientIds(): Promise<string[]> {
  const row = await getSettingRow(LEFT_NOTIFY_RECIPIENT_IDS)
  const v = row?.value
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}
export const setLeftNotifyRecipientIds = (ids: string[], actorId: string) => setSetting(LEFT_NOTIFY_RECIPIENT_IDS, ids, actorId)
export async function getLeftNotifySetting(): Promise<{ ids: string[] } & SettingMeta> {
  const row = await getSettingRow(LEFT_NOTIFY_RECIPIENT_IDS)
  const v = row?.value
  return { ids: Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [], updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null }
}

// ---------- 管理者（MG・AC・課長）の申請を承認する人 ----------
async function getIdArraySetting(key: string): Promise<{ ids: string[] } & SettingMeta> {
  const row = await getSettingRow(key)
  const v = row?.value
  return { ids: Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [], updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null }
}
const idArray = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/**
 * 対象の役職と承認する人（承認の可否に使う）。active は両方とも選ばれているとき（未設定のあいだは、これまでどおりの承認範囲）。
 * 承認する人は、読むたびに「承認済みの運用管理者・開発者で、退職日を迎えていない人」だけに絞る（あとで権限を下げた人を残さない）。
 * 読み取りに失敗したら例外にする（制限が黙って外れないように。表示だけに使うなら getSeniorReviewOrInactive）。
 */
export async function getSeniorReview(): Promise<{ roleIds: string[]; approverIds: string[]; active: boolean }> {
  const db = createAdminClient()
  const { data, error } = await db.from('app_settings').select('key, value').in('key', [SENIOR_REVIEW_ROLE_IDS, SENIOR_REVIEW_APPROVER_IDS])
  if (error) throw new Error(`管理者の申請の設定の取得に失敗: ${error.message}`)
  const roleIds = idArray(data?.find(r => r.key === SENIOR_REVIEW_ROLE_IDS)?.value)
  const saved = idArray(data?.find(r => r.key === SENIOR_REVIEW_APPROVER_IDS)?.value)
  let approverIds: string[] = []
  if (saved.length > 0) {
    const { data: emps, error: empErr } = await db.from('employees').select('id')
      .in('id', saved).eq('status', 'approved').in('system_permission', ['ops_admin', 'developer']).or(notLeftFilter())
    if (empErr) throw new Error(`管理者の申請を承認する人の取得に失敗: ${empErr.message}`)
    approverIds = saved.filter(id => (emps ?? []).some(e => e.id === id))
  }
  return { roleIds, approverIds, active: roleIds.length > 0 && approverIds.length > 0 }
}
/** 件数の表示など、承認の可否に使わないところ向け。読めないときは「未設定」として続ける */
export async function getSeniorReviewOrInactive(): Promise<{ roleIds: string[]; approverIds: string[]; active: boolean }> {
  try {
    return await getSeniorReview()
  } catch (e) {
    console.error('[設定] 管理者の申請の設定の取得に失敗（表示は未設定として続行）:', e)
    return { roleIds: [], approverIds: [], active: false }
  }
}
export async function getSeniorReviewSetting(): Promise<{ roleIds: string[]; approverIds: string[] } & SettingMeta> {
  const [roles, approvers] = await Promise.all([getIdArraySetting(SENIOR_REVIEW_ROLE_IDS), getIdArraySetting(SENIOR_REVIEW_APPROVER_IDS)])
  const later = (roles.updatedAt ?? '') > (approvers.updatedAt ?? '') ? roles : approvers
  return { roleIds: roles.ids, approverIds: approvers.ids, updatedBy: later.updatedBy, updatedAt: later.updatedAt }
}
/** 2つのキーを1回の書き込みで保存する（片方だけ新しくなる食い違いを残さない） */
export async function setSeniorReview(roleIds: string[], approverIds: string[], actorId: string): Promise<{ error?: string }> {
  const db = createAdminClient()
  const at = new Date().toISOString()
  const { error } = await db.from('app_settings').upsert([
    { key: SENIOR_REVIEW_ROLE_IDS, value: roleIds, updated_by: actorId, updated_at: at },
    { key: SENIOR_REVIEW_APPROVER_IDS, value: approverIds, updated_by: actorId, updated_at: at },
  ], { onConflict: 'key' })
  if (error) return { error: error.message }
  return {}
}

// ---------- 級ごとの上がる金額（時給アップの演出） ----------
/** 社内資格名 → 上がる金額（円）。名前は全角・半角を揃えて突き合わせる（normalizeCertName） */
export async function getGradeWageUps(): Promise<Record<string, number>> {
  const row = await getSettingRow(GRADE_WAGE_UPS)
  const v = row?.value
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.round(n)
  }
  return out
}
export const setGradeWageUps = (map: Record<string, number>, actorId: string) => setSetting(GRADE_WAGE_UPS, map, actorId)
export async function getGradeWageUpSetting(): Promise<{ map: Record<string, number> } & SettingMeta> {
  const row = await getSettingRow(GRADE_WAGE_UPS)
  return { map: await getGradeWageUps(), updatedBy: row?.updatedBy ?? null, updatedAt: row?.updatedAt ?? null }
}
