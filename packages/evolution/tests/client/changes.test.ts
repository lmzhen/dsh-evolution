import test from 'node:test'
import assert from 'node:assert/strict'
import { CATALOG, LOCALES, makeT } from '../../src/client/i18n/index.ts'
import { DEFAULT_DIFF_MODES, FIELD_KEYS, KIND_KEYS, isLongChange, resolveDiffModes, summarizeChanges, type ReadyChanges } from '../../src/client/ui/markdown/changes.ts'

const base: ReadyChanges = {
  status: 'ready', changes: [], totalChanges: 0, metaChanges: [], metaOtherChanged: false, metaTruncated: false,
  metaDiffHidden: false, metaUnavailable: false, reordered: false, bodyChanged: false, truncated: false,
}

test('changes: mode resolution covers empty, first-version renderability, ready and fallback reasons', () => {
  const h = [{ newText: 'x' }]
  // Literal expectation: flipping DEFAULT_DIFF_MODES back to source/source must break this gate.
  assert.deepEqual(DEFAULT_DIFF_MODES, { normal: 'changes', first: 'new' })
  assert.deepEqual(resolveDiffModes({ against: null, hunks: [] }), { available: [], default: null })
  assert.deepEqual(resolveDiffModes({ against: null, hunks: h, firstBodyKind: 'render' }), { available: ['new', 'source'], default: 'new' })
  for (const kind of ['frontmatter-only', 'malformed-frontmatter', 'empty'] as const) {
    assert.deepEqual(resolveDiffModes({ against: null, hunks: h, firstBodyKind: kind }), { available: ['new', 'source'], default: 'source' })
  }
  const ready = { ...base }
  assert.deepEqual(resolveDiffModes({ against: 2, hunks: h, changes: ready }), { available: ['changes', 'compare', 'source'], default: 'changes' })
  assert.deepEqual(resolveDiffModes({ against: 2, hunks: h, changes: { status: 'fallback', reason: 'too-large' } }), { available: ['compare', 'source'], default: 'source' })
  assert.deepEqual(resolveDiffModes({ against: 2, hunks: h, changes: { status: 'fallback', reason: 'missing' } }), { available: ['source'], default: 'source' })
  assert.deepEqual(resolveDiffModes({ against: 2, hunks: h }), { available: ['compare', 'source'], default: 'source' })
})

test('changes: summary state machine enumerates body/meta/other/blank/reorder/truncated combinations', () => {
  const t = makeT('zh')
  const withBody: ReadyChanges = {
    ...base, totalChanges: 3, bodyChanged: true,
    changes: [
      { kind: 'added', heading: true, newSection: 'A', mode: 'markdown', newText: 'x' },
      { kind: 'modified', newSection: 'A › B', mode: 'markdown', oldText: 'a', newText: 'b' },
      { kind: 'removed', oldSection: 'Old', mode: 'markdown', oldText: 'c' },
    ],
  }
  const body = summarizeChanges(t, withBody).texts
  assert.ok(body.includes('正文共 3 项变化'))
  assert.ok(body.includes('新增 1 项') && body.includes('修改 1 项') && body.includes('删除 1 项'))
  assert.ok(body.some((x) => x.includes('涉及章节：A › B、Old')))
  const truncated = summarizeChanges(t, { ...withBody, totalChanges: 25, changes: withBody.changes, truncated: true }).texts
  assert.ok(truncated[0]?.includes('当前显示前 3 项'))
  assert.ok(!truncated.some((x) => x.startsWith('新增 ')))
  assert.ok(truncated.some((x) => x.startsWith('当前显示涉及章节：')))
  assert.ok(summarizeChanges(t, { ...base, bodyChanged: true }).texts[0]?.includes('正文只调整了空行或格式'))
  assert.ok(!summarizeChanges(t, { ...base, bodyChanged: true }).texts.some((x) => x.includes('没有可见变化')))
  assert.ok(summarizeChanges(t, base).texts[0]?.includes('没有可见变化'))
  const metaOnly: ReadyChanges = { ...base, metaChanges: [{ field: 'description', old: 'a', new: 'b' }] }
  assert.deepEqual(summarizeChanges(t, metaOnly).texts, ['技能信息已更新'])
  assert.equal(summarizeChanges(t, { ...base, metaOtherChanged: true }).texts[0], '其他设置也有更新，原文可查看')
  assert.ok(summarizeChanges(t, { ...base, metaUnavailable: true }).texts[0]?.includes('格式有问题'))
  const hidden: ReadyChanges = { ...base, metaChanges: [{ field: 'description', old: 'a…', new: 'a…', hidden: true }], metaTruncated: true, metaDiffHidden: true }
  assert.deepEqual(summarizeChanges(t, hidden).texts, ['技能信息已更新', '技能信息较长，变化在未显示的部分，可到原文查看'])
  const truncatedMeta: ReadyChanges = { ...base, metaChanges: [{ field: 'whenToUse', old: 'a…', new: 'b…' }], metaTruncated: true }
  assert.deepEqual(summarizeChanges(t, truncatedMeta).texts, ['技能信息已更新', '技能信息较长，只显示前一部分，可到原文查看'])
  const reorderedMeta: ReadyChanges = { ...base, reordered: true, metaChanges: [{ field: 'name', old: 'a', new: 'b' }] }
  assert.deepEqual(summarizeChanges(t, reorderedMeta).texts, ['技能信息已更新', '正文只调整了内容顺序，文字没有改；顺序可看「两版正文」或「原文」（长文只显示前一部分）。'])
  const reorderedOther: ReadyChanges = { ...base, reordered: true, metaOtherChanged: true }
  assert.deepEqual(summarizeChanges(t, reorderedOther).texts, ['其他设置也有更新，原文可查看', '正文只调整了内容顺序，文字没有改；顺序可看「两版正文」或「原文」（长文只显示前一部分）。'])
  const mixedReorder: ReadyChanges = { ...withBody, reordered: true }
  assert.ok(summarizeChanges(t, mixedReorder).texts.includes('另有内容只换了位置'))
  assert.deepEqual(summarizeChanges(t, { ...metaOnly, bodyChanged: true }).texts, ['技能信息已更新', '正文只调整了空行或格式；段落、列表、引用块、代码块的内容或边界可能随之变化。'])
})

test('changes: long modified cards and dynamic key families are present in all eight languages', () => {
  assert.equal(isLongChange(undefined, 'x'), false)
  assert.equal(isLongChange('short', 'short too'), false)
  assert.equal(isLongChange('x'.repeat(801), 'short'), true)
  assert.equal(isLongChange(Array.from({ length: 16 }, () => 'l').join('\n'), 'short'), true)
  const keys = [
    ...Object.values(FIELD_KEYS), ...Object.values(KIND_KEYS),
    'reader.changes', 'reader.newOnly', 'reader.blankOnlyDiff', 'reader.firstVersionInfoHint', 'reader.compare',
    'changes.total', 'changes.totalPartial', 'changes.added', 'changes.modified', 'changes.removed', 'changes.locations',
    'changes.tagAdded', 'changes.tagModified', 'changes.tagRemoved',
    'changes.locationsPartial', 'changes.locationSep', 'changes.meta', 'changes.otherSettings', 'changes.metaUnavailable',
    'changes.metaTruncated', 'changes.metaDiffHidden', 'changes.metaFieldHidden', 'changes.noBody', 'changes.bodyFormatOnly',
    'changes.reorderedOnly', 'changes.reorderedNote', 'changes.fallback', 'changes.fallbackParse', 'changes.fallbackMissing',
    'changes.missingStat', 'changes.large', 'changes.before', 'changes.after', 'changes.place', 'changes.start',
    'changes.focus', 'changes.focusPartial', 'changes.whitespaceOnly', 'changes.plainRefs', 'changes.htmlNote',
    'changes.showBeforeFull', 'changes.notSet', 'reader.wholeCompareNote', 'reader.previewSame',
  ]
  const cjk = /\p{Script=Han}/u
  const ph = (s: string): string => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
  for (const key of keys) {
    const row = CATALOG[key as keyof typeof CATALOG] as Record<string, string>
    assert.ok(row !== undefined, key)
    for (const lang of LOCALES) {
      assert.ok(row[lang]!.trim() !== '', key + '/' + lang)
      assert.equal(ph(row[lang]!), ph(row.zh), key + '/' + lang + ' placeholders')
      if (lang !== 'ja' && lang !== 'zh') assert.ok(!cjk.test(row[lang]!), key + '/' + lang + ' has Han')
    }
  }
  for (const key of ['reader.changes', 'reader.newOnly', 'reader.compare', 'reader.source']) {
    for (const lang of LOCALES) assert.ok((CATALOG[key as keyof typeof CATALOG] as Record<string, string>)[lang]!.length <= 18, key + '/' + lang + ' too long')
  }
  for (const lang of LOCALES) {
    const t = makeT(lang)
    const texts = summarizeChanges(t, { ...base, totalChanges: 1, bodyChanged: true, changes: [{ kind: 'modified', newSection: 'S', mode: 'markdown', oldText: 'a', newText: 'b' }] }).texts
    assert.ok(texts.length >= 3, lang)
    assert.ok(texts.every((s) => !s.includes('{')))
    assert.ok(!texts.join(' ').includes('整篇对照'))
  }
})
