// @tier fast
/**
 * G5/W7: the generated state blocks are consumed by every card, so their copy and alert semantics
 * are pinned here: a refusal keeps the host sentence verbatim, and a failed block announces itself
 * (role=alert) with the surface's fallback hint.
 */
import { describe, expect, it } from 'vitest'
import { Block, FailureBlock, failureText } from '@deepseek-ai/dsh-evolution-client-kit/generated/states'
import { FALLBACKS } from '@deepseek-ai/dsh-evolution-client-kit/generated/fallbacks'

const t = (key: string, values?: Readonly<Record<string, string | number>>): string =>
  values === undefined ? key : key + ':' + String(values['command'] ?? '')

describe('failureText: one sentence per classified kind', () => {
  it('uses the locale key for the four transport kinds and the host sentence for a refusal', () => {
    expect(failureText({ kind: 'unauthenticated', status: 401 }, t)).toBe('failureUnauthorized')
    expect(failureText({ kind: 'forbidden', status: 403 }, t)).toBe('failureForbidden')
    expect(failureText({ kind: 'unmounted', status: 404 }, t)).toBe('failureUnmounted')
    expect(failureText({ kind: 'server', status: 500 }, t)).toContain('HTTP 500')
    expect(failureText({ kind: 'refused', code: 'approval-refused', message: '宿主拒绝的原句' }, t)).toBe('宿主拒绝的原句')
  })
})

describe('Block / FailureBlock: the failed block is announced and cites the command fallback', () => {
  it('marks a fail block as role=alert and a neutral one without it', () => {
    const fail = Block({ tone: 'fail', title: 'x' }) as unknown as { props: { role?: string } }
    expect(fail.props.role).toBe('alert')
    const neutral = Block({ tone: 'neutral', title: 'x' }) as unknown as { props: { role?: string } }
    expect(neutral.props.role).toBeUndefined()
  })

  it('renders the fallback hint for an unreachable surface', () => {
    const node = FailureBlock({ failure: { kind: 'unmounted', status: 404 }, t, fallback: FALLBACKS.approval }) as unknown as {
      props: { children: unknown[] }
    }
    // The block's children are [title, hint]; the hint string carries the command table's answer.
    const serialized = JSON.stringify(node.props.children)
    expect(serialized).toContain('fallbackHint')
    expect(serialized).toContain('/evolution pending')
  })
})
