// @tier ci-only
import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { PLATFORM_SERVICE_PROBES, sessionAudited } from '@deepseek-ai/dsh-evolution-core'
import { DIAGNOSTICS_FACT_KEYS, DIAGNOSTICS_RUNTIME_KEYS } from '@deepseek-ai/dsh-evolution-core'
import { collectEvolutionBundles, diagnose, renderDiagnosticsText, renderDoctorText } from '../src/doctor.ts'

const stub = { get: () => undefined }

/** The runtime service store, as the two host entry points read it: `/evolution preset install`
 * refuses a base through it and `/evolution doctor` enumerates installable bases through it.
 * `stub` answers undefined for every name — a deployment that provides none of them. */
function serviceStub(...names: string[]): { get: (name: string) => unknown } {
  const present = new Set(names)
  return { get: (name: string): unknown => (present.has(name) ? {} : undefined) }
}

/** G3 (stage 8): a context carrying the two seats the legacy-document segment reads — the
 * platform settings seat (one row's user layer) and the family IO seam over a home whose
 * `settings.yaml` is the only file it can read. */
function legacyStub(home: string, user: Record<string, unknown>): { get(name: string): unknown } {
  const document = join(home, 'settings.yaml')
  return {
    get: (name: string): unknown => name === 'settings'
      ? { describe: (): { ns: string; user: Record<string, unknown> }[] => [{ ns: 'memory-files', user }], update: async (): Promise<void> => {} }
      : name === 'evolutionIo'
        ? { provider: (): { readText(path: string): Promise<string | null> } => ({ readText: async (path: string) => path === document && existsSync(document) ? await readFile(document, 'utf8') : null }) }
        : undefined,
  }
}

async function makeProfile(home: string, profile: string, bundles: string[]): Promise<void> {
  const dir = join(home, 'profiles', profile)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({ dsh: { profile: { bundles } } }), 'utf8')
}

describe('doctor (WB2, 0.3.55)', () => {
  it('T-WB2: classifies the full install form', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-full-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      const report = await diagnose(stub, { home })
      expect(report.installForm).toBe('full')
  expect(report.view.runtime.find(row => row.key === 'install-form-detected')?.detail).toContain('完整功能包')
      // C axis (0.3.77): 'full' is the ATTACH product form — every session
      // carries the family's model rows, which is what the session-scoped gate
      // then resolves per session.
          expect(report.conflicts).toEqual([])
      expect(report.actions.some(action => action.includes('@lmzhen/dsh-evolution-all'))).toBe(false)
      // P0-1 (v11): review is inferred from the bundle (it provides no service
      // key) — a healthy full install must never render review=false.
      expect(report.services.review).toBe(true)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('P0-1 (v11): a host-only install still infers review=true via the bundle', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-review-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-host'])
      const report = await diagnose(stub, { home })
      expect(report.services.review).toBe(true)
        } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('T-WB2: all+host double install is flagged with a choose-one action', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-conflict-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all', '@lmzhen/dsh-evolution-host'])
      const report = await diagnose(stub, { home })
      expect(report.conflicts.length).toBeGreaterThan(0)
      expect(report.actions.join('\n')).toContain('keep exactly one')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  // T-WB2 removed: the family no longer owns session-search index policy.
  it('reports the legacy settings document, and what is still unmigrated (G3)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-legacy-'))
    try {
      await writeFile(join(home, 'settings.yaml'), 'evolution-memory:\n  memoryChars: 2200\nui-chat:\n  transcriptView: standard\n', 'utf8')
      const report = await diagnose(legacyStub(home, {}), { home })
      expect(report.legacy.state).toBe('pending')
      expect(report.legacy.pending).toEqual(['memory-files.memoryChars'])
      const text = renderDoctorText(report)
      expect(text).toContain('legacy settings: 1 family value(s) still on')
      expect(text).toContain('boot migration moves them')
      expect(report.actions.join('\n')).toContain('boot migration moves them')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reports the legacy document as settled once every value sits on its row (G3)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-legacy-done-'))
    try {
      await writeFile(join(home, 'settings.yaml'), 'evolution-memory:\n  memoryChars: 2200\n', 'utf8')
      const report = await diagnose(legacyStub(home, { memoryChars: 2200 }), { home })
      expect(report.legacy.state).toBe('migrated')
      expect(renderDoctorText(report)).toContain('every family value sits on its row')
      expect(report.actions.join('\n')).not.toContain('/evolution migrate')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reports a document without a family section, and no document at all (G3)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-legacy-none-'))
    try {
      await writeFile(join(home, 'settings.yaml'), 'ui-chat:\n  transcriptView: standard\n', 'utf8')
      const none = await diagnose(legacyStub(home, {}), { home })
      expect(none.legacy.state).toBe('none')
      expect(renderDoctorText(none)).toContain('carries no family section')
      await rm(join(home, 'settings.yaml'), { force: true })
      expect((await diagnose(legacyStub(home, {}), { home })).legacy.state).toBe('absent')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('reports the legacy document as unknown when the settings seat or the IO seam is absent (G3)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-legacy-no-seat-'))
    try {
      expect((await diagnose(stub, { home })).legacy.state).toBe('unavailable')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
  it('G5: takes the install form and the review row from the platform surfaces (G5)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-g5-'))
    try {
      const view = {
        get: (name: string): unknown => name === 'pluginManager'
          ? {
            listBundles: (): unknown[] => [
              { name: '@lmzhen/dsh-evolution-all', enabled: true, installed: false, optional: false, removable: true, rows: [], overrides: [] },
              { name: '@lmzhen/dsh-evolution-host', enabled: false, installed: true, optional: false, removable: true, rows: [], overrides: [] },
            ],
            listPlugins: (): unknown[] => [{ entryId: 'include:evolution-review', enabled: true, fiberPhase: 'active' }],
          }
          : undefined,
      }
      const report = await diagnose(view, { home })
      expect(report.installForm).toBe('full')
      expect(report.formSource).toBe('platform')
      expect(report.runtimeBundles).toEqual(['@lmzhen/dsh-evolution-all'])
      // Installed but NOT selected: the plugin page lists it, this runtime mounts nothing of it.
      expect(report.dormantBundles).toEqual(['@lmzhen/dsh-evolution-host'])
      expect(report.serviceSource).toBe('platform')
      expect(report.services.review).toBe(true)
      // The cross-profile aggregate answers a DIFFERENT question and stays empty on this home.
      expect(report.bundles).toEqual([])
      const text = renderDoctorText(report)
      expect(text).toContain('runtime bundles (this profile): @lmzhen/dsh-evolution-all')
      expect(text).toContain('(the live row, this runtime)')
      expect(text).toContain('installed but not selected: @lmzhen/dsh-evolution-host')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('G5: a family row the platform reports as off is not a mounted review row', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-g5-off-'))
    try {
      const view = {
        get: (name: string): unknown => name === 'pluginManager'
          ? { listPlugins: (): unknown[] => [{ entryId: 'include:evolution-review', enabled: false }] }
          : undefined,
      }
      const report = await diagnose(view, { home })
      expect(report.serviceSource).toBe('platform')
      expect(report.services.review).toBe(false)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('G5: reports the platform\'s broken preset, and not the base rows every preset shares', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-g5-presets-'))
    try {
      const view = {
        get: (name: string): unknown => name === 'pluginInventory'
          ? {
            list: async (): Promise<unknown> => ({
              entries: [],
              agentPresets: [
                { id: 'standard', rows: [{ entryId: 'persona', moduleName: 'x', enabled: true }] },
                { id: 'evolution', rows: [{ entryId: 'persona', moduleName: 'x', enabled: true }, { entryId: 'tool-memory', moduleName: 'y', enabled: true }, { entryId: null, moduleName: 'z' }] },
                { id: 'ptc', broken: 'missing base', rows: [] },
              ],
            }),
          }
          : undefined,
      }
      const report = await diagnose(view, { home })
      // `persona` is declared by two presets — measured on a real deployment, EVERY preset
      // composes the same base rows, so that is the healthy steady state and not a finding.
      expect(report.presetIssues).toHaveLength(1)
      const text = renderDoctorText(report)
      expect(text).toContain('agent presets:')
      expect(text).toContain('is BROKEN (missing base)')
      expect(text).not.toContain('declared by')
      expect(report.actions.join('\n')).toContain('agent-preset finding')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('G5: without the platform surfaces the report says unknown instead of claiming none', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-g5-absent-'))
    try {
      const report = await diagnose(stub, { home })
      expect(report.runtimeBundles).toBeNull()
      expect(report.formSource).toBe('aggregate')
      expect(report.serviceSource).toBe('bundles')
      expect(report.presetIssues).toEqual([])
      expect(renderDoctorText(report)).toContain('runtime bundles: unknown — the platform bundle surface')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
  it('renders a human-readable report that ends with next steps', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-render-'))
    try {
      const text = renderDoctorText(await diagnose(stub, { home }))
      expect(text).toContain('安装方式：')
      expect(text).toContain('next steps:')
      expect(text).toContain('dsh plugin --profile web add @lmzhen/dsh-evolution-all')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('W8-S7: the text face is view-first and the install form renders exactly once', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-view-first-'))
    try {
      const text = renderDoctorText(await diagnose(stub, { home }))
      // The frozen view is the first section; the legacy facts follow as supplement.
      expect(text.startsWith('诊断（schema v2')).toBe(true)
      expect(text).toContain('补充检查（view 未覆盖的运行时事实）：')
      // The legacy duplicate install-form line is gone; the view fact is its only text home.
      expect(text).not.toContain('Evolution doctor — install form:')
      // The view fact line is the only '安装方式：' home; the runtime row is '实际安装方式：'.
      expect(text.split('  - 安装方式：').length - 1).toBe(1)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('collects evolution bundles across ALL profiles', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-multi-'))
    try {
      await makeProfile(home, 'p1', ['@lmzhen/dsh-evolution-all'])
      await makeProfile(home, 'p2', ['@lmzhen/dsh-evolution-host'])
      const bundles = collectEvolutionBundles(home)
      expect(bundles).toContain('@lmzhen/dsh-evolution-all')
      expect(bundles).toContain('@lmzhen/dsh-evolution-host')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('v34 INST-01: a corrupt profile manifest is REPORTED, never read as "no bundles"', async () => {
    // The corruption INST-01 exists to prevent: a truncated manifest makes the
    // profile's bundle rows UNKNOWN. Swallowing the parse error reported
    // `bundles: (none)` and let the preset-install mutual-exclusion gate
    // proceed with a double-mounting install.
    const home = await mkdtemp(join(tmpdir(), 'doctor-corrupt-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      await writeFile(join(home, 'profiles', 'web', 'package.json'), '{"dsh":{"profile":{"bundles":["@lmzhen/dsh-evol', 'utf8')
      const seen: unknown[] = []
      const bundles = collectEvolutionBundles(home, (error) => { seen.push(error) })
      // The unreadable profile contributes no rows, but the failure is loud.
      expect(bundles).toEqual([])
      expect(seen).toHaveLength(1)
      const report = await diagnose(stub, { home })
      expect(report.conflicts.some(conflict => conflict.includes('本 profile 清单读不出来或无法解析'))).toBe(true)
      // OPT-22: the DEGRADED detail alone must NOT trigger the uninstall
      // advice — there is no bundle conflict here, and "keep exactly one of
      // …" sent operators to uninstall bundles they may not have. The advice
      // is reserved for real double-mount rows; the degraded detail stays in
      // the report for visibility.
      expect(report.actions.some(action => action.includes('Resolve the conflict first'))).toBe(false)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('S2.1 (v37 P1-3): the platform-owned profiles/node_modules is not a profile', async () => {
    // `app-boot` creates `$DSH_HOME/profiles/node_modules` on every launch and it
    // never holds a manifest. Before S2.1 the enumeration reported ENOENT as a torn
    // profile, so the preset-install exclusion gate refused on EVERY healthy install
    // and doctor printed a fake DEGRADED conflict naming a platform directory.
    const home = await mkdtemp(join(tmpdir(), 'doctor-node-modules-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      await mkdir(join(home, 'profiles', 'node_modules'), { recursive: true })
      await mkdir(join(home, 'profiles', '.hidden'), { recursive: true })
      const report = await diagnose(stub, { home })
      expect(report.installForm).toBe('full')
      expect(report.conflicts).toEqual([])
      // The preset-install gate rethrows this callback's error — it must not throw.
      expect(() => collectEvolutionBundles(home, (error) => { throw error })).not.toThrow()
      expect(collectEvolutionBundles(home)).toEqual(['@lmzhen/dsh-evolution-all'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
    // A genuinely unreadable manifest still fails closed (the INST-01 contract).
    const torn = await mkdtemp(join(tmpdir(), 'doctor-torn-'))
    try {
      const dir = join(torn, 'profiles', 'web')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'package.json'), '{ not json', 'utf8')
      expect(() => collectEvolutionBundles(torn, (error) => { throw error })).toThrow()
    } finally {
      await rm(torn, { recursive: true, force: true })
    }
  })

  it('S2.1 (v37 P2-19): a DEGRADED read never produces the install-all advice', async () => {
    // The fail-open INST-01 exists to prevent: a bundle row nobody could read
    // reads as "no bundles", so the ladder advised adding `all` to a deployment
    // that already carries it. Unreadable data must refuse to advise at all.
    const home = await mkdtemp(join(tmpdir(), 'doctor-degraded-manifest-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      await writeFile(join(home, 'profiles', 'web', 'package.json'), '{"dsh":{"profile":{"bundles":["@lmzhen/dsh-evol', 'utf8')
      const report = await diagnose(stub, { home })
      expect(report.conflicts.some(row => row.includes('DEGRADED'))).toBe(true)
      expect(report.actions.some(action => action.includes('@lmzhen/dsh-evolution-all'))).toBe(false)
      expect(report.actions.some(action => action.includes('Install the default full bundle'))).toBe(false)
      expect(report.actions.join('\n')).toContain('/evolution doctor')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
    // The other degraded scope: `profiles` is a FILE, so enumeration itself fails.
    const fileHome = await mkdtemp(join(tmpdir(), 'doctor-degraded-dir-'))
    try {
      await writeFile(join(fileHome, 'profiles'), 'not a directory', 'utf8')
      const report = await diagnose(stub, { home: fileHome })
      expect(report.conflicts.some(row => row.includes('DEGRADED'))).toBe(true)
      expect(report.actions.some(action => action.includes('@lmzhen/dsh-evolution-all'))).toBe(false)
      expect(report.actions.join('\n')).toContain('/evolution doctor')
    } finally {
      await rm(fileHome, { recursive: true, force: true })
    }
    // Control: nothing to read is NOT degraded — the healthy empty home keeps
    // its install advice, so the guard above cannot pass by suppressing it always.
    const empty = await mkdtemp(join(tmpdir(), 'doctor-undegraded-'))
    try {
      const report = await diagnose(stub, { home: empty })
      expect(report.conflicts).toEqual([])
      expect(report.actions.some(action => action.includes('@lmzhen/dsh-evolution-all'))).toBe(true)
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('S3.4/A99: the capability-absence section lists the host probes that do not resolve, and stays away when they all do', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-capability-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-host'])
      // The plain stub resolves NOTHING, so every host-side probe the family can use is absent here:
      // the section must name them (with the feature that goes quiet) instead of leaving a silent
      // downgrade, and the action ladder must carry the next step.
      const absent = await diagnose(stub, { home })
      expect(absent.capabilityAbsence.length).toBeGreaterThan(0)
      expect(absent.capabilityAbsence.every(entry => entry.side === 'host')).toBe(true)
      expect(renderDoctorText(absent)).toContain('capability absence (')
      expect(absent.actions.some(action => action.includes('Capabilities the family probes') || action.includes('platform capability/ies this deployment does not mount'))).toBe(true)
      // A deployment that mounts every host-side capability renders NO section — an all-present
      // runtime must not carry a line about a gap it does not have.
      const hostServices = PLATFORM_SERVICE_PROBES.filter(entry => entry.side === 'host').map(entry => entry.service)
      const present = await diagnose(serviceStub(...hostServices), { home })
      expect(present.capabilityAbsence).toEqual([])
      expect(renderDoctorText(present)).not.toContain('capability absence')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('S0-4 (v43 G-1 / J-1): reconciles the scoped rows with the probe witness and calls never-hit a finding', async () => {
    // Before S0-4 the two halves never met: the bundle turns the session scoping
    // on for evolution-review and skill-usage, and both then answered false for
    // every session with nothing in the log and nothing in this report.
    const gate = (seen: { name: string } | undefined): Context => {
      const ctx = new Context()
      // The host-only shape returns nothing; a session that carries the family's
      // model rows returns the definition.
      const tools = { get: (name: string) => seen !== undefined && name === seen.name ? seen : undefined }
      ctx.provide('tools', tools)
      ctx.provide('evolutionPlatform', { ports: { tools, agents: { get: () => undefined } } })
      return ctx
    }
    const home = await mkdtemp(join(tmpdir(), 'doctor-scoped-probe-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-host'])
      // No session event has reached the gate in this process: the rows are
      // mounted and the verdict claims nothing yet.
      const idle = await diagnose(stub, { home })
      expect(idle.scopedProbe).toEqual({ rows: ['evolution-review', 'skill-usage'], verdict: 'idle', hits: 0, misses: 0 })
      expect(renderDoctorText(idle)).toContain('scoped rows: evolution-review=on/skill-usage=on, probe=idle')

      // One scoped rejection with no match ever: the gate is wired, and its
      // answer is "no session is a family session" — the host-only deployment.
      expect(sessionAudited(gate(undefined), 's1', true)).toBe(false)
      const never = await diagnose(stub, { home })
      expect(never.scopedProbe.verdict).toBe('never-hit')
      expect(never.scopedProbe.misses).toBe(1)
      const text = renderDoctorText(never)
      expect(text).toContain('scoped rows: evolution-review=on/skill-usage=on, probe=never-hit')
      expect(text).toContain('HOST-ONLY installs reach this')
      // Both readings travel with the finding: the host-only form can never
      // match, the variant form matches as soon as the preset session runs.
      const advice = never.actions.join('\n')
      expect(advice).toContain('HOST-ONLY install')
      expect(advice).toContain('VARIANT install')

      // A session that DOES carry the tools clears the finding.
      expect(sessionAudited(gate({ name: 'memory' }), 's2', true)).toBe(true)
      const hit = await diagnose(stub, { home })
      expect(hit.scopedProbe.verdict).toBe('hit')
      expect(hit.actions.join('\n')).not.toContain('HOST-ONLY install')
      expect(renderDoctorText(hit)).toContain('probe=hit')
    } finally {
      await rm(home, { recursive: true, force: true })
    }

    // Control: a home with no bundle mounts no scoped row — there is no gate to
    // reconcile, and the never-hit finding must not appear for it.
    const none = await mkdtemp(join(tmpdir(), 'doctor-scoped-none-'))
    try {
      const report = await diagnose(stub, { home: none })
      expect(report.scopedProbe.rows).toEqual([])
      expect(report.actions.join('\n')).not.toContain('HOST-ONLY install')
      expect(renderDoctorText(report)).toContain('scoped rows: (none mounted)')
    } finally {
      await rm(none, { recursive: true, force: true })
    }

    // Control: a DEGRADED bundle read leaves the row set UNDECIDABLE — an
    // unreadable manifest is not evidence that no bundle is installed.
    const torn = await mkdtemp(join(tmpdir(), 'doctor-scoped-degraded-'))
    try {
      await makeProfile(torn, 'web', ['@lmzhen/dsh-evolution-host'])
      await writeFile(join(torn, 'profiles', 'web', 'package.json'), '{"dsh":{"profile":{"bundles":["@lmzhen/dsh-evol', 'utf8')
      const report = await diagnose(stub, { home: torn })
      expect(report.scopedProbe.rows).toBeNull()
      expect(renderDoctorText(report)).toContain('scoped rows: (undecidable)')
    } finally {
      await rm(torn, { recursive: true, force: true })
    }
  })
})

describe('S2-12③ (FLOW5-4): the memory budget\u2019s two configuration surfaces', () => {
  /** The runtime view doctor reads: memory-files\u2019 published budget + the policy. */
  const runtime = (budget: unknown, policy: unknown) => ({
    get: (name: string) => {
      if (name === 'evolutionMemoryBudget') return budget
      if (name === 'evolutionPolicy') return policy
      return undefined
    },
  })

  it('flags a store/policy disagreement as a doctor finding', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-budget-'))
    try {
      const report = await diagnose(runtime(
        { memoryChars: 5000, userChars: 1375, memorySource: 'config', userSource: 'policy' },
        { get: () => ({ memoryChars: 2200, userChars: 1375 }) },
      ), { home })
      // The review plans against memoryChars=2200 while the store enforces 5000:
      // an explicit contradiction (or a row mounted before the policy existed).
      expect(report.budgetIssues).toHaveLength(1)
      expect(report.budgetIssues[0]).toContain('memoryChars=5000')
      expect(report.budgetIssues[0]).toContain('memoryChars=2200')
      expect(report.actions.some(action => action.includes('Align the memory budget'))).toBe(true)
      const text = renderDoctorText(report)
      expect(text).toContain('memory budget:')
      expect(text).toContain('source: config')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('says nothing when the surfaces agree, or when one of them is absent', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-budget-ok-'))
    try {
      const agree = await diagnose(runtime(
        { memoryChars: 2200, userChars: 1375, memorySource: 'policy', userSource: 'policy' },
        { get: () => ({ memoryChars: 2200, userChars: 1375 }) },
      ), { home })
      expect(agree.budgetIssues).toEqual([])
      expect(renderDoctorText(agree)).not.toContain('memory budget:')
      // No memory-files row mounted (the plain stub has no services at all):
      // there is nothing to compare, so this is not a finding.
      expect((await diagnose(stub, { home })).budgetIssues).toEqual([])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('S4.3: reports the three parameter-surface divergences', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-params-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      // G5: both layers come from the platform's config editor, and the live rows from its
      // plugin manager — the family no longer derives either one from the settings seat.
      const view = {
        get: (name: string): unknown => name === 'configEditor'
          ? { configuration: (): unknown[] => [{ entry: { options: { id: 'evolution-review' } }, inherited: {}, override: { reviewSkillInterval: 30, skillInterval: 5 } }] }
          : name === 'pluginManager'
            ? { listPlugins: (): unknown[] => [{ entryId: 'include:evolution-review', enabled: true }] }
            : undefined,
      }
      const report = await diagnose(view, { home })
      expect(report.paramIssues.some(line => line.startsWith('user override: evolution-review sets 2 parameter(s)'))).toBe(true)
      expect(report.paramIssues.some(line => line.includes('deprecated name: evolution-review still writes "skillInterval" — write "reviewSkillInterval"'))).toBe(true)
      expect(report.paramIssues.some(line => line.includes('declared user-writable but unreachable here:'))).toBe(true)
      expect(report.actions.some(action => action.includes('/evolution params shows every row'))).toBe(true)
      const text = renderDoctorText(report)
      expect(text).toContain('parameters:')
      expect(text).toContain('! user override: evolution-review')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('S4.3/G5: a missing platform surface is a named finding, never silence', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-params-none-'))
    try {
      await makeProfile(home, 'web', ['@lmzhen/dsh-evolution-all'])
      // No configuration surface at all: the section says so instead of rendering as silence.
      const absent = await diagnose(stub, { home })
      expect(absent.paramIssues).toHaveLength(1)
      expect(absent.paramIssues[0]).toContain('configEditor.configuration')
      expect(absent.paramIssues[0]).toContain('没有被检查')
      expect(renderDoctorText(absent)).toContain('parameters:')
      // The row surface is a second, separate fact: the reachability half cannot run without it.
      const noRows = await diagnose({ get: (name: string) => name === 'configEditor' ? { configuration: (): unknown[] => [] } : undefined }, { home })
      expect(noRows.paramIssues).toHaveLength(1)
      expect(noRows.paramIssues[0]).toContain('listPlugins')
      expect(noRows.paramIssues[0]).toContain('没有被检查')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it('G3: names the profiles under this home that are NOT this plane, and explains the difference', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-foreign-'))
    try {
      for (const [name, bundles] of [['desktop', []], ['web', ['@lmzhen/dsh-evolution-all']]] as const) {
        await mkdir(join(home, 'profiles', name), { recursive: true })
        await writeFile(join(home, 'profiles', name, 'package.json'), JSON.stringify({ name: `@deepseek-ai/dsh-${name}`, version: '0.0.0', dsh: { profile: { bundles } } }), 'utf8')
      }
      const mounted = { profile: 'desktop', dir: join(home, 'profiles', 'desktop'), bundles: [] as string[] }
      const report = await diagnose(stub, { home, mounted })
      expect(report.foreignProfiles).toEqual(['web'])
      // The aggregation keeps counting the foreign bundle — that is exactly why the line exists.
      expect(report.bundles).toContain('@lmzhen/dsh-evolution-all')
      expect(renderDoctorText(report)).toContain('profiles-foreign: web')
      // With no mounted identity every profile is foreign by definition; the diagnostic answer
      // stays the same (this is the question doctor has always answered).
      const anonymous = await diagnose(stub, { home })
      expect(anonymous.foreignProfiles).toEqual(['desktop', 'web'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
})


describe('G6/W8 tail: diagnose carries the frozen DiagnosticsView', () => {
  it('every doctor call carries the same 7+8 view as the route/client', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-view-'))
    try {
      const report = await diagnose(stub, { home })
      expect(report.view.schemaVersion).toBe(2)
      expect(report.view.facts.map(fact => fact.key)).toEqual([...DIAGNOSTICS_FACT_KEYS].sort())
      expect(report.view.runtime.map(row => row.key)).toEqual([...DIAGNOSTICS_RUNTIME_KEYS].sort())
      // A stub context mounts nothing: the view names that instead of inventing health.
      const host = report.view.runtime.find(row => row.key === 'host-surface')
      expect(host?.status).toBe('warn')
      expect(host?.detail).toContain('E-325')
    } finally { await rm(home, { recursive: true, force: true }) }
  })

  it('renders the view as the doctor diagnostics section (one text face for the 7+8 rows)', async () => {
    const home = await mkdtemp(join(tmpdir(), 'doctor-view-text-'))
    try {
      const report = await diagnose(stub, { home })
      const text = renderDiagnosticsText(report.view)
      expect(text).toContain('诊断（schema v2')
      expect(text).toContain('事实：')
      expect(text).toContain('运行时：')
      expect(text).toContain(report.view.facts[0]?.label ?? '')
      expect(text).toContain(report.view.runtime[0]?.label ?? '')
    } finally { await rm(home, { recursive: true, force: true }) }
  })
})
