#!/usr/bin/env node
/**
 * G12 verify-review — independent review record shape (18 §3.1 / §10.3, 10 §6.12).
 *
 * The record is an independent reviewer's statement, not an automatically derived summary: the
 * existing review reports (e.g. Round 8's 35 report) are NOT accepted as a PASS here. A real
 * receipt is produced after the G5 final independent review; a lab fixture carries
 * `rehearsal: true`, is shape-validated and echoed as [REHEARSAL FIXTURE — not a release record].
 *
 * Receipt shape: { reviewer, authors[], independent:true, date, verdict:'pass', covers:[7 axes],
 *   items:[{ axis, criterion, verdict:'pass', evidence }], rehearsal?, note? }
 * Rules: reviewer is not an author (record + optional `--authors a,b`), independent===true,
 * verdict==='pass', date present, covers has all 7 axes (budget/structure/parity/platform-contract/
 * migration/real-machine/release), every axis has at least one item, every item has a non-empty
 * criterion, verdict==='pass' and a non-empty evidence ref.
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide (receipt missing/unknown) · 3 contract.
 * Usage: node packages/scripts/verify-review.mjs [--root <tree>] [--receipt <json>] [--authors a,b]
 *        [--dist <dir>] [--json] [--json-out <path>]
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { REVIEW_AXES, finish, isPlainObject, parseCli, readJsonFile, resolveDist } from './_lib/release-common.mjs'

const USAGE = 'Usage: node packages/scripts/verify-review.mjs [--root <tree>] [--receipt <json>] [--authors a,b] [--dist <dir>] [--json] [--json-out <path>]'
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

function isEvidenceRef(v) {
  if (typeof v === 'string') return v.trim() !== ''
  if (Array.isArray(v)) return v.length > 0 && v.every((x) => typeof x === 'string' && x.trim() !== '')
  return false
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log(USAGE)
    return 0
  }
  const root = resolve(values.root ?? process.cwd())
  const di = resolveDist(root, values.dist)
  const receiptPath = values.receipt
    ? resolve(values.receipt)
    : [di.dist ? join(di.dist, 'review-record.json') : null, join(root, 'dist', 'review-record.json'), join(root, 'evidence', 'review-record.json'), join(root, 'review-record.json')].filter(Boolean).find((p) => existsSync(p)) ?? join(root, 'dist', 'review-record.json')
  const violations = []
  const cannotDecide = []
  const add = (code, where, message) => violations.push({ code, where, message })
  const report = {
    schemaVersion: 1, gate: 'verify-review', root, receipt: receiptPath, found: false, rehearsal: false, isReleaseRecord: false,
    reviewer: null, authors: null, independent: null, verdict: null, date: null, covers: [], items: [], axesCovered: [], axesMissing: [],
    violations, cannotDecide, contract: null, exit: 0,
  }
  const lines = []
  const rr = readJsonFile(receiptPath)
  if (!rr.ok) {
    if (rr.missing) cannotDecide.push(`independent review receipt missing: ${receiptPath} (pass --receipt <json>; real receipt is produced after the G5 final independent review; the Round 8 report is not a receipt)`)
    else report.contract = `unreadable review receipt JSON ${receiptPath}: ${rr.error}`
  } else if (!isPlainObject(rr.value)) add('REVIEW_FIELDS', receiptPath, 'review receipt is not a JSON object')
  else {
    report.found = true
    const r = rr.value
    report.rehearsal = r.rehearsal === true
    report.isReleaseRecord = !report.rehearsal
    report.note = typeof r.note === 'string' ? r.note : null
    report.reviewer = r.reviewer ?? null
    report.authors = Array.isArray(r.authors) ? r.authors : null
    report.independent = r.independent ?? null
    report.verdict = r.verdict ?? null
    report.date = r.date ?? null
    if (typeof r.reviewer !== 'string' || r.reviewer.trim() === '') add('REVIEW_FIELDS', receiptPath, 'reviewer (non-empty string) missing')
    if (!Array.isArray(r.authors) || r.authors.length === 0 || r.authors.some((a) => typeof a !== 'string' || a.trim() === '')) add('REVIEW_FIELDS', receiptPath, 'authors[] (non-empty names) missing')
    if (typeof r.reviewer === 'string' && Array.isArray(r.authors) && r.authors.includes(r.reviewer)) add('REVIEW_NOT_INDEPENDENT', receiptPath, `reviewer ${r.reviewer} is listed as an author`)
    if (values.authors) {
      const external = String(values.authors).split(',').map((s) => s.trim()).filter(Boolean)
      if (typeof r.reviewer === 'string' && external.includes(r.reviewer)) add('REVIEW_NOT_INDEPENDENT', receiptPath, `reviewer ${r.reviewer} is an author (--authors)`)
      if (external.length > 0 && Array.isArray(r.authors) && r.authors.length === 0) add('REVIEW_FIELDS', receiptPath, 'report must name the authors it is independent from')
    }
    if (r.independent !== true) add('REVIEW_NOT_INDEPENDENT', receiptPath, `independent ${String(r.independent)} must be true`)
    if (r.verdict !== 'pass') add('REVIEW_NOT_PASS', receiptPath, `verdict ${String(r.verdict)} != pass`)
    if (typeof r.date !== 'string' || !DATE_RE.test(r.date) || Number.isNaN(Date.parse(r.date))) add('REVIEW_FIELDS', receiptPath, `date ${String(r.date)} missing or not an ISO date`)
    const covers = Array.isArray(r.covers) ? r.covers.filter((a) => typeof a === 'string') : []
    report.covers = covers
    const missingCovers = REVIEW_AXES.filter((a) => !covers.includes(a))
    if (missingCovers.length > 0) add('REVIEW_SCOPE', receiptPath, `covers misses axes: ${missingCovers.join(', ')}`)
    const items = Array.isArray(r.items) ? r.items : []
    if (items.length === 0) add('REVIEW_ITEMS', receiptPath, 'no per-criterion review items')
    const itemAxes = new Set()
    for (const [i, it] of items.entries()) {
      if (!isPlainObject(it)) { add('REVIEW_ITEMS', receiptPath, `item ${i} is not an object`); continue }
      if (!REVIEW_AXES.includes(it.axis)) add('REVIEW_ITEMS', receiptPath, `item ${i} axis ${String(it.axis)} not in ${REVIEW_AXES.join('|')}`)
      else itemAxes.add(it.axis)
      if (typeof it.criterion !== 'string' || it.criterion.trim() === '') add('REVIEW_ITEMS', receiptPath, `item ${i} (${String(it.axis)}) has no criterion`)
      if (it.verdict !== 'pass') add('REVIEW_ITEM_NOT_PASS', receiptPath, `item ${i} ${String(it.axis)} "${String(it.criterion ?? '?')}": verdict ${String(it.verdict)}`)
      if (!isEvidenceRef(it.evidence)) add('REVIEW_ITEMS', receiptPath, `item ${i} ${String(it.axis)} "${String(it.criterion ?? '?')}": no evidence ref`)
      report.items.push({ axis: it.axis ?? null, criterion: it.criterion ?? null, verdict: it.verdict ?? null, evidence: isEvidenceRef(it.evidence) ? (Array.isArray(it.evidence) ? `${it.evidence.length} ref(s)` : it.evidence) : null })
    }
    report.axesCovered = REVIEW_AXES.filter((a) => covers.includes(a) && itemAxes.has(a))
    report.axesMissing = REVIEW_AXES.filter((a) => !covers.includes(a) || !itemAxes.has(a))
    const missingItems = REVIEW_AXES.filter((a) => !itemAxes.has(a))
    if (missingItems.length > 0) add('REVIEW_SCOPE', receiptPath, `no review item for axes: ${missingItems.join(', ')}`)
  }
  report.exit = report.contract ? 3 : violations.length > 0 ? 1 : cannotDecide.length > 0 ? 2 : 0
  lines.push(`verify-review root=${root} receipt=${receiptPath}${report.rehearsal ? ' [REHEARSAL FIXTURE — not a release record]' : ''}`)
  if (report.found) lines.push(`  reviewer=${report.reviewer ?? '?'} independent=${report.independent ?? '?'} verdict=${report.verdict ?? '?'} date=${report.date ?? '?'} axes=${report.axesCovered.length}/7 items=${report.items.length}`)
  if (report.contract) lines.push(`  contract: ${report.contract}`)
  for (const c of cannotDecide) lines.push(`  cannot-decide: ${c}`)
  for (const v of violations) lines.push(`  - [${v.code}] ${v.where}: ${v.message}`)
  return finish(report, { jsonOut: values['json-out'], wantJson: flags.has('json'), lines })
}

try {
  process.exit(main())
} catch (err) {
  console.error(`verify-review: harness error: ${err?.stack ?? err}`)
  process.exit(3)
}
