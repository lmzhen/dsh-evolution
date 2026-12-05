/**
 * SkillLibrary-backed undo sink. Blobs are content-addressed but the library exposes them by
 * version, so the first readBlob call indexes all version bodies once; an undo is rare enough
 * that this is preferable to adding a second hash index.
 */
import { createHash } from 'node:crypto'
import { contentHash, probePresent, probeUnknown, type Probe } from '@deepseek-ai/dsh-evolution-core'
import { skillBodyTarget, skillSupportTarget, type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { type UnitUndoObservation, type UnitUndoSink, type UnitUndoWrite } from '@deepseek-ai/dsh-evolution-core/write'
import type { MergeUndoPort } from '../undo-merge.ts'

export function skillLibraryUndoPort(skills: SkillLibrary): MergeUndoPort {
  let blobs: Map<string, string> | undefined
  const readBlob = async (hash: string): Promise<string | null> => {
    if (blobs === undefined) {
      blobs = new Map()
      for (const summary of await skills.list()) {
        for (const version of await skills.listVersions(summary.name)) {
          const body = await skills.readVersion(summary.name, version.v)
          if (body !== null) blobs.set(contentHash(body), body)
        }
      }
    }
    return blobs.get(hash) ?? null
  }
  const readObservation = async (name: string, path: string): Promise<UnitUndoObservation> => {
    const probe = path === '' ? await skills.readSkillProbe(name) : await skills.readSupportFileProbe(name, path)
    if (probe.kind === 'unknown') return { kind: 'unknown', reason: probe.reason }
    return probe.kind === 'present' ? { kind: 'present', bytes: probe.value } : { kind: 'absent' }
  }
  const applyWrites = async (writes: readonly UnitUndoWrite[]) => {
    const ops = writes.map(write => write.bytes === null
      ? {
          kind: 'remove' as const,
          target: write.path === '' ? skillBodyTarget(write.skill) : skillSupportTarget(write.skill, write.path),
          expect: write.expect,
        }
      : {
          kind: 'write' as const,
          target: write.path === '' ? skillBodyTarget(write.skill) : skillSupportTarget(write.skill, write.path),
          content: write.bytes,
          expect: write.expect,
        })
    const result = await skills.apply({ origin: 'foreground', ops })
    return { ok: result.ok, message: result.message }
  }
  const sink: UnitUndoSink = {
    readObservation,
    readBlob,
    async hasArchived(name) { return (await skills.readArchived(name)) !== null },
    restoreFromArchive: name => skills.restoreFromArchive(name),
    archive: (name, reason) => skills.archive(name, { reason }),
    applyWrites,
  }
  return {
    ...sink,
    readSkill: name => skills.read(name),
    listVersions: name => skills.listVersions(name),
    // The unit evidence stores sha256(JSON.stringify(supportFiles)), where a
    // supportFiles entry is exactly {path, content}. Rebuild the same shape in
    // path order; an unreadable file stays unknown, never "no support".
    readSupportDigest: async (name): Promise<Probe<string>> => {
      const listed = await skills.listSupportFiles(name)
      if (listed.kind === 'unknown') return probeUnknown(listed.reason)
      const files: Array<{ path: string; content: string }> = []
      const paths = listed.kind === 'present' ? [...listed.value] : []
      for (const path of paths.sort()) {
        const probe = await skills.readSupportFileProbe(name, path)
        if (probe.kind === 'unknown') return probeUnknown(probe.reason)
        if (probe.kind === 'present') files.push({ path, content: probe.value })
      }
      return probePresent(createHash('sha256').update(JSON.stringify(files)).digest('hex'))
    },
  }
}
