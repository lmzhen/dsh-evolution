/**
 * Round-1 decision parser (04 §MG-08 / 17 §3.4.3).
 *
 * Accepts a whole JSON object, a fenced ```json block, or an object embedded in prose. Braces
 * inside JSON strings never affect extraction: the scanner is string-aware (escapes honoured),
 * and `JSON.parse` remains the only semantic validator. Everything else is `decision-invalid`.
 */
import type { MergeMode } from './identity.ts'

export interface MergeDecision {
  shouldMerge: boolean
  mode: MergeMode
  target: string
  sources: string[]
  rationale: string
  confidence?: number
  aSummary?: string
  bSummary?: string
}

export type DecisionParse =
  | { ok: true; decision: MergeDecision }
  | { ok: false; code: 'decision-invalid'; message: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Index of the `}` closing the `{` at `start`, ignoring braces inside JSON strings; -1 if unbalanced. */
function closingBrace(text: string, start: number): number {
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index += 1) {
    const ch = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

/** Parse the first JSON object in `body`, trying the whole body first and then a string-aware scan. */
function objectFrom(body: string): unknown {
  const trimmed = body.trim()
  try {
    const value: unknown = JSON.parse(trimmed)
    if (isRecord(value)) return value
  } catch {
    // fall through to embedded object scan
  }
  let from = body.indexOf('{')
  while (from >= 0) {
    const end = closingBrace(body, from)
    if (end < 0) return undefined
    try {
      const value: unknown = JSON.parse(body.slice(from, end + 1))
      if (isRecord(value)) return value
    } catch {
      // not valid JSON at this start; try the next '{'
    }
    from = body.indexOf('{', from + 1)
  }
  return undefined
}

/** Extract the decision object from free-form model text (whole JSON, fenced block, or embedded). */
export function extractDecisionJson(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text.trim())
    if (isRecord(value)) return value
  } catch {
    // not a bare JSON document
  }
  for (const match of text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    const value = objectFrom(match[1] ?? '')
    if (value !== undefined) return value
  }
  return objectFrom(text)
}

/**
 * Parse and normalize one merge decision for a pair.
 * @param text - raw model/operator text.
 * @param pair - the two skills being considered.
 * @returns normalized decision or `decision-invalid` with a stable reason.
 */
export function parseMergeDecision(text: string | undefined, pair: { readonly a: string; readonly b: string }): DecisionParse {
  if (text === undefined || text.trim() === '') return { ok: false, code: 'decision-invalid', message: 'empty decision text' }
  const value = extractDecisionJson(text)
  if (value === undefined) return { ok: false, code: 'decision-invalid', message: 'decision is not a JSON object' }
  const record = value as Record<string, unknown>
  const shouldMerge = record.shouldMerge === true || record.should_merge === true
  const mode = record.mode
  if (mode !== 'merge-into-existing' && mode !== 'create-umbrella' && mode !== 'keep') {
    return { ok: false, code: 'decision-invalid', message: 'mode must be merge-into-existing, create-umbrella or keep' }
  }
  const target = typeof record.target === 'string' ? record.target.trim() : ''
  const sources = Array.isArray(record.sources)
    ? record.sources.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : []
  const rationale = typeof record.rationale === 'string' ? record.rationale.trim() : ''
  const aSummary = typeof record.aSummary === 'string' ? record.aSummary.trim() : typeof record.a_summary === 'string' ? record.a_summary.trim() : ''
  const bSummary = typeof record.bSummary === 'string' ? record.bSummary.trim() : typeof record.b_summary === 'string' ? record.b_summary.trim() : ''
  const summaries = { ...(aSummary === '' ? {} : { aSummary }), ...(bSummary === '' ? {} : { bSummary }) }
  if (!shouldMerge || mode === 'keep') {
    return { ok: true, decision: { shouldMerge: false, mode: 'keep', target, sources, rationale, ...summaries } }
  }
  if (target === '') return { ok: false, code: 'decision-invalid', message: 'merge decision needs target' }
  if (sources.length === 0) return { ok: false, code: 'decision-invalid', message: 'merge decision needs sources' }
  if (!sources.includes(pair.a) || !sources.includes(pair.b)) return { ok: false, code: 'decision-invalid', message: 'sources must include both pair skills' }
  return {
    ok: true,
    decision: {
      shouldMerge: true,
      mode,
      target,
      sources,
      rationale,
      ...summaries,
      ...(typeof record.confidence === 'number' ? { confidence: record.confidence } : {}),
    },
  }
}
