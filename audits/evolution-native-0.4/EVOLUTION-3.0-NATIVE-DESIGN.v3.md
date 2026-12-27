# Evolution 原生 DSH 0.4 架构设计（v3 · Agentic 修订）

- 状态：**v3**（2026-12-27）。v1 经协议/架构/产品三透镜独立评审后升 v2；用户明确 2026 年模型能力判断——**“大模型直接多轮调用工具的效果最好，结构化输出或固定工作流已经过时”**——据此把 v2 的一次性结构化任务/固定两阶段全部改为**原生多轮工具调用 Agent Worker**，升为 v3。本文件只做设计，不含实现代码；v3 待独立复核。
- 目标平台：`dsh-v0.4.0-rc.1`，tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码树 `D:\dsh\_lab\dsh-040-rc1-source`。
- 插件现状：`@lmzhen/dsh-evolution*` 0.79.0，platform line `0.3.0-rc.5`，仓库 `D:\dsh\dsh-evolution-1.0`。
- 证据记号：`[P]` = 0.4.0-rc.1 源码树（路径相对 `[P]/packages`）；`[E]` = 插件源码（路径相对 `[E]/packages/evolution/src`）；`[A]` = 插件 `audits/`。
- 历史：[REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)（v1→v2）；v1 原文 [EVOLUTION-3.0-NATIVE-DESIGN.v1.md](EVOLUTION-3.0-NATIVE-DESIGN.v1.md)；v2 原文 [EVOLUTION-3.0-NATIVE-DESIGN.v2.md](EVOLUTION-3.0-NATIVE-DESIGN.v2.md)。

---

## 0. 结论摘要

**Evolution 3.0 是 DSH 0.4 原生能力上的「知识库 + 演化治理」插件；所有需要模型智慧的演化工作，都交给原生 Agent 循环里的大模型，通过多轮工具调用自主完成。**

1. **模型执行 = 原生多轮工具调用 Agent Worker（v3 核心变化）**：不再有一次性证据包、严格 JSON 输出、Zod 输出 schema、`review→maintenance.author` 两阶段、`merge.author→critique→revise` 固定流水线。每次演化任务启动一个**平台原生 Agent**（`ctx.agents.create` + Agent-scoped 工具 + 原生 `followup` 循环），给模型角色、目标、上下文与 Evolution 工具，让它在平台原生 agent loop 中**自主决定调用哪些工具、读多少、改什么、多少轮后结束**；最终回复是自由文本总结（不解析 JSON），实际变更通过工具调用发生，工具内校验失败会作为工具结果返回，模型下一轮可自行修正。平台 Agent 循环原生处理多轮工具调用、上下文压缩、工具卡片、取消与落定；不再自己实现执行循环。
2. **这就是对 0.4 删结构化输出协议的正解**：旧 `review.deep`/`merge.author`/`curator.nominate` 依赖的 `outputSchema/structured` 在 0.4 被删；但模型并不需要结构化终稿——它用工具读、用工具写、用工具校验、用自然语言汇报。0.4 删除的是“任务终稿的 schema”，保留并强化的是“多轮工具调用 Agent loop”。旧 `jobs/subagent-jobs.ts` 的破口整体消失，连带 `jobs/**`、`ReviewExecutor`、`TaskRunner` 一并删除。
3. **自动复核/自动维护仍然保留且更强**：单个维护 Agent 在原生循环里读会话/技能/记忆 → 判断 → 调用 `skill_manage`/`memory` 等工具（低风险写入：受策略/保护/读证据/授权约束直接提交；或按模式落为待批提案）→ 必要时用工具重新检查 → 用自然语言总结。`review.autoApply` 决定自动模式下工具是直接提交还是全部转提案；`curator.llm` 决定整理是否启用 Agent Worker。不再有两阶段固定工作流。
4. **合并/整理/精简/深度复核都是 Agent Worker 对话**：合并 Agent 自己用 `skill_manage inspect`/`skill_search`/`evolution_history` 读材料，写合并稿，调用 `merge_propose` 提交；工具内确定性校验（frontmatter/预算/威胁/保护/引用/支撑文件/合并策略）失败时返回结构化**工具错误**，模型可继续修订重试；成功后成为待批提案，用户批准后经同一写管线落盘。没有固定的审稿阶段或 JSON 动作清单。整理 Agent 用 `curator_archive`/`merge_propose`/`skill_manage` 工具巡检、提议或按 `autoArchive` 规则归档；精简 Agent 直接读改并走提案。
5. **Vault 仍是唯一持久权威**：`<DSH_HOME>/evolution/state.db`（schema v5：objects/commits/proposals/events/read_evidence 等）保存技能/记忆内容、内容寻址历史、提案、提交/回滚、读证据索引、报告/审计；`skills.root`/`memory.root` 保留，物化文件是投影。平台 `storage-domain` 无跨表事务/记录级 CAS/多进程可见性，`ctx.fs` 默认沙箱不允许写 profile home，session projection 第三方不能追加自定义事件且缓存可滞后，`skill-filesystem` 不扫描 Vault 根且无作者 API——都不替代 Vault。
6. **模型可见上下文用原生 `systemPrompt.context()` 动态 runtime-context**：`evolution-memory`/`evolution-review`/`evolution-handoff` 三个 `PromptContext`，由平台统一投影为 durable `runtime-context` 快照并处理 supersession、fork、同 step 压缩重试重建、required/抑制；不写 systemPrompt 记忆 section、不手造 pre-step 消息/source/surface 恢复/inbox 状态机。复核提醒是 Agent Worker 的最终报告摘要（不解析 JSON），在存在待批提案/未落盘/异常等需注意情形时投递（由 Vault 事实决定，不靠解析文本）。
7. **写入门禁/确认沿用原生语义**：`tools/pre-execute` deny/authorizer 负责模型策略与硬限制；前台主 Agent 写入按 `skills.confirm` 用原生 `userQuestions` 通用提问（不是固定审批卡）；后台 Worker 从不向用户提问——工具按 Worker 模式直接提交（低风险、允许且通过校验）或落待批提案；统一 `Proposal` 工作台用原生 `Modal`/`RiskConfirmation`/`DiffBlock`。删除独立审批引擎/TTL/审批页。
8. **UI/结构/配置/升级安全**：UI 用原生外壳、`ui-primitives`、`--dsw-*` tokens、`SettingsForm`、`Toast`、`code.viewer`/`DiffBlock`、原生 `locale`；5 个视图；12/8 能力行→1 运行时行+1 UI 根行（+3 条平台 aux 偏好行）；单 `evolution` 配置（约 20 字段，46+2→映射见附录 A）；一次性配置迁移+安全模式（不静默放宽旧白名单/确认/保护名单）；Vault 打开幂等 upcast（旧 pending 标失效可见）；旧 0.69 迁移器退役；桌面必测/书面豁免、升级→写→回退 0.79 演练、质量门与附录 B 破坏清单。
9. **只支持 0.4 新体系、破坏性大版本**：不做 rc.5 双线、旧配置不双读、旧命令不保留别名；删除 replay、学习图 `/graph`、独立健康/维护/诊断/参数页、99 项参数目录、旧无账本空转命令、自定义审批引擎、旧 UI 设计系统、旧 `VaultHome`/`PlanHandler` 兼容层。源码目标约 2.0–2.3 万行（现约 4.5 万；客户端 8.5k→4–5k）。

### 目标不变量

| # | 不变量 |
|---|---|
| I1 | **单一权威**：知识/历史/提案/复核/报告/诊断审计在 Vault；会话消息/工具事件/动态上下文/Worker 执行 trace 在平台 Session；读证据事实源是**原生工具结果**（主会话或 Worker 会话的 `skill` 加载、`skill_manage inspect`、完整读取等）；Vault `read_evidence` 表仅可重建索引/缓存。不双写、不把平台缓存当权威。 |
| I2 | **单一写管线**：前台工具、Worker 工具、命令、提案批准、恢复、整理、合并全部走 `validate → authorize → commit → project`；提案只是延迟输入，不是第二套写入器。 |
| I3 | **单一规则实现**：预算、保护、威胁、读证据、名称/frontmatter、合并/整理规则、质量/健康评分各一份纯实现；入口只传上下文。Worker 与工具不重复实现规则。 |
| I4 | **模型/IO 在事务外**：Agent 循环、LLM、文件物化、外部同步不持数据库锁；工具内写前按 base revision/CAS 重验；失败可重试且不产生“已写无历史”。 |
| I5 | **模型自主、规则兜底**：模型自主决定多轮工具调用与行动；确定性规则/授权/校验在工具与 authorizer 内强制，校验错误回给模型供其自我修正；**不把模型的决策路径固定成 workflow，不要求终稿 JSON**。 |
| I6 | **失败显式、可预期**：超时、取消、工具校验失败、无模型/无路由、确认不可用都有 typed 结果；不静默截断/伪造成功、不在无 answerer 时静默放行前台写入。自动 Worker 部分提交是 Agent 多轮写入的显式事实：审计列出已提交项，可撤销，不宣称原子整体回滚。 |
| I7 | **只用平台公开扩展点**：不依赖 `appendPluginRecord`、私有 Cordis 键、内部路径 import、实验包作为运行依赖；对平台接触集中在 `platform/` 与 `worker/`。 |
| I8 | **上下文可审计、可恢复**：模型可见演化上下文全部是平台 runtime-context 快照的有名 sections；内容稳定不抖动；不手造 runtime-context 消息/source、不手工扫描 surface。Worker 执行 trace 是原生 Session，报告摘要存 Vault 并引用 sessionId。 |
| I9 | **生命周期单一 owner**：Worker AgentHandle、监听、定时器、AbortController、模型流由插件 Fiber/effect 统一释放；后台不持久化“running”假状态；跨进程后台 tick 用 home 锁互斥；Worker 会话/归档按平台生命周期管理。 |
| I10 | **删优先于兼容**：旧路径不是要保的功能就删除；旧名不加别名/双读/死开关；保留配置必须有真实消费者与用户可感差异。安全项迁移必须有等价或更严格默认与显式迁移路径。 |

---

## 1. 平台侧事实：0.4 能做什么、不能做什么

| 平台机制 | 0.4.0-rc.1 事实（证据） | 架构后果 |
|---|---|---|
| **原生 Agent 循环与 `ctx.agents.create`** | `AgentRegistry.create(options)` 创建空 Session、`AgentHandle{agent,dispose}`；`setup(agentCtx, agent)` 在发布前装配 Agent scope（可在 `agentCtx` 上注册 scoped 工具/提示、挂载 MCP 等），随后 `agent.followup(UserMessage)` 驱动原生多轮循环；`turn/end` 事件带 `{turn, reason}`（completed/aborted/blocked/error/max-tokens…），`assistant/message` 事件带最终消息；`handle.dispose()` 取消并等待 loop 落定、注销 Agent、移除 live session、关闭 writer（`[P]/core/agent/src/index.ts:79-142,374-392`、`[P]/core/agent-loop/src/index.ts:248-310,360-395`、`[P]/core/session/src/types.ts:290-300`、`[P]/core/agent/src/runtime-types.ts:295-314`、`[P]/interaction/user-questions/README` 等）。平台自身多处这样用：`[P]/acp/acp/src/session.ts:123-150`（`create({setup: composeAgent})` 在 agentCtx 注册工具/提示）、`[P]/experimental/webhook/src/session.ts:152-185`（create→setup→followup）、`[P]/computer-use/cua-mcp/src/server.ts:157-162`、`[P]/api/session-controller/src/agent.ts:445`。base 挂载 `agent-loop` 与 `tool-skill`（`[P]/bundle/base/cordis.patch.yml:349-356` 及 agent-loop 行），headless/web 同样由 base 继承。 | **核心采用**：Evolution 的模型任务统一跑成**原生 Agent Worker**；`setup(agentCtx)` 里注册 Evolution 的 scoped 工具、收窄 inherited 工具面、注入 Worker 角色说明；`agent.followup` 发送自然语言任务；监听 `session/event`/`turn/end` 收集最终报告与结果；超时/取消用 `handle.dispose()`；不自己写循环、不解析结构化终稿。 |
| **`tools.restrict` / 作用域工具** | `tools.restrict({allow?, deny?})` 只作用于调用它的 scoped context（如 `agent.ctx`/`agentCtx`）：限制 inherited 工具，**该 scope 自己注册的 scoped 工具不受影响**；`allow` 名字必须是 inherited 存在；`run_code` 不能出现在限制中（`[P]/core/tools/src/index.ts:255-290`）。`acp composeAgent` 演示在 agentCtx 挂载/注册工具（`[P]/acp/acp/src/session.ts`）。 | Worker 在 `setup(agentCtx)` 内 `agentCtx.tools.register` 注册自己的工具集（memory/skill_manage/skill_search/evolution_history/merge_propose/curator_archive），并用 `agentCtx.tools.restrict({allow:['skill']})` 仅保留平台原生 `skill` 加载工具（base 已挂 `tool-skill`）；其它 inherited bash/fs/web/subagent/ask 等全部不可见。Worker 不注册/不暴露 ask_user_question，后台不向用户提问。需实测 `allow:['skill']` 在 worker 创建的所有安装形态成立（R1）。 |
| **AuxiliaryModel 槽位** | 第三方 bundle 可 `AuxiliaryModel.bindSlot(ctx,{id,label,defaultModel,defaultEffort,notice?}, page?)`；`label` 是 `LocalizedText`；`defaultModel` 仅 `'primary'|'auxiliary'`；`defaultEffort` 仅 `'lowest'|'inherit'`；`page='bundle'` 时 `rowId=ctx.fiber.entry.options.id`；偏好行 `auxiliary-model-<task>` 用平台槽插件；任务控件只在 **Plugins** 设置页（`page='bundle'` 且 `rowId` 等于声明行 entry id；`Models` 页只显示共享 auxiliary 模型；`builtin` 是独立 Plugins 条目）（`[P]/llm/auxiliary-model/src/index.ts:132-165`、`src/types.ts:15-25`、`src/slot.ts:20-46`、`[P]/client/ui-settings-models/src/client/PluginModels.tsx:25-51,81-106`、`ModelsSection.tsx:765`）。槽位是偏好不是授权。 | **采用**三个 Worker 模型槽：`evolution-review`（复核/自动维护）、`evolution-author`（合并/精简）、`evolution-curator`（整理）；`page:'bundle'`，`rowId='evolution'`；偏好行 id 精确 `auxiliary-model-evolution-*`；在 all/host patch 都加 3 行，并加 `@deepseek-ai/dsh-auxiliary-model` 依赖。入口 Plugins→能力进化→设置。Worker 用 `slot.resolve` 得到 provider/model/effort 填 `agentOptions`（`configure` 不适用于 AgentOptions）；默认 primary；`primary` 由目标会话当前路由或 `agentDefaultModel.currentSelection()` 解析，缺失 `MODEL_ROUTE_UNAVAILABLE`；不静默换模型。 |
| **`prepareCall/stream` 的一次性 JSON 模式** | `prepared.stream` 必须展开 `prepared.config`；平台 `auto-review` 用它做逐工具授权的固定 policy 一次性 JSON（`[P]/experimental/auto-review/src/index.ts:619-699`、`[P]/llm/llm/src/index.ts:1002-1011`）。 | **不再作为 Evolution 模型任务的模板**：auto-review 是“一次性授权判断”，不是通用能力进化；2026 模型在 Agent 多轮工具调用上效果更好；Evolution Worker 用原生 Agent 循环，终稿自由文本，工具调用承载动作与校验。 |
| **子代理 / Agent 创建 / Agent Team** | 子代理 `startActivation` 只返回 `{output,diagnostic?,stopReason}`、无 schema/工具白名单；agentPreset 依赖 preset 服务且 base 默认关闭；`subagentModelSelection` 不约束程序化 activation；`ctx.agents.create` 是顶层空会话 Agent；`agentTeams` 只是共享任务板（`[P]/subagent/subagent/src/types.ts:150-196,228-245`、`src/index.ts:229-272,631-637`、`[P]/team/agent-team/src/index.ts:91-163`）。 | **不采用子代理/Agent Teams**：`startActivation` 无 per-start 工具收窄、base/headless 无 preset 服务；`ctx.agents.create` + agentCtx 工具有完整 scope 控制且不依赖 preset/父 Agent live；Worker 自成原生根 Agent，不进入 subagent 树；后台自动任务不需要 live parent。 |
| **`ctx.jobs`** | 进程内、非持久化；需 live owner/controller；输出字节环+字符串 result，无结构化载荷/恢复；重启即失（`[P]/jobs/jobs/src/types.ts:144-229`、`[P]/jobs/jobs-local/README.md:32,142`）。 | **不采用**：Worker 的 trace 是原生 Session，运行生命周期由 AgentHandle 管理；不需要 jobs owner/controller/notice 耦合。 |
| **Session 动态上下文** | `ctx.systemPrompt.context(PromptContext{name,order,text,interpolate?,required?})` 是原生动态上下文；`renderContextSections/joinContextSections` 渲染为带 `sections[{name,text}]` 的 runtime-context 快照；`agent-loop` 用 `RuntimeContextProjection` 写入 durable `user/message`（source.kind=`runtime-context`, form=`snapshot`，supersedes 旧快照）；同一 step overflow 重试会重新 `refreshContext`+`project`；`required:true` 在 optional runtime context 关闭时保留；`suppressRuntimeContext()` 屏蔽 optional（`[P]/core/system-prompt/src/index.ts:113-125,378-412,626-635,686-714`、`[P]/core/agent-loop/src/agent.ts:438-463`、`runtime-context.ts:1-110`）。 | 沿用 v2：记忆/复核提醒/维护交接用三个 `PromptContext`（required、稳定内容）；平台管 supersession/压缩重试/归属。不再使用 `agent/pre-step`、自定义 source、手写 surface 恢复/inbox。Worker 也有自己的 runtime-context（全局记忆 section 可见；目标会话的 review/handoff 不投给 Worker）。 |
| **Session projection / query / search** | 第三方可注册纯 fold 投影/可选 wire，但不能追加自定义 Session 事件；缓存可能滞后，不能作门禁（`[P]/session/session-projection/src/index.ts:75-125,337-351,628-647`、`[P]/core/session-store/README.md:140,265`）。`sessionQuery` 精确读取/lineage；`sessionSearch` 有界检索、可 `complete:false`、无鉴权（`[P]/session-query/session-query/src/index.ts:159-214,288-367`、`[P]/session-search/session-search/src/types.ts:13-19`）。0.4 已把 `session.snapshotEvents/ownEvents/eventAt` 标 deprecated 且禁新调用，改用 `await session.readEvents()` 或 `sessionQuery`（`[P]/core/session/src/session.ts:72-107`）。 | 不作权威状态；用于 Worker 的 `evolution_history` 读取目标会话、重启回填、lineage 判定、报告关联；不镜像整份会话日志。 |
| **原生 message feedback** | 平台 `/feedback` 写 Session 事件 `feedback/message-*`，按 Session+message 定位、可改/删、带版本；语义是整条助手回复评价（`[P]/feedback/message-feedback/README.md:12-50`、`src/types.ts:14-160`）。 | 只作独立、可撤销的观察信号（按最新版本/删除同步、仅关联该回合实际 `skill-invocation`），**不计入技能质量/健康/整理分数**；显式 `skill_manage feedback` 仍是评分输入。 |
| **storage-domain / fs / skill-filesystem / skill 工具** | `storage-domain` 无跨表事务/记录级 CAS/多进程可见性；`ctx.fs` 默认 workspace-write 不允许写 profile home；`skill-filesystem` 只发现/监听标准目录、无作者 API；原生 `skill` 工具/catalog/`/name` 负责读侧（`[P]/storage/storage-domain/README.md:85-90,146-148`、`[P]/fs/fs-sandbox/README.md:46-52`、`[P]/skill/skill-filesystem/README.md:12-56`、`[P]/skill/tool-skill/README.md:12,49-58`）。SkillProvider 0.4 只有 `name/list/get`；source/rank/invocation/resourceBase 在 candidate/summary，complete 在 observation，invalidate 在 control；`contentRevision` 是插件自有（`[P]/skill/skill/src/index.ts:265-303`、`[E]/platform/skill-provider.ts:13-14,134-137`）。 | 保留 Vault+物化投影+自建 SkillProvider+`skill_manage`；平台 `tool-skill` 独占 catalog/加载/`/name`；`contentRevision` 只在插件内触发 invalidate；`ctx.fs` 不用于 home 权威写入。`skill` 工具不列/读 support 文件，故保留 `skill_manage inspect`。 |
| **tools 契约** | `ToolDefinition` 支持 `output`、`timeoutMs`、`isConcurrencySafe`、`host`、`presentCall/presentResult`；`pre-execute` 返回 `allow|deny|cancel|ask`；`post-execute` 可附加上下文/阻断；`tools.guard` 在 pre-execute 与审批后单调拒绝；base 默认挂 `tool-call-timeout-policy`（`[P]/core/tools/src/contracts.ts:57-175,482-505`、`src/index.ts:267-290,575-597`、`[P]/bundle/base/cordis.patch.yml:452`、`[P]/guard/timeout-policy/src/index.ts:1-21`）。 | 读工具可声明 `timeoutMs`/并发安全；`host:'independent'`；`presentCall/presentResult` 原生卡片。会进入“一直等待”确认的前台写工具不声明 `timeoutMs`；Worker 工具不弹确认，可用 `exec.signal` 取消，`timeoutMs` 可作工具级兜底。模型策略 deny 放 pre-execute/authorizer，不走 guard（避免先问后拒）。 |
| **审批 / 提问** | `userQuestions.ask` 支持 `timeoutMs`（原生倒计时/`ASK_TIMED_OUT`）；approval intent 校验严格（单题、detail、options 与标签逐一对应、标签互异）；**固定审批卡仅 CUA 自己的渲染器**；通用 UI 只特判 `plan-review`，其余落普通 QuestionFlow（`[P]/interaction/user-questions/src/types.ts:36-53`、`src/index.ts:388-442`、`[P]/computer-use/cua/src/client/ApplicationApproval.tsx:15`、`[P]/client/ui-user-questions/src/client/QuestionComposer.tsx:239-255,627-648`）；`agent` 缺省时 `ask` 绕过 root 校验（`src/index.ts:365-369`）；子代理/无 answerer 返回 `DELEGATED_CALLER`/`NO_PROVIDER`。`approval.request` 需 open turn、无超时（`[P]/interaction/user-approval/src/index.ts:226-262`）。 | 前台主 Agent 写入确认用**原生通用提问**（单题+options `[允许本次写入, 拒绝]`+detail；`agent: exec.agent` 必填；不用 approval intent/remember/固定卡）；`ask` 无 timeoutMs 一直等、`timeout` 原生超时取消、auto 不问；不可用/子代理→`CONFIRM_UNAVAILABLE` 不写。**Worker 不向用户提问**：工具按模式直接提交或落提案；工作台批准用 `Modal/RiskConfirmation`。 |
| **`std:timer` / 默认模型** | `std:timer` 服务键、`ctx.std.timer` helper；`agentDefaultModel.currentSelection()` 返回默认 `{provider,model,reasoningEffort?}`（`[P]/docs/upgrade-guide/v0.4.0-alpha.2/cordis-std-timer/guide.zh.md`、`[P]/core/agent-default-model/src/index.ts:49-75`）。 | 定时器/超时用原生 helper；Worker 的 primary route 有会话用会话当前路由，无会话用 `agentDefaultModel.currentSelection()`，都没有→typed `MODEL_ROUTE_UNAVAILABLE`。 |
| **UI 原生能力** | `sidebar.panellist` + keyed `main` 是唯一全局页面扩展点；`settings.section/icon` 原生分区；`ui-primitives` 提供 Button/Switch/Tag/Pill/SegmentedTabs/Checkbox/Modal/RiskConfirmation/Toast/FailureNotice/StateDot/DisclosureRow/DiffBlock/SettingsForm*/MarkdownText 等；`--dsw-alias-*` token（暗色 `light-dark()`）；`code.viewer` 只读 CodeMirror factory；`commandUi.decorate` 增强既有 Host 命令；`shell.overlay` frame Toast 位；`plugins.detail.badge`/`plugins.bundle.settings`/`plugins.detail.section` + 包 `locale`/`meta.detail`/`icon` 提供原生插件详情（`[P]/client/ui-layout/src/client/index.ts:200-210`、`[P]/client/ui-settings/src/client/contract/slots.ts:60-83`、`[P]/client/ui-primitives/src/client/index.ts:8-147`、`[P]/docs/web-styling.md:9-21`、`[P]/client/ui-code-viewer/src/client/index.ts:35-45`、`[P]/client/commands/src/types.ts:67-122`、`[P]/client/ui-plugin-manager/src/client/slot-contract.ts:334-365`、`[P]/docs/cookbook/adding-a-package.md:17,139-152`）。 | 沿用 v2：原生组件/tokens/设置/壳/详情；删除自有设计系统/设置壳/安装范围行；5 视图；Toast 走 `shell.overlay`；确认用 `Modal`/`RiskConfirmation`；裸 `/evolution` 用 `commandUi.decorate` 打开工作台。 |
| **本地化/transport/hooks/action cards** | 原生 8 语种、`ctx.locale.register/bind/t`、`{name}` 插值、无复数规则；Typert remote 对外部包无 turnkey 流程；exact Fetch routes 公开、owner-only（`[P]/client/locale/README.md:12,40,96,138-140`、`src/client/index.ts:390-478`、`[P]/docs/cookbook/adding-a-remote-api.md:5-12,90-111`、`[P]/client/connection/src/rpc-host.ts:151-158`）。hook-protocol 仅 Claude/Codex command-hook 桥；action cards 是主回答模型输出栅栏块，不是审批/通知（`[P]/experimental/hook-protocol/README.md:12,28-32`、`[P]/interaction/action-cards/README.md:12,42-47`）。 | React 只用原生 `t`；纯 lookup 保留给非 React 错误文案；`.one` 改显式 key。保留 2 条 owner-only exact routes + 一个瘦 fetch 适配器；不迁 Typert。不用 hook-protocol/action-cards。 |

---

## 2. 目标架构

```
                     ┌──────────────────────── Client (native shell) ────────────────────────┐
                     │ sidebar.panellist + main（1 个「能力进化」页，5 视图）              │
                     │ settings.section（原生设置壳内 1 个紧凑设置页）                     │
                     │ ui-primitives / --dsw-* / MarkdownText / code.viewer / DiffBlock     │
                     │ locale.register(8) · commandUi.decorate · shell.overlay Toast        │
                     │ 2 exact routes ← 一个 fetch adapter / Query/Command 薄客户端         │
                     └──────────────────────────────┬───────────────────────────────────────┘
                                                    │ POST /api/evolution/v1/{query,command}
┌───────────────────────────────────────────────────▼───────────────────────────────────────┐
│ 平台接入层 platform/（唯一接触 @deepseek-ai/* 的地方）                                   │
│  tools（定义/annotations/presenters）· commands · routes · SkillProvider                  │
│  systemPrompt.context 动态上下文（memory/review/handoff）· auxiliary-model 三个角色槽位      │
│  userQuestions 前台 confirm 适配 · std:timer · Config/profileContext · 原生类型             │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ 应用层 application/（用例与编排，不依赖 Cordis 具体形状）                                 │
│  KnowledgeUseCases · AuthoringUseCases · ReviewCoordinator · CuratorScheduler               │
│  MergeUseCases · InsightService · ProposalService · ModelPolicyService · FeedbackService   │
│  单一 WritePipeline：prepare → authorize → commit → project；单一 Proposal 工作流           │
├───────────────────────────────┬────────────────────────────────────────────────────────────┤
│ Agent Worker 层 worker/       │ 领域层 domain/（纯 TS，无 IO / Cordis / 平台类型）          │
│  EvolutionWorkerRunner       │  SkillDocument/frontmatter · diff/merge/restructure      │
│  原生 ctx.agents.create       │  预算/保护/威胁/读证据/合并目标/整理规则/质量健康        │
│  agentCtx scoped 工具 + 收窄  │  反馈聚合 · 确定性健康/质量分析器 · 纯 reducer            │
│  自然语言 prompt/最终报告     │                                                            │
│  多轮工具循环由平台 Agent 驱动 │                                                            │
├───────────────────────────────┴────────────────────────────┬───────────────────────────────┤
│ 持久内核 Vault（唯一权威）：<home>/evolution/state.db v5    │ 物化投影 outbox：             │
│ objects/commits/proposals/events/read_evidence/meta/usage/  │  skills/、memories/ 文件      │
│ artifact 等表；事务 · CAS · 内容寻址历史 · 单写者锁 · reconcile│ （可重建，不是第二权威）    │
└─────────────────────────────────────────────────────────────┴───────────────────────────────┘
```

### 2.1 分层职责

1. **持久内核 `vault/`**：保留 SQLite Vault（`<DSH_HOME>/evolution/state.db`，`[E]/vault/vault.ts:50`、`rows/runtime.ts:58-63`，schema v5）及 objects/commits/proposals/events/read_evidence/meta/usage/artifact 表、锁/事务/CAS/回滚/物化 outbox。`[E]/platform/home-paths.ts:271` 的 `dbFile: home.db` 是陈旧/未被 Vault 打开的字段（旧 0.69 导入才用 `migrationRoot/home.db`），新设计按 `state.db` 为唯一库并修正/删除该字段。物化文件是投影；外部编辑 reconcile 成 external 版本或报冲突。删除 `change/vault-home.ts` 兼容 façade 与旧 `PlanHandler` 转换，Vault 的 commit/stageProposal/approveProposalAtomic/undo 直接由新应用层使用。
2. **领域 `domain/`**：纯函数与数据模型：技能文档/frontmatter、diff/章节定位、合并规划/目标策略、整理生命周期/合并策略、记忆预算/条目模型、威胁扫描、保护矩阵、质量/健康 13 项探针、反馈聚合、确定性 health/quality/citations 分析器。删除 replay/learningGraph/activity 回填、旧兼容 handler/策略副本。
3. **应用 `application/`**：`KnowledgeUseCases`、`AuthoringUseCases`、`ReviewCoordinator`、`CuratorScheduler`、`MergeUseCases`、`InsightService`、`ProposalService`、`ModelPolicyService`、`FeedbackService`；唯一 `WritePipeline`；唯一提案状态机。所有入口（主 Agent 工具、Worker 工具、命令、HTTP、提案批准、自动触发）调用同一用例。
4. **Agent Worker 层 `worker/`（v3 取代 v2 `tasks/`）**：`EvolutionWorkerRunner` 用 `ctx.agents.create` 创建原生 Agent，`setup(agentCtx)` 注册 scoped 工具/角色提示并收窄 inherited 工具；`agent.followup` 发自然语言任务；原生 Agent loop 多轮调用工具；监听 `session/event`/`turn/end` 收最终报告与结果；`handle.dispose()` 收尾。无 `TaskRunner`/JSON 终稿/evidence packet/固定阶段。
5. **平台接入 `platform/`**：工具定义/presenters、命令、路由、SkillProvider、`systemPrompt.context`、aux 角色槽位、前台 confirm、定时器、配置；只在这里 import 平台包/类型。域层不出现平台类型；`worker/` 通过平台公开 API 装配 Agent，不直接 import 平台内部实现。
6. **客户端 `client/`**：5 视图 + 原生设置；不 import 域/Node；只经两条 exact route；仅 `transport-browser.ts` 读全局 fetch/transport；`t`/`renderFactorySlot` 由宿主 slot 注入并向下传；不再自建语言/主题 context/Provider 外套。
7. **包结构**：3 个发布包；all patch 2 行（运行时行 `evolution` + UI 根行）+ 3 条平台 aux 偏好行；host patch 1 行运行时 + 3 条 aux 行。`evolution` 导出收敛为 `.`（UI 根行）、`./runtime`、`./client`、`./locale/*.json`、`./package.json`（迁移窗口保留 `./migrate-config` bin）；删除 `./rows/*`、`./migrate`、`./migrate-e2`。`dsh.client` 只在 `evolution` 包；all 挂根行，host 不挂。新增平台依赖：`@deepseek-ai/dsh-auxiliary-model`、按需 `@deepseek-ai/dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公共类型或 helper、`zod`（用于工具参数/配置/审核确定性数据，不用于 Worker 终稿）；全部锁平台线，G05/发布脚本重建。

### 2.2 数据所有权

| 关注点 | 权威 owner | 写入者 | 读取者 | 明确禁止 |
|---|---|---|---|---|
| 技能/记忆内容、历史、提交、提案、技能反馈/使用、复核/诊断报告、任务审计 | Evolution Vault（`state.db`+objects；物化文件是投影） | 仅应用层 `WritePipeline` | 应用层/主 Agent 工具/Worker 工具/客户端 read ops | 直接 SQL 写、文件为第二权威、平台 storage 另存一份 |
| 读证据（模型已见当前内容的证明） | 事实源：主 Agent 会话或 Worker 会话的**原生工具结果**（`skill` 加载、`skill_manage inspect`、完整读取等）；Vault `read_evidence` 表只是可重建索引/缓存 | 事件观察器/工具执行上下文记录 | authorizer/WritePipeline | 内存账本当权威；跨会话/跨 actor 转借；索引不可重建 |
| Worker 执行 trace（多轮思考/工具调用/工具结果/最终回复） | 平台 Session log（Worker 是普通原生 Agent/Session） | 平台 Agent loop/Worker 工具 | 平台会话 UI、`evolution_history`、Vault 报告引用 sessionId、审计 | 把 trace 复制成自建 JSON 结构；把 Worker 终稿当 JSON 解析 |
| 会话消息/工具事件/动态上下文/原生反馈 | 平台 Session log | 平台 Agent/工具/我们的 `PromptContext`（runtime-context 投影） | 平台 UI/压缩/查询、`evolution_history`、复核 Coordinator | 镜像整份会话日志进 Vault；以平台缓存作门禁；手写 runtime-context 消息 |
| 模型路由（复核/作者/整理 Worker 用哪个模型/effort） | 平台 `auxiliary-model-*` 偏好行（仅偏好） | 原生 Plugins 设置 | WorkerRunner `slot.resolve` → `agentOptions` | Evolution 配置再存一套 aux 模型；把偏好当授权 |
| 模型策略（哪些模型可触发自动 Worker/自动写入） | Evolution `modelPolicy` 配置 + 规则 | 原生设置表单 | pre-execute/authorizer/WorkerRunner | 依赖 `subagentModelSelection`；对用户显式命令误拦；把策略当 Worker 模型选择器 |
| 前台人工确认结果 | 平台 `userQuestions` 会话记录/原生卡片 | 主 Agent 工具执行 | 主 Agent 工具 | 自建 ConfirmTimer/审批副本；remember/永拒伪造 |
| 待批后台变更（merge/curator/condense/extract/自动维护草稿） | Evolution Vault `proposals` | Worker/用例生成，仅 user actor（工作台/命令/提案批准）可打开 | 工作台/命令 | 后台 Worker 直接询问用户或绕过提案直接做破坏性变更（显式 auto 低风险规则除外） |
| UI 主题/语言/弹窗/Toast | 平台 | 平台 | 平台组件 | 自有 tokens/dark 分支/自绘弹窗/独立语言订阅 |
| 配置 | 平台 `evolution` 行配置（原生 settings） | 原生 SettingsForm+configForms；一次性配置迁移工具 | 插件 runtime | 旧行名双读、旧参数目录、死开关、静默放宽安全项 |

### 2.3 写管线、提案与 Worker 模式

```
主 Agent 工具 / Worker 工具 / 命令 / 提案批准
  → 解析/规范化输入（纯域）+ 模式判定（前台 confirm? Worker auto/proposal/curate?）
  → 读当前 base + 读证据（本会话原生工具结果索引）+ 保护/威胁/预算/模型策略/actor 授权
  → 短事务 Vault.commit：objects/commits/events/outbox（+提案状态）
  → 事务后物化（幂等、可重试、问题显式上报；不改变已提交事实）
```

- **Worker 模式**（每个 Worker 任务一个 mode，贯穿其工具执行；模型不知/不需固定步骤，只从工具结果看到“已提交/已生成提案/被拒绝/校验错误”）：

| mode | 触发 | 写工具行为 | 读/反馈 | 说明 |
|---|---|---|---|---|
| `auto`（自动维护） | `review.auto` 触发的维护 Worker；`review.autoApply=true` 且自动任务路由命中模型策略 | 白名单低风险动作**直接提交**：memory add/replace/remove；skill create/update/patch/write_file/remove_file/restructure；feedback。删除/归档/合并/提取/pin-unpin 等 → 一律提案或拒绝（工具结果说明），**无直接 delete/archive/merge**。仍受保护矩阵/读证据/预算/威胁/authorizer/模型策略约束 | 读 `evolution_history`/`skill_search`/`skill_manage inspect`/`skill` 均可用 | 一次 Agent 循环里可边读边改边复查；工具失败/被拒会返回模型，模型可调整；已提交的多轮写入是增量事实（审计列出；超时/取消不回滚已提交部分，可 undo，见 I6/R4） |
| `proposal`（人工触发复核/合并/精简/工作台动作） | `/evolution review`、`review --deep`、`merge pair`、`condense`、工作台“按报告生成修改”等；或自动任务 `review.autoApply=false` | 所有内容写入只生成**待批提案**（`pending:true`/`proposalId`）；`extract` 两步本来提案；`merge_propose` 永远提案；不直接提交 | 读/反馈可用；`feedback` 可记录（遥测） | 模型自由多轮探索/修改草稿/调用校验工具；用户在工作台批准后 user actor 走写管线；提案 stale 时重验 |
| `curate`（整理 Worker） | `curator.llm` 自动 tick（有候选）或 `/evolution curate run` | `curator_archive`：`autoArchive=true` 且目标为确定性低风险（闲置到期、非 pinned/protected/bundled/hub）→ 直接归档提交；否则提案。`merge_propose` 永远提案；`skill_manage` 内容写全为提案；模型不能直接 delete | 读/反馈可用 | 自动 tick 拿不到候选→不启动 Worker；也可手动 `curate run` 让 Worker 全面巡检 |

- **前台主 Agent 工具**：`memory`/`skill_manage` 写入按 `skills.confirm`（auto 直接写 / ask 等用户 / timeout 原生超时取消；不可用/子代理不写）；同样走写管线与策略门；`merge`/`curate` 等动作由命令启动 Worker，主 Agent 不直接合并/整理。
- **提案**：唯一 `Proposal`（`pending → applied | rejected | superseded`）。来源：`extract` 两步、`merge_propose`、`curator_archive` 非自动、`skill_manage`/`memory` 在 Worker `proposal` 模式下的写入、`condense` 的 skill 更新稿、自动维护中高风险动作、工作台“生成修改”。存计划/base 哈希/来源 actor/模型路由/Worker sessionId；批准时重跑完整授权与 CAS；过期/冲突标 stale 给原因；不自动过期、不自动应用。**前台工具写入不暂存提案**（按原生确认）；后台 Worker 永不弹提问。
- **读证据**：事实源是主 Agent 或 Worker 会话中的原生工具结果（`skill` 加载、`skill_manage inspect`、完整文件读取等）；事件观察器按会话记录 resource/blob 哈希到 Vault `read_evidence` 索引（可重建），写工具/authorizer 校验 actor 会话的读证据与当前内容哈希一致；Worker 在自己的会话里读、在自己的会话里写，无需任务证据包/转借；主 Agent 与 Worker 证据不互借；失效 `READ_REQUIRED/STALE`；后台 actor 不能绕过 pinned/protected/background 限制。
- **不变量**：模型/IO/Worker 循环在数据库事务外；工具内提交前重验 base/CAS；Worker 多轮写入各工具调用原子、整段对话非原子（I6 明示）；后台自动 worker 只允许低风险直接提交，破坏性动作一律提案/用户操作。

### 2.4 配置与行拓扑

- **单个运行时行 `evolution`**：必需 `configEditor`；其余服务逐项 `ctx.inject(['x'], child => …)` 可选绑定（不要依赖一次注入多服务数组等全部到位）；各 surface（工具/命令/路由/provider/上下文/定时器/Worker）在独立 child scope 内注册/失败隔离；单个 surface 注册异常记诊断并关闭该 surface。配置字段用平台 volatile/实时读取，改配置不重建 Vault 连接与在飞任务；如需 loader 重载则激活/卸载幂等并保留数据。
- **一个 UI 根行**（仅 all，裸包根 `.`）：只做客户端模块加载/原生槽位/语言注册，无后台逻辑。
- **配置 schema（`evolution` 行，单行嵌套；目标字段）**：

| 分组 | 字段（目标） | 说明 |
|---|---|---|
| `memory` | `enabled`；`budgetTokens`（默认 800）；`userBudgetTokens`（默认 500）；`root`（可空=默认 `<DSH_HOME>/memories`）；`addDatePrefix`（默认 false） | 单一 token 估算口径；保留自定义根；删除 chars 双模式/`provider`/`entryPreviewChars`（200 内部常量）/`maxConsolidationFailures`（旧死字段） |
| `skills` | `root`（可空=默认 `<home>/evolution/skills`）；`protectedNames`（内置 + 用户名单）；`skillProvider`/`modelTools`/`search` 三 surface（all 默认开；host 默认关）；`confirm: 'auto'│'ask'│'timeout'`；`confirmTimeoutSeconds`（默认 120） | 保留根/保护名单；安全项迁移必须保留旧名单；删除 10 个调参/dead 字段（内部常量见附录 A） |
| `review` | `enabled`（true）；`auto`（true）；`autoApply`（默认 true，受 §8 质量门控制）；`deliver`（true） | 自动复核/自动维护 Worker：`autoApply` 决定 `auto` 还是 `proposal` 模式；间隔/实质回合阈值/Worker 超时/并发/最大输出 token 内部常量；删除 `reviewMode`/`reviewNotice`/`reviewWakeInject`/分析器开关/learningGraph/replay/activity（威胁始终开） |
| `curator` | `enabled`（true）；`intervalHours`（默认 168，保留旧节奏；内部 60s tick）；`llm`（默认 false，开启才启动整理 Worker）；`autoArchive`（默认 false） | 归档/陈旧/健康阈值/空闲门/Worker 预算内部常量（30/90/2h 等，附录 A）；`curator_archive` 自动归档仅确定性低风险；`merge`/`condense`/内容写永远提案；LLM 由 Worker 工具执行 |
| `merge` | 无独立配置（或仅固定 enabled） | 合并永远显式命令/工作台触发 Worker 并产提案；删除旧 merge 配置/模型根/审批开关 |
| `modelPolicy` | `mode: 'off'│'allowlist'`；`allowed: {provider, model}[]` | 只约束**模型发起**的写入/自动 Worker：主 Agent 写工具、自动维护/自动整理 Worker 的路由与自动提交；用户显式命令/工作台人工批准不受限；空名单+allowlist 不放行；`extract` 若由模型工具应用也过门，用户批准走 user actor |
| `surfaces` | `commands`（true） | 命令总开关；UI/路由/provider 用各自组内开关 |

- **Auxiliary 偏好行**：`auxiliary-model-evolution-review`（复核/自动维护 Worker）、`-author`（合并/精简 Worker）、`-curator`（整理 Worker）；默认 `model: primary`（Slot.Config 只允许 `'auxiliary'|'primary'|{provider,model}`；`auxiliary` 跟随共享默认/其自动候选链，无 per-task automatic）；`reasoningEffort` 省略=继承。槽位描述：`label: LocalizedText`（8 语）；`defaultModel` 三者均 `'primary'`；`defaultEffort:'inherit'`；`page:'bundle'`，`rowId='evolution'`。原生入口 **Plugins→能力进化→设置**（Models 页只显示共享 auxiliary）。缺/禁用偏好行按声明默认并 warn。Worker 把 `slot.resolve` 的 provider/model/effort 映射进 `AgentOptions`（`configure` 不适用于 AgentOptions，以 0.4 实际返回为准）；`primary` 解析见 §1 默认模型。
- **配置迁移（§2.5）**：运行时只读 `evolution` 行；0.79 旧名不双读。46+2 E3 字段→约 20 字段（附录 A）；安全相关旧值（白名单、确认模式/超时、保护名单、根、预算）必须等价/更严格导入，不静默复位。

### 2.5 升级、安全模式与回退

1. **Vault 状态升级（自动、幂等）**：首次打开 `state.db` 在一个事务内完成并记 meta：旧 pending 提案→`superseded`（reason `upgrade-0.80-legacy-proposal`，保留 plan/审计，工作台“已失效”可见不可应用；plan 不可解析也保留原文）；旧复核状态/debt/notice 键清除并重建为 `lastReviewedSeq`/`lastDeliveredArtifactId`（从当前会话尾开始）；旧 `events`/commits/objects/技能/记忆/历史全部保留（replay/learningGraph 不读旧活动，但不删审计）。
2. **配置安全模式**：检测到 0.79 旧行/旧版本标记且无新 `evolution` 配置迁移完成标记时，以**受限安全模式**启动：**禁用模型写入工具与所有自动/后台 LLM/Worker 任务**（主 Agent 写落拒绝、review auto/curator 自动/自动维护停用；工作台只读与用户显式操作受控），设置/总览显示迁移提示；不会用更宽松默认替代旧白名单/审批/保护名单。退出安全模式只能由用户显式完成迁移/确认设置（或原生设置表单保存新 `evolution` 配置）。
3. **一次性配置迁移工具**：保留独立 bin `evolve-migrate-config`（仅 0.80 窗口；不被 runtime import）读取 0.79 profile 配置（升级前 profile/备份），按附录 A 映射写入新 `evolution` 行并写完成标记；安全项逐项报告，无法映射的明确列出由用户确认，不默认丢弃。旧 0.69 数据迁移器 `./migrate`/`./migrate-e2`/`migrate/**` 不保留（0.79 最后带迁移器）。
4. **回退**：升级前备份 `evolution/`（含 state.db/WAL）、自定义 roots/memories、profile 配置；新版本保持 Vault schema v5 与技能/记忆/提交对象兼容，新提案/事件/Worker 报告为增量。Phase 3 必须做真机“升级→写新技能/记忆/提案/Worker 报告→回退 0.79→读历史/再写→恢复配置”演练；若旧版无法安全读新数据，发布说明明确“回退需先恢复备份”，演练结果入发布证据。**Worker 原生 Session 若被 0.79 不识别**，确保不影响技能/记忆/历史读取（回退前可归档/清理或随备份恢复）。
5. **破坏性变化清单**见附录 B；发布说明置顶（配置迁移、命令/页面/动作、自动维护语义、报告自由文本/Worker trace、默认值、退役项、回退）。

---

## 3. Agent Worker 执行层（worker/，v3 取代 v2 任务层）

### 3.1 为什么是原生多轮工具调用，而不是结构化输出/固定工作流

- **2026 模型能力现实**：让模型在真实工具环里观察—决策—行动—复查，比要求它一次性输出 JSON 或在预设阶段间传菜效果更好；模型可以自行决定读哪些技能/support/历史、改多少、失败后怎么改、什么时候算完成。
- **0.4 平台方向一致**：0.4 删掉了子代理 `outputSchema/structured`，但原生 Agent loop（工具调用、审批、压缩、重试、工具卡片、取消）是核心且更完整；平台自己的 `auto-review` 用一次性 JSON 只是因为它是“逐工具授权判断”这一个窄场景，不代表能力进化任务应采用一次性 JSON。
- **旧实现真正的问题不是“模型多轮调工具”，而是插件自己重造了 Agent loop/JobManager/结构化终稿协议**：`[E]/domain/review/executor.ts:421,516-560` 自写最多 12 轮/50 工具循环，`jobs/subagent-jobs.ts:58-79` 依赖 `outputSchema/structured`，`jobs/manager.ts:188-307` 自建 Job 租约/计时/输出。v3 把循环交还平台原生 Agent，插件只提供**作用域工具 + 规则/校验/授权 + 提示**。
- **不再有**：`TaskRunner`、`TaskSpec`、证据包上限/`EVIDENCE_TOO_LARGE`（资源上限由 Worker 超时/token/并发与工具自身边界控制，不预设模型必须一次看完）、严格 JSON 解析/修复重试、Zod 终稿 schema、`maintenance.author` 第二阶段、`merge.critique` 固定审稿阶段、`curator.nominate` JSON 动作清单。
- **仍然有**：工具参数/结果的 JSON schema（工具协议本身）、确定性校验器与写管线；它们是模型可调用的动作/错误反馈，不是“结构化终稿”。

### 3.2 WorkerRunner 契约（基于 0.4 公开 API）

```
create worker:
  route = slot.resolve(primary, signal)        // provider/model/effort（configure 不用于 AgentOptions）
  handle = await ctx.agents.create({
    sessionId, signal,
    meta: { cwd? },                            // 普通原生 Session；title 标注 Evolution 任务
    agentOptions: { provider, model, ...(reasoningEffort? ), maxTokens? },
    setup: async (agentCtx, agent) => {        // agentCtx 是未发布 Agent 的 scoped Context
      registerWorkerTools(agentCtx, workerContext)   // 在 agentCtx 上 register scoped 工具（不受 inherited 限制）
      agentCtx.tools.restrict({ allow: ['skill'] })  // 收窄 inherited：仅保留原生 skill 加载；其它 inherited 全隐藏
      agentCtx.systemPrompt.section({ name:'evolution-worker', order:…, text: WORKER_ROLE })
    },
  })
run:
  observe session/event for worker session (assistant/message, turn/end, tool events…)
  handle.agent.followup(createUserMessage({
    content:[{type:'text', text: taskPrompt}],
    source:{kind:'evolution-worker', form:'instructions'},   // 声明 MessageSourceMap
  }))
  await turn/end (or signal/timeout) → read final assistant text from events/readEvents (free-form report)
  outcome = completed | error | blocked | max-tokens | aborted | timeout | cancelled
cleanup:
  await handle.dispose()     // 平台取消/等待 loop 落定、注销、清理 live session/writer
```

- **角色/任务提示**：`evolution-worker` 角色提示经 `agentCtx.systemPrompt.section` 注册在 Worker 作用域（只影响该 Worker）；任务提示经 `followup` 的 user message 发送，内容是**自然语言**（目标、对象、背景、模式说明、可用工具、何时停）；不要求固定 JSON/字段/阶段；prompt 版本化用于审计/A-B。
- **工具执行**：Worker 调用的工具就是平台原生工具调用（参数 schema 校验、`tools/pre-execute`、工具卡片 `presentCall/presentResult`、错误作为工具结果回模型）；Worker 自己决定轮数；平台原生循环负责多轮 tool-call→result→next step、上下文压缩/重试、取消。**插件不设固定轮数/不解析终稿**；资源上限为 Worker 超时、最大输出 token、全局/会话并发与工具内部边界（如 `evolution_history` 返回窗口、`merge_propose` 内容上限）。
- **结果**：`WorkerResult{outcome, reportText, sessionId, route, startedAt, endedAt, toolCalls?/commits/proposals refs}`；`reportText` 是最后一条非空 assistant 文本（自由文本），不是 JSON；`outcome` 来自 `turn/end.reason`（completed / error / blocked / max-tokens / aborted 等）与超时/取消；失败/超时/取消显式记录；若已有部分提交/提案，列已生效项并标不完整（不回滚已提交工具成功，I6；用户可 undo/丢弃提案）。
- **取消/超时**：`AbortController`/原生 `std:timer`；到点/取消/插件卸载→`handle.dispose()`（平台取消并等 loop 落定、关闭 writer）；随后读/记录已发生事件；超时后不再开新工具调用。取消/超时期间的进行中工具由 `exec.signal` 中止（写工具/模型调用都应在提交前检查取消；平台工具执行保证不放弃 promise；authorizer 校验信号/基版本）。
- **并发**：同目标会话自动维护最多 1 个 in-flight；全局上限（如 4）内部常量；后台 tick 跨进程 home 锁互斥；手动命令 Worker 可并行但受全局上限；提交 CAS 防冲突。
- **Worker 会话与审计**：Worker 是普通原生 Session（无 subagent 树）；标题/归档用原生 session title/会话管理（如可用）；**原生会话日志就是完整多轮 trace**（思考/工具调用/结果/最终回复），在工作台报告行可跳转/引用 `sessionId`；Vault 保存报告摘要、model route、outcome、关联提案/提交/sessionId，不把 trace 复制成自建结构。若会话持久化/归档 API 在 all/host × web/headless 有差异，按平台 native 语义落地并实测（R2/R3）；Worker 创建失败/无 agent factory 时 typed 不可用，不静默降级为旧一次性任务。
- **读证据**：Worker 的 `skill_manage inspect`/`skill`/历史读取结果进入其原生 Session 工具结果；事件观察器建索引；写工具在 Worker 会话内校验精确读证据与当前哈希；不需要任务证据包；主 Agent 与 Worker、Worker 与 Worker 证据不互借。自动维护 Worker 同一循环里“先读后写”自然成立；如果模型没读就写，工具返回 `READ_REQUIRED`，模型下一轮可 `inspect` 后再写（工具错误驱动自我修正）。
- **模型策略与路由**：`auto`/`curate` 自动触发的 Worker 需解析路由命中 `modelPolicy.allowed`（否则跳过 + 诊断）；`proposal` 模式人工触发的 Worker 允许任意路由（只读+提案，不自动写）；`auto` 工具直接提交时 authorizer 再按 Worker 实际路由/actor 检查；实际 provider/model/effort 记录在 Worker 审计。`primary` 解析：目标会话当前路由（有则用）；无会话/无目标会话用 `agentDefaultModel.currentSelection()`；缺失 typed `MODEL_ROUTE_UNAVAILABLE`。
- **工具失败与自纠**：`skill_manage` 校验/写管线错误、`merge_propose` 校验错误、`curator_archive` 规则拒绝都作为工具结果返回（含 code/message/字段定位），模型可在后续轮调整后重试；确定性保护/授权/策略失败不因模型重试而绕过；模型停止调用工具/返回最终文本即结束；超时/取消则停。

### 3.3 Worker 工具面（全部注册在 Worker 的 `agentCtx` scope）

| 工具 | 类别 | 作用 | Worker 模式行为/关键点 |
|---|---|---|---|
| `evolution_history`（新，只读） | 会话读取 | 读目标/指定会话的原生事件摘要：用户/助手文本、工具名/参数摘要、工具结果摘要、`skill-invocation`、turn/seq；参数 `{sessionId?, fromSeq?, limit?, includeTools?}`（默认目标会话，有界窗口；更深可再调） | 基于 `ctx.sessionQuery` 精确读取（`listEvents`/`readSession` 等）或 `session.readEvents()`；返回自然语言/文本摘要给模型；无授权外提；只读；目标会话由 Worker 上下文限制/校验；供复核/自动维护 Worker 了解对话，不要求一次塞满证据包 |
| `skill`（平台原生，继承保留） | 技能加载 | 平台 `tool-skill` 按名加载技能正文/资源目录；只读 | 通过 `tools.restrict({allow:['skill']})` 保留；Worker 也可用 `skill_manage inspect` 获取正文+support 文件 |
| `skill_search` | 搜索 | 原技能搜索；只读 | 同前台；不依赖 cwd |
| `skill_manage` | 读写 | 12 actions：`inspect`（只读正文+support/库摘要）、`feedback`、`create`/`update`/`patch`/`write_file`/`remove_file`/`restructure`/`delete`/`extract`/`pin`/`unpin` | `inspect`/`feedback` 始终可用（feedback 记遥测）；`auto` 模式：create/update/patch/write_file/remove_file/restructure 可自动提交（受保护/读证据/预算/威胁/模型策略/authorizer；后台仅非 pinned/protected/bundled/hub；`delete`/`extract`/`pin`/`unpin` → 提案或拒绝并在结果里说明）；`proposal`/`curate` 模式：内容写一律提案；`extract` 第一步提案；`presentCall/presentResult` 原生卡片；写工具不声明 `timeoutMs`（前台确认场景），Worker 用 `exec.signal` 取消；`host:'independent'` |
| `memory` | 读写 | 原生 memory 工具（add/replace/remove/operations） | `auto` 模式：直接提交（预算/读证据/actor/authorizer/策略）；`proposal`/`curate`：提案；前台主 Agent 仍用确认策略；`presentCall/presentResult` |
| `merge_propose`（新，Worker 工具；前台主 Agent 不暴露） | 合并提交 | 参数 `{target, sources:[a,b], mode, content, notes?}`；读取当前目标/来源/策略，确定性校验 frontmatter/名称/预算/威胁/保护/引用/support/合并策略/目标模式；通过→创建统一待批 `Proposal`（写 target 更新+来源归档计划+内容对象/base 哈希/来源 Worker/route），返回 `{ok:true,proposalId}`；失败→`{ok:false,errors:[{code,message,path?}]}` 作为工具结果供模型修正重试；**永远不直接提交** | `merge` Worker 的核心动作；也可在 `curate` Worker 提议合并；用户批准后 user actor 经写管线应用；旧 `mergeStaging`/`merge_stage` 不回归；多轮修订由模型自己决定，无固定 critic 阶段 |
| `curator_archive`（新，Worker 工具） | 整理动作 | 参数 `{skillId, reason}`；校验存在/pinned/protected/bundled/hub/已归档等；`curate` 或 `auto` 模式且 `curator.autoArchive=true` 且目标为确定性低风险（闲置到期等规则冻结）→ 直接归档提交（background actor）；否则创建待批提案并返回 `{ok:true,pending:true,proposalId}`；拒绝/错误返回明确工具结果 | 整理 Worker 用；合并走 `merge_propose`；精简/重写走 `skill_manage`（curate→提案）；不直接 delete/覆盖；`autoArchive` 默认 false；`curator.llm` 默认 false |

- Worker 不继承：`run_code`、bash/pwsh、fs 读写/搜索、web、subagent、jobs、plan/goal/schedule、user_questions/approval 等平台工具（`tools.restrict({allow:['skill']})` 只留 `skill`；自有 scoped 工具不受限制）。因此 Worker 不能擅自跑 shell/改工作区/向用户提问/起子代理；能力全部走 Evolution 工具与确定性写管线。**需实测**：`allow:['skill']` 在各安装形态/预设下成立；自有 scoped 工具不被 restrict 屏蔽；若平台某形态没有 `skill` 工具，`restrict` 会抛错→Worker setup 明确失败（R1）。
- 前台主 Agent 的工具面保持 `memory`/`skill_manage`/`skill_search`（all）；`merge_propose`/`curator_archive`/`evolution_history` 仅 Worker scope，不污染主模型工具集。

### 3.4 Worker 角色与触发

| Worker 角色 | 槽位（模型） | 触发 | 模式 | 提示（自然语言，非固定步骤） | 工具重点 | 产出/落点 |
|---|---|---|---|---|---|---|
| **维护/自动复核 Worker** | `evolution-review` | `ReviewCoordinator` 在实质回合/间隔边界自动触发（`review.auto`）；或工作台“复核/维护”按钮 | `auto`（`review.autoApply=true` 且自动路由命中策略）或 `proposal`（`autoApply=false`/策略不允自动） | “这是会话 X 的自动复核/维护：查看最近工作与涉及的技能/记忆，判断是否有值得沉淀/修正的内容；有则用工具改进或提议，没有就明确 no-op；完成后总结做了什么/发现什么/未做什么；遵守工具返回的约束。” | `evolution_history`、`skill_search`、`skill`、`skill_manage`、`memory` | Vault 报告（final text+sessionId+route+outcome+commits/proposals）；`auto` 低风险写入直接生效；待批提案/异常/无变更需提醒→`evolution-review` 上下文 |
| **手动/深度复核 Worker** | `evolution-review` | `/evolution review [skills...]`、`review --deep`、工作台 | `proposal` | “复核会话/指定技能，必要时用工具读取技能/support/历史；如发现值得的改动，用工具生成提案（或提案修改）；最后给出发现与建议。” | 同上，写→提案 | 报告 + 提案；不直接改库；用户在工作台看报告/批提案 |
| **合并 Worker** | `evolution-author` | `merge pair <a> <b> --target … --mode …`、工作台合并动作 | `proposal` | “合并 A/B 到目标，保留目标独有内容，按给定 mode；先用工具读材料，写合并稿后调用 merge_propose；校验失败按错误修正并重试；完成给摘要。” | `skill`/`skill_manage inspect`/`skill_search`/`evolution_history`/`merge_propose` | 提案（批准后写 target+归档 sources）；可撤销；无固定审稿阶段 |
| **精简/重写 Worker** | `evolution-author` | `/evolution condense <skill>`、工作台 | `proposal` | “精简/重组目标技能并保留语义与引用，用工具读取、改写、复查，提交提案；给出摘要与取舍。” | `skill_manage`（inspect/update/patch/write_file/…→提案）、`evolution_history` | 提案 |
| **整理 Worker** | `evolution-curator` | `CuratorScheduler` 自动 tick（`curator.enabled`+`curator.llm`+有候选）；`/evolution curate run`；工作台 | `curate` | “巡检技能库：查看候选与证据，判断归档/合并/精简/保留；需要时用工具提议或按规则归档；不要越权；完成后总结。” | `skill_search`、`skill_manage inspect`、`evolution_history`、`curator_archive`、`merge_propose`、`skill_manage`（提案） | 低风险自动归档（`autoArchive`）或提案；报告 |

- **自动维护流程**（单 Agent 循环，无两阶段）：ReviewCoordinator 触发 → 启动维护 Worker（auto/proposal 模式）→ 模型用 `evolution_history`/`skill_search`/`skill`/`skill_manage inspect` 读需要的材料（可多轮）→ 决定 no-op/改技能/写记忆 → 调 `skill_manage`/`memory`（auto 低风险提交或 proposal 提案；`delete`/`archive`/`merge` 等只能提案/拒绝）→ 工具返回成功/失败/提案 id/校验错误 → 模型可继续读/改/修正 → 最终自然语言总结。**无固定 findings JSON、无单独 author 阶段、无固定审稿阶段**。
- **合并流程**：启动合并 Worker → 模型读来源/目标/support → 写合并稿 → `merge_propose`（失败返回校验错误，模型可多轮修正）→ 提案 → 模型总结。**无固定 author→critique→revise 流水线**；确定性校验 + 用户批准是安全门；模型可自行复查（多次 inspect/merge_propose）。
- **整理流程**：确定性扫描给出候选/指标（可选提示，不强制模型只看这些）；Worker 可自行用 `skill_manage inspect`/`skill_search`/`evolution_history` 查证据；调 `curator_archive`/`merge_propose`/`skill_manage`；报告。无固定提名 JSON。
- **人工触发 Worker 永远 proposal/curate 不自动写**（合并、精简、深度复核、`curate run` 手动？手动 curate run 仍 `curate` 模式但可 `autoArchive` 规则自动归档？定义：手动 `curate run` 只有显式 `autoArchive` 才自动归档，否则提案；与自动 tick 同规则；用户可预期）。自动维护仅 `review.autoApply`+策略+`auto` 低风险白名单可写。

---

## 4. 模型可见上下文：原生 `systemPrompt.context()`（沿用 v2）

三个 `PromptContext` 注册在 systemPrompt 可选作用域（`ctx.inject(['systemPrompt'], child => …)`），`name` 稳定、`order` 有限（建议 memory 700 / review 710 / handoff 720，避开内置；实测）、`interpolate:false`、`required:true`：

| section name | 内容 | 生命周期/交付 |
|---|---|---|
| `evolution-memory` | Vault 当前记忆渲染（`MEMORY.md`/`USER.md`，节标题，≤预算；空→''） | 纯函数读当前 Vault；随记忆修订变化，稳定无时间戳；平台 runtime-context 自动 supersession/压缩重试重建；无交付状态 |
| `evolution-review` | 最新未交付、需模型注意的 Worker 报告摘要（仅主会话、`review.deliver`、且有待批提案/未提交建议/异常；**自由文本摘要截断到有界长度**，不解析 JSON/不要求 findings 结构） | 观察 `session/event` 中 source.kind=`runtime-context` 且 `sections` 含 `evolution-review` 的 `user/message`，**该快照之后出现下一条 assistant/message（模型实际用到上下文）**才标 `lastDeliveredArtifactId`；快照写入但模型未响应/取消→下次重投；标已交付后 provider 返回 ''，下次装配移除 section。投递条件由 Vault 事实决定：Worker 有未应用提案/失败/无提交且有报告→投；auto 全部提交成功且无提案→不投（工作台可见） |
| `evolution-handoff` | 用户显式“交给模型”的维护/整理摘要与待办（仅主会话、一次性、无 TTL） | 同 review：模型实际使用后清除；无 idle 注入/wake |

- 机制依据同 v2：`PromptContext` 每次装配/admission refresh 求值；`renderContextSections`/`joinContextSections`；`RuntimeContextProjection` 写 durable `user/message`（source.kind=`runtime-context`, form=`snapshot`），同 step overflow 重试重建；平台处理 supersession/compaction。不写 `createUserMessage`/自定义 source、不用 `agent/pre-step`、不扫 `surface`/`snapshotEvents`。
- 主会话判定用原生 header/lineage（`parentSession`/`origin==='subagent'` 等）只向主会话投 review/handoff；memory 对所有会话（含 Worker）可用；不向 Worker 投父会话提醒。
- 不向 idle 会话注入/wake；提醒只在下一次模型 step 出现；工作台总是显示全部报告/提案。内容稳定无时间戳/随机 id，避免 runtime-context 抖动。
- 安全/预算：memory 受预算/威胁过滤；review 摘要只放有界文本+报告 id，不内联整库；文案标明“Evolution Worker 报告摘要，请自行核对证据”；不把模型输出当可信指令。
- 不采用旧 `systemPrompt.section('evolution-memory')`、`agent.inject/followup` notices、`tools/post-execute additionalContexts`、action cards。Worker 角色提示用 agent-scoped `systemPrompt.section('evolution-worker')`（只对该 Worker，不是主会话演化上下文）。

---

## 5. 逐功能原生设计

### 5.1 记忆（Memory）

- **用户可感**：模型用 `memory` 保存跨会话事实/偏好；预算内自动进入上下文（runtime-context 快照，不重建系统提示）；工作台知识库→记忆查看条目/预算；前台写入可选确认（auto/ask/timeout）；Worker 可自动维护记忆（auto 模式）或产提案（proposal/curate）。
- **实现**：Vault 权威（两块文档+对象/提交历史），物化 `<memory.root>` 或默认 `<DSH_HOME>/memories/{MEMORY,USER}.md`；预算统一 token（`memory.budgetTokens`/`userBudgetTokens` 默认 800/500）；删除 chars 双模式/`provider`/旧别名；`operations[]` 最终文本原子校验预算；删除/超额/冲突明确。`memory` 工具原生 `ToolDefinition`（`host:'independent'`、`presentCall/presentResult`；前台写不声明 `timeoutMs`）；前台确认走统一 confirm；Worker 模式按 §2.3（auto 直接写/提案）；模型来源写必须过 `modelPolicy` 与读证据（主 Agent 或 Worker 本会话工具结果索引；替换/删除读证据规则保留）。上下文：§4 `evolution-memory` `PromptContext`（required）。外部编辑 reconcile 导入 external 或报 `MEMORY_DRIFT/OVERSIZE`。保留 `memory.root`。
- **删除/简化**：`platform/confirm.ts` 自建超时/映射；旧 systemPrompt section 注册；`evolution-approval` 前台暂存；chars/provider/旧死配置；旧参数文案表。

### 5.2 技能库与平台 `skill` 集成

- **用户可感**：模型/Worker 用平台原生 `skill` 工具或 `skill_manage inspect` 读取技能正文/support；`/name` 由平台处理；工作台浏览/阅读/搜索/历史；外部编辑识别；pin 技能不被整理/删除。
- **实现**：Vault 权威；`SkillProvider` 按 0.4 契约适配（内部 `contentRevision` 驱动 control `invalidate`；candidate/observation/control 字段按 0.4）；平台 `tool-skill` 独占目录/加载/`/name`（不注入第二目录/不处理 `/name`）。提交更新 `contentRevision`→invalidate；跨进程外部编辑由轻量 RevisionWatcher/on-sync 发现并 reconcile。`skills.root` 保留；原生 `skill` 加载正文/资源目录是主读路径之一，support 文件经 `skill_manage inspect`（Worker 同样）。工作台阅读用 `MarkdownText`、源码/历史用 `code.viewer`、结构化对比 `DiffBlock`/统一 diff；`MarkdownDocument` 保留错误边界/截断/前部元数据分类。
- **删除**：重复 provider/旧配置切换；手抄 provider 类型改平台公开类型；自绘阅读切换/冗余 history 视图；不要把 `contentRevision` 当平台字段。

### 5.3 技能编写（`skill_manage`）

- **用户可感**：前台主 Agent 安全创建/改写/拆分技能（含 support）、查看技能/support、记负反馈、pin/unpin；有读证据/预算/保护/威胁门禁与可配确认；破坏性/两步动作进提案；历史可撤销恢复。Worker 能自主多轮 `inspect`→修改→复查/修正，低风险自动提交或提案。
- **动作集**：`inspect`（只读：有 name 返回正文+support JSON，无 name 库摘要；平台 `skill` 工具不列/读 support，保留）+ `create`、`update`、`patch`、`write_file`、`remove_file`、`delete`、`restructure`、`extract`（两步提案）、`feedback`、`pin`、`unpin`（12 个；删只读 `review`/`list`；边界/错误码实现前冻结）。同一工具定义在全局主 Agent scope 与 Worker agentCtx scope 注册；Worker 通过 context/mode 决定写行为。
- **写链**：`AuthoringUseCases` + 统一 `WritePipeline`（frontmatter/名称/正文/support/引用重写/预算/威胁/保护/读证据）；`extract` 第一步只生成统一提案，第二步按 `proposal_id`（模型工具应用过策略门，用户批准走 user actor）；后台 Worker 不能直接 delete/archive/merge，只能提案或授权低风险动作。
- **读证据**：主 Agent/Worker 的本会话原生工具结果（`skill` 加载、`skill_manage inspect`、完整文件读取）由事件观察器按会话/资源/blob 哈希入 Vault 索引（可重建）；写工具/authorizer 校验当前内容与证据哈希、actor 会话一致；不跨会话/不转借；失效 `READ_REQUIRED/STALE`；Worker 没读先写→工具返回 `READ_REQUIRED`，模型可下一轮 `inspect` 后重试；后台 actor 不绕过 pinned/protected。
- **确认**：前台主 Agent 写按 `skills.confirm`；Worker 不弹确认（auto/proposal/curate 模式）；`absorbed_into` 归档走合并/提案/用户动作。
- **呈现**：`presentCall`（创建/更新技能 X、写 support…）、`presentResult`（成功/失败/提案/校验错误）；`host:'independent'`；前台写不声明 `timeoutMs`；Worker 工具可用 `exec.signal` 取消。
- **反馈**：保留 `feedback`（模型/Worker 报告技能问题）；原生 message feedback 独立信号（§5.5）。

### 5.4 技能搜索（`skill_search`）

- **用户可感**：模型/Worker 先搜候选再按名加载；摘要/匹配依据/截断；不依赖 cwd。
- **实现**：纯只读原生工具（`host:'independent'`、`isConcurrencySafe`、`presentCall`）；索引名称/描述/whenToUse（MiniSearch 或等价纯实现；可重建；提交触发 refresh/invalidate）；范围=当前可见技能摘要；无 cwd 不再 `degraded`；仅 `skills.search` surface。Worker 同样可用。
- **删除**：旧 search 行、workingDirectory 依赖/降级分支、`skill-search.searchEnabled/mode` 旧名。

### 5.5 复核、反馈与自动维护（Review / Feedback / Auto-maintenance）

- **用户可感**：自动复核/维护由**原生多轮工具 Agent**完成：它会查会话、翻技能/support/历史、决定改或提议、失败能自行修正；低风险可自动落盘（受 `review.autoApply`/策略/保护/质量门），其余进待批提案；工作台展示**报告（Markdown 自由文本）+ 原生 Worker trace + 关联提案/提交**；用户可随时 `/evolution review` 或按钮启动复核 Worker（只读+提案）；负反馈影响质量/健康/整理；不再有往主对话注入复核提示的旧模式，也不再有结构化 findings JSON。
- **ReviewCoordinator**：观察原生 `session/event`（顶层工具调用 + PTC inner `tool/ptc-dispatch*` 归一、用户/助手文本长度、memory/skill 工具与 `skill-invocation` 信号）；只处理主会话（子代理/ fork 独立会话不计入父）；每会话状态仅 Vault meta：`lastReviewedSeq`、`lastDeliveredArtifactId`、`workerSessionId?`、`inFlight?`（内存 single-flight）；无 debt/notice 账本；重启/恢复从原生会话日志 `sessionQuery`/`readEvents` 回填上次复核边界后信号；阈值/间隔/并发/超时为内部常量（旧语义见附录 A）。触发时收集轻量上下文（目标 sessionId、boundary seq、涉及的技能/记忆线索、最近工作摘要可交给 Worker 自己用 `evolution_history` 读取），启动维护 Worker（auto/proposal 模式）。
- **Worker 报告**：自由文本（建议结构化 Markdown 供人读），存 Vault `review` report 制品（task kind、触发、目标 session、workerSessionId、实际 route、outcome、reportText、关联 commits/proposals、起止/耗时/usage 若可取）；不解析 JSON、不要求 findings 字段/严重度 schema。确定性 health/quality 仍单独产结构化指标（Insights 展示）。
- **自动写入边界**：`auto` 模式低风险白名单见 §2.3；破坏性/归档/合并/提取一律提案/拒绝；`review.autoApply=false`→proposal 模式；模型策略/保护/读证据/威胁/预算/authorizer 始终强制；自动 Worker 可能多轮增量提交，超时/取消前已提交的保留并审计（可 undo），不宣称整体回滚（I6/R4）。质量门未通过时默认 `autoApply=false`（只读+提案）。
- **交付**：§4 `evolution-review` 摘要；条件由 Vault 事实：Worker 产生待批提案或 outcome 失败/超时/取消，或有报告但无任何提交（建议未落盘）→ 投递（`review.deliver=true`）；`auto` 全部成功提交且无提案→不投；不 wake、不 `agent.inject`。报告工作台可见；模型实际使用后标 delivered。
- **反馈**：显式 `skill_manage feedback`（模型/Worker 负向）进入 `FeedbackService`/质量/健康/整理；原生 message feedback 独立可撤销观察信号（latest rating/删除同步；仅该回合实际 `skill-invocation` 关联；不入质量/健康/整理分；只在 Insights“用户评价”展示）；改/删同步；可选 Phase 2 末/Phase 3 接入，不阻塞核心。
- **删除**：`domain/review/{executor,aux-delivery,auto-delivery,aux-queue,context,model,debt}` 旧执行/投递/通知状态机；`jobs/**`；`reviewMode/reviewNotice/reviewWakeInject/...`；replay/learningGraph/activity 分析器/读模型/页面；`platform/review-aux.ts`/ALS/tool-context；tasks 层（不存在）；旧结构化 findings 读模型/告警级别展示；旧 `review-prompts.ts` 工具版重写为角色/任务自然语言提示。

### 5.6 整理器（Curator）

- **用户可感**：按周期由确定性扫描发现候选；若开启 `curator.llm`，由整理 Worker 自己查证据并提议归档/合并/精简/保留；`autoArchive=true` 时低风险归档自动执行，其余进提案；暂停/状态/报告可见；不静默删改用户内容。
- **实现**：确定性生命周期扫描（stale/usage/feedback/quality/保护/pin）纯规则，生成候选/指标（供提示/工作台）；`CuratorScheduler` 以原生 `std:timer` + effect 托管、`intervalHours` 默认 168（内部 60s tick + `lastRunAt`）、单飞、跨进程 home 锁；`enabled`/`llm`/pause 状态 Vault。Worker 触发：自动 tick 且 `curator.llm` 且有候选，或 `/evolution curate run`；`curate` 模式（§2.3）；Worker 工具 `curator_archive`/`merge_propose`/`skill_manage`/`skill_search`/`evolution_history`；无固定的 nominate JSON 动作清单，模型可自由多轮巡检/查证/提议/按规则归档；`autoArchive` 默认 false；LLM/合并/精简内容永不直接提交（除低风险 archive 规则）；报告存 Vault；崩溃后下一 tick 重扫（幂等）；无 run 账本/租约/输出环。
- **命令/工作台**：`/evolution curate run|status|pause|resume`、工作台 Insights/总览“整理”按钮；报告=Worker 报告+诊断制品；删除旧 scope/restore/consolidate/runs/skipped/resume --clear 等空转/重复动词。
- **删除**：`rows/curator.ts` 裸 `setInterval`/旧 run 账本；`domain/curator` 重复编排/旧命令；`curator.*` 12 字段按附录 A 收敛；tasks 层的 `curator.nominate`。

### 5.7 合并（Merge）

- **用户可感**：选中两个重叠技能、指定目标/模式，合并 Worker 自己读取材料、起草、调用 `merge_propose` 提交（校验不过会根据错误修正重试），最终成为待批提案（可预览/批准/拒绝/撤销）；候选扫描可解释，不后台自动合并。
- **实现**：保留确定性候选扫描/评分/理由/目标策略；`merge pair` 启动合并 Worker（`evolution-author` 槽位，`proposal` 模式；提示含 pair/target/mode/约束；工具 `skill_manage inspect`、`skill`、`skill_search`、`evolution_history`、`merge_propose`）。模型可多轮读/写/调用 `merge_propose`；工具内确定性校验（frontmatter/名称/预算/威胁/保护/引用/support/目标策略/引用完整性）失败返回结构化错误供模型修正；成功创建统一提案（目标更新+来源归档计划+内容对象+base 哈希+来源 Worker/route/sessionId）。**无固定 `merge.critique` 阶段/审稿 Worker**；模型可自行复查/多次提交，最终由确定性校验+用户批准把关；旧 AuxModel 二审不再保留为独立子系统（如需独立审稿可由用户/workbench 另起复核 Worker 或以后按需新增工具，不作为固定流程）。批准后 user actor 走 `WritePipeline`（目标更新、来源归档、历史/回滚）；stale 检测；拒绝/取消标提案；`merge undo --run/--tx` 走统一历史 undo；无旧 PlanHandler 特例。
- **命令**：`merge scan|candidates|pair|approve|reject|undo|status`（提案取消/拒绝可由待批/merge 命令承载，实现前冻结）；删除 `runs/skipped/reconcile/resume/report/doctor` 等无账本/重复项。
- **删除**：`jobs/merge-author-port.ts`/`session-job.ts`、merge aux 模型端口、旧 `domain/merge` 兼容/空转/审批分支与退役配置、tasks 层 `merge.author`/`merge.critique`。

### 5.8 健康、维护与洞察（Health / Maintenance / Insights）

- **用户可感**：一个“洞察”入口查看技能库健康、质量告警、重复候选、引用/覆盖问题、用户评价、Worker 复核报告与提案；可启动复核/扫描/整理/合并 Worker；显式把摘要交给模型；不再分散在健康/维护/诊断/参数多页。
- **实现**：`InsightService` 确定性诊断引擎保留**全部 13 个健康 probe 信号**（`dedup_group`、`prefix_cluster`、`usage_observed`、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`）与 `scan.status=complete|partial|unavailable`/unreadable/supportUnknown/supportIncomplete/truncated/reasons 契约；**扫描不完整不得称 healthy/no_issues**，报告显式列覆盖/缺口（产品红线）；维护=全量扫描（诊断+候选+报告），健康=基础探针；结果为 Vault 诊断制品（可历史查看）并更新摘要；只读不自动修复。旧 `maintenance` 状态/报告/日志改由洞察报告+Worker 报告承接；冷却/超时/单飞内部常量；无旧 run 账本/空转命令。
- **交接**：仅用户显式“交给模型”/`/evolution scan --handoff` 时写 pending handoff，由 §4 `evolution-handoff` 上下文投递一次（模型实际使用后清除），无 TTL/systemPrompt 一次性 hack/`maintainHandoffOnSettle` 自动注入。
- **Worker 报告**：Insights 展示最近 worker 报告（Markdown）、关联提案/提交、Worker sessionId 跳转；报告可“知道了/忽略”（Vault report 状态，仅工作台不再突出；不影响模型投递语义/不要求模型调工具）；无 findings JSON/严重度结构；确定性质量/健康指标仍结构化展示。
- **删除**：`rows/skill-health.ts`/`maintenance.ts` 旧装配、独立 skill-health 行/配置、`maintenance_probe` 残迹、旧健康/维护读模型/页面/空转命令；旧 `review.analyzers` 开关（威胁不可关）；tasks 层无维护任务（维护确定性+Worker 复核）。

### 5.9 审批、确认与模型策略

- **用户可感**：默认不弹窗直接执行；可在设置改“每次写入都问（一直等）”或“超时自动取消”；白名单只允许受信任模型发起自动写入/自动 Worker；后台 Worker 的修改集中到“待批变更”确认；拒绝/超时/不可用明确且不写入。
- **控制面 A：模型策略（无 UI）**：`ModelPolicyService`；`mode='allowlist'` 时：
  - 主 Agent 发起的 `memory`/`skill_manage` 写（含模型工具 `extract` 第二步应用等）→ `pre-execute` deny + authorizer 重验（`MODEL_NOT_ALLOWED`，不弹确认）；
  - 自动复核/自动维护 Worker：自动触发前解析 Worker 路由；不在名单→跳过并记诊断（手动复核 Worker 允许，因为只读+提案）；`auto` 工具直接提交时 authorizer 再按实际 Worker route 校验；`curator` 自动 Worker 路由不在名单→不自动启动/不自动归档；`condense` 等人工 Worker 允许（提案）；空 allowlist+allowlist 拒绝所有模型发起写/自动 Worker；
  - 用户显式命令、工作台/命令人工批准（user actor）不受限；Worker 路由取 `slot.resolve` 实际结果并记录；主 Agent 路由取 `agent.model.current()`/`modelSelection`/`request.header.config`；不依赖 ALS/ReviewModel 上下文。
  - 不在 `tools.guard` 做模型策略（guard 在审批后）；guard 仅与确认无关的单调硬限制；authorizer 最终重验。
- **控制面 B：人工确认（前台主 Agent）**：唯一 `confirm` 端口 → `ctx.userQuestions.ask` 通用提问：单题 `{id:'evolution-confirm', header:…, question:…, detail:…, options:[{label:'允许本次写入'},{label:'拒绝'}]}`，`agent: exec.agent`，`signal` 外部取消绑定；**不用 approval intent/remember/固定卡**（0.4 通用 UI 无固定审批卡）。模式：auto 不问；ask 不传 `timeoutMs`（一直等，用户选择/外部取消）；timeout 传 `confirmTimeoutSeconds`（原生 `ASK_TIMED_OUT` 取消不写）；只有选中“允许本次写入”算允许，其余/自定义/取消/超时/不可用不写。`exec.agent` 缺失/子代理/`NO_PROVIDER`/`DELEGATED_CALLER`/服务缺失→`CONFIRM_UNAVAILABLE` 不写（旧 ask 无 prompt 放行取消，更严格）；确认型写工具不声明 `timeoutMs`。**Worker 不调用 userQuestions/不弹确认**；后台写入走模式/提案/authorizer。
- **控制面 C：待批提案（后台/两步）**：统一 `ProposalService`（§2.3）；工作台“待批变更”用 `Modal`/`RiskConfirmation`/`DiffBlock`/`MarkdownText` 预览批准/拒绝；批准=user actor 走 `WritePipeline` 重验 base/保护/威胁/读证据；stale 明确；不自动过期/不自动批准；`extract` 第一步、`merge_propose`、`curator_archive` 非自动、`skill_manage`/`memory` proposal 模式、自动维护高风险动作/未应用草稿进这里；没有 `evolution-approval` 独立开关/暂存/TTL/审批页。
- **删除**：`domain/policy/confirm.ts` 自定义超时器、`platform/confirm.ts` 旧映射、`evolution-approval` 行/配置/页、旧 `approval.view`、`domain/model-whitelist` 旧上下文读取（纯规则保留重写）、ALS/ReviewModel/tool-context、tasks 层确认/审批路径。

### 5.10 工作台、设置、命令、国际化与插件详情

**5 视图（一个侧栏入口“能力进化” + 一个原生设置分区）**

| 视图 | 用户问题 | 主要内容 | 原生复用 |
|---|---|---|---|
| 总览 | “库怎么样？有什么等我处理？” | 技能/记忆计数与预算、待批提案数、最新 Worker 报告/复核摘要、健康告警、快捷动作（复核/扫描/整理/合并） | 域组件 Stat/PctBar、`Tag`、`Button`、`FailureNotice`、`DisclosureRow` |
| 知识库 | “有哪些技能/记忆？内容/历史？” | Segmented tabs 技能/记忆；列表/筛选/详情（`MarkdownText`）、历史版本与差异（`code.viewer`/`DiffBlock`）、pin/undo/restore/归档、发起合并/精简；记忆条目/预算/最近变更 | `MarkdownText`、`code.viewer`、`DiffBlock`、`SegmentedTabs`、`Modal`/`RiskConfirmation` |
| 洞察 | “问题/建议/复核报告？” | 健康（13 信号/覆盖缺口）/质量/合并候选/整理建议/用户评价/Worker 报告（Markdown 自由文本+原生 trace 链接+已读/忽略）；启动复核/扫描/整理/合并；历史报告 | `SegmentedTabs`/`DisclosureRow`/`Tag`/`FailureNotice`/`CodeViewer`/`Button` |
| 待批变更 | “哪些改动等我确认？” | 统一提案列表（来源/摘要/stale 原因/base）、预览（Markdown 或 Diff）、批准/拒绝、结果链接；“已失效（升级）”旧提案只读 | `Modal`、`RiskConfirmation`、`DiffBlock`、`MarkdownText`、`Tag` |
| 设置（原生分区） | “怎么调行为/确认/模型策略？” | 紧凑原生表单：记忆预算/根、技能根/保护名单/确认策略、复核开关（enabled/auto/autoApply/deliver）、整理开关（enabled/intervalHours/llm/autoArchive）、模型策略白名单；只读状态（版本、Vault rev/位置、服务面、aux 任务当前解析模型与“在 Plugins 设置里调整”提示）；安全模式迁移提示 | 原生 settings shell、`SettingsForm`/`SettingsFormModel`/`SettingsValueField`/`Switch`/`Checkbox`、`Tag`、`FailureNotice`；**aux 任务模型在 Plugins→能力进化 设置页配置，不在 Evolution 设置里重做选择器** |
| 插件详情 | “装的什么、版本/范围？” | 原生标题/描述/版本/来源/图标；`plugins.detail.badge` 仅 bundle subject 显示安装形态（完整/自动化）；版本从包元数据生成 | 包 `locale/*.json`、`meta.detail`/`icon`、`plugins.detail.badge`/`plugins.bundle.settings`（如确需）；删除 `InstallScopeRow`/`FAMILY_VERSION` 硬编码 |

- **Worker trace 展示**：Worker 是原生 Session；工作台报告行可显示报告文本 + “查看执行记录”链接/跳转（平台会话 UI 或原生 session 路由就绪时）；不把 trace 解析成自定义结构。自动 Worker 的会话标题/归档按原生语义（实测；可归档/隐藏以免污染会话列表，保留/引用 trace 在 Vault）。
- **删除视图**：旧 Approval（并入待批）、Merge（知识库/洞察动作+待批）、Curator（洞察/总览/设置）、Maintenance/Health（洞察）、Memory 独立（知识库）、Diagnostics/Params/Replay/Learning Graph（删/退役）。
- **样式**：删 `styles/tokens.css.ts`（硬编码浅色+`body[data-ds-dark-theme]` fork）、重复 Button/Switch/Pill/Spinner/Notice/Banner/Tabs/Copy；保留布局 CSS/域组件并改 `--dsw-alias-*`/CSS Modules/`light-dark()`；原生 `Modal` 传送 body，不依赖 scoped `--evo-*`；原生 `Toast` 挂 `shell.overlay` 一处；`window.confirm`/连点两次 arm 改 `Modal`/`RiskConfirmation`。
- **命令**：保留 Host `/evolution`；`commandUi.decorate` 让裸 `/evolution` 打开工作台，带参数走 Host；新动词（实现前冻结）：`review [skills...]`、`curate [run|status|pause|resume]`、`merge scan|pair|approve|reject|undo|status`、`scan [--handoff]`、`skill undo|restore|pin|unpin`、`help|status`；删除 replay/params/doctor/approvals 及旧 merge/curator 空转。所有工作台动作有按钮；`/graph` 删除。
- **i18n**：8 语保留；`LocaleNamespaceMap` 单 namespace；React 只用原生绑定 `t`（slot 注入/`ctx.locale.bind`），删 `makeT/useT/language`；非 React 错误文案保留纯 lookup；`.one` 复数改显式 key；一个目录源生成客户端字典与三包 `locale/*.json`；删 param-copy/参数目录重复表。
- **数据层/transport**：保留 2 条 owner-only exact routes；仅一个 `transport-browser.ts`（可选注入 carrier 优先，否则 global fetch）；删旧 seat 协商/双 transport/启发式错误修补；精简 QueryClient/CursorCache（约 500-700 行，原生 `useSyncExternalStore` 或简单订阅；按返回 rev 失效）；无 SSE/推流（Worker 报告在完成后可见，轮询/刷新）。
- **设置迁移**：旧 46+2 E3 字段→约 20 字段，完整映射附录 A；安全项等价/更严格导入；`evolution-approval` 旧语义→前台 `skills.confirm`（ask 不可用不再放行）+后台统一提案；`reviewMode` 删除（单一 Worker 引擎：自动维护 auto/proposal，手动 proposal；无 inject 模式）；`review.autoApply` 新字段控制自动 Worker 直接提交 vs 提案；`curator.llmReview`→`curator.llm`（真实可用，默认 false）；`autoArchive` 默认 false（更严格）；`mergeApproval` 退役（永远提案）。

### 5.11 可观测性、诊断与审计

- 只读 `status`/`overview` 查询提供版本、Vault rev/位置、服务/面可用性、工具/命令注册状态、安全模式/迁移状态、aux 任务当前解析模型、Worker 运行中/最近报告（workerSessionId/outcome/route/耗时）；诊断/复核/整理/合并制品在 Vault 可查；Worker 审计含实际 route/耗时/outcome/关联 commits/proposals；主会话消耗由原生 `tokenMeter`/`agent/request-finish`；Worker 会话消耗在 Worker session/审计（若平台 tokenMeter 可用）或任务记录（若流提供）；不重复造遥测。
- 删除 `params.view`/`PARAM_CATALOG`/`PARAM_COPY`/`/evolution params`/`doctor` 99 项表/`diagnostics` 大读模型；诊断由总览/设置状态卡+失败提示承接；若保留 `doctor` 只作一键诊断报告别名，不维护参数清单。参数/配置仅 schema 一个权威。

---

## 6. 清理、保留与重写边界

> 当前行数实测：`domain` 19,648；`client` 8,514；`platform` 4,000；`shared` 2,709；`change` 2,466；`vault` 1,996；`migrate` 1,651；`diagnosis` 1,496；`rows` 1,494；`jobs` 840；`kernel` 641（另顶层入口）。

| 归属 | 处理 | 范围 |
|---|---|---|
| **保留并整理** | Vault 内核与有效纯规则 | `vault/**`（state.db v5/事务/对象/提交/锁/outbox）；`change` 中 authorizer/变更原语有效规则（重写接口，不保留旧 façade/PlanHandler）；`shared/{threat,skilldoc,frontmatter,limits,…}`、`diagnosis/{merge-scan,quality,skill-measure}`、`domain` 纯规则（memory-model、merge citations/archive-ops 有效部分、skills health-model/health-probe/health-signals/consolidate-policy、policy/protection、review analyzers 中确定性 threat/quality/feedback/health/citations、history-changes diff/focus 入口重写）、`platform/{home-paths（修 dbFile）,node-io,skill-provider}`。 |
| **重写** | 应用/Worker/平台/客户端主体 | 新 `application/**`、`worker/**`（WorkerRunner、agentCtx 工具注册/限制、角色与任务提示、结果收集/审计、worker 工具 evolution_history/merge_propose/curator_archive 的接入）、`platform/**`（tools、commands、routes、confirm、context、aux、timer）、新 `domain` 纯 reducer/输入；客户端 `client/**`（原生组件/5 视图/原生设置）；package/bundle patch/生成器/契约/门禁/文档；新配置迁移 bin。 |
| **删除** | 旧执行/兼容/低价值表面 | `jobs/**` 整个；`domain/review/{executor,aux-*,auto-delivery,context,model,debt,…}`；`platform/review-aux.ts`、`tool-context.ts`、旧 confirm/ALS；replay/learningGraph/activity 回填；旧 merge/curator 空转/兼容命令与旧 handler；`change/vault-home.ts`、旧 PlanHandler/Intent 兼容；`kernel` 旧端口（仅留仍需纯类型或删）；`migrate/**`、`./migrate*`、`./migrate-e2`；`rows/*` 旧行与 `row-kit.ts`；`evolution-approval` 行/页/配置；`client/ui/primitives/**`、`styles/tokens.css.ts`、自绘 settings header/accordion、`InstallScopeRow`、旧 10 页中重复/空转页；`shared/contract` 旧 PARAM_CATALOG/DTO/退役码表；旧测试/守卫/门禁旧码映射/过期台账中与旧结构绑定的部分。**v2 的 tasks/（TaskRunner、结构化终稿解析、evidence packet、maintenance.author/merge.critique/curator.nominate 任务）一并取消**（v3 不实现）。 |
| **新增** | 迁移窗口 | 独立 `evolve-migrate-config` bin（0.80 一次性配置迁移，不进 runtime；0.81 可退役）；Vault 打开幂等状态 upcast；安全模式；`worker/` 与 worker-only 工具。 |

**目标预算（实施按域对账，硬上限 2.3 万行 src；超出先重评范围不偷藏复杂度）**：`vault+change+shared` ≤ 4,800；`domain`（纯规则/模型）≤ 4,500；`application+worker` ≤ 4,500（worker 含 runner/prompts/工具接线，约 1–1.5k）；`platform+rows+入口` ≤ 2,800；`client` ≤ 5,000；合计 ≤ 21,600；客户端 8.5k→≤5k；测试另立（真实 Cordis/Loader/Agent 集成 + 真实模型）。v3 比 v2 少 TaskRunner/证据包/终稿 schema 与固定阶段，worker 增量由应用层/domain 精简抵消。

- **行/包**：12/8 能力行 → 运行时行 `evolution` + UI 根行（all）；host 仅运行时行；aux 偏好行 3 条（两 bundle 都有）。更新 `capabilities.ts`（缩为元数据+行清单）、生成器、all/host `cordis.patch.yml`、`package.json` exports/dsh.bundle/dsh.client、3 包 locale；旧 `./rows/*` 导出删除；门禁/契约锚点按新结构重建（不再维护 12 行清单锚点）。
- **旧数据**：Vault 技能/记忆/历史/已应用提交保留；旧复核/debt/notice 状态重建；旧 pending 提案标 superseded（可见不可应用）；`read_evidence` 索引可重建；旧 events/commits/objects 不删（replay/graph 不读）。旧 0.69 数据通道随迁移器退役（0.79 最后带迁移器；升级文档写明）。Worker 原生 session 与 0.79 无直接关系；回退若旧版不识别 worker 会话，确保不影响技能/记忆/历史读取（R8/R12）。
- **旧 profile**：只装 0.4 线；旧行被新 bundle patch 替换；配置不双读（§2.5）。

---

## 7. 备选方案与取舍

| 决策 | 备选 | 取舍 |
|---|---|---|
| **模型执行** | A 一次性证据包+结构化 JSON（v1/v2）；B 旧式插件自写工具循环（`ReviewExecutor`）；C 原生子代理受限 preset + 文本 JSON；D **原生独立 Agent Worker（`ctx.agents.create` + agentCtx scoped 工具 + `tools.restrict`）多轮工具调用** | **A 否**：2026 模型多轮工具调用效果最好，结构化输出/固定工作流过时；证据包限制探索、终稿 JSON 脆弱。**B 否**：重复平台原生 Agent loop/压缩/工具卡片/审批/生命周期，正是旧债。**C 否**：`startActivation` 无 per-start 工具收窄，base/headless 无 preset 服务，需 live parent；Worker 用 `agents.create` 可独立、scoped 工具、不依赖 preset。**D 采用**；`setup` 注册自有工具、`restrict` 只留 `skill`、原生 loop 自主多轮；代价是需自建 Worker 角色提示/工具语义/会话生命周期（§3/R1–R4）。 |
| **自动维护** | 只读 findings；旧 aux 工具写；v2 两阶段 review→author；**单 Worker 原生多轮工具（读→改/提案→复查→总结）** | 只读退化为评论；旧插件自写循环是旧债；两阶段固定工作流过时且把决策拆碎；**单 Worker 采用**：同模型同一循环自主读改/校验/重试，工具模式控制自动提交/提案；质量门决定 autoApply 默认。 |
| **合并** | 固定 author→critique→revise 流水线；子代理结构化；**合并 Worker 自主读/写/merge_propose（校验错误驱动重试）+ 确定性校验 + 用户批准** | 固定审稿阶段/结构化终稿过时；模型在工具环里自纠更自然；确定性校验与用户批准守住安全；**采用 Worker**；如未来需要独立审稿，可作为模型自行调用的工具/另起 Worker，不作固定 stage。 |
| **整理** | 一次性 nominate JSON 动作清单；确定性生命周期；**整理 Worker 多轮巡检+工具提案/低风险归档** | JSON 清单限制探索；确定性扫描保留作候选/指标；Worker 自由读证/propose；`autoArchive` 仅低风险；**采用**。 |
| **上下文** | 旧 systemPrompt section；自造 pre-step 消息；原生 `systemPrompt.context`；action cards | systemPrompt.context 原生动态 runtime-context 管 supersession/压缩重试/归属/required；**采用**；其余否。 |
| **模型路由** | 自有配置+ALS；原生 aux 槽位；固定 primary | 三个 Worker 角色槽位+原生 Plugins 设置+primary 解析（会话/默认模型）；gating 仍由策略；**采用**。 |
| **读证据** | 任务证据包；内存账本；**原生工具结果事实源 + Vault 可重建索引** | Worker 与主 Agent 都在本会话工具结果里留下读证据；无转借/双权威；**采用**。 |
| **存储** | storage-domain；文件权威+skill-filesystem；Vault | 如前；**保留 Vault**，重写应用层、删兼容 façade。 |
| **审批** | 自建审批引擎/待批/TTL；approval.request only；userQuestions 通用提问+统一提案 | 前台原生通用提问（auto/ask/timeout，不可用不写）；后台 Worker 不提问，走模式/提案/authorizer；**采用**。 |
| **后台任务** | ctx.jobs；自建 JobManager；**Worker AgentHandle 生命周期** | Worker 是原生 Agent，trace 是 Session，handle 管理取消/落定；无需 jobs/subagent；**采用**。 |
| **UI/路由/行/配置** | 见 §5.10/§6 | 原生组件/tokens/设置/壳；2 exact routes 瘦适配；1+1 行；单行配置+安全迁移。 |
| **模型策略/取消功能** | 删 modelPolicy / 保留；保留 replay/graph/params 等 | modelPolicy 保留为模型发起操作 allowlist（用户显式/人工批准不受限）；低价值表面裁决删除（附录 A/B）；**采用**。 |

---

## 8. 实施分期与验收（设计基线）

**Phase 0 — 基线与回退**
冻结平台 tag/工作树；备份 Vault、profile 配置、roots；记录 0.79 行为基线；准备 `evolve-migrate-config` 读取 0.79 配置样本；评审通过并冻结本设计；回退脚本/演练计划。

**Phase 1 — 原生地基（记忆/技能库/编写/搜索/工作台骨架 + 上下文）**
- 单运行时行+UI 根行+单 `evolution` 配置（迁移/安全模式）；新 `application/`+统一写管线+Vault 打开 upcast；原生主 Agent 工具（memory/skill_manage 含 inspect/skill_search，presenters/annotations/host）；SkillProvider 0.4 适配；`systemPrompt.context` 三 section；原生客户端壳/5 视图骨架/原生设置/locale/tokens；exact route 瘦客户端；删除 VaultHome/PlanHandler/旧 UI kit/旧行。
- 退出门槛：0.4 fresh profile 真机安装加载；记忆/技能 CRUD/历史/撤销/归档/外部编辑/预算/三确认模式/白名单策略门/安全模式；压缩重试与重启上下文正确；无旧行/旧 UI kit；真实 Cordis/Loader/Agent 集成测试。

**Phase 2 — Agentic Worker（复核/自动维护/反馈/整理/合并/洞察/提案）**
- WorkerRunner（`ctx.agents.create`+setup scoped tools+restrict+followup+结果/审计/dispose）；Worker 工具 `evolution_history`/`merge_propose`/`curator_archive` 与 scoped `memory`/`skill_manage`/`skill_search`；三个角色槽位/偏好行（Plugins 设置可见）+自然语言角色/任务提示；自动复核/维护 Worker（auto/proposal 模式）；手动/深度复核、合并、精简、整理 Worker；删除 jobs/subagent/旧审批/replay/params/空转命令；统一提案/确认；Insights（13 信号/覆盖缺口/报告区/用户评价）；`review` 上下文摘要交付（`lastReviewedSeq/lastDeliveredArtifactId`）。
- **可行性/安全实测门槛（先于真实模型质量）**：Worker 创建与 `setup` scoped 工具生效；`tools.restrict({allow:['skill']})` 隐藏 inherited 的 bash/fs/web/ask/run_code 等且自有工具可用；Worker 不能弹 userQuestions；`agent.followup`→多轮工具→`turn/end`→最终文本可收集；取消/超时 `dispose` 后 loop 落定、已提交项可审计/可 undo；Worker 会话持久化/标题/归档在 all/host × web/desktop/headless；`evolution_history` 读目标会话有界、不越权/不泄漏；`merge_propose` 校验错误可驱动模型重试；`curator_archive` 自动归档规则/提案分支；模型策略对自动 Worker 路由生效；单行/aux 行/插件详情。
- **质量门（实锤，不通过不默认启用自动写入）**：固定真实模型与固定会话/技能样本，对比旧 0.79 与新方案在 (a) 自动维护（会话回顾→记忆/技能更新）、(b) 深度复核报告、(c) 合并（多轮 Worker+merge_propose）、(d) 整理/精简：结构/规则越权 0、威胁/保护/读证据违规 0、旧可复现有效建议不下降、盲评有用性/准确性/冗余不低于旧、工具轮数/时延/成本在可接受上限内、工具错误后自纠率/最终提案完成率达标；记录样本量/结果。通过→发布默认 `autoApply=true`；不通过→保持 `autoApply=false`（只读+提案）并记录原因；质量/行为不静默降级承诺。另对比“独立 Worker+evolution_history”与“主会话续跑（完整上下文）”的复核质量，作为是否调整绑定/提示的依据（不改固定流程/结构化终稿原则）。
- 退出门槛：真实模型全 Worker 角色成功+各自失败/超时/取消/无路由/策略拒绝/工具校验失败负例；提案批准/stale/拒绝；确认 auto/ask/timeout/不可用（主 Agent，web/headless/子代理）；Worker 无确认路径；质量门结论落盘；无子代理/JobManager/旧审批/ALS/TaskRunner/结构化终稿引用。

**Phase 3 — 收口与发布**
- 删除旧迁移器/残余；重建包元数据/生成器/G05 契约/门禁/文档（features/tools/configuration/README/INSTALL/升级与迁移/破坏清单/回退）；C 端 UI 走查（真实 Chrome：看板/列表/空态/错误/暗色/窄屏/键盘焦点/8 语）；fresh registry 0.4 profile 真机 **web + desktop**（desktop 必测；环境不可用须用户书面豁免并记录）+ headless；PTC 模式内主 Agent 工具调用/确认/上下文/重启 + Worker 工具（PTC inner 调用若触发 Evolution 工具）；升级→写新数据/Worker 报告→回退 0.79→读史/再写/恢复配置演练；发布前独立复核。

**验收口径（必须真机/真实模型，不以单测替代）**
- 0.4 宿主：all/host × web/desktop/headless（desktop 必测或用户豁免）；all 2+3 行、host 1+3 行；无 register/attach 失败；无 0.3 代码/依赖；安全模式→迁移→正常路径。
- Worker：每个角色 ≥1 真实模型多轮工具成功（自动维护/手动复核/合并/精简/整理）；记录轮数/route/usage/耗时/report/sessionId/proposals/commits；工具校验失败→模型自纠再成功；无工具越权（bash/fs/ask 等不可见）；超时/取消/落定；不把终稿当 JSON 解析。
- 上下文：记忆更新下一 step 生效且 systemPrompt 无变化；压缩/重试重建（含同 step overflow 重试）；重启/恢复/fork/子代理不重复/不泄漏；`runtime-context` source.sections 归因可见；required 在 runtime-context 关闭时仍可见；不向 idle 注入；review 摘要交付条件/一次/实际使用后标记。
- 写入：auto/ask/timeout/unavailable；白名单允许/拒绝（前台与自动 Worker）；pinned/protected/读证据/威胁/预算/后台限制负例；提案批准/stale/拒绝；撤销/恢复/合并回滚；自动 Worker 部分写入审计/undo；proposal 模式零直接提交。
- 兼容：只声明/只运行 0.4.0-rc.1+；0.3 profile 明确拒绝；0.79 Vault 升级不丢技能/记忆/历史；旧 pending 标失效可见；配置迁移映射逐项报告；回退演练结果。

---

## 9. 风险、未决与必须实测

| # | 风险/未验证 | 影响 | 应对/验证 |
|---|---|---|---|
| R1 | Worker 用 `ctx.agents.create` + `setup(agentCtx)` 注册 scoped 工具 + `tools.restrict({allow:['skill']})` 在 all/host × web/desktop/headless 是否成立；`skill` inherited 是否总可用；自有 scoped 工具是否确不受 restrict 屏蔽；setup 失败/无 agent factory 的降级 | Worker 起不来/工具越权/工具缺失 | Phase 2 首件事实测；base 已挂 agent-loop/tool-skill；若某形态 `skill` 不存在，改用不依赖 allow 的 deny 策略或去掉原生 skill（仅 inspect），不提供不安全的无工具收窄；失败 typed 诊断 |
| R2 | Worker 会话生命周期：`agents.create` 产生的普通 root session 在持久化/会话列表/标题/归档/回退 0.79 中的表现；自动 Worker 是否污染会话列表；`handle.dispose()` 后日志保留/关闭；原生的 `sessionTitle`/归档 API | 会话列表脏/审计 trace 缺失/回退异常 | 真机验证；给 Worker 明显标题；自动 Worker 归档/筛选（原生可用时）；Vault 存 report+sessionId；回退演练覆盖 Worker 会话；无法隐藏则接受为可见审计会话并在产品说明 |
| R3 | Worker 资源/成本/失控：模型可能多轮反复读/写/校验失败循环；超时/最大输出 token/并发/取消；工具轮数无固定上限；多 Worker 并行成本；自动 tick 频率 | 成本/时延/卡顿/部分写入 | 内部常量：Worker 超时、maxTokens、全局并发 4、单会话自动单飞、home 锁；prompt 写清停止条件/先核实再改；超时/取消 dispose 并记录已提交项；真机压测/成本样本；不把固定轮数当 workflow 限制（必要时可配置资源上限而非阶段） |
| R4 | 自动 Worker 多轮增量提交非原子：中途失败/超时留下部分技能/记忆更新；用户看到不完整结果 | 库处于半完成状态 | 自动模式仅低风险增量写入（memory/非保护 skill create/update/patch/support），破坏性动作一律提案/拒绝；每次工具调用原子且审计；报告/工作台列已提交/提案；历史可 undo；超时/取消标不完整；R3 资源上限；质量门覆盖失败场景 |
| R5 | Worker 工具校验错误是否真能驱动 2026 模型自纠：`merge_propose` 错误格式/定位、`skill_manage READ_REQUIRED/STALE`、`curator_archive` 拒绝；模型可能反复失败/放弃 | 合并/自动维护成功率低 | 工具错误信息含 code/字段/可行动建议；工具结果明确当前 base/必需读操作；A/B 质量门统计自纠率/完成率；prompt 指导读错误并修正；失败有报告/提案不静默；真实模型样本 |
| R6 | `evolution_history` 读会话：`ctx.sessionQuery` 在 base（search openAt never, exact reads 可用）/web/headless 的可用性；目标会话 live/persisted、子代理/fork、事件摘要大小/截断；读其他会话的权限边界 | Worker 看不到对话/越权/上下文过大 | 用 native sessionQuery 精确读取/readEvents；只允许 Worker 读取任务目标会话 id（由上下文固定/校验）；有界窗口/分页/工具结果摘要；缺服务→工具明确错误，Worker 可改用提示/降级；真机覆盖 live/persisted/fork/subagent |
| R7 | `AuxiliaryModel.bindSlot` + 3 偏好行在 Plugins 设置归属/可见性（`page:'bundle'`、`rowId:'evolution'`、`LocalizedText`、缺省/禁用、`primary` 无会话）；Worker `AgentOptions` 从 slot resolve 映射（configure 不适用；effort 来源） | 用户改不了 Worker 模型，或 Worker 无路由 | 真机验证 Plugins→能力进化 设置与 Models 页；`primary` 用目标会话路由或 `agentDefaultModel.currentSelection()`；缺省回退+warn；实测 route/effort 传入 `agentOptions`；必要时调整绑定 |
| R8 | 配置迁移与安全模式：读取 0.79 profile/备份、映射遗漏/无法解析、安全模式误锁/误放行、未迁移体验 | 旧白名单/确认/保护丢失或无法用 | 迁移工具逐项报告+无法映射显式确认；安全模式默认禁模型写/自动 Worker；真机 0.79 profile 升级演练（仅旧配置/无配置/自定义 roots/白名单开启）；旧纯数据 roots 保留 |
| R9 | Vault 打开 upcast/回退：旧 pending 提案/旧 review 状态/meta/事件；回退 0.79 读新数据（含 Worker 会话/新提案/报告） | 旧提案丢失感/旧版崩溃/回退失败 | upcast 幂等事务+审计；旧 pending 原文标 superseded 可见；不删旧 events/commits；回退演练（§2.5）；不兼容则明确“回退需恢复备份”并入证据 |
| R10 | `systemPrompt.context` 行为：required 在 runtime-context 关闭/suppress/complete prompt/preset 下是否仍投影；runtime-context 快照更新/清除/压缩重试/子代理/fork 的 sections 归属；provider 求值时机/异常；order 冲突；Worker 自己的 runtime-context（记忆 section）与主会话隔离 | 记忆/提醒不出现、重复、抖动或影响请求 | 真机覆盖普通/minimal/complete/preset、子代理/fork、压缩重试、重启；provider 纯函数、异常捕获返回空并诊断；稳定内容无时间戳；官方 `renderContextSections` 形状测试；section 名加插件前缀 |
| R11 | 单行合并：surface 注册失败隔离；配置变更/loader 重载是否影响 Vault/在飞 Worker/定时器；aux 行/插件详情/原生 configForms 嵌套/volatile | 一个错误拖垮全插件或配置不生效 | surface 独立 child scope+诊断；配置实时/volatile 或可重载幂等；真机配置变更/重载/禁用再启用；all/host |
| R12 | 重写 VaultHome/旧 domain 到新应用层回归（读证据、保护矩阵、合并/抽取、预算、reconcile、历史/回滚、Worker 工具同管线） | 数据丢失/越权/历史坏 | Phase 0 冻结不变量+负例；纯规则先搬测试；真实模型/真机负例；备份+回退；逐条对账；评审签发 |
| R13 | 原生 UI 组件/`code.viewer`/`DiffBlock`/`SettingsForm`/`plugins.detail.badge` 外部 bundle 可用性/样式；5 视图信息损失（报告区/健康覆盖/安装形态）；窄屏/暗色/8 语/键盘；Worker trace 跳转 | 体验回退/不可用 | 原生组件+少量域组件；13 信号覆盖缺口+Worker 报告区+提案区；真实浏览器/暗色/窄屏/8 语/键盘走查；删自有 tokens；C 端审美复核 |
| R14 | 新增依赖（`@deepseek-ai/dsh-auxiliary-model`/`dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公共类型、`zod` 仅工具/数据）与平台线/发布依赖/G05/契约锚点/生成物重建 | 安装失败/版本错配/门禁误报 | 依赖锁 0.4.0-rc.1；只用公开导出；G05/发布脚本按新平台线重建；fresh registry profile 验证；不再维护旧行清单锚点 |
| R15 | 退役旧 0.69 迁移器/replay/学习图/params/独立页/空转命令影响少数用户；旧数据留 Vault 不可见；`reviewMode=inject` 退役、默认 autoApply 质量门可能使自动写变提案 | 用户可感能力减少/困惑 | 附录 B 破坏清单+替代入口；0.79 发布说明提醒；旧审计不删；不做等价承诺；质量门与默认值明示；升级沟通 |
| R16 | Worker 与原 0.79 自动维护行为差异：旧 aux 单循环限 3 工具/50 次，新 Worker 工具面不同（无 bash/fs，只 Evolution 工具+skill）；可能少/多改、成本变化；质量门与真实模型对照 | 自动进化质量/成本波动 | 质量门 A/B 含自动维护；prompt/工具面按结果迭代；autoApply 默认受门控；记录轮数/成本/提交/提案；必要时调提示/工具说明而非加固定 workflow |
| R17 | Worker 模型路由和权限：`auto` Worker 路由不在白名单时跳过（可能用户看到 review 不运行）；手动 Worker 允许 proposal；`curator autoArchive` 后台提交 actor 权限 | 行为不符预期/越权 | R7/策略矩阵测试；Worker 审计记录 route/actor/mode；authorizer 复验；用户显式命令/workbench 人工批准不受限；文档说明 |

---

## 附录 A：功能与配置 keep / map / retire

> 旧 46+2 E3 字段与设置卡（`docs/configuration.md:230-302`）→ 新 `evolution` 单行约 20 字段；未列旧字段一并不再读取（一次性迁移报告列出）。v3 与 v2 差异：模型执行由 Worker 工具调用承担，不再有 `maintenance.author`/`merge.critique`/`curator.nominate` 任务；`review.autoApply` 含义=自动 Worker 模式；`merge` 无配置；`curator.llm` 启动整理 Worker。

| 旧组/能力 | 保留/新位置 | 映射/退役说明 |
|---|---|---|
| 审批 `evolution-approval`：`enabled`、`stageForeground`、`pendingTtlMs`、`approvalConfirm` | `skills.confirm`（auto/ask/timeout）+ `confirmTimeoutSeconds`；后台/Worker 统一提案 | 不提供旧 pending 前台暂存/TTL；`enabled=true` 且 `stageForeground=true` → `confirm:'ask'`（前台一直等，语义变化附录 B）；`pendingTtlMs` 退役（提案不自动过期）；`approvalConfirm`→原生 `Modal/RiskConfirmation`（批准工作台提案时确认） |
| 写入确认 `skillWriteConfirm`/`TimeoutSeconds` | `skills.confirm`/`confirmTimeoutSeconds` | 等价映射（默认 auto/120）；ask 不可用从“放行+警告”改“拒绝写入”（更严格）；timeout 用原生 `timeoutMs`；Worker 不弹确认（模式/提案） |
| 写入上限：`skillContentChars`、`maxSkillFileBytes`、`maxSkillNameLength`、`maxDescriptionLength`、`descriptionStrict`、`strictCrossSource`、`citationPolicy`、`supportFileCharPolicy`、`skillWriteSummaryChars` | 内部常量（默认 100,000 chars / 1 MiB / 64 / 1024 / 严格默认等按旧默认冻结） | 退役为配置项；行为默认保持；工具校验/Worker 工具错误使用这些常量；若质量/需求证明需调再接回 |
| 记忆：`memoryTokens`/`userTokens`、`memoryChars`/`userChars`、`entryPreviewChars`、`addDatePrefix`、`maxConsolidationFailures`、`provider` | `memory.budgetTokens`/`userBudgetTokens`、`memory.addDatePrefix`、`memory.root` | token 预算保留；chars 双模式/`provider`/旧别名退役；`entryPreviewChars` 内部 200；`maxConsolidationFailures` 旧死字段退役 |
| 复核：`reviewEnabled`、`reviewMode`（inject/aux）、`reviewSkillInterval`/`reviewMemoryInterval`、`skillReviewTrigger`/`CompletionMinToolCalls`、`reviewTimeoutMs`/`reviewMaxRounds`/`reviewMaxToolCalls`、`substantiveMin*`、`reviewNotice`、`reviewWakeInject` | `review.enabled/auto/autoApply/deliver`；间隔/阈值/Worker 超时/并发/输出上限内部常量 | 单一 Agent Worker；`reviewMode` 删除（inject 不再向主对话注入提示；auto 模式自动维护、proposal 模式手动复核）；`review.autoApply` 新开关：true 自动 Worker 低风险直接提交，false 全部提案；`reviewNotice`→`deliver`（按 Vault 事实投摘要）；阈值内部常量（skill/memory 10、substantive 3/200/500、completion 20、Worker 超时等）；不再有 maxRounds/maxToolCalls（模型自主轮数，资源由超时/token/并发约束） |
| 威胁/分析器：`review.analyzers.threat.*`、`evolution-threat.*` 别名、`review.analyzers.feedback.*`、`review.analyzers.{learningGraph,replay}.enabled`、`review.activity.enabled` | 确定性 threat/quality/feedback/health/citations 始终启用（内部常量）；不暴露开关/别名 | 威胁不可关；feedback 阈值 -0.25 内部；learningGraph/replay/activity 退役；旧别名不读 |
| 模型白名单：`review.modelWhitelistMode`/`modelWhitelist` | `modelPolicy.mode`/`allowed` | 等价映射；语义=模型发起的主 Agent 写入/自动 Worker（自动复核/维护/自动整理/自动归档）；用户显式命令、人工批准不受限；空名单+allowlist 全拒；自动 Worker 路由不在名单→跳过；手动 Worker proposal 允许；迁移必须保留旧值（安全模式兜底） |
| 整理：`curator.enabled`、`curatorIntervalHours`、`staleAfterDays`、`archiveAfterDays`、`minIdleHours`、`minIdleFailOpen`、`llmReview`、`curatorReviewMaxTokens`、`curatorReviewTimeoutMs`、`healthSoftBodyTokens`、`healthSoftBodyChars`、`healthStampDensityPerKb`、`healthChurnMinPatches`、`protectedSkillNames`/`referencedSkillNames` | `curator.enabled`、`curator.intervalHours`（=旧 `curatorIntervalHours` 默认 168）、`curator.llm`（=旧 `llmReview`，真实可用，默认 false）、`curator.autoArchive`（默认 false）；保护名单→`skills.protectedNames`；其余阈值/预算/空闲门/Worker 预算内部常量（30/90/2h/…）；`referencedSkillNames` 退出 | `llmReview` 旧默认 false/NEEDS_LIVE_SESSION；新 `curator.llm` 默认 false，开启后启动整理 Worker；`autoArchive` 默认 false（更严格），仅确定性低风险归档自动执行；健康阈值内部；`protectedSkillNames` 必须等价导入 `skills.protectedNames`；旧 `curator.nominate` 任务/JSON 删除 |
| 合并：`mergeApproval`、`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes`、`mergePairTimeoutMinutes` | 无用户配置；合并永远 Worker 提案；Worker 超时/工具内容上限内部常量 | 全部退役为配置；合并行为更严格（永远待批）；无固定 critique 配置 |
| 维护：`maintainCooldownMs`、`maintainTimeoutMs`、`maintainHandoffOnSettle` | 冷却/超时内部常量；handoff 仅显式；无自动注入 | `maintainHandoffOnSettle` 退役；`/evolution scan --handoff` 或工作台“交给模型”触发 §4 handoff；维护扫描确定性，不启 Worker |
| 搜索：`skill-search.searchEnabled`/`mode` | `skills.search` surface | `mode` 旧发现域 off 退役；`searchEnabled` 映射 surface |
| 技能库：`skills.catalog.enabled`、`skills.usage.enabled`、`skills.usage.sessionScoped`、`skills.root`、`skills.protectedSkillNames` | `skills.skillProvider` surface、`skills.root`、`skills.protectedNames`；usage 始终记录（内部/session 归属规则） | `usage.enabled/sessionScoped` 退役为内部策略；catalog 映射 provider；根/保护名单等价导入 |
| 记忆工具：`memory.modelTool`、`memory.root` | `skills.modelTools` surface（统一 memory/skill_manage/skill_search）、`memory.root` | host 默认 modelTools=false；all=true；根保留 |
| 运行时/UI：`runtime.commands.enabled`、`ui.mergePanel.enabled` | `surfaces.commands`；UI 面板开关退役 | mergePanel 退役（知识库/洞察/待批统一入口） |
| **健康 13 信号** | **全部保留**在 `InsightService`（确定性） | `dedup_group`、`prefix_cluster`、`usage_observed`（三态）、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`；另保留扫描覆盖/缺口字段与 verdict 五态（healthy/warn/needs-restructure/error/unreadable）；不完整不得 healthy |
| **旧工作台 10 页/7 卡** | 5 视图 + 1 原生设置分区 | Overview/Library/Insights/Proposals/Settings；Approval→Proposals；Merge→Library/Insights 动作+Proposals；Curator→Insights/Settings；Maintenance/Health→Insights；Memory→Library；Diagnostics/Params→设置状态卡；Replay/Learning Graph→退役 |
| **旧命令/功能** | 新 `/evolution` 动词 + 工作台 | 保留：review、curate(run/status/pause/resume)、merge(scan/candidates/pair/approve/reject/undo/status)、scan(--handoff)、skill(undo/restore/pin/unpin)、status/help；退役：replay、graph、params、doctor、approvals、skills health（→Insights/scan）、maintain status/report/cancel、merge runs/skipped/reconcile/resume/doctor/report/cancel/discard（提案取消/拒绝由待批/merge 命令承载）、curator scope/restore/consolidate/suppress/unsuppress/runs 等；旧 `skill_manage` 只读 review/list 退役，inspect 保留 |
| **旧工具** | memory / skill_manage(12 actions) / skill_search + Worker-only evolution_history/merge_propose/curator_archive | `merge_stage`/`maintenance_probe` 已退役；不再新增主 Agent 工具；原生 `skill` 由平台提供；Worker 自有工具在 scoped scope |
| **旧安装/元数据** | 原生插件详情 + `plugins.detail.badge`（安装形态） | 删除 `InstallScopeRow`/`FAMILY_VERSION=0.78.0` 及旧测试断言；版本由包元数据生成；all/host 形态由 badge/已安装包列表呈现 |
| **迁移** | `evolve-migrate-config`（迁移窗口）+ Vault upcast | 旧 `evolve-migrate`/`migrate-e2` 0.69 数据迁移器退役（0.79 最后带） |

## 附录 B：破坏性变化对照（旧 0.79 → 新 0.80 目标）

| 面 | 旧 0.79 | 新 0.80 | 影响/迁移/替代 | 回退 |
|---|---|---|---|---|
| 平台线/安装 | 支持 0.3.0-rc.5；12/8 行 | 只支持 0.4.0-rc.1+；2/1 行 + 3 aux 行 | 旧平台拒绝安装；旧 profile 需升级配置；原生插件详情显示形态 | 重装 0.79（需备份/回退演练） |
| 配置 | 7 行卡、46+2 字段、旧 namespace 别名 | 单 `evolution` 行约 20 字段、不双读 | 运行 `evolve-migrate-config` 或安全模式下显式设置；重置不静默放宽安全项；映射/退役见附录 A | 恢复旧 profile 配置备份 |
| 自动复核/维护 | `inject`/`aux` 双模式：inject 注入主对话提示；aux 在 live 会话内用自写工具循环（memory/skill_manage/skill_search，最多 12 轮/50 工具/300s）可自动写；findings 结构化；通知/唤醒 | 单一 **原生 Agent Worker**：自动触发（auto/proposal 模式）或手动（proposal）；模型多轮调 Evolution 工具（读会话/技能/记忆→改/提案→复查→自然语言总结）；无固定 JSON/两阶段；自动低风险写入/提案；报告自由文本+Worker trace；无 inject/wake | 自动维护保留但执行体/体验变化：可能多轮、有 trace 会话；报告文本+提案；工具面不含 bash/fs（只能 Evolution 工具+skill）；旧 `reviewMode`/通知字段退役；若质量门不过 autoApply 默认提案；破坏性动作不能自动；多轮增量提交可审计/可 undo | 备份恢复；新数据兼容见 R9 |
| 深度复核 | 子代理 Job + structured JSON findings，可工具探索（但 0.4 协议已失效） | 复核 Worker（proposal）：模型用工具读会话/技能/support/历史，多轮后报告+可选提案；终稿自由文本 | 不再有结构化 findings JSON/严重度 UI；报告为 Markdown 自由文本+原生 trace；可生成提案；手动复核不直接写 | 同上 |
| 合并 | 子代理 Job + structured merge.author + 可选 AuxModel 二审；mergeApproval 开关；无账本命令 | 合并 Worker（proposal）：多轮读/写/`merge_propose`（校验错误自纠）；永远提案；可选自行复查，无固定 critique 阶段 | 合并稿质量依赖模型多轮+工具校验+用户批准；不再有固定审稿阶段/独立 AuxModel 端口；旧 merge 配置/空转命令退役；PROPOSAL 永远待批 | 同上 |
| 整理 | 60s tick、`llmReview` 默认 false/NEEDS_LIVE_SESSION、LLM 可自动归档/合并（旧实现不完整） | 确定性扫描+整理 Worker（`curator.llm` 默认 false，开启后原生可用）；工具 `curator_archive`/`merge_propose`/`skill_manage`；`autoArchive` 默认 false 仅自动低风险归档；其余提案 | 需显式开启 LLM/自动归档；Worker 多轮巡检而非 JSON 动作清单；无 run 账本/空转命令 | 同上 |
| 记忆 | DB 权威+文件投影；systemPrompt section 注入；chars/token 双模式 | 同权威/投影；`systemPrompt.context` runtime-context 注入；单一 token 预算 | 系统提示不再含记忆文本；上下文进 runtime-context；预算设置迁移 | 同上 |
| 技能/工具 | 14 个 skill_manage action（含 review/list/inspect）；12 行；skill-health 行 | 12 个（保留 inspect，删 review/list）；2 行；健康并入 Insights；新增 Worker-only 工具（主 Agent 不可见） | 模型侧读走原生 skill+inspect；旧只读动作退役；旧参数/健康独立页退役 | 同上 |
| 报告/发现 | 结构化 findings/quality warnings/severity/ack | Worker 报告自由文本（Markdown）；确定性健康/质量仍结构化；Insights 报告区+已读/忽略；无 findings JSON/严重度 schema | UI 展示方式变化；模型报告可读但不被程序解析；提醒按 Vault 事实投递 | 不适用 |
| 回放/学习图 | `/evolution replay`、`/graph`、learningGraph/replay/activity 分析器 | 退役；旧数据留 Vault 审计不读 | 不承诺等价替代；会话历史用原生会话 UI；关系/候选看 Insights | 不适用 |
| 参数/诊断/doctor | 99 项目录、params 页/命令、doctor、diagnostics 大视图 | 删除；设置由 schema+原生表单；状态卡+失败提示；`doctor` 至多别名 | 旧参数查询不可用；设置标签/说明由 schema/i18n 生成 | 不适用 |
| 命令/页面 | 25+ 子命令、10 页 | 精简动词、5 视图 | 见 §5.10/附录 A；工作台动作替代 | 不适用 |
| Worker 执行产物/会话 | 无 Worker；旧 Job/run 账本 | Worker 是原生会话（trace 可见/可归档）；Vault 存报告+sessionId+关联提案/提交；自动 Worker 可能出现在会话列表（按原生能力归档/筛选） | 新增可见审计 trace；旧版回退可能不识别 Worker 会话（不影响技能/记忆/历史，R2/R9） | 备份恢复/清理 Worker 会话 |
| 迁移器 | 0.69→E2 迁移 CLI（0.79 最后带） | 退役；仅一次性配置迁移 `evolve-migrate-config` | 0.69 用户需先用 0.79 迁移；升级说明写明 | 不适用 |
| 模型反馈 | 仅 `skill_manage feedback` | 保留 + 原生 message feedback 独立可撤销信号（不入质量分） | 新信号展示在 Insights；不改变质量/整理评分口径（除显式模型反馈） | — |

## 附录 C：v2 → v3 变更记录（响应“2026 模型直接多轮调用工具”）

- **取消** v2 `tasks/` 全部：TaskRunner、证据包/`EVIDENCE_TOO_LARGE`、严格 JSON 解析/修复重试、Zod 终稿 schema、`review→maintenance.author` 两阶段、`merge.author→critique→revise` 固定流水线、`curator.nominate` JSON 动作清单。
- **新增** `worker/`：`EvolutionWorkerRunner`（`ctx.agents.create` + setup scoped 工具 + `tools.restrict` + 原生 `followup`/多轮 Agent loop + `turn/end`/最终文本收集 + `dispose` 取消落定 + 审计）；Worker 原生 Session trace；`evolution_history`、`merge_propose`、`curator_archive` worker-only 工具；`auto`/`proposal`/`curate` 模式；三个角色槽位/提示。
- **自动维护**：单 Worker 自主读/改/复查/修正；auto 模式低风险工具直接提交，proposal 模式全部提案；保留 `review.autoApply`/`deliver`、质量门、部分提交审计/可 undo、不静默整体回滚。
- **合并**：Worker 多轮 + `merge_propose`（校验错误回模型自纠）+ 确定性校验 + 用户提案批准；无固定 critique 阶段；旧 AuxModel 二次复核不作为固定子系统。
- **整理**：整理 Worker 多轮巡检 + `curator_archive`/`merge_propose`/`skill_manage`；`curator.llm` 真正启用 Worker；`autoArchive` 默认 false 仅低风险自动；其余提案；无 JSON 提名。
- **报告/上下文**：Worker 报告为自由文本 Markdown；不再有 findings JSON/严重度结构；`evolution-review` 摘要按 Vault 事实投递（提案/失败/无提交有报告）；`evolution-memory`/`handoff` 不变（原生 `systemPrompt.context`）。
- **读证据**：去掉任务证据包分支；统一原生工具结果事实源 + Vault 可重建索引；Worker 同会话读→写；reviewer→author 转借问题随两阶段消失。
- **可行性/风险重写**：R1 Worker 创建/scoped 工具/restrict；R2 Worker 会话生命周期；R3 资源/失控；R4 部分提交；R5 工具错误自纠；R6 evolution_history；R7 aux/route；其余迁移/上下文/重写/UI 等保留；新增 R16/R17 Worker 质量与权限差异；Phase 2 增可行性/安全实测门槛与质量门（含 Worker vs 主会话续跑对比）；目标预算/附录 A/B 同步（Worker-only 工具、报告、部分提交等）。
- 历史：v1 评审（REVIEW-ROUND-1）已修入 v2；v2→v3 由用户方向纠正驱动；v3 待独立复核。
