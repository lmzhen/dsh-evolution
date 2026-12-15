import { ROUTES } from './generated/routes.generated.ts'
import { requestRaw } from './generated/route-client.generated.ts'

/** A count read is a fact or a failure, never "zero" (P2-29). */
export type MergePendingCount = { readonly ok: true; readonly count: number } | { readonly ok: false }

/** The pending merge count, read through the one exact-fetch client with the merge wire version. */
export async function fetchMergePendingCount(fetchImpl: typeof fetch = fetch): Promise<MergePendingCount> {
  try {
    const answer = await requestRaw(fetchImpl, ROUTES.merge.view, { headers: { accept: 'application/json' } })
    if (!answer.ok || answer.status < 200 || answer.status >= 300) return { ok: false }
    const body = answer.body as { readonly wireVersion?: unknown; readonly counts?: { readonly active?: { readonly pending?: unknown } } }
    if (body.wireVersion !== 1) return { ok: false }
    const count = Number(body.counts?.active?.pending)
    return Number.isFinite(count) && count >= 0 ? { ok: true, count } : { ok: false }
  } catch { return { ok: false } }
}
