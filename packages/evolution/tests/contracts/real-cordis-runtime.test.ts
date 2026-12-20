import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createRealRuntime, withRealRuntime } from '../_support/real-cordis.ts'

test('WP0 real Cordis root row opens a real temp Vault and exposes the production host', async () => {
  const rt = await createRealRuntime()
  try {
    assert.equal(typeof rt.fiber.dispose, 'function')
    assert.equal(rt.ctx.get('evolution'), rt.host)
    assert.equal(typeof rt.host.paths.homeDir, 'string')
    assert.match(rt.host.paths.homeDir, /evolution$/i)
    assert.equal(existsSync(join(rt.host.paths.homeDir, 'state.db')), true)
    const home = rt.host.home as { read?: unknown; contentRevision?: unknown; close?: unknown }
    assert.equal(typeof home.read, 'function')
    assert.equal(typeof home.contentRevision, 'function')
    assert.equal(typeof home.close, 'function')
    const rev = (home.contentRevision as () => number)()
    assert.equal(Number.isInteger(rev), true)
  } finally {
    await rt.dispose()
  }
  assert.equal(existsSync(rt.dir), false)
  assert.equal(rt.ctx.get('evolution'), undefined)
})

test('WP0 real Cordis lifecycle mounts and disposes a capability row without fake RowContext', async () => {
  await withRealRuntime({ rows: ['memory'] }, async (rt) => {
    assert.equal(rt.rowFibers.length, 1)
    assert.equal(rt.ctx.get('evolution'), rt.host)
    assert.ok(rt.ctx.get('evolutionMemory') !== undefined, 'real memory row should provide its service on the real Cordis context')
  })
})
