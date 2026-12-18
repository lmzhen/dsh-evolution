/**
 * Client i18n: eight languages complete on every row, placeholder parity, fallback behavior, no
 * missing key referenced by the UI and no dead catalog key. The usage audit scans the client
 * sources for literal keys and the dynamic key families the views build at runtime; the same
 * rule set is used here so a typo in a `t('...')` call or a key nobody renders fails the test.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG, LOCALES, dictionariesByLocale, fillTemplate, hasMessage, lookup, makeT, translate } from '../../src/client/i18n/index.ts'
import { commonRows } from '../../src/client/i18n/catalog.common.ts'
import { skillsRows } from '../../src/client/i18n/catalog.skills.ts'
import { memoryRows, reviewRows } from '../../src/client/i18n/catalog.memory.ts'

const MESSAGE_KEYS = Object.keys(CATALOG)
import { opsRows } from '../../src/client/i18n/catalog.ops.ts'
import { healthRows } from '../../src/client/i18n/catalog.health.ts'
import { settingsRows } from '../../src/client/i18n/catalog.settings.ts'
import { diagnosticsRows } from '../../src/client/i18n/catalog.diagnostics.ts'
import { runsRows } from '../../src/client/i18n/catalog.runs.ts'
import { legacyRows } from '../../src/client/i18n/catalog.legacy.ts'
import { ERROR_CODES } from '../../src/shared/errors.ts'
import { API_ERROR_CODES } from '../../src/shared/contract.ts'
import { PROBE_SIGNALS } from '../../src/client/adapters-pages.ts'
import { categoryOf } from '../../src/client/errors.ts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const CLIENT_SRC = join(HERE, '..', '..', 'src', 'client')
const PLACEHOLDER = /\{(\w+)\}/g

function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map(match => match[1]!).sort()
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (full.endsWith('.ts')) out.push(full)
  }
  return out
}

/** Dynamic key families the views build at runtime; each prefix marks all catalog keys under it as used. */
const DYNAMIC_PREFIXES = ['error.code.', 'error.cat.', 'health.verdict.', 'health.signal.', 'health.rule.', 'curator.plan.kind.', 'curator.lifecycle.state.', 'diagnostics.services.', 'diag.fact.', 'diag.runtime.', 'params.group.', 'params.source.', 'params.tier.', 'params.applies.', 'file.kind.', 'merge.tab.', 'merge.empty.', 'merge.stage.', 'merge.run.', 'merge.history.kind.', 'merge.history.reason.', 'approval.risk.', 'settings.group.', 'skills.action.', 'skills.filter.', 'skills.state.', 'memory.state.', 'memory.kind.', 'memory.history.', 'review.area.', 'review.severity.', 'time.', 'settings.card.', 'settings.hint.', 'overview.count.', 'approvalAge']

function clientSource(): string {
  let code = ''
  for (const file of walk(CLIENT_SRC)) {
    if (relative(CLIENT_SRC, file).replace(/\\/g, '/').startsWith('i18n/')) continue
    code += '\n' + readFileSync(file, 'utf8')
  }
  return code
}

/** Keys the client code can render: literal `t/translate/tryKey` args, catalog-shaped string literals, dynamic families. */
function usedKeys(code: string): Set<string> {
  const used = new Set<string>()
  for (const match of code.matchAll(/\bt\(\s*'([a-zA-Z0-9_.-]+)'(?!\s*\+)/g)) used.add(match[1]!)
  for (const match of code.matchAll(/\b(?:translate|tryKey)\(\s*(?:face\.lang|lang)\s*,\s*'([a-zA-Z0-9_.-]+)'(?!\s*\+)/g)) used.add(match[1]!)
  for (const match of code.matchAll(/'([a-zA-Z0-9_.-]+)'/g)) if (hasMessage(match[1]!)) used.add(match[1]!)
  for (const match of code.matchAll(/'([a-zA-Z0-9_.-]+\.)'\s*\+/g)) {
    for (const key of MESSAGE_KEYS) if (key.startsWith(match[1]!)) used.add(key)
  }
  for (const prefix of DYNAMIC_PREFIXES) {
    if (code.includes("'" + prefix + "'") || code.includes('`' + prefix)) {
      for (const key of MESSAGE_KEYS) if (key.startsWith(prefix)) used.add(key)
    }
  }
  return used
}

test('i18n: the eight languages are the old family languages and every row is complete', () => {
  assert.deepEqual([...LOCALES], ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'])
  const bad: string[] = []
  for (const key of MESSAGE_KEYS) {
    const row = (CATALOG as Record<string, Record<string, string>>)[key]!
    for (const lang of LOCALES) {
      if (typeof row[lang] !== 'string' || row[lang]!.trim() === '') bad.push(key + '.' + lang)
    }
  }
  assert.deepEqual(bad, [], 'every message needs all eight languages')
  assert.ok(MESSAGE_KEYS.length > 600, 'the catalog covers the workbench copy in all languages')
})

test('i18n: the catalog parts are disjoint (no message defined twice)', () => {
  const parts: Record<string, Record<string, unknown>> = { common: commonRows, skills: skillsRows, memory: memoryRows, review: reviewRows, ops: opsRows, health: healthRows, settings: settingsRows, diagnostics: diagnosticsRows, runs: runsRows, legacy: legacyRows }
  const seen = new Map<string, string>()
  const dup: string[] = []
  for (const [part, rows] of Object.entries(parts)) {
    for (const key of Object.keys(rows)) {
      const previous = seen.get(key)
      if (previous !== undefined) dup.push(key + ' (' + previous + ' + ' + part + ')')
      seen.set(key, part)
    }
  }
  assert.deepEqual(dup, [])
  assert.equal(seen.size, MESSAGE_KEYS.length)
})

test('i18n: placeholders match across all eight languages of a row', () => {
  const bad: string[] = []
  for (const key of MESSAGE_KEYS) {
    const row = (CATALOG as Record<string, Record<string, string>>)[key]!
    const expected = placeholders(row.en!)
    for (const lang of LOCALES) {
      const actual = placeholders(row[lang]!)
      if (actual.join(',') !== expected.join(',')) bad.push(key + '.' + lang + ' [' + actual.join(',') + '] != [' + expected.join(',') + ']')
    }
  }
  assert.deepEqual(bad, [])
})

test('i18n: singular `.one` rows accompany their base row and carry the same placeholder', () => {
  const orphans = MESSAGE_KEYS.filter(key => key.endsWith('.one') && !hasMessage(key.slice(0, -4)))
  assert.deepEqual(orphans, [], 'a .one row must have a base row')
  const samples = MESSAGE_KEYS.filter(key => key.endsWith('.one') && hasMessage(key.slice(0, -4)))
  assert.ok(samples.length > 0, 'singular rows exist for count messages')
  for (const key of samples) {
    const one = (CATALOG as Record<string, Record<string, string>>)[key]!
    for (const lang of LOCALES) assert.ok(one[lang]!.trim() !== '', key + '.' + lang + ' must be complete')
  }
  assert.equal(translate('en', 'approvalAgeDays', { n: 1 }), '1 d ago')
  assert.equal(translate('en', 'approvalAgeDays', { n: 3 }), '3 d ago')
  assert.equal(translate('en', 'time.days', { n: 1 }), '1 day ago')
  assert.equal(translate('en', 'time.days', { n: 3 }), '3 days ago')
  assert.equal(translate('zh', 'approvalAgeDays', { n: 3 }), '3 天前')
  assert.equal(translate('zh', 'time.days', { n: 1 }), '1 天前')
})

test('i18n: fallbacks are English and then the key; unmatched placeholders stay visible', () => {
  assert.equal(lookup('en', 'no.such.key'), 'no.such.key')
  assert.equal(translate('zh', 'no.such.key'), 'no.such.key')
  assert.equal(translate('en', 'overview.title'), 'Overview')
  assert.equal(translate('zh', 'overview.title'), '总览')
  assert.equal(translate('fr', 'overview.title'), 'Vue d’ensemble')
  assert.equal(fillTemplate('{a} + {b}', { a: 'x' }), 'x + {b}')
  assert.equal(fillTemplate('plain', undefined), 'plain')
  // Every row resolves in every language to copy, never to its key.
  for (const key of MESSAGE_KEYS) for (const lang of LOCALES) assert.notEqual(translate(lang, key), key, key + '.' + lang)
})

test('i18n: the platform dictionary shape carries all eight languages', () => {
  const dicts = dictionariesByLocale()
  assert.deepEqual(Object.keys(dicts).sort(), [...LOCALES].sort())
  for (const lang of LOCALES) {
    assert.equal(Object.keys(dicts[lang]!).length, MESSAGE_KEYS.length)
    for (const key of MESSAGE_KEYS) assert.equal(typeof dicts[lang]![key], 'string')
  }
  const t = makeT('ja')
  assert.equal(t('nav.skills'), 'スキル')
})

test('i18n: every error code (domain + API) has a localized sentence, never a bare code', () => {
  for (const code of [...ERROR_CODES, ...API_ERROR_CODES]) {
    for (const lang of LOCALES) {
      const text = translate(lang, 'error.code.' + code)
      if (hasMessage('error.code.' + code)) assert.notEqual(text, 'error.code.' + code)
    }
  }
  // Domain codes without specific copy still get a category sentence through `errorCodeText`.
  for (const code of ERROR_CODES) {
    if (hasMessage('error.code.' + code)) continue
    assert.ok(hasMessage('error.cat.' + categoryOf(code)), 'no specific or category copy for ' + code)
  }
})

test('i18n: the 13 probe/health signals all have a localized label', () => {
  assert.equal(PROBE_SIGNALS.length, 13)
  assert.equal(new Set(PROBE_SIGNALS).size, 13)
  for (const signal of PROBE_SIGNALS) {
    const key = 'health.signal.' + signal
    assert.ok(hasMessage(key), 'missing signal label: ' + signal)
    for (const lang of LOCALES) assert.notEqual(translate(lang, key), key)
  }
})

test('i18n: every key the UI references exists and every catalog key is rendered somewhere', () => {
  const code = clientSource()
  const used = usedKeys(code)
  const missing = [...used].filter(key => !hasMessage(key)).sort()
  assert.deepEqual(missing, [], 'referenced but missing from the catalog')
  const unused = MESSAGE_KEYS.filter(key => !used.has(key)).sort()
  assert.deepEqual(unused, [], 'catalog keys no UI code renders (dead copy)')
})

test('i18n: no hard-coded CJK copy in the client sources outside the catalog', () => {
  // Literal visible copy must go through t(); only code, comments and protocol names remain in TSX-free views.
  const files = walk(CLIENT_SRC).filter(file => {
    const rel = relative(CLIENT_SRC, file).replace(/\\/g, '/')
    // `settings/param-copy.ts` is the 8-language copy table; `settings/params.ts` carries the old
    // unit-table keys (e.g. '毫秒') as metadata keys, not as visible copy.
    return !rel.startsWith('i18n/') && rel !== 'settings/param-copy.ts' && rel !== 'settings/params.ts'
  })
  const cjk = /[\u4e00-\u9fff]/
  const offenders: string[] = []
  for (const file of files) {
    const rel = relative(CLIENT_SRC, file).replace(/\\/g, '/')
    const lines = readFileSync(file, 'utf8').split(/\r?\n/)
    for (const [index, line] of lines.entries()) {
      if (line.trimStart().startsWith('*') || line.trimStart().startsWith('//') || line.trimStart().startsWith('/*')) continue
      // String/template literals with CJK outside comments would be hard-coded copy.
      const literals = line.match(/'[^']*'|"[^"]*"|`[^`]*`/g) ?? []
      for (const literal of literals) if (cjk.test(literal)) offenders.push(rel + ':' + String(index + 1) + ' ' + literal.slice(0, 40))
    }
  }
  assert.deepEqual(offenders, [])
})
