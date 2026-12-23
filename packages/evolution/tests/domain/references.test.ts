import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillDoc, validateSkillFrontmatter } from '../../src/domain/skills/skill-doc.ts'
import { selectSections } from '../../src/shared/references.ts'
import { missingSupportPointers, scanExternalRefs, unhookedSupportPointers } from '../../src/domain/skills/reference-index.ts'
import { indexReferences, relativeCitationPath, scanSupportRefs } from '../../src/diagnosis/reference-citations.ts'
import { isFileShapedPath } from '../../src/domain/skills/skill-identity.ts'
import { scanBodyHooks } from '../../src/domain/skills/document-body.ts'
import { rewriteCitationsToFile } from '../../src/domain/skills/reference-rewrite.ts'
import {
  applyExtractPlan, planExtract, projectExtractBodies,
} from '../../src/domain/skills/extract-plan.ts'
import { projectRestructure } from '../../src/domain/skills/restructure-plan.ts'
import { planConsolidate } from '../../src/domain/skills/consolidate-plan.ts'
import { supportListing } from '../../src/domain/skills/skill-identity.ts'

// Frozen oracle copy: tests/domain/fixtures/README.md (17 corpus, old repo @9801ee2de).
const ORACLE = fileURLToPath(new URL('./fixtures/oracle/', import.meta.url))
const oracle = JSON.parse(readFileSync(join(ORACLE, 'expected/references.json'), 'utf8')) as { cases: Record<string, any> }
const caseOf = (name: string): any => oracle.cases[name]
const fixture = (rel: string): string => readFileSync(join(ORACLE, 'fixtures', rel), 'utf8')
const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const noFront = (name: string, description: string): string => `---\nname: ${name}\ndescription: ${description}\n---\n`

test('oracle coverage: every references case in the frozen expected/references.json is exercised above', () => {
  // Adding a case to the corpus without a test must fail here (the 11-reference suite is explicit, not data-driven).
  const covered = [
    'cs02-unselected-external', 'cs03-same-line-duplicate', 'extract-basic', 'cs11-target-support-cas', 'restructure-projection',
    'rewrite-citations-to-file', 'citation-resolution', 'cs06-support-directory', 'cs09-pointer-basename',
    'consolidate-apply-duplicate-ref', 'consolidate-reference-crlf',
  ].sort()
  assert.deepEqual(Object.keys(oracle.cases).sort(), covered)
  for (const name of covered) assert.equal(typeof oracle.cases[name].target, 'object', `${name} has a target block`)
})

test('cs02-unselected-external: external support is computed from the selected closure only', () => {
  const c = caseOf('cs02-unselected-external')
  const src = fixture('references/cs02-external/root/source/SKILL.md')
  const doc = parseSkillDoc(src)
  assert.ok(doc !== null)
  const selection = selectSections(doc.body, [{ heading: 'Details' }])
  assert.equal(selection.ok, true)
  const selectedText = selection.ok ? selection.sections[0].text : ''
  // The unselected `## Notes` section's external ref is never scanned; the selected closure has none.
  assert.deepEqual(scanExternalRefs(selectedText), c.target.expected.externalRefs)
  assert.ok(scanExternalRefs(doc.body).includes('../shared/doc.md'))
  const plan = planExtract({
    body: doc.body, sourceName: 'source', targetName: 'target', targetExists: true, outcome: 'extract',
    requests: [{ heading: 'Details' }], sourceFiles: [], targetFiles: [], sourceMd: src,
  })
  assert.equal(plan.ok, c.target.expected.planOk)
  assert.ok(plan.ok)
  assert.deepEqual(plan.plan.warnings, [])
})

test('cs03-same-line-duplicate: every occurrence is rewritten, bytes/sha256 computed from the terminal movedText (CS-03/04)', () => {
  const c = caseOf('cs03-same-line-duplicate')
  const exp = c.target.expected
  const src = fixture('references/cs03-duplicate/root/source/SKILL.md')
  const doc = parseSkillDoc(src)
  assert.ok(doc !== null)
  const plan = planExtract({
    body: doc.body, sourceName: 'source', targetName: 'target', targetExists: true, outcome: 'extract',
    requests: [{ heading: 'Details' }], sourceFiles: ['references/shared.md'], targetFiles: ['references/shared.md'], sourceMd: src,
  })
  assert.ok(plan.ok)
  const part = plan.plan.parts[0]
  assert.equal(part.movedText, exp.movedText)
  assert.equal(part.movedText.split('references/shared.md').length - 1, exp.oldTokenOccurrences)
  assert.equal(part.movedText.split('references/source-shared.md').length - 1, exp.newTokenOccurrences)
  assert.equal(part.bytes, exp.bytes)
  assert.equal(part.bytes, Buffer.byteLength(part.movedText, 'utf8'))
  assert.equal(part.sha256, sha256(part.movedText))
  assert.equal(part.sha256, sha256(exp.movedText))
  assert.equal(part.sha256 !== c.old.plan.sha256, true)
  assert.deepEqual(plan.plan.support.exclusive, [{ from: 'references/shared.md', to: 'references/source-shared.md' }])
  assert.deepEqual(plan.plan.targetSupportAnchors, [{ from: 'references/shared.md', to: 'references/source-shared.md', expectedHash: null }])
  assert.equal('anchors' in plan.plan, false)
})

test('extract-basic: closure, external provenance, terminal bytes/sha, plan-time target-support anchors and projection', () => {
  const c = caseOf('extract-basic')
  const old = c.old
  const base = 'references/extract-basic/root/'
  const src = fixture(base + 'source/SKILL.md')
  const tgt = fixture(base + 'target/SKILL.md')
  const doc = parseSkillDoc(src)
  assert.ok(doc !== null)
  const plan = planExtract({
    body: doc.body, sourceName: 'source', targetName: 'target', targetExists: true, outcome: 'extract',
    requests: [{ heading: 'Details' }],
    sourceFiles: ['references/guide.md', 'references/shared.md', 'templates/t.tmpl'],
    targetFiles: ['references/shared.md'],
    targetSupport: { 'references/shared.md': fixture(base + 'target/references/shared.md') },
    sourceMd: src, targetMd: tgt,
  })
  assert.ok(plan.ok, JSON.stringify(plan))
  const p = plan.plan
  assert.deepEqual(p.support.exclusive, old.plan.support.exclusive)
  assert.deepEqual(p.support.shared, old.plan.support.shared)
  assert.deepEqual(p.support.unresolved, [])
  assert.deepEqual(p.support.dangling, [])
  // External support refs are not copied/rewritten; bytes/sha256 are the terminal values (CS-04).
  assert.equal(p.parts[0].movedText.includes('../shared/ext.md'), true)
  assert.equal(p.parts[0].movedText.includes('references/ext.md'), false)
  assert.equal(p.parts[0].bytes, Buffer.byteLength(p.parts[0].movedText, 'utf8'))
  assert.equal(p.parts[0].sha256, sha256(p.parts[0].movedText))
  assert.equal(p.pointer, old.plan.pointer)
  assert.equal(p.pointer, 'This capability now lives in target; project-specific facts stay here.')
  // CS-11: target support move baselines live in targetSupportAnchors, never in the legacy `anchors` field.
  assert.equal('anchors' in p, false)
  assert.deepEqual(p.targetSupportAnchors.map((anchor) => [anchor.from, anchor.to, anchor.expectedHash]), [
    ['references/guide.md', 'references/guide.md', null],
    ['templates/t.tmpl', 'templates/t.tmpl', null],
    ['references/shared.md', 'references/source-shared.md', null],
  ])
  assert.deepEqual(p.documentAnchors, { sourceMdSha256: sha256(src), targetMdSha256: sha256(tgt) })
  const projected = projectExtractBodies(p, src, tgt)
  assert.ok(projected.ok)
  assert.equal(projected.projection.targetAfter, tgt.trimEnd() + '\n\n' + p.parts[0].movedText + '\n')
  assert.equal(projected.projection.sourceAfter.includes('## Details'), false)
  assert.equal(projected.projection.sourceAfter.includes('## Notes'), true)
  assert.equal(projected.projection.sourceAfter.includes(p.pointer), true)
  assert.equal(projected.projection.sourceAfter.includes('references/shared.md'), true)
  assert.equal(validateSkillFrontmatter(projected.projection.targetAfter, 'target').ok, true)
  assert.equal(validateSkillFrontmatter(projected.projection.sourceAfter, 'source').ok, true)
  // Document anchors verify at apply time; an unchanged state projects cleanly.
  const applied = applyExtractPlan({ plan: p, sourceMd: src, targetMd: tgt, targetSupportNow: { 'references/shared.md': fixture(base + 'target/references/shared.md') } })
  assert.equal(applied.ok, true)
})

test('cs11-target-support-cas: an absent plan-time baseline refuses a post-plan intruder (SUPPORT_CHANGED, no overwrite/appended body)', () => {
  const c = caseOf('cs11-target-support-cas')
  const input = JSON.parse(fixture('references/cs11-target-cas/input.json')) as any
  const exp = c.target.expected
  const sourceMd = noFront('source', 'source body') + input.sourceBody
  const doc = parseSkillDoc(sourceMd)
  assert.ok(doc !== null)
  const plan = planExtract({
    body: doc.body, sourceName: 'source', targetName: 'target', targetExists: true, outcome: 'extract',
    requests: [{ heading: 'Details' }],
    sourceFiles: Object.keys(input.sourceSupport), targetFiles: Object.keys(input.targetSupport),
    external: [], targetSupport: input.targetSupport, sourceMd, targetMd: input.targetMd,
  })
  assert.ok(plan.ok)
  assert.deepEqual(plan.plan.support.exclusive, [{ from: 'references/shared.md', to: 'references/source-shared.md' }])
  assert.deepEqual(plan.plan.targetSupportAnchors, [{ from: 'references/shared.md', to: 'references/source-shared.md', expectedHash: null }])
  // With the plan-time state the apply gate passes.
  const clean = applyExtractPlan({ plan: plan.plan, sourceMd, targetMd: input.targetMd, targetSupportNow: input.targetSupport })
  assert.equal(clean.ok, true)
  // A writer creates the destination after plan time; the nearest observed state is the intruder bytes.
  const now = { ...input.targetSupport, [input.intruder.path]: input.intruder.content }
  const result = applyExtractPlan({ plan: plan.plan, sourceMd, targetMd: input.targetMd, targetSupportNow: now })
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.code, 'SUPPORT_CHANGED')
  assert.equal(!result.ok && result.reason, 'support-changed')
  assert.deepEqual(!result.ok ? result.params : {}, {
    path: input.intruder.path, from: 'references/shared.md', expected: null, actual: sha256(input.intruder.content),
  })
  assert.equal(result.ok, false)
  // Pure refusal: the intruder is untouched and the target body was never projected/appended.
  assert.equal(now[input.intruder.path], exp.targetIntruderPathAfter)
  assert.equal(input.targetMd, exp.targetMdUnchanged)
  assert.equal('targetAfter' in result, false)
  // The plan itself never overwrote the target's own references/shared.md (it is not a move target).
  assert.equal(plan.plan.support.exclusive.some((move) => move.to === 'references/shared.md'), false)
})

test('restructure-projection: two moves (new + appended), full-line rewrite, pointer blocks, no warnings', () => {
  const c = caseOf('restructure-projection')
  const old = c.old
  const base = 'references/restructure/'
  const input = JSON.parse(fixture(base + 'input.json')) as any
  const current = new Map(Object.entries(JSON.parse(fixture(base + 'current.json')) as Record<string, string>))
  const body = fixture(base + 'body.md')
  const out = projectRestructure({ body, moves: input.moves, files: input.files, current, citationPolicy: input.citationPolicy })
  assert.ok(out.ok)
  assert.equal(out.body, old.body)
  assert.deepEqual(out.files, old.files)
  assert.deepEqual(out.sections, old.sections)
  assert.deepEqual(out.warnings, old.warnings)
  assert.equal('markdown' in out, false)
  // Moved text resolves from its new directory in the post-change view.
  const postView = [...input.files, ...input.moves.map((move: any) => move.toFile)]
  for (const file of out.files) {
    assert.deepEqual(indexReferences({ content: file.content, file: file.rel, files: postView }).dangling, [])
  }
  // Existing destination append keeps its EOL and previous bytes; new destination keeps the moved text.
  const existing = out.files.find((file) => file.rel === 'references/existing.md')
  assert.equal(existing?.content, '# Existing\n\nExisting body.\n\n## Notes\n\nKeep me.\n')
  assert.equal(existing?.current, '# Existing\n\nExisting body.\n')
})

test('rewrite-citations-to-file: every occurrence on the line is rewritten', () => {
  const c = caseOf('rewrite-citations-to-file').old
  assert.equal(rewriteCitationsToFile(c.input, c.file), c.output)
})

test('citation-resolution: resolution set, dedupe, dangling/unverified/foreign preserved', () => {
  const c = caseOf('citation-resolution').old
  const report = indexReferences({ content: c.content, file: 'SKILL.md', files: c.files })
  assert.deepEqual(report, c.report)
  assert.equal(report.truncated, false)
  // Same-line duplicate emits one ref but the rewrite stage rewrites every occurrence (CS-03).
  assert.equal(report.refs.filter((ref) => ref.line === 3).length, 2)
})

test('cs06-support-directory: directory entries are never support files; unreadable listing is unknown', () => {
  const c = caseOf('cs06-support-directory')
  const exp = c.target.expected
  const skillDir = join(ORACLE, 'fixtures/references/cs06-support/root/demo')
  const entries = readdirSync(join(skillDir, 'references')).map((name) => `references/${name}`)
  assert.deepEqual(entries, ['references/a.md', 'references/archive'])
  const listing = supportListing(entries)
  assert.equal(listing.kind, 'present')
  assert.deepEqual(listing.kind === 'present' ? listing.files : [], exp.listSupportFilesValue)
  assert.equal(listing.kind === 'present' ? listing.dirs : -1, exp.supportDirs)
  assert.equal(listing.kind === 'present' ? listing.files.length : -1, exp.healthSupportFiles)
  assert.equal(isFileShapedPath('references/archive'), false)
  assert.equal(isFileShapedPath('references/archive/old.md'), true)
  assert.equal(readFileSync(join(skillDir, 'references/archive/old.md'), 'utf8'), '# Old\n')
  assert.deepEqual(supportListing(null), { kind: 'unknown', reason: 'unreadable' })
  const doc = parseSkillDoc(fixture('references/cs06-support/root/demo/SKILL.md'))
  assert.ok(doc !== null)
  assert.deepEqual(missingSupportPointers(doc.body, exp.listSupportFilesValue), [])
  assert.deepEqual(unhookedSupportPointers(doc.body, exp.listSupportFilesValue), [])
})

test('cs09-pointer-basename: resolved targets + hook/keep only; `See data.md` never points at references/a.md', () => {
  const c = caseOf('cs09-pointer-basename')
  const exp = c.target.expected
  const input = JSON.parse(fixture('references/cs09-input.json')) as any
  assert.equal(input.body.includes('data.md'), true)
  assert.deepEqual(missingSupportPointers(input.body, input.supportFiles), exp.missingSupportPointers)
  assert.deepEqual(unhookedSupportPointers(input.body, input.supportFiles), exp.unhookedSupportPointers)
  // A real hook line DOES point at the file, and a `keep` marker exempts it.
  const hooked = '# Tiny\n\n- 细节在这里 → references/a.md\n'
  assert.deepEqual(missingSupportPointers(hooked, input.supportFiles), [])
  assert.deepEqual(unhookedSupportPointers(hooked, input.supportFiles), [])
  const kept = '# Tiny\n\n<!-- keep: references/a.md 等上游修复 -->\n'
  assert.deepEqual(missingSupportPointers(kept, input.supportFiles), [])
  // Support-file citations satisfy missing (one hop deeper) but not the body-level hook list.
  const map = new Map([['references/other.md', indexReferences({ content: 'See [a.md](a.md)', file: 'references/other.md', files: input.supportFiles })]])
  assert.deepEqual(missingSupportPointers('# Tiny\n', input.supportFiles, map), [])
  assert.deepEqual(unhookedSupportPointers('# Tiny\n', input.supportFiles), ['references/a.md'])
  // Fenced sample hooks are not pointers.
  const fenced = '# Tiny\n\n```\n- 细节 → references/a.md\n<!-- keep: references/a.md because -->\n```\n'
  assert.deepEqual(missingSupportPointers(fenced, input.supportFiles), ['references/a.md'])
})

test('consolidate-apply-duplicate-ref: both same-line occurrences rewritten; umbrella guide untouched; source archived (CS-03)', () => {
  const c = caseOf('consolidate-apply-duplicate-ref')
  const at = '2026-12-15T00:00:00.000Z'
  const umbrella = '---\nname: umbrella\ndescription: umbrella body\n---\n\n# umbrella\n\nBody of umbrella.\n'
  const narrow = '---\nname: narrow-a\ndescription: narrow-a body\n---\n\n# narrow-a\n\nBody of narrow-a.\nSee references/guide.md and again references/guide.md for detail.\n'
  const plan = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: ['references/guide.md'], support: { 'references/guide.md': '# umbrella guide\n' } },
    sources: [{ name: 'narrow-a', markdown: narrow, listing: ['references/guide.md'], support: { 'references/guide.md': '# narrow guide\n' } }],
    mode: 'append', referenceRewrite: 'apply', at,
  })
  assert.ok(plan.ok, JSON.stringify(plan))
  const p = plan.plan
  // Only the re-homed narrow-a copy is a target write; the umbrella's own guide is never a write target.
  assert.deepEqual(p.files, [{ rel: 'references/narrow-a-guide.md', content: '# narrow guide\n', current: null }])
  assert.equal(p.files.some((file) => file.rel === 'references/guide.md'), false)
  assert.equal(p.targetMarkdown.includes('references/narrow-a-guide.md and again references/narrow-a-guide.md'), true)
  assert.equal(p.targetMarkdown.split('references/narrow-a-guide.md').length - 1, 2)
  assert.equal(p.targetMarkdown.split('references/guide.md').length - 1, 0)
  const oldTokenRemaining = p.targetMarkdown.split('references/guide.md').length - 1
  assert.equal(oldTokenRemaining, 0)
  assert.equal(c.target.expected.bothOccurrencesRewritten, true)
  assert.equal(p.targetMarkdown, '---\nname: umbrella\ndescription: umbrella body\n---\n\n# umbrella\n\nBody of umbrella.\n<!-- consolidated from narrow-a at ' + at + ' -->\n# narrow-a\n\nBody of narrow-a.\nSee references/narrow-a-guide.md and again references/narrow-a-guide.md for detail.\n')
  assert.equal(validateSkillFrontmatter(p.targetMarkdown, 'umbrella').ok, true)
  assert.deepEqual(p.archives.map((archive) => [archive.source, archive.archiveDir, archive.absorbedInto, archive.archiveName, archive.archiveReason]), [
    ['narrow-a', 'narrow-a', 'umbrella', 'narrow-a\n', `${at}: Consolidated into umbrella\n`],
  ])
  assert.equal(p.archives[0].paths.includes('skills/narrow-a/references/guide.md'), true)
  assert.equal(p.rewrites[0].edits, 1)
  assert.equal(p.rewrites[0].moves.length, 1)
})

test('consolidate-reference-crlf: CRLF umbrella keeps CRLF-only pointer block; demoted file is LF with comment; source archived (CS-15)', () => {
  const c = caseOf('consolidate-reference-crlf')
  const at = '2026-12-15T00:00:00.000Z'
  const umbrella = '---\r\nname: umbrella\r\ndescription: U.\r\n---\r\n\r\n# Umbrella\r\n\r\nKeep.\r\n'
  const narrow = '---\nname: narrow-a\ndescription: narrow-a body\n---\n\n# narrow-a\n\nBody of narrow-a.\n'
  const plan = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: [] },
    sources: [{ name: 'narrow-a', markdown: narrow, listing: [] }],
    mode: 'reference', at,
  })
  assert.ok(plan.ok, JSON.stringify(plan))
  const p = plan.plan
  assert.equal(p.targetMarkdown, '---\r\nname: umbrella\r\ndescription: U.\r\n---\r\n\r\n# Umbrella\r\n\r\nKeep.\r\n\r\n> 详见 references/narrow-a.md\r\n')
  assert.equal(c.target.expected.umbrellaNoMixedEol, true)
  assert.equal(p.targetMarkdown.replace(/\r\n/g, '').includes('\n'), false)
  assert.equal(p.targetMarkdown.includes('> 详见 references/narrow-a.md'), true)
  assert.deepEqual(p.pointerBlocks, [['> 详见 references/narrow-a.md']])
  assert.deepEqual(p.files, [{ rel: 'references/narrow-a.md', content: `<!-- demoted from narrow-a at ${at} -->\n# narrow-a\n\nBody of narrow-a.\n`, current: null }])
  assert.equal(p.files[0].content.includes('\r'), false)
  assert.deepEqual(p.archives.map((archive) => archive.source), c.old.archived)
  assert.equal(validateSkillFrontmatter(p.targetMarkdown, 'umbrella').ok, true)
})

test('citation scan boundaries: file-base resolution, traversal, URL/prose/fence, fragments, unverified, budget', () => {
  const files = ['references/x.md', 'references/archive/old.md', 'templates/a.tmpl', 'scripts/build.mjs']
  const scan = (content: string, list: readonly string[] = files): ReturnType<typeof indexReferences> => indexReferences({ content, file: 'SKILL.md', files: list })
  assert.deepEqual(scan('见 references/x.md 与 templates/a.tmpl').refs.map((ref) => ref.target), ['references/x.md', 'templates/a.tmpl'])
  assert.deepEqual(scan('见 references/missing.md').dangling.map((ref) => ref.target), ['references/missing.md'])
  assert.deepEqual(scan('历史见 references/archive/old.md').dangling, [])
  assert.deepEqual(scan('见 https://example.com/references/z.md 的说明').refs.map((ref) => ref.kind), ['url'])
  assert.deepEqual(scan('合法分类名 `skills/scripts/foo.py` 仍在').refs.map((ref) => ref.kind), ['foreign'])
  assert.deepEqual(scan('跑 npm run scripts/build.mjs 即可').refs.map((ref) => ref.kind), ['prose'])
  const fenced = scan('示例：\n\n```\nnode scripts/build.mjs\nreferences/whatever.md\n```\n')
  assert.deepEqual(fenced.refs.map((ref) => ref.kind), ['fence', 'fence'])
  assert.deepEqual(scan('见 references/x.md。以及 references/x.md, 结束').refs.map((ref) => ref.target), ['references/x.md'])
  const frag = scan('见 references/x.md#section-2')
  assert.equal(frag.refs[0]?.target, 'references/x.md')
  assert.equal(frag.refs[0]?.fragment, 'section-2')
  assert.deepEqual(scan('见 ./references/x.md').refs.map((ref) => ref.kind), ['foreign'])
  assert.deepEqual(scan('布局：references/templates/scripts 三类子目录').refs.map((ref) => ref.kind), ['prose'])
  assert.deepEqual(scan('历史见 references/archive/old.md', ['references/archive']).unverified.map((ref) => ref.target), ['references/archive/old.md'])
  assert.equal(scan('references/x.md 与 references/x.md').refs.length, 1)
  const many = Array.from({ length: 30 }, (_, index) => `- references/f${index}.md`).join('\n')
  const limited = indexReferences({ content: many, file: 'SKILL.md', files: [], budget: 5 })
  assert.equal(limited.truncated, true)
  assert.equal(limited.refs.length, 5)
  assert.deepEqual(scan(''), { refs: [], dangling: [], unverified: [], foreign: [], truncated: false })

  // File-base: relative to the containing support file's directory.
  const support = ['references/proxy.md', 'references/sub/x.md', 'templates/a.tmpl', 'scripts/build.mjs']
  const scanFile = (content: string, file = 'references/alpha.md'): ReturnType<typeof indexReferences> => indexReferences({ content, file, files: support })
  assert.deepEqual(scanFile('See [proxy.md](proxy.md) and ../templates/a.tmpl and sub/x.md.').refs.map((ref) => ref.target), ['references/proxy.md', 'templates/a.tmpl', 'references/sub/x.md'])
  assert.equal(scanFile('See [proxy.md](proxy.md) and ../templates/a.tmpl and sub/x.md.').refs.every((ref) => ref.base === 'file'), true)
  assert.deepEqual(scanFile('See references/proxy.md for the proxy notes.').dangling.map((ref) => ref.target), ['references/references/proxy.md'])
  assert.deepEqual(scanFile('See [gone.md](gone.md).').dangling.map((ref) => ref.target), ['references/gone.md'])
  assert.deepEqual(scanFile('见 gone.md for more.').refs.map((ref) => ref.kind), ['foreign'])
  for (const content of ['see ../../etc/x.md', 'see ../..//references/x.md']) {
    const report = scanFile(content)
    assert.deepEqual(report.dangling, [])
    assert.equal(report.refs.every((ref) => ref.target === null), true)
  }
  assert.deepEqual(scanFile('见 proxy.md。以及 proxy.md, 结束').refs.map((ref) => ref.target), ['references/proxy.md'])
  assert.deepEqual(indexReferences({ content: 'see ../proxy.md and ../sub/x.md', file: 'references/archive/old.md', files: support }).refs.map((ref) => ref.target), ['references/proxy.md', 'references/sub/x.md'])
  const hookless = 'y'.repeat(200_000)
  assert.deepEqual(indexReferences({ content: hookless, file: 'SKILL.md', files: [] }).refs, [])
})

test('relativeCitationPath + support/external scanners + hooks (one rewrite rule, one token scan)', () => {
  assert.equal(relativeCitationPath('references/alpha.md', 'references/proxy.md'), 'proxy.md')
  assert.equal(relativeCitationPath('references/alpha.md', 'references/sub/x.md'), 'sub/x.md')
  assert.equal(relativeCitationPath('references/alpha.md', 'templates/a.tmpl'), '../templates/a.tmpl')
  assert.equal(relativeCitationPath('references/archive/old.md', 'references/proxy.md'), '../proxy.md')
  assert.equal(relativeCitationPath('SKILL.md', 'references/proxy.md'), 'references/proxy.md')
  assert.equal(relativeCitationPath('references/alpha.md', 'references/alpha.md'), 'alpha.md')
  assert.deepEqual(scanSupportRefs('See references/a.md, templates/t.tmpl, scripts/s.sh, assets/x.png, ../shared/e.md, references/../x.md'), ['references/a.md', 'templates/t.tmpl', 'scripts/s.sh', 'assets/x.png'])
  assert.deepEqual(scanExternalRefs('See ../shared/doc.md and /abs/ext.py and /api/v1/pairs and /usr/bin/env and note ../x and again ../shared/doc.md.'), ['../shared/doc.md', '/abs/ext.py'])
  const hooks = scanBodyHooks('- schema 校验失败怎么办 → references/x.md\n<!-- keep: references/y.md 等上游修复 -->\n')
  assert.deepEqual(hooks.targets, ['references/x.md'])
  assert.equal(hooks.kept.get('references/y.md'), '等上游修复')
})

test('issue #35: code identifiers and angle-bracket docs in support files are never citations', () => {
  const codeFiles = ['scripts/x.py', 'scripts/y.py', 'scripts/z.py']
  const codeCases: Array<[string, string, string[]]> = [
    ['scripts/x.py', 'import sys\nsys.exit(main(sys.argv))\n', ['scripts/x.py']],
    ['scripts/y.py', 'home = find_home(args.home)\nnote_path = Path(args.file)\n', ['scripts/y.py']],
    ['scripts/z.py', 'Usage: python z.py <doc.docx>\n', ['scripts/z.py']],
  ]
  for (const [file, content, files] of codeCases) {
    const report = indexReferences({ content, file, files })
    assert.deepEqual(report.dangling.map((ref) => ref.target), [], `${file}: no false dangling citation`)
    assert.deepEqual(report.refs.filter((ref) => ref.kind === 'citation'), [], `${file}: no citations from syntax`)
    assert.equal(report.refs.some((ref) => ref.raw === 'sys.argv' || ref.raw === 'args.home' || ref.raw === 'args.file' || ref.raw === 'doc.docx'), false, `${file}: code tokens are not extracted`)
  }
  // explicit support-rooted and ./ ../ paths in scripts still count (relative to the script directory)
  const explicit = indexReferences({ content: 'Load ../references/guide.md and ./helper.py; python scripts/run.py\n', file: 'scripts/z.py', files: ['scripts/z.py', 'scripts/helper.py', 'references/guide.md'] })
  assert.deepEqual(explicit.refs.filter((ref) => ref.kind === 'citation').map((ref) => `${ref.raw}->${ref.target}`), ['../references/guide.md->references/guide.md', './helper.py->scripts/helper.py'])
  assert.deepEqual(explicit.dangling, [])
  // markdown support docs: calls and angle-bracket placeholders are not links; real Markdown links remain citations
  const md = indexReferences({ content: 'Call main(sys.argv) and see <doc.docx>.\nSee [guide](../references/guide.md) and [gone](gone.md).\n`main(sys.argv)` and `sub/x.md`.\n', file: 'references/notes.md', files: ['references/notes.md', 'references/guide.md', 'references/sub/x.md'] })
  assert.deepEqual(md.dangling.map((ref) => ref.target), ['references/gone.md'])
  assert.deepEqual(md.refs.filter((ref) => ref.kind === 'citation').map((ref) => `${ref.raw}->${ref.target}`), ['../references/guide.md->references/guide.md', 'gone.md->references/gone.md'])
  assert.equal(md.refs.filter((ref) => ref.raw === 'sys.argv' || ref.raw === 'doc.docx').every((ref) => ref.kind === 'foreign'), true, 'markdown code/prose identifiers stay foreign, never citations')
  // a fenced example and inline-code bare name do not become citations; explicit support path in inline code still points at the file
  const fenced = indexReferences({ content: '```\nmain(sys.argv)\n[gone](gone.md)\n```\n`main(sys.argv)` `sub/x.md` `../references/guide.md`\n', file: 'references/notes.md', files: ['references/notes.md', 'references/guide.md', 'references/sub/x.md'] })
  assert.deepEqual(fenced.dangling, [])
  assert.deepEqual(fenced.refs.filter((ref) => ref.kind === 'citation').map((ref) => `${ref.raw}->${ref.target}`), ['../references/guide.md->references/guide.md'])
  // markdown docs with an angle-wrapped real support path still point at it explicitly
  const angle = indexReferences({ content: 'See <references/guide.md>.\n', file: 'SKILL.md', files: ['references/guide.md'] })
  assert.deepEqual(angle.dangling, [])
})

test('markdown reference definitions, nested image links and footnotes keep accurate destinations', () => {
  const ref = indexReferences({ content: '[guide]: <./guide.md>\n[missing]: <./missing.md>\n[^1]: setup.py runs the build\n', file: 'references/notes.md', files: ['references/notes.md', 'references/guide.md'] })
  assert.deepEqual(ref.refs.filter((item) => item.kind === 'citation').map((item) => `${item.raw}->${item.target}`), ['./guide.md->references/guide.md', './missing.md->references/missing.md'])
  assert.deepEqual(ref.dangling.map((item) => item.target), ['references/missing.md'])
  assert.equal(ref.refs.some((item) => item.raw === 'setup.py' && item.kind === 'citation'), false, 'footnote labels are not reference definitions')
  const nested = indexReferences({ content: '[![alt](./missing.png)](./page.md)\n', file: 'references/notes.md', files: ['references/notes.md'] })
  assert.deepEqual(nested.refs.filter((item) => item.kind === 'citation').map((item) => item.target), ['references/missing.png', 'references/page.md'])
  assert.deepEqual(nested.dangling.map((item) => item.target), ['references/missing.png', 'references/page.md'])
})
