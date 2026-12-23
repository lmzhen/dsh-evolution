import fs from 'node:fs'
import { spawn } from 'node:child_process'
const LAB = 'D:\\dsh\\_lab\\reading-accept-20261223'
const SHOTS = LAB + '\\shots'
const port = 9349
const url = fs.readFileSync(LAB + '\\token.txt', 'utf8').trim()
const cd = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + LAB + '\\chrome-shots', '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 80; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/json/version')).ok) break } catch {} await sleep(500) }
const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let seq = 0; const pending = new Map(); const errs = []
ws.addEventListener('message', (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result) } else if (m.method === 'Runtime.exceptionThrown') errs.push('EXC'); else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push('ERR') })
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); return r.result?.value }
const closeModal = async () => ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); if(!ds.length) return false; const b=ds[0].querySelector('button[aria-label]')||[...ds[0].querySelectorAll('button')].find(x=>!x.textContent.trim()); if(b){b.click(); return true} return false})()`)
const shot = async (name) => { for (let i = 0; i < 5; i++) { if (!(await closeModal())) break; await sleep(450) } await sleep(180); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '\\' + name, Buffer.from(r.data, 'base64')); console.log('SHOT', name) }
const waitFor = async (expr, timeout = 30000) => { const st = Date.now(); while (Date.now() - st < timeout) { if (await ev(expr)) return true; await sleep(400) } return false }
const waitText = (t, timeout = 45000) => waitFor(`document.body.innerText.includes(${JSON.stringify(t)})`, timeout)
const clickText = async (text) => { const ok = await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.textContent.trim().includes(${JSON.stringify(text)})); if(!b)return false; b.click(); return true})()`); await sleep(900); return ok }
const selectSkill = async (name) => { await ev(`(()=>{const el=[...document.querySelectorAll('button.evo-skill-row')].find(e=>e.querySelector('.evo-skill-name')?.textContent===${JSON.stringify(name)}); if(el)el.click(); return !!el})()`); await sleep(1400) }
const openDiff = async (i, label) => { await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[${i}]; const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(label)}); if(b)b.click(); return !!b})()`); await sleep(500); await waitFor(`!!document.querySelectorAll('.evo-version-row')[${i}]?.querySelector('.evo-diff')`, 15000); await sleep(500) }
const toggleCompare = async (i) => { await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[${i}]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1200) }
const scrollRow = async (i) => { await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[${i}]; r?.scrollIntoView({block:'start'}); return !!r})()`); await sleep(350) }
const closeCmp = async () => { await ev(`(()=>{const rows=[...document.querySelectorAll('.evo-version-row')]; for(const r of rows){const b=[...r.querySelectorAll('.evo-reading-bar button')].find(x=>x.textContent.trim()==='收起比较'); if(b){b.click(); return true}} return false})()`); await sleep(600) }
await send('Page.enable'); await send('Runtime.enable'); await sleep(2500)
await waitText('能力进化', 60000); await clickText('能力进化'); await sleep(900); await waitText('技能库', 30000); await clickText('技能库'); await waitFor(`document.querySelectorAll('button.evo-skill-row').length>=4`, 45000)
for (let i = 0; i < 15; i++) { if (await closeModal()) await sleep(500); else if (i > 3) break; else await sleep(400) }
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 20000); await sleep(600)
// first version: source then compare
await openDiff(8, '查看整篇新增'); await scrollRow(8); await shot('05a-first-source.png')
await toggleCompare(8); await scrollRow(8); await shot('05-first-compare.png'); await closeCmp()
// pure insertion on reading-insert
await selectSkill('reading-insert'); await waitText('纯新增演示', 15000); await sleep(700); await openDiff(0, '与上一版比较'); await scrollRow(0); await shot('06a-pure-insert-source.png')
await toggleCompare(0); await scrollRow(0); await shot('06-pure-insert-compare.png'); await closeCmp()
// metadata-only v4 (row 6)
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 15000); await sleep(700)
await openDiff(6, '与上一版比较'); await toggleCompare(6); await scrollRow(6); await shot('07-metadata-compare.png'); await closeCmp()
// frontmatter-only v5 (row 5)
await openDiff(5, '与上一版比较'); await toggleCompare(5); await scrollRow(5); await shot('08-frontmatter-compare.png'); await closeCmp()
// malformed v6 (row 4)
await openDiff(4, '与上一版比较'); await toggleCompare(4); await scrollRow(4); await shot('09-malformed-compare.png'); await closeCmp()
// long A v7 (row 3)
await openDiff(3, '与上一版比较'); await toggleCompare(3); await scrollRow(3); await shot('10-long-A-compare.png'); await closeCmp()
// empty-side v9 (row 1)
await openDiff(1, '与上一版比较'); await toggleCompare(1); await scrollRow(1); await shot('12-empty-side-compare.png'); await closeCmp()
// same-partial reading-partial
await selectSkill('reading-partial'); await waitText('截断边界对照', 15000); await sleep(700); await openDiff(0, '与上一版比较'); await toggleCompare(0); await scrollRow(0); await shot('11-same-partial.png'); await closeCmp()
// main preview top clean
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 15000); await sleep(600); await ev(`(()=>{const s=document.querySelector('.evo-skills-detail'); if(s)s.scrollTop=0; const d=document.querySelector('.evo-skill-detail'); d?.scrollIntoView({block:'start'}); return true})()`); await sleep(350); await shot('01-main-preview.png')
console.log('ERRORS', JSON.stringify(errs))
ws.close(); try { process.kill(cd.pid) } catch {}; process.exit(0)
