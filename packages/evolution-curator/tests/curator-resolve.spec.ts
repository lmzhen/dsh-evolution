// @tier pre-tag
/**
 * SYS-G11-SETTINGS (curator side): ONE resolver replaces the five-layer config
 * path, and the cross-field `archive >= stale` rule is corrected in exactly one
 * place (the write-time hook still refuses an impossible candidate).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { loadUsage, nodeEvolutionIo, saveUsage, type UsageRecord } from '@deepseek-ai/dsh-evolution-core'
import { mutableVol, vol } from '@deepseek-ai/dsh-evolution-test-support/volatile-config'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import EvolutionCurator from '../src/index.ts'
import { resolveCuratorSettings } from '../src/settings.ts'

const REAL_DSH_HOME = process.env.DSH_HOME
afterEach(() => {
  if (REAL_DSH_HOME === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = REAL_DSH_HOME
})

const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../src/settings.ts', import.meta.url), 'utf8')

/** One usage record shaped like the sidecar the lifecycle engine reads. */
function usageRecord(idleDays: number): UsageRecord {
  const at = new Date(Date.now() - idleDays * 86_400_000).toISOString()
  return {
    created_by: 'agent', created_at: new Date(Date.now() - 300 * 86_400_000).toISOString(),
    use_count: 1, view_count: 2, patch_count: 0,
    last_used_at: at, last_viewed_at: at, last_patched_at: at,
    state: 'active', pinned: false, archived_at: null,
  }
}

describe('SYS-G11-SETTINGS: the one curator resolver', () => {
  it('resolves user > policy > row and clamps a malformed policy value to the row value', () => {
    const row = {
      curatorIntervalHours: mutableVol(12).ref,
      staleAfterDays: mutableVol(20).ref,
      archiveAfterDays: mutableVol(40).ref,
    }
    const policy = { curatorIntervalHours: 6, staleAfterDays: 10, archiveAfterDays: 30 }
    const base = resolveCuratorSettings(row, policy, new Set<string>(), () => {})
    expect(base).toMatchObject({ curatorIntervalHours: 6, staleAfterDays: 10, archiveAfterDays: 30 })
    const userWins = resolveCuratorSettings(row, policy, new Set(['staleAfterDays']), () => {})
    expect(userWins.staleAfterDays).toBe(20)
    expect(userWins.archiveAfterDays).toBe(30)
    // NaN never reaches a comparison: it falls back to the row's clamped value.
    // (A policy-layer malformed value falls back silently — the clamp-once warning
    // is for row carriers.)
    const malformed = resolveCuratorSettings(row, { staleAfterDays: Number.NaN }, new Set<string>(), () => {})
    expect(malformed.staleAfterDays).toBe(20)
  })

  it('corrects archive < stale ONCE and warns once per instance', () => {
    const warn = vi.fn()
    const warned = new Set<string>()
    const resolve = (): ReturnType<typeof resolveCuratorSettings> =>
      resolveCuratorSettings({ staleAfterDays: vol(30), archiveAfterDays: vol(1) }, {}, new Set<string>(), warn, warned)
    expect(resolve().archiveAfterDays).toBe(30)
    expect(resolve().archiveAfterDays).toBe(30)
    expect(warn.mock.calls.filter(call => String(call[0]).includes('archiveAfterDays (1) < staleAfterDays (30)'))).toHaveLength(1)
  })

  it('the plugin still warns at boot and never archives on an impossible pair', async () => {
    await tempHome('dsh-curator-resolve-')
    const ctx = activationReadyContext()
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // An impossible pair arriving through the POLICY carrier (never seen by the
    // write-time hook): the resolver lifts archive to 30 at USE time.
    ;(ctx.provide as unknown as (name: string, value: unknown) => void).call(ctx, 'evolutionPolicy', {
      get: () => ({ staleAfterDays: 30, archiveAfterDays: 1 }),
    })
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    const curator = new EvolutionCurator(ctx, { enabled: true, autoStart: false })
    const skills = curator.skills
    await skills.create('aging-skill', '---\nname: aging-skill\ndescription: Aging body.\n---\n\nAging body.\n', 'foreground')
    await saveUsage(skills.root, new Map([['aging-skill', usageRecord(5)]]), nodeEvolutionIo())
    const first = await curator.run({ ignoreGates: true })
    const second = await curator.run({ ignoreGates: true })
    expect([...first.stale, ...first.archived], 'the lifted archive window leaves the 5-day skill alone').not.toContain('aging-skill')
    expect([...second.stale, ...second.archived]).not.toContain('aging-skill')
    // One correction home: the policy pair warns ONCE across construction and two
    // runs (the old lifecycle() warned on every call).
    expect(warnSpy.mock.calls.filter(call => String(call[0]).includes('using staleAfterDays as the archive threshold'))).toHaveLength(1)
    expect(['active', 'stale']).toContain((await loadUsage(skills.root, nodeEvolutionIo())).get('aging-skill')?.state)
    warnSpy.mockRestore()
    curator.stop()
  }, 30_000)

  it('the old accessor layers and the second correction site are gone (source shape)', () => {
    for (const gone of ['private settings(', 'private lifecycle(', 'private rowSettings(', 'rowSoftBodyTokens(', 'private rowNumber(', 'plainNumber(', 'private rowBoolean(', 'private rowValue(']) {
      expect(source, gone + ' is deleted').not.toContain(gone)
    }
    expect((source.match(/this\.resolveSettings\(\)/g) ?? []).length).toBeGreaterThan(0)
    expect((settingsSource.match(/export function resolveCuratorSettings\(/g) ?? [])).toHaveLength(1)
    // The cross-field correction exists in the resolver only (the write-time hook
    // in the same file refuses instead of correcting).
    expect((settingsSource.match(/archiveAfterDays < staleAfterDays/g) ?? [])).toHaveLength(1)
    // The write-time hook REFUSES with the same comparison (not a correction).
    expect(settingsSource).toContain('value.archiveAfterDays < value.staleAfterDays')
    expect(source).not.toContain('archiveAfterDays < staleAfterDays')
  })
})
