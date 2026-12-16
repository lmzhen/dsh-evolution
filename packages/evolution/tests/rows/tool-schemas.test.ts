/**
 * P1 regression guard (Round 11): every family model tool's parameters/output schema must be
 * acceptable to rc.2 `assertSupportedJsonSchema` (platform tools/src/entries.ts). The platform
 * rejects a property-level `required: true` (JSON Schema draft-4 style; required is an object-level
 * string array); a rejected output schema makes `tools.register` throw, so the tool silently never
 * enters the catalog (real host showed 34 tools, missing skill_manage/memory/skill_search).
 *
 * This test walks the real schemas produced by the row factories with a platform-equivalent shape
 * checker and also scans source for the forbidden property-level form (covers inline schemas such
 * as maintenance_probe). A real-host mock-model run re-verifies registration/all after packaging.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createSkillManageTool } from '../../src/rows/skill-authoring.ts'
import { createMemoryTool } from '../../src/rows/memory.ts'
import { createSkillSearchTool } from '../../src/rows/skill-search.ts'
import { createMergeStageTool } from '../../src/domain/merge/stage-tool.ts'
import { registerToolSafely } from '../../src/rows/row-kit.ts'
import { EvolutionError } from '../../src/shared/errors.ts'

interface SchemaNode { [key: string]: unknown }

/** rc.2-shaped JSON-schema subset check: object-level `required` arrays only, known props, valid types. */
function checkSchema(node: unknown, where: string, problems: string[]): void {
  if (Array.isArray(node)) { node.forEach((item, i) => checkSchema(item, `${where}[${i}]`, problems)); return }
  if (node === null || typeof node !== 'object') return
  const n = node as SchemaNode
  if ('required' in n) {
    if (!Array.isArray(n.required)) {
      problems.push(`${where}: property-level 'required' must be an object-level array (got ${typeof n.required})`)
    } else {
      const props = n.properties
      for (const key of n.required) {
        if (typeof key !== 'string') problems.push(`${where}.required: non-string entry`)
        else if (props === null || typeof props !== 'object' || !(key in (props as SchemaNode))) problems.push(`${where}.required: "${key}" is not declared in properties`)
      }
    }
  }
  if (n.type !== undefined && !['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'].includes(String(n.type))) problems.push(`${where}: unsupported type ${String(n.type)}`)
  if (n.type === 'object' && n.properties !== undefined && (n.properties === null || typeof n.properties !== 'object' || Array.isArray(n.properties))) problems.push(`${where}: properties must be an object`)
  if (n.type === 'array' && n.items !== undefined) checkSchema(n.items, `${where}.items`, problems)
  if (n.properties !== null && typeof n.properties === 'object') {
    for (const [key, child] of Object.entries(n.properties as SchemaNode)) checkSchema(child, `${where}.properties.${key}`, problems)
  }
  if (Array.isArray(n.enum)) { /* enum entries are values, not schemas */ }
  else if (n.enum !== undefined) problems.push(`${where}: enum must be an array`)
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    if (n[key] !== undefined) { if (!Array.isArray(n[key])) problems.push(`${where}.${key}: must be an array`); else (n[key] as unknown[]).forEach((c, i) => checkSchema(c, `${where}.${key}[${i}]`, problems)) }
  }
}

function validateTool(tool: { name: string; parameters: unknown; output?: { schema?: unknown } }): void {
  const problems: string[] = []
  checkSchema(tool.parameters, 'parameters', problems)
  checkSchema(tool.output?.schema, 'output.schema', problems)
  assert.deepEqual(problems, [], `${tool.name}: platform-invalid schema: ${problems.join('; ')}`)
}

test('tool schemas: all family model tool declarations are rc.2 JSON-schema valid (no property-level required)', () => {
  const tools = [
    createSkillManageTool({} as never),
    createMemoryTool({} as never),
    createSkillSearchTool({} as never),
    createMergeStageTool({} as never) as unknown as { name: string; parameters: unknown; output?: { schema?: unknown } },
  ] as Array<{ name: string; parameters: unknown; output?: { schema?: unknown } }>
  for (const tool of tools) validateTool(tool)
  // Output schemas must declare an object-level required array, not per-property flags.
  for (const tool of tools) {
    const schema = tool.output?.schema as SchemaNode | undefined
    if (schema?.type === 'object') assert.ok(Array.isArray(schema.required), `${tool.name}: object-level required[] missing`)
  }
})

test('tool schemas: source rows/ and merge stage tool contain no property-level `required: true`', () => {
  // Resolve from this file, not cwd: works in both the flat tree and an overlay (packages/evolution/evolution).
  const src = fileURLToPath(new URL('../../src', import.meta.url))
  const files = [
    ...readdirSync(join(src, 'rows')).filter((f) => f.endsWith('.ts')).map((f) => join(src, 'rows', f)),
    join(src, 'domain', 'merge', 'stage-tool.ts'),
  ]
  const offenders: string[] = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    // Match `required: true` inside schema literals (property-level); object-level form is `required: [...]`.
    if (/['"]?required['"]?\s*:\s*(?:true|!0)\b/.test(text)) offenders.push(file.slice(src.length + 1))
  }
  assert.deepEqual(offenders, [], `property-level required:true rejected by rc.2 assertSupportedJsonSchema: ${offenders.join(', ')}`)
})

test('registerToolSafely: a throwing tools.register is recorded as diagnostics (not silently lost) and success attaches disposer', () => {
  const recorded: Array<{ area: string; code: string; detail?: string }> = []
  const diagnostics = { record: (area: string, event: { code: string; detail?: string }) => { recorded.push({ area, ...event }) }, snapshot: () => [] }
  const effects: Array<() => void> = []
  const scope = { effect: (execute: () => (() => void) | void) => { const d = execute(); if (typeof d === 'function') effects.push(d) } }
  registerToolSafely(scope, diagnostics, 'broken_tool', () => ({ name: 'broken_tool' }), () => { throw new Error('invalid output schema') })
  assert.equal(effects.length, 0)
  assert.equal(recorded.length, 1)
  assert.equal(recorded[0]!.area, 'rows')
  assert.equal(recorded[0]!.code, 'tool.register-failed')
  assert.match(recorded[0]!.detail ?? '', /broken_tool: invalid output schema/)
  let disposed = false
  registerToolSafely(scope, diagnostics, 'good_tool', () => ({ name: 'good_tool' }), () => () => { disposed = true })
  assert.equal(effects.length, 1)
  effects[0]!()
  assert.equal(disposed, true)
})

test('registerToolSafely: model-visible EvolutionError message carries code + primitive params (D2)', async () => {
  type Captured = { execute?: (args: unknown, exec: unknown) => Promise<unknown> }
  let first: Captured | undefined
  let second: Captured | undefined
  const scope = { effect: () => {} }
  const ok = () => () => {}
  registerToolSafely<Captured>(scope, undefined, 'tool_params', () => ({
    execute: async () => { throw new EvolutionError('PLAN_INVALID', { reason: 'summary-required' }) },
  }), (tool) => { first = tool; return ok() })
  await assert.rejects(() => first!.execute!({}, {}), (error: unknown) => {
    assert.ok(error instanceof EvolutionError)
    assert.equal(error.code, 'PLAN_INVALID')
    assert.equal(error.message, '[PLAN_INVALID] (reason=summary-required)')
    return true
  })
  registerToolSafely<Captured>(scope, undefined, 'tool_human', () => ({
    execute: async () => { throw new EvolutionError('SKILL_INVALID', { field: 'frontmatter' }, 'SKILL.md must open with YAML frontmatter') },
  }), (tool) => { second = tool; return ok() })
  await assert.rejects(() => second!.execute!({}, {}), (error: unknown) => {
    assert.ok(error instanceof EvolutionError)
    assert.equal(error.code, 'SKILL_INVALID')
    assert.equal(error.message, '[SKILL_INVALID] SKILL.md must open with YAML frontmatter (field=frontmatter)')
    return true
  })
  // Success path passes through unchanged.
  let third: Captured | undefined
  registerToolSafely<Captured>(scope, undefined, 'tool_ok', () => ({ execute: async () => ({ ok: true }) }), (tool) => { third = tool; return ok() })
  assert.deepEqual(await third!.execute!({}, {}), { ok: true })
})
