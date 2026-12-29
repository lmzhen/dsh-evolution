/**
 * Minimal lab probe for the root-cause cache fix.
 * On marked completed turns it compares the old aux shape (top-level review tools + developer tool-addition
 * + extended toolHistory) with the candidate prefix-invariant shape (parent messages/tools/toolHistory
 * untouched; only a trailing user instruction appended). It never appends session events.
 */
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'

const ROOT = 'D:\\dsh\\_lab\\rootcause-probe'
const LOG = ROOT + '\\probe.log'
const RES = ROOT + '\\results.jsonl'
const MARKER = 'ROOTCAUSE-CACHE-PROBE'
const MAX_RUNS = 4

const REVIEW_TOOLS = [
  { name: 'review_wait', description: 'Wait for a resource lock to clear. Call only after a write reports a lock/resource conflict; re-read after it returns.', parameters: { type: 'object', properties: { resource: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['resource', 'timeoutMs'] } },
  { name: 'review_done', description: 'Signal that this review is complete. Call it alone, only after all memory/skill edits for this review are finished.', parameters: { type: 'object', properties: { summary: { type: 'string' }, memoryChanged: { type: 'boolean' }, skillsChanged: { type: 'array', items: { type: 'string' } }, unresolved: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'memoryChanged', 'skillsChanged', 'unresolved'] } },
]

function log(obj) {
  try { appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n') } catch { /* lab log is best effort */ }
}
function record(obj) {
  try { appendFileSync(RES, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n') } catch { /* lab result log is best effort */ }
}
function textOf(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map(b => typeof b === 'string' ? b : (b && typeof b === 'object' && typeof b.text === 'string' ? b.text : '')).join('')
}
async function consume(stream) {
  let text = ''
  let usage = null
  let finish = null
  let firstChunkMs = null
  const t0 = Date.now()
  try {
    for await (const chunk of stream) {
      if (firstChunkMs === null) firstChunkMs = Date.now() - t0
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk?.type === 'usage' && chunk.usage && typeof chunk.usage === 'object') usage = chunk.usage
      if (chunk?.type === 'finish') finish = chunk.reason ?? chunk
    }
    return { ok: finish?.kind === 'stop' || finish?.kind === 'tool-calls', finish, usage, text: text.slice(0, 200), ms: Date.now() - t0, firstChunkMs }
  } catch (error) {
    return { ok: false, finish, usage, thrown: error instanceof Error ? { name: error.name, message: error.message, code: error.code } : String(error), text: text.slice(0, 200), ms: Date.now() - t0, firstChunkMs }
  }
}

export const name = 'root-cause-probe'
export const inject = ['llm']
export function apply(ctx) {
  const llm = ctx.llm ?? ctx.get('llm')
  let running = false
  let runIndex = 0
  const lastUsage = new Map()
  ctx.on('session/event', (session, event) => {
    try {
      if (!session || session?.header?.origin === 'subagent' || session?.header?.visibility === 'background') return
      if (event?.type === 'assistant/message' && event.data?.usage) {
        lastUsage.set(session.id, event.data.usage)
        return
      }
      if (running || runIndex >= MAX_RUNS || event?.type !== 'turn/end') return
      const reason = event.data?.reason
      const boundary = session.deriveMessages()
      const markerMessages = boundary.filter(m => m?.role === 'user' && textOf(m.content).includes(MARKER))
      const marked = markerMessages.length > 0
      if (!marked) return
      const userText = textOf(markerMessages.at(-1).content)
      const variant = /VARIANT=OLD/.test(userText) ? 'old_tools_appended' : /VARIANT=NEW/.test(userText) ? 'candidate_prefix_invariant' : null
      if (variant === null) return
      const header = session.requestHeader()
      const toolHistory = session.toolHistory()
      const parentUsage = lastUsage.get(session.id)
      const captured = {
        runIndex: runIndex + 1,
        sessionId: session.id,
        variant,
        parentTurnReason: reason?.kind,
        parentUsage,
        headerConfig: header?.config,
        parentToolsCount: header?.tools?.length ?? 0,
        parentToolNames: (header?.tools ?? []).map(t => t.name),
        toolHistory: { tools: toolHistory?.tools?.length ?? 0, updates: toolHistory?.updates?.length ?? 0 },
        messageCount: boundary.length,
      }
      log({ event: 'boundary_captured', ...captured })
      if (reason?.kind !== 'completed' || header === undefined || toolHistory === undefined) {
        record({ ...captured, ok: false, error: 'turn not completed or missing header/toolHistory' })
        return
      }
      runIndex += 1
      running = true
      void (async () => {
        try {
          const instruction = { role: 'user', content: [{ type: 'text', text: 'ROOTCAUSE_INSTRUCTION: Do not call any tools. Reply with exactly ROOTCAUSE_PROBE_OK.' }] }
          let options
          if (variant === 'old_tools_appended') {
            const devId = randomUUID()
            const dev = { id: devId, role: 'developer', source: { kind: 'tool-registry' }, content: REVIEW_TOOLS.map(t => ({ type: 'tool-addition', toolName: t.name })) }
            const extHistory = { tools: [...(toolHistory.tools ?? [])], updates: [...(toolHistory.updates ?? []), { messageId: devId, additions: REVIEW_TOOLS }] }
            options = {
              ...header.config,
              messages: [...boundary, dev, instruction],
              tools: [...(header.tools ?? []), ...REVIEW_TOOLS],
              toolHistory: extHistory,
              sessionId: session.id,
              signal: AbortSignal.timeout(120000),
            }
          } else {
            // Root-fix candidate: parent messages/tools/toolHistory byte-identical; append instruction only.
            options = {
              ...header.config,
              messages: [...boundary, instruction],
              ...(header.tools !== undefined ? { tools: header.tools } : {}),
              toolHistory,
              sessionId: session.id,
              signal: AbortSignal.timeout(120000),
            }
          }
          const result = await consume(llm.stream(options))
          const rec = {
            ...captured,
            ok: result.ok,
            finishKind: result.finish?.kind,
            usage: result.usage,
            text: result.text,
            thrown: result.thrown,
            ms: result.ms,
            firstChunkMs: result.firstChunkMs,
            auxToolsCount: variant === 'old_tools_appended' ? (header.tools?.length ?? 0) + REVIEW_TOOLS.length : (header.tools?.length ?? 0),
          }
          record(rec)
          log({ event: 'aux_done', run: captured.runIndex, variant, ok: rec.ok, usage: rec.usage, parentUsage, ms: rec.ms, finishKind: rec.finishKind, error: rec.thrown })
        } catch (error) {
          record({ ...captured, ok: false, error: String(error?.stack ?? error).slice(0, 2000) })
        } finally {
          running = false
        }
      })()
    } catch (error) {
      log({ event: 'listener_error', error: String(error?.stack ?? error).slice(0, 2000) })
    }
  })
}
