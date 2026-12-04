#!/usr/bin/env node
/**
 * Verify the requirements registry.
 *
 * Default: schema/alias/evidence validation + report (exit 0 when valid, 1 when invalid).
 * --strict: release gate; any in-scope partial/gap/unverified/docDrift fails (exit 1).
 * --json: machine envelope for CI.
 *
 * Usage: node verify-requirements.mjs <evolution-root> [--strict] [--json]
 */
import { parseCli } from './lib-cli.mjs'
import { RequirementsLoadError, docsCurrent, evaluateRequirements, loadBaseline, loadRequirements, strictProblems, summarize, validateRequirements } from './lib-requirements.mjs'

const cli = parseCli({
  name: 'verify-requirements',
  usage: 'verify-requirements.mjs <evolution-root> [--strict] [--json]',
  // --report is accepted for the historical call shape and carries no branch (the default IS the
  // report); the flag stays declared so the accepted argv surface does not silently narrow.
  flags: { '--strict': 'boolean', '--json': 'boolean', '--report': 'boolean' },
  root: { required: true },
})
const root = cli.root
const strict = cli.flags.strict
const jsonOut = cli.flags.json

let model
try {
  model = loadRequirements(root)
} catch (error) {
  const message = error instanceof RequirementsLoadError ? error.message : String(error?.message ?? error)
  if (jsonOut) console.log(JSON.stringify({ schema: 1, status: 'cannot-decide', problems: [message], counts: null }, null, 2))
  else console.error('verify-requirements: CANNOT DECIDE — ' + message)
  process.exit(2)
}
if (model.items.length === 0) {
  const message = 'requirements registry carries zero items; an empty universe is not a pass'
  if (jsonOut) console.log(JSON.stringify({ schema: 1, status: 'cannot-decide', problems: [message], counts: null }, null, 2))
  else console.error('verify-requirements: CANNOT DECIDE — ' + message)
  process.exit(2)
}
const results = evaluateRequirements(model)
const baseline = loadBaseline(model)
const summary = summarize(results)
const problems = validateRequirements(model)
const docProblems = docsCurrent(model, results, baseline)
problems.push(...docProblems)
const closure = strict ? strictProblems(model, results) : []
for (const message of closure) if (!problems.includes(message)) problems.push(message)
const status = problems.length === 0 ? 'pass' : 'fail'
const envelope = {
  schema: 1,
  status,
  strict,
  counts: summary.counts,
  audit: summary.audit,
  problems,
  items: results.map(row => ({ id: row.item.id, status: row.status, docDrift: row.docDrift, scoring: row.item.scoring !== false })).sort((left, right) => left.id.localeCompare(right.id)),
}
if (jsonOut) console.log(JSON.stringify(envelope, null, 2))
else {
  console.log('verify-requirements: ' + status.toUpperCase() + ' — total=' + summary.counts.total + ' satisfied=' + summary.counts.satisfied + ' partial=' + summary.counts.partial + ' gap=' + summary.counts.gap + ' n/a=' + summary.counts['n/a'] + ' unverified=' + summary.counts.unverified + ' docDrift=' + summary.counts.docDrift + ' scored=' + summary.counts.scored)
  if (problems.length > 0) {
    for (const message of problems) console.error('  - ' + message)
  }
}
process.exit(problems.length === 0 ? 0 : 1)
