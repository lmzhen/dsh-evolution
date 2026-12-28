/**
 * Platform skills provider + RevisionWatcher tests (28 §6.1/§6.2; task G1b):
 * 0.3.0-rc.5 contract fields, publish filter/invocation overrides, include/exclude,
 * get body-only, external edit/delete/refresh via short sync, busy fallback,
 * unreadable rows, failure isolation, content-revision control invalidation,
 * and the watcher's polling/subscribe/backoff/pause/dispose behavior.
 * Real HomeKernel over a temp home with an injectable lock port; no lab paths.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { openVault } from '../../src/vault/vault.ts'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { LockContentionError, type LockPort } from '../../src/kernel/lock.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { resolveHomePaths, type HomePaths } from '../../src/shared/paths.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { LIMITS } from '../../src/shared/limits.ts'
import { createConfigPort, InMemoryDiagnostics } from '../../src/domain/policy/ports.ts'
import { ProviderRowsReader } from '../../src/domain/skills/provider-rows.ts'
import {
  EVOLUTION_SKILL_PROVIDER,
  EVOLUTION_SKILL_RANK,
  EVOLUTION_SKILL_SOURCE,
  SKILL_PROVIDER_GET_WAIT_MS,
  SKILL_PROVIDER_LIST_WAIT_MS,
  SkillProviderAdapter,
  type SkillProviderCandidate,
  type SkillProviderControlPort,
  type SkillProviderRowsPort,
  type SkillProviderSyncPort,
  type SkillProviderSyncReport,
} from '../../src/platform/skill-provider.ts'
import { RevisionWatcher, type RevisionWatcherEvent } from '../../src/domain/skills/revision-watcher.ts'

const ROOT = join(tmpdir(), 'evolution-g1b-provider-tests')

interface ControllableLock {
  readonly port: LockPort
  readonly waits: number[]
  hold(): void
  release(): void
}

function controllableLock(): ControllableLock {
  let held = false
  const waits: number[] = []
  return {
    waits,
    port: {
      async withLock<T>(_anchor: string, opts: { waitMs?: number; signal?: AbortSignal }, fn: () => Promise<T>): Promise<T> {
        const waitMs = opts.waitMs ?? 0
        waits.push(waitMs)
        if (held) {
          if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 50)))
          throw new LockContentionError({ reason: 'test-hold' })
        }
        held = true
        try {
          return await fn()
        } finally {
          held = false
        }
      },
      async tryRepairOwnStaleLock() {
        return 'absent' as const
      },
    },
    hold() {
      held = true
    },
    release() {
      held = false
    },
  }
}

interface MdOptions {
  whenToUse?: string
  extra?: Record<string, string>
  body?: string
}

function md(name: string, description: string, options: MdOptions = {}): string {
  const lines = ['---', `name: ${name}`, `description: ${JSON.stringify(description)}`]
  if (options.whenToUse !== undefined) lines.push(`whenToUse: ${JSON.stringify(options.whenToUse)}`)
  for (const [key, value] of Object.entries(options.extra ?? {})) lines.push(`${key}: ${value}`)
  lines.push('---', '', options.body ?? `# ${name}\n\nBody for ${name}.\n`)
  return lines.join('\n')
}

interface ProviderFixture {
  dir: string
  home: VaultMemoryHome
  paths: HomePaths
  config: Record<string, unknown>
  diagnostics: InMemoryDiagnostics
  lock: ControllableLock
  rows: ProviderRowsReader
  provider: SkillProviderAdapter
  seed(path: string, text: string): Promise<void>
  seedBytes(path: string, bytes: Uint8Array): Promise<void>
  close(): Promise<void>
}

async function makeProviderFixture(options: { config?: Record<string, unknown> } = {}): Promise<ProviderFixture> {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'home-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  const lock = controllableLock()
  let clock = 1_700_000_000_000
  const now = (): number => ++clock
  const config: Record<string, unknown> = { ...(options.config ?? {}) }
  const configPort = createConfigPort(config)
  const nodeIo = createNodeVaultIo()
  const io = { ...nodeIo, withLock: <T>(anchor: string, fn: () => Promise<T>, opts?: { waitMs?: number }) => lock.port.withLock(anchor, { waitMs: opts?.waitMs }, fn) }
  const vault = await openVault({ root: paths.homeDir, heldRoot: join(dir, 'held'), memoryRoot: paths.memoryRoot, skillsRoot: paths.skillsRoot, io })
  const home = new VaultMemoryHome(vault, { config: configPort, now, paths })
  home.registerPlanHandler({ kind: 'test', validate() {} })
  const diagnostics = new InMemoryDiagnostics({ now })
  const rows = new ProviderRowsReader({ home, paths, config: configPort, diagnostics })
  const provider = new SkillProviderAdapter({
    source: rows,
    sync: { syncExternal: (opts) => home.syncExternal(opts), contentRevision: () => home.contentRevision() },
    diagnostics,
  })
  const seed = async (path: string, text: string): Promise<void> => {
    await applySeed(home, path, { text }, sha256Hex(text), 'other')
  }
  const seedBytes = async (path: string, bytes: Uint8Array): Promise<void> => {
    await applySeed(home, path, { bytesBase64: Buffer.from(bytes).toString('base64') }, sha256Hex(bytes), 'other')
  }
  return {
    dir,
    home,
    paths,
    config,
    diagnostics,
    lock,
    rows,
    provider,
    seed,
    seedBytes,
    async close() {
      lock.release()
      await home.close()
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 })
      } catch {
        // Windows may briefly hold the dir handle; the OS temp dir is disposable.
      }
    },
  }
}

async function applySeed(
  home: VaultMemoryHome,
  path: string,
  content: { text: string } | { bytesBase64: string },
  hash: string,
  contentKind: string,
): Promise<void> {
  const expectedBefore = home.read((reader) => {
    const row = reader.getPath(path)
    return row !== null && !row.deleted ? row.contentHash : null
  })
  const parts = path.split('/')
  const pathKind = parts[0] === 'markers' ? 'marker' : parts.length === 3 && parts[2] === 'SKILL.md' ? 'skill' : 'support'
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed',
    rationale: 'seed',
    baseRevision: home.revision(),
    inputs: [],
    ops: [{ op: 'write', path, pathKind, content: { kind: contentKind, hash, ...content }, expectedBefore }],
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await home.apply(plan)
}

async function seedSkill(f: ProviderFixture, name: string, description: string, options: MdOptions = {}): Promise<void> {
  await f.seed(`skills/${name}/SKILL.md`, md(name, description, options))
}

/** Seed many skills in one bulk `test` apply (max 256 ops/tx) for the short-sync cap test. */
async function seedManySkills(f: ProviderFixture, count: number): Promise<void> {
  const ops = Array.from({ length: count }, (_, index) => {
    const name = `skill-${String(index).padStart(3, '0')}`
    const text = md(name, `Skill ${index}`)
    return { op: 'write' as const, path: `skills/${name}/SKILL.md`, pathKind: 'skill' as const, content: { kind: 'other' as const, hash: sha256Hex(text), text }, expectedBefore: null }
  })
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed many',
    rationale: 'seed many',
    baseRevision: f.home.revision(),
    inputs: [],
    ops,
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await f.home.apply(plan)
}

function dummyCandidate(name: string): SkillProviderCandidate {
  return {
    name,
    description: 'candidate',
    invocation: { modelInvocable: true, userInvocable: true },
    source: EVOLUTION_SKILL_SOURCE,
    provider: EVOLUTION_SKILL_PROVIDER,
    rank: EVOLUTION_SKILL_RANK,
    locator: { name },
  }
}

function externalEdit(f: ProviderFixture, name: string, text: string): void {
  writeFileSync(join(f.paths.skillsRoot, name, 'SKILL.md'), text, 'utf8')
}

function externalDelete(f: ProviderFixture, name: string): void {
  rmSync(join(f.paths.skillsRoot, name, 'SKILL.md'), { force: true })
}

function diagDetails(f: ProviderFixture, code: string): string[] {
  return f.diagnostics.snapshot().filter((entry) => entry.code === code).map((entry) => entry.detail ?? '')
}

function diagCount(f: ProviderFixture, code: string): number {
  return f.diagnostics.snapshot().filter((entry) => entry.code === code).reduce((sum, entry) => sum + entry.count, 0)
}

function candidateNames(observation: { candidates: readonly SkillProviderCandidate[] }): string[] {
  return observation.candidates.map((candidate) => candidate.name)
}

/* ---------------- provider: contract / publish / invocation ---------------- */

test('provider: list/get publish 0.3.0-rc.5 contract fields; get returns body only', async () => {
  const f = await makeProviderFixture()
  try {
    // Empty home: complete observation with no candidates (never an empty shorthand/throw).
    assert.deepEqual(await f.provider.list({}), { candidates: [], complete: true })
    await seedSkill(f, 'alpha', 'Alpha tool', { whenToUse: 'Use for alpha tasks', body: '# Alpha\n\nBody text.\n' })
    await seedSkill(f, 'beta', 'Beta tool')
    // Invalid/empty candidate names never sync or read.
    assert.equal(await f.provider.get(dummyCandidate(''), {}), undefined)
    assert.equal(await f.provider.get(dummyCandidate('../evil'), {}), undefined)
    assert.equal(await f.provider.get(dummyCandidate('does-not-exist'), {}), undefined)
    const observation = await f.provider.list({})
    assert.equal(observation.complete, true)
    assert.deepEqual(candidateNames(observation), ['alpha', 'beta'])
    const alphaPath = join(f.paths.skillsRoot, 'alpha', 'SKILL.md')
    const alphaDir = join(f.paths.skillsRoot, 'alpha')
    assert.deepEqual(observation.candidates[0], {
      name: 'alpha',
      description: 'Alpha tool',
      whenToUse: 'Use for alpha tasks',
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'user-dsh',
      provider: 'dsh-evolution',
      rank: 390,
      locator: { name: 'alpha' },
      path: alphaPath,
      resourceBase: { kind: 'directory', path: alphaDir },
    })
    assert.equal('whenToUse' in (observation.candidates[1] ?? {}), false)
    assert.equal(EVOLUTION_SKILL_RANK, 390)
    assert.equal(EVOLUTION_SKILL_PROVIDER, 'dsh-evolution')
    assert.equal(EVOLUTION_SKILL_SOURCE, 'user-dsh')

    const definition = await f.provider.get(observation.candidates[0]!, {})
    assert.deepEqual(definition, {
      name: 'alpha',
      description: 'Alpha tool',
      whenToUse: 'Use for alpha tasks',
      invocation: { modelInvocable: true, userInvocable: true },
      source: 'user-dsh',
      provider: 'dsh-evolution',
      resourceBase: { kind: 'directory', path: alphaDir },
      content: '\n\n# Alpha\n\nBody text.\n',
      path: alphaPath,
    })
    assert.equal((definition?.content ?? '').includes('description:'), false)
    assert.equal((definition?.content ?? '').includes('---'), false)
    assert.equal('locator' in (definition ?? {}), false)
    assert.equal('rank' in (definition ?? {}), false)
  } finally {
    await f.close()
  }
})

test('provider: 0-byte/empty-description/no-body/no-frontmatter entries are not published; warn-once; complete stays true', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'good', 'Good skill')
    await f.seed('skills/zero-byte/SKILL.md', '')
    await seedSkill(f, 'empty-desc', '')
    await f.seed('skills/no-body/SKILL.md', '---\nname: no-body\ndescription: "has description"\n---\n\n')
    await f.seed('skills/no-frontmatter/SKILL.md', 'just some text without a block\n')
    const first = await f.provider.list({})
    assert.equal(first.complete, true)
    assert.deepEqual(candidateNames(first), ['good'])
    const second = await f.provider.list({})
    assert.deepEqual(candidateNames(second), ['good'])
    // Warn-once per entry across repeated reads.
    assert.equal(diagCount(f, 'provider.unpublishable'), 4)
    const details = diagDetails(f, 'provider.unpublishable')
    for (const name of ['zero-byte', 'empty-desc', 'no-body', 'no-frontmatter']) {
      assert.equal(details.filter((detail) => detail.includes(name)).length, 1, name)
    }
    assert.match(details.find((detail) => detail.includes('no-body')) ?? '', /no readable body/)
    assert.match(details.find((detail) => detail.includes('empty-desc')) ?? '', /empty description/)
    assert.equal(await f.provider.get(dummyCandidate('empty-desc'), {}), undefined)
    assert.equal(await f.provider.get(dummyCandidate('zero-byte'), {}), undefined)
    assert.equal(diagCount(f, 'provider.unpublishable'), 4)
  } finally {
    await f.close()
  }
})

test('provider: include/exclude config (live reads; empty include = all; exclude wins)', async () => {
  const f = await makeProviderFixture({ config: { 'skills.includeSkillNames': ['alpha', 'beta'] } })
  try {
    await seedSkill(f, 'alpha', 'Alpha')
    await seedSkill(f, 'beta', 'Beta')
    await seedSkill(f, 'gamma', 'Gamma')
    assert.deepEqual(candidateNames(await f.provider.list({})), ['alpha', 'beta'])
    f.config['skills.excludeSkillNames'] = ['beta']
    assert.deepEqual(candidateNames(await f.provider.list({})), ['alpha'])
    assert.equal(await f.provider.get(dummyCandidate('beta'), {}), undefined)
    f.config['skills.includeSkillNames'] = []
    assert.deepEqual(candidateNames(await f.provider.list({})), ['alpha', 'gamma'])
    f.config['skills.excludeSkillNames'] = []
    assert.deepEqual(candidateNames(await f.provider.list({})), ['alpha', 'beta', 'gamma'])
  } finally {
    await f.close()
  }
})

test('provider: invocation overrides row defaults; legacy camel keys warn once and stay conservative; invalid bool falls back', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'disabled', 'Disabled', { extra: { 'disable-model-invocation': '"true"', 'user-invocable': '"false"' } })
    await seedSkill(f, 'stringy', 'Stringy', { extra: { 'disable-model-invocation': '"yes"', 'user-invocable': '"0"' } })
    await seedSkill(f, 'legacy-disable', 'Legacy disable', { extra: { disableModelInvocation: '"true"' } })
    await seedSkill(f, 'legacy-camel', 'Legacy camel', { extra: { modelInvocable: '"true"', userInvocable: '"false"' } })
    await seedSkill(f, 'invalid-bool', 'Invalid bool', { extra: { 'disable-model-invocation': '"maybe"' } })
    const observation = await f.provider.list({})
    assert.equal(observation.complete, true)
    const byName = new Map(observation.candidates.map((candidate) => [candidate.name, candidate.invocation]))
    assert.deepEqual(byName.get('disabled'), { modelInvocable: false, userInvocable: false })
    assert.deepEqual(byName.get('stringy'), { modelInvocable: false, userInvocable: false })
    assert.deepEqual(byName.get('legacy-disable'), { modelInvocable: false, userInvocable: true })
    assert.deepEqual(byName.get('legacy-camel'), { modelInvocable: true, userInvocable: false })
    // Invalid value → warn once, row default (true) applies.
    assert.deepEqual(byName.get('invalid-bool'), { modelInvocable: true, userInvocable: true })
    await f.provider.list({})
    const warnings = diagDetails(f, 'provider.frontmatter')
    assert.equal(warnings.filter((detail) => detail.includes('legacy-disable') && detail.includes('disableModelInvocation')).length, 1)
    assert.equal(warnings.filter((detail) => detail.includes('legacy-camel') && detail.includes('modelInvocable')).length, 1)
    assert.equal(warnings.filter((detail) => detail.includes('legacy-camel') && detail.includes('userInvocable')).length, 1)
    assert.equal(warnings.filter((detail) => detail.includes('invalid-bool') && detail.includes('must be a boolean')).length, 1)
    // get publishes the same resolved invocation for the candidate.
    const legacyCandidate = observation.candidates.find((candidate) => candidate.name === 'legacy-camel')!
    const legacyDefinition = await f.provider.get(legacyCandidate, {})
    assert.deepEqual(legacyDefinition?.invocation, { modelInvocable: true, userInvocable: false })
  } finally {
    await f.close()
  }

  // Row defaults false: per-field frontmatter override wins; legacy camel parsed or conservative false.
  const g = await makeProviderFixture({ config: { 'skills.modelInvocable': false, 'skills.userInvocable': false } })
  try {
    await seedSkill(g, 'default-off', 'Default off')
    await seedSkill(g, 'fm-on', 'Frontmatter on', { extra: { 'disable-model-invocation': '"false"', 'user-invocable': '"true"' } })
    await seedSkill(g, 'legacy-on', 'Legacy on', { extra: { modelInvocable: '"true"' } })
    await seedSkill(g, 'legacy-bad', 'Legacy bad', { extra: { userInvocable: '"bogus"' } })
    const observation = await g.provider.list({})
    const byName = new Map(observation.candidates.map((candidate) => [candidate.name, candidate.invocation]))
    assert.deepEqual(byName.get('default-off'), { modelInvocable: false, userInvocable: false })
    assert.deepEqual(byName.get('fm-on'), { modelInvocable: true, userInvocable: true })
    assert.deepEqual(byName.get('legacy-on'), { modelInvocable: true, userInvocable: false })
    // Legacy camel with an unparsable value → conservative false (not the row default).
    assert.deepEqual(byName.get('legacy-bad'), { modelInvocable: false, userInvocable: false })
    assert.equal(diagCount(g, 'provider.frontmatter') >= 1, true)
  } finally {
    await g.close()
  }
})

/* ---------------- provider: short sync / failures ---------------- */

test('provider: get hash-syncs external edits; external delete → undefined; list fast-syncs; explicit scope-all refresh discovers new skills', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'alpha', 'Old desc', { body: 'old body\n' })
    await seedSkill(f, 'beta', 'Beta')
    const baseline = await f.provider.list({})
    assert.deepEqual(candidateNames(baseline), ['alpha', 'beta'])
    const alphaCandidate = baseline.candidates[0]!
    const betaCandidate = baseline.candidates[1]!

    // External edit: get forces hash sync and returns the new body + row fields.
    externalEdit(f, 'alpha', md('alpha', 'New desc', { body: 'new body text\n' }))
    const edited = await f.provider.get(alphaCandidate, {})
    assert.equal(edited?.description, 'New desc')
    assert.equal(edited?.content, '\n\nnew body text\n')
    assert.equal(f.home.contentRevision() > 0, true)

    // list fast-syncs another external edit (size changed) and reflects it.
    externalEdit(f, 'alpha', md('alpha', 'Third desc', { body: 'third body longer text\n' }))
    const listed = await f.provider.list({})
    assert.equal(listed.complete, true)
    assert.equal(listed.candidates.find((candidate) => candidate.name === 'alpha')?.description, 'Third desc')

    // External delete: get syncs the deletion (external.delete) and returns undefined.
    externalDelete(f, 'beta')
    assert.equal(await f.provider.get(betaCandidate, {}), undefined)
    assert.deepEqual(candidateNames(await f.provider.list({})), ['alpha'])

    // External creation is not discovered by list (known-path short sync; no scope-all in provider).
    mkdirSync(join(f.paths.skillsRoot, 'external-new'), { recursive: true })
    writeFileSync(join(f.paths.skillsRoot, 'external-new', 'SKILL.md'), md('external-new', 'External new'), 'utf8')
    const beforeRefresh = await f.provider.list({})
    assert.equal(beforeRefresh.complete, true)
    assert.deepEqual(candidateNames(beforeRefresh), ['alpha'])
    // Explicit refresh path (command/doctor) uses scope:'all'; afterwards list sees the new skill.
    await f.home.syncExternal({ scope: 'all', mode: 'hash', waitMs: 15_000 })
    const afterRefresh = await f.provider.list({})
    assert.equal(afterRefresh.complete, true)
    assert.deepEqual(candidateNames(afterRefresh), ['alpha', 'external-new'])
  } finally {
    await f.close()
  }
})

test('provider: busy short sync returns current DB rows with complete:false + provider.busy; recovers after lock release', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'alpha', 'Alpha old', { body: 'old body\n' })
    const baseline = await f.provider.list({})
    assert.equal(baseline.complete, true)
    const candidate = baseline.candidates[0]!

    f.lock.hold()
    externalEdit(f, 'alpha', md('alpha', 'Alpha new', { body: 'new body text\n' }))
    const busyList = await f.provider.list({})
    assert.equal(busyList.complete, false)
    assert.equal(busyList.candidates[0]?.description, 'Alpha old')
    assert.equal(diagDetails(f, 'provider.busy').includes(`list:waitMs=${SKILL_PROVIDER_LIST_WAIT_MS}`), true)

    const busyGet = await f.provider.get(candidate, {})
    assert.equal(busyGet?.description, 'Alpha old')
    assert.equal(busyGet?.content, '\n\nold body\n')
    assert.equal(diagDetails(f, 'provider.busy').includes(`get:waitMs=${SKILL_PROVIDER_GET_WAIT_MS}`), true)
    assert.equal(SKILL_PROVIDER_LIST_WAIT_MS, 50)
    assert.equal(SKILL_PROVIDER_GET_WAIT_MS, 150)

    f.lock.release()
    const recovered = await f.provider.list({})
    assert.equal(recovered.complete, true)
    assert.equal(recovered.candidates[0]?.description, 'Alpha new')
    const fresh = await f.provider.get(recovered.candidates[0]!, {})
    assert.equal(fresh?.content, '\n\nnew body text\n')
  } finally {
    await f.close()
  }
})

test('provider: hold lock does not trigger default 15s wait; direct sync honors waitMs', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'alpha', 'Alpha')
    f.lock.hold()
    const started = Date.now()
    const busy = await f.provider.list({})
    assert.equal(busy.complete, false)
    assert.equal(f.lock.waits.at(-1), 0, 'skipIfBusy short sync passes zero wait to lock')
    assert.ok(Date.now() - started < 1000)
    const direct = await f.home.syncExternal({ skipIfBusy: false, waitMs: 25, mode: 'hash' })
    assert.equal(direct.busy, true)
    assert.equal(f.lock.waits.at(-1), 25)
  } finally {
    await f.close()
  }
})

test('provider: unreadable SKILL.md → complete:false + scan-failed diagnostic; healthy rows still published', async () => {
  const f = await makeProviderFixture()
  try {
    await seedSkill(f, 'alpha', 'Alpha')
    await f.seedBytes('skills/bin-skill/SKILL.md', new Uint8Array([0xff, 0xfe, 0xfd]))
    const observation = await f.provider.list({})
    assert.deepEqual(candidateNames(observation), ['alpha'])
    assert.equal(observation.complete, false)
    assert.equal(diagDetails(f, 'provider.scan-failed').some((detail) => detail.includes('unreadable:bin-skill')), true)
    assert.equal(await f.provider.get(dummyCandidate('bin-skill'), {}), undefined)
  } finally {
    await f.close()
  }
})

test('provider: known SKILL.md count > maxItemsPerSync caps list short sync (complete:false + skipped diagnostic); get still hash-syncs the tail', async () => {
  const f = await makeProviderFixture()
  try {
    const count = LIMITS.maxItemsPerSync + 1
    await seedManySkills(f, count)
    const first = await f.provider.list({})
    assert.equal(first.candidates.length, count)
    assert.equal(first.complete, false)
    assert.equal(diagDetails(f, 'provider.sync-issue').includes('list:skipped=1'), true)

    // The tail skill (skill-200) is beyond the first 200 known paths, so list short sync skips it.
    const tailName = `skill-${String(count - 1).padStart(3, '0')}`
    const tailCandidate = first.candidates.find((candidate) => candidate.name === tailName)!
    externalEdit(f, tailName, md(tailName, 'Tail edited externally'))
    const second = await f.provider.list({})
    assert.equal(second.candidates.length, count)
    assert.equal(second.complete, false)
    assert.equal(second.candidates.find((candidate) => candidate.name === tailName)?.description, `Skill ${count - 1}`)

    // get forces hash sync on exactly that skill: DB is updated and later lists serve the new row.
    const loaded = await f.provider.get(tailCandidate, {})
    assert.equal(loaded?.description, 'Tail edited externally')
    const third = await f.provider.list({})
    assert.equal(third.candidates.find((candidate) => candidate.name === tailName)?.description, 'Tail edited externally')
    assert.equal(third.complete, false)

    // A second external edit on the tail is still skipped by list; the explicit scope-all refresh imports it.
    externalEdit(f, tailName, md(tailName, 'Tail second edit'))
    const staleTail = await f.provider.list({})
    assert.equal(staleTail.candidates.find((candidate) => candidate.name === tailName)?.description, 'Tail edited externally')
    assert.equal(staleTail.complete, false)
    await f.home.syncExternal({ scope: 'all', mode: 'hash', waitMs: 15_000 })
    const refreshed = await f.provider.list({})
    assert.equal(refreshed.candidates.find((candidate) => candidate.name === tailName)?.description, 'Tail second edit')
    assert.equal(refreshed.candidates.length, count)
    // Cap gap (DCR-G1b-16): with >maxItemsPerSync known paths the list short sync is always partial,
    // so complete stays false even after a refresh; every list call re-syncs the first 200 and skips the tail.
    assert.equal(refreshed.complete, false)
    assert.equal(diagDetails(f, 'provider.sync-issue').includes('list:skipped=1'), true)
  } finally {
    await f.close()
  }
})

test('provider: failure isolation — sync throw/issues/skip and row-read failure surface diagnostics, never throw', async () => {
  const diagnostics = new InMemoryDiagnostics({ now: () => 1 })
  const rowView = {
    name: 'x',
    description: 'X skill',
    invocation: { modelInvocable: true, userInvocable: true },
    path: '/tmp/skills/x/SKILL.md',
    resourceBasePath: '/tmp/skills/x',
  }
  let syncReport: SkillProviderSyncReport | Error = { issues: [], skipped: [] }
  const sync: SkillProviderSyncPort = {
    contentRevision: () => 0,
    async syncExternal() {
      if (syncReport instanceof Error) throw syncReport
      return syncReport
    },
  }
  const source: SkillProviderRowsPort = {
    knownSkillPaths: () => ['skills/x/SKILL.md'],
    listRows: () => ({ rows: [rowView], unreadable: [] }),
    readSkill: (name) => (name === 'x' ? { row: rowView, content: '\nbody\n' } : null),
  }
  const provider = new SkillProviderAdapter({ source, sync, diagnostics })

  // Sync throws: current DB rows are still served, complete:false, sync-issue diagnostic.
  syncReport = new Error('sync exploded')
  const thrown = await provider.list({})
  assert.deepEqual(candidateNames(thrown), ['x'])
  assert.equal(thrown.complete, false)
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'provider.sync-issue' && (entry.detail ?? '').includes('list:error=sync exploded')), true)
  const gotWhileFailing = await provider.get(dummyCandidate('x'), {})
  assert.equal(gotWhileFailing?.content, '\nbody\n')
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'provider.sync-issue' && (entry.detail ?? '').includes('get:error=sync exploded')), true)

  // Sync issues: partial → complete:false with the first issue reported.
  syncReport = { issues: [{ path: 'skills/x/SKILL.md', issue: 'too-large' }], skipped: [] }
  const withIssue = await provider.list({})
  assert.equal(withIssue.complete, false)
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'provider.sync-issue' && (entry.detail ?? '').includes('list:issues=1:skills/x/SKILL.md:too-large')), true)

  // Skipped paths (e.g. over the maxItems cap) → incomplete, not silently complete.
  syncReport = { issues: [], skipped: ['a', 'b'] }
  const withSkipped = await provider.list({})
  assert.equal(withSkipped.complete, false)
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'provider.sync-issue' && (entry.detail ?? '').includes('list:skipped=2')), true)

  // Row read failure: list returns empty + complete:false; get returns undefined; scan-failed diagnostic.
  const broken: SkillProviderRowsPort = {
    knownSkillPaths: () => {
      throw Object.assign(new Error('db closed'), { code: 'HOME_CLOSED' })
    },
    listRows: () => {
      throw new Error('db corrupt')
    },
    readSkill: () => {
      throw new Error('db corrupt')
    },
  }
  const brokenDiagnostics = new InMemoryDiagnostics({ now: () => 1 })
  const brokenProvider = new SkillProviderAdapter({ source: broken, sync, diagnostics: brokenDiagnostics })
  const brokenList = await brokenProvider.list({})
  assert.deepEqual(brokenList, { candidates: [], complete: false })
  assert.equal(brokenDiagnostics.snapshot().some((entry) => entry.code === 'provider.scan-failed' && (entry.detail ?? '').includes('known-paths')), true)
  assert.equal(await brokenProvider.get(dummyCandidate('x'), {}), undefined)
  assert.equal(brokenDiagnostics.snapshot().some((entry) => entry.code === 'provider.scan-failed' && entry.detail === 'db corrupt'), true)
})

test('provider: content-revision check invalidates the control once on A changes; B state writes do not', async () => {
  const f = await makeProviderFixture()
  try {
    let invalidations = 0
    const control: SkillProviderControlPort = {
      invalidate() {
        invalidations += 1
      },
    }
    f.provider.attachControl(control)
    await seedSkill(f, 'alpha', 'Alpha')
    const first = await f.provider.list({})
    assert.deepEqual(candidateNames(first), ['alpha'])
    assert.equal(invalidations, 0)

    // A content tx → next provider call invalidates the platform catalog once.
    await seedSkill(f, 'beta', 'Beta')
    const second = await f.provider.list({})
    assert.deepEqual(candidateNames(second), ['alpha', 'beta'])
    assert.equal(invalidations, 1)
    await f.provider.list({})
    assert.equal(invalidations, 1)

    // B state tx (meta/usage/artifact) advances revision but not contentRevision → no invalidation.
    await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, meta: [{ key: 'test.counter', value: '1' }] })
    await f.provider.list({})
    assert.equal(invalidations, 1)
    await f.provider.get(dummyCandidate('alpha'), {})
    assert.equal(invalidations, 1)

    await seedSkill(f, 'gamma', 'Gamma')
    await f.provider.get(dummyCandidate('alpha'), {})
    assert.equal(invalidations, 2)
    f.provider.attachControl(null)
    await seedSkill(f, 'delta', 'Delta')
    await f.provider.list({})
    assert.equal(invalidations, 2)
  } finally {
    await f.close()
  }
})

/* ---------------- RevisionWatcher ---------------- */

interface FakeScheduler {
  readonly intervals: number[]
  readonly cleared: unknown[]
  readonly setInterval: (callback: () => void, ms: number) => unknown
  readonly clearInterval: (handle: unknown) => void
  fire(): void
}

function fakeScheduler(): FakeScheduler {
  let last: (() => void) | null = null
  let next = 1
  const intervals: number[] = []
  const cleared: unknown[] = []
  return {
    intervals,
    cleared,
    setInterval(callback, ms) {
      intervals.push(ms)
      last = callback
      return { id: next++ }
    },
    clearInterval(handle) {
      cleared.push(handle)
    },
    fire() {
      last?.()
    },
  }
}

async function waitFor(check: () => boolean, timeoutMs = 3000): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timed out')
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
}

test('watcher: subscribe invalidates A immediately and ignores B; polling catches missed changes; dispose clears timer + subscription', async () => {
  const f = await makeProviderFixture()
  try {
    let now = 1000
    let invalidations = 0
    let unscheduled = 0
    const scheduler = fakeScheduler()
    const watcher = new RevisionWatcher(
      {
        contentRevision: () => f.home.contentRevision(),
        invalidate: () => {
          invalidations += 1
        },
        subscribe: (listener) => {
          const off = f.home.subscribe((event) => listener(event as RevisionWatcherEvent))
          return () => {
            unscheduled += 1
            off()
          }
        },
        diagnostics: f.diagnostics,
        now: () => now,
        setInterval: scheduler.setInterval,
        clearInterval: scheduler.clearInterval,
      },
      { intervalMs: 500 },
    )
    assert.equal(watcher.intervalMs, 500)
    watcher.start()
    assert.deepEqual(scheduler.intervals, [500])
    // Baseline tick: first observation never invalidates.
    watcher.tick()
    assert.equal(invalidations, 0)

    // A tx: in-process subscription invalidates immediately; the following tick does not double-invalidate.
    await seedSkill(f, 'alpha', 'Alpha')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(invalidations, 1)
    now += 500
    watcher.tick()
    assert.equal(invalidations, 1)
    assert.equal(watcher.status().lastRev, f.home.contentRevision())

    // B state tx only: no invalidation via subscribe or poll.
    await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, meta: [{ key: 'test.counter', value: '1' }] })
    await new Promise((resolve) => setTimeout(resolve, 0))
    now += 500
    watcher.tick()
    assert.equal(invalidations, 1)

    // Poll path: a change the subscription did not deliver is caught by tick.
    await seedSkill(f, 'beta', 'Beta')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(invalidations, 2)
    // No unsubscribe/listener delivery for the next assert: dispose clears the timer and subscription.
    const handleCount = scheduler.cleared.length
    watcher.dispose()
    assert.equal(scheduler.cleared.length, handleCount + 1)
    assert.equal(unscheduled, 1)
    assert.equal(watcher.status().disposed, true)
    watcher.tick()
    watcher.dispose()
    watcher.start()
    assert.equal(watcher.status().running, false)
    assert.equal(scheduler.intervals.length, 1)
    assert.equal(scheduler.cleared.length, handleCount + 1)
    assert.equal(unscheduled, 1)
  } finally {
    await f.close()
  }
})

test('watcher: poll-only path invalidates on contentRevision change, records watcher.lastRev, ignores B; interval default/clamp', async () => {
  const f = await makeProviderFixture()
  try {
    let now = 0
    let invalidations = 0
    const scheduler = fakeScheduler()
    const watcher = new RevisionWatcher({
      contentRevision: () => f.home.contentRevision(),
      invalidate: () => {
        invalidations += 1
      },
      diagnostics: f.diagnostics,
      now: () => now,
      setInterval: scheduler.setInterval,
      clearInterval: scheduler.clearInterval,
    })
    assert.equal(watcher.intervalMs, 1000)
    watcher.start()
    assert.deepEqual(scheduler.intervals, [1000])
    watcher.tick() // baseline rev 0
    assert.equal(invalidations, 0)

    await seedSkill(f, 'alpha', 'Alpha') // A tx rev 1
    now += 1000
    watcher.tick()
    assert.equal(invalidations, 1)
    assert.equal(watcher.status().lastRev, 1)
    assert.equal(f.home.contentRevision(), 1)
    assert.equal(diagDetails(f, 'watcher.lastRev').includes('1'), true)
    now += 1000
    watcher.tick()
    assert.equal(invalidations, 1)

    await f.home.state({ kind: 'meta.set', actor: { type: 'system' }, meta: [{ key: 'test.b', value: '1' }] }) // B tx
    now += 1000
    watcher.tick()
    assert.equal(invalidations, 1)

    await seedSkill(f, 'beta', 'Beta') // A tx rev 3 (B tx rev 2)
    now += 1000
    watcher.tick()
    assert.equal(invalidations, 2)
    assert.equal(watcher.status().lastRev, f.home.contentRevision())
    assert.equal(diagDetails(f, 'watcher.lastRev').includes(String(f.home.contentRevision())), true)
    watcher.dispose()

    // Interval clamp: 250..2000, default 1000.
    const intervalsFor = (intervalMs?: number): number => {
      const s = fakeScheduler()
      const w = new RevisionWatcher({ contentRevision: () => 0, invalidate: () => {}, setInterval: s.setInterval, clearInterval: s.clearInterval, now: () => 0 }, intervalMs === undefined ? {} : { intervalMs })
      w.start()
      const seen = s.intervals[0] ?? -1
      w.dispose()
      return seen
    }
    assert.equal(intervalsFor(), 1000)
    assert.equal(intervalsFor(100), 250)
    assert.equal(intervalsFor(5000), 2000)
    assert.equal(intervalsFor(300), 300)

    // Invalidating callback failures are contained and diagnosed; ticks keep working.
    let thrownCalls = 0
    const failingInvalidate = new RevisionWatcher({
      contentRevision: () => f.home.contentRevision(),
      invalidate: () => {
        thrownCalls += 1
        throw new Error('invalidate boom')
      },
      diagnostics: f.diagnostics,
      now: () => now,
      setInterval: scheduler.setInterval,
      clearInterval: scheduler.clearInterval,
    })
    failingInvalidate.start()
    failingInvalidate.tick() // baseline
    await seedSkill(f, 'gamma', 'Gamma')
    now += 1000
    failingInvalidate.tick()
    assert.equal(thrownCalls, 1)
    assert.equal(diagDetails(f, 'watcher.error').some((detail) => detail.includes('invalidate-failed:invalidate boom')), true)
    failingInvalidate.dispose()
  } finally {
    await f.close()
  }
})

test('watcher: default timer path (real unref-ed setInterval) polls contentRevision and dispose stops it', async () => {
  let rev = 0
  let invalidations = 0
  const watcher = new RevisionWatcher(
    {
      contentRevision: () => rev,
      invalidate: () => {
        invalidations += 1
      },
    },
    { intervalMs: 250 },
  )
  assert.equal(watcher.intervalMs, 250)
  watcher.start()
  // First timer tick is the baseline; no invalidation.
  await waitFor(() => watcher.status().lastRev === 0)
  assert.equal(invalidations, 0)
  rev = 3
  await waitFor(() => invalidations === 1)
  assert.equal(watcher.status().lastRev, 3)
  watcher.dispose()
  rev = 9
  await new Promise((resolve) => setTimeout(resolve, 350))
  assert.equal(invalidations, 1)
  assert.equal(watcher.status().running, false)
  assert.equal(watcher.status().disposed, true)
})

test('watcher: failure isolation — warn-once per streak, backoff, pause after N failures, resume clears state', () => {
  let now = 0
  let failing = true
  let rev = 2
  let invalidations = 0
  const diagnostics = new InMemoryDiagnostics({ now: () => now })
  const scheduler = fakeScheduler()
  const watcher = new RevisionWatcher(
    {
      contentRevision: () => {
        if (failing) throw Object.assign(new Error('home closed'), { code: 'HOME_CLOSED' })
        return rev
      },
      invalidate: () => {
        invalidations += 1
      },
      diagnostics,
      now: () => now,
      setInterval: scheduler.setInterval,
      clearInterval: scheduler.clearInterval,
    },
    { intervalMs: 250, maxConsecutiveFailures: 3 },
  )
  const errors = (): number => diagnostics.snapshot().filter((entry) => entry.code === 'watcher.error').reduce((sum, entry) => sum + entry.count, 0)
  watcher.start()
  assert.deepEqual(scheduler.intervals, [250])

  // Failure 1 at t=0 → warn once; backoff = 250*2^0 = 250.
  watcher.tick()
  assert.equal(watcher.status().consecutiveFailures, 1)
  assert.equal(watcher.status().totalFailures, 1)
  assert.equal(errors(), 1)
  assert.equal(watcher.status().lastError, 'HOME_CLOSED')
  // Inside backoff: skipped, no new failure/warning.
  now = 100
  watcher.tick()
  assert.equal(watcher.status().totalFailures, 1)
  assert.equal(errors(), 1)
  // Failure 2 at t=250 → backoff = 250*2 = 500.
  now = 250
  watcher.tick()
  assert.equal(watcher.status().consecutiveFailures, 2)
  assert.equal(watcher.status().totalFailures, 2)
  assert.equal(errors(), 1)
  now = 500 // inside the 500ms backoff window (next at 750)
  watcher.tick()
  assert.equal(watcher.status().totalFailures, 2)
  // Failure 3 at t=750 → pause + diagnostic + timer cleared.
  now = 750
  watcher.tick()
  assert.equal(watcher.status().consecutiveFailures, 3)
  assert.equal(watcher.status().totalFailures, 3)
  assert.equal(watcher.status().paused, true)
  assert.equal(watcher.status().running, false)
  assert.equal(scheduler.cleared.length, 1)
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'watcher.paused' && entry.detail === 'consecutiveFailures=3'), true)
  assert.equal(errors(), 1)
  // Paused: ticks are no-ops until resume.
  now = 10_000
  watcher.tick()
  assert.equal(watcher.status().totalFailures, 3)
  assert.equal(watcher.status().lastTickAt, 750)

  // Resume: failure streak reset, timer re-armed; first success is only the baseline.
  failing = false
  watcher.resume()
  assert.equal(watcher.status().paused, false)
  assert.equal(watcher.status().running, true)
  assert.equal(watcher.status().consecutiveFailures, 0)
  assert.equal(watcher.status().lastError, null)
  assert.equal(scheduler.intervals.length, 2)
  watcher.tick()
  assert.equal(invalidations, 0)
  assert.equal(watcher.status().lastRev, 2)
  now = 10_250
  rev = 5
  watcher.tick()
  assert.equal(invalidations, 1)
  assert.equal(watcher.status().lastRev, 5)
  assert.equal(diagnostics.snapshot().some((entry) => entry.code === 'watcher.lastRev' && entry.detail === '5'), true)

  // A new failure streak warns once again (not per tick).
  failing = true
  now = 10_500
  watcher.tick()
  assert.equal(watcher.status().consecutiveFailures, 1)
  assert.equal(errors(), 2)
  now = 10_600
  watcher.tick() // inside backoff
  assert.equal(errors(), 2)

  watcher.dispose()
  assert.equal(watcher.status().disposed, true)
  assert.equal(scheduler.cleared.length >= 2, true)
  watcher.resume()
  watcher.tick()
  assert.equal(watcher.status().running, false)
})
