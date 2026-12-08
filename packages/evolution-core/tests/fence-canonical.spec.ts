// @tier fast
import { describe, expect, it } from 'vitest'
import { fencedLineMask, scanFences } from '../src/markdown-lines.ts'
import { resolveCitations, scanBodyHooks } from '../src/citations.ts'

/**
 * SYS-G6-FENCE: ONE canonical fence rule (length-aware). These cases pin the
 * exact disagreement the three old implementations had: a three-backtick line
 * inside a four-backtick block. The H2 mask and `scanBodyHooks` used to close
 * the block there (character-only), while `resolveCitations` kept it open.
 */
const body = [
  '````md',
  '```',
  '- 示例 → references/inside.md',
  '```',
  '````',
  '- 真钩子 → references/outside.md',
].join('\n')

describe('SYS-G6-FENCE: canonical length-aware fences', () => {
  it('keeps the block open across a shorter run (mask)', () => {
    const lines = body.split('\n')
    const scan = scanFences(lines)
    // lines 0..4 are the fenced sample (opening marker, content, shorter run, closing marker)
    expect(scan.inside).toEqual([false, true, true, true, false, false])
    // Marker lines only: the two shorter runs are markers too (content inside), the prose line is not.
    expect(scan.marker).toEqual([true, true, false, true, true, false])
    expect(fencedLineMask(lines)).toEqual([true, true, true, true, true, false])
  })

  it('keeps a hook-shaped line inside the longer block out (scanBodyHooks)', () => {
    const scan = scanBodyHooks(body)
    expect(scan.targets).toEqual(['references/outside.md'])
  })

  it('classifies citations inside the longer block as fence (resolveCitations)', () => {
    const report = resolveCitations({ content: body, file: 'SKILL.md', files: ['references/inside.md', 'references/outside.md'] })
    expect(report.refs.find(ref => ref.raw === 'references/inside.md')?.kind).toBe('fence')
    expect(report.refs.find(ref => ref.raw === 'references/outside.md')?.kind).toBe('citation')
  })

  it('closes on the same character at the same or greater length', () => {
    const lines = ['~~~', 'inside', '~~~~', 'after']
    expect(scanFences(lines).inside).toEqual([false, true, false, false])
    const tilde = ['````', 'inside', '~~~~', 'still inside', '````']
    // A different fence CHARACTER never closes a block (CommonMark).
    expect(scanFences(tilde).inside).toEqual([false, true, true, true, false])
  })
})
