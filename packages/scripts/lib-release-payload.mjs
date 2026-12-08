#!/usr/bin/env node
/**
 * Shared release-payload predicates (SYS-G14-RELEASE-PAYLOAD).
 *
 * Two scripts judge the bytes npm will publish:
 *   - prepare-release.mjs validates the staging it is about to swap in (from
 *     `npm pack --json`'s file list);
 *   - audit-release-tarballs.mjs validates the downloaded tarballs right before
 *     the PUT (from the extracted payload).
 * They used to carry their own copies of the same three predicates — entry
 * targets, wildcard coverage and unrewritten-scope literals — and the copies had
 * already drifted in wording and skip rules. This is the one implementation; each
 * script keeps its own exit code and message prefix by formatting the structured
 * result itself.
 *
 * The two callers genuinely differ on two export entries, so those ride in as
 * data instead of branching here:
 *   - prepare-release does not skip anything (the staging is unscoped-safe by
 *     construction; `./package.json` ships);
 *   - audit-release-tarballs skips `./package.json` (npm always ships it) and
 *     `./src/*` (it reports that scoped-release shim separately).
 */

/** Normalize one payload path: forward slashes, no leading `./`. */
export function payloadPath(value) {
  return String(value).replaceAll('\\', '/').replace(/^\.\//, '')
}

/** Normalize a declared export/main/types target the same way. */
function targetPath(value) {
  return payloadPath(value)
}

/**
 * Does at least one payload file live under a wildcard target's prefix?
 *
 * A wildcard subpath export (`./locale/*.json`) names a FAMILY of files, so the
 * payload can never contain the literal pattern; the consumer's condition is "at
 * least one file under the pattern's directory". A literal target is NOT handled
 * here (callers check membership) — `false` because nothing was proven.
 * @param files - the payload paths (iterable or Set).
 * @param target - the declared target, e.g. `./locale/*.json`.
 * @returns true when one payload file starts with the pattern's prefix.
 */
export function wildcardCovered(files, target) {
  const clean = targetPath(target)
  if (!clean.includes('*')) return false
  const prefix = clean.slice(0, clean.indexOf('*'))
  for (const file of files) if (payloadPath(file).startsWith(prefix)) return true
  return false
}

/**
 * Every entry declaration (main / types / exports) whose target is missing from
 * the payload.
 *
 * One level of the object-form export map is recursed: the platform reads
 * `{ types, default }` per subpath and a missing half publishes a tarball whose
 * import type-checks nowhere. Wildcards are judged by {@link wildcardCovered}.
 *
 * @param manifest - the PACKED manifest (after any scope rewrite).
 * @param files - the payload paths (iterable or Set).
 * @param options.skip - export keys to leave out (the two caller-specific
 *   entries; only export keys, not main/types).
 * @returns one `{ declaration, target, wildcard, prefix? }` per missing target;
 *   `declaration` is `main`, `types`, `export <key>` or `export <key>.<sub>`.
 */
export function missingEntryTargets(manifest, files, options = {}) {
  const present = files instanceof Set ? files : new Set([...files].map(payloadPath))
  const skip = new Set(Array.isArray(options.skip) ? options.skip : [])
  const missing = []
  const consider = (declaration, target) => {
    if (typeof target !== 'string' || target === '') return
    const clean = targetPath(target)
    if (clean.includes('*')) {
      if (wildcardCovered(present, target)) return
      missing.push({ declaration, target, wildcard: true, prefix: clean.slice(0, clean.indexOf('*')) })
      return
    }
    if (!present.has(clean)) missing.push({ declaration, target, wildcard: false })
  }
  if (typeof manifest?.main === 'string') consider('main', manifest.main)
  if (typeof manifest?.types === 'string') consider('types', manifest.types)
  for (const [key, value] of Object.entries(manifest?.exports ?? {})) {
    if (skip.has(key)) continue
    if (typeof value === 'string') {
      consider('export ' + key, value)
    } else if (value !== null && typeof value === 'object') {
      for (const [sub, target] of Object.entries(value)) consider('export ' + key + '.' + sub, target)
    }
  }
  return missing
}

/**
 * Which of `names` still appear verbatim in a shipped text artifact.
 *
 * The scope rewrite substitutes every family package name (and the family prefix
 * as a backstop), so a surviving original name is an unrewritten artifact. Both
 * scanners pass the strings that must not survive — the packed family names for
 * the staging audit, the old family prefix for the tarball audit.
 * @param text - the artifact text.
 * @param names - the literals that must not survive (iterable).
 * @returns the surviving literals, in input order.
 */
export function scopeLiteralHits(text, names) {
  const hits = []
  for (const name of names) {
    if (typeof name === 'string' && name !== '' && text.includes(name)) hits.push(name)
  }
  return hits
}
