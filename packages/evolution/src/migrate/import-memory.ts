/** Memory import (C3 A01-A03/A17; 28 §6.5; DCR-C3-02): store-v2 memoryFile/userFile wins over disk; text verbatim (BOM/EOL); `.bak`/`.tmp`/unknown stay in legacy only. */
import { join } from 'node:path'
import { sha256Hex } from '../shared/content.ts'
import { domainText } from './store-v2.ts'
import { labelFor, type ImportContext } from './model.ts'
import { decodeUtf8, dirNames, fileMode, readBytesOrNull, statKind } from './fsutil.ts'

const FILES = [
  { file: 'MEMORY.md', domain: 'memoryFile', logical: 'memory/MEMORY.md' },
  { file: 'USER.md', domain: 'userFile', logical: 'memory/USER.md' },
] as const

export function importMemory(ctx: ImportContext): void {
  const b = ctx.b, { roots, store } = ctx, dir = roots.memoryRoot
  for (const spec of FILES) {
    const abs = join(dir, spec.file), bytes = readBytesOrNull(abs), label = labelFor(ctx, abs)
    if (bytes !== null) b.p.hashes[label] = sha256Hex(bytes)
    const diskText = bytes === null ? null : decodeUtf8(bytes)
    const domainValue = store.active ? domainText(store.domains, spec.domain) : null
    let payload: string | Uint8Array | null = null
    if (domainValue !== null) {
      payload = domainValue
      if (diskText !== domainValue) {
        b.divergence(spec.logical, 'domain-wins', bytes === null ? 'disk=absent' : diskText === null ? `disk=binary(${bytes.byteLength}B)` : `disk=${diskText.length} chars`, 'materialized from store-v2 domain; old file archived (memory-stale-legacy)')
        b.note('memory-stale-legacy', spec.file, `store-v2 ${spec.domain} differs from the old file; domain text is authoritative, old file kept in legacy-0.69`, label)
      }
    } else if (bytes !== null) {
      if (diskText === null) { payload = bytes; b.conflict(label, 'memory-not-utf8', 'old memory file is not valid UTF-8; bytes imported verbatim') }
      else payload = diskText
    }
    if (payload === null) continue
    const hash = b.content('memory', payload)
    if (hash === null) { b.conflict(label, 'memory-oversize', 'content exceeds limit; kept in legacy only'); continue }
    b.path(spec.logical, 'memory', null, hash, { mode: bytes === null ? 0o644 : fileMode(abs), source: label })
    b.p.counts.memoryFiles += 1
    ctx.data.push({ legacyPath: label, target: 'content+path(memory)', action: 'imported', count: 1 })
  }
  if (statKind(dir) !== 'dir') return
  for (const name of dirNames(dir)) {
    if (name === 'MEMORY.md' || name === 'USER.md') continue
    const full = join(dir, name)
    if (statKind(full) !== 'file') continue
    const reason = name.endsWith('.bak') ? 'memory-backup-archived' : name.endsWith('.tmp') ? 'memory-temp-dropped' : name.startsWith('.') ? 'memory-internal-file' : 'memory-unknown-file'
    b.unmapped(labelFor(ctx, full), reason, 'kept in legacy-0.69 only; not authority')
  }
}
