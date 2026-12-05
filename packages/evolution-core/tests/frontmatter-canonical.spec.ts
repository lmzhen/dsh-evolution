// @tier fast
import { describe, expect, it } from 'vitest'
import { joinFrontmatter, parseFrontmatter, renameFrontmatterName, splitFrontmatter } from '../src/frontmatter.ts'
import { planExtract, projectExtractBodies, type OwnerDecision } from '../src/extract-plan.ts'

const LF = String.fromCharCode(10)
const SOURCE = ['---', 'name: source', 'description: source fixture.', '---', '', '# Source', '', 'Intro.', '', '## Details', '', 'A reusable detail line.', '', '## Usage', '', 'Use it with care.'].join(LF)
const TARGET = ['---', 'name: target', 'description: target fixture.', '---', '', '# Target', '', 'Existing.', ''].join(LF)
const COVERED: OwnerDecision = { mode: 'covered', name: 'target', triggerCovers: true, outcomeCovers: true, reason: 'covers' }

describe('canonical frontmatter (G2)', () => {
  it('always separates the closing fence from a body without a leading LF', () => {
    const parts = splitFrontmatter(SOURCE)
    expect(parts).not.toBeNull()
    if (parts === null) return
    expect(joinFrontmatter(parts, '# Body')).toBe(parts.header + LF + '# Body')
    expect(joinFrontmatter(parts, '\n# Body')).toBe(parts.header + '\n# Body')
  })

  it('renames quoted and unquoted name keys without changing the rest of the header', () => {
    const quoted = ['---', '"name": old', 'description: keep', '---', '', '# Old', '', 'Body.'].join(LF)
    const renamed = renameFrontmatterName(quoted, 'new-name')
    expect(renamed).toContain('name: new-name')
    expect(renamed).toContain('description: keep')
    expect(renamed).not.toContain('"name": old')
    expect(renamed).toContain('# Old')
    const spaced = ['---', 'name : old', '---', '', '# Old'].join(LF)
    expect(renameFrontmatterName(spaced, 'new-name')).toContain('name: new-name')
  })

  it('keeps CRLF and a non-quoted header byte-identical outside the name', () => {
    const crlf = SOURCE.replace(/\n/g, '\r\n')
    const renamed = renameFrontmatterName(crlf, 'renamed')
    expect(renamed.startsWith('---\r\nname: renamed\r\ndescription: source fixture.\r\n---\r\n')).toBe(true)
    expect(parseFrontmatter(renamed)?.frontmatter.name).toBe('renamed')
  })

  it('extracts without destroying the source frontmatter block', () => {
    const plan = planExtract({
      body: '\n\n# Source\n\nIntro.\n\n## Details\n\nA reusable detail line.\n\n## Usage\n\nUse it with care.',
      sourceName: 'source',
      targetName: 'target',
      targetExists: true,
      outcome: 'extract',
      owner: COVERED,
      requests: [{ heading: 'Details' }],
      sourceFiles: [],
      targetFiles: [],
    })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const projected = projectExtractBodies(plan.plan, SOURCE, TARGET)
    expect(projected.ok).toBe(true)
    if (!projected.ok) return
    expect(projected.projection.sourceAfter).toContain('---\n\n# Source')
    expect(parseFrontmatter(projected.projection.sourceAfter)).not.toBeNull()
  })
})
