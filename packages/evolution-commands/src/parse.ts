/**
 * F-4/G7.4 (C7): the ONE parser for the /evolution command surface.
 *
 * The surface used to answer each subcommand with its own regex (`^params(?: --group ([a-z-]+))?(?: --json)?$`
 * and nine siblings), so `params --json --group review` and `params --group=review` were refused as
 * "not a subcommand", while a sibling regex accepted `=` — and a mistyped group name degraded into the
 * generic error instead of the one that lists the known groups.
 *
 * This parser is order- and `=`-tolerant, matches the subcommand name case-insensitively, keeps a flag
 * VALUE's case intact (the domain layer is the one that validates it), and answers a SYNTAX failure when a
 * declared value flag is left without its value (F-3: `extract --start 3` must not read
 * `--expect 3` as the value).
 *
 * @module @deepseek-ai/dsh-evolution-commands/parse
 */

/** The flags whose declared form takes a value, authored in the command table. */
import { VALUE_FLAGS } from './registry.ts'
import { hostCommandDefForCommand } from './host-command-defs.ts'

/** One parsed command line. */
export interface ParsedCommand {
  /** The subcommand name, lower-cased (the table stores it lower-case too). */
  readonly name: string
  /** Declared flags: a value when the flag takes one, `true` when it is bare. */
  readonly flags: ReadonlyMap<string, string | true>
  /** Everything that was neither the name nor a flag, in order. */
  readonly positionals: readonly string[]
}

/** A SYNTAX failure — the caller answers it as a usage error, never as a domain error. */
export interface ParseFailure {
  /** Which syntax rule was broken. */
  readonly kind: 'unknown-subcommand' | 'unknown-flag' | 'missing-value'
  /** The subcommand name the caller saw (empty when the line was empty). */
  readonly name: string
  /** The flag involved, for the two flag failures. */
  readonly flag?: string
}

/**
 * Narrow a parse result: true when it is the syntax failure rather than a command.
 * @param result - what {@link parseSubcommand} answered.
 * @returns whether the line was refused.
 */
export function isParseFailure(result: ParsedCommand | ParseFailure): result is ParseFailure {
  // `Partial` rather than `ParseFailure`: this only asks whether the field is present, and the
  // narrower assertion is what the linter's own program rejects (its union members are opaque).
  return (result as Partial<ParseFailure>).kind !== undefined
}


/**
 * Split a command line into tokens: whitespace separates, and a double-quoted run is ONE token with its
 * quotes removed (the `restructure <name> "<heading>" <to_file>` form needs that; the old regexes each
 * carried their own quoting rule).
 * @param input - the text after `/evolution`.
 * @returns the tokens, in order.
 */
function tokenize(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quoted = false
  for (const char of input.trim()) {
    if (char === String.fromCharCode(34)) { quoted = !quoted; continue }
    if (!quoted && /\s/.test(char)) {
      if (current !== '') { tokens.push(current); current = '' }
      continue
    }
    current += char
  }
  if (current !== '') tokens.push(current)
  return tokens
}


/**
 * Parse one command line into its name, flags and positionals.
 * @param input - the text after `/evolution`.
 * @returns the parsed command, or the syntax failure that refused it.
 */
export function parseSubcommand(input: string): ParsedCommand | ParseFailure {
  const [first, ...rest] = tokenize(input)
  // Destructured, not indexed: `noUncheckedIndexedAccess` is on for this tree, so `tokens[0]` is
  // `string | undefined` and every read would need a guard (the CI build line proved it).
  if (first === undefined) return { kind: 'unknown-subcommand', name: '' }
  const name = first.toLowerCase()
  const flags = new Map<string, string | true>()
  const positionals: string[] = []
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (token === undefined) continue
    if (!token.startsWith('--')) { positionals.push(token); continue }
    // Flags are stored WITHOUT their `--` (callers read `flags.get('group')`).
    const equals = token.indexOf('=')
    const flag = (equals < 0 ? token : token.slice(0, equals)).slice(2)
    if (equals >= 0) {
      flags.set(flag, token.slice(equals + 1))
      continue
    }
    if (!VALUE_FLAGS.includes(flag)) { flags.set(flag, true); continue }
    const next = rest[index + 1]
    if (next === undefined || next.startsWith('--')) return { kind: 'missing-value', name, flag }
    flags.set(flag, next)
    index += 1
  }
  // K1-07: a flag the resolved command does not declare is a SYNTAX failure, not
  // a silently accepted boolean. Resolution uses the same table dispatch uses.
  const def = hostCommandDefForCommand({ name, positionals })
  // P1-2: the table now declares positional arity; the parser enforces it so
  // handlers read `positionals` instead of slicing the raw line.
  if (def !== undefined && def.forwards !== true) {
    // `words` beyond the first consume positional tokens (maintain status <id>).
    const base = def.words.length - 1
    const required = base + def.positional.filter(item => item.required).length
    const max = base + (def.positional.some(item => item.variadic === true) ? Number.POSITIVE_INFINITY : def.positional.length)
    if (positionals.length < required || positionals.length > max) return { kind: 'unknown-subcommand', name }
  }
  if (def !== undefined && def.forwards !== true) {
    const allowed = new Set(def.flags.map(flag => flag.name))
    for (const flag of flags.keys()) {
      if (!allowed.has(flag)) return { kind: 'unknown-flag', name, flag }
    }
    // A boolean flag is presence only. `--dry-run=false` used to be stored as
    // the string "false", which every consumer's `=== true` read as false and
    // executed the real write. Reject the whole token instead of guessing.
    for (const [flag, value] of flags) {
      if (typeof value !== 'string') continue
      if (def.flags.some(candidate => candidate.name === flag && candidate.kind === 'boolean')) {
        return { kind: 'unknown-flag', name, flag: flag + '=' + value }
      }
    }
  }
  return { name, flags, positionals }
}
