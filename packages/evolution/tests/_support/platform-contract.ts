/**
 * WP0 — locate real platform packages/source for contract tests without adding
 * runtime dependencies. Bare imports are tried first (works inside a full
 * upstream checkout); flat-repo/local runs may point at an installed DSH or the
 * lab overlay through environment variables:
 *   DSH_EVOLUTION_PLATFORM_NODE_MODULES = <node_modules containing @deepseek-ai/*>
 *   DSH_EVOLUTION_PLATFORM_SOURCE       = <upstream packages/ directory>
 * Missing external platform material makes the optional lanes skip with a clear
 * reason; it never turns them into passes.
 */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
export const REPO_ROOT = resolve(here, '../../../..')

function usableNodeModulesRoot(dir: string | undefined): string | undefined {
  if (dir === undefined || dir.length === 0) return undefined
  const full = resolve(dir)
  return existsSync(join(full, '@deepseek-ai', 'dsh-jobs-local', 'package.json')) ? full : undefined
}

/** Root node_modules directory that contains @deepseek-ai/dsh-jobs-local etc. */
export function platformNodeModulesRoot(): string | undefined {
  const env = usableNodeModulesRoot(process.env.DSH_EVOLUTION_PLATFORM_NODE_MODULES)
  if (env !== undefined) return env
  const local = usableNodeModulesRoot(join(REPO_ROOT, 'node_modules'))
  if (local !== undefined) return local
  const appData = process.env.APPDATA
  if (appData !== undefined) {
    const npmGlobal = usableNodeModulesRoot(join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'node_modules'))
    if (npmGlobal !== undefined) return npmGlobal
  }
  return undefined
}

function looksLikePackagesRoot(dir: string): boolean {
  return existsSync(join(dir, 'llm', 'llm', 'src', 'types.ts'))
    && existsSync(join(dir, 'subagent', 'subagent', 'src', 'types.ts'))
    && existsSync(join(dir, 'jobs', 'jobs', 'src', 'index.ts'))
}

/** Upstream `packages/` root (real platform source). */
export function platformSourceRoot(): string | undefined {
  const env = process.env.DSH_EVOLUTION_PLATFORM_SOURCE
  if (env !== undefined && looksLikePackagesRoot(resolve(env))) return resolve(env)
  const local = join(REPO_ROOT, 'packages')
  if (looksLikePackagesRoot(local)) return local
  // Source-only overlay used by this lab; it is not a runtime import root.
  const overlay = 'D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages'
  if (looksLikePackagesRoot(overlay)) return overlay
  return undefined
}

/** True when the optional real-platform jobs package is resolvable. */
export function platformJobsAvailable(): boolean {
  return platformNodeModulesRoot() !== undefined
}

/**
 * Load a real built platform package as ESM. Bare resolution is attempted
 * first; fallback resolves the package's own `main` under the discovered
 * node_modules root so its internal dependencies resolve from that install.
 */
export async function importPlatformModule<T = Record<string, unknown>>(packageName: string): Promise<T> {
  const bare = packageName.startsWith('@') ? packageName : `@deepseek-ai/${packageName}`
  try {
    return await import(bare) as T
  } catch (error) {
    const code = (error as { code?: string } | undefined)?.code
    if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') throw error
  }
  const root = platformNodeModulesRoot()
  if (root === undefined) throw new Error(`real platform package ${bare} unavailable: set DSH_EVOLUTION_PLATFORM_NODE_MODULES to a DSH 0.3.0-rc.4 install's node_modules`)
  const pkgDir = join(root, ...bare.split('/'))
  const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { main?: string; exports?: Record<string, unknown> }
  let entry: unknown = manifest.main ?? 'lib/index.js'
  const dot = manifest.exports?.['.']
  if (dot !== undefined) {
    if (typeof dot === 'string') entry = dot
    else if (dot !== null && typeof dot === 'object') entry = (dot as { import?: unknown; default?: unknown }).import ?? (dot as { default?: unknown }).default ?? entry
  }
  if (typeof entry !== 'string') throw new Error(`cannot resolve entry of real platform package ${bare}`)
  return await import(pathToFileURL(resolve(pkgDir, entry)).href) as T
}

/** Read a real platform source file relative to platformSourceRoot(). */
export function readPlatformSource(relativePath: string): string | undefined {
  const root = platformSourceRoot()
  if (root === undefined) return undefined
  const file = join(root, ...relativePath.split('/'))
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

/** For tests to soundly skip optional external-platform lanes (never to skip in WP10's real gate). */
export function platformSkipReason(kind: 'source' | 'jobs'): string | undefined {
  if (kind === 'source' && platformSourceRoot() === undefined) return 'real platform source unavailable; set DSH_EVOLUTION_PLATFORM_SOURCE=<upstream packages>'
  if (kind === 'jobs' && !platformJobsAvailable()) return 'real platform packages unavailable; set DSH_EVOLUTION_PLATFORM_NODE_MODULES=<dsh node_modules>'
  return undefined
}

// Keep createRequire referenced so test runs can also resolve optional packages in CJS mode without changing import semantics.
export const nodeRequire = createRequire(import.meta.url)
