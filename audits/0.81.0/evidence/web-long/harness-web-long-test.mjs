// Resume a copied long desktop session on the web host, send one real-model prompt, and capture the aux review result/prefix cache metrics.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
const sid = process.argv[2]
const workspaceDir = process.argv[3]
const dbPath = 'D:\\dsh-homes\\web\\evolution\\state.db'
const sessionFile = `D:\\dsh-homes\\web\\sessions\\${workspaceDir}\\${sid}\\session.v4.jsonl.zstd`
const log = fs.readFileSync('D:\\dsh\\upgrade\\web-3080-current.out.log', 'utf8')
const m = /http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/.exec(log)
if (!m) throw new Error('no token url')
const port = m[1], token = m[2], base = `http://127.0.0.1:${port}`
const login = await fetch(base + '/?token=' + encodeURIComponent(token), { redirect: 'manual' })
const cookie = (login.headers.getSetCookie?.() ?? [login.headers.get('set-cookie')]).filter(Boolean).map((c) => c.split(';')[0]).join('; ')
let rpcSeq = 0
async function post(method, args, ms = 30000) {
  const rpcId = 'rpc-long-' + (++rpcSeq)
  const r = await fetch(base + '/api/' + method, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }), signal: AbortSignal.timeout(ms) })
  const txt = await r.text(); return { status: r.status, txt }
}
function readDb() {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const meta = Object.fromEntries(db.prepare('select key, value from meta_state').all().map(r => [r.key, r.value]))
    const runs = db.prepare("select id, status, error, created_at, finished_at from runs where kind='review' order by created_at").all()
    const objects = db.prepare('select blob, bytes, size, kind, created_at from objects order by created_at').all()
    return { meta, runs, objects }
  } finally { db.close() }
}
function fileStats() {
  const buf = fs.readFileSync(sessionFile)
  const raw = zlib.zstdDecompressSync(buf).toString('utf8')
  const events = raw.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const types = {}
  let compactions = 0, turns = 0, notices = 0, lastTurnEnd = null
  for (const e of events) { types[e.type] = (types[e.type] ?? 0) + 1; if (e.type === 'compaction/summary') compactions++; if (e.type === 'turn/start') turns++; if (e.type === 'turn/end') lastTurnEnd = e.data?.reason?.kind; if (e.type === 'user/message' && e.data?.source?.kind === 'evolution-review' && e.data?.source?.form === 'notice') notices++ }
  return { bytes: buf.length, events: events.length, turns, compactions, notices, lastTurnEnd, types }
}
const beforeDb = readDb()
const beforeFile = fileStats()
const startAt = Date.now()
const pr = await post('session/prompt', { request: { requestId: `long-test-${sid.slice(0, 12)}-${startAt}`, sessionId: sid, mode: 'queue', content: [{ type: 'text', text: '请用 read 工具读取 D:\\dsh\\_lab\\aux-probe\\work-081\\hello.txt，然后只回复文件内容。不要调用其他工具。' }] } })
console.log('PROMPT', pr.status, pr.txt.slice(0, 300))
let snap = beforeDb
const t0 = Date.now()
while (Date.now() - t0 < 300000) {
  try {
    snap = readDb()
    const newRuns = snap.runs.length - beforeDb.runs.length
    const last = snap.meta['review.last'] ? JSON.parse(snap.meta['review.last']) : null
    const state = snap.meta[`review.state:${sid}`] ? JSON.parse(snap.meta[`review.state:${sid}`]) : null
    if (newRuns > 0 && last && last.at >= startAt && state) break
  } catch { /* db lock */ }
  if (Date.now() - t0 > 8000) {
    try {
      const cur = fileStats()
      if (cur.turns > beforeFile.turns && cur.lastTurnEnd !== 'running') {
        if (cur.lastTurnEnd !== 'completed') break
        // completed: give aux review a bounded window below
      }
      if (cur.turns > beforeFile.turns && cur.lastTurnEnd === 'error') break
    } catch {}
  }
  await new Promise(r => setTimeout(r, 2000))
}
await new Promise(r => setTimeout(r, 6000))
const afterDb = readDb()
const beforeBlobs = new Set(beforeDb.objects.map(o => o.blob))
const newArtifacts = afterDb.objects.filter(o => !beforeBlobs.has(o.blob) && o.kind === 'artifact')
const reports = newArtifacts.map(a => { try { return JSON.parse(Buffer.from(a.bytes).toString('utf8')) } catch { return null } }).filter(Boolean)
const report = reports.slice(-1)[0]
const afterFile = fileStats()
const last = afterDb.meta['review.last'] ? JSON.parse(afterDb.meta['review.last']) : null
const state = afterDb.meta[`review.state:${sid}`] ? JSON.parse(afterDb.meta[`review.state:${sid}`]) : null
const result = {
  sid, workspaceDir, elapsedMs: Date.now() - startAt,
  promptStatus: pr.status, promptText: pr.txt.slice(0, 200),
  reviewRunDelta: afterDb.runs.length - beforeDb.runs.length,
  reviewLast: last, reviewState: state,
  newArtifacts: newArtifacts.map(a => ({ blob: a.blob.slice(0, 12), size: a.size })),
  report: report ? { runId: report.runId, status: report.status, kind: report.kind, trigger: report.trigger, requests: report.execution.requests, toolCalls: report.execution.toolCalls, usage: report.execution.usage, trace: report.execution.trace, done: report.execution.done, partialReason: report.execution.partialReason, error: report.execution.error } : null,
  beforeFile, afterFile: { bytes: afterFile.bytes, events: afterFile.events, turns: afterFile.turns, compactions: afterFile.compactions, notices: afterFile.notices, lastTurnEnd: afterFile.lastTurnEnd, newEventTypes: Object.fromEntries(Object.entries(afterFile.types).map(([k, v]) => [k, v - (beforeFile.types[k] ?? 0)]).filter(([, v]) => v > 0)) },
}
console.log('RESULT', JSON.stringify(result))
fs.writeFileSync(`D:\\dsh\\_lab\\web-long-${sid.slice(0, 18)}.json`, JSON.stringify(result, null, 2))
