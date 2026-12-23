import fs from 'node:fs'
import { spawn } from 'node:child_process'
const LAB = process.env.ACCEPT_LAB || 'D:\\dsh\\_lab\\reading-accept-20261223'
const SHOTS = process.env.ACCEPT_SHOTS || LAB + '\\shots-changes'
fs.mkdirSync(SHOTS, { recursive: true })
const port = Number(process.env.ACCEPT_CDP_PORT || 9417)
const HOST_PORT = process.env.ACCEPT_PORT || '3127'
const token = fs.readFileSync(LAB + '\\token.txt', 'utf8').trim()
const url = 'http://127.0.0.1:' + HOST_PORT + '/?token=' + token
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + LAB + '\\chrome-accept-changes-' + Date.now(), '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; i < 80; i++) { try { if ((await fetch('http://127.0.0.1:' + port + '/json/version')).ok) break } catch {} await sleep(500) }
const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }) })
let seq = 0; const pending = new Map(); const evs = []; const requests = []; const longtasks = []
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result) }
  else if (msg.method === 'Runtime.exceptionThrown') evs.push('EXC ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text))
  else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') evs.push('ERR ' + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '))
  else if (msg.method === 'Network.requestWillBeSent') { const r = msg.params.request; if (r.url.includes('/api/evolution/v1/')) { let op = ''; try { op = JSON.parse(r.postData || '{}').op || '' } catch {} ; requests.push(op || r.url) } }
  else if (msg.method === 'Performance.longTask') longtasks.push(Math.round(msg.params.duration))
})
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 300)); return r.result?.value }
const closeModalIfAny = async () => { const info = await ev(`(()=>{const ds=[...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].filter(e=>e.offsetParent!==null); if(!ds.length) return {found:false}; const d=ds[0]; const btns=[...d.querySelectorAll('button')]; const btn=btns.find(b=>/知道了|开始使用|关闭|继续|好的|稍后|不再|确定|Got it|Close|Continue|OK/i.test(b.textContent.trim())) || btns.find(b=>(b.getAttribute('aria-label')||'').length>0 || b.textContent.trim()==='' || b.textContent.trim()==='×') || btns[btns.length-1]; if(btn){ btn.click(); return {found:true,clicked:true,text:btn.textContent.trim().slice(0,30)} } return {found:true,clicked:false} })()`); if (info.found) await sleep(400); return info.found }
const shot = async (name) => { await sleep(250); const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(SHOTS + '\\' + name, Buffer.from(r.data, 'base64')); console.log('SHOT', name) }
const results = []; let fails = 0
const record = (name, value) => { results.push({ name, ...value }); if (!value.ok) fails += 1; console.log((value.ok ? 'PASS ' : 'FAIL ') + name + ' ' + JSON.stringify(value).slice(0, 700)) }
const waitFor = async (expr, timeout = 25000) => { const start = Date.now(); while (Date.now() - start < timeout) { try { if (await ev(expr)) return true } catch {} await sleep(250) } return false }
const waitText = (text, timeout = 30000) => waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, timeout)
const clickText = async (text, scope = 'document') => { const ok = await ev(`(()=>{const root=${scope}; const el=[...root.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(text)} || e.textContent.trim().includes(${JSON.stringify(text)})); if(!el)return false; el.click(); return true})()`); await sleep(500); return ok }
const selectSkill = async (name) => { const found = await waitFor(`[...document.querySelectorAll('button.evo-skill-row')].some(e=>e.querySelector('.evo-skill-name')?.textContent===${JSON.stringify(name)})`, 90000); if (!found) { const dbg = await ev(`({href:location.href,rows:[...document.querySelectorAll('button.evo-skill-row')].map(e=>e.querySelector('.evo-skill-name')?.textContent).slice(0,25),body:document.body.innerText.slice(0,400)})`); await shot('failure-select.png'); throw new Error('skill row not found ' + name + ' ' + JSON.stringify(dbg)) } await ev(`(()=>{const el=[...document.querySelectorAll('button.evo-skill-row')].find(e=>e.querySelector('.evo-skill-name')?.textContent===${JSON.stringify(name)}); el.click(); return true})()`); await sleep(1300) }
const rowExpr = (v) => `document.querySelectorAll('.evo-version-row')[${v}]`
const rowInfo = (v) => ev(`(()=>{const r=${rowExpr(v)}; if(!r) return null; const toggles=[...r.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')]); const cards=[...r.querySelectorAll('.evo-change-card')].map(c=>({tag:c.querySelector('.evo-change-tag')?.textContent.trim()||null,where:c.querySelector('.evo-change-where')?.textContent.trim()||null,hints:[...c.querySelectorAll('.evo-change-hint')].map(e=>e.textContent.trim()),focus:!!c.querySelector('.evo-change-focus'),focusText:c.querySelector('.evo-change-focus')?.innerText||null,old:!!c.querySelector('.evo-change-old'),new:!!c.querySelector('.evo-change-new'),details:c.querySelector('details.evo-change-before summary')?.textContent.trim()||null,plain:!!c.querySelector('.evo-change-plain'),md:!!c.querySelector('.evo-md'),text:c.innerText.slice(0,300)})); const sc=r.querySelector('.evo-changes-scroll'); return {toggles,cards,mdText:r.querySelector('.evo-md')?.innerText.slice(0,300)||null,summary:r.querySelector('.evo-change-summary')?.innerText||null,notice:r.querySelector('.evo-notice')?.textContent||null,hints:[...r.querySelectorAll('.evo-change-hint')].map(e=>e.textContent.trim()),scroll:!!sc,region:sc?{role:sc.getAttribute('role'),label:sc.getAttribute('aria-label'),tab:sc.getAttribute('tabindex'),clientHeight:sc.clientHeight,scrollHeight:sc.scrollHeight}:null,diff:!!r.querySelector('.evo-diff'),compare:!!r.querySelector('.evo-compare-scroll'),stat:[...r.querySelectorAll('.evo-tiny')].map(e=>e.textContent.trim()).join(' | '),del:r.querySelectorAll('.evo-diff .evo-del').length,add:r.querySelectorAll('.evo-diff .evo-add').length}})()`)
const openRow = async (skill, v, button, waitSelector = '.evo-reading-bar') => {
  await selectSkill(skill)
  if (!(await waitFor(`!!${rowExpr(v)}`, 15000))) { const dbg = await ev(`({title:document.querySelector('.evo-detail-title')?.textContent, rows:[...document.querySelectorAll('.evo-version-row')].map(r=>[r.querySelector('.evo-version-name')?.textContent,(r.innerText||'').slice(0,50)]), body:document.body.innerText.slice(-500), loading:[...document.querySelectorAll('[role=status]')].map(e=>e.textContent.slice(0,60))})`); await shot('failure-row.png'); throw new Error('row not found ' + skill + ' ' + v + ' ' + JSON.stringify(dbg)) }
  const clicked = await ev(`(()=>{const r=${rowExpr(v)}; const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()===${JSON.stringify(button)}); if(!b)return false; b.click(); return true})()`)
  if (!clicked) throw new Error('button not found ' + skill + ' ' + v + ' ' + button)
  await waitFor(`!!(${rowExpr(v)}?.querySelector(${JSON.stringify(waitSelector)}))`, 20000)
  await sleep(900)
}
const toggle = async (v, label) => { const ok = await ev(`(()=>{const r=${rowExpr(v)}; const b=[...r.querySelectorAll('.evo-reading-toggle button')].find(x=>x.textContent.trim()===${JSON.stringify(label)}); if(!b)return false; b.click(); return true})()`); await sleep(1000); return ok }

await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Performance.enable'); await send('Page.navigate', { url }); await sleep(4000)
// Real PerformanceObserver longtask sampling: a deliberate ~70ms calibration task proves the observer is live.
await ev(`(()=>{window.__lt=[];window.__ltError=null;try{new PerformanceObserver((l)=>{for(const e of l.getEntries()) window.__lt.push(Math.round(e.duration))}).observe({entryTypes:['longtask']});const t=performance.now();while(performance.now()-t<70){} }catch(e){window.__ltError=String(e)}return true})()`); await sleep(400)
await waitText('能力进化', 60000); await clickText('能力进化'); await sleep(1200); await waitText('技能库', 30000); await clickText('技能库'); await sleep(1200)
await waitFor(`[...document.querySelectorAll('button.evo-skill-row')].some(e=>e.querySelector('.evo-skill-name')?.textContent==='changes-edit')`, 90000)
for (let i = 0; i < 20; i++) { if (!(await closeModalIfAny())) break; await sleep(350) }
await selectSkill('changes-edit')

// 1) changes-edit: defaults, cards, modes, requests, focus/scroll/close
let rBefore = requests.length
await openRow('changes-edit', 0, '与上一版比较', '.evo-changes-scroll')
let d = await rowInfo(0)
let dReq = requests.slice(rBefore)
record('edit.default', { ok: d.toggles.map(x => x[0]).join('|') === '改动预览|两版正文|原文' && d.toggles[0]?.[1] === 'true' && d.scroll && d.region?.role === 'region' && d.region?.label === '改动预览' && d.region?.tab === '0' && dReq.filter(x => x === 'history.diff').length === 1 && dReq.filter(x => x === 'history.body').length === 0 && d.cards.length >= 4 && d.summary.includes('正文共') && d.cards.some(c => c.tag === '修改'), toggles: d.toggles, summary: d.summary, cards: d.cards.map(c => [c.tag, c.where, c.focus, c.details, c.md]), req: dReq })
const openScroll = await ev(`(()=>{const r=${rowExpr(0)}; const bar=r.querySelector('.evo-reading-bar'); const b=bar.getBoundingClientRect(); return {top:Math.round(b.top),bottom:Math.round(b.bottom),vh:innerHeight,visible:b.top>=0&&b.bottom<=innerHeight}})()`)
record('edit.scrollIntoView', { ok: openScroll.visible, ...openScroll })
await shot('01-edit-default.png')
rBefore = requests.length
await toggle(0, '两版正文'); await waitFor(`!!${rowExpr(0)}?.querySelector('.evo-compare-scroll')`, 15000); await sleep(500); await shot('02-edit-compare.png')
dReq = requests.slice(rBefore)
record('edit.compare', { ok: dReq.filter(x => x === 'history.body').length === 2 && dReq.filter(x => x === 'history.diff').length === 0 && (await rowInfo(0)).toggles[1]?.[1] === 'true', req: dReq })
rBefore = requests.length
await toggle(0, '原文'); await sleep(400)
d = await rowInfo(0); dReq = requests.slice(rBefore)
record('edit.source', { ok: d.diff && d.toggles[2]?.[1] === 'true' && dReq.length === 0, req: dReq, del: d.del, add: d.add })
rBefore = requests.length
await toggle(0, '改动预览'); await sleep(500); d = await rowInfo(0); dReq = requests.slice(rBefore)
record('edit.cacheBack', { ok: d.scroll && d.toggles[0]?.[1] === 'true' && dReq.length === 0, req: dReq })
for (let i = 0; i < 20; i++) { if (!(await closeModalIfAny())) break; await sleep(350) }
const closeInfo = await ev(`(()=>{const r=${rowExpr(0)}; const b=[...r.querySelectorAll('.evo-reading-bar button')].find(x=>x.textContent.trim()==='收起比较'); if(!b)return {clicked:false}; b.click(); return {clicked:true} })()`); await sleep(700)
const afterClose = await ev(`({active:(document.activeElement?.textContent||'').trim(), bar:!!${rowExpr(0)}?.querySelector('.evo-reading-bar')})`)
record('edit.closeFocus', { ok: closeInfo.clicked && !afterClose.bar && afterClose.active === '与上一版比较', ...afterClose })

// 2) no-title positions
await openRow('changes-notitle', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('03-notitle.png')
record('notitle.positions', { ok: d.cards.length === 2 && d.cards[0]?.where === '位置：开头' && d.cards[1]?.where === null && d.cards.every(c => c.focus), cards: d.cards.map(c => [c.tag, c.where, c.focus, c.focusText?.slice(0, 80)]) })

// 3) items: long list/code collapse, table both, focus sentence + table header
await openRow('changes-items', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('04-items.png')
const itemsLong = d.cards.filter(c => c.details === '查看改前全文').length
record('items.long', { ok: d.cards.length === 4 && itemsLong >= 2 && d.cards.some(c => c.where?.includes('表格') && c.old && c.new && !c.details) && d.cards.some(c => c.focusText?.includes('修改前') && c.focusText?.includes('修改后') && c.focusText?.includes('第二句')), cards: d.cards.map(c => [c.tag, c.where, c.details, c.old, c.new, c.focusText?.slice(0, 100)]) })

// 4) metadata matrix
await openRow('changes-meta', 6, '与上一版比较', '.evo-reading-bar'); d = await rowInfo(6)
record('meta.desc', { ok: d.summary?.includes('技能信息已更新') && d.cards.length === 1 && d.cards[0]?.text.includes('旧简介') && d.cards[0]?.text.includes('新简介') && !d.summary?.includes('其他设置'), summary: d.summary, cards: d.cards.map(c => c.text) })
await openRow('changes-meta', 5, '与上一版比较', '.evo-reading-bar'); d = await rowInfo(5)
record('meta.otherOnly', { ok: d.summary?.includes('其他设置也有更新') && !d.summary?.includes('正文') && d.cards.length === 0 && !d.scroll && d.toggles[0]?.[1] === 'true', summary: d.summary, cards: d.cards.length, scroll: d.scroll, toggles: d.toggles })
await openRow('changes-meta', 3, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(3)
record('meta.strictFailed', { ok: d.summary?.includes('格式有问题') && d.cards.length === 1 && d.cards[0]?.tag === '修改', summary: d.summary, cards: d.cards.map(c => c.tag) })
await openRow('changes-meta', 1, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(1)
record('meta.longBoundary', { ok: d.summary?.includes('技能信息已更新') && d.summary?.includes('其他设置也有更新') && d.cards.length === 3 && d.cards.filter(c => c.tag === null).length === 2 && !d.summary?.includes('技能信息较长'), summary: d.summary, cards: d.cards.map(c => c.tag) })
await openRow('changes-meta', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('05-meta-hidden.png')
record('meta.hidden', { ok: d.summary?.includes('变化在未显示的部分') && d.cards.length === 1 && d.cards[0]?.hints.some(h => h.includes('变化在未显示的部分，可到原文查看')) && !d.cards[0]?.text.includes('旧简介'), summary: d.summary, hints: d.cards[0]?.hints })

// 5) refs/math/html/inline/code/tasks
await openRow('changes-refs', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('06-refs.png')
const plainCards = d.cards.filter(c => c.plain); const mdCards = d.cards.filter(c => c.md)
record('refs.modes', { ok: plainCards.length >= 2 && plainCards.every(c => c.hints.some(h => h.includes('这一项含方括号写法或引用/脚注') && h.includes('「原文」可看原始写法') && !h.includes('「原文」查看排版'))) && mdCards.length >= 4 && d.hints.some(h => h.includes('这里含 HTML 或尖括号标签')) && mdCards.some(c => c.text.includes('dp[i][j]')) && mdCards.some(c => c.where?.includes('公式') && c.text.includes('公式')) && mdCards.some(c => c.text.includes('网站')), cards: d.cards.map(c => [c.tag, c.plain, c.md, c.hints, c.text.slice(0, 40)]), hints: d.hints })

// 6) reorder / title
await openRow('changes-reorder', 0, '与上一版比较', '.evo-reading-bar'); d = await rowInfo(0)
record('reorder.only', { ok: d.cards.length === 0 && !d.scroll && d.summary?.includes('正文只调整了内容顺序') && !d.summary?.includes('另有内容'), summary: d.summary })
await openRow('changes-title', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('07-title.png')
record('title.renameBody', { ok: d.cards.map(c => c.tag).join(',') === '删除,新增,修改' && d.cards[2]?.where === '位置：常见问题' && d.cards[0]?.where === null, summary: d.summary, cards: d.cards.map(c => [c.tag, c.where]) })
await openRow('changes-title-same', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0)
record('title.only', { ok: d.cards.length === 1 && d.cards[0]?.tag === '修改' && d.cards[0]?.where === null && d.summary?.includes('正文共 1 项变化') && !d.summary?.includes('涉及章节'), summary: d.summary, cards: d.cards.map(c => [c.tag, c.where]) })

// 7) large
await openRow('changes-large', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('08-large.png')
record('large.modified', { ok: d.cards.length === 1 && d.cards[0]?.hints.some(h => h.includes('这一项较长，这里没有展开全文')) && d.cards[0]?.focus && !d.cards[0]?.old && !d.cards[0]?.new && !d.cards[0]?.plain, card: d.cards[0] })
await openRow('changes-large-add', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0)
record('large.added', { ok: d.cards.length === 1 && d.cards[0]?.tag === '新增' && d.cards[0]?.hints.some(h => h.includes('这一项较长')) && (d.cards[0]?.focusText || '').startsWith('改后') && !(d.cards[0]?.focusText || '').includes('改前') && (d.cards[0]?.text.includes('丙丙丙')), card: d.cards[0]?.text.slice(0, 80), focusText: d.cards[0]?.focusText?.slice(0, 30) })
await openRow('changes-large-del', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0)
record('large.removed', { ok: d.cards.length === 1 && d.cards[0]?.tag === '删除' && d.cards[0]?.hints.some(h => h.includes('这一项较长')) && d.cards[0]?.text.includes('丁丁丁'), card: d.cards[0]?.text.slice(0, 80) })

// 8) fallback too-large (huge) and many truncation
await openRow('changes-huge', 0, '与上一版比较', '.evo-diff'); d = await rowInfo(0); await shot('09-huge-fallback.png')
record('huge.fallback', { ok: d.toggles.map(x => x[0]).join('|') === '两版正文|原文' && d.toggles[1]?.[1] === 'true' && d.notice?.includes('这里无法显示改动预览') && d.diff && !d.scroll, toggles: d.toggles, notice: d.notice, stat: d.stat?.slice(0, 80) })
await openRow('changes-many', 0, '与上一版比较', '.evo-changes-scroll'); d = await rowInfo(0); await shot('10-many.png')
record('many.truncated', { ok: d.cards.length === 20 && d.summary?.includes('正文共 25 项变化，当前显示前 20 项') && d.region && d.region.scrollHeight > d.region.clientHeight && !d.summary?.includes('新增 25'), summary: d.summary, cards: d.cards.length, region: d.region })

// 9) first version: long frontmatter render default new; empty first noBody
await openRow('changes-fm-long', 0, '查看整篇新增', '.evo-compare-side'); await waitFor(`!!${rowExpr(0)}?.querySelector('.evo-md')`, 20000); await sleep(800); d = await rowInfo(0); await shot('11-first-long-fm.png')
record('first.longFrontmatter', { ok: d.toggles.map(x => x[0]).join('|') === '整篇新增|原文' && d.toggles[0]?.[1] === 'true' && d.compare && d.cards.length === 0 && d.stat.includes('开头的技能信息请看原文') && (d.mdText || '').includes('长开头正文'), toggles: d.toggles, stat: d.stat?.slice(0, 160), mdText: d.mdText?.slice(0, 60) })
const rBeforeFirstSrc = requests.length
await toggle(0, '原文'); await sleep(500); d = await rowInfo(0)
record('first.source', { ok: d.diff && d.toggles[1]?.[1] === 'true' && d.stat.includes('这是第一版') && d.add > 0 && requests.length - rBeforeFirstSrc === 0, stat: d.stat }); await shot('12-first-source.png')
await openRow('changes-empty-first', 0, '查看整篇新增', '.evo-reading-bar'); d = await rowInfo(0)
const fmOnlyBefore = { toggles: d.toggles, stat: d.stat, diff: d.diff }
await toggle(0, '整篇新增'); await sleep(500); const fmOnlyAfter = await ev(`(()=>{const r=${rowExpr(0)}; return {text:r.innerText.includes('这一版没有可预览的正文；请查看原文。'), md:!!r.querySelector('.evo-md'), toggles:[...r.querySelectorAll('.evo-reading-toggle button')].map(b=>[b.textContent.trim(),b.getAttribute('aria-pressed')])}})()`)
record('first.frontmatterOnly', { ok: d.toggles.map(x => x[0]).join('|') === '整篇新增|原文' && d.toggles[1]?.[1] === 'true' && d.diff && d.stat.includes('这是第一版') && fmOnlyAfter.text && !fmOnlyAfter.md, before: fmOnlyBefore, after: fmOnlyAfter })

// 10) 800 width + dark, then 390 smoke; console errors; longtasks summary
await selectSkill('changes-edit'); await openRow('changes-edit', 0, '与上一版比较', '.evo-changes-scroll'); await shot('13-edit-1440.png')
await send('Emulation.setDeviceMetricsOverride', { width: 800, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(500); await shot('14-edit-800.png')
const w800 = await ev(`({sw:document.documentElement.scrollWidth, iw:innerWidth})`)
record('width800', { ok: w800.sw <= w800.iw + 1, ...w800 })
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); await sleep(600); await shot('15-edit-390.png')
const w390 = await ev(`({sw:document.documentElement.scrollWidth, iw:innerWidth, card:document.querySelector('.evo-change-card')?.getBoundingClientRect().width})`)
record('width390', { ok: w390.sw <= w390.iw + 1, ...w390 })
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(400)

record('console', { ok: evs.length === 0, errors: evs })
const lt = await ev(`({tasks:window.__lt||[],error:window.__ltError||null})`)
record('longtasks', { ok: lt.error === null && lt.tasks.length >= 1 && lt.tasks.filter(x => x > 200).length === 0, tasks: lt.tasks, max: Math.max(0, ...lt.tasks), calibration: 70, over200: lt.tasks.filter(x => x > 200).length, observer: lt.error === null })
fs.writeFileSync(LAB + '\\changes-acceptance-results.json', JSON.stringify({ at: new Date().toISOString(), fails, total: results.length, results, requests: requests.length }, null, 2))
console.log('SUMMARY', JSON.stringify({ total: results.length, fails, requests: requests.length }))
ws.close(); chrome.kill()
process.exit(fails === 0 ? 0 : 1)
