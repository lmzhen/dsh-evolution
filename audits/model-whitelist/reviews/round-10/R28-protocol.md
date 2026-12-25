# R28 · 第十轮独立评审 · 协议/可落地性透镜

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v11.md`（sha256 `122992c1…51d9`，已复核；243 行/61099 B）+ `COPY-DECK.md`（sha256 `e174953e…fe9c`，已复核；208 行）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（工作区仅审计文档改动）；平台 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方式：只读核对 v11 与源码/平台源码；运行 `node packages/scripts/verify-budget.mjs --json`。未实现、未跑宿主/浏览器/安装。未引用任何未自核的他人结论；round-9 报告未作为依据。
- 立场：不预设 v11 已修好；以下每条给出 path:line 与级别。

## Verdict

**`changes-required`**（1 个中严重度阻塞：治理路由读错的归因文档内部自相矛盾；另有若干低项/需验证项）。

说明：设计主体（写门 prepend/ALS、off-by-switch、readError/degraded 局部降级、判别式载荷、恢复默认安全顺序、UI 三态）在源码上**可落地**，未发现第二处高/中阻塞；但「唯一规范」正文对 `route-unreadable` 仍留有两处旧归因，足以让实现/测试/文案断言相互冲突，按严格口径不能以 `pass-with-nits` 放行。

## 中严重度（必须修）

### M1. `route-unreadable` 归因在 v11 正文中自相矛盾（与本次「四类归因分离」目标直接冲突）

- **规范条款 A（正确、新口径）**：`MODEL-WHITELIST-DESIGN.v11.md:115`：`on→try readGovernanceRoute(config)，抛错→deny route-unreadable（白名单可读、治理路由读不到，不误报 read-error）`；`:128`：`read-error 仅用于白名单配置本身读不到；route-unreadable 用于治理路由配置读不到；config-invalid 仅用于白名单配置无效`；`COPY-DECK.md:150,186-187`：route-unreadable 专用文案（nominate「无法读取负责挑选的模型配置」/condense「无法读取负责改写的模型配置」），并称 10 组 op×reason。
- **规范条款 B（残留旧口径）**：
  - `MODEL-WHITELIST-DESIGN.v11.md:131`：「选择性 curatorProvider/Model 读错 + off 走 legacy `completeLegacy`…；**+on 时 gate 读 route 抛错→read-error**」。
  - `MODEL-WHITELIST-DESIGN.v11.md:187`（§3.8 行为矩阵）：「选择性 curatorProvider/Model 读错 + on | **read-error（若 route 读不到→gate deny read-error）** | **gate deny read-error**；不调模型/不写」。
  - 对照 `:185` 的 read-error 仅限「仅白名单两键读错（curator 设置/route 可读）」，可见 `:131`/`:187` 不是笔误而是未清理的旧路径。
- **源码核实（该场景确实能走到 gate，从而必须唯一归因）**：`domain/curator/settings.ts:73-97` 的 `readCuratorSettings` 只读 `curator.staleAfterDays/archiveAfterDays/enabled/…` 等设置键，**不读** `curator.curatorProvider/curatorModel`（全仓 `curatorProvider|curatorModel` 仅出现在 `platform/curator-model.ts`）；`domain/curator/service.ts:365-370` 的 `run()` 先 `#settings()`，故「选择性 provider/model 键读错」不会在 `#settings()` 抛出；`on` 时进入 `#nominate` 的 `gate()`（service.ts:296-321 的 `model.complete` 在既有 try/catch 内）。因此该场景的 gate 结果由 `readGovernanceRoute` 抛错决定，即规范条款 A 的 `route-unreadable`；`:131`/`:187` 的 `read-error` 会把「白名单配置读不到」错安到「治理路由配置读不到」上，并让 `curator.model-whitelist-skip` 的 plain/文案与 `read-error` 句（“无法读取模型白名单配置”）互相打架。
- **最小修正**（改文档，不改代码/不扩范围）：
  1. `:131` 改为「+on 时 gate 读 route 抛错→deny `route-unreadable`（不读/不调模型/不写）」。
  2. `:187` 两处 `read-error` 改为 `route-unreadable`，并把触发条件写明「白名单可读、仅 `curator.curatorProvider/curatorModel` 读取抛错」。
  3. 在 G0-11（`:221`）明列断言：选择性 provider/model 键抛错 × on（nominate 与 condense）→ `llm.status='skipped'`、`code='MODEL_WHITELIST'`、`curator.model-whitelist-skip.reason='route-unreadable'`、文案为 COPY §6 第 9/10 句；× off → 走 `completeLegacy` 既有降级（确定性规则照常）。
  4. 顺手把 `:118`「op×reason 完整文案（8 条…）」与 `:127`「第 5 组」改为「10 条（含 route-unreadable 第 5 组）」，与 COPY `:150,177,190` 的“10 条/10 组”一致（此计数为低项，见 L1）。

## 低严重度 / 可选优化（不单独阻塞）

- **L1. op×reason 计数标签不一致**：`DESIGN.v11.md:118` 写「8 条」实列 10 条（含第 5 组 route-unreadable）；`COPY-DECK.md:177` 写「8 条」后列 10 条、`:188,190` 又写「10 组/10 条」。建议统一为 10 条，避免 G0-11「8 组」断言口径歧义（`:221` 写「8 组 op×reason」）。
- **L2. `currentReviewModel()` 无 ALS 时的返回值未写死**：`:91` 只写 `AsyncLocalStorage<ModelRoute|UNKNOWN>`；`:100` `pinned: currentReviewModel()`；`:101` 只定义 `pinned===UNKNOWN→undefined；pinned route→用；否则 lastUsed→requestHeader`。若实现成 `getStore() ?? UNKNOWN`，则**非 aux 的全部正常写调用**（包括名单内强模型）都会被判 `model-unknown` 拒绝——与 I3「aux 内 ALS（pinned/UNKNOWN），其他 lastUsed→requestHeader()」矛盾。建议在 §3.2/§3.3 明写：无 ALS 时 `currentReviewModel()` 返回 `undefined`（≠ UNKNOWN），并纳入 G0-4 断言（native 强模型命中放行；旧 aux 无 pinned 时 UNKNOWN 拒）。
- **L3. allow 分支「快照已 off→现有逻辑」按字面不可达**：`:88`「inject plan 且快照仍非 off→不注入、ackDelivery(false)、记 requires-aux；快照已 off→现有逻辑」。`evaluateDelivery`（`:80`）只有 `state==='on'` 且 `reviewMode!=='inject'` 才 `allow`，到达 allow 时局部 `snapshot` 永远是 on；若意图是 turnEnd 前**重读** `readWhitelist` 判断，应写明重读点；否则删除「快照已 off」子分支，避免实现者猜测。属竞态边界低频路径，不改变主协议。
- **L4. platform 预算算术不完整（需验证，不阻塞）**：`verify-budget` 实测 `src.platform=3891/4000`（余 109）、`src.rows=1492/1500`、`src.domain=18928/30000`、`src.shared=2659/2712`、`src.maxFile=598/600`（`vault/vault.ts`，与设计一致）、`tests.maxSpec=922/1000`、`scripts.lines=7404/8000`。`:215` 只扣了 `model-policy ~35–50 + view-safe ~30–45`，未计 `platform/curator-model.ts`（现 50 非空行：新增 `readGovernanceRoute`/`available`/`completeLegacy` 约 +15–25）、`merge-aux.ts`（现 48：+~5–8）、`routes.ts` 新增 report 字段（+~4–6）；可抵消项为 `commands.ts` condense 迁出（-~20）与 `feedbackViewOf` 迁出 routes（-13）。净约 +60–100 → platform ≈3951–3991，仍 ≤4000 但余量 9–49；建议把这几项写入预算行并让 G0-10 同时报 platform 实际值（已有「超则停下 DCR」兜底，不构成阻塞）。
- **L5. rows ≤1490 的 1465–1487 估算偏乐观（需验证，有兜底）**：`rows=1492`；迁出 deliver(~40)+helpers(~27–30) 后约 1425；新增项按源码粗估：`rows/curator` gate 闭包 + port wrapper（`:214`）就可能 +25–40，`rows/review` 接线 +20–30，`rows/merge` +2–4，合计 +47–74 → 1472–1499。硬门是 1500，仍可过；`≤1490` 目标在 +70 以上时需触发 `:89`/`:215` 的 `runDeep`(14 行) 迁移兜底。建议把 rows/curator 的 gate 行数在实现前枚举一次（`:55` 承诺「按源码逐项枚举」）或直接写明「首步先迁 runDeep，目标 ≤1490」。
- **L6. auto 与 aux 的 reason 优先级不对称（建议在矩阵注明，非缺陷）**：auto `evaluateDelivery`（`:80`）在 empty/invalid 之前先判 `model-unknown`；aux 入口（`:93`）在 `!model→no-pinned` 之前先判 empty/invalid。二者条件不同（auto 看本轮 routes，aux 看 queue 是否 pinned），但同一会话在「轮中加载 + on-empty + 旧队列无 pinned」下 auto 记 `model-unknown`、aux 记 `empty-list`。建议矩阵补一行，避免测试按“同一优先级”写错。
- **L7. `PendingAux.model?` 与「不进 PendingAux」的括号措辞**：`:92`「`PendingAux.model?`；…`deliverAuxReview` 入参 `model`/`readWhitelist`（queue 传；不进 PendingAux）」。按上下文应指 `readWhitelist` 不进 `PendingAux`；建议改成「`readWhitelist` 由 queue deps 传入，不进 `PendingAux`」，否则与前半句冲突。

## 实锤（源码/工具核对成立）

1. **预算基线实测**（`packages/scripts/verify-budget.mjs --json`，本机 Node 22）：`src.rows 1492/1500`、`src.platform 3891/4000`、`src.domain 18928/30000`、`src.shared 2659/2712`、`src.client 8192/10000`、`src.maxFile 598/600`、`tests.maxSpec 922/1000`、`scripts.lines 7404/8000`；文件级：`platform/routes.ts` 非空 590、`domain/review/service.ts` 非空 573、`domain/curator/service.ts` 468、`rows/review.ts` 227、`domain/review/aux-delivery.ts` 60、`aux-queue.ts` 61、`platform/review-aux.ts` 137。设计 `:55`/`:215` 的基线数字均可复现；`vault/vault.ts` 598（非空）/638（总行）= maxFile 与设计一致。注：本机未解析到 typescript，G01 的 `functions` 扫描器为 `unavailable`，故 `fn.ge80 29/30`、`ReviewPage 85`、`createReviewPorts 98`、`SettingsPage 80` **本轮未能独立复测**，列「需验证」。
2. **写门平台面可行**：rc5 `packages/core/tools/src/events.ts:18` 公开 waterfall `tools/pre-execute`；`contracts.ts:249-262` 执行体字段为 `name`/`arguments`/`agent?`；`pipeline.ts:312-340` 先 waterfall 后 approval/guards；deny `{kind:'deny',reason,info}`（contracts.ts:481-484）→ `Error: <reason>` + `error.info`（pipeline.ts:334-338）；`ToolErrorInfo={name,code,reason?}`（contracts.ts:473-479）与设计 `{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}` 类型相容；`vendor/cordis/src/events.ts` `EventOptions.prepend` 与 `ctx.on(...,{prepend:true})` 存在。
3. **助手消息路由字段**：rc5 `agent-loop/src/agent.ts:548-575` 以 `{provider, model}` 构造 source；`packages/llm/llm/src/message.ts` 的 `createAssistantMessage` 固定加 `kind:'model'` → `data.message.source={kind:'model',provider,model}` 成立；失败重试只写 `assistant/attempt` 与设计一致。`request/header` 仅 initial/resume/change/series（agent.ts 的 requestHeader 调用点），`session.requestHeader()`（session.ts:189）返回 `EpochHeader`，路由在 `config.provider/config.model`（session/src/types.ts）。`modelSelection` 投影 `lastUsed` 形状 `{provider,model,reasoningEffort?}`（agent/src/model-selection.ts:59-90）；rc5 `src/session/session-projection/src/index.ts:560-576` 的 `getProjections(session,['modelSelection'])` 返回 `{values:{modelSelection:{lastUsed,next}}}`，`readLastUsed(get, exec.agent?.session)` 的读取路径成立（是否在 `tools/pre-execute` 监听器内可同步取到 `exec.agent.session` 属 G0-1 实测项）。
4. **off-by-switch 与既有 turnEnd 兼容**：`domain/review/service.ts:331-338` `turnEnd` 在 `!settings.reviewEnabled` 时合并 pendingDebt 后立即 `{plan:null}`；`:368-384` 非 completed 轮不会产出 plan（completion 分支被 `shouldCompletionReview` 的 `reasonKind==='completed'` 门住，model.ts:222-224），故「非 completed 直走既有 turnEnd」「off-by-switch 直走既有 turnEnd」均不会触发投递；skip 不调 turnEnd 即天然满足「不结算 notice/不并 pending/不增 completion」。`ackDelivery(false)`（service.ts:310-324）只回滚 completion one-shot，与设计一致。
5. **curator 归因拆分可落地**：`readCuratorSettings` 不读 `curatorProvider/curatorModel`（见 M1）；`service.ts:296-321` 的 `model.complete` 在既有 try/catch 内；`paths` 上 `run()` 先 `#settings()`（service.ts:365-370）；`report()`（service.ts:259-274）读 artifact 并返回 envelope，`run.ts:243-244` 把 `llm` 写入报告 → `curator.view` 增加安全 `report()` 读取并暴露 `llm`/`reportDegraded` 可行。
6. **condense 现状与薄壳化可行**：`platform/commands.ts:402-428` 现直接 `createCuratorModelPort`/`readDoc`/读 maxTokens/timeout/`complete`/`deps.write.execute`，与设计 `:52`/`:117` 描述一致；迁入 `CuratorService.condense` 后 platform 侧净减行，domain 侧增行（domain 余 11072 行，无压力）。
7. **UI 动作在源码上可实施**：`client/platform/context.ts:39-43` `ConfigFormLike.mutate(ops, expectedRevision?)`、快照含 `revision`；`client/workbench/settings/settings-ops.ts:22,34` 已用 `form.mutate([...])` 返回 boolean（`false`=冲突，throw=写失败），新增 `draftRevision` 传参可区分「写调用失败」与「冲突」；`client/core/queries.ts:29` `q.review` 存在且 `refresh()` 可用；`normalizeCurator` 有明确输入类型，增加 `llm/reportDegraded` 透传可行；`SettingsPage.tsx` 当前总 91 行、`SettingsCard/SettingsField` 有 drafts/onDraft/onSave/onReset 注入点，Section 内联与折叠拦截（`toggleCard`）可接。
8. **G0 覆盖**：G0-1..G0-15 在 `:221` 均列出，覆盖 M1 需补的断言入口；G0-10 已含 routes/service/ReviewPage/createReviewPorts/rows/ge80；G0-11/12 含注入与降级；G0-9 含挂载失败/旧宿主；G0-5/7/8 真机门保留。

## 需验证（未能本轮独立证伪/证实，不构成阻塞）

- **`fn.ge80 29/30`、`fn.max`、`ReviewPage 85`、`SettingsPage 80`、`createReviewPorts 98`**：本机 `verify-budget` 找不到 typescript（`scanner: "unavailable"`），无法运行 AST 函数扫描；设计 `:215` 的数字需在实现机复测。实现时若 `ReviewPage` 增 10 行超 100、或 `SettingsPage` 超 100，`:215` 已预置拆分（`ReviewPageBody`/`SettingsStatusLine`/`SettingsLayout`），不阻塞。
- **`server` 端 `sessionProjections` 在 `tools/pre-execute` 监听器内读取 `lastUsed`/`requestHeader` 的同步可用性**（`exec.agent?.session`、root 作用域、PTC/子代理）：设计列为 G0-1/G0-3，本轮只证 API 存在，未跑 rc5。
- **`prepend` 多 listener 顺序/后注册 ask/roots 覆盖**：仅核到 rc5 `EventOptions.prepend` 与 waterfall；实际 LIFO/后注册 ask 为 G0-3。
- **`curator.view` reportDegraded 的异常面**：`report()` 目前对 JSON 解析失败返回 `null` 而非抛错（service.ts:259-274）；只有 `home.read` 抛错才会触发 try/catch，`reportDegraded` 需在 G0-12 用注入故障覆盖；`report()` 返回 `null` 时按「无 llm、不降级」处理即可，文档未写此分支，建议实现时明确（低）。
- **COPY 新增 key 110–140 条实计、8 语、390/暗色/读屏**：需实现后 `i18n.test`/母语审，本轮未核数量。
- **`review-settings-error` 在 UI 的落点**：auto/aux skip 用 `review-settings-error`，而 Section/ReviewPage 的 0b 走 `degraded`（服务端 view 组装失败）；`review.settings()` 读取失败时 `view()` 会抛→`safeReviewView` 降级→`degraded=true`，两处一致；但若只在 turnEnd 时瞬态失败、`view()` 成功，则 UI 正常而诊断记 `review-settings-error`——属合理，但 G0-12 应按「analyze 抛/readError 抛/仅 settings 在 turnEnd 抛」分别断言（`:221` 已列，需真测）。
- **`allow` 后 inject plan 的 ack(false) 路径**：按 L3 澄清后由 G0-13/G0-14 竞态注入验证。

## 替代 / 更优解

- **M1 的根治法（推荐，已在最小修正内）**：把 curator gate 的 reason 变成**单一来源** `governanceGate` 返回值（`:114`），所有诊断/文案/测试只从 gate 的 `reason` 取；删掉 §3.4 全键段与 §3.8 矩阵里手写的 `read-error` 重复描述，改为「见 gate 真值表」。这比逐处改字更能防止下一版再漂移，也符合「CGR=旧不变量执行化」的取向。
- **L2 的根治**：`currentReviewModel()` 的返回类型写死为 `ModelRoute | UNKNOWN | undefined`，undefined 语义为“不在 aux 运行中”；domain evaluate 写 `pinned === undefined ? (lastUsed→requestHeader) : pinned === UNKNOWN ? undefined : pinned`，单测覆盖 undefined/UNKNOWN/route 三态。
- **L4/L5 的预算**：把 `platform`/`rows` 的增减按文件列成一行一数的台账（与 `:216` 的 DCR 账同表），G0-10 输出 `src.platform`/`src.rows` 实际值并在实现前先跑一次基线快照；`rows` 可先迁 `runDeep`（14 行）再接线，避免接完再返工。
- **L6**：在 reason 优先级上统一也不难（auto 把 empty/invalid 提到 model-unknown 前，或 aux 把 no-pinned 提前），但会改变已冻结文案触发面；既然两边条件不同，保留现状+矩阵注明更小改动，建议不改代码。

## 仍成立（v11 相对已核事实正确的部分）

- 写门挂在 `rows/runtime.ts` `ctx.provide('evolution',host)` 之前、`attachModelPolicyGate` 检查 `ctx.on/ctx.effect`、失败抛 Error 阻止无门运行：与 `tool-events.ts:363-366`「ctx.on 缺失静默」的既有坑相对，方向正确；`RowContext` 无 `on`（`row-kit.ts` 结构）需补可选类型，设计 `:99` 已列。
- `readWhitelist`/`evaluateEnable`/`modeOn` 的 off/on/on-empty/on-invalid/readError 五场景（I5）与 `reviewEnabled=false`+白名单 on 的分流，前后文（`:25-29,68-70,80-88,135-140`）互相一致，未见旧版「off 预读 settings/坏名单使 off 拒绝」的残留。
- `review-settings-error` 的 auto/aux 路径（`:85,93`）与 `read-error`/`route-unreadable`/`config-invalid` 在**真值表与文案**（`:115,128`、COPY §5/§6）已正确分开；仅 M1 两处旧句残留。
- `feedbackDegraded`/`reportDegraded` 同级字段、`ReviewViewPayload` 判别式、`normalizeReview` 只接正常载荷、ReviewPage 先判 degraded（`:72-74,167`）：与现有 `feedbackViewOf` 在 route 层（routes.ts:336-347,376）、`view()` 先 settings 后 analyze（service.ts:587-590）的事实吻合，`safeReviewView` 包住整个组装可覆盖两处读错。
- 恢复默认的安全顺序（modeOn true/null 先 `set mode=false` 再 `unset list`；false 只 unset；dirty 禁用；面板成功关/清草稿/刷新）、`savedCount=view.models`、冲突/回读/刷新三结果（`:141-152`）与 `mutate(ops,revision)`、`q.review` 能力匹配，未见不可实施点。
- 只读/搜索白名单（SKILL_ACTIONS 14 中的 inspect/list/review + memory 视图）、`feedback`/`pin`/`unpin` 属写、curator 五路径、merge 不管、condense 薄壳，与现有工具面/命令/服务结构一致。

## 未验证（本轮未做，应按 G0/发布门处理）

- 全部 G0-1..G0-15 真机（尤其 G0-3 prepend 顺序、G0-4 ALS/旧 aux、G0-7 rc5 设置页与 q.review、G0-11 curator 真实 timer/五路径、G0-12 故障注入、G0-13 debt/notice、G0-14 前台/子代理/job child）。
- 真实模型、桌面、8 语母语、390/800、暗色、读屏；`--deep`/learn/nominate/merge/job child 工具面；外部文件/shell/run_code/外部同步旁路。
- `fn.ge80` 等函数级预算（本机无 TS 扫描器）。
- COPY 新增 key 的实际计数与逐字对齐（110–140 为设计估算）。

## 必须修清单（进入实现前）

1. **M1**：`MODEL-WHITELIST-DESIGN.v11.md:131` 与 `:187` 的治理路由读错归因从 `read-error` 改为 `route-unreadable`；G0-11 增加该场景 nominate/condense × on/off 断言；`:118`/`:221` 的 8/10 计数统一。
2. 可选但建议同批落（低/不阻塞）：L1 计数、L2 `currentReviewModel()` 无 ALS 返回 undefined 的显式契约、L3 `快照已 off` 重读点或删子分支、L4/L5 预算台账补全、L7 括号措辞、`report()` 返回 null 时 `reportDegraded` 的语义。
