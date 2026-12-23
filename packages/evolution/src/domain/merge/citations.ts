/** Merge-local support citation normalization (sentence punctuation trimmed; stable order). */
import { scanSupportRefs } from '../../diagnosis/reference-citations.ts'

/**
 * Canonical support citations in a merged body: `references/...`, `templates/...`,
 * `scripts/...`, `assets/...` tokens with trailing sentence punctuation removed, de-duplicated
 * and sorted. Used by the builder and the handler for the "every cited support file exists in
 * the target or is authored" check.
 */
export function citedSupportRefs(body: string): string[] {
  const out: string[] = []
  for (const raw of scanSupportRefs(body)) {
    const ref = raw.replace(/[.,;:]+$/, '')
    if (ref !== '' && !out.includes(ref)) out.push(ref)
  }
  return out.sort()
}
