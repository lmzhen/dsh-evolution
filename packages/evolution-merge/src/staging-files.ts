/**
 * Staged file operations used by the authoring tool.
 *
 * The child never receives a general filesystem write. Every path is resolved under
 * <run>/sources/<source>/ or <run>/merged/<target>/ and must stay there; the staging
 * manifest supplies the target name. Reads are three-state, writes are atomic at the
 * file level, and copy only goes sources -> merged.
 */
import {
  isPresent,
  probeUnknown,
  type EvolutionIoLike,
  type Probe,
} from '@deepseek-ai/dsh-evolution-core'
import { isSafePathComponent, isSafeRelativePath, resolveUnder, type PathDecision } from '@deepseek-ai/dsh-evolution-core/path-guard'
import { readStaging, stagingRoot } from './staging.ts'

export type StageArea = 'sources' | 'merged'

export type StageWriteResult =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly message: string }

function areaRoot(home: string, runId: string, target: string, area: StageArea, source?: string): PathDecision {
  const root = stagingRoot(home, runId)
  if (!isSafePathComponent(target)) return { ok: false, message: 'unsafe staging target: ' + target }
  if (area === 'merged') return resolveUnder(root, 'merged/' + target)
  if (source === undefined || !isSafePathComponent(source)) return { ok: false, message: 'missing or unsafe source name for sources area' }
  return resolveUnder(root, 'sources/' + source)
}

function sourceInManifest(manifestSources: readonly string[], source: string | undefined): boolean {
  return source !== undefined && manifestSources.includes(source)
}

export async function writeStagedFile(
  io: EvolutionIoLike,
  home: string,
  runId: string,
  path: string,
  content: string,
  source?: string,
): Promise<StageWriteResult> {
  if (!isSafeRelativePath(path)) return { ok: false, message: 'unsafe staged path: ' + path }
  const staging = await readStaging(io, home, runId)
  if (!isPresent(staging)) return { ok: false, message: 'staging is not present for run ' + runId }
  const root = areaRoot(home, runId, staging.value.manifest.target, 'merged', source)
  if (!root.ok) return { ok: false, message: root.message }
  const target = resolveUnder(root.path, path)
  if (!target.ok) return { ok: false, message: target.message }
  try {
    await io.writeText(target.path, content)
    return { ok: true, path }
  } catch (error) {
    return { ok: false, message: 'staged write failed: ' + (error instanceof Error ? error.message : String(error)) }
  }
}

export async function readStagedFile(
  io: EvolutionIoLike,
  home: string,
  runId: string,
  path: string,
  area: StageArea,
  source?: string,
): Promise<Probe<string>> {
  if (!isSafeRelativePath(path)) return probeUnknown('unsafe staged path: ' + path)
  const staging = await readStaging(io, home, runId)
  if (!isPresent(staging)) return staging.kind === 'absent' ? { kind: 'absent' } : probeUnknown(staging.reason)
  if (area === 'sources' && !sourceInManifest(staging.value.manifest.sources, source)) {
    return probeUnknown('source is not in the staging manifest: ' + String(source))
  }
  const root = areaRoot(home, runId, staging.value.manifest.target, area, source)
  if (!root.ok) return probeUnknown(root.message)
  const target = resolveUnder(root.path, path)
  if (!target.ok) return probeUnknown(target.message)
  try {
    const value = await io.readText(target.path)
    return value === null ? { kind: 'absent' } : { kind: 'present', value }
  } catch (error) {
    return probeUnknown('staged read failed: ' + (error instanceof Error ? error.message : String(error)))
  }
}

export async function listStagedFiles(
  io: EvolutionIoLike,
  home: string,
  runId: string,
  area: StageArea,
  path = '',
  source?: string,
): Promise<Probe<readonly string[]>> {
  if (path !== '' && !isSafeRelativePath(path)) return probeUnknown('unsafe staged path: ' + path)
  const staging = await readStaging(io, home, runId)
  if (!isPresent(staging)) return staging.kind === 'absent' ? { kind: 'absent' } : probeUnknown(staging.reason)
  if (area === 'sources' && !sourceInManifest(staging.value.manifest.sources, source)) {
    return probeUnknown('source is not in the staging manifest: ' + String(source))
  }
  const root = areaRoot(home, runId, staging.value.manifest.target, area, source)
  if (!root.ok) return probeUnknown(root.message)
  const target = path === '' ? root : resolveUnder(root.path, path)
  if (!target.ok) return probeUnknown(target.message)
  try {
    const entries = await io.list(target.path)
    return { kind: 'present', value: [...entries].sort() }
  } catch (error) {
    return probeUnknown('staged list failed: ' + (error instanceof Error ? error.message : String(error)))
  }
}

/** Copy one source file into the merged target; the only cross-area operation allowed. */
export async function copyStagedFile(
  io: EvolutionIoLike,
  home: string,
  runId: string,
  source: string,
  from: string,
  to: string,
): Promise<StageWriteResult> {
  if (!isSafeRelativePath(from) || !isSafeRelativePath(to)) return { ok: false, message: 'unsafe staged copy path' }
  const sourceFile = await readStagedFile(io, home, runId, from, 'sources', source)
  if (!isPresent(sourceFile)) return { ok: false, message: 'source file is not readable: ' + from }
  return await writeStagedFile(io, home, runId, to, sourceFile.value)
}
