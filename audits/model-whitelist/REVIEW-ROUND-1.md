# 模型白名单设计 v1 · 独立评审 Round 1 记录与裁决

## 0. 冻结基线与评审边界

- 设计 v1：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v1.md`，sha256 `3cf7dd262ac40888a15689363b41b33b9b3751beec294d5c04a3e78ee1a3024e`，255 行（评审期间未改）。
- 仓库：`D:\dsh\dsh-evolution-1.0`，HEAD `1f906523c`（0.78.0 已发布）。
- 平台：DSH `0.3.0-rc.5`，干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`。
- 评审方式：3 位**新开、上下文独立**的子智能体，分别以协议/可落地性、架构/替代方案、产品/语义/发布透镜只读审查；只写各自报告，不改仓库/不实现。评审提示只给用户诉求与硬约束，不含作者结论或预期。
- 评审报告（均已落盘）：
  - `reviews/round-1/R1-protocol.md`（57 KB；Verdict **adopt with changes**）
  - `reviews/round-1/R2-architecture.md`（Verdict **adopt with changes**）
  - `reviews/round-1/R3-product.md`（63 KB；Verdict **adopt with changes**）
- 本文件只记录**主会话回查源码后**的裁决；评审原文与回查分开。未写实现代码；v2 设计见 `MODEL-WHITELIST-DESIGN.md`。
- 合规：`verify-structure`、`verify-platform-contract`（G05）、`verify-parity`（G06）、`verify-budget` 的约束均纳入 v2；不修改既有验证脚本/LIMITS。

## 1. 三位评审一句话结论

- **R1（协议/可落地性）**：`adopt with changes` — 架构可行、不改平台；但“每轮/每请求都有 request/header”前提是错的（只在 initial/resume/change/series 追加），稳态第 2 轮起会 model-unknown 跳过；改为从 `assistant/message.message.source` 累加；tracker 可删，工具门直接用 `session.requestHeader()`/投影；`reviewMode` 双读有 inject 竞态；不要自动改 reviewMode；整表保存需绑定打开时 revision；对象数组/config 先例与 ALS 先例已有。
- **R2（架构/替代方案）**：`adopt with changes` — 按 v1 开工不成立；轮次捕获错（`requestHeaderLogged` 只置一次）、自建 tracker 与平台 `modelSelection` 投影重复、写门禁应落公开 `tools/pre-execute`、ALS 放 domain 才合 R01、runtime 行 `ctx.on('session/event')` 会触 G05 `RAW_EVENT_READER`、rows 四文件改动超余 8 行、`createReviewPorts` 98/100、G06 `C2_PARAMS` 是 99 条冻结闭集（需显式 DCR 基线 +2/360→362/sha）；推荐 `sessionProjections.lastUsed` + `tools/pre-execute` + review 行轮次状态 + domain ALS。
- **R3（产品/语义/发布）**：`adopt with changes` — 核心方向成立；但放置/文案与 all 范围不匹配（放 review 卡末尾独立子节、白话、不用内部词）；开启前已入队的旧 aux 可绕过（执行入口 live 复检，无 pinned/不在名单不调 LLM、不发通知、ack false）；空列表允许开启是静默总关闭（改为阻止开启/确认）；需要用户可见状态（review.view.whitelist 最小状态 + 复核页 + 诊断白话）；自动改 reviewMode + 禁用有草稿/恢复默认问题（改为不自动写、阻止+提示+一键改）；多选面板草稿/目录状态/冻结/折叠/revision 需按平台 `ui-settings-subagent` 同型补齐；同版发 host+UI、rc5 设置页基线、三层验收。

**总判定**：三份均为 `adopt with changes`，无 `reject`；v1 核心方向（按轮次真实模型门控、pinned aux、all 写门、默认 off、fail-closed、对象数组、不新增 row/error code/不改平台）保留；**高严重度问题全部采纳**，v2 已按回查修订。高严重度项无拒绝；拒绝的仅是评审报告中我们判断不更优的局部备选（见 §4）。

## 2. 漏洞/修订表（严重度 · 评审发现 · 源码回查 · 裁决）

| # | 严重度 | 评审发现（原文摘要） | 主会话源码回查 | 裁决/写入 v2 |
|---|---|---|---|---|
| 1 | **高（P0）** | R1-E1 / R2-F-01：`request/header` 不是每轮/每请求；稳态同模型第 2 轮 0 个 header；v1 会首轮后停摆，且漏掉变模型前步骤 | **实锤**。`core/agent-loop/src/agent.ts:125,657-673`：仅 `!requestHeaderLogged` / header 不等 / `startsRequestSeries` 才 append，`requestHeaderLogged` 置 true 后不再重置；`core/session/src/types.ts:386-395` 注释明确“header for next request”；平台测试 `agent-loop/tests/request-reconstruction.spec.ts:96-133`（3 step/2 turn 同模型仅 initial 1 个）；`assistant/message` 在工具批次前追加（`agent.ts:549-575`），`message.source={kind:'model',provider,model,...}`（`core/llm/llm/src/message.ts:192-195`）。 | **采纳（改用 R1 的 assistant/message 来源，强于 R2 的 header 更新方案）**：v2 §3.2 `usedRoutes`/`lastRoute` 只从本轮 `assistant/message.message.source` 累加；不再使用 `request/header` 作轮次来源；不扩 normalizer；P=最后 assistant 路由；空/started=false→model-unknown；补稳态多轮/混合/重试/轮中加载测试。 |
| 2 | 中 | R1-E2：服务缺失回退 `agent.model.current()` 与 I3/I5 矛盾（current=pending>lastUsed>options） | **实锤**。`model-selection.ts:106-121`；`AgentModel.current()` 返回下一步；`current()` 可被 pending 污染。 | **采纳**：删除 tracker/服务/current 回退；任何未知→拒绝。 |
| 3 | 中 | R1-E3 / R2-F-02：直接门禁用自建 tracker 多余；可用平台 `sessionProjections.getProjections(session,['modelSelection']).values.modelSelection.lastUsed` 或 `session.requestHeader()?.config` | **实锤**。`session-projection/src/index.ts:561-579` 公开同步 getProjections；`agent-loop/src/index.ts:218` 注册 modelSelection；`model-selection.ts:82-86` 更新 lastUsed；`core/session/src/session.ts:189`/`session-store/src/index.ts:513` 有 requestHeader()。 | **采纳**：删除 `evolutionModelPolicy` 服务/tracker/runtime 监听/重启空窗/测试 fake tracker；call route = ALS pinned → 投影 lastUsed → `session.requestHeader()?.config` → undefined；未知拒绝。 |
| 4 | **高（P1）** | R2-F-03：写门禁落点改 `tools/pre-execute` waterfall 更简、更全、更早；一个 platform adapter 覆盖两工具/PTC/aux；rows memory/skill/runtime 零改动 | **实锤**。`core/tools/src/events.ts:18` 公开 waterfall；`contracts.ts:473-485` deny `{kind:'deny',reason,info?}`；`pipeline.ts:312-340` pre-execute 先于 ask/approval/guards/dispatch；`contracts.ts:249-330` exec 带 name/parsed args/agent；`tools/tests/scoped.spec.ts`、`ptc.spec.ts` 用例见 R2。 | **采纳**：v2 §3.3 用 `platform/model-policy.ts` root 监听 `tools/pre-execute`；memory 全写、skill_manage 只读 `inspect/list/review`、其余/未知/缺 action 写；deny 文本 `Error: [PROTECTED]…` + `info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}`；rows memory/skill-authoring/runtime 不改。 |
| 5 | **高（P1）** | R2-F-04：v1 platform/domain/ALS 分层违 `verify-structure`；ALS 应在 domain，platform 不能 import domain | **实锤**。`verify-structure.mjs:72-83`：platform 仅 platform/shared/kernel；domain 仅 domain/shared/kernel/diagnosis；`domain/skills/edit-round.ts:10-21` 用 node:async_hooks，`domain/review/service.ts:565-568` 绑定、`rows/skill-authoring.ts:225` 读取。 | **采纳**：v2 §6.1：`domain/model-whitelist/{policy,context,model}`；ALS 在 domain，`ReviewService.run` 随 `runWithEditRound` 绑 pinned；platform/model-policy 只接 deps 回调、不 import domain；rows/review 接线并传 `decide`/`currentReviewModel`；补分层图与预算。 |
| 6 | **高（P1）** | R2-F-05：runtime 行 `ctx.on('session/event')` 触 G05 `RAW_EVENT_READER` | **实锤**。`verify-platform-contract.mjs:537` `RAW_EVENTS` 含 `session/event`；`:583` 仅 normalizer 文件豁免；`rows/review.ts:230-232` 已走 `attachToolEvents`。 | **采纳**：删除 runtime 监听；仍只经现有 `attachToolEvents`；不新增 raw 字面量；`tool-events.ts` 不改（assistant/message 已归一化）。 |
| 7 | **高（P1）** | R2-F-06：rows 预算不闭合；v1 四文件 +41~62 行 vs 余 8；`createReviewPorts` 98/100；`fn.ge80` 仅 1 余量；SettingsPage 80；maxSpec 约束 | **实锤**。实测 rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 29/30、row apply 160/200；`platform/review-aux.ts` createReviewPorts L45–L142=98 行；`SettingsPage.tsx:12-82`≈80 行；verify-budget 输出。 | **采纳**：v2 §6.2 精确账：仅改 `rows/review.ts` +16~23，迁 `messageTextChars`(16)+`emptyTurn`(3) 到 domain → rows 1489~1496；domain 放策略/ALS ~120–160；platform ~60–85；`createReviewPorts` 保持 ≤100（压缩/抽 helper）；新函数 <80、SettingsPage ≤100、不改 LIMITS；超限停下走 DCR。 |
| 8 | **高（P1）** | R2-F-07 / R3-M1：shared/platform 余量不足同时放策略；G06 `C2_PARAMS` 是冻结 99 条闭集，EXPECTED_REQUIREMENTS=360、sha256、tier E3 44、e3Count 44、G06 259→261；`C2.params.extra` 会报错 | **实锤**。`verify-parity.mjs:65` C2_PARAMS、`:152` EXPECTED_REQUIREMENTS=360、`:169` 由 C2 生成 ids、`:234` sha drift、`:514/540` tier 期望 E3 44、`:623-640` e3Ids、`:659-661` `f('` 计数 44；`commands.test.ts:201,208/231`、`routes.test.ts:186-188` 99；settings-save 44/27/10/7；config-schema 44；i18n 44。 | **采纳**：v2 §6.3 明列**显式 G06 基线/DCR**：C2_PARAMS 追加 2 个 1.0 新 E3（旧 99 映射 + 2 新参数）、101、E3 46、360→362、sha 重算、e3Count/e3Ids 46、G06 259→261；同步 11 switch+1 modelList、tests/docs 全量清单；不静默改冻结基线。 |
| 9 | 中 | R1-E4：`reviewMode` 门禁与 `turnEnd` 各读一次 live 配置，存在 inject 注入竞态 | **实锤**。`rows/review.ts:131-170` 先预判/调 turnEnd 再按 plan.mode 注入；`service.ts:335,382,403` 内部再读 settings；UI 可能在两步之间改 mode。 | **采纳**：`deliver` 预判+`turnEnd` 后、`inject` 前再检查 live 配置/plan.mode；若 whitelist on 且 plan.mode 非 aux → 不注入、`ackDelivery(false)`、记 `requires-aux`；aux 执行入口再复检（见 #11）。 |
| 10 | 中 | R1-E5 / R2-F-09 / R3-H5：白名单开启自动写 `reviewMode=aux` 且关闭不回滚破坏 I1；禁用控件仍留 Save/恢复默认/旧草稿问题；inject 显示值应与存储一致 | **实锤**。`SettingsField.tsx:34,40-41,63-64` disabled 仅控件；`SettingsCard` 折叠卸载；`settings-ops` 保存；`model-selection` 语义；R2/R3 分析。 | **采纳**：不自动跨字段写；开启时若生效 reviewMode 为 inject→阻止+alert 先改「插件内辅助」；白名单 on 时把运行位置改成 inject 被阻止；手工 inject+白名单→如实显示 inject+警告+「改为插件内辅助」按钮；运行时 `=== 'inject'` 判 requires-aux；关闭不自动回滚；文案不用 aux。 |
| 11 | **高** | R3-H2：模式开启前已入队的旧 aux（无 pinned）在 flush 时可能用弱模型执行，并按上一轮强模型放行写入；pinned 被移出名单仍发通知/跑完整轮 | **实锤**。`aux-queue.ts:7-11,20-24,45-60` 内存队列；`aux-delivery.ts:29` createPorts 读 current；`review-aux.ts:48-51`；旧 PendingAux 无模型；`review.run` 才消费债务。 | **采纳**：PendingAux.model；`deliverAuxReview` 执行前 live 复检：模式开+无 pinned→skip no-pinned；pinned 不在名单→skip not-allowed；均不调 LLM、不发通知、`ackDelivery(false)`、诊断；模式关沿用旧路径/有 pinned 用 pinned；补转换期两条测试与 §3.7 行。 |
| 12 | **高** | R3-H3 / R2-F-10：空列表允许开启=静默总关闭+锁死写入，无确认；与平台“启用至少一个”先例冲突 | **实锤**。`reviewEnabled` 默认 true、`reviewNotice` 默认 errors（`config-schema.ts:155-159`）；空名单开启后自动复核不运行、无通知/债务，同时所有写被拒；`uuid-settings-subagent` 先例 enabled 且空 invalid。 | **采纳**：启用/保存要求已保存名单非空；空列表点开关回弹+alert+展开面板；模式开中清空/恢复默认需确认并原子 `[unset list,set mode off]`；运行时防御空/非法 deny-all + 诊断 `empty-list`/`config-invalid`。 |
| 13 | 中 | R3-H4：用户可见状态缺失；ReviewPage 只看 enabled；诊断原文；AREA_PLAIN 无 review | **实锤**。`shared/contract.ts:103` `ReviewViewPayload` 无 whitelist；`pages/Review.tsx:37` 只看 enabled；`models/diagnostics.ts:174,179`；`pages/Diagnostics.tsx:118-122` 原样 detail。 | **采纳**：`review.view` 增最小 `whitelist:{mode,count,reviewMode,lastSkip?}`；ReviewPage 四态/最近跳过；诊断 AREA_PLAIN + 白话映射；lastSkip 进程内不持久化；不在设置卡显示当前会话模型；不写会话消息。 |
| 14 | 中 | R3-H1：放 review 卡且置顶与 all 范围不匹配；hint 用 aux/memory/skill_manage 内部词 | **实锤**。`params.ts:118-128` review 卡 8 字段，reviewEnabled 第 5；`param-copy` 现有用户词「插件内辅助/当前会话（调试）」；v1 推荐置顶挤掉高频项。 | **采纳**：保留 7 卡；review 卡**末尾**独立子节「只允许指定模型自动整理（白名单模式）」；卡 hint 跨切面说明；白话范围句+「不影响：工作台/命令/待批确认/自动整理/合并」；不出现 aux/memory/skill_manage。 |
| 15 | 中 | R1-E6：多选整表 set 未绑定打开时 revision，并发编辑可被旧草稿覆盖 | **实锤**。`ui-settings/src/client/config-form.ts:129-148` revision；`settings-ops.ts:22` 无显式 revision；平台先例 `subagent-model-selection-card-controller.ts:240-251,326-330,336-348` 用 draftRevision/冲突/回读。 | **采纳**：独立 controller 打开面板捕获 draftRevision；保存/恢复默认带 revision；冲突保留草稿+现有文案；保存后回读 matchesHost；saveGeneration/catalogGeneration；保存中冻结；失败保留面板。 |
| 16 | 中 | R3-U1/U2/U3：面板草稿规则未写死；目录状态混用；控件/布局/a11y 未定义；折叠卸载 | **实锤**。`SettingsCard.tsx:39-68` 折叠卸载；`catalog types` groups 只含可用、failures 单列四种原因；现有无 checkbox/多选。 | **采纳**：v2 §5.2 锁死 7 条草稿规则+目录四态/失败/空/未知/failures 分组文案+面板 max-height/固定底栏/原生 checkbox/aria/Esc/焦点/390；chips 只读；不做搜索/全选/清空全部/硬上限/面板内 X；折叠有未保存草稿阻止。 |
| 17 | 中 | R3-M2：8 语不是“非空即可”；`i18n.test` 扫描所有中文 `t('…')` 字面量，要求 8 语非空、非 zh/ja 无中文、占位符一致 | **实锤**。`i18n.test.ts:41-66` 扫描 + `:68` 44 字段；新组件约 20–30 条文案×8 + 2 字段×8。 | **采纳**：v2 §6.4/§6.3 要求每条 UI 文案 8 语、无中文泄漏、占位符一致；组件文案放 client i18n catalog；2 字段 param-copy 8 语；测试锁定。 |
| 18 | 中 | R3-M3：同版发 host+UI；0.78 未在 rc5 重跑设置页/configForms/PTC/真实模型；三层验收；G0-2 失败不得降级手输；桌面不声称 | **实锤**。`audits/0.78.0/ISSUE-37-REPLY.md:35-36`、`knowledge` features.md:293,368。 | **采纳**：v2 §8 同版发 host+tools+UI（内部 Phase 1/2 仅顺序）；G0-7 先建 rc5 设置页基线；验收三层（fake 集成 / rc5 真机宿主 / 真实模型），mock 只证链路；G0-5 失败→host 路由备选或停下确认（不手输）；桌面未验。 |
| 19 | 低/中 | R1-E8：配置非法→fail-closed 缺落地定义；`=== true` 对 `"true"` 反而 fail-open；strict schema 可能使行加载失败 | **实锤/需验证**。`config-schema` Zod；liveConfigPort；`=== true` 仅布尔真；非法值在 schema 加载层面行为未测。 | **采纳**：v2 §3.1 `readWhitelistConfig`：undefined/false→off；true→on；其他→on+invalid；名单非数组/坏条目→invalid；on 且 invalid/空→deny-all+诊断；off 不因名单异常拒绝；G0-6 测 schema/行加载。 |
| 20 | 低 | R1-E7：`remote.models.catalog()` 返回 `RemoteResult<ModelCatalog>`；manifest 6 项不变 | **实锤**。`ui-model-selection/src/client/catalog.ts:57-69` 解包 `response.ok/value`；`types.ts:50-93` ModelCatalog；`verify-platform-contract.mjs:58,309-312,523` client manifest/inject 白名单；`remote.models` 非 manifest 包。 | **采纳**：v2 §5.2/§6.1 解包 `{ok,value}`、保持 manifest 6 项、opt-in 可选取服务；G0-5 真机验证；不改 client 平台 import（仍仅 ui-primitives/client）。 |
| 21 | 低 | R1-E10：ALS 已有生产先例，G0-4 风险可降级；R1-R2 均提醒 PTC/aux 不夸大 | **实锤**。`domain/skills/edit-round.ts:10-21`、`domain/review/service.ts:565-568`、`rows/skill-authoring.ts:225`、`platform/confirm.ts:95-103`；`aux-delivery.ts:35` 允许集不含 run_code。 | **采纳**：ALS 在 domain，ReviewService.run 绑定；仍保留 G0-4 真机/并发探针；删“PTC 内 aux”表述，PTC 只作为 foreground 嵌套写路径测。 |
| 22 | 低 | R1-E9：`request/header` 投递/载荷已源码可证 | **实锤但只证投递**：`session-store/src/index.ts:481-494` 投递；`agent-loop/tests/contract-regressions.spec.ts:659-662` 可监听；`:657-673` 仅变化时落盘。 | 采纳事实；因 #1，v2 不再以 request/header 作轮次来源；不新增 normalizer；G0-2 改为 assistant/message 真实 listener 行为验证。 |
| 23 | 低 | R2-F-11/F-12/F-13：诊断 detail 编码/截断/原因区分；去重次序；错误文案可行动 | **实锤/合理**。`InMemoryDiagnostics` 200 条上限；`modelToolErrorText` 拼接；`row-kit.ts:150-170`；模型可见 `Error: <reason>`（pre-execute 路径不同）。 | **采纳**：v2 §4 诊断结构化/截断/reason 细分（requires-aux/model-unknown/empty-list/config-invalid/not-allowed/no-pinned）；normalize 保序去重；deny reason 含 provider/model/设置路径；不把名单写进会话消息。 |
| 24 | 低 | R3-low：边界文案/`PROTECTED` 可行动/读取工具写遥测/子代理/job/手动 review/弱模型在名单内仍可写 | **实锤**：`tool-evidence.ts` 写 usage/evidence；`memory.ts:221` job-child；`domain/merge/service.ts:482` session actor；`aux-delivery` allow set。 | **采纳**：v2 §1.2/§1.3/§3.6 明确只读工具仍可能写遥测（非内容修改）、job child 只读、子代理按自身模型、手动 review/learn 可跑但弱写被拒、名单内模型可写、curator/merge/工作台/命令不拦；`docs/errors.md`/`tools.md` 补 reason 与边界。 |

**高严重度结论**：合并去重后共 8 项高（#1、#4、#5、#6、#7、#8、#11、#12；对应 R1-E1、R2-F-01/F-03/F-04/F-05/F-06/F-07/F-08、R3-H2/H3），均已确认实锤并全部采纳；无高严重度项被拒绝。

## 3. 主会话回查记录（关键事实）

- `request/header` 只在 initial/resume/change/series 落盘：`core/agent-loop/src/agent.ts:125,657-673`；`core/agent-loop/tests/request-reconstruction.spec.ts:96-133`；`core/session/src/types.ts:386-395`。**确认 R1-E1/R2-F-01**。
- `assistant/message` 每步结算后、工具批次前追加；`message.source={kind:'model',provider,model,...}`：`agent.ts:549-575`；`core/llm/llm/src/message.ts:192-195`、`createAssistantMessage`；`rows/review.ts:171-229` 已消费 `assistant-message`（需把 route 累计提到 `sessionAudited` 早退前）。**确认 v2 #1 方案可行（源码级；真机探针 G0-2 保留）**。
- `sessionProjections.getProjections(session,['modelSelection'])` 公开同步；`modelSelection` 由 agent-loop 注册、`lastUsed` 由 `request/header` 更新：`session-projection/src/index.ts:561-579`、`agent-loop/src/index.ts:218`、`model-selection.ts:73-91`；`Session.requestHeader()` 存在：`core/session/src/session.ts:189`。**确认 R2-F-02 / R1-E3**。
- `tools/pre-execute` waterfall、deny 形状、早于 approval/confirm/body：`core/tools/src/events.ts:18`、`contracts.ts:473-485`、`pipeline.ts:312-340`；**确认 R2-F-03**。
- 分层约束与 RAW_EVENTS：`verify-structure.mjs:72-83`、`verify-platform-contract.mjs:537,583`；**确认 R2-F-04/F-05**。
- 预算：本机 `verify-budget --json`：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、total 44288/50000、maxFile 598/600（vault）、fn.ge80 29/30；`review-aux.ts` L45-142=98；`SettingsPage.tsx` L12-82≈80。**确认 R2-F-06/F-07**。
- G06 冻结：`verify-parity.mjs:65,152,169,234,514,540,623-640,659-661`；`commands.test.ts:201,208,231`、`routes.test.ts:186-188`；`settings-save.test.ts:10-15`；`config-schema.test.ts:156-192`；`i18n.test.ts:41-68`。**确认 R2-F-08/R3-M1/M2**。
- 平台 UI 模型目录与对象数组先例：`ui-model-selection/src/client/catalog.ts:48-76`、`index.ts:109`；`api/settings-controller/src/types.ts:50-93`；`ui-settings-subagent/src/client/subagent-model-selection-card-controller.ts`（R2 引用）；**确认 R2-F-10；G0-5/G0-6 真机验证仍保留**。
- ALS 先例：`domain/skills/edit-round.ts:10-21`、`domain/review/service.ts:565-568`、`rows/skill-authoring.ts:225`；**确认 R1-E10；G0-4 保留**。

## 4. 采纳/拒绝与偏离说明

### 4.1 全部采纳

R1 E1–E10、R2 F-01–F-13、R3 H1–H5/U1–U4/M1–M4 的实质修正均采纳，分别落入 v2 §3.1–3.7、§4、§5、§6、§8；高严重度无拒绝。

### 4.2 对评审建议的局部取舍/偏离（说明理由）

1. **轮次路由只用 `assistant/message.message.source`（R1 方案）而非 R2 的“投影 seed + request/header 更新 + assistant 记 used”**：`message.source` 直接给出每步实际请求模型（`agent.ts:549-575`），天然覆盖稳态轮（无 header）与轮内混合（每步一条），且无需扩 normalizer/`request/header`；比 seed+header 更简单、更不易错。R2 的投影 `lastUsed` 用于**工具调用直接门禁**（其原始建议 F-02），两者结合；v2 G0-2 验证真实 listener 行为。
2. **直接调用路由以投影 lastUsed 为主、`session.requestHeader()` 为同源备选（R1 E3 + R2 F-02）**：二者都是最新已记录请求模型，非 `current()`；fallback 不影响 fail-closed（都取不到才拒），提升在 `sessionProjections` 不可用时的韧性。R2 写“读不到=undefined→拒绝”；v2 在两者都取不到时才 undefined。
3. **不自动改 `reviewMode`（R2 F-09/R3 H5 选项）**：采用“阻止开启 + 提示先改插件内辅助；模式开时改 inject 被阻止；手工 inject 显示实际值 + 警告 + 一键改插件内辅助”。不自动跨字段写，避免 I1/草稿/恢复默认问题。
4. **空列表：阻止开启（R3 H3/R2 F-10）**：而非 v1 的允许开启+警告；平台 `ui-settings-subagent` 先例同向；运行时空/非法仍 fail-closed 作为配置侧防御。
5. **多选面板不做搜索（R2 F-10 建议可省，R3 U3 为可选）**：MVP 砍搜索/筛选/全选/清空全部/硬上限；模型目录通常短；如后续目录变长，按平台搜索规则另加（需 8 语与测试）。保留分组、原生 checkbox、已选摘要、刷新、取消/保存、字段级恢复默认。
6. **不采用 domain 写层第二层门禁（R2 方案 D）**：按“不双轨”原则只做 `tools/pre-execute` 一层；`MemoryService.write`/`SkillWriteService.execute` 不拦（工作台/命令/curator/迁移会经它们，merge 用 session actor）；手动命令的模型写经工具仍被 pre-execute 拦；`--deep`/`learn` 的 subagent job 走不走工具待 G0-8 确认（若直接 domain 写，评估是否需门或明确边界，不默认加第二层）。
7. **无新 error code（R1/R2/R3 同意）**：`PROTECTED` + `reason=model-whitelist` + `info`（pre-execute deny 文本按平台 `Error: <reason>` 格式）；不扩 ERROR_CODES/8 语错误目录。
8. **子代理/子会话**：按各自会话实际模型判定；job 子会话已有只读；`merge` 不管；curator 不纳入；手动 review/learn 可运行但弱模型写被拒（R3 §5）。不把“前台”窄化为仅主会话；行为写进文档与 G0-8。
9. **review 行作为唯一行**：接受“review 行缺席→功能静默关闭”的边界（R2 F-10 备注）；不新增独立 row/card（除成本外也保持 12/8 装载行与 7 卡）。
10. **不扩大 `SettingsField` 的 draft union（R2 F-10）**：独立 `ModelWhitelistField`+controller；`PARAM_CARDS` 保留字段元数据满足 `config-schema.test` keys==volatile paths。

### 4.3 评审中未接受为“事实”的内容

- R3 §7 将 `session/event` 投递 `request/header` 列为未验证；R1 以源码证明可投递，我们回查确认（`session-store/src/index.ts:481-494`、平台测试）；但 **E1（只在变更时落盘）** 同时成立，所以 v2 不依赖它。此点作为“已证事实/方案弃用”记录，不构成对 R3 的否定。
- R2 F-10 提到的“enabled+空列表平台先例”与 R3 H3 推荐阻止开启一致；v2 采纳，不算未决。
- R3 U4「子代理/自动整理边界」按 v2 §1.3/§3.6 定稿；不写“弱模型完全不能改”的全称句；文档用「不在名单里的模型不能直接改技能或记忆」与具体范围句。

## 5. 仍然成立 / 做得好的方面（评审共识）

- 按轮次实际模型（拒绝只用 `current()`/会话创建模型）的语义正确；精确 `{provider,model}`、忽略 reasoningEffort、对象数组、不存展示名。
- pinned aux 必要、方向正确；写前 fail-closed、I4/I7 原则正确；`PROTECTED`+reason 复用合理。
- 配置放 review 行、仅两字段、默认关闭、不新增 row/卡/路由/命令/error code/平台改动，与现有 7 卡/12/8 行/门禁相容。
- all 范围（自动复核 + `memory`/`skill_manage` 写；只读保留；工作台/命令/curator/merge 排除）自洽；merge 不纳入符合用户要求。
- 诊断落 host、不注入会话、不写用户内容；预算/门禁敬畏与“超限停下走 DCR”原则正确。
- 三位评审均认为 v1 的未验证项列举诚实；G0-2/G0-3 等经回查已有平台先例可缩小，G0-1/G0-4/G0-5 为真实探针。

## 6. v2 变更清单（对照 v1）

1. 轮次模型：request/header 集合 → `assistant/message.message.source` 累计（无条件、早于 sessionAudited；`started` 标记；P=最后 assistant 路由）；删除 header normalizer 扩展。
2. 删除 `evolutionModelPolicy` 服务/tracker/`lastRequestModel`/runtime 监听/current 回退；直接工具门改读 `sessionProjections.lastUsed`（备选 `session.requestHeader().config`）；aux pinned 优先（domain ALS）。
3. 写门从 per-row execute 改 `tools/pre-execute`（platform/model-policy）；domain 纯策略+ALS；分层与依赖图；`ReviewService.run` 绑定 pinned；rows 只改 review。
4. aux-only：不自动写 reviewMode；阻止/提示/一键改；运行时 `=== 'inject'`；`turnEnd` 前后复检；旧 aux/无 pinned/pinned 越权执行前 live 复检。
5. 空列表：阻止开启；清空/恢复默认确认原子关模式；运行时防御 deny-all。
6. UI：review 卡末尾独立子节；白话（无内部词）；独立 ModelWhitelistField+controller（草稿/目录状态/冻结/折叠保护/revision/回读/代际/未知保留）；chips 只读；不搜索/全选/硬上限；目录状态细分；390/a11y/8 语。
7. 用户可见状态：`review.view.whitelist` + ReviewPage 四态 + 诊断白话；不显示当前会话模型；不写会话消息。
8. 预算：精确 rows/platform/domain/shared/client 账；迁 helper；≤100/≤80/≤200 约束；不偷改 LIMITS。
9. G06：显式 DCR/基线 +2/101/46/362/sha/G06 261；文档/测试全量计数；freeze 新文件/重基线；assets 不动。
10. 阶段：G0-1..G0-8 更新（投影/assistant/PreExecute/ALS/remote.models/configForms/rc5 设置页基线/deep-learn）；同版发 host+UI；三层验收；MVP 砍项明确。
11. 诊断：reason 细分/安全编码/截断/可行动错误文案；边界文档（只读工具遥测、job child、子代理自身模型、手动 review、弱模型写入仅名单内）。
12. 替代方案表按评审更新（C 采用；D/E 等理由；不自动改 reviewMode/不 panic deny-all/不搜索）。

## 7. v2 仍待用户确认/Phase 0 验证（不阻塞设计归档）

- 产品取舍确认：① 空列表阻止开启（vs 确认后全部拒绝）；② 不做搜索（MVP）；③ 不自动把运行位置改为「插件内辅助」而是阻止+提示；④ 白名单模式与 review 行绑定（review 行缺席即关闭）；⑤ 读取工具仍写 usage/read-evidence 遥测、不视为修改内容。若用户要不同取舍，另行修订（不影响主体架构）。
- Phase 0：G0-1 真实 `sessionProjections` 读取；G0-2 assistant/message source 与轮次/重试/子代理/PTC；G0-3 root `tools/pre-execute` 覆盖/顺序/deny 文本；G0-4 ALS 绑定/并发；G0-5 家族 client opt-in `remote.models` + RemoteResult；G0-6 对象数组 configForms；G0-7 rc5 设置页/configForms 基线；G0-8 deep/learn/merge 写入路径与模型归属。
- 真实模型强/弱轮次、桌面端、8 语母语质量、390/800 布局、暗色、发布验收均未验证，不声称通过。

## 8. 归档与状态

- 本文件与 v2 设计、三份评审报告、v1 冻结稿同目录；仅审计文档改动，无实现代码、无产品/发布变更。
- 产物：
  - `MODEL-WHITELIST-DESIGN.v1.md`（评审冻结稿）
  - `MODEL-WHITELIST-DESIGN.md`（v2）
  - `reviews/round-1/R1-protocol.md`、`R2-architecture.md`、`R3-product.md`
  - `REVIEW-ROUND-1.md`（本文件）
- 下一步（若用户确认实施）：按 v2 §8 Phase 0 起探针，逐项门槛通过再进入实现；本任务到此为设计+评审闭环。
