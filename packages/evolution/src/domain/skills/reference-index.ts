/**
 * Legacy reference-index API. Citation scanning now delegates to the E2 shared
 * references module; the old exports and the old body/hook pointer helpers stay
 * available unchanged.
 */
import { scanBodyHooks } from './document-body.ts'
import { isFileShapedPath } from './skill-identity.ts'
import { indexReferences, type CitationReport } from '../../diagnosis/reference-citations.ts'

/**
 * References that leave the skill root: parent traversals or absolute support paths,
 * deduplicated in first-seen order. Only file-shaped tails count (a route literal or
 * a shebang is not an external support declaration).
 */
export function scanExternalRefs(text: string): string[] {
  const refs: string[] = []
  for (const match of text.matchAll(/(?:^|[\s("'`])((?:\.\.\/)+[A-Za-z0-9._/-]+|\/[A-Za-z0-9._/-]+)/g)) {
    const ref = match[1]?.replace(/[.,;:]+$/, '')
    if (ref === undefined || ref.length === 0 || refs.includes(ref)) continue
    const tail = ref.slice(ref.lastIndexOf('/') + 1)
    if (!/\.[A-Za-z0-9]+$/.test(tail)) continue
    refs.push(ref)
  }
  return refs
}

/** Files named by body-level resolved citations, hook lines and keep markers (CS-09: no basename substring match). */
function bodyPointedTargets(body: string, supportFiles: readonly string[]): Set<string> {
  const pointed = new Set<string>()
  for (const ref of indexReferences({ content: body, file: 'SKILL.md', files: supportFiles }).refs) {
    if (ref.kind === 'citation' && ref.target !== null) pointed.add(ref.target)
  }
  const hooks = scanBodyHooks(body)
  for (const target of hooks.targets) pointed.add(target)
  for (const target of hooks.kept.keys()) pointed.add(target)
  return pointed
}

/**
 * Support files nothing points at (CS-09 fix). A pointer is a resolved citation
 * target from the body or from a scanned support file, a sanctioned hook line, or a
 * `keep` marker; a bare basename mention (`See data.md` never points at
 * `references/a.md`) does not count. Only file-shaped support entries participate.
 */
export function missingSupportPointers(
  body: string,
  supportFiles: readonly string[],
  supportCitations?: ReadonlyMap<string, CitationReport>,
): string[] {
  const pointed = bodyPointedTargets(body, supportFiles)
  if (supportCitations !== undefined) {
    for (const report of supportCitations.values()) {
      for (const ref of report.refs) {
        if (ref.kind === 'citation' && ref.target !== null) pointed.add(ref.target)
      }
    }
  }
  return supportFiles.filter((path) => isFileShapedPath(path) && !pointed.has(path))
}

/**
 * Body-level pointer detail, same lexical/resolved-target rule as
 * {@link missingSupportPointers} without support-file association: support files
 * that no body citation, hook line or keep marker points at.
 */
export function unhookedSupportPointers(body: string, supportFiles: readonly string[]): string[] {
  const pointed = bodyPointedTargets(body, supportFiles)
  return supportFiles.filter((path) => isFileShapedPath(path) && !pointed.has(path))
}
