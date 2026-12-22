import assert from 'node:assert/strict'
import test from 'node:test'
import { editRoundProvenance, storedEditRound } from '../../src/domain/edit-round.ts'
import { currentEditRound, runWithEditRound } from '../../src/domain/skills/edit-round.ts'
import { EditRoundTracker } from '../../src/domain/skills/edit-round-tracker.ts'

const userMessage = (id = 'm-user', source: Record<string, unknown> = { kind: 'user' }) => ({ id, role: 'user', content: [{ type: 'text', text: 'hi' }], source })
const reviewPrompt = (summary = 'auto-review:skill') => userMessage('m-prompt', { kind: 'evolution-review', form: 'notice', summary })
const notice = () => userMessage('m-notice', { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' })

test('editRound provenance: validate, derive labels and group keys', () => {
  assert.deepEqual(storedEditRound({ kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, prompt: true, userMessage: true }), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, prompt: true, userMessage: true })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, prompt: true, userMessage: true } }), { label: 'this-turn-review', group: 'turn:s1:3' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3 } }), { label: 'this-turn', group: 'turn:s1:3' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 4, notice: true } }), { label: 'review-notice', group: 'turn:s1:4' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'subagent', sessionId: 'c1', turn: 2 } }), { label: 'subagent', group: 'turn:c1:2' })

  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'run', source: 'review-aux' }, runId: 'run_aux_1' }), { label: 'review-aux', group: 'run:run_aux_1' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'run', source: 'merge' }, runId: 'run_merge_x' }), { label: 'merge', group: 'run:run_merge_x' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'run', source: 'curator' } }), { label: 'curator' }, 'run without runId: tag only, no group')

  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, appliedVia: 'approval' } }), { label: 'approved' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, appliedVia: 'restage' } }), { label: 'restaged' })
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, appliedVia: 'extract' } }), { label: 'extracted' })
  assert.deepEqual(editRoundProvenance({ action: 'update', proposal: true }), { label: 'approved' })
  assert.deepEqual(editRoundProvenance({ action: 'undo', manual: true }), { label: 'manual' })
  assert.deepEqual(editRoundProvenance({ action: 'external', manual: true }), { label: 'external' })
  assert.deepEqual(editRoundProvenance({ action: 'migration' }), { label: 'migration' })
  assert.deepEqual(editRoundProvenance({ action: 'patch' }), { label: 'unknown' })

  assert.equal(storedEditRound({ kind: 'turn', source: 'review-aux', sessionId: 's1', turn: 1 }), undefined, 'turn source must be agent-turn/subagent')
  assert.equal(storedEditRound({ kind: 'run', source: 'review-aux', sessionId: 's1', turn: 1 }), undefined, 'run has no turn identity')
  assert.deepEqual(editRoundProvenance({ action: 'update', editRound: { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: -1 } }), { label: 'unknown' }, 'invalid stored provenance is ignored')
})

test('EditRoundTracker: turn facts, PTC rootCallId, session isolation, cleanup', () => {
  const tracker = new EditRoundTracker()
  tracker.handleFeed({ id: 's1' }, { kind: 'turn-start', data: { turn: 2 } })
  tracker.handleFeed({ id: 's1' }, { kind: 'user-message', data: userMessage() })
  tracker.handleFeed({ id: 's1' }, { kind: 'tool-call', data: { turn: 2, step: 1, callId: 'call-0', name: 'run_code' } })
  assert.deepEqual(tracker.resolve('s1', undefined, 'call-0'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 2 })
  assert.deepEqual(tracker.resolve('s1', 'unknown-root', 'call-0'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 2 }, 'falls back to callId when rootCallId is not the logged root')
  // PTC nested call inherits the root call id; its own prefixed callId is not indexed.
  assert.deepEqual(tracker.resolve('s1', 'call-0', 'call-0:ptc:1'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 2 })
  tracker.handleFeed({ id: 's1' }, { kind: 'tool-result', data: { turn: 2, step: 1, message: { role: 'tool', toolCallId: 'call-0', content: [] } } })
  assert.equal(tracker.resolve('s1', 'call-0', 'call-0:ptc:1'), undefined, 'real toolCallId result clears the live call mapping before turn end')
  tracker.handleFeed({ id: 's1' }, { kind: 'tool-call', data: { turn: 2, step: 1, callId: 'call-0', name: 'run_code' } })
  // Same callId in another session must not resolve through s1.
  assert.equal(tracker.resolve('s2', undefined, 'call-0'), undefined)

  tracker.handleFeed({ id: 's1' }, { kind: 'turn-start', data: { turn: 3 } })
  tracker.handleFeed({ id: 's1' }, { kind: 'user-message', data: reviewPrompt() })
  tracker.handleFeed({ id: 's1' }, { kind: 'tool-call', data: { turn: 3, step: 1, callId: 'call-0', name: 'skill_manage' } })
  assert.deepEqual(tracker.resolve('s1', 'call-0', 'call-0'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, prompt: true })
  tracker.handleFeed({ id: 's1' }, { kind: 'user-message', data: userMessage('m-user-2') })
  assert.deepEqual(tracker.resolve('s1', 'call-0', 'call-0'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 3, prompt: true, userMessage: true })
  tracker.handleFeed({ id: 's1' }, { kind: 'turn-end', data: { turn: 3 } })
  assert.equal(tracker.resolve('s1', 'call-0', 'call-0'), undefined, 'turn end clears live call ids')

  tracker.handleFeed({ id: 's1' }, { kind: 'turn-start', data: { turn: 4 } })
  tracker.handleFeed({ id: 's1' }, { kind: 'user-message', data: notice() })
  tracker.handleFeed({ id: 's1' }, { kind: 'tool-call', data: { turn: 4, step: 1, callId: 'n-1', name: 'skill_manage' } })
  assert.deepEqual(tracker.resolve('s1', undefined, 'n-1'), { kind: 'turn', source: 'agent-turn', sessionId: 's1', turn: 4, notice: true })

  tracker.handleFeed({ id: 'sub-1', header: { origin: 'subagent' } }, { kind: 'turn-start', data: { turn: 1 } })
  tracker.handleFeed({ id: 'sub-1', header: { origin: 'subagent' } }, { kind: 'tool-call', data: { turn: 1, step: 1, callId: 'c', name: 'skill_manage' } })
  assert.deepEqual(tracker.resolve('sub-1', undefined, 'c'), { kind: 'turn', source: 'subagent', sessionId: 'sub-1', turn: 1 })
  assert.equal(tracker.resolve(undefined, 'call-0', undefined), undefined)
})

test('ambient edit-round ALS is narrow and async-safe', async () => {
  assert.equal(currentEditRound(), undefined)
  const seen = await runWithEditRound({ kind: 'run', source: 'review-aux', runId: 'run_aux' }, async () => {
    await Promise.resolve()
    return currentEditRound()
  })
  assert.deepEqual(seen, { kind: 'run', source: 'review-aux', runId: 'run_aux' })
  assert.equal(currentEditRound(), undefined, 'store restored after the run scope')
})
