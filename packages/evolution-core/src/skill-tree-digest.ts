/**
 * The one whole-skill tree digest used by staged structural writes.
 *
 * `G3` needs graph delete (outside the tool package) and the tool path to bind
 * the same bytes. Keeping the digest here prevents a second, slightly different
 * implementation of "body + every support file" from deciding whether a record
 * is stale.
 */
import { contentHash } from './mutations.ts'
import { isPresent, isUnknown, type Probe } from './probe.ts'

/** The read surface a tree digest needs; a full SkillLibrary satisfies it. */
export interface SkillTreeDigestLibrary {
  read(name: string): Promise<string | null>
  listSupportFiles(name: string): Promise<Probe<readonly string[]>>
  readSupportFileProbe(name: string, path: string): Promise<Probe<string>>
}

/**
 * Hash one or more skills' bodies and support files.
 * @param library - read-only skill library.
 * @param names - skills whose trees participate in the staged write.
 * @returns the digest, or undefined when any read is unknown.
 */
export async function skillTreeDigest(library: SkillTreeDigestLibrary, names: readonly string[]): Promise<string | undefined> {
  const parts: string[] = []
  for (const name of [...new Set(names)].sort()) {
    let body: string | null
    try { body = await library.read(name) } catch { return undefined }
    parts.push('skill:' + name + ':' + (body === null ? 'absent' : contentHash(body)))
    const support = await library.listSupportFiles(name)
    if (isUnknown(support)) return undefined
    if (!isPresent(support)) continue
    for (const path of [...support.value].sort()) {
      const content = await library.readSupportFileProbe(name, path)
      if (isUnknown(content)) return undefined
      parts.push('file:' + name + '/' + path + ':' + (isPresent(content) ? contentHash(content.value) : 'absent'))
    }
  }
  return contentHash(parts.join('\n'))
}
