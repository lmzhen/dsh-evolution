// @tier fast
// @ts-nocheck — plain .mjs predicates without published declarations.
// SYS-G14-RELEASE-PAYLOAD: the two release-byte auditors (prepare-release and
// audit-release-tarballs) used to carry their own copies of the entry-target,
// wildcard and unrewritten-scope predicates. This spec drives the ONE shared
// implementation directly — a behaviour test, not a source-text pin — so a
// regression in either direction (a missing wildcard, an unrewritten literal) is
// red here before either script has to fail on a real release.
import { describe, expect, it } from 'vitest'
import {
  missingEntryTargets,
  scopeLiteralHits,
  wildcardCovered,
} from '../lib-release-payload.mjs'

describe('lib-release-payload: entry targets', () => {
  it('reports main/types/exports targets missing from the payload', () => {
    const manifest = {
      main: './lib/index.js',
      types: './lib/types/index.d.ts',
      exports: {
        '.': { types: './lib/types/index.d.ts', default: './lib/entry.js' },
        './invariant': './lib/invariant.js',
      },
    }
    expect(missingEntryTargets(manifest, ['package.json', 'lib/index.js', 'lib/entry.js', 'lib/types/index.d.ts', 'lib/invariant.js'])).toEqual([])
    const missing = missingEntryTargets(manifest, ['package.json', 'lib/index.js'])
    // The object form's subpath key is spelled exactly as the old prepare-release
    // message did: `export .types` for the '.' entry's types half.
    expect(missing.map((entry) => entry.declaration)).toEqual(['types', 'export ..types', 'export ..default', 'export ./invariant'])
    expect(missing.every((entry) => entry.wildcard === false)).toBe(true)
  })

  it('judges a wildcard subpath by coverage, not by the literal pattern', () => {
    const manifest = { exports: { './locale/*.json': './locale/*.json' } }
    expect(missingEntryTargets(manifest, ['package.json'])).toEqual([
      { declaration: 'export ./locale/*.json', target: './locale/*.json', wildcard: true, prefix: 'locale/' },
    ])
    expect(missingEntryTargets(manifest, ['locale/zh.json'])).toEqual([])
  })

  it('honours the caller-specific skip set without hiding a real miss', () => {
    const manifest = {
      exports: {
        './package.json': './package.json',
        './src/*': './src/*.ts',
        './entry': './lib/entry.js',
      },
    }
    // audit-release-tarballs skips both release-workflow entries and reports
    // them itself; prepare-release skips neither. The shared predicate must not
    // decide that policy, only honour it.
    expect(missingEntryTargets(manifest, ['package.json'], { skip: ['./package.json', './src/*'] }))
      .toEqual([{ declaration: 'export ./entry', target: './lib/entry.js', wildcard: false }])
    expect(missingEntryTargets(manifest, ['package.json', 'lib/entry.js'], { skip: ['./package.json', './src/*'] })).toEqual([])
    expect(missingEntryTargets(manifest, ['package.json', 'lib/entry.js']).map((entry) => entry.declaration))
      .toEqual(['export ./src/*'])
  })

  it('treats a normalised payload set as the same predicate input', () => {
    const manifest = { main: 'lib/index.js' }
    expect(missingEntryTargets(manifest, new Set(['lib/index.js']))).toEqual([])
    expect(missingEntryTargets(manifest, ['lib\\index.js'])).toEqual([])
    expect(wildcardCovered(new Set(['locale/zh.json']), './locale/*.json')).toBe(true)
  })
})

describe('lib-release-payload: unrewritten scope literals', () => {
  it('returns exactly the literals that survived, and nothing for a clean artifact', () => {
    const text = "import x from '@deepseek-ai/dsh-evolution-core'\nconst y = '@lmzhen/dsh-evolution-ui'"
    expect(scopeLiteralHits(text, ['@deepseek-ai/dsh-evolution-core', '@deepseek-ai/dsh-evolution-ui']))
      .toEqual(['@deepseek-ai/dsh-evolution-core'])
    expect(scopeLiteralHits('no family name here', ['@deepseek-ai/dsh-evolution-'])).toEqual([])
    expect(scopeLiteralHits('@deepseek-ai/dsh-evolution-host', ['@deepseek-ai/dsh-evolution-']))
      .toEqual(['@deepseek-ai/dsh-evolution-'])
  })

  it('an empty artifact never carries a hit (vacuum pass is not a pass)', () => {
    expect(scopeLiteralHits('', ['@deepseek-ai/dsh-evolution-'])).toEqual([])
    expect(scopeLiteralHits('@deepseek-ai/dsh-evolution-', [])).toEqual([])
  })
})
