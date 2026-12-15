/**
 * The human-question implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { UserQuestionService } from '@deepseek-ai/dsh-user-questions'
import type { UserQuestionsPort } from './contract/index.ts'

export type { AskedQuestions, UserQuestion, UserQuestionOption, UserQuestionsPort } from './contract/index.ts'

/** Resolve the user-questions port; undefined means the host has no such service. */
export function userQuestionsPort(ctx: Context): UserQuestionsPort | undefined {
  // platform-declaration anchor: userQuestions is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('userQuestions') as Partial<UserQuestionService> | undefined
  if (service === undefined || typeof service.ask !== 'function') return undefined
  const ask = service.ask.bind(service)
  return { ask: (request) => ask(request as unknown as Parameters<UserQuestionService['ask']>[0]) }
}
