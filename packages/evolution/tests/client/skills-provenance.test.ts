import assert from 'node:assert/strict'
import test from 'node:test'
import type { VersionRow } from '../../src/shared/contract.ts'
import { versionSegments, versionSourceKey, versionSourceOf, versionSourceText } from '../../src/client/models/skills.ts'
import { makeT, hasMessage, LOCALES } from '../../src/client/i18n/index.ts'
import type { VersionSourceLabel } from '../../src/shared/contract.ts'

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
    { key: 'group:6', rows: [6, 5], group: 'g1' },
    { key: 'v:4', rows: [4], group: undefined },
    { key: 'v:3', rows: [3], group: undefined },
    { key: 'v:2', rows: [2], group: undefined },
  ])
  assert.deepEqual(versionSegments([row(1, { label: 'this-turn', groupKey: 'solo' })]).map((seg) => seg.rows.length), [1], 'a singleton group is rendered standalone')
  assert.equal(segments[1]!.rows[0]!.provenance?.groupKey, 'g2')
})

test('versionSegments: split runs of one group get unique segment keys; mixed labels do not share a header', () => {
  const split = versionSegments([
    row(10, { label: 'this-turn', groupKey: 'g1' }),
    row(9, { label: 'this-turn', groupKey: 'g1' }),
    row(8, { label: 'manual' }),
    row(7, { label: 'this-turn', groupKey: 'g1' }),
    row(6, { label: 'this-turn', groupKey: 'g1' }),
  ])
  assert.deepEqual(split.map((seg) => ({ key: seg.key, rows: seg.rows.map((r) => r.v) })), [
    { key: 'group:10', rows: [10, 9] },
    { key: 'v:8', rows: [8] },
    { key: 'group:7', rows: [7, 6] },
  ])
  assert.equal(new Set(split.map((seg) => seg.key)).size, split.length, 'segment keys are unique even for split runs')

  const mixed = versionSegments([
    row(4, { label: 'this-turn-notice', groupKey: 'g1' }),
    row(3, { label: 'this-turn', groupKey: 'g1' }),
  ])
  assert.deepEqual(mixed.map((seg) => ({ rows: seg.rows.map((r) => r.v), grouped: seg.rows.length >= 2 })), [
    { rows: [4], grouped: false },
    { rows: [3], grouped: false },
  ], 'different causes in the same turn keep their own accurate row tags instead of a misleading group header')
})

test('version source labels are localized and omit tag when no provenance (support rows)', () => {
  const en = makeT('en')
  assert.equal(versionSourceText(en, 'this-turn'), 'This turn')
  assert.equal(versionSourceText(en, 'this-turn-review'), 'This turn (with review prompt)')
  assert.equal(versionSourceText(en, 'review-aux'), 'Background review')
  assert.equal(versionSourceText(en, 'approved'), 'Applied after approval')
  assert.equal(versionSourceText(en, 'unknown'), 'Source not recorded')
  assert.equal(versionSourceOf(en, row(1, { label: 'subagent' })), 'Subagent run')
  assert.equal(versionSourceOf(en, row(2)), undefined, 'support-like rows without provenance show no tag')
  const zh = makeT('zh')
  assert.equal(versionSourceText(zh, 'review-prompt'), '复核提示生效')
  const labels: VersionSourceLabel[] = ['this-turn', 'this-turn-review', 'this-turn-notice', 'review-prompt', 'review-notice', 'review-prompt-notice', 'subagent', 'review-aux', 'curator', 'merge', 'manual', 'external', 'migration', 'approved', 'restaged', 'extracted', 'unknown']
  for (const label of labels) {
    const key = versionSourceKey(label)
    assert.ok(key !== undefined && hasMessage(key), `${label} has a catalog row`)
    for (const lang of LOCALES) {
      const text = versionSourceText(makeT(lang), label)
      assert.equal(text, makeT(lang)(key!))
      assert.ok(text.trim().length > 0, `${label}/${lang}`)
    }
  }
  assert.equal(versionSourceText(en, 'bogus-label' as VersionSourceLabel), 'Source not recorded', 'unknown future label falls back safely')
})
