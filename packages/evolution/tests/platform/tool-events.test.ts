/**
 * Platform tool-event bridge tests (G3 tools; 28 §5.1 / 10 §6.4).
 * Normalizer: one settled signal per dispatch across native `tool/call`+`tool/result`,
 * PTC `tool/ptc-dispatch*`, and `/name` `user/message` invocation; scope keys; replays.
 * Evidence: skill body hash match (DB or provider short map) records `skill:<id>`;
 * support reads record `support:<id>:<rel>` only for a complete, hash-equal read;
 * failures/truncation/binary/mismatch never record; review channel skips usage; usage
 * is creation-free; failures stay contained. No real host/home.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { observeSupportRead } from '../../src/shared/support-read.ts'
import {
  ToolDispatchNormalizer,
  attachToolEvents,
  createSessionAuditedProbe,
  extractText,
  skillEnvelopeOf,
} from '../../src/platform/tool-events.ts'
import { createToolEvents, mapSupportPath, supportReadCandidates, type ToolEventsDeps } from '../../src/platform/tool-evidence.ts'
import type { SessionLike, ToolEventLike } from '../../src/platform/tool-events.ts'

const SESSION = { id: 's1' }
const ACTOR = { type: 'session' as const, id: 's1' }
const SKILL_MD = '---\nname: alpha\ndescription: "skill alpha"\n---\n\n# alpha\n\nUse alpha well.\n'
const BODY = '# alpha\n\nUse alpha well.\n'
const NEW_BODY = '# alpha\n\nRewritten body.\n'
const SKILL_HASH = sha256Hex(SKILL_MD)

function envelope(name: string, body: string): string {
  return `<skill_content name="${name}">\n<skill_resources>\nResources for this skill are managed by provider "dsh-evolution".\nLoad referenced resources only as needed.\n</skill_resources>\n\n<skill_instructions>\n${body}\n</skill_instructions>\n</skill_content>`
}

const callEvent = (callId: string, name: string, args: unknown): ToolEventLike => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } })
const resultEvent = (callId: string, text: string | null, extra: { isError?: boolean; error?: unknown; meta?: unknown; blocks?: unknown } = {}): ToolEventLike => ({
  type: 'tool/result',
  data: {
    message: {
      role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId,
      content: extra.blocks ?? (text === null ? [{ type: 'image', attachmentId: 'a1' }] : [{ type: 'text', text }]),
      ...(extra.isError === true ? { isError: true } : {}),
    },
    ...(extra.error === undefined ? {} : { error: extra.error }),
    ...(extra.meta === undefined ? {} : { meta: extra.meta }),
  },
})
const ptcStartEvent = (subCallId: string, name: string, args: unknown): ToolEventLike => ({ type: 'tool/ptc-dispatch-start', data: { rootCallId: 'root', parentCallId: 'root', subCallId, name, arguments: args } })
const ptcSettleEvent = (subCallId: string, name: string, args: unknown, text: string, isError = false): ToolEventLike => ({ type: 'tool/ptc-dispatch', data: { rootCallId: 'root', parentCallId: 'root', subCallId, name, arguments: args, isError, content: [{ type: 'text', text }] } })
const invokeEvent = (id: string, name: string, body: string): ToolEventLike => ({ type: 'user/message', data: { id, role: 'user', source: { kind: 'skill-invocation', name, form: 'instructions' }, content: [{ type: 'text', text: envelope(name, body) }] } })

/** Feed one native dispatch through the recorder. */
function native(recorder: { handleEvent(session: SessionLike | undefined, event: ToolEventLike): void }, callId: string, name: string, args: unknown, result: ToolEventLike, session: SessionLike = SESSION): void {
  recorder.handleEvent(session, callEvent(callId, name, args))
  recorder.handleEvent(session, result)
}

interface RecorderFixture {
  recorder: ReturnType<typeof createToolEvents>
  evidence: Array<{ actor: unknown; resource: string; hash: string; paths: string[]; source: string }>
  view: Array<Record<string, unknown>>
  support: Array<Record<string, unknown>>
  diagnostics: Array<{ area: string; code: string; detail?: string }>
  warns: string[]
  deps: ToolEventsDeps
}

function makeRecorder(overrides: Partial<ToolEventsDeps> = {}): RecorderFixture {
  const evidence: RecorderFixture['evidence'] = []
  const view: RecorderFixture['view'] = []
  const support: RecorderFixture['support'] = []
  const diagnostics: RecorderFixture['diagnostics'] = []
  const warns: string[] = []
  const supportText = 'line one\nline two\n'
  const deps: ToolEventsDeps = {
    skillsRoot: 'D:/home/skills',
    readSkill: (name) => name === 'alpha' ? { hash: SKILL_HASH, body: BODY } : null,
    readSupport: (skillId, rel) => skillId === 'alpha' && rel === 'references/guide.md' ? { hash: sha256Hex(supportText), text: supportText } : null,
    recordEvidence: (actor, resource, hash, paths, source) => { evidence.push({ actor, resource, hash, paths, source }) },
    usage: {
      bumpView: (skillId, options) => { view.push({ skillId, ...options }); return Promise.resolve({ written: true }) },
      bumpSupportRead: (skillId, rel, options) => { support.push({ skillId, rel, ...options }); return Promise.resolve({ written: true }) },
    },
    diagnostics: { record: (area, event) => { diagnostics.push({ area, ...event }) } },
    logger: { warn: (message) => { warns.push(message) } },
    ...overrides,
  }
  return { recorder: createToolEvents(deps), evidence, view, support, diagnostics, warns, deps }
}

function readResult(lines: string[], opts: { path?: string; totalLines?: number; footer?: string; offset?: number } = {}): { text: string; meta: unknown } {
  const path = opts.path ?? 'D:/home/skills/alpha/references/guide.md'
  const total = opts.totalLines ?? lines.length
  const footer = opts.footer ?? `(End of file - total ${total} lines)`
  const body = lines.length === 0 ? footer : `${lines.map((line, i) => `${i + 1}: ${line}`).join('\n')}\n\n${footer}`
  return {
    text: `<path>${path}</path>\n<type>file</type>\n<content>\n${body}\n</content>`,
    meta: { path, offset: opts.offset ?? 1, lines: lines.map((text, i) => ({ number: i + 1, text })), totalLines: total },
  }
}

test('normalizer: native call/result, PTC start/settle, invocation, scope keys and replay dedupe', () => {
  const n = new ToolDispatchNormalizer()
  // native pair: one signal, settled once
  const call = callEvent('c1', 'skill', { name: 'alpha' })
  assert.equal(n.advance(call, 's1')?.name, 'skill')
  assert.equal(n.settledSignalOf(call, 's1'), null)
  const res = resultEvent('c1', 'hello', { meta: { m: 1 } })
  assert.equal(n.advance(res, 's1'), null)
  const signal = n.settledSignalOf(res, 's1')
  assert.equal(signal?.kind, 'native')
  assert.equal(signal?.ok, true)
  assert.equal(signal?.text, 'hello')
  assert.deepEqual(signal?.meta, { m: 1 })
  assert.equal(n.settledSignalOf(res, 's1'), null, 'replayed settle does not fire twice')
  // failure shapes: message.isError or event error → ok false
  n.advance(callEvent('c2', 'skill', { name: 'beta' }), 's1')
  n.advance(resultEvent('c2', 'nope', { isError: true }), 's1')
  assert.equal(n.settledSignalOf(resultEvent('c2', 'nope', { isError: true }), 's1')?.ok, false)
  n.advance(callEvent('c3', 'skill', { name: 'gamma' }), 's1')
  n.advance(resultEvent('c3', 'nope', { error: { code: 'X' } }), 's1')
  assert.equal(n.settledSignalOf(resultEvent('c3', 'nope', { error: { code: 'X' } }), 's1')?.ok, false)
  // PTC pair
  const start = ptcStartEvent('p1', 'skill', { name: 'alpha' })
  assert.equal(n.advance(start, 's1')?.kind, 'program')
  assert.equal(n.settledSignalOf(start, 's1'), null)
  const settle = ptcSettleEvent('p1', 'skill', { name: 'alpha' }, 'ptc text')
  assert.equal(n.advance(settle, 's1'), null)
  const ptcSignal = n.settledSignalOf(settle, 's1')
  assert.equal(ptcSignal?.ok, true)
  assert.equal(ptcSignal?.text, 'ptc text')
  assert.equal(n.settledSignalOf(settle, 's1'), null)
  // unpaired PTC settle reveals + settles once
  const orphan = ptcSettleEvent('p2', 'skill', { name: 'alpha' }, 'orphan')
  assert.equal(n.advance(orphan, 's1')?.ok, true)
  assert.equal(n.settledSignalOf(orphan, 's1')?.callId, 'p2')
  assert.equal(n.settledSignalOf(orphan, 's1'), null)
  // /name invocation message
  const inv = invokeEvent('m1', 'alpha', BODY)
  const invSignal = n.advance(inv, 's1')
  assert.equal(invSignal?.kind, 'invocation')
  assert.equal(invSignal?.name, 'alpha')
  assert.equal(n.settledSignalOf(inv, 's1')?.ok, true)
  assert.equal(n.settledSignalOf(inv, 's1'), null)
  // same call id in two sessions stays independent
  const n2 = new ToolDispatchNormalizer()
  n2.advance(callEvent('x', 'skill', { name: 'alpha' }), 'sA')
  n2.advance(callEvent('x', 'skill', { name: 'beta' }), 'sB')
  assert.equal(n2.settledSignalOf(resultEvent('x', 'A'), 'sA')?.name, 'skill')
  assert.equal(n2.settledSignalOf(resultEvent('x', 'B'), 'sB')?.name, 'skill')
  // junk is ignored, never thrown
  for (const junk of [{}, { type: 'tool/result', data: {} }, { type: 'tool/call', data: { callId: 'x' } }, { type: 'user/message', data: { source: { kind: 'user' } } }, { type: 'tool/ptc-dispatch', data: { subCallId: 'z' } }] as ToolEventLike[]) {
    assert.equal(n.advance(junk, 's1'), null)
  }
})

test('helpers: text extraction, envelope, support path mapping and read candidates', () => {
  assert.equal(extractText('x'), 'x')
  assert.equal(extractText([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'a\nb')
  assert.equal(extractText([{ type: 'image' }]), undefined)
  const env = skillEnvelopeOf(envelope('alpha', BODY))
  assert.equal(env?.name, 'alpha')
  assert.equal(env?.body, BODY)
  assert.equal(skillEnvelopeOf('<skill_content name="alpha">\nno instructions'), null)
  assert.equal(skillEnvelopeOf('plain text'), null)
  // body containing the closing tag still resolves at the LAST closing tag
  assert.equal(skillEnvelopeOf(envelope('alpha', 'mentions </skill_instructions> inline'))?.body, 'mentions </skill_instructions> inline')
  // path mapping: root prefix (both separators, case-insensitive), /skills/ marker, logical path; traversal refused
  assert.deepEqual(mapSupportPath('D:\\home\\skills\\alpha\\references\\guide.md', 'D:/home/skills'), { skillId: 'alpha', rel: 'references/guide.md' })
  assert.deepEqual(mapSupportPath('d:/HOME/SKILLS/alpha/scripts/run.sh', 'D:/home/skills'), { skillId: 'alpha', rel: 'scripts/run.sh' })
  assert.deepEqual(mapSupportPath('/other/skills/alpha/references/a.md', 'D:/home/skills'), { skillId: 'alpha', rel: 'references/a.md' })
  assert.deepEqual(mapSupportPath('skills/alpha/scripts/run.sh', 'D:/home/skills'), { skillId: 'alpha', rel: 'scripts/run.sh' })
  assert.equal(mapSupportPath('D:/home/skills/alpha/references/../evil.md', 'D:/home/skills'), null)
  assert.equal(mapSupportPath('D:/home/skills/alpha/SKILL.md', 'D:/home/skills'), null)
  assert.equal(mapSupportPath('D:/home/skills/alpha/references', 'D:/home/skills'), null)
  assert.equal(mapSupportPath('D:/elsewhere/file.md', 'D:/home/skills'), null)
  assert.equal(mapSupportPath('', 'D:/home/skills'), null)
  // complete platform read: numbered lines + end-of-file footer → LF / trailing-LF / CRLF candidates
  const r = readResult(['line one', 'line two'])
  const c = supportReadCandidates(r.text, r.meta)
  assert.equal(c.path, 'D:/home/skills/alpha/references/guide.md')
  assert.ok(c.candidates.includes('line one\nline two'))
  assert.ok(c.candidates.includes('line one\nline two\n'))
  assert.ok(c.candidates.includes('line one\r\nline two\r\n'))
  const empty = readResult([])
  const emptyCandidates = supportReadCandidates(empty.text, empty.meta)
  assert.equal(emptyCandidates.path, 'D:/home/skills/alpha/references/guide.md')
  assert.deepEqual(emptyCandidates.candidates, ['', '\n'], 'platform empty read uses a single newline before the EOF footer and still yields empty-file evidence candidates')
  // truncation markers refuse candidates
  assert.deepEqual(supportReadCandidates(readResult(['line one'], { totalLines: 2, footer: '(Showing lines 1-1 of 2. Use offset=2 to continue.)' }).text, undefined).candidates, [])
  assert.deepEqual(supportReadCandidates(readResult(['line one'], { totalLines: 1, footer: '(Output capped. Showing lines 1-1. Use offset=2 to continue.)' }).text, undefined).candidates, [])
  assert.deepEqual(supportReadCandidates(readResult(['x... (line truncated to 2000 chars)']).text, undefined).candidates, [])
  const offsetRead = readResult(['line one'], { offset: 2 })
  assert.deepEqual(supportReadCandidates(offsetRead.text, offsetRead.meta).candidates, [])
  // meta present but text not ending with the EOF footer → refuse
  const badText = readResult(['line one']).text.replace('(End of file', '(Showing lines 1-1 of 2. Use offset=2 to continue.)\n(End of file')
  assert.deepEqual(supportReadCandidates(badText, { path: 'D:/home/skills/alpha/references/guide.md', offset: 1, totalLines: 1, lines: [{ number: 1, text: 'line one' }] }).candidates, [])
  // generic raw tool output: one candidate equal to the text
  assert.deepEqual(supportReadCandidates('raw\n', undefined), { path: null, candidates: ['raw\n'] })
})

test('evidence: skill tool + /name invocation + PTC read record only on a hash-equal body; usage is creation-free', async () => {
  const f = makeRecorder()
  native(f.recorder, 'c1', 'skill', { name: 'alpha' }, resultEvent('c1', envelope('alpha', BODY)))
  assert.equal(f.evidence.length, 1)
  assert.deepEqual(f.evidence[0], { actor: ACTOR, resource: 'skill:alpha', hash: SKILL_HASH, paths: ['skills/alpha/SKILL.md'], source: 'tool.skill' })
  assert.equal(f.view.length, 1)
  assert.deepEqual(f.view[0], { skillId: 'alpha', sessionId: 's1', actor: ACTOR, create: false })
  // hash mismatch (result body differs from DB body) → nothing
  native(f.recorder, 'c2', 'skill', { name: 'alpha' }, resultEvent('c2', envelope('alpha', NEW_BODY)))
  assert.equal(f.evidence.length, 1)
  assert.equal(f.view.length, 1)
  // envelope name disagrees with args name → nothing
  native(f.recorder, 'c3', 'skill', { name: 'alpha' }, resultEvent('c3', envelope('beta', BODY)))
  assert.equal(f.evidence.length, 1)
  // failed skill result → nothing
  native(f.recorder, 'c4', 'skill', { name: 'alpha' }, resultEvent('c4', envelope('alpha', BODY), { isError: true }))
  assert.equal(f.evidence.length, 1)
  // frameless/truncated result → nothing
  native(f.recorder, 'c5', 'skill', { name: 'alpha' }, resultEvent('c5', '<skill_content name="alpha">\n<skill_instructions>\n# alpha\n\nUse alpha well.'))
  assert.equal(f.evidence.length, 1)
  // unknown skill name → nothing
  native(f.recorder, 'c6', 'skill', { name: 'unknown' }, resultEvent('c6', envelope('unknown', BODY)))
  assert.equal(f.evidence.length, 1)
  // /name explicit invocation message → evidence + view
  f.recorder.handleEvent(SESSION, invokeEvent('m1', 'alpha', BODY))
  assert.equal(f.evidence.length, 2)
  assert.deepEqual(f.evidence[1], { actor: ACTOR, resource: 'skill:alpha', hash: SKILL_HASH, paths: ['skills/alpha/SKILL.md'], source: 'tool.skill' })
  assert.equal(f.view.length, 2)
  // PTC nested skill read → evidence; replayed settle does not double
  f.recorder.handleEvent(SESSION, ptcStartEvent('p1', 'skill', { name: 'alpha' }))
  const settle = ptcSettleEvent('p1', 'skill', { name: 'alpha' }, envelope('alpha', BODY))
  f.recorder.handleEvent(SESSION, settle)
  f.recorder.handleEvent(SESSION, settle)
  assert.equal(f.evidence.length, 3)
  assert.equal(f.view.length, 3)
  // review channel: evidence still recorded, usage NOT bumped
  const reviewSession = { id: 'review-session' }
  const rf = makeRecorder({ isReviewSession: (id) => id === 'review-session' })
  rf.recorder.handleEvent(reviewSession, callEvent('r1', 'skill', { name: 'alpha' }))
  rf.recorder.handleEvent(reviewSession, resultEvent('r1', envelope('alpha', BODY)))
  assert.equal(rf.evidence.length, 1)
  assert.equal(rf.evidence[0]!.actor.type, 'session')
  assert.deepEqual(rf.evidence[0]!.actor, { type: 'session', id: 'review-session' })
  assert.equal(rf.view.length, 0)
  // sessionScoped probe false: evidence yes, usage no
  const sf = makeRecorder({ sessionAudited: () => false })
  native(sf.recorder, 'c9', 'skill', { name: 'alpha' }, resultEvent('c9', envelope('alpha', BODY)))
  assert.equal(sf.evidence.length, 1)
  assert.equal(sf.view.length, 0)
})

test('evidence: support reads record only for a complete hash-equal read of a support file under the skills root', () => {
  const f = makeRecorder()
  const path = 'D:/home/skills/alpha/references/guide.md'
  const good = readResult(['line one', 'line two'], { path })
  native(f.recorder, 'c1', 'read', { file_path: path }, resultEvent('c1', good.text, { meta: good.meta }))
  assert.equal(f.evidence.length, 1)
  assert.deepEqual(f.evidence[0], { actor: ACTOR, resource: 'support:alpha:references/guide.md', hash: sha256Hex('line one\nline two\n'), paths: ['skills/alpha/references/guide.md'], source: 'tool.file' })
  assert.deepEqual(f.support[0], { skillId: 'alpha', rel: 'references/guide.md', sessionId: 's1', actor: ACTOR, create: false })
  // exact raw text candidate via any tool (no tool-name allowlist, no meta/envelope)
  const g = makeRecorder({ readSupport: () => ({ hash: sha256Hex('raw content'), text: 'raw content' }) })
  const rawCall = callEvent('raw1', 'cat', { path: 'D:/home/skills/alpha/scripts/run.sh' })
  g.recorder.handleEvent(SESSION, rawCall)
  g.recorder.handleEvent(SESSION, resultEvent('raw1', 'raw content'))
  assert.equal(g.evidence.length, 1)
  assert.equal(g.evidence[0]!.resource, 'support:alpha:scripts/run.sh')
  assert.equal(g.support.length, 1)
  // issue #34: replaced file tool (dsh-ops style banner + line numbers, unknown arg key) proves a full read
  const opsText = 'print("hello")\n'
  const opsPath = 'D:/home/skills/alpha/scripts/x.py'
  const ops = makeRecorder({ readSupport: (id, rel) => id === 'alpha' && rel === 'scripts/x.py' ? { hash: sha256Hex(opsText), text: opsText } : null })
  ops.recorder.handleEvent(SESSION, callEvent('ops1', 'ops_inspect_local_file', { file: 'ignored-relative' }))
  ops.recorder.handleEvent(SESSION, resultEvent('ops1', `File: ${opsPath}\n1: print("hello")\n`))
  assert.equal(ops.evidence.length, 1)
  assert.equal(ops.evidence[0]!.resource, 'support:alpha:scripts/x.py')
  assert.equal(ops.support.length, 1)
  // same view with only partial/truncated lines must not record
  ops.recorder.handleEvent(SESSION, callEvent('ops2', 'ops_inspect_local_file', {}))
  ops.recorder.handleEvent(SESSION, resultEvent('ops2', `File: ${opsPath}\n1: print("hello")\n(Output capped. Showing lines 1-1.)`))
  assert.equal(ops.evidence.length, 1)
  // PTC settled signal also carries the complete content into the same observer
  ops.recorder.handleEvent(SESSION, ptcStartEvent('ops3', 'ops_inspect_local_file', {}))
  ops.recorder.handleEvent(SESSION, ptcSettleEvent('ops3', 'ops_inspect_local_file', {}, `File: ${opsPath}\n1: print("hello")\n`))
  assert.equal(ops.evidence.length, 2)
  // truncated read (continuation footer) → not recorded
  const truncated = readResult(['line one'], { path, totalLines: 2, footer: '(Showing lines 1-1 of 2. Use offset=2 to continue.)' })
  native(f.recorder, 'c2', 'read', { file_path: path }, resultEvent('c2', truncated.text, { meta: truncated.meta }))
  assert.equal(f.evidence.length, 1)
  // output-capped read → not recorded
  const capped = readResult(['line one'], { path, totalLines: 1, footer: '(Output capped. Showing lines 1-1. Use offset=2 to continue.)' })
  native(f.recorder, 'c3', 'read', { file_path: path }, resultEvent('c3', capped.text, { meta: capped.meta }))
  assert.equal(f.evidence.length, 1)
  // failed read → not recorded
  native(f.recorder, 'c4', 'read', { file_path: path }, resultEvent('c4', good.text, { isError: true }))
  assert.equal(f.evidence.length, 1)
  // binary read (image block only) → not recorded
  native(f.recorder, 'c5', 'read', { file_path: 'D:/home/skills/alpha/assets/logo.png' }, resultEvent('c5', null))
  assert.equal(f.evidence.length, 1)
  // hash mismatch (DB content differs from the read window) → not recorded
  const changed = readResult(['line one', 'CHANGED'], { path })
  native(f.recorder, 'c6', 'read', { file_path: path }, resultEvent('c6', changed.text, { meta: changed.meta }))
  assert.equal(f.evidence.length, 1)
  // path traversal / outside root / SKILL.md → not recorded
  for (const [callId, toolName, badPath] of [
    ['c7', 'read', 'D:/home/skills/alpha/references/../evil.md'],
    ['c8', 'read', 'D:/tmp/other.md'],
    ['c9', 'read', 'D:/home/skills/alpha/SKILL.md'],
  ] as const) {
    const env = readResult(['line one', 'line two'], { path: badPath })
    native(f.recorder, callId, toolName, { file_path: badPath }, resultEvent(callId, env.text, { meta: env.meta }))
  }
  assert.equal(f.evidence.length, 1)
  // a snippet from a non-read tool (not the complete current text) → not recorded
  native(f.recorder, 'c10', 'grep', { file_path: path }, resultEvent('c10', 'line one'))
  assert.equal(f.evidence.length, 1)
  // CRLF DB content: the CRLF candidate hash-matches and records
  const crlf = 'a\r\nb\r\n'
  const cf = makeRecorder({ readSupport: () => ({ hash: sha256Hex(crlf), text: crlf }) })
  const crlfRead = readResult(['a', 'b'], { path })
  native(cf.recorder, 'c1', 'read', { file_path: path }, resultEvent('c1', crlfRead.text, { meta: crlfRead.meta }))
  assert.equal(cf.evidence.length, 1)
  assert.equal(cf.evidence[0]!.hash, sha256Hex(crlf))
})

test('failure isolation: read/usage failures never throw into the host and leave diagnostics', async () => {
  const f = makeRecorder({
    readSkill: () => { throw new Error('db down') },
    usage: {
      bumpView: () => { throw new Error('state busy') },
      bumpSupportRead: () => Promise.reject(new Error('state busy')),
    },
  })
  native(f.recorder, 'c1', 'skill', { name: 'alpha' }, resultEvent('c1', envelope('alpha', BODY)))
  assert.equal(f.evidence.length, 0)
  assert.ok(f.diagnostics.some((d) => d.code === 'tool-events.read-failed'))
  // evidence failure is contained too
  const ef = makeRecorder({ recordEvidence: () => { throw new Error('ledger down') } })
  native(ef.recorder, 'c2', 'skill', { name: 'alpha' }, resultEvent('c2', envelope('alpha', BODY)))
  assert.ok(ef.diagnostics.some((d) => d.code === 'tool-events.evidence-failed'))
  // usage failure after a successful evidence match: evidence recorded, diagnostic emitted, no throw
  const uf = makeRecorder({ usage: { bumpView: () => { throw new Error('state busy') }, bumpSupportRead: () => Promise.reject(new Error('state busy')) } })
  assert.doesNotThrow(() => native(uf.recorder, 'c3', 'skill', { name: 'alpha' }, resultEvent('c3', envelope('alpha', BODY))))
  assert.equal(uf.evidence.length, 1)
  assert.ok(uf.diagnostics.some((d) => d.code === 'tool-events.usage-failed'))
  // malformed/unknown events are ignored without throwing
  for (const event of [null, [], 'x', { type: 42 }, { type: 'tool/result', data: null }] as unknown[]) {
    assert.doesNotThrow(() => uf.recorder.handleEvent(SESSION, event as ToolEventLike))
  }
  assert.doesNotThrow(() => uf.recorder.handleEvent(undefined, { type: 'tool/call', data: {} }))
})

test('narrow APIs: recordSkillRead / recordSupportRead / recordView; review and missing session skip usage', () => {
  const f = makeRecorder()
  assert.equal(f.recorder.recordSkillRead({ actor: ACTOR, sessionId: 's1', name: 'alpha', resultText: envelope('alpha', BODY) }), true)
  assert.equal(f.evidence.length, 1)
  assert.equal(f.view.length, 1)
  assert.equal(f.recorder.recordSkillRead({ actor: ACTOR, sessionId: 's1', name: 'alpha', resultText: envelope('alpha', NEW_BODY) }), false)
  const path = 'D:/home/skills/alpha/references/guide.md'
  const good = readResult(['line one', 'line two'], { path })
  assert.equal(f.recorder.recordSupportRead({ actor: ACTOR, sessionId: 's1', toolName: 'read', args: { file_path: path }, resultText: good.text, meta: good.meta }), true)
  assert.equal(f.support.length, 1)
  // review channel: recordSupportRead still records evidence but no usage
  f.recorder.recordSupportView('alpha', 'references/guide.md', 'review-session')
  const rf = makeRecorder({ isReviewSession: (id) => id === 'review-session' })
  assert.equal(rf.recorder.recordSkillRead({ actor: { type: 'session', id: 'review-session' }, sessionId: 'review-session', name: 'alpha', resultText: envelope('alpha', BODY) }), true)
  assert.equal(rf.evidence.length, 1)
  assert.equal(rf.view.length, 0)
  rf.recorder.recordView('alpha', 'review-session')
  assert.equal(rf.view.length, 0)
  // recordView with a normal session bumps view only; undefined session is skipped
  rf.recorder.recordView('alpha', 's1')
  assert.equal(rf.view.length, 1)
  assert.equal(rf.view[0]!.create, false)
  rf.recorder.recordSupportView('alpha', 'references/guide.md', 's1')
  assert.equal(rf.support.length, 1)
  rf.recorder.recordView('alpha', undefined)
  assert.equal(rf.view.length, 1)
})

test('session audit probe: scoped false → always true; scoped true uses the public tools.get view only', () => {
  const off = createSessionAuditedProbe(() => undefined, { sessionScoped: false })
  assert.equal(off('any-session'), true)
  let misses = 0
  const agent = { id: 's1', session: { id: 's1' } }
  const bareAgent = { id: 's2', session: { id: 's2' } }
  const services: Record<string, unknown> = {
    agents: { get: (id: string) => id === 's1' ? agent : id === 's2' ? bareAgent : undefined },
    tools: {
      get: (name: string, scope?: unknown) => name === 'skill_manage' && scope === agent ? { name } : undefined,
      // a private field must not be needed; the probe reads only the public get()
      registrations: new Proxy({}, { get: () => { throw new Error('private field read') } }),
    },
  }
  const probe = createSessionAuditedProbe((name) => services[name], { sessionScoped: true, onScopedMiss: () => { misses += 1 } })
  assert.equal(probe('s1'), true)
  assert.equal(probe('other'), false)
  assert.equal(probe('s2'), false)
  assert.equal(probe('s2'), false)
  assert.equal(misses, 1, 'scoped miss is reported once')
  // missing/absent services → false, and a throwing accessor never escapes
  assert.equal(createSessionAuditedProbe(() => undefined, { sessionScoped: true })('s1'), false)
  assert.equal(createSessionAuditedProbe(() => { throw new Error('x') }, { sessionScoped: true })('s1'), false)
  assert.equal(createSessionAuditedProbe(() => ({ agents: { get: () => ({}) }, tools: { get: () => { throw new Error('y') } } }), { sessionScoped: true })('s1'), false)
})

test('session audit probe: the native chat allow-list hides family tools without any plugin preset table', () => {
  const agent = { id: 'chat-session', session: { id: 'chat-session' } }
  const makeProbe = (allow: readonly string[]) => createSessionAuditedProbe((name) => {
    if (name === 'agents') return { get: (id: string) => id === agent.id ? agent : undefined }
    if (name === 'tools') return { get: (tool: string, scope?: unknown) => scope === agent && allow.includes(tool) ? { name: tool } : undefined }
    return undefined
  }, { sessionScoped: true })
  // rc.4 chat preset: tool-registry-native allow [web_search, web_fetch].
  const chat = makeProbe(['web_search', 'web_fetch'])
  assert.equal(chat(agent.id), false)
  // standard/PTC/cordis: the same profile-root registrations resolve through the nearest root.
  for (const name of ['memory', 'skill_manage', 'skill_search', 'skill']) assert.equal(makeProbe([name])(agent.id), true, name)
})

test('attachToolEvents: subscribes session/event via the row effect, contains listener failures, disposes cleanly', () => {
  const events: Array<{ session: unknown; event: unknown }> = []
  let disposeCount = 0
  let cleaned = 0
  const listeners: Array<(session: unknown, event: unknown) => void> = []
  const ctx = {
    on: (name: string, listener: (session: unknown, event: unknown) => void) => {
      assert.equal(name, 'session/event')
      listeners.push(listener)
      return () => { disposeCount += 1 }
    },
    effect: (execute: () => (() => void) | void) => { const cleanup = execute(); if (typeof cleanup === 'function') cleaned += 1; return cleanup },
  }
  const dispose = attachToolEvents(ctx, { handleEvent: (session, event) => { events.push({ session, event }); throw new Error('recorder exploded') } })
  assert.equal(listeners.length, 1)
  assert.equal(cleaned, 1)
  assert.doesNotThrow(() => listeners[0]!(SESSION, { type: 'x' }))
  assert.equal(events.length, 1)
  dispose()
  assert.equal(disposeCount, 1)
  listeners[0]!(SESSION, { type: 'y' })
  assert.equal(events.length, 1, 'disposed listener ignores events')
  // no on(): no-op disposer
  const noop = attachToolEvents({}, { handleEvent: () => {} })
  assert.doesNotThrow(() => noop())
})

test('issue #34 real dsh-ops views: reversible escapes, compact multi-file [Base], same-content ambiguity and empty file', () => {
  const encode = (value: string): string => value.replace(/[\\\r\n\t\x00-\x1f\x7f]/g, (ch) => ch === '\\' ? '\\\\' : JSON.stringify(ch).slice(1, -1))
  const inspectView = (path: string, lines: string[]): string => {
    const escaped = lines.filter((line) => encode(line) !== line).length
    return [
      `=== FILE: ${path} (Lines ${lines.length === 0 ? 'none' : `1-${lines.length}`} of ${lines.length}) ===`,
      `[Notice: revision=${'a'.repeat(64)}; bytes=64; complete=true; TruncatedBy: none.]`,
      ...(lines.length === 0 ? ['(empty file)'] : lines.map((line, index) => `${index + 1} | ${encode(line)}`)),
      ...(escaped > 0 ? [`[Notice: ${escaped} rendered line(s) use reversible escapes; ops_edit_file matches oldText as raw bytes first, then as this displayed form decoded.]`] : []),
      `[Notice: ${lines.length} items displayed; complete=true; TruncatedBy: none.]`,
    ].join('\n')
  }
  const base = 'D:\\home\\skills\\alpha\\scripts'
  const rawEsc = 'print("a\\nb")\tvalue\n'
  const a = 'def f():\n    return 1\n'
  const b = '    if ok:\n        pass\n'
  const files = new Map<string, string>([
    ['scripts/esc.py', rawEsc],
    ['scripts/a.py', a],
    ['scripts/b.py', b],
    ['scripts/empty.py', ''],
  ])
  const readSupport = (skillId: string, rel: string): { hash: string; text: string } | null => {
    if (skillId !== 'alpha') return null
    const text = files.get(rel)
    return text === undefined ? null : { hash: sha256Hex(text), text }
  }
  const esc = observeSupportRead({ arguments: { path: `${base}\\esc.py`, view: 'text' }, meta: undefined, resultText: inspectView(`${base}\\esc.py`, [rawEsc.slice(0, -1)]), skillsRoot: 'D:/home/skills', readSupport })
  assert.deepEqual(esc.matches.map((entry) => `${entry.target.skillId}:${entry.target.rel}`), ['alpha:scripts/esc.py'])
  assert.deepEqual(esc.ambiguous, [])
  const empty = observeSupportRead({ arguments: { path: 'D:/home/skills/alpha/scripts/empty.py' }, meta: undefined, resultText: inspectView('D:/home/skills/alpha/scripts/empty.py', []), skillsRoot: 'D:/home/skills', readSupport })
  assert.deepEqual(empty.matches.map((entry) => `${entry.target.skillId}:${entry.target.rel}`), ['alpha:scripts/empty.py'])
  const compact = [
    `[Base: ${JSON.stringify(base)}]`,
    `=== FILE: ${JSON.stringify('a.py')} (Lines 1-2 of 2) ===`,
    '1|def f():',
    '2|    return 1',
    `[revision=${'b'.repeat(64)}; end of file; complete=true]`,
    `=== FILE: ${JSON.stringify('b.py')} (Lines 1-2 of 2) ===`,
    '1|    if ok:',
    '2|        pass',
    `[revision=${'c'.repeat(64)}; end of file; complete=true]`,
    '[Notice: 2/2 requested ranges returned.]',
  ].join('\n')
  const multi = observeSupportRead({ arguments: { files: [{ path: 'scripts/a.py' }, { path: 'scripts/b.py' }] }, meta: undefined, resultText: compact, skillsRoot: 'D:/home/skills', readSupport })
  assert.deepEqual(multi.matches.map((entry) => `${entry.target.skillId}:${entry.target.rel}`), ['alpha:scripts/a.py', 'alpha:scripts/b.py'])
  assert.deepEqual(multi.ambiguous, [])
  // event-level: one multi-file result records evidence + usage for every complete file
  const multiRecorder = makeRecorder({ readSupport })
  native(multiRecorder.recorder, 'opsm', 'ops_read_files', { files: [{ path: 'scripts/a.py' }, { path: 'scripts/b.py' }] }, resultEvent('opsm', compact))
  assert.deepEqual(multiRecorder.evidence.map((entry) => entry.resource), ['support:alpha:scripts/a.py', 'support:alpha:scripts/b.py'])
  assert.deepEqual(multiRecorder.support.map((entry) => entry.rel), ['scripts/a.py', 'scripts/b.py'])
  // same-content ambiguity: identical content under two candidate paths cannot be attributed → neither is recorded
  const twin = 'same body\n'
  const twinRead = (skillId: string, rel: string): { hash: string; text: string } | null => skillId === 'alpha' && (rel === 'scripts/a.py' || rel === 'scripts/b.py') ? { hash: sha256Hex(twin), text: twin } : null
  const twinView = [
    `[Base: ${JSON.stringify(base)}]`,
    `=== FILE: ${JSON.stringify('a.py')} (Lines 1-1 of 1) ===`, '1|same body', `[revision=${'d'.repeat(64)}; end of file; complete=true]`,
    `=== FILE: ${JSON.stringify('b.py')} (Lines 1-1 of 1) ===`, '1|same body', `[revision=${'e'.repeat(64)}; end of file; complete=true]`,
  ].join('\n')
  const ambiguous = observeSupportRead({ arguments: { files: [{ path: 'scripts/a.py' }, { path: 'scripts/b.py' }] }, meta: undefined, resultText: twinView, skillsRoot: 'D:/home/skills', readSupport: twinRead })
  assert.deepEqual(ambiguous.matches, [])
  assert.deepEqual([...ambiguous.ambiguous].sort(), ['alpha:scripts/a.py', 'alpha:scripts/b.py'])
  const twinRecorder = makeRecorder({ readSupport: twinRead })
  native(twinRecorder.recorder, 'opst', 'ops_read_files', { files: [{ path: 'scripts/a.py' }, { path: 'scripts/b.py' }] }, resultEvent('opst', twinView))
  assert.equal(twinRecorder.evidence.length, 0)
  assert.equal(twinRecorder.diagnostics.some((entry) => entry.code === 'tool-events.support-read-ambiguous'), true)
  // compact continuation / incomplete notice rejects even if some numbered lines happen to match
  const incomplete = compact.replace('[revision=' + 'b'.repeat(64) + '; end of file; complete=true]', '[revision=' + 'b'.repeat(64) + '; more lines; nextOffset=3]')
  const partial = observeSupportRead({ arguments: { path: `${base}\\a.py` }, meta: undefined, resultText: incomplete, skillsRoot: 'D:/home/skills', readSupport })
  assert.deepEqual(partial.matches, [])
  assert.equal(partial.ambiguous.length, 0)
})
