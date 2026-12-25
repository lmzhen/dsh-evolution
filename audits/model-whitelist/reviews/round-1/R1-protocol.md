# R1 独立评审 · 协议/可落地性透镜（模型白名单模式 v1）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v1.md`，sha256 `3cf7dd262ac40888a15689363b41b33b9b3751beec294d5c04a3e78ee1a3024e`（已核，与来文一致）。
- 基线：`dsh-evolution-1.0` HEAD `1f906523c`；`_lab/rc5-source` HEAD `42235f12`（工作树干净）。本轮仅只读核对与本报告落盘，未运行宿主/浏览器/安装/测试。
- 记法：`design:` 设计文档行号；`repo:` `dsh-evolution-1.0/packages/evolution/src/...`；`rc5:` `_lab/rc5-source/packages/...`；`scripts:` `dsh-evolution-1.0/packages/scripts/...`。标 **[实锤]** 为源码直接可证；**[需验证]** 为本轮无法由源码闭合、须探针/真机。

## Verdict

**`adopt with changes`**：架构（按轮次路由门控自动复核 + aux 固定模型 + ALS 工具上下文 + `memory`/`skill_manage` 写门禁）可行、不改平台、方向正确；但核心的“轮次模型捕获”建立在一个**错误前提**上——`request/header` 只在初始/恢复/头变化时落盘，并非每轮/每请求都有——按现文实现会使同模型多轮几乎不触发自动复盘，并在“弱→强”混合轮次漏掉弱步骤。必须更换模型来源，同时去掉多余 tracker、修一次配置竞态与 UI revision/自动改 `reviewMode` 问题，才可进入实现。

**推荐最小切片（先 host、后 UI）**：

1. 轮次路由改从 `assistant/message` 的 `data.message.source.{provider,model}` 累加（可并入本轮 `request/header` 以覆盖“改头后失败”的尝试）；纯函数 `turnGate` 在 `review.turnEnd` 前判定；pin 本轮**最后一条 assistant/message 的路由** `P`。
2. 直接工具门禁改读 `exec.agent.session.requestHeader()?.config`（aux 内 ALS 固定模型优先；仍按 live 配置校验），**不新增** `evolutionModelPolicy` 服务/tracker/runtime 行监听，**不回退 `current()`**。
3. `P` 经 `auxQueue.push → deliverAuxReview → createReviewPorts` 下传；`platformTools.execute` 外包 `runWithReviewModel(P, ...)`；`memory`/`skill_manage` 在任何写入/审批/confirm 前做门禁。
4. UI 用自包含 `ModelWhitelistField`（不扩宽全部 `SettingsField/SettingsPage` 的 `string|boolean` 链）；开启白名单**不自动写 `reviewMode`**，运行时按“非 aux 即不自动复核”执行并给警告/“设为 aux”动作；整表保存带打开面板时的 revision；目录 port 解包 `RemoteResult`。
5. G0 增补“同模型第 2/3 轮、轮中切换、重启、PTC 嵌套、子代理、审批不弹窗、并发 ALS”；验证完成后再做 UI。

---

## 一、错误/不可实现的声明

### E1 [高 · 实锤] “`request/header` 是每轮实际请求模型的权威来源 / 取该轮 `request/header` 集合”不成立

**设计原句**：`design:51`（“是每轮实际请求模型的权威来源”）、`design:100-101`（把 `request/header` 记入本轮累加器）、`design:107-109`（“取该轮 `request/header` 模型集合：为空…跳过；任一不在白名单…跳过；pin 最后一次请求”）、`design:22`（I2 “该轮 `request/header` 记录的模型路由”）、`design:291`（G0-1 只验证“是否投递 + 载荷形状”）。

**源码事实**：

- `request/header` 只在以下情形追加：本 AgentLoop 实例第一次请求（`initial`/`resume`）、header 与基线不等（`change`）、显式新 series（`series`）——`rc5:core/agent-loop/src/agent.ts:657-673`；同头继续请求不再落盘。
- 类型文档明确其语义是“**Full header for the next request**”而非每请求记录：`rc5:core/session/src/types.ts:267-274`（`change` = “a later request used a different header”）、`:386-395`；`request/context` 同样只在路由/容量变化时落盘：`:396-402`。
- 平台测试直接锁定：同一 turn 3 个请求只有 1 个 `initial` header（`rc5:core/agent-loop/tests/request-reconstruction.spec.ts:96-116`）；**两个 turn 同模型只有 1 个 `initial` header**（`:119-133`）；恢复/新循环实例最多补一个 `resume`（`:795-821`）。
- 平台自身插件也按“无 header 的未变路由”处理：`session-title` 的 `request/header` 分支只用于“exact main-request route was logged”的待启动工作（`rc5:session/session-title/src/index.ts:588-598`），未变路由改走 `llm/stream` + `isAgentLoopRequest`（`:600-609`，监听在 `:405-408`）。
- 轮中切模型确实会在下一步生效：`model.current()` 每次 pre-step 读取（`rc5:core/agent-loop/src/agent.ts:291-294`）；重试期间 `model.select` 只影响下一步（`rc5:core/agent-loop/tests/tool-updates.spec.ts:179-185`）；切换模型没有 turn 运行态门槛（`rc5:api/session-controller/src/commands.ts:165-184`）。因此“弱基线轮未变→轮中切到允许模型”只会留下允许模型的 `change` header。

**最小反例（均按现设计会出错）**：

1. **同模型多轮**：新会话 A 为白名单模型；turn 1 落 `initial(A)`；turn 2 仍用 A，无 `request/header` ⇒ 本轮集合为空 ⇒ 按 `design:107` 记 `model-unknown` 跳过。结果：正常会话里自动复核从第 2 轮起几乎全灭（只有头变化/重启后的首轮能触发）。
2. **弱→强混合轮被误放**：上一轮弱模型 B 的 header 已是基线；本轮 step 1 仍 B（无 header），step 2 用户切到白名单强模型 C（落 `change(C)`）。本轮 header 集合只有 `{C}` ⇒ 全部在白名单 ⇒ 触发自动复核并 pin C——弱步骤被漏掉，直接违反“弱模型轮次不触发”。（若 B→C 且 B 是本轮首次/头变化，才会看到 `{B,C}`；是否触发取决于头是否变化，语义不稳定。）
3. **强→弱混合轮**：若本轮先 C（基线 C 无 header）再切 B（`change(B)`），集合 `{B}` ⇒ 拒绝（方向正确但只是碰巧）；若 B 是允许模型而 C 是弱模型，则 `{B}` 反而会放行弱 C 步骤。
4. 重试/`adapterDefaults`：重试不换选择、也不追加 header（`agent.ts:431-461`），路由来源不受 `adapterDefaults` 影响（仅 `reasoningEffort/maxTokens`，`rc5:llm/llm/src/call-config.ts:49-56`）——“忽略 adapterDefaults”本身正确；问题只在 header 稀疏。

**最小修正（推荐）**：

- 本轮路由累加改为在现有 `assistant-message` 分支读取 `data.message.source.provider/model`（`rc5:core/session/src/types.ts:341-349`；`rc5:llm/llm/src/message.ts:8-25` 的 `ModelMessageSource` 强制 provider/model）；同轮再并入观察到的 `request/header` 路由（覆盖“改头后请求失败、尚无 assistant/message”的尝试）。集合为空仍跳过（fail-closed）。
- `P` 取本轮**最后一条 `assistant/message` 的路由**（真正产出最后内容/工具调用的模型）；不再用 header 的“最后请求”。
- 依据：`assistant/message` 是每一步的持久化记录，且**只在工具批次执行前**追加（`rc5:core/agent-loop/src/agent.ts:548-575`；工具调用来自该消息的 `tool-call` 块）；生产代码只有 agent-loop 追加该事件（全仓 grep 仅 `agent.ts:487,558` 两处源码写入）。一个请求若未产出 assistant/message 就失败，不会产生工具调用/写入；其所在 step 以 error 结束，不会进入更强模型的下一个 step——因此“能影响本轮输出/工具调用的模型”恰由 assistant/message 路由覆盖。
- 语义须写清：本轮判定的是“产出 assistant 输出/工具调用的模型集合”，不是“所有发出过的请求尝试”；若产品坚持统计失败尝试，只能借助 `llm/stream` + `isAgentLoopRequest`（见替代方案 B，本任务不可取）。
- 同步修改：`design:22/51/100-110/303-304`，G0-1 改为“同模型第 2/3 轮、轮中切换、重启、失败尝试”场景。I2 的“该轮出现过的所有模型路由”建议改为“该轮全部 assistant 输出/工具调用来源路由（及观察到的变化头）”。

### E2 [中 · 实锤] 服务缺失时回退 `agent.model.current()` 与 I3/I5 自相矛盾

`design:123`：“若服务缺失（单行测试/极端组装），回退读 `agent.model.current()`”。这正是 `design:96/128` 自己证明会拿“下一步选择”误判的接口：`AgentModel.current()` = `pending ?? lastUsed ?? options`（`rc5:core/agent/src/model-selection.ts:106-121`）；`pending` 可在 step 执行中被 `selectModel` 改写（`rc5:api/session-controller/src/commands.ts:165-184`；`tool-updates.spec.ts:179-185`）。服务缺失的“极端组装”恰是 fail-closed 应起作用的场合，回退 `current()` 会：弱请求中 pending 为强模型时放行弱写；强请求中 pending 为弱模型时误拒强写。

**最小修正**：删除该回退；无可靠来源（辅助上下文/会话 header 均无）即视为未知 → 自动复核跳过、写工具拒绝。更彻底：按 E3 去掉 tracker 服务，直接从 session header 取；不存在“服务缺失”分支。

### E3 [中 · 推荐简化] 直接门禁的 `lastRequestModel` tracker 可省，`session.requestHeader()` 已足够且更可靠

设计 `design:122-133` 在 runtime 行新增服务+`session/event`监听、内存态 `lastRequestModel`、重启重建。它能工作，但不是必需，且带来：监听依赖、进程重启后的空窗、单测 fake、E2 的回退问题，并额外消耗 `rows`/`platform` 预算。

**更简机制**：在 `memory`/`skill_manage` 的工具 `execute` 内读 `exec.agent.session.requestHeader()?.config`：

- `Session.requestHeader()` 是公开接口，返回“最新 header 事件之后生效的头——**下一次请求将与之比较的头**”（`rc5:core/session/src/session.ts:181-189`）；`Agent.session` 类型就是 `Session`（`rc5:core/agent/src/runtime-types.ts:195`）；工具执行上下文 `ToolRunContext.agent?: Agent`（`rc5:core/tools/src/contracts.ts:262,350`）。
- 工具调用发生在该 step 的请求头落盘之后：`buildRequest` 追加 header（`agent.ts:653-673`）→ 返回请求（`:717-724`）→ 流式产出 assistant/message（`:548-565`）→ `tools.execute`（`:572-575`）。step 执行期间若用户切模型，只追加 `model/selection`，不会改 header；下一 step 的 header 尚未产生。因此工具执行时最新 header 路由 = **发起本次工具调用的请求路由**。
- 跨轮：未变头沿用上一请求的路由，仍正确（工具只会在新请求产生后执行）；轮中切换：下一步 header 变才更新，符合“谁执行谁受限”。
- 重启：header 从会话日志重建；恢复后首个请求即使未变也会追 `resume` header（`agent.ts:657-664`；`request-reconstruction.spec.ts:795-821`），首个工具调用前已就位；不需要内存 tracker。
- PTC 嵌套：`ptc.ts:568-579` 把父 `exec.agent` 传入嵌套工具，`agent.session` 仍为父会话；嵌套 memory/skill_manage 读到父请求头；`run_code` 的工具调用本身也在该 step 内（`:637-650`）。
- 子代理：子会话有自己的 header，键即 `agent.session.id`；不需要 runtime 全局表。
- aux：父会话此时可能已切到弱模型，必须由 ALS 固定 `P` 优先（`design:152-157` 的方向正确）；直接读取仅作兜底。
- 无 agent / 无 session / 无 header → undefined → 白名单开启即拒绝（I5）。
- 残留边界：宿主在“无模型请求”的情况下直接带 agent 调工具，会读到上一次请求的模型；tracker 同样会（甚至重启后为空），二者等价；生产模型工具调用只有 loop 路径。写进测试/文档即可。

**最小修正**：删除 `rows/runtime.ts` 的 tracker/服务与 `design:122-123` 的回退；`effectiveModelForTool(agent)` 仅两步：`currentReviewModel()`（ALS）→ `agent.session.requestHeader()?.config`；再 `routeOf` + live `allowed`。白名单模式关闭时不解析、零开销。

### E4 [中 · 实锤] 白名单开启时仍可能走 `inject` 投递：`reviewMode` 在门禁与 `turnEnd` 被读两次

`design:106` 在 `deliver` 调 `review.turnEnd` **之前**读 `review.reviewMode !== 'aux'` 并跳过；但 `review.turnEnd` 自己又读 live `settings.reviewMode` 来产生 plan（`repo:domain/review/service.ts:335,361,380,382,403`）；随后 `deliver` 对 `plan.mode === 'inject'` 无条件 `agent.inject(plan.prompt)`（`repo:rows/review.ts:149-169`）。若在“门禁检查 → `turnEnd` 读取/返回 → `deliver` 注入”之间配置翻转（用户或另一客户端改 `reviewMode`，或白名单 mode 刚被打开），就可能：白名单开启下注入 review 提示（违反“只允许 aux”），或在白名单关闭时跳过、关闭后又按旧 plan 注入等边界不一致。

**最小修正**：`deliver` 在 `turnEnd` 返回后、任何投递前做最终判定：白名单开启且 `plan.mode !== 'aux'` → 不注入、记 `review.model-whitelist-requires-aux`（若 `turnEnd` 已推进状态，明确“该轮仅结算、不投递”）；或更严格：白名单开启时把 `forcedMode='aux'`（或一次快照的 settings）传给 `turnEnd`，使规划与投递同源。至少保证 `agent.inject` 分支前有 live 白名单+plan.mode 双重检查；加“在 turnEnd 前/后翻配置”的测试。

（`reviewEnabled=false` 先于白名单检查、不记白名单诊断：`service.ts:339-341` 与 `design:105/171` 一致，无问题。）

### E5 [中 · 源码可证的语义副作用] 开启白名单时自动写 `reviewMode=aux` 且关闭不回滚，破坏“关闭后行为不变”

`design:217-219`：开启时一次 mutate 写 `modelWhitelistMode=true` + `reviewMode='aux'`；关闭后“保留 aux 值，不自动改回 inject”。若部署默认/先前设置为 `inject`，用户只是“开一下再关”，`reviewMode` 就被永久写成用户层 `aux`——默认关闭时的既有行为并未保持（I1）。`reviewMode` 的默认/部署值可以是 `inject`（`repo:platform/config-schema.ts:156-157`；`repo:.../cordis.patch.yml` 生成 `reviewMode: 'aux'` 但部署可改，用户曾手改也可为 inject）。

另外，`design:219` 在白名单开启期间禁用 `reviewMode` 控件：若生效值来自部署/手工配置为 `inject`，用户会看到“已禁用且为 inject”的警告，却无法在白名单开启状态下改为 `aux`，只能先关白名单——形成死路。

**最小修正**：

- 开启白名单**只写 `modelWhitelistMode`**；`reviewMode` 由运行时强制（非 aux 即不自动复核 + 诊断），UI 显示警告和显式“设为 aux”按钮/可选项；不静默改写、不需要恢复旧值。
- `reviewMode` 控件：白名单开启时只禁用/隐藏 `inject` 选项（允许选 aux），或保留可编辑但显示“当前非 aux，自动复核不会运行”。不要整控件禁用。
- 若产品坚持自动切 aux：须在关闭时恢复开启前的有效值/用户覆盖状态（`base`/`user` 层可判定），并把它写成显式状态机与测试；否则应承认 I1 例外。

### E6 [中 · 实锤] 整表 `set` 未绑定打开面板时的 revision，存在并发配置丢失窗口

`design:216` 说 modelList 保存 `form.mutate([{op:'set', path:['modelWhitelist'], value: routes}])`；`design:213` 的“恢复默认走 resetFieldAction”同理。现有 `saveFieldAction`/`resetFieldAction` 都不传 expectedRevision（`repo:client/workbench/settings/settings-ops.ts:22,34`）。平台 `ConfigForm.mutate` 未传 revision 时用 `expectedRevision ?? pendingRevision ?? 当前 snapshot.revision`（`rc5:client/ui-settings/src/client/config-form.ts:129-148`）：若面板打开期间另一个客户端/标签改了白名单，本地 snapshot 已更新到新 revision，此时点“保存”会用新 revision 提交**旧草稿整表**，静默覆盖对方改动（last-write-wins）；若本地 snapshot 尚未同步则 `false` 失败但无冲突恢复语义。`allowedModels` 的平台先例明确处理了该问题：草稿起始记录 `draftRevision`，保存前比对、冲突置 `conflicted`、`scope.mutate(ops, draftRevision)`（`rc5:client/ui-settings-subagent/src/client/subagent-model-selection-card-controller.ts:240-251,326-330,336-348`）。

**最小修正**：打开面板/首次形成草稿时记 `draftRevision = snapshot.revision`；保存传 `form.mutate([{op:'set',...}], draftRevision)`；`accepted !== true` 或 `snapshot.revision !== draftRevision` 时保留草稿、提示“设置已被其他改动更新，请刷新后再保存”，不要静默覆盖。开启开关（若仍保留多 op）也用同一 revision；`resetFieldAction` 对列表同样固定 revision。列为 I7 的并发分支与测试。

### E7 [低/中 · 实锤] `remote.models.catalog()` 返回的是 `RemoteResult<ModelCatalog>`，不是裸 catalog；manifest 不能被误改

`design:227-231` 的 port 返回 `{ok:true, groups, failures, default} | {ok:false,message}`，并说“调用 `remote.models.catalog()`（或 scoped…形态以 Phase 0 确认为准）”。源码形态已可确定：

- 客户端 `remote.models.catalog()` 返回 `{ok:true, value: ModelCatalog} | {ok:false, error:{code,message}}`：`rc5:client/ui-model-selection/src/client/catalog.ts:57-69`（`response.ok` / `response.value.groups`）、`rc5:client/ui-settings-subagent/src/client/subagent-model-selection-card-controller.ts:383-391`；`ModelCatalog` 字段为 `default/routableProviders/groups/failures`（`rc5:api/settings-controller/src/types.ts:86-93`）；服务方法本身返回 `ModelCatalog`（`rc5:api/settings-controller/src/models.ts:143-146`），RPC 外壳由 gateway 包装。
- 服务键 `remote.models` 是真实 Cordis 服务：`RemoteNamespaceService` 以 `remote.${namespace}` 注册（`rc5:api/gateway/src/client/index.ts:363-381,640-656,767-769`）；`ctx.get('remote.models')` / `ctx.inject(['remote','remote.models'])` 可取（平台可选服务规则用 `ctx.get`；`ui-settings-subagent` 以 required 注入使用）。`design:59` 的家族 `client/index.ts` inject 只有 `slots/locale`，但 `ctx.inject?.(...)` 已在 `config-forms.ts:17-22` 证明可用。
- `dsh.client.inject` 是**信息性包名清单**，不是服务依赖声明；平台约定 Cordis 服务 `inject` 才决定激活（`rc5:packages/client/AGENTS.md` 的模块图/New plugin checklist；`rc5:api/remotes/src/client/index.ts:191-199`）。且 `scripts/verify-platform-contract.mjs:58,309-312,523` 只允许 `CLIENT_INJECT` 六个已交付客户端包名；把 `remote.models` 写进 manifest 反而会被 `DSH_CLIENT_INVALID`/`CLIENT_PLATFORM_PACKAGE` 拒绝。**维持 manifest 6 项不变是对的**；`design:233` 的“若平台要求 manifest 声明”是假想，可直接删去/G0-2 降级为 smoke。

**最小修正**：port 内部 `const res = await catalog(); if (!res.ok) return {ok:false,message:\`${res.error.code}: ${res.error.message}\`}; const {groups,failures,default,routableProviders}=res.value; return {ok:true,groups,failures,default}`；类型只声明用到的字段。`ctx.get('remote.models') ?? ctx.inject?.(['remote','remote.models'],...)` 晚绑定与 `config-forms.ts` 同型。G0-2 从“能否拿到”改为“打包后真实 Web 页面能拿到并解包”。

### E8 [低/中 · 需验证] “配置非法 → fail-closed”缺少与 schema 校验/加载失败一致的落地定义

`design:25,88,107,168,221` 声称配置非法时自动跳过+写拒绝。但：

- 提案字段是严格类型 `array<{provider,model}>`（`design:88`）；既有平台同型 `AllowedModelRouteSchema` 也是严格 required 字符串（`rc5:subagent/tool-subagent/src/model-selection.ts:20-23`），并在读取时显式抛 `INVALID_MODEL_SELECTION_SETTINGS`（`:46-66`）——不是静默 fail-closed。
- `settings.mutate` 写入只做 JSON 形状/volatile 路径校验（`rc5:settings/settings/src/index.ts:370-424`），并不在写入时按值 schema 校验；非法值可能进入 user 层，随后 Config 校验/行加载行为未知（**[需验证]**：手工把 `modelWhitelist` 写成字符串、缺字段对象、或把 mode 写成 `"true"` 后，review 行是否加载失败、`config.get` 返回什么）。
- 若运行时 `config.get('review.modelWhitelistMode') === true` 判断，非法值 `"true"`/`1` 会等价 **off（fail-open）**，与“非法即拒绝”相反。

**最小修正**：明确语义并测试：① mode 仅 `false`/`undefined`/缺失 = 关闭；其他任何非 `false` 值（含非法类型）→ 按开启且无法确认处理（拒绝/跳过并诊断）；② list 读取用宽容解析（逐项校验 routeOf，丢弃/标记非法项；整表非数组 → 视为空/拒绝并诊断，不删配置不自动改写）；③ 真机验证手工非法配置不会让 review 行 Env 加载失败；若 schema 会在加载时拒绝整个行，需把“fail-closed”改写为“行加载失败”或改用更宽 schema + 运行时校验。

### E9 [低 · 实锤，设计过度保守] `request/header` 在 `session/event` 的投递与载荷已可由源码证明

`design:51,291,313` 把“是否投递原始 `request/header`、载荷是否 `data.header.config`”列为待验证/G0-1 失败即作废。源码可证：

- Session Store 对**每个** append 的已提交事件发布 `session/event`，参数就是 `(session, event)`：`rc5:core/session-store/src/index.ts:388-425,481-494`；`request/header` 经 `session.append` 写入（`agent.ts:659-672`）。
- 平台插件 `session-title` 正是 `ctx.on('session/event', ...)` 中 `case 'request/header'` 读取 `event.data.header.config.provider/model`（`rc5:session/session-title/src/index.ts:394-400,588-597`）。
- 因此 G0-1 的“投递/形状”可标为已证；**真正的风险是稀疏性与轮次归属（E1）**，G0-1 必须改写，否则会“绿灯通过但功能坏掉”。

### E10 [低 · 实锤，风险可降级] ALS 传递路径已有生产先例，G0-4 不必按“未知风险”对待

`design:156,294,316` 把 ALS 保留列为失败即评估 facade 的 gate。现有代码已是同一模式：

- `ReviewService.run` 用 `runWithEditRound`（ALS）包住整个 `#executeAux`：`repo:domain/review/service.ts:565-568`；`#executeAux` 调 `runReview` → `ports.tools.execute`：`:429-442`。
- 生产 `ports.tools.execute` 即 `createReviewPorts.tools.execute` → `platformTools.execute`：`repo:platform/review-aux.ts:108-119`；工具 `skill_manage` 在 `execute` 内读 `currentEditRound()`：`repo:rows/skill-authoring.ts:225`；ALS 本身 `repo:domain/skills/edit-round.ts:13-20`。
- 测试：`repo:tests/review/review-service.test.ts:468-496` 证明 ALS 传到 `ports.tools.execute` 并隔离；`rows/skill-authoring.test.ts:479-490` 证明工具内可读、前景调用不受污染。

**最小修正**：保留 G0-4，但写成“真实 `platformTools.execute` → memory/skill_manage 的 ALS + 双会话并发/前景同会话不串”的回归测试即可；不要把 `model.current()` 改 facade 作为常规备选（`platformTools.getAll(agent)` 按 agent 身份取工具，代理对象有身份/作用域风险，`review-aux.ts:52-55`；见替代方案 D）。

---

## 二、覆盖缺失与持久化/执行路径接缝

### 2.1 模型身份/轮次捕获（按 E1 修正后仍需锁定）

| 场景 | 现设计 | 修正后事实/要求 |
|---|---|---|
| 同会话第 2/3 轮同模型 | 无 header → 跳过（错） | assistant/message 每步都有 → 正常判定 |
| 轮中弱→强/强→弱 | 只看到变化后的 header（错/不稳定） | assistant/message 两条都入集合 → 混合即不触发；弱写仍被当前请求头拒 |
| 重试 | 同 step 选择固定、不换路由；无新 header | assistant/message 一条（成功步）或零条（失败步）；路由不变，无需特殊处理 |
| `adapterDefaults` | 忽略 effort，取 `header.config.{provider,model}` | 路由字段不受 adapterDefaults 影响（`call-config.ts:49-56`）；可保留“忽略 effort” |
| 失败但已改头、无 assistant/message | header 可补；无 header 则空 | 并入 header 可覆盖；空集 fail-closed 跳过；该 step 无输出/无工具写入 |
| 子代理 | 按自己会话 header | 按自己会话 assistant/message；弱子代理写被拒、强子代理写允许；**“前台”范围待确认** |
| PTC 嵌套 memory/skill_manage | 按父会话 lastRequestModel | 按父会话 requestHeader（同一 step）；`ptc.ts:568-579` 传父 agent；assistant/message 路由为外层 run_code 的模型 |
| `run_code` 内直接调 domain 服务 | — | PTC 只能调绑定工具/模块，无 `evolutionMemory`/`SkillWriteService`；MCP/其他插件、工作台、命令按 I6 排除（需在文档明确） |
| 无 agent/无 session/无 header | tracker 无 → undefined | 直接读 header 无 → undefined → 拒（fail-closed） |
| 进程重启 | tracker 清空，等首个 header | `requestHeader()` 从日志重建；首个请求 `resume` header 就位（`agent.ts:657-664`）；无需等 tracker |
| 轮中切模型在 header 落盘前完成两次切换 | header 只反映最终；tracker 同样 | 本轮两次请求均无新 header（同基线）；若最终回到基线，tools 按当前请求头=基线正确；若切到 C 且新请求，则 `change(C)` 落盘后才执行工具，正确 |

**结论**：直接门禁用 `requestHeader()` 在“模型工具调用只来自 loop 请求”前提下是每请求精确的；若担心宿主/其他插件以 `agent` 直接 `tools.execute`，把它列为不支持/未知模型场景（无可靠“发起者”信息），不要把 `current()` 当兜底。轮次门禁必须按 assistant/message 修正；若要求统计“失败尝试”，见替代方案 B 的取舍。

### 2.2 aux pinning 与 ALS

- `auxQueue`/`deliverAuxReview`/`createReviewPorts` 传 pinned model **可行**：`createReviewPorts` 目前从 `agent.model.current()` 取 provider/model（`repo:platform/review-aux.ts:45-55`），用于 `llm.stream`（`:79-86`）与 assistant 前缀元数据（`:60-67`）；加第 4 参 `selection` 后不读 `current()`，未传时保持旧行为即可；`auxQueue.push` 增 `model`、`PendingAux` 增字段、`deliverAuxReview` 转传；`createPorts` 回调类型多一个可选参（现有测试 3 参不受影响）。这些文件都非平台源码。
- **必须在 `llm.stream` 调用处用 pinned**，且 `tools.execute` 的 `agent` 仍为父 agent（工具注册/作用域需要真实 agent），所以工具内“是哪个模型”只能靠 ALS（或等价显式上下文）；设计方向正确。
- ALS 的范围应像 design §3.6 一样**只包 `platformTools.execute`**（或整个 `#executeAux`），不要包 `deliverAuxReview` 后续通知/`followup`，避免把 `runWithReviewModel` 泄漏到前景新回合；与 `edit-round` 的“仅包 tool loop、通知在作用域外”一致（`edit-round.ts:4-8`）。
- **并发**：`auxQueue` 每会话串行、跨会话最多 8 并发（`repo:domain/review/aux-queue.ts:21-35`）；每个 `tools.execute` 各自 ALS 作用域，互不串；`platformTools` 批量并发（`core/tools/src/batch.ts:54-96`）在 ALS 内创建 promise，Node 语义保留。需真实 `platformTools.execute` 双会话并发测试（G0-4）。
- **PTC 不在 aux 内**：aux 允许集只有 `memory/skill_manage/skill_search`（`repo:domain/review/aux-delivery.ts:35-40`），`createReviewPorts` 的 `toolsCatalog` 由 `platformTools.getAll(agent)` 过滤，`run_code` 不会出现在 aux；因此不需要“ALS 穿过 PTC worker”的声称（PTC 嵌套在直接回合，按 2.1 用 requestHeader/assistant 路由）。设计 §3.6/§3.7 中“PTC/嵌套 async 保留上下文”若指 PTC worker，属过度声明；应删/限定为“同进程 tools.execute 链”。
- **失败回退**：`facade` 不是可靠备选：`platformTools.getAll(agent)`、`toolStep`/scope 链按 agent 身份/上下文解析（`review-aux.ts:52-55`；`core/tools/src/index.ts:556-575`），`Object.create(agent)` 可能破坏作用域/指纹。ALS 已被现有 `runWithEditRound` 模式证明，无需把 facade 写入主路径；若真实测试失败，应改为在 `ReviewService.run`/`createReviewPorts` 层显式传递 review 上下文（类似 edit-round 的专用 `EditRoundContext`）而不是代理 agent。
- **pinned 模型与 live 白名单**：在 aux `memory`/`skill_manage` 内仍执行 `allowed(P)`（live 配置）；若运行中被移出白名单，写入拒绝、审阅 LLM 继续跑偏（失败动作记录），符合 I3/I4。通知/结果不影响 skill/记忆内容；可接受。

### 2.3 写门禁落点与绕过面

- **`memory`**：`repo:rows/memory.ts:207-229`。建议顺序：现有 `files.enabled`/provider/参数校验/job-child（`:208-221`）→ **白名单门禁**（在 `isReview`/`sessionPolicyOf`/`evaluateApprovalGate`/`service.write` 之前，`:222-227`）；这样不改变既有 job-child/disabled 错误优先级（I4），同时保证任何 service 读写/审批/写入前拒绝。若放最前，白名单开启时 job-child 会从 `PROTECTED job-child-read-only` 变成 `PROTECTED model-whitelist`，属行为改变，不建议。`memory` 只有写动作；无模型读路径。
- **`skill_manage`**：`repo:rows/skill-authoring.ts:214-241`；`validateSkillManageArgs`（`:96-116`）先做未知 action/必填/类型校验；未知 action 抛 `UNKNOWN_ACTION` 不进入 service。之后、`runWithConfirmCall`/`service.execute` 之前做门禁。`SKILL_ACTIONS` 实际 14 个（`repo:domain/skills/skill-write-service.ts:51-75`）：只读 `review/list/inspect`；写 `create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin`。`feedback` 写 `FeedbackService.record`（`:250-251`、`#feedback`）；`extract` 两段（proposal/写入）都按写；`extract` 第 2 段带 `proposal_id` 仍须门禁；`restructure` 等强制；`pin/unpin` 写 pin 状态；与设计清单一致。`skill_manage` 的 `review/list/inspect` 在 service 内不写 usage/evidence（`skill-write-service.ts:231-249`），只读判定成立。
- **只读工具的隐藏写入（语义边界）**：平台 `skill` 工具读取会写 evidence + bump view/support usage（`repo:platform/tool-evidence.ts:145-146,174,207,248`；`rows/skill-authoring.ts:299-305` 挂载）；`skill_search` 也有 usage 记录路径。若用户“弱模型不应修改 skill/记忆”只指正文/内容，I6 可保留；若 usage/evidence 也算“修改 skill 状态”，则只读不门禁与字面要求冲突。建议在 v2 明确“只读=不改 skill 正文/支持文件/记忆内容，仍会记使用统计”，并请用户确认；不要悄悄扩大到门禁读取（会破坏弱模型只读能力且与用户“只读保留”冲突）。
- **绕过面枚举**：
  - 模型工具只有 `memory`/`skill_manage`/`skill_search`（`rows/*.ts` grep：`memory.ts:196`、`skill-authoring.ts:206`、`skill-search.ts:100`）；其余行无模型工具。
  - 直接 domain 服务/工作台/命令/`approval.restage`/`skills.pin|unpin|archive|restore`/`skill undo|restore`/`memory` 命令：用户动作，I6 排除；`approval.restage` 走 routes 且 actor=USER（`repo:platform/routes.ts:416-445`），不是模型。
  - `curator` 自动整理（含 memory consolidate）用 `curatorProvider/curatorModel` 的独立 LLM，不是会话模型；`design:177` 明确排除，但**用户只说 merge 不用管，并未明确排除 curator**。若 curator 配置了弱/非白名单模型，它仍能改 skill/记忆；请主会话向用户确认（至少文档明示）。merge 用户已豁免。
  - `review` 复盘：aux 走工具门禁（pinned/ALS）；inject 模式在生产中根本不会被白名单触发，但**手动** `/evolution review|learn` 仍注入 prompt（`repo:platform/commands.ts:479-494,207-218`），强模型审查写入允许、弱模型写入被拒；若“白名单只允许 aux”要覆盖手动命令，需另加命令门禁/提示；v1 声明不改手动命令语义，建议在 UI/文档明示。
  - 子代理/Job 子会话：Job 子会话在 memory/skill_manage 入口已被 `isJobChildSession` 拒绝（`rows/memory.ts:221`；`rows/skill-authoring.ts:218`）；自动复核是否应在 Job 子会话上触发（现设计会跑，工具写全被拒，浪费）未见处理。普通子代理按自己模型放行/拒绝；**“仅当前台会话”是否含子代理是需求口径问题**（见未验证与风险）。
  - `memory` 自动注入 systemPrompt 是只读（`rows/memory.ts:250-279`），不门禁；正确。
  - `skill_search`/`skill` 读：见上（usage/evidence）。
  - `history.undo`/`skill undo` 用户命令恢复旧内容：用户动作，I6；`design:184` 已列。
  - MCP/其他插件写：按 I6 不在范围；白名单仅约束 Evolution 的模型写工具与自动复核，不是全局“模型写隔离”。`design:6` 已声明；建议 UI hint 与文档同样写清“工作台/命令/其他插件/整理任务不受此开关限制”，避免用户误以为全局只读。
- **错误码/文案**：复用 `PROTECTED` + `reason=model-whitelist` 可行；`wrapModelToolErrors`/`modelToolErrorText` 会把 `reason/tool/action/model` 拼给模型（`repo:rows/row-kit.ts:150-188`）；`mem/skill` 的 job-child 等既有错误顺序不变（若门禁放在其后面）。`skill_manage` 门禁信息建议含工具名与“不要重试/请人工切换模型”类可行动文案；不新增错误码合理。
- **诊断**：`InMemoryDiagnostics.record` 接受任意 area/code，最多 200 条，按 `area+code+detail` 去重（`repo:domain/policy/ports.ts` `InMemoryDiagnostics`）；只含 route/count/reason 符合无用户内容；注意高频弱轮会占用 200 条容量挤掉旧诊断，可接受但可考虑只对状态变化记录。

### 2.4 配置/持久化/UI 接缝

- **对象数组 volatile 已被平台先例证明**：`subagent-model-selection-settings` 的 `allowedModels: z.array(AllowedModelRouteSchema).default([]).volatile()`（`rc5:subagent/tool-subagent/src/model-selection-settings.ts:34-39`），UI 以 `scope.mutate([{op:'set',path:['allowedModels'],value:[{provider,model}...]}...])` 保存并 revision 冲突处理（`subagent-model-selection-card-controller.ts:336-348`）。`volatileForm/projectForm` 对数组原样透传（`rc5:settings/settings/src/schema.ts:10-17,37-46,59-67`），`mutate` 的 `set` 可写任意 JSON 值且整数组替换（`rc5:settings/settings/src/index.ts:86-110,370-377`）。因此 `design:293` 的“换 JSON 字符串数组/并行数组”备选**不需要**；G0-3 可降为“evolution review 行实测 + 单测”，主要验证 `review` 行 id/路径与重启保留。
- **`review.modelWhitelistMode`/`modelWhitelist` 放在 review 行**：可行；`volatileForm(reviewConfig)` 会包含两者；`PARAM_CATALOG` 99→101、E3 44→46、review 卡 8→10、`PARAM_CARDS`/`param-copy`/i18n/settings-save/config-schema/commands/routes/parity 等计数按设计 §6.2 更新。`ReviewSettingsData` 类型是独立手写接口（`repo:shared/contract.ts:101`），不会自动带新字段；`review.view().settings` 若要展示需另改，`/evolution params` 走 `PARAM_CATALOG`（`platform/routes.ts:163-166`）会自动列出 101 项；两者别混。
- **UI 结构**：`SettingsField` 当前 `control` 只支持 number/switch/select/text（`repo:client/models/params.ts:22`；`SettingsField.tsx:23-79`），`SettingsPage` 的 `drafts` 是 `Record<string,string>`、`onSave` 是 `string|boolean`（`SettingsPage.tsx:20,80`；`SettingsCard.tsx:16-21,59-61`）。把 `ModelRouteDraft` 塞进这条链会牵动 44 个既有字段的类型、draft 清理、invalid/save 分支与测试。**更小改法**：`ModelWhitelistField` 自包含（自己吃 `rowId/snapshot/field/t/lang`，自己管面板草稿、catalog 状态、revision、busy/error/恢复默认），`SettingsCard` 在 `field.control === 'modelList'` 时直接渲染它，不经过通用 `drafts/onSave`；`saveFieldAction` 仅保留标量字段，modelList 用自己的 ops；模块内复用 `useConfigForm`、`Button/Switch`、现有 CSS 类。这样对既有 44 字段“byte 不变”，也少碰 `saveOps/parseFor/controlText`。
- **`reviewMode` 联动**：如 E5，不要把自动写 `reviewMode` 作为开白名单的前置；若保留“设为 aux”按钮，用一次 `mutate` 带 revision 写 `reviewMode`，失败/冲突不改变开关状态。单选 `reviewMode` 的禁用/警告用 `effectiveValue(snapshot, whitelistModeField)` 派生；不要把 `modelWhitelistMode` 的草稿当已保存状态。
- **空列表允许保存 + 警告**：与平台 `allowedModels` 先例（enabled 且空则拒绝保存，`subagent-model-selection-card-controller.ts:324-325`）不同；设计是有意 fail-closed 允许空并警告，请显式写进 UI 测试，避免照抄先例把空列表拦住。
- **`恢复默认`语义**：`resetFieldAction` 是 `unset`，恢复的是部署/base 有效值，不保证空——“清空列表”只有在 base 为空时成立（`design:203,213`）。若部署在 base 配置了灰名单，`恢复默认`会回到灰名单；文案应写“恢复默认（可能来自安装配置）”，不要承诺清空。若要“清空”需用 `set []`（用户显式动作），与恢复默认分开。
- **目录失败/未知条目保留**：`effectiveValue` 直接读数组；`modelList` 控件必须对非数组/非法项防御渲染（与 E8 一致），未知条目显示 fallback ids、可移除、可保存，不自动删。`remote.models.catalog` 的 `failures` 是 `{id,name,message}` 数组（`types.ts:72-77`），`default` 必填 `ModelSelection`；空目录/失败态按设计。
- **8 语/计数/门禁**：`param-copy.ts` 是手维 8 语表（注释 `44 E3 fields`，`:1-7`），新两字段复制与 `i18n.test.ts`/`settings.test.ts` 的“44/7 卡/27 number/10 switch/7 select”断言要同步；`settings-save.test.ts:10` 等按 §6.2。`docs/*` 与 `verify-parity` 已列；补充 `tests/client/settings.test.ts`（若存在 copy 断言）与 `ReviewSettingsData` 是否要加字段。`verify-platform-contract` 的 `CLIENT_INJECT` 六包不变；`ClientContext` 加 `remote` 不用声明（用 `ctx.get`/`ctx.inject` 结构类型）；`ctx.get('remote.models')` 返回未知类型，port 内做结构校验即可。
- **预算**：`src.rows` 余 8 行、`apply` 160/200、`fn.ge80` 29/30、`src.platform` 余 109、`src.client` 余 1808、`src.shared` 余 53（设计 §2.4，`scripts/verify-budget.mjs:46-54` 限额 rows 1500、platform 4000、client 10000、shared 2712、fn≥80≤30、apply/rows≤200）。按推荐切片去掉 runtime tracker 服务/监听后，host 侧新增集中在 review listener/ gate、memory/skill 行几行、ALS 小文件、review-aux/aux-queue 几行；仍建议把 `messageTextChars`/`emptyTurn` 等纯 helper 下移 `domain/review/`（未发现测试直接 import 这两个名字），并保证 `review.apply` ≤200、不新增 ≥80 行函数。UI 自包含组件 ~250-350 行 + port ~50 行在 client 余量内；不要把 `ModelWhitelistField` 写进 `params.ts`（会把 318 行文件推近/超 600，且 `fn.ge80` 紧张）。
- **“不改 gen.mjs patch”**：新增字段默认值放 schema、不写 `shared/capabilities.ts` 的 review config，则 `cordis.patch.yml` 不变；`PARAM_CATALOG`/`PARAM_CARDS` 是手写/自动? `capabilities.ts` 与 `PARAM_CATALOG` 是两处；`gen.mjs --check` 若把 `PARAM_CATALOG` 或 config schema 纳入生成会红——设计已列 `gen --check`，实施时先核对 `shared/capabilities.ts:15` review config 的 E3 字段是否需加（若 `gen` 输出依赖它）。【需验证：生成器是否要求把新 E3 字段加入 capabilities config；设计说“默认值不写 row config，不改 gen.mjs patch”，但 `capabilities.ts` review config 已列多个字段，需确认是否只用于生成安装 patch。】 

### 2.5 阶段门槛 G0 的缺口

设计 `design:290-296` 的 G0-1..5 不够抓住主要失败模式：

| 缺口 | 建议场景/判定 |
|---|---|
| G0-1 只验投递/形状，不验“每轮都有” | **必加**：新会话 A 连续 3 轮（同模型）→ review 触发/路由集合；轮中 B→C、C→B；重启后第 1/2 轮；失败无 assistant/message；空集跳过原因。这是 feature 主路径，建议列为第一 gate。 |
| G0-4 只验 ALS 保留 | 扩为：真实 `platformTools.execute` 调 **memory 与 skill_manage**；两会话并发不同 P；同会话前景工具与 aux 交错不串；pinned P 被移出白名单时写入拒绝；`current()` 为弱而 P 为强时写入允许（反之拒绝）。可复用 `edit-round` 先例但必须打真实工具链。 |
| 缺 PTC 嵌套 | G0/Phase1 必测真实 `ToolRuntime`+run_code 嵌套 `memory`/`skill_manage`：弱父会话拒绝且无 DB/file 变化；强父会话允许；`exec.agent` 存在；不能只看单测 fake。 |
| 缺子代理/Job 子会话 | 普通子代理弱/强；Job 子会话（`isJobChildSession`）写被拒；自动复核是否应在子会话触发与“前台”口径一致；否则可能出现“弱父→强子代理写”或“Job 子会话空跑复核”。 |
| 缺审批/confirm | 弱模型 `skill_manage create/delete` 拒绝时 **不弹** userQuestions/不产生 pending；强模型照常确认；`skillWriteConfirm=ask/timeout` 与 whitelist 组合；批准/restage 是用户动作可继续。 |
| 缺手动 inject/命令 | 白名单开 + `reviewMode=inject`：自动复核无、诊断有；手动 `/evolution review|learn` 注入后弱写被拒、强写允许；手动 `--deep` Job 子会话只读；确认这符合“只允许 aux”。 |
| 缺“关闭后既有行为” | 置 on→触发/拒绝→置 off→同一轮/下一轮完全恢复原行为、无诊断；列表保留、重启保留；空列表/非法值；base 非空时“恢复默认”。 |
| 缺配置并发/重启 | 两客户端：面板 A 打开→B 改列表→A 保存（必须冲突、不覆盖）；原子开开关+mode（若保留）重载；写入失败无半配置；重启后 user 层值保留；review 行配置结构（`review.modelWhitelist`）被 configForms 正确投影。 |
| 缺 UI 实际 Web 宿主/打包 | G0-2 只验服务存在不够：真实打包后的 Web 页面打开设置、catalog 成功/失败/重试、多选/取消/搜索/未知条目保留、8 语、800/390 布局、刷新/重启保留；`ctx.inject` 晚绑定与 `ctx.get` 两种路径都要验证（`config-forms.ts` 模式）。 |
| 缺 no-model/standalone | 无 `requestHeader`/无 agent/空 header、模型字段缺失/非法；白名单开→memory/skill_manage 拒绝且无写入；自动复核跳过+诊断。 |
| 缺 `curator`/其他写者口径 | 明确测试/文档：curator 自动整理不受白名单（若用户不接受则需另立项）；merge 不管；工作台/命令/其他插件/手动恢复不受限。 |

**可以降级的 gate**：G0-1 的“投递/载荷”源码已证（E9）；G0-3 的“对象数组 volatile”已有平台先例（2.4）；G0-2 的“服务能否取”源码已证（E7），只需真实页面 smoke；G0-4 的“ALS 能否穿”有生产先例（E10），降为回归验证。**不能降级/必须新增**：E1 的多轮/混合场景、PTC/子代理、审批不弹、并发/重启/冲突、非法配置。

---

## 三、替代方案与推荐

| 方案 | 机制 | 取舍 | 结论 |
|---|---|---|---|
| **A（推荐）** | 轮次路由 = `assistant/message.source`（+可选 header 并集）；直接门禁 = `agent.session.requestHeader()`；aux = pinned P + ALS；纯函数 matcher/gate | 不新增服务/监听/平台导入；每步持久化事实；覆盖多轮、轮中切换、重启、PTC、子代理；失败无输出尝试不计（按“产出模型”口径） | **采用** |
| B | `llm/stream` 监听 every request，用 `isAgentLoopRequest(options)` 过滤主循环 | 能统计失败尝试/每请求精确；但 `isAgentLoopRequest` 来自 `@deepseek-ai/dsh-llm`，evolution 不能导入平台包（`scripts/verify-structure.mjs:108,449` R02 仅 `platform/` 可 value-import 平台包，allowlist 只 `@deepseek-ai/dsh-atomic-write`）；若只按 `options.sessionId` 过滤，会把 `session-title-llm` 的 LLM 调用（带 `sessionId` + `purpose:'session-title'`，`rc5:session/session-title-llm/src/index.ts:265-285`）误记为本轮模型/最后模型；要改平台 allowlist/新增公开 API，违反硬约束 | **否**（除非上游提供无导入依赖的标记/事件） |
| C | 设计现文：runtime 行 tracker + 服务 + `request/header`；缺失回退 `current()` | 正常路径可工作（tracker 保留 last 仍能过同模型多轮），但多一套事件/服务/重启/单测 fake 面，且 E2 回退错误；轮次门禁仍错 | 否（按 A 简化） |
| D | aux 失败时用 `Object.create(agent)` facade 覆写 `model.current()` | 需验证工具注册/`getAll(agent)`/scope/工具身份；`review-aux.ts:52-55`、`core/tools/src/index.ts:556-575` 按 agent 身份解析，代理对象风险高；且只解决 aux 不解决轮次 | 否（若 ALS 真失败，改为显式 review 上下文参数/专用上下文，不代理 agent） |
| E | 新错误码 `MODEL_NOT_ALLOWED` | 语义清晰但改 shared 预算/errors/8 语/测试；`PROTECTED + reason` 已能带结构化参数且不丢信息 | 暂否（设计选择合理） |
| F | 新独立「模型白名单」卡/row | 更醒目但改 7 卡/12 行/门禁/生成物；两字段放 review 卡成本低 | 否（设计正确） |
| G | host 路由代理模型目录 | 仅当 `remote.models` 不可用；源码已证服务可用（E7）；新增路由/契约/allowlist 成本高 | 否（保持可选 remote + 降级） |
| H | UI 复用/扩宽 `SettingsField` 全链 | 需要把 `string|boolean`/draft 字符串扩到数组对象，牵动 44 字段与测试；`params.ts` 已 318 行，预算紧 | 否；推荐自包含 `ModelWhitelistField`，`SettingsCard` 特判 `modelList` |
| I | 把 `reviewMode` 由运行时强制、不自动写 | 保持既有 user 配置；只显示警告/“设为 aux”动作；少一次变更/恢复状态机 | **采用**（E5） |

---

## 四、仍然成立/做得好的方面

1. **对 `Agent.model.current()` 的判断完全正确**：`pending ?? lastUsed ?? options`（`rc5:core/agent/src/model-selection.ts:106-121`；更新时保留 pending 直到匹配 header，`:73-91`），用它做“轮次已用模型/当前工具发起模型”确实会受 pending 干扰。拒绝方案 A/C（只看 current）是对的。
2. **aux 固定模型可行且必要**：`createReviewPorts` 的 provider/model 是自由参数，改传 pinned 即可（`review-aux.ts:45-86`）；`llm.stream` 不要求 `agent.model`；父会话切弱后仍可让 P 复盘；工具 `agent` 仍为父 agent、用 ALS 标注 P 的思路正确。
3. **ALS 是当前最可靠、最小的工具上下文机制**，且已有生产先例（`edit-round`/`runWithEditRound`/`currentEditRound`），比 facade/平台入参改动更小；设计将其限制在 host 侧、不引入 client 是对的。
4. **工具门禁落点与 action 集核对成立**：`memory.ts:207`、`skill-authoring.ts:214` 是唯一模型写入口；`SKILL_ACTIONS` 14 个、3 只读/11 写，`feedback` 写 DB、`extract` 两段、`pin/unpin` 写、未知 action 在 validate 拒绝；把门禁放在 `service.execute`/confirm 前能保证“拒绝无写入、不弹确认”。`skill_search`/`skill`/`memory` 注入确为只读内容路径（usage/evidence 边界见 2.3）。
5. **`request/header` 的原始投递/载荷判断本身是对的**（只是不是每轮）：`session/event` 发布所有 append，`data.header.config` 形状正确；G0-1 的“投递/形状”无需再怀疑，改成验证稀疏/归属即可。
6. **`configForms` 的 `array<{provider,model}>` volatile 可行**：平台 `allowedModels` + `ui-settings-subagent` 是先例；`set` 整数组、`unset` 回退、revision、`default([])`、重启保留都是现有能力；对象数组避免 `/` 分隔歧义、忽略 `reasoningEffort`、精确匹配、不保存展示名/目录索引，都是正确选择。
7. **模型目录走可选 `ctx.get('remote.models')`/`ctx.inject`，不新开 host 路由**是正确取舍；`remote.models` 服务键、返回 envelope、`failures` 形状、未知已保存条目保留、空目录/失败重试的 UX 方向正确；manifest 保持 6 项不变是对的（只是理由要改）。
8. **语义不变量/边界意识好**：默认 off 零行为变化、空列表=全拒、列表保留、目录失败不删条目、混合轮“任一不允许即不触发”、弱模型拒绝/强模型按请求允许、只读保留、merge 不管、注入/手动/工作台/curator 边界、诊断不写用户内容、错误复用 `PROTECTED`、8 语与计数/门禁/预算清点，均显示作者对现有系统有扎实掌握。
9. **“不新增平台 API/源码”“不改既有语义（默认关闭）”“不能丢配置”的总原则正确**；本评审的修正都在 Evolution 自己的代码/配置/UI 内，无需平台改动。
10. **测试/门禁清单覆盖面广**：计数、freeze、parity、budget、i18n、Go/No-Go 阶段划分都考虑到了；按上述修正补齐 G0 场景后可作为实施基线。

---

## 五、未验证与风险

1. **[需验证]** `assistant/message.message.source` 在真实 host 的 `session/event` 中的顺序与完整性（源码可证：`agent.ts:548-575`、`types.ts:341-349`；但 G0 要在真实 host 跑：同模型多轮、轮中切换、重启后首轮、失败/中止）。
2. **[需验证]** `exec.agent.session.requestHeader()` 在真实 `ToolRunContext`/PTC 嵌套/子代理/Job 子会话下始终为该请求头；宿主直接带 agent 执行工具无“发起模型”语义（等同 tracker 的残留边界）。
3. **[需验证]** 真实 `platformTools.execute` → `memory`/`skill_manage` 的 ALS 保留与并发隔离（现有 `edit-round` 强先例，但尚无 memory/skill 的真实平台链测试）；确认 aux 工具批量/并发不串 P。
4. **[需验证]** 手工非法配置（`modelWhitelist` 非数组/缺字段、mode 写成 `"true"` 等）下 review 行是否加载失败/`config.get` 返回值；与 E8 的 fail-closed 定义一致；非法配置不应导致 memory/skill 行不可用或整行挂掉（若会，需更宽容 schema/规范化）。
5. **[需验证]** `remote.models` 在**实际打包后的 Web profile** 是否总随 `dsh-api-remotes` 挂载；若某 profile 未装 ui-model-selection/remotes，`ctx.inject` 永不触发，UI 必须显示“模型目录不可用”并允许保留/删除已有条目（不阻塞保存已有列表、不丢配置）；G0-2 真实 Web smoke。
6. **[需验证]** `reviewMode`/白名单在 `turnEnd` 前后翻转的竞态（E4）；`reviewEnabled=false`/`sessionScoped`/完成债务/notice 窗口在“跳过 turnEnd”后的状态（设计选“弱轮完全不参与”，可以接受，但要有测试，且切换 on/off 后旧债务归属需明确）。
7. **[需验证]** 配置 `on→off→on` 的持久化、列表保留、reviewMode 不被自动改写（按 E5 修正后）；`base` 非空时的“恢复默认”文案/行为（E5/2.4）。
8. **[需验证/需求口径]** “前台会话”是否包含普通子代理/Job 子会话/后台任务。设计当前让子代理按自己模型触发自动复核并可写（强子代理）；Job 子会话自动复核会跑但工具写被 `job-child-read-only` 拒（浪费）。若用户要求仅用户当前会话，需在 review 监听器与工具门禁按 `session.header.origin === 'subagent'`/`isJobChildSession` 过滤；若否，文档应明确“子代理强模型也会触发”。此外 `curator` 自动整理不受白名单（`design:177`），用户未像 merge 一样明确豁免；需确认。
9. **[需验证/需求口径]** `skill`/`skill_search` 读取的 evidence/usage 写入（`tool-evidence.ts:145-146,174,207,248`）是否算“修改 skill”；若算，I6“只读不门禁”与用户字面“弱模型不应修改 skill”有张力。
10. **[需验证]** 手动 `/evolution review|learn` 在 `inject` 下仍会注入，弱模型尝试写被拒、强模型可写；“白名单只允许 aux”是否要覆盖手动命令需产品确认（design 说 v1 不改；建议 UI hint/文档明确）。
11. **[需验证]** UI 真机：自包含 `ModelWhitelistField` 的 800/390 布局、焦点/Esc/键盘、搜索/分组、8 语、忙碌/冲突/失败态、未知条目保留、空列表警告、catalog 失败/重试；`SettingsCard` 特判是否影响既有 44 字段样式/状态。
12. **[需验证]** 预算：`review.apply` 新增门禁/路由后是否 ≤200；`src.rows` 8 行余量需迁移多少；`fn.ge80` 29/30 是否新增 ≥80 行函数；`gen.mjs --check` 是否因新 E3 字段/capabilities 生成物变化（§2.4 末）。

---

## 六、建议主会话回查的关键条目（编号）

1. **E1（最高优先）**：重读 `rc5:core/agent-loop/src/agent.ts:657-673`、`rc5:core/session/src/types.ts:267-274,386-395`、`rc5:core/agent-loop/tests/request-reconstruction.spec.ts:96-133,795-821`、`rc5:session/session-title/src/index.ts:588-609`，确认“同模型第 2 轮无 `request/header`”与“弱基线轮中切强只落强 header”；据此把 `design:51/100-110/303-304` 和 I2 改为 `assistant/message.source`（+可选 header 并集），`P` 取最后 assistant/message 路由；G0-1 按此重写。
2. **E2/E3**：确认是否接受删除 `evolutionModelPolicy` tracker/服务与 `current()` 回退，直接 `exec.agent.session.requestHeader()?.config`（ALS 优先）；核对 `session.ts:181-189`、`agent.ts:548-575,653-673,717-724`、`ptc.ts:568-579`，并在设计里明确“宿主跨请求直接调工具”的残留边界。
3. **E4**：在 `deliver` 的 `turnEnd` 之后、`agent.inject` 之前加 live 白名单+`plan.mode==='aux'` 最终检查；测试在 `turnEnd` 前后翻转 `reviewMode`/白名单。
4. **E5**：决定是否保留“开白名单自动写 `reviewMode=aux`”。若保留，关闭时必须恢复/Rollback 并写状态机；建议删除自动写，只运行时强制+警告/“设为 aux”；并允许白名单开启时把 `inject` 改为 `aux`（不要整控件禁用导致死路）。
5. **E6**：回查 `ui-settings/src/client/config-form.ts:129-148` 与 `subagent-model-selection-card-controller.ts:240-251,326-330,336-348`；要求 modelList 保存/恢复默认带打开时 revision、冲突不覆盖；开启多 op 同样。
6. **E7**：回查 `ui-model-selection/src/client/catalog.ts:57-69`、`models.ts:143-146`、`gateway/src/client/index.ts:315-316,655,767-769`、`verify-platform-contract.mjs:58,309-312,523`；把 port 返回改为解包 `value`，manifest 保持 6 个包名，删“manifest 可能要求声明”的假想；G0-2 降级为真实 Web smoke。
7. **E8**：与实现者确认“非法配置→fail-closed”的可达成定义（mode 非 `false/undefined` 即按开启/拒绝；list 宽容解析；手工非法配置真机行为）；必要时把“行加载失败”与“运行时拒绝”分开写，避免 `"true"` 反而关闭白名单。
8. **E10/2.2**：把 ALS 风险从“可能不保留”改为“已有 edit-round 先例，需真实 platformTools.execute+并发/内存/skill 回归”；删“PTC 内 ALS 保留”的过度声称（aux 不允许 run_code），把 PTC 嵌套测试放在直接回合用 requestHeader/assistant 路由验证；facade 不作主备选。
9. **2.3 覆盖**：确认 `memory` 门禁放在 job-child/参数等既有守卫之后、`evaluateApprovalGate`/`service.write` 之前；`skill_manage` 在 validate 后、`runWithConfirmCall`/service 前；对照 `skill-write-service.ts:51-75` 的 14 action；确认 `feedback`/`extract`/`pin|unpin` 均写；把 `skill`/`skill_search` 的 usage/evidence 写入作为“只读”口径请用户确认；确认 curator/子代理/Job 子会话/手动 inject 的边界。
10. **G0 矩阵**：按 §2.5 增补“同模型 3 轮、轮中切换、重启、失败尝试、PTC 嵌套、子代理、Job 子会话、审批不弹、并发 ALS、配置翻转、双客户端冲突、非法配置、真实 Web catalog/8 语/移动端”；G0-1 现文会绿灯漏掉 E1，必须改写后再作为 Phase 1 门槛。
11. **2.4/预算**：核对 `capabilities.ts:15` 的 review config 与 `gen.mjs` 是否要求新 E3 字段进入生成 patch（design 说“不改 gen 补丁”，需验证生成物）；确认 `PARAM_CARDS`/`param-copy`/`ReviewSettingsData`/`settings.test.ts` 的计数同步；确认 `rows` 8 行余量下 helper 下移可行；`review.apply` ≤200、`fn.ge80` 不越 30。
12. **2.4 UI 替代**：采纳自包含 `ModelWhitelistField`（不扩宽通用 `drafts/onSave` 链）与“恢复默认=回退 base，不承诺清空”的文案；空列表允许保存/警告不要照抄平台 `allowedModels` 的“enabled 且空则禁存”先例。

---

*报告完。以上除标注 **[需验证]** 外均有对应源码行；本轮未修改仓库任何其它文件、未写实现、未运行宿主/浏览器/安装。*
