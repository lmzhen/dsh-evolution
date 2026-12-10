/**
 * The skill-domain listener for platform `fs/observed`.
 *
 * A successful platform read (generic `read`, `str_replace_editor view`, etc.)
 * emits one synchronous observation. This listener maps that display path to a
 * skill target and records the platform's opaque freshness token for the exact
 * reading session. It is deliberately limited to recording: no write behavior,
 * no lock, and no version reinterpretation live here.
 *
 * G04: the handler itself stays synchronous (the platform rejects a throwing
 * observer), but all byte/version work goes through the optional `fs` probe on a queued task.
 * The version string is the platform's `FsVersion`; this package never derives
 * one from `stat` fields.
 *
 * @module @deepseek-ai/dsh-evolution-tool-skill-manage/skill-observations
 */
import type { Context } from '@deepseek-ai/cordis'
import { optionalPort, onEvent } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { FileSystem, FsObservation, FsTarget } from '@deepseek-ai/dsh-fs'
import { contentHash, sessionAudited, ToolDispatchNormalizer } from '@deepseek-ai/dsh-evolution-core'
import { parseFrontmatter, SkillObservationStore, skillIdentityFromTargetKey, skillTargetFromHostPath, type SkillTarget } from '@deepseek-ai/dsh-evolution-core/skills'

/** Actor shape the platform carries on `fs/observed`. */
type ObservationActor = { agent?: { session?: object } } | undefined

/** The platform filesystem surface this listener consumes through the optional `fs` probe. */
type ObservationFs = Pick<FileSystem, 'readText' | 'stat' | 'resolve'>

interface SkillResultEventData {
  readonly isError?: unknown
  readonly message?: { readonly source?: { readonly callId?: unknown }; readonly content?: unknown }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (typeof block === 'object' && block !== null && typeof (block as { text?: unknown }).text === 'string') parts.push((block as { text: string }).text)
  }
  return parts.join('\n')
}

function observationFs(ctx: Context): ObservationFs | undefined {
  // platform-declaration anchor: the platform's `fs` service is declared in
  // core PLATFORM_SERVICE_PROBES. This row deliberately does not inject it: the
  // observation is advisory and a host mounted without fs must keep loading.
  // A property read on a plugin fiber throws instead of returning undefined,
  // so the optional probe goes through ctx.get.
  return optionalPort(ctx, 'fs')
}

/**
 * Record one platform read only when the bytes belong to the version the event
 * named: read first, then re-stat; a change between the two makes the version
 * differ from the event and the observation is dropped.
 */
async function captureObserved(fs: ObservationFs, store: SkillObservationStore, owner: object, target: FsTarget, version: string, recorded: SkillTarget): Promise<void> {
  try {
    const content = await fs.readText(target)
    const info = await fs.stat(target)
    if (info === undefined || info.type !== 'file' || String(info.version) !== version) return
    store.record(owner, { ...recorded, identityKey: skillIdentityFromTargetKey(String(target.targetKey)) }, { kind: 'present', version: contentHash(content) })
  } catch {
    // Observation is advisory; a failed read must not surface in the read tool.
  }
}

async function recordSkillToolRead(ctx: Context, store: SkillObservationStore, root: string, session: object, text: string): Promise<void> {
  const fs = observationFs(ctx)
  if (fs === undefined) return
  const base = /Base directory for this skill: ([^\n]+)/.exec(text)?.[1]?.trim()
  const instructions = /<skill_instructions>\n([\s\S]*?)\n<\/skill_instructions>/.exec(text)?.[1]
  if (base === undefined || instructions === undefined) return
  const path = base.replace(/[\\/]+$/, '') + '/SKILL.md'
  const recorded = skillTargetFromHostPath(root, path)
  if (recorded === undefined) return
  try {
    const target = await fs.resolve(path)
    const markdown = await fs.readText(target)
    const parsed = parseFrontmatter(markdown)
    if (parsed === null || parsed.body.trim() !== instructions.trim()) return
    store.record(session, { ...recorded, identityKey: skillIdentityFromTargetKey(String(target.targetKey)) }, { kind: 'present', version: contentHash(markdown) })
  } catch {
    // Same advisory rule as the fs/observed path.
  }
}

export function installSkillObservationListener(ctx: Context, root: string, store: SkillObservationStore = new SkillObservationStore()): SkillObservationStore {
  ctx.effect(() => () => store.clear(), 'tool-skill-manage.skill-observations')
  const dispatchBySession = new WeakMap<object, ToolDispatchNormalizer>()
  onEvent(ctx, 'session/event', 'emit', (session, event) => {
    // This handler runs inside Session.commit: an exception or an unhandled
    // rejection here becomes host-fatal. Observation is advisory on this path
    // exactly as it is on fs/observed.
    try {
      if (!sessionAudited(ctx, String((session as { id?: unknown }).id ?? ''), false)) return
      let dispatches = dispatchBySession.get(session)
      if (dispatches === undefined) {
        dispatches = new ToolDispatchNormalizer()
        dispatchBySession.set(session, dispatches)
      }
      const scope = String((session as { id?: unknown }).id ?? '')
      dispatches.advance(event, scope)
      const signal = dispatches.settledSignalOf(event, scope)
      if (signal === null || signal.name !== 'skill' || signal.ok !== true) return
      const data = event.data as SkillResultEventData | undefined
      void recordSkillToolRead(ctx, store, root, session, resultText(data?.message?.content)).catch(() => {})
    } catch {
      // A usage metric must never fail the tool batch that produced it.
    }
  })
  onEvent(ctx, 'fs/observed', 'emit', (fsTarget, observation: FsObservation, actor) => {
    // The platform requires this handler to be synchronous and non-throwing.
    // Ownership uses displayPath (the host spelling the root is configured in);
    // identity uses targetKey (the backend's realpath identity).
    try {
      if (observation.kind !== 'present') return
      const owner = (actor as ObservationActor)?.agent?.session
      if (owner === undefined) return
      const recorded = skillTargetFromHostPath(root, String(fsTarget.displayPath ?? fsTarget.targetKey))
      if (recorded === undefined) return
      const fs = observationFs(ctx)
      if (fs === undefined) return
      void captureObserved(fs, store, owner, fsTarget, String(observation.version), recorded)
    } catch {
      // A throwing observation handler would surface inside the platform read
      // tool that emitted the event; observation is advisory.
    }
  })
  return store
}
