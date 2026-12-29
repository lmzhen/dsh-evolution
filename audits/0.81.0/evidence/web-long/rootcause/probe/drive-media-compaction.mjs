// Lab probe: historical compaction + image prompt, then candidate prefix-invariant aux request.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
const ROOT = 'D:\\dsh\\_lab\\rootcause-probe'
const HOME = 'D:\\dsh\\_lab\\aux-probe\\home'
const mode = process.argv[2] ?? 'flash-image'
const port = 3091
const logText = fs.readFileSync(ROOT + '\\host.out.log', 'utf8')
const m = /http:\/\/127\.0\.0\.1:3091\/\?token=([A-Za-z0-9_-]+)/.exec(logText)
if (!m) throw new Error('no token url in lab host log')
const base = `http://127.0.0.1:${port}`
const login = await fetch(base + '/?token=' + encodeURIComponent(m[1]), { redirect: 'manual' })
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]).join('; ')
let rpcSeq = 0
async function post(method, args, ms = 30000) {
  const rpcId = 'media-probe-' + (++rpcSeq)
  const r = await fetch(base + '/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }), signal: AbortSignal.timeout(ms) })
  return { status: r.status, txt: await r.text() }
}
function sessionFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) sessionFiles(p, out)
    else if (e.name === 'session.v4.jsonl.zstd') out.push(p)
  }
  return out
}
function findSessionFile(sid) {
  const files = sessionFiles(path.join(HOME, 'sessions'))
  return files.find(f => path.basename(path.dirname(f)) === sid)
}
function readEvents(sid) {
  const f = findSessionFile(sid)
  if (!f) return []
  try { return zlib.zstdDecompressSync(fs.readFileSync(f)).toString('utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] }
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const filler = (seed, n = 900) => Array.from({ length: n }, (_, i) => `${seed} document line ${String(i + 1).padStart(4, '0')}: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.`).join('\n')
const create = await post('session/create', { request: { requestId: `media-create-${Date.now()}`, cwd: ROOT + '\\work', agentPreset: 'standard' } })
console.log('CREATE', create.status, create.txt.slice(0, 300))
const sid = JSON.parse(create.txt).result?.value?.sessionId
if (!sid) process.exit(1)
console.log('SESSION', sid)
// Turn 1: long text to create compactable history (no probe marker so probe does not run).
const t1 = await post('session/prompt', { request: { requestId: `media-t1-${Date.now()}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: `${filler('MEDIA-HISTORY-SEED', 900)}\n\n请用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。` }] } })
console.log('PROMPT1', t1.status, t1.txt.slice(0, 200))
let turn1Done = false
for (let i = 0; i < 120; i++) {
  await sleep(1000)
  const evs = readEvents(sid)
  if (evs.some(e => e.type === 'turn/end' && e.data?.reason?.kind === 'completed')) { turn1Done = true; break }
  if (evs.some(e => e.type === 'turn/end' && e.data?.reason?.kind === 'error')) { console.log('TURN1_ERROR', JSON.stringify(evs.at(-1))); break }
}
console.log('turn1Done', turn1Done, 'events', readEvents(sid).length)
if (!turn1Done) process.exit(1)
// Manual /compact while idle.
const compact = await post('commands/execute', { agentId: sid, line: '/compact', submittedAttachments: [] }, 240000)
console.log('COMPACT', compact.status, compact.txt.slice(0, 600))
let compactDone = false
for (let i = 0; i < 120; i++) {
  await sleep(1000)
  const evs = readEvents(sid)
  if (evs.some(e => e.type === 'compaction/end')) { compactDone = true; break }
}
console.log('compactDone', compactDone)
if (!compactDone) process.exit(1)
// Turn 2: image + marker, after historical compaction. Probe runs candidate shape at turn/end.
const imageB64 = fs.readFileSync(ROOT + '\\work\\probe-image.b64', 'utf8').trim()
const prompt2 = `${filler('MEDIA-AFTER-COMPACT', 500)}\n\nROOTCAUSE-CACHE-PROBE VARIANT=NEW. 这张图只是测试附件。请用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。`
const before = fs.existsSync(ROOT + '\\results.jsonl') ? fs.readFileSync(ROOT + '\\results.jsonl', 'utf8').split('\n').filter(Boolean).length : 0
const prompt2Content = mode === 'flash-image'
  ? [{ type: 'image', mediaType: 'image/png', data: imageB64, name: 'probe-image.png' }, { type: 'text', text: prompt2 }]
  : [{ type: 'text', text: prompt2 }]
const t2 = await post('session/prompt', { request: { requestId: `media-t2-${Date.now()}`, sessionId: sid, mode: 'queue', content: prompt2Content } })
console.log('PROMPT2', t2.status, t2.txt.slice(0, 300))
let rec = null
for (let i = 0; i < 240; i++) {
  await sleep(1500)
  if (!fs.existsSync(ROOT + '\\results.jsonl')) continue
  const lines = fs.readFileSync(ROOT + '\\results.jsonl', 'utf8').split('\n').filter(Boolean)
  const rs = lines.slice(before).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  rec = rs.find(r => r.variant === 'candidate_prefix_invariant' && r.sessionId === sid)
  if (rec) break
}
const evs = readEvents(sid)
const summary = {
  mode,
  sid,
  turn1Done,
  compactStatus: compact.status,
  compactResponse: compact.txt.slice(0, 500),
  compactDone,
  compactionEvents: evs.filter(e => e.type.startsWith('compaction/')).map(e => ({ seq: e.seq, type: e.type, shadowedRange: e.data?.shadowedRange, shadowedSeqs: e.data?.shadowedSeqs?.length })),
  // surface event with replace is the checkpoint; count and last one
  surfaceReplaces: evs.filter(e => e.type === 'user/message' && e.surfaceOp && typeof e.surfaceOp === 'object' && e.surfaceOp.op === 'replace').map(e => ({ seq: e.seq, op: e.surfaceOp, source: e.data?.source?.kind, blocks: e.data?.content?.map(b => b.type) })),
  imageMessageEvents: evs.filter(e => e.type === 'user/message' && e.data?.content?.some(b => b.type === 'image')).map(e => ({ seq: e.seq, surfaceOp: e.surfaceOp, imageBlocks: e.data.content.filter(b => b.type === 'image').length, hasMarker: e.data.content.some(b => b.type === 'text' && String(b.text).includes('ROOTCAUSE-CACHE-PROBE')) })),
  lastHeader: (() => { const h = evs.filter(e => e.type === 'request/header').at(-1); return h ? { seq: h.seq, reason: h.data?.reason, model: h.data?.header?.config?.model, tools: h.data?.header?.tools?.length } : null })(),
  probe: rec ? { ok: rec.ok, finishKind: rec.finishKind, parentUsage: rec.parentUsage, usage: rec.usage, parentTools: rec.parentToolsCount, auxTools: rec.auxToolsCount, messageCount: rec.messageCount, ms: rec.ms, text: rec.text, error: rec.thrown?.message ?? rec.error ?? null } : null,
}
console.log('SUMMARY', JSON.stringify(summary, null, 2))
fs.writeFileSync(`${ROOT}\\${mode}-summary.json`, JSON.stringify({ summary, record: rec }, null, 2))
