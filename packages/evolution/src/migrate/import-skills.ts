/** Skill content-tree import (C3 A04-A16, 22 §4, 28 §4, DCR-G1b-13): active skills, support, markers, `.archive` (markers → `.archive-markers`), pre-0.67 root. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSkillDoc } from '../domain/skills/skill-doc.ts'
import { archiveIdentity, type MarkerName } from '../domain/skills/skill-identity.ts'
import { archiveMarkersContent } from '../domain/skills/plan-common.ts'
import { LIMITS } from '../shared/limits.ts'
import { MARKER_NAMES, assertSkillId, parseLogicalPath, type PathKind } from '../shared/paths.ts'
import { labelFor, type ImportContext } from './model.ts'
import { decodeUtf8, dirNames, fileMode, posixRel, readTextOrNull, statKind, walkFiles } from './fsutil.ts'

const SKIP = new Set(['.git'])
const isMarker = (name: string): boolean => (MARKER_NAMES as readonly string[]).includes(name)

function addFile(ctx: ImportContext, abs: string, logical: string, kind: PathKind, skillId: string | null): boolean {
  const b = ctx.b, source = labelFor(ctx, abs)
  let bytes: Uint8Array
  try { bytes = new Uint8Array(readFileSync(abs)) } catch (e) { b.conflict(source, 'unreadable', String(e)); return false }
  if (bytes.byteLength > LIMITS.maxContentBytes) { b.conflict(source, 'oversize', '> maxContentBytes; kept in legacy only'); return false }
  try { parseLogicalPath(logical) } catch (e) { b.conflict(source, 'path-invalid', `${logical}: ${String(e)}`); return false }
  const text = decodeUtf8(bytes)
  const hash = b.content(kind, text !== null ? text : bytes)
  if (hash === null) { b.conflict(source, 'oversize', 'content rejected by size limit'); return false }
  return b.path(logical, kind, skillId, hash, { mode: fileMode(abs), source })
}

function importSkillDir(ctx: ImportContext, dir: string, id: string): number {
  const b = ctx.b
  let added = 0
  for (const abs of walkFiles(dir, SKIP)) {
    const rel = posixRel(dir, abs), base = rel.split('/').pop() ?? '', top = !rel.includes('/')
    if (top && (base === '.DS_Store' || base === 'Thumbs.db')) continue
    if (top && isMarker(base)) { if (addFile(ctx, abs, `markers/${id}/${base}`, 'marker', id)) { added += 1; b.p.counts.skillMarkers += 1 } continue }
    if (rel === 'SKILL.md') {
      const text = readTextOrNull(abs)
      const doc = text === null ? null : readSkillDoc(text)
      const label = labelFor(ctx, abs)
      if (text !== null) {
        if (doc === null) b.conflict(label, 'skill-frontmatter-unparsable', 'no valid frontmatter fence; imported verbatim, not repaired')
        else {
          const declared = typeof doc.frontmatter.name === 'string' ? doc.frontmatter.name.trim() : ''
          if (declared !== '' && declared !== id) b.conflict(label, 'skill-name-mismatch', `frontmatter name="${declared}" differs from directory "${id}"; kept directory id`)
          if (doc.strictFailed || doc.catalogInvalid) b.conflict(label, 'skill-catalog-invalid', 'frontmatter not strictly loadable; imported verbatim')
        }
      }
    }
    if (addFile(ctx, abs, `skills/${id}/${rel}`, rel === 'SKILL.md' ? 'skill' : 'support', id)) { added += 1; b.p.counts.skillFiles += 1 }
  }
  return added
}

function importRoot(ctx: ImportContext, root: string, label: string, ids: Set<string>, oldRoot: boolean): void {
  const b = ctx.b
  if (statKind(root) !== 'dir') return
  for (const name of dirNames(root)) {
    if (name.startsWith('.')) continue
    const dir = join(root, name)
    if (statKind(dir) !== 'dir') continue
    const files = walkFiles(dir, SKIP)
    if (!files.some((f) => posixRel(dir, f) === 'SKILL.md')) { b.unmapped(`${label}/${name}`, 'skill-entry-without-skill-md', 'kept in legacy-0.69 only'); continue }
    if (oldRoot && statKind(join(dir, '.hermes-managed')) !== 'file') {
      b.unmapped(`${label}/${name}`, 'old-root-entry-not-family-proven', 'no .hermes-managed marker; left to the platform')
      b.p.counts.oldRootUnproven = Number(b.p.counts.oldRootUnproven ?? 0) + 1
      continue
    }
    let id: string
    try { id = assertSkillId(name) } catch (e) { b.conflict(`${label}/${name}`, 'skill-id-invalid', String(e)); continue }
    if (ids.has(id)) { b.conflict(`${label}/${name}`, 'skill-id-collision', `skill "${id}" already imported from the primary root; old copy kept in legacy only`); continue }
    const n = importSkillDir(ctx, dir, id)
    if (n > 0) { ids.add(id); b.p.counts.skills += 1; ctx.data.push({ legacyPath: `${label}/${name}`, target: 'content+path', action: 'imported', count: n }) }
  }
}

function importArchives(ctx: ImportContext, root: string, label: string): void {
  const b = ctx.b
  const archiveRoot = join(root, '.archive')
  if (statKind(archiveRoot) !== 'dir') return
  let count = 0
  for (const name of dirNames(archiveRoot)) {
    if (name.startsWith('.')) continue
    const dir = join(archiveRoot, name)
    if (statKind(dir) !== 'dir') { b.unmapped(`${label}/.archive/${name}`, 'archive-entry-not-directory'); continue }
    const files = walkFiles(dir, SKIP)
    const nameText = readTextOrNull(join(dir, '.archive-name')), reasonText = readTextOrNull(join(dir, '.archive-reason'))
    const skillMd = readTextOrNull(join(dir, 'SKILL.md'))
    const doc = skillMd === null ? null : readSkillDoc(skillMd)
    const ident = archiveIdentity({ archiveName: nameText, frontmatterName: doc?.frontmatter.name ?? null, archiveDir: name })
    if (ident.skillId === null) b.conflict(`${label}/.archive/${name}`, 'archive-identity-unresolved', 'no .archive-name/frontmatter/dir yields a legal skill id; archive imported with null skill_id')
    if (ident.conflicts.length > 0) b.conflict(`${label}/.archive/${name}`, 'archive-identity-conflict', `chosen=${ident.skillId ?? 'null'} (${ident.source}); disagree: ${ident.conflicts.join(', ')}`)
    const markers = files.filter((abs) => { const rel = posixRel(dir, abs); return !rel.includes('/') && isMarker(rel) }).map((abs) => posixRel(dir, abs) as MarkerName)
    let added = 0
    if (markers.length > 0) {
      const hash = b.content('archive', archiveMarkersContent(markers))
      if (hash !== null && b.path(`archive/${name}/.archive-markers`, 'archive', ident.skillId, hash, { source: labelFor(ctx, dir) })) added += 1
    }
    for (const abs of files) {
      const rel = posixRel(dir, abs), base = rel.split('/').pop() ?? ''
      if (!rel.includes('/') && isMarker(base)) continue
      if (addFile(ctx, abs, `archive/${name}/${rel}`, 'archive', ident.skillId)) added += 1
    }
    if (added > 0) {
      count += 1
      const at = reasonText !== null && Number.isFinite(Date.parse((reasonText.trim().split(/\s/)[0]) ?? '')) ? Date.parse(reasonText.trim().split(/\s/)[0]!) : ctx.now
      b.record('archive', { dir: name, skillId: ident.skillId, identitySource: ident.source, archiveName: nameText?.trim() ?? null, archiveReason: reasonText?.trim() ?? null, markers, files: added, at }, at)
      ctx.data.push({ legacyPath: `${label}/.archive/${name}`, target: 'content+path(archive)', action: 'imported', count: added })
    }
  }
  b.p.counts.archivedSkills = count
}

export function importSkills(ctx: ImportContext): Set<string> {
  const ids = new Set<string>()
  const { roots } = ctx
  importRoot(ctx, roots.skillsRoot, labelFor(ctx, roots.skillsRoot), ids, false)
  importArchives(ctx, roots.skillsRoot, labelFor(ctx, roots.skillsRoot))
  const oldRoot = roots.oldRoots.dshSkills
  if (oldRoot !== roots.skillsRoot && statKind(oldRoot) === 'dir') {
    const before = ids.size
    importRoot(ctx, oldRoot, labelFor(ctx, oldRoot), ids, true)
    importArchives(ctx, oldRoot, labelFor(ctx, oldRoot))
    if (ids.size > before) ctx.b.note('skill-root-legacy-entries', `${ids.size - before} old-root skill(s)`, `imported family-proven entries from ${labelFor(ctx, oldRoot)}; non-family entries left to the platform`)
  }
  return ids
}
