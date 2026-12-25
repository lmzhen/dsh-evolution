# R53 架构 / 长期最优 / 反屎山 评审（round-18）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v19.md`（实测 sha256 `16d487a9…c7323c8ae`，与送审一致）；`COPY-DECK.md`（`a5e36b20…7a5d7dc01`，与送审一致）。
- 源码：`D:\dsh\dsh-evolution-1.0`（`git status --short packages` 空，HEAD `7befffaa3`）；rc5 源码 `D:\dsh\_lab\rc5-source`（`42235f12`）。
- 方法：只读源码逐条对账 + 只读运行 `packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json`（exit 0）。未运行宿主/浏览器/安装；不引用未亲核的他人结论。

## Verdict：**changes-required**

存在 3 项中阻塞（无高）：**M1** `TurnFeedEvent` 仍不是 rows 可构造、语义唯一的契约（user 事件无 `turn` 来源、notice claim 拿不到当前 `turn`；assistant 路由双写；证据数组“与现网等价”不成立）；**M2** `rows/review.ts` 125–140 行的预算明显偏乐观，rows 硬上限 1500 在实际可实现行数下不闭合；**M3** “唯一顺序”总则与 I2/§3.2 详述/矩阵在 `readError` 相对 non-completed/off/非前台 上互相矛盾，纯函数 `evaluateDelivery` 又与 deliver 的预判不同。其余为低项。v19 对上一轮多数问题（reader 事实、curator skip/报告、CondenseService、平台预算、C2/V1 账）的方向与算术已闭合，但上述三项必须回改后再送全新评审。

## 高（阻塞）

（无）

## 中（阻塞）

### M1（中，pipeline 契约不闭合：不可构造 / 双源 / 证据不等价）

**1a. `turn` 在非边界事件上无来源，notice claim 取不到当前 turn。**
- v19 `:78,89`：六类 `TurnFeedEvent` **全部**带必填 `{sessionId,turn}`；`user/message` 由 rows 在映射前 `isReviewNotice` → `review.noticeEvent(claimed)` 并 return，“不喂 observe”。现有 rows `rows/review.ts:185-197` 的 claimed 传 `turn: acc.turn`，而 `acc.turn` 只来自 `turn/start`（`:182`）。
- rc5 源码：`SessionEventMap['user/message'] = UserMessage`（`packages/core/session/src/types.ts:310`），`UserMessage extends MessageBase`（`packages/agent/llm/src/message.ts`），**无 `turn` 字段**；只有 `turn/start`、`turn/end`、`assistant/message`、`tool/call`、`tool/result` 的 data 带 `turn`（`types.ts:289,298,341,361,375`）。而 `turn` 已随累加器移入 domain（v19 `:78,89`），`createTurnPipeline` 只导出 `observe/take/discard/sweep`，**没有任何读取当前 turn 的 API**（`take` 会删态，不能当 peek；`observe` 只在 turn-end 返回 state）。
- 结果：rows 构造 `{kind:'user'}` 只能伪造 `turn: 0`；notice claim（不在 observe 路径）连伪造对象都没有，只能传 0。这不只是“字段不准”：notice 的 `claimed.turn` 进 `noticeAfter` 存为 `notice.turn`（`domain/review/model.ts:138`），`turnEnd` 以 `input.turn >= outstanding.turn` 结算（`service.ts:346`）；当前实现传的是真实轮号，按 v19 实现要么错要么在 rows 另存 `Map<sessionId, turn>`（= 与 domain 双写 turn，正是要消灭的东西）。`take` 在全文无调用点（“兜底”不是调用点）；旧 `accumulators.clear()`（`rows/review.ts:129`）的替代也没有：`discard(sessionId)` 需要 id 集合，rows 不再持有；`lifecycle.dispose`/HMR 时 pipeline 状态无法整体清空，证据数组（比旧 store 更重）存在残留风险。
- 最小修正：① 非边界四类事件去掉 `turn`（或改可选、domain 只用状态里的 turn；turn-end 的 `turn` 作为权威重置）；② 给 pipeline 增 `currentTurn(sessionId)`/`peek(sessionId)`，或把 notice claim 纳入 pipeline 事件（如 `{kind:'notice-claimed', message}`，由 pipeline 用当前 state.turn 调注入的 `noticeEvent`），并把 `turn` 写进 G0-13 断言；③ `take` 删掉或给出唯一调用点；④ 增 `clear()/dispose()` 并在 `ctx.effect` teardown 调用，G0-13 加“无 turn-end + row dispose 后无线程/状态残留”。

**1b. assistant 路由双源。**
- v19 `:78` 事件同时带 `{route: ModelRoute, message: unknown}`，紧接着说“assistant-message→**message.source** 保序去重/更新 last”。既有 `assistant/message` 的 `data.message.source` 为 `{kind:'model',provider,model}`（rc5 `agent.ts:549-558`、`llm/src/message.ts` `createAssistantMessage`），而 `data` 自身也带 `turn`。事件已携带类型化 `route`，domain 再解析 `message.source` 就有两个真相源，可被构造出不一致；且 `route: ModelRoute` 不可空，**无法表达“assistant 消息路由缺失/非法”**——按“所有 assistant 路由非空且在白名单”，rows 遇到非法 source 只能跳过（会把弱/未知轮误判为命中）或伪造路由。`route` 必填还允许 rows 把 source 校验推给 domain 或反之，职责未定。
- 最小修正：二选一并写死：A（推荐）`assistant-message {message}` 不带 route，domain 用唯一的纯 `routeOfAssistantMessage(message)` 抽取，非法即令 `routes` 含“未知”哨兵/`unknownRoute=true`，结果 `model-unknown`；B `{route: ModelRoute | null, message}`，domain **只读 `route`**，`null`→model-unknown。G0-2 加“source 缺失/非 model/空 provider/model”用例。

**1c. “证据数组与现网 TurnAccumulator 等价”不成立（按事件字段逐项对账）。**
- 现网 `rows/review.ts:193-214`：user→`messages.push(data)`（整条 UserMessage；`messageTextChars(data)`）；assistant→`data.message`；tool-call→`{role:'tool-call', name: data?.name, id: data?.id ?? data?.callId, arguments: data?.arguments ?? data?.input ?? data?.args}`；tool-result→`{role:'tool-result', data}`，其中 **`data` 是整个 platform event data**（含 `turn/step/message/error?/meta?`，rc5 `types.ts:375-385`）。
- v19 `:78` 的 tool-call 只带 `{name, arguments}`，**丢 `id/callId`**；tool-result 只写 `{name, data}`，未定义 `data` 是整条 event data 还是 `data.message`（若取 `data.message`，`parentText` 的 `[tool-result] JSON.stringify(data)` 内容会变，`review-aux.ts:31,60-62` 的模型输入不再等价）。
- 影响：`parentText` 对 tool-call 只用 name/arguments（`review-aux.ts:30`），文本近似等价；但 `boundary.messages` 落在 `run()` 与 `aux-queue` 快照里，`id` 丢失使“逐项等价”声明为假；tool-result 的二义性让实现者只能猜。另有 `arguments` 的旧回退（`data.input ?? data.args`）未在映射层写死。

**1d. `tool-result` 的 `name` 字段**：平台 `tool/result` data 无 `name`（`types.ts:375-385`），v19 事件要求 `name: string`；rows 要么从当前 turn 的 `tool/call` 配对（需额外状态），要么传占位符，又是未定义。**合并 1a–1d 的最小修正**：在 §3.2 用一张 6 行映射表写死“平台字段 → 事件字段 → 证据对象”，tool-call 带 `id`（或明确证明 id 不进入任何消费者并删掉“等价”措辞），tool-result 明确 `data`=整条 normalized data 且 `name` 可空/取自配对；G0-1/G0-13 用 `JSON.stringify`/deep-equal 对 user/assistant/tool-call/tool-result 与迁移前逐项断言（不是只断言长度）。

### M2（中，rows 预算明显偏乐观，硬上限 1500 不闭合）

- 实测基线（本机 verify-budget AST）：rows **1492/1500**（余 8）、`rows/review.ts` 227 非空行、`apply` 160 行、fn.ge80 29/30、platform 3891、domain 18928、shared 2659、client 8192。与 v19 `:55,225` 一致。
- 旧 `rows/review.ts` 227 行 = 头部/导入/接口/`recordOf`/`messageTextChars`/`emptyTurn` 约 67 行 + apply 160 行（其中 deliver 40 行、listener 59 行、累加器/生命周期 4 行、provide 8 行、setup/runDeep 41 行）。
- 按 v19 `:78,89,99` 真正要留在 `rows/review.ts` 的内容逐块数：头部 8–14、imports **20–22**（Feedback/Health/Graph/Replay/Review 5 行 + `createAuxQueue`/`isReviewNotice`/`attachToolEvents,createSessionAuditedProbe,normalizeSessionFeedEvent`/`attachReviewInboxEvents`/`createReviewPorts`/`JobManager`/`createPlatformSubagentJobPort`/`runSessionJob`/`domainHost,runtimeOf,safeGet`/`createWhitelistReader`/`createTurnPipeline,type TurnFeedEvent`/`deliverCompletedTurn`/`readWhitelist,whitelistView`/`safeReviewView`/`isJobChildSession`）、接口 4–6、name/inject/Config 3、apply setup 41（含 5 行注释与 runDeep 14；runDeep 迁出则 −14）、provide+view 包装 11–13（旧 8 + `safeReviewView`/`whitelistView` 取值 3–5）、reader+pipeline+lifecycle 4–5、auxQueue 1、**`injectNotice` 闭包 10–18**、**`isForeground` 闭包 2–4**、**deliver deps 对象 8–12**、**TTL timer 5–8**、listener+六类映射 55–70、attach 2 行。合计 **约 160–190 非空行**（已把 runDeep 迁出时为 146–176；已按现有代码的压缩密度计，未按每语句一行计）。
- 关键遗漏：`injectNotice` 只出现在 deps 列表（`:81`），**没有任何文件认领它**（platform `review-aux.ts` 只加 3–6 行；`rows/runtime` +9–12、`rows/row-kit` +12–18、`curator-wiring` 25–40、`rows/merge` 0–3 都未含）；它必须留在 rows/review（旧 `:150-169` 的 agent 查找 + `crypto.randomUUID` + `source` + `inject` + `noticeEvent(inserted)` + try/catch）。同理 `isForeground`、`readLastUsed`/`readRequestHeader`（`:99` 只在 deps 里出现，§4 无归属；`sessionProjections.getProjections(session,['modelSelection'])` 与 `session.requestHeader()` 的读取需要 import 与 try/catch，约 12–20 行）都未分配文件。`rows/runtime` +9–12 连“import + reader + gate 挂载 + 6 个 deps”都紧，容纳不下这两个 helper；`row-kit` +12–18 扣除 ~6 行 `createWhitelistReader` 后也不够。
- 因此 rows 总量：`1492 − 227 + (146..176) + (46..73)` = **1457–1514**（已假设 runDeep 迁出）；上界超硬上限 1500，目标 1470 在多数区间不成立。v19 写的“精确 1436–1478 → 1422–1464”依赖 125–140 这个达不到的 review 行数。另 `curator-wiring 25–40` 也偏紧：imports 7–8 + gate 闭包 7–9 + model 包装（available 惰性/complete/completeLegacy 各建 port）10–14 + `SkillWriteService` + write port + 两服务 8–10 + 返回 2 ≈ **34–43**；且 `rows/curator` 另需为 condense 建写端口（当前该 row 无 write 依赖），未计。
- 最小修正（与 platform 同样给兜底）：① rows/review 预算改为 **160–190**（诚实区间），`runDeep` **无条件迁出**（不再“>1470 才迁”）；② 给 `injectNotice`、`isForeground`、`readLastUsed`、`readRequestHeader`、TTL timer 指定文件归属与各自行数并计入 `rows` 总量；③ 给出硬上限兜底顺序（如把 inject/deliver 注入闭包整体移入 `platform/review-inject.ts` 或 domain 注入 `getAgent`，仍守 platform 不 import domain、rows 只做薄装配），并承诺“最坏组合 >1500 即停下 DCR”；④ G0-10 以 AST 实测为准，不接受估算代替。按当前设计，实现时几乎必然触发停下/二次搬迁，属于把预算风险后置给实现。

### M3（中，`readError` 的优先级在四处互相矛盾）

- `:80` “优先级总则”：“deliver 顶部未审计→**readError**（先于 settings/disabled/inject）→audited 非 completed 原 turnEnd→**off**→completed 非前台静默→settings 抛错→evaluate”——把 readError 排在非 completed、off、非前台**之前**。
- `:26` I2 把 readError 排在“audited 非 completed→原 turnEnd”**之后**、排在“非前台→静默”**之前**；`:84` 明确“非 off→先判前台：!isForeground→静默 return…；否则 readError/settings 后 evaluateDelivery”；`:193` 矩阵“全键 config 读错：前台 read-error skip；非前台：静默”；`:205` 矩阵“非前台×非 completed=原 turnEnd”；`:194/:196` 选择性错与 curator 门同理。即正确语义是：**audited→非completed（原 turnEnd，不看 readError）→off（legacy，不看 readError）→非前台（静默，不看 readError）→readError→settings→evaluate**。
- `evaluateDelivery`（`:80`）自身顺序又把 readError 放在第 7 步（在 disabled/inject 之后），且 deliver 在调用它之前就已走 readError skip，所以纯函数与 deliver 不是同一套顺序；`:80` 的“唯一顺序”与实际实现路径不一致。G0-13 只写“readError×disabled/inject=read-error skip”，未锁 readError×非 completed / ×off / ×非前台。
- 为何算阻塞：按“总则”实现会把非 completed 的 readError 轮从“原 turnEnd”变成 skip（不结算 notice window、不合并 pending/aborted debt、不推进 completion），也会让非前台 readError 打诊断，违反 I2/矩阵和“非前台静默”；两套单测会锁出相反行为。
- 最小修正：把 `:80` 总则改成与 I2/详述/矩阵同一串：`audited → 非completed 原 turnEnd → off legacy → 非前台静默 → readError skip → settings 抛错 → evaluateDelivery（disabled → inject → state/route）`；明确 `evaluateDelivery` 只在“前台且 settings 可读”后调用、其内部不再承担 readError 前置（或把 readError 作为参数并在第 1 步处理，与 deliver 统一）；G0-13 补三格真值表（readError×{off, 非completed, 非前台}）。I2 那句“readError 先于 settings/disabled/inject”保留但限定为“前提：audited、completed、前台、非 off”。

## 低（不阻塞，建议一并修）

- **L1 `take` 死 API / 无 `clear()`**：已并入 M1a；若按 M1a 删 `take`，pipeline 导出缩为 `{observe, sweep, discard, peek/currentTurn?, clear?}`。
- **L2 `evaluateDelivery` 的 `audited` 参数**：deliver 顶部已 guard，纯函数第 1 步 `audited!==true→not-audited` 生产不可达，仅单测可达；`:84` 已承认。保留可以，但应写明“生产唯一审计点在 deliver 顶部；纯函数的 audited 分支只服务单测”，并让单测与矩阵 `:217` 一致（未审计×off=skip 非 legacy）；目前 `:80` 第 2 步 `off→legacy` 在 `audited` 之后、总则又在 `:80` 同一行把 off 放在非完成之后，三者需一次对齐。
- **L3 重复状态/重复查询**：`view` 一行 `safeReviewView(() => review.view())` 后还要取 `v.mode` 组 `whitelistView`，需两次读 `review.view` 或写一个小包装（3–5 行）；建议直接 `const base = safeReviewView(() => review.view())` 再 `whitelist: whitelistView(readWhitelist(reader), base.degraded ? undefined : base.mode, base.degraded)`，并在 §4 文件表给 `rows/review` 计入这几行。
- **L4 `view-degrade` 归属措辞**：`:110` 说 `report()` 的 try/catch 移入 `platform/view-degrade.ts`；`:224` 说 view-degrade “仅 feedbackViewOf 12 行迁入+try/catch+degraded；routes 内联 report 四态”。两处对 view-degrade 是否包含 report try/catch 不一致；请统一（若 report 四态内联 routes，则 view-degrade 只有 feedbackViewOf，routes 净 −4 的账要重算；`routes.ts` 590/600 余 10，报告内联 8–10 行已吃满余量）。
- **L5 `z.any()` 的长期维护债**：`:63` 两键 `z.any()` 使 configForms/schema 完全放弃类型，坏值只能靠 `readWhitelist` 与 G0-6 兜；`:63` 已允许“覆盖合法 JSON 标量/数组的 union”。推荐写死 union（`z.union([z.boolean(), z.string(), z.number(), z.null(), z.array(...), z.record(...)])` 或 `z.unknown()` 等价物）并保留坏值不拒载的 G0-6 断言，减少“读侧唯一的校验权”被后续顺手加 schema 校验破坏的风险；若坚持 `z.any()`，请在 §3.1 写明“schema 永不校验此两键”作为长期约定。
- **L6 `CondenseService` 与 curator 行的耦合**：`/evolution condense` 从“直接取 llm”变为依赖 `evolutionCondense`（由 curator 行提供），curator 行禁用时由可用变 `SERVICE_UNAVAILABLE`；`:117` 已显式列为边界/G0-11。这是新增外部行为，需用户明确认可（或在发布记录写明）；另 `rows/curator` 为 write port 新建 `SkillWriteService`（runtime 已有一个实例）应写明“stateless、同 domain，非双写”，否则读代码像双服务。
- **L7 `active` 但 review 配置条目缺失/`mode` 键缺失→off**：`:29,64,240` 已显式把“随模块关闭/缺键”定为 off 并交 G0-9 三探针；这是有意的 fail-open 边界（与坏值/抛错 on-invalid 不同），请在 §1.4 外部边界中也写一句“config 条目或 mode 键被外部删除时白名单自动视为关闭（写门放行）”，避免安全评审误以为 fail-closed；同时保持“显式删 mode 键不会改名单”与 I7 一致。
- **L8 `whitelistFailureReason` 的 `config-invalid` 回退在 auto/aux 不可达**：`:69,134` 已写明仅纯函数默认；建议单测直接测 helper 三个输入，避免后续把不可达分支当 bug“修”掉。
- **L9 `rows/curator.ts` apply 行数**：当前 apply 45 行（文件 74 行）；拆 `curator-wiring.ts` 后 apply 可 <80，但 wiring 实际约 34–43 行且要新增 `SkillWriteService`、write port、两服务构造；`:89` 的“25–40”请改 30–45，否则 rows 总量又少算 5–10 行（并入 M2）。
- **L10 审计/文档陈旧**：§6 标题仍写“（v13）”（`:236`）、“本文件 v17”（`:259`）；`:55` 写 `platform/routes.ts` 590/600 而文件总行 605（非空 590 是口径，建议注明“非空行”）；`:224` 文件表未列 `domain/review/service.ts` 的 +4–6（当前 573/600，余 27；加 ALS 包装、`modelRoute` 入参后 577–579，可控，但应入表并纳入 G0-10 的 600 门）。

## 实锤 / 需验证

**实锤（已亲核）**
- 送审 sha256 与两份文件一致；HEAD `7befffaa3`，`packages` 无脏改动。
- `verify-budget --json`：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、fn.ge80 29/30、fn.applyRowMax 160/200（`rows/review.ts` apply=160）、tests.maxSpec 922/1000、scripts 7404/8000，exit 0。
- `row-kit.ts:93-132`：`entriesOf` 无 `entries` 返回 `[]`，`get` 缺行/缺键返回 `undefined`，仅 `entries()` 可抛；`rows/runtime.ts:50` 是唯一 `liveConfigPort(configEditor)`；`row-kit.ts:67-69` `safeGet` 柯里化。v19 §2 的 reader 事实与 `createWhitelistReader(ctx, port)` 直接包 ConfigPort 的修正成立。
- `rows/review.ts` 旧映射（`:185-220`）：notice claim 用 `acc.turn`；user 无 turn；tool-call 证据含 `id`；tool-result 证据含整条 `data`；`rows/review.ts:129` 有 `accumulators.clear()`；`TurnAccumulatorStore` TTL 30 分钟 / cap 1024（`turn-accumulator-store.ts:7,13-38`）。
- rc5 `SessionEventMap`（`packages/core/session/src/types.ts:282-385`）：`user/message: UserMessage`（无 turn）；`tool/result` data 无 `name`；`tool/call` data 有 `turn/step/callId/name/arguments`；`assistant/message` data 有 `turn/step/message/stream`；`createAssistantMessage` 固定写入 `source:{kind:'model',provider,model}`（`llm/src/message.ts`、`agent-loop/src/agent.ts:549-558`）；`Session.header` 存在（`session.ts:41`），`session.header.origin` 可用；`EpochHeader.config.provider/model`（`types.ts`）；`sessionProjections.getProjections(session, ['modelSelection'])`（`session-projection/src/index.ts:561`）。
- `noticeEvent` 的 `claimed.turn` 进 `noticeAfter`（`model.ts:138`），`turnEnd` `settlesHere` 比较（`service.ts:346`）；`review-aux.ts:26-43` `parentText`（tool-call 用 name/arguments，tool-result 用整个 `data`）；`SKILL_ACTIONS` 14 项（`skill-write-service.ts`），只读集合 `{inspect,list,review}` 正确；`memory` 工具只有写动作（`rows/memory.ts`），写门按工具名+action 分类成立。
- `rows/curator.ts:66-71`：`readCuratorSettings` 在 `try/catch` 外、`service.run()` 在 `catch` 内——v19 把两者一起包进 try/catch 的修法正确。
- `domain/curator/service.ts:268-282` `report(runId?)` 已支持传参；`status()` 展开 state（含 `reportRunId`）；`run()` 66 行、`#nominate` 37 行（加 gate/skip 后 47–51 与 70–71，均 <80）；`report.ts:100` 仅 `llm` 类型。`rows/curator.ts` 74 行/apply 45 行。
- `domain/skills/edit-round.ts` 已有 ALS 先例（`runWithEditRound` 包 `#executeAux`，`service.ts:565-568`）；新增 `domain/review/context.ts` 是第二个 ALS，不冲突但需与 M1a 的“唯一写入点”一起列 G0-4。

**需验证（未亲核/待 G0）**
- `ctx.get('sessionProjections')` 在 rows/runtime 的 `ctx` 上可读、`getProjections(session,['modelSelection'])` 的 wire 结果形状与 `lastUsed` 是否同步可得（G0-1）；若需异步或依赖 agent 上下文，`readLastUsed` 不能按 1–3 行的一行式估。
- `session/event` 回调里的 `session` 是否恒为带 `.header.origin` 的 Session（现 `SessionLike` 仅声明 `id`，`:…`; 需 G0-14 子代理/普通/side/rewind 实测）。
- `ctx.on('tools/pre-execute', h, {prepend:true})` 的 `this` 绑定、`ctx.effect` 返回值、多 prepend LIFO、后注册 prepend ask 不调 next、root listener 是否收到 agent-scoped/PTC 内层调用（G0-3/G0-1）；`exec.agent?.session` 在 PTC/无 agent 调用中是否稳定。
- ALS 在 aux 工具循环到平台 pre-execute waterfall 的传播（含审批/队列异步边界）、旧 aux 运行中开模式 UNKNOWN、并发两份 aux（G0-4）。
- `viewStatus`/`q.review` 的 inactive 三对照与刷新/降级注入、`safeReviewView` 包 `states()`/`home.read`/`parseJsonObject`（G0-7/12）；`curator.view` report 降级；G0-1..15 全部真机项。
- `rows/runtime.ts:51` 启动期失败路径（现 runtime apply 的 try/catch 与 `home.close()`）和 attach-failed 抛出时 Loader 的可观察性（G0-3/G0-9）。
- 全部 8 语/390/暗色/读屏/真实模型发布门（§5 Slice 3）未验。

## 替代方案 / 推荐

1. **pipeline 契约（M1）**：推荐把 domain 的 `TurnFeedEvent` 定为“只携带 domain 决策所需、且 rows 确能从平台取到”的最小字段：`turn-start{turn}`、`turn-end{turn,reasonKind}`、`assistant-message{message}`（domain 唯一解析 source，非法即 unknown-route）、`user{message}`、`tool-call{name,arguments,id?}`、`tool-result{name?,data}`；其余事件不带 `turn`，由 pipeline 状态提供。notice claim 走 pipeline 的 `notice-claimed` 事件（或 `currentTurn` 读口），避免 rows 存第二份 turn。证据映射写成一张 6 行表 + G0-1 逐项 deep-equal，不再用“与现网等价”这种无法验收的措辞。这样 `observe` 仍是唯一写者，rows 真正“薄”。
2. **rows 预算（M2）**：参考 platform 的“先算最坏 + 兜底删/迁”做法：`rows/review` 按 160–190 计、`runDeep` 无条件迁 `domain/review/deep-run.ts`（domain 余量 11072 充足），把 `injectNotice`/`isForeground`/`readLastUsed`/`readRequestHeader` 中至少注入/前台两处移出 rows（如 `platform/review-inject.ts` 或 domain auto-delivery 接受 `getAgent` 闭包），并给 rows 设“最坏组合 >1500 即停下 DCR”。不建议把 `rows/review` 压到 140 行来做预算——那只能靠把状态/注入再藏进别的文件，等于搬家不改总量，反而更碎。
3. **顺序（M3）**：保留一个纯函数作为唯一决策，但让 deliver 只做“取快照/读 settings/审计”这些 I/O 前置，把“readError×非 completed/off/非前台”的真值表放进同一个 `evaluateDelivery`（入参加 `nonCompleted`/`off`/`readError`/`settingsError`），deliver 与纯函数调用同一函数；避免两条顺序各自演化。若坚持 deliver 前置 return，则把纯函数的 `audited`/`readError` 分支删掉，只留可达分支，注释写明前置条件，防止“纯函数单测锁相反行为”。
4. **reader 的 active-but-missing**：认可 v19 的“随模块关闭=off”（配合 G0-9 三探针 + 文档明示）即可，不建议再加 `hasRow` 把缺行判 readError——那会在“review 配置被 loader 正常省略”的合法场景里把模块整体打 fail-closed，反而与“默认关闭”冲突；但 L7 的边界句必须补。
5. **CondenseService**：把 condense 独立成服务是合理的（模型挑选与技能改写生命周期不同、gate 共用），但它是**可选 curator 行**的一部分；若不希望 `/evolution condense` 随 curator 行开关变化，可让 runtime 始终提供 `evolutionCondense`（不随 curator 行），或让 commands 在 `evolutionCondense` 缺失时回退到旧 `deps.write` 路径——但回退会形成第二套 condense 代码，与反双写冲突，因此推荐前者（runtime 提供固定 gate 的 CondenseService）或明确接受“condense 依赖 curator 行”的边界并写入用户确认清单；不要两套并存。
6. **ALS**：可选把 `modelRoute` 并入既有 `EditRoundContext`（`edit-round.ts` 已是唯一 ALS、已在 `#executeAux` 外包裹）；但 `EditRoundContext` 是持久化 provenance 的输入（`StoredEditRound` 会丢字段），把路由混进去有泄漏/持久化风险。**推荐保留独立的 `domain/review/context.ts`**，但须保证与 `runWithEditRound` 同一层包裹（`service.ts:565`），并在 G0-4 同时断言两个 ALS 的嵌套/清理。

## 仍成立（v19 中已核且成立的改进）

- reader 事实纠正（`liveConfigPort.get` 缺键不抛、仅 `entries()` 抛；`createWhitelistReader(ctx, port)` 直接包 ConfigPort）与 v19 §2/§3.1/§3.3 一致；active 三探针 × 写门/curator/auto 的方向正确。
- 写门挂载（root `tools/pre-execute`、`{prepend:true}`、`ctx.effect`、attach 失败在 `provide('evolution')` 前抛错、不提供 `evolution`）与 rc5 机制/`exec.name`/`exec.arguments`/`agent.session`/`deny.info` 对得上；非 prepend/后注册 prepend 的边界已显式。
- `memory`/`skill_manage` 写分类与 14 个 action 对账正确（只读三动作、feedback/pin/unpin/extract 归写）；只读/搜索仍走 usage 现有路径。
- curator 的 `report(reportRunId?)`、`status().reportRunId`、`run().message` 改写、`llm` skipped 联合、`report.ts:100` 仅类型、自动 tick 的 try/catch 修复方向都成立；`#nominate`/`run` 行数有 <80 余量。
- `CondenseService` 分离生命周期、共享 gate、write port 注入的方向合理；merge 不 gate、condense gate 前只做一次 `readDoc`、gate 后不读不写与现网 `commands.ts:402-428` 对得上。
- platform 净增 55–91→3946–3982 算术正确（3891+55/91），>3982 的删 `view-degrade` 兜底方向可用（但 L4 措辞需统一）；`createReviewPorts` 98→≤100、RouteService 573/600、rows/review=140 时迁移 runDeep 的意图正确（只是 rows/review 的真实区间不是 125–140，见 M2）。
- C2/V1 显式 DCR（360→362、G06 261、`PARAM_CATALOG` 101、E3 46、`PARAM_CARDS` 10、verify-parity sha 重算）与发布硬门（registry fresh、真实模型证据、三层验收）方向成立，未发现新的事实错误。
- `schema` 的 `modelWhitelistMode/List` 坏值不拒载、readWhitelist 单一解析、`evaluateEnable`/`modeOn` 三态、`whitelistFailureReason` 不把 settings 错说成配置无效、`evaluateToolGate` 的 AL/UNKNOWN/undefined 三态和“active 但缺配置→off”的边界，整体自洽（除 L5/L7 文档补充）。

## 未验证

- 本次未运行任何宿主/测试/安装/浏览器；G0-1..15 全部未真机。
- 未逐条核对 v19 中所有精确行号（如 `agent.ts:548-575`、`message.ts:192-195`、`session-projection/index.ts:561-579` 的 `lastUsed` 视图、`routes.ts:233`、`view-degrade` 等）；已核的列在上方“实锤/需验证”。
- `readLastUsed`/`readRequestHeader` 的实际实现成本、`sessionProjections` 在 rows/runtime 的可达性、`ctx.on` 的 `this`/返回值/多 prepend 行为需 G0 实测后才能把 M2 的“+12–20 行”落成定值。
- 真实模型、桌面、8 语母语、390/暗色/读屏、发布级验收均未验（按 §5 Slice 3 属未验证项，不构成本轮设计阻塞，但发布前必须补齐）。

## 必须修清单（回改 v20 后重送全新评审）

1. **M1**：`TurnFeedEvent` 六类映射表写死；非边界事件 `turn` 来源/可省略；notice claim 的 `turn` 由 pipeline 提供（`peek/currentTurn` 或 `notice-claimed` 事件）；assistant 路由单一真相源并定义非法 source；tool-call 带 `id`、tool-result `data`/`name` 定义清楚；G0-1/13 逐项证据 deep-equal + notice claimed turn + 无 turn-end/dispose 清理断言；`take` 删或给调用点；`clear/dispose`。
2. **M2**：`rows/review` 125–140 改为 160–190；`runDeep` 无条件迁出；`injectNotice`/`isForeground`/`readLastUsed`/`readRequestHeader`/TTL timer 指定文件与行数；`rows/runtime`、`row-kit`、`curator-wiring` 重算；rows 最坏组合与硬上限 1500 的兜底/停下条件；G0-10 AST 实测；`domain/review/service.ts` +4–6 入表。
3. **M3**：统一 `readError` 优先级（总则、I2、§3.2 详述、矩阵、G0-13 三格真值表）；`evaluateDelivery` 与 deliver 只留一套顺序或删纯函数不可达分支；`audited` 分支与 `:80` 第 2 步对齐。
4. **低项**：L1–L10 建议同轮清（尤其 L4 `view-degrade` 归属、L6 condense 边界获用户认可、L7 缺配置 fail-open 边界句、L10 陈旧标题/行号与 `service.ts` 入表）。

---

**一句话结论**：v19 在 reader、curator/condense、平台预算与 DCR 上已基本过关；但轮次契约（M1）、rows 预算（M2）、readError 优先级（M3）三项仍会把实现引向双写/超限/行为分叉，故判 **changes-required**，不得进入实现。
