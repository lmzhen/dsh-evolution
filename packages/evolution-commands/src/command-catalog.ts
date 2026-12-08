/** Family command catalog: one source for parser/help/surface/fallback. */
import { declarationArity, walkFlags } from './parse.ts'
export interface CommandFlagDef { readonly name: string; readonly kind: 'boolean' | 'value'; readonly valueName?: string; readonly repeatable?: boolean; readonly values?: readonly string[]; readonly default?: string; readonly required?: boolean }
export interface CommandPositionalDef { readonly name: string; readonly kind: 'skill' | 'target' | 'runId' | 'id' | 'json' | 'text'; readonly required: boolean; readonly variadic?: boolean }
export interface RowActionDef { readonly id: string; readonly command: string; readonly confirm?: boolean; readonly enabledWhen?: string }
export interface CommandDef { readonly id: string; readonly words: readonly string[]; readonly summaryKey: string; readonly helpKey: string; readonly flags: readonly CommandFlagDef[]; readonly positional: readonly CommandPositionalDef[]; readonly readOnly: boolean; readonly needsRun: boolean; readonly aliases?: readonly string[]; readonly rowActions?: readonly RowActionDef[]; readonly fallback: string; readonly deprecatedAt?: '0.31' | '0.32'; readonly surface?: boolean; readonly usage?: boolean }
export interface CommandSurfaceCommand { readonly id: string; readonly words: readonly string[]; readonly flags: readonly { readonly name: string; readonly kind: 'boolean' | 'value'; readonly valueName?: string; readonly repeatable?: boolean; readonly values?: readonly string[] }[]; readonly positional: readonly { readonly name: string; readonly kind: 'skill' | 'target' | 'runId' | 'id' | 'json' | 'text'; readonly required: boolean; readonly variadic?: boolean }[]; readonly readOnly: boolean; readonly needsRun: boolean; readonly defaults: Readonly<Record<string, string>>; readonly rowActions: readonly { readonly id: string; readonly command: string; readonly confirm: boolean }[]; readonly fallback: string }
export interface CommandSurfaceView { readonly wireVersion: 1; readonly prefix: string; readonly commands: readonly CommandSurfaceCommand[]; readonly fallback: readonly { readonly id: string; readonly command: string }[] }
export type ParsedCommand = { readonly ok: true; readonly id: string; readonly values: Readonly<Record<string, string | true>>; readonly help?: true } | { readonly ok: false; readonly code: 'usage'; readonly message: string }
export function buildSurface(defs: readonly CommandDef[], prefix: string): CommandSurfaceView {
  const defaults = (def: CommandDef): Readonly<Record<string, string>> => Object.fromEntries(def.flags.flatMap(flag => {
    if (flag.default !== undefined) return [[flag.name, flag.default] as const]
    return flag.kind === 'boolean' ? [[flag.name, 'false'] as const] : []
  }))
  return { wireVersion: 1, prefix, commands: defs.filter(def => def.surface !== false).map(def => ({ id: def.id, words: def.words, flags: def.flags, positional: def.positional, readOnly: def.readOnly, needsRun: def.needsRun, defaults: defaults(def), rowActions: (def.rowActions ?? []).map(action => ({ id: action.id, command: action.command, confirm: action.confirm === true })), fallback: def.fallback })), fallback: defs.filter(def => def.surface !== false && (def.rowActions === undefined || def.rowActions.length === 0)).map(def => ({ id: def.id, command: def.fallback })) }
}
export function parseCommand(defs: readonly CommandDef[], argv: readonly string[]): ParsedCommand {
  const verb = argv[0]
  if (verb === undefined || verb === 'help' || verb === '--help' || verb === '-h') return { ok: true, id: 'help', values: {}, help: true }
  // A def's `words` is a prefix of the argv; a longer match wins (maintain status over maintain).
  const candidates = defs.filter(item => item.words.length > 0 && item.words.every((word, index) => argv[index] === word))
  const restOf = (item: CommandDef): readonly string[] => argv.slice(item.words.length)
  const ordered = [...candidates].sort((left, right) => right.words.length - left.words.length)
  const def = ordered.find(item => restOf(item).filter(token => token.startsWith('--')).every(token => {
    const name = token.slice(2).split('=')[0] ?? ''
    return item.flags.some(flag => flag.name === name)
  })) ?? ordered[0]
  if (def === undefined) return { ok: false, code: 'usage', message: 'unknown command: ' + verb }
  const rest = restOf(def)
  // SYS-G12-PARSER: the token walk is the ONE parser's (parse.ts); this surface
  // only maps its structured refusal to the catalog's usage wording.
  const walked = walkFlags(rest, name => def.flags.find(flag => flag.name === name), { strictUnknown: true })
  if (!walked.ok) {
    if (walked.kind === 'unknown-flag') return { ok: false, code: 'usage', message: 'unknown flag: --' + walked.flag }
    if (walked.kind === 'boolean-value') return { ok: false, code: 'usage', message: 'flag does not take a value: --' + walked.flag }
    return { ok: false, code: 'usage', message: 'missing value for --' + walked.flag }
  }
  const values: Record<string, string | true> = {}
  for (const [name, value] of walked.flags) values[name] = value
  for (const flag of def.flags) if (flag.required === true && values[flag.name] === undefined) return { ok: false, code: 'usage', message: 'missing required flag: --' + flag.name }
  const positionals = walked.positionals
  const arity = declarationArity(def.positional.map(item => item.required), def.positional.some(item => item.variadic === true), def.positional.length, 0)
  if (positionals.length < arity.required || positionals.length > arity.max) return { ok: false, code: 'usage', message: 'usage: ' + def.fallback }
  def.positional.forEach((item, index) => { const value = positionals[index]; if (value !== undefined) values[item.name] = value })
  return { ok: true, id: def.id, values }
}
export function aliasRegistration(version: string, def: CommandDef): 'registered' | 'deprecated' | 'removed' {
  if (def.deprecatedAt === undefined) return 'registered'
  const [major, minor] = version.split('.').map(Number)
  const [depMajor = 0, depMinor = 0] = def.deprecatedAt.split('.').map(Number)
  if ((major ?? 0) > depMajor || ((major ?? 0) === depMajor && (minor ?? 0) >= depMinor + 1)) return 'removed'
  if ((major ?? 0) === depMajor && (minor ?? 0) === depMinor) return 'deprecated'
  return 'registered'
}
