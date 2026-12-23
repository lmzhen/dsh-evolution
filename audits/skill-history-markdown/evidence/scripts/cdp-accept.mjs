import fs from 'node:fs'
import { spawn } from 'node:child_process'
const LAB = 'D:\\dsh\\_lab\\reading-accept-20261223'
const SHOTS = LAB + '\\shots'
fs.mkdirSync(SHOTS, { recursive: true })
const port = 9346
const url = fs.readFileSync(LAB + '\\token.txt', 'utf8').trim()
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + LAB + '\\chrome-accept', '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 80; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/json/version')).ok) break } catch {} await sleep(500) }
const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let seq = 0; const pending = new Map(); const evs = []; const requests = []
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result) }
  else if (msg.method === 'Runtime.exceptionThrown') evs.push('EXC ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text))
  else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') evs.push('ERR ' + msg.params.args.map(a=>a.value ?? a.description ?? '').join(' '))
  else if (msg.method === 'Network.requestWillBeSent') {
    const r = msg.params.request
    if (r.url.includes('/api/evolution/v1/')) { let op = ''; try { const j = JSON.parse(r.postData || '{}'); op = j.op || '' } catch {} ; requests.push(op || r.url) }
  }
})
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result?.value }
const closeModalIfAny = async () => {
  const info = await ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); if(!ds.length) return {found:false}; const d=ds[0]; const btn=[...d.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').length>0 || b.textContent.trim()==='' || b.textContent.trim()==='×'); if(btn){ btn.click(); return {found:true,clicked:true} } return {found:true,clicked:false} })()`)
  if (info.found) await sleep(500)
  return info.found
}
const shot = async (name) => { for (let i = 0; i < 4; i++) { if (!(await closeModalIfAny())) break } await sleep(200); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '\\' + name, Buffer.from(r.data, 'base64')); console.log('SHOT', name) }
const results = []
const record = (name, value) => { results.push({ name, ...value }); console.log('RES', name, JSON.stringify(value).slice(0, 1200)) }
const waitFor = async (expr, timeout = 30000, label = expr) => { const start = Date.now(); while (Date.now() - start < timeout) { try { if (await ev(expr)) return true } catch {} await sleep(400) } console.log('TIMEOUT', label); return false }
const waitText = (text, timeout = 30000) => waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, timeout, text)
const clickText = async (text, scope = 'document') => { const ok = await ev(`(()=>{const root=${scope}; const el=[...root.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)} || e.textContent.trim().includes(${JSON.stringify(text)})); if(!el)return false; el.click(); return true})()`); await sleep(500); return ok }
const scrollDetailTop = async () => { await ev(`(()=>{const s=document.querySelector('.evo-skills-detail'); if(s) s.scrollTop=0; const d=document.querySelector('.evo-skill-detail'); if(d) d.scrollIntoView({block:'start'}); return true})()`); await sleep(250) }
const selectSkill = async (name) => { const ok = await ev(`(()=>{const el=[...document.querySelectorAll('button.evo-skill-row')].find(e=>e.querySelector('.evo-skill-name')?.textContent===${JSON.stringify(name)}); if(!el)return false; el.click(); return true})()`); await sleep(1200); if (!ok) throw new Error('skill row not found ' + name) }
const dismissModal = async () => {
  const info = await ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); if(!ds.length) return {found:false}; const d=ds[0]; const btn=[...d.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').length>0 || b.textContent.trim()==='' || b.textContent.trim()==='×'); if(btn){ const html=btn.outerHTML.slice(0,220); btn.click(); return {found:true,clicked:html} } return {found:true,clicked:null,html:d.outerHTML.slice(0,600)} })()`)
  console.log('MODAL', JSON.stringify(info))
  if (info.found && info.clicked === null) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
  }
  await sleep(700)
  return ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); return ds.length===0})()`)
}
const rowInfo = async (i) => ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[${i}]; if(!r)return null; return {name:r.querySelector('.evo-version-name')?.textContent, summary:r.querySelector('.evo-version-summary')?.textContent, buttons:[...r.querySelectorAll('button')].map(b=>b.textContent.trim()), expanded:[...r.querySelectorAll('button[aria-expanded]')].map(b=>[b.textContent.trim(),b.getAttribute('aria-expanded')])}})()`)
const rowClick = async (i, text) => { const ok = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[${i}]; if(!r)return false; const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(text)}); if(!b)return false; b.click(); return true})()`); await sleep(400); return ok }
const versionOpen = async (i, text, expect, timeout = 20000) => { if (!(await rowClick(i, text))) throw new Error('button not found row ' + i + ' ' + text); await waitText(expect, timeout); await sleep(500) }
const closeCompare = async () => { const r = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row'); for(const row of r){ const bar=[...row.querySelectorAll('.evo-reading-bar')].find(b=>b.textContent.includes('收起比较')); if(bar){ const b=[...bar.querySelectorAll('button')].find(x=>x.textContent.trim()==='收起比较'); if(b){ b.click(); return true } } } return false })()`); await sleep(500); return r }
const closeBody = async () => { const r = await ev(`(()=>{const b=[...document.querySelectorAll('.evo-reading-bar button')].find(x=>x.textContent.trim()==='收起正文'); if(b){b.click(); return true} return false})()`); await sleep(500); return r }

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await sleep(2500)
await waitText('能力进化', 60000); await clickText('能力进化'); await sleep(1500); await waitText('技能库', 30000); await clickText('技能库'); await sleep(1500); await waitFor(`document.querySelectorAll('button.evo-skill-row').length>=4`, 45000, 'skill rows')
let dismissed = false
for (let i = 0; i < 8; i++) { if (await closeModalIfAny()) { dismissed = true; await sleep(500); if (await closeModalIfAny()) { await sleep(500) } break } await sleep(500) }
for (let i = 0; i < 3; i++) { if (await closeModalIfAny()) await sleep(500) }
if (!dismissed) dismissed = !(await closeModalIfAny())
record('modalDismissed', { ok: dismissed })
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 20000); await scrollDetailTop(); await sleep(600)
await shot('01-main-preview.png')
const mainStyles = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const md=d.querySelector('.evo-md'); const cs=(el)=>{if(!el)return null; const c=getComputedStyle(el); return {size:c.fontSize,line:c.lineHeight,color:c.color,family:c.fontFamily}}; const h1=md?.querySelector('h1'), h2=md?.querySelector('h2'), title=d.querySelector('.evo-detail-title'), p=md?.querySelector('p'), code=md?.querySelector('pre'); return {md:!!md,h1:h1?.textContent,h2Count:md?.querySelectorAll('h2').length,h1Style:cs(h1),h2Style:cs(h2),titleStyle:cs(title),pStyle:cs(p),codeStyle:cs(code),mdWidth:md?.getBoundingClientRect().width,detailWidth:d.getBoundingClientRect().width,toggle:[...d.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]),detailsElement:!!md?.querySelector('details'),literalHtml:md?.innerText.includes('<details>'),table:!!md?.querySelector('table'),footnote:md?.innerText.includes('脚注'),copyBtn:md?.innerText.includes('复制')||!!md?.querySelector('button')}})()`)
record('mainPreview', { ok: mainStyles.md && mainStyles.h1 === '发布前核对' && mainStyles.table && mainStyles.literalHtml && !mainStyles.detailsElement && mainStyles.toggle[1]?.[1] === 'true', ...mainStyles })
const reqBeforeMainSource = requests.length
await ev(`(()=>{const b=[...document.querySelectorAll('.evo-detail-section .evo-reading-toggle button')].find(x=>x.textContent.trim()==='原文'); b?.click(); return !!b})()`); await sleep(700); await shot('02-main-source.png')
const mainSource = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const pre=d.querySelector('.evo-codeblock'); return {preStart:pre?.textContent.slice(0,80),hasFrontmatter:pre?.textContent.startsWith('---\\n'),toggle:[...d.querySelectorAll('.evo-detail-section .evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]),reqDelta:${requests.length}-${reqBeforeMainSource}}})()`)
record('mainSource', { ok: mainSource.preStart?.startsWith('# 发布前核对') && !mainSource.hasFrontmatter && mainSource.toggle[0]?.[1] === 'true' && mainSource.reqDelta === 0, ...mainSource })
await ev(`(()=>{const b=[...document.querySelectorAll('.evo-detail-section .evo-reading-toggle button')].find(x=>x.textContent.trim()==='预览'); b?.click(); return !!b})()`); await sleep(500)

await selectSkill('reading-long'); await waitText('当前正文超过预览上限', 10000); await waitFor(`!!document.querySelector('.evo-skill-detail .evo-md')`, 20000); await scrollDetailTop(); await sleep(500); await shot('03-long-main-preview.png')
const longMain = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const md=d.querySelector('.evo-md'); const warn=[...d.querySelectorAll('.evo-reading-warn')].map(e=>e.textContent.trim()); const h1=d.querySelector('.evo-md h1'); let warnAbove=false; const w=d.querySelector('.evo-reading-warn'); if(w&&md){try{warnAbove=!!(w.compareDocumentPosition(md)&4)}catch(e){warnAbove=false}} return {md:!!md,mdChars:md?md.innerText.length:0,warn,warnAbove,h1:h1?h1.textContent:null,h1Size:h1?getComputedStyle(h1).fontSize:null,toggle:[...d.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])}})()`)
record('longMainPreview', { ok: longMain.md && longMain.warn.some(w=>w.includes('只显示前') && w.includes('共') && w.includes('后面的内容这里看不到')) && longMain.warnAbove, ...longMain })
await ev(`(()=>{const b=[...document.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='原文'); b?.click(); return !!b})()`); await sleep(500)
const longSource = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const pre=d.querySelector('.evo-codeblock'); const note=[...d.querySelectorAll('.evo-tiny')].map(e=>e.textContent.trim()).find(t=>t.includes('正文较长')); return {note,preChars:pre?.textContent.length,toggle:[...d.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])}})()`)
record('longMainSource', { ok: (longSource.note||'').includes('正文较长，只显示前') && longSource.note.includes('共') && longSource.preChars > 1000, ...longSource })
await ev(`(()=>{const b=[...document.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='预览'); b?.click(); return !!b})()`); await sleep(300)

await selectSkill('reading-edge'); await waitText('只有技能信息，没有正文', 10000); await sleep(800); await scrollDetailTop(); await shot('04-edge-main.png')
const edgeMain = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); return {md:!!d.querySelector('.evo-md'),noRender:d.innerText.includes('这一版没有可预览的正文；请查看原文。'),toggle:[...d.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])}})()`)
record('edgeMain', { ok: edgeMain.noRender && !edgeMain.md && edgeMain.toggle.length === 2, ...edgeMain })
await ev(`(()=>{const b=[...document.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='原文'); b?.click(); return !!b})()`); await sleep(500)
const edgeSource = await ev(`(()=>{const pre=document.querySelector('.evo-skill-detail .evo-codeblock'); return {start:pre?.textContent.slice(0,40)}})()`)
record('edgeSource', { ok: edgeSource.start?.startsWith('---\nname: reading-edge'), ...edgeSource })

await selectSkill('reading-demo'); await waitText('当前版本（v10）', 15000); await sleep(700)
const rows = await ev(`[...document.querySelectorAll('.evo-version-row')].map((r,i)=>({i,name:r.querySelector('.evo-version-name')?.textContent,summary:r.querySelector('.evo-version-summary')?.textContent,buttons:[...r.querySelectorAll('button')].map(b=>b.textContent.trim())}))`)
record('rows', { count: rows.length, rows })
// 1) first-version diff (row 8)
await scrollDetailTop(); await sleep(200)
await versionOpen(8, '查看整篇新增', '这是第一版，整篇都是新增', 20000); await sleep(500)
const firstSource = await ev(`(()=>{const rows=document.querySelectorAll('.evo-version-row'); const r=rows[8]; const bar=r.querySelector('.evo-reading-bar'); return {stat:r.innerText.match(/这是第一版[^\\n]*/)?.[0],del:r.querySelectorAll('.evo-diff .evo-del').length,add:r.querySelectorAll('.evo-diff .evo-add').length,topBarButtons:[...bar.querySelectorAll('button')].map(b=>b.textContent.trim()),expanded:[...r.querySelectorAll('button[aria-expanded]')].map(b=>[b.textContent.trim(),b.getAttribute('aria-expanded')]),closeAtTop:!!bar && r.querySelector('.evo-diff')?.compareDocumentPosition(bar)===Node.DOCUMENT_POSITION_PRECEDING}})()`)
record('firstSource', { ok: (firstSource.stat||'').includes('这是第一版，整篇都是新增') && firstSource.del === 0 && firstSource.add > 0 && firstSource.topBarButtons.includes('收起比较') && firstSource.expanded.some(x=>x[0]==='查看整篇新增'&&x[1]==='true'), ...firstSource })
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[8]; const b=[...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照'); b?.click(); return !!b})()`); await sleep(1200); await shot('05-first-compare.png')
const firstCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[8]; const sc=r.querySelector('.evo-compare-scroll'); return {note:r.innerText.includes('首版整篇都是新增；这里从头显示这一版正文'),sides:r.querySelectorAll('.evo-compare-side').length,titles:[...r.querySelectorAll('.evo-compare-title')].map(e=>e.textContent.trim()),md:r.querySelectorAll('.evo-md').length,region:sc?{role:sc.getAttribute('role'),label:sc.getAttribute('aria-label'),tab:sc.getAttribute('tabindex')}:null,wholeNote:r.innerText.includes('整篇对照把两版正文排在这里')}})()`)
record('firstCompare', { ok: firstCompare.note && firstCompare.sides === 1 && firstCompare.titles.length === 1 && firstCompare.md === 1 && firstCompare.region?.role === 'region', ...firstCompare })
await closeCompare()
// 2) pure insertion (dedicated skill reading-insert: same frontmatter, appended section only)
await selectSkill('reading-insert'); await waitText('纯新增演示', 15000); await sleep(800); await scrollDetailTop()
await rowClick(0, '与上一版比较'); await waitFor(`!!document.querySelector('.evo-version-row .evo-diff')`, 15000); await sleep(600)
const insertSource = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; return {stat:r.innerText.match(/v\\d+ 与 v\\d+ 比较[^\\n]*/)?.[0],del:r.querySelectorAll('.evo-diff .evo-del').length,add:r.querySelectorAll('.evo-diff .evo-add').length,truncated:r.innerText.includes('差异较长')}})()`)
record('pureInsertSource', { ok: insertSource.del === 0 && insertSource.add > 0 && (insertSource.stat||'').includes('+'), ...insertSource })
const reqBeforeCompare = requests.length
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1500); await shot('06-pure-insert-compare.png')
const insertCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; const sc=r.querySelector('.evo-compare-scroll'); return {titles:[...r.querySelectorAll('.evo-compare-title')].map(e=>e.textContent.trim()),sides:r.querySelectorAll('.evo-compare-side').length,md:r.querySelectorAll('.evo-md').length,wholeNote:r.innerText.includes('整篇对照把两版正文排在这里，不标出改了哪几行；超过显示上限时只显示前一部分。'),close:[...r.querySelectorAll('.evo-reading-bar button')].map(b=>b.textContent.trim()),scroll:sc?{clientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight,maxHeight:getComputedStyle(sc).maxHeight,overflowY:getComputedStyle(sc).overflowY}:null,bodyRequests:${requests.length}-${reqBeforeCompare},allRequests:${requests.length}}})()`)
record('pureInsertCompare', { ok: insertCompare.sides === 2 && insertCompare.md === 2 && insertCompare.titles[0].startsWith('上一版 v') && insertCompare.titles[1].startsWith('这一版 v') && insertCompare.wholeNote && insertCompare.close.includes('收起比较') && insertCompare.bodyRequests === 2, ...insertCompare })
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; r.querySelector('.evo-reading-bar').scrollIntoView({block:'start'}); return true})()`); await sleep(350)
const scrollResult = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; const sc=r.querySelector('.evo-compare-scroll'); sc.scrollTop=sc.scrollHeight; const bar=r.querySelector('.evo-reading-bar'); const b=bar.getBoundingClientRect(); const next=r.nextElementSibling; return {barTop:Math.round(b.top),barBottom:Math.round(b.bottom),viewport:innerHeight,visible:b.top>=0&&b.bottom<=innerHeight,scrollTop:sc.scrollTop,scrollClientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight,maxHeight:getComputedStyle(sc).maxHeight,nextRowExists:!!next}})()`)
record('compareCloseVisibility', { ok: scrollResult.visible && scrollResult.barBottom <= scrollResult.viewport && scrollResult.nextRowExists, ...scrollResult })
// toggle back to source and re-open compare: requests delta should be 0
const reqBeforeToggle = requests.length
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='原文')?.click(); return true})()`); await sleep(500)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1100)
record('cacheReuse', { ok: requests.length - reqBeforeToggle === 0, delta: requests.length - reqBeforeToggle })
await closeCompare()
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 15000); await sleep(800); await scrollDetailTop()
// 3) metadata-only v4 (row 6) diff vs v3
await versionOpen(6, '与上一版比较', 'v4 与 v3 比较', 20000)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[6]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1200); await shot('07-metadata-compare.png')
const metaCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[6]; return {same:r.innerText.includes('两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行差异请看原文，原文改动超过上限时也只显示前一部分。'),md:r.querySelectorAll('.evo-md').length,sourceHasDesc:r.querySelector('.evo-diff')?.textContent.includes('description')}})()`)
record('metadataCompare', { ok: metaCompare.same && metaCompare.md === 0, ...metaCompare })
await closeCompare()
// 4) frontmatter-only v5 (row 5) diff vs v4
await versionOpen(5, '与上一版比较', 'v5 与 v4 比较', 20000)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[5]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1500); await shot('08-frontmatter-compare.png')
const fmCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[5]; return {titles:[...r.querySelectorAll('.evo-compare-title')].map(e=>e.textContent.trim()),md:r.querySelectorAll('.evo-md').length,noRenderCount:[...r.querySelectorAll('.evo-compare-side')].filter(s=>s.innerText.includes('这一版没有可预览的正文；请查看原文。')).length,sides:r.querySelectorAll('.evo-compare-side').length}})()`)
record('frontmatterCompare', { ok: fmCompare.sides === 2 && fmCompare.noRenderCount === 1 && fmCompare.md === 1, ...fmCompare })
await closeCompare()
// 5) malformed v6 (row 4) diff vs v5
await versionOpen(4, '与上一版比较', 'v6 与 v5 比较', 20000)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[4]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1500); await shot('09-malformed-compare.png')
const badCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[4]; return {md:r.querySelectorAll('.evo-md').length,noRenderCount:[...r.querySelectorAll('.evo-compare-side')].filter(s=>s.innerText.includes('这一版没有可预览的正文；请查看原文。')).length,sides:r.querySelectorAll('.evo-compare-side').length,yamlShown:r.querySelector('.evo-compare-scroll')?.innerText.includes('name: reading-demo')}})()`)
record('malformedCompare', { ok: badCompare.sides === 2 && badCompare.noRenderCount === 2 && badCompare.md === 0 && !badCompare.yamlShown, ...badCompare })
await closeCompare()
// 6) long A v7 (row 3) diff vs v6
await versionOpen(3, '与上一版比较', 'v7 与 v6 比较', 20000)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[3]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(2000); await shot('10-long-A-compare.png')
const longA = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[3]; const sc=r.querySelector('.evo-compare-scroll'); return {md:r.querySelectorAll('.evo-md').length,sides:r.querySelectorAll('.evo-compare-side').length,noRender:r.innerText.includes('这一版没有可预览的正文；请查看原文。'),truncWarn:[...r.querySelectorAll('.evo-reading-warn')].map(e=>e.textContent.trim()),scroll:sc?{clientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight}:null}})()`)
record('longACompare', { ok: longA.md >= 1 && longA.truncWarn.length >= 1 && longA.scroll && longA.scroll.scrollHeight > longA.scroll.clientHeight, ...longA })
await closeCompare()
// 7) long B vs long A in reading-partial (same frontmatter, both truncated, same display) => same-partial
const obsInstall = await ev(`(()=>{window.__lt=[]; try{ new PerformanceObserver(l=>window.__lt.push(...l.getEntries().map(e=>Math.round(e.duration)))).observe({entryTypes:['longtask']}); window.__ltObs=true }catch(e){ window.__ltObs=false } return window.__ltObs })()`)
await selectSkill('reading-partial'); await waitText('截断边界对照', 15000); await sleep(800); await scrollDetailTop()
await rowClick(0, '与上一版比较'); await waitFor(`!!document.querySelector('.evo-version-row .evo-diff')`, 15000); await sleep(600)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(2500); await shot('11-same-partial.png')
const samePartial = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; const sc=r.querySelector('.evo-compare-scroll'); return {note:r.innerText.includes('至少一版只显示到预览上限，两版预览相同；后文可能有差异。逐行差异请看原文，原文改动超过上限时也只显示前一部分。'),md:r.querySelectorAll('.evo-md').length,sides:r.querySelectorAll('.evo-compare-side').length,titles:[...r.querySelectorAll('.evo-compare-title')].map(e=>e.textContent.trim()),warn:[...r.querySelectorAll('.evo-reading-warn')].map(e=>e.textContent.trim()),scroll:sc?{clientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight}:null,longTasksObs:window.__ltObs}})()`)
record('samePartial', { ok: samePartial.note && samePartial.md === 1 && samePartial.sides === 1 && samePartial.titles[0].startsWith('这一版 v') && samePartial.warn.length === 1, ...samePartial })
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; r.querySelector('.evo-reading-bar').scrollIntoView({block:'start'}); return true})()`); await sleep(350)
const longBar = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[0]; const sc=r.querySelector('.evo-compare-scroll'); sc.scrollTop=sc.scrollHeight; const b=r.querySelector('.evo-reading-bar').getBoundingClientRect(); return {visible:b.top>=0&&b.bottom<=innerHeight,barTop:Math.round(b.top),barBottom:Math.round(b.bottom),scrollTop:sc.scrollTop,scrollClientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight,maxHeight:getComputedStyle(sc).maxHeight,nextRowExists:!!r.nextElementSibling}})()`)
record('longCompareScroll', { ok: longBar.visible && longBar.scrollHeight > longBar.scrollClientHeight && longBar.scrollTop > 0 && longBar.nextRowExists, ...longBar })
await closeCompare()
await selectSkill('reading-demo'); await waitText('当前版本（v10）', 15000); await sleep(800); await scrollDetailTop()
// 8) whitespace v9 (row 1) diff vs v8
await versionOpen(1, '与上一版比较', 'v9 与 v8 比较', 20000)
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[1]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='整篇对照')?.click(); return true})()`); await sleep(1800); await shot('12-empty-side-compare.png')
const wsCompare = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[1]; return {md:r.querySelectorAll('.evo-md').length,sides:r.querySelectorAll('.evo-compare-side').length,noBody:[...r.querySelectorAll('.evo-compare-side')].filter(s=>s.innerText.includes('这一版没有正文。')).length}})()`)
record('whitespaceCompare', { ok: wsCompare.sides === 2 && wsCompare.noBody === 1 && wsCompare.md === 1, ...wsCompare })
await closeCompare()
// 9) version body preview/source for row 6 (v4 metadata bodyV2)
await versionOpen(6, '查看这一版正文', '查看这一版', 15000).catch(()=>{})
await sleep(1200); const bodyOpen = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[6]; return {md:!!r.querySelector('.evo-md'),toggles:[...r.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]),closeTop:!![...r.querySelectorAll('.evo-reading-bar button')].find(b=>b.textContent.trim()==='收起正文')}})()`)
await shot('13-version-body-preview.png')
record('versionBodyPreview', { ok: bodyOpen.md && bodyOpen.toggles.length === 2 && bodyOpen.toggles[1]?.[1] === 'true' && bodyOpen.closeTop, ...bodyOpen })
await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[6]; [...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()==='原文')?.click(); return true})()`); await sleep(600)
const bodySource = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[6]; const pre=r.querySelector('.evo-codeblock'); return {preStart:pre?.textContent.slice(0,30),md:!!r.querySelector('.evo-md'),closeTop:!![...r.querySelectorAll('.evo-reading-bar button')].find(b=>b.textContent.trim()==='收起正文')}})()`)
record('versionBodySource', { ok: bodySource.preStart?.startsWith('# 发布前核对') && !bodySource.md && bodySource.closeTop, ...bodySource })
await closeBody()
// 10) version body frontmatter-only row 5
await versionOpen(5, '查看这一版正文', '查看这一版', 15000).catch(()=>{})
await sleep(1000); const bodyFm = await ev(`(()=>{const r=document.querySelectorAll('.evo-version-row')[5]; return {md:!!r.querySelector('.evo-md'),noRender:r.innerText.includes('这一版没有可预览的正文；请查看原文。'),toggle:r.querySelectorAll('.evo-reading-toggle button').length}})()`)
record('versionBodyFrontmatter', { ok: !bodyFm.md && bodyFm.noRender && bodyFm.toggle === 2, ...bodyFm })
await closeBody()
// 11) responsive 390
await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1200); await scrollDetailTop(); await sleep(500); await shot('14-narrow-800-main.png')
const narrow = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const w=document.querySelector('.evo-workbench'); if(!d) return {missing:true,innerWidth}; const r=d.getBoundingClientRect(); return {innerWidth,docScrollWidth:document.documentElement.scrollWidth,workbenchScrollWidth:w?.scrollWidth,workbenchClientWidth:w?.clientWidth,detail:{left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)},overflow:document.documentElement.scrollWidth>innerWidth+1||((w?.scrollWidth??0)>(w?.clientWidth??0)+1)}})()`)
record('narrow800', { ok: !narrow.missing && narrow.detail.right <= narrow.innerWidth && !narrow.overflow, ...narrow })
await send('Emulation.clearDeviceMetricsOverride'); await sleep(800)
// 12) dark attribute
await ev(`document.body.setAttribute('data-ds-dark-theme','')`); await sleep(800); await scrollDetailTop(); await shot('15-dark-main.png')
const dark = await ev(`(()=>{const md=document.querySelector('.evo-skill-detail .evo-md'); const p=md?.querySelector('p'); const h1=md?.querySelector('h1'); const c=getComputedStyle(p); return {dark:p?getComputedStyle(document.body).backgroundColor:null,textColor:c?.color,h1Color:h1?getComputedStyle(h1).color:null}})()`)
record('dark', { ok: !!dark.dark, ...dark })
await ev(`document.body.removeAttribute('data-ds-dark-theme')`); await sleep(500)
// 13) font size 16
await ev(`document.body.style.setProperty('--dsh-content-font-size','16px')`); await sleep(800); await shot('16-font16-main.png')
const font = await ev(`(()=>{const d=document.querySelector('.evo-skill-detail'); const md=d.querySelector('.evo-md'); const cs=(s)=>{const el=d.querySelector(s); return el?parseFloat(getComputedStyle(el).fontSize):null}; const h1=d.querySelector('.evo-md h1'); const doc=document.documentElement; const before=h1?getComputedStyle(h1).fontSize:null; return {h1:cs('.evo-md h1'),h2:cs('.evo-md h2'),title:cs('.evo-detail-title'),h1BelowTitle:(cs('.evo-md h1')??99) < (cs('.evo-detail-title')??0),overflow:doc.scrollWidth>innerWidth+1,docFont:getComputedStyle(d).fontSize}})()`)
record('font16', { ok: font.h1BelowTitle && !font.overflow, ...font })
await ev(`document.body.style.removeProperty('--dsh-content-font-size')`); await sleep(500)
// 14) summary requests/console
const opCounts = {}; for (const op of requests) opCounts[op] = (opCounts[op] || 0) + 1
record('console', { ok: evs.length === 0, errors: evs })
record('requests', { total: requests.length, counts: opCounts })
record('longTasks', { items: await ev('window.__lt || []') })
fs.writeFileSync(LAB + '\\acceptance-results.json', JSON.stringify({ at: new Date().toISOString(), results, console: evs, requests, opCounts }, null, 2))
console.log('DONE failures=' + results.filter(r=>r.ok === false).map(r=>r.name).join(','))
ws.close(); try { process.kill(chrome.pid) } catch {}
process.exit(0)
