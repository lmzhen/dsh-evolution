/**
 * Legacy document-body API. Fence/H2 scanning now delegates to the E2 shared
 * references module; the old hook/keep constants and scanBodyHooks stay intact.
 */
import { scanFences } from '../../shared/references.ts'

const LF = '\n'

/** The sanctioned body hook: a list item whose payload is exactly one support-file path. */
export const HOOK_LINE_RE = /^- [^\n]{1,60} → ((?:references|templates|scripts|assets)\/[a-z0-9][a-z0-9._/-]*)$/

/** The retirement escape hatch: a standalone comment naming the support file and the reason. */
export const KEEP_LINE_RE = /^<!--\s*keep:\s*((?:references|templates|scripts|assets)\/[a-z0-9][a-z0-9._/-]*)\s+(\S[^>]*?)\s*-->$/

/** Result of one hook scan over a body. */
export interface BodyHookScan {
  readonly targets: readonly string[]
  readonly kept: ReadonlyMap<string, string>
}

/**
 * Scan a body for sanctioned hooks and `keep` markers. Hook-shaped lines inside a
 * fenced block are sample text, not pointers.
 */
export function scanBodyHooks(content: string): BodyHookScan {
  const targets: string[] = []
  const seen = new Set<string>()
  const kept = new Map<string, string>()
  const lines = content.split(LF)
  const fences = scanFences(lines)
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? ''
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (fences.marker[index] === true || fences.inside[index] === true) continue
    const keep = KEEP_LINE_RE.exec(line)
    if (keep?.[1] !== undefined) {
      kept.set(keep[1], (keep[2] ?? '').trim())
      continue
    }
    const target = HOOK_LINE_RE.exec(line)?.[1]
    if (target === undefined || seen.has(target)) continue
    seen.add(target)
    targets.push(target)
  }
  return { targets, kept }
}
