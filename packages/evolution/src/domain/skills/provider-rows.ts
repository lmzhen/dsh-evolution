/**
 * Provider/search publish row reader (28 §6.1/§6.3; old `catalog/index.ts`
 * publish filter + `invocationFromFrontmatter`). ONE DB read produces the rows the
 * platform provider and `SkillSearchService` both consume: publishability
 * (`SKILL_NAME_RE`, non-empty description, parseable body), include/exclude,
 * frontmatter invocation overrides, marker protection, and the old warn-once
 * diagnostics (unpublishable entries; legacy camel invocation keys; invalid
 * booleans fall back to the row default).
 *
 * The platform provider reaches this reader through an injected port (the
 * structure gate forbids platform→domain imports), so this file is the single
 * owner of the publish filter and frontmatter interpretation; nothing else parses
 * SKILL.md frontmatter for catalog purposes.
 */
import { join } from 'node:path'
import type { HomeKernel } from '../../kernel/home.ts'
import type { HomeReader, PathRecord } from '../../kernel/read.ts'
import { materializeTarget, type HomePaths } from '../../shared/paths.ts'
import { readProtection, type Protection } from '../policy/protection.ts'
import type { ConfigPort, DiagnosticsSink } from '../policy/ports.ts'
import { readSkillDoc, type SkillDoc } from './skill-doc.ts'
import { protectionFromMarkers, SKILL_NAME_RE } from './skill-identity.ts'
import { skillKeyOf, threeFieldHashOf, type SkillSearchRow } from './search-identity.ts'

export const EVOLUTION_SKILL_PROVIDER = 'dsh-evolution'
export const EVOLUTION_SKILL_SOURCE = 'user-dsh'

/** Resolved model/user invocation controls published for one row. */
export interface SkillInvocationPolicy {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}

/** One publishable, include/exclude-visible skill row read from the DB. */
export interface ProviderSkillRow extends SkillSearchRow {
  readonly invocation: SkillInvocationPolicy
  readonly userInvocable: boolean
  /** Absolute SKILL.md path (`<skillsRoot>/<name>/SKILL.md`). */
  readonly path: string
  /** Absolute skill directory (`<skillsRoot>/<name>`) for `resourceBase`. */
  readonly resourceBasePath: string
}

/** Everything the reader needs from the domain host (read-only). */
export interface ProviderRowsHost {
  readonly home: Pick<HomeKernel, 'read'>
  readonly paths: HomePaths
  readonly config: ConfigPort
  readonly diagnostics?: DiagnosticsSink | undefined
}

/** One full read: visible publishable rows plus live rows whose SKILL.md is unreadable. */
export interface ProviderRowsRead {
  readonly rows: ProviderSkillRow[]
  readonly unreadable: string[]
}

/** One row plus the provider body (`parseSkillDoc(raw)?.body ?? raw`). */
export interface ProviderSkillRead {
  readonly row: ProviderSkillRow
  readonly content: string
}

/** Stable domain-map/search skill key for one skill name (`["dsh-evolution","user-dsh",name]`). */
export function skillKeyForName(name: string): string {
  return skillKeyOf({ provider: EVOLUTION_SKILL_PROVIDER, source: EVOLUTION_SKILL_SOURCE, name })
}

type WarnOnce = (key: string, code: string, detail: string) => void
type Frontmatter = Readonly<Record<string, string>>

interface RowFilter {
  readonly defaults: SkillInvocationPolicy
  readonly include: ReadonlySet<string>
  readonly exclude: ReadonlySet<string>
}

interface BuiltRow {
  readonly row: ProviderSkillRow
  readonly content: string
}

const LEGACY_INVOCATION_KEYS = ['disableModelInvocation', 'modelInvocable', 'userInvocable'] as const

function configBool(config: ConfigPort, key: string, fallback: boolean): boolean {
  const value = config.get<unknown>(key)
  return typeof value === 'boolean' ? value : fallback
}

function configNames(config: ConfigPort, key: string): string[] {
  const value = config.get<unknown>(key)
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

/** Old `frontmatterBool`: boolean or true/yes/on/1 vs false/no/off/0; anything else warns once and returns undefined. */
function frontmatterBool(name: string, frontmatter: Frontmatter, key: string, warn: WarnOnce): boolean | undefined {
  if (!Object.hasOwn(frontmatter, key)) return undefined
  const raw = frontmatter[key]
  if (raw === undefined) return undefined
  const value = raw.trim().toLowerCase()
  if (value === 'true' || value === 'yes' || value === 'on' || value === '1') return true
  if (value === 'false' || value === 'no' || value === 'off' || value === '0') return false
  warn(`frontmatter:${name}:${key}`, 'provider.frontmatter', `"${name}" frontmatter "${key}" must be a boolean; the row-level default applies until fixed`)
  return undefined
}

/**
 * Old `invocationFromFrontmatter` semantics: canonical kebab keys win; legacy
 * camel keys warn once and stay conservative (`disableModelInvocation`→false,
 * camel `modelInvocable`/`userInvocable` parsed or false; an invalid value falls
 * back to the row default). Per-field frontmatter overrides the row default.
 */
function resolveInvocation(name: string, frontmatter: Frontmatter | null, defaults: SkillInvocationPolicy, warn: WarnOnce): SkillInvocationPolicy {
  const data: Frontmatter = frontmatter ?? {}
  for (const legacy of LEGACY_INVOCATION_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      warn(`frontmatter:${name}:${legacy}`, 'provider.frontmatter', `"${name}" frontmatter field "${legacy}" is not accepted by the platform registry; use the canonical kebab key`)
    }
  }
  const disableModel = frontmatterBool(name, data, 'disable-model-invocation', warn)
  const user = frontmatterBool(name, data, 'user-invocable', warn)
  const hasLegacyModel = Object.hasOwn(data, 'modelInvocable')
  const hasLegacyUser = Object.hasOwn(data, 'userInvocable')
  const legacyModel = hasLegacyModel ? frontmatterBool(name, data, 'modelInvocable', warn) : undefined
  const legacyUser = hasLegacyUser ? frontmatterBool(name, data, 'userInvocable', warn) : undefined
  const legacyDisable = Object.hasOwn(data, 'disableModelInvocation')
  return {
    modelInvocable: disableModel !== undefined
      ? !disableModel
      : legacyDisable
        ? false
        : hasLegacyModel
          ? legacyModel ?? false
          : defaults.modelInvocable,
    userInvocable: user !== undefined
      ? user
      : hasLegacyUser
        ? legacyUser ?? false
        : defaults.userInvocable,
  }
}

function nameOfSkillRow(pathRow: PathRecord): string {
  if (pathRow.skillId !== null) return pathRow.skillId
  return pathRow.path.split('/')[1] ?? ''
}

function isVisible(filter: RowFilter, name: string): boolean {
  if (filter.exclude.has(name)) return false
  return filter.include.size === 0 || filter.include.has(name)
}

function parseDoc(raw: string): { doc: SkillDoc | null; parsed: SkillDoc | null } {
  const doc = readSkillDoc(raw)
  return { doc, parsed: doc !== null && doc.body.trim() !== '' ? doc : null }
}

export class ProviderRowsReader {
  readonly #host: ProviderRowsHost
  readonly #warned = new Set<string>()

  constructor(host: ProviderRowsHost) {
    this.#host = host
  }

  /** Logical SKILL.md paths of every live DB skill row (the list short-sync target set). */
  knownSkillPaths(): string[] {
    return this.#host.home.read((reader) => reader.listPaths({ kind: 'skill' })
      .filter((row) => !row.deleted)
      .map((row) => row.path)
      .sort())
  }

  /**
   * Read every live skill row once: publishable + include/exclude rows sorted by
   * path, and the names whose SKILL.md text is missing/non-text (`unreadable`).
   * Never throws for a bad SKILL.md; DB read failures propagate to the caller.
   */
  listRows(): ProviderRowsRead {
    const filter = this.#filter()
    return this.#host.home.read((reader) => {
      const pathRows = reader.listPaths({ kind: 'skill' })
        .filter((row) => !row.deleted)
        .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
      const markers = this.#markerIndex(reader)
      const rows: ProviderSkillRow[] = []
      const unreadable: string[] = []
      for (const pathRow of pathRows) {
        const name = nameOfSkillRow(pathRow)
        if (!SKILL_NAME_RE.test(name)) {
          this.#warnOnce(`unpublishable:${name}`, 'provider.unpublishable', `not publishing "${name}" — name is not accepted by the platform skill registry`)
          continue
        }
        const raw = this.#readRaw(reader, pathRow)
        if (raw === null) {
          unreadable.push(name)
          continue
        }
        const protection: Protection = markers === null
          ? { known: false, reason: 'marker-read-failed' }
          : { known: true, ...protectionFromMarkers(markers.get(name) ?? []) }
        const built = this.#buildRow(name, raw, filter, protection)
        if (built !== null) rows.push(built.row)
      }
      return { rows, unreadable }
    })
  }

  /**
   * Read one skill by exact id for `get`: null when not visible/absent/unreadable/
   * unpublishable. The returned content is the provider body (frontmatter stripped;
   * BOM/CRLF normalized by the SkillDoc codec).
   */
  readSkill(name: string): ProviderSkillRead | null {
    if (!SKILL_NAME_RE.test(name)) return null
    const filter = this.#filter()
    if (!isVisible(filter, name)) return null
    return this.#host.home.read((reader) => {
      const pathRow = reader.getPath(`skills/${name}/SKILL.md`)
      if (pathRow === null || pathRow.deleted || pathRow.kind !== 'skill') return null
      const raw = this.#readRaw(reader, pathRow)
      if (raw === null) return null
      const built = this.#buildRow(name, raw, filter, readProtection(reader, name))
      return built === null ? null : { row: built.row, content: built.content }
    })
  }

  /**
   * Evidence read: hash and body come from ONE home snapshot, and the read is not filtered
   * by publish visibility. The skill must still be an existing readable SKILL.md entry.
   */
  readSkillForEvidence(name: string): { hash: string; body: string } | null {
    if (!SKILL_NAME_RE.test(name)) return null
    return this.#host.home.read((reader) => {
      const pathRow = reader.getPath(`skills/${name}/SKILL.md`)
      if (pathRow === null || pathRow.deleted || pathRow.kind !== 'skill' || pathRow.contentHash === null) return null
      const raw = this.#readRaw(reader, pathRow)
      if (raw === null) return null
      const { parsed } = parseDoc(raw)
      return { hash: pathRow.contentHash, body: parsed?.body ?? raw }
    })
  }

  /** One marker query for the whole list (`markers/*` prefetch); null on read failure → fail-closed unknown. */
  #markerIndex(reader: HomeReader): Map<string, string[]> | null {
    try {
      const bySkill = new Map<string, string[]>()
      for (const marker of reader.listPaths({ kind: 'marker' })) {
        if (marker.deleted) continue
        const id = marker.path.split('/')[1] ?? ''
        if (id === '') continue
        const list = bySkill.get(id) ?? []
        list.push(marker.path)
        bySkill.set(id, list)
      }
      return bySkill
    } catch {
      return null
    }
  }

  #filter(): RowFilter {
    const config = this.#host.config
    return {
      defaults: {
        modelInvocable: configBool(config, 'skills.modelInvocable', true),
        userInvocable: configBool(config, 'skills.userInvocable', true),
      },
      include: new Set(configNames(config, 'skills.includeSkillNames')),
      exclude: new Set(configNames(config, 'skills.excludeSkillNames')),
    }
  }

  #readRaw(reader: HomeReader, pathRow: PathRecord): string | null {
    if (pathRow.contentHash === null) return null
    return reader.getContent(pathRow.contentHash)?.text ?? null
  }

  #buildRow(name: string, raw: string, filter: RowFilter, protection: Protection): BuiltRow | null {
    const { doc, parsed } = parseDoc(raw)
    const frontmatter = doc === null ? null : doc.frontmatter
    const description = typeof frontmatter?.description === 'string' ? frontmatter.description : ''
    const whenToUseRaw = typeof frontmatter?.whenToUse === 'string' ? frontmatter.whenToUse : ''
    const whenToUse = whenToUseRaw.trim() !== '' ? whenToUseRaw : undefined
    if (!isVisible(filter, name)) return null
    const invocation = resolveInvocation(name, frontmatter, filter.defaults, (key, code, detail) => this.#warnOnce(key, code, detail))
    const publishReason = !SKILL_NAME_RE.test(name)
      ? 'name is not accepted by the platform skill registry'
      : description.trim() === ''
        ? 'empty description'
        : parsed === null
          ? 'no readable body'
          : null
    if (publishReason !== null) {
      this.#warnOnce(`unpublishable:${name}`, 'provider.unpublishable', `not publishing "${name}" — ${publishReason} (fix the SKILL.md frontmatter; the curator still sees the entry)`)
      return null
    }
    const managed = protection.known && protection.managed
    const pinned = protection.known && protection.pinned
    const protectedSkill = protection.known ? protection.bundled || protection.hubInstalled || protection.pinned : true
    const row: ProviderSkillRow = {
      skillKey: skillKeyForName(name),
      name,
      description,
      ...(whenToUse === undefined ? {} : { whenToUse }),
      provider: EVOLUTION_SKILL_PROVIDER,
      source: EVOLUTION_SKILL_SOURCE,
      managed,
      modelInvocable: invocation.modelInvocable,
      protected: protectedSkill,
      pinned,
      threeFieldHash: threeFieldHashOf({ name, description, whenToUse: whenToUse ?? null }),
      invocation,
      userInvocable: invocation.userInvocable,
      path: materializeTarget(this.#host.paths, `skills/${name}/SKILL.md`),
      resourceBasePath: join(this.#host.paths.skillsRoot, name),
    }
    return { row, content: parsed?.body ?? raw }
  }

  #warnOnce(key: string, code: string, detail: string): void {
    if (this.#warned.has(key)) return
    this.#warned.add(key)
    try {
      this.#host.diagnostics?.record('provider', { code, detail })
    } catch {
      // Diagnostics never affect catalog serving.
    }
  }
}
