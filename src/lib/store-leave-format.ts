/** 'YYYY-MM-DD' を「2026/12/23（水）」の形にする（日付だけなので、タイムゾーンで日がずれない） */
export function fmtJstDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return ymd
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  const w = '日月火水木金土'[d.getUTCDay()]
  return `${+m[1]}/${+m[2]}/${+m[3]}（${w}）`
}
