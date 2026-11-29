/** Command input parsing: mutation commands accept one JSON object after the subcommand. */

import { StoreFailure } from '../kernel/index.ts'

export function parseJsonCommandInput(args: readonly string[]): Record<string, unknown> {
  const raw = args.join(' ').trim()
  if (raw.length === 0) throw new StoreFailure('store-invalid-value', 'user', 'command requires a JSON object argument')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new StoreFailure('store-invalid-value', 'user', 'command argument is not valid JSON')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StoreFailure('store-invalid-value', 'user', 'command argument must be a JSON object')
  }
  return value as Record<string, unknown>
}
