/**
 * The three agent-task definitions: product rules, prompts and outcome contracts.
 *
 * Inputs, limits, field schemas and error codes are the published 0.79 task contract. The only
 * intentional delivery change is that an agent returns its result by calling the child-scoped
 * `evolution_job_submit` tool instead of relying on the removed platform structured-output
 * capture; final assistant text is a human summary and is never parsed.
 */
import { EvolutionError } from '../shared/error.ts'
import { canonicalJson } from '../shared/codec.ts'
import { assertSkillId } from '../shared/path-rules.ts'
import type { TaskDefinition, TaskKind } from './types.ts'
import { validateTaskOutcome } from './outcome.ts'

export const TASK_LIMITS = { maxSources: 4, maxInputBytes: 262_144, timeoutMs: 120_000, maxConcurrent: 1 } as const

function object(value: unknown, label = 'input'): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new EvolutionError('INVALID_INPUT', { field: label, reason: 'object' })
  return value as Record<string, unknown>
}

function noUnknown(value: Record<string, unknown>, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new EvolutionError('INVALID_INPUT', { field: key, reason: 'unknown' })
}

function skillList(value: unknown, field: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new EvolutionError('INVALID_INPUT', { field, reason: 'array' })
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') throw new EvolutionError('INVALID_INPUT', { field, reason: 'skill-id' })
    const id = assertSkillId(item, field)
    if (ids.includes(id)) throw new EvolutionError('INVALID_INPUT', { field, reason: 'duplicate' })
    ids.push(id)
  }
  if (ids.length > TASK_LIMITS.maxSources) throw new EvolutionError('BUDGET_EXCEEDED', { field, limit: TASK_LIMITS.maxSources, value: ids.length })
  return ids
}

function checkBytes(input: unknown): void {
  const size = new TextEncoder().encode(canonicalJson(input)).byteLength
  if (size > TASK_LIMITS.maxInputBytes) throw new EvolutionError('BUDGET_EXCEEDED', { field: 'input', bytes: size, limit: TASK_LIMITS.maxInputBytes })
}

const STRING = { type: 'string' } as const
const OBJECT = (properties: Record<string, unknown>, required: readonly string[]) => ({
  type: 'object', properties, required, additionalProperties: false,
}) as const

const REVIEW_OUTPUT = OBJECT({
  summary: STRING,
  findings: { type: 'array', items: OBJECT({ skillId: STRING, severity: { type: 'string', enum: ['info', 'warn', 'error'] }, message: STRING }, ['skillId', 'severity', 'message']) },
}, ['summary', 'findings'])

const MERGE_OUTPUT = OBJECT({
  target: STRING,
  content: STRING,
  sources: { type: 'array', items: STRING },
  supportFiles: {
    type: 'array',
    items: OBJECT({ path: STRING, content: STRING }, ['path', 'content']),
  },
}, ['target', 'content', 'sources'])

const CURATOR_OUTPUT = OBJECT({
  summary: STRING,
  nominations: {
    type: 'array',
    items: OBJECT({ skillId: STRING, reason: STRING, action: { type: 'string', enum: ['archive', 'merge', 'consolidate'] } }, ['skillId', 'reason', 'action']),
  },
}, ['summary', 'nominations'])

export const TASK_SUBMIT_TOOL = 'evolution_job_submit'

const SUBMIT_GUIDANCE = [
  '',
  '## Submitting the result',
  '',
  `When the task is complete, call the ${TASK_SUBMIT_TOOL} tool with the final result object required by its schema.`,
  'If the tool reports validation errors, fix the reported fields and call the tool again. Once a submission is accepted, do not call the submit tool again.',
  'After a successful submission, stop using tools and finish with a brief plain-text summary for the trace; do not print the result object as JSON in your final message.',
].join('\n')

const EVIDENCE_GUIDANCE = [
  '',
  '## Reading the supplied skills',
  '',
  'This task runs as a read-only job child. Use the platform `skill` tool with a skill name to read that skill\'s body and resource directory; use a direct file-read tool only for a support file whose path the `skill` tool gives you.',
  '`skill_manage` and `memory` write tools are blocked for job children by design, and shell/filesystem exploration of the workspace (for example `pwsh`) is not needed for the supplied evidence — do not use it for this task.',
].join('\n')

/** Compose the model prompt: task instruction + canonical input + outcome-tool guidance. */
function buildPrompt(instruction: string, input: unknown): string {
  return `${instruction}\n\nInput JSON:\n${canonicalJson(input)}${EVIDENCE_GUIDANCE}${SUBMIT_GUIDANCE}`
}

function definition(kind: TaskKind, input: Omit<TaskDefinition, 'kind' | 'maxSources' | 'maxInputBytes' | 'timeoutMs' | 'maxConcurrent' | 'validateOutput'>): TaskDefinition {
  return {
    kind,
    ...input,
    ...TASK_LIMITS,
    validateOutput: (output: unknown, rawInput: unknown) => validateTaskOutcome(kind, output, rawInput, input.outputSchema),
  }
}

const REVIEW_DEFINITION: TaskDefinition = definition('review.deep', {
  description: 'Deep, explicitly started review of selected skills; deterministic review stays available without this task.',
  prompt: 'Review the supplied skills from the current Evolution snapshot. Report only findings grounded in the supplied evidence; do not request or perform writes.',
  outputSchema: REVIEW_OUTPUT as unknown as Record<string, unknown>,
  validateInput(raw: unknown): void {
    const value = object(raw)
    noUnknown(value, ['skillIds'])
    checkBytes(value)
    skillList(value.skillIds, 'skillIds')
  },
  buildPrompt(input: unknown): string {
    return buildPrompt(REVIEW_DEFINITION.prompt, input)
  },
})

const MERGE_DEFINITION: TaskDefinition = definition('merge.author', {
  description: 'Deep merge authoring for one target and up to four source skills; the submitted result is a proposal candidate only.',
  prompt: 'Draft a merged target SKILL.md that preserves all existing target-only content and includes the useful content of the source skills. Submit the result with the evolution_job_submit tool; the runtime will stage it as a Proposal.',
  outputSchema: MERGE_OUTPUT as unknown as Record<string, unknown>,
  validateInput(raw: unknown): void {
    const value = object(raw)
    noUnknown(value, ['target', 'sources', 'instruction'])
    checkBytes(value)
    if (typeof value.target !== 'string') throw new EvolutionError('INVALID_INPUT', { field: 'target', reason: 'required' })
    const target = assertSkillId(value.target, 'target')
    const sources = skillList(value.sources, 'sources')
    if (sources.length === 0) throw new EvolutionError('INVALID_INPUT', { field: 'sources', reason: 'required' })
    if (sources.includes(target)) throw new EvolutionError('INVALID_INPUT', { field: 'sources', reason: 'source-is-target' })
    if (value.instruction !== undefined && typeof value.instruction !== 'string') throw new EvolutionError('INVALID_INPUT', { field: 'instruction', reason: 'string' })
  },
  buildPrompt(input: unknown): string {
    return buildPrompt(MERGE_DEFINITION.prompt, input)
  },
})

const CURATE_DEFINITION: TaskDefinition = definition('curator.nominate', {
  description: 'Deep curation nomination for selected skills; deterministic curation planning stays available without this task.',
  prompt: 'Nominate curation actions for the supplied skills using the current evidence. Submit the result with the evolution_job_submit tool; never modify skills directly.',
  outputSchema: CURATOR_OUTPUT as unknown as Record<string, unknown>,
  validateInput(raw: unknown): void {
    const value = object(raw)
    noUnknown(value, ['skillIds'])
    checkBytes(value)
    skillList(value.skillIds, 'skillIds')
  },
  buildPrompt(input: unknown): string {
    return buildPrompt(CURATE_DEFINITION.prompt, input)
  },
})

export const TASK_DEFINITIONS: Readonly<Record<TaskKind, TaskDefinition>> = {
  'review.deep': REVIEW_DEFINITION,
  'merge.author': MERGE_DEFINITION,
  'curator.nominate': CURATE_DEFINITION,
}

export function getTaskDefinition(name: string): TaskDefinition {
  const definition = (TASK_DEFINITIONS as Record<string, TaskDefinition | undefined>)[name]
  if (definition === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'unknown-job' })
  return definition
}

export function isTaskKind(name: string): name is TaskKind {
  return name in TASK_DEFINITIONS
}
