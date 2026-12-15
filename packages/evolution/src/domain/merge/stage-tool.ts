/**
 * Model-facing `merge_stage` tool definition (13 C1 / 04 stage-tool.ts semantics).
 *
 * The tool is registered by the merge row through `tools.register` (rows cannot import the
 * platform package, so this is a raw ToolDefinition-shaped object: name/description/parameters
 * JSON schema/output {schema, render}/execute). All policy stays in `applyStageOp`: only the
 * bound authoring child, only the author phase for writes, paths stay under the stage.
 */
import {
  applyStageOp,
  type MergeStageRegistry,
  type StagePhase,
  type StageToolFailure,
  type StageToolOp,
  type StageToolResult,
} from './stage.ts'

export const MERGE_STAGE_TOOL_NAME = 'merge_stage'

export const MERGE_STAGE_TOOL_DESCRIPTION =
  'Read source copies and write the merged skill into the staging area. list/read use area=sources|merged plus source (for sources); write/copy paths are relative to merged/<target> (for example path=SKILL.md, from=SKILL.md, to=references/x.md). Write/copy are only allowed in the author phase.'

/** Raw JSON-schema property node accepted by the platform tools service. */
export interface MergeStageToolProperty {
  type: 'string'
  enum?: readonly string[]
  description?: string
}

/** Structural ToolDefinition subset consumed by the platform `tools.register` (rc.2 contract). */
export interface MergeStageRawTool {
  name: string
  description: string
  parameters: {
    type: 'object'
    properties: Record<string, MergeStageToolProperty>
    required: string[]
  }
  output: {
    schema: { type: 'string' }
    render(args: unknown, value: unknown): Array<{ type: 'text'; text: string }>
  }
  execute(args: unknown, exec: unknown): Promise<string>
}

function shapeError(message: string): StageToolFailure {
  return { ok: false, code: 'bad-path', message }
}

function asRecord(args: unknown): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {}
}

/** Validate the model arguments into one typed stage operation (shape errors are `bad-path`). */
export function stageOperation(args: unknown): StageToolOp | StageToolFailure {
  const record = asRecord(args)
  const op = record.op
  if (op === 'list') {
    const area = record.area
    if (area !== 'sources' && area !== 'merged') return shapeError('list.area must be sources or merged')
    return {
      op,
      area,
      ...(typeof record.path === 'string' ? { path: record.path } : {}),
      ...(typeof record.source === 'string' ? { source: record.source } : {}),
    }
  }
  if (op === 'read') {
    const area = record.area
    if (area !== 'sources' && area !== 'merged') return shapeError('read.area must be sources or merged')
    if (typeof record.path !== 'string' || record.path === '') return shapeError('read.path is required')
    return { op, area, path: record.path, ...(typeof record.source === 'string' ? { source: record.source } : {}) }
  }
  if (op === 'write') {
    if (typeof record.path !== 'string' || record.path === '') return shapeError('write.path is required')
    if (typeof record.content !== 'string') return shapeError('write.content must be a string')
    return { op, path: record.path, content: record.content }
  }
  if (op === 'copy') {
    if (typeof record.source !== 'string' || typeof record.from !== 'string' || typeof record.to !== 'string') return shapeError('copy requires source/from/to')
    return { op, source: record.source, from: record.from, to: record.to }
  }
  return shapeError('op must be list/read/write/copy')
}

export interface CreateMergeStageToolOptions {
  registry: MergeStageRegistry
  /** Diagnostic view for an unbound caller (names/counts only). */
  diagnose?: ((exec: unknown) => unknown) | undefined
  /** Optional phase override hook; defaults to the binding's phase (author). */
  phaseOf?: ((bindingPhase: StagePhase, exec: unknown) => StagePhase) | undefined
}

/**
 * Build the registry-ready `merge_stage` tool. The result is a plain raw ToolDefinition object;
 * the row registers it through `ctx.inject(['tools'])` + `tools.register`.
 */
export function createMergeStageTool(options: CreateMergeStageToolOptions): MergeStageRawTool {
  const { registry, diagnose } = options
  return {
    name: MERGE_STAGE_TOOL_NAME,
    description: MERGE_STAGE_TOOL_DESCRIPTION,
    parameters: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['list', 'read', 'write', 'copy'], description: 'Staged file operation' },
        area: { type: 'string', enum: ['sources', 'merged'], description: 'Read area for list/read' },
        path: { type: 'string', description: 'Skill-relative path (within the chosen area)' },
        source: { type: 'string', description: 'Source name for area=sources (pair member or existing target)' },
        content: { type: 'string', description: 'Full text content for write' },
        from: { type: 'string', description: 'Source-relative path for copy' },
        to: { type: 'string', description: 'Merged-relative destination path for copy' },
      },
      required: ['op'],
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: typeof value === 'string' ? value : String(value) }],
    },
    async execute(args: unknown, exec: unknown): Promise<string> {
      const op = stageOperation(args)
      if ('ok' in op) return JSON.stringify(op satisfies StageToolResult)
      const binding = registry.resolve(exec)
      if (binding === undefined) {
        return JSON.stringify({
          ok: false,
          code: 'not-merge-child',
          message: 'merge_stage is only available to an active merge child',
          ...(diagnose === undefined ? {} : { diagnostic: diagnose(exec) }),
        } satisfies StageToolResult)
      }
      const ctx = options.phaseOf === undefined ? binding.ctx : { ...binding.ctx, phase: options.phaseOf(binding.ctx.phase, exec) }
      return JSON.stringify(applyStageOp(binding.stage, ctx, op))
    },
  }
}
