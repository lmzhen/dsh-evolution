# R46 协议 / 可落地性独立评审（round-16，v17）

- 评审对象：`MODEL-WHITELIST-DESIGN.v17.md`（sha256 `992b20b9…ee69c`，实测一致）、`COPY-DECK.md`（sha256 `004b2a37…b0494`，实测一致；本轮只核哈希，未逐字审文案，文案由产品透镜 R45 负责）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（`git log -1` 实测）。只读审查；未改产品源码、未实现、未跑宿主/浏览器/安装；只读查询与 `verify-budget`。
- 立场：不预设作者已修好，不引用任何未亲核的结论；R44 只用于定位待核点，论据全部来自本次实读。

## Verdict

**`changes-required`** —— 1 个高阻塞 + 3 个中阻塞。v17 把 R44 的 H1（`safeGet` 实参）、v16-M1 的 `audited` 接线、v16-M2 的 domain-local `TurnFeedEvent`、v16-M3 的 reader deps 注入、M4 的 view-degrade 区间与文件路径都补上了；但 **`deliverCompletedTurn` 的冻结签名丢掉了 `TurnEndInput` 必填的 `signals`，且没有声明 `messages`/signals 的产出者**；`observe` 的返回类型在同一行里仍自相矛盾（`void` vs `TurnRoutes | undefined`）；非 completed × 非前台的处理顺序在正文、I2 与矩阵三处互斥；reader 工厂的 `liveConfigPort` 措辞仍是“按字面落码即静默 off”的陷阱。均为协议/可落地性阻塞，不能以“实现时再看”放行。

## 高（阻塞）

### H1. `deliverCompletedTurn` 没有 `signals`/accumulator 输入，`review.turnEnd` 按冻结签名无法调用；`messages` 也没有已声明的产出者

- 冻结稿：v17:81 `deliverCompletedTurn(deps,{sessionId,session,reasonKind,messages,routes,turn})`；deps 只有 `{review,auxQueue,diagnostics,now,isForeground,readWhitelist,injectNotice,ackDelivery,audited}`。v17:89 `TurnFeedEvent {sessionId,kind,route?,turn?}`（只有 `turn-start|assistant-message|turn-end`），`TurnRoutes {started,routes,last?,turn}`。全文没有 `signals`、`toolCalls/userChars/assistantChars/memorySignal/skillSignal` 的来源。
- 源码实锤：`domain/review/service.ts:104-110` `TurnEndInput` 必填 `signals: TurnSignals`；`domain/review/model.ts:24-30` `TurnSignals` 为 `{toolCalls,userChars,assistantChars,memorySignal,skillSignal}`。现有 `rows/review.ts:131-143` 正是把 `acc.toolCalls/...` 组成 `signals` 传给 `review.turnEnd`。现有 listener 在 `rows/review.ts:185-219` 处理 `user-message`/`assistant-message`/`tool-call`/`tool-result`/`turn-end`，这些正是 signals 与 `messages` 的来源；平台 `normalizeSessionFeedEvent` 的 `SessionFeedKind` 有 6 种（`platform/tool-events.ts:406-424`）。
- 后果：v17 的 `TurnFeedEvent` 排除了全部携带 signal 的事件，`TurnRoutes` 也不含 signals/messages；domain 的 `deliverCompletedTurn` 既拿不到 signals（无法构造 `TurnEndInput`），也拿不到 `messages`（aux `push(...,messages,...)` 无从取值）。“清理 accumulators”（v17:85、:87）在 domain 侧更没有可清理的对象。实现者只能私自在 rows 保留 `TurnAccumulatorStore` 并给 deliver 增参——冻结签名与行数账随之作废。
- 这与 v17:89 的“rows 薄 listener 55–65 行 / rows/review 120–140 行 / rows 1441–1468”直接冲突：若 accumulator 留在 rows，`user-message/tool-call/tool-result` 原样保留（当前 listener 171–229 共 59 行，再加 route 喂入与 view/reader 装配），rows/review 不可能压到 120–140；若 accumulator 移入 domain，当前 `TurnFeedEvent/TurnRoutes` 又装不下它。两种读法必有一处不成立。
- 最小修正（二选一写死）：
  - (a) `createTurnPipeline` 拥有完整 accumulator（复用 `domain/review/turn-accumulator-store.ts`）：`TurnFeedEvent` 为 6 类判别联合（`turn-start`、`user-message{data}`、`assistant-message{message}`、`tool-call{name,args,id}`、`tool-result`、`turn-end{turn,reasonKind}`）；`take(sessionId)`/`observe(turn-end)` 返回 `TurnRoutes {started,routes,last?,turn,reasonKind,signals,messages}`；`deliverCompletedTurn(deps,{sessionId,session,turnRun})`；signals/messages 只从 `turnRun` 取；`清理 accumulators` 改为“take 已同步删除”。
  - (b) rows 保留 `TurnAccumulatorStore`（在 listener 内维护 signals/messages），`deliverCompletedTurn(deps,{...,signals,messages,routes,turn})` 显式收 `signals`；“清理 accumulators”改为 rows 在 take 时清理；同步把 `rows/review` 预算按实际（估计 150–170 非空行）重算，并删除“turn-pipeline 承接 accumulator”的表述。
  - 推荐 (a)：才配得上“domain 纯状态机 + rows 薄 listener”，也让 `turnEnd` 无论 completed 还是 aborted/pending 都以同一 `turnRun` 为输入。
- 证据等级：实锤（签名与源码类型逐行核对）；行数后果为源码计数推演，未落码。

## 中（阻塞）

### M1. `turn-pipeline` 的 `observe` 返回类型在同一行自相矛盾（R44 M2 未闭合）

- v17:89 先写 `createTurnPipeline(deps?): {observe(ev: TurnFeedEvent): void; take(sessionId): TurnRoutes | undefined; sweep(now: number): void}`，同一条又写 **`observe(ev): TurnRoutes | undefined`（turn-end 返回 take 结果；turn-start/assistant 返回 undefined）**。
- 两个冻结签名互斥：按前者 `void` 拿不到 turn-end 结果；按后者可拿。R44 M2 的“reducer 输出与 observe 返回值必须二选一写死”仍未做到。
- 最小修正：统一为 `observe(ev: TurnFeedEvent): TurnRoutes | undefined`（turn-end 返回 take 结果，rows 直接用返回值传 deliver；`take` 仅作显式取走导出或删除），或在签名里写 `void` 并让 rows 在 `kind==='turn-end'` 时调用 `take`。G0-13 的 turn-end 断言按统一后的形态写。
- 证据：v17:89 原文实读。

### M2. 非 completed × 非前台：正文流程、I2、矩阵三处互斥

- v17:82：deliver 顶部 audited 之后“**非 completed：直接既有 `review.turnEnd` 返回**”；v17:84：“**非 off：先判前台**：`!isForeground`→静默 return”。按正文顺序，非前台的非 completed（audited）轮仍会调 `review.turnEnd`（结算既有 notice/pending/aborted debt）。
- v17:205 矩阵却写：**“非前台×非 completed：前台判定先于非 completed，非前台静默无 turnEnd”**。
- v17:26 I2 同时写“非 completed 轮一律现有 turnEnd（不记白名单）”与“非前台静默无诊断”；v17:87 又写“completed 弱/非前台：不结算既有 inject notice window…”，把非前台与 completed 绑定。
- 后果：subagent/job child（audited 时）的 aborted/pending turn 是否走既有 `turnEnd`（影响 notice 结算与 debt 合并，`service.ts:339-382`）无法判定；G0-13/G0-14 的断言也会两写。现状 `rows/review.ts:175` 对非审计会话一律早退、对 audited 会话所有 kind 都进 turnEnd，所以这不是无关紧要的边角。
- 最小修正（择一，三处同步）：(i) 保留正文/现状——非 completed（audited）无论前台与否都走既有 `turnEnd`，把 v17:205 改为“非前台×非 completed：audited 时仍走既有 turnEnd（不记白名单）；非审计×非 completed：顶部静默”，I2 的“非前台静默”限定为 completed/on；或 (ii) 想要非前台全静默——把 v17:82 的“非 completed”分支移到 v17:84 的前台判断之后（off 仍先 legacy），并同步 I2 与 G0-13/14。建议 (i)：最小且不改现状债务语义。
- 证据：v17:26/82/84/87/205 互读；`rows/review.ts:175`、`service.ts:339-382` 源码。

### M3. `createWhitelistReader(ctx, config)` 的 `get` 仍写“走 liveConfigPort”，按字面落码会恒 off（静默 fail-open）

- v17:64：“唯一工厂 `rows/row-kit.ts` 的 `createWhitelistReader(ctx, config)`：`get` 走 `liveConfigPort`（row-kit:114–132）”；v17:99 调用 `createWhitelistReader(ctx,config)`；v17:111 调用 `createWhitelistReader(ctx,host.config)`。
- 源码：`rows/runtime.ts:50` 的 `config` 是 `liveConfigPort(configEditor)` **产物**（ConfigPort，只有 `get/snapshot`）；`rows/review.ts:99`、`rows/curator.ts:33` 的 `host.config` 也是同一个 ConfigPort。`row-kit.ts:114-132` 的 `liveConfigPort(configEditor)` 需要 `configEditor.entries()`；把 ConfigPort 再传进去，`entriesOf` 返回 `[]`（`row-kit.ts:93-98`），所有 `get` 返回 `undefined` → mode undefined → `off`，写门/curator/auto 全部静默放行（且 UI 显示关闭）。
- R44 L3 已要求写成“`get: key => config.get(key)`（config 即 liveConfigPort 产物）”，v17 未改；这不是措辞洁癖：两种读法一种 fail-open 且完全无诊断。
- 最小修正：把工厂签名写死为 `createWhitelistReader(ctx, port: ConfigPort)`，`get: (key) => port.get(key)`；删除“get 走 liveConfigPort”或改写为“`port` 即 `liveConfigPort(configEditor)` 的产物，reader 内不再调用 `liveConfigPort`”；G0-9 加单测：传入 `{get:()=>({mode:true,...}), isReviewActive:()=>true}` 的假 port 必须得 `on`（而非全 undefined→off）。
- 证据：实锤（源码类型/调用点）；“恒 off”结论为源码推演，未运行时复现。

## 低（不阻塞，建议随手改）

- L1. platform 账的记法易误读：`+59–98 → 3950–3989` 只在“view-degrade 30–36 是新增文件毛行数、且 `routes` 净 −9 作为独立项计入总和”时成立（35+30+15+5+3−22+2−9=59；50+36+25+8+6−22+4−9=98）。v17:225 把“`routes` 净 −9”放在 view-degrade 的括号里，若读成 30–36 已含 routes，则总和是 +68–107 → 3959–3998，“余 11 / >3989 触发”都不成立。建议写成 `view-degrade 30–36（毛）− routes 9`。另：“>3989 触发：…并入 routes 侧…实际净省 ~0–8，保守计 0”意味着该预案对 platform **总行数**几乎不降，只降 view-degrade 文件；真正兜底是 >4000 停下 DCR，建议明说，不要让它看起来像能救 4001–4008。
- L2. domain 分文件下界偏乐观：`domain/review/policy.ts` 25–40 行要装 `whitelistFailureReason`+`evaluateDelivery`（7 步顺序+重叠注记）+`evaluateToolGate`（只读/写/路由+5 reason）+`whitelistView`；`auto-delivery.ts` 80–110 行要装 audited/非 completed/off/非前台/readError/settings 抛错/disabled/allow/aux/TOCTOU 重读。domain 余 11,072 不会爆门禁，但这不是“实测账”；G0-10 落码时按真实行数更新，别把估计写成既成数。
- L3. `sweep(now)` 只说“由 rows 在 TTL/容量时机调用”，无具体调用点。`TurnAccumulatorStore` 在 `set` 时已 prune（`turn-accumulator-store.ts:18-22`）；建议写死“turn-start/每次 observe 调 `sweep(now)`（或复用 set 时 prune），TTL=30min/cap=1024”，否则又是一个无调用者的导出。
- L4. v17:224 “`SERVICE_NAMES`/类型清单含两者与现有 `evolutionCuratorJobs` 等，列改动”有歧义：`routes.ts:180` 现 10 项，既无 `evolutionCondense` 也无 `evolutionCuratorJobs`；只应加 `evolutionCondense` 一项（否则 `serviceStates`/doctor 输出会多一项，既有断言要改）。写清“只加 evolutionCondense，不把 evolutionCuratorJobs 塞进 SERVICE_NAMES”。
- L5. auto 与 aux 的优先级不同：auto 第 6 步 `model-unknown` 先于 on-empty/on-invalid（v17:80），aux 则 empty-list/config-invalid 先于 `no-pinned`（v17:93）。各自有理由（aux 的 `no-pinned` 只来自旧队列），但建议加一句“aux 与 auto 的重叠优先级不同，按各入口顺序为准”，免得 G0-9/12 对同一配置期望同一 reason。
- L6. `COPY-DECK.md` 本轮只核 hash（一致），未逐字复核与正文/COPY §5 的 5×2 模板一致性；该项由产品/文案透镜负责。

## 实锤（本次亲自核对）

- 哈希/HEAD 与题设一致。`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实测：`scanner=typescript-ast`；rows **1492/1500**、platform **3891/4000**、domain **18928/30000**、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 **29/30**、fn.over100 0、tests.maxSpec 922/1000、scripts 7404/8000；与 v17:55、:225 基线一致。
- `safeGet`：`row-kit.ts:67-69` 柯里化；v17 全文 `safeGet` 仅 :29、:64 两处，均为 `safeGet(ctx)('evolutionReview')`。R44 H1 字面已修；G0-9 三探针表述在 :29、:64、:231。
- reader：`WhitelistReader {get; isReviewActive(): boolean}` 必填（v17:64）；四处调用：auto/aux（:64/:78-88/:92-93）、写门（:99）、curator/condense gate（:111）、review view（:72）；`isReviewActive()` false 短路 off，`modeOn:false`/`rawMode:undefined`（:29）。写门 deps 注入 `currentReviewModel`/`readLastUsed`/`readRequestHeader`/`evaluateToolGate`（:99-100），`platform/model-policy.ts` 只 import shared（:62、:99-100、:224）；`rows/runtime.ts:50,73` 证明 `config` 是 liveConfigPort 产物、provide 在 :73，挂门可在 provide 前。
- `audited`：v17:81 deps 含 `audited:(sessionId)=>boolean`、deliver 第一行 `if(!deps.audited(sessionId)) return`；:80 `evaluateDelivery` 仍保留 `audited!==true` 分支供单测；:84 传 `audited:true`；矩阵 :205/:217 对非审计×非 completed 写“顶部静默无 turnEnd”，与源码现状 `rows/review.ts:175` 一致。前台谓词 `session.header?.origin !== 'subagent' && !isJobChildSession` 与源码惯例一致（`rows/memory.ts:223`、`rows/skill-authoring.ts:142`、`jobs/active-children.ts:17-19`）。
- assistant 路由来源：rc5 `packages/core/agent-loop/src/agent.ts` 在 `assistant/message` 前 `createAssistantMessage({source:{provider,model,...}})`；`packages/llm/llm/src/message.ts` 的 `createAssistantMessage` 补 `kind:'model'` —— v17:47/78 的 `data.message.source` 形状与来源实锤。
- 工具面：`domain/skills/skill-write-service.ts:51` `SKILL_ACTIONS` 14 项，只读确为 `review/list/inspect`（其余 create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin 均写）；`rows/skill-authoring.ts:61,80` action 必填；`rows/memory.ts:38-49` memory 工具仅 `add|replace|remove`（无读 action）→ 写门 `memory→写` 与“只读 skill 放行”集合正确。
- `TurnEndInput.signals` 必填：`domain/review/service.ts:104-110`；`TurnSignals`：`model.ts:24-30`；现有 deliver 组 signals：`rows/review.ts:131-143` → H1 实锤。
- `platform/tool-events.ts:406-424` 的 6 类 `SessionFeedKind` 与 `normalizeSessionFeedEvent` 返回 `{kind,data}`（无 sessionId）；`rows/review.ts:171-229` listener 现为 59 行；全文件 234 行/227 非空（v17:55 的 227 非空一致）。
- `shared/contract.ts:103-104` 现 `ReviewViewPayload` 非判别式、`ReviewViewData` 无 `feedbackDegraded`；`platform/routes.ts:180` SERVICE_NAMES 10 项；`routes.ts:233` overview `view().findings`；`:336-347` `feedbackViewOf` 12 行；`:368` `review.view`；`:377-393` curator.view 不读 report；`platform/commands.ts:402-428` condense 直接建端口/complete/写；`rows/curator.ts:60-72` 自动 tick 的 `readCuratorSettings` 在 try/catch 外。v17 的相关“现状”描述属实。
- Cordis：`vendor/cordis/src/events.ts:155,319-324` `on(name, cb, {prepend})` 用 `unshift` 且返回 disposer；`ctx.on` 内部经 `fiber.effect` 注册；`ctx.effect(() => ctx.on(...))` 形式成立（root 监听对 scoped 调用可见为 R44 源码结论，本轮未重读 scopeTarget，列为需真机/G0-3）。
- `modeOn` 三态、`z.any()` 两键、`WhitelistView`/`ReviewViewOk|Degraded` 判别式、`reportRunId` 三态、`reportDegraded`/`feedbackDegraded` 分层、`evaluateEnable`/`whitelistFailureReason` 收口、`{disallowed}/{m}`、`{savedNamesFull}` 等均已在正文统一（低项复核通过）。

## 需验证 / 未验证

- rows 1441–1468、platform 3950–3989、view-degrade 30–36、domain 分文件行数、rows/review 120–140 均为纸面数；**尤其 rows 预算取决于 H1 采用 (a) 还是 (b)**，修 H1 后必须重算。G0-10 需实现后真 AST 实测。
- `fn.ge80` 当前 29/30 已由本次 AST 实跑确认；但 `SettingsPage` 80、`ReviewPage` 85、`createReviewPorts` 98 的精确函数行数与 `SettingsLayout` 拆分是否新增 ≥80，本轮未单独列 AST 逐函数输出（verify-budget 只报汇总），仍需实现前 G0-10 实测。
- G0-1..15 全部未真机：prepend 多监听/后注册 ask、PTC/子代理 ALS 传播、curator 真 timer、condense 真写回、curator.view report 三态、feedback/report 降级、模式保存/回读/恢复默认、loader 对 disabled review 保留配置的行为（`entries()` 保留 vs strict get undefined）。
- H1 的“按冻结签名写不出 turnEnd”、M3 的“liveConfigPort(ConfigPort) 恒 off”是源码/类型推演，未写实现复现（本轮只读）。
- 真实模型/桌面/8 语母语/390/暗色/读屏未验；外部边界（文件/shell/run_code/外部同步旁路等）已写入 v17:36、:186，仍待发布记录确认。

## 仍成立（v17 已修对、应保留）

- **H1 字面修复**：两处 `safeGet(ctx)('evolutionReview')`；`isReviewActive` 必填、唯一工厂、四调用点、inactive→off 快照（含 `modeOn:false`、`rawMode:undefined`）。
- **audited 接线**：`deliverCompletedTurn` 顶部 `if(!audited) return`；`evaluateDelivery` 保留 `audited` skip 供单测；非审计×任何 mode 顶部静默（矩阵 :217 与源码现状一致）；非审计×非 completed 不再误调 turnEnd。仅需解决 M2 的非前台×非 completed 顺序。
- **turn-pipeline 方向与 domain-local 类型**：`TurnFeedEvent` 不再用 platform 的 `NormalizedFeedEvent` 且带 `sessionId`；rows adapter 映射、`take` 同步取走删除、`sweep` 由 rows 在 TTL/容量时机调用、`sweepDeadSessions` 明确归 `DebtBookStore`/rows（仅 audited turn-start），方向正确；把 H1/M1 的字段与返回类型补全即可。
- **reader deps 注入**：`currentReviewModel`/`readLastUsed`/`readRequestHeader` 由 rows 注入 `platform/model-policy.ts`，platform 不 import domain/rows（R01 允许集实读：platform→node+shared+platform+@deepseek-ai+lock.ts）；写门在 provide 前挂载、缺失/注册失败抛错阻断 runtime apply，不出现无门运行。
- **状态机 helper 收口**：`readWhitelist` 单一解析/校验权威、`evaluateEnable`、`whitelistFailureReason`、`modeOn` 三态、`evaluateDelivery` 7 步与重叠注记、`evaluateToolGate` 的 `pinned===UNKNOWN`→undefined / `lastUsed`→`requestHeader` / `current/pending` 不参与、`createReviewPorts(selection?)` 与 `ReviewService.run` 写 ALS（无 ALS 返回 undefined 非 UNKNOWN）——契约清楚。
- **curator/condense**：`available()` 只探 llm、rows 每次 `ctx.get('llm')`、`complete(input,route)` 必填 route 不再读 config、`completeLegacy` 仅 off、merge-aux 显式 `readGovernanceRoute` 入既有 try、gate 判别联合与真值表、10 组 op×reason 文案、`reportRunId` 三态、`llm.message` 唯一显示载体、`summaryOf` 不承担 skip、自动 tick 把 `readCuratorSettings` 与 `svc.run()` 一起进 try/catch——与源码 `rows/curator.ts:66-72`、`domain/curator/service.ts:268-320,365-414` 对齐。
- **降级分层**：`safeReviewView` 包整个 `review.view()`、`feedbackDegraded` 仅反馈区、`reportDegraded` 仅上次结果、`readError > degraded > query error`、`viewStatus` 四态与 inactive 不冻结 8 字段——语义自洽，G0-7/12 覆盖设计合理。
- **CU 边界与账**：C2 不动 + V1 显式 DCR（`V1_PARAMS` 2、`PARAM_CATALOG` 101、362、sha 重算、G06 261、E2 46、i18n 46、config-schema 46 等）方向正确；`z.any()` 两键已统一；`{m}`/`{savedNamesFull}` 等占位符边界已写清；`v0.78.0` 不移动、fresh profile、真实模型发布硬门保留。

## 替代 / 更优解

1. **H1 推荐 (a)**：让 `turn-pipeline` 真正拥有 accumulator（复用现成 `TurnAccumulatorStore`）：`TurnFeedEvent` 扩成 6 类携带 data/message 的判别联合，`take`/`observe(turn-end)` 返回 `{started,routes,last?,turn,reasonKind,signals,messages}`；`deliverCompletedTurn` 只吃 `turnRun`。这样 listener 只剩统一归一+映射+取走+调用，rows 120–140 才可信；`清理 accumulators` 自然变成 take 即删。若选 (b)，必须把 signals/messages 显式加进 deliver 参数并重算 rows 账。
2. **M1**：`observe` 统一 `TurnRoutes | undefined`；row 在 `turn-end` 直接消费返回值，不再另调 `take`，也不导出无调用者的 `take`（或 G0-13 同时断言显式 take 路径）。
3. **M2**：推荐保留现状语义（非 completed 的 audited 轮一律既有 turnEnd），改矩阵 :205 与 I2 的措辞；改动面最小，也不改变“非前台不自动复核”的用户承诺（非 completed 本来就不触发复核）。
4. **M3**：在 `row-kit.ts` 直接导 `createWhitelistReader(ctx: RowContext, port: ConfigPort): WhitelistReader`，`get` 一行 `key => port.get(key)`；不建议在 reader 内再构造 `liveConfigPort`。G0-9 加“假 port→on/off/on-empty/on-invalid”四格单测，防止恒 off。
5. **预算**：先修 H1/M1 让 turn-pipeline 形态定稿，再落 G0-10 AST 真跑；rows 若 >1470 就按既定预案迁 `runDeep` 14（并把它记入目标桶，如 jobs/，jobs 现 840/1000 有余量），>1500 停下 DCR；platform 若 >4000 直接 DCR，别把并入 routes 当作总行数减项。

## 必须修清单（回 v18 / 下轮前）

1. **H1**：补 `deliverCompletedTurn` 的 `signals` 与 `messages` 产出者；二选一写死 accumulator 归属（推荐 turn-pipeline 拥有 6 类事件 + `take` 返回 signals/messages/reasonKind）；同步“清理 accumulators”与 `rows/review` 行数账。
2. **M1**：`observe` 返回类型统一为 `TurnRoutes | undefined`（或 void + 显式 take），删除同一 bullet 内互斥签名。
3. **M2**：统一非 completed × 非前台顺序：改 v17:205/I2 与流程一致（推荐保留 :82 的非 completed 先走既有 turnEnd，矩阵改“audited 时仍走 turnEnd”），或把 :82 移到 :84 之后并同步 I2/G0-13/14。
4. **M3**：`createWhitelistReader(ctx, port: ConfigPort)` 写死 `get: key => port.get(key)`，删“get 走 liveConfigPort”歧义；G0-9 加假 port 四格单测。
5. **低项随手修**：L1 预算记法（显式 `−routes 9`、说明 >3989 预案对总数净省 0–8、DCR 兜底）；L2 分文件行数标“待 G0-10 实测”；L3 `sweep(now)` 调用点；L4 SERVICE_NAMES 只加 `evolutionCondense`；L5 aux/auto 重叠优先级注记。
