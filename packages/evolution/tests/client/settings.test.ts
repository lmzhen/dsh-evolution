/**
 * E3 settings metadata: 44 declared fields / 7 row cards cover the C2 E3 set (40 live + 4 declared-only),
 * 44 rows in
 * `PARAM_CATALOG` with tier E3), every label/hint/unit/value label exists in all eight languages
 * and is actually referenced, the one relation (archiveAfterDays >= staleAfterDays) is enforced on
 * the card, and the configForms op shapes are the platform's own path ops.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PARAM_CATALOG } from '../../src/shared/contract.ts'
import { CATALOG, LOCALES, hasMessage } from '../../src/client/i18n/index.ts'
import { PARAM_COPY, PARAM_COPY_LANGS, fieldHint, fieldLabel, groupLabel, unitLabel, valueLabel } from '../../src/client/settings/param-copy.ts'
import {
  PARAM_CARDS, SETTINGS_GROUP_ORDER, controlText, effectiveValue, fieldGroupTitle, fieldHelp,
  fieldTitle, fieldUnit, groupCards, invalidReason, isOverridden, parseFor, peerOf, saveOps, selectChoices,
  setOp, unsetOp, type ParamField,
} from '../../src/client/settings/params.ts'
import { makeT } from '../../src/client/i18n/index.ts'
import { mutationAccepted } from '../../src/client/context.ts'

const cardOf = (row: string) => PARAM_CARDS.find(card => card.row === row)
const E3_FIELDS = PARAM_CARDS.flatMap(card => card.fields)

test('UI-01 config form mutation only accepts literal true; false/undefined keep draft and are not success', () => {
  assert.equal(mutationAccepted(true), true)
  assert.equal(mutationAccepted(false), false)
  assert.equal(mutationAccepted(undefined), false)
  assert.equal(mutationAccepted({ ok: true }), false)
})

const t = makeT('en')

test('settings: seven row cards cover the 44 E3 fields with the C2 distribution', () => {
  assert.deepEqual(PARAM_CARDS.map(card => card.row), ['evolution-approval', 'merge', 'skill-authoring', 'curator', 'maintenance', 'review', 'memory'])
  const counts = Object.fromEntries(PARAM_CARDS.map(card => [card.row, card.fields.length]))
  assert.deepEqual(counts, { 'evolution-approval': 3, merge: 3, 'skill-authoring': 10, curator: 12, maintenance: 1, review: 8, memory: 7 })
  assert.equal(E3_FIELDS.length, 44)
  const controls = { number: 0, switch: 0, select: 0, text: 0 }
  for (const field of E3_FIELDS) controls[field.control] += 1
  assert.deepEqual(controls, { number: 27, switch: 10, select: 7, text: 0 })
  assert.equal(new Set(E3_FIELDS.map(field => field.id)).size, 44, 'canonical field ids are unique')
  assert.equal(new Set(E3_FIELDS.map(field => field.copyKey)).size, 44, 'copy keys are unique')
  // Old settings namespaces per card (for the legacy note and the migration mapping).
  assert.deepEqual(cardOf('evolution-approval')?.oldNamespaces, ['evolution-approval'])
  assert.deepEqual(cardOf('review')?.oldNamespaces, ['evolution-review'])
  assert.deepEqual(cardOf('memory')?.oldNamespaces, ['memory-files', 'tool-memory'])
  assert.deepEqual(cardOf('skill-authoring')?.oldNamespaces, ['tool-skill-manage', 'evolution-skills'])
  assert.deepEqual(cardOf('curator')?.oldNamespaces, ['evolution-curator'])
  assert.deepEqual(cardOf('maintenance')?.oldNamespaces, ['evolution-commands'])
  assert.deepEqual(cardOf('merge')?.oldNamespaces, ['evolution-merge'])
})

test('settings: the 44 canonical E3 field ids equal PARAM_CATALOG and only runtime-backed fields are live', () => {
  const e3 = PARAM_CATALOG.filter(row => row[3] === 'E3')
  assert.equal(e3.length, 44)
  assert.equal(e3.filter(row => row[4] === 'live').length, 40)
  const catalogTargets = e3.map(row => row[1]).sort()
  assert.deepEqual(E3_FIELDS.map(field => field.id).sort(), catalogTargets)
  for (const field of E3_FIELDS) {
    const row = e3.find(entry => entry[1] === field.id)
    assert.ok(row !== undefined, 'field not in PARAM_CATALOG: ' + field.id)
    assert.equal(field.applies, row![4], 'UI applies must come from the single PARAM_CATALOG authority: ' + field.id)
    assert.ok(row![4] === 'live' || row![4] === 'none', 'E3 fields are either runtime-backed or declared-only: ' + field.id)
    assert.equal(field.id, field.id.split('.')[0] + '.' + field.key)
    const card = PARAM_CARDS.find(entry => entry.fields.includes(field))
    assert.equal(field.id.split('.')[0], card?.row, 'canonical prefix is the row id: ' + field.id)
  }
  // Retired/legacy rows (E1/E2/E4, removed/installer) never leak into the settings cards.
  const nonE3 = new Set(PARAM_CATALOG.filter(row => row[3] !== 'E3').map(row => row[1]))
  for (const field of E3_FIELDS) assert.ok(!nonE3.has(field.id))
})

test('UI-04 no runtime-less E3 knob is advertised as live; every live field is named by non-metadata runtime source', () => {
  const declaredOnly = E3_FIELDS.filter(field => field.applies === 'none').map(field => field.id).sort()
  assert.deepEqual(declaredOnly, [
    'memory.maxConsolidationFailures', 'merge.mergeRunTimeoutMinutes', 'merge.mergeSkippedTtlDays', 'skill-authoring.strictCrossSource',
  ])
  const src = fileURLToPath(new URL('../../src/', import.meta.url))
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
  const runtime = walk(src).filter(file => file.endsWith('.ts')).filter(file => {
    const rel = relative(src, file).replaceAll('\\', '/')
    const metadata = rel === 'platform/config-schema.ts' || rel === 'shared/contract.ts'
      || rel === 'client/settings/params.ts' || rel === 'client/settings/param-copy.ts' || rel.startsWith('client/i18n/')
    return !metadata
  })
  const text = runtime.map(file => readFileSync(file, 'utf8')).join('\n')
  for (const field of E3_FIELDS.filter(entry => entry.applies === 'live')) {
    assert.ok(text.includes(field.id) || text.includes(field.key), 'live E3 field has no non-metadata runtime consumer: ' + field.id)
  }
  for (const id of ['skill-authoring.strictCrossSource', 'memory.maxConsolidationFailures']) {
    assert.equal(text.includes(id), false, 'declared-only setting must not pretend to be consumed: ' + id)
  }
})

test('settings: every field has eight-language label/hint copy, and units/value labels exist for controls that use them', () => {
  const usedFields = new Set(E3_FIELDS.map(field => field.copyKey))
  const usedGroups = new Set(E3_FIELDS.map(field => field.group))
  const usedUnits = new Set(E3_FIELDS.map(field => field.unit).filter((unit): unit is string => unit !== undefined))
  const usedValueSets = new Set(E3_FIELDS.filter(field => field.control === 'select').map(field => field.valueCopyKey ?? field.copyKey))
  assert.deepEqual([...usedFields].sort(), Object.keys(PARAM_COPY.fields).sort(), 'no dead param-copy field rows')
  assert.deepEqual([...usedGroups].sort(), Object.keys(PARAM_COPY.groups).sort(), 'no dead param-copy group rows')
  assert.deepEqual([...usedUnits].sort(), Object.keys(PARAM_COPY.units).sort(), 'no dead param-copy unit rows')
  assert.deepEqual([...usedValueSets].sort(), Object.keys(PARAM_COPY.values).sort(), 'no dead param-copy value rows')
  for (const field of E3_FIELDS) {
    const label = PARAM_COPY.fields[field.copyKey as keyof typeof PARAM_COPY.fields]
    assert.ok(label !== undefined, 'missing copy for ' + field.copyKey)
    for (const lang of LOCALES) {
      assert.ok(fieldLabel(lang, field.copyKey).trim() !== '', field.copyKey + '.label.' + lang)
      assert.ok(fieldHint(lang, field.copyKey).trim() !== '', field.copyKey + '.hint.' + lang)
    }
    if (field.control === 'number') {
      assert.ok(field.unit !== undefined, 'number field without unit: ' + field.id)
      for (const lang of LOCALES) assert.ok(fieldUnit(lang, field).trim() !== '')
    }
    if (field.control === 'select') {
      assert.ok(field.values !== undefined && field.values.length > 0, 'select without values: ' + field.id)
      const set = PARAM_COPY.values[(field.valueCopyKey ?? field.copyKey) as keyof typeof PARAM_COPY.values] as Record<string, unknown> | undefined
      assert.ok(set !== undefined, 'select without value labels: ' + field.id)
      for (const value of field.values!) {
        assert.ok(Object.hasOwn(set!, value), 'missing value label ' + field.id + '=' + value)
        for (const lang of LOCALES) assert.notEqual(valueLabel(lang, field.valueCopyKey ?? field.copyKey, value), '')
        assert.equal(selectChoices('en', field).find(choice => choice.value === value)?.value, value)
      }
    }
    if (field.control === 'switch') assert.equal(field.unit, undefined)
  }
  for (const lang of LOCALES) for (const group of usedGroups) assert.ok(groupLabel(lang, group).trim() !== '', group + '.' + lang)
  assert.equal(valueLabel('zh', 'reviewMode', 'aux'), '插件内辅助')
  assert.equal(fieldLabel('zh', 'reviewSkillInterval'), '技能检查间隔')
  assert.equal(unitLabel('en', '毫秒'), 'ms')
  assert.equal(groupLabel('en', 'write-caps'), 'Write limits')
  assert.equal(valueLabel('en', 'reviewMode', 'mystery'), 'mystery', 'unknown select values read as the raw value')
  assert.equal(fieldLabel('en', 'no-such-copy'), 'no-such-copy')
})

test('settings: the one relation (archiveAfterDays >= staleAfterDays) is declared on the same card', () => {
  const related = E3_FIELDS.filter(field => field.atLeast !== undefined)
  assert.deepEqual(related.map(field => [field.id, field.atLeast]), [['curator.archiveAfterDays', 'staleAfterDays']])
  const curator = cardOf('curator')!
  const field = curator.fields.find(entry => entry.key === 'archiveAfterDays')!
  const peer = peerOf(curator, field)!
  assert.equal(peer.key, 'staleAfterDays')
  assert.equal(peerOf(curator, peer), undefined)
  assert.equal(peerOf(curator, curator.fields.find(entry => entry.key === 'llmReview')!), undefined)
})

test('UI-20 E3 param copy is the hand-maintained canonical catalogue with exact eight-language coverage (no fallback holes)', () => {
  const want = [...LOCALES].sort()
  const check = (row: Record<string, unknown> | undefined, where: string): void => {
    assert.ok(row !== undefined, 'missing localized row: ' + where)
    assert.deepEqual(Object.keys(row).sort(), want, 'locale keys must match LOCALES exactly: ' + where)
    for (const lang of LOCALES) {
      const value = row[lang]
      assert.equal(typeof value, 'string', where + '.' + lang)
      assert.ok(typeof value === 'string' && value.trim() !== '', 'empty translation: ' + where + '.' + lang)
    }
  }
  for (const [key, entry] of Object.entries(PARAM_COPY.fields)) { check(entry.label, key + '.label'); check(entry.hint, key + '.hint') }
  for (const [key, row] of Object.entries(PARAM_COPY.groups)) check(row, 'group.' + key)
  for (const [key, row] of Object.entries(PARAM_COPY.units)) check(row, 'unit.' + key)
  for (const [param, values] of Object.entries(PARAM_COPY.values)) for (const [value, row] of Object.entries(values)) check(row, 'value.' + param + '.' + value)
  assert.deepEqual([...PARAM_COPY_LANGS].sort(), want)
  const source = readFileSync(fileURLToPath(new URL('../../src/client/settings/param-copy.ts', import.meta.url)), 'utf8')
  const header = source.slice(0, source.indexOf('import type'))
  assert.ok(header.includes('canonical hand-maintained'), 'source header must state the real ownership')
  for (const falseClaim of ['_lab', 'Emitted by', 'Do not edit by hand']) assert.equal(header.includes(falseClaim), false, 'stale emitter claim: ' + falseClaim)
})

test('settings: empty number text is "no override" (unset), non-numeric numbers/selects/relation are refused', () => {
  const curator = cardOf('curator')!
  const archive = curator.fields.find(entry => entry.key === 'archiveAfterDays')!
  const stale = curator.fields.find(entry => entry.key === 'staleAfterDays')!
  // QA-04: optional number fields (e.g. curator.healthSoftBodyChars) start empty; empty is valid and
  // saving it removes the override instead of sending the string '' to the host.
  assert.equal(invalidReason('en', t, archive, '', undefined, undefined), null)
  assert.deepEqual(saveOps(archive, ''), [unsetOp(archive)])
  assert.deepEqual(saveOps(archive, ' 30 '), [setOp(archive, 30)])
  assert.deepEqual(saveOps(stale, '45'), [setOp(stale, 45)])
  const optional = curator.fields.find(entry => entry.key === 'healthSoftBodyChars')!
  assert.equal(controlText(effectiveValue({ value: {}, base: {} }, optional)), '')
  assert.equal(invalidReason('en', t, optional, '', undefined, undefined), null)
  assert.equal(invalidReason('en', t, optional, 'abc', undefined, undefined), t('settings.invalidNumber'))
  assert.equal(invalidReason('en', t, archive, 'abc', undefined, undefined), t('settings.invalidNumber'))
  assert.equal(invalidReason('en', t, archive, '30', '45', stale), t('settings.invalidAtLeast', { n: 45, unit: fieldUnit('en', archive), field: fieldTitle('en', stale) }))
  assert.equal(invalidReason('en', t, archive, '45', '45', stale), null)
  assert.equal(invalidReason('en', t, archive, '60', '45', stale), null)
  assert.equal(invalidReason('en', t, stale, '45', undefined, undefined), null)
  const confirm = E3_FIELDS.find(entry => entry.id === 'evolution-approval.approvalConfirm')!
  assert.equal(invalidReason('en', t, confirm, 'auto', undefined, undefined), null)
  assert.equal(invalidReason('en', t, confirm, 'timeout', undefined, undefined), t('settings.invalidSelect'))
  const flag = E3_FIELDS.find(entry => entry.id === 'evolution-approval.enabled')!
  assert.equal(invalidReason('en', t, flag, 'true', undefined, undefined), null)
  assert.equal(invalidReason('en', t, flag, 'false', undefined, undefined), null)
})

test('settings: parseFor / effectiveValue / isOverridden / ops speak the relative configForms vocabulary', () => {
  const ttl = E3_FIELDS.find(entry => entry.id === 'evolution-approval.pendingTtlMs')!
  assert.equal(ttl.key, 'pendingTtlMs')
  assert.equal(parseFor('switch', 'true'), true)
  assert.equal(parseFor('switch', 'false'), false)
  assert.equal(parseFor('number', ' 2500 '), 2500)
  assert.equal(parseFor('number', 'oops'), 'oops', 'a bad number stays raw so the host can refuse it')
  assert.equal(parseFor('select', ' auto '), 'auto')
  assert.deepEqual(setOp(ttl, 2500), { op: 'set', path: ['pendingTtlMs'], value: 2500 })
  assert.deepEqual(unsetOp(ttl), { op: 'unset', path: ['pendingTtlMs'] })
  assert.equal(effectiveValue({ value: { pendingTtlMs: 1000 }, base: { pendingTtlMs: 0 } }, ttl), 1000)
  assert.equal(effectiveValue({ base: { pendingTtlMs: 0 } }, ttl), 0)
  assert.equal(effectiveValue(undefined, ttl), undefined)
  assert.equal(isOverridden({ user: { pendingTtlMs: 1000 } }, ttl), true)
  assert.equal(isOverridden({ user: {} }, ttl), false)
  assert.equal(isOverridden(undefined, ttl), false)
  assert.equal(controlText(undefined), '')
  assert.equal(controlText(true), 'true')
  assert.equal(controlText(12), '12')
})

test('settings: cards group by task in the old order and every card title/hint has copy', () => {
  assert.deepEqual([...SETTINGS_GROUP_ORDER], ['write', 'organize', 'memory'])
  const groups = groupCards()
  assert.deepEqual(groups.map(group => group.group), ['write', 'organize', 'memory'])
  assert.deepEqual(groups[0]!.cards.map(card => card.row), ['evolution-approval', 'merge', 'skill-authoring'])
  assert.deepEqual(groups[1]!.cards.map(card => card.row), ['curator', 'maintenance'])
  assert.deepEqual(groups[2]!.cards.map(card => card.row), ['review', 'memory'])
  for (const card of PARAM_CARDS) {
    assert.ok(hasMessage(card.titleKey), 'missing card title ' + card.titleKey)
    assert.ok(hasMessage(card.hintKey), 'missing card hint ' + card.hintKey)
    for (const lang of LOCALES) assert.notEqual(fieldHelp(lang, card.fields[0]!), '')
  }
  assert.equal(fieldGroupTitle('zh', 'review'), '审查')
  // The group heading keys used by the page exist in the catalog.
  for (const key of ['settings.group.write', 'settings.group.organize', 'settings.group.memory']) assert.ok(hasMessage(key))
  assert.ok((CATALOG as Record<string, unknown>)['settings.card.approval'] !== undefined)
  // Every E3 field's group is one of the six parameter groups.
  const groupsUsed = new Set(E3_FIELDS.map(field => field.group))
  assert.deepEqual([...groupsUsed].sort(), ['curator', 'deployment', 'memory', 'merge', 'review', 'write-caps'])
})
