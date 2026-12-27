import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TASK_DEFINITIONS, TASK_LIMITS, TASK_SUBMIT_TOOL, getTaskDefinition, isTaskKind,
  validateTaskOutcome, toMergeProposalDraft, TASK_OUTPUT_INVALID, describeOutcomeError,
} from '../../src/agency/index.ts'
import { EvolutionError } from '../../src/shared/error.ts'

test('task definitions keep the 0.79 limits, kinds and schemas', () => {
  assert.deepEqual(Object.keys(TASK_DEFINITIONS).sort(), ['curator.nominate', 'merge.author', 'review.deep'])
  assert.equal(isTaskKind('review.deep'), true)
  assert.equal(isTaskKind('unknown'), false)
  assert.throws(() => getTaskDefinition('unknown'), (error: { code?: string; params?: { reason?: string } }) => error.code === 'JOB_UNAVAILABLE' && error.params?.reason === 'unknown-job')
  assert.deepEqual(TASK_LIMITS, { maxSources: 4, maxInputBytes: 262_144, timeoutMs: 120_000, maxConcurrent: 1 })
  for (const definition of Object.values(TASK_DEFINITIONS)) {
    assert.equal(definition.timeoutMs, TASK_LIMITS.timeoutMs)
    assert.equal(definition.maxConcurrent, TASK_LIMITS.maxConcurrent)
    assert.equal(definition.maxSources, TASK_LIMITS.maxSources)
    assert.equal(definition.maxInputBytes, TASK_LIMITS.maxInputBytes)
  }
  const review = TASK_DEFINITIONS['review.deep'].outputSchema as { properties?: Record<string, unknown>; required?: string[] }
  assert.deepEqual(review.required, ['summary', 'findings'])
  assert.deepEqual(Object.keys(review.properties ?? {}).sort(), ['findings', 'summary'])
  const merge = TASK_DEFINITIONS['merge.author'].outputSchema as { required?: string[] }
  assert.deepEqual(merge.required, ['target', 'content', 'sources'])
  const curator = TASK_DEFINITIONS['curator.nominate'].outputSchema as { required?: string[] }
  assert.deepEqual(curator.required, ['summary', 'nominations'])
})

test('task input validation keeps the 0.79 bounds and errors', () => {
  const review = TASK_DEFINITIONS['review.deep']
  assert.doesNotThrow(() => review.validateInput({ skillIds: ['alpha', 'beta'] }))
  assert.throws(() => review.validateInput({ extra: true }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  assert.throws(() => review.validateInput({ skillIds: ['alpha', 'alpha'] }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'duplicate')
  assert.throws(() => review.validateInput({ skillIds: ['a', 'b', 'c', 'd', 'e'] }), (error: { code?: string }) => error.code === 'BUDGET_EXCEEDED')
  const merge = TASK_DEFINITIONS['merge.author']
  assert.doesNotThrow(() => merge.validateInput({ target: 'target', sources: ['a', 'b'] }))
  assert.throws(() => merge.validateInput({ target: 'target', sources: [] }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  assert.throws(() => merge.validateInput({ target: 'target', sources: ['target'] }), (error: { code?: string; params?: { reason?: string } }) => error.code === 'INVALID_INPUT' && error.params?.reason === 'source-is-target')
  assert.throws(() => merge.validateInput({ target: 'target', sources: ['a'], instruction: 1 }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
  const curator = TASK_DEFINITIONS['curator.nominate']
  assert.doesNotThrow(() => curator.validateInput({ skillIds: ['alpha'] }))
  assert.throws(() => curator.validateInput({ skillIds: 'alpha' }), (error: { code?: string }) => error.code === 'INVALID_INPUT')
})

test('outcome validation keeps the 0.79 semantic bounds (scope, sources, support paths, non-empty)', () => {
  const schema = TASK_DEFINITIONS['review.deep'].outputSchema
  assert.deepEqual(validateTaskOutcome('review.deep', { summary: 's', findings: [] }, { skillIds: ['alpha'] }, schema), { summary: 's', findings: [] })
  assert.throws(() => validateTaskOutcome('review.deep', { summary: 's', findings: [{ skillId: 'beta', severity: 'warn', message: 'x' }] }, { skillIds: ['alpha'] }, schema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'out-of-scope')
  assert.throws(() => validateTaskOutcome('review.deep', { summary: 's', findings: [{ skillId: 'alpha', severity: 'warn', message: ' ' }] }, { skillIds: ['alpha'] }, schema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'non-empty-string')

  const mergeSchema = TASK_DEFINITIONS['merge.author'].outputSchema
  const mergeInput = { target: 'target', sources: ['a', 'b'] }
  const good = { target: 'target', content: '# x', sources: ['b', 'a'], supportFiles: [{ path: 'references/x.md', content: 'x' }] }
  assert.doesNotThrow(() => validateTaskOutcome('merge.author', good, mergeInput, mergeSchema))
  assert.throws(() => validateTaskOutcome('merge.author', { ...good, target: 'other' }, mergeInput, mergeSchema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'target-mismatch')
  assert.throws(() => validateTaskOutcome('merge.author', { ...good, sources: ['a'] }, mergeInput, mergeSchema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'source-set-mismatch')
  assert.throws(() => validateTaskOutcome('merge.author', { ...good, supportFiles: [{ path: 'SKILL.md', content: 'x' }] }, mergeInput, mergeSchema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'skill-md')
  assert.throws(() => validateTaskOutcome('merge.author', { ...good, supportFiles: [{ path: '../escape.md', content: 'x' }] }, mergeInput, mergeSchema), (error: { code?: string }) => error.code === TASK_OUTPUT_INVALID)

  const curatorSchema = TASK_DEFINITIONS['curator.nominate'].outputSchema
  assert.throws(() => validateTaskOutcome('curator.nominate', { summary: 's', nominations: [{ skillId: 'beta', reason: 'x', action: 'archive' }] }, { skillIds: ['alpha'] }, curatorSchema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'out-of-scope')
  assert.throws(() => validateTaskOutcome('curator.nominate', { summary: 's', nominations: [{ skillId: 'alpha', reason: '', action: 'archive' }] }, { skillIds: ['alpha'] }, curatorSchema), (error: { code?: string; params?: { reason?: string } }) => error.code === TASK_OUTPUT_INVALID && error.params?.reason === 'non-empty-string')

  const draft = toMergeProposalDraft('merge.author', 'run_1', good, mergeInput)
  assert.equal(draft?.kind, 'merge.author')
  assert.deepEqual((draft?.candidate as { sources?: unknown }).sources, ['a', 'b'])
  assert.equal(toMergeProposalDraft('review.deep', 'run_1', {}, {}), null)
})

test('prompts keep the original task semantics and hand result delivery to the submit tool', () => {
  const review = TASK_DEFINITIONS['review.deep'].buildPrompt({ skillIds: ['alpha'] })
  assert.match(review, /Review the supplied skills from the current Evolution snapshot/)
  assert.match(review, /do not request or perform writes/)
  assert.match(review, /Input JSON:\s*\{"skillIds":\["alpha"\]\}/)
  assert.match(review, new RegExp(`call the ${TASK_SUBMIT_TOOL} tool with the final result`))
  assert.match(review, /Once a submission is accepted, do not call the submit tool again/)
  const mergePrompt = TASK_DEFINITIONS['merge.author'].buildPrompt({ target: 'target', sources: ['a', 'b'], instruction: 'INSTRUCTION' })
  assert.match(mergePrompt, /Draft a merged target SKILL\.md/)
  assert.match(mergePrompt, /INSTRUCTION/)
  assert.equal(mergePrompt.includes('Do not call a model tool'), false)
  const curator = TASK_DEFINITIONS['curator.nominate'].buildPrompt({ skillIds: ['alpha'] })
  assert.match(curator, /never modify skills directly/)
  assert.match(curator, new RegExp(TASK_SUBMIT_TOOL))
})

test('task outcome error helper produces a model-correctable message with the stable wire code', () => {
  const error = new EvolutionError(TASK_OUTPUT_INVALID, { field: 'findings.skillId', reason: 'out-of-scope' })
  const described = describeOutcomeError(error)
  assert.match(described, /JOB_OUTPUT_INVALID/)
  assert.match(described, /findings\.skillId/)
  assert.match(described, /out-of-scope/)
  assert.match(described, /call evolution_job_submit again/)
})
