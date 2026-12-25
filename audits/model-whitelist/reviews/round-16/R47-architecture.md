# R47 架构 / 长期最优 / 反屎山独立评审（round-16，v17）

- 评审对象：`MODEL-WHITELIST-DESIGN.v17.md`（SHA-256 实测 `992b20b9…e69c`，与题设一致）、`COPY-DECK.md`（实测 `004b2a37…0494`，一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（实测）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（实测）。只读审查；未改产品源码/未实现/未跑宿主/浏览器/安装。仅运行 `verify-budget`（`--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）与只读 AST/源码查询。
- 立场：不预设 v17 已修好；不引用任何未亲核的他人结论。上一轮报告只用于定位待核点。

## Verdict

**`changes-required`** —— 1 个高阻塞 + 3 个中阻塞。

v17 确实修掉了 round-15 的 H1（`safeGet` 柯里化三处一致）、M3（reader 依赖注入）、M4 大部分账目，并把 `audited` 放进 deliver 顶部、把 `TurnFeedEvent` 改为 domain 自有类型、把 `sweepDeadSessions` 归回债务清理。但**新增的 turn-pipeline/auto-delivery 契约仍不闭合到可编译、可承接现有 accumulator 的程度**（高），且未完成与非前台优先级自相矛盾、rows/curator 函数槽与 view-degrade 行数账仍乐观、curator 域服务改动面漏列（中）。不能以“实现时再看”放行。

## 高（阻塞）

### H1. `TurnFeedEvent`/`TurnRoutes`/`deliverCompletedTurn` 无法承接现有 turn accumulator：signals 无来源、messages 无归属，`observe` 返回类型同一句自相矛盾

冻结正文 v17:89 先写 `createTurnPipeline(deps?): {observe(ev: TurnFeedEvent): void; take(sessionId): TurnRoutes | undefined; sweep(now: number): void}`，同句随后又写 **`observe(ev): TurnRoutes | undefined`（turn-end 返回 take 结果）** —— 同一接口两个互斥返回类型。这是 round-15 M2 的残留，不是纯排版：G0-10 的 tsc/AST 与 rows adapter 无法按字面同时满足。

更实质的是状态与数据通路缺口（均为本次源码实读）：

- `ReviewService.turnEnd(input)` 必填 `TurnEndInput.signals: TurnSignals`（`domain/review/service.ts:104-110`），并在 `:334-360` 用 `input.signals.toolCalls/userChars/assistantChars/memorySignal/skillSignal` 计算 `advanceReview`、completion 与债务；`auxQueue.push(sessionId, plan, turn, acc.messages)` 需要完整 `messages`（`rows/review.ts:131-146`）。
- 现状 accumulator 明确在 rows listener：`rows/review.ts:127` 的 `TurnAccumulatorStore<TurnAccumulator>`，`:185-214` 处理 `user-message`/`assistant-message`/`tool-call`/`tool-result`，`messageTextChars`/`emptyTurn`/`TurnAccumulator` 在 `:37-72`；turn-end 在 `:216-221` 取 `acc` 调 `deliver`。
- v17:89 却说 turn-pipeline “承接 routeTracker/**accumulator**/auto-delivery 决策”，可 `TurnFeedEvent` 只有 `{sessionId, kind:'turn-start'|'assistant-message'|'turn-end', route?, turn?}`（连 `user-message`/`tool-call`/`tool-result` 都没有），`TurnRoutes` 只有 `{started,routes,last,turn}`（无 messages、无 signals、无 acc）。v17:81 的 `deliverCompletedTurn` 参数也只有 `{sessionId, session, reasonKind, messages, routes, turn}`，deps `{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery, audited}` —— **没有任何位置能拿到 signals/acc**；`messages` 若由 rows 传入，则 accumulator 仍在 rows，listener 不可能压到 55–65 行、rows/review 不可能压到 120–140 行（现 227 非空行，仅删 `runDeep` 14 与 `deliver` 40 后仍约 173–183 行）。
- 另：非审计会话自 listener 取消早退后，`observe` 会为所有会话建 route 状态；accumulator 若也建，`deliver` 第一行 `!audited return` 并不清理它，而 `observe(turn-end)` 的 `take` 只删 TurnRoutes；谁清理 messages 未写。若 accumulator 仍留在 rows，则非审计会话是否继续累计（现状 `:175` 直接 return，不累计）也没有定论。

最小修正（二选一并写进冻结稿，不能两头占）：(a) 让 turn-pipeline 真正承接 accumulator：`TurnFeedEvent` 扩为含 `user-message`/`assistant-message`/`tool-call`/`tool-result`/`turn-end`（携带 `message`/`tool`/`turn` 或原始 data 字段），`TurnRoutes`/`TurnOutcome` 增加 `signals: TurnSignals`、`messages: unknown[]`、`turn`（可另加 `audited` 不放入），`observe(ev): TurnOutcome | undefined` 统一返回类型；`deliverCompletedTurn` 的入参改为 `{..., acc}` 或显式 `signals`，并在 `deps` 写明 accumulator 存储归属与 `!audited`/skip 时的清理；或 (b) accumulator 留在 rows，则 `deliverCompletedTurn` 显式接收 `acc: TurnAccumulator`（含 signals/messages），turn-pipeline 只做 routeTracker，删掉“承接 accumulator”表述，并重算 rows/review 与 rows 总账（此时 120–140 不成立，需先迁更多行并给出目标文件）。两种方案都必须让 `observe` 的声明与返回值、`take`/`sweep` 调用者唯一，并在 G0-13/G0-14 加非审计/非前台/skip 后 accumulator 已清理的断言。

## 中（阻塞）

### M1. 非前台 × 非 completed 的优先级：交付流程写“非 completed 先 turnEnd”，矩阵与 I2/§3.4 写“前台先判、非前台静默无 turnEnd”

- v17:81-84 的顺序是：顶部 `if(!audited) return` → **“非 completed：直接既有 review.turnEnd 返回”** → 才 `readWhitelist` → 非 off 时“先判前台，`!isForeground` 静默 return”。按此顺序，`on + 非前台（子代理/job child）+ aborted 等非 completed` 会调用 `turnEnd`（合并 pending/aborted debt、结算 notice window）。
- 但矩阵 v17:205 明写“非前台×非 completed：**前台判定先于非 completed，非前台静默无 turnEnd**”；I2（v17:26）又写“非 completed 轮**一律**现有 turnEnd（不记白名单）”；§3.4 v17:133 写“非前台×disabled：非前台静默返回……不调 turnEnd，即使 reviewEnabled=false”。三处口径互斥。现状 `rows/review.ts:175` 对非审计会话连非 completed 也不进 turnEnd，但对**非前台但 audited** 的非 completed 轮（如启用 sessionScoped 前的子代理）现状是走 turnEnd 的；v17 的矩阵实际是行为变更，却与自己的交付顺序相反。
- 最小修正：在交付流程开头写死唯一顺序，例如 `if(!audited) return → snapshot → if(state!=='off' && !isForeground) return → if(reasonKind!=='completed') turnEnd → off→legacy → settings/evaluateDelivery`；或反过来保留“非 completed 一律 turnEnd”，同时改掉矩阵 :205 与 §3.4 :133 的句子，写明非前台非 completed 也走 turnEnd。G0-13/G0-14 增加“非前台×非 completed×on/off/disabled”四格断言。

### M2. rows/curator `apply` 将越过 80 行函数槽；rows 120–140 与 1470 账只在 rows/review 取 130 时成立

- AST 实测（rc5 TypeScript）：`rows/curator.ts:32-76` 的 `apply` 当前 **45 行**；v17:111/224 给 rows/curator 增加“gate 闭包 + 两 service 端口” **+25–40 行** → `apply` 落点 **70–85 行**。v17:225 明写“不新增 ≥80”且 `fn.ge80` 为 **29/30**（AST 实测 29，上限 30）。若落 80–85，`apply` 进 `fn.ge80` → 30/30：仍在硬上限内，但已违反 v17 自己的“不新增 ≥80”，且再无任何余量应对其他函数增长（`rows/runtime.ts:43-150` 现 108 行，+9–12 后 ~120 行仍是同槽；`SettingsPage` 80、`ReviewPage` 85、`createReviewPorts` 98 均为同槽 ≤100；任一处超 100 即 `fn.over100`）。
- rows 总账：v17:225 写 `1492 − (227−130) ≈ 1395 + (46–73) ≈ 1441–1468`，用的是 rows/review=130；而 :89/:224 允许 120–140。若取 140，则 1492−87+73=**1478**，超过目标 1470 且只离硬上限 1500 两行；v17 的预案“先迁 `runDeep` 14”成立，但**没说迁到哪个文件/哪一层**（`runDeep` 依赖 `runSessionJob`、`JobManager`、`get('agents')` 等，`rows/review.ts:102-115`；若迁到 platform 需过 R01/R02，若迁 domain 需注入 ports，均非零成本），且 `rows/review` 目标“120–140”本身已被 H1 证明不可达。
- 最小修正：把 rows/curator 的 gate 构造与两个端口装配抽成模块级 helper（使 `apply` 增长 ≤30 且 ≤79），或明确允许 30/30 并同步 G0-10 断言；rows 账改为按 rows/review 的最坏落点重算（含 `runDeep` 目标文件与装配），不要用 130 的中值冒充区间闭合；G0-10 用真 AST 断言 rows/curator apply <80（或按新上限）、fn.ge80、rows≤1470，不能只在纸面。

### M3. `view-degrade.ts` 30–36 行偏低，platform “余 11”不成立为已闭合上界；curator 域服务改动面漏列

- `platform/view-degrade.ts` 要同时装：`feedbackViewOf` 现有 12 行（`routes.ts:336-347`）迁入 + try/catch + 失败标记（≥17–20 行），以及 `curator.view` 四态 report 包装（`base.reportRunId` undefined/'' 空态、有 id 但 `report()` null/抛错降级、正常取 `llm` 安全子集，≥12–16 行），加模块头/import 2–4 行，现实落点约 **35–45 行**，不是 30–36。按 40–44 重算 platform 上限为 **3993–3997**（仅余 3–7），v17:225 的“3950–3989（余 11）”不是上界；虽然仍 ≤4000，但 >3989 触发线必触发，而预案“把 feedback try 并回 routes、view-degrade 只留 report 包装”按设计自述也只净省 ~0–8 行（保守计 0），若实测 3997 且净省不足 4 行就会撞 4000 → 停下 DCR。要么给出 ≤36 的明确代码形态（例如 report 包装直接接收 `base` 与 `svc` 并只返回 `{llm?,reportDegraded?}`，feedback 包装保持 13–15 行），要么如实写 35–45 与重算上界/触发预案；不要用未证的下界当“余 11”。
- 改动面漏列：`domain/curator/service.ts` 必须改 `CuratorModelPort`（`complete(input, route)`/`completeLegacy`/`available`，现定义在 `:32-34`）、`CuratorServiceDeps` 增 `gate`、`#nominate`（`:286-322`，现唯一 `model.complete` 在 `:300`）改走 gate、`run()` 的 `llm` 联合加 `'skipped'` 与 `message` 并入 `run().message`（`:376-390,414-420`）；`domain/curator/report.ts:100` 的 `CuratorReport['llm']` 也要加 `'skipped'` 与 `message?`。这两文件都不在 v17:224 的“domain 新/改”清单与行数账里（domain 余 11k 不会爆，但文件清单/实施面不闭合，`report` 类型漏改会直接 tsc 红或迫使实现绕过类型）。补清单：`domain/curator/service.ts`（~+10–15）、`domain/curator/report.ts`（+1–2 行），并把 `report(base.reportRunId)` 写死传同一 id（现 `report()` 无参会再读一次 `#stateRecord()`，`service.ts:268-271`，与“同一 base”表述不完全一致）。

## 低（不阻塞，建议随手修）

- L1. v17:64 “`get` 走 `liveConfigPort`（row-kit:114–132）”仍易误读；应写成 `get: key => config.get(key)`（`config` 即 `liveConfigPort` 产物），并写明 `createWhitelistReader(ctx, config: ConfigPort)` 的参数类型。`createWhitelistReader` 是唯一工厂/四调用点（auto/aux、rows/runtime 写门、rows/curator gate、rows/review）已一致；`isReviewActive` 必填、惰性、`safeGet(ctx)('evolutionReview')` 三处均正确（v17:29,64）。
- L2. `context.ts` 行数仍两说：v17:91/:224 为 15–20，v17:72 为 15–25；`safeReviewView` 文件 15–25（:224）而预算写 `<25`（:225）。统一成一个数。
- L3. v17:78 写“`sessionAudited` 改为传给 deliver 的 `audited` 布尔”，v17:81 写 deps `audited: (sessionId)=>boolean` 且 deliver 顶部再求值。统一为“rows 注入 `audited` 谓词，deliver 在首次调用时求值一次”；并注明 turn-start 的 `sweepDebt` 用同一谓词当次求值。`evaluateDelivery` 的纯函数顺序把 `off` 放第 1、`audited` 放第 3，因此“仍保留 `audited!==true` 的 skip 分支供单测”只对非 off 状态成立，补一句。
- L4. `SERVICE_NAMES`（`routes.ts:180`）现 10 项不含 `evolutionCondense` 也不含 `evolutionCuratorJobs`；v17:224 说“含两者与现有 `evolutionCuratorJobs` 等，列改动”——加 `evolutionCuratorJobs` 会改变 diagnostics/services 视图的条目数，请说明接受该形状变化或只加 `evolutionCondense` 并让 jobs 键保持非服务清单（二者选一，别让新键成为例外）。
- L5. `curator.view` report 三态中“有 reportRunId 但 report() 返回 null”按降级处理正确；但 `report()` 抛错也要保证 `llm` 不返回、且 `reportDegraded:true` 时 `normalizeCurator` 不清空既有 `status`/`suppressed`。G0-11 已列两例，补一条“report() 抛错且 base 有 id”。

## 实锤（本次亲核）

- 哈希/HEAD 与题设一致；`verify-budget --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑 **PASS**：rows 1492/1500（余 8）、platform 3891/4000（余 109）、domain 18928/30000、shared 2659/2712、client 8192/10000；fn.ge80 **29/30**、fn.over100 0、fn.applyRowMax **160/200**（`rows/review.ts:75 apply=160`）；`rows/review.ts` 227 非空/234 行；`rows/curator.ts` 74 非空、apply **45 行**；`rows/runtime.ts` apply **108 行**；`SettingsPage` **80**、`ReviewPage` **85**、`createReviewPorts` **98**；`routes.ts` 590 非空；`domain/review/service.ts` 573 非空；`view-degrade` 不存在（新建）。budget 基线数字全部属实。
- `rows/row-kit.ts:67-69` `safeGet(ctx)` 确实柯里化；`:23` 仅 `effect?`/`inject?` 无 `on?`；`:114-132` `liveConfigPort`；`rows/review.ts:116` provide `evolutionReview`；`:127` accumulator；`:131-170` deliver；`:171-229` listener；`:175` 审计早退；`:180-181` `sweepDeadSessions`；`:102-115` `runDeep` 14 行；`:185-214` 四类事件 accumulator。
- `domain/review/service.ts:104-110` `TurnEndInput.signals: TurnSignals` 必填、`:334-360` turnEnd 真正消费 signals；`turnEnd` 返回 `DeliveryPlan` 由调用方 inject/aux（`:330-333`）。`domain/review/model.ts` `TurnSignals` 五字段。
- `domain/curator/service.ts:32-34` `CuratorModelPort.complete(input)` 现无 route；`:268-282` `report(runId?)` 无参重读 state、`undefined/''` 返回 null；`:286-322` `#nominate`，`:300` 唯一 `model.complete`，在 try/catch 内；`:376-390` llm 三态；`:414` run message；`report.ts:100` llm 联合仅 off/ran/unavailable。
- `platform/curator-model.ts:14-22` 工厂内读 `curator.curatorProvider/curatorModel` 并内联默认（`deepseek-official`/`deepseek-v4-pro`），`:23-52` complete；`merge-aux.ts:20` 调 `createCuratorModelPort`，`:28` complete；`commands.ts:405` 现建端口在 try 外、`:414` 调 complete；`routes.ts:336-347` `feedbackViewOf` 12 行，`:376` review.view 不读 report/无 try，`:377-393` curator.view 仅 `{status,suppressed}`；`SERVICE_NAMES` 10 项。
- `platform/tool-events.ts:315-345` `createSessionAuditedProbe`；`:351-403` `attachToolEvents`（ctx.on 缺失静默、无 `effect` 回退）；`:406-424` normalize 返回 `{kind,data}` 无 sessionId。`platform/op-kit.ts:79-83` `serviceOf` 抛 `SERVICE_UNAVAILABLE`；client `transport.ts:134-154,177-198` 把信封错误映射为 `{kind:'refused',code}`、unmounted→`notFound`，client `query.ts:86-107` `refreshing/refreshFailure` 语义与 v17 描述一致（inactive 判定可落地，需按 code/kind 实现）。
- rc5 `vendor/cordis/src/events.ts:104-127,155,318-326` `on(...,{prepend:true})` 用 unshift、返回 disposer；`:300-316` waterfall 顺序；`fiber.ts` Effect 接受单个 disposer（`ctx.effect(() => ctx.on(...))` 可行；auto-review `index.ts:744-786` 先例用 `effect(function*(){yield stopListener})`）；`reflect.ts:280-289` strict get 只返回 ACTIVE fiber；`model-selection.ts:73-91` `lastUsed` 投影；`session-projection/src/index.ts:561-579` `getProjections(session, keys)`；`session.ts:189` `requestHeader()`。

## 已闭合 / 仍成立（v17 值得保留）

- **H1 修复已闭合**：三处 `safeGet(ctx)('evolutionReview')`（v17:29、:64 唯一工厂，grep 无两参 `safeGet(ctx,`）；`WhitelistReader` 必填 `get/isReviewActive`；唯一工厂 `createWhitelistReader(ctx,config)`；auto/aux、runtime 写门、curator gate、review 四调用点统一传 reader；`isReviewActive` 惰性、`safeGet` 吞抛→undefined→off；inactive 快照五字段齐全（`modeOn:false`、`rawMode:undefined`、`state:'off'`）；G0-9 三探针×三门；`readWhitelist` 单一解析/校验权威替代 schema 第二判据（两字段均 `z.any()`，坏值不拒载）。
- **M3 已闭合**：`attachModelPolicyGate` deps `{get, diagnostics, currentReviewModel, readLastUsed, readRequestHeader, evaluateToolGate}` 由 rows/runtime 注入；`rows/row-kit.ts` 持 readers；platform `model-policy.ts` 不 import domain/rows；`RowContext` 只补 `on?`；`rows/runtime` 在 provide 前挂门、失败 before provide 抛错（不提供 `evolution`，memory/skill 行不挂载）、诊断写本地并以 Error/Loader 日志观察；prepend 先于既有非 prepend 监听器与 approval/ask，后注册 prepend 的 LIFO/G0-3 边界写清；`tools/pre-execute` 执行字段 `exec.name`/`exec.arguments`、deny `{kind,reason,info}` 与 rc5 契约一致（但结构类型需 platform 本地声明，见下）。
- **M1/M2 的方向正确**：`audited` 进 deliver deps 且顶部 `if(!audited) return`，非 completed 只在 audited 后走既有 turnEnd；非审计静默、不记诊断、不调 turnEnd；`off` 不预读 settings/不记白名单诊断走 legacy；`off-by-switch` 独立走既有 turnEnd；`skip` 不调 turnEnd/不结算 notice/pending；`allow` 后重读快照处理 TOCTOU（inject 转 requires-aux + ack(false)）；`off` 后不拦；`sweepDeadSessions` 明确归 `DebtBookStore` 债务清理、仅 audited turn-start（`rows/review.ts:180-181` 现状），route sweep 独立；`pending/model?`、`deliverAuxReview({...,model,readWhitelist})`、aux 入口 `readWhitelist`/`review.settings()` 失败分流与 `read-error`/`review-settings-error`/`route-unreadable` 专用理由、`curator` 全键故障沿用既有失败语义 + 自动 tick 把 `readCuratorSettings` 与 `svc.run()` 一起包进 try/catch（修 `rows/curator.ts:66-71` 现预读在 catch 外）均正确。
- **CondenseService 独立 + 共享 gate + 同 row 两服务**方向正确：`commands.ts` 变薄壳、不建端口/不传 write；`available()` 惰性只探 llm；`complete(input,route)` 必填 route、`completeLegacy` 仅 off；gate 判别联合与真值表完整；`curator.view` 用 `base.reportRunId` 区分“无报告正常空态”与“有报告但 artifact/JSON 失败降级”；`feedbackDegraded` 独立于 `degraded`/`viewStatus`；`readError > degraded > query error` 分层与 `inactive` 不冻结 8 字段、`ready` 才按 payload 短路；`Review.tsx` 先 readError 再 degraded、`normalizeReview(view,feedback)` 拆参解决 TS 窄化——诚实且可测。
- **C2 冻结/V1 显式 DCR**：C2 99/44/tier 不动、V1 增 2 项、`EXPECTED_REQUIREMENTS` 360→362、sha 重算、G06 259→261/6/95、E3 copy 46、`PARAM_CATALOG` 101、`PARAM_CARDS` 8 C2+2 V1、volatile 46、`/evolution params` 101、i18n 46、`settings-save` 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`verify-parity` 硬编码修改明确为 DCR；`platform/routes.ts` ≤600、`service.ts` ≤600、`ReviewPage` ≤100、`createReviewPorts` ≤100 的拆分点已定；G0-10 明确要求真 AST（本次已证明 `--typescript` 路径可用，29/30、over100 0 可实测）；Slice 1–3、发布硬门（真实模型证据、fresh profile、同 tag、rc5 真机）保留。
- **只读/写集合**：`SKILL_ACTIONS` 14 项（`domain/skills/skill-write-service.ts:51`）与 `review/list/inspect` 只读、`feedback/pin/unpin/extract` 写一致；`FAMILY_MODEL_TOOL_NAMES` 四工具与 `memory`/`skill_manage` 受管集合一致；`skill`/`skill_search` 不拦；写门只跨行只读 review 配置、off 忽略 ALS 哨兵（`UNKNOWN` 只由 `ReviewService.run` 在 aux 无 pinned 设、无 ALS 返回 undefined）——契约正确。

## 替代方案 / 推荐

1. **先定 turn accumulator 归属**（H1）：推荐 (a) 把 `TurnAccumulator`/`emptyTurn`/`messageTextChars` 与 routeTracker 一起迁入 `domain/review/turn-pipeline.ts`，`TurnFeedEvent` 用领域自有事件（`user-message`/`assistant-message`/`tool-call`/`tool-result`/`turn-end`，携带 message/tool payload），`observe` 返回 `TurnOutcome | undefined`（`TurnOutcome = {routes: TurnRoutes; acc: TurnAccumulator}`），`deliverCompletedTurn(deps, {sessionId, session, reasonKind, ...outcome})`；rows listener 变 `normalize → map → const o = pipeline.observe(ev) → if(turn-end) void deliver(...)`，审计在 turn-start 仅对 `sweepDebt` 和 deliver 顶部求值，`take` 由 turn-end 的 observe 内部完成，`sweep(now)` 在 turn-start 且 audited 时调用。这样 rows/review 的 120–140 账才有依据，且 signals 来源唯一。
2. **写死交付顺序**（M1）：`!audited → snapshot → (non-off && !foreground) silent → non-completed turnEnd → off legacy → settings/evaluateDelivery`；或保留“非 completed 一律 turnEnd”并改矩阵/§3.4，二者只能选一，G0-13/14 锁四格。
3. **rows/curator apply 抽 helper**（M2）：`buildCuratorGate(ctx,config,host)` 与 `buildCuratorPorts(...)` 或 `registerCuratorServices(...)` 放模块级，apply 只做装配；G0-10 断言 rows/curator apply <80 且 fn.ge80 ≤30（若保留 30/30 则写明允许）。`runDeep` 迁移目标（如 `domain/review/deep.ts` + ports）在冻结稿里写死，别留“到时再看”。
4. **view-degrade 实测形状或重算**（M3）：把 `feedbackViewOf` 包装写成返回 `{feedback, feedbackDegraded?}` 的 16–18 行、`curatorReportView(base, svc)` 写 10–12 行，模块头 2 行，控制在 ≤36；否则如实写 35–45 与 platform 3993–3997 上界，并说明触发预案后的落点。
5. **补 domain/curator 清单**：`service.ts`/`report.ts` 入文件与行数账；`report(base.reportRunId)` 显式传 id。
6. **低项顺手修**：L1–L5 一次并入 v18，不要为它们再开一轮。

## 仍需验证 / 未验证

- G0-1..15 全部未真机：prepend 与后注册 ask、PTC/子代理 ALS 传播、旧 aux 运行中开模式、curator 真 timer、condense 真写回、`curator.view` report 三态、feedback/report 降级、保存/回读/恢复默认、G0-9 三探针×三门实际 off/on、G0-13 debt/pending/aborted、G0-14 前台×写门。
- `fn.ge80`/函数行数本次以 rc5 TS AST 实测基线（29/30、`rows/curator apply` 45 行等）；**实现后的**落码行数不能由设计稿证明，G0-10 必须落码后重跑；`view-degrade` 30–36、`model-policy` 35–50、`curator-model` +15–25、`merge-aux` +5–8、`review-aux` +3–6、`config-schema` +2–4 均为纸面估计（`model-policy` 需在 platform 本地声明 tool 事件结构类型，因 R01/R02 不允许 import `@deepseek-ai/dsh-tools`，实际行数可能高于 50）。
- `platform/model-policy` 的 `exec.agent?.session` 运行时在 PTC 嵌套/子代理下是否就是调用会话（rc5 类型 `Agent.session: Session` 成立，行为未实测，G0-1/8）。
- `attachModelPolicyGate` 的 `ctx.effect(() => ctx.on(...))` 与 auto-review 的 `effect(function*(){yield})` 等价性按 Cordis `Effect` 类型成立，未在真宿主跑；`ctx.on` 在 runtime row apply 时可用性（rc5 events mixin 属 context，未真机）。
- `get('sessionProjections')` 的 service 名与 `getProjections(session, ['modelSelection']).values.modelSelection.lastUsed` 实际形状需 G0-1 实跑；`requestHeader().config` 的 provider/model 字段名需真机确认。
- `z.any().default([])` 在 rc5 loader/settings 下对坏值的载入/表单行为未实测（G0-6）；`state.on-invalid` 与 `modeOn` 三态在真实 settings 投影中的表现未验。
- client `inactive` 判定按 `failure.kind/code` 组合（`SERVICE_UNAVAILABLE` → `refused`+code；unmounted/404 → `notFound`）未真机；校验“路由未注册 vs 代理 404”是否误判需 G0-7。
- 默认治理路由 fresh 目录可见性、真实模型发布硬门、8 语/390/暗色/读屏、`viewStatus` 五态与重试丢弃草稿、模式保存/回读/刷新状态均未验。

## 必须修清单（回 v18 前）

1. **H1**：`observe` 返回类型统一；`TurnFeedEvent`/`TurnRoutes`/`deliverCompletedTurn` 显式承接 accumulator（`signals`+`messages`，或明确 acc 归属并重算 rows 账）；写明 `!audited`/非前台/skip 的 accumulator 清理；G0-13/14 补非审计/非前台断言。
2. **M1**：统一“非前台 × 非 completed × on/off/disabled”的交付顺序与矩阵/I2/§3.4 文案，四格测试锁定。
3. **M2**：rows/curator apply 抽 helper 保证 <80（或明确接受 30/30 并改断言）；`runDeep` 迁移目标写死；rows 账按 rows/review 最坏落点重算；G0-10 落码后真 AST 断言。
4. **M3**：`view-degrade` 给出 ≤36 的明确代码形态或按 35–45 重算 platform 上界与触发预案；`domain/curator/service.ts`/`report.ts` 入文件清单与行数账；`report(base.reportRunId)` 显式传 id。
5. 建议同轮顺手：L1–L5。
