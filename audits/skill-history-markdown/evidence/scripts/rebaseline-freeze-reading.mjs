import fs from 'node:fs'
import { createHash } from 'node:crypto'
const ROOT = 'D:\\dsh\\dsh-evolution-1.0'
const ledgerPath = ROOT + '\\packages\\scripts\\freeze\\ledgers.json'
const ledgers = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))
const sha256 = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const files = ledgers.scope.files
const NEW_FILES = [
  'packages/evolution/src/client/i18n/catalog/reading.ts',
  'packages/evolution/src/client/ui/markdown/MarkdownDocument.tsx',
  'packages/evolution/src/client/ui/markdown/ReadingToggle.tsx',
  'packages/evolution/src/client/ui/markdown/reading.ts',
  'packages/evolution/src/client/workbench/pages/SkillDetailReading.tsx',
]
const CHANGED = [
  'packages/evolution/src/client/i18n/index.ts',
  'packages/evolution/src/client/styles/extra.css.ts',
  'packages/evolution/src/client/workbench/pages/SkillDetail.tsx',
]
const log = { at: new Date().toISOString(), changed: [], added: [] }
for (const rel of CHANGED) {
  const before = files[rel]?.sha256 ?? null
  const after = sha256(ROOT + '\\' + rel.replaceAll('/', '\\'))
  files[rel] = { category: 'ui-i18n', sha256: after }
  log.changed.push({ path: rel, before, after })
}
for (const rel of NEW_FILES) {
  const after = sha256(ROOT + '\\' + rel.replaceAll('/', '\\'))
  files[rel] = { category: 'ui-i18n', sha256: after }
  log.added.push({ path: rel, category: 'ui-i18n', sha256: after })
}
// keep ledger key order deterministic (sorted paths)
const sorted = {}
for (const key of Object.keys(files).sort()) sorted[key] = files[key]
ledgers.scope.files = sorted
ledgers.scope.version = '0.76.0'
ledgers.scope.commit = 'working-tree'
ledgers.scope.generatedAt = new Date().toISOString()
ledgers.allowedPaths = { dcr: 'DCR-READING-01', paths: [] }
fs.writeFileSync(ledgerPath, JSON.stringify(ledgers))
log.total = Object.keys(sorted).length
log.uiI18n = Object.values(sorted).filter((x) => x.category === 'ui-i18n').length
fs.writeFileSync('D:\\dsh\\_lab\\reading-accept-20261223\\freeze-rebaseline-log.json', JSON.stringify(log, null, 2))
console.log(JSON.stringify({ total: log.total, uiI18n: log.uiI18n, changed: log.changed.length, added: log.added.length }))
