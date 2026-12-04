import { createHash } from 'node:crypto'

export function pairKeyOf(a, b) {
  return [a, b].sort().join('\u0000')
}

/** One arm reader for both mappers: `arms` (plural) is canonical, `arm` legacy. */
function armsOf(p) {
  if (Array.isArray(p.arms)) return p.arms
  if (Array.isArray(p.arm)) return p.arm
  return []
}

export function toCandidateFact(p) {
  return {
    score: p.rank_score ?? p.score,
    arms: armsOf(p),
    reason: p.reason,
    source: p.rank_source ?? 'engine'
  }
}

export function toReportPair(p, runId = 'engine') {
  const pairKey = pairKeyOf(p.a, p.b)
  return {
    id: runId + ':' + createHash('sha256').update(pairKey).digest('hex').slice(0, 16),
    pairKey,
    a: p.a,
    b: p.b,
    queue: p.verdict_id === 1 ? 'pending' : 'skipped',
    candidate: toCandidateFact(p),
    gate: { level: p.level, verdict: p.verdict_id, heuristic: p.heuristic === true },
    decision: undefined,
    outcome: p.error ? 'failed' : (p.verdict_id === 1 ? 'pending' : 'kept'),
    target: undefined,
    archived: [],
    unitId: undefined,
    failure: p.error ? { stage: 'judge', code: 'JUDGE_ERROR', message: p.reason, retryable: true, retryFrom: 'agent2' } : undefined,
    usage: p.usage,
    timing: undefined,
    engineStage: 'judge',
    rankSource: p.rank_source,
    promptVersion: p.prompt_sha
  }
}

export function toEngineCandidate(p, fallback = '') {
  const level = p.level === 'L2(audit)' ? 'L2' : p.level
  return {
    a: p.a,
    b: p.b,
    score: p.rank_score ?? p.score,
    arms: armsOf(p),
    reason: fallback || p.reason,
    source: p.rank_source ?? 'engine',
    gate: {
      level,
      verdict: p.verdict_id,
      reason: p.reason,
      heuristic: p.heuristic === true,
      auditOverride: p.level === 'L2(audit)'
    }
  }
}

export function selectWithErrors(report) {
  const base = selectCandidates(report)
  const doc = report.reportDoc ?? report
  const rows = Array.isArray(doc.pairs_final) ? doc.pairs_final : []
  const errors = new Set()
  for (const row of rows) {
    if (row.error !== true) continue
    const a = typeof row.a === 'string' ? row.a : ''
    const b = typeof row.b === 'string' ? row.b : ''
    if (a !== '' && b !== '') errors.add(pairKeyOf(a, b))
  }
  const candidates = base.candidates
    .filter(candidate => !errors.has(pairKeyOf(candidate.a, candidate.b)))
    .filter(candidate => {
      const gate = candidate.gate
      return gate?.level === 'L2' || gate?.verdict === 1
    })
  const reportOnly = base.reportOnly.filter(row => {
    if (typeof row.a !== 'string' || typeof row.b !== 'string') return true
    return !errors.has(pairKeyOf(row.a, row.b))
  })
  const skipped = base.skipped.filter(item => !errors.has(item.pairKey))
  for (const row of rows) {
    if (row.error !== true) continue
    reportOnly.push(row)
  }
  return { ...base, candidates, skipped, reportOnly }
}

export function selectCandidates(report) {
  const doc = report.reportDoc ?? report
  const rows = Array.isArray(doc.pairs_final) ? doc.pairs_final : []
  const fallback = doc.stage5_judge && doc.stage5_judge.fallback ? String(doc.stage5_judge.fallback) : ''
  const candidates = []
  const skipped = []
  const reportOnly = []
  for (const row of rows) {
    if (fallback || row.action === 'UNJUDGED') {
      candidates.push(toEngineCandidate(row, fallback || row.reason))
      continue
    }
    if (row.verdict_id === 1 || row.verdict_id === 0) {
      candidates.push(toEngineCandidate(row))
      continue
    }
    if (row.verdict_id === -1 && row.level === 'L2') {
      skipped.push({ pairKey: pairKeyOf(row.a, row.b), a: row.a, b: row.b, reason: row.reason })
      continue
    }
    reportOnly.push(row)
  }
  const candidatePairs = doc.stage2_candidates && typeof doc.stage2_candidates.candidate_pairs === 'number' ? doc.stage2_candidates.candidate_pairs : rows.length
  return { candidates, skipped, reportOnly, reportFallback: fallback, candidatePairs }
}
