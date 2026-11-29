/** Commit/head/tree parsing and sealing; shared by every kernel backend. */

import { canonicalJson, sha256Hex } from './canonical.ts'
import { StoreCorruptError } from './errors.ts'
import type { Actor, Commit, CommitId, CommitPayload, DomainId, DomainRoot, Head } from './types.ts'
import { DOMAIN_IDS } from './types.ts'

export const SCHEMA_VERSION = 1 as const

const isCommitId = (value: unknown): value is CommitId => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

function recordOf(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StoreCorruptError(`${where}: expected an object`)
  }
  return value as Record<string, unknown>
}

export function commitPayloadOf(commit: Commit): CommitPayload {
  return {
    schemaVersion: commit.schemaVersion,
    parent: commit.parent,
    createdAt: commit.createdAt,
    domains: commit.domains,
    opId: commit.opId,
    idempotencyKey: commit.idempotencyKey,
    ...(commit.idempotencyResult === undefined ? {} : { idempotencyResult: commit.idempotencyResult }),
    ...(commit.actor === undefined ? {} : { actor: commit.actor }),
  }
}

export function sealCommit(payload: CommitPayload): Commit {
  const commitId = sha256Hex(canonicalJson(payload)) as CommitId
  return { ...payload, commitId }
}

export function commitSha(commit: Commit): string {
  return sha256Hex(canonicalJson(commit))
}

export function createHead(commit: Commit, generation: number, updatedAt: string): Head {
  return {
    schemaVersion: SCHEMA_VERSION,
    generation,
    commitId: commit.commitId,
    commitSha256: commitSha(commit),
    updatedAt,
  }
}

export function assertCommitSelfConsistent(commit: Commit): void {
  if (sha256Hex(canonicalJson(commitPayloadOf(commit))) !== commit.commitId) {
    throw new StoreCorruptError('commit id does not match its payload', { commitId: commit.commitId })
  }
}

export function parseHead(text: string, path = 'head.json'): Head {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new StoreCorruptError(`${path}: head is not valid JSON`, { path })
  }
  const record = recordOf(raw, path)
  if (record.schemaVersion !== SCHEMA_VERSION) throw new StoreCorruptError(`${path}: unsupported schemaVersion`)
  const commitId = record.commitId
  const commitSha256 = record.commitSha256
  const generation = record.generation
  const updatedAt = record.updatedAt
  if (!isCommitId(commitId)) throw new StoreCorruptError(`${path}: commitId is not a sha256`)
  if (typeof commitSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(commitSha256)) {
    throw new StoreCorruptError(`${path}: commitSha256 is not a sha256`)
  }
  if (typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 1) {
    throw new StoreCorruptError(`${path}: generation must be a positive integer`)
  }
  if (typeof updatedAt !== 'string' || Number.isNaN(Date.parse(updatedAt))) {
    throw new StoreCorruptError(`${path}: updatedAt is not a date`)
  }
  return { schemaVersion: SCHEMA_VERSION, generation, commitId, commitSha256, updatedAt }
}

export function parseCommit(text: string, path = 'commit.json'): Commit {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw new StoreCorruptError(`${path}: commit is not valid JSON`, { path })
  }
  const record = recordOf(raw, path)
  if (record.schemaVersion !== SCHEMA_VERSION) throw new StoreCorruptError(`${path}: unsupported schemaVersion`)
  const commitId = record.commitId
  if (!isCommitId(commitId)) throw new StoreCorruptError(`${path}: commitId is not a sha256`)
  const parent = record.parent
  if (parent !== null && !isCommitId(parent)) throw new StoreCorruptError(`${path}: parent is not a sha256 or null`)
  const createdAt = record.createdAt
  if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) {
    throw new StoreCorruptError(`${path}: createdAt is not a date`)
  }
  const opId = record.opId
  const idempotencyKey = record.idempotencyKey
  if (typeof opId !== 'string' || opId.length === 0) throw new StoreCorruptError(`${path}: opId is required`)
  if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) {
    throw new StoreCorruptError(`${path}: idempotencyKey is required`)
  }
  const domains: Partial<Record<DomainId, string>> = {}
  const rawDomains = recordOf(record.domains, `${path}.domains`)
  for (const [domain, hash] of Object.entries(rawDomains)) {
    if (!(DOMAIN_IDS as readonly string[]).includes(domain)) throw new StoreCorruptError(`${path}: unknown domain ${domain}`)
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
      throw new StoreCorruptError(`${path}: ${domain} object id must be a sha256`)
    }
    domains[domain as DomainId] = hash
  }
  let actor: Actor | undefined
  if (record.actor !== undefined) {
    const rawActor = recordOf(record.actor, `${path}.actor`)
    if (rawActor.kind !== 'user' && rawActor.kind !== 'agent' && rawActor.kind !== 'system') {
      throw new StoreCorruptError(`${path}.actor: invalid kind`)
    }
    actor = {
      kind: rawActor.kind,
      ...(typeof rawActor.id === 'string' ? { id: rawActor.id } : {}),
    }
  }
  const commit: Commit = {
    schemaVersion: SCHEMA_VERSION,
    commitId,
    parent: parent as CommitId | null,
    createdAt,
    domains,
    opId,
    idempotencyKey,
    ...(record.idempotencyResult === undefined ? {} : { idempotencyResult: record.idempotencyResult }),
    ...(actor === undefined ? {} : { actor }),
  }
  assertCommitSelfConsistent(commit)
  return commit
}

export function encodeDomainRoot(records: Readonly<Record<string, unknown>>): Uint8Array {
  const root: DomainRoot = { schemaVersion: SCHEMA_VERSION, records }
  return new TextEncoder().encode(canonicalJson(root))
}

export function parseDomainRoot(bytes: Uint8Array, domain: DomainId): DomainRoot {
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes))
  } catch (error) {
    throw new StoreCorruptError(`domain ${domain} root is not valid JSON`, { domain })
  }
  const record = recordOf(raw, `domain ${domain}`)
  if (record.schemaVersion !== SCHEMA_VERSION) throw new StoreCorruptError(`domain ${domain}: unsupported schemaVersion`)
  if (typeof record.records !== 'object' || record.records === null || Array.isArray(record.records)) {
    throw new StoreCorruptError(`domain ${domain}: records must be an object`)
  }
  return { schemaVersion: SCHEMA_VERSION, records: record.records as Record<string, unknown> }
}
