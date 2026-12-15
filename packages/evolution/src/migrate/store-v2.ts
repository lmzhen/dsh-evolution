/** Read-only decoder for the old 0.69.1 store-v2 MVCC medium (C3 B01/B04, §2.1) + generation detection. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readJsonOrNull, readTextOrNull, sha256Bytes } from './fsutil.ts'

export type OldGeneration = 'store-v2' | 'store-v1' | 'domain' | 'legacy-0.44' | 'empty'
export interface StoreV2Read { activation: Record<string, unknown> | null; head: { commitId: string; commitSha256: string; updatedAt: string } | null; domains: Record<string, unknown>; active: boolean; errors: string[]; warnings: string[] }

function rec(v: unknown): Record<string, unknown> | null { return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null }

/** Recursively key-sorted JSON (the old store's canonical object/commit hashing form). */
export function stableStringify(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',')}]`
  if (typeof value === 'object') {
    const r = value as Record<string, unknown>
    return `{${Object.keys(r).sort().filter((k) => r[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(r[k])}`).join(',')}}`
  }
  return 'null'
}

export function domainText(domains: Record<string, unknown>, id: string): string | null {
  const v = rec(domains[id])
  return v !== null && typeof v.text === 'string' ? v.text : null
}

export function readStoreV2(evolutionHome: string): StoreV2Read {
  const storeDir = join(evolutionHome, 'store-v2')
  const out: StoreV2Read = { activation: null, head: null, domains: {}, active: false, errors: [], warnings: [] }
  const activationRaw = readJsonOrNull(join(evolutionHome, 'state', '.migrated-to-store-v2.json'))
  if (activationRaw !== null && !activationRaw.ok) out.warnings.push('state/.migrated-to-store-v2.json unreadable; store-v2 treated as inactive')
  const activation = activationRaw !== null && activationRaw.ok ? rec(activationRaw.value) : null
  if (activation !== null) out.activation = activation
  if (activation?.mode !== 'store-v2') {
    if (activation?.mode === 'legacy') out.warnings.push('state activation mode=legacy (rolled back); store-v2 treated as inactive')
    return out
  }
  if (!existsSync(storeDir)) { out.errors.push('store-v2 activation is active but store-v2/ is missing'); return out }
  const headRaw = readJsonOrNull(join(storeDir, 'head.json'))
  const head = headRaw !== null && headRaw.ok ? rec(headRaw.value) : null
  if (head === null || typeof head.commitId !== 'string' || typeof head.commitSha256 !== 'string' || typeof head.updatedAt !== 'string') {
    out.errors.push(`store-v2 head.json unreadable or invalid${headRaw !== null && !headRaw.ok ? `: ${headRaw.error}` : ''}`)
    return out
  }
  out.head = { commitId: head.commitId, commitSha256: head.commitSha256, updatedAt: head.updatedAt }
  const commitText = readTextOrNull(join(storeDir, 'commits', `${head.commitId}.json`))
  if (commitText === null) { out.errors.push(`store-v2 commit ${head.commitId} is missing`); return out }
  let commit: Record<string, unknown> | null = null
  try { commit = rec(JSON.parse(commitText)) } catch (e) { out.errors.push(`store-v2 commit ${head.commitId} is not JSON: ${e instanceof Error ? e.message : String(e)}`); return out }
  if (commit === null || commit.schemaVersion !== 1 || typeof commit.createdAt !== 'string' || typeof commit.source !== 'string') { out.errors.push(`store-v2 commit ${head.commitId} has an invalid shape`); return out }
  const payload = { schemaVersion: commit.schemaVersion, parent: commit.parent ?? null, createdAt: commit.createdAt, domains: commit.domains, tree: commit.tree ?? null, source: commit.source }
  if (sha256Bytes(stableStringify(payload)) !== head.commitId) { out.errors.push(`store-v2 commit ${head.commitId} id does not match its payload`); return out }
  if (head.commitSha256 !== sha256Bytes(commitText)) { out.errors.push(`store-v2 commit ${head.commitId} sha256 does not match head.commitSha256`); return out }
  const domainsMap = rec(commit.domains)
  if (domainsMap === null) { out.errors.push(`store-v2 commit ${head.commitId} has no domains map`); return out }
  for (const [domain, objectId] of Object.entries(domainsMap)) {
    if (typeof objectId !== 'string') { out.warnings.push(`store-v2 domain ${domain} has a non-string object id; skipped`); continue }
    const text = readTextOrNull(join(storeDir, 'objects', `${objectId}.json`))
    if (text === null) { out.errors.push(`store-v2 object ${objectId} for domain ${domain} is missing`); continue }
    if (sha256Bytes(text) !== objectId) { out.errors.push(`store-v2 object ${objectId} for domain ${domain} does not match its id`); continue }
    try { out.domains[domain] = JSON.parse(text) as unknown } catch (e) { out.errors.push(`store-v2 object for domain ${domain} is not JSON: ${e instanceof Error ? e.message : String(e)}`) }
  }
  out.active = out.errors.length === 0
  return out
}

export function detectGeneration(evolutionHome: string, dshHome: string, store: StoreV2Read): { generation: OldGeneration; reasons: string[] } {
  const reasons: string[] = []
  if (store.active) { reasons.push('store-v2 active (activation marker + verified head)'); return { generation: 'store-v2', reasons } }
  if (store.errors.length > 0) reasons.push(`store-v2 activation present but unreadable: ${store.errors[0]}`)
  const v1 = existsSync(join(evolutionHome, 'state', 'store.json'))
  if (v1 && existsSync(join(evolutionHome, 'state', '.migrated-from-domain.json'))) { reasons.push('state/store.json + .migrated-from-domain.json (v1 medium)'); return { generation: 'store-v1', reasons } }
  if (v1) { reasons.push('state/store.json without v1 marker (v1 fallback)'); return { generation: 'store-v1', reasons } }
  if (existsSync(join(dshHome, 'storages', 'evolution.json'))) { reasons.push('storages/evolution.json (domain medium)'); return { generation: 'domain', reasons } }
  if (existsSync(join(evolutionHome, 'review-state.json'))) { reasons.push('review-state.json only (<=0.44 legacy medium)'); return { generation: 'legacy-0.44', reasons } }
  reasons.push('no state medium (disk-only legacy data or empty)')
  return { generation: 'empty', reasons }
}
