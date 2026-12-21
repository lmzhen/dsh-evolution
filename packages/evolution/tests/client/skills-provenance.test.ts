import assert from 'node:assert/strict'
import test from 'node:test'
import type { VersionRow } from '../../src/shared/contract.ts'
import { versionSegments, versionSourceOf, versionSourceText } from '../../src/client/models/skills.ts'
import { makeT } from '../../src/client/i18n/index.ts'

function row(v: number, provenance?: VersionRow['provenance']): VersionRow {
  return {
    v, txId: 'tx-' + v, unit: 'tx-' + v, at: v * 1000, action: 'update', actionKind: 'update', path: 'skills/demo/SKILL.md',
    chars: 10 + v, undoable: true, ...(provenance === undefined ? {} : { provenance }),
  }
}

test('versionSegments: only contiguous same-group runs of >=2 render as a group; non-contiguous keys stay standalone', () => {
  const list: VersionRow[] = [
    row(6, { label: 'this-turn', groupKey: 'g1' }),
    row(5, { label: 'this-turn', groupKey: 'g1' }),
    row(4, { label: 'review-aux', groupKey: 'g2' }),
    row(3, { label: 'this-turn', groupKey: 'g1' }),
    row(2, { label: 'unknown' }),
  ]
  const segments = versionSegments(list)
  assert.deepEqual(segments.map((seg) => ({ key: seg.key, rows: seg.rows.map((r) => r.v), group: seg.provenance?.groupKey })), [
    { key: 'group:g1', rows: [6, 5], group: 'g1' },
    { key: 'v:4', rows: [4], group: undefined },
    { key: 'v:3', rows: [3], group: undefined },
    { key: 'v:2', rows: [2], group: undefined },
  ])
  assert.deepEqual(versionSegments([row(1, { label: 'this-turn', groupKey: 'solo' })]).map((seg) => seg.rows.length), [1], 'a singleton group is rendered standalone')
  assert.equal(segments[1]!.rows[0]!.provenance?.groupKey, 'g2')
})

test('version source labels are localized and omit tag when no provenance (support rows)', () => {
  const en = makeT('en')
  assert.equal(versionSourceText(en, 'this-turn'), 'This turn')
  assert.equal(versionSourceText(en, 'this-turn-review'), 'This turn (with review prompt)')
  assert.equal(versionSourceText(en, 'review-aux'), 'Background review')
  assert.equal(versionSourceText(en, 'approved'), 'Approved later')
  assert.equal(versionSourceText(en, 'unknown'), 'Source not recorded')
  assert.equal(versionSourceOf(en, row(1, { label: 'subagent' })), 'Subagent run')
  assert.equal(versionSourceOf(en, row(2)), undefined, 'support-like rows without provenance show no tag')
  const zh = makeT('zh')
  assert.equal(versionSourceText(zh, 'review-prompt'), '复核提示生效')
})
