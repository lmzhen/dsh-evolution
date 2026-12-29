// Drive two marked turns on the lab probe host: turn 1 = old aux shape (control), turn 2 = candidate prefix-invariant aux.
import fs from 'node:fs'
const ROOT = 'D:\\dsh\\_lab\\rootcause-probe'
const tag = process.argv[2] ?? 'v4pro'
const port = 3091
const logText = fs.readFileSync(ROOT + '\\host.out.log', 'utf8')
const m = /http:\/\/127\.0\.0\.1:3091\/\?token=([A-Za-z0-9_-]+)/.exec(logText)
if (!m) throw new Error('no token url in lab host log')
const base = `http://127.0.0.1:${port}`
const login = await fetch(base + '/?token=' + encodeURIComponent(m[1]), { redirect: 'manual' })
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]).join('; ')
console.log('login', login.status)
let rpcSeq = 0
async function post(method, args, ms = 30000) {
  const rpcId = 'rootcause-' + (++rpcSeq)
  const r = await fetch(base + '/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }), signal: AbortSignal.timeout(ms) })
  return { status: r.status, txt: await r.text() }
}
function readResults() {
  if (!fs.existsSync(ROOT + '\\results.jsonl')) return []
  return fs.readFileSync(ROOT + '\\results.jsonl', 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}
const filler = (seed, n = 600) => Array.from({ length: n }, (_, i) => `${seed} document line ${String(i + 1).padStart(4, '0')}: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.`).join('\n')
const promptFor = (variant, seed) => `${filler(seed)}\n\nROOTCAUSE-CACHE-PROBE VARIANT=${variant}. 请调用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。`
const create = await post('session/create', { request: { requestId: `rootcause-create-${tag}-${Date.now()}`, cwd: ROOT + '\\work', agentPreset: 'standard' } })
console.log('CREATE', create.status, create.txt.slice(0, 300))
const sid = JSON.parse(create.txt).result?.value?.sessionId
if (!sid) process.exit(1)
const before = readResults().length
async function turnAndWait(variant, seed, label) {
  const p = await post('session/prompt', { request: { requestId: `rootcause-${tag}-${label}-${Date.now()}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: promptFor(variant, seed) }] } })
  console.log('PROMPT', label, p.status, p.txt.slice(0, 200))
  const t0 = Date.now()
  while (Date.now() - t0 < 300000) {
    const rs = readResults().slice(before)
    const hit = rs.find(r => r.variant === (variant === 'OLD' ? 'old_tools_appended' : 'candidate_prefix_invariant') && r.parentTurnReason)
    if (hit) return hit
    await new Promise(r => setTimeout(r, 1500))
  }
  throw new Error('timeout waiting probe result for ' + variant)
}
const oldRec = await turnAndWait('OLD', 'OLD-SEED', 'OLD')
const newRec = await turnAndWait('NEW', 'NEW-SEED', 'NEW')
const summary = {
  tag, sid,
  old: { variant: oldRec.variant, ok: oldRec.ok, finish: oldRec.finishKind, parentUsage: oldRec.parentUsage, usage: oldRec.usage, parentTools: oldRec.parentToolsCount, auxTools: oldRec.auxToolsCount, messageCount: oldRec.messageCount, ms: oldRec.ms, error: oldRec.thrown?.message ?? null },
  candidate: { variant: newRec.variant, ok: newRec.ok, finish: newRec.finishKind, parentUsage: newRec.parentUsage, usage: newRec.usage, parentTools: newRec.parentToolsCount, auxTools: newRec.auxToolsCount, messageCount: newRec.messageCount, ms: newRec.ms, error: newRec.thrown?.message ?? null },
}
console.log('SUMMARY', JSON.stringify(summary, null, 2))
fs.writeFileSync(`${ROOT}\\${tag}-summary.json`, JSON.stringify({ summary, oldRec, newRec }, null, 2))
console.log('SESSION_ID_FOR_CLEANUP', sid)
