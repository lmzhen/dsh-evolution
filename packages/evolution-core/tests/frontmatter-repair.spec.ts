// @tier ci-only
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseFrontmatter } from '../src/frontmatter.ts'

describe('frontmatter parsing edge cases', () => {
  it('C3-02: a BOM-prefixed frontmatter block still parses', () => {
    const bom = '\uFEFF---\nname: notes\ndescription: Existing.\n---\n\n# Notes\n'
    expect(parseFrontmatter(bom)?.frontmatter).toMatchObject({ name: 'notes', description: 'Existing.' })
    expect(parseFrontmatter(bom)?.body).toContain('# Notes')
  })
})
