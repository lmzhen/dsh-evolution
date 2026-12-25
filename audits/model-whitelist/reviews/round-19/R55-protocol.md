# R55 · 协议/可落地性透镜 · v20 独立评审（第十九轮）

- 评审对象：`MODEL-WHITELIST-DESIGN.v20.md`（sha256 `79cf1e089742ef22169e1a27a5b8a8b22e6baff32fa00bd95c13b78b86a48e3a`，本地 `Get-FileHash` 一致）；`COPY-DECK.md`（sha256 `0bef6503d5dbb4c66524766bc4ede56610042c4537ded7ddd2cce66f2f7108c6`，一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（已核）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（已核）；`D:\dsh\_lab\rc5-source\node_modules\typescript\lib\typescript.js` 存在（已核）。
- 方法：只读审查；逐条对照 v20 正文/矩阵/预算与仓库源码、rc5 源码；运行 `node packages\scripts\verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`（只读，当前基线 PASS）。未改任何文件、未实现、未跑宿主/浏览器/安装、未做故障注入，未引用他人结论。文中 `v20:NN` 指设计稿行号；源码路径相对 `packages/evolution/src/`；rc5 路径相对其仓库根。

## Verdict

**changes-required**（无高；6 个中阻塞，均有 `path:line` 实锤或按字面实现的必然行为偏差；其余为低/需验证）。不是「文案小瑕疵」：M1/M2 是上一轮点名的矩阵/正文仍互相矛盾，M3 是白名单安全边界的 fail-open 缺口，M4/M5 是照稿实现无法通过 TS 或会改默认 off 行为的协议缺口，M6 是验收门与设计目标互相冲突。各条均给出最小修正。

## 高（阻塞）

无。

## 中（阻塞）

### M1 实锤 · 非 completed×readError：矩阵 193 仍未限定 completed，与 I2/§3.2/矩阵 205 相反

- v20:26（I2）与 v20:84–85（§3.2）：audited 且 `reasonKind!=='completed'` 在 `readWhitelist` 之前直接原 `review.turnEnd`（不读白名单/settings、不写诊断、不看前台）；`readError` skip 只发生在 completed 前台。
- v20:205（矩阵）已补「非前台×非 completed=原 turnEnd；非审计×非 completed=顶部静默无 turnEnd；非前台×completed=静默无 turnEnd」。
- 但 v20:193 仍是「全键 config 读错（readError）｜前台：read-error skip；不读 settings；不调 turnEnd；诊断；……非前台：静默」，**通篇没有 completed 限定**。矩阵 193 与 205 在「非 completed（前台或非前台）且 readError」上给出相反结论：原 turnEnd（会结算 notice/pending debt/aborted、不写白名单诊断）vs skip+诊断（不调 turnEnd）。这正是 R52 M1 指出的原冲突点；v20 只改了 205，未改 193，而矩阵自称「最终；与正文一致」。
- 影响：G0-13 的 notice/pending debt/aborted 断言、G0-14 非前台矩阵、以及 `review.model-whitelist-skip` 诊断期望值，取决于实现者选 193 还是 205。I2 已明确，但验收稿本身仍二义。
- **最小修正**：v20:193 两个分支都加限定：`completed 前台：read-error skip；…；completed 非前台：静默`，并加一句「非 completed 轮不读白名单，走矩阵 205 的原 turnEnd，不记 read-error 诊断」；G0-13 增加 `aborted/error × readError` 两断言（前台/非前台均只调原 turnEnd、无白名单诊断）。

### M2 实锤 · 未审计会话是否 observe：§3.2 说「不 observe」，矩阵 217 说「已 observe，turn-end 后 discard」

- v20:78：「所有 **audited** 会话……映射并喂 domain `observe(ev)`；**未审计会话不 claim/不 observe（保持现状；notice claim 仅 audited）**」。
- v20:217（矩阵）：「未审计会话（audit=false；如 chat preset 未暴露工具）｜静默：不触发、不记诊断、不调 turnEnd；**routeTracker 已 observe，turn-end 后 discard 清累加器/路由**」。
- v20:81 / v20:26 又要求 `deliverCompletedTurn` 第一行 `if(!deps.audited(sessionId)){ deps.discard(sessionId); return }`，这只有在「未审计也进入 deliver」时才有意义；若 rows 在 observe 前就按 audited 早退（现网行为，`rows/review.ts:175`），`discard` 永远不会被调用。两种实现分别是「未审计也累计每条 user/assistant/tool 消息（受 TTL/cap 限制）并在 turn-end 合成 TurnState 后丢弃」与「未审计完全不进 pipeline」，内存占用、`peek/observe` 调用次数、G0-13/14 断言都不同。
- R52 L2b 当时要求「明确二选一」；v20 正文选了「不 observe」，矩阵仍留着旧事实句，属于未收口。
- **最小修正**（推荐保持现网行为）：rows 在 `normalizeSessionFeedEvent` 后、`observe` 前先 `sessionAudited` 早退；未审计不 observe、不调用 deliver、不 claim；矩阵 217 改为「未 observe、未累计、未 claim」；`deliverCompletedTurn` 顶部 audited 检查保留为纯函数防御/单测边界并注明「生产 listener 已在 observe 前早退；此检查仅防直接调用」。G0-14 断言未审计会话 `observe` 调用数=0。若坚持全体 observe，则改 v20:78 并把 notice claim 放到 observe 之后、明确未审计也进 deliver/discard 的顺序。

### M3 实锤（规范缺口；可达性需 G0-2 实测）· 混合轮中「一条合法白名单 route + 一条缺失/非法 route」会被判 allow，违反 I2

- v20:26（I2）：`allow` 要求「所有 assistant 路由非空且在白名单」；v20:80 第 7 步只检查 `started!==true || routes空 || !last → model-unknown`；v20:78 只写「route 由 domain 从 assistant `raw.source` 解析 valid model route，**缺失/非法→started=true 但 routes 空→model-unknown**」；v20:89 的 `TurnState` 只有 `routes: ModelRoute[]; last?: ModelRoute`，没有「本轮出现过未知路由」的粘性标记。
- 按字面实现（非法 source 不 push，routes 仍收集后续/既有合法项），一个 two-step 轮：step1 `{provider:P, model:M}`（M∈白名单），step2 source 缺失/非法 → `routes=[{P,M}]`、`last={P,M}`、`started=true`，evaluate 第 7 步通过、第 8 步命中 → `{allow, pinned:last}`。这既违反 I2「所有 assistant 路由非空且在白名单」，也违反「绝不把未知当命中」；即使实现者选择「非法清空 routes」，下一条合法 assistant 仍可能重新入列，除非把空锁死。`source` 在正常 rc5 路径恒有（`core/session/src/types.ts` assistant/message → `message.source`，R52 已核），但 G0-2 明列「assistant source/失败重试/混合/轮中加载」的缺失源探针，不能靠「正常不会出现」放行。
- **最小修正**：`TurnState` 增加 `routeUnknown:boolean`（turn-start 初始化 false；任一 assistant `raw.source` 非法即置 true，之后不因合法消息清零；`routes/last` 仍记录合法项用于诊断）；evaluate 第 7 步改为 `started!==true || routeUnknown || routes空 || !last → model-unknown`；I2 补「任一 assistant 路由缺失/非法→整轮 model-unknown」；G0-2 增加「合法白名单 + 缺失 source」与「缺失 source + 合法白名单」两个顺序的跳过断言。

### M4 实锤 · auto/aux 的 reader 注入签名未闭合：deps/入参没有 reader，正文却调用 `readWhitelist(reader)`

- v20:64 要求 auto/aux 两处「一律传该 reader」；v20:81 的 `auto-delivery` deps 是 `{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery, audited, discard}`，**没有 reader**；正文 v20:83/84/88 却写 `snapshot=readWhitelist(reader)`、`turnEnd 后重新 readWhitelist(reader)`。
- v20:92–93 的 aux 同样：`createAuxQueue` deps 只列 `readWhitelist`（「闭包」），`deliverAuxReview({…, readWhitelist})` 入参也只列 `readWhitelist`，正文却写 `snapshot=readWhitelist(reader)`（「reader 来自 `createWhitelistReader(ctx,config)`」）。
- 后果：若 deps.readWhitelist 是纯函数 `readWhitelist(reader)`，缺 `reader`（TS 必报缺参/运行期 `reader` undefined）；若 deps.readWhitelist 是零参闭包 `() => readWhitelist(reader)`，正文传给它的 `reader` 参数在 TS 是「Expected 0 arguments, but got 1」；若写成 `(reader) => …` 又必须有第二个 deps 字段。四调用点里的 auto/aux 两处无法照稿通过 tsc。`rows/runtime` 写门（v20:99 `readWhitelist(createWhitelistReader(ctx,config))`）与 `rows/curator-wiring`（v20:111）是自洽的。
- **最小修正**（任选并全稿统一，推荐 A）：A) rows 在装配处建 `const reader = createWhitelistReader(ctx, host.config)`，deps/入参显式加 `reader: WhitelistReader`，与纯 `readWhitelist` 一起注入；正文的 `readWhitelist(reader)` 不变（只把 deps 补齐）。B) deps/入参的 `readWhitelist` 定义为零参 `() => WhitelistSnapshot`（rows 侧 `() => readWhitelist(createWhitelistReader(ctx, host.config))`），正文全部改成 `readWhitelist()`，删掉「reader 来自…」的歧义。G0-13 的 turnEnd 后重读 TOCTOU 用同一闭合方式。

### M5 实锤（规范缺项；按字面实现会改默认 off 的复核节奏）· turn pipeline 事件清单没有写 `memorySignal/skillSignal` 的生成

- 现网 `rows/review.ts:207-210`：`tool-call` 的 `name==='memory'` 置 `memorySignal=true`，`name==='skill_manage'||'skill'` 置 `skillSignal=true`；`rows/review.ts:131-143` 将两个标志随 `signals` 传给 `review.turnEnd`。`domain/review/model.ts:241-249` 的 `advanceReview` 用它们决定 `turnsSinceMemory/turnsSinceSkill` 的推进（有信号 +1；否则 +max(1,toolCalls)），直接影响复审何时到期；`substantive` 也依赖 `toolCalls/userChars/assistantChars`。
- v20:78 的事件处理清单只写「assistant→source 解析、chars；tool→push 证据、toolCalls；user→chars+message」，v20:89 的 `TurnState` 只声明有 `signals: TurnSignals`。**全文没有一句说 tool-call 要按 name 置两个信号位**，也没说 user/assistant 字数累加到 `signals.userChars/assistantChars`。按字面实现（signals 初值 false，只加 toolCalls/chars）时，`advanceReview` 会按 toolCalls 推进而不是按信号 +1，auto-review 触发点相对现网变化——而该 pipeline 是 off/on 共用的，**默认关闭模式也会变**，违反 I1「关闭无副作用」。
- 现有 G0-13 只承诺「深等现网 `TurnAccumulator.messages`」，不会发现 signals 差异；`TurnState` 深等目前只隐含在「turn/reasonKind/messages/signals 由 pipeline 提供」。
- **最小修正**：v20:78 事件清单补一句「tool-call→`toolCalls+=1`；`evidence.name==='memory'`→`memorySignal=true`；`evidence.name==='skill_manage'||'skill'`→`skillSignal=true`；user/assistant→`userChars/assistantChars += messageTextChars(raw)`」；v20:231 G0-13 改为「同一 token 序列经新 pipeline 与现网 `rows/review.ts:185-214` 累加器产出**整份 `TurnState`（turn/routes/last/messages/signals）深等**，fixture 至少含 user、assistant、memory、skill_manage、tool-result」，并在 off 用例断言与旧行为一致。

### M6 中（验收门冲突）· rows 目标一处 ≤1470、一处 ≤1490，且 G0-10 与 §4 互相引用错位

- v20:55：「目标 ≤1470、硬 1500；超 1470 迁 runDeep 14/停下 DCR」。
- v20:89：「目标 ≤1490：>1490 把 gate 构造部分移入 domain gate helper 省 10–15，或停下 DCR；硬 1500」。
- v20:225：「目标 ≤1490：>1490 把 gate 构造移入 domain gate helper……**G0-10 rows≤1490/硬1500**」。
- v20:231（G0-10 实际条款）：「**rows≤1470（硬 1500）**」。
- 即 §4 声称 G0-10 是 ≤1490，而 G0-10 正文写 ≤1470；§2 也写 ≤1470，且「超 1470 迁 runDeep」与「>1490 移 gate」是两套不同的动作。实施后若落在 1475–1490（按 §4 是达标），G0-10 会判失败；作者自己的「>1490 才处理」也永远不会触发 G0-10 的 1470 门。验收门必须是唯一阈值。
- **最小修正**：二选一并全局一致：推荐把 §2:55 与 G0-10:231 统一为「目标 ≤1490、硬 1500；>1490 移 gate 构造或停下 DCR」（同步删「超 1470 迁 runDeep」或明确它是更早的预警动作而非门）；若坚持「≤1470」，则 §4:225 改为 ≤1470、G0-10 引用同步、并把「>1470」的强制动作（迁 runDeep 14 后再接线）写死，且预算公式按 ≤1470 重算（见 L4）。

## 低（不阻塞，建议同稿修）

- **L1 实锤 · `claimed.turn` 是未定义项**：v20:78 `turn=pipeline.peek(sessionId)?.turn ?? (claimed.turn ?? 0)` 中的 `claimed` 全文未定义。若指 `noticeEvent` 入参 `{kind:'claimed',message,turn}` 则自引用；若指 `NoticeMessage`（`domain/review/model.ts:114-118`、`domain/review/service.ts:299`）则没有 `turn` 字段，tsc 报属性不存在。最小修正：`const turn = pipeline.peek(sessionId)?.turn ?? 0; review.noticeEvent(sessionId, {kind:'claimed', message: notice, turn})`。语义上 peek 在 turn-start 后可得 N，fallback 0 与 N 对 `noticeAfter` 解窗等价（`model.ts:138`、`service.ts:342`），故不阻塞。
- **L2 实锤（R52 L7 未收口）· `injectNotice`/`notice-inject.ts` 契约仍未写**：现网 `rows/review.ts:150-169` 一次完成「`agent.inject({id,role:'user',content,source})` → `review.noticeEvent(sessionId,{kind:'inserted',message:{id,source}})`（不 await）→ 返回/上报 delivered → 调用方 `ackDelivery(sessionId,plan,delivered)`」。v20:81/89 只列 `injectNotice`、`ackDelivery`、`notice-inject.ts 20–25`，未写谁记 `inserted`、谁 ack、是否恰好一次。若搬家丢掉 `inserted`，inject notice 窗口（`notice.turn=null`）不入账，legacy off 的 inject 行为会静默回归。建议在 §3.2 写：「`injectNotice(sessionId, plan)` 构造与现网同形消息、`agent.inject` 成功才记 `inserted`、返回 boolean；`ackDelivery` 仍由 deliver 在 inject 后恰好调一次；domain 不 get('agents')」。G0-13 增加 inserted+ack 次数断言。
- **L3 实锤 · `raw` 映射与回退值未写死**：`TurnFeedEvent` 的 user/assistant 只有 `raw:unknown`。按现网 `rows/review.ts:193-202` 与 rc5 事件结构（`core/session/src/types.ts`：`user/message` 是 `UserMessage`、`assistant/message` 是 `{turn,step,message}`，source 在 `message.source`），必须是 user `raw=data`、assistant `raw=data.message`（否则 `raw.source` 取不到 → 整轮 model-unknown）；tool-call 需保留 `id: data.id ?? data.callId`（rc5 只有 `callId`，`types.ts` tool/call）与 `arguments: data.arguments ?? data.input ?? data.args`（`rows/review.ts:207`）；turn-end 的 `reasonKind` 在 `data.reason.kind` 非字符串时回退 `'completed'`（`rows/review.ts:220`）。建议一句话写入 §3.2，并让 G0-13 的深等覆盖这些回退。
- **L4 · rows/platform 预算算式仍有两套旧账（R52 L6/L8 未完全清理）**：
  - v20:55 仍保留「rows ≈1395 + 其他 46–73 ≈ **1441–1468**（若 rows/review 取 140 → 1478，必须先迁 runDeep 14 再接线）」，与 v20:225 的「1265 + 140..160 + 46..73 = **1451–1498**」并存；当前 rows 实测 1492、`rows/review.ts` 非空 227 → 1265 为准，§2 的 1395/1441–1468 是旧口径（R52 L6 已要求删）。
  - §4 的「其他 46–73」未把新增 `rows/curator-wiring.ts` 34–43 说清：按稿列增量（curator-wiring 34–43 + row-kit 12–18 + runtime 9–12 + merge 0–3 = 55–76，未计 curator.ts 可能的缩减），rows ≈ 1265 + (140..160) + (55..76) = **1460–1501**，不是 1451–1498。上界 1501 已超硬 1500 1 行；即使按缓解省 10–15，最坏仍 1486–1491，低省幅下 1491 也超「≤1490」1 行。建议把每一项列全（单列 curator-wiring、curator.ts 增减），以 AST 实测为准，并把「>目标即迁移」的触发点与 M6 统一；实测前不要把区间当硬声明。
  - v20:225 的 platform 分量相加为低 35+17+15+5+3−22+2−4 = **+51→3942**、高 50+20+25+8+6−22+4−4 = **+87→3978**，稿写 +55–91→3946–3982（两端各多 4）；上限 3982 仍 <4000，故只列低。另「>3982 撤 view-degrade 省 8–10」与分量不闭合（17–20 行只省约 15–18 行含搬运，具体以 AST 为准）。
  - 已核当前基线：`verify-budget` PASS，rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、fn.ge80 29/30、maxFile 598/600、scripts 7404/8000；`rows/review.ts` 非空 227；`rows/runtime.ts` apply 非空 108（rows 文件豁免 over100，applyRowMax 200，可容纳 +9–12；但 fn.ge80 不新增需把 `turn-pipeline`/`auto-delivery`/controller 拆成 <80 的函数）。
- **L5 · `draft !== savedValid` 与 `savedValid` 未定义**：v20:149/:159 用数组 `!==` 判定 `selectionChanged`，但 `draft` 打开时来自 `whitelistView.models`、`savedValid` 未定义来源；若 `savedValid` 是每次从 view 重新计算/复制的数组，引用总不相等，面板一开就 `selectionChanged=true`、保存可点、reset 被禁。需按规范化 `routeKey` 序列做值比较（明确是否保序），并定义 `savedValid = 合法已保存子集（按 routeKey 保序去重）`。除此之外 reset 谓词六条自洽：`panelOpen=false` 可 reset；`panelOpen&&invalidCount>0&&draft===savedValid` 可 reset；`busy` 或 `selectionChanged` 禁；`dirty=panelOpen&&(selectionChanged||invalidCount>0)` 的折叠/切换/Esc 守卫与「仅 busy 或 selectionChanged 禁 reset」不矛盾；`SettingsField.tsx:54,64,71` 的每字段 reset 走 `SettingsPage`→`resetFieldAction`（`settings-ops.ts:29-41`），可在该动作对 review 行同步拦截并 alert，可行。
- **L6 · aux `push` 仍漏 sessionId（R52 L9 重复）**：v20:92 写 `push(plan,turn,messages,model?)`，现网 `domain/review/aux-queue.ts:20,58` 是 `push(sessionId, plan, turn, messages)`；v20:81 缩写 `auxQueue.push(..., model:pinned)`。实施时保留 `sessionId` 首参。
- **L7 · `sweep(now)`/可控时钟未定义**：`TurnAccumulatorStore`（`turn-accumulator-store.ts:1-35`）用 `Date.now()`，TTL 30min、cap 1024；`createTurnPipeline(deps?)` 的 deps 未列 `now`，`observe(ev)` 也不带 now。G0-13 要注入 `now` 验 TTL/cap 必须让 `sweep(now)` 与 observe 内部剪枝使用同一注入时钟（或明确 `sweep(now)` 只用传入 now、observe 用 `deps.now()`），否则测试无法确定性构造 30min 过期；建议把常量写成 30min/1024 并随 G0-13 记录。
- **L8 · 文案/表内小口径**：矩阵 205 的「非前台×非 completed=原 turnEnd」与 193 的冲突已列 M1；其余矩阵行（200/201/202/203/204/206/217 的其余部分）与正文一致。`rows/curator.ts` apply 当前非空 74 行，移出 model/gate 后仍在 <80 内可行；`curator-wiring.ts` 34–43 的闭包/两服务/端口/write 注入在单文件内偏紧但可拆 domain helper。`rows/merge.ts` 0–3 行仅换调用方，可行。

## 需验证（未在本轮实测，不作为通过依据）

- 未运行 G0-1..15、未做故障注入、未启动宿主/浏览器/CLI、未跑 tests；readWhitelist 的五场景、`readError` 注入、prepend 注册/后注册 ask、ALS 并发/嵌套、`createReviewPorts` 第 4 参、`review.run({modelRoute})`、`curator.view` report 降级、curator 自动 tick 真实 timer、`condense` 薄壳、`viewStatus` 四态、reset 修复态、8 语/390/暗色/读屏、真实模型均未验。
- 预算的「新增后」数字均为按 v20 行范围的算术，不是 AST 实测；仅当前基线经 `verify-budget` 实跑 PASS。M6/L4 修正后必须以 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑。
- rc5 事件形状只做源码阅读（`core/session/src/types.ts` 事件映射、`agent-loop/src/agent.ts:548-575` 的 source 写入、`core/agent/src/model-selection.ts` 投影），未在宿主回放；`session.header?.origin`/`isJobChildSession` 的路径与 `ctx.on(..., {prepend:true})` 的 rc5 运行时语义沿用 R52 的源码核对，未在本轮重跑真机。
- 本轮未读 `COPY-DECK.md` 正文（仅核 hash）；文案/8 语/无障碍细节由其他透镜裁。M3 的「混合缺失源」是否在真实 rc5 可触发属 G0-2 要回答的真机问题；无论可达性如何，规范必须 fail-closed。

## 替代/更优解（可选）

1. **单一事实表**（M1/M2/M5）：把「事件 × 审计 × 前台 × completed × readError × mode」做成一张 8–10 行的决策表（`deliverPlan` 纯函数），I2、§3.2、矩阵、G0 都从该表引用/生成；删除重复的绝对句。这样不会出现 193/205、78/217 这种「改一处漏一处」。
2. **TurnState 完整性**（M3/M5）：`TurnState` 加 `routeUnknown:boolean` 与 `invalidReason?:string`；domain 抽出与现网等价的 `accumulateTurn` 纯函数（含 signals）供 pipeline 调用；G0-13 对「固定事件序列」同时跑旧 `TurnAccumulator`（测试内保留参考实现）与新 pipeline 做整对象深等，而不只比 messages。这比逐句补丁更抗回归，可与 `turn-pipeline.ts` 同文件 <80 拆分。
3. **reader 依赖显式化**（M4）：`createWhitelistReader(ctx, port)` 产出的 `WhitelistReader` 是不可变值对象；auto/aux/写门/curator 四处统一以 `reader` 为参数注入，纯 `readWhitelist(reader)` 只在 domain 内直接调用；不把「闭包」与「函数」混在同一名字上。这样 G0-9 的三探针（entries 不含/含保留配置但 inactive/active）只需对同一个 reader 断言。
4. **预算作为可执行断言**（M6/L4）：把「新增文件预计行数」改为提交后 `verify-budget` 实测报告，目标阈值只保留一个；在切片提交说明里贴 AST 输出（rows/platform/domain/fn.ge80 各文件增量），而不是多个估算区间。`rows/review.ts` 若 >160，优先迁 `runDeep`（14 行）与 `injectNotice` 的 inject 回调，别动 `review.view` 的语义。
5. **curator 展示同源读取器**：`curatorSkipMessage(reportOrView)` 统一读 `run().message`/`report.llm.message`/`curator.view.llm.message`/ResultCard；`curator run` 已通过 `formatResult(value)` 自动显示 `message`（`commands.ts:142-148,304`），只有 `curator report`（`:310`）需显式取 `report.report.llm?.message` 非空则输出白话、否则保持 envelope；`formatResult` 不动。与 v20 一致，建议按此落地。

## 仍成立（对上一轮修复的独立复核，仅限本透镜已核项）

- **顺序 A 正文已自洽**：v20:26/84–85/205 一致——audited 检查最先；非 completed 在 `readWhitelist` 前原 `turnEnd`；off 先于非前台；completed 非前台静默；completed 前台 readError→skip（不读 settings、不调 turnEnd）；`review-settings-error` 只在 settings 抛错；`off-by-switch` 独立走原 `turnEnd`；`evaluateDelivery` 顺序 `audited→off→foreground→readError→disabled→inject→state/route` 与 prose 一致；未审计×off 是顶部 skip 非 legacy；非前台×completed×readError 静默无诊断；非 completed×readError 按 prose 为原 turnEnd（唯矩阵 193 仍冲突，见 M1）。
- **证据形状已按 R52 M2 修正**：v20:78 的 `tool-call → {role:'tool-call', name, id?, arguments}`、`tool-result → {role:'tool-result', data}` 与现网 `rows/review.ts:207,214` 一致（`id: data.id ?? data.callId`；`arguments: data.arguments ?? data.input ?? data.args`），`parentText`（`platform/review-aux.ts:30-31`）只识别这两种 role，无需改；`tool-result` 的 `data` 是整条归一化事件 data（`tool-events.ts:407-422`），`parentText` 会 `JSON.stringify(data)`，与现网一致。G0-13 深等 messages + 边界渲染（`[tool-call …]`/`[tool-result]`）方向正确。
- **事件/轮次来源可构造**：rc5 `turn/start {turn}`、`turn/end {turn, reason:{kind}}`；`user/message` 是 `UserMessage`（无 turn）；`assistant/message` 是 `{turn,step,message}`，`message.source` 为 model provider/model；`tool/call` 有 `callId/name/arguments`；因此「turn 只由 turn-start[/turn-end] 提供」、`peek` 供 notice claim、无态 turn-end 合成 `started:false,routes:[],turn,messages:[],signals:默认` 都可构造。`TurnAccumulatorStore` 的 TTL 30min/cap 1024 可复用（时钟注入见 L7）。
- **reader 直包 ConfigPort 是必要且正确**：`liveConfigPort(configEditor).get` 对缺行/缺键返回 undefined、只有 `entries()` 抛（`rows/row-kit.ts:93-132`）；`rows/runtime.ts:50` 的 `config` 正是该 ConfigPort；`createWhitelistReader(ctx,config)` 的 `get: key=>port.get(key)` 可直接读 `review.modelWhitelistMode/review.modelWhitelist`，active 但 review 行缺配置→off；`isReviewActive` 用 `safeGet(ctx)('evolutionReview')!==undefined` 惰性可行；`rows/runtime` 在 attach 时 review 行尚未 provide，必须保持惰性（v20 已写「惰性」）。写门/curator gate 传同一 reader 的方向正确（签名缺口见 M4）。
- **inactive/旧缓存与 wire 形状可落地**：`Failure` 有 `code?:string`（`client/core/errors.ts:14-21`），`SERVICE_UNAVAILABLE` 经 envelope 可带 code；`transport.ts:137` 的 `unmounted → kind:'notFound'`、无 code，可判 inactive；`QueryClient.fail` 在有旧数据时保留 `status:'ready',data:旧,refreshFailure`（`client/core/query.ts:116-120`）；`ReviewViewData/CuratorViewData` 现形（`shared/contract.ts:103-104`）与 v20 的 `view` 判别式/`feedbackDegraded` 扩展相容；`safeReviewView` 包整个 `review.view()`、rows 再包 whitelist、`routes.ts:233` overview 读 `.findings` 在 degraded 时自然得 null，方向可行。
- **curator skip 落点全部存在**：`#nominate` 在 `run()` 的 `settings.llmReview` 内调用（`domain/curator/service.ts:365-388`）；`#nominate` 的 `model.complete` 在 try/catch（`:299-321`）；`run().message` 固定计数句在 `:414`，可改 skip message；`report(reportRunId?)` 已支持传参（`:268-282`）；`report.llm` 现 union 只有 `off|ran|unavailable`（`domain/curator/report.ts:100`），需扩 `skipped/code/message`；`runCuratorPass` 原样把 llm 入 report（`run.ts:244`），`summaryOf` 只看计数（`:139-141`）；`reportRunId` 可选、`status()` 展开（`service.ts:161-166`），空串 `report('')` 返回 null，与 v20「undefined/'' 视为无报告」一致；`normalizeCurator`（`client/models/curator.ts:36-51`）当前不透传 llm/reportDegraded、`ResultCard`（`Curator.tsx:45-71`）当前不显示 message，v20 已列入改动；`commands.ts:304` 的 `curator run` 已走 `formatResult(value)` 自动显示 `run().message`，`:310` 的 `report` 需按 v20 显式取 `report.report.llm?.message` 白话（`formatResult` 只在非 skip 使用），可行。`curatorResult` 对 `{ok:false}` 仍走失败映射，skip 返回 `{ok:true,message}` 不受影响。
- **condense 薄壳与 gate 可落地**：现 `commands.ts:402-428` 直接建端口/读 doc/读 maxTokens/complete/write；新 `CondenseService` 的顺序 available→fsSettings→readDoc→gate→legacy/route/deny 可构造（注意相比现网把 fsSettings 提到 readDoc 前，属于显式顺序变更；全键故障沿用既有失败）。`rows/curator` 同 row 提供 `evolutionCurator`/`evolutionCondense`、写端口由行装配（SkillWriteService 可新建于 rows，如 review 行新建其他服务）可行；`merge-aux` 显式 `readGovernanceRoute` 放既有 try 内、`rows/merge` 只换调用方可行。
- **reset 机制**：`SettingsField` 的每字段 reset 确实经 `onReset`→`SettingsPage`→`resetFieldAction`（`SettingsField.tsx:54,64,71`、`SettingsPage.tsx:65-80`、`settings-ops.ts:29-41`），拦截 review 行 reset 的落点存在；`SettingsCard` 的 `writable`/busy 已控制按钮 disabled，`SettingsPage` 当前不读 `q.review`，新增 controller 后可用 `viewStatus/readError/degraded` 决定是否冻结/拦截；inactive 不冻结与 active-error 固定句可区分。
- **默认关闭与范围**：空列表阻止开启（`evaluateEnable` count===0→empty）、写门只拦 memory/skill_manage 写（`SKILL_ACTIONS` 14 项只读 3 项：inspect/list/review；`feedback/pin/unpin/extract` 归写）、`skill_search` 不在受管名单、`ModelRoute` 放 shared、platform 不 import domain、curator 四入口共用 gate、merge 不管、诊断 200 条环形不持久——与本透镜核过的源码无冲突。
- **当前基线**：`verify-budget` 实跑 PASS（rows 1492、platform 3891、domain 18928、shared 2659、client 8192、fn.ge80 29/30、maxFile 598/600、scripts 7404）；类型脚本路径可用。

## 必须修清单（转 pass 的最小集合）

1. **M1**：统一「非 completed × readError」——把 v20:193 两个分支限定为 completed（非 completed 走 v20:205 原 turnEnd、不读白名单/不写 read-error 诊断）；G0-13 补两断言。
2. **M2**：统一未审计会话是否 observe——推荐「不 observe、不 deliver、不 claim」；改矩阵 217，澄清 deliver 顶部 audited 检查的定位；G0-14 断言 observe=0。
3. **M3**：`TurnState` 加 `routeUnknown` 粘性标记（任一 assistant source 缺失/非法→model-unknown，后续合法消息不得清零），evaluate 第 7 步检查；I2/G0-2 补混合顺序用例。
4. **M4**：闭合 auto/aux 的 reader 注入签名（deps 加 `reader` 或 `readWhitelist` 定为零参闭包），v20:81/83/84/88/92/93 统一；G0-13 用同一闭合。
5. **M5**：v20:78 补 tool-call 的 `memorySignal/skillSignal` 与 user/assistant chars 累加规则；G0-13 改整份 `TurnState`（含 signals）与现网累加器深等，含 memory/skill_manage fixture。
6. **M6**：统一 rows 目标阈值（推荐 ≤1490/硬 1500）并同步 §2:55、§4:225、G0-10:231 及迁移触发动作，不能同时存在 1470 与 1490。
7. 低项可同稿一并处理：L1 `claimed.turn`、L2 `injectNotice` inserted/ack 契约、L3 raw/回退形状、L4 预算旧账与分量重算、L5 `draft`/`savedValid` 值比较、L6 push 的 sessionId、L7 注入时钟；均不单独阻塞，但 L2/L3/L5 会让对应 G0 断言失去唯一期望。
