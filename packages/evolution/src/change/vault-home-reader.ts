import { utf8 } from '../shared/codec.ts'
import { isEventType } from '../shared/events.ts'
import type { CommitRecord, Entry, EventRecord } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'
import { fromE2Actor, proposalViewFor } from './vault-proposal-view.ts'
import { getLegacyRun, listLegacyRuns } from './vault-run.ts'
import type { LegacyActor, LegacyProposalView } from './vault-home.ts'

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
  #revs: Map<string, { seq: number; id: string | null }> | undefined
  #commitMeta: Map<string, Record<string, unknown>> | undefined
  constructor(vault: Vault, snapshot: ReturnType<Vault['snapshot']>) {
    this.#vault = vault
    this.#snapshot = snapshot
    for (const entry of snapshot.manifest.entries) {
      for (const [, text] of archiveMetaTexts(entry)) this.#synthetic.set(vault.io.hash(utf8(text)), text)
    }
    this.#synthetic.set(vault.io.hash(utf8('')), '')
  }
  revision(): number { return this.#snapshot.seq + this.#vault.db.queryEvents({ kinds: ['legacy.state.tx'], limit: 5000 }).length }
  contentRevision(): number { return this.#snapshot.seq }
  #pathRecord(entry: { path: string; kind: string; blob: string; attrs?: Entry['attrs'] }): Record<string, unknown> {
    const kind = pathKindOf(entry.kind)
    let skillId = skillIdOfPath(entry.path, kind)
    if (entry.kind === 'archive-doc') skillId = entry.attrs?.archiveName ?? skillId
    else if (entry.kind === 'archive-support') {
      const dir = entry.path.split('/')[1]
      const doc = this.#snapshot.manifest.entries.find((item) => item.path === `archive/${dir}/SKILL.md`)
      skillId = entry.attrs?.archiveName ?? doc?.attrs?.archiveName ?? dir ?? skillId
    }
    const info = entry.kind === 'archive-doc' || entry.kind === 'archive-support' ? this.#pathInfo(entry.path) : { seq: this.#snapshot.seq, id: null }
    return { path: entry.path, kind, skillId, contentHash: entry.blob, materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: info.id, updatedRev: info.seq }
  }
  #pathInfo(path: string): { seq: number; id: string | null } {
    if (this.#revs === undefined) {
      const revs = new Map<string, { seq: number; id: string | null }>()
      for (const commit of this.#vault.db.listCommits(100000)) {
        for (const change of commit.changes) {
          const info = { seq: commit.seq, id: commit.id }
          if (change.op === 'put') revs.set(change.path, info)
          else if (change.op === 'delete') revs.set(change.path, info)
          else if (change.op === 'move') { revs.set(change.from, info); revs.set(change.to, info) }
        }
      }
      this.#revs = revs
    }
    return this.#revs.get(path) ?? { seq: this.#snapshot.seq, id: null }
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
          materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: null, updatedRev: this.#snapshot.seq,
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
        materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: null, updatedRev: this.#snapshot.seq,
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
          materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: false, updatedTx: info.id, updatedRev: info.seq,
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
      const seen = new Set<string>()
      for (const commit of this.#vault.db.listCommits(100000)) {
        for (const change of commit.changes) {
          const path = change.op === 'delete' ? change.path : change.op === 'move' ? change.from : null
          if (path === null || !path.startsWith('archive/') || current.has(path) || seen.has(path)) continue
          seen.add(path)
          rows.push({ path, kind: 'archive', skillId: path.split('/')[1] ?? null, contentHash: null, materializedHash: null, diskSize: null, diskMtimeMs: null, mode: 0o644, deleted: true, updatedTx: commit.id, updatedRev: commit.seq })
        }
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
    const latest = new Map<string, Record<string, unknown>>()
    for (const event of this.#vault.db.queryEvents({ kinds: ['usage.recorded'], limit: 5000 })) {
      const p = event.payload
      if (typeof p.key !== 'string' || typeof p.window !== 'string') continue
      latest.set(`${p.key}\u0000${p.window}`, {
        key: p.key, window: p.window, count: typeof p.count === 'number' ? p.count : 0, meta: p.meta ?? null,
        updatedTx: typeof p.updatedTx === 'string' ? p.updatedTx : null,
        updatedRev: typeof p.updatedRev === 'number' ? p.updatedRev : null,
      })
    }
    return [...latest.values()]
      .filter((row) => query.prefix === undefined || String(row.key).startsWith(query.prefix))
      .sort((a, b) => `${a.key}\u0000${a.window}`.localeCompare(`${b.key}\u0000${b.window}`))
  }
  getMeta(key: string): string | null {
    let value: string | null = null
    for (const event of this.#vault.db.queryEvents({ kinds: ['meta.recorded'], limit: 5000 })) {
      if (event.payload.key === key) value = typeof event.payload.value === 'string' ? event.payload.value : null
    }
    return value
  }
  listMeta(prefix?: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const event of this.#vault.db.queryEvents({ kinds: ['meta.recorded'], limit: 5000 })) {
      if (typeof event.payload.key !== 'string') continue
      if (typeof event.payload.value === 'string') out[event.payload.key] = event.payload.value
      else if (event.payload.value === null) delete out[event.payload.key]
    }
    return Object.fromEntries(Object.entries(out).filter(([key]) => prefix === undefined || key.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  }
  #artifactProjection(): Map<string, Record<string, unknown>> {
    const out = new Map<string, Record<string, unknown>>()
    for (const event of this.#vault.db.queryEvents({ kinds: ['artifact.recorded'], limit: 5000 })) {
      const p = event.payload
      if (typeof p.artifactId !== 'string' || typeof p.artifactKind !== 'string' || typeof p.contentHash !== 'string') continue
      out.set(p.artifactId, {
        id: p.artifactId, kind: p.artifactKind, contentHash: p.contentHash,
        createdAt: typeof p.createdAt === 'number' ? p.createdAt : event.at, meta: p.meta ?? null,
      })
    }
    return out
  }
  getArtifact(id: string): Record<string, unknown> | null {
    return this.#artifactProjection().get(id) ?? null
  }
  listArtifacts(query: { kind?: string; limit?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.max(1, Math.min(500, query.limit ?? 100))
    return [...this.#artifactProjection().values()]
      .filter((artifact) => query.kind === undefined || artifact.kind === query.kind)
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt) || String(b.id).localeCompare(String(a.id)))
      .slice(0, limit)
  }
  #txRecord(commit: CommitRecord): Record<string, unknown> {
    const proposalId = this.#vault.listProposals().find((proposal) => proposal.commitId === commit.id)?.id ?? null
    if (this.#commitMeta === undefined) {
      const meta = new Map<string, Record<string, unknown>>()
      for (const event of this.#vault.db.queryEvents({ kinds: ['legacy.tx.meta'], limit: 5000 })) if (event.commitId !== undefined) meta.set(event.commitId, event.payload)
      this.#commitMeta = meta
    }
    const legacy = this.#commitMeta.get(commit.id)
    return {
      txId: commit.id, class: 'A', kind: commit.intent, actor: fromE2Actor(commit.actor), at: commit.createdAt,
    baseRevision: (commit.parentSeq ?? 0) * 2, rev: commit.seq * 2 - 1,
      result: { title: commit.summary, summary: commit.summary, ...(commit.reason === undefined ? {} : { reason: commit.reason }) },
      proposalId, runId: typeof legacy?.runId === 'string' ? legacy.runId : null, undoOf: typeof legacy?.undoOf === 'string' ? legacy.undoOf : null, migrationRef: null,
    }
  }
  getTx(txId: string): Record<string, unknown> | null {
    const commit = this.#vault.db.getCommitById(txId)
    if (commit !== null) return this.#txRecord(commit)
    return this.#stateTxRecords().find((record) => record.txId === txId) ?? null
  }
  #stateTxRecords(): Array<Record<string, unknown>> {
    return this.#vault.db.queryEvents({ kinds: ['legacy.state.tx'], limit: 5000 }).map((event) => {
      const p = event.payload
      return {
        txId: p.txId, class: 'B', kind: p.kind, actor: p.actor, at: p.at, baseRevision: 0, rev: p.rev,
        result: p.result ?? {}, proposalId: null, runId: p.runId ?? null, undoOf: null, migrationRef: null,
      }
    })
  }
  listTx(query: { class?: 'A' | 'B'; kind?: string; runId?: string; limit?: number; beforeRev?: number } = {}): Array<Record<string, unknown>> {
    const limit = Math.max(1, Math.min(100_000, query.limit ?? 100))
    const a = this.#vault.history(100_000).map((commit) => this.#txRecord(commit))
    const b = this.#stateTxRecords()
    const rows = query.class === 'A' ? a : query.class === 'B' ? b : [...a, ...b].sort((left, right) => Number(right.rev) - Number(left.rev))
    return rows
      .filter((record) => query.kind === undefined || record.kind === query.kind)
      .filter((record) => query.runId === undefined || record.runId === query.runId)
      .filter((record) => query.beforeRev === undefined || (record.class === 'A' ? Math.floor((Number(record.rev) + 1) / 2) < query.beforeRev : Number(record.rev) < query.beforeRev))
      .slice(0, limit)
  }
  listTxOps(txId: string): Array<Record<string, unknown>> {
    const commit = this.#vault.db.getCommitById(txId)
    if (commit === null) return []
    const beforeEntries = new Map((commit.parentSeq === null ? [] : this.#vault.snapshot(commit.parentSeq).manifest.entries).map((entry) => [entry.path, entry]))
    const afterEntries = new Map(commit.manifest.entries.map((entry) => [entry.path, entry]))
    const ops: Array<Record<string, unknown>> = []
    const push = (op: 'write' | 'delete', path: string, beforeHash: string | null, afterHash: string | null): void => {
      ops.push({ txId: commit.id, seq: ops.length + 1, op, path, beforeHash, afterHash, beforeMode: 0o644, afterMode: 0o644 })
    }
    for (const change of commit.changes) {
      if (change.op === 'put') push('write', change.path, beforeEntries.get(change.path)?.blob ?? null, change.blob)
      else if (change.op === 'delete') push('delete', change.path, beforeEntries.get(change.path)?.blob ?? null, null)
      else if (change.op === 'move') {
        push('delete', change.from, beforeEntries.get(change.from)?.blob ?? null, null)
        push('write', change.to, beforeEntries.get(change.to)?.blob ?? null, afterEntries.get(change.to)?.blob ?? null)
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
    const limit = Math.max(1, Math.min(5000, query.limit ?? 200))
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
      revision: this.#vault.headSeq(),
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
