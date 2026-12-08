/**
 * The left rail of the skill page: search plus the skill list.
 *
 * It is presentational: the page owns selection and read state, this file only draws the aside so the
 * state machine and the markup stop growing inside one 380-line component. Focus targets are
 * registered into the workbench's ref table (SYS-G13-A11Y), never located by class name.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createElement, useEffect, type ReactNode } from 'react'
import { emptyState, searchField, skillLine, type Copy } from '../chrome.ts'
import type { SkillRow } from '../api.ts'
import type { Feedback, FocusTargets } from '@deepseek-ai/dsh-evolution-client-kit'

/** The health facts the row chip needs; both the old aggregate and the stats rows provide them. */
export interface SkillListHealth {
  readonly verdict: string
  readonly bodyChars: number | null
  readonly findings: number
}

export interface SkillListProps {
  readonly copy: Copy
  readonly focus: FocusTargets
  readonly query: string
  readonly onQuery: (value: string) => void
  readonly skills: readonly SkillRow[]
  readonly visible: readonly SkillRow[]
  readonly skillsLoaded: boolean
  readonly selected: string | undefined
  readonly onOpen: (name: string) => void
  readonly healthByName: ReadonlyMap<string, SkillListHealth>
  /** U2-04: the aggregate stats read failed; badges are absent, not "healthy". */
  readonly statsFeedback?: Feedback | undefined
}

/**
 * Render the skill list aside.
 * @param props - copy, search state and the visible rows.
 * @returns the aside element.
 */
export function SkillList(props: SkillListProps): ReactNode {
  const { focus, selected } = props
  useEffect(() => {
    // Same node and same moment as the old `[aria-current]` query + scrollIntoView: the selected row.
    if (selected !== undefined && selected !== '') focus.scrollIntoView('skill:' + selected)
  }, [selected, props.visible, focus])
  return createElement('aside', { className: 'evo-hist-aside' },
    searchField(props.copy, props.query, props.onQuery, focus.register('history-search')),
    props.statsFeedback === undefined
      ? null
      : createElement('p', { className: 'evo-hist-hint', 'data-role': 'stats-unavailable' }, props.copy.t('stats.failed'), props.statsFeedback.text === '' ? '' : ' — ' + props.statsFeedback.text),
    createElement('div', { className: 'evo-hist-list' },
      props.skills.length === 0
        ? emptyState(props.copy.t(props.skillsLoaded ? 'empty.skills' : 'loading'))
        : props.visible.length === 0
          ? emptyState(props.copy.t('search.none'))
          : props.visible.map(skill => skillLine(
            props.copy,
            skill,
            skill.name === props.selected,
            () => { props.onOpen(skill.name) },
            props.healthByName.get(skill.name),
            focus.register('skill:' + skill.name),
          ))),
  )
}
