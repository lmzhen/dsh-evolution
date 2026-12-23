import assert from 'node:assert/strict'
import test from 'node:test'
import { MODEL, SYSTEM, makeFixture, rawWrite, rawWriteBytes, type Fixture } from './write-fixture.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import type { EventType } from '../../src/shared/events.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { indexReferences } from '../../src/diagnosis/reference-citations.ts'
import { measureText } from '../../src/domain/text-metrics.ts'
import { HealthService } from '../../src/domain/skills/health/health.ts'
import { computeProbe } from '../../src/domain/skills/health/health-probe.ts'
import { buildHealthRows, citationHealth, computeDriftSignals, pointerFacts, retirementReport } from '../../src/domain/skills/health/health-signals.ts'
import {
  DEFAULT_HEALTH_THRESHOLDS,
  DRIFT_SIGNALS_VERSION,
  PROBE_SIGNALS,
  assessStructureHealth,
  lintSkill,
  softBodyTokenBudget,
  type DriftSignal,
  type DriftSkillSnapshot,
  type LintFacts,
  type SkillDims,
} from '../../src/domain/skills/health/health-model.ts'
import { computeDedupGroups, computePrefixClusters } from '../../src/domain/skills/health/health-similarity.ts'
import { HEALTH_STAMP_RE, MIN_STAMP_BODY_CHARS } from '../../src/diagnosis/skill-measure.ts'

/* ================================================================== */
/* Helpers (real temp HomeKernel; no lab paths, no real home)           */
/* ================================================================== */

let seedSeq = 0

async function addSkill(f: Fixture, name: string, body: string, description = 'short description'): Promise<void> {
  await rawWrite(f, `skills/${name}/SKILL.md`, `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body}\n`)
}

async function addSupport(f: Fixture, name: string, rel: string, text: string): Promise<void> {
  await rawWrite(f, `skills/${name}/${rel}`, text)
}

async function addUsage(f: Fixture, entries: Array<{ name: string; meta: Record<string, unknown>; window?: string }>): Promise<void> {
  await f.home.state({
    kind: 'usage.bump',
    actor: SYSTEM,
    usage: entries.map((entry) => ({ key: `skill:${entry.name}`, window: entry.window ?? 'all', meta: entry.meta })),
  })
}

async function seedEvents(f: Fixture, events: Array<{ type: EventType; payload: Record<string, unknown> }>): Promise<void> {
  for (let index = 0; index < events.length; index += 64) {
    await f.home.state({ kind: 'meta.set', actor: SYSTEM, events: events.slice(index, index + 64), meta: [{ key: 'test.seed', value: String(++seedSeq) }] })
  }
}

/** Seed binary content: a binary SKILL.md is an unreadable skill; a binary support file makes the support scan partial. */
async function seedBinary(f: Fixture, path: string, bytes: Uint8Array): Promise<void> {
  await rawWriteBytes(f, path, bytes)
}

const UNKNOWN_SUPPORT = { supportListingOf: () => ({ kind: 'unknown' as const, reason: 'read-failed' }) }
const driftOf = (health: HealthService) => computeDriftSignals(health.snapshot().skills, DEFAULT_HEALTH_THRESHOLDS)

function expectSignal(signals: ReadonlyArray<DriftSignal>, id: string, verdict: string, value: string, extra: { threshold?: string; detail?: string } = {}): void {
  const found = signals.find((signal) => signal.id === id)
  assert.ok(found !== undefined, `signal ${id} must exist`)
  assert.deepEqual(found, { id, verdict, value, ...extra })
}

const baseDims: SkillDims = { bodyChars: 10, bodyTokens: 3, stampDensityPerKb: null, supportGroups: 1, supportFiles: 1, stampHits: null, churnPatches: null, churnReads: null, hardCapHits: null }

function lintFacts(over: Partial<LintFacts> = {}, dims: Partial<SkillDims> = {}): LintFacts {
  return { skillName: 'x', dims: { ...baseDims, ...dims }, softLineTokens: 7273, overSoftLine: false, overTwiceSoftLine: false, stampLimitPerKb: 2, churnMinPatches: 20, hardCapMinHits: 3, readable: true, ...over }
}

function snapshot(over: Partial<DriftSkillSnapshot> & { name: string; body: string | null }): DriftSkillSnapshot {
  return { supportFiles: [], usageObserved: false, ...over }
}

/** 40 shared vocabulary tokens dominate the name difference so two skills with different names still cluster (Jaccard ≥ 0.95). */
const SHARED_BODY = `${Array.from({ length: 40 }, (_, index) => `token${index}`).join(' ')} shared body content`
const STAMP_CHECK = ' 2026-12-01 abcdef1 rc.3 2026-12-02 abcdef2 rc.4'

/* ================================================================== */
/* 1. Probe contract: library vs skill-level, missing/unknown targets  */
/* ================================================================== */

test('probe: library signals ignore target; skill-level need a target; unknown signal/target are explicit (old shape)', async () => {
  const f = await makeFixture()
  try {
    const health = new HealthService(f.host)
    assert.equal(PROBE_SIGNALS.length, 13)
    // Empty library: no usage evidence is unknown; no groups/clusters is a pass; target is ignored by library-level signals.
    assert.deepEqual(health.probe('usage_observed'), { signal: 'usage_observed', detail: ['usage_observed=unknown'] })
    assert.deepEqual(health.probe('dedup_group'), { signal: 'dedup_group', detail: ['no duplicate groups in library'] })
    assert.deepEqual(health.probe('prefix_cluster', 'ignored-target'), { signal: 'prefix_cluster', detail: [] })

    await addSkill(f, 'deploy-service', 'Deploy alpha.')
    await addSkill(f, 'deploy-alpha', 'Deploy beta.')
    await addSkill(f, 'other', 'Something else entirely.')
    // Library-level results never carry `target`, even when the query has one (old behavior).
    const dedup = health.probe('dedup_group', 'deploy-service')
    assert.deepEqual(dedup, { signal: 'dedup_group', detail: ['no duplicate groups in library'] })
    assert.equal('target' in dedup, false)
    const prefix = health.probe('prefix_cluster', 'deploy-service')
    assert.deepEqual(prefix, { signal: 'prefix_cluster', detail: ['deploy: deploy-alpha, deploy-service'] })
    assert.equal('target' in prefix, false)
    const usage = health.probe('usage_observed', 'deploy-service')
    assert.deepEqual(usage, { signal: 'usage_observed', detail: ['usage_observed=unknown'] })
    assert.equal('target' in usage, false)

    // Skill-level signals: missing/empty target keeps the old message and carries no target.
    for (const signal of ['stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low']) {
      const missing = health.probe(signal)
      assert.deepEqual(missing, { signal, detail: ['skill-level signal requires a target skill name'] })
      assert.equal('target' in missing, false)
    }
    assert.deepEqual(health.probe('body_size', ''), { signal: 'body_size', detail: ['skill-level signal requires a target skill name'] })
    // Target not in the snapshot.
    assert.deepEqual(health.probe('body_size', 'ghost'), { signal: 'body_size', target: 'ghost', detail: ["skill 'ghost' not found in snapshot"] })
    assert.deepEqual(health.probe('demand', 'ghost'), { signal: 'demand', target: 'ghost', detail: ["skill 'ghost' not found in snapshot"] })
    // Unknown signal: explicit unknown-signal detail (never a verdict); target passthrough is old behavior.
    const allowed = 'dedup_group, prefix_cluster, usage_observed, stamp_density, body_size, dup_heading, overlong_line, pointer_missing, citation_resolution, demand, narrow_name, description_chars, quality_low'
    assert.deepEqual(health.probe('no_such_signal'), { signal: 'no_such_signal', detail: [`unknown-signal 'no_such_signal' (allowed: ${allowed})`] })
    assert.deepEqual(health.probe('no_such_signal', 'deploy-alpha'), { signal: 'no_such_signal', target: 'deploy-alpha', detail: [`unknown-signal 'no_such_signal' (allowed: ${allowed})`] })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 2. dedup / prefix: same calculators, budget truncation, unreadable   */
/* ================================================================== */

test('dedup_group/prefix_cluster: exact-hash + Jaccard groups, budget truncation note, unreadable never reads as none', async () => {
  assert.deepEqual(computePrefixClusters(['deploy-service', 'deploy-alpha', 'deploy-beta', 'other']), [{ key: 'deploy', members: ['deploy-service', 'deploy-alpha', 'deploy-beta'] }])
  assert.deepEqual(computePrefixClusters(['solo', 'solo-two', 'solo-three', 'solo-four']), [{ key: 'solo', members: ['solo', 'solo-two', 'solo-three', 'solo-four'] }])
  assert.deepEqual(computeDedupGroups({ contents: new Map([['a', 'x y z'], ['b', 'p q r']]), maxPairComparisons: 0 }), { groups: [], truncated: true })
  assert.deepEqual(computeDedupGroups({ contents: new Map([['a', 'x y z'], ['b', 'p q r']]) }), { groups: [], truncated: false })

  // No groups + exhausted budget → unknown 'truncated' in facts, explicit note in probe.
  const distinct = [snapshot({ name: 'a', body: 'x y z' }), snapshot({ name: 'b', body: 'p q r' })]
  assert.deepEqual(computeProbe('dedup_group', undefined, distinct, { maxPairComparisons: 0 }), { signal: 'dedup_group', detail: ['note: dedup scan truncated at the pair-comparison budget; groups may be incomplete'] })
  const truncated = computeDriftSignals(distinct, DEFAULT_HEALTH_THRESHOLDS, { maxPairComparisons: 0 })
  assert.equal(truncated.dedupTruncated, true)
  expectSignal(truncated.library, 'dedup_group', 'unknown', 'truncated', { threshold: 'size >= 2', detail: 'the pair-comparison budget was exhausted before every pair was examined; no groups found so far is not "none"' })

  // Groups found + exhausted budget → over with the truncation suffix; probe keeps group lines + note.
  const grouped = [snapshot({ name: 'a', body: 'x y z' }), snapshot({ name: 'b', body: 'x y z' }), snapshot({ name: 'c', body: 'p q r' })]
  assert.deepEqual(computeProbe('dedup_group', undefined, grouped, { maxPairComparisons: 0 }), { signal: 'dedup_group', detail: ['a ~ b', 'note: dedup scan truncated at the pair-comparison budget; groups may be incomplete'] })
  const groupedReport = computeDriftSignals(grouped, DEFAULT_HEALTH_THRESHOLDS, { maxPairComparisons: 0 })
  expectSignal(groupedReport.library, 'dedup_group', 'over', 'a, b (dedup scan truncated at the pair-comparison budget)', { threshold: 'size >= 2', detail: 'members=a|b' })

  // Only unreadable skills: content signals stay unknown; dedup cannot claim "none".
  const brokenOnly = computeDriftSignals([snapshot({ name: 'broken', body: null })])
  expectSignal(brokenOnly.library, 'dedup_group', 'unknown', 'incomplete', { threshold: 'size >= 2', detail: '1 unreadable skill(s) not compared; no groups found so far is not "none"' })
  assert.equal(brokenOnly.skills[0]?.readable, false)
  for (const id of ['stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'description_chars']) {
    assert.equal(brokenOnly.skills[0]!.signals.find((signal) => signal.id === id)?.verdict, 'unknown', `${id} must be unknown for an unreadable skill`)
  }
  expectSignal(brokenOnly.skills[0]!.signals, 'narrow_name', 'pass', 'none')
  expectSignal(brokenOnly.skills[0]!.signals, 'quality_low', 'unknown', 'not-assessed')

  // DB: duplicate group + one unreadable skill → group reported with an explicit "not compared" note.
  const f = await makeFixture()
  try {
    await addSkill(f, 'dup-a', SHARED_BODY)
    await addSkill(f, 'dup-b', SHARED_BODY)
    await addSkill(f, 'broken', 'placeholder')
    await seedBinary(f, 'skills/broken/SKILL.md', new Uint8Array([0, 1, 2, 3]))
    const health = new HealthService(f.host)
    assert.deepEqual(health.probe('dedup_group').detail, ['dup-a ~ dup-b', 'note: 1 unreadable skill(s) not compared; groups may be incomplete'])
    expectSignal(driftOf(health).library, 'dedup_group', 'over', 'dup-a, dup-b (1 unreadable skill(s) not compared)', { threshold: 'size >= 2', detail: 'members=dup-a|dup-b; 1 unreadable skill(s) not compared' })
    // Library-level usage_observed is unknown while any skill has no definite usage value.
    expectSignal(driftOf(health).library, 'usage_observed', 'unknown', 'not-observed', { detail: 'usage window status missing' })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 3. Body signals: probe and facts agree (single calculator)           */
/* ================================================================== */

test('probe vs facts: stamp_density/body_size/dup_heading/overlong_line read the same body facts', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'stamp-heavy', `${'x'.repeat(2500)}\n${STAMP_CHECK}\n`)
    await addSkill(f, 'deploy-service', 'Short body.')
    await addSkill(f, 'dup-heading', '## Details\n\none\n\n## Details\n\ntwo\n\n## Other\n\nx')
    await addSkill(f, 'long-lines', `alpha\n${'a'.repeat(1500)}\n${'b'.repeat(1501)}\n${'c'.repeat(1600)}\nend`)
    const health = new HealthService(f.host)
    const drift = driftOf(health)
    const signals = (name: string) => drift.skills.find((skill) => skill.name === name)!.signals

    // stamp_density: above MIN_STAMP_BODY_CHARS → density/KB; probe details are computed from the same whole SKILL.md text.
    const stampText = f.skill.read('stamp-heavy')!
    assert.ok(stampText.length >= MIN_STAMP_BODY_CHARS)
    const stamps = stampText.match(HEALTH_STAMP_RE) ?? []
    const kb = Math.max(1, stampText.length / 1024)
    const density = stamps.length / kb
    assert.deepEqual(health.probe('stamp_density', 'stamp-heavy').detail, [`stamp_density=${density.toFixed(2)}/KB (${stamps.length} stamps / ${Math.round(kb)}KB)`, ...stamps.slice(0, 10).map((stamp) => `stamp: ${stamp}`)])
    expectSignal(signals('stamp-heavy'), 'stamp_density', 'over', `${density.toFixed(2)}/KB`, { threshold: '2/KB' })
    assert.ok(stamps.length >= 6)
    // Below MIN_STAMP_BODY_CHARS: short bodies are not judged as log-like content.
    const shortText = f.skill.read('deploy-service')!
    assert.ok(shortText.length < MIN_STAMP_BODY_CHARS)
    assert.deepEqual(health.probe('stamp_density', 'deploy-service').detail, ['stamp_density=below-min-body', `body=${shortText.length} chars below MIN_STAMP_BODY_CHARS=${MIN_STAMP_BODY_CHARS}`])
    expectSignal(signals('deploy-service'), 'stamp_density', 'pass', 'below-min-body')

    // body_size: probe reports chars; facts report tokens/chars and the soft-line ratio.
    const deployText = f.skill.read('deploy-service')!
    assert.equal(health.probe('body_size', 'deploy-service').detail[0], `body=${deployText.length} chars`)
    assert.match(health.probe('body_size', 'deploy-service').detail[1] ?? '', /^soft_tokens_limit=\d+ tokens$/)
    expectSignal(signals('deploy-service'), 'body_size', 'pass', `${measureText(deployText).tokens.value} tokens / ${deployText.length} chars`, { threshold: '7273 tokens', detail: 'body=0.0x' })

    // dup_heading: same duplicate list, old probe vs facts spellings.
    assert.deepEqual(health.probe('dup_heading', 'dup-heading').detail, ['Details x2'])
    expectSignal(signals('dup-heading'), 'dup_heading', 'over', 'Details(2)', { threshold: 'count >= 2' })
    assert.deepEqual(health.probe('dup_heading', 'deploy-service').detail, ['dup_heading=none'])

    // overlong_line: 1-based line numbers of the 1501/1600-grapheme lines; the 1500 line is not over.
    const longLines = f.skill.read('long-lines')!.split('\n')
    const line1501 = longLines.indexOf('b'.repeat(1501)) + 1
    const line1600 = longLines.indexOf('c'.repeat(1600)) + 1
    assert.deepEqual(health.probe('overlong_line', 'long-lines').detail, [`line ${line1501}: 1501 chars`, `line ${line1600}: 1600 chars`])
    expectSignal(signals('long-lines'), 'overlong_line', 'over', `${line1501}:1501, ${line1600}:1600`, { threshold: '1500' })
    assert.deepEqual(health.probe('overlong_line', 'deploy-service').detail, ['overlong_line=none'])
    // Astral text: the stamp gate/unit is code points in BOTH probe and facts (old probe used UTF-16 length and could disagree).
    const astral = snapshot({ name: 'astral', body: '😀'.repeat(1001), supportFiles: [] })
    assert.deepEqual(computeProbe('stamp_density', 'astral', [astral]).detail, ['stamp_density=below-min-body', 'body=1001 chars below MIN_STAMP_BODY_CHARS=2000'])
    expectSignal(computeDriftSignals([astral]).skills[0]!.signals, 'stamp_density', 'pass', 'below-min-body')
    // A support file proven over the content cap rides body_size detail (facts only; the probe keeps its old shape).
    await addSkill(f, 'support-heavy', 'See references/big.md.')
    await addSupport(f, 'support-heavy', 'references/big.md', 'y'.repeat(100_001))
    const heavy = driftOf(health).skills.find((skill) => skill.name === 'support-heavy')!.signals
    assert.ok(heavy.find((signal) => signal.id === 'body_size')?.detail?.includes('; oversize support file(s): references/big.md(100001)'))
    assert.equal(health.probe('body_size', 'support-heavy').detail.length, 2)
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 4. description_chars / narrow_name                                   */
/* ================================================================== */

test('description_chars: missing → unknown, length + 160-grapheme truncated preview; narrow_name shapes', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'long-desc', 'Body.', 'd'.repeat(175))
    await addSkill(f, 'short-desc', 'Body.', 'Short.')
    await rawWrite(f, 'skills/no-desc/SKILL.md', 'no frontmatter at all\n')
    await addSkill(f, 'err-timeout', 'Body.')
    await addSkill(f, 'pr-123', 'Body.')
    const health = new HealthService(f.host)
    const drift = driftOf(health)
    const signals = (name: string) => drift.skills.find((skill) => skill.name === name)!.signals

    assert.deepEqual(health.probe('description_chars', 'long-desc').detail, ['description=175 chars', `desc-text: ${'d'.repeat(160)}…(truncated: 175 total)`])
    expectSignal(signals('long-desc'), 'description_chars', 'over', '175', { threshold: '60' })
    assert.deepEqual(health.probe('description_chars', 'short-desc').detail, ['description=6 chars', 'desc-text: Short.'])
    expectSignal(signals('short-desc'), 'description_chars', 'pass', '6', { threshold: '60' })
    // Missing description (readable no-frontmatter skill): unknown/missing, never a fabricated pass.
    assert.deepEqual(health.probe('description_chars', 'no-desc').detail, ['description=missing'])
    expectSignal(signals('no-desc'), 'description_chars', 'unknown', 'missing', { threshold: '60' })

    // narrow_name: old patterns (error-string / pr-number); a normal name is a pass.
    assert.deepEqual(health.probe('narrow_name', 'err-timeout').detail, ['narrow shape: error-string'])
    expectSignal(signals('err-timeout'), 'narrow_name', 'over', 'error-string', { detail: 'name=err-timeout' })
    assert.deepEqual(health.probe('narrow_name', 'pr-123').detail, ['narrow shape: pr-number'])
    assert.deepEqual(health.probe('narrow_name', 'short-desc').detail, ['narrow_name=none'])
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 5. pointer_missing (CS-06/09)                                        */
/* ================================================================== */

test('pointer_missing: resolved/lexical targets (CS-09), directory rows excluded (CS-06), one-hop unhooked, partial/unknown', async () => {
  const f = await makeFixture()
  try {
    // CS-09: "See data.md" does NOT point at references/a.md (old basename substring said it did).
    await addSkill(f, 'tiny-note', 'See data.md for details.')
    await addSupport(f, 'tiny-note', 'references/a.md', '# A\n')
    // deploy-service: body cites deploy-common.md; guide.md unpointed; a directory-looking row is not a support file (CS-06).
    await addSkill(f, 'deploy-service', 'Both cite references/deploy-common.md.')
    await addSupport(f, 'deploy-service', 'references/deploy-common.md', '# Common\n')
    await addSupport(f, 'deploy-service', 'references/guide.md', '# Guide\n')
    await rawWrite(f, 'skills/deploy-service/references/archive', 'directory-looking row')
    // one-hop: body points child; child points guide → missing none, body-only unhooked shows guide.
    await addSkill(f, 'one-hop', 'See references/child.md.')
    await addSupport(f, 'one-hop', 'references/child.md', 'See guide.md.')
    await addSupport(f, 'one-hop', 'references/guide.md', '# Guide\n')

    const health = new HealthService(f.host)
    const drift = driftOf(health)
    const signals = (name: string) => drift.skills.find((skill) => skill.name === name)!.signals

    // CS-06: the directory-looking row never appears in the support listing nor in the pointers.
    assert.deepEqual(health.snapshot().skills.find((skill) => skill.name === 'deploy-service')?.supportFiles, ['references/deploy-common.md', 'references/guide.md'])
    assert.deepEqual(health.probe('pointer_missing', 'deploy-service').detail, ['no body reference: references/guide.md'])
    expectSignal(signals('deploy-service'), 'pointer_missing', 'over', 'references/guide.md')
    assert.deepEqual(health.probe('pointer_missing', 'tiny-note').detail, ['no body reference: references/a.md'])
    expectSignal(signals('tiny-note'), 'pointer_missing', 'over', 'references/a.md')
    // one-hop: reachable through the child → not missing; facts keep the body-only `unhooked` evidence.
    assert.deepEqual(health.probe('pointer_missing', 'one-hop').detail, [])
    expectSignal(signals('one-hop'), 'pointer_missing', 'pass', 'none', { detail: 'unhooked=1: references/guide.md' })

    // Pure: support listing unknown → explicit unknown (never folded to empty).
    const unknown = snapshot({ name: 'u', body: 'See references/a.md.', supportFiles: null })
    assert.deepEqual(computeProbe('pointer_missing', 'u', [unknown]), { signal: 'pointer_missing', target: 'u', detail: ['pointer_missing=unknown (support files not enumerated)'] })
    expectSignal(computeDriftSignals([unknown]).skills[0]!.signals, 'pointer_missing', 'unknown', 'not-enumerated', { detail: 'support files not enumerated' })

    // Pure: a partial support scan is unknown when some file is unpointed; a pass is provable when the body points every file.
    const partialUnpointed = snapshot({ name: 'p', body: 'See references/a.md.', supportFiles: ['references/a.md', 'references/b.md'], supportCitations: new Map(), supportCitationsComplete: false })
    assert.deepEqual(computeProbe('pointer_missing', 'p', [partialUnpointed]), { signal: 'pointer_missing', target: 'p', detail: ['pointer_missing=unknown (support scan incomplete; unpointed=1 so far)', 'no body reference: references/b.md', 'support contents partially unreadable — a missing pointer is not proven'] })
    assert.equal(computeDriftSignals([partialUnpointed]).skills[0]!.signals.find((signal) => signal.id === 'pointer_missing')?.verdict, 'unknown')
    const partialAllPointed = snapshot({ name: 'p', body: 'See references/a.md and references/b.md.', supportFiles: ['references/a.md', 'references/b.md'], supportCitations: new Map(), supportCitationsComplete: false })
    assert.deepEqual(computeProbe('pointer_missing', 'p', [partialAllPointed]), { signal: 'pointer_missing', target: 'p', detail: ['pointer_missing=unknown (support scan incomplete; no missing pointers found so far)', 'support scan incomplete — completeness not proven'] })
    assert.equal(computeDriftSignals([partialAllPointed]).skills[0]!.signals.find((signal) => signal.id === 'pointer_missing')?.verdict, 'pass')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 6. citation_resolution: body + per-support base; dangling/partial/truncated */
/* ================================================================== */

test('citation_resolution: body and each support file resolve from their own base; dangling/partial/truncated never read clean', async () => {
  const f = await makeFixture()
  try {
    // cit-mix: body has one dangling + one resolved; helper.md resolves relative to references/ (its own base).
    await addSkill(f, 'cit-mix', 'See references/missing.md and references/present.md.')
    await addSupport(f, 'cit-mix', 'references/present.md', '# Present\n')
    await addSupport(f, 'cit-mix', 'references/helper.md', 'See [ok](present.md) and [lost](lost.md).')
    await addSkill(f, 'cit-clean', 'See references/a.md.')
    await addSupport(f, 'cit-clean', 'references/a.md', '# A\n')
    // many-refs: 505 distinct refs → scan stops at the 500-ref budget.
    await addSkill(f, 'many-refs', Array.from({ length: 505 }, (_, index) => `ref ${index}: references/a.md`).join('\n'))
    await addSupport(f, 'many-refs', 'references/a.md', '# A\n')
    // partial: a listed support file is binary → support scan incomplete; b.md unpointed.
    await addSkill(f, 'partial', 'See references/a.md.')
    await addSupport(f, 'partial', 'references/a.md', 'placeholder')
    await seedBinary(f, 'skills/partial/references/a.md', new Uint8Array([1, 2, 3]))
    await addSupport(f, 'partial', 'references/b.md', '# B\n')

    const health = new HealthService(f.host)
    const drift = driftOf(health)
    const signals = (name: string) => drift.skills.find((skill) => skill.name === name)!.signals

    // cit-mix: 2 body citations + 2 support citations (present + lost, from references/helper.md's own base).
    assert.deepEqual(health.probe('citation_resolution', 'cit-mix').detail, ['dangling SKILL.md:references/missing.md:8', 'dangling references/helper.md:references/lost.md:1'])
    expectSignal(signals('cit-mix'), 'citation_resolution', 'over', 'dangling=2/4', { threshold: 'dangling=0', detail: 'missing: SKILL.md:references/missing.md, references/helper.md:references/lost.md' })
    const mixHealth = citationHealth(health.snapshot().skills.find((skill) => skill.name === 'cit-mix')!)
    assert.deepEqual({ scanned: mixHealth.scanned, truncated: mixHealth.truncated, incomplete: mixHealth.incomplete, cited: mixHealth.cited, foreign: mixHealth.foreign }, { scanned: true, truncated: false, incomplete: false, cited: 4, foreign: 0 })
    assert.deepEqual(mixHealth.dangling.map((ref) => `${ref.file}:${ref.target}:${ref.line}`), ['SKILL.md:references/missing.md:8', 'references/helper.md:references/lost.md:1'])

    // cit-clean: one resolved body citation.
    assert.deepEqual(health.probe('citation_resolution', 'cit-clean').detail, ['dangling=0 of 1 (foreign=0)'])
    expectSignal(signals('cit-clean'), 'citation_resolution', 'pass', 'citations=1 foreign=0')

    // many-refs: budget hit → unknown/truncated, never clean; report scan is partial/truncated.
    assert.deepEqual(health.probe('citation_resolution', 'many-refs').detail, ['scan truncated at 500 refs'])
    expectSignal(signals('many-refs'), 'citation_resolution', 'unknown', 'truncated at 500 refs', { detail: 'partial scan — not a clean verdict' })

    // partial: unreadable support content → incomplete scan reported as partial, never clean; pointer also unknown.
    assert.deepEqual(health.probe('citation_resolution', 'partial').detail, ['partial support scan (dangling=0 so far)'])
    expectSignal(signals('partial'), 'citation_resolution', 'unknown', 'partial support scan (dangling=0 so far)', { detail: 'a support file could not be read — not a clean verdict' })
    assert.deepEqual(health.probe('pointer_missing', 'partial').detail, ['pointer_missing=unknown (support scan incomplete; unpointed=1 so far)', 'no body reference: references/b.md', 'support contents partially unreadable — a missing pointer is not proven'])
    expectSignal(signals('partial'), 'pointer_missing', 'unknown', 'unpointed=1 (support scan incomplete)', { detail: 'references/b.md' })

    const report = health.assessHealth()
    assert.equal(report.scan.truncated, true)
    assert.equal(report.scan.status, 'partial')
    assert.deepEqual(report.scan.supportIncomplete, ['partial'])
    assert.ok(report.scan.reasons.some((reason) => reason.includes('citation scan hit its ref budget')))
    assert.ok(report.scan.reasons.some((reason) => reason.includes('unreadable support content: partial')))

    // Pure: support listing unknown → not scanned (never a fabricated clean pass).
    const unscanned = snapshot({ name: 'u', body: 'See references/a.md.', supportFiles: null })
    assert.deepEqual(computeProbe('citation_resolution', 'u', [unscanned]), { signal: 'citation_resolution', target: 'u', detail: ['not-scanned (support files not enumerated)'] })
    expectSignal(computeDriftSignals([unscanned]).skills[0]!.signals, 'citation_resolution', 'unknown', 'not-scanned', { detail: 'support-file list missing' })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 7. usage_observed tri-state + demand (window/cold/retire/no-age)     */
/* ================================================================== */

test('usage_observed tri-state and demand: unknown → unobserved → observed; not-enumerated/window-closed/cold/retire/no-age', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'alpha', 'See references/used.md.')
    await addSupport(f, 'alpha', 'references/used.md', '# Used\n')
    await addSupport(f, 'alpha', 'references/cold.md', '# Cold\n')
    await addSkill(f, 'beta', 'No citations here.')
    await addSupport(f, 'beta', 'references/only.md', '# Only\n')
    await addSkill(f, 'no-record', 'No usage row for me.')
    await addSupport(f, 'no-record', 'references/z.md', '# Z\n')
    const health = new HealthService(f.host)

    // 1) Fresh home: no usage evidence → unknown; demand's window is closed (zero is not evidence).
    assert.equal(health.snapshot().usageObserved, 'unknown')
    assert.deepEqual(health.probe('usage_observed'), { signal: 'usage_observed', detail: ['usage_observed=unknown'] })
    assert.deepEqual(health.probe('demand', 'alpha'), { signal: 'demand', target: 'alpha', detail: ['window-closed (no observed reads yet)'] })
    expectSignal(driftOf(health).library, 'usage_observed', 'unknown', 'not-observed', { detail: 'usage window status missing' })
    expectSignal(driftOf(health).skills.find((skill) => skill.name === 'alpha')!.signals, 'demand', 'unknown', 'window-closed', { detail: 'no observed reads yet: zero is not evidence' })

    // 2) usage.enabled=false → usage unavailable (unknown) even with an observed row on disk; quality reads unknown too.
    await addUsage(f, [{ name: 'alpha', meta: { view_count: 1, quality_score: 0.82, created_at: '2020-01-01T00:00:00.000Z', last_viewed_at: '2020-01-02T00:00:00.000Z' } }])
    f.config['skills.usage.enabled'] = false
    const disabled = new HealthService(f.host)
    assert.equal(disabled.snapshot().usageObserved, 'unknown')
    assert.deepEqual(disabled.probe('usage_observed').detail, ['usage_observed=unknown'])
    assert.deepEqual(disabled.probe('quality_low', 'alpha').detail, ['quality=unknown'])
    assert.deepEqual(disabled.probe('demand', 'alpha').detail, ['window-closed (no observed reads yet)'])
    assert.equal(disabled.rows().find((row) => row.name === 'alpha')?.dims?.churnReads, null)
    delete f.config['skills.usage.enabled']

    // 3) rows exist but no positive view_count → unobserved (window open, zero reads); demand stays window-closed; quality is read.
    await addUsage(f, [
      { name: 'alpha', meta: { view_count: 0, quality_score: 0.82, created_at: '2020-01-01T00:00:00.000Z', last_viewed_at: null } },
      { name: 'beta', window: 'legacy', meta: { view_count: 0, created_at: '2020-01-01T00:00:00.000Z', last_viewed_at: null } },
    ])
    const unobserved = new HealthService(f.host)
    assert.equal(unobserved.snapshot().usageObserved, 'unobserved')
    assert.deepEqual(unobserved.probe('usage_observed').detail, ['usage_observed=unobserved'])
    expectSignal(driftOf(unobserved).library, 'usage_observed', 'pass', 'unobserved')
    assert.deepEqual(unobserved.probe('demand', 'alpha').detail, ['window-closed (no observed reads yet)'])
    assert.deepEqual(unobserved.probe('quality_low', 'alpha').detail, ['quality=0.82'])
    assert.equal(unobserved.rows().find((row) => row.name === 'alpha')?.dims?.churnPatches, null)

    // 4) one observed read opens the window library-wide; cold + retirement candidates need age/citations (all known here).
    await addUsage(f, [{ name: 'alpha', meta: { view_count: 1, patch_count: 2, quality_score: 0.82, created_at: '2020-01-01T00:00:00.000Z', last_viewed_at: '2020-01-02T00:00:00.000Z', support_reads: { 'references/used.md': 2 } } }])
    f.setNow(1_700_000_000_000)
    const now = 1_700_000_000_001
    const alphaIdle = Math.floor((now - Date.parse('2020-01-02T00:00:00.000Z')) / 86_400_000)
    const betaIdle = Math.floor((now - Date.parse('2020-01-01T00:00:00.000Z')) / 86_400_000)
    const observed = new HealthService(f.host)
    assert.equal(observed.snapshot().usageObserved, 'observed')
    assert.deepEqual(observed.probe('usage_observed').detail, ['usage_observed=observed'])
    expectSignal(driftOf(observed).library, 'usage_observed', 'pass', 'observed')
    // alpha: used.md was read (demand 2), cold.md was not → cold=1/2 + retirement candidate (idle from last_viewed_at).
    assert.deepEqual(observed.probe('demand', 'alpha').detail, ['never read: references/cold.md', `retire candidate: references/cold.md (idle ${alphaIdle}d)`])
    expectSignal(driftOf(observed).skills.find((skill) => skill.name === 'alpha')!.signals, 'demand', 'over', 'cold=1/2', { threshold: 'cold=0', detail: `never read: references/cold.md · retire≥30d: references/cold.md(${alphaIdle}d)` })
    // beta: only a legacy usage row → its meta is the fallback (created_at anchors idle); no reads → cold=1/1, candidate.
    assert.deepEqual(observed.probe('demand', 'beta').detail, ['never read: references/only.md', `retire candidate: references/only.md (idle ${betaIdle}d)`])
    // no-record: library window is open, but the skill has no usage record → cold reported, retirement age unknown.
    assert.deepEqual(observed.probe('demand', 'no-record').detail, ['never read: references/z.md', 'retire: no-age'])
    expectSignal(driftOf(observed).skills.find((skill) => skill.name === 'no-record')!.signals, 'demand', 'over', 'cold=1/1', { threshold: 'cold=0', detail: 'never read: references/z.md · retire: age unknown' })

    // Known-empty support listing → not-enumerated (probe keeps the old wording; facts say not enumerated).
    await addSkill(f, 'no-support', 'Nothing attached.')
    assert.deepEqual(observed.probe('demand', 'no-support').detail, ['support-files=empty (enumerated)'])
    expectSignal(driftOf(observed).skills.find((skill) => skill.name === 'no-support')!.signals, 'demand', 'unknown', 'not-enumerated', { detail: 'support files not enumerated' })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 8. quality_low + feedback warn union + bounded event windows         */
/* ================================================================== */

test('quality_low and the warn union: usage quality/feedback flags + feedback.recorded events; empty quality stays unknown', async () => {
  const f = await makeFixture()
  try {
    for (const name of ['low-quality', 'ok-quality', 'no-quality', 'fb-writer', 'fb-event', 'fb-meta', 'fb-bad']) await addSkill(f, name, 'Body.')
    await addUsage(f, [
      { name: 'low-quality', meta: { view_count: 1, quality_score: 0.2, quality_warn: true } },
      { name: 'ok-quality', meta: { view_count: 1, quality_score: 0.82 } },
      { name: 'fb-meta', meta: { view_count: 1, feedback_warn: true } },
    ])
    // Real writer path: skill_manage feedback → usage meta feedback_warn + feedback.recorded event (numeric `at`).
    const result = await f.writer.execute({ actor: MODEL, origin: 'foreground', args: { action: 'feedback', name: 'fb-writer', problem: 'wrong', note: 'outdated info' } })
    assert.equal(result.ok, true)
    // Event-only feedback (ISO `at`, no usage meta) + malformed payloads that must be ignored.
    await seedEvents(f, [
      { type: 'feedback.recorded', payload: { skillId: 'fb-event', problem: 'incomplete', note: 'missing step', source: 'test', at: '2026-01-01T00:00:00.000Z', feedbackId: 'fb_1' } },
      { type: 'feedback.recorded', payload: { skillId: 123, note: 'malformed' } },
      { type: 'feedback.recorded', payload: { skillId: 'fb-bad', problem: 42 } },
    ])

    const health = new HealthService(f.host)
    const report = health.assessHealth()
    const snap = (name: string) => health.snapshot().skills.find((skill) => skill.name === name)!

    // quality_low: absent → unknown, present → threshold judgement.
    assert.deepEqual(health.probe('quality_low', 'low-quality').detail, ['quality=0.20'])
    assert.deepEqual(health.probe('quality_low', 'ok-quality').detail, ['quality=0.82'])
    assert.deepEqual(health.probe('quality_low', 'no-quality').detail, ['quality=unknown'])
    expectSignal(report.skills.find((skill) => skill.name === 'low-quality')!.signals, 'quality_low', 'over', '0.20', { threshold: '0.3' })
    expectSignal(report.skills.find((skill) => skill.name === 'ok-quality')!.signals, 'quality_low', 'pass', '0.82', { threshold: '0.3' })
    expectSignal(report.skills.find((skill) => skill.name === 'no-quality')!.signals, 'quality_low', 'unknown', 'not-assessed')
    assert.equal(report.rows.find((row) => row.name === 'no-quality')?.verdict, 'healthy')

    // Feedback read models: writer path (meta + event), event-only, meta-only, malformed ignored.
    assert.deepEqual(snap('fb-writer').feedback, { positive: 0, negative: 1, score: -1, warn: true, lastNote: 'outdated info' })
    assert.deepEqual(snap('fb-event').feedback, { positive: 0, negative: 1, score: -1, warn: true, lastNote: 'missing step' })
    assert.deepEqual(snap('fb-meta').feedback, { positive: 0, negative: 0, score: null, warn: true })
    assert.deepEqual(snap('fb-bad').feedback, { positive: 0, negative: 0, score: null, warn: false })

    // Union warn = quality_warn || feedback_warn; no evidence → false; quality alone does not flip feedback.
    assert.deepEqual(
      Object.fromEntries(['low-quality', 'ok-quality', 'no-quality', 'fb-writer', 'fb-event', 'fb-meta', 'fb-bad'].map((name) => [name, [snap(name).qualityWarn, snap(name).feedback!.warn, snap(name).warn]])),
      {
        'low-quality': [true, false, true],
        'ok-quality': [false, false, false],
        'no-quality': [false, false, false],
        'fb-writer': [false, true, true],
        'fb-event': [false, true, true],
        'fb-meta': [false, true, true],
        'fb-bad': [false, false, false],
      },
    )
    assert.deepEqual(report.warned, ['fb-event', 'fb-meta', 'fb-writer', 'low-quality'])
    assert.deepEqual(report.warnUnknown, [])
  } finally {
    await f.close()
  }
})

test('paged event reads: >5000 feedback and hard-cap events remain complete, never fabricated unknown', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'warned-skill', 'Body.')
    await addSkill(f, 'quiet', 'Body.')
    await seedEvents(f, Array.from({ length: 5001 }, (_, index) => ({ type: 'feedback.recorded', payload: { skillId: 'warned-skill', problem: 'wrong', note: `n${index}`, source: 'test', at: '2026-01-01T00:00:00.000Z', feedbackId: `fb_${index}` } })))
    await seedEvents(f, Array.from({ length: 5001 }, () => ({ type: 'legacy.record', payload: { legacyType: 'hard-cap', target: 'warned-skill' } })))
    await addUsage(f, [{ name: 'warned-skill', meta: { view_count: 1, hard_cap_hits: 2 } }])

    const health = new HealthService(f.host)
    const report = health.assessHealth()
    const snap = (name: string) => health.snapshot().skills.find((skill) => skill.name === name)!
    // warned-skill: events give a definite warn; usage meta hard_cap_hits wins over the legacy fallback.
    assert.equal(snap('warned-skill').feedback!.warn, true)
    assert.equal(snap('warned-skill').warn, true)
    assert.equal(snap('warned-skill').hardCapHits, 2)
    assert.equal(snap('quiet').feedback!.warn, false)
    assert.equal(snap('quiet').warn, false)
    assert.equal(snap('quiet').hardCapHits, 0)
    assert.deepEqual(report.warned, ['warned-skill'])
    assert.deepEqual(report.warnUnknown, [])
    assert.equal(report.rows.find((row) => row.name === 'quiet')?.hardCapHits, 0)
    assert.equal(report.rows.find((row) => row.name === 'quiet')?.verdict, 'healthy')
    assert.equal(report.scan.truncated, false)
    assert.equal(report.scan.status, 'complete')
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 9. rows / findings: pure rule table + DB rules (hard-cap, churn, etc.) */
/* ================================================================== */

test('lintSkill/assessStructureHealth/buildHealthRows: rule table, thresholds (incl. legacy chars), uncalibrated references-sprawl, CS-10 guard', () => {
  const rules = (facts: LintFacts) => lintSkill(facts).map((finding) => finding.rule)
  assert.deepEqual(rules(lintFacts()), [])
  assert.deepEqual(lintSkill(lintFacts({ overSoftLine: true })).map((finding) => [finding.rule, finding.severity]), [['body-oversize', 'warn']])
  assert.deepEqual(lintSkill(lintFacts({ overSoftLine: true, overTwiceSoftLine: true })).map((finding) => [finding.rule, finding.severity]), [['body-oversize-2x', 'error']])
  assert.deepEqual(lintSkill(lintFacts({ readable: false }, { bodyChars: null, bodyTokens: null })).map((finding) => [finding.rule, finding.severity]), [['unreadable-skill', 'error']])
  // body-without-support: known-empty support fires; unknown support (null) stays silent (CS-10).
  assert.deepEqual(rules(lintFacts({}, { supportGroups: 0, supportFiles: 0, bodyTokens: 4000 })), ['body-without-support'])
  assert.deepEqual(rules(lintFacts({}, { supportGroups: 0, supportFiles: null, bodyTokens: 4000 })), [])
  // write-ghost: patches at/above the bar with zero reads only.
  assert.deepEqual(rules(lintFacts({}, { churnPatches: 20, churnReads: 0 })), ['write-ghost'])
  assert.deepEqual(rules(lintFacts({}, { churnPatches: 20, churnReads: 1 })), [])
  // scope-overloaded: hits >= 3 with >= 3 support files.
  assert.deepEqual(rules(lintFacts({}, { hardCapHits: 3, supportFiles: 3 })), ['scope-overloaded'])
  assert.deepEqual(rules(lintFacts({}, { hardCapHits: 3, supportFiles: 2 })), [])
  // stamp-density: count is the raw stamp hits.
  assert.deepEqual(lintSkill(lintFacts({}, { stampDensityPerKb: 2.5, stampHits: 7 })).map((finding) => [finding.rule, finding.count]), [['stamp-density', 7]])

  // Thresholds: token budget wins; the deprecated char line converts once on the 2.75 basis (20000 → 7273).
  assert.equal(softBodyTokenBudget(DEFAULT_HEALTH_THRESHOLDS), 7273)
  assert.equal(softBodyTokenBudget({ softBodyChars: 20_000, stampDensityPerKb: 2, churnMinPatches: 20, hardCapMinHits: 3 }), 7273)
  assert.equal(softBodyTokenBudget({ softBodyTokens: 5000, softBodyChars: 20_000, stampDensityPerKb: 2, churnMinPatches: 20, hardCapMinHits: 3 }), 5000)

  // assessStructureHealth: judged token line and verdicts (30k ASCII → 10000 tokens warn; 50k → 16667 needs-restructure).
  const warn = assessStructureHealth({ skillName: 'big', bodyChars: 30_000, bodyText: 'x'.repeat(30_000), supportGroups: 1, supportFiles: 1 })
  assert.equal(warn.verdict, 'warn')
  assert.equal(warn.dims.bodyTokens, 10_000)
  assert.deepEqual(warn.findings.map((finding) => finding.rule), ['body-oversize'])
  const twice = assessStructureHealth({ skillName: 'huge', bodyChars: 50_000, bodyText: 'x'.repeat(50_000), supportGroups: 1, supportFiles: 1 })
  assert.equal(twice.verdict, 'needs-restructure')
  assert.equal(twice.dims.bodyTokens, 16_667)
  assert.deepEqual(twice.findings.map((finding) => finding.rule), ['body-oversize-2x'])
  // Stamp measurement runs on the code-point basis and only above MIN_STAMP_BODY_CHARS.
  const stampText = `${'x'.repeat(2600)}${STAMP_CHECK}`
  const stamped = assessStructureHealth({ skillName: 's', bodyChars: stampText.length, bodyText: stampText, supportGroups: 0, supportFiles: 0 })
  const expectedHits = (stampText.match(HEALTH_STAMP_RE) ?? []).length
  assert.equal(stamped.dims.stampHits, expectedHits)
  assert.equal(stamped.dims.stampDensityPerKb, expectedHits / Math.max(1, stampText.length / 1024))
  assert.equal(assessStructureHealth({ skillName: 's', bodyChars: 351, bodyText: `${'x'.repeat(300)}${STAMP_CHECK}`, supportGroups: 1, supportFiles: 1 }).dims.stampDensityPerKb, null)

  // Rows: references-sprawl is report-only (countIsMeaningful=false); unreadable rows are explicit with null dims.
  const sprawl: DriftSkillSnapshot = { name: 'sprawl', body: '# Sprawl\n', supportFiles: Array.from({ length: 60 }, (_, index) => `references/f-${index}.md`), usageObserved: false }
  const sprawlRow = buildHealthRows([sprawl])[0]!
  assert.equal(sprawlRow.verdict, 'warn')
  const sprawlFinding = sprawlRow.findings.find((finding) => finding.rule === 'references-sprawl')!
  assert.deepEqual({ count: sprawlFinding.count, countIsMeaningful: sprawlFinding.countIsMeaningful, line: sprawlFinding.line }, { count: 60, countIsMeaningful: false, line: null })
  assert.equal(sprawlRow.dims?.supportFiles, 60)
  const brokenRow = buildHealthRows([snapshot({ name: 'broken', body: null, supportFiles: [], hardCapHits: 4, protected: 'pinned' })])[0]!
  assert.equal(brokenRow.verdict, 'unreadable')
  assert.deepEqual(brokenRow.findings.map((finding) => [finding.rule, finding.countIsMeaningful]), [['unreadable-skill', true]])
  assert.deepEqual(brokenRow.dims, { bodyChars: null, bodyTokens: null, supportGroups: 0, supportFiles: null, churnPatches: null, churnReads: null, stampDensityPerKb: null })
  assert.deepEqual({ hardCapHits: brokenRow.hardCapHits, protection: brokenRow.protection }, { hardCapHits: 4, protection: 'pinned' })
  // CS-10: a large body with an unknown support listing must not warn "NO support files".
  const unknownSupportRow = buildHealthRows([snapshot({ name: 'big', body: `# big\n\n${'word '.repeat(4000)}`, supportFiles: null })])[0]!
  assert.deepEqual({ supportFiles: unknownSupportRow.dims?.supportFiles, supportGroups: unknownSupportRow.dims?.supportGroups, verdict: unknownSupportRow.verdict }, { supportFiles: null, supportGroups: 0, verdict: 'healthy' })
})

test('rows() from DB: scope-overloaded/write-ghost/stamp-density/body-without-support/unreadable rows + protection + hardCapHits', async () => {
  const f = await makeFixture()
  try {
    // cap-skill: 3 support files + hard_cap_hits 3 → scope-overloaded; read once so not write-ghost.
    await addSkill(f, 'cap-skill', 'See references/a.md and references/b.md and references/c.md.')
    for (const name of ['a', 'b', 'c']) await addSupport(f, 'cap-skill', `references/${name}.md`, `# ${name}\n`)
    // ghost: 20 patches, zero reads (another skill's read opens the usage window) → write-ghost.
    await addSkill(f, 'ghost', 'See references/g.md.')
    await addSupport(f, 'ghost', 'references/g.md', '# G\n')
    // stamper: long log-like body → stamp-density with the raw hit count.
    await addSkill(f, 'stamper', `${'x'.repeat(2600)}\n${STAMP_CHECK}`)
    await addSkill(f, 'big', 'word '.repeat(4000))
    // broken: binary SKILL.md + pinned marker → explicit unreadable row, protection kept.
    await addSkill(f, 'broken', 'placeholder')
    await seedBinary(f, 'skills/broken/SKILL.md', new Uint8Array([0, 1, 2, 3]))
    await rawWrite(f, 'markers/broken/.pinned', '')
    // corrupt-cap: an explicitly recorded malformed hard_cap_hits is unknown, never a legacy 0.
    await addSkill(f, 'corrupt-cap', 'Body.')
    await addUsage(f, [
      { name: 'cap-skill', meta: { view_count: 1, patch_count: 20, hard_cap_hits: 3 } },
      { name: 'ghost', meta: { view_count: 0, patch_count: 20 } },
      { name: 'corrupt-cap', meta: { view_count: 1, hard_cap_hits: 'oops' } },
    ])

    const health = new HealthService(f.host)
    const report = health.assessHealth()
    const rows = health.rows()
    assert.deepEqual(rows, report.rows)
    const row = (name: string) => rows.find((entry) => entry.name === name)!

    // cap-skill: hard-cap hits from usage meta + 3 support files → scope-overloaded; read once → no write-ghost.
    assert.deepEqual({ verdict: row('cap-skill').verdict, rules: row('cap-skill').findings.map((finding) => finding.rule), count: row('cap-skill').findings[0]?.count, hardCapHits: row('cap-skill').hardCapHits, supportFiles: row('cap-skill').dims?.supportFiles }, { verdict: 'warn', rules: ['scope-overloaded'], count: 3, hardCapHits: 3, supportFiles: 3 })
    assert.deepEqual({ patches: row('cap-skill').dims?.churnPatches, reads: row('cap-skill').dims?.churnReads }, { patches: 20, reads: 1 })
    // ghost: patches 20 with zero reads → write-ghost; hard-cap fallback is 0 (legacy read complete, no events).
    assert.deepEqual({ verdict: row('ghost').verdict, rules: row('ghost').findings.map((finding) => finding.rule), count: row('ghost').findings[0]?.count, hardCapHits: row('ghost').hardCapHits }, { verdict: 'warn', rules: ['write-ghost'], count: 20, hardCapHits: 0 })
    // corrupt-cap: malformed usage meta count → hardCapHits null (unknown), never folded to the legacy 0.
    assert.deepEqual({ verdict: row('corrupt-cap').verdict, hardCapHits: row('corrupt-cap').hardCapHits }, { verdict: 'healthy', hardCapHits: null })
    // stamper: stamp-density finding count = raw stamp hits of the whole SKILL.md text.
    const stampHits = (f.skill.read('stamper')!.match(HEALTH_STAMP_RE) ?? []).length
    assert.ok(stampHits >= 2)
    assert.deepEqual({ verdict: row('stamper').verdict, findings: row('stamper').findings.map((finding) => [finding.rule, finding.count]) }, { verdict: 'warn', findings: [['stamp-density', stampHits]] })
    // big: 20000-char body, no support → body-without-support only (under the 7273-token soft line).
    assert.deepEqual({ verdict: row('big').verdict, rules: row('big').findings.map((finding) => finding.rule), supportFiles: row('big').dims?.supportFiles, supportGroups: row('big').dims?.supportGroups }, { verdict: 'warn', rules: ['body-without-support'], supportFiles: 0, supportGroups: 0 })
    // broken: explicit unreadable row (never skipped, never "healthy"); pinned protection kept; hardCapHits known (0).
    assert.deepEqual({ verdict: row('broken').verdict, findings: row('broken').findings.map((finding) => [finding.rule, finding.severity]), protection: row('broken').protection, hardCapHits: row('broken').hardCapHits, dims: row('broken').dims }, { verdict: 'unreadable', findings: [['unreadable-skill', 'error']], protection: 'pinned', hardCapHits: 0, dims: { bodyChars: null, bodyTokens: null, supportGroups: 0, supportFiles: null, churnPatches: null, churnReads: null, stampDensityPerKb: null } })
    assert.deepEqual(report.warned, [])

    // Scan status is partial because one skill is unreadable; the report keeps the explicit list and reason.
    assert.deepEqual({ status: report.scan.status, unreadable: report.scan.unreadable, supportIncomplete: report.scan.supportIncomplete }, { status: 'partial', unreadable: ['broken'], supportIncomplete: [] })
    assert.ok(report.scan.reasons.includes('1 skill(s) unreadable: broken'))
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 10. Unreadable skills: explicit rows/assessments + probe unknown     */
/* ================================================================== */

test('unreadable SKILL.md: explicit unreadable row + readable:false assessment; probe/signals are unknown, never "no issues"', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'dup-a', SHARED_BODY)
    await addSkill(f, 'dup-b', SHARED_BODY)
    await addSkill(f, 'broken', 'placeholder')
    await seedBinary(f, 'skills/broken/SKILL.md', new Uint8Array([0, 1, 2, 3]))
    await addSupport(f, 'broken', 'references/x.md', '# X\n')
    await addUsage(f, [{ name: 'dup-a', meta: { view_count: 1, created_at: '2020-01-01T00:00:00.000Z', last_viewed_at: '2020-01-02T00:00:00.000Z' } }])

    const health = new HealthService(f.host)
    const report = health.assessHealth()
    const snap = health.snapshot()
    const broken = snap.skills.find((skill) => skill.name === 'broken')!
    assert.equal(broken.body, null)
    assert.deepEqual({ unreadable: snap.unreadable, supportFiles: broken.supportFiles }, { unreadable: ['broken'], supportFiles: ['references/x.md'] })

    // The skill stays in the facts with readable:false and unknown content signals; name/quality/demand remain assessable.
    const assessment = report.skills.find((skill) => skill.name === 'broken')!
    assert.equal(assessment.readable, false)
    assert.deepEqual(
      Object.fromEntries(assessment.signals.map((signal) => [signal.id, [signal.verdict, signal.value]])),
      {
        stamp_density: ['unknown', 'unreadable'], body_size: ['unknown', 'unreadable'], dup_heading: ['unknown', 'unreadable'],
        overlong_line: ['unknown', 'unreadable'], pointer_missing: ['unknown', 'unreadable'], citation_resolution: ['unknown', 'not-scanned'],
        demand: ['over', 'cold=1/1'], narrow_name: ['pass', 'none'], description_chars: ['unknown', 'unreadable'], quality_low: ['unknown', 'not-assessed'],
      },
    )
    expectSignal(assessment.signals, 'demand', 'over', 'cold=1/1', { threshold: 'cold=0', detail: 'never read: references/x.md · retire: age unknown' })

    // Probe on an unreadable target: explicit unknown/not-scanned details (never an empty "clean" list).
    assert.deepEqual(health.probe('stamp_density', 'broken').detail, ['stamp_density=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('body_size', 'broken').detail, ['body=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('dup_heading', 'broken').detail, ['dup_heading=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('overlong_line', 'broken').detail, ['overlong_line=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('pointer_missing', 'broken').detail, ['pointer_missing=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('citation_resolution', 'broken').detail, ['not-scanned (SKILL.md unreadable)'])
    assert.deepEqual(health.probe('description_chars', 'broken').detail, ['description=unknown (SKILL.md could not be read)'])
    assert.deepEqual(health.probe('narrow_name', 'broken').detail, ['narrow_name=none'])
    assert.deepEqual(health.probe('quality_low', 'broken').detail, ['quality=unknown'])
    // Demand still works: the support list and usage window are known; retirement has no age evidence for this skill.
    assert.deepEqual(health.probe('demand', 'broken').detail, ['never read: references/x.md', 'retire: no-age'])

    // Explicit unreadable row; the duplicate pair still reports with a "not compared" note.
    assert.equal(report.rows.find((row) => row.name === 'broken')?.verdict, 'unreadable')
    assert.equal(report.scan.status, 'partial')
    expectSignal(report.library, 'dedup_group', 'over', 'dup-a, dup-b (1 unreadable skill(s) not compared)', { threshold: 'size >= 2', detail: 'members=dup-a|dup-b; 1 unreadable skill(s) not compared' })
    assert.deepEqual(health.probe('dedup_group').detail, ['dup-a ~ dup-b', 'note: 1 unreadable skill(s) not compared; groups may be incomplete'])
    assert.deepEqual({ truncated: report.scan.truncated, unreadable: report.scan.unreadable }, { truncated: false, unreadable: ['broken'] })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 11. Loose reading: catalogInvalid flagged, no-frontmatter still visible */
/* ================================================================== */

test('catalogInvalid is flagged and the skill stays visible; a no-frontmatter skill is readable with description unknown (not unreadable)', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/bad-yaml/SKILL.md', '---\nname: bad-yaml\ndescription: Deploy: roll back\n---\n\n# Bad\n\nbody\n')
    await rawWrite(f, 'skills/no-desc/SKILL.md', 'no frontmatter at all\n')
    const health = new HealthService(f.host)
    const snap = health.snapshot()
    const report = health.assessHealth()
    const badYaml = snap.skills.find((skill) => skill.name === 'bad-yaml')!
    assert.equal(badYaml.body, f.skill.read('bad-yaml'))
    assert.deepEqual({ catalogInvalid: badYaml.catalogInvalid, description: badYaml.description }, { catalogInvalid: true, description: 'Deploy: roll back' })
    const badAssessment = report.skills.find((skill) => skill.name === 'bad-yaml')!
    assert.deepEqual({ catalogInvalid: badAssessment.catalogInvalid, readable: badAssessment.readable }, { catalogInvalid: true, readable: true })
    assert.deepEqual(health.probe('description_chars', 'bad-yaml').detail, ['description=17 chars', 'desc-text: Deploy: roll back'])
    assert.equal(report.rows.find((row) => row.name === 'bad-yaml')?.verdict, 'healthy')

    // No frontmatter: the whole file is the measured text (readable), description is missing, catalogInvalid stays false (old probe semantics).
    const noDescText = f.skill.read('no-desc')!
    const noDesc = snap.skills.find((skill) => skill.name === 'no-desc')!
    assert.deepEqual({ body: noDesc.body, description: noDesc.description, catalogInvalid: noDesc.catalogInvalid, unreadable: snap.unreadable }, { body: noDescText, description: undefined, catalogInvalid: false, unreadable: [] })
    assert.equal(health.probe('body_size', 'no-desc').detail[0], `body=${noDescText.length} chars`)
    assert.match(health.probe('body_size', 'no-desc').detail[1] ?? '', /^soft_tokens_limit=\d+ tokens$/)
    assert.deepEqual(health.probe('description_chars', 'no-desc').detail, ['description=missing'])
    assert.equal(report.rows.find((row) => row.name === 'no-desc')?.verdict, 'healthy')
    assert.deepEqual({ status: report.scan.status, reasons: report.scan.reasons, signalsVersion: report.signalsVersion }, { status: 'complete', reasons: [], signalsVersion: DRIFT_SIGNALS_VERSION })
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 12. Read is write-free (revision / contentRevision / quickStats)     */
/* ================================================================== */

test('health reads never write the DB: revision, contentRevision and quickStats are unchanged after every read model', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'alpha', 'See references/a.md.')
    await addSupport(f, 'alpha', 'references/a.md', '# A\n')
    await addSkill(f, 'beta', 'Body.')
    await addUsage(f, [{ name: 'alpha', meta: { view_count: 1, quality_score: 0.82 } }])
    await seedEvents(f, [{ type: 'feedback.recorded', payload: { skillId: 'alpha', problem: 'wrong', source: 'test', at: '2026-01-01T00:00:00.000Z', feedbackId: 'fb_1' } }])
    const before = f.home.read((reader) => ({ rev: reader.revision(), contentRev: reader.contentRevision(), stats: reader.quickStats() }))
    const health = new HealthService(f.host)
    health.snapshot()
    driftOf(health)
    health.rows()
    health.assessHealth()
    for (const signal of PROBE_SIGNALS) health.probe(signal, 'alpha')
    health.probe('dedup_group')
    health.probe('no_such_signal')
    const after = f.home.read((reader) => ({ rev: reader.revision(), contentRev: reader.contentRevision(), stats: reader.quickStats() }))
    assert.deepEqual(after, before)
    assert.equal(health.assessHealth().rev, before.rev)
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 13. Config thresholds + unknown support via HealthSkillReader stub   */
/* ================================================================== */

test('thresholds come from curator.health* config / options at call time; an unknown support listing is partial and never warns "no support"', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'medium', 'word '.repeat(160))
    await addSkill(f, 'stamps', `${'x'.repeat(2600)}\n${STAMP_CHECK}`)
    const mediumTokens = measureText(f.skill.read('medium')!).tokens.value
    const health = new HealthService(f.host)
    const rowOf = (service: HealthService, name: string) => service.rows().find((row) => row.name === name)!
    const rulesOf = (service: HealthService, name: string) => rowOf(service, name).findings.map((finding) => finding.rule)

    // Default soft line 7273: the medium body is healthy; the stamp body is over the 2/KB ceiling.
    assert.equal(rowOf(health, 'medium').verdict, 'healthy')
    assert.equal(rulesOf(health, 'stamps').includes('stamp-density'), true)

    // Lowering the token soft line re-judges at call time (config is never cached).
    f.config['curator.healthSoftBodyTokens'] = 200
    assert.ok(mediumTokens >= 200)
    assert.deepEqual(rulesOf(health, 'medium'), ['body-oversize', 'body-without-support'])
    // Tokens win over the deprecated character line when both are set.
    f.config['curator.healthSoftBodyChars'] = 500
    f.config['curator.healthSoftBodyTokens'] = 700
    assert.equal(rowOf(health, 'medium').verdict, 'healthy')
    delete f.config['curator.healthSoftBodyTokens']
    // Only the legacy character line: 500 chars → round(500 / 2.75) = 182 tokens → over (and over half the soft line → support warning).
    assert.deepEqual(rulesOf(health, 'medium'), ['body-oversize', 'body-without-support'])
    delete f.config['curator.healthSoftBodyChars']
    // Stamp ceiling from config: 10/KB makes the ~2.3/KB body pass.
    f.config['curator.healthStampDensityPerKb'] = 10
    assert.equal(rulesOf(health, 'stamps').includes('stamp-density'), false)
    // Per-service threshold override beats config.
    f.config['curator.healthSoftBodyTokens'] = 10_000
    const overridden = new HealthService(f.host, { thresholds: { softBodyTokens: 200 } })
    assert.deepEqual(rulesOf(overridden, 'medium'), ['body-oversize', 'body-without-support'])
    assert.equal(rowOf(health, 'medium').verdict, 'healthy')

    // Unknown support listing (stubbed reader): supportFiles null, no CS-10 false "body-without-support", scan partial.
    await addSkill(f, 'big', 'word '.repeat(4000))
    const unknown = new HealthService(f.host, { skill: UNKNOWN_SUPPORT })
    const bigRow = rowOf(unknown, 'big')
    assert.deepEqual({ supportFiles: bigRow.dims?.supportFiles, supportGroups: bigRow.dims?.supportGroups, rules: bigRow.findings.map((finding) => finding.rule) }, { supportFiles: null, supportGroups: 0, rules: [] })
    assert.deepEqual(unknown.probe('pointer_missing', 'big').detail, ['pointer_missing=unknown (support files not enumerated)'])
    assert.deepEqual(unknown.probe('citation_resolution', 'big').detail, ['not-scanned (support files not enumerated)'])
    assert.deepEqual(unknown.probe('demand', 'big').detail, ['not-enumerated (support files unknown)'])
    const unknownAssessment = driftOf(unknown).skills.find((skill) => skill.name === 'big')!
    assert.deepEqual(['pointer_missing', 'demand', 'citation_resolution'].map((id) => unknownAssessment.signals.find((signal) => signal.id === id)?.verdict), ['unknown', 'unknown', 'unknown'])
    const unknownReport = unknown.assessHealth()
    assert.equal(unknownReport.scan.status, 'partial')
    assert.ok(unknownReport.scan.supportUnknown.includes('big'))
    assert.ok(unknownReport.scan.reasons.some((reason) => reason.includes('unknown support listing')))
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 13b. Real write path: SkillWriteService create/write_file/feedback   */
/* ================================================================== */

test('real write path: a skill created through SkillWriteService (WritePolicy + apply) and its support file are read by health; feedback feeds the warn union', async () => {
  const f = await makeFixture()
  try {
    const health = new HealthService(f.host)
    const content = '---\nname: created-skill\ndescription: "Created through the writer."\n---\n\n# Created\n\nSee references/a.md.\n'
    assert.equal((await f.writer.execute({ actor: MODEL, origin: 'foreground', args: { action: 'create', name: 'created-skill', content } })).ok, true)
    assert.equal((await f.writer.execute({ actor: MODEL, origin: 'foreground', args: { action: 'write_file', name: 'created-skill', file_path: 'references/a.md', file_content: '# A\n' } })).ok, true)
    assert.deepEqual(health.snapshot().skills.map((skill) => skill.name), ['created-skill'])
    assert.deepEqual(health.snapshot().skills[0]?.supportFiles, ['references/a.md'])
    assert.deepEqual(health.probe('pointer_missing', 'created-skill').detail, [])
    assert.equal(health.probe('body_size', 'created-skill').detail[0], `body=${content.length} chars`)
    assert.match(health.probe('body_size', 'created-skill').detail[1] ?? '', /^soft_tokens_limit=\d+ tokens$/)
    assert.equal(health.rows()[0]?.verdict, 'healthy')
    assert.equal(health.snapshot().usageObserved, 'unknown', 'no usage row yet: the window is unknown, not zero')

    // Feedback through the same writer path writes usage meta + event; health folds it into the warn union.
    assert.equal((await f.writer.execute({ actor: MODEL, origin: 'foreground', args: { action: 'feedback', name: 'created-skill', problem: 'unsafe' } })).ok, true)
    const report = health.assessHealth()
    assert.equal(health.snapshot().usageObserved, 'unobserved', 'a feedback usage row opens the window with zero reads')
    assert.deepEqual(report.warned, ['created-skill'])
    assert.equal(report.rows[0]?.verdict, 'healthy', 'feedback warn is a lifecycle flag; health rows stay structure-only')
    assert.equal(report.warnUnknown.length, 0)
  } finally {
    await f.close()
  }
})

/* ================================================================== */
/* 14. retirementReport / citationHealth / pointerFacts pure helpers    */
/* ================================================================== */

test('retirementReport / pointerFacts / citationHealth: reasons for empty retirement, keep marker, demand, partial scan', () => {
  const files = ['references/a.md', 'references/b.md']
  const body = 'See references/a.md.'
  const citations = indexReferences({ content: body, file: 'SKILL.md', files })
  const base: DriftSkillSnapshot = { name: 'r', body, supportFiles: files, citations, supportCitations: new Map(), supportCitationsComplete: true, demand: {}, liveness: { idleDays: 40 } }
  // no age evidence → no-age; no citation scan or a partial support scan → unscanned (never "nothing qualifies").
  assert.deepEqual(retirementReport({ ...base, liveness: undefined }, files), { candidates: [], status: 'no-age' })
  assert.deepEqual(retirementReport({ ...base, citations: undefined }, files), { candidates: [], status: 'unscanned' })
  assert.deepEqual(retirementReport({ ...base, supportCitationsComplete: false }, files), { candidates: [], status: 'unscanned' })
  // Below the stale window → none; at 40 days the uncited, unread file is a candidate.
  assert.deepEqual(retirementReport({ ...base, liveness: { idleDays: 29 } }, files), { candidates: [], status: 'none' })
  assert.deepEqual(retirementReport(base, files), { candidates: [{ path: 'references/b.md', idleDays: 40 }], status: 'listed' })
  // A read file is not cold; a keep marker exempts a file; a cited-by-support file is not a candidate.
  assert.deepEqual(retirementReport({ ...base, demand: { 'references/b.md': 1 } }, files), { candidates: [], status: 'none' })
  assert.deepEqual(retirementReport({ ...base, body: 'See references/a.md.\n<!-- keep: references/b.md reviewed -->\n' }, files), { candidates: [], status: 'none' })
  const allFiles = [...files, 'references/child.md']
  const childCitesB = indexReferences({ content: 'See b.md.', file: 'references/child.md', files: allFiles })
  const bodyCitesChild = 'See references/a.md and references/child.md.'
  const citedSnapshot: DriftSkillSnapshot = {
    ...base,
    body: bodyCitesChild,
    supportFiles: allFiles,
    citations: indexReferences({ content: bodyCitesChild, file: 'SKILL.md', files: allFiles }),
    supportCitations: new Map([['references/child.md', childCitesB]]),
  }
  assert.deepEqual(retirementReport(citedSnapshot, allFiles), { candidates: [], status: 'none' })

  // pointerFacts: same rule for missing and body-only unhooked (one-hop file appears only in unhooked).
  const facts = pointerFacts({ name: 'p', body: bodyCitesChild, supportFiles: allFiles, supportCitations: new Map([['references/child.md', childCitesB]]) }, allFiles)
  assert.deepEqual({ missing: facts.missing, unhooked: facts.unhooked, partial: facts.partial }, { missing: [], unhooked: ['references/b.md'], partial: false })

  // citationHealth: aggregates body + each support file with its own file label; dangling/unverified kept apart.
  const helperLost = indexReferences({ content: 'See [lost](lost.md).', file: 'references/helper.md', files: ['references/helper.md'] })
  const mixed = citationHealth({
    name: 'm', body: 'See references/a.md.', supportFiles: ['references/a.md', 'references/helper.md'],
    citations: indexReferences({ content: 'See references/a.md.', file: 'SKILL.md', files: ['references/a.md', 'references/helper.md'] }),
    supportCitations: new Map([['references/helper.md', helperLost]]), supportCitationsComplete: true,
  })
  assert.deepEqual({ scanned: mixed.scanned, truncated: mixed.truncated, incomplete: mixed.incomplete, cited: mixed.cited, foreign: mixed.foreign }, { scanned: true, truncated: false, incomplete: false, cited: 2, foreign: 0 })
  assert.deepEqual({ dangling: mixed.dangling.map((ref) => `${ref.file}:${ref.target}:${ref.line}`), unverified: mixed.unverified }, { dangling: ['references/helper.md:references/lost.md:1'], unverified: [] })
  assert.equal(citationHealth({ name: 'none', body: null, supportFiles: null }).scanned, false)
})

test('rows: an over skill-level drift signal promotes a healthy lint row to warn (S3-01)', async () => {
  const f = await makeFixture()
  try {
    await addSkill(f, 'pr-123', 'Use this skill to check the build status and verify output.')
    const health = new HealthService(f.host)
    const report = health.assessHealth()
    const signal = report.skills.find((entry) => entry.name === 'pr-123')?.signals.find((entry) => entry.id === 'narrow_name')
    assert.equal(signal?.verdict, 'over')
    assert.equal(health.rows().find((row) => row.name === 'pr-123')?.verdict, 'warn')
    assert.equal(report.rows.find((row) => row.name === 'pr-123')?.verdict, 'warn')
    assert.deepEqual(report.rows, health.rows())
  } finally {
    await f.close()
  }
})
