/**
 * Visual restoration guard: the family's one stylesheet stays byte-equal to the published
 * v0.71.1 visual baseline after removing the explicitly reviewed state modifiers below.
 * A bug-fix/optimization must not silently drift the UI again; changing a shared rule requires
 * deliberately updating this baseline and recording the old/new visual evidence.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { CSS } from '../../src/client/styles.ts'

// Full CSS of v0.71.1's styles.ts (182 rules/lines, including tokens and responsive rules).
const V0711_CSS_SHA256 = '66ae9a265bf9f79681c8bc72487c41a889ff5ce050bafeab1dff3b43200eac01'
// Only opt-in state modifiers may be added on top. The default collapsed skill description uses
// the original v0.71.1 rule unchanged; --expanded applies only after the reader explicitly asks.
const APPROVED_ADDITIONS = ['.evo-skill-desc--expanded{display:block;white-space:pre-wrap}']

test('visual baseline: shared stylesheet equals v0.71.1 plus reviewed state modifiers only', () => {
  const lines = CSS.split('\n')
  const additions = lines.filter(line => !line.startsWith('.evo-skill-desc--'))
  assert.deepEqual(lines.filter(line => line.startsWith('.evo-skill-desc--')), APPROVED_ADDITIONS)
  assert.equal(createHash('sha256').update(additions.join('\n')).digest('hex'), V0711_CSS_SHA256)
})

test('visual restoration: truthful states reuse the original visual footprint', () => {
  const styles = CSS
  const originalSkillSummary = '.evo-skill-desc{margin:0;color:var(--evo-fg-2);font-size:12px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}'
  assert.ok(styles.includes(originalSkillSummary), 'list/default detail description must keep the original two-line summary rule')
  assert.equal(styles.includes('.evo-skill-desc--clamped'), false, 'the 0.72.0 split not shared with the baseline is removed')
})
