/** Old 0.69.1 profile/config reader (C3 E05-E10, §6): row overrides, legacy settings namespaces, root hints. G2 records the mapping + backs up raw files; it does not rewrite cordis.patch.yml (C2/G4 pending; no second state). */
import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { dirNames, expandHome, readJsonOrNull, readTextOrNull } from './fsutil.ts'

export interface OldRow { id: string | null; name: string | null; disabled: boolean | null; config: Record<string, unknown> }
export interface OldProfile {
  dir: string | null; cordisPatch: { path: string; text: string } | null; settings: { path: string; text: string } | null; settingsImported: { path: string; text: string } | null
  packageJson: { path: string; text: string } | null; installJson: { path: string; text: string } | null; rows: OldRow[]; settingsNamespaces: Array<{ namespace: string; keys: string[] }>
  roots: { skillsRoot: string | null; memoryRoot: string | null; eventsHome: string | null; feedbackPath: string | null; domainMapPath: string | null; projectionJournalPath: string | null; viewSnapshotsPath: string | null }
  bundle: string | null; bundleVersion: string | null; installRange: string | null; warnings: string[]
}

/** Old row id → 1.0 target row (C3 §6.2; null = retired/custom). */
export const ROW_TARGETS: Record<string, string | null> = {
  'evolution-platform': 'runtime', 'evolution-core-runtime': 'runtime', 'evolution-policy': 'runtime', 'evolution-io': 'runtime', 'evolution-io-node': 'runtime', 'evolution-authority': 'runtime', 'evolution-skill-root-migration': 'runtime', 'evolution-state-storage': 'runtime', 'evolution-state-domain': 'runtime', 'evolution-state-store': 'runtime', 'evolution-state': 'runtime',
  memory: 'memory', 'memory-files': 'memory', 'tool-memory': 'memory', 'skill-usage': 'skills', 'evolution-skill-catalog': 'skills', 'tool-skill-manage': 'skill-authoring', 'evolution-skill-discovery': 'skill-search', 'evolution-skill-health': 'skill-health',
  'evolution-review': 'review', 'evolution-threat': 'review', 'evolution-feedback': 'review', 'evolution-learning-graph': 'review', 'evolution-replay': 'review', 'evolution-activity': 'review', 'evolution-approval': 'evolution-approval', 'evolution-curator': 'curator', 'evolution-merge': 'merge', 'evolution-maintenance-tools': 'maintenance', 'evolution-commands': 'commands', 'evolution-ui': 'ui', 'evolution-merge-ui': 'ui', 'evolution-preset': null, 'evolution-agent': null, 'evolution-capability': null,
}
/** Old settings namespace → 1.0 target row (C3 §6.3 incl. the 3 historical NAMESPACE_MIGRATIONS). */
export const NAMESPACE_TARGETS: Record<string, string | null> = {
  'memory': 'memory', 'evolution-memory': 'memory', 'evolution-tool-memory': 'memory', 'evolution-skills': 'skill-authoring', 'memory-files': 'memory', 'tool-memory': 'memory', 'skill-usage': 'skills', 'evolution-skill-catalog': 'skills', 'tool-skill-manage': 'skill-authoring', 'evolution-skill-discovery': 'skill-search', 'evolution-skill-health': 'skill-health',
  'evolution-review': 'review', 'evolution-threat': 'review', 'evolution-feedback': 'review', 'evolution-learning-graph': 'review', 'evolution-replay': 'review', 'evolution-approval': 'evolution-approval', 'evolution-curator': 'curator', 'evolution-merge': 'merge', 'evolution-maintenance-tools': 'maintenance', 'evolution-commands': 'commands', 'evolution-ui': 'ui', 'evolution-merge-ui': 'ui', 'evolution-policy': 'runtime',
}

export function resolveProfileDir(dshHome: string, explicit: string | undefined, env: NodeJS.ProcessEnv): string | null {
  if (explicit !== undefined && explicit.trim() !== '') return resolve(explicit)
  const root = join(dshHome, 'profiles'), name = (env.DSH_PROFILE ?? '').trim()
  if (name !== '') return existsSync(join(root, name)) ? join(root, name) : null
  const names = dirNames(root)
  return names.length === 0 ? null : join(root, names.includes('desktop') ? 'desktop' : names[0]!)
}

function stripComment(raw: string): string {
  let quote: string | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) { if (ch === quote) quote = null; continue }
    if (ch === "'" || ch === '"') quote = ch
    else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]!))) return raw.slice(0, i)
  }
  return raw
}
function scalar(raw: string): unknown {
  const t = stripComment(raw).trim()
  if (t === '' || t === '~' || t === 'null') return ''
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1).replace(/''/g, "'")
  if (t === 'true') return true
  if (t === 'false') return false
  if (t === 'null' || t === '~') return null
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t
}

/** Tolerant YAML-subset parser for Cordis patch rows (`- id/name/disabled/config` + flat config keys). */
export function parsePatchRows(text: string): OldRow[] {
  const rows: OldRow[] = []
  let cur: OldRow | null = null, inConfig = false, configIndent = -1, itemIndent = -1
  const flush = (): void => { if (cur !== null) rows.push(cur); cur = null; inConfig = false }
  const itemKey = (row: OldRow, key: string, raw: string): void => {
    const v = scalar(raw)
    if (key === 'id' && typeof v === 'string') row.id = v
    else if (key === 'name' && typeof v === 'string') row.name = v
    else if (key === 'disabled' && typeof v === 'boolean') row.disabled = v
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length, t = line.trim()
    if (t.startsWith('- ') || t === '-') {
      flush(); itemIndent = indent; cur = { id: null, name: null, disabled: null, config: {} }
      const m = (t === '-' ? '' : t.slice(2)).match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
      if (m) itemKey(cur, m[1]!, m[2]!)
      continue
    }
    if (cur === null) continue
    const m = t.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (inConfig && indent > configIndent) { if (m) { const v = scalar(m[2]!); if (v !== '') cur.config[m[1]!] = v } continue }
    if (indent <= itemIndent || !m) { if (indent <= itemIndent) flush(); continue }
    if (m[1] === 'config') {
      const inline = (m[2] ?? '').trim()
      if (inline === '') { inConfig = true; configIndent = indent }
      else if (inline.startsWith('{') && inline.endsWith('}')) for (const part of inline.slice(1, -1).split(',')) { const kv = part.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*?)\s*$/); if (kv) cur.config[kv[1]!] = scalar(kv[2]!) }
      continue
    }
    itemKey(cur, m[1]!, m[2] ?? '')
  }
  flush()
  return rows
}

export function parseSettingsNamespaces(text: string): Array<{ namespace: string; keys: string[] }> {
  const out: Array<{ namespace: string; keys: string[] }> = []
  let cur: { namespace: string; keys: string[] } | null = null
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length, t = line.trim(), m = t.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (indent === 0) {
      if (!m) continue
      cur = { namespace: m[1]!, keys: [] }
      if (m[2]!.trim().startsWith('{')) for (const part of m[2]!.trim().slice(1, -1).split(',')) { const kv = part.match(/^\s*([A-Za-z0-9_.-]+)\s*:/); if (kv) cur.keys.push(kv[1]!) }
      out.push(cur)
    } else if (cur !== null && m) cur.keys.push(m[1]!)
  }
  return out
}

const absPath = (value: unknown, cwd: string): string | null => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const v = expandHome(value)
  return resolve(isAbsolute(v) ? v : join(cwd, v))
}

export function readOldProfile(profileDir: string | null, cwd: string): OldProfile {
  const out: OldProfile = { dir: profileDir, cordisPatch: null, settings: null, settingsImported: null, packageJson: null, installJson: null, rows: [], settingsNamespaces: [], bundle: null, bundleVersion: null, installRange: null, warnings: [], roots: { skillsRoot: null, memoryRoot: null, eventsHome: null, feedbackPath: null, domainMapPath: null, projectionJournalPath: null, viewSnapshotsPath: null } }
  if (profileDir === null) return out
  const read = (name: string): { path: string; text: string } | null => { const path = join(profileDir, name), text = readTextOrNull(path); return text === null ? null : { path, text } }
  out.cordisPatch = read('cordis.patch.yml'); out.settings = read('settings.yaml'); out.settingsImported = read('settings.yaml.imported'); out.packageJson = read('package.json'); out.installJson = read('.evolution-install.json')
  if (out.cordisPatch !== null) { try { out.rows = parsePatchRows(out.cordisPatch.text) } catch (e) { out.warnings.push(`cordis.patch.yml unreadable: ${e instanceof Error ? e.message : String(e)}`) } }
  for (const src of [out.settings, out.settingsImported]) if (src !== null) for (const ns of parseSettingsNamespaces(src.text)) if (!out.settingsNamespaces.some((x) => x.namespace === ns.namespace)) out.settingsNamespaces.push(ns)
  const pkg = out.packageJson === null ? null : readJsonOrNull(out.packageJson.path)
  if (pkg !== null && pkg.ok && typeof pkg.value === 'object' && pkg.value !== null) {
    const deps = (pkg.value as { dependencies?: Record<string, unknown> }).dependencies ?? {}
    for (const key of Object.keys(deps)) if (key.includes('dsh-evolution')) { out.bundle = key; out.bundleVersion = typeof deps[key] === 'string' ? String(deps[key]) : null; break }
  }
  const inst = out.installJson === null ? null : readJsonOrNull(out.installJson.path)
  if (inst !== null && inst.ok && typeof inst.value === 'object' && inst.value !== null && typeof (inst.value as { dependencyRange?: unknown }).dependencyRange === 'string') out.installRange = (inst.value as { dependencyRange: string }).dependencyRange
  const byId = new Map<string, OldRow>()
  for (const row of out.rows) if (row.id !== null) byId.set(row.id, row)
  const firstRoot = (...ids: string[]): string | null => { for (const id of ids) { const v = absPath(byId.get(id)?.config.root, cwd); if (v !== null) return v } return null }
  out.roots.skillsRoot = firstRoot('evolution-skill-discovery', 'skill-usage', 'evolution-skill-catalog', 'tool-skill-manage', 'evolution-learning-graph', 'evolution-review', 'evolution-commands', 'evolution-maintenance-tools')
  out.roots.memoryRoot = firstRoot('memory-files', 'memory')
  out.roots.eventsHome = absPath(byId.get('skill-usage')?.config.eventsHome, cwd) ?? absPath(byId.get('evolution-skill-discovery')?.config.eventsHome, cwd)
  out.roots.feedbackPath = absPath(byId.get('evolution-feedback')?.config.path, cwd)
  const disc = byId.get('evolution-skill-discovery')?.config
  out.roots.domainMapPath = absPath(disc?.domainMapPath, cwd); out.roots.projectionJournalPath = absPath(disc?.projectionJournalPath, cwd); out.roots.viewSnapshotsPath = absPath(disc?.viewSnapshotPath, cwd)
  for (const row of out.rows) if (row.config.skillsRoot !== undefined) out.warnings.push(`row ${row.id ?? '(no id)'} sets retired skillsRoot alias; ignored (use root)`)
  return out
}

export function mapProfile(profile: OldProfile, fingerprint: string): { rows: any[]; settings: any[]; notes: any[]; unmapped: any[]; artifact: Record<string, unknown> } {
  const rows: any[] = [], settings: any[] = [], notes: any[] = [], unmapped: any[] = []
  for (const row of profile.rows) {
    const legacyRowId = row.id ?? '(row-without-id)', family = (row.id ?? '').startsWith('evolution-') || (row.name ?? '').includes('dsh-evolution')
    if (row.id === null) {
      if (row.name !== null && row.name.includes('dsh-evolution')) { rows.push({ legacyRowId, targetRow: null, action: 'unmapped' }); unmapped.push({ legacyPath: `profile#${row.name}`, reason: 'profile-custom-row' }); notes.push({ code: 'profile-custom-row', subject: row.name, detail: 'profile row without id; not migrated automatically' }) }
      continue
    }
    if (!(row.id in ROW_TARGETS)) {
      if (family) { rows.push({ legacyRowId, targetRow: null, action: 'unmapped' }); unmapped.push({ legacyPath: `profile#${row.id}`, reason: 'row-override-unmapped', detail: 'unknown evolution-family row id' }); notes.push({ code: 'row-override-unmapped', subject: row.id, detail: 'row id not in C3 §6.2 table' }) }
      continue
    }
    const targetRow = ROW_TARGETS[row.id] ?? null
    if (targetRow === null) { rows.push({ legacyRowId, targetRow: null, disabled: row.disabled ?? undefined, config: row.config, action: 'unmapped' }); notes.push({ code: 'profile-custom-row', subject: row.id, detail: 'retired/custom row; no 1.0 target' }); continue }
    rows.push({ legacyRowId, targetRow, disabled: row.disabled ?? undefined, config: row.config, action: 'reported' })
    if (row.id === 'evolution-skill-health' && row.disabled === false) notes.push({ code: 'row-override-mapped', subject: row.id, detail: 'skill-health.enabled=true (old disabled:false)' })
    if (row.id === 'evolution-policy') notes.push({ code: 'row-override-mapped', subject: row.id, detail: 'evolution-policy 20 fields → target row/config per C2; single effective source' })
  }
  for (const ns of profile.settingsNamespaces) {
    const targetRow = NAMESPACE_TARGETS[ns.namespace] ?? null
    settings.push({ namespace: ns.namespace, targetRow, keys: ns.keys, action: targetRow === null ? 'skipped' : 'reported' })
    if (targetRow === null) { unmapped.push({ legacyPath: `settings.yaml#${ns.namespace}`, reason: 'settings-unmapped-key' }); notes.push({ code: 'settings-unmapped-key', subject: ns.namespace, detail: 'legacy settings namespace has no 1.0 target row' }) }
  }
  return { rows, settings, notes, unmapped, artifact: { schemaVersion: 1, profileDir: profile.dir, bundle: profile.bundle, bundleVersion: profile.bundleVersion, installRange: profile.installRange, roots: profile.roots, rows: profile.rows, rowsMapping: rows, settingsNamespaces: profile.settingsNamespaces, settingsMapping: settings, sourceFingerprint: fingerprint, patched: false, note: 'G2 records the mapping + backs up raw files; rewriting cordis.patch.yml to 1.0 row ids/config is deferred until C2 target config + G4 row wiring exists (no guessed row ids; no second state).' } }
}
