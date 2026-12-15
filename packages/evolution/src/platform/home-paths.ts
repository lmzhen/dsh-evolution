/**
 * Platform adapter: resolve deployment-level `skills.root` / `memory.root` at startup from the
 * PUBLIC rc.2 surfaces only (V1 frozen in 25 / 24 §10):
 *   - `configEditor.entries()` → live composed `entry.options.config.root` of the `skills`/`memory` rows;
 *   - `profileContext.home` → launcher-captured DSH_HOME.
 * `configuration()` is diagnostics-only (omits `--patch` overlays); `settings/configForms` only project
 * volatile fields and cannot read deployment roots. Missing/invalid sources fail closed with
 * HOME_ROOT_UNRESOLVED — never silently default.
 */
import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { EvolutionError } from '../shared/errors.ts'
import type { HomePaths } from '../shared/paths.ts'

export const ROOT_ROWS = Object.freeze({ skills: 'skills', memory: 'memory' })
const RESERVED_ROOT_NAMES = new Set([
  '.archive', '.archive-name', '.archive-reason', '.hermes-managed', '.bundled', '.hub-installed', '.pinned',
  'home.db', 'home.db-wal', 'home.db-shm', 'home.lock',
])
const INTERNAL_PREFIXES = ['.evolution-tmp-', '.evolution-trash-']
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
const CONTROL_CHARS = /[\u0000-\u001f]/
const WIN = process.platform === 'win32'

export class HomeRootError extends EvolutionError {
  readonly reason: string
  readonly detail: Record<string, unknown>

  constructor(reason: string, message: string, options: { cause?: unknown; detail?: Record<string, unknown> } = {}) {
    super('HOME_ROOT_UNRESOLVED', { reason, ...(options.detail ?? {}) }, message)
    this.reason = reason
    this.detail = options.detail ?? {}
  }
}

function fail(reason: string, message: string, options?: { cause?: unknown; detail?: Record<string, unknown> }): never {
  throw new HomeRootError(reason, message, options)
}

function key(path: string): string {
  return WIN ? resolve(path).toLowerCase() : resolve(path)
}

function samePath(a: string, b: string): boolean {
  return key(a) === key(b)
}

function isAncestor(a: string, b: string): boolean {
  if (samePath(a, b)) return false
  const rel = relative(key(a), key(b))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

async function realDirectory(path: string): Promise<{ ok: true; path: string } | { ok: false; reason: string; code?: string }> {
  try {
    const real = await realpath(path)
    const info = await stat(real)
    if (!info.isDirectory()) return { ok: false, reason: 'not-a-directory' }
    return { ok: true, path: real }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'ENOENT') return { ok: false, reason: 'missing', ...(code ? { code } : {}) }
    if (code === 'ENOTDIR') return { ok: false, reason: 'not-a-directory', ...(code ? { code } : {}) }
    return { ok: false, reason: 'stat-failed', ...(code ? { code } : {}) }
  }
}

async function canonicalizeLenient(path: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
  const missing: string[] = []
  let current = resolve(path)
  for (;;) {
    try {
      const real = await realpath(current)
      const info = await stat(real)
      if (!info.isDirectory()) return { ok: false, reason: 'not-a-directory' }
      return { ok: true, path: missing.length === 0 ? real : join(real, ...missing.reverse()) }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'ENOTDIR') return { ok: false, reason: 'not-a-directory' }
      if (code !== 'ENOENT') return { ok: false, reason: 'stat-failed' }
      const parent = dirname(current)
      if (parent === current) return { ok: false, reason: 'missing' }
      missing.push(basename(current))
      current = parent
    }
  }
}

function validateNameShape(raw: string, label: string): void {
  if (CONTROL_CHARS.test(raw)) fail('control-char', `${label}: root contains a control character`, { detail: { label } })
  const normalized = resolve(raw)
  const leaf = basename(normalized)
  if (RESERVED_ROOT_NAMES.has(leaf.toLowerCase()) || RESERVED_ROOT_NAMES.has(leaf)) {
    fail('reserved-name', `${label}: root basename "${leaf}" is a reserved name`, { detail: { label, leaf } })
  }
  if (WIN && WINDOWS_DEVICE_NAME.test(leaf)) fail('reserved-name', `${label}: root basename is a Windows device name`, { detail: { label, leaf } })
  for (const segment of normalized.split(/[\\/]+/)) {
    if (WIN && (segment.endsWith('.') || segment.endsWith(' '))) {
      fail('reserved-name', `${label}: root path segment has a trailing dot or space`, { detail: { label, segment } })
    }
    if (INTERNAL_PREFIXES.some((prefix) => segment.includes(prefix)) || segment.startsWith('.environment-')) {
      fail('reserved-name', `${label}: root path contains an internal temp prefix`, { detail: { label, segment } })
    }
  }
}

async function resolveExplicitRoot(raw: unknown, label: string, homeDir: string): Promise<{ canonical: string }> {
  if (raw === null) fail('type', `${label}: root must be a string, got null`, { detail: { label } })
  if (typeof raw !== 'string') fail('type', `${label}: root must be a string, got ${typeof raw}`, { detail: { label, type: typeof raw } })
  if (raw.length === 0 || raw.trim().length === 0) fail('empty', `${label}: root is empty`, { detail: { label } })
  if (!isAbsolute(raw)) fail('not-absolute', `${label}: root is not absolute`, { detail: { label, raw } })
  validateNameShape(raw, label)
  const normalized = resolve(raw)
  if (normalized === dirname(normalized)) fail('filesystem-root', `${label}: a filesystem root cannot be an evolution root`, { detail: { label, raw } })
  // Compare canonical (realpath) forms: DSH_HOME may be passed in short/8.3 form while config literals
  // use the long form (or vice versa); lexical compare would misclassify an explicit default path.
  const lenientNorm = await canonicalizeLenient(normalized)
  const compareForm = lenientNorm.ok ? lenientNorm.path : normalized
  if (samePath(compareForm, homeDir) || isAncestor(homeDir, compareForm)) {
    const canon = lenientNorm.ok ? lenientNorm : await canonicalizeLenient(normalized)
    if (!canon.ok) {
      fail(canon.reason === 'not-a-directory' ? 'not-a-directory' : 'default-unresolved', `${label}: root cannot be resolved (${canon.reason})`, { detail: { label, raw, reason: canon.reason } })
    }
    return { canonical: canon.path }
  }
  let self: { ok: true; path: string } | { ok: false; reason: string }
  try {
    const real = await realpath(normalized)
    const info = await stat(real)
    self = info.isDirectory() ? { ok: true, path: real } : { ok: false, reason: 'not-a-directory' }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      fail('stat-failed', `${label}: cannot inspect root (${code ?? (error as Error)?.message ?? error})`, { detail: { label, raw, code }, cause: error })
    }
    self = { ok: false, reason: code === 'ENOTDIR' ? 'not-a-directory' : 'missing' }
  }
  if (self.ok) return { canonical: self.path }
  if (self.reason === 'not-a-directory') fail('not-a-directory', `${label}: root path exists but is not a directory`, { detail: { label, raw } })
  const parent = await realDirectory(dirname(normalized))
  if (!parent.ok) {
    fail(
      parent.reason === 'missing' ? 'parent-missing' : parent.reason === 'not-a-directory' ? 'parent-not-a-directory' : 'stat-failed',
      `${label}: parent of root is ${parent.reason === 'missing' ? 'missing' : parent.reason === 'not-a-directory' ? 'not a directory' : 'unreadable'}`,
      { detail: { label, raw, parentReason: parent.reason } },
    )
  }
  return { canonical: join(parent.path, basename(normalized)) }
}

export interface ConfigEditorLike {
  entries(): unknown
  configuration?(): unknown
}
export interface ProfileContextLike {
  home?: unknown
}

interface EntryLike {
  options?: { id?: string; name?: string; config?: unknown }
  disabled?: unknown
  fiber?: { state?: unknown }
}

function readRowSetting(entry: EntryLike | undefined, rowId: string): { kind: 'unset' } | { kind: 'set'; raw: unknown } {
  if (entry === undefined) fail('root-row-missing', `configEditor.entries() has no "${rowId}" row; deployment root source is unavailable`, { detail: { row: rowId } })
  const config = entry.options?.config
  if (config === undefined || config === null) return { kind: 'unset' }
  if (!isPlainObject(config)) fail('config-invalid', `row "${rowId}" raw config is not a plain object`, { detail: { row: rowId } })
  if (!Object.hasOwn(config, 'root')) return { kind: 'unset' }
  const raw = config.root
  if (raw === undefined) return { kind: 'unset' }
  return { kind: 'set', raw }
}

export interface ResolvedHomeRoots {
  paths: HomePaths
  sources: { skills: { kind: 'default' | 'explicit'; configured: unknown }; memory: { kind: 'default' | 'explicit'; configured: unknown } }
  diagnostics: {
    dshHomeFrom: 'profileContext.home'
    valueFrom: 'configEditor.entries()[row].options.config.root'
    writtenLayers: unknown
    observed: Array<Record<string, unknown>>
    rows: { skills: { id: unknown; name: unknown } | null; memory: { id: unknown; name: unknown } | null }
  }
}

function observeEntries(configEditor: ConfigEditorLike, entries: EntryLike[]): { writtenLayers: unknown; observed: Array<Record<string, unknown>> } {
  let writtenLayers: unknown
  try {
    const configuration = typeof configEditor.configuration === 'function' ? configEditor.configuration() : undefined
    writtenLayers = Array.isArray(configuration)
      ? Object.fromEntries((configuration as Array<Record<string, unknown>>).map((item) => {
          const entry = (item?.entry as EntryLike | undefined) ?? {}
          const override = item?.override
          const inherited = item?.inherited
          return [entry.options?.id, {
            inserted: item?.inserted,
            hasOverride: isPlainObject(override) && Object.keys(override).length > 0,
            overrideKeys: isPlainObject(override) ? Object.keys(override) : [],
            inheritedKeys: isPlainObject(inherited) ? Object.keys(inherited) : [],
            overrideRoot: isPlainObject(override) && Object.hasOwn(override, 'root') ? override.root : undefined,
            inheritedRoot: isPlainObject(inherited) && Object.hasOwn(inherited, 'root') ? inherited.root : undefined,
          }]
        }))
      : undefined
  } catch (error) {
    writtenLayers = { error: String((error as Error)?.message ?? error) }
  }
  const observed = entries.map((entry) => {
    let disabled: unknown = null
    try {
      disabled = entry.disabled
    } catch (error) {
      disabled = `error:${(error as Error)?.message ?? error}`
    }
    return {
      id: entry.options?.id,
      name: entry.options?.name,
      hasConfig: entry.options?.config !== undefined,
      configKeys: isPlainObject(entry.options?.config) ? Object.keys(entry.options?.config ?? {}) : [],
      disabled,
      fiberState: entry.fiber?.state ?? null,
    }
  })
  return { writtenLayers, observed }
}

type ProtectedPaths = Record<'homeDir' | 'stageRoot' | 'legacyRoot' | 'migrationRoot' | 'backupRoot', string>

function assertRootProtections(protectedPaths: ProtectedPaths, skillsRoot: string, memoryRoot: string): void {
  const roots = [{ label: 'skills.root', path: skillsRoot }, { label: 'memory.root', path: memoryRoot }]
  const protections = [
    { name: 'homeDir', path: protectedPaths.homeDir, allowDescendant: true },
    { name: 'stageRoot', path: protectedPaths.stageRoot, allowDescendant: false },
    { name: 'legacyRoot', path: protectedPaths.legacyRoot, allowDescendant: false },
    { name: 'migrationRoot', path: protectedPaths.migrationRoot, allowDescendant: false },
    { name: 'backupRoot', path: protectedPaths.backupRoot, allowDescendant: false },
  ]
  for (const root of roots) {
    for (const protection of protections) {
      if (samePath(root.path, protection.path)) fail('protected-root', `${root.label} resolves to kernel-owned ${protection.name}`, { detail: { label: root.label, protected: protection.name } })
      if (isAncestor(root.path, protection.path)) fail('protected-ancestor', `${root.label} contains kernel-owned ${protection.name}`, { detail: { label: root.label, protected: protection.name } })
      // 24 E2 / 10 §13.4-7: memory root must never equal or live inside <EH> (kernel resolveHomePaths rule).
      if (root.label === 'memory.root' && protection.name === 'homeDir' && isAncestor(protection.path, root.path)) fail('inside-protected', 'memory.root lies inside kernel-owned homeDir', { detail: { label: root.label, protected: protection.name } })
      if (!protection.allowDescendant && isAncestor(protection.path, root.path)) fail('inside-protected', `${root.label} lies inside kernel-owned ${protection.name}`, { detail: { label: root.label, protected: protection.name } })
    }
  }
  if (samePath(skillsRoot, memoryRoot)) fail('root-overlap', 'skills.root and memory.root resolve to the same directory', { detail: { skills: skillsRoot, memory: memoryRoot } })
  if (isAncestor(skillsRoot, memoryRoot) || isAncestor(memoryRoot, skillsRoot)) fail('root-overlap', 'skills.root and memory.root are ancestor/descendant', { detail: { skills: skillsRoot, memory: memoryRoot } })
}

/** Resolve deployment roots once at startup; fail closed with HOME_ROOT_UNRESOLVED. */
export async function resolveHomeRoots(input: { configEditor?: ConfigEditorLike; profileContext?: ProfileContextLike }): Promise<ResolvedHomeRoots> {
  const { configEditor, profileContext } = input ?? {}
  if (!profileContext || typeof profileContext.home !== 'string' || profileContext.home.length === 0) {
    fail('dsh-home-unavailable', 'profileContext.home is unavailable; cannot resolve home roots')
  }
  if (!configEditor || typeof configEditor.entries !== 'function') {
    fail('config-source-unavailable', 'configEditor.entries() is unavailable; cannot resolve home roots')
  }
  let entriesRaw: unknown
  try {
    entriesRaw = configEditor.entries()
  } catch (error) {
    fail('config-source-failed', `configEditor.entries() threw: ${(error as Error)?.message ?? error}`, { cause: error })
  }
  if (!Array.isArray(entriesRaw)) fail('config-source-failed', 'configEditor.entries() did not return an array')
  const entries = entriesRaw as EntryLike[]

  const { writtenLayers, observed } = observeEntries(configEditor, entries)

  const home = profileContext.home as string
  if (!isAbsolute(home)) fail('dsh-home-unavailable', 'profileContext.home is not absolute', { detail: { home } })
  const dshHomeResult = await realDirectory(home)
  if (!dshHomeResult.ok) fail('dsh-home-unavailable', `DSH_HOME is not a usable directory (${dshHomeResult.reason})`, { detail: { home, reason: dshHomeResult.reason } })
  const dshHome = dshHomeResult.path
  const homeDir0 = join(dshHome, 'evolution')
  const homeDirCanon = await canonicalizeLenient(homeDir0)
  const homeDir = homeDirCanon.ok ? homeDirCanon.path : homeDir0
  const protectedPaths: Record<'homeDir' | 'stageRoot' | 'legacyRoot' | 'migrationRoot' | 'backupRoot', string> = {
    homeDir,
    stageRoot: join(homeDir, 'stage'),
    legacyRoot: join(homeDir, 'legacy-0.69'),
    migrationRoot: join(homeDir, 'migration'),
    backupRoot: join(dshHome, 'evolution-migration-backup'),
  }
  for (const name of ['stageRoot', 'legacyRoot', 'migrationRoot'] as const) {
    const canon = await canonicalizeLenient(protectedPaths[name])
    if (canon.ok) protectedPaths[name] = canon.path
  }

  const skillsEntry = entries.find((entry) => entry?.options?.id === ROOT_ROWS.skills)
  const memoryEntry = entries.find((entry) => entry?.options?.id === ROOT_ROWS.memory)
  const skillsSetting = readRowSetting(skillsEntry, ROOT_ROWS.skills)
  const memorySetting = readRowSetting(memoryEntry, ROOT_ROWS.memory)
  const defaults = { skills: join(homeDir, 'skills'), memory: join(dshHome, 'memories') }

  async function resolveOne(label: string, setting: ReturnType<typeof readRowSetting>, defaultPath: string): Promise<{ root: string; source: { kind: 'default' | 'explicit'; configured: unknown } }> {
    if (setting.kind === 'unset') {
      const canon = await canonicalizeLenient(defaultPath)
      if (!canon.ok) fail('default-unresolved', `${label}: default root cannot be resolved (${canon.reason})`, { detail: { label, reason: canon.reason } })
      return { root: canon.path, source: { kind: 'default', configured: null } }
    }
    const { canonical } = await resolveExplicitRoot(setting.raw, label, homeDir)
    return { root: canonical, source: { kind: 'explicit', configured: setting.raw } }
  }
  const skills = await resolveOne('skills.root', skillsSetting, defaults.skills)
  const memory = await resolveOne('memory.root', memorySetting, defaults.memory)

  assertRootProtections(protectedPaths, skills.root, memory.root)

  const paths: HomePaths = {
    dshHome,
    homeDir,
    dbFile: join(homeDir, 'home.db'),
    lockAnchor: join(homeDir, 'home'),
    skillsRoot: skills.root,
    memoryRoot: memory.root,
    stageRoot: protectedPaths.stageRoot,
    legacyRoot: protectedPaths.legacyRoot,
    migrationRoot: protectedPaths.migrationRoot,
    backupRoot: protectedPaths.backupRoot,
  }
  return {
    paths,
    sources: { skills: skills.source, memory: memory.source },
    diagnostics: {
      dshHomeFrom: 'profileContext.home',
      valueFrom: 'configEditor.entries()[row].options.config.root',
      writtenLayers: writtenLayers ?? null,
      observed,
      rows: {
        skills: skillsEntry ? { id: skillsEntry.options?.id, name: skillsEntry.options?.name } : null,
        memory: memoryEntry ? { id: memoryEntry.options?.id, name: memoryEntry.options?.name } : null,
      },
    },
  }
}
