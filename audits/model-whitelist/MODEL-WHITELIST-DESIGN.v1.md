# 模型白名单模式（Model Whitelist）设计 v1（待评审）

- 主题：在 Evolution 1.0 插件内增加可选「白名单模式」：仅当当前会话按**轮次模型**命中白名单时，才允许自动复核（skill 自动总结 / 记忆自动保存）执行；同时阻止不在白名单内的模型通过 `memory` / `skill_manage` 写入 skill 与记忆。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，HEAD `1f906523c`（0.78.0 已发布，`v0.78.0` → `1f22e6a95`）；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 状态：**仅设计，无实现代码**；v1 供独立评审，评审后修订为 v2。
- 非目标：不改平台源码/不要求上游新 API；不做长期双实现；不追求“弱模型完全不能以任何方式影响 skill/记忆”的绝对隔离（user 工作台/命令/curator 自动整理/其他插件不在本开关范围；**merge 命令按用户要求不管**）；不做模型能力评分/自动识别“数学最强模型”，只按用户显式维护的模型路由白名单判断。

## 1. 用户语义与不变量

### 1.1 用户补充后的需求（硬约束）

1. **只做 all 模式**：白名单模式开启后同时覆盖：① 自动复核（`review` 的自动 turnEnd 复盘，含 skill 自动总结与记忆自动保存）；② 模型通过 `memory`、`skill_manage` 的写操作（弱模型不可改 skill/记忆）。只读操作保留（见 §4.4）。
2. **开关叫「白名单模式」**，**默认关闭**；关闭时行为与 0.78.0 完全一致（无行为/数据/性能变化，白名单列表保留但不生效）。
3. **强模型轮次触发，弱模型轮次不触发**：门控按**该轮实际使用的模型**判断，不是会话创建时模型，也不是“下一步选择”。会话中途切换模型，后续轮次按新模型判断。
4. **白名单只允许 aux 模式**：白名单模式开启后，自动复核只能在 `reviewMode=aux` 下运行；`inject` 不运行自动复核。UI 与运行时都要保证（见 §3.5、§5.4）。
5. **UI**：开关（白名单模式）与白名单模型配置都做进设置页 UI；**白名单模型多选**（来自当前模型目录，不是手输文本）。
6. **merge 命令不管**；不新增 merge 相关限制，也不要求把 merge 纳入白名单。

### 1.2 不变量

- **I1 关闭无副作用**：`modelWhitelistMode=false` 时，所有既有路径（auto review、inject/aux、memory/skill_manage、curator、merge、命令、路由）行为不变；不新增诊断噪声。
- **I2 强模型轮次才自动复盘**：自动复核触发判定使用该轮 `request/header` 记录的模型路由；该轮出现过的所有模型路由都在白名单内才可触发；否则不触发、不记 review 债务、记录诊断。
- **I3 谁执行谁受限**：实际执行复盘的模型必须等于门控通过并 pin 住的模型（轮次中最后一个请求模型）；工具写门禁读取“本次调用所属模型”：aux 复盘内用 pin 住的模型，其他模型工具调用用该会话最近一次 `request/header` 的模型（`lastUsed`），而不是 `pending/next`。
- **I4 写入失败不落盘**：被拒绝的 `memory` / `skill_manage` 写调用在任何 DB/file 写入之前拒绝（不会出现半写、不会先写后报错）；已有 threat/budget/approval/保护规则顺序不变。
- **I5 fail-closed**：白名单模式开启且无法确定模型（无 `request/header`、模型字段缺失/非法、列表为空、配置非法）时：自动复核跳过；模型写工具拒绝。宁可少做，不在未知模型下自动写。
- **I6 不改变非模型写者**：工作台/路由/命令/用户动作、curator 自动整理、merge 命令、迁移、`skill`/`skill_search` 读取工具、`memory` 读取视图、`memory` 自动注入（只读 systemPrompt）都不受白名单模式限制。
- **I7 配置数据不丢**：关闭白名单模式不删除列表；模型目录加载失败/模型暂不可用时，不自动删除已保存条目；只有用户显式移除/恢复默认才会改列表。

## 2. 现状核对（设计所依赖的源码事实）

> 下列为编写 v1 时读到的源码事实；标「待真机验证」的在 Phase 0 需最小探针确认。

### 2.1 自动复核与写入接缝（现有）

- `rows/review.ts:75` 起是 `review` 行 `apply`（all + host）；`:84-96` 的 `sessionScoped` 探针只解决“会话能否看到家族工具”，不涉及模型。
- `rows/review.ts:130-169`：`auxQueue` + `deliver`；`deliver(sessionId,turn,reasonKind,acc)` 先 `review.turnEnd(...)` 得到 `plan`；`plan.mode==='aux'` 时 `auxQueue.push(sessionId, plan, turn, acc.messages)`；`inject` 时 `agent.inject(...)` 并 `ackDelivery`。
- `rows/review.ts:171-229`：`listener(session,event)` 监听 `session/event`；通过 `normalizeSessionFeedEvent`（`platform/tool-events.ts:400-420` 映射 `turn/start`、`user/message`、`assistant/message`、`tool/call`、`tool/result`、`turn/end`）累计消息与信号；`turn/end` 调 `deliver`。
- `rows/review.ts:230-232`：`attachToolEvents` 注册 `ctx.on('session/event', listener)`（见 `platform/tool-events.ts:375-397`）。
- `domain/review/aux-queue.ts:18-68`：每会话 trailing 队列；`pending` 每会话只保留最新一个；`flush` 调 `deliverAuxReview`；`signal` 取消。
- `domain/review/aux-delivery.ts:22-50`：`agents.get(sessionId)` → `createPorts(get('llm'), agent, get('tools'))`；允许工具集 `new Set(['memory','skill_manage','skill_search'])`（`:35`）；`review.run({... boundary:{...toolAllow...}, ports})`；通知按 `reviewNotice`。
- `platform/review-aux.ts:45-51`：`createReviewPorts` 从 `agent.model.current()` 取 `provider`/`model`，两者缺失返回 `undefined`；`:57-104` 用它作为 `llm.stream({provider,model,...})` 的模型；`:108+` `tools.execute` 以同一 `agent` 调平台工具。
- `rows/memory.ts:193-245`：`createMemoryTool`；`execute`（`:207` 起）校验 provider/参数后 `service.write(...)`；`rows/memory.ts:281-287` 仅在 `memory.modelTool !== false` 时注册 `memory`。
- `rows/skill-authoring.ts:203-245`：`createSkillManageTool`；`execute`（`:214` 起）从 `exec.agent` 取会话/origin，`runWithConfirmCall` → `service.execute`；`:311` 注册 `skill_manage`。action 语义与只读/写集合以 `shared/contract.ts`/`domain/skills/skill-write-service.ts` 为准（实现时逐个 action 列表锁定，见 §4.4）。
- `docs/features.md:156-163`：自动复核的触发（实质回合、间隔、完成通道、并发/债务、预算、通知窗口）；`review.reviewEnabled`/`reviewMode` 等由 `platform/config-schema.ts:143+` 声明，`reviewMode` 默认 `aux`、`reviewNotice` 等为 `.volatile()`。

### 2.2 平台模型选择与事件（rc5 源码，待真机验证事件投递）

- `core/agent/src/runtime-types.ts:54-68`：`Model.current(): Readonly<ModelSelection> | undefined` —— **`current()` 是“下一步将采用的模型选择”**（文档原话：“Resolve the choice for the next step ... Recorded choices take precedence over the last request and then the Agent's live options”）。
- `core/agent/src/types.ts:79-93`：`ModelSelection { provider, model, reasoningEffort? }`；`ModelSelectionProjection { lastUsed, next }`（`lastUsed` = 最近一次 request/header 的模型选择）。
- `core/agent/src/model-selection.ts:95-119`：`AgentModel.current()` = `state.pending ?? state.lastUsed ?? options`；`select()` 追加 `model/selection` 事件；`modelSelectionProjectionDefinition`（`:73-91`）监听 `model/selection` 与 `request/header`，`request/header` 的 `header.config` → `lastUsed`，并清除匹配 pending。
- 因此：要按“轮次实际模型”门控不能只看 `agent.model.current()`（可能在用户切换后变成下一步模型）；`request/header` 原始事件含 `data.header.config.{provider,model,...}`，是每轮实际请求模型的权威来源（待真机确认 `session/event` 对该事件的原样投递及 `adapterDefaults` 细节；实现直接读 `header.config`，`reasoningEffort` 忽略）。
- `session/event` 是插件已用接缝（`rows/review.ts`、`rows/skill-authoring.ts` 的 `attachToolEvents`），无需新平台 API。

### 2.3 设置与模型目录（客户端）

- `platform/config-schema.ts:143-189`：`reviewConfig` 已有 `reviewEnabled`、`reviewMode`、`reviewNotice`、`reviewWakeInject` 等 8 个 E3 `.volatile()` 字段；同文件 `:144-145` `sessionScoped` 为非 volatile 的 E2 字段；`threatExemptLabels` 使用 `z.array(z.string()).default([])`（`:169` 附近），但列表对象数组的 `volatileForm`/`configForms` 写回**尚未验证**（Phase 0 gate）。
- `client/models/params.ts:62-143`：`PARAM_CARDS` 7 张卡、44 个 E3 字段；review 卡 8 个字段（`:118-128`）；`ParamControl` 仅 `number|switch|select|text`（`:20`）；`SettingsField.tsx:23-75` 只有 switch/select/text/number 控件；`SettingsCard.tsx:23-72` 按卡 `card.fields` 渲染 `SettingsField`；`SettingsPage.tsx:12-82` 渲染 `groupCards()`。
- `settings-ops.ts:17-50`：`saveFieldAction(ctx,rowId,field,value: string|boolean)` → `form.mutate(saveOps(field,text))`；`params.ts` 的 `saveOps` 负责把控件值转成 configForms `set` op；当前不支持数组/对象值或 `modelList` 控件。
- `client/index.ts:22`：`export const inject = ['slots','locale']`；可选服务通过 `ctx.inject?.(['configForms'],...)` / `ctx.get?.('configForms')` 采用（`client/platform/config-forms.ts:17-25`、`layout.ts`、`transport.ts` 同型）；**不改变** manifest `dsh.client.inject`（保持 6 个已交付 client 包）是首选。
- 平台客户端模型目录：`ui-model-selection/src/client/catalog.ts:48-76` 经 `ctx.remote.models.catalog()` 读取 Host 世代目录（`ModelCatalog`：`default`、`routableProviders`、`groups[{id,name,models[{id,name,description?,badge?}]}]`、`failures`；类型见 `api/settings-controller/src/types.ts:50-93`）；`ui-model-selection/src/client/index.ts:109` 声明 `inject` 含 `'remote','remote.models'`。家族客户端是否能经**可选** `ctx.inject(['remote','remote.models'],...)` / `ctx.get('remote.models')` 取得 `catalog()` 需 Phase 0 真机验证（不能直接假设 `ClientContext` 已有该字段；当前 `client/platform/context.ts:68-80` 未声明 `remote`）。
- Settings 页当前**没有**模型选择器/复选组件；已有 UI primitives 只有 `Button`、`Switch`、`ErrorBoundary`、`cx`（`client/ui/primitives/`），多选需新组件（可放 inline 面板，不强依赖平台 Modal）。

### 2.4 预算/门禁现状（会限制实现落点，必须纳入设计）

`node packages/scripts/verify-budget.mjs --root . --typescript <rc5 TS>` 当前：

- `src.rows` **1492/1500（余 8 行）**；`src.platform` **3891/4000（余 109）**；`src.shared` **2659/2712（余 53）**；`src.client` **8192/10000（余 1808）**；`src.total` 44288/50000。
- `src.maxFile` **598/600**（`vault/vault.ts`；`platform/routes.ts` 590 也不应再长）；`fn.ge80` **29/30**、`fn.over100` 0；`rows/review.ts` 的 `apply` 当前 160 行（`fn.applyRowMax` 上限 200）。
- 现有测试：`tests/client/i18n.test.ts:68` 断言 param copy 44 字段 + 8 语；`tests/client/settings-save.test.ts:10` 断言 44 字段/7 卡/27 number/10 switch/7 select；`tests/rows/config-schema.test.ts:156` 断言 volatileForm 恰好 44 E3；`tests/platform/commands.test.ts:201/208` 与 `routes.test.ts:186/188` 断言 99 条 `PARAM_CATALOG`；`verify-parity`/docs 多处计数 44/99。
- 结论：新功能不能直接往 `rows/*` 塞大段逻辑；必须做**落点与预算方案**（§6）。

## 3. 核心设计

### 3.1 模型身份

- 模型路由身份 = 精确 `{provider: string, model: string}` 二元组；**忽略 `reasoningEffort`**（同模型的 high/low 都算同一模型）。
- 白名单持久化用**结构化对象数组** `{provider, model}[]`，不用 `"provider/model"` 字符串拼接：模型 id 可含 `/`（如聚合 provider 的 `anthropic/claude-*`），provider id 也可能变化；对象避免分隔符歧义。UI 用内部 key（如 `JSON.stringify([provider, model])`）做多选，不解析字符串。
- 匹配规则：白名单条目与当前模型 `provider ===` 且 `model ===`（trim 首尾空白、去重、丢弃空值；不做大小写折叠、不做前缀/通配、不做别名映射）。展示名（`ModelCatalogModel.name`）只用于 UI，绝不参与匹配。
- 配置值只保存 ids，不保存目录里的 name/description/顺序索引；目录变化时按 ids 重新关联标签。

### 3.2 两个字段（只加这两个）

`review` 行 config（`platform/config-schema.ts:143+`）：

| 键 | 类型/默认 | 语义 |
|---|---|---|
| `review.modelWhitelistMode` | `boolean`，`.volatile()`，默认 `false` | 「白名单模式」总开关；默认关闭。 |
| `review.modelWhitelist` | `array<{provider:string, model:string}>`，`.volatile()`，默认 `[]` | 允许的模型路由；模式关闭时保留但不生效；模式开启且为空 = 全部拒绝（fail-closed）。 |

- 不新增 `scope` 字段（只做 all）；不新增新 config row/namespace（不改变 7 卡/12/8 行数）；字段键名/位置写入 `PARAM_CATALOG`（E3、live，`review` 组），`/evolution params` 99→101 项。
- 开关与列表都通过 configForms 写用户层；默认值不写 row config，不改 `gen.mjs` patch；部署侧仍可读这两个键（E3 用户层可覆盖部署默认）。
- 配置更新**在线生效**（每次决策经 live `config` 读取；不缓存开关/列表）。

### 3.3 轮次模型捕获与自动复核门控

**问题**：`agent.model.current()` 是“下一步选择”（`pending ?? lastUsed ?? options`），不是“刚结束这一轮用的模型”；若用户在回合末/回合中切换模型，按 `current()` 门控会把弱模型轮次放去强模型复盘或反之；并且 aux 在 `turn/end` 之后才异步执行，执行时 `current()` 可能又变了。

**方案**：

1. **扩展 `rows/review.ts` 的 `listener`**：在 `normalizeSessionFeedEvent` 之前识别原始 `request/header` 事件，把该次请求的 `header.config.{provider,model}` 记入当前轮次累加器（`TurnAccumulator` 增加 `models: ModelRoute[]` 或 `modelRoutes: Set<string>` + `lastModel`）。`turn/start` 重置；`turn/end` 结算。
   - 具体字段路径以 Phase 0 真机确认 `session/event` 载荷为准；若 `request/header` 不在 `session/event` 中，则本方案失败并退回设计（见 §10 gate G0-1）。
2. **轮次判定**（在 `deliver` 调 `review.turnEnd` **之前**）：
   - `review.modelWhitelistMode !== true` → 走原逻辑，零变化。
   - 模式开启：
     - 若 `review.reviewEnabled === false` → 与原有一样不规划（不新增诊断）。
     - 若 `reviewMode !== 'aux'` → **跳过自动复核**，记诊断 `review.model-whitelist-requires-aux`（不调用 `review.turnEnd`，不增加债务）。
     - 取该轮 `request/header` 模型集合：为空 / 任一 route 缺失 provider/model → 跳过，记 `review.model-whitelist-skip`（reason=`model-unknown`）。
     - 集合中**任一** route 不在白名单（或列表为空/配置非法）→ 跳过，记 `review.model-whitelist-skip`（reason=`not-allowed`, `models=...`）。**混合模型轮次（同一轮内出现强+弱请求）不触发**。
     - 集合非空且**全部**在白名单 → 继续；pin 住**最后一次请求的 route** `P` 作为本轮 aux 复盘模型；`deliver` 把 `P` 传给 `auxQueue.push(...)`。
   - 跳过时：删除本轮 accumulator，直接 return；不调用 `review.turnEnd`（不计 cadence/完成债务、不消耗已有债务、不改变 one-shot/notice 状态）。已有更早强模型轮次留下的 pending aux 仍会按自己的 pinned 模型运行。
3. **aux 队列携带 pinned 模型**：`auxQueue.push(sessionId, plan, turn, messages, modelRoute)`，`PendingAux` 增加 `model`；`deliverAuxReview` 接收 `model`，传 `createReviewPorts(llm, agent, tools, model)`。
4. **`createReviewPorts` 4 参**：`selection?: ModelSelectionLike`；若提供，使用其 `{provider,model}` 构造 `llm.stream` 请求（**不再读 `agent.model.current()`**）；未提供时保持旧行为（兼容现有调用/测试）。provider/model 仍缺失 → 返回 `undefined`（aux unavailable，existing 路径）。
   - 这样强模型轮次即使之后用户切到弱模型，复盘仍由**强模型**执行（满足“强模型轮次触发”且 I3）；复盘期间的工具写入见 §4.3 的模型上下文。
5. **`inject` 模式**：白名单模式开启时自动复核根本不走 inject（Step 2 跳过）；手动 `/evolution review` 仍走现有手动注入逻辑，但写工具门禁仍生效（见 §4.5）。
6. **`reviewSkillTrigger=completion|both`**：门控在 `deliver` 最前面，cadence 与 completion 两种触发统一受限；不触发的回合不推进任何债务/完成计数（包括 completion 的累计工具调用计数——跳过即不计，避免弱模型轮次累积后由强模型触发旧债务？**注意**：这会让弱模型轮次的工具调用不计入 completion 阈值；语义是“弱模型轮次完全不参与自动复盘”，合理且需在测试锁定）。
7. **诊断**：`host.diagnostics.record('review', {code, detail})`；detail 为稳定机器可读串，如 `reason=not-allowed;models=provider/model,provider/model;allowed=2`，不含用户内容/密钥；不注入会话消息。

### 3.4 模型策略服务与直接工具写门禁（all 范围）

新增 host 侧共享能力 `evolutionModelPolicy`（名称实现时可调；下同）：

- **追踪器**：监听 `session/event` 的 `request/header`（与 §3.3 同一原始事件，但按 `session.id` 维护 `lastRequestModel`，跨轮保留）；`turn/start` 可重置轮次临时集合，但 `lastRequestModel` 保留；进程重启后从后续首个 `request/header` 重新建立（之前无模型 → fail-closed）。
- **服务提供方**：`rows/runtime.ts`（all+host 必有 runtime 行）创建并 `ctx.provide('evolutionModelPolicy', service)`；监听器在 runtime 行注册（`ctx.on('session/event', ...)` + `ctx.effect` 清理）。`review`/`memory`/`skill-authoring` 行按现有 `safeGet(ctx)` 风格在调用时取该服务（不缓存构造期值，符合本仓“服务晚 provide 用调用时 accessor”规则）；若服务缺失（单行测试/极端组装），回退读 `agent.model.current()`（生产 runtime 行恒在；测试可注入 fake tracker）。
- **直接工具调用的有效模型** `effectiveModelForTool(agent)`（按优先级）：
  1. 若当前处于 aux 复盘工具执行上下文（§4.3 的 pinned `P`）→ 返回 `P`；
  2. 否则取追踪器按 `agent.session.id` 的 `lastRequestModel`（**不是 current()/pending**；这是发起当前工具调用的请求模型）；
  3. 若追踪器无记录 → 回退 `agent.model.current()`？**设计选择：不回退，返回 undefined（fail-closed）**；但需处理“工具在无 session/standalone 调用”（`exec.agent` 缺失）→ undefined；白名单开 → 拒绝写。生产正常会话在工具调用前必有 `request/header`，所以有记录；单测/无事件 fake 可通过直接提供 fake service/tracker 覆盖。
  - 为什么不用 `current()`：用户可能在工具执行前切换 `pending` 模型，`current()` 会返回下一步模型而非发起工具调用的模型，可导致弱模型发起的写被放行（或强模型写被误拒）。
- **能力接口**（供 review/memory/skill 行调用）：
  - `routeOf(selection): ModelRoute | undefined`（校验非空字符串）；
  - `allowed(route): boolean`（模式关闭 → true；模式开 → 精确匹配非空白名单）；
  - `captureReviewModel(sessionId, route)` / `currentReviewModel()`（ALS，§4.3）；
  - `turnGate(accRoutes)`：模式开时返回 `{allowed,turnRoutes,pinned}` 或拒绝原因；可在 `rows/review.ts` 直接组合纯函数，避免逻辑藏进服务；
  - `diagnostic` 由调用方 `host.diagnostics.record`（或服务持有 diagnostics）。

### 3.5 `memory` / `skill_manage` 写门禁（all 范围）

- **`memory`（`rows/memory.ts:207` execute 开头）**：在 `config.get('memory.files.enabled')` 等校验前/后、调用 `service.write` **之前**：
  - 白名单模式 off → 原逻辑。
  - on：`route = effectiveModelForTool(exec.agent)`；`!route || !allowed(route)` → 记录诊断 `model-whitelist.tool-denied`（tool=`memory`, model=`provider/model` 或 `none`），抛 `EvolutionError('PROTECTED', { reason: 'model-whitelist', tool: 'memory', model: ... })`，message 明确告诉模型“当前会话模型不在白名单模式允许范围；不能写入记忆或技能”；**在任何 service.read/write 前返回**。
  - 不新增 error code（复用 `PROTECTED` + `reason=model-whitelist`；`row-kit.modelToolErrorText` 会把 params 拼进 model-visible message；错误文档补充该 reason）。备选新 `MODEL_NOT_ALLOWED` 见 §7。
- **`skill_manage`（`rows/skill-authoring.ts:214` execute 开头，解析 action 后、`service.execute`/confirm 前）**：
  - 只读 actions：`inspect`、`list`、`review`（实现前以 `shared/contract.ts`/`SKILL_ACTIONS` 与 `skill-write-service` 为准逐个校对；任何副作用 action 都不在只读集合）→ 不受白名单限制，弱模型仍可查技能。
  - 写 actions：`create`、`update`、`patch`、`delete`、`write_file`、`remove_file`、`pin`、`unpin`、`feedback`、`restructure`、`extract`（以实际 action 集为准，逐个锁定；未知 action 不进入写链）→ 模式开且模型不允许 → 同 `PROTECTED{reason:'model-whitelist',tool:'skill_manage',action}`，在 confirm/审批/写前拒绝；`skill_manage feedback` 也写质量/usage 元数据，按写处理。
  - `skill_search`、平台 `skill` 工具只读，不加门禁。
- **辅助函数位置**：`mutatingSkillAction(action): boolean` 与门禁 helper 放 domain/shared 纯模块（不进 rows），rows 只加 ~4–8 行调用；具体预算见 §6。

### 3.6 aux 复盘内的工具调用与模型上下文（I3 的关键）

问题：aux 复盘固定用 pinned 强模型 `P` 调用 `llm.stream`，但 `createReviewPorts.tools.execute` 把**父 agent**传给平台 `tools.execute`；此时若用户已把会话切到弱模型，`memory`/`skill_manage` 内取 `lastRequestModel/current()` 会是弱模型 → 强模型复盘自己的写会被误拒。必须让工具门禁知道“本次调用是 aux 复盘在 `P` 下执行的”。

方案（推荐）：**显式 run-scoped 模型上下文**：
- 新增 `platform/model-context.ts`（Node host）：基于 `AsyncLocalStorage<ModelRoute>` 提供 `runWithReviewModel(route, fn)` / `currentReviewModel()`；只在 host 侧（行/平台适配）引用，不进 client bundle。
- `platform/review-aux.ts` 的 `tools.execute` 用 `runWithReviewModel(pinnedRoute, () => platformTools.execute(...))` 包裹；`memory`/`skill_manage` 的 `effectiveModelForTool` 第一步读 `currentReviewModel()`，有值则用之（仍须 `allowed(route)` 检查 live 配置；若用户在复盘进行中把该模型移出白名单，后续写入会被拒绝——安全优先）。
- 并发隔离：ALS 按异步调用链隔离，多会话 aux（最多 8 个并发，`aux-queue.ts:21`）互不串；不写全局变量；PTC/嵌套 async 保留上下文。
- 需 Phase 0/集成测试证明 `platformTools.execute` 到工具 `execute` 的 await 链保留 ALS 上下文；若平台执行器在其它 async context 调用工具导致 ALS 丢失，备选：把 `agent` 做 review-scoped facade（`Object.create(agent)` 覆写 `model.current()` 返回 pinned），但需验证平台工具不比较 agent 对象身份；或 `createReviewPorts` 外层用显式 `reviewModel` 参数传给工具（平台无此入参，不可行）。**默认按 ALS 方案设计，Phase 0 验证失败再评估 facade。**
- **工具写门禁仍保留 `allowed(liveConfig, route)`**：ALS 只解决“是哪个模型”，不绕过白名单。`P` 在门控时通过；若配置在复盘执行中被改成不含 `P`，则拒绝并记诊断（严格 I3/I4）。

### 3.7 失败/竞态/边界矩阵（规范行为）

| 场景 | 自动复核 | 直接 `memory`/`skill_manage` 写 |
|---|---|---|
| 白名单模式 off | 现有行为，不变 | 现有行为，不变 |
| on；轮次全为白名单模型 | 触发；aux 固定用最后请求模型 P | 若调用所在请求模型命中 → 允许 |
| on；轮次含任一非白名单模型（含混合轮次） | 不触发，无债务；诊断 | 弱模型发起 → 拒绝；强模型发起 → 允许（按每次工具调用实际请求模型判定） |
| on；轮次无 `request/header`/模型缺失 | 不触发；诊断 `model-unknown` | 拒绝（fail-closed） |
| on；`reviewMode=inject` | 跳过自动复核；诊断 `requires-aux` | 仍按模型门禁（不因 inject 失效） |
| on；白名单列表为空/非法 | 不触发；诊断 | 拒绝（全部） |
| on；强模型轮次触发后用户切弱模型 | 已入队 aux 仍用 pinned 强模型执行；写入按 pinned 模型门禁 | 新弱模型请求发起的直接工具调用被拒；强模型 aux 的 pinned 工具调用被放行（ALS） |
| on；aux 复盘暂停期间用户改白名单去掉 P | 已入队任务运行时 `createReviewPorts` 仍用 P；工具写 `allowed(P)` 为 false → 写入被拒（不绕过） | — |
| on；强模型轮次结束但 `reviewEnabled=false` | 不触发（原逻辑）；不记 whitelist skip | 仍按模型门禁 |
| on；`sessionScoped=true` 且 chat 预设隐藏家族工具 | 现状 sessionScoped 已跳过；whitelist 不额外触发 | 工具本身不可见/不可调用；若强行调用则按模型门禁 |
| on；PTC 内嵌套 `memory`/`skill_manage` | 自动复核按 PTC 所属会话请求模型判定 | 按同会话 `lastRequestModel` 判定（PTC 请求头即模型）；Phase 0/集成测试验证 |
| on；子代理会话 | 子代理返回 `request/header` 后按其轮次模型判定；混合/未知不触发 | 子代理按自己会话的 `lastRequestModel` 判定 |
| on；MCP/其他插件/工作台/命令写 | 不涉及 | 不受影响（I6） |
| merge 命令 | 不涉及（用户要求不管） | 不涉及 |
| curator 自动整理 | 不涉及（不是会话模型；现有治理模型/活跃门控不变） | 不涉及 |
| 模式从 on→off | 后续轮次恢复现有行为；列表保留 | 立刻恢复现有行为（下一次调用读 live config） |
| 模式从 off→on | 后续轮次生效；既往 pending 债务由下一次允许的强模型轮次按现有 `turnEnd` 处理（旧债务无模型记录，pinned 用当前强轮次最后模型；可接受/测试锁定） | 下一次调用即生效（fail-closed） |

### 3.8 手动路径与只读路径

- `/evolution review` 手动注入、`/evolution review --deep --skills`、`/evolution learn`：不自动触发；手动提示由当前模型处理；其中写工具仍过 §3.5 门禁（弱模型写会被拒）；因此“手动命令”不会成为绕道。若产品希望手动命令在弱模型也完全不可用，可在后续加门控；v1 不改手动命令语义。
- `memory.view`、`/evolution params`、技能读取、工作台 UI 写、审批/拒绝、`/evolution skill undo|restore`：用户动作/只读，不在白名单门禁内（I6）；`skill undo` 等可以恢复之前的改动（用户主动）。
- `memory` systemPrompt 自动注入是只读读取；不门控（I6）。

## 4. 诊断与可解释性

- 诊断 code（`host.diagnostics.record`，出现在现有工作台“诊断与参数”/`/evolution doctor` 数据源；不新增路由）：
  - `review.model-whitelist-skip`：detail `reason=not-allowed|model-unknown;models=<routes>;allowed=<n>`；
  - `review.model-whitelist-requires-aux`：detail `reviewMode=inject`；
  - `model-whitelist.tool-denied`：detail `tool=memory|skill_manage;action=<action>;model=<route|none>`。
- 不把白名单列表/模型路由写入会话消息；诊断 detail 只含 route ids/count/reason，不含用户内容。
- 设置卡 hint 直接说明默认关闭、all 范围、仅 aux、空列表=全拒、只读不受限；`modelWhitelist` hint 说明多选与“已保存但当前目录不可用”保留。
- 可选（非必须）：诊断/设置 UI 显示当前会话模型路由供用户核对；v1 不做（模型目录多选已展示 provider/model；跳过诊断给出实际 route）。如果评审认为可发现性不够，可作为 v2 补充。

## 5. UI 设计

### 5.1 放置与文案

- 放在 **「会话回顾」** 卡（review 行，`PARAM_CARDS` 第 6 张），不新增第 8 张卡：因为字段写的是同一 `review` row 的 configForms（新增 row 会改 7 行/12 装载行/门禁，成本高且无必要）。卡 hint 更新为“自动复核的检查间隔、运行位置，以及可选的模型白名单模式”；白名单两字段置于 review 卡**最前**（显著的开关+列表）或最后？**推荐最前**：用户打开“会话回顾”先看到总开关；hint 明确“开启后只允许白名单模型触发自动复核，并拒绝其他模型通过 memory/skill_manage 写入；仅支持 aux；默认关闭”。
- 字段 1：`白名单模式` — 复用现有 `Switch`，即时保存（与其它 switch 一致）；上方 label，下方 hint；当前状态 `已开启/已关闭`；`已修改/恢复默认` 状态照旧。
- 字段 2：`白名单模型` — 新 `modelList` 控件（详见 §5.2）；显示已选摘要 chips + `选择模型` 按钮；下方 hint “白名单模式下生效。可多选当前模型目录中的模型；未选择任何模型时视为全部拒绝。已保存但当前不可用的模型会保留，等你移除或恢复默认。”
- 卡内计数 `{n} 项` 变 10（review 卡 8→10）；全页 44→46 项。

### 5.2 多选控件 `ModelWhitelistField`（新文件，client）

- 展示：已选模型按 `provider name / model name`（目录中找不到时回退原始 ids，并标 `当前目录不可用` + 仍可移除）；若模式关闭，显示“白名单模式已关闭，列表暂不生效”但不隐藏/禁用编辑（允许先配置再开启）。
- `选择模型` 展开**内联面板**（不新建全局 modal/portal，避免 Modal CSS token 陷阱；在卡片内 `<div role="group" aria-label="选择白名单模型">`）：
  - 顶部：搜索框（按 provider 名字/id、model 名字/id、description 过滤，大小写不敏感；本地过滤已加载 catalog）；刷新按钮（重新拉取目录）；已选计数；关闭按钮。
  - 主体：按 provider 分组（`groups` 顺序；每组标题 provider.name 或 id），每行 checkbox + model.name + model.id + 可选 badge/description；已选项默认勾选；点击切换本地草稿（不立即写）。
  - 失败/空态：`catalog` 加载中（`正在读取模型目录…`）；加载失败/无可用模型（错误提示 + 重试按钮；保存已有列表仍可用，不丢已保存条目）；`failures` 非空时在底部提示哪些 provider 的目录读取失败（可展开简短消息），这些 provider 的模型不可新增，但已有保存条目保留；未知/已移除的已选条目在列表顶部“已保存（当前目录不可用）”单列，可取消勾选移除。
  - 底部：`取消`（丢弃草稿，恢复当前有效值）/ `保存`（busy 时禁用，提交一次 configForms mutate set `modelWhitelist` 为 `{provider,model}[]`；成功后关闭面板，失败按现有错误文案/内联错误，不丢草稿）；`恢复默认`（走既有 `resetFieldAction`，清空列表）。
  - 无障碍/响应式：checkbox 原生 input 或 `aria-pressed`；键盘可用；Esc 关闭面板（不保存）；焦点管理（打开聚焦搜索框；关闭回按钮）；1440/800/390 不横向溢出（沿用现有 card 布局/CSS 追加少量类）；8 语。
  - 目录加载：打开面板/卡片时懒加载一次；按钮刷新可重试；面板关闭不丢已保存值；新文件 `client/platform/model-catalog.ts`（port）负责 `catalog()` 访问及缓存/错误态。
- 保存语义：`modelList` 的草稿为路由数组（不是字符串拼接）；`SettingsField`/`SettingsCard`/`SettingsPage` 的类型从 `string|boolean` 扩为含 `ModelRouteDraft`（只影响新控件分支）；`saveFieldAction` 对 modelList 直接 `form.mutate([{op:'set', path:['modelWhitelist'], value: routes}])`（一个原子 op；不再 JSON 字符串 round-trip）；`saveOps`/`controlText`/`effectiveValue` 等加 modelList 分支；现有字段路径保持 byte 不变。
- `reviewMode` 与白名单联动（UI）：
  - 开启「白名单模式」时：一次 `mutate` 写 `[{op:'set',path:['modelWhitelistMode'],value:true}, {op:'set',path:['reviewMode'],value:'aux'}]`（原子；若当前已是 aux 只发 mode op 亦可）；成功后提示“已开启；复核运行位置已设为 aux”。
  - 白名单模式开启期间，`reviewMode` 控件禁用（显示 aux；hint 说明“白名单模式仅支持 aux，关闭白名单模式后可改”）。关闭白名单模式后 `reviewMode` 恢复可编辑（保留 aux 值，不自动改回 inject）。
  - 若 mode 已开但 `reviewMode` 因手工配置为 inject：UI 在 review 卡显示警告；运行时按 §3.3 跳过自动复核（诊断 `requires-aux`）；写门禁仍生效（不因配置不一致放松）。
  - 空列表 + 开启模式：允许保存，但开关下方显示警告“未选择任何模型：所有模型都会被拒绝自动复核与写入”；运行时 deny-all。
- `SettingsCard` 需要把 `modelCatalog`/状态传到新字段；`useConfigForm`/runtime 结构保持；白名单控件只读/不可写状态沿用 `snapshot.writable === false` 禁用；busy/fieldError/overridden/恢复默认沿用现有 `SettingsField` 约定。
- 8 语：字段 label/hint 进 `param-copy.ts`（46 字段）；新组件固定文案进 client i18n 词典（8 语非空）；`i18n` 测试/`verify-parity` 更新。

### 5.3 模型目录访问方案

- 新 client port `createModelCatalogPort(ctx)`：
  - 尝试 `ctx.get?.('remote.models')` → `catalog()`；并用 `ctx.inject?.(['remote', 'remote.models'], scoped => ...)` 晚绑定（与 `config-forms.ts` 同模式）；调用 `remote.models.catalog()`（或 `scoped.remote.models.catalog()`，以 Phase 0 真机确认的形态为准）。
  - 返回 `Promise<{ok:true, groups, failures, default} | {ok:false, message}>`；结构化类型定义在 `client/platform/context.ts` 或新 port 文件，不 import 平台包（保持 client 唯一平台运行时 import 为 `ui-primitives/client`；`remote.models` 是运行时服务，不是 import）。
  - 不直接 `fetch`（避免 G05 `CLIENT_RAW_FETCH`）；不发新 HTTP 路由。
  - 目录请求失败/不可用（无 `remote.models` 服务）→ 组件显示不可用并可重试；不自动修改配置、不清列表。
- **备选**：host 路由代理 `llm.listModels/listProviders` → 新 `/api/evolution/v1/...` 或扩展现有 query op。代价：新增路由/查询 tag/契约/测试/允许清单（`HOST_ROUTES`、generated routes、G05/G06 等）；仅当可选 `remote.models` 不可用且用户不接受“目录不可用”时启用；v1 不采用。
- `dsh.client.inject` manifest 保持现有 6 项不变（不把 `remote.models` 加为 required inject）；若 Phase 0 证明平台要求 manifest 声明（否则不注入服务），再评估加 `@deepseek-ai/dsh-client-ui-primitives` 之外的允许清单变更（需更新 G05 `CLIENT_INJECT`/`ANCHORS`；成本与风险大，不默认）。

## 6. 预算、门禁与账（实现前必须通过的硬约束）

### 6.1 预算落点（不加预算上限；先腾挪）

| 层 | 现状余量 | 设计落点 |
|---|---|---|
| `src.rows` | 8 行 | 只留 ~≤25 行调用胶水；**把 `rows/review.ts` 的纯 helper（`messageTextChars`、`emptyTurn` 等约 25–35 行）迁到 `domain/review/` 新文件**以腾出 rows；若净增仍 >8 → 停下，走显式 DCR/预算重审，不偷偷改 LIMITS。 |
| `src.platform` | 109 行 | `platform/model-context.ts`（ALS ~20–30 行）+ `platform/model-policy.ts`（事件解析/config adapter ~40–60 行）+ `review-aux.ts`/`aux-delivery` 小改；纯 matcher/tracker 放 `domain/model-whitelist/`（domain 余 11k）。若超 109 → 把纯函数继续下移 domain。 |
| `src.shared` | 53 行 | 不新增 error code；新增类型（`ModelRoute`/`ModelWhitelistConfig`）优先放 domain 或 platform 结构类型；若新增 shared 类型需 ≤余量。 |
| `src.client` | 1808 行 | 新 `ModelWhitelistField`（~250–350 行）+ `model-catalog` port（~40–60）+ `SettingsField/Card/Page`/`params.ts`/`settings-ops` 分支 + 8 语 copy；预计 ≤600–800 行，留有余额；若逼近上限拆文件。 |
| 单文件/函数 | maxFile 598/600；fn.ge80 29/30；row apply 160/200 | 新逻辑放新文件；不把新函数写到 ≥80 行（避免占用/超出 `fn.ge80` 30 上限）；`rows/review.ts` apply 控制在 ≤200 行；不动 `vault.ts`/`routes.ts`/`domain/review/service.ts` 头部大文件。 |
| tests | 余 31,602 行 | 新增单测/集成测试预计 ~800–1,500 行，足够。 |

### 6.2 需同步的计数/门禁/账

- E3 字段 44→**46**；`review` 卡 8→10；`PARAM_CATALOG` 99→**101**（review 组 9→11；E3 44→46；live 44→46；其余 tier/applies 分布不变）；`PARAM_CARDS`/`PARAM_FIELDS`、`param-copy.ts` 8 语、`i18n.test`、`settings-save.test`（27 number/10 switch/7 select + 1 modelList）、`config-schema.test`（volatileForm 46/结构/默认值/非法值）、`commands.test`/`routes.test`（99→101）、`verify-parity`（44→46 E3 copy）、`verify-platform-contract`（client inject 保持不变；无新平台 import；`dsh.client` 允许的 client 唯一 import 仍 ui-primitives）、`gen.mjs --check`（无生成物变更，除若有 locale? 不改 capabilities）、`freeze/ledgers` 重基线（修改的 frozen client/platform/domain 文件；新文件不属 frozen 或按 scope）。
- 文档：`docs/configuration.md`（44→46、99→101、tier/applies 分布、新字段行、whitelist 语义/aux/fail-closed/只读写集合/边界）、`docs/features.md`（复核/设置/边界）、`docs/tools.md`（memory/skill_manage 被拒行为与 `model-whitelist` reason）、`docs/errors.md`（PROTECTED reason 或新 code）、`docs/getting-started.md`（44→46、99→101、首次验证步骤）、`docs/README.md` 计数、`docs/developer/architecture.md`、`verification.md`/`release-runbook`（本批记录）、`README.md`/包 README 摘要（若涉及 44）；`packages/scripts/README.md` 若门禁说明变化。
- `audits/`：设计/评审/验收证据（未来实现时）；本次设计评审归档 `audits/model-whitelist/`。
- 版本/发布：本设计不实施、不发布；未来落地为新版本（在 0.78.0 之后，例如 0.79.0；若届时平台线仍 rc5/next，沿用 `npmTag` 机制；不移动 0.78.0 tag）。

### 6.3 测试矩阵（最低要求）

- 匹配器/追踪器纯单测：off/on、空列表、精确匹配、大小写/空白/重复/非法项、reasoningEffort 忽略、provider 不同不匹配、model id 含 `/`、混合轮次、无 request/header → unknown、lastRequestModel 保留/重启清空。
- `rows/review` 集成（fake llm/tools/agent）：
  - off：现有行为与测试零变化；
  - on + 全允许：`review.turnEnd` 被调用、aux 用 pinned 最后 route（即使 `agent.model.current()` 之后变弱）、memory/skill_manage 在 aux 内通过；
  - on + 弱轮次：不调用 `review.turnEnd`、无债务/无 completion 计数递增/无 inject/无 aux；诊断记录；
  - on + inject：跳过 + 诊断；手动 `/evolution review` 不走自动门控但工具门禁生效；
  - on + 混合轮次：不触发；pinned 语义；
  - on + `reviewEnabled=false`、`sessionScoped` 交互、completion/both 触发、pending 债务/重启状态。
- 工具门禁集成（真实/仿真 ToolRuntime，fake agent + tracker）：
  - memory 允许/拒绝（DB/file 无变化）、无 agent/未知模型拒绝；
  - skill_manage 全部只读 action 通过、全部写 action 拒绝且无 confirm/无写入；未知 action 不绕过；allowed 模型正常写；
  - 工具执行前 `pending` 切模型：用 lastRequestModel 判定（弱模型发起 + pending 强 → 仍拒；强模型发起 + pending 弱 → 仍允）；aux pinned 强 + current 弱 → 允；
  - PTC 内嵌 memory/skill_manage（rc5 真实 ToolRuntime；参考 `dsh-evolution-platform-seams` 的 PTC 说明）；子代理会话；并发两会话 ALS 不串模型。
- 客户端单测：PARAM_CARDS 46/各计数；`modelList` 控件渲染/展开/搜索/多选/取消/保存/恢复默认/只读/忙碌/错误；启动开关原子写 mode+aux；开启时 reviewMode 禁用/警告；空列表警告；catalog 加载中/失败/重试/部分 failures/未知已保存条目保留；8 语非空；`configForms.mutate` 收到 `modelWhitelist` 数组一次 `set` op。
- 真机验收（rc5 宿主，设置页）：打开设置→会话回顾→白名单模式默认关闭；勾选多模型并保存、刷新/重启后保留；开启时 reviewMode 变 aux/锁定；模型目录加载/失败/重试；诊断显示跳过/拒绝记录（用可复现的弱/强 mock 模型或真实模型）；Auto review 在强轮次触发、弱轮次不触发、弱模型 memory/skill_manage 被拒（真实模型或 host 集成）；PTC/aux 写路径。
- 门禁：`node --test` 全量；G01–G08；`gen --check`；`verify-parity`；freeze/assets；budget 新基线；独立评审（本设计之后、实现完成后再来一轮发布级评审）。

## 7. 备选方案比较

| 方案 | 机制 | 取舍 | 结论 |
|---|---|---|---|
| A. 只门控 auto review | turnEnd 前检查 current()，不在名单则跳过；工具不拦 | 最小；但弱模型直接 `memory`/`skill_manage` 仍写，不满足用户「all」 | 否（用户明确 all） |
| B. 本方案：轮次 request/header 门控 + pinned aux + ALS 工具上下文 + tracker lastUsed | 见 §3 | 覆盖全部模型写 & 自动复盘；不改平台；复杂度集中在模型身份/时序/预算 | **推荐** |
| C. 只按 `agent.model.current()` 门控 + aux 重查 current | 实现最简 | pending/next 与轮次模型不一致；弱模型发起的写可被放行；aux 竞态 | 否，安全语义不成立 |
| D. 在 domain 写入服务层拦截（MemoryService/SkillWriteService） | 写路径统一 | domain 无模型上下文；会误伤用户/工作台/curator/迁移；需要线程模型上下文穿过所有入口 | 否 |
| E. 按模型隐藏/摘除 memory/skill_manage 工具 | 平台 tool filter/动态 catalog | 平台无按模型过滤公开 seam；会连只读 inspect/list 都丢；需改平台/预设 | 否 |
| F. 字符串 `"provider/model"` 存白名单 | config 简单 | model id 可含 `/`，分隔符歧义；provider 变更脆弱 | 否；用对象数组 |
| G. 新独立「模型白名单」卡/row | UI 更醒目 | 新增 row 改 7 行/12 装载体/门禁与 apply；只为 2 个字段不划算 | 否；放 review 卡 |
| H. host 路由代理模型目录 | 不依赖 client remote | 新路由/契约/gates 成本；仅作为 remote.models 不可用时的备选 | 否（默认 remote.models；Phase 0 验证） |
| I. 新错误码 `MODEL_NOT_ALLOWED` | 语义清晰 | 新 error code 影响 errors/8 语/文档/tests/shared 预算 | 否（暂用 PROTECTED+reason；若评审认为必须独立码再改 v2） |

## 8. 实施阶段与 Go/No-Go 门槛（本任务只到设计评审）

- **Phase 0 接缝探针（先做，不改产品行为）**：
  - G0-1 真机确认 `session/event` 投递原始 `request/header` 及 `data.header.config`；无则本设计自动复核模型身份方案作废（改平台公开投影/重新设计）。
  - G0-2 真机/集成验证可选 `remote.models` 访问 path（`ctx.inject` 晚绑定/`ctx.get`）与 `ModelCatalog` 形态；失败则启用 host 路由备选或暂停 UI 多选。
  - G0-3 验证 ConfigForms `.volatile()` 的 `array<{provider,model}>` 投影、快照、mutate set、revision、重启保留；失败则换稳定编码（如 JSON 字符串数组或 `provider`/`model` 两列并行数组）并升版设计。
  - G0-4 验证 `AsyncLocalStorage` 在 `platformTools.execute` → `memory`/`skill_manage.execute` 链路保留，且多会话并发不串；失败则评估 agent facade/其他显式上下文。
  - G0-5 验证 `request/header` 按轮次归属（turn 边界、retry、混合模型、子代理/PTC）。
  - 只有 G0-1、G0-3、G0-4 全绿才进入 Phase 1；G0-2 失败可降级 UI（阻塞多选则需用户确认）。
- **Phase 1 host 核心（无 UI）**：config schema（2 字段）+ 纯 matcher/tracker + runtime 服务/事件 + review 门控 + aux pinned + ALS + memory/skill_manage 门 + 诊断 + 单测/集成；跑全量 tests + G01/G02/G05/G06 + budget（含 §6.1 腾挪）；可暂用部署 config/测试接口验证，不发布。
- **Phase 2 UI + 账**：`modelList` 控件/目录 port/联动/警告/8 语/docs/计数测试/freeze/真机设置页验收；通过全量 tests/G01–G08 + 真机验收。
- **Phase 3 发布级验收（未来版本）**：独立复核（发布前）、rc5 fresh profile/真机行为验收、定向 PTC/aux 验收、发布（沿用现行版本流程）；不移动既有 tag。

## 9. 需要评审者重点挑战的问题

1. `request/header` 在 `session/event` 的可见性/形状/时序是否成立？`turn/end` 时 `header.config` 是否是实际模型？retry/adapterDefaults 下是否仍可靠？不看 `current()` 的取舍是否成立？
2. 混合模型轮次“任一非白名单即不触发 + pinned 最后模型”是否最符合用户「强模型轮次触发、弱模型轮次不触发」？是否应改为“最后请求模型”或“首请求模型”或“全部允许才触发但 pin 哪个”？
3. 直接工具门禁用 tracker `lastRequestModel`（非 current）是否在 PTC/子代理/外部调用/无事件场景成立？ALS 是否是必要且最简？是否有并发泄漏/平台不支持风险？
4. all 范围是否真的覆盖用户“不会修改 skill 和记忆”？curator 自动整理/merge/工作台/手动命令边界是否需要更明确（merge 已声明不管）？
5. UI 放 review 卡、白名单对象数组、空列表=全拒、开启时强制 aux/禁用 reviewMode 的取舍是否合理？目录失败/未知模型处理/多选 UX 是否足够？
6. 预算腾挪方案（迁 rows helper、纯逻辑进 domain、platform 109 行）可行性与是否漏掉门禁/计数/freeze/测试影响？
7. 阶段门槛/G0 是否遗漏关键验证（真实 host、多会话并发、重启、编辑中切换模型、审批/confirm 交互、错误码/诊断可见性）？

## 10. 未验证项（v1 明确不作已成立声明）

- `session/event` 是否原样投递 `request/header` 及 `data.header.config` 精确形状（rc5 源码推导，未见插件监听该事件的既有用例）。
- 家族 client 通过可选 `ctx.inject(['remote','remote.models'])`/`ctx.get('remote.models')` 获取模型目录的可行性与实际返回 shape（`ModelCatalog` 类型已读源码，调用路径未实测）。
- `configForms` 对 `array<{provider,model}>` 的 `.volatile()` 投影/写回/重载（已有 string array 先例，不等于 object array 已验证）。
- ALS 在平台工具执行器上的上下文保留（Node AsyncLocalStorage 语义上应保留，需真实/集成测试）。
- PTC 嵌套调用中 `request/header` 与工具门禁归属（`run_code` 会话级请求头）。
- 新 `modelList` 控件在真实 rc5 设置页的样式/焦点/移动端/8 语表现。
- 预算具体行数、新 `fn.ge80`/maxFile 计数（估算，实现时以 `verify-budget --json` 为准）。
