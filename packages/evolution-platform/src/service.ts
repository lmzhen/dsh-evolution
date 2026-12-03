/**
 * The family's host capability service: one place that resolves the platform
 * ports and reports which halves are available.
 */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { CONTRACT } from './contract/index.ts'
import type { AgentIdentity, HostPlatformPorts } from './contract/index.ts'
import { agentsPort } from './agents.ts'
import { commandsPort } from './commands.ts'
import { settingsPort } from './settings.ts'
import { profileContextPort } from './profileContext.ts'
import { pluginManagerPort, pluginInventoryPort, configEditorPort } from './platformView.ts'
import { workingDirectoryPort } from './workingDirectory.ts'
import { skillsPort } from './skills.ts'
import { storageDomainPort } from './storageDomain.ts'
import { connectionPort } from './connection.ts'
import { systemPromptPort } from './systemPrompt.ts'
import { subagentsPort } from './subagents.ts'
import { userQuestionsPort } from './userQuestions.ts'
import { presetsPort } from './presets.ts'
import { projectionPort } from './projections.ts'
import { toolsPort } from './tools.ts'
import { llmPort } from './llm.ts'
import { agentDefaultModelPort } from './agent-default-model.ts'

export type { HostPlatformPorts } from './contract/index.ts'

/** Domain service owning the host port table. */
export class EvolutionPlatform extends Service {
  static inject = []

  /** The family-facing contract generation this adapter implements. */
  readonly contract = CONTRACT

  /** One projection port per registry identity: shape/reason are instance state (API1-05). */
  private projectionCache: { readonly registry: unknown; readonly port: ReturnType<typeof projectionPort> } | undefined

  constructor(ctx: Context) {
    super(ctx, 'evolutionPlatform')
  }

  /**
   * The projection port is CACHED for one registry identity: its `shape`/`reason`
   * are the registration's outcome, and a fresh port per `ports` read made every
   * consumer see the pre-registration `unrecognised` state forever.
   * A replaced registry yields a fresh port; other ports stay uncached.
   * @returns the port, or undefined when no projection registry is mounted.
   */
  private projectionsPort(): ReturnType<typeof projectionPort> {
    // platform-declaration anchor: sessionProjections is the platform's projection registry.
    const registry = this.ctx.get('sessionProjections')
    if (this.projectionCache === undefined || this.projectionCache.registry !== registry) {
      this.projectionCache = { registry, port: projectionPort(this.ctx) }
    }
    return this.projectionCache.port
  }

  /**
   * Resolve the host ports now. Consumers read this one table; they never fall
   * back to a direct platform import (the second resolution D7 removed).
   * Deliberately uncached: `ctx.get` is the capability lifecycle.
   */
  get ports(): HostPlatformPorts {
    return {
      agents: agentsPort(this.ctx),
      connection: connectionPort(this.ctx),
      settings: settingsPort(this.ctx),
      storageDomain: storageDomainPort(this.ctx),
      workingDirectory: workingDirectoryPort(this.ctx),
      pluginManager: pluginManagerPort(this.ctx),
      pluginInventory: pluginInventoryPort(this.ctx),
      configEditor: configEditorPort(this.ctx),
      profileContext: profileContextPort(this.ctx),
      skills: skillsPort(this.ctx),
      commands: commandsPort(this.ctx),
      systemPrompt: systemPromptPort(this.ctx),
      subagents: subagentsPort(this.ctx),
      userQuestions: userQuestionsPort(this.ctx),
      projections: this.projectionsPort(),
      llm: llmPort(this.ctx),
      agentDefaultModel: agentDefaultModelPort(this.ctx),
      tools: toolsPort(this.ctx),
      presets: presetsPort(this.ctx),
    }
  }

  /** Whether an exact live root agent is available for this id. */
  isRootAgent(agent: AgentIdentity): boolean {
    return this.ports.agents?.isRoot(agent) === true
  }
}
