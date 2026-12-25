# R49 协议 / 可落地性独立评审（round-17，v18）

- 评审对象：`MODEL-WHITELIST-DESIGN.v18.md`（sha256 `719ac387bb153995a758e24d4de126596b2b9346b2ea176d1cf913224aca0e7f`，已核）、`COPY-DECK.md`（sha256 `81c4ec9e1fa45978b113852331d3198427a5cb42c138b927e454d97daf7d487a`，已核）。
- 基线：仓库 HEAD `7befffaa3`；rc5 源码 HEAD `42235f12`（均实核）。只读评审：未改产品文件、未实现、未跑宿主/浏览器/安装；仅只读源码、`verify-budget`（只读）。
- 透镜：协议/可落地性。以下每条结论均由本人读源码与 v18 原文得出；上一轮报告只作对照，不作依据。

## Verdict

**`changes-required`** —— 1 个高阻塞 + 3 个中阻塞。

v18 确实补上了 v17 的 `signals` 来源、`observe` 单一返回、非 completed×非前台统一、以及写门 `TurnFeedEvent`/`TurnState`/reader 的多数接线；但 **aux 复核的 `messages` 链仍然断裂且类型自相矛盾**（上一轮同一断点未闭合），`started=false` 轮中加载路径不可达；reader 工厂在 §3.1 与 §3.3 仍有两套互斥写法（fail-open 陷阱未删除）；`readError × disabled/inject` 的优先级在 I2 与 §3.2 互斥；curator skipped 的 `#nominate → run() → report/llm/message` 数据流和 `run().message` 合成规则没有写死，且 report 锚点指错文件。均属协议/可落地性阻塞，不能以“实现时再看”放行。

## 高（阻塞）

### H1. Turn pipeline 的 `messages` 链断裂：`TurnFeedEvent` 无载荷字段、`TurnState.messages` 是 `number`、而 deliver 的 `messages` 被声明“由 TurnState 提供”且必须是 `unknown[]`

- 冻结稿：
  - v18:78：`TurnFeedEvent` 六类 `{sessionId, turn, kind:'turn-start'|'assistant-message'|'user'|'tool-call'|'tool-result'|'turn-end', route?:ModelRoute, chars?:number, toolCalls?:number, memory?:boolean, skill?:boolean}`；`turn-start→{started:true,routes:[],last,acc}`；`user/tool-call/tool-result→累加 chars/toolCalls/messages/memory/skill`；`turn-end→observe 返回 TurnState|undefined（并删除会话态）`。
  - v18:89：`TurnState {started:boolean; routes: ModelRoute[]; last?: ModelRoute; turn:number; messages:number; signals: TurnSignals}`。
  - v18:81：`deliverCompletedTurn(deps,{sessionId,session,reasonKind,turn,messages,signals})`（**由 pipeline `TurnState` 提供 turn/messages/signals；…aux push 用 messages/pinned**）。
- 源码实锤：
  - aux 队列 `push(sessionId, plan, turn, messages: unknown[])` 把数组快照保存（`domain/review/aux-queue.ts:7-11,20,58-60`）；交付把 `messages` 放进 `review.run({boundary:{messages}})`（`domain/review/aux-delivery.ts:18,40`）；平台端口逐条读 `input.boundary.messages` 生成父会话历史（`platform/review-aux.ts:59-75`，`parentText` 处理原始 `data`、`data.message`、`tool-call`/`tool-result` 合成对象）。当前产出者是 rows 的 `TurnAccumulator.messages: unknown[]` 与 `rows/review.ts:185-219`（user 的 `data`、assistant 的 `data?.message`、tool-call 合成对象、tool-result `data`），deliver 在 `rows/review.ts:146` 传 `acc.messages`。
  - `TurnSignals` 只有 5 个字段（`domain/review/model.ts:24-30`：toolCalls/userChars/assistantChars/memorySignal/skillSignal），没有“消息条数”。`TurnState.messages:number` 既不是 `TurnSignals`，也不是 aux 需要的数组。
- 后果（按冻结稿逐字落码必炸）：
  1. **不可类型构造**：`deliver` 从 `TurnState` 取 `messages` 传 `auxQueue.push` 得到 `number`，与 `unknown[]` 冲突；`[...messages]` 在 `aux-queue.ts:59` 会抛 `TypeError: messages is not iterable`，或 TS 直接报错。
  2. **即使把 `messages` 改回数组，也没有产出者**：`user/tool-call/tool-result` 事件只带 `chars/toolCalls/memory/skill`，不带 `data`/`message`/工具名与参数；domain 的 turn-pipeline（零 platform import）无从重建 `review-aux.ts:29-42` 需要的合成对象。review notice 的 user-message（`rows/review.ts:187-192` 先识别并 `noticeEvent(claimed)`、不计入 chars/messages）也没有事件字段可让 pipeline 区分，若按“user 一律累加”会把 review 通知算进 signals 和父消息。
  3. **`started=false` 不可达**：v18:201 矩阵承诺“轮中加载 started=false/无 assistant → model-unknown”，evaluateDelivery 第 6 步也保留 `started!==true` 分支（v18:80）。但 turn-start 路径写死 `started:true`；若 `observe(turn-end)` 在无会话态时返回 `undefined`，rows 无从调用 deliver，`started:false` 永远不会出现；若要合成空态（现行为 `rows/review.ts:216` 的 `emptyTurn(0)`），v18 没有定义 `observe(turn-end)` 何时返回 `undefined`、何时合成 `{started:false, routes:[], turn: 事件 turn, messages:[], signals: 全零}`。两种读法必有一处不成立。
  4. `take`“兜底取走”没有调用者；`skip`/`readError` 分支反复写“清理 accumulators”（v18:85、:87），但 `turn-end` 的 `observe` 已“删态”，若 messages 在 rows 则清理对象不在 domain，若在 domain 则已删——归属自相矛盾。`sweep(now)` 也没有说清清的是 pipeline 路由还是 rows 的 messages（`TurnAccumulatorStore` 的 prune 语义见 `domain/review/turn-accumulator-store.ts`）。
- 最小修正（二选一，写死并同步行数账与 G0-13/14）：
  - **(a) 推荐**：让 turn-pipeline 真正持有完整 accumulator。`TurnFeedEvent` 改为携带载荷的判别联合：`turn-start{turn}`、`user{turn, message: data, notice?: boolean}`（或 rows 在喂入前滤掉 notice 并调用 `noticeEvent`）、`assistant-message{turn, message: data.message, route}`、`tool-call{turn, name, id, arguments}`、`tool-result{turn, data}`、`turn-end{turn, reasonKind}`；`TurnState` 改 `messages: unknown[]`（如需计数另加 `messageCount:number`），`observe(turn-end)` 无态时合成 `started:false` 空态并返回，永不返回 `undefined`（`|undefined` 只用于非 turn-end 事件，或签名改 `TurnState` 并在非 turn-end 抛错/返回 undefined 二选一写死）；`take` 删除或明确只在 G0 显式路径使用；删除“清理 accumulators”，改为“turn-end 即取走删除；skip 不再有残留”。G0-13 加断言：轮中加载（无 turn-start）→ model-unknown + aux 不拿到空 messages/错误 signals；aux `push` 收到的 `messages` 为完整父消息数组且不含 review notice。
  - **(b) 保底**：rows 保留 `TurnAccumulatorStore` 完整累加，`deliverCompletedTurn(deps,{...,turn,messages,signals})` 显式收 `messages/signals`；turn-pipeline 只维护路由/`started`，`observe(turn-end)` 返回路由态、rows 同步取 accumulator 并清理；`rows/review` 预算按 150–170 非空行重算、rows 总账重算（可能需 DCR/迁更多），不能继续写 125–140 与 1441–1468。

## 中（阻塞）

### M1. reader 工厂仍有两套互斥写法：§3.1“`get` 走 `liveConfigPort`（row-kit:114–132）”与 §3.3“直接包已构造 `ConfigPort`，不再调 `liveConfigPort`；`get: key => port.get(key)`”

- 冻结稿：v18:64“唯一工厂 `rows/row-kit.ts` 的 `createWhitelistReader(ctx, config)`：`get` 走 `liveConfigPort`（row-kit:114–132）”；v18:99“`createWhitelistReader(ctx, port: ConfigPort)` 直接包 `rows/runtime.ts:50` 的 `config`/`host.config` 这类已构造 ConfigPort（**不再调 `liveConfigPort(config)`**；`get: key => port.get(key)`；不重复 entries 包装导致恒 off）”。
- 源码实锤：`rows/runtime.ts:50` 的 `config = liveConfigPort(configEditor)` 是 ConfigPort（只有 get/snapshot）；`rows/review.ts:99`、`rows/curator.ts:33` 的 `host.config` 也是该产物。`row-kit.ts:114-132` 的 `liveConfigPort` 需要 `configEditor.entries()`；把 ConfigPort 再传进去，`entriesOf` 返回 `[]`（`row-kit.ts:93-98`），所有 get 返回 `undefined` → mode undefined → `off`，写门/curator/auto 全部静默放行，UI 显示关闭。无异常、无诊断。
- 后果：v18:64 的工厂名 `createWhitelistReader(ctx, config)` 与“get 走 liveConfigPort”按字面落码，恰好复现 R46 M3 的恒 off fail-open；v18:99 的显式修正只覆盖了 §3.3，没有删掉 §3.1 的陷阱，两个“唯一”定义互斥。写门是安全边界，不能靠读者自行选对段落。
- 最小修正：把 v18:64 改为“`createWhitelistReader(ctx, port: ConfigPort)`：`get: key => port.get(key)`；`port` 是 `liveConfigPort(configEditor)` 的产物（`rows/runtime.ts:50`），reader 内不再调用 `liveConfigPort`”；G0-9 保留假 port 四格单测（传入 `{get, isReviewActive}` 必须得 on/off/on-empty/on-invalid，不能全 undefined）。

### M2. `readError × disabled / inject` 的优先级在 I2 与 §3.2/矩阵间互斥

- v18:26 I2：“**foreground×disabled→off-by-switch 既有 turnEnd**”；“audited 且非 completed→一律既有 turnEnd……非前台亦然”；“audited completed 且非前台→静默”。
- v18:80：evaluateDelivery 顺序 4 `reviewEnabled===false→off-by-switch`、5 `reviewMode==='inject'→requires-aux`、7 `state on-invalid→(readError?'read-error':'config-invalid')`；重叠注记“**disabled 在 state 前→disabled×空/坏=off-by-switch**；inject 在 state 前→inject×坏/空名单=requires-aux”。
- v18:85：audited completed 非 off → 先判前台 → “**`snapshot.readError`→记 skip `read-error`……不调 turnEnd/不读 settings、return**；否则 try review.settings()……成功→evaluateDelivery”。
- v18:193 矩阵 readError 行：“前台：read-error skip；不读 settings；不调 turnEnd”。
- 源码/推演：`reviewEnabled` 与 `reviewMode` 只能从 `review.settings()` 得到（`domain/review/service.ts:63-86,335`）；readError 时设计禁止读 settings（v18:85），因此无法知道 `reviewEnabled===false` 或 `reviewMode==='inject'`。按 v18:85，`readError × disabled` 与 `readError × inject` 必为 `read-error` skip（不调 turnEnd），不是 I2 的“off-by-switch 既有 turnEnd”，也不是重叠注记的“requires-aux/off-by-switch”。矩阵 readError 行与 v18:85 一致、与 I2 及注记的“disabled/inject 在 state 前”冲突。
- 后果：G0-13/14 的断言会两写；实际可观察差异：`reviewEnabled=false` 且白名单键读错时，是记 `read-error` skip、不调 turnEnd（不读 settings），还是走既有 turnEnd（其自身会 `settings()` 并可能记 `auto-review-delivery-failed`）无法判定。
- 最小修正（推荐按 v18:85 与矩阵）：明确“**readError 先于 settings/disabled/inject**（不读 settings）→ foreground completed 记 `read-error` skip；仅 settings 可读时才按 disabled→off-by-switch、inject→requires-aux、空/坏名单→skip”；把 I2 的“foreground×disabled”限定为“白名单与 review 设置可读”，把 v18:80 的重叠注记改为“可读时 disabled 在 inject/state 前；inject 在 state 空/坏前；不可读（readError）在四者之前”。矩阵增加 `readError×disabled×foreground` 与 `readError×inject` 两行。

### M3. curator skipped 的数据流没有按源码接上：`#nominate` 不能“返回 llm”，`run().message` 的合成规则未定义；`report()` 锚点指错文件

- 冻结稿 v18:116：“`#nominate`……`deny`→不调模型、返回 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message:<op×reason 文案>}`、诊断……”；v18:137：“skipped 写入 `llm.message` 并入 `run().message`；`normalizeCuratorRun` 保留 llm；**唯一显示载体=`llm.message`**……`Curator.tsx` 的“上次结果”优先 `data.llm.message`；手动 ResultCard 显示 message；`curator report` 输出白话 `llm.message`”。
- 源码实锤：`domain/curator/service.ts:286-322` 的 `#nominate` 返回 `{status:'ran', nominations, archiveCandidates} | {status:'unavailable', code, detail}`，不返回 llm；`run()` 在 `service.ts:379-387` 根据 outcome 构造 `llm = {enabled:true,status:'unavailable'|'ran'}` 或 `{enabled:false,status:'off'}`；`run().message` 在 `service.ts:414` 是固定计数句 `完成：stale …，归档 …，待批 …，合并 …，失败 …。`，与 llm 无关；`normalizeCuratorRun`（`client/models/curator.ts:36-52`）目前只保留 `skipped/message/runId` 等，不保留 llm；`Curator.tsx`/ResultCard 的“上次结果”读 `message`；`curator report` 走 `svc.report()`（`commands.ts:310`）输出 envelope，不自动输出 `llm.message`（需另改）。
- 后果：
  1. 按 v18:116 字面改 `#nominate` 返回 `{enabled,status:'skipped',...}`，`run()` 的三分支（ran/unavailable）无法消费，跳过路径的 `nominations/archiveCandidates` 也不存在；正确落法应是 `#nominate` 新增第三态 `{status:'skipped', code, message}`，由 `run()` 映射成 `llm={enabled:true,status:'skipped',...}`。冻结稿写的是“返回 llm”，实现者需要自行改接口。
  2. “并入 `run().message`”没有定义合成规则（前置/后置/替换/分隔符），而手动 ResultCard 与 `normalizeCuratorRun` 依赖 `message`；若实现成“message 仍为计数句”，手动运行结果与 `curator run` 输出都不会显示跳过原因；若整句替换，则计数丢失。与“唯一显示载体=`llm.message`”也互相打架（实际有 `llm.message` 与 `run().message` 两个载体）。
  3. v18:225 把“`report(reportRunId?)`”锚到 `domain/curator/report.ts:100`——该行是 `CuratorReport.llm` 类型 union（`'off'|'ran'|'unavailable'`，需加 `'skipped'`/`message?`）；`report()` 函数在 `domain/curator/service.ts:268` 且**已**接受 `runId?: string`（`const id = runId ?? state.reportRunId`），路由显式传 `base.reportRunId` 即可，不需要改 `report.ts:100` 的“签名”。按 v18:225 找文件会改错点。
- 最小修正：
  - 写死 `#nominate` 返回判别联合 `ran | unavailable | skipped{code:'MODEL_WHITELIST',message}`；`run()` 显式分支映射 skipped→`llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}` 并传给 `runCuratorPass`（`run.ts:244` 已透传 `llm`）。
  - 写死 `run().message`：建议 `const message = llm?.status === 'skipped' ? llm.message : <现有计数句>`（或 `\`${计数句} ${llm.message}\``，二选一写死并进 G0-11 断言）；`normalizeCuratorRun` 保留 `llm`（`client/models/curator.ts:51`），ResultCard 显示 `llm.message ?? message`；`curator report` 输出 `llm.message`（`commands.ts:310`）。删除“唯一显示载体”与“并入 run().message”的冲突表述，或明确“报告/视图载体是 llm.message；run().message 为同一句的兼容镜像”。
  - 文件账更正：`domain/curator/report.ts:100` 只加 `skipped`/`message?`；`report(runId?)` 不改或仅注释（`service.ts:268`）。

## 低（不阻塞，建议顺手改）

- L1（预算/账）：`verify-budget` 实跑与 v18 基线一致（见“实锤”）。rows 精确算式：`1492−227=1265`；`rows/review 125–140`、其他 `+46–73` → **1436–1478**，v18:55/:89 写的 1441–1468 既非下界也非上界；最坏 1478 > 目标 1470，按预案迁 `runDeep` 14 → 1464，仍在硬 1500 内。建议把区间改真（1436–1478，迁 runDeep 后 ≤1464），并明确 `rows/review 125–140` 是否已含 runDeep（现文“若取 140→1478，必须先迁 runDeep”只有把 140 读成“含 runDeep”才自洽）。platform `+51–87→3942–3978` 的算式只有 `routes 净 −4` 成立时才成立（`35+17+15+5+3−22−4+2=51`，`50+20+25+8+6−22−4+4=87`）；实读 routes 可知删 `feedbackViewOf` 12 行+空行共 −13，但新增 feedback degraded 接线、curator report 四态、import 约 +8–12，净 −1..−5；若落在 −4 以上，`>3978` 触发预案（并入 routes/删 view-degrade）可救回约 10–15 行，硬 4000 仍可守，但 `routes.ts` 现 590、硬 600，落到 594–600 时几乎无余量，G0-10 必须真 AST 实测并预留 DCR。以上均为纸面数，未实现。
- L2（G0-13 名实不符）：v18:88 写“G0-13 覆盖 TOCTOU”（turnEnd 后重读 snapshot、inject→ack(false)），但 v18:231 的 G0-13 只列“notice/pending debt/aborted/重启”，没有 TOCTOU/二次读 snapshot 的断言；G0-13 需补“turnEnd 返回 inject 后、push/注入前模式/白名单变更→不注入、ack(false)、记 requires-aux”，或另立编号。
- L3（“四调用点”）：v18:64 列“auto/aux、rows/runtime 写门、rows/curator gate、rows/review”，其中 auto/aux 与 rows/review 同属一个 row/一个 reader，读起来像 5 处；写清“读点：rows/review（auto+aux+view 共用一个 reader）、rows/runtime 写门、rows/curator gate”，G0-9 按 reader 实例数或调用点数断言皆可，别两写。
- L4（routes 细节）：`review.view` 的 overview 在 `view()` 返回 degraded 时 `findings` 为 undefined，`routes.ts:233-234` 的 `Array.isArray(findings)` 自然得 `null`，无需为 overview 改 routes（v18:72 的“overview degraded→null”可直接由现有代码满足，G0-12 断言即可）；不要在 routes 里再加一层。`routes.ts:336-347` 的 feedbackViewOf 迁出后，`review.view` 仍需把 `feedbackDegraded` 作**外层同级**字段（v18:72-73 已写对，实现时注意 `ReviewViewData` 现无此字段，`shared/contract.ts:104` 需加）。
- L5（aux 端口第 4 参）：v18:92 写 `deliverAuxReview({plan,turn,messages,model,readWhitelist})` 与 `allow→createPorts(llm,agent,tools,model)→review.run({modelRoute:model})`，但 `createAuxQueue.deps.createPorts` 现签名是 `(llm,agent,tools?)`（`aux-queue.ts:18`）、`deliverAuxReview.input.createPorts` 同（`aux-delivery.ts:21`）；文中只说 `createReviewPorts(llm,agent,tools,selection?)`，没写队列/交付的 `createPorts` 类型要加第 4 参。建议在 §3.1/§3.2 文件清单写明改 `aux-queue.ts`、`aux-delivery.ts` 的 `createPorts` 签名（或改为传 `portsFactory(input)`），否则 `model` 传不到 `createPorts`，pinned 在 aux 内会退回 `current()`（PTC/投影不一致），写门归属出错。
- L6（COPY-DECK）：仅核 hash 一致（`81c4ec9e…`），未逐字比对 v18:186 与 COPY §2.1 的“更多说明”——快速目测一致；5×2 工具拒绝模板与 §3.4 的 10 句未逐字比对（属文案/产品透镜），不据此放行。
- L7（`whitelistFailureReason` 的 config-invalid 回退不可达）：v18:134 已写明 auto/aux 传入 `settingsError=true`、readError 提前，回退只作纯函数默认；无问题，但 G0 要对纯函数三输入（readError/settingsError=true/默认）各断言，避免实现内联三元（v18:69 已要求）。
- L8（`diagnostics` 的 `review.model-whitelist-skip` 集合）：v18:178 列 auto ∈ 7 个（含 review-settings-error），aux 额外 no-pinned/review-disabled；v18:87 的 skip 文案里还提到 `review-disabled`、`no-pinned`；矩阵 :206 的 aux 旧队列覆盖一致。无矛盾，G0-12/13 按此集合断言即可。

## 实锤（本次亲自核对）

- 哈希与 HEAD：`Get-FileHash` 得 v18 `719ac387…`、COPY `81c4ec9e…`；`git rev-parse --short` 得 `7befffaa3` / `42235f12`。与题设一致。
- `verify-budget` 实跑（`--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`，`scanner=typescript-ast`，PASS）：rows **1492/1500**、platform **3891/4000**、domain **18928/30000**、shared **2659/2712**、client **8192/10000**、maxFile **598/600**（`vault/vault.ts`）、`fn.ge80` **29/30**、fn.over100 0、fn.ge200 0、`fn.applyRowMax` 160/200、tests.maxSpec **922/1000**、scripts **7404/8000**；与 v18:55、:225 基线一致。`rows/review.ts` 234 行/227 非空；`rows/curator.ts` 76 行/74 非空，apply 43 行（32–75）；`platform/commands.ts` 564 非空；`platform/routes.ts` 590 非空。
- TurnEnd/aux：
  - `TurnEndInput` 必填 `signals: TurnSignals`（`domain/review/service.ts:104-110`）；`TurnSignals` 5 字段（`domain/review/model.ts:24-30`）；现有 deliver 组 signals 并传 `turn/reasonKind`（`rows/review.ts:131-143`）。
  - `emptyTurn`/兜底 `?? emptyTurn(0)`（`rows/review.ts:71-73,186,199,206,214,216`）；`acc.messages` 推到 `auxQueue.push`（`:146`）与 `acc.userChars/assistantChars/toolCalls/memorySignal/skillSignal`（`:185-214`）；review notice 先判 `isReviewNotice` 并 `noticeEvent(claimed)`、不累加（`:187-192`）。
  - `auxQueue.push` 的 `messages: unknown[]` 与 `[...messages]`（`aux-queue.ts:7-11,20,58-60`）；`boundary.messages` 进 `review.run`（`aux-delivery.ts:18,40`）；`review-aux.ts:26-43,59-75` 逐条构造父消息。
  - `TurnAccumulatorStore` 现有 prune 语义（`domain/review/turn-accumulator-store.ts`，R46 已引，本轮未见 v18 写 TTL/cap 数值与调用点，G0 需写死）。
- 路由顺序/前台：
  - `reasonKind` 默认 `completed`、`completed = (input.reasonKind ?? 'completed') === 'completed'`（`service.ts:342`）；`turnEnd` 在 `!settings.reviewEnabled` 时直接返回 `plan:null`（`service.ts:339-341`），所以 `off-by-switch` 走既有 `turnEnd` 不会产出 plan；`reviewEnabled/reviewMode` 来自 `settings()`（`service.ts:63-86,335`），readError 时无法读取。
  - `sessionAudited` 现早退（`rows/review.ts:175`）；非审计×非 completed 现不调 turnEnd，与 v18:205 一致。
  - `isReviewActive` 所需 `safeGet` 柯里化（`row-kit.ts:67-69`）；`RowContext` 现无 `on`（`row-kit.ts:20-25`），v18 计划补可选 `on`，`attachToolEvents` 在 `ctx.on` 缺失时返回空 disposer（`platform/tool-events.ts:363-364`）——v18 §3.3 的 attach-failed 检查在此之上，方向正确。
  - `rows/runtime.ts:50` `config=liveConfigPort(configEditor)`；`:68-73` 构造 host 并 `ctx.provide('evolution',host)`——门可在 provide 前挂（v18 §3.3 可行），但 reader 的 `isReviewActive` 惰性查询 `ctx.get('evolutionReview')` 依赖 review 行后挂载；四调用点读者需分别用各自 `ctx`（runtime 的 ctx 能否看到 review 行提供的服务、review 行是否在 runtime 之后挂载，列为需验证/G0-9）。
- curator：
  - `#nominate` 返回 ran/unavailable 两态（`service.ts:286-322`）；`run()` 构造 `llm` 并透传 `runCuratorPass`（`service.ts:379-393`）；`run().message` 固定计数句（`service.ts:414,427`）；`report(runId?: string)` 已存在（`service.ts:268-282`）；`report.ts:100` 是 `llm` 类型 union，无 `skipped/message`；`CuratorStatusData` 带 `reportRunId?: string`（`shared/contract.ts:105`），`status()` 透传 state（`service.ts:161-166`），`reportRunId===''` 时 `report()` 返回 null（`:271`）——v18:128 的四态判定与源码吻合。
  - `rows/curator.ts:66-71` 自动 tick 的 `readCuratorSettings` 在 `try/catch` 外，v18:138 已识别且要求修；`rows/curator.ts:38-43` 每次用 `host.config` 重建端口，v18:107 的 `available()` 惰性要求与此方向一致。
  - `platform/commands.ts:402-428` condense 直接建端口/读/complete/写，v18 的薄壳化可行；`commands.ts:198` 现有 `report(runId?: string)` 已支持传参。
  - `SERVICE_NAMES` 现 10 项（`routes.ts:180`），无 `evolutionCondense` 也无 `evolutionCuratorJobs`；v18 只加 `evolutionCondense`，正确。
- reader 陷阱：`liveConfigPort(ConfigPort)` → `entriesOf` 非 entries 函数返回 `[]`（`row-kit.ts:93-98,114-132`）→ 全 `undefined`，与 v18:64 字面读法一致（M1 实锤；未运行复现）。
- `routes.ts`:233 读 `view()?.findings`、`:336-347` feedbackViewOf 12 行、`:376` review.view、`:377-393` curator.view 现无 report、`:393` 只回 `{status,suppressed}`；`shared/contract.ts:103-104` 现 `ReviewViewPayload` 非判别式、`ReviewViewData` 无 `feedbackDegraded`；`shared/contract.ts:111` `CuratorViewData` 无 `llm/reportDegraded`。
- `platform/tool-events.ts:406-424` 6 类 `SessionFeedKind`；`rows/review.ts:171-229` listener 59 行；`rows/review.ts:180-181` 的 `sweepDeadSessions` 确为债务清理，v18 归 rows 适配器正确。
- rc5：`ToolExecutionInput.agent?: Agent`（`packages/core/tools/src/contracts.ts:261-262`）；`tools/pre-execute` 公开 waterfall（`packages/core/tools/src/events.ts:18`）；`modelSelectionProjectionDefinition` 的 `lastUsed` 只在 projection state/wire（`packages/core/agent/src/model-selection.ts:73-91`），`Session.requestHeader()` 存在于 rc5（v18:48 引；本轮未因超时重读 `session.ts`，列需验证）；`session.header.origin` 可读（多处 rc5 源码如 `packages/core/agent/src/model-selection.ts` 旁证/`packages/api/session-controller/src/agent.ts:100`）。
- 前台谓词/`isJobChildSession`：`jobs/active-children.ts:15`（rc5 内同文件被 tests 引用）；v18:38 与现源码惯例一致（`rows/skill-authoring.ts:142` 等，R46 已核；本轮未重读该行）。

## 需验证 / 未验证

- rows 1436–1478/迁 runDeep 后 1464、platform 3942–3978、routes 590→586–600、domain 分文件行数（turn-pipeline 120–160、auto-delivery 90–120、policy 30–45、condense 80–120、gate 30–50、deep-run 20–30）、`curator-wiring` 25–40、`apply<80`、view-degrade 17–20 均为纸面估计；G0-10 必须实现后真 AST 实测。特别是 H1 若走 (b)，rows 账整体重算；走 (a) 也需按实际 `TurnFeedEvent` 载荷字段重估 turn-pipeline。
- `fn.ge80` 现 29/30 已实跑；`SettingsPage` 80、`ReviewPage` 85、`createReviewPorts` 98 的精确行数与 `SettingsLayout` 拆分是否新增 ≥80 未逐函数列出（verify-budget 只报汇总），G0-10 需输出逐函数清单。
- `rows/runtime` 的 ctx 调用 `ctx.get('evolutionReview')` 是否能看到稍后由 review 行提供的服务（Cordis 行挂载顺序/隔离）：reader `isReviewActive` 依赖此点；v18 断言“惰性 safeGet”，但未给 rc5 源码级证明；需 G0-9 真机/loader 测试。若看不到，active 时也会恒 off；这是 reader 的第二风险，须验证而非假设。
- `isJobChildSession` 在 rc5 中随 job run 注册/回收的时序（`jobs/active-children.ts`）；前台判定对 job child 的 TTL/重启边界需 G0-14。
- G0-1..15 全部未真机：prepend 多监听/后注册 ask、PTC/子代理 ALS 传播、curator 真 timer、condense 真写回、curator.view report 三态、feedback/report 降级、模式保存/回读/恢复默认、loader 对 disabled review 保留配置（entries() 保留 vs strict get undefined）、turnEnd 后重读 snapshot 的 TOCTOU、轮中加载。
- H1/M1/M2/M3 的后果为源码/类型推演，未写实现复现（本轮只读、未实现、未运行）。
- 真实模型/桌面/8 语母语/390/暗色/读屏未验；外部边界已写入 v18:36、:186、:239，发布记录仍待确认。

## 仍成立（v18 已修对、应保留）

- **signals 来源**：v18:81 的 deliver 参数已含 `signals`，并声明 `TurnEndInput` 用 `signals`、由 `TurnState` 提供；`TurnSignals` 5 字段与源码一致；`auto-delivery.ts` 90–120 行的方向可行（除 messages 外）。
- **observe 单一返回**：`observe(ev: TurnFeedEvent): TurnState|undefined`，不再有 `void` 版本（v18:78、:89）；`take/discard/sweep` 的接口形状清楚（`take` 调用点与 `sweep` 时机仍需按低项补）。
- **非 completed × 非前台已统一**：I2（v18:26）、§3.2（:82）、矩阵（:205）三处均为“audited 非 completed 一律既有 turnEnd（含非前台）；非审计×非 completed 顶部静默；非前台×completed 静默”，与现 `rows/review.ts:175` 的审计范围及 `service.ts:339-382` 的债务/notice 语义一致。
- **未审计顶部 discard**：`deliverCompletedTurn` 第一行 `if(!deps.audited(sessionId)){deps.discard(sessionId);return}` 与矩阵 :217/:205 一致；`evaluateDelivery` 保留 `audited!==true` 仅作纯函数单测可接受。
- **off/disabled/非前台/readError 的主干顺序**（除 M2 的 readError×disabled/inject）：`off→legacy` 不预读 settings；`off-by-switch` 走既有 `turnEnd`；completed 非前台静默（即使 readError/disabled）；non-completed 先于前台——主干与矩阵 :192-218、I2 一致。
- **reader 主体**：`WhitelistReader {get; isReviewActive(): boolean}` 必填；`isReviewActive: () => safeGet(ctx)('evolutionReview') !== undefined` 惰性；inactive→off 快照 `{state:'off',models:[],count:0,invalidCount:0,rawMode:undefined,modeOn:false}`（即使 entries 保留旧配置）；写门/curator/auto 共用 reader（除 M1 的 §3.1 旧句）；G0-9 三探针×写门/curator/auto 的设计正确。
- **写门**：`rows/runtime` 在 `ctx.provide('evolution')` 前 `attachModelPolicyGate`，先检查 `ctx.on/ctx.effect`，失败即抛 Error、runtime apply 失败、不提供 `evolution`；`platform/model-policy.ts` 不 import domain/rows；`exec.name/exec.arguments`、`exec.agent?.session` 映射与源码一致；`prepend` 在 rc5 存在（auto-review 先例 `packages/experimental/auto-review/src/index.ts:745`）；`evaluateToolGate` 只读集合 `inspect/list/review` 与 `SKILL_ACTIONS` 14 项（`domain/skills/skill-write-service.ts:51`，R46 实核）一致；ALS 无上下文返回 undefined 非 UNKNOWN 的分界写清。
- **curator gate 真值表/文案**：off→legacy 不调 `readGovernanceRoute`；on→读 route，抛错→`route-unreadable`（不误报 read-error）；route∈models→allow；10 组 op×reason 文案、`llm.message` 唯一显示载体（除 M3 的合成/锚点问题）、`reportRunId` 三态、`feedbackDegraded`/`reportDegraded` 分层、`safeReviewView` 包整个 view、`readError>degraded>query error`、`viewStatus` 四态、inactive 不冻结 8 字段——语义自洽，G0-7/11/12 覆盖合理。
- **账与发布边界**：C2 不动 + V1 显式 DCR；`z.any()` 两键；`{m}`/`{savedNamesFull}`/`{disallowed}`、`modeOn` 三态、`evaluateEnable`、`whitelistFailureReason` 收口；`SERVICE_NAMES` 只加 `evolutionCondense`；`v0.78.0` 不移动、fresh profile、真实模型发布硬门、外部边界（文件/shell/run_code/外部同步旁路等）均在文档内。

## 替代 / 更优解

1. **H1 推荐 (a)**：turn-pipeline 真正拥有 6 类携带载荷的判别联合事件与 `messages: unknown[]`，`observe(turn-end)` 无态时合成 `started:false` 空态返回；rows 只做“归一→映射→喂→取→deliver→通知”。这样 deliver 的 `{turn,messages,signals}` 都由同一 TurnState 提供，types 可构造、aux 有真实父消息、`started=false` 可达、`take` 可删、`清理 accumulators` 消失，rows/review 125–140 才可信。若选 (b)，必须把 `messages`/`signals` 显式放回 deliver 参数、rows 保留 accumulator、行数账与 deep-run 预案重算——不推荐，因为会把刚拆出的 domain 状态机又掏空。
2. **M1**：`row-kit.ts` 直接导出 `createWhitelistReader(ctx: RowContext, port: ConfigPort): WhitelistReader { return { get: (key) => port.get(key), isReviewActive: () => safeGet(ctx)('evolutionReview') !== undefined } }`；§3.1 删“get 走 liveConfigPort”，改为指向 `rows/runtime.ts:50` 的产物；G0-9 假 port 四格 + 真 liveConfigPort 集成各一。
3. **M2**：把“不可读（readError）先于 settings/disabled/inject”写成一条显式优先级（与 v18:85/矩阵一致），I2/§3.2 注记/矩阵同步；G0-13/14 加 `readError×disabled×foreground`、`readError×inject` 断言。
4. **M3**：`#nominate` 加第三态 `skipped`；`run()` 映射为 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}`；`run().message` 二选一写死（建议 skip 时直接等于 `llm.message`，否则两者并存会出现“唯一载体”与实际输出不一致）；`report()` 锚点改 `service.ts:268`，`report.ts:100` 只加 union 成员；G0-11 逐字断言 10 组 + run/ResultCard/`curator report` 三处的 skip message。
5. **预算**：按 H1 定稿后先落 G0-10 AST 真跑再冻结 rows/platform 区间；rows 超 1470 迁 `runDeep`、超 1500 停下 DCR；platform 爆 routes 600 或总 4000 直接 DCR，不把“并入 routes”当总行数减项。

## 必须修清单（回 v19 / 进入实现前）

1. **H1**：补 `messages` 的完整产出链与类型——`TurnFeedEvent` 携载荷（或 rows 持 accumulator 并显式传入 deliver）；`TurnState.messages` 改为 `unknown[]`；定义 `observe(turn-end)` 无态合成 `started:false` 的契约；删/定位 `take` 与“清理 accumulators”；同步 rows 行数账与 G0-13/14。
2. **M1**：删除 §3.1“get 走 liveConfigPort”的旧句，唯一写 `createWhitelistReader(ctx, port: ConfigPort)` + `get: key => port.get(key)`（port 为 `liveConfigPort(configEditor)` 产物）；G0-9 假 port 四格。
3. **M2**：写死 `readError` 先于 settings/disabled/inject；修 I2 与 v18:80 重叠注记；矩阵补 `readError×disabled`、`readError×inject` 两行；G0-13/14 断言。
4. **M3**：`#nominate` 第三态与 `run()` 映射写死；`run().message`/ResultCard/`curator report`/`normalizeCuratorRun` 的 skip 载体规则写死；修正 report 锚点（`service.ts:268` vs `report.ts:100`）。
5. **低项**：L1 行数区间与 routes −4 假设按实改写；L2 G0-13 加 TOCTOU 断言；L3 四调用点/reader 实例写清；L5 补 `createPorts` 第 4 参变动；其余低项随手修即可。
