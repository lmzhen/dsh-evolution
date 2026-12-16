/**
 * Localize fixed server-produced detail strings (QA-05). Report fields such as doctor facts,
 * health signal notes and the curator run summary are language-neutral payload text; the UI
 * must show the reader's language for the known phrases and pass unknown text through unchanged.
 */
import { translate, type Lang } from './i18n/index.ts'

/** Doctor/diagnostics facts & runtime rows: map known English detail forms to catalog copy. */
export function localizeDiagnosticDetail(lang: Lang, kind: 'fact' | 'runtime', key: string, detail: string): string {
  if (kind === 'runtime' && key === 'diagnostics') {
    const m = /^(\d+) diagnostic entry\(ies\)$/.exec(detail)
    if (m !== null) return translate(lang, 'server.diagEntries', { n: Number(m[1]) })
  }
  if (kind === 'runtime' && key === 'host' && detail === 'platform runtime version is not exposed through public APIs') {
    return translate(lang, 'server.hostVersionUnknown')
  }
  if (kind === 'fact' && key === 'lock' && detail === 'home.lock is held by this process; lock diagnosis is not exposed by the public kernel API') {
    return translate(lang, 'server.lockHeld')
  }
  if (kind === 'fact' && key === 'capabilities') {
    const m = /^(\d+) rows declared: (.*)$/.exec(detail)
    if (m !== null) return translate(lang, 'server.rowsDeclared', { n: Number(m[1]), rows: m[2] ?? '' })
  }
  if (kind === 'fact' && key === 'dirty') {
    const m = /^(\d+) dirty path\(s\)$/.exec(detail)
    if (m !== null) return translate(lang, 'server.dirtyPaths', { n: Number(m[1]) })
  }
  return detail
}

/** Health/probe signal detail notes: known fixed notes are localized; other text is kept. */
export function localizeHealthDetail(lang: Lang, detail: string): string {
  if (detail === 'usage window status missing') return translate(lang, 'server.usageWindowMissing')
  return detail
}

/** Curator run ack message (`完成：stale 0，归档 0，待批 0，合并 0，失败 0。`) -> localized sentence. */
export function localizeCuratorRunMessage(lang: Lang, text: string): string {
  const m = /^完成：stale (\d+)，归档 (\d+)，待批 (\d+)，合并 (\d+)，失败 (\d+)。$/.exec(text.trim())
  if (m === null) return text
  return translate(lang, 'curator.run.resultSummary', {
    stale: Number(m[1]), archived: Number(m[2]), pending: Number(m[3]), consolidated: Number(m[4]), failed: Number(m[5]),
  })
}

/** Curator `lastSummary` (`run: stale:0 archived:0 pending:0 consolidated:0 failed:0`) -> localized sentence. */
export function localizeCuratorSummary(lang: Lang, text: string): string {
  const m = /^run: stale:(\d+) archived:(\d+) pending:(\d+) consolidated:(\d+) failed:(\d+)$/.exec(text.trim())
  if (m === null) return text
  return translate(lang, 'curator.lastSummary.run', {
    stale: Number(m[1]), archived: Number(m[2]), pending: Number(m[3]), consolidated: Number(m[4]), failed: Number(m[5]),
  })
}
