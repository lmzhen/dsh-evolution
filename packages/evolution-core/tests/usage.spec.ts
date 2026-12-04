// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bumpSupportRead, bumpView, emptyRecord, foldCuratorFields, getRecord, idleDays, loadSuppressedNames, loadUsage, mutateUsage, nodeEvolutionIo, normalizeUsageRecord, recentViewCount, updateSuppressedNames, usageFile } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
describe('support-file demand (design §5.5)', () => {
  it('bumps a per-path counter, creates the map on first evidence only, and moves the read clock', () => {
    const map = new Map([['demo', emptyRecord()]])
    expect(map.get('demo')?.support_reads).toBeUndefined()
    bumpSupportRead(map, 'demo', 'references/a.md', new Date('2026-09-17T00:00:00.000Z'))
    bumpSupportRead(map, 'demo', 'references/a.md', new Date('2026-09-17T01:00:00.000Z'))
    expect(map.get('demo')?.support_reads).toEqual({ 'references/a.md': 2 })
    expect(map.get('demo')?.last_viewed_at).toBe('2026-09-17T01:00:00.000Z')
  })

  it('sanitizes the map: bad counts and traversal keys drop, an unusable value vanishes', () => {
    const cleaned = normalizeUsageRecord({ ...emptyRecord(), support_reads: { 'references/a.md': 2, bad: -1, 'x/../y': 5 } })
    expect(cleaned.support_reads).toEqual({ 'references/a.md': 2 })
    expect(normalizeUsageRecord({ ...emptyRecord(), support_reads: 'nope' }).support_reads).toBeUndefined()
    expect(normalizeUsageRecord({ ...emptyRecord(), support_reads: { 'a/b': Number.NaN } }).support_reads).toBeUndefined()
  })
})

it('runs usage mutation under a supplied fence', async () => {
  const root = await tempRoot('dsh-usage-fence-')
  let entered = 0
  await mutateUsage(root, nodeEvolutionIo(), map => { map.set('a', { ...emptyRecord(), use_count: 1 }) }, {
    fence: { async run(body) { entered += 1; return await body() } },
  })
  expect(entered).toBe(1)
  expect((await loadUsage(root)).get('a')?.use_count).toBe(1)
})

describe('usage sidecar field normalization (P2-3)', () => {
  it('A2-4 (v18): the lifecycle fold is compare-and-set on the run-start state', () => {
    const make = (state: 'active' | 'stale' | 'archived') => ({ ...emptyRecord(), state, archived_at: state === 'archived' ? '2026-01-01T00:00:00.000Z' : null })
    const curated = new Map([['a', make('stale')]])
    // The disk moved to `archived` after this run read `active` — a concurrent
    // curator's archive must win, not be reverted to this run's stale snapshot.
    const disk = new Map([['a', make('archived')]])
    expect(foldCuratorFields(disk, curated, new Set(['a']), new Map([['a', 'active']]))).toEqual(['a'])
    expect(disk.get('a')?.state).toBe('archived')
    // A matching run-start state still folds the lifecycle pair.
    const disk2 = new Map([['a', make('active')]])
    expect(foldCuratorFields(disk2, curated, new Set(['a']), new Map([['a', 'active']]))).toEqual([])
    expect(disk2.get('a')?.state).toBe('stale')
    // A name this run did NOT transition folds only the meta pair (H-1 intact).
    const disk3 = new Map([['a', make('archived')]])
    expect(foldCuratorFields(disk3, curated, new Set(), new Map([['a', 'active']]))).toEqual([])
    expect(disk3.get('a')?.state).toBe('archived')
  })

  it('P2-9 (v19): malformed entries are quarantined and the good entries keep serving', async () => {
    const root = await tempRoot('dsh-usage-quarantine-')
    const io = nodeEvolutionIo()
    const good = { created_by: 'agent', created_at: '2026-01-01T00:00:00.000Z', use_count: 0, view_count: 0, patch_count: 0, last_used_at: null, last_viewed_at: null, last_patched_at: null, state: 'active', pinned: false, archived_at: null }
    await writeFile(join(root, '.usage.json'), JSON.stringify({ 'skill-a': null, 'skill-b': good }), 'utf8')
    let warned = ''
    // The v18 shape guard preserved the bytes but FROZE every later write with
    // no throw and no warn; now the bad entry is quarantined and the task runs.
    await mutateUsage(root, io, (map) => { map.get('skill-b')!.view_count = 3 }, { onQuarantine: (message) => { warned = message } })
    expect(warned).toContain('malformed')
    expect(await readFile(join(root, '.usage.json.corrupt'), 'utf8')).toContain('skill-a')
    const map = await loadUsage(root, io)
    expect(map.get('skill-b')?.view_count).toBe(3)
    expect(map.has('skill-a')).toBe(false)
  })

  it('V6-20: a top-level ARRAY sidecar reads as empty — no phantom "0"/"1" records (0.3.37)', async () => {
    // `Object.entries([...])` produced "0"/"1" phantom skill records and the
    // RMW would persist them as an object map — the one guard the entry
    // shapes all had but the top level lacked.
    const root = await tempRoot('dsh-usage-array-')
    await writeFile(join(root, 'usage.json'), JSON.stringify([{ created_by: 'agent' }, { created_by: 'agent' }]), 'utf8')
    const map = await loadUsage(root, nodeEvolutionIo())
    expect(map.size).toBe(0)
  })
  it('falls back to the emptyRecord baseline for mistyped fields', () => {
    const record = normalizeUsageRecord({
      use_count: '3',
      view_count: null,
      patch_count: Number.NaN,
      created_at: 42,
      pinned: 'yes',
      state: 'archived',
      last_used_at: 7,
      quality_score: 'high',
      created_by: 'agent',
    })
    // Counters and flags revert to their baseline; only the declared types
    // pass through, so NaN can never reach the quality math.
    expect(record).toMatchObject({
      created_by: 'agent',
      use_count: 0,
      view_count: 0,
      patch_count: 0,
      pinned: false,
      state: 'archived',
      last_used_at: null,
      quality_score: undefined,
      quality_warn: undefined,
    })
    // An unknowable age anchors at now (first-sight defer semantics).
    expect(typeof record.created_at).toBe('string')
  })

  it('C-09: negative counters fall back to the zero baseline instead of poisoning quality math', () => {
    const record = normalizeUsageRecord({ use_count: -3, view_count: -1, patch_count: -0.5 })
    expect(record.use_count).toBe(0)
    expect(record.view_count).toBe(0)
    expect(record.patch_count).toBe(0)
    // Legit non-negative finite counters still pass through untouched.
    const ok = normalizeUsageRecord({ use_count: 2, view_count: 0 })
    expect(ok.use_count).toBe(2)
    expect(ok.view_count).toBe(0)
  })

  it('garbage timestamps fall back instead of propagating Invalid Date (N-3)', () => {
    const record = normalizeUsageRecord({
      created_at: 'not-a-date',
      last_used_at: '2026-13-99',
      last_viewed_at: 'not a date either',
      last_patched_at: '2026-01-01T00:00:00.000Z',
      archived_at: 'garbage',
    })
    // A garbage created_at anchors the age clock at now (finite ISO); null is
    // still valid for the optional activity stamps.
    expect(Number.isFinite(Date.parse(record.created_at))).toBe(true)
    expect(record.last_used_at).toBeNull()
    expect(record.last_viewed_at).toBeNull()
    expect(record.last_patched_at).toBe('2026-01-01T00:00:00.000Z')
    expect(record.archived_at).toBeNull()
  })

  it('keeps well-typed records byte-for-byte intact', () => {
    const good = {
      created_by: 'agent',
      created_at: '2026-01-01T00:00:00.000Z',
      use_count: 2,
      view_count: 1,
      patch_count: 3,
      last_used_at: '2026-02-02T00:00:00.000Z',
      last_viewed_at: null,
      last_patched_at: null,
      state: 'stale',
      pinned: true,
      archived_at: null,
      quality_score: 0.5,
      quality_warn: true,
    }
    expect(normalizeUsageRecord(good)).toEqual(good)
  })

  it('loadUsage repairs a corrupted sidecar without throwing', async () => {
    const root = await tempRoot('dsh-evo-usage-')
    await writeFile(usageFile(root), JSON.stringify({
      'broken-skill': { use_count: 'many' },
      'good-skill': { created_by: 'agent', created_at: '2026-01-01T00:00:00.000Z', use_count: 4 },
    }))
    const usage = await loadUsage(root, nodeEvolutionIo())
    expect(usage.get('broken-skill')?.use_count).toBe(0)
    expect(usage.get('good-skill')?.use_count).toBe(4)
  })

  it('suppression merge must never resurrect a concurrently deleted name (rc.52 regression)', async () => {
    const root = await tempRoot('dsh-evo-suppressed-')
    const io = nodeEvolutionIo()
    // Disk starts with {deleted-skill, keep-skill}.
    await updateSuppressedNames(root, io, (current) => {
      current.add('deleted-skill')
      current.add('keep-skill')
    })
    // A concurrent restore deletes `deleted-skill` from the sidecar.
    await updateSuppressedNames(root, io, (current) => {
      current.delete('deleted-skill')
    })
    // The curator's save merges ONLY its own run-added delta ("new-skill");
    // a full-set union would re-add deleted-skill.
    await updateSuppressedNames(root, io, (current) => {
      current.add('new-skill')
    })
    const names = await loadSuppressedNames(root, io)
    expect(names.has('deleted-skill')).toBe(false)
    expect(names.has('keep-skill')).toBe(true)
    expect(names.has('new-skill')).toBe(true)
  })

  it('V24-09: a future-version suppression sidecar is never downgraded by either writer', async () => {
    const root = await tempRoot('dsh-evo-suppressed-v2-')
    const io = nodeEvolutionIo()
    const sidecar = join(root, '.curator-suppressed.json')
    const future = JSON.stringify({ version: 2, names: ['kept-skill'], unknownFutureField: { x: 1 } })
    await writeFile(sidecar, future, 'utf8')
    // The RMW writer (curator suppression updates) must refuse + preserve.
    await updateSuppressedNames(root, io, (current) => { current.add('added-skill') })
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toEqual({ version: 2, names: ['kept-skill'], unknownFutureField: { x: 1 } })
    // The plain writer (saveSuppressedNames) carries the same discipline.
    const { saveSuppressedNames } = await import('@deepseek-ai/dsh-evolution-core')
    await saveSuppressedNames(root, new Set(['other']), io)
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toEqual({ version: 2, names: ['kept-skill'], unknownFutureField: { x: 1 } })
    // A v1 sidecar keeps updating normally.
    await writeFile(sidecar, JSON.stringify({ version: 1, names: ['kept-skill'] }), 'utf8')
    await updateSuppressedNames(root, io, (current) => { current.add('added-skill') })
    const v1 = JSON.parse(await readFile(sidecar, 'utf8')) as { version: number; names: string[] }
    expect(v1.version).toBe(1)
    expect(v1.names.sort()).toEqual(['added-skill', 'kept-skill'])
  })

  it('S2-14: an UNREADABLE suppression sidecar is never written over', async () => {
    const root = await tempRoot('dsh-evo-suppressed-unreadable-')
    // A failing READ with a succeeding WRITE is the shape that matters: the real
    // medium answers EISDIR for a directory parked on the sidecar path, and a
    // permission fault (EACCES) on a read-only mount behaves the same —
    // `io.readText` returns null only for a MISSING path. This stub pins BOTH
    // halves, so it discriminates: the read failure must surface AND no write
    // may happen (the pre-fix fold overwrote a sidecar it could not read).
    const writes: string[] = []
    const io = {
      readText: async () => { throw new Error('EACCES: permission denied, open .curator-suppressed.json') },
      writeText: async (path: string) => { writes.push(path) },
    } as unknown as ReturnType<typeof nodeEvolutionIo>
    const { saveSuppressedNames } = await import('@deepseek-ai/dsh-evolution-core')
    await expect(saveSuppressedNames(root, new Set(['other']), io)).rejects.toThrow(/EACCES/)
    expect(writes, 'the pre-fix fold overwrote a sidecar it could not read').toEqual([])
  })

  it('mutateUsage runs an atomic read-modify-write where concurrent bumps are preserved', async () => {
    const root = await tempRoot('dsh-evo-mutate-')
    const io = nodeEvolutionIo()
    await Promise.all(Array.from({ length: 8 }, () => mutateUsage(root, io, (map) => {
      const record = getRecord(map, 'atomic-skill')
      record.use_count += 1
    })))
    const usage = await loadUsage(root, io)
    expect(usage.get('atomic-skill')?.use_count).toBe(8)
  })

  // P2-12 (v39): this used to drive the dead `applyCuratorFields` wrapper; the
  // production path is foldCuratorFields, so the ownership assertion runs there.
  it('foldCuratorFields copies exactly the curator-owned field set (rc.67 K-2)', () => {
    const disk = new Map([['k', { ...emptyRecord(), use_count: 7, view_count: 2, patch_count: 1 }]])
    const curated = new Map([
      [
        'k',
        {
          ...emptyRecord(),
          state: 'archived' as const,
          archived_at: '2026-01-01T00:00:00.000Z',
          quality_score: 0.2,
          quality_warn: true,
          pinned: true,
          use_count: 999,
          view_count: 999,
        },
      ],
    ])
    foldCuratorFields(disk, curated)
    const rec = disk.get('k')
    expect(rec?.use_count).toBe(7)
    expect(rec?.view_count).toBe(2)
    expect(rec?.patch_count).toBe(1)
    expect(rec).toMatchObject({
      state: 'archived',
      archived_at: '2026-01-01T00:00:00.000Z',
      quality_score: 0.2,
      quality_warn: true,
      pinned: true,
    })
  })

  it('foldCuratorFields keeps tool-side counters while applying curated lifecycle fields (rc.67 K-2)', async () => {
    const root = await tempRoot('dsh-evo-fold-')
    const io = nodeEvolutionIo()
    // The disk record carries a tool-side bump that landed AFTER the curator's
    // run-start snapshot; the fold must keep it under the curated state.
    await mutateUsage(root, io, (map) => {
      const record = getRecord(map, 'lifecycle-skill')
      record.use_count = 5
    })
    const curated = new Map([['lifecycle-skill', { ...emptyRecord(), state: 'stale' as const, quality_score: 0.3, quality_warn: true }]])
    await mutateUsage(root, io, (map) => { foldCuratorFields(map, curated) })
    const usage = await loadUsage(root, io)
    expect(usage.get('lifecycle-skill')).toMatchObject({ use_count: 5, state: 'stale', quality_score: 0.3, quality_warn: true })
  })

  it('a state-ownership set never reverts a concurrent lifecycle write (rc.72 H-1)', () => {
    const disk = new Map([['x', { ...emptyRecord(), use_count: 9, state: 'archived' as const, archived_at: '2026-02-02T00:00:00.000Z' }]])
    // A concurrent curator run archived X AFTER this run's snapshot; this run
    // never transitioned X, so the lifecycle pair must stay untouched — meta
    // (quality) is still refreshed tree-wide.
    const curated = new Map([['x', { ...emptyRecord(), state: 'stale' as const, quality_score: 0.4 }]])
    foldCuratorFields(disk, curated, new Set(['other']))
    expect(disk.get('x')).toMatchObject({
      use_count: 9,
      state: 'archived',
      archived_at: '2026-02-02T00:00:00.000Z',
      quality_score: 0.4,
    })
  })

  it('v21 (L-1): a malformed sidecar is QUARANTINED, warned, and the sidecar heals — never a silent freeze', async () => {
    const root = await tempRoot('dsh-evo-malformed-')
    const io = nodeEvolutionIo()
    const original = '{corrupted telemetry'
    await io.writeText(usageFile(root), original)
    // v21 (L-1): the old contract froze every later RMW as a silent no-op —
    // telemetry stopped landing with no throw and no warn. The new contract
    // follows state-json's E-9 posture: quarantine the original bytes, warn,
    // and heal so the facility keeps serving.
    const warnings: string[] = []
    await mutateUsage(root, io, (map) => {
      const record = getRecord(map, 'healed-after-quarantine')
      record.use_count = 1
    }, { onQuarantine: (message) => { warnings.push(message) } })
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('unreadable')
    // The recoverable bytes survived in the .corrupt copy.
    expect(await io.readText(`${usageFile(root)}.corrupt`)).toBe(original)
    // The sidecar healed: the task's write landed on the fresh map.
    expect(await io.readText(usageFile(root))).toContain('healed-after-quarantine')
    // The suppressed sidecar keeps its own semantics (unchanged by L-1), but an
    // unparsable body now SAYS it is frozen instead of failing silently (C7-04).
    await io.writeText(join(root, '.curator-suppressed.json'), 'not-json either')
    const suppressedWarnings: string[] = []
    const originalWarn = console.warn
    console.warn = (message: unknown) => { suppressedWarnings.push(String(message)) }
    try {
      await updateSuppressedNames(root, io, (names) => { names.add('x') })
    } finally {
      console.warn = originalWarn
    }
    expect(suppressedWarnings.join('\n')).toContain('suppression sidecar')
    expect(await io.readText(join(root, '.curator-suppressed.json'))).toBe('not-json either')
  })

  it('v21 (L-1): a newer on-disk schema version freezes writes WITH a warn (never downgraded silently)', async () => {
    const root = await tempRoot('dsh-evo-futurever-')
    const io = nodeEvolutionIo()
    const original = JSON.stringify({ version: 99, demo: { use_count: 3 } })
    await io.writeText(usageFile(root), original)
    const warnings: string[] = []
    await mutateUsage(root, io, () => {}, { onQuarantine: (message) => { warnings.push(message) } })
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('schema version 99')
    // Bytes preserved verbatim — the freeze is deliberate for future versions.
    expect(await io.readText(usageFile(root))).toBe(original)
  })
})

describe('v17: mutateUsage preserves wrong-shape sidecars', () => {
  it('v21 (L-1): a top-level ARRAY sidecar is quarantined and the sidecar heals (warn surfaced)', async () => {
    const root = await tempRoot('dsh-usage-shape-')
    const io = nodeEvolutionIo()
    const file = usageFile(root)
    const original = '[ "legacy array shape" ]'
    await writeFile(file, original, 'utf8')
    const warnings: string[] = []
    await mutateUsage(root, io, (map) => {
      map.set('demo', { ...emptyRecord(), created_by: 'agent', created_at: '2026-01-01T00:00:00.000Z' })
    }, { onQuarantine: (message) => { warnings.push(message) } })
    // v21 (L-1): the wrong-shape bytes are preserved VERBATIM in the .corrupt
    // copy (never silently overwritten with {}), a warning names the file,
    // and the live sidecar heals with the task's entries.
    expect(await import('node:fs/promises').then(m => m.readFile(`${file}.corrupt`, 'utf8'))).toBe(original)
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('.corrupt')
    expect(await import('node:fs/promises').then(m => m.readFile(file, 'utf8'))).toContain('demo')
    expect((await loadUsage(root, io)).has('demo')).toBe(true)
  })
})

it('v28 G5.2 (USAGE-01): unknown per-record fields survive normalize + a write-side RMW roundtrip', async () => {
  const root = await tempRoot('dsh-usage-unknown-')
  const io = nodeEvolutionIo()
  // A NEWER host recorded a field this runtime does not know.
  await writeFile(join(root, '.usage.json'), JSON.stringify({
    'hub-skill': { created_by: 'model', use_count: 2, view_count: 1, patch_count: 0, hub_url: 'skills://hub' },
  }), 'utf8')
  // This runtime bumps a counter through the write-side RMW (mutateUsage
  // persists the rebuilt map, normalizeUsageRecord sanitizes known fields).
  await mutateUsage(root, io, (map) => {
    const record = map.get('hub-skill')
    if (record) record.view_count += 1
  })
  const raw = JSON.parse(await readFile(join(root, '.usage.json'), 'utf8')) as Record<string, Record<string, unknown>>
  expect(raw['hub-skill']?.hub_url).toBe('skills://hub')
  expect(raw['hub-skill']?.view_count).toBe(2)
  expect(raw['hub-skill']?.use_count).toBe(2)
})

describe('idleDays (design §5.6)', () => {
  const now = new Date('2026-09-17T00:00:00.000Z')

  it('anchors on the latest activity, falling back to creation', () => {
    const active = { ...emptyRecord(), created_at: '2026-09-01T00:00:00.000Z', last_viewed_at: '2026-09-15T00:00:00.000Z' }
    expect(Math.round(idleDays(active, now))).toBe(2)
    const neverUsed = { ...emptyRecord(), created_at: '2026-09-07T00:00:00.000Z' }
    expect(Math.round(idleDays(neverUsed, now))).toBe(10)
  })

  it('prefers the newest of the three activity stamps', () => {
    const record = { ...emptyRecord(), created_at: '2026-01-01T00:00:00.000Z', last_viewed_at: '2026-09-10T00:00:00.000Z', last_patched_at: '2026-09-16T00:00:00.000Z' }
    expect(Math.round(idleDays(record, now))).toBe(1)
  })

  it('counts an unparseable anchor as zero days instead of NaN', () => {
    const broken = { ...emptyRecord(), created_at: 'not-a-date' }
    expect(idleDays(broken, now)).toBe(0)
  })
})

describe('rolling view buckets', () => {
  it('keeps a 30-day window and prunes beyond the 60-day retention', () => {
    const map = new Map([['demo', emptyRecord()]])
    bumpView(map, 'demo', new Date('2026-07-01T00:00:00.000Z'))
    bumpView(map, 'demo', new Date('2026-09-01T00:00:00.000Z'))
    bumpView(map, 'demo', new Date('2026-09-02T00:00:00.000Z'))
    expect(map.get('demo')?.view_days).toEqual({ '2026-09-01': 1, '2026-09-02': 1 })
    expect(recentViewCount(map.get('demo')!, 30, new Date('2026-09-16T00:00:00.000Z'))).toBe(2)
  })

  it('distinguishes a legacy record (no buckets) from a measured empty window', () => {
    const legacy = { ...emptyRecord(), view_days: undefined }
    expect(recentViewCount(legacy, 30)).toBeNull()
    expect(recentViewCount(emptyRecord(), 30)).toBe(0)
    const measured = normalizeUsageRecord({ ...emptyRecord(), view_days: {} })
    expect(measured.view_days).toEqual({})
    expect(recentViewCount(measured, 30)).toBe(0)
  })

  it('keeps the newest buckets when normalizing more than the retention limit', () => {
    const days: Record<string, number> = {}
    for (let i = 0; i < 61; i += 1) {
      const date = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10)
      days[date] = 1
    }
    const normalized = normalizeUsageRecord({ ...emptyRecord(), view_days: days })
    expect(Object.keys(normalized.view_days ?? {})).toHaveLength(60)
    expect(normalized.view_days?.['2026-03-02']).toBe(1)
  })

  it('persists the measured empty window across load and an unrelated write', async () => {
    const root = await tempRoot('evo-usage-empty-window-')
    const io = nodeEvolutionIo()
    await mutateUsage(root, io, map => { map.set('fresh', emptyRecord()) })
    let usage = await loadUsage(root, io)
    expect(usage.get('fresh')?.view_days).toEqual({})
    expect(recentViewCount(usage.get('fresh')!, 30)).toBe(0)
    await mutateUsage(root, io, map => { getRecord(map, 'fresh').use_count += 1 })
    usage = await loadUsage(root, io)
    expect(usage.get('fresh')?.view_days).toEqual({})
  })
})

