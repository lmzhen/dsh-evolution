import { randomBytes } from 'node:crypto'

/** Time-ordered + random ids. Ordering is diagnostic only; rev is the authority. */
function mint(prefix: string, now: number): string {
  const ts = Math.max(0, Math.floor(now)).toString(36).padStart(9, '0')
  const rand = randomBytes(6).toString('hex')
  return `${prefix}_${ts}_${rand}`
}

export function newTxId(now: number = Date.now()): string {
  return mint('tx', now)
}

export function newProposalId(now: number = Date.now()): string {
  return mint('prop', now)
}

export function newRunId(now: number = Date.now()): string {
  return mint('run', now)
}

export function newArtifactId(now: number = Date.now()): string {
  return mint('art', now)
}

export function newInstanceId(now: number = Date.now()): string {
  return mint('inst', now)
}

export function newMigrationId(now: number = Date.now()): string {
  return mint('mig', now)
}
