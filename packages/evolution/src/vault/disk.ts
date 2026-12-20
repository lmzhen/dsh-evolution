/** Vault checkout projection: logical paths to disk roots, safe-parent checks, reconcile scans. */
import { EvolutionError } from '../shared/error.ts'
import type { Entry } from '../shared/model.ts'
import { parseLogicalPath } from '../shared/path-rules.ts'
import { validateSupportPath } from '../shared/references.ts'
import type { DiskEntry, VaultIo } from '../platform/io.ts'
import type { VaultDb } from './store.ts'

export interface ReconcileIssue { readonly path: string; readonly issue: string }
export interface ReconcileReport { readonly repaired: string[]; readonly issues: ReconcileIssue[] }
export interface ReconcileDiskScan {
  readonly disk: Map<string, { bytes: Uint8Array; hash: string }>
  readonly issues: ReconcileIssue[]
  readonly repaired: string[]
}

export const MANAGED_PREFIXES = ['skills', 'archive', 'memory'] as const
const CHECKOUT_MARKER_FILES = new Set(['.pinned', '.hermes-managed', '.bundled', '.hub-installed'])
const CHECKOUT_MARKER_ATTRS = [['.pinned', 'pinned'], ['.hermes-managed', 'managed'], ['.bundled', 'bundled'], ['.hub-installed', 'hubInstalled']] as const

export function isManagedPath(path: string): boolean {
  return MANAGED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

export interface VaultDiskOptions {
  readonly io: VaultIo
  readonly root: string
  readonly heldRoot: string
  readonly memoryRoot: string | null
  readonly skillsRoot: string | null
  readonly maxFileBytes: number
  readonly db: VaultDb
}

export class VaultDisk {
  readonly io: VaultIo
  readonly root: string
  readonly heldRoot: string
  readonly memoryRoot: string | null
  readonly skillsRoot: string | null
  readonly maxFileBytes: number
  readonly db: VaultDb

  constructor(options: VaultDiskOptions) {
    this.io = options.io
    this.root = options.root
    this.heldRoot = options.heldRoot
    this.memoryRoot = options.memoryRoot
    this.skillsRoot = options.skillsRoot
    this.maxFileBytes = options.maxFileBytes
    this.db = options.db
  }

  #isMemoryPath(rel: string): boolean { return rel === 'memory' || rel.startsWith('memory/') }
  #isSkillsPath(rel: string): boolean { return rel === 'skills' || rel.startsWith('skills/') }
  #isArchivePath(rel: string): boolean { return rel === 'archive' || rel.startsWith('archive/') }

  diskRootFor(rel: string): string {
    if (this.memoryRoot !== null && this.#isMemoryPath(rel)) return this.memoryRoot
    if (this.skillsRoot !== null && (this.#isSkillsPath(rel) || this.#isArchivePath(rel))) return this.skillsRoot
    return this.root
  }

  diskPath(rel: string): string {
    if (this.memoryRoot !== null && this.#isMemoryPath(rel)) {
      return rel === 'memory' ? this.memoryRoot : `${this.memoryRoot}/${rel.slice('memory/'.length)}`
    }
    if (this.skillsRoot !== null && this.#isSkillsPath(rel)) {
      return rel === 'skills' ? this.skillsRoot : `${this.skillsRoot}/${rel.slice('skills/'.length)}`
    }
    if (this.skillsRoot !== null && this.#isArchivePath(rel)) {
      return rel === 'archive' ? `${this.skillsRoot}/.archive` : `${this.skillsRoot}/.archive/${rel.slice('archive/'.length)}`
    }
    return `${this.root}/${rel}`
  }

  async writeEntry(diskPath: string, entry: Entry, bytes: Uint8Array): Promise<void> {
    await this.io.writeFileAtomic(diskPath, bytes)
    if (entry.mode !== undefined && this.io.chmod !== undefined) await this.io.chmod(diskPath, entry.mode)
  }

  async syncSkillMarkers(skillId: string, attrs: Entry['attrs']): Promise<void> {
    for (const [file, flag] of CHECKOUT_MARKER_ATTRS) {
      const path = `${this.diskPath(`skills/${skillId}`)}/${file}`
      if (attrs?.[flag] === true) await this.io.writeFileAtomic(path, new Uint8Array())
      else if (await this.io.lstat(path) !== null) await this.io.unlink(path)
    }
  }

  #heldPath(rel: string, ts: number): string {
    return `${this.heldRoot}/${ts}/${rel}`
  }

  async holdDiskPath(rel: string, markHeld: boolean): Promise<void> {
    const disk = this.diskPath(rel)
    const stat = await this.io.lstat(disk)
    if (stat === null) return
    const target = this.#heldPath(rel, this.io.now())
    await this.io.mkdirp(target.slice(0, Math.max(0, target.lastIndexOf('/'))))
    await this.io.rename(disk, target)
    if (markHeld) this.db.setHeldPaths([...this.db.heldPaths(), rel])
  }

  async ensureSafeParents(path: string): Promise<boolean> {
    const baseRoot = this.diskRootFor(path)
    if (baseRoot !== this.root) {
      const rootStat = await this.io.lstat(baseRoot)
      if (rootStat !== null && rootStat.kind !== 'dir') {
        throw new EvolutionError('IO_ERROR', { path: baseRoot, reason: 'root-not-directory' })
      }
    }
    const prefix = this.memoryRoot !== null && this.#isMemoryPath(path) ? 'memory/'
      : this.skillsRoot !== null && this.#isSkillsPath(path) ? 'skills/'
        : this.skillsRoot !== null && this.#isArchivePath(path) ? 'archive/'
          : ''
    const rel = prefix === '' ? path : path.slice(prefix.length)
    const parts = rel.split('/').filter((part) => part.length > 0)
    for (let index = 1; index < parts.length; index += 1) {
      const logical = `${prefix}${parts.slice(0, index).join('/')}`
      const stat = await this.io.lstat(this.diskPath(logical))
      if (stat === null) return false
      if (stat.kind !== 'dir') {
        await this.holdDiskPath(logical, false)
        return true
      }
    }
    return false
  }

  async readReconcileDisk(headMap: Map<string, Entry>, fastScope?: ReadonlySet<string>): Promise<ReconcileDiskScan> {
    const rootTree = await this.io.listTree(this.root)
    let tree: DiskEntry[]
    if (this.skillsRoot === null) {
      tree = this.memoryRoot === null
        ? rootTree
        : [
            ...rootTree.filter((item) => !this.#isMemoryPath(item.path)),
            ...(await this.io.listTree(this.memoryRoot)).map((item) => ({ ...item, path: `memory/${item.path}` })),
          ]
    } else {
      const skillEntries = (await this.io.listTree(this.skillsRoot)).map((item) => ({
        ...item,
        path: item.path === '.archive' || item.path.startsWith('.archive/')
          ? (item.path === '.archive' ? 'archive' : `archive/${item.path.slice('.archive/'.length)}`)
          : `skills/${item.path}`,
      }))
      const memoryEntries = this.memoryRoot === null
        ? rootTree.filter((item) => this.#isMemoryPath(item.path))
        : (await this.io.listTree(this.memoryRoot)).map((item) => ({ ...item, path: `memory/${item.path}` }))
      tree = [...skillEntries, ...memoryEntries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    }
    const disk = new Map<string, { bytes: Uint8Array; hash: string }>()
    const issues: ReconcileIssue[] = []
    const repaired: string[] = []
    const holdPath = async (path: string, issue: string): Promise<void> => {
      const tracked = headMap.get(path)
      await this.holdDiskPath(path, true)
      if (tracked === undefined) {
        issues.push({ path, issue: `untracked-${issue}` })
        return
      }
      const blob = this.db.getObject(tracked.blob)
      if (blob === null) throw new EvolutionError('BLOB_MISSING', { path, blob: tracked.blob })
      await this.writeEntry(this.diskPath(path), tracked, blob)
      disk.set(path, { bytes: blob, hash: tracked.blob })
      issues.push({ path, issue })
      if (!repaired.includes(path)) repaired.push(path)
    }
    for (const item of tree) {
      if (!isManagedPath(item.path)) continue
      if (CHECKOUT_MARKER_FILES.has(item.path.slice(item.path.lastIndexOf('/') + 1))) continue
      if (fastScope !== undefined && !fastScope.has(item.path) && ![...fastScope].some((path) => path.startsWith(`${item.path}/`))) continue
      let parsed: ReturnType<typeof parseLogicalPath> | null = null
      try { parsed = parseLogicalPath(item.path) } catch { parsed = null }
      if (parsed === null || item.kind !== 'file') {
        const tracked = [...headMap.keys()].filter((candidate) => candidate === item.path || candidate.startsWith(`${item.path}/`))
        if (tracked.length > 0) {
          await this.holdDiskPath(item.path, false)
          for (const path of tracked) {
            const entry = headMap.get(path)!
            const blob = this.db.getObject(entry.blob)
            if (blob === null) throw new EvolutionError('BLOB_MISSING', { path, blob: entry.blob })
            await this.writeEntry(this.diskPath(path), entry, blob)
            disk.set(path, { bytes: blob, hash: entry.blob })
            if (!repaired.includes(path)) repaired.push(path)
          }
          for (const path of tracked) issues.push({ path, issue: 'held-replaced' })
        } else {
          await this.holdDiskPath(item.path, true)
          issues.push({ path: item.path, issue: 'untracked-held' })
        }
        continue
      }
      if (item.size > this.maxFileBytes) {
        await holdPath(item.path, 'held-oversize')
        continue
      }
      if (parsed.kind === 'support' || parsed.kind === 'archive-support') {
        const prefix = parsed.kind === 'support' ? `skills/${parsed.skillId}/` : `archive/${parsed.archiveId}/`
        if (validateSupportPath(item.path.slice(prefix.length)) !== null) {
          await holdPath(item.path, 'held-invalid-support')
          continue
        }
      }
      const bytes = await this.io.readFile(this.diskPath(item.path))
      if (bytes === null) continue
      if (bytes.byteLength > this.maxFileBytes) {
        await holdPath(item.path, 'held-oversize')
        continue
      }
      disk.set(item.path, { bytes, hash: this.io.hash(bytes) })
    }
    return { disk, issues, repaired }
  }

  async listTree(): Promise<DiskEntry[]> {
    const rootTree = await this.io.listTree(this.root)
    if (this.skillsRoot === null && this.memoryRoot === null) return rootTree
    const entries: DiskEntry[] = []
    if (this.skillsRoot !== null) {
      entries.push(...(await this.io.listTree(this.skillsRoot)).map((item) => ({
        ...item,
        path: item.path === '.archive' || item.path.startsWith('.archive/')
          ? (item.path === '.archive' ? 'archive' : `archive/${item.path.slice('.archive/'.length)}`)
          : `skills/${item.path}`,
      })))
    }
    if (this.memoryRoot !== null) {
      entries.push(...(await this.io.listTree(this.memoryRoot)).map((item) => ({ ...item, path: `memory/${item.path}` })))
    } else {
      const skipSkills = this.skillsRoot !== null
      entries.push(...rootTree.filter((item) => this.#isMemoryPath(item.path) || (!skipSkills && !this.#isMemoryPath(item.path))))
    }
    return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }
}
