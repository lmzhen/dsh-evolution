#!/usr/bin/env node
/**
 * Four-channel parity guard (G5/S5.1).
 *
 * The registry in `evolution-core/src/params.ts` is the single source for a
 * parameter's NAME. Four surfaces then spell that name where a user or a script
 * reads it: the deployment carriers (evolution-policy's schema and the plugin
 * rows), `/evolution params` and `/evolution policy set` (the command face), the
 * doctor divergence section, and the generated artifacts (`PARAMETERS.md` plus the
 * settings-UI package's generated field list). This guard asserts that every
 * id-shaped literal those channels carry is a registry id; that every E3 row is a field of
 * its OWNER's row Config schema AND carries .volatile() — since G1 the platform validates
 * a settings write against that row Config (the profile entry's config), and only a
 * volatile field is writable at all, and that the owner turns the platform's own auto-generated
 * form OFF (`settings.configure({ auto: false })`) — otherwise that row carries two pages editing
 * it — so a registered knob has somewhere to land, a way to change, and exactly one page;
 * and that the generated artifacts carry EXACTLY the registry's ids, so a
 * hand edit in either one fails here even before the byte-level freshness check runs.
 *
 * Canonical names only: a deprecated alias must never appear in a writable
 * channel or in either generated artifact (writes refuse it, and the document
 * would teach a name the reader cannot use).
 *
 * Warn mode by default, --strict fails loud (family convention for a gate step's
 * first releases; the family gate runs it with --strict).
 *
 * Usage: node verify-param-channel-parity.mjs <evolution-root> [--strict]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readNamespaces, readRegistry } from './lib-param-registry.mjs'
import { ownerPackageOf, ownerSourceOf } from './lib-param-owners.mjs'

/** Quoted literals that look like a parameter name: camelCase or dotted, >= 6 chars. */
const ID_SHAPED = /'([a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)?)'/g

/** Non-parameter literals these files legitimately carry (spelled here once). */
const ALLOWED = new Set([
  'live', 'restart', 'none', 'chain', 'inject', 'subagent', 'cadence', 'completion', 'both',
  'verify', 'refuse', 'report', 'enforce', 'prune', 'plan', 'apply', 'off', 'json', 'text',
  'settings', 'doctor', 'params', 'policy', 'evolution', 'pending', 'approve', 'reject',
  'release', 'curator', 'skills', 'learn', 'maintain', 'preset', 'restructure', 'replay',
  'mutations', 'restore', 'consolidate', 'unavailable', 'loading', 'ready', 'writable',
  'overridden', 'deployment', 'unregistered', 'user', 'hooks', 'paramSection', 'apply',
])

const argv = process.argv.slice(2)
const rootArg = argv.find(arg => !arg.startsWith('--'))
const root = resolve(rootArg ?? 'packages')
const strict = argv.includes('--strict')
const unknown = argv.filter(arg => arg.startsWith('--') && arg !== '--strict')
if (unknown.length > 0) {
  console.error('verify-param-channel-parity: unknown flag ' + unknown.join(', ') + ' — usage: node verify-param-channel-parity.mjs <evolution-root> [--strict]')
  process.exit(2)
}

/** The deprecated alias literals one file spells (canonical names never fail here). */
function aliasLiterals(path, aliases) {
  const found = new Set()
  for (const match of readFileSync(path, 'utf8').matchAll(ID_SHAPED)) {
    if (aliases.has(match[1])) found.add(match[1])
  }
  return found
}

/** The declaration a schema block hangs off: a module-level `export const Config` or a class
 * `static Config`, either way a `z.object({` on the same line. */
const SCHEMA_ANCHOR = /(?:export const Config|static Config)\b[^\n]*= z\.object\(\{/

/**
 * Source text with comments blanked out.
 *
 * Every text probe in this guard reads CODE, and a whole-line `//` strip is not enough: a trailing
 * `// .volatile()` or a block comment states the same text a real call does, so a probe that
 * accepts it can be satisfied by prose — which is how a gate meant to keep the platform's own form
 * off a row could have been defeated by a comment. `://` survives, so a URL cannot truncate a line
 * before it. String literals are not parsed: a ` // ` inside one truncates its line, which can only
 * make a probe stricter.
 * @param text - the source text.
 * @returns the same text without comments.
 */
import { stripComments } from './lib-source-text.mjs'

/**
 * The keys a schemastery `z.object({ … })` block declares (unquoted identifiers).
 *
 * The block is located by its DECLARATION, not by the first mention of the word: an interface, a
 * doc comment or a prose line above the schema also says `Config`, and slicing from there folded
 * interface members into the key set (and could have emptied the check while the summary still
 * printed a count).
 * @param path - the file carrying the block.
 * @returns the declared keys, or `null` when the file declares no such block.
 */
function schemaKeys(path) {
  const text = stripComments(readFileSync(path, 'utf8'))
  const anchor = SCHEMA_ANCHOR.exec(text)
  if (anchor === null) return null
  const keys = new Set()
  for (const match of text.slice(anchor.index, text.indexOf('})', anchor.index)).matchAll(/^\s{2,}([a-z][A-Za-z0-9]*):/gm)) keys.add(match[1])
  return keys
}

const registry = readRegistry(root)
const namespaces = readNamespaces(root)
const ids = new Set(registry.entries.map(entry => entry.id))
// Every E3 row, WITHOUT the namespace scope: the rule this guard states in its own docblock is
// about the TIER, not about an owner that happens to have registered a settings namespace.
// Scoping here is how evolution-approval.pendingTtlMs shipped as an E3 row that no card renders,
// no write can reach, and the generated field list silently omits.
const e3Entries = registry.entries.filter(entry => entry.tier === 'E3')
const e3 = e3Entries.map(entry => entry.id)
const e3Owners = [...new Set(e3Entries.map(entry => entry.owner))].sort()
const aliases = new Set(Object.keys(registry.aliases))

/** The channels that spell parameter names, and what each one owes the registry. */
const CHANNELS = [
  // The policy row was merged into evolution-core; the old evolution-policy
  // path never existed, and the missing-file branch skipped it silently (SC1c-08).
  { name: 'deployment-carriers', file: join(root, 'evolution-core', 'src', 'policy.ts') },
  { name: 'command-face', file: join(root, 'evolution-commands', 'src', 'params.ts') },
  { name: 'doctor-face', file: join(root, 'evolution-commands', 'src', 'doctor.ts') },
  { name: 'client-field-list', file: join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts') },
]

const problems = []
const notes = []
// An E3 row whose owner publishes no settings namespace has NO user layer at all: the command face
// answers E-315 for it and no card can render it (the platform keys a card by the row's entry id).
for (const owner of e3Owners) {
  if (namespaces[owner] !== undefined) continue
  problems.push('namespace: ' + owner + ' owns E3 row(s) but publishes no settings namespace — those parameters have NO user layer (the command face answers E-315); register the owner in PARAM_NAMESPACES or move its rows to E2')
}
// 1. No channel may spell a DEPRECATED alias: writes refuse it and the generated
// artifacts would teach a name the reader cannot use.
const anyChannelFile = CHANNELS.some(channel => existsSync(channel.file))
for (const channel of CHANNELS) {
  if (!existsSync(channel.file)) {
    if (anyChannelFile) problems.push(channel.name + ': channel file is missing at ' + channel.file + ' — that surface cannot be audited')
    else notes.push(channel.name + ': channel file absent (synthetic/vacuous root; owner checks still run)')
    continue
  }
  for (const literal of aliasLiterals(channel.file, aliases)) {
    problems.push(`${channel.name}: ${channel.file} spells the DEPRECATED alias "${literal}" — write the canonical id the registry declares`)
  }
}

// 2. The deployment carriers declare parameter names in their schema; every key
// they declare must be a registry id (a synonym declared here is a second name
// for one fact).
const policySchema = join(root, 'evolution-core', 'src', 'policy.ts')
if (existsSync(policySchema)) {
  const keys = schemaKeys(policySchema)
  if (keys === null) problems.push('deployment-carriers: ' + policySchema + ' declares no Config schema — the policy carrier check cannot run')
  const declared = [...keys ?? []].filter(key => key !== 'default' && !(key in registry.aliases))
  // The judgement is two-sided on purpose: a declared key is legal when the registry
  // owns it OR when ALLOWED registers it as a non-parameter literal. The length
  // heuristic that used to stand here accepted every short synonym in silence.
  const foreign = declared.filter(key => !ids.has(key) && !ALLOWED.has(key))
  for (const key of foreign) {
    problems.push('deployment-carriers: ' + policySchema + ' declares "' + key + '", which is neither a registry id nor a registered non-parameter literal — a synonym declared here is a second name for one fact')
  }
  notes.push('policy schema keys checked: ' + declared.length + ' (' + (declared.length - foreign.length) + ' registry id(s) or allowed literal(s))')
}


// 3. Every E3 row must be a field of its OWNER's row Config schema, and that field
// must carry .volatile(): since G1 the platform validates a settings write against
// the row Config (the profile entry's config — config-editor/src/index.ts:103), and
// only a volatile field is writable at all (`volatileForm` skips a row that declares
// none, and `isVolatilePath` refuses a write to a non-volatile field —
// settings/src/schema.ts:37-47, settings/src/index.ts:388). Missing either half is a
// knob the card offers whose write has nowhere to land. The reverse direction matters
// too: a VOLATILE field the registry does not carry as an E3 row of that owner is a
// writable knob the cards, the doctor and PARAMETERS.md all miss.
const ROW_CONFIG_ANCHOR = /(?:export const Config|static Config)\b[^\n]*= z\.object\(\{/
/**
 * The top-level fields of a schema block: each key plus its declaration text.
 *
 * The field indent is read from the block (a module-level `export const Config` sits at
 * two spaces, a class `static Config` at four), so a nested object's fields stay part
 * of their parent's text instead of being read as top-level knobs.
 * @param body - the schema block, closing brace included.
 * @returns key to declaration text.
 */
function configFields(body) {
  const first = /^ +[a-z][A-Za-z0-9]*:/m.exec(body)
  if (first === null) return new Map()
  const indent = first[0].length - first[0].trimStart().length
  const field = new RegExp('^ {' + indent + '}([a-z][A-Za-z0-9]*):([\\s\\S]*?)(?=^ {0,' + indent + '}[a-z]|^\\s*\\})', 'gm')
  const fields = new Map()
  // A comment is not a declaration: strip comments before the volatile test, or a field whose
  // comment (whole-line OR trailing) mentions the marker would read as marked, and the platform
  // would refuse the write the card offers.
  for (const match of body.matchAll(field)) fields.set(match[1], stripComments(match[2]))
  return fields
}
for (const owner of e3Owners) {
  const ownedIds = registry.entries.filter(entry => entry.owner === owner && entry.tier === 'E3').map(entry => entry.id)
  if (ownedIds.length === 0) continue
  // A registry id may be OWNER-QUALIFIED (`evolution-approval.pendingTtlMs`) while the row's Config
  // declares the BARE key (`pendingTtlMs`) — the same convention as `skill-catalog.excludeSkillNames`.
  // Looking the qualified id up in the schema block reported a false "declares no such key" for every
  // qualified E3 row; the scope removal is what finally walked into one.
  const configKey = id => id.includes('.') ? id.slice(id.lastIndexOf('.') + 1) : id
  const file = join(root, ownerSourceOf(owner), 'index.ts')
  if (!existsSync(file)) {
    problems.push('owner-config: ' + owner + ' owns ' + ownedIds.length + ' E3 row(s) but has no src/index.ts')
    continue
  }
  const text = readFileSync(file, 'utf8')
  const anchor = ROW_CONFIG_ANCHOR.exec(text)
  if (anchor === null) {
    problems.push('owner-config: ' + owner + ' owns ' + ownedIds.length + ' E3 row(s) but publishes no row Config schema')
    continue
  }
  const end = text.indexOf('})', anchor.index)
  const body = text.slice(anchor.index, end < 0 ? undefined : end + 2)
  const fields = configFields(body)
  const volatile = [...fields].filter(([, declaration]) => declaration.includes('.volatile()'))
  const ownedKeys = ownedIds.map(configKey)
  for (const id of ownedIds) {
    const declaration = fields.get(configKey(id))
    if (declaration === undefined) {
      problems.push('owner-config: ' + owner + ' registers "' + id + '" as E3 but its row Config declares no such key — after the seam removal the settings write would have nowhere to land')
    } else if (!declaration.includes('.volatile()')) {
      problems.push('owner-config: ' + owner + ' registers "' + id + '" as E3 but its row Config field is not .volatile() — the platform skips the row form and refuses the write, so the knob can never be changed')
    }
  }
  for (const [key] of volatile) {
    if (!ownedKeys.includes(key)) {
      problems.push('owner-config: ' + owner + ' marks "' + key + '" .volatile(), which the registry does not carry as an E3 row of this owner — add the row or drop the marker')
    }
  }
  // The THIRD leg of the writability triplet (plan D5: the row must appear ∧ be writable ∧ not be
  // duplicated): without `settings.configure({ auto: false })` the platform keeps its own
  // auto-generated form for that row mounted next to the family's card — the user gets two pages
  // editing one row, and a write on the wrong one looks like it was ignored. It is one line per
  // owner, so the guard reads it directly instead of trusting the G1 batch's commit message.
  // v46 S1.12b (finding 6-1): the OWNER argument is part of the required shape. The previous regex
  // demanded the single-argument call, i.e. it codified the wrong form — the platform looks the
  // presentation up by the fiber it was registered on (settings/src/index.ts:266), so omitting the
  // owner registers the suppression on the settings service's own fiber and a re-mounted row keeps
  // a dead key while the auto form returns.
  // The CODE, not the prose: six of the seven rows document this exact call in a comment, so
  // testing the raw file text let a row pass with the real call deleted (review P0, 0.21.0).
  const code = stripComments(text)
  // T1-08: the suppression now has ONE implementation (`suppressAutoSettings` in
  // evolution-platform); a row that calls that helper has the same effect, so the
  // guard accepts either the literal call or the shared helper.
  const autoOff = /settings\.configure\(\{\s*auto:\s*false\s*\},\s*[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.fiber\s*\)/.test(code)
    || /suppressAutoSettings\([^)]*\)/.test(code)
  const autoOffWithoutOwner = /settings\.configure\(\{\s*auto:\s*false\s*\}\)/.test(code)
  if (autoOffWithoutOwner) {
    problems.push('owner-config: ' + owner + ' calls settings.configure({ auto: false }) WITHOUT an owner — pass the plugin fiber: settings.configure({ auto: false }, ctx.fiber). The presentation is looked up by the registering fiber, so without it a re-mounted row keeps a dead key')
  }
  if (!autoOff) {
    problems.push('owner-config: ' + owner + ' owns ' + ownedIds.length + ' E3 row(s) but never calls settings.configure({ auto: false }, <plugin fiber>) — the platform auto form stays mounted beside our card (two pages for one row)')
  }
  notes.push(owner + ' row Config: ' + fields.size + ' key(s), ' + volatile.length + ' volatile' + (autoOff ? ', auto:false' : ''))
}
// The generated artifacts must carry EXACTLY the ids they are generated from:
// the client field list is the E3 rows, the document is every row.
const clientFile = join(root, 'evolution-ui', 'src', 'panels', 'settings', 'generated-params.ts')
if (!existsSync(clientFile)) {
  if (anyChannelFile) problems.push('client-field-list: generated field list is missing at ' + clientFile + ' — the client channel cannot be audited')
} else {
  const text = readFileSync(clientFile, 'utf8')
  const listed = new Set([...text.matchAll(/\{ id: '([^']+)'/g)].map(match => match[1]))
  for (const id of e3) if (!listed.has(id)) problems.push(`client-field-list: the generated field list is missing "${id}" — rerun gen-param-client-view.mjs`)
  for (const id of listed) if (!e3.includes(id)) problems.push(`client-field-list: the generated field list carries "${id}", which is not an E3 row`)
  notes.push(listed.size + ' generated field(s)')
}

const docFile = join(root, 'PARAMETERS.md')
if (!existsSync(docFile)) {
  if (anyChannelFile) problems.push('document: ' + docFile + ' is missing — the parameter document cannot be audited')
} else {
  const text = readFileSync(docFile, 'utf8')
  const documented = new Set([...text.matchAll(/^\| `([^`]+)` \|/gm)].map(match => match[1]))
  for (const id of ids) if (!documented.has(id)) problems.push(`document: ${docFile} does not document "${id}"`)
  for (const id of documented) if (!ids.has(id)) problems.push(`document: ${docFile} documents "${id}", which the registry does not carry`)
  notes.push(documented.size + ' documented row(s)')
}

// 4. The installer's --mode surface (v46 S2.8, fixture A76): every value the documentation names
// must exist in the installer's MODES (or be one of its aliases). The old parity fixture only
// checked that the flag NAME appeared in INSTALL.md, so `--mode profile-root` — a value the parser
// rejects — sat in three documents (the installer's own help table, INSTALL.md and the registry
// summary that PARAMETERS.md renders) while every gate stayed green.
const installerFile = join(root, 'scripts', 'install-layered.mjs')
if (existsSync(installerFile)) {
  const installer = readFileSync(installerFile, 'utf8')
  const modes = new Set([...( /const MODES = new Set\(\[([^\]]*)\]\)/.exec(installer)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1]))
  // Only the KEYS of the alias map are accepted values (`['variant', 'layered']` — variant is a
  // name a caller may pass; layered is the canonical target it normalizes to).
  const aliases = new Set([...( /const MODE_ALIASES = new Map\(\[([\s\S]*?)\]\)/.exec(installer)?.[1] ?? '').matchAll(/\['([^']+)'/g)].map(match => match[1]))
  if (modes.size === 0) {
    problems.push('installer: no MODES set found in ' + installerFile + ' — the --mode surface cannot be re-derived')
  } else {
    const docSources = [join(root, 'INSTALL.md'), docFile, join(root, 'evolution-core', 'src', 'params.ts')]
    // Three value contexts, and nothing else: `<a|b|c>` after the flag, an inline `--mode value`,
    // and a table cell whose content is a backticked list. Judging every word after the flag
    // matched prose instead of values and would have made the check a false-positive machine.
    /**
     * The values one line names for the flag, from the three shapes the docs actually use:
     * `<a|b|c>` after the flag, an inline `--mode value`, and a table cell listing them in
     * backticks. Anything else on the line is prose — a word-boundary sweep over the whole line
     * matched `Install` as `nstall` and would have made this check a false-positive machine.
     * @param text - the document.
     * @returns the value tokens.
     */
    const modeValues = (text) => {
      const out = []
      for (const match of text.matchAll(/--mode\s*<([^>]*)>/g)) {
        for (const token of match[1].split('|')) if (/^[a-z][a-z-]+$/.test(token.trim())) out.push(token.trim())
      }
      for (const match of text.matchAll(/--mode\s+`([a-z][a-z-]+)`/g)) out.push(match[1])
      for (const match of text.matchAll(/--mode\s+([a-z][a-z-]+)\b/g)) out.push(match[1])
      for (const match of text.matchAll(/`--mode`\s*\|([^\n]*)/g)) {
        for (const inner of match[1].matchAll(/`([a-z][a-z-]+)`/g)) out.push(inner[1])
      }
      return out
    }
    let mentions = 0
    const seenValues = new Set()
    for (const file of docSources) {
      if (!existsSync(file)) continue
      for (const token of modeValues(readFileSync(file, 'utf8'))) {
        mentions += 1
        if (modes.has(token) || aliases.has(token)) continue
        const key = file + ' :: ' + token
        if (seenValues.has(key)) continue
        seenValues.add(key)
        problems.push(file + ': names `--mode ' + token + '`, which the installer does not accept (MODES: ' + [...modes].join(', ') + '; aliases: ' + [...aliases].join(', ') + ')')
      }
    }
    // One note, not one per document (the loop above aggregates the mentions).
    if (mentions === 0) problems.push('no --mode value mention found in the installer docs — the flag surface is documented nowhere (a vacuum pass is not a pass)')
    else notes.push('--mode surface: ' + modes.size + ' mode(s) + ' + aliases.size + ' alias(es) checked against ' + mentions + ' mention(s)')
  }
}

const summary = ids.size + ' id(s), ' + CHANNELS.length + ' channel(s), ' + e3Owners.length + ' E3 owner(s), ' + Object.keys(namespaces).length + ' namespace(s), ' + notes.join(', ')
if (problems.length === 0) {
  console.log('verify-param-channel-parity: OK — ' + summary)
  process.exit(0)
}
const level = strict ? 'FAIL' : 'WARN'
console.error('verify-param-channel-parity: ' + level + ' — ' + problems.length + ' problem(s):')
for (const problem of problems) console.error('  - ' + problem)
console.error('verify-param-channel-parity: fix the channel, not the guard — the registry text in evolution-core/src/params.ts is the single source')
process.exit(strict ? 1 : 0)
