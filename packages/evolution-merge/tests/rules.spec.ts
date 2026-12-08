// @tier pre-tag
// SYS-G8-AUTHORING (P1-05): the staged-tree rule gate is buildValidationPlan —
// the former validateStagedTree rules moved into it, so one violation has one
// finding. This spec holds the gate's rule vocabulary.
import { expect, it } from 'vitest'
import { DEFAULT_SKILL_LIMITS } from '@deepseek-ai/dsh-evolution-core'
import { limitsSnapshotOf } from '../src/domain/merge-limits.ts'
import { buildValidationPlan } from '../src/domain/validation-plan.ts'
import { hasBlockingFinding } from '../src/index.ts'

const BODY = (extra = ''): string => ['---', 'name: umbrella', 'description: short', '---', '', '# umbrella', '', extra, ''].join('\n')
const limits = limitsSnapshotOf(DEFAULT_SKILL_LIMITS)
const gate = (tree: { target: string; body: string; files: readonly { readonly path: string; readonly content: string }[] }) =>
  buildValidationPlan({ tree, target: tree.target, limits }).findings

it('accepts a clean staged tree', () => {
  const findings = gate({
    target: 'umbrella',
    body: BODY('See references/x.md'),
    files: [{ path: 'references/x.md', content: 'x' }],
  })
  expect(findings).toEqual([])
  expect(hasBlockingFinding(findings)).toBe(false)
})

it('does not carry a second admission or LLM-judge rule into the gate', () => {
  const findings = gate({ target: 'umbrella', body: BODY('See references/x.md'), files: [{ path: 'references/x.md', content: 'x' }] })
  expect(findings).toEqual([])
  expect(findings.every(f => !/judge|admission/i.test(f.rule))).toBe(true)
})

it('blocks bad frontmatter, unsafe paths and missing references', () => {
  const findings = gate({
    target: 'umbrella',
    body: BODY('See references/missing.md'),
    files: [{ path: '../x', content: 'x' }],
  })
  expect(findings.some(f => f.rule === 'path' && f.severity === 'block')).toBe(true)
  // The body-reference violation is ONE finding under the q09-forward name
  // (the deleted validateStagedTree rule 'refs-pair' duplicated it).
  expect(findings.some(f => f.rule === 'q09-forward' && f.severity === 'block')).toBe(true)
  expect(findings.some(f => f.rule === 'refs-pair')).toBe(false)
  expect(hasBlockingFinding(findings)).toBe(true)
  const allowed = new Set(['frontmatter', 'path', 'limit', 'threat', 'placeholder', 'desc-length', 'q09-forward', 'q09-reverse', 'q09-orphan', 'q09-undeclared', 'support-conflict'])
  expect(findings.every(f => allowed.has(f.rule) && f.message.length > 0)).toBe(true)
  expect(findings.every(f => !/judge|admission/i.test(f.rule))).toBe(true)
})

it('warns for placeholders and long descriptions without blocking', () => {
  const long = 'a'.repeat(80)
  const body = ['---', 'name: umbrella', 'description: ' + long, '---', '', 'TODO', ''].join('\n')
  const findings = gate({ target: 'umbrella', body, files: [] })
  // placeholder and desc-length are warnings; the body has no malformed frontmatter.
  expect(findings.some(f => f.rule === 'placeholder' && f.severity === 'warn')).toBe(true)
  expect(findings.some(f => f.rule === 'desc-length' && f.severity === 'warn')).toBe(true)
  expect(findings.filter(f => f.severity === 'block')).toEqual([])
})
