import { utf8 } from '../shared/codec.ts'
import type { StoredEditRound } from '../shared/contract.ts'
import { isEventType } from '../shared/events.ts'
import type { CommitRecord, Entry, EventRecord } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'
import type { CommitHeader } from '../vault/store.ts'
import { fromE2Actor, proposalViewFor } from './vault-proposal-view.ts'
import { getLegacyRun, listLegacyRuns } from './vault-run.ts'
import type { LegacyActor, LegacyProposalView } from './vault-home.ts'

interface PathHistory {
  readonly head: number
  readonly revs: Map<string, { rev: number; id: string | null }>
  readonly departedArchive: Array<{ path: string; txId: string; rev: number }>
}

/** Read-only path projection derived from append-only commits; valid for one vault head. */
const pathHistoryByVault = new WeakMap<Vault, PathHistory>()

function pathKindOf(kind: string): string {
  if (kind === 'skill-doc') return 'skill'
  if (kind === 'support') return 'support'
  if (kind === 'memory') return 'memory'
  if (kind === 'archive-doc' || kind === 'archive-support') return 'archive'
  return 'skill'
}

function skillIdOfPath(path: string, kind: string): string | null {
  if (kind !== 'skill' && kind !== 'support' && kind !== 'archive') return null
  return path.split('/')[1] ?? null
}

function archiveMetaTexts(entry: Entry): Array<[string, string]> {
  if (entry.kind !== 'archive-doc' || entry.attrs === undefined) return []
  const dir = skillIdOfPath(entry.path, 'archive')
  if (dir === null) return []
  const out: Array<[string, string]> = [['.archive-name', `${entry.attrs.archiveName ?? dir}\n`]]
  if (entry.attrs.archivedAt !== undefined || entry.attrs.archiveReason !== undefined) {
    out.push(['.archive-reason', `${new Date(entry.attrs.archivedAt ?? 0).toISOString()}: ${entry.attrs.archiveReason ?? 'Archived'}\n`])
  }
  const markers = [entry.attrs.pinned ? '.pinned' : null, entry.attrs.bundled ? '.bundled' : null, entry.attrs.hubInstalled ? '.hub-installed' : null, entry.attrs.managed ? '.hermes-managed' : null]
    .filter((name): name is string => name !== null).sort()
  if (markers.length > 0) out.push(['.archive-markers', markers.join('\n') + '\n'])
  return out
}

function projectLegacyEvents(event: EventRecord): Array<{ seq: number; txId: string; type: string; actor: LegacyActor; at: number; payload: Record<string, unknown> }> {
  const base = { seq: event.seq, txId: event.commitId ?? event.kind, actor: fromE2Actor(event.actor), at: event.at }
  const payload = event.payload
  if (typeof payload.legacyEventType === 'string' && isEventType(payload.legacyEventType)) {
    const original = typeof payload.legacyPayload === 'object' && payload.legacyPayload !== null && !Array.isArray(payload.legacyPayload)
      ? payload.legacyPayload as Record<string, unknown> : payload
    return [{ ...base, type: payload.legacyEventType, payload: original }]
  }
  if (event.kind === 'memory.write') {
    const type = typeof payload.eventType === 'string' && isEventType(payload.eventType) ? payload.eventType : 'memory.changed'
    return [{ ...base, type, payload }]
  }
  if (event.kind === 'feedback') {
    if (typeof payload.feedbackId === 'string' || typeof payload.problem === 'string') return [{ ...base, type: 'feedback.recorded', payload }]
    const ratingRaw = payload.rating
    const rating = ratingRaw === 1 || ratingRaw === 'positive' ? 'positive' : ratingRaw === -1 || ratingRaw === 'negative' ? 'negative' : null
    const target = typeof payload.skillId === 'string' ? payload.skillId : typeof payload.target === 'string' ? payload.target : null
    if (rating === null || target === null) return []
    return [{
      ...base, type: 'legacy.record',
      payload: { legacyType: 'feedback', kind: 'skill', target, rating, ...(typeof payload.note === 'string' ? { note: payload.note } : {}), at: typeof payload.at === 'number' ? payload.at : event.at },
    }]
  }
  const mapped: Record<string, string> = {
    'proposal.staged': 'proposal.created', 'proposal.approved': 'proposal.applied', 'proposal.rejected': 'proposal.rejected',
    'proposal.cancelled': 'proposal.cancelled', 'proposal.superseded': 'proposal.stale', 'proposal.expired': 'proposal.stale',
    'external.adopted': 'external.import', 'external.protected': 'external.issue', 'skill.write': 'skill.changed',
  }
  const type = mapped[event.kind] ?? event.kind
  if (!isEventType(type)) return []
  if (type === 'run.finished') {
    const status = payload.status === 'completed' ? 'succeeded' : payload.status === 'aborted' ? 'cancelled' : payload.status
    return [{ ...base, type, payload: { ...payload, status } }]
  }
  return [{ ...base, type, payload }]
}

/** Read projection over one Vault snapshot. Only methods called by the legacy read services are present. */
export class VaultHomeReader {
  readonly #vault: Vault
  readonly #snapshot: ReturnType<Vault['snapshot']>
  readonly #synthetic = new Map<string, string>()
  #history: PathHistory | undefined
  #proposalByCommit: Map<string, string> | undefined
  constructor(vault: Vault, snapshot: ReturnType<Vault['snapshot']>) {
    this.#vault = vault
    this.#snapshot = snapshot
    for (const entry of snapshot.manifest.entries) {
      for (const [, text] of archiveMetaTexts(entry)) this.#synthetic.set(vault.io.hash(utf8(text)), text)
    }
    this.#synthetic.set(vault.io.hash(utf8('')), '')
  }
  revision(): number { return this.#vault.db.revision() }
  contentRevision(): number { return this.#snapshot.seq }
  #snapshotRevision(): number { return this.#snapshot.seq === 0 ? 0 : this.#vault.db.getCommitGlobalRev(this.#snapshot.seq) }
  #pathRecord(entry: { path: string; kind: string; blob: string; mode?: number; attrs?: Entry['attrs'] }): Record<string, unknown> {
    const kind = pathKindOf(entry.kind)
    let skillId = skillIdOfPath(entry.path, kind)
    if (entry.kind === 'archive-doc') skillId = entry.attrs?.archiveName ?? skillId
    else if (entry.kind === 'archive-support') {
      const dir = entry.path.split('/')[1]
      const doc = this.#snapshot.manifest.entries.find((item) => item.path === `archive/${dir}/SKILL.md`)
      skillId = entry.attrs?.archiveName ?? doc?.attrs?.archiveName ?? dir ?? skillId
    }
    const info = this.#pathInfo(entry.path)
    return { path: entry.path, kind, skillId, contentHash: entry.blob, materializedHash: null, diskSize: null, diskMtimeMs: null, mode: entry.mode ?? 0o644, deleted: false, updatedTx: info.id, updatedRev: info.rev }
  }
  #pathHistory(): PathHistory {
    if (this.#history !== undefined) return this.#history
    const head = this.#vault.headSeq()
    const cached = pathHistoryByVault.get(this.#vault)
    if (cached !== undefined && cached.head === head) {
      this.#history = cached
      return cached
    }
    const revs = new Map<string, { rev: number; id: string | null }>()
    const departedArchive: Array<{ path: string; txId: string; rev: number }> = []
    const departed = new Set<string>()
    for (const commit of this.#vault.db.listCommitChanges(Number.MAX_SAFE_INTEGER)) {
      for (const change of commit.changes) {
        const info = { rev: commit.rev, id: commit.id }
        const keepNewest = (path: string): void => { if (!revs.has(path)) revs.set(path, info) }
        if (change.op === 'put') keepNewest(change.path)
        else if (change.op === 'delete') keepNewest(change.path)
        else if (change.op === 'move') { keepNewest(change.from); keepNewest(change.to) }
        const left = change.op === 'delete' ? change.path : change.op === 'move' ? change.from : null
        if (left !== null && left.startsWith('archive/') && !departed.has(left)) {
          departed.add(left)
          departedArchive.push({ path: left, txId: commit.id, rev: commit.rev })
        }
      }
    }
    const built: PathHistory = { head, revs, departedArchive }
    pathHistoryByVault.set(this.#vault, built)
    this.#history = built
    return built
  }
  #pathInfo(path: string): { rev: number; id: string | null } {
    return this.#pathHistory().revs.get(path) ?? { rev: this.#snapshotRevision(), id: null }
  }
  #markerRecords(): Array<Record<string, unknown>> {
    const markers: Array<Record<string, unknown>> = []
    for (const entry of this.#snapshot.manifest.entries) {
      if (entry.kind !== 'skill-doc' || entry.attrs === undefined) continue
      const skillId = skillIdOfPath(entry.path, 'skill')
      if (skillId === null) continue
      for (const [file, flag] of [['.pinned', 'pinned'], ['.hermes-managed', 'managed'], ['.bundled', 'bundled'], ['.hub-installed', 'hubInstalled']] as const) {
        if (entry.attrs[flag] !== true) continue
        markers.push({
          path: `markers/${skillId}/${file}`, kind: 'marker', skillId, contentHash: this.#vault.io.hash(utf8('')),
          materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: null, updatedRev: this.#snapshotRevision(),
        })
      }
    }
    const seen = new Set(markers.map((row) => String(row.path)))
    for (const [key, value] of Object.entries(this.listMeta('legacy.marker/'))) {
      if (value !== '1') continue
      const [skillId, file] = key.slice('legacy.marker/'.length).split('/')
      if (skillId === undefined || file === undefined) continue
      const path = `markers/${skillId}/${file}`
      if (seen.has(path)) continue
      markers.push({
        path, kind: 'marker', skillId, contentHash: this.#vault.io.hash(utf8('')),
        materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: null, updatedRev: this.#snapshotRevision(),
      })
    }
    return markers
  }
  #archiveMetaRecords(): Array<Record<string, unknown>> {
    const rows: Array<Record<string, unknown>> = []
    for (const entry of this.#snapshot.manifest.entries) {
      if (entry.kind !== 'archive-doc' || entry.attrs === undefined) continue
      const id = skillIdOfPath(entry.path, 'archive')
      if (id === null) continue
      const prefix = `archive/${id}/`
      const skillId = entry.attrs.archiveName ?? id
      const info = this.#pathInfo(entry.path)
      for (const [file, text] of archiveMetaTexts(entry)) {
        rows.push({
          path: `${prefix}${file}`, kind: 'archive', skillId, contentHash: this.#vault.io.hash(utf8(text)),
          materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: info.id, updatedRev: info.rev,
        })
      }
    }
    return rows
  }
  getPath(path: string): Record<string, unknown> | null {
    if (path.startsWith('markers/')) return this.#markerRecords().find((item) => item.path === path) ?? null
    const entry = this.#snapshot.manifest.entries.find((item) => item.path === path)
    if (entry !== undefined) return this.#pathRecord(entry)
    if (path.startsWith('archive/')) return this.#archiveMetaRecords().find((item) => item.path === path) ?? null
    return null
  }
  listPaths(query: { prefix?: string; kind?: string; skillId?: string; includeDeleted?: boolean } = {}): Array<Record<string, unknown>> {
    const rows = this.#snapshot.manifest.entries
      .map((entry) => this.#pathRecord(entry))
      .concat(query.kind === undefined || query.kind === 'marker' ? this.#markerRecords() : [])
      .concat(query.kind === undefined || query.kind === 'archive' ? this.#archiveMetaRecords() : [])
    if (query.includeDeleted === true) {
      const current = new Set(rows.map((row) => String(row.path)))
      for (const gone of this.#pathHistory().departedArchive) {
        if (current.has(gone.path)) continue
        rows.push({ path: gone.path, kind: 'archive', skillId: gone.path.split('/')[1] ?? null, contentHash: null, materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: true, updatedTx: gone.txId, updatedRev: gone.rev })
      }
    }
    return rows
      .filter((row) => query.prefix === undefined || String(row.path).startsWith(query.prefix))
      .filter((row) => query.kind === undefined || row.kind === query.kind)
      .filter((row) => query.skillId === undefined || row.skillId === query.skillId)
      .sort((left, right) => { const a = String(left.path), b = String(right.path); return a < b ? -1 : a > b ? 1 : 0 })
  }
  getContent(hash: string): Record<string, unknown> | null {
    const synthetic = this.#synthetic.get(hash)
    if (synthetic !== undefined) return { hash, kind: 'archive', text: synthetic, bytes: utf8(synthetic), size: utf8(synthetic).length, createdAt: 0 }
    const bytes = this.#vault.readBlob(hash)
    if (bytes === null) return null
    let text: string | null = null
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      text = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(decoded) ? null : decoded
    } catch { text = null }
    return { hash, kind: 'blob', text, bytes, size: bytes.length, createdAt: 0 }
  }
  getUsage(query: { prefix?: string } = {}): Array<Record<string, unknown>> {
    return this.#vault.db.listUsageState(query.prefix)
  }
  getMeta(key: string): string | null {
    return this.#vault.db.getProjectedMeta(key)
  }
  listMeta(prefix?: string): Record<string, string> {
    return this.#vault.db.listProjectedMeta(prefix)
  }
  #artifactProjection(): Map<string, Record<string, unknown>> {
    return new Map(this.#vault.db.listArtifactStates().map((record) => [String(record.id), record]))
  }
  getArtifact(id: string): Record<string, unknown> | null {
    return this.#artifactProjection().get(id) ?? null
  }
  listArtifacts(query: { kind?: string; limit?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, query.limit ?? 100))
    return [...this.#artifactProjection().values()]
      .filter((artifact) => query.kind === undefined || artifact.kind === query.kind)
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt) || String(b.id).localeCompare(String(a.id)))
      .slice(0, limit)
  }
  #txRecord(commit: CommitRecord | CommitHeader): Record<string, unknown> {
    if (this.#proposalByCommit === undefined) {
      const map = new Map<string, string>()
      for (const proposal of this.#vault.listProposals()) if (proposal.commitId !== undefined && !map.has(proposal.commitId)) map.set(proposal.commitId, proposal.id)
      this.#proposalByCommit = map
    }
    const proposalId = this.#proposalByCommit.get(commit.id) ?? null
    const legacy = 'legacyMeta' in commit ? commit.legacyMeta : this.#vault.db.getTxMeta(commit.id)
    const rev = 'rev' in commit ? commit.rev : this.#vault.db.getCommitGlobalRev(commit.seq)
    const baseRevision = 'baseRevision' in commit ? commit.baseRevision : commit.parentSeq === null ? 0 : this.#vault.db.getCommitGlobalRev(commit.parentSeq)
    return {
      txId: commit.id, class: 'A', kind: commit.intent, actor: fromE2Actor(commit.actor), at: commit.createdAt,
      baseRevision, rev,
      result: { title: commit.summary, summary: commit.summary, ...(commit.reason === undefined ? {} : { reason: commit.reason }) },
      proposalId, runId: typeof legacy?.runId === 'string' ? legacy.runId : null, undoOf: typeof legacy?.undoOf === 'string' ? legacy.undoOf : null, migrationRef: null,
      ...(typeof legacy?.editRound === 'object' && legacy.editRound !== null && !Array.isArray(legacy.editRound) ? { editRound: legacy.editRound as StoredEditRound } : {}),
    }
  }
  getTx(txId: string): Record<string, unknown> | null {
    const commit = this.#vault.db.getCommitById(txId)
    if (commit !== null) return this.#txRecord(commit)
    return this.#stateTxRecords().find((record) => record.txId === txId) ?? null
  }
  #stateTxRecords(): Array<Record<string, unknown>> {
    return this.#vault.db.listStateTxRecords()
  }
  listTx(query: { class?: 'A' | 'B'; kind?: string; runId?: string; limit?: number; beforeRev?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, query.limit ?? 100))
    const aLimit = query.class === 'A' && query.runId === undefined ? limit : Number.MAX_SAFE_INTEGER
    const a = query.class === 'B' ? [] : this.#vault.db.listCommitHeaders(aLimit,
      query.kind === undefined && query.beforeRev === undefined ? undefined : { ...(query.kind === undefined ? {} : { intent: query.kind }), ...(query.beforeRev === undefined ? {} : { beforeRev: query.beforeRev }) })
      .map((commit) => this.#txRecord(commit))
    const b = query.class === 'A' ? [] : this.#stateTxRecords()
    return [...a, ...b]
      .filter((record) => query.kind === undefined || record.kind === query.kind)
      .filter((record) => query.runId === undefined || record.runId === query.runId)
      .filter((record) => query.beforeRev === undefined || Number(record.rev) < query.beforeRev)
      .sort((left, right) => Number(right.rev) - Number(left.rev))
      .slice(0, limit)
  }
  listTxOps(txId: string): Array<Record<string, unknown>> {
    const commit = this.#vault.db.getCommitById(txId)
    if (commit === null) return []
    const beforeEntries = new Map((commit.parentSeq === null ? [] : this.#vault.snapshot(commit.parentSeq).manifest.entries).map((entry) => [entry.path, entry]))
    const afterEntries = new Map(commit.manifest.entries.map((entry) => [entry.path, entry]))
    const ops: Array<Record<string, unknown>> = []
    const push = (op: 'write' | 'delete', path: string, beforeHash: string | null, afterHash: string | null, beforeMode = 0o644, afterMode = 0o644): void => {
      ops.push({ txId: commit.id, seq: ops.length + 1, op, path, beforeHash, afterHash, beforeMode, afterMode })
    }
    for (const change of commit.changes) {
      if (change.op === 'put') {
        const before = beforeEntries.get(change.path); const after = afterEntries.get(change.path)
        push('write', change.path, before?.blob ?? null, change.blob, before?.mode ?? 0o644, after?.mode ?? 0o644)
      } else if (change.op === 'delete') push('delete', change.path, beforeEntries.get(change.path)?.blob ?? null, null, beforeEntries.get(change.path)?.mode ?? 0o644, 0o644)
      else if (change.op === 'move') {
        push('delete', change.from, beforeEntries.get(change.from)?.blob ?? null, null, beforeEntries.get(change.from)?.mode ?? 0o644, 0o644)
        push('write', change.to, beforeEntries.get(change.to)?.blob ?? null, afterEntries.get(change.to)?.blob ?? null, beforeEntries.get(change.to)?.mode ?? 0o644, afterEntries.get(change.to)?.mode ?? 0o644)
      }
    }
    const emptyHash = this.#vault.io.hash(new Uint8Array())
    const markerFiles = [['.pinned', 'pinned'], ['.hermes-managed', 'managed'], ['.bundled', 'bundled'], ['.hub-installed', 'hubInstalled']] as const
    const addMarkers = (skillId: string, beforeAttrs: Entry['attrs'], afterAttrs: Entry['attrs']): void => {
      for (const [file, flag] of markerFiles) {
        const was = beforeAttrs?.[flag] === true
        const now = afterAttrs?.[flag] === true
        if (was === now) continue
        const path = `markers/${skillId}/${file}`
        if (now) push('write', path, null, emptyHash)
        else push('delete', path, emptyHash, null)
      }
    }
    for (const change of commit.changes) {
      const path = change.op === 'move' ? change.to : change.path
      const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)
      if (match === null) continue
      const beforeAttrs = change.op === 'move' ? beforeEntries.get(change.from)?.attrs : beforeEntries.get(change.path)?.attrs
      const afterAttrs = change.op === 'delete' ? undefined : afterEntries.get(path)?.attrs
      addMarkers(match[1]!, beforeAttrs, afterAttrs)
    }
    return ops
  }
  getProposal(id: string): LegacyProposalView | null {
    const record = this.#vault.getProposal(id)
    return record === null ? null : proposalViewFor(this.#vault, record)
  }
  listEvents(query: { types?: string[]; sinceSeq?: number; untilSeq?: number; legacyType?: string; limit?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, query.limit ?? 200))
    const matches = (event: ReturnType<typeof projectLegacyEvents>[number]): boolean => {
      if (query.types !== undefined && query.types.length > 0 && !query.types.includes(event.type)) return false
      if (query.sinceSeq !== undefined && event.seq <= query.sinceSeq) return false
      if (query.untilSeq !== undefined && event.seq >= query.untilSeq) return false
      if (query.legacyType !== undefined && event.payload.legacyType !== query.legacyType) return false
      return true
    }
    const carried: Array<ReturnType<typeof projectLegacyEvents>[number]> = []
    let before = query.untilSeq
    for (;;) {
      const raw = this.#vault.listEvents({
        limit: 5000,
        ...(query.sinceSeq === undefined ? {} : { sinceSeq: query.sinceSeq }),
        ...(before === undefined ? {} : { untilSeq: before }),
      })
      if (raw.length === 0) break
      const page = raw.flatMap(projectLegacyEvents).filter(matches)
      carried.unshift(...page)
      if (carried.length >= limit || raw.length < 5000) break
      const next = raw[0]!.seq
      if (before !== undefined && next >= before) break
      before = next
    }
    return carried.slice(-limit)
  }
  listProposals(query: { status?: LegacyProposalView['status']; kind?: string; limit?: number } = {}): LegacyProposalView[] {
    const state = query.status === 'applied' ? 'approved' : query.status === 'stale' ? 'superseded' : query.status
    const rows = this.#vault.listProposals(state as never).filter((record) => query.kind === undefined || record.intent === query.kind)
    return rows.map((record) => proposalViewFor(this.#vault, record)).sort((a, b) => b.createdAt - a.createdAt).slice(0, query.limit ?? 100)
  }
  quickStats(): Record<string, number> {
    return {
      revision: this.revision(),
      skills: this.#snapshot.manifest.entries.filter((entry) => entry.kind === 'skill-doc').length,
      paths: this.#snapshot.manifest.entries.length,
      deletedPaths: 0,
      pendingProposals: this.#vault.listProposals('pending').length,
      runningRuns: this.#vault.db.listRuns(1_000_000).filter((run) => run.status === 'running').length,
      dirty: this.#vault.materializedSeq() < this.#vault.headSeq() ? 1 : 0,
      events: this.#vault.db.countEvents(),
    }
  }
  getRun(runId: string): Record<string, unknown> | null { return getLegacyRun(this.#vault, runId) as Record<string, unknown> | null }
  listRuns(query: { kind?: string; key?: string; status?: string; limit?: number } = {}): Array<Record<string, unknown>> {
    return listLegacyRuns(this.#vault, query) as unknown as Array<Record<string, unknown>>
  }
}
