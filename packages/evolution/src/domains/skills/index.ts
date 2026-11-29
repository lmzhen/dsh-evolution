/**
 * Skills domain: one tree manifest per skill revision, committed through the
 * kernel. Materialized files are a projection; the manifest is the authority.
 */

import {
  StoreConflictError,
  StoreFailure,
  materializeTree,
  normalizeTreePath,
  type BlobRef,
  type CommitId,
  type DomainCodec,
  type FsPort,
  type StoreKernel,
  type TreeFile,
  type TreeManifest,
  type TreeMarker,
} from '../../kernel/index.ts'

export interface SkillRecord {
  readonly schemaVersion: 1
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly manifest: TreeManifest
  readonly revision: number
  readonly updatedAt: string
}

export interface SkillHistoryEntry {
  readonly schemaVersion: 1
  readonly name: string
  readonly revision: number
  readonly description: string
  readonly whenToUse?: string
  readonly manifest: TreeManifest
  readonly updatedAt: string
}

export interface SkillSummary {
  readonly name: string
  readonly description: string
  readonly revision: number
  readonly updatedAt: string
}

export type SkillFileInput =
  | { readonly path: string; readonly text: string }
  | { readonly path: string; readonly bytes: Uint8Array }

export interface SkillWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

const SKILL_PREFIX = 'skill/'
const HISTORY_PREFIX = 'history/'

const skillCodec: DomainCodec<SkillRecord> = {
  id: 'skills',
  version: 1,
  encode: value => value,
  decode: raw => raw as SkillRecord,
  referencedBlobs: value => value.manifest.files.map(file => file.blob),
}

const historyCodec: DomainCodec<SkillHistoryEntry> = {
  id: 'skills',
  version: 1,
  encode: value => value,
  decode: raw => raw as SkillHistoryEntry,
  referencedBlobs: value => value.manifest.files.map(file => file.blob),
}

function skillKey(name: string): string { return `${SKILL_PREFIX}${name}` }
function historyKey(name: string, revision: number): string {
  return `${HISTORY_PREFIX}${name}/${String(revision).padStart(8, '0')}`
}

function requireName(name: string): string {
  if (typeof name !== 'string' || name.length === 0 || name.length > 128) {
    throw new StoreFailure('store-invalid-value', 'user', 'skill name must be 1..128 characters')
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
    throw new StoreFailure('store-invalid-value', 'user', `skill name must be kebab-case: ${name}`)
  }
  return name
}

function requireText(value: string, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreFailure('store-invalid-value', 'user', `${field} must be non-empty text`)
  }
  return value
}

/** Build a manifest from text files; every file is one content-addressed blob. */
function frontmatterValue(files: readonly SkillFileInput[], field: 'description' | 'whenToUse'): string | undefined {
  const skill = files.find(file => file.path === 'SKILL.md' && 'text' in file)
  if (skill === undefined || !('text' in skill)) return undefined
  const lines = skill.text.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  let index = 1
  while (index < lines.length) {
    const line = lines[index]?.trim() ?? ''
    if (line === '---') return undefined
    if (!line.startsWith(`${field}:`)) {
      index += 1
      continue
    }
    const raw = line.slice(field.length + 1).trim()
    if (raw.length === 0) return undefined
    if (raw === '>' || raw === '>-' || raw === '|' || raw === '|-') {
      const block: string[] = []
      index += 1
      while (index < lines.length) {
        const next = lines[index] ?? ''
        if (next.trim() === '---' || (next.length > 0 && !/^\s/.test(next))) break
        block.push(next.trim())
        index += 1
      }
      let value = raw.startsWith('|') ? block.join('\n') : block.join(' ').replace(/\s+/g, ' ')
      if (raw.endsWith('-')) value = value.replace(/\s+$/u, '')
      return value.trim().length === 0 ? undefined : value.trim()
    }
    if (raw.startsWith('"') || raw.startsWith("'")) {
      try {
        const parsed = JSON.parse(raw.startsWith('"') ? raw : `"${raw.slice(1, -1)}"`) as unknown
        return typeof parsed === 'string' ? parsed : undefined
      } catch {
        return raw.replace(/^["']|["']$/g, '')
      }
    }
    const uncommented = raw.replace(/\s+#.*$/u, '').trim()
    return uncommented.length === 0 ? undefined : uncommented
  }
  return undefined
}

function ensureFrontmatter(text: string, name: string, description: string): string {
  const clean = text.replace(/^\uFEFF/, '')
  const lines = clean.split(/\r?\n/)
  const quotedDescription = JSON.stringify(description.replace(/\s+/g, ' ').trim())
  if (lines[0]?.trim() !== '---') {
    return `---\nname: ${name}\ndescription: ${quotedDescription}\n---\n${clean}`
  }
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trim() === '---') { end = index; break }
  }
  if (end === -1) throw new StoreFailure('store-invalid-value', 'user', 'SKILL.md frontmatter is not closed')
  const frontmatter = lines.slice(1, end)
  let nameIndex = -1
  let descriptionIndex = -1
  for (let index = 0; index < frontmatter.length; index += 1) {
    const line = frontmatter[index]?.trim() ?? ''
    if (line.startsWith('name:')) {
      nameIndex = index
      const actual = line.slice('name:'.length).trim().replace(/^["']|["']$/g, '')
      if (actual !== name) throw new StoreFailure('store-invalid-value', 'user', `SKILL.md frontmatter name must be ${name}`)
    }
    if (line.startsWith('description:')) descriptionIndex = index
  }
  if (nameIndex === -1) frontmatter.unshift(`name: ${name}`)
  const descriptionValue = descriptionIndex === -1 ? '' : (frontmatter[descriptionIndex] ?? '').slice('description:'.length).trim()
  if (descriptionIndex === -1) frontmatter.push(`description: ${quotedDescription}`)
  else if (descriptionValue.length === 0) frontmatter[descriptionIndex] = `description: ${quotedDescription}`
  return [lines[0]!, ...frontmatter, ...lines.slice(end)].join('\n')
}

function buildManifest(
  files: readonly SkillFileInput[],
  name: string,
  description: string,
  tx: { blob(bytes: Uint8Array): BlobRef },
): TreeManifest {
  if (files.length === 0) throw new StoreFailure('store-invalid-value', 'user', 'skill needs at least one file')
  const seen = new Set<string>()
  const treeFiles: TreeFile[] = []
  for (const file of files) {
    const path = normalizeTreePath(file.path)
    if (seen.has(path)) throw new StoreFailure('store-invalid-value', 'user', `duplicate skill file: ${path}`)
    seen.add(path)
    if ('bytes' in file) {
      if (path === 'SKILL.md') throw new StoreFailure('store-invalid-value', 'user', 'SKILL.md must be UTF-8 text')
      treeFiles.push({ path, blob: tx.blob(file.bytes) })
      continue
    }
    const text = path === 'SKILL.md' ? ensureFrontmatter(file.text, name, description) : file.text
    treeFiles.push({ path, blob: tx.blob(new TextEncoder().encode(text)) })
  }
  if (!seen.has('SKILL.md')) throw new StoreFailure('store-invalid-value', 'user', 'skill must contain SKILL.md')
  treeFiles.sort((a, b) => a.path.localeCompare(b.path))
  return { version: 1, files: treeFiles }
}

function toRecord(input: {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly manifest: TreeManifest
  readonly revision: number
  readonly updatedAt: string
}): SkillRecord {
  return {
    schemaVersion: 1,
    name: input.name,
    description: input.description,
    ...(input.whenToUse === undefined ? {} : { whenToUse: input.whenToUse }),
    manifest: input.manifest,
    revision: input.revision,
    updatedAt: input.updatedAt,
  }
}

function toHistory(record: SkillRecord, updatedAt: string): SkillHistoryEntry {
  return {
    schemaVersion: 1,
    name: record.name,
    revision: record.revision,
    description: record.description,
    ...(record.whenToUse === undefined ? {} : { whenToUse: record.whenToUse }),
    manifest: record.manifest,
    updatedAt,
  }
}

export class SkillService {
  private readonly kernel: StoreKernel
  private readonly now: () => number

  constructor(kernel: StoreKernel, now: () => number = Date.now) {
    this.kernel = kernel
    this.now = now
    kernel.registerCodec(skillCodec)
    kernel.registerCodec(historyCodec)
  }

  async list(): Promise<readonly SkillSummary[]> {
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(skillCodec)
      .filter(key => key.startsWith(SKILL_PREFIX))
      .map(key => snapshot.query(skillCodec, key))
      .filter((record): record is SkillRecord => record !== undefined)
      .map(record => ({
        name: record.name,
        description: record.description,
        revision: record.revision,
        updatedAt: record.updatedAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async get(name: string): Promise<SkillRecord | undefined> {
    requireName(name)
    return (await this.kernel.snapshot()).query(skillCodec, skillKey(name))
  }

  async create(input: {
    readonly name: string
    readonly description: string
    readonly whenToUse?: string
    readonly files: readonly SkillFileInput[]
  }, options: SkillWriteOptions): Promise<SkillRecord> {
    const name = requireName(input.name)
    const description = requireText(frontmatterValue(input.files, 'description') ?? input.description, 'description')
    const whenToUse = frontmatterValue(input.files, 'whenToUse') ?? input.whenToUse
    const updatedAt = new Date(this.now()).toISOString()
    return await this.kernel.transact({
      reads: ['skills'],
      writes: ['skills'],
      opId: options.opId,
      idempotencyKey: `skills.create:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }, tx => {
      if (tx.get(skillCodec, skillKey(name)) !== undefined) {
        throw new StoreConflictError(`skill already exists: ${name}`)
      }
      for (const key of tx.keys(historyCodec)) {
        if (key.startsWith(`${HISTORY_PREFIX}${name}/`)) tx.delete(historyCodec, key)
      }
      const manifest = buildManifest(input.files, name, description, tx)
      const record = toRecord({ name, description, ...(whenToUse === undefined ? {} : { whenToUse }), manifest, revision: 1, updatedAt })
      tx.put(skillCodec, skillKey(name), record)
      tx.put(historyCodec, historyKey(name, 1), toHistory(record, updatedAt))
      return record
    })
  }

  async update(name: string, input: {
    readonly description: string
    readonly whenToUse?: string
    readonly files: readonly SkillFileInput[]
  }, options: SkillWriteOptions): Promise<SkillRecord> {
    requireName(name)
    const description = requireText(frontmatterValue(input.files, 'description') ?? input.description, 'description')
    const updatedAt = new Date(this.now()).toISOString()
    return await this.kernel.transact({
      reads: ['skills'],
      writes: ['skills'],
      opId: options.opId,
      idempotencyKey: `skills.update:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }, tx => {
      const current = tx.get(skillCodec, skillKey(name))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `skill not found: ${name}`)
      const manifest = buildManifest(input.files, name, description, tx)
      const whenToUse = frontmatterValue(input.files, 'whenToUse') ?? input.whenToUse ?? current.whenToUse
      const record = toRecord({
        name,
        description,
        ...(whenToUse === undefined ? {} : { whenToUse }),
        manifest,
        revision: current.revision + 1,
        updatedAt,
      })
      tx.put(skillCodec, skillKey(name), record)
      tx.put(historyCodec, historyKey(name, record.revision), toHistory(record, updatedAt))
      return record
    })
  }

  async delete(name: string, options: SkillWriteOptions): Promise<void> {
    requireName(name)
    await this.kernel.transact({
      reads: ['skills'],
      writes: ['skills'],
      opId: options.opId,
      idempotencyKey: `skills.delete:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }, tx => {
      const current = tx.get(skillCodec, skillKey(name))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `skill not found: ${name}`)
      tx.delete(skillCodec, skillKey(name))
    })
  }

  async history(name: string): Promise<readonly SkillHistoryEntry[]> {
    requireName(name)
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(historyCodec)
      .filter(key => key.startsWith(`${HISTORY_PREFIX}${name}/`))
      .map(key => snapshot.query(historyCodec, key))
      .filter((entry): entry is SkillHistoryEntry => entry !== undefined)
      .sort((a, b) => a.revision - b.revision)
  }

  async undo(name: string, toRevision: number | undefined, options: SkillWriteOptions): Promise<SkillRecord> {
    requireName(name)
    if (toRevision !== undefined && (!Number.isSafeInteger(toRevision) || toRevision < 1)) {
      throw new StoreFailure('store-invalid-value', 'user', 'revision must be a positive integer')
    }
    const updatedAt = new Date(this.now()).toISOString()
    return await this.kernel.transact({
      reads: ['skills'],
      writes: ['skills'],
      opId: options.opId,
      idempotencyKey: `skills.undo:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }, tx => {
      const current = tx.get(skillCodec, skillKey(name))
      if (current === undefined) throw new StoreFailure('store-invalid-value', 'user', `skill not found: ${name}`)
      const entries: SkillHistoryEntry[] = []
      for (const key of tx.keys(historyCodec)) {
        if (!key.startsWith(`${HISTORY_PREFIX}${name}/`)) continue
        const entry = tx.get(historyCodec, key)
        if (entry !== undefined) entries.push(entry)
      }
      entries.sort((a, b) => a.revision - b.revision)
      const target = toRevision === undefined
        ? [...entries].reverse().find(entry => entry.revision < current.revision)
        : entries.find(entry => entry.revision === toRevision)
      if (target === undefined) throw new StoreFailure('store-invalid-value', 'user', `no history revision: ${name}`)
      const record = toRecord({
        name,
        description: target.description,
        ...(target.whenToUse === undefined ? {} : { whenToUse: target.whenToUse }),
        manifest: target.manifest,
        revision: current.revision + 1,
        updatedAt,
      })
      tx.put(skillCodec, skillKey(name), record)
      tx.put(historyCodec, historyKey(name, record.revision), toHistory(record, updatedAt))
      return record
    })
  }

  async materialize(name: string, fs: FsPort, root: string): Promise<TreeMarker> {
    const record = await this.get(name)
    if (record === undefined) throw new StoreFailure('store-invalid-value', 'user', `skill not found: ${name}`)
    const snapshot = await this.kernel.snapshot()
    return await materializeTree(fs, root, snapshot.head, record.manifest, ref => this.kernel.readBlob(ref), this.now)
  }
}

export function skillCodecForTest(): DomainCodec<SkillRecord> { return skillCodec }
export function historyCodecForTest(): DomainCodec<SkillHistoryEntry> { return historyCodec }
