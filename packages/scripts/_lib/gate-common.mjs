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
  'review', 'evolution-approval', 'curator', 'merge', 'maintenance',
]

/** all = runtime row + 10 capability rows + bare root UI row (12); host = runtime + 7 rows (8). */
export const ALL_ROWS = ['runtime', ...ROW_NAMES, 'ui']
export const HOST_ROWS = ['runtime', 'memory', 'skills', 'review', 'evolution-approval', 'curator', 'merge', 'maintenance']

/** DCR-BUILD-08: 16 keys = root `.` + `./runtime` + 10 explicit rows + `./client` + `./migrate` + `./locale/*.json` + `./package.json`. */
export const EXPORTS_WHITELIST = [
  '.', './runtime', ...ROW_NAMES.map((name) => `./rows/${name}`),
  './client', './migrate', './locale/*.json', './package.json',
]
/** Wildcards allowed in package.json#exports (only the platform plugin-meta locale glob). */
export const ALLOWED_EXPORT_WILDCARDS = new Set(['./locale/*.json'])
/** Explicitly forbidden legacy row export (10 §5.5). */
export const FORBIDDEN_EXPORTS = new Set(['./rows/ui', './rows/*'])

/**
 * F1 / DCR-BUILD-04: the generated directory is NON-CODE only.
 * Allowed under `src/generated/`: `locale/<lang>.json` and `*.patch.yml|yaml` (bundle patches).
 * Any `.ts/.tsx/.js/.mjs/.cjs` or unknown extension is a `GENERATED_CODE` violation — it must
 * never be hidden behind PENDING, skipped as "generated", or imported by handwritten src.
 */
const GENERATED_SRC_LOCALE_RE = /^generated\/locale\/[^/]+\.json$/
const GENERATED_SRC_PATCH_RE = /^generated\/(?:.+\/)?[^/]+\.patch\.ya?ml$/
export function isAllowedGeneratedSrc(rel) {
  return GENERATED_SRC_LOCALE_RE.test(rel) || GENERATED_SRC_PATCH_RE.test(rel)
}
/** Package `locale/<lang>.json` (generated plugin meta; 3 packages x 8 locales). */
export function isAllowedGeneratedLocale(relToRoot) {
  return /\/locale\/[^/]+\.json$/.test(relToRoot)
}
/** Generated bundle patch: `cordis.patch.yml` (or .yaml). */
export function isAllowedGeneratedPatch(relToRoot) {
  return /\/cordis\.patch\.ya?ml$/.test(relToRoot)
}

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

function tsEntryCandidates(p) {
  const abs = resolve(String(p))
  const out = []
  if (existsSync(abs) && isDir(abs)) {
    out.push(join(abs, 'lib', 'typescript.js'), join(abs, 'lib', 'typescript.cjs'))
    try {
      const pj = readJson(join(abs, 'package.json'))
      if (typeof pj.main === 'string') out.push(resolve(abs, pj.main))
    } catch {
      /* not a package dir; try lib/* only */
    }
  } else {
    out.push(abs)
  }
  return [...new Set(out)]
}

async function tryLoadTypeScript(label, p) {
  const tried = tsEntryCandidates(p)
  const errors = []
  for (const file of tried) {
    if (!existsSync(file)) continue
    try {
      const mod = await import(pathToFileURL(file).href)
      const ts = mod.default ?? mod
      if (ts && typeof ts.createSourceFile === 'function' && typeof ts.forEachChild === 'function') {
        return { ts, path: file, source: label, tried, errors }
      }
      errors.push(`${file}: loaded module does not expose createSourceFile/forEachChild (not the TypeScript API)`)
    } catch (err) {
      errors.push(`${file}: ${err.message}`)
    }
  }
  return { ts: null, tried, errors }
}

/**
 * F2: TypeScript is REQUIRED for the function-budget AST scan (the lexical fallback was removed:
 * it missed object-property arrows, class-field arrows and regex `/}`). Resolution order:
 *   1. `--typescript <path>`  (explicit; missing/broken => cannot-decide, NO fallback)
 *   2. `DSH_EVOLUTION_TYPESCRIPT=<path>` (same fail-closed semantics)
 *   3. `<packageRoot>/node_modules/typescript` (`packages/evolution/node_modules/typescript`)
 *   4. `<root>/node_modules/typescript`
 *   5. `<root>/packages/evolution/node_modules/typescript` (overlay upstream layout)
 * `<path>` may be a typescript package dir, `lib/typescript.js`, or the JS entry itself.
 * Returns `{ ts, path, source, searched, errors, explicit }`; `ts:null` => verify-budget exits 2.
 */
export async function resolveTypeScript(root, layout, explicitPath) {
  const searched = []
  const env = process.env.DSH_EVOLUTION_TYPESCRIPT
  if (explicitPath !== undefined && explicitPath !== null) {
    const raw = String(explicitPath).trim()
    if (raw === '') {
      return { ts: null, explicit: '--typescript', searched, errors: ['--typescript requires a path value (package dir or lib/typescript.js)'] }
    }
    const abs = resolve(raw)
    searched.push(abs)
    if (!existsSync(abs)) return { ts: null, explicit: '--typescript', searched, errors: [`--typescript path does not exist: ${abs}`] }
    const r = await tryLoadTypeScript('--typescript', abs)
    return { ts: r.ts, path: r.path ?? null, source: r.ts ? `--typescript:${abs}` : null, explicit: '--typescript', searched: [...searched, ...r.tried], errors: r.errors }
  }
  if (env !== undefined && String(env).trim() !== '') {
    const abs = resolve(String(env).trim())
    searched.push(abs)
    if (!existsSync(abs)) return { ts: null, explicit: 'DSH_EVOLUTION_TYPESCRIPT', searched, errors: [`DSH_EVOLUTION_TYPESCRIPT path does not exist: ${abs}`] }
    const r = await tryLoadTypeScript('DSH_EVOLUTION_TYPESCRIPT', abs)
    return { ts: r.ts, path: r.path ?? null, source: r.ts ? `env:${abs}` : null, explicit: 'DSH_EVOLUTION_TYPESCRIPT', searched: [...searched, ...r.tried], errors: r.errors }
  }
  const candidates = []
  if (layout?.packageRoot) candidates.push(['packages/evolution/node_modules/typescript', join(layout.packageRoot, 'node_modules', 'typescript')])
  candidates.push(['root node_modules/typescript', join(root, 'node_modules', 'typescript')])
  candidates.push(['packages/evolution/node_modules/typescript (upstream)', join(root, 'packages', 'evolution', 'node_modules', 'typescript')])
  const errors = []
  for (const [label, dir] of candidates) {
    searched.push(dir)
    if (!existsSync(dir)) continue
    const r = await tryLoadTypeScript(label, dir)
    if (r.ts) return { ts: r.ts, path: r.path, source: `${label}:${dir}`, explicit: null, searched, errors: [...errors, ...r.errors] }
    errors.push(...r.errors)
  }
  return { ts: null, path: null, source: null, explicit: null, searched, errors }
}

/** Human guidance when TypeScript cannot be resolved (verify-budget => exit 2, never PASS). */
export function typescriptUnavailableMessage(info) {
  const parts = [
    'typescript is required for the function-budget AST scan; lexical fallback is disabled (it misses object-property arrows, class-field arrows and regex `/}`)',
    'install `typescript` (packages/evolution devDependency `typescript ^6.0.3`) or pass `--typescript <path-to-typescript-package-or-lib/typescript.js>` / set DSH_EVOLUTION_TYPESCRIPT=<path>',
    `searched: ${(info?.searched ?? []).join('; ') || '(none)'}`,
  ]
  if (info?.errors?.length) parts.push(`errors: ${info.errors.join('; ')}`)
  return parts.join('; ')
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
