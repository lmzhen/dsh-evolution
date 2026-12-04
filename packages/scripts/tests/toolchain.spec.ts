// @tier pre-tag
// @ts-nocheck — the toolchain is plain .mjs without published types.
//
// SC2a-09 / SC1c-11 / SC2a-08: the toolchain's OWN negative tests.
//
// Why this file exists: the 5.4k lines under packages/scripts were the only guarded code in the
// repo whose guards had no guard — a roster validation that drops a row, a parameter parser that
// swallows a malformed entry, or a usage error that exits 1 instead of 2 could only be found by a
// human reading the script. These cases drive the real CLIs (spawned, because the usage contract is
// a PROCESS contract) and the real derivation exports, and they assert the FAILURE semantics: the
// exit code, the name of the thing that was rejected, and — for the widened doc-facts derivation —
// that a spelling the old regexes missed is now SEEN rather than silently green.
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MACHINE_KINDS } from '../lib-doc-facts-kinds.mjs'
import { readRegistry, registryPath } from '../lib-param-registry.mjs'

const SCRIPTS = dirname(fileURLToPath(import.meta.url))
const GENERATOR = join(SCRIPTS, '..', 'gen-bundle-patches.mjs')

/** Run one Node CLI and return its exit code plus the two streams. */
function run(args: string[]): { code: number; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' })
  return { code: result.status ?? 0, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
}

/** A throwaway evolution root; every case gets its own so no fixture can hide another's write. */
function tempRoot(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-toolchain-' + prefix + '-'))
  mkdirSync(join(root, 'scripts'), { recursive: true })
  return root
}

/** Write the roster the bundle generator validates. */
function writeRoster(root: string, roster: unknown): void {
  writeFileSync(join(root, 'scripts', 'bundle-rows.json'), JSON.stringify(roster, null, 2) + '\n', 'utf8')
}

/** A roster that renders one row into the `host` form. */
function roster(): Record<string, unknown> {
  return {
    version: 1,
    forms: { host: { header: ['# fixture'], tail: [] } },
    groups: [{ id: 'group-a', banners: { host: '    # group a' } }],
    rows: [{ id: 'row-a', group: 'group-a', forms: ['host'], lead: [], body: ["      id: 'row-a'"] }],
  }
}

describe('lib-cli (SC1c-11): one usage-error contract — exit 2 and the flag is named', () => {
  const cliUrl = pathToFileURL(join(SCRIPTS, '..', 'lib-cli.mjs')).href
  /** Run one parseCli call in a CHILD process so the exit contract is the real one. */
  const parseInChild = (argv: string[]) => run(['--input-type=module', '-e',
    'import { parseCli } from ' + JSON.stringify(cliUrl) + ';\n'
    + 'parseCli({ name: "fixture", usage: "fixture.mjs <root> [--strict] [--manifest <path>]", '
    + 'flags: { "--strict": "boolean", "--manifest": "value" }, root: { default: "packages" } }, ' + JSON.stringify(argv) + ')',
  ])

  it('exits 2 on an unknown flag and names it (a misspelled gate flag must not run the default)', () => {
    const result = parseInChild(['--stict'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('unknown flag')
    expect(result.stderr).toContain('--stict')
  })

  it('exits 2 when a value flag has no value instead of resolving the empty string', () => {
    const result = parseInChild(['--manifest'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('--manifest needs a value')
  })

  it('exits 2 on an unexpected second positional argument', () => {
    const result = parseInChild(['packages', 'stray'])
    expect(result.code).toBe(2)
    expect(result.stderr).toContain('unexpected argument')
  })

  it('resolves the declared root default and still reports the raw token', async () => {
    const cli = await import('../lib-cli.mjs')
    const parsed = cli.parseCli({ name: 'fixture', usage: 'fixture.mjs <root>', flags: { '--strict': 'boolean' }, root: { default: 'packages' } }, ['--strict'])
    expect(parsed.flags.strict).toBe(true)
    expect(parsed.rootArg).toBeUndefined()
    expect(parsed.root.endsWith('packages')).toBe(true)
  })
})

describe('gen-bundle-patches (SC2a-09): roster/segment validation is a red gate, not a silent drop', () => {
  const cases: Array<{ label: string; roster: () => Record<string, unknown>; message: string }> = [
    {
      label: 'a row naming an unknown group',
      roster: () => { const r = roster(); (r.rows as any[])[0].group = 'group-missing'; return r },
      message: 'names unknown group group-missing',
    },
    {
      label: 'a row listing no install form',
      roster: () => { const r = roster(); (r.rows as any[])[0].forms = []; return r },
      message: 'lists no install form',
    },
    {
      label: 'a row naming an unknown form',
      roster: () => { const r = roster(); (r.rows as any[])[0].forms = ['nope']; return r },
      message: 'names unknown form nope',
    },
    {
      label: 'a layout naming an unknown group',
      roster: () => { const r = roster(); (r.forms as any).host.layout = [{ group: 'group-missing' }]; return r },
      message: 'names unknown layout group group-missing',
    },
    {
      label: 'a segment listing the same row twice',
      roster: () => { const r = roster(); (r.forms as any).host.layout = [{ group: 'group-a', rows: ['row-a', 'row-a'] }]; return r },
      message: 'lists row row-a twice',
    },
    {
      label: 'a segment naming a row that does not belong to the form',
      roster: () => { const r = roster(); (r.forms as any).host.layout = [{ group: 'group-a', rows: ['row-other'] }]; return r },
      message: 'does not belong to this form',
    },
    {
      label: 'a layout that drops a row the form claims',
      roster: () => { const r = roster(); (r.forms as any).host.layout = []; return r },
      message: 'layout drops row row-a',
    },
  ]
  for (const entry of cases) {
    it('refuses ' + entry.label + ' with exit 2', () => {
      const root = tempRoot('bundle-')
      try {
        writeRoster(root, entry.roster())
        const result = run([GENERATOR, root])
        expect(result.code).toBe(2)
        expect(result.stderr).toContain(entry.message)
        expect(result.stderr).toContain('dropped row is invisible')
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })
  }

  it('renders a declared segment.rows layout and then passes --check', () => {
    const root = tempRoot('bundle-ok-')
    try {
      const valid = roster()
      ;(valid.forms as any).host.layout = [{ group: 'group-a', rows: ['row-a'] }]
      writeRoster(root, valid)
      mkdirSync(join(root, 'evolution-host'), { recursive: true })
      const wrote = run([GENERATOR, root])
      expect(wrote.code).toBe(0)
      const patch = readFileSync(join(root, 'evolution-host', 'cordis.patch.yml'), 'utf8')
      expect(patch).toContain('# group a')
      expect(patch).toContain('id: \'row-a\'')
      expect(run([GENERATOR, root, '--check']).code).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('lib-param-registry (SC2a-09): parse boundaries stay visible instead of vanishing', () => {
  /** Write a registry text under a throwaway evolution root. */
  function registryRoot(text: string): string {
    const root = mkdtempSync(join(tmpdir(), 'dsh-toolchain-param-'))
    mkdirSync(join(root, 'evolution-core', 'src'), { recursive: true })
    writeFileSync(registryPath(root), text, 'utf8')
    return root
  }

  it('records a row whose HEAD key order is wrong (a typo must not delete the row)', () => {
    const root = registryRoot('export const PARAM_ENTRIES = [\n  { idd: \'broken\', group: \'library\', tier: \'E2\', authority: \'code\', owner: \'memory\', applies: \'none\', docAnchor: \'x\', summary: \'x\', why: \'internal\' },\n]\n')
    try {
      const reading = readRegistry(root)
      expect(reading.entries).toEqual([])
      expect(reading.malformed.length).toBe(1)
      expect(reading.malformed[0]).toContain('line 2')
      expect(reading.malformed[0]).toContain('entry head does not match')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('records a double-quoted head as malformed — the contract is one quote form, not two parsers', () => {
    const root = registryRoot('export const PARAM_ENTRIES = [\n  { "id": "double", "group": "library", "tier": "E2", "authority": "code", "owner": "memory", "applies": "none", "docAnchor": "x", "summary": "x", "why": "internal" },\n]\n')
    try {
      const reading = readRegistry(root)
      expect(reading.entries).toEqual([])
      expect(reading.malformed.length).toBe(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('parses an empty registry without inventing entries or malformed rows', () => {
    const root = registryRoot('export const PARAM_ENTRIES = []\n')
    try {
      const reading = readRegistry(root)
      expect(reading.entries).toEqual([])
      expect(reading.malformed).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('lib-doc-facts-kinds (SC2a-08): the widened derivation sees more spellings, not fewer', () => {
  /** A synthetic family root with one package holding the given src text. */
  function factRoot(source: string): string {
    const root = mkdtempSync(join(tmpdir(), 'dsh-toolchain-facts-'))
    mkdirSync(join(root, 'evolution-fixture', 'src'), { recursive: true })
    writeFileSync(join(root, 'evolution-fixture', 'src', 'index.ts'), source, 'utf8')
    return root
  }
  const context = (root: string, fact: object, home: string) => ({ fact, root, docs: [], home, repoScope: true, asset: { facts: [] }, factsAsset: 'scripts/family-facts.json' })

  it('covers every machine kind a live fact uses (the 17-branch function is now a complete table)', () => {
    const live = JSON.parse(readFileSync(join(SCRIPTS, '..', 'family-facts.json'), 'utf8')).facts
      .filter((fact: any) => fact?.machine?.kind !== undefined)
      .map((fact: any) => fact.machine.kind)
    const missing = [...new Set(live)].filter((kind: any) => !MACHINE_KINDS.has(kind))
    expect(missing).toEqual([])
    expect(MACHINE_KINDS.size).toBeGreaterThanOrEqual(16)
  })

  it('event-mode: double quotes, template literals and variable receivers are SEEN (and a stale row is red)', () => {
    const root = factRoot([
      'export function apply(ctx) {',
      '  this.ctx.emit("evolution/from-double-quote")',
      "  scope.emit('evolution/from-variable-receiver')",
      '  ctx.emit(`evolution/from-template`)',
      '}',
    ].join('\n'))
    try {
      const fact = { id: 'event-mode', home: 'README.md', machine: { kind: 'event-mode' } }
      const home = ['| `evolution/from-variable-receiver` |', '| `evolution/from-template` |', '| `evolution/ghost-row` |'].join('\n')
      const violations = MACHINE_KINDS.get('event-mode')(context(root, fact, home))
      // The double-quoted site is now re-derived: homeliness is no longer required for detection.
      expect(violations.join('\n')).toContain('evolution/from-double-quote')
      // The reverse direction still reports a home row nothing emits.
      expect(violations.join('\n')).toContain('evolution/ghost-row')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('service-key-prefix: a variable ctx receiver is a mount site, a Map.set is not', () => {
    const root = factRoot([
      'export const x = {',
      '  ' + 'apply(ctx) {',
      '    ' + 'const cache = new Map()',
      '    ' + 'cache.set("notAServiceKey", 1)',
      '    ' + 'this.ctx.set("evolutionFromSet")',
      '    ' + 'scope.provide("evolutionProvided")',
      '    ' + 'super(ctx2, "evolutionSuperKey")',
      '    ' + 'scope.provide("bareKey")',
      '  }',
      '}',
    ].join('\n'))
    try {
      const fact = { id: 'service-key-prefix', home: 'README.md', machine: { kind: 'service-key-prefix', prefix: 'evolution', exceptions: [] } }
      const home = ['evolutionFromSet', 'evolutionProvided', 'evolutionSuperKey', 'bareKey', 'notAServiceKey'].join('\n')
      const violations = MACHINE_KINDS.get('service-key-prefix')(context(root, fact, home))
      const text = violations.join('\n')
      // The widened forms are recognized as mount sites ...
      expect(text).not.toContain('"evolutionFromSet" is mounted without')
      expect(text).not.toContain('"evolutionProvided" is mounted without')
      expect(text).not.toContain('"evolutionSuperKey" is mounted without')
      // ... the unprefixed variable-receiver mount is a violation ...
      expect(text).toContain('"bareKey" is mounted without')
      // ... and a Map key is not a service key at all.
      expect(text).not.toContain('notAServiceKey')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
