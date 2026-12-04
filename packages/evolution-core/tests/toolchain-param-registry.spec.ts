// @tier pre-tag
// @ts-nocheck — the toolchain scripts are .mjs without published types.
import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRegistry, registryPath } from '../../scripts/lib-param-registry.mjs'

describe('toolchain parameter parser (SC2a-09)', () => {
  it('keeps a malformed row visible instead of silently dropping it', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-toolchain-param-'))
    try {
      const path = registryPath(root)
      mkdirSync(join(root, 'evolution-core', 'src'), { recursive: true })
      writeFileSync(path, [
        'export const PARAM_ENTRIES = [',
        "  { id: 'broken', group: 'library', tier: 'E3', authority: 'cordis', owner: 'memory', applies: 'live', docAnchor: 'x', summary: 'x', label: 'only-half-a-tail' },",
        ']',
      ].join('\n'))
      const reading = readRegistry(root)
      expect(reading.entries).toEqual([])
      expect(reading.malformed.length).toBe(1)
      expect(reading.malformed[0]).toContain('broken')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('parses a complete plain row', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-toolchain-param-'))
    try {
      mkdirSync(join(root, 'evolution-core', 'src'), { recursive: true })
      writeFileSync(registryPath(root), [
        'export const PARAM_ENTRIES = [',
        "  { id: 'good', group: 'library', tier: 'E2', authority: 'code', owner: 'memory', applies: 'live', docAnchor: 'good', summary: 'good summary', why: 'internal' },",
        ']',
      ].join('\n'))
      const reading = readRegistry(root)
      expect(reading.malformed).toEqual([])
      expect(reading.entries.map(entry => entry.id)).toEqual(['good'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
