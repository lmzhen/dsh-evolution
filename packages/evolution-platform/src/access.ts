/**
 * C2 access helpers: the only sanctioned required/optional service readers.
 * requiredPort fails loud when the provider is absent; optionalPort is the
 * single safe ctx.get wrapper for degraded capabilities.
 */
import type { Context } from '@deepseek-ai/cordis'

export type FailurePolicy = 'required' | 'optional-degraded' | 'advisory' | 'domain-error'

/** Read a required service; absence is a load failure. */
export function requiredPort<T>(ctx: Context, name: string): T {
  const value = ctx.get(name) as T | undefined
  if (value === undefined) throw new Error('required capability "' + name + '" is not mounted')
  return value
}

/** Read an optional service; absence degrades, it never throws. */
export function optionalPort<T>(ctx: Context, name: string): T | undefined {
  return ctx.get(name) as T | undefined
}

/** Invoke a required operation and map a rejection to a domain error. */
export async function domainCall<T>(label: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation()
  } catch (error) {
    throw new Error('domain operation "' + label + '" failed: ' + (error instanceof Error ? error.message : String(error)))
  }
}
