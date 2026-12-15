#!/usr/bin/env node
/**
 * G02 verify-structure — recursive structural invariants for Evolution 1.0 (10 §5.5 / 28 §1.2).
 *
 * Usage:
 *   node packages/scripts/verify-structure.mjs [--root <tree>] [--json] [--json-out <path>] [--list]
 *
 * Rules (each violation carries a stable code; all violations are printed with file:line):
 *   R01 import-matrix   recursive dependency matrix over every src file (incl. nested
 *                       domain/skills|memory|policy): shared->node+shared; kernel->node+shared+kernel;
 *                       domain->shared+own domain+node(non-IO)+yaml/minisearch+kernel type-only public;
 *                       platform->node+shared+platform+@deepseek-ai allowlist+lock.ts symbols;
 *                       rows->rows/kernel/domain/platform/shared; client->shared/client+react/dsh-client-*;
 *                       migrate->migrate/shared/kernel/platform/domain+node; root->root/shared/rows.
 *                       migrate is never imported by root/rows/client; unresolved/outside-src imports are red.
 *   R02 platform-boundary  only platform value-imports platform packages; @deepseek-ai allowlist =
 *                       {@deepseek-ai/dsh-atomic-write}; no deep/old-family imports; client only
 *                       @deepseek-ai/dsh-client-*; platform->kernel only lock.ts: value
 *                       LockContentionError/LockReleaseError + type LockPort/LockWaitOptions.
 *   R03 domain-purity   domain must not import node:fs, node:sqlite or IO node modules; no platform/rows/
 *                       @deepseek-ai; kernel `import type` from public kernel modules
 *                       (plan/read/home/lock/retention/state) plus the explicit value allowlist
 *                       {kernel/plan.ts: [validatePlanShape]} (28 §5.2 WritePolicy structural validator);
 *                       never any other value import or kernel internal (store/engine/proposals/...);
 *                       bare packages only yaml/minisearch; domain cross-edges form a DAG (no cycles).
 *   R04 export-whitelist  package.json#exports = 16 keys exactly (DCR-BUILD-08): `.`, `./runtime`,
 *                       10 explicit `./rows/<name>`, `./client`, `./migrate`, `./locale/*.json`,
 *                       `./package.json`; ./rows/ui and ./rows/* forbidden; entry source coverage is
 *                       reported PENDING until rows/client/migrate/root are built.
 *   R05 no-barrel       no `export * from` / `export * as` / `export type *` (named re-exports allowed).
 *   R06 row-plan        plan constants all=12 (runtime + 10 rows + bare root UI), host=8 (runtime +
 *                       memory/skills/review/approval/curator/merge/maintenance); patch rows are parsed
 *                       and checked when cordis.patch.yml exists; absent => PENDING, never green.
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide (not a 1.0 tree / not armed) · 3 contract error.
 * Parser: strict lexical import parser (_lib/import-lexer.mjs) — strings/comments can never fake or
 * hide an edge; `import type` vs value is distinguished at symbol level.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { parseModuleReferences } from './_lib/import-lexer.mjs'
import {
  ALL_ROWS, EXPORTS_WHITELIST, FORBIDDEN_EXPORTS, HOST_ROWS, ROW_NAMES, exitCodeFor,
  findRepoRoot, isFile, locateLayout, parseCli, readJson, relPosix, walk, writeJsonOut,
} from './_lib/gate-common.mjs'

const RULES = [
  ['R01', 'import-matrix'],
  ['R02', 'platform-boundary'],
  ['R03', 'domain-purity'],
  ['R04', 'export-whitelist'],
  ['R05', 'no-barrel'],
  ['R06', 'row-plan'],
]

const ALLOWED_EDGES = {
  shared: ['shared'],
  kernel: ['kernel', 'shared'],
  domain: ['domain', 'shared', 'kernel'],
  platform: ['platform', 'shared', 'kernel'],
  rows: ['rows', 'shared', 'kernel', 'domain', 'platform'],
  client: ['client', 'shared'],
  migrate: ['migrate', 'shared', 'kernel', 'platform', 'domain'],
  root: ['root', 'shared', 'rows'],
}

/** domain may `import type` only from these public kernel modules (never kernel internals). */
const DOMAIN_KERNEL_PUBLIC_TYPES = new Set([
  'kernel/plan.ts', 'kernel/read.ts', 'kernel/home.ts', 'kernel/lock.ts', 'kernel/retention.ts', 'kernel/state.ts',
])

/**
 * Explicit value-import allowlist for domain -> kernel: 28 §5.2 requires WritePolicy to reuse the
 * kernel's public structural plan validator. Only this named pure function is allowed; any other
 * value import from any kernel module (public or internal) stays a violation.
 */
const DOMAIN_KERNEL_VALUE_ALLOW = {
  'kernel/plan.ts': new Set(['validatePlanShape']),
}

/** platform may touch kernel only through lock.ts, and only these symbols. */
const PLATFORM_KERNEL_ALLOW = {
  'kernel/lock.ts': {
    values: new Set(['LockContentionError', 'LockReleaseError']),
    types: new Set(['LockPort', 'LockWaitOptions']),
  },
}

/** @deepseek-ai/* packages allowed as platform value imports (extend explicitly when G4 adapters land). */
const PLATFORM_PACKAGES = new Set(['@deepseek-ai/dsh-atomic-write'])
const DOMAIN_BARE = new Set(['yaml', 'minisearch'])
const CLIENT_BARE = new Set(['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'])
const DOMAIN_NODE_DENY = new Set([
  'node:sqlite', 'node:child_process', 'node:worker_threads', 'node:net', 'node:http', 'node:https',
  'node:tls', 'node:dgram', 'node:cluster', 'node:dns', 'node:inspector', 'node:vm',
])
const LAYER_NAMES = ['kernel', 'shared', 'domain', 'platform', 'rows', 'client', 'migrate', 'root']

function classifyRel(rel) {
  const parts = rel.split('/')
  if (parts[0] === 'generated') return 'generated'
  if (parts[0] === 'migrate') return 'migrate'
  if (['kernel', 'shared', 'domain', 'platform', 'rows', 'client'].includes(parts[0])) return parts[0]
  if (parts.length === 1) {
    if (/^(index|runtime)\.tsx?$/.test(parts[0])) return 'root'
    if (/^migrate\.tsx?$/.test(parts[0])) return 'migrate'
  }
  return 'unknown'
}

function domainSubdir(rel) {
  const parts = rel.split('/')
  return parts.length > 2 ? parts[1] : '(root)'
}

function isNodeFs(spec) {
  return spec === 'node:fs' || spec.startsWith('node:fs/')
}

function resolveRelative(layout, fromAbs, spec) {
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null
  const base = resolve(dirname(fromAbs), spec)
  const candidates = [base]
  if (/\.(js|mjs|cjs)$/.test(base)) {
    const stem = base.replace(/\.(js|mjs|cjs)$/, '')
    candidates.push(`${stem}.ts`, `${stem}.tsx`)
  }
  candidates.push(`${base}.ts`, `${base}.tsx`, `${base}.json`, join(base, 'index.ts'), join(base, 'index.tsx'))
  for (const c of candidates) if (isFile(c)) return c
  return null
}

function parsePatchRows(text) {
  const lines = text.split(/\r?\n/)
  const matches = []
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)-\s+id:\s*(.+?)\s*$/)
    if (m) matches.push({ i, indent: m[1].length, id: m[2].trim() })
  }
  if (matches.length === 0) return []
  const minIndent = Math.min(...matches.map((m) => m.indent))
  const starts = matches.filter((m) => m.indent === minIndent).sort((a, b) => a.i - b.i)
  const rows = []
  for (let k = 0; k < starts.length; k += 1) {
    const start = starts[k].i
    const end = k + 1 < starts.length ? starts[k + 1].i : lines.length
    let name = null
    for (let j = start + 1; j < end; j += 1) {
      const m = lines[j].match(/^\s+name:\s*(.+?)\s*$/)
      if (m) { name = yamlScalar(m[1]); break }
    }
    rows.push({ line: start + 1, id: starts[k].id, name })
  }
  return rows
}

function yamlScalar(raw) {
  let v = raw.trim()
  const hash = v.search(/\s#/)
  if (hash >= 0) v = v.slice(0, hash).trim()
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1)
  return v
}

function rowSlot(name, families) {
  if (!name) return { slot: null, kind: 'missing-name', prefix: null }
  for (const prefix of families) {
    if (name === prefix) return { slot: 'ui', kind: 'bare', prefix }
    if (name === `${prefix}/runtime`) return { slot: 'runtime', kind: 'runtime', prefix }
    if (name === `${prefix}/rows/ui`) return { slot: null, kind: 'forbidden-ui', prefix }
    const m = name.match(/^(.+)\/rows\/([a-z0-9-]+)$/)
    if (m && m[1] === prefix) return { slot: m[2], kind: 'row', prefix }
  }
  return { slot: null, kind: 'forbidden', prefix: null }
}

async function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-structure.mjs [--root <tree>] [--json] [--json-out <path>] [--list]')
    return 0
  }
  if (flags.has('list')) {
    for (const [id, title] of RULES) console.log(`${id} — ${title}`)
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(join(import.meta.dirname, '..'), '..'))
  const layout = locateLayout(root)
  const violations = []
  const pending = []
  const cannotDecide = []
  const items = []
  const rules = Object.fromEntries(RULES.map(([id, title]) => [id, { id, title, checked: 0, violations: [] }]))
  let contract = false

  const add = (rule, code, file, line, message, extra = {}) => {
    const v = { rule, code, file, line: line ?? null, ...extra, message }
    violations.push(v)
    if (rules[rule]) rules[rule].violations.push(v)
  }

  const state = {
    files: [], edges: [], barrels: [], issues: [], nodeImports: [], bareImports: [], platformPkgImports: [],
    domainKernelType: [], domainKernelValue: 0, domainKernelValueAllowed: [], domainEdges: [], crossDomainEdges: [], clientPlatform: [],
    platformKernel: [], exports: null, rows: {}, rowPlan: null, layers: {},
  }

  try {
    if (!layout.packageRoot || !layout.srcRoot) {
      cannotDecide.push(`not a 1.0 tree: missing packages/evolution/package.json + src/ (flat) or packages/evolution/evolution/... (overlay) under ${root}`)
    } else {
      // ---- read + classify all src files (recursive; includes domain/skills|memory|policy) ----
      for (const abs of walk(layout.srcRoot)) {
        if (!/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(abs)) continue
        const rel = relPosix(layout.srcRoot, abs)
        const layer = classifyRel(rel)
        state.files.push({ abs, rel, layer, text: layer === 'generated' ? '' : readFileSync(abs, 'utf8') })
      }
      const scanned = state.files.filter((f) => f.layer !== 'generated')
      const generatedFiles = state.files.length - scanned.length
      for (const f of scanned) state.layers[f.layer] = (state.layers[f.layer] ?? 0) + 1
      if (generatedFiles > 0) pending.push(`${generatedFiles} generated src file(s) under src/generated are excluded from structure rules (owned by pending G03/G01)`)
      for (const f of scanned) {
        if (f.layer === 'unknown') {
          add('R01', 'UNKNOWN_SOURCE_LAYER', f.rel, null, `unknown src location (${f.rel}); allowed layers: shared|kernel|domain|platform|rows|client|migrate|generated + root index.ts/runtime.ts/migrate.ts`)
          continue
        }
        const parsed = parseModuleReferences(f.text, f.rel)
        state.barrels.push(...parsed.barrels)
        for (const issue of parsed.issues) add('R01', issue.code, issue.file, issue.line, issue.message)
        for (const edge of parsed.edges) {
          const srcLayer = f.layer
          const spec = edge.specifier
          const relInfo = { file: f.rel, line: edge.line, specifier: spec, srcLayer, kind: edge.kind, typeOnly: edge.typeOnly, valueSymbols: edge.valueSymbols, typeSymbols: edge.typeSymbols }
          // ---------------- node:* ----------------
          if (spec.startsWith('node:')) {
            rules.R01.checked += 1
            state.nodeImports.push({ file: f.rel, line: edge.line, specifier: spec, typeOnly: edge.typeOnly })
            if (srcLayer === 'domain') {
              rules.R03.checked += 1
              if (isNodeFs(spec) || DOMAIN_NODE_DENY.has(spec)) {
                add('R03', 'DOMAIN_NODE_IO_FORBIDDEN', f.rel, edge.line, `domain must not import ${spec} (no fs/sqlite/IO in domain); got "${spec}"`)
              }
              continue
            }
            if (spec === 'node:sqlite' && srcLayer !== 'kernel') {
              add('R01', 'SQLITE_OUTSIDE_KERNEL', f.rel, edge.line, `node:sqlite is only allowed in kernel/; got "${srcLayer}/${f.rel}"`)
              continue
            }
            if (['rows', 'client', 'root'].includes(srcLayer)) {
              add('R01', 'NODE_IMPORT_FORBIDDEN', f.rel, edge.line, `layer ${srcLayer} must not import Node builtins; got "${spec}"`)
            }
            continue
          }
          // ---------------- relative ----------------
          if (spec.startsWith('.') || spec.startsWith('/')) {
            rules.R01.checked += 1
            const targetAbs = resolveRelative(layout, f.abs, spec)
            if (!targetAbs) {
              add('R01', 'IMPORT_UNRESOLVED', f.rel, edge.line, `cannot resolve relative import "${spec}" from ${f.rel}`)
              continue
            }
            const targetRel = relPosix(layout.srcRoot, targetAbs)
            if (targetRel.startsWith('../') || targetRel === '..' || isAbsolute(targetRel)) {
              add('R01', 'IMPORT_OUTSIDE_SRC', f.rel, edge.line, `import "${spec}" resolves outside src (${targetRel}); src may only import src modules`)
              continue
            }
            const targetLayer = classifyRel(targetRel)
            if (targetLayer === 'unknown') {
              add('R01', 'IMPORT_UNKNOWN_TARGET', f.rel, edge.line, `import "${spec}" resolves to unknown layer ${targetRel}`)
              continue
            }
            state.edges.push({ ...relInfo, target: targetRel, targetLayer })
            state.byLayer = state.byLayer ?? {}
            state.byLayer[srcLayer] = (state.byLayer[srcLayer] ?? 0) + 1
            if (!ALLOWED_EDGES[srcLayer]?.includes(targetLayer) && targetLayer !== 'generated') {
              let code = 'IMPORT_EDGE'
              if (targetLayer === 'migrate' && ['root', 'rows', 'client'].includes(srcLayer)) code = 'MIGRATE_IMPORTED_BY_ENTRY'
              else if (srcLayer === 'migrate' && ['rows', 'client'].includes(targetLayer)) code = 'MIGRATE_IMPORTS_FORBIDDEN'
              else if (srcLayer === 'client') code = 'CLIENT_IMPORTS_RUNTIME'
              add('R01', code, f.rel, edge.line, `${srcLayer} must not import ${targetLayer} (${spec} -> ${targetRel})`)
              continue
            }
            if (srcLayer === 'domain' && targetLayer === 'kernel') {
              rules.R03.checked += 1
              const isValue = edge.typeOnly === false || edge.valueSymbols.length > 0
              if (isValue) {
                const allowVals = DOMAIN_KERNEL_VALUE_ALLOW[targetRel]
                const allowedValue = edge.kind === 'import' && Boolean(allowVals) && edge.valueSymbols.length > 0
                  && edge.valueSymbols.every((s) => allowVals.has(s))
                  && DOMAIN_KERNEL_PUBLIC_TYPES.has(targetRel)
                if (allowedValue) {
                  state.domainKernelValueAllowed.push({ file: f.rel, line: edge.line, target: targetRel, valueSymbols: edge.valueSymbols, typeSymbols: edge.typeSymbols })
                } else {
                  state.domainKernelValue += 1
                  add('R03', 'DOMAIN_KERNEL_VALUE_IMPORT', f.rel, edge.line, `domain may only import type from public kernel modules, plus the explicit value allowlist ${JSON.stringify(Object.fromEntries(Object.entries(DOMAIN_KERNEL_VALUE_ALLOW).map(([k, v]) => [k, [...v]])))}; got value import "${spec}" (${edge.kind}, symbols: ${[...edge.valueSymbols, ...edge.typeSymbols].join(', ') || 'none'})`)
                }
              } else if (!DOMAIN_KERNEL_PUBLIC_TYPES.has(targetRel)) {
                add('R03', 'DOMAIN_KERNEL_INTERNAL_IMPORT', f.rel, edge.line, `domain type import must target public kernel modules (${[...DOMAIN_KERNEL_PUBLIC_TYPES].join(', ')}); got ${targetRel}`)
              } else {
                state.domainKernelType.push({ file: f.rel, line: edge.line, target: targetRel, symbols: edge.typeSymbols })
              }
              continue
            }
            if (srcLayer === 'platform' && targetLayer === 'kernel') {
              rules.R02.checked += 1
              const allow = PLATFORM_KERNEL_ALLOW[targetRel]
              if (!allow) {
                add('R02', 'PLATFORM_KERNEL_IMPORT_FORBIDDEN', f.rel, edge.line, `platform may import kernel only from kernel/lock.ts (LockContentionError/LockReleaseError values, LockPort/LockWaitOptions types); got ${targetRel}`)
              } else {
                const bad = []
                for (const s of edge.valueSymbols) if (!allow.values.has(s)) bad.push(`value ${s}`)
                for (const s of edge.typeSymbols) if (!allow.types.has(s)) bad.push(`type ${s}`)
                if (bad.length > 0) {
                  add('R02', 'PLATFORM_KERNEL_IMPORT_FORBIDDEN', f.rel, edge.line, `platform->kernel/lock.ts allows value {LockContentionError, LockReleaseError} and type {LockPort, LockWaitOptions}; got ${bad.join(', ')}`)
                } else {
                  state.platformKernel.push({ file: f.rel, line: edge.line, target: targetRel, valueSymbols: edge.valueSymbols, typeSymbols: edge.typeSymbols })
                }
              }
              continue
            }
            if (srcLayer === 'domain' && targetLayer === 'domain') {
              const fromSub = domainSubdir(f.rel)
              const toSub = domainSubdir(targetRel)
              if (fromSub !== toSub) {
                state.crossDomainEdges.push({ from: fromSub, to: toSub, file: f.rel, line: edge.line, target: targetRel })
                state.domainEdges.push({ from: fromSub, to: toSub })
              }
            }
            continue
          }
          // ---------------- bare / @scope ----------------
          state.bareImports.push({ file: f.rel, line: edge.line, specifier: spec, srcLayer, typeOnly: edge.typeOnly })
          if (spec === '@deepseek-ai/dsh-evolution' || spec.startsWith('@deepseek-ai/dsh-evolution/') || spec.startsWith('@deepseek-ai/dsh-evolution-') || spec.startsWith('@lmzhen/')) {
            rules.R01.checked += 1
            add('R01', 'OLD_FAMILY_IMPORT', f.rel, edge.line, `old/self family import "${spec}" is forbidden in src (package self-reference / legacy family / @lmzhen release-only name)`)
            continue
          }
          if (spec.startsWith('@deepseek-ai/')) {
            rules.R02.checked += 1
            const parts = spec.split('/')
            const pkg = parts.slice(0, 2).join('/')
            const deep = parts.length > 2
            if (srcLayer === 'client') {
              if (!pkg.startsWith('@deepseek-ai/dsh-client-')) add('R02', 'CLIENT_PLATFORM_PACKAGE_FORBIDDEN', f.rel, edge.line, `client may import only @deepseek-ai/dsh-client-* platform packages; got "${spec}"`)
              else state.clientPlatform.push({ file: f.rel, line: edge.line, specifier: spec, typeOnly: edge.typeOnly, valueSymbols: edge.valueSymbols })
              if (deep && pkg.startsWith('@deepseek-ai/dsh-client-')) add('R02', 'PLATFORM_DEEP_IMPORT', f.rel, edge.line, `deep import "${spec}" is forbidden; import the package root only`)
              continue
            }
            if (srcLayer !== 'platform') {
              add('R02', 'PLATFORM_IMPORT_OUTSIDE_PLATFORM', f.rel, edge.line, `${srcLayer} must not import platform package "${spec}" (only platform/ may value-import @deepseek-ai/*; client only @deepseek-ai/dsh-client-*)`)
              if (deep) add('R02', 'PLATFORM_DEEP_IMPORT', f.rel, edge.line, `deep import "${spec}" is forbidden`)
              continue
            }
            if (deep) {
              add('R02', 'PLATFORM_DEEP_IMPORT', f.rel, edge.line, `deep import "${spec}" is forbidden; only root package specifiers in the allowlist are allowed`)
              if (!PLATFORM_PACKAGES.has(spec)) add('R02', 'PLATFORM_PACKAGE_NOT_ALLOWLISTED', f.rel, edge.line, `"${spec}" is not in the platform allowlist (${[...PLATFORM_PACKAGES].join(', ')})`)
              continue
            }
            if (!PLATFORM_PACKAGES.has(spec)) {
              add('R02', 'PLATFORM_PACKAGE_NOT_ALLOWLISTED', f.rel, edge.line, `"${spec}" is not in the platform allowlist (${[...PLATFORM_PACKAGES].join(', ')})`)
              continue
            }
            state.platformPkgImports.push({ file: f.rel, line: edge.line, specifier: spec, typeOnly: edge.typeOnly, valueSymbols: edge.valueSymbols, typeSymbols: edge.typeSymbols })
            continue
          }
          // non-@ bare packages
          if (srcLayer === 'domain') {
            rules.R03.checked += 1
            if (!DOMAIN_BARE.has(spec)) {
              add('R03', 'BARE_IMPORT_FORBIDDEN', f.rel, edge.line, `domain may import only yaml/minisearch as bare packages; got "${spec}"`)
            } else if (edge.typeOnly === false) {
              // allowed; recorded in bareImports for the value-import summary
            }
            continue
          }
          rules.R01.checked += 1
          if (srcLayer === 'client') {
            if (!CLIENT_BARE.has(spec)) add('R01', 'BARE_IMPORT_FORBIDDEN', f.rel, edge.line, `client may import only react/react-dom/jsx-runtime as bare packages; got "${spec}"`)
            continue
          }
          add('R01', 'BARE_IMPORT_FORBIDDEN', f.rel, edge.line, `layer ${srcLayer} must not import bare package "${spec}"`)
        }
      }

      // ---- domain cycle detection (declared one-way edges; DAG only) ----
      {
        const adj = new Map()
        for (const e of state.domainEdges) {
          if (!adj.has(e.from)) adj.set(e.from, new Set())
          adj.get(e.from).add(e.to)
        }
        const color = new Map()
        const stack = []
        let cycle = null
        const dfs = (u) => {
          color.set(u, 1)
          stack.push(u)
          for (const v of adj.get(u) ?? []) {
            if (color.get(v) === 1) { cycle = [...stack.slice(stack.indexOf(v)), v]; return true }
            if (!color.get(v) && dfs(v)) return true
          }
          stack.pop()
          color.set(u, 2)
          return false
        }
        for (const u of adj.keys()) if (!color.get(u) && dfs(u)) break
        if (cycle) {
          rules.R03.checked += 1
          add('R03', 'DOMAIN_CYCLE', null, null, `domain cross-module edges must be a DAG (28 §1.2); cycle: ${cycle.join(' -> ')}`)
        }
      }

      // ---- R04 export whitelist ----
      let pkg = null
      try {
        pkg = readJson(join(layout.packageRoot, 'package.json'))
      } catch (err) {
        add('R04', 'PACKAGE_JSON_INVALID', 'package.json', null, `cannot parse ${join(layout.packageRoot, 'package.json')}: ${err.message}`)
      }
      const exportsObj = pkg && typeof pkg.exports === 'object' && !Array.isArray(pkg.exports) ? pkg.exports : null
      const keys = exportsObj ? Object.keys(exportsObj) : []
      state.exports = { keys, expected: EXPORTS_WHITELIST, missing: [], extra: [], forbidden: [], entries: [] }
      rules.R04.checked = 1
      if (!exportsObj) {
        add('R04', 'EXPORT_MISSING', 'package.json', null, 'package.json has no exports object; the 16-key whitelist (DCR-BUILD-08) is required')
      } else {
        for (const key of EXPORTS_WHITELIST) {
          if (!keys.includes(key)) {
            state.exports.missing.push(key)
            add('R04', 'EXPORT_MISSING', 'package.json', null, `missing export "${key}" (16-key whitelist: root ., ./runtime, 10 ./rows/<name>, ./client, ./migrate, ./locale/*.json, ./package.json)`)
          }
        }
        for (const key of keys) {
          if (EXPORTS_WHITELIST.includes(key)) continue
          if (FORBIDDEN_EXPORTS.has(key)) {
            state.exports.forbidden.push(key)
            add('R04', 'EXPORT_FORBIDDEN', 'package.json', null, `export "${key}" is forbidden (rows are explicit; UI is the bare root, not ./rows/ui)`)
          } else if (key.includes('*')) {
            state.exports.extra.push(key)
            add('R04', 'EXPORT_WILDCARD', 'package.json', null, `wildcard export "${key}" is forbidden; only ./locale/*.json may be a wildcard`)
          } else {
            state.exports.extra.push(key)
            add('R04', 'EXPORT_EXTRA', 'package.json', null, `export "${key}" is not in the 16-key whitelist`)
          }
        }
        const clientExp = exportsObj['./client']
        if (clientExp !== undefined && (typeof clientExp !== 'object' || clientExp === null || !clientExp.types || !clientExp.default)) {
          add('R04', 'EXPORT_SHAPE', 'package.json', null, './client must be an object with {types, default} (19 §2.4)')
        }
      }
      const entrySpecs = [
        { key: '.', sources: ['src/index.ts', 'src/index.tsx'] },
        { key: './runtime', sources: ['src/runtime.ts', 'src/runtime.tsx'] },
        ...ROW_NAMES.map((n) => ({ key: `./rows/${n}`, sources: [`src/rows/${n}.ts`, `src/rows/${n}.tsx`] })),
        { key: './client', sources: ['src/client/index.ts', 'src/client/index.tsx'] },
        { key: './migrate', sources: ['src/migrate.ts', 'src/migrate/index.ts'] },
      ]
      for (const e of entrySpecs) {
        if (!keys.includes(e.key)) continue
        const found = e.sources.find((s) => isFile(join(layout.packageRoot, s))) ?? null
        state.exports.entries.push({ key: e.key, source: found, pending: found === null ? e.sources[0] : null })
      }
      const builtEntries = state.exports.entries.filter((e) => e.source !== null)
      const pendingEntries = state.exports.entries.filter((e) => e.source === null).map((e) => `${e.key} -> ${e.pending}`)
      if (pendingEntries.length > 0) pending.push(`export entry sources not built yet (G4): ${pendingEntries.join(', ')}`)

      // ---- R05 no barrel ----
      rules.R05.checked = scanned.length
      for (const b of state.barrels) {
        add('R05', 'BARREL_EXPORT', b.file, b.line, `barrel export * is forbidden (10 §5.5 no-barrel); use explicit named exports/imports from "${b.specifier}"`)
      }

      // ---- R06 row plan + patches ----
      const families = [pkg?.name, '@deepseek-ai/dsh-evolution', '@lmzhen/dsh-evolution'].filter((v) => typeof v === 'string' && v.length > 0)
      const uniqFamilies = [...new Set(families)]
      state.rowPlan = {
        capabilityRows: ROW_NAMES,
        allRows: ALL_ROWS,
        hostRows: HOST_ROWS,
        counts: { all: ALL_ROWS.length, host: HOST_ROWS.length, capability: ROW_NAMES.length },
        // the 3 all-only rows + the bare UI root are absent from host (host has runtime + 7 capability rows)
        hostOmits: ALL_ROWS.filter((r) => !HOST_ROWS.includes(r)),
      }
      rules.R06.checked = 1
      if (ROW_NAMES.length !== 10 || ALL_ROWS.length !== 12 || HOST_ROWS.length !== 8 || new Set(ROW_NAMES).size !== 10 || !HOST_ROWS.every((r) => ALL_ROWS.includes(r))) {
        add('R06', 'ROW_PLAN_CONSTANTS', null, null, `row plan constants invalid: capability=${ROW_NAMES.length} (10), all=${ALL_ROWS.length} (12), host=${HOST_ROWS.length} (8)`)
      }
      for (const kind of ['all', 'host']) {
        const expected = kind === 'all' ? ALL_ROWS : HOST_ROWS
        const expectedCount = expected.length
        const patchPath = layout.patches[kind]
        if (!patchPath) {
          state.rows[kind] = { present: false, expectedCount, expected, count: null, slots: null }
          pending.push(`cordis.patch.yml (${kind}) not generated yet; plan constants validated: ${kind}=${expectedCount} rows (${expected.join(', ')}); patch rows not parsed`)
          continue
        }
        rules.R06.checked += 1
        const rows = parsePatchRows(readFileSync(patchPath, 'utf8'))
        const slots = []
        const bareRoots = []
        const seen = new Map()
        const prefixes = new Set()
        for (const r of rows) {
          const c = rowSlot(r.name, uniqFamilies)
          if (c.prefix) prefixes.add(c.prefix)
          if (c.kind === 'forbidden-ui') {
            add('R06', 'ROW_NAME_FORBIDDEN', relPosix(layout.root, patchPath), r.line, `${kind} patch row "${r.name}" is forbidden: UI must be the bare root package, ./rows/ui is not a row`)
            continue
          }
          if (c.kind === 'forbidden' || c.kind === 'missing-name') {
            add('R06', 'ROW_NAME_FORBIDDEN', relPosix(layout.root, patchPath), r.line, `${kind} patch row "${r.name ?? '(no name)'}" is not a family package/subpath; allowed: bare family root (all only), /runtime, /rows/<name>`)
            continue
          }
          if (c.kind === 'row' && !ROW_NAMES.includes(c.slot)) {
            add('R06', 'ROW_NAME_NOT_WHITELISTED', relPosix(layout.root, patchPath), r.line, `${kind} patch row name "${r.name}" has unknown capability row "${c.slot}" (allowed: ${ROW_NAMES.join(', ')})`)
            continue
          }
          if (c.kind === 'bare') bareRoots.push(r.line)
          if (seen.has(c.slot)) {
            add('R06', 'ROW_DUPLICATE', relPosix(layout.root, patchPath), r.line, `${kind} patch row "${c.slot}" appears more than once (first at line ${seen.get(c.slot)})`)
            continue
          }
          seen.set(c.slot, r.line)
          slots.push(c.slot)
        }
        if (prefixes.size > 1) add('R06', 'ROW_PREFIX_MIXED', relPosix(layout.root, patchPath), rows[0]?.line ?? null, `${kind} patch mixes family prefixes: ${[...prefixes].join(', ')}`)
        if (rows.length !== expectedCount) add('R06', 'ROW_COUNT', relPosix(layout.root, patchPath), null, `${kind} patch has ${rows.length} rows; expected ${expectedCount} (${expected.join(', ')})`)
        if (kind === 'all' && bareRoots.length !== 1) add('R06', 'BARE_ROOT_COUNT', relPosix(layout.root, patchPath), null, `all patch must have exactly 1 bare root UI row; found ${bareRoots.length}`)
        if (kind === 'host' && bareRoots.length !== 0) add('R06', 'BARE_ROOT_IN_HOST', relPosix(layout.root, patchPath), bareRoots[0], `host patch must not mount the bare root UI row; found at line ${bareRoots[0]}`)
        const missing = expected.filter((s) => !slots.includes(s))
        const extra = slots.filter((s) => !expected.includes(s))
        if (missing.length > 0 || extra.length > 0) add('R06', 'ROW_SET', relPosix(layout.root, patchPath), null, `${kind} patch row set mismatch; missing: [${missing.join(', ')}]; extra: [${extra.join(', ')}]`)
        state.rows[kind] = { present: true, expectedCount, expected, count: rows.length, slots, bareRoots: bareRoots.length, prefix: [...prefixes][0] ?? null }
      }
      state.rowPlan.patches = state.rows
    }
  } catch (err) {
    contract = true
    violations.push({ rule: null, code: 'HARNESS_ERROR', file: null, line: null, message: String(err?.stack ?? err) })
  }

  const exit = exitCodeFor({ violations, cannotDecide, contract })
  // items
  const total = state.files.length
  const scanned = state.files.filter((f) => f.layer !== 'generated').length
  items.push({ id: 'imports.files', label: 'src files scanned (recursive)', actual: scanned, limit: null, status: scanned > 0 ? 'info' : 'pending' })
  items.push({ id: 'imports.edges', label: 'relative module edges', actual: state.edges.length, limit: null, status: 'info' })
  items.push({ id: 'imports.bare', label: 'bare/@scope imports', actual: state.bareImports.length, limit: null, status: 'info' })
  items.push({ id: 'imports.node', label: 'node:* imports', actual: state.nodeImports.length, limit: null, status: 'info' })
  items.push({ id: 'imports.value', label: 'value edges', actual: state.edges.filter((e) => e.typeOnly === false).length, limit: null, status: 'info' })
  items.push({ id: 'imports.typeOnly', label: 'type-only edges', actual: state.edges.filter((e) => e.typeOnly === true).length, limit: null, status: 'info' })
  items.push({ id: 'imports.domainKernelType', label: 'domain->kernel type-only imports', actual: state.domainKernelType.length, limit: null, status: 'info' })
  items.push({ id: 'imports.domainKernelValueAllowed', label: 'domain->kernel allowlisted value imports', actual: state.domainKernelValueAllowed.length, limit: null, status: 'info' })
  items.push({ id: 'imports.crossDomain', label: 'domain cross-subdir edges', actual: state.crossDomainEdges.length, limit: null, status: 'info' })
  items.push({ id: 'exports.keys', label: 'package.json exports keys', actual: state.exports?.keys.length ?? 0, limit: EXPORTS_WHITELIST.length, status: state.exports && state.exports.keys.length === EXPORTS_WHITELIST.length && state.exports.missing.length === 0 && state.exports.extra.length === 0 && state.exports.forbidden.length === 0 ? 'ok' : 'over' })
  items.push({ id: 'exports.entries', label: 'export entry sources built', actual: state.exports?.entries.filter((e) => e.source).length ?? 0, limit: state.exports?.entries.length ?? 0, status: 'pending', note: `${state.exports?.entries.filter((e) => !e.source).length ?? 0} entry source(s) not built yet (G4)` })
  items.push({ id: 'rows.all', label: 'all rows (patch)', actual: state.rows.all?.count ?? 0, limit: 12, status: state.rows.all?.present ? (state.rows.all.count === 12 ? 'ok' : 'over') : 'pending', note: state.rows.all?.present ? undefined : 'patch not generated yet' })
  items.push({ id: 'rows.host', label: 'host rows (patch)', actual: state.rows.host?.count ?? 0, limit: 8, status: state.rows.host?.present ? (state.rows.host.count === 8 ? 'ok' : 'over') : 'pending', note: state.rows.host?.present ? undefined : 'patch not generated yet' })
  items.push({ id: 'rules', label: 'rules evaluated', actual: RULES.length, limit: null, status: 'info' })

  const report = {
    schemaVersion: 1,
    gate: 'verify-structure',
    root,
    layout: layout.layout,
    packageRoot: layout.packageRoot,
    parser: 'lexical-tokenizer (_lib/import-lexer.mjs)',
    rules: Object.values(rules).map((r) => ({ id: r.id, title: r.title, checked: r.checked, violations: r.violations.length })),
    items,
    exports: state.exports,
    rows: { plan: state.rowPlan, ...state.rows },
    imports: {
      files: total, scanned, edges: state.edges.length,
      value: state.edges.filter((e) => e.typeOnly === false).length,
      typeOnly: state.edges.filter((e) => e.typeOnly === true).length,
      byRole: state.byLayer ?? {},
      platformPackages: state.platformPkgImports,
      platformKernel: state.platformKernel,
      domainKernelType: state.domainKernelType,
      domainKernelValue: state.domainKernelValue,
      domainKernelValueAllowed: state.domainKernelValueAllowed,
      domainCrossEdges: state.crossDomainEdges,
      clientPlatform: state.clientPlatform,
      nodeImports: state.nodeImports,
      bareImports: state.bareImports,
      edgeList: state.edges,
    },
    barrels: state.barrels,
    pending,
    cannotDecide,
    violations,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], report)

  if (flags.has('json')) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`\nverify-structure root=${root} layout=${layout.layout} parser=lexical-tokenizer`)
    for (const r of report.rules) console.log(`  [${r.violations > 0 ? 'FAIL' : 'PASS'}] ${r.id} ${r.title.padEnd(18)} checked=${String(r.checked).padEnd(4)} violations=${r.violations}`)
    for (const i of items) {
      const st = i.status === 'pending' ? 'PENDING' : i.status === 'over' ? 'FAIL' : 'INFO'
      console.log(`  [${st.padEnd(7)}] ${i.id.padEnd(26)} ${String(i.actual).padStart(5)} / ${String(i.limit ?? '-').padStart(4)}${i.note ? ` — ${i.note}` : ''}`)
    }
    console.log(`  exports: ${(state.exports?.keys ?? []).length} keys (expected ${EXPORTS_WHITELIST.length}); entries built ${state.exports?.entries.filter((e) => e.source).length ?? 0}/${state.exports?.entries.length ?? 0}`)
    console.log(`  rows: plan all=${ALL_ROWS.length} host=${HOST_ROWS.length}; patch all=${state.rows.all?.present ? state.rows.all.count : 'PENDING'} host=${state.rows.host?.present ? state.rows.host.count : 'PENDING'}`)
    if (state.domainKernelValue > 0) console.log(`  domain->kernel value imports: ${state.domainKernelValue}`)
    if (pending.length > 0) {
      console.log(`\nPENDING (${pending.length}; not counted as passing):`)
      for (const p of pending) console.log(`  - ${p}`)
    }
    if (cannotDecide.length > 0) {
      console.log(`\nCANNOT-DECIDE (${cannotDecide.length}):`)
      for (const c of cannotDecide) console.log(`  - ${c}`)
    }
    if (violations.length > 0) {
      console.log(`\nVIOLATIONS (${violations.length}):`)
      for (const v of violations) console.log(`  - [${v.rule ?? 'HARNESS'}/${v.code}] ${v.file ? `${v.file}${v.line ? `:${v.line}` : ''}: ` : ''}${v.message}`)
    }
    console.log(`\n${exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'}`)
  }
  return exit
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(`verify-structure: harness error: ${err?.stack ?? err}`)
  process.exit(3)
})
