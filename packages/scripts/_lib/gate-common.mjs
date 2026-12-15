/**
 * Shared helpers/constants for the Evolution 1.0 gate scripts (G01 verify-budget,
 * G02 verify-structure, run-gates). Zero third-party dependencies; Node >= 24.
 *
 * Layouts understood by `locateLayout`:
 *   flat      <root>/packages/evolution/{package.json,src,tests}
 *             <root>/packages/{scripts,evolution-all,evolution-host}
 *   overlay   <root>/packages/evolution/evolution/{package.json,src,tests}
 *             <root>/packages/evolution/{scripts,evolution-all,evolution-host}
 * (overlay = clean rc.2 upstream tree with the 1.0 family copied under packages/evolution)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const LIB_DIR = dirname(fileURLToPath(import.meta.url))
export const SCRIPTS_DIR = dirname(LIB_DIR)

export const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'dist.next', 'dist.previous', 'lib', 'archive', 'out',
  'tmp', 'vendor', '.release-staging', '.release-staging.next', '.release-staging.previous',
  'tsdown', '.cache',
])

/** 10 capability rows (explicit `./rows/<name>` exports; order is the canonical row order). */
export const ROW_NAMES = [
  'memory', 'skills', 'skill-authoring', 'skill-search', 'skill-health',
  'review', 'approval', 'curator', 'merge', 'maintenance',
]

/** all = runtime row + 10 capability rows + bare root UI row (12); host = runtime + 7 rows (8). */
export const ALL_ROWS = ['runtime', ...ROW_NAMES, 'ui']
export const HOST_ROWS = ['runtime', 'memory', 'skills', 'review', 'approval', 'curator', 'merge', 'maintenance']

/** DCR-BUILD-08: 16 keys = root `.` + `./runtime` + 10 explicit rows + `./client` + `./migrate` + `./locale/*.json` + `./package.json`. */
export const EXPORTS_WHITELIST = [
  '.', './runtime', ...ROW_NAMES.map((name) => `./rows/${name}`),
  './client', './migrate', './locale/*.json', './package.json',
]
/** Wildcards allowed in package.json#exports (only the platform plugin-meta locale glob). */
export const ALLOWED_EXPORT_WILDCARDS = new Set(['./locale/*.json'])
/** Explicitly forbidden legacy row export (10 §5.5). */
export const FORBIDDEN_EXPORTS = new Set(['./rows/ui', './rows/*'])

export function toPosix(p) {
  return p.split(sep).join('/')
}

export function relPosix(base, abs) {
  return toPosix(relative(base, abs))
}

/** Recursively collect regular files under `dir` (sorted, symlinks not followed). */
export function walk(dir, opts = {}) {
  const out = []
  const skip = opts.skip ?? SKIP_DIRS
  if (!existsSync(dir)) return out
  const stack = [dir]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const p = join(cur, e.name)
      if (e.isDirectory()) {
        if (skip.has(e.name)) continue
        stack.push(p)
      } else if (e.isFile()) {
        out.push(p)
      }
    }
  }
  return out.sort()
}

/** The ONE line definition: non-empty physical lines (CRLF/LF split, at least one non-whitespace char). */
export function countLines(text) {
  let n = 0
  for (const line of text.split(/\r?\n/)) if (line.trim() !== '') n += 1
  return n
}

export function fileLines(abs) {
  return countLines(readFileSync(abs, 'utf8'))
}

export function readJson(abs) {
  return JSON.parse(readFileSync(abs, 'utf8'))
}

/** Minimal `--flag value` / `--flag=value` / `--switch` parser. */
export function parseCli(argv) {
  const values = {}
  const flags = new Set()
  const rest = []
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]
    if (a === '--') {
      rest.push(...argv.slice(i + 1))
      break
    }
    if (!a.startsWith('--')) {
      rest.push(a)
      continue
    }
    const eq = a.indexOf('=')
    if (eq > 0) {
      values[a.slice(2, eq)] = a.slice(eq + 1)
      continue
    }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      values[key] = next
      i += 1
    } else {
      flags.add(key)
    }
  }
  return { values, flags, rest }
}

/** Walk up from `start` to the repository/upstream root (pnpm-workspace.yaml or packages/evolution). */
export function findRepoRoot(start) {
  let cur = resolve(start)
  for (let i = 0; i < 10; i += 1) {
    if (existsSync(join(cur, 'pnpm-workspace.yaml')) || existsSync(join(cur, 'packages', 'evolution'))) return cur
    const up = dirname(cur)
    if (up === cur) break
    cur = up
  }
  return resolve(start)
}

function firstExisting(paths) {
  for (const p of paths) if (existsSync(p)) return p
  return null
}

/**
 * Locate the 1.0 package + surrounding layout under `root`.
 * Never throws for a non-1.0 tree: returns `packageRoot: null` so callers can exit 2.
 */
export function locateLayout(root) {
  const r = resolve(root)
  const flatPkg = join(r, 'packages', 'evolution')
  const overlayPkg = join(r, 'packages', 'evolution', 'evolution')
  let layout = 'unknown'
  let packageRoot = null
  if (existsSync(join(flatPkg, 'package.json')) && existsSync(join(flatPkg, 'src'))) {
    layout = 'flat'
    packageRoot = flatPkg
  } else if (existsSync(join(overlayPkg, 'package.json')) && existsSync(join(overlayPkg, 'src'))) {
    layout = 'overlay'
    packageRoot = overlayPkg
  }
  const scriptsCandidates = layout === 'overlay'
    ? [join(r, 'packages', 'evolution', 'scripts'), join(r, 'packages', 'scripts')]
    : [join(r, 'packages', 'scripts'), join(r, 'packages', 'evolution', 'scripts')]
  const ownScripts = firstExisting(scriptsCandidates)
  const scriptsRoot = ownScripts ?? (existsSync(SCRIPTS_DIR) ? SCRIPTS_DIR : null)
  const scriptsFallback = ownScripts === null
  const patchCandidates = layout === 'overlay'
    ? {
        all: [join(r, 'packages', 'evolution', 'evolution-all', 'cordis.patch.yml'), join(r, 'packages', 'evolution-all', 'cordis.patch.yml')],
        host: [join(r, 'packages', 'evolution', 'evolution-host', 'cordis.patch.yml'), join(r, 'packages', 'evolution-host', 'cordis.patch.yml')],
      }
    : {
        all: [join(r, 'packages', 'evolution-all', 'cordis.patch.yml'), join(r, 'packages', 'evolution', 'evolution-all', 'cordis.patch.yml')],
        host: [join(r, 'packages', 'evolution-host', 'cordis.patch.yml'), join(r, 'packages', 'evolution', 'evolution-host', 'cordis.patch.yml')],
      }
  const docsRoots = layout === 'overlay'
    ? [join(r, 'packages', 'evolution', 'docs'), join(r, 'packages', 'evolution', 'evolution', 'docs')]
    : [join(r, 'docs')]
  return {
    root: r,
    layout,
    packageRoot,
    srcRoot: packageRoot ? join(packageRoot, 'src') : null,
    testsRoot: packageRoot ? join(packageRoot, 'tests') : null,
    scriptsRoot,
    scriptsFallback,
    patches: { all: firstExisting(patchCandidates.all), host: firstExisting(patchCandidates.host) },
    docsRoots,
    overlaySrcJunction: layout === 'overlay' ? join(r, 'packages', 'evolution', 'src') : null,
  }
}

/** Package directories under `packages/` (flat) or `packages/evolution/` (overlay), excluding non-packages. */
export function packageDirs(layout) {
  const r = layout.root
  let base
  if (layout.layout === 'overlay') {
    base = join(r, 'packages', 'evolution')
  } else {
    base = join(r, 'packages')
  }
  if (!existsSync(base)) return []
  const excluded = new Set(['scripts', 'test-support', 'node_modules', 'archive', 'docs', 'dist', 'dist.next', 'dist.previous', '.git', 'vendor'])
  return readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !excluded.has(e.name) && existsSync(join(base, e.name, 'package.json')))
    .map((e) => e.name)
    .sort()
}

/**
 * Load TypeScript from known locations (overlay root, package node_modules, script dir, cwd)
 * without adding a dependency to the flat worktree. Returns the TS namespace or null.
 */
export async function loadTypeScript(root) {
  const candidates = [
    join(SCRIPTS_DIR, 'node_modules', 'typescript', 'lib', 'typescript.js'),
    join(root, 'node_modules', 'typescript', 'lib', 'typescript.js'),
    join(root, 'packages', 'evolution', 'evolution', 'node_modules', 'typescript', 'lib', 'typescript.js'),
    join(root, 'packages', 'evolution', 'node_modules', 'typescript', 'lib', 'typescript.js'),
  ]
  for (const p of candidates) {
    if (!existsSync(p)) continue
    try {
      const mod = await import(pathToFileURL(p).href)
      return mod.default ?? mod
    } catch {
      /* try next */
    }
  }
  for (const base of [join(root, 'package.json'), join(SCRIPTS_DIR, 'package.json'), join(process.cwd(), 'package.json')]) {
    try {
      const req = createRequire(base)
      const p = req.resolve('typescript')
      const mod = await import(pathToFileURL(p).href)
      return mod.default ?? mod
    } catch {
      /* try next */
    }
  }
  return null
}

export function writeJsonOut(file, report) {
  if (!file) return
  const abs = resolve(file)
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, `${JSON.stringify(report, null, 2)}\n`)
}

export function isFile(p) {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export function isDir(p) {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Exit code contract (DCR-GATE-02 / 18 §3.3): 0 pass, 1 fail, 2 cannot-decide, 3 contract. */
export function exitCodeFor({ violations = [], cannotDecide = [], contract = false }) {
  if (contract) return 3
  if (violations.length > 0) return 1
  if (cannotDecide.length > 0) return 2
  return 0
}

export function fmt(n) {
  return typeof n === 'number' ? n.toLocaleString('en-US') : String(n)
}
