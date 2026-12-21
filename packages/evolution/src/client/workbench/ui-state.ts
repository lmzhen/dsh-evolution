import type { WorkbenchViewId } from '../platform/context.ts'
import type { MergeQueue } from '../core/cursor.ts'
import type { CuratorRunResult } from '../models/curator.ts'

export type { WorkbenchViewId, MergeQueue }
export type SkillFilter = 'all' | 'attention' | 'pinned' | 'archived'
export type HealthFilter = 'all' | 'attention' | 'unreadable' | 'healthy'
export type DiagnosticsTab = 'run' | 'doctor' | 'params'
export interface FocusRequest {
  readonly seq: number
  readonly target: 'page' | 'skillDetail'
  readonly view: WorkbenchViewId
}
export interface WorkbenchUiState {
  readonly shell: {
    readonly view: WorkbenchViewId
    readonly explicitChoice: boolean
    readonly landingSettled: boolean
    readonly helpOpen: boolean
    readonly focusRequest: FocusRequest | null
  }
  readonly examples: { readonly overview: boolean; readonly skills: boolean; readonly health: boolean }
  readonly skills: {
    readonly query: string
    readonly filter: SkillFilter
    readonly selected: string | null
    readonly detailOpen: boolean
    readonly limit: number
    readonly openVersion: { readonly v: number; readonly mode: 'diff' | 'body' } | null
  }
  readonly memory: { readonly kind: 'memory' | 'user' }
  readonly approval: { readonly filter: 'all' | 'expired'; readonly limit: number; readonly openPreviewId: string | null }
  readonly merge: {
    readonly queue: MergeQueue
    readonly expiredOnly: boolean
    readonly openRowId: string | null
    readonly pairOpen: boolean
    readonly excerptExpanded: boolean
    readonly historyOpen: boolean
  }
  readonly curator: {
    readonly runResult: CuratorRunResult | null
    readonly suppressTarget: string | null
    readonly suppressReason: string
  }
  readonly maintenance: { readonly handoffPrompt: string; readonly signalsExpanded: boolean }
  readonly health: { readonly filter: HealthFilter; readonly query: string; readonly signalsExpanded: boolean }
  readonly diagnostics: { readonly tab: DiagnosticsTab; readonly paramGroup: string; readonly rawOpen: boolean }
  readonly settings: { readonly openCards: readonly string[] }
}
export const INITIAL_UI_STATE: WorkbenchUiState = {
  shell: { view: 'overview', explicitChoice: false, landingSettled: false, helpOpen: false, focusRequest: null },
  examples: { overview: false, skills: false, health: false },
  skills: { query: '', filter: 'all', selected: null, detailOpen: false, limit: 20, openVersion: null },
  memory: { kind: 'memory' },
  approval: { filter: 'all', limit: 15, openPreviewId: null },
  merge: { queue: 'pending', expiredOnly: false, openRowId: null, pairOpen: true, excerptExpanded: false, historyOpen: false },
  curator: { runResult: null, suppressTarget: null, suppressReason: '' },
  maintenance: { handoffPrompt: '', signalsExpanded: false },
  health: { filter: 'all', query: '', signalsExpanded: false },
  diagnostics: { tab: 'run', paramGroup: '', rawOpen: false },
  settings: { openCards: [] },
}
export interface UiStore {
  getState(): WorkbenchUiState
  subscribe(listener: () => void): () => void
  patch<K extends keyof WorkbenchUiState>(slice: K, patch: Partial<WorkbenchUiState[K]>): void
}
export function createUiStore(initial: WorkbenchUiState = INITIAL_UI_STATE): UiStore {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    patch: (slice, patch) => {
      const prev = state[slice] as Record<string, unknown>
      const nextPatch = patch as Record<string, unknown>
      if (Object.keys(nextPatch).every((k) => prev[k] === nextPatch[k])) return
      state = { ...state, [slice]: { ...prev, ...nextPatch } } as WorkbenchUiState
      for (const listener of [...listeners]) listener()
    },
  }
}
