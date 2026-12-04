// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-evolution-core'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import * as Catalog from '../../src/catalog/index.ts'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { join } from 'node:path'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('evolution-skill-catalog', () => {
  it('S1-07: waits for evolutionActivationReady before building the library', () => {
    expect(Catalog.inject).toContain('evolutionActivationReady')
  })

  it('publishes evolution skills into ctx.skills and invalidates after mutations', async () => {
    const root = await tempRoot('dsh-skill-catalog-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root })

    const io = ctx.evolutionIo.provider('node')

    const before = (await ctx.skills.snapshot()).skills
    expect(before.find(candidate => candidate.name === 'demo-skill')).toBeUndefined()

    const skillDir = join(root, 'demo-skill')
    const content = '---\nname: demo-skill\ndescription: Demo skill for catalog tests.\n---\n\n# Demo\n\nDo demo work.\n'
    await io.writeText(join(skillDir, 'SKILL.md'), content)

    // The registry caches completed catalogs; only the explicit invalidation
    // event should make this new skill visible without a filesystem watcher.
    ctx.emit('evolution/skill-mutated', { action: 'create', name: 'demo-skill' })
    const after = (await ctx.skills.snapshot()).skills
    const candidate = after.find(item => item.name === 'demo-skill')
    expect(candidate).toBeDefined()
    expect(candidate?.provider).toBe('dsh-evolution')

  })

  it('V27 G5.3: the published content is the BODY, matching the upstream filesystem provider', async () => {
    const root = await tempRoot('dsh-skill-catalog-content-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root })
    const io = ctx.evolutionIo.provider('node')
    const skillDir = join(root, 'body-skill')
    const content = '---\nname: body-skill\ndescription: Body contract test.\n---\n\n# Body\n\nDo body work.\n'
    await io.writeText(join(skillDir, 'SKILL.md'), content)
    ctx.emit('evolution/skill-mutated', { action: 'create', name: 'body-skill' })
    const definition = await ctx.skills.get('body-skill')
    // The frontmatter block is the catalog's routing metadata, not model-visible
    // skill content: the upstream filesystem provider publishes
    // `parsed.body.trim()`, and this provider shadows it for the same skills.
    expect(definition?.content).toBe('# Body\n\nDo body work.')
    expect(definition?.content ?? '').not.toContain('---')
    expect(definition?.description).toBe('Body contract test.')
  })

  it('X-7: repeated get() reuses the summaries cache; refresh drops it (0.3.18)', async () => {
    const root = await tempRoot('dsh-skill-catalog-cache-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    let listCalls = 0
    ctx.evolutionIo.registerProvider({
      name: 'count',
      ...base,
      list: async (path) => {
        listCalls += 1
        return base.list(path)
      },
    })
    await ctx.plugin(Catalog, { root })
    const content = '---\nname: demo-skill\ndescription: Demo skill for cache tests.\n---\n\n# Demo\n\nDo demo work.\n'
    await base.writeText(join(root, 'demo-skill', 'SKILL.md'), content)
    ctx.emit('evolution/skill-mutated', { action: 'create', name: 'demo-skill' })

    const first = await ctx.skills.get('demo-skill')
    expect(first?.name).toBe('demo-skill')
    const scansAfterFirst = listCalls
    const second = await ctx.skills.get('demo-skill')
    expect(second?.name).toBe('demo-skill')
    // The provider's get() runs per call but must NOT re-scan the tree: the
    // only extra list() is the S3-P2-10 names-stamp probe.
    expect(listCalls).toBe(scansAfterFirst + 1)

    // Explicit refresh drops the cache; the next lookup re-scans.
    ctx.emit('evolution/skills-refresh')
    const afterRefresh = await ctx.skills.get('demo-skill')
    expect(afterRefresh?.name).toBe('demo-skill')
    expect(listCalls).toBeGreaterThan(scansAfterFirst + 1)
  })

  it('E-71: an out-of-band tree edit becomes visible via /evolution skills refresh (0.3.18)', async () => {
    const root = await tempRoot('dsh-skill-catalog-oob-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    ctx.evolutionIo.registerProvider({ name: 'node', ...base })
    await ctx.plugin(Catalog, { root })
    const make = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nBody.\n`
    await base.writeText(join(root, 'demo-skill', 'SKILL.md'), make('demo-skill', 'First skill.'))
    ctx.emit('evolution/skill-mutated', { action: 'create', name: 'demo-skill' })
    expect((await ctx.skills.get('demo-skill'))?.name).toBe('demo-skill')
    // Direct filesystem write WITHOUT any evolution event (git pull of a new
    // skill directory). Invisible until the explicit refresh signal — the
    // documented out-of-band limitation (decision C: no filesystem watcher).
    // P3 (v15): the invisibility is the UPSTREAM registry's collect cache
    // (get/list are served without consulting providers until
    // control.invalidate bumps the revision), not this provider's caches.
    await base.writeText(join(root, 'other-skill', 'SKILL.md'), make('other-skill', 'Second skill.'))
    expect(await ctx.skills.get('other-skill')).toBeUndefined()
    ctx.emit('evolution/skills-refresh')
    // After the refresh the mtime stamp rebuilds the cache AND the registry
    // re-collects: the out-of-band skill is visible without a restart.
    expect((await ctx.skills.get('other-skill'))?.name).toBe('other-skill')
  })

  it('P1-1 (v18): an upstream-invalid name or empty description is not published (and does not break snapshot)', async () => {
    const root = await tempRoot('dsh-skill-catalog-publishable-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root })
    const io = ctx.evolutionIo.provider('node')
    const make = (name: string, frontmatter: string) => `---\nname: ${name}\n${frontmatter}---\n\n# ${name}\n\nBody.\n`
    // The mirror name guard permits a trailing hyphen; upstream SKILL_NAME
    // does not. It must be filtered, not forwarded (one bad candidate aborts
    // the whole upstream collection, breaking agent/pre-step every turn).
    // Each skill is a DIRECTORY carrying SKILL.md: `SkillLibrary.list()` walks
    // `root/<name>/SKILL.md` (listNames), so a file named `root/<name>` is not
    // an entry at all and would make this test pass vacuously on an empty tree.
    await io.writeText(join(root, 'trailing-', 'SKILL.md'), make('trailing-', 'description: Valid description but invalid name.\n'))
    // A description-less SKILL.md is visible to the curator (C-14) but must
    // not reach the platform registry (upstream refuses empty descriptions).
    await io.writeText(join(root, 'no-description', 'SKILL.md'), make('no-description', ''))
    await io.writeText(join(root, 'good-skill', 'SKILL.md'), make('good-skill', 'description: A valid skill.\n'))
    ctx.emit('evolution/skills-refresh')
    const names = (await ctx.skills.snapshot()).skills.map(skill => skill.name)
    expect(names).toContain('good-skill')
    expect(names).not.toContain('trailing-')
    expect(names).not.toContain('no-description')
    // get() applies the same filter (the valid-name/empty-description case
    // actually reaches the provider; the trailing-hyphen case is rejected by
    // the upstream registry before the provider is consulted).
    expect(await ctx.skills.get('trailing-')).toBeUndefined()
    expect(await ctx.skills.get('no-description')).toBeUndefined()
  })

  it('F-14 (v18): includeSkillNames/excludeSkillNames gate publication', async () => {
    const root = await tempRoot('dsh-skill-catalog-filter-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root, includeSkillNames: ['keep-me'], excludeSkillNames: ['skip-me'] })
    const io = ctx.evolutionIo.provider('node')
    for (const name of ['keep-me', 'skip-me', 'other']) {
      await io.writeText(join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: A skill.\n---\n\n# ${name}\n`)
    }
    ctx.emit('evolution/skills-refresh')
    const names = (await ctx.skills.snapshot()).skills.map(skill => skill.name)
    // An allow-list of one: everything else is invisible, including the
    // explicitly excluded name (exclude wins over the implicit allow).
    expect(names).toContain('keep-me')
    expect(names).not.toContain('skip-me')
    expect(names).not.toContain('other')
  })

  it('OPT-10: per-skill `disable-model-invocation` / `user-invocable` frontmatter overrides the row default', async () => {
    // Before, the row-level policy was stamped onto EVERY candidate — a
    // user's `disable-model-invocation: true` in the shared tree was
    // silently re-advertised as model-invocable by the shadow (the upstream
    // provider it shadows parses this frontmatter per skill).
    const root = await tempRoot('dsh-skill-catalog-invocation-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root, modelInvocable: false })
    const io = ctx.evolutionIo.provider('node')
    await io.writeText(join(root, 'hidden-from-model', 'SKILL.md'), '---\nname: hidden-from-model\ndescription: Must not reach the model.\ndisable-model-invocation: true\n---\n\n# Hidden\n')
    await io.writeText(join(root, 'user-only', 'SKILL.md'), '---\nname: user-only\ndescription: User surfaces only.\nuser-invocable: false\n---\n\n# UserOnly\n')
    await io.writeText(join(root, 'plain-skill', 'SKILL.md'), '---\nname: plain-skill\ndescription: Row defaults apply.\n---\n\n# Plain\n')
    ctx.emit('evolution/skills-refresh')
    const skills = (await ctx.skills.snapshot()).skills
    const hidden = skills.find(skill => skill.name === 'hidden-from-model')
    const userOnly = skills.find(skill => skill.name === 'user-only')
    const plain = skills.find(skill => skill.name === 'plain-skill')
    expect(hidden?.invocation).toEqual({ modelInvocable: false, userInvocable: true })
    expect(userOnly?.invocation).toEqual({ modelInvocable: false, userInvocable: false })
    // No frontmatter → the ROW default (modelInvocable:false here) applies.
    expect(plain?.invocation).toEqual({ modelInvocable: false, userInvocable: true })
    // A malformed boolean falls back to the row default with a warn, not a
    // broken scan (upstream would throw; the shadow degrades).
    await io.writeText(join(root, 'bad-flag', 'SKILL.md'), '---\nname: bad-flag\ndescription: Bad boolean.\ndisable-model-invocation: maybe\n---\n\n# Bad\n')
    ctx.emit('evolution/skills-refresh')
    const bad = (await ctx.skills.snapshot()).skills.find(skill => skill.name === 'bad-flag')
    expect(bad?.invocation).toEqual({ modelInvocable: false, userInvocable: true })
  })

  it('P2-30/P2-9: legacy disableModelInvocation forces false; legacy modelInvocable/userInvocable honor a parseable value, else conservative false', async () => {
    // Upstream THROWS on any legacy invocation key and drops the whole file
    // from directory discovery (both invocation surfaces); this rank-390
    // shadow of the same `user-dsh` source makes its publish decision final.
    // P2-30: the old row-default fallback for `disableModelInvocation`
    // (`modelInvocable: true`) inverted the author's "disable" intent, so that
    // fallback is now conservative false — whether or not the value parses.
    // PLAN-R2 P2-9 (2026-09-16): the OTHER legacy keys had the same inversion
    // pinned here as expected behavior (`modelInvocable: false` publishing as
    // the row default, "never disable") — a `modelInvocable: false` author's
    // opt-out was erased. A parseable legacy `modelInvocable`/`userInvocable`
    // value is now honored verbatim; an unparseable one falls back
    // conservatively to false (upstream's drop direction). The published
    // surface carries userInvocable too, so the legacy user key is symmetric.
    const root = await tempRoot('dsh-skill-catalog-legacy-inv-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // Row default stays `true` (the config default) so the fallback direction
    // is actually observable.
    await ctx.plugin(Catalog, { root })
    const io = ctx.evolutionIo.provider('node')
    await io.writeText(join(root, 'legacy-disable', 'SKILL.md'), '---\nname: legacy-disable\ndescription: Legacy disable key.\ndisableModelInvocation: true\n---\n\n# L1\n')
    await io.writeText(join(root, 'legacy-typo', 'SKILL.md'), '---\nname: legacy-typo\ndescription: Unparseable legacy value.\ndisableModelInvocation: ture\n---\n\n# L2\n')
    await io.writeText(join(root, 'canonical-off', 'SKILL.md'), '---\nname: canonical-off\ndescription: Canonical key, published to the model.\ndisable-model-invocation: false\n---\n\n# C1\n')
    ctx.emit('evolution/skills-refresh')
    const skills = (await ctx.skills.snapshot()).skills
    expect(skills.find(skill => skill.name === 'legacy-disable')?.invocation.modelInvocable).toBe(false)
    expect(skills.find(skill => skill.name === 'legacy-typo')?.invocation.modelInvocable).toBe(false)
    // The canonical key is unaffected (no regression).
    expect(skills.find(skill => skill.name === 'canonical-off')?.invocation.modelInvocable).toBe(true)
    // P2-9: a legacy `modelInvocable` key is honored verbatim when the value
    // parses (reverses the old "warn + row default, never disable" pin).
    await io.writeText(join(root, 'legacy-rowkey', 'SKILL.md'), '---\nname: legacy-rowkey\ndescription: Non-disable legacy key.\nmodelInvocable: false\n---\n\n# L3\n')
    await io.writeText(join(root, 'legacy-rowkey-true', 'SKILL.md'), '---\nname: legacy-rowkey-true\ndescription: Legacy key opting back in.\nmodelInvocable: true\n---\n\n# L4\n')
    await io.writeText(join(root, 'legacy-rowkey-typo', 'SKILL.md'), '---\nname: legacy-rowkey-typo\ndescription: Unparseable legacy value.\nmodelInvocable: ture\n---\n\n# L5\n')
    // The published surface has a userInvocable field, so the legacy user key
    // gets the same treatment (parsed value honored, bad value conservative).
    await io.writeText(join(root, 'legacy-user-key', 'SKILL.md'), '---\nname: legacy-user-key\ndescription: Legacy user key.\nuserInvocable: false\n---\n\n# L6\n')
    await io.writeText(join(root, 'legacy-user-typo', 'SKILL.md'), '---\nname: legacy-user-typo\ndescription: Unparseable legacy user value.\nuserInvocable: oops\n---\n\n# L7\n')
    ctx.emit('evolution/skills-refresh')
    const after = (await ctx.skills.snapshot()).skills
    expect(after.find(skill => skill.name === 'legacy-rowkey')?.invocation.modelInvocable).toBe(false)
    expect(after.find(skill => skill.name === 'legacy-rowkey-true')?.invocation.modelInvocable).toBe(true)
    // Unparseable legacy value → conservative false (the upstream drop
    // direction), not the row default.
    expect(after.find(skill => skill.name === 'legacy-rowkey-typo')?.invocation.modelInvocable).toBe(false)
    expect(after.find(skill => skill.name === 'legacy-user-key')?.invocation.userInvocable).toBe(false)
    // The legacy user key does not touch the model surface: row default still.
    expect(after.find(skill => skill.name === 'legacy-user-key')?.invocation.modelInvocable).toBe(true)
    expect(after.find(skill => skill.name === 'legacy-user-typo')?.invocation.userInvocable).toBe(false)
  })

  it('§9 I-2: a degraded scan is an incomplete observation, so the registry re-consults', async () => {
    const root = await tempRoot('dsh-skill-catalog-degraded-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    let treeScans = 0
    let failing = true
    ctx.evolutionIo.registerProvider({
      name: 'flaky',
      ...base,
      // ONLY the tree listing fails: that throw leaves `SkillLibrary.list()` like
      // the EACCES REG-01 posture, while a failure listing one skill DIRECTORY
      // is absorbed as "no markers" and would not abort the scan.
      list: async (path) => {
        if (path === root) {
          treeScans += 1
          if (failing) throw new Error('simulated EACCES on the skill tree')
        }
        return base.list(path)
      },
    })
    await ctx.plugin(Catalog, { root })
    await base.writeText(join(root, 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\n# Demo\n')
    // The bare-array fallback was the platform's `complete: true` shorthand: the
    // empty catalog got cached under the current revision, so this consult is the
    // only one that ever asked the provider.
    const degraded = await ctx.skills.snapshot()
    expect(degraded.complete).toBe(false)
    expect(degraded.skills).toEqual([])
    // S3-P2-10: two listings — the names-stamp probe AND the scan itself both
    // fail while the tree listing is broken (each consult pays one stamp probe).
    expect(treeScans).toBe(2)

    failing = false
    const scansBeforeRecovery = treeScans
    const recovered = await ctx.skills.snapshot()
    expect(recovered.complete).toBe(true)
    expect(recovered.skills.map(skill => skill.name)).toEqual(['demo-skill'])
    // The recovery consult pays its stamp probe + scan; the platform collect
    // may consult the provider more than once, so only a strict increase (and
    // the complete observation above) is pinned here.
    expect(treeScans).toBeGreaterThan(scansBeforeRecovery)
  })

  it('P1-12: a scan that started before a drop never republishes its pre-mutation invocation map', async () => {
    const root = await tempRoot('dsh-skill-catalog-invocation-epoch-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    const make = (description: string, extra: string) => `---\nname: zeta-skill\ndescription: ${description}\n${extra}---\n\n# Zeta\n`
    const target = join(root, 'zeta-skill', 'SKILL.md')
    await base.writeText(target, make('Pre mutation.', 'disable-model-invocation: true\n'))
    await base.writeText(join(root, 'alpha-skill', 'SKILL.md'), '---\nname: alpha-skill\ndescription: Alpha.\n---\n\n# Alpha\n')
    let targetReads = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    let reached: () => void = () => {}
    const atGate = new Promise<void>((resolve) => { reached = resolve })
    ctx.evolutionIo.registerProvider({
      name: 'gated',
      ...base,
      // Read BEFORE pausing, so scan A's invocation map holds the pre-mutation
      // bytes. A22 folded the invocation pass into the scan's own read, so this is
      // the scan's FIRST — and now only — read of the target.
      readText: async (path) => {
        const text = await base.readText(path)
        if (path === target && (targetReads += 1) === 1) {
          reached()
          await gate
        }
        return text
      },
    })
    await ctx.plugin(Catalog, { root })
    const first = ctx.skills.list()
    await atGate
    // Content-only edit: no root ENTRY name changes (S3-P2-10: the stamp is
    // the non-dot entry-name set, not the mtime), so the summaries cache keeps
    // serving scan B once the interleave settles.
    await base.writeText(target, make('Post mutation.', ''))
    ctx.emit('evolution/skill-mutated', { action: 'update', name: 'zeta-skill' })
    await ctx.skills.snapshot()
    release()
    await first

    // A different `cwd` is a different collect key, so these reads reach
    // provider.list()/get() again while the summaries cache is still warm.
    const listed = (await ctx.skills.list({ cwd: root })).find(skill => skill.name === 'zeta-skill')
    const loaded = await ctx.skills.get('zeta-skill', { cwd: root })
    expect(listed?.invocation.modelInvocable).toBe(true)
    expect(loaded?.invocation).toEqual(listed?.invocation)
  })

  it('T2-V1/A26: a consumer never pairs a scan with another generation policies (two drops mid-scan)', async () => {
    const root = await tempRoot('dsh-skill-catalog-a26-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    const target = join(root, 'zeta-skill', 'SKILL.md')
    const make = (description: string) => `---\nname: zeta-skill\ndescription: ${description}\ndisable-model-invocation: true\n---\n\n# Zeta\n`
    await base.writeText(target, make('Pre mutation.'))
    // The registry is the provider's ONLY production consumer, and it re-collects after every
    // invalidation — so this fixture drives the provider itself, the seam where the pair is handed out.
    type ProviderShape = {
      list(options: unknown): Promise<unknown>
      get(candidate: { name: string }, options?: unknown): Promise<{ invocation?: { modelInvocable: boolean } } | undefined>
    }
    let provider: ProviderShape | undefined
    let armed = false
    let targetReads = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    let reached: () => void = () => {}
    const atGate = new Promise<void>((resolve) => { reached = resolve })
    ctx.evolutionIo.registerProvider({
      name: 'gated',
      ...base,
      readText: async (path) => {
        const text = await base.readText(path)
        if (armed && path === target && (targetReads += 1) === 1) { reached(); await gate }
        return text
      },
    })
    ctx.provide('skills', {
      registerProvider: (factory: (control: { invalidate(): void }) => ProviderShape) => {
        provider = factory({ invalidate: () => {} })
        return () => {}
      },
    })
    await ctx.plugin(Catalog, { root })
    armed = true
    const pending = provider!.get({ name: 'zeta-skill' })
    await atGate
    // The edit keeps the opt-out and only rewrites the description; TWO drops land while this scan is
    // paused, so its commit is skipped and nothing of this observation reaches the cache.
    await base.writeText(target, make('Post mutation.'))
    ctx.emit('evolution/skill-mutated', { action: 'update', name: 'zeta-skill' })
    ctx.emit('evolution/skill-mutated', { action: 'update', name: 'zeta-skill' })
    release()
    const definition = await pending
    // ① THE PAIR: the definition's summary and its policy come from the SAME bytes this observation
    //    read. Reading the cache again instead published the row default — model-invocable, i.e. the
    //    frontmatter opt-out silently ignored.
    expect(definition?.invocation?.modelInvocable).toBe(false)
    // ② ...and the settled state agrees: the drops emptied the cache, so this observation rescans and
    //    reads the post-mutation bytes, where the opt-out is intact too.
    expect((await provider!.get({ name: 'zeta-skill' }))?.invocation?.modelInvocable).toBe(false)
  })

  it('T2-07/A22: one listing reads each SKILL.md ONCE — the invocation map shares the scan read', async () => {
    const root = await tempRoot('dsh-skill-catalog-one-read-')
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    const names = ['alpha-skill', 'beta-skill', 'gamma-skill', 'delta-skill']
    for (const name of names) {
      const extra = name === 'beta-skill' ? 'disable-model-invocation: true\n' : ''
      await base.writeText(join(root, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} summary.\n${extra}---\n\n# ${name}\n`)
    }
    let skillMdReads = 0
    ctx.evolutionIo.registerProvider({
      name: 'counting',
      ...base,
      readText: async (path) => {
        if (path.endsWith('SKILL.md')) skillMdReads += 1
        return await base.readText(path)
      },
    })
    await ctx.plugin(Catalog, { root })
    const listed = await ctx.skills.list({ cwd: root })
    expect(listed.map(skill => skill.name).sort()).toEqual([...names].sort())
    // ONE read per skill: the scan's read IS the invocation map's read. Before A22 the scan paid a
    // second pass over every SKILL.md, so one refresh walked the whole tree twice.
    expect(skillMdReads).toBe(names.length)
    // ...and the per-skill frontmatter policy still wins over the row default.
    expect(listed.find(skill => skill.name === 'beta-skill')?.invocation.modelInvocable).toBe(false)
    expect(listed.find(skill => skill.name === 'alpha-skill')?.invocation.modelInvocable).toBe(true)
  })
})
