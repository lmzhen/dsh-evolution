/** Serializable client view model derived from the operation UI descriptors. */

import type { EvolutionRuntime } from '../runtime/runtime.ts'
import type { OperationId } from '../surface/registry.ts'

export interface ClientAction {
  readonly operation: OperationId
  readonly panel: string
  readonly action: string
  readonly labelKey: string
}

export interface ClientViewModel {
  readonly version: 1
  readonly panels: Readonly<Record<string, readonly ClientAction[]>>
}

/** Build the client-facing panel/action table; no React or transport dependency. */
export function buildClientViewModel(runtime: EvolutionRuntime): ClientViewModel {
  const panels: Record<string, ClientAction[]> = {}
  for (const entry of runtime.operations.project().ui) {
    const actions = panels[entry.panel] ?? []
    actions.push({ operation: entry.operation, panel: entry.panel, action: entry.action, labelKey: entry.labelKey })
    panels[entry.panel] = actions
  }
  for (const actions of Object.values(panels)) actions.sort((a, b) => a.action.localeCompare(b.action))
  return { version: 1, panels }
}
