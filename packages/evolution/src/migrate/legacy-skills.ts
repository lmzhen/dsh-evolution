/** Read-only legacy skill import: files become one committed tree per skill. */

import { randomUUID } from 'node:crypto'

import { listFiles, type FsPort } from '../kernel/index.ts'
import type { SkillFileInput, SkillService } from '../domains/skills/index.ts'

export interface LegacySkillImportReport {
  readonly imported: readonly string[]
  readonly skipped: readonly string[]
  readonly failed: readonly { readonly name: string; readonly reason: string }[]
}

interface Frontmatter {
  readonly description?: string
  readonly whenToUse?: string
}

function parseFrontmatter(text: string): Frontmatter {
  const lines = text.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return {}
  const out: { description?: string; whenToUse?: string } = {}
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]?.trim() ?? ''
    if (line === '---') break
    const match = /^(description|whenToUse):\s*(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1] as 'description' | 'whenToUse'
    out[key] = match[2]?.replace(/^["']|["']$/g, '') ?? ''
  }
  return out
}

function fallbackDescription(text: string, name: string): string {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0 && line !== '---')
  for (const line of lines) {
    if (line.startsWith('#')) continue
    return line.slice(0, 240)
  }
  return name
}

function isHidden(path: string): boolean {
  return path.split('/').some(part => part.startsWith('.'))
}

/**
 * Import every immediate directory under `<legacyRoot>/skills` as one skill.
 * Existing names are skipped; one bad skill is reported and does not abort the batch.
 */
export async function importLegacySkills(
  service: SkillService,
  fs: FsPort,
  legacyRoot: string,
  options: { readonly opIdPrefix?: string } = {},
): Promise<LegacySkillImportReport> {
  const root = legacyRoot.replace(/[\\/]+$/, '')
  const skillsRoot = `${root}/skills`
  const existing = new Set((await service.list()).map(summary => summary.name))
  const imported: string[] = []
  const skipped: string[] = []
  const failed: Array<{ name: string; reason: string }> = []
  const prefix = options.opIdPrefix ?? 'legacy'
  const nonce = randomUUID()

  for (const name of await fs.list(skillsRoot)) {
    if (name.startsWith('.') || name.includes('/')) continue
    if (existing.has(name)) {
      skipped.push(name)
      continue
    }
    try {
      const base = `${skillsRoot}/${name}`
      const files = (await listFiles(fs, base)).filter(path => !isHidden(path))
      const skillFile = files.find(path => path === 'SKILL.md')
      if (skillFile === undefined) {
        failed.push({ name, reason: 'SKILL.md is missing' })
        continue
      }
      const inputs: SkillFileInput[] = []
      for (const path of files) {
        let bytes = await fs.readBytes(`${base}/${path}`)
        if (bytes === undefined) {
          const legacyText = await fs.readText(`${base}/${path}`)
          if (legacyText === undefined) {
            failed.push({ name, reason: `file disappeared: ${path}` })
            break
          }
          bytes = new TextEncoder().encode(legacyText)
        }
        let text: string | undefined
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch {
          text = undefined
        }
        if (text === undefined) {
          if (path === 'SKILL.md') {
            failed.push({ name, reason: 'SKILL.md is not UTF-8 text' })
            break
          }
          inputs.push({ path, bytes })
        } else {
          inputs.push({ path, text })
        }
      }
      if (inputs.length !== files.length) continue
      const skillInput = inputs.find(input => input.path === 'SKILL.md')
      const skillText = skillInput !== undefined && 'text' in skillInput ? skillInput.text : ''
      const frontmatter = parseFrontmatter(skillText)
      await service.create({
        name,
        description: frontmatter.description ?? fallbackDescription(skillText, name),
        ...(frontmatter.whenToUse === undefined ? {} : { whenToUse: frontmatter.whenToUse }),
        files: inputs,
      }, { opId: `${prefix}:skill:${name}:${nonce}` })
      imported.push(name)
    } catch (error) {
      failed.push({ name, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { imported, skipped, failed }
}
