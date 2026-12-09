/**
 * A minimal node IO adapter for the operator scripts (SYS-G8-BACKUP).
 *
 * The scripts load the cordis-free ops engine directly from the built tree; this
 * adapter is the only place they touch `node:fs`, so the backup/restore logic
 * stays in the single `domain/ops-backup` implementation and the scripts remain
 * thin callers. It intentionally implements only the operations the ops engine
 * declares in `OpsIo`.
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export function nodeOpsIo() {
  return {
    async readText(path) {
      try { return await readFile(path, 'utf8') } catch { return null }
    },
    async writeText(path, content) {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, content, 'utf8')
    },
    async remove(path) {
      await rm(path, { recursive: true, force: true })
    },
    async list(path) {
      return await readdir(path)
    },
    async exists(path) {
      try { await stat(path); return true } catch { return false }
    },
    async rename(path, destination) {
      await mkdir(dirname(destination), { recursive: true })
      await rename(path, destination)
    },
    async copy(path, destination) {
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(path, destination)
    },
  }
}
