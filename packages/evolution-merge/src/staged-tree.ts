/**
 * Read the merged tree a child wrote into a staging run.
 *
 * The tree is the commit source: SKILL.md is the body, every other file is a support file.
 * A missing SKILL.md is unknown, never an empty merge; the caller then refuses commit.
 */
import {
  probeList,
  probeUnknown,
  type EvolutionIoLike,
  type Probe,
} from '@deepseek-ai/dsh-evolution-core'
import { isSafeRelativePath, resolveUnder } from '@deepseek-ai/dsh-evolution-core/path-guard'
import type { StagedTree } from './rules.ts'
import { readStaging, stagingRoot } from './staging.ts'

async function walkFiles(io: EvolutionIoLike, root: string, rel = ''): Promise<string[]> {
  const decision = rel === '' ? { ok: true as const, path: root } : resolveUnder(root, rel)
  if (!decision.ok) throw new Error(decision.message)
  const path = decision.path
  try {
    const text = await io.readText(path)
    if (text !== null) return [rel]
  } catch { /* a directory read throws; fall through to list */ }
  const listed = await probeList(io, path)
  if (listed.kind === 'unknown') throw new Error('cannot list ' + path + ': ' + listed.reason)
  if (listed.kind === 'absent') return []
  const out: string[] = []
  for (const entry of listed.value) {
    if (entry === '' || entry === '.' || entry === '..') continue
    const child = rel === '' ? entry : rel + '/' + entry
    if (!isSafeRelativePath(child)) continue
    out.push(...await walkFiles(io, root, child))
  }
  return out
}

export async function readStagedTree(io: EvolutionIoLike, home: string, runId: string): Promise<Probe<StagedTree>> {
  const staging = await readStaging(io, home, runId)
  if (staging.kind === 'absent') return { kind: 'absent' }
  if (staging.kind === 'unknown') return probeUnknown(staging.reason)
  const target = staging.value.manifest.target
  const root = resolveUnder(stagingRoot(home, runId), 'merged/' + target)
  if (!root.ok) return probeUnknown(root.message)
  let paths: string[]
  try {
    paths = await walkFiles(io, root.path)
  } catch (error) {
    return probeUnknown('cannot list merged tree: ' + (error instanceof Error ? error.message : String(error)))
  }
  if (!paths.includes('SKILL.md')) return probeUnknown('merged tree has no SKILL.md')
  const files: { path: string; content: string }[] = []
  for (const path of paths.sort()) {
    if (path === 'SKILL.md') continue
    try {
      const file = resolveUnder(root.path, path)
      if (!file.ok) return probeUnknown(file.message)
      const content = await io.readText(file.path)
      if (content === null) return probeUnknown('merged file disappeared: ' + path)
      files.push({ path, content })
    } catch (error) {
      return probeUnknown('cannot read merged file ' + path + ': ' + (error instanceof Error ? error.message : String(error)))
    }
  }
  const bodyPath = resolveUnder(root.path, 'SKILL.md')
  if (!bodyPath.ok) return probeUnknown(bodyPath.message)
  const body = await io.readText(bodyPath.path)
  if (body === null) return probeUnknown('merged SKILL.md disappeared')
  return { kind: 'present', value: { target, body, files } }
}
