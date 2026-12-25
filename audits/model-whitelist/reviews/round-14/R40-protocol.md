# R40 · 第十四轮独立评审（协议/可落地性透镜）

- 被审：`MODEL-WHITELIST-DESIGN.v15.md`，实测 sha256 `ecfe3e5c6539f6784471044be7106d76657ab69f19de5efcf67a759c09a3b7c6`（与交审值一致）；配套 `COPY-DECK.md` sha256 `3deec32b8e93cd3e9ba59e70e5e84d15ad70a7eb48ec19860b33a26bffa522cf`（一致）。
- 基线：`dsh-evolution-1.0` HEAD `7befffaa3`；`_lab/rc5-source` HEAD `42235f12`（均实测）。
- 方法：只读核对 v15 规范正文、插件源码与 rc5 源码；运行 `verify-budget.mjs`（只读）。未实现、未跑宿主/浏览器/安装。未引用任何未在眼前核过的他人结论；round-13 报告未读。

## Verdict：**changes-required**

无高严重度项；有 **2 个中严重度阻塞**（跨层 ALS 单实例无所有者/无落点；platform 预算自相矛盾且算术未闭合）。其余为低/需验证项。两项中项均可在不改架构方向的前提下用最小修正关闭。

---

## 中（阻塞，必须改）

### M1 · ALS `context.ts` 没有路径/唯一所有者，「同一实例」无法保证
- 证据：v15:91 只写 "`context.ts`：`AsyncLocalStorage<ModelRoute|UNKNOWN>`；`ReviewService.run` 外层始终 `runWithReviewModel(...)`"；v15:100 要求 `platform/model-policy.ts` "不 import domain" 且依赖 `currentReviewModel()`；v15:102 要求"无 ALS 上下文返回 undefined、UNKNOWN 只由 ReviewService.run 设置"；但 §4 文件清单（v15:223）没有 `context.ts`，全文也无该文件目录。
- 源码事实：当前 `domain/**` 对 `platform/**` 的 import 为 **0 条**（`Get-ChildItem domain -Recurse | Select-String "platform"` 无命中）；`shared/` 余 53 行且已计划 +20–32（v15:224）给 ModelRoute/contract 类型。
- 为什么阻塞：写门在 platform 侧读 ALS、`ReviewService.run` 在 domain 侧写 ALS；若实现各放一份 `AsyncLocalStorage`（或把 context 放 platform 导致 domain→platform 反向依赖），aux 内 pinned/UNKNOWN 归属会静默退化为 `lastUsed→requestHeader()`，直接违反 I3（"aux 由 pinned P 或 UNKNOWN"）且现有测试（无 ALS 上下文=undefined）测不出"两份实例"。这正是 v15 对 `isReviewActive` 所做的"唯一工厂/必填"治理，但 ALS 这个同样跨层的单例漏了落点。
- 最小修正（推荐，零新增分层方向）：明确唯一所有者 **`domain/review/context.ts`**（新，~15–20 行，domain 内零 platform import），导出 `runWithReviewModel` / `currentReviewModel` / `UNKNOWN`；`ReviewService.run`、aux 入口、`deliverAuxReview` 从该文件 import；`rows/runtime.ts` 从 `domain/review/context.ts` import `currentReviewModel` 并注入 `attachModelPolicyGate` 的 deps（v15:99 已把 `currentReviewModel` 列为 deps，platform 仍不 import domain）；文件清单/domain 预算（+15–20，domain 余 11,072 足够）/G0-4 补一条"gate 观察到的 ALS 与 ReviewService.run 写入的是同一实例"（aux 内 `skill_manage`/`memory` 调用在 pinned 与 UNKNOWN 两种情形下断言）。
- 备注：放 `shared/` 也自洽但吃紧（shared 2691+15≈2706/2712，余 6）；放 `platform/` 会引入 domain→platform 反向依赖，不可取。

### M2 · platform 预算自相矛盾、算术未闭合（"余 26"不成立）
- 证据：v15:223 写 "`platform/view-safe.ts`（新，~30–45：`feedbackViewOf`/`curator.view report` 的 try/catch 安全包装）"；v15:224 写 "view-safe（**总 12–20 行**：迁入 feedbackViewOf 12 行+report 包装；`routes` 净 **−9**）**+12–20** … = **+42–83 → 3933–3974 ≤4000**（余 26）"。
- 实锤：`verify-budget` 实测 platform **3891/4000**（余 109，与 v15:55 一致）；`routes.ts` 当前 590 行、`feedbackViewOf` 占 `routes.ts:336-347` 12 行整数行；`curator.view` 的 report 安全包装还不在源码中。按 v15 自己列出的逐项上限：model-policy +50、view-safe +45、curator-model +25、merge-aux +8、review-aux +6、commands −22、config-schema +4，再计 `routes` 净 −9 → **+107 → 3998/4000（余 2）**；取下限/+12–20 也得 3941–3982 而非 3933–3974。v15:224 的"= +42–83"里没有 `routes −9` 这一项（只有把 −9 隐含计入才凑出 42–83），而同一句又列"`routes` 净 −9"；`view-safe` 尺寸在同一文档两处相差约 2 倍（12–20 vs 30–45）。
- 为什么阻塞：round-13 点名的 platform 预算没有真正闭合——最坏 3998 仅余 2 行，任何一项（如 diagnostic 文案/映射 helper）超 3 行即破 4000；文档却声称"余 26"，会掩盖需要提前拆分的必要性。且 `feedbackViewOf` 自带 12 行主体，加 try/catch + 返回 `{feedback, feedbackDegraded}` 包装 + import/export + report 安全包装（`curator.view` 的 report 读取与 llm 子集提取），`view-safe` 12–20 行明显低估，~30–45 才是可落地估计。
- 最小修正：① 统一 `view-safe` 尺寸为实际内容估算（把 `feedbackViewOf` 安全版与 `curator.view` report 包装逐项给行数）；② 预算公式显式写出 `routes −9`，重算表：**+59–107 → 3950–3998**；③ 把触发预案的阈值从"实测 >4000"提前到"实测 >3985"并写死动作：先把 `feedbackViewOf` 的 try/catch 合入 `curator.view`/review.view 现有 `run()` 边界（`routes.ts:349-351` 的 `run` 已 catch，`feedbackViewOf` 可改为内联在 `runQueryOp` 内并用局部 try 兜底），`view-safe` 只保留 report 包装（~10–15 行），或按既有预案把 view-safe 并入 review-aux；再不行停下 DCR。④ rows 同型问题一并校：v15:89 的"rows 其他 +34–73"漏了 `rows/row-kit +12–18`（v15:89 明列 row-kit +12–18），实际 **+46–73**；重算 1395+46..73 = 1441–1468（仍 ≤1470，但下限不是 1429；若 review.ts 取上限 140，则 1405+73=1478 会触发 >1470 的 runDeep 拆分，应写明）。

---

## 低（不阻塞；建议本轮顺手改）

- **L1 · v15:99 与唯一工厂不变量字面冲突**：§3.3 写 `evaluateToolGate:(call)=>domainEvaluateToolGate(readWhitelist(config),call)`；§3.1（v15:64）明令"不写 `readWhitelist(config)`/`readWhitelist(host.config)`"，且 `readWhitelist` 入参是必填 `isReviewActive()` 的 `WhitelistReader`。`ConfigPort` 无 `isReviewActive`，TS 虽会拦住，但规范正文应写成 `const reader = createWhitelistReader(ctx, config); evaluateToolGate: (call) => domainEvaluateToolGate(readWhitelist(reader), call)`，否则四调用点之一在规范里是禁用形状。
- **L2 · attach-failed 诊断不可观察**：`rows/runtime.ts:50-73` 的 `diagnostics` 是本地 `InMemoryDiagnostics`（`:52`），gate 在 `provide('evolution')` 前失败会走 `:145-149` catch→`home.close()`+rethrow；`registerEvolutionRoutes`（`:143`）与 `registerCommands`（`:142`）都不会执行，诊断页/命令都读不到这条记录。v15:99 正文"记录 `model-whitelist.attach-failed` 诊断 + 抛出 Error"实际只兑现了"抛出 Error"（G0-3 括号里"Loader 错误/日志"已正确限定）。建议正文改为"诊断写入本地 sink（失败路径不可读），可观察面=抛出的 Error/Loader 日志；文案写入 Error message"，避免把不可观察的记录当可观测证据。
- **L3 · 源码行号漂移（事实成立、引用需校正）**：`safeGet` 在 `rows/row-kit.ts:67-69`（v15:64 写 72-82 是 `reviewSessionProbe`）；`liveConfigPort` 在 `row-kit.ts:114-132`（v15:50 写 105-122）；`createAssistantMessage` 注入 `kind:'model'` 在 rc5 `packages/llm/llm/src/message.ts:285-296`（v15:47 写 192-195）；`platform/curator-model.ts` 现 53 行（v15:52 写 14-22 只覆盖读 config 段，勉强）。事实本身已核：`assistant/message` 的 `message.source={kind:'model',provider,model}`（agent-loop `agent.ts:548-565` 传 provider/model，llm `message.ts:291-294` 补 kind）。
- **L4 · `/evolution condense` 改为依赖 `rows/curator` 后出现"curator 行缺失即不可用"的新边界**：现 `commands.ts:405` 直接从 `deps.services.get('llm')` 建端口，只要 runtime 行在 condense 就可用；v15 把 `CondenseService`/`evolutionCondense` 放到 `rows/curator`，`commands` 走 `serviceOf`（`op-kit.ts:79-82`，缺失→`SERVICE_UNAVAILABLE`）。标准 all/host 恒含两行（`rows/curator.ts:28-30`），但自定义只装 runtime 的部署会从"可用"变"不可用"。建议在 §1.4/行为矩阵/`G0` 写明该依赖（或把 `evolutionCondense` 提供在 runtime 行，gate 闭包同样可由 runtime 构造）——二选一写清。
- **L5 · fn.ge80/逐函数尺寸本轮无法独立复核**：本机 `node packages/scripts/verify-budget.mjs --typescript D:\dsh\dsh-evolution-1.0\node_modules\typescript` 仍输出 `fn.scanner CANNOT-DECIDE（typescript not resolved）`；因此 v15:55/224 的 `fn.ge80 29/30`、`SettingsPage 80`、`ReviewPage 85`、`createReviewPorts 98`、`buildRunChecks 90` 均属**需验证**（设计自己也规定 CANNOT-DECIDE 不算通过，不构成新阻塞，但"已实测"的表述应注明所用 TS 路径/版本，G0-10 必须带可解析 `--typescript` 实跑）。另：fn.ge80 只剩 1 槽，v15:222 只给了 3 个既有槽的确定拆分点（`SettingsLayout`、`ReviewPageBody+ReviewStatusLine`、`resolveReviewSelection`）；若新组件（`ModelWhitelistSection`/`ModelWhitelistPanel`）或 `SettingsPage` 加逻辑后任一函数达到 80，就会用掉唯一槽或超 30——建议把"新增组件也给出 ≥80 时的预拆点（Panel/Summary/Row）"写成与既有槽同级的确定项。

## 实锤（已在你眼前核过）

1. **工作区现状/预算**：`verify-budget` 实跑：shared 2659/2712、domain 18928/30000、platform 3891/4000、rows 1492/1500、client 8192/10000、scripts 7404/8000、tests.maxSpec 922/1000、`src.maxFile 598/600`（`vault/vault.ts:572-598` 区域，`Get-Content` 计 598 行）——均与 v15:55 一致；`rows/review.ts` 234 行/227 非空（v15:55、:89 一致）。
2. **唯一工厂/探针可落地**：`row-kit.ts:20-25` `RowContext` 有 `effect?`、无 `on?`（v15 需补可选 `on` 成立）；`row-kit.ts:67-69` `safeGet` 存在且被 `rows/review.ts:29,78` 使用；`ctx.get('evolutionReview')` 先例在 `row-kit.ts:72-82`（`reviewSessionProbe`）；`rows/review.ts:116-123` 实际 `ctx.provide('evolutionReview', {...})`；`row-kit.ts:114-132` `liveConfigPort.get` 对 `entriesOf(configEditor)` 无 try/catch（`entries()` 抛则每个 key 都抛，"全键抛/选择性单键错只能注 port"属实）。
3. **rc5 归属面**：`assistant/message` 在每步结算后追加、`source.kind='model'`+`provider/model` 实锤（rc5 `agent-loop/src/agent.ts:548-565`、`llm/src/message.ts:285-296`）；`Session.requestHeader()` 在 `packages/core/session/src/session.ts:189`；`sessionProjections` 服务由 `SessionProjectionRegistry` 提供（`packages/session/session-projection/src/index.ts:315-331`，`getProjections(subject: Session|ReadonlySessionData, keys?)` 在 `:561-578`），`modelSelection.lastUsed` 视图见 `packages/core/agent/src/model-selection.ts:73-89`；gate 依赖 `exec.agent?.session` 可行（auto-review 同源用 `agent.session`，`experimental/auto-review/src/index.ts:745-750`）。
4. **写门时序**：`tools/pre-execute` 为公开 waterfall（rc5 `tools/src/events.ts:18`），`PreToolDecision` 的 deny=`{kind:'deny',reason,info?}`（`contracts.ts:481-485`），流水线先 waterfall、再 ask、再 guards、deny 物化 `Error: ${reason}` 并带 durable `info`（`tools/src/pipeline.ts:312-339`）；`prepend:true` 先例=auto-review：`ctx.effect(function*(){ const stop = ctx.on('tools/pre-execute', fn, {prepend:true}); yield stop ... })`（`auto-review/src/index.ts:744-785`）；`attachToolEvents` 在 `ctx.on` 缺失时静默返回 noop（`tool-events.ts:363-364`）。v15:28/99 的 I4/挂载写法可落地。
5. **inactive 可判别、ViewStatus 四态可映射**：`review.view` 走 `serviceOf(...,'evolutionReview')`（`routes.ts:376`），服务缺失/unavailable 占位→`OpError('SERVICE_UNAVAILABLE')`（`op-kit.ts:79-82`）；路由以 HTTP 200 返回错误信封（`routes.ts:578-580`），client 把信封错误映射为 `{kind:'refused', code:'SERVICE_UNAVAILABLE', params:{service}, status:200}`（`client/core/transport.ts:184-194`）——因此 `q.review` 失败中 `failure.code==='SERVICE_UNAVAILABLE'` 可**唯一**识别 review 行未激活（`review.view` 的 `view()` 抛错只会是 `INTERNAL_ERROR`，`op-kit.ts:19-23`），与 active-but-error 可分；`QuerySnapshot` 字段 `status/data/failure/refreshFailure/refreshing`（`client/core/query.ts:10-17`），行为：首载失败=`status:'failed',data:undefined`（`:104-107`），失败后重试=`status:'loading',data:undefined,refreshing:false`（`:86-87`），有旧数据刷新中=`status:'ready'+refreshing:true`（`:86`），刷新失败=`status:'ready'+refreshFailure`（`:106`）→ v15:74 的 `loading/error/ready` 三态（含重试中/旧缓存不参与）**可实现**。
6. **客户端/配置侧**：`settings-ops.ts:14-38` 的 `saveFieldAction` 与 `resetFieldAction` 是两个独立导出动作，是 v15:143 拦截 reset 的现成插入点；`SettingsPage.tsx` 当前不消费 `q.review`（需由 whitelist controller/`ModelWhitelistSection` 调 `useQuery(q.review)` 并 retain，`hooks.tsx:14-24` 支持）；`Review.tsx:28-31` 当前只处理 loading/failed 后直接 `normalizeReview(data)`，v15 拆分 `normalizeReview(view,feedback)`+短路可行；`client/models/review.ts:22-29` 现签名为 `(data: ReviewViewData)`，确实同时读 `data.view`/`data.feedback`（v15:72 的"拆参解决 TS 窄化"与源码一致）。
7. **condense/curator 现状**：`commands.ts:402-428` 确实直接建端口+`readDoc`+`maxTokens/timeout`（`:409-412` 在 `try`（`:413`）之外）+`complete`+`deps.write.execute`；`rows/curator.ts:38-44` 每次调用重建端口并内联 `host.config`；`rows/curator.ts:66-75` 自动 tick 中 `readCuratorSettings(host.config)` 在 `setInterval` 回调内且无 try/catch（`service.run()` 的 catch 只兜异步拒绝）——v15:138 "必须修"的判断**属实**；`platform/curator-model.ts:14-53` 读 `curator.curatorProvider/curatorModel` 并内联默认 `deepseek-official`/`deepseek-v4-pro`；`platform/merge-aux.ts:19-51` 调 `createCuratorModelPort`+`complete`（`:27`），`review()` 的 `try` 从 `:26` 起（v15:110 写的 ":30 起"行号不准，但"放进既有 try"可行）。
8. **`serviceOf('evolutionCondense')` 可达**：`runtime.ts:130-131` 的 `deps.services.get = (name) => ctx.get(serviceName)`，现有 `commands.ts:305` 已用 `serviceOf('evolutionCurator')` 取 rows/curator 提供的服务（`rows/curator.ts:45`）；同 row 再 `ctx.provide('evolutionCondense', ...)` 后由 commands 取用可行。
9. **overview 降级链**：`routes.ts:231-235` 直接 `try { services.get('evolutionReview')?.view?.()?.findings } catch { null }`；若 `view()` 改为 `safeReviewView` 返回 `{degraded:true}`（无 `findings`），`Array.isArray(undefined)` 为 false→`reviewFindings:null`，与现 catch 等价——v15:72 的说明成立（实现时无需额外改 overview，或显式判 degraded 更清晰）。
10. **行号/引用抽检**：`routes.ts:336-347` `feedbackViewOf`、`routes.ts:376-394` `curator.view`（仅 `{status,suppressed}`）与 v15 一致；`contract.ts:103-104` `ReviewViewPayload`/`ReviewViewData` 形状与 v15:72 对齐；`contract.ts:105` 有 `reportRunId?: string`；`op-kit.ts:79-82` 一致；`rows/review.ts:171-229` listener 结构（`normalizeSessionFeedEvent` 在 `:176`，`sessionAudited` 早退在 `:175`，`deliver` 在 `:131-170`，`auto-review-delivery-failed` 在 `:223`）与 v15:78 的"须在 sessionAudited 早退前喂 routeTracker"要求对应：实现时要把 normalize/observe 提到 `:175` 之前，同时保持现有 audit 语义。

## 仍成立 / 已闭合（本透镜下）

- **项 1（唯一工厂/探针/inactive）**：v15 把 `isReviewActive` 设为必填、唯一工厂归 `rows/row-kit.ts` 的 `createWhitelistReader(ctx,config)`（惰性 `safeGet(ctx,'evolutionReview')`）、四调用点（auto/aux、rows/runtime 写门、rows/curator gate、rows/review）统一、inactive→off 且保留配置、G0-9 三探针×三面、inactive UI（不渲染 Section/不冻结 8 字段/ReviewPage 既有不可用）与 active-but-error 区分——**方向闭合、机制可落地**；唯一缺口是 L1 的字面 `readWhitelist(config)` 和 M1 的 ALS 落点（同属"唯一实例"治理）。
- **项 3（CondenseService/gate 工厂/同 row）**：架构方向成立（独立 domain `CondenseService`+`CondenseWritePort` 由 rows/curator 注入；commands 薄壳不建端口/不传 write；`CuratorService` 只 nominate/run/report；gate 判别联合与真值表自洽；10 条文案+诊断 op×reason 一一对应；`reportRunId` 三态与 `reportDegraded` 的方向合理）。**未逐行核** `domain/curator/service.ts` 的 `report()`/`run()` 返回与 `report.ts:100`（无 skipped）、`Curator.tsx:45-72`、`normalizeCurator` 的具体字段——列"需验证"，不阻塞设计方向。
- **项 4（读错/降级/wire/开关写失败）**：`readError>degraded` 优先级、`normalizeReview(view,feedback)`、`{savedNamesFull}`/差五态/最新值/`savedCount=count+invalidCount`、空草稿/开关写失败/`modeOn` 三态/恢复默认安全顺序/部分失败"刷新后决定下一步"——规范自洽，未发现互相矛盾或与源码相悖处；实现复杂度高但预算内（client 余 1808）。
- **项 5（写门/ALS/归因/发布硬门）**：挂载时序（provide 前 attach、`ctx.on`/`ctx.effect` 检查、prepend、抛错使 runtime apply 失败）、归因链（`lastUsed→requestHeader()`、`current/pending` 不参与、无 ALS=undefined、UNKNOWN 仅 aux）、`evaluateToolGate` 的只读白名单（`inspect/list/review`）与 `action=unknown`、发布硬门（真实模型证据不豁免、registry 新装 fresh profile、rc5 真机矩阵、不移动 0.78.0）——方向成立且与 rc5 源码不冲突；待实现与 G0 实测。

## 替代/更优解

1. **M1**：见上——ALS 归属 `domain/review/context.ts`，rows/runtime 负责把 `currentReviewModel` 注入 platform gate；这样 platform 零 domain import、domain 零 platform import、shared 不爆，且"同一实例"在编译期只有一个 import 源。G0-4 加一条"gate 观察到与 ReviewService.run 写入同实例"的集成断言。
2. **M2**：若 `view-safe` 确要 ~30–45 行，可把 `feedbackViewOf` 的安全包装收敛为 `routes.ts` 内 `runQueryOp` 的局部 try（`feedbackViewOf` 留在 routes 内并返回 `{feedback, feedbackDegraded}`），`platform/view-safe.ts` 只保留 `safeReportOf`/`safeFeedbackOf` 的共享小工具（~10–15 行），既保住 `routes.ts` ≤600（当前 590，迁移+调用净 −9 → 581，余 19）又把 platform 净增压到 ~+60–80；同时把 verdict 触发阈值写成"实测 >3985 即启用预案"。rows 预算表按 +46–73 重算并写明 review.ts 取 140 时触发 `runDeep` 拆分。
3. **L4**：更简做法是让 `CondenseService` 仍在 runtime 行装配（`commands.ts` 用 `deps.services.get('evolutionCondense')`，runtime 提供），gate 闭包与 `readWhitelist(reader)` 同样可注入；这样保持"curator 行缺失时 condense 仍可用"的现状，且不动 rows/curator 行数。若坚持放 rows/curator，则在 §1.4 写明依赖边界即可。

## 需验证（本轮未独立核定 / 需实现期实测）

- **fn.ge80 29/30 与逐函数尺寸**（`SettingsPage 80`、`ReviewPage 85`、`createReviewPorts 98`、`buildRunChecks 90`、`fn.max 100`、`row apply 160/200`）：`verify-budget` 在本机 `--typescript node_modules/typescript` 仍 `CANNOT-DECIDE`；需给出可解析 TS 路径的实跑输出。G0-10 必须真 AST。
- **rows 实计**：`rows/review.ts` 120–140、rows/runtime +9–12、rows/curator +25–40、rows/row-kit +12–18、rows/merge +0–3、合计 1441–1468（≤1470 需 review 取 130 且其他取下限侧；取 140 时 1478 触发拆分）；`rows/review.ts` 不是 maxFile 属实（maxFile=`vault/vault.ts` 598）。
- **platform 实计**：`view-safe` 真实行数、`routes.ts` 迁移后 ≤600、`curator-model` +15–25、`commands −22`、`model-policy` 35–50、`createReviewPorts ≤100`、`review-aux` +3–6。
- `domain/curator/service.ts:365-370,392-393,414`、`domain/curator/report.ts:100`、`run.ts:249-251`、`client/models/curator.ts:36-87`、`Curator.tsx:45-72`、`curator.view` 现状与"reportRunId 三态/`reportDegraded`/`llm.message` 唯一显示载体"的逐行对应（本透镜只核了 contract 形状与 routes 调用点，未逐行读 curator 实现）。
- `safeReviewView` 包 `states()/home.read(getMeta('review.last'))/parseJsonObject` 的实际调用点（`domain/review/service.ts:51-86,587-590`、`analyzeReview`）：v15 声称已核；本轮未逐行重核 `service.ts`，列需验证。
- `SettingsPage` 当前非空行数（v15 称 80）与"抽 `SettingsLayout` ≤90"；`ModelWhitelistSection` 各函数 <80 的拆分可行性；新 i18n key 数（~110–140）与 8 语/静态 key 测试。
- `normalizeReview` 改签名后 `Review.tsx` 的 TS 窄化（v15 引 R34 TS6 实测，本轮未复跑）。

## 未验证（明示边界）

- 未运行宿主/浏览器/安装/任何测试；G0-1..15 全部未实测。
- 未读 round-13 报告与 REVIEW-ROUND-13.md（独立评审，不引用他人结论）。
- 未逐行核：`domain/review/service.ts`（`turnEnd`/`ackDelivery`/`view()`/`settings()`/`analyzeReview` 的实际签与行号）、`domain/review/executor.ts`、`domain/review/aux-queue.ts`/`aux-delivery.ts`/`turn-accumulator-store.ts` 具体行数、`platform/review-aux.ts` 的 `createReviewPorts` 行数、`platform/tool-events.ts` 的 `sessionAudited` 探针全文、`platform/config-schema.ts` 的 `reviewConfig` 叶子形状与 `.volatile()` 支持、`client/i18n`、`params.ts/PARAM_CARDS`、`verify-parity.mjs` 硬编码 360/99/44/259、`i18n 46`、`settings-save 46` 等账目数字；这些属 v15:49-56 的自述源码事实，**未全部独立复核**，仅供实现前 G0 逐项对账。
- 未验证 `CuratorService.report()` 的 `reportRunId` 语义、`normalizeCurator` 现状、`Curator.tsx` 现有 `—`/首运行文案、`reportDegraded` 透传路径。

## 必须修清单（进入下一轮前）

1. **M1**：为 ALS 指定唯一文件/所有者（推荐新 `domain/review/context.ts`，~15–20 行，domain 零 platform import），`ReviewService.run`/aux 入口写、`rows/runtime` 读并注入 platform gate；补文件清单、domain 预算、G0-4"同实例"断言。
2. **M2**：统一 `view-safe` 尺寸（30–45 或 12–20，并与内容一致），预算表显式含 `routes −9` 并重算（当前逐项上限真实值 3950–3998，非 3974）；写明 >3985 即触发的具体收敛动作；rows 表按 +46–73 重算并写明 review.ts=140 时的拆分触发。
3. 顺手修低项：L1（v15:99 改 `readWhitelist(reader)`）、L2（attach-failed 可观察面措辞）、L3（行号）、L4（condense 行依赖边界）与 L5 的 fn.ge80 拆分点/TS 路径。
