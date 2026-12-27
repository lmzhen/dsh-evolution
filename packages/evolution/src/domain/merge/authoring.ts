/**
 * Merge authoring inputs and prompt (10 §6.5; 17 §3.4.5, fixes MG-03).
 *
 * The authoring inputs always contain A, B and — for `merge-into-existing` — the existing
 * target's read-only body *and* support files. The rendered prompt carries the same target
 * content plus the explicit target-only blocks that the merged draft must preserve.
 */
import { contentRowBytesBase64 } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { ConfigPort } from '../policy/ports.ts'
import { isModelActor } from '../policy/read-ledger.ts'
import { skillPath, skillResource } from '../policy/read-ledger.ts'
import { readProtectedSkillNames } from '../skills/write-shared.ts'
import { readSkillDoc } from '../skills/skill-doc.ts'
import { isMarkerName, isSkillName } from '../skills/skill-identity.ts'
import { isForegroundOrigin, type WriteOrigin } from '../skills/plan-common.ts'
import { targetOnlyBlocks, type TargetOnlyBlock } from './target-content.ts'
import { decideMergeTarget, readTargetFacts, isValidTargetName, type TargetPolicyCode } from './target-policy.ts'
import type { MergeMode } from './decision.ts'

export interface MergeSupportEntry {
  path: string
  hash: string
  content: string
}

/** Binary (or otherwise non-text) support file: carried by hash/base64 for archive copies. */
export interface MergeBinarySupport {
  path: string
  hash: string
  bytesBase64: string
}

/** A live protection marker row (name + logical path + content hash) for archive/undo fidelity. */
export interface MergeMarkerEntry {
  name: string
  path: string
  hash: string
}

/** Read-only snapshot of one live skill (SKILL.md + text support + binary support + markers). */
export interface MergeSkillSnapshot {
  name: string
  content: string
  body: string
  hash: string
  mode: number
  support: MergeSupportEntry[]
  binarySupport: MergeBinarySupport[]
  markers: MergeMarkerEntry[]
}

export interface MergeAuthoringInputs {
  pair: { a: string; b: string }
  target: { name: string; exists: boolean; mode: 'merge-into-existing' | 'create-umbrella' }
  readOnly: { a: MergeSkillSnapshot; b: MergeSkillSnapshot; target: MergeSkillSnapshot | null }
  /** Names included in the authoring prompt as read-only sources: pair + existing target. */
  sourceNames: string[]
  /** Target-exclusive blocks that must survive the merge (empty when the target is new). */
  targetOnly: TargetOnlyBlock[]
  prompt: string
}

export type AuthoringInputBuild =
  | { ok: true; inputs: MergeAuthoringInputs }
  | { ok: false; code: TargetPolicyCode; message: string; reason?: string }

export interface MergeReadHost {
  readonly home: { read<T>(fn: (reader: HomeReader) => T): T }
  readonly config?: ConfigPort | undefined
}

function markerFiles(reader: Pick<HomeReader, 'listPaths'>, name: string): MergeMarkerEntry[] {
  const out: MergeMarkerEntry[] = []
  for (const row of reader.listPaths({ prefix: `markers/${name}/`, kind: 'marker' }).sort((x, y) => x.path.localeCompare(y.path))) {
    const marker = row.path.slice(`markers/${name}/`.length)
    if (!isMarkerName(marker) || row.contentHash === null) continue
    out.push({ name: marker, path: row.path, hash: row.contentHash })
  }
  return out
}

/**
 * Read one live skill snapshot from the DB projection; null when SKILL.md is absent/unreadable.
 * @param reader - transaction-consistent reader.
 * @param name - skill id.
 */
export function readSkillSnapshot(reader: Pick<HomeReader, 'getPath' | 'getContent' | 'listPaths'>, name: string): MergeSkillSnapshot | null {
  const row = reader.getPath(skillPath(name))
  if (row === null || row.deleted || row.contentHash === null) return null
  const content = reader.getContent(row.contentHash)
  if (content === null || content.text === null) return null
  const support: MergeSupportEntry[] = []
  const binarySupport: MergeBinarySupport[] = []
  for (const supportRow of reader.listPaths({ prefix: `skills/${name}/`, kind: 'support' }).sort((x, y) => x.path.localeCompare(y.path))) {
    const rel = supportRow.path.slice(`skills/${name}/`.length)
    const body = supportRow.contentHash === null ? null : reader.getContent(supportRow.contentHash)
    if (body === null || body.text === null) {
      if (body !== null) binarySupport.push({ path: rel, hash: supportRow.contentHash as string, bytesBase64: contentRowBytesBase64(body) })
      continue
    }
    support.push({ path: rel, hash: supportRow.contentHash as string, content: body.text })
  }
  return {
    name,
    content: content.text,
    body: readSkillDoc(content.text)?.body ?? content.text,
    hash: row.contentHash,
    mode: row.mode,
    support,
    binarySupport,
    markers: markerFiles(reader, name),
  }
}

function supportSection(title: string, snapshot: MergeSkillSnapshot): string[] {
  const lines: string[] = [`### ${title} (read-only; source=${snapshot.name})`, '', snapshot.content.trimEnd(), '']
  for (const file of snapshot.support) {
    lines.push(`#### support file: ${file.path}`, '', file.content.trimEnd(), '')
  }
  if (snapshot.binarySupport.length > 0) {
    lines.push(`Binary support files (cannot be read as text; they stay untouched unless replaced): ${snapshot.binarySupport.map((file) => file.path).join(', ')}`, '')
  }
  return lines
}

/**
 * Render the authoring prompt: A/B read-only bodies+support, the existing target read-only
 * body+support (when merging into one), the target-only blocks to preserve, and the live-session
 * Job output contract. The prompt is deterministic for fixed inputs.
 */
export function renderAuthoringPrompt(inputs: Omit<MergeAuthoringInputs, 'prompt'>): string {
  const { pair, target, readOnly, sourceNames, targetOnly } = inputs
  const lines: string[] = [
    `# Merge authoring task`,
    '',
    `Merge the pair (${pair.a}, ${pair.b}) into target "${target.name}" using mode "${target.mode}".`,
    `Read-only source names: ${sourceNames.join(', ')}.`,
    '',
    '## Rules',
    '',
    `- Submit the merged SKILL.md as the \`content\` field of the \`evolution_job_submit\` tool result; put every support file in \`supportFiles\` as {path, content} using skill-relative paths (references/..., templates/..., scripts/..., assets/...). Use the submit tool for the result; do not write files directly.`,
    '- The read-only sections above are snapshots; do not modify them.',
    '- The merged SKILL.md must start with valid frontmatter whose `name` is exactly `' + target.name + '` and a non-empty description, followed by a non-empty body.',
    '- Include every support file the merged body cites in `supportFiles` (using the source content), unless an existing target already has that file and keeps it.',
    target.exists
      ? '- The existing target is a read-only input above. Preserve every target-only block listed below verbatim; merge the sources into it instead of rewriting it from scratch.'
      : '- The target is new: merge the pair into one coherent umbrella skill.',
    '- Do not invent facts outside the provided skills.',
    '',
    '## Read-only inputs',
    '',
    // When the target is itself one of the pair it is shown once below as the existing target (read-only),
    // not twice as a source and as the target.
    ...(readOnly.target !== null && pair.a === target.name ? [] : supportSection(`Source A: ${pair.a}`, readOnly.a)),
    ...(readOnly.target !== null && pair.b === target.name ? [] : supportSection(`Source B: ${pair.b}`, readOnly.b)),
  ]
  if (readOnly.target !== null) {
    lines.push(...supportSection(`Existing target: ${target.name}`, readOnly.target))
    lines.push('## Target-only content that must be preserved', '')
    if (targetOnly.length === 0) lines.push('(No target-only blocks were detected; still keep the target content and intent.)', '')
    for (const block of targetOnly) lines.push(`- [${block.kind}] ${block.text.replace(/\n/g, ' / ')}`)
    lines.push('')
  }
  lines.push(
    '## Deliverable',
    '',
    `Submit the merged result with the \`evolution_job_submit\` tool: \`target\` is "${target.name}", \`sources\` are ["${pair.a}", "${pair.b}"], \`content\` is the full merged SKILL.md, and \`supportFiles\` lists the cited support files as {path, content}. The runtime stages the submitted result as a Proposal.`,
    '',
  )
  return lines.join('\n')
}

interface AuthoringSnapshot {
  policy: ReturnType<typeof decideMergeTarget>
  a: MergeSkillSnapshot | null
  b: MergeSkillSnapshot | null
  target: MergeSkillSnapshot | null
}

/**
 * Collect authoring inputs for one pair/target/mode, applying the single target policy first.
 * Missing pair skills are a typed precondition error (`SKILL_NOT_FOUND`); policy refusals are
 * returned as typed results so callers can surface `TARGET_*` without guessing.
 */
export function collectAuthoringInputs(
  host: MergeReadHost,
  input: { pair: { a: string; b: string }; target: string; mode: MergeMode; actor: Actor; origin: WriteOrigin },
): AuthoringInputBuild {
  const { pair, target, mode, origin } = input
  if (!isSkillName(pair.a) || !isSkillName(pair.b) || pair.a === pair.b) {
    return { ok: false, code: 'PLAN_INVALID', reason: 'pair-invalid', message: 'pair must be two distinct valid skill names' }
  }
  const snap = host.home.read((reader): AuthoringSnapshot => {
    const protectedSkillNames = readProtectedSkillNames(host.config)
    const foreground = isForegroundOrigin(origin)
    const policy = isValidTargetName(target)
      ? decideMergeTarget({ mode, target, pair, facts: readTargetFacts(reader, target, { protectedSkillNames }), foreground })
      : { ok: false as const, code: 'PLAN_INVALID' as const, reason: 'target-invalid', target, message: 'target name must be a lowercase hyphenated skill name of at most 64 characters' }
    if (!policy.ok) return { policy, a: null, b: null, target: null }
    return {
      policy,
      a: readSkillSnapshot(reader, pair.a),
      b: readSkillSnapshot(reader, pair.b),
      target: policy.create ? null : readSkillSnapshot(reader, target),
    }
  })
  const { policy } = snap
  if (!policy.ok) {
    return { ok: false, code: policy.code, message: policy.message, ...(policy.reason === undefined ? {} : { reason: policy.reason }) }
  }
  if (snap.a === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: pair.a, action: 'merge' })
  if (snap.b === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: pair.b, action: 'merge' })
  if (!policy.create && snap.target === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: target, action: 'merge', reason: 'unreadable' })
  const partnerContents = [snap.a, snap.b].filter((snapshot) => snapshot.name !== target).map((snapshot) => snapshot.content)
  const targetOnly = snap.target === null ? [] : targetOnlyBlocks(snap.target.content, partnerContents)
  const sourceNames = [...new Set([pair.a, pair.b, ...(snap.target === null ? [] : [target])])]
  const base = {
    pair: { a: pair.a, b: pair.b },
    target: { name: target, exists: !policy.create, mode: policy.mode },
    readOnly: { a: snap.a, b: snap.b, target: snap.target },
    sourceNames,
    targetOnly,
  }
  return { ok: true, inputs: { ...base, prompt: renderAuthoringPrompt(base) } }
}

/**
 * Record read evidence for the authoring actor (model actors only) for every read-only skill
 * snapshot. This is the merge stage's read-admission: the stage returned these bodies, so the
 * actor has read them and may build/apply a merge plan under the shared evidence gate.
 */
export function recordMergeReadEvidence(
  home: { evidence: { record(actor: Actor, resource: string, hash: string, paths: string[], source: string, at?: number): void } },
  actor: Actor,
  inputs: MergeAuthoringInputs,
  at?: number,
): void {
  if (!isModelActor(actor)) return
  for (const snapshot of [inputs.readOnly.a, inputs.readOnly.b, inputs.readOnly.target]) {
    if (snapshot === null) continue
    home.evidence.record(actor, skillResource(snapshot.name), snapshot.hash, [skillPath(snapshot.name)], 'merge.stage', at)
  }
}
