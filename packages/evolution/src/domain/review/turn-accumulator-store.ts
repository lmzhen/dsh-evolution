/** Session turn accumulators with wall-clock TTL and size cap so sessions without turn-end do not leak message references. */
export class TurnAccumulatorStore<T> extends Map<string, T> {
  readonly #seen = new Map<string, number>()
  readonly #ttlMs: number
  readonly #maxSessions: number

  constructor(ttlMs = 30 * 60_000, maxSessions = 1024) {
    super()
    this.#ttlMs = ttlMs
    this.#maxSessions = maxSessions
  }

  override set(key: string, value: T): this {
    super.set(key, value)
    this.#seen.set(key, Date.now())
    this.#prune()
    return this
  }

  override delete(key: string): boolean {
    this.#seen.delete(key)
    return super.delete(key)
  }

  #prune(): void {
    const now = Date.now()
    for (const [key, at] of this.#seen) {
      if (now - at > this.#ttlMs) { this.#seen.delete(key); super.delete(key) }
    }
    while (this.size > this.#maxSessions) {
      let oldestKey: string | undefined
      let oldestAt = Infinity
      for (const [key, at] of this.#seen) if (at < oldestAt) { oldestAt = at; oldestKey = key }
      if (oldestKey === undefined) break
      this.#seen.delete(oldestKey)
      super.delete(oldestKey)
    }
  }
}
