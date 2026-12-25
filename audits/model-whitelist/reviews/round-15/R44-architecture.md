# R44 架构 / 长期最优 / 反屎山独立评审（round-15，v16）

- 评审对象：`MODEL-WHITELIST-DESIGN.v16.md`（SHA-256 `21e4a15a…7732`，实测一致）、`COPY-DECK.md`（`2c839a83…fcd6`，实测一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（实测）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（实测）。只读审查；未改产品源码、未跑宿主/浏览器/安装；仅只读查询与 `verify-budget`。
- 立场：不预设 v16 已修好，不引用任何未亲核的结论；上一轮报告只用于定位待核点，论据全部来自本次源码实读。

## Verdict

**`changes-required`** —— 1 个高阻塞 + 4 个中阻塞。v16 把上一轮 H1 的**方向**（保留 sessionScoped、把 audited 写进谓词与矩阵）、H2 的方向（domain 纯 state machine + rows 薄适配）、ALS 单例、reader 唯一工厂、CondenseService 拆分、C2/V1 账都补对了；但**冻结稿的唯一活跃探针仍在三处写错实参个数**，且 `deliverCompletedTurn` 的 audited 输入、`turn-pipeline` 的 observe 签名、platform reader 的依赖归属、view-degrade 的行数账仍未闭合。不能以“实现时再看”放行。

## 高（阻塞）

### H1. 唯一活跃探针 `safeGet(ctx,'evolutionReview')` 在 v16 仍写错参数个数：按字面不可编译；宽松执行时恒为 active，直接把 I5/G0-9 的 inactive→off 反转

- 现签名（实测）：`rows/row-kit.ts:67-69` `export function safeGet(ctx: RowContext): (name: string) => unknown`，柯里化；`rows/row-kit.ts:71-82` 的 `reviewSessionProbe` 也是 `safeGet` 后 `get('evolutionReview')` 的用法。
- v16 冻结正文**三处**仍写两参：§1.3 I5（:29）`safeGet(ctx,'evolutionReview')===undefined`；§3.1 唯一工厂定义（:64）`isReviewActive: () => safeGet(ctx,'evolutionReview') !== undefined`；§4 文件清单（:223）同样。题设所称的 `safeGet(ctx)('evolutionReview')` 并未落进文档。
- 后果：
  1. TS 严格检查下直接 `TS2554: Expected 1 arguments, but got 2`，`createWhitelistReader` 这个唯一工厂无法按冻结稿落码；G0-10 的 AST/tsc 会红。
  2. 若实现者按 JS/放宽签名照抄：`safeGet(ctx)` 返回的是访问器函数，`!== undefined` **恒真** → review 行被禁用/未挂载但 loader 保留 `review` 配置（mode=true+名单）时，写门与 curator 门仍按 active 拦截，而 UI `q.review` 为 SERVICE_UNAVAILABLE → 隐藏 Section、不冻结 8 字段，用户看不到也无法在界面关闭一个仍在拒绝写的门。这正是 G0-9 第二探针要防的静默失配。
- 最小修正：三处一律改为 `safeGet(ctx)('evolutionReview')`；建议在 `row-kit` 直接给 `isReviewActive` 语义命名（`isReviewServiceActive(ctx)`）避免再次错位；G0-9 三探针必须分别断言写门/curator/auto 的实际 off/on，而不只是编译通过。

## 中（阻塞）

### M1. H1 只修了一半：`deliverCompletedTurn` 的 deps/签名没有 `audited`/`isAudited`，正文却要求它“再判 audited”；非 completed 早退又绕过 audited

- v16 §3.2（:80）`evaluateDelivery(snapshot, {started,routes,last,foreground,audited,reviewEnabled,reviewMode})` 需要 `audited`；:84 明确“**再判 `audited`：false→静默 return**”。
- 但 :81 的 deps 是 `{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`，第二参是 `{sessionId,session,reasonKind,messages,routes}`——**没有任何位置能拿到 `audited`**。rows 的 `sessionAudited` 是 platform probe（`createSessionAuditedProbe(get, {sessionScoped})`，`platform/tool-events.ts:315-336`），domain 不得 `get('agents')`，也不能自己算。
- 同一段 :78 又说 `sessionAudited` 早退仍在 listener 中（“在 `sessionAudited` 早退前喂 routeTracker”）。若 rows 保留该早退，则 `deliverCompletedTurn` 只会被 audited 会话调用，:84 的 audited 分支是死代码，`audited` 参数只在单测里有意义；若 rows 去掉早退而改由 deliver 判，则 :82“非 completed：直接既有 `review.turnEnd` 返回”发生在 audited 判定之前 → **非审计会话的 aborted/pending 轮也会首次调用 turnEnd**，改变现有行为（现状 `rows/review.ts:175` 对非审计会话连非 completed 也不进 turnEnd）。
- 最小修正：把 `isAudited: (sessionId) => boolean` 或第二参 `audited: boolean` 补进 deps/签名，明确由 rows 在 `normalize→observe` 后计算传入；写死流程：`non-completed` 对 audited 才走既有 turnEnd（非审计静默）；`off` 对 audited 走 legacy；`on` 用同一个 `audited` 调 `evaluateDelivery`。删除“rows 早退 + deliver 再判”的双重口径。更新 G0-13/G0-14 的非 completed×非审计断言。

### M2. `turn-pipeline.ts` 冻结接口自相矛盾且缺 session 键：:78 是 `observe(sessionId, normalized)`，:89 导出 `observe(ev: NormalizedFeedEvent): void`；`NormalizedFeedEvent` 只存在于 platform 且不含 sessionId

- 源码事实：`platform/tool-events.ts:406-424` 的 `normalizeSessionFeedEvent(event)` 返回 `{kind: SessionFeedKind; data: Record<string, unknown>}`；`SessionFeedKind` 定义在 :406；**没有** `NormalizedFeedEvent` 这个导出类型，返回对象也没有 sessionId（session 是 listener 第一参单独给的，`rows/review.ts:171-176`）。domain 若 import 该类型即违反“零 platform import”（:89），`verify-structure` R01/R03 也不允许 domain→platform。
- :89 的 `TurnRoutes {started,routes,last?}` / `createTurnPipeline(deps): {observe(ev): void; take(sessionId): TurnRoutes|undefined; sweep(now): void}`：`observe` 既无 sessionId 又返回 void，如何按会话写入状态机、谁在何时调用 `take`/`sweep`、reducer 输出 `{observe:'noop'|'accumulate'|'take', turn?}` 交给谁，均未定义；`:78` 与 `:89` 两个调用形态互斥。这使 `rows/review` 120–140 行和 rows 1441–1468 的账不可核。
- 最小修正：在 domain 定义自己的结构类型（如 `TurnFeedEvent {kind:'turn-start'|'user-message'|'assistant-message'|'tool-call'|'tool-result'|'turn-end'; data: Record<string, unknown>}`，不 import platform），`observe(sessionId: string, ev: TurnFeedEvent)`，`take(sessionId)` 只在 `turn-end`（且无论 audited/completed）由 adapter 调用；`sweep(now)` 写明谁调（例如 turn-start 且 `get('agents')` 可用时），否则删掉这个无调用者的导出。reducer 输出与 observe 的返回值/内部消费必须二选一写死。

### M3. platform 读 `lastUsed/requestHeader` 的依赖归属不闭合：读者在 `rows/row-kit`，deps 未注入，而 R01 禁止 platform→rows

- v16 :99 的 `attachModelPolicyGate` deps 为 `{get（读 sessionProjections）, diagnostics, currentReviewModel, evaluateToolGate}`；:100 的 handler 却直接调用 `readLastUsed(get, exec.agent?.session)`、`readRequestHeader(exec.agent?.session)`；:223 把这两个 reader 放在 `rows/row-kit.ts`。
- 实测门禁：`packages/scripts/verify-structure.mjs:14-16` R01 规定 `platform -> node+shared+platform+@deepseek-ai allowlist+lock.ts`，不含 rows；platform 若 `import { readLastUsed } from '../rows/row-kit.ts'` 直接红。若让 platform 自己读 `get('sessionProjections')`，则读者归属 platform，与 :223 和 +12–18 行账不符。
- 另：`RowContext` 现只有 `effect?`（`row-kit.ts:23`），确无 `on?`；v16 :99 说“`RowContext` 补可选 `on/effect` 类型”不准确（`effect?` 已有，只需补 `on?` 与 `on` 的 options 类型），小。
- 最小修正：二选一并同步账——(a) 把 `readLastUsed`/`readRequestHeader` 作为 deps 由 rows/runtime 注入（读者仍在 row-kit，deps 写全签名）；或 (b) 读者移入 `platform/model-policy.ts` 或新的 platform reader 文件，rows 只传 `get`。同时把 `RowContext` 的 `on?`/options 形状写进类型清单。`exec.agent?.session` 本身成立（rc5 `packages/core/agent/src/runtime-types.ts:195` 的 Agent `readonly session: Session`；`session.requestHeader()` 在 `packages/core/session/src/session.ts:189`；`modelSelection` 投影 `wire.view` 含 `lastUsed`，`model-selection.ts:73-91`）。

### M4. 预算/文件账仍有两处互相打架：`view-degrade` 文件清单 30–45 行 vs 预算 24–32 行；platform 区间与“余 15”按错的下界算；snapshot/policy/enable 无文件路径

- 文件清单 :223：`platform/view-degrade.ts`（新，**~30–45**）；预算 :224：`view-degrade（**总 24–32 行**：迁入 feedbackViewOf 12 行+四态 report 包装；routes 净 −9）**+24–32**`，并据此得 platform `+53–94 → 3944–3985（余 15）`。
- 按实际要装的东西数：`feedbackViewOf` 现成 12 行（`routes.ts:336-347`）搬入后要包 try/catch 并返回 `feedbackDegraded`（~17–20 行）；`curator.view` 现**完全不读 report**（`routes.ts:377-393`），新增 `base.reportRunId` 三态 + report 安全子集（~11–14 行），加 import/模块头，现实落点更接近 **30–36 行**，即文件清单的 30–45 更可信。按 30–45 重算 platform 为 **3950–3998**，仍 ≤4000，但“余 15”和 3985 触发线均不成立；一旦实测 3998，>3985 预案必触发，合并 feedback try 只能省 8–10，结果 3988–3990，能活但无余量。
- :224 的“`routes.ts:233` overview”与 `routes.ts:376` 行号属实；:224 把 platform 拆项逐项相加本身对（min 53/max 94），错在 view-degrade 取值与 :223 不一致。
- 文件清单仍缺 `domain/model-whitelist/{snapshot,policy,enable}` 的具体路径与行数（只在 Slice 1 :231 出现“snapshot/policy/enable”字样）；`auto-delivery.ts` 无行数预算（只说“含在 domain 预算”）；`context.ts` 有 15–20（:91、:224）与 15–25（:72）两说。domain 余 11,072 不会爆，但“账闭合”不成立。
- 最小修正：以 30–45 重算 platform（写明上界 3998 与触发预案后的 3988–3990，或先把 view-degrade 压到 ≤32 的明确写法再保留 3944–3985）；补 `domain/model-whitelist/snapshot.ts|policy.ts|enable.ts` 与 `review/auto-delivery.ts` 的行数；统一 `context.ts` 行数。G0-10 仍须用可用 TS AST 实跑（当前环境 `fn.scanner` 为 `CANNOT-DECIDE`/unavailable，29/30 与函数行数本次不能独立复核，设计自述一致）。

## 低（不阻塞，建议随手修）

- L1. `sweepDeadSessions` 不是“周期清理”，也不是 route sweep：实测它清的是 `DebtBookStore`（`domain/review/debt.ts:93-102`，经 `service.ts:577`），当前只在 **audited turn-start** 调用（`rows/review.ts:180-181`，且 :175 已早退）。v16 :89 把它写成“`get('agents')` 周期清理”并放进 rows 薄 listener：① turn-start 对非审计会话不再经过早退时，它是否仍应调用？若在 observe 后、audited 判断前调用，则非审计会话的 turn-start 也会清死债务（轻微行为变化）；② routeTracker 的失效项只靠 turn-end 的 take+删除与 TTL/cap，`createTurnPipeline.sweep(now)` 无调用者。建议写明“sweep 仅清理 review 债务、保留原 audited turn-start 触发条件/或明确改为全体触发”，并决定 `sweep(now)` 删或接线；G0-13 加一条。
- L2. 行为矩阵与 `evaluateDelivery` 顺序在重叠条件下口径不一：顺序 4 `reviewEnabled===false` 先于 5 `inject` 先于 7 `on-invalid/on-empty`，故 `inject`+坏名单/空名单 → `requires-aux`，`reviewEnabled=false`+空/坏名单 → `off-by-switch` 走 turnEnd；而 :202 矩阵行“on；空/坏/非布尔 mode/readError”写 skip empty-list/config-invalid/read-error。建议在矩阵注明“默认 aux 且 reviewEnabled=true；重叠按 §3.2 顺序”，或把顺序与矩阵统一。
- L3. 文案/命名小不一致：`createWhitelistReader` 的“`get` 走 `liveConfigPort`”应写成“`get: key => config.get(key)`（config 即 `liveConfigPort` 产物）”；若照字面 `liveConfigPort(config)` 会把 ConfigPort 当 configEditor，`entries()` 不存在 → 全 undefined → 恒 off。`RowContext` 只需补 `on?`（`effect?` 已在 `row-kit.ts:23`）。`governanceGate`（Curator）与 `gate`（CondenseService deps）同物异名，建议统一。`SERVICE_NAMES`（`routes.ts:180`）现连 `evolutionCuratorJobs` 都未列（`rows/curator.ts:39` 已提供第二个键），row-kit 头注“每行恰好一个 evolution* 服务”本就不实；加 `evolutionCondense` 合理，但顺手把清单/注释对齐，别让新键成为例外。
- L4. 配置 schema 与 readWhitelist 的“单一校验权威”可再收：`review.modelWhitelist` 用 `z.array(z.unknown()).default([])`，非数组（如手改成字符串）会被 schema 拒绝，与 `readWhitelist` 的“非数组→on-invalid”分支和“坏值不拒载 row”存在张力；`modelWhitelistMode` 已用 `z.any()`。建议两个都 `z.any().default(false/[])`，校验全部交给 `readWhitelist`，避免 schema/读取两套判据。G0-6 保留坏值实测。
- L5. 小：`inactive` 快照的 `rawMode/modeOn` 未定义（reader inactive 直接返回 off 快照时 modeOn 取 false 还是 null）；建议写死 `modeOn:false, readError:undefined`（反正 inactive 不渲染），避免 UI 误读。`safeReviewView` 15–25 与 `<25` 统一。`reviewHeadline` 优先级 3 的分支条件在 `enabled===false` 且 state on 等，已说明，无需改。

## 实锤（本次源码核对）

- 哈希/HEAD 与题设一致；`verify-budget`：rows 1492/1500、platform 3891/4000、shared 2659/2712、maxFile 598/600、scripts 7404/8000、tests.maxSpec 922/1000、fn.scanner unavailable（缺 TS）。
- `rows/row-kit.ts`：`safeGet(ctx)` 柯里化 :67-69；`RowContext` 有 `effect?`（:23）、无 `on`；`reviewSessionProbe` 用 `get('evolutionReview')` :72-82；`liveConfigPort` 读 `entries()` :93-122。
- `rows/review.ts`：provide `evolutionReview` :116；`sessionAudited` 早退 :175；normalize :176；sweep :180-181；inject/ack :150-169；listener 171-229；全文件 234 行/227 非空。
- `rows/runtime.ts`：`ctx.provide('evolution',host)` :73；`registerEvolutionRoutes` :143；apply 失败 catch/close/rethrow :145-149；async apply :43。
- `domain/review/service.ts`：`run` :535；`runWithEditRound` 包 `#executeAux`（约 :565-567）；`sweepDeadSessions` 委托债务 :577；`view()` 读 settings/analyze/states/home 在 :587-590 起；`ReviewView` 类型 :122。
- `domain/review/debt.ts:93-102` sweep 只清 `#books`；`platform/tool-events.ts:315-336` `sessionAudited` probe，:406-424 normalize 返回 `{kind,data}` 无 sessionId、无 `NormalizedFeedEvent` 类型；`FAMILY_MODEL_TOOL_NAMES=['memory','skill_manage','skill_search','skill']` :26。
- rc5 `vendor/cordis/src/reflect.ts:280-289` `get(name, strict=true)` 仅在提供 fiber `FiberState.ACTIVE` 时返回；`provide` :324-360 是 fiber effect。**结论：review row apply 抛错后即使 store 残留，strict get 也返回 undefined**，上一轮担心的“provide 残留”被源码层消解（仍建议 G0-9 真机探针确认 loader 行为）。`vendor/cordis/src/events.ts:104-124` `on(name, listener, options?: boolean|EventOptions)`，`prepend?: boolean`；:155 `options.prepend ? 'unshift' : 'push'`；`packages/core/scope/src/index.ts:171-181` scopeTarget 对无 tag（root listener）一律放行 → 根 `tools/pre-execute` 监听可见所有 agent scoped 调用。`tools/pre-execute` 契约 `packages/core/tools/src/events.ts:18`，`PreToolDecision` deny `contracts.ts:473-485`，exec 字段 `contracts.ts:249-262`。
- `packages/scripts/verify-structure.mjs:14-16` platform 允许集不含 rows；`verify-parity.mjs:152-153,537-540,623-640,659-661` 硬编码 360/99/44/14-39-44-2 属实；`shared/contract.ts:103-104` ReviewViewPayload/ReviewViewData 现状，`CuratorViewData` 仅 `{status,suppressed}`。
- `platform/routes.ts:180` SERVICE_NAMES 10 项无 `evolutionCondense`、也无 `evolutionCuratorJobs`；:233 overview 直接 `evolutionReview.view().findings` 于 try/catch；:336-347 `feedbackViewOf`；:376 `review.view` 现不读 report；:377-393 `curator.view` 不读 report；`platform/curator-model.ts:14-22` 读 config 并内联默认；`platform/merge-aux.ts:19-31` 调 `createCuratorModelPort` 且 `model.complete` 在 try（`review` 内 try/catch :52+）；`platform/commands.ts:402-428` condense 现用 `deps.config/skills.readDoc/write.execute`；`rows/curator.ts:31-44` 每次重建端口、:39 provide `evolutionCuratorJobs`、:66-75 自动 tick 的 `readCuratorSettings` 在 try/catch 外。
- `domain/curator/service.ts`：`CuratorModelPort.complete` :31-33；`status()` :161-168；`report(runId?)` :268-285（undefined/'' → null）；`#nominate` :286-320，`model.complete` 在 try :300；全服务仅 :300 一处模型调用；`run()` :365+ 先 `#settings` 再 `#nominate`。`SKILL_ACTIONS` 14 项（`domain/skills/skill-write-service.ts:51`），只读确为 `review/list/inspect`，`feedback/pin/unpin/extract` 均写——v16 放行/拒绝集合与源码一致。
- `shared/contract.ts:103-104`；`domain/review/service.ts:587-590` view 读配置/分析未捕获；`client/core/query.ts:8-15,86-107` 确有 `refreshing/refreshFailure/status`。

## 仍需验证 / 未验证

- H1 的 `safeGet` 两参：tsc 会报错；宽松运行时“恒 active”的反转是源码推演，未跑（只读、不实现）。
- G0-1..15 全部未真机：尤其 prepend 与后注册 ask、PTC/子代理 ALS 传播、curator 真 timer、condense 真写回、curator.view report 三态、feedback/report 降级、模式保存/回读/恢复默认。
- `fn.ge80 29/30`、`SettingsPage/ReviewPage/createReviewPorts` 行数当前无法 AST 复核（scanner unavailable）；v16 的 rows 1441–1468、platform 3944–3985 均为纸面数；view-degrade 真实 30–36 行需落码时实测。
- `z.array(z.unknown())` 对非数组配置在 rc5 loader 下是拒绝行加载还是仅表单校验，未实测（G0-6）。
- review 行 apply 抛错后的 loader 行为：rc5 strict get 理论上返回 undefined；仍建议 G0-9 增“apply 抛错/部分注册”实测。
- `contract?.session` 运行时在 PTC 嵌套/子代理下是否就是调用会话（源码类型成立，行为未实测，G0-1/8）。
- 默认治理路由 fresh 目录可见性（G0-11）、真实模型发布硬门、8 语/390/暗色/读屏。

## 仍成立（v16 值得保留）

- **保留 `sessionScoped` 范围是诚实且最小的**：不扩大自动复核到 chat preset/非审计会话，也承认现有限制（chat 需工具面暴露 memory/skill_manage）；把 `foreground` 与 `audited` 拆开、`off` 先于两者、非前台/非审计静默，并写进矩阵和“更多说明”——方向正确，只需补 M1 的输入接线。
- **ALS 单例 `domain/review/context.ts`**：`AsyncLocalStorage<ModelRoute|UNKNOWN>` 只在 `ReviewService.run` 写，rows/runtime 注入 `currentReviewModel` 给 platform，platform 不 import domain；与现有 `domain/skills/edit-round.ts` 的 EDIT_ROUND 同构但关注点分离（编辑轮次 provenance vs 模型归属），不合并更干净。`aux pinned/UNKNOWN` 优先、无 ALS 返回 `undefined`（非 UNKNOWN）、`current/pending` 永不参与——契约正确；G0-4 覆盖并发/嵌套/旧 aux。
- **`createWhitelistReader(ctx, config)` 作为唯一工厂、`isReviewActive` 必填惰性**这一架构选择正确（概念上）：四调用点 auto/aux、runtime 写门、curator gate、review 全传 reader；`safeGet` 吞抛 → 缺/抛 → inactive/off；rc5 无 `host.rows`，用 `evolutionReview` 服务存在性 + strict get 是诚实探针。只需修 H1 的字面实参和 M3 的依赖归属。
- **reader/写门/curator 门用同一 reader 方向**：写门只跨行只读 review 配置；review 行缺失→off（随模块关闭），不发明第二配置源；`readWhitelist` 单一解析/校验权威、`evaluateEnable`、`whitelistFailureReason` 三 helper 收口，避免各处三元；`modeOn` 三态、`rawMode` 保留原值、`readError` 独立；`isReviewActive` 不再可选，类型上阻止假 reader。
- **降级/错误语义分层清楚**：`safeReviewView` 包整个 `review.view()`（settings/analyze/states/home.read/parseJson）、`feedbackDegraded` 只降反馈区、`reportDegraded` 只降“上次结果”、`readError > degraded > query error`、`viewStatus` 只信 fresh 成功且 refreshing 禁控件、`reportRunId` undefined/'' 正常空态 vs 有 id 但 null/抛错降级——不伪造空态、不把旧缓存当实时；overview degraded→null 与现有 catch 等价。
- **CondenseService 独立 + 共享 gate 工厂 + 同一 curator row 提供 `evolutionCurator`/`evolutionCondense` 两服务**：技能改写与 curator 生命周期分离正确；`commands.ts` 变薄壳、不建端口/不传 write；`CondenseService` deps `{model,gate,skill,write,settings}`、gate 后不读不写不调模型、gate 前仅一次 readDoc；`SERVICE_NAMES`/依赖披露（condense 现随 curator 行可用，行缺失→SERVICE_UNAVAILABLE）已写；`CuratorService` 方法清单 v16 改为“移除 condense、保留其余现有方法”准确（实测有 scan/status/pause/report/scope/suppressed/suppress/unsuppress/consolidate/restore/healthView/mutations 等）。
- **curator 全路径收口**：自动 tick 的 `readCuratorSettings` 与 `svc.run()` 一起进 try/catch（修 :66-75 现状）、手动 run/工作台 curator.run/condense 同 gate；`available()` 只探 llm、`complete(input,route)` 必填 route 不再读 config、`completeLegacy` 仅 off；全键配置故障沿用既有失败语义、选择性白名单键错走 read-error、治理路由错走 route-unreadable、`auto` 只读 `review.*` 不受 curator 路由错影响；merge 不管、merge-aux 显式 route 放既有 try 内；`report()` 语义以 `base.reportRunId` 判三态、`llm` 安全子集、`normalizeCurator` 透传、唯一显示载体 `llm.message`；G0-11 10 组 op×reason 完整。
- **预算兜底方向已修正**：>3985 先“feedback 的 try 并入 routes 侧、view-degrade 只留 report 包装”（真实减项 8–10 行），不再写“并入 review-aux”这种不改总行数的假动作；>4000 停下 DCR 是诚实边界。**rows 超 1470 先迁 runDeep 14** 也是可执行预案（现 `runDeep` 14 行在 `rows/review.ts:102-115`）。
- **C2 冻结 + V1 显式 DCR**：C2 99/44/tier 14-39-44-2 不动，新增 2 项 V1（`PARAM_CARDS` 8 C2+2 V1、`PARAM_CATALOG` 101、`EXPECTED_REQUIREMENTS` 360→362、sha 重算、G06 259→261、E3 copy 46、i18n 46、config-schema 46、settings-save 46）；`verify-parity` 硬编码修改被明确为 DCR 并重算；G0-10 要求真 AST；Slice 1–3、发布硬门（fresh profile、同 tag、rc5 真机、至少一次真实模型）保留，未以 mock/单测替代；`SettingsLayout`/`ReviewPageBody`/`resolveReviewSelection` 的拆分原则（<80 才新增，否则同槽 ≤100）正确。
- **G0-1..15 覆盖面**：本轮新增 G0-4 ALS、G0-9 三探针×三门、G0-11 真 timer 端到端、G0-12 各降级归位、G0-13 debt、G0-14 前台×写门，切中本轮风险面；只需补 M1/M2 接口对应的探针输入。

## 替代方案 / 推荐

1. **H1**：`createWhitelistReader` 内只写一次活性名（`isReviewServiceActive(ctx)`），调用处不可能再错位；G0-9 三探针分别跑写门、curator、auto 的 off/on 结果，而不是只看服务存在。
2. **M1/M2 合并**：domain 定义 `TurnFeedEvent`，`createTurnPipeline({ttlMs,maxSessions,now?})` 导出 `observe(sessionId, ev): TurnEventOutcome`（`{kind:'routes'|'turn', turn?: TurnRoutes}`）或保留 void 但 `take` 只由 adapter 在 turn-end 调；`deliverCompletedTurn(deps, {sessionId, session, reasonKind, messages, routes, audited})`，rows 流程固定为 `normalize → pipeline.observe(sessionId, ev) → if (!sessionAudited(sessionId)) return（observe 已做 take/turn-end 清理）→ if completed deliver(...audited=true)`。这样非 completed 的既有 turnEnd 也只在 audited 会话发生，与现状 :175 一致；`audited` 仍是 `evaluateDelivery` 的显式输入，H1 才算闭环。或者把 `isAudited` 放 deps，由 deliver 统一判，rows 不早退（但必须让非 completed 分支也先过 audited）。
3. **M3**：读者随 deps 从 rows 注入（`readLastUsed/readRequestHeader` 留在 row-kit），既满足 R01 又保持 platform 只做采集/判定；若希望 platform 自足，就移入 platform 并同步 rows 账。
4. **M4**：先用 30–45 的 view-degrade 上界把 platform 写成 3950–3998，并决定是否真的需要 `reportDegraded` 的 llm 透传（若不需要，report 包装可更薄）；或者明确把 view-degrade 压到 ≤32 的代码形态（例如 report 包装返回 `{llm?,reportDegraded?}` 的 8 行实现），再保留 3944–3985。两选一，别同时写两个范围。
5. **配置 schema（L4）**：`modelWhitelistMode: z.any().default(false).volatile()`、`modelWhitelist: z.any().default([]).volatile()`；`readWhitelist` 已是唯一解析器，schema 不再承担第二套合法性判据，坏值不拒载与 on-invalid 分支同时成立。G0-6 仍实测坏值载入。
6. **sweep（L1）**：保留“turn-start 且 audited 时 `review.sweepDeadSessions(isAlive)`”在 rows adapter 内、且在 sessionAudited 早退之后（与现状完全同）；routeTracker 不依赖 sweep，turn-end take + TTL/cap 已够；`createTurnPipeline.sweep(now)` 若无调用者就删，避免死接口。

## 必须修清单（回到 v17 前）

1. **H1**：三处 `safeGet(ctx,'evolutionReview')` → `safeGet(ctx)('evolutionReview')`（建议加 helper 固定语义）；G0-9 补 inactive 三探针的写门/curator 实际结果断言。
2. **M1**：`deliverCompletedTurn` deps/签名补 `isAudited`/`audited`；写死 rows 与 deliver 的判定顺序；非 completed 对非审计会话不得调 turnEnd；更新 G0-13/G0-14。
3. **M2**：统一 `observe(sessionId, ev)` 的 domain-local 事件类型（不得 import platform）；定义 `take`/`sweep` 调用者与 reducer 输出消费；对齐 :78 与 :89。
4. **M3**：`readLastUsed`/`readRequestHeader` 经 deps 注入或移入 platform；platform 不得 import rows；`RowContext` 只补 `on?`。
5. **M4**：统一 `view-degrade` 24–32 vs 30–45；按真实上界重算 platform（3950–3998 或给出 ≤32 的写法）；补 snapshot/policy/enable/auto-delivery 文件路径与行数；统一 context.ts 行数。
6. 建议同轮顺手：L1 sweep 语义与 `sweep(now)` 去留、L2 矩阵重叠优先级、L3 命名/服务清单、L4 `z.any()`、L5 inactive 快照字段。
