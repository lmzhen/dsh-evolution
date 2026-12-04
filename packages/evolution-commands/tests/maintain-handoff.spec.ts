// @tier pre-tag
/**
 * G2 (0.20.0) command-face fixtures: `maintain handoff`, id-less `report`/`cancel`,
 * the three empty states, and the opt-in automatic handoff. Every case runs under
 * `tempHome`, so the real evolution home is never touched.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import * as Commands from '../src/index.ts'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { captureCommands } from '@deepseek-ai/dsh-evolution-test-support/commands-stub'
import { provideChannel } from '@deepseek-ai/dsh-evolution-test-support/fake-channel-services'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'

type Result = { kind: 'success' | 'error'; text: string }
type Handler = { handler(invocation: { rawInput?: string; agent?: unknown }): Promise<Result> }

type Receiver = { agent: Record<string, unknown>; calls: string[]; sent: () => string }

/**
 * A fake session receiver. `followup`/`inject` are PROTOTYPE methods that write through
 * `this`, so a detached call throws — that is the 0.3.73 shape the N13b rule exists for.
 * @param mode - which primitive the host exposes.
 * @returns the agent plus what it received.
 */
function receiver(mode: 'followup' | 'inject' | 'proto' | 'none'): Receiver {
  const calls: string[] = []
  const proto = {
    followup(this: Record<string, unknown>, message: unknown) {
      this['sent'] = message
      calls.push('followup')
    },
    inject(this: Record<string, unknown>, message: unknown) {
      this['sent'] = message
      calls.push('inject')
    },
  }
  // 'proto' keeps the methods on the PROTOTYPE (a detached call loses `this` — the 0.3.73 shape);
  // the other modes install an explicitly bound arrow, which is what an ordinary host exposes.
  const agent: Record<string, unknown> = mode === 'proto' ? Object.create(proto) as Record<string, unknown> : {}
  if (mode === 'followup') agent['followup'] = (message: unknown): void => { proto.followup.call(agent, message) }
  if (mode === 'inject') agent['inject'] = (message: unknown): void => { proto.inject.call(agent, message) }
  const sent = (): string => {
    const message = agent['sent'] as { content?: Array<{ text?: string }> } | undefined
    return message?.content?.[0]?.text ?? ''
  }
  return { agent, calls, sent }
}

/** The demo-skill this bed scans. It is a REAL multi-line body: the earlier form joined everything
 * with a literal `\\n`, so it was one 2.5 kchar line and the signals the structured plan names were
 * never the ones this file produces (review P2-10). The plan below stays hand-written fixture data —
 * the validator accepts any known signal id — so this body only has to be a valid skill on disk. */
const SKILL_BODY = ['---', 'name: demo-skill', 'description: Demo skill.', '---', '', '# x', '', '## A', '', '## A', '', 'y'.repeat(2_500), ''].join('\n')

/** A structured plan the validator accepts in this bed (copy of the report fixture). */
const STRUCTURED_PLAN = {
  verdict: 'issues',
  plan: [{
    kind: 'skill-level',
    names: ['demo-skill'],
    rule: 'B3',
    evidence: [
      { signal: 'dup_heading', value: 'A(2)' },
      { signal: 'overlong_line', value: '7:2500' },
      { signal: 'narrow_name', value: 'session-verb' },
    ],
    finding: 'Duplicate heading.',
    recommendation: 'patch: remove the duplicate heading',
    semantic_reasoning: 'duplicate heading shape',
    impact: 'better',
    impact_reason: 'remove duplicate',
    reversibility: 'patch',
    undo_path: 'backup restore',
    confidence: 0.8,
    needs_human: true,
    is_override: false,
  }],
  notes: ['a plain note'],
}

/** The write half of the volatile-config protocol (cosmokit). The settings service updates a live
 * field through this symbol, which is what makes an `applies: live` row change without a remount. */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

async function mount(options: { handoff?: boolean; live?: boolean } = {}) {
  const dir = await tempHome('evo-g2-handoff-')
  const root = join(dir, 'skills')
  const skillDir = join(root, 'demo-skill')
  await mkdir(skillDir, { recursive: true })
  await writeFile(join(skillDir, 'SKILL.md'), SKILL_BODY, 'utf8')
  const ctx = activationReadyContext()
  let handler: Handler | undefined
  ctx.provide('commands', captureCommands((definition) => { handler = definition as Handler }))
  ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
  let releaseOutcome: (() => void) | undefined
  let starts = 0
  provideChannel(ctx, ({
    async start() {
      starts += 1
      // The stub answers the FAMILY's consumer, which reads `outcome.text`; the platform's
      // `SubagentResult` declares `output`/`structured` instead — the drift verify-platform-contract
      // tracks. The cast states the mismatch here rather than bending the fixture's runtime shape.
      return { dispose: async () => {}, result: new Promise((resolve) => { releaseOutcome = () => { resolve({ text: 'x', structured: STRUCTURED_PLAN }) } }) }
    },
  }))
  const plain = { root, maintainCooldownMs: 0, ...(options.handoff === undefined ? {} : { maintainHandoffOnSettle: options.handoff }) }
  // `ctx.plugin` validates the INPUT config, and a live reference is not a boolean, so the "live" bed
  // parses the config with the plugin's own schema — the same object cordis hands `apply` — and calls
  // `apply` directly. Every other bed goes through the loader path.
  const parsed = Commands.Config(plain)
  if (options.live === true) {
    // A one-plugin wrapper, not `Commands.apply` on the root context: cordis runs a plugin's
    // injections inside a fiber, and an `apply` called directly registers nothing at all.
    await ctx.plugin({ name: 'live-switch-bed', apply: (inner: Context) => { Commands.apply(inner, parsed) } })
  } else await ctx.plugin(Commands, plain)
  // The reference the parse created for the `.volatile()` field: the platform writes a settings change
  // through THIS object (it collects the mounted row's references), so writing it here is what a
  // settings write does. See the live-write case.
  const parsedSwitch = (parsed as unknown as Record<string, unknown>)['maintainHandoffOnSettle']
  if (parsedSwitch === undefined) throw new Error('the schema parse produced no volatile reference for maintainHandoffOnSettle')
  // The write half of the protocol, looked up once: the symbol is not a `unique symbol`, so it
  // cannot be a computed member in a type, and an indexed lookup is optional under
  // noUncheckedIndexedAccess. A missing write would surface as the live-write case failing.
  const writeSwitchValue = (parsedSwitch as { [key: symbol]: ((value: boolean) => void) | undefined })[VOLATILE_WRITE]
  return {
    dir,
    writeSwitch: (value: boolean): void => { writeSwitchValue?.(value) },
    handler: handler as Handler,
    releaseReady: () => releaseOutcome !== undefined,
    // `release` always releases the LATEST run's outcome, so a bed that runs twice waits for the
    // second start before releasing again.
    startedRuns: () => starts,
    release: () => releaseOutcome?.(),
  }
}

async function waitSettled(handler: Handler, id: string): Promise<void> {
  for (let attempt = 0; attempt < 2000; attempt++) {
    const status = await handler.handler({ rawInput: 'maintain status ' + id })
    if (!/\srunning\s/.test(status.text)) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('maintenance run never settled')
}

describe('G2 (0.20.0) maintain handoff and id-less subcommands', () => {
  it('names the three empty states instead of one blurry answer', async () => {
    const bed = await mount()
    for (const line of ['maintain report', 'maintain cancel', 'maintain handoff']) {
      const answer = await bed.handler.handler({ rawInput: line, agent: receiver('followup').agent })
      expect(answer.kind, line).toBe('error')
      expect(answer.text, line).toContain('本 home 还没有维护运行记录')
      expect(answer.text, line).not.toContain('本 home 里没有  这次运行')
    }
    const bad = await bed.handler.handler({ rawInput: 'maintain report nope' })
    expect(bad.text).toContain('本 home 里没有 nope 这次运行')
    await mkdir(join(bed.dir, 'evolution'), { recursive: true })
    await writeFile(join(bed.dir, 'evolution', 'runs.json'), 'not an index', 'utf8')
    const unreadable = await bed.handler.handler({ rawInput: 'maintain report' })
    expect(unreadable.kind).toBe('error')
    expect(unreadable.text).toContain('读不出来')
    expect(unreadable.text).toContain('不等于')
  })

  it('answers sentence F for the id-less forms when a stale in-memory view meets an unreadable index (review P1-1)', async () => {
    const bed = await mount()
    const home = join(bed.dir, 'evolution')
    await mkdir(home, { recursive: true })
    // Deterministic on purpose: a settled row the process learns about FIRST (no scan, no timer),
    // so its in-memory view is non-empty when the home's index goes bad.
    await writeFile(join(home, 'runs.json'), JSON.stringify({
      schemaVersion: 1,
      runs: [{
        id: 'stale-1', kind: 'maintain', state: 'succeeded', startedAt: 1, endedAt: 2,
        resultRef: join(home, 'reports', 'maintain-stale-1.json'),
      }],
    }), 'utf8')
    const listed = await bed.handler.handler({ rawInput: 'maintain status' })
    expect(listed.kind).toBe('success')
    expect(listed.text).toContain('stale-1')
    // …and THEN the index becomes unreadable. Every id-less form must say so instead of answering
    // from the stale view (the posture `maintain status` already takes for its list branch).
    const corrupt = (): Promise<void> => writeFile(join(home, 'runs.json'), 'not an index', 'utf8')
    await corrupt()
    const report = await bed.handler.handler({ rawInput: 'maintain report' })
    expect(report.kind).toBe('error')
    expect(report.text).toContain('读不出来')
    expect(report.text).not.toContain('没有结果')
    await corrupt()
    const handoff = receiver('followup')
    const refused = await bed.handler.handler({ rawInput: 'maintain handoff', agent: handoff.agent })
    expect(refused.kind).toBe('error')
    expect(refused.text).toContain('读不出来')
    expect(handoff.calls).toEqual([])
    await corrupt()
    const cancel = await bed.handler.handler({ rawInput: 'maintain cancel' })
    expect(cancel.kind).toBe('error')
    expect(cancel.text).toContain('读不出来')
    // An explicit id still answers from this process's own history (no report file => "no result",
    // NOT the index sentence), while an unknown id says the unreadable index proves nothing.
    const known = await bed.handler.handler({ rawInput: 'maintain report stale-1' })
    expect(known.kind).toBe('error')
    expect(known.text).toContain('没有结果')
    await corrupt()
    const unknown = await bed.handler.handler({ rawInput: 'maintain report nope' })
    expect(unknown.kind).toBe('error')
    expect(unknown.text).toContain('不能证明那次运行没发生过')
  })


  it('hands a settled report over as a pointer plus protocol, and refuses while running', async () => {
    const bed = await mount()
    const auto = receiver('followup')
    const started = await bed.handler.handler({ rawInput: 'maintain', agent: auto.agent })
    const id = /\/evolution maintain status (\S+)/.exec(started.text)?.[1] as string
    expect(id).toBeTruthy()
    const early = receiver('followup')
    const running = await bed.handler.handler({ rawInput: 'maintain handoff', agent: early.agent })
    expect(running.kind).toBe('error')
    expect(running.text).toContain('仍在进行')
    expect(early.calls).toEqual([])
    for (let attempt = 0; attempt < 2000 && !bed.releaseReady(); attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    bed.release()
    await waitSettled(bed.handler, id)
    expect(auto.calls, 'the switch is OFF by default: settling injects nothing').toEqual([])
    const asked = receiver('followup')
    const handed = await bed.handler.handler({ rawInput: 'maintain handoff', agent: asked.agent })
    expect(handed.kind).toBe('success')
    expect(handed.text).toContain('已把运行 ' + id + ' 交给模型')
    expect(asked.calls).toEqual(['followup'])
    const pointer = asked.sent()
    expect(pointer).toContain('[evolution maintain]')
    expect(pointer).toContain('maintain-' + id + '.md')
    expect(pointer).toContain('REPORT-ONLY')
    expect(pointer).toContain('skill_manage')
    // G1's ledger supplies the confirmation count; without it (its revert drill) the clause
    // is OMITTED rather than guessed — the pointer still carries the run, verdict and path.
    expect(pointer).toContain('verdict=issues')
    expect(pointer).toContain('1 recommendations')
    if (pointer.includes('of them need your user')) expect(pointer).toMatch(/1 of them need your user/)
    const report = await bed.handler.handler({ rawInput: 'maintain report' })
    expect(report.kind).toBe('success')
    expect(report.text).toContain('verdict=issues')
    const cancel = await bed.handler.handler({ rawInput: 'maintain cancel' })
    expect(cancel.kind).toBe('error')
    expect(cancel.text).toContain('没有可取消的东西')
    const queued = receiver('inject')
    const viaInject = await bed.handler.handler({ rawInput: 'maintain handoff', agent: queued.agent })
    expect(viaInject.text).toContain('并排队')
    expect(queued.calls).toEqual(['inject'])
    const none = await bed.handler.handler({ rawInput: 'maintain handoff', agent: {} })
    expect(none.kind).toBe('error')
    expect(none.text).toContain('E-305')
    const proto = receiver('proto')
    const onReceiver = await bed.handler.handler({ rawInput: 'maintain handoff', agent: proto.agent })
    expect(onReceiver.kind).toBe('success')
    expect(proto.calls, 'the primitive is called ON the receiver (N13b)').toEqual(['followup'])
  })

  it('hands the report over automatically only when the switch is on', async () => {
    const bed = await mount({ handoff: true })
    const auto = receiver('followup')
    const started = await bed.handler.handler({ rawInput: 'maintain', agent: auto.agent })
    expect(started.kind).toBe('success')
    // The scan settles only when the stub's outcome is released; the handoff rides on that settle.
    for (let attempt = 0; attempt < 2000 && !bed.releaseReady(); attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    bed.release()
    for (let attempt = 0; attempt < 2000 && auto.calls.length === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(auto.calls).toEqual(['followup'])
    expect(auto.sent()).toContain('REPORT-ONLY')
  })

  // G3 (0.21.0): the switch carries a user layer now, so cordis hands the plugin a LIVE reference
  // for it and the plugin reads that reference at every settle. This cell is the read's teeth — the
  // reference is written between two runs of the SAME plugin instance and the second run's delivery
  // follows, with no remount. A read cached at mount time (and the plain `=== true` test it
  // replaced: a reference is never `true`) passes no cell here but would silently drop the switch.
  it('follows a live settings write across runs instead of the value it mounted with', async () => {
    const bed = await mount({ handoff: false, live: true })
    const first = receiver('followup')
    const started = await bed.handler.handler({ rawInput: 'maintain', agent: first.agent })
    const id = /\/evolution maintain status (\S+)/.exec(started.text)?.[1] as string
    expect(id).toBeTruthy()
    for (let attempt = 0; attempt < 2000 && !bed.releaseReady(); attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    bed.release()
    await waitSettled(bed.handler, id)
    expect(first.calls, 'the mounted value is OFF: settling injects nothing').toEqual([])
    // What a settings write does to this row's volatile field: the mounted reference, written.
    bed.writeSwitch(true)
    const second = receiver('followup')
    const again = await bed.handler.handler({ rawInput: 'maintain', agent: second.agent })
    expect(again.kind).toBe('success')
    for (let attempt = 0; attempt < 2000 && bed.startedRuns() < 2; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    bed.release()
    for (let attempt = 0; attempt < 2000 && second.calls.length === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
    expect(second.calls).toEqual(['followup'])
    expect(second.sent()).toContain('REPORT-ONLY')
  })
}, 20_000) // every cell here polls a stub on a 10 ms tick; the 5 s default is a load flake waiting to happen.
