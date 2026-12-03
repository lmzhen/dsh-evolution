import { randomUUID } from 'node:crypto'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

/**
 * Write one generated artifact atomically: a crash leaves either the old bytes
 * or the new bytes, never a truncated file (SC2a-07).
 * @param path - destination file; its directory must already exist.
 * @param content - full new content.
 * @param encoding - text encoding (default utf8).
 */
export function writeFileAtomic(path, content, encoding = 'utf8') {
  const temporary = join(dirname(path), '.' + basename(path) + '.' + String(process.pid) + '.' + randomUUID() + '.tmp')
  try {
    writeFileSync(temporary, content, encoding)
    renameSync(temporary, path)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
