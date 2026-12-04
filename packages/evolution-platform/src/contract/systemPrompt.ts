/**
 * The system-prompt half of the family's platform contract.
 */
import type { PromptContext, PromptSection } from '@deepseek-ai/dsh-system-prompt'

export interface SystemPromptPort {
  section(section: PromptSection): () => void
  variable(name: string, provider: (context: unknown) => string | undefined): () => void
  context?(context: PromptContext): () => void
  /** Assemble one scope's sections (PTC channel). Absent when the host lacks it. */
  assemble?(context: unknown): Promise<{ readonly sections: readonly { readonly name: string; readonly text: string }[] }>
}
