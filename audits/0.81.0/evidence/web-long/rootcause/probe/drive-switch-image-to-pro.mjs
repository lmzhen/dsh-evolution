// Continue the model-switch lab session: switch back to v4-pro after the image turn and verify candidate aux cache.
import fs from 'node:fs'
const ROOT = 'D:\\dsh\\_lab\\rootcause-probe'
const prev = JSON.parse(fs.readFileSync(ROOT + '\\model-switch-summary.json', 'utf8'))
const sid = prev.summary.sid
const logText = fs.readFileSync(ROOT + '\\host.out.log', 'utf8')
const m = /http:\/\/127\.0\.0\.1:3091\/\?token=([A-Za-z0-9_-]+)/.exec(logText)
if (!m) throw new Error('no token url')
const base = 'http://127.0.0.1:3091'
const login = await fetch(base + '/?token=' + encodeURIComponent(m[1]), { redirect: 'manual' })
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')]).filter(Boolean).map(c => c.split(';')[0]).join('; ')
let n = 0
async function post(method, args, ms = 30000) {
  const rpcId = 'switch2pro-' + (++n)
  const r = await fetch(base + '/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }), signal: AbortSignal.timeout(ms) })
  return { status: r.status, txt: await r.text() }
}
const resultsFile = ROOT + '\\results.jsonl'
const readResults = () => fs.existsSync(resultsFile) ? fs.readFileSync(resultsFile, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean) : []
const req = { sessionId: sid, provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'high' }
let sel = await post('session/selectModel', { request: req })
if (sel.status !== 200 || /"ok":false/.test(sel.txt)) sel = await post('session/selectModel', req)
console.log('SELECT', sel.status, sel.txt.slice(0, 300))
const filler = Array.from({ length: 300 }, (_, i) => `SWITCH-IMAGE-HISTORY-TO-PRO line ${String(i + 1).padStart(4, '0')}: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.`).join('\n')
const text = `${filler}\n\nROOTCAUSE-CACHE-PROBE VARIANT=NEW. 请用 read 工具读取 D:\\dsh\\_lab\\rootcause-probe\\work\\hello.txt，然后只回复文件内容。不要调用其他工具。`
const before = readResults().length
const p = await post('session/prompt', { request: { requestId: `switch2pro-${Date.now()}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text }] } })
console.log('PROMPT', p.status, p.txt.slice(0, 200))
let rec = null
const t0 = Date.now()
while (Date.now() - t0 < 300000) {
  await new Promise(r => setTimeout(r, 1500))
  const rs = readResults().slice(before)
  rec = rs.find(r => r.sessionId === sid && r.variant === 'candidate_prefix_invariant' && r.headerConfig?.model === 'deepseek-v4-pro')
  if (rec) break
}
if (!rec) { console.log('TIMEOUT'); process.exit(1) }
const summary = { sid, select: sel.txt.slice(0, 250), runIndex: rec.runIndex, ok: rec.ok, finishKind: rec.finishKind, headerConfig: rec.headerConfig, parentUsage: rec.parentUsage, usage: rec.usage, parentTools: rec.parentToolsCount, auxTools: rec.auxToolsCount, messageCount: rec.messageCount, ms: rec.ms, error: rec.thrown?.message ?? rec.error ?? null }
console.log('SUMMARY', JSON.stringify(summary, null, 2))
fs.writeFileSync(`${ROOT}\\model-switch-image-to-pro-summary.json`, JSON.stringify({ summary, record: rec }, null, 2))
