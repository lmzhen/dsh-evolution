import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, type RuntimeHostWithServices } from '../../src/rows/runtime.ts'

class FakeCtx {
  readonly provided = new Map<string, unknown>()
  readonly routes = new Map<string, unknown>()
  readonly disposers: Array<() => void | Promise<void>> = []
  readonly entries: Array<{ options: { id: string; config?: Record<string, unknown> } }>
  readonly dshHome: string
  constructor(entries: Array<{ options: { id: string; config?: Record<string, unknown> } }>, dshHome: string) {
    this.entries = entries
    this.dshHome = dshHome
  }
  get(name: string): unknown {
    if (name === 'configEditor') return { entries: () => this.entries }
    if (name === 'profileContext') return { home: this.dshHome }
    if (name === 'connection') return { fetch: { register: (route: { path: string }) => { this.routes.set(route.path, route); return () => { this.routes.delete(route.path) } } } }
    return this.provided.get(name)
  }
  provide(name: string, value: unknown): void { this.provided.set(name, value) }
  on(_name: string, _listener: unknown, _options?: unknown): () => void { return () => {} }
  effect(execute: () => (() => void) | void): void {
    const dispose = execute()
    if (typeof dispose === 'function') this.disposers.push(dispose)
  }
  async dispose(): Promise<void> {
    for (const dispose of this.disposers.reverse()) await dispose()
    this.disposers.length = 0
  }
}

test('runtime provides a required VaultRunLedger-backed run store and keeps task runs across restarts', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'evolution-runtime-runs-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const entries = [{ options: { id: 'skills', config: {} } }, { options: { id: 'memory', config: {} } }, { options: { id: 'evolution-approval', config: {} } }]
  const ctx = new FakeCtx(entries, dshHome)
  const second = new FakeCtx(entries, dshHome)
  try {
    await apply(ctx as unknown as Parameters<typeof apply>[0])
    const host = ctx.provided.get('evolution') as RuntimeHostWithServices
    assert.ok(host.runStore)
    const run = {
      id: 'job-runtime-1', kind: 'curator.nominate' as const, status: 'running' as const, actor: { kind: 'human' as const, id: 'u1' },
      origin: 'ui' as const, trigger: 'session-command' as const, sessionId: 's1', input: { skillIds: ['demo'] }, createdAt: 100, timeoutAt: 200,
    }
    host.runStore!.insert(run)
    assert.equal(host.runStore!.get('job-runtime-1')?.kind, 'curator.nominate')
    await ctx.dispose()
    await apply(second as unknown as Parameters<typeof apply>[0])
    const reopened = second.provided.get('evolution') as RuntimeHostWithServices
    assert.equal(reopened.runStore!.get('job-runtime-1')?.sessionId, 's1')
    await second.dispose()
  } finally {
    try { await ctx.dispose() } catch { /* already closed */ }
    try { await second.dispose() } catch { /* already closed */ }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* Windows handle lag */ }
  }
})
