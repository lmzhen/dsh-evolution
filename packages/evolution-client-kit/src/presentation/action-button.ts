/**
 * T1-08: the one presentation-action button. Decision cards and empty states
 * had two near-verbatim copies; the only differences are the data-role prefix
 * and whether busy state is exposed.
 */
import { createElement, type ReactNode } from 'react'
import type { PresentationAction } from './types.ts'

/**
 * Render one action as a button.
 * @param action - label, id, attributes and select handler.
 * @param role - primary or secondary.
 * @param prefix - data-role prefix (`decision` / `empty`).
 * @param ariaBusy - expose `aria-busy` while the action is busy.
 * @returns the button element.
 */
export function presentationActionButton(action: PresentationAction, role: 'primary' | 'secondary', prefix: string, ariaBusy = false): ReactNode {
  return createElement('button', {
    key: action.id,
    type: 'button',
    'data-role': prefix + '-' + role,
    'data-action': action.id,
    ...ariaBusy ? { 'aria-busy': action.busy === true ? 'true' : undefined } : {},
    ...(action.attributes ?? {}),
    disabled: action.disabled === true || action.busy === true,
    title: action.title ?? action.label,
    onClick: () => { if (action.disabled !== true && action.busy !== true) void action.onSelect() },
  }, action.label)
}
