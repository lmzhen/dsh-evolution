/**
 * WP0 — real Cordis composition harness over a real temporary Vault.
 *
 * This intentionally does NOT imitate a RowContext with a hand-written fake.
 * `new Context()` / `ctx.provide` / `ctx.plugin` / `fiber.dispose` are the real
 * @deepseek-ai/cordis implementation; `runtime.apply` opens the real Vault on a
 * throw-away DSH_HOME and registers real commands/routes through the provided
 * platform seats. Platform seats that the runtime reads are supplied as plain
 * values on the real context; external platform packages (jobs-local) are
 * loaded separately by attachRealJobs and are never emulated here.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, type Fiber } from '@deepseek-ai/cordis'
import * as runtimeRow from '../../src/rows/runtime.ts'
import { importPlatformModule } from './platform-contract.ts'

/** Config rows the runtime/row kit resolves through configEditor.entries(). */
export const RUNTIME_CONFIG_ROWS = ['skills', 'memory', 'review', 'curator', 'merge', 'maintenance', 'skill-authoring', 'evolution-approval'] as const

export type RowId = 'memory' | 'skills' | 'skill-authoring' | 'skill-search' | 'skill-health' | 'review' | 'evolution-approval' | 'curator' | 'merge' | 'maintenance'

const ROW_MODULES: Record<RowId, string> = {
  memory: '../../src/rows/memory.ts',
  skills: '../../src/rows/skills.ts',
  'skill-authoring': '../../src/rows/skill-authoring.ts',
  'skill-search': '../../src/rows/skill-search.ts',
  'skill-health': '../../src/rows/skill-health.ts',
  review: '../../src/rows/review.ts',
  'evolution-approval': '../../src/rows/evolution-approval.ts',
  curator: '../../src/rows/curator.ts',
  merge: '../../src/rows/merge.ts',
  maintenance: '../../src/rows/maintenance.ts',
}

export interface RealRuntimeOptions {
  /** Capability rows mounted after runtime; default only runtime. */
  readonly rows?: readonly RowId[]
  /** Per-row config objects; unset rows get {}. */
  readonly config?: Partial<Record<(typeof RUNTIME_CONFIG_ROWS)[number] | RowId, Record<string, unknown>>>
  /** Extra platform seat values provided on the real Context before runtime apply. */
  readonly seats?: Record<string, unknown>
  /** Optional platform service keys to look up through real ctx.get during row apply. */
  readonly configure?: (ctx: Context) => void | Promise<void>
}

export interface RealRuntimeHost {
  readonly home: unknown
  readonly paths: { homeDir: string; skillsRoot: string; memoryRoot: string; [key: string]: unknown }
  readonly config: unknown
  readonly diagnostics: unknown
  readonly history: unknown
  readonly jobStore?: unknown
  readonly [key: string]: unknown
}

export interface RealRuntime {
  readonly dir: string
  readonly ctx: Context
  readonly fiber: Fiber
  readonly rowFibers: readonly Fiber[]
  readonly host: RealRuntimeHost
  dispose(options?: { keepDir?: boolean }): Promise<void>
}

/**
 * Mount the real runtime row on a real Cordis Context against a fresh temp home.
 * All configEditor entries are real plain row descriptors (unset roots use the
 * production default layout), and no platform service is replaced by a fake.
 */
export async function createRealRuntime(options: RealRuntimeOptions = {}): Promise<RealRuntime> {
  const dir = await mkdtemp(join(tmpdir(), 'evo-real-cordis-'))
  const ctx = new Context()
  const config = options.config ?? {}
  const entries = RUNTIME_CONFIG_ROWS.map((id) => ({ options: { id, config: config[id] ?? {} } }))
  ctx.provide('profileContext', { home: dir })
  ctx.provide('configEditor', {
    entries: () => entries,
    configuration: () => ({}),
  })
  for (const [name, value] of Object.entries(options.seats ?? {})) ctx.provide(name, value)
  if (options.configure !== undefined) await options.configure(ctx)
  let fiber: Fiber | undefined
  const rowFibers: Fiber[] = []
  let disposed = false
  try {
    fiber = ctx.plugin(runtimeRow as never)
    await fiber
    const host = ctx.get('evolution') as RealRuntimeHost | undefined
    if (host === undefined) throw new Error('real Cordis runtime did not provide evolution host')
    for (const id of options.rows ?? []) {
      const url = new URL(ROW_MODULES[id], import.meta.url).href
      const mod = await import(url)
      const rowFiber = ctx.plugin(mod as never, config[id] ?? {})
      await rowFiber
      rowFibers.push(rowFiber)
    }
    return {
      dir, ctx, fiber, rowFibers, host,
      async dispose(disposeOptions = {}) {
        if (disposed) return
        disposed = true
        let firstError: unknown
        for (const rowFiber of [...rowFibers].reverse()) {
          try { await rowFiber.dispose() } catch (error) { firstError ??= error }
        }
        try { await fiber?.dispose() } catch (error) { firstError ??= error }
        try { await ctx.fiber.dispose() } catch (error) { firstError ??= error }
        if (!disposeOptions.keepDir) {
          try { await rm(dir, { recursive: true, force: true }) } catch (error) { firstError ??= error }
        }
        if (firstError !== undefined) throw firstError
      },
    }
  } catch (error) {
    for (const rowFiber of [...rowFibers].reverse()) { try { await rowFiber.dispose() } catch { /* preserve original error */ } }
    try { await fiber?.dispose() } catch { /* preserve original error */ }
    try { await ctx.fiber.dispose() } catch { /* preserve original error */ }
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/** Like createRealRuntime, but runs `fn` and always disposes even on failure. */
export async function withRealRuntime<T>(options: RealRuntimeOptions, fn: (rt: RealRuntime) => Promise<T> | T): Promise<T> {
  const rt = await createRealRuntime(options)
  try { return await fn(rt) } finally { await rt.dispose() }
}

export interface RealJobs {
  readonly registry: unknown
  readonly startProbeJob: () => { id: string; view: Record<string, unknown> }
  readonly killAndWait: (id: string) => Promise<Record<string, unknown>>
  dispose(): Promise<void>
}

/**
 * Attach the REAL platform LocalJobRegistry package to a real Context. Returns
 * a small probe facade so tests can exercise actual start/get/kill/wait without
 * importing platform internals at module load time.
 */
export async function attachRealJobs(ctx: Context): Promise<RealJobs> {
  const mod = await importPlatformModule<{ LocalJobRegistry?: unknown; default?: unknown }>('dsh-jobs-local')
  const Plugin = mod.LocalJobRegistry ?? mod.default
  if (Plugin === undefined) throw new Error('real dsh-jobs-local package has no LocalJobRegistry export')
  const fiber = ctx.plugin(Plugin as never)
  await fiber
  const jobs = ctx.get('jobs') as Record<string, (...args: unknown[]) => unknown> | undefined
  if (jobs === undefined || typeof jobs.start !== 'function') throw new Error('real LocalJobRegistry did not provide ctx.jobs')
  const detach = (jobs.attachController as (name: string) => () => void)('wp0-real-jobs')
  let settle: ((value: { status: string; detail?: string }) => void) | undefined
  const startProbeJob = (): { id: string; view: Record<string, unknown> } => {
    const id = (jobs.start as (spec: Record<string, unknown>) => string)({
      kind: 'bash',
      label: 'wp0 contract probe',
      run: () => ({
        cancel: (reason?: string) => { settle?.({ status: 'killed', ...(reason === undefined ? {} : { detail: reason }) }) },
        done: new Promise((resolve) => { settle = resolve as (value: { status: string; detail?: string }) => void }),
      }),
    })
    return { id, view: (jobs.get as (id: string) => Record<string, unknown>)(id) }
  }
  const killAndWait = async (id: string): Promise<Record<string, unknown>> => {
    const kill = (jobs.kill as (id: string, caller: undefined, reason?: string) => unknown)(id, undefined, 'wp0 cancel')
    const waited = await (jobs.wait as (id: string, timeout: number) => Promise<Record<string, unknown>>)(id, 2_000)
    return { kill, ...waited }
  }
  let disposed = false
  return {
    registry: jobs,
    startProbeJob,
    killAndWait,
    async dispose() { if (disposed) return; disposed = true; detach(); await fiber.dispose() },
  }
}
