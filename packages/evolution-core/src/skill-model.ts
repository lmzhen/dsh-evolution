import type { SkillSummary } from './skill-store.ts'

export interface SkillListQuery {
  withContent?: boolean
  withFrontmatter?: boolean
  withSupport?: boolean
}

export interface SkillModelProvider {
  list(query?: SkillListQuery): Promise<SkillSummary[]>
}

/**
 * Canonical read face for skill consumers.
 *
 * This is an adapter, not a second store: the provider owns IO and summary
 * extraction. Consumers share this one list face so owner, health, panel and
 * future domain/search surfaces cannot drift on summary parsing.
 */
export class SkillModel {
  constructor(private readonly provider: SkillModelProvider) {}

  async list(query: SkillListQuery = {}): Promise<SkillSummary[]> {
    return await this.provider.list(query)
  }
}
