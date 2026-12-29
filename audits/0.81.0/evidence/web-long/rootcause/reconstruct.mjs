// Reconstruct platform LLM requests from copied session logs, run the same tool projection and wire serializer.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { projectToolUpdates } from 'file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js'
import { serialize } from './deepseek-src/serialize.ts'

const SURFACE_TYPES = new Set(['system/message', 'user/message', 'assistant/message', 'tool/result', 'developer/message'])
const REVIEW_ADDITION_TOOLS = [
  { name: 'review_wait', description: 'Wait for a resource lock to clear. Call only after a write reports a lock/resource conflict; re-read after it returns.', parameters: { type: 'object', properties: { resource: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['resource', 'timeoutMs'] } },
  { name: 'review_done', description: 'Signal that this review is complete. Call it alone, only after all memory/skill edits for this review are finished.', parameters: { type: 'object', properties: { summary: { type: 'string' }, memoryChanged: { type: 'boolean' }, skillsChanged: { type: 'array', items: { type: 'string' } }, unresolved: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'memoryChanged', 'skillsChanged', 'unresolved'] } },
]
function readEvents(file) {
  return zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
}
function surfaceNodes(events, uptoSeq) {
  let nodes = []
  for (const e of events) {
    if (e.seq > uptoSeq) break
    if (!SURFACE_TYPES.has(e.type)) continue
    const op = e.surfaceOp
    if (typeof op === 'object' && op !== null && op.op === 'replace') {
      const first = nodes.indexOf(op.startSeq)
      const last = nodes.indexOf(op.endSeq)
      if (first < 0 || last < 0 || first > last) throw new Error(`invalid replace ${JSON.stringify(op)} at seq ${e.seq}`)
      nodes.splice(first, last - first + 1, e.seq)
      continue
    }
    nodes.push(e.seq)
  }
  return nodes
}
function deriveMessages(events, uptoSeq) {
  const bySeq = new Map(events.map(e => [e.seq, e]))
  const nodes = surfaceNodes(events, uptoSeq)
  const messages = []
  for (const seq of nodes) {
    const e = bySeq.get(seq)
    const data = e.data
    if (e.type === 'user/message') { messages.push(data); continue }
    const msg = data?.message
    if (!msg) continue
    if ((e.type === 'system/message' || e.type === 'developer/message' || e.type === 'assistant/message') && msg.content.length === 0) continue
    messages.push(msg)
  }
  return { messages, nodeCount: nodes.length }
}
function foldToolHistory(events, uptoSeq) {
  let baselineTools = []
  let updates = []
  let available = []
  let active = []
  let declared = new Map()
  let baselineSeq
  const headers = []
  for (const e of events) {
    if (e.seq > uptoSeq) break
    if (e.type === 'request/header') {
      const tools = e.data.header.tools ?? []
      headers.push({ seq: e.seq, tools })
      const redeclared = tools.some(tool => declared.has(tool.name) && declared.get(tool.name) !== JSON.stringify(tool))
      if (baselineSeq === undefined || e.data.reason === 'series' || e.data.startsSeries || redeclared) {
        baselineSeq = e.seq
        declared = new Map(tools.map(tool => [tool.name, JSON.stringify(tool)]))
        baselineTools = tools
        updates = []
        available = [...new Set(tools.map(tool => tool.name))]
      }
      active = tools
    } else if (e.type === 'developer/message') {
      const { message, headerSeq } = e.data
      const header = headerSeq === undefined ? undefined : headers.find(h => h.seq === headerSeq)
      const additions = []
      for (const block of message.content) {
        if (block.type !== 'tool-addition') continue
        const tool = header?.tools.find(t => t.name === block.toolName)
        if (!tool) throw new Error(`missing definition for ${block.toolName} in header ${headerSeq}`)
        additions.push(tool)
        declared.set(tool.name, JSON.stringify(tool))
      }
      available = [...available]
      for (const block of message.content) {
        if (block.type === 'tool-addition' && !available.includes(block.toolName)) available.push(block.toolName)
        else if (block.type === 'tool-removal') available = available.filter(name => name !== block.toolName)
      }
      updates.push({ messageId: message.id, additions })
    }
  }
  const activeNames = active.map(t => t.name)
  const fallback = activeNames.length !== available.length || activeNames.some(n => !available.includes(n))
  if (fallback) return { tools: active, updates: [], _meta: { fallback: true, baselineSeq, baselineTools: baselineTools.length, available: available.length, active: active.length, updatesRaw: updates.length } }
  return { tools: baselineTools, updates, _meta: { fallback: false, baselineSeq, baselineTools: baselineTools.length, available: available.length, active: active.length, updates: updates.length } }
}
function lastHeader(events, uptoSeq) {
  let header
  let reason
  let seq
  for (const e of events) {
    if (e.seq > uptoSeq) break
    if (e.type === 'request/header') { header = e.data.header; reason = e.data.reason; seq = e.seq }
  }
  return { header, reason, seq }
}
const connectionFor = (model) => ({
  models: [{ id: model, systemPromptUpdate: 'in-history', maxTokens: 256000 }],
  maxTokens: 256000,
  defaults: {},
})
function wireOf(options, messages, tools, model, images = new Map()) {
  const body = serialize({ ...options, messages, tools }, connectionFor(model), messages, images, () => 'missing', undefined)
  return body
}
function inspect(label, events, uptoSeq, model) {
  const { header, reason, seq } = lastHeader(events, uptoSeq)
  const cfg = header.config
  const { messages, nodeCount } = deriveMessages(events, uptoSeq)
  const hist = foldToolHistory(events, uptoSeq)
  const toolUpdate = model === 'deepseek-flash' ? 'addition-only' : undefined
  const proj = projectToolUpdates(messages, header.tools, toolUpdate, hist)
  const hasImages = proj.messages.some(m => m.content?.some(b => b.type === 'image'))
  const wire = hasImages ? undefined : wireOf({ ...cfg, messages: proj.messages, tools: proj.tools }, proj.messages, proj.tools, model, new Map())
  console.log(label, JSON.stringify({
    headerSeq: seq, headerReason: reason, config: cfg, headerTools: header.tools?.length,
    toolUpdate: toolUpdate ?? '(leading-only/undefined)',
    nodes: nodeCount, derivedMessages: messages.length, derivedBytes: Buffer.byteLength(JSON.stringify(messages)),
    toolHistory: hist._meta, historyTools: hist.tools.length, historyUpdates: hist.updates.length,
    projectedMessages: proj.messages.length, projectedTools: proj.tools?.length, projectedToolsDeferred: proj.tools?.filter(t => t.deferLoading).length,
    hasImages,
    wireBytes: wire ? Buffer.byteLength(JSON.stringify(wire)) : undefined, wireMessages: wire?.messages.length, wireTools: wire?.tools?.length, wireToolsDeferred: wire?.tools?.filter(t => t.defer_loading).length,
  }))
  return { cfg, header, messages, hist, proj, wire }
}
function deepDiff(a, b, path = '', out = []) {
  if (out.length >= 25) return out
  if (a === b) return out
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') { out.push({ path, a: typeof a === 'string' ? a.slice(0, 80) : a, b: typeof b === 'string' ? b.slice(0, 80) : b }); return out }
  if (Array.isArray(a) !== Array.isArray(b)) { out.push({ path, kind: 'array-vs-object' }); return out }
  if (Array.isArray(a)) {
    const n = Math.max(a.length, b.length)
    for (let i = 0; i < n && out.length < 25; i++) deepDiff(a[i], b[i], `${path}[${i}]`, out)
    return out
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) { if (out.length >= 25) break; deepDiff(a[k], b[k], path ? `${path}.${k}` : k, out) }
  return out
}
function run(sessionName, file, model, parentCutoff, auxCutoff) {
  const events = readEvents(file)
  console.log(`\n==== ${sessionName} (${model}) ====`)
  const parent = inspect('PARENT', events, parentCutoff, model)
  if (auxCutoff !== undefined) {
    const aux = inspect('AUX-BASE', events, auxCutoff, model)
    const { messages, hist } = aux
    const addition = { id: 'review-addition-probe', role: 'developer', source: { kind: 'evolution-review' }, content: REVIEW_ADDITION_TOOLS.map(t => ({ type: 'tool-addition', toolName: t.name })) }
    const instruction = { id: 'review-instruction-probe', role: 'user', source: { kind: 'evolution-review' }, content: [{ type: 'text', text: 'REVIEW INSTRUCTION PROBE' }] }
    const auxMessages = [...messages, addition, instruction]
    const auxHistory = { tools: [...hist.tools], updates: [...hist.updates, { messageId: addition.id, additions: REVIEW_ADDITION_TOOLS }] }
    const auxTools = [...aux.header.tools, ...REVIEW_ADDITION_TOOLS]
    const toolUpdate = model === 'deepseek-flash' ? 'addition-only' : undefined
    const proj = projectToolUpdates(auxMessages, auxTools, toolUpdate, auxHistory)
    const wire = wireOf({ ...aux.cfg, messages: proj.messages, tools: proj.tools }, proj.messages, proj.tools, model, new Map())
    console.log('AUX-ACTUAL', JSON.stringify({ toolUpdate: toolUpdate ?? '(leading-only/undefined)', projectedMessages: proj.messages.length, projectedTools: proj.tools?.length, projectedToolsDeferred: proj.tools?.filter(t => t.deferLoading).length, wireBytes: Buffer.byteLength(JSON.stringify(wire)), wireMessages: wire.messages.length, wireTools: wire.tools?.length, wireToolsDeferred: wire.tools?.filter(t => t.defer_loading).length }))
    const pWire = parent.wire
    const prefixDiffs = deepDiff(pWire.messages, wire.messages.slice(0, pWire.messages.length), 'messages')
    console.log('PARENT-VS-AUX prefix messages diffCount', prefixDiffs.length, JSON.stringify(prefixDiffs.slice(0, 5)))
    console.log('PARENT-VS-AUX tools diff', JSON.stringify(deepDiff(pWire.tools, wire.tools?.slice(0, pWire.tools.length), 'tools').slice(0, 5)))
    const strip = (w) => { const { messages: _m, tools: _t, ...rest } = w; return rest }
    console.log('PARENT-VS-AUX non-message/tool diff', JSON.stringify(deepDiff(strip(pWire), strip(wire), 'wire')))
    console.log('AUX-EXTRA-TOOLS', JSON.stringify(wire.tools?.slice(pWire.tools.length).map(t => ({ name: t.name, defer_loading: t.defer_loading ?? false }))))
    console.log('PARENT-VS-AUX top-level keys', JSON.stringify({ parent: Object.keys(pWire), aux: Object.keys(wire), parentModels: pWire.model, auxModels: wire.model, parentMessageCount: pWire.messages.length, auxMessageCount: wire.messages.length }))
    // Find first differing message index in projected messages (before wire conversion)
    let first = -1
    for (let i = 0; i < parent.proj.messages.length; i++) {
      if (JSON.stringify(parent.proj.messages[i]) !== JSON.stringify(proj.messages[i])) { first = i; break }
    }
    console.log('FIRST-DIFF projected message index', first, 'parentProjLen', parent.proj.messages.length, 'auxProjLen', proj.messages.length)
    if (first >= 0) console.log('DIFF DETAIL', JSON.stringify({ parent: parent.proj.messages[first], aux: proj.messages[first] }).slice(0, 900))
    let firstTool = -1
    for (let i = 0; i < parent.proj.tools.length; i++) {
      if (JSON.stringify(parent.proj.tools[i]) !== JSON.stringify(proj.tools[i])) { firstTool = i; break }
    }
    console.log('FIRST-DIFF projected tool index', firstTool, 'parentTools', parent.proj.tools.length, 'auxTools', proj.tools.length)
  }
}
const D = 'D:/dsh-homes/web/sessions'
run('eaf0', `${D}/--D-dsh--/session-eaf0a70f-78be-4e78-a0ee-a0e2fd296bdb/session.v4.jsonl.zstd`, 'deepseek-flash', 3986, undefined)
run('54f3', `${D}/--D-claw--/session-54f3d14a-8977-49f6-8806-dab7fb8c7811/session.v4.jsonl.zstd`, 'deepseek-flash', 5052, undefined)
run('3f47', `${D}/--D-~6295~8D44--/session-3f47121a-f330-43ff-8b1b-22d74eafef0b/session.v4.jsonl.zstd`, 'deepseek-v4-pro', 1888, 1894)
