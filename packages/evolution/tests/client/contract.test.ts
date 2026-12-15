/**
 * Client ↔ shared contract and source-shape guards:
 *  - the client bundle imports only `react`, `shared/` and its own modules (no platform internals,
 *    no node builtins, no old routes, no DB/storage, no eval/HTML injection);
 *  - every contract op and route the API layer maps comes from `shared/contract.ts` (no second op
 *    list), and every view op the workbench needs is actually called;
 *  - the client registers the real slot rows / locale / styles (bare-root UI row contract);
 *  - the workbench has the ten views, the health page knows the 13 signals, and the settings
 *    metadata matches the shared E3 catalog.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COMMAND_OPS, QUERY_OPS } from '../../src/shared/contract.ts'
import { PROBE_SIGNALS } from '../../src/client/adapters-pages.ts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const SRC = join(HERE, '..', '..', 'src')
const CLIENT = join(SRC, 'client')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.ts')) out.push(full)
  }
  return out
}
const clientFiles = walk(CLIENT)
const clientText = (): string => clientFiles.map(file => readFileSync(file, 'utf8')).join('\n')
const readRel = (rel: string): string => readFileSync(join(CLIENT, rel), 'utf8')

/** Extract the quoted view ids from the shell's `VIEW_ORDER` (the shell module imports react, so read it as text). */
function viewOrderOf(shell: string): string[] {
  const match = /const VIEW_ORDER: readonly WorkbenchViewId\[\] = \[([^\]]+)\]/.exec(shell)
  assert.ok(match !== null, 'VIEW_ORDER not found')
  return [...match![1]!.matchAll(/'([a-z]+)'/g)].map(item => item[1]!)
}

test('contract: the API layer maps every contract op (no second op list)', () => {
  const api = readRel('api.ts')
  for (const op of QUERY_OPS) assert.ok(api.includes("'" + op + "'"), 'query op missing from client api.ts: ' + op)
  for (const op of COMMAND_OPS) assert.ok(api.includes("'" + op + "'"), 'command op missing from client api.ts: ' + op)
  assert.ok(api.includes("from '../shared/contract.ts'"), 'op/route/DTO names must come from the shared contract')
  assert.ok(api.includes('API_ROUTES.query') && api.includes('API_ROUTES.command'), 'routes come from API_ROUTES')
  assert.ok(!api.includes("'/api/evolution/v1/query'") && !api.includes("'/api/evolution/v1/command'"), 'no hardcoded route strings')
  assert.ok(!clientText().includes('/api/dsh-evolution'), 'old 0.69 routes must not appear in the client')
})

test('contract: every query op gets a real caller (and command ops except the 1.0 typed-unsupported pair)', () => {
  const views = clientFiles.filter(file => !file.endsWith('api.ts')).map(file => readFileSync(file, 'utf8')).join('\n')
  const queryOps = new Set<string>(QUERY_OPS)
  for (const op of queryOps) {
    // `api.query('op'` appears either in the views/store or in the shell; every read op is wired.
    assert.ok(views.includes("'" + op + "'"), 'query op is not called anywhere: ' + op)
  }
  // `approval.release` is NOT_SUPPORTED in 1.0 and `maintenance.cancel` has no run to cancel from
  // this page; both stay mapped in api.ts but have no button. Every other command has a caller.
  const unusedCommands: string[] = ['approval.release', 'maintenance.cancel']
  for (const op of COMMAND_OPS) {
    if (unusedCommands.includes(op)) continue
    assert.ok(views.includes("'" + op + "'") || views.includes("'approval.' + decision") || views.includes("'skills.' + verb"), 'command op is not called anywhere: ' + op)
  }
  // The dynamic calls resolve to real ops.
  const approval = readRel('views/approval.ts')
  assert.ok(approval.includes("'approval.' + decision") && approval.includes("'approval.' + decision") && approval.includes("'approval.restage'"))
  const skills = readRel('views/skill-detail.ts')
  assert.ok(skills.includes("'skills.' + verb") && skills.includes("'history.undo'"))
  const merge = readRel('views/merge.ts')
  assert.ok(merge.includes("'merge.decision'") && merge.includes("'merge.rows'") && merge.includes("'merge.body'") && merge.includes("'merge.history'") && merge.includes("'merge.view'"))
})

test('contract: client imports only react + its own modules + shared (no platform internals / node builtins)', () => {
  const offenders: string[] = []
  for (const file of clientFiles) {
    const rel = relative(SRC, file).replace(/\\/g, '/')
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/(?:^|\n)\s*import\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      const spec = match[1]!
      if (spec === 'react') continue
      if (spec.startsWith('.')) {
        // relative: must stay inside src/client or src/shared
        const target = relative(SRC, join(file, '..', spec)).replace(/\\/g, '/')
        if (target.startsWith('..') || (!target.startsWith('client/') && !target.startsWith('shared/'))) offenders.push(rel + ' -> ' + spec)
        continue
      }
      offenders.push(rel + ' -> ' + spec)
    }
  }
  assert.deepEqual(offenders, [], 'only react + relative client/shared imports are allowed')
  const text = clientText()
  for (const banned of ["from 'node:", 'require(', 'node:fs', 'node:fs/promises', 'node:sqlite', 'node:path', 'localStorage', 'sessionStorage', 'indexedDB']) {
    assert.ok(!text.includes(banned), 'browser half must not use ' + banned)
  }
  for (const banned of ['eval(', 'new Function', 'dangerouslySetInnerHTML', 'innerHTML', 'document.write']) {
    assert.ok(!text.includes(banned), 'client must not use ' + banned)
  }
  // No second copy of the shared contract types (adapter layer only reads the contract's DTOs).
  assert.ok(!/export\s+(interface|type)\s+ApiEnvelope/.test(text))
  assert.ok(!/export\s+(interface|type)\s+ContractErrorCode/.test(text))
})

/** Strip comments so source guards judge code, not prose ("never read globalThis.fetch" in a comment is fine). */
function codeOnly(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

test('G8-3: the client never calls globalThis.fetch; the transport comes from an injected public seat', () => {
  const code = codeOnly(clientText())
  for (const banned of ['globalThis.fetch', 'window.fetch', 'self.fetch', 'evolutionClientFetch']) assert.ok(!code.includes(banned), 'client must not use ' + banned)
  assert.ok(!/(^|[^.\w])fetch\s*\(/.test(code), 'no bare fetch(...) call may appear in the client sources')
  assert.ok(!/new\s+Function|\beval\s*\(/.test(code), 'no eval/Function')
  const index = readRel('index.ts')
  assert.ok(index.includes('normalizeTransport') && index.includes('TRANSPORT_SEATS'), 'index reads the transport seat through the shared seat names')
  assert.ok(index.includes('createClientApi({ transport: readTransport })'), 'api is built over the lazy transport resolver')
  assert.ok(index.includes('ctx.inject?.([seatName]'), 'late-provided transport seats are awaited through ctx.inject')
  assert.ok(index.includes('ctx.get?.(seatName)'), 'the transport seat is read through ctx.get')
  const transport = readRel('transport.ts')
  assert.ok(transport.includes("'evolutionClientTransport'") && transport.includes("'evolutionTransport'"), 'canonical + alias public seats')
  assert.ok(transport.includes('requestRaw') && transport.includes('requestJson') && transport.includes('fetch?: FetchLike'), 'three carrier shapes')
  assert.ok(transport.includes("'TRANSPORT_UNAVAILABLE'"), 'typed unavailable failure')
  const api = codeOnly(readRel('api.ts'))
  assert.ok(api.includes("from './transport.ts'") && api.includes('callRoute'), 'api.ts delegates every call to the transport port')
  assert.ok(!api.includes('globalThis'), 'api.ts touches no global transport')
  // The browser half depends only on react at the package level; the platform rc.2 exposes no
  // public exact-route/route-client package to import (dsh-client-connection is RPC-only and not in
  // our dsh.client.inject), so the seat is the seam a G5 adapter plugs into.
  assert.ok(!/from ['"]@deepseek-ai\//.test(code))
})

test('contract: the root row is the bare UI mount row and the client registers real slot surfaces', () => {
  const root = readFileSync(join(SRC, 'index.ts'), 'utf8')
  const entryText = readRel('index.ts')
  assert.ok(/export const name = 'evolution-ui'/.test(root), 'root row name is evolution-ui')
  assert.ok(/export const inject: string\[\] = \[\]/.test(root), 'root host half requires no service')
  assert.ok(/export const name = 'evolution-ui'/.test(entryText), 'client name is evolution-ui')
  assert.ok(/export const inject = \['slots', 'locale'\]/.test(entryText), 'client requires slots + locale')
  assert.ok(/export function apply\(\): void/.test(root), 'root host half exports apply (empty host half by rc2 contract)')
  assert.ok(!/from\s+['"]\.\/client/.test(root) && !/import\(/.test(root), 'the host half must not import the browser module')
  const entry = readRel('index.ts')
  for (const slot of ["'sidebar.panellist'", "'main'", "'settings.section'", "'settings.section.icon'", "'plugins.detail.section'"]) {
    assert.ok(entry.includes(slot), 'missing slot registration ' + slot)
  }
  assert.ok(entry.includes("WORKBENCH_ID = 'evolution.workbench'") || readRel('shell.ts').includes("WORKBENCH_ID = 'evolution.workbench'"))
  assert.ok(entry.includes('injectStyles') && entry.includes('CSS_TAG_ID'), 'the one stylesheet is injected')
  assert.ok(entry.includes('locale.register(NS'), 'locale dictionary registration is best effort')
  assert.ok(entry.includes('readConfigForms') && entry.includes("ctx.inject?.(['configForms']"), 'settings go through the platform configForms seat')
  assert.ok(entry.includes('panelSessionId'), 'merge decisions read the current main-view session from the public sessions seat')
  assert.ok(entry.includes("the workbench is not registered"), 'a missing seat warns instead of throwing')
})

test('contract: the workbench has the ten views and the health page the 13 signals', () => {
  const shell = readRel('shell.ts')
  const views = viewOrderOf(shell)
  assert.deepEqual(views, ['overview', 'skills', 'memory', 'review', 'approval', 'merge', 'curator', 'maintenance', 'health', 'diagnostics'])
  const health = readRel('views/health.ts')
  assert.ok(health.includes('HEALTH_SIGNAL_NAMES: readonly string[] = PROBE_SIGNALS'))
  for (const view of views) {
    assert.ok(shell.includes(view + ':'), 'view not wired in shell: ' + view)
    assert.ok(shell.includes("'" + view + "'"), 'view not in nav/order: ' + view)
  }
  assert.equal(PROBE_SIGNALS.length, 13)
  assert.deepEqual([...PROBE_SIGNALS], ['dedup_group', 'prefix_cluster', 'usage_observed', 'stamp_density', 'body_size', 'dup_heading', 'overlong_line', 'pointer_missing', 'citation_resolution', 'demand', 'narrow_name', 'description_chars', 'quality_low'])
})

test('contract: version/bundle literals follow the rc2/1.0 release line (rewritten by prepare-release)', () => {
  const settings = readRel('views/settings.ts')
  assert.ok(/export const FAMILY_VERSION = '1\.0\.0'/.test(settings))
  assert.ok(/export const PRODUCT_BUNDLE = '@deepseek-ai\/dsh-evolution-all'/.test(settings))
  assert.ok(settings.includes('subject.pkg?.name !== PRODUCT_BUNDLE'))
})

test('contract: the workbench source stays within the client shape budgets', () => {
  let total = 0
  for (const file of clientFiles) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim() !== '').length
    total += lines
    assert.ok(lines <= 600, relative(CLIENT, file).replace(/\\/g, '/') + ' has ' + String(lines) + ' non-empty lines (>600)')
  }
  assert.ok(total <= 7500, 'client non-empty lines ' + String(total) + ' > 7500')
  assert.ok(total > 2500, 'a real workbench is expected, not a stub')
})
