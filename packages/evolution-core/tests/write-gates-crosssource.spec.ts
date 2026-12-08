// @tier fast
import { describe, expect, it } from 'vitest'
import { runWriteGates, skillWriteGateContext, type CrossSourceGate, type WriteGateContext } from '../src/write-gates.ts'

/**
 * SYS-G7-CROSSSOURCE: the cross-source rule is ONE row of the core write-gate
 * table, shared by the tool admission point and the approval replay.
 *
 * These cases pin the rule itself (the tool injects the platform catalog probe):
 * a winner under strict refuses (with replay wording on the replay point), a
 * non-strict deployment warns and proceeds, an unreadable observation is a
 * refusal under strict (never a silent pass), and every root is checked — an
 * extract writes source AND owner.
 */
const createArgs = { action: 'create', name: 'demo', content: '---\nname: demo\ndescription: demo.\n---\n\n# demo\n' }

const context = (crossSource: CrossSourceGate, point: 'admission' | 'execution' = 'admission'): WriteGateContext => ({
  ...skillWriteGateContext({
    policy: undefined,
    confirm: undefined,
    readNames: new Set(['demo']),
    warn: () => {},
    crossSource,
  }, { point, args: createArgs, origin: 'foreground' }),
  warn: () => {},
})

const gateOf = (overrides: Partial<CrossSourceGate> & Pick<CrossSourceGate, 'roots' | 'strict'>): CrossSourceGate => ({
  ...overrides,
  observe: overrides.observe ?? (async () => ({ kind: 'read', winnerOf: () => undefined })),
})

describe('SYS-G7-CROSSSOURCE: the gate row', () => {
  it('refuses a catalog winner under strict and names the root', async () => {
    const refusal = await runWriteGates(context(gateOf({
      roots: ['demo'],
      strict: true,
      observe: async () => ({ kind: 'read', winnerOf: name => name === 'demo' ? { source: 'project-dsh', provider: 'preset' } : undefined }),
    })))
    expect(refusal).toContain('Refused: skill "demo" resolves to a higher-priority "project-dsh" skill (provider "preset")')
    expect(refusal).toContain('edit the "project-dsh" copy or rename')
  })

  it('carries the replay wording only on the replay point', async () => {
    const gate = (replay: boolean): CrossSourceGate => gateOf({
      roots: ['demo'],
      strict: true,
      replay,
      observe: async () => ({ kind: 'read', winnerOf: () => ({ source: 'custom', provider: 'custom' }) }),
    })
    const admission = await runWriteGates(context(gate(false)))
    expect(admission).not.toBeNull()
    expect(admission).not.toContain('在批准时重新检查')
    const replay = await runWriteGates(context(gate(true), 'execution'))
    expect(replay).toContain('（在批准时重新检查：该写入暂存期间目录排名发生了变化）')
  })

  it('warns and proceeds when the deployment is not strict', async () => {
    const warnings: string[] = []
    const refusal = await runWriteGates({
      ...context(gateOf({
        roots: ['demo'],
        strict: false,
        observe: async () => ({ kind: 'read', winnerOf: () => ({ source: 'project-agents', provider: 'preset' }) }),
      })),
      warn: message => { warnings.push(message) },
    })
    expect(refusal).toBeNull()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('which the catalog does NOT serve')
  })

  it('checks EVERY root the write touches (extract writes source AND owner)', async () => {
    const refusal = await runWriteGates(context(gateOf({
      roots: ['source', 'owner'],
      strict: true,
      observe: async () => ({ kind: 'read', winnerOf: name => name === 'owner' ? { source: 'project-dsh', provider: 'preset' } : undefined }),
    })))
    expect(refusal).toContain('skill "owner"')
  })

  it('treats an unreadable observation as a refusal under strict, never a silent pass', async () => {
    const strictRefusal = await runWriteGates(context(gateOf({ roots: ['demo'], strict: true, observe: async () => ({ kind: 'unknown', reason: 'the skills service is not mounted' }) })))
    expect(strictRefusal).toContain('Refused: the cross-source check could not be performed')
    expect(strictRefusal).toContain('the skills service is not mounted')
    const replayed = await runWriteGates(context(gateOf({ roots: ['demo'], strict: true, replay: true, observe: async () => ({ kind: 'unknown', reason: 'catalog down' }) }), 'execution'))
    expect(replayed).toContain('Reject this staged write')
    const warnings: string[] = []
    const soft = await runWriteGates({
      ...context(gateOf({ roots: ['demo'], strict: false, observe: async () => ({ kind: 'unknown', reason: 'catalog down' }) })),
      warn: message => { warnings.push(message) },
    })
    expect(soft).toBeNull()
    expect(warnings).toHaveLength(1)
  })

  it('is skipped entirely when the caller mounts no cross-source facts', async () => {
    const ctx = context(gateOf({ roots: ['demo'], strict: true }))
    const without: WriteGateContext = { ...ctx }
    delete (without as { crossSource?: CrossSourceGate }).crossSource
    expect(await runWriteGates(without)).toBeNull()
  })
})
