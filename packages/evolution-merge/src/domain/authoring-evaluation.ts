/**
 * P1-05: the ONE staged-tree evaluation both authoring pipelines run after the
 * author writes. It parses the manifest, checks promised files, resolves limits,
 * builds the validation plan and the blocking-finding set; the callers keep
 * their own outcome shapes and commit calls.
 */
import type { SkillCard } from '../skill-card.ts'
import type { StagedTree, RuleFinding } from '../rules.ts'
import { hasBlockingFinding } from '../rules.ts'
import type { SkillLimits } from '@deepseek-ai/dsh-evolution-core'
import { DEFAULT_SKILL_LIMITS } from '@deepseek-ai/dsh-evolution-core'
import { limitsSnapshotOf } from './merge-limits.ts'
import { buildValidationPlan } from './validation-plan.ts'
import { manifestFilesOf, missingManifestFile, parseAuthoringManifest } from './authoring-manifest.ts'

export interface AuthoringEvaluationInput {
  readonly tree: StagedTree
  readonly authoredText: string
  readonly target: string
  readonly cards: readonly SkillCard[]
  readonly limits?: SkillLimits | undefined
  readonly promptVersion?: string | undefined
  readonly promptHash?: string | undefined
  readonly participants: readonly string[]
  readonly supportSources: readonly { readonly path: string; readonly content: string; readonly source: string }[]
}

export interface AuthoringEvaluation {
  readonly manifestFiles: readonly string[]
  readonly missing: string | null
  readonly limitsSnapshot: ReturnType<typeof limitsSnapshotOf>
  readonly validationPlan: ReturnType<typeof buildValidationPlan>
  readonly findings: readonly RuleFinding[]
  readonly blocking: boolean
  readonly lengths: { readonly bodyBytes: number; readonly fileBytes: number; readonly totalBytes: number }
}

export function evaluateAuthoringTree(input: AuthoringEvaluationInput): AuthoringEvaluation {
  const manifest = parseAuthoringManifest(input.authoredText)
  const stagedPaths = input.tree.files.map(file => file.path)
  const manifestFiles = manifestFilesOf(manifest, stagedPaths)
  const missing = missingManifestFile(manifestFiles, stagedPaths)
  const limitsSnapshot = limitsSnapshotOf(input.limits ?? DEFAULT_SKILL_LIMITS)
  const validationPlan = buildValidationPlan({
    tree: input.tree,
    target: input.target,
    limits: limitsSnapshot,
    cards: input.cards,
    supportFiles: input.tree.files.map(file => ({ path: file.path, content: file.content, source: 'staged' })),
    manifestFiles,
    participants: [...input.participants, input.target],
    existingSupport: (input.cards.find(card => card.name === input.target)?.files ?? []).map(file => file.path),
    supportSources: input.supportSources,
    ...(input.promptVersion === undefined ? {} : { promptVersion: input.promptVersion }),
    ...(input.promptHash === undefined ? {} : { promptHash: input.promptHash }),
  })
  // SYS-G8-AUTHORING: ONE rule gate — the validation plan's findings ARE the
  // staged-tree gate (the former validateStagedTree checks moved into it).
  const findings = validationPlan.findings
  const bodyBytes = Buffer.byteLength(input.tree.body, 'utf8')
  const fileBytes = input.tree.files.reduce((sum, file) => sum + Buffer.byteLength(file.content, 'utf8'), 0)
  return { manifestFiles, missing, limitsSnapshot, validationPlan, findings, blocking: hasBlockingFinding(findings), lengths: { bodyBytes, fileBytes, totalBytes: bodyBytes + fileBytes } }
}
