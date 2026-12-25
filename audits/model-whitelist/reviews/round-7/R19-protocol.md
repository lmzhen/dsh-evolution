# R19 · 协议 / 可落地性透镜 · v8 第七轮独立评审

- 审查对象：`MODEL-WHITELIST-DESIGN.v8.md`（实算 sha256 `59b417dd…303c30`，与交底一致；360 行）；配套 `COPY-DECK.md`（实算 sha256 `64435556…90dcd90f`，与交底一致；188 行）。
- 仓库：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（工作树仅审计文档变更）；rc5：`D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方式：只读核对设计与源码；未改其它文件、未实现、未跑宿主/浏览器/安装；跑了只读 `verify-budget`（结果见 §5）。
- 声明：以下所有行号/行为均由我在本轮直接读到；不引用他人结论；未能执行的真机/测试项列入“未验证”。

## Verdict

**changes-required**（0 高 / 2 中 / 7 低）。v8 的六轮修复主体真实成立（degraded/readError 短路、evaluateEnable、前台优先、prepend 可行性、curator available→readDoc→gate 顺序、报告载体都有源码落点），但**治理 gate 的 readError/off 契约仍留有一个未定义、一个与 I1 冲突的故障路径（M1）**，且“view 总可渲染”只包到了 `ReviewService.view()`，route 级 `feedback` 与新加的 `curator.view.report()` 读取仍在保护之外（M2）。两者都可在现有架构内小改闭合，不需要推倒。

---

## 中阻塞

### M1. `evaluateGovernanceRoute` / 必填 gate 在“选择性读故障”与 off 下无定义，且与 I1“关闭不门控”冲突

**设计承诺**
- v8 `:51`（方案 B）：readError 只属于 review 自动/aux/view/写门；curator/condense 只有“全键配置故障”沿用既有失败语义，路由可抛，“不宣称 `MODEL_WHITELIST` skip、不写 skip 文案”。
- v8 `:67` I1：snapshot off → “curator/condense 不门控”。
- v8 `:148`：`governanceGate()` 返回 `{allowed, route: ModelRoute, reason?}`，**route 必填**、无默认；`:149` `#nominate` 顺序为 `available()` → `gate()` →（允许）`model.complete(input, gate.route)`；`:150` condense 同理。
- v8 `:109` 只写“`evaluateGovernanceRoute` 吃 snapshot”，`:271` 文件清单只列函数名；**全文没有定义它各状态的 allowed/reason 映射**（off / on 命中 / on 未命中 / on-empty / on-invalid / **readError**），也没有定义 `curator.model-whitelist-skip` 的 `reason` 取值域。

**源码回查**
- `domain/curator/service.ts:365-370`：`run()` 第一句 `this.#settings()`（`readCuratorSettings`，无捕获）。所以**全键故障**确实在 gate 之前就抛，方案 B 对全键行成立——但仅对全键成立。
- `rows/curator.ts:65-76`：自动 tick 在 `setInterval` 回调里先 `readCuratorSettings(host.config)`，再 `service.run().catch(()=>{})`。
- `platform/curator-model.ts:14-25`：0.78 的 `createCuratorModelPort(config, llm)` 在**构造时**读 `curator.curatorProvider` / `curator.curatorModel`，而 `rows/curator.ts:38-44` 在 `model.complete` 内部调用它；`domain/curator/service.ts:286-322` 的 `#nominate` 把 `await model.complete(...)` 整个包在 try 里——**路由/配置键抛错在 0.78 会被降级为 `unavailable`（NEEDS_LIVE_SESSION），确定性规则继续跑**。
- `rows/curator.ts:38-44`：包装器永远存在，惰性创建 port；`service.ts:288-290` 的 `model===undefined` 生产不可达——这正是要加 `available()` 的原因，方向对。
- `platform/commands.ts:402-428`：现行 condense 在 `:405` 构造 port（在 try 之外），`:407` `readDoc`，`:413-427` 的 try 包住 `complete`/写回。

**可构造的两个反例**（都是 G0-12 已点名要注错的向量，不是纸面假设）
1. **选择性 `curator.curatorProvider`/`curatorModel` 读抛错、白名单模式 off（默认）**：`#settings()` 成功（`readCuratorSettings` 不读这两个键，见 `domain/curator/settings.ts:20-33,80-105`），`scan` 成功，`#nominate` 过 `available()` 后调 `gate()`。由于 gate 的 `route` 必填、且允许路径 `complete(input, gate.route)` 无论如何都需要 route，gate/`readGovernanceRoute` 必须解析路由 → 抛错。0.78 是在 `#nominate` try 内降级后确定性规则照常；v8 下异常在 gate 处冒出 `#nominate`、`run()`：自动 tick 被 `rows/curator.ts:71` 的 `.catch` 吞掉（连确定性规则也不跑），`/evolution curator run` 变成命令错误。**这直接推翻 `:67` I1“off → curator/condense 不门控”与 §3.4“确定性规则照常”**；`:51` 说 `readGovernanceRoute` 可抛“沿用既有错误”，对 nominate 而言并非既有语义（既有是被捕获降级）。
2. **仅白名单两键读抛错、其余可读**（v8 `:50`/G0-12 明列的“仅 whitelist 键错”注入）：`#settings()` 与 `readGovernanceRoute` 都成功，gate 被调用时 `snapshot.readError===true`。按 `:51` “readError 只属于 review 自动/aux/view/写门、不声称 curator skip”，gate 不应发 `MODEL_WHITELIST`；但若 `evaluateGovernanceRoute` 对 readError 返回 allow，则**白名单读不出来时 curator 的模型挑选/改写步骤被放行**（模型步骤可经 condense/consolidate 直接写技能，不经工具门），是守门旁路；若返回 deny，则 curator 写了 read-error 的 skip，与 `:51`、`:198` 矩阵及 COPY §6 承诺自相矛盾。设计没有给出答案。

**最小修正（任选其一，但必须钉死）**
- 定义总函数 `evaluateGovernanceRoute(snapshot, route)`：`off→allow`；`on+route∈models→allow`；`on+∉→deny(not-allowed)`；`on-empty→deny(empty-list)`；`on-invalid→deny(config-invalid)`；**`readError` 显式选 fail-closed deny(`read-error`)**（或显式抛配置错误）并同步 `:51`、`:198`、`:206`、COPY §6 与 `curator.model-whitelist-skip.reason` 枚举；不允许 allow。
- 在 `#nominate`/`condense` 里：先读 snapshot；**off 时不要求 route 解析成功**（把 route 变成 gate 的 `allowed` 分支产物/可选字段，允许路径才解析），或把 `gate()`+route 解析放回与 0.78 同样的可降级区域（route 读错 → `unavailable`，不调模型、确定性规则照常）。这样 I1 “off 不门控”才在选择性故障下仍成立。
- G0-12 增两条断言：选择性 whitelist 键错 × 白名单 on（nominate/condense：不调模型、不写、行为与文档一致）；选择性 `curatorProvider/Model` 键错 × 白名单 off（nominate：确定性规则仍跑；condense：既有错误语义）。G0-11 同时断言 gate 的 `reason` 取值域与诊断 JSON 一致。

**定级说明**：不是“可以后置”的文案/优化——这是写路径必填安全门的终止分支，且会改变默认 off 用户在既有配置故障下的行为；按规则列中。

### M2. “view 总可渲染”只覆盖 `ReviewService.view()`：`review.view` 的 `feedback` 段与 `curator.view` 新增的 `report()` 读仍在保护之外

**设计承诺**
- v8 `:50`：`safeReviewView` 包住“整个 view 组装（settings + analyze），任一失败返回最小降级数据”；`:167` “`ReviewService.view()` 总可渲染”；`:332` G0-12 “`review.view` 不抛”。
- v8 `:52`/`:152`：`curator.view` 从 `svc.report()` 取最新 `report.llm` 安全子集返回。
- v8 `:258`：“`whitelistView` 缺失（旧宿主）不渲染”；UI 对 readError/degraded 的短路、重试只针对**view 负载里**的字段。

**源码回查**
- `platform/routes.ts:376`：`case 'review.view': return { feedback: feedbackViewOf(deps), view: service.view() }`。`feedbackViewOf` 在 routes.ts 内直接调 `deps.feedback.qualityRows()` / `aggregate()` / `quality()`（`domain/skills/feedback-service.ts:150,185-191`），走 `home.read`，无 try/catch；它**不在** `ReviewService.view()` 内，`safeReviewView` 包不到。该段一旦抛错，整个 `review.view` 拒绝——不是 degraded，而是查询失败。
- `platform/routes.ts:377-393`：`curator.view` 现只读 `svc.status()`/`scan()`/`suppressed()`；新增 `svc.report()` 走 `domain/curator/service.ts:268-282`：`#stateRecord()`→`home.read(getMeta)`，再 `home.read(getArtifact)`、`home.read(getContent)`、`JSON.parse`。前两者可因存储读失败抛出，只有解析失败被 catch。route 无保护 → 一处报告 artifact 读取失败会让**整个自动整理页**（status/plan/lifecycle）查询失败，而现状不读 report 时不会。
- 后果链：工作台 `review.view` 失败时，客户端要么无数据（`ReviewPage` 走 FailureBlock；设置页 Section 的数据源 `whitelistView` 缺失，按 `:258` 旧宿主分支**整段不渲染**，包括两个 V1 字段——因为 Section 字段不交 `SettingsField`，见 `:235`），要么保留旧缓存视图继续显示旧的开关/字段且没有 readError 提示。设计只规定了负载内 `readError/degraded` 的 UI 终态，没有规定“查询本身失败/无数据/旧缓存”时 Section 的行为。

**最小修正**
- 把 route 级组装也纳入“总可渲染”：`feedbackViewOf` 失败 → `feedback: []` 且置 `degraded:true`（或由 rows view 包装层把 `degraded` 置真），保证 `review.view` 在存储/分析/反馈读故障下不拒绝；G0-12 加“feedback 抛错”注入断言。
- `curator.view` 的 `svc.report()` 用 try/catch 包住，失败时 `llm` 缺省（既有 status/suppressed 照常返回）；G0-11 加“report artifact 不可读”断言。
- 明确 `review.view` 查询失败（无数据/旧缓存）时 Section 的终态：至少按 `degraded` 同级显示“无法读取…只重试”，不得按旧宿主静默隐藏或拿旧缓存当实时开关；G0-12 或 UI 测试补一条。

**定级说明**：设计把“回读/刷新失败”当作一等状态处理（COPY `:46,59,87`），但唯一数据源整条失败时终态缺失；新增的 `curator.view.report()` 又把一个可抛的存储读放进视图热路径。属协议完整性缺口，列中。

---

## 低 / 小建议（不单独阻塞）

- **L1 跳过白话重复“本轮模型”＋设计与母稿不一致**。v8 `:186` 外层是 `自动复核已跳过：{plainReason}（模型：{roundModels|未知}）`，而 `:187` 的 not-allowed 内层已含 `（本轮模型：{roundModels}）`；COPY `:136` 外层又写 `（本轮模型：{roundModels 或 “未知”}）`，`:137` 内层再含一次。实际渲染会成 `自动复核已跳过：本轮使用了名单外的模型（弱/X；本轮模型：强,弱）（本轮模型：强,弱）`；且 v8 `:55` 要求统一 `（本轮模型：…）`，`:186` 仍是旧“模型：”。最小修：外层统一一个 `（本轮模型：…）`，not-allowed 内层只留 `本轮使用了名单外的模型（{disallowed}）`（或外层对 not-allowed 不重复），三处逐字对齐并加快照测试。
- **L2 回读失败文案双轨**。v8 `:56` 新增 `保存结果未确认，请刷新后核对；未保存的修改仍保留。`、COPY `:59` 同；但 v8 `:246` §5.2 #6 仍写“回读失败保草稿+`保存失败，请重试。`”，COPY `:87` 仍写“`保存失败，请重试。`（保存/回读失败…）”。两套 key 会同时进 catalog/测试；须删一条并统一“保存调用失败”vs“保存成功但回读未确认”的判定。另 COPY `:46` 提示“请关闭面板后重试”，同格又写“只允许关闭/取消或**重试**，重试成功即关面板…”；若面板内提供重试按钮，提示句应改为“可直接重试或关闭面板后重试”；“未保存的修改已丢弃”在无草稿时也不成立（可写“已重新读取配置。”或条件文案）。
- **L3 degraded 负载仍强制合成 `enabled=false`/`mode`/`settings`**。v8 `:50,177` 说“不合成 enabled=false 当真实状态”，但 `:167` 又写降级 view 是 `enabled=false`、空统计，而 `ReviewViewPayload`（`shared/contract.ts:103`）要求 `enabled/mode/settings/state/lastRun/findings/quality/warnings` 全必填。当前仅 `client/models/review.ts:22-28` 消费，短路可挡住；建议把 degraded 负载的 `mode` 设为 `null`/可选或 `degraded` 时类型收紧为独立 union，避免后续消费者把哨兵当真实状态；G0-12 断言 UI 不渲染优先级 3/6 文案与空态。
- **L4 自动 tick“既有失败语义”不等于“忽略”＋G0-11 可达性**。`rows/curator.ts:66-76` 的 tick 在 `setInterval` 回调内**同步**调 `readCuratorSettings(host.config)`，全键读抛错时 `service.run()` 根本不会被调用，抛错发生在定时器回调（未捕获，取决于宿主 uncaughtException 处理）；`run()` 的 rejection 才被 `.catch` 吞。v8 `:51` 写“自动 tick 既有忽略/失败”，G0-12 若在真实 rows 里注入全键故障并等待 tick，需明确预期（进程是否存活）或把该读取移入 catch/把“既有语义”写实。另：`curator.llmReview` 默认 `false`（`platform/config-schema.ts:95`），且 `#enterRun` 有 `first-run-deferred`/interval/idle 门（`domain/curator/service.ts:327-350`）；G0-11“自动 tick 端到端”必须开 `llmReview`、预置 `lastRunAt` 越过间隔，否则会**空过**（没有 `#nominate`，无 skip 报告）。
- **L5 `summaryOf` 并入 message 与 `plainCuratorSummary` 的 `^run:` 解析**。`domain/curator/run.ts:139-141` 的 `summaryOf` 产 `run: stale:…` 机器串；`client/models/curator.ts:78-89` 的 `plainCuratorSummary` 以 `/^run:/` 判定并只抽取计数。把跳过句**拼进** `lastSummary` 后仍会匹配 `^run:`，白话化时被丢弃；若前插则匹配不到，整条原始串展示。`Curator.tsx:127` 的 `lastResult` 现在只来自 `plainCuratorSummary`。最小修：`lastResult = data.llm?.message ?? plainCuratorSummary(...)` 并在测试锁定；`summaryOf` 保持机器格式（或把 message 放在 `run:` 计数之后且明示只作调试原文），不要依赖它承载白话。
- **L6 预算余量是“零空间”而非宽裕**。实测（`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、fn.ge80 **29/30**、`SettingsPage` 已是 **80 行**（AST）、`ReviewPage` 85、`CuratorPage` 90、`createReviewPorts` 98、`apply rows/review.ts` 160。§5.1 又要求“dirty 由 SettingsPage 持有”并传 snapshot/whitelistView/onDirty——SettingsPage 只要 +1 行就 81（该函数已在 ge80 计数内，尚不增计数），但**任何新函数/组件 ≥80 行、或 SettingsCard 从 70 跨到 80 就会让 ge80 变 30/30 乃至 31 超限**；ReviewPage 加 readError/degraded 短路+重试后必须 ≤100。实现时把 state 全放进 `model-whitelist-controller.ts` hook，G0-10 先跑 AST 实测，不要按估算放行。
- **L7 `createCuratorModelPort(llm)` 改签名后的全量调用点**：`platform/commands.ts:405`、`rows/curator.ts:40`、`platform/merge-aux.ts:20`、`tests/platform/curator-model.test.ts:16,23`、`tests/platform/platform-results.test.ts:24`，以及所有构造 `CuratorService` 的测试（`tests/curator/curator-service.test.ts:20` 等）都要补 `governanceGate` 与 `available()`/`route` 参；设计已写“测试显式 allow-all stub”，但实现前应把 stub 清单与 `tests.maxSpec` 拆文件一并排期，避免为了过测给生产接口留可选 gate/route 后门。

---

## 仍成立（本轮核对通过的设计点）

1. **degraded/readError 的读取顺序与短路**：`review.settings()` 在 `domain/review/service.ts:587-588` 首行会抛、`view()` 的 `analyze()` 在 `:589` 也会抛——`safeReviewView` 包住这两段后返回降级负载 + `degraded:true` 在机制上成立；全键错时 `readWhitelist` 必 readError，选择性 settings 错时 readError=false、degraded=true，优先级 0/0b/3 的先后能区分（`:169-177`）；`whitelistView(..., null, true)` 不再用 `'aux'` 假值做判定，成立。
2. **`evaluateEnable` 四态**：readError→read-error；`on-invalid || invalidCount>0`→invalid；count 0→empty；否则 ok；覆盖“mode 非布尔+合法非空”（`:108`）；off+合法非空可开、off+坏条目不可开，逻辑闭合。
3. **前台优先与 off/readError 顺序**：auto-delivery 在 `off` 之后、`readError`/settings 之前判前台（`:125`），非前台静默无诊断；全键 readError 非 off、旧 pinned aux 关闭后仍用 pinned（`:67`）与源码 `review-aux` 的 `selection ?? current()` 方向一致；`evaluateDelivery` 的注入/路由/allow 判定自洽。
4. **`prepend` 可落地**：rc5 Cordis events 支持 `prepend`（`core/agent/node_modules/@deepseek-ai/cordis/lib/types/events.d.ts:90-108`）；`platform/tool-events.ts:354-369` 的 `ToolEventContextLike` 证明 `ctx.on?/effect?` 是既有模式；`rows/runtime.ts:43-71` 确实在 `provide('evolution')` 前有窗口可挂 gate；`RowContext` 接口（`rows/row-kit.ts:18-24`）需为 `on?` 扩类型或结构断言；attach 检查 + 抛白话 Error + 启动失败不 provide 的方向成立。
5. **写门**：`SKILL_ACTIONS` 确为 14 项（`domain/skills/skill-write-service.ts:51`：review/list/inspect 只读 + 11 写）；受管仅 `memory`/`skill_manage`；`lastUsed`/`requestHeader` 来源与 `rows/row-kit.ts` 的 host 依赖一致；`UNKNOWN` 优先于投影。
6. **curator 顺序与载体**：0.78 的 `createCuratorModelPort` 确在构造时读配置（`platform/curator-model.ts:14-25`），改为 `available()` 只探 `llm`、路由由 `readGovernanceRoute` 单源解析、`complete(input, route)` 必填可行；`#nominate` 先 `available()` 能避免无 llm 时误报 skipped；condense 收进 `CuratorService`、`skill.readDoc`（`domain/skills/skill-service.ts:172`）先于 gate、`write.execute` 经端口，机制可行（`platform/commands.ts:402-428` 是现状直连）；`report.llm` 载体已有：`CuratorReport.llm`（`domain/curator/report.ts:104`）、`run.ts:236-255` 写 report/state、`routes.ts:377-393` 可扩 `llm`、`client/models/curator.ts:54-67` 现只映射 status、`Curator.tsx:127-131` 有“上次结果”位；`curator report` 现走 `formatResult`（`platform/commands.ts:310`）输出 envelope JSON，增 message 分支可落地。
7. **诊断**：现有 `detail:string`（`domain/policy/ports.ts`）与 `Diagnostics.tsx` 只显 raw；新增 `plainWhitelistDiagnostic` try/parse 回退、`AREA_PLAIN` 动态 key 静态清单方向对；`route/whitelist/disallowed` 各自 ≤80 的结构化截断可行。
8. **预算基线数字真实**：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、domain 18928/30000、maxFile 598/600、fn.ge80 29/30 与设计 §2/§6.2 一致（只读实测，见 L6 的余量提醒）。

## 实锤 / 需验证 / 未验证

- **实锤（已读源码或实算）**：M1 的 off 选择性路由键故障路径与“readError 只属于 review”下的选择性白名单键路径（行号见上）；M2 的 `feedbackViewOf` 在 `safeReviewView` 外、`curator.view` 不读 `report()` 的现状与新增读取的可抛点；L1/L2 文案双轨；L3 类型必填；L4 tick 同步读与默认 `llmReview=false`；L5 `^run:` 解析；L6 预算实测；以及“仍成立”1–8 的源码事实。哈希/HEAD 均已实算。
- **需验证（实现前/实现时钉死）**：`evaluateGovernanceRoute` 的 readError 决策与 `curator.model-whitelist-skip.reason` 枚举；off 时 gate 是否还要求 route；`ReviewPage` 加短路后是否 ≤100 行、SettingsPage 是否真能零增长（或 controller hook 承接 dirty）；`summaryOf` 是否改格式；`curator.view.report()` 失败语义；面板“重试”是否在面板内；`readGovernanceRoute` 对 provider/model 空白 trim 与 `routeKey` 的一致性；G0-11 的 tick 前置条件（`llmReview`、`lastRunAt`、idle 门）。
- **未验证（本轮未执行，不能算通过）**：G0-1..G0-15 全部真机/真实 rows；prepend 两注册顺序与后注册 prepend ask；全键/选择性故障注入的真实 ConfigPort；`curator.view`/工作台 DOM 的“上次结果”；`curator report` 真实输出；真实模型、桌面、390/800/暗色/读屏、8 语；`available()`/`route` 必填后的全量测试与 `tests.maxSpec`；AST 预算最终值。v8 自己在 `:347-348` 列为未验证。

## 替代 / 更优解（供作者取舍）

- **把治理门做成总函数并让 route 变成“allowed 分支的产物”**：`evaluateGovernance(snapshot, resolveRoute)`，先读 snapshot：`off` → `{allowed:true, route: resolveRoute()}`（route 失败则按“无路由=既有 NEES_LIVE_SESSION/unavailable”处理，绝不 touch whitelist）；`readError` → `{allowed:false, reason:'read-error'}` 或显式抛；`on/on-empty/on-invalid` 再解析 route 校验成员。这样 M1 两个反例同时消失，且 gate 仍是必填总入口、不需要默认 allow-all。
- **review 策略单读**（R16 曾建议的 `readReviewPolicy`）：`readWhitelist + settings` 一次读取返回 `{snapshot, settings?, degraded?}`，auto/aux/view/write 都消费同一结果；route 级 `feedbackViewOf` 再包一层 `degraded` 标记，则“readError vs degraded vs 查询失败”只有一处判定，UI 只需两态。代价是改动 review `settings()` 调用面，量比 v8 的“v7+safeReviewView”大；若只做 M2 的局部 try/catch + 显式查询失败态，也已够用。
- **自动 tick skipped 载体**：v8 扩 `curator.view.llm` 可行；另一条更小的路是让 `run.finish` 的 `result` 带 `llm:{status,code?,message?}`，`status()` 已原样带 `runs[].result`（`shared/contract.ts:106`），`normalizeCurator` 从最新 run result 读；这样不扩 `CuratorViewData`、不调用 `report()`、少一个可抛点。二选一即可，不要两条都做。

## 必须修清单

1. **M1**：在 v8 中写出 `evaluateGovernanceRoute` 全状态表（含 `readError` 的 fail-closed 选择与 `reason` 枚举）；把 gate/route 解析放进可失败语义明确的位置；保证 `off` 不再因 `curatorProvider/Model` 选择性读错而让 nominate 从“降级+确定性规则照常”变成抛错；同步 `:51/:67/:198/:206`、COPY §6 与 G0-11/G0-12 断言。
2. **M2**：让 `review.view` 对 `feedbackViewOf` 失败也返回 degraded/空反馈而非拒绝；`curator.view` 的 `report()` 读取 try/catch（失败则无 `llm`）；补“查询本身失败/旧缓存”时 Section 的显式终态（不得旧宿主隐藏或旧值当实时）；G0-12/G0-11 各加一条注入断言。
3. **低项**：L1 文案去重与三处对齐；L2 回读失败单轨 + 面板重试提示/无草稿文案；L3 degraded 负载类型/哨兵声明；L4 tick 失败语义写实 + G0-11 前置条件；L5 `lastResult` 优先级；L6 预算零空间与 controller 承接；L7 stub/调用点清单。可随 M1/M2 同版修订，不要求单独升版。
