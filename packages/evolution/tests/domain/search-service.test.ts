/**
 * SkillSearchService tests (28 §6.3; task G1b): publish filter + invocation
 * overrides, tokenizer/ranking/AND→OR fallback/fuzzy, limits, degraded hints
 * and live config changes. Real HomeKernel over a temp home; no lab paths.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { makeFixture, seedWrite, type Fixture } from './write-fixture.ts'
import {
  SKILL_SEARCH_MAX_LIMIT,
  SkillSearchService,
  searchTerms,
  type SkillSearchResult,
} from '../../src/domain/skills/search-service.ts'

import { skillKeyForName } from '../../src/domain/skills/provider-rows.ts'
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


function names(result: SkillSearchResult): string[] {
  return result.results.map((result) => result.name)
}

function sortedNames(result: SkillSearchResult): string[] {
  return names(result).sort()
}

function diagnosticDetails(f: Fixture, code: string): string[] {
  return f.diagnostics.snapshot().filter((entry) => entry.code === code).map((entry) => entry.detail ?? '')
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

test('search: include/exclude config (empty include = all, exclude wins)', async () => {
  const f = await makeFixture()
  try {
    await seedSkill(f, 'alpha-tool', 'needle alpha')
    await seedSkill(f, 'beta-tool', 'needle beta')
    await seedSkill(f, 'gamma-tool', 'needle gamma')
    const service = new SkillSearchService(f.host)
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


/* ---------------- domain filtering ---------------- */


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
