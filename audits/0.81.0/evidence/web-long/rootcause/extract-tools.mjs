// Extract the 37 tool declarations from the reconstructed 3f47 parent wire request into lab JSON.
import fs from 'node:fs'
import zlib from 'node:zlib'
import { projectToolUpdates } from 'file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js'
import { serialize } from './deepseek-src/serialize.ts'
const file = 'D:/dsh-homes/web/sessions/--D-~6295~8D44--/session-3f47121a-f330-43ff-8b1b-22d74eafef0b/session.v4.jsonl.zstd'
const evs = zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
let header
for (const e of evs) if (e.type === 'request/header') header = e.data.header
// Tool projection with toolUpdate undefined (v4-pro listing declares leading-only).
const proj = projectToolUpdates([], header.tools, undefined, undefined)
const body = serialize({ provider: 'deepseek-account', model: 'deepseek-v4-pro', maxTokens: 256000, reasoningEffort: 'max', messages: [], tools: proj.tools }, { models: [{ id: 'deepseek-v4-pro', maxTokens: 256000 }], maxTokens: 256000, defaults: {} }, [], new Map(), () => 'x', undefined, undefined)
fs.writeFileSync('D:/dsh/_lab/platform-probe/tools37.json', JSON.stringify(body.tools, null, 2))
console.log('wrote tools37', body.tools.length, 'bytes', fs.statSync('D:/dsh/_lab/platform-probe/tools37.json').size, 'toolNames', body.tools.map(t => t.name).join(','))
