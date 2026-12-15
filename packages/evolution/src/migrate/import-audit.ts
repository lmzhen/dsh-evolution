/** Audit/activity/report/approval/feedback import (C3 D01-D14, B10 executed, §4.7): bounded `legacy.record` events + artifacts; no fabricated events; no dropped user-visible work. */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { sha256Hex } from '../shared/content.ts'
import { domainText } from './store-v2.ts'
import { labelFor, type ImportContext } from './model.ts'
import { clip, toMs } from './model.ts'
import { dirNames, fileNames, readJsonOrNull, readTextOrNull, statKind } from './fsutil.ts'
import { idFor, isRec } from './import-state.ts'

interface RawEvent { seq: number; type: string; at: unknown; data: Record<string, unknown> }

function parseEventFile(ctx: ImportContext, abs: string, label: string): RawEvent[] {
  const par = readJsonOrNull(abs)
  if (par === null || !par.ok || !isRec(par.value) || !Array.isArray(par.value.events)) { if (readTextOrNull(abs) !== null) ctx.b.note('corrupt-legacy-file', label, 'events file is not a readable v1 event log; archived only', label); return [] }
  const out: RawEvent[] = []
  for (const item of par.value.events) {
    if (!isRec(item) || typeof item.seq !== 'number' || !Number.isInteger(item.seq) || item.seq <= 0 || typeof item.type !== 'string') { ctx.b.unmapped(label, 'event-record-invalid', 'record lacks seq/type; kept in legacy only'); continue }
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(item)) if (k !== 'seq' && k !== 'type' && k !== 'at') data[k] = v
    out.push({ seq: item.seq, type: item.type, at: item.at, data })
  }
  return out
}

function importEvents(ctx: ImportContext): void {
  const b = ctx.b, home = ctx.roots.oldRoots.eventsHome, sources: Array<{ abs: string; label: string; rank: number; shadow: boolean }> = []
  const add = (abs: string, rank: number, shadow: boolean): void => { if (statKind(abs) === 'file' && !sources.some((s) => s.abs === abs)) sources.push({ abs, label: labelFor(ctx, abs), rank, shadow }) }
  for (const name of fileNames(home).filter((n) => /^events-\d+\.json$/.test(n)).sort((a, c) => Number(a.match(/\d+/)![0]) - Number(c.match(/\d+/)![0]))) add(join(home, name), 1, false)
  add(join(home, 'evolution', 'events.json'), 2, true); add(join(ctx.roots.evolutionHome, 'evolution', 'events.json'), 2, true); add(join(home, 'events.json'), 3, false)
  const bySeq = new Map<number, { raw: RawEvent; label: string; rank: number }>()
  const stats: Array<{ count: number; shadow: boolean; archive: boolean }> = []
  for (const src of sources) {
    const events = parseEventFile(ctx, src.abs, src.label)
    if (events.length > 0) b.p.hashes[src.label] = sha256Hex(readTextOrNull(src.abs) ?? '')
    stats.push({ count: events.length, shadow: src.shadow, archive: /(^|\/)events-\d+\.json$/.test(src.label) })
    for (const ev of events) {
      if (!['feedback', 'learn', 'usage', 'maintain', 'hard-cap'].includes(ev.type)) b.unmapped(`${src.label}#${ev.seq}`, 'event-type-unknown', `old type="${ev.type}" imported verbatim as legacyType`)
      const ex = bySeq.get(ev.seq)
      if (ex === undefined || src.rank > ex.rank) bySeq.set(ev.seq, { raw: ev, label: src.label, rank: src.rank })
      else if (src.rank === ex.rank && src.label !== ex.label) b.note('event-dup', `seq=${ev.seq}`, `duplicate seq in ${src.label}; kept ${ex.label}`, src.label)
    }
  }
  const ordered = [...bySeq.values()].sort((a, c) => a.raw.seq - c.raw.seq)
  for (const e of ordered) b.record('events', { legacyType: e.raw.type, legacySeq: e.raw.seq, at: e.raw.at ?? null, ...e.raw.data }, toMs(e.raw.at, ctx.now), e.raw.seq)
  const n = ordered.length
  b.p.counts.events = n
  b.p.counts.eventsArchived = stats.filter((s) => s.archive).reduce((a, s) => a + s.count, 0)
  b.p.counts.shadowEvents = stats.filter((s) => s.shadow).reduce((a, s) => a + s.count, 0)
  b.p.counts.eventsDeduped = stats.reduce((a, s) => a + s.count, 0) - n
  b.p.counts.feedbackEvents = ordered.filter((e) => e.raw.type === 'feedback').length
  b.p.counts.hardCapEvents = ordered.filter((e) => e.raw.type === 'hard-cap').length
  if (b.p.counts.shadowEvents > 0) b.note('shadow-events-found', `${b.p.counts.shadowEvents} shadow event(s)`, 'old <EH>/evolution/events.json (hard-cap shadow log) merged into event; 1.0 has no shadow path', 'evolution/evolution/events.json')
  if (sources.length > 0) ctx.data.push({ legacyPath: 'evolution/events.json', target: 'event(type=legacy.record)', action: 'imported', count: n })
}

function importActivity(ctx: ImportContext): void {
  const b = ctx.b, path = join(ctx.roots.evolutionHome, 'activity.json'), raw = readTextOrNull(path)
  if (raw === null) return
  b.p.hashes[labelFor(ctx, path)] = sha256Hex(raw)
  const parsed = readJsonOrNull(path)
  if (parsed === null || !parsed.ok || !isRec(parsed.value)) { b.note('corrupt-legacy-file', labelFor(ctx, path), 'activity.json unreadable; archived only', labelFor(ctx, path)); return }
  const items = Array.isArray(parsed.value.items) ? parsed.value.items : [], reviews = Array.isArray(parsed.value.reviews) ? parsed.value.reviews : []
  b.p.counts.activityVersion = parsed.value.version ?? null
  for (const item of items) { if (!isRec(item)) continue; const at = toMs(item.at, ctx.now); b.record('activity.item', { ...item, at: item.at ?? at }, at); b.p.counts.activityItems += 1 }
  for (const review of reviews) {
    if (!isRec(review)) continue
    const at = toMs(review.at ?? review.finishedAt, ctx.now)
    let payload: Record<string, unknown> = { ...review, at: review.at ?? at }
    if (typeof review.finalText === 'string' && review.finalText.length > 2000) {
      const artifactId = b.artifact('activity-review', JSON.stringify(review, null, 2), at, { reviewId: review.reviewId ?? null, legacyPath: labelFor(ctx, path) })
      payload = { ...payload, finalText: clip(review.finalText, 2000), finalTextChars: review.finalTextChars ?? review.finalText.length, artifactId, finalTextTruncated: true }
    }
    b.record('activity.review', payload, at); b.p.counts.activityReviews += 1
  }
  if (items.length >= 200 || reviews.length >= 200) b.note('activity-cap-reached', `items=${items.length} reviews=${reviews.length}`, 'old activity.json caps at maxItems (default 200); earlier history was already dropped by the old runtime (not fabricated)', labelFor(ctx, path))
  ctx.data.push({ legacyPath: labelFor(ctx, path), target: 'event(type=legacy.record)', action: 'imported', count: items.length + reviews.length })
}

interface ReportEntry { name: string; text: string; source: string; legacyPath: string; mtime: number | null }

function collectReports(ctx: ImportContext): ReportEntry[] {
  const b = ctx.b, byName = new Map<string, ReportEntry>(), dir = join(ctx.roots.evolutionHome, 'reports')
  for (const name of fileNames(dir)) {
    const abs = join(dir, name), text = readTextOrNull(abs)
    if (text === null) continue
    b.p.hashes[labelFor(ctx, abs)] = sha256Hex(text)
    let mtime: number | null = null
    try { mtime = Math.trunc(statSync(abs).mtimeMs) } catch { /* ignore */ }
    byName.set(name, { name, text, source: 'reports', legacyPath: labelFor(ctx, abs), mtime })
  }
  const domain = ctx.store.active && isRec(ctx.store.domains.reports) ? ctx.store.domains.reports : null
  if (domain !== null) for (const [key, value] of Object.entries(domain)) {
    if (typeof value !== 'string') continue
    const name = key.startsWith('reports/') ? key.slice('reports/'.length) : key, disk = byName.get(name)
    if (disk !== undefined && disk.text !== value) b.divergence(`report:${name}`, `domain=${value.length} chars`, `disk=${disk.text.length} chars`, 'domain-wins; stale file archived')
    byName.set(name, { name, text: value, source: disk === undefined ? 'store-v2:reports' : 'store-v2:reports (identical disk copy)', legacyPath: disk === undefined ? `store-v2:reports/${name}` : `store-v2:reports/${name} + ${disk.legacyPath}`, mtime: disk?.mtime ?? null })
  }
  return [...byName.values()].sort((a, c) => a.name.localeCompare(c.name))
}

const kindOf = (name: string): string => name.startsWith('curator-error-') ? 'curator-error' : name.startsWith('curator-') ? 'curator-report' : name.startsWith('merge-') ? 'merge-report' : name.startsWith('maintain-') ? 'maintain-report' : name.startsWith('governance-') ? 'governance-report' : 'report'

function reportTime(entry: ReportEntry, parsed: unknown, fallback: number): number {
  if (isRec(parsed)) for (const k of ['finishedAt', 'endedAt', 'startedAt', 'at', 'createdAt']) {
    const v = parsed[k]
    if (typeof v === 'number' || typeof v === 'string') { const ms = toMs(v, NaN); if (Number.isFinite(ms)) return ms }
  }
  return entry.mtime ?? fallback
}

function importExtract(ctx: ImportContext, entry: ReportEntry, parsed: unknown, at: number): void {
  const b = ctx.b, body = isRec(parsed) ? parsed : {}
  let id = typeof body.id === 'string' && body.id !== '' ? body.id : entry.name.replace(/^extract-proposal-/, '').replace(/\.json$/, '')
  try { id = decodeURIComponent(id) } catch { /* keep encoded */ }
  const status = typeof body.status === 'string' ? body.status : 'proposed', outcome = typeof body.outcome === 'string' ? body.outcome : 'unknown'
  const owner = isRec(body.owner) ? body.owner : null, ownerMode = owner !== null && typeof owner.mode === 'string' ? owner.mode : 'unknown'
  const prov = isRec(body.provenance) ? body.provenance : null, created = prov !== null ? toMs(prov.at, at) : at
  const artifactId = b.artifact('extract-proposal', entry.text, created, { legacyId: id, outcome, status, ownerMode, legacyPath: entry.legacyPath })
  b.p.counts.extractProposals += 1
  const proposalId = idFor('migrated:extract', id)
  if (status === 'proposed' || status === 'previewed') {
    const ownerGap = outcome === 'owner-gap' || ownerMode === 'owner-gap'
    b.proposal({ proposalId, kind: 'extract', planJson: null, applicable: false, reportArtifactId: artifactId, status: 'pending', createdAt: created })
    b.unresolved({ type: 'extract-proposal', id, disposition: 'proposal', note: ownerGap ? 'extract-proposal-converted' : 'extract-proposal-review' })
    b.note(ownerGap ? 'extract-proposal-converted' : 'extract-proposal-review', id, `old extract proposal (status=${status}, outcome=${outcome}, owner=${ownerMode}) → pending proposal applicable=0 + artifact; no executable TxPlan rebuildable safely at G2`, entry.legacyPath)
    ctx.data.push({ legacyPath: entry.legacyPath, target: 'proposal(pending,applicable=0)+artifact+event', action: 'converted', count: 1 })
  } else if (status === 'stale' || status === 'dismissed') {
    b.proposal({ proposalId, kind: 'extract', planJson: null, applicable: false, reportArtifactId: artifactId, status: status === 'stale' ? 'stale' : 'rejected', createdAt: created, reason: status === 'stale' ? 'legacy-stale' : 'legacy-dismissed' })
    ctx.data.push({ legacyPath: entry.legacyPath, target: `proposal(${status === 'stale' ? 'stale' : 'rejected'})+artifact+event`, action: 'converted', count: 1 })
  } else {
    b.conflict(entry.legacyPath, 'extract-status-unknown', `status=${status}; imported as pending applicable=0`)
    b.proposal({ proposalId, kind: 'extract', planJson: null, applicable: false, reportArtifactId: artifactId, status: 'pending', createdAt: created })
    b.unresolved({ type: 'extract-proposal', id, disposition: 'proposal', note: 'extract-proposal-review' })
    b.note('extract-proposal-review', id, `unknown old extract status=${status}; kept as pending applicable=0 + artifact`, entry.legacyPath)
  }
  b.record('report.extract-proposal', { id, status, outcome, ownerMode, artifactId, legacyPath: entry.legacyPath }, created)
}

function importReports(ctx: ImportContext): void {
  const b = ctx.b, entries = collectReports(ctx)
  let reports = 0, curator = 0, merge = 0
  for (const entry of entries) {
    if (!entry.name.endsWith('.json') && !entry.name.endsWith('.md')) { b.unmapped(entry.legacyPath, 'report-file-unknown-kind', 'kept in legacy-0.69 only'); continue }
    let parsed: unknown = null
    if (entry.name.endsWith('.json')) { try { parsed = JSON.parse(entry.text) as unknown } catch { parsed = null } }
    const at = reportTime(entry, parsed, ctx.now)
    if (entry.name.startsWith('extract-proposal-') && entry.name.endsWith('.json')) { importExtract(ctx, entry, parsed, at); reports += 1; continue }
    const kind = kindOf(entry.name)
    const artifactId = b.artifact(kind, entry.text, at, { reportKind: kind, name: entry.name, source: entry.source, legacyPath: entry.legacyPath, ...(isRec(parsed) && typeof parsed.runId === 'string' ? { runId: parsed.runId } : {}), ...(isRec(parsed) && typeof parsed.resultRef === 'string' ? { legacyResultRef: parsed.resultRef } : {}) })
    b.record('report', { reportKind: kind, name: entry.name, artifactId, legacyPath: entry.legacyPath }, at)
    reports += 1
    if (entry.name.endsWith('.json') && kind === 'curator-report') curator += 1
    if (entry.name.endsWith('.json') && kind === 'merge-report') merge += 1
  }
  b.p.counts.reports = reports; b.p.counts.curatorReports = curator; b.p.counts.mergeReports = merge
  if (entries.length > 0) ctx.data.push({ legacyPath: 'evolution/reports', target: 'artifact+event', action: 'imported', count: entries.length })
  if (statKind(join(ctx.roots.evolutionHome, 'reports', '.retention')) === 'file') { b.p.counts.droppedLocks += 1; b.unmapped('evolution/reports/.retention', 'reports-retention-marker-dropped') }
}

function importApprovalExecuted(ctx: ImportContext): void {
  const b = ctx.b, dir = join(ctx.roots.evolutionHome, 'approval', 'executed')
  if (statKind(dir) !== 'dir') return
  const rows = fileNames(dir).map((name) => { let id = name; try { id = decodeURIComponent(name) } catch { /* keep */ } return { id, at: toMs((readTextOrNull(join(dir, name)) ?? '').trim(), ctx.now) } }).sort((a, c) => a.at - c.at || a.id.localeCompare(c.id))
  if (rows.length === 0) return
  const full = JSON.stringify({ schemaVersion: 1, kind: 'approval.executed', entries: rows }, null, 2)
  const artifactId = b.artifact('approval-executed', full, rows[0]?.at ?? ctx.now, { count: rows.length })
  const summary = { count: rows.length, firstAt: rows[0]?.at ?? null, lastAt: rows[rows.length - 1]?.at ?? null, artifactId, sha256: sha256Hex(full) }
  b.meta('approval.executed', JSON.stringify(summary))
  b.record('approval.executed', { count: rows.length, firstAt: summary.firstAt, lastAt: summary.lastAt, artifactId }, rows[rows.length - 1]?.at ?? ctx.now)
  b.p.counts.approvalExecuted = rows.length
  b.note('approval-executed-archived', `${rows.length} executed marker(s)`, `imported as meta approval.executed summary + full-list artifact ${artifactId} (DCR-C3-07); one legacy.record summary event`, 'evolution/approval/executed')
  ctx.data.push({ legacyPath: 'evolution/approval/executed', target: 'artifact+meta(approval.executed)+event', action: 'imported', count: rows.length })
  const root = join(ctx.roots.evolutionHome, 'approval')
  for (const name of dirNames(root)) if (name !== 'executed') b.unmapped(labelFor(ctx, join(root, name)), 'approval-entry-unknown', 'kept in legacy-0.69 only')
}

function importFeedback(ctx: ImportContext): void {
  const b = ctx.b, filePath = ctx.roots.oldRoots.feedbackPath, fileText = readTextOrNull(filePath), domainValue = ctx.store.active ? domainText(ctx.store.domains, 'feedback') : null
  if (fileText !== null) b.p.hashes[labelFor(ctx, filePath)] = sha256Hex(fileText)
  const text = domainValue ?? fileText
  if (text === null) return
  if (domainValue !== null && fileText !== null && fileText !== domainValue) b.divergence('feedback', `domain=${domainValue.length} chars`, `file=${fileText.length} chars`, 'cache: domain wins; feedback events remain the fact source')
  let body: Record<string, unknown> = {}
  try { const p = JSON.parse(text) as unknown; if (isRec(p)) body = p } catch { b.note('corrupt-legacy-file', 'feedback.json', 'unreadable cache', domainValue !== null ? 'store-v2:feedback' : filePath) }
  const lastSeq = typeof body.lastSeq === 'number' ? body.lastSeq : null, artifactId = b.artifact('feedback-cache', text, ctx.now, { lastSeq, legacyPath: domainValue !== null ? 'store-v2:feedback' : filePath })
  b.p.counts.feedbackLastSeq = lastSeq
  b.record('feedback.cache', { lastSeq, skills: isRec(body.skills) ? Object.keys(body.skills).length : 0, sessions: isRec(body.sessions) ? Object.keys(body.sessions).length : 0, artifactId, feedbackEvents: b.p.counts.feedbackEvents ?? 0 }, ctx.now)
  if (lastSeq !== null && b.p.counts.feedbackEvents !== undefined && lastSeq !== b.p.counts.feedbackEvents) b.note('feedback-cache-rebuildable', 'feedback.json', `cache lastSeq=${lastSeq} vs ${String(b.p.counts.feedbackEvents)} imported feedback event(s); feedback events are the fact source, cache kept as artifact only`, domainValue !== null ? 'store-v2:feedback' : filePath)
  ctx.data.push({ legacyPath: domainValue !== null ? 'store-v2:feedback' : filePath, target: 'artifact(feedback-cache)+event', action: 'archived', count: 1 })
}

export function importAudit(ctx: ImportContext): void { importEvents(ctx); importActivity(ctx); importReports(ctx); importApprovalExecuted(ctx); importFeedback(ctx) }
