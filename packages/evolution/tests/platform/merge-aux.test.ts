import assert from 'node:assert/strict'
import test from 'node:test'
import { createMergeAuxModelPort } from '../../src/platform/merge-aux.ts'

test('merge aux model port parses approve/reject JSON and rejects malformed output', async () => {
  const config = { get: (key: string) => key === 'curator.curatorProvider' ? 'p' : key === 'curator.curatorModel' ? 'm' : undefined }
  const make = (text: string) => createMergeAuxModelPort(config, {
    async *stream() {
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  })!
  const input = { prompt: 'merge task', skillMd: '---\nname: merged\ndescription: M\n---\n\nBody.', supportFiles: [{ path: 'references/a.md', content: 'A' }] }
  assert.deepEqual(await make('```json\n{"ok":true,"reason":""}\n```').review(input), { ok: true })
  assert.deepEqual(await make('{"ok":false,"reason":"missing target-only content"}').review(input), { ok: false, reason: 'missing target-only content' })
  assert.equal((await make('not json').review(input)).ok, false)
  assert.equal(createMergeAuxModelPort(config, undefined), undefined)
})
