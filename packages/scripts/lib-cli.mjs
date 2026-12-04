#!/usr/bin/env node
/**
 * lib-cli — the ONE argv, usage and exit-code entry for the toolchain scripts (SC1c-11).
 *
 * Why this exists: the generators/verifiers each hand-parsed `rootArg` / `--strict` /
 * `--check` / unknown flags and picked their own usage exit code — three scripts exited 1 on a
 * usage error while the rest exited 2, and every new flag had to be added to four hand-written
 * blocks (root + allowed list + unknown filter + usage string). A misspelled flag (`--stict`) is
 * exactly the typo a gate chain cannot afford to swallow, so the whole family shares one contract:
 *
 *   - EXIT.USAGE (2) for every usage error: unknown flag, missing flag value, too many
 *     positionals, a required positional that is absent, and (optionally) a root that does not
 *     exist. 1 stays "the check ran and failed"; 0 "passed".
 *   - one positional slot (the packages/evolution root for the generators, a directory for a
 *     few verifiers), with an optional `default`; the resolved absolute form is returned.
 *   - boolean flags and `--flag <value>` flags are declared, never inferred, so an undeclared
 *     token is an error instead of a silent default run.
 *
 * The module never reads `process.argv` itself twice: the entry helpers take `argv` so a test can
 * exercise the contract without spawning, and `process.argv.slice(2)` is only the default.
 *
 * NOT for the gate runner, the installer or the release scripts: those own a richer grammar (sub-
 * commands, --help, package lists, `--`-passed arguments). `lib-cli` is the CHECK-side grammar.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/** The family's process exit contract: pass / fail / cannot-decide-or-usage. */
export const EXIT = { OK: 0, FAIL: 1, USAGE: 2 }

/**
 * Print one usage error and terminate with EXIT.USAGE. Every caller goes through this function,
 * so the "a usage error is exit 2" rule has exactly one implementation.
 * @param name - the script name used as the message prefix.
 * @param usage - the full usage line (without the leading `node `).
 * @param message - what is wrong, in one sentence.
 * @returns never.
 */
export function usageError(name, usage, message) {
  console.error(name + ': ' + message)
  console.error('usage: node ' + usage)
  process.exit(EXIT.USAGE)
}

/**
 * Parse the shared check-side argv grammar.
 *
 * @param spec - the declaration:
 *   `name`        the script name used in messages and the usage prefix;
 *   `usage`       the usage line (after `node `);
 *   `flags`       `--flag` -> 'boolean' | 'value' (value consumes the next token);
 *   `root`        optional single positional: `{ default?, required?, mustExist? }`. `root` is
 *                 resolved to an absolute path and returned as `cli.root`; the raw token (or
 *                 undefined when the default applied) is `cli.rootArg`. `mustExist: true` judges
 *                 every invocation, `mustExist: 'explicit'` only the ones that name a root — a
 *                 default that is absent is the caller's not-armed state, not a usage error.
 * @param argv - the argument list (default: `process.argv.slice(2)`).
 * @returns `{ root, rootArg, flags, argv }`:
 *   `flags` carries every DECLARED flag (`false`/`undefined` when absent), so scripts never write
 *   `argv.includes(...)` again.
 */
export function parseCli(spec, argv = process.argv.slice(2)) {
  const name = spec.name
  const usage = spec.usage
  const declared = spec.flags ?? {}
  const rootSpec = spec.root
  const fail = (message) => usageError(name, usage, message)
  const flags = {}
  for (const [token, kind] of Object.entries(declared)) {
    if (kind !== 'boolean' && kind !== 'value') throw new Error('lib-cli: ' + name + ' declares ' + token + ' with unknown kind ' + JSON.stringify(kind))
    flags[token.slice(2)] = kind === 'boolean' ? false : undefined
  }
  const positionals = []
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) { positionals.push(token); continue }
    const key = token.slice(2)
    const kind = declared[token]
    if (kind === undefined) fail('unknown flag ' + token)
    if (kind === 'boolean') {
      if (token.includes('=')) fail('flag ' + token + ' takes no value (write ' + token.split('=')[0] + ')')
      flags[key] = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) fail('flag ' + token + ' needs a value')
    flags[key] = value
    index += 1
  }
  if (rootSpec === undefined) {
    if (positionals.length > 0) fail('unexpected argument ' + positionals[0] + ' (this check takes no positional argument)')
    return { root: undefined, rootArg: undefined, flags, argv }
  }
  if (positionals.length > 1) fail('unexpected argument ' + positionals[1] + ' (at most one positional: ' + (rootSpec.name ?? 'root') + ')')
  const raw = positionals[0]
  const value = raw ?? rootSpec.default
  if (value === undefined) {
    if (rootSpec.required === false) return { root: undefined, rootArg: raw, flags, argv }
    fail('missing ' + (rootSpec.name ?? 'root') + ' argument')
  }
  const root = resolve(value)
  const mustExist = rootSpec.mustExist === true || (rootSpec.mustExist === 'explicit' && raw !== undefined)
  if (mustExist && !existsSync(root)) fail('no such ' + (rootSpec.name ?? 'root') + ': ' + root)
  return { root, rootArg: raw, flags, argv }
}
