/**
 * Skill detail: metadata, read-only body preview, support files, version history with diff/body
 * panels and revert (with a confirm click), pin/unpin, archive/restore. Editing the body or
 * support files happens through `skill_manage` in chat; the page says so instead of linking to a
 * non-existent editor.
 */
import { createElement, useEffect, useRef, useState, type ReactNode } from 'react'
import type { HistoryBodyData, HistoryDiffData, HistoryVersionsData, SkillDetailData, VersionRow } from '../../shared/contract.ts'
import type { HistorySkillRow } from '../../shared/contract.ts'
import type { ViewFace } from '../context.ts'
import { actionLabel, formatDate, groupHunksByPath, lineDiff, timeAgoText } from '../format.ts'
import { useAction, useArmed, useResource } from '../ui/hooks.ts'
import { Badge, DiffRows, FailureBlock, NoticeLine, Spinner } from '../ui/primitives.ts'

/** Row model shared by the list and the detail head (tolerant of extra row fields). */
export interface SkillRowView {
  readonly name: string
  readonly description: string
  readonly versions: number
  readonly managed: boolean
  readonly protectedBy: string | null
  readonly protectionUnknown: boolean
  readonly lastAt: number | null
  readonly pinned: boolean
  readonly bodyChars?: number
  readonly supportFiles?: number | null
  readonly unreadable: boolean
  readonly archived: boolean
  readonly state?: string
}

export function toSkillRow(row: HistorySkillRow): SkillRowView {
  const state = row.state
  return {
    name: row.name,
    description: row.description,
    versions: row.versions,
    managed: row.managed === true,
    protectedBy: row.protectedBy ?? null,
    protectionUnknown: row.protectionUnknown === true,
    lastAt: row.lastAt ?? null,
    pinned: row.pinned === true,
    ...(row.bodyChars === undefined ? {} : { bodyChars: row.bodyChars }),
    ...(row.supportFiles === undefined ? {} : { supportFiles: row.supportFiles }),
    unreadable: row.unreadable === true,
    archived: row.archived === true || state === 'archived' || typeof row.archivedAt === 'number',
    ...(state === undefined ? {} : { state }),
  }
}

function versionTone(v: number, current: number): 'ok' | 'neutral' {
  return v === current ? 'ok' : 'neutral'
}

function VersionPanel(props: { readonly face: ViewFace; readonly name: string; readonly v: number; readonly mode: 'diff' | 'body'; readonly onClose: () => void }): ReactNode {
  const { face, name, v, mode } = props
  const { t } = face
  const key = (mode === 'diff' ? 'history.diff:' : 'history.body:') + name + ':' + String(v)
  const { resource, retry } = useResource<HistoryDiffData | HistoryBodyData>(face.store, key, () => mode === 'diff'
    ? face.api.query('history.diff', { name, v })
    : face.api.query('history.body', { name, v }))
  let content: ReactNode
  if (resource?.data === undefined) {
    content = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry })
      : createElement('p', { className: 'evo-muted', role: 'status' }, mode === 'diff' ? t('skills.diff.loading') : t('skills.preview.loading'))
  } else if (mode === 'diff') {
    content = createElement(DiffPanel, { face, data: resource.data as HistoryDiffData })
  } else {
    const body = resource.data as HistoryBodyData
    content = body.display === ''
      ? createElement('p', { className: 'evo-muted' }, t('skills.detail.noBody'))
      : createElement('div', null,
        createElement('pre', { className: 'evo-pre evo-skill-body' }, body.display),
        body.truncated ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.preview.truncated', { shown: body.shown, total: body.total })) : null,
      )
  }
  return createElement('div', { className: 'evo-version-panel' },
    createElement('div', { className: 'evo-pair-head' },
      createElement('span', { className: 'evo-subtitle' }, t('skills.row.version', { n: v }) + ' · ' + (mode === 'diff' ? t('skills.diff.title') : t('skills.detail.body'))),
      createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: props.onClose }, t('common.hide')),
    ),
    content,
  )
}

function DiffPanel(props: { readonly face: ViewFace; readonly data: HistoryDiffData }): ReactNode {
  const { face, data } = props
  const { t } = face
  const groups = groupHunksByPath(data.hunks)
  return createElement('div', { className: 'evo-diff-panel' },
    createElement('div', { className: 'evo-row-facts' },
      data.against === null
        ? createElement('span', { className: 'evo-fact-chip' }, t('skills.diff.first'))
        : createElement('span', { className: 'evo-fact-chip' }, t('skills.diff.against', { n: data.against })),
      createElement('span', { className: 'evo-fact-chip' }, t('skills.diff.added', { n: data.linesAdded })),
      createElement('span', { className: 'evo-fact-chip' }, t('skills.diff.removed', { n: data.linesRemoved })),
      groups.length > 1 ? createElement('span', { className: 'evo-fact-chip' }, t('skills.diff.files', { n: groups.length })) : null,
    ),
    groups.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('skills.diff.none'))
      : groups.map(group => createElement('div', { key: group.path, className: 'evo-diff-group' },
        createElement('code', { className: 'evo-code evo-small' }, group.path === '' ? t('skills.path.unrecorded') : group.path),
        group.hunks.map((hunk, index) => createElement('div', { key: group.path + ':' + String(index), className: 'evo-diff-hunk' },
          hunk.oldText === '' && hunk.newText === ''
            ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.diff.none'))
            : createElement(DiffRows, { t, block: lineDiff(hunk.oldText, hunk.newText) }),
        )),
      )),
    data.truncated ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.diff.truncated')) : null,
  )
}

/** One flat detail section: heading, optional hint, content — no nested card box. */
function DetailSection(props: { readonly title: string; readonly hint?: string; readonly children?: ReactNode }): ReactNode {
  return createElement('section', { className: 'evo-detail-section' },
    createElement('h3', null, props.title),
    props.hint === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, props.hint),
    props.children,
  )
}

function BodyCard(props: { readonly face: ViewFace; readonly detail: SkillDetailData; readonly unreadable: boolean }): ReactNode {
  const { face, detail, unreadable } = props
  const { t } = face
  let content: ReactNode
  if (unreadable) content = createElement('p', { className: 'evo-muted' }, t('skills.detail.unreadable'))
  else if (detail.body.display === '') content = createElement('p', { className: 'evo-muted' }, t('skills.detail.noBody'))
  else {
    content = createElement('div', null,
      createElement('pre', { className: 'evo-pre evo-skill-body' }, detail.body.display),
      detail.body.truncated ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.body.truncated', { shown: detail.body.shown, total: detail.body.total })) : null,
    )
  }
  return createElement(DetailSection, { title: t('skills.detail.body'), hint: t('skills.detail.editHint') }, content)
}

function SupportCard(props: { readonly face: ViewFace; readonly detail: SkillDetailData }): ReactNode {
  const { face, detail } = props
  const { t } = face
  return createElement(DetailSection, { title: t('skills.detail.support') },
    detail.support.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('skills.detail.noSupport'))
      : createElement('ul', { className: 'evo-plain-list' }, detail.support.map(entry => createElement('li', { key: entry.path, className: 'evo-row' },
        createElement('div', { className: 'evo-row-main' },
          createElement('code', { className: 'evo-code' }, entry.path),
          entry.readable === false
            ? createElement(Badge, { tone: 'error' }, t('skills.support.unreadable'))
            : entry.chars === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('skills.support.chars', { n: entry.chars })),
        ),
      ))),
  )
}

interface VersionListProps {
  readonly face: ViewFace
  readonly name: string
  readonly versions: HistoryVersionsData
  readonly busy: string | null
  readonly armed: string | null
  readonly onArm: (id: string | null) => void
  readonly onUndo: (v: number) => void
  readonly open: { readonly v: number; readonly mode: 'diff' | 'body' } | null
  readonly onOpen: (next: { readonly v: number; readonly mode: 'diff' | 'body' } | null) => void
}

function VersionActions(props: { readonly face: ViewFace; readonly version: VersionRow; readonly busy: boolean; readonly armed: boolean; readonly onArm: () => void; readonly onUndo: () => void; readonly open: 'diff' | 'body' | null; readonly onOpen: (mode: 'diff' | 'body') => void }): ReactNode {
  const { face, version } = props
  const { t } = face
  if (props.armed) {
    return createElement('div', { className: 'evo-row-actions' },
      createElement('span', { className: 'evo-confirm-text' }, t('undo.confirm')),
      createElement('button', { type: 'button', className: 'evo-btn evo-btn-primary', disabled: props.busy, onClick: props.onUndo }, t('undo')),
      createElement('button', { type: 'button', className: 'evo-btn', onClick: props.onArm }, t('common.cancel')),
    )
  }
  return createElement('div', { className: 'evo-row-actions' },
    createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: () => { props.onOpen('diff') } }, props.open === 'diff' ? t('common.hide') : t('skills.version.diff')),
    createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: () => { props.onOpen('body') } }, props.open === 'body' ? t('common.hide') : t('skills.version.body')),
    version.undoable
      ? createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', disabled: props.busy, onClick: props.onArm }, t('undo'))
      : null,
  )
}

function VersionRowItem(props: { readonly face: ViewFace; readonly name: string; readonly version: VersionRow; readonly current: boolean } & Omit<VersionListProps, 'versions' | 'name'>): ReactNode {
  const { face, version, current } = props
  const { t } = face
  const openMode = props.open?.v === version.v ? props.open.mode : null
  const delta = version.charsDelta
  const deltaText = delta === undefined || delta === 0 ? '' : delta > 0 ? t('skills.row.delta.up', { n: delta }) : t('skills.row.delta.down', { n: -delta })
  return createElement('li', { className: 'evo-version-row' },
    createElement('div', { className: 'evo-version-head' },
      createElement('span', { className: 'evo-row-name' }, t('skills.row.version', { n: version.v })),
      current ? createElement(Badge, { tone: versionTone(version.v, version.v) }, t('skills.current')) : null,
      createElement('span', { className: 'evo-small' }, actionLabel(t, version.actionKind ?? version.action)),
      version.at === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, timeAgoText(t, version.at, face.now())),
      deltaText === '' ? null : createElement('span', { className: 'evo-muted evo-small' }, deltaText),
      version.runId === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('skills.run.chip', { id: version.runId })),
    ),
    version.summary === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, version.summary),
    createElement(VersionActions, {
      face, version,
      busy: props.busy === 'undo:' + String(version.v),
      armed: props.armed === 'undo:' + String(version.v),
      onArm: () => { props.onArm(props.armed === 'undo:' + String(version.v) ? null : 'undo:' + String(version.v)) },
      onUndo: () => { props.onUndo(version.v) },
      open: openMode,
      onOpen: (mode: 'diff' | 'body') => { props.onOpen(openMode === mode ? null : { v: version.v, mode }) },
    }),
    openMode === null ? null : createElement(VersionPanel, { face, name: props.name, v: version.v, mode: openMode, onClose: () => { props.onOpen(null) } }),
  )
}

function VersionsCard(props: { readonly face: ViewFace; readonly name: string; readonly data: HistoryVersionsData; readonly busy: string | null; readonly onUndo: (v: number) => void }): ReactNode {
  const { face, name, data, busy } = props
  const { t } = face
  const [armed, setArmed] = useState<string | null>(null)
  const [open, setOpen] = useState<{ readonly v: number; readonly mode: 'diff' | 'body' } | null>(null)
  const content = [...data.content].sort((a, b) => b.v - a.v)
  const currentV = content.find(version => version.current === true)?.v ?? 0
  const shared = { face, name, busy, armed, onArm: setArmed, onUndo: props.onUndo, open, onOpen: setOpen }
  return createElement(DetailSection, { title: t('skills.detail.versions'), hint: t('skills.hint') },
    content.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('skills.detail.noVersions'))
      : createElement('ul', { className: 'evo-plain-list' }, content.map(version => createElement(VersionRowItem, { key: 'c' + String(version.v), version, current: version.v === currentV, ...shared }))),
    data.support.length === 0
      ? null
      : createElement('div', { className: 'evo-support-versions' },
        createElement('h4', { className: 'evo-subtitle' }, t('skills.group.support')),
        createElement('p', { className: 'evo-muted evo-small' }, t('skills.group.support.note')),
        createElement('ul', { className: 'evo-plain-list' }, data.support.map((version, index) => createElement('li', { key: 's' + String(version.v) + ':' + String(index), className: 'evo-small' },
          t('skills.row.version', { n: version.v }) + ' · ' + actionLabel(t, version.actionKind ?? version.action) + (version.path === '' ? '' : ' · ' + version.path),
        ))),
      ),
  )
}

function DetailFacts(props: { readonly face: ViewFace; readonly detail: SkillDetailData; readonly row: SkillRowView }): ReactNode {
  const { face, detail, row } = props
  const { t } = face
  const [descriptionExpanded, setDescriptionExpanded] = useState(false)
  const [descriptionClamped, setDescriptionClamped] = useState(false)
  const descriptionRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    const element = descriptionRef.current
    if (element === null || descriptionExpanded) return
    const measure = (): void => {
      const clamped = element.scrollHeight > element.clientHeight + 1
      setDescriptionClamped(previous => (previous === clamped ? previous : clamped))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [descriptionExpanded, detail.description])
  const badges: ReactNode[] = []
  if (detail.pinned) badges.push(createElement(Badge, { key: 'pin', tone: 'info' }, t('skills.pinned')))
  if (row.archived || detail.state === 'archived' || detail.archivedAt != null) badges.push(createElement(Badge, { key: 'arch', tone: 'unknown' }, t('skills.archived')))
  if (detail.protectionUnknown || row.protectionUnknown) badges.push(createElement(Badge, { key: 'pu', tone: 'warn' }, t('skills.unknownProtection')))
  if (detail.protectedBy !== null && detail.protectedBy !== undefined) badges.push(createElement(Badge, { key: 'prot', tone: 'warn' }, t('skills.state.protected') + ' · ' + detail.protectedBy))
  else if (row.protectedBy !== null && row.protectedBy !== undefined && !detail.protectionUnknown) badges.push(createElement(Badge, { key: 'prot', tone: 'warn' }, t('skills.state.protected')))
  badges.push(createElement(Badge, { key: 'managed', tone: detail.managed ? 'neutral' : 'unknown' }, t(detail.managed ? 'skills.state.managed' : 'skills.state.foreign')))
  return createElement('div', null,
    detail.description === ''
      ? null
      : createElement('div', { className: 'evo-detail' },
        createElement('p', { ref: descriptionRef, className: 'evo-skill-desc' + (descriptionExpanded ? ' evo-skill-desc--expanded' : '') }, detail.description),
        descriptionClamped
          ? createElement('div', { className: 'evo-inline' },
            createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', 'aria-expanded': descriptionExpanded ? 'true' : 'false', onClick: () => { setDescriptionExpanded(!descriptionExpanded) } }, t(descriptionExpanded ? 'common.hide' : 'skills.description.showAll')),
          )
          : null,
      ),
    detail.whenToUse === undefined || detail.whenToUse === '' ? null : createElement('p', { className: 'evo-muted evo-small' }, detail.whenToUse),
    createElement('div', { className: 'evo-inline' }, ...badges),
    detail.archivedAt != null
      ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.archive.at', { at: formatDate(detail.archivedAt) }))
      : null,
  )
}

interface SkillDetailProps {
  readonly face: ViewFace
  readonly name: string
  readonly row: SkillRowView | undefined
  readonly onBack: () => void
  readonly onChanged: () => void
}

/** The skill detail pane (read-only body + support + versions + pin/archive/restore/revert). */
export function SkillDetail(props: SkillDetailProps): ReactNode {
  const { face, name } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'skills.detail:' + name, () => face.api.query('skills.detail', { name }))
  const versionsQuery = useResource(face.store, 'history.versions:' + name, () => face.api.query('history.versions', { name }))
  const action = useAction(face.lang)
  const armed = useArmed()
  const detail = resource?.data
  const busy = resource?.refreshing === true
  const back = createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: props.onBack }, '← ' + t('skills.detail.back'))
  if (detail === undefined) {
    return createElement('div', { className: 'evo-detail' },
      createElement('div', { className: 'evo-toolbar' }, back),
      resource?.phase === 'failed' && resource.failure !== undefined
        ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry })
        : createElement(Spinner, { t }),
    )
  }
  const archived = props.row?.archived === true || detail.state === 'archived' || detail.archivedAt != null
  const pinned = detail.pinned
  const refreshAll = (): void => { face.store.invalidate(['history.', 'skills.', 'overview']) }
  const pin = (): void => {
    const verb = pinned ? 'unpin' : 'pin'
    void action.run(verb, () => face.api.command(('skills.' + verb) as 'skills.pin' | 'skills.unpin', { name }), () => {
      action.setNotice({ tone: 'ok', text: t(verb === 'pin' ? 'skills.pin.done' : 'skills.unpin.done') })
      refreshAll()
    })
  }
  const archive = (): void => {
    void action.run('archive', () => face.api.command('skills.archive', { name }), () => {
      action.setNotice({ tone: 'ok', text: t('skills.archive.done') })
      refreshAll()
    }, failure => { if (failure.code === 'PROTECTED') action.setNotice({ tone: 'error', text: t('error.code.PROTECTED') }) })
  }
  const restore = (): void => {
    void action.run('restore', () => face.api.command('skills.restore', { name }), () => {
      action.setNotice({ tone: 'ok', text: t('skills.restore.done') })
      refreshAll()
    })
  }
  const undo = (v: number): void => {
    void action.run('undo:' + String(v), () => face.api.command('history.undo', { name, v }), data => {
      armed.disarm()
      action.setNotice({ tone: 'ok', text: data.pending ? t('skills.undo.pending') : t('skills.undo.done', { n: data.targetVersion ?? v }) })
      refreshAll()
    })
  }
  return createElement('div', { className: 'evo-detail' },
    createElement('div', { className: 'evo-detail-title-row' },
      back,
      createElement('h3', { className: 'evo-detail-title' }, name),
      createElement('span', { className: 'evo-muted evo-small' }, props.row?.lastAt === null || props.row?.lastAt === undefined ? '' : timeAgoText(t, props.row.lastAt, face.now())),
      createElement('span', { className: 'evo-detail-spacer' }),
      createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', disabled: busy, onClick: refresh }, busy ? t('common.loading') : t('common.refresh')),
    ),
    action.notice === null ? null : createElement(NoticeLine, { notice: action.notice, t }),
    resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      createElement(DetailFacts, { key: detail.description, face, detail, row: props.row ?? toSkillRow({ name, versions: 0, description: detail.description, managed: detail.managed, protectedBy: detail.protectedBy, protectionUnknown: detail.protectionUnknown, lastAt: null, pinned: detail.pinned }) }),
    createElement('div', { className: 'evo-row-actions' },
      createElement('button', { type: 'button', className: 'evo-btn', disabled: action.busy !== null, onClick: pin }, action.busy === 'pin' || action.busy === 'unpin' ? t('common.loading') : t(pinned ? 'skills.unpin' : 'skills.pin')),
      archived
        ? createElement('button', { type: 'button', className: 'evo-btn', disabled: action.busy !== null, onClick: restore }, action.busy === 'restore' ? t('common.loading') : t('skills.restore'))
        : createElement('button', { type: 'button', className: 'evo-btn', disabled: action.busy !== null, onClick: archive }, action.busy === 'archive' ? t('common.loading') : t('skills.archive')),
    ),
    createElement(BodyCard, { face, detail, unreadable: props.row?.unreadable === true }),
    createElement(SupportCard, { face, detail }),
    versionsQuery.resource?.data === undefined
      ? versionsQuery.resource?.phase === 'failed' && versionsQuery.resource.failure !== undefined
        ? createElement(DetailSection, { title: t('skills.detail.versions') },
          createElement(FailureBlock, { t, lang: face.lang, failure: versionsQuery.resource.failure, onRetry: versionsQuery.retry }),
          createElement('p', { className: 'evo-muted evo-small' }, t('skills.versions.failed')),
        )
        : createElement(DetailSection, { title: t('skills.detail.versions') }, createElement(Spinner, { t }))
      : createElement(VersionsCard, { face, name, data: versionsQuery.resource.data, busy: action.busy, onUndo: undo }),
  )
}
