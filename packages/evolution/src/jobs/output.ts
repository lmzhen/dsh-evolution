import { EvolutionError } from '../shared/error.ts'
import type { JobName, ProposalDraft } from './types.ts'
import { assertSkillId } from '../shared/path-rules.ts'
import { validateSupportPath } from '../shared/references.ts'

function typeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** Validate the platform-style JSON Schema subset used by Job output schemas. */
export function validateSchema(schema: Record<string, unknown>, value: unknown, path = '$'): void {
  const expected = schema.type
  if (typeof expected === 'string' && typeOf(value) !== expected) {
    throw new EvolutionError('JOB_OUTPUT_INVALID', { field: path, reason: `expected-${expected}` })
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    throw new EvolutionError('JOB_OUTPUT_INVALID', { field: path, reason: 'enum' })
  }
  if ('const' in schema && value !== schema.const) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: path, reason: 'const' })
  if (expected === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: path, reason: 'object' })
    const record = value as Record<string, unknown>
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
    const required = Array.isArray(schema.required) ? schema.required as string[] : []
    for (const key of required) if (!(key in record)) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: `${path}.${key}`, reason: 'required' })
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) if (!(key in properties)) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: `${path}.${key}`, reason: 'unknown' })
    }
    for (const [key, child] of Object.entries(properties)) {
      if (key in record) validateSchema(child, record[key], `${path}.${key}`)
    }
  }
  if (expected === 'array') {
    if (!Array.isArray(value)) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: path, reason: 'array' })
    const itemSchema = schema.items as Record<string, unknown> | undefined
    if (itemSchema !== undefined) value.forEach((item, index) => validateSchema(itemSchema, item, `${path}[${index}]`))
  }
}

function nonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw new EvolutionError('JOB_OUTPUT_INVALID', { field, reason: 'non-empty-string' })
  return value
}

function inputObject(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
}

/** Validate schema + job-specific semantic bounds. Returns the validated output unchanged. */
export function validateJobOutput(kind: JobName, output: unknown, input: unknown, schema: Record<string, unknown>): unknown {
  validateSchema(schema, output)
  const record = output as Record<string, unknown>
  const request = inputObject(input)
  if (kind === 'review.deep') {
    for (const finding of record.findings as Array<Record<string, unknown>>) {
      nonEmpty(finding.message, 'findings.message')
      assertSkillId(String(finding.skillId), 'findings.skillId')
      if (Array.isArray(request.skillIds) && !request.skillIds.includes(finding.skillId)) {
        throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'findings.skillId', reason: 'out-of-scope' })
      }
    }
  } else if (kind === 'merge.author') {
    const target = assertSkillId(String(record.target), 'target')
    if (target !== request.target) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'target', reason: 'target-mismatch' })
    nonEmpty(record.content, 'content')
    const sources = record.sources as string[]
    const requested = Array.isArray(request.sources) ? request.sources as string[] : []
    if (sources.length !== requested.length || [...new Set(sources)].length !== sources.length || [...sources].sort().join('\0') !== [...requested].sort().join('\0')) {
      throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'sources', reason: 'source-set-mismatch' })
    }
    for (const source of sources) assertSkillId(source, 'sources')
    for (const file of (record.supportFiles as Array<Record<string, unknown>> | undefined) ?? []) {
      if (file.path === 'SKILL.md') throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'supportFiles.path', reason: 'skill-md' })
      if (typeof file.path !== 'string') throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'supportFiles.path', reason: 'string' })
      const invalid = validateSupportPath(file.path)
      if (invalid !== null) throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'supportFiles.path', reason: invalid })
      if (typeof file.content !== 'string') throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'supportFiles.content', reason: 'string' })
    }
  } else if (kind === 'curator.nominate') {
    for (const nomination of record.nominations as Array<Record<string, unknown>>) {
      assertSkillId(String(nomination.skillId), 'nominations.skillId')
      if (Array.isArray(request.skillIds) && !request.skillIds.includes(nomination.skillId)) {
        throw new EvolutionError('JOB_OUTPUT_INVALID', { field: 'nominations.skillId', reason: 'out-of-scope' })
      }
      nonEmpty(nomination.reason, 'nominations.reason')
    }
  }
  return output
}

/** Turn validated Job output into a Proposal candidate; Jobs never write Vault directly. */
export function toProposalDraft(kind: JobName, runId: string, output: unknown, input: unknown): ProposalDraft | null {
  if (kind !== 'merge.author') return null
  const record = output as Record<string, unknown>
  const request = inputObject(input)
  return {
    kind, runId, target: String(record.target),
    candidate: {
      target: String(record.target),
      content: String(record.content),
      sources: request.sources,
      supportFiles: record.supportFiles ?? [],
    },
  }
}
