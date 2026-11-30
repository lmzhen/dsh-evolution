/** Host tool adapter: every operation tool surface becomes one platform tool. */

import type { ToolGroup } from '../surface/registry.ts'
import type { EvolutionRuntime } from '../runtime/runtime.ts'

export interface ToolContentBlockLike {
  readonly type: 'text'
  readonly text: string
}

export interface ToolDefinitionLike {
  readonly name: string
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: {
    readonly schema: Record<string, unknown>
    render(args: unknown, value: unknown): ToolContentBlockLike[]
  }
  execute(args: unknown, exec: unknown): Promise<unknown>
}

export interface ToolRuntimeLike {
  register(definition: ToolDefinitionLike): () => void
}

function render(value: unknown): ToolContentBlockLike[] {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
}

/** Tool registration modes: core (default), full, read-only, off, custom. */
export type ToolSurfaceMode = 'off' | 'read-only' | 'core' | 'full' | 'custom'
export type ToolSurfaceGroups = Partial<Record<ToolGroup, boolean>>

const DEFAULT_GROUPS: Record<ToolGroup, boolean> = {
  core: true,
  maintenance: false,
  telemetry: false,
  discovery: false,
}

function registersTool(tool: { readonly group: ToolGroup; readonly access?: 'read' | 'write' }, mode: ToolSurfaceMode, groups: ToolSurfaceGroups): boolean {
  if (mode === 'off') return false
  if (mode === 'read-only') return (tool.access ?? 'write') === 'read'
  if (mode === 'full') return true
  const selected = mode === 'custom' ? groups : DEFAULT_GROUPS
  return selected[tool.group] === true
}

/**
 * Register all operation tools through the structural platform tools service.
 * The generic parameters schema is a migration placeholder: operation-specific
 * JSON schemas replace it before production registration.
 */
export function registerEvolutionTools(
  tools: ToolRuntimeLike,
  runtime: EvolutionRuntime,
  mode: ToolSurfaceMode = 'core',
  groups: ToolSurfaceGroups = {},
): () => void {
  const disposers: Array<() => void> = []
  if (mode === 'off') return () => undefined
  try {
    for (const tool of runtime.operations.project().tools) {
      const operation = runtime.operations.get(tool.operation)
      if (operation === undefined) continue
      if (tool.parameters === undefined || tool.output === undefined) {
        throw new Error(`evolution tool ${tool.name} is missing parameters/output schema`)
      }
      if (!registersTool(tool, mode, groups)) continue
      disposers.push(tools.register({
        name: tool.name,
        description: `Evolution operation ${tool.operation}`,
        parameters: tool.parameters,
        output: {
          schema: tool.output,
          render: (_args, value) => render(value),
        },
        execute: async (args) => await runtime.dispatch(tool.operation, args),
      }))
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try { dispose() } catch { /* preserve the original registration error */ }
    }
    throw error
  }
  return () => {
    for (const dispose of disposers) {
      try { dispose() } catch { /* disposal is best-effort */ }
    }
  }
}
