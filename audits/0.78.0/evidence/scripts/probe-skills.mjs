// Open a fresh host's workbench -> 技能库 and assert the skills list read does not show the error state.
import fs from 'node:fs'
import { spawn } from 'node:child_process'
const HOST_PORT = process.env.PROBE_HOST_PORT || '3154'
const CDP = Number(process.env.PROBE_CDP_PORT || 9661)
const TOKEN_FILE = process.env.PROBE_TOKEN_FILE
const OUT = process.env.PROBE_OUT || 'D:/dsh/_lab/rc5-audit/probe-skills-result.json'
const SHOT = process.env.PROBE_SHOT || ''
const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim()
const url = 'http://127.0.0.1:' + HOST_PORT + '/?token=' + token
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + CDP, '--user-data-dir=D:\\dsh\\_lab\\rc5-audit\\probe-chrome-' + Date.now(), '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 80; i++) { try { if ((await fetch('http://127.0.0.1:' + CDP + '/json/version')).ok) break } catch {} await sleep(500) }
const target = await (await fetch('http://127.0.0.1:' + CDP + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let seq = 0; const pending = new Map(); const errors = []
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result) }
  else if (msg.method === 'Runtime.exceptionThrown') errors.push('EXC ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text))
  else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push('ERR ' + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '))
})
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.value }
const waitFor = async (expr, timeout = 30000) => { const t = Date.now(); while (Date.now() - t < timeout) { try { if (await ev(expr)) return true } catch {} await sleep(300) } return false }
await send('Runtime.enable'); await send('Page.enable')
await sleep(3500)
for (let i = 0; i < 10; i++) {
  const closed = await ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); let n=0; for(const d of ds){ const b=[...d.querySelectorAll('button')].find(x=>/开始使用|知道了|关闭|继续|好的|稍后|不再|确定|Got it|Close|Continue|OK/i.test(x.textContent.trim())); if(b){ b.click(); n++ } } return n})()`)
  if (!closed) break
  await sleep(350)
}
const opened = await waitFor(`document.body.innerText.includes('能力进化')`, 60000)
if (opened) { await ev(`(()=>{const els=[...document.querySelectorAll('button,a,[role=button]')].filter(x=>x.textContent.trim()==='能力进化'); if(els[0]) els[0].click(); return !!els[0]})()`); await sleep(1800) }
const clicked = await ev(`(()=>{const els=[...document.querySelectorAll('button')].filter(x=>x.textContent.trim()==='技能库'); if(els[0]){els[0].click();return true} return false})()`)
let loaded = false
for (let i = 0; i < 30; i++) {
  const body = await ev('document.body.innerText') || ''
  if (body.includes('读取失败')) break
  if (body.includes('暂无') || body.includes('还没有') || document.querySelectorAll) { /* generic */ }
  const hasList = await ev(`!!(document.querySelector('button.evo-skill-row') || document.querySelector('.evo-empty') || document.body.innerText.includes('暂无技能') || document.body.innerText.includes('还没有技能'))`)
  if (hasList) { loaded = true; break }
  await sleep(500)
}
await sleep(800)
const info = await ev(`({rows:[...document.querySelectorAll('button.evo-skill-row')].map(e=>e.querySelector('.evo-skill-name')?.textContent).slice(0,10), readFailed:document.body.innerText.includes('读取失败'), body:document.body.innerText.slice(-700)})`)
if (SHOT) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOT, Buffer.from(r.data, 'base64')) }
const result = { hostPort: HOST_PORT, opened, clicked, loaded, readFailed: info?.readFailed, rows: info?.rows ?? [], consoleErrors: errors, bodyTail: info?.body ?? '' }
fs.writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n')
console.log(JSON.stringify({ ...result, bodyTail: undefined }).slice(0, 800))
try { await fetch('http://127.0.0.1:' + CDP + '/json/close/' + target.id) } catch {}
chrome.kill()
process.exit(result.readFailed || !result.clicked ? 1 : 0)
