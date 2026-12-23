/**
 * Pure reading-model helpers for skill Markdown previews. No React and no runtime platform import:
 * flat `node --test` can import this module directly. The platform type import is erased at runtime.
 */
import { locateFrontmatterBlock, stripBom } from '../../../shared/frontmatter-locate.ts'
import type { BodyView } from '../../../shared/contract.ts'
import type { Translate } from '../../i18n/index.ts'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'

export type DisplayBodyKind = 'render' | 'empty' | 'frontmatter-only' | 'malformed-frontmatter'
export type PreviewPairKind = 'same-static' | 'same-partial' | 'compare'
export type BodyMode = 'source' | 'preview'
export type DiffMode = 'source' | 'compare'

export const DEFAULT_BODY_MODE: BodyMode = 'preview'
export const DEFAULT_DIFF_MODE: DiffMode = 'source'

/**
 * Decide whether a server `BodyView.display` may go to the platform Markdown renderer.
 * `displayBodyText` returns raw text when frontmatter is missing, malformed, unclosed, empty-bodied or
 * cut by the server's character bound; every such YAML-looking prefix is kept out of the renderer.
 */
export function classifyDisplayBody(display: string): DisplayBodyKind {
  if (display.trim() === '') return 'empty'
  const block = locateFrontmatterBlock(display)
  if (block !== null && block.body.trim() === '') return 'frontmatter-only'
  if (block === null && stripBom(display).trimStart().startsWith('---')) return 'malformed-frontmatter'
  return 'render'
}

/** Both sides render the exact same preview: distinguish fully-shown equality from partial equality. */
export function classifyPreviewPair(oldBody: BodyView, newBody: BodyView): PreviewPairKind {
  if (oldBody.display !== newBody.display) return 'compare'
  if (!oldBody.truncated && !newBody.truncated) return 'same-static'
  return 'same-partial'
}

/** Stable labels object for the platform MarkdownText; callers memoize by `t` (language). */
export function buildMarkdownLabels(t: Translate): MarkdownLabels {
  return {
    code: {
      copyLabel: t('markdown.copy'),
      copiedLabel: t('markdown.copied'),
      toolbarLabels: { codeLabel: t('markdown.code'), wrapLabel: t('markdown.wrap'), unwrapLabel: t('markdown.unwrap') },
    },
    footnotes: t('markdown.footnotes'),
  }
}
