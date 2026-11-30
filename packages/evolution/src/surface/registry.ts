/**
 * Operation registry: one source for command, tool, route, client/UI action,
 * fallback and locale key. Runtime registers these; generators project them.
 */

import { canonicalJson, sha256Hex } from '../kernel/index.ts'

export type OperationId = string

export interface CommandSurface {
  readonly name: string
  readonly fallback?: boolean
}
export type ToolGroup = 'core' | 'maintenance' | 'telemetry' | 'discovery'

export interface ToolSurface {
  readonly name: string
  /** User-facing capability group; required so a new tool cannot silently bypass surface modes. */
  readonly group: ToolGroup
  /** Tool risk class; absent means write. Read-only surface mode registers only `read`. */
  readonly access?: 'read' | 'write'
  /** JSON Schema for the model-facing arguments; absent means the adapter's generic placeholder. */
  readonly parameters?: Record<string, unknown>
  /** JSON Schema for the canonical output; absent means unconstrained. */
  readonly output?: Record<string, unknown>
}
export interface RouteSurface {
  readonly method: 'GET' | 'POST'
  readonly path: string
}
export interface UiSurface {
  readonly panel: string
  readonly action: string
  readonly labelKey: string
}
export interface OperationSurface {
  readonly command?: CommandSurface
  readonly tool?: ToolSurface
  readonly route?: RouteSurface
  readonly ui?: UiSurface
}

export interface OperationDefinition<Context, Input, Output> {
  readonly id: OperationId
  readonly titleKey: string
  readonly surfaces: OperationSurface
  /** Parse the leftover tokens after the group/subcommand; absent means no arguments. */
  parseCommand?(args: readonly string[], raw: string): Input
  /** Parse a platform route request; absent means no query/body arguments. */
  parseRoute?(request: RouteRequest): Input
  run(context: Context, input: Input): Promise<Output>
}

export interface RouteRequest {
  readonly method: 'GET' | 'POST'
  readonly path: string
  readonly query?: Readonly<Record<string, string | undefined>>
  readonly body?: unknown
}

export interface SurfaceProjection {
  readonly commands: readonly (CommandSurface & { readonly operation: OperationId })[]
  readonly tools: readonly (ToolSurface & { readonly operation: OperationId })[]
  readonly routes: readonly (RouteSurface & { readonly operation: OperationId })[]
  readonly ui: readonly (UiSurface & { readonly operation: OperationId })[]
  readonly fallbacks: readonly { readonly operation: OperationId; readonly command: string }[]
}

const OP_ID = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/
const TOOL_NAME = /^[a-z][a-z0-9_]*$/
const COMMAND_NAME = /^\/[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/
const ROUTE_PATH = /^\/[a-z0-9/_-]*$/
const LOCALE_KEY = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/

function assertSurface(value: boolean, message: string): void {
  if (!value) throw new Error(`operation registry: ${message}`)
}

export class OperationRegistry<Context> {
  private readonly operations = new Map<OperationId, OperationDefinition<Context, unknown, unknown>>()
  private readonly commandNames = new Map<string, OperationId>()
  private readonly toolNames = new Map<string, OperationId>()
  private readonly routes = new Map<string, OperationId>()
  private readonly uiActions = new Map<string, OperationId>()

  register<I, O>(definition: OperationDefinition<Context, I, O>): this {
    const op = definition as OperationDefinition<Context, unknown, unknown>
    assertSurface(OP_ID.test(op.id), `invalid operation id: ${op.id}`)
    assertSurface(!this.operations.has(op.id), `duplicate operation id: ${op.id}`)
    assertSurface(LOCALE_KEY.test(op.titleKey), `invalid titleKey: ${op.titleKey}`)
    const { command, tool, route, ui } = op.surfaces
    assertSurface(command !== undefined || tool !== undefined || route !== undefined || ui !== undefined,
      `operation ${op.id} has no surface`)
    if (command !== undefined) {
      assertSurface(COMMAND_NAME.test(command.name), `invalid command name: ${command.name}`)
      assertSurface(!this.commandNames.has(command.name), `duplicate command: ${command.name}`)
      this.commandNames.set(command.name, op.id)
    }
    if (tool !== undefined) {
      assertSurface(TOOL_NAME.test(tool.name), `invalid tool name: ${tool.name}`)
      assertSurface(tool.group === 'core' || tool.group === 'maintenance' || tool.group === 'telemetry' || tool.group === 'discovery',
        `invalid tool group: ${String(tool.group)}`)
      assertSurface(tool.access === undefined || tool.access === 'read' || tool.access === 'write',
        `invalid tool access: ${String(tool.access)}`)
      assertSurface(!this.toolNames.has(tool.name), `duplicate tool: ${tool.name}`)
      this.toolNames.set(tool.name, op.id)
    }
    if (route !== undefined) {
      assertSurface(ROUTE_PATH.test(route.path), `invalid route path: ${route.path}`)
      const key = `${route.method} ${route.path}`
      assertSurface(!this.routes.has(key), `duplicate route: ${key}`)
      this.routes.set(key, op.id)
    }
    if (ui !== undefined) {
      assertSurface(LOCALE_KEY.test(ui.labelKey), `invalid ui labelKey: ${ui.labelKey}`)
      const key = `${ui.panel}/${ui.action}`
      assertSurface(!this.uiActions.has(key), `duplicate ui action: ${key}`)
      this.uiActions.set(key, op.id)
    }
    this.operations.set(op.id, op)
    return this
  }

  get(id: OperationId): OperationDefinition<Context, unknown, unknown> | undefined {
    return this.operations.get(id)
  }

  list(): readonly OperationDefinition<Context, unknown, unknown>[] {
    return [...this.operations.values()].sort((a, b) => a.id.localeCompare(b.id))
  }

  project(): SurfaceProjection {
    const commands: Array<CommandSurface & { operation: OperationId }> = []
    const tools: Array<ToolSurface & { operation: OperationId }> = []
    const routes: Array<RouteSurface & { operation: OperationId }> = []
    const ui: Array<UiSurface & { operation: OperationId }> = []
    const fallbacks: Array<{ operation: OperationId; command: string }> = []
    for (const op of this.list()) {
      if (op.surfaces.command !== undefined) {
        commands.push({ ...op.surfaces.command, operation: op.id })
        if (op.surfaces.command.fallback === true) fallbacks.push({ operation: op.id, command: op.surfaces.command.name })
      }
      if (op.surfaces.tool !== undefined) tools.push({ ...op.surfaces.tool, operation: op.id })
      if (op.surfaces.route !== undefined) routes.push({ ...op.surfaces.route, operation: op.id })
      if (op.surfaces.ui !== undefined) ui.push({ ...op.surfaces.ui, operation: op.id })
    }
    return {
      commands: commands.sort((a, b) => a.name.localeCompare(b.name)),
      tools: tools.sort((a, b) => a.name.localeCompare(b.name)),
      routes: routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method)),
      ui: ui.sort((a, b) => `${a.panel}/${a.action}`.localeCompare(`${b.panel}/${b.action}`)),
      fallbacks: fallbacks.sort((a, b) => a.command.localeCompare(b.command)),
    }
  }

  /** Platform command groups: one platform command name owns a set of subcommands. */
  commandGroups(): readonly { readonly group: string; readonly subcommand: string; readonly operation: OperationId }[] {
    const out: Array<{ group: string; subcommand: string; operation: OperationId }> = []
    for (const op of this.list()) {
      const command = op.surfaces.command
      if (command === undefined) continue
      const parts = command.name.split(/\s+/)
      if (parts.length < 2 || !parts[0]?.startsWith('/')) throw new Error(`operation registry: invalid command: ${command.name}`)
      out.push({ group: parts[0].slice(1), subcommand: parts.slice(1).join(' '), operation: op.id })
    }
    return out
  }
}

function inputFingerprint(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input
  const record = input as Record<string, unknown>
  if (typeof record.opId !== 'string' || record.opId.length === 0) return input
  const digest = sha256Hex(new TextEncoder().encode(canonicalJson(record))).slice(0, 16)
  return { ...record, opId: `${record.opId}:${digest}` }
}

export function defineOperation<Context, Input, Output>(
  definition: OperationDefinition<Context, Input, Output>,
): OperationDefinition<Context, Input, Output> {
  return {
    ...definition,
    run: async (context, input) => await definition.run(context, inputFingerprint(input) as Input),
  }
}
