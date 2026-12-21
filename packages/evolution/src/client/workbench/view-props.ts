import type { WorkbenchViewId } from '../platform/context.ts'
import type { FocusRequest } from './ui-state.ts'

export interface ViewProps {
  readonly openView: (view: WorkbenchViewId, opts?: { readonly focusHeading?: boolean; readonly resetSkills?: boolean }) => void
  readonly openSkill: (name: string) => void
  readonly clearFocus: (seq: number) => void
  readonly focusRequest: FocusRequest | null
}
