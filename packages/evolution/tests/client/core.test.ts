/**
 * Pure client helpers: bounded line diffs over the contract's text hunks and FileDiff previews,
 * local time/age formatting, value display, version action labels, and the first-landing rule
 * (pending outranks merge; unknown counts never decide, so a merge failure cannot swallow a known
 * pending count).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import type { FileDiff, TextDiffHunk } from '../../src/shared/contract.ts'
import {
  actionLabel, ageBucket, approvalAgeText, displayValue, fallbackUndoable, formatDate, formatDateTime,
  groupHunksByPath, lineDiff, previewFileBlock, splitLines, timeAgoText,
} from '../../src/client/format.ts'
import { mergeCountOf, pendingCountOf, resolveLanding } from '../../src/client/landing.ts'
import { makeT } from '../../src/client/i18n/index.ts'

const t = makeT('en')

test('format: splitLines drops the trailing-newline empty line and normalizes CRLF', () => {
  assert.deepEqual(splitLines(''), [])
  assert.deepEqual(splitLines('a\nb'), ['a', 'b'])
  assert.deepEqual(splitLines('a\r\nb\r\n'), ['a', 'b'])
  assert.deepEqual(splitLines('a\rb'), ['a', 'b'])
})

test('format: lineDiff trims common head/tail, lists deletions before additions and counts changes', () => {
  const block = lineDiff('head\na\nb\ntail', 'head\nA\nb\ntail')
  assert.deepEqual(block.rows, [{ side: 'del', text: 'a' }, { side: 'add', text: 'A' }])
  assert.equal(block.added, 1)
  assert.equal(block.removed, 1)
  assert.equal(block.omitted, 0)
  // Identical text has no rows (the view says "same as the previous version").
  assert.deepEqual(lineDiff('same\nlines', 'same\nlines').rows, [])
  // Added file (no previous text) is all additions; deleted file is all deletions.
  assert.deepEqual(lineDiff(undefined, 'x\ny').rows, [{ side: 'add', text: 'x' }, { side: 'add', text: 'y' }])
  assert.deepEqual(lineDiff('x', undefined).rows, [{ side: 'del', text: 'x' }])
})

test('format: lineDiff truncates long blocks and reports how many rows were dropped', () => {
  const before = Array.from({ length: 60 }, (_, i) => 'old ' + String(i)).join('\n')
  const after = Array.from({ length: 60 }, (_, i) => 'new ' + String(i)).join('\n')
  const block = lineDiff(before, after, 10)
  assert.equal(block.rows.length, 10)
  assert.equal(block.omitted, 110)
  assert.equal(block.added, 60)
  assert.equal(block.removed, 60)
})

test('format: groupHunksByPath keeps first-seen file order and every hunk of a file', () => {
  const hunks: TextDiffHunk[] = [
    { path: 'SKILL.md', oldText: 'a', newText: 'b' },
    { path: 'references/x.md', oldText: '', newText: 'new' },
    { path: 'SKILL.md', oldText: 'c', newText: 'd' },
  ]
  const groups = groupHunksByPath(hunks)
  assert.deepEqual(groups.map(group => group.path), ['SKILL.md', 'references/x.md'])
  assert.equal(groups[0]!.hunks.length, 2)
  assert.equal(groups[1]!.hunks.length, 1)
})

function file(partial: Partial<FileDiff>): FileDiff {
  return { path: 'SKILL.md', kind: 'modified', ...partial }
}

test('format: previewFileBlock renders multi-file previews, binary summaries and added/deleted files', () => {
  const modified = previewFileBlock(file({ beforeText: 'a\nb', afterText: 'a\nc' }))
  assert.deepEqual(modified.block.rows, [{ side: 'del', text: 'b' }, { side: 'add', text: 'c' }])
  assert.equal(modified.binary, false)
  const added = previewFileBlock(file({ path: 'references/new.md', kind: 'added', beforeText: undefined, afterText: 'new file' }))
  assert.deepEqual(added.block.rows, [{ side: 'add', text: 'new file' }])
  const deleted = previewFileBlock(file({ path: 'references/old.md', kind: 'deleted', beforeText: 'gone', afterText: undefined }))
  assert.deepEqual(deleted.block.rows, [{ side: 'del', text: 'gone' }])
  const binary = previewFileBlock(file({ path: 'assets/logo.png', binary: true, summary: 'image 2.1 KB' }))
  assert.equal(binary.binary, true)
  assert.equal(binary.summary, 'image 2.1 KB')
  assert.deepEqual(binary.block.rows, [])
  const renamed = previewFileBlock(file({ kind: 'renamed', path: 'b.md', beforeText: 'same', afterText: 'same' }))
  assert.equal(renamed.block.rows.length, 0)
})

test('format: local date/time and relative ages bucket the way the approval card renders them', () => {
  const ms = new Date(2026, 11, 16, 9, 5).getTime()
  assert.equal(formatDateTime(ms), '2026-12-16 09:05')
  assert.equal(formatDate(ms), '2026-12-16')
  assert.equal(formatDateTime(undefined), '')
  assert.equal(formatDate(Number.NaN), '')
  const now = 1_700_000_000_000
  assert.deepEqual(ageBucket(now - 10_000, now), { unit: 'now', n: 0 })
  assert.deepEqual(ageBucket(now - 5 * 60_000, now), { unit: 'minutes', n: 5 })
  assert.deepEqual(ageBucket(now - 3 * 3_600_000, now), { unit: 'hours', n: 3 })
  assert.deepEqual(ageBucket(now - 2 * 86_400_000, now), { unit: 'days', n: 2 })
  assert.deepEqual(ageBucket(now - 40 * 86_400_000, now), { unit: 'months', n: 1 })
  assert.deepEqual(ageBucket(now - 400 * 86_400_000, now), { unit: 'years', n: 1 })
  assert.equal(approvalAgeText(t, now - 3 * 86_400_000, now), '3 d ago')
  assert.equal(approvalAgeText(makeT('zh'), now - 86_400_000, now), '1 天前')
  assert.equal(approvalAgeText(t, now - 5_000, now), 'Just now')
  assert.equal(timeAgoText(t, now - 86_400_000, now), '1 day ago')
  assert.equal(timeAgoText(t, now - 3 * 86_400_000, now), '3 days ago')
  // An unknown timestamp does not invent an age.
  assert.equal(ageBucket(undefined, now).unit, 'now')
})

test('format: displayValue and action labels are safe for absent/container values and unknown kinds', () => {
  assert.equal(displayValue(undefined), '—')
  assert.equal(displayValue(null), '—')
  assert.equal(displayValue(''), '—')
  assert.equal(displayValue(42), '42')
  assert.equal(displayValue(false), 'false')
  assert.equal(displayValue({ a: 1 }), '{"a":1}')
  assert.equal(actionLabel(t, 'patch'), 'Targeted edit')
  assert.equal(actionLabel(t, 'undo'), 'Revert')
  assert.equal(actionLabel(t, 'something-new'), 'Other write')
  assert.equal(fallbackUndoable('patch'), true)
  assert.equal(fallbackUndoable('baseline'), false)
  assert.equal(fallbackUndoable('support-write'), false)
})

test('landing: pending outranks merge; unknown counts never decide; merge failure cannot hide pending', () => {
  assert.equal(resolveLanding({ pending: 2, merge: 5 }), 'approval')
  assert.equal(resolveLanding({ pending: 1, merge: undefined }), 'approval')
  assert.equal(resolveLanding({ pending: undefined, merge: 3 }), 'merge')
  assert.equal(resolveLanding({ pending: 0, merge: 3 }), 'merge')
  assert.equal(resolveLanding({ pending: 0, merge: 0 }), 'overview')
  assert.equal(resolveLanding({ pending: undefined, merge: 0 }), undefined)
  assert.equal(resolveLanding({ pending: 0, merge: undefined }), undefined)
  assert.equal(resolveLanding({}), undefined)
  // Count helpers: a missing list/counts object is unknown, never zero.
  assert.equal(pendingCountOf([{ expired: false }, { expired: true }]), 2)
  assert.equal(pendingCountOf(undefined), undefined)
  assert.equal(mergeCountOf({ pending: 4, verify: 0 }), 4)
  assert.equal(mergeCountOf({}), undefined)
  assert.equal(mergeCountOf(undefined), undefined)
})
