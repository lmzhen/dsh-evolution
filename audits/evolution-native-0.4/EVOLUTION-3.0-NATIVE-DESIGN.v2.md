# Evolution 原生 DSH 0.4 架构设计（v2）

- 状态：**v2 修订基线（已完成一轮三透镜独立评审并回查源码修订）**，2026-12-27；本文件只做设计，不含实现代码。
- 目标平台：`dsh-v0.4.0-rc.1`，tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码树 `D:\dsh\_lab\dsh-040-rc1-source`。
- 插件现状：`@lmzhen/dsh-evolution*` 0.79.0，platform line `0.3.0-rc.5`，仓库 `D:\dsh\dsh-evolution-1.0`。
- 证据记号：`[P]` = 0.4.0-rc.1 源码树（路径相对 `[P]/packages`）；`[E]` = 插件源码（路径相对 `[E]/packages/evolution/src`）；`[A]` = 插件 `audits/`。
- 评审与修订记录：[REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)；v1 原文：[EVOLUTION-3.0-NATIVE-DESIGN.v1.md](EVOLUTION-3.0-NATIVE-DESIGN.v1.md)。

---

## 0. 结论摘要

**Evolution 3.0 不再自带一个小平台，而是 DSH 0.4 原生能力上的「知识库 + 演化治理」插件。**

1. **Vault 仍是唯一持久权威**：`<DSH_HOME>/evolution/state.db`（schema v5，objects/commits/proposals/events/read_evidence 等）保存技能/记忆内容、内容寻址历史、提案、提交/回滚、读证据索引、反馈/使用与复核/诊断制品；`skills.root`/`memory.root` 自定义根保留，物化文件是投影。平台 `storage-domain` 没有跨表事务/记录级 CAS/多进程可见性，`ctx.fs` 默认 workspace-write 不允许写 profile home，session projection 第三方不能追加自定义事件且缓存可滞后，`skill-filesystem` 不扫描 Vault 根且无作者 API——都不替代 Vault（§1）。
2. **所有模型判断统一成一次性结构化 LLM 任务**：通过平台公开的 `AuxiliaryModel.bindSlot` + `ctx.llm.prepareCall/stream`，输入是插件从 Vault/原生会话组装的有界证据包，输出按平台 `auto-review` 同款“最后恰好一条 text 块 = JSON”协议解析 + Zod 校验；失败最多一次修复重试。**不再有子代理、工具循环、JobManager、RunStore、ReviewExecutor**。0.4 删除 `outputSchema/structured` 只是让旧执行模型整体消失，不是要迁移的接口。
3. **自动维护用“复核 → 作者 → 写入/提案”两阶段补齐**：`review` 任务只读，输出 findings 与建议；若为自动复核且可自动应用，再由 `maintenance.author` 任务基于精确证据生成具体修改（内存条目/技能正文/新建），经确定性校验、模型策略与 Vault 授权后由同一写管线落盘；否则生成待批提案（`review.autoApply=false`）或仅在工作台/下一轮上下文提示。这样保留并强化 0.79 `reviewMode=aux` 的“自动学习/自动维护”用户价值，而不是退化成只读评论。
4. **模型可见的演化上下文改用平台原生 `systemPrompt.context()` 动态 runtime-context**：记忆快照、复核提醒、维护交接注册为 `PromptContext`，由平台在每次装配/重试时统一投影为 durable `runtime-context` 快照（`renderContextSections`/`joinContextSections`、`RuntimeContextProjection`）；自动处理 supersession、fork、**同一 step 内压缩重试的重新投影**、审计 attribution。**删除** systemPrompt 记忆 section、自造 `agent/pre-step` 消息、自定义 `MessageSourceMap`、inbox claimed/discarded 状态机与 surface 手工恢复逻辑。
5. **写入门禁与确认改用平台原生语义**：硬策略用 `tools/pre-execute` deny/`tools.guard`；前台确认用原生 `userQuestions.ask` 的**通用提问卡片**（不是专用审批卡——0.4 只有 CUA 自己渲染固定审批卡），`timeoutMs` 由原生计时；后台/两步变更统一为**待批提案**，工作台用原生 `Modal`/`RiskConfirmation`/`DiffBlock` 确认后经同一写管线落盘。取消独立“审批引擎 + 待批页 + TTL”。
6. **UI 改用平台原生外壳与组件**：保留 `sidebar.panellist` + keyed `main` + `settings.section`；删除自有 tokens/dark fork、Button/Switch/Pill/Tabs 等重复原语、自绘设置壳/安装范围行；改用 `ui-primitives`、`--dsw-*` tokens、`SettingsForm`、`Modal`/`RiskConfirmation`、`Toast`、`code.viewer`/`DiffBlock`、原生 `locale`；10 个视图收敛为 5 个。
7. **结构大幅收缩**：12 能力行（all）/8（host）→ **1 个运行时行 + 1 个 UI 根行**（host 仅运行时行；两个 bundle 各加 3 条平台 `auxiliary-model-*` 偏好行），单行嵌套配置替代 7 张行卡；删除 replay、学习图 `/graph`、独立健康行、99 项参数目录/params/doctor 页、merge/curator 一批无账本空转命令、旧 0.69 数据迁移器、自定义审批引擎、旧 `VaultHome`/`PlanHandler` 兼容层、旧 UI 设计系统。源码目标约 2.0–2.3 万行（现约 4.5 万；客户端 8.5k → 4–5k），按 §6 分域预算控制。
8. **只支持 0.4 新体系、破坏性大版本**：不做 rc.5 双线、不保留旧配置名双读、不保留旧命令别名；0.79 Vault 数据（技能/记忆/历史）保留；旧 pending 提案在打开 Vault 时幂等标为已失效并可审计；**配置迁移与安全模式**见 §2.5——旧审批/白名单/确认等安全项不允许静默回退为更宽松默认；迁移工具只保留一次性配置迁移，旧 0.69 数据迁移器退役。

### 目标不变量

| # | 不变量 |
|---|---|
| I1 | **单一权威**：知识/历史/提案/复核/诊断审计在 Vault；会话消息/工具事件/动态上下文在平台 Session；读证据的“事实来源”是原生会话工具结果或任务证据包（Vault 表只是索引/缓存，可重建）；不双写、不把平台可重建缓存当权威。 |
| I2 | **单一写管线**：工具、命令、提案批准、恢复、整理、自动维护、合并全部走 `validate → authorize → commit → project`；提案只是延迟的输入，不是第二套写入器。 |
| I3 | **单一规则实现**：预算、保护、威胁、读证据、名称/frontmatter、合并/整理决策、质量/健康评分各一份纯实现；入口只传上下文。 |
| I4 | **模型/IO 在事务外**：LLM、文件物化、外部同步不持数据库锁；写前按 base revision/CAS 重验；失败可重试且不产生“已写无历史”。 |
| I5 | **模型只做判断/草拟，不做工具探索**：每个模型任务都是有界证据包 + 明确 JSON 契约的一次调用；确定性规则与授权永远在插件侧，不外包给模型。 |
| I6 | **失败显式、可预期**：超时、取消、无路由、输出不合 schema、确认不可用、证据超限都有 typed 结果；不静默截断证据、不伪造成功、不在无 answerer 时静默放行写入。 |
| I7 | **只用平台公开扩展点**：不依赖 `appendPluginRecord`、私有 Cordis 键、内部路径 import、实验包作为运行依赖；对平台接触集中在 `platform/`。 |
| I8 | **上下文可审计、可恢复**：模型可见演化上下文全部是平台 runtime-context 快照的有名 sections；不手造消息/source，不手工扫描 surface；一遍内容哈希稳定、不抖动。 |
| I9 | **生命周期单一 owner**：监听、定时器、AbortController、模型流由插件 Fiber/effect 统一释放；后台不持久化“running”假状态；跨进程后台 tick 用 home 锁互斥。 |
| I10 | **删优先于兼容**：旧路径不是要保的功能就删除；旧名不加别名/双读/死开关；每个保留配置项必须有真实消费者和用户可感差异。安全项迁移例外：必须有等价或更严格的安全默认与显式迁移路径。 |

---

## 1. 平台侧事实：0.4 能做什么、不能做什么

> 事实均按 rc.1 源码核对；本轮新增/更正的关键事实以 **粗体** 标出（相对 v1）。

| 平台机制 | 0.4.0-rc.1 事实（证据） | 架构后果 |
|---|---|---|
| **AuxiliaryModel 槽位** | 第三方 bundle 可 `AuxiliaryModel.bindSlot(ctx,{id,label,defaultModel,defaultEffort,notice?}, page?)`；`label` 是 `LocalizedText`（`string \| {en, ...}`）；`defaultModel` 仅 `'primary' \| 'auxiliary'`，`defaultEffort` 仅 `'lowest' \| 'inherit'`；`page='bundle'` 时 `rowId=ctx.fiber.entry.options.id`（声明行 id），`'builtin'` 时 `rowId=undefined`；偏好行 `auxiliary-model-<task>` 用平台槽插件（`[P]/llm/auxiliary-model/src/index.ts:132-165`、`src/types.ts:15-25`、`src/slot.ts:20-46`、`[P]/util/package-manifest/src/types.ts:44`）。**任务控件只出现在 Plugins 设置：`page='bundle'` 且 `rowId` 等于声明行 entry id 时显示在该 bundle 的 Plugins 设置页；`Models` 页只显示共享 auxiliary 模型，不列任务；内置页只给 standalone/hidden 插件用**（`[P]/client/ui-settings-models/src/client/PluginModels.tsx:25-51,81-106`、`ModelsSection.tsx:765`）。 | **采用**：3 个任务槽位由运行时行 `evolution` 声明、`page:'bundle'`；偏好行 id 精确 `auxiliary-model-evolution-review/author/curator`；在 `evolution-all`/`evolution-host` 的 patch 中都加这 3 行（并给 `evolution` 包加 `@deepseek-ai/dsh-auxiliary-model` 依赖，保证 `./slot` 可用）。入口是 **Plugins→能力进化 设置**，不是 Settings→Models。缺/禁用偏好行时按声明默认并 warn。槽位是偏好不是授权。 |
| **原生 auto-review** | 只是 Auto 权限预设的逐工具调用 LLM 授权门：固定 policy、无工具、严格 JSON、`bindSlot→prepareCall→prepared.stream({...prepared.config,...})→readDecision`；仅一个 `auto` 预设注册者，实验包默认不装（`[P]/experimental/auto-review/src/index.ts:619-699,741-760`、`README.md`）。 | 只借“aux 槽位 + 直连 LLM + 严格 JSON”模式；不是通用复核框架，Evolution 自动复核另做。 |
| **`prepareCall/stream`** | `prepared.stream` 的调用选项必须是 `{...prepared.config, system, messages, ...}`；`prepareCall` 用 `callConfigEquals` 校验 provider/model/effort/temperature/maxTokens，缺/改字段会抛 `INVALID_PREPARED_CALL`（**`[P]/experimental/auto-review/src/index.ts:685-698`、`[P]/llm/llm/src/index.ts:1002-1011`、`call-config.ts:66-76`**）。辅助调用不进 Session/tokenMeter；若声明 `purpose` 需合并 `LlmRequestPurposeMap`（`[P]/llm/llm/src/types.ts:572-575`）。 | 任务层统一按 auto-review 展开 config；任务记录保存实际 route/usage（若流提供）；`purpose` 用平台已允许值或声明合并，不伪造。 |
| **Session 动态上下文** | **`ctx.systemPrompt.context(PromptContext{name,order,text,interpolate?,required?})` 是平台原生“动态模型上下文”入口；文本提供者在装配与 admission refresh 时求值，返回空串即不贡献；`renderContextSections/joinContextSections` 将其渲染为带 `sections[{name,text}]` 的 runtime-context 快照，由 `agent-loop` 统一写入 `user/message`（source.kind=`runtime-context`, form=`snapshot`），带 `Current runtime context. This snapshot supersedes earlier runtime-context snapshots.`；同一 step 内 overflow 重试会重新 `refreshContext` + `project`，压缩重试也能重建；`required:true` 在 optional runtime context 被禁用时仍保留；`suppressRuntimeContext()` 屏蔽 optional 上下文（`[P]/core/system-prompt/src/index.ts:113-125,378-412,626-635,686-714`、`README.md:58-90,107-112`、`[P]/core/agent-loop/src/agent.ts:438-463`、`[P]/core/agent-loop/src/runtime-context.ts:1-110`）。** | **核心采用，取代 v1 的手写 pre-step 消息**：记忆/复核/交接注册为三个 `PromptContext`（名字 `evolution-memory`/`evolution-review`/`evolution-handoff`），`required:true`，由平台统一投影、supersession、压缩/重试重建与审计；不自定义 `MessageSourceMap`、不手写 surface 恢复、不担心同 step overflow 丢失。 |
| **`agent/pre-step`** | 可在请求形成前追加 durable user-role 消息（`PreStepDecision{kind:'enter',messages}`）；但它是 per-step，压缩重试不重跑；`runtime-context` 有特殊重投影通道（`[P]/core/agent/src/runtime-types.ts:143-150`、`[P]/context/latest-reminder/src/index.ts:78-88`、`[P]/core/agent-loop/src/agent.ts:441-463`）。 | **不作为演化上下文的主路径**（v1 方案被 `systemPrompt.context` 取代）；若未来确有“必须在 pre-step 影响 admitted messages”的需求再单独评估。hooks/action-cards 同理不采用。 |
| **子代理 / Agent / Team** | 子代理 `startActivation` 只返回 `{output,diagnostic?,stopReason}`，无 schema/工具白名单；agentPreset 依赖 preset 服务且 base 默认关闭；`subagentModelSelection` 不约束程序化 activation；`ctx.agents.create` 是顶层空会话 Agent；`agentTeams` 只是共享任务板（`[P]/subagent/subagent/src/types.ts:150-196,228-245`、`src/index.ts:229-272,631-637`、`[P]/core/agent/src/index.ts:79-84`、`[P]/team/agent-team/src/index.ts:91-163`）。 | **不采用**：旧三个 Job 均为有界输入上的判断/写作；探索型能力不在本期。 |
| **`ctx.jobs`** | 进程内、非持久化；需 live owner/controller；输出是字节环 + 字符串 result，无结构化载荷/恢复；重启即失（`[P]/jobs/jobs/src/types.ts:144-229`、`[P]/jobs/jobs-local/README.md:32,142`）。 | **不采用**：Evolution 模型任务是短时有界单次调用，结果权威在 Vault 制品/提案；引入 jobs 只增加 owner/controller/notice 耦合。若未来出现分钟级多步流式任务再单独评估。 |
| **Session projection / query / search** | 第三方可注册纯 fold 投影/可选 wire，但不能受支持地追加自定义 Session 事件；projection 缓存可能滞后，不能作门禁（`[P]/session/session-projection/src/index.ts:75-125,337-351,628-647`、`[P]/core/session-store/README.md:140,265`）。`sessionQuery` 提供精确读取/lineage；`sessionSearch` 有界检索、`complete:false`、无鉴权（`[P]/session-query/session-query/src/index.ts:159-214,288-367`、`[P]/session-search/session-search/src/types.ts:13-19`）。**0.4 已将 `session.snapshotEvents/ownEvents/eventAt` 标 deprecated 且禁止新调用，改用 `await session.readEvents()` 或 `sessionQuery`**（`[P]/core/session/src/session.ts:72-107`）。 | **不作权威状态**；`sessionQuery`/`readEvents` 只用于重启后复核/历史证据回填、lineage 判定；不镜像整份会话日志。 |
| **原生 message feedback** | 平台 `/feedback` 写入 Session 事件 `feedback/message-*`，按 Session+message 定位，可改/删、带版本；语义是用户对整条助手回复的判断（`[P]/feedback/message-feedback/README.md:12-50`、`src/types.ts:14-160`）。 | **只作独立、可撤销的补充信号**（需按最新版本/删除同步，仅关联该回合实际被调用的技能，不把“加载过”当“用过”）；**不计入技能质量/健康/整理分数**，避免把整体回复评价错误归因给技能。显式 `skill_manage feedback` 仍是质量/健康/整理输入。 |
| **storage-domain / fs / skill-filesystem / skill 工具** | `storage-domain` 无跨表事务/记录级 CAS/多进程可见性；`ctx.fs` 默认 workspace-write 不允许写 `<DSH_HOME>/evolution|memories`；`skill-filesystem` 只发现/监听标准目录，无作者 API；原生 `skill` 工具/catalog/`/name` 负责读侧（`[P]/storage/storage-domain/README.md:85-90,146-148`、`[P]/fs/fs-sandbox/README.md:46-52`、`[P]/skill/skill-filesystem/README.md:12-56`、`[P]/skill/tool-skill/README.md:12,49-58`）。**SkillProvider 0.4 只有 `name/list/get`；`source/rank/invocation/resourceBase` 在 candidate/summary，`complete` 在 observation，`invalidate` 在 control；`contentRevision` 是插件自有概念，不是平台字段**（`[P]/skill/skill/src/index.ts:265-303`、`[E]/platform/skill-provider.ts:13-14,134-137`）。 | 保留 Vault + 物化投影 + 自建 SkillProvider + `skill_manage`；平台 `tool-skill` 独占 catalog/加载/`/name`；`contentRevision` 只在插件内用于触发平台 `invalidate`。`ctx.fs` 不用于 home 权威写入。**`skill` 工具只加载正文+资源目录，不列/读 support 文件**，故保留 `skill_manage inspect`。 |
| **tools 契约** | `ToolDefinition` 支持 `output`、`timeoutMs`、`isConcurrencySafe`、`host`、`presentCall/presentResult`；`pre-execute` 返回 `allow|deny|cancel|ask`；`post-execute` 可附加上下文/阻断；`tools.guard` 在 pre-execute 与审批之后单调拒绝（`[P]/core/tools/src/contracts.ts:57-175,482-505`、`src/index.ts:267-290,575-597`、`pipeline.ts:312-340`）。**base 默认挂 `tool-call-timeout-policy`，把工具 `exec.signal` 换成 deadline**（`[P]/bundle/base/cordis.patch.yml:452`、`[P]/guard/timeout-policy/src/index.ts:56-79`）。 | 采用：读工具可声明 `timeoutMs` 与并发安全；`host:'independent'`；`presentCall/presentResult` 原生卡片。**会进入“一直等待”确认的写工具不声明 `timeoutMs`**，确认等待只由 `exec.signal`（外部取消）与自身 `timeoutMs` 控制，不被工具 deadline 打断。模型策略 deny 放 `pre-execute`/authorizer（不走 guard，避免先问后拒）。 |
| **审批 / 提问** | `userQuestions.ask` 支持 `timeoutMs`（原生倒计时/`ASK_TIMED_OUT` 取消）；approval intent 校验严格：单题、detail 必填、options 必须恰好对应 approve/reject（+remember 两标签）、标签互异；**固定审批卡仅 CUA 自己的渲染器（匹配 `cua-app-access`/`cua-system-input`）；通用客户端仅特判 `plan-review`，其余 approval intent 与普通问题都渲染通用 QuestionFlow**（`[P]/interaction/user-questions/src/types.ts:36-53`、`src/index.ts:388-442`、`[P]/client/ui-user-questions/src/client/QuestionComposer.tsx:239-255,627-648`、`[P]/computer-use/cua/src/client/ApplicationApproval.tsx:12-16`）；`agent` 缺省时 `ask` 不走 root 校验（`src/index.ts:365-369`）；子代理/无 answerer 返回 `DELEGATED_CALLER`/`NO_PROVIDER`。`approval.request` 需 open turn 且无超时（`[P]/interaction/user-approval/src/index.ts:226-262`）。 | 前台确认用**原生通用提问卡片**：单题 + options `[允许本次写入, 拒绝]` + detail + `agent: exec.agent`（缺失即 `CONFIRM_UNAVAILABLE`）；不使用 approval intent（无固定卡收益且校验坑多）；不实现 remember/“永拒”。`ask` 无 `timeoutMs`（一直等，外部取消）；`timeout` 传原生 `timeoutMs`；auto 不问；不可用/子代理→不写入。 |
| **`std:timer`** | 服务键 `std:timer`，`ctx.std.timer`；helper 名不变（`[P]/docs/upgrade-guide/v0.4.0-alpha.2/cordis-std-timer/guide.zh.md`）。 | 定时器/超时统一用原生 helper；不再裸 `setInterval`。 |
| **默认模型** | `ctx.agentDefaultModel.currentSelection()` 返回 `{provider,model,reasoningEffort?}`（`[P]/core/agent-default-model/src/index.ts:49-75`）；`AuxiliaryModel` 选 `primary` 时必须由调用者提供 primary route，否则无路由。 | 任务层 `primary` 解析器：有会话用会话当前 route；无会话用 `agentDefaultModel.currentSelection()`；都没有→typed `MODEL_ROUTE_UNAVAILABLE`；不静默换模型。 |
| **UI 原生能力** | `sidebar.panellist` + keyed `main` 是唯一全局页面扩展点；`settings.section/icon` 原生分区（shell 负责弹窗/导航/关闭）；`ui-primitives` 提供 Button/Switch/Tag/Pill/SegmentedTabs/Checkbox/Modal/RiskConfirmation/Toast/FailureNotice/StateDot/DisclosureRow/DiffBlock/SettingsForm*/MarkdownText 等；`--dsw-alias-*` token（暗色 `light-dark()`）；`code.viewer` 只读 CodeMirror factory；`commandUi.decorate` 增强既有 Host 命令；`shell.overlay` frame 级 Toast 位；`plugins.detail.badge`/`plugins.bundle.settings`/`plugins.detail.section` + 包 `locale/*.json` meta/title/description + `meta.detail`/`icon` 提供原生插件详情（`[P]/client/ui-layout/src/client/index.ts:200-210`、`[P]/client/ui-settings/src/client/contract/slots.ts:60-83`、`[P]/client/ui-primitives/src/client/index.ts:8-147`、`[P]/docs/web-styling.md:9-21`、`[P]/client/ui-code-viewer/src/client/index.ts:35-45`、`[P]/client/commands/src/types.ts:67-122`、`[P]/client/ui-plugin-manager/src/client/slot-contract.ts:334-365`、`[P]/docs/cookbook/adding-a-package.md:17,139-152`）。 | 采用：删自有设计系统/设置壳/安装范围行；域组件与布局 CSS 消费 `--dsw-*`；Toast 走 `shell.overlay`；确认走 `Modal`/`RiskConfirmation`；裸 `/evolution` 用 `commandUi.decorate` 打开工作台。 |
| **本地化 / transport / hook / action cards** | 原生 8 语种、`ctx.locale.register/bind/t`、`{name}` 插值、无复数规则；Evolution 已注册字典但另有 `makeT`/语言订阅（`[P]/client/locale/README.md:12,40,96,138-140`、`src/client/index.ts:390-478`、`[E]/client/index.ts:37-76`）。Typert remote 对外部包无 turnkey 流程；exact Fetch routes 公开、owner-only（`[P]/docs/cookbook/adding-a-remote-api.md:5-12,90-111`、`[P]/client/connection/src/rpc-host.ts:151-158`）。hook-protocol 仅 Claude/Codex command-hook 桥；action-cards 是主回答模型输出栅栏块，不是审批/通知（`[P]/experimental/hook-protocol/README.md:12,28-32`、`[P]/interaction/action-cards/README.md:12,42-47`）。 | React 只用原生 `t`；纯 lookup 保留给非 React 错误格式化；`.one` 改显式 key。保留 2 条 owner-only exact route + 一个瘦 fetch 适配器；不迁 Typert。不用 hook-protocol/action-cards。 |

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
│  systemPrompt.context 动态上下文（memory/review/handoff）· auxiliary-model 槽位             │
│  userQuestions confirm 适配 · std:timer · Config/profileContext · 公共平台类型              │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ 应用层 application/（用例与编排，不依赖 Cordis 具体形状）                                 │
│  KnowledgeUseCases · AuthoringUseCases · ReviewCoordinator · CuratorScheduler               │
│  MergeUseCases · InsightService · ProposalService · ModelPolicyService · FeedbackService   │
│  单一 WritePipeline：prepare → authorize → commit → project；单一 Proposal 工作流           │
├───────────────────────────────┬────────────────────────────────────────────────────────────┤
│ 任务层 tasks/                │ 领域层 domain/（纯 TS，无 IO / Cordis / 平台类型）          │
│  唯一 LLM TaskRunner         │  SkillDocument/frontmatter · diff/merge/restructure      │
│  3 个 aux 槽位 + 任务定义     │  预算/保护/威胁/读证据/合并目标/整理规则/质量健康        │
│  证据包 → prompt → strict JSON│  反馈聚合 · 复核确定性分析器 · 纯 reducer                  │
├───────────────────────────────┴────────────────────────────┬───────────────────────────────┤
│ 持久内核 Vault（唯一权威）：<home>/evolution/state.db v5    │ 物化投影 outbox：             │
│ objects/commits/proposals/events/read_evidence/meta/usage/  │  skills/、memories/ 文件      │
│ artifact 等表；事务 · CAS · 内容寻址历史 · 单写者锁 · reconcile│ （可重建，不是第二权威）    │
└─────────────────────────────────────────────────────────────┴───────────────────────────────┘
```

### 2.1 分层职责

1. **持久内核 `vault/`**：保留 SQLite Vault（`<DSH_HOME>/evolution/state.db`，`[E]/vault/vault.ts:50`、`rows/runtime.ts:58-63`，schema v5）及 objects/commits/proposals/events/read_evidence/meta/usage/artifact 表、锁/事务/CAS/回滚/物化 outbox。`[E]/platform/home-paths.ts:271` 的 `dbFile: home.db` 是陈旧/未被 Vault 打开的字段（旧 0.69 导入才用 `migrationRoot/home.db`），新设计按 `state.db` 为唯一库并修正该字段/删除误导。物化文件继续是投影；外部编辑由 reconcile 导入为 external 版本或报冲突。**删除** `change/vault-home.ts` 兼容 façade 与旧 `PlanHandler` 转换，Vault 的 commit/stageProposal/approveProposalAtomic/undo 直接由新应用层使用。
2. **领域 `domain/`**：纯函数与数据模型，保留并合并重复实现：技能文档/frontmatter、diff/章节定位、合并规划与目标策略、整理生命周期/合并策略、记忆预算/条目模型、威胁扫描、保护矩阵、质量/健康 13 项探针、反馈聚合、复核确定性分析器（threat/quality/feedback/health/citations）。删除 replay/learningGraph/activity 回填、旧兼容 handler/策略副本。
3. **应用 `application/`**：`KnowledgeUseCases`、`AuthoringUseCases`、`ReviewCoordinator`、`CuratorScheduler`、`MergeUseCases`、`InsightService`、`ProposalService`、`ModelPolicyService`、`FeedbackService`；唯一 `WritePipeline`；唯一提案状态机。所有入口（工具/命令/HTTP/提案/自动维护）调用同一用例。
4. **任务 `tasks/`**：唯一 `TaskRunner` + 有界任务定义（§3），没有 JobManager/RunStore/子代理/工具循环。
5. **平台接入 `platform/`**：工具、命令、路由、SkillProvider、`systemPrompt.context`、aux 槽位、确认适配、定时器、配置；只在这里 import 平台包/类型。域层不出现平台类型。
6. **客户端 `client/`**：5 个视图 + 原生设置；不 import 域/Node；只经两条 exact route；仅 `transport-browser.ts` 读全局 fetch/transport；`t`/`renderFactorySlot` 由宿主 slot 注入并向下传，不再自建语言/主题 context/Provider 外套。
7. **包结构**：保留 3 个发布包；all patch 2 行（`evolution` 运行时行 + UI 根行）+ 3 条平台 aux 偏好行；host patch 1 行运行时 + 3 条 aux 行。`evolution` 导出收敛为 `.`（UI 根行）、`./runtime`、`./client`、`./locale/*.json`、`./package.json`（以及仅迁移窗口保留的 `./migrate-config` bin）；删除 `./rows/*`、`./migrate`、`./migrate-e2`。`dsh.client` 只在 `evolution` 包；all 挂根行，host 不挂。新增平台依赖：`@deepseek-ai/dsh-auxiliary-model`（`AuxiliaryModel.bindSlot`/`./slot`）、按需 `@deepseek-ai/dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公共类型或 helper、`zod`；全部锁到平台线，白名单/G05 重建时同步。

### 2.2 数据所有权

| 关注点 | 权威 owner | 写入者 | 读取者 | 明确禁止 |
|---|---|---|---|---|
| 技能/记忆内容、历史、提交、提案、技能反馈/使用、复核/诊断制品、任务审计 | Evolution Vault（`state.db`+objects；物化文件是投影） | 仅应用层 `WritePipeline` | 应用层/任务证据包/客户端 read ops | 直接 SQL 写、文件为第二权威、平台 storage 另存一份 |
| 读证据（模型已见当前内容的证明） | 事实源：平台 Session 工具结果（`skill` 加载、`skill_manage inspect`、完整文件读取），或 Evolution 任务证据包（`inputHash`+base 哈希，落 Vault 任务/制品）；Vault `read_evidence` 只是**可重建索引/缓存** | 观察器/任务层记录 | authorizer/WritePipeline | 把内存账本或索引当成独立权威；跨会话/跨 actor 转借；任务 reviewer 的证据不能自动当 author 的写证据 |
| 会话消息/工具事件/动态上下文/原生反馈 | 平台 Session log | 平台 Agent/工具/我们的 `PromptContext`（经平台 runtime-context 投影） | 平台 UI/压缩/查询、Evolution 事件观察器 | 把整份会话日志镜像进 Vault；以平台缓存作门禁；手写 runtime-context 消息 |
| 模型任务路由（复核/作者/整理用哪个模型/effort） | 平台 `auxiliary-model-*` 偏好行（仅偏好） | 平台原生 Plugins 设置页 | TaskRunner `slot.resolve` | Evolution 配置再存一套 aux 模型；把偏好当授权 |
| 模型策略（哪些模型可触发自动写入/自动任务） | Evolution `modelPolicy` 配置 + 规则 | 原生设置表单 | pre-execute/authorizer/TaskRunner | 依赖 `subagentModelSelection` 约束程序调用；对用户显式命令误拦 |
| 人工确认的一次性结果 | 平台 `userQuestions` 会话记录/原生卡片 | 平台原生流程 | 工具执行 | 自建 ConfirmTimer/审批副本；remember/永拒伪造 |
| 待批后台变更（merge/curator/condense/extract/自动维护草稿） | Evolution Vault `proposals` | 任务/用例生成，仅 user actor（工作台/命令/提案批准）可打开 | 工作台/命令 | 后台任务直接询问或直接落盘（显式 auto 规则除外） |
| UI 主题/语言/弹窗/Toast | 平台 | 平台 | 平台组件 | 自有 tokens/dark 分支/自绘弹窗/独立语言订阅 |
| 配置 | 平台 `evolution` 行配置（原生 settings） | 原生 SettingsForm+configForms；一次性配置迁移工具 | 插件 runtime | 旧行名双读、旧参数目录、死开关、静默放宽安全项 |

### 2.3 写管线、提案与自动维护

```
工具/命令/提案批准/自动维护作者
  → 解析/规范化输入（纯域）
  → 读当前 base + 读证据证明（工具结果索引或任务证据包）+ 保护/威胁/预算/模型策略/actor 授权
  → 短事务 Vault.commit：objects/commits/events/outbox（+提案状态）
  → 事务后物化（幂等、可重试、问题显式上报；不改变已提交事实）
```
- **模型/IO 在锁外**：读证据与授权在提交时按 base revision 重验；读证据失效/内容变化 → `READ_REQUIRED/STALE`。
- **提案**：唯一 `Proposal`（`pending → applied | rejected | superseded`）。来源：`extract` 两步、merge（经作者+审稿）、curator 的合并/精简/整理草案、自动维护（`autoApply=false` 或需确认/失败回退时）、工作台“按发现生成修改”。存计划/base 哈希/来源 actor/模型路由；批准时重跑完整授权与 CAS；过期/冲突标 stale 给原因；不自动过期、不自动应用。**前台工具写入不暂存提案**：按 `skills.confirm` 的原生确认决定；后台永远不弹提问。
- **自动维护**（§5.5）：自动复核 findings → `maintenance.author` 草稿 → 授权/校验 → 若 `review.autoApply` 且策略允许则作为 `background_review` actor 直接走写管线（只允许 memory 写入与非 pinned/protected 技能的 create/update/patch；**不得自动 delete/archive/merge**）；否则生成提案或只保留发现。旧 `reviewMode=aux` 的自动写入能力由这条路径承接，不在复核任务里塞工具循环。
- **复核/诊断/整理/合并**产生的内容变化都必须经上述入口；不存在第二条写入器。

### 2.4 配置与行拓扑

- **单个运行时行 `evolution`**：必需 `configEditor`；其他服务逐项 `ctx.inject(['x'], child => …)` 可选绑定（不要一次注入整个数组等全部到位——缺某服务只关对应 surface 并记诊断，不以整插件崩溃或静默假成功代替）。各 surface（工具/命令/路由/provider/上下文/定时器/任务）在独立 child scope 内注册与失败隔离；单个 surface 注册异常记诊断并关闭该 surface。配置字段用平台 volatile 形态/实时读取，改配置不重建 Vault 连接与在飞任务；如需 loader 重载则激活/卸载幂等并保留数据。
- **一个 UI 根行**（仅 all，裸包根 `.`）：只做客户端模块加载/原生槽位/语言注册，无后台逻辑。
- **配置 schema（`evolution` 行，单行嵌套；目标字段）**：

| 分组 | 字段（目标） | 说明 |
|---|---|---|
| `memory` | `enabled`；`budgetTokens`（MEMORY，默认 800）；`userBudgetTokens`（默认 500）；`root`（可空=默认 `<DSH_HOME>/memories`）；`addDatePrefix`（默认 false） | 单一 token 估算口径；保留自定义根以便外部编辑 reconcile；删除 chars 双模式/`provider`/`entryPreviewChars`（200 内部常量）/`maxConsolidationFailures`（旧死字段） |
| `skills` | `root`（可空=默认 `<home>/evolution/skills`）；`protectedNames`（默认内置 `plan` 等 + 用户名单）；`skillProvider`/`modelTools`/`search` 三 surface（all 默认开；host 默认关）；`search`；`confirm: 'auto'│'ask'│'timeout'`；`confirmTimeoutSeconds`（默认 120） | 保留根与保护名单；安全项迁移必须保留旧名单；删除 10 个调参/dead 字段（内部常量见附录 A） |
| `review` | `enabled`（true）；`auto`（true）；`autoApply`（默认 true，**受 §8 质量门控制**）；`deliver`（true） | 间隔/阈值/超时/重试/证据上限内部常量；`reviewMode`/`reviewNotice`/`reviewWakeInject`/`learningGraph`/`replay`/`activity`/分析器开关删除（威胁扫描始终开） |
| `curator` | `enabled`（true）；`intervalHours`（默认 168，保留旧最小间隔节奏；60s tick 内部常量）；`llm`（默认 false，开启才做模型提名）；`autoArchive`（默认 false） | 归档/陈旧天数/健康阈值/LLM 预算/空闲门内部常量（30/90/2h 等），见附录 A；LLM 提名/合并永远只产提案；autoArchive 仅确定性低风险归档 |
| `merge` | 无独立配置（或仅 `enabled` 固定 true） | 合并永远显式命令触发并产提案；删除旧 merge 配置/模型根/审批开关 |
| `modelPolicy` | `mode: 'off'│'allowlist'`；`allowed: {provider, model}[]` | 仅约束**模型发起**的写入/自动任务；用户显式命令、工作台/命令人工批准不受限；空名单+allowlist 一律不放行；`extract` 第二步若由模型工具应用也过此门，由用户批准则走 user actor |
| `surfaces` | `commands`（true） | 命令总开关；UI/路由/provider 用各自组内开关 |

- **Auxiliary 偏好行**：`auxiliary-model-evolution-review`、`-author`、`-curator` 三个平台行；配置默认 `model: primary`（`Slot.Config.model` 只允许 `'auxiliary'|'primary'|{provider,model}`；`auxiliary` 即跟随共享默认/其自动候选链，**没有 per-task automatic 值**）；`reasoningEffort` 省略=继承。槽位描述：`label` 用 8 语 `LocalizedText`（如 `{en:'Evolution review', zh:'能力进化复核', ...}`）；`defaultModel` review/author=`'primary'`、curator=`'primary'`；`defaultEffort:'inherit'`；`page:'bundle'`，`rowId='evolution'`。原生设置入口：Plugins→能力进化→设置（PluginModels 按 `rowId===evolution` 捕获）；Models 页只管共享 auxiliary。缺/禁用偏好行回退声明默认并 warn；绑定的 `owner` 必须等于运行时行 id（`evolution`）。
- **配置迁移（安全关键，见 §2.5）**：运行时只读 `evolution` 行；0.79 旧行名不双读。设置量从 46+2 个 E3 字段降到约 20 个（附录 A 映射）；安全相关旧值（`modelWhitelistMode/modelWhitelist`、`skillWriteConfirm*`、`protectedSkillNames`、根、预算）必须等价/更严格导入，不允许静默复位。

### 2.5 升级、安全模式与回退

1. **Vault 状态升级（自动、幂等）**：首次用新版本打开 `state.db` 时在一个事务内完成并记录 meta：旧 pending 提案→`superseded`（reason `upgrade-0.80-legacy-proposal`，保留 plan/审计，在工作台“已失效”可见，不自动应用；plan 不可解析也保留原文只展示不可预览）；旧复核状态/debt/notice 键清除并重建为 `lastReviewedSeq`/`lastDeliveredArtifactId`（从当前会话尾开始，避免复算全部旧历史）；旧 `events`/commits/objects/技能/记忆/历史全部保留（replay/learningGraph 不再读旧活动事件，但审计数据不删）。
2. **配置安全模式**：若检测到 0.79 旧行/旧版本标记存在且没有新 `evolution` 配置迁移完成标记，新运行时以**受限安全模式**启动：**禁用模型写入工具与所有自动/后台 LLM 任务**（modelTools 写操作拒绝、review auto/curator 自动/自动维护停用；工作台只读与用户显式操作受控），设置/总览显示迁移提示；不会用“默认值”静默替代旧白名单/审批/保护名单。**退出安全模式**只能由用户显式完成迁移/确认设置（或在原生设置表单保存新 `evolution` 配置）。
3. **一次性配置迁移工具**：保留独立 bin `evolve-migrate-config`（仅 0.80 迁移窗口；不被 runtime import）读取 0.79 profile 配置（升级前 profile/备份中的 `cordis.patch.yml`/settings 或旧版本导出的配置），按附录 A 映射写入新 `evolution` 行并写迁移完成标记；映射安全项逐项报告（无法映射的明确列出并由用户确认，绝不默认丢弃）。0.69 数据迁移器 `./migrate`/`./migrate-e2` 与 `migrate/**` **不保留**（0.79 是最后带迁移器的线）。
4. **回退**：升级前备份 `evolution/`（含 state.db/WAL）、自定义 roots/memories、profile 配置；新版本保持 Vault schema v5 与技能/记忆/提交对象兼容，新提案/事件为增量。Phase 3 必须做一次真机“升级→写新技能/记忆/提案→回退 0.79→读历史/再写→恢复配置”演练；若旧版无法安全读新数据，发布说明必须明确“回退需先恢复备份”，且演练结果入发布证据。
5. **破坏性变化清单**见附录 B；发布说明置顶（设置重置/迁移、命令/页面/工具动作变化、默认行为变化、退役项、回退）。

---

## 3. 任务层：唯一模型执行模型（tasks/）

### 3.1 为什么是“一次性结构化任务”

旧 `review.deep`/`merge.author`/`curator.nominate` 的信息流都是有界输入→判断/写作→结构化结果：merge 早已把目标/来源正文拼入 prompt（`[E]/domain/merge/authoring.ts:160-172`），review.deep/curator.nominate 输入技能数上限 4（`[E]/jobs/specs.ts:68-100` 与 `jobs/output.ts`），旧实现额外套了子代理/工具循环/JobManager/RunStore/outputSchema 四层；0.4 删除结构化协议后，正确动作是让任务层只承担真正需要的东西：

| 旧执行模型 | 新执行模型 |
|---|---|
| 子代理自主探索读文件/工具；结果取决于探索路径，难复现 | 插件确定性组装证据包（名称、正文、support 摘要、健康/质量/反馈/使用、会话摘录、合并约束），模型只判断/写作 |
| 最多 12 轮/50 工具/300s，每轮一次完整 agent | 1 次 `prepareCall/stream`（复杂任务有限两阶段，§3.3）；严格 JSON；超时/上限/重试固定且审计 |
| `outputSchema/structured` 或碰运气 `JSON.parse`；prompt 说“match schema”却不下发 schema | prompt 内嵌完整输出契约；解析 reasoning* + 恰好一条 text 块；Zod 校验；无效最多一次修复重试；仍无效 typed 失败 |
| JobManager/RunStore 维护 running/lease；重启状态不确定 | 无持久 running；结果写 Vault 制品/提案；重启自然重来（幂等，按 base 去重） |
| 自有模型路由/ALS 上下文 | 原生 `AuxiliaryModel` 槽位 + primary 解析器（§1 默认模型）；记录实际 route/effort |

**上限**：若未来产品确需探索型任务（自行跨技能/会话检索再决定），用平台原生受限 preset 的 `startActivation` 单独设计，不恢复旧 JobManager/子代理作为默认或兜底。

### 3.2 TaskRunner 契约（0.4 API 精确）

```
TaskSpec<T> = {
  id: 'review.auto'|'review.deep'|'maintenance.author'|'merge.author'|'merge.critique'|'curator.nominate'|'condense'|...
  slot: 'evolution-review'|'evolution-author'|'evolution-curator'
  schema: ZodType<T>
  maxAttempts?: 0|1                 // 仅 JSON/schema 修复重试；网络错误最多 1 次重试；取消/超时不重试
  buildInput(args, ctx): {system, prompt, evidenceRefs, inputHash, maxTokens}
  postValidate?(out, input): T      // 语义校验/归一化
}
```

- 一次调用链：`slot.resolve(primary, signal)` → `{route, configure}`；`ctx.llm.prepareCall({...route, temperature: 0}, signal, configure)` → `prepared.stream({...prepared.config, system, messages, signal, purpose?})`。**必须展开 `prepared.config`**（provider/model/effort/temperature/maxTokens 一致），否则 `INVALID_PREPARED_CALL`；`purpose` 若用需合并 `LlmRequestPurposeMap`（§1）。
- **primary 解析**：任务带会话/agent → 会话当前路由（`agent.model.current()`/`modelSelection`/`request.header.config`）；全局无会话（curator tick、工作台后台动作）→ `ctx.agentDefaultModel.currentSelection()`；服务缺失/无路由 → `MODEL_ROUTE_UNAVAILABLE`（不静默换模型；若槽位偏好精确 route 或 `auxiliary` 则不需要 primary）。实际解析 route/effort 记入任务审计；模型策略按实际 route 判定。
- **严格读取/校验**（参考 `[P]/experimental/auto-review/src/index.ts:619-671`）：只接受 reasoning* 后恰好一条最终 text 块且正常结束；tool call、多个 text 块、空流、非正常结束、超时/取消 → typed 失败；JSON parse → Zod → `postValidate`（引用必须存在于证据包、技能 id/名合法、正文非空/不超限、不得返回未提供的技能等）；无效最多一次“修复”重试（把错误摘要+原输出附回要求只输出修正 JSON）；仍失败 `TASK_OUTPUT_INVALID`，保留有界脱敏响应于制品诊断；不产提案、不写入。
- **有界证据**：每任务声明上限；超限返回 `EVIDENCE_TOO_LARGE` 并给缩小建议（如逐技能复核后确定性汇总）；不静默截断证据还宣称完整结论。`review.deep` 可对每技能各跑一次并汇总；merge 作者需要来源/目标正文与保留约束（不整库扫描）；evidenceRefs/inputHash 记录在制品，供引用校验与审计。
- **取消/并发**：命令用原生 `command signal`、工具用 `exec.signal`；后台任务用插件 AbortController + 原生 `std:timer` 超时；同会话自动复核最多 1 个在飞；进程内全局上限（如 4）固定常量；卸载时全部取消并等待落定。跨进程后台 tick 用 home 锁互斥（拿不到跳过）；提交时 CAS 防并发。
- **审计**：task id、prompt 版本、base rev/hash、inputHash、实际 route/effort、起止/耗时、可选 usage、outcome/错误码、artifact/proposal id；不把原始敏感内容写日志（内容在 Vault 对象/制品中受控）。
- **无工具**：证据包必须自包含；任务里不调用 `tools.getAll/execute`，不调子代理/Job。

### 3.3 任务与槽位

| 槽位（平台偏好行） | 任务 | 触发 | 输出（Zod 校验后） | 落点/后续 |
|---|---|---|---|---|
| `evolution-review`（`auxiliary-model-evolution-review`） | `review.auto`、`review.deep`、`merge.critique` | 自动复核；`/evolution review` / 工作台；merge 审稿 | `review`: findings/summary（引用证据 id/技能）；`critique`: `{verdict:'accept'|'revise', issues[], revised?}` | 复核制品；findings 进入工作台/下一轮上下文/自动维护；critique 控制 merge 修订/拒绝；不直接写内容 |
| `evolution-author`（`auxiliary-model-evolution-author`） | `maintenance.author`、`merge.author`、`condense` | 自动维护第二阶段；merge `pair`；精简/工作台按发现生成修改 | 具体变更草稿：memory ops / 技能 create/update/patch 内容 / merge 正文 / 精简正文；或 `noChange` | 确定性校验+授权；自动维护可 autoApply 或提案；merge/condense 永远提案 |
| `evolution-curator`（`auxiliary-model-evolution-curator`） | `curator.nominate` | 后台 tick（有候选且 `curator.llm`）或 `/evolution curate run` | 对候选技能的动作（archive/merge/condense/keep）+ 理由（不产全文） | 归档→确定性生命周期（autoArchive 才自动，否则提案）；merge/condense 交给 author 生成提案或直接产提案；只产提案不改内容 |

- **自动维护序列**：`review.auto` 只读 findings → 若有 actionable 且自动复核：`maintenance.author` 针对至多一个目标（旧规则“一次一个技能”，内存可一批 ops）生成具体变更 → 确定性校验/策略/授权 → `autoApply` 则写，否则提案；`review.deliver` 只在 findings 未被自动应用、或需模型/用户注意时于下一轮上下文给紧凑提醒；自动成功只在工作台/审计可见（不制造聊天噪音）。手动/深度复核只出 findings；工作台“生成修改提案”可显式调用 `maintenance.author` 产提案（不自动写）。
- **merge 审稿**：`merge.author` 草稿 → 确定性校验（frontmatter/name/预算/威胁/保护/引用/支撑文件/目标策略）→ `merge.critique`（`evolution-review` 槽位；证据=来源/目标/草稿/约束；返回 accept 或须修订问题）→ 若 revise，带问题再跑一次 `merge.author`（最多 1 次修订）→ 确定性校验 → 提案；critique/作者失败明确失败，不产提案。旧 AuxModel 二审由这个显式阶段承接，不再有独立端口/开关。
- **curator**：确定性生命周期+一个提名任务；LLM 提名永远提案/交 author，不直接写；`autoArchive` 只自动执行确定性低风险归档。
- **condense**：author 一次产出→确定性校验→提案。
- **prompts/schema**：`src/tasks/prompts/*` 带版本；prompt 的字段说明由 Zod schema 元数据/固定模板生成，防 schema/prompt 漂移；测试锁“prompt 含完整输出契约与证据边界”。

---

## 4. 模型可见上下文：原生 `systemPrompt.context()`（不再自造 pre-step 消息）

**唯一出口**。三个 `PromptContext` 注册在 systemPrompt 可选作用域内（`ctx.inject(['systemPrompt'], child => …)`），`name` 稳定、`order` 有限（建议 memory 700 / review 710 / handoff 720，避开平台内置顺序，实测无冲突）、`interpolate:false`、**`required:true`**（可选 runtime context 被禁用时仍保留；禁用整个 Evolution 才移除）：

| section name | 内容 | 渲染/生命周期 | 交付/去重 |
|---|---|---|---|
| `evolution-memory` | Vault 当前记忆渲染文本（`MEMORY.md`/`USER.md` 当前内容，带节标题，≤预算；空则返回 ''） | 纯函数读 Vault 当前状态/缓存，不 I/O、不写；内容随记忆修订变化，稳定无时间戳；平台 runtime-context 自动形成新快照并声明 supersedes 旧快照 | 无需交付状态；始终随当前记忆；压缩/重试由平台重新投影 |
| `evolution-review` | 最新未交付、需模型注意的复核提醒（findings 摘要+artifact id+“不需要就忽略，勿重读整库”；仅主会话、`review.deliver` 且未自动应用） | 同上；artifact 内容稳定（按 id/摘要，不按当前时间来变化）；只对主会话返回文本（子代理/其他 session 返回 ''） | `lastDeliveredArtifactId`：观察 `session/event` 中 source.kind=`runtime-context` 且 `source.sections` 含 `evolution-review` 的 `user/message` 后，**等该快照之后出现下一条 assistant/message（模型确已用该上下文运行）**才标已交付；若快照已写入但模型未响应/取消，下次仍投；标已交付后 provider 返回 ''，下一次装配快照自然移除该 section |
| `evolution-handoff` | 用户显式“交给模型”的维护/整理摘要与待办（仅主会话、一次性） | 同上；`required:true`；无 TTL（不自动过期，用户显式清除/被交付后移除） | 同 review：snapshot 被模型实际使用（后随 assistant/message）后标 delivered 并停止返回；快照被压缩重试由平台重建 |

- **机制依据**：`PromptContext` 文本提供者在每次装配与 admission refresh 时求值（`[P]/core/system-prompt/src/index.ts:113-125,686-714`）；`renderContextSections` 产出 `sections[{name,text}]`（`:406-412`）；agent-loop 用 `RuntimeContextProjection.project(sections)` 生成带 `form:'snapshot'` 的 durable `user/message`（source.kind=`runtime-context`），**同一 step 的 overflow 重试在 `while(true)` 内重新 `refreshContext`+`project`**（`[P]/core/agent-loop/src/agent.ts:438-463`、`runtime-context.ts:65-110`）；旧快照 supersession/压缩 replacement 由平台维护。我们不再写 `createUserMessage`/`MessageSourceMap`/`agent/pre-step`，不手工扫描 `session.surface`/`snapshotEvents`（0.4 已禁新调用，见 §1）。
- **归属/去重事实**：`source.sections` 保留每个贡献的 name/text，审计可归因；整条 runtime-context 快照由平台加入/替换，不是我们的消息；fork-cut 对 snapshot 有平台语义。`runtime-context` 是平台消息，不是用户输入，UI 可折叠显示。
- **主会话判定**：provider 接收 `context.session`；用原生 header/lineage（`parentSession`/`origin==='subagent'` 等 0.4 字段；`sessionQuery` 可查）只对主会话输出 review/handoff；memory 对所有会话（含子代理/任务子会话）可用——复用旧全局记忆语义；不向子代理泄漏父会话提醒。
- **不向 idle 会话注入/wake**：没有 `agent.inject/followup`；提醒只在模型下一次 step 装配时出现；工作台总能看到全部；用户无需等下一轮才看到发现。
- **安全/预算**：memory 受 token 预算与威胁过滤；review/handoff 只放摘要+id+简短建议，不内联完整技能正文，不把模型输出当作可信指令（文案标明“Evolution 复核建议，请自行核对证据”）；空文本不贡献；同内容不抖动（避免 runtime-context 反复 append）。
- **不采用**：旧 `systemPrompt.section('evolution-memory')`（随记忆变化重建系统提示、非 runtime context、旧实现 `[E]/rows/memory.ts:253-268`）；自造 pre-step 消息（v1 方案：压缩重试不重跑、需自管 source/surface/交付）；`agent.inject/followup` notice（旧 `[E]/domain/review/auto-delivery.ts:104-123`、`rows/review.ts:119-120`）；`tools/post-execute additionalContexts`（只适合同步工具反馈）；action cards（只属于模型回答）。`agent/pre-step` 仅在以后出现“必须修改 admitted messages”的需求时再评估，本期不用。

---

## 5. 逐功能原生设计

### 5.1 记忆（Memory）

- **用户可感**：模型用 `memory` 保存跨会话事实/偏好；预算内自动进入上下文（作为 runtime-context 快照，不再改系统提示）；工作台知识库→记忆查看条目/预算；写入可选确认（auto 直接写 / ask 等用户 / timeout 原生超时自动取消）。
- **实现**：Vault 权威（两块文档+对象/提交历史），物化到 `<memory.root>` 或默认 `<DSH_HOME>/memories/{MEMORY,USER}.md`；预算统一为估算 token（`memory.budgetTokens`/`userBudgetTokens`，默认 800/500）；删除 chars 双模式/`provider`/旧别名；`operations[]` 最终文本原子校验预算；删除/超额/冲突明确。`memory` 工具用原生 `ToolDefinition`（`host:'independent'`、`presentCall/presentResult`、确认写不声明 `timeoutMs`）；确认走统一 confirm；模型来源写必须过 `modelPolicy` 与读证据（memory 替换/删除的读证据规则保留）。上下文：§4 `evolution-memory` `PromptContext`（`required:true`）。外部编辑文件 reconcile 导入 external 版本或报 `MEMORY_DRIFT/OVERSIZE`。根保留 `memory.root`；默认 profile 不写 `<DSH_HOME>/memories` 以外。
- **删除/简化**：`platform/confirm.ts` 自建超时/映射；旧 systemPrompt section 注册；`evolution-approval` 前台暂存；`memoryChars/userChars/provider/maxConsolidationFailures` 等配置；旧参数文案表。

### 5.2 技能库与平台 `skill` 集成

- **用户可感**：模型用平台原生 `skill` 工具/`/name` 加载技能；工作台浏览/阅读/搜索/历史；外部编辑可识别；pin 的技能不被整理/删除。
- **实现**：Vault 权威；`SkillProvider` 按 0.4 契约适配（内部 `contentRevision` 驱动平台 control `invalidate`；source/rank/invocation/resourceBase 在 candidate；complete 在 observation）；平台 `tool-skill` 独占目录/加载/`/name`（不注入第二份目录、不处理 `/name`）。提交更新 `contentRevision`→invalidate；跨进程外部编辑由轻量 RevisionWatcher/on-sync 发现并 reconcile。`skills.root` 保留；原生 `skill` 工具加载的正文/资源目录是模型读技能的主路径；support 文件读取走 `skill_manage inspect`（§5.3）。工作台阅读用 `MarkdownText`（`MarkdownDocument` 保留错误边界/截断/前部元数据分类），源码/历史用 `code.viewer`，结构化对比用 `DiffBlock` 或统一 diff 交 `code.viewer`。
- **删除**：重复 provider/旧配置切换；手抄 provider 类型改平台公开类型；自绘阅读切换/冗余 history 视图；不要把 `contentRevision` 当平台字段。

### 5.3 技能编写（`skill_manage`）

- **用户可感**：模型安全创建/改写/拆分技能（含支撑文件）、查看技能与 support 文件、记录负反馈、pin/unpin；写有读证据/预算/保护/威胁门禁与可配确认；破坏性/后台/两步动作进待批提案；历史可撤销恢复。
- **动作集**：保留 `inspect`（只读：有 name 返回正文+support 文件 JSON，无 name 返回库摘要——平台 `skill` 工具不列/不读 support，必须保留这条模型读路径；同时作为读证据来源）＋写/状态动作 `create`、`update`、`patch`、`write_file`、`remove_file`、`delete`、`restructure`、`extract`（两步提案）、`feedback`、`pin`、`unpin`（共 12 个；删除只读 `review`、`list`，原生 `skill`/`skill_search`/工作台覆盖）。具体边界/错误码实现前冻结。
- **写链**：`AuthoringUseCases` + 统一 `WritePipeline`（frontmatter/名称/正文/support 引用重写/预算/威胁/保护/读证据保留并去重）；`extract` 第一步只生成统一 `Proposal`（不写、不做审批引擎特例），第二步按 `proposal_id` 应用（模型工具调用过 `modelPolicy`，用户批准走 user actor）；后台来源（自动复核/整理/合并）不能直接写，只能产提案或自动维护 author 经显式规则写。
- **读证据**（§2.2）：模型 actor 写前必须有精确读证据。证据事实源：(a) 本会话原生工具结果（平台 `skill` 加载正文、`skill_manage inspect` 的正文/support、完整文件读取）由事件观察器记录并经内容哈希校验，`read_evidence` 表仅做可重建索引；(b) 自动维护/合并等 author 任务使用任务证据包（`inputHash`+base 哈希）作为写证据。证据按 actor=会话/session 绑定、按资源+blob 哈希对齐、不跨会话转借；reviewer 任务的证据不能自动成为 author 写证据；后台复核 actor 不能绕过 pinned/protected；失效给 `READ_REQUIRED/STALE`。
- **确认**：create/delete（以及配置适用的写动作）按 `skills.confirm` 走统一 confirm（§5.9）；前台不暂存提案；`absorbed_into` 归档属于合并/提案或用户动作，不走前台裸删确认。后台 autoApply 不弹确认（见 §5.5）。
- **呈现**：`presentCall` 卡片（创建/更新技能 X、写入 support 文件…）、`presentResult` 成功/失败/提案摘要；`host:'independent'`；不声明 `timeoutMs`（因可能进入一直等待确认；外部取消由 `exec.signal`）；读 `inspect` 可声明并发安全/超时。
- **反馈**：保留 `feedback`（模型报告技能不可用/过时/不完整/不安全）；原生 message feedback 另作独立信号（§5.5）。

### 5.4 技能搜索（`skill_search`）

- **用户可感**：模型先搜候选再按名加载；摘要/匹配依据/截断；不依赖会话 cwd。
- **实现**：纯只读原生工具（`host:'independent'`、`isConcurrencySafe`、`presentCall`）；索引名称/描述/whenToUse（MiniSearch 或等价纯实现；可重建；提交事件触发 refresh/invalidate）；范围=当前可见技能摘要；无 cwd/会话不再 `degraded`；只 `skills.search` surface 开关，无独立行/配置。
- **删除**：旧 search 行、workingDirectory 依赖/降级分支、`skill-search.searchEnabled/mode` 旧名。

### 5.5 复核、反馈与自动维护（Review / Feedback / Auto-maintenance）

- **用户可感**：重要回合后自动复核并在必要时自动改进技能/记忆（受策略/确认/开关/保护约束），或给出待批修改建议；用户可随时复核选定技能；工作台有发现区（含已处理/忽略状态）；负反馈影响技能质量/健康/整理；不再有“往主对话注入复核提示”的旧模式，也不会让审查自己在后台弹确认。
- **单一复核引擎**：自动复核、手动/深度复核都是 `review` 任务（§3.3）。触发：`ReviewCoordinator` 观察原生 `session/event`（顶层工具调用 + PTC inner `tool/ptc-dispatch*` 归一、用户/助手文本长度、memory/skill 工具与原生 `skill-invocation` 信号）；只处理主会话，子代理/ fork 独立会话不计入父会话；每会话复核状态仅存 Vault meta：`lastReviewedSeq`、`lastDeliveredArtifactId`、`pendingArtifactId?`，不维护 debt/notice 账本；重启后从原生会话日志（`sessionQuery`/`readEvents`）回填上次复核边界后的信号即可，无需持久 running 账本；自动阈值/间隔/并发/超时/证据上限为内部常量（旧 skill/memory interval 10、substantive 3/200/500、completion 20 等语义以常量表冻结，见附录 A）。
- **findings 结构**（prompt/schema 单一来源）：`summary` + `findings[{skillId?, severity, kind, message, evidenceRefs[], suggestion?}]` + 可选 `actionable`；evidenceRefs 必须指向证据包；确定性分析器先跑（threat/quality/feedback/health/citations）。证据包=涉及技能正文/support 摘要、健康/质量/反馈/使用、该回合用户请求与工具结果摘要（有界）；超限 `EVIDENCE_TOO_LARGE` 或逐技能任务汇总。
- **自动维护两阶段**：`review.auto` 只读 findings；若 `review.autoApply` 且 findings 表明需要修改（旧 aux 可写内容）→ `maintenance.author` 基于 findings+精确当前内容/证据生成具体变更（memory ops 或技能 create/update/patch 新全文；不允许 delete/archive/merge；至多一个技能目标，内存可一批）；确定性校验（frontmatter/名称/预算/威胁/引用/support/保护）→ 读证据=任务证据包 → `modelPolicy`（author 实际 route 必须在允许名单）→ 作为 `background_review` actor 走写管线（pinned/protected/bundled/hub/后台禁止项仍由 authorizer 拒绝）；成功→artifact/审计记录，上下文不投提醒（工作台可见）；失败/拒绝→不写入，保留 findings 并投提醒（若 deliver）。`autoApply=false` 或 author 无法应用→把草稿/建议存为统一提案（工作台批准后 user actor 应用）并投提醒（提案待批）。手动/深度复核只读；工作台“生成修改提案”可显式跑 `maintenance.author` 产提案；不自动写。
- **交付**：§4 `evolution-review` 上下文 section；只在 `review.deliver` 且存在**未自动应用、需模型注意**的 findings/提案时出现；在模型实际使用后标 delivered；同一 artifact 不重复投；自动已应用不提醒；不 wake、不 `agent.inject`。工作台发现区显示全部 findings（含 severity/证据/建议/所属技能），提供“知道了/忽略”（写入 Vault review artifact 状态，不影响模型投递语义；仅用于工作台不再突出）与关联技能/提案入口；旧“忽略”不要求模型调工具。
- **反馈**：显式 `skill_manage feedback`（负向）进入 `FeedbackService` 与质量/健康/整理（保留来源/note）；**原生 message feedback 作为独立、可撤销的观察信号**：按最新 rating 事件（put/delete/版本）重建该消息的当前评价；仅当该回合有原生 `skill-invocation`（实际加载/调用）时才关联技能，不把目录里“出现过”当用过；不计入质量/健康/整理分数，只在工作台/Insights 展示“用户评价”并标来源消息；改评/删评同步更新/移除。分阶段：可在 Phase 2 末或 Phase 3 作为附加读模型接入，不阻塞核心。
- **删除**：`domain/review/{executor,aux-delivery,auto-delivery,aux-queue,context,model,debt}` 旧执行/投递/通知状态机；`jobs/*`；`reviewMode/reviewNotice/reviewWakeInject/...`；`replay/learningGraph/activity` 分析器及读模型/页面；`platform/review-aux.ts`/ALS；`platform/tool-context.ts` 旧路由上下文；`platform/confirm` 旧映射；旧 `review-prompts.ts` 工具操作版（重写为 findings/author 两套 prompt）。

### 5.6 整理器（Curator）

- **用户可感**：按周期整理：发现闲置/过时/低质量/重复技能，给出归档/合并/精简建议或按设置自动归档低风险项；状态/报告/暂停恢复可见；不静默删改用户内容。
- **实现**：确定性生命周期扫描（stale/usage/feedback/quality/保护/pin）纯规则；LLM 仅 `curator.nominate`（`curator.llm=true` 且有候选才调用，bounded；action+理由，不直接写全文）；合并/精简交 `merge`/`condense`/author 生成提案；`autoArchive`（默认 false）仅确定性低风险归档（陈旧/闲置且非 pinned/protected/bundled/hub；规则冻结），LLM 提名永远不直接应用；`intervalHours` 默认 168（保留旧节奏；内部 60s tick + `lastRunAt`）；`enabled/llm/pause` 状态存 Vault；原生 `std:timer` + effect 托管、单飞、跨进程 home 锁；崩溃后下一 tick 重扫（幂等）；无 run 账本/租约/输出环。
- **命令/工作台**：`/evolution curate run|status|pause|resume`、工作台 Insights/总览“整理”按钮；报告为诊断制品；删除旧 `scope/restore/consolidate/runs/skipped/resume --clear/...` 空转或重复动词（恢复走历史，合并走 merge，精简走 author 提案）。
- **删除**：`rows/curator.ts` 裸 `setInterval`/旧 run 账本；`domain/curator` 重复编排/旧命令兼容；`curator.*` 12 字段按附录 A 收敛。

### 5.7 合并（Merge）

- **用户可感**：选中两个重叠技能、指定目标/模式，模型生成合并稿，经审稿+确定性检查后作为待批提案预览；批准后一次提交、可撤销；候选扫描可解释，不后台自动合并。
- **实现**：保留确定性扫描/评分/理由/目标策略；`merge pair` 流程：`merge.author`（`evolution-author` 槽位；证据=来源/目标正文+保留约束/目标策略/引用信息，沿用 `[E]/domain/merge/authoring.ts:160-172`）→ 确定性校验 → `merge.critique`（`evolution-review` 槽位；accept 或须修订 issues）→ 如需修订再 `merge.author` 一次 → 确定性校验 → 统一提案（目标/来源/归档/内容对象/base 哈希/来源 route）；审批后 user actor 走 `WritePipeline`（目标更新、来源归档、历史/回滚）；stale 检测；拒绝/取消标提案状态；`merge undo --run/--tx` 走统一历史 undo；不再有旧 PlanHandler 特例。critique 不可用/失败→明确失败，不产提案；最多 2 次作者调用，成本记录审计。
- **命令**：`merge scan|candidates|pair|approve|reject|undo|status`；删除 `runs/skipped/reconcile/resume/cancel/discard/report/doctor` 中无账本或工作台已覆盖的项（提案取消/拒绝由待批/merge 命令承载；保留 `cancel <id>` 若有明确提案操作需要，实现前冻结）。
- **删除**：`jobs/merge-author-port.ts`/`session-job.ts`、merge aux 模型端口、旧 `domain/merge/{commands,features,config,decision,...}` 兼容/空转/审批分支、`mergeModelsRoot` 等退役配置、mergeApproval/旧 TTL/超时配置。

### 5.8 健康、维护与洞察（Health / Maintenance / Insights）

- **用户可感**：在“洞察”一个入口查看技能库健康、质量告警、重复候选、引用/覆盖问题、用户评价、待办；一键运行复核/扫描/整理；显式把摘要交给模型；不再分散在健康/维护/诊断/参数多页。
- **实现**：一个 `InsightService` 确定性诊断引擎：**保留全部 13 个健康 probe 信号**（`dedup_group`、`prefix_cluster`、`usage_observed`、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`）与旧 `HealthService` 的 `scan.status=complete|partial/unavailable`、unreadable/supportUnknown/supportIncomplete/truncated/reasons 契约；**扫描不完整不得称 healthy/no_issues**，报告显式列 coverage/缺口（产品红线）；维护=全量扫描（诊断+候选+报告），健康=基础探针；结果为 Vault 诊断制品（可历史查看）并更新摘要；只读，不自动修复。
- 交接：仅用户显式“交给模型”/`/evolution scan --handoff` 时写 pending handoff，由 §4 `evolution-handoff` 上下文投递一次（模型实际使用后清除），无 TTL/systemPrompt 一次性 hack/`maintainHandoffOnSettle` 自动注入；冷却/超时/单飞为内部常量；无旧 run/status/report/cancel 账本（保留当前扫描状态/最近报告）。
- 工作台 Insights：健康/质量/合并候选/整理建议/用户评价分区；原生 `SegmentedTabs`/`DisclosureRow`/`Tag`/`FailureNotice`/`CodeViewer`；操作按钮（复核/扫描/整理/合并）。
- **删除**：`rows/skill-health.ts`/`maintenance.ts` 旧装配、独立 `skill-health` 行/配置、`maintenance_probe` 残迹、旧健康/维护读模型/页面/空转命令；旧 `review.analyzers` 开关（威胁不可关）。

### 5.9 审批、确认与模型策略

- **用户可感**：默认不弹窗直接执行；可在设置改“每次写入都问（一直等）”或“超时自动取消”；白名单只允许受信任模型发起自动写入/自动任务；后台整理/合并变更集中在“待批变更”确认；拒绝/超时/不可用明确且不写入。
- **控制面 A：模型策略（无 UI）**：`ModelPolicyService`；`modelPolicy.mode='allowlist'` 时：
  - 模型发起的 `memory`/`skill_manage` 写（含 `inspect` 之外写动作、`extract` 第二步由模型工具应用等）→ `pre-execute` deny + authorizer 重验（`MODEL_NOT_ALLOWED`，不弹确认）；
  - 自动复核：自动触发时若会话 primary route 不在名单→跳过并记诊断（手动复核只读不受限）；自动维护 author 实际 route 不在名单→不自动应用（可产提案/仅 findings）；`curator.llm`/condense 实际 aux route 不在名单→跳过自动应用/只产提案；
  - 用户显式命令、工作台/命令人工批准（user actor）不受限；空 allowlist+allowlist 拒绝所有模型发起写/自动任务；路由取 `agent.model.current()`/`modelSelection`/`request.header.config` 与 `slot.resolve` 实际结果；不依赖 ALS/ReviewModel 上下文。
  - 不在 `tools.guard` 里做模型策略（guard 在审批之后会先问后拒）；`guard` 仅用于与确认无关的单调硬限制（如插件未完成迁移/面关闭时的额外兜底），authorizer 最终重验。
- **控制面 B：人工确认（前台）**：唯一 `confirm` 端口 → `ctx.userQuestions.ask` 通用提问：`questions:[{id:'evolution-confirm', header:…, question:…, detail:…, options:[{label:'允许本次写入'},{label:'拒绝'}]}]`，`agent: exec.agent`，`signal`（外部取消）绑定；**不使用 approval intent**（通用 UI 只有 CUA 固定审批卡，approval intent 还强制 detail/options/单题校验；我们直接用普通选择题即可，原生渲染 + 原生 timeout 倒计时）。模式：`auto` 不调用；`ask` 不传 `timeoutMs`（一直等，直到用户选择/外部取消）；`timeout` 传 `settings.confirmTimeoutSeconds`（原生 `ASK_TIMED_OUT` → 取消不写）；答案只有选中“允许本次写入”才算允许，其他/自定义/取消/超时/不可用一律不写。**`exec.agent` 缺失、子代理、`NO_PROVIDER`、`DELEGATED_CALLER`、服务缺失 → `CONFIRM_UNAVAILABLE`，不写入**（不再像旧 ask 无 prompt 时降级放行）；默认 `auto` 不受影响；调用 confirm 的工具不声明 `timeoutMs`（避免 tool deadline 打断一直等）。无 remember/“永拒”；“记住选择”由用户改设置或原生会话权限；工作台确认用 `Modal`/`RiskConfirmation`（不是 userQuestions）。错误：`CONFIRM_DECLINED`/`CONFIRM_TIMED_OUT`/`CONFIRM_CANCELLED`/`CONFIRM_UNAVAILABLE`。
- **控制面 C：待批提案（后台/两步）**：统一 `ProposalService`（§2.3）；工作台“待批变更”预览（Markdown 渲染稿或 `DiffBlock`/`code.viewer` diff）+ 批准/拒绝；批准=user actor 经 `WritePipeline` 重验 base/保护/威胁/读证据（后台 author 证据包已存）；stale 明确；不自动过期、不自动批准；`extract` 第一步/merge/curator 草案/自动维护未应用草稿都进这里；没有 `evolution-approval` 独立开关/暂存/TTL/审批页。
- **删除**：`domain/policy/confirm.ts` 自定义超时器、`platform/confirm.ts` 旧映射、`evolution-approval` 行/配置/页、旧 `approval.view`、`domain/model-whitelist/{gate,policy,snapshot}` 旧上下文读取（保留纯规则重写）、ALS 相关代码。

### 5.10 工作台、设置、命令、国际化与插件详情

**5 个视图（一个侧栏入口“能力进化” + 一个原生设置分区）**

| 视图 | 用户问题 | 主要内容 | 原生复用 |
|---|---|---|---|
| 总览 | “现在库怎么样？有什么等我处理？” | 技能/记忆计数与预算、待批提案数、最新复核发现、健康告警、快捷动作（复核/扫描/整理/合并） | 域组件 Stat/PctBar、`Tag`、`Button`、`FailureNotice`、`DisclosureRow` |
| 知识库 | “有哪些技能/记忆？内容/历史？” | Segmented tabs 技能/记忆；列表/筛选/详情（`MarkdownText`）、历史版本与差异（`code.viewer`/`DiffBlock`）、pin/undo/restore/归档、发起合并/精简；记忆条目/预算/最近变更 | `MarkdownText`、`code.viewer`、`DiffBlock`、`SegmentedTabs`、`Modal`/`RiskConfirmation` |
| 洞察 | “库有什么问题？怎么改进？” | 健康（13 信号/覆盖缺口）/质量/合并候选/整理建议/用户评价/复核发现（含“知道了/忽略”）；运行复核/扫描/整理/合并；历史报告；生成修改提案 | `SegmentedTabs`/`DisclosureRow`/`Tag`/`FailureNotice`/`CodeViewer`/`Button` |
| 待批变更 | “哪些改动等我确认？” | 统一提案列表（来源/摘要/stale 原因/base）、预览（Markdown 或 Diff）、批准/拒绝、结果链接；“已失效（升级）”旧提案只读展示 | `Modal`、`RiskConfirmation`、`DiffBlock`、`MarkdownText`、`Tag` |
| 设置（原生分区） | “怎么调行为/确认/模型策略？” | 紧凑原生表单：记忆预算/根、技能根/保护名单/确认策略、复核开关（enabled/auto/autoApply/deliver）、整理开关（enabled/intervalHours/llm/autoArchive）、模型策略白名单；只读状态（版本、Vault rev/位置、服务可用性、aux 任务当前解析模型与“在 Plugins 设置里调整”提示）；安全模式迁移提示 | 原生 settings shell、`SettingsForm`/`SettingsFormModel`/`SettingsValueField`/`Switch`/`Checkbox`、`Tag`、`FailureNotice`；**aux 任务模型在 Plugins→能力进化 设置页配置，不在 Evolution 设置里重做选择器** |
| 插件详情 | “装的是什么、版本/范围？” | 原生插件页标题/描述/版本/来源/图标；`plugins.detail.badge` 仅对 bundle subject 显示安装形态（完整/自动化）；版本从包元数据生成 | 包 `locale/*.json`、`meta.detail`/`icon`、`plugins.detail.badge`/`plugins.bundle.settings`（如确需）；删除 `InstallScopeRow` 与 `FAMILY_VERSION` 硬编码 |

- **删除视图**：旧 Approval（并入待批）、Merge（知识库/洞察动作+待批）、Curator（洞察/总览/设置）、Maintenance/Health（洞察）、Memory 独立页（知识库）、Diagnostics/Params/Replay/Learning Graph（删除/退役）。
- **样式**：删 `styles/tokens.css.ts`（硬编码浅色+`body[data-ds-dark-theme]` fork）、重复 Button/Switch/Pill/Spinner/Notice/Banner/Tabs/Copy；保留 `PageFrame`/布局 CSS 与域组件并改用 `--dsw-alias-*`/CSS Modules/`light-dark()`；原生 `Modal` 传送 `body`，不依赖 scoped `--evo-*`（硬理由）；原生 `Toast` 挂 `shell.overlay` 一处；`window.confirm`/连点两次 arm 改 `Modal`/`RiskConfirmation`。
- **命令**：保留 Host `/evolution`；`commandUi.decorate` 让裸 `/evolution` 打开工作台，带参数走 Host 命令；新动词（实现前冻结）：`review [skills...]`、`curate [run|status|pause|resume]`、`merge scan|pair|approve|reject|undo|status`、`scan [--handoff]`、`skill undo|restore|pin|unpin`、`help|status`；删除 `replay/params/doctor/approvals` 及旧 merge/curator 空转。所有工作台动作有按钮，不强制记命令；`/graph` 删除。
- **i18n**：8 语保留；`LocaleNamespaceMap` 单 namespace；React 只用原生绑定 `t`（slot 注入/`ctx.locale.bind`），删 `makeT/useT/language`；非 React 错误文案保留纯 lookup；`.one` 复数改显式 key；一个目录源生成客户端字典与三包 `locale/*.json`（meta）；删 `param-copy`/参数目录重复表。
- **数据层/transport**：保留 2 条 owner-only exact routes；仅一个 `transport-browser.ts`（可选注入 carrier 优先，否则 global fetch）；删旧 seat 协商/双 transport/启发式错误修补；精简 QueryClient/CursorCache（约 500-700 行，使用原生 `useSyncExternalStore` 或简单订阅；按返回 rev 失效）；无 SSE/推流。
- **设置迁移**：旧 46+2 E3 字段→约 20 字段，完整映射见附录 A；安全项（白名单、确认模式/超时、保护名单、自定义根、预算、威胁豁免（若有））必须等价/更严格导入；旧死字段直接退役并在迁移报告列出；`evolution-approval` 三模式映射：`enabled=false`→前台按 `skillWriteConfirm`；`enabled=true`/`stageForeground=true`→新 `confirm:'ask'` 且前台不暂存（语义变化列附录 B）；待批由统一提案承接；`skillWriteConfirm` 直接映射 `confirm`/`timeoutSeconds`；`mergeApproval` 退役（合并永远提案）；`curator.llmReview`→`curator.llm`；`autoArchive` 默认 false 比旧自动归档更严格，安全。

### 5.11 可观测性、诊断与审计

- 一个只读 `status`/`overview` 查询提供版本、Vault rev/位置、服务/面可用性、工具/命令注册状态、安全模式/迁移状态、aux 任务当前解析模型；诊断/复核/整理/合并制品在 Vault 可查；任务审计含实际 route/耗时/结果；主会话消耗由原生 `tokenMeter`/`agent/request-finish` 度量（插件不重复记录），辅助调用 usage 若提供则记任务审计。
- 删除 `params.view`/`PARAM_CATALOG`/`PARAM_COPY`/`/evolution params`/`doctor` 99 项表/`diagnostics` 大读模型；诊断由总览/设置状态卡+失败提示承接；若保留 `doctor` 只作一键诊断报告别名，不维护参数清单。参数/配置仅配置 schema 一个权威、设置 UI 由原生组件直接渲染。

---

## 6. 清理、保留与重写边界

> 当前行数实测：`domain` 19,648；`client` 8,514；`platform` 4,000；`shared` 2,709；`change` 2,466；`vault` 1,996；`migrate` 1,651；`diagnosis` 1,496；`rows` 1,494；`jobs` 840；`kernel` 641（另顶层入口）。

| 归属 | 处理 | 范围 |
|---|---|---|
| **保留并整理** | Vault 内核与有效纯规则 | `vault/**`（state.db schema v5/事务/对象/提交/锁/outbox）；`change` 中 authorizer/变更原语有效规则（重写接口，不保留旧 façade/PlanHandler）；`shared/{threat,skilldoc,frontmatter,limits,…}`、`diagnosis/{merge-scan,quality,skill-measure}`、`domain` 中纯规则（memory-model、merge citations/archive-ops 有效部分、skills health-model/health-probe/health-signals/consolidate-policy、policy/protection、review analyzers threat/quality/feedback/health/citations、history-changes diff/focus 入口重写）、`platform/{home-paths（修 dbFile）,node-io,skill-provider}`。 |
| **重写** | 应用/任务/平台/客户端主体 | 新 `application/**`、`tasks/**`、`platform/**`（tools、commands、routes、confirm、context、aux、timer）、新 `domain` 纯 reducer/输入；客户端 `client/**`（原生组件/5 视图/原生设置）；package/bundle patch/生成器/契约/门禁/文档；新配置迁移 bin。 |
| **删除** | 旧执行/兼容/低价值表面 | `jobs/**` 整个；`domain/review/{executor,aux-*,auto-delivery,context,model,debt,…}`；`platform/review-aux.ts`、`tool-context.ts`、旧 confirm/ALS；replay/learningGraph/activity 回填；旧 merge/curator 空转/兼容命令与旧 handler；`change/vault-home.ts`、旧 PlanHandler/Intent 兼容；`kernel` 旧端口（仅留仍需纯类型或删）；`migrate/**`、`./migrate*`、`./migrate-e2`（旧 0.69 数据迁移）；`rows/*` 旧行与 `row-kit.ts`；`evolution-approval` 行/页/配置；`client/ui/primitives/**`、`styles/tokens.css.ts`、自绘 settings header/accordion、`InstallScopeRow`、旧 10 页中重复/空转页；`shared/contract` 旧 PARAM_CATALOG/DTO/退役码表；旧测试/守卫/门禁旧码映射/过期台账中与旧结构绑定的部分。 |
| **新增** | 迁移窗口 | 独立 `evolve-migrate-config` bin（0.80 一次性配置迁移，不进 runtime；0.81 可退役）；Vault 打开时幂等状态 upcast；安全模式。 |

**目标预算（实施按域对账，硬上限 2.3 万行 src；超出先重评范围不偷藏复杂度）**：`vault+change+shared` ≤ 4,800；`domain`（纯规则/模型）≤ 5,000；`application+tasks` ≤ 4,500；`platform+rows+入口` ≤ 2,800；`client` ≤ 5,000；合计 ≤ 22,100；客户端 8.5k→≤5k；测试不在此预算（另立集成测试策略）。当前 v1 预算区间 2.0–2.3 万与分域合计对齐。

- **行/包**：12/8 能力行 → 运行时行 `evolution` + UI 根行（all）；host 仅运行时行；aux 偏好行 3 条（两 bundle 都有）。更新 `capabilities.ts`（缩为元数据+行清单）、生成器、all/host `cordis.patch.yml`、`package.json` exports/dsh.bundle/dsh.client、3 包 locale；旧 `./rows/*` 导出删除；门禁/契约锚点按新结构重建（不再维护 12 行清单锚点）。
- **旧数据**：Vault 技能/记忆/历史/已应用提交保留；旧复核/debt/notice 状态重建；旧 pending 提案标 superseded（可见不可应用）；`read_evidence` 索引可重建；旧 events/commits/objects 不删（replay/graph 不读）。旧 0.69 数据通道随迁移器退役（0.79 是最后带迁移器的线；升级文档写明）。
- **旧 profile**：只装 0.4 线；旧行被新 bundle patch 替换；配置不双读（§2.5 迁移/安全模式）。

---

## 7. 备选方案与取舍

| 决策 | 备选 | 取舍 |
|---|---|---|
| 模型任务 | A 子代理+文本 JSON；B 原生受限 preset 子代理；C 一次性 aux 槽位+证据包+strict JSON | A 保留 JobManager/工具循环/探索不确定，只修表面；B 适合探索型，但 preset 服务 base 默认关、额外生命周期，当前任务不需探索；**C 采用**；未来探索型单独设计 B。 |
| 自动维护 | 只读 findings；旧式复核内工具写；两阶段 findings→author | 只读会让“自动进化”退化为评论；工具循环要恢复子代理/执行器；**两阶段采用**：review 只读、author 证据包草稿、确定性校验/策略/授权/autoApply 或提案。质量门不达标则默认 proposals-only（§8）。 |
| 上下文 | 旧 systemPrompt section；自造 pre-step 消息；原生 `systemPrompt.context`；action cards | `systemPrompt.context` 是 0.4 原生动态 runtime-context：平台管 supersession/压缩重试重建/attribution/required；不重建系统提示、不自造消息/source/inbox/surface 扫描。**采用**；其余否。 |
| 模型路由 | 自有配置+ALS；原生 aux 槽位；固定 primary | 原生槽位+原生 Plugins 设置；解决 primary/无会话/缺省回退；**采用**；策略另管。 |
| 状态/读证据 | projection 作权威；Vault 权威+原生事件索引/任务证据包 | 第三方不能追加自定义事件/缓存可滞后；Session 工具结果/任务证据包才是“模型看过什么”的事实；Vault 表仅索引。**Vault 权威+证据事实源分离**。 |
| 存储 | 原生 storage-domain；文件权威+skill-filesystem；Vault | storage 无多表事务/CAS/多进程；文件权威双权威+沙箱不允许+无作者 API；**保留 Vault**，重写其上应用层、删兼容 façade。 |
| 审批 | 自建审批引擎/待批/TTL；approval.request only；userQuestions 通用提问+统一提案 | 自建重复；approval 需 open turn/无超时/后台不可用；approval intent 对非 CUA 无固定卡收益；**通用提问（前台）+ 提案（后台）+ 策略门**。 |
| 后台任务 | ctx.jobs；自建 JobManager；无任务层 | ctx.jobs 非持久/live owner/输出环；自建是 bug 源；任务短时有界；**移除**。 |
| UI/路由/行/配置 | 见 §5.10/§6 | 原生组件/tokens/设置/壳；2 exact routes 瘦适配；1+1 行；单行配置+安全迁移。 |
| 取消自动维护 | 保留 0.79 aux 写入 / 改为只读 / 两阶段 | 两阶段保留能力且消除子代理；A/B 质量门决定 autoApply 默认；**采用**。 |
| 模型策略 | 删掉 vs 保留 | 用户已可感的安全功能（0.79 新增）；保留为模型发起操作的 allowlist 策略；说明范围（用户显式/人工批准不受限），删除旧上下文依赖；**保留**。 |

---

## 8. 实施分期与验收（设计基线）

**Phase 0 — 基线与回退**
冻结平台 tag/工作树；备份 Vault、profile 配置、roots；记录 0.79 行为基线；准备 `evolve-migrate-config` 读取 0.79 配置的样本；评审通过并冻结本设计；回退脚本/演练计划。

**Phase 1 — 原生地基（记忆/技能库/编写/搜索/工作台骨架）**
- 单运行时行+UI 根行+单 `evolution` 配置（含迁移/安全模式）；新 `application/`+统一写管线+Vault 打开 upcast；原生工具（memory/skill_manage 含 inspect/skill_search，presenters/annotations/host）；SkillProvider 0.4 适配；`systemPrompt.context` 三 section；原生客户端壳/5 视图骨架/原生设置/原生 locale/tokens；exact route 瘦客户端；删除 VaultHome/PlanHandler/旧 UI kit/旧行。
- 退出门槛（全绿）：0.4 fresh profile 真机安装加载；记忆/技能 CRUD/历史/撤销/归档/外部编辑/预算/三确认模式/白名单策略门/安全模式；压缩重试与重启上下文正确；无旧行/旧 UI kit；真实 Cordis/Loader/Agent 集成测试；真实模型不参与此阶段（除上下文/工具小样）。

**Phase 2 — 原生智能（复核/自动维护/反馈/整理/合并/洞察/提案）**
- 任务层 + 3 aux 槽位/偏好行（Plugins 设置可见）+ `review`/`maintenance.author`/`merge.author`/`merge.critique`/`curator.nominate`/`condense`；删除 jobs/subagent；两阶段自动维护；复核上下文交付（`lastReviewedSeq/lastDeliveredArtifactId`）；统一提案/确认；整理调度；合并 author→critique→revise；Insights（13 信号/覆盖缺口/发现区/用户评价）；删除旧审批/replay/params/空转命令。
- **质量门（实锤，不通过不默认启用自动写入）**：固定真实模型与固定会话/技能样本，对比旧 0.79 与新方案在 (a) 自动维护内存/技能草稿、(b) 深度复核 findings、(c) 合并作者+审稿、(d) 整理提名/精简：结构合法性 100%、威胁/保护/读证据越权 0、旧可复现有效建议不下降、评审人盲评（有用性/准确性/冗余）不低于旧、延迟/成本在可接受上限内；记录样本量/结果。通过→发布默认 `autoApply=true`、`deliver=true`；不通过→保持 `autoApply=false`（只产提案/发现，人工批准后写）并记录原因，不静默降低质量承诺；后续迭代再评。
- 退出门槛：真实模型全任务成功+各自失败/超时/畸形输出/无路由/策略拒绝负例；提案批准/stale/拒绝；确认 auto/ask/timeout/不可用（web/headless/子代理）；质量门结论落盘；无子代理/JobManager/旧审批/ALS 引用。

**Phase 3 — 收口与发布**
- 删除旧迁移器/残余；重建包元数据/生成器/G05 契约/门禁/文档（features/tools/configuration/README/INSTALL/升级与迁移/破坏清单/回退）；C 端 UI 走查（真实 Chrome：看板/列表/空态/错误/暗色/窄屏/键盘焦点/8 语）；fresh registry 0.4 profile 真机 **web + desktop**（desktop 必测；若环境确实不可用，须用户书面豁免并记录，不默认跳过）+ headless 工具/命令；PTC 模式内工具调用/确认/上下文/重启；升级→写新数据→回退 0.79→读史/再写/恢复配置演练；发布前独立复核。

**验收口径（必须真机/真实模型，不以单测替代）**
- 0.4 宿主：all/host × web/desktop/headless（desktop 必测或用户豁免）；all 2+3 行、host 1+3 行；无 register/attach 失败；无 0.3 代码/依赖；安全模式→迁移→正常工作路径；管理员/普通用户设置路径。
- 任务：每个任务 ≥1 成功 + 各自负例；记录实际 route/usage/耗时/artifact；`prepared.config` 校验通过；质量门。
- 上下文：记忆更新下一 step 生效且 systemPrompt 无变化；压缩/重试重建（含同 step overflow 重试）；重启/恢复/fork/子代理不重复/不泄漏；`runtime-context` source.sections 归因可见；required 在 runtime context 关闭时仍可见（实测）；不向 idle 会话注入。
- 写入：auto/ask/timeout/unavailable；白名单允许/拒绝；pinned/protected/读证据/威胁/预算/后台限制负例；提案批准/stale/拒绝；撤销/恢复/合并回滚；自动维护成功/失败/提案回退。
- 兼容边界：只声明/只运行 0.4.0-rc.1+；0.3 profile 明确拒绝；0.79 Vault 升级不丢技能/记忆/历史；旧 pending 标失效可见；配置迁移映射逐项报告；回退演练结果。

---

## 9. 风险、未决与必须实测

| # | 风险/未验证 | 影响 | 应对/验证 |
|---|---|---|---|
| R1 | `AuxiliaryModel.bindSlot` + 3 偏好行在 all/host × web/desktop 的 Plugins 设置归属/可见性（`page:'bundle'`、`rowId='evolution'`、`LocalizedText` label、缺省/禁用、`primary` 在无会话时） | 用户改不了任务模型，或任务报无路由 | Phase 2 首件事真机验证 Plugins→能力进化 设置与 Models 页；无会话任务用 `agentDefaultModel.currentSelection()`；缺省回退+告警；必要时改 `page:'builtin'` 但需重新验证归属 |
| R2 | `systemPrompt.context` 在真实 0.4 的行为：`required:true` 在 `includeRuntimeContext=false`/`suppressRuntimeContext`/`complete` prompt/preset 下是否仍投影；`runtime-context` 快照更新/清除/压缩重试/子代理与 fork 的 section 归属；提供者求值时机与异常对装配的影响；`order` 是否与内置冲突 | 记忆/提醒不出现、重复、抖动或影响请求 | 真机覆盖普通/minimal/complete/preset、子代理/fork、压缩/重试、重启；provider 纯函数、异常捕获返回空并诊断；固定内容无时间戳；用官方 `renderContextSections` 形状测试；Section 名加插件前缀 |
| R3 | 一次性任务/两阶段（review→author、merge author→critique→revise）的真实模型质量、延迟、成本、上下文上限；证据包有界策略是否足够；质量门样本与盲评设计 | 自动维护/合并质量下降或无提案 | §8 质量门；逐技能拆分/汇总；证据超限显式拒绝；先 `autoApply=false`/proposal 再按门开启；探索型需求另立设计 |
| R4 | `userQuestions.ask` 通用提问在 web/desktop/headless/子代理/无 UI/取消/超时的实际返回与等待（`agent` 必须传 `exec.agent`）；`answer` 解析（options/custom/多选异常）；工具不声明 timeoutMs 与 base timeout-policy 的交互 | 确认卡住/误放行/误拒 | 适配器不传 intent，单题两选项+detail；`agent: exec.agent` 必填；缺失/NO_PROVIDER/DELEGATED_CALLER/服务缺失→UNAVAILABLE 不写；timeout 仅 timeout 模式；ask 不传 timeoutMs；工具不声明 timeoutMs；真机四端覆盖与取消/超时/自定义答案 |
| R5 | 模型策略对自动维护 author/curator/condense 实际 route 的判定与 `extract` 第二步 actor 归属；用户显式命令/人工批准不受限；空名单 | 误拦/漏拦/越权 | route 统一在 TaskRunner/authorizer 记录后判定；pre-execute deny（非 guard）；authorizer 重验；测试矩阵（模型工具/用户命令/工作台批准/自动任务） |
| R6 | 多进程同 home（web+desktop/多 profile）后台 tick/自动维护重复、提案竞态 | 重复模型调用/提案冲突 | 自动复核按持有 live session 的进程；curator tick home 锁互斥；提交 CAS；提案去重按 base+来源；双进程真机验证 |
| R7 | 配置迁移与安全模式：能否读到 0.79 旧配置（profile 文件/备份）；映射遗漏/无法解析；安全模式误锁或误放行；用户未迁移的体验 | 旧白名单/确认/保护丢失或无法使用 | 迁移工具读升级前 profile/备份并逐项报告；无法映射→安全模式保持+显式提示；默认安全模式禁模型写/自动任务；真机 0.79 profile 升级演练（含仅旧配置/无配置/自定义 roots/白名单开启）；旧纯数据 roots 保留 |
| R8 | Vault 打开 upcast：旧 pending 提案/旧 review 状态/meta/事件兼容；回退 0.79 读取新数据 | 旧提案丢失感/旧版崩溃 | upcast 幂等事务+审计；旧 pending 保留原文标 superseded 可见；不删旧 events/commits；回退演练（§2.5）；若不兼容则明确“回退需恢复备份”并入发布证据 |
| R9 | 单运行时行合并：单 surface 注册失败是否隔离；配置变更/loader 重载是否影响 Vault/在飞任务/定时器；aux 行/插件详情/权限；单行配置与原生 configForms 嵌套/volatile 兼容 | 一个错误拖垮全插件或配置不生效 | surface 独立 child scope+诊断；配置实时/volatile 或可重载幂等；真机配置变更/重载/禁用再启用；all/host 两形态 |
| R10 | 重写 VaultHome/旧 domain 到新应用层可能引入回归（读证据、保护矩阵、合并/抽取、预算、reconcile、历史/回滚） | 数据丢失/越权/历史坏 | Phase 0 冻结不变量+负例；纯规则先搬测试；真实模型/真机负例；备份+回退；逐条对账旧行为；评审签发 |
| R11 | 原生 UI 组件/`code.viewer`/`DiffBlock`/`SettingsForm`/`plugins.detail.badge` 在外部 bundle 的可用性/样式；5 视图信息损失（发现区/健康覆盖/安装形态）；窄屏/暗色/8 语/键盘；原生 Modal portal 不继承 scoped 变量 | 体验回退或不可用 | 原生组件+少量域组件；保留 13 probe 覆盖/缺口展示与发现区；真实浏览器/暗色/窄屏/8 语/键盘走查；删除自有 tokens；发布前 C 端审美复核 |
| R12 | 新增依赖（`@deepseek-ai/dsh-auxiliary-model`/`dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公开类型、`zod`）与平台线/发布依赖锁定；`prepare-release`/G05/契约锚点/生成物重建 | 安装失败/版本错配/门禁误报 | 依赖锁到 0.4.0-rc.1；只用公开导出；G05/发布脚本按新平台线重建；fresh registry profile 验证；不再维护旧行清单锚点 |
| R13 | 旧 0.69 数据迁移器退役、replay/学习图/params/独立页/空转命令删除影响少数用户；旧数据仍留 Vault 不可见 | 用户可感能力减少/困惑 | 附录 B 破坏清单+替代入口（会话原生历史、设置、洞察/知识库）；退役前在 0.79 发布说明提醒；旧审计数据不删；不做等价承诺（replay 不冒充原生会话 UI） |
| R14 | 质量门未通过时默认 autoApply=false 改变旧自动写行为；旧 `reviewMode=inject` 删除后主对话不再被注入复核提示 | 用户感知自动进化变少 | 显式记录为破坏性变化；自动维护两阶段+autoApply 保留能力；提醒在下一轮 runtime-context；附录 B 对照；质量门通过后再默认开启 |
| R15 | 证据包/作者任务读证据：`skill_manage inspect` 返回正文+support 可能很大；作者任务证据包与当前 base 变化时 CAS/失效；reviewer→author 证据不转借 | 超限/陈旧/越权 | 证据上限+超限拒绝；author 证据包绑定 base 哈希并在写时重验；后台 authorizer 复验；测试旧 base/并发 |

---

## 附录 A：功能与配置 keep / map / retire

> 旧 46+2 E3 字段与设置卡（`docs/configuration.md:230-302`）→ 新 `evolution` 单行约 20 字段。未列旧字段一并不再读取（一次性迁移报告列出）。

| 旧组/能力 | 保留/新位置 | 映射/退役说明 |
|---|---|---|
| 审批 `evolution-approval`：`enabled`、`stageForeground`、`pendingTtlMs`、`approvalConfirm` | `skills.confirm`（auto/ask/timeout）+ `confirmTimeoutSeconds`；后台统一提案 | **不提供旧 pending 前台暂存/TTL**；`enabled=false` 且 `stageForeground` 忽略；`enabled=true` 且 `stageForeground=true` → `confirm:'ask'`（前台一直等，语义变化列附录 B）；`pendingTtlMs` 退役（提案不自动过期）；`approvalConfirm`→原生 `Modal/RiskConfirmation`（批准工作台提案时确认） |
| 写入确认 `skillWriteConfirm`/`TimeoutSeconds` | `skills.confirm`/`confirmTimeoutSeconds` | 等价映射（默认 auto/120）；ask 不可用从“放行+警告”改为“拒绝写入”（更严格）；timeout 用原生 `timeoutMs` |
| 写入上限：`skillContentChars`、`maxSkillFileBytes`、`maxSkillNameLength`、`maxDescriptionLength`、`descriptionStrict`、`strictCrossSource`、`citationPolicy`、`supportFileCharPolicy`、`skillWriteSummaryChars` | 内部常量（100,000 chars / 1 MiB / 64 / 1024 / 严格默认等按旧默认冻结于域常量/文档） | 退役为配置项（不再逐用户可调）；行为默认保持（`descriptionStrict=false`、`supportFileCharPolicy=report` 等）；若质量门/用户需求证明需调再接回 |
| 记忆：`memoryTokens`/`userTokens`、`memoryChars`/`userChars`、`entryPreviewChars`、`addDatePrefix`、`maxConsolidationFailures`、`provider` | `memory.budgetTokens`/`userBudgetTokens`、`memory.addDatePrefix`、`memory.root` | token 预算保留；chars 双模式/`provider`/旧别名退役（统一 token 估算）；`entryPreviewChars` 内部 200；`maxConsolidationFailures` 旧死字段退役 |
| 复核：`reviewEnabled`、`reviewMode`（inject/aux）、`reviewSkillInterval`/`reviewMemoryInterval`、`skillReviewTrigger`/`CompletionMinToolCalls`、`reviewTimeoutMs`/`reviewMaxRounds`/`reviewMaxToolCalls`、`substantiveMin*`、`reviewNotice`、`reviewWakeInject` | `review.enabled/auto/autoApply/deliver`；阈值/间隔/超时/重试内部常量 | `reviewMode`/通知/wake 退役：单一引擎；自动维护两阶段 + autoApply；`inject` 模式退役（不再注入主对话提示）；`reviewNotice=errors/completed/all/off`→`deliver` 布尔（只投未自动应用/需注意项；默认 true）；阈值常量表（skill/memory 10、substantive 3/200/500、completion 20、timeout 300s、一次修复重试/作者最多 2 次）；不设 maxRounds/toolCalls（无工具循环） |
| 威胁：`review.analyzers.threat.*`、`evolution-threat.*` 别名、`review.analyzers.feedback.*`、`review.analyzers.{learningGraph,replay}.enabled`、`review.activity.enabled` | 威胁/反馈/质量/健康/引用确定性分析器始终启用（内部常量）；不暴露开关/别名 | 威胁不可关（安全；豁免标签若有部署需求走内部/迁移报告）；feedback 阈值 -0.25 内部常量；learningGraph/replay/activity 退役；旧别名不读 |
| 模型白名单：`review.modelWhitelistMode`/`modelWhitelist` | `modelPolicy.mode`/`allowed` | 等价映射；语义收窄/明确为“模型发起的写入与自动任务”，用户显式命令/人工批准不受限；空名单+allowlist 全拒；迁移必须保留旧值（安全模式兜底） |
| 整理：`curator.enabled`、`curatorIntervalHours`、`staleAfterDays`、`archiveAfterDays`、`minIdleHours`、`minIdleFailOpen`、`llmReview`、`curatorReviewMaxTokens`、`curatorReviewTimeoutMs`、`healthSoftBodyTokens`、`healthSoftBodyChars`、`healthStampDensityPerKb`、`healthChurnMinPatches`、`protectedSkillNames`/`referencedSkillNames` | `curator.enabled`、`curator.intervalHours`（=旧 `curatorIntervalHours`，默认 168）、`curator.llm`（=旧 `llmReview` 但真实可用）、`curator.autoArchive`（默认 false）；保护名单→`skills.protectedNames`；其余阈值/预算/空闲门内部常量（30/90/2h/…）；`referencedSkillNames` 退出（改 pin/引用规则内部） | `llmReview` 旧默认 false 且 NEEDS_LIVE_SESSION；新 `curator.llm` 默认 false（安全），开启后原生可用；`autoArchive` 旧自动归档开启→新默认 false（更严格），需用户在迁移/设置显式开启；健康阈值内部常量；`protectedSkillNames` 必须等价导入 `skills.protectedNames` |
| 合并：`mergeApproval`、`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes`、`mergePairTimeoutMinutes` | 无用户配置；合并永远提案；pair/critique 超时/预算内部常量（约 15 分钟/按 stage） | 全部退役为配置；合并行为更严格（永远待批），无需迁移开关 |
| 维护：`maintainCooldownMs`、`maintainTimeoutMs`、`maintainHandoffOnSettle` | 冷却/超时内部常量；handoff 仅显式；无自动注入 | `maintainHandoffOnSettle` 退役；`/evolution scan --handoff` 或工作台“交给模型”触发 §4 handoff |
| 搜索：`skill-search.searchEnabled`/`mode` | `skills.search` surface | `mode`（旧发现域 off）退役；`searchEnabled` 映射 surface |
| 技能库：`skills.catalog.enabled`、`skills.usage.enabled`、`skills.usage.sessionScoped`、`skills.root`、`skills.protectedSkillNames` | `skills.skillProvider` surface、`skills.root`、`skills.protectedNames`；usage 始终记录（内部/session 归属规则） | `usage.enabled/sessionScoped` 退役为内部策略（按会话/系统归属）；catalog 映射 provider；根/保护名单等价导入 |
| 记忆工具：`memory.modelTool`、`memory.root` | `skills.modelTools` surface（统一控制 memory/skill_manage/skill_search）、`memory.root` | host 形态默认 modelTools=false；all=true；根保留 |
| 运行时/UI：`runtime.commands.enabled`、`ui.mergePanel.enabled` | `surfaces.commands`；UI 面板开关退役 | mergePanel 退役（知识库/洞察/待批统一入口） |
| **健康 13 信号** | **全部保留**在 `InsightService`（确定性） | `dedup_group`、`prefix_cluster`、`usage_observed`（三态）、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`；另保留扫描覆盖/缺口字段与 verdict 五态（healthy/warn/needs-restructure/error/unreadable）；不完整不得 healthy |
| **旧工作台 10 页/7 卡** | 5 视图 + 1 原生设置分区 | Overview/Library/Insights/Proposals/Settings；Approval→Proposals；Merge→Library/Insights 动作+Proposals；Curator→Insights/Settings；Maintenance/Health→Insights；Memory→Library；Diagnostics/Params→设置状态卡；Replay/Learning Graph→退役 |
| **旧命令/功能** | 新 `/evolution` 动词 + 工作台 | 保留：review、curate(run/status/pause/resume)、merge(scan/candidates/pair/approve/reject/undo/status)、scan(--handoff)、skill(undo/restore/pin/unpin)、status/help；退役：replay、graph、params、doctor、approvals、skills health（→Insights/scan）、maintain status/report/cancel、merge runs/skipped/reconcile/resume/doctor/report/cancel/discard（提案取消/拒绝由待批/merge 命令承载）、curator scope/restore/consolidate/suppress/unsuppress/runs 等；旧 `skill_manage` 只读 review/list 退役，inspect 保留 |
| **旧工具** | memory / skill_manage(12 actions) / skill_search | `merge_stage`/`maintenance_probe` 已退役；不再新增工具；原生 `skill` 工具由平台提供 |
| **旧安装/元数据** | 原生插件详情 + `plugins.detail.badge`（安装形态） | 删除 `InstallScopeRow`/`FAMILY_VERSION=0.78.0` 及旧测试断言；版本由包元数据生成；all/host 形态由 badge/已安装包列表呈现 |
| **迁移** | `evolve-migrate-config`（迁移窗口）+ Vault upcast | 旧 `evolve-migrate`/`migrate-e2` 0.69 数据迁移器退役（0.79 最后带） |

## 附录 B：破坏性变化对照（旧 0.79 → 新 0.80 目标）

| 面 | 旧 0.79 | 新 0.80 | 影响/迁移/替代 | 回退 |
|---|---|---|---|---|
| 平台线/安装 | 支持 0.3.0-rc.5；12/8 行 | 只支持 0.4.0-rc.1+；2/1 行 + 3 aux 行 | 旧平台拒绝安装；旧 profile 需升级配置；原生插件详情显示形态 | 重装 0.79（需备份/回退演练） |
| 配置 | 7 行卡、46+2 字段、旧 namespace 别名 | 单 `evolution` 行约 20 字段、不双读 | 运行 `evolve-migrate-config` 或安全模式下显式设置；设置重置不静默放宽安全项；映射/退役见附录 A | 恢复旧 profile 配置备份 |
| 自动复核 | `inject`/`aux` 双模式；aux 工具循环可写 memory/skill | 单一 `review` 只读 findings + `maintenance.author` 两阶段；`autoApply` 决定自动写/提案；无 `inject` 模式/无 wake 通知 | 自动维护保留但更受控；主对话不再被注入复核提示；提醒改 runtime-context 下一轮；质量门决定 autoApply 默认；`reviewMode/reviewNotice/reviewWakeInject` 退役 | 配置/代码回退；新数据兼容见 R8 |
| 自动维护写入 | 后台 aux 复核可直接写（受白名单/approval） | 两阶段+策略+authorizer；默认 autoApply=true 仅在质量门通过后；失败/关闭→提案 | 语义变化+质量门；默认行为以发布证据为准；提案在待批 | 同上 |
| 审批/确认 | `evolution-approval` 暂存/TTL/审批页；`skillWriteConfirm`；ask 无 prompt 时放行 | 前台原生提问（auto/ask/timeout；不可用拒绝）；后台统一提案；无 TTL/独立审批引擎 | 设置映射；旧 pending 标失效；`approval` ask 语义更严格 | 备份恢复 |
| 合并 | 后台 `merge.author` + 可选 AuxModel 二审；mergeApproval 开关 | author→critique→最多一次修订→提案；永远待批 | 质量阶段显式；旧 merge 配置/空转命令退役 | 同上 |
| 整理 | 60s tick、`llmReview` 默认 false/NEEDS_LIVE_SESSION、LLM 可自动归档/合并 | 原生 tick+`intervalHours`；`curator.llm` 原生可用；LLM 只提名/提案；autoArchive 默认 false 仅确定性低风险 | 需显式开启自动归档；旧 12 字段映射见附录 A | 同上 |
| 记忆 | DB 权威+文件投影；systemPrompt section 注入；chars/token 双模式 | 同权威/投影；`systemPrompt.context` runtime-context 注入；单一 token 预算 | 系统提示不再含记忆文本；上下文进 runtime-context；预算设置迁移 | 同上 |
| 技能/工具 | 14 个 skill_manage action（含 review/list/inspect）；12 行；`skill-health` 行 | 12 个（保留 inspect，删 review/list）；2 行；健康并入 Insights | 模型侧读走原生 `skill`+inspect；旧只读动作退役；旧参数/健康独立页退役 | 同上 |
| 回放/学习图 | `/evolution replay`、`/graph`、learningGraph/replay/activity 分析器 | 退役；旧数据留 Vault 审计不读 | 不承诺等价替代；会话历史用原生会话 UI；关系/候选看 Insights | 不适用 |
| 参数/诊断/doctor | 99 项目录、params 页/命令、doctor、diagnostics 大视图 | 删除；设置由 schema+原生表单；状态卡+失败提示；`doctor` 至多别名 | 旧参数查询不可用；设置标签/说明由 schema/i18n 生成 | 不适用 |
| 命令/页面 | 25+ 子命令、10 页 | 精简动词、5 视图 | 见 §5.10/附录 A；工作台动作替代 | 不适用 |
| 迁移器 | 0.69→E2 迁移 CLI（0.79 最后带） | 退役；仅一次性配置迁移 `evolve-migrate-config` | 0.69 用户需先用 0.79 迁移；升级说明写明 | 不适用 |
| 模型反馈 | 仅 `skill_manage feedback` | 保留 + 原生 message feedback 独立可撤销信号（不入质量分） | 新信号展示在 Insights；不改变质量/整理评分口径（除显式模型反馈） | — |
