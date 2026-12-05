import { ROUTES } from './generated/routes.generated.ts'

/** A count read is a fact or a failure, never "zero" (P2-29). */
export type MergePendingCount = { readonly ok: true; readonly count: number } | { readonly ok: false }

/** The pending merge count, read with the same wire version the merge client requires. */
export async function fetchMergePendingCount(fetchImpl: typeof fetch = fetch): Promise<MergePendingCount> {
  try {
    const response = await fetchImpl(ROUTES.merge.view, { headers: { accept: 'application/json' } })
    if (!response.ok) return { ok: false }
    const body = await response.json() as { readonly wireVersion?: unknown; readonly counts?: { readonly active?: { readonly pending?: unknown } } }
    if (body.wireVersion !== 1) return { ok: false }
    const count = Number(body.counts?.active?.pending)
    return Number.isFinite(count) && count >= 0 ? { ok: true, count } : { ok: false }
  } catch { return { ok: false } }
}
