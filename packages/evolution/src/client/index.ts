/**
 * Browser half: one settings section listing the product's skills. The host
 * owns commands, tools and routes; this panel only reads the public route.
 */

import { createElement, useEffect, useState, type ReactNode } from 'react'

interface SlotsLike {
  inject(name: string, callback: () => Generator<unknown, void, unknown>): unknown
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
}

interface ClientContextLike {
  slots: SlotsLike
}

interface SkillRow {
  readonly name: string
  readonly description?: string
  readonly revision?: number
}

export const inject = ['slots']

const copy = (zh: boolean): { title: string; body: string; note: string; loading: string; empty: string; refresh: string; failed: string } => ({
  title: zh ? '自我进化' : 'Evolution',
  body: zh ? '技能、合并、整理、记忆与活动由 evolution host 插件管理。' : 'Skills, merge, curation, memory and activity are managed by the evolution host plugin.',
  note: zh ? '安装后会注册技能、合并、整理、记忆、活动工具，并写入 profile home 下的 dsh-evolution；不要与旧版 evolution family 同时挂载。' : 'Installs skill, merge, curation, memory and activity tools and writes dsh-evolution under the profile home; do not mount the legacy evolution family at the same time.',
  loading: zh ? '加载中…' : 'Loading…',
  empty: zh ? '还没有技能。' : 'No skills yet.',
  refresh: zh ? '刷新' : 'Refresh',
  failed: zh ? '读取失败' : 'Failed to load',
})

function EvolutionPanel(): ReactNode {
  const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language)
  const text = copy(zh)
  const [skills, setSkills] = useState<readonly SkillRow[] | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const load = (): void => {
    setError(undefined)
    void fetch('/api/dsh-evolution/skills', { credentials: 'same-origin' })
      .then(async response => {
        if (!response.ok) throw new Error(`${text.failed} (${response.status})`)
        return await response.json() as { skills?: readonly SkillRow[] }
      })
      .then(payload => setSkills(payload.skills ?? []))
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
  }
  useEffect(load, [])
  return createElement('div', { 'data-role': 'evolution-settings' },
    createElement('h2', { style: { margin: '0 0 12px', fontSize: '18px' } }, text.title),
    createElement('p', { style: { margin: '0 0 16px', lineHeight: 1.6 } }, text.body),
    createElement('p', { style: { margin: '0 0 16px', color: '#667085', lineHeight: 1.6, fontSize: '13px' } }, text.note),
    createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' } },
      createElement('strong', null, zh ? '技能' : 'Skills'),
      createElement('button', {
        type: 'button',
        onClick: load,
        style: { padding: '2px 10px', borderRadius: '6px', border: '1px solid #d0d5dd', background: 'transparent', cursor: 'pointer' },
      }, text.refresh)),
    error !== undefined
      ? createElement('p', { style: { color: '#b42318', margin: 0 } }, error)
      : skills === undefined
        ? createElement('p', { style: { color: '#667085', margin: 0 } }, text.loading)
        : skills.length === 0
          ? createElement('p', { style: { color: '#667085', margin: 0 } }, text.empty)
          : createElement('ul', { style: { margin: 0, paddingLeft: '20px', lineHeight: 1.8 } },
            skills.map(skill => createElement('li', { key: skill.name },
              createElement('span', null, skill.name),
              skill.revision === undefined ? null : createElement('span', { style: { color: '#667085' } }, ` · r${skill.revision}`)))))
}

export function apply(ctx: ClientContextLike): void {
  const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language)
  ctx.slots.inject('settings.section', function* () {
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'evolution',
      order: 25,
      label: () => copy(zh).title,
    }, (() => createElement(EvolutionPanel)) as unknown as (props: never) => unknown)
  })
}
