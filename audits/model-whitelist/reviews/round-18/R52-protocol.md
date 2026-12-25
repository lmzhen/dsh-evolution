# R52 · 协议/可落地性透镜 · v19 独立评审（第十八轮）

- 评审对象：`MODEL-WHITELIST-DESIGN.v19.md`（sha256 `16d487a9ee4f5c203bf67b804542149395fd4207eec2110b8fea4afc7323c8ae`，已本地核对一致）；`COPY-DECK.md`（sha256 `a5e36b209eb539de8579c8f12b91077ab1425fff7c48ed04625307a5d7a5dc01`，一致）。
- 基线：仓库 HEAD `7befffaa3`（已核）、rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（已核）。只读审查，未改任何文件、未实现、未跑宿主/浏览器/安装。
- 方法：逐条对照 v19 §1.3/§3.2/§3.9（矩阵）与仓库源码、rc5 源码；行号以我实际读取的 `packages/evolution/src/...` 与 `rc5-source/packages/...` 为准；v19 行号指设计稿行号。未引用任何他人结论（round-17 未读、不复述）。

## Verdict

**changes-required**（2 个中阻塞：M1 顺序矛盾、M2 证据对象形状；无高；其余为低/需验证）。不放行也不为改而改：两处都是「照稿实现会与另一处规范或现网行为相冲突」的实锤矛盾，各需 1 处小改即可转 pass。

## 高（阻塞）

无。

## 中（阻塞）

### M1 实锤 · 非 completed 与 readError 的先后在四处互相矛盾，无法唯一实现/测试

v19 同一份规范里给出两种顺序：

1. **总则/优先级**（v19:80）：`deliver 顶部未审计→readError（先于 settings/disabled/inject）→audited 非 completed 原 turnEnd→off→completed 非前台静默→settings 抛错→evaluate`。即 readError **先于**完成态判定；任务说明的核对顺序也这样写。
2. **I2**（v19:26）：`audited 且非 completed→一律既有 review.turnEnd（…非前台亦然）；snapshot.readError→read-error skip，先于 settings/disabled/inject（不读 settings、不调 turnEnd…）`。「一律既有 turnEnd」与「readError 不调 turnEnd」直接冲突，读者无法判断 aborted/error 轮 + readError 时走哪条。
3. **§3.2 deliver 步骤**（v19:82-85）：`audited 且非 completed：直接既有 review.turnEnd(...) 返回` 是「然后：」的第一条；`snapshot=readWhitelist` 与 `readError→…不调 turnEnd` 在其后，且 readError 检查明确限定在 `audited completed 非 off` → `前台` 分支。按此读，非 completed **不读白名单**，readError 不影响它。
4. **矩阵**：v19:205 `on；audited；非 completed（含非前台） | 原 turnEnd（不记白名单）；settings 自身行为按原样`；而 v19:193 `全键 config 读错（readError） | 前台：read-error skip；不读 settings；不调 turnEnd；诊断；…非前台：静默` 未限定 completed。矩阵两行在「aborted/error 轮 + 前台 readError」上给出相反结论（原 turnEnd vs 不调 turnEnd + 诊断）。

影响非纸面：非 completed 的 `review.turnEnd` 会跑 notice 结算 / pending·aborted debt 合并 / completion 累计（`domain/review/service.ts:334-410`），而 read-error skip 不跑；是否写 `review.model-whitelist-skip` 诊断也随之相反（v19:87、182 规定非 completed 不记白名单诊断，但 readError 分支在完成态判定前就会写）。G0-13 与实现测试的期望值将取决于实现者选了哪一处。

**最小修正**（任选其一，但四处必须一致；推荐 A）：
- **A（推荐，最贴近「非 completed 不记白名单诊断、原行为」）**：deliver 显式顺序改为 `audited = deps.audited(sessionId)`（否则 discard）→ `turn-end reasonKind !== 'completed'` 直接 `review.turnEnd({turn,signals})` 返回（**不调用 readWhitelist、不读 settings、不写诊断、不看前台**）→ `snapshot = readWhitelist` → `state==='off'` legacy（原 turnEnd，aux 无 pinned）→ completed 非前台静默 → `snapshot.readError` skip → `try settings()` → evaluate（disabled 先于 inject、inject 先于 state）。同步改 v19:26「一律」句、v19:80 总则、v19:193/205 矩阵两行。
- **B**：保持 readError 最先，则 v19:82/83/85 改为「先 readWhitelist；readError→skip（前台诊断/非前台静默）；非 completed 且非 readError→原 turnEnd」，矩阵 v19:205 加「readError 除外」，I2 的「一律」改为「非 readError」。

### M2 实锤 · `role:'tool'` 证据对象不是现网 TurnAccumulator 形状，会静默丢掉 aux 复核的全部工具证据

- v19:78 规定：`tool-call/tool-result→累加 chars/toolCalls/messages（tool-call/tool-result 合成 role:'tool' 证据对象，与现网 TurnAccumulator 等价）`。
- 现网并非 `role:'tool'`：`rows/review.ts:207` 压入 `{role:'tool-call', name, id, arguments}`，`:214` 压入 `{role:'tool-result', data}`（`rows/review.ts:185-214` 全部证据形状）。
- 消费端 `platform/review-aux.ts:26-43` 的 `parentText` 只识别 `synthetic.role === 'tool-call'`（:30）与 `'tool-result'`（:31）；其他角色若没有 `message`/`content` 就返回 `''`，在 `:60-62` 被 `if (text === '') continue` 跳过。也就是说按字面实现 `{role:'tool', …}` 后，**每条 tool-call/tool-result 都不会进入 aux 的边界消息**，`review.run` 的 `boundary.messages` 只剩 user/assistant 文本；这是静默的证据链降级，且与同句「与现网 TurnAccumulator 等价」矛盾。若实现者按「等价」写成现网形状，则设计稿文本错误、且 G0/测试并未锁定该形状（G0-13 只写「messages 证据数组」，未断言形状）。
- 另：TurnFeedEvent 的 `tool-call` 只带 `name/arguments`（v19:78），现网还带 `id`（`data?.id ?? data?.callId`）；`parentText` 不读 id，但「等价」不成立。

**最小修正**：§3.2 与 §4 的 `turn-pipeline` 描述改为逐字沿用现网形状：`tool-call → {role:'tool-call', name, arguments[, id]}`、`tool-result → {role:'tool-result', data}`（`data` 为归一化事件 data），声明「`parentText`（`platform/review-aux.ts:26-43`）不需改动」；`TurnFeedEvent.tool-call` 如要保真则加 `callId?: string`。在 G0-13 增加一条：同一 token 序列经新 pipeline 产出的 `messages` 与现网 `rows/review.ts:185-214` 的 `TurnAccumulator.messages` 逐项深等（至少含 tool-call/tool-result 两项），并在 G0-11/12 的 aux 测试里断言边界消息含 `[tool-call …]`/`[tool-result]`。

## 低（不阻塞，建议同稿修）

- **L1 实锤 · `curator report`/ResultCard 展示「怎么显示」未落点**：v19:137/COPY:194-195 要求 `curator report` 输出白话 skip message、「不再只靠展开 JSON」，但现网 `platform/commands.ts:310` 是 `ok(formatResult(await svc.report(args[1])))`，`formatResult`（`:142-148`）对 `{runId, artifactId, resultRef, report}` 只能落到 pretty JSON（`report.llm.message` 藏在 JSON 里）；`Curator.tsx:45-71` 的 ResultCard 只渲染五组计数，不渲染 `result.message`（`client/models/curator.ts:50-51` 已保留 message 却未用）。需求已明写且 G0-11 会断言，故不算阻塞；建议在稿中写明：`case 'report'` 取 `report.report.llm?.message` 非空时 `ok(message)`，否则保持现有 envelope；ResultCard 顶部渲染 `result.llm?.message ?? result.message`；`lastResult`（`Curator.tsx:127`）优先 `data.llm?.message ?? plainCuratorSummary(...)`。三处同源一个 `llm.message` 读取 helper。
- **L2 实锤 · TurnFeedEvent 的 `turn` 与 notice claim 的 `turn` 无来源**：rc5 `user/message` 载荷就是 `UserMessage`（`core/session/src/types.ts:310`、`llm/llm/src/message.ts:187-189`），没有 `turn`；`tool/call`、`tool/result` 的 data 有 `turn`（types.ts:361、375），`assistant/message` 有 `turn/step`（:341-349）。而 v19:78 给 `user` 事件也规定 `{sessionId,turn,kind:'user',message}`，且 notice claim「由 rows 在映射前 `noticeEvent(claimed)` 并 return」；导出的 pipeline API 只有 `observe/take/discard/sweep`（v19:89），没有「当前 turn」读取口，现网用的是 acc.turn（`rows/review.ts:188-190`，来自 turn-start 或 0）。我核对过：`claimed` 的 turn 只在 `service.ts:346` 的 `input.turn >= outstanding.turn` 解窗比较里使用（model.ts:138、186；debt.ts 不比较），claim 发生在当前轮内、下一次 turn-end 就是该轮，故传 0 与传 N 的结算结果相同，**不构成阻塞**；但稿应写明来源：rows 传 `data.turn`（tool/assistant/turn-end）或 0（user；observe 仅用 sessionId 归并），claim 用 0 即可，或让 pipeline 提供只读 `currentTurn(sessionId)`——不要留给实现者猜。
- **L2b 需澄清 · 未审计会话是否 claim notice**：现网 `rows/review.ts:175` 先 `sessionAudited` 早退，未审计会话根本不做 notice claim（:185-192）；v19:78 改为全体 observe，并把「notice claim 早退」列在 `audited probe` 前（v19:89）。若按此顺序，未审计会话也会调 `review.noticeEvent(claimed)`（写入 in-memory debt book 的 notice.turn；非 settled 不落盘）。这不触发复核/诊断/turnEnd，且如 L2 所述对解窗无坏影响，但属于对未审计会话的行为变更，与 I2「未审计静默」字面有张力。请明确二选一：claim 仍仅在 `audited` 时（rows 先 probe 再判 notice，但 observe 仍对全体执行），或声明未审计也 claim 且 I2/矩阵补一句。
- **L3 · `TurnReasonKind` 未定义、TTL/cap 无数字**：v19:78/89 使用 `TurnReasonKind` 而未给定义；rc5 `TurnEndReason` 是 merge-extensible（`core/session/src/types.ts:201-233`），建议域内 `type TurnReasonKind = string`（或已知 union + string）并说明 `reasonKind` 缺省回退 `'completed'`（现网 `rows/review.ts:220`）。`bounded TTL/cap` 与 `sweep(now)` 无具体 TTL/上限数值，建议写明常量（如 TTL 30min/cap 256 类）与「按 session 最后事件时间清理」并经 G0-13 注入 `now` 验证，避免新累加器无界增长。
- **L4 · I2 首句过宽**：v19:26 首句「仅 audited completed 前台轮、state='on'…→allow；否则不调 turnEnd…」与同段 off→legacy、非 completed→原 turnEnd 矛盾（实际以 §3.2/矩阵为准）。建议改为「仅 …→allow；其余按 §3.2 顺序：非 completed 原 turnEnd / off legacy / on 才前台静默…」。与 M1 一并改。
- **L5 · `{m}` 与未知 model 占位**：COPY:35 `m=总数-3` 与 COPY:162 `{m}=合法模型数−3（不含无效配置）` 用词不一（建议统一「合法模型数−3」，且重名消歧见 savedNamesFull）；COPY:169-171 empty-list 模板写 `model=<provider>/<model>`，但同节标题说「model 可填实际或 unknown」、header 说「model 未知时写 unknown」；`evaluateToolGate` 先判 on-empty 再判 route undefined（v19:101），确实会出现 empty-list + model 未知，建议模板统一为 `model=<provider>/<model 或 unknown>`（或明确未知时整段替换为 `unknown`），与 config-invalid/read-error 的写法对齐。
- **L6 · §2 与 §4 的 rows 预算口径不一致**：v19:55 写「rows ≈1395 + 其他 +46–73 ≈ 1441–1468」，v19:225 写「1492−227+125..140+46..73 = 1436–1478」。我实测当前 rows 非空行合计 1492（与 §4 吻合：1492−227=1265），建议删 v19:55 的「≈1395」旧口径，只留 §4 公式。
- **L7 · `injectNotice` 契约未写**：deps 列了 `injectNotice`、`ackDelivery`（v19:81），现网 inject 交付在 `rows/review.ts:150-169` 内联：构造 `{id, role:'user', content, source:{kind:'evolution-review', form:'notice', summary}}`、`agent.inject`、`noticeEvent(inserted)`、`ackDelivery(plan, delivered)`。稿应明确 `injectNotice` 保留上述全部语义（含 inserted 记录与返回/上报 delivered），且 ack 恰好一次；否则 off/legacy 的 inject 行为容易在搬移中丢失 inserted 记录（notice 窗 `notice.turn=null` 未入账）。另 `isForeground` 入参是 session 还是 sessionId 未定（`session.header?.origin`，rc5 `core/session/src/session.ts:41`、`types.ts:133` 存在；`isJobChildSession` 在 `jobs/active-children.ts:15`），建议写明 `isForeground(session)` 或 rows 侧先算好布尔。
- **L8 · platform 预算口径**：v19:225 的 `+55–91 → 3946–3982` 求和里不含「routes 净 −4」（35+17+15+5+3−22+2=55；若 routes 另减 4 应为 3942–3978）。上限 3982 仍只在 routes 净 ≤0 时成立；余量 18 很小。建议直接按实测 AST 固化，并保留 >3982 的降级路径（撤 view-degrade、内联 feedback try）与 >4000 停下 DCR 的硬门。另 v19:225 写 `fn.ge80 29/30` 与「SettingsPage 80→≤100 同槽不抽 SettingsLayout」自洽（不新增 ≥80 helper 即不占第 30 个），但属未验项（见下）。
- **L9 · 离线/参数小口**：v19:87 写「清理 accumulators」而 v19:82 写「不清理 skip 逻辑」措辞不一（应都是清 accumulators，不是清 skip 分支）；v19:81 的 `deliverCompletedTurn(deps,{sessionId,session,reasonKind,turn,messages,signals})` 中 `session` 是否只用于前台判定需与 `deps.isForeground` 去重；`push(plan,turn,messages,model?)` 漏写了现网第一个 `sessionId` 参数（`aux-queue.ts:20,58`），实施时应保留 `push(sessionId, plan, turn, messages, model?)`。

## 已核成立（protocol/feasibility，实锤通过项）

- **TurnFeedEvent 六类可映射**：`normalizeSessionFeedEvent`（`platform/tool-events.ts:406-422`）输出 `turn-start|user-message|assistant-message|tool-call|tool-result|turn-end`，data 为记录；rc5 `assistant/message` 的 `message.source` 恒为 `ModelMessageSource {kind:'model', provider, model}`（`core/agent-loop/src/agent.ts:548-564`、`llm/llm/src/message.ts:192-195` + `AssistantProviderMetadata`），故 assistant 路由可从 `message.source` 稳定取 provider/model；`turn/end` 为 `{turn, reason:{kind}}`（`core/session/src/types.ts:298`、`agent.ts:410`），`reasonKind` 取 `reason.kind` 可行；`tool/call` 的 `arguments` 原生为 JSON 字符串、PTC 为对象，证据原样保留（`types.ts:357-361`、`tool-events.ts:89-100`）。无态 turn-end 合成 `started:false,routes:[],turn,messages:[],signals:默认` 可构造（`turn` 用 `data.turn`；rc5 崩溃重放合成 `interrupted`/`forked` 也带 turn）。
- **notice claim**：`isReviewNotice`（`domain/review/model.ts:124-129`）与 `noticeAfter(claimed)` 设置 `notice.turn`（:138）成立；`review.noticeEvent`（`service.ts:299-307`）只在 `settled` 时落盘，claimed 不会落盘。
- **ackDelivery(false)**：`service.ts:310-324` 对 `oneShot==='completion'` 回滚并 `#clearCompletionLatch`，`cadence-debt` 无副作用；`turnEnd` 为 aux 持久化 `pendingDebt`（:361-373）并 `mergeDue`（:380），completion 重臂条件含 `#completionCleared`（:399-407）——「保留 cadence / 回滚 completion / 下一允许强轮再排」与源码一致。
- **readError / settings 错误分类**：`resolveReviewSettings` 的 `config.get` 可抛（`service.ts:51-86,224-226`）；`liveConfigPort.get` 缺行/缺键返回 `undefined`、仅 `entries()` 抛（`rows/row-kit.ts:93-98,114-132`）；`runtime.ts:50` 的 `config` 即 `ConfigPort`。因此 v19 的「`createWhitelistReader(ctx, port: ConfigPort)` 直接包已构造 port、`get: key=>port.get(key)`」是必要且正确的修法（若再次 `liveConfigPort(config)` 会因无 `entries` 恒得 `[]`→恒 off）；`isReviewActive` 用 `safeGet(ctx)('evolutionReview')`（row-kit:67-69）惰性可行。全键 `entries()` 抛错时 `readWhitelist` 与 `review.settings` 同抛，`read-error` 提前截走、`review-settings-error` 仅在 ports 层选择性故障出现——与 v19:85/134 自洽（G0-12 注入口径正确）。
- **curator/condense 基础事实**：`CuratorService.report(runId?)` 已支持传参（`service.ts:268-282`）；`report.ts:100` 的 `llm` 联合仅 `off|ran|unavailable`、无 `message`，需扩 `skipped` + `code?/message?`（v19 已列）；`run()` 的 `message` 固定计数句在 `service.ts:414`，`llm` 组装在 `:379-387`、`#nominate` 的 `model.complete` 在 try/catch（`:299-321`）、`run()` 先 `#settings()`（`:365-370`）——v19 的改写点与降级语义可行；`runCuratorPass` 把 `input.llm` 原样入 report（`run.ts:244`）、`summaryOf` 只看计数（`run.ts:139-141`）→ `lastSummary` 不含 skip 成立。`reportRunId` 是 `CuratorStateData` 可选字段（`shared/contract.ts:105`、`client/models/curator.ts:27,65`），`status()` 展开 state（`service.ts:161-166`）故 `base.reportRunId` 可取；dry-run 不写 state meta（`run.ts:169-178`）→ 不会产生「无 artifact 却有 reportRunId」的假 reportDegraded；artifact 仍写、state 不指向它，符合现有 `curator report` 语义（dry-run 报告不出现在 view 的 llm 中，仅在手动返回/ResultCard 中显示）。
- **自动 tick 现网缺陷与 v19 修法**：`rows/curator.ts:66-71` 的 `readCuratorSettings(host.config)` 确实在 try/catch 之外、`service.run().catch(()=>{})` 只包 run；v19:138 要求把两者一起包进 try/catch 是对的真实缺陷；`rows/curator.ts` 的 model 适配（:38-43）每次重建端口，v19 改为 `createCuratorModelPort(config,llm)` + `available/complete/completeLegacy` 并移到 `curator-wiring.ts` 可行（apply 现约 45 行，需留在 <80）。`merge-aux.ts:19-31` 在既有 try 内调用、`merge.ts` 调用方不动可行；`commands.ts:402-428` 的 condense 确实直接建端口/complete/写，v19 改薄壳可行；`routes.ts:376-393` 现无 `report()` 调用，新增 `curator.view` llm/reportDegraded + 把 try 移入 `view-degrade.ts` 与 `feedbackViewOf`（`:336-347`）位置一致（routes 现 590 非空，紧）。
- **写入口径**：`tools/pre-execute` 是公开 waterfall（`core/tools/src/events.ts:18`），pipeline 先 waterfall 后 approval、deny 生成 `Error: <reason>` + `info`（`pipeline.ts:312-340`）；`exec.name`/`exec.arguments`（`contracts.ts:249-262`）与 `exec.agent.session`（`agent-loop/src/agent.ts:139`）可取；`session.requestHeader()` 在 `core/session/src/session.ts:189`；`lastUsed` 可经 `ctx.get('sessionProjections').getProjections(session, ['modelSelection']).values.modelSelection.lastUsed` 读取（`session-projection/src/index.ts:171-182,561-578`、`agent/src/model-selection.ts:73-91`），rows 注入 `readLastUsed/readRequestHeader` 可行。
- **前台/判据常量**：`session.header?.origin`、`isJobChildSession`（`jobs/active-children.ts:15`）存在；`createReviewPorts` 的第 4 参 `selection?` 可落在 `platform/review-aux.ts:45-51`（现用 `agent.model.current()`）且 `review.run({modelRoute})` 的 ALS 写入可放在 `ReviewService.run`；`review.run` 目前唯一生产调用方是 `aux-delivery.ts:36`，ALS 包裹不会误伤其他路径；off 无 pinned 时传 `modelRoute: undefined`→UNKNOWN 的 fail-closed 语义与「旧 aux 运行中开模式」一致。
- **预算算术**：当前 rows 非空行逐文件加总=1492，platform=3891（与 v19 §2/§4 一致）；`D:\dsh\_lab\rc5-source\node_modules\typescript\lib\typescript.js` 存在（G0-10 的 `--typescript` 路径实锤可用）；§4 的 rows 公式（1492−227+125..140+46..73）自洽，>1470 先迁 `runDeep`（现 `rows/review.ts:102-115`，14 行）→1422–1464 的退路成立。

## 未验证 / 不属本透镜

- 未运行 `verify-budget.mjs` / AST，故 `rows 1436–1478`、`platform 3946–3982`、`fn.ge80 29/30`、`routes≤600`、`service.ts≤600`、`SettingsPage/ReviewPage/createReviewPorts≤100`、`rows≤1470` 均为**算术/文件行数核对**，不是实测（G0-10 仍必须真 AST）。
- G0-1..15 全部未真机（按设计未实现，符合预期）；`review-settings-error`、选择性单键错、`mutate` 刷新/冲突、reset 修复态、inactive 三对照、8 语/390/暗色/读屏、`curator.view` 新字段 wire 形状对旧 client、真实模型/`--deep`/job child 工具面均未验。
- 本报告只覆盖协议/可落地性：产品文案、UI 状态图细节、测试覆盖充分性由其他透镜裁；我未核对的项不作为「通过」依据。

## 替代/更优解（可选）

1. **顺序**：把「是否处理白名单」收敛为一个纯函数 `planBoundary(snapshot, input)` 并在 deliver 里只调用一次；`evaluateDelivery` 仅对 completed 使用（audited/off/foreground/disabled/inject/state），非 completed 完全不进白名单分支——这样 I2/总则/矩阵/测试都只描述一个顺序（M1 的 A 方案），也自然满足「非 completed 不记白名单诊断」。若坚持 readError 优先，则把 `evaluateDelivery` 拆成 `evaluatePre`（audited/foreground/readError）与 `evaluate` 两段，避免同一函数里堆两套优先级。
2. **证据**：在 `domain/review/turn-pipeline.ts` 内导出一个 `TurnEvidence` 类型并只在 `review-aux.parentText` 做一次渲染快照测试（四类证据：user/assistant/tool-call/tool-result 的 `parentText` 输出）；比仅比 `messages` 深等更能防「改了角色名但没改渲染」的静默降级。最小改动仍是保留现网 `role:'tool-call'/'tool-result'` 不动 `parentText`。
3. **curator 显示**：由一个 `curatorSkipMessage(reportOrView)` 读取器统一 `run().message`、`report.llm.message`、`curator.view.llm.message`、ResultCard；`summaryOf` 保持计数、`plainCuratorSummary` 只处理旧 summary；对 `curator report` 加一条 3 行命令级单测，防止只改 design 不改 `commands.ts:310`。

## 仍成立（对上一轮修复的独立复核，仅限本透镜可核项）

- `reader` 不再二次 `liveConfigPort` 包装（v19:64/:99/:111）：实锤必要且与 `row-kit.ts:114-132`、`runtime.ts:50` 一致；「active 但 review 配置缺键→off」与 I5 一致（`port.get` 返回 undefined；不是 readError/on-invalid）。
- `messages unknown[]` + `TurnState` + 无态 turn-end + `take/discard/sweep` + 未审计 discard：类型上可构造、与现有 `TurnEndInput`/`review.turnEnd` 兼容；`deliverCompletedTurn` 拆 precheck/apply 与 `runDeep` 迁出预算可落地（唯一实锤冲突见 M2）。
- `createReviewPorts(...,selection?)` 第 4 参、aux `PendingAux.model`、`deliverAuxReview` 的 `readWhitelist` 闭包：与 `aux-queue.ts`/`aux-delivery.ts`/`review-aux.ts` 现有签名改动面一致，可行。
- `curator` 跳过：`#nominate` 返回 `{ran:false,skip}`、`run()` 改写 message、`report(base.reportRunId)`、`report.llm` 扩 `skipped`、`normalizeCuratorRun` 保留 message、`summaryOf` 不承担 skip——与 `service.ts:268,286-322,365-388,414`、`run.ts:139,244,251`、`client/models/curator.ts:36-51` 一致（展示落点见 L1，非阻塞）。
- 空名单阻止开启、默认关闭、只做 aux、强轮触发弱轮不触发、merge 不管、只读/搜索放行并记 usage/read-evidence、白名单在会话回顾卡最底部：与本透镜所核源码（`rows/review.ts`、`rows/curator.ts`、`rows/merge.ts`、`review-aux`）无冲突；不在此重复他人结论。

## 必须修清单（转 pass 的最小集合）

1. **M1**：统一「非 completed × readError」顺序（推荐 A：非 completed 在任何白名单读取之前直接原 `review.turnEnd`；改 v19:26 的「一律」、v19:80 总则、v19:82-85 步骤、v19:193/205 矩阵）。
2. **M2**：把 `role:'tool'` 改为现网 `{role:'tool-call', name, arguments[, id]}` / `{role:'tool-result', data}`（`parentText` 不动），并在 G0-13/G0-11 锁定证据形状与 `[tool-call …]`/`[tool-result]` 边界渲染。
3. 低项可同稿一并处理：L1（`curator report`/ResultCard 机制写明）、L2/L2b（`turn` 来源与未审计 claim 二选一）、L3（`TurnReasonKind` 与 TTL/cap 数值）、L4/L5/L6/L7/L8/L9 为措辞/口径/契约明确，不阻塞。
