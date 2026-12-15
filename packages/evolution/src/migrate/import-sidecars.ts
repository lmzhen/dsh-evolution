/** Legacy sidecars (C3 A06/A07/A09/A12-A15, §4.3): `.history`, `.mutations.json`, `.root-migration.json`, `.backups`, three unit layouts, leases. History = content(history)+artifact(index)+legacy_map; units archived only, unsettled → unresolved + note. */
import { join } from 'node:path'
import { sha256Hex } from '../shared/content.ts'
import type { ImportContext } from './ctx.ts'
import { decodeUtf8, dirNames, fileNames, readBytesOrNull, readJsonOrNull, readTextOrNull, statKind, walkFiles } from './fsutil.ts'

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function importHistory(ctx: ImportContext, root: string, label: string): void {
  const b = ctx.b, dir = join(root, '.history')
  if (statKind(dir) !== 'dir') return
  const map = isRec(b.p.legacyMap.historyBlobs) ? b.p.legacyMap.historyBlobs as Record<string, string> : {}
  let blobs = 0, indexes = 0
  for (const old of fileNames(join(dir, 'blobs'))) {
    const bytes = readBytesOrNull(join(dir, 'blobs', old))
    if (bytes === null) continue
    const text = decodeUtf8(bytes)
    const hash = b.content('history', text !== null ? text : bytes)
    if (hash === null) { b.conflict(`${label}/.history/blobs/${old}`, 'history-blob-oversize', 'archived only'); continue }
    map[old] = hash; blobs += 1
  }
  b.p.legacyMap.historyBlobs = map
  b.p.counts.historyBlobs += blobs
  for (const skill of dirNames(join(dir, 'skills'))) {
    const skillDir = join(dir, 'skills', skill)
    for (const file of fileNames(skillDir)) {
      const abs = join(skillDir, file)
      if (file === 'index.json') {
        const raw = readTextOrNull(abs)
        if (raw === null) continue
        b.p.hashes[`${label}/.history/skills/${skill}/index.json`] = sha256Hex(raw)
        const parsed = readJsonOrNull(abs)
        const versions = parsed !== null && parsed.ok && isRec(parsed.value) && Array.isArray(parsed.value.versions) ? parsed.value.versions : []
        if (parsed === null || !parsed.ok || !isRec(parsed.value)) b.note('corrupt-legacy-file', `${label}/.history/skills/${skill}/index.json`, 'history index unreadable; archived only', `${label}/.history/skills/${skill}/index.json`)
        const dangling: number[] = []
        for (const e of versions) { if (isRec(e) && typeof e.hash === 'string' && map[e.hash] === undefined) dangling.push(typeof e.v === 'number' ? e.v : -1) }
        const artifactId = b.artifact('history-index', raw, ctx.now, { skill, versions: versions.length, dangling: dangling.length, legacyPath: `${label}/.history/skills/${skill}/index.json` })
        b.record('history.index', { skill, versions: versions.length, dangling: dangling.length, artifactId }, ctx.now)
        indexes += 1
        if (dangling.length > 0) b.note('history-dangling', `history:${skill}`, `versions [${dangling.join(', ')}] reference missing blobs; index preserved, not repaired`, `${label}/.history/skills/${skill}/index.json`)
      } else if (file.endsWith('.corrupt')) b.unmapped(`${label}/.history/skills/${skill}/${file}`, 'history-corrupt-archived')
    }
  }
  b.p.counts.historyIndexes += indexes
  b.p.counts.legacyMapEntries += blobs
  if (blobs + indexes > 0) ctx.data.push({ legacyPath: `${label}/.history`, target: 'content(history)+artifact(history-index)+legacy_map', action: 'imported', count: blobs + indexes })
}

function importMutations(ctx: ImportContext, root: string, label: string): void {
  const b = ctx.b, raw = readTextOrNull(join(root, '.mutations.json'))
  if (raw === null) return
  b.p.hashes[`${label}/.mutations.json`] = sha256Hex(raw)
  const parsed = readJsonOrNull(join(root, '.mutations.json'))
  const records = parsed !== null && parsed.ok && isRec(parsed.value) && Array.isArray(parsed.value.records) ? parsed.value.records : []
  if (parsed !== null && !parsed.ok) b.note('corrupt-legacy-file', `${label}/.mutations.json`, 'unreadable; archived only', `${label}/.mutations.json`)
  const artifactId = b.artifact('mutations', raw, ctx.now, { records: records.length, legacyPath: `${label}/.mutations.json` })
  const times = records.map((r) => (isRec(r) && typeof r.at === 'number' ? r.at : null)).filter((n): n is number => n !== null)
  b.record('mutations', { records: records.length, artifactId, firstAt: times.length > 0 ? Math.min(...times) : null, lastAt: times.length > 0 ? Math.max(...times) : null }, ctx.now)
  b.p.counts.mutations = records.length
  ctx.data.push({ legacyPath: `${label}/.mutations.json`, target: 'artifact(mutations)+event', action: 'imported', count: records.length })
  if (records.length >= 500) b.note('mutations-cap-reached', `${records.length} mutation records`, 'old .mutations.json caps at 500; earlier records were already dropped by the old runtime (not fabricated)', `${label}/.mutations.json`)
}

function importRootMarker(ctx: ImportContext, root: string, label: string): void {
  const b = ctx.b, path = join(root, '.root-migration.json'), raw = readTextOrNull(path)
  if (raw === null) return
  b.p.hashes[`${label}/.root-migration.json`] = sha256Hex(raw)
  const parsed = readJsonOrNull(path)
  const v = parsed !== null && parsed.ok && isRec(parsed.value) ? parsed.value : {}
  const status = typeof v.status === 'string' ? v.status : 'unknown'
  b.record('root-migration', { status, entries: Array.isArray(v.entries) ? v.entries.length : 0, moved: Array.isArray(v.moved) ? v.moved.length : 0, oldRoot: v.oldRoot ?? null, newRoot: v.newRoot ?? null }, ctx.now)
  if (status !== 'done') b.note('root-migration-incomplete', `${label}/.root-migration.json`, `status=${status}; family-proven entries still present are imported by the root scan`, `${label}/.root-migration.json`)
  ctx.data.push({ legacyPath: `${label}/.root-migration.json`, target: 'event+legacy-0.69', action: 'archived', count: 1 })
}

function importBackups(ctx: ImportContext, root: string, label: string): void {
  const b = ctx.b, dir = join(root, '.backups')
  if (statKind(dir) !== 'dir') return
  const files = walkFiles(dir)
  let bytes = 0
  for (const f of files) bytes += readBytesOrNull(f)?.byteLength ?? 0
  b.p.counts.backups = dirNames(dir).length
  b.record('skill-snapshots', { snapshots: b.p.counts.backups, files: files.length, bytes }, ctx.now)
  b.note('skill-snapshots-archived', `${b.p.counts.backups} snapshot dir(s)`, `${files.length} files / ${bytes} bytes archived only; not replayed as history`, `${label}/.backups`)
  ctx.data.push({ legacyPath: `${label}/.backups`, target: 'legacy-0.69', action: 'archived', count: b.p.counts.backups })
}

function scanUnits(ctx: ImportContext, journalDir: string, snapDir: string, label: string, flat: boolean): { journals: number; snapshots: number } {
  const b = ctx.b
  const js = flat ? fileNames(journalDir).filter((n) => n.startsWith('.unit-journal-') && n.endsWith('.json')) : fileNames(journalDir).filter((n) => n.endsWith('.json'))
  const ss = flat ? fileNames(snapDir).filter((n) => n.startsWith('.unit-snapshot-') && n.endsWith('.json')) : fileNames(snapDir).filter((n) => n.endsWith('.json'))
  const unsettled = new Map<string, string>()
  for (const [names, dirPath, kind] of [[js, journalDir, 'journal'], [ss, snapDir, 'snapshot']] as const) {
    for (const name of names) {
      const parsed = readJsonOrNull(join(dirPath, name))
      if (parsed === null || !parsed.ok || !isRec(parsed.value)) { unsettled.set(name, `${kind} unreadable`); continue }
      const v = parsed.value
      const ok = kind === 'journal' ? typeof v.phase === 'string' && ['committed', 'failed', 'rolled-back'].includes(v.phase) : typeof v.mutationState === 'string' && ['committed', 'undone'].includes(v.mutationState)
      if (!ok) unsettled.set(typeof v.unitId === 'string' ? v.unitId : name, `${kind} ${kind === 'journal' ? `phase=${String(v.phase ?? 'missing')}` : `mutationState=${String(v.mutationState ?? 'missing')}`}`)
    }
  }
  for (const [id, detail] of unsettled) {
    b.unresolved({ type: 'unit', id, disposition: 'archive', note: 'unsettled-unit-archived' })
    b.note('unsettled-unit-archived', id, `${detail}; old unit state is not replayed (1.0 has no unit recovery); files kept in legacy-0.69`, `${label}/${id}`)
  }
  if (js.length + ss.length > 0) ctx.data.push({ legacyPath: label, target: 'legacy-0.69(units)', action: 'archived', count: js.length + ss.length })
  return { journals: js.length, snapshots: ss.length }
}

export function importSidecars(ctx: ImportContext, root: string, label: string, oldRoot: boolean): void {
  const b = ctx.b
  if (statKind(root) !== 'dir') return
  importHistory(ctx, root, label)
  importMutations(ctx, root, label)
  importRootMarker(ctx, root, label)
  importBackups(ctx, root, label)
  const u = scanUnits(ctx, root, root, label, true)
  b.p.counts.unitSnapshots = { ...(isRec(b.p.counts.unitSnapshots) ? b.p.counts.unitSnapshots : {}), [oldRoot ? 'oldRoot' : 'skills']: u.snapshots }
  if (oldRoot) {
    b.p.counts.unitOldRoot = u.journals
    if (u.journals + u.snapshots > 0) b.note('skill-root-legacy-entries', '.unit-* in pre-0.67 root', `CS-08: ${u.journals} journal(s) + ${u.snapshots} snapshot(s) inventoried/archived`, label)
    for (const side of ['.usage.json', '.curator-suppressed.json']) {
      if (statKind(join(root, side)) === 'file') {
        b.note('skill-root-legacy-entries', `${label}/${side}`, 'old-root usage/suppressed archived only; main-root + store-v2 domain are the merged authority', `${label}/${side}`)
        ctx.data.push({ legacyPath: `${label}/${side}`, target: 'legacy-0.69', action: 'archived', count: 1 })
      }
    }
  } else b.p.counts.unitJournals.skills = u.journals
  const known = new Set(['.history', '.mutations.json', '.usage.json', '.curator-suppressed.json', '.root-migration.json', '.backups', '.archive', '.DS_Store', 'Thumbs.db', '.git'])
  for (const name of dirNames(root)) {
    if (known.has(name) || name.startsWith('.unit-journal-') || name.startsWith('.unit-snapshot-')) continue
    const full = join(root, name), kind = statKind(full)
    if (name.startsWith('.')) b.unmapped(`${label}/${name}`, 'unknown-dot-entry', 'archived in legacy-0.69 only')
    else if (kind === 'file') b.unmapped(`${label}/${name}`, 'unknown-top-level-file', 'archived in legacy-0.69 only')
  }
}

export function importUnits(ctx: ImportContext): void {
  const b = ctx.b, { oldRoots } = ctx.roots
  if (statKind(oldRoots.dshUnits) === 'dir') {
    const u = scanUnits(ctx, join(oldRoots.dshUnits, 'journals'), join(oldRoots.dshUnits, 'snapshots'), 'units/skill', false)
    b.p.counts.unitJournals.unitsSkill = u.journals
    b.p.counts.unitSnapshots = { ...(isRec(b.p.counts.unitSnapshots) ? b.p.counts.unitSnapshots : {}), unitsSkill: u.snapshots }
  }
  if (statKind(oldRoots.dshMerge) === 'dir') {
    const u = scanUnits(ctx, join(oldRoots.dshMerge, 'unit-journals'), join(oldRoots.dshMerge, 'unit-snapshots'), 'merge(unit-*)', false)
    b.p.counts.unitJournals.merge = u.journals
    b.p.counts.unitSnapshots = { ...(isRec(b.p.counts.unitSnapshots) ? b.p.counts.unitSnapshots : {}), merge: u.snapshots }
  }
  const leaseDir = join(ctx.roots.evolutionHome, 'leases')
  const leases = statKind(leaseDir) === 'dir' ? fileNames(leaseDir).filter((n) => n.endsWith('.json')) : []
  b.p.counts.leases = leases.length
  b.p.counts.droppedLocks += leases.length
  if (leases.length > 0) {
    const kinds: Record<string, number> = {}
    for (const name of leases) {
      let key = name.replace(/\.json$/, '')
      try { key = decodeURIComponent(key) } catch { /* keep encoded */ }
      const prefix = key.split(':')[0] ?? key
      kinds[prefix] = (kinds[prefix] ?? 0) + 1
    }
    b.record('leases-dropped', { count: leases.length, kinds }, ctx.now)
    b.note('dropped-lock-lease', `${leases.length} lease file(s)`, `old leases (${Object.entries(kinds).map(([k, v]) => `${k}:${v}`).join(', ')}) are process credentials, not state; archived only`, 'evolution/leases')
  }
  const home = ctx.roots.evolutionHome
  for (const name of ['state.lock', '.authority', '.evolution-owner.json', 'merge/.tree-lock']) if (statKind(join(home, name)) !== 'absent') b.p.counts.droppedLocks += 1
}
