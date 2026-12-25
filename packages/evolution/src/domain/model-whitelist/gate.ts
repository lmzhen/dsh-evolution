/** Governance gate for curator/condense model steps (callback-injected; no platform/rows imports). */
import { routeKey, type ModelRoute } from '../../shared/model-whitelist.ts'
import type { WhitelistSnapshot } from './snapshot.ts'

export type GovernanceReason = 'read-error' | 'config-invalid' | 'empty-list' | 'not-allowed' | 'route-unreadable'
export type GovernanceGate =
  | { readonly allowed: true; readonly legacy: true }
  | { readonly allowed: true; readonly route: ModelRoute }
  | { readonly allowed: false; readonly reason: GovernanceReason; readonly route?: ModelRoute }

function routeOf(value: unknown): ModelRoute | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const r = value as { provider?: unknown; model?: unknown }
  return typeof r.provider === 'string' && typeof r.model === 'string' && r.provider.trim() !== '' && r.model.trim() !== ''
    ? { provider: r.provider.trim(), model: r.model.trim() } : undefined
}

/** Pure truth table: off→legacy; invalid/empty→deny before reading the route; on→route check. */
export function evaluateGovernanceRoute(snapshot: WhitelistSnapshot, routeOrError?: ModelRoute | { readonly error: unknown }): GovernanceGate {
  if (snapshot.state === 'off' && !snapshot.readError) return { allowed: true, legacy: true }
  if (snapshot.readError) return { allowed: false, reason: 'read-error' }
  if (snapshot.state === 'on-empty') return { allowed: false, reason: 'empty-list' }
  if (snapshot.state === 'on-invalid') return { allowed: false, reason: 'config-invalid' }
  const route = routeOf(routeOrError)
  if (route === undefined) return { allowed: false, reason: 'route-unreadable' }
  const allowed = new Set(snapshot.models.map(routeKey))
  if (!allowed.has(routeKey(route))) return { allowed: false, reason: 'not-allowed', route }
  return { allowed: true, route }
}

export interface GovernanceGateDeps {
  readonly readSnapshot: () => WhitelistSnapshot
  readonly readRoute: () => ModelRoute
}
/** Build the lazy closure once per row; route is only read after the whitelist state allows it. */
export function createGovernanceGate(deps: GovernanceGateDeps): () => GovernanceGate {
  return () => {
    const snapshot = deps.readSnapshot()
    if (snapshot.state === 'off' && !snapshot.readError) return { allowed: true, legacy: true }
    if (snapshot.readError) return { allowed: false, reason: 'read-error' }
    if (snapshot.state === 'on-empty') return { allowed: false, reason: 'empty-list' }
    if (snapshot.state === 'on-invalid') return { allowed: false, reason: 'config-invalid' }
    try {
      return evaluateGovernanceRoute(snapshot, deps.readRoute())
    } catch {
      return { allowed: false, reason: 'route-unreadable' }
    }
  }
}

const REASON_TEXT: Record<GovernanceReason, string> = {
  'not-allowed': '白名单限制',
  'config-invalid': '模型白名单配置无效',
  'empty-list': '模型白名单为空',
  'read-error': '无法读取模型白名单配置',
  'route-unreadable': '无法读取负责挑选的模型配置',
}
export function governanceReasonText(reason: GovernanceReason): string { return REASON_TEXT[reason] }

/** Ten op×reason complete sentences (COPY-DECK §6; read-error never says "add to whitelist"). */
export function curatorSkipMessage(op: 'nominate' | 'condense', reason: GovernanceReason, route?: ModelRoute): string {
  const routeText = route === undefined ? '' : `${route.provider}/${route.model}`
  if (op === 'nominate') {
    if (reason === 'not-allowed') return `自动整理已跳过模型挑选：负责挑选的模型（${routeText}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。`
    if (reason === 'empty-list') return '自动整理已跳过模型挑选：模型白名单为空。请先把模型加入白名单或关闭白名单模式后重试。'
    if (reason === 'config-invalid') return '自动整理已跳过模型挑选：模型白名单配置无效。请打开会话回顾设置修复后再试。'
    if (reason === 'read-error') return '自动整理已跳过模型挑选：无法读取模型白名单配置。请检查配置后重试。'
    return '自动整理已跳过模型挑选：无法读取负责挑选的模型配置。请检查配置文件中整理使用的模型设置（不在设置页）后重试。'
  }
  if (reason === 'not-allowed') return `已跳过技能改写：负责改写的模型（${routeText}）不在白名单；技能内容未改动，未写回。可把该模型加入白名单或关闭白名单模式后重试。`
  if (reason === 'empty-list') return '已跳过技能改写：模型白名单为空；技能内容未改动，未写回。请先把模型加入白名单或关闭白名单模式后重试。'
  if (reason === 'config-invalid') return '已跳过技能改写：模型白名单配置无效；技能内容未改动，未写回。请打开会话回顾设置修复后再试。'
  if (reason === 'read-error') return '已跳过技能改写：无法读取模型白名单配置；技能内容未改动，未写回。请检查配置后重试。'
  return '已跳过技能改写：无法读取负责改写的模型配置；技能内容未改动，未写回。请检查配置文件中整理使用的模型设置（不在设置页）后重试。'
}
