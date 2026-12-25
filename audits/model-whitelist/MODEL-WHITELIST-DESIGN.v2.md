# 模型白名单模式（Model Whitelist）设计 v2（评审后修订 + 用户确认）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅当会话轮次实际模型命中白名单时，自动复核（skill 自动总结 / 记忆自动保存）才运行；不在名单的模型不能通过模型工具修改技能或记忆；白名单只允许 aux 模式；开关与多选模型白名单进入设置页 UI；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，HEAD `1f906523c`（0.78.0 已发布）；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审：v1（sha256 `3cf7dd262ac40888a15689363b41b33b9b3751beec294d5c04a3e78ee1a3024e`）经三位上下文独立评审；报告 `reviews/round-1/R1-protocol.md`、`R2-architecture.md`、`R3-product.md`；逐条回查与采纳见 `REVIEW-ROUND-1.md`。本文件为 v2；**无实现代码**。
- 状态：设计已按评审修订，待用户确认后另行排期实现/发布；不属于 0.78.0。

## 0.1 用户确认（2026-12-25，硬约束）

用户逐条确认以下产品取舍，设计主体不变，且以下不再作为未决项：
1. **空列表阻止开启**（已确认）：名单为空时开关回弹并提示先选择至少一个模型；模式关闭时可预先配置名单。
2. **不做搜索框**（已确认）：白名单模型面板只做按提供方分组的多选列表（滚动+勾选+保存）；第一版不做搜索/筛选/全选/清空全部/硬上限；以后目录变长可再补搜索。
3. **运行位置采用「阻止 + 提示，不自动改写」**（已确认）：白名单只支持「插件内辅助」；开启时若生效运行位置是「当前会话（调试）」则阻止并提示先改，不自动写 reviewMode；白名单开启期间改回「当前会话（调试）」被阻止；关闭白名单不自动回滚 reviewMode；手工配置 inject+白名单如实显示实际值+警告+「改为插件内辅助」动作。
4. **白名单放「会话回顾」卡最下面**（已确认）：独立子节「只允许指定模型自动整理（白名单模式）」置 review 卡字段末尾；不单独新增第 8 张卡/新 row/新模块；review 行缺失时功能随该模块静默关闭；标准安装（all/host）恒含该行。
5. **允许弱模型“看”与记录使用统计**（已确认）：名单外模型仍可只读/查看/搜索技能（以及读取记忆视图/技能列表），这些读取仍会写 usage/read-evidence 遥测；这不视为修改技能/记忆内容；白名单只阻止自动复核与 memory/skill_manage 写入；文档须写明该边界。

## 0. v1 → v2 关键修订（评审结果）

1. **轮次模型捕获改用实际提交的模型响应**：`request/header` 只在 initial/resume/change/series 追加，稳态同模型轮次没有该事件（`core/agent-loop/src/agent.ts:657-673`、`core/session/src/types.ts:386-395`）。v2 从本轮 `assistant/message.message.source.{provider,model}`（`agent.ts:549-575`；`core/llm/llm/src/message.ts:192-195`）累加实际使用路由；不依赖 `request/header`、不需要新增 tracker/服务/事件监听。
2. **工具写门禁改到平台公开 `tools/pre-execute` waterfall**（`core/tools/src/events.ts:18`、`contracts.ts:481-485`、`pipeline.ts:312-340`）：一个 platform adapter 拦截 `memory` / `skill_manage` 写调用，早于 approval/confirm/body，覆盖 native/PTC/aux；`rows/memory.ts`、`rows/skill-authoring.ts`、`rows/runtime.ts` **零改动**。直接调用模型归属读平台公开投影 `sessionProjections.getProjections(session,['modelSelection']).values.modelSelection.lastUsed`（`session-projection/src/index.ts:561-579`；`model-selection.ts:82-86`），aux 内由 pinned 模型（domain ALS）优先；取不到→fail-closed；删除 v1 的 `evolutionModelPolicy`/tracker/`lastRequestModel`/current() 回退。
3. **分层修正**：`domain/model-whitelist/`（纯策略 + AsyncLocalStorage，参考 `domain/skills/edit-round.ts`）；`platform/model-policy.ts`（只读 config/投影/ALS、注册 `tools/pre-execute`、组装 deny；不 import domain）；`rows/review.ts` 接线、传回调；pinned ALS 在 `ReviewService.run` 绑定（`domain/review/service.ts:565-568` 的 `runWithEditRound` 处）。
4. **aux 竞态与开启前旧队列**：PendingAux 携带 `model?: ModelRoute`；`deliverAuxReview` 执行前按 live 配置复检——模式开时无 pinned 或 pinned 不在白名单 → 不调 LLM、不发完成通知、`ackDelivery(false)`、记诊断；模式关时保留旧行为（有 pinned 用 pinned，否则 current() 回退仅用于旧 aux）。`reviewMode` 与白名单在 `deliver`/`turnEnd` 前后复检，杜绝已判 inject 仍注入。
5. **不自动改写 `reviewMode`**：开启白名单模式要求当前**生效** `reviewMode` 为 aux（默认）；为 inject 时阻止开启并提示先改「插件内辅助」，不跨字段写；模式开启时把运行位置改成 inject 的保存被拒绝（提示先关白名单模式）；手工配置 inject+白名单开：如实显示 inject + 警告 + 「改为插件内辅助」动作，运行时跳过自动复核（`reviewMode === 'inject'` 才判 requires-aux），写门仍生效。关闭白名单不回滚 reviewMode。
6. **空列表不再允许开启**：启用/保存时要求至少一个模型；模式开启中清空/恢复默认需确认并原子关闭模式或拒绝（§5.3）；运行时空/非法名单仍 fail-closed。
7. **UI 按平台 `ui-settings-subagent` 同型实现**：独立 `ModelWhitelistField` + controller（自持 draft/revision/conflict/回读/目录代际/刷新/冻结），不扩通用 `SettingsField` 的 `string|boolean` 草稿 union；放 review 卡**末尾**独立子节；`PARAM_CARDS` 仍提供两字段元数据；草稿规则、目录状态、保存中冻结、折叠保护、不丢已保存项全部锁死（§5）。
8. **预算/账重算**：只动 `rows/review.ts`（+16~23 非空行；迁出 `messageTextChars`/`emptyTurn` 19 行到 domain → rows 1489~1496）；`platform` 新增 ~60–85 行（余 109）；`domain` 新增 ~120–160 行（余 11072）；`createReviewPorts` 98/100 需压缩回 ≤100；`fn.ge80` 仅 1 余量、`SettingsPage` 80 行、`tests.maxSpec` 922/1000；G06/verify-parity 是冻结 360 条闭集，新增 2 E3 参数需要**显式 DCR/基线更新**（C2_PARAMS +2、99→101、E3 44→46、360→362、sha 重算、G06 259→261），不是只改 copy 计数（§6）。
9. **用户可见状态**：`review.view` 增加最小 `whitelist` 状态（mode/count/reviewMode/lastSkip），复核页按状态给白话说明；诊断给 plain 映射；不在全局设置卡展示“当前会话模型”；用户文案不出现 aux/memory/skill_manage 内部词（§4/§5）。
10. **保留的 v1 正确项**：按轮次实际模型（拒绝仅 `current()`）、精确 `{provider,model}` 对象数组、忽略 reasoningEffort、pinned aux、fail-closed、`PROTECTED` + `reason=model-whitelist` 复用（不新增 error code）、只读 `inspect/list/review` 放行、默认 off 无变化、merge 不管。

## 1. 范围、不变量与边界

### 1.1 需求（用户确认）

- **只做 all 范围**：白名单模式开启后同时限制：① 自动复核（`turn/end` 触发，含 skill 自动总结/记忆自动保存）；② 模型写工具 `memory` 与 `skill_manage` 的所有写操作。只读保留（§3.6）。
- 开关名 **「白名单模式」**，默认关闭；关闭时与 0.78.0 完全一致，无诊断噪声；关闭不删除已保存白名单。
- **强模型轮次触发、弱模型轮次不触发**：按轮次实际提交的模型判定；会话中途切模型，后续轮次按新模型。混合模型轮次（同一轮出现名单外模型）不触发。
- **只允许 aux 模式**：白名单开时自动复核仅 `reviewMode=aux` 可运行；inject 不运行自动复核；写门不受 reviewMode 影响。
- **UI**：开关 + 多选模型白名单（模型目录多选）在设置页；文案白话。
- **merge 命令不管**。

### 1.2 不变量

- **I1 关闭无副作用**：`modelWhitelistMode` 非 true（默认 false）→ 自动复核、旧 aux、工具调用、诊断全部原行为；列表仅保存不生效。
- **I2 强轮次才自动复盘**：自动复核仅当该轮 `assistant/message` 记录的所有实际模型路由都非空且在白名单内；任一不在/未知/混合含名单外 → 不触发、不调用 `review.turnEnd`、不增/耗债务、不推进完成计数、不注入；记录诊断。
- **I3 谁执行谁受限**：aux 由该轮最后一次 `assistant/message` 的模型 P 执行（pinned，不随之后切模型改变），且执行入口复检 live 配置；工具写调用用“本次调用所属模型”：aux 内为 pinned P（domain ALS），其他为 `lastUsed`（平台投影/最新请求头）；不用 `pending/current()`。
- **I4 写入失败不落盘**：写门在 `memory`/`skill_manage` 的 `tools/pre-execute` 以 `deny` 返回，早于 approval/confirm/body；不产生半写；threat/budget/approval/保护顺序不变。
- **I5 fail-closed**：模式开且模型未知、名单空/非法、配置异常、无 pinned、aux 执行时 pinned 不在名单 → 自动复核不运行；写调用拒绝。模式关闭时无视名单异常（保持关闭即原行为，但配置 schema 仍可报错，见 §3.2）。
- **I6 非模型写者不受限**：工作台/路由/命令、用户审批/拒绝、`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete`、curator 自动整理、merge、迁移、用户动作不拦；`skill`/`skill_search`/`memory` 读取视图/自动注入（只读）不拦。注意：`skill`/`skill_search`/`skill_manage inspect/list/review` 作为读取工具仍可能写 usage/read-evidence 遥测（`platform/tool-evidence.ts`），这不属于修改 skill 正文/记忆内容，文档明确。
- **I7 配置不丢**：目录加载/刷新/失败、只读、冲突均不自动改/清已保存名单；只有用户明确保存移除、或恢复默认（模式开时确认）才移除；面板草稿规则见 §5.3。
- **I8 不自动跨字段写**：白名单开关不改写 `reviewMode`；不新增 row/card/route/error code；不改平台源码/不要求新平台 API。

### 1.3 边界（写入用户文档/设置提示，不用全称句）

- 用户可见范围句：「不在名单里的模型不能直接改技能或记忆；它们在名单外时不会触发自动总结/自动保存」——不写「弱模型不会以任何方式修改」。
- 手动 `/evolution review`、`/evolution review --deep --skills`、`/evolution learn`：用户主动触发；自动门控不拦，若由非白名单模型执行写入，写工具门禁仍拒绝（弱模型绕不过）；真实模型/子会话行为待 Phase 0/验收。
- 手动命令 `/evolution merge` 及自动整理 curator：不在白名单范围（merge 按用户要求不管；curator 使用治理模型/活跃门控，不改）。**白名单模式与 `reviewEnabled=false` 同时存在**：自动复核关闭（原有总开关），写门仍生效。
- 工作台、`/evolution skill undo|restore` 等用户操作不受限；job 子会话已有 `job-child-read-only`；子代理按自己会话的轮次模型判定（继承/覆盖后的实际模型）。
- review 行未挂载/配置不可读时功能静默关闭（与现有 review 行缺席一致）；配置 schema 加载失败按平台既有行为，行可能不激活（Phase 0 记录）；运行解析异常时按模式开+非法名单 fail-closed（§3.2）。

## 2. 源码事实（评审后修正）

- **平台模型选择**：`ModelSelection {provider, model, reasoningEffort?}`（`core/agent/src/types.ts:79-86`）；`AgentModel.current()` = `pending ?? lastUsed ?? options`（`model-selection.ts:106-121`），**是下一步选择**；`modelSelection` 投影 `lastUsed` = 最近 `request/header` 的 `header.config`（`model-selection.ts:73-91`；wire `{lastUsed,next}`），由 agent-loop 注册（`agent-loop/src/index.ts:218`），公开读 `ctx.sessionProjections.getProjections(session,['modelSelection'])`（`session-projection/src/index.ts:561-579`）。
- **请求头不是每请求/每轮**：`agent-loop/src/agent.ts:657-673` 仅在首次/header 变化/startsRequestSeries 时 append `request/header`；`agent.ts:125` 标志实例期只置一次；`request/reconstruction` 测试证明同模型多轮/多 step 只 1 个 initial。**不能把 `request/header` 当轮次模型来源**。
- **每步实际模型**：`assistant/message` 在模型响应结算后、工具批次前追加（`agent-loop/src/agent.ts:549-575`）；`message.source = {kind:'model', provider, model, ...}`（`core/llm/llm/src/message.ts:192-195`；构造见 `createAssistantMessage`）。`session/event` 原样投递事件（`session-store/src/index.ts:481-494`；平台测试 `ctx.on('session/event')` 读取 request/header：`agent-loop/tests/contract-regressions.spec.ts:659-662`）；`normalizeSessionFeedEvent` 已映射 `assistant/message → assistant-message`（`tool-events.ts:400-420`）；`rows/review.ts:171-229` 的 listener 已处理 `assistant-message`，但当前在 `sessionAudited(sessionId)` 早退之后。**v2 在早退前无条件累计 route**。
- **写工具与策略点**：`memory` 工具全部为写（`rows/memory.ts:193-245`；读视图/注入不经过它）；`skill_manage` 14 actions（`domain/skills/skill-write-service.ts:51`），只读 = `inspect|list|review`，其余含 `feedback`/`extract`/`pin`/`unpin`/`create`/`update`/`patch`/`delete`/`write_file`/`remove_file`/`restructure` 为写；`tools/pre-execute` 为公开 waterfall（`core/tools/src/events.ts:18`；`exec` 带 `name`、已解析冻结 `arguments`、`agent`、`callId` 等 `contracts.ts:249-330`），`deny` 形状 `{kind:'deny', reason:string, info?:{name,code,reason?}}`（`contracts.ts:473-485`），在 ask/approval/guards/dispatch 之前执行（`pipeline.ts:312-340`），覆盖 native/PTC（`interception.spec.ts`、`ptc.spec.ts` 用例见 R2 报告）。模型可见失败文本 `Error: <reason>`；`info` 进 durable `tool/result.error.info`。
- **层级约束**：`verify-structure.mjs:72-83`：`platform` 只能 import `platform/shared/kernel`，`domain` 只能 import `domain/shared/kernel/diagnosis`；`rows` 可 import `rows/kernel/domain/platform/jobs/shared`。`RAW_EVENTS` G05 禁止 normalizer 外出现 `session/event` 等 raw 字面量（`verify-platform-contract.mjs:537,583`）；本设计不新增 raw session 监听（`rows/review.ts` 现有 `attachToolEvents` 已合规）。
- **对象数组配置先例**：平台 `model-selection-settings` 使用 `z.array(z.object(...)).volatile()`（R2 报告引用 `model-selection-settings.ts:34-39`；`ui-settings/tests/config-form.client.spec.ts:192`）；家族 `threatExemptLabels` 为 string array。仍列 Phase 0 集成验证（review 行）。
- **模型目录**：客户端 `ctx.remote.models.catalog()` 返回 `RemoteResult<ModelCatalog>`（`ui-model-selection/src/client/catalog.ts:57-69`；`ModelCatalog={default,routableProviders,groups[{id,name,models[{id,name,description?,badge?}]}],failures[{id,name,message}]}`，`api/settings-controller/src/types.ts:50-93`）；平台插件 inject `'remote','remote.models'`（`ui-model-selection/src/client/index.ts:109`）。家族首选可选 `ctx.inject(['remote','remote.models'],...)`/`ctx.get('remote.models')`；manifest `dsh.client.inject` 保持 6 项不变（`remote.models` 不是 manifest 包；G05 `CLIENT_INJECT` 不含）。**Phase 0 验证**；失败走 host 路由备选或停下确认（不降级为手输文本）。
- **ALS 先例**：`domain/skills/edit-round.ts:10-21` 用 `node:async_hooks`；`domain/review/service.ts:565-568` 在 `runWithEditRound` 绑定；`rows/skill-authoring.ts:225` 读取；`platform/confirm.ts:95-103` 是平台侧另一套。domain 内使用 `AsyncLocalStorage` 不违结构规则。
- **现有设置/模型/复核 UI**：`PARAM_CARDS` 7 卡 44 字段（review 8，`client/models/params.ts:118-128`）；`SettingsPage.tsx:12-82`、`SettingsCard.tsx:23-72`、`SettingsField.tsx:23-75`；`settings-ops.ts:17-50`；无 checkbox/多选原语（`client/ui/primitives/` 仅 Button/Switch/ErrorBoundary/cx）；`ReviewPage`/`ReviewViewPayload`（`shared/contract.ts:103`、`pages/Review.tsx:37`）；诊断 `AREA_PLAIN` 无 review（`models/diagnostics.ts:174,179`），`Diagnostics.tsx:118-122` 原样展示 detail。
- **预算/账**（实测）：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、total 44288/50000、files 275/380、maxFile 598/600（vault）、fn.ge80 29/30、row apply 160/200、`createReviewPorts` 98/100、`SettingsPage` 80、`tests.maxSpec` 922/1000 左右；`verify-parity.mjs:65` C2_PARAMS 闭集 99、`:152` EXPECTED_REQUIREMENTS=360、`:540` tier E3 44、`:659-661` e3Count 44；`commands/routes` 断言 99；`settings-save` 44/27/10/7；`config-schema` 44；`i18n` 44。

## 3. 核心设计

### 3.1 模型身份与配置

- 身份 `ModelRoute = {provider: string, model: string}`；忽略 `reasoningEffort`；展示名不参与匹配。
- 两个 `.volatile()` 字段（`review` 行，`platform/config-schema.ts:143+`）：
  - `review.modelWhitelistMode: boolean`，默认 `false`。
  - `review.modelWhitelist: array<{provider:string, model:string}>`，默认 `[]`。
- 持久化对象数组（不做字符串拼接/拆解）；UI 内部 key 用不透明 `provider + '\0' + model`（不解析）；normalize：trim、保序去重（按 `provider\0model`）、丢弃空值；非法结构（非数组、条目缺非空字符串、多余字段不要求但忽略）→ `invalid`；匹配用 Set。
- 运行时读配置：每次决策 live 读取；`readWhitelistConfig(config)`：
  - `modeRaw = config.get('review.modelWhitelistMode')`：`undefined|false` → off；`true` → on；**其他值 → on+invalid**（不把 `"true"` 等当 false 放行）。
  - `listRaw = config.get('review.modelWhitelist')`：`undefined` → []；合法数组 → normalize；否则 invalid。
  - 模式 on 且（`invalid` 或空列表）→ 拒绝所有自动复核/写（reason `config-invalid` / `empty-list`），诊断一次/按跳过记录（避免刷屏可接受）。
  - 模式 off → 功能关闭（不因列表非法而拒绝；schema 自身会校验部署配置）。
- 默认值不写入部署 patch/生成物；不改 `gen.mjs`/row 行数；`gen-platform-line` 无关。

### 3.2 自动复核：轮次捕获与门控（`rows/review.ts` + domain 纯策略）

- **无条件 route 捕获**（不依赖白名单开关、不依赖 `sessionAudited`、不依赖 `reviewEnabled`）：
  - 在 `routes/review.ts` 的 `listener` 最前（`normalizeSessionFeedEvent` 之前或之后均可，但必须在 `sessionAudited` 早退前）处理：
    - 原始 `turn/start`：为该 `sessionId` 建立/重置轮次记录 `{started:true, routes:[], last:undefined}`（与消息累加器分开，`TurnAccumulatorStore` 同类 TTL/cap；turn-end/dispose 清理）。
    - 原始 `assistant/message`（或归一化 `assistant-message`）：取 `data.message.source`（`{kind:'model',provider,model}`）；校验非空字符串；保序去重加入 `routes`，更新 `last=route`。若该轮记录不存在（插件在轮中加载）：创建 `{started:false,...}` 并照常累计，但保留 `started:false`。
    - `turn/end`：在现有 `sessionAudited`/`reviewEnabled` 流程前，读取该轮 route 记录；白名单开时按 §3.3 判定；判定结果与 pinned `last` 传给 `deliver`。记录随后删除（无论是否 audited）。
    - 插件若在 turn/start 前加载（正常），`started:true`；若插件在轮中加载，`started:false` → 白名单开时该轮 fail-closed（`model-unknown`，下一次 turn/start 恢复）；直接工具门不受影响（读投影，见 §3.3）。
  - 不新增 raw session 监听：复用 `rows/review.ts:230-232` 现有 `attachToolEvents`；不扩展 `request/header` normalizer（assistant/message 已归一化，listener 已有分支；原始 `turn/start`/`assistant/message` 可用归一化 kind 读取；`started` 判断：若记录不存在则 started:false；`turn-start` 建立 started:true；归一化已足够，不需要 raw 字面量）。**注**：若在 `sessionAudited` 早退前执行，需把归一化放在早退前；`normalizeSessionFeedEvent` 不消耗/无副作用，可安全提前；`attachToolEvents` 已只订阅一次。
  - 为什么不采用 request/header：§2；为什么不用 projection `lastUsed` 做轮次集合：它只给最后一次请求，无法识别混合轮次；`assistant/message.source` 覆盖每个已提交模型步骤（含发起工具的步骤），且对失败未提交尝试不计（未产生写入）。`P` = 本轮最后一条 assistant/message 的 `source` route。
- **判定（`domain/model-whitelist/policy.ts` 纯函数 `evaluateTurn`）**：
  - 返回 `{kind:'off'}`（配置非 true）或 `{kind:'allow', model:P}` 或 `{kind:'skip', reason:'requires-aux'|'model-unknown'|'empty-list'|'config-invalid'|'not-allowed', models:[...]}`。
  - 模式 on 时：
    - `reviewMode === 'inject'`（严格等于注入；缺失/非法按 aux，与 `domain/review/service.ts:66-67` 同口径）→ skip `requires-aux`。
    - `reviewEnabled === false` → 保持原逻辑（不触发、不记白名单 skip；写门仍生效）。
    - `started === false` 或 `routes.length === 0` 或 `last` 缺失 → skip `model-unknown`。
    - 名单 invalid → `config-invalid`；空 → `empty-list`；任一 route 不在 Set → `not-allowed`（附 routes）。
    - 全部通过 → allow，pinned = `last`。
  - 模式 off → off（现有逻辑）。
- **`deliver` 集成**（`rows/review.ts:131-169`）：
  - 白名单开时，在调用 `review.turnEnd` **之前**同步评估（`review.settings()` 或 live config 读一次 `reviewEnabled/reviewMode`；纯函数判定不 await）。skip → 记录诊断（`host.diagnostics.record('review',{code:'review.model-whitelist-skip',detail})`）、清理本轮消息 accumulator/route 记录、直接 return；**不调用 `review.turnEnd`**（不推进 cadence/completion 计数、不增/耗债务、不设 notice、不改变 one-shot）。off → 原逻辑不读/不记额外信息。
  - allow → 继续调用 `review.turnEnd`；若返回 `plan` 且 `plan.mode==='aux'` → `auxQueue.push(sessionId, plan, turn, acc.messages, pinned)`；若返回 `plan.mode==='inject'` 而当前 live 配置仍 whitelist on（模式在 turnEnd 前后被切成 inject 的竞态）→ **不注入**；`review.ackDelivery(sessionId, plan, false)`；记录 `review.model-whitelist-requires-aux`；return。若白名单在 turnEnd 后已变 off → 按现有逻辑执行（以 live 为准；模式已关，不拦）。非 completed 的 turn 保持现有 `review.turnEnd` 流程（不会产 plan）；诊断只对 completed 白名单 skip 记录（避免 aborted 噪声）。
  - **aux 执行复检（`domain/review/aux-delivery.ts`）**：`deliverAuxReview` 接收 `model?: ModelRoute`；在 `agents.get`/`createPorts` 前读取 live whitelist config：
    - 模式 on：`route = model`；若 `!route` → 不调 ports/LLM；`review.ackDelivery(sessionId, plan, false)`；诊断 `review.model-whitelist-skip reason=no-pinned`；return（无通知）。若 `!allowed(cfg, route)` → 同上，reason `empty-list|config-invalid|not-allowed`；return（不调 LLM、不发 completed 通知）。若允许 → `createPorts(llm, agent, tools, route)` 并把 route 传 `review.run({modelRoute})`。
    - 模式 off：`route` 有值则传（保留强轮次 pinned），否则传 undefined 走旧 `current()` 行为；不重新门控。
  - `auxQueue.PendingAux` 加 `model?: ModelRoute`；`push` 末参；每会话仍只保留最新 pending（现有语义）；`model` 与 plan 同生命周期。
  - `ReviewService.run` 增可选 `modelRoute`；`domain/review/service.ts:565-568` 在 `runWithEditRound` 处同时 `runWithReviewModel(modelRoute, ...)`（仅当 modelRoute 有值；无值旧行为）；`platform/review-aux.ts` 的 `createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? agent.model.current()` 作为 `llm.stream` 的 provider/model 与 assistant prefix source（既存 `:66,:79-86`）；保持函数 ≤100 行（当前 98，需压缩/抽 helper，见 §6）。
  - 通知：skip 发生在 `review.run` 之前 → 不会产生 `reviewNotice` completed 通知；已存在的旧通知窗口逻辑不变。

### 3.3 工具写门禁：`tools/pre-execute` + 投影/ALS

- **注册**：`platform/model-policy.ts` 导出 `attachModelPolicyGate(ctx, deps)`；由 `rows/review.ts` 的 `apply` 调用一次（review 行在 all+host 都有；若 review 行缺席，白名单配置/门禁同时缺席，与 review 自动复核一致；文档边界写明）。`attach` 在 `ctx.effect` 中 `ctx.on('tools/pre-execute', handler)`；用结构类型 `on?`（参考 `platform/tool-events.ts:352`）；不新增 raw event 字面量；`ctx` root 监听（unscoped）接收全部 agent 的工具调用（native/PTC 嵌套/aux；Phase 0 验证）。
- **deps**：`{config, get, diagnostics, decide, currentReviewModel}`；`get` 为 `safeGet(ctx)` 风格读取 `sessionProjections`；`decide` 为 domain 纯函数 `evaluateToolCall`/`classifySkillAction`；`currentReviewModel` 为 domain `currentReviewModel`（rows 导入后作为回调传入）——platform 不 import domain。
- **handler**（waterfall `(exec, next)`）：
  1. 读 `cfg = readWhitelistConfig(config)`；若 mode off → `return next()`（零开销/零诊断）。
  2. 只处理 `exec.name === 'memory'` 或 `'skill_manage'`；其他工具 → `next()`。
  3. `skill_manage`：从 `exec.arguments`（已解析对象，不二次 JSON.parse）取 `action`；`action ∈ {'inspect','list','review'}` → `next()`；其他（含缺失/未知 action/非字符串；`feedback`/`extract`/`pin`/`unpin` 等）→ 进入写门；`memory` 全部进入写门。
  4. 路由解析（`domain/model-whitelist` 纯 `resolveCallRoute`）：
     - 先 `currentReviewModel()`（aux 内 pinned，ALS）→ 若存在用之；
     - 否则读 `sessionProjections.getProjections(exec.agent?.session, ['modelSelection'])?.values?.modelSelection?.lastUsed`（通过 `deps.get('sessionProjections')`；结构 `{getProjections?}`；异常/缺失→undefined）；若仍无，再尝试 `exec.agent?.session?.requestHeader?.()?.config`（同一最新请求头；Phase 0 验证）；
     - 仍无 / provider/model 非空字符串不成立 → route=undefined（不读 `current()`）。
  5. 判定 `decide(cfg, {tool, action, route})`：
     - route undefined → deny reason `model-unknown`；
     - cfg invalid → `config-invalid`；空名单 → `empty-list`；不在名单 → `not-allowed`；
     - 否则 allow → `next()`。
  6. deny：记录诊断 `model-whitelist.tool-denied`（detail 结构化/安全截断）；返回 `{kind:'deny', reason: <model-facing text>, info:{name:'EvolutionError', code:'PROTECTED', reason:'model-whitelist'}}`。**不调用 next()**，因此 body/confirm/approval/threat 都不执行。模型可见文本（reason）示例：
     - `[PROTECTED] Current model "<provider>/<model>" is not in the Evolution whitelist; this memory write was blocked. Open Settings → Evolution → 会话回顾 → 白名单模式 to add the model or switch models. (tool=memory, model=<route>)`
     - skill_manage 写明 `action=<action>` 与「不能修改技能」；model-unknown 写「无法确定本轮模型」。
     - 不在会话里注入通知；仅工具失败结果自然回到会话（模型/用户可见）。
- **辅助函数**（domain 纯）：
  - `classifySkillAction(args): 'read' | 'write'`：只读集合 `inspect,list,review`；其余/未知/缺失 → `write`（fail-closed）。
  - `resolveCallRoute({pinned, lastUsed, requestHeader})`；`evaluateToolCall(cfg,{tool,action,route})` → `{allow, reason?, info?}`。
  - 不修改 `memory`/`skill_manage` 的 `MEMORY_TOOL_DESCRIPTION`/`SKILL_MANAGE_DESCRIPTION`/schema/资产（`check-assets` 不变）。
- **ALS 与 aux**：`domain/model-whitelist/context.ts`：`const store = new AsyncLocalStorage<ModelRoute>()`（Node builtin，参考 `domain/skills/edit-round.ts`）；`runWithReviewModel(route, fn)` / `currentReviewModel()`。`ReviewService.run` 在 `runWithEditRound` 外层同时包 `runWithReviewModel(modelRoute, ...)`（`domain/review/service.ts:565-568`；仅 modelRoute 存在）；`aux-delivery` 把 pinned 传给 `run`；`platform/review-aux` 的 `tools.execute` 在 `review.run` 调用栈内执行 → pre-execute handler 通过 rows 传入的 `currentReviewModel` 读到 P；直接/PTC 工具无 ALS → 投影 lastUsed。多会话并发由 ALS 隔离（Phase 0 验证）。
- **为什么不用 per-tool execute/domain 写层**：见 §7；pre-execute 单点覆盖、正确时序、rows 零改动/预算闭合。

### 3.4 `reviewMode` 与 aux-only（无自动改写）

- 运行时：`reviewMode === 'inject'` 且白名单 on → `deliver` 不规划/不注入自动复核（skip `requires-aux` + 诊断）；写门照常（不因 inject 失效）。缺失/非法按 aux（与现有 service 同口径）。
- UI：
  - 白名单模式开时，`运行位置` 选择 `inject` 被阻止保存，内联 `role=alert`：「白名单模式只支持『插件内辅助』。请先关闭白名单模式，再改运行位置。」；不改配置。
  - 开启白名单模式时若当前**生效** `reviewMode` 是 inject：不提交，alert：「白名单模式只支持『插件内辅助』。请先把运行位置改为『插件内辅助』。」；不自动改 reviewMode。
  - 若配置侧遗留 mode=on + inject：字段如实显示存储值 inject；显示警告与按钮「改为插件内辅助」（保存 reviewMode=aux 单字段）；复核页显示「白名单模式只支持插件内辅助，自动复核当前不会运行」；写门仍生效。
  - 关闭白名单不自动改 reviewMode（保留 aux/inject 原值；若此前用户手动改过 aux 也保留）；提示说明不自动回滚。
  - `SettingsCard`/`SettingsField` 显示的是快照 `effectiveValue`（value/base 合并），不伪造 aux。

### 3.5 空列表、非法配置与启用校验

- 启用白名单模式要求**已保存**列表非空且合法（不是面板中未保存草稿）：空 → 不提交、开关回弹、alert「先选择至少一个模型，再开启白名单模式。」并展开选择面板；`reviewMode=inject` → 上述阻止；两者同时不满足按序提示（先运行位置/先选模型）。
- 模式开启中保存空草稿（取消所有勾选）→ 不提交，保留草稿/面板、alert「至少保留一个模型；或先关闭白名单模式。」；字段级「恢复默认」在模式开时 → 确认（「关闭白名单模式并清空模型白名单？」）；确认后一次 mutate `[unset modelWhitelist, set modelWhitelistMode=false]`（原子，避免半开）；取消不变。
- 模式关闭时列表可编辑/可空；恢复默认直接 unset（原语义）。
- 运行时仍防御：模式 on + 空/非法（手工改配置/schema 不拦）→ deny-all + 诊断 `empty-list`/`config-invalid`；开关显示与警告（§5.4 状态句）。

### 3.6 只读、手动与边界路径

- 只读保留：`skill_manage` 的 `inspect/list/review`、`skill`、`skill_search`、`memory.view`、`/evolution params`、工作台读取；不因白名单拒绝。注意：读取工具仍写 usage/read-evidence 遥测（非内容修改），文档说明。
- 手动 `/evolution review`、`--deep`、`/evolution learn`：不自动触发；手动提示由当前模型处理，写工具仍过 pre-execute 门（弱模型写被拒）；`--deep`/learn 的 subagent job 是否经过 memory/skill_manage 或直接 domain 写，Phase 0 核查并锁定（若直接 domain 写且模型为非白名单，需明确不构成绕道或补门；不默认双轨）。
- 手动 `/evolution merge`、curator 自动整理、工作台/路由/命令/审批/迁移、`/evolution skill undo|restore`：不拦（I6；merge 按用户要求不管）。
- 子代理：按自身会话 `assistant/message` 路由判定自动复核；工具调用按自身会话投影 lastUsed；job 子会话已有只读保护。
- PTC：`memory`/`skill_manage` 嵌套调用经 `tools/pre-execute`；投影/ALS 归属见 Phase 0；aux 允许集不含 `run_code`（`aux-delivery.ts:35`），不做“PTC 内 aux”过度声明。

### 3.7 失败/竞态行为矩阵（规范）

| 场景 | 自动复核 | 直接模型写（memory/skill_manage 写） |
|---|---|---|
| 白名单 off（默认） | 原行为，零诊断 | 原行为 |
| on；单模型轮次=名单内 | 触发；aux pin P=最后 assistant 路由 | 调用所属模型=名单内 → 允许 |
| on；单模型轮次=名单外 | 不触发；无债务/无计数变化；诊断 not-allowed | 拒绝（pre-execute deny）；无写入 |
| on；混合轮次（轮内任何 assistant 路由含名单外） | 不触发；诊断 not-allowed（列全部 routes） | 每次调用按该次所属模型（lastUsed/ALSP）分别判定 |
| on；轮中插件加载（started=false）/无 assistant 消息/无模型 | 不触发；model-unknown | 直接工具仍按 lastUsed（若可得）；未知→拒绝 |
| on；名单空/非法配置 | 不触发；empty-list/config-invalid | 拒绝（empty-list/config-invalid） |
| on；`reviewMode=inject` | 自动复核跳过（requires-aux）；不注入 | 写门仍生效（按模型） |
| on；旧 aux 在开启前入队（无 pinned）到期 flush | 跳过（no-pinned），不调 LLM、不发通知、ack(false) | — |
| on；pinned P 排队期间被移出名单 | 执行前跳过（not-allowed），不调 LLM/不发通知/ack(false) | — |
| on；强轮次入队后用户切弱模型 | 继续用 pinned P 执行（合法）；通知/结果按 P | 新弱模型直接调用被拒；aux 内 pinned P 通过 ALS 放行 |
| on；aux 执行中把 P 移出名单 | 已开始的调用可能已写部分；后续 pre-execute 每次 live 检查→拒绝并诊断（不保证回滚已写） | 同左；文档说明改名单对进行中复盘的边界 |
| on；强轮次 `reviewEnabled=false` | 不触发（原逻辑）；不记白名单 skip | 写门仍按模型 |
| on；`sessionScoped=true` chat 隐藏家族工具 | 现有 sessionScoped 跳过；route 仍无条件累计 | 工具不可见；强行调用按写门 |
| on；手动 review/learn/deep | 自动门控不拦；写调用按模型（弱模型被拒） | 按模型 |
| off→on | 后续 completed 轮生效；旧 pending debt 由下一允许强轮按现有 turnEnd 处理（pinned=该轮最后 assistant 路由） | 下次调用生效 |
| on→off | 后续轮原行为；已入队带 pinned 的 aux 仍用 pinned；无 pinned 走旧 current() | 立即原行为 |
| 模式 on + 手工 inject，再切 off | 恢复 inject 原行为 | 同左 |
| 用户操作/工作台/命令/审批/curator/merge/迁移 | 不涉及 | 不拦 |
| 读取工具 skill/skill_search/skill_manage inspect/list/review | 不拦 | 允许（可能写 usage/read-evidence 遥测） |

## 4. 可观测性与用户可见状态

- 诊断（`host.diagnostics.record`，现有诊断页/doctor 数据源；不新增路由）：
  - `review.model-whitelist-skip`：detail 结构化短串/JSON（如 `{reason,models,allowed}`；安全截断 ~240 字符；models 用 `[provider,model]` 避免分隔歧义）；reason ∈ `requires-aux|model-unknown|empty-list|config-invalid|not-allowed|no-pinned`。
  - `model-whitelist.tool-denied`：detail `{tool,action?,model,reason}`；截断。
  - 模式 off 不记任何诊断。
- `review.view` 最小扩展（`shared/contract.ts:103` `ReviewViewPayload` 与 row `view()`/`ReviewPage`）：
  - `whitelist?: { mode: boolean; count: number; reviewMode: 'aux'|'inject'; lastSkip: { reason: string; models: string[]; action?: string; at: number } | null }`；`lastSkip` 为进程内最近一次白名单跳过/拒绝（不持久化；重启清空；不外泄用户内容；不写会话消息）。
  - `ReviewPage` 状态句（不显示当前会话模型）：off→现有；on+aux+名单 N→「自动复核已开启 · 仅白名单模型（N 个）」；on+inject→「白名单模式只支持『插件内辅助』，自动复核当前不会运行」；有 lastSkip→「最近一次跳过：…」白话原因；`reviewEnabled=false`→「自动复核已停用；白名单模式只限制模型写技能/记忆」。
  - 诊断页：`AREA_PLAIN` 加 `review`/`model-whitelist` 可读名；`Diagnostics.tsx` 对白名单 codes 展示白话（从结构 detail 或映射 reason），不直接糊 `reason=...`；未知 detail 回退原文。
- 设置页：卡末尾独立子节、状态句、目录/保存状态；不显示“当前会话模型”（多会话误导，R3）；不弹窗常驻。

## 5. UI 设计（形态、规则、状态）

### 5.1 放置与文案（不出现内部词）

- 保留 7 张卡；`review` 卡（会话回顾）**末尾**新增独立子节「只允许指定模型自动整理（白名单模式）」；卡 hint 改为同时说明复核与模型写入限制（「自动复核的检查间隔、运行位置与通知；还可只允许指定模型自动总结技能与保存记忆。」）；现有 8 字段顺序不动；子节 2 字段（共 10 项）。
- 用户可见文案用「插件内辅助」代替 aux；「记忆/技能」代替 memory/skill_manage；不写「弱模型不会修改 skill 和记忆」全称句。
  - 子节说明：「开启后，只有下面选中的模型能自动总结技能、保存记忆；其他模型不能直接改技能或记忆。仅在需要把自动整理限制在少数模型时使用，平时保持关闭。」
  - 范围小字（可折叠/次要）：「不影响：工作台/命令里的操作、待批确认、自动整理、合并。判断按每一轮实际使用的模型；一轮里用过名单外的模型，本轮不会自动总结。名单内轮次触发后，由该轮最后使用的模型执行；之后切换模型，已开始的复核仍按原模型运行。子代理按它自己用的模型判断。」
  - 「白名单模式」开关：hint 两句（同上）；「白名单模型」：hint「白名单模式下生效。可多选；没选任何模型不能开启。已保存但当前目录里找不到的模型会保留，直到你移除或恢复默认。」
- 开关与列表：字段级 `恢复默认` 沿用现有位置；`reviewMode` 提示「白名单模式只支持『插件内辅助』；关闭白名单模式后可改回『当前会话（调试）』。」。

### 5.2 `ModelWhitelistField` + controller（独立、参照平台先例）

- **组件/状态**：`ModelWhitelistField`（展示：label/hint/摘要/按钮/字段级恢复默认） + `model-whitelist-controller`（草稿、目录、revision、冲突、回读、代际、保存中冻结；各函数 <80 行）。`SettingsCard` 对 `field.control === 'modelList'` 单独渲染；**不扩** `SettingsField` 的 `string|boolean` 草稿 union；`PARAM_CARDS` 仍含 `modelWhitelistMode`（switch）与 `modelWhitelist`（modelList）两字段用于元数据/计数；`settings-ops.ts` 新增 `saveRoutesAction`（或组件回调）直接 `mutate([{op:'set',path:['modelWhitelist'],value:routes}], draftRevision)`，不改 `saveFieldAction` 签名；`SettingsPage` 只增保存/通知接线，保持 ≤100 行。
- **摘要展示**：字段行显示已选模型（`provider name / model name`；不可得时原始 ids）+「选择模型」按钮；空→「未选择模型」；模式关→「已选 N 个 · 暂不生效」；模式开→「当前效果：仅这 N 个模型能自动复核；其他模型不能改技能或记忆」（`reviewEnabled=false` 时改为「自动复核已停用；白名单模式只限制模型写技能/记忆」）。chips 只读不删（删除统一在面板勾选+保存，避免两种语义）。
- **面板**：内联展开（非 modal/portal，避免平台 Modal token 陷阱）；`role="group" aria-label="选择白名单模型"`；触发按钮 `aria-expanded/aria-controls`；`max-height: min(60vh, 360px)` 内滚、底部按钮固定；按 provider 分组（`groups` 顺序）列出原生 checkbox + model.name + id + 可选 badge；已选项默认勾选；`已选 N` `aria-live=polite`；Esc 关闭（保存中不响应）；关闭/保存后焦点回按钮；无焦点陷阱；390px chips 换行/长 id 断行；按钮触达 ≥44px；8 语。
- **不做（MVP 砍）**：搜索框、已选筛选、全选、清空全部、硬长度上限、面板内关闭 X、面板内恢复默认、设置卡“当前会话模型”。目录通常一屏；后续如需搜索，按平台搜索规则另行加入。
- **草稿规则（锁死）**：
  1. 打开面板时 `draft = 当前已保存 routes`（不是目录勾选结果）；所有已保存 route 均在草稿内，无论目录是否认识。
  2. 目录加载/刷新/失败只影响标签与可新增候选，**绝不改 draft**；打开后刷新不重置用户勾选。
  3. 只有取消勾选已保存/未知条目并「保存」、或字段级恢复默认（模式开时确认）才移除；打开后不操作直接保存=原样写回（幂等）。
  4. 目录失败时已保存条目仍显示可移除；`保存` 可用（保存草稿中的已保存集合）；绝不清空。
  5. 保存中整个面板冻结（勾选/取消/保存/取消/Esc/字段级恢复默认禁用）；按钮「保存中…」；失败保持面板/草稿并内联 `role=alert`；revision 冲突用现有文案「设置已被其他改动更新，请查看最新值后再保存。」并保留草稿。
  6. 卡片折叠/卸载面板（`SettingsCard` 折叠会卸载）：有未保存草稿时阻止收起并提示「选择模型面板还有未保存的修改」；或应用级保存草稿——推荐阻止收起（简单确定）；Esc/取消丢弃草稿可关闭。
  7. 打开面板时捕获 `draftRevision = snapshot.revision`；保存与恢复默认用该 revision；保存后回读校验（`matchesHost`）失败显示失败、保留草稿/面板；`saveGeneration`/`catalogGeneration` 防陈旧响应覆盖；form 变 not writable 时关闭面板并禁编辑。
- **模型目录状态**（`client/platform/model-catalog.ts`，opt-in `remote.models.catalog()`，解包 `RemoteResult`）：
  - 懒加载（打开面板/卡展开时）；刷新按钮；加载中显示「正在读取模型目录…」；已保存条目正常显示 ids（不标不可用）。
  - 整体失败/无服务：「模型目录读取失败，暂时无法核对已保存的模型。已保存的模型不会丢失；可以重试。」+ 重试；不标不可用；可保存已保存集合/移除。
  - provider 在 `failures`：该 provider 提示「这个提供方的模型目录读取失败，暂时不能从这里新增；已保存的仍保留。」；其条目显示「暂时无法核对」。
  - 目录 ready 且 provider 正常但 route 找不到：单独分组「已保存但当前目录里找不到（N）」+「仍会生效；不想保留就取消勾选后保存。」
  - 目录 ready 但 groups 为空：「当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。」（非错误）。
  - 无 `remote.models` 服务：同整体失败语气「当前版本读不到模型目录，暂时不能在这里选择模型；已保存的不会丢失。」
  - `failures` 汇总在面板底部（可展开 message，不逐条刷屏）。已保存但不在目录的 route 不自动删除；目录顺序不写回配置。
- **空列表/联动**：§3.5；启用空列表→开关回弹+alert+展开面板；模式开中取消所有勾选保存→拒绝保留草稿；恢复默认模式开→确认后原子 `[unset list, set mode false]`。

### 5.3 交互流程（状态机摘要）

- 白名单开关 toggle：
  - off→on：读当前保存值（非草稿）：若 `reviewMode` 生效值为 inject → alert「先改运行位置为插件内辅助」不提交；若已保存列表空/非法 → alert「先选择至少一个模型」展开面板，不提交；否则 `mutate([set mode=true])`（不改 reviewMode），成功 notice「已开启白名单模式。」；失败回弹、内联错误。
  - on→off：`mutate([set mode=false])`；不改 reviewMode/列表；notice「已关闭白名单模式；已保存的模型名单保留。」。
- `reviewMode` 修改为 inject 时：若白名单 on → 阻止保存+alert（先关白名单模式）；否则原逻辑。
- 模型列表保存：`modelList` 走 `saveRoutesAction`；开启模式且草稿为空→阻止；否则保存；成功关闭面板、notice「已保存。」、`invalidateConfig('review')`；失败/冲突按 §5.2。
- 列表恢复默认：模式 off→直接 unset；模式 on→确认后原子 unset list+set mode false。

### 5.4 用户状态句（复核页/设置/诊断）

| 状态 | 设置卡 | 复核页 | 诊断/工具结果 |
|---|---|---|---|
| off | 白名单模式 已关闭；白名单模型 未选择/已选 N（暂不生效） | 原样 | 无白名单诊断 |
| on + aux + 名单 N | 当前效果：仅这 N 个模型能自动复核；其他模型不能改技能或记忆 | 自动复核已开启 · 仅白名单模型（N 个） | 跳过/拒绝有白话原因 |
| on + inject（手工配置） | 警告：白名单模式只支持「插件内辅助」，当前运行位置不会自动复核 + 按钮「改为插件内辅助」 | 同警告 | 跳过 requires-aux |
| on + reviewEnabled=false | 当前效果：自动复核已停用；白名单模式只限制模型写技能/记忆 | 自动复核已停用 | 写拒绝有记录 |
| on + 空/非法（配置侧） | 警告：名单未选择/配置无效，所有模型都会被拒绝自动复核与写入 | 未选择模型/配置无效：… | 跳过/拒绝对应 reason |
| 弱模型写被拒 | 同上 | 同上；最近跳过/拒绝记录 | 模型收到 `Error: [PROTECTED] …`；durable `info.code=PROTECTED, reason=model-whitelist`；DB/file 无变化 |
| on + 弱/混合轮次 | 同上 | 同上；最近跳过=原因与 routes | 无自动复核、无通知；诊断记录 |
| 目录状态/保存中/只读 | 按 §5.2 文案；只读时全部禁用 | — | — |

## 6. 分层、预算与账（必须按此落地）

### 6.1 最小架构（R2 F-04 修订）

```
domain/model-whitelist/           新（domain 余 11k；纯逻辑 + Node ALS，不 import platform/shared-node）
  model.ts        ModelRoute / ModelWhitelistConfig / 常量
  policy.ts       normalizeWhitelist / readWhitelistConfig(raw) / allowed / classifySkillAction /
                  evaluateTurn / evaluateToolCall / resolveCallRoute（纯函数）
  context.ts      AsyncLocalStorage<ModelRoute>；runWithReviewModel / currentReviewModel
domain/review/service.ts          改：run 增可选 modelRoute；runWithEditRound 处一并 runWithReviewModel（~4 行）
domain/review/aux-delivery.ts     改：接收 model；execution 前 live config 复检（no-pinned/not-allowed skip）→ ack(false)+diag；传 route 给 createPorts/run
domain/review/aux-queue.ts        改：PendingAux.model；push 多一参
domain/review/turn-accumulator.ts 新：迁入 rows/review.ts 的 messageTextChars/emptyTurn（19 非空行）+ 纯 route 记录类型（可选）
platform/model-policy.ts          新（~60–85 行，platform 余 109）：attachModelPolicyGate(ctx,deps) 注册 tools/pre-execute；读 config/投影/ALS 回调；组装 deny+diagnostic；不 import domain
platform/review-aux.ts            改：createReviewPorts(llm,agent,tools,selection?) 保持 ≤100 行（当前 98；压缩/抽内部 helper）
platform/tool-events.ts           不改（assistant/message 已归一化；无新 raw 字面量）
rows/review.ts                    唯一改动的 row：无条件轮次 route 记录（早退前）、deliver 门控、pinned 传 auxQueue、attachModelPolicyGate 接线
rows/runtime.ts / memory.ts / skill-authoring.ts  不改
client/platform/model-catalog.ts  新：opt-in remote.models.catalog() 解包/缓存/代际/错误态
client/models/params.ts           改：+2 字段（review 8→10）；ParamControl 加 'modelList'；controlText/invalidReason/saveOps 不需数组分支（组件自持）
client/i18n/param-copy.ts         改：+2 字段 8 语 label/hint
client/workbench/settings/ModelWhitelistField.tsx + model-whitelist-controller.ts  新：独立组件/controller（函数 <80）
client/workbench/settings/SettingsCard.tsx  改：modelList 分支；折叠保护
client/workbench/settings/SettingsPage.tsx  改：saveRoutesAction/通知接线（保持 ≤100 行）
client/workbench/settings/settings-ops.ts   改：+saveRoutesAction（不改现有 saveFieldAction 签名）
client/workbench/pages/Review.tsx / models/diagnostics.ts / pages/Diagnostics.tsx  改：whitelist 状态句 / 白话诊断
client/styles/extra.css.ts（或新样式文件）  改：面板/标签少量样式
shared/contract.ts                改：ReviewViewPayload.whitelist；PARAM_CATALOG +2（review E3 live；legacy=target）；
                                  PARAM_CATALOG 注释口径改为「旧 99 映射 + 2 个 1.0 新增 E3 参数」
```

- 依赖方向：`rows/review` → domain（policy/context）+ platform（attach）；platform/model-policy 通过 deps 回调使用 domain 决策，不 import domain；domain 不 import platform；client 只 import 自身/shared/ui-primitives（无平台包 import、无 raw fetch）。
- 无新 row、无新服务名、无新路由、无新 error code、无新平台 API；`review` 行缺席→白名单/自动复核一并缺席。

### 6.2 预算账（实现前/每个 commit 复跑 `verify-budget --json`；不偷改 LIMITS）

- rows：1492/1500（余 8）→ 迁出 `messageTextChars`（16）+ `emptyTurn`（3）到 `domain/review/turn-accumulator.ts`（余 27）→ `rows/review.ts` 净增 +16~23（route 记录 ~6-9、deliver 门控 ~4-6、import 1-2、attach/回调 ~2-3、auxQueue 参数 0-1）→ **1489~1496 ≤1500**；`apply` 160→≤200（不加≥80新函数）。
- platform：3891/4000（余 109）→ 新增 ~60–85（model-policy）；review-aux `createReviewPorts` **98/100**：加参数/改两处 model 取值若不增行或≤100；若超，先抽内部 helper/压缩至 ≤95；若仍超 → 把纯判断移 domain `decide`，不动 LIMITS。
- domain：余 11,072 → 新增 ~120–160 行，充足。
- shared：余 53 → review view 类型若干行 + PARAM_CATALOG 2 行 + 注释改写；预计 ≤20 行；若超先精简类型/注释，**不新增 shared 运行逻辑**。
- client：余 1,808 → 新组件/controller/port/分支/文案预计 500–800 行；`fn.ge80` 余 1 → 新函数全部 <80（目标 0 个新 ≥80）；`SettingsPage` 现 80 → 保持 ≤100；`SettingsField` 不改类型 union；单文件 ≤600（不要靠近 vault 598）；`tests.maxSpec` 新 spec <1000 行可拆多个 spec。
- 任何超出：停下走显式预算/DCR 决策，不私改 `LIMITS`；不新增 half-implemented fallback。

### 6.3 需同步的计数、基线与文档（G06 是冻结闭集）

- **G06/verify-parity 基线（显式 DCR/决定）**：`verify-parity.mjs:65` `C2_PARAMS` 追加 2 个 1.0 新 E3 参数（注明非 C2 旧参数）→ 101；`EXPECTED_REQUIREMENTS` 360→**362**、`EXPECTED_IDS_SHA256` 重算；tier 期望 `E1 14 / E2 39 / E3 46 / E4 2`；`e3Count` 44→46；`e3Ids`/copy 覆盖 46；G06 计数 259 implemented→**261**、6 equivalent、95 deleted；`commands.test.ts:231`「共 99 项」→101；`routes.test.ts` 101；`PARAM_CATALOG` 注释/口径改「旧 99 映射 + 2 新参数」；生成/校验脚本若 hash 冻结一并更新。**必须作为一次有意的基线/DCR 记录，不在实现里静默改**。
- 测试断言：`tests/client/i18n.test.ts:68` 44→46；`settings-save.test.ts:10-15` 7 卡/46 字段/27 number/**11** switch/7 select/**1 modelList**/非 live 4；`config-schema.test.ts:156-192` volatileForm 46、`E3_DEFAULTS.review` 加两默认、非法/默认用例；`PARAM_CARDS` review 8→10；cardPairs 7；rows 12/8 不变；commands 数不变。
- 文档（全量覆盖）：`docs/configuration.md`（E3 44→46、99→101、tier/applies 分布、逐项表、新字段、白名单语义/aux/fail-closed/读写集合/边界）、`docs/commands.md:32,106,204`（99→101 与输出示例）、`docs/features.md`（复核/设置/边界/状态句）、`docs/tools.md`（memory/skill_manage 拒绝语义、被拒文本、只读/遥测说明）、`docs/errors.md`（`PROTECTED` 新 reason `model-whitelist` 与处理建议）、`docs/getting-started.md:134,155,168`、`docs/README.md:24,70,91`、`docs/developer/architecture.md:73-75`、`docs/developer/development.md:44`、`docs/developer/verification.md`、`release-runbook.md`、包 README/摘要。
- freeze/assets：新增文件/改动 frozen 文件重基线（`platform/config-schema.ts`、`platform/review-aux.ts`、`rows/review.ts`、`shared/contract.ts`、client 等；新 domain/client 文件加入 scope 或按现有规则重基线；`allowedPaths` 保持空，不用 `--allowed` 放行）；`check-assets` 31 个模型可见资产符号**不改**（不修改 `MEMORY_TOOL_DESCRIPTION`/`SKILL_MANAGE_DESCRIPTION`/schemas）。
- Release：本设计不实施/不发布；实现后按新版本（0.78.0 之后，例如 0.79.0；若平台线仍 rc5/next 沿用 npmTag）；不动 `v0.78.0` tag；发布前独立复核/rc5 fresh/真机验收/证据归档。

### 6.4 测试矩阵

- domain 纯函数：off；精确匹配；忽略 effort；provider 不同；model 含 `/`；trim/去重保序；空/非法结构；`classifySkillAction` 14 action（3 只读/11 写/未知/缺 action→写）；`evaluateTurn` 稳态/换模型/混合/空/started false/inject/empty-list/config-invalid；`evaluateToolCall`；resolveCallRoute（ALS > 投影 > requestHeader > unknown）。
- rows/review（fake llm/tools/agent/投影）：
  - 默认 off：现有测试零变化；
  - 稳态同模型多轮（第 2/3 轮无 request/header）必须触发；强→弱跨轮弱轮跳过；weak→strong 同轮混合跳过；strong→weak 同轮跳过；strong 多步全允许触发且 pinned=最后 assistant 路由；
  - 轮中插件加载 started=false 跳过 model-unknown；下一轮恢复；
  - skip 不调 turnEnd/不改 debt/completion/notice；
  - inject 模式开白名单跳过 requires-aux；turnEnd 后模式变 inject 不再 inject（ack false + 诊断）；
  - 旧 aux 入队→开模式无 pinned 执行时跳过（不调 LLM/无通知）；pinned 被移出名单执行前跳过；mode off→旧行为；强轮次入队后切弱模型仍用 pinned；
  - `reviewEnabled=false`、`sessionScoped`、cadence/completion/both、重启后 debt、TTL/清理。
- platform pre-execute + domain ALS（真实/仿真 ToolRuntime、真实 pipeline）：
  - 默认 off 全放行；on：memory 写拒绝（info.code=PROTECTED, reason=model-whitelist；模型可见 Error: [PROTECTED]…；body 未执行/DB/file 无变化）；skill_manage 三只读放行、11 写 + 未知/缺 action 拒绝；其他工具（bash/run_code/skill/skill_search）放行；
  - 无 agent/无投影/无 lastUsed→拒绝；pending 改变不影响（用 lastUsed）；强/弱切换；
  - PTC 内嵌 memory/skill_manage 被拦；root 监听覆盖；顺序早于 family confirm/approval；
  - aux pinned P + ALS：current/pending 弱也不误拒；并发多会话不串；ALS 丢失时的 Phase 0 失败处理（不静默放行）；
  - subagent 会话、job child、无 session 的 standalone。
- client：计数 46/7/27/11/7/1；开关/空列表/inject 阻断与 alert；reviewMode 改 inject 被阻；模型面板草稿规则 1-7 全部（目录加载/刷新/失败/部分失败/未知保留/取消移除/保存中冻结/折叠保护/取消/幂等保存/冲突/回读失败/generation/只读）；无搜索；`RemoteResult` 解包；8 语非空/无中文泄漏/占位一致；无障碍与 390；诊断/复核状态句。
- 真机（rc5 宿主，独立 Phase 3）：先建立 rc5 设置页/configForms/模型目录基线（0.78 未在此重跑）；设置页真实开关/多选/保存/刷新/重启/只读/失败；目录加载/失败；诊断/复核状态；强/弱/混合轮次自动复核（真实模型或可验证的测试模型，区分 layers）；弱模型直接 memory/skill_manage 被拒且无落盘；aux pinned 执行/写；PTC 嵌套；无模型 fail-closed；桌面不声称。验收分三层：fake 集成 / rc5 真机宿主 / 真实模型；mock 只证明链路；
- 门禁：全量 node tests、G01–G08（含 G01 预算、G05 结构/契约、G06 新基线、G07 mutation 可选新锚点、G08 artifacts）、gen --check、freeze/assets、独立评审（实现完成后发布级）。

## 7. 替代方案（评审后）

| 方案 | 机制 | 结论 |
|---|---|---|
| A. 只门控 auto review，不拦模型写 | turnEnd 检查 | 否（用户要求 all） |
| B. v1：tracker 服务 + per-execute 门禁 + request/header 轮次 | 见 v1 | 否（F-01 轮次错；tracker 重复；预算/分层不闭合） |
| **C（采用）**：`assistant/message.source` 轮次 routes + pinned aux + domain ALS + `sessionProjections.lastUsed`/`tools/pre-execute` + review 行接线 | 见 §3/§6 | 推荐；不改 rows 两工具/平台/无新服务；预算闭合 |
| D. domain 写层门禁（MemoryService/SkillWriteService） | 按 actor 过滤 | 否（需 model 上下文穿层、可能误伤 session actor/merge/未来 model 路径；作为二期加固可选，不双轨） |
| E. 按模型隐藏工具/registry wrapper | 隐藏或包 execute | 否（隐藏丢只读；平台无按模型过滤公开 seam；wrapper 等价 pre-execute 但更脆） |
| F. 只用 `current()` | 最简 | 否（下一步选择，弱模型写可漏/误拒） |
| G. 只用 `request/header`/投影 lastUsed 做轮次集合 | 简单 | 否（header 非每轮；lastUsed 丢混合检测；只作工具调用路由，不作轮次集合） |
| H. 自动改 reviewMode=aux 并禁用 | 省一步 | 否（跨字段副作用/禁用后草稿问题；改为阻止+提示+一键改 aux） |
| I. 空列表允许开启（panic deny-all） | 配置先行 | 否（静默全拒；改为阻止开启；运行时空/非法仍 fail-closed 防御） |
| J. 新独立 row/卡、host 路由模型目录、新 error code | 更重 | 否/备选（仅 remote.models 不可用时评估 host 路由；error 用 PROTECTED+reason） |

## 8. 阶段与 Go/No-Go 门槛（本任务只到设计 v2 + 评审归档）

- **Phase 0 接缝探针（先做，只读/最小原型，不改产品）**：
  - G0-1 `sessionProjections`：真实 rc5 会话中 `safeGet(ctx)('sessionProjections').getProjections(session,['modelSelection'])` 在 root/行 ctx 可用、返回 `lastUsed`（稳态、刚切模型未发下一请求、PTC 父、子代理、aux 父 agent、重启恢复）；不可用则测试 `session.requestHeader()?.config` 备选并记录；fail-closed。
  - G0-2 `assistant/message.message.source` 每步实际模型与轮次归属：稳态多轮、轮内切模型、失败/重试（未提交 attempt 不计）、PTC、子代理；插件轮中加载 `started=false`；确认 listener 在 `sessionAudited` 前可捕获且不影响现有事件语义。
  - G0-3 `tools/pre-execute` root 监听：真实 host/loader 对 native/PTC/aux 的覆盖、早于 confirm/approval/body、`exec.name/arguments/agent` 形状、deny 文本/info、无 agent standalone。
  - G0-4 ALS：`ReviewService.run` 绑定 → `tools/pre-execute`/工具 execute 可读 pinned；并发多会话/嵌套 async 不串；失败则停下重评（不静默退化为 current()/tracker）。
  - G0-5 client `remote.models` opt-in（`ctx.get`/`ctx.inject(['remote','remote.models'])`）取 `catalog()`、`RemoteResult` 解包、groups/failures/default、刷新事件可否订阅；失败→host 路由备选评估；不接受降级手输（与用户 UI 多选要求冲突）。
  - G0-6 configForms：review 行 `z.array(z.object({provider,model})).volatile()` 的 snapshot/mutate/revision/重启保留/非法值；对象数组已有平台先例但家族需实测。
  - G0-7 rc5 设置页基线：确认 0.78.0 在 rc5 上设置页/configForms/8 语/模型目录可用（0.78 未重跑），再叠加新控件。
  - G0-8 手动 `/evolution review --deep --skills`、`/evolution learn` 的 subagent job 写路径与模型归属；`merge` 排除；用户动作不误拦。
- **Phase 1 host/domain/platform**：domain policy/context；platform pre-execute adapter；review 行 route 捕获/门控/pinned/复检；aux 队列/执行；ReviewService.run 改为可传 route；诊断；全量单测/集成；G01 预算+G05+G06 前置（基线 DCR 决定）；暂不发布、不加 UI 字段不可见（可先加配置但 UI 未就绪不做默认发布）。
- **Phase 2 UI/账**：模型目录 port、controller/组件、review 卡子节、联动/状态/白话诊断、8 语、计数/文档/基线/freeze/review 页；全量 tests/G01–G08 + rc5 真机设置页验收。
- **Phase 3 发布级验收（后续版本，同版发 host+tools+UI）**：独立发布复核；rc5 新装 fresh profile 真机（设置保存/重启、强弱轮次 auto review、弱模型写拒、PTC/aux、状态/诊断）；真实模型层与 mock 层证据分开；发布记录；不移动 v0.78.0。

## 9. 未验证项（v2 明确保留，不声称已成立）

- `sessionProjections` 在家族行 root ctx 的真实可读性/返回（G0-1）；`requestHeader()` 备选。
- `assistant/message.message.source` 在真实 listener 的字段/顺序/重试/子代理/PTC 归属（G0-2）；轮中插件加载边界。
- `tools/pre-execute` root 监听在真实 loader/PTC/aux 的覆盖/顺序/deny 文本与 info（G0-3）；ALS 在 `ReviewService.run`→平台工具链的保留/并发隔离（G0-4）。
- 家族 client opt-in `remote.models.catalog()` 可行性与刷新/失败行为（G0-5）；host 路由备选未设计细节。
- 家族 review 行对象数组 configForms 端到端（G0-6）；非法配置在 schema 加载/行激活层面的表现（G0-7）。
- rc5 上 0.78.0 设置页/configForms/8 语/模型目录基线未验（G0-7）；真实模型强/弱轮次 auto review 与弱模型写拒需真实模型/可验证适配器；桌面未验。
- `--deep`/`learn` job 写入路径、`merge` 排除范围、子代理/job child 的自动复核行为（G0-8）；`review.view` 扩展对旧 UI/测试的兼容细节。
- 预算精确行数（实现时以 `verify-budget --json` 为准）；`createReviewPorts` 能否在不超 100 行的前提下完成 selection 参数；platform adapter 是否 ≤109 行；新组件/controller 是否全部函数 <80 行。
- 8 语翻译质量（非仅非空）、390/800 布局、键盘/读屏、暗色；设置卡折叠保护实现细节。

## 10. 评审记录与回查

（见同目录 `REVIEW-ROUND-1.md`：三位评审结论、逐条源码回查/采纳/拒绝、仍需用户确认/Phase 0 项、v2 变更清单。）
