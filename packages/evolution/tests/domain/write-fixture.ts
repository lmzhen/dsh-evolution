/**
 * Shared fixture for the G1b write-policy / skill-service tests: a real HomeKernel
 * over a temp DSH_HOME with the in-memory lock port, the WritePolicy handlers and
 * HistoryService registered, a live config port (mutable per test), a scripted
 * confirmation port and an in-memory diagnostics sink.
 *
 * No lab paths, no real home, no network: everything is created under the OS
 * temp dir and removed afterwards. `test` is a throwaway non-reserved kind used
 * only to seed raw states (bundled/hub markers, case-variant skill dirs, BOM files).
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import type { HomeKernel } from '../../src/kernel/home.ts'
import { resolveHomePaths, type HomePaths } from '../../src/shared/paths.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { EvolutionError } from '../../src/shared/errors.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { createConfigPort, InMemoryDiagnostics, type DomainHost } from '../../src/domain/policy/ports.ts'
import type { ConfirmPort } from '../../src/domain/policy/confirm.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { SkillService } from '../../src/domain/skills/skill-service.ts'
import { ArchiveService } from '../../src/domain/skills/archive-service.ts'
import { ExtractService } from '../../src/domain/skills/extract-service.ts'
import { SkillWriteService } from '../../src/domain/skills/skill-write-service.ts'

const ROOT = join(tmpdir(), 'evolution-g1b-write-tests')

export type ConfirmOutcome = 'confirmed' | 'declined' | 'timeout' | 'unavailable'

export interface ConfirmCall {
  action: string
  skillId: string
  reason?: string | undefined
  mode: string
  timeoutSeconds?: number | undefined
}

export interface Fixture {
  dir: string
  home: HomeKernel
  paths: HomePaths
  config: Record<string, unknown>
  diagnostics: InMemoryDiagnostics
  host: DomainHost
  skill: SkillService
  archive: ArchiveService
  extract: ExtractService
  writer: SkillWriteService
  history: HistoryService
  confirmCalls: ConfirmCall[]
  setConfirmOutcome(outcome: ConfirmOutcome): void
  /** Pin the clock (the next `now()` call returns value+1); used for deterministic archive timestamps. */
  setNow(value: number): void
  close(): Promise<void>
  _vault?: Awaited<ReturnType<typeof openVault>>
}

export interface FixtureOptions {
  config?: Record<string, unknown>
  confirmOutcome?: ConfirmOutcome
}

export async function makeFixture(opts: FixtureOptions = {}): Promise<Fixture> {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'home-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const paths = resolveHomePaths({ dshHome })
  let clock = 1_700_000_000_000
  const now = (): number => ++clock
  const config: Record<string, unknown> = { ...(opts.config ?? {}) }
  const configPort = createConfigPort(config)
  const vault = await openVault({ root: paths.homeDir, heldRoot: join(dir, 'held'), memoryRoot: paths.memoryRoot, skillsRoot: paths.skillsRoot, io: createNodeVaultIo(), reconcileOnCommit: false })
  const home = new VaultMemoryHome(vault, { config: configPort, now, paths }) as unknown as HomeKernel
  home.registerPlanHandler({ kind: 'test', validate() {} })
  const diagnostics = new InMemoryDiagnostics({ now })
  const confirmCalls: ConfirmCall[] = []
  let outcome: ConfirmOutcome = opts.confirmOutcome ?? 'confirmed'
  const confirm: ConfirmPort = {
    async ask(req) {
      confirmCalls.push({
        action: req.action,
        skillId: req.skillId,
        ...(req.reason === undefined ? {} : { reason: req.reason }),
        mode: req.mode,
        ...(req.timeoutSeconds === undefined ? {} : { timeoutSeconds: req.timeoutSeconds }),
      })
      return outcome
    },
  }
  const host: DomainHost = { home, paths, config: configPort, confirm, now, diagnostics }
  const history = new HistoryService(home)
  const skill = new SkillService(host)
  const archive = new ArchiveService(host)
  const extract = new ExtractService(host, skill)
  const writer = new SkillWriteService(host)
  return {
    dir,
    home,
    paths,
    config,
    diagnostics,
    host,
    skill,
    archive,
    extract,
    writer,
    history,
    _vault: vault,
    confirmCalls,
    setConfirmOutcome(next: ConfirmOutcome) {
      outcome = next
    },
    setNow(value: number) {
      clock = value
    },
    async close() {
      await home.close()
      try {
        rmSync(dir, { recursive: true, force: true })
      } catch {
        // best effort
      }
    },
  }
}

/** A valid SKILL.md whose body is `body` (trailing newline added). */
export function skillMd(name: string, body: string): string {
  return `---\nname: ${name}\ndescription: "skill ${name}"\n---\n\n# ${name}\n\n${body}\n`
}

/** Record a `skill`-tool read of the current SKILL.md for `actor` (evidence source `tool.skill`). */
export function recordRead(f: Fixture, actor: { type: 'session' | 'agent'; id: string }, skillId: string): string {
  const text = f.skill.read(skillId)
  assert.notEqual(text, null, `recordRead: skill ${skillId} must exist`)
  const hash = sha256Hex(text as string)
  f.home.evidence.record(actor, `skill:${skillId}`, hash, [`skills/${skillId}/SKILL.md`], 'tool.skill')
  return hash
}

/** Record a file-tool read of one support file for `actor`. */
export function recordSupportRead(f: Fixture, actor: { type: 'session' | 'agent'; id: string }, skillId: string, rel: string): string {
  const text = f.skill.readSupport(skillId, rel)
  assert.notEqual(text, null, `recordSupportRead: support ${skillId}/${rel} must exist`)
  const hash = sha256Hex(text as string)
  f.home.evidence.record(actor, `support:${skillId}:${rel}`, hash, [`skills/${skillId}/${rel}`], 'tool.file')
  return hash
}

/** Write raw DB state through the throwaway `test` kind (simulates an out-of-band editor / external import). */
export async function rawWrite(f: Fixture, path: string, text: string): Promise<void> {
  if (f._vault !== undefined) {
    const marker = /^markers\/([^/]+)\/(\.[^/]+)$/.exec(path)
    if (marker !== null) {
      const key = { '.pinned': 'pinned', '.hermes-managed': 'managed', '.bundled': 'bundled', '.hub-installed': 'hubInstalled' }[marker[2]!]
      const doc = `skills/${marker[1]}/SKILL.md`
      const cur = f._vault.snapshot().manifest.entries.find((e) => e.path === doc)
      if (key === undefined) return
      if (cur === undefined) {
        await f._vault.commit({ base: f._vault.headSeq(), intent: 'test.seed', summary: 'seed orphan marker', changes: [] }, { actor: { kind: 'system' }, origin: 'system', events: [{ kind: 'meta.recorded', payload: { key: `legacy.marker/${marker[1]}/${marker[2]}`, value: '1' } }] })
        return
      }
      await f._vault.commit({ base: f._vault.headSeq(), intent: 'test.seed', summary: 'seed marker', changes: [{ op: 'setAttrs', path: doc, attrs: { ...(cur.attrs ?? {}), [key]: true } }] }, { actor: { kind: 'system' }, origin: 'system' })
      return
    }
    const blob = f._vault.putText(text, 'other')
    await f._vault.commit({ base: f._vault.headSeq(), intent: 'test.seed', summary: 'seed', changes: [{ op: 'put', path, blob }] }, { actor: { kind: 'system' }, origin: 'system' })
    return
  }
  const parts = path.split('/')
  const pathKind = parts[0] === 'markers' ? 'marker' : parts[0] === 'memory' ? 'memory' : parts.length === 3 && parts[2] === 'SKILL.md' ? 'skill' : 'support'
  const hash = sha256Hex(text)
  const expectedBefore = f.home.read((r) => {
    const row = r.getPath(path)
    return row !== null && !row.deleted ? row.contentHash : null
  })
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed',
    rationale: 'seed',
    baseRevision: f.home.revision(),
    inputs: [],
    ops: [{ op: 'write', path, pathKind, content: { kind: pathKind === 'marker' ? 'marker' : pathKind === 'memory' ? 'memory' : 'other', hash, text }, expectedBefore }],
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await f.home.apply(plan)
}

export async function rawWriteBytes(f: Fixture, path: string, bytes: Uint8Array): Promise<void> {
  const vault = f._vault!
  const blob = vault.putBlob(bytes, 'other')
  await vault.commit({ base: vault.headSeq(), intent: 'test.seed', summary: 'seed bytes', changes: [{ op: 'put', path, blob }] }, { actor: { kind: 'system' }, origin: 'system' })
}

/** Seed a new raw path (markers, case-variant dirs, BOM files) through the throwaway `test` kind. */
export async function seedWrite(f: Fixture, path: string, text: string): Promise<void> {
  await rawWrite(f, path, text)
}

/** Assert a promise rejects with a typed EvolutionError code; returns the error for param checks. */
export async function rejectsWith(action: Promise<unknown> | (() => Promise<unknown>), code: string): Promise<EvolutionError> {
  try {
    await (typeof action === 'function' ? action() : action)
  } catch (e) {
    if (e instanceof EvolutionError) {
      assert.equal(e.code, code, `expected ${code}, got ${e.code} (${JSON.stringify(e.params)})`)
      return e
    }
    throw e
  }
  throw new Error(`expected rejection ${code}, but the call succeeded`)
}

/** Assert a synchronous throw carries a typed EvolutionError code. */
export function throwsWith(fn: () => unknown, code: string): EvolutionError {
  try {
    fn()
  } catch (e) {
    if (e instanceof EvolutionError) {
      assert.equal(e.code, code, `expected ${code}, got ${e.code} (${JSON.stringify(e.params)})`)
      return e
    }
    throw e
  }
  throw new Error(`expected throw ${code}, but the call succeeded`)
}

export const MODEL = { type: 'session' as const, id: 'session-1' }
export const MODEL_B = { type: 'session' as const, id: 'session-2' }
export const AGENT = { type: 'agent' as const, id: 'review:r1' }
export const USER = { type: 'user' as const, id: 'user-1' }
export const SYSTEM = { type: 'system' as const, id: 'system-1' }

/** Read one archived text file from a fixture home (test-only reader). */
export function archivedText(f: Fixture, archiveDir: string, rel: string): string | null {
  return f.home.read((reader) => {
    const row = reader.getPath(`archive/${archiveDir}/${rel}`)
    if (row === null || row.deleted || row.contentHash === null) return null
    return reader.getContent(row.contentHash)?.text ?? null
  })
}
