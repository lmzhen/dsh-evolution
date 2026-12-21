import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG, LOCALES, makeT, dictionariesByLocale, hasMessage, translate, normalizeLang } from '../../src/client/i18n/index.ts'
import { pagesRows } from '../../src/client/i18n/catalog/pages.ts'
import { PARAM_COPY } from '../../src/client/i18n/param-copy.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientRoot = path.resolve(here, '../../src/client')

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(entry.name)) out.push(p)
  }
  return out
}

test('i18n: every catalog row has all 8 non-empty languages; pages rows carry 8-language copy', () => {
  const rows = Object.entries(CATALOG) as Array<[string, Record<string, string>]>
  assert.ok(rows.length >= 930, 'catalog rows: ' + rows.length)
  for (const [key, row] of rows) {
    for (const lang of LOCALES) {
      assert.equal(typeof row[lang], 'string', `${key} missing ${lang}`)
      assert.ok(row[lang]!.trim() !== '', `${key} empty ${lang}`)
    }
  }
  assert.ok(Object.keys(pagesRows).length >= 826)
  const t = makeT('zh'); assert.equal(t('待我确认'), '待我确认')
  const dicts = dictionariesByLocale(); assert.deepEqual(Object.keys(dicts).sort(), [...LOCALES].sort())
  for (const lang of LOCALES) assert.ok(Object.keys(dicts[lang]!).length > 0)
  assert.equal(normalizeLang('de-DE'), 'de'); assert.equal(normalizeLang('xx'), 'en')
  assert.equal(makeT('en')('{n} 次', { n: 1 }), '1×')
  assert.equal(makeT('en')('运行时：'), 'Runtime: ')
  assert.equal(makeT('en')('error.boundary.title'), 'Something went wrong on this screen')
  assert.ok(!makeT('en')('这里只列出最近改动的技能；待我确认、合并待批、复核发现和健康提醒只在需要你处理时才占用第一行。待我确认里另有 {stale} 条需要重新暂存、{expired} 条已过期；这里只统计等你直接决定的未过期条目。', { stale: 1, expired: 1 }).includes('items to restage'))
})

test('i18n: every Chinese t() literal in the new client has a catalog row; placeholders are preserved in all 8 languages', () => {
  const cjk = /\p{Script=Han}/u
  const badScript = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Hangul}]/u
  const keys = new Set<string>()
  for (const file of walk(clientRoot)) {
    if (/i18n[\\/](param-copy|catalog[\\/]|index|rows)/.test(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    for (const m of text.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1]!.replace(/\\'/g, "'").replace(/\\n/g, '\n'))
    for (const m of text.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(m[1]!.replace(/\\n/g, '\n'))
  }
  assert.ok(keys.size >= 700, 'direct t keys ' + keys.size)
  const ph = (s: string): string => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
  const missing: string[] = []; const badPh: string[] = []; const hanOutsideJa: string[] = []
  for (const key of keys) {
    if (!hasMessage(key)) { missing.push(key); continue }
    const row = CATALOG[key as keyof typeof CATALOG] as Record<string, string>
    for (const lang of LOCALES) {
      if (cjk.test(key) && ph(row[lang]!) !== ph(key)) badPh.push(`${lang}:${key}`)
      if (lang !== 'ja' && lang !== 'zh' && cjk.test(row[lang]!)) hanOutsideJa.push(`${lang}:${key}`)
    }
  }
  assert.deepEqual(missing, [])
  assert.deepEqual(badPh.slice(0, 10), [])
  // old reviewed rows can contain CJK product names inside non-ja copy only if unavoidable; current catalog must be clean
  assert.deepEqual(hanOutsideJa.slice(0, 10), [])
})

test('i18n: param copy has 44 fields + groups/units/values in 8 languages', () => {
  const fields = Object.keys(PARAM_COPY.fields); assert.equal(fields.length, 44)
  for (const key of fields) for (const lang of LOCALES) { const row = PARAM_COPY.fields[key]!; assert.ok(row.label[lang]!.trim() !== '', `${key}/label/${lang}`); assert.ok(row.hint[lang]!.trim() !== '', `${key}/hint/${lang}`) }
  for (const group of Object.keys(PARAM_COPY.groups)) for (const lang of LOCALES) assert.ok(PARAM_COPY.groups[group]![lang]!.trim() !== '')
  for (const unit of Object.keys(PARAM_COPY.units)) for (const lang of LOCALES) assert.ok(PARAM_COPY.units[unit]![lang]!.trim() !== '')
  const t = makeT('en'); assert.equal(translate('en', 'error.title'), CATALOG['error.title'].en); assert.notEqual(t('待我确认'), '待我确认')
  assert.equal(t('待我确认'), CATALOG['待我确认'].en)
})

test('i18n target semantic keys exist in all 8 languages', () => {
  for (const key of ['entry.label', 'nav.overview', 'nav.skills', 'nav.memory', 'nav.review', 'nav.approval', 'nav.merge', 'nav.curator', 'nav.maintenance', 'nav.health', 'nav.diagnostics', 'common.refresh', 'common.back', 'common.loading', 'workbench.title']) {
    assert.ok(hasMessage(key), key); const row = CATALOG[key as keyof typeof CATALOG] as Record<string, string>
    for (const lang of LOCALES) assert.ok(row[lang]!.trim() !== '', key + '/' + lang)
  }
})
