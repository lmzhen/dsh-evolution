import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { ProviderRowsReader } from '../../src/domain/skills/provider-rows.ts'
import { SkillService } from '../../src/domain/skills/skill-service.ts'
import { SkillSearchService } from '../../src/domain/skills/search-service.ts'
import { GraphService } from '../../src/domain/skills/learning-graph.ts'
import { freshVault, human } from '../vault/helpers.ts'

const skillText = (name: string, description: string, body = 'Body.'): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\n${body}\n`

test('legacy SkillService reads summaries, markers and support over VaultHomeReader', async () => {
  const { vault } = await freshVault()
  try {
    const alphaBlob = vault.putText(skillText('alpha', 'Alpha skill', 'Alpha body.'), 'skill-doc')
    const supportBlob = vault.putText('support notes', 'support')
    const bundledBlob = vault.putText(skillText('bundled', 'Bundled skill'), 'skill-doc')
    await vault.commit({
      base: 0, intent: 'migration.import', summary: 'seed skills',
      changes: [
        { op: 'put', path: 'skills/alpha/SKILL.md', blob: alphaBlob, attrs: { pinned: true } },
        { op: 'put', path: 'skills/alpha/references/note.md', blob: supportBlob },
        { op: 'put', path: 'skills/bundled/SKILL.md', blob: bundledBlob, attrs: { bundled: true } },
      ],
    }, { actor: human, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    const service = new SkillService({ home: { read: (fn: (reader: unknown) => unknown) => home.read(fn) } } as never)
    assert.deepEqual(service.list(), ['alpha', 'bundled'])
    const summaries = service.listSummaries()
    assert.equal(summaries.length, 2)
    const alpha = summaries.find((item) => item.name === 'alpha')
    assert.equal(alpha?.pinned, true)
    assert.equal(alpha?.protectedBy, 'pinned')
    assert.equal(alpha?.supportFiles, 1)
    assert.equal(alpha?.supportGroups, 1)
    assert.equal(alpha?.publishable, true)
    assert.equal(alpha?.unreadable, false)
    const bundled = summaries.find((item) => item.name === 'bundled')
    assert.equal(bundled?.protectedBy, 'bundled')
    assert.equal(bundled?.pinned, false)
    assert.equal(bundled?.supportFiles, 0)
    assert.match(service.read('alpha') ?? '', /Alpha body/)
    const doc = service.readDoc('alpha')
    assert.equal(doc?.hash, alphaBlob)
    assert.equal(doc?.doc?.frontmatter.description, 'Alpha skill')
    assert.equal(service.readSupport('alpha', 'references/note.md'), 'support notes')
    assert.deepEqual(service.listSupportFiles('alpha'), { kind: 'present', files: ['references/note.md'], dirs: 1 })
    assert.equal(service.read('missing'), null)
    const provider = new ProviderRowsReader({
      home: { read: (fn: (reader: unknown) => unknown) => home.read(fn) },
      paths: { skillsRoot: '/skills-root' } as never,
      config: { get: () => undefined } as never,
    } as never)
    const rows = provider.listRows()
    assert.deepEqual(rows.rows.map((row) => row.name), ['alpha', 'bundled'])
    assert.deepEqual(rows.unreadable, [])
    assert.equal(rows.rows.find((row) => row.name === 'alpha')?.pinned, true)
    assert.equal(rows.rows.find((row) => row.name === 'bundled')?.protected, true)
    assert.equal(provider.readSkill('alpha')?.row.name, 'alpha')
    assert.equal(provider.readSkillForEvidence('bundled')?.body.includes('# bundled'), true)
    const search = new SkillSearchService({
      home: { read: (fn: (reader: unknown) => unknown) => home.read(fn) },
      paths: { skillsRoot: '/skills-root' } as never,
      config: { get: () => undefined } as never,
    } as never)
    const found = await search.search({ query: 'Alpha' }, { cwd: '/tmp' })
    assert.deepEqual(found.results.map((hit) => [hit.name, hit.matchedBy]), [['alpha', 'name']])
    assert.equal(found.degraded, undefined)
    const graph = new GraphService({
      home: { read: (fn: (reader: unknown) => unknown) => home.read(fn) },
      paths: { skillsRoot: '/skills-root' } as never,
      config: { get: () => undefined } as never,
      diagnostics: { record: () => undefined },
      confirm: {} as never,
      now: () => 1,
    } as never).readGraph()
    assert.deepEqual(graph.graph.nodes.filter((node) => node.kind === 'skill').map((node) => node.id).sort(), ['alpha', 'bundled'])
  } finally {
    vault.close()
  }
})
