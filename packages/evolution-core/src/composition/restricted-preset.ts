// Build one restricted preset DEFINITION by cloning the live parent preset rows and appending the
// single restrictor row. The parent rows are read through agentPresets.readDocument (the Loader's
// own YAML dialect), so the child keeps every base row the parent had.
import { parse as parseYaml, type ScalarTag } from 'yaml'
import type { PresetDocument, PresetsPort } from '@deepseek-ai/dsh-evolution-platform/contract'
import { errorText } from '../errors.ts'

// The Loader's entry-list YAML dialect: YAML 1.2 core schema plus one `!!js`
// scalar tag whose node keeps the source text for activation-time evaluation.
// It is DEFINED here rather than imported from the platform's include package:
// the family library has to load in a tree where only the family libs are built
// (the CI overlay runs family tests against platform sources), and the two
// definitions must round-trip the same documents.
const JsExpr: ScalarTag = {
  tag: 'tag:yaml.org,2002:js',
  resolve: (value: string) => ({ __jsExpr: value }),
}
export const entryListTags: ScalarTag[] = [JsExpr]
import {
  RESTRICTED_PRESET_DISPLAY,
  RESTRICTED_TOOLS_ROW_ID,
  RESTRICTOR_MODULE,
  restrictedPresetId,
  normalizeAllow,
  type RestrictedPresetKind,
} from './preset-ids.ts'

export type { PresetDocument } from '@deepseek-ai/dsh-evolution-platform/contract'

/** The preset-registry surface restricted composition needs (platform port, no shadow). */
export type PresetRegistryPort = Pick<PresetsPort, 'readDocument' | 'register'>

export interface RestrictedPresetDefinition {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly order: number
  readonly plugins: readonly unknown[]
}

export interface RestrictedPresetRequest {
  readonly kind: RestrictedPresetKind
  readonly parentPresetId: string
  readonly allow: readonly string[]
  /** Concrete registration id; absent derives the public base id (definition-only use). */
  readonly presetId?: string
}

export type RestrictedPresetState =
  | { readonly kind: 'ready'; readonly presetId: string; readonly parentPresetId: string; readonly allow: readonly string[] }
  | { readonly kind: 'failed'; readonly code: 'E-324'; readonly reason: string }


export function parsePresetRows(content: string): readonly unknown[] {
  let parsed: unknown
  try {
    parsed = parseYaml(content, { schema: 'core', customTags: entryListTags })
  } catch (error) {
    throw new Error(errorText('e-324-restricted-preset-unavailable', { a1: 'parent preset composition is not valid YAML: ' + (error instanceof Error ? error.message : String(error)) }))
  }
  if (!Array.isArray(parsed)) throw new Error(errorText('e-324-restricted-preset-unavailable', { a1: 'parent preset composition is not a top-level list' }))
  return parsed as readonly unknown[]
}

export function composeRestrictedPresetDefinition(
  source: PresetDocument,
  req: RestrictedPresetRequest,
): RestrictedPresetDefinition {
  const allow = normalizeAllow(req.allow)
  if (allow.length === 0) throw new Error(errorText('e-324-restricted-preset-unavailable', { a1: 'restricted preset needs a non-empty allow set' }))
  const rows = parsePresetRows(source.content)
  const display = RESTRICTED_PRESET_DISPLAY[req.kind]
  const id = req.presetId ?? restrictedPresetId(req.kind)
  const restrictorRow = { id: RESTRICTED_TOOLS_ROW_ID, name: RESTRICTOR_MODULE, config: { allow, presetId: id } }
  return {
    id,
    name: display.name,
    description: display.description,
    order: display.order,
    plugins: [...rows, restrictorRow],
  }
}
