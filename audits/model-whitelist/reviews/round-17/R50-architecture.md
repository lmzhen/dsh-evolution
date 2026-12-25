# R50 架构 / 长期最优 / 反屎山 评审（round-17）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v18.md`（实测 sha256 `719ac387…aca0e7f`，与送审一致）；`COPY-DECK.md`（`81c4ec9e…f7d487a`，与送审一致）。
- 源码：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`，`git status --short packages` 为空；`D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方法：只读源码核对 + 设计逐条对账；未运行宿主/浏览器/安装。不引用未亲核的他人结论。

## Verdict：**changes-required**

存在 2 项高/中阻塞：v18 的 `TurnFeedEvent`/`TurnState` 契约在类型与数据上都不足以驱动 `deliverCompletedTurn`/aux push（会丢 aux 证据与 completed 语义）；以及 reader/`liveConfigPort` 的“全键 readError=fail-closed”硬声明与 HEAD 源码不符。另有 notice 归属、纯函数顺序、预算算术等中/低问题。必须回改后再送全新评审。

## 高/中/低清单

### 高（阻塞）

**H1（高，turn-pipeline / auto-delivery 契约不闭合，类型不可构造）**
- v18 定义 `TurnState {started; routes; last?; turn; messages:number; signals}`（`MODEL-WHITELIST-DESIGN.v18.md:89`），并称 `deliverCompletedTurn(deps,{sessionId,session,reasonKind,turn,messages,signals})` 的 `turn/messages/signals` **由 pipeline TurnState 提供**（`:81`），`aux push 用 messages/pinned`。
- 但 aux 路径的 `messages` 是**证据消息数组**而不是数量：现有 `auxQueue.push(sessionId, plan, turn, messages)` 保存 `unknown[]`（`packages/evolution/src/domain/review/aux-queue.ts:7-20,58-60`），`deliverAuxReview` 把它作为 `boundary.messages` 传给 review.run（`domain/review/aux-delivery.ts:40`），`createReviewPorts` 再逐条 `parentText` 抽出 user/assistant/tool-call/tool-result 文本作为模型输入（`platform/review-aux.ts:60-67`）。现有 rows 正是边收事件边 `acc.messages.push(data / data.message / tool-call / tool-result)`（`rows/review.ts:193-214`），再 `auxQueue.push(..., acc.messages)`（`:146`）。
- 而 v18 的六类 `TurnFeedEvent` 只带 `route?/chars?/toolCalls?/memory?/skill?/toolCalls?`（`:78`）：`user`/`tool-call`/`tool-result` **没有消息体、name、arguments、data**；`TurnState.messages` 又是 `number`。用 v18 的输入既拼不出证据数组，TS 也不能把 `number` 当 `unknown[]` 传给 `auxQueue.push`/`deliverAuxReview`。按字面实现只有两条路：aux 拿到空/错类型 evidence，或 rows 另存一份消息数组（等于把累加器拆成 domain/rows 双写，与“pipeline 承接累加器”和反双写目标相反）。
- 同一个契约还缺 **`reasonKind`**：`TurnFeedEvent` 六类字段和 `TurnState` 均无 `reason`/`reasonKind`/`completed`，但 `deliverCompletedTurn` 的入参有 `reasonKind`（`:81`），且 I2/§3.2 全部分支（非 completed→原 turnEnd、completed 非前台→静默、completed 才走白名单）都以它为准（`:26,82-84,205`）。现有 listener 从 `turn/end` 的 `data.reason.kind ?? 'completed'` 取（`rows/review.ts:218-220`）。v18 未说明谁提供、如何映射。
- 最小修正：把证据消息与 `reasonKind` 纳入契约并二选一写死所有权：
  - 方案 A（推荐，保持 domain 承接累加器）：`TurnFeedEvent` 的 `user/assistant-message/tool-call/tool-result` 增 `message?:unknown`（或 `evidence`），`TurnState.messages: unknown[]`（证据数组）**另设 `messageCount:number`**；`turn-end` 增 `reasonKind:string`（rows 从 `data.reason.kind` 默认 `completed`）；`observe(turn-end)` 返回的 `TurnState` 带 `reasonKind`。
  - 方案 B（若坚持 `messages:number`）：`deliverCompletedTurn` 不得从 TurnState 取证据数组，需明确 rows 保留 `evidence` 并在调用时传入，同时删除“pipeline 承接累加器/不双写”的表述；不推荐。
  - 两种方案都要在 G0-1/G0-13 加“aux 收到的 boundary.messages 含 user/assistant/tool-call/tool-result 且与迁移前逐项等价”的断言。

### 中（阻塞）

**M1（中，既有 notice-window 行为在迁移中无归属）**
- v18 说“不新增 raw、不改 tool-events”“rows 薄 listener：归一/audited probe/映射/observe/take/discard/deliver”（`:89`），六类事件里没有任何 notice/claim 标记；但现有 listener 对 `user-message` 先识别插件注入的 review notice（`isReviewNotice`），命中后调 `review.noticeEvent(sessionId,{kind:'claimed',...})` 并**直接 return**（`rows/review.ts:185-197`），不计入 userChars/messages；注入点在 `:151-164`。
- 若新 listener 把 user 事件直接喂 `observe` 并累加，就会把 review notice 当作用户消息计入信号，并丢失 `claimed` 结算（notice 窗口/debt 行为改变）；v18 只在 I2/skip 写“既有 notice/aborted/pending debt 按原样”（`:26,82,87`），没有给出承载点。属于“保留现有 notice/debt 行为”未闭合。
- 最小修正：在 rows 薄 listener 的映射层显式规定：`user/message` 且 `isReviewNotice(...)` → 仅 `review.noticeEvent(claimed)`，不构造 `TurnFeedEvent.user`、不调用 observe（或给 `TurnFeedEvent` 增 `noticeClaimed` 并规定其不累加），并把该分支列入 G0-13 的 aborted/notice/pending 矩阵。

**M2（中，reader/readError 的源码事实错误 + fail-closed 声明不成立）**
- v18 §2 写“`liveConfigPort.get` 全键抛（`row-kit.ts:105-122`）”，并据此在 I5/矩阵主张“全键 readError 属 fail-closed 非 off”（`:25,50,193`）。
- 实测 HEAD：`liveConfigPort` 在 `packages/evolution/src/rows/row-kit.ts:114-132`；`get` 不抛：`entriesOf` 在无 `entries` 函数时返回 `[]`（`:93-98`），`nested` 在缺行/缺键时返回 `undefined`（`:100-107,116-121`）。唯一 `.ts` 生产实现就是 `rows/runtime.ts:50` 的 `liveConfigPort(configEditor)`；`host.config` 即它。
- 因此“整份配置读不到”只有在 `configEditor.entries()` 自身同步抛错时才会让 `get` 抛；当 review 行仍 active 但其配置条目从 entries 消失/缺失时，`readWhitelist` 得到 `mode=undefined/list=undefined` → **off**（写门放行、auto 走 legacy、curator legacy），不是 `on-invalid+readError`。G0-12 已承认“选择性单键错不可由真实 port 产生，只在 ports 层注入”（`:231`），但没有承认整键缺失同样落到 off，也没有为“active 但配置缺失”定义 fail-closed。
- 这既是事实错误（引用的行号与行为都不对），也是安全边界问题：用户硬标准不允许“未验证硬声明/静默失败”。同时 §3.1 仍写 `get` 走 `liveConfigPort`（`:64`），§3.3 才纠偏为“直接包 ConfigPort、不再调 liveConfigPort(config)”（`:99`）；若按 §3.1 字面再包一层，`entriesOf` 对 ConfigPort 取不到 `entries()` → 恒 undefined → 恒 off，形成静默失效。
- 最小修正：① §2/§3.1 改为与代码一致的唯一表述：`createWhitelistReader(ctx, port: ConfigPort)`，`get: key => port.get(key)`，**禁止**再传 `liveConfigPort(config)`；② 定义“active 但配置不可读/缺失”的可观察判定（例如 `port.snapshot()` 不含 `review` 键，或 reader 加 `hasRow()`/`readable()`；注意 distinct from 合法 `off`），并使其进入 `on-invalid+readError` 或明确写为“随模块关闭=off”的已认可边界；③ G0-12 增加真实 port 场景：entries 缺 review 行、entries() 抛错、review active 三组断言；G0-9 三探针不能替代这一组。

**M3（中，turn-pipeline 的 `sweep`/`take` 生命周期未落到调用点）**
- v18 只写“`sweep(now)` 由 rows 在 TTL/容量时机调用（不是 debt sweep）”（`:89`），没有给出 rows 何时调用（turn-start？每次事件？定时器？）；`take(sessionId)` 只写“兜底取走”，同样没有调用点。现有 `TurnAccumulatorStore` 在每次 `set` 时用 `Date.now()` 剪枝（`domain/review/turn-accumulator-store.ts:13-17,25-38`），且依赖 rows 每次事件 `set` 才会触发（`rows/review.ts:182,195,202,211`）。
- 新设计把累加器移进 domain、只留 `sweep(now)`，若 rows 只在 audited turn-start 调（现有 `sweepDeadSessions` 位置，`:180-181`），则非审计/异常中断（没有 turn-end）会话的状态只能等下个 turn-start；而行数量/消息数组被设计成证据载体后，泄漏面更大。必须写明调用合同：例如 `observe` 内部在每次喂入时按注入的 `now()` 触发 TTL/cap `sweep`，或 rows 在 listener 顶部无条件调用 `sweep(host.now())`，并在 G0-1/13 用“无 turn-end 的 aborted/进程内会话”断言 30 分钟/1024 上限生效。`take` 要么给出调用点（如异常兜底路径），要么删掉，避免死 API。

**M4（中，预算算术不成立/偏乐观）**
- 实测基线：rows 1492、platform 3891、domain 18928、shared 2659、`rows/review.ts` 227 非空行（与 v18 一致）。
- rows：把 227 行换成 125–140 行后是 **1390–1405**，再加“其他 +46–73”得 **1436–1478**；v18 写 `≈1395+46–73≈1441–1468`（`:55,89,225`），少算约 10 行且把中间值当端点。若 review=135 且其他=73 → 1473 > 1470 目标，但 v18 只在 review=140 时触发迁 `runDeep`；“目标 ≤1470”不自洽（硬 1500 仍可能守住）。
- platform：逐项净增最小 35+17+15+5+3−22+2=**55**，最大 50+20+25+8+6−22+4=**91** → 3946–3982，不是 +51–87/3942–3978；所谓“余 22”实际最坏余 18。随后“>3978 删 view-degrade 省 8–10”的兜底仍可能压回 ≤4000，但触发阈值与账不一致，且“净省 8–10”是未验证估计（feedbackViewOf 12 行并入 routes 也会增加 routes 行数，而 routes 申报净 −4 依赖 report 内联）。
- 另：`rows/review.ts` 的 125–140 还隐含现有 `messageTextChars`(16 行)/`emptyTurn`/`recordOf` 在 rows 侧的归属未定；若为 `TurnFeedEvent` 预计算 chars，这些辅助函数留在 rows 还是迁 domain 未列文件，140 上限偏乐观（与 H1 方案 A 一起重算）。
- 最小修正：按区间端点重算并在设计里写“最坏组合”；把“目标 ≤1470 或先迁 runDeep 14”改为无条件门（rows/review ≥130 即先迁），G0-10 以 AST 实测为准；明确 chars 计算与 evidence 归属哪个文件。

### 低（不阻塞但建议修）

**L1（低，`evaluateDelivery` 顺序自相矛盾，`audited` 分支实为死代码）**
- `:80` 的纯函数顺序是 1 off→legacy、2 非前台→skip、3 `audited!==true`→skip、4 disabled→off-by-switch……而 `:81` 的 deliver 顶部已先 `if(!audited) return`，`:84` 调 `evaluateDelivery` 时固定 `audited:true`。于是 off×unaudited 在纯函数中返回 legacy，不是第 3 步写的 `not-audited`；第 3 步只在 `state!==off` 时可达，且生产调用永不触发。“纯函数保留 audited 分支供单测”并不自洽。
- 建议：二选一并全文同步：要么把 `audited` 从 `evaluateDelivery` 删除（唯一审计点在 deliver 顶部，与 `:26` I2 一致）；要么把 audited 检查前置到 step 1 之前并在 deliver 中不提前返回。矩阵 `:217`（未审计静默）与 `:192`（off legacy）在 off×未审计 上也要给唯一答案。当前 deliver 顶部返回与矩阵一致（静默），但纯函数单测会锁出相反行为。

**L2（低，行号/措辞陈旧）**
- `:50` 的 `row-kit.ts:105-122`、`:64` 的 `row-kit:114–132` 与现文件不完全对应；`rows/runtime.ts:50` 是 `const config = liveConfigPort(configEditor)`，`host.config` 是字段（`:69`），`:51` 是 `commandsEnabled`。建议统一引用 `row-kit.ts:114-132` 并同步 §3.1/§3.3。
- `:99` 写“`createWhitelistReader(ctx, port: ConfigPort)`”，`:64` 写 `(ctx, config)`；建议统一参数名与类型。
- `deliverCompletedTurn` 入参含 `session`，但 deps 已有 `isForeground`；谁计算前台（`session.header?.origin` / `isJobChildSession`）未说明落在 rows 还是 domain auto-delivery。建议写明 `isForeground(sessionId)` 由 rows 注入、`session` 可删，避免 domain 触碰平台 session 形状（I8“零 platform”）。

**L3（低，G0/文档小项）**
- 设计末尾 `§6` 标题仍写“（v13）”（`:236`），评审历史“本文件 v17”（`:259`）陈旧；不阻碍实现但交付前应清。
- `fn.ge80` 29/30：v18 允许“抽 SettingsLayout ≤90”又写“SettingsLayout 若 ≥80 则不抽”（`:223`），而 SettingsPage 已 80；若两者都 ≥80 会新增槽位到 30/30；建议明确“只允许 29 个函数 ≥80；SettingsPage 超 100 时优先拆 <80 的纯展示子组件，不新增 ≥80 槽”，以 G0-10 AST 为准。
- `TurnState` 注释“messages 与 5 字段 signals”与 `signals` 已有 `toolCalls/userChars/assistantChars/memorySignal/skillSignal`（`domain/review/model.ts:24-30`）；修正 H1 后避免双重计数（`TurnFeedEvent.toolCalls?` vs `signals.toolCalls`）。

## 实锤 / 需验证

**实锤（已亲核）**
- v18/COPY-DECK sha256 与送审一致；HEAD `7befffaa3`，源码无未提交改动。
- 基线数字：rows 1492、platform 3891、domain 18928、shared 2659、rows/review 227、routes 590、review service 573。
- aux 证据链：`aux-queue.ts:7-20,58-60` → `aux-delivery.ts:36-42` → `review-aux.ts:60-67`；`rows/review.ts:146,193-214` 构造/传递 `acc.messages`。
- `TurnEndInput` 必填 `turn/signals`、`reasonKind?`（`domain/review/service.ts:104-110`）；`turnEnd` 以 `reasonKind ?? 'completed'` 判 completed（`:342`）。
- notice 分支：`rows/review.ts:185-197`；注入 `:151-164`。
- reader 事实：`row-kit.ts:93-132`；`rows/runtime.ts:50,69`；`ConfigPort` 只有 `liveConfigPort` 一个生产实现（`grep` 全 src）。
- prepend 机制可用：`vendor/cordis/src/events.ts:318-333`（`unshift`）、`:351-354`（`on(name, listener, options)`）；先例 `packages/experimental/auto-review/src/index.ts:745,785`；`tools/pre-execute` 是 waterfall（`packages/core/tools/src/events.ts:18`）；`ToolExecution.arguments/agent`（`packages/core/tools/src/contracts.ts:249-262`）；`PreToolDecision.deny{reason,info}`（`:481-485`）。
- `isReviewActive` 惰性可解释 runtime 在 `provide('evolution')` 前挂 gate（`rows/runtime.ts:68-73`）；但必须真的惰性，G0-9 要测。

**需验证（未亲核/待 G0）**
- rc5 `modelSelection.lastUsed` 投影、`Session.requestHeader()` 的确切字段与调用方式（v18 引用 `model-selection.ts:73-91`、`session-projection/index.ts:561-579`、`session.ts:189`）；`rows/runtime` 注入的 `readLastUsed`/`readRequestHeader` 在 evolution 源码中尚无同名 helper，需在设计里指明新函数落哪个文件（当前文件清单未列）。
- `exec.agent?.session` 在 PTC 嵌套调用/无 agent 调用中是否稳定存在（G0-1/G0-8）。
- `ctx.get('evolutionReview')` 在同一 row `provide` 后是否立即可读、跨 row 时序（G0-9 三探针）。
- 全键 readError 的真实触发路径（`configEditor.entries()` 何时抛）；否则 `on-invalid/readError` 仅为注入态。
- 所有 UI/G0-1..15 真机项（按 v18 §6 未验）。

## 替代方案 / 推荐

1. **累加器契约（H1）**：推荐方案 A：domain `TurnState` 持有 `routes/last/turn/reasonKind/signals/evidence: unknown[]/messageCount`，`TurnFeedEvent` 携带 `message`/`reasonKind`；chars 计算放 shared/domain 纯 helper（或 rows 预计算后传 `chars`，但 evidence 必须原样传）。这样 domain 承接全部轮次状态，rows 只做平台形状→domain 事件的映射，单一写者、可 TS 构造、可单测。不要为省 10 行把 evidence 留在 rows 形成第二份状态。
2. **notice（M1）**：映射层显式过滤 claim，并给 `TurnFeedEvent` 一个 `noticeClaimed`（不累加）或在 rows 调 observe 前分流；把它写进 G0-13 的 notice/aborted 断言，避免迁移后悄悄把 notice 计入 userChars。
3. **reader（M2）**：一个 `createWhitelistReader(ctx, port)` + `get: key=>port.get(key)` + `isReviewActive`；reader 增加“配置行是否存在/可读”探测（`port.snapshot()` 含 `review` 键或显式 `hasRow`），把“active 但无配置行”定为 `readError`（fail-closed）或明确改为模块关闭；不可把两种语义混在 `undefined→off`。同时用真实 `liveConfigPort` 写 G0-12 的缺行/entries 抛错用例，而不是只造端口。
4. **预算（M4）**：把 rows 预算改为区间端点公式并在设计阶段就决定是否迁 `runDeep`（建议直接迁，rows 回到 1400 左右，别把 14 行当“条件后置”）；platform 按 55–91 重算并预留 4000 硬顶的兜底顺序；把 `messageTextChars`/evidence 归属计入文件表。G0-10 AST 必须真跑，不以估算代替。
5. **纯函数顺序（L1）**：单调顺序建议：`audited!==true`（若保留）→未完成→`off→legacy`→非前台→disabled→inject→model 判定；或删 audited 参数。用一张真值表（off/on × audited × completed × foreground × disabled）锁唯一结果，避免 deliver 与 evaluate 两套顺序。

## 仍成立（v18 中已核且成立的部分）

- 写门挂载思路（root `tools/pre-execute` + `{prepend:true}` + `ctx.effect` disposer + attach 失败在 `provide('evolution')` 前抛错）在 rc5 机制上可行；`exec.name/arguments`、`agent.session`、`deny.info` 与源码一致；多 prepend 顺序边界与 G0-3 已显式。
- `createTurnPipeline` 的纯状态机职责、六类事件覆盖平台 `normalizeSessionFeedEvent` 的六种（`tool-events.ts:406-421`）、`turn-end` 后删态、未审计也 observe 后 discard 的清理方向正确（前提：按 H1/M1/M3 补契约与调用点）。
- 写门用 `isReviewActive` 做“review 行未挂载→off”的惰性判定方向正确；`safeGet` 柯里化语义与 `row-kit.ts:67-69` 一致。
- rows/review 旧监听器确实先 `sessionAudited` 再归一（`rows/review.ts:175-177`）；新设计改为“先 observe 再审计/交付”并抽出 `deliverCompletedTurn` 顶部 guard，是消除重复审计逻辑的正确方向。
- 预算硬上限意识、G0-10 AST 门、Slice 1–3 分层、真实模型发布硬门、C2/V1 显式 DCR 的方向成立；但估算需按 M4 重算。
- `curator` 的 `#settings` 预读在 catch 外（`rows/curator.ts:66-71`）确为现网问题，v18 把它一起包进 try/catch 的修法正确。

## 未验证

- 本次未运行任何宿主/测试/安装；G0-1..15 全部未验证。
- 未逐条核对 `row-kit.ts` 以外引用的 `agent.ts:548-575`、`message.ts:192-195`、`model-selection.ts:73-91`、`session-projection/index.ts:561-579`、`session.ts:189`、`routes.ts:233`、`view-degrade` 等精确行号；按“引用须回查”原则，实现前需以 HEAD 重新 grep 对齐。
- `analysis` 中提到的 `Context.on` 第三参类型在 `RowContext` 里的结构声明（v18 计划补 `on?`）尚未落码；`ctx.on(...).call` 的 this 绑定、`ctx.effect` 返回值在 rc5 中的真实行为需 G0-3 真机确认。

## 必须修清单（回改 v19 后重送全新评审）

1. **H1**：`TurnFeedEvent`/`TurnState` 增证据消息 `unknown[]` 与 `reasonKind`，统一 `messages` 语义；`deliverCompletedTurn`/aux push 的 TS 契约写死；G0-1/13 断言 evidence 与迁移前等价。
2. **M1**：给 review notice 的 claim/排除路径明确归属（rows 映射层或 `noticeClaimed` 事件），不累加、不丢 `noticeEvent(claimed)`；G0-13 覆盖。
3. **M2**：纠正 `liveConfigPort.get` 事实与 `get` 写法；明确“active 但配置缺失/不可读”的判定与 fail-closed 语义；补真实 port 的 G0-12 用例。
4. **M3**：`sweep(now)`/`take` 给出确定调用点与无 turn-end 会话的 TTL 断言或删除 `take`。
5. **M4**：rows 1436–1478、platform 3946–3982 重算；迁 `runDeep` 的条件/阈值与 chars/evidence helper 归属写死；预算以 G0-10 AST 为准。
6. **L1**：`evaluateDelivery` 与 deliver 的顺序/`audited` 参数二选一，矩阵与单测一致。
7. **L2/L3**：行号/参数名/`§6(v13)` 清理；`fn.ge80` 槽位策略收紧。
