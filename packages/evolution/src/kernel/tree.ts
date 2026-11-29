/** Tree manifest and materialization: manifest is authority, files are a projection. */

import { canonicalJson, sha256Hex } from './canonical.ts'
import { StoreCorruptError, StoreFailure } from './errors.ts'
import type { FsPort } from './fs.ts'
import type { BlobRef } from './types.ts'

export interface TreeFile {
  readonly path: string
  readonly blob: BlobRef
  readonly mode?: number
}

export interface TreeManifest {
  readonly version: 1
  readonly files: readonly TreeFile[]
}

export interface TreeMarker {
  readonly version: 1
  readonly commitId: string
  readonly manifestHash: string
  readonly materializedAt: string
}

export const TREE_MARKER = '.materialized.json'

export function treeManifestHash(manifest: TreeManifest): string {
  return sha256Hex(canonicalJson(manifest))
}

/** Reject absolute/traversal/Windows-drive paths before any write. */
export function normalizeTreePath(path: string): string {
  if (typeof path !== 'string' || path.length === 0) throw new StoreFailure('store-invalid-value', 'bug', 'tree path is empty')
  if (path.includes('\0') || path.includes('\\')) throw new StoreFailure('store-invalid-value', 'bug', 'tree path contains a forbidden separator')
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) throw new StoreFailure('store-invalid-value', 'bug', 'tree path must be relative')
  const parts = path.split('/')
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') throw new StoreFailure('store-invalid-value', 'bug', `tree path has forbidden segment: ${path}`)
  }
  return parts.join('/')
}

export function validateTreeManifest(manifest: TreeManifest): TreeManifest {
  if (manifest.version !== 1 || !Array.isArray(manifest.files)) {
    throw new StoreFailure('store-invalid-value', 'bug', 'invalid tree manifest')
  }
  const seen = new Set<string>()
  const files = manifest.files.map(file => {
    const path = normalizeTreePath(file.path)
    if (seen.has(path)) throw new StoreFailure('store-invalid-value', 'bug', `duplicate tree path: ${path}`)
    seen.add(path)
    if (!/^[0-9a-f]{64}$/.test(file.blob.sha256) || !Number.isSafeInteger(file.blob.bytes) || file.blob.bytes < 0) {
      throw new StoreFailure('store-invalid-value', 'bug', `invalid blob ref for tree path: ${path}`)
    }
    if (file.mode !== undefined && (!Number.isSafeInteger(file.mode) || file.mode < 0 || file.mode > 0o777)) {
      throw new StoreFailure('store-invalid-value', 'bug', `invalid mode for tree path: ${path}`)
    }
    return { path, blob: { sha256: file.blob.sha256, bytes: file.blob.bytes }, ...(file.mode === undefined ? {} : { mode: file.mode }) }
  })
  return { version: 1, files }
}

export async function readTreeMarker(fs: FsPort, root: string): Promise<TreeMarker | undefined> {
  const text = await fs.readText(joinPath(root, TREE_MARKER))
  if (text === undefined) return undefined
  try {
    const raw = JSON.parse(text) as Partial<TreeMarker>
    if (raw.version !== 1 || typeof raw.commitId !== 'string' || typeof raw.manifestHash !== 'string' || typeof raw.materializedAt !== 'string') {
      return undefined
    }
    return { version: 1, commitId: raw.commitId, manifestHash: raw.manifestHash, materializedAt: raw.materializedAt }
  } catch {
    return undefined
  }
}

/**
 * Materialize a manifest as files under `root`. Every file is written atomically;
 * the marker is written last, so a crash leaves no marker and the next converge
 * retries. Stale files not in the manifest are removed after all writes.
 */
export async function materializeTree(
  fs: FsPort,
  root: string,
  commitId: string,
  manifest: TreeManifest,
  readBlob: (ref: BlobRef) => Promise<Uint8Array>,
  now: () => number = Date.now,
): Promise<TreeMarker> {
  const valid = validateTreeManifest(manifest)
  const paths = new Set(valid.files.map(file => file.path))
  for (const file of valid.files) {
    const bytes = await readBlob(file.blob)
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw new StoreCorruptError(`tree file is not UTF-8 text: ${file.path}`, { path: file.path })
    }
    await fs.writeTextAtomic(joinPath(root, file.path), text)
  }
  for (const path of await listFiles(fs, root)) {
    if (path === TREE_MARKER || paths.has(path)) continue
    await fs.remove(joinPath(root, path))
  }
  const marker: TreeMarker = {
    version: 1,
    commitId,
    manifestHash: treeManifestHash(valid),
    materializedAt: new Date(now()).toISOString(),
  }
  await fs.writeTextAtomic(joinPath(root, TREE_MARKER), canonicalJson(marker))
  return marker
}

export async function treeIsMaterialized(
  fs: FsPort,
  root: string,
  commitId: string,
  manifest: TreeManifest,
): Promise<boolean> {
  const marker = await readTreeMarker(fs, root)
  return marker !== undefined && marker.commitId === commitId && marker.manifestHash === treeManifestHash(manifest)
}

/** All regular files below root, relative and slash-separated. */
export async function listFiles(fs: FsPort, root: string): Promise<readonly string[]> {
  const out: string[] = []
  const walk = async (relative: string): Promise<void> => {
    const dir = relative === '' ? root : joinPath(root, relative)
    for (const name of await fs.list(dir)) {
      const next = relative === '' ? name : `${relative}/${name}`
      if (await fs.exists(joinPath(root, next))) {
        // FsPort has no directory flag; a listed name with children is a dir.
        const children = await fs.list(joinPath(root, next))
        if (children.length > 0) await walk(next)
        else out.push(next)
      }
    }
  }
  await walk('')
  return out.sort()
}

function joinPath(root: string, relative: string): string {
  return `${root.replace(/[\\/]+$/, '')}/${relative}`
}
