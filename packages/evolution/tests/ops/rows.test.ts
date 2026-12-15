/**
 * G3 capability rows wired for real (rows/{review,approval,curator,maintenance,skill-health}.ts):
 * each row provides its real domain service over the shared `evolution` runtime host (no typed
 * unavailable placeholders), and the maintenance row registers the `maintenance_probe` model tool
 * through the public `tools.register` structural surface (definition shape checked structurally;
 * no platform imports in rows/tests).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeFixture, rawWrite, skillMd, type Fixture } from '../domain/write-fixture.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { ApprovalService } from '../../src/domain/ops/approval.ts'
import { MaintenanceService } from '../../src/domain/ops/maintenance.ts'
import { CuratorService } from '../../src/domain/curator/service.ts'
import { ReviewService } from '../../src/domain/review/service.ts'
import { FeedbackService } from '../../src/domain/skills/feedback-service.ts'
import { HealthService } from '../../src/domain/skills/health/health.ts'
import { PROBE_SIGNALS } from '../../src/domain/skills/health/health-model.ts'
import { GraphService } from '../../src/domain/skills/learning-graph.ts'
import { ReplayService } from '../../src/domain/skills/replay.ts'
import { apply as applyReview, inject as injectReview, name as nameReview } from '../../src/rows/review.ts'
import { apply as applyApproval } from '../../src/rows/evolution-approval.ts'
import { apply as applyCurator } from '../../src/rows/curator.ts'
import { apply as applyMaintenance } from '../../src/rows/maintenance.ts'
import { apply as applySkillHealth } from '../../src/rows/skill-health.ts'
import type { RowContext, RuntimeHost } from '../../src/rows/row-kit.ts'

interface Harness {
  ctx: RowContext
  provided: Map<string, unknown>
  injects: Array<{ deps: string[]; callback: (scope: RowContext) => void }>
  cleanups: Array<() => void>
  runCleanups(): void
}

function runtimeHostOf(f: Fixture): RuntimeHost {
  return {
    home: f.home,
    paths: f.paths,
    config: f.host.config,
    diagnostics: f.diagnostics,
    confirm: f.host.confirm,
    now: f.host.now,
    history: new HistoryService(f.home),
  }
}

function harnessOf(host: RuntimeHost): Harness {
  const provided = new Map<string, unknown>()
  const injects: Harness['injects'] = []
  const cleanups: Harness['cleanups'] = []
  const ctx: RowContext = {
    get(name: string): unknown {
      if (name === 'evolution') return host
      return provided.get(name)
    },
    provide(name: string, value: unknown): unknown {
      provided.set(name, value)
      return value
    },
    effect(execute: () => (() => void) | void): unknown {
      const cleanup = execute()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    inject(deps: string[], callback: (scope: RowContext) => void): unknown {
      injects.push({ deps, callback })
      return undefined
    },
  }
  return {
    ctx,
    provided,
    injects,
    cleanups,
    runCleanups() {
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}

test('rows/review: real ReviewService + FeedbackService + analyzers over the shared host; view/analyze/isReviewSession are live', async () => {
  const f = await makeFixture()
  try {
    assert.equal(nameReview, 'evolution-review')
    assert.deepEqual(injectReview, ['evolution'])
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.'))
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const review = h.provided.get('evolutionReview') as Record<string, unknown>
    assert.equal(review.row, 'review')
    assert.equal(review.status, 'available')
    assert.equal(review.review instanceof ReviewService, true)
    assert.equal(review.feedback instanceof FeedbackService, true)
    assert.equal(typeof review.reviewPrompt, 'function')
    const analyzers = review.analyzers as Record<string, Record<string, unknown>>
    assert.deepEqual(Object.keys(analyzers).sort(), ['activity', 'citations', 'feedback', 'health', 'learningGraph', 'quality', 'replay', 'threat'])
    assert.equal(analyzers.threat?.enabled, true)
    assert.equal(analyzers.learningGraph?.service instanceof GraphService, true)
    assert.equal(analyzers.replay?.service instanceof ReplayService, true)
    const analysis = (review.analyze as () => Record<string, unknown>)()
    assert.equal(typeof (analysis.threat as Record<string, unknown>).enabled, 'boolean')
    assert.equal(Array.isArray((analysis.quality as Record<string, unknown>).scores), true)
    const view = (review.view as () => Record<string, unknown>)()
    assert.equal(view.enabled, true)
    assert.equal(view.mode, 'aux')
    assert.equal(Array.isArray(view.findings), true)
    assert.equal(Array.isArray(view.quality), true)
    assert.equal(typeof view.state, 'object')
    assert.equal((review.isReviewSession as (id: string) => boolean)('sess-x'), false)
    // Live switch: turning the threat analyzer off in config is reflected by the getter and analyze().
    f.config.review = { analyzers: { threat: { enabled: false } } }
    assert.equal((review.analyzers as Record<string, Record<string, unknown>>).threat?.enabled, false)
    assert.equal((((review.analyze as () => Record<string, unknown>)().threat) as Record<string, unknown>).enabled, false)
  } finally {
    await f.close()
  }
})

test('rows/approval, rows/curator, rows/skill-health: the provided values are the real services with typed read models', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.'))
    const host = runtimeHostOf(f)
    const approvalHarness = harnessOf(host)
    applyApproval(approvalHarness.ctx)
    const approval = approvalHarness.provided.get('evolutionApproval')
    assert.equal(approval instanceof ApprovalService, true)
    const pending = await (approval as ApprovalService).pending()
    assert.deepEqual(pending, [])
    assert.equal((approval as ApprovalService).settings().enabled, false)

    const curatorHarness = harnessOf(host)
    applyCurator(curatorHarness.ctx)
    const curator = curatorHarness.provided.get('evolutionCurator')
    assert.equal(curator instanceof CuratorService, true)
    const scan = (curator as CuratorService).scan()
    assert.equal(scan.tree.includes('alpha'), true)
    assert.equal(Array.isArray(scan.archiveCandidates), true)
    const status = (curator as CuratorService).status()
    assert.equal(status.paused, false)
    assert.equal(status.runs.length, 0)
    assert.deepEqual((curator as CuratorService).suppressed(), { names: [], version: null, future: false })
    assert.equal((curator as CuratorService).settings().staleAfterDays, 30)

    const healthHarness = harnessOf(host)
    applySkillHealth(healthHarness.ctx)
    const health = healthHarness.provided.get('evolutionSkillHealth')
    assert.equal(health instanceof HealthService, true)
    const rows = (health as HealthService).rows()
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.name, 'alpha')
    assert.equal(rows[0]?.verdict, 'healthy')
    const assessed = (health as HealthService).assessHealth()
    assert.equal(assessed.scan.status, 'complete')
    assert.equal(assessed.scan.unreadable.length, 0)
  } finally {
    await f.close()
  }
})

test('rows/maintenance: real MaintenanceService + maintenance_probe tool registered via the public tools registry (13 signals, output schema/render, timeout budget, disposer)', async () => {
  const f = await makeFixture({ config: { maintenance: { probeTimeoutMs: 120_000 } } })
  try {
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.\n'))
    const h = harnessOf(runtimeHostOf(f))
    applyMaintenance(h.ctx)
    const maintenance = h.provided.get('evolutionMaintenance')
    assert.equal(maintenance instanceof MaintenanceService, true)
    assert.equal((maintenance as MaintenanceService).probe('unknown-signal').detail[0]?.includes('unknown-signal'), true)
    // The tool registration waits for the public `tools` service (ctx.inject structural, no platform import).
    assert.equal(h.injects.length, 1)
    const injected = h.injects[0]!
    assert.deepEqual(injected.deps, ['tools'])
    const registered: Array<Record<string, unknown>> = []
    let disposed = false
    const scopeCleanups: Array<() => void> = []
    const registry = {
      register(tool: unknown): () => void {
        registered.push(tool as Record<string, unknown>)
        return () => {
          disposed = true
        }
      },
    }
    injected.callback({
      get: (name: string) => (name === 'tools' ? registry : undefined),
      provide: () => undefined,
      effect: (execute: () => (() => void) | void) => {
        const cleanup = execute()
        if (typeof cleanup === 'function') scopeCleanups.push(cleanup)
        return cleanup
      },
    } as RowContext)
    assert.equal(registered.length, 1)
    const tool = registered[0]!
    assert.equal(tool.name, 'maintenance_probe')
    assert.equal(tool.timeoutMs, 120_000, 'timeoutMs comes from maintenance.probeTimeoutMs')
    const params = tool.parameters as { properties: { signal: { enum: string[] }; target: { type: string } }; required: string[]; type: string }
    assert.equal(params.type, 'object')
    assert.deepEqual(params.required, ['signal'])
    assert.deepEqual(params.properties.signal.enum, [...PROBE_SIGNALS])
    assert.equal(PROBE_SIGNALS.length, 13)
    assert.equal(params.properties.target.type, 'string')
    const output = tool.output as { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => Array<{ type: string; text: string }> }
    assert.equal(output.schema.type, 'object')
    assert.equal(((output.schema.properties as Record<string, unknown>).detail as Record<string, unknown>).type, 'array')
    assert.equal(typeof output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
    assert.equal((tool.isConcurrencySafe as () => boolean)(), true)
    // Execute through the definition: the result is exactly the shared probe data.
    const ok = await (tool.execute as (args: unknown) => Promise<{ signal: string; target?: string; detail: string[] }>)({ signal: 'body_size', target: 'alpha' })
    assert.equal(ok.signal, 'body_size')
    assert.equal(ok.target, 'alpha')
    assert.match(ok.detail[0] ?? '', /^body=\d+ chars$/)
    assert.deepEqual(output.render({}, ok), [{ type: 'text', text: ok.detail.join('\n') }])
    const unknown = await (tool.execute as (args: unknown) => Promise<{ signal: string; detail: string[] }>)({ signal: 'not-a-signal' })
    assert.match(unknown.detail[0] ?? '', /^unknown-signal 'not-a-signal'/)
    const missing = await (tool.execute as (args: unknown) => Promise<{ signal: string; target?: string; detail: string[] }>)({ signal: 'body_size', target: 'ghost' })
    assert.match(missing.detail[0] ?? '', /not found in snapshot/)
    // Disposal removes the tool with the row effect (HMR-safe).
    for (const cleanup of scopeCleanups) cleanup()
    assert.equal(disposed, true)
    // No tools service in this composition: the row still loads and registers nothing (no throw).
    const h2 = harnessOf(runtimeHostOf(f))
    applyMaintenance(h2.ctx)
    assert.doesNotThrow(() => {
      h2.injects[0]!.callback({ get: () => undefined, provide: () => undefined, effect: (fn: () => (() => void) | void) => fn() } as RowContext)
    })
    assert.equal(h2.provided.has('evolutionMaintenance'), true)
  } finally {
    await f.close()
  }
})
