/**
 * SYS-G12-PARSER: the ONE command-line parser for the `/evolution` surface.
 *
 * The surface used to own two independent parsers: this file (the host route's
 * string form, table-driven, answering `ParseFailure` kinds) and
 * `command-catalog.ts`'s `parseCommand` (the argv form merge uses, answering
 * usage strings). Both re-implemented tokenising, `--flag=value` splitting,
 * value consumption and declared-flag validation, so a rule fixed in one could
 * silently stay broken in the other. The algorithm lives here once
 * ({@link tokenizeCommandLine}, {@link walkFlags}, {@link countDeclaration});
 * each surface keeps only its own declaration lookup and its own answer shape.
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
export function tokenizeCommandLine(input: string): string[] {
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

/** One flag as a declaration states it (the two def shapes agree on these fields). */
export interface ArgvFlagDeclaration {
  readonly name: string
  readonly kind: 'boolean' | 'value'
}

/** The outcome of walking tokens against a flag resolver. */
export type FlagWalk =
  | { readonly ok: true; readonly flags: Map<string, string | true>; readonly positionals: string[] }
  | { readonly ok: false; readonly kind: 'missing-value'; readonly flag: string }
  | { readonly ok: false; readonly kind: 'unknown-flag' | 'boolean-value'; readonly flag: string }

/**
 * Walk argv TOKENS into flags + positionals. This is the shared parsing core:
 * `--name value`, `--name=value`, bare boolean flags, quoted values already
 * tokenised by {@link tokenizeCommandLine}.
 *
 * @param tokens - the tokens after the command's `words`.
 * @param flagOf - the declaration's flag lookup; `undefined` means undeclared.
 * @param strict - reject an undeclared flag DURING the walk (the catalog
 * parser's contract). The host parser walks permissively (a value-flag union
 * decides consumption) and validates the declaration afterwards, which keeps
 * `params --bogus x` answering the arity/flag failure its table implies.
 * @returns the walk result; a failure names the flag the declaration refused.
 */
export function walkFlags(
  tokens: readonly string[],
  flagOf: (name: string) => ArgvFlagDeclaration | undefined,
  options: { readonly strictUnknown?: boolean; readonly inlineOnBoolean?: 'store' | 'reject' } = {},
): FlagWalk {
  const strict = options.strictUnknown === true
  const inlineOnBoolean = options.inlineOnBoolean ?? 'reject'
  const flags = new Map<string, string | true>()
  const positionals: string[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === undefined) continue
    if (!token.startsWith('--')) { positionals.push(token); continue }
    const equals = token.indexOf('=')
    const name = (equals < 0 ? token : token.slice(0, equals)).slice(2)
    const inline = equals < 0 ? undefined : token.slice(equals + 1)
    const declared = flagOf(name)
    if (strict && declared === undefined) return { ok: false, kind: 'unknown-flag', flag: name }
    if (declared !== undefined && declared.kind === 'boolean') {
      // A boolean flag is presence only. `--dry-run=false` used to be stored as
      // the string "false", which every consumer's `=== true` read as false and
      // executed the real write. The catalog's contract rejects the token; the
      // host parser stores it and its declaration validator reports
      // `dry-run=false` (its long-standing message).
      if (inline !== undefined) {
        if (inlineOnBoolean === 'reject') return { ok: false, kind: 'boolean-value', flag: name }
        flags.set(name, inline)
        continue
      }
      flags.set(name, true)
      continue
    }
    if (inline !== undefined) { flags.set(name, inline); continue }
    if (declared !== undefined) {
      const next = tokens[index + 1]
      if (next === undefined || next.startsWith('--')) return { ok: false, kind: 'missing-value', flag: name }
      flags.set(name, next)
      index += 1
      continue
    }
    flags.set(name, true)
  }
  return { ok: true, flags, positionals }
}

/** The arity window one declaration states, in POSITIONAL terms. */
export interface DeclarationArity {
  /** Positionals already covered by the command's `words` (host form) — catalog passes 0. */
  readonly base: number
  readonly required: number
  readonly max: number
}

/**
 * Count the declaration's positional window.
 * @param flags - how many positionals are required.
 * @param variadic - whether the tail accepts unlimited positionals.
 * @param positionalLength - how many positional declarations exist.
 * @param base - how many leading positionals the command's `words` already consumed.
 * @returns the arity window the walk must fit.
 */
export function declarationArity(required: boolean[], variadic: boolean, positionalLength: number, base: number): DeclarationArity {
  return {
    base,
    required: base + required.filter(Boolean).length,
    max: base + (variadic ? Number.POSITIVE_INFINITY : positionalLength),
  }
}

/** Whether one walked positional count fits the declaration window. */
export function arityAccepting(count: number, arity: DeclarationArity): boolean {
  return count >= arity.required && count <= arity.max
}

/**
 * Parse one command line into its name, flags and positionals.
 * @param input - the text after `/evolution`.
 * @returns the parsed command, or the syntax failure that refused it.
 */
export function parseSubcommand(input: string): ParsedCommand | ParseFailure {
  const tokens = tokenizeCommandLine(input)
  const [first, ...rest] = tokens
  // Destructured, not indexed: `noUncheckedIndexedAccess` is on for this tree, so `tokens[0]` is
  // `string | undefined` and every read would need a guard (the CI build line proved it).
  if (first === undefined) return { kind: 'unknown-subcommand', name: '' }
  const name = first.toLowerCase()
  // The host walk is permissive: the def is resolved FROM the positionals, and
  // only then can its declared flags judge an unknown one.
  const walked = walkFlags(rest, flag => VALUE_FLAGS.includes(flag) ? { name: flag, kind: 'value' } : { name: flag, kind: 'boolean' }, { inlineOnBoolean: 'store' })
  if (!walked.ok) {
    return { kind: walked.kind === 'missing-value' ? 'missing-value' : 'unknown-flag', name, flag: walked.flag }
  }
  const flags = walked.flags
  const positionals = walked.positionals
  // K1-07: a flag the resolved command does not declare is a SYNTAX failure, not
  // a silently accepted boolean. Resolution uses the same table dispatch uses.
  const def = hostCommandDefForCommand({ name, positionals })
  // P1-2: the table now declares positional arity; the parser enforces it so
  // handlers read `positionals` instead of slicing the raw line.
  if (def !== undefined && def.forwards !== true) {
    // `words` beyond the first consume positional tokens (maintain status <id>).
    const arity = declarationArity(def.positional.map(item => item.required), def.positional.some(item => item.variadic === true), def.positional.length, def.words.length - 1)
    if (!arityAccepting(positionals.length, arity)) return { kind: 'unknown-subcommand', name }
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
