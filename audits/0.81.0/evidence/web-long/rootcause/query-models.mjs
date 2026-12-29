import fs from 'node:fs'
const key = fs.readFileSync('D:/dsh/_lab/audit3/cgr/.deepseek-key', 'utf8').trim()
for (const headers of [{ 'x-api-key': key }, { authorization: 'Bearer ' + key }]) {
  try {
    const r = await fetch('https://api.deepseek.com/models', { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20000) })
    console.log('status', r.status, 'authKind', 'x-api-key' in headers ? 'x-api-key' : 'bearer')
    if (r.ok) {
      const j = await r.json()
      for (const m of j.data ?? []) console.log(JSON.stringify({ id: m.id, name: m.name, context_window: m.context_window, max_output_tokens: m.max_output_tokens, input_modalities: m.input_modalities, output_modalities: m.output_modalities, anthropic_messages: m.api_capabilities?.anthropic_messages }))
      break
    } else {
      console.log((await r.text()).slice(0, 200))
    }
  } catch (e) { console.log('error', String(e).slice(0, 150)) }
}

