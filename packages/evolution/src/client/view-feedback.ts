/**
 * Pure view feedback rules shared by the settings, tidy-up and maintenance screens: how
 * localized help sentences join, and how a server ack is turned into a truthful notice.
 * Kept free of React so the rules run in plain Node tests as well as in the client bundle.
 */
import type { CuratorRunResult } from './adapters.ts'
import type { ViewFace } from './context.ts'
import { humanizeKey, tryKey } from './i18n/index.ts'
import type { Lang } from './i18n/rows.ts'

export type FeedbackFace = Pick<ViewFace, 'lang' | 't'>

/** Join localized field help with the truthful declared-only suffix using the locale's sentence spacing. */
export function joinFieldHelp(lang: Lang, help: string, hint: string): string {
  return help + (lang === 'zh' || lang === 'ja' ? '' : ' ') + hint
}

/** Dynamic skip reason: known reasons are localized, unknown ones stay human-readable. */
export function skippedText(face: Pick<ViewFace, 'lang'>, reason: string): string {
  return tryKey(face.lang, 'curator.skipped.' + reason, humanizeKey(reason))
}

/** Run feedback: only a run with nothing skipped or failed is announced as fully done. */
export function curatorRunNotice(face: FeedbackFace, result: CuratorRunResult, data: Readonly<Record<string, unknown>>): { tone: 'ok' | 'error'; text: string; invalidate: boolean } {
  if (result.skipped !== undefined) return { tone: 'error', text: face.t('curator.runResult.skipped', { reason: skippedText(face, result.skipped) }), invalidate: false }
  if (data.ok === false) return { tone: 'error', text: face.t('approval.action.failed'), invalidate: true }
  if (result.failed.length > 0) return { tone: 'error', text: face.t('curator.run.partial'), invalidate: true }
  return { tone: 'ok', text: face.t('curator.run.done'), invalidate: true }
}

/** Maintenance run feedback: never show a success line for a skipped, cancelled or refused scan. */
export function maintenanceRunNotice(face: FeedbackFace, data: unknown, mode: 'run' | 'facts'): { tone: 'ok' | 'error'; text: string; invalidate: boolean } {
  const record = (data ?? {}) as { ok?: unknown; skipped?: unknown }
  const skipped = typeof record.skipped === 'string' ? record.skipped : undefined
  if (record.ok !== false && skipped === undefined) return { tone: 'ok', text: face.t(mode === 'facts' ? 'maintenance.done.facts' : 'maintenance.done.report'), invalidate: true }
  const key = skipped === 'cooldown' ? 'maintenance.skipped.cooldown' : skipped === 'already-running' ? 'maintenance.skipped.already-running' : skipped === 'cancelled' ? 'maintenance.skipped.cancelled' : undefined
  return { tone: 'error', text: key === undefined ? face.t('approval.action.failed') : face.t(key), invalidate: false }
}
