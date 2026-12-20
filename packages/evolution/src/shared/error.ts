/** Typed error shared by every Evolution 2.0 layer. No platform or Node dependency. */
export class EvolutionError extends Error {
  readonly code: string
  readonly params: Record<string, unknown>

  constructor(code: string, params: Record<string, unknown> = {}, message?: string) {
    super(message ?? code)
    this.name = 'EvolutionError'
    this.code = code
    this.params = params
  }

  toJSON(): { code: string; params: Record<string, unknown> } {
    return { code: this.code, params: this.params }
  }
}

export function isEvolutionError(value: unknown): value is EvolutionError {
  return value instanceof EvolutionError
}
