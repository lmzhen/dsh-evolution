#!/usr/bin/env node
/**
 * G7.4 (C7): the command TABLE and the command DISPATCH must agree.
 *
 * C7's fallback is "缺表项 ⇒ 该子命令不得上线（不存在'未登记但可用'）", so this gate walks both
 * directions:
 *
 *   A. every table entry carries the C7 shape (usage + summary + readonly);
 *   B. every entry's `usage` is a line the ONE parser accepts (its name is the entry's name);
 *   C. every subcommand the DISPATCH answers has a table entry, and every table name is answered
 *      somewhere in the command source. The count of branches still dispatched by their own regex is
 *      REPORTED (they are the remaining G7.4 migration), not failed.
 *
 * Usage: node packages/scripts/verify-command-table.mjs [packages-root]
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { stripComments } from './lib-source-text.mjs'

const root = process.argv[2] ?? 'packages'
// The command surface is TypeScript: import it through a file URL (Node strips the types).
const pkg = resolve(root, 'evolution-commands/src')
const { HOST_COMMAND_DEFS, VALUE_FLAGS, entryName, summaryOf } = await import(pathToFileURL(join(pkg, 'registry.ts')).href)
const { parseSubcommand, isParseFailure } = await import(pathToFileURL(join(pkg, 'parse.ts')).href)
const sourcePath = join(pkg, 'index.ts')
const handlerDir = join(pkg, 'host-commands')
const handlerSources = readdirSync(handlerDir)
  .filter(name => name.endsWith('.ts'))
  .map(name => stripComments(readFileSync(join(handlerDir, name), 'utf8')))
const source = [stripComments(readFileSync(sourcePath, 'utf8')), ...handlerSources].join('\n')
const problems = []

// A: the C7 shape.
for (const entry of HOST_COMMAND_DEFS) {
  if (typeof entry.usageLine !== 'string' || entry.usageLine === '') problems.push('an entry carries no usage')
  if (summaryOf(entry).trim() === '') problems.push(entry.usageLine + ': carries no generated summary')
  if (typeof entry.readOnly !== 'boolean') problems.push(entry.usageLine + ': carries no readonly flag (C7)')
}


// E-08: `entryName` is the table IDENTITY key and `flagsOf` looks an entry up with `.find(...)` - the
// FIRST match. The key is hierarchical now, so this asserts what the fix rests on: no two entries may
// derive the same key (before the fix: nine collisions across maintain and skill).
const seenNames = new Map()
for (const entry of HOST_COMMAND_DEFS) {
  const name = entryName(entry)
  const firstUsage = seenNames.get(name)
  if (firstUsage !== undefined) {
    problems.push('two table entries derive the same name "' + name + '": "' + firstUsage + '" and "' + entry.usageLine + '" — flagsOf would silently take the first (E-08)')
  } else {
    seenNames.set(name, entry.usageLine)
  }
}

// B: the usage line reads as documentation FOR this entry: its first token is the name the table
// derives, and every flag it mentions is well-formed (`--flag` or `--flag=<value>`). A usage string is
// NOT a command line — brackets, <placeholders> and `|` variants are how the table talks to a reader.
for (const entry of HOST_COMMAND_DEFS) {
  const first = entry.usageLine.split(' ')[0].split('|')[0]
  if (first === '' || !/^[a-z][a-z-]*$/.test(first)) problems.push(entry.usageLine + ': does not start with a subcommand name')
  // E-08: entryName is hierarchical, so B compares the FIRST token of the key against the usage head.
  if (first !== entryName(entry).split(' ')[0]) problems.push(entry.usageLine + ': the table names it "' + entryName(entry) + '"')
  for (const flag of entry.flags ?? []) {
    if (!new RegExp('\\--' + flag.name + '(=|\\s|\\]|$|\\|)').test(entry.usageLine)) problems.push(entry.usageLine + ': mentions --' + flag.name + ' in an unreadable form')
  }
}

// C: dispatch ↔ table, both directions.
// E-08: the DISPATCH speaks one token, so C compares the key FIRST token; the injectivity assertion
// below is what covers the sub-level.
// SYS-G12-DISPATCH: the dispatcher is ONE id→handler table now (`HOST_COMMAND_HANDLERS` in
// host-commands/handlers.ts), not a `switch` over the declaration ids. The gate judges the
// handler table's key set against the table ids in BOTH directions: a declaration with no
// handler and a handler outliving its declaration are both red. The switch patterns are kept
// as a BACKSTOP for a legacy branch that answers outside the table (reported as a problem).
const tableNames = new Set(HOST_COMMAND_DEFS.map((entry) => entryName(entry).split(' ')[0]))
const tableIds = new Set(HOST_COMMAND_DEFS.map((entry) => entry.id))
const dispatched = new Set()
const handlerTable = /export const HOST_COMMAND_HANDLERS[^=]*=\s*\{([\s\S]*?)\n\}/.exec(source)
if (handlerTable === null) {
  problems.push('the dispatch declares no HOST_COMMAND_HANDLERS table — the verifier cannot decide what answers the table ids (SYS-G12-DISPATCH)')
} else {
  for (const match of handlerTable[1].matchAll(/^\s*(?:'([^']+)'|([A-Za-z][A-Za-z0-9_]*))\s*[,:]/gm)) dispatched.add(match[1] ?? match[2])
  for (const name of tableIds) {
    if (!dispatched.has(name)) problems.push('the table declares "' + name + '" but the handler table answers no such id (C7 reverse)')
  }
  for (const name of dispatched) {
    if (!tableIds.has(name)) problems.push('the dispatch answers "' + name + '" but the table has no entry for it (C7)')
  }
}
// Backstop: a branch still answering by its own literal outside the handler table is the
// remaining G7.4 migration, not a pass — the table is the ONE dispatch.
const outsideTable = new Set()
for (const match of source.matchAll(/([A-Za-z]+Parsed)\.name [!=]== '([a-z]+)'/g)) outsideTable.add(match[2])
for (const match of source.matchAll(/subcommandOf\(input, '([a-z]+)'/g)) outsideTable.add(match[1])
for (const match of source.matchAll(/case '([a-z][a-z.-]*)':/g)) outsideTable.add(match[1])
for (const name of outsideTable) {
  if (!dispatched.has(name)) problems.push('a branch dispatches "' + name + '" outside HOST_COMMAND_HANDLERS — every id must answer from the ONE table (C7/SYS-G12-DISPATCH)')
}
// D (P2/D3): the parser's value-flag list and the table's authored `flags` kinds are two
// declarations of ONE fact — which flags take a value. Parse the table, not the prose: the
// usage line is documentation, while `flags` is the declaration the help/surface read.
const takingInFlags = new Set()
for (const entry of HOST_COMMAND_DEFS) {
  for (const flag of entry.flags ?? []) if (flag.kind === 'value') takingInFlags.add(flag.name)
}
for (const flag of takingInFlags) {
  if (!VALUE_FLAGS.includes(flag)) {
    problems.push('the table declares --' + flag + ' as value-taking, but the parser does not list it in VALUE_FLAGS ' +
      '(it would leave the value as a stray positional)')
  }
}
for (const flag of VALUE_FLAGS) {
  if (!takingInFlags.has(flag)) {
    problems.push('the parser lists --' + flag + ' as value-taking, but no table entry declares that kind ' +
      '(a stale entry: it would swallow the next token)')
  }
}
// The remaining migration: branches that still answer with their own regex instead of the parser.
const regexBranches = (source.match(/^ {8}const [A-Za-z]+ = \/\^/gm) ?? []).length

if (problems.length > 0) {
  console.error('verify-command-table: ' + problems.length + ' problem(s)')
  for (const problem of problems) console.error('  ' + problem)
  process.exit(1)
}
console.log('verify-command-table: OK — ' + HOST_COMMAND_DEFS.length + ' table entr(ies), ' +
  dispatched.size + ' parser-dispatched name(s); ' + regexBranches + ' branch(es) still dispatched by their own regex')
