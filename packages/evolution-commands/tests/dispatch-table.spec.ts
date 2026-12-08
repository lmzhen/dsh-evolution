// @tier fast
import { describe, expect, it } from 'vitest'
import { HOST_COMMAND_DEFS, hostCommandDefForCommand } from '../src/host-command-defs.ts'
import { HOST_COMMAND_HANDLERS } from '../src/host-commands/handlers.ts'
import { isParseFailure, parseSubcommand } from '../src/parse.ts'
import { parseCommand, type CommandDef } from '../src/command-catalog.ts'

/**
 * SYS-G12-DISPATCH / SYS-G12-PARSER closure gates.
 *
 * DISPATCH: every declared id must have exactly one handler and no handler may
 * outlive its declaration — the old body had a `switch` over the same ids as
 * `HOST_COMMAND_HANDLERS`, so a new declaration could silently answer from the
 * legacy tail (or not at all).
 *
 * PARSER: the host parser (`parseSubcommand`) and the catalog parser
 * (`parseCommand`) now share one token walk; this matrix pins the rules both
 * answer identically instead of letting one drift.
 */
describe('SYS-G12-DISPATCH: one id→handler table', () => {
  it('declares exactly the ids the handler table answers', () => {
    const declared = HOST_COMMAND_DEFS.map(def => def.id).sort()
    const answered = Object.keys(HOST_COMMAND_HANDLERS).sort()
    expect(answered).toEqual(declared)
  })

  it('resolves each declaration id from its own word form (and slices args after it)', () => {
    const cases: Array<{ line: string; id: string; args: string[] }> = [
      { line: 'pending --detail', id: 'pending', args: [] },
      { line: 'approve rec-1', id: 'approve', args: ['rec-1'] },
      { line: 'curator run', id: 'curator', args: ['run'] },
      { line: 'mutations', id: 'mutations', args: [] },
      { line: 'migrate state --dry-run', id: 'migrate.state', args: [] },
      { line: 'skill history my-skill', id: 'skill.history', args: ['my-skill'] },
      { line: 'skill pin my-skill', id: 'skill.pin', args: ['my-skill'] },
      { line: 'maintain status run-1', id: 'maintain.status', args: ['run-1'] },
      { line: 'maintain report', id: 'maintain.report', args: [] },
      { line: 'maintain handoff run-1', id: 'maintain.handoff', args: ['run-1'] },
      { line: 'maintain cancel', id: 'maintain.cancel', args: [] },
      { line: 'maintain --facts', id: 'maintain', args: [] },
      { line: 'offload my-skill --dry-run', id: 'offload', args: ['my-skill'] },
      { line: 'condense my-skill', id: 'condense', args: ['my-skill'] },
      { line: 'replay', id: 'replay', args: [] },
      { line: 'merge pending', id: 'merge', args: ['pending'] },
    ]
    for (const entry of cases) {
      const parsed = parseSubcommand(entry.line)
      expect(isParseFailure(parsed), entry.line).toBe(false)
      if (isParseFailure(parsed)) continue
      const def = hostCommandDefForCommand(parsed)
      expect(def?.id, entry.line).toBe(entry.id)
      expect(parsed.positionals.slice((def?.words.length ?? 1) - 1), entry.line).toEqual(entry.args)
    }
  })
})

describe('SYS-G12-PARSER: one token walk behind both surfaces', () => {
  const defs: readonly CommandDef[] = [
    {
      id: 'alpha', words: ['alpha'], summaryKey: 's', helpKey: 'h',
      flags: [{ name: 'flag', kind: 'value' }, { name: 'bool', kind: 'boolean' }],
      positional: [{ name: 'tail', kind: 'text', required: false }],
      readOnly: true, needsRun: false, fallback: 'alpha [--flag <v>] [--bool] [tail]',
    },
  ]

  it('accepts both value spellings on the catalog surface too', () => {
    expect(parseCommand(defs, ['alpha', '--flag', 'one'])).toMatchObject({ ok: true, values: { flag: 'one' } })
    expect(parseCommand(defs, ['alpha', '--flag=one'])).toMatchObject({ ok: true, values: { flag: 'one' } })
    // Flag/value ORDER is free on both surfaces.
    expect(parseCommand(defs, ['alpha', '--flag=one', '--bool'])).toMatchObject({ ok: true, values: { flag: 'one', bool: true } })
  })

  it('answers the same three flag failures as the host parser', () => {
    expect(parseCommand(defs, ['alpha', '--flag'])).toEqual({ ok: false, code: 'usage', message: 'missing value for --flag' })
    expect(parseCommand(defs, ['alpha', '--bogus'])).toEqual({ ok: false, code: 'usage', message: 'unknown flag: --bogus' })
    expect(parseCommand(defs, ['alpha', '--bool=1'])).toEqual({ ok: false, code: 'usage', message: 'flag does not take a value: --bool' })
    // The host surface refuses the same two shapes (its own failure kinds).
    expect(parseSubcommand('params --group')).toMatchObject({ kind: 'missing-value', flag: 'group' })
    expect(parseSubcommand('params --bogus')).toMatchObject({ kind: 'unknown-flag', flag: 'bogus' })
    expect(parseSubcommand('migrate state --dry-run=false')).toMatchObject({ kind: 'unknown-flag', flag: 'dry-run=false' })
  })

  it('keeps declared positional arity identical on both surfaces', () => {
    expect(parseCommand(defs, ['alpha', 'x', 'y'])).toEqual({ ok: false, code: 'usage', message: 'usage: alpha [--flag <v>] [--bool] [tail]' })
    expect(parseSubcommand('review memory extra')).toMatchObject({ kind: 'unknown-subcommand', name: 'review' })
  })
})
