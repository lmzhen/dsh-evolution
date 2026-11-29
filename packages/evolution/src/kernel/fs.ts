/** The only file primitive the kernel needs. Production maps this to platform ctx.fs. */

export interface FsPort {
  readText(path: string): Promise<string | undefined>
  writeTextAtomic(path: string, text: string): Promise<void>
  /** Read-only byte access for legacy import/UTF-8 validation; never used to store objects. */
  readBytes(path: string): Promise<Uint8Array | undefined>
  list(path: string): Promise<readonly string[]>
  remove(path: string): Promise<void>
  exists(path: string): Promise<boolean>
}

/** In-memory FsPort for kernel/image tests; paths are plain slash-separated keys. */
export class MemoryFs implements FsPort {
  private readonly text = new Map<string, string>()
  private readonly bytes = new Map<string, Uint8Array>()

  async readText(path: string): Promise<string | undefined> { return this.text.get(path) }
  async writeTextAtomic(path: string, text: string): Promise<void> { this.text.set(path, text) }
  async readBytes(path: string): Promise<Uint8Array | undefined> {
    const value = this.bytes.get(path)
    return value === undefined ? undefined : new Uint8Array(value)
  }
  /** Test-only byte fixture; production FsPort has no byte write. */
  async writeBytes(path: string, value: Uint8Array): Promise<void> { this.bytes.set(path, new Uint8Array(value)) }
  async list(path: string): Promise<readonly string[]> {
    const prefix = path.endsWith('/') ? path : path + '/'
    const names = new Set<string>()
    for (const key of [...this.text.keys(), ...this.bytes.keys()]) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      if (rest.length === 0) continue
      const [first] = rest.split('/')
      if (first !== undefined && first.length > 0) names.add(first)
    }
    return [...names].sort()
  }
  async remove(path: string): Promise<void> {
    this.text.delete(path)
    this.bytes.delete(path)
  }
  async exists(path: string): Promise<boolean> {
    if (this.text.has(path) || this.bytes.has(path)) return true
    const prefix = path.endsWith('/') ? path : path + '/'
    for (const key of [...this.text.keys(), ...this.bytes.keys()]) if (key.startsWith(prefix)) return true
    return false
  }
}
