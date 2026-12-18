#!/usr/bin/env node
// Re-extract embedded frozen constants and compare with assets-0.70.1.json (DCR-11 item-level gate).
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(process.argv[2] ?? join(import.meta.dirname, '../../..'))
const ledgers = JSON.parse(readFileSync(join(import.meta.dirname, 'ledgers.json'), 'utf8'))
const baseline = ledgers.assetsBaseline
const retired = new Set(ledgers.retiredAssets?.assets ?? [])
const allowedChanged = new Set(ledgers.allowedAssets?.assets ?? [])
const tsPath = process.env.DSH_EVOLUTION_TYPESCRIPT ?? join(root, 'node_modules/typescript/lib/typescript.js')
const ts = (await import(pathToFileURL(tsPath).href)).default
const selected = {
  'packages/evolution/src/rows/memory.ts': ['MEMORY_TOOL_DESCRIPTION', 'MEMORY_TOOL_PARAMETERS', 'MEMORY_TOOL_OUTPUT_SCHEMA', 'DEFAULT_ENTRY_PREVIEW_CHARS', 'DEFAULT_MEMORY_PROVIDER_NAME'],
  'packages/evolution/src/rows/skill-authoring.ts': ['SKILL_MANAGE_DESCRIPTION', 'SKILL_MANAGE_PARAMETERS', 'SKILL_MANAGE_OUTPUT_SCHEMA'],
  'packages/evolution/src/rows/skill-search.ts': ['SKILL_SEARCH_DESCRIPTION', 'SKILL_SEARCH_PARAMETERS', 'SKILL_SEARCH_OUTPUT_SCHEMA', 'HINT_NO_CWD', 'HINT_FAILED'],
  'packages/evolution/src/rows/maintenance.ts': ['MAINTENANCE_PROBE_DESCRIPTION', 'MAINTENANCE_PROBE_PARAMETERS', 'MAINTENANCE_PROBE_OUTPUT'],
  'packages/evolution/src/domain/merge/stage-tool.ts': ['MERGE_STAGE_TOOL_NAME', 'MERGE_STAGE_TOOL_DESCRIPTION'],
  'packages/evolution/src/domain/review/prompts.ts': ['INJECT_MEMORY_REVIEW_PROMPT', 'INJECT_SKILL_REVIEW_PROMPT', 'INJECT_COMBINED_REVIEW_PROMPT', 'INJECT_COMPLETION_SKILL_REVIEW_PROMPT', 'REVIEW_PROMPTS', 'AUX_COMPLETION_INSTRUCTION'],
  'packages/evolution/src/platform/commands.ts': ['EVOLUTION_COMMANDS', 'EVOLUTION_COMMAND_IDS'],
  'packages/evolution/src/shared/contract.ts': ['API_ROUTES', 'API_LIMITS', 'API_ERROR_CODES'],
  'packages/evolution/src/domain/skills/skill-write-service.ts': ['SKILL_ACTIONS', 'SKILL_ACTION_REQUIRED_FIELDS'],
}
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const actual = []
for (const [file, names] of Object.entries(selected)) {
  let source
  try {
    source = readFileSync(join(root, file), 'utf8')
  } catch {
    for (const name of names) actual.push({ file, symbol: name, sha256: null })
    continue
  }
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found = new Map()
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) found.set(declaration.name.text, declaration.getText(sf))
    }
  }
  for (const name of names) actual.push({ file, symbol: name, sha256: found.has(name) ? sha256(found.get(name)) : null })
}
const expected = baseline.assets
const changed = []
const missing = []
const extra = []
const retiredSeen = []
const approved = []
const key = (item) => `${item.file}::${item.symbol}`
const expectedMap = new Map(expected.map((item) => [key(item), item]))
const actualMap = new Map(actual.map((item) => [key(item), item]))
for (const [id, value] of expectedMap) {
  const now = actualMap.get(id)
  if (now === undefined || now.sha256 === null) {
    if (retired.has(id)) retiredSeen.push(id)
    else missing.push(id)
  }
  else if (now.sha256 !== value.sha256) {
    if (allowedChanged.has(id)) approved.push({ id, old: value.sha256, new: now.sha256 })
    else changed.push({ id, old: value.sha256, new: now.sha256 })
  }
}
for (const id of actualMap.keys()) if (!expectedMap.has(id)) extra.push(id)
const report = { root, checked: expected.length, changed, missing: missing, extra, retired: retiredSeen, approved }
console.log(JSON.stringify(report, null, 2))
if (changed.length || missing.length || extra.length) process.exit(1)
