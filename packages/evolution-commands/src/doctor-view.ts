/**
 * G6/W8: `buildDoctorView` — the ONE producer of DiagnosticsView.
 *
 * CLI `--json`, the diagnostics route (W6) and the client diagnostics card (W7) all call this
 * function, so they cannot drift: 7 facts (declared/derived values, homes named) + 8 runtime rows
 * (measured state, never rendered as ok when unreadable). The function is pure and NEVER throws: a
 * missing/undecidable provider becomes an `unknown`/`warn`/`fail` row with a remedy, because a
 * doctor that fails to answer is worse than one that names its blind spots.
 * @module @deepseek-ai/dsh-evolution-commands/doctor-view
 */
import { optionalPortFrom } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context } from '@deepseek-ai/cordis'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DIAGNOSTICS_FACT_KEYS,
  DIAGNOSTICS_RUNTIME_KEYS,
  DIAGNOSTICS_VIEW_SCHEMA_VERSION,
  buildCapabilityReport,
  EVOLUTION_PRESET_IDS,
  MAINTAINER_PRESET_ID,
  PLATFORM_LINE,
  REVIEWER_PRESET_ID,
  createSubagentChannel,
  type ChannelState,
  type DiagnosticRow,
  type DiagnosticsView,
  type DocFactRow,
  type HostLocale,
} from '@deepseek-ai/dsh-evolution-core'
import { hostSurface } from '@deepseek-ai/dsh-evolution-platform/http-routes'
import { COMMAND_FALLBACKS } from './command-fallback.ts'
import type { HostCommandKey } from './generated/host-commands.ts'
import { hostCommandText, hostErrorText, resolveHostLocale } from './host-locale.ts'
import { probePlatformWithin, readPlatformView } from './platform-view.ts'

/** The install form the running profile was classified as (the seven values DoctorReport uses). */
export type InstallFormId = 'full' | 'human-gated' | 'preset' | 'host' | 'layered' | 'preset-only' | 'none'

/** The ONE install-form decision; callers only supply the facts their detection read. */
export function classifyInstallForm(input: {
  readonly full: boolean
  readonly preset: boolean
  readonly host: boolean
  readonly humanGated: boolean
  readonly layeredPreset: boolean
  readonly presetDirInstalled: boolean
}): InstallFormId {
  if (input.full || input.preset) return input.humanGated ? 'human-gated' : input.full ? 'full' : 'preset'
  if (input.host) return input.layeredPreset ? 'layered' : 'host'
  return input.presetDirInstalled ? 'preset-only' : 'none'
}

/** One preset's probe result (reviewer/maintainer). */
export interface PresetFacts {
  readonly registered: boolean
  readonly broken?: string | undefined
  readonly id?: string | undefined
}

/** The platform/connection pairing verdict. */
export type PlatformPairing = 'in-window' | 'host-newer' | 'out-of-window' | 'unknown'

/**
 * Every input the view reads. Callers assemble it (assembleDoctorInputs does the soft probing);
 * tests drive each branch directly.
 */
export interface DoctorInputs {
  readonly now: Date
  readonly platformLine: { readonly version: string; readonly floor: string; readonly cohort?: readonly string[] }
  readonly familyVersion: string
  readonly hostVersion?: string | undefined
  readonly form: { readonly id: InstallFormId; readonly evidence: readonly string[]; readonly confidence: 'declared' | 'inferred' }
  readonly probes: { readonly agentPresets: boolean; readonly connection: boolean }
  readonly channels: { readonly review: ChannelState; readonly maintenance: ChannelState }
  readonly presets: { readonly reviewer?: PresetFacts | undefined; readonly maintainer?: PresetFacts | undefined }
  readonly host: { readonly mounted: boolean; readonly reason?: string | undefined; readonly deploymentAllowsRemote?: boolean | undefined }
  readonly runs: { readonly running: number; readonly orphaned: number }
  readonly missingServices?: readonly string[] | undefined
  readonly platformPairing?: PlatformPairing | undefined
  /** Human-facing total of registered host routes, when the carrier reports one (12 today). */
  readonly hostRouteCount?: { readonly mounted: number; readonly total: number } | undefined
  /** Locale for every reader-facing string this view carries (host human-output locale). */
  readonly locale?: HostLocale | undefined
}

/** Resolve one command-output key for this view's locale. */
function text(locale: HostLocale, key: HostCommandKey, values: Readonly<Record<string, string | number>> = {}): string {
  return hostCommandText(locale, key, values)
}

/**
 * The generated catalog keys behind each fact row. Label, home and (where the value is prose)
 * value template all live in the ONE host-command catalog, so no reader-facing Chinese sits in
 * this module.
 */
const FACT_KEYS: Readonly<Record<string, { readonly label: HostCommandKey; readonly home: HostCommandKey }>> = {
  'platform-line': { label: 'doctor.factLabel.platform-line', home: 'doctor.home.platform-line' },
  'family-version': { label: 'doctor.factLabel.family-version', home: 'doctor.home.family-version' },
  'install-form': { label: 'doctor.factLabel.install-form', home: 'doctor.home.install-form' },
  'preset-ids': { label: 'doctor.factLabel.preset-ids', home: 'doctor.home.preset-ids' },
  'readonly-contract': { label: 'doctor.factLabel.readonly-contract', home: 'doctor.home.readonly-contract' },
  'upgrade-order': { label: 'doctor.factLabel.upgrade-order', home: 'doctor.home.upgrade-order' },
  'fallback-map': { label: 'doctor.factLabel.fallback-map', home: 'doctor.home.fallback-map' },
}

/** The generated catalog key behind each runtime row's label. */
const RUNTIME_LABEL_KEYS: Readonly<Record<string, HostCommandKey>> = {
  'subagent-channel': 'doctor.runtimeLabel.subagent-channel',
  'restricted-preset': 'doctor.runtimeLabel.restricted-preset',
  'host-surface': 'doctor.runtimeLabel.host-surface',
  'session-fold': 'doctor.runtimeLabel.session-fold',
  'platform-services': 'doctor.runtimeLabel.platform-services',
  runs: 'doctor.runtimeLabel.runs',
  'platform-pairing': 'doctor.runtimeLabel.platform-pairing',
  'install-form-detected': 'doctor.runtimeLabel.install-form-detected',
}

/**
 * The install form in reader-facing words. The ids are the SAME seven values DoctorReport
 * carries, so the text, --json and the settings card cannot disagree about the form.
 */
const FORM_WORD_KEYS: Readonly<Record<InstallFormId, HostCommandKey>> = {
  full: 'doctor.form.full',
  'human-gated': 'doctor.form.human-gated',
  preset: 'doctor.form.preset',
  host: 'doctor.form.host',
  layered: 'doctor.form.layered',
  'preset-only': 'doctor.form.preset-only',
  none: 'doctor.form.none',
}

function factLabel(locale: HostLocale, key: string): string {
  const keys = FACT_KEYS[key]
  return keys === undefined ? key : text(locale, keys.label)
}

function factHome(locale: HostLocale, key: string): string {
  const keys = FACT_KEYS[key]
  return keys === undefined ? 'README.md' : text(locale, keys.home)
}

function runtimeLabel(locale: HostLocale, key: string): string {
  const label = RUNTIME_LABEL_KEYS[key]
  return label === undefined ? key : text(locale, label)
}

function formWord(locale: HostLocale, id: InstallFormId): string {
  return text(locale, FORM_WORD_KEYS[id])
}

/**
 * Build the seven documentation facts. Values are READER-FACING prose: the CLI text, --json and
 * the settings card all print the same strings, so internal codes, raw evidence paths and
 * "declared/inferred" jargon stay out of the value (the runtime rows and the per-fact home carry
 * the technical half).
 * @param inputs - assembled doctor inputs.
 * @returns the ordered fact rows.
 */
function factsOf(inputs: DoctorInputs, locale: HostLocale): DocFactRow[] {
  const values: Record<string, string> = {
    'platform-line': text(locale, 'doctor.factValue.platform-line', {
      version: inputs.platformLine.version,
      cohort: inputs.platformLine.cohort?.join(' / ') ?? inputs.platformLine.floor,
      floor: inputs.platformLine.floor,
    }),
    'family-version': inputs.familyVersion,
    'install-form': text(locale, 'doctor.factValue.form', {
      form: formWord(locale, inputs.form.id),
      confidence: text(locale, inputs.form.confidence === 'declared' ? 'doctor.confidence.declared' : 'doctor.confidence.inferred'),
    }),
    'preset-ids': text(locale, 'doctor.factValue.preset-ids', { count: EVOLUTION_PRESET_IDS.length }),
    'readonly-contract': text(locale, 'doctor.factValue.readonly-contract'),
    'upgrade-order': text(locale, 'doctor.factValue.upgrade-order'),
    'fallback-map': text(locale, 'doctor.factValue.fallback-map', { count: Object.keys(COMMAND_FALLBACKS).length }),
  }
  const rows: DocFactRow[] = DIAGNOSTICS_FACT_KEYS.map(key => ({
    key,
    label: factLabel(locale, key),
    value: values[key] ?? 'unknown',
    home: factHome(locale, key),
  }))
  return rows.sort((a, b) => a.key.localeCompare(b.key))
}

function channelRow(channels: DoctorInputs['channels'], locale: HostLocale): DiagnosticRow {
  const unavailable = [channels.review, channels.maintenance].filter(
    (state): state is Extract<ChannelState, { kind: 'unavailable' }> => state.kind === 'unavailable',
  )
  if (unavailable.length === 0) {
    return { key: 'subagent-channel', label: runtimeLabel(locale, 'subagent-channel'), status: 'ok', detail: text(locale, 'doctor.channel.ok') }
  }
  const reasons = unavailable.map(state => state.code + ': ' + state.reason)
  return {
    key: 'subagent-channel',
    label: runtimeLabel(locale, 'subagent-channel'),
    status: 'warn',
    detail: reasons.join(text(locale, 'doctor.listSeparator')),
    remedy: text(locale, 'doctor.channel.remedy'),
  }
}

function presetRow(presets: DoctorInputs['presets'], locale: HostLocale): DiagnosticRow {
  const entries = [presets.reviewer, presets.maintainer]
  const label = runtimeLabel(locale, 'restricted-preset')
  if (entries.every(entry => entry === undefined)) {
    return { key: 'restricted-preset', label, status: 'unknown', detail: text(locale, 'doctor.preset.unknownDetail'), remedy: text(locale, 'doctor.preset.unknownRemedy') }
  }
  const broken = entries.filter((entry): entry is PresetFacts => entry !== undefined && entry.broken !== undefined)
  const missing = entries.filter(entry => entry === undefined || !entry.registered)
  if (broken.length > 0) {
    return { key: 'restricted-preset', label, status: 'fail', detail: hostErrorText(locale, 'e-324-restricted-preset-unavailable', { a1: broken.map(entry => entry.broken ?? '').join(text(locale, 'doctor.listSeparator')) }), remedy: text(locale, 'doctor.preset.failRemedy') }
  }
  if (missing.length > 0) {
    return { key: 'restricted-preset', label, status: 'warn', detail: text(locale, 'doctor.preset.warnDetail'), remedy: text(locale, 'doctor.preset.warnRemedy') }
  }
  return { key: 'restricted-preset', label, status: 'ok', detail: text(locale, 'doctor.preset.okDetail') }
}

function hostRow(host: DoctorInputs['host'], count: DoctorInputs['hostRouteCount'], locale: HostLocale): DiagnosticRow {
  const label = runtimeLabel(locale, 'host-surface')
  if (!host.mounted) {
    const fallback = COMMAND_FALLBACKS.approval.command.split(' … ')[0] ?? ''
    return {
      key: 'host-surface',
      label,
      status: 'warn',
      detail: hostErrorText(locale, 'e-325-host-data-plane-unavailable') + text(locale, 'common.wrapParens', { value: host.reason ?? 'unknown' }),
      remedy: text(locale, 'doctor.host.unmountedRemedy', { fallback }),
    }
  }
  const remote = host.deploymentAllowsRemote === true ? text(locale, 'doctor.host.remoteAllowed') : text(locale, 'doctor.host.remoteLocalOnly')
  const mounted = count === undefined ? text(locale, 'doctor.host.ready') : text(locale, 'doctor.host.readyWithCount', { mounted: count.mounted, total: count.total })
  return { key: 'host-surface', label, status: 'ok', detail: text(locale, 'doctor.host.detail', { mounted, remote }) }
}

/**
 * Compare two platform versions, prerelease suffixes included (`0.2.2-rc.0 < 0.2.2-rc.1 <
 * 0.2.2`). Returns null when either side cannot be read as a version: an unreadable version is
 * UNKNOWN, never "compatible".
 */
export function compareVersionText(left: string, right: string): number | null {
  const parse = (text: string): { core: readonly number[]; pre: readonly string[] } | null => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(text.trim())
    if (match === null) return null
    return {
      core: [Number(match[1]), Number(match[2]), Number(match[3])],
      pre: match[4] === undefined ? [] : match[4].split('.'),
    }
  }
  const a = parse(left)
  const b = parse(right)
  if (a === null || b === null) return null
  for (let index = 0; index < 3; index += 1) {
    const leftCore = a.core[index] ?? 0
    const rightCore = b.core[index] ?? 0
    if (leftCore !== rightCore) return leftCore - rightCore
  }
  // A release outranks its prereleases; two prereleases compare identifier by identifier.
  if (a.pre.length === 0 && b.pre.length === 0) return 0
  if (a.pre.length === 0) return 1
  if (b.pre.length === 0) return -1
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    const leftPart = a.pre[index]
    const rightPart = b.pre[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart === rightPart) continue
    const leftNumber = Number(leftPart)
    const rightNumber = Number(rightPart)
    const bothNumbers = Number.isFinite(leftNumber) && Number.isFinite(rightNumber)
    return bothNumbers ? leftNumber - rightNumber : leftPart < rightPart ? -1 : 1
  }
  return 0
}

/**
 * The version verdict against the frozen platform line: below the floor is out-of-window (the host
 * is too old, the plugin cannot be made to work), above the declared line is host-newer, and the
 * window between them is in-window. The old code compared equality only, so every older host read
 * as "the host is newer" and `out-of-window` was unreachable.
 */
export function pairingOf(version: string | undefined, line: { readonly version: string; readonly floor: string }): PlatformPairing {
  if (version === undefined) return 'unknown'
  const againstFloor = compareVersionText(version, line.floor)
  const againstVersion = compareVersionText(version, line.version)
  if (againstFloor === null || againstVersion === null) return 'unknown'
  if (againstFloor < 0) return 'out-of-window'
  if (againstVersion > 0) return 'host-newer'
  return 'in-window'
}

function pairingRow(inputs: DoctorInputs, locale: HostLocale): DiagnosticRow {
  const status = inputs.platformPairing ?? 'unknown'
  const label = runtimeLabel(locale, 'platform-pairing')
  switch (status) {
    case 'in-window':
      return { key: 'platform-pairing', label, status: 'ok', detail: text(locale, 'doctor.pairing.inWindow', { host: String(inputs.hostVersion), line: inputs.platformLine.version }) }
    case 'host-newer':
      return { key: 'platform-pairing', label, status: 'warn', detail: text(locale, 'doctor.pairing.hostNewer', { host: String(inputs.hostVersion), line: inputs.platformLine.version }), remedy: text(locale, 'doctor.pairing.hostNewerRemedy') }
    case 'out-of-window':
      return { key: 'platform-pairing', label, status: 'fail', detail: text(locale, 'doctor.pairing.outOfWindow', { host: String(inputs.hostVersion), floor: inputs.platformLine.floor }), remedy: text(locale, 'doctor.pairing.outOfWindowRemedy') }
    case 'unknown':
      return { key: 'platform-pairing', label, status: 'unknown', detail: inputs.hostVersion === undefined ? text(locale, 'doctor.pairing.unknownNoVersion') : text(locale, 'doctor.pairing.unknownUndecidable'), remedy: text(locale, 'doctor.pairing.unknownRemedy') }
  }
}

function runtimeOf(inputs: DoctorInputs, locale: HostLocale): DiagnosticRow[] {
  const missing = inputs.missingServices ?? []
  const rows: DiagnosticRow[] = [
    channelRow(inputs.channels, locale),
    presetRow(inputs.presets, locale),
    hostRow(inputs.host, inputs.hostRouteCount, locale),
    inputs.probes.connection
      ? { key: 'session-fold', label: runtimeLabel(locale, 'session-fold'), status: 'ok', detail: text(locale, 'doctor.sessionFold.detail') }
      : { key: 'session-fold', label: runtimeLabel(locale, 'session-fold'), status: 'unknown', detail: text(locale, 'doctor.sessionFold.unknownDetail') },
    missing.length === 0
      ? { key: 'platform-services', label: runtimeLabel(locale, 'platform-services'), status: 'ok', detail: text(locale, 'doctor.services.okDetail') }
      : { key: 'platform-services', label: runtimeLabel(locale, 'platform-services'), status: 'warn', detail: text(locale, 'doctor.services.warnDetail', { missing: missing.join(text(locale, 'doctor.itemSeparator')) }), remedy: text(locale, 'doctor.services.warnRemedy') },
    inputs.runs.orphaned > 0
      ? { key: 'runs', label: runtimeLabel(locale, 'runs'), status: 'warn', detail: text(locale, 'doctor.runs.warnDetail', { running: inputs.runs.running, orphaned: inputs.runs.orphaned }), remedy: text(locale, 'doctor.runs.warnRemedy') }
      : { key: 'runs', label: runtimeLabel(locale, 'runs'), status: 'ok', detail: text(locale, 'doctor.runs.okDetail', { running: inputs.runs.running }) },
    pairingRow(inputs, locale),
    inputs.form.confidence === 'declared'
      ? { key: 'install-form-detected', label: runtimeLabel(locale, 'install-form-detected'), status: 'ok', detail: text(locale, 'doctor.form.detectedOk', { form: formWord(locale, inputs.form.id) }) }
      : { key: 'install-form-detected', label: runtimeLabel(locale, 'install-form-detected'), status: 'warn', detail: text(locale, 'doctor.form.detectedInferred', { form: formWord(locale, inputs.form.id), evidence: inputs.form.evidence.join(text(locale, 'doctor.itemSeparator')) }), remedy: text(locale, 'doctor.form.inferredRemedy') },
  ]
  return rows.sort((a, b) => a.key.localeCompare(b.key))
}

/**
 * Build the frozen DiagnosticsView. Pure; never throws.
 * @param inputs - everything the 7+8 rows read (assembleDoctorInputs probes the live host).
 */
export function buildDoctorView(inputs: DoctorInputs): DiagnosticsView {
  const locale = inputs.locale ?? 'zh'
  return {
    schemaVersion: DIAGNOSTICS_VIEW_SCHEMA_VERSION,
    generatedAt: inputs.now.toISOString(),
    facts: factsOf(inputs, locale),
    runtime: runtimeOf(inputs, locale),
  }
}

/** A safe view for a host whose inputs could not be assembled: every row names the failure. */
export function unavailableDoctorView(now: Date, reason: string, locale: HostLocale = 'zh'): DiagnosticsView {
  const facts: DocFactRow[] = DIAGNOSTICS_FACT_KEYS.map(key => ({ key, label: factLabel(locale, key), value: 'unknown', home: factHome(locale, key) }))
  const runtime: DiagnosticRow[] = DIAGNOSTICS_RUNTIME_KEYS.map(key => ({ key, label: runtimeLabel(locale, key), status: 'unknown', detail: text(locale, 'doctor.unavailable.detail', { reason }), remedy: text(locale, 'doctor.unavailable.remedy') }))
  return {
    schemaVersion: DIAGNOSTICS_VIEW_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    facts: facts.sort((a, b) => a.key.localeCompare(b.key)),
    runtime: runtime.sort((a, b) => a.key.localeCompare(b.key)),
  }
}

/** The family version this build carries (nearest package.json above the running module). */
export function familyVersion(): string {
  try {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (let hops = 0; hops < 32; hops += 1) {
      const manifest = join(dir, 'package.json')
      if (existsSync(manifest)) {
        const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
        if (typeof parsed.version === 'string') return parsed.version
      }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* version unknown is an honest 'unknown', not a throw */ }
  return 'unknown'
}

/** The host's own version, read from the installed platform manifest (soft: absent = unknown). */
function hostRuntimeVersion(): string | undefined {
  for (const packageName of ['@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh']) {
    try {
      const require = createRequire(import.meta.url)
      const manifest = require.resolve(packageName + '/package.json')
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string' && parsed.version !== '') return parsed.version
    } catch { /* try the next manifest */ }
  }
  return undefined
}

/**
 * The optional profile-context seat, read through the sanctioned optional probe.
 *
 * A `(ctx as ...).profileContext` property read throws on a plugin fiber when the
 * launcher row did not inject it; `ctx.get` is the only safe absence probe.
 * @param ctx - the host context.
 * @returns the raw seat shape, or undefined when no profile is mounted.
 */
function profileContextSeat(ctx: Context): { readonly dir?: unknown; readonly installAnchor?: unknown } | undefined {
  // platform-declaration anchor: the platform's `profileContext` service is
  // declared in core PLATFORM_SERVICE_PROBES.
  return optionalPortFrom(ctx, 'profileContext')
}

/**
 * The family's bundle names, read from the profile's own two manifests.
 *
 * `pluginManager.listBundles()` resolves plugin metadata for EVERY bundle on every call (~10 module
 * resolutions each; 108 packages on an ordinary profile) and nothing caches it — measured 19 s per
 * diagnostics read, and the same uncached call is what makes the plugin inventory take a minute. The
 * doctor needs only the family's names, and `readBundles()` starts from exactly these two files, so
 * read them directly. `undefined` means "cannot answer here", never "no bundles installed".
 * @param ctx - the host context.
 * @returns the family bundle names, or undefined when the profile context is unavailable.
 */
function familyBundlesFromProfile(ctx: Context): readonly string[] | undefined {
  const profile = profileContextSeat(ctx)
  if (typeof profile?.dir !== 'string' || typeof profile?.installAnchor !== 'string') return undefined
  try {
    const manifest = JSON.parse(readFileSync(join(profile.dir, 'package.json'), 'utf8')) as {
      readonly dsh?: { readonly profile?: { readonly bundles?: readonly unknown[] } }
      readonly dependencies?: Readonly<Record<string, unknown>>
    }
    const selected = (manifest.dsh?.profile?.bundles ?? []).filter((name): name is string => typeof name === 'string')
    const installation = JSON.parse(readFileSync(profile.installAnchor, 'utf8')) as {
      readonly dependencies?: Readonly<Record<string, unknown>>
    }
    const names = [
      ...selected,
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(installation.dependencies ?? {}),
    ]
    return [...new Set(names)].filter(name => name.includes('dsh-evolution-'))
  } catch {
    return undefined
  }
}

/** Only the SELECTED profile bundles: the runtime form, without installed-but-disabled deps. */
function selectedFamilyBundlesFromProfile(ctx: Context): readonly string[] | undefined {
  const profile = profileContextSeat(ctx)
  if (typeof profile?.dir !== 'string') return undefined
  try {
    const manifest = JSON.parse(readFileSync(join(profile.dir, 'package.json'), 'utf8')) as {
      readonly dsh?: { readonly profile?: { readonly bundles?: readonly unknown[] } }
    }
    return (manifest.dsh?.profile?.bundles ?? [])
      .filter((name): name is string => typeof name === 'string')
      .filter(name => name.includes('dsh-evolution-'))
  } catch {
    return undefined
  }
}

/** The family bundles the platform reports (soft probe: a host without the manager answers []). */
async function installedFamilyBundles(ctx: Context): Promise<readonly string[]> {
  const fromProfile = familyBundlesFromProfile(ctx)
  if (fromProfile !== undefined) return fromProfile
  const manager = (ctx as unknown as { get(service: string): unknown }).get('pluginManager')
  const listed = await (manager as { listBundles?(): unknown } | undefined)?.listBundles?.()
  if (!Array.isArray(listed)) return []
  const names: string[] = []
  for (const entry of listed) {
    if (typeof entry !== 'object' || entry === null) continue
    const name = (entry as { name?: unknown }).name
    if (typeof name === 'string' && name.includes('dsh-evolution-')) names.push(name)
  }
  return names
}

/**
 * Assemble the view inputs through the live Context's soft probes.
 *
 * Every probe is optional: an absent service becomes a row value (unknown/warn), never a throw. The
 * channel probe uses W5's own `createSubagentChannel` state machinery, so the doctor reports the
 * SAME availability the review/maintenance runs would see.
 * @param ctx - the host context.
 * @param extras - call-site facts the context cannot answer (runs, host version, install form).
 */
/**
 * Services that exist but answer `degraded`: they are reported in the SAME platform-services row as
 * a missing one, with the reason attached. A registered service whose reads are silently empty (the
 * old projection-port fallback) looked healthy on this row while every projection unit was blank.
 * @param get - the host's service lookup.
 * @returns one `name (reason)` note per degraded family service.
 */
export function degradedServiceNotes(get: (name: string) => unknown): string[] {
  const notes: string[] = []
  const projections = get('evolutionProjections') as { status?: () => string; reason?: () => string | undefined } | undefined
  if (projections !== undefined && typeof projections.status === 'function' && projections.status() === 'degraded') {
    const reason = typeof projections.reason === 'function' ? projections.reason() : undefined
    notes.push('evolutionProjections' + (reason === undefined ? '' : ' (' + reason + ')'))
  }
  return notes
}

export async function assembleDoctorInputs(ctx: Context, extras: {
  readonly runs?: { readonly running: number; readonly orphaned: number } | undefined
  readonly hostVersion?: string | undefined
  readonly form?: DoctorInputs['form'] | undefined
  readonly platformPairing?: PlatformPairing | undefined
  readonly now?: Date | undefined
} = {}): Promise<DoctorInputs> {
  const get = (name: string): unknown => (ctx as unknown as { get(service: string): unknown }).get(name)
  const channel = createSubagentChannel(ctx)
  const probeChannel = async (kind: 'reviewer' | 'maintainer'): Promise<ChannelState> => {
    try {
      const prepared = await probePlatformWithin(async () => await channel.prepare({ kind, allow: ['skill'] }))
      return prepared ?? { kind: 'unavailable', code: 'E-323', reason: 'channel probe timed out' }
    } catch (error) {
      return { kind: 'unavailable', code: 'E-323', reason: error instanceof Error ? error.message : String(error) }
    }
  }
  const [review, maintenance] = await Promise.all([probeChannel('reviewer'), probeChannel('maintainer')])
  const presetsService = get('agentPresets') as { list?(): unknown } | undefined
  let listed: readonly { id?: unknown; broken?: unknown }[] = []
  try {
    const value = await probePlatformWithin(async () => await presetsService?.list?.())
    if (Array.isArray(value)) listed = value as readonly { id?: unknown; broken?: unknown }[]
  } catch { listed = [] }
  const presetOf = (id: string): PresetFacts | undefined => {
    if (listed.length === 0) return undefined
    const entry = listed.find(candidate => candidate.id === id)
    if (entry === undefined) return { id, registered: false }
    return { id, registered: true, ...(typeof entry.broken === 'string' ? { broken: entry.broken } : {}) }
  }
  const presetOfState = (state: ChannelState, fallbackId: string): PresetFacts | undefined =>
    presetOf(state.kind === 'available' ? state.preset.id : fallbackId)
  // K1-01: the diagnostics route has no CLI report to inherit `form` from.
  // Derive it from the SAME runtime source the CLI reads: the platform's
  // enabled bundle rows. The profile manifest is only the fallback (it cannot
  // distinguish "installed dependency" from "selected bundle").
  const selectedProfileBundles = selectedFamilyBundlesFromProfile(ctx)
  const platformForForm = selectedProfileBundles === undefined ? await readPlatformView(ctx) : undefined
  const platformFamilyRows = platformForForm?.bundles?.filter(row => row.name.includes('dsh-evolution-'))
  const platformHasEnabled = platformFamilyRows?.some(row => typeof (row as { enabled?: unknown }).enabled === 'boolean') === true
  const enabledFamilyBundles = selectedProfileBundles ?? (platformHasEnabled ? platformFamilyRows?.filter(row => row.enabled).map(row => row.name) : undefined)
  const bundles = enabledFamilyBundles ?? await installedFamilyBundles(ctx)
  const hasAll = bundles.some(name => name.endsWith('dsh-evolution-all'))
  const hasPreset = bundles.some(name => name.endsWith('dsh-evolution-preset'))
  const hasHost = bundles.some(name => name.endsWith('dsh-evolution-host'))
  // host + generated family preset: the preset row is installed into the profile patch and the
  // registry reports the family preset id; a host-only face does not.
  const hasFamilyPreset = listed.some(entry => typeof entry.id === 'string' && EVOLUTION_PRESET_IDS.includes(entry.id as never))
  const approval = get('evolutionApproval') as { readonly isEnabled?: boolean } | undefined
  const humanGated = approval?.isEnabled === true
  // Fallback only: doctor.ts passes its OWN single detection as extras.form. This branch keeps
  // the diagnostics route/tests working when no caller supplied one, and uses the same semantic
  // ids (no M1..M4 words, and an empty deployment is `none`, not a fake "session preset").
  const detectedId = classifyInstallForm({
    full: hasAll,
    preset: hasPreset,
    host: hasHost,
    humanGated,
    layeredPreset: hasHost && hasFamilyPreset,
    presetDirInstalled: hasFamilyPreset,
  })
  const detectedForm: DoctorInputs['form'] = detectedId === 'full' || detectedId === 'preset' || detectedId === 'human-gated'
    ? { id: detectedId, evidence: [hasAll ? 'bundle dsh-evolution-all installed' : 'bundle dsh-evolution-preset installed', ...(humanGated ? ['approval.enabled: true'] : [])], confidence: 'declared' }
    : detectedId === 'layered'
      ? { id: 'layered', evidence: ['bundle dsh-evolution-host installed', 'family agent preset registered'], confidence: 'declared' }
      : detectedId === 'host'
        ? { id: 'host', evidence: ['bundle dsh-evolution-host installed'], confidence: 'declared' }
        : { id: 'none', evidence: ['no family bundle was reported by the platform manager'], confidence: 'inferred' }
  const platformVersion = hostRuntimeVersion()
  // C3: the ONE capability report drives the platform-services row; no second 5-entry list.
  const degradedNotes = degradedServiceNotes((name) => get(name))
  const capabilityReport = buildCapabilityReport({
    has: name => get(name) !== undefined,
    degraded: name => degradedNotes.find(note => note === name || note.startsWith(name + ' ')),
  })
  // An OPTIONAL service that is simply not mounted is not a degraded platform;
  // it stays visible in capability absence/notes. Only required absence and
  // present-but-degraded services warn this row (cohort acceptance expects ok
  // for a healthy install where an optional row is intentionally absent).
  const missingServices = [...capabilityReport.missing, ...capabilityReport.degraded]
    .filter(edge => edge.side === 'host')
    .filter(edge => edge.status === 'missing' || edge.reason !== 'optional provider is not mounted')
    .map(edge => edge.status === 'degraded' && edge.reason !== undefined ? edge.service + ' (' + edge.reason + ')' : edge.service)
  const host = hostSurface(ctx)
  const hostMounted = host.available
  return {
    locale: resolveHostLocale(ctx),
    now: extras.now ?? new Date(),
    platformLine: { version: PLATFORM_LINE.version, floor: PLATFORM_LINE.floor, cohort: PLATFORM_LINE.cohort },
    familyVersion: familyVersion(),
    hostVersion: extras.hostVersion ?? platformVersion,
    form: extras.form ?? detectedForm,
    probes: { agentPresets: get('agentPresets') !== undefined, connection: get('connection') !== undefined },
    channels: { review, maintenance },
    presets: { reviewer: presetOfState(review, REVIEWER_PRESET_ID), maintainer: presetOfState(maintenance, MAINTAINER_PRESET_ID) },
    host: {
      mounted: hostMounted,
      ...(hostMounted ? {} : { reason: host.reason }),
      ...(host.available ? { deploymentAllowsRemote: host.allowsRemoteAuthorities } : {}),
    },
    runs: extras.runs ?? { running: 0, orphaned: 0 },
    missingServices,
    platformPairing: extras.platformPairing ?? pairingOf(extras.hostVersion ?? platformVersion, PLATFORM_LINE),
  }
}
