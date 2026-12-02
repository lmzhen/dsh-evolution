/**
 * Path safety for model/user controlled names and relative paths.
 *
 * One implementation for the skill tree, merge staging, and extract support
 * moves. The rule is deliberately cross-platform: both `/` and `\` are
 * separators, so a value that is safe on POSIX is also safe on Windows (and
 * vice versa). A valid path must be relative, must not contain `.`/`..`/empty
 * segments, must not be absolute, must not contain NUL or `:` (Windows ADS /
 * drive prefix), and must resolve under its declared root.
 *
 * This module is deliberately about PATH safety only. Skill-name validity
 * (lowercase/hyphen/length) stays with the library's badName/parseSkillName;
 * callers that need both compose them.
 *
 * @module @deepseek-ai/dsh-evolution-core/path-guard
 */
import { isAbsolute, relative, resolve } from 'node:path'

/** A conservative component bound; also keeps error messages bounded. */
export const MAX_PATH_COMPONENT_CHARS = 255
/** A conservative depth bound for relative paths. */
export const MAX_PATH_DEPTH = 64

export interface PathRefusal {
  readonly ok: false
  readonly message: string
}
export interface PathAccept {
  readonly ok: true
  readonly path: string
}
export type PathDecision = PathAccept | PathRefusal

const deny = (message: string): PathRefusal => ({ ok: false, message })

/** One path segment: no separators, no `.`/`..`, no NUL, no `:`. */
export function isSafePathComponent(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_COMPONENT_CHARS) return false
  if (value.trim() === '') return false
  if (value === '.' || value === '..') return false
  return !/[/\\\0:]/.test(value)
}

/**
 * A relative path that is safe to resolve under a declared root.
 * Both slash styles are accepted as separators; the result is still checked
 * by resolveUnder (which canonicalizes and verifies the result).
 */
export function isSafeRelativePath(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || value.startsWith('\\')) return false
  if (value.includes('\0') || value.includes(':')) return false
  const parts = value.replace(/\\/g, '/').split('/')
  if (parts.length > MAX_PATH_DEPTH) return false
  return parts.every(isSafePathComponent)
}

/** Resolve a relative path under root and prove the result stays under root. */
export function resolveUnder(root: string, relativePath: string): PathDecision {
  if (!isSafeRelativePath(relativePath)) return deny('path is not a safe relative path: ' + relativePath)
  const parts = relativePath.replace(/\\/g, '/').split('/')
  const absolute = resolve(root, ...parts)
  const back = relative(root, absolute)
  if (back === '' || back === '.') return deny('path resolves to the root itself: ' + relativePath)
  if (isAbsolute(back) || back === '..' || back.startsWith('..' + '/') || back.startsWith('..' + '\\')) {
    return deny('path escapes its declared root: ' + relativePath)
  }
  return { ok: true, path: absolute }
}

/**
 * A `path.relative(root, target)` result that proves the target is INSIDE root:
 * non-empty, not `..`, not absolute. The common containment predicate for
 * callers that already hold the relative form.
 */
export function isContainedRelativePath(rel: string): boolean {
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Prove an already-joined absolute path stays under root. */export function assertUnder(root: string, absolute: string): PathDecision {
  if (absolute.includes('\0')) return deny('path contains NUL')
  const back = relative(root, resolve(absolute))
  if (back === '' || back === '.') return deny('path resolves to the root itself')
  if (isAbsolute(back) || back === '..' || back.startsWith('..' + '/') || back.startsWith('..' + '\\')) {
    return deny('path escapes its declared root: ' + absolute)
  }
  return { ok: true, path: resolve(absolute) }
}
