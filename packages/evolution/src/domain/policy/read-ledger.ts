/**
 * Read-evidence resource naming and admission helpers (28 §5.1/§5.3; DCR-G1b-05).
 * The ledger itself is kernel InMemoryReadLedger (never persisted); this module only names
 * resources, classifies actors, checks evidence and builds plan.inputs refs.
 */
import { EvolutionError } from '../../shared/errors.ts'
import type { Actor, InputRef } from '../../kernel/plan.ts'
import type { ReadEvidence, ReadEvidenceView } from '../../kernel/home.ts'

export type ActorClass = 'model' | 'user' | 'system' | 'migration' | 'external'
export type Origin = 'foreground' | 'background_review' | 'command' | 'user' | 'system' | 'migration' | 'external'
const HASH_RE = /^[0-9a-f]{64}$/

export function actorClass(actor: Actor): ActorClass {
  switch (actor.type) {
    case 'session':
    case 'agent':
      return 'model'
    case 'user':
      return 'user'
    case 'system':
      return 'system'
    case 'migration':
      return 'migration'
    case 'external':
      return 'external'
    default:
      return 'system'
  }
}

export function isModelActor(actor: Actor): boolean {
  return actorClass(actor) === 'model'
}

export function skillResource(skillId: string): string { return `skill:${skillId}` }
export function supportResource(skillId: string, rel: string): string { return `support:${skillId}:${rel}` }
export function memoryResource(file: string): string { return `memory:${file}` }
export function archiveResource(dir: string): string { return `archive:${dir}` }

export function isDerivedResource(resource: string): boolean {
  return resource.startsWith('tx:') || resource.startsWith('history:')
}

export function skillPath(skillId: string): string { return `skills/${skillId}/SKILL.md` }
export function supportPath(skillId: string, rel: string): string { return `skills/${skillId}/${rel}` }
export function memoryPath(file: string): string { return `memory/${file}` }

export function inputRef(resource: string, hash: string | null, paths: string[], extra: { summary?: string; meta?: Record<string, unknown> } = {}): InputRef {
  if (typeof resource !== 'string' || resource.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'input-resource' })
  if (hash !== null && !HASH_RE.test(hash)) throw new EvolutionError('PLAN_INVALID', { reason: 'input-hash', resource })
  if (hash === null && !isDerivedResource(resource)) throw new EvolutionError('PLAN_INVALID', { reason: 'null-hash-non-derived', resource })
  if (!Array.isArray(paths) || paths.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'input-paths', resource })
  for (const p of paths) if (typeof p !== 'string' || p.length === 0) throw new EvolutionError('PLAN_INVALID', { reason: 'input-path', resource })
  return {
    resource,
    hash,
    paths: [...paths],
    ...(extra.summary !== undefined ? { summary: extra.summary } : {}),
    ...(extra.meta !== undefined ? { meta: extra.meta } : {}),
  }
}

/** Build deduped inputs; same resource with conflicting hash/paths -> PLAN_INVALID. */
export function mergeInputs(refs: InputRef[]): InputRef[] {
  const out = new Map<string, InputRef>()
  for (const ref of refs) {
    const prev = out.get(ref.resource)
    if (prev) {
      if (prev.hash !== ref.hash || prev.paths.join('\u0000') !== ref.paths.join('\u0000')) {
        throw new EvolutionError('PLAN_INVALID', { reason: 'input-conflict', resource: ref.resource })
      }
      continue
    }
    out.set(ref.resource, ref)
  }
  return [...out.values()]
}

export interface EvidenceRequirement {
  resource: string
  /** Current authoritative content hash (or null when the target must not exist). */
  currentHash: string | null
  /** The plan's expectedBefore/input hash; null = target absent baseline. */
  planHash: string | null
  action: string
  /** Model actor: evidence mandatory. */
  actor: Actor
  view: ReadEvidenceView
}

/**
 * Evidence gate for one resource (model actor). Missing -> READ_REQUIRED; evidence hash differs
 * from current -> STALE; evidence and plan baseline differ -> PLAN_INVALID.
 */
export function requireEvidence(req: EvidenceRequirement): ReadEvidence {
  const { resource, currentHash, planHash, action, actor, view } = req
  if (!isModelActor(actor)) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-non-model', resource })
  const ev = view.get(actor, resource)
  if (!ev) throw new EvolutionError('READ_REQUIRED', { resource, action })
  if (planHash !== null && currentHash !== null && planHash !== currentHash) {
    // plan baseline itself is stale relative to current state; handled as STALE by callers too.
    throw new EvolutionError('STALE', { resource, expected: planHash, actual: currentHash })
  }
  if (ev.hash !== currentHash) throw new EvolutionError('STALE', { resource, expected: ev.hash, actual: currentHash })
  if (planHash !== null && ev.hash !== planHash) throw new EvolutionError('PLAN_INVALID', { reason: 'evidence-plan-mismatch', resource })
  return ev
}
