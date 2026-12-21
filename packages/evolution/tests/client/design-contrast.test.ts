import test from 'node:test'
import assert from 'node:assert/strict'
import { tokensCss } from '../../src/client/styles/tokens.css.ts'
import { baseCss } from '../../src/client/styles/base.css.ts'
import { pagesCss } from '../../src/client/styles/pages.css.ts'
import { extraCss } from '../../src/client/styles/extra.css.ts'
import { motionCss } from '../../src/client/styles/motion.css.ts'
import { CSS } from '../../src/client/styles/index.ts'

test('design guard: single style aggregate; no !important; no raw hex outside tokens; transitions only under motion preference', () => {
  assert.ok(CSS.includes('--evo-bg')); assert.ok(CSS.includes('.evo-workbench')); assert.ok(CSS.includes('.evo-settings-page'))
  for (const [name, css] of [['tokens', tokensCss], ['base', baseCss], ['pages', pagesCss], ['extra', extraCss], ['motion', motionCss]] as const) {
    assert.ok(!css.includes('!important'), name + ' must not use !important')
  }
  for (const [name, css] of [['base', baseCss], ['pages', pagesCss], ['extra', extraCss], ['motion', motionCss]] as const) {
    const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []
    assert.deepEqual(hex, [], name + ' uses semantic tokens, found raw hex: ' + hex.slice(0, 6).join(','))
    assert.ok(!/(^|\n)\s*(html|body)\s*[{,]/.test(css), name + ' must not restyle the host root')
  }
  assert.ok(tokensCss.includes('body[data-ds-dark-theme]'))
  assert.ok(!/transition\s*:/.test(baseCss + pagesCss + extraCss), 'transitions live only in motion.css.ts')
  const reduceAt = motionCss.lastIndexOf('prefers-reduced-motion: reduce')
  const noPrefAt = motionCss.indexOf('prefers-reduced-motion: no-preference')
  assert.ok(noPrefAt >= 0 && reduceAt > noPrefAt, 'motion guard must come last')
  assert.ok(motionCss.includes('animation: none') && motionCss.includes('transition: none'))
})

function parseBlock(startLine: number): Record<string, string> {
  const lines = tokensCss.split('\n'); const map: Record<string, string> = {}
  for (let i = startLine; i < startLine + 40; i++) {
    for (const m of (lines[i] ?? '').matchAll(/--(evo-[\w-]+):\s*([^;]+);/g)) { const h = m[2]!.match(/#[0-9a-fA-F]{6}/); if (h !== null) map[m[1]!] = h[0] }
  }
  return map
}
function luminance(hex: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!
}
function ratio(a: string, b: string): number { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

test('contrast: light/dark primary, secondary, tertiary, accent, danger, warn and solid buttons meet WCAG AA', () => {
  const lines = tokensCss.split('\n')
  const darkLine = lines.findIndex((l) => l.includes('body[data-ds-dark-theme]') && l.includes('evo-workbench'))
  assert.ok(darkLine > 0)
  const light = parseBlock(2); const dark = parseBlock(darkLine + 1)
  assert.ok(Object.keys(light).length >= 38); assert.ok(Object.keys(dark).length >= 38)
  const pairs: Array<[string, string, number]> = [
    ['ink', 'bg', 4.5], ['ink-2', 'bg', 4.5], ['ink-3', 'bg', 4.5], ['accent', 'bg', 4.5], ['danger', 'bg', 4.5], ['warn', 'bg', 4.5],
    ['on-ink', 'ink-solid', 4.5], ['on-accent', 'accent-solid', 4.5], ['ink', 'code-bg', 4.5],
  ]
  for (const [fg, bg, min] of pairs) {
    const lr = ratio(light['evo-' + fg]!, light['evo-' + bg]!); const dr = ratio(dark['evo-' + fg]!, dark['evo-' + bg]!)
    assert.ok(lr >= min, `light ${fg}/${bg} = ${lr.toFixed(2)} < ${min}`)
    assert.ok(dr >= min, `dark ${fg}/${bg} = ${dr.toFixed(2)} < ${min}`)
  }
})
