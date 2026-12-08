/**
 * The TOOL face: the skill list, the version list, and the controls that act on a version.
 *
 * This file renders FACTS. What a row says, in which order and in which slot is decided in core
 * (`skill-row-cells.ts`) and travels with the row, because a browser half cannot import core at
 * runtime; the words come from the locale dictionary through the `Copy` seat. The renderer's only
 * judgements are layout: a cell's slot decides its alignment, and the `aside` slot is the one the
 * browser's ellipsis may never eat (W1).
 *
 * The reading face — a version rendered as a document, and the rendered diff — lives in
 * `document.ts`; the two faces share the scale in `tokens.ts` and nothing else (§15.2 L2b).
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import { formatLocalDateTime } from '@deepseek-ai/dsh-evolution-client-kit'
import { skillRowCells, versionRowCells } from '@deepseek-ai/dsh-evolution-core/skill-row-cells'

import { button, chip, note } from './atoms.ts'
import type { RowCell, SkillRow, VersionRow } from './api.ts'

/** What a chrome builder needs: the dictionary, and nothing else. */
export interface Copy {
  readonly t: (key: string) => string
  readonly format: (key: string, values: Record<string, string | number>) => string
}

/** One kind of expansion a row can show. */
export type OpenKind = 'diff' | 'preview'

/** The local time an ISO timestamp names, as the operator's own clock shows it. */
export function localTime(at: string): string {
  return formatLocalDateTime(at, { seconds: false }) ?? at
}

/** The text one cell shows, resolved through the seat. */
function cellText(copy: Copy, cell: RowCell): string {
  if (!('copy' in cell)) return cell.literal
  return cell.values === undefined ? copy.t(cell.copy) : copy.format(cell.copy, cell.values)
}

/**
 * One line of cells. The slot decides placement; the tone only changes the register.
 * @param cells - the cells of this line, in reading order.
 * @param copy - the dictionary seat.
 * @param className - the line's own class.
 * @param hover - hover text the host cannot express (the local clock), by cell key.
 * @returns the line element.
 */
function cellLine(cells: readonly RowCell[], copy: Copy, className: string, hover: Readonly<Record<string, string>> = {}, key?: string): ReactNode {
  return createElement('div', { key, className },
    cells.map(cell => createElement('span', {
      key: cell.key,
      className: 'evo-hist-cell evo-hist-slot-' + cell.slot + ' evo-hist-tone-' + cell.tone,
      title: hover[cell.key] ?? cell.note,
    }, cellText(copy, cell))))
}

/** The search field above the list. The node is registered into the workbench's focus table. */
export function searchField(copy: Copy, query: string, onQuery: (value: string) => void, inputRef?: (node: HTMLInputElement | null) => void): ReactNode {
  return createElement('div', { className: 'evo-hist-search' },
    createElement('input', {
      type: 'search',
      ref: inputRef,
      value: query,
      placeholder: copy.t('search'),
      'aria-label': copy.t('search'),
      onChange: (event: { target: { value: string } }) => { onQuery(event.target.value) },
    }))
}

/**
 * One skill in the left column: its name and size, then what it is and when it last changed.
 * @param copy - the dictionary seat.
 * @param row - the skill's facts and cells.
 * @param selected - whether this is the open skill.
 * @param onOpen - what a click does.
 * @returns the row.
 */
export function skillLine(copy: Copy, row: SkillRow, selected: boolean, onOpen: () => void, health?: { readonly verdict: string; readonly bodyChars: number | null; readonly findings: number }, buttonRef?: (node: HTMLButtonElement | null) => void): ReactNode {
  const cells = skillRowCells(row)
  return createElement('button', {
    key: row.name,
    ref: buttonRef,
    type: 'button',
    className: 'evo-hist-skill',
    title: row.description,
    'data-skill': row.name,
    'aria-current': selected ? 'true' : undefined,
    onClick: onOpen,
  },
  cellLine(cells.title, copy, 'evo-hist-cell-line'),
  (() => {
    const facts = cells.meta.filter(cell => cell.key !== 'description')
    return [
      facts.length === 0 ? null : cellLine(facts, copy, 'evo-hist-cell-line evo-hist-cell-meta', {}, 'facts'),
      health === undefined || health.verdict === 'healthy' || health.verdict === 'unknown' || (health.verdict === 'ok' && health.findings === 0)
        ? null
        : createElement('span', {
          key: 'health',
          className: 'evo-hist-chip evo-hist-health',
          title: health.bodyChars === null ? undefined : copy.format('tooltip.bodyChars', { n: health.bodyChars }),
        }, copy.t('health.verdict.' + health.verdict) === 'health.verdict.' + health.verdict ? health.verdict : copy.t('health.verdict.' + health.verdict)),
    ]
  })())
}

/** What one version row needs from the panel's state machine. */
export interface VersionRowProps {
  readonly copy: Copy
  readonly row: VersionRow
  /** Whether this row is the one waiting for a confirmation click. */
  readonly confirming: boolean
  /** Which expansion this row currently shows, if any. */
  readonly open: OpenKind | undefined
  /** The expanded content, already built by the caller. */
  readonly expanded: ReactNode
  readonly onRestore: () => void
  readonly onCancel: () => void
  readonly onToggle: (kind: OpenKind) => void
}

/**
 * One version row: what happened, when, how big — then the controls, then whatever is expanded.
 *
 * The write is the only control that can change anything, and it is the only one that ever takes the
 * primary tone; a toggle that merely reveals more is borderless and carries a drawn chevron, so the
 * two kinds cannot be mistaken for each other (W7/W14).
 * @param props - the row, the copy, and the panel's callbacks.
 * @returns the row.
 */
export function versionRow(props: VersionRowProps): ReactNode {
  const { copy, row, confirming, open, expanded, onRestore, onCancel, onToggle } = props
  const cells = versionRowCells(row)
  const current = row.undoable === false
  const actions: ReactNode[] = []
  // A unit's run is a grouping fact, not an action: show it as a quiet chip and keep
  // the full id in the title (the row already carries the unit's own version facts).
  if (row.runId !== undefined) {
    actions.push(createElement('span', {
      key: 'run',
      className: 'evo-hist-chip',
      title: copy.format('run.chip', { id: row.runId }),
    }, copy.format('run.chip', { id: row.runId.slice(0, 8) })))
  }
  if (current) actions.push(chip({ key: 'current', children: copy.t('current') }))
  if (current) actions.push(button({
    key: 'preview', kind: 'toggle', tone: 'primary', expanded: open === 'preview',
    onClick: () => { onToggle('preview') },
    children: open === 'preview' ? copy.t('preview.hide') : copy.t('preview.show'),
  }))
  if (current && row.charsDelta !== undefined) actions.push(button({
    key: 'diff', kind: 'toggle', expanded: open === 'diff',
    onClick: () => { onToggle('diff') },
    children: open === 'diff' ? copy.t('diff.hide') : copy.t('diff.show'),
  }))
  if (!current) {
    actions.push(button({
      key: 'preview', kind: 'toggle', expanded: open === 'preview',
      onClick: () => { onToggle('preview') },
      children: open === 'preview' ? copy.t('preview.hide') : copy.t('preview.show'),
    }))
    const more: ReactNode[] = []
    if (row.undoable === true) {
      if (confirming) more.push(button({ key: 'cancel', onClick: onCancel, children: copy.t('undo.no') }))
      more.push(button({
        key: 'undo',
        tone: confirming ? 'primary' : 'quiet',
        onClick: onRestore,
        children: confirming ? copy.t(row.unitId === undefined ? 'undo.confirm' : 'undo.confirmUnit') : copy.t('undo'),
      }))
    }
    if (row.undoable === true || row.charsDelta !== undefined) {
      more.push(button({
        key: 'diff', kind: 'toggle', expanded: open === 'diff',
        onClick: () => { onToggle('diff') },
        children: open === 'diff' ? copy.t('diff.hide') : copy.t('diff.show'),
      }))
    }
    if (more.length > 0) actions.push(createElement('details', { key: 'more', className: 'evo-hist-more' },
      createElement('summary', null, copy.t('more')), ...more))
  }
  return createElement('div', { key: String(row.v), className: 'evo-hist-row' },
    createElement('div', { className: 'evo-hist-row-body' },
      cellLine(cells.title, copy, 'evo-hist-row-title', { time: localTime(row.at) }),
      cells.meta.length === 0 ? null : cellLine(cells.meta, copy, 'evo-hist-row-summary')),
    createElement('div', { className: 'evo-hist-actions' }, actions),
    expanded === null || expanded === undefined ? null : createElement('div', { className: 'evo-hist-row-expanded' }, expanded))
}

/**
 * One group's heading, and the note that explains the group.
 * @param title - the group's name, already resolved.
 * @param noteText - the group's note, when it has one.
 * @returns the heading and the note, for the caller to place in its own section.
 */
export function groupHeading(title: string, noteText: string | undefined): ReactNode[] {
  return [
    createElement('h3', { key: 'title', className: 'evo-hist-group' }, title),
    noteText === undefined ? null : createElement('p', { key: 'note', className: 'evo-hist-hint' }, noteText),
  ]
}

/** What the list shows when it has nothing to show.
 * S5-07: the sites that render it as a SIBLING in an array must pass a key - a keyless sibling made
 * React warn on every render of the default view (measured: one warning per render, captured by spy).
 */
export function emptyState(text: string, key?: string): ReactNode {
  return createElement('p', { key, className: 'evo-hist-empty' }, text)
}

/** One notice about what just happened. */
export function notice(text: string | undefined, error: boolean): ReactNode {
  if (text === undefined) return null
  return note({ error, children: text })
}

/** A copy control that reports the clipboard verdict instead of swallowing it. */
function CopyCommandButton(props: { copy: Copy; command: string; label: string }): ReactNode {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  // The details menu keeps the same element slots while the selected skill changes;
  // a stale "Copied" must not claim the NEW skill's command is on the clipboard.
  useEffect(() => { setState('idle') }, [props.command])
  const run = async (): Promise<void> => {
    try {
      if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(props.command)
      setState('ok')
    } catch {
      setState('fail')
    }
  }
  const text = state === 'ok' ? props.copy.t('copy.copied') : state === 'fail' ? props.copy.t('copy.failed') : props.label
  return createElement('button', {
    type: 'button',
    className: 'evo-hist-button evo-hist-copy',
    'data-kind': 'action',
    'data-tone': 'quiet',
    'data-copy-state': state,
    title: props.command,
    'aria-live': 'polite',
    onClick: () => { void run() },
  }, text)
}

/** The pane's heading and its one control. The heading is the focus-restore target of the detail. */
export function panelHead(copy: Copy, onRefresh: () => void, title?: string, name?: string, titleRef?: (node: HTMLHeadingElement | null) => void): ReactNode {
  const actions: ReactNode[] = [
    createElement('button', {
      key: 'refresh',
      type: 'button',
      className: 'evo-hist-button',
      'data-kind': 'action',
      'data-tone': 'quiet',
      title: copy.t('refresh'),
      onClick: onRefresh,
    }, copy.t('refresh')),
  ]
  if (name !== undefined) {
    actions.push(createElement('details', { key: 'tidy', className: 'evo-hist-more' },
      createElement('summary', null, copy.t('copy.tidy')),
      createElement(CopyCommandButton, { key: 'offload', copy, command: copy.format('copy.command.offload', { name }), label: copy.t('copy.offload') }),
      createElement(CopyCommandButton, { key: 'condense', copy, command: copy.format('copy.command.condense', { name }), label: copy.t('copy.condense') })))
  }
  return createElement('div', { className: 'evo-hist-head' },
    createElement('h2', { className: 'evo-hist-title', tabIndex: -1, ref: titleRef }, title ?? copy.t('title')),
    ...actions)
}

