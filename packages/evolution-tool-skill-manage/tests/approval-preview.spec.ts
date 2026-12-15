// @tier ci-only
/**
 * The staged skill write's PREVIEW: what the replay would store, resolved without writing.
 *
 * Driven through the real registration (`ctx.evolutionApproval.previewOf('skill')`), because the wiring is
 * half the contract: the package that runs the replay is the package that must answer the preview. The
 * bytes come from the same helpers the write path uses, so these cases pin the two rules that would
 * otherwise drift: the stage-time anchor decides availability, and the body on disk is the frontmatter-
 * normalized content with exactly one trailing newline.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import EvolutionApproval from '@deepseek-ai/dsh-evolution-approval'
import SkillUsageRegistry from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import { contentHash } from '@deepseek-ai/dsh-evolution-core'
import { normalizeFrontmatter } from '@deepseek-ai/dsh-evolution-core/skills'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as ToolSkillManage from '../src/index.ts'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'

const BODY = '---\nname: preview-skill\ndescription: preview probe\n---\nBody.\n'

async function setup(): Promise<{ ctx: Context; root: string; home: string | undefined; preview: (args: unknown) => Promise<unknown> }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-approval-preview-'))
  const home = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const ctx = activationReadyContext()
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  await ctx.plugin(SkillUsageRegistry, { root })
  // The approval service declares `evolutionState`; without it the plugin stays pending and the
  // routes/runner/preview this spec reads would never exist.
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async () => {},
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  await ctx.plugin(ToolSkillManage)
  // The runner (and its preview companion) is registered inside the tool's
  // `ctx.inject(['evolutionApproval'])` callback, which lands a tick later.
  for (let attempt = 0; attempt < 20 && ctx.evolutionApproval.previewOf('skill') === undefined; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  await mkdir(join(root, 'evolution', 'skills', 'preview-skill'), { recursive: true })
  await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'SKILL.md'), BODY)
  const preview = ctx.evolutionApproval.previewOf('skill')
  if (preview === undefined) throw new Error('the skill preview was not registered')
  return { ctx, root, home, preview: async (args: unknown) => await preview(args) }
}

const fixtures: Array<{ root: string; home: string | undefined }> = []
afterEach(async () => {
  for (const entry of fixtures.splice(0)) {
    if (entry.home === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = entry.home
    await rm(entry.root, { recursive: true, force: true })
  }
})

async function mount(): Promise<Awaited<ReturnType<typeof setup>>> {
  const fixture = await setup()
  fixtures.push({ root: fixture.root, home: fixture.home })
  return fixture
}

describe('the staged skill write preview', () => {
  it('shows the body the write path would store, from the bytes on disk', async () => {
    const { preview } = await mount()
    // Deliberately un-normalized input: the write path normalizes frontmatter and trims the tail, and
    // the preview must advertise exactly what lands.
    const content = '---\nname: "preview-skill"\ndescription: preview probe\n---\nBody changed.\n\n\n'
    const answer = await preview({
      operation: { action: 'update', name: 'preview-skill', content, staged_from_sha256: contentHash(BODY) },
    }) as { available: boolean; path: string; before: string; after: string }
    expect(answer.available).toBe(true)
    expect(answer.path).toBe('SKILL.md')
    expect(answer.before).toBe(BODY)
    expect(answer.after).toBe(normalizeFrontmatter(content).content.trimEnd() + '\n')
  })

  it('refuses to show a diff the approve path would refuse (stale anchor)', async () => {
    const { preview } = await mount()
    const answer = await preview({
      operation: { action: 'update', name: 'preview-skill', content: BODY, staged_from_sha256: contentHash('something else') },
    }) as { available: boolean; reason: string }
    expect(answer.available).toBe(false)
    expect(answer.reason).toContain('在这次写入暂存之后发生了变化')
  })

  it('resolves a patch with the library matcher, and says so when the old text is gone', async () => {
    const { preview } = await mount()
    const applied = await preview({
      operation: { action: 'patch', summary: 'test patch', name: 'preview-skill', old_string: 'Body.', new_string: 'Patched body.', staged_from_sha256: contentHash(BODY) },
    }) as { available: boolean; after: string }
    expect(applied.available).toBe(true)
    expect(applied.after).toContain('Patched body.')
    const missing = await preview({
      operation: { action: 'patch', summary: 'test patch', name: 'preview-skill', old_string: 'not in the body', new_string: 'x', staged_from_sha256: contentHash(BODY) },
    }) as { available: boolean; reason: string }
    expect(missing.available).toBe(false)
    expect(missing.reason).toContain('会被拒绝')
  })

  it('T1-05: a section patch preview projects the same SKILL.md the write path stores', async () => {
    const { root, preview } = await mount()
    const body = BODY.replace('Body.\n', 'Body.\n\n## Extra\n\nDetail text.\n')
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'SKILL.md'), body)
    const answer = await preview({
      operation: {
        action: 'patch',
        name: 'preview-skill',
        section: { heading: 'Extra', content: 'New detail.' },
        staged_from_sha256: contentHash(body),
      },
    }) as { available: boolean; after: string }
    expect(answer.available).toBe(true)
    expect(answer.after).toContain('## Extra\nNew detail.')
    expect(answer.after).not.toContain('Detail text.')
    const missing = await preview({
      operation: {
        action: 'patch',
        name: 'preview-skill',
        section: { heading: 'Absent', content: 'x' },
        staged_from_sha256: contentHash(body),
      },
    }) as { available: boolean; reason: string }
    expect(missing.available).toBe(false)
    expect(missing.reason).toContain('章节改写被拒绝')
  })

  it('issue #29 2a/2b: a restructure with NO stored plan is refused, never re-planned from the current body', async () => {
    const { preview, root } = await mount()
    const body = BODY.replace('Body.\n', 'Body.\n\n## Extra\n\nDetail text.\n')
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'SKILL.md'), body)
    // Pre-fix the preview re-ran the projection and showed a plausible diff for a
    // record approval would refuse. The store now carries the plan (the staging
    // builder writes it); without one the only honest answer is STALE_VERSION,
    // whose recovery is a re-stage — not a diff computed from newer bytes.
    const answer = await preview({ operation: { action: 'restructure', name: 'preview-skill', restructure: [{ heading: 'Extra', to_file: 'references/extra.md' }] } }) as { available: boolean; code?: string; reason: string }
    expect(answer.available).toBe(false)
    expect(answer.code).toBe('STALE_VERSION')
    expect(answer.reason).toContain('没有保存计划')
  })

  it('a staged restructure PLAN is previewed from its own bytes, and a moved target turns it stale', async () => {
    const { preview, root } = await mount()
    const body = BODY.replace('Body.\n', 'Body.\n\n## Extra\n\nDetail text.\n')
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'SKILL.md'), body)
    // The plan shape the staging builder produces: the projected body as a write
    // op with its stage-time `expect`, plus one write op per destination.
    const planned = await preview({
      operation: { action: 'restructure', name: 'preview-skill', restructure: [{ heading: 'Extra', to_file: 'references/extra.md' }] },
      plan: {
        origin: 'foreground',
        ops: [
          { kind: 'write', target: { skill: 'preview-skill', relPath: '' }, content: body.replace('## Extra\n\nDetail text.\n', '> 详见 references/extra.md\n'), expect: { kind: 'present', version: contentHash(body) } },
          { kind: 'write', target: { skill: 'preview-skill', relPath: 'references/extra.md' }, content: '## Extra\n\nDetail text.\n', expect: { kind: 'absent' } },
        ],
      },
    }) as { available: boolean; after?: string; files?: Array<{ path: string; after: string | null }> }
    expect(planned.available).toBe(true)
    expect(planned.after).toContain('> 详见 references/extra.md')
    expect(planned.files).toContainEqual({ path: 'preview-skill/references/extra.md', before: null, after: '## Extra\n\nDetail text.\n' })
    // Any target drifting from its own `expect` makes the WHOLE plan stale.
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'SKILL.md'), body + '\nsibling edit\n')
    const stale = await preview({
      operation: { action: 'restructure', name: 'preview-skill' },
      plan: {
        origin: 'foreground',
        ops: [{ kind: 'write', target: { skill: 'preview-skill', relPath: '' }, content: body, expect: { kind: 'present', version: contentHash(body) } }],
      },
    }) as { available: boolean; code?: string }
    expect(stale.available).toBe(false)
    expect(stale.code).toBe('STALE_VERSION')
  })

  it('B1-2: a delete preview shows the current body and no after bytes', async () => {
    const { preview } = await mount()
    const answer = await preview({ operation: { action: 'delete', name: 'preview-skill', summary: 'delete it' } }) as { available: boolean; path: string; before: string; after: string | null }
    expect(answer).toMatchObject({ available: true, path: 'SKILL.md', before: BODY, after: null })
  })

  it('previews both roots of an extract without writing either', async () => {
    const { root, preview } = await mount()
    await mkdir(join(root, 'evolution', 'skills', 'preview-source'), { recursive: true })
    await mkdir(join(root, 'evolution', 'skills', 'preview-target'), { recursive: true })
    const source = '---\nname: preview-source\ndescription: source\n---\n\n# Source\n\nIntro.\n\n## Details\n\nreusable detail\n\n## Usage\n\nUse it.\n'
    const target = '---\nname: preview-target\ndescription: target\n---\n\n# Target\n\nExisting.\n'
    await writeFile(join(root, 'evolution', 'skills', 'preview-source', 'SKILL.md'), source)
    await writeFile(join(root, 'evolution', 'skills', 'preview-target', 'SKILL.md'), target)
    await writeFile(join(root, 'evolution', 'skills', 'preview-target', '.hermes-managed'), '')
    const answer = await preview({
      operation: { action: 'extract', name: 'preview-source', extract: [{ heading: 'Details', to_skill: 'preview-target' }] },
    }) as { available: boolean; path: string; before: string; after: string; files?: Array<{ path: string; before: string | null; after: string | null }> }
    expect(answer.available).toBe(true)
    expect(answer.path).toBe('preview-source/SKILL.md')
    expect(answer.after).toContain('This capability now lives in preview-target')
    expect(answer.files?.some(file => file.path === 'preview-target/SKILL.md' && file.after?.includes('reusable detail'))).toBe(true)
    expect(await readFile(join(root, 'evolution', 'skills', 'preview-source', 'SKILL.md'), 'utf8')).toBe(source)
  })

  it('T2-04/A19: a SUPPORT-file patch is previewed byte-for-byte, with no SKILL.md frontmatter pass', async () => {
    const { root, preview } = await mount()
    await mkdir(join(root, 'evolution', 'skills', 'preview-skill', 'references'), { recursive: true })
    // A reference doc that OPENS with a `---` fence and carries an unquoted YAML-ish value: the SKILL.md
    // pass would quote it (or refuse outright), while the write path stores the bytes untouched.
    const support = '---\ntitle: a: b\n---\n\nold body\n'
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'references', 'note.md'), support)
    const patched = await preview({
      operation: { action: 'patch', summary: 'test patch', name: 'preview-skill', file_path: 'references/note.md', old_string: 'old body', new_string: 'new body', staged_from_sha256: contentHash(support) },
    }) as { available: boolean; after: string }
    expect(patched.available).toBe(true)
    // Identical to the write path's rule for a support file: no normalization, trimEnd + one newline.
    expect(patched.after).toBe('---\ntitle: a: b\n---\n\nnew body\n')
    // The SKILL.md path keeps the pass (the control): a quotable frontmatter value is normalized there.
    const skill = await preview({
      operation: { action: 'patch', summary: 'test patch', name: 'preview-skill', old_string: 'Body.', new_string: 'Patched body.', staged_from_sha256: contentHash(BODY) },
    }) as { available: boolean; after: string }
    expect(skill.available).toBe(true)
    expect(skill.after).toContain('Patched body.')
  })

  it('shows a support file byte for byte, and a removal as an empty after', async () => {
    const { root, preview } = await mount()
    await mkdir(join(root, 'evolution', 'skills', 'preview-skill', 'references'), { recursive: true })
    await writeFile(join(root, 'evolution', 'skills', 'preview-skill', 'references', 'note.md'), 'old note\n')
    const written = await preview({
      operation: { action: 'write_file', name: 'preview-skill', file_path: 'references/note.md', file_content: 'new note', staged_from_sha256: contentHash('old note\n') },
    }) as { available: boolean; path: string; before: string; after: string }
    expect(written).toMatchObject({ available: true, path: 'references/note.md', before: 'old note\n', after: 'new note' })
    const removed = await preview({
      operation: { action: 'remove_file', name: 'preview-skill', file_path: 'references/note.md', staged_from_sha256: contentHash('old note\n') },
    }) as { available: boolean; before: string; after: null }
    expect(removed).toMatchObject({ available: true, before: 'old note\n', after: null })
    const absent = await preview({
      operation: { action: 'remove_file', name: 'preview-skill', file_path: 'references/gone.md', staged_from_sha256: 'absent' },
    }) as { available: boolean; reason: string }
    expect(absent.available).toBe(false)
    expect(absent.reason).toContain('不存在，无法移除')
  })

  it('detects a create target that appeared after staging (P1-02)', async () => {
    const { preview } = await mount()
    const stale = await preview({
      operation: { action: 'create', name: 'preview-skill', content: BODY },
    }) as { available: boolean; code?: string }
    expect(stale.available).toBe(false)
    expect(stale.code).toBe('STALE_VERSION')
  })

  it('detects a structural delete whose staged tree changed (P2-05)', async () => {
    const { preview } = await mount()
    const stale = await preview({
      operation: { action: 'delete', name: 'preview-skill', staged_tree_sha256: 'not-the-current-tree' },
    }) as { available: boolean; code?: string }
    expect(stale.available).toBe(false)
    expect(stale.code).toBe('STALE_VERSION')
  })

  it('answers without bytes for operations that have none, and for an unnamed skill', async () => {
    const { preview } = await mount()
    const pinned = await preview({ operation: { action: 'pin', name: 'preview-skill' } }) as { available: boolean; reason: string }
    expect(pinned.available).toBe(false)
    expect(pinned.reason).toContain('no byte-level preview')
    const unnamed = await preview({ operation: { action: 'update' } }) as { available: boolean; reason: string }
    expect(unnamed.reason).toContain('没有指明技能')
  })
})
