import { EvolutionError } from '../shared/error.ts'
import { canonicalJson } from '../shared/codec.ts'
import { assertSkillId } from '../shared/path-rules.ts'
import type { JobName, JobSpec } from './types.ts'

export const JOB_LIMITS = { maxSources: 4, maxInputBytes: 262_144, timeoutMs: 120_000, maxConcurrent: 1 } as const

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
  if (ids.length > JOB_LIMITS.maxSources) throw new EvolutionError('BUDGET_EXCEEDED', { field, limit: JOB_LIMITS.maxSources, value: ids.length })
  return ids
}

function checkBytes(input: unknown): void {
  const size = new TextEncoder().encode(canonicalJson(input)).byteLength
  if (size > JOB_LIMITS.maxInputBytes) throw new EvolutionError('BUDGET_EXCEEDED', { field: 'input', bytes: size, limit: JOB_LIMITS.maxInputBytes })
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

export const JOB_SPECS: Readonly<Record<JobName, JobSpec>> = {
  'review.deep': {
    name: 'review.deep',
    description: 'Deep, explicitly started review of selected skills; deterministic review stays available without this Job.',
    prompt: 'Review the supplied skills from the current Evolution snapshot. Report only findings grounded in the supplied evidence; do not request or perform writes.',
    outputSchema: REVIEW_OUTPUT as unknown as Record<string, unknown>,
    ...JOB_LIMITS,
    validateInput(input: unknown): void {
      const value = object(input)
      noUnknown(value, ['skillIds'])
      checkBytes(value)
      skillList(value.skillIds, 'skillIds')
    },
  },
  'merge.author': {
    name: 'merge.author',
    description: 'Deep merge authoring for one target and up to four source skills; output is a proposal candidate only.',
    prompt: 'Draft a merged target SKILL.md that preserves all existing target-only content and includes the useful content of the source skills. Output must match the schema; the runtime will stage it as a Proposal.',
    outputSchema: MERGE_OUTPUT as unknown as Record<string, unknown>,
    ...JOB_LIMITS,
    validateInput(input: unknown): void {
      const value = object(input)
      noUnknown(value, ['target', 'sources', 'instruction'])
      checkBytes(value)
      if (typeof value.target !== 'string') throw new EvolutionError('INVALID_INPUT', { field: 'target', reason: 'required' })
      const target = assertSkillId(value.target, 'target')
      const sources = skillList(value.sources, 'sources')
      if (sources.length === 0) throw new EvolutionError('INVALID_INPUT', { field: 'sources', reason: 'required' })
      if (sources.includes(target)) throw new EvolutionError('INVALID_INPUT', { field: 'sources', reason: 'source-is-target' })
      if (value.instruction !== undefined && typeof value.instruction !== 'string') throw new EvolutionError('INVALID_INPUT', { field: 'instruction', reason: 'string' })
    },
  },
  'curator.nominate': {
    name: 'curator.nominate',
    description: 'Deep curation nomination for selected skills; deterministic curation planning stays available without this Job.',
    prompt: 'Nominate curation actions for the supplied skills using the current evidence. Output must match the schema; never modify skills directly.',
    outputSchema: CURATOR_OUTPUT as unknown as Record<string, unknown>,
    ...JOB_LIMITS,
    validateInput(input: unknown): void {
      const value = object(input)
      noUnknown(value, ['skillIds'])
      checkBytes(value)
      skillList(value.skillIds, 'skillIds')
    },
  },
}

export function getJobSpec(name: string): JobSpec {
  const spec = (JOB_SPECS as Record<string, JobSpec | undefined>)[name]
  if (spec === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: name, reason: 'unknown-job' })
  return spec
}
