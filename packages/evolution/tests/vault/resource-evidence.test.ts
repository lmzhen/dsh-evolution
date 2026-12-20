import assert from 'node:assert/strict'
import test from 'node:test'
import { makeFixture, rawWrite, recordSupportRead, skillMd, MODEL, AGENT, rejectsWith } from '../domain/write-fixture.ts'
import type { SkillManageRequest } from '../../src/domain/skills/skill-write-service.ts'

const call = (actor: unknown, action: string, args: Record<string, unknown>, origin: 'foreground' | 'subagent' = 'foreground'): SkillManageRequest => ({ actor: actor as never, origin, args: { action, ...args } as never })

test('WP3 same-byte support files cannot borrow read evidence across resource identity', async () => {
  const f = await makeFixture()
  try {
    await f.writer.execute(call(AGENT, 'create', { name: 'demo', content: skillMd('demo', 'Read references before editing.') }, 'subagent'))
    await f.writer.execute(call(AGENT, 'write_file', { name: 'demo', file_path: 'references/a.md', file_content: 'same\n' }, 'subagent'))
    await rawWrite(f, 'skills/demo/references/b.md', 'same\n')
    recordSupportRead(f, MODEL, 'demo', 'references/a.md')
    // Reading a.md (same bytes) must not authorize deleting b.md.
    await rejectsWith(f.writer.execute(call(MODEL, 'remove_file', { name: 'demo', file_path: 'references/b.md' })), 'READ_REQUIRED')
    assert.equal(f.skill.readSupport('demo', 'references/b.md'), 'same\n')
    recordSupportRead(f, MODEL, 'demo', 'references/b.md')
    const removed = await f.writer.execute(call(MODEL, 'remove_file', { name: 'demo', file_path: 'references/b.md' }))
    assert.equal(removed.ok, true)
  } finally { await f.close() }
})
