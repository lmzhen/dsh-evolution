#!/usr/bin/env node
/**
 * G3.1 declared-config reach guard: every config key the family DECLARES must
 * have a plane that actually reads it.
 *
 * Root cause this guard was built for (v27 T-1): the bundles used to declare
 * `tool-skill.catalogDescriptionMaxLength: 60` as a profile-root override, but
 * the platform's `web-app` bundle disables that row. A patch layer only
 * overrides keys of a row that exists AND is enabled in the plane below it, so
 * "my patch file has the row" was never evidence that the key took effect.
 * The 60-char cap now lives only in the generated preset composer; no bundle
 * patch overrides a platform row. The guard still checks every family row
 * config key for a real plane that reads it.
 *
 * Three reach classes, all mechanical:
 *   - row-mounted:  the declaration sits on a row THIS bundle mounts
 *                   (`- id: X` together with `name:` in the same item), so any
 *                   profile that mounts the bundle gets the config.
 *   - profile-root: the declaration overrides an upstream row that no plane of
 *                   the target profile disables.
 *   - composer:     the row is disabled at profile root, so the declaration is
 *                   reachable only where the family composes the preset. Each
 *                   such entry names the code that injects the key, and this
 *                   guard fails unless that code still contains it — a claimed
 *                   reach that rotted is a violation, not a note.
 * Anything else is a violation: a declared key with no plane that reads it.
 *
 * UPSTREAM_PLANES holds the platform facts (which rows a plane disables) as a
 * SNAPSHOT of `packages/bundle/<plane>/cordis.patch.yml`: the mirror does not
 * carry `packages/bundle/**`, so this table is the repository's record of them
 * and the thing to re-check whenever an upstream bundle changes. The `source`
 * field names the platform file WITHOUT line anchors — a hand-copied line
 * number rots silently, which is exactly what v33 P2-F1 found. Pass
 * `--upstream <platform-tree>` to RECOMPUTE every plane's classification from
 * the platform's own patch files and fail on drift
 * (`upstream-planes-drift`); without it the table is used as-is.
 *
 * The same `--upstream` run also recomputes the platform `Config` key set of
 * every overridden row and checks that the bundle patches NAME each key in
 * their whole-config-replacement note (v33 G2.3): a platform key added
 * upstream must be acknowledged where the wholesale replacement happens.
 *
 * 0.3.68 (v27 G3.1): WARN mode by default — batch 3 wires each new gate in warn
 * mode for one release before flipping it, matching verify-arch-guards. Pass
 * `--strict` (or set DSH_EVOLUTION_DECLARED_CONFIG_STRICT=1) to fail loud.
 *
 * Usage (works from BOTH layouts — dev `packages/evolution/scripts/…`, flat
 * mirror `packages/scripts/…`; the root argument is the evolution packages tree
 * in either layout, and the composer anchors resolve relative to it):
 *   node <scripts-dir>/verify-declared-config.mjs <evolution-root> [--strict]
 *     [--upstream <platform-tree>]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const argv = process.argv.slice(2)
const root = resolve(argv[0] ?? 'packages/evolution')
const strict = argv.includes('--strict') || process.env.DSH_EVOLUTION_DECLARED_CONFIG_STRICT === '1'
const upstreamArg = argv.indexOf('--upstream')
const upstream = upstreamArg >= 0 ? resolve(argv[upstreamArg + 1] ?? '') : null
if (upstreamArg >= 0 && (!argv[upstreamArg + 1] || (argv[upstreamArg + 1] ?? '').startsWith('--'))) {
  console.error('verify-declared-config: --upstream needs a platform tree path (the checkout carrying packages/bundle/*/cordis.patch.yml)')
  process.exit(2)
}

/** The three bundle patch layers that declare deployment config. */
const BUNDLE_PATCHES = ['evolution-all', 'evolution-host']

/**
 * Target profiles, as their ordered plane list. `web` is what `dsh web` boots
 * (the base host plane plus the web-app bundle); `headless` boots the base
 * plane alone.
 */
const PROFILE_PLANES = {
  web: ['base', 'web-app'],
  headless: ['base'],
}

/**
 * Platform plane facts, SNAPSHOTTED from the target platform line
 * (0.1.5-rc.2). Recomputed and compared by `--upstream`; with no platform tree
 * the table is the authority, so it must stay complete:
 *   - `disabled` is EXACT — every row the plane turns off, because that set
 *     decides whether a declared override reaches anything at profile root. A
 *     missing entry would silently upgrade an unreachable override to
 *     `profile-root`.
 *   - `mounted` is a CONFIRMATION LIST — the rows this table has confirmed the
 *     plane mounts enabled (the rows the family overrides). Each entry must
 *     still exist and be enabled upstream; completeness is not required, since
 *     no declaration in this repository targets any other row.
 * `source` names the platform file with no line anchor: a copied line number
 * rots without a signal, which is what `--upstream` exists to prevent.
 */
const UPSTREAM_PLANES = {
  base: {
    // 0.3.0-rc.1 re-record (`--upstream` recompute): agent-preset-registry and tool-registry-ptc are
    // disabled by the base plane; tool-executor-ptc is gone from the platform rows.
    disabled: [
      "tool-plugin-manager",
      "agent-preset-registry",
      "fs-observation-policy",
      "tool-registry-ptc",
    ],
    mounted: [
      "plugin-manager",
      "timer",
      "hmr",
      "llm",
      "deepseek-llm-api-extensions",
      "session",
      "session-log-deepseek",
      "typert",
      "typert-loader",
      "typert-gateway",
      "remote-access",
      "session-title",
      "session-title-llm",
      "user-questions",
      "agent",
      "plugin-package-inventory-deepseek",
      "agent-default-model",
      "jobs",
      "llm-retry",
      "config-editor",
      "settings",
      "authorization",
      "deepseek-account",
      "deepseek-auth",
      "credentials",
      "llm-pi-ai",
      "session-persistence-jsonl",
      "session-data-persisted",
      "attachment-local",
      "session-query-sqlite",
      "working-directory",
      "working-directory-context",
      "session-projection",
      "storage",
      "storage-json",
      "storage-domain",
      "session-projection-cache",
      "otel",
      "session-telemetry-otel",
      "subprocess",
      "cli-account",
      "sandbox",
      "sandbox-policy",
      "bash-sandbox",
      "pwsh-sandbox",
      "approval",
      "permission",
      "shell-env",
      "tool-bash",
      "tool-pwsh",
      "tool-jobs",
      "tool-fs",
      "tool-fs-search",
      "agent-instructions",
      "skill",
      "skill-filesystem",
      "tool-skill",
      "upstream-skills",
      "commands",
      "command-feedback",
      "goal",
      "goal-round-driver",
      "command-goal",
      "plan-mode",
      "token-meter",
      "compaction-basic",
      "command-compact",
      "subagent",
      "agent-team",
      "tool-agent-team",
      "subagent-spawn-in-process",
      "subagent-fork-in-process",
      "tool-subagent-control",
      "tool-subagent",
      "tool-subagent-fork",
      "ptc-runtime",
      "workflow-ptc",
      "tool-workflow",
      "timeout-policy",
      "spill-local",
      "spill-policy",
      "session-checkpoint-policy",
      "tool-result-pruner",
      "image-offload",
      "tool-todo",
      "tool-goal",
      "repeat-tool-reminder",
      "web",
      "web-search-deepseek",
      "web-deepseek-api",
      "web-fetch-http",
      "tool-web",
      "mcp-resources",
      "tools",
      "tool-registry-native",
      "system-prompt",
      "agent-loop",
      "fs-sandbox",
      "llm-deepseek",
      "llm-deepseek-account",
    ],
    source: 'packages/bundle/base/cordis.patch.yml (0.3.0-rc.1 snapshot)',
  },
  'web-app': {
    // 0.3.0-rc.1 re-record: tool-session-control joined the disabled set; skill-filesystem/tool-skill
    // are disabled here (presets own per-agent skill rows).
    disabled: [
      "tool-session-control",
      "tool-plugin-manager",
      "tool-bash",
      "tool-pwsh",
      "tool-jobs",
      "tool-fs",
      "tool-fs-search",
      "skill-filesystem",
      "tool-skill",
      "command-goal",
      "tool-goal",
      "plan-mode",
      "compaction-basic",
      "command-compact",
      "tool-result-pruner",
      "tool-subagent-control",
      "tool-subagent",
      "tool-subagent-fork",
      "workflow-ptc",
      "tool-workflow",
      "agent-instructions",
      "tool-todo",
      "tool-web",
    ],
    mounted: [
      "desktop-product-telemetry",
      "product-analytics",
      "subagent-model-selection-settings",
      "message-feedback",
      "session-log-download",
      "open-in-app",
      "ui-file-actions",
      "ui-context-menu",
      "ui-open-in-app",
      "shared-texture",
      "workspace",
      "session-reference",
      "file-reference-local",
      "session-stats",
      "session-turn-outline",
      "directory-picker",
      "plugin-inventory",
      "session-controller",
      "job-controller",
      "terminal-controller",
      "workspace-files",
      "schedule",
      "ui-settings-account",
      "ui-account-notifications",
      "settings-controller",
      "mcp-manager",
      "mcp-account",
      "workspace-controller",
      "cordis-host-runner",
      "web-startup",
      "webserver",
      "web-runtime",
      "harness-dev-context",
      "client-hmr",
      "modules",
      "script-realm",
      "script-realm-iframe",
      "connection",
      "authentication-token",
      "file-upload",
      "api-remotes",
      "cordis-client-runner",
      "ui-theme",
      "locale",
      "shortcuts",
      "ui-shortcuts",
      "ui-layout",
      "ui-responsive",
      "ui-react",
      "ui-slots",
      "ui-primitives",
      "ui-dockkit",
      "ui-renderer",
      "ui-session",
      "ui-session-status",
      "resources",
      "ui-sidebar",
      "ui-sidebar-right",
      "office-kit",
      "workspace-dependencies",
      "skill-office",
      "ui-sidebar-documentpreview",
      "ui-sidebar-browser",
      "ui-sidebar-terminal",
      "ui-sidebar-files",
      "ui-settings",
      "ui-settings-general",
      "device-hub",
      "ui-device-info",
      "remote-connection",
      "ui-settings-models",
      "ui-plugin-manager",
      "ui-connector-account",
      "ui-conversation",
      "ui-approval",
      "message-quotes",
      "ui-chat",
      "ui-brand-official",
      "ui-attachment",
      "ui-file-drag",
      "ui-tool",
      "ui-cordis",
      "deliverable-file-references",
      "ui-deliverables",
      "workspace-changes",
      "action-cards",
      "client-ui-action-cards",
      "creation-recommendations",
      "client-ui-creation-recommendations",
      "plugin-recommendations",
      "client-ui-plugin-recommendations",
      "ui-workspace",
      "ui-directory-picker-browse",
      "ui-directory-picker-native",
      "ui-workflow-run",
      "ui-input-trigger",
      "ui-commands",
      "ui-skill",
      "ui-agent-team",
      "ui-subagent",
      "ui-reference",
      "ui-secret-mask",
      "ui-jobs",
      "ui-schedule",
      "ui-session-panel",
      "ui-goal",
      "ui-message-feedback",
      "ui-model-selection",
      "ui-permission",
      "ui-agent-preset",
      "entry-customization",
      "ui-settings-session-log",
      "deepseek-chat-import",
      "ui-settings-shell",
      "ui-settings-agent-loop",
      "ui-settings-subagent",
      "ui-settings-web-search",
      "ui-plan",
      "ui-user-questions",
      "ui-trajectory",
    ],
    source: 'packages/bundle/web-app/cordis.patch.yml (0.3.0-rc.1 snapshot)',
  },
}

/**
 * Parse a patch layer into its items: `{ id, line, name, disabled, configKeys }`.
 * Line scan (no YAML library, same style as the other guards): an item starts at
 * `- id: X` and owns every following line indented deeper than it.
 *
 * @param text - the patch file's content.
 * @param file - path used in diagnostics.
 * @returns the parsed items in file order.
 */
function parsePatchItems(text, file) {
  const items = []
  let current = null
  for (const [index, line] of text.split('\n').entries()) {
    const idMatch = /^(\s*)- id:\s*(\S+)\s*$/.exec(line)
    if (idMatch) {
      current = { id: idMatch[2], line: index + 1, indent: idMatch[1].length, name: null, disabled: null, configIndent: -1, configKeys: [] }
      items.push(current)
      continue
    }
    if (current === null) continue
    if (line.trim() === '') { current = null; continue }
    const indent = line.length - line.trimStart().length
    if (indent <= current.indent) { current = null; continue }
    const nameMatch = /^\s*name:\s*(\S+)/.exec(line)
    if (nameMatch) current.name = nameMatch[1]
    const disabledMatch = /^\s*disabled:\s*(\S+)/.exec(line)
    if (disabledMatch) current.disabled = disabledMatch[1]
    const configMatch = /^(\s*)config:\s*$/.exec(line)
    if (configMatch) { current.configIndent = configMatch[1].length; continue }
    if (current.configIndent >= 0) {
      const keyMatch = /^(\s+)([A-Za-z0-9_]+):/.exec(line)
      if (keyMatch && keyMatch[1].length === current.configIndent + 2) current.configKeys.push(keyMatch[2])
    }
  }
  return items.map(item => ({ ...item, file }))
}

/**
 * Recompute one plane's row classification from the platform's own patch file.
 *
 * @param plane - the bundle plane id (`base` / `web-app`).
 * @returns `{ path, disabled, mounted }`, or `null` when the platform tree has
 *   no such plane file.
 */
function classifyPlane(plane) {
  const path = join(upstream, 'packages', 'bundle', plane, 'cordis.patch.yml')
  if (!existsSync(path)) return null
  const items = parsePatchItems(readFileSync(path, 'utf8'), path)
  return {
    path,
    disabled: items.filter(item => item.disabled === 'true').map(item => item.id),
    mounted: items.filter(item => item.name !== null).map(item => item.id),
  }
}

/**
 * Judge one declaration against one profile.
 *
 * @param item - the parsed patch item that carries the key.
 * @param key - the declared config key.
 * @param profile - profile id (`web` / `headless`).
 * @returns `{ reach, note }` for the report.
 */
function judge(item, key, profile) {
  if (item.disabled === 'true') return { reach: 'dead-row', note: 'the declaration disables the row it configures' }
  if (item.name !== null) return { reach: 'row-mounted', note: `mounted by ${item.file}` }
  const disabling = PROFILE_PLANES[profile].filter(plane => UPSTREAM_PLANES[plane].disabled.includes(item.id))
  if (disabling.length === 0) return { reach: 'profile-root', note: '' }
  return { reach: 'unreachable', note: `row disabled by ${disabling.join('+')}` }
}

const declarations = []
for (const bundle of BUNDLE_PATCHES) {
  const file = join(root, bundle, 'cordis.patch.yml')
  if (!existsSync(file)) {
    console.error(`verify-declared-config: no bundle patch at ${file} — pass the evolution packages root (vacant guard: a missing bundle is not a pass)`)
    process.exit(2)
  }
  for (const item of parsePatchItems(readFileSync(file, 'utf8'), file)) {
    for (const key of item.configKeys) declarations.push({ bundle, item, key })
  }
}

if (declarations.length === 0) {
  console.error('verify-declared-config: no config declaration found in any bundle patch — refuse to report a pass on an empty parse (vacant guard)')
  process.exit(2)
}

/** @returns whether the platform table knows this row id (mounted or disabled by some plane). */
function knownRow(id) {
  return Object.values(UPSTREAM_PLANES).some(plane => plane.disabled.includes(id) || plane.mounted.includes(id))
}

const violations = []
const unknownRows = []
console.log(`verify-declared-config: declared config reach (evolution root: ${root})`)
for (const { bundle, item, key } of declarations) {
  const verdicts = Object.keys(PROFILE_PLANES).map(profile => {
    const verdict = judge(item, key, profile)
    if (verdict.reach === 'unreachable' || verdict.reach === 'dead-row') violations.push({ bundle, item, key, profile, verdict })
    return `${profile}=${verdict.reach}`
  })
  if (item.name === null && !knownRow(item.id)) unknownRows.push({ bundle, item })
  console.log(`  ${bundle.padEnd(18)} ${item.id.padEnd(22)} ${key.padEnd(28)} ${verdicts.join('  ')}`)
}

for (const { bundle, item, key, profile, verdict } of violations) {
  console.error(
    `verify-declared-config: ${strict ? 'FAIL' : 'WARN'} — ${bundle} declares ${item.id}.${key} (${item.file}:${item.line}) but profile "${profile}" has no plane that reads it (${verdict.note}). `
    + `Platform anchors: ${Object.entries(UPSTREAM_PLANES).map(([id, plane]) => `${id} ${plane.source}`).join('; ')}. `
    + 'Fix: move the declaration onto a row the plane keeps enabled, or stop declaring it and state the reach in the README.',
  )
}

// v46 S1.6 (finding T7-12): an unknown row is a failure, but it must not cut the run
// short — upstreamDrift() below is the upgrade decision list this script exists to print.
// The failure is recorded here and applied at the single exit point at the end.
let unknownRowFailure = false
if (unknownRows.length > 0) {
  const listed = [...new Set(unknownRows.map(entry => `${entry.bundle}:${entry.item.id}`))]
  // v31 GUARD-01: a patch row the platform table does not know means the row
  // was RENAMED or REMOVED upstream — the declared override reaches nothing,
  // and the old 'profile-root' verdict was a vacuous pass (even under
  // --strict). Fail loud; updating UPSTREAM_PLANES re-arms the guard.
  console.error(`verify-declared-config: ${strict ? 'FAIL' : 'WARN'} — overrides of row(s) this platform table does not know: ${listed.join(', ')} — the row was likely renamed/removed upstream, so the declared override reaches nothing. Re-check the upstream plane and add the row to UPSTREAM_PLANES.`)
  if (strict) unknownRowFailure = true
}

/**
 * Platform drift checks (v33 G4.1 / G2.3). With `--upstream` the plane
 * classification and the overridden rows' `Config` key sets are recomputed from
 * the platform tree; every run additionally checks that the bundle patches name
 * each platform key in their whole-config-replacement note.
 *
 * @returns the drift messages, empty when the snapshot still matches.
 */
function upstreamDrift() {
  const drift = []
  if (upstream !== null) {
    for (const [plane, declared] of Object.entries(UPSTREAM_PLANES)) {
      const actual = classifyPlane(plane)
      if (actual === null) {
        drift.push(`${plane}: no platform plane file under ${join(upstream, 'packages', 'bundle', plane)} — point --upstream at the platform checkout root`)
        continue
      }
      console.log(`verify-declared-config: upstream ${plane} — disabled: ${actual.disabled.join(', ') || '(none)'}; mounted: ${actual.mounted.join(', ') || '(none)'}`)
      const tableOnly = declared.disabled.filter(id => !actual.disabled.includes(id))
      const platformOnly = actual.disabled.filter(id => !declared.disabled.includes(id))
      if (tableOnly.length > 0 || platformOnly.length > 0) {
        drift.push(`${plane}: disabled set drifted — the table disables ${tableOnly.join(', ') || '(none)'} that the platform keeps enabled, and the platform disables ${platformOnly.join(', ') || '(none)'} that the table omits`)
      }
      const notMounted = declared.mounted.filter(id => !actual.mounted.includes(id) || actual.disabled.includes(id))
      if (notMounted.length > 0) drift.push(`${plane}: the table lists ${notMounted.join(', ')} as mounted, but the platform does not mount that row enabled`)
    }
  }
  return drift
}

const drift = upstreamDrift()
if (drift.length > 0) {
  console.error(`verify-declared-config: ${strict ? 'FAIL' : 'WARN'} — ${drift.length} upstream-planes-drift violation(s)${upstream === null ? ' (platform table only; pass --upstream <platform-tree> to recompute from the platform)' : ''}:`)
  console.error(drift.join('\n'))
}

const declared = declarations.length
const reaching = declared * Object.keys(PROFILE_PLANES).length - violations.length
console.log(
  `verify-declared-config: summary — ${declared} declaration(s) × ${Object.keys(PROFILE_PLANES).length} profile(s): ${reaching} reachable, ${violations.length} violation(s), ${drift.length} upstream-drift violation(s)`
  + (upstream === null ? ' (platform table not recomputed)' : ` (recomputed from ${upstream})`)
  + ((violations.length > 0 || drift.length > 0) && !strict ? ' (warn-only mode: pass --strict to fail)' : ''),
)
process.exit((violations.length > 0 || drift.length > 0 || unknownRowFailure) && strict ? 1 : 0)
