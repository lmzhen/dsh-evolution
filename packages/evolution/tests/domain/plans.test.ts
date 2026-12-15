import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { EvolutionError } from '../../src/shared/errors.ts'
import { parseSkillDoc, readSkillDoc, renderSkillDoc, validateSkillFrontmatter } from '../../src/domain/skills/skill-doc.ts'
import {
  applyReferenceRewrite, assertNoOldToken, describeReferenceRewrite, planReferenceRewrite, planRehoming, rewriteCitationsToFile,
} from '../../src/domain/skills/reference-rewrite.ts'
import {
  applyExtractPlan, annotateExternalSupport, externalTargetPathFor, makeExternalSupportFile, planExtract, projectExtractBodies,
} from '../../src/domain/skills/extract-plan.ts'
import { projectRestructure, validateRestructureTarget } from '../../src/domain/skills/restructure-plan.ts'
import { planConsolidate } from '../../src/domain/skills/consolidate-plan.ts'

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const owner = { mode: 'covered', name: 'target', triggerCovers: true, outcomeCovers: true, reason: 'covered' }
const AT = '2026-12-15T00:00:00.000Z'
const docOf = (name: string, description: string, body = '# Body\n\nText.'): string => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`
const extractBase = {
  sourceName: 'source', targetName: 'target', targetExists: true, outcome: 'extract' as const, owner,
  requests: [{ heading: 'Details' }], external: [],
}

test('planRehoming: free paths stay, collisions get <source>- prefix, double collisions get -2-, unsafe refused', () => {
  assert.deepEqual(planRehoming(['references/a.md', 'templates/t.tmpl'], ['references/b.md'], 'src'), {
    moves: [{ from: 'references/a.md', to: 'references/a.md' }, { from: 'templates/t.tmpl', to: 'templates/t.tmpl' }], collisions: [], unsafe: [],
  })
  const collide = planRehoming(['references/a.md'], ['references/a.md'], 'src')
  assert.deepEqual(collide, { moves: [{ from: 'references/a.md', to: 'references/src-a.md' }], collisions: ['references/a.md'], unsafe: [] })
  const twice = planRehoming(['references/a.md'], ['references/a.md', 'references/src-a.md'], 'src')
  assert.deepEqual(twice.moves, [{ from: 'references/a.md', to: 'references/src-2-a.md' }])
  const unsafe = planRehoming(['../x.md', 'references/nul.md'], [], 'src')
  assert.deepEqual(unsafe.moves, [])
  assert.deepEqual(unsafe.unsafe, ['../x.md', 'references/nul.md'])
})

test('planReferenceRewrite/applyReferenceRewrite: full-line rewrite, literal tokens, fragments, lineText STALE, no lost refs', () => {
  const content = 'Intro\nSee references/a.md and again references/a.md for detail.\nTail\n'
  const plan = planReferenceRewrite({
    content, files: ['references/a.md'], moves: [{ from: 'references/a.md', to: 'references/b.md' }], targetFiles: ['references/b.md'],
  })
  assert.equal(plan.edits.length, 1)
  assert.deepEqual(plan.edits[0], { line: 2, from: 'references/a.md', to: 'references/b.md', raw: 'references/a.md', lineText: 'See references/a.md and again references/a.md for detail.' })
  assert.deepEqual(plan.moves, [{ from: 'references/a.md', to: 'references/b.md' }])
  assert.deepEqual(plan.unresolved, [])
  assert.deepEqual(plan.residualDangling, [])
  const rewritten = applyReferenceRewrite(content, plan.edits)
  assert.equal(rewritten, 'Intro\nSee references/b.md and again references/b.md for detail.\nTail\n')
  assert.deepEqual(assertNoOldToken(rewritten, plan.edits), { ok: true })
  assert.equal(rewritten.split('references/a.md').length - 1, 0)
  assert.equal(rewritten.split('references/b.md').length - 1, 2)
  // No reference is lost: the rewritten line still resolves to the destination.
  // A first-occurrence style rewrite is rejected by the old-token invariant (CS-03).
  const buggy = 'Intro\nSee references/b.md and again references/a.md for detail.\nTail\n'
  assert.deepEqual(assertNoOldToken(buggy, plan.edits), { ok: false, code: 'old-token-remaining', remaining: [{ line: 2, raw: 'references/a.md' }] })
  // Fragments stay attached to the rewritten token; CRLF line endings survive.
  const fragPlan = planReferenceRewrite({ content: 'See references/a.md#sec-2.\r\n', files: ['references/a.md'], moves: [{ from: 'references/a.md', to: 'references/b.md' }], targetFiles: ['references/b.md'] })
  assert.equal(applyReferenceRewrite('See references/a.md#sec-2.\r\n', fragPlan.edits), 'See references/b.md#sec-2.\r\n')
  // lineText is identity: a changed or missing line is a typed STALE, never a positional blind edit.
  const stale = (): void => { applyReferenceRewrite('Intro\nChanged line\nTail\n', plan.edits) }
  assert.throws(stale, (error: unknown) => error instanceof EvolutionError && error.code === 'STALE' && error.params.reason === 'rewrite-line-changed' && error.params.line === 2)
  const missing = (): void => { applyReferenceRewrite('Intro', plan.edits) }
  assert.throws(missing, (error: unknown) => error instanceof EvolutionError && error.code === 'STALE' && error.params.reason === 'rewrite-line-missing')
  // Identity move: no edit, the move is still kept as the file the body needs.
  const identity = planReferenceRewrite({ content: 'See references/a.md.\n', files: ['references/a.md'], moves: [{ from: 'references/a.md', to: 'references/a.md' }], targetFiles: ['references/a.md'] })
  assert.deepEqual(identity.edits, [])
  assert.deepEqual(identity.moves, [{ from: 'references/a.md', to: 'references/a.md' }])
  // Uncited moves are dropped; cited files the target cannot prove are reported (unresolved / residualDangling).
  const unused = planReferenceRewrite({ content: 'No citations here.\n', files: ['references/a.md'], moves: [{ from: 'references/a.md', to: 'references/b.md' }], targetFiles: ['references/b.md'] })
  assert.deepEqual(unused.moves, [])
  assert.deepEqual(unused.edits, [])
  const unproven = planReferenceRewrite({ content: 'See references/a.md.\n', files: ['references/a.md'], moves: [], targetFiles: [] })
  assert.deepEqual(unproven.unresolved, ['references/a.md'])
  assert.deepEqual(unproven.residualDangling, ['references/a.md'])
  const absent = planReferenceRewrite({ content: 'See references/missing.md.\n', files: [], moves: [], targetFiles: [] })
  assert.deepEqual(absent.unresolved, [])
  assert.deepEqual(absent.residualDangling, ['references/missing.md'])
  assert.match(describeReferenceRewrite(plan), /re-home 1 file\(s\).*rewrite 1 reference\(s\)/)
  // Self-move: old token occurrences are legitimately part of the destination.
  const selfEdit = [{ line: 1, from: 'references/a.md', to: 'references/a.md', raw: 'references/a.md', lineText: 'See references/a.md and references/a.md' }]
  assert.deepEqual(assertNoOldToken('See references/a.md and references/a.md', selfEdit), { ok: true })
  // CRLF support-file rewrite keeps `\r`.
  assert.equal(rewriteCitationsToFile('See references/proxy.md and references/proxy.md.\r\n', 'references/details.md'), 'See proxy.md and proxy.md.\r\n')
  assert.equal(rewriteCitationsToFile('[p](references/proxy.md)', 'references/details.md'), '[p](proxy.md)')
})

test('extract boundaries: owner/target/parent/closure refusals and external provenance', () => {
  const body = '\n\n# Source\n\nIntro.\n\n## Details\n\nA detail. See references/guide.md.\n\n## Notes\n\nKeep.\n'
  const base = { ...extractBase, body, sourceFiles: ['references/guide.md'], targetFiles: [] }
  const gap = planExtract({ ...base, targetExists: false, outcome: 'owner-gap', owner: { mode: 'owner-gap', neededOwner: 'target', triggerCovers: false, outcomeCovers: false, reason: 'none' } })
  assert.equal(gap.ok, true)
  assert.ok(gap.ok && gap.plan.support.exclusive.length === 0 && gap.plan.targetSupportAnchors.length === 0)
  assert.equal(gap.ok && gap.plan.pointer, 'This capability now lives in target; project-specific facts stay here.')
  assert.equal(planExtract({ ...base, outcome: 'owner-gap', owner }).ok, false)
  assert.equal((planExtract({ ...base, outcome: 'owner-gap', owner: { mode: 'owner-gap', triggerCovers: false, outcomeCovers: false, reason: 'x' } }) as any).code, 'owner-gap-needed-owner')
  assert.equal((planExtract({ ...base, owner: { ...owner, outcomeCovers: false } }) as any).code, 'owner-not-covered')
  assert.equal((planExtract({ ...base, targetExists: false }) as any).code, 'target-missing')
  assert.equal((planExtract({ ...base, requests: [{ heading: 'Nope' }] }) as any).code, 'heading-missing')
  assert.equal((planExtract({ ...base, requests: [] }) as any).code, 'part-empty')
  // A parent left with only headings and the pointer is refused as hollow (the pointer is always in the residual, so the empty branch is defensive).
  assert.equal((planExtract({ ...base, body: '\n\n## Details\n\nA detail.\n', requests: [{ heading: 'Details' }] }) as any).code, 'parent-hollow-heading')
  assert.equal((planExtract({ ...base, body: '\n\n# Source\n\n## Details\n\nA detail.\n', requests: [{ heading: 'Details' }] }) as any).code, 'parent-hollow-heading')
  assert.equal((planExtract({ ...base, sourceFiles: [] }) as any).code, 'support-unresolved')
  assert.equal((planExtract({ ...base, sourceFiles: null }) as any).code, 'support-unknown')
  assert.equal((planExtract({ ...base, targetFiles: null }) as any).code, 'support-unknown')
  // rehome destination that would be an invalid support path is refused, never emitted as an orphan.
  const unsafe = planExtract({ ...base, body: '\n\n# Source\n\nIntro.\n\n## Details\n\nSee references/nul.md for detail.\n', sourceFiles: ['references/nul.md'] })
  assert.equal(unsafe.ok, false)
  assert.equal((unsafe as any).code, 'rehome-target-unsafe')
  // External target must stay inside support dirs; collisions refuse; missing external warns instead of refusing.
  const extBody = '\n\n# Source\n\nIntro.\n\n## Details\n\nSee ../shared/ext.md for detail.\n'
  const extFile = makeExternalSupportFile('../shared/ext.md', 'shared/ext.md', '# Ext\n')
  assert.equal((planExtract({ ...base, body: extBody, external: [{ ...extFile, targetPath: 'references/../x.md' }] }) as any).code, 'external-target-unsafe')
  assert.equal((planExtract({ ...base, body: extBody, external: [{ ...extFile, targetPath: 'references/nul.md' }] }) as any).code, 'external-target-unsafe')
  assert.equal((planExtract({ ...base, body: extBody, external: [extFile], targetFiles: ['references/ext.md'] }) as any).code, 'external-collision')
  const warned = planExtract({ ...base, body: extBody, external: [] })
  assert.equal(warned.ok, true)
  assert.deepEqual(warned.ok && warned.plan.warnings, ['external-support-not-copied: ../shared/ext.md'])
  assert.equal(warned.ok && warned.plan.parts[0].movedText.includes('../shared/ext.md'), true)
  // External helpers: root-relative provenance only, annotation per extension, sha over annotated bytes.
  assert.equal(externalTargetPathFor('../shared/ext.md'), 'references/ext.md')
  assert.equal(externalTargetPathFor('/abs/scripts/run.sh'), 'scripts/run.sh')
  assert.equal(externalTargetPathFor('../other/deep/note.md'), 'references/note.md')
  assert.equal(annotateExternalSupport('# Ext\n', 'shared/ext.md'), '<!-- external source: shared/ext.md -->\n\n# Ext\n')
  assert.equal(annotateExternalSupport('#!/bin/sh\necho hi\n', 'bin/tool.sh'), '#!/bin/sh\n# external source: bin/tool.sh\necho hi\n')
  assert.equal(annotateExternalSupport('print(1)\n', 'lib/a.py'), '# external source: lib/a.py\nprint(1)\n')
  assert.equal(annotateExternalSupport('const x = 1\n', 'web/a.ts'), '// external source: web/a.ts\nconst x = 1\n')
  assert.equal(annotateExternalSupport('plain\n', 'data/a.txt'), 'plain\n')
  const ext = makeExternalSupportFile('../shared/ext.md', 'shared/ext.md', '# Ext\n')
  assert.equal(ext.provenance, 'external:shared/ext.md')
  assert.equal(ext.sha256, sha256(ext.content))
  assert.equal(JSON.stringify(ext).includes('D:/'), false)
  assert.equal(JSON.stringify(ext).includes('D:\\\\'), false)
})

test('extract projection/apply: CS-01 BOM+CRLF through the codec; doc anchors stale; target heading collision; terminal bytes (CS-04)', () => {
  const srcBom = '\uFEFF' + docOf('source', 'Source with BOM', '# Source\n\nIntro.\n\n## Details\n\nSee references/a.md and references/a.md for detail.\n\n## Notes\n\nKeep.').replace(/\n/g, '\r\n')
  const tgt = docOf('target', 'Target', '# Target\n\nBody.').replace(/\n/g, '\r\n')
  const doc = parseSkillDoc(srcBom)
  assert.ok(doc !== null)
  const plan = planExtract({
    ...extractBase, body: doc.body, requests: [{ heading: 'Details' }],
    sourceFiles: ['references/a.md'], targetFiles: ['references/a.md'], sourceMd: srcBom, targetMd: tgt,
  })
  assert.ok(plan.ok, JSON.stringify(plan))
  const p = plan.plan
  assert.equal(p.parts[0].movedText, '## Details\n\nSee references/source-a.md and references/source-a.md for detail.\n')
  assert.equal(p.parts[0].bytes, Buffer.byteLength(p.parts[0].movedText, 'utf8'))
  assert.equal(p.parts[0].sha256, sha256(p.parts[0].movedText))
  const projected = projectExtractBodies(p, srcBom, tgt)
  assert.ok(projected.ok)
  assert.equal(projected.projection.sourceAfter.startsWith('\uFEFF'), false)
  assert.equal(projected.projection.sourceAfter.includes('---\r\n'), true)
  assert.equal(projected.projection.targetAfter.startsWith('\uFEFF'), false)
  assert.equal(projected.projection.targetAfter.replace(/\r\n/g, '').includes('\n'), false)
  assert.equal(projected.projection.targetAfter.includes('See references/source-a.md and references/source-a.md for detail.\r\n'), true)
  assert.equal(validateSkillFrontmatter(projected.projection.sourceAfter, 'source').ok, true)
  assert.equal(validateSkillFrontmatter(projected.projection.targetAfter, 'target').ok, true)
  // Document anchors: source/target drift is a typed STALE; unknown target support is fail-closed.
  const freshDoc = parseSkillDoc(srcBom)
  assert.ok(freshDoc !== null)
  const cleanPlan = planExtract({
    ...extractBase, body: freshDoc.body, requests: [{ heading: 'Details' }],
    sourceFiles: ['references/a.md'], targetFiles: ['references/a.md'], sourceMd: srcBom, targetMd: tgt,
  })
  assert.ok(cleanPlan.ok)
  const sourceStale = applyExtractPlan({ plan: cleanPlan.plan, sourceMd: srcBom + ' ', targetMd: tgt, targetSupportNow: {} })
  assert.deepEqual([sourceStale.ok, sourceStale.ok ? '' : sourceStale.code, sourceStale.ok ? '' : sourceStale.reason], [false, 'STALE', 'source-changed'])
  const targetStale = applyExtractPlan({ plan: cleanPlan.plan, sourceMd: srcBom, targetMd: tgt + ' ', targetSupportNow: {} })
  assert.deepEqual([targetStale.ok, targetStale.ok ? '' : targetStale.code, targetStale.ok ? '' : targetStale.reason], [false, 'STALE', 'target-changed'])
  const targetHasHeading = projectExtractBodies(cleanPlan.plan, srcBom, docOf('target', 'Target', '# Target\n\n## Details\n\nAlready here.'))
  assert.deepEqual([targetHasHeading.ok, targetHasHeading.ok ? '' : targetHasHeading.code], [false, 'target-heading'])
  assert.equal(projectExtractBodies(cleanPlan.plan, 'no frontmatter', tgt).ok, false)
  assert.equal(projectExtractBodies(cleanPlan.plan, srcBom, 'no frontmatter').ok, false)
  // A present destination baseline is recorded as its plan-time hash and checked at apply time.
  const anchored = planExtract({
    ...extractBase, body: freshDoc.body, requests: [{ heading: 'Details' }],
    sourceFiles: ['references/a.md'], targetFiles: ['references/a.md'], targetSupport: { 'references/source-a.md': '# existing\n' }, sourceMd: srcBom, targetMd: tgt,
  })
  assert.ok(anchored.ok)
  assert.deepEqual(anchored.ok && anchored.plan.targetSupportAnchors, [{ from: 'references/a.md', to: 'references/source-a.md', expectedHash: sha256('# existing\n') }])
  const sameBaseline = applyExtractPlan({ plan: anchored.plan, sourceMd: srcBom, targetMd: tgt, targetSupportNow: { 'references/source-a.md': '# existing\n' } })
  assert.equal(sameBaseline.ok, true)
  const movedBaseline = applyExtractPlan({ plan: anchored.plan, sourceMd: srcBom, targetMd: tgt, targetSupportNow: { 'references/source-a.md': '# changed\n' } })
  assert.deepEqual([movedBaseline.ok, movedBaseline.ok ? '' : movedBaseline.code, movedBaseline.ok ? '' : movedBaseline.params.path], [false, 'SUPPORT_CHANGED', 'references/source-a.md'])
})

test('restructure boundaries: CS-01 BOM/CRLF plan, unknown listing, policy refuse, missing support, move validation, sub-block, warnings', () => {
  const crlfBom = '\uFEFF' + ['---', 'name: demo-skill', 'description: D.', '---', '', '# Demo', '', 'Intro.', '', '## Details', '', 'See references/proxy.md and references/proxy.md.', '', '## Notes', '', 'Keep.'].join('\r\n') + '\r\n'
  const planned = projectRestructure({ markdown: crlfBom, moves: [{ heading: 'Details', toFile: 'references/details.md' }], files: ['references/proxy.md'], current: new Map() })
  assert.ok(planned.ok, JSON.stringify(planned))
  assert.equal(planned.source, crlfBom)
  assert.equal(planned.source?.startsWith('\uFEFF'), true)
  assert.equal(planned.markdown?.startsWith('\uFEFF'), false)
  assert.equal(planned.markdown?.replace(/\r\n/g, '').includes('\n'), false)
  assert.ok(planned.markdown?.includes('> 详见 references/details.md\r\n'))
  assert.deepEqual(planned.files, [{ rel: 'references/details.md', content: '## Details\n\nSee proxy.md and proxy.md.\n', current: null }])
  assert.equal(planned.body.includes('\r'), false)
  assert.equal(validateSkillFrontmatter(planned.markdown ?? '', 'demo-skill').ok, true)
  // Unknown listing: citations are not validated and the pointer keeps the root-view link list.
  const unknown = projectRestructure({ body: '# D\n\n## Details\n\nSee references/proxy.md.\n', moves: [{ heading: 'Details', toFile: 'references/details.md' }], files: null, current: new Map() })
  assert.ok(unknown.ok)
  assert.ok(unknown.body.includes('> 详见 references/details.md\n> 本节引用：references/proxy.md\n'))
  assert.equal(unknown.warnings.some((warning) => warning.includes('支撑文件列表不可读')), true)
  // refuse policy: moving a section that cites any support file is refused; a section with no refs still moves.
  const refuse = projectRestructure({ body: '# D\n\n## Details\n\nSee references/proxy.md.\n', moves: [{ heading: 'Details', toFile: 'references/details.md' }], files: ['references/proxy.md'], current: new Map(), citationPolicy: 'refuse' })
  assert.equal(refuse.ok, false)
  assert.match((refuse as any).message, /引用了会留在原地的支撑文件/)
  assert.equal(projectRestructure({ body: '# D\n\n## Details\n\nNo refs.\n', moves: [{ heading: 'Details', toFile: 'references/details.md' }], files: [], current: new Map(), citationPolicy: 'refuse' }).ok, true)
  // verify policy: a moved section citing an absent support file is refused.
  const missing = projectRestructure({ body: '# D\n\n## Details\n\nSee references/absent.md.\n', moves: [{ heading: 'Details', toFile: 'references/details.md' }], files: [], current: new Map() })
  assert.equal(missing.ok, false)
  assert.match((missing as any).message, /references\/absent\.md/)
  // Move shape: empty, too many, target whitelist, reserved devices, traversal, empty heading, unpaired anchors.
  for (const bad of ['references/sub/x.md', 'templates/x.md', 'references/../x.md', 'references/nul.md', 'references/UPPER.md', 'references/']) {
    assert.notEqual(validateRestructureTarget(bad), null, `must refuse ${bad}`)
  }
  assert.equal(validateRestructureTarget('references/valid-topic_1.md'), null)
  assert.equal(projectRestructure({ body: '# D\n\n## A\n\nx\n', moves: [], files: [], current: new Map() }).ok, false)
  const six = Array.from({ length: 6 }, (_, index) => ({ heading: 'A', toFile: `references/a${index}.md` }))
  assert.equal(projectRestructure({ body: '# D\n\n## A\n\nx\n', moves: six, files: [], current: new Map() }).ok, false)
  assert.equal(projectRestructure({ body: '# D\n\n## A\n\nx\n', moves: [{ heading: '', toFile: 'references/a.md' }], files: [], current: new Map() }).ok, false)
  assert.equal(projectRestructure({ body: '# D\n\n## A\n\nx\n', moves: [{ heading: 'A', start: 'x', toFile: 'references/a.md' }], files: [], current: new Map() }).ok, false)
  // Sub-block move keeps the heading and moves exactly the anchored lines.
  const sub = projectRestructure({ body: '# D\n\n## Details\n\n- a\n- b\n- c\n\n## Notes\n\nKeep.\n', moves: [{ heading: 'Details', start: '- b', end: '- b', toFile: 'references/details.md' }], files: [], current: new Map() })
  assert.ok(sub.ok)
  assert.equal(sub.body.includes('## Details'), true)
  assert.equal(sub.body.includes('- a'), true)
  assert.equal(sub.body.includes('- c'), true)
  assert.equal(sub.body.includes('- b'), false)
  assert.deepEqual(sub.files, [{ rel: 'references/details.md', content: '- b', current: null }])
  // Two moves into one destination append in request order; a prose cross-reference warns (pointer lines are skipped).
  const two = projectRestructure({ body: '# D\n\nSee A above.\n\n## A\n\nfirst\n\n## B\n\nsecond\n', moves: [{ heading: 'A', toFile: 'references/x.md' }, { heading: 'B', toFile: 'references/x.md' }], files: [], current: new Map() })
  assert.ok(two.ok)
  assert.equal(two.files[0].content, '## A\n\nfirst\n\n\n## B\n\nsecond\n')
  assert.equal(two.warnings.length, 1)
  assert.match(two.warnings[0], /已搬走的章节「A」/)
})

test('consolidate boundaries: policies, CS-10 unknown listing, support errors, reference re-homing, baselines, archive names', () => {
  const umbrella = docOf('umbrella', 'Umbrella body', '# umbrella\n\nBody of umbrella.')
  const narrow = docOf('narrow-a', 'Narrow body', '# narrow-a\n\nSee references/guide.md and references/guide.md for detail.')
  const source = { name: 'narrow-a', markdown: narrow, listing: ['references/guide.md'], support: { 'references/guide.md': '# narrow guide\n' } }
  const target = { name: 'umbrella', markdown: umbrella, listing: ['references/guide.md'], support: { 'references/guide.md': '# umbrella guide\n' } }
  // policy off: old refusal; policy plan (default): refusal carries the rewrite plan; nothing is written.
  const off = planConsolidate({ target, sources: [source], mode: 'append', referenceRewrite: 'off', at: AT })
  assert.equal(off.ok, false)
  assert.equal((off as any).code, 'reference-rewrite-off')
  const planOnly = planConsolidate({ target, sources: [source], mode: 'append', at: AT })
  assert.equal(planOnly.ok, false)
  assert.equal((planOnly as any).code, 'reference-rewrite-plan')
  assert.match((planOnly as any).message, /plan: re-home 1 file\(s\).*renamed: references\/guide\.md->references\/narrow-a-guide\.md.*rewrite 1 reference\(s\)/)
  assert.equal((planOnly as any).rewrites.length, 1)
  // A source with neither support files nor refs appends under the default policy.
  const plain = docOf('plain', 'Plain', '# plain\n\nPlain body.')
  const appended = planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'plain', markdown: plain, listing: [] }], mode: 'append', at: AT })
  assert.ok(appended.ok, JSON.stringify(appended))
  assert.equal(appended.plan.targetMarkdown, umbrella.trimEnd() + `\n<!-- consolidated from plain at ${AT} -->\n# plain\n\nPlain body.\n`)
  assert.equal(appended.plan.files.length, 0)
  // A source carrying an uncited support file under apply: the file stays with the archive, nothing is copied.
  const uncited = planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'carrier', markdown: docOf('carrier', 'Carrier', '# carrier\n\nBody.'), listing: ['references/extra.md'], support: { 'references/extra.md': '# extra\n' } }], mode: 'append', referenceRewrite: 'apply', at: AT })
  assert.ok(uncited.ok)
  assert.equal(uncited.plan.files.length, 0)
  assert.equal(uncited.plan.archives[0].paths.includes('skills/carrier/references/extra.md'), true)
  assert.equal(uncited.plan.rewrites.length, 1)
  assert.deepEqual(uncited.plan.rewrites[0].moves, [])
  // CS-10: unreadable listings fail closed (never treated as empty) in both modes.
  assert.equal((planConsolidate({ target: { ...target, listing: null }, sources: [source], mode: 'append', referenceRewrite: 'apply', at: AT }) as any).code, 'support-unknown')
  assert.equal((planConsolidate({ target, sources: [{ ...source, listing: null }], mode: 'append', referenceRewrite: 'apply', at: AT }) as any).code, 'support-unknown')
  assert.equal((planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: null }, sources: [{ name: 'plain', markdown: plain, listing: [] }], mode: 'reference', at: AT }) as any).code, 'support-unknown')
  // Apply: missing cited support content refuses; no dangling references survive.
  const missingSupport = planConsolidate({ target, sources: [{ name: 'narrow-a', markdown: narrow, listing: ['references/guide.md'] }], mode: 'append', referenceRewrite: 'apply', at: AT })
  assert.equal((missingSupport as any).code, 'support-missing')
  const dangling = planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'narrow-a', markdown: docOf('narrow-a', 'N', '# narrow-a\n\nSee references/gone.md.'), listing: [] }], mode: 'append', referenceRewrite: 'apply', at: AT })
  assert.equal((dangling as any).code, 'support-dangling')
  assert.equal((dangling as any).rewrites[0].residualDangling.includes('references/gone.md'), true)
  // Reference mode with re-homed support: the demoted body keeps working file-relative references.
  const refPlan = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: [] },
    sources: [{ name: 'narrow-a', markdown: narrow, listing: ['references/guide.md'], support: { 'references/guide.md': '# narrow guide\n' } }],
    mode: 'reference', referenceRewrite: 'apply', at: AT,
  })
  assert.ok(refPlan.ok, JSON.stringify(refPlan))
  assert.deepEqual(refPlan.plan.files, [
    { rel: 'references/guide.md', content: '# narrow guide\n', current: null },
    { rel: 'references/narrow-a.md', content: `<!-- demoted from narrow-a at ${AT} -->\n# narrow-a\n\nSee guide.md and guide.md for detail.\n`, current: null },
  ])
  assert.equal(refPlan.plan.targetMarkdown.includes('> 详见 references/narrow-a.md'), true)
  assert.equal(refPlan.plan.targetMarkdown.includes('See references/guide.md'), false)
  // Existing demoted destination appends to the current bytes (baseline recorded); missing baseline content is fail-closed.
  const existingDemoted = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: ['references/narrow-a.md'], support: { 'references/narrow-a.md': '# earlier demotion\n' } },
    sources: [{ name: 'narrow-a', markdown: docOf('narrow-a', 'N', '# narrow-a\n\nBody.'), listing: [] }],
    mode: 'reference', at: AT,
  })
  assert.ok(existingDemoted.ok, JSON.stringify(existingDemoted))
  assert.deepEqual(existingDemoted.plan.files, [{
    rel: 'references/narrow-a.md',
    content: `# earlier demotion\n\n<!-- demoted from narrow-a at ${AT} -->\n# narrow-a\n\nBody.\n`,
    current: '# earlier demotion\n',
  }])
  const unknownBaseline = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: ['references/narrow-a.md'] },
    sources: [{ name: 'narrow-a', markdown: docOf('narrow-a', 'N', '# narrow-a\n\nBody.'), listing: [] }],
    mode: 'reference', at: AT,
  })
  assert.equal((unknownBaseline as any).code, 'support-anchor-unknown')
  // Multi-source: sources dedupe, target is never a source, each archive dir is fixed at plan time and collision-safe.
  const multi = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: [] },
    sources: [{ name: 'b', markdown: docOf('b', 'B', '# b\n\nB body.'), listing: [] }, { name: 'a', markdown: docOf('a', 'A', '# a\n\nA body.'), listing: [] }, { name: 'b', markdown: docOf('b', 'B', '# b\n\nB body.'), listing: [] }, { name: 'umbrella', markdown: umbrella, listing: [] }],
    mode: 'append', at: AT, takenArchiveDirs: ['a'],
  })
  assert.ok(multi.ok, JSON.stringify(multi))
  assert.deepEqual(multi.plan.sources, ['b', 'a'])
  assert.deepEqual(multi.plan.archives.map((archive) => archive.archiveDir), ['b', 'a-20261215000000'])
  assert.equal(multi.plan.targetMarkdown.includes('<!-- consolidated from b at '), true)
  assert.equal(multi.plan.targetMarkdown.includes('<!-- consolidated from a at '), true)
  // Invalid inputs: bad names, empty/self sources, bad target/source docs.
  assert.equal((planConsolidate({ target: { name: 'Bad_Name', markdown: umbrella, listing: [] }, sources: [{ name: 'a', markdown: docOf('a', 'A'), listing: [] }], mode: 'append', at: AT }) as any).code, 'SKILL_INVALID')
  assert.equal((planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'umbrella', markdown: umbrella, listing: [] }], mode: 'append', at: AT }) as any).code, 'consolidate-sources')
  assert.equal((planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'a', markdown: 'no frontmatter', listing: [] }], mode: 'append', at: AT }) as any).code, 'SKILL_INVALID')
  assert.equal((planConsolidate({ target: { name: 'umbrella', markdown: 'no frontmatter', listing: [] }, sources: [{ name: 'a', markdown: docOf('a', 'A'), listing: [] }], mode: 'append', at: AT }) as any).code, 'SKILL_INVALID')
  assert.equal((planConsolidate({ target: { name: 'umbrella', markdown: docOf('other', 'O', '# other\n\nBody.'), listing: [] }, sources: [{ name: 'a', markdown: docOf('a', 'A'), listing: [] }], mode: 'append', at: AT }) as any).code, 'SKILL_NAME_MISMATCH')
  assert.equal(planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'a', markdown: docOf('a', 'A', '# a\n\nSee references/guide.md.'), listing: ['references/guide.md'], support: { 'references/guide.md': '# g\n' } }], mode: 'append', referenceRewrite: 'apply', at: AT }).ok, true)
  // Reference mode under the default `plan` policy: a citing source refuses with the plan; a ref-free source is accepted.
  const refDefault = planConsolidate({
    target: { name: 'umbrella', markdown: umbrella, listing: ['references/guide.md'], support: { 'references/guide.md': '# umbrella guide\n' } },
    sources: [{ name: 'narrow-a', markdown: narrow, listing: ['references/guide.md'], support: { 'references/guide.md': '# narrow guide\n' } }],
    mode: 'reference', at: AT,
  })
  assert.equal(refDefault.ok, false)
  assert.equal((refDefault as any).code, 'reference-rewrite-plan')
  assert.match((refDefault as any).rewrites[0].description, /renamed: references\/guide\.md->references\/narrow-a-guide\.md/)
  // Append into a CRLF target normalizes the whole target write to the target's first-line EOL.
  const crlfTarget = '---\r\nname: umbrella\r\ndescription: U.\r\n---\r\n\r\n# umbrella\r\n\r\nBody.\r\n'
  const crlfAppend = planConsolidate({ target: { name: 'umbrella', markdown: crlfTarget, listing: [] }, sources: [{ name: 'a', markdown: docOf('a', 'A', '# a\n\nA body.'), listing: [] }], mode: 'append', at: AT })
  assert.ok(crlfAppend.ok)
  assert.equal(crlfAppend.plan.targetMarkdown.replace(/\r\n/g, '').includes('\n'), false)
  assert.equal(crlfAppend.plan.targetMarkdown.includes(`<!-- consolidated from a at ${AT} -->\r\n`), true)
  // A demoted destination that would be an illegal support path (Windows device stem) refuses instead of minting an orphan.
  const deviceSource = planConsolidate({ target: { name: 'umbrella', markdown: umbrella, listing: [] }, sources: [{ name: 'con', markdown: docOf('con', 'C', '# con\n\nBody.'), listing: [] }], mode: 'reference', at: AT })
  assert.equal(deviceSource.ok, false)
  assert.equal((deviceSource as any).code, 'rehome-target-unsafe')
})
