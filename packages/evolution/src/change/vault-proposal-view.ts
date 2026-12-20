/** Legacy proposal/plan projection over E2 change sets for the build-time façade. */
import type { Actor as E2Actor, Entry, ProposalRecord } from '../shared/model.ts'
import { contentRowBytesBase64 } from '../shared/content.ts'
import type { Vault } from '../vault/vault.ts'
import type { LegacyPlanOp } from './legacy-txplan.ts'
import { memoryEventsFor } from './legacy-plan-convert.ts'
import { memoryProposalMetaOf, proposalMetaOf } from './proposal-meta.ts'
import type { LegacyActor, LegacyPlan, LegacyProposalView } from './vault-home.ts'

export function fromE2Actor(actor: E2Actor): LegacyActor {
  if (actor.kind === 'human') return { type: 'user', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.kind === 'system') return { type: 'system', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.kind === 'external') return { type: 'external', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.kind === 'job') return { type: 'agent', ...(actor.jobId === undefined && actor.id === undefined ? {} : { id: actor.jobId ?? actor.id }) }
  if (actor.kind === 'model' && actor.sessionId === undefined) return { type: 'agent', ...(actor.id === undefined ? {} : { id: actor.id }) }
  return { type: 'session', ...(actor.sessionId === undefined && actor.id === undefined ? {} : { id: actor.sessionId ?? actor.id }) }
}

function proposalPathKind(path: string): string {
  if (path.startsWith('markers/')) return 'marker'
  if (path.startsWith('skills/')) return path.split('/')[2] === 'SKILL.md' ? 'skill' : 'support'
  if (path.startsWith('memory/')) return 'memory'
  if (path.startsWith('archive/')) return 'archive'
  return 'support'
}

function proposalContent(vault: Vault, blob: string, kind: string): { readonly hash: string; readonly kind: string; readonly text?: string; readonly bytesBase64?: string } {
  const bytes = vault.readBlob(blob)
  if (bytes === null) return { hash: blob, kind }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { hash: blob, kind, text }
  } catch {
    return { hash: blob, kind, bytesBase64: contentRowBytesBase64({ text: null, bytes }) }
  }
}

function previewText(vault: Vault, blob: string | undefined): { text?: string; binary?: boolean } {
  if (blob === undefined) return {}
  const bytes = vault.readBlob(blob)
  if (bytes === null) return {}
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) } } catch { return { binary: true } }
}

const markerNames = [['.pinned', 'pinned'], ['.hermes-managed', 'managed'], ['.bundled', 'bundled'], ['.hub-installed', 'hubInstalled']] as const

function proposalPreview(vault: Vault, before: ReadonlyMap<string, Entry>, record: ProposalRecord): Array<Record<string, unknown>> {
  const files: Array<Record<string, unknown>> = []
  for (const change of record.changes) {
    if (change.op === 'put') {
      const old = before.get(change.path)?.blob
      const oldText = previewText(vault, old)
      const newText = previewText(vault, change.blob)
      files.push({
        path: change.path, kind: old !== undefined && old !== change.blob ? 'modified' : old !== undefined ? 'unchanged' : 'added',
        ...(old === undefined ? {} : { beforeHash: old, ...(oldText.text === undefined ? {} : { beforeText: oldText.text }) }),
        afterHash: change.blob, ...(newText.text === undefined ? {} : { afterText: newText.text }),
        ...(oldText.binary === true || newText.binary === true ? { binary: true } : {}),
      })
    } else if (change.op === 'delete') {
      const old = before.get(change.path)?.blob
      const oldText = previewText(vault, old)
      files.push({ path: change.path, kind: 'deleted', ...(old === undefined ? {} : { beforeHash: old, ...(oldText.text === undefined ? {} : { beforeText: oldText.text }) }), ...(oldText.binary === true ? { binary: true } : {}) })
    } else if (change.op === 'move') {
      const old = before.get(change.from)?.blob
      const oldText = previewText(vault, old)
      files.push({ path: change.from, kind: 'deleted', ...(old === undefined ? {} : { beforeHash: old, ...(oldText.text === undefined ? {} : { beforeText: oldText.text }) }), ...(oldText.binary === true ? { binary: true } : {}) })
      const blob = change.blob ?? old
      const newText = previewText(vault, blob)
      files.push({ path: change.to, kind: 'added', ...(blob === undefined ? {} : { afterHash: blob, ...(newText.text === undefined ? {} : { afterText: newText.text }) }), ...(newText.binary === true ? { binary: true } : {}) })
    } else if (change.op === 'setAttrs') {
      const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(change.path)
      if (match !== null) for (const [file, flag] of markerNames) {
        const was = before.get(change.path)?.attrs?.[flag] === true
        const now = change.attrs[flag] === true
        if (was !== now) files.push({ path: `markers/${match[1]!}/${file}`, kind: now ? 'added' : 'deleted' })
      }
    }
  }
  return files
}

export function proposalPlanView(vault: Vault, record: ProposalRecord): LegacyPlan | null {
  const meta = proposalMetaOf(record) ?? (record.intent === 'memory.write' ? memoryProposalMetaOf(record) : null)
  const before = new Map(vault.snapshot(record.base).manifest.entries.map((entry) => [entry.path, entry]))
  const ops: LegacyPlanOp[] = []
  const emptyHash = vault.io.hash(new Uint8Array())
  const hashText = (text: string): string => vault.io.hash(new TextEncoder().encode(text))
  const markerNames = [['.pinned', 'pinned'], ['.hermes-managed', 'managed'], ['.bundled', 'bundled'], ['.hub-installed', 'hubInstalled']] as const
  const addMarkerDiff = (skillId: string, beforeAttrs: Entry['attrs'], afterAttrs: Entry['attrs']): void => {
    for (const [file, flag] of markerNames) {
      const was = beforeAttrs?.[flag] === true
      const now = afterAttrs?.[flag] === true
      if (!was && !now) continue
      const path = `markers/${skillId}/${file}`
      if (now && !was) ops.push({ op: 'write', path, pathKind: 'marker', skillId, content: { hash: emptyHash, kind: 'marker', text: '' }, expectedBefore: null })
      else if (was && !now) ops.push({ op: 'delete', path, pathKind: 'marker', skillId, expectedBefore: emptyHash })
    }
  }
  const sidecarTexts = (dir: string, attrs: Entry['attrs']): Array<{ path: string; text: string }> => {
    if (attrs === undefined) return []
    const out: Array<{ path: string; text: string }> = [{ path: `archive/${dir}/.archive-name`, text: `${attrs.archiveName ?? dir}\n` }]
    if (attrs.archivedAt !== undefined || attrs.archiveReason !== undefined) {
      out.push({ path: `archive/${dir}/.archive-reason`, text: `${new Date(attrs.archivedAt ?? 0).toISOString()}: ${attrs.archiveReason ?? 'Archived'}\n` })
    }
    const markers = [attrs.pinned ? '.pinned' : null, attrs.hubInstalled ? '.hub-installed' : null, attrs.bundled ? '.bundled' : null, attrs.managed ? '.hermes-managed' : null].filter((name): name is string => name !== null).sort()
    if (markers.length > 0) out.push({ path: `archive/${dir}/.archive-markers`, text: `${markers.join('\n')}\n` })
    return out
  }
  const pushWrite = (path: string, blob: string): void => {
    const kind = proposalPathKind(path)
    ops.push({
      op: 'write', path, pathKind: kind, content: proposalContent(vault, blob, kind),
      expectedBefore: before.get(path)?.blob ?? null, mode: before.get(path)?.mode ?? 0o644,
    })
  }
  for (const change of record.changes) {
    if (change.op === 'put') {
      const kind = proposalPathKind(change.path)
      const old = before.get(change.path)
      ops.push({
        op: 'write', path: change.path, pathKind: kind, content: proposalContent(vault, change.blob, kind),
        expectedBefore: old?.blob ?? null, mode: old?.mode ?? 0o644,
        ...(change.path.startsWith('skills/') || change.path.startsWith('markers/') ? { skillId: change.path.split('/')[1] }
          : change.path.startsWith('archive/') ? { skillId: change.attrs?.archiveName ?? change.path.split('/')[1] } : {}),
      })
      const skillMatch = /^skills\/([^/]+)\/SKILL\.md$/.exec(change.path)
      if (skillMatch !== null) addMarkerDiff(skillMatch[1]!, old?.attrs, change.attrs)
      const archiveMatch = /^archive\/([^/]+)\/SKILL\.md$/.exec(change.path)
      if (archiveMatch !== null) {
        const dir = archiveMatch[1]!
        const id = change.attrs?.archiveName ?? dir
        for (const sidecar of sidecarTexts(dir, change.attrs)) {
          ops.push({ op: 'write', path: sidecar.path, pathKind: 'archive', skillId: id, content: { hash: hashText(sidecar.text), kind: 'archive', text: sidecar.text }, expectedBefore: null })
        }
      }
    }
    else if (change.op === 'delete') {
      const old = before.get(change.path)
      ops.push({
        op: 'delete', path: change.path, pathKind: proposalPathKind(change.path), expectedBefore: old?.blob ?? null,
        ...(change.path.startsWith('skills/') || change.path.startsWith('markers/') ? { skillId: change.path.split('/')[1] }
          : change.path.startsWith('archive/') ? { skillId: old?.attrs?.archiveName ?? change.path.split('/')[1] } : {}),
      })
      const skillMatch = /^skills\/([^/]+)\/SKILL\.md$/.exec(change.path)
      if (skillMatch !== null) addMarkerDiff(skillMatch[1]!, old?.attrs, undefined)
      const archiveMatch = /^archive\/([^/]+)\/SKILL\.md$/.exec(change.path)
      if (archiveMatch !== null) {
        for (const sidecar of sidecarTexts(archiveMatch[1]!, old?.attrs)) {
          ops.push({ op: 'delete', path: sidecar.path, pathKind: 'archive', skillId: old?.attrs?.archiveName ?? archiveMatch[1] ?? '', expectedBefore: hashText(sidecar.text) })
        }
      }
    }
    else if (change.op === 'move') {
      ops.push({ op: 'delete', path: change.from, pathKind: proposalPathKind(change.from), expectedBefore: before.get(change.from)?.blob ?? null })
      const blob = change.blob ?? before.get(change.from)?.blob
      if (blob !== undefined) pushWrite(change.to, blob)
    } else if (change.op === 'setAttrs') {
      const skillMatch = /^skills\/([^/]+)\/SKILL\.md$/.exec(change.path)
      const old = before.get(change.path)
      if (skillMatch !== null) {
        const skillId = skillMatch[1]!
        addMarkerDiff(skillId, old?.attrs, change.attrs)
      }
    }
  }
  const planMeta = meta?.meta === undefined ? undefined : { ...meta.meta }
  const events = meta?.events !== undefined
    ? meta.events.map((event) => ({ type: event.type, payload: event.payload }))
    : record.intent === 'memory.write'
      ? memoryEventsFor(vault, record.base, record.changes).map((event) => ({ type: 'memory.changed', payload: event.payload }))
      : []
  const policy = meta === null
    ? { requiresApproval: false }
    : { requiresApproval: meta.policy.requiresApproval, ...(meta.policy.pendingOnly === true ? { pendingOnly: true } : {}), reasons: [...meta.policy.reasons] }
  return {
    kind: record.intent, actor: fromE2Actor(record.actor), title: meta?.title ?? record.summary, rationale: meta?.rationale ?? record.reason ?? '',
    baseRevision: record.base, inputs: (meta?.inputs === undefined ? [] : [...meta.inputs]) as NonNullable<LegacyPlan['inputs']>, ops, events, preview: { files: proposalPreview(vault, before, record) }, policy,
    ...(planMeta === undefined ? {} : { meta: planMeta }), ...(meta?.summary === undefined ? {} : { summary: meta.summary }),
  }
}

export function proposalViewFor(vault: Vault, record: ProposalRecord): LegacyProposalView {
  const status: LegacyProposalView['status'] = record.state === 'approved' ? 'applied'
    : record.state === 'superseded' ? 'stale'
      : record.state === 'expired' ? 'rejected'
        : record.state
  return {
    proposalId: record.id, kind: record.intent, status, applicable: true,
    plan: record.state === 'rejected' || record.state === 'cancelled' || record.state === 'expired' ? null : proposalPlanView(vault, record), baseRevision: record.base,
    reportArtifactId: null, runId: null, createdBy: fromE2Actor(record.actor), createdAt: record.createdAt, expiresAt: record.expiresAt ?? null,
    decidedBy: record.decidedBy === undefined ? null : fromE2Actor(record.decidedBy), decidedAt: record.decidedAt ?? null,
    appliedTx: record.commitId ?? null, reason: record.state === 'rejected' ? (record.decidedReason === 'ttl_expired' ? 'ttl_expired' : 'rejected') : record.state === 'cancelled' ? 'cancelled' : record.state === 'superseded' ? 'stale' : record.state === 'expired' ? 'ttl_expired' : null,
  }
}
