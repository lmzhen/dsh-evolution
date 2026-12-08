/**
 * The skill page's state machine: which skill is open, which reads are in flight, which row is
 * expanded, and the undo confirmation.
 *
 * G13: every read is one five-state `LoadableState` (client-kit's transition table), every feedback is
 * one `Feedback`, and the open action is an EVENT on the workbench store — a repeated click on the
 * same skill emits again, so no revision counter exists. The two rules that only a state machine can
 * hold remain here: a read takes a ticket so a slow reply cannot land on another skill, and a write
 * result is not erased by the read after it.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createElement, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  beginRead, createReadTickets, hasData, initialLoadable, isReadFeedback, readFailed, readFailedKeeping, readSucceeded,
  type Feedback, type LoadableState,
} from '@deepseek-ai/dsh-evolution-client-kit'
import { type OpenKind } from '../chrome.ts'
import { DiffBody, PreviewBody } from '../document.ts'
import { historyViewModel, type HistoryViewModel } from '../history-presentation.ts'
import { SkillHistoryRefusal, type HealthRow, type SkillRow, type VersionsPayload, type VersionBodyRow, type VersionDiffRow, type VersionRow } from '../api.ts'
import type { RouteFailure } from '@deepseek-ai/dsh-evolution-client-kit/generated/route-client'
import { fillTemplate } from '@deepseek-ai/dsh-evolution-client-kit'
import { FailureBlock, failureText } from '@deepseek-ai/dsh-evolution-client-kit/generated/states'
import { FALLBACKS } from '@deepseek-ai/dsh-evolution-client-kit/generated/fallbacks'
import type { PanelFace } from '../Panel.ts'
import type { SkillErrorNote } from '@deepseek-ai/dsh-evolution-core/skills'
import { errorNotesOf, healthByNameOf, type StatsSnapshot } from '../stats-store.ts'

/** The one expanded row. */
interface OpenRow {
  readonly v: number
  readonly kind: OpenKind
}

/** One lazy read's cached entry: the five-state read plus the ticket that wrote it. */
type CachedRead<T> = LoadableState<T, Feedback> & { readonly ticket: number }

/** Everything the two presentational halves need, plus the actions they call. */
export interface SkillHistoryController {
  readonly query: string
  readonly onQuery: (value: string) => void
  readonly skills: readonly SkillRow[]
  readonly visible: readonly SkillRow[]
  readonly skillsLoaded: boolean
  readonly selected: string | undefined
  readonly onOpen: (name: string) => void
  readonly healthByName: ReadonlyMap<string, HealthRow>
  /** U2-04: the aggregate stats read failed; the list says so and Refresh retries it. */
  readonly statsFeedback: Feedback | undefined
  readonly errorNotes: ReadonlyMap<string, readonly SkillErrorNote[]>
  readonly onRefresh: () => void
  /** The panel-scope sentence (undo result, write failure, post-restore note). */
  readonly feedback: Feedback | undefined
  readonly failureNode: ReactNode
  readonly loaded: boolean
  /** The version read's own failure block (the pane placeholder). */
  readonly versionsFeedback: Feedback | undefined
  readonly model: HistoryViewModel | undefined
  readonly pending: number | undefined
  readonly expanded: OpenRow | undefined
  readonly expandedOf: (row: VersionRow) => ReactNode
  readonly onRestore: (v: number, unitId?: string) => void
  readonly onCancelRestore: () => void
  readonly onToggle: (v: number, kind: OpenKind) => void
}

/** The shared four-state failure block, spoken through this bundle's keys. */
function failureBlock(t: (key: string) => string, failure: RouteFailure): ReactNode {
  const translate = (key: string, values?: Readonly<Record<string, string | number>>): string => {
    const text = t(key)
    return values === undefined ? text : fillTemplate(text, values)
  }
  return FailureBlock({ failure, t: translate, fallback: FALLBACKS['skill-history'] })
}

const EMPTY_STATS: StatsSnapshot = { phase: 'loading', refreshing: false, revision: 0 }
const EMPTY_HEALTH: ReadonlyMap<string, HealthRow> = new Map()
const EMPTY_NOTES: ReadonlyMap<string, readonly SkillErrorNote[]> = new Map()
const NO_SUBSCRIBE = (): (() => void) => () => {}

/**
 * Own the skill page's reads and transient state.
 * @param face - copy plus the data callbacks.
 * @returns the state and callbacks the list/detail views render.
 */
export function useSkillHistory(face: PanelFace): SkillHistoryController {
  // P1-12: selection/search are CONTROLLED — the workbench store is the one owner.
  const selected = face.selected
  const query = face.query
  /** The list read: five states, keeping the previous list when a re-read fails. */
  const [list, setList] = useState<LoadableState<readonly SkillRow[], Feedback>>(initialLoadable())
  const [versions, setVersions] = useState<LoadableState<VersionsPayload, Feedback>>(initialLoadable())
  const [feedback, setFeedback] = useState<Feedback | undefined>(undefined)
  const [pending, setPending] = useState<number | undefined>(undefined)
  const [expanded, setExpanded] = useState<OpenRow | undefined>(undefined)
  const [diffs, setDiffs] = useState<ReadonlyMap<number, CachedRead<VersionDiffRow>>>(new Map())
  const [bodies, setBodies] = useState<ReadonlyMap<number, CachedRead<VersionBodyRow>>>(new Map())
  // One ticket per read scope; only the newest ticket for a scope may write its state.
  const tickets = useRef(createReadTickets()).current
  const selectedRef = useRef(selected)
  /** U2-07: one restore POST at a time; a double-confirm used to fire two writes. */
  const undoInFlight = useRef(false)
  const statsStore = face.stats
  const stats = useSyncExternalStore(
    statsStore?.subscribe ?? NO_SUBSCRIBE,
    statsStore?.getSnapshot ?? (() => EMPTY_STATS),
    statsStore?.getSnapshot ?? (() => EMPTY_STATS),
  )
  useEffect(() => { statsStore?.load() }, [statsStore])
  const healthByName = useMemo(() => stats.data === undefined ? EMPTY_HEALTH : healthByNameOf(stats.data), [stats.data])
  const errorNotes = useMemo(() => stats.data === undefined ? EMPTY_NOTES : errorNotesOf(stats.data), [stats.data])
  /** The sentence one failed read carries, in ONE place: every reader below reports the same way. */
  const failedMessage = (error: unknown): string => {
    // U2-03: a route refusal carries the structured failure, not a log-only sentence.
    if (error instanceof SkillHistoryRefusal) {
      return face.t('error') + ': ' + failureText(error.failure, key => face.t(key as never))
    }
    return face.t('error') + ': ' + (error instanceof Error ? error.message : String(error))
  }

  /** One scoped read failure: the sentence plus the classified failure the shared block renders. */
  const readFeedback = (source: 'list' | 'versions' | 'diff' | 'body' | 'undo', error: unknown): Feedback => ({
    source,
    level: 'failure',
    text: failedMessage(error),
    failure: error instanceof SkillHistoryRefusal ? error.failure : { kind: 'server', status: 0 },
  })

  /** Load one version body under the shared read ticket; used by the current default and the toggle. */
  const loadPreview = (name: string, v: number): void => {
    const ticket = tickets.bump('preview')
    setBodies(current => new Map(current).set(v, { phase: 'loading', refreshing: true, ticket }))
    const stale = (): boolean => selectedRef.current !== name || !tickets.isCurrent('preview', ticket)
    void face.loadBody(name, v).then((body) => {
      if (stale()) { setBodies(current => dropIfTicket(current, v, ticket)); return }
      setBodies(current => new Map(current).set(v, { ...readSucceeded<VersionBodyRow, Feedback>(body), ticket }))
    }).catch((error: unknown) => {
      if (stale()) { setBodies(current => dropIfTicket(current, v, ticket)); return }
      setBodies(current => new Map(current).set(v, { ...readFailed<VersionBodyRow, Feedback>(readFeedback('body', error)), ticket }))
    })
  }

  /** Read the skills again, keeping the previous list when the re-read fails. */
  const reloadSkills = (): void => {
    const ticket = tickets.bump('list')
    setList(current => beginRead(current))
    void face.loadSkills().then((next) => {
      if (!tickets.isCurrent('list', ticket)) return
      setList(readSucceeded<readonly SkillRow[], Feedback>(next, next.length === 0))
      setFeedback(current => current !== undefined && isReadFeedback(current) ? undefined : current)
    }).catch((error: unknown) => {
      if (!tickets.isCurrent('list', ticket)) return
      const failure = readFeedback('list', error)
      setList(current => readFailedKeeping(current, failure))
    })
  }

  /** What one custom (non-state) failure policy reports to the panel-scope sentence. */
  type VersionsOptions = {
    /** Keep the current rows while the re-read lands. */
    readonly keepContent?: boolean
    /** Report the failure outside the versions state (the restore's own sentence). */
    readonly onFailure?: (failure: Feedback) => void
  }

  /**
   * Show one skill's chains. A re-read that FAILS reports through the versions state (its pane owns
   * that sentence), never through the pane of the skill it replaced.
   * @param name - the skill to open.
   * @param options - keep the rows, or take over the failure sentence (the restore).
   */
  const showVersions = (name: string, options: VersionsOptions = {}): void => {
    const ticket = tickets.bump('versions')
    tickets.bump('preview')
    tickets.bump('diff')
    if (options.keepContent === true) {
      setVersions(current => beginRead(current))
    } else {
      setVersions(initialLoadable())
      setPending(undefined)
      setExpanded(undefined)
      setDiffs(new Map())
      setBodies(new Map())
    }
    void face.loadVersions(name).then((next) => {
      if (selectedRef.current !== name || !tickets.isCurrent('versions', ticket)) return
      setVersions(readSucceeded<VersionsPayload, Feedback>(next, next.content.length === 0 && next.support.length === 0))
      if (options.keepContent === true) return
      const current = historyViewModel(next).current[0]
      if (current !== undefined) {
        setExpanded({ v: current.v, kind: 'preview' })
        loadPreview(name, current.v)
      }
    }).catch((error: unknown) => {
      if (selectedRef.current !== name || !tickets.isCurrent('versions', ticket)) return
      const failure = readFeedback('versions', error)
      if (options.onFailure !== undefined) {
        // The restore's follow-up read: the write already owns the sentence, so this read only
        // settles the refreshing modifier and reports through the caller's policy.
        setVersions(current => ({ ...current, refreshing: false }))
        options.onFailure(failure)
        return
      }
      setVersions(current => readFailedKeeping(current, failure))
    })
  }

  /** Open a skill from the list: the owner stores the selection and emits the open event. */
  const open = (name: string): void => {
    if (name !== selected) setFeedback(undefined)
    face.onSelect(name)
  }

  /** What the refresh control does: the stats resource and both reads again, and the sentence stays. */
  const refresh = (): void => {
    face.stats?.refresh()
    reloadSkills()
    if (selected !== undefined) showVersions(selected, { keepContent: true })
  }

  /** Drop the detail state when the owner shows the list again. */
  const clearDetail = (): void => {
    selectedRef.current = undefined
    setVersions(initialLoadable())
    setPending(undefined)
    setExpanded(undefined)
    setDiffs(new Map())
    setBodies(new Map())
  }

  // Mount reads once, exactly like any tab entry; later reads are the store's open EVENTS.
  useEffect(() => {
    if (selected === undefined || selected === '') return
    selectedRef.current = selected
    showVersions(selected)
  }, [])

  useEffect(() => face.subscribeOpen(({ skill }) => {
    if (skill === undefined || skill === '') {
      clearDetail()
      return
    }
    selectedRef.current = skill
    showVersions(skill)
  }), [face.subscribeOpen])

  const restore = (v: number, unitId?: string): void => {
    if (selected === undefined) return
    if (pending !== v) {
      setPending(v)
      return
    }
    setPending(undefined)
    if (undoInFlight.current) return
    undoInFlight.current = true
    const name = selected
    // The write result is localized here; the rows are READ AGAIN because the restore itself
    // recorded a new version, and the shared stats resource is stale until it re-reads (U2-02).
    void face.undo(name, unitId === undefined ? v : undefined, unitId).then(() => {
      face.stats?.refresh()
      showVersions(name, {
        keepContent: true,
        onFailure: () => { setFeedback({ source: 'versions', level: 'info', text: face.t('undo.reloaded') }) },
      })
      setFeedback({
        source: 'undo',
        level: 'success',
        text: unitId === undefined ? face.format('undo.success', { n: v }) : face.t('undo.successUnit'),
      })
    }).catch((error: unknown) => {
      const failure = readFeedback('undo', error)
      setFeedback({ ...failure, source: 'undo', level: 'failure', text: face.t('undo.failed') })
    }).finally(() => { undoInFlight.current = false })
  }

  /**
   * Expand one row, or collapse it: one row is open at a time, and each kind keeps its own lazy read.
   * @param v - the version whose row was clicked.
   * @param kind - which expansion the row should show.
   */
  const toggle = (v: number, kind: OpenKind): void => {
    if (selected === undefined) return
    const cached = kind === 'diff' ? diffs.get(v) : bodies.get(v)
    if (expanded !== undefined && expanded.v === v && expanded.kind === kind) {
      // A FAILED expansion is not an answer: clicking it again retries instead of collapsing.
      if (cached?.phase !== 'failed') {
        setExpanded(undefined)
        return
      }
    }
    setExpanded({ v, kind })
    // A cached answer costs nothing and must not invalidate a read already in flight.
    if (cached !== undefined && cached.phase !== 'failed') return
    const name = selected
    const ticket = tickets.bump('diff')
    if (kind === 'diff') {
      setDiffs(current => new Map(current).set(v, { phase: 'loading', refreshing: true, ticket }))
      const stale = (): boolean => selectedRef.current !== name || !tickets.isCurrent('diff', ticket)
      void face.loadDiff(name, v).then((diff) => {
        if (stale()) { setDiffs(current => dropIfTicket(current, v, ticket)); return }
        setDiffs(current => new Map(current).set(v, { ...readSucceeded<VersionDiffRow, Feedback>(diff), ticket }))
      }).catch((error: unknown) => {
        if (stale()) { setDiffs(current => dropIfTicket(current, v, ticket)); return }
        setDiffs(current => new Map(current).set(v, { ...readFailed<VersionDiffRow, Feedback>(readFeedback('diff', error)), ticket }))
      })
      return
    }
    loadPreview(name, v)
  }

  // One list read on mount; every later read is a user action.
  useEffect(reloadSkills, [])

  const needle = query.trim().toLowerCase()
  const skills = list.data ?? []
  const visible = useMemo(() => needle === ''
    ? skills
    : skills.filter(skill => skill.name.toLowerCase().includes(needle) || skill.description.toLowerCase().includes(needle)),
  [skills, needle])

  const loaded = hasData(versions)
  const model = versions.data === undefined ? undefined : historyViewModel(versions.data)
  /** Drop the pending confirmation: the control that opened it must not be the only way out. */
  const cancelRestore = (): void => { setPending(undefined) }

  /** What one row shows when it is the open one. */
  const expandedOf = (row: VersionRow): ReactNode => {
    if (expanded === undefined || expanded.v !== row.v) return null
    if (expanded.kind === 'diff') {
      const state = diffs.get(row.v)
      return state === undefined ? null : createElement(DiffBody, { face, diff: state })
    }
    const state = bodies.get(row.v)
    return state === undefined ? null : createElement(PreviewBody, { face, body: state })
  }

  const versionsFeedback = versions.failure ?? versions.lastFailure
  const listFeedback = list.failure ?? list.lastFailure
  const failureNode = versionsFeedback?.failure !== undefined
    ? createElement('div', { className: 'evo-hist-failure' }, failureBlock(face.t, versionsFeedback.failure))
    : listFeedback?.failure !== undefined
      ? createElement('div', { className: 'evo-hist-failure' }, failureBlock(face.t, listFeedback.failure))
      : null
  const statsFailure = stats.lastFailure ?? (stats.phase === 'failed' ? stats.failure : undefined)
  const statsFeedback: Feedback | undefined = statsFailure === undefined
    ? undefined
    : { source: 'stats', level: 'failure', text: face.t('error') + ': ' + statsFailure }

  return {
    query,
    onQuery: face.onQuery,
    skills,
    visible,
    skillsLoaded: list.phase !== 'loading',
    selected,
    onOpen: open,
    healthByName,
    statsFeedback,
    errorNotes,
    onRefresh: refresh,
    feedback,
    failureNode,
    loaded,
    versionsFeedback,
    model,
    pending,
    expanded,
    expandedOf,
    onRestore: restore,
    onCancelRestore: cancelRestore,
    onToggle: toggle,
  }
}

/**
 * Drop a superseded lazy read ONLY if the entry still belongs to that read.
 *
 * P2-30: deleting by version key alone let a stale reply erase a NEWER read that had already reached
 * `ready`, leaving the expanded row blank with no retry path.
 * @param current - the cache.
 * @param key - the version whose entry is dropped.
 * @param ticket - the read that is being abandoned.
 * @returns a new cache without that entry, or the current cache when it is not ours.
 */
function dropIfTicket<K, V extends { readonly ticket?: number | undefined }>(current: ReadonlyMap<K, V>, key: K, ticket: number): ReadonlyMap<K, V> {
  return current.get(key)?.ticket === ticket ? without(current, key) : current
}

function without<K, V>(current: ReadonlyMap<K, V>, key: K): Map<K, V> {
  const next = new Map(current)
  next.delete(key)
  return next
}
