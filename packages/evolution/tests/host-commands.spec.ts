import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'
import { registerEvolutionCommand, registerRuntimeCommand, type CommandRuntimeLike } from '../src/host/commands.ts'

class FakeCommands implements CommandRuntimeLike {
  definition: { name: string; description: string; handler: (invocation: { rawInput: string; locale?: string }) => unknown } | undefined
  register(definition: { name: string; description: string; handler: (invocation: { rawInput: string; locale?: string }) => unknown }): () => void {
    this.definition = definition
    return () => { this.definition = undefined }
  }
}

describe('host command adapter', () => {
  it('registers one evolution command and dispatches rawInput through the operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files: [{ path: 'SKILL.md', text: '# Alpha\n' }] }, { opId: 'create' })
    const commands = new FakeCommands()
    const dispose = registerRuntimeCommand(commands, runtime)
    expect(commands.definition?.name).toBe('evolution')
    const success = await commands.definition!.handler({ rawInput: 'skills list' }) as { kind: string; text: string }
    expect(success.kind).toBe('success')
    expect(success.text).toContain('alpha (rev 1)')
    const failure = await commands.definition!.handler({ rawInput: 'skills missing' }) as { kind: string; text: string }
    expect(failure.kind).toBe('error')
    expect(failure.text).toMatch(/unknown subcommand/)
    dispose()
    expect(commands.definition).toBeUndefined()
    await runtime.dispose()
  })

  it('uses the request locale over the configured default', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    const commands = new FakeCommands()
    const dispose = registerEvolutionCommand(commands, runtime.commands)
    expect(await commands.definition!.handler({ rawInput: 'skills list', locale: 'zh-CN' })).toEqual({
      kind: 'success',
      text: '暂无技能。',
    })
    expect(await commands.definition!.handler({ rawInput: 'skills list', locale: 'en' })).toEqual({
      kind: 'success',
      text: 'No skills.',
    })
    dispose()
    await runtime.dispose()
  })
})
