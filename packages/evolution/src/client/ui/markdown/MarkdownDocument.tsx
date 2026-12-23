import type { ReactNode } from 'react'
import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ErrorBoundary } from '../primitives/ErrorBoundary.tsx'

/**
 * The one runtime seam onto the platform's untrusted-Markdown renderer. Read-only skill documents use
 * the full `body` typography (headings, highlighted code, links); raw HTML is shown literally, never
 * executed. A deterministic render failure falls back to the exact text instead of a blank surface.
 */
export function MarkdownDocument(props: { readonly text: string; readonly labels: MarkdownLabels; readonly fallbackNotice: string }): ReactNode {
  const { text, labels, fallbackNotice } = props
  return (
    <div className="evo-md">
      <ErrorBoundary key={text} fallback={() => (
        <div role="status">
          <p className="evo-notice warn">{fallbackNotice}</p>
          <pre className="evo-codeblock">{text}</pre>
        </div>
      )}>
        <MarkdownText text={text} labels={labels} variant="body" streaming={false} omitHtml={false} textInteractionSource={false} />
      </ErrorBoundary>
    </div>
  )
}
