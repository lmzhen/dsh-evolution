/** Lazily bound retrieval-credential operations for the settings section. */
import type { RetrievalCredentialInfo, RetrievalOperations } from './RetrievalCard.ts'

/** The platform's `remote.credentials` client seat. */
interface CredentialRemote {
  describe(refs: readonly string[]): Promise<{ ok: true; value: Readonly<Record<string, RetrievalCredentialInfo>> } | { ok: false; error: { message: string } }>
  set(ref: string, value: string): Promise<{ ok: true } | { ok: false; error: { message: string } }>
  unset(ref: string): Promise<{ ok: true } | { ok: false; error: { message: string } }>
}

interface RetrievalSeam {
  get?(name: string): unknown
}

const remoteOf = (seam: RetrievalSeam): CredentialRemote | undefined =>
  seam.get?.('remote.credentials') as CredentialRemote | undefined

/**
 * Build the retrieval operations over a LAZY seat read (U1-04).
 *
 * The settings row may activate before the shell provides `remote.credentials`;
 * capturing the seat once made the card permanently unavailable. Every read and
 * every call asks again, so a late seat starts working without a re-register.
 * @param seam - the client seam carrying `get`.
 * @param t - translator for the unavailable message.
 * @returns the operations object.
 */
export function createRetrievalOperations(seam: RetrievalSeam, t: (key: 'retrievalUnavailable') => string): RetrievalOperations {
  const unavailable = async (): Promise<{ ok: false; message: string }> => ({ ok: false, message: t('retrievalUnavailable') })
  return {
    get available() { return remoteOf(seam) !== undefined },
    describe: async refs => {
      const remote = remoteOf(seam)
      if (remote === undefined) return unavailable()
      const answer = await remote.describe(refs)
      return answer.ok ? { ok: true, value: answer.value } : { ok: false, message: answer.error.message }
    },
    set: async (ref, value) => {
      const remote = remoteOf(seam)
      if (remote === undefined) return unavailable()
      const answer = await remote.set(ref, value)
      return answer.ok ? { ok: true, value: undefined } : { ok: false, message: answer.error.message }
    },
    unset: async ref => {
      const remote = remoteOf(seam)
      if (remote === undefined) return unavailable()
      const answer = await remote.unset(ref)
      return answer.ok ? { ok: true, value: undefined } : { ok: false, message: answer.error.message }
    },
  }
}
