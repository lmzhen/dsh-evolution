import type { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/errors.ts'
import { newRunId, newTxId } from './ids.ts'
import { LIMITS } from '../shared/limits.ts'
import { LockReleaseError, type HomeLock } from './lock.ts'
import { isWithin } from '../shared/paths.ts'
import type { Actor, EventDraft } from './plan.ts'
import { mapRunRow, type HomeReader, type RunRecord } from './read.ts'

export interface RunOwner {
  instanceId: string
  pid: number
}

export interface RunClaimInput {
  kind: string
  key: string
  owner: RunOwner
  ttlMs: number
  stage?: boolean
}

export interface RunClaimResult {
  claimed: boolean
  busy?: boolean
  runId?: string
  stageDir?: string
  activeRun?: RunRecord
}

export interface RunFinishResult {
  runId: string
  status: Exclude<RunRecord['status'], 'running'>
  txId: string
  rev: number
}

export interface RunServicePorts {
  lock: HomeLock
  now: () => number
  notify: (rev: number, txId: string, cls: 'A' | 'B', kind: string) => void
  paths: { stageRoot: string }
  getDb: () => DatabaseSync
  getReader: () => HomeReader
}

function currentRev(db: DatabaseSync): number {
  const row = db.prepare("SELECT value FROM meta WHERE key='revision'").get() as { value?: string } | undefined
  const n = Number(row?.value ?? 0)
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
}

function setRev(db: DatabaseSync, rev: number): void {
  db.prepare("INSERT INTO meta(key,value) VALUES('revision',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(rev))
}

function insertEvent(db: DatabaseSync, txId: string, actor: Actor, at: number, e: EventDraft): void {
  db.prepare('INSERT INTO event(tx_id, type, actor_type, actor_id, at, payload_json) VALUES(?,?,?,?,?,?)').run(
    txId, e.type, actor.type, actor.id ?? null, at, JSON.stringify(e.payload),
  )
}

function assertOwner(owner: RunOwner): void {
  if (!owner || typeof owner.instanceId !== 'string' || owner.instanceId.length === 0) throw new EvolutionError('RUN_NOT_OWNER', { reason: 'owner-instance' })
  if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new EvolutionError('RUN_NOT_OWNER', { reason: 'owner-pid' })
}

function validateResult(result: Record<string, unknown> | undefined): string | null {
  if (result === undefined) return null
  let json: string
  try {
    json = JSON.stringify(result)
  } catch {
    throw new EvolutionError('PLAN_INVALID', { reason: 'run-result-not-serializable' })
  }
  if (Buffer.byteLength(json, 'utf8') > LIMITS.maxRunResultBytes) {
    throw new EvolutionError('PLAN_TOO_LARGE', { field: 'run.result_json', max: LIMITS.maxRunResultBytes })
  }
  return json
}

/** DB-backed run service: single-flight by unique partial index, lease expiry takeover; heartbeat is class C. */
export class RunService {
  readonly #ports: RunServicePorts

  constructor(ports: RunServicePorts) {
    this.#ports = ports
  }

  /** R22: a committed run result survives a lock-release failure (DB commit is authoritative). */
  async #locked<T>(fn: () => Promise<T>, opts: { waitMs?: number } = {}): Promise<T> {
    try {
      return await this.#ports.lock.run(fn, opts)
    } catch (e) {
      if (e instanceof LockReleaseError) {
        const result = (e as LockReleaseError & { result?: T }).result
        if (result !== undefined) return result
      }
      throw e
    }
  }

  stageDir(runId: string): string {
    if (typeof runId !== 'string' || !/^run_[a-z0-9_]+$/.test(runId)) {
      throw new EvolutionError('PATH_INVALID', { reason: 'run-id', runId })
    }
    const dir = `${this.#ports.paths.stageRoot.replace(/[\\/]+$/, '')}/${runId}`
    if (!isWithin(this.#ports.paths.stageRoot, dir)) throw new EvolutionError('PATH_OUTSIDE_HOME', { reason: 'stage-dir' })
    return dir
  }

  async claim(input: RunClaimInput): Promise<RunClaimResult> {
    if (typeof input?.kind !== 'string' || input.kind.length === 0 || input.kind.length > 80) throw new EvolutionError('PLAN_INVALID', { reason: 'run-kind' })
    if (typeof input.key !== 'string' || input.key.length === 0 || input.key.length > 256) throw new EvolutionError('PLAN_INVALID', { reason: 'run-key' })
    if (!Number.isFinite(input.ttlMs) || input.ttlMs <= 0) throw new EvolutionError('PLAN_INVALID', { reason: 'run-ttl' })
    assertOwner(input.owner)
    const db = this.#ports.getDb()
    const reader = this.#ports.getReader()
    return this.#locked(async () => {
      const now = this.#ports.now()
      db.exec('BEGIN IMMEDIATE')
      try {
        const expired = this.#takeoverExpiredInTx(db, now, input.kind, input.key)
        const activeRow = db.prepare("SELECT * FROM run WHERE kind=? AND key=? AND status='running'").get(input.kind, input.key) as Record<string, unknown> | undefined
        if (activeRow) {
          if (expired.length === 0) {
            db.exec('ROLLBACK')
          } else {
            db.exec('COMMIT')
            const lastTx = expired[expired.length - 1]!
            this.#ports.notify(lastTx.rev, lastTx.txId, 'B', 'run.takeover')
          }
          return { claimed: false, busy: true, activeRun: mapRunRow(activeRow) }
        }
        const rev = currentRev(db) + 1
        const nowMs = this.#ports.now()
        const txId = newTxId(nowMs)
        const runId = newRunId(nowMs)
        const stageDir = input.stage ? this.stageDir(runId) : null
        db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, run_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
          txId, 'B', 'run.claim', 'system', null, nowMs, rev - 1, rev, JSON.stringify({ runId, kind: input.kind, key: input.key }), null,
        )
        db.prepare('INSERT INTO run(run_id, kind, key, owner_instance, owner_pid, status, lease_expires_at, stage_dir, result_json, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(
          runId, input.kind, input.key, input.owner.instanceId, input.owner.pid, 'running', nowMs + Math.floor(input.ttlMs), stageDir, null, nowMs, nowMs,
        )
        insertEvent(db, txId, { type: 'system' }, nowMs, { type: 'run.started', payload: { runId, kind: input.kind, key: input.key, owner: input.owner } })
        setRev(db, rev)
        db.exec('COMMIT')
        this.#ports.notify(rev, txId, 'B', 'run.claim')
        const record = reader.getRun(runId)
        return { claimed: true, runId, ...(stageDir ? { stageDir } : {}), ...(record ? { activeRun: record } : {}) }
      } catch (e) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('UNIQUE') || msg.includes('run_active')) {
          const active = reader.listRuns({ kind: input.kind, key: input.key, status: 'running' })[0]
          if (active) return { claimed: false, busy: true, activeRun: active }
          return { claimed: false, busy: true }
        }
        throw e
      }
    })
  }

  async heartbeat(runId: string, owner: RunOwner, ttlMs: number): Promise<boolean> {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new EvolutionError('PLAN_INVALID', { reason: 'run-ttl' })
    assertOwner(owner)
    const db = this.#ports.getDb()
    try {
    return await this.#locked(async () => {
        const now = this.#ports.now()
        // Class C: no tx/event/rev; a single UPDATE under the writer lock. Only running + matching owner.
        const result = db.prepare("UPDATE run SET lease_expires_at=?, updated_at=? WHERE run_id=? AND status='running' AND owner_instance=? AND owner_pid=?").run(
          now + Math.floor(ttlMs), now, runId, owner.instanceId, owner.pid,
        ) as { changes?: number | bigint }
        return Number(result.changes ?? 0) === 1
      }, { waitMs: 500 })
    } catch (e) {
      if (e instanceof EvolutionError && e.code === 'HOME_BUSY') return false
      throw e
    }
  }

  async finish(
    runId: string,
    owner: RunOwner,
    status: Exclude<RunRecord['status'], 'running'>,
    result?: Record<string, unknown>,
  ): Promise<RunFinishResult> {
    assertOwner(owner)
    if (!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(status)) throw new EvolutionError('PLAN_INVALID', { reason: 'run-status', status })
    const db = this.#ports.getDb()
    const resultJson = validateResult(result)
    return this.#locked(async () => {
      const now = this.#ports.now()
      db.exec('BEGIN IMMEDIATE')
      try {
        const row = db.prepare('SELECT * FROM run WHERE run_id=?').get(runId) as Record<string, unknown> | undefined
        if (!row) throw new EvolutionError('RUN_NOT_FOUND', { runId })
        const run = mapRunRow(row)
        if (run.ownerInstance !== owner.instanceId || run.ownerPid !== owner.pid) {
          throw new EvolutionError('RUN_NOT_OWNER', { runId, owner })
        }
        if (run.status !== 'running') {
          throw new EvolutionError('RUN_NOT_ACTIVE', { runId, status: run.status })
        }
        const rev = currentRev(db) + 1
        const txId = newTxId(now)
        db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, run_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
          txId, 'B', 'run.finish', 'system', null, now, rev - 1, rev, resultJson, runId,
        )
        db.prepare("UPDATE run SET status=?, result_json=?, updated_at=? WHERE run_id=?").run(status, resultJson, now, runId)
        const payload: Record<string, unknown> = { runId, status }
        if (resultJson) {
          try {
            const parsed = JSON.parse(resultJson) as Record<string, unknown>
            for (const key of ['txId', 'proposalId', 'reportId', 'error', 'command', 'progress', 'parentRunId']) {
              if (parsed[key] !== undefined) payload[key] = parsed[key]
            }
          } catch {
            // resultJson was produced by JSON.stringify above
          }
        }
        insertEvent(db, txId, { type: 'system' }, now, { type: 'run.finished', payload })
        setRev(db, rev)
        db.exec('COMMIT')
        this.#ports.notify(rev, txId, 'B', 'run.finish')
        return { runId, status, txId, rev }
      } catch (e) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw e
      }
    })
  }

  async takeoverExpired(now?: number): Promise<RunRecord[]> {
    const db = this.#ports.getDb()
    return this.#locked(async () => {
      const at = now ?? this.#ports.now()
      db.exec('BEGIN IMMEDIATE')
      try {
        const expiredRows = db.prepare("SELECT * FROM run WHERE status='running' AND lease_expires_at < ? ORDER BY updated_at").all(at) as Array<Record<string, unknown>>
        if (expiredRows.length === 0) {
          db.exec('ROLLBACK')
          return []
        }
        const expired = this.#takeoverExpiredInTx(db, at)
        db.exec('COMMIT')
        for (const e of expired) this.#ports.notify(e.rev, e.txId, 'B', 'run.takeover')
        return expiredRows.map((r) => ({ ...mapRunRow(r), status: 'interrupted' as const, updatedAt: at }))
      } catch (e) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore
        }
        throw e
      }
    })
  }

  list(q: { kind?: string; key?: string; status?: RunRecord['status']; limit?: number } = {}): RunRecord[] {
    return this.#ports.getReader().listRuns(q)
  }

  get(runId: string): RunRecord | null {
    return this.#ports.getReader().getRun(runId)
  }

  #takeoverExpiredInTx(db: DatabaseSync, now: number, kind?: string, key?: string): Array<{ runId: string; rev: number; txId: string }> {
    const rows = (kind && key
      ? db.prepare("SELECT * FROM run WHERE status='running' AND lease_expires_at < ? AND kind=? AND key=?").all(now, kind, key)
      : db.prepare("SELECT * FROM run WHERE status='running' AND lease_expires_at < ?").all(now)) as Array<Record<string, unknown>>
    if (rows.length === 0) return []
    const rev = currentRev(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json) VALUES(?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', 'run.takeover', 'system', null, now, rev - 1, rev, JSON.stringify({ interrupted: rows.length }),
    )
    const out: Array<{ runId: string; rev: number; txId: string }> = []
    for (const r of rows) {
      const runId = String(r.run_id)
      db.prepare("UPDATE run SET status='interrupted', updated_at=? WHERE run_id=?").run(now, runId)
      insertEvent(db, txId, { type: 'system' }, now, { type: 'run.finished', payload: { runId, status: 'interrupted', reason: 'lease-expired' } })
      out.push({ runId, rev, txId })
    }
    setRev(db, rev)
    void newTxId
    return out
  }
}
