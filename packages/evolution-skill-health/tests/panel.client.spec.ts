// @tier pre-tag
// @vitest-environment jsdom
/**
 * R2-08: the skill-health panel is RENDERED. The host route is the only reader; the
 * panel must read once, keep the seed until `loaded`, ignore a late answer after a newer
 * read, and never flash the loading note over rows it already has.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { SkillHealthPanel, type HealthFace } from '../src/client/Panel.ts'
import type { HealthOutcome } from '../src/client/api.ts'

afterEach(cleanup)

const row = (name: string) => ({ name, verdict: 'healthy' as const, findings: [], dims: { bodyChars: 1, supportFiles: 0 } })

function face(loadRows: () => Promise<HealthOutcome>, loaded = false): HealthFace {
  return { rows: [], truncated: false, t: key => key, loadRows, loaded }
}

describe('skill-health panel reads', () => {
  it('reads once on first render, not again when the parent rebuilds the face', async () => {
    const loadRows = vi.fn(async () => ({ ok: true as const, payload: { rows: [row('alpha')], truncated: false } }))
    const initial = face(loadRows)
    const view = render(createElement(SkillHealthPanel, initial))
    await waitFor(() => { expect(loadRows).toHaveBeenCalledTimes(1) })
    view.rerender(createElement(SkillHealthPanel, { ...initial, rows: [row('seed')] }))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(loadRows).toHaveBeenCalledTimes(1)
    expect(screen.getByText('alpha')).toBeTruthy()
  })

  it('keeps the loading note and hides the verdict cards until the first answer is loaded', async () => {
    let resolve: ((outcome: HealthOutcome) => void) | undefined
    const loadRows = () => new Promise<HealthOutcome>((done) => { resolve = done })
    render(createElement(SkillHealthPanel, face(loadRows)))
    expect(document.querySelector('[data-role="stats"]')).toBeNull()
    expect(screen.getByText('loading')).toBeTruthy()
    await act(async () => { resolve?.({ ok: true, payload: { rows: [row('alpha')], truncated: false } }) })
    await waitFor(() => { expect(document.querySelector('[data-role="stats"]')).not.toBeNull() })
    expect(screen.queryByText('loading')).toBeNull()
  })

  it('a refresh answer replaces the first read instead of appending or being ignored', async () => {
    const loadRows = vi.fn()
      .mockResolvedValueOnce({ ok: true as const, payload: { rows: [row('first')], truncated: false } })
      .mockResolvedValueOnce({ ok: true as const, payload: { rows: [row('second')], truncated: false } })
    render(createElement(SkillHealthPanel, face(loadRows)))
    await waitFor(() => { expect(screen.getByText('first')).toBeTruthy() })
    fireEvent.click(document.querySelector('[data-role="refresh"]') as Element)
    await waitFor(() => { expect(screen.getByText('second')).toBeTruthy() })
    expect(screen.queryByText('first')).toBeNull()
    expect(loadRows).toHaveBeenCalledTimes(2)
  })
})
