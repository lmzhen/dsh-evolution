/** Curator row assembly: one whitelist gate closure, model port, CuratorService and CondenseService. */
import type { Actor } from '../kernel/plan.ts'
import { createGovernanceGate } from '../domain/model-whitelist/gate.ts'
import { readWhitelist } from '../domain/model-whitelist/snapshot.ts'
import { CondenseService } from '../domain/condense/service.ts'
import { CuratorService } from '../domain/curator/service.ts'
import { ArchiveService } from '../domain/skills/archive-service.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { SkillWriteService } from '../domain/skills/skill-write-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
import { createCuratorModelPort, readGovernanceRoute } from '../platform/curator-model.ts'
import { createWhitelistReader, readWhitelistFrom, runtimeOf, type RowContext, type RuntimeHost } from './row-kit.ts'
import { domainHost } from './row-kit.ts'
import type { DomainHost } from '../domain/policy/ports.ts'

function formatResult(value: unknown): string {
  if (value === null || value === undefined) return '（无）'
  if (typeof value === 'string') return value
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value as { message?: unknown; report?: unknown }
    if (typeof record.message === 'string' && record.message !== '') return record.message
    if (typeof record.report === 'string') return record.report
  }
  return JSON.stringify(value, null, 2)
}

export function createCuratorWiring(ctx: RowContext, host: RuntimeHost, domain: DomainHost): {
  readonly model: import('../domain/curator/service.ts').CuratorModelPort
  readonly gate: () => import('../domain/model-whitelist/gate.ts').GovernanceGate
  readonly service: CuratorService
  readonly condense: CondenseService
  readonly skill: SkillService
} {
  const skill = new SkillService(domain)
  const usage = new UsageService(domain)
  const archive = new ArchiveService(domain)
  const write = new SkillWriteService(domain)
  const model = {
    available: (): boolean => createCuratorModelPort(host.config, ctx.get('llm')).available(),
    complete: (input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }, route?: import('../shared/model-whitelist.ts').ModelRoute) => {
      const port = createCuratorModelPort(host.config, ctx.get('llm'))
      if (route === undefined) return port.complete(input, readGovernanceRoute(host.config))
      return port.complete(input, route)
    },
    completeLegacy: (input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }) => createCuratorModelPort(host.config, ctx.get('llm')).completeLegacy(input),
  }
  const reader = createWhitelistReader(ctx, host.config)
  const gate = createGovernanceGate({
    readSnapshot: () => readWhitelist(reader),
    readRoute: () => readGovernanceRoute(host.config),
  })
  const service = new CuratorService(domain, { skill, usage, archive, model, gate })
  const condense = new CondenseService({
    model, gate, skill,
    write: {
      execute: (request) => write.execute({ args: { ...request.args, action: 'update' }, actor: request.actor as Actor, origin: 'command' }),
    },
    settings: () => {
      const maxTokensRaw = host.config.get<unknown>('curator.curatorReviewMaxTokens')
      const timeoutRaw = host.config.get<unknown>('curator.curatorReviewTimeoutMs')
      return {
        maxTokens: typeof maxTokensRaw === 'number' && maxTokensRaw > 0 ? maxTokensRaw : 2_048,
        timeoutMs: typeof timeoutRaw === 'number' && timeoutRaw > 0 ? timeoutRaw : 300_000,
      }
    },
    formatResult,
    diagnostics: (code, detail) => { try { host.diagnostics.record('curator', { code, detail }) } catch { /* advisory */ } },
  })
  return { model, gate, service, condense, skill }
}

export { domainHost, readWhitelistFrom, runtimeOf }
