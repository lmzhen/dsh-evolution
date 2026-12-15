// @tier pre-tag
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply as mountRuntime } from '@deepseek-ai/dsh-evolution-core/runtime'
import { EvolutionPlatform } from '@deepseek-ai/dsh-evolution-platform/service'
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import EvolutionCurator, { gateConsolidations } from '../src/index.ts'
import { DEFAULT_SKILL_LIMITS, computeDedupGroups, computeLifecycleTransitions, computeScopeView, emptyRecord, getRecord, loadSuppressedNames, mutateUsage, nodeEvolutionIo, normalizeUsageRecord, saveSuppressedNames, saveUsage, loadUsage } from '@deepseek-ai/dsh-evolution-core'
import { parseHistoryIndex } from '@deepseek-ai/dsh-evolution-core/skills'
import type { UsageRecord } from '@deepseek-ai/dsh-evolution-core'
import { SkillLibrary, blobPath, historyIndexFile } from '@deepseek-ai/dsh-evolution-core/skills'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { vol } from '@deepseek-ai/dsh-evolution-test-support/volatile-config'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'

// v21 (T-8): most tests below set DSH_HOME and restore it only on the SUCCESS
// path — one failing assertion used to leak a temp-dir DSH_HOME into every
// later test in the worker (cascading failures / false greens). This hook
// restores the real value after EVERY test regardless of outcome.
const REAL_DSH_HOME = process.env.DSH_HOME
afterEach(() => {
  if (REAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = REAL_DSH_HOME
})

/** Plain skill body used by the merge-chain fixtures. */
function basicBody(name: string): string {
  return `---
name: ${name}
description: ${name} body
---

Body of ${name}.
`
}

/** Near-duplicate skill body (dedup pool fixture): ~58 shared distinct tokens
 * vs 2 name-token difference keeps the 0.95 Jaccard gate happy (Set-based). */
function nearBody(name: string): string {
  return `---
name: ${name}
description: ${name} helper
---

# ${name}
Run the same generic workflow. Capture the standard result. Report the common outcome. Verify the shared conventions. Apply the usual tool patterns. Keep the canonical steps. Use the normal entry points. Follow the established procedure. Match the documented behavior. Maintain the expected shape. Preserve the original semantics. Document the known limits. Refresh the stale examples. Review the recent changes. Test the real world cases. Record the observed facts. Summarize the key findings. Reference the source material.
`
}


/** S5.5: curator-state mock record shape and its atomic RMW task signature. */
type StateRecord = { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }
type StateTransactTask = (current: StateRecord | null) => StateRecord | null

async function provideLlm(ctx: Context, service: unknown): Promise<void> {
  await ctx.plugin(EvolutionPlatform)
  ctx.provide('llm', service)
  await ctx.plugin(mountRuntime)
}

describe('evolution-curator', () => {
  it('undo rolls one skill CONTENT back to a recorded version, through an anchored write', async () => {
    await tempHome('dsh-curator-undo-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: undo-skill\ndescription: undo fixture\n---\n${text}\n`
    await library.create('undo-skill', body('One.'))
    await library.update('undo-skill', body('Two.'))
    expect((await ctx.evolutionCurator.history('undo-skill')).map(entry => entry.action)).toEqual(['create', 'update'])
    const undone = await ctx.evolutionCurator.undo('undo-skill')
    expect(undone.ok, undone.message).toBe(true)
    expect(undone.message).toContain('已撤销到 v1')
    expect(await library.read('undo-skill')).toContain('One.')
    // The undo is itself a version (history only appends), and it is anchored: a second undo now
    // goes back to v2 — the state the first undo replaced.
    const after = await ctx.evolutionCurator.history('undo-skill')
    expect(after).toHaveLength(3)
    const twice = await ctx.evolutionCurator.undo('undo-skill')
    expect(twice.ok, twice.message).toBe(true)
    expect(await library.read('undo-skill')).toContain('Two.')
  })

  it('undo refuses with a reason instead of guessing: no history, not live, unreadable blob', async () => {
    await tempHome('dsh-curator-undo-refusals-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: undo-refuse\ndescription: undo fixture\n---\n${text}\n`
    // No history at all.
    const empty = await ctx.evolutionCurator.undo('never-written')
    expect(empty.ok).toBe(false)
    expect(empty.message).toContain('还没有记录内容版本')
    // History exists but the skill is not live (archived): point at the command that handles it.
    await library.create('undo-refuse', body('One.'))
    await library.update('undo-refuse', body('Two.'))
    await library.archive('undo-refuse')
    const archived = await ctx.evolutionCurator.undo('undo-refuse')
    expect(archived.ok).toBe(false)
    expect(archived.message).toContain('skill restore')
    // A version the index lists but whose blob is gone: refuse rather than write a guess.
    await library.restoreFromArchive('undo-refuse')
    const versions = await ctx.evolutionCurator.history('undo-refuse')
    const first = versions[0]
    expect(first).toBeDefined()
    if (first !== undefined) await rm(blobPath(root, first.hash), { force: true })
    const missingBlob = await ctx.evolutionCurator.undo('undo-refuse', first?.v)
    expect(missingBlob.ok).toBe(false)
    expect(missingBlob.message).toContain('读不出来')
  })

  it('names a support-file version as such instead of letting the frontmatter gate explain it (0.10.1)', async () => {
    await tempHome('dsh-curator-undo-support-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: support-skill\ndescription: support fixture\n---\n${text}\n`
    await library.create('support-skill', body('One.'))
    await library.update('support-skill', body('Two.'))
    const wrote = await library.writeSupportFile('support-skill', 'references/notes.md', '# notes\n')
    expect(wrote.ok, wrote.message).toBe(true)
    const versions = await ctx.evolutionCurator.history('support-skill')
    const file = versions.find(entry => entry.action === 'write_file')
    expect(file).toBeDefined()
    const refused = await ctx.evolutionCurator.undo('support-skill', file?.v)
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('存的是支撑文件的字节，而不是该技能的 SKILL.md')
    expect(refused.message).toContain('write_file')
    // Nothing was written: the refusal happens before the bytes are read.
    expect(await library.read('support-skill')).toContain('Two.')
  })

  it('refuses to undo a support file\'s BASELINE, whose action alone reads as a body version (0.14.0)', async () => {
    await tempHome('dsh-curator-undo-support-baseline-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const io = nodeEvolutionIo()
    const library = new SkillLibrary(root, io, { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: baseline-skill\ndescription: support baseline fixture\n---\n${text}\n`
    await library.create('baseline-skill', body('One.'))
    // The support file exists with bytes no version recorded (a tree written before the history
    // feature, or by hand), so the write that overwrites it mints a BASELINE for those bytes: the one
    // entry whose action cannot say which artifact it holds. Its \`path\` can, and that is the whole
    // reason this refusal exists — the bytes would otherwise be written over SKILL.md.
    await io.writeText(join(root, 'baseline-skill', 'references', 'notes.md'), '# notes before history\n')
    const wrote = await library.writeSupportFile('baseline-skill', 'references/notes.md', '# notes now\n')
    expect(wrote.ok, wrote.message).toBe(true)
    const versions = await ctx.evolutionCurator.history('baseline-skill')
    const baseline = versions.find(entry => entry.action === 'baseline')
    expect(baseline?.path).toBe('references/notes.md')
    const refused = await ctx.evolutionCurator.undo('baseline-skill', baseline?.v)
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('存的是支撑文件的字节')
    expect(refused.message).toContain('references/notes.md')
    // The live body still holds its own content, not the support file's bytes.
    expect(await library.read('baseline-skill')).toContain('One.')
  })

  it('the default undo target skips a NEWER support-file version and lands on the body before it (0.10.1)', async () => {
    await tempHome('dsh-curator-undo-skip-support-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: skip-skill\ndescription: skip fixture\n---\n${text}\n`
    await library.create('skip-skill', body('One.'))
    await library.update('skip-skill', body('Two.'))
    await library.writeSupportFile('skip-skill', 'references/notes.md', '# notes\n')
    // The newest entry is the file write; the body undo must go to v1, not attempt the file bytes.
    const undone = await ctx.evolutionCurator.undo('skip-skill')
    expect(undone.ok, undone.message).toBe(true)
    expect(undone.message).toContain('已撤销到 v1')
    expect(await library.read('skip-skill')).toContain('One.')
  })

  it('undo follows the CHAIN when two writers interleaved the index (review P1)', async () => {
    await tempHome('dsh-curator-undo-chain-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: chain-skill\ndescription: chain fixture\n---\n${text}\n`
    await library.create('chain-skill', body('One.'))
    await library.update('chain-skill', body('Two.'))
    await library.update('chain-skill', body('Three.'))
    // Simulate the interleaving a second writer produces: the index holds the right entries but in
    // the wrong APPEND order (v3 landed before v2). The chain links still say what replaced what.
    const index = historyIndexFile(root, 'chain-skill')
    const io = nodeEvolutionIo()
    const stored = parseHistoryIndex(await io.readText(index))
    expect(stored).toHaveLength(3)
    const inverted = [stored[0]!, stored[2]!, stored[1]!]
    await io.writeText(index, JSON.stringify({ version: 1, versions: inverted }, null, 2))
    // The live content is 'Three.' (v3). Undo must go back to v2 ('Two.'), NOT to whatever the tail
    // of the stored array happens to be.
    const undone = await ctx.evolutionCurator.undo('chain-skill')
    expect(undone.ok, undone.message).toBe(true)
    expect(undone.message).toContain('已撤销到 v2')
    expect(await library.read('chain-skill')).toContain('Two.')
  })

  it('undo says nothing was written when the target already IS the live content (review P2)', async () => {
    await tempHome('dsh-curator-undo-noop-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: noop-skill\ndescription: noop fixture\n---\n${text}\n`
    await library.create('noop-skill', body('One.'))
    await library.update('noop-skill', body('Two.'))
    // v2 IS the live content: the anchored write is a no-op, so the result must not claim a version.
    const before = await ctx.evolutionCurator.history('noop-skill')
    const noop = await ctx.evolutionCurator.undo('noop-skill', 2)
    expect(noop.ok, noop.message).toBe(true)
    expect(noop.message).toContain('已持有 v2')
    expect(noop.message).not.toContain('itself a new version')
    expect(await ctx.evolutionCurator.history('noop-skill')).toHaveLength(before.length)
  })

  it('undo names an out-of-range --to as missing from the history, not as a lost blob (review P2)', async () => {
    await tempHome('dsh-curator-undo-range-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 1 })
    const body = (text: string): string => `---\nname: range-skill\ndescription: range fixture\n---\n${text}\n`
    await library.create('range-skill', body('One.'))
    await library.update('range-skill', body('Two.'))
    await library.update('range-skill', body('Three.'))
    // keep=1: v1 and v2 were trimmed out of the index entirely.
    expect((await ctx.evolutionCurator.history('range-skill')).map(entry => entry.v)).toEqual([3])
    const missing = await ctx.evolutionCurator.undo('range-skill', 1)
    expect(missing.ok).toBe(false)
    expect(missing.message).toContain('不在已记录的历史里')
    expect(missing.message).not.toContain('读不出来')
  })

  it('undo refuses and changes nothing when the skill moved under it (anchor, design §3B)', async () => {
    await tempHome('dsh-curator-undo-anchor-')
    const ctx = activationReadyContext()
    // A racing provider: the io the curator reads through changes the file AFTER handing back the
    // bytes undo anchors on, which is exactly the concurrent-writer window the anchor exists for.
    const base = nodeEvolutionIo()
    let arm = false
    const racing = {
      name: 'racing',
      readText: async (path: string) => {
        const raw = await base.readText(path)
        if (arm && path.endsWith('SKILL.md')) {
          arm = false
          await base.writeText(path, '---\nname: anchor-skill\ndescription: anchor fixture\n---\nRaced.\n')
        }
        return raw
      },
      writeText: (path: string, content: string) => base.writeText(path, content),
      remove: (path: string) => base.remove(path),
      list: (path: string) => base.list(path),
      exists: (path: string) => base.exists(path),
      rename: (path: string, destination: string) => base.rename(path, destination),
      copy: (path: string, destination: string) => base.copy(path, destination),
      size: (path: string) => base.size?.(path) ?? Promise.resolve(null),
      mtime: (path: string) => base.mtime?.(path) ?? Promise.resolve(null),
      isSymlink: (path: string) => base.isSymlink?.(path) ?? Promise.resolve(null),
      ...base.transact === undefined ? {} : {
        transact: (path: string, task: (current: string | null) => Promise<string | null>) => base.transact!(path, task),
      },
    }
    await ctx.plugin(EvolutionIoRegistry)
    ctx.evolutionIo.registerProvider(racing, { default: true })
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const root = join(process.env.DSH_HOME ?? '', 'evolution', 'skills')
    const library = new SkillLibrary(root, nodeEvolutionIo(), { ...DEFAULT_SKILL_LIMITS, versionKeep: 20 })
    const body = (text: string): string => `---\nname: anchor-skill\ndescription: anchor fixture\n---\n${text}\n`
    await library.create('anchor-skill', body('One.'))
    await library.update('anchor-skill', body('Two.'))
    arm = true
    const raced = await ctx.evolutionCurator.undo('anchor-skill')
    expect(raced.ok).toBe(false)
    // The library's own stale verdict (the curator returns it unchanged: its wording belongs to the
    // write path, not to this service).
    expect(raced.message).toContain('在读取之后被改动过')
    // The racing writer's content is what is on disk: undo did NOT overwrite it.
    expect(await library.read('anchor-skill')).toContain('Raced.')
    expect(await library.read('anchor-skill')).not.toContain('One.')
  })
  it('starts stopped by default, runs manually, and persists a run report', async () => {
    await tempHome('dsh-curator-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // A persisted state older than the interval lets the gated run() proceed
    // (with no state service at all the P1-7 normalization defers first sight).
    let saved = { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24 })
    ctx.evolutionCurator.start()
    const result = await ctx.evolutionCurator.run()
    expect(Array.isArray(result.stale)).toBe(true)
    expect(Array.isArray(result.archived)).toBe(true)
    expect(result.report.runId).toBeTruthy()
    // Decision visibility: the default (llmReview off) is recorded on every report.
    expect(result.report.llmReviewEnabled).toBe(false)
    expect(await ctx.evolutionCurator.latestReport()).toMatchObject({ runId: result.report.runId })
    ctx.evolutionCurator.stop()
  }, 15_000)

  it('records llmReview: true on the run report when the LLM channel is enabled', async () => {
    await tempHome('dsh-curator-llm-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    // No `llm` service mounted: recommend() degrades to empty nominations,
    // but the report still states the channel was enabled.
    expect(result.report.llmReviewEnabled).toBe(true)
    expect(result.nominations).toBeDefined()
  })

  it('references factor: related_skills frontmatter raises the hub skill score', async () => {
    await tempHome('dsh-curator-references-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const skills = ctx.evolutionCurator.skills
    const skill = (name: string, description: string, extra = '') => `---\nname: ${name}\ndescription: ${description}${extra}\n---\nBody of ${name}.\n`
    await skills.create('hub-skill', skill('hub-skill', 'h', '\nrelated_skills: [leaf-skill]'), 'foreground')
    await skills.create('leaf-skill', skill('leaf-skill', 'l'), 'foreground')
    await ctx.evolutionCurator.run({ ignoreGates: true })
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    // The referenced skill (leaf) takes the in-degree boost, not its referrer.
    expect(usage.get('leaf-skill')?.quality_score).toBeGreaterThan(usage.get('hub-skill')?.quality_score ?? 0)
  })

  it('pins through the marker keep an old skill out of the lifecycle run', async () => {
    await tempHome('dsh-curator-pin-gate-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const skills = ctx.evolutionCurator.skills
    const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\nBody of ${name}.\n`
    await skills.create('precious-skill', skill('precious-skill', 'p'), 'background_review')
    const old = new Date(Date.now() - 200 * 86_400_000)
    await saveUsage(skills.root, new Map([['precious-skill', {
      created_by: 'agent', created_at: old.toISOString(), use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old.toISOString(), last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // Pin via the store marker (what the tool calls): the marker alone must
    // keep the lifecycle away (regression for the marker->usage mirror gap).
    await skills.setPinned('precious-skill', true, 'foreground')
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.archived).toEqual([])
    expect((await skills.list()).some(s => s.name === 'precious-skill')).toBe(true)
    // Unpin: the same record now archives as expected.
    await skills.setPinned('precious-skill', false, 'foreground')
    const again = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(again.archived).toEqual(['precious-skill'])
  })

  it('reentrant run() is skipped with an explicit already-running outcome', async () => {
    await tempHome('dsh-curator-reentrancy-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const [first, second] = await Promise.all([
      ctx.evolutionCurator.run({ ignoreGates: true }),
      ctx.evolutionCurator.run({ ignoreGates: true }),
    ])
    const skipped = [first, second].filter(result => result.skipped === 'already-running')
    expect(skipped.length).toBe(1)
    expect([first, second].some(result => result.skipped === undefined)).toBe(true)
  })

  it('V4-27 (F-331): pinned/bundled skills are excluded from the LLM nomination prompt', async () => {
    await tempHome('dsh-curator-f331-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // Capture the prompt the LLM nomination pass is shown.
    let shown = ''
    await provideLlm(ctx, {
      stream: async function* (options: { messages?: Array<{ content?: Array<{ text: string }> }> }) {
        shown = options.messages?.[0]?.content?.[0]?.text ?? ''
        // Yield nothing → no nominations, but the capture above ran.
      },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, llmReview: true, curatorIntervalHours: 24 })
    const skills = ctx.evolutionCurator.skills
    // Two near-duplicates form a consolidation candidate group.
    await skills.create('alpha-skill', nearBody('alpha-skill'), 'foreground')
    await skills.create('beta-skill', nearBody('beta-skill'), 'foreground')
    // Pin one: F-331 excludes marker-protected skills from the LLM pool.
    await skills.setPinned('alpha-skill', true, 'foreground')
    // V5-21: the bundled claim was untested — add a tree skill carrying the
    // `.bundled` marker and assert it is excluded too (the same marker the
    // crashed-archive probe reads).
    await skills.create('gamma-skill', nearBody('gamma-skill'), 'foreground')
    await writeFile(join(skills.root, 'gamma-skill', '.bundled'), '', 'utf8')
    await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(shown).not.toContain('alpha-skill')
    // The un-pinned near-duplicate is still presented to the LLM.
    expect(shown).toContain('beta-skill')
    // The bundled marker is not part of the nomination pool (V5-21).
    expect(shown).not.toContain('gamma-skill')
  })

  it('snapshotFull captures curator state and restoreSnapshot rewinds tree + state', async () => {
    await tempHome('dsh-curator-full-restore-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved = { lastRunAt: 1, runCount: 0, lastSummary: 'seed', paused: false }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    // This fake state is anchored at epoch — DUE — so the auto-start boot
    // check must be off: this test own the snapshot/restore flow, not the
    // scheduler (a due autoCheck would run a pass against a stale env).
    await ctx.plugin(EvolutionCurator, { autoStart: false })
    const skills = ctx.evolutionCurator.skills
    const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\nBody of ${name}.\n`
    await skills.create('pre-skill', skill('pre-skill', 'p'), 'foreground')
    await ctx.evolutionCurator.snapshotFull('pre-test')
    // Mutate AFTER the snapshot: archive the skill and bump curator state.
    await skills.archive('pre-skill')
    saved = { lastRunAt: 99, runCount: 7, lastSummary: 'post', paused: true }
    const restored = await ctx.evolutionCurator.restoreSnapshot()
    expect(restored.ok).toBe(true)
    expect((await skills.list()).map(item => item.name)).toContain('pre-skill')
    // P1-2: the snapshot's bookkeeping comes back, but the concurrent operator pause survives.
    expect(saved).toEqual({ lastRunAt: 1, runCount: 0, lastSummary: 'seed', paused: true })
  })

  it('auto-start boot check catches up a due persisted state after a restart', async () => {
    await tempHome('dsh-curator-boot-catchup-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved = { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 0, lastSummary: 'seed', paused: false }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { autoStart: true, bootGraceSeconds: 0, curatorIntervalHours: 24 })
    // The boot check is deferred (never synchronous with the half-built host);
    // poll until the persisted state shows the catch-up pass landed.
    const deadline = Date.now() + 2000
    while (saved.runCount === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    expect(saved.runCount).toBe(1)
    expect(saved.lastSummary).toMatch(/^auto:/)
    ctx.evolutionCurator.stop()
  })

  it('auto-start boot check stays quiet when the persisted state is not due', async () => {
    await tempHome('dsh-curator-boot-quiet-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved = { lastRunAt: Date.now() - 86_400_000, runCount: 3, lastSummary: 'seed', paused: false }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    // curatorIntervalHours = 336: a 1-day-old run is NOT due → no pass may fire.
    await ctx.plugin(EvolutionCurator, { autoStart: true, bootGraceSeconds: 0, curatorIntervalHours: 336 })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(saved.runCount).toBe(3)
    expect(saved.lastSummary).toBe('seed')
    ctx.evolutionCurator.stop()
  })

  it('gateConsolidations blocks automated merges that touch gated names', () => {
    const nominations = [
      { from: 'narrow-a', into: 'umbrella' },
      { from: 'scheduled-skill', into: 'umbrella' },
      { from: 'narrow-b', into: 'excluded-target' },
      { from: 'narrow-c', into: 'suppressed-target' },
    ]
    const gated = gateConsolidations(nominations, {
      exclude: new Set(['excluded-target']),
      referenced: new Set(['scheduled-skill']),
      suppressed: new Set(['suppressed-target']),
    })
    expect(gated).toEqual([{ from: 'narrow-a', into: 'umbrella' }])
  })

  it('consolidates sources into a target, then restores one from the archive', async () => {
    await tempHome('dsh-curator-consolidate-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const skills = ctx.evolutionCurator.skills
    const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`
    await skills.create('target-skill', skill('target-skill', 't', 'Target body.'), 'foreground')
    await skills.create('source-a', skill('source-a', 'a', 'Body A.'), 'foreground')
    await skills.create('source-b', skill('source-b', 'b', 'Body B.'), 'foreground')
    const result = await ctx.evolutionCurator.consolidate('target-skill', ['source-a', 'source-b'])
    expect(result.ok).toBe(true)
    const merged = await skills.read('target-skill')
    expect(merged).toContain('Body A.')
    expect(merged).toContain('Body B.')
    let names = (await skills.list()).map(item => item.name)
    expect(names).not.toContain('source-a')
    expect(names).not.toContain('source-b')
    const restore = await ctx.evolutionCurator.restore('source-a')
    expect(restore.ok).toBe(true)
    names = (await skills.list()).map(item => item.name)
    expect(names).toContain('source-a')
  })

  it('healthView reports EVERY row (degraded ones still carry their verdict), derived on demand (rc.73 A1; G2)', async () => {
    await tempHome('dsh-curator-health-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { healthSoftBodyChars: 1_000 })
    const skills = ctx.evolutionCurator.skills
    await skills.create('fat-skill', `---\nname: fat-skill\ndescription: f\n---\n\n${'x'.repeat(2_400)}\n`, 'foreground')
    await skills.create('lean-skill', '---\nname: lean-skill\ndescription: l\n---\n\nLean body.\n', 'foreground')
    const rows = await ctx.evolutionCurator.healthView()
    const names = rows.map(row => row.name)
    expect(names).toContain('fat-skill')
    // G2: the healthy row is PRESENT and says healthy — absence used to mean both 'fine' and
    // 'unreadable', which the panel cannot tell apart.
    const lean = rows.find(row => row.name === 'lean-skill')
    expect(lean).toBeDefined()
    expect(lean?.verdict).toBe('healthy')
    const fat = rows.find(row => row.name === 'fat-skill')
    expect(fat?.verdict).toBe('needs-restructure')
  })

  it('R2-10: an unreadable row carries the same protection/hard-cap fields as a readable row', async () => {
    const home = await tempHome('dsh-curator-health-unreadable-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const skills = ctx.evolutionCurator.skills
    await skills.create('broken-skill', '---\nname: broken-skill\ndescription: b\n---\n\nBody.\n', 'foreground')
    await writeFile(join(home, 'evolution', 'skills', 'broken-skill', '.pinned'), '')
    const original = skills.assessHealth.bind(skills)
    ;(skills as unknown as { assessHealth: () => Promise<null> }).assessHealth = async () => null
    try {
      const rows = await ctx.evolutionCurator.healthView()
      const broken = rows.find(row => row.name === 'broken-skill')
      expect(broken?.verdict).toBe('unreadable')
      expect(broken?.protection).toBeTruthy()
      expect(broken?.hardCapHits).toBe(0)
    } finally {
      ;(skills as unknown as { assessHealth: typeof original }).assessHealth = original
    }
  })

  it('healthView folds usage churn into the assessment (A2 write-ghost)', async () => {
    await tempHome('dsh-curator-churn-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { healthChurnMinPatches: 20 })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\n\nSmall body.\n`
    await skills.create('ghost-skill', body('ghost-skill'), 'foreground')
    await skills.create('read-skill', body('read-skill'), 'foreground')
    await mutateUsage(skills.root, nodeEvolutionIo(), (map) => {
      // create() does not author usage records; getRecord anchors the fields
      // exactly as tool-side patching would leave them (A2 write-ghost).
      const ghost = getRecord(map, 'ghost-skill')
      ghost.patch_count = 30
      ghost.view_count = 0
      const read = getRecord(map, 'read-skill')
      read.patch_count = 30
      read.view_count = 4
    })
    const rows = await ctx.evolutionCurator.healthView()
    const ghost = rows.find(row => row.name === 'ghost-skill')
    expect(ghost?.verdict).toBe('warn')
    expect(ghost?.findings.map(f => f.rule)).toContain('write-ghost')
    // G2: healthView returns EVERY row. A healthy skill used to be absent (which made 'healthy'
    // and 'unreadable' indistinguishable); it must now be present AND say healthy.
    const read = rows.find(row => row.name === 'read-skill')
    expect(read).toBeDefined()
    expect(read?.verdict).toBe('healthy')
  })

  it('suppresses the churn DIMENSION (not the row) before any observed read exists (C observation window; G2)', async () => {
    await tempHome('dsh-curator-window-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { healthChurnMinPatches: 20 })
    const skills = ctx.evolutionCurator.skills
    await skills.create('ghost-skill', '---\nname: ghost-skill\ndescription: g\n---\n\nSmall body.\n', 'foreground')
    await mutateUsage(skills.root, nodeEvolutionIo(), (map) => {
      const ghost = getRecord(map, 'ghost-skill')
      ghost.patch_count = 30
      ghost.view_count = 0
    })
    // No observed read anywhere in the library: view_count zero is not evidence yet.
    expect(await ctx.evolutionCurator.usageObserved()).toBe(false)
    const rows = await ctx.evolutionCurator.healthView()
    // The row must still EXIST — what the window suppresses is the churn DIMENSION (unknown),
    // never the row itself: dropping the row would turn 'not measured' into 'healthy'.
    const windowed = rows.find(row => row.name === 'ghost-skill')
    expect(windowed).toBeDefined()
    expect(windowed?.dims.churnPatches).toBeNull()
    expect(windowed?.dims.churnReads).toBeNull()
    expect(windowed?.findings.map(f => f.rule)).not.toContain('write-ghost')
  })

  it('control-plane folds keep counters and never flatten a malformed usage sidecar (rc.67 K-1)', async () => {
    await tempHome('dsh-curator-k1-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const skills = ctx.evolutionCurator.skills
    const skill = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`
    await skills.create('target-skill', skill('target-skill', 't', 'Target body.'), 'foreground')
    await skills.create('source-a', skill('source-a', 'a', 'Body A.'), 'foreground')
    // A tool-side usage record whose counters must survive the control-plane fold.
    await saveUsage(skills.root, new Map([['source-a', {
      created_by: 'agent', created_at: new Date().toISOString(), use_count: 42, view_count: 7, patch_count: 0,
      last_used_at: new Date().toISOString(), last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    const consolidated = await ctx.evolutionCurator.consolidate('target-skill', ['source-a'])
    expect(consolidated.ok).toBe(true)
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('source-a')).toMatchObject({ use_count: 42, view_count: 7, state: 'archived' })
    expect(usage.get('source-a')?.archived_at).toBeTruthy()
    // A malformed sidecar must survive a restore: the pre-K-1 path parsed
    // malformed as empty and rewrote an empty map over it. v21 (L-1): the
    // bytes now survive in the `.corrupt` quarantine copy (warned) while the
    // live sidecar heals and the restore still lands — never a SILENT
    // overwrite, and never a silent freeze either. (The restore's lifecycle
    // fold has nothing to fold onto a freshly healed empty map, so counters
    // for the restored skill are not resurrected — that loss is inherent to
    // the sidecar having been corrupt; the skill directory move still lands.)
    const io = nodeEvolutionIo()
    const usagePath = join(skills.root, '.usage.json')
    await io.writeText(usagePath, '{corrupt telemetry')
    const restored = await ctx.evolutionCurator.restore('source-a')
    expect(restored.ok).toBe(true)
    expect(await io.readText(`${usagePath}.corrupt`)).toBe('{corrupt telemetry')
    expect(await io.readText(usagePath)).not.toBe('{corrupt telemetry')
  })

  it('refuses consolidation with a missing target', async () => {
    await tempHome('dsh-curator-consolidate-bad-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator)
    const result = await ctx.evolutionCurator.consolidate('ghost-target', ['ghost-source'])
    expect(result.ok).toBe(false)
    expect(result.message).toContain('不存在')
  })

  it('archives a skill that reached the archive threshold (F1 regression)', async () => {
    await tempHome('dsh-curator-archive-threshold-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('ancient-skill', body('ancient-skill', 'Ancient body.'), 'background_review')
    // Seed an agent-created usage record that is far past the archive
    // threshold. Under the rc.12 bug every such candidate failed because
    // '生命周期：已达归档阈值' was validated as an absorbed-into
    // skill name; this run must archive it cleanly.
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.archived).toContain('ancient-skill')
    expect(result.errors).toEqual([])
    // The archived state must be persisted on the usage record, or the next
    // run treats the missing directory as a candidate again (B/D regression).
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    const record = usage.get('ancient-skill')
    expect(record?.state).toBe('archived')
    expect(record?.archived_at).toBeTruthy()
  })

  it('E-15: a crashed archive (dir gone, usage not folded) heals to archived with no failed entry (S5.4)', async () => {
    await tempHome('dsh-curator-e15-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('ancient-skill', body('ancient-skill', 'Ancient body.'), 'background_review')
    // Seed an agent usage record far past the archive threshold.
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // Simulate a crash AFTER the archive rename but BEFORE the usage fold: the
    // skill directory is gone while the usage record is still 'active'. The
    // previous code re-attempted the (doomed) rename every run, reported a
    // permanent failed entry, and never folded the record.
    await rm(join(skills.root, 'ancient-skill'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.errors).toEqual([])
    // No permanent failed entry for a skill whose directory is already gone.
    expect(result.report.failed).toEqual([])
    // The crash-window record is folded to archived (state migration, no
    // counter bump), not reported as a freshly archived skill.
    expect(result.archived).toEqual([])
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('ancient-skill')?.state).toBe('archived')
    expect(usage.get('ancient-skill')?.archived_at).toBeTruthy()
  })

  it('F-330 (V4-02): a bundled crashed archive self-heals AND persists suppression from the archive copy marker (0.3.26)', async () => {
    await tempHome('dsh-curator-f330-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true, pruneBuiltins: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('bundled-skill', body('bundled-skill', 'Bundled body.'), 'foreground')
    await writeFile(join(skills.root, 'bundled-skill', '.bundled'), '', 'utf8')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['bundled-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // Crashed archive shape: the rename COMMITTED (the directory — markers
    // included — is in .archive), the usage fold did not, and the active root
    // no longer lists the skill. Before 0.3.26 the bundled guard checked
    // `bundledNames.has(name)` (a construction subset of treeNames, hence
    // unreachable here) and the suppression never landed — a bundled ghost
    // (dir alive + record archived) re-seeded forever.
    await rm(join(skills.root, 'bundled-skill'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    await mkdir(join(skills.root, '.archive', 'bundled-skill'), { recursive: true })
    await writeFile(join(skills.root, '.archive', 'bundled-skill', '.bundled'), '', 'utf8')
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.errors).toEqual([])
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('bundled-skill')?.state).toBe('archived')
    const suppressed = await loadSuppressedNames(skills.root, nodeEvolutionIo())
    expect(suppressed.has('bundled-skill')).toBe(true)
  })

  it('V6-08: a bundled SIBLING archive no longer suppresses a crashed non-bundled skill (0.3.36)', async () => {
    await tempHome('dsh-curator-v608-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('foo', body('foo', 'Foo body.'), 'foreground')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['foo', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // Crashed-archive shape for `foo` (tree dir gone, record still active) and
    // a bundled SIBLING `foo-bar` archive whose name carries the `foo-` prefix.
    await rm(join(skills.root, 'foo'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    const stamp = '20260101120000'
    await mkdir(join(skills.root, '.archive', `foo-bar-${stamp}`), { recursive: true })
    await writeFile(join(skills.root, '.archive', `foo-bar-${stamp}`, '.bundled'), '', 'utf8')
    await writeFile(join(skills.root, '.archive', `foo-bar-${stamp}`, 'SKILL.md'), body('foo-bar', 'Sibling body.'), 'utf8')
    // V7-20 (0.3.44): the same-second random-suffix shape (`<name>-<stamp>-<rand>`)
    // must be matched by the stamp probe too — the probe previously only saw
    // the plain `<name>-<stamp>` form in tests.
    await mkdir(join(skills.root, '.archive', `foo-bar-${stamp}-a1b2c3`), { recursive: true })
    await writeFile(join(skills.root, '.archive', `foo-bar-${stamp}-a1b2c3`, '.bundled'), '', 'utf8')
    await writeFile(join(skills.root, '.archive', `foo-bar-${stamp}-a1b2c3`, 'SKILL.md'), body('foo-bar', 'Sibling body.'), 'utf8')
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.errors).toEqual([])
    // `foo` is NOT bundled: the sibling's marker must not suppress it, else its
    // next rebuild would silently escape the lifecycle gate.
    const suppressed = await loadSuppressedNames(skills.root, nodeEvolutionIo())
    expect(suppressed.has('foo')).toBe(false)
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('foo')?.state).toBe('archived')
  })

  it('V6-09: a FAILED .archive listing warns instead of silently reading as "not bundled" (0.3.36)', async () => {
    await tempHome('dsh-curator-v609-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('ghost-skill', body('ghost-skill', 'Ghost body.'), 'foreground')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ghost-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    await rm(join(skills.root, 'ghost-skill'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    // Force the `.archive` listing to fail with a non-"missing" error.
    const io = ctx.evolutionIo.provider()
    const realList = io.list.bind(io)
    vi.spyOn(io, 'list').mockImplementation(async (path: string) => {
      if (path.endsWith(join('.archive'))) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      return realList(path)
    })
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.errors).toEqual([])
    // The probe failure is observable, not a silent "not bundled".
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('bundled marker probe for "ghost-skill" failed'))
    const suppressed = await loadSuppressedNames(skills.root, nodeEvolutionIo())
    expect(suppressed.has('ghost-skill')).toBe(false)
    warnSpy.mockRestore()
    vi.restoreAllMocks()
  })

  it('E-15 regression: a dry-run heal must NOT persist the archived fold (0.3.19 review)', async () => {
    await tempHome('dsh-curator-e15-dry-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('ancient-skill', body('ancient-skill', 'Ancient body.'), 'background_review')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    await rm(join(skills.root, 'ancient-skill'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    // Dry-run computes on a CLONE of the usage map: the self-heal fold must stay
    // in-memory only (the crash-window record remains 'active' on disk until a
    // REAL run folds it).
    await ctx.evolutionCurator.run({ ignoreGates: true, dryRun: true })
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('ancient-skill')?.state).toBe('active')
    expect(usage.get('ancient-skill')?.archived_at).toBeNull()
  })

  it('seeds baseline records for tree skills the sidecar has not seen (F8)', async () => {
    await tempHome('dsh-curator-seed-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('fresh-skill', body('fresh-skill', 'Fresh body.'), 'foreground')
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    // Fresh skill: seeded baseline (clock anchored now) and left untouched.
    expect(result.stale).toEqual([])
    expect(result.archived).toEqual([])
    const usage = await import('@deepseek-ai/dsh-evolution-core').then(m => m.loadUsage(skills.root, nodeEvolutionIo()))
    expect(usage.has('fresh-skill')).toBe(true)
  })

  it('dry-run reports what WOULD happen without mutating or pushing out the next run', async () => {
    await tempHome('dsh-curator-dryrun-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
    await skills.create('ancient-skill', body('ancient-skill', 'Ancient body.'), 'background_review')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    const stateService = ctx.get('evolutionState') as { loadCuratorState(): Promise<{ lastRunAt: number } | null> } | undefined
    const before = await stateService?.loadCuratorState()
    const result = await ctx.evolutionCurator.run({ ignoreGates: true, dryRun: true })
    // The skill stays in the active tree and the report records the would-be move.
    expect(result.archived).toEqual([])
    expect((await skills.list()).some(s => s.name === 'ancient-skill')).toBe(true)
    expect(result.report.archiveCandidates).toContain('ancient-skill')
    expect(result.report.runId).toBeTruthy()
    const after = await stateService?.loadCuratorState()
    // A dry-run must not push the next scheduled pass out (lastRunAt/runCount unchanged).
    if (before && after) {
      expect(after.lastRunAt).toBe(before.lastRunAt)
    }
  })
  it('defers on first sight even without a state service (P1-7)', async () => {
    await tempHome('dsh-curator-nostate-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // No evolutionState mounted: `persisted` used to stay undefined, the
    // first-run defer never fired (`persisted === null`) and the interval gate
    // compared NaN — the curator ran immediately on a fresh install. The
    // normalization makes undefined behave exactly like "no state yet".
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    const result = await ctx.evolutionCurator.run()
    // 0.3.18 (E-18): the stateless annotation distinguishes this defer;
    // the second due run proceeds (see the E-18 test) instead of deferring forever.
    expect(result.skipped).toBe('first-run-deferred(stateless)')
    ctx.evolutionCurator.stop()
  })

  it('quality-warn scoring drives the SAME run stale window (P1-2)', async () => {
    await tempHome('dsh-curator-score-order-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    await skills.create('aging-skill', `---
name: aging-skill
description: Aging body.
---
Aging body.
`, 'background_review')
    // Old activity (quality score low -> warn) but idle only 12 days: under
    // the plain staleAfterDays=30 window this is NOT stale. The fix makes the
    // freshly computed quality_warn (score ~0.28 < 0.3: stability 0 from the
    // patch, recency 1) apply the shorter qualityWarnStaleAfterDays=7 window
    // within the SAME run.
    const created = new Date(Date.now() - 300 * 86_400_000).toISOString()
    const lastUsed = new Date(Date.now() - 12 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['aging-skill', {
      created_by: 'agent', created_at: created, use_count: 1, view_count: 0, patch_count: 1,
      last_used_at: lastUsed, last_viewed_at: null, last_patched_at: lastUsed,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(result.stale).toContain('aging-skill')
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('aging-skill')?.quality_warn).toBe(true)
    expect(usage.get('aging-skill')?.state).toBe('stale')
  })

  /**
   * One quality-warn run: a low-scoring skill idle for 5 days, mounted with the given row config.
   * @param configured - the row's `qualityWarnStaleAfterDays`, or undefined for the schema default.
   * @returns whether the run left the skill stale.
   */
  const agingRun = async (configured?: number): Promise<boolean> => {
    await tempHome('dsh-curator-quality-window-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, configured === undefined
      ? { enabled: true, autoStart: false }
      : { enabled: true, autoStart: false, qualityWarnStaleAfterDays: configured })
    const skills = ctx.evolutionCurator.skills
    await skills.create('aging-skill', `---
name: aging-skill
description: Aging body.
---
Aging body.
`, 'background_review')
    const created = new Date(Date.now() - 300 * 86_400_000).toISOString()
    const lastUsed = new Date(Date.now() - 5 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['aging-skill', {
      created_by: 'agent', created_at: created, use_count: 1, view_count: 0, patch_count: 1,
      last_used_at: lastUsed, last_viewed_at: null, last_patched_at: lastUsed,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    ctx.evolutionCurator.stop()
    return result.stale.includes('aging-skill') && usage.get('aging-skill')?.state === 'stale'
  }

  // G5 (0.21.0): the window moved to the deployment face, so the ROW CONFIG is the only source (no
  // user layer, no policy key). This pair is the read's tooth in both directions: at 5 days idle the
  // default 7 keeps the skill live, while a row config of 3 makes the same skill stale in the same
  // run. A reader that degraded to the schema default passes the first case and fails the second —
  // the earlier single case could not tell the two apart, because it never left the default.
  it('reads the quality-warn window from the row config, not the schema default (G5)', async () => {
    expect(await agingRun(), 'idle 5 days stays inside the default 7-day window').toBe(false)
    expect(await agingRun(3), 'the row config shortens the window to 3 days').toBe(true)
  })

  it('paused gate skips automatic passes; manual run and resume still work (G2)', async () => {
    await tempHome('dsh-curator-paused-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved = { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: true }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    const skills = ctx.evolutionCurator.skills
    await skills.create('ancient-skill', `---
name: ancient-skill
description: Ancient body.
---
Ancient body.
`, 'background_review')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // Automatic pass: the paused gate fires before every other gate.
    const gated = await ctx.evolutionCurator.run()
    expect(gated.skipped).toBe('paused')
    // Manual semantics (ignoreGates) bypass the pause, as designed.
    const manual = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(manual.archived).toContain('ancient-skill')
    // Resume persists through the same record.
    await ctx.evolutionCurator.setPaused(false)
    expect(saved.paused).toBe(false)
    expect(await ctx.evolutionCurator.status()).toMatchObject({ paused: false })
    ctx.evolutionCurator.stop()
    // 0.3.28 (release gate): the body itself is fast (~0.2s) but the full
    // parallel suite starved this worker past the default 5s cap — give the
    // test an explicit budget so a loaded CI run cannot flip it.
  }, 15_000)

  it('setPaused seeds state when none exists; status() exposes it (G2)', async () => {
    await tempHome('dsh-curator-setpaused-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean } | null = null
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    expect(await ctx.evolutionCurator.status()).toBeNull()
    await ctx.evolutionCurator.setPaused(true)
    // Seeded from nothing: lastRunAt anchors NOW so a later resume re-enters
    // through the interval gate instead of firing immediately.
    expect(saved).toMatchObject({ runCount: 0, lastSummary: 'paused', paused: true })
    expect(Date.now() - saved!.lastRunAt).toBeLessThan(60_000)
    expect(await ctx.evolutionCurator.status()).toMatchObject({ paused: true })
    ctx.evolutionCurator.stop()
  })

  it('a manual run while paused does not clear the operator pause (rc.43 regression)', async () => {

    await tempHome('dsh-curator-pause-keep-')



    const ctx = activationReadyContext()

    await ctx.plugin(EvolutionIoRegistry)

    await ctx.plugin(NodeIo)

    let saved = { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: true }

    ctx.provide('evolutionState', {

      loadCuratorState: async () => saved,

      saveCuratorState: async (record: { lastRunAt: number; runCount: number; lastSummary: string; paused: boolean }) => { saved = record },

      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },

    })

    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })

    const skills = ctx.evolutionCurator.skills

    await skills.create('ancient-skill', `---

name: ancient-skill

description: Ancient body.

---

Ancient body.

`, 'background_review')

    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()

    await saveUsage(skills.root, new Map([['ancient-skill', {

      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,

      last_used_at: old, last_viewed_at: null, last_patched_at: null,

      state: 'active', pinned: false, archived_at: null,

    }]]), nodeEvolutionIo())

    // Manual semantics are ALLOWED while paused - but the run's bookkeeping

    // write must not silently un-pause the curator afterwards.

    const manual = await ctx.evolutionCurator.run({ ignoreGates: true })

    expect(manual.archived).toContain('ancient-skill')

    expect(saved.paused).toBe(true)

    // The dry-run preview path must preserve the flag the same way.

    await ctx.evolutionCurator.setPaused(true)

    await ctx.evolutionCurator.run({ ignoreGates: true, dryRun: true })

    expect(saved.paused).toBe(true)

    ctx.evolutionCurator.stop()



  })

  it('E-16: a manual run finishing and a setPaused both persist atomically (S5.5)', async () => {
    await tempHome('dsh-curator-e16-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved: StateRecord = { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: StateRecord) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    const skills = ctx.evolutionCurator.skills
    await skills.create('ancient-skill', `---
name: ancient-skill
description: Ancient body.
---
Ancient body.
`, 'background_review')
    const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([['ancient-skill', {
      created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
      last_used_at: old, last_viewed_at: null, last_patched_at: null,
      state: 'active', pinned: false, archived_at: null,
    }]]), nodeEvolutionIo())
    // setPaused and the run-finish bookkeeping write are independent atomic
    // read-modify-writes. Racing them must preserve BOTH the operator pause
    // and the run's lastRunAt/runCount; the old load→save pair would drop one.
    const [, runResult] = await Promise.all([
      ctx.evolutionCurator.setPaused(true),
      ctx.evolutionCurator.run({ ignoreGates: true }),
    ])
    expect(runResult.archived).toContain('ancient-skill')
    expect(saved.paused).toBe(true)
    expect(saved.runCount).toBe(2)
    expect(saved.lastSummary).toMatch(/^auto:/)
    // The run anchored the baseline at its own time (not the process clock).
    expect(Date.now() - saved.lastRunAt).toBeLessThan(60_000)
    ctx.evolutionCurator.stop()
  })

  it('PLAN S4.5 (P2-17): a setPaused landing inside the first-run defer window survives the seed', async () => {
    await tempHome('dsh-curator-s45-defer-race-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved: StateRecord | null = null
    // The concurrent-write window, made deterministic: loadCuratorState
    // answers null (so run() enters the first-run defer), but by the time the
    // defer's transactCuratorState reaches its queue slot a setPaused(true)
    // has already committed its record. The seed must not flatten it.
    let pausedWonRace = false
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: StateRecord) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => {
        if (pausedWonRace) saved = { lastRunAt: Date.now(), runCount: 0, lastSummary: 'paused', paused: true }
        saved = task(saved) ?? saved
      },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    pausedWonRace = true
    const result = await ctx.evolutionCurator.run()
    expect(result.skipped).toBe('first-run-deferred')
    // The operator pause survives the defer seed — the former whole-record
    // saveCuratorState wrote paused:false over it.
    expect(saved).toMatchObject({ paused: true, lastSummary: 'paused' })
    ctx.evolutionCurator.stop()
  })

  it('PLAN S4.5 (P2-17): with no competing writer the first-run defer still seeds the baseline', async () => {
    await tempHome('dsh-curator-s45-defer-seed-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let saved: StateRecord | null = null
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: StateRecord) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    const startedAt = Date.now()
    const result = await ctx.evolutionCurator.run()
    expect(result.skipped).toBe('first-run-deferred')
    expect(saved).toMatchObject({ runCount: 0, lastSummary: 'first-run-deferred', paused: false })
    expect(saved!.lastRunAt).toBeGreaterThanOrEqual(startedAt)
    ctx.evolutionCurator.stop()
  })

  it('E-51: a fresh-install manual run anchors the baseline at run time (S5.6)', async () => {
    await tempHome('dsh-curator-e51-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // Fresh install: the state service exists but has never persisted a record.
    let saved: StateRecord | null = null
    ctx.provide('evolutionState', {
      loadCuratorState: async () => saved,
      saveCuratorState: async (record: StateRecord) => { saved = record },
      transactCuratorState: async (task: StateTransactTask) => { saved = task(saved) ?? saved },
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false })
    const startedAt = Date.now()
    // Manual (ignoreGates) run on a record-less install must curate and persist
    // a baseline anchored NOW (>= test start), not the process-construction.
    await ctx.evolutionCurator.run({ ignoreGates: true })
    const persisted = await (ctx.get('evolutionState') as { loadCuratorState(): Promise<StateRecord | null> }).loadCuratorState()
    expect(persisted).not.toBeNull()
    expect(persisted!.lastRunAt).toBeGreaterThanOrEqual(startedAt)
    expect(persisted!.lastSummary).toMatch(/^auto:/)
    ctx.evolutionCurator.stop()
  })

  it('control-plane consolidate enforces the full gate set (P1-8)', async () => {

    await tempHome('dsh-curator-consolidate-gate-')



    const ctx = activationReadyContext()

    await ctx.plugin(EvolutionIoRegistry)

    await ctx.plugin(NodeIo)

    await ctx.plugin(EvolutionCurator, {

      enabled: true,

      excludeSkillNames: ['excluded-source'],

      referencedSkillNames: ['referenced-source'],

    })

    const skills = ctx.evolutionCurator.skills

    const body = (name: string) => `---

name: ${name}

description: ${name}

---

Body of ${name}.

`

    for (const name of ['target-skill', 'excluded-source', 'referenced-source', 'suppressed-source', 'plan']) {

      await skills.create(name, body(name), 'foreground')

    }

    // The suppression sidecar is the third gate channel.

    await saveSuppressedNames(skills.root, new Set(['suppressed-source']), nodeEvolutionIo())

    // Each protected direction is refused with the gate message.

    const viaExclude = await ctx.evolutionCurator.consolidate('target-skill', ['excluded-source'])

    expect(viaExclude.ok).toBe(false)

    expect(viaExclude.message).toContain('无法合并')

    const viaReferenced = await ctx.evolutionCurator.consolidate('target-skill', ['referenced-source'])

    expect(viaReferenced.ok).toBe(false)

    const viaSuppressed = await ctx.evolutionCurator.consolidate('target-skill', ['suppressed-source'])

    expect(viaSuppressed.ok).toBe(false)

    // Protected builtins are blocked as target AND as source.

    const builtinTarget = await ctx.evolutionCurator.consolidate('plan', ['target-skill'])

    expect(builtinTarget.ok).toBe(false)

    const builtinSource = await ctx.evolutionCurator.consolidate('target-skill', ['plan'])

    expect(builtinSource.ok).toBe(false)

    // The sibling isBlocked gate must agree with consolidate, including protected builtins.
    expect(await ctx.evolutionCurator.isBlocked('plan')).toBe(true)
    expect(await ctx.evolutionCurator.isBlocked('excluded-source')).toBe(true)
    expect(await ctx.evolutionCurator.isBlocked('referenced-source')).toBe(true)
    expect(await ctx.evolutionCurator.isBlocked('suppressed-source')).toBe(true)
    expect(await ctx.evolutionCurator.isBlocked('target-skill')).toBe(false)

    // Nothing was consumed: the whole tree is intact.

    expect((await skills.list()).map(s => s.name).sort()).toEqual([

      'excluded-source', 'plan', 'referenced-source', 'suppressed-source', 'target-skill',

    ])



  })

  it('retains only the newest 20 reports by startedAt and prunes their digests (G6)', async () => {
    const home = await tempHome('dsh-curator-g6-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24 })

    const reportsRoot = join(home, 'evolution', 'reports')
    await mkdir(reportsRoot, { recursive: true })
    for (let i = 0; i < 25; i += 1) {
      const startedAt = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()
      const report = {
        schemaVersion: 1,
        runId: `seed-${i}`,
        startedAt,
        finishedAt: startedAt,
        staleCandidates: [],
        llmNominations: [],
        archiveCandidates: [],
        archived: [],
        failed: [],
      }
      await writeFile(join(reportsRoot, `curator-seed-${i}.json`), JSON.stringify(report))
    }
    // An unclassifiable report must never be pruned (we cannot order it).
    await writeFile(join(reportsRoot, 'curator-corrupt.json'), '{not json')

    // One real run (dry-run: reports are persisted, no tree mutation).
    await ctx.evolutionCurator.run({ ignoreGates: true, dryRun: true })

    const names = await readdir(reportsRoot)
    const jsons = names.filter(name => name.endsWith('.json')).sort()
    // 20 kept + the corrupt one that retention refuses to classify/delete.
    expect(jsons).toHaveLength(21)
    expect(jsons).toContain('curator-corrupt.json')
    expect(jsons).not.toContain('curator-seed-0.json')
    expect(jsons).not.toContain('curator-seed-5.json')
    expect(jsons).toContain('curator-seed-24.json')
    const digests = names.filter(name => name.endsWith('.md'))
    // The run's own digest is written; seed digests were never created.
    expect(digests).toHaveLength(1)

    ctx.evolutionCurator.stop()
  })

  // RETIRED (0.23.0, S4): this case held the io write lock as a second process would and proved the
  // retention sweep yields to it. The family deleted that lock protocol with S4 (concurrency now rides
  // the platform’s versioned write plus in-process serialization), so the premise is gone and the
  // case could only ever poll until its deadline — red on CI, green by luck locally. Retired with the
  // mechanism, not patched: see the 0.23.0 CHANGELOG note on the lock protocol.

  it('scopeView reports pinned skills as protected through the library view (N-1)', async () => {
    await tempHome('dsh-curator-scopeview-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true })
    const skills = ctx.evolutionCurator.skills
    const body = (name: string) => `---
name: ${name}
description: ${name}
---

Body of ${name}.
`
    await skills.create('view-pinned', body('view-pinned'), 'foreground')
    // The marker is dot-prefixed; scopeView() derives its protected set from
    // SkillLibrary.list()'s protectedBy, so a list-side miss hides the pin.
    await writeFile(join(skills.root, 'view-pinned', '.pinned'), '', 'utf8')
    await skills.create('view-plain', body('view-plain'), 'foreground')
    const view = await ctx.evolutionCurator.scopeView()
    expect(view.protected).toContain('view-pinned')
    expect(view.protected).not.toContain('view-plain')
    ctx.evolutionCurator.stop()
  })

  it('garbage activity timestamps fall back to created_at and still transition (N-3)', () => {
    const now = new Date('2026-08-01T00:00:00.000Z')
    const dirty = {
      ...emptyRecord(),
      created_by: 'agent',
      created_at: new Date(now.getTime() - 400 * 86_400_000).toISOString(),
      use_count: 1,
      last_used_at: 'not-a-date',
    }
    const normalized = normalizeUsageRecord(dirty)
    // A garbage last_used_at is treated as "never" (null), so the idle clock
    // falls back to the (old, valid) created_at instead of computing NaN and
    // silently dropping the record from every transition decision.
    expect(normalized.last_used_at).toBeNull()
    const result = computeLifecycleTransitions(
      new Map([['dirty-skill', normalized]]),
      { staleAfterDays: 30, archiveAfterDays: 90, manageUnmanaged: false },
      now,
    )
    expect(result.archive).toContain('dirty-skill')
  })

  it('0.18.1 (S3): a TIMED-OUT LLM pass is not an empty nomination set — the report says which', { timeout: 30_000 }, async () => {
    await tempHome('dsh-curator-llm-timeout-')
    const ctx = activationReadyContext()
    // The provider hangs and — like the platform's own stream, which is why the
    // family passes it a signal at all — rejects when that signal aborts.
    await provideLlm(ctx, {
      stream: async function* (options: { signal?: AbortSignal }) {
        await new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => { reject(new Error('This operation was aborted')) })
        })
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    // Plain values through the mount: the schema normalizes the volatile fields
    // into the live references the loader would hand out (a `vol()` reference
    // reaching the schema is rejected — see the sibling curator-settings spec for
    // that idiom, which constructs the instance directly instead).
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true, curatorReviewTimeoutMs: 25 })
    const skills = ctx.evolutionCurator.skills
    await skills.create('stale-src', basicBody('stale-src'), 'foreground')
    // Idle past the STALE window (default 30 days) but below the ARCHIVE window
    // (90): the deterministic scanner marks it stale, which is also what puts it
    // in the LLM candidate pool — a skill the scanner archives outright is no
    // longer a candidate (curator index.ts:1144) and `recommend` would return
    // before ever calling the provider (index.ts:687).
    const longAgo = new Date(Date.now() - 45 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([
      ['stale-src', { ...emptyRecord(), created_by: 'agent', created_at: longAgo, use_count: 1, last_used_at: longAgo }],
    ]), nodeEvolutionIo())
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    // The advisory leg failed LOUDLY: the run report carries the failure, names
    // the timeout (read off the signal, never off the error's text) and says the
    // pass did not complete. A bare empty nomination set used to be the whole
    // durable record — identical to "looked and found nothing".
    const warnings = (result.report.nominationsWarnings ?? []).join('\n')
    expect(warnings).toContain('timed out after 25 ms')
    expect(warnings).toContain('NOT "nothing to nominate"')
    // ...and the deterministic scanner still owned the decision: the skill was
    // marked stale on its own verdict, not on a nomination.
    expect(result.stale).toContain('stale-src')
    expect(result.archived).not.toContain('stale-src')
  })

  it('0.18.1 (S3): a THROWING provider names itself in the report instead of reading as "nothing to nominate"', { timeout: 30_000 }, async () => {
    await tempHome('dsh-curator-llm-error-')
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* () { throw new Error('provider exploded') },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    await skills.create('stale-src', basicBody('stale-src'), 'foreground')
    const longAgo = new Date(Date.now() - 45 * 86_400_000).toISOString()
    await saveUsage(skills.root, new Map([
      ['stale-src', { ...emptyRecord(), created_by: 'agent', created_at: longAgo, use_count: 1, last_used_at: longAgo }],
    ]), nodeEvolutionIo())
    const result = await ctx.evolutionCurator.run({ ignoreGates: true })
    expect((result.report.nominationsWarnings ?? []).join('\n')).toContain('LLM nomination pass failed: provider exploded')
    expect(result.stale).toContain('stale-src')
  })

  it('runs the reference-mode demote chain: nomination → reference file + pointer → archive (009-II)', { timeout: 20_000 }, async () => {
    await tempHome('dsh-curator-demote-chain-')
    const yaml = '## Structured summary (required)\n```yaml\n'
      + 'consolidations:\n'
      + '  - from: stale-src\n'
      + '    mode: reference\n'
      + '    into: umbrella-skill\n'
      + '    reason: session detail demotes to the umbrella references\n'
      + 'prunings: []\n'
      + '```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: yaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: yaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    await skills.create('umbrella-skill', basicBody('umbrella-skill'), 'foreground')
    await skills.create('stale-src', basicBody('stale-src'), 'foreground')
    await saveUsage(skills.root, new Map([
      ['umbrella-skill', { ...emptyRecord(), created_by: 'agent', created_at: new Date().toISOString(), use_count: 1 }],
      ['stale-src', { ...emptyRecord(), created_by: 'agent', created_at: new Date(Date.now() - 45 * 86_400_000).toISOString(), use_count: 1, last_used_at: new Date(Date.now() - 45 * 86_400_000).toISOString() }],
    ]), nodeEvolutionIo())
    await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(await nodeEvolutionIo().exists(join(skills.root, '.archive', 'stale-src'))).toBe(true)
    expect(await nodeEvolutionIo().exists(join(skills.root, 'umbrella-skill', 'references', 'stale-src.md'))).toBe(true)
    expect((await skills.read('umbrella-skill')) ?? '').toContain('> 详见 references/stale-src.md')
    expect((await skills.read('umbrella-skill')) ?? '').not.toContain('Body of stale-src.')
  })

  it('runs the full LLM-提名→门→吸收→归档→报告 merge chain (P1b)', { timeout: 20_000 }, async () => {
    await tempHome('dsh-curator-merge-chain-')
    // One block: a consolidation nomination from the "LLM" for the stale skill.
    const yaml = '## Structured summary (required)\n```yaml\n'
      + 'consolidations:\n'
      + '  - from: stale-src\n'
      + '    into: umbrella-skill\n'
      + '    reason: absorbs the sibling\n'
      + 'prunings: []\n'
      + '```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: yaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: yaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    const body = basicBody
    await skills.create('umbrella-skill', body('umbrella-skill'), 'foreground')
    await skills.create('stale-src', body('stale-src'), 'foreground')
    // stale-src is 45d idle: inside the stale window (30) but below archive
    // (90), so the deterministic scanner puts it in markStale — the
    // candidate list the LLM recommendation pass sees.
    await saveUsage(skills.root, new Map([
      ['umbrella-skill', { ...emptyRecord(), created_by: 'agent', created_at: new Date().toISOString(), use_count: 1 }],
      ['stale-src', { ...emptyRecord(), created_by: 'agent', created_at: new Date(Date.now() - 45 * 86_400_000).toISOString(), use_count: 1, last_used_at: new Date(Date.now() - 45 * 86_400_000).toISOString() }],
    ]), nodeEvolutionIo())

    await ctx.evolutionCurator.run({ ignoreGates: true })

    // The full chain landed: source archived, umbrella absorbed the body,
    // usage state folded, and the report records the consolidation.
    expect(await nodeEvolutionIo().exists(join(skills.root, '.archive', 'stale-src'))).toBe(true)
    expect(await skills.read('umbrella-skill') ?? '').toContain('consolidated from stale-src')
    const usage = await loadUsage(skills.root, nodeEvolutionIo())
    expect(usage.get('stale-src')?.state).toBe('archived')
    const report = await ctx.evolutionCurator.latestReport()
    expect(report?.consolidated?.some(item => item.from === 'stale-src' && item.into === 'umbrella-skill')).toBe(true)
    ctx.evolutionCurator.stop()
  })

  it('near-duplicate members join the LLM recommendation candidate pool (P2-5)', { timeout: 20_000 }, async () => {
    await tempHome('dsh-curator-dedup-')
    const seen: string[] = []
    const emptyYaml = '## Structured summary (required)\n```yaml\nconsolidations: []\nprunings: []\n```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* (options: { messages: Array<{ content: Array<{ text: string }> }> }) {
        seen.push(options.messages[0]?.content[0]?.text ?? '')
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: emptyYaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: emptyYaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    // Two nearly-identical skills: the deterministic scanner sees nothing
    // (both fresh), only the dedup pool can surface them as candidates.
    // The shared body is a long DISTINCT-word block (dedup compares token
    // SETS, so repetition adds no weight): ~58 shared tokens vs 2 name
    // tokens difference keeps the Jaccard above the 0.95 gate.
    const near = nearBody
    await skills.create('dup-a', near('dup-a'), 'foreground')
    await skills.create('dup-b', near('dup-b'), 'foreground')
    expect(computeDedupGroups({ contents: new Map([['dup-a', near('dup-a')], ['dup-b', near('dup-b')]]) }).groups).toEqual([['dup-a', 'dup-b']])
    await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(seen[0]).toContain('- dup-a')
    expect(seen[0]).toContain('- dup-b')
    ctx.evolutionCurator.stop()
  })

  it('prunings nominations never touch non-stale skills even from the dedup pool (M-3)', { timeout: 20_000 }, async () => {
    await tempHome('dsh-curator-m3-')
    const pruneYaml = '```yaml\nconsolidations: []\nprunings:\n  - name: dup-a\n    reason: duplicate\n```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: pruneYaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: pruneYaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    const near = nearBody
    // Both fresh: in the dedup pool but in NO stale pool.
    await skills.create('dup-a', near('dup-a'), 'foreground')
    await skills.create('dup-b', near('dup-b'), 'foreground')
    await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(await skills.read('dup-a')).not.toBeNull()
    expect(await nodeEvolutionIo().exists(join(skills.root, '.archive', 'dup-a'))).toBe(false)
    ctx.evolutionCurator.stop()
  })

  it('hands the model deterministic prefix clusters as orientation (rc.67 merge heuristic)', async () => {
    await tempHome('dsh-curator-prefix-')
    let captured = ''
    const emptyYaml = '```yaml\nconsolidations: []\nprunings: []\n```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* (options: { messages: unknown[] }) {
        const message = options.messages[0] as { content: Array<{ text?: string }> } | undefined
        captured = message?.content[0]?.text ?? ''
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: emptyYaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: emptyYaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { llmReview: true })
    const nominations = await ctx.evolutionCurator.recommend(['sql-backup', 'SQL-restore', 'unrelated'])
    expect(nominations).toEqual({ prunings: [], consolidations: [], warnings: [] })
    expect(captured).toContain('Prefix clusters observed')
    expect(captured).toContain("'sql'")
    expect(captured).toContain('SQL-restore')
    expect(captured).not.toContain("'unrelated'")
    ctx.evolutionCurator.stop()
  })

  it('a consolidation nomination outside the candidate pool is refused visibly (M-1 backstop)', { timeout: 20_000 }, async () => {
    await tempHome('dsh-curator-m1-')
    const yaml = '```yaml\nconsolidations:\n  - from: plain-skill\n    into: umbrella-skill\n    reason: absorb\nprunings: []\n```\n'
    const ctx = activationReadyContext()
    await provideLlm(ctx, {
      stream: async function* () {
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text: yaml }
        yield { type: 'block-end', index: 0, block: { type: 'text', text: yaml } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
    const skills = ctx.evolutionCurator.skills
    const body = basicBody
    await skills.create('umbrella-skill', body('umbrella-skill'), 'foreground')
    // plain-skill exists in the tree but is neither stale nor duplicated:
    // in NO recommendation pool, so the LLM narrating "merged plain-skill"
    // must be refused before any file move.
    await skills.create('plain-skill', body('plain-skill'), 'foreground')
    await ctx.evolutionCurator.run({ ignoreGates: true })
    expect(await skills.read('plain-skill')).not.toBeNull()
    expect(await nodeEvolutionIo().exists(join(skills.root, '.archive', 'plain-skill'))).toBe(false)
    const report = await ctx.evolutionCurator.latestReport()
    expect(report?.consolidated?.some(item => item.from === 'plain-skill')).toBe(false)
    ctx.evolutionCurator.stop()
  })

  it('latestReport orders by the SAME report time the sweep uses, mtime only as the fallback (S2.9/T3-12, E-54)', { timeout: 30_000 }, async () => {
    const home = await tempHome('dsh-curator-latest-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    const reportsRoot = join(home, 'evolution', 'reports')
    await mkdir(reportsRoot, { recursive: true })
    const base = {
      schemaVersion: 1,
      staleCandidates: [],
      llmNominations: [],
      archiveCandidates: [],
      archived: [],
      failed: [],
    }
    // E-54: filenames are randomUUIDs, never chronological. S2.9/T3-12: the ordering authority is
    // the SAME time口径 the retention sweep applies (`reportTime` in core) — the declared
    // `startedAt`/`at` first, the optional mtime probe only as the fallback. Ordering by mtime
    // alone (the pre-fix behaviour) reported a later-STARTED run as older whenever its write
    // landed earlier: two concurrent runs, or a copied report.
    const aPath = join(reportsRoot, 'curator-aaaa.json')
    const zPath = join(reportsRoot, 'curator-zzzz.json')
    await nodeEvolutionIo().writeText(aPath, JSON.stringify({ ...base, runId: 'startedat-new-but-mtime-old', startedAt: '2026-08-30T01:00:00.000Z', finishedAt: '2026-08-30T01:00:00.000Z' }))
    await nodeEvolutionIo().writeText(zPath, JSON.stringify({ ...base, runId: 'mtime-new', startedAt: '2026-08-29T01:00:00.000Z', finishedAt: '2026-08-29T01:00:00.000Z' }))
    await utimes(aPath, new Date('2026-08-29T00:00:00.000Z'), new Date('2026-08-29T00:00:00.000Z'))
    await utimes(zPath, new Date('2026-08-30T00:00:00.000Z'), new Date('2026-08-30T00:00:00.000Z'))
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24 })
    const report = await ctx.evolutionCurator.latestReport()
    expect(report?.runId).toBe('startedat-new-but-mtime-old')
    // The fallback is still the mtime: a pair that declares NO time at all is ordered by the
    // probe, and the newer write wins.
    const mPath = join(reportsRoot, 'curator-mmmm.json')
    const nPath = join(reportsRoot, 'curator-nnnn.json')
    await nodeEvolutionIo().writeText(mPath, JSON.stringify({ ...base, runId: 'no-stamp-old-mtime' }))
    await nodeEvolutionIo().writeText(nPath, JSON.stringify({ ...base, runId: 'no-stamp-new-mtime' }))
    await utimes(mPath, new Date('2026-09-05T00:00:00.000Z'), new Date('2026-09-05T00:00:00.000Z'))
    await utimes(nPath, new Date('2026-09-06T00:00:00.000Z'), new Date('2026-09-06T00:00:00.000Z'))
    expect((await ctx.evolutionCurator.latestReport())?.runId).toBe('no-stamp-new-mtime')
    ctx.evolutionCurator.stop()
  })

  it('minIdleFailOpen (default true) lets the run through when the agents service is missing (E-54)', async () => {
    await tempHome('dsh-curator-idle-open-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    // Due state + no `agents` service: the idle gate would otherwise block the
    // run forever on a headless/scheduled composition — the default fails open.
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false, curatorIntervalHours: 24, minIdleHours: 2 })
    const open = await ctx.evolutionCurator.run()
    expect(open.skipped).toBeUndefined()
    expect(open.report.runId).toBeTruthy()
    ctx.evolutionCurator.stop()
  })

  it('minIdleFailOpen=false fails closed: a missing agents service defers the run (E-54)', async () => {
    await tempHome('dsh-curator-idle-closed-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: true, autoStart: false, curatorIntervalHours: 24, minIdleHours: 2, minIdleFailOpen: false })
    const closed = await ctx.evolutionCurator.run()
    expect(closed.skipped).toBe('active-session')
    ctx.evolutionCurator.stop()
  })

  it('E-18: stateless composition defers FIRST sight only; the next due run actually curates (0.3.18)', async () => {
    await tempHome('dsh-curator-stateless-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // NO evolutionState service: stateless composition.
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24 })
    const first = await ctx.evolutionCurator.run()
    expect(first.skipped).toBe('first-run-deferred(stateless)')
    const second = await ctx.evolutionCurator.run()
    expect(second.skipped).toBeUndefined()
    expect(second.report.runId).toBeTruthy()
    ctx.evolutionCurator.stop()
  })

  it('E-7: a throwing automatic check is contained and leaves an error report (0.3.18)', async () => {
    const home = await tempHome('dsh-curator-e7-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    ctx.provide('evolutionState', {
      loadCuratorState: async () => { throw new Error('state store boom') },
      saveCuratorState: async () => {},
      transactCuratorState: async () => {},
    })
    await ctx.plugin(EvolutionCurator, { enabled: false })
    const curator = ctx.evolutionCurator as unknown as { autoCheck(): Promise<void> }
    await expect(curator.autoCheck()).resolves.toBeUndefined()
    const files = await readdir(join(home, 'evolution', 'reports'))
    expect(files.some(name => name.startsWith('curator-error-'))).toBe(true)
  })

  it('V4-22: error reports are recycled on a failing auto-check and budgeted independently (F-327)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-curator-v4-22-'))
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      // Seed 25 error reports (no startedAt; the writer's `at` stamp is IDENTICAL
      // on all of them) and 5 real reports, simulating a host that has been
      // failing repeatedly. mtimes are spread so the OLDEST eviction is
      // deterministic: the declared instants tie, the mtime breaks the tie, and
      // the order is total — V5-22 (same-second mtimes left the target undefined)
      // and the v46 CI run (the tie fell through to readdir order, alphabetical on
      // NTFS and a directory hash on ext4) are the two shapes this pins.
      const reports = join(home, 'evolution', 'reports')
      await mkdir(reports, { recursive: true })
      for (let i = 0; i < 25; i += 1) {
        const path = join(reports, `curator-error-${i}.json`)
        await writeFile(path, JSON.stringify({ runId: `e${i}`, failed: true, error: 'x', at: new Date().toISOString() }))
        const stamp = new Date(Date.now() - (25 - i) * 60_000)
        await utimes(path, stamp, stamp)
      }
      for (let i = 0; i < 5; i += 1) {
        const path = join(reports, `curator-real-${i}.json`)
        await writeFile(path, JSON.stringify({ runId: `r${i}`, startedAt: new Date().toISOString() }))
        const stamp = new Date(Date.now() - (5 - i) * 60_000)
        await utimes(path, stamp, stamp)
      }
      const ctx = activationReadyContext()
      await ctx.plugin(EvolutionIoRegistry)
      await ctx.plugin(NodeIo)
      let loads = 0
      ctx.provide('evolutionState', {
        // First load (autoCheck) throws; the later manual run() sees a valid state.
        loadCuratorState: async () => {
          loads += 1
          if (loads === 1) throw new Error('state store boom')
          return { lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }
        },
        saveCuratorState: async () => {},
        transactCuratorState: async () => {},
      })
      await ctx.plugin(EvolutionCurator, { enabled: false })
      // A failing auto-check writes an error report AND recycles history.
      await (ctx.evolutionCurator as unknown as { autoCheck(): Promise<void> }).autoCheck()
      // A subsequent SUCCESSFUL run also recycles (every run end, not only success).
      await ctx.evolutionCurator.run({ ignoreGates: true })
      const files = await readdir(reports)
      const errors = files.filter(name => name.startsWith('curator-error-') && name.endsWith('.json'))
      const real = files.filter(name => name.startsWith('curator-') && name.endsWith('.json') && !name.startsWith('curator-error-'))
      // Error reports get their own cap (≤10); real reports keep the 20 window.
      expect(errors.length).toBeLessThanOrEqual(10)
      expect(real.length).toBeLessThanOrEqual(20)
      // The real window is NOT polluted by the error burst: at least 5 seeded
      // real reports survive (well under the 20 cap).
      expect(real.length).toBeGreaterThanOrEqual(5)
      // V5-22: the OLDEST 15 error reports are the eviction targets (25 → 10
      // cap), so the newest 10 survive and the oldest is deterministically gone.
      expect(errors).toContain('curator-error-24.json')
      expect(errors).not.toContain('curator-error-0.json')
      for (let i = 0; i < 15; i += 1) {
        expect(errors).not.toContain(`curator-error-${i}.json`)
      }
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      await rm(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  })

  it('V4-44: warns when a numeric curator config must be clamped', async () => {
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    // Direct construction bypasses the schema `.min(1)`; the assembly clamp
    // must warn loudly.
    new EvolutionCurator(ctx, { enabled: false, curatorIntervalHours: vol(0), staleAfterDays: vol(NaN) as never })
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('falling back to the default'))
    warnSpy.mockRestore()
  })

  it('F-364 / S3 (0.18.1): a throwing LLM stream is contained by recommend AND names itself in the warnings', async () => {
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await provideLlm(ctx, {
      stream: async function* () { throw new Error('llm provider down') },
    })
    ctx.provide('evolutionPolicy', { get: () => ({ curatorModel: 'model-x' }) })
    await ctx.plugin(EvolutionCurator, { enabled: true, llmReview: true, curatorIntervalHours: 24 })
    const spy = vi.spyOn(ctx.logger, 'warn')
    const nominations = await (ctx.evolutionCurator as unknown as { recommend(names: string[]): Promise<{ prunings: string[]; consolidations: unknown[]; warnings: string[] }> }).recommend(['sql-backup', 'SQL-restore'])
    // E-52: the swallow must be observable — warn, and no nominations, no throw.
    // 0.18.1 (S3): the warning is the DURABLE record, not just a log line. A bare
    // `warnings: []` made "the pass threw" and "the pass looked and found nothing"
    // the same fact, because the run report only carries `nominationsWarnings` when
    // it is non-empty (evolution-core/src/curator.ts:138,170).
    expect(nominations.prunings).toEqual([])
    expect(nominations.consolidations).toEqual([])
    expect(nominations.warnings.join('\n')).toContain('LLM nomination pass failed: llm provider down')
    expect(nominations.warnings.join('\n')).toContain('NOT "nothing to nominate"')
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('LLM nomination pass failed'))
    spy.mockRestore()
  })
})

it('V9-02: a bundled-marker agent skill produces no failed archive step through run() (0.3.50)', async () => {
  await tempHome('dsh-curator-v902-')
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  await ctx.plugin(EvolutionCurator, { enabled: true })
  const skills = ctx.evolutionCurator.skills
  const body = (name: string, text: string) => `---\nname: ${name}\ndescription: ${text}\n---\n${text}\n`
  await skills.create('marker-skill', body('marker-skill', 'Marker body.'), 'foreground')
  // Bundled marker on the ACTIVE tree: SkillLibrary.list reports protectedBy,
  // so the production protectedNameMap carries it (V8-14 wired this into the
  // engine's signature and the scope view, but run() stayed 4-argument — the
  // missing-argument case this test guards).
  await writeFile(join(skills.root, 'marker-skill', '.bundled'), '', 'utf8')
  const old = new Date(Date.now() - 200 * 86_400_000).toISOString()
  await saveUsage(skills.root, new Map([['marker-skill', {
    created_by: 'agent', created_at: old, use_count: 1, view_count: 0, patch_count: 0,
    last_used_at: old, last_viewed_at: null, last_patched_at: null,
    state: 'active', pinned: false, archived_at: null,
  }]]), nodeEvolutionIo())
  const result = await ctx.evolutionCurator.run({ ignoreGates: true })
  // The marker-protected skill never entered the archive candidate pool —
  // no error entries (a 4-arg call would put it through the candidate gate
  // and surface the deleteProtection refusal as an error), and it is not
  // archived.
  expect(result.errors).toEqual([])
  expect(result.archived).not.toContain('marker-skill')
})

it('V8-14: a marker-protected agent skill is protected, never also managed (0.3.47)', () => {
  const record: UsageRecord = {
    created_by: 'agent', created_at: '2026-01-01T00:00:00.000Z', use_count: 1, view_count: 0, patch_count: 0,
    last_used_at: '2026-01-02T00:00:00.000Z', last_viewed_at: null, last_patched_at: null,
    state: 'active', pinned: false, archived_at: null, quality_warn: false,
  }
  const usage = new Map([['marker-skill', record]])
  const config = {
    manageUnmanaged: false,
    pruneBuiltins: false,
    staleAfterDays: 30,
    archiveAfterDays: 90,
    excludeSkillNames: new Set<string>(),
    referencedSkillNames: new Set<string>(),
    bundledNames: new Set<string>(),
  }
  const protectedNames = new Map([['marker-skill', 'pinned marker']])
  const view = computeScopeView(usage, config, protectedNames)
  expect(view.protected).toContain('marker-skill')
  expect(view.managed).not.toContain('marker-skill')
  const transitions = computeLifecycleTransitions(usage, config, new Date(), undefined, protectedNames)
  expect(transitions.archive).not.toContain('marker-skill')
})

describe('P2-5 (v15)/v16: control-plane mutators serialize on the mutex chain', () => {
  it('restore() queues behind a held mutex, resumes on release, and never spins the event loop', async () => {
    // The queue wait uses a REAL macro-task boundary: under the v15 draft
    // (while running: await an already-resolved promise) this exact sequence
    // starves micro-tasks, the 100ms timer never fires and the test hangs —
    // so this test is also the spin-regression detector.
    await tempHome('dsh-curator-queue-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, autoStart: false })
    const curator = ctx.evolutionCurator
    // Hold the mutex exactly the way run()/consolidate() hold it.
    const internals = curator as unknown as { acquireMutex(): Promise<() => void> }
    const release = await internals.acquireMutex()
    let done = false
    const pending = curator.restore('ghost-skill').then((result) => { done = true; return result })
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(done).toBe(false)
    release()
    const result = await pending
    expect(done).toBe(true)
    // No .archive entry exists — the structured refusal (not the outcome)
    // is what proves restoreMutate ran after the mutex was released.
    expect(result.ok).toBe(false)
  })

  it('a manual run() arriving behind queued control-plane work skips (already-running)', async () => {
    await tempHome('dsh-curator-queue2-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, autoStart: false })
    const curator = ctx.evolutionCurator
    const internals = curator as unknown as { acquireMutex(): Promise<() => void> }
    const release = await internals.acquireMutex()
    let restoreDone = false
    const pendingRestore = curator.restore('ghost-skill').then((result) => { restoreDone = true; return result })
    // run() must SKIP while control-plane work is queued/active.
    const outcome = await curator.run()
    expect(outcome.skipped).toBe('already-running')
    expect(restoreDone).toBe(false)
    release()
    await pendingRestore
    expect(restoreDone).toBe(true)
  })
})

it('P3 (v17): two queued control-plane mutators run SERIALLY (no overlap, FIFO)', async () => {
  await tempHome('dsh-curator-fifo-')
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, autoStart: false })
  const curator = ctx.evolutionCurator
  // Instrument the two mutator bodies to detect overlap.
  const events: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  const internals = curator as unknown as {
    restoreMutate(name: string): Promise<{ ok: boolean; message: string }>
    consolidateMutate(target: string, sources: string[]): Promise<{ ok: boolean; message: string }>
    acquireMutex(): Promise<() => void>
    restore(name: string): Promise<{ ok: boolean; message: string }>
    consolidate(target: string, sources: string[]): Promise<{ ok: boolean; message: string }>
  }
  internals.restoreMutate = async (name: string) => {
    events.push('restore:start')
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise(resolve => setTimeout(resolve, 30))
    inFlight -= 1
    events.push('restore:end')
    return { ok: false, message: `not in .archive (${name})` }
  }
  internals.consolidateMutate = async (target: string) => {
    events.push('consolidate:start')
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise(resolve => setTimeout(resolve, 30))
    inFlight -= 1
    events.push('consolidate:end')
    return { ok: false, message: `not in tree (${target})` }
  }
  const release = await internals.acquireMutex()
  const restoreDone = internals.restore('a').then(() => { events.push('restore:done') })
  const consolidateDone = internals.consolidate('t', ['a']).then(() => { events.push('consolidate:done') })
  await new Promise(resolve => setTimeout(resolve, 60))
  // While the mutex is held, NEITHER mutator may have started.
  expect(events.filter(e => e.endsWith(':start'))).toEqual([])
  release()
  await Promise.all([restoreDone, consolidateDone])
  // Serial: no overlap, FIFO order (restore queued first, runs first;
  // its .then continuation completes before consolidate starts — the
  // mutex hands over only at release()).
  expect(maxInFlight).toBe(1)
  expect(events).toEqual(['restore:start', 'restore:end', 'restore:done', 'consolidate:start', 'consolidate:end', 'consolidate:done'])
})

it('v17: a REAL in-flight run holds the mutex — a second run skips (already-running)', async () => {
  await tempHome('dsh-curator-runvs-')
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, autoStart: false })
  const curator = ctx.evolutionCurator
  let started = 0
  let releaseFirst!: () => void
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve })
  const internals = curator as unknown as { runCore(options?: { ignoreGates?: boolean; dryRun?: boolean }): Promise<unknown> }
  internals.runCore = async () => {
    started += 1
    await gate
    return { stale: [], archived: [], errors: [], report: { runId: 'held', startedAt: '', finishedAt: '', durationMs: 0 }, skipped: undefined }
  }
  const first = curator.run()
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(started).toBe(1)
  const second = await curator.run()
  expect(second.skipped).toBe('already-running')
  releaseFirst()
  const firstOutcome = await first
  expect(started).toBe(1)
  expect(firstOutcome.report.runId).toBe('held')
})

it('F-14 (v18): curatorProvider defaults to deepseek-official and is configurable', () => {
  const schema = EvolutionCurator.Config as unknown as {
    ['~standard']: { validate(input: unknown): { value: { curatorProvider: string } } }
  }
  expect(schema['~standard'].validate({}).value.curatorProvider).toBe('deepseek-official')
  expect(schema['~standard'].validate({ curatorProvider: 'local-llm' }).value.curatorProvider).toBe('local-llm')
})

it('P1-10 (v38): an unvalidated usage-sidecar key reaches no path, no suppression and no prompt', { timeout: 20_000 }, async () => {
  const home = await tempHome('dsh-curator-poison-key-')
  const base = nodeEvolutionIo()
  const probed: string[] = []
  let captured = ''
  const emptyYaml = '## Structured summary (required)\n' + '```yaml\nconsolidations: []\nprunings: []\n```\n'
  const ctx = activationReadyContext()
  await provideLlm(ctx, {
    stream: async function* (options: { messages: Array<{ content: Array<{ text?: string }> }> }) {
      captured = options.messages[0]?.content[0]?.text ?? ''
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: emptyYaml }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: emptyYaml } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await ctx.plugin(EvolutionIoRegistry)
  // Every exists() probe is recorded, so an out-of-root one is PROVEN, not inferred.
  ctx.evolutionIo.registerProvider({
    name: 'spy-node',
    ...base,
    exists: async (path: string) => { probed.push(path); return await base.exists(path) },
  }, { default: true })
  await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
  const skills = ctx.evolutionCurator.skills
  await skills.create('stale-real', basicBody('stale-real'), 'foreground')
  await skills.create('idle-real', basicBody('idle-real'), 'foreground')
  const idle200 = new Date(Date.now() - 200 * 86_400_000).toISOString()
  const idle45 = new Date(Date.now() - 45 * 86_400_000).toISOString()
  // Both poisoned keys live ONLY in the sidecar (parseUsage sanitizes values,
  // never keys): one is archivable, the other is stale and therefore
  // prompt-eligible through the recommendation pool.
  const POISON_ARCHIVE = '../../escaped-marker'
  const POISON_PROMPT = '../../escaped-prompt'
  await saveUsage(skills.root, new Map([
    ['stale-real', { ...emptyRecord(), created_by: 'agent', created_at: idle200, use_count: 1, view_count: 1, last_viewed_at: idle45, state: 'active' }],
    ['idle-real', { ...emptyRecord(), created_by: 'agent', created_at: idle200, use_count: 1, last_used_at: idle200, state: 'active' }],
    [POISON_ARCHIVE, { ...emptyRecord(), created_by: 'agent', created_at: idle200, use_count: 1, last_used_at: idle200, state: 'active' }],
    [POISON_PROMPT, { ...emptyRecord(), created_by: 'agent', created_at: idle200, use_count: 1, view_count: 1, last_viewed_at: idle45, state: 'active' }],
  ]), base)
  // A REAL bundled marker sits exactly where the poisoned key resolves to:
  // join(root, '.archive', '../../escaped-marker') = <home>/escaped-marker.
  await mkdir(join(home, 'escaped-marker'), { recursive: true })
  await writeFile(join(home, 'escaped-marker', '.bundled'), '')
  const warnSpy = vi.spyOn(ctx.logger, 'warn')
  const result = await ctx.evolutionCurator.run({ ignoreGates: true })
  // (a) nothing outside the skills root was ever probed
  expect(probed.some(path => relative(resolve(skills.root), resolve(path)).startsWith('..'))).toBe(false)
  // (b) the poisoned key never reached the suppression sidecar
  expect(await loadSuppressedNames(skills.root, base)).not.toContain(POISON_ARCHIVE)
  // (c) the raw key never became prompt text for the model
  expect(captured).toContain('stale-real')
  expect(captured).not.toContain('escaped')
  // The refusal is loud, and the run keeps its real work (0.3.18 idleness scale).
  expect(warnSpy.mock.calls.some(call => String(call[0]).includes('usage sidecar key'))).toBe(true)
  expect(result.archived).toContain('idle-real')
  warnSpy.mockRestore()
  ctx.evolutionCurator.stop()
})

it('P2-17 (v38): a FAILED archive does not read as "already archived" for its merge nomination', { timeout: 20_000 }, async () => {
  await tempHome('dsh-curator-p217-')
  const yaml = [
    '## Structured summary (required)',
    '```yaml',
    'consolidations:',
    '  - from: narrow-src',
    '    into: umbrella-skill',
    '    reason: absorbs the sibling',
    'prunings:',
    '  - name: narrow-src',
    '```',
  ].join('\n')
  const ctx = activationReadyContext()
  await provideLlm(ctx, {
    stream: async function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: yaml }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: yaml } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  ctx.provide('evolutionState', {
    loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
    saveCuratorState: async () => {},
    transactCuratorState: async () => {},
  })
  await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
  const skills = ctx.evolutionCurator.skills
  await skills.create('umbrella-skill', basicBody('umbrella-skill'), 'foreground')
  await skills.create('narrow-src', basicBody('narrow-src'), 'foreground')
  // narrow-src is 45d idle: stale (so it IS in the LLM pool) and nominated BOTH
  // as a pruning (-> archive candidate) and as a consolidation source.
  await saveUsage(skills.root, new Map([
    ['umbrella-skill', { ...emptyRecord(), created_by: 'agent', created_at: new Date().toISOString(), use_count: 1 }],
    ['narrow-src', { ...emptyRecord(), created_by: 'agent', created_at: new Date(Date.now() - 45 * 86_400_000).toISOString(), use_count: 1, last_used_at: new Date(Date.now() - 45 * 86_400_000).toISOString() }],
  ]), nodeEvolutionIo())
  // The documented transient failure (write lock held): the FIRST archive attempt
  // refuses, the retry inside consolidate() finds the lock gone.
  const realArchive = skills.archive.bind(skills)
  let attempts = 0
  const archiveSpy = vi.spyOn(skills, 'archive').mockImplementation(async (rawName: string, options?: Parameters<typeof skills.archive>[1], origin?: Parameters<typeof skills.archive>[2], change?: Parameters<typeof skills.archive>[3], rootHeld?: boolean, namespaceHeld?: boolean) => {
    attempts += 1
    if (rawName === 'narrow-src' && attempts === 1) {
      return { ok: false, message: 'Skill "narrow-src" is being written (write lock present); retry archiving once the write completes.' }
    }
    return await realArchive(rawName, options, origin, change, rootHeld, namespaceHeld)
  })
  const result = await ctx.evolutionCurator.run({ ignoreGates: true })
  archiveSpy.mockRestore()
  // The lifecycle archive failure is reported, never silent ...
  expect(result.errors.some(error => error.startsWith('narrow-src:') && error.includes('write lock present'))).toBe(true)
  // ... and the nominated merge still RUNS instead of being skipped because the
  // failed archive's name sat in the candidate list.
  expect(result.archived).toContain('narrow-src')
  const report = await ctx.evolutionCurator.latestReport()
  expect(report?.consolidated).toEqual([{ from: 'narrow-src', into: 'umbrella-skill' }])
  expect(await nodeEvolutionIo().exists(join(skills.root, '.archive', 'narrow-src'))).toBe(true)
  expect(await skills.read('umbrella-skill') ?? '').toContain('consolidated from narrow-src')
  ctx.evolutionCurator.stop()
})

it('P2-18 (v38): the executed consolidation carries its mode into the run report', { timeout: 20_000 }, async () => {
  await tempHome('dsh-curator-p218-')
  // Exactly the shape the family prompt template prints: the mode line carries
  // a trailing YAML comment (P1-9), and the executed mode must survive (P2-18).
  const yaml = [
    '## Structured summary (required)',
    '```yaml',
    'consolidations:',
    '  - from: stale-src  # narrow-but-valuable detail',
    '    mode: reference  # optional - ONLY for a demote',
    '    into: umbrella-skill',
    '    reason: session detail belongs under the umbrella',
    'prunings: []',
    '```',
  ].join('\n')
  const ctx = activationReadyContext()
  await provideLlm(ctx, {
    stream: async function* () {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: yaml }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: yaml } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  ctx.provide('evolutionState', {
    loadCuratorState: async () => ({ lastRunAt: Date.now() - 30 * 86_400_000, runCount: 1, lastSummary: 'seed', paused: false }),
    saveCuratorState: async () => {},
    transactCuratorState: async () => {},
  })
  await ctx.plugin(EvolutionCurator, { enabled: true, curatorIntervalHours: 24, llmReview: true })
  const skills = ctx.evolutionCurator.skills
  await skills.create('umbrella-skill', basicBody('umbrella-skill'), 'foreground')
  await skills.create('stale-src', basicBody('stale-src'), 'foreground')
  await saveUsage(skills.root, new Map([
    ['umbrella-skill', { ...emptyRecord(), created_by: 'agent', created_at: new Date().toISOString(), use_count: 1 }],
    ['stale-src', { ...emptyRecord(), created_by: 'agent', created_at: new Date(Date.now() - 45 * 86_400_000).toISOString(), use_count: 1, last_used_at: new Date(Date.now() - 45 * 86_400_000).toISOString() }],
  ]), nodeEvolutionIo())
  await ctx.evolutionCurator.run({ ignoreGates: true })
  const report = await ctx.evolutionCurator.latestReport()
  expect(report?.consolidated).toEqual([{ from: 'stale-src', into: 'umbrella-skill', mode: 'reference' }])
  // The demote really ran (append would have copied the body into the umbrella).
  expect(await nodeEvolutionIo().exists(join(skills.root, 'umbrella-skill', 'references', 'stale-src.md'))).toBe(true)
  expect(await skills.read('umbrella-skill') ?? '').not.toContain('Body of stale-src.')
  ctx.evolutionCurator.stop()
})

it('P2-4 (v38): a backend without the mtime probe still recycles error reports', { timeout: 20_000 }, async () => {
  const home = await tempHome('dsh-curator-no-mtime-')
  const reports = join(home, 'evolution', 'reports')
  await mkdir(reports, { recursive: true })
  // 25 error reports in the writer's own shape: `at`, no `startedAt`.
  for (let i = 0; i < 25; i += 1) {
    await writeFile(
      join(reports, `curator-error-${i}.json`),
      JSON.stringify({ runId: `e${i}`, failed: true, error: 'x', at: new Date(Date.now() - (25 - i) * 60_000).toISOString() }),
    )
  }
  const { mtime: _omitMtime, ...probeLess } = nodeEvolutionIo()
  void _omitMtime
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  // `mtime` is an OPTIONAL probe (E-71): this backend omits it, so every report
  // used to be unorderable - kept forever, never recycled (P2-4).
  ctx.evolutionIo.registerProvider({ name: 'no-mtime', ...probeLess }, { default: true })
  ctx.provide('evolutionState', {
    loadCuratorState: async () => { throw new Error('state store boom') },
    saveCuratorState: async () => {},
    transactCuratorState: async () => {},
  })
  await ctx.plugin(EvolutionCurator, { enabled: false })
  // A failing auto-check writes one more error report AND runs retention.
  await (ctx.evolutionCurator as unknown as { autoCheck(): Promise<void> }).autoCheck()
  const files = await readdir(reports)
  const errors = files.filter(name => name.startsWith('curator-error-') && name.endsWith('.json'))
  expect(errors.length).toBeLessThanOrEqual(10)
})

it('P2-4 (v38): a rejecting list/mtime probe cannot crash the report reader', { timeout: 20_000 }, async () => {
  const home = await tempHome('dsh-curator-hostile-probe-')
  const reports = join(home, 'evolution', 'reports')
  await mkdir(reports, { recursive: true })
  const base = nodeEvolutionIo()
  // S2.9 (T3-12): the mtime probe is the FALLBACK, so the hostile-probe fixture declares no time
  // of its own — otherwise the declared stamp would answer without ever touching the probe.
  await base.writeText(join(reports, 'curator-last.json'), JSON.stringify({ runId: 'r1' }))
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  // The reader must stay a READER: a rejecting probe is contained and named,
  // never surfaced as a throw (boundary spec: a damaged report answers null).
  ctx.evolutionIo.registerProvider({
    name: 'hostile-mtime',
    ...base,
    mtime: async () => { throw new Error('probe boom') },
  }, { default: true })
  await ctx.plugin(EvolutionCurator, { enabled: false })
  const probeWarn = vi.spyOn(ctx.logger, 'warn')
  await expect(ctx.evolutionCurator.latestReport()).resolves.toBeNull()
  expect(probeWarn.mock.calls.some(call => String(call[0]).includes('found no usable report time'))).toBe(true)
  probeWarn.mockRestore()
  // ...and the declared stamp does NOT need the probe at all: a report that declares its own
  // `startedAt` is the latest even while every mtime read rejects.
  await base.writeText(join(reports, 'curator-declared.json'), JSON.stringify({ runId: 'declared', startedAt: '2026-09-12T00:00:00.000Z' }))
  await expect(ctx.evolutionCurator.latestReport()).resolves.toMatchObject({ runId: 'declared' })
  // The rejecting LISTING is the second read path of the same reader.
  const listCtx = activationReadyContext()
  await listCtx.plugin(EvolutionIoRegistry)
  listCtx.evolutionIo.registerProvider({
    name: 'hostile-list',
    ...base,
    list: async (path: string) => {
      if (path.endsWith('reports')) throw new Error('list boom')
      return await base.list(path)
    },
  }, { default: true })
  await listCtx.plugin(EvolutionCurator, { enabled: false })
  const listWarn = vi.spyOn(listCtx.logger, 'warn')
  await expect(listCtx.evolutionCurator.latestReport()).resolves.toBeNull()
  expect(listWarn.mock.calls.some(call => String(call[0]).includes('could not list the reports directory'))).toBe(true)
  listWarn.mockRestore()
})


