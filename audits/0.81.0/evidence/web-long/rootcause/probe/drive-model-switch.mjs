// Lab probe: model switches in the main session + historical compaction + image, then candidate aux prefix test.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
const ROOT = 'D:\\dsh\\_lab\\rootcause-probe'
const HOME = 'D:\\dsh\\_lab\\aux-probe\\home'
const port = 3091
const logText = fs.readFileSync(ROOT + '\\host.out.log', 'utf8')
const m = /http:\/\/127\.0\.0\.1:3091\/\?token=([A-Za-z0-9_-]+)/.exec(logText)
if (!m) throw new Error('no token url in lab host log')
const base = `http://127.0.0.1:${port}`
const login = await fetch(base + '/?token=' + encodeURIComponent(m[1]), { redirect: 'manual' })
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]).join('; ')
let rpcSeq = 0
async function post(method, args, ms = 30000) {
  const rpcId = 'switch-probe-' + (++rpcSeq)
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
  return sessionFiles(path.join(HOME, 'sessions')).find(f => path.basename(path.dirname(f)) === sid)
}
function readEvents(sid) {
  const f = findSessionFile(sid)
  if (!f) return []
  try { return zlib.zstdDecompressSync(fs.readFileSync(f)).toString('utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) } catch { return [] }
}
function readResults() {
  if (!fs.existsSync(ROOT + '\\results.jsonl')) return []
  return fs.readFileSync(ROOT + '\\results.jsonl', 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const filler = (seed, n = 500) => Array.from({ length: n }, (_, i) => `${seed} document line ${String(i + 1).padStart(4, '0')}: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.`).join('\n')
const create = await post('session/create', { request: { requestId: `switch-create-${Date.now()}`, cwd: ROOT + '\\work', agentPreset: 'standard' } })
console.log('CREATE', create.status, create.txt.slice(0, 300))
const sid = JSON.parse(create.txt).result?.value?.sessionId
if (!sid) process.exit(1)
console.log('SESSION', sid)
// Turn 1 on default flash, long history, no marker.
const t1 = await post('session/prompt', { request: { requestId: `switch-t1-${Date.now()}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: `${filler('SWITCH-HISTORY-SEED', 900)}\n\n请用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。` }] } })
console.log('PROMPT1', t1.status, t1.txt.slice(0, 200))
let turn1Done = false
for (let i = 0; i < 120; i++) { await sleep(1000); if (readEvents(sid).some(e => e.type === 'turn/end' && e.data?.reason?.kind === 'completed')) { turn1Done = true; break } }
console.log('turn1Done', turn1Done)
if (!turn1Done) process.exit(1)
const compact = await post('commands/execute', { agentId: sid, line: '/compact', submittedAttachments: [] }, 240000)
console.log('COMPACT', compact.status, compact.txt.slice(0, 400))
let compactDone = false
for (let i = 0; i < 120; i++) { await sleep(1000); if (readEvents(sid).some(e => e.type === 'compaction/end')) { compactDone = true; break } }
console.log('compactDone', compactDone)
if (!compactDone) process.exit(1)
async function selectModel(model, reasoningEffort = 'high') {
  const request = { sessionId: sid, provider: 'deepseek-official', model, reasoningEffort }
  let r = await post('session/selectModel', { request })
  if (r.status !== 200 || /"ok":false/.test(r.txt)) r = await post('session/selectModel', request)
  console.log('SELECT', model, r.status, r.txt.slice(0, 300))
  if (r.status !== 200 || /"ok":false/.test(r.txt)) throw new Error('selectModel failed for ' + model)
}
async function markedTurn(label, seed, withImage) {
  const b64 = fs.readFileSync(ROOT + '\\work\\probe-image.b64', 'utf8').trim()
  const text = `${filler(seed, 500)}\n\nROOTCAUSE-CACHE-PROBE VARIANT=NEW. 下面如果有图片只是测试附件。请用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。`
  const content = withImage ? [{ type: 'image', mediaType: 'image/png', data: b64, name: 'probe-image.png' }, { type: 'text', text }] : [{ type: 'text', text }]
  const before = readResults().length
  const p = await post('session/prompt', { request: { requestId: `switch-${label}-${Date.now()}`, sessionId: sid, mode: 'queue', content } })
  console.log('PROMPT', label, p.status, p.txt.slice(0, 200))
  const t0 = Date.now()
  while (Date.now() - t0 < 300000) {
    await sleep(1500)
    const rs = readResults().slice(before)
    const hit = rs.find(r => r.sessionId === sid && r.variant === 'candidate_prefix_invariant' && r.headerConfig?.model === label.model)
    if (hit) return hit
  }
  throw new Error('timeout waiting probe result for ' + label.model)
}
await selectModel('deepseek-v4-pro')
const recV4 = await markedTurn({ model: 'deepseek-v4-pro' }, 'SWITCH-TURN2-V4PRO', false)
await selectModel('deepseek-flash')
const recFlash = await markedTurn({ model: 'deepseek-flash' }, 'SWITCH-TURN3-FLASH', true)
const evs = readEvents(sid)
const slim = (r) => r ? ({ runIndex: r.runIndex, open: r.ok, finishKind: r.finishKind, parentUsage: r.parentUsage, usage: r.usage, headerConfig: r.headerConfig, parentTools: r.parentToolsCount, auxTools: r.auxToolsCount, messageCount: r.messageCount, ms: r.ms, error: r.thrown?.message ?? r.error ?? null }) : null
const summary = {
  sid,
  compactResponse: compact.txt.slice(0, 400),
  modelSelections: evs.filter(e => e.type === 'model/selection' || (e.type === 'session/event' && false)).map(e => e.data),
  requestHeaders: evs.filter(e => e.type === 'request/header').map(e => ({ seq: e.seq, reason: e.data?.reason, provider: e.data?.header?.config?.provider, model: e.data?.header?.config?.model, tools: e.data?.header?.tools?.length })),
  compactionEvents: evs.filter(e => e.type.startsWith('compaction/')).map(e => ({ seq: e.seq, type: e.type, shadowedRange: e.data?.shadowedRange, shadowedSeqs: e.data?.shadowedSeqs?.length })),
  surfaceReplaces: evs.filter(e => e.type === 'user/message' && e.surfaceOp && typeof e.surfaceOp === 'object' && e.surfaceOp.op === 'replace').map(e => ({ seq: e.seq, op: e.surfaceOp })),
  imageMessages: evs.filter(e => e.type === 'user/message' && e.data?.content?.some(x => x.type === 'image')).map(e => ({ seq: e.seq, images: e.data.content.filter(x => x.type === 'image').length })),
  v4proAfterSwitch: slim(recV4),
  flashAfterSwitchBack: slim(recFlash),
}
console.log('SUMMARY', JSON.stringify(summary, null, 2))
fs.writeFileSync(`${ROOT}\\model-switch-summary.json`, JSON.stringify({ summary, recV4, recFlash }, null, 2))
