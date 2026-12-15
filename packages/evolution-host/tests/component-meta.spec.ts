// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cordisRows } from '@deepseek-ai/dsh-evolution-test-support/cordis-rows'

/**
 * Platform row metadata is resolved from `<module>/locale/<lang>.json` through
 * the package's `exports` map (dsh-app-boot readPluginMeta). A missing locale
 * file or export silently falls back to the package name and its English
 * package.json description, which is what put raw `@lmzhen/...` names and
 * "Internal component" copy into the component list for the rows introduced by
 * later merges. Keep every all/host row covered in every supported locale.
 */
const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

const patches = [
  fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)),
  fileURLToPath(new URL('../../evolution-all/cordis.patch.yml', import.meta.url)),
]

function rowNames(value: unknown): string[] {
  const names: string[] = []
  for (const entry of cordisRows(value)) {
    if (Array.isArray(entry.insert)) {
      for (const row of cordisRows(entry.insert)) {
        if (typeof row.name === 'string') names.push(row.name)
      }
    } else if (typeof entry.name === 'string') {
      names.push(entry.name)
    }
  }
  return names
}

const rows = [...new Set(patches.flatMap(path => rowNames(loadOverlayPatches('test', path))))]
  .filter(name => name.startsWith('@deepseek-ai/dsh-evolution-'))
  .map(name => {
    const parsed = /^@deepseek-ai\/dsh-(evolution-[a-z0-9-]+)(?:\/(.+))?$/.exec(name)
    if (parsed === null) throw new Error('unexpected family row name: ' + name)
    return { name, pkg: parsed[1]!, sub: parsed[2] ?? '' }
  })
  .sort((a, b) => a.name.localeCompare(b.name))

describe('component row metadata', () => {
  it('covers every all/host family row in the component list with eight localized titles and descriptions', () => {
    expect(rows.length).toBeGreaterThanOrEqual(32)
    const problems: string[] = []
    for (const { name, pkg, sub } of rows) {
      const pkgDir = fileURLToPath(new URL(`../../${pkg}/`, import.meta.url))
      const manifest = JSON.parse(readFileSync(pkgDir + 'package.json', 'utf8')) as {
        exports?: Record<string, unknown>
        files?: string[]
      }
      const exportKey = sub === '' ? './locale/*.json' : `./${sub}/locale/*.json`
      if (manifest.exports?.[exportKey] === undefined) {
        problems.push(`${name}: package.json exports lacks ${exportKey}`)
      }
      const files = manifest.files ?? []
      const covered = files.some(pattern =>
        pattern === 'locale/**/*.json'
        || (sub === '' ? pattern === 'locale/*.json' : pattern === `locale/${sub}/*.json`),
      )
      if (!covered) problems.push(`${name}: package.json files does not ship the locale files`)
      const prefix = pkgDir + 'locale/' + (sub === '' ? '' : sub + '/')
      for (const lang of LOCALES) {
        const file = prefix + lang + '.json'
        if (!existsSync(file)) { problems.push(`${name}: missing ${lang}.json`); continue }
        const meta = (JSON.parse(readFileSync(file, 'utf8')) as { meta?: { title?: unknown; description?: unknown } }).meta
        if (typeof meta?.title !== 'string' || meta.title.trim() === '') problems.push(`${name}: ${lang}.json has no title`)
        if (typeof meta?.description !== 'string' || meta.description.trim() === '') problems.push(`${name}: ${lang}.json has no description`)
      }
    }
    expect(problems).toEqual([])
  })
})
