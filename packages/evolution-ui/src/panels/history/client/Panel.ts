/**
 * The skill page: a thin frame around the list, the detail and the state hook.
 *
 * The state machine lives in `skills/useSkillHistory.ts`; the markup lives in `skills/SkillList.ts` and
 * `skills/SkillDetail.ts`. This file only wires them together, so adding a view or a control does not
 * grow the state machine again.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createElement, type ReactNode } from 'react'
import type { Copy } from './chrome.ts'
import { SkillList } from './skills/SkillList.ts'
import { SkillDetail } from './skills/SkillDetail.ts'
import { useSkillHistory } from './skills/useSkillHistory.ts'
import type { SkillRow, VersionBodyRow, VersionDiffRow, VersionsPayload } from './api.ts'
import type { MarkdownWords } from './markdown.ts'
import type { Feedback, FocusTargets } from '@deepseek-ai/dsh-evolution-client-kit'
import type { StatsStore } from './stats-store.ts'

/** What the panel is handed: the dictionary seat, the renderer's words, and the host's callbacks. */
export interface PanelFace extends Copy {
  /** The two words the platform Markdown renderer needs; the dictionary owns them. */
  readonly markdownWords: MarkdownWords
  readonly loadSkills: () => Promise<readonly SkillRow[]>
  readonly loadVersions: (name: string) => Promise<VersionsPayload>
  /** The workbench's ONE stats resource; absent only when the host mounts no stats route at all. */
  readonly stats?: StatsStore | undefined
  readonly loadDiff: (name: string, v: number) => Promise<VersionDiffRow>
  readonly loadBody: (name: string, v: number) => Promise<VersionBodyRow>
  readonly undo: (name: string, v?: number, unitId?: string) => Promise<string>
  /** Controlled selection; the workbench store is the only owner. */
  readonly selected: string | undefined
  /**
   * Subscribe to explicit open requests (SYS-G13-HISTORY): every user open, including a repeated
   * same-skill open, emits once. The hook reads on that event instead of following `selected`.
   */
  readonly subscribeOpen: (listener: (open: { readonly skill: string | undefined }) => void) => () => void
  /** A list click asks the owner to select this skill. */
  readonly onSelect: (name: string) => void
  /** Controlled list search; restored when the user returns from data. */
  readonly query: string
  readonly onQuery: (value: string) => void
  /** The workbench's focus-target ref table: restoring focus is a name lookup, not a class query. */
  readonly focus: FocusTargets
}

/**
 * The panel body.
 * @param face - copy plus the data callbacks.
 * @returns the panel element.
 */
export function SkillHistoryPanel(face: PanelFace): ReactNode {
  const history = useSkillHistory(face)
  const feedback: Feedback | undefined = history.feedback
  return createElement('div', { className: 'evo-hist-frame' },
    createElement('div', { className: 'evo-hist-root', 'data-detail': history.selected === undefined ? 'false' : 'true' },
      createElement(SkillList, {
        copy: face,
        focus: face.focus,
        query: history.query,
        onQuery: history.onQuery,
        skills: history.skills,
        visible: history.visible,
        skillsLoaded: history.skillsLoaded,
        selected: history.selected,
        onOpen: history.onOpen,
        healthByName: history.healthByName,
        statsFeedback: history.statsFeedback,
      }),
      createElement(SkillDetail, {
        copy: face,
        focus: face.focus,
        onRefresh: history.onRefresh,
        selected: history.selected,
        feedback,
        errorNotes: history.errorNotes.get(history.selected ?? '') ?? [],
        failureNode: history.failureNode,
        skills: history.skills,
        skillsLoaded: history.skillsLoaded,
        loaded: history.loaded,
        versionsFeedback: history.versionsFeedback,
        model: history.model,
        pending: history.pending,
        expanded: history.expanded,
        expandedOf: history.expandedOf,
        onRestore: history.onRestore,
        onCancelRestore: history.onCancelRestore,
        onToggle: history.onToggle,
      }),
    ),
  )
}
