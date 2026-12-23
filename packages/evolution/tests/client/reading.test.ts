import test from 'node:test'
import assert from 'node:assert/strict'
import { displayBodyText } from '../../src/shared/frontmatter-locate.ts'
import { CATALOG, LOCALES, makeT, translate } from '../../src/client/i18n/index.ts'
import { buildMarkdownLabels, classifyDisplayBody, classifyPreviewPair, DEFAULT_BODY_MODE } from '../../src/client/ui/markdown/reading.ts'

const body = (display: string, truncated = false) => ({ display, chars: display.length, shown: display.length, total: display.length, truncated })
const NEW_KEYS = [
  'reader.modeLabel', 'reader.source', 'reader.preview', 'reader.compare', 'reader.previousVersion', 'reader.thisVersion',
  'reader.viewFirstDiff', 'reader.firstVersionStat', 'reader.firstVersionNote', 'reader.wholeCompareNote', 'reader.previewSame',
  'reader.samePartial', 'reader.truncatedWarn', 'reader.noBody', 'reader.noRenderBody', 'reader.renderFallback',
  'markdown.copy', 'markdown.copied', 'markdown.footnotes', 'markdown.code', 'markdown.wrap', 'markdown.unwrap',
]

test('reading: display classification keeps YAML-looking prefixes away from the renderer', () => {
  assert.equal(classifyDisplayBody('# 标题\n\n正文'), 'render')
  assert.equal(classifyDisplayBody('   \n'), 'empty')
  const onlyYaml = '---\nname: demo\ndescription: A demo\n---\n'
  assert.equal(classifyDisplayBody(displayBodyText(onlyYaml)), 'frontmatter-only')
  for (const raw of [
    '---\nname: demo\n', // unclosed, not truncated
    '---\nname: demo\n# no closing fence',
    '\n---\nname: demo\ndescription: A demo\n---\n\n正文', // frontmatter not on line 0
    '\uFEFF---\nname: demo\n', // BOM + unclosed
    '--- \nname: demo\ndescription: A demo\n---\n', // trailing space on opening fence
    '---\nplain paragraph without a closing fence',
  ]) {
    assert.equal(classifyDisplayBody(displayBodyText(raw)), 'malformed-frontmatter', JSON.stringify(raw))
  }
  // A body after a valid, stripped frontmatter that itself starts with a closed block is conservatively treated as metadata.
  const nestedStart = displayBodyText('---\nname: demo\n---\n\n---\nfoo\n---\n')
  assert.equal(classifyDisplayBody(nestedStart), 'frontmatter-only')
  // Truncation flags do not change the rule: a cut body that starts with --- and has no closing fence is still blocked.
  assert.equal(classifyDisplayBody('---\nname: demo\n' + 'x'.repeat(50)), 'malformed-frontmatter')
})

test('reading: preview-pair classification distinguishes full equality, partial equality and different previews', () => {
  assert.equal(classifyPreviewPair(body('same'), body('same')), 'same-static')
  assert.equal(classifyPreviewPair(body(''), body('')), 'same-static')
  // Old raw is exactly 20,000 graphemes (not truncated); new raw adds characters past the bound and truncates to the same display.
  assert.equal(classifyPreviewPair(body('same', false), body('same', true)), 'same-partial')
  assert.equal(classifyPreviewPair(body('same', true), body('same', false)), 'same-partial')
  assert.equal(classifyPreviewPair(body('same', true), body('same', true)), 'same-partial')
  assert.equal(classifyPreviewPair(body('old'), body('new')), 'compare')
  assert.equal(classifyPreviewPair(body('old', true), body('new', false)), 'compare')
})

test('reading: Markdown labels follow the platform shape and use localized chrome', () => {
  const labels = buildMarkdownLabels(makeT('zh'))
  assert.deepEqual(labels, {
    code: { copyLabel: '复制', copiedLabel: '已复制', toolbarLabels: { codeLabel: '代码', wrapLabel: '自动换行', unwrapLabel: '取消换行' } },
    footnotes: '脚注',
  })
  assert.equal(DEFAULT_BODY_MODE, 'preview')
  assert.equal(translate('zh', 'reader.compare'), '两版正文')
  assert.ok(!translate('zh', 'reader.wholeCompareNote').includes('整篇对照'))
})

test('reading: new copy exists in all eight languages with matching placeholders and no Chinese outside zh/ja', () => {
  const cjk = /\p{Script=Han}/u
  const placeholders = (s: string): string => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',')
  for (const key of NEW_KEYS) {
    assert.ok(key in CATALOG, key)
    const row = CATALOG[key as keyof typeof CATALOG] as Record<string, string>
    const expected = placeholders(row.zh)
    for (const lang of LOCALES) {
      assert.ok(row[lang]!.trim() !== '', key + '/' + lang)
      assert.equal(placeholders(row[lang]!), expected, key + '/' + lang)
      if (lang !== 'ja' && lang !== 'zh') assert.ok(!cjk.test(row[lang]!), key + '/' + lang + ' has Han: ' + row[lang])
      assert.ok(translate(lang, key).trim() !== '', key + '/' + lang)
    }
  }
})
