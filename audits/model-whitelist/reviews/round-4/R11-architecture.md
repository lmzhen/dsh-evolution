# R11 架构 / 长期最优 / 反屎山 评审 — v5（第四轮，全新独立评审）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v5.md`（实算 sha256 `d6999830b36d734c9f8dc93ec36ed5ad6d30fab3d316fa3d7db7c6c84ecf3754`，与委派值一致）；配套 `COPY-DECK.md`。
- 评审基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。只读核对；未改任何其它文件、未运行宿主/浏览器/安装。
- 独立方法：自己读源码与 AST 预算，不引用任何既有评审结论；下文的“实锤”均附当前源码 path:line，“需验证”单列。
- **Verdict：`changes-required`**（1 高、2 中；高/中均阻塞）。

## 1. 总评

v5 的主干方向是对的，而且明显优于“两处真相”型设计：domain 单一 `readWhitelist(reader)` 产出封闭 `WhitelistSnapshot`，`evaluateDelivery` / `evaluateToolGate` / `evaluateGovernanceRoute` / `whitelistView` 只吃 snapshot；platform 只采集 `{tool,args,pinned,lastUsed,requestHeader}` 并回调判定，不读白名单配置、不认识受管工具；client 只消费 view、不做配置解析；写门挂在 runtime（memory/skill 行的 `evolution` 依赖源）且先于 `provide('evolution')`。`off` 走 legacy、`readError` fail-closed、`review` 行未激活→off 的边界也都写清楚了。预算基线我实跑核对，与设计完全一致。

但 **curator 覆盖的核心事实是错的**：`/evolution condense` 根本不经 `CuratorService`/`#nominate`，它自己直接建治理模型端口、调 `model.complete`，再以 `origin:'command'` 的插件写把压缩结果写回技能。按 v5 冻结的改法（只在 `#nominate` 加 gate），condense 在“白名单 on + 治理路由不在名单/名单空/非法/readError”时仍会调模型并改写技能。设计多处以“condense 共用唯一 service/端口、被 #nominate gate 覆盖”为前提（§0.3-5、§2、§3.4、§3.7、G0-11），这是必须回到设计层修正的高阻塞，不是实现期小补丁。

此外 `llm.status='skipped'` 作为新状态进入 `CuratorReport['llm']`/运行结果/报告/客户端，v5 却未把类型、客户端模型、工作台结果卡、命令 `message` 的改动纳入文件清单/预算/COPY-DECK；按现有 UI，命令只打印 `message`、工作台 ResultCard 根本不显示 `message`，所以“命令/工作台明确显示因白名单跳过模型挑选”的承诺不会成立。`nominationGate(route)` 的 route 由谁给出也未定义，存在“domain 读 config / 默认值两处 / 检查的路由与实际调用路由不一致”的现实风险。

## 2. 高严重度（阻塞）

### H1 `/evolution condense` 不在 `#nominate` 路径内；按 v5 施工会留下治理模型改写技能的未门控通路

**实锤（源码）**

- `packages/evolution/src/platform/commands.ts:402-428` `runCondenseCommand`：
  - `:405` 直接 `createCuratorModelPort(deps.config, deps.services.get('llm'))`；
  - `:414-419` 直接 `model.complete({ prompt: "Compress the following SKILL.md ..." })`；
  - `:423` 直接 `deps.write.execute({ action: 'update', ..., actor: { type: 'user' }, origin: 'command' })` 写回技能。
  - 全程不触碰 `CuratorService`，不经过 `#nominate`；写操作由插件代码以 `command` 身份完成，不是模型发起的 `memory`/`skill_manage` 工具调用，因此 root `tools/pre-execute` 写门也不会命中。
- `domain/curator/service.ts:286-322` `#nominate` 只被 `run()` 在 `:379-388` 调用；`routes.ts:499`（工作台 `curator.run`）和 `commands.ts:300-302`（`curator run`）确实都走 `service.run`，但 condense 不在其中。
- 治理模型写路径共三处：`runtime → commands.ts:405`（condense）、`runtime → rows/curator.ts:40`（nominate/自动 tick/手动 run）、`merge`（用户明确豁免）。condense 是唯一“用户命令触发、治理模型改写正文”的独立路径。

**v5 的错误前提（需改的原文）**

- §0.3-5（`:30`）：“所有由治理模型挑选/改写的 curator 步骤（自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense`）都过治理路由白名单判定”；
- §2（`:78`）：“`CuratorService` 单实例/单 model 端口被自动 tick、…、`/evolution condense` 共用（… `commands.ts:304-306,402-406` …）”——所引 `commands.ts:402-406` 恰恰是 condense 自己直接 `createCuratorModelPort` 的第二条端口创建路径，不是共用证据；
- §3.4（`:151`）：“自动 tick、`/evolution curator run`、工作台 `curator.run`、`/evolution condense` 均注入同一 gate”；
- §3.7 矩阵（`:210`）、§8 G0-11（`:321`）同样把 condense 列为已覆盖。

**后果（按 v5 冻结改法施工时）**

白名单 `on`，治理路由（`curator.curatorProvider/curatorModel`，默认 `deepseek-official/deepseek-v4-pro`）不在名单；或 `on-empty`/`on-invalid`/readError：`/evolution condense <skill>` 仍调用治理模型，仍以 `write.execute` 更新技能。直接违反 v5 I6（“curator 的所有模型挑选/改写步骤过治理路由白名单门”）和 §1.3 的白名单定义（“自动复核 + 插件写工具 + curator 的模型挑选/改写步骤”）。G0-11 如果真测 condense 会抓到，但冻结稿给出的实现位置（只改 `#nominate`）注定抓不到；这是冻结设计自身的错误，不能留到实现期“看着办”。

**最小修正（二选一，推荐 A）**

- **A（推荐，单一归属）**：把 condense 的模型调用与写回收编进 `CuratorService`（domain）：新增 `condense(name, {dryRun, signal})`，在 `model.complete` 前过**同一个** `governanceGate`；被拒时返回 `{ok:true, skipped:'model-whitelist', code:'MODEL_WHITELIST', message:'因白名单跳过模型压缩…'}`（不调模型、不写、不新增 error code），`commands.ts:402-428` 改为薄壳调用 `evolutionCurator.condense(...)`。platform 不 import domain（R01 `verify-structure.mjs:14-16,79-83`），因此不要试图在 `platform/commands.ts` 里直接 `readWhitelist`，而是经 `evolutionCurator` 这个既有 domain 服务出口。
- **B（不推荐，第二出口）**：保留 command 里的编排，由 runtime 在 `ApiDeps` 注入 `governanceGate` 回调（rows 可 import domain），command 在 `createCuratorModelPort` 之前调用。可行但把“治理模型调用”的编排和门拆在两个层，长期是新的分叉点。
- 同步修正 v5 的 `:30/:78/:151/:210/:321` 与 §6.1 文件清单（`domain/curator/service.ts`、`platform/commands.ts`、`rows/curator.ts`、`domain/curator/report.ts`）；G0-11 增加“真实命令路径”判据：`/evolution condense` 在 out-of-list / empty / invalid / readError 下 `model.complete` 调用次数 = 0、技能内容不变、命令输出含 skip 文案；whitelist 命中治理路由时行为与现版一致。

## 3. 中严重度（阻塞）

### M1 `llm.status='skipped'` 是未入账的契约变更；按现有客户端实现，“命令/工作台明确显示跳过原因”不会成立

**实锤（源码）**

- 类型：`domain/curator/report.ts:100` `llm?: { enabled; status: 'off' | 'ran' | 'unavailable'; code?; warnings? }`。v5 §3.4（`:151`）要求 `status:'skipped', code:'MODEL_WHITELIST'`，但 §6.1 文件清单没有 `report.ts`，只写“domain/curator/service.ts #nominate 前加 gate”。不改 union，`service.ts` 根本无法编译通过。
- 持久化/报告：`service.ts:379-390` 构造 `llm`；`:393` 传 `runCuratorPass`；`run.ts:244` 原样进 `report`；`service.ts:412` 把 `llm: llm.status` 写入 `home.run.finish` 的结果；`status()`（`:161-165`）把 `run.result` 返回给 `curator.status`。`CuratorRunData.result` 是 `Record<string, unknown>`（`shared/contract.ts:106`），持久化不会坏，但任何按 `off|ran|unavailable` 分支的读者/测试都需要更新并补 `skipped` 语义。
- 客户端：`client/models/curator.ts:4-14` `CuratorRunResult` 无 `llm` 字段；`:36-50` `normalizeCuratorRun` 只取 `skipped/stale/archived/pending/consolidated/failed/message/runId`，**丢弃 `llm`**；`CURATOR_SKIP_KEYS`（`:66-72`）没有新原因。`client/workbench/pages/Curator.tsx:45-72` 的 `ResultCard` 只渲染五个分组计数 + 技术详情 JSON，**不显示 `message`**，更没有 `llm.status`。
- 命令：`commands.ts:300-302` `curator run` → `curatorResult(await svc.run(...))` → `curatorResult`（`:149-153`）→ `formatResult`（`:142-148`），只打印非空 `message`。如果 `service.run` 的 `message` 维持“完成：stale …”，命令与工作台都不会显示“因白名单跳过模型挑选”；工作台只有展开“技术详情”能在 JSON 里看到 `llm`。
- v5 的承诺：§0.3-5（`:30`）“工作台/命令可见‘因白名单跳过模型挑选’”；§3.4（`:151`）“工作台/命令显示跳过原因（copy 文案）”；§6.4（`:312`）“手动 run/condense 同样 skipped 且文案清晰”；但 §6.1 文件清单、§6.2 客户端 700–1000 预算、§6.3 的 COPY-DECK key 数（55–65 条）均未列入 `client/models/curator.ts`、`Curator.tsx`、`report.ts`、`commands.ts` 的输出文案及其 8 语 key。

**最小修正**

1. `domain/curator/report.ts:100` 显式加 `'skipped'`；`service.ts` 在 `settings.llmReview && gate 拒绝` 时产出 `{enabled:true, status:'skipped', code:'MODEL_WHITELIST'}`（或带 warnings），并让 `run()` 走与 `unavailable` 并列的一支；确定性规则照常、run 仍 `succeeded`。
2. 定死可见文案的落点（推荐两处都做）：`service.run` 的 `message` 追加“；因白名单跳过模型挑选”（命令直接可见），`client/models/curator.ts` 的 `CuratorRunResult` 保留 `llm?: {status, code?}`，`Curator.tsx` 的 `ResultCard`（或页内 notice）在 `llm.status==='skipped' && llm.code==='MODEL_WHITELIST'` 时显示同一句白话；`CURATOR_SKIP_KEYS` 不需要新 key（它不是 `skipped` 门禁，run 正常执行），但新增的可见 key 必须进 COPY-DECK 与 8 语 catalog + 静态 key 测试。
3. §6.1 文件/预算表补这几处（客户端约 +20–40 行，仍远低于 1808 余量）；§6.4 的“文案清晰”判据落到具体命令输出与组件断言；G0-11 增加 auto tick / 手动 run / 工作台 `curator.run` / condense 四条路径的 `llm.status` 与可见文案断言。

### M2 `nominationGate(route)` 的 route 来源未定义，存在 domain 读 config / 默认值两处 / “检查的路由 ≠ 实际调用路由”的结构性风险

**实锤（源码）**

- `domain/curator/service.ts:31-34,41-47`：`CuratorModelPort.complete(input)` 只收 `{prompt,maxTokens,timeoutMs,signal}`，没有 route；`CuratorServiceDeps` 只有 `model`，没有 route/config 读取依赖。
- `platform/curator-model.ts:14-25`：端口在 `complete` 被调用时才 `config.get('curator.curatorProvider')` / `get('curator.curatorModel')`，空/非字符串回退默认 `'deepseek-official'` / `'deepseek-v4-pro'`（`:21-22`）。治理路由的“实际值”是在 `complete` 内部才确定的。
- `rows/curator.ts:38-44` 与 `commands.ts:405` 各自 `createCuratorModelPort(host.config/deps.config, llm)`；`curator-model.ts` 目前**没有**导出默认路由 helper。
- v5 §3.4（`:151`）写 `nominationGate?: (route: ModelRoute) => {allowed;reason?}`，“rows/curator 注入；domain 不读 config”，并说“治理路由默认值只从 platform/curator-model.ts 一处取”。但 `#nominate` 里没有任何 route 值可传：若 domain 自己算 route，就必须读 config/写死默认（违反 domain 不读 config 与默认单源）；若 rows 注入零参闭包（TS 允许少参赋给带参函数），`(route)` 形参是死参数、单源无人校验；若 rows 在注入时算一次 route、端口在 `complete` 时重读 config，配置在线变更（或前后两次 `config.get` 不原子）会让“门检查的 route”与“实际调用的 route”不同。另外诊断 `curator.model-whitelist-skip（含 route/reason）` 需要 gate 返回 route/reason，当前 `{allowed;reason?}` 没有 route。
- 同样的问题直接影响 H1 的 condense：如果修复时另写一套“读默认/判名单”，就又出现两处真相。

**最小修正（把“路由解析”也做成单一来源）**

1. `platform/curator-model.ts` 导出 `readGovernanceRoute(config): ModelRoute`（唯一默认值/空串回退实现），`createCuratorModelPort` 内部改用它（或端口接受显式 route）。
2. `nominationGate`（建议更名 `governanceGate`）改为零参、由 rows 注入、返回完整判定：`() => { allowed: true; route: ModelRoute } | { allowed: false; route: ModelRoute; reason: 'not-allowed'|'empty-list'|'config-invalid'|'model-unknown' }`；rows 的闭包实现为 `const route = readGovernanceRoute(config); const snap = readWhitelist(config); return evaluateGovernanceRoute(snap, route)`（domain 的 `evaluateGovernanceRoute` 返回 allowed/reason，rows 补上 route）。gate 缺省（兼容既有 `new CuratorService(...)` 测试/调用）必须是 `allow`；`snapshot off` 时 `evaluateGovernanceRoute` 返回 allow。
3. `CuratorModelPort.complete` 增可选 `route?: ModelRoute`，`#nominate`/condense 先过 gate，命中后把 gate 返回的 `route` 传给 `complete`；端口 `route ?? readGovernanceRoute(config)`。这样“检查的路由 = 实际调用的路由”，且默认只在该 helper 出现一次。
4. `curator.model-whitelist-skip` 诊断用 gate 返回的 `route/reason` 记录（domain 经 `host.diagnostics.record('curator', {code, detail})`，detail 拼 `route=...;reason=...`），不要由 domain 重算。
5. G0-11 增判据：`curator-model.ts` 之外不存在默认治理路由字面量（grep/AST）；gate 检查的 route 与 `complete` 实际使用的 route 在配置在线变更场景一致；缺省无 gate 时既有 `curator-service.test.ts:408-419` 行为不变。

## 4. 低严重度 / 可选优化（不阻塞，但建议升版时一并写清）

- **L1 `auto-delivery` 的注入面未列全（实现前必须定死，否则预算与分层目标落空）**。v5 §3.2（`:110-116`）、§6.1（`:271,280`）只说“注入 deps”“通知决策全部进 domain”。现 `rows/review.ts:131-170` 的 `deliver` 里包含 `get('agents')`、`agent.inject`、`crypto.randomUUID()`、`review.noticeEvent`、`review.ackDelivery`；domain 不能 `get('agents')`（R03/R01），所以必须由 rows 注入一个 `injectNotice(sessionId, message): boolean`（或 `getAgent`）回调。建议在 §3.2 明列 `deliverCompletedTurn(deps, args)` 的 deps：`{review, auxQueue, diagnostics, readWhitelist, isForeground, injectNotice}`，并说明 `auto-delivery.ts` 不做平台服务查找。这样 `rows/review.ts` 才真的是“接线/订阅/转发”。
- **L2 rows 预算算术：目标可达，且比设计写的更宽裕**。我实测：rows 1492/1500；`rows/review.ts` 非空 227，其中 `apply` 160 行（`:75-234`）、`deliver` 40 行（`:131-170`）、顶层 `TurnAccumulator` 9 + `recordOf` 3 + `messageTextChars` 15 + `emptyTurn` 3（合计约 70 行可迁出，设计写的“helpers ~22”偏保守）。迁出后约 1422；加 listener/routeTracker/readWhitelist/view/import 约 10–14、runtime +4–8、curator +2–4 → 约 1438–1448，≤1470 成立（余 22–32）。`apply` 160→约 128，applyRow 200 上限无虞。前提是 L1 的 notice 注入不把大段逻辑留在 rows。
- **L3 `review` 卡头部/`whitelistView` 的 `reviewMode` 应来自同一次 `review.view()` 读取**。v5 §3.2（`:116`）写 `whitelistView(readWhitelist(host.config), settings.reviewMode)`，但 rows/review 的 view 闭包里并没有 `settings` 变量；现有 `review.view()` 已返回 `{enabled, mode, settings, ...}`（`rows/review.ts:5-8` 注释、`review.service` view）。建议 `const v = review.view(); ... whitelist: whitelistView(readWhitelist(host.config), v.mode)`，避免为实现此句再单独 `review.settings()` 造成 `enabled/mode` 与 `whitelist.reviewMode` 两次读不一致（并发 mutate 时可出现页头与 Section 状态对不上，正是 R9-M2 想消灭的那类矛盾）。同时 `ReviewPage`/Section/`reviewHeadline` 只用 `v.enabled` + `v.whitelist`。
- **L4 配置场景计数与措辞**。v5 §0.3-6（`:31`）标题是“四类配置场景”，却枚举 ①–⑤（含 readError、review 行未激活）；I5（`:59`）为 ①–④ 后再单列 absent。建议统一为“五类：off / on / on-empty / on-invalid(含 readError) / absent(row 未激活)”，测试名与 G0-9 一一对应，避免“四类”漏测。
- **L5 `readWhitelist` 的入站路由归一化未写明**。`:92` 只定义名单条目 trim/去重；`evaluateDelivery` 的 `routes`、写门的 `lastUsed`/`requestHeader`、治理路由 `curatorProvider/curatorModel` 比较时是否 trim、是否大小写敏感未定义。建议在 `model.ts` 定义唯一 `routeKey(route)`（如 trim 后 `provider\0model`，区分大小写）并在 `readWhitelist` 归一化与全部比较处共用；治理路由 helper 的空串回退语义必须与现 `createCuratorModelPort` 完全一致（非字符串/`''`→默认，不 trim 其它值）。
- **L6 C2/V1 账**。我核对：`verify-parity.mjs:152` `EXPECTED_REQUIREMENTS = 360`，新增 2 条 → 362 算术成立；设计“G06 259→261/6/95”与 360→362（259+6+95=360）一致；预算表中 rows/platform/domain/shared/client/fn.ge80/tests/scripts 数字全部与 `verify-budget` 实测一致（rows 1492、platform 3891、shared 2659、domain 18928、client 8192、fn.ge80 29、tests.maxSpec 922、scripts 7404、applyRowMax 160）。V1 桶只要与 C2 同强度（registry id + PARAM_CATALOG + E3 copy + config-schema + freeze + 文档计数都由 G0-10/verify-parity 实际执行）就不是逃逸口；本次未重跑 verify-parity/freeze，362/261 的冻结重基线属 G0-10 待证（非设计阻塞）。
- **L7 函数预算**：AST 实测 `createReviewPorts` 为 98 行（`platform/review-aux.ts:45-142`，fn.max 100），“98→≤100”可行但只剩 2 行；新增 `selection?` 建议单行改 `const modelSelection = selection ?? agent.model?.current?.()`，不要展开分支。`SettingsPage` 80 行已在 `fn.ge80` 阈值上（29/30），把 dirty/动作/hook 外移时必须保证 `SettingsPage` 不涨过 80、且任何新函数不再 ≥80，否则 30/30 变 31/30。
- **L8 `attachModelPolicyGate` 失败语义**：设计（`:133`）在 `ctx.on`/`ctx.effect` 缺失或注册抛错时诊断+throw，不照抄 `attachToolEvents` 的静默空 disposer（`platform/tool-events.ts:363-366` 实锤存在），这是正确的；`RowContext` 补 `on?/effect?` 是类型对齐（运行时 Cordis 上下文已有 `on`，`rows/review.ts` 已通过 cast 使用 `attachToolEvents`）。保留并在 G0-3 断言“监听器真实存在且被调用”，不要只断言返回值。

## 5. 对委派问题的逐项判断（架构 / 长期最优）

1. **单一来源/权威**：`readWhitelist(reader)` 快照贯穿四判定 + aux + view 的结构**成立**；`off` 仅当读取成功且 mode 字面 `false|undefined`（读抛错→`on-invalid`，off 不触发 fail-closed 漏洞）。platform 零白名单逻辑/零受管工具名单、client 零 parser 的分层是干净的。`evaluateDelivery` 的 `legacy` 首分支使 off 与 0.78.0 行为等价，是正确取舍。`review` 行未激活→off、文件/shell/外部同步旁路、旧 aux 运行中切 inject/disabled/开白名单（已启动不半途终止、后续写按 live 判定）、diagnostics 200 条内存不持久、`lastSkip` 砍——**均判为合理外部边界**，不是屎山：它们都单一、显式、可文档化、有 G0 断言；不需要为“彻底”新增持久化/强杀/平台沙箱。唯一保留条件：docs/发布说明逐条写明（v5 §1.3/§9 已列），G0-9/G0-13/G0-14 真跑；`lastSkip` 若未来要做可发现性，应另立持久化审计设计，不要顺手塞回 review 行。
2. **分层/依赖**：domain（model/policy/context/turn/auto-delivery）→ platform（model-policy 采集+回调、review-aux 端口、curator-model 路由 helper）→ rows（runtime 挂门、review 接线、curator 注入 gate）→ domain `#nominate` gate 的方向符合 R01（`verify-structure.mjs:14-16,79-83`：domain 不 import platform；platform 只 platform/shared/kernel；rows 可 domain+platform）。`platform/model-policy.ts` 不 import domain、不读配置、不认识 `memory/skill_manage`，是正确切法；`rows/runtime.ts` 挂门、失败则 apply 失败（工具行失去 `evolution` 服务）避免“看似启用实际无门”，是结构性保证。`createPorts` 第 4 参 `selection?` 与 `review-aux` 98→≤100 可行。**`model-policy` 每 tool 调一次 `readWhitelist`**：两次 `config.get` + 纯解析，无 IO；默认 off 仍执行（没有为性能复制判定规则）——以长期正确性优先，可接受；若实测成为热点，domain 内只读缓存仍保持单一权威。`auto-delivery.ts` 迁出后 rows ≤1470 **现实**（见 L2；需要 L1 注入面写死）。
3. **curator**：`#nominate` gate 覆盖自动 tick/手动 `curator run`/工作台 `curator.run` 是成立的（都走 `service.run`，`commands.ts:300-302`、`routes.ts:499`）；确定性规则照常、不覆盖 merge/非模型用户动作（`/graph edit|delete`、undo/restore/pin/unpin、`skill_manage` 写等）的边界正确。但 **`/evolution condense` 未覆盖（H1）**；`llm.status='skipped'` 的契约/UI/文案未入账（M1）；gate 的 route 来源未定（M2）。结论：curator 不应“完全纳入”写门（用户已明确只拦工具写 + 模型挑选/改写步骤），但所有**治理模型调用点**必须收束到同一 gate 与同一 route helper；condense 归入 `CuratorService` 是最干净的长期结构。治理路由默认单一 helper：必须真的做成 `readGovernanceRoute(config)` 并被端口、gate、condense 共用，否则就是两处默认。
4. **配置/账**：review 行配置 + runtime 跨行只读 + 四/五场景，长期可接受，不需把配置迁 runtime 或独立 row（独立 row 违背“不新增 row”、且 C2 账更重；迁 runtime 会让门在无 review UI 时生效，反而出现“看不见的生效开关”）。宽松 schema 作为“单一校验权威在 domain”合理：坏值不拒载 row、domain 归一化+invalid 计数+UI 修复入口；但 `z.any().default(...).volatile()` 的投影/表单兼容性目前是**未验证硬前提**（G0-6），设计已给 union 回退（`:87`），要求 G0-6 在 Slice 1 先于其它实现实测并把结论回写；不得以“应该可行”直接进实现。C2 冻结 + V1 2 行 + `/evolution params` 101 + registry 362 + G06 261 算术自洽（L6）；`PARAM_CARDS` 8 C2 `f` + 2 V1 `v1`、`review.view.whitelist` 的 state/count/invalidCount/models/reviewMode 方向正确；see L3 for reviewMode 单次读取。`whitelistView` 只给合法归一化项 + invalidCount/state，UI 不再“非法显示正常/空显示正常”，是对的。
5. **UI 架构**：卡级 Section + controller hook + `model-whitelist-actions.ts` + `reviewHeadline`/`sectionHeadline` 纯函数 + catalog/8 语静态 key 测试，拆分合理、不过度；`SettingsPage` 持 dirty、Section 只持表单/面板状态、`settings-ops.saveFieldAction` 不动，边界清楚。预算：client 8192/10000（余 1808），700–1000 估算可行；`ReviewPage` 85、`buildRunChecks` 90 不碰，`createReviewPorts` 98→≤100 紧但可行，`SettingsPage` 80 是唯一红线（L7）。缺的是 M1 的 curator 结果可见性文件与文案入账，以及 L3 的 view 单一读取。
6. **阶段/G0/切片**：Slice 1 含 config/账/测试/freeze 全绿、Slice 2 UI 同版、Slice 3 同 tag host+UI/真实模型/8 语/390/暗色，方向正确，避免“先发 host 后补 UI”造成 whitelist 字段缺失静默降级（`review.view.whitelist` 可选兼容的旧宿主不渲染策略也合理）。G0-1..15 覆盖了关键未知（projection、PTC/aux pre-execute 覆盖、ALS、fresh profile `remote.models`、宽松 schema、curator 新状态、真实模型）；**G0-11 必须重写为“四路径 + condense 真实命令 + 路由同源”**，G0-3 必须实测 rc5 `tools/pre-execute` 的 `exec.name/exec.arguments/exec.agent?.session` 形态（我在 rc5 `packages/core/tools/src/events.ts:18`、`contracts.ts:249-285` 确认事件载荷为 `ToolExecution`，含 `name/arguments/agent/signal`，方向正确；`exec.agent?.session` 在仓库 `platform/commands.ts:226-227`、`rows/memory.ts:160-165` 已有同型用法，但 root 对 PTC/aux 的覆盖与 root 上下文可注册性仍需 G0-3 真跑）。评审通过标准（三位全新评审者均 pass/pass-with-nits）合理，本报告为 changes-required，v5 不能过。

## 6. 实锤 vs 需验证

**实锤（本报告已核对源码/AST/预算）**

- `/evolution condense` 独立模型调用 + 直接写回：`platform/commands.ts:402-428`；`#nominate` 调用点：`domain/curator/service.ts:286-322,379-388`；`curator run`/工作台路由：`commands.ts:300-302`、`routes.ts:499`。
- `CuratorReport['llm']` 只有 `off|ran|unavailable`：`domain/curator/report.ts:100`；`llm.status` 入 run result：`service.ts:412`；报告透传：`run.ts:244`。
- 客户端不读 `llm`、ResultCard 不显示 `message`：`client/models/curator.ts:4-14,36-50,66-72`、`client/workbench/pages/Curator.tsx:45-72`。
- 命令只打印 `message`：`platform/commands.ts:142-153`。
- 治理路由默认值在端口 `complete` 内读取：`platform/curator-model.ts:14-25`；端口无 route：`domain/curator/service.ts:31-34`；两个调用方：`rows/curator.ts:38-44`、`commands.ts:405`。
- 预算基线：`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实测（exit 0）：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、fn.ge80 29/30、applyRowMax 160/200、tests.maxSpec 922/1000、scripts 7404/8000；AST：`rows/review.ts` apply 160（`:75-234`）、deliver 40（`:131-170`）、`createReviewPorts` 98（`review-aux.ts:45-142`）。
- R01 允许矩阵与 `tests`：`verify-structure.mjs:14-16,79-83`；`EXPECTED_REQUIREMENTS=360`：`verify-parity.mjs:152`；`attachToolEvents` 静默空 disposer：`platform/tool-events.ts:363-366`；`RowContext` 无 `on`：`rows/row-kit.ts:18-24`；`liveConfigPort` 行缺省返回 undefined：`rows/row-kit.ts:110-122`；`memory` 工具只有 add/replace/remove：`rows/memory.ts:36-43`。
- v5 sha256 与委派值一致（见头部）。

**需验证（设计已列 G0，或本报告发现需补）**

- rc5 `tools/pre-execute` root 监听对 native/PTC/aux/嵌套程序调用/子代理的实际覆盖，`exec.agent?.session` 与 `sessionProjections` 服务名/投影读取（v5 §2 引 `model-selection.ts:73-91`、`session-projection/index.ts:561-579`）；G0-3/G0-1。
- `z.any().default(false).volatile()` / `z.array(z.unknown())` 在 rc5 configForms/mutate/投影/回读中的实际行为与顺序（G0-6）；fallback union 是否真的“坏值不拒载”。
- ALS 在 aux `run → executor → platformTools.execute → pre-execute` 跨 async 边界的传播（G0-4）。
- fresh profile `remote.models` 的 provider/model 列表来源是否在 rc5 可用（G0-5）。
- V1 桶 + 362/261 冻结重基线与 verify-parity/freeze 全绿（G0-10；本次未跑 verify-parity/freeze）。
- 真实模型/390/de/ru/暗色/读屏/真实工具拒绝呈现（Slice 3，未验）。

## 7. 仍成立（v5 做对、应保留）

- `off` 作为 `evaluateDelivery` 第一分支走 legacy，不记诊断、aux 无 pinned；`off` 只在读取成功且 mode 字面 `false|undefined` 成立，读抛错→`on-invalid`。
- `readWhitelist` 封闭快照 + `evaluateDelivery`/`evaluateToolGate`/`evaluateGovernanceRoute`/`whitelistView` 全部只吃 snapshot；受管工具与只读 action 集只在 domain；platform 不读配置/不维护工具名单；client 不解析配置。
- 写门挂 runtime、先于 `provide('evolution')`、失败即 apply 失败 + 诊断，不复制 `attachToolEvents` 静默空 disposer。
- 前台定义（`origin !== 'subagent' && !isJobChildSession`；side/rewind 视为前台）；子代理/job child 不触发自动复核但写门仍按自身模型生效；非 completed 轮走旧 `turnEnd`；completed skip 不调 turnEnd 的债务边界已文档化、测试化。
- aux 入口 live 复检 + `ackDelivery(false)` 语义（cadence 债务保留、completion one-shot 回滚）；skip 原因精确诊断；`MODEL_WHITELIST` 不用 `NEEDS_LIVE_SESSION` 冒充。
- 仅 aux、inject 阻止 + 提示不自动改写、关闭不回滚 reviewMode、空列表阻止开启、恢复默认安全顺序（先关 mode 再 unset list）、dirty/草稿三组/坏条目修复/revision 冲突/焦点与 Esc、复核页与 Section 共用 `reviewHeadline` 优先级。
- 不新增 row/card/route/error code；C2 冻结 + V1 两行 + V1 E3 文案/配置账在结构上成立（前提 G0-10 实测）。
- `lastSkip` 砍、diagnostics 200 条不持久：与现有诊断同构，避免新增持久化状态和“最近记录”假承诺；保留为显式边界。

## 8. 必须修清单（回 v6 时逐条关）

1. **H1**：把 `/evolution condense` 收进同一治理 gate（推荐 `CuratorService.condense` + `governanceGate`），改掉 v5 `:30/:78/:151/:210/:321` 的错误前提与 §6.1 文件表；G0-11 加真实命令路径矩阵（out-of-list/empty/invalid/readError → 不调模型、不写、skip 文案；命中 → 行为不变）。
2. **M1**：`CuratorReport['llm']` 增 `'skipped'`；`service.run` 产出 skipped 分支 + 可见 `message`；`client/models/curator.ts` 保留 `llm`/`Curator.tsx` 显示白话；COPY-DECK + 8 语静态 key 测试 + client 预算 + G0-11 四路径断言入账。
3. **M2**：`platform/curator-model.ts` 导出唯一 `readGovernanceRoute(config)`；gate 改为零参、由 rows 注入并返回 `{allowed, route, reason?}`；`complete` 接受并使用 gate 返回的 `route`；`curator.model-whitelist-skip` 诊断用 gate 的 route/reason；G0-11 加“默认字面量只在 helper / 检查路由=调用路由 / 无 gate 兼容既有测试”。
4. **L1–L8**（同版顺手写清，不作为独立阻塞）：auto-delivery deps 注入面；`review.view()` 单次读取派生 `whitelist.reviewMode`；场景计数措辞；入站路由归一化 `routeKey`；V1 与 C2 同强度 + G0-10 实测；`SettingsPage` 80/`createReviewPorts` 98–100 预算纪律；`attachModelPolicyGate` 失败语义保留；G0-6 的宽松 schema 先实测再实现（union 回退已备）。

## 9. 结论

`changes-required`。v5 的单一快照/分层/预算/UI 骨架可以保留，不需要推倒；但 H1 直接推翻“curator 全部模型步骤已覆盖”的核心声明，M1/M2 是同一块（治理模型调用与可见性）未收口的契约与接缝。按第 8 节修完升 v6 后，建议新评审重点复核：condense 真实路径、`llm.status` 全链路、治理路由同源，以及 G0-6/G0-10 的实测证据；其余架构判断本报告认可。
