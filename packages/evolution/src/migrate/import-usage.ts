/** Usage + curator-suppressed import (C3 A10/A11; 28 §6.6A; DCR-C3-01): store-v2 domain wins, old file fills gaps; `count` = use_count; `meta_json` = old record verbatim. */
import { sha256Hex } from '../shared/content.ts'
import { domainText } from './store-v2.ts'
import type { ImportContext } from './model.ts'
import { readTextOrNull } from './fsutil.ts'

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function usageMap(text: string | null): { ok: boolean; map: Record<string, Record<string, unknown>> } {
  const map: Record<string, Record<string, unknown>> = {}
  if (text === null) return { ok: true, map }
  try {
    const parsed = JSON.parse(text) as unknown
    if (!isRec(parsed)) return { ok: false, map }
    const body = isRec(parsed.skills) ? parsed.skills : parsed
    for (const [k, v] of Object.entries(body)) if (k !== 'version' && isRec(v)) map[k] = v
    return { ok: true, map }
  } catch { return { ok: false, map } }
}

function namesOf(text: string | null): string[] | null {
  if (text === null) return null
  try {
    const parsed = JSON.parse(text) as unknown
    if (!isRec(parsed) || !Array.isArray(parsed.names)) return null
    return [...new Set(parsed.names.filter((n): n is string => typeof n === 'string' && n !== ''))].sort()
  } catch { return null }
}

export function importUsageAndSuppressed(ctx: ImportContext, rootLabel: string): void {
  const b = ctx.b, { roots, store } = ctx
  const filePath = `${roots.skillsRoot.replace(/[\\/]+$/, '')}/.usage.json`
  const fileText = readTextOrNull(filePath)
  if (fileText !== null) ctx.b.p.hashes[`${rootLabel}/.usage.json`] = sha256Hex(fileText)
  const domainTextValue = store.active ? domainText(store.domains, 'usage') : null
  const file = usageMap(fileText), domain = usageMap(domainTextValue)
  if (fileText !== null && !file.ok) b.note('corrupt-legacy-file', '.usage.json', 'unreadable usage map', `${rootLabel}/.usage.json`)
  if (domainTextValue !== null && !domain.ok) b.note('corrupt-legacy-file', 'store-v2 usage domain', 'unreadable usage map', 'store-v2:usage')
  const ids = [...new Set([...Object.keys(domain.map), ...Object.keys(file.map)])].sort()
  let diverged = 0, fileOnly = 0
  for (const id of ids) {
    const d = domain.map[id], f = file.map[id], key = `skill:${id}`
    const cnt = (r: Record<string, unknown> | undefined): number => (r !== undefined && typeof r.use_count === 'number' && Number.isInteger(r.use_count) && r.use_count >= 0 ? r.use_count : 0)
    if (d !== undefined) {
      b.usage(key, 'all', cnt(d), d)
      if (f !== undefined && JSON.stringify(f) !== JSON.stringify(d)) { b.usage(key, 'legacy', cnt(f), f); diverged += 1 }
    } else if (f !== undefined) { b.usage(key, 'legacy', cnt(f), f); fileOnly += 1 }
    const markerPinned = b.hasPath(`markers/${id}/.pinned`), recPinned = (d ?? f)?.pinned === true
    if (markerPinned !== recPinned) b.conflict(`usage:${id}`, 'usage-pinned-mismatch', `marker=${markerPinned ? 'pinned' : 'absent'} usage.pinned=${recPinned}; marker is the protection authority`)
  }
  b.p.counts.usageRecords = ids.length
  if (ids.length > 0) {
    ctx.data.push({ legacyPath: `${rootLabel}/.usage.json`, target: 'usage', action: 'imported', count: ids.length })
    if (store.active && domainTextValue !== null) ctx.data.push({ legacyPath: 'store-v2:usage', target: 'usage', action: 'imported', count: Object.keys(domain.map).length })
  }
  if (diverged > 0) b.divergence('usage', `domain=${Object.keys(domain.map).length} skills`, `file=${Object.keys(file.map).length} skills`, `merged: store-wins; ${diverged} diverged records kept as window=legacy`)
  else if (store.active && domainTextValue !== null && Object.keys(file.map).length > Object.keys(domain.map).length) b.divergence('usage', `domain=${Object.keys(domain.map).length} skills`, `file=${Object.keys(file.map).length} skills`, `merged: store-wins; ${fileOnly} file-only skills as window=legacy`)
  if (fileOnly > 0 || (store.active && domainTextValue !== null && Object.keys(file.map).length > Object.keys(domain.map).length)) {
    b.note('usage-legacy-merged', `${ids.length} usage records`, `store-v2 usage=${Object.keys(domain.map).length}, file=${Object.keys(file.map).length}; file-only/diverged records kept in window=legacy (DCR-C3-01; NF-02)`, `${rootLabel}/.usage.json`)
  }

  const supPath = `${roots.skillsRoot.replace(/[\\/]+$/, '')}/.curator-suppressed.json`
  const supText = readTextOrNull(supPath)
  if (supText !== null) ctx.b.p.hashes[`${rootLabel}/.curator-suppressed.json`] = sha256Hex(supText)
  const domainSupText = store.active ? domainText(store.domains, 'suppressed') : null
  const domainNames = namesOf(domainSupText), fileNames = namesOf(supText)
  if (supText !== null && fileNames === null) b.note('corrupt-legacy-file', '.curator-suppressed.json', 'unreadable names list', `${rootLabel}/.curator-suppressed.json`)
  const names = domainNames !== null && domainNames.length > 0 ? domainNames : (fileNames !== null ? fileNames : domainNames)
  if (domainNames !== null && fileNames !== null && JSON.stringify(domainNames) !== JSON.stringify(fileNames)) {
    b.divergence('suppressed', `domain=${domainNames.length}`, `file=${fileNames.length}`, `resolved: ${names === domainNames ? 'domain' : 'file'} names`)
  }
  if (names !== null) {
    const value = JSON.stringify({ version: 1, names })
    if (Buffer.byteLength(value, 'utf8') > 256 * 1024) {
      const artifactId = b.artifact('suppressed', value, ctx.now, { names: names.length })
      b.note('suppressed-names-archived', `${names.length} suppressed names`, 'curator.suppressed exceeds meta limit; full list stored as artifact', `${rootLabel}/.curator-suppressed.json`)
      b.meta('curator.suppressed.artifact', JSON.stringify({ artifactId, count: names.length }))
    } else b.meta('curator.suppressed', value)
    b.p.counts.suppressedNames = names.length
    ctx.data.push({ legacyPath: `${rootLabel}/.curator-suppressed.json`, target: 'meta:curator.suppressed', action: 'imported', count: names.length })
  }
}
