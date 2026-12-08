/**
 * Staged-tree rule vocabulary. No io, no model.
 *
 * SYS-G8-AUTHORING (P1-05): the rule FINDINGS are produced by ONE gate —
 * `buildValidationPlan` (domain/validation-plan.ts), which owns the staged-tree
 * facts it already computes. This module keeps the finding vocabulary and the
 * blocking predicate so both authoring pipelines share one type.
 */

export interface StagedTree {
  readonly target: string
  readonly body: string
  readonly files: readonly { readonly path: string; readonly content: string }[]
}

export interface RuleFinding {
  readonly rule: string
  readonly path: string
  readonly severity: 'block' | 'warn'
  readonly message: string
}

export function hasBlockingFinding(findings: readonly RuleFinding[]): boolean {
  return findings.some(finding => finding.severity === 'block')
}
