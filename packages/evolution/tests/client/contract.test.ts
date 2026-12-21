import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FAMILY_VERSION, PRODUCT_BUNDLE } from '../../src/client/workbench/settings/install-scope.ts'
import { WORKBENCH_ID, VIEW_IDS } from '../../src/client/workbench/navigation.ts'
import { CSS, CSS_TAG_ID } from '../../src/client/styles/index.ts'
import { createUiStore, INITIAL_UI_STATE } from '../../src/client/workbench/ui-state.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(here, '../../src/client')
const pkgRoot = path.resolve(here, '../..')

test('contract: family version/bundle literals; single client entry; old UI implementation removed', () => {
  assert.equal(FAMILY_VERSION, '0.74.0')
  assert.equal(PRODUCT_BUNDLE, '@deepseek-ai/dsh-evolution-all')
  assert.equal(CSS_TAG_ID, 'evolution-ui')
  assert.ok(CSS.includes('--evo-bg') && CSS.includes('.evo-workbench') && CSS.includes('.evo-settings-page'))
  const manifest = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'))
  assert.equal(manifest.dsh?.client !== undefined, true)
  assert.ok(manifest.exports['./client'] !== undefined)
  for (const old of ['views', 'settings', 'ui/hooks.ts', 'ui/primitives.ts', 'i18n/catalog.common.ts', 'i18n/catalog.legacy.ts', 'styles.ts', 'shell.ts', 'store.ts']) {
    assert.equal(fs.existsSync(path.join(clientRoot, old)), false, 'old client file must be gone: ' + old)
  }
  for (const required of ['index.ts', 'workbench/WorkbenchRoot.tsx', 'workbench/settings/SettingsPage.tsx', 'i18n/catalog/pages.ts', 'styles/tokens.css.ts']) {
    assert.equal(fs.existsSync(path.join(clientRoot, required)), true, 'missing new client file: ' + required)
  }
})

test('contract: 10 workbench views and in-memory UI state store', () => {
  assert.equal(WORKBENCH_ID, 'evolution.workbench')
  assert.deepEqual(VIEW_IDS, ['overview', 'skills', 'memory', 'review', 'approval', 'merge', 'curator', 'maintenance', 'health', 'diagnostics'])
  const ui = createUiStore(INITIAL_UI_STATE)
  ui.patch('merge', { queue: 'fuse', expiredOnly: true }); assert.equal(ui.getState().merge.queue, 'fuse'); assert.equal(ui.getState().merge.expiredOnly, true)
  ui.patch('shell', { view: 'approval' }); assert.equal(ui.getState().shell.view, 'approval')
  ui.patch('examples', { skills: true }); assert.equal(ui.getState().examples.skills, true)
  const fresh = createUiStore(INITIAL_UI_STATE); assert.equal(fresh.getState().shell.view, 'overview'); assert.equal(fresh.getState().merge.queue, 'pending')
})

test('contract: exact fetch only through core transport/api; no direct fetch in pages or models', () => {
  const files: string[] = []
  const walk = (dir: string): void => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(e.name)) files.push(p) } }
  walk(clientRoot)
  const offenders: string[] = []
  for (const file of files) {
    const rel = path.relative(clientRoot, file).replace(/\\/g, '/')
    if (rel === 'core/transport.ts' || rel === 'core/api.ts' || rel === 'transport-browser.ts') continue
    if (/\bfetch\s*\(/.test(fs.readFileSync(file, 'utf8'))) offenders.push(rel)
  }
  assert.deepEqual(offenders, [])
})
