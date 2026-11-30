/**
 * Browser half: one settings section for the product. The host owns commands,
 * tools and routes; the client only renders the product presence and version.
 */

import { createElement, type ReactNode } from 'react'

interface SlotsLike {
  inject(name: string, callback: () => Generator<unknown, void, unknown>): unknown
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
}

interface ClientContextLike {
  slots: SlotsLike
}

export const inject = ['slots']

export function apply(ctx: ClientContextLike): void {
  const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language)
  const title = zh ? '自我进化' : 'Evolution'
  const body = zh
    ? '技能、合并、整理、记忆与活动由 evolution host 插件管理。'
    : 'Skills, merge, curation, memory and activity are managed by the evolution host plugin.'
  ctx.slots.inject('settings.section', function* () {
    yield ctx.slots.register({
      name: 'settings.section',
      id: 'evolution',
      order: 25,
      label: () => title,
    }, ((_props: { close?: () => void }): ReactNode => createElement('div', {
      'data-role': 'evolution-settings',
    }, createElement('h2', { style: { margin: '0 0 12px', fontSize: '18px' } }, title),
    createElement('p', { style: { margin: 0, lineHeight: 1.6 } }, body))) as unknown as (props: never) => unknown)
  })
}
