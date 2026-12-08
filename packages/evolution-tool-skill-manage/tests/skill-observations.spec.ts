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
import { flushObservations, observationVersion, observedContext } from './observation-fixture.ts'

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
    ctx.emit('fs/observed', fsTarget(path), { kind: 'present', version: oldVersion! }, owner)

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
      ctx.emit('fs/observed', fsTarget(missing), { kind: 'present', version: 'stale' }, owner)
    }).not.toThrow()
  })

  it('bridges a skill tool result into a read-time observation (H5b)', async () => {
    const ctx = observedContext()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    const path = await writeSkillFile(root, 'bridged-skill/SKILL.md', '---\nname: bridged-skill\ndescription: bridge probe\n---\n\nBody text.\n')
    const owner = { agent: { session: {} } }
    const session = owner.agent.session
    ctx.emit('session/event', session, { type: 'tool/call', data: { callId: 'skill-call-1', name: 'skill', arguments: '{}' } })
    ctx.emit('session/event', session, {
      type: 'tool/result',
      data: {
        isError: false,
        message: {
          source: { callId: 'skill-call-1' },
          content: [{ type: 'text', text: `<skill_content name="bridged-skill">\n<skill_resources>\nBase directory for this skill: ${join(root, 'bridged-skill')}\n</skill_resources>\n\n<skill_instructions>\nBody text.\n</skill_instructions>\n</skill_content>` }],
        },
      },
    })
    await flushObservations()
    expect(store.requirePresent(session, observedTarget(root, 'bridged-skill'))).toEqual({ version: contentHash('---\nname: bridged-skill\ndescription: bridge probe\n---\n\nBody text.\n') })
  })

  it('R31-01: a context that never provided `fs` must not throw or reject', async () => {
    // Production mount: the plugin's `inject` does not list `fs`, so the only
    // accessor that may answer "is fs here?" is ctx.get — `ctx.fs` throws
    // inside Session.commit and takes the host down with it.
    const ctx = new Context()
    const root = await makeRoot()
    const store = installSkillObservationListener(ctx, root)
    await writeSkillFile(root, 'unobserved-skill/SKILL.md', '---\nname: unobserved-skill\ndescription: no fs probe\n---\n\nBody text.\n')
    const session: object = {}
    const rejections: unknown[] = []
    const onRejection = (reason: unknown): void => { rejections.push(reason) }
    process.on('unhandledRejection', onRejection)
    try {
      ctx.emit('session/event', session, { type: 'tool/call', data: { callId: 'skill-call-1', name: 'skill', arguments: '{}' } })
      ctx.emit('session/event', session, {
        type: 'tool/result',
        data: {
          isError: false,
          message: {
            source: { callId: 'skill-call-1' },
            content: [{ type: 'text', text: `<skill_content name="unobserved-skill">\n<skill_resources>\nBase directory for this skill: ${join(root, 'unobserved-skill')}\n</skill_resources>\n\n<skill_instructions>\nBody text.\n</skill_instructions>\n</skill_content>` }],
          },
        },
      })
      await flushObservations()
      await new Promise(resolve => setTimeout(resolve, 20))
    } finally {
      process.off('unhandledRejection', onRejection)
    }
    expect(rejections).toEqual([])
    expect(store.requirePresent(session, observedTarget(root, 'unobserved-skill'))).toEqual({ kind: 'unobserved' })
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
