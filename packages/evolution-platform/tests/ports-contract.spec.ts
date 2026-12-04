// @tier fast
/** API1-04: every high-risk port gets the same three-case contract: service absent,
 * method absent (loud where the caller depends on it), and a normal passthrough
 * that keeps `this` bound. */
import { describe, expect, it } from 'vitest'
import { agentsPort } from '../src/agents.ts'
import { skillsPort } from '../src/skills.ts'
import { systemPromptPort } from '../src/systemPrompt.ts'
import { connectionPort } from '../src/connection.ts'
import { presetsPort } from '../src/presets.ts'
import { llmPort, modelRoute } from '../src/llm.ts'
import { projectionPort } from '../src/projections.ts'

function ctxOf(services: Record<string, unknown>) {
  return { get: (name: string) => services[name] } as never
}

describe('platform ports contract', () => {
  it('agents: absent service -> undefined; invalid entries are filtered; isRoot compares identity', () => {
    expect(agentsPort(ctxOf({}))).toBeUndefined()
    const agent = { id: 'a1', session: { header: { origin: 'foreground' } } }
    const port = agentsPort(ctxOf({ agents: { get: (id: string) => id === 'a1' ? agent : undefined, list: () => [agent, { nope: true }] } }))!
    expect(port.get('a1')).toBe(agent)
    expect(port.list()).toEqual([agent])
    expect(port.isRoot(agent)).toBe(true)
    expect(port.isRoot({ ...agent })).toBe(false)
  })

  it('skills: absent service or missing list -> undefined; list keeps the service receiver', async () => {
    expect(skillsPort(ctxOf({}))).toBeUndefined()
    expect(skillsPort(ctxOf({ skills: {} }))).toBeUndefined()
    const service = {
      prefix: 'ok',
      async list() { return [{ name: 'a' }, { name: 'b' }] },
    }
    const port = skillsPort(ctxOf({ skills: service }))!
    expect((await port.list()).map(entry => entry.name)).toEqual(['a', 'b'])
  })

  it('system prompt: absent or incomplete service -> undefined; section/variable pass through', () => {
    expect(systemPromptPort(ctxOf({}))).toBeUndefined()
    expect(systemPromptPort(ctxOf({ systemPrompt: { section: () => () => {} } }))).toBeUndefined()
    const seen: string[] = []
    const port = systemPromptPort(ctxOf({ systemPrompt: {
      section: () => { seen.push('section'); return () => {} },
      variable: () => { seen.push('variable'); return () => {} },
    } }))!
    port.section({} as never)
    port.variable('x', () => undefined)
    expect(seen).toEqual(['section', 'variable'])
  })

  it('connection: absent service -> undefined; missing fetch.register throws the documented error', () => {
    expect(connectionPort(ctxOf({}))).toBeUndefined()
    const port = connectionPort(ctxOf({ connection: { allowsRemoteAuthorities: true } }))!
    expect(port.allowsRemoteAuthorities).toBe(true)
    expect(() => port.register({} as never)).toThrow(/connection\.fetch\.register\(\) is required/)
  })

  it('presets: absent service -> undefined; a missing required method throws when used', () => {
    expect(presetsPort(ctxOf({}))).toBeUndefined()
    const port = presetsPort(ctxOf({ agentPresets: {} }))!
    expect(() => port.readDocument('p')).toThrow(/no readDocument/)
    expect(() => port.register({} as never)).toThrow(/no register/)
    expect(() => port.resolve()).toThrow(/no resolve/)
  })

  it('projection: absent registry -> undefined; a non-handle answer reports unrecognised', async () => {
    expect(projectionPort(ctxOf({}))).toBeUndefined()
    const port = projectionPort(ctxOf({ sessionProjections: { register: async () => undefined } }))!
    await port.register({} as never)
    expect(port.shape).toBe('unrecognised')
    expect(port.reason).toContain('without a projection handle')
  })

  it('llm: absent service -> undefined; missing stream fails typed; max-tokens is not a success', async () => {
    expect(llmPort(ctxOf({}))).toBeUndefined()
    const noStream = llmPort(ctxOf({ llm: {} }))!
    await expect(async () => { for await (const _ of noStream.stream({} as never)) void _ }).rejects.toMatchObject({ kind: 'transport' })
    const truncated = llmPort(ctxOf({ llm: { async *stream() { yield { type: 'finish', reason: { kind: 'max-tokens' } } } } }))!
    await expect(truncated.completeText({} as never)).rejects.toMatchObject({ kind: 'max-tokens' })
  })

  it('modelRoute falls back agent -> session view -> deployment default', () => {
    const deployed = { currentSelection: () => ({ provider: 'p', model: 'default' }) }
    expect(modelRoute(ctxOf({ agentDefaultModel: deployed }))).toEqual({ provider: 'p', model: 'default' })
    const session = {}
    const registry = { snapshot: () => ({ values: { modelSelection: { next: { provider: 'p', model: 'next' } } } }) }
    expect(modelRoute(ctxOf({ sessionProjections: registry }), undefined, session)).toEqual({ provider: 'p', model: 'next' })
    const agent = { model: { current: () => ({ provider: 'p', model: 'owned' }) } }
    expect(modelRoute(ctxOf({}), agent, session)).toEqual({ provider: 'p', model: 'owned' })
  })
})
