/** Platform command adapter: one command group + subcommand router over the operation table. */

import { StoreFailure } from '../kernel/index.ts'
import type { OperationId } from './registry.ts'
import { OperationRegistry } from './registry.ts'

interface CommandEntry {
  readonly operation: OperationId
  readonly tokens: readonly string[]
}

export class CommandRouter<Context> {
  private readonly groups = new Map<string, CommandEntry[]>()

  constructor(
    private readonly registry: OperationRegistry<Context>,
    private readonly invoke: (operation: OperationId, input: unknown) => Promise<unknown>,
  ) {
    for (const entry of registry.commandGroups()) {
      const list = this.groups.get(entry.group) ?? []
      list.push({ operation: entry.operation, tokens: entry.subcommand.split(/\s+/) })
      this.groups.set(entry.group, list)
    }
    for (const list of this.groups.values()) list.sort((a, b) => b.tokens.length - a.tokens.length)
  }

  /** Match the platform command's rawInput and execute the owning operation. */
  async dispatch(group: string, rawInput: string): Promise<{ readonly operation: OperationId; readonly result: unknown }> {
    const entries = this.groups.get(group)
    if (entries === undefined) throw new StoreFailure('store-invalid-value', 'user', `unknown command group: ${group}`)
    const tokens = rawInput.trim().length === 0 ? [] : rawInput.trim().split(/\s+/)
    const match = entries.find(entry => entry.tokens.every((token, index) => tokens[index] === token))
    if (match === undefined) {
      throw new StoreFailure('store-invalid-value', 'user', `unknown subcommand: ${group} ${rawInput}`.trim())
    }
    const args = tokens.slice(match.tokens.length)
    const operation = this.registry.get(match.operation)
    if (operation === undefined) throw new StoreFailure('store-invalid-value', 'bug', `operation missing from router: ${match.operation}`)
    const input = operation.parseCommand === undefined
      ? (args.length === 0 ? {} : this.extraArgs(group, rawInput))
      : operation.parseCommand(args, rawInput)
    return { operation: match.operation, result: await this.invoke(match.operation, input) }
  }

  private extraArgs(group: string, rawInput: string): never {
    throw new StoreFailure('store-invalid-value', 'user', `command takes no arguments: ${group} ${rawInput}`.trim())
  }
}
