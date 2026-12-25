# R41 架构 / 长期最优 / 反屎山独立评审（round-14，v15）

- 评审对象：`MODEL-WHITELIST-DESIGN.v15.md`（SHA-256 `ecfe3e5c…b7c6`，实测一致）、`COPY-DECK.md`（`3deec32b…22cf`，实测一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（实测）；rc5 源码 `D:\dsh\_lab\rc5-source`（`packages/core/tools`、`packages/core/scope` 实读）。只读审查；未改产品源码、未跑宿主/浏览器/安装；仅跑 `verify-budget`。
- 立场：不预设 v15 已修好；不引用上一轮报告作论据，只采信本次自己读到的代码行。

## Verdict

**`changes-required`** —— 1 个高阻塞 + 4 个中阻塞。v15 对 R38 的 H1 方向（唯一 reader 工厂、必填探针）基本修对，H2 方向（传输留 rows、状态机进 domain）也正确；但 H2 的交付前提漏了现有 `sessionAudited`（工具面）门，且 `sweepDeadSessions` 被从 deps 里丢了；正文仍在两处写被 §3.1 明令禁止的 `readWhitelist(config/host.config)`；platform 预算的 `view-safe 12–20` 与其自身导出内容不符，兜底“并入 review-aux”对总预算无效；文件/接口清单与实际要新增的 domain 模块对不上。不能以“实现时再看”放行。

## 高（阻塞）

### H1. H2 的交付谓词漏了现有 `sessionAudited`（工具面）门：非审计前台强轮会静默不触发，I2/行为矩阵/文案都不成立

- 现状：`rows/review.ts:175` 在归一并累加**之前**就 `if (!sessionAudited(sessionId)) return`；`createSessionAuditedProbe`（`platform/tool-events.ts:315-335`）在 `review.sessionScoped=true` 时要求 live agent 的 `tools.get(name, agent)` 暴露 `memory/skill_manage/skill_search/skill`，否则返回 false（注释：chat preset 的 native allow-list 过滤这些工具，chat 会话被跳过）。`sessionScoped:true` 是 all/host 的出厂配置（`shared/capabilities.ts` review 行、`packages/evolution-all/cordis.patch.yml` review 条目）。
- v15：§3.2（:78）要求“normalize 后、`sessionAudited` 早退前喂 routeTracker”，§3.2（:89）要求 rows 保留 `createSessionAuditedProbe`；但 `evaluateDelivery`（:80）与 `deliverCompletedTurn` deps（:81）都没有 `audited`/`sessionScoped` 输入，I2（:26）写“仅 completed 前台轮 + state on + 路由在白名单→allow”，行为矩阵（§3.8）与“更多说明”（:186）也只讲前台（非子代理/非 job child），完全没提工具面/预设限制。
- 后果（按文字落地）：非审计的前台会话即使模型在白名单、轮次 completed，listener 仍在调 reducer 之前早退 → 不触发、不记 `model-whitelist-skip`、不通知；routeTracker 在早退前记录的路由永远没有消费者。用户看到的开关说明是“只在前台会话里触发”，而 chat preset 里实际不会触发。反之若要 whitelist 模式绕过 `sessionScoped`，则 design 的“早退前 observe、之后早退”就自相矛盾。
- 这不是旧行为可辩护的问题：旧模式没有“按模型白名单触发”的承诺；v15 把它写成了 I2 的充要条件，且新增诊断/文案都按这个谓词写。必须在设计里二选一并写进矩阵、G0-14、COPY-DECK：
  1. **保留 sessionScoped**：把 `audited` 作为 `deliverCompletedTurn`/turn-pipeline 的必要输入，在 evaluator 里显式排序（如 `state==='off'`→legacy；`!audited`→legacy 或独立 `not-audited`，不记白名单诊断），文案/更多说明写明“仅工具面含记忆/技能工具的前台会话”；或者
  2. **白名单模式不继承 sessionScoped**：listener 仅对 usage 记录做 audited 判断，route/accumulator/交付对白名单 on 的前台会话照常执行；同时说明这是对既有“chat 不自动复核”的行为改变，并给 G0-14 真机断言。
- 另：`routeTracker` 若要记录非审计会话，必须写明消费者；否则“所有会话/早退前”是无主状态，长期维护会误以为它参与了写门或 usage。

## 中（阻塞）

### M1. `sweepDeadSessions`（agent sweep）从 H2 deps 中消失，现有 turn-start 清理行为无归属

- 现状：`rows/review.ts:180-181` 在 turn-start 调 `review.sweepDeadSessions(id => id === sessionId || agents.get(id) !== undefined)`（清死会话的债务/notice）。它依赖 `get('agents')`。
- v15 的 `deliverCompletedTurn` deps（:81）为 `{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`——没有 `get` 或 `agentAlive` 端口；§3.2 routeTracker、§3.4、§5 G0-13 均未提 sweep。R38 已点名“sweep 不能从 deps 漏掉”，v15 仍未写归属。
- turn-pipeline 若“承接 accumulator/decision”，sweep 是 turn-start 决策的一部分；若留在 rows/listener，则 rows 需要 `get('agents')` 并调用 `review.sweepDeadSessions`，budget 与 deps 要写明。最小修正：在 §3.2 写死 sweep 由 rows 注入 `isSessionAlive`/`sweepDead`（或 `agentSweep` deps），列入 G0-13；不得默认为“搬进 domain 后自动消失”。

### M2. 冻结正文仍两处写 `readWhitelist(config)` / `readWhitelist(host.config)`，与 §3.1/I5 的“一律传 reader”直接矛盾

- §3.1（:64）：“auto/aux、`rows/runtime` 写门、`rows/curator` gate、`rows/review` 一律传该 reader（**不写 `readWhitelist(config)`/`readWhitelist(host.config)`**）”；I5（:29）：“写门/curator 门同样传 reader”。
- 但 §3.3（:99）写 `evaluateToolGate:(call)=>domainEvaluateToolGate(readWhitelist(config),call)`；§3.4（:111）写“读 `readWhitelist(host.config)` + 调 `readGovernanceRoute(host.config)`”。`config`/`host.config` 是只有 `get/snapshot` 的 `ConfigPort`（`rows/row-kit.ts` liveConfigPort），没有 `isReviewActive`。v15 把 `isReviewActive` 改必填后这几行按字面**无法编译**；实现者若照着 deps 描述包一个假 reader（`isReviewActive:()=>true`）就正好绕回 v14 的探针失效。
- 最小修正：把这两处改为 `readWhitelist(reader)`（reader 由 `createWhitelistReader(ctx, host.config)` 产出并在 deps 命名 `readWhitelist`）；同时统一 `readWhitelist()`（:93）这类无参简写为 `readWhitelist(reader)`，避免实现时各写各的。

### M3. platform 预算账不闭合：`view-safe 12–20` 装不下“feedbackViewOf 12 行 + catch + report 三态”，且兜底是无效动作

- 实测 `verify-budget`：platform `3891/4000`（余 109），与设计自述一致。`feedbackViewOf` 现为 `routes.ts:336-347` 12 行；迁入 `view-safe` 后至少加 `try/catch`（+2–3 行）与 `feedbackDegraded` 字段拼装；`curator.view` 现（`routes.ts:377-393`）**完全不读 report**，还需 `safeCuratorReport(svc, base.reportRunId)` 处理 `reportRunId` undefined/''、`report()===null`、抛错、正常安全子集四态，再加类型 import——`view-safe` 现实体量约 24–32 行，不是 12–20。
- 预算式自身也不自洽：若 view-safe 总 12–20、routes 净 −9，则这对净增 +3–11；但算式写成 `view-safe（总 12–20…routes 净 −9）+12–20`，逐项相加为 min `35+12+15+5+3−22+2=50`、max `50+20+25+8+6−22+4=91`（→ 3941–3982），不是文中的 +42–83（3933–3974）。按现实 view-safe 24–30 重估，platform 约 3944–3992，距 4000 只剩个位数到五十余行；任何一项低估（model-policy 采集映射、routes 增加 report/llm 拼装、review-aux 拆 helper 的行数）都会击穿硬上限。
- 关键兜底无效：“若实测 platform >4000：把 view-safe 并入 review-aux、再减报告包装后重跑 AST”——platform 预算是 `src.platform` **目录总和**（verify-budget 输出），把 view-safe 并入 review-aux 不改变总行数，只有“再减报告包装”能省约 8–12 行；若超限超过该数就只能停下 DCR，说明现在并没有可执行的 ≤4000 路径。
- 最小修正：在 v15 里写出 view-safe 两个导出签名与预计行数（如 `safeFeedbackViewOf(deps): {feedback, degraded?}`、`safeCuratorReport(svc, runId): {llm?, reportDegraded?}`），按函数体重算 platform；把兜底改成真实减项（例如 report 降级包装内联到 view-safe 并压到 ≤X 行、放弃 reviewer 侧的 llm 透传改由……——须给出能省下的具体行数），或提前缩范围；不能保留“并入 review-aux”这句无效承诺。

### M4. 文件清单/接口清单不闭合：`domain 新四文件` 与实际要求的模块对不上，`turn-pipeline` 没有接口

- §3.2 需要、但 §4 文件清单（:223-224）没有、也无行数预算的模块：`domain/review/auto-delivery.ts`（:81、:92 明确新文件）、whitelist 的 `readWhitelist`/`evaluateEnable`/`whitelistFailureReason`/`whitelistView`/`evaluateToolGate`/`evaluateGovernanceRoute` 所在模块、ALS `context.ts`（:91“context.ts：AsyncLocalStorage…”；现 `domain/review/` 无此文件）、routeTracker（若不在 turn-pipeline 内）。§4 只列了 `turn-pipeline`、`safe-view`、`condense/service`、`gate` 四个 domain 新文件；而 Slice 1（:231）自己写的是“domain snapshot/policy/enable/context/turn/auto-delivery”。两处不一致，且 `auto-delivery` 没有行数账（domain 余量 11072 很大，不是总量问题，是“账不闭合”）。
- `turn-pipeline.ts`（100–140 行）是 H2 的核心，却**没有导出签名/状态形状/reducer 输出**：`observe` 返回什么、谁调 `deliverCompletedTurn`、`take/clear` 语义、inject notice/ack 由谁触发都没定。§3.2（:78）说“listener 喂 `routeTracker.observe`”，§3.2（:89）说 turn-pipeline“承接 routeTracker/accumulator/reducer/auto-delivery 决策”，两处对 routeTracker 属谁、auto-delivery 是否在 turn-pipeline 内互相重复。没有这些，rows/review 120–140 行和 rows 1429–1468 无法核，H2 的“职责/端口”仍停在口号。
- 最小修正：在 §3.2 加一小段模块表：`domain/model-whitelist/{snapshot,policy,enable,gate}.ts`、`domain/review/{context,turn-pipeline,auto-delivery,safe-view}.ts` 各自导出与行数；明确 `turn-pipeline` = 纯 reducer（输入 `{sessionId, event}` 与 `foreground/audited`，输出 turn plan），`auto-delivery` = 副作用编排（turnEnd/auxQueue/injectNotice/ack/sweep），rows listener = normalize + 调 reducer + 调 deliver；说明 `review.noticeEvent` 是否包进 `injectNotice`（现 `rows/review.ts:163` 是 inject 后 fire-and-forget noticeEvent，再加 `ackDelivery`）。

## 低（不阻塞，建议）

- L1. `safeGet(ctx,'evolutionReview')`（:64）与现有签名不符：`rows/row-kit.ts:67-69` 是柯里化 `safeGet(ctx)(name)`；照字面写会编译失败。写成 `safeGet(ctx)('evolutionReview')` 或加 `isServiceActive(ctx,name)` helper。另 `safeGet` 吞掉 `ctx.get` 抛错并当 absent→`off`；若按 :40“读取抛错→on-invalid+readError”也适用于探针，则两者矛盾——建议把探针的 throw 与 absent 区分，或明说“探针异常按模块未激活处理”。
- L2. rows 账：`1492 − (227−130)=1395`；列出的增量 row-kit +12–18、curator +25–40、runtime +9–12、merge +0–3 = **+46–73**，不是文中“其他 +34–73”，真实范围应是 **1441–1468**（仍 ≤1470，结论不变，但下界错了 12 行）。另 rows/review 120–140 的可达性仍取决于 `deliver`/injectNotice/ack 全部下沉（现 `rows/review.ts:131-170` 40 行）；若 `injectNotice`/`ackDelivery` 适配留在 rows，需计入 20–30 行，可能顶到 140–160。建议在口径里写明适配层归属与预算。
- L3. fn.ge80：“抽 `SettingsLayout` ≤90”与“不新增 ≥80 函数”互斥（除非 `SettingsPage` 本体降到 <80；只写“本体 ≤90”不够）。`ReviewPage`“超 100 即拆 `ReviewPageBody`”也未保证 body <80；两个拆分都可能同时消耗 30/30 槽。当前环境 `verify-budget` 的 `fn.scanner` 为 `CANNOT-DECIDE`（root `node_modules/typescript` 是坏 junction，无可用 TS），29/30 与各函数行数本次**无法独立复核**；G0-10 必须给出可复现的 TS 路径后再把该数当已知。
- L4. `CondenseService` 归属改对，但新增了未披露的运行依赖：现 `/evolution condense` 只用 `deps.config`/`deps.skills.readDoc`/`deps.write`（`platform/commands.ts:402-428`），**不依赖 curator 行**；改后 `serviceOf('evolutionCondense')`（:117、:223）由 `rows/curator` 提供，curator 行未激活/apply 失败时返回 `SERVICE_UNAVAILABLE`，这是行为变化，矩阵/异常表/G0-11 未写。要么把 condense 服务改由 runtime 行提供（与 `evolution` 同装配，commands 本身也由 runtime 注册），要么显式写“condense 现随 curator 行关闭”并测该边界。另 `platform/routes.ts:180` 的 `SERVICE_NAMES` 不含 `evolutionCondense`，doctor/diagnostics 看不到它；若要保持“每行一个 `evolution*` 服务”的 row-kit 头注（`row-kit.ts:6-8`），需改注释与服务清单，不要让第二个键成为隐形服务。
- L5. `curator.view` 的 `reportRunId` 语义：设计说“先看 `base.reportRunId`”，但 `CuratorService.status()`（`domain/curator/service.ts:161-168`）返回 `...state`，`reportRunId` 可为 `''` 或缺失；`report(runId?)` 本身已把 undefined/'' 返回 null（:268-285）。把“无报告”与“有报告但坏”分开是对的，但 `base.reportRunId` 与 `report()` 读取的 `state.reportRunId` 可能不是同一次快照（status 与 report 各读一次 home），并发 run 时会出现“新 reportRunId + 旧 report”；view 层只读展示可接受，需在 G0-12 注明或把 `report(base.reportRunId)` 作为唯一来源（现状 `report()` 内部 `runId ?? state.reportRunId` 已传参）。小。
- L6. 命名：`domain/review/safe-view.ts` 与 `platform/view-safe.ts` 仍是一对易混名（R38 L1 已提），建议按层命名并在文件头写清边界。
- L7. `CuratorService 只保留 nominate/run/report`（:117）字面不实：它现有 `scan/status/pause/report/scope/suppressed/suppress/unsuppress/consolidate/restore/healthView/mutations`（`domain/curator/service.ts`；`rows/curator.ts` 头注、routes/commands 都在用）。应改为“CuratorService 不接纳 condense；其余读模型/生命周期不变”。

## 实锤（本次源码核对）

- 文档哈希与题设一致；HEAD `7befffaa3`。
- `verify-budget` 实测：`rows 1492/1500`、`platform 3891/4000`、`domain 18928/30000`、`shared 2659/2712`、`client 8192/10000`、`maxFile 598/600`、`tests.maxSpec 922/1000`、`scripts 7404/8000`、`fn.scanner CANNOT-DECIDE`（缺 TypeScript）。
- `rows/review.ts`：provide `evolutionReview` 在 :116；listener :171-229；`sessionAudited` 早退 :175；normalize :176；sweep :180-181；inject/ack :150-169；`attachToolEvents` :230；`attachReviewInboxEvents` :233；全文件 234 行（非空 227）。
- `platform/tool-events.ts:315-335` probe 逻辑；`shared/capabilities.ts` review 行 `sessionScoped: true`；`packages/evolution-all/cordis.patch.yml` 同样。
- `domain/` 无 `platform/` import（前轮实查，本次抽查一致；新设计无反向依赖）。
- `platform/routes.ts`：`feedbackViewOf` :336-347；`review.view` :376；`curator.view` :377-393（不读 reportRunId）；`SERVICE_NAMES` :180。
- `platform/commands.ts`：condense :402-428 直接用 `deps.config`/`deps.skills.readDoc`/`deps.write.execute`；`runEvolutionCommand` 外层 try/catch :278-292。
- `rows/curator.ts`：现有只建 skill/usage/archive，无 SkillWriteService/condense；自动 tick :66-75 的 `readCuratorSettings` 在 try/catch 外（v15 要求修，方向正确）。
- `rows/row-kit.ts`：`safeGet(ctx)` 柯里化 :67-69；`RuntimeHost` 无 rows/active 字段；`liveConfigPort` 只有 get/snapshot；`row-kit.ts` 头注“each capability row provides exactly one service under its `evolution*` name”。
- rc5 `tools/src/events.ts`：`tools/pre-execute` 为 waterfall，参数 `exec` 含 `name/arguments/agent`，`PreToolDecision` 支持 deny；`packages/core/scope` 为 scope-filtered 事件。

## 仍需验证 / 未验证

- G0-1..15 全部未真机（设计自述一致）；尤其 `ctx.get('evolutionReview')` 作为探针在 loader 行未挂载/禁用/apply 失败/重载时的行为；本设计只用三探针（entries 不含 / 保留但 inactive / 含且 active），未含“apply 抛错后 provide 是否回滚/保留”。`rows/review.ts:116` 的 provide 在 `attachToolEvents`/inbox 之前，apply 后半段抛错时服务是否残留需 G0-9 增第四探针。
- prepend 两注册顺序/后注册 ask（G0-3）、ALS 跨 PTC/子代理传播（G0-4）、真机真实模型轮次（发布硬门）均未验。
- `fn.ge80 29/30`、`SettingsPage/ReviewPage/createReviewPorts` 当前函数行数本次无法 AST 复核；platform/rows 真实落码值未知。所有“余 26/≤1470”均为纸面数。
- `curatorProvider/Model` fresh 目录可见性（G0-11）、8 语母语/390/暗色/读屏未验。

## 仍成立（v15 值得保留）

- H1 的大方向正确：`createWhitelistReader(ctx, config)` 唯一工厂 + `isReviewActive` 必填 + 四调用点（auto/aux、runtime 写门、curator gate、review）统一传 reader，类型上能阻止“裸 ConfigPort 静默降级”；用现成 `evolutionReview` 服务存在性做探针，不发明 `host.rows`，是 rc5 上可落地的选择（只需修 M2 的残留文案与 L1 的签名/异常语义）。
- “review 行缺失→off（随模块关闭，不隐形开启）”、坏配置 fail-closed、`modeOn` 三态、`readError > degraded`、`reportRunId` 三态、`feedbackDegraded/reportDegraded` 不伪造空态、`viewStatus` 只信 fresh 成功且 refreshing 禁控件：这些长期边界清晰，保留。
- H2 方向正确：传输（normalize/audited/attach/inbox/agent sweep）留 rows，纯路由/累积/交付决策进 domain、零 platform import；比把 listener 整体搬 domain 或原地堆 helper 都更可持续。前提是补 M1 的 sweep、H1 的 audited 谓词和 M4 的接口/文件表。
- condense 从 commands 迁出为独立 `CondenseService`、gate 工厂供 curator/condense 共用、`write` 由 rows 注入：归属比塞进 `CuratorService` 正确，也没有新增 row/card/route/error code；只需补 L4 的依赖变化说明与服务清单。
- `off` legacy 不预读 settings、不记白名单诊断；merge 不管；只读/搜索放行并记 usage/read-evidence；`reviewEnabled=false` 与白名单分离：边界清晰。

## 替代方案 / 推荐

1. **H1/H2 合并落地（推荐）**：把 `audited`（或 `toolSurface`/`sessionScoped`）作为 turn-pipeline 的显式输入，并让 `deliverCompletedTurn` deps 变成 `{review, auxQueue, diagnostics, now, isForeground, isAudited, isSessionAlive, readWhitelist, injectNotice, ackDelivery}`；`evaluateDelivery` 的 `foreground` 与 `audited` 分开建模，`off/legacy` 仍先于两者（保证关闭零副作用）。若产品决定白名单模式不继承 `sessionScoped`，把 `isAudited` 只用于 usage，并在 I2/矩阵/文案/发布记录写明行为变化。不要保留“observe 在早退前、交付在早退后”的无主状态。
2. **模块/接口表**：`turn-pipeline.ts` 只导出 `createTurnPipeline({now, ttlMs, maxSessions}) → {observe(sessionId, event): TurnPlan | null, take(sessionId), clear(sessionId)}`；`auto-delivery.ts` 只导出 `deliverCompletedTurn(deps, plan)`；`rows/review` 的 listener 只做 normalize→observe→若 plan 非空则 `void deliverCompletedTurn(...)`（sweep 由 rows 注入的 `isSessionAlive` 完成）。这样 rows/review 行数可预测、G0-1/2/4/13/14 都有明确注入点。
3. **预算**：先按真实体量给 `view-safe` 两个函数签名定稿（而不是“12–20 行”）；若 platform 仍 >4000，真实的减项是压 `curator.view` report 逻辑或把 `readLastUsed/readRequestHeader` 留 rows/row-kit 并同步抵扣；不要用“view-safe 并入 review-aux”当兜底。
4. **condense 依赖**：若不想让 condense 随 curator 行关闭，`evolutionCondense` 应由 runtime 行装配（runtime 已有 `deps.write`/`deps.skills`/`config`，且 commands 就在 runtime 注册）；若坚持放 curator 行，就把“curator 行未激活→condense SERVICE_UNAVAILABLE”写进异常表/矩阵/G0-11，并把 `evolutionCondense` 加入 `SERVICE_NAMES` 或明确它是内部服务键。
5. **L6 命名**：`domain/review/review-view-guard.ts` 与 `platform/view-safety.ts`；或至少在文件头一句写明分层。

## 必须修清单（回到 v16 前）

1. **H1**：把 `sessionAudited`（工具面/预设）纳入 whitelist 自动复核的显式谓词，定义与 `foreground`、`off` 的先后；更新 I2、§3.2、行为矩阵、更多说明、G0-14；说明 routeTracker 在早退前记录的路由由谁消费（或删掉无主 observe）。
2. **M1**：`sweepDeadSessions`/`agentSweep` 写入 §3.2 deps 与 G0-13；若留 rows，计入 rows/review 行数。
3. **M2**：删掉/改掉 §3.3 `readWhitelist(config)` 与 §3.4 `readWhitelist(host.config)`，统一 `readWhitelist(reader)`；fix L1 的 `safeGet(ctx)(name)` 写法。
4. **M3**：按实际导出签名重算 `view-safe`（≥24 行）与 platform 总和；删除“并入 review-aux”的无效兜底，或写明真实减项与可执行触发条件。
5. **M4**：补 domain 新文件/接口表（snapshot/policy/enable/context/auto-delivery/turn-pipeline/safe-view/gate/condense），统一 §4 与 Slice 1 的“新四文件”说法与行数；给 `turn-pipeline` 导出签名。
6. **L4**：写明 condense 随 curator 行关闭的行为与测试（或改由 runtime 行提供）；处理 `SERVICE_NAMES`/row-kit 服务注释。
