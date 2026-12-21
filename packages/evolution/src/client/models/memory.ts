import type { MemoryViewData } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'

export interface MemoryModel {
  readonly intro: string
  readonly stateLabel: string
  readonly stateTone: 'ok' | 'warn' | 'danger' | 'info' | 'neutral'
  readonly budgetText: string
  readonly charsText: string
  readonly fileText: string
  readonly used: number
  readonly limit: number
  readonly tokenMode: boolean
  readonly percent: number
  readonly overBy: number | null
  readonly entries: readonly { readonly index: number; readonly text: string; readonly chars: number }[]
  readonly empty: boolean
  readonly emptyTitle: string
  readonly emptyHint: string
}

export function buildMemoryModel(data: MemoryViewData, kind: 'memory' | 'user', t: Translate): MemoryModel {
  const tokenMode = typeof data.tokenLimit === 'number' && data.tokenLimit > 0
  const limit = tokenMode ? data.tokenLimit! : data.limit
  const used = tokenMode ? data.tokens : data.chars
  const stateMap: Record<string, { key: string; tone: MemoryModel['stateTone'] }> = {
    canonical: { key: '规范', tone: 'ok' }, empty: { key: '空', tone: 'neutral' }, external: { key: '外部文件', tone: 'info' },
    'over-limit': { key: '超出预算', tone: 'warn' }, oversized: { key: '文件过大', tone: 'danger' },
  }
  const state = stateMap[data.state] ?? { key: data.state, tone: 'neutral' as const }
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 0
  return {
    intro: kind === 'memory' ? t('长期记忆 · 模型记住的做法和事实，会在后续对话里带上。') : t('用户画像 · 模型记住的偏好和资料，会在后续对话里带上。'),
    stateLabel: t(state.key),
    stateTone: state.tone,
    budgetText: limit > 0 ? (tokenMode ? t('约 {used} / {limit} token', { used, limit }) : t('{used} / {limit} 字', { used, limit })) : t('无上限'),
    charsText: String(data.chars),
    fileText: data.path === '' ? '—' : data.path,
    used, limit, tokenMode, percent,
    overBy: limit > 0 && used > limit ? used - limit : null,
    entries: data.entries.map((e) => ({ index: e.index, text: e.text, chars: e.chars })),
    empty: data.entries.length === 0,
    emptyTitle: kind === 'memory' ? t('还没有记住任何事。') : t('还没有用户画像信息。'),
    emptyHint: kind === 'memory' ? t('在对话里让模型记住一件事，或由模型在后台更新记忆（添加、替换或删除）；写入后会显示在这里。') : t('在对话里告诉模型你的偏好或资料，或由模型在后台更新用户画像；更新后会显示在这里。'),
  }
}
