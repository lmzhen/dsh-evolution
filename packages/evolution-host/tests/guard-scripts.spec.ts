// @tier ci-only
import { describe, expect, it, vi } from 'vitest'
// Child-process spawns slow down under full-suite parallel load; the vitest
// default 5s per test is too tight for multiple node spawns (audit v10 fix).
vi.setConfig({ testTimeout: 30_000 })
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { promisify } from 'node:util'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const run = promisify(execFile)
const scripts = fileURLToPath(new URL('../../scripts', import.meta.url))
// P2-20 (audit): doctor's install-form classification and the installer's
// exclusion sweeps must key on the SAME tail set. The script side
// single-sources it in lib-family-packages.mjs; this pin fails when the
// TS-side copy in doctor.ts drifts. Both imports are dynamic (a `.mjs` and a
// source `.ts`), so each side is typed by its declared export.
it('doctor.ts EVOLUTION_BUNDLE_TAILS matches lib-family-packages EVOLUTION_BUNDLE_TAILS', async () => {
  const lib = await import(pathToFileURL(join(scripts, 'lib-family-packages.mjs')).href) as { EVOLUTION_BUNDLE_TAILS: string[] }
  const doctorSource = await import(new URL('../../evolution-commands/src/doctor.ts', import.meta.url).href) as { EVOLUTION_BUNDLE_TAILS: Set<string> }
  expect([...doctorSource.EVOLUTION_BUNDLE_TAILS].sort()).toEqual([...lib.EVOLUTION_BUNDLE_TAILS].sort())
})
const closure = join(scripts, 'verify-dependency-closure.mjs')
const archGuards = join(scripts, 'verify-arch-guards.mjs')
const eventPairing = join(scripts, 'verify-event-pairing.mjs')
// Guard scripts must fail loud on a vacuum scan (F-103 class) and stay correct
// on a violation — the "sentry" discipline: each guard gets one positive and
// one deliberate-violation run (0.3.26 V4-30).
const psRoot = fileURLToPath(new URL('../../', import.meta.url))
// The release-audit scripts resolve a git root; the build overlay is not a git
// checkout, so their cases only run where git can answer.
const releaseGit = (() => { try { execFileSync('git', ['rev-parse', '--verify', 'v0.66.1^{commit}'], { cwd: psRoot, encoding: 'utf8' }); return true } catch { return false } })()

it('gen-capability-tests --check is fresh against the C1 graph', async () => {
  const result = await run(process.execPath, [join(scripts, 'gen-capability-tests.mjs'), psRoot, '--check'], { encoding: 'utf8' })
  expect(result.stdout).toContain('336 cases')
})

it('verify-capability-graph validates the C1 graph closure and required DAG', async () => {
  const result = await run(process.execPath, [join(scripts, 'verify-capability-graph.mjs'), psRoot], { encoding: 'utf8' })
  expect(result.stdout).toContain('acyclic')
  expect(result.stdout).toContain('19 packages')
})

it('gen-platform-services --check is fresh against the C1 graph', async () => {
  const result = await run(process.execPath, [join(scripts, 'gen-platform-services.mjs'), psRoot, '--check'], { encoding: 'utf8' })
  expect(result.stdout).toContain('OK')
  expect(result.stdout).toContain('39')
})

it('gen-platform-services derives membership and rejects copy drift', async () => {
  const root = await tempRoot('guard-probe-')
  await mkdir(join(root, 'scripts'), { recursive: true })
  await mkdir(join(root, 'evolution-core/src'), { recursive: true })
  await writeFile(join(root, 'scripts/capability-graph.json'), JSON.stringify({
    packages: [{ dir: 'pkg', entries: { row: { requires: ['tools'], optional: {}, provides: [] } }, clientEntries: {} }],
  }))
  await writeFile(join(root, 'scripts/platform-service-copy.json'), JSON.stringify({ tools: { feature: 'tool registration', side: 'host' } }))
  const good = await run(process.execPath, [join(scripts, 'gen-platform-services.mjs'), root], { encoding: 'utf8' })
  expect(good.stdout).toContain('1 services')
  expect(readFileSync(join(root, 'evolution-core/src/platform-services.generated.ts'), 'utf8')).toContain("service: 'tools'")
  await writeFile(join(root, 'scripts/platform-service-copy.json'), JSON.stringify({}))
  await expect(run(process.execPath, [join(scripts, 'gen-platform-services.mjs'), root], { encoding: 'utf8' })).rejects.toMatchObject({ stderr: expect.stringContaining('no feature copy') })
  await writeFile(join(root, 'scripts/platform-service-copy.json'), JSON.stringify({ tools: { feature: 'x', side: 'host' }, ghost: { feature: 'y', side: 'host' } }))
  await expect(run(process.execPath, [join(scripts, 'gen-platform-services.mjs'), root], { encoding: 'utf8' })).rejects.toMatchObject({ stderr: expect.stringContaining('not in the graph') })
})

it.skipIf(!releaseGit)('verify-review-receipt accepts a tag-bound pass and rejects a tree mismatch', async () => {
  const tag = 'v0.66.1'
  const tree = (await run('git', ['rev-parse', '--verify', tag + '^{commit}'], { cwd: psRoot, encoding: 'utf8' })).stdout.trim()
  const dir = await tempRoot('review-receipt-')
  const receipt = join(dir, 'review.json')
  await writeFile(receipt, JSON.stringify({ tree, tag, verdict: 'pass', findings: [] }))
  const ok = await run(process.execPath, [join(scripts, 'verify-review-receipt.mjs'), receipt, '--tag', tag], { encoding: 'utf8' })
  expect(ok.stdout).toContain('OK')
  await writeFile(receipt, JSON.stringify({ tree: '0'.repeat(40), tag, verdict: 'pass', findings: [] }))
  await expect(run(process.execPath, [join(scripts, 'verify-review-receipt.mjs'), receipt, '--tag', tag], { encoding: 'utf8' })).rejects.toMatchObject({ code: 1 })
})

it.skipIf(!releaseGit)('evidence binds a dist + tag + readings and refuses missing readings', async () => {
  const tag = 'v0.66.1'
  const tree = (await run('git', ['rev-parse', '--verify', tag + '^{commit}'], { cwd: psRoot, encoding: 'utf8' })).stdout.trim()
  const dir = await tempRoot('evidence-')
  const dist = join(dir, 'dist')
  await mkdir(dist, { recursive: true })
  const tarball = Buffer.from('fixture tarball')
  await writeFile(join(dist, 'fixture-0.66.1.tgz'), tarball)
  const artifactSha256 = createHash('sha256').update(tarball).digest('hex')
  const readings = join(dir, 'host-readings.json')
  await writeFile(readings, JSON.stringify({
    spikes: ['S1', 'S2', 'S3', 'S4'].map(spike => ({ spike, verdict: 'pass', commit: tree, familyVersion: '0.66.1', artifactSha256 })),
  }))
  const out = join(dir, 'evidence.json')
  const ok = await run(process.execPath, [join(scripts, 'evidence.mjs'), '--dist', dist, '--version', '0.66.1', '--commit', tree, '--tag', tag, '--host-readings', readings, '--out', out], { encoding: 'utf8' })
  expect(ok.stdout).toContain('4 spikes')
  const missing = await run(process.execPath, [join(scripts, 'evidence.mjs'), '--dist', dist, '--version', '0.66.1', '--commit', tree, '--tag', tag, '--out', out], { encoding: 'utf8' }).catch(error => error)
  expect(missing.code).toBe(2)
  expect(String(missing.stderr)).toContain('--host-readings is required')
})

it('verify-tag-evidence binds an ancestor measured commit to the tag', async () => {
  const dir = await tempRoot('tag-evidence-')
  const git = (...args: string[]) => run('git', args, { cwd: dir, encoding: 'utf8' })
  await git('init')
  await git('config', 'user.email', 'test@example.invalid')
  await git('config', 'user.name', 'test')
  await writeFile(join(dir, 'family.txt'), 'measured family\n')
  await git('add', '.')
  await git('commit', '-m', 'measured')
  const measured = (await git('rev-parse', 'HEAD')).stdout.trim()
  await git('tag', '-a', 'v9.9.9', '-m', 'test tag')
  const dist = join(dir, 'dist')
  await mkdir(dist, { recursive: true })
  const tarball = Buffer.from('packed dist')
  await writeFile(join(dist, 'fixture-9.9.9.tgz'), tarball)
  const artifactSha256 = createHash('sha256').update(tarball).digest('hex')
  const receipt = join(dir, 'review.json')
  const readings = join(dir, 'readings.json')
  const out = join(dir, 'evidence.json')
  await writeFile(receipt, JSON.stringify({ tree: measured, verdict: 'pass', findings: [] }))
  await writeFile(readings, JSON.stringify({
    spikes: ['S1', 'S2', 'S3', 'S4'].map(spike => ({ spike, verdict: 'pass', commit: measured, familyVersion: '9.9.9', artifactSha256 })),
  }))
  const ok = await run(process.execPath, [join(scripts, 'verify-tag-evidence.mjs'), '--tag', 'v9.9.9', '--receipt', receipt, '--readings', readings, '--dist', dist, '--out', out, '--repo-root', dir], { encoding: 'utf8' })
  expect(ok.stdout).toContain('OK')
  expect(existsSync(out)).toBe(true)
  await writeFile(receipt, JSON.stringify({ tree: measured, verdict: 'conditional', findings: [] }))
  await expect(run(process.execPath, [join(scripts, 'verify-tag-evidence.mjs'), '--tag', 'v9.9.9', '--receipt', receipt, '--readings', readings, '--dist', dist, '--out', out, '--repo-root', dir], { encoding: 'utf8' })).rejects.toMatchObject({ code: 1 })
  await writeFile(receipt, JSON.stringify({ tree: measured, verdict: 'pass', findings: [{ severity: 'P1', id: 'X' }] }))
  await expect(run(process.execPath, [join(scripts, 'verify-tag-evidence.mjs'), '--tag', 'v9.9.9', '--receipt', receipt, '--readings', readings, '--dist', dist, '--out', out, '--repo-root', dir], { encoding: 'utf8' })).rejects.toMatchObject({ code: 1 })
})

it('gen-capability-report-facts --check is fresh against the C1 graph', async () => {
  const result = await run(process.execPath, [join(scripts, 'gen-capability-report-facts.mjs'), psRoot, '--check'], { encoding: 'utf8' })
  expect(result.stdout).toContain('OK')
})

it('gen-doctor-capabilities --check is fresh against the C1 graph', async () => {
  const result = await run(process.execPath, [join(scripts, 'gen-doctor-capabilities.mjs'), psRoot, '--check'], { encoding: 'utf8' })
  expect(result.stdout).toContain('OK')
  expect(result.stdout).toContain('39')
})

// D6: the checks-fact generator ships --check; until this call point existed the
// derived declarations could go stale without any gate or test noticing.
it('gen-checks-fact --check is fresh', async () => {
  const { stdout, stderr } = await run(process.execPath, [join(scripts, 'gen-checks-fact.mjs'), '--check'], { cwd: psRoot })
  expect(stdout + stderr).toContain('in sync')
})

// G1a: the capability graph is a generated fact. Both the schema self-test and
// the checked-in graph must stay fresh; otherwise the contract silently drifts
// from the row declarations (the SYS-G18 class this graph exists to prevent).
it('gen-capability-graph --self-test and --check are green', async () => {
  const self = await run(process.execPath, [join(scripts, 'gen-capability-graph.mjs'), '--self-test'], { cwd: psRoot })
  expect(self.stdout + self.stderr).toContain('--self-test: OK')
  const fresh = await run(process.execPath, [join(scripts, 'gen-capability-graph.mjs'), '--check'], { cwd: psRoot })
  expect(fresh.stdout + fresh.stderr).toContain('--check: OK')
}, 120_000)

describe('guard scripts (V4-30 sentry)', () => {
  it('dependency-closure passes on the real tree and fails on a vacuum root', async () => {
    // the real-tree pass belongs to gate-06 (run-gates/CI); this case keeps the FIXTURE half,
    // and guard-scripts.negative.spec.ts already proves it reds under a synthetic violation.
    const empty = await tempRoot('guard-empty-')
    await expect(run(process.execPath, [closure, empty], { encoding: 'utf8' })).rejects.toMatchObject({ code: 1 })
  })

  it('dependency-closure rejects an undeclared cross-package import', async () => {
    const root = await tempRoot('guard-closure-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-pkg', version: '0.0.0' }), 'utf8')
    await writeFile(join(pkg, 'src', 'index.ts'), "import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core'\n", 'utf8')
    const error = await run(process.execPath, [closure, root], { encoding: 'utf8' }).then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error).not.toBeNull()
    expect((error as { stderr?: string }).stderr).toContain('not declared')
  })

  it('dependency-closure rejects a declaration nothing in the package references', async () => {
    // Forward half (0.3.75, v41 P2-24): the backward scan cannot see a
    // declaration with no import — the retired dsh-invariants companion
    // survived a whole release line because no build ever failed on it.
    const root = await tempRoot('guard-forward-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({
      name: '@deepseek-ai/dsh-demo-pkg',
      version: '0.0.0',
      dependencies: { '@deepseek-ai/dsh-evolution-core': 'workspace:^', '@deepseek-ai/dsh-invariants': 'workspace:^' },
      devDependencies: { '@types/js-yaml': '^4.0.9' },
    }), 'utf8')
    // @types/js-yaml is referenced THROUGH its subject: the pair states one
    // fact, so the types package must not read as a second, orphaned one.
    await writeFile(join(pkg, 'src', 'index.ts'), "import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core'\nimport { load } from 'js-yaml'\n", 'utf8')
    const error = await run(process.execPath, [closure, root], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error?.code).toBe(1)
    expect(error?.stderr).toContain('unreferenced declaration')
    expect(error?.stderr).toContain('@deepseek-ai/dsh-invariants')
    expect(error?.stderr).not.toContain('@types/js-yaml')
    // A misspelled flag must fail loud instead of silently running the
    // default scan (the gate chain passes --strict, humans type).
    const typo = await run(process.execPath, [closure, root, '--stict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(typo?.code).toBe(2)
    expect(typo?.stderr).toContain('unknown flag')
  })

  it('architecture guards pass strict on the real tree and fail on a vacuum root', async () => {
    // the real-tree pass belongs to gate-07; the fixture half stays, and the negative suite
    // proves this guard reds under a synthetic violation.
    const empty = await tempRoot('guard-arch-empty-')
    await expect(run(process.execPath, [archGuards, empty, '--strict'], { encoding: 'utf8' })).rejects.toMatchObject({ code: 1 })
  })

  it('architecture guards reject a DSH_HOME read outside core', async () => {
    const root = await tempRoot('guard-arch-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    await writeFile(join(pkg, 'src', 'index.ts'), "const home = process.env.DSH_HOME ?? ''\n", 'utf8')
    const error = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' }).then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error).not.toBeNull()
    expect((error as { stderr?: string }).stderr).toContain('DSH_HOME')
  })
  it('N29/N30: architecture guards reject a captured platform seat and a hand-rolled source', async () => {
    const root = await tempRoot('guard-arch-client-')
    const pkg = join(root, 'demo-ui')
    await mkdir(join(pkg, 'src', 'client'), { recursive: true })
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-ui' }), 'utf8')
    // N29: the seat read at apply time. On 0.2.0 this shape pinned every card of the row that
    // activated before the settings shell to the empty state, silently: a missing seat is a legal
    // answer for an optional-service read.
    await writeFile(join(pkg, 'src', 'client', 'index.ts'),
      "export function apply(ctx) {\n  const configForms = ctx.get('configForms')\\n  return configForms\\n}\n", 'utf8')
    // N30: a hand-rolled source and a hooks member that is an object literal rather than a
    // reference. The renderer compares the snapshot by reference and caches one hook binding per
    // source object, so both spellings re-render a card until React aborts it.
    await writeFile(join(pkg, 'src', 'client', 'card.ts'),
      "export function face() {\n  const source = { getSnapshot: () => ({ status: 'ready' }), subscribe: () => () => {} }\n  return { hooks: { paramSection: source } }\n}\n", 'utf8')
    const error = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error?.code).toBe(1)
    expect(error?.stderr).toContain('N29')
    expect(error?.stderr).toContain('configForms')
    expect(error?.stderr).toContain('N30')
  })

  it('event pairing reports zero orphans on the real tree and flags an unlistened emit', async () => {
    // the real-tree pass belongs to gate-08; the FIXTURE half stays, and checkMutations[gate-08] proves the guard reds
    // when a listener is renamed.
    const root = await tempRoot('guard-pairing-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    await writeFile(join(pkg, 'src', 'index.ts'), "ctx.emit('evolution/never-listened', {})\n", 'utf8')
    // A flagged orphan is a warning — the script still exits 0, but the
    // orphan name must appear on stderr.
    const out = await run(process.execPath, [eventPairing, root], { encoding: 'utf8' })
    expect(out.stderr).toContain('evolution/never-listened')
    // V5-16: a camelCase `<x>ctx.on` receiver must count as a consumer — the
    // old `\w*ctx` regex was case-sensitive and missed ioCtx entirely (the
    // very shape activity uses for plan-applied), so this sibling of the
    // emit-only tree must flip the report to zero orphans.
    await writeFile(join(pkg, 'src', 'consumer.ts'), "ioCtx.on('evolution/never-listened', () => {})\n", 'utf8')
    const paired = await run(process.execPath, [eventPairing, root], { encoding: 'utf8' })
    expect(paired.stdout).toContain('0 orphan')
    // V6-46 (0.3.37): the EMIT side must see the same camelCase receivers —
    // an `ioCtx.emit` producer used to be invisible to the emitter regex and
    // counted as zero orphans while the receiver never ran.
    await writeFile(join(pkg, 'src', 'emit.ts'), "ioCtx.emit('evolution/never-listened-twice', {})\n", 'utf8')
    const unpaired = await run(process.execPath, [eventPairing, root], { encoding: 'utf8' })
    expect(unpaired.stderr).toContain('evolution/never-listened-twice')
  })

  it('R-03: arch-guards and event-pairing report usage (exit 2) on a missing root', async () => {
    // A wrong root used to surface as a raw ENOENT from readdirSync; both
    // guards now print the usage line like verify-dependency-closure.
    const missing = join(tmpdir(), 'guard-missing-root-does-not-exist')
    for (const guard of [archGuards, eventPairing]) {
      const error = await run(process.execPath, [guard, missing], { encoding: 'utf8' })
        .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
      expect(error).not.toBeNull()
      expect(error?.code).toBe(2)
      expect(error?.stderr).toContain('usage:')
      expect(error?.stderr).toContain(missing)
    }
  })

  it('G4.1 (v33): declared-config recomputes the platform planes and fails loud on drift', async () => {
    const declaredConfig = join(scripts, 'verify-declared-config.mjs')
    const familyRoot = psRoot
    const tree = await tempRoot('guard-declared-')
    const plane = join(tree, 'packages', 'bundle', 'base')
    await mkdir(plane, { recursive: true })
    const nl = String.fromCharCode(10)
    const partial = ['- id: timer', "  name: '@deepseek-ai/dsh-timer'", '- id: skill-badge', "  name: '@deepseek-ai/dsh-skill-badge'", '  disabled: true', ''].join(nl)
    await writeFile(join(plane, 'cordis.patch.yml'), partial, 'utf8')
    const error = await run(process.execPath, [declaredConfig, familyRoot, '--upstream', tree, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string; stdout?: string })
    expect(error, 'vacancy sentry: a partial platform plane must not be accepted as agreement').not.toBeNull()
    expect(error?.code).not.toBe(0)
    const said = (error?.stderr ?? '') + (error?.stdout ?? '')
    expect(said, 'the recomputation must report the drift, not merely refuse for another reason').toMatch(/drift/)
    await rm(tree, { recursive: true, force: true })
  })

  it('G4.2 (v33): platform-contract names the recorded anchors an empty tree lacks', async () => {
    const contract = join(scripts, 'verify-platform-contract.mjs')
    const familyRoot = psRoot
    const empty = await tempRoot('guard-contract-')
    const error = await run(process.execPath, [contract, familyRoot, '--upstream', empty], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string; stdout?: string })
    expect(error, 'vacuity sentry: the probe must not pass by finding nothing').not.toBeNull()
    expect(error?.code).not.toBe(0)
    const said = (error?.stderr ?? '') + (error?.stdout ?? '')
    expect(said).toContain('session-format-version-is-4')
    await rm(empty, { recursive: true, force: true })
  })

  it('G2 (v42): platform-contract names the semantic assertions and citations an empty tree lacks', async () => {
    const contract = join(scripts, 'verify-platform-contract.mjs')
    const familyRoot = psRoot
    const empty = await tempRoot('guard-contract-g2-')
    const error = await run(process.execPath, [contract, familyRoot, '--upstream', empty], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string; stdout?: string })
    expect(error, 'vacuity sentry: an empty tree must not pass by finding nothing').not.toBeNull()
    expect(error?.code).not.toBe(0)
    const said = (error?.stderr ?? '') + (error?.stdout ?? '')
    expect(said).toContain('session-format-version-is-4')
    expect(said, 'a named citation must carry the path it cites').toMatch(/[\w@./-]+\.(ts|mjs|md|json|yml)\b/)
    await rm(empty, { recursive: true, force: true })
  })

  it('N17: architecture guards reject a consumer that branches on the dispatch modality', async () => {
    const root = await tempRoot('guard-arch-n17-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    // A manifest must exist somewhere under the root or the N8 companion scan
    // reports a vacuum (a vacuous pass is not a pass).
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-pkg', version: '0.0.0' }), 'utf8')
    // The incident shape: a consumer deciding what to do from HOW the platform
    // delivered the call — the branch that made PTC accounting read zero while
    // the code still looked correct (v37 P7a). The detector must name the site
    // and the register, not merely fail.
    await writeFile(join(pkg, 'src', 'index.ts'), "export function keep(dispatch: { kind: string }): boolean {\n  if (dispatch.kind === 'program') return false\n  return true\n}\n", 'utf8')
    const error = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error).not.toBeNull()
    expect(error?.code).toBe(1)
    expect(error?.stderr).toContain("dispatch.kind === 'program'")
    expect(error?.stderr).toContain('MODALITY_BRANCH_REGISTER')
    // The same comparison inside the module that OWNS the kinds stays clean:
    // the route fact has to be readable somewhere, or the normalizer could not
    // dedupe a start/settle pair. The violation file is emptied so the owner
    // module is the only site the scan can see.
    await writeFile(join(pkg, 'src', 'index.ts'), '// moved into the owning module\n', 'utf8')
    const owner = join(root, 'evolution-core', 'src')
    await mkdir(owner, { recursive: true })
    await writeFile(join(owner, 'tool-dispatch.ts'), "export function isProgram(kind: string): boolean {\n  return kind === 'program'\n}\n", 'utf8')
    const owned = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(owned).toBeNull()
  })

  it('N18: architecture guards reject an ungated session/event consumer', async () => {
    const root = await tempRoot('guard-arch-n18-')
    const pkg = join(root, 'demo-pkg')
    await mkdir(join(pkg, 'src'), { recursive: true })
    // A manifest must exist somewhere under the root or the N8 companion scan
    // reports a vacuum (a vacuous pass is not a pass).
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-pkg', version: '0.0.0' }), 'utf8')
    // The C-axis incident shape: a cross-session consumer on the platform's
    // SESSION-scoped stream that never asks the opt-in gate, so it acts on
    // sessions the family was never mounted into (0.3.77).
    await writeFile(join(pkg, 'src', 'index.ts'), "ctx.on('session/event', (session, event) => { void session; void event })\n", 'utf8')
    const error = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(error).not.toBeNull()
    expect(error?.code).toBe(1)
    expect(error?.stderr).toContain('src/index.ts')
    expect(error?.stderr).toContain('sessionAudited')
    expect(error?.stderr).toContain('SESSION_GATE_REGISTER')
    // The same listener carrying the gate at its top is the fixed shape: the
    // file consults sessionAudited, so the tree passes.
    await writeFile(join(pkg, 'src', 'index.ts'), "ctx.on('session/event', (session) => {\n  if (!sessionAudited(ctx, session.id, config.sessionScoped)) return\n})\n", 'utf8')
    const gated = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(gated).toBeNull()
  })

  it('N19 (v42/B4): a family fact with a second home fails the doc gate', async () => {
    const root = await tempRoot('guard-arch-n19-')
    // The rule arms on a family manifest plus the single-source table beside the
    // scripts; the fixture table is deliberately small (the real one is exercised
    // by the real-tree runs below).
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-evolution-core', version: '0.0.0' }), 'utf8')
    await writeFile(join(root, 'evolution-core', 'src', 'index.ts'), 'export const armed = true\n', 'utf8')
    await mkdir(join(root, 'scripts'), { recursive: true })
    const asset = { version: 1, scan: { repoDocs: [], reasonLayer: [], treeDocSkip: ['node_modules'] }, facts: [{ id: 'demo-fact', home: 'INSTALL.md', must: [{ text: 'the one true sentence', unique: true }] }] }
    await writeFile(join(root, 'scripts', 'family-facts.json'), JSON.stringify(asset), 'utf8')
    await writeFile(join(root, 'INSTALL.md'), 'the one true sentence\n', 'utf8')
    const clean = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
    expect(clean.stdout).toContain('1 fact(s)')
    // The drift this rule exists for: the same conclusion written in two homes.
    await writeFile(join(root, 'README.md'), 'and elsewhere: the one true sentence\n', 'utf8')
    const copy = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(copy?.code).toBe(1)
    expect(copy?.stderr).toContain('SECOND copy')
    expect(copy?.stderr).toContain('INSTALL.md')
    // The other half: a home that loses its sentence is not a pass either.
    await rm(join(root, 'README.md'))
    await writeFile(join(root, 'INSTALL.md'), 'reworded beyond recognition\n', 'utf8')
    const lost = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(lost?.code).toBe(1)
    expect(lost?.stderr).toContain('lost its canonical statement')
    // Vacuity sentries: the rule may not pass by finding no table, and an empty
    // table is not a pass either.
    await writeFile(join(root, 'INSTALL.md'), 'the one true sentence\n', 'utf8')
    await rm(join(root, 'scripts', 'family-facts.json'))
    const vacuum = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(vacuum?.code).toBe(1)
    expect(vacuum?.stderr).toContain('no single-source facts asset')
    await writeFile(join(root, 'scripts', 'family-facts.json'), JSON.stringify({ ...asset, facts: [] }), 'utf8')
    const empty = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(empty?.code).toBe(1)
    expect(empty?.stderr).toContain('zero facts registered')
  })

  it('N19 (G6/W8): the new machine kinds catch drifted values (preset ids, runbook order, fallback map)', async () => {
    const root = await tempRoot('guard-arch-n19-machines-')
    await mkdir(join(root, 'evolution-core', 'src', 'composition'), { recursive: true })
    await mkdir(join(root, 'evolution-commands', 'src'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-evolution-core', version: '0.0.0' }), 'utf8')
    await writeFile(join(root, 'evolution-core', 'src', 'index.ts'), 'export const armed = true\n', 'utf8')
    await writeFile(join(root, 'evolution-core', 'src', 'composition', 'preset-ids.ts'),
      "export const EVOLUTION_PRESET_IDS = ['evolution'] as const\n" +
      "export const REVIEWER_PRESET_ID = 'evolution-reviewer-readonly' as const\n" +
      "export const MAINTAINER_PRESET_ID = 'evolution-maintainer-readonly' as const\n", 'utf8')
    await writeFile(join(root, 'evolution-commands', 'src', 'command-fallback.ts'),
      "export const COMMAND_FALLBACKS = {\n  approval: {\n    command: '/evolution pending',\n  },\n  diagnostics: {\n    // no command on purpose\n  },\n}\n", 'utf8')
    await mkdir(join(root, 'scripts'), { recursive: true })
    const scan = { repoDocs: [], reasonLayer: [], treeDocSkip: ['node_modules'] }
    const runDoc = async () => await run(process.execPath, [join(scripts, 'verify-doc-facts.mjs'), root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    // 1) A preset id present in code but absent from the fact home fails (the id set moved).
    await writeFile(join(root, 'scripts', 'family-facts.json'), JSON.stringify({ version: 1, scan, facts: [
      { id: 'preset-ids', home: 'INSTALL.md', must: [{ text: 'canonical' }], machine: { kind: 'preset-ids', file: 'evolution-core/src/composition/preset-ids.ts' } },
    ] }), 'utf8')
    await writeFile(join(root, 'INSTALL.md'), 'canonical\n', 'utf8')
    const ids = await runDoc()
    expect(ids?.code).toBe(1)
    expect(ids?.stderr).toContain('evolution-reviewer-readonly')
    // 2) A reversed upgrade runbook fails even though its sentence is present.
    await writeFile(join(root, 'scripts', 'family-facts.json'), JSON.stringify({ version: 1, scan, facts: [
      { id: 'upgrade-order', home: 'INSTALL.md', must: [{ text: 'canonical' }], machine: { kind: 'upgrade-order' } },
    ] }), 'utf8')
    await writeFile(join(root, 'INSTALL.md'), 'canonical\nfamily first upgrade, then platform, publish last\n', 'utf8')
    const order = await runDoc()
    expect(order?.code).toBe(1)
    expect(order?.stderr).toContain('not platform → family → publish')
    // 3) A surface with no command-face answer fails (the map must be total).
    await writeFile(join(root, 'scripts', 'family-facts.json'), JSON.stringify({ version: 1, scan, facts: [
      { id: 'fallback-map', home: 'INSTALL.md', must: [{ text: 'canonical' }], machine: { kind: 'fallback-map', file: 'evolution-commands/src/command-fallback.ts' } },
    ] }), 'utf8')
    await writeFile(join(root, 'INSTALL.md'), 'canonical approval diagnostics\n', 'utf8')
    const fallback = await runDoc()
    expect(fallback?.code).toBe(1)
    expect(fallback?.stderr).toContain('every surface needs one command-face answer')
  })

  it('N19: the real tree keeps every fact in one home (standalone gate)', async () => {
    // the real-tree pass is gate-17's job (run-gates/CI) - what stays here is the BEHAVIOUR
    // that no gate owns: a misspelled flag must fail loud.
    const docFacts = join(scripts, 'verify-doc-facts.mjs')
    // A misspelled flag must fail loud instead of silently running the default
    // scan (the gate passes --strict; humans type). This probe asserts FAILURE semantics,
    // so it is behaviour, not a green-tree re-run - the mechanical rule must not take it.
    const typo = await run(process.execPath, [docFacts, psRoot, '--stict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(typo?.code).toBe(2)
    expect(typo?.stderr).toContain('unknown flag')
  })

  it('N20 (v42/B3): a declared write site whose serialization is not in the code fails', async () => {
    const root = await tempRoot('guard-arch-n20-')
    await mkdir(join(root, 'demo-pkg', 'src'), { recursive: true })
    // The table itself is the rule's arm (no family manifest, so the N19 doc
    // pass stays disarmed on this synthetic tree); a manifest keeps the N8
    // companion scan from reporting a vacuum.
    await writeFile(join(root, 'demo-pkg', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-pkg', version: '0.0.0' }), 'utf8')
    const writer = join(root, 'demo-pkg', 'src', 'index.ts')
    await writeFile(writer, 'export const plain = 1\n', 'utf8')
    await mkdir(join(root, 'evolution-core'), { recursive: true })
    const inventory = join(root, 'evolution-core', 'persisted-write-inventory.json')
    // The asset is an envelope: a symbol legend plus the sites (G2). The fixture declares its own
    // symbol so the "path symbols must come from the legend" half of N20 is satisfied here.
    const table = (over: Record<string, unknown>, symbols: Record<string, unknown> = { '<home>': { resolver: 'evolutionRoot', segments: [] } }) => JSON.stringify({
      symbols,
      sites: [{
        id: 'demo', path: '<home>/demo.json', writer: 'demo-pkg/src/index.ts',
        serializedBy: 'transact', marker: 'transactIo(', state: [], note: 'fixture', ...over,
      }],
    })
    const runGuards = () => run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string; stdout?: string })
    // The incident shape: the row CLAIMS a cross-process lock no writer takes —
    // the per-instance serial queue that looks like serialization and is not.
    await writeFile(inventory, table({}), 'utf8')
    const wrongLock = await runGuards()
    expect(wrongLock?.code).toBe(1)
    expect(wrongLock?.stderr).toContain('demo-pkg/src/index.ts')
    expect(wrongLock?.stderr).toContain('transactIo(')
    // The claim half: a row naming an instance claim nobody makes.
    await writeFile(inventory, table({ serializedBy: 'instance-claim', instance: 'demo-service', marker: '' }), 'utf8')
    const noClaim = await runGuards()
    expect(noClaim?.code).toBe(1)
    expect(noClaim?.stderr).toContain('claimInstance()')
    // The N12 cross-reference half: a row naming a state key the registry lacks.
    await writeFile(inventory, table({ state: ['demo-pkg/src/index.ts :: ghost'] }), 'utf8')
    const dangling = await runGuards()
    expect(dangling?.code).toBe(1)
    expect(dangling?.stderr).toContain('MUTABLE_STATE')
    // The fixed shape: the writer really carries the declared serialization.
    await writeFile(inventory, table({}), 'utf8')
    await writeFile(writer, 'export async function save(io: unknown, p: string) { await transactIo(io, p, () => null) }\n', 'utf8')
    const clean = await run(process.execPath, [archGuards, root, '--strict'], { encoding: 'utf8' })
    expect(clean.stdout).toContain('1 site(s)')
    // A row whose writer is gone names a file the tree does not have.
    await writeFile(writer, 'export const plain = 1\n', 'utf8')
    await writeFile(inventory, table({ writer: 'demo-pkg/src/gone.ts' }), 'utf8')
    const gone = await runGuards()
    expect(gone?.code).toBe(1)
    expect(gone?.stderr).toContain('which does not exist')
    // Vacuity sentry: an empty table is not a pass either.
    await writeFile(inventory, '{"symbols":{},"sites":[]}', 'utf8')
    const empty = await runGuards()
    expect(empty?.code).toBe(1)
    expect(empty?.stderr).toContain('declares no write site')
    // G2 drill: a path naming a root the legend does not declare (the symbol half of N20).
    await writeFile(inventory, table({ path: '<ghost>/x.json' }), 'utf8')
    const unregistered = await runGuards()
    expect(unregistered?.code).toBe(1)
    expect(unregistered?.stderr).toContain('the legend declares no <ghost> root')
    // G2 drill: a path with no leading symbol is unauditable.
    await writeFile(inventory, table({ path: 'logs/x.json' }), 'utf8')
    const unsymbolized = await runGuards()
    expect(unsymbolized?.code).toBe(1)
    expect(unsymbolized?.stderr).toContain('without a leading <root> symbol')
  })

  it('S3-3: no runtime source cites the gitignored docs path', () => {
    // `packages/docs/**` is gitignored (CONTRIBUTING: "a source of material, never
    // a home"), so a citation to it from the family's own source is a dead pointer
    // for every reader of the published repo — and a broken platform anchor for
    // the compat job (the case above pins THAT half). The versioned home for such
    // guidance is the package README's Known Limitations section. Comments count:
    // a repo reader cannot follow them either.
    const offenders: string[] = []
    for (const entry of readdirSync(psRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const srcDir = join(psRoot, entry.name, 'src')
      if (!existsSync(srcDir)) continue
      for (const rel of readdirSync(srcDir, { recursive: true })) {
        const relPath = String(rel)
        if (!relPath.endsWith('.ts')) continue
        if (readFileSync(join(srcDir, relPath), 'utf8').includes('packages/docs/')) {
          offenders.push(entry.name + '/src/' + relPath)
        }
      }
    }
    expect(offenders, 'cite the package README Known Limitations section instead').toEqual([])
  })
})

// G1/S1.3: the parameter-registry guard reads the SAME text the runtime module
// uses (machine-read contract in params.ts) and also checks that the generated
// document is current, so the sentry covers both halves: a contract violation
// and a hand-edited product.
const paramGuard = join(scripts, 'verify-param-registry.mjs')
const paramGen = join(scripts, 'gen-param-docs.mjs')
const paramViewGen = join(scripts, 'gen-param-client-view.mjs')
const bundleGuard = join(scripts, 'verify-bundle-rows.mjs')
const bundleGen = join(scripts, 'gen-bundle-patches.mjs')
const paramConsumers = join(scripts, 'verify-param-consumers.mjs')
const builtSmoke = join(scripts, 'smoke-built-entries.mjs')

/**
 * One registry entry line in the shape the machine-read contract declares.
 * @param id - the parameter id.
 * @param exposure - the fourth segment (0.21.0/G2): the default is the E3 row's own `card`; pass an
 *   empty string for a row that declares none, or any other text to build an invalid one.
 * @param tier - the tier the row claims, which decides which exposure key it must carry.
 */
function entryLine(id: string, exposure = "card: 'evolution-review'", tier = 'E3'): string {
  const ui = tier === 'E3'
    ? ', label: ' + "'审查间隔'" + ', hint: ' + "'夹具行用的说明文字。'" + ', control: ' + "'number'" + ', unit: ' + "'次'" + ', values: ' + "''"
    : ''
  const applies = tier === 'E3' ? "'live'" : "'none'"
  return '  { id: ' + "'" + id + "'" + ', group: ' + "'review'" + ', tier: ' + "'" + tier + "'" + ', authority: ' + "'cordis'" + ', owner: ' + "'evolution-review'" + ', applies: ' + applies + ', docAnchor: ' + "'PARAMETERS.md#review'" + ', summary: ' + "'A summary long enough to pass.'" + ui + (exposure === '' ? '' : ', ' + exposure) + ' },'
}

/** A minimal registry source; `Object.freeze({ ... })` mirrors the real file. */
function registrySource(entries: string[]): string {
  return [
    'export const PARAM_ALIASES: Readonly<Record<string, string>> = Object.freeze({',
    "  memoryInterval: 'reviewMemoryInterval',",
    '})',
    'export const PARAM_EXPOSURE = Object.freeze([',
    ...entries,
    '])',
  ].join('\n')
}

describe('installer flag documentation (G2/S2.3)', () => {
  it('documents every flag the installer accepts in packages/INSTALL.md', async () => {
    const installer = join(scripts, 'install-layered.mjs')
    const help = await run(process.execPath, [installer, '--help'], { encoding: 'utf8' })
    const flags = [...new Set(help.stdout.match(/--[a-z][a-z-]*/g) ?? [])]
    expect(flags.length, 'the installer must list its flags').toBeGreaterThan(5)
    const doc = readFileSync(join(psRoot, 'INSTALL.md'), 'utf8')
    const missing = flags.filter(flag => !doc.includes(flag))
    expect(missing, 'INSTALL.md must document every installer flag').toEqual([])
  })
})

describe('parameter registry guard (G1/S1.3 sentry)', () => {
  it('the generated document sits on a TRACKED surface', async () => {
    // The document must live on a TRACKED surface: `packages/docs/**` is
    // gitignored (CONTRIBUTING: a source of material, never a home), so a gate
    // that required a document there would fail on a fresh clone.
    expect(existsSync(join(psRoot, 'PARAMETERS.md')), 'the table sits beside INSTALL.md').toBe(true)
    expect(existsSync(join(psRoot, 'docs', 'parameters.md')), 'not under the gitignored tree').toBe(false)
  })

  it('fails on a duplicate id and on a vacuum root', async () => {
    const root = await tempRoot('guard-registry-dup-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval'), entryLine('reviewSkillInterval')]), 'utf8')
    const duplicate = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(duplicate?.code).toBe(1)
    expect(duplicate?.stderr).toContain('duplicate id')
    const empty = await tempRoot('guard-registry-empty-')
    const vacuum = await run(process.execPath, [paramGuard, empty, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(vacuum?.code).toBe(1)
    expect(vacuum?.stderr).toContain('no registry under')
  })

  // The exposure key (0.21.0/G2) is the FOURTH segment of every line: exactly one of `card` (the
  // settings card that renders the row) or `why` (the registered reason it has none), and the TIER
  // decides which. The two cases below pin the teeth of that requirement: a hand edit that adds a
  // second key, and one that drops the key its tier requires, must both fail the gate BY NAME — the
  // state they describe (an E3 row no card renders) is the one that shipped as a silent defect.
  it('fails when a row declares both exposure keys', async () => {
    const root = await tempRoot('guard-registry-exposure-both-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review'), { recursive: true })
    const both = "card: 'evolution-review', why: 'deployment'"
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval'), entryLine('reviewEnabled', both)]), 'utf8')
    const e3 = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(e3?.code).toBe(1)
    expect(e3?.stderr).toContain('card and why are mutually exclusive')
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval'), entryLine('reviewEnabled', both, 'E2')]), 'utf8')
    const e2 = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(e2?.code).toBe(1)
    expect(e2?.stderr).toContain('E2 row must not carry `card`')
  })

  it('fails when a row omits the exposure key its tier requires', async () => {
    const root = await tempRoot('guard-registry-exposure-missing-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval', ''), entryLine('reviewEnabled')]), 'utf8')
    const e3 = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(e3?.code).toBe(1)
    expect(e3?.stderr).toContain('E3 row must carry `card`')
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval'), entryLine('reviewEnabled', '', 'E2')]), 'utf8')
    const e2 = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(e2?.code).toBe(1)
    expect(e2?.stderr).toContain('non-E3 row must carry `why`')
  })

  it('fails when the generated document is stale or missing', async () => {
    const root = await tempRoot('guard-registry-doc-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval'), entryLine('reviewEnabled')]), 'utf8')
    const missing = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(missing?.stderr).toContain('missing generated document')
    await run(process.execPath, [paramGen, root], { encoding: 'utf8' })
    // The guard also checks the generated CLIENT VIEW, so a root that claims to be
    // complete has to carry it too (this fixture is the "everything current" case).
    await mkdir(join(root, 'evolution-ui', 'src', 'panels', 'settings'), { recursive: true })
    await run(process.execPath, [paramViewGen, root], { encoding: 'utf8' })
    const current = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
    expect(current.stdout).toContain('verify-param-registry: OK')
    const doc = join(root, 'PARAMETERS.md')
    await writeFile(doc, readFileSync(doc, 'utf8') + '\n| hand edit |', 'utf8')
    const stale = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(stale?.code).toBe(1)
    expect(stale?.stderr).toContain('stale generated document')
  })

  // The client view carries the per-field UI metadata the cards render (label, hint,
  // control, unit, values). The parity guard compares the field-id SET only, so
  // without this case a registry edit that changed a unit or an enum domain would
  // ship stale metadata to the browser with every gate step green.
  it('fails when the generated client view goes stale', async () => {
    const root = await tempRoot('guard-registry-client-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review'), { recursive: true })
    await mkdir(join(root, 'evolution-ui', 'src', 'panels', 'settings'), { recursive: true })
    const namespaces = "export const PARAM_NAMESPACES = Object.freeze({\n  'evolution-review': 'review',\n})\n"
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'),
      registrySource([entryLine('reviewSkillInterval'), entryLine('reviewEnabled')]) + namespaces, 'utf8')
    await run(process.execPath, [paramGen, root], { encoding: 'utf8' })
    await run(process.execPath, [paramViewGen, root], { encoding: 'utf8' })
    const fresh = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
    expect(fresh.stdout).toContain('verify-param-registry: OK')
    const view = join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts')
    await writeFile(view, readFileSync(view, 'utf8').replace("label: '审查间隔'", "label: '手改过的名字'"), 'utf8')
    const stale = await run(process.execPath, [paramGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(stale?.code).toBe(1)
    expect(stale?.stderr).toContain('stale generated client view')
  })

  // The client view is GENERATED, so the derivation refuses the state the seat guard would
  // otherwise only find in the committed artifact: a card whose row no bundle mounts can never
  // render (the Plugins page keys a configuration page by '<bundle>#<row id>'). The roster is what
  // arms this check — a fixture root without one keeps its "no seat" degradation.
  it('refuses to generate a card for a row no bundle mounts', async () => {
    const root = await tempRoot('guard-client-view-unseated-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-host'), { recursive: true })
    await mkdir(join(root, 'scripts'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval')]), 'utf8')
    await writeFile(join(root, 'evolution-host', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-evolution-host' }), 'utf8')
    await writeFile(join(root, 'scripts', 'bundle-rows.json'), JSON.stringify({ version: 1, forms: { host: { header: [], tail: [] } }, rows: [{ id: 'some-other-row', forms: ['host'] }] }), 'utf8')
    const failed = await run(process.execPath, [paramViewGen, root], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(failed?.code).toBe(1)
    expect(failed?.stderr).toContain('has cards but no bundle mounts that row')
  })

  // C1 (0.8.0): the three bundle patches are GENERATED from scripts/bundle-rows.json.
  // A row moved between install forms, or a hand edit of one patch, used to be caught
  // only by a three-way byte comparison AFTER two files had already disagreed; this
  // case pins the replacement: the files fall out of the roster, and a hand edit of
  // any one of them fails the guard.
  it('fails when a bundle patch goes stale', async () => {
    const forms = ['all', 'host', 'preset']
    const root = await tempRoot('guard-bundle-rows-')
    const banners = Object.fromEntries(forms.map(form => [form, '    # ── only group']))
    const roster = {
      version: 1,
      note: 'fixture',
      forms: Object.fromEntries(forms.map(form => [form, { header: ['# fixture'], tail: [] }])),
      groups: [{ id: 'fixture-row', banners }],
      rows: [{ id: 'fixture-row', group: 'fixture-row', forms, lead: [], body: ["      name: '@deepseek-ai/dsh-fixture'"] }],
    }
    await mkdir(join(root, 'scripts'), { recursive: true })
    await writeFile(join(root, 'scripts', 'bundle-rows.json'), JSON.stringify(roster, null, 2) + '\n', 'utf8')
    for (const form of forms) await mkdir(join(root, 'evolution-' + form), { recursive: true })
    await run(process.execPath, [bundleGen, root], { encoding: 'utf8' })
    const fresh = await run(process.execPath, [bundleGuard, root, '--strict'], { encoding: 'utf8' })
    expect(fresh.stdout).toContain('verify-bundle-rows: OK')
    const patch = join(root, 'evolution-host', 'cordis.patch.yml')
    await writeFile(patch, readFileSync(patch, 'utf8').replace('fixture-row', 'hand-edited-row'), 'utf8')
    const stale = await run(process.execPath, [bundleGuard, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(stale?.code).toBe(1)
    expect(stale?.stderr).toContain('not current')
  })

  it('SC1c-01: a declaration or comment is not a parameter reader', async () => {
    const root = await tempRoot('guard-param-consumer-')
    await mkdir(join(root, 'scripts'), { recursive: true })
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await mkdir(join(root, 'evolution-review', 'src'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('consumerFixture')]), 'utf8')
    const source = join(root, 'evolution-review', 'src', 'index.ts')
    await writeFile(source, 'interface Config {\n  consumerFixture?: number\n}\n// consumerFixture is documented here\n', 'utf8')
    const declaredOnly = await run(process.execPath, [paramConsumers, root], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(declaredOnly?.code).toBe(1)
    expect(declaredOnly?.stderr).toContain('NO READER')
    await writeFile(source, 'const value = config.consumerFixture\n', 'utf8')
    const read = await run(process.execPath, [paramConsumers, root], { encoding: 'utf8' })
    expect(read.stdout).toContain('resolved=1')
  })

  // C2b (0.8.0): the built entries are what a profile actually loads, and nothing else
  // imports them against the platform a host resolves at runtime. The smoke stages the
  // family tree beside the installed platform scope, then imports every entry a
  // composition mounts plus every package root. This case pins both halves: a clean
  // tree passes, and a mounted entry whose `apply` is not a function fails.
  it('fails when a built entry cannot serve the loader', async () => {
    const root = await tempRoot('guard-built-entries-')
    const platform = join(root, 'platform-scope')
    await mkdir(platform, { recursive: true })
    const pkg = join(root, 'evolution-fixture')
    await mkdir(join(pkg, 'lib'), { recursive: true })
    await mkdir(join(root, 'scripts'), { recursive: true })
    const manifest = {
      name: '@deepseek-ai/dsh-evolution-fixture',
      version: '0.0.0',
      type: 'module',
      main: 'lib/index.js',
      exports: { '.': './lib/index.js', './package.json': './package.json' },
    }
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    const roster = {
      version: 1,
      note: 'fixture',
      forms: { all: { header: ['# fixture'], tail: [] } },
      groups: [{ id: 'fixture-row', banners: { all: '    # ── fixture' } }],
      rows: [{ id: 'fixture-row', group: 'fixture-row', forms: ['all'], lead: [], body: ["      name: '@deepseek-ai/dsh-evolution-fixture'"] }],
    }
    await writeFile(join(root, 'scripts', 'bundle-rows.json'), JSON.stringify(roster, null, 2) + '\n', 'utf8')
    await writeFile(join(pkg, 'lib', 'index.js'), 'export const name = "fixture"\nexport function apply() {}\n', 'utf8')
    const clean = await run(process.execPath, [builtSmoke, root, '--platform', platform], { encoding: 'utf8' })
    expect(clean.stdout).toContain('smoke-built-entries: OK')
    await writeFile(join(pkg, 'lib', 'index.js'), 'export const apply = "not a function"\n', 'utf8')
    const broken = await run(process.execPath, [builtSmoke, root, '--platform', platform], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(broken?.code).toBe(1)
    expect(broken?.stderr).toContain('`apply` is exported but is not a function')
  })
})

// G5/S5.1: one name per fact across the four channels that spell it (the
// deployment carriers' schema, the command face, the doctor section, and the two
// generated artifacts). The sentry covers both halves: a clean tree passes, and a
// channel that renamed a parameter fails with the offending name.
const paramParity = join(scripts, 'verify-param-channel-parity.mjs')

describe('parameter channel parity guard (G5/S5.1 sentry)', () => {
  it('passes on the real tree and fails when the document renames a parameter', async () => {
    // the real-tree pass belongs to gate-12; checkMutations[gate-12] proves it reds on a hand
    // edit to a generated artifact.
    const root = await tempRoot('guard-parity-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval')]), 'utf8')
    await writeFile(join(root, 'PARAMETERS.md'), '| `reviewSkillIntervalX` | E3 | live | cordis | evolution-review | — | Renamed by hand. |\n', 'utf8')
    const renamed = await run(process.execPath, [paramParity, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(renamed?.stderr).toContain('does not document "reviewSkillInterval"')
    expect(renamed?.stderr).toContain('documents "reviewSkillIntervalX"')
    // A deprecated alias in a CHANNEL is the other refusal: writes reject the old
    // name, so a surface that still spells it teaches something unusable. (The
    // document is checked by id parity above; the alias rule reads channel sources,
    // where such a literal is a real reference rather than prose.)
    await writeFile(join(root, 'PARAMETERS.md'), '| `reviewSkillInterval` | E3 | live | cordis | evolution-review | — | Aliased by hand. |\n', 'utf8')
    await mkdir(join(root, 'evolution-commands', 'src'), { recursive: true })
    // The fixture registry declares `memoryInterval`, so that is the alias a channel
    // keeping the old name would spell.
    await writeFile(join(root, 'evolution-commands', 'src', 'params.ts'), "// fixture: a channel that kept the deprecated name\nconst alias = 'memoryInterval'\nexport const untouched = alias\n", 'utf8')
    const aliased = await run(process.execPath, [paramParity, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(aliased?.code).toBe(1)
    expect(aliased?.stderr).toContain('DEPRECATED alias "memoryInterval"')
  })

  // C3b (0.8.0) + G1: the registry says a row is E3 and the card offers it, but the write
  // lands in the OWNER's row Config — the carrier the platform validates a settings write
  // against (config-editor/src/index.ts:103) — and only a field marked `.volatile()` is
  // writable at all (`volatileForm` skips a row that declares none, `isVolatilePath`
  // refuses the write). A row the Config does not declare, or declares without the marker,
  // is a knob whose write has nowhere to land. The reverse direction is pinned too: a
  // volatile field the registry does not carry as an E3 row of that owner is a writable
  // knob the cards, the doctor and the document all miss. The fixed tree must come back
  // clean.
  it('fails when an E3 row is missing from its owner row Config or is not volatile', async () => {
    const root = await tempRoot('guard-owner-schema-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    const namespaces = "export const PARAM_NAMESPACES = Object.freeze({\n  'evolution-review': 'evolution-review',\n})\n"
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval')]) + namespaces, 'utf8')
    const owner = join(root, 'evolution-review', 'src')
    await mkdir(owner, { recursive: true })
    const rowConfig = (...fields: string[]): string => 'export const Config = z.object({\n' + fields.map(field => '  ' + field + ',\n').join('') + '})\n'
    const gate = (): Promise<{ code?: number; stdout?: string; stderr?: string } | null> => run(process.execPath, [paramParity, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stdout?: string; stderr?: string })
    await writeFile(join(owner, 'index.ts'), rowConfig('somethingElse: z.number()'), 'utf8')
    const missing = await gate()
    expect(missing?.code).toBe(1)
    expect(missing?.stderr).toContain('registers "reviewSkillInterval" as E3 but its row Config declares no such key')
    // Declared but plain: the form skips the row and the write path refuses the field,
    // so the knob could never be changed — the marker is what makes it a live control.
    await writeFile(join(owner, 'index.ts'), rowConfig('reviewSkillInterval: z.number()'), 'utf8')
    const plain = await gate()
    expect(plain?.code).toBe(1)
    expect(plain?.stderr).toContain('registers "reviewSkillInterval" as E3 but its row Config field is not .volatile()')
    // The reverse: a volatile field the registry does not carry as an E3 row here.
    await writeFile(join(owner, 'index.ts'), rowConfig('reviewSkillInterval: z.number().volatile()', 'somethingElse: z.number().volatile()'), 'utf8')
    const extra = await gate()
    expect(extra?.code).toBe(1)
    expect(extra?.stderr).toContain('marks "somethingElse" .volatile(), which the registry does not carry as an E3 row of this owner')
    // The THIRD leg (plan D5): the field is volatile, but the owner never turns the platform's
    // own auto-generated form off — that row then carries two pages editing it, and a write on
    // the wrong one reads as "my change was ignored".
    await writeFile(join(owner, 'index.ts'), rowConfig('reviewSkillInterval: z.number().volatile()'), 'utf8')
    const autoOn = await gate()
    expect(autoOn?.code).toBe(1)
    expect(autoOn?.stderr).toContain('never calls settings.configure({ auto: false }, <plugin fiber>)')
    // v46 S1.12b (finding 6-1): the single-argument call is the shape the guard used to demand.
    // It is now a failure of its own: the owner argument is what the platform looks the
    // presentation up by, so a row that re-mounts keeps a dead key.
    await writeFile(
      join(owner, 'index.ts'),
      rowConfig('reviewSkillInterval: z.number().volatile()')
        + 'const disposer = settings.configure({ auto: false })\n',
      'utf8',
    )
    const noOwner = await gate()
    expect(noOwner?.code).toBe(1)
    expect(noOwner?.stderr).toContain('calls settings.configure({ auto: false }) WITHOUT an owner')
    // An ordinary deployment field stays legal beside them, once the auto form is off.
    await writeFile(
      join(owner, 'index.ts'),
      rowConfig('reviewSkillInterval: z.number().volatile()', "root: z.string().default('')")
        + 'const disposer = settings.configure({ auto: false }, ctx.fiber)\n',
      'utf8',
    )
    const clean = await run(process.execPath, [paramParity, root, '--strict'], { encoding: 'utf8' })
    expect(clean.stdout).toContain('verify-param-channel-parity: OK')
  })
  // G1 step 1.1 (0.21.0): an E3 row whose owner publishes no settings namespace has NO user layer
  // at all — the platform keys a card by the ROW id, so no card can render it and `/evolution policy
  // set` answers E-315. Before the scope removal the owner loop only walked owners that already had
  // a namespace, so this state was invisible to every gate (it is how `pendingTtlMs` shipped).
  it('fails when an E3 row has no settings namespace', async () => {
    const root = await tempRoot('guard-exposure-')
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval')]), 'utf8')
    const result = await run(process.execPath, [paramParity, root, '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(result?.code).toBe(1)
    expect(result?.stderr).toContain('owns E3 row(s) but publishes no settings namespace')
  })
})
// G2 sentry: the client-seat guard is the machine-checkable half of "this browser half
// activates". A required cordis inject has no timeout, so the four failures it names are all
// SILENT on the platform — the row stays pending and its UI never appears.
describe('client-seat guard (G2 sentry)', () => {
  const clientSeats = join(scripts, 'verify-client-seats.mjs')

  /** One family tree with a registry, a generated client view and a platform stub. */
  async function fixture(): Promise<string> {
    const root = await tempRoot('guard-client-seats-')
    // The family side: one E3 row owned by a namespace-bearing owner, its card in the
    // generated view, and one bundle that advertises the row's page seat.
    await mkdir(join(root, 'evolution-core', 'src'), { recursive: true })
    const namespaces = "export const PARAM_NAMESPACES = Object.freeze({\n  'evolution-review': 'evolution-review',\n})\n"
    await writeFile(join(root, 'evolution-core', 'src', 'params.ts'), registrySource([entryLine('reviewSkillInterval')]) + namespaces, 'utf8')
    await mkdir(join(root, 'evolution-ui', 'src', 'panels', 'settings'), { recursive: true })
    await mkdir(join(root, 'evolution-ui', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts'),
      "export const CLIENT_PARAM_SECTIONS = [\n  { namespace: 'evolution-review', fields: [] },\n]\n\n" +
      "export const CLIENT_ROW_SEATS = [\n  { bundle: '@deepseek-ai/dsh-evolution-all', rows: ['evolution-review'] },\n]\n", 'utf8')
    // The view's own package declares a client half; its entry requires no service (the
    // guard accepts an empty inject and only demands the declaration exists).
    await writeFile(join(root, 'evolution-ui', 'src', 'client', 'index.ts'), 'export const inject: string[] = []\n', 'utf8')
    await writeFile(join(root, 'evolution-ui', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-evolution-ui', dsh: { client: { platform: 'web' } } }), 'utf8')
    // The seat names a bundle package, so the fixture carries the bundle manifest too.
    await mkdir(join(root, 'evolution-all'), { recursive: true })
    await writeFile(join(root, 'evolution-all', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-evolution-all', dsh: { bundle: { patch: './cordis.patch.yml' } } }).replace('evolution-all', 'evolution-all'), 'utf8')
    // The platform side: one client service, so the provided-name rule has something true
    // to agree with.
    await mkdir(join(root, 'upstream', 'packages', 'client', 'ui-slots', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'upstream', 'packages', 'client', 'ui-slots', 'src', 'client', 'registry.ts'),
      "export class SlotRegistry { constructor(ctx) { super(ctx, 'slots') } }\n", 'utf8')
    await writeFile(join(root, 'upstream', 'packages', 'client', 'ui-slots', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-slots' }), 'utf8')
    return root
  }

  /** One client package: its manifest's informational edges and its inject line. */
  async function client(root: string, dir: string, inject: string, reads: string, edges: string[] = []): Promise<void> {
    await mkdir(join(root, dir, 'src', 'client'), { recursive: true })
    await writeFile(join(root, dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/' + dir, dsh: { client: { platform: 'web', inject: edges } } }), 'utf8')
    await writeFile(join(root, dir, 'src', 'client', 'index.ts'), inject + '\n', 'utf8')
    // The read lives in a SIBLING source, the way a seam module declares the seats it uses
    // (the guard looks beyond the entry file: the inject line itself is not a read).
    await writeFile(join(root, dir, 'src', 'client', 'seam.ts'), reads + '\n', 'utf8')
  }

  it('passes on a tree whose client halves only require provided, read services', async () => {
    const root = await fixture()
    await client(root, 'good-client', "export const inject = ['slots']", 'export const use = seam.slots', ['@deepseek-ai/dsh-client-ui-slots'])
    const ok = await run(process.execPath, [clientSeats, root, '--upstream', join(root, 'upstream'), '--strict'], { encoding: 'utf8' })
    expect(ok.stdout).toContain('verify-client-seats: OK')
  })

  it('fails on a dropped service, a dead inject name, a phantom edge and a missing card', async () => {
    const root = await fixture()
    // A: the name a platform generation dropped (this exact one killed a family row once).
    await client(root, 'dropped-service', "export const inject = ['settingsScope']", 'export const use = seam.settingsScope')
    // B: a name no source reads — the leftover of a seam change.
    await client(root, 'dead-inject', "export const inject = ['slots', 'ghostService']", 'export const use = seam.slots')
    // D: an informational edge to a client package the target line does not ship.
    await client(root, 'phantom-edge', "export const inject = ['slots']", 'export const use = seam.slots', ['@deepseek-ai/dsh-client-ui-gone'])
    // C: an E3 row whose card never made it into the generated view.
    await writeFile(join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts'),
      'export const CLIENT_PARAM_SECTIONS = []\n\nexport const CLIENT_ROW_SEATS = []\n', 'utf8')
    const failed = await run(process.execPath, [clientSeats, root, '--upstream', join(root, 'upstream'), '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(failed?.code).toBe(1)
    expect(failed?.stderr).toContain('inject requires "settingsScope", which no client service of the platform line provides')
    expect(failed?.stderr).toContain('inject requires "ghostService" but no client source reads it')
    expect(failed?.stderr).toContain('dsh.client.inject names "@deepseek-ai/dsh-client-ui-gone"')
    expect(failed?.stderr).toContain('evolution-review: has registry rows but no card in the generated client view')
  })

  // E5 (0.21.0/G2): a card exists only for a row a bundle mounts, and the Plugins page keys a
  // row's configuration page by '<bundle>#<row id>'. A card whose row sits in no seat is a card the
  // operator can never open, so the guard refuses it even when every source agrees with itself.
  it('E5: rejects a card whose row no bundle mounts', async () => {
    const root = await fixture()
    await writeFile(join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts'),
      "export const CLIENT_PARAM_SECTIONS = [\n  { namespace: 'evolution-review', fields: [] },\n]\n\nexport const CLIENT_ROW_SEATS = []\n", 'utf8')
    const failed = await run(process.execPath, [clientSeats, root, '--upstream', join(root, 'upstream'), '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(failed?.code).toBe(1)
    expect(failed?.stderr).toContain('client view: card namespace "evolution-review" is mounted by no bundle row')
  })

  it('E: the seat guard follows registerSurface sidebar icons and shorthand size', async () => {
    const root = await fixture()
    await mkdir(join(root, 'upstream', 'packages', 'client', 'ui-sidebar', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'upstream', 'packages', 'client', 'ui-sidebar', 'src', 'client', 'PanelIcon.tsx'),
      "export function PanelIcon({ size, active }) { return renderSlot('sidebar.panellist', { size, active }) }\n", 'utf8')
    await mkdir(join(root, 'demo-panel', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'demo-panel', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-panel', dsh: { client: { platform: 'web' } } }), 'utf8')
    await writeFile(join(root, 'demo-panel', 'src', 'client', 'index.ts'),
      "export const inject = []\n\nfunction DemoIcon(props: { size?: number } = {}): unknown {\n  const box = 26\n  return createElement('svg', { width: String(box), height: String(box) })\n}\n\nexport function apply(ctx) {\n  registerSurface(ctx, { surface: 'sidebar', icon: DemoIcon })\n}\n", 'utf8')
    const failed = await run(process.execPath, [clientSeats, root, '--upstream', join(root, 'upstream'), '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(failed?.code).toBe(1)
    expect(failed?.stderr).toContain('sidebar icon DemoIcon')
    expect(failed?.stderr).toContain('does not come from size')
  })

  it('E: the seat guard rejects an occupant that draws at a box of its own', async () => {
    const root = await fixture()
    // The seat's caller passes the value, and the platform's own occupants hand that size to their
    // primitive. A family row that draws at a constant of its own still renders: it just moves its
    // label out of the column (measured on the 0.2.0 desktop, 56px against the platform rows' 46px).
    await mkdir(join(root, 'upstream', 'packages', 'client', 'ui-sidebar', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'upstream', 'packages', 'client', 'ui-sidebar', 'src', 'client', 'SidebarRoot.tsx'),
      "export function PanelRow({ wide }) {\n  return renderSlot('sidebar.panellist', { size: wide ? 16 : 18 }, { only: id })\\n}\n", 'utf8')
    await mkdir(join(root, 'demo-panel', 'src', 'client'), { recursive: true })
    await writeFile(join(root, 'demo-panel', 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-demo-panel', dsh: { client: { platform: 'web' } } }), 'utf8')
    await writeFile(join(root, 'demo-panel', 'src', 'client', 'index.ts'),
      "export const inject = []\n\nfunction PanelIcon(props: { size?: number } = {}): unknown {\n  const box = 26\\n  return createElement('svg', { width: String(box), height: String(box), 'data-size': String(props.size) })\\n}\n\\nexport function apply(slots) {\n  slots.register({ name: 'sidebar.panellist', id: 'demo' }, PanelIcon)\\n}\n", 'utf8')
    const failed = await run(process.execPath, [clientSeats, root, '--upstream', join(root, 'upstream'), '--strict'], { encoding: 'utf8' })
      .then(() => null, (caught: unknown) => caught as { code?: number; stderr?: string })
    expect(failed?.code).toBe(1)
    expect(failed?.stderr).toContain('occupant of sidebar.panellist (PanelIcon)')
    expect(failed?.stderr).toContain('does not come from size')
  })
})
