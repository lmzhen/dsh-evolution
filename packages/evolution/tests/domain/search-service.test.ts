/**
 * SkillSearchService tests (28 §6.3; task G1b): publish filter + invocation
 * overrides, tokenizer/ranking/AND→OR fallback/fuzzy, limits and degraded
 * hints, cache/digest rebuilds (content-only changes), failed rebuild
 * retention + stale, bounded LRU cache, domain map/policy filtering, and the
 * pure domain-map/policy helpers. Real HomeKernel over a temp home; no lab paths.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { makeFixture, seedWrite, type Fixture } from './write-fixture.ts'
import {
  SKILL_SEARCH_MAX_LIMIT,
  SkillSearchCache,
  SkillSearchIndex,
  SkillSearchService,
  searchTerms,
  type SkillSearchResult,
} from '../../src/domain/skills/search-service.ts'
import { skillKeyForName } from '../../src/domain/skills/provider-rows.ts'
import {
  mergeDomainPolicy,
  parseDomainMapSnapshot,
} from '../../src/domain/skills/domain-map.ts'

const CWD = 'C:/search-test/view-a'
const CWD_B = 'C:/search-test/view-b'
const VIEW = { cwd: CWD, scopeKey: 'agent-1' }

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

async function seedSkill(f: Fixture, name: string, description: string, options: MdOptions = {}): Promise<void> {
  await seedWrite(f, `skills/${name}/SKILL.md`, md(name, description, options))
}

/** Seed a non-UTF-8 SKILL.md (content.text stays null → unreadable row). */
async function seedBytes(f: Fixture, path: string, bytes: Uint8Array): Promise<void> {
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed bytes',
    rationale: 'seed bytes',
    baseRevision: f.home.revision(),
    inputs: [],
    ops: [{
      op: 'write',
      path,
      pathKind: 'skill',
      content: { kind: 'other', hash: sha256Hex(bytes), bytesBase64: Buffer.from(bytes).toString('base64') },
      expectedBefore: null,
    }],
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await f.home.apply(plan)
}

interface MapEdgeInput {
  skill?: string
  skillKey?: string
  domainId: string
  status?: 'active' | 'stale' | 'pending'
}

interface MapOptions {
  id?: string
  domains?: string[]
  mapVersion?: string
  meta?: boolean
  /** Write `meta('domain.map.current')` as JSON `{artifactId, mapVersion}` instead of a plain id. */
  metaJson?: boolean
}

async function putMap(f: Fixture, edges: MapEdgeInput[], options: MapOptions = {}): Promise<void> {
  const id = options.id ?? 'domain-map-1'
  const domainIds = options.domains ?? [...new Set(edges.map((edge) => edge.domainId))]
  const doc = {
    schemaVersion: 1,
    mapVersion: options.mapVersion ?? '1',
    updatedAt: 1_700_000_000_000,
    domains: domainIds.map((domainId) => ({ id: domainId, name: domainId })),
    edges: edges.map((edge) => ({
      skillKey: edge.skillKey ?? skillKeyForName(edge.skill ?? ''),
      domainId: edge.domainId,
      status: edge.status ?? 'active',
      role: 'primary',
    })),
  }
  await f.home.state({
    kind: 'artifact.put',
    actor: { type: 'system' },
    artifacts: [{ id, kind: 'domain.map', content: { text: JSON.stringify(doc) } }],
    ...(options.meta === false ? {} : { meta: [{ key: 'domain.map.current', value: options.metaJson === true ? JSON.stringify({ artifactId: id, mapVersion: options.mapVersion ?? '1' }) : id }] }),
  })
}

function names(result: SkillSearchResult): string[] {
  return result.results.map((result) => result.name)
}

function sortedNames(result: SkillSearchResult): string[] {
  return names(result).sort()
}

function diagnosticDetails(f: Fixture, code: string): string[] {
  return f.diagnostics.snapshot().filter((entry) => entry.code === code).map((entry) => entry.detail ?? '')
}

function countingCache(): { cache: SkillSearchCache; builds: () => number } {
  let builds = 0
  const cache = new SkillSearchCache({
    createIndex: (viewKey, rows) => {
      builds += 1
      return SkillSearchIndex.fromRows(viewKey, rows)
    },
  })
  return { cache, builds: () => builds }
}

/* ---------------- tokenizer / ranking / fallback ---------------- */

test('search: tokenizer, name>whenToUse>description boost, matchedBy and old result shape', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'nothing here')
    await seedSkill(f, 'beta-tool', 'nothing here', { whenToUse: 'alpha guidance' })
    await seedSkill(f, 'gamma-tool', 'alpha description')
    const service = new SkillSearchService(f.host)
    const result = await service.search({ query: 'alpha' }, VIEW)
    assert.deepEqual(names(result), ['alpha-tool', 'beta-tool', 'gamma-tool'])
    assert.deepEqual(result.results.map((hit) => hit.matchedBy), ['name', 'whenToUse', 'description'])
    assert.equal(result.results[1]?.whenToUse, 'alpha guidance')
    assert.equal('whenToUse' in (result.results[0] ?? {}), false)
    assert.equal('whenToUse' in (result.results[2] ?? {}), false)
    assert.equal(result.truncated, false)
    assert.equal('fallback' in result, false)
    assert.equal('stale' in result, false)
    assert.equal('degraded' in result, false)
    assert.equal('hint' in result, false)
  } finally {
    await f.close()
  }
})

test('search: CJK bigram, prefix, fuzzy (non-CJK >=4), AND->OR fallback', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'cjk-skill', '技能部署流程说明', { whenToUse: '技能部署' })
    await seedSkill(f, 'security-audit', 'audit')
    await seedSkill(f, 'deployment', 'deploy the thing')
    await seedSkill(f, 'alpha-only', 'one')
    await seedSkill(f, 'delta-only', 'gamma mention')
    const service = new SkillSearchService(f.host)

    assert.deepEqual(searchTerms('技能部署'), ['技能', '能部', '部署', '署'])
    assert.deepEqual(searchTerms('Alpha-Tool beta'), ['Alpha', 'Tool', 'beta'])
    assert.deepEqual(searchTerms('！！！'), [])

    const cjk = await service.search({ query: '部署' }, VIEW)
    assert.deepEqual(names(cjk), ['cjk-skill'])
    assert.equal(cjk.results[0]?.matchedBy, 'whenToUse')
    assert.deepEqual(names(await service.search({ query: '技能部署' }, VIEW)), ['cjk-skill'])

    const prefix = await service.search({ query: 'deplo' }, VIEW)
    assert.deepEqual(names(prefix), ['deployment'])
    assert.equal(prefix.results[0]?.matchedBy, 'name')

    // 'securty' is edit-distance 1 from 'security' (7 chars >= 4, non-CJK → fuzzy 0.2).
    const fuzzy = await service.search({ query: 'securty' }, VIEW)
    assert.deepEqual(names(fuzzy), ['security-audit'])
    assert.equal(fuzzy.results[0]?.matchedBy, 'name')

    // AND finds nothing for both terms together; OR fallback returns both single-term hits.
    const fallback = await service.search({ query: 'alpha gamma' }, VIEW)
    assert.deepEqual(names(fallback), ['alpha-only', 'delta-only'])
    assert.equal(fallback.fallback, true)
    assert.deepEqual(fallback.results.map((hit) => hit.matchedBy), ['name', 'description'])

    // One existing + one missing term still relaxes to OR (old behavior).
    const partial = await service.search({ query: 'alpha zzzz' }, VIEW)
    assert.deepEqual(names(partial), ['alpha-only'])
    assert.equal(partial.fallback, true)

    // A single-term miss never falls back.
    const miss = await service.search({ query: 'zzzz' }, VIEW)
    assert.deepEqual(miss, { results: [], truncated: false })
  } finally {
    await f.close()
  }
})

test('search: limits default 3, clamp 1..20, truncation counts filtered hits', async () => {
  const f = await makeFixture()
  try {
    for (const suffix of ['a', 'b', 'c', 'd', 'e']) await seedSkill(f, `common-${suffix}`, 'common thing')
    const service = new SkillSearchService(f.host)
    const byDefault = await service.search({ query: 'common' }, VIEW)
    assert.equal(byDefault.results.length, 3)
    assert.equal(byDefault.truncated, true)
    const two = await service.search({ query: 'common', limit: 2 }, VIEW)
    assert.deepEqual(sortedNames(two), ['common-a', 'common-b'])
    assert.equal(two.truncated, true)
    const ten = await service.search({ query: 'common', limit: 10 }, VIEW)
    assert.equal(ten.results.length, 5)
    assert.equal(ten.truncated, false)
    const clamped = await service.search({ query: 'common', limit: 100 }, VIEW)
    assert.equal(clamped.results.length, 5)
    assert.equal(SKILL_SEARCH_MAX_LIMIT, 20)
    const zero = await service.search({ query: 'common', limit: 0 }, VIEW)
    assert.equal(zero.results.length, 1)
    assert.equal(zero.truncated, true)
    const negative = await service.search({ query: 'common', limit: -5 }, VIEW)
    assert.equal(negative.results.length, 1)
    const nan = await service.search({ query: 'common', limit: Number.NaN }, VIEW)
    assert.equal(nan.results.length, 3)
    // Explicit allow list is applied before limit/truncation.
    const allowed = await service.search(
      { query: 'common' },
      { ...VIEW, allowedSkillKeys: [skillKeyForName('common-d'), skillKeyForName('common-e')] },
    )
    assert.deepEqual(sortedNames(allowed), ['common-d', 'common-e'])
    assert.equal(allowed.truncated, false)
  } finally {
    await f.close()
  }
})

test('search: empty query/terms → empty; query >512 chars → degraded hint; missing cwd → degraded hint', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'alpha description')
    const service = new SkillSearchService(f.host)
    assert.deepEqual(await service.search({ query: '' }, VIEW), { results: [], truncated: false })
    assert.deepEqual(await service.search({ query: '   ' }, VIEW), { results: [], truncated: false })
    assert.deepEqual(await service.search({ query: '!!!' }, VIEW), { results: [], truncated: false })

    const tooLong = await service.search({ query: 'a'.repeat(513) }, VIEW)
    assert.deepEqual(tooLong.results, [])
    assert.equal(tooLong.truncated, false)
    assert.equal(tooLong.degraded, true)
    assert.match(tooLong.hint ?? '', /512/)
    // Exactly 512 chars is still searched (no degraded flag).
    const atLimit = await service.search({ query: 'a'.repeat(512) }, VIEW)
    assert.equal(atLimit.degraded, undefined)
    assert.deepEqual(atLimit, { results: [], truncated: false })

    const noOptions = await service.search({ query: 'alpha' })
    assert.deepEqual(noOptions, {
      results: [],
      truncated: false,
      degraded: true,
      hint: 'Skill search is unavailable without a session working directory.',
    })
    assert.deepEqual(await service.search({ query: 'alpha' }, { cwd: '' }), noOptions)
    assert.deepEqual(await service.search({ query: 'alpha' }, { cwd: '   ' }), noOptions)
  } finally {
    await f.close()
  }
})

/* ---------------- publish filter / invocation / include-exclude ---------------- */

test('search: invocation overrides, row defaults, publish filter (0-byte/empty desc/empty body)', async () => {
  const f = await makeFixture({ config: { 'skills.modelInvocable': false, 'skills.userInvocable': false } })
  try {
    await seedSkill(f, 'default-off', 'needle default')
    await seedSkill(f, 'fm-on', 'needle fmon', { extra: { 'disable-model-invocation': '"false"' } })
    await seedSkill(f, 'fm-off', 'needle fmoff', { extra: { 'disable-model-invocation': '"true"' } })
    await seedSkill(f, 'user-off', 'needle useroff', { extra: { 'user-invocable': '"false"' } })
    await seedSkill(f, 'legacy-on', 'needle legacy', { extra: { modelInvocable: '"true"' } })
    await seedWrite(f, 'skills/zero-byte/SKILL.md', '')
    await seedSkill(f, 'empty-desc', '')
    await seedWrite(f, 'skills/no-body/SKILL.md', '---\nname: no-body\ndescription: "has description"\n---\n\n')
    await seedBytes(f, 'skills/bin-skill/SKILL.md', new Uint8Array([0xff, 0xfe, 0xfd]))
    const service = new SkillSearchService(f.host)

    // Row default modelInvocable=false: frontmatter `disable-model-invocation: false` / legacy camel `modelInvocable: true` override it.
    const off = await service.search({ query: 'needle', limit: 10 }, VIEW)
    assert.deepEqual(sortedNames(off), ['fm-on', 'legacy-on'])
    assert.deepEqual(sortedNames(await service.search({ query: 'needle', limit: 10 }, VIEW)), ['fm-on', 'legacy-on'])
    // Unreadable SKILL.md rows are skipped and reported (never folded into a clean catalog).
    assert.equal(diagnosticDetails(f, 'search.unreadable').some((detail) => detail.includes('bin-skill')), true)

    // Warn-once: legacy camel key + unpublishable entries are reported once across reads.
    const legacyWarnings = diagnosticDetails(f, 'provider.frontmatter').filter((detail) => detail.includes('legacy-on'))
    assert.equal(legacyWarnings.length, 1)
    assert.match(legacyWarnings[0] ?? '', /modelInvocable/)
    const unpublishable = diagnosticDetails(f, 'provider.unpublishable')
    assert.equal(unpublishable.filter((detail) => detail.includes('zero-byte')).length, 1)
    assert.equal(unpublishable.filter((detail) => detail.includes('empty-desc')).length, 1)
    assert.equal(unpublishable.filter((detail) => detail.includes('no-body')).length, 1)
    assert.match(unpublishable.find((detail) => detail.includes('no-body')) ?? '', /no readable body/)

    // Row default true: `disable-model-invocation: true` excludes; `user-invocable: false` does not affect model search.
    f.config['skills.modelInvocable'] = true
    f.config['skills.userInvocable'] = true
    const on = await service.search({ query: 'needle', limit: 10 }, VIEW)
    assert.deepEqual(sortedNames(on), ['default-off', 'fm-on', 'legacy-on', 'user-off'])
  } finally {
    await f.close()
  }
})

test('search: include/exclude config (empty include = all, exclude wins) rebuilds the view digest', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'needle alpha')
    await seedSkill(f, 'beta-tool', 'needle beta')
    await seedSkill(f, 'gamma-tool', 'needle gamma')
    const { cache } = countingCache()
    const service = new SkillSearchService(f.host, { cache })
    assert.deepEqual(sortedNames(await service.search({ query: 'needle' }, VIEW)), ['alpha-tool', 'beta-tool', 'gamma-tool'])
    f.config['skills.includeSkillNames'] = ['alpha-tool', 'beta-tool']
    assert.deepEqual(sortedNames(await service.search({ query: 'needle' }, VIEW)), ['alpha-tool', 'beta-tool'])
    f.config['skills.excludeSkillNames'] = ['beta-tool']
    assert.deepEqual(sortedNames(await service.search({ query: 'needle' }, VIEW)), ['alpha-tool'])
    f.config['skills.includeSkillNames'] = []
    assert.deepEqual(sortedNames(await service.search({ query: 'needle' }, VIEW)), ['alpha-tool', 'gamma-tool'])
    f.config['skills.excludeSkillNames'] = []
    assert.deepEqual(sortedNames(await service.search({ query: 'needle' }, VIEW)), ['alpha-tool', 'beta-tool', 'gamma-tool'])
  } finally {
    await f.close()
  }
})

/* ---------------- cache / digest / stale ---------------- */

test('search: cache hit reuses index; content-only change (same names) changes digest and rebuilds; clear drops', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'stable-name', 'oldtoken unique')
    const { cache, builds } = countingCache()
    const service = new SkillSearchService(f.host, { cache })
    assert.deepEqual(names(await service.search({ query: 'oldtoken' }, VIEW)), ['stable-name'])
    assert.equal(builds(), 1)
    assert.equal(cache.size, 1)
    // Different query text, same view/digests: same index reused.
    assert.deepEqual(names(await service.search({ query: 'unique' }, VIEW)), ['stable-name'])
    assert.equal(builds(), 1)

    // Same skill name, new content: viewCatalogDigest changes → rebuild.
    await seedSkill(f, 'stable-name', 'newtoken unique')
    assert.deepEqual(names(await service.search({ query: 'newtoken' }, VIEW)), ['stable-name'])
    assert.equal(builds(), 2)
    assert.equal(cache.size, 2)
    assert.deepEqual(await service.search({ query: 'oldtoken' }, VIEW), { results: [], truncated: false })
    assert.equal(builds(), 2)

    cache.clear()
    assert.equal(cache.size, 0)
    assert.deepEqual(names(await service.search({ query: 'newtoken' }, VIEW)), ['stable-name'])
    assert.equal(builds(), 3)
  } finally {
    await f.close()
  }
})

test('search: failed rebuild keeps the previous index and reports stale; no previous index → degraded hint', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'stabletoken')
    let builds = 0
    let failNext = false
    const cache = new SkillSearchCache({
      createIndex: (viewKey, rows) => {
        builds += 1
        if (failNext) throw new Error('index build failed')
        return SkillSearchIndex.fromRows(viewKey, rows)
      },
    })
    const service = new SkillSearchService(f.host, { cache })
    assert.deepEqual(names(await service.search({ query: 'stabletoken' }, VIEW)), ['alpha-tool'])
    assert.equal(builds, 1)

    failNext = true
    await seedSkill(f, 'beta-tool', 'newtoken')
    // New digest → rebuild fails → old alpha index is retained and marked stale.
    const failed = await service.search({ query: 'newtoken' }, VIEW)
    assert.deepEqual(failed, { results: [], truncated: false, stale: true })
    assert.equal(builds, 2)
    const old = await service.search({ query: 'stabletoken' }, VIEW)
    assert.deepEqual(names(old), ['alpha-tool'])
    assert.equal(old.stale, true)
    // The failed digest is never cached, so the next query retries the build and keeps serving stale.
    assert.equal(builds, 3)

    // A later successful rebuild replaces the view index (new digest) and clears stale.
    failNext = false
    const rebuilt = await service.search({ query: 'newtoken' }, VIEW)
    assert.deepEqual(names(rebuilt), ['beta-tool'])
    assert.equal('stale' in rebuilt, false)
    assert.equal(builds, 4)

    // First-ever build failure with no previous index: degraded hint, never a silent empty.
    const failing = new SkillSearchCache({ createIndex: () => { throw new Error('boom') } })
    const unavailable = new SkillSearchService(f.host, { cache: failing })
    const degraded = await unavailable.search({ query: 'newtoken' }, VIEW)
    assert.deepEqual(degraded.results, [])
    assert.equal(degraded.truncated, false)
    assert.equal(degraded.degraded, true)
    assert.match(degraded.hint ?? '', /unavailable/)
  } finally {
    await f.close()
  }
})

test('search: cache bounded at 32 entries (default) and LRU-evicts the oldest touched view', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'needle')
    const { cache, builds } = countingCache()
    const service = new SkillSearchService(f.host, { cache })
    for (let i = 0; i < 33; i += 1) {
      await service.search({ query: 'needle' }, { cwd: `C:/search-test/view-${i}` })
    }
    assert.equal(cache.size, 32)
    assert.equal(builds(), 33)
    // view-0 was evicted as the oldest entry; view-32 is still cached.
    await service.search({ query: 'needle' }, { cwd: 'C:/search-test/view-32' })
    assert.equal(builds(), 33)
    await service.search({ query: 'needle' }, { cwd: 'C:/search-test/view-0' })
    assert.equal(builds(), 34)
    assert.equal(cache.size, 32)

    // LRU touch: with room for 2, a hit refreshes recency and saves the other entry.
    let lruBuilds = 0
    const lru = new SkillSearchCache({
      maxEntries: 2,
      createIndex: (viewKey, rows) => {
        lruBuilds += 1
        return SkillSearchIndex.fromRows(viewKey, rows)
      },
    })
    const lruService = new SkillSearchService(f.host, { cache: lru })
    const view = (name: string): { cwd: string } => ({ cwd: `C:/search-test/lru-${name}` })
    await lruService.search({ query: 'needle' }, view('a')) // build a
    await lruService.search({ query: 'needle' }, view('b')) // build b
    await lruService.search({ query: 'needle' }, view('a')) // hit a (now newest)
    await lruService.search({ query: 'needle' }, view('c')) // build c, evict b
    assert.equal(lruBuilds, 3)
    await lruService.search({ query: 'needle' }, view('a')) // still cached
    assert.equal(lruBuilds, 3)
    await lruService.search({ query: 'needle' }, view('b')) // evicted → rebuild
    assert.equal(lruBuilds, 4)
    assert.equal(lru.size, 2)
  } finally {
    await f.close()
  }
})

/* ---------------- domain filtering ---------------- */

test('search: mode on blocks active edges of disabled domains; stale/pending/unclassified stay; pin never blocks', async () => {
  const f = await makeFixture({ config: { 'skill-search.mode': 'on', 'skill-search.disableDomains': ['d1'] } })
  try {
    for (const suffix of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
      await seedSkill(f, `common-${suffix}`, 'common keyword')
    }
    await putMap(f, [
      { skill: 'common-alpha', domainId: 'd1', status: 'active' },
      { skill: 'common-beta', domainId: 'd2', status: 'active' },
      { skill: 'common-gamma', domainId: 'd1', status: 'stale' },
      { skill: 'common-delta', domainId: 'd1', status: 'pending' },
    ], { domains: ['d1', 'd2'], metaJson: true })
    const service = new SkillSearchService(f.host)
    const filtered = await service.search({ query: 'common', limit: 10 }, VIEW)
    assert.deepEqual(sortedNames(filtered), ['common-beta', 'common-delta', 'common-epsilon', 'common-gamma'])
    assert.equal(filtered.truncated, false)
    const limited = await service.search({ query: 'common' }, VIEW)
    assert.equal(limited.results.length, 3)
    assert.equal(limited.truncated, true)
    assert.equal(limited.results.some((hit) => hit.name === 'common-alpha'), false)

    // Disable wins over pin: d2 disabled + pinned → common-beta blocked.
    f.config['skill-search.disableDomains'] = ['d1', 'd2']
    f.config['skill-search.pinDomains'] = ['d2']
    assert.deepEqual(sortedNames(await service.search({ query: 'common', limit: 10 }, VIEW)), ['common-delta', 'common-epsilon', 'common-gamma'])

    // Pin alone never blocks (pin gives priority only); disabling d1 still blocks alpha.
    f.config['skill-search.disableDomains'] = ['d1']
    f.config['skill-search.pinDomains'] = ['d1']
    assert.deepEqual(sortedNames(await service.search({ query: 'common', limit: 10 }, VIEW)), ['common-beta', 'common-delta', 'common-epsilon', 'common-gamma'])

    // No disabled domains: nothing is blocked even with pins configured.
    f.config['skill-search.disableDomains'] = []
    f.config['skill-search.pinDomains'] = ['d1']
    assert.equal((await service.search({ query: 'common', limit: 10 }, VIEW)).results.length, 5)

    // Workspace/scope layers merge; disable wins across layers; explicit allowedSkillKeys is never overridden.
    f.config['skill-search.disableDomains'] = ['d1']
    f.config['skill-search.pinDomains'] = []
    const patched = new SkillSearchService(f.host, {
      workspacePolicy: { disableDomains: ['d2'] },
      scopePolicy: { pinDomains: ['d2'] },
    })
    assert.deepEqual(sortedNames(await patched.search({ query: 'common', limit: 10 }, VIEW)), ['common-delta', 'common-epsilon', 'common-gamma'])
    assert.deepEqual(sortedNames(await service.search({ query: 'common', limit: 10 }, { ...VIEW, workspacePolicy: { disableDomains: ['d2'] } })), ['common-delta', 'common-epsilon', 'common-gamma'])
    const explicit = await service.search(
      { query: 'common', limit: 10 },
      { ...VIEW, allowedSkillKeys: [skillKeyForName('common-alpha'), skillKeyForName('common-beta')] },
    )
    assert.deepEqual(sortedNames(explicit), ['common-alpha', 'common-beta'])
    const explicitEmpty = await service.search({ query: 'common', limit: 10 }, { ...VIEW, allowedSkillKeys: [] })
    assert.deepEqual(explicitEmpty, { results: [], truncated: false })

    // Function policy sources receive the view; a throwing resolver is contained (no layer + diagnostic).
    const fnService = new SkillSearchService(f.host, {
      workspacePolicy: (view) => (view.scopeKey === 'agent-1' ? { disableDomains: ['d2'] } : { disableDomains: [] }),
    })
    // agent-1: d1 (global) + d2 (workspace) disabled → alpha + beta blocked; other scope: only d1 → alpha blocked.
    assert.deepEqual(sortedNames(await fnService.search({ query: 'common', limit: 10 }, VIEW)), ['common-delta', 'common-epsilon', 'common-gamma'])
    assert.deepEqual(sortedNames(await fnService.search({ query: 'common', limit: 10 }, { cwd: CWD, scopeKey: 'other' })), ['common-beta', 'common-delta', 'common-epsilon', 'common-gamma'])
    const contained = await service.search(
      { query: 'common', limit: 10 },
      { ...VIEW, workspacePolicy: () => { throw new Error('policy boom') } },
    )
    assert.deepEqual(sortedNames(contained), ['common-beta', 'common-delta', 'common-epsilon', 'common-gamma'])
    assert.equal(diagnosticDetails(f, 'search.policy-invalid').some((detail) => detail.includes('policy boom')), true)
  } finally {
    await f.close()
  }
})

test('search: mode on with missing/unreadable map degrades to modelInvocable-only; map appearing later filters without index rebuild', async () => {
  const f = await makeFixture({ config: { 'skill-search.mode': 'on', 'skill-search.disableDomains': ['d1'] } })
  try {
    await seedSkill(f, 'common-alpha', 'common keyword')
    await seedSkill(f, 'common-beta', 'common keyword')
    const { cache } = countingCache()
    const service = new SkillSearchService(f.host, { cache })

    // No map: no blocking, no degraded flag, no hint.
    const noMap = await service.search({ query: 'common', limit: 10 }, VIEW)
    assert.deepEqual(sortedNames(noMap), ['common-alpha', 'common-beta'])
    assert.equal('degraded' in noMap, false)
    assert.equal('hint' in noMap, false)
    assert.equal(cache.size, 1)

    // Map arrives with the same effective policy digest: same index entry is reused,
    // yet the per-query domain filter now blocks common-alpha.
    await putMap(f, [{ skill: 'common-alpha', domainId: 'd1', status: 'active' }], { domains: ['d1'] })
    const mapped = await service.search({ query: 'common', limit: 10 }, VIEW)
    assert.deepEqual(sortedNames(mapped), ['common-beta'])
    assert.equal(cache.size, 1)

    // Unreadable map artifact: search still works (no blocking) and records a diagnostic.
    const unreadable = await makeFixture({ config: { 'skill-search.mode': 'on', 'skill-search.disableDomains': ['d1'] } })
    try {
      await seedSkill(unreadable, 'common-alpha', 'common keyword')
      await unreadable.home.state({
        kind: 'artifact.put',
        actor: { type: 'system' },
        artifacts: [{ id: 'domain-map-bad', kind: 'domain.map', content: { text: '{not-json' } }],
        meta: [{ key: 'domain.map.current', value: 'domain-map-bad' }],
      })
      const degradedService = new SkillSearchService(unreadable.host)
      const result = await degradedService.search({ query: 'common', limit: 10 }, VIEW)
      assert.deepEqual(sortedNames(result), ['common-alpha'])
      assert.equal('degraded' in result, false)
      assert.equal(diagnosticDetails(unreadable, 'search.map-unreadable').includes('invalid-map'), true)

      // A valid artifact replacing the current pointer restores filtering.
      await putMap(unreadable, [{ skill: 'common-alpha', domainId: 'd1', status: 'active' }], { id: 'domain-map-good', domains: ['d1'] })
      assert.deepEqual(await degradedService.search({ query: 'common', limit: 10 }, VIEW), { results: [], truncated: false })
    } finally {
      await unreadable.close()
    }
  } finally {
    await f.close()
  }
})

test('search: mode off ignores map/policy; map fallback when meta current is absent; domain map/policy pure helpers', async () => {
  const f = await makeFixture({ config: { 'skill-search.mode': 'on', 'skill-search.disableDomains': ['d1'] } })
  try {
    await seedSkill(f, 'common-alpha', 'common keyword')
    // Artifact without meta('domain.map.current'): newest domain.map artifact is the fallback.
    await putMap(f, [{ skill: 'common-alpha', domainId: 'd1', status: 'active' }], { id: 'domain-map-fallback', domains: ['d1'], meta: false })
    const on = new SkillSearchService(f.host)
    assert.deepEqual(await on.search({ query: 'common' }, VIEW), { results: [], truncated: false })
    f.config['skill-search.mode'] = 'off'
    const off = new SkillSearchService(f.host)
    assert.deepEqual(sortedNames(await off.search({ query: 'common' }, VIEW)), ['common-alpha'])
  } finally {
    await f.close()
  }

  // Pure policy merge: unknown ids reported in degraded; disable wins over pin; layer order.
  const known = new Set(['d1', 'd2', 'd3', 'd4'])
  const merged = mergeDomainPolicy(
    { mode: 'on', pinDomains: ['d1', 'missing'], disableDomains: ['d2'] },
    { disableDomains: ['d3', 'unknown'], revision: 'w1' },
    { pinDomains: ['d1', 'd4'], mode: 'off', revision: 's1' },
    known,
  )
  assert.equal(merged.mode, 'off')
  assert.deepEqual([...merged.disabled].sort(), ['d2', 'd3'])
  assert.deepEqual([...merged.pinned].sort(), ['d1', 'd4'])
  assert.deepEqual(merged.degraded, ['missing', 'unknown'])
  assert.equal(merged.workspaceRevision, 'w1')
  assert.equal(merged.scopeRevision, 's1')
  const digest = merged.digest()
  assert.equal(typeof digest, 'string')
  assert.equal(merged.digest(), digest)
  const reved = mergeDomainPolicy(
    { mode: 'on', pinDomains: ['d1', 'missing'], disableDomains: ['d2'] },
    { disableDomains: ['d3', 'unknown'], revision: 'w2' },
    { pinDomains: ['d1', 'd4'], mode: 'off', revision: 's1' },
    known,
  )
  assert.notEqual(reved.digest(), digest)
  const disableWins = mergeDomainPolicy({ pinDomains: ['x'], disableDomains: ['x'] })
  assert.deepEqual([...disableWins.disabled], ['x'])
  assert.deepEqual([...disableWins.pinned], [])
  assert.equal(disableWins.mode, 'off')
  assert.deepEqual(disableWins.degraded, [])

  // Map parser: tolerant per-entry, strict on shape/schema.
  const parsed = parseDomainMapSnapshot(JSON.stringify({
    schemaVersion: 1,
    mapVersion: '7',
    updatedAt: 123,
    domains: [{ id: 'd1', name: 'One', purpose: 'p' }, { name: 'no-id' }],
    edges: [
      { skillKey: 'k1', domainId: 'd1', status: 'active', role: 'primary' },
      { skillKey: 'k2', domainId: 'd1', status: 'bogus' },
      { skillKey: '', domainId: 'd1', status: 'active' },
    ],
  }))
  assert.deepEqual(parsed, {
    mapVersion: '7',
    updatedAt: 123,
    domains: [{ id: 'd1', name: 'One', purpose: 'p' }],
    edges: [{ skillKey: 'k1', domainId: 'd1', status: 'active', role: 'primary' }],
  })
  assert.equal(parseDomainMapSnapshot('not-json'), null)
  assert.equal(parseDomainMapSnapshot(JSON.stringify({ schemaVersion: 2, domains: [], edges: [] })), null)
  assert.equal(parseDomainMapSnapshot(JSON.stringify({ schemaVersion: 1, domains: [] })), null)
  assert.deepEqual(parseDomainMapSnapshot(JSON.stringify({ domains: [], edges: [] })), { mapVersion: '0', updatedAt: null, domains: [], edges: [] })
})

/* ---------------- additional view keying ---------------- */

test('search: viewKey separates cwd and scopeKey; same view reuses the index', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'needle')
    const { cache, builds } = countingCache()
    const service = new SkillSearchService(f.host, { cache })
    await service.search({ query: 'needle' }, { cwd: CWD })
    assert.equal(builds(), 1)
    await service.search({ query: 'needle' }, { cwd: CWD, scopeKey: 'agent-1' })
    assert.equal(builds(), 2)
    await service.search({ query: 'needle' }, { cwd: CWD_B, scopeKey: 'agent-1' })
    assert.equal(builds(), 3)
    await service.search({ query: 'needle' }, { cwd: CWD, scopeKey: 'agent-1' })
    assert.equal(builds(), 3)
    assert.equal(cache.size, 3)
  } finally {
    await f.close()
  }
})

test('search: zero-skill home returns empty; DB read failure degrades with hint + diagnostic (never silent empty)', async () => {
  const f = await makeFixture()
  try {
    const service = new SkillSearchService(f.host)
    assert.deepEqual(await service.search({ query: 'alpha' }, VIEW), { results: [], truncated: false })
    await seedSkill(f, 'alpha-tool', 'alpha description')
    assert.deepEqual(names(await service.search({ query: 'alpha' }, VIEW)), ['alpha-tool'])
    await f.home.close()
    const failed = await service.search({ query: 'alpha' }, VIEW)
    assert.deepEqual(failed, {
      results: [],
      truncated: false,
      degraded: true,
      hint: 'Skill search index is unavailable. Use the full catalog or skill(name).',
    })
    assert.equal(diagnosticDetails(f, 'search.read-failed').includes('HOME_CLOSED'), true)
  } finally {
    await f.close()
  }
})
