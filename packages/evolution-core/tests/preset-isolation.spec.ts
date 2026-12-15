// @tier fast
/**
 * Chat/minimal preset isolation: platform chat and minimal presets load no
 * skill loader/filesystem. Family model tools, prompt sections and background
 * review must stay off for them; a blank-session switch is seen through
 * agent-preset/selected.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { FAMILY_INACTIVE_PRESETS, installPresetIsolationGuard, isFamilyInactivePreset, isInactivePresetSession, noteSessionPreset, PRESET_ISOLATION_DENY_TOOLS, sessionPreset } from '../src/runtime/minimal-preset.ts'

describe('preset isolation', () => {
  it('treats minimal and chat as inactive and standard/ptc as active', () => {
    expect(FAMILY_INACTIVE_PRESETS).toEqual(['minimal', 'chat'])
    for (const preset of ['minimal', 'chat']) expect(isFamilyInactivePreset(preset)).toBe(true)
    for (const preset of ['standard', 'ptc', 'cordis', 'evolution', undefined, '']) expect(isFamilyInactivePreset(preset)).toBe(false)
  })

  it('reads the creation header and lets a mode switch override it', () => {
    const session = { header: { agentPreset: 'standard' } }
    expect(isInactivePresetSession(session)).toBe(false)
    const chat = { header: { agentPreset: 'chat' } }
    expect(isInactivePresetSession(chat)).toBe(true)
    noteSessionPreset(session, 'chat')
    expect(sessionPreset(session)).toBe('chat')
    expect(isInactivePresetSession(session)).toBe(true)
    noteSessionPreset(session, 'standard')
    expect(isInactivePresetSession(session)).toBe(false)
  })

  it('restricts family tools for a chat agent and releases the restriction on a preset switch', async () => {
    const ctx = new Context()
    const restricted: string[][] = []
    const released: string[] = []
    const agent = {
      id: 'agent-chat',
      session: { id: 's-chat', header: { agentPreset: 'chat' } },
      ctx: {
        tools: {
          get: (name: string) => PRESET_ISOLATION_DENY_TOOLS.includes(name as never) ? { name } : undefined,
          restrict: (filter: { deny: readonly string[] }) => {
            restricted.push([...filter.deny])
            return () => { released.push('released') }
          },
        },
      },
    }
    ctx.provide('agents', { get: (id: unknown) => id === agent.id || id === agent.session.id ? agent : undefined })
    installPresetIsolationGuard(ctx)
    await new Promise(resolve => setTimeout(resolve, 0))
    await ctx.emit('agent/created', { agent } as never)
    expect(restricted).toHaveLength(1)
    expect(restricted[0]).toEqual([...PRESET_ISOLATION_DENY_TOOLS])
    expect(isInactivePresetSession(agent.session)).toBe(true)
    agent.session.header.agentPreset = 'minimal'
    await ctx.emit('agent-preset/selected', agent.session.id as never)
    // Still inactive: the existing restriction stays installed.
    expect(restricted).toHaveLength(1)
    agent.session.header.agentPreset = 'standard'
    await ctx.emit('agent-preset/selected', agent.session.id as never)
    expect(isInactivePresetSession(agent.session)).toBe(false)
    expect(released).toEqual(['released'])
  })
})
