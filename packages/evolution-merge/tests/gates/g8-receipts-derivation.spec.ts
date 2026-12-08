// @tier pre-tag
/**
 * SYS-G8-RECEIPTS batch A guards (DCR-36 §1①).
 *
 * The commit receipt is a read-time projection of the unit facts (evidence +
 * unit receipt + journal), never a file this package writes:
 *  a. the projection is byte-for-byte the receipt the old writer produced
 *     (same fixture, golden bytes) and the staging run id canonicalizes;
 *  b. when a unit index and a legacy file disagree, the unit facts win;
 *  c. a unit-written crash leaves no half-written commit receipt, and an old
 *     home without a unit index is still readable (sunset 0.67);
 *  d. guard: production code has no writer for `merge/receipts/**` — the old
 *     writer survives only as the fixture in `tests/support/legacy-receipt.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import {
  writeUnitEvidence,
  writeUnitJournal,
  writeUnitReceipt,
  type UnitEvidenceRecord,
  type UnitReceiptRecord,
} from '@deepseek-ai/dsh-evolution-core/write'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { pairKey } from '../../src/contracts.ts'
import { readCommitReceipt, readCommitReceipts, type CommitReceipt } from '../../src/commit-receipt.ts'
import { evidenceSha256 as unitEvidenceDigest } from '../../src/domain/evidence-hash.ts'
import { writeCommitReceipt } from '../support/legacy-receipt.ts'

const MERGE_SRC = fileURLToPath(new URL('../../src/', import.meta.url))

type RuntimePlan = { readonly planVersion: 1; readonly stageDigest: string; readonly revision: string; readonly manifestFiles: readonly string[] }

/** Production passes the 4-field ref through `UnitPlan.validationPlan`; the 4th field serializes with it. */
const validationPlan: RuntimePlan = { planVersion: 1, stageDigest: 'stage-sha', revision: 'rev-1', manifestFiles: ['SKILL.md'] }

function evidenceOf(overrides: Partial<UnitEvidenceRecord> = {}): UnitEvidenceRecord {
  return {
    schemaVersion: 1,
    unitId: 'u-1',
    runId: 'run-1',
    planDigest: 'plan-sha',
    state: 'complete',
    target: { before: 'old-a', after: 'new-a', supportDigest: 'support-sha', created: false },
    sources: [{ name: 'b', before: 'body-b', after: null, archived: true, absorbedInto: 'a' }],
    mutations: 2,
    validationPlan: validationPlan as unknown as NonNullable<UnitEvidenceRecord['validationPlan']>,
    at: 5,
    ...overrides,
  }
}

function receiptOf(overrides: Partial<UnitReceiptRecord> = {}): UnitReceiptRecord {
  return {
    schemaVersion: 1,
    unitId: 'u-1',
    runId: 'run-1',
    planDigest: 'plan-sha',
    target: 'a',
    pairKey: pairKey('a', 'b'),
    archived: ['b'],
    at: 5,
    evidenceSha256: unitEvidenceDigest(evidenceOf()),
    ...overrides,
  }
}

/** Persist the exact unit facts a committed merge leaves behind. */
async function writeUnitFacts(
  io: ReturnType<typeof nodeEvolutionIo>,
  home: string,
  options: { readonly evidence?: UnitEvidenceRecord; readonly receipt?: UnitReceiptRecord; readonly phase?: 'committed' | 'unit-written' | 'rolled-back' } = {},
): Promise<void> {
  const evidence = options.evidence ?? evidenceOf()
  const receipt = options.receipt ?? receiptOf()
  if (options.phase !== 'unit-written') await writeUnitEvidence(io, home, evidence)
  await writeUnitReceipt(io, home, receipt)
  await writeUnitJournal(io, home, {
    schemaVersion: 1,
    unitId: evidence.unitId,
    runId: evidence.runId,
    planDigest: evidence.planDigest,
    target: receipt.target,
    sources: evidence.sources.map(source => source.name),
    phase: options.phase ?? 'committed',
    storageKey: 'k',
    snapshotSha256: 's',
    updatedAt: evidence.at,
  })
}

const canonical = (value: unknown): string => {
  const body: unknown = value
  const sort = (current: unknown): unknown => {
    if (current === null || typeof current !== 'object') return current
    if (Array.isArray(current)) return current.map(sort)
    return Object.fromEntries(Object.keys(current as Record<string, unknown>).sort().map(key => [key, sort((current as Record<string, unknown>)[key])]))
  }
  return JSON.stringify(sort(body))
}

it('a. derives the old receipt byte-for-byte (golden) and canonicalizes the staging run id', async () => {
  // The old durable writer always stamped the parent run; a root run's parent IS
  // its run id, so the two representations must agree to the byte.
  const expected: CommitReceipt = {
    runId: 'run-1',
    evidenceSha256: unitEvidenceDigest(evidenceOf()),
    validationPlan,
    unitId: 'u-1',
    target: 'a',
    create: false,
    sources: ['b'],
    pairKey: pairKey('a', 'b'),
    archived: ['b'],
    at: 5,
    parentRunId: 'run-1',
  }
  const unitOnly = await tempRoot('dsh-g8r-golden-unit-')
  const io = nodeEvolutionIo()
  await writeUnitFacts(io, unitOnly)
  expect(await io.exists(join(unitOnly, 'merge', 'receipts'))).toBe(false)
  const fromUnit = await readCommitReceipts(io, unitOnly)
  expect(fromUnit).toHaveLength(1)
  expect(JSON.stringify(fromUnit[0], null, 2) + '\n').toBe(JSON.stringify(expected, null, 2) + '\n')

  // Same fixture plus the old file: the derived record still serializes exactly
  // like the bytes the old writer wrote to disk.
  const mixed = await tempRoot('dsh-g8r-golden-file-')
  await writeUnitFacts(io, mixed)
  const oldPath = await writeCommitReceipt(io, mixed, {
    runId: expected.runId,
    evidenceSha256: expected.evidenceSha256!,
    validationPlan: expected.validationPlan!,
    unitId: expected.unitId,
    target: expected.target,
    create: expected.create,
    sources: expected.sources,
    pairKey: expected.pairKey!,
    archived: expected.archived,
    at: expected.at,
  })
  const oldBytes = readFileSync(oldPath, 'utf8')
  expect(oldBytes).toBe(JSON.stringify(expected, null, 2) + '\n')
  expect(await readCommitReceipts(io, mixed)).toHaveLength(1)
  expect(JSON.stringify((await readCommitReceipts(io, mixed))[0], null, 2) + '\n').toBe(oldBytes)
})

it('a2. a child-run receipt canonicalizes runId to the unit run; every other byte is unchanged', async () => {
  const io = nodeEvolutionIo()
  const home = await tempRoot('dsh-g8r-canonical-')
  await writeUnitFacts(io, home)
  const old = await writeCommitReceipt(io, home, {
    runId: 'run-1/pairs/abc', parentRunId: 'run-1', unitId: 'u-1', evidenceSha256: unitEvidenceDigest(evidenceOf()),
    validationPlan, target: 'a', create: false, sources: ['b'], pairKey: pairKey('a', 'b'), archived: ['b'], at: 5,
  })
  const oldReceipt = JSON.parse(readFileSync(old, 'utf8')) as CommitReceipt
  const derived = (await readCommitReceipts(io, home))[0]!
  expect(derived.runId).toBe('run-1')
  expect(derived.parentRunId).toBe('run-1')
  // Canonical content equality: the only difference is the staging address.
  expect(canonical(derived)).toBe(canonical({ ...oldReceipt, runId: 'run-1' }))
})

it('b. when the unit index and a legacy file disagree, the unit facts win (per unit)', async () => {
  const io = nodeEvolutionIo()
  const home = await tempRoot('dsh-g8r-precedence-')
  await writeUnitFacts(io, home)
  await writeCommitReceipt(io, home, {
    runId: 'run-1', unitId: 'u-1', target: 'legacy-target', create: true, sources: ['legacy-source'], archived: ['legacy-source'], pairKey: 'legacy-key', at: 99,
  })
  const receipts = await readCommitReceipts(io, home)
  const forUnit = receipts.filter(receipt => receipt.unitId === 'u-1')
  expect(forUnit).toHaveLength(1)
  expect(forUnit[0]).toMatchObject({ target: 'a', sources: ['b'], pairKey: pairKey('a', 'b'), at: 5 })
  expect((await readCommitReceipt(io, home, 'run-1'))?.target).toBe('a')
  // A mixed home keeps legacy units the unit index does not know (pre-upgrade history).
  await writeCommitReceipt(io, home, {
    runId: 'run-old', unitId: 'u-legacy', target: 'old-target', create: false, sources: ['old-source'], archived: ['old-source'], pairKey: 'old-key', at: 1,
  })
  const mixed = await readCommitReceipts(io, home)
  expect(mixed.map(receipt => receipt.unitId)).toEqual(['u-1', 'u-legacy'])
})

it('c. a unit-written crash has no commit receipt to half-write; an old home is still readable', async () => {
  const io = nodeEvolutionIo()
  // Crash injection at unit-written: unit receipt + journal exist, evidence does not.
  const crashed = await tempRoot('dsh-g8r-crash-')
  await writeUnitFacts(io, crashed, { phase: 'unit-written' })
  expect(await readCommitReceipts(io, crashed)).toEqual([])
  expect(await io.exists(join(crashed, 'merge', 'receipts'))).toBe(false)
  // Settlement writes the evidence; only then does the receipt become readable.
  await writeUnitEvidence(io, crashed, evidenceOf())
  expect((await readCommitReceipts(io, crashed)).map(receipt => receipt.unitId)).toEqual(['u-1'])

  // A rolled-back unit never projects, even if stale evidence existed.
  const rolledBack = await tempRoot('dsh-g8r-rolled-back-')
  await writeUnitEvidence(io, rolledBack, evidenceOf())
  await writeUnitJournal(io, rolledBack, {
    schemaVersion: 1, unitId: 'u-1', runId: 'run-1', planDigest: 'plan-sha', target: 'a', sources: ['b'],
    phase: 'rolled-back', storageKey: 'k', snapshotSha256: 's', updatedAt: 1,
  })
  expect(await readCommitReceipts(io, rolledBack)).toEqual([])

  // Old home (sunset 0.67): no unit index at all; the legacy directory is the read source.
  const legacy = await tempRoot('dsh-g8r-legacy-home-')
  await writeCommitReceipt(io, legacy, {
    runId: 'run-old', unitId: 'u-old', evidenceSha256: 'sha', target: 't', create: false, sources: ['s'], archived: ['s'], pairKey: 'k', at: 3,
  })
  const legacyRows = await readCommitReceipts(io, legacy)
  expect(legacyRows).toHaveLength(1)
  expect(legacyRows[0]).toMatchObject({ runId: 'run-old', unitId: 'u-old', target: 't', at: 3 })
  expect(await readCommitReceipt(io, legacy, 'run-old')).toMatchObject({ unitId: 'u-old' })
})

it('c2. without a unit receipt the pair key is re-derived from the evidence (recovery-settled units)', async () => {
  const io = nodeEvolutionIo()
  const created = await tempRoot('dsh-g8r-derived-key-create-')
  const createdEvidence = evidenceOf({ unitId: 'u-create', target: { before: null, after: 'new', supportDigest: '', created: true }, sources: [
    { name: 'x', before: 'x', after: null, archived: true, absorbedInto: 'new' },
    { name: 'y', before: 'y', after: null, archived: true, absorbedInto: 'new' },
  ] })
  await writeUnitEvidence(io, created, createdEvidence)
  await writeUnitJournal(io, created, {
    schemaVersion: 1, unitId: 'u-create', runId: 'run-1', planDigest: 'plan-sha', target: 'new', sources: ['x', 'y'],
    phase: 'committed', storageKey: 'k', snapshotSha256: 's', updatedAt: 1,
  })
  expect((await readCommitReceipts(io, created))[0]).toMatchObject({ target: 'new', create: true, pairKey: pairKey('x', 'y'), sources: ['x', 'y'] })

  const merged = await tempRoot('dsh-g8r-derived-key-merge-')
  await writeUnitEvidence(io, merged, evidenceOf({ unitId: 'u-merge' }))
  await writeUnitJournal(io, merged, {
    schemaVersion: 1, unitId: 'u-merge', runId: 'run-1', planDigest: 'plan-sha', target: 'a', sources: ['b'],
    phase: 'committed', storageKey: 'k', snapshotSha256: 's', updatedAt: 1,
  })
  expect((await readCommitReceipts(io, merged))[0]).toMatchObject({ target: 'a', create: false, pairKey: pairKey('a', 'b') })
})

// ---- d. guard: no production writer for merge/receipts/** -------------------
const LEGACY_WRITER = /writeCommitReceipt|durableReceiptPath|durableReceiptDir/
const RECEIPTS_WRITE = /(?:writeText|transactIo|\.copy|copyFile|writeFile|mkdir)\([^\n]*receipts/

function sourceTree(): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : prefix + '/' + entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), rel)
      else if (entry.name.endsWith('.ts')) out.set(rel, readFileSync(join(dir, entry.name), 'utf8'))
    }
  }
  walk(MERGE_SRC, '')
  return out
}

/** Every production file that writes a commit receipt (allowlist: the derive-only reader). */
function receiptWriters(files: ReadonlyMap<string, string>): string[] {
  return [...files.entries()]
    .filter(([file, text]) => file !== 'commit-receipt.ts' && (LEGACY_WRITER.test(text) || RECEIPTS_WRITE.test(text)))
    .map(([file]) => file)
    .sort()
}

it('d. production code has no merge/receipts writer; the derive-only reader owns every reference', () => {
  const files = sourceTree()
  expect(receiptWriters(files)).toEqual([])
  const reader = files.get('commit-receipt.ts')
  expect(reader).toBeDefined()
  expect(reader).not.toMatch(LEGACY_WRITER)
  expect(reader).not.toMatch(RECEIPTS_WRITE)
  expect(reader).not.toContain('writeText(')
  // Red test: inject the class this guard exists for and prove it is named.
  const injected = new Map(files)
  injected.set('domain/reconcile.ts', 'await writeCommitReceipt(io, home, receipt)')
  injected.set('domain/state-bootstrap.ts', 'await io.writeText(join(home, "merge", "receipts", name), body)')
  expect(receiptWriters(injected)).toEqual(['domain/reconcile.ts', 'domain/state-bootstrap.ts'])
})
