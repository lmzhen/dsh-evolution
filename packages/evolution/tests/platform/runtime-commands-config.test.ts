import assert from 'node:assert/strict'
import test from 'node:test'
import { runtimeConfig } from '../../src/platform/config-schema.ts'
import * as runtimeRow from '../../src/rows/runtime.ts'

test('WP6 runtime row exports Config and commands.enabled defaults to true, rejects non-boolean', () => {
  assert.equal((runtimeRow as { Config?: unknown }).Config, runtimeConfig)
  assert.equal(runtimeConfig({}).commands.enabled, true)
  assert.equal(runtimeConfig({ commands: { enabled: false } }).commands.enabled, false)
  assert.throws(() => runtimeConfig({ commands: { enabled: 'false' as never } }), /expected/)
})
