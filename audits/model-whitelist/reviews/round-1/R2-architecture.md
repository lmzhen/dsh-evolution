# R2 — 架构 / 代码经济性 / 替代方案评审（模型白名单设计 v1）

## 0. 冻结基线与评审边界

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v1.md`，SHA256 `3cf7dd262ac40888a15689363b41b33b9b3751beec294d5c04a3e78ee1a3024e`（与派发值一致，已核对）。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `1f906523c`；工作树仅 `?? audits/model-whitelist/`。
- 平台干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 只读评审：未改仓库、未写实现、未起宿主/浏览器、未安装。仅运行只读 `node packages/scripts/verify-budget.mjs --root . --typescript <rc5 typescript> --json` 复核数字；G05/G06/G01 未整套执行，门禁结论来自脚本与源码静态阅读。
- **结论：`adopt with changes`**。核心语义（按轮次实际模型判定、强轮触发/弱轮不触发、pinned aux、写门禁、all 范围、默认关闭）成立且有平台公开接缝可实现；但 v1 的**轮次模型捕获有 P0 逻辑错误**、**门禁/追踪落点跨层且重复造轮子**、**预算与 G05/G06 账未算清**、**UI 未对照平台同型实现**。不建议按 v1 原文开工；按 §6 的方案与 §7 的必须修清单收敛后可进入 Phase 0。

## 1. 结论摘要（先看这 10 条）

1. **P0 — 「轮内 `request/header` 集合」不能作为每轮模型来源。** `ReactLoopAgent.requestHeaderLogged` 是 Agent 实例生命周期内只置一次的字段（`core/agent-loop/src/agent.ts:125`、`:657-673`）；`request/header` 只在首次请求（`initial`/`resume`）、header 变化（`change`）、或 `startsSeries` 时追加，**稳态同模型的第 2 轮起该轮内可能 0 个 `request/header`**。v1 §3.3「取该轮 `request/header` 模型集合：为空 → `model-unknown` → 跳过」会让自动复核在会话首轮后停摆。必须用平台已有的 `modelSelection.lastUsed` 作为基线/当前路由，轮内 header 只作变更；或直接用 `lastUsed` 判定（见 §3 F-01）。
2. **无需自建 tracker / `evolutionModelPolicy` 服务 / 新监听器。** 平台已把最近一次请求模型投影为 `modelSelection.lastUsed`（`core/agent/src/model-selection.ts:73-91`，wire view `{lastUsed,next}`；由 `agent-loop/src/index.ts:218` 注册），插件经公开 `sessionProjections.getProjections(session, ['modelSelection']).values.modelSelection` 即可按 Session 读取（`session/session-projection/src/index.ts:561-579`）。工具门禁在调用时读它；HMR/重启后投影从会话日志折叠，不再有「重启后 lastRequestModel 丢失直到下个 header」的问题。v1 §3.4 的 tracker、service、晚 provide、测试回退、`fail-closed` 与「服务缺失回退 `current()`」的矛盾全部可以删掉。
3. **写门禁的更好落点是平台公开 `tools/pre-execute` waterfall，而不是在 `memory`/`skill_manage` 各自 `execute` 里加分支。** `exec` 带 `name`、已解析且冻结的 `arguments`、`agent`、`callId`/`rootCallId`（`core/tools/src/contracts.ts:249-330`）；返回 `{kind:'deny', reason, info?}` 在 approval/confirm/工具体之前短路（`core/tools/src/pipeline.ts:312-340`；`contracts.ts:481-485`）；root 监听覆盖 native、PTC 子调用、aux 的 `tools.execute`（`core/agent-loop/tests/interception.spec.ts:713-737`、`core/tools/tests/scoped.spec.ts:286-302`、`core/tool-registry-ptc/tests/ptc.spec.ts:1730-1745`）。一个 platform adapter 覆盖两个工具，`rows/memory.ts`、`rows/skill-authoring.ts`、`rows/runtime.ts` 零改动。
4. **分层违例（R01）。** `verify-structure.mjs:72-83` 的矩阵：`platform -> platform+shared+kernel`（**不能 import domain**），`domain -> domain+shared+kernel+diagnosis`（**不能 import platform**）。v1「纯 matcher/tracker 放 `domain/model-whitelist/`」+「`platform/model-policy.ts` 事件/config adapter」+「domain 服务调用 `platform/model-context.ts` 的 ALS」在现有矩阵下不成立。必须在「domain 纯策略+ALS（已有先例）」或「platform 纯策略+adapter」中选一侧，由 `rows/` 合法接线（§5 F-04）。
5. **G05 的 `RAW_EVENTS` 会把 v1 的 runtime 监听写成红。** `verify-platform-contract.mjs:537` 把 `'session/event'` 列入 raw vocabulary，只有导出 `normalizeToolEvent`/`ToolDispatchNormalizer` 的单文件 `platform/tool-events.ts` 豁免（`:539-541`、`:583`）。v1 §3.4「runtime 行 `ctx.on('session/event', ...)`」会触发 `RAW_EVENT_READER`；必须走 `attachToolEvents`（`platform/tool-events.ts:363-403`）或扩展 `normalizeSessionFeedEvent`（`:407-421`）把 `request/header` 纳入唯一 normalizer。
6. **行预算按 v1 原文会超。** `src.rows` 1492/1500，非空行余 8。迁走 `messageTextChars`（16 非空行，`rows/review.ts:54-69`）+ `emptyTurn`（3 行，`:71-73`）只腾 **19** 行，总余量 27；v1 要改 review/runtime/memory/skill-authoring 四个 rows 文件（tracker 注册、两个工具门禁、import、门禁分支），估 +30~45 非空行，**净超 3~18 行**。改为「projection + pre-execute/domain gate + 仅 review 行捕获」后，rows 只改 review.ts（+16~22 行），1489~1495，**可落在 1500 内**。`src.platform` 余 109 也紧：pre-execute adapter + config/projection 读取 + review-aux 小改约 60~85 行可容纳，但「domain+platform 两份 matcher」或新 listener 文件会把它推爆。
7. **`createReviewPorts` 只有 2 行余量。** 它是非 apply、非 rows 的函数，AST 行数 **98/100**（`platform/review-aux.ts:45-142`；预算输出 `fn.ge80` 98、`fn.over100` 0）。v1 §6.1 只写「`review-aux.ts` 小改」；加第 4 参 + 分支/注释超过 100 行即 `FN_OVER_100`。最小改法可控制在 1 行内（`const modelSelection = selection ?? agent.model?.current?.()`，并改签名与调用点），但设计必须把它列为硬约束或预先抽 helper。
8. **G06 账不止「44→46 E3 copy」。** `verify-parity.mjs:65` 的 `C2_PARAMS` 是 **99 条闭集**；`:536` 对任何不在 `C2_PARAMS` 的 `PARAM_CATALOG` 行报 `C2.params.extra`，`:537` 硬断言 99 行，`:540` 硬断言 `E1 14/E2 39/E3 44/E4 2`，`:626` 的 `e3Ids` 取自 `C2_PARAMS`（不是 `PARAM_CATALOG`），`:659-662` 硬断言 `f('` 出现 **44** 次、7 卡。新增两行必须同步：`C2_PARAMS`（+2 个 `review.modelWhitelistMode:E3`、`review.modelWhitelist:E3`）、99→101、tier E3 44→46、`e3Count` 44→46、`e3Ids` 覆盖、G06 计数 259→261。v1 未列这些；见 §4 F-08。
9. **`settings-save.test` 的计数写错。** v1 §6.2 写「27 number/10 switch/7 select + 1 modelList」；新增 `modelWhitelistMode` 是 **switch**，应为 **27 number / 11 switch / 7 select / 1 modelList = 46**（`tests/client/settings-save.test.ts:10-15` 当前 27/10/7、44 字段）。`config-schema.test.ts:156-192` 还强制 `PARAM_CARDS[].fields` 的 key 集合与 `volatilePaths(schema)` **逐项相等**、默认值与 `E3_DEFAULTS` 相等：两个字段必须进入 `PARAM_CARDS`（`f(...)` 元数据），不能用「卡外独立区」绕过元数据/测试。
10. **UI 有现成交互对照物，不应自创。** 平台 rc5 的 `packages/client/ui-settings-subagent` 已交付同型「开关 + 精确 route allowlist + 目录多选 + saved-but-unavailable + draft/取消/保存 + revision 冲突 + 保存后回读校验 + adapter/settings 失效刷新 + 连接重置」实现：`subagent-model-selection-card-controller.ts:84-126,217-221,319-355,377-393`、`SubagentModelSelectionFields.tsx:82-118`、`locales.ts:58-63`；配置层先例 `z.array(AllowedModelRouteSchema).default([]).volatile()` 且「enabled 且空 → 拒绝/抛错」（`tool-subagent/src/model-selection-settings.ts:34-39,52-60`），`configForms.mutate` 对对象数组已有测试（`ui-settings/tests/config-form.client.spec.ts:192`）。v1 说「Settings 页当前没有模型选择器/复选组件」只在**家族 bundle 内**成立；按用户「有对照物先读平台实现」的要求，v1 §2.3/§5 应重写为对齐该先例，并据此调整空列表语义、冲突处理与控件拆分（§5 F-10）。

## 2. 逐条核对（v1 claim → 源码事实 → 判定）

| # | v1 说法 | 源码事实 | 判定 |
|---|---|---|---|
| 1 | §3.3 按该轮 `request/header` 集合判定；为空=model-unknown | `ReactLoopAgent.requestHeaderLogged` 只在 `agent.ts:125` 初始化、`:664` 置 true（全文无重置）；`:657-673` 只在首次/`change`/`series` 追加；`:689` 更新 surface generation；`startsRequestSeries` 仅 goal driver/测试设置（全仓 grep） | **不成立（P0）**：稳态同模型轮次无 header；且「仅轮内 header」会漏掉变模型前用旧路由的步骤。需 `lastUsed` 基线 + assistant 消息证据（F-01） |
| 2 | §3.3 必须扩展 review listener 捕获原始 `request/header`，否则失败 | `request/header` 是 SessionEvent，随 `session/event` 发布（`agent.ts:659-672`；`session-store/src/index.ts:477-493` 对每次 append 发布）；`normalizeSessionFeedEvent` 当前不映射它（`platform/tool-events.ts:407-421`） | **成立但可更干净**：把 `request-header` 加入唯一 normalizer 的 kind 映射；仍需每轮证据修正 F-01 |
| 3 | §3.4 需要 tracker `lastRequestModel`（跨轮、按会话） | 平台 `modelSelectionProjectionDefinition` 已维护 `lastUsed`（`model-selection.ts:73-91`），公开 `sessionProjections.getProjections` 可读（`session-projection/src/index.ts:561-579`）；`agent.model.current()` = `pending ?? lastUsed ?? options`（`:106-121`） | **可删除**：直接用投影 `lastUsed`，不建 tracker/服务/监听器；阶段 0 验证一次即可 |
| 4 | §3.4 工具门禁读 tracker；服务缺失回退 `current()`；无记录返回 undefined | 同上；`safeGet` 取服务缺失视为 absent（`rows/row-kit.ts:66-69`） | **自相矛盾（高）**：缺服务回退 `current()` 是 fail-open，与 I5/§3.7 的 fail-closed 冲突；删除回退 |
| 5 | §3.5 在 memory/skill_manage execute 开头加门禁 | 两个 `execute` 在 `rows/memory.ts:207-229`、`rows/skill-authoring.ts:214-240`；平台有公开 `tools/pre-execute`（`core/tools/src/events.ts:18`；`contracts.ts:249-330,481-485`；`pipeline.ts:312-340`） | **可更简/更稳**：pre-execute 一处拦截 native+PTC+aux，早于 approval/confirm/body；rows 零改动（F-03） |
| 6 | §3.6 ALS 放 `platform/model-context.ts`，domain 服务读它；domain 放 matcher | 矩阵 `platform` 不可 import `domain`、`domain` 不可 import `platform`（`verify-structure.mjs:72-83`）；ALS 已有先例在 domain：`domain/skills/edit-round.ts:10-21`，绑定在 `domain/review/service.ts:565-568`；`platform/confirm.ts:95-103` 也已有 ALS；`skill-authoring.ts:225` 已用 `currentEditRound()` | **分层不成立（高）**：需二选一（§5），并复用已有 ambient context 而不是再造第三套 |
| 7 | §3.4 runtime 行注册 `ctx.on('session/event')` | G05 `RAW_EVENTS` 含 `'session/event'`，仅 `platform/tool-events.ts` 豁免（`verify-platform-contract.mjs:537-541,583`） | **会触 G05（高）**：改用 `attachToolEvents` 或 normalizer 内映射；删除「runtime 行自带 listener」 |
| 8 | §3.1 对象数组写回未验证（G0-3 待验） | 平台先例：`allowedModels: z.array(AllowedModelRouteSchema).default([]).volatile()`（`tool-subagent/src/model-selection-settings.ts:36`）；`configForms.mutate` 写对象数组（`ui-settings/tests/config-form.client.spec.ts:192`）；client `ConfigFormLike.mutate(ops, revision)`（`platform/context.ts:40-44`） | **过度担忧**：对象数组已由平台同型字段端到端验证；只需验证家族 review 行集成；字符串编码不必保留为备选 |
| 9 | §2.3/§5 设置页无模型选择器，需自研 `modelList` 扩展 | 平台 `ui-settings-subagent` 已有 allowlist 多选 controller/UI；`remote.models.catalog()` 在平台是 **required** inject（`ui-settings-subagent/src/client/index.ts:53`），返回 `{ok,value:{groups,failures}}`（`:383-391`） | **仅家族内成立**：按对照物重写控件与语义；G0-2 可更早用平台先例缩小到「可选注入是否可用」一个探针 |
| 10 | §3.3 `reviewMode !== 'aux'` 即跳过 | 服务解析：`modeRaw === 'inject' ? 'inject' : 'aux'`（`domain/review/service.ts:66-67`）；缺失/非法都按 aux | **小偏差（中）**：门禁应按服务同口径只跳过 `inject`，否则手改非法值时诊断/行为与运行模式不一致 |
| 11 | §7 备选 E：平台无按模型过滤公开 seam | 隐藏/摘除工具确无公开 seam；但**执行前拒绝**有 `tools/pre-execute` | **结论对、论证漏**：E 拒的是「隐藏」，未评估「pre-execute 门禁」；应新增对照方案 |
| 12 | §3.5 只读 action 含 `inspect/list/review` | v1.0 `SKILL_ACTIONS` 14 项含 `inspect`（`domain/skills/skill-write-service.ts:51`）；只读分支 `list/review/inspect`（`:231-249`）；`feedback`（写元数据）与 `extract`（写）走写分支；`restage` 排除只读项（`:309`） | **成立**（`rows/skill-authoring.ts:3` 注释「13 actions」是旧注释，不计入） |
| 13 | §3.2 字段放 review 行；`review` 在全部安装形态存在 | `EXPECTED_INSTALL`：review `['all','host']`，memory `['all','host']`，skill-authoring `['all']`（`verify-platform-contract.mjs:70`）；`rows/review.ts:33` 导出 reviewConfig；`rows/runtime.ts:68-73` 提供 `evolution` | **成立**；但注意 review 行缺席/配置不可读时门禁配置也读不到 → 功能静默关闭（边界需写清；单行测试需 fake policy） |
| 14 | §6.1 迁 helper 腾 rows 可行 | 预算实跑：rows 1492/1500；`messageTextChars` 16 非空行 + `emptyTurn` 3 = 19；review.ts 非空 227、runtime 147、memory 267、skill-authoring 289 | **部分成立**：只够支撑精简后的 review 行改动，不够 v1 四文件改动（F-06） |
| 15 | §6.1 预算估计 | `src.platform` 3891/4000（余109）、`src.shared` 2659/2712（余53）、`src.client` 8192/10000（余1808）、`src.maxFile` 598/600、`fn.ge80` 29/30、`fn.over100` 0、`applyRowMax` 160/200、`tests.lines` 23398/55000、`tests.specs` 136/450、`tests.maxSpec` 922/1000、`gates.rows` 12/12、`scripts.files` 29/30、`src.total` 44288/50000 | 数字基本正确；但漏 `createReviewPorts` 98/100、`SettingsPage` 80（再增 20 行到 100 即违例）、`fn.ge80` 仅 1 余量（新组件任何函数 ≥80 即占满 30，第二个即红） |
| 16 | §6.2 需同步计数 | `config-schema.test.ts:156-192`（44→46、card keys==volatile paths、E3_DEFAULTS）、`settings-save.test.ts:10-15`（44、27/10/7）、`i18n.test.ts:68-69`（44）、`commands.test.ts:201-233`（99、`共 99 项参数`）、`routes.test.ts:186-188`（99）、`verify-parity.mjs:65,514-540,623-662` | **漏项**：C2_PARAMS、tier、e3Ids、e3Count、G06 259/95；`settings-save` switch 10→**11**；`docs/commands.md`、`docs/developer/development.md` 未列 |
| 17 | §6.2 freeze/ledgers 重基线 | `check-freeze.mjs:9-37` 只核对 `scope.files` 哈希，`allowedPaths.paths` 为空；`check-assets.mjs` 核对 31 个 model-facing 资产符号（0.70.1 基线）；`verify-mutations` 25 anchors | **方向对但需写清**：新文件不在 scope（不会红但也不受保护）；重基线是发布时动作，须列新增/变更文件清单并审 diff；不得改 `MEMORY_TOOL_DESCRIPTION` 等资产符号（否则 `check-assets` 红）；模型可见拒绝文案走 reason 文本，不新增资产符号 |
| 18 | §4/§5 诊断与错误码 | `buildDiagnostics` 只统计 `deps.diagnostics.snapshot().length`（`platform/routes.ts:202`）；`buildDoctorReport` 把 snapshot 映射进 `diagnostics`（`:205-217`）；`InMemoryDiagnostics` 有 200 条上限与去重（`domain/policy/ports.ts:33-56`）；`PROTECTED` 已存在，`modelToolErrorText` 拼接 params（`rows/row-kit.ts:157-167`） | 诊断落 host 合理；**若改 pre-execute**：deny 的模型可见文本是 `Error: <reason>` 且 `info{name,code,reason?}`（`contracts.ts:375-381`、`pipeline.ts:330-338`），不是 `[PROTECTED] ...` 格式；文档/测试按此写；`reason` 被说明为 durable-only detail，模型可见的是 `reason` 文本本身 |
| 19 | §3.8/I6 all 范围外：curator/merge/工作台/命令/手动 | 模型 actor 判定已有 `isModelActor`（`domain/policy/read-ledger.ts:14-34`）；memory/skill tool 写 actor=`{type:'session'|'agent'}` + origin foreground/subagent/background_review（`rows/memory.ts:223-227`、`rows/skill-authoring.ts:219-220`）；curator 用 `{type:'system'}`（`domain/curator/service.ts:343`）；**merge 用 `{type:'session'}`**（`domain/merge/service.ts:482`、`merge/commands.ts:201`） | 边界与 I6 可成立；但若做 domain 写层门禁，**不能按 `isModelActor` 泛化到 merge**（merge 自己用 session actor，且用户明确不管）；只放在 MemoryService/SkillWriteService 才是安全范围。手动 deep review/learn 是 subagent job（`jobs/session-job.ts:15-23` actor human, origin cli），其子会话模型/写入路径未跟踪，见未验证项 |
| 20 | §6.3 真机/测试矩阵 | `tests.maxSpec` 922/1000（`platform/skill-provider.test.ts`）；`tests.specs` 136/450 | 测试预算够；新增 spec 单文件保持 <1000；`ge80` 余 1 意味着任何新组件/新 controller 函数 ≥80 行就吃掉最后余量（可以有一个，不能有两个） |

## 3. 关键发现（按严重度）

### 高（必须改，否则语义/门禁/预算不成立）

**F-01（P0，语义）轮次模型捕获在稳态轮次为空，且会漏掉变模型前的步骤。**
- 证据：`core/agent-loop/src/agent.ts:125`（`requestHeaderLogged=false` 实例字段）、`:606-611`、`:657-673`（仅 `!requestHeaderLogged` / header 不等 / `startsRequestSeries` 时 append）、`:664`（置 true 后不再重置）；`startsRequestSeries` 只在 `goal-round-driver/src/index.ts:451` 与测试中设置（全仓 grep），普通会话不设置。`modelSelection` 投影只在 `request/header` 上更新 `lastUsed`（`core/agent/src/model-selection.ts:82-86`），`request/context` 也只在变化时追加（`agent.ts:699-704`）。
- 反例：会话第 1 轮 strong（`initial` header）→ 第 2 轮仍 strong、同 header、无 compaction/series：该轮 `request/header` 事件数为 0。v1 §3.3 判 `model-unknown` 并跳过；之后每轮同样跳过，直到用户换模型或 compaction。自动复核在大多数正常会话里只跑第一轮——核心目标失效。
- 反例 2：轮内 step1 用 strong（基线，无 header）→ step2 切 weak（`change` weak）：轮内 header 集合只有 weak，按 v1 也是 skip（结论凑巧对），但若反过来 weak→strong，轮内集合只有 strong → v1 会触发，而该轮 step1 实际是 weak；I2「该轮出现过的所有路由都在白名单」被破坏。
- 最小修正（二选一，推荐 A）：
  - **A（推荐，配合投影）**：`TurnAccumulator` 保存 `currentRoute` + `usedRoutes`。`turn/start` 时由 `sessionProjections.getProjections(session, ['modelSelection']).values.modelSelection?.lastUsed` 取基线 `currentRoute`；`request/header` 时更新 `currentRoute` 并加入 `usedRoutes`；`assistant/message` 时把 `currentRoute` 加入 `usedRoutes`（一条 assistant 消息对应一次已完成的请求）；`turn/end` 时 `usedRoutes` 为空 → `model-unknown` 跳过，否则要求全部在白名单；pinned = 最后 `currentRoute`（若它不在白名单则本就不可能触发）。这样稳态轮用 `lastUsed`、换模型首轮不会把旧模型带入、轮内切模型能识别混合。注意 `turn/start` 读投影是同步的（投影按日志惰性折叠，`session-projection/src/index.ts:547-579`）。
  - **B（更简，弱化混合检测）**：`turn/end` 直接读投影 `lastUsed` 判定/定 pinned；放弃「轮内出现过的所有路由」的混合轮检测（只保证「该轮最后一次请求模型」）。实现最小，但弱→强同轮中段切换会被放行。需用户接受语义收窄。
  - 不推荐 C：仅轮内 header 集合（v1 现状）。
- 另外：`usedRoutes`/路由捕获必须**无条件**进行（不依赖白名单模式是否开启、不依赖 `sessionAudited`），否则轮中开启模式/`sessionScoped` 会话会丢基线。若用投影则在 `deliver` 之前同步读取（`deliver` 第一次 `await` 前），不要等 `review.turnEnd` 之后 —— 否则下一轮 header 可能已到，`lastUsed` 会提前变成下一轮模型。

**F-02（P1，重复身份/可删代码）自建 tracker 与平台投影重复。**
- 证据：同 F-01；`sessionProjections.getProjections`（`packages/session/session-projection/src/index.ts:561-579`）公开、按 Session、返回 `values.modelSelection`（wire `{lastUsed,next}`）；`agent-loop/src/index.ts:218` 注册该投影；`agent.model.current()` 是 `pending ?? lastUsed ?? options`（`model-selection.ts:106-121`）。
- 结论：v1 §3.4 的 `evolutionModelPolicy` 服务、`lastRequestModel` Map、runtime 行 listener、重启清空/fail-closed 回退、测试 fake tracker 全部不需要。工具调用时的「本次调用所属模型」= `getProjections(agent.session, ['modelSelection']).values.modelSelection?.lastUsed`；aux 工具调用由 ALS 的 pinned P 优先。读取失败/字段缺失 → undefined → 白名单开时拒绝（fail-closed）。`pending` 不参与，满足 I3。
- 风险/验证：`sessionProjections` 是平台服务名，需 Phase 0 在真机确认 `safeGet(ctx)('sessionProjections')` 可取、`getProjections(agent.session,['modelSelection'])` 对运行中/子代理/aux 父 agent 返回预期值；取不到时 fail-closed。该依赖不违反 G05（服务运行时读取，不是 platform import；不新增 raw event 词）。

**F-03（P1，落点/经济性）写门禁放 `tools/pre-execute` 比逐工具 execute 更简、更全、更早。**
- 证据：`tools/src/events.ts:18`（公开 waterfall，文档明确「native-plugin permission pattern」）、`contracts.ts:249-330`（`exec.name/arguments/agent/callId/rootCallId`，arguments 是 parsed & frozen）、`contracts.ts:481-485`（`deny` 带 `reason` 与 `info`）、`pipeline.ts:312-340`（pre-execute 先于 ask/approval/guards/dispatch；deny 生成 `Error: ${reason}` 结果与 `info`）、`agent-loop/tests/interception.spec.ts:713-737`（root `ctx.on('tools/pre-execute')` 拦截 agent 调用，工具体不执行）、`tools/tests/scoped.spec.ts:286-302`、`ptc.spec.ts:1730-1745`（PTC 子调用同样经过；deny 变成程序绑定拒绝）。
- 收益：两工具（以及将来任何模型可见写工具）统一在平台策略点拒绝；不碰 `rows/memory.ts:207-229`、`rows/skill-authoring.ts:214-240`（两处 execute 及其 confirm/actor/origin 逻辑），不新增 rows 服务查找，不把 `mutatingSkillAction` 逻辑复制到两个 row；deny 早于 `SkillWriteService` 的 `resolveConfirm`（`skill-write-service.ts:260-278`）与任何 `service.write`/`home.apply`，满足 I4。
- 成本/注意：
  - 需要分类 `exec.name` + `exec.arguments`：`memory` 全部视为写（其 tool 只有写，读视图/自动注入/工作台不经过它）；`skill_manage` 仅 `list/review/inspect` 放行，其余（含 `feedback`/`extract`/未知/缺 action）在白名单模式下对不允许模型拒绝（fail-closed）。分类函数放 strategy 模块，`exec.arguments` 是对象可直接读 `action`；不要自己 JSON.parse 字符串（pre-execute 已是 parsed）。
  - 外部/无 `exec.agent` 的 `tools.execute` 调 `memory`/`skill_manage`：白名单开时按 `model-unknown` 拒绝（与 v1 一致）；仅在模式开时。
  - **aux 归属仍需要 pinned 路由**：`review-aux.ts:115-119` 把父 `agent` 传给平台 `tools.execute`，`exec` 没有「这是 aux」标志；ALS 仍是必要的。可在 `review-aux.ts` 的 `platformTools.execute(...)` 外包 `runWithReviewModel(pinned, ...)`（v1），或在 `ReviewService.run` 已有的 `runWithEditRound` 处一并绑定（见 F-04）；pre-execute 监听器读 `currentReviewModel()`。Phase 0 必须验证该 async 链上 ALS 保留（native 与 PTC；aux 只调 memory/skill_manage/skill_search，native）。
  - deny 的模型可见文本是 `Error: <reason>`；把 `[PROTECTED] ... (reason=model-whitelist, ...)` 写进 `reason` 字符串即可保持可读；`info: { name: 'EvolutionError', code: 'PROTECTED', reason: 'model-whitelist' }` 进入 durable `tool/result.error.info`（`ToolErrorInfo` `:375-381`）。测试断言 `info.code === 'PROTECTED'`，不要断言 `error.message` 是 v1 的 `modelToolErrorText` 格式。
  - 归属：由哪个 row 注册 listener？建议 **`rows/review.ts`**（它拥有白名单配置/review 门控，且 `review` 行在 all/host 都在；`memory`/`skill-authoring` 零改动），调用 `platform/model-policy.ts` 的 attach 函数（`ctx.on('tools/pre-execute', ...)` 放在 platform 函数内，受 effect 管理；`RowContext` 没有 `on` 类型，按 `attachToolEvents` 的结构类型传入即可）。runtime 行保持「无业务逻辑」不动。
  - 若团队希望门禁对「绕过 tools 的 direct service 调用」也生效，可在 `MemoryService.write` / `SkillWriteService.execute` 再做一层 actor 过滤（`isModelActor`），但那是**第二层**（且 merge 用 session actor、必须排除），按「不双轨」偏好不建议同时做；先选 pre-execute 一层。
- 备选对照：v1 的 per-execute 门禁在 memory/skill 两行各加分支 + `mutationSkillAction` helper + rows 预算紧张 + 两个调用点要在写前手工保持顺序（且需确认 confirm 之前）；pre-execute 把这些约束交给平台 pipeline。直接 tool execute 单测需要走 `tools.execute` 或伪造 pipeline，见 §6 测试注意。

**F-04（P1，分层）v1 的 domain/platform 分工违 R01，ALS 又造第三套。**
- 证据：`verify-structure.mjs:72-83`（platform 不含 domain；domain 不含 platform）；ALS 先例：`domain/skills/edit-round.ts:10-21` 在 domain 内 import `node:async_hooks`，由 `domain/review/service.ts:565-568` 在 `ReviewService.run` 绑定、`rows/skill-authoring.ts:225` 读取；`platform/confirm.ts:95-103` 是另一套 host ALS。v1 同时要「domain 放纯 matcher/tracker」「platform/model-context.ts 提供 ALS」「domain 服务调用 ALS」——三条边至少两条非法。
- 最小修正（推荐组合，符合矩阵与现有先例）：
  1. **纯策略放 `domain/model-whitelist/`**：`normalizeWhitelist(raw)`、`routeOf`、`allowed`、`evaluateTurn`、`classifySkillAction`、`evaluateToolCall`（纯函数；返回 decision 含 reason/route/diag）；**ALS 也放 domain**（`context.ts` 或复用/扩展 `domain/skills/edit-round.ts` 的 ambient context；`node:async_hooks` 已被 `edit-round.ts` 使用，不触 R03）。`ReviewService.run` 内加 `modelRoute` 参数并在已有的 `runWithEditRound(...)` 处一并 `runWithReviewModel(pinned, () => ...)`（`:565-568` 一行包裹；`aux-delivery.ts:36-42` 传 pinned 给 `review.run`）。这样 `platform/review-aux.ts` 只负责「用传入的 pinned route 调 llm.stream」，不需要 import domain，也不需要自己绑 ALS。
  2. **配置/投影读取与 pre-execute 注册放 `platform/model-policy.ts`**：它只接收 `ctx`、`config`（ConfigPort）、`get`（读 `sessionProjections`）、`diagnostics`、`currentReviewModel` 回调/lookup、`decide`（由 rows 传入的 domain 决策函数），不 import domain。`rows/review.ts` 导入 domain 的 `decide/currentReviewModel` 与 platform 的 `attachModelPolicy`，一行接线。
  3. **`platform/tool-events.ts`** 扩展 `normalizeSessionFeedEvent`：`'request/header' → 'request-header'`（保持唯一 raw-event 所有者；虽然 `request/header` 不在 RAW_EVENTS 正则里，仍应收口到该文件）。review 行 listener 用 normalized kind；`attachToolEvents` 已注册在 review 行（`:230-232`）。
  4. 若更想「platform 全包」：把纯策略也放 `platform/`、rows 只能调 platform；platform 余 109 行不够放 matcher+adapter+ALS（估 120+），且 domain 余 11k 浪费；不推荐。放 `shared` 会撞 53 行余量；不推荐。
- 与 v1 的差别：不是「新增一个 host 服务」而是「domain 纯函数 + domain ambient context + 一个 platform adapter + review 行接线」。服务名 `evolutionModelPolicy` 可以完全不要；测试可直接调 domain 纯函数 + 用 fake `sessionProjections`/config 测 adapter；单行 memory/skill 不再需要 fake 服务。

**F-05（P1，G05）runtime 行的 `ctx.on('session/event')` 会触发 `RAW_EVENT_READER`。**
- 见 §1.5/表 #7。采用 F-02/F-04 后该 listener 本来就不需要；若保留任何 session 监听，必须经 `attachToolEvents`（`platform/tool-events.ts:363-403`）或放到 normalizer 文件内。`rows/review.ts:230-232` 已是正确先例；`rows/skill-authoring.ts:300-306` 也是。

**F-06（P1，预算）v1 的行预算方案不闭合；精简方案可闭合。**
- 实测：rows 1492/1500（余 8 非空行）；`messageTextChars`（`rows/review.ts:54-69`，16 非空行）+ `emptyTurn`（`:71-73`，3 行）迁 domain 只腾 19 → 余 27。
- v1 改动清单的非空行粗算：review.ts（`TurnAccumulator` +1、import +2、listener 捕获 +4~6、deliver 门禁 +8~14、attach +0）= +15~23；runtime.ts（import +2、构造/提供 service +5~8、listener +6~10）= +13~20；memory.ts（import +1~2、门禁 +5~7）= +6~9；skill-authoring.ts 同 +7~10；合计 **+41~62**，减去迁出的 19 → 净 **+22~43**，超余量 8 → rows **1514~1535**，红。即使门禁 helper 放 domain，import 与调用点也省不掉。v1「≤25 行胶水」低估了 import 与调用点。
- 精简方案（F-02+F-03+F-04）后仅动 `rows/review.ts`：import domain helpers +1~2；TurnAccumulator 字段 +2；listener 的 normalized `request-header`/assistant 证据 +6~9；deliver 调 domain `evaluateTurn` +4~6（诊断调用 1~2）；attach pre-execute adapter +2~3；`auxQueue.push` 多传 route 0~1。合计 **+16~23**，减去迁出 19 → 净 -3~+4 → rows **1489~1496**，可行。仍建议把 `messageTextChars`/`emptyTurn` 迁到 `domain/review/`（新文件，domain 余 11072），并让 `review.ts` 的 `apply` 保持 ≤200（当前 160，`deliver` 40、`listener` 59，均 <80；不要新增 ≥80 的函数，否则 `fn.ge80` 30/30 且再有一个就红）。
- 若不做 F-03、坚持 per-execute 门禁：rows 净增至少 +30（review 15~23 + memory 6~9 + skill 7~10，runtime 若仍建 tracker 再加 13~20）→ 需再迁 ≥30 行 rows 代码到 domain（如把 `createMemoryTool` 整个工厂移出 rows 不现实；`deliver`/`listener` 移 platform 又会与 rows 权限/事件耦合）；或申请 rows 预算 +30~50（显式 DCR，改 `LIMITS.src.rows` 与文档/架构口径）。**不迁 helper 而申请预算不是不行，但 v1 应先明确选哪条；当前「迁 helper 即可」不成立。**
- `createReviewPorts` 98/100 见 §1.7：若选 F-03，仍要传 pinned route；最小改法可不增行（`selection ?? current()`），但加任何注释/校验就红；建议顺手把其内联的 `agent` 读取提成一个小 helper（<80 行）或压缩，使其 ≤95，留余量。`SettingsPage` 现 80 行，UI 改动不要把它推到 >100（`FN_OVER_100`）；推荐新增逻辑不要塞进 `SettingsPage`（见 F-10）。`fn.ge80` 仅 1 余量：新组件/controller 的主函数若 ≥80，用掉最后 1 个；任何第二个 ≥80 的新函数就红——把 `ModelWhitelistField` 拆成 controller（每函数 <80）与渲染（每函数 <80）。`tests.maxSpec` 922/1000 只约束旧 spec；新 spec 保持 <1000；`tests.specs` 充足。

**F-07（P1，门禁/架构）`src.platform` 与 `src.shared` 的 109/53 余量不足以同时容纳「两份策略 + 新 listener + ALS」。**
- `shared` 53 行几乎肯定放不下 matcher+gate+classifier+config 解析（且 shared 被 client 共用，放 host 语义不合适）；`platform` 109 行若放 pre-execute adapter（~35-50）+ 纯策略（~60-80）+ 旧 review-aux 改动（+0~2）+ tool-events 映射（+2）会到 100~135，擦边/超。Domain 有 11072 行余量，纯策略应进 domain（F-04）；platform 只留「读 config/projection/ALS + 注册 pre-execute + deny 组装」~50-70 行。v1 §6.1 把「纯 matcher/tracker 放 domain」与「platform/model-policy.ts 40–60 行」并列，却没算 platform 还要 import domain（R01 红）以及 109 余量。按 F-04 分法 platform 约 60~85，可行但需在 Phase 1 首个 commit 后复跑 budget；超了优先把纯判断继续压进 domain 的 `decide` 回调，不要动 `LIMITS`。
- `src.client` 1808 行余量：新 `ModelWhitelistField` + controller + `model-catalog` port + 分支 + 8 语固定文案，估 500~800 行，可行；但 `fn.ge80` 与单文件/函数 ≤100 仍需遵守；8 语固定文案进 `client/i18n/catalog/*`（现有 `i18n/catalog/pages.ts` 等），`param-copy.ts` 只放两字段 label/hint（每字段一行/两行长字符串，8 语）。

### 中（应改，影响一致性/可维护/账）

**F-08（P1，账）G06/verify-parity 的硬编码闭集与计数漏项。**
- 证据见 §1.8。最小修正：`verify-parity.mjs` 增加显式「1.0 新增参数」清单或把两字段加入 `C2_PARAMS`（并在注释说明它们不是 C2 旧参数）；`paramCatalog.length` 99→101；tier 期望 E3 44→46；`e3Ids` 与 copy 检查覆盖新 id；`e3Count` 44→46；`cardPairs` 仍 7；同步 G06 计数（当前 259 implemented/6 equivalent/95 deleted → 261/6/95）与 `docs/developer/verification.md:17`、`release-runbook.md:27`（历史行保留、当前行更新）、`architecture.md:75`、`development.md:44`（源码/测试/脚本计数）。在 `PARAM_CATALOG` 里两行用 `legacy === target === 'review.modelWhitelistMode'` / `'review.modelWhitelist'`，这样 `buildParamsView`（`platform/routes.ts:166-176`）的 `alias` 省略，`/evolution params` 输出 id=target、owner=review，与现有语义一致；`PARAM_CARDS` 的 `f(id='review.modelWhitelistMode', copyKey='review.modelWhitelistMode', key='modelWhitelistMode', group='review', control='switch')`，`PARAM_COPY.fields` 的 key 用同一 id（`verify-parity:634` 按 `C2_PARAMS` 的 id 查）。`PARAM_CATALOG` 的注释「99 PARAM_EXPOSURE rows mapped to 1.0」（`shared/contract.ts:149`）需改口径（旧 99 映射 + 2 个 1.0 新增），不要偷偷把新参数说成旧映射。
- 其余计数：`settings-save.test.ts:10-15` 27/10/7→27/11/7 + `modelList` 1；`config-schema.test.ts:156-192` 总数 44→46、`E3_DEFAULTS.review` 加 `modelWhitelistMode:false, modelWhitelist:[]`、并新增非法值/默认值用例；`i18n.test.ts:68-69` 44→46；`commands.test.ts:201-233`、`routes.test.ts:186-188` 99→101；`PARAM_CARDS` review 8→10；`settings-save.test.ts:15` 非 live 仍 4（两新字段 live）；`cards` 仍 7、rows 仍 12/8、commands 数不变。
- 文档漏列：`docs/commands.md:32,106,204`（99/输出示例）、`docs/configuration.md:33-34,71-80,222-244`（99/44 逐项表与 tier/applies 分布）、`docs/features.md:281`、`docs/getting-started.md:134,155,168`、`docs/README.md:24,70,91`、`docs/developer/architecture.md:73-75`、`docs/developer/development.md:44`、`docs/developer/verification.md:17-18`、`release-runbook.md:27`，以及包 README。`docs/errors.md` 的 `PROTECTED` 新 reason、`docs/tools.md` 的拒绝语义（若走 pre-execute：`Error: <reason>` + `info.code=PROTECTED`）按新落点写。
- `freeze`：`check-freeze` 的 scope 仅现有文件；新增文件需在重基线时显式加入（否则不受冻结保护）；改动的 frozen 文件（`platform/config-schema.ts`、`platform/review-aux.ts`、`platform/tool-events.ts`、`rows/review.ts`、`shared/contract.ts`、client params/settings/i18n 等）在发布时重基线，须审 diff；`allowedPaths` 保持为空，不要用 `--allowed` 放行。`check-assets` 31 个模型可见资产符号（`check-assets.mjs`）不要改；新增拒绝文本不是资产符号，但若改 `MEMORY_TOOL_DESCRIPTION`/`SKILL_MANAGE_DESCRIPTION`/`*_PARAMETERS`/`*_OUTPUT_SCHEMA` 则红——本设计不需要改。

**F-09（P2，语义/UI 状态）`reviewMode` 的门禁、展示与自动改写。**
- 运行侧：按服务同口径（`service.ts:66-67`）只在 `=== 'inject'` 时判 `requires-aux`；缺失/非法按 aux。v1 `!== 'aux'` 会与运行模式不一致。
- UI 侧：白名单开且存储值为 `inject`（手工/旧配置）时，选择器应显示**实际存储/生效的 inject** 并显示警告/「改为 aux」动作，而不是显示 aux；否则用户看到 aux、关闭白名单后又变回 inject，且「显示值=真实配置」被破坏。v1 §5.2 的「显示 aux」与「手工 inject 显示警告」需二选一，推荐前者（如实显示 + 警告 + 一键改 aux）。
- 开启开关时一次 `mutate([set mode=true, set reviewMode='aux'])` 是**真原子**（`client/ui-settings/src/client/config-form.ts:129-147`；`settings/settings/src/index.ts:370-377` 单次 `write` + revision 检查），这点成立；但「当前已是 aux」应看 `effectiveValue`（`snapshot.value ?? snapshot.base`，现有 `effectiveValue` `params.ts:150-157` 已做）而不是只看 user 层，否则会为继承来的 aux 写多余 override；若为继承来的 inject，必须写 aux override（并在提示里说明会覆盖部署默认）。关闭白名单不自动回 inject 是可接受的，但提示要说明「已保留 aux」。
- 写门禁不因 reviewMode=inject 失效（v1 §3.7 表）：成立，且用 F-03 后天然成立（门禁与 reviewMode 无关）。

**F-10（P2，UI 架构/一致性）对照平台实现重写，避免把通用 settings 管线扩成 union。**
- 平台先例的能力清单（应逐项对照，不必全抄）：`subagentModelKey` 用 `provider\0model` 不透明 key（controller `:84-86`），不解析字符串；目录与已保存条目 join，`available:false` 分到「已保存但当前不可用」且可移除（`:95-126`，UI `:82-98`）；`draft`/`discard`/`save` + `draftRevision` + `conflicted`（`:217-221,240-251,319-355`）；保存前 `enabled && length===0` 直接 invalid、不提交（`:324-325,404`）；保存后 `matchesHost()` 回读校验（`:350-353`），失败标 `failed`；`saveGeneration`/`catalogGeneration` 防陈旧结果覆盖（`:153-154,331,349,379-384`）；只在 `scope.writable` 时允许编辑、保存中禁用（`:255,273-274`）；目录在 form ready 时懒加载（`:224-226`），并在 `llm/adapters-updated`/`settings/document-updated`/`connection/reset` 时刷新/重置（`ui-settings-subagent/src/client/index.ts:72-82`）；加载中/失败/重试/部分失败文案（`Fields.tsx:99-118`），`remote.models.catalog()` 返回 `{ok,value:{groups,failures}}`（controller `:383-391`）。
- v1 `ModelWhitelistField`（250–350 行）只覆盖了 search/checkbox/save/cancel/retry，**没有**：外部 revision 变化时的冲突提示、保存后回读校验、陈旧目录/保存响应代际、目录失效刷新、保存中禁用（它写了 busy 时禁用保存，但勾选/关闭/恢复默认是否禁用需明确）、表单变 not writable 时关闭面板。这些在平台 controller 里都有；可移植其状态机（约 150~200 行 controller，非 420 行全抄——去掉 defaultModel 相关）。
- 组件边界：不要按 v1 §5.2「`SettingsField`/`SettingsCard`/`SettingsPage` 的 `draft`/`onDraft`/`onSave` 类型从 `string|boolean` 扩成含 `ModelRouteDraft`」。那会把 `drafts: Record<string,string>`、peer select 文本、`controlText`/`invalidReason`/`saveOps`/`parseFor` 全拖入数组分支，风险和行数都高，且现有 44 字段测试面被扰动。**在 `SettingsCard` 里按 `field.control === 'modelList'` 分支渲染独立 `ModelWhitelistField`**；该组件自持草稿/展开/目录状态，接收 `snapshot`、`field`、`busy`、`error`、`onSaveRoutes(field, routes, revision?)`、`onReset`；`SettingsPage` 只加一个 `saveRoutesAction`（用 `runtime.configForms.get(rowId).mutate([{op:'set',path:[field.key],value:routes}], revision)`，成功清草稿/notice/`invalidateConfig(rowId)`；`invalidateConfig('review')` 已含 `review`/`params`/`overview`，`params.ts:305-317`）。`settings-ops.ts` 现有 `saveFieldAction` 签名保持 `string|boolean`，新增 `saveRoutesAction` 或让组件用注入的 save 回调，不改既有调用者。
- 元数据仍进 `PARAM_CARDS`：`modelWhitelistMode`（`control:'switch'`，group review）+ `modelWhitelist`（`control:'modelList'`）；`ParamControl` 加 `'modelList'`。`config-schema.test.ts` 要求 card fields keys == volatile paths，所以即使独立渲染也必须作为 `ParamField` 存在（`fields` 计数 46、review 10）。`SettingsCard` 的 `{n} 项` 变 10；`controlText`/`invalidReason`/`saveOps` 不需要为数组加分支（modelList 走独立组件与 `saveRoutesAction`）。
- 放位：v1 推荐「review 卡最前」。建议放**卡末尾**（或紧接 review 基础项之后），作为独立小节「模型白名单」；默认关闭且属于极端场景，把它放最前会挤掉 review 的高频项（间隔/触发/运行位置/通知），违反「主路径优先、少排场」。卡 hint 改为说明跨切面效果（自动复核 + memory/skill 写入），避免用户只到「长期记忆」找开关。
- 空列表语义：v1「允许开启且空=全拒，仅警告」与平台先例「enabled 且空 → invalid/拒绝」冲突。用户没有要求空列表=全拒；建议：开启/保存时要求至少一个模型（与 `subagentModelSelectionRequired` 一致，防误触）；若确实要保留「panic deny-all」，需在文案与交互上显式命名为「全部拒绝」并在开关前二次确认/强警告，不能只是 hint 里一句。至少 v1 应把这条列为待用户确认的语义选择，而不是默认。
- 目录降级：G0-2 失败时「无目录 → 仅可查看/移除已保存条目、不可新增」比 v1「组件显示不可用并可重试」更明确；已有保存条目不丢（I7）。`remote.models` 在平台是 required inject；家族保持 manifest 6 项、用 `ctx.get`/`ctx.inject(['remote','remote.models'])` 是否可靠是唯一待验点（`configForms` 的 opt-in 先例 `client/platform/config-forms.ts:12-30` 支持该模式，但 `remote.models` 是另一服务，Phase 0 探针；失败可走 host 路由备选，但成本高，非默认）。
- 搜索框：平台同型卡片无搜索；若要保留，按平台 client 搜索约定（名称/id 子串或词首模糊、description 连续子串、大小写/宽度/变音不敏感、所有词命中），不要只做大小写不敏感；或先不做搜索以省 ~50 行与 8 语文案。当前模型目录通常一屏可列；v1 的搜索不是用户硬约束。

### 低（可选/记录）

**F-11（低，诊断可读性）** 诊断 detail 用 `provider/model` 以 `,` 连接；若 model id 含 `/`、`,` 或 `=`，可读性/解析会歧义（匹配不受影响，因为只用对象/结构化 key）。detail 是给人看的，无需机器解析；建议用 `JSON.stringify(routes)` 或 `[provider,model]` 形式；同时限制 detail 长度（`InMemoryDiagnostics` 200 条上限、无单条截断检查——记录前 slice ~240 字符）。`allowed=<n>` 只给数量可以，但跳过原因要能区分 `model-unknown`（无证据）与 `not-allowed`（名单不匹配）；空名单/非法配置在 v1 都归 `not-allowed`，建议使用 `reason=empty-list|config-invalid` 以便用户知道是「名单空」还是「模型不在名单」。不新增 error code 的判断成立（`PROTECTED` + `reason=model-whitelist` 足够；`docs/errors.md` 已有 reason 概念；新增 code 会触 8 语错误目录/文档/统计，不划算）。

**F-12（低，workspace 语义）** `review.modelWhitelist` 的匹配规则（忽略 `reasoningEffort`、精确 provider+model、trim、去重、忽略空）与平台 `AgentModel`/`sameRoute` 的「比较 provider/model、忽略 effort」（`model-selection.ts:37-45`）一致，好；但 v1 没定义「目录里同一 route 出现两次」与「config 含重复条目」的权威去重次序。建议 normalize 时保序去重（按 `provider\0model`），匹配用 Set；排序只在 UI 展示，不回写。

**F-13（低，可发现性）** 白名单开关与结果只出现在「设置→会话回顾」和 doctor 诊断；用户在聊天中遇到 `memory`/`skill_manage` 被拒，只看得到工具错误（若走 pre-execute，是 `Error: ...`）。这足够；但建议错误文本明确写「当前会话模型 `<provider>/<model>` 不在白名单模式允许范围；可在 设置 → 能力进化 → 会话回顾 调整」，让模型/用户能定位。不要把白名单列表写进会话消息（v1 正确）。

## 4. 替代方案对照（A–E，聚焦用户点名的方向）

| 方案 | 机制 | 成本/风险 | 结论 |
|---|---|---|---|
| **A. `agent.model.current()` 加上下文条件** | turnEnd/工具时读 `current()` | 最省；但 `current()` = `pending ?? lastUsed ?? options`（`model-selection.ts:106-121`），用户切换后/aux 异步执行时它可能是下一步模型；弱轮被放行、强轮被误拒 | **否**；仅当用户接受「下一步选择」语义才可用，与硬约束「该轮实际模型」冲突 |
| **B. v1：tracker + `evolutionModelPolicy` 服务 + per-execute 门禁 + pinned ALS** | 见 v1 §3 | 覆盖全，但 tracker 与平台投影重复；rows 四文件改动超 8 行；R01 跨层；runtime 监听触 G05；缺稳态轮修复；createReviewPorts 98→100 风险 | **否（按原文）**；若保留 per-execute 门禁也至少需 F-01/F-02/F-04/F-05/F-06 修正，改完已接近 C |
| **C. 平台投影 `lastUsed` + `tools/pre-execute` 门禁 + review 行轮次状态 + domain ALS（pinned）** | 工具门禁：调用时读 `sessionProjections.getProjections(agent.session,['modelSelection']).values.modelSelection?.lastUsed`（或 ALS pinned P）；`platform/model-policy.ts` 注册 root `tools/pre-execute`，name+arguments 判定（memory 全写；skill_manage 仅 list/review/inspect 放行），deny 早于 approval/confirm/body；review 行：TurnAccumulator 维护 currentRoute/usedRoutes（基线来自投影，header 更新，assistant 消息记使用），pinned 最后 currentRoute 传 aux；ALS 在 domain（复用 edit-round 先例），`ReviewService.run` 绑定；config 仍在 review 行 | 新增：domain 纯策略+ALS ~100 行、platform adapter ~50-70 行、review.ts +16~23 非空行、review-aux 1 行改、aux-delivery/aux-queue 传 route；rows/memory/skill/runtime 零改动；无新服务/新 listener/新行/新路由；预算可落（rows 1489~1496、platform ~3950-3975、domain +~100、client 按 UI） | **推荐**；需 Phase 0 验证：投影读取、pre-execute root 覆盖与 ALS 保留、aux pinned；F-01 算法按 A 变体（currentRoute+assistant 证据） |
| **D. 写门禁放 domain 写层（MemoryService.write / SkillWriteService.execute）** | 用 `isModelActor(actor)`（`domain/policy/read-ledger.ts:14-34`）只拦模型 actor；route 由 policy port/ALS 给；curator=system、工作台/命令=user 不受影响；merge 不走这两个 service，但不建议泛化 | 更强防线（覆盖所有 model-actor 写入口，含未来工具），但：两个 service 各加门禁；`SkillWriteService` 需先放行只读 action；非 tool 的 model-actor 路径（若未来有）会被意外拦；runtime 行 fallback 实例与 row 实例需都注入 policy；domain 需通过 port 取 route（`agent` 不在 domain，需要 sessionId→agents/投影的 port）；且与 pre-execute 同时做就是两层（不双轨偏好下不建议） | 作为**可选加固/第二期**，不作首选；若选 D 则不需要 pre-execute，但 `memory`/`skill_manage` execute 内不再加分支（与 pre-execute 互斥）；注意 merge 的 session actor 不要被泛化规则误伤 |
| **E. 按模型隐藏/摘除工具或 registry wrapper** | 平台按模型过滤工具目录 / 改注册 | 隐藏会连只读 `inspect/list/review` 一起丢；平台无按模型过滤公开 seam；registry wrapper 若指包 `tools.execute`，需在 rows 拦截并保持 return 形状/错误映射，等价于 pre-execute 但更脆；若指 `tools.guard`：在 approval 之后才判，可能先弹确认再拒（`pipeline.ts:328`），不如 pre-execute | **否**（E 论证应改为「隐藏不可行」；门禁用 C/D） |

补充：**F. 字符串编码 vs 对象数组**：对象数组正确，且平台已验证（`allowedModels`）；`provider\0model` 或 `JSON.stringify([provider,model])` 均可作 UI key，均不解析。**G. 新独立 row/卡 vs review 卡**：新建 row 需改 12/8 行、capabilities、bundle patch、G05、7 卡→8 卡与文档；仅两个字段不划算；review 卡 + review 字段是正确取舍，但字段在 review 行也意味着 review 行缺席时功能静默关闭，需在边界文档写明。**H. host 路由代理目录**：仅当 `remote.models` 可选注入不可用时启用；平台自己用 required inject + `remote.models.catalog()`，家族优先走 opt-in 同服务；host 代理要新路由/生成契约/G05/G06，成本最高，不作默认。**I. 新错误码 `MODEL_NOT_ALLOWED`**：不做；`PROTECTED` + `reason` 足够；pre-execute 下 `info.code` 仍可用 `PROTECTED`，不新增 ERROR_CODES（避免 8 语/错误目录/计数）。

## 5. 建议的分层与落点（最小架构）

```
domain/model-whitelist/            (新增；domain 余 11k，纯逻辑，无 platform/node-IO)
  policy.ts      normalizeWhitelist(raw): ModelRoute[] | 'invalid'；routeOf(sel)；allowed(cfg, route)；
                 evaluateTurn(cfg, {routes}) / evaluateToolCall(cfg, {tool, args, route}) → {allow, reason, code}
                 classifySkillAction(args)（list/review/inspect 只读；其余写）
  context.ts     AsyncLocalStorage<ModelRoute>；runWithReviewModel(route, fn) / currentReviewModel()
                 （或复用/扩展 domain/skills/edit-round.ts 的 ambient context；与 confirm.ts 的 CALL_CONTEXT 并列，
                  避免再造第三套语义；绑定点：domain/review/service.ts:565-568 的 runWithEditRound 处）
  model.ts       类型：ModelRoute {provider, model}、ModelWhitelistConfig；不 import platform/shared node
platform/model-policy.ts           (新增；platform 余 109，只读 config/projection/ALS + 注册/deny)
  attachModelPolicyGate(ctx, {config, get, diagnostics, currentReviewModel, decide})
    ctx.on('tools/pre-execute', ...)（effect 内；ToolEventContextLike 结构；root 上下文）
    - 白名单关 → next()
    - memory：route = currentReviewModel() ?? projection lastUsed；若 !route 或 !allowed → deny{reason, info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}} + diagnostics
    - skill_manage：classifySkillAction(args)；只读 → next()；写/未知 → 同上（带 action）
    - 其他工具 → next()
platform/tool-events.ts            (改；唯一 raw-event normalizer)
  normalizeSessionFeedEvent：+'request/header' → 'request-header'（SessionFeedKind 扩展）
  （不新增 raw 'session/event' 字面量到 rows/platform 其他文件）
platform/review-aux.ts             (改；createReviewPorts 98→≤100，保持 1 行改)
  createReviewPorts(llm, agent, tools, selection?)：modelSelection = selection ?? agent.model.current()
  （用 selection 同时给 assistantRequestText 与 llm.stream，:66,:79-86）
domain/review/aux-delivery.ts / aux-queue.ts (改；传 pinned route)
  PendingAux.model；push(..., model)；deliverAuxReview 接收并传给 createPorts 与 review.run({modelRoute})
domain/review/service.ts           (改；run 接收 modelRoute；在 runWithEditRound 处一并 runWithReviewModel)
rows/review.ts                     (改；仅此一个 rows 文件)
  TurnAccumulator: currentRoute / usedRoutes（或等价）；listener 在 sessionAudited 过滤前捕获 request-header/assistant-message
  turn/start 时从 sessionProjections 投影 seed currentRoute（safeGet；失败=undefined）
  deliver 开头（review.turnEnd 之前）调 domain evaluateTurn：mode off→原逻辑；inject→skip+diag；
    routes 空→skip model-unknown；任一不允许→skip not-allowed；全允许→pinned=最后 currentRoute
  auxQueue.push 带 pinned；attachModelPolicyGate(...)（一行接线，import domain decide + platform attach）
rows/runtime.ts / rows/memory.ts / rows/skill-authoring.ts  (不改)
platform/config-schema.ts          (改；review 加 2 个 .volatile() 字段，默认 false / []；reviewConfig E3 8→10)
client:
  models/params.ts                 (改；+2 ParamField：modelWhitelistMode switch、modelWhitelist modelList；review 8→10)
  i18n/param-copy.ts               (改；+2 字段 8 语 label/hint)
  workbench/settings/SettingsCard.tsx (改；modelList 分支渲染独立组件)
  workbench/settings/ModelWhitelistField.tsx (新；自持草稿/目录/冲突；参照平台 controller；每函数 <80)
  workbench/settings/settings-ops.ts (改；+saveRoutesAction/或回调；不改 saveFieldAction 签名)
  workbench/settings/SettingsPage.tsx (改；仅传 onSaveRoutes/notices，不扩 drafts 类型；保持 ≤100 行)
  platform/model-catalog.ts (新；opt-in remote.models 访问，结构化类型；无 platform import/无 fetch)
```

测试落点相应简化：domain 纯函数单测（含 F-01 的稳态无 header / weak→strong 首轮 / strong→weak / 轮内切换 / 多步）；platform adapter 用 fake `get('sessionProjections')` + fake config + `ctx.on('tools/pre-execute')` 驱动真实/仿真 tools 执行（`memory`/`skill_manage` 允许/拒绝、只读放行、未知 action 拒绝、无 agent 拒绝、PTC 子调用、aux pinned）；`rows/review` 集成 fake llm/tools/agent + fake projection；不再需要 fake `evolutionModelPolicy` 服务/单行 fake tracker。Phase 0 探针：G0-1 改为「`sessionProjections.getProjections(agent.session,['modelSelection'])` 在真实 rc5 会话中返回 `lastUsed`（含稳态轮、刚切换、PTC、子代理、aux 父 agent）」；G0-3 改为「家族 review 行 `z.array(z.object).volatile()` 的 configForms 投影/mutate/重启保留」（平台先例已证对象数组可行）；G0-4 ALS 在 `tools/pre-execute`（root listener）与 aux 工具链保留；G0-5 改为「`tools/pre-execute` root 监听对 native/PTC/aux 的覆盖与先后顺序（早于 family confirm）」；另加「aux 的 `platformTools.execute` 调用经过 pre-execute 且 ALS pinned 可读」。

## 6. 必须修清单（按严重度，最小修正）

### 高（阻断开工；v2 必须落文并进 Phase 0/1）

1. **[F-01 / P0]** `MODEL-WHITELIST-DESIGN.v1.md:100-110`：删除「轮内 `request/header` 集合；空=model-unknown」为唯一来源的写法。改为 `currentRoute` 由平台投影 `modelSelection.lastUsed` 在 turn 起点 seed，轮内 `request/header` 更新、`assistant/message` 记 used，turn/end 判 used 集合（或明确降级为只用 `lastUsed`）。补反例测试：稳态同模型第 2 轮必须触发；weak→strong 首轮不得因旧 carry 被跳；strong→weak 首轮必须跳；轮内 strong→weak/weak→strong 混合按「used 全允许」判。
2. **[F-02 / P1]** 删除 `evolutionModelPolicy` tracker/service/`lastRequestModel`/runtime 监听/重启清空/fail-closed 回退 的描述（`:118-134`）；改为「工具调用时读 `sessionProjections.getProjections(agent.session,['modelSelection']).values.modelSelection?.lastUsed`；aux 由 ALS pinned 优先；读不到=undefined→拒绝」。补 Phase 0 探针与单测 fake 投影。把 `sessionProjections` 加入 G05 的 deferred/required 说明或平台接缝验证记录（不新增 anchor 也行，但需证据）。
3. **[F-03 / P1]** 把写门禁落点从 `rows/memory.ts:207`、`rows/skill-authoring.ts:214` 改为 `tools/pre-execute`（`platform/model-policy.ts` 注册，`rows/review.ts` 接线）；同步改写 I4、§3.5、§3.7 失败矩阵、§6.2 errors/tools 文档、§6.3 测试（断言 `info.code=PROTECTED`，模型可见文本 `Error: <reason>`）；明确 `memory` 全写、`skill_manage` 只读三动作、未知 action fail-closed、无 agent fail-closed；明确 `exec.arguments` 已是 parsed 对象（不二次解析）。若团队拒绝 pre-execute，则保留 execute 门禁但必须接受 rows 预算 +30~50 或再迁代码，并在 v2 写清。
4. **[F-04 / P1]** 在 v2 增加「分层与依赖」小节：遵守 `verify-structure` 矩阵；domain 纯策略+ALS、platform adapter/config/投影读取、rows 接线；删除「domain 服务读 platform ALS」与「platform import domain matcher」；ALS 复用/并列现有 `edit-round`/`confirm` 先例；绑定点写清（`ReviewService.run` 的 ambient 包裹 vs `review-aux` 的 tools.execute 包裹；推荐前者，随 `runWithEditRound` 一处）。若选 pre-execute，`platform/model-policy.ts` 不 import domain，`decide` 由 rows 注入。
5. **[F-05 / P1]** 删除「runtime 行 `ctx.on('session/event')`」；任何 session 订阅走 `attachToolEvents`（`platform/tool-events.ts:363-403`）或把 `request/header` 加入 `normalizeSessionFeedEvent`；`rows/runtime.ts` 不动。补 G05 `RAW_EVENT_READER` 检查说明。
6. **[F-06 / P1]** 重写 §6.1：给出精确 rows 非空行账（迁出 19 行 → 余 27；推荐方案 review 行净 +16~23 → 1489~1496）；删除 v1 四文件改动的乐观估计；`createReviewPorts` 98/100 单列，要求 ≤100（或先抽 helper）；`fn.ge80` 仅 1 余量、`SettingsPage` 80→≤100、`tests.maxSpec` 922/1000 的单文件约束写入；若最终选 per-execute/重建 tracker，则明确「申请 rows 预算 +N 或迁更多 helper」的 DCR 路径，不在实现里偷改 LIMITS。
7. **[F-08 / P1]** 补 G06/verify-parity 全量清单：`C2_PARAMS` +2、99→101、E3 44→46、`e3Ids` 覆盖、`e3Count` 44→46、G06 259→261、`settings-save` 27/**11**/7+1、`config-schema` 46 与 `E3_DEFAULTS.review`、`commands/routes/i18n` 计数；补 `docs/commands.md`、`docs/developer/development.md` 等漏列文档；明确 `PARAM_CATALOG` 两行 legacy=target 的写法与注释口径（旧 99 映射 + 2 新参数）。

### 中（v2 应改；实现/验收时核查）

8. **[F-09]** `reviewMode` 门禁按 `=== 'inject'`；UI 显示真实存储值（inject 时显示 inject+警告+改 aux 动作，不显示 aux）；开启时按 `effectiveValue` 决定是否写 aux override；提示说明继承默认被覆盖/关闭不回 inject。
9. **[F-10]** 按平台 `ui-settings-subagent` 对照重写 UI 方案：独立 `ModelWhitelistField`+controller（不扩通用 draft union）、保留 `PARAM_CARDS` 元数据、冲突/回读/代际/刷新/disabled 状态补齐、放 review 卡末尾、空列表与「启用至少一个」对齐（或明确 panic deny-all 并强提示）、G0-2 降级说明（目录不可用时只读/移除）。搜索若保留按平台搜索规则。
10. **[F-07]** 在 v2 写明 platform 109/shared 53 的分配与验证点；若 platform adapter 实测超 109，把纯判断压入 domain `decide` 回调或显式申请预算；不要把 matcher 放 shared。
11. **[F-11/F-13]** 诊断 reason 区分 `empty-list|config-invalid|not-allowed|model-unknown`；detail 安全编码与截断；拒绝文案带路由与设置位置；不写名单到会话消息。

### 低（可记录/后续）

12. 重复 route 去重规则、`provider\0model` key 约定、UI 展示顺序、诊断 detail 长度；可选「当前会话模型」展示不阻塞 v1。
13. 边界文档补充：review 行缺席/配置不可读时功能静默关闭；手动 `/evolution review --deep --skills`、`/evolution learn` 的 subagent job 模型/写入路径需在 Phase 0/1 追一次（job `actor:{kind:'human'}, origin:'cli'`，`jobs/session-job.ts:18-22`；子会话模型与工具写是否受同门禁需锁定，避免用户主动 deep review 被默认模型误拦或绕过）；`merge_stage` 与 merge 的 session actor（`domain/merge/service.ts:482`）明确在 I6 外。

## 7. 仍成立 / 做得好的方面

- **语义方向正确**：按「该轮实际模型」而非 `current()`/会话创建模型；明确拒绝只用 `current()`（A/C 的失效场景判断准确：`pending` 会污染、aux 异步竞态真实存在）；保留 `reasoningEffort` 忽略、精确 provider/model 匹配、不存展示名只存 ids——与平台 `sameRoute`（`model-selection.ts:37-45`）一致。
- **pinned aux 必要且方向对**：aux 在 turn/end 之后异步执行，`createReviewPorts` 现在读 `agent.model.current()`（`review-aux.ts:48-51`），会随用户切换漂移；必须把该轮最后路由 pin 给 `llm.stream` 与完成后的写门禁（ALS 或等价 run-scoped 上下文）。I3/§3.6 的问题识别是准确的。
- **写门禁「先于写、fail-closed」原则正确**：I4/I5 的立场对；pre-execute 落在 approval/confirm/body 之前（`pipeline.ts:312-340`）能实现；`PROTECTED` 复用避免新 error code 的连锁成本，合理。
- **配置放 review 行、只加两个字段、默认关闭、不新建 row/卡/路由/命令**：与 12/8 行、7 卡、gates 12/12、commands 22 的现状相容；避免 8 卡/新 row 的大量账，判断正确（前提是接受 review 行缺席即功能关闭）。
- **对象数组 + UI 内部不透明 key（不解析字符串）**：正确，且有平台 `allowedModels` 先例；`reasoningEffort` 忽略、model id 可含 `/` 的考量成立。
- **all 范围边界大体自洽**：auto review + memory/skill_manage + 只读保留 + 工作台/命令/curator/merge 排除；I6 与用户「merge 不管」相容；`inspect/list/review` 识别正确（`SKILL_ACTIONS` 14 项含 inspect；`feedback`/`extract` 属写）。
- **诊断放 host diagnostics、不注入会话、不写用户内容**：与现有 `buildDoctorReport`/`InMemoryDiagnostics` 一致，不新增路由/契约。
- **对预算/门禁的敬畏与「停下走 DCR、不偷改 LIMITS」的原则**：正确；只是 v1 的账本身要重算。
- **明确未验证项与 G0 门槛**：这种写法是好的；其中 G0-1/G0-2/G0-3 实际已有平台先例/源码证据，可缩小；G0-4/ALS 与 pre-execute 覆盖是真正需要探针的。

## 8. 未验证 / 需 Phase 0 实测（不作已成立声明）

1. 真实 rc5 会话中 `safeGet(ctx)('sessionProjections').getProjections(agent.session, ['modelSelection']).values.modelSelection?.lastUsed`：稳态轮、刚切模型未发下一请求、PTC、子代理子会话、aux 父 agent、重启恢复后的值；`getProjections` 是否在插件 root ctx 可调用、是否抛错/返回空。
2. root 上下文注册的 `tools/pre-execute` 监听：在真实 host/loader 组合中，对 native（agent-loop）、PTC 内嵌 `memory`/`skill_manage`、aux `platformTools.execute` 是否都触发；触发顺序是否早于 family confirm；`exec.arguments` 形状（object）与 `exec.agent.session.id` 可取；无 agent 的 standalone `tools.execute` 是否触发（用于 fail-closed 判定）。
3. ALS：在 `ReviewService.run`（或 review-aux tools.execute）绑定的 `runWithReviewModel` 是否在 `tools/pre-execute` 监听器与工具 execute 中可读；native 与 PTC 嵌套/并发多会话是否串；若平台在独立 async context 调度工具则回退方案（把 pinned route 经其他公开字段传入？目前无；或 domain 层 facade/参数）需再评估——不要假设 Node ALS 一定保留。
4. 家族 client 可选 `ctx.get('remote.models')` / `ctx.inject(['remote','remote.models'])` 是否可用（平台 own package 是 required inject；家族 manifest 保持 6 项）；`remote.models.catalog()` 返回 `{ok,value:{groups,failures}}` 与 `ModelCatalog` 字段；目录失效刷新事件家族 client 是否可订阅（`ctx.remote.$on` 是否在家族 context 上存在）。
5. 家族 review 行 `z.array(z.object({provider,model}))` 的 `volatileForm` 投影、configForms snapshot/`mutate` 写回、revision、重启保留（平台先例强，但家族 schema 与 client 端口要跑一次）；`mutate` 对 `review.modelWhitelist` 的对象数组是否接受（`config-form.ts:129-147` + `settings/src/index.ts:370-424` 的路径校验/merge；平台测试已覆盖同型对象数组）。
6. 手动 `/evolution review --deep --skills`、`/evolution learn`、`/evolution merge` 的子会话/作业模型与写入路径（是否经过 memory/skill_manage tool 或直接用 SkillWriteService）；白名单模式开启时这些用户主动动作的预期行为（设计只说了 merge 不管、手动命令不改；需验证不会误拦用户主动操作、也不成为弱模型绕道）。
7. 真实设置页（1440/800/390、8 语、键盘/Esc/焦点、目录加载失败/部分失败、未知已保存条目、冲突、保存中禁用）——v1 §10 已列，保留。
8. `settings-save`/`i18n`/`config-schema`/`commands`/`routes` 的全量测试与 G01–G08 在实现后实跑；本评审未跑 G05/G06 整套，仅静态核对脚本与源码。

## 9. 一句话给主会话

**方向 adopt with changes**：保留「按轮次实际模型 + pinned aux + all 写门禁 + 默认关闭 + review 行两字段 + 对象数组」；**删掉自建 tracker/service/runtime listener，改成平台 `modelSelection.lastUsed` 投影 + `tools/pre-execute` 一处门禁 + review 行 `currentRoute/usedRoutes`（投影 seed + header 更新 + assistant 证据）**；按 F-01/F-03/F-04/F-05/F-06/F-08 改 v2 后再开工。v1 原文不能直接实现：稳态轮无 `request/header` 会让自动复核首轮后停摆，且 rows 预算/ G05/R01/G06 账会红。
