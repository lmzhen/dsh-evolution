// @tier fast
import { describe, expect, it } from 'vitest'
import { parseSubcommand } from '../src/parse.ts'

describe('boolean flags reject an attached value (G2)', () => {
  it('refuses --dry-run=false instead of executing the real migration', () => {
    const parsed = parseSubcommand('migrate state --dry-run=false')
    expect(parsed).toMatchObject({ kind: 'unknown-flag', flag: 'dry-run=false' })
  })

  it('refuses a boolean with any attached value', () => {
    expect(parseSubcommand('migrate state --revert=yes')).toMatchObject({ kind: 'unknown-flag' })
  })

  it('still accepts a value flag with =', () => {
    const parsed = parseSubcommand('migrate state --to=v2')
    expect(parsed).not.toHaveProperty('kind')
    expect((parsed as unknown as { flags: Map<string, string | true> }).flags.get('to')).toBe('v2')
  })
})
