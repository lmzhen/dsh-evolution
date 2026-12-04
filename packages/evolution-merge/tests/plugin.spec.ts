// @tier pre-tag
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { apply } from '../src/index.ts'

it('passes the production merge_stage allow-list to the runtime', () => {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  expect(source).toContain("allow: ['merge_stage']")
})

it('mounts routes and merge_stage, without the removed /merge alias, with a minimal host context', async () => {
  const home = await tempRoot('dsh-merge-plugin-')
  const io = nodeEvolutionIo()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const routes: Array<{ path: string; fetch: (request: Request) => Promise<Response> }> = []
  const commands: unknown[] = []
  const tools: unknown[] = []
  const provided = new Map<string, unknown>()
  const scope = {
    get(name: string) {
      if (name === 'evolutionIo') return { provider: () => io }
      if (name === 'evolutionPlatform') {
        return {
          ports: {
            connection: {
              allowsRemoteAuthorities: false,
              register: (route: { path: string; fetch: (request: Request) => Promise<Response> }) => {
                routes.push(route)
                return async () => {}
              },
            },
          },
        }
      }
      if (name === 'commands') return { register: (definition: unknown) => { commands.push(definition); return () => {} } }
      if (name === 'tools') return { register: (definition: unknown) => { tools.push(definition); return () => {} } }
      return undefined
    },
    effect(run: () => () => void) { run() },
    logger: { warn: () => {} },
    emit: () => {},
    on: () => () => {},
  }
  const ctx = {
    inject(names: string[], run: (value: typeof scope & { connection?: unknown }) => void) {
      if (names.includes('connection')) {
        const connection = {
          fetch: {
            register: (route: { path: string; fetch: (request: Request) => Promise<Response> }) => {
              routes.push(route)
              return async () => {}
            },
          },
        }
        run({ ...scope, connection })
        return
      }
      if (names.includes('settings')) return
      run(scope)
    },
    effect(run: () => () => void) { run() },
    logger: { warn: () => {} },
    emit: () => {},
    on: () => () => {},
    fiber: {},
    get: (name: string) => scope.get(name),
    provide: (name: string, value: unknown) => { provided.set(name, value) },
  }
  try {
    apply(ctx as never, {})
    expect(routes.map(route => route.path).sort()).toEqual([
      '/api/dsh-evolution/merge/body', '/api/dsh-evolution/merge/decision', '/api/dsh-evolution/merge/history', '/api/dsh-evolution/merge/rows', '/api/dsh-evolution/merge/view',
    ])
    expect(commands).toHaveLength(0)
    expect(tools).toHaveLength(1)
    expect(tools[0]).toMatchObject({ name: 'merge_stage' })
    const service = provided.get('evolutionMerge') as { run?: unknown; doctorFact?: unknown } | undefined
    expect(typeof service?.run).toBe('function')
    expect(typeof service?.doctorFact).toBe('function')
    expect(await (service?.doctorFact as (() => unknown) | undefined)?.()).toMatchObject({ status: expect.stringMatching(/^(ok|warn|fail|unknown)$/), detail: expect.any(String) })
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})
