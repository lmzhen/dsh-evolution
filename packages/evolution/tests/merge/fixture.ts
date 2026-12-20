/**
 * Shared fixture for the merge domain tests: the real G1b write fixture (temp home, in-memory
 * lock, WritePolicy + HistoryService handlers) plus a real MergeService (registers the `merge`
 * plan handler) and helpers to seed managed skills, authoring results and decisions.
 *
 * The golden corpus is a frozen test-only copy under `tests/merge/fixtures/oracle` (17 §5.4);
 * tests never read the lab path and no absolute path is embedded.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENT, makeFixture, skillMd, type Fixture } from '../domain/write-fixture.ts'
export { AGENT, MODEL, MODEL_B, SYSTEM, USER, makeFixture, rawWrite, recordRead, recordSupportRead, rejectsWith, seedWrite, skillMd, throwsWith } from '../domain/write-fixture.ts'
import type { MergeDecision } from '../../src/domain/merge/decision.ts'
import type { MergeSkillInput } from '../../src/domain/merge/features.ts'
import type { MergeGolden } from '../bench/golden.ts'
import type { MergeAuthorPort } from '../../src/domain/merge/service.ts'
import { MergeService } from '../../src/domain/merge/service.ts'
import type { MergeAuthoringResult } from '../../src/domain/merge/plan-types.ts'

export const ORACLE = fileURLToPath(new URL('./fixtures/oracle/', import.meta.url))
const SKILLS_DIR = join(ORACLE, 'fixtures', 'merge', 'skills')

/** Frozen oracle file hashes (documented in tests/merge/fixtures/README.md). */
export const ORACLE_HASHES = {
  golden: '31a79aa5fec6f3f9a31123e74db9a862d3c27d38f7f12309ce0aed7ea3a69ea4',
  expected: '729f296aecc0410a5921ed7f5415fdba4feca5253940e37cadf32ae14e952e5e',
} as const

export interface OracleCorpus {
  skills: MergeSkillInput[]
  golden: MergeGolden
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw frozen expected JSON
  expected: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw corpus meta
  meta: Record<string, any>
}

function walkFiles(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) out.push(...walkFiles(join(dir, entry.name), rel))
    else out.push(rel)
  }
  return out
}

/**
 * Load the frozen merge oracle subset: 19 skills, golden labels (171 pairs) and expected merge
 * cases. Corpus metadata (`corpus-meta.json`) maps to `MergeSkillSignals` (managed / pinned /
 * archived / usage); the golden labels are never derived from it.
 */
export function loadOracleCorpus(): OracleCorpus {
  const readJson = (rel: string): unknown => JSON.parse(readFileSync(join(ORACLE, rel), 'utf8')) as unknown
  const golden = readJson('fixtures/merge/golden.json') as MergeGolden
  const expected = readJson('expected/merge.json')
  const meta = readJson('fixtures/merge/corpus-meta.json') as Record<string, Record<string, unknown>>
  const skills: MergeSkillInput[] = []
  for (const name of readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    const dir = join(SKILLS_DIR, name)
    const content = readFileSync(join(dir, 'SKILL.md'), 'utf8')
    const supportFiles = walkFiles(dir).filter((rel) => rel !== 'SKILL.md')
    const entry = meta[name] ?? {}
    const protectedRaw = entry.protected
    const protectedBy = protectedRaw === 'bundled' || protectedRaw === 'hub-installed' || protectedRaw === 'pinned' ? protectedRaw : null
    const usage = (entry.usage ?? {}) as { use_count?: number; view_count?: number; patch_count?: number }
    skills.push({
      name,
      content,
      supportFiles,
      signals: {
        managed: entry.managed !== false,
        protectedBy,
        protectionUnknown: false,
        archived: entry.archived === true,
        usage: { useCount: usage.use_count ?? 0, viewCount: usage.view_count ?? 0, patchCount: usage.patch_count ?? 0 },
      },
    })
  }
  return { skills, golden, expected, meta }
}

export interface MergeFixture extends Fixture {
  merge: MergeService
}

/** Real write fixture + real MergeService (merge plan handler registered on the same home). */
export async function makeMergeFixture(opts: { config?: Record<string, unknown>; author?: MergeAuthorPort } = {}): Promise<MergeFixture> {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': false, ...(opts.config ?? {}) } })
  const merge = new MergeService(f.host, { ...(opts.author === undefined ? {} : { author: opts.author }), verifyOperatorSession: () => true })
  return { ...f, merge }
}

export interface SeedSupport {
  [rel: string]: string
}

/** Create a managed skill as a subagent-authored skill (`.hermes-managed` marker) plus support files. */
export async function seedManagedSkill(f: MergeFixture, name: string, body: string, support: SeedSupport = {}): Promise<void> {
  await f.writer.execute({ actor: AGENT, origin: 'subagent', args: { action: 'create', name, content: skillMd(name, body) } })
  for (const [filePath, fileContent] of Object.entries(support)) {
    await f.writer.execute({ actor: AGENT, origin: 'subagent', args: { action: 'write_file', name, file_path: filePath, file_content: fileContent } })
  }
}

/** Full SKILL.md bytes for a merged target with a given body (description defaults to `skill <name>`). */
export function mergedSkillMd(name: string, body: string, description = `skill ${name}`): string {
  return `---\nname: ${name}\ndescription: "${description}"\n---\n\n# ${name}\n\n${body.trimEnd()}\n`
}

export function decisionOf(input: {
  mode: 'merge-into-existing' | 'create-umbrella'
  target: string
  pair: { a: string; b: string }
  rationale?: string
  confidence?: number
}): MergeDecision {
  return {
    shouldMerge: true,
    mode: input.mode,
    target: input.target,
    sources: [input.pair.a, input.pair.b],
    rationale: input.rationale ?? 'merge pair',
    ...(input.confidence === undefined ? {} : { confidence: input.confidence }),
  }
}

export function authoringOf(skillMdText: string, supportFiles: Array<{ path: string; content: string }> = []): MergeAuthoringResult {
  return { skillMd: skillMdText, supportFiles }
}

export const MODEL_READ = { type: 'agent' as const, id: 'merge-author:run-1' }
