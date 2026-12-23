import fs from 'node:fs'
import { spawn } from 'node:child_process'
const LAB = 'D:\\dsh\\_lab\\reading-accept-20261223'
const SHOTS = LAB + '\\shots'
const port = 9350
const url = fs.readFileSync(LAB + '\\token.txt', 'utf8').trim()
const cd = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + LAB + '\\chrome-narrow800', '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 80; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/json/version')).ok) break } catch {} await sleep(500) }
const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let seq = 0; const pending = new Map(); const errs = []
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result) } else if (m.method === 'Runtime.exceptionThrown') errs.push(m.params.exceptionDetails?.text || 'exception'); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('console error') })
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.value }
const shot = async (name) => { for (let i = 0; i < 5; i++) { if (!(await closeModal())) break; await sleep(450) } await sleep(180); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '\\' + name, Buffer.from(r.data, 'base64')); console.log('SHOT', name) }
const waitText = async (text, timeout = 45000) => { const st = Date.now(); while (Date.now() - st < timeout) { if (await ev(`document.body.innerText.includes(${JSON.stringify(text)})`)) return true; await sleep(500) } return false }
const closeModal = async () => { return ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); if(!ds.length) return false; const b=ds[0].querySelector('button[aria-label]')||[...ds[0].querySelectorAll('button')].find(x=>!x.textContent.trim()); if(b){b.click(); return true} return false})()`) }
await send('Page.enable'); await send('Runtime.enable'); await sleep(2500)
await waitText('能力进化', 60000); await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('能力进化'))?.click()`); await sleep(1200)
await waitText('技能库', 30000); await ev(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim().includes('技能库'))?.click()`); await sleep(1200)
for (let i = 0; i < 10; i++) { if (await closeModal()) await sleep(500); else break }
await ev(`[...document.querySelectorAll('button.evo-skill-row')].find(e=>e.querySelector('.evo-skill-name')?.textContent==='reading-demo')?.click()`); await sleep(2000)
for (let i = 0; i < 5; i++) { if (await closeModal()) await sleep(400) }
await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(700)
await ev(`(()=>{const s=document.querySelector('.evo-skills-detail'); if(s)s.scrollTop=0; const d=document.querySelector('.evo-skill-detail'); if(d)d.scrollIntoView({block:'start'}); return true})()`); await sleep(300)
const narrow = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const w=document.querySelector('.evo-workbench'); if(!d) return {missing:true}; const r=d.getBoundingClientRect(); return {innerWidth,docScrollWidth:document.documentElement.scrollWidth,workbenchScrollWidth:w?.scrollWidth,workbenchClientWidth:w?.clientWidth,detail:{left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)},overflow:document.documentElement.scrollWidth>innerWidth+1||((w?.scrollWidth??0)>(w?.clientWidth??0)+1),md:!!d.querySelector('.evo-md'),toggle:[...d.querySelectorAll('.evo-reading-toggle button')].map(b=>b.textContent.trim())}})()`)
console.log('NARROW', JSON.stringify(narrow)); await shot('14-narrow-800-main.png')
const opened = await ev(`(()=>{const rows=document.querySelectorAll('.evo-version-row'); const r=rows[rows.length-1]; const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='查看整篇新增'); if(b){b.click(); return true} return false})()`); await sleep(900)
await ev(`(()=>{const rows=document.querySelectorAll('.evo-version-row'); const r=rows[rows.length-1]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1100)
const narrowCompare = await ev(`(()=>{const rows=document.querySelectorAll('.evo-version-row'); const r=rows[rows.length-1]; const sc=r.querySelector('.evo-compare-scroll'); return {md:r.querySelectorAll('.evo-md').length,sides:r.querySelectorAll('.evo-compare-side').length,scroll:sc?{clientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight}:null,overflow:document.documentElement.scrollWidth>innerWidth+1,region:sc?.getAttribute('role')}})()`)
console.log('NARROW_COMPARE', JSON.stringify(narrowCompare)); await shot('14b-narrow-800-compare.png')
fs.writeFileSync(LAB + '\\narrow800-results.json', JSON.stringify({ narrow, narrowCompare, errors: errs }, null, 2))
ws.close(); try { process.kill(cd.pid) } catch {}; process.exit(0)

