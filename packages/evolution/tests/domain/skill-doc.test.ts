import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  appendMarkdownBlock, appendPointerBlocks, authoringFeedback, exceedsContentLimit, frontmatterCatalogInvalid,
  parseSkillDoc, pointerBlockLines, projectSectionEdit, readSkillDoc, renameName, renderSkillDoc, skillMdOnDisk,
  shrinksOverLimit, validateSkillFrontmatter, withBody, withFrontmatter,
} from '../../src/domain/skills/skill-doc.ts'
import { normalizeFrontmatter, relatedSkillNames, unsafeFrontmatterEntries, yamlPlainScalarNeedsQuotes } from '../../src/domain/skills/skill-doc-yaml.ts'
import { h2Sections, normalizeHeading, scanBodyHooks, scanFences } from '../../src/domain/skills/document-body.ts'
import {
  archiveDirectoryFor, archiveDirSkillId, archiveIdentity, archiveMatchesSkill, archiveSkillIdFromNameFile, archiveTimestamp,
  isArchiveMarkerName, isMarkerName, isSkillName, markerLogicalPath, protectionFromMarkers, skillId, supportListing, validateSupportPath,
} from '../../src/domain/skills/skill-identity.ts'

// Frozen oracle copy: see tests/domain/fixtures/README.md (17 corpus, old repo @9801ee2de).
const ORACLE = fileURLToPath(new URL('./fixtures/oracle/', import.meta.url))
const codec = JSON.parse(readFileSync(join(ORACLE, 'expected/codec.json'), 'utf8')) as { cases: Record<string, any> }
const caseOf = (name: string): any => codec.cases[name]
const fixture = (rel: string): string => readFileSync(join(ORACLE, 'fixtures', rel), 'utf8')
const crlfOnly = (text: string): boolean => !text.replace(/\r\n/g, '').includes('\n') && !text.replace(/\r\n/g, '').includes('\r')
const codePoints = (text: string): number => [...text].length
const skill = (lines: readonly string[], body = '# Demo\n\nBody.'): string => `---\n${lines.join('\n')}\n---\n\n${body}\n`

test('oracle coverage: every codec case in the frozen expected/codec.json is exercised above', () => {
  // Adding a case to the corpus without a test must fail here (the 15-codec suite is explicit, not data-driven).
  const covered = [
    'lf-fields', 'crlf-bytes', 'mixed-eol-parse', 'bom-lf-cs01', 'bom-crlf-cs01', 'quoted-name-rename', 'spaced-name-rename',
    'order-metadata-rename', 'empty-values', 'yaml-core-strings', 'unsafe-colon', 'unicode-astral', 'no-frontmatter',
    'cs15-pointer-blocks', 'mixed-eol-write',
  ].sort()
  assert.deepEqual(Object.keys(codec.cases).sort(), covered)
  for (const name of covered) assert.equal(typeof codec.cases[name].target, 'object', `${name} has a target block`)
})

test('codec oracle: lf-fields / crlf-bytes / mixed-eol-parse (fields, bytes, EOL, roundtrip, rename)', () => {
  for (const [file, key] of [['lf-basic.md', 'lf-fields'], ['crlf.md', 'crlf-bytes'], ['mixed-eol.md', 'mixed-eol-parse']] as const) {
    const input = fixture('codec/' + file)
    const old = caseOf(key).old
    const doc = parseSkillDoc(input)
    assert.ok(doc !== null)
    assert.equal(doc.frontmatter.name, old.parse.name)
    assert.equal(doc.frontmatter.description, old.parse.description)
    assert.equal(doc.frontmatter.whenToUse, old.parse.whenToUse)
    assert.equal(doc.metadata, undefined)
    assert.equal(doc.body.trim(), old.parse.body.replace(/\r\n/g, '\n'))
    assert.deepEqual(doc.unsafeValues, [])
    assert.deepEqual(doc.platformStringSplit, [])
    assert.equal(doc.catalogInvalid, false)
    assert.equal(doc.nl, key === 'crlf-bytes' ? '\r\n' : '\n')
    if (key !== 'mixed-eol-parse') assert.ok(renderSkillDoc(doc) === input, `${key}: roundtrip`)
    else assert.equal(renderSkillDoc(doc), old.joinRoundtrip)
    assert.equal(doc.header.join('\n'), old.split.header)
    assert.ok(renderSkillDoc(doc).replace(/\r\n/g, '').split('\n').every((line) => line !== '-'))
    const newName = old.rename.match(/name: ([a-z0-9-]+)/)[1]
    assert.equal(renderSkillDoc(renameName(doc, newName)), old.rename)
    assert.equal(validateSkillFrontmatter(input, doc.frontmatter.name).ok, true)
  }
})

test('codec oracle: bom-lf-cs01 (CS-01 BOM repair: no dash line, exact rename/section, roundtrip without BOM)', () => {
  const input = fixture('codec/bom-lf.md')
  const c = caseOf('bom-lf-cs01')
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null && doc.bom === true)
  assert.ok(!doc.body.split('\n').includes('-'))
  assert.equal(doc.body.trim(), c.old.parse.body)
  assert.deepEqual(doc.frontmatter, c.old.parse.frontmatter)
  assert.deepEqual(doc.unsafeValues, [])
  assert.deepEqual(doc.platformStringSplit, [])
  assert.equal(doc.catalogInvalid, false)
  assert.equal(renderSkillDoc(doc), input.slice(1))
  assert.equal(renderSkillDoc(renameName(doc, 'demo-renamed')), c.target.expectedRename)
  const section = projectSectionEdit(doc, { heading: 'Details', content: 'new detail' })
  assert.deepEqual(section, { ok: true, markdown: c.target.expectedSection.markdown, noop: false })
  assert.ok(!section.markdown.split('\n').includes('-'))
  assert.equal(doc.body.split('\n').includes('# Demo Skill'), true)
})

test('codec oracle: bom-crlf-cs01 (same invariants + CRLF kept)', () => {
  const input = fixture('codec/bom-crlf.md')
  const c = caseOf('bom-crlf-cs01')
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null && doc.bom === true)
  assert.equal(doc.nl, '\r\n')
  assert.equal(doc.body.trim(), '# Demo Skill\n\nIntro line.\n\n## Details\n\nDetail body.')
  assert.ok(!doc.body.split('\n').includes('-'))
  assert.equal(doc.catalogInvalid, false)
  assert.equal(renderSkillDoc(doc), input.slice(1))
  assert.equal(renderSkillDoc(renameName(doc, 'demo-renamed')), c.target.expectedRename)
  const section = projectSectionEdit(doc, { heading: 'Details', content: 'new detail' })
  assert.deepEqual(section, { ok: true, markdown: c.target.expectedSection.markdown, noop: false })
  assert.ok(crlfOnly(section.markdown))
})

test('codec oracle: quoted / spaced / order-metadata renames preserve header bytes', () => {
  for (const [file, key, newName] of [
    ['quoted-name.md', 'quoted-name-rename', 'new-name'],
    ['spaced-name.md', 'spaced-name-rename', 'new-name'],
    ['order-metadata.md', 'order-metadata-rename', 'order-renamed'],
  ] as const) {
    const input = fixture('codec/' + file)
    const old = caseOf(key).old
    const doc = parseSkillDoc(input)
    assert.ok(doc !== null)
    assert.equal(renderSkillDoc(renameName(doc, newName)), old.rename)
    if (old.parse.metadata !== null) assert.deepEqual(doc.metadata, old.parse.metadata)
    assert.equal(doc.catalogInvalid, false)
  }
  const ordered = parseSkillDoc(fixture('codec/order-metadata.md'))
  assert.ok(ordered !== null)
  assert.equal(ordered.frontmatter.version, '0.1.0')
  assert.equal(ordered.frontmatter.author, 'Hermes')
  assert.deepEqual(relatedSkillNames(fixture('codec/order-metadata.md'), 'order-demo'), ['alpha', 'beta'])
})

test('codec oracle: empty-values (empty description missing; YAML null whenToUse catalog-invalid; validate refuses)', () => {
  const input = fixture('codec/empty-values.md')
  const old = caseOf('empty-values').old
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null)
  assert.equal(doc.catalogInvalid, true)
  assert.equal(doc.frontmatter.name, 'empty-demo')
  assert.equal(doc.frontmatter.description, '')
  assert.equal(doc.metadata, undefined)
  assert.equal(doc.body.trim(), old.parse.body)
  assert.deepEqual(doc.unsafeValues, [])
  assert.deepEqual(doc.platformStringSplit, [{ key: 'whenToUse', kind: 'null' }])
  const v = validateSkillFrontmatter(input, 'empty-demo')
  assert.equal(v.ok, false)
  assert.equal(v.ok === false && v.code, 'SKILL_INVALID')
  assert.equal(v.ok === false && v.params.reason, 'description')
  const n = normalizeFrontmatter(input)
  assert.equal(n.content, old.normalize.content)
  assert.equal(n.changed, false)
  assert.deepEqual(n.fields, [])
  assert.deepEqual(n.issues, [])
  assert.equal(frontmatterCatalogInvalid(input), true)
  // A valid description with a null whenToUse cannot be repaired: the write path refuses it (never publishes a dropped string).
  const nullWtu = skill(['name: demo-skill', 'description: Demo.', 'whenToUse:'], '# Demo')
  const nv = validateSkillFrontmatter(nullWtu, 'demo-skill')
  assert.equal(nv.ok, false)
  assert.deepEqual(nv.ok === false ? [nv.code, nv.params.reason, nv.params.kind] : [], ['SKILL_INVALID', 'platform-string', 'null'])
})

test('codec oracle: yaml-core-strings (YAML 1.2 core: date/bool/version stay strings, normalize untouched)', () => {
  const input = fixture('codec/yaml-core-strings.md')
  const old = caseOf('yaml-core-strings').old
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null)
  assert.equal(doc.frontmatter.description, '2026-12-15')
  assert.equal(doc.frontmatter.whenToUse, 'true')
  assert.equal(doc.frontmatter.version, '0.2.0')
  assert.equal(doc.catalogInvalid, false)
  assert.deepEqual(doc.unsafeValues, [])
  assert.deepEqual(doc.platformStringSplit, [])
  assert.deepEqual(normalizeFrontmatter(input), old.normalize)
})

test('codec oracle: unsafe-colon (unquoted colon flagged, normalize quotes, validate repairs)', () => {
  const input = fixture('codec/unsafe-colon.md')
  const old = caseOf('unsafe-colon').old
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null)
  assert.equal(doc.catalogInvalid, true)
  assert.equal(doc.strictFailed, true)
  assert.equal(doc.frontmatter.description, 'has: a colon')
  assert.deepEqual(doc.unsafeValues, [{ key: 'description', value: 'has: a colon' }])
  assert.deepEqual(doc.platformStringSplit, [])
  assert.deepEqual(normalizeFrontmatter(input), old.normalize)
  const v = validateSkillFrontmatter(input, 'unsafe-demo')
  assert.equal(v.ok, true)
  assert.ok(v.ok && v.doc.frontmatter.description === 'has: a colon')
  assert.equal(v.ok && renderSkillDoc(v.doc).includes('description: "has: a colon"'), true)
})

test('codec oracle: unicode-astral (Chinese/emoji/combining survive; metadata object; grapheme-safe counts)', () => {
  const input = fixture('codec/unicode-astral.md')
  const old = caseOf('unicode-astral').old
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null)
  assert.equal(doc.frontmatter.description, old.parse.description)
  assert.deepEqual(doc.metadata, old.parse.metadata)
  assert.equal(doc.body.trim(), old.parse.body)
  assert.equal(doc.catalogInvalid, false)
  assert.equal(renderSkillDoc(renameName(doc, 'unicode-renamed')), old.rename)
  assert.equal(renderSkillDoc(doc), input)
})

test('codec oracle: no-frontmatter (block/split/parse null; validate typed refusal; not catalog-invalid)', () => {
  const input = fixture('codec/no-frontmatter.md')
  assert.equal(readSkillDoc(input), null)
  assert.equal(parseSkillDoc(input), null)
  assert.equal(frontmatterCatalogInvalid(input), false)
  const v = validateSkillFrontmatter(input, undefined)
  assert.equal(v.ok, false)
  assert.deepEqual(v.ok === false ? [v.code, v.params.reason] : [], ['SKILL_INVALID', 'frontmatter'])
  assert.equal(normalizeFrontmatter(input).changed, false)
})

test('codec oracle: cs15-pointer-blocks (CS-15 CRLF-only blocks; same block layout)', () => {
  const input = fixture('codec/cs15-umbrella-crlf.md')
  const blocks = JSON.parse(fixture('codec/cs15-blocks.json')) as string[][]
  const c = caseOf('cs15-pointer-blocks')
  const out = appendPointerBlocks(input, blocks)
  assert.equal(out, c.target.expected)
  assert.ok(crlfOnly(out))
  assert.equal(appendMarkdownBlock(input, blocks[0].join('\n')), c.old.appendMarkdownBlock)
  assert.deepEqual(pointerBlockLines('references/b.md', ['references/c.md']), blocks[1])
  assert.equal(appendPointerBlocks(input, []), input)
})

test('codec oracle: mixed-eol-write (mixed read/write succeeds; write normalizes to first-line EOL)', () => {
  const input = fixture('codec/mixed-eol.md')
  const old = caseOf('mixed-eol-write').old
  const doc = parseSkillDoc(input)
  assert.ok(doc !== null)
  const updated = withBody(doc, '\n\n# Demo Skill\n\nIntro line.\n\n## Details\n\nUpdated detail.\n')
  assert.equal(renderSkillDoc(updated), old.afterUpdate)
  assert.equal(validateSkillFrontmatter(old.afterUpdate, 'demo-skill').ok, true)
  const updatedDoc = parseSkillDoc(old.afterUpdate)
  assert.ok(updatedDoc !== null)
  const patched = withBody(updatedDoc, '\n\n# Demo Skill\n\nPatched intro.\n\n## Details\n\nUpdated detail.\n')
  assert.equal(renderSkillDoc(patched), old.afterPatch)
  assert.ok(!renderSkillDoc(patched).includes('\r'))
})

test('codec properties: render(parse(x)) roundtrips LF/CRLF/mixed and repairs BOM; no dash line ever appears', () => {
  const base = '---\nname: demo-skill\ndescription: Demo.\nwhenToUse: Use when demo.\n---\n\n# Demo\n\nIntro.\n\n## Details\n\nBody.\n'
  const crlf = base.replace(/\n/g, '\r\n')
  const mixed = '---\nname: demo-skill\r\ndescription: Demo.\n---\r\n\r\n# Demo\n\r\nBody.\n'
  const bomLf = '\uFEFF' + base
  const bomCrlf = '\uFEFF' + crlf
  for (const [input, expected, nl] of [[base, base, '\n'], [crlf, crlf, '\r\n'], [mixed, mixed.replace(/\r\n/g, '\n'), '\n'], [bomLf, base, '\n'], [bomCrlf, crlf, '\r\n']] as const) {
    const doc = readSkillDoc(input)
    assert.ok(doc !== null, 'read ' + JSON.stringify(input.slice(0, 8)))
    assert.equal(doc.nl, nl)
    assert.equal(renderSkillDoc(doc), expected)
    assert.equal(renderSkillDoc(doc).startsWith('\uFEFF'), false)
    assert.ok(!renderSkillDoc(doc).split(/\r?\n/).includes('-'))
    assert.equal(renderSkillDoc(withBody(doc, doc.body)), renderSkillDoc(doc))
  }
  // Random EOL mixes over a header/body pair: roundtrip equals the LF-normalized first-line-EOL form.
  let seed = 12345
  const rand = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
  for (let round = 0; round < 40; round += 1) {
    const eolFor = (): string => (rand() < 0.5 ? '\n' : '\r\n')
    const lines = ['---', 'name: demo-skill', 'description: Demo.', '---', '', '# Demo', '', 'Body ' + round + '.']
    const raw = lines.map((line, index) => (index === lines.length - 1 ? line : line + eolFor())).join('') + eolFor()
    const doc = readSkillDoc(raw)
    assert.ok(doc !== null)
    const rendered = renderSkillDoc(doc)
    assert.equal(rendered.startsWith('\uFEFF'), false)
    assert.ok(crlfOnly(rendered) || !rendered.includes('\r\n'))
    assert.ok(!rendered.split(/\r?\n/).includes('-'))
  }
})

test('withFrontmatter: updates in place, appends new keys, removes null, keeps order/comments/metadata/body/EOL', () => {
  const src = '---\nname: demo-skill\ndescription: Safe text.\n# a comment\nwhenToUse: Use when demo.\nmetadata:\n  hermes:\n    tags: [Codec, Demo]\n    related_skills: [alpha, beta]\ncustom: keep-me\n---\n\n# Demo\n\nBody.\n'
  const doc = parseSkillDoc(src)
  assert.ok(doc !== null)
  const patched = withFrontmatter(doc, { description: 'has: a colon', version: '0.2.0', author: ['A B', 'C'] })
  assert.equal(patched.header[2], 'description: "has: a colon"')
  assert.equal(patched.header[3], '# a comment')
  assert.equal(patched.header[5], 'metadata:')
  assert.equal(patched.header[9], 'custom: keep-me')
  assert.equal(patched.header[10], 'version: 0.2.0')
  assert.equal(patched.header[11], 'author: [A B, C]')
  assert.equal(patched.body, doc.body)
  assert.deepEqual(patched.metadata, { hermes: { tags: ['Codec', 'Demo'], related_skills: ['alpha', 'beta'] } })
  assert.equal(patched.catalogInvalid, false)
  assert.equal(patched.frontmatter.version, '0.2.0')
  assert.ok(renderSkillDoc(patched).includes('description: "has: a colon"'))
  const removed = withFrontmatter(patched, { whenToUse: null, custom: null })
  assert.equal(Object.prototype.hasOwnProperty.call(removed.frontmatter, 'whenToUse'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(removed.frontmatter, 'custom'), false)
  assert.equal(removed.header.includes('# a comment'), true)
  // Empty string is emitted as a quoted empty scalar (never YAML null).
  const empty = withFrontmatter(doc, { whenToUse: '' })
  assert.equal(empty.header.includes('whenToUse: ""'), true)
  assert.equal(empty.frontmatter.whenToUse, '')
  // Block scalar/sequence continuation lines are replaced whole, never left orphaned.
  const folded = skill(['name: demo-skill', 'description: >', '  folded text', 'whenToUse: Use when demo.'], '# Demo')
  const foldedDoc = parseSkillDoc(folded)
  assert.ok(foldedDoc !== null)
  assert.equal(foldedDoc.frontmatter.description, 'folded text')
  const replaced = withFrontmatter(foldedDoc, { description: 'new desc' })
  assert.equal(replaced.header.includes('  folded text'), false)
  assert.equal(replaced.frontmatter.description, 'new desc')
  assert.equal(replaced.catalogInvalid, false)
  // CRLF + BOM: output keeps CRLF and drops the BOM.
  const crlfBom = '\uFEFF' + skill(['name: demo-skill', 'description: Safe text.'], '# Demo').replace(/\n/g, '\r\n')
  const crlfDoc = parseSkillDoc(crlfBom)
  assert.ok(crlfDoc !== null)
  const crlfPatched = withFrontmatter(crlfDoc, { description: 'has: a colon' })
  const rendered = renderSkillDoc(crlfPatched)
  assert.ok(crlfOnly(rendered))
  assert.ok(rendered.includes('description: "has: a colon"\r\n'))
  assert.equal(crlfPatched.bom, false)
})

test('withBody / render: EOL conversion, BOM repair, orphan-fence guard', () => {
  // The strict read strips each line's CR before YAML parsing: a CRLF file whose LAST entry is quoted still loads cleanly.
  const quotedLast = readSkillDoc('---\r\nname: demo-skill\r\ndescription: "hello"\r\n---\r\n\r\n# D\r\n')
  assert.equal(quotedLast?.catalogInvalid, false)
  assert.equal(quotedLast?.strictFailed, false)
  assert.equal(quotedLast?.frontmatter.description, 'hello')
  assert.equal(validateSkillFrontmatter('---\r\nname: demo-skill\r\ndescription: "hello"\r\n---\r\n\r\n# D\r\n', 'demo-skill').ok, true)
  const crlfDoc = readSkillDoc('---\r\nname: demo-skill\r\ndescription: Demo.\r\n---\r\n\r\n# Demo\r\n\r\nOld.\r\n')
  assert.ok(crlfDoc !== null)
  const next = withBody(crlfDoc, '\n\n# Demo\n\nNew.\n')
  assert.equal(renderSkillDoc(next), '---\r\nname: demo-skill\r\ndescription: Demo.\r\n---\r\n\r\n# Demo\r\n\r\nNew.\r\n')
  // A body without a leading newline gets exactly one separator newline (never `---#`).
  assert.equal(renderSkillDoc(withBody(crlfDoc, '# Demo\n\nNew.')), '---\r\nname: demo-skill\r\ndescription: Demo.\r\n---\r\n# Demo\r\n\r\nNew.')
  const bomDoc = readSkillDoc('\uFEFF---\nname: demo-skill\ndescription: Demo.\n---\n\n# Demo\n')
  assert.ok(bomDoc !== null)
  assert.equal(renderSkillDoc(withBody(bomDoc, '\n\n# Demo\n')).startsWith('\uFEFF'), false)
  assert.equal(renderSkillDoc(withBody(bomDoc, 'no leading newline')).includes('---\nno leading newline'), true)
})

test('renameName: quoted/spaced forms, CRLF, missing name line returns the same doc, BOM repaired on render', () => {
  const crlf = readSkillDoc('---\r\nname : old-name\r\ndescription: D.\r\n---\r\n\r\n# D\r\n')
  assert.ok(crlf !== null)
  const renamed = renameName(crlf, 'new-name')
  assert.equal(renamed.header[1], 'name: new-name\r')
  assert.ok(crlfOnly(renderSkillDoc(renamed)))
  const noName = readSkillDoc('---\ndescription: D.\n---\n\n# D\n')
  assert.ok(noName !== null)
  assert.equal(renameName(noName, 'x'), noName)
  const quoted = readSkillDoc('---\n"name": old\n---\n\n# D\n')
  assert.ok(quoted !== null)
  assert.equal(renameName(quoted, 'new').header[1], 'name: new')
  const bom = readSkillDoc('\uFEFF---\nname: old\n---\n\n# D\n')
  assert.ok(bom !== null)
  assert.equal(renderSkillDoc(renameName(bom, 'new')), '---\nname: new\n---\n\n# D\n')
})

test('projectSectionEdit: whole section, sub-block anchors, noop, and refusal codes', () => {
  const src = '---\nname: demo-skill\ndescription: D.\n---\n\n# Demo\n\nIntro.\n\n## Details\n\n- a\n- b\n- c\n\n## Notes\n\nKeep.\n'
  const doc = parseSkillDoc(src)
  assert.ok(doc !== null)
  const whole = projectSectionEdit(doc, { heading: '## Details', content: '- x' })
  assert.equal(whole.ok, true)
  assert.equal(whole.ok && whole.markdown, '---\nname: demo-skill\ndescription: D.\n---\n\n# Demo\n\nIntro.\n\n## Details\n- x\n## Notes\n\nKeep.\n')
  assert.equal(whole.ok && whole.noop, false)
  const sub = projectSectionEdit(doc, { heading: 'Details', start: '- b', end: '- b', content: '- B' })
  assert.equal(sub.ok, true)
  assert.equal(sub.ok && sub.markdown.includes('## Details\n\n- a\n- B\n- c\n'), true)
  const noop = projectSectionEdit(doc, { heading: 'Details', content: '\n- a\n- b\n- c\n' })
  assert.equal(noop.ok, true)
  assert.equal(noop.ok && noop.noop, true)
  const cleared = projectSectionEdit(doc, { heading: 'Details', content: '' })
  assert.equal(cleared.ok, true)
  assert.equal(cleared.ok && cleared.markdown.includes('- a'), false)
  assert.equal(cleared.ok && cleared.markdown.includes('## Notes'), true)
  const missing = projectSectionEdit(doc, { heading: 'Nope', content: 'x' })
  assert.deepEqual(missing.ok === false ? missing.code : 'ok', 'heading-missing')
  const empty = projectSectionEdit(doc, { heading: '  ', content: 'x' })
  assert.deepEqual(empty.ok === false ? empty.code : 'ok', 'heading-required')
  const dupDoc = parseSkillDoc('---\nname: demo-skill\ndescription: D.\n---\n\n## A\n\nx\n\n## A\n\ny\n')
  assert.ok(dupDoc !== null)
  const duplicate = projectSectionEdit(dupDoc, { heading: 'A', content: 'z' })
  assert.deepEqual(duplicate.ok === false ? duplicate.code : 'ok', 'heading-ambiguous')
  // CRLF source keeps CRLF and normalizes the replacement content to CRLF.
  const crlfDoc = readSkillDoc('---\r\nname: demo-skill\r\ndescription: D.\r\n---\r\n\r\n## Details\r\n\r\nold\r\n')
  assert.ok(crlfDoc !== null)
  const crlfEdit = projectSectionEdit(crlfDoc, { heading: 'Details', content: 'new\r\nline' })
  assert.equal(crlfEdit.ok && crlfEdit.markdown, '---\r\nname: demo-skill\r\ndescription: D.\r\n---\r\n\r\n## Details\r\nnew\r\nline')
  assert.ok(crlfEdit.ok && crlfOnly(crlfEdit.markdown))
})

test('validateSkillFrontmatter: error matrix (blocks, names, description, platform splits, budgets, normalize)', () => {
  const reason = (text: string, expectedId?: string, limits?: any, current?: string | null): [boolean, string, string] => {
    const v = validateSkillFrontmatter(text, expectedId, limits, current)
    return [v.ok, v.ok ? '' : v.code, v.ok ? '' : String(v.params.reason)]
  }
  assert.deepEqual(reason('---\nname: demo-skill\ndescription: Demo.\n---\n'), [false, 'SKILL_INVALID', 'frontmatter'], 'body-less')
  assert.deepEqual(reason(skill(['description: Demo.'], '# D')), [false, 'SKILL_INVALID', 'name'], 'missing name')
  assert.deepEqual(reason(skill(['name: Demo_Skill', 'description: Demo.'], '# D')), [false, 'SKILL_INVALID', 'name-shape'], 'bad name')
  assert.deepEqual(reason(skill(['name: ' + 'a'.repeat(65), 'description: Demo.'], '# D')), [false, 'SKILL_INVALID', 'name-length'], 'long name')
  assert.deepEqual(reason(skill(['name: ' + 'a'.repeat(64), 'description: Demo.'], '# D'), 'a'.repeat(64)), [true, '', ''], 'name at limit')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: Demo.'], '# D'), 'other-skill'), [false, 'SKILL_NAME_MISMATCH', 'name-mismatch'], 'mismatch')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: [a, b]'], '# D')), [false, 'SKILL_INVALID', 'platform-string'], 'flow sequence')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description:', '  - a', '  - b'], '# D')), [false, 'SKILL_INVALID', 'platform-string'], 'block sequence')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: {a: b}'], '# D')), [false, 'SKILL_INVALID', 'platform-string'], 'mapping')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: Demo.', 'whenToUse: true'], '# D')), [true, '', ''], 'scalar repair')
  const scalar = validateSkillFrontmatter(skill(['name: demo-skill', 'description: Demo.', 'whenToUse: true'], '# D'), 'demo-skill')
  assert.ok(scalar.ok)
  assert.ok(scalar.ok && scalar.doc.header.includes('whenToUse: "true"'))
  const numericName = validateSkillFrontmatter(skill(['name: 123', 'description: Demo.'], '# D'), '123')
  assert.equal(numericName.ok, true)
  assert.ok(numericName.ok && numericName.doc.header.includes('name: "123"'))
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: ' + 'x'.repeat(1025)], '# D')), [false, 'BUDGET_EXCEEDED', 'description-length'], 'description > 1024')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: ' + '🚀'.repeat(1024)], '# D')), [true, '', ''], '1024 astral graphemes fit')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: ' + '🚀'.repeat(1025)], '# D')), [false, 'BUDGET_EXCEEDED', 'description-length'], '1025 graphemes refused')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: ' + 'x'.repeat(61)], '# D'), undefined, { descriptionStrict: true }), [false, 'SKILL_INVALID', 'description-authoring'], 'authoring bar')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: ' + 'x'.repeat(60)], '# D'), undefined, { descriptionStrict: true }), [true, '', ''], 'at authoring bar')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: Demo.', 'description: Dup.'], '# D')), [false, 'SKILL_INVALID', 'normalize'], 'duplicate key')
  assert.deepEqual(reason(skill(['name: demo-skill', 'description: has\u0000control: value'], '# D')), [false, 'SKILL_INVALID', 'normalize'], 'control char')
  const rollback = skill(['name: demo-skill', 'description: Demo.', 'related_skills: [a,', '  b]'], '# D')
  const rolled = normalizeFrontmatter(rollback)
  assert.equal(rolled.changed, false)
  assert.ok(rolled.issues.length > 0)
  assert.deepEqual(reason(rollback), [false, 'SKILL_INVALID', 'normalize'], 'parser rollback refuses')
  // Content limit on the on-disk bytes + net-shrink repair.
  const current = skill(['name: demo-skill', 'description: Demo.'], 'x'.repeat(60))
  const limit = codePoints(skillMdOnDisk(current)) - 5
  assert.equal(exceedsContentLimit(current, limit), true)
  const smaller = skill(['name: demo-skill', 'description: Demo.'], 'ok')
  assert.deepEqual(reason(current, 'demo-skill', { maxSkillContentChars: limit }), [false, 'BUDGET_EXCEEDED', 'content-length'], 'over limit refused without current')
  assert.deepEqual(reason(current, 'demo-skill', { maxSkillContentChars: limit }, current), [false, 'BUDGET_EXCEEDED', 'content-length'], 'equal size is not a shrink')
  assert.deepEqual(reason(smaller, 'demo-skill', { maxSkillContentChars: limit }, current), [true, '', ''], 'net shrink allowed')
  assert.equal(shrinksOverLimit(smaller, current, limit), true)
  assert.equal(shrinksOverLimit(current, current, limit), false)
  // BOM/CRLF repair happens on render, not by refusing the write.
  const bom = '\uFEFF' + skill(['name: demo-skill', 'description: Demo.'], '# D')
  const bomResult = validateSkillFrontmatter(bom, 'demo-skill')
  assert.equal(bomResult.ok, true)
  assert.equal(bomResult.ok && renderSkillDoc(bomResult.doc).startsWith('\uFEFF'), false)
  assert.equal(validateSkillFrontmatter(skill(['name: demo-skill', 'description: Demo.'], '# D').replace(/\n/g, '\r\n'), 'demo-skill').ok, true)
})

test('yamlPlainScalarNeedsQuotes + unsafeFrontmatterEntries: YAML 1.2 table and block-scalar safety', () => {
  for (const value of ['a: b', 'Search: arXiv', 'word # comment', '- lead', '* anchor', '| literal', '>x', '0x1F', '0o17', '1e5', '1.5E-3', '.inf', '.NaN', '1.', '.5', '31', '-2.5', 'true', 'null', '~', ':.x', '@x']) {
    assert.equal(yamlPlainScalarNeedsQuotes(value), true, `needs quotes: ${value}`)
  }
  for (const value of ['', '正常句子', 'Maintain the plugin family.', '"quoted: value"', "'quoted # value'", '[a, b]', '{a: b}', '>', '|', '>-', '|+', '>2', 'yes', 'no', 'on', 'off', '2026-12-15', '0.2.0', 'Version 0x1F compatible', 'info@0x10']) {
    assert.equal(yamlPlainScalarNeedsQuotes(value), false, `safe: ${value}`)
  }
  const block = 'name: demo-skill\ndescription: >\n  folded: okay\nauthor: "A: B"\nwhenToUse: yes\nbad: a: b\n'
  assert.deepEqual(unsafeFrontmatterEntries(block), [{ key: 'bad', value: 'a: b' }])
})

test('normalizeFrontmatter: quote fallbacks, idempotence, CRLF, duplicate per-line, block scalar, body untouched', () => {
  const colon = '---\nname: demo-skill\ndescription: Search: arXiv papers.\n---\n\n# Demo\n\nbody references/x.md\n'
  const once = normalizeFrontmatter(colon)
  assert.equal(once.changed, true)
  assert.deepEqual(once.fields, ['description'])
  assert.deepEqual(once.issues, [])
  assert.equal(once.content, '---\nname: demo-skill\ndescription: "Search: arXiv papers."\n---\n\n# Demo\n\nbody references/x.md\n')
  assert.equal(normalizeFrontmatter(once.content).changed, false)
  assert.equal(normalizeFrontmatter('---\nname: demo-skill\ndescription: Safe text.\n---\n\n# Demo\n').changed, false)
  const withQuote = normalizeFrontmatter('---\nname: demo-skill\ndescription: He said "hi" then: left\n---\n')
  assert.equal(withQuote.changed, true)
  assert.ok(withQuote.content.includes(`description: 'He said "hi" then: left'`))
  const backslash = normalizeFrontmatter('---\nname: demo-skill\ndescription: path a\\b: left\n---\n')
  assert.ok(backslash.content.includes(`description: 'path a\\b: left'`))
  const apostrophe = normalizeFrontmatter("---\nname: demo-skill\ndescription: It's a: search tool\n---\n")
  assert.ok(apostrophe.content.includes('description: "It\'s a: search tool"'))
  const crlf = normalizeFrontmatter('---\r\nname: demo-skill\r\ndescription: a: b\r\n---\r\n\r\n# Demo\r\n')
  assert.equal(crlf.changed, true)
  assert.ok(crlf.content.includes('description: "a: b"\r\n'))
  assert.ok(crlf.content.endsWith('# Demo\r\n'))
  const dup = normalizeFrontmatter('---\nname: demo-skill\ndescription: Safe text.\ndescription: Search: arXiv papers\n---\n\n# Demo\n')
  assert.equal(dup.changed, false)
  assert.equal(dup.content, '---\nname: demo-skill\ndescription: Safe text.\ndescription: Search: arXiv papers\n---\n\n# Demo\n')
  assert.ok(dup.issues.some((issue) => issue.includes('duplicate') && issue.includes('description')))
  const two = normalizeFrontmatter('---\nname: demo-skill\ndescription: a: b\nrelated_skills: keyword # tag\n---\n')
  assert.deepEqual(two.fields, ['description', 'related_skills'])
  assert.ok(two.content.includes('description: "a: b"') && two.content.includes('related_skills: "keyword # tag"'))
  const folded = '---\nname: demo-skill\ndescription: >\n  Long description that the\n  model folded across lines.\n---\n\n# Demo\n'
  assert.equal(normalizeFrontmatter(folded).changed, false)
  assert.equal(parseSkillDoc(folded)?.frontmatter.description, 'Long description that the model folded across lines.')
  const literal = '---\nname: demo-skill\ndescription: |\n  first line\n  second line\n---\n\n# Demo\n'
  assert.equal(parseSkillDoc(literal)?.frontmatter.description, 'first line\nsecond line')
  const looseClose = '---\nname: demo-skill\ndescription: Demo.\n----\n\n# Demo\n'
  assert.equal(parseSkillDoc(looseClose), null)
  assert.equal(normalizeFrontmatter(looseClose).changed, false)
  assert.equal(frontmatterCatalogInvalid(looseClose), false)
})

test('relatedSkillNames: nested and flat forms, boundary guard, self-exclusion, dedupe', () => {
  const nested = '---\nname: demo-skill\ndescription: D.\nmetadata:\n  hermes:\n    related_skills: [alpha, beta, alpha]\n---\n\n# D\n'
  assert.deepEqual(relatedSkillNames(nested), ['alpha', 'beta'])
  assert.deepEqual(relatedSkillNames(nested, 'alpha'), ['beta'])
  const flat = '---\nname: demo-skill\ndescription: D.\nrelated_skills: [alpha-skill, beta-skill]\n---\n\n# D\n'
  assert.deepEqual(relatedSkillNames(flat), ['alpha-skill', 'beta-skill'])
  const blockSeq = '---\nname: demo-skill\ndescription: D.\nrelated_skills:\n  - alpha-skill\n  - beta-skill\n---\n\n# D\n'
  assert.deepEqual(relatedSkillNames(blockSeq), ['alpha-skill', 'beta-skill'])
  const camel = '---\nname: demo-skill\ndescription: D.\nrelated_skills: [MySkill, Skill, alpha, some_other]\n---\n\n# D\n'
  assert.deepEqual(relatedSkillNames(camel), ['alpha'])
  assert.deepEqual(relatedSkillNames('---\nname: demo-skill\ndescription: D.\n---\n'), [])
  assert.deepEqual(relatedSkillNames('# no frontmatter\n'), [])
})

test('append/pointer helpers: LF/CRLF EOL rules, empty base, pointer list cap 12 with visible ellipsis', () => {
  assert.equal(appendMarkdownBlock('', 'block'), 'block')
  assert.equal(appendMarkdownBlock('base', 'block'), 'base\n\nblock')
  assert.equal(appendMarkdownBlock('base\r\nline', 'block\nline'), 'base\r\nline\r\n\r\nblock\r\nline')
  assert.equal(appendPointerBlocks('', [['> 详见 references/a.md']]), '\n\n> 详见 references/a.md\n')
  assert.equal(appendPointerBlocks('Keep.\n', [['> 详见 references/a.md']]), 'Keep.\n\n> 详见 references/a.md\n')
  assert.equal(appendPointerBlocks('Keep.\r\n', [['> 详见 references/a.md']]), 'Keep.\r\n\r\n> 详见 references/a.md\r\n')
  const targets = Array.from({ length: 13 }, (_, index) => `references/f${index}.md`)
  const lines = pointerBlockLines('references/x.md', targets)
  assert.equal(lines.length, 2)
  assert.equal(lines[0], '> 详见 references/x.md')
  assert.ok(lines[1].startsWith('> 本节引用：references/f0.md · '))
  assert.ok(lines[1].endsWith(' …'))
  assert.equal(lines[1].split(' · ').length, 12)
  assert.deepEqual(pointerBlockLines('references/x.md', []), ['> 详见 references/x.md'])
})

test('limits and authoring feedback: one on-disk accounting basis, 60-grapheme bar', () => {
  assert.equal(skillMdOnDisk('abc  \n\n'), 'abc\n')
  assert.equal(skillMdOnDisk(''), '\n')
  assert.equal(authoringFeedback({ description: 'x'.repeat(60) }).over60, false)
  const over = authoringFeedback({ description: 'x'.repeat(61) + ':' })
  assert.equal(over.over60, true)
  assert.equal(over.hasColon, true)
  assert.equal(over.descriptionChars, 62)
  assert.equal(over.lines.length, 2)
  assert.equal(authoringFeedback({}).descriptionChars, 0)
  assert.equal(authoringFeedback({ description: '🚀'.repeat(61) }).over60, true)
})

test('identity: skillId shape/case, support listing CS-06/10, support path validation', () => {
  assert.equal(skillId('demo-skill'), 'demo-skill')
  assert.equal(skillId('Demo'), null)
  assert.equal(skillId('a--b'), null)
  assert.equal(skillId('-a'), null)
  assert.equal(skillId('a_b'), null)
  assert.equal(skillId('a'.repeat(64)), 'a'.repeat(64))
  assert.equal(skillId('a'.repeat(65)), null)
  assert.equal(isSkillName('a'), true)
  assert.equal(isSkillName(7), false)
  assert.equal(isMarkerName('.pinned'), true)
  assert.equal(isMarkerName('pinned'), false)
  assert.equal(isArchiveMarkerName('.archive-name'), true)
  assert.equal(markerLogicalPath('demo-skill', '.pinned'), 'markers/demo-skill/.pinned')
  assert.throws(() => markerLogicalPath('Demo', '.pinned'))
  assert.deepEqual(protectionFromMarkers(['markers/demo-skill/.pinned', 'markers/demo-skill/.hermes-managed', '.bundled']), { pinned: true, managed: true, bundled: true, hubInstalled: false })
  // CS-06/10: directory entries never become support files; unreadable listing is unknown, never zero.
  assert.deepEqual(supportListing(['references/a.md', 'references/archive']), { kind: 'present', files: ['references/a.md'], dirs: 1 })
  assert.deepEqual(supportListing(['references/archive']), { kind: 'present', files: [], dirs: 0 })
  assert.deepEqual(supportListing(['references/a.md', 'references/.gitkeep', 'references/b.tmp', 'other/c.md', 'references/archive/old.md']), { kind: 'present', files: ['references/a.md'], dirs: 1 })
  assert.deepEqual(supportListing(['templates/t.tmpl', 'scripts/build.mjs']), { kind: 'present', files: ['templates/t.tmpl', 'scripts/build.mjs'], dirs: 2 })
  assert.deepEqual(supportListing(null), { kind: 'unknown', reason: 'unreadable' })
  assert.equal(supportListing(['references/a.md']).kind === 'present' && supportListing(['references/a.md']).files.length, 1)
  assert.equal(validateSupportPath('references/a.md'), null)
  assert.equal(validateSupportPath('references/sub/a.md'), null)
  assert.equal(validateSupportPath('references/a.lock'), null)
  for (const bad of ['../x.md', 'references/../x.md', '/abs/references/x.md', 'SKILL.md', 'references', 'references/A.md', 'references/nul.md', 'references/a.tmp', 'references/a.corrupt', 'secret/x.md']) {
    assert.notEqual(validateSupportPath(bad), null, `must refuse: ${bad}`)
  }
})

test('archive identity: exact signals only (CS-05), timestamp dirs, deterministic collision names, marker projection', () => {
  assert.equal(archiveSkillIdFromNameFile('\uFEFFfoo\nsecond'), 'foo')
  assert.equal(archiveSkillIdFromNameFile('\nfoo'), null)
  assert.equal(archiveSkillIdFromNameFile('Foo'), null)
  assert.equal(archiveDirSkillId('foo'), 'foo')
  assert.equal(archiveDirSkillId('foo-bar'), 'foo-bar')
  assert.equal(archiveDirSkillId('foo-20261215120000'), 'foo')
  assert.equal(archiveDirSkillId('foo-bar-20261215120000-2'), 'foo-bar')
  assert.equal(archiveDirSkillId('Foo'), null)
  // CS-05: archive `foo-bar` never answers a lookup for `foo`; no prefix matching.
  const sibling = archiveIdentity({ archiveDir: 'foo-bar' })
  assert.deepEqual(sibling, { skillId: 'foo-bar', source: 'dir', conflicts: [] })
  assert.equal(archiveMatchesSkill(sibling, 'foo'), false)
  assert.equal(archiveMatchesSkill(sibling, 'foo-bar'), true)
  // Precedence: DB > .archive-name > frontmatter > directory.
  const dbWins = archiveIdentity({ skillId: 'real-skill', archiveName: 'other\n', frontmatterName: 'third', archiveDir: 'fourth' })
  assert.deepEqual(dbWins, { skillId: 'real-skill', source: 'db', conflicts: ['archive-name:other', 'frontmatter:third', 'dir:fourth'] })
  const nameFileWins = archiveIdentity({ archiveName: 'from-name\n', frontmatterName: 'from-fm', archiveDir: 'from-dir' })
  assert.deepEqual(nameFileWins, { skillId: 'from-name', source: 'archive-name', conflicts: ['frontmatter:from-fm', 'dir:from-dir'] })
  const fmWins = archiveIdentity({ frontmatterName: 'from-fm', archiveDir: 'foo-20261215120000' })
  assert.deepEqual(fmWins, { skillId: 'from-fm', source: 'frontmatter', conflicts: ['dir:foo'] })
  assert.deepEqual(archiveIdentity({ archiveDir: 'Bad_Dir' }), { skillId: null, source: 'none', conflicts: [] })
  assert.equal(archiveTimestamp('2026-12-15T12:34:56.000Z'), '20261215123456')
  assert.equal(archiveDirectoryFor('foo', '2026-12-15T12:34:56.000Z', []), 'foo')
  assert.equal(archiveDirectoryFor('foo', '2026-12-15T12:34:56.000Z', ['foo']), 'foo-20261215123456')
  assert.equal(archiveDirectoryFor('foo', '2026-12-15T12:34:56.000Z', ['foo', 'foo-20261215123456']), 'foo-20261215123456-2')
  assert.throws(() => archiveDirectoryFor('Bad_Dir', '2026-12-15T12:34:56.000Z'))
})

test('document body: fenced blocks, H2 scan, hook/keep scan (fence-aware, CRLF, dedupe)', () => {
  const fences = scanFences(['```', 'a', '~~~', '````', 'b', '```', 'c'])
  assert.deepEqual(fences.marker, [true, false, true, true, false, true, false])
  assert.deepEqual(fences.inside, [false, true, true, false, false, false, true])
  const longer = scanFences(['````', '```', '## inside', '````', '## outside'])
  assert.deepEqual(longer.inside, [false, true, true, false, false])
  const body = '# T\n\n```\n## Fake\n- x → references/fake.md\n```\n\n## Real\n\n- schema 失败 → references/real.md\n<!-- keep: references/kept.md 等上游修复 -->\n'
  assert.deepEqual(h2Sections(body).map((section) => section.title), ['Real'])
  assert.equal(h2Sections('## A\n\nx\n\n## A\n\ny\n').map((section) => section.count).join(','), '2,2')
  assert.equal(normalizeHeading('## Details'), 'Details')
  assert.equal(normalizeHeading('  Details  '), 'Details')
  const hooks = scanBodyHooks(body)
  assert.deepEqual(hooks.targets, ['references/real.md'])
  assert.equal(hooks.kept.get('references/kept.md'), '等上游修复')
  const crlf = '- 症状 → references/x.md\r\n- 另一症状 → references/x.md\r\n'
  assert.deepEqual(scanBodyHooks(crlf).targets, ['references/x.md'])
  assert.deepEqual(scanBodyHooks(`- ${'x'.repeat(61)} → references/x.md`).targets, [])
  assert.deepEqual(scanBodyHooks('- label → references/x.md 补充').targets, [])
  assert.equal(scanBodyHooks('<!-- keep: references/x.md -->').kept.size, 0)
  assert.equal(scanBodyHooks('<!-- keep: 这条先留着 -->').kept.size, 0)
})
