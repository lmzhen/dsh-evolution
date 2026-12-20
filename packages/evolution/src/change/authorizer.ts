import { EvolutionError } from '../shared/error.ts'
import { applyChanges, canonicalJson, fromUtf8, manifestMap } from '../shared/codec.ts'
import { actorKey, type Actor, type ChangeSet, type Manifest, type Origin } from '../shared/model.ts'
import { parseLogicalPath, isProtectedEntry } from '../shared/path-rules.ts'
import { memoryBudget } from '../shared/memory.ts'
import { isBlockedFindings, scanThreats } from '../shared/threat.ts'
import { validateSkillDocument } from '../shared/skilldoc.ts'
import { validateSupportPath } from '../shared/references.ts'
import type { Vault } from '../vault/vault.ts'
import type { PolicyConfig } from '../shared/policy-config.ts'

export interface AuthorizeOptions {
  readonly actor: Actor
  readonly origin: Origin
  readonly skipEvidence?: boolean
  readonly skipJobDeny?: boolean
  readonly isJobOutput?: boolean
  readonly isChildOfRunningRun?: boolean
  readonly allowArchivedReuse?: boolean
  readonly skipSkillDocumentValidation?: boolean
  readonly transientBlobs?: ReadonlyMap<string, Uint8Array>
  readonly protection?: {
    readonly foreground: boolean
    readonly backgroundReview: boolean
    readonly actorType: string
    readonly allowBundled?: boolean
    readonly extractTargetSkill?: string
  }
}

const ALWAYS_STAGED = new Set(['skill.extract', 'merge.apply', 'curator.apply'])
const KNOWLEDGE_INTENTS = /^(skill|memory)\./

function protectedSkillName(path: string, config: PolicyConfig): string | null {
  let parsed
  try { parsed = parseLogicalPath(path) } catch { return null }
  const id = parsed.skillId ?? parsed.archiveId ?? null
  return id !== null && config.protectedSkillNames.includes(id) ? id : null
}

function isProtected(entry: { attrs?: { bundled?: boolean; hubInstalled?: boolean; protectedName?: boolean } } | undefined): boolean {
  return entry !== undefined && (isProtectedEntry(entry as never) || entry.attrs?.protectedName === true)
}
function protectionReason(entry: { attrs?: { bundled?: boolean; hubInstalled?: boolean; protectedName?: boolean } } | undefined): string {
  if (entry?.attrs?.bundled === true) return 'bundled'
  if (entry?.attrs?.hubInstalled === true) return 'hub-installed'
  if (entry?.attrs?.protectedName === true) return 'protected-name'
  return 'protected'
}

function isProtectedChange(ctx: AuthorizeOptions, intent: string, _config: PolicyConfig): boolean {
  if (ctx.actor.kind === 'system' && (ctx.origin === 'system' || ctx.origin === 'migration')) return false
  return intent === 'merge.apply' || intent === 'curator.apply' || ctx.actor.kind === 'job'
}

function blobBytes(vault: Vault, blob: string, path: string, transient?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const bytes = transient?.get(blob) ?? vault.readBlob(blob)
  if (bytes === null) throw new EvolutionError('BLOB_MISSING', { path, blob })
  return bytes
}

function assertNewContent(
  vault: Vault,
  changeSet: ChangeSet,
  ctx: AuthorizeOptions,
  config: PolicyConfig,
  finalManifest: Manifest,
): void {
  const newBlobs = new Map<string, { path: string; bytes: Uint8Array }>()
  const beforeMap = manifestMap(vault.snapshot(changeSet.base).manifest)
  for (const change of changeSet.changes) {
    const targetPath = change.op === 'put' ? change.path : change.op === 'move' ? change.to : null
    const blob = change.op === 'put' ? change.blob : change.op === 'move' ? change.blob : undefined
    if (targetPath !== null) {
      const parsed = parseLogicalPath(targetPath)
      if (parsed.kind === 'support' || parsed.kind === 'archive-support') {
        const prefix = parsed.kind === 'support' ? `skills/${parsed.skillId}/` : `archive/${parsed.archiveId}/`
        const relative = targetPath.slice(prefix.length)
        const invalid = validateSupportPath(relative)
        if (invalid !== null) throw new EvolutionError('PATH_INVALID', { path: targetPath, reason: invalid })
      }
    }
    if (blob !== undefined && targetPath !== null) {
      const bytes = blobBytes(vault, blob, targetPath, ctx.transientBlobs)
      newBlobs.set(`${targetPath}\0${blob}`, { path: targetPath, bytes })
      const parsed = parseLogicalPath(targetPath)
      if ((parsed.kind === 'support' || parsed.kind === 'archive-support') && bytes.byteLength > config.write.maxSkillFileBytes) {
        throw new EvolutionError('BUDGET_EXCEEDED', { path: targetPath, bytes: bytes.byteLength, limit: config.write.maxSkillFileBytes })
      }
      if ((parsed.kind === 'skill-doc' || parsed.kind === 'archive-doc') && fromUtf8(bytes).length > config.write.skillContentChars) {
        throw new EvolutionError('BUDGET_EXCEEDED', { path: targetPath, chars: fromUtf8(bytes).length, limit: config.write.skillContentChars })
      }
      if (!ctx.skipSkillDocumentValidation && (parsed.kind === 'skill-doc' || parsed.kind === 'archive-doc')) {
        const finalEntry = finalManifest.entries.find((entry) => entry.path === targetPath)
        const name = parsed.kind === 'archive-doc' ? finalEntry?.attrs?.archiveName ?? parsed.archiveId : parsed.skillId
        const oldEntry = beforeMap.get(targetPath)
        const current = oldEntry === undefined ? null : fromUtf8(blobBytes(vault, oldEntry.blob, targetPath, ctx.transientBlobs))
        const checked = validateSkillDocument(fromUtf8(bytes), {
          ...(name === undefined ? {} : { expectedName: name }),
          limits: {
            maxNameLength: config.write.maxSkillNameLength,
            maxDescriptionLength: config.write.maxSkillDescriptionChars,
            maxSkillContentChars: config.write.skillContentChars,
          },
          ...(current === null ? {} : { current }),
        })
        if (!checked.ok) throw new EvolutionError(checked.code, { path: targetPath, ...checked.params })
      }
    }
  }
  // Threat scan covers all new text (skill doc, support, memory, archive content).
  if (config.threat.enabled) {
    for (const { path, bytes } of newBlobs.values()) {
      const findings = scanThreats(fromUtf8(bytes), { maxScanChars: config.threat.maxScanChars, exemptLabels: config.threat.exemptLabels })
      if (isBlockedFindings(findings)) {
        throw new EvolutionError('THREAT_BLOCKED', { path, labels: findings.filter((finding) => finding.severity !== 'report').map((finding) => finding.label) })
      }
    }
  }
  // Memory budget is evaluated on the final manifest using the same live token/char resolver as domain planning.
  for (const entry of finalManifest.entries) {
    if (entry.kind !== 'memory') continue
    const bytes = ctx.transientBlobs?.get(entry.blob) ?? vault.readBlob(entry.blob)
    if (bytes === null) throw new EvolutionError('BLOB_MISSING', { path: entry.path, blob: entry.blob })
    const budget = memoryBudget(config.memory, entry.path === 'memory/MEMORY.md' ? 'memory' : 'user', fromUtf8(bytes))
    if (budget.value > budget.limit) throw new EvolutionError('BUDGET_EXCEEDED', { path: entry.path, ...(budget.unit === 'tokens' ? { tokens: budget.value } : { chars: budget.value }), limit: budget.limit })
  }
  // An active skill id may not coexist with an archived copy of the same id.
  const active = new Set<string>()
  const archived = new Set<string>()
  for (const entry of finalManifest.entries) {
    const parsed = parseLogicalPath(entry.path)
    if (parsed.skillId !== undefined) active.add(parsed.skillId)
    if (parsed.archiveId !== undefined) archived.add(parsed.archiveId)
  }
  if (ctx.allowArchivedReuse !== true) {
    for (const id of active) {
      if (archived.has(id)) throw new EvolutionError('ALREADY_ARCHIVED', { skillId: id })
    }
  }
  void ctx
}

function checkProbeChanges(vault: Vault, changeSet: ChangeSet, ctx: AuthorizeOptions, config: PolicyConfig): void {
  const before = manifestMap(vault.snapshot(changeSet.base).manifest)
  const beforeBlobs = new Set([...before.values()].map((entry) => entry.blob))
  const resourceOfPath = (path: string): string | null => {
    const parts = path.split('/')
    if (parts[0] === 'skills' && parts.length >= 3 && parts[1] !== undefined) {
      return parts.length === 3 && parts[2] === 'SKILL.md' ? `skill:${parts[1]}` : `support:${parts[1]}:${parts.slice(2).join('/')}`
    }
    if (parts[0] === 'memory' && parts[1] !== undefined) return `memory:${parts[1]}`
    return null
  }
  const requireEvidence = (path: string, blob: string) => {
    if (ctx.actor.kind !== 'model' && ctx.actor.kind !== 'job') return
    if (ctx.skipEvidence === true) return
    const resource = resourceOfPath(path)
    if (resource === null) return
    if (!vault.hasRead(actorKey(ctx.actor), resource, blob)) throw new EvolutionError('READ_REQUIRED', { blob, resource })
  }
  const requireBlobEvidence = (blob: string) => {
    if (ctx.actor.kind !== 'model' && ctx.actor.kind !== 'job') return
    if (ctx.skipEvidence === true) return
    if (!vault.hasReadBlob(actorKey(ctx.actor), blob)) throw new EvolutionError('READ_REQUIRED', { blob })
  }
  for (const change of changeSet.changes) {
    const oldFor = (path: string) => before.get(path)
    const oldEntry = change.op === 'move' ? oldFor(change.from) : oldFor(change.path)
    if (change.op === 'setAttrs') {
      const entry = oldFor(change.path)
      if (entry === undefined) throw new EvolutionError('NOT_FOUND', { path: change.path })
      if (isProtected(entry) && !(ctx.actor.kind === 'system' && (ctx.origin === 'system' || ctx.origin === 'migration'))) {
        throw new EvolutionError('PROTECTED', { path: change.path, reason: protectionReason(entry) })
      }
      if (ctx.actor.kind !== 'system' && (change.attrs.bundled === true || change.attrs.hubInstalled === true || change.attrs.managed === true || change.attrs.protectedName === true)) {
        throw new EvolutionError('PROTECTED', { path: change.path, reason: 'attribute' })
      }
      if (entry.attrs?.pinned === true && change.attrs.pinned !== true && ctx.actor.kind === 'job') throw new EvolutionError('PROTECTED', { path: change.path })
      continue
    }
    if (oldEntry === undefined) {
      if (change.op !== 'put') throw new EvolutionError('NOT_FOUND', { path: change.op === 'move' ? change.from : change.path })
    }
    if (oldEntry !== undefined) {
      const protectedEntry = isProtected(oldEntry)
      const protectedName = protectedSkillName(oldEntry.path, config)
      if (protectedEntry && !(ctx.actor.kind === 'system' && (ctx.origin === 'system' || ctx.origin === 'migration'))) {
        throw new EvolutionError('PROTECTED', { path: oldEntry.path, reason: protectionReason(oldEntry) })
      }
      if (protectedName !== null && isProtectedChange(ctx, changeSet.intent, config)) {
        throw new EvolutionError('PROTECTED', { path: oldEntry.path, reason: 'protected-name', skillId: protectedName })
      }
      const archiveOperation = change.op === 'delete' || (change.op === 'move' && change.to.startsWith('archive/'))
      if (oldEntry.attrs?.pinned === true && archiveOperation) throw new EvolutionError('PROTECTED', { path: oldEntry.path, reason: 'pinned' })
      if (change.op === 'put' && change.blob !== oldEntry.blob) requireEvidence(oldEntry.path, oldEntry.blob)
      else if (change.op === 'delete' || change.op === 'move') requireEvidence(oldEntry.path, oldEntry.blob)
      if (change.op === 'put' && change.blob !== oldEntry.blob && beforeBlobs.has(change.blob)) requireBlobEvidence(change.blob)
      if (change.op === 'move' && change.blob !== undefined && change.blob !== oldEntry.blob && beforeBlobs.has(change.blob)) requireBlobEvidence(change.blob)
      if (change.op === 'put' && change.attrs !== undefined) {
        const systemIntent = ctx.actor.kind === 'system' && (ctx.origin === 'system' || ctx.origin === 'migration')
        const attrs = change.attrs
        const newProtection = attrs.bundled === true || attrs.hubInstalled === true || attrs.protectedName === true
        if (!systemIntent && (newProtection || (isProtected(oldEntry) && canonicalJson(attrs) !== canonicalJson(oldEntry.attrs ?? {})))) {
          throw new EvolutionError('PROTECTED', { path: change.path, reason: 'attribute' })
        }
      }
    }
    if (oldEntry === undefined && change.op === 'put' && change.attrs !== undefined && ctx.actor.kind !== 'system') {
      const attrs = change.attrs
      if (attrs.bundled === true || attrs.hubInstalled === true || attrs.protectedName === true) {
        throw new EvolutionError('PROTECTED', { path: change.path, reason: 'attribute' })
      }
    }
    if (oldEntry === undefined && change.op === 'put' && ctx.actor.kind === 'model' && !ctx.skipEvidence && beforeBlobs.has(change.blob)) {
      requireBlobEvidence(change.blob)
    }
    if (change.op === 'put' || change.op === 'move') {
      const targetPath = change.op === 'put' ? change.path : change.to
      const targetOld = before.get(targetPath)
      if (targetOld !== undefined && isProtected(targetOld) && !(ctx.actor.kind === 'system' && (ctx.origin === 'system' || ctx.origin === 'migration'))) {
        throw new EvolutionError('PROTECTED', { path: targetPath, reason: protectionReason(targetOld) })
      }
    }
  }
}

function skillIdOfLogicalPath(path: string): string | null {
  try {
    const parsed = parseLogicalPath(path)
    return parsed.skillId ?? null
  } catch { return null }
}

function protectionStateOf(entries: readonly { path: string; attrs?: { pinned?: boolean; bundled?: boolean; hubInstalled?: boolean; managed?: boolean } }[], skillId: string): { pinned: boolean; bundled: boolean; hubInstalled: boolean; managed: boolean } {
  const doc = entries.find((entry) => entry.path === `skills/${skillId}/SKILL.md`)
    ?? entries.find((entry) => entry.path.startsWith(`skills/${skillId}/`))
  const attrs = doc?.attrs
  return { pinned: attrs?.pinned === true, bundled: attrs?.bundled === true, hubInstalled: attrs?.hubInstalled === true, managed: attrs?.managed === true }
}

function protectionDecisionReason(state: { pinned: boolean; bundled: boolean; hubInstalled: boolean; managed: boolean }, action: 'write' | 'archive' | 'pin' | 'unpin' | 'extractTarget', ctx: NonNullable<AuthorizeOptions['protection']>, skillId: string, config: PolicyConfig): string | null {
  if (action === 'pin' || action === 'unpin') return ctx.backgroundReview ? 'background-review' : null
  const protectedName = config.protectedSkillNames.includes(skillId)
  const writeReason = (): string | null => {
    if (state.bundled) return 'bundled'
    if (state.hubInstalled) return 'hub-installed'
    if (state.pinned && ctx.backgroundReview) return 'pinned'
    if (protectedName && !ctx.foreground) return 'protected-name'
    return null
  }
  if (action === 'write') return writeReason()
  if (action === 'archive') {
    if (state.hubInstalled) return 'hub-installed'
    if (state.bundled) return ctx.allowBundled === true && ctx.actorType === 'system' ? null : 'bundled'
    if (state.pinned) return 'pinned'
    if (protectedName && !ctx.foreground) return 'protected-name'
    return null
  }
  const base = writeReason()
  if (base !== null) return base
  return state.managed ? null : 'not-managed'
}

function checkProtectionMatrix(vault: Vault, changeSet: ChangeSet, ctx: AuthorizeOptions, config: PolicyConfig): void {
  if (ctx.protection === undefined) return
  if (ctx.actor.kind === 'system' && ctx.origin === 'migration') return
  const before = vault.snapshot(changeSet.base).manifest.entries
  const check = (skillId: string, action: 'write' | 'archive' | 'pin' | 'unpin' | 'extractTarget', path: string): void => {
    const reason = protectionDecisionReason(protectionStateOf(before, skillId), action, ctx.protection!, skillId, config)
    if (reason !== null) throw new EvolutionError('PROTECTED', { path, skillId, reason, action })
  }
  const archivedIntent = changeSet.intent === 'skill.archive' || changeSet.intent === 'merge.apply' || changeSet.intent === 'curator.apply' || changeSet.intent === 'skill.consolidate'
  for (const change of changeSet.changes) {
    if (change.op === 'setAttrs') {
      const skillId = skillIdOfLogicalPath(change.path)
      if (skillId === null) continue
      const old = before.find((entry) => entry.path === change.path)
      if (change.attrs.pinned !== old?.attrs?.pinned) {
        check(skillId, change.attrs.pinned === true ? 'pin' : 'unpin', change.path)
      } else {
        check(skillId, 'write', change.path)
      }
      continue
    }
    const oldPath = change.op === 'move' ? change.from : change.op === 'delete' ? change.path : change.path
    const newPath = change.op === 'move' ? change.to : change.op === 'put' ? change.path : null
    const oldSkill = skillIdOfLogicalPath(oldPath)
    const newSkill = newPath === null ? null : skillIdOfLogicalPath(newPath)
    const pinAction = changeSet.intent === 'skill.pin' ? 'pin' : changeSet.intent === 'skill.unpin' ? 'unpin' : null
    if (pinAction !== null && newSkill !== null) {
      check(newSkill, pinAction, newPath!)
      continue
    }
    const archiveMove = change.op === 'delete' || (change.op === 'move' && newPath!.startsWith('archive/'))
    if (oldSkill !== null && oldSkill !== newSkill) {
      if (archiveMove && archivedIntent) check(oldSkill, 'archive', oldPath)
      else check(oldSkill, 'write', oldPath)
    }
    if (newSkill !== null) {
      const action = changeSet.intent === 'skill.extract' && newSkill === ctx.protection.extractTargetSkill ? 'extractTarget' : 'write'
      check(newSkill, action, newPath!)
    }
  }
}

/**
 * Pure policy check (except read-only Vault queries) for rules 1–7. Rule 8/9 are decided by pipeline helpers.
 * The caller must reconcile before building the ChangeSet; base is re-checked against the current head here.
 */
export function authorizeChange(vault: Vault, changeSet: ChangeSet, ctx: AuthorizeOptions, config: PolicyConfig): void {
  const head = vault.headSeq()
  if (changeSet.base !== head) throw new EvolutionError('STALE', { base: changeSet.base, head })
  if (ctx.actor.kind === 'job' && ctx.skipJobDeny !== true) throw new EvolutionError('JOB_READ_ONLY', { actor: ctx.actor.id ?? '' })
  if (ctx.actor.kind === 'job' && ctx.isJobOutput !== true) throw new EvolutionError('JOB_READ_ONLY', { actor: ctx.actor.id ?? '' })
  if (ctx.actor.kind === 'model' && ctx.isChildOfRunningRun === true && changeSet.changes.length > 0) {
    throw new EvolutionError('JOB_READ_ONLY', { actor: ctx.actor.sessionId ?? ctx.actor.id ?? '' })
  }
  if (changeSet.changes.length > 1000) throw new EvolutionError('BUDGET_EXCEEDED', { changes: changeSet.changes.length, limit: 1000 })
  const before = vault.snapshot(changeSet.base).manifest
  let finalManifest: Manifest
  try {
    finalManifest = applyChanges(before, changeSet.changes)
  } catch (error) {
    if (error instanceof EvolutionError) throw error
    throw new EvolutionError('PLAN_INVALID', { reason: 'changes', detail: error instanceof Error ? error.message : String(error) })
  }
  checkProbeChanges(vault, changeSet, ctx, config)
  checkProtectionMatrix(vault, changeSet, ctx, config)
  assertNewContent(vault, changeSet, ctx, config, finalManifest)
}

export function shouldStageChange(changeSet: ChangeSet, ctx: AuthorizeOptions, config: PolicyConfig): boolean {
  if (ALWAYS_STAGED.has(changeSet.intent)) return true
  if (ctx.isJobOutput === true) return true
  if (ctx.actor.kind === 'model' || ctx.actor.kind === 'job') {
    if (changeSet.intent === 'skill.archive' || changeSet.intent === 'skill.delete') return true
    if (config.staging.modelWrites && KNOWLEDGE_INTENTS.test(changeSet.intent)) return true
  }
  return false
}

export function requiresConfirm(changeSet: ChangeSet, staged: boolean, ctx: AuthorizeOptions, config: PolicyConfig): boolean {
  if (staged || config.confirm.mode === 'auto') return false
  if (ctx.actor.kind !== 'model') return false
  return changeSet.intent === 'skill.create' || changeSet.intent === 'skill.archive' || changeSet.intent === 'skill.delete'
}
