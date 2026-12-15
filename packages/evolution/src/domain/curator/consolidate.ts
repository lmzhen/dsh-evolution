/**
 * Curator consolidate plan builder (28 §3.5; DCR-G3-1). Reads the current DB snapshot, runs the
 * shared `buildConsolidate` (same recompute the WritePolicy `skill.consolidate` rule uses), and
 * assembles one TxPlan: target support writes + target SKILL.md + every source archived in the
 * SAME transaction (atomic; undo is the tx inverse; no archive-then-rollback dance, no direct
 * file/DB writes here). Approval is the same gate WritePolicy uses (`evolution-approval.enabled` +
 * `stageForeground`/`background_review`); pin/protection are re-validated at apply/decide time.
 */
import type { Actor, TxPlan } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { buildConsolidate, MAX_CONSOLIDATE_SOURCES, type ConsolidateMeta } from '../skills/consolidate-policy.ts'
import { isSkillName } from '../skills/skill-identity.ts'
import { clipSummary, makePlan, type WriteOrigin } from '../skills/plan-common.ts'
import { evaluateApprovalGate, readSummaryLimit } from '../skills/write-shared.ts'
import type { ConsolidateMode, ReferenceRewritePolicy } from '../skills/consolidate-plan.ts'

export interface ConsolidateRequest {
  target: string
  sources: readonly string[]
  mode?: ConsolidateMode | undefined
  referenceRewrite?: ReferenceRewritePolicy | undefined
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
  allowBundled?: boolean | undefined
  summary?: string | undefined
}

export type BuiltConsolidateTx =
  | { ok: true; plan: TxPlan; meta: ConsolidateMeta; message: string }
  | { ok: false; code: string; message: string }

/** The `referenceRewrite` policy from `skill-authoring.referenceRewrite` (old default: `plan`). */
export function readReferenceRewritePolicy(config: DomainHost['config'] | undefined): ReferenceRewritePolicy {
  const raw = config?.get<unknown>('skill-authoring.referenceRewrite')
  return raw === 'off' || raw === 'apply' || raw === 'plan' ? raw : 'plan'
}

/** Normalize + validate one consolidate request's names (trim, unique sources, target not in sources). */
export function normalizeConsolidateNames(target: string, sources: readonly string[]): { ok: true; target: string; sources: string[] } | { ok: false; message: string } {
  const targetName = typeof target === 'string' ? target.trim() : ''
  const list = Array.isArray(sources) ? [...new Set(sources.map((name) => (typeof name === 'string' ? name.trim() : '')).filter((name) => name !== targetName))] : []
  if (!isSkillName(targetName)) return { ok: false, message: `合并目标技能名不合法：${String(target)}` }
  if (list.length === 0) return { ok: false, message: '合并至少需要一个互不相同的来源技能。' }
  if (list.length > MAX_CONSOLIDATE_SOURCES) return { ok: false, message: `一次合并最多 ${MAX_CONSOLIDATE_SOURCES} 个来源技能。` }
  for (const name of list) if (!isSkillName(name)) return { ok: false, message: `来源技能名不合法：${name}` }
  return { ok: true, target: targetName, sources: list }
}

/**
 * Build the `skill.consolidate` TxPlan for one request against the current DB snapshot.
 * @param host - domain host (kernel + live config + clock).
 * @param request - target/sources/mode/policy/actor/origin; `at` is fixed from the host clock.
 * @returns the plan (with preview/events/inputs) or a typed refusal (invalid names, missing skill, unsafe rewrite).
 */
export function buildConsolidateTxPlan(host: DomainHost, request: ConsolidateRequest): BuiltConsolidateTx {
  const names = normalizeConsolidateNames(request.target, request.sources)
  if (!names.ok) return { ok: false, code: 'SKILL_INVALID', message: names.message }
  const mode: ConsolidateMode = request.mode ?? 'append'
  const referenceRewrite = request.referenceRewrite ?? readReferenceRewritePolicy(host.config)
  const now = host.now()
  const at = new Date(now).toISOString()
  const built = host.home.read((reader) => buildConsolidate(reader, {
    target: names.target,
    sources: names.sources.map((source) => ({ source })),
    mode,
    at,
    referenceRewrite,
    ...(request.allowBundled === true ? { allowBundled: true } : {}),
  }))
  if (!built.ok) {
    const code = built.code === 'target-missing' || built.code === 'source-missing' ? 'SKILL_NOT_FOUND' : 'SKILL_INVALID'
    return { ok: false, code, message: built.message }
  }
  const { value } = built
  const fixedMeta: ConsolidateMeta = {
    target: names.target,
    sources: value.plan.archives.map((archive) => ({ source: archive.source, archiveDir: archive.archiveDir })),
    mode,
    at,
    referenceRewrite,
    ...(request.allowBundled === true ? { allowBundled: true } : {}),
  }
  const summaryLimit = readSummaryLimit(host.config)
  const summary = clipSummary(
    request.summary ?? `consolidate ${names.sources.join(', ')} into ${names.target}`,
    summaryLimit,
  )
  const requiresApproval = evaluateApprovalGate(host.config, {
    origin: request.origin,
    ...(request.sessionPolicy === undefined ? {} : { sessionPolicy: request.sessionPolicy }),
  })
  const title = `consolidate ${names.sources.join(', ')} -> ${names.target}`.slice(0, 200)
  const rationale = `Merge ${names.sources.length} skill(s) into ${names.target} (${mode}) and archive the sources atomically.`
  const plan = makePlan({
    kind: 'skill.consolidate',
    actor: request.actor,
    origin: request.origin,
    title,
    rationale,
    baseRevision: host.home.revision(),
    inputs: value.inputs,
    ops: value.ops,
    events: value.events,
    preview: value.preview,
    summary,
    requiresApproval,
    pendingOnly: false,
    meta: { consolidate: fixedMeta },
  })
  return {
    ok: true,
    plan,
    meta: fixedMeta,
    message: `已生成合并计划：${names.sources.join(', ')} → ${names.target}（${mode}，归档 ${value.plan.archives.length} 个来源）。`,
  }
}
