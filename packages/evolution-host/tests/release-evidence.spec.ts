// @tier pre-tag
/**
 * W2/W3/W10/W11 release-evidence schema v2 — behaviour, not a green-tree re-run: the mechanical
 * mutations a stale or dishonest evidence document would ship (missing spike, a blocked spike at
 * the release gate, a missing CI face, an empty gate ledger, a short traceability reading) must
 * each fail loudly, and the dev-build staging shape must keep passing without those planes.
 */
import { describe, expect, it, vi } from 'vitest'
vi.setConfig({ testTimeout: 30_000 })
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  EVIDENCE_SCHEMA_VERSION as EVIDENCE_SCHEMA_VERSION_RAW,
  SPIKE_IDS as SPIKE_IDS_RAW,
  TRACEABILITY_UNIVERSE as TRACEABILITY_UNIVERSE_RAW,
  releaseEvidenceSkeleton as releaseEvidenceSkeletonRaw,
  validateReleaseEvidence as validateReleaseEvidenceRaw,
  validateSpikeEvidence as validateSpikeEvidenceRaw,
// @ts-expect-error -- plain ESM script without a declaration file
} from '../../scripts/lib-release-evidence.mjs'

// The library is a plain .mjs script (no declarations); pin the shapes this spec drives.
const EVIDENCE_SCHEMA_VERSION = EVIDENCE_SCHEMA_VERSION_RAW as number
const SPIKE_IDS = SPIKE_IDS_RAW as Array<'S1' | 'S2' | 'S3' | 'S4'>
const TRACEABILITY_UNIVERSE = TRACEABILITY_UNIVERSE_RAW as { A: number; B: number; C: number }
const releaseEvidenceSkeleton = releaseEvidenceSkeletonRaw as (v1: Record<string, unknown>) => Record<string, unknown>
const validateReleaseEvidence = validateReleaseEvidenceRaw as (doc: unknown, options?: { release?: boolean }) => string[]
const validateSpikeEvidence = validateSpikeEvidenceRaw as (spike: unknown, where?: string) => string[]

const run = promisify(execFile)
const script = fileURLToPath(new URL('../../scripts/verify-release-evidence.mjs', import.meta.url))
const assembleScript = fileURLToPath(new URL('../../scripts/assemble-release-evidence.mjs', import.meta.url))
const recomputeScript = fileURLToPath(new URL('../../scripts/recompute-release-gates.mjs', import.meta.url))
const FAMILY_VERSION = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version
const PLATFORM_LINE = { version: '0.2.2-rc.5', floor: '0.2.2-rc.5', cohort: ['0.2.2-rc.5'], contract: 1, peersRange: '0.2.2-rc.5', enginesRange: '0.2.2-rc.5', upstreamRef: 'dsh-v0.2.2-rc.5' }

function spike(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { spike: id, verdict: 'pass', face: 'headless', hostVersion: '0.2.2-rc.5', familyVersion: FAMILY_VERSION, startedAt: new Date(Date.now() - 3_600_000).toISOString(), readings: { route: 200 }, artifactSha256: 'b'.repeat(64), commit: 'a'.repeat(40), ...overrides }
}

function staging(): Record<string, unknown> {
  return releaseEvidenceSkeleton({
    familyVersion: FAMILY_VERSION,
    platformLine: PLATFORM_LINE,
    cohort: { versions: PLATFORM_LINE.cohort, readings: [] },
    semverVersion: '7.8.5',
    ciFace: null,
    manifests: { count: 36, enginesRange: PLATFORM_LINE.enginesRange, peerRange: PLATFORM_LINE.peersRange },
    gates: [],
    frozenLines: ['0.2.0'],
    generatedAt: new Date().toISOString(),
    evidenceStatus: 'measured',
  })
}

function releasable(): Record<string, unknown> {
  return {
    ...staging(),
    cohort: {
      versions: PLATFORM_LINE.cohort,
      readings: PLATFORM_LINE.cohort.map(version => ({ version, install: 'clean', boot: 200, activeRows: 29, expectedActiveRows: 29, disabledRows: ['evolution-skill-health'], doctor: 'ok', smoke: 'pass', source: 'ci' })),
    },
    commit: 'a'.repeat(40),
    measuredCommit: 'a'.repeat(40),
    tag: 'v' + FAMILY_VERSION,
    ciFace: { os: 'linux', workflowRef: 'release.yml@refs/tags/v0.27.0' },
    gates: [{ id: 'gate-01', ok: true, reading: 'passed', criterionEvaluated: true }],
    spikes: SPIKE_IDS.map(id => spike(id)),
    artifacts: { count: 1, files: [{ name: 'family.tgz', sha256: 'b'.repeat(64) }] },
    traceability: { universe: TRACEABILITY_UNIVERSE, covered: 52, total: 52, planned: false, measuredCommit: 'a'.repeat(40) },
  }
}

interface EvidenceDoc {
  schemaVersion: number
  spikes: unknown[]
  gates: unknown[]
  ciFace?: { workflowRef: string }
  traceability?: { covered: number }
  artifacts?: { count: number; files: Array<{ name: string; sha256: string }> }
  // SYS-G15-EVIDENCE: the CI-injected attestation fields the assembly carries.
  evidenceStatus?: string
  generatedAt?: string
}

interface ExecFailure { code?: number; stdout?: string; stderr?: string }

/** execFile rejects with the error object; pin its shape instead of flowing `any` through the spec. */
function execFailure(error: unknown): ExecFailure { return error as ExecFailure }

async function runGuard(doc: unknown): Promise<{ code: number; stdout: string; stderr: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'release-evidence-'))
  const file = join(dir, 'release-evidence.json')
  await writeFile(file, JSON.stringify(doc), 'utf8')
  try {
    return await run(process.execPath, [script, file, '--release', '--version', FAMILY_VERSION], { encoding: 'utf8' })
      .then(out => ({ code: 0, stdout: out.stdout, stderr: out.stderr }))
      .catch((error: unknown) => { const failure = execFailure(error); return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' } })
  } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('release-evidence schema v2', () => {
  it('the dev-build staging shape validates locally but NOT at the release gate', () => {
    expect(EVIDENCE_SCHEMA_VERSION).toBe(2)
    const stagingDoc = staging()
    expect(stagingDoc.schemaVersion).toBe(2)
    expect(stagingDoc.spikes).toEqual([])
    expect(validateReleaseEvidence(stagingDoc)).toEqual([])
    expect(validateReleaseEvidence(stagingDoc, { release: true }).length).toBeGreaterThan(0)
  })

  it('the complete release shape passes, and every acceptance plane can refuse', () => {
    expect(validateReleaseEvidence(releasable(), { release: true })).toEqual([])
    const cases: Array<[string, (doc: Record<string, unknown>) => void]> = [
      ['missing spike', (doc) => { (doc.spikes as unknown[]).pop() }],
      ['blocked spike', (doc) => { (doc.spikes as Array<Record<string, unknown>>)[1]!.verdict = 'blocked' }],
      ['failed spike without signature', (doc) => { (doc.spikes as Array<Record<string, unknown>>)[2]!.verdict = 'fail' }],
      ['missing ci face', (doc) => { doc.ciFace = null }],
      ['empty gate ledger', (doc) => { doc.gates = [] }],
      ['failed gate', (doc) => { (doc.gates as Array<Record<string, unknown>>)[0]!.ok = false }],
      ['synthetic gate', (doc) => { (doc.gates as Array<Record<string, unknown>>)[0]!.synthetic = true }],
      ['unevaluated pass', (doc) => { delete (doc.gates as Array<Record<string, unknown>>)[0]!.criterionEvaluated }],
      ['short traceability', (doc) => { (doc.traceability as Record<string, unknown>).covered = 51 }],
      ['traceability on another commit', (doc) => { (doc.traceability as Record<string, unknown>).measuredCommit = 'b'.repeat(40) }],
      ['traceability without a structured commit', (doc) => { delete (doc.traceability as Record<string, unknown>).measuredCommit }],
      ['wrong universe', (doc) => { (doc.traceability as Record<string, unknown>).universe = { A: 22, B: 18, C: 11 } }],
      ['rehearsal status', (doc) => { doc.evidenceStatus = 'rehearsal' }],
      ['missing platformLine', (doc) => { delete doc.platformLine }],
      ['non-object platformLine', (doc) => { doc.platformLine = '0.2.2-rc.1' }],
      ['missing artifacts', (doc) => { delete doc.artifacts }],
      ['artifact hash not measured', (doc) => { (doc.artifacts as Record<string, unknown>).files = [{ name: 'family.tgz', sha256: 'd'.repeat(64) }] }],
      ['artifact count mismatch', (doc) => { (doc.artifacts as Record<string, unknown>).count = 2 }],
    ]
    for (const [label, mutate] of cases) {
      const doc = releasable()
      mutate(doc)
      expect(() => validateReleaseEvidence(doc, { release: true }), label + ' must not throw').not.toThrow()
      expect(validateReleaseEvidence(doc, { release: true }), label).not.toEqual([])
    }
  })

  it('P1-13: release evidence binds commit/tag and rejects stale spikes', () => {
    const opts = { release: true, maxAgeMs: 7 * 24 * 60 * 60 * 1000 }
    expect(validateReleaseEvidence(releasable(), opts)).toEqual([])
    const cases: Array<[string, (doc: Record<string, unknown>) => void, Record<string, unknown>?]> = [
      ['missing commit', (doc) => { delete doc.commit }],
      ['missing tag', (doc) => { delete doc.tag }],
      ['stale spike', (doc) => { (doc.spikes as Array<Record<string, unknown>>)[0]!.startedAt = new Date(Date.now() - 30 * 86_400_000).toISOString() }],
      ['future spike', (doc) => { (doc.spikes as Array<Record<string, unknown>>)[0]!.startedAt = new Date(Date.now() + 86_400_000).toISOString() }],
      ['commit mismatch', (doc) => { doc.commit = 'b'.repeat(40) }, { expectedCommit: 'a'.repeat(40) }],
      ['tag mismatch', (doc) => { doc.tag = 'v9.9.9' }, { expectedTag: 'v' + FAMILY_VERSION }],
    ]
    for (const [label, mutate, extra] of cases) {
      const doc = releasable()
      mutate(doc)
      expect(validateReleaseEvidence(doc, { ...opts, ...(extra ?? {}) }), label).not.toEqual([])
    }
  })

  it('P1-13: the release gate refuses a stale family snapshot', async () => {
    const stale = releasable()
    stale.familyVersion = '0.27.0'
    stale.spikes = SPIKE_IDS.map(id => spike(id, { familyVersion: '0.27.0' }))
    const result = await runGuard(stale)
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('does not match the current tree')
  })

  it('one spike record: a blocked/failed verdict must name what stopped it', () => {
    expect(validateSpikeEvidence(spike('S1'))).toEqual([])
    expect(validateSpikeEvidence(spike('S1', { artifactSha256: undefined }))).not.toEqual([])
    expect(validateSpikeEvidence(spike('S1', { commit: undefined }))).not.toEqual([])
    expect(validateSpikeEvidence(spike('S1', { verdict: 'blocked' }))).not.toEqual([])
    expect(validateSpikeEvidence(spike('S1', { verdict: 'fail', failure: 'HTTP 404' }))).toEqual([])
    expect(validateSpikeEvidence(spike('S9'))).not.toEqual([])
    expect(validateSpikeEvidence(spike('S1', { startedAt: 'yesterday' }))).not.toEqual([])
    expect(validateSpikeEvidence(spike('S1', { readings: {} }))).not.toEqual([])
  })

  it('the CLI guard refuses a broken document and cannot decide a missing one', async () => {
    expect((await runGuard(releasable())).code).toBe(0)
    const broken = releasable()
    ;(broken.spikes as unknown[]).pop()
    const refused = await runGuard(broken)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('missing spike S4')
    const missing = await run(process.execPath, [script, join(tmpdir(), 'does-not-exist-release-evidence.json')], { encoding: 'utf8' })
      .then(() => ({ code: 0 })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1 }))
    expect(missing.code).toBe(2)
  })

  it('refuses a rehearsal whose spikes were not measured on the release version', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'assemble-inherited-'))
    const evidencePath = join(dir, 'release-evidence.json')
    await writeFile(evidencePath, JSON.stringify(staging()), 'utf8')
    try {
      const inherited = JSON.parse(readFileSync(fileURLToPath(new URL('../../scripts/release-evidence-rehearsal.json', import.meta.url)), 'utf8'))
      inherited.familyVersion = '0.0.1'
      for (const spike of inherited.spikes) spike.familyVersion = '0.0.1'
      const inheritedPath = join(dir, 'inherited.json')
      await writeFile(inheritedPath, JSON.stringify(inherited), 'utf8')
      const dist = join(dir, 'dist')
      await mkdir(dist)
      await writeFile(join(dist, 'family.tgz'), 'inherited artifact', 'utf8')
      // SYS-G15-EVIDENCE: the release planes are recomputed inputs now, and the
      // instant/status are CI-injected; the spike-family mismatch must still be
      // the refusal this case guards.
      const gatesPath = join(dir, 'release-gates.json')
      const traceabilityPath = join(dir, 'release-traceability.json')
      await writeFile(gatesPath, JSON.stringify({ gates: [{ id: 'gate-01', ok: true, reading: 'run-gates ci-unit: gate-01', criterionEvaluated: true }] }), 'utf8')
      await writeFile(traceabilityPath, JSON.stringify({ traceability: { universe: TRACEABILITY_UNIVERSE, covered: 52, total: 52, planned: false, measuredCommit: 'a'.repeat(40) } }), 'utf8')
      const result = await run(process.execPath, [assembleScript, evidencePath,
        '--rehearsal', inheritedPath, '--dist', dist,
        '--gates-report', gatesPath, '--traceability-report', traceabilityPath,
        '--measured-commit', 'a'.repeat(40),
        '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux',
        '--commit', 'a'.repeat(40), '--tag', 'v' + FAMILY_VERSION,
        '--version', FAMILY_VERSION, '--release'], { encoding: 'utf8', env: { ...process.env, EVIDENCE_GENERATED_AT: INJECTED_GENERATED_AT, EVIDENCE_STATUS: 'measured' } })
        .then(out => ({ code: 0, stderr: out.stderr }))
        .catch((error: unknown) => { const failure = execFailure(error); return { code: failure.code ?? 1, stderr: failure.stderr ?? '' } })
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('was measured on')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})

const MEASURED = 'a'.repeat(40)
// The CI-injected instant is "now" on the runner: spikes were measured BEFORE it
// (the validator refuses a spike started after the assembly instant).
const INJECTED_GENERATED_AT = new Date().toISOString()

/** The independent recompute report's two planes, as the release-gates job writes them. */
const DEFAULT_GATES = { gates: [{ id: 'gate-01', ok: true, reading: 'run-gates ci-unit: gate-01', criterionEvaluated: true }] }
const DEFAULT_TRACEABILITY = { traceability: { universe: TRACEABILITY_UNIVERSE, covered: 52, total: 52, planned: false, source: 'verify-traceability --strict (recomputed)', measuredCommit: MEASURED } }

async function runAssemble(
  staging: unknown,
  inputs: unknown,
  extra: string[] = [],
  options: { gates?: unknown; traceability?: unknown; platformLine?: unknown; env?: Record<string, string> } = {},
): Promise<{ code: number; stdout: string; stderr: string; doc: EvidenceDoc }> {
  const dir = await mkdtemp(join(tmpdir(), 'assemble-evidence-'))
  const evidencePath = join(dir, 'release-evidence.json')
  const inputsPath = join(dir, 'rehearsal.json')
  const dist = join(dir, 'dist')
  await mkdir(dist)
  const artifact = join(dist, 'family.tgz')
  await writeFile(artifact, 'release artifact fixture', 'utf8')
  const artifactSha256 = createHash('sha256').update(readFileSync(artifact)).digest('hex')
  const normalized = { ...(inputs as Record<string, unknown>), ...(Array.isArray((inputs as { spikes?: unknown }).spikes) ? { spikes: ((inputs as { spikes: Array<Record<string, unknown>> }).spikes).map(entry => ({ ...entry, artifactSha256 })) } : {}) }
  await writeFile(evidencePath, JSON.stringify(staging), 'utf8')
  await writeFile(inputsPath, JSON.stringify(normalized), 'utf8')
  // SYS-G15-EVIDENCE: the gate ledger and the W11 reading are INPUTS now — this
  // helper writes the independent recompute report the release-gates job uploads.
  const gatesPath = join(dir, 'release-gates.json')
  const traceabilityPath = join(dir, 'release-traceability.json')
  await writeFile(gatesPath, JSON.stringify(options.gates ?? DEFAULT_GATES), 'utf8')
  await writeFile(traceabilityPath, JSON.stringify(options.traceability ?? DEFAULT_TRACEABILITY), 'utf8')
  if (options.platformLine !== undefined) await writeFile(join(dir, 'platform-line.json'), JSON.stringify(options.platformLine), 'utf8')
  const resolved = extra.map((arg) => arg === '{{gates}}' ? gatesPath : arg === '{{trace}}' ? traceabilityPath : arg)
  const env = {
    ...process.env,
    // The CI environment injects these (a release assembly does not invent them).
    EVIDENCE_GENERATED_AT: INJECTED_GENERATED_AT,
    EVIDENCE_STATUS: 'measured',
    ...(options.env ?? {}),
  }
  try {
    const result = await run(process.execPath, [assembleScript, evidencePath, '--rehearsal', inputsPath, '--dist', dist, ...resolved], { encoding: 'utf8', env })
      .then(out => ({ code: 0, stdout: out.stdout, stderr: out.stderr }))
      .catch((error: unknown) => {
        const failure = execFailure(error)
        return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' }
      })
    const doc = JSON.parse(await readFile(evidencePath, 'utf8')) as EvidenceDoc
    return { ...result, doc }
  } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('release-evidence assembly (W3 injection)', () => {
  const rehearsalInputs = () => ({
    spikes: SPIKE_IDS.map(id => spike(id)),
    cohort: {
      versions: PLATFORM_LINE.cohort,
      readings: PLATFORM_LINE.cohort.map(version => ({ version, install: 'clean', boot: 200, activeRows: 29, expectedActiveRows: 29, disabledRows: ['evolution-skill-health'], doctor: 'ok', smoke: 'pass', source: 'ci' })),
    },
    traceability: { universe: TRACEABILITY_UNIVERSE, covered: 52, total: 52, planned: false, measuredCommit: 'a'.repeat(40) },
  })
  it('merges the rehearsal planes, the CI face and THIS run\'s gate ledger', async () => {
    const result = await runAssemble(staging(), rehearsalInputs(), ['--gates-report', '{{gates}}', '--ci-face', 'release.yml@refs/tags/v0.27.0', '--os', 'linux', '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION])
    expect(result.code).toBe(0)
    expect(result.doc.spikes).toHaveLength(4)
    expect(result.doc.gates).toEqual(DEFAULT_GATES.gates)
    expect(result.doc.ciFace).toEqual({ os: 'linux', workflowRef: 'release.yml@refs/tags/v0.27.0' })
    expect(result.doc.traceability?.covered).toBe(52)
    // SYS-G15-EVIDENCE: nothing here is synthetic anymore; a manifest-constant
    // row cannot appear because the only gates path is a run-gates report.
    expect(validateReleaseEvidence(result.doc, { release: true }).some(problem => problem.includes('synthetic manifest reading'))).toBe(false)
  })

  it('a release assembly consumes the independent recompute report and the CI-injected instant/status', async () => {
    const result = await runAssemble(staging(), rehearsalInputs(), ['--gates-report', '{{gates}}', '--traceability-report', '{{trace}}', '--measured-commit', MEASURED, '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux', '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--version', FAMILY_VERSION, '--release'])
    expect(result.code).toBe(0)
    expect(result.doc.gates).toEqual(DEFAULT_GATES.gates)
    expect(result.doc.evidenceStatus).toBe('measured')
    expect(result.doc.generatedAt).toBe(INJECTED_GENERATED_AT)
    expect(validateReleaseEvidence(result.doc, { release: true })).toEqual([])
  })

  it('a release assembly refuses a platformLine copy that differs from the shipped sibling', async () => {
    const result = await runAssemble(staging(), rehearsalInputs(), ['--gates-report', '{{gates}}', '--traceability-report', '{{trace}}', '--measured-commit', MEASURED, '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux', '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--version', FAMILY_VERSION, '--release'], { platformLine: { ...PLATFORM_LINE, version: '9.9.9' } })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('platformLine.version differs from platform-line.json')
  })

  it('a release assembly cannot decide without the CI-injected instant/status', async () => {
    const args = ['--gates-report', '{{gates}}', '--traceability-report', '{{trace}}', '--measured-commit', MEASURED, '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux', '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--version', FAMILY_VERSION, '--release']
    const noInstant = await runAssemble(staging(), rehearsalInputs(), args, { env: { EVIDENCE_GENERATED_AT: '' } })
    expect(noInstant.code).toBe(2)
    expect(noInstant.stderr).toContain('CI-injected instant')
    const noStatus = await runAssemble(staging(), rehearsalInputs(), args, { env: { EVIDENCE_STATUS: '' } })
    expect(noStatus.code).toBe(2)
    expect(noStatus.stderr).toContain('CI-injected status')
  })

  it('refuses release assembly when traceability was not measured at this commit', async () => {
    // The independent traceability report is the release input; a report that
    // names no measured commit cannot bind the reading (old rehearsal data is
    // not accepted at the release gate).
    const unmeasured = { traceability: { universe: TRACEABILITY_UNIVERSE, covered: 52, total: 52, planned: false } }
    const result = await runAssemble(staging(), rehearsalInputs(), ['--release', '--gates-report', '{{gates}}', '--traceability-report', '{{trace}}', '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux', '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--version', FAMILY_VERSION], { traceability: unmeasured })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('traceability.measuredCommit')
  })

  it('normalizes an abbreviated rehearsal spike commit to the measured full sha', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'assemble-measured-sha-'))
    const report = join(dir, 'gates.json')
    await writeFile(report, JSON.stringify({ gates: [{ id: 'gate-01', verdict: 'pass', reading: 'run-gates local', criterionEvaluated: true }] }), 'utf8')
    const inputs = rehearsalInputs()
    inputs.spikes = inputs.spikes.map(entry => ({ ...entry, commit: 'a'.repeat(8) }))
    try {
      const result = await runAssemble(staging(), inputs, ['--measured-commit', 'a'.repeat(40), '--gates-report', report, '--ci-face', 'release.yml@refs/tags/v' + FAMILY_VERSION, '--os', 'linux', '--commit', 'a'.repeat(40), '--tag', 'v' + FAMILY_VERSION])
      expect(result.code).toBe(0)
      expect((result.doc.spikes as Array<Record<string, unknown>>).every(entry => entry.commit === 'a'.repeat(40))).toBe(true)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('P2-39: flags-first invocation still finds the evidence file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'assemble-evidence-order-'))
    const evidencePath = join(dir, 'release-evidence.json')
    const inputsPath = join(dir, 'rehearsal.json')
    const gatesPath = join(dir, 'release-gates.json')
    await writeFile(evidencePath, JSON.stringify(staging()), 'utf8')
    await writeFile(inputsPath, JSON.stringify(rehearsalInputs()), 'utf8')
    await writeFile(gatesPath, JSON.stringify(DEFAULT_GATES), 'utf8')
    const result = await run(process.execPath, [assembleScript, '--gates-report', gatesPath, '--rehearsal', inputsPath, '--ci-face', 'release.yml@refs/tags/v0.27.0', '--os', 'linux', evidencePath], { encoding: 'utf8' })
      .then(out => ({ code: 0, stdout: out.stdout, stderr: out.stderr }))
      .catch((error: unknown) => { const failure = execFailure(error); return { code: failure.code ?? 1, stdout: failure.stdout ?? '', stderr: failure.stderr ?? '' } })
    expect(result.code).toBe(0)
    const doc = JSON.parse(await readFile(evidencePath, 'utf8')) as EvidenceDoc
    expect(doc.spikes).toHaveLength(4)
    expect(doc.ciFace).toEqual({ os: 'linux', workflowRef: 'release.yml@refs/tags/v0.27.0' })
    await rm(dir, { recursive: true, force: true })
  })

  it('refuses a release assembly without the packed dist (cannot decide)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'assemble-no-dist-'))
    const evidencePath = join(dir, 'release-evidence.json')
    const inputsPath = join(dir, 'rehearsal.json')
    await writeFile(evidencePath, JSON.stringify(staging()), 'utf8')
    await writeFile(inputsPath, JSON.stringify(rehearsalInputs()), 'utf8')
    try {
      const result = await run(process.execPath, [assembleScript, evidencePath, '--rehearsal', inputsPath, '--ci-face', 'release.yml@refs/tags/v0.27.0', '--os', 'linux', '--release', '--version', FAMILY_VERSION], { encoding: 'utf8' })
        .then(() => ({ code: 0, stderr: '' })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1, stderr: execFailure(error).stderr ?? '' }))
      expect(result.code).toBe(2)
      expect(result.stderr).toContain('--dist')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('refuses evidence whose recorded artifacts do not match the dist bytes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'verify-artifact-mismatch-'))
    const evidencePath = join(dir, 'release-evidence.json')
    const dist = join(dir, 'dist')
    await mkdir(dist)
    await writeFile(join(dist, 'family.tgz'), 'actual bytes', 'utf8')
    await writeFile(evidencePath, JSON.stringify(releasable()), 'utf8')
    try {
      const result = await run(process.execPath, [script, evidencePath, '--release', '--version', FAMILY_VERSION, '--dist', dist], { encoding: 'utf8' })
        .then(() => ({ code: 0, stderr: '' })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1, stderr: execFailure(error).stderr ?? '' }))
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('artifacts')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('refuses a rehearsal snapshot that is not release-complete', async () => {
    const inputs = rehearsalInputs()
    inputs.spikes.pop()
    const result = await runAssemble(staging(), inputs, ['--gates-report', '{{gates}}', '--traceability-report', '{{trace}}', '--ci-face', 'release.yml@refs/tags/v0.27.0', '--os', 'linux', '--release', '--version', FAMILY_VERSION, '--measured-commit', MEASURED])
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('missing spike S4')
  })
  it('cannot decide without the rehearsal inputs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'assemble-missing-'))
    try {
      const evidencePath = join(dir, 'release-evidence.json')
      await writeFile(evidencePath, JSON.stringify(staging()), 'utf8')
      const result = await run(process.execPath, [assembleScript, evidencePath, '--rehearsal', join(dir, 'absent.json')], { encoding: 'utf8' })
        .then(() => ({ code: 0 })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1 }))
      expect(result.code).toBe(2)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  // SYS-G15-EVIDENCE: verify replays the two recomputed planes. These are the
  // "independent recompute" half — the publish job no longer re-verifies after
  // assemble, so the guard itself must be able to catch a forged claim.
  it('verify replays the gate ledger from this run\'s run-gates artifacts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'verify-gate-replay-'))
    const evidencePath = join(dir, 'release-evidence.json')
    const gatesDir = join(dir, 'gates')
    await mkdir(gatesDir)
    await writeFile(join(gatesDir, 'gates-unit.json'), JSON.stringify({ schema: 1, profile: 'ci', lane: 'ci-unit', gates: [{ id: 'gate-01', verdict: 'pass', criterionEvaluated: true, check: 'node packages/evolution/scripts/check.mjs' }] }), 'utf8')
    const args = [script, evidencePath, '--release', '--version', FAMILY_VERSION, '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--gates-artifacts', gatesDir]
    const exec = async (): Promise<{ code: number; stderr: string }> => run(process.execPath, args, { encoding: 'utf8' })
      .then(() => ({ code: 0, stderr: '' })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1, stderr: execFailure(error).stderr ?? '' }))
    try {
      const forged = releasable()
      ;(forged.gates as Array<Record<string, unknown>>)[0]!.ok = false
      await writeFile(evidencePath, JSON.stringify(forged), 'utf8')
      const failed = await exec()
      expect(failed.code).toBe(1)
      expect(failed.stderr).toContain('gate gate-01 ok=false')
      await writeFile(evidencePath, JSON.stringify(releasable()), 'utf8')
      expect((await exec()).code).toBe(0)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  it('verify replays the traceability reading from the ledger', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'verify-traceability-replay-'))
    const evidencePath = join(dir, 'release-evidence.json')
    const packagesRoot = fileURLToPath(new URL('../..', import.meta.url))
    const args = [script, evidencePath, '--release', '--version', FAMILY_VERSION, '--commit', MEASURED, '--tag', 'v' + FAMILY_VERSION, '--traceability-root', packagesRoot, '--measured-commit', MEASURED]
    const exec = async (): Promise<{ code: number; stderr: string }> => run(process.execPath, args, { encoding: 'utf8' })
      .then(() => ({ code: 0, stderr: '' })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1, stderr: execFailure(error).stderr ?? '' }))
    try {
      const forged = releasable()
      ;(forged.traceability as Record<string, unknown>).covered = 51
      await writeFile(evidencePath, JSON.stringify(forged), 'utf8')
      const failed = await exec()
      expect(failed.code).toBe(1)
      expect(failed.stderr).toContain('traceability.covered=51')
      await writeFile(evidencePath, JSON.stringify(releasable()), 'utf8')
      expect((await exec()).code).toBe(0)
    } finally { await rm(dir, { recursive: true, force: true }) }
  })

  // The independent job's script: gates from THIS run's run-gates artifacts,
  // traceability replayed by the checker — one report for assemble to consume.
  it('recompute-release-gates builds the report from run-gates artifacts and the W11 ledger', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'recompute-gates-'))
    const gatesDir = join(dir, 'gates')
    const out = join(dir, 'release-gates.json')
    const packagesRoot = fileURLToPath(new URL('../..', import.meta.url))
    await mkdir(gatesDir)
    await writeFile(join(gatesDir, 'gates-unit.json'), JSON.stringify({ schema: 1, profile: 'ci', lane: 'ci-unit', gates: [{ id: 'gate-01', verdict: 'pass', criterionEvaluated: true, check: 'node check.mjs' }] }), 'utf8')
    const exec = async (): Promise<{ code: number; stderr: string }> => run(process.execPath, [recomputeScript, '--gates-dir', gatesDir, '--traceability-root', packagesRoot, '--measured-commit', MEASURED, '--out', out], { encoding: 'utf8' })
      .then(() => ({ code: 0, stderr: '' })).catch((error: unknown) => ({ code: execFailure(error).code ?? 1, stderr: execFailure(error).stderr ?? '' }))
    try {
      const passed = await exec()
      expect(passed.code).toBe(0)
      const report = JSON.parse(await readFile(out, 'utf8')) as { gates: Array<Record<string, unknown>>; traceability: Record<string, unknown> }
      expect(report.gates).toEqual([{ id: 'gate-01', ok: true, reading: 'run-gates ci-unit: node check.mjs', criterionEvaluated: true }])
      expect(report.traceability.covered).toBe(52)
      expect(report.traceability.measuredCommit).toBe(MEASURED)
      // A non-pass row is a violated release claim, not a reading: exit 1.
      await writeFile(join(gatesDir, 'gates-unit.json'), JSON.stringify({ schema: 1, profile: 'ci', lane: 'ci-unit', gates: [{ id: 'gate-01', verdict: 'fail', criterionEvaluated: true }] }), 'utf8')
      const failed = await exec()
      expect(failed.code).toBe(1)
      expect(failed.stderr).toContain('is fail')
    } finally { await rm(dir, { recursive: true, force: true }) }
  })
})


