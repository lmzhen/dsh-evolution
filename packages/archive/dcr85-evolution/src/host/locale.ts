/** Minimal command-surface locale dictionary; one fallback pair, no runtime locale resolution yet. */

export type CommandLocale = 'en' | 'zh'

type MessageKey =
  | 'noSkills' | 'noSkill' | 'noRuns' | 'latest' | 'runs'
  | 'queueEmpty' | 'noCuration' | 'noActivity' | 'noMemory' | 'noUsage' | 'noDiscovery'

const EN: Record<MessageKey, string> = {
  noSkills: 'No skills.',
  noSkill: 'No skill.',
  noRuns: 'No merge runs.',
  latest: 'Latest: {id} {state} ({kind})',
  runs: 'Runs: {count}',
  queueEmpty: 'Queue is empty.',
  noCuration: 'No curation items.',
  noActivity: 'No activity.',
  noMemory: 'No memory documents.',
  noUsage: 'No usage records.',
  noDiscovery: 'No discovery sessions.',
}

const ZH: Record<MessageKey, string> = {
  noSkills: '暂无技能。',
  noSkill: '未找到技能。',
  noRuns: '暂无合并运行。',
  latest: '最新：{id} {state}（{kind}）',
  runs: '运行数：{count}',
  queueEmpty: '队列为空。',
  noCuration: '暂无待审项。',
  noActivity: '暂无活动。',
  noMemory: '暂无记忆文档。',
  noUsage: '暂无用量记录。',
  noDiscovery: '暂无发现会话。',
}

export function t(locale: CommandLocale, key: MessageKey, values: Record<string, string | number> = {}): string {
  const template = (locale === 'zh' ? ZH : EN)[key]
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = values[name]
    return value === undefined ? `{${name}}` : String(value)
  })
}
