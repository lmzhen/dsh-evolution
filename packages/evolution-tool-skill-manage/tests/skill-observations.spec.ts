// @tier fast
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { contentHash } from '@deepseek-ai/dsh-evolution-core'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { skillBodyTarget, skillIdentityFromTargetKey, skillSupportTarget } from '@deepseek-ai/dsh-evolution-core/skills'
import { installSkillObservationListener } from '../src/skill-observations.ts'
import { fakeObservationFs, flushObservations, observationVersion, observedContext } from './observation-fixture.ts'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })))
})

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'skill-observations-'))
  roots.push(root)
  return root
}

async function writeSkillFile(root: string, rel: string, content: string): Promise<string> {
  const path = join(root, rel)
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, content, 'utf8')
  return path
}

function observedTarget(root: string, skill: string, rel = '') {
  const path = join(root, skill, rel === '' ? 'SKILL.md' : rel)
  const identityKey = skillIdentityFromTargetKey(realpathSync.native(path))
  expect(identityKey).toBeDefined()
  return rel === ''
    ? { ...skillBodyTarget(skill), identityKey: identityKey! }
    : { ...skillSupportTarget(skill, rel), identityKey: identityKey! }
}

function fsTarget(path: string): FsTarget {
  let targetKey = path
  try { targetKey = realpathSync.native(path) } catch { /* missing path: keep raw */ }
  return { targetKey, displayPath: path } as FsTarget
}

function emitRead(ctx: Context, path: string, actor: object | undefined): void {
  const version = observationVersion(path)
  expect(version).toBeDefined()
  ctx.emit('fs/observed', fsTarget(path), { kind: 'present', version: version! }, actor)
}

type TestPlugin = ((ctx: Context) => void) & { inject: string[] }

function pluginWith(inject: string[], apply: (ctx: Context) => void): TestPlugin {
  return Object.assign(apply, { inject })
}

/**
 * Mount the listener as a real plugin fiber beside an optional `fs` provider.
 *
 * Production topology is two sibling rows under the same parent: the platform
 * fs row and this plugin. The plugin's `inject` intentionally omits `fs`, so
 * Cordis throws on a property read — only `ctx.get('fs')` may answer "is the
 * optional service mounted?". A root `new Context()` + `provide('fs')` (the
 * pre-existing fixture) is fiber-less and hides that difference.
 */
async function mountObservationSibling(root: string, provideFs: boolean): Promise<{
  parent: Context
  consumer: Context
  store: ReturnType<typeof installSkillObservationListener>
}> {
  const parent = new Context()
  if (provideFs) {
    const provider = pluginWith([], scope => {
      ;(scope.provide as unknown as (name: string, value: unknown) => void).call(scope, 'fs', fakeObservationFs)
    })
    await parent.plugin(provider)
  }
  let consumer: Context | undefined
  let store: ReturnType<typeof installSkillObservationListener> | undefined
  const listener = pluginWith([], scope => {
    consumer = scope
    store = installSkillObservationListener(scope, root)
  })
  await parent.plugin(listener)
  if (consumer === undefined || store === undefined) throw new Error('listener plugin did not apply')
  return { parent, consumer, store }
}

function emitSkillResult(ctx: Context, root: string, skill: string, session: object): void {
  ctx.emit('session/event', session as never, { type: 'tool/call', data: { callId: 'skill-call-1', name: 'skill', arguments: '{}' } } as never)
  ctx.emit('session/event', session as never, {
    type: 'tool/result',
    data: {
      isError: false,
      message: {
        source: { callId: 'skill-call-1' },
        content: [{ type: 'text', text: `<skill_content name="${skill}">\n<skill_resources>\nBase directory for this skill: ${join(root, skill)}\n</skill_resources>\n\n<skill_instructions>\nBody text.\n</skill_instructions>\n</skill_content>` }],
      },
    },
  } as never)
}

describe('skill fs observation listener', () => {
  it('records the content hash for the exact session owner', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const bodyPath = await writeSkillFile(root, 'my-skill/SKILL.md', 'body')
    const supportPath = await writeSkillFile(root, 'my-skill/references/a.md', 'support')
    const owner = { agent: { session: {} } }

    emitRead(ctx, bodyPath, owner)
    emitRead(ctx, supportPath, owner)

    await flushObservations()

    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill'))).toEqual({
      version: contentHash('body'),
    })
    await flushObservations()
    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill', 'references/a.md'))).toEqual({
      version: contentHash('support'),
    })
  })

  it('does not share an observation with another session', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const path = await writeSkillFile(root, 'my-skill/SKILL.md', 'body')
    const ownerA = { agent: { session: {} } }
    const ownerB = { agent: { session: {} } }

    emitRead(ctx, path, ownerA)

    await flushObservations()

    expect(store.requirePresent(ownerA.agent.session, observedTarget(root, 'my-skill'))).toBeDefined()
    await flushObservations()
    expect(store.requirePresent(ownerB.agent.session, observedTarget(root, 'my-skill'))).toEqual({ kind: 'unobserved' })
  })

  it('ignores non-skill paths, absent observations, and actor-less events', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const loose = await writeSkillFile(root, 'README.md', 'loose')
    const bodyPath = await writeSkillFile(root, 'my-skill/SKILL.md', 'body')
    const owner = { agent: { session: {} } }

    emitRead(ctx, loose, owner)
    ctx.emit('fs/observed', fsTarget(bodyPath), { kind: 'absent' }, owner)
    emitRead(ctx, bodyPath, undefined)

    await flushObservations()

    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill'))).toEqual({ kind: 'unobserved' })
  })

  it('does not record when the platform version is stale for the current bytes', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const path = await writeSkillFile(root, 'my-skill/SKILL.md', 'old')
    const owner = { agent: { session: {} } }
    const oldVersion = observationVersion(path)

    await writeFile(path, 'new-content', 'utf8')
    ctx.emit('fs/observed', fsTarget(path), { kind: 'present', version: oldVersion! } as never, owner)

    await flushObservations()

    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill'))).toEqual({ kind: 'unobserved' })
  })
  it('T1-03: an unreadable/missing observed path never throws into the platform', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    installSkillObservationListener(ctx, root)
    const owner = { agent: { session: {} } }
    const missing = join(root, 'ghost-skill', 'SKILL.md')
    expect(() => {
      ctx.emit('fs/observed', fsTarget(missing), { kind: 'present', version: 'stale' } as never, owner)
    }).not.toThrow()
  })

  it('bridges a skill tool result into a read-time observation (H5b)', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    await writeSkillFile(root, 'bridged-skill/SKILL.md', '---\nname: bridged-skill\ndescription: bridge probe\n---\n\nBody text.\n')
    const owner = { agent: { session: {} } }
    const session = owner.agent.session
    ctx.emit('session/event', session as never, { type: 'tool/call', data: { callId: 'skill-call-1', name: 'skill', arguments: '{}' } } as never)
    ctx.emit('session/event', session as never, {
      type: 'tool/result',
      data: {
        isError: false,
        message: {
          source: { callId: 'skill-call-1' },
          content: [{ type: 'text', text: `<skill_content name="bridged-skill">\n<skill_resources>\nBase directory for this skill: ${join(root, 'bridged-skill')}\n</skill_resources>\n\n<skill_instructions>\nBody text.\n</skill_instructions>\n</skill_content>` }],
        },
      },
    } as never)
    await flushObservations()
    expect(store.requirePresent(session, observedTarget(root, 'bridged-skill'))).toEqual({ version: contentHash('---\nname: bridged-skill\ndescription: bridge probe\n---\n\nBody text.\n') })
  })

  it('records a skill tool read when fs is a sibling row and this row does not inject it (production topology)', async () => {
    const root = await makeRoot()
    await writeSkillFile(root, 'sibling-skill/SKILL.md', '---\nname: sibling-skill\ndescription: sibling probe\n---\n\nBody text.\n')
    const { consumer, store } = await mountObservationSibling(root, true)
    const session: object = {}
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      emitSkillResult(consumer, root, 'sibling-skill', session)
      await flushObservations()
      await new Promise(resolve => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onRejection)
    }
    expect(rejections).toEqual([])
    expect(store.requirePresent(session, observedTarget(root, 'sibling-skill'))).toEqual({
      version: contentHash('---\nname: sibling-skill\ndescription: sibling probe\n---\n\nBody text.\n'),
    })
  })

  it('records an fs/observed read when fs is a sibling row and this row does not inject it', async () => {
    const root = await makeRoot()
    const bodyPath = await writeSkillFile(root, 'sibling-observed/SKILL.md', 'body')
    const { consumer, store } = await mountObservationSibling(root, true)
    const owner = { agent: { session: {} } }
    emitRead(consumer, bodyPath, owner)
    await flushObservations()
    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'sibling-observed'))).toEqual({ version: contentHash('body') })
  })

  it('does not throw or reject when no fs row is mounted and this row does not inject it', async () => {
    const root = await makeRoot()
    await writeSkillFile(root, 'sibling-missing/SKILL.md', 'body')
    const { consumer } = await mountObservationSibling(root, false)
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      emitSkillResult(consumer, root, 'sibling-missing', {})
      await flushObservations()
      await new Promise(resolve => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onRejection)
    }
    expect(rejections).toEqual([])
  })

  it('clears every observation when the plugin context disposes (HMR)', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const path = await writeSkillFile(root, 'my-skill/SKILL.md', 'body')
    const owner = { agent: { session: {} } }
    emitRead(ctx, path, owner)
    await flushObservations()
    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill'))).toBeDefined()

    await ctx.fiber.dispose()

    await flushObservations()

    expect(store.requirePresent(owner.agent.session, observedTarget(root, 'my-skill'))).toEqual({ kind: 'unobserved' })
  })

})
