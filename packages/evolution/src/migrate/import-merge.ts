/** Merge-family import (C3 B13-B20, §4.2/§4.3): rows → cancelled proposal + artifact + note (never replayed; fuse staging stays in legacy, 1.0 merge builder absent at G2); skipped → meta; run-meta/reconcile/legacy state → artifacts+events; receipts/undo archived. */
import { join } from 'node:path'
import { sha256Hex } from '../shared/content.ts'
import { domainText } from './store-v2.ts'
import { labelFor, type ImportContext } from './model.ts'
import { dirNames, fileNames, readJsonOrNull, readTextOrNull, statKind } from './fsutil.ts'
import { idFor, isRec } from './import-state.ts'
import { toMs } from './model.ts'

function mergeDoc(ctx: ImportContext): { value: Record<string, unknown> | null; source: string } | null {
  const b = ctx.b, diskPath = join(ctx.roots.evolutionHome, 'merge', 'merge-state.json'), diskText = readTextOrNull(diskPath)
  if (diskText !== null) b.p.hashes[labelFor(ctx, diskPath)] = sha256Hex(diskText)
  const domainValue = ctx.store.active ? domainText(ctx.store.domains, 'merge') : null, raw = domainValue ?? diskText
  if (raw === null) return null
  if (domainValue !== null && diskText !== null && diskText !== domainValue) b.divergence('merge', `domain=${domainValue.length} chars`, `disk=${diskText.length} chars`, 'domain-wins; stale file archived')
  let value: Record<string, unknown> | null = null
  try { const p = JSON.parse(raw) as unknown; if (isRec(p)) value = p } catch { b.note('corrupt-legacy-file', 'merge-state.json', 'not valid JSON', 'merge/merge-state.json') }
  return { value, source: domainValue !== null ? 'store-v2:merge' : 'merge/merge-state.json' }
}

function importRows(ctx: ImportContext, doc: { value: Record<string, unknown> | null; source: string }): void {
  const b = ctx.b
  if (doc.value === null) return
  if (doc.value.schemaVersion !== 4) b.note('corrupt-legacy-file', 'merge-state.json', `unexpected schemaVersion ${String(doc.value.schemaVersion)} (expected 4); rows best-effort`, doc.source)
  const skipped: Record<string, unknown>[] = []
  for (const rawRow of Array.isArray(doc.value.rows) ? doc.value.rows : []) {
    if (!isRec(rawRow)) { b.unmapped(doc.source, 'merge-row-invalid', 'non-object row kept in legacy only'); continue }
    const id = typeof rawRow.id === 'string' && rawRow.id !== '' ? rawRow.id : `row-${b.p.counts.mergeRows}`, state = typeof rawRow.state === 'string' ? rawRow.state : 'unknown', pairKey = typeof rawRow.pairKey === 'string' ? rawRow.pairKey : '', at = toMs(rawRow.updatedAt ?? rawRow.createdAt, ctx.now)
    b.p.counts.mergeRows += 1
    if (state === 'skipped') { skipped.push(rawRow); b.record('merge.row', { id, state, pairKey, reason: rawRow.reason ?? null, skipSource: rawRow.skipSource ?? null }, at); continue }
    let code = 'merge-row-not-replayable', detail = `state=${state}`
    if (state === 'pending') { code = 'merge-pending-not-authored'; detail = `pending target=${String(rawRow.target ?? '?')}; not authored; user can re-evaluate in 1.0` }
    else if (state === 'approved') { code = 'merge-approved-not-authored'; detail = `approved target=${String(rawRow.target ?? '?')}; no authored staging to replay` }
    else if (state === 'fuse') {
      const ref = typeof rawRow.stagingRef === 'string' ? rawRow.stagingRef : '', dir = ref === '' ? '' : join(ctx.roots.evolutionHome, 'merge', 'runs', ref), manifest = dir === '' ? null : readJsonOrNull(join(dir, 'manifest.json'))
      if (dir !== '' && statKind(dir) === 'dir' && statKind(join(dir, '.stage')) === 'file' && manifest !== null && manifest.ok) { code = 'merge-staging-archived'; detail = `fuse staging=${ref} readable; 1.0 merge TxPlan builder absent at G2 → staging archived, row cancelled (no auto-commit)` }
      else { code = 'merge-fuse-staging-missing'; detail = `fuse staging=${ref || '(none)'} missing/incomplete; cancelled, old files archived` }
    } else if (state === 'verify') detail = `verify sub=${String(rawRow.verifySubState ?? '?')}; screening only, no authored content`
    else if (!['pending', 'approved', 'fuse'].includes(state)) b.conflict(`${doc.source}#rows/${id}`, 'merge-row-state-unknown', `state=${state}`)
    const artifactId = b.artifact('merge-row', JSON.stringify(rawRow, null, 2), at, { legacyId: id, state, pairKey })
    b.proposal({ proposalId: idFor('migrated:merge', id), kind: 'merge', planJson: null, applicable: false, reportArtifactId: artifactId, status: 'cancelled', createdAt: at, reason: code })
    b.record('merge.row', { id, state, pairKey, artifactId, note: code, target: rawRow.target ?? null, runId: rawRow.runId ?? null }, at)
    b.note(code, id, detail, `${doc.source}#rows/${id}`)
    b.unresolved({ type: 'merge-row', id, disposition: 'cancelled', note: code })
    ctx.data.push({ legacyPath: `${doc.source}#rows/${id}`, target: 'proposal(cancelled)+artifact+event', action: 'converted', count: 1 })
  }
  if (skipped.length > 0) { b.meta('merge.legacy_skipped', JSON.stringify({ source: doc.source, rows: skipped })); b.note('merge-row-not-replayable', `${skipped.length} skipped row(s)`, 'old skipped rows preserved in meta merge.legacy_skipped as reference only; 1.0 pre-screen does not inherit them', doc.source) }
  const pre1b = isRec(doc.value.pre1b) ? doc.value.pre1b : null, ref = pre1b !== null && typeof pre1b.backupRef === 'string' ? pre1b.backupRef : null
  const exists = ref !== null && statKind(join(ctx.roots.evolutionHome, 'merge', '.backup', 'pre-1b', ref)) === 'dir'
  b.record('merge.pre1b', { backupRef: ref, at: pre1b?.at ?? null, backupExists: exists, backupMissing: doc.value.backupMissing === true }, ctx.now)
  if (doc.value.backupMissing === true || (ref !== null && !exists)) b.note('merge-pre1b-backup-missing', ref ?? 'pre1b', 'old pre-1b backup manifest/dir missing; rows imported without the historical backup (not fabricated)', `${doc.source}#pre1b`)
  if (doc.value.backupMissing === true) b.p.counts.mergeBackupMissing = 1
  if (doc.value.migration !== undefined) b.record('merge.migration-meta', { migration: doc.value.migration }, ctx.now)
}

function importRunMeta(ctx: ImportContext): void {
  const b = ctx.b, merged = new Map<string, { text: string; source: string }>(), domain = ctx.store.active && isRec(ctx.store.domains.mergeMeta) ? ctx.store.domains.mergeMeta : null
  if (domain !== null) for (const [k, v] of Object.entries(domain)) if (typeof v === 'string') merged.set(k, { text: v, source: 'store-v2:mergeMeta' })
  const diskDir = join(ctx.roots.evolutionHome, 'merge', 'run-meta')
  for (const name of fileNames(diskDir)) {
    if (!name.endsWith('.json')) continue
    const text = readTextOrNull(join(diskDir, name))
    if (text === null) continue
    b.p.hashes[labelFor(ctx, join(diskDir, name))] = sha256Hex(text)
    if (!merged.has(`merge/run-meta/${name}`)) merged.set(`merge/run-meta/${name}`, { text, source: 'merge/run-meta' })
  }
  let count = 0
  for (const [key, entry] of [...merged.entries()].sort(([a], [c]) => a.localeCompare(c))) {
    const runId = key.split('/').pop()?.replace(/\.json$/, '') ?? key
    let value: Record<string, unknown> = {}
    try { const p = JSON.parse(entry.text) as unknown; if (isRec(p)) value = p } catch { b.note('corrupt-legacy-file', key, 'run-meta not valid JSON; archived as artifact only', key) }
    const at = toMs(value.createdAt ?? value.updatedAt, ctx.now), artifactId = b.artifact('merge-run-meta', entry.text, at, { runId, legacyPath: key }), reportRef = typeof value.reportRef === 'string' ? value.reportRef : null
    b.record('merge.run-meta', { runId, artifactId, source: entry.source, phase: value.phase ?? null, stopReason: value.stopReason ?? null, reportRef, legacyReportRef: reportRef }, at); count += 1
  }
  b.p.counts.runMeta = count
  if (count > 0) ctx.data.push({ legacyPath: 'merge/run-meta', target: 'artifact+event', action: 'imported', count })
}

function importReconcile(ctx: ImportContext): void {
  const b = ctx.b, path = join(ctx.roots.evolutionHome, 'merge', 'reconcile.json'), raw = readTextOrNull(path)
  if (raw === null) return
  b.p.hashes[labelFor(ctx, path)] = sha256Hex(raw)
  const parsed = readJsonOrNull(path), v = parsed !== null && parsed.ok && isRec(parsed.value) ? parsed.value : {}, state = typeof v.state === 'string' ? v.state : 'unknown', actions = Array.isArray(v.actions) ? v.actions.length : 0
  const artifactId = b.artifact('merge-reconcile', raw, ctx.now, { state, actions })
  b.record('merge.reconcile', { artifactId, state, actions }, ctx.now)
  if (state !== 'ok' || actions > 0) { b.note('merge-reconcile-not-ok', 'merge/reconcile.json', `state=${state}, actions=${actions}; old converge actions not replayed`, 'evolution/merge/reconcile.json'); b.unresolved({ type: 'merge-reconcile', id: 'reconcile', disposition: 'report', note: 'merge-reconcile-not-ok' }) }
  ctx.data.push({ legacyPath: 'evolution/merge/reconcile.json', target: 'artifact+event', action: 'imported', count: 1 })
}

function allFiles(dir: string): string[] {
  const out: string[] = []
  const visit = (d: string): void => { for (const n of dirNames(d)) { const f = join(d, n), k = statKind(f); if (k === 'dir') visit(f); else if (k === 'file') out.push(f) } }
  if (statKind(dir) === 'dir') visit(dir)
  return out
}

function importLeftovers(ctx: ImportContext): void {
  const b = ctx.b, mergeRoot = join(ctx.roots.evolutionHome, 'merge')
  if (statKind(mergeRoot) !== 'dir') return
  for (const name of ['merge-state.v2.bak.json', 'merge-state.migration.json', 'merge-state.migration.report.json', 'merge-state.quarantine.json']) {
    const path = join(mergeRoot, name), raw = readTextOrNull(path)
    if (raw === null) continue
    b.p.hashes[labelFor(ctx, path)] = sha256Hex(raw)
    const parsed = readJsonOrNull(path), artifactId = b.artifact('merge-legacy-state', raw, ctx.now, { file: name, legacyPath: labelFor(ctx, path) })
    b.p.counts.mergeLegacyFiles = Number(b.p.counts.mergeLegacyFiles ?? 0) + 1
    const rows = name === 'merge-state.quarantine.json' && parsed !== null && parsed.ok ? (Array.isArray(parsed.value) ? parsed.value.length : isRec(parsed.value) && Array.isArray(parsed.value.rows) ? parsed.value.rows.length : 0) : 0
    b.record('merge.legacy-state', { file: name, artifactId, ...(name === 'merge-state.quarantine.json' ? { quarantineRows: rows } : {}) }, ctx.now)
    if (rows > 0) { b.unmapped(labelFor(ctx, path), 'merge-quarantine-rows', `${rows} quarantined row(s) preserved verbatim as artifact; not imported`); b.note('merge-quarantine-found', name, `${rows} quarantined merge rows archived; see artifact ${artifactId}`, labelFor(ctx, path)) }
    ctx.data.push({ legacyPath: labelFor(ctx, path), target: 'artifact+legacy-0.69', action: 'archived', count: 1 })
  }
  for (const name of dirNames(join(mergeRoot, 'runs'))) {
    if (name.startsWith('.')) continue
    b.note('merge-staging-archived', name, `old merge staging run archived in legacy-0.69; partial=${dirNames(join(mergeRoot, 'runs', name)).some((n) => n.endsWith('.partial'))}; never auto-committed`, `evolution/merge/runs/${name}`)
    ctx.data.push({ legacyPath: `evolution/merge/runs/${name}`, target: 'legacy-0.69', action: 'archived', count: 1 })
  }
  const claims = statKind(join(mergeRoot, 'claims')) === 'dir' ? fileNames(join(mergeRoot, 'claims')) : []
  b.p.counts.droppedLocks += claims.length
  if (claims.length > 0) b.record('merge.claims-dropped', { count: claims.length }, ctx.now)
  const artifacts: Record<string, number> = {}
  for (const rel of ['receipts', 'unit-receipts', 'units', 'undo-receipts']) artifacts[rel] = allFiles(join(mergeRoot, rel)).length
  const undoJournals = statKind(join(mergeRoot, 'undo-journal')) === 'dir' ? fileNames(join(mergeRoot, 'undo-journal')).filter((n) => n.endsWith('.json')) : []
  artifacts['undo-journal'] = undoJournals.length
  for (const name of undoJournals) {
    const runKey = name.replace(/\.json$/, '')
    if ((statKind(join(mergeRoot, 'undo-receipts', runKey)) === 'dir' ? fileNames(join(mergeRoot, 'undo-receipts', runKey)) : []).length === 0) {
      b.unresolved({ type: 'unit', id: `undo-journal:${name}`, disposition: 'archive', note: 'unsettled-unit-archived' })
      b.note('unsettled-unit-archived', `undo-journal:${name}`, 'undo journal has no terminal undo receipt; old unit recovery is not replayed (CS-08)', `evolution/merge/undo-journal/${name}`)
    }
  }
  if (statKind(join(mergeRoot, 'unit-index.json')) === 'file') artifacts['unit-index.json'] = 1
  if (Object.values(artifacts).some((n) => n > 0)) { b.p.counts.mergeReceipts = artifacts; b.record('merge.receipts-archived', artifacts, ctx.now); ctx.data.push({ legacyPath: 'evolution/merge/{receipts,unit-*,undo-*}', target: 'legacy-0.69', action: 'archived', count: Object.values(artifacts).reduce((a, c) => a + c, 0) }) }
  const owners = statKind(join(mergeRoot, 'run-owners')) === 'dir' ? fileNames(join(mergeRoot, 'run-owners')).filter((n) => n.endsWith('.json')) : []
  b.p.counts.runOwners = owners.length
  if (owners.length > 0) b.record('run-owners-dropped', { count: owners.length }, ctx.now)
}

export function importMerge(ctx: ImportContext): void {
  const doc = mergeDoc(ctx)
  if (doc !== null) { importRows(ctx, doc); ctx.data.push({ legacyPath: doc.source, target: 'artifact+proposal(cancelled)+meta(merge.legacy_skipped)', action: 'converted', count: ctx.b.p.counts.mergeRows }) }
  importRunMeta(ctx); importReconcile(ctx); importLeftovers(ctx)
}
