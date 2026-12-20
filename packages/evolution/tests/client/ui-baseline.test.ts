/**
 * Visual baseline guard for the approved "Paper Workbench" target (0.72.2 direction).
 * The family's one stylesheet is frozen byte-for-byte: an unreviewed visual change must fail
 * here and be re-approved with real old/current/target screenshots. The old v0.71.1 baseline
 * hash and its card-heavy selectors are deliberately gone — this is the new reviewed baseline.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { CSS } from '../../src/client/styles.ts'

// Reviewed target stylesheet (Paper Workbench: hairlines, stat strips, pill tabs, accordion
// settings, flat detail sections, 66px small disclosure button). Update only with visual proof.
const TARGET_CSS_SHA256 = '61970674e60580ab203ded27dcae46591229db66bc3edb6d774f0ea6c90b8c3b'

test('visual baseline: shared stylesheet equals the reviewed Paper Workbench target', () => {
  assert.equal(createHash('sha256').update(CSS).digest('hex'), TARGET_CSS_SHA256)
})

test('visual target: old card-heavy presentation debt is removed and the approved primitives are present', () => {
  for (const primitive of [
    '.evo-stat{', '.evo-tabs-underline{', '.evo-acc{', '.evo-flat-section{', '.evo-detail-section{',
    '.evo-badge[data-tone="warn"]{', '.evo-skill-desc--expanded{display:block;white-space:pre-wrap}',
    '--evo-aside:280px', '@media (max-width: 860px)', '@media (prefers-reduced-motion: reduce)',
  ]) assert.ok(CSS.includes(primitive), 'approved target primitive missing: ' + primitive)
  for (const removed of ['.evo-skill-desc--clamped', '.evo-tile{', '.evo-tile-active', '.evo-empty-ok', '.evo-empty{border:1px dashed']) {
    assert.equal(CSS.includes(removed), false, 'superseded selector must stay deleted: ' + removed)
  }
  assert.ok(CSS.includes('.evo-skill-desc{') && CSS.includes('-webkit-line-clamp:2'), 'default skill summary is still two clamped lines')
})
