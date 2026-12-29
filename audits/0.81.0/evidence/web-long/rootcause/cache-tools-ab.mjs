// Minimal real DeepSeek Messages A/B: identical long prompt, tools=37 vs tools=37+2 (deepseek-v4-pro).
import fs from 'node:fs'
const key = fs.readFileSync('D:/dsh/_lab/audit3/cgr/.deepseek-key', 'utf8').trim()
const tools37 = JSON.parse(fs.readFileSync('D:/dsh/_lab/platform-probe/tools37.json', 'utf8'))
const reviewTools = [
  { name: 'review_wait', description: 'Wait for a resource lock to clear. Call only after a write reports a lock/resource conflict; re-read after it returns.', input_schema: { type: 'object', properties: { resource: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['resource', 'timeoutMs'] } },
  { name: 'review_done', description: 'Signal that this review is complete. Call it alone, only after all memory/skill edits for this review are finished.', input_schema: { type: 'object', properties: { summary: { type: 'string' }, memoryChanged: { type: 'boolean' }, skillsChanged: { type: 'array', items: { type: 'string' } }, unresolved: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'memoryChanged', 'skillsChanged', 'unresolved'] } },
]
const filler = Array.from({ length: 1600 }, (_, i) => `Cache prefix line ${String(i + 1).padStart(4, '0')}: alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu.`).join('\n')
const bodyFor = (tools) => ({
  model: 'deepseek-v4-pro', stream: true,
  messages: [{ role: 'user', content: [{ type: 'text', text: filler + '\n\nTask: reply with exactly OK.' }] }],
  max_tokens: 256, thinking: { type: 'enabled' }, output_config: { effort: 'high' },
  system: 'You are a test assistant. Reply only OK.', tools,
})
async function call(label, tools) {
  const started = Date.now()
  const r = await fetch('https://api.deepseek.com/anthropic/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(120000),
    headers: { 'content-type': 'application/json', accept: 'text/event-stream', 'anthropic-version': '2023-06-01', 'x-api-key': key },
    body: JSON.stringify(bodyFor(tools)),
  })
  const text = await r.text()
  if (!r.ok) { console.log(label, 'HTTP', r.status, text.slice(0, 300)); return }
  let usage, deltas = 0
  for (const line of text.split('\n')) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw || raw === '[DONE]') continue
    let e; try { e = JSON.parse(raw) } catch { continue }
    if (e.type === 'message_start' && e.message?.usage) usage = { ...usage, ...e.message.usage }
    if (e.type === 'message_delta' && e.usage) usage = { ...usage, ...e.usage }
    if (e.type === 'content_block_delta') deltas++
  }
  console.log(label, JSON.stringify({ status: r.status, ms: Date.now() - started, tools: tools.length, deltas, usage }))
}
const t0 = Date.now()
await call('R1_warm_37', tools37)
await call('R2_same_37', tools37)
await call('R3_plus_2_immediate', [...tools37, ...reviewTools])
await call('R4_same_39', [...tools37, ...reviewTools])
console.log('totalMs', Date.now() - t0)
