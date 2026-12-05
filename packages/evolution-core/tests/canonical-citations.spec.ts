// @tier fast
import { describe, expect, it } from 'vitest'
import { resolveCitations } from '../src/citations.ts'
import { redactSecrets } from '../src/redact.ts'

const files = ['references/x.md', 'references/archive', 'references/archive/old.md']

describe('canonical citations (G2)', () => {
  it('pairs fences by character and length (a 3-backtick line cannot close 4 backticks)', () => {
    const body = ['````md', '```', 'references/inside.md', '```', '````', 'references/outside.md'].join('\n')
    const report = resolveCitations({ content: body, file: 'SKILL.md', files })
    const inside = report.refs.find(ref => ref.raw === 'references/inside.md')
    const outside = report.refs.find(ref => ref.raw === 'references/outside.md')
    expect(inside?.kind).toBe('fence')
    expect(outside?.kind).toBe('citation')
  })

  it('treats a Markdown link to a directory as a citation', () => {
    const report = resolveCitations({ content: 'See [the archive](references/archive/) for history.', file: 'SKILL.md', files })
    expect(report.refs.map(ref => ref.target)).toContain('references/archive')
    expect(report.dangling).toEqual([])
  })

  it('stays linear on a long line of repeated valid tokens', () => {
    const content = 'references/x.md '.repeat(8_000)
    const started = performance.now()
    const report = resolveCitations({ content, file: 'SKILL.md', files })
    const elapsed = performance.now() - started
    expect(report.truncated).toBe(true)
    expect(elapsed).toBeLessThan(500)
  })
})

describe('bounded PEM redaction (G2)', () => {
  it('masks a complete PEM block', () => {
    const block = ['-----BEGIN PRIVATE KEY-----', 'abc', '-----END PRIVATE KEY-----'].join('\n')
    expect(redactSecrets(block)).toBe('<redacted-private-key>')
  })

  it('does not go quadratic on a flood of unterminated BEGIN lines', () => {
    const flood = '-----BEGIN PRIVATE KEY-----\n'.repeat(10_000)
    const started = performance.now()
    const out = redactSecrets(flood)
    expect(out).toContain('BEGIN PRIVATE KEY')
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
