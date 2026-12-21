#!/usr/bin/env node
/**
 * G10 verify-tag-evidence — the release tag binds to the commit that was actually measured
 * (18 §3.1 / §10, 10 §6.12, DCR-BUILD-06).
 *
 * Inputs: `--repo <dir>` (default `--root`), `--tag <tag>` (default `v0.73.0`), `--receipt <json>`
 * (default: <dist>/review-receipt.json, <root>/dist/, <root>/evidence/, <root>/), `--readings
 * <json>` (default: same lookup for host-readings.json), `--dist <dir>` for default discovery.
 *
 * Checks (tag exists + receipt/readings exist are required before any verdict; missing => exit 2):
 *   - peel the tag to a commit (annotated or lightweight; tag object recorded);
 *   - `readings.commit` is the measured commit (40-hex, present in the repo);
 *   - `receipt.tree` == `git rev-parse <measured>^{tree}`; optional receipt.commit/measuredCommit
 *     and readings.tree/measuredCommit must agree;
 *   - the measured commit is an ancestor of the tag commit and the tag commit is NOT the measured
 *     commit itself (the tag commit carries the evidence commit after measurement);
 *   - `git diff --name-only <measured>..<tag>` touches ONLY evidence files: basenames
 *     review-receipt.json / host-readings.json / release-evidence-rehearsal.json at repo root or
 *     under dist/, evidence/, .release-evidence/, release-evidence/; any family/source/other diff
 *     => FAIL; receipt.tag / readings.tag (when present) must equal `--tag`.
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide (tag/receipt/readings missing or non-git tree) · 3 contract.
 * Usage: node packages/scripts/verify-tag-evidence.mjs [--root <tree>] [--repo <dir>] [--tag v0.73.0]
 *        [--receipt <json>] [--readings <json>] [--dist <dir>] [--json] [--json-out <path>]
 */
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  EVIDENCE_ONLY_FILES, RELEASE_VERSION, finish, git, isHex40, isPlainObject, parseCli, readJsonFile, resolveDist,
} from './_lib/release-common.mjs'

const USAGE = 'Usage: node packages/scripts/verify-tag-evidence.mjs [--root <tree>] [--repo <dir>] [--tag v0.73.0] [--receipt <json>] [--readings <json>] [--dist <dir>] [--json] [--json-out <path>]'
const EVIDENCE_PATH_RE = /^(?:(?:dist|evidence|\.release-evidence|release-evidence)\/)?([^/]+)$/

/** Only the 3 evidence files, at a repo-root or evidence/dist/-style location; never under source. */
function isEvidenceOnlyPath(p) {
  const m = EVIDENCE_PATH_RE.exec(String(p))
  return Boolean(m && EVIDENCE_ONLY_FILES.includes(m[1]))
}

function locate(explicit, dist, root, name) {
  if (explicit) return resolve(explicit)
  const candidates = [
    dist ? join(dist, name) : null, join(root, 'dist', name), join(root, 'evidence', name), join(root, name),
  ].filter(Boolean)
  return candidates.find((p) => existsSync(p)) ?? candidates[0]
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log(USAGE)
    return 0
  }
  const root = resolve(values.root ?? process.cwd())
  const repo = resolve(values.repo ?? root)
  const tag = values.tag ?? 'v' + RELEASE_VERSION
  const violations = []
  const cannotDecide = []
  const add = (code, where, message) => violations.push({ code, where, message })
  const di = resolveDist(root, values.dist)
  const dist = di.dist
  const receiptPath = locate(values.receipt, dist, root, 'review-receipt.json')
  const readingsPath = locate(values.readings, dist, root, 'host-readings.json')
  const report = {
    schemaVersion: 1, gate: 'verify-tag-evidence', root, repo, tag, releaseVersion: RELEASE_VERSION,
    tagType: null, tagObject: null, tagCommit: null, measuredCommit: null, measuredTree: null,
    receipt: { path: receiptPath, found: false, tree: null, tag: null, commit: null },
    readings: { path: readingsPath, found: false, commit: null, tree: null, tag: null },
    diff: { changed: [], offending: [] },
    violations, cannotDecide, contract: null, exit: 0,
  }
  const lines = []

  // 1) a git repo is required; a non-git tree or missing tag/receipt is PENDING (never PASS).
  const gitDir = git(repo, ['rev-parse', '--git-dir'])
  if (!gitDir.ok) cannotDecide.push(`not a git repository: ${repo}${gitDir.err ? ` (${gitDir.err.split(/\r?\n/)[0]})` : ''}`)
  let tagCommit = null
  let tagObject = null
  let tagType = null
  if (gitDir.ok) {
    const peeled = git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`])
    if (!peeled.ok || !isHex40(peeled.out)) cannotDecide.push(`tag ${tag} does not exist in ${repo} (expected after the measurement/evidence commit is tagged; pre-release PENDING)`)
    else tagCommit = peeled.out
    if (tagCommit) {
      tagObject = git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]).out || null
      tagType = tagObject ? git(repo, ['cat-file', '-t', tagObject]).out || null : null
    }
  }

  // 2) receipt + readings must exist; missing => PENDING (cannot decide), unreadable => contract.
  const rr = readJsonFile(receiptPath)
  if (!rr.ok) {
    if (rr.missing) cannotDecide.push(`review receipt missing: ${receiptPath} (pass --receipt <json>; pre-release: no measured-commit receipt yet)`)
    else report.contract = `unreadable receipt JSON ${receiptPath}: ${rr.error}`
  } else report.receipt.found = true
  const rd = readJsonFile(readingsPath)
  if (!rd.ok) {
    if (rd.missing) cannotDecide.push(`host readings missing: ${readingsPath} (pass --readings <json>; pre-release: no host readings yet)`)
    else report.contract = report.contract ?? `unreadable readings JSON ${readingsPath}: ${rd.error}`
  } else report.readings.found = true

  if (!report.contract && report.receipt.found && report.readings.found) {
    const receipt = rr.value
    const readings = rd.value
    if (!isPlainObject(receipt)) add('TAG_RECEIPT_MALFORMED', 'receipt', 'receipt is not a JSON object')
    if (!isPlainObject(readings)) add('TAG_READINGS_MALFORMED', 'readings', 'readings is not a JSON object')
    const r = isPlainObject(receipt) ? receipt : {}
    const d = isPlainObject(readings) ? readings : {}
    report.receipt.tree = r.tree ?? null
    report.receipt.tag = r.tag ?? null
    report.receipt.commit = r.commit ?? r.measuredCommit ?? null
    report.readings.commit = d.commit ?? d.measuredCommit ?? null
    report.readings.tree = d.tree ?? null
    report.readings.tag = d.tag ?? null

    // measured commit = readings.commit; receipt.tree must be its tree.
    if (!isHex40(d.commit)) add('TAG_READINGS_MALFORMED', 'readings', `readings.commit ${String(d.commit)} is not a full 40-hex commit`)
    else if (gitDir.ok) {
      const measured = d.commit
      report.measuredCommit = measured
      const exists = git(repo, ['cat-file', '-e', `${measured}^{commit}`])
      if (!exists.ok) add('TAG_MEASURED_UNKNOWN', 'readings', `measured commit ${measured} does not exist in ${repo}`)
      else {
        const tree = git(repo, ['rev-parse', `${measured}^{tree}`]).out
        report.measuredTree = tree
        if (typeof r.tree !== 'string' || !isHex40(r.tree)) add('TAG_RECEIPT_MALFORMED', 'receipt', `receipt.tree ${String(r.tree)} is not a full 40-hex tree`)
        else if (r.tree !== tree) add('TAG_RECEIPT_TREE_MISMATCH', 'receipt', `receipt.tree ${r.tree} != measured commit tree ${tree} (${measured})`)
        for (const [label, val] of [['receipt.commit', r.commit], ['receipt.measuredCommit', r.measuredCommit]]) {
          if (val !== undefined && val !== measured) add('TAG_RECEIPT_MISMATCH', label, `${val} != measured commit ${measured} (from readings.commit)`)
        }
        if (d.measuredCommit !== undefined && d.measuredCommit !== measured) add('TAG_READINGS_MALFORMED', 'readings', `readings.measuredCommit ${String(d.measuredCommit)} != readings.commit ${measured}`)
        if (d.tree !== undefined && r.tree !== undefined && d.tree !== r.tree) add('TAG_READINGS_MISMATCH', 'readings', `readings.tree ${String(d.tree)} != receipt.tree ${String(r.tree)}`)
        if (tagCommit && r.tag !== undefined && r.tag !== tag) add('TAG_MISMATCH', 'receipt', `receipt.tag ${String(r.tag)} != --tag ${tag}`)
        if (tagCommit && d.tag !== undefined && d.tag !== tag) add('TAG_MISMATCH', 'readings', `readings.tag ${String(d.tag)} != --tag ${tag}`)
        if (tagCommit) {
          if (tagCommit === measured) add('TAG_POINTS_AT_MEASURED', tag, `tag ${tag} points at the measured commit ${measured}; the tag commit must carry the evidence-only change after measurement`)
          const anc = git(repo, ['merge-base', '--is-ancestor', measured, tagCommit])
          if (anc.status !== 0) add('TAG_MEASURED_NOT_ANCESTOR', tag, `measured commit ${measured} is not an ancestor of tag ${tag} commit ${tagCommit}`)
          else {
            const diff = git(repo, ['diff', '--name-only', measured, tagCommit])
            if (!diff.ok) add('TAG_DIFF', tag, `cannot diff measured..tag: ${diff.err.split(/\r?\n/)[0]}`)
            else {
              const changed = diff.out ? diff.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : []
              report.diff.changed = changed
              report.diff.offending = changed.filter((p) => !isEvidenceOnlyPath(p))
              if (report.diff.offending.length > 0) add('TAG_DIFF_NOT_EVIDENCE_ONLY', tag, `diff ${measured.slice(0, 9)}..${tagCommit.slice(0, 9)} touches non-evidence/family paths: ${report.diff.offending.join(', ')}`)
            }
          }
        }
      }
    }
  }
  report.tagCommit = tagCommit
  report.tagObject = tagObject
  report.tagType = tagType
  report.exit = report.contract ? 3 : violations.length > 0 ? 1 : cannotDecide.length > 0 ? 2 : 0
  lines.push(`verify-tag-evidence repo=${repo} tag=${tag} type=${tagType ?? '-'} tagCommit=${tagCommit ?? '(none)'}`)
  lines.push(`  measured=${report.measuredCommit ?? '(none)'} tree=${report.measuredTree ?? '(none)'} receipt=${receiptPath} readings=${readingsPath}`)
  if (report.diff.changed.length > 0) lines.push(`  diff measured..tag: ${report.diff.changed.join(', ')}`)
  if (report.contract) lines.push(`  contract: ${report.contract}`)
  for (const c of cannotDecide) lines.push(`  cannot-decide: ${c}`)
  for (const v of violations) lines.push(`  - [${v.code}] ${v.where}: ${v.message}`)
  return finish(report, { jsonOut: values['json-out'], wantJson: flags.has('json'), lines })
}

try {
  process.exit(main())
} catch (err) {
  console.error(`verify-tag-evidence: harness error: ${err?.stack ?? err}`)
  process.exit(3)
}

