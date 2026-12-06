/**
 * Platform-provided runtime helper values.
 *
 * These are the only host values feature packages may receive from the
 * adapter besides the port functions. Kept separate from `./ports` so a
 * composition-time import of a port does not load the host runtime.
 */
export { defineTool } from '@deepseek-ai/dsh-tools'
export { scopeOf } from '@deepseek-ai/dsh-scope'
export { defineDomain, domainTable, DomainError } from '@deepseek-ai/dsh-storage-domain'
export { escapeText } from '@deepseek-ai/dsh-skill'
export { BlockAssembler, createDeveloperMessage, createToolResultMessage, createUserMessage } from '@deepseek-ai/dsh-llm'
export { SessionId } from '@deepseek-ai/dsh-session'
export { withFileLock } from '@deepseek-ai/dsh-atomic-write'
