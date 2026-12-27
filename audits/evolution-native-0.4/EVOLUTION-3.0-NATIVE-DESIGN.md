# Evolution 原生 DSH 0.4 架构设计（v4 · Agentic 修订后经 Round 2 复核）

- 状态：**v4**（2026-12-27）。v1 三透镜评审→v2；用户明确“2026 年大模型直接多轮调用工具效果最好，结构化输出/固定工作流已过时”→v3 Agent Worker 全面替换结构化任务；Round 2 协议/架构/产品三透镜复核→v4 修订（Worker 会话登记、工具面/模式、提案草稿语义、分页读证据、安全默认、回执/投递、回退与质量门）。本文件只做设计，不含实现代码；v4 待实现前验证。
- 目标平台：`dsh-v0.4.0-rc.1`，tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码树 `D:\dsh\_lab\dsh-040-rc1-source`。**本发布 platform line 精确 `0.4.0-rc.1`**（`engines.dsh` 精确匹配、G05 锚点同线；不写 `0.4.0-rc.1+` 范围；后续 0.4.x 按平台线升级流程再升）。
- 插件现状：`@lmzhen/dsh-evolution*` 0.79.0，platform line `0.3.0-rc.5`，仓库 `D:\dsh\dsh-evolution-1.0`。
- 证据记号：`[P]` = 0.4.0-rc.1 源码树（路径相对 `[P]/packages`）；`[E]` = 插件源码（路径相对 `[E]/packages/evolution/src`）；`[A]` = 插件 `audits/`。
- 历史：评审 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)（v1→v2）、[REVIEW-ROUND-2.md](REVIEW-ROUND-2.md)（v3→v4）；存档 v1/v2/v3 同名 `.v1.md/.v2.md/.v3.md`。

---

## 0. 结论摘要

**Evolution 3.0 是 DSH 0.4 原生能力上的「知识库 + 演化治理」插件；所有需要模型智慧的演化工作，都交给原生 Agent 循环里的大模型，通过多轮工具调用自主完成。**

1. **模型执行 = 原生多轮工具调用 Agent Worker**：每次演化任务用 `ctx.agents.create` 起一个原生 Agent，`setup(agentCtx)` 在 Agent scope 注册 Evolution 自有工具与角色提示，用 `tools.restrict({allow: []})` 隐藏全部 inherited 工具（Worker 全部工具自有、无 bash/fs/web/subagent/PTC/ask）；`agent.followup` 发自然语言任务，平台原生 loop 多轮工具调用，`turn/end` 后取收尾 assistant 文本作为自由报告（不解析 JSON）。工具校验失败/`READ_REQUIRED` 等作为工具结果返回，模型下一轮自行修正；真正写入经工具走统一写管线/校验/授权。
2. **这不是“把结构化输出换个壳”**：没有 TaskRunner、证据包、终稿 JSON/Zod schema、修复重试协议、固定两阶段/固定审稿流水线。工具参数/结果是原生工具协议（模型可调用的动作与错误反馈）；模型自主决定读多少、改什么、多少轮、何时停；最终回复是自然语言报告。
3. **Worker 是受登记的普通原生 Session，不是主会话**：Vault 持久登记 `workerSessionId`（WorkerRun 回执），`isMainSession` 统一排除 Worker/subagent/side 等非主会话；ReviewCoordinator 不统计 Worker 自己的工具轮（避免自触发循环），review/handoff 上下文只投主会话；Worker 执行 trace 是原生 Session（可标题/链接/归档），Vault 存报告+回执+sessionId；不把 trace 复制成自建结构。
4. **自动复核/自动维护**：自动触发维护 Worker；`review.autoApply=false`（**质量门通过前的默认**）→ 只读+提案；质量门通过后默认 `autoApply=true`，自动 Worker 直接提交**低风险白名单**：memory add/replace/remove、新建技能（create）、feedback；既有技能 update/patch/write_file 仅当用户显式 `review.autoEditExisting=true` 才直写，否则提案；remove_file/restructure/delete/pin-unpin/extract/merge/archive 一律提案或用户操作。**既有技能正文改写默认走提案**。每次运行有 Vault `WorkerRun` 回执（commits/proposals/report/outcome），工作台可**一键撤销整次 run**（逐笔 undo，冲突时部分撤销并说明）；自动全部成功也留回执/总览提示，但不向主上下文投模型原文。
5. **合并/整理/精简/深度复核**都是 Worker 多轮工具对话：合并 Worker 读材料、写合并稿、调 `merge_propose`（确定性校验失败作为工具错误回模型修正）；合并永远待批提案、无固定审稿阶段。整理：确定性调度器 `CuratorScheduler` 负责候选与（仅 `autoArchive=true` 时）低风险自动归档（**不经 Worker/模型**）；`curator.llm` 开启的整理 Worker 只读+提议（`curator_archive` 永提案、`merge_propose`、`skill_propose`），不直写。深度复核/精简 Worker 只读+提案。所有提案按 `(workerSessionId, kind, target)` 去重/覆盖同 Worker 的旧 pending，避免“多文件写多次→批一个其余 stale”；提案模式写整目标用 `skill_propose`（完整 content+files 一次提交）。
6. **读证据 = 本会话原生工具结果 + 完整读取**：`skill_manage inspect` 分页（manifest/文件页，页大小低于 base spill 阈值）供模型多轮读完整文件；只有**完整重建某文件**（页覆盖全部字节且 sha 匹配）才记读证据；spill 预览/半页不算。写成功返回 `rev+sha256` 并记**同 actor 会话 write-observed 证据**（支持 auto Worker 读→写→再写）；`merge_propose`/`curator_archive`/`skill_propose update/delete` 需完整读证据否则 `READ_REQUIRED`；Vault `read_evidence` 仅可重建索引。
7. **模型可见上下文 = 原生 `systemPrompt.context()` 动态 runtime-context**：`evolution-memory`（记忆渲染）；`evolution-review` 只投**固定事实模板**（runId、outcome、已提交/待批计数与 id、是否需要查看工作台；**不投模型自由文本**，避免提示注入/噪声）；`evolution-handoff`（仅显式）。no-op 不投递，自动全成功无提案不投递；工作台/总览显示全部报告/回执/提案；`lastDeliveredArtifactId` 在模型实际使用（快照后出现 assistant/message）后标记。不写 systemPrompt 记忆 section、不手造 pre-step 消息/source/surface 恢复/inbox。
8. **审批/策略**：前台主 Agent 写入按 `skills.confirm` 原生通用提问（auto/ask 一直等/timeout 原生超时；不可用/子代理不写）；Worker 永不向用户提问。`modelPolicy` 只约束模型发起的操作：自动触发 Worker 的解析路由必须在名单内，否则**整次跳过**（不转提案、不换模型；总览/设置显示跳过原因）；手动用户命令/工作台动作的 Worker 允许（只读+提案）；任何自动直写提交再由 authorizer 按实际 Worker 路由复核；空名单+allowlist 全拒；`review.autoApply=false` 仍属自动触发，路由门照常。确定性 `autoArchive` 是用户显式开启的规则，不是模型发起；用户显式命令/人工批准不受限。旧 `evolution-approval.enabled=true` 迁移为 `skills.confirm='ask'` + `review.autoApply=false` + `autoEditExisting=false`（后台不再直写）。
9. **Vault/结构/UI/迁移**：Vault（`<DSH_HOME>/evolution/state.db` v5）唯一权威；`skills.root`/`memory.root`/保护名单保留；物化文件投影。UI 用原生外壳/`ui-primitives`/`--dsw-*`/`SettingsForm`/`Toast`/`code.viewer`/`DiffBlock`/原生 `locale`；5 视图；12/8 能力行→1 运行时行+1 UI 根行（+3 aux 偏好行）；单 `evolution` 配置约 20 字段（46+2→附录 A）；安全模式+一次性配置迁移；Vault 打开幂等 upcast（旧 pending 标失效可见）；旧 0.69 迁移器退役；**回退=整套降级**（宿主 0.4→0.3.0-rc.5 + 插件 0.80→0.79 + 配置恢复；实测 Vault 读取，否则恢复备份）。
10. **只在长生命周期宿主自动运行**：Web/desktop 等长生命周期宿主启用自动复核/自动维护/整理自动 tick；headless/one-shot 默认禁用自动后台 Worker（headless 自身 agent 结束后进程即退出，不等 detached Worker），手动 `/evolution …` 命令在命令调用内启动并**等待 Worker 完成**后再返回，因此 headless 手动可用。只支持 0.4 新体系、破坏性大版本；不做 rc.5 双线/旧配置双读/旧命令别名；删除 replay、学习图、params/doctor/独立健康/维护/诊断页、空转命令、旧审批、旧 UI 设计系统、旧 `VaultHome`/`PlanHandler`；源码目标约 2.0–2.3 万行（现约 4.5 万）。

### 目标不变量

| # | 不变量 |
|---|---|
| I1 | **单一权威**：知识/历史/提案/报告/回执/审计在 Vault；会话消息/工具事件/动态上下文/Worker trace 在平台 Session；读证据事实源是完整原生工具结果（分页重建）或写后 write-observed；Vault `read_evidence` 仅可重建索引。不双写、不把平台缓存当权威。 |
| I2 | **单一写管线**：前台工具、Worker 工具、命令、提案批准、恢复、确定性 autoArchive、合并全部走 `validate → authorize → commit → project`；提案只是延迟输入。 |
| I3 | **单一规则实现**：预算、保护、威胁、读证据、名称/frontmatter、合并/整理规则、质量/健康评分各一份纯实现；入口只传上下文；Worker/工具不重复规则。 |
| I4 | **模型/IO 在事务外**：Agent 循环、LLM、文件物化、外部同步不持数据库锁；写前按 base/CAS 重验；失败可重试且不产生“已写无历史”。 |
| I5 | **模型自主、规则兜底**：模型自主多轮工具调用与行动；确定性规则/授权/校验在工具/authorizer 强制，错误回模型供自纠；不固定决策路径、不要终稿 JSON；不把模型原文注入主上下文。 |
| I6 | **失败显式、可预期**：超时/取消/工具校验失败/无路由/确认不可用都有 typed 结果；不静默放行/伪造成功。自动 Worker 多轮增量提交非原子：回执列 commits/proposals/outcome，支持一键撤销整次 run（逐笔、冲突部分撤销），不宣称整体原子回滚；超时/取消不回滚已提交项。 |
| I7 | **只用平台公开扩展点**：不依赖 `appendPluginRecord`、私有 Cordis 键、内部路径 import、实验包作为运行依赖；对平台接触集中在 `platform/` 与 `worker/`。 |
| I8 | **上下文可审计、可恢复**：模型可见演化上下文全部是平台 runtime-context 快照的有名 sections；内容稳定不抖动；review 只投 Vault 事实模板；不手造 runtime-context 消息/source、不扫 surface。 |
| I9 | **生命周期单一 owner**：Worker AgentHandle、监听、定时器、AbortController、模型流由插件 Fiber/effect 释放；后台不持久化“running”假状态；跨进程后台 tick home 锁互斥；Worker 回执/报告是完成事实而非租约；自动 Worker 标题/归档按原生能力。 |
| I10 | **删优先于兼容**：旧路径不是要保的功能就删除；旧名不加别名/双读/死开关；保留配置必须有真实消费者与用户可感差异；安全项迁移必须等价或更严格、显式迁移。 |

---

## 1. 平台侧事实（0.4.0-rc.1）

| 平台机制 | 事实（证据） | 架构后果 |
|---|---|---|
| **Agent 循环 / `ctx.agents.create` / scoped 工具** | `agents.create({agentOptions,setup,meta,signal})` 创建空 Session 的 AgentHandle；`setup(agentCtx, agent)` 在发布前装配（`[P]/core/agent-loop/src/index.ts:360-395`、`[P]/core/agent/src/index.ts:79-142,374-392`）；平台示例在 `setup(agentCtx)` 里挂预设/限制工具（`[P]/experimental/im/src/hosting.ts:94-98`）或在 scoped ctx 上 `scoped.tools.register`（`[P]/experimental/im/src/tools.ts:184-200,268`）；`agent.followup(userMessage)` 驱动原生多轮循环；`turn/end{turn,reason}`、`assistant/message` 事件（`[P]/core/session/src/types.ts:290-300,342-350`）；`handle.dispose()` 取消、等待 loop 落定、注销、关闭 writer（`[P]/core/agent-loop/src/index.ts:248-300`）。`ctx.agents.create` 的 `signal` 只取消获取/装配，运行期取消靠 `dispose()`（`[P]/core/agent/src/index.ts:74-76`）。`AgentOptions{provider,model,reasoningEffort?,maxTokens?}`；**`maxTokens` 是每次请求上限**，不是 Worker 总预算（`[P]/core/agent/src/runtime-types.ts:31-45`）。 | **核心采用**：WorkerRunner 用 `agents.create` + setup scoped 工具 + `tools.restrict({allow: []})` + `followup` + 原生 loop + `turn/end` 收尾 + `dispose`；角色/任务提示自然语言；报告=收尾 assistant 文本（不是“最后一条非空”），`maxTokens` 每请求、总资源用超时/并发控制。 |
| **`tools.restrict` / 工具可见性** | `restrict({allow?,deny?})` 只作用于调用 scope：`allow` 过滤 inherited（`allow` 名字必须 inherited 存在；own scoped registrations 不受限制；不能含 `run_code`；空 `allow:[]` 使 inherited 为空、合法），例见 `[P]/core/tools/src/index.ts:255-290,312`、`[P]/experimental/im/src/hosting.ts:94-98`。**Web 顶层禁用 `tool-skill`/`compaction-basic`/`skill-filesystem`，只在 preset 挂载；`agents.create` 不自动挂 preset**（`[P]/bundle/web-app/cordis.patch.yml:651-680`、`presets/standard.patch.yml:44,78`、`api/session-controller/src/agent.ts:263-275`）；PTC 仅 run_code（`presets/ptc.patch.yml:115-116`）。base/headless 顶层有 tool-skill、compaction（`[P]/bundle/base/cordis.patch.yml:355,397,573`）。 | Worker **不挂 preset、不用平台 `skill`/PTC**：所有 inherited 工具（web 的、base 的）一律 `allow: []` 隐藏；Worker 全部工具由 agentCtx 自有 scoped 注册（不受 restrict）。`allow:['skill']` 在 Web 会抛 unknown 的教训不再出现；Worker 用自有 `skill_manage inspect` 分页读技能（不依赖平台 `skill` catalog）。Web Worker 无 compaction（顶层关闭）；工具输出分页/窗口+超时约束上下文（R1/R3）。 |
| **AuxiliaryModel 槽位** | `bindSlot(ctx,{id,label,defaultModel,defaultEffort,notice?},page?)`；`label:LocalizedText`；`defaultModel` 仅 `'primary'|'auxiliary'`、`defaultEffort` 仅 `'lowest'|'inherit'`；`page='bundle'`→`rowId=声明行 entry id`；偏好行 `auxiliary-model-<task>`；任务控件只在 **Plugins** 设置（`page='bundle'` 且 rowId 匹配；`Models` 页只显示共享 auxiliary；`builtin` 为独立 Plugins 条目）（`[P]/llm/auxiliary-model/src/index.ts:132-165`、`src/types.ts:15-25`、`src/slot.ts:20-46`、`[P]/client/ui-settings-models/src/client/PluginModels.tsx:25-51,81-106`、`ModelsSection.tsx:765`）。`resolve()` 返回 `{route:{provider,model}, requestedEffort?, configure}`；`configure` 才按 provider reasoning 能力校验/选 effort；`primary` 需调用者给出、不带 effort；`inherit` 仅 `source='auxiliary'` 时继承共享 effort（`src/index.ts:46-90,220-245`）。槽位是偏好不是授权。 | 三个角色槽 `evolution-review`（维护/复核）、`evolution-author`（合并/精简）、`evolution-curator`（整理）；`page:'bundle'`、`rowId='evolution'`、偏好行 `auxiliary-model-evolution-*`；all/host patch 各 3 行，加 `@deepseek-ai/dsh-auxiliary-model` 依赖；入口 Plugins→能力进化→设置。Worker 把 `route.provider/model` + `requestedEffort` 映射到 `agentOptions`（`configure` 不适用于 AgentOptions）；`requestedEffort` 未设时用适配器默认 effort（本设计三槽 `defaultEffort:'inherit'`，行配置省略 effort）；若用户显式设了不被模型支持的 effort，由请求准备/适配器报错（Worker outcome error，不静默换）；实际 route/effort 记审计。`primary`：有目标会话用会话当前路由，无则 `agentDefaultModel.currentSelection()`，都无 `MODEL_ROUTE_UNAVAILABLE`。 |
| **`prepareCall/stream` + 一次性 JSON** | `prepared.stream` 必须展开 `prepared.config`；平台 `auto-review` 用一次性 JSON 做逐工具授权（`[P]/experimental/auto-review/src/index.ts:619-699`、`[P]/llm/llm/src/index.ts:1002-1011`）。 | **不作为 Evolution 模型任务模板**：auto-review 是窄场景逐调用授权；2026 模型在多轮工具调用上更好；Worker 用原生 Agent loop，终稿自由文本；不写 TaskRunner/严格 JSON 解析。 |
| **子代理 / Agent Team / jobs** | `startActivation` 无 per-start 工具收窄、需 live parent、`agentPreset` 依赖 preset 服务（base 默认关闭）；`agentTeams` 只是共享任务板；`ctx.jobs` 进程内不持久、需 live owner/controller、只有字节环/字符串结果（`[P]/subagent/subagent/src/index.ts:229-272,631-637`、`[P]/team/agent-team/src/index.ts:91-163`、`[P]/jobs/jobs-local/README.md:32,142`）。 | 不采用：`ctx.agents.create` + agentCtx 工具有完整 scope 控制、无需 preset/父 Agent/live owner；Worker trace 是原生 Session；不建 JobManager/RunStore 租约（Vault 只存最终 WorkerRun 回执，不是 running 账本）。 |
| **Session 动态上下文** | `systemPrompt.context(PromptContext)` 原生动态上下文；`renderContextSections/joinContextSections`→runtime-context 快照 `sections[{name,text}]`；agent-loop `RuntimeContextProjection` 写 durable `user/message`（source.kind=`runtime-context`, form=`snapshot`, supersedes）；同 step overflow 重试重新 `refreshContext`+`project`；`required:true` 在 optional 关闭时保留；`suppressRuntimeContext` 屏蔽 optional（`[P]/core/system-prompt/src/index.ts:113-125,378-412,626-635,686-714`、`[P]/core/agent-loop/src/agent.ts:438-463`、`runtime-context.ts:1-110`）。 | 沿用：记忆/复核提醒/维护交接三个 `PromptContext`（required、稳定内容）；**review section 是 Vault 事实模板（runId/outcome/计数/id），不是模型报告原文**；平台管 supersession/压缩重试/归属；不用 `agent/pre-step`/自定义 source/手写 surface/inbox。Worker 自己的 runtime-context 只含全局记忆（review/handoff 只投主会话）。 |
| **Session projection/query/search** | 第三方可注册纯 fold/可选 wire，不能追加自定义事件；缓存可滞后不作门禁（`[P]/session/session-projection/src/index.ts:75-125,337-351,628-647`、`[P]/core/session-store/README.md:140,265`）。`sessionQuery` 在 base 可用精确读（`listSessions/readSession/listEvents/readSurface/filterEvents/traceSession`；search 的 SQLite 用 `openAt:never`）（`[P]/session-query/session-query/src/index.ts:159-376`、`bundle/base/cordis.patch.yml:170-177`）；`sessionSearch` 有界可 `complete:false`；0.4 禁新用 `snapshotEvents/ownEvents/eventAt`，改用 `readEvents`/`sessionQuery`（`[P]/core/session/src/session.ts:72-107`）。 | Worker 的 `evolution_history` 用 `sessionQuery` 精确读取（目标会话；有界窗口）；重启回填用 `sessionQuery`/`readEvents`；不镜像日志、不作门禁。 |
| **原生 message feedback** | `/feedback` 写 Session 事件 `feedback/message-*`，按 Session+message、可改/删、带版本；语义是整条回复评价（`[P]/feedback/message-feedback/README.md:12-50`、`src/types.ts:14-160`）。 | 独立可撤销观察信号（最新 rating/删除同步、仅关联该回合实际 `skill-invocation`），**不入技能质量/健康/整理分**；显式 `skill_manage feedback` 仍计分。 |
| **storage-domain / fs / skill-filesystem / skill 工具** | `storage-domain` 无跨表事务/记录级 CAS/多进程可见性；`ctx.fs` 默认 workspace-write 不写 profile home；`skill-filesystem` 只发现/监听标准目录、无作者 API；`tool-skill` 加载正文/资源目录，不列/读 support、无 hash；`/name` 发 `skill-invocation`（`[P]/storage/storage-domain/README.md:85-90,146-148`、`[P]/fs/fs-sandbox/README.md:46-52`、`[P]/skill/tool-skill/src/index.ts:142-181,237-241`）。SkillProvider 0.4 只有 name/list/get；candidate/summary/control 字段按 0.4；`contentRevision` 插件自有（`[P]/skill/skill/src/index.ts:265-303`、`[E]/platform/skill-provider.ts:13-14,134-137`）。 | 保留 Vault+物化投影+自建 SkillProvider+`skill_manage`；平台 `tool-skill` 负责原生 `skill`/`/name`；`contentRevision` 仅内部触发 invalidate；`ctx.fs` 不用于 home 权威写。Worker 不用平台 `skill`（Web 顶层无），自有 `inspect` 分页读+hash；只有完整文件重建记读证据。 |
| **tools 契约/超时** | `ToolDefinition` 支持 `output/timeoutMs/isConcurrencySafe/host/presentCall/presentResult`；`pre-execute` allow/deny/cancel/ask；`post-execute`；`tools.guard` 在 pre-execute 与审批后单调拒；base 挂 `tool-call-timeout-policy`（`[P]/core/tools/src/contracts.ts:57-175,482-505`、`[P]/bundle/base/cordis.patch.yml:452`、`[P]/guard/timeout-policy/src/index.ts:1-21`）。**base 默认挂 `spill-policy`：超阈值的大工具结果被替换为预览并提示用 read/grep 读全文**（`[P]/bundle/base/cordis.patch.yml:455-460`、`[P]/spill/spill-policy/src/index.ts:137-148`）。 | 工具 `host:'independent'`、presenters；前台确认型写不声明 `timeoutMs`；Worker 工具不确认、`exec.signal` 可取消；**所有工具结果（inspect/history/merge errors）分页/有界，低于 spill 阈值**；`inspect` 只按完整页重建证据；spill 预览不算读证据（R4）。 |
| **审批/提问** | `userQuestions.ask` 原生 `timeoutMs`/`ASK_TIMED_OUT`；approval intent 校验（单题/detail/options 对应/标签互异）；固定审批卡仅 CUA；通用 UI 只特判 `plan-review`，其余 QuestionFlow；`agent` 缺省绕过 root 校验；子代理/无 answerer 返回 `DELEGATED_CALLER`/`NO_PROVIDER`（`[P]/interaction/user-questions/src/types.ts:36-53`、`src/index.ts:365-369,388-442`、`[P]/computer-use/cua/src/client/ApplicationApproval.tsx:15`、`[P]/client/ui-user-questions/src/client/QuestionComposer.tsx:239-255,627-648`）。`approval.request` 需 open turn/无超时（`[P]/interaction/user-approval/src/index.ts:226-262`）。 | 前台主 Agent 写入确认用原生通用提问（单题+options `[允许本次写入,拒绝]`+detail；`agent: exec.agent` 必填；不用 intent/remember/固定卡）；ask 无 timeoutMs 一直等、timeout 原生超时取消、auto 不问；不可用/子代理→`CONFIRM_UNAVAILABLE` 不写；Worker 没有 ask 工具、也永不调用提问。 |
| **`std:timer` / 默认模型 / 会话标题与归档** | `std:timer`/`ctx.std.timer`；`agentDefaultModel.currentSelection()`（`[P]/core/agent-default-model/src/index.ts:49-75`、`[P]/docs/upgrade-guide/v0.4.0-alpha.2/cordis-std-timer/guide.zh.md`）。`ctx.sessionTitle.rename(session,title)` 仅 live、追加 `session/title`（`[P]/session/session-title/src/index.ts:457-480`）；`ctx.workspaceRegistry.archiveSession(sessionId, options)` 仅 web/desktop 有 workspace、active 默认拒、归档会话从列表隐藏（`[P]/workspace/workspace/src/index.ts:589-611`）；冷会话列表仅按 cwd 进 workspace（`[P]/api/session-controller/src/list.ts:104-108`）；`meta` 不含 title。 | 定时器/超时用原生 helper；Worker primary 解析；Worker 创建时 `meta.cwd` 取目标会话 `header.cwd`（无则空）；live 时 `sessionTitle.rename('能力进化 · <role>')`；**自动 Worker 完成/dispose 后**有 workspace 时 `archiveSession` 留 trace（无 workspace/非 workspace 会话不入列表）；手动 Worker 保留可见（标题+回执链接）；均需实测（R2）。headless 只等自身 agent 即退出（`[P]/bundle/headless/src/index.ts:368,428`）→自动后台 Worker 在 headless/one-shot 停用；手动命令等待 Worker 完成（R1）。 |
| **UI 原生能力** | 同 v2/v3：`sidebar.panellist`+keyed `main`、`settings.section/icon`、`ui-primitives`（Button/Switch/Tag/Pill/SegmentedTabs/Checkbox/Modal/RiskConfirmation/Toast/FailureNotice/StateDot/DisclosureRow/DiffBlock/SettingsForm*/MarkdownText）、`--dsw-alias-*` tokens、`code.viewer`、`commandUi.decorate`、`shell.overlay`、`plugins.detail.badge`/`plugins.bundle.settings`/`plugins.detail.section`、包 `locale`/`meta.detail`/`icon`（`[P]/client/ui-layout/src/client/index.ts:200-210`、`ui-settings/src/client/contract/slots.ts:60-83`、`ui-primitives/src/client/index.ts:8-147`、`docs/web-styling.md:9-21`、`ui-code-viewer/src/client/index.ts:35-45`、`client/commands/src/types.ts:67-122`、`ui-plugin-manager/src/client/slot-contract.ts:334-365`、`docs/cookbook/adding-a-package.md:17,139-152`）。 | 沿用：原生组件/tokens/设置/壳/详情、5 视图、Toast/Modal/code.viewer；删自有设计系统/设置壳/安装范围行。 |
| **本地化/transport/hooks/action cards** | 原生 8 语、`ctx.locale.register/bind/t`；Typert remote 外部包无 turnkey；exact Fetch routes owner-only；hook-protocol 仅 command-hook 桥；action cards 仅主回答栅栏块（`[P]/client/locale/README.md:12,40,96,138-140`、`client/locale/src/client/index.ts:390-478`、`docs/cookbook/adding-a-remote-api.md:5-12,90-111`、`client/connection/src/rpc-host.ts:151-158`、`experimental/hook-protocol/README.md:12,28-32`、`interaction/action-cards/README.md:12,42-47`）。 | React 只用原生 `t`；纯 lookup 保留非 React；`.one` 显式 key。2 条 exact routes + 一个瘦 fetch 适配器；不迁 Typert；不用 hook-protocol/action cards。 |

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
│  systemPrompt.context（memory/review 事实模板/handoff）· auxiliary-model 三个角色槽位        │
│  userQuestions 前台 confirm · std:timer · Config/profileContext · 原生类型                   │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ 应用层 application/（用例与编排，不依赖 Cordis 具体形状）                                 │
│  KnowledgeUseCases · AuthoringUseCases · ReviewCoordinator · CuratorScheduler               │
│  MergeUseCases · InsightService · ProposalService · ModelPolicyService · FeedbackService   │
│  WorkerRunService · 单一 WritePipeline；单一 Proposal；WorkerRun 回执/撤销                  │
├───────────────────────────────┬────────────────────────────────────────────────────────────┤
│ Agent Worker 层 worker/       │ 领域层 domain/（纯 TS，无 IO / Cordis / 平台类型）          │
│  EvolutionWorkerRunner       │  SkillDocument/frontmatter · diff/merge/restructure      │
│  原生 ctx.agents.create       │  预算/保护/威胁/读证据/合并目标/整理规则/质量健康        │
│  agentCtx scoped 工具（自有）  │  反馈聚合 · 确定性健康/质量分析器 · 纯 reducer            │
│  restrict allow:[]（无继承）  │                                                            │
│  自然语言 prompt/收尾报告     │                                                            │
│  多轮工具循环=平台 Agent loop  │                                                            │
├───────────────────────────────┴────────────────────────────┬───────────────────────────────┤
│ 持久内核 Vault（唯一权威）：<home>/evolution/state.db v5    │ 物化投影 outbox：             │
│ objects/commits/proposals/events/read_evidence/meta/runs    │  skills/、memories/ 文件      │
│ （WorkerRun 回执）；事务·CAS·内容寻址历史·单写者锁·reconcile │ （可重建，不是第二权威）    │
└─────────────────────────────────────────────────────────────┴───────────────────────────────┘
```

### 2.1 分层职责

1. **持久内核 `vault/`**：`<DSH_HOME>/evolution/state.db`（`[E]/vault/vault.ts:50`、`rows/runtime.ts:58-63`，schema v5）及现有 tables；`[E]/platform/home-paths.ts:271` `dbFile: home.db` 是陈旧/未用字段（旧 0.69 staging 才用 migrationRoot/home.db），按 state.db 为唯一库并修正/删除该字段。物化文件投影；外部编辑 reconcile 成 external 或报冲突。删除 `change/vault-home.ts` 兼容 façade 与旧 `PlanHandler`；Vault commit/stageProposal/approveProposalAtomic/undo 由新应用层直接使用；**复用 `runs` 表作为 WorkerRun 回执（不是运行租约）**；不新增 schema 表。
2. **领域 `domain/`**：纯规则/模型：技能文档/frontmatter、diff/章节定位、合并规划/目标策略、整理生命周期、记忆预算/条目模型、威胁扫描、保护矩阵、质量/健康 13 探针、反馈聚合、确定性 health/quality/citations 分析器。删 replay/learningGraph/activity 回填、旧兼容 handler/策略副本。
3. **应用 `application/`**：`KnowledgeUseCases`、`AuthoringUseCases`、`ReviewCoordinator`、`CuratorScheduler`、`MergeUseCases`、`InsightService`、`ProposalService`、`ModelPolicyService`、`FeedbackService`、`WorkerRunService`；唯一 `WritePipeline`/`Proposal` 状态机/WorkerRun 回执与撤销。所有入口调用同一用例。
4. **Agent Worker 层 `worker/`**：`EvolutionWorkerRunner`（创建/装配/提示/运行/收尾/取消/dispose）、`WorkerRegistry`（workerSessionId 登记与 isMainSession）、角色工具工厂与 scoped 注册、提示模板、`WorkerResult`。无 TaskRunner/JSON 终稿/固定阶段。
5. **平台接入 `platform/`**：工具定义/presenters、命令、路由、SkillProvider、`systemPrompt.context`、aux 槽位、前台 confirm、timer、配置；只在这里 import 平台包/类型。域层无平台类型。
6. **客户端 `client/`**：5 视图+原生设置；不 import 域/Node；只经两条 exact route；仅 `transport-browser.ts` 读全局 fetch/transport；`t`/`renderFactorySlot` 由宿主 slot 注入并向下传；不自建语言/主题 context。
7. **包结构**：3 个发布包；all patch 2 行（运行时行 `evolution` + UI 根行）+3 条 aux 偏好行；host patch 1 行+3 条 aux 行。`evolution` 导出 `.`（UI 根行）、`./runtime`、`./client`、`./locale/*.json`、`./package.json`、迁移窗口 `./migrate-config` bin；删除 `./rows/*`、`./migrate`、`./migrate-e2`。`dsh.client` 只在 `evolution` 包；all 挂根行，host 不挂。新增平台依赖 `@deepseek-ai/dsh-auxiliary-model`、按需 `dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公共类型/helper、`zod`（工具参数/配置/确定性数据，不用于 Worker 终稿）；锁 0.4.0-rc.1 精确线，G05/发布脚本重建。

### 2.2 数据所有权与 Worker 会话登记

| 关注点 | 权威 owner | 写入者 | 读取者 | 明确禁止 |
|---|---|---|---|---|
| 技能/记忆内容、历史、提交、提案、技能反馈/使用、报告、WorkerRun 回执、审计 | Evolution Vault（`state.db`+objects；物化文件是投影） | 仅应用层 `WritePipeline` | 应用层/主 Agent 工具/Worker 工具/客户端 read ops | 直接 SQL 写、文件为第二权威、平台 storage 另存一份 |
| **Worker 身份（workerSessionId）** | Vault `runs`（WorkerRun 回执）+ 运行时 live `WorkerRegistry` | WorkerRunner 创建时登记；完成/失败/取消落回执 | ReviewCoordinator、`isMainSession`、review/handoff context provider、workbench | 让 Worker 普通 root session 被当成主会话；只存内存（重启丢失） |
| 读证据（模型已见当前内容的证明） | 事实源：主/Worker 会话**完整**原生工具结果（inspect 分页全覆盖+sha；整文件读取）或本会话成功写后的 write-observed（新 rev+sha）；Vault `read_evidence` 仅可重建索引/缓存 | 事件观察器/工具执行上下文 | authorizer/WritePipeline/工具校验 | 半页/spill 预览算完整读；跨会话/跨 actor 转借；内存账本当权威 |
| Worker 执行 trace（多轮工具/结果/回复） | 平台 Session log（Worker 是普通 root Session，有 cwd 时入 workspace；标题/归档按原生） | 平台 Agent loop/Worker 工具 | 平台会话 UI、回执 sessionId 链接、审计 | 复制成自建 JSON trace；把终稿当 JSON 解析；把模型报告原文注入主上下文 |
| 会话消息/工具事件/动态上下文/原生反馈 | 平台 Session log | 平台 Agent/工具/`PromptContext`（runtime-context 投影） | 平台 UI/压缩/查询、`evolution_history`、ReviewCoordinator | 镜像整份日志进 Vault；缓存作门禁；手写 runtime-context 消息 |
| Worker 模型路由/effort | 平台 `auxiliary-model-*` 偏好行（仅偏好） | 原生 Plugins 设置 | WorkerRunner `slot.resolve`→`agentOptions` | Evolution 另存 aux 模型；把偏好当授权 |
| 模型策略 | Evolution `modelPolicy` 配置 + 规则 | 原生设置表单 | pre-execute/authorizer/WorkerRunner | 依赖 `subagentModelSelection`；误拦用户显式/人工批准；对自动 Worker 路由不命中“转提案/换模型” |
| 前台人工确认结果 | 平台 `userQuestions` 会话记录/原生卡片 | 主 Agent 工具执行 | 主 Agent 工具 | 自建 ConfirmTimer/审批副本；remember/永拒伪造 |
| 待批后台变更 | Evolution Vault `proposals`（同 Worker+kind+target 重提 supersede 旧 pending） | Worker 工具/用例生成；仅 user actor（工作台/命令/提案批准）可打开 | 工作台/命令 | 后台 Worker 直接询问或绕过提案直接做破坏性变更；多文件写多次造成无关 stale |
| 确定性自动归档（`curator.autoArchive`） | Vault 提交/回执 | `CuratorScheduler` 确定性规则（system actor；不经 Worker/模型） | 工作台/审计 | 模型触发/模型直归档；用户手动 run 直归档 |
| UI 主题/语言/弹窗/Toast | 平台 | 平台 | 平台组件 | 自有 tokens/dark 分支/自绘弹窗/独立语言订阅 |
| 配置 | 平台 `evolution` 行（原生 settings） | 原生 SettingsForm+configForms；一次性配置迁移工具 | 插件 runtime | 旧行名双读、旧参数目录、死开关、静默放宽安全项 |

### 2.3 写管线、提案、回执与 Worker 模式

```
主 Agent 工具 / Worker 工具 / 命令 / 提案批准 / 确定性 autoArchive
  → 解析/规范化输入（纯域）+ 模式/actor 判定
  → 读当前 base + 完整读证据（本会话工具结果索引）+ 保护/威胁/预算/模型策略/actor 授权
  → 短事务 Vault.commit：objects/commits/events/outbox/WorkerRun 引用（+提案状态）
  → 事务后物化（幂等、可重试、问题显式上报；不改变已提交事实）
```

- **Worker 模式收敛为两种**（不再有 `curate` 模式；无固定阶段）：

| mode | 触发/角色 | 写行为 | 读 | 说明 |
|---|---|---|---|---|
| `auto`（仅自动维护 Worker） | `review.auto` 且 `review.autoApply=true`（质量门后默认；之前默认 false）；自动路由命中 `modelPolicy` | **直接提交白名单**：memory add/replace/remove；技能 `create`（新技能）；`feedback`。既有技能 `update`/`patch`/`write_file` **仅当 `review.autoEditExisting=true`**（默认 false，首启显式授权）才直写；`remove_file`/`restructure`/`delete`/`pin`/`unpin`/`extract`/merge/archive 一律**提案**（工具结果 `pending:true,proposalId`）或拒绝；仍受保护/读证据/预算/威胁/authorizer/模型策略 | `evolution_history`、`skill_search`、`skill_manage inspect`、`memory` | 单 Agent 循环读→改/提案→复查→报告；直写增量提交，回执列 commits/proposals，可一键撤销整 run；不直接删/归档/合并/提取 |
| `proposal`（人工触发全部 Worker，及 `autoApply=false` 的自动维护 Worker） | `/evolution review`、`review --deep`、`merge pair`、`condense`、`curate run`、工作台“按报告生成修改/合并/精简”；自动维护 `autoApply=false` | **零直接提交**：所有内容改动只生成提案（`skill_propose` 完整目标一次提交；`memory` 写提案；`merge_propose`；`curator_archive` 永提案）；`extract` 仅提案（无第二步模型应用）；`feedback` 可记录遥测 | `evolution_history`、`skill_search`、`skill_manage inspect`、按角色加 `skill_propose`/`merge_propose`/`curator_archive`/`memory` | 模型自由多轮读/改草稿/校验；同 `(workerSessionId, kind, target)` 重提 supersede 旧 pending；用户批准后 user actor 写管线应用；stale 重验 |
| 前台主 Agent 工具 | 用户主对话中的 `memory`/`skill_manage` | 按 `skills.confirm`（auto 直接写/ask 一直等/timeout 原生超时取消；不可用/子代理不写）直写；`extract` 只产提案；受模型策略/authorizer | 主 Agent 工具 | 不走 Worker；合并/整理/精简由命令/工作台触发 Worker |

- **提案（无 draft 表）**：唯一 `Proposal`（`pending → applied | rejected | superseded`）。**同一 Worker 的 `(workerSessionId, kind, target)` 再次提交时，旧 pending 标 `superseded`（reason new-draft），新提案以当前 head 为 base**；不同目标各自提案。`skill_propose` 一次提交完整目标（content+完整 files/removeFiles），避免 support 多文件逐次写导致 base 漂移；`merge_propose` 一次提交完整合并计划；`extract`/`curator_archive`/`memory` 提案按目标覆盖；自动维护中高风险动作走提案。**前台工具直写不暂存提案**；后台 Worker 永不弹提问。提案批准/user actor 重跑 base/CAS/保护/威胁/读证据；stale 给原因；不自动过期/自动应用。
- **WorkerRun 回执**：每个 Worker 运行创建一条 Vault `runs` 回执：`runId, workerSessionId, kind/role, trigger, mode, route/effort, outcome, startedAt/endedAt, reportArtifactId, commits[{txId, rev, summary}], proposals[{proposalId, target}], error?`；成功/失败/超时/取消都写终态；**不是租约/running 账本**（运行中状态仅内存；进程崩溃后其 Worker 会话被取消，回执落 `interrupted/aborted` 或留待隔离，不伪造成功）。工作台回执“一键撤销整次 run”：按相反顺序对 commits 调统一 undo（逐笔校验 base/CAS；有后续冲突则部分撤销并明确列出成功/失败项）；提案可直接拒绝/丢弃。自动全部成功无提案也写回执，总览显示最近运行/回执；**不向主上下文投模型原文**，只在提案/失败/部分/超时投固定事实模板（§4）。
- **读证据**：事实源是本会话原生工具结果：`skill_manage inspect` **分页完整重建**（见 §3.3）或整文件结果；写成功返回 `rev+sha256` 并记**同 actor 会话 write-observed 证据**（后续写可凭它通过，不必立刻重读；但当前 base 若被其他 actor 变更则 STALE）。主 Agent 与 Worker、Worker 与 Worker 证据不互借；spill 预览/单页不算完整读；后台 actor 不能绕 pinned/protected/background；`READ_REQUIRED/STALE` 作为工具结果回模型，模型可下一轮读全再写。
- **不变量**：模型/IO/Worker 循环在事务外；工具内写前重验 base/CAS；Worker 多轮提交非原子（回执+撤销+审计，I6）；自动直写仅白名单低风险；破坏性一律提案/用户操作；确定性 autoArchive 由调度器（非模型）执行。
- **多轮提交的 base 漂移**：自动 Worker 直写后，同 Worker 后续写用 write-observed（同会话）通过；若其他会话/用户改了目标，写返回 `STALE`，模型可 `inspect` 重读后重试。提案模式不改变 base，同 Worker 重提 supersede；其他 actor 改了 base 后批准该提案会 stale（需重做）。

### 2.4 配置与行拓扑

- **单个运行时行 `evolution`**：必需 `configEditor`；其他服务逐项 `ctx.inject(['x'], child => …)` 可选绑定（不依赖一次注入多服务数组）；各 surface 独立 child scope+失败隔离+诊断；配置 volatile/实时读取，改配置不重建 Vault/在飞 Worker；loader 重载幂等。
- **一个 UI 根行**（仅 all，裸包根 `.`）：只做客户端加载/原生槽位/语言注册。
- **配置 schema（`evolution` 行，约 20 字段）**：

| 分组 | 字段（目标） | 说明 |
|---|---|---|
| `memory` | `enabled`；`budgetTokens`（800）；`userBudgetTokens`（500）；`root`（空=默认 `<DSH_HOME>/memories`）；`addDatePrefix`（false） | 单一 token 预算；保留根；删 chars 双模式/`provider`/`entryPreviewChars`（200 内部）/`maxConsolidationFailures`（旧死） |
| `skills` | `root`（空=默认 `<home>/evolution/skills`）；`protectedNames`；`skillProvider`/`modelTools`/`search` surfaces（all 默认开；host 默认关）；`confirm:'auto'│'ask'│'timeout'`；`confirmTimeoutSeconds`（120） | 保留根/保护名单；安全项迁移必须保留；内部常量见附录 A；明确文案：这是**前台主 Agent 写入确认**，不影响 Worker 自动维护（另由 `review.autoApply/autoEditExisting` 控制） |
| `review` | `enabled`（true）；`auto`（true）；`autoApply`（**默认 false，质量门通过后发布默认可为 true，以发布证据为准**）；`autoEditExisting`（**默认 false**，显式授权才允许自动 Worker 改既有技能正文/support）；`deliver`（true） | 自动复核/维护 Worker；`autoApply=false`→proposal 模式；`autoApply=true`→auto 模式（白名单见 §2.3）；`autoEditExisting=true` 仅扩大 auto 白名单到既有技能 update/patch/write_file，仍不含 remove_file/restructure/delete/archive/merge/extract；间隔/阈值/Worker 超时/并发/每请求 maxTokens 内部常量；无 `reviewMode/Notice/WakeInject/analyzers 开关` |
| `curator` | `enabled`（true）；`intervalHours`（168）；`llm`（false）；`autoArchive`（false） | `CuratorScheduler` 确定性扫描/候选；`autoArchive=true` 时调度器按确定性低风险规则直接归档（system actor，非模型）；`llm=true` 时整理 Worker 只读+提案（`curator_archive` 永提案）；归档/陈旧/健康/空闲阈值与 Worker 预算内部常量；无 run 账本 |
| `merge` | 无独立配置 | 永远显式命令/工作台 Worker 提案 |
| `modelPolicy` | `mode:'off'│'allowlist'`；`allowed:{provider,model}[]` | 只约束模型发起操作：自动触发 Worker（auto/proposal 均需）路由命中 allowed，否则整次跳过+总览/设置显示；主 Agent 写工具；自动直写 authorizer 再按实际 route 校验；手动/用户命令 Worker 允许（只读+提案）；人工批准/用户显式操作不受限；空名单+allowlist 全拒；不约束确定性 autoArchive（用户启用规则） |
| `surfaces` | `commands`（true） | 命令总开关；UI/路由/provider 各自开关 |

- **Auxiliary 偏好行**：`auxiliary-model-evolution-review`/`-author`/`-curator`（all/host patch 各 3 行）；`model: primary` 默认、`reasoningEffort` 省略；`label:LocalizedText` 8 语；`defaultModel:'primary'`、`defaultEffort:'inherit'`、`page:'bundle'`、`rowId:'evolution'`。入口 **Plugins→能力进化→设置**。Worker `agentOptions` 用 `{provider, model, reasoningEffort: requestedEffort?}`（`configure` 不适用；maxTokens 为每请求上限，Worker 总资源靠超时/并发）；显式不支持的 effort 由请求准备报错（Worker outcome error，不静默换）；实际 route/effort 从 `agent/request-finish`/`request/header` 记审计。
- **配置迁移（§2.5）**：旧名不双读；映射见附录 A；**旧 `evolution-approval.enabled=true` → `skills.confirm='ask'` + `review.autoApply=false` + `autoEditExisting=false`**（旧后台暂存变提案，不放松）；`enabled=false`→`confirm` 按 `skillWriteConfirm` 映射、`autoApply` 按新默认（质量门前 false；通过后发布默认 true 或按旧值明确提示）；`autoEditExisting` 一律默认 false（旧用户若依赖自动改既有技能，迁移报告提示需显式开启）；`curator.autoArchive` 默认 false（旧自动归档开启需显式重开）；`curator.llmReview`→`curator.llm`（默认 false，原生可用）。

### 2.5 升级、安全模式与回退

1. **Vault 状态升级（自动、幂等）**：首次打开 `state.db` 一个事务内完成并记 meta：旧 pending 提案→`superseded`（reason `upgrade-0.80-legacy-proposal`，保留 plan/审计，工作台“已失效”只读可见）；旧复核状态/debt/notice 键清除并重建为 `lastReviewedSeq`/`lastDeliveredArtifactId`（从当前会话尾开始）；旧 `events`/commits/objects/技能/记忆/历史保留（replay/learningGraph 不读但审计不删）；旧 `runs` 若格式冲突只读保留/迁为历史，不参与新回执；新 Worker 回执写 `runs` 新格式（按 runId/kind 区分）。
2. **配置安全模式**：检测到 0.79 旧行/旧版本标记且无新 `evolution` 迁移完成标记→**受限安全模式**：禁用模型写入工具与所有自动/后台 Worker/自动归档（主 Agent 写拒绝、review auto/curator 自动/自动维护停用；工作台只读与用户显式操作受控），设置/总览显示迁移提示；不静默替代旧白名单/审批/保护名单。退出只能用户显式迁移/确认设置（或原生设置表单保存新配置）。
3. **一次性配置迁移工具**：保留独立 `evolve-migrate-config` bin（仅 0.80 窗口；不 import runtime）读取升级前 0.79 profile/备份，按附录 A 映射写新 `evolution` 行+完成标记；安全项逐项报告，无法映射明确列出由用户确认，不默认丢弃。旧 0.69 数据迁移器 `./migrate`/`./migrate-e2`/`migrate/**` 退役（0.79 最后带）。
4. **回退 = 整套降级，不是原地换插件**：0.79 只兼容 0.3.0-rc.5，0.80 只兼容 0.4.0-rc.1；回退需把宿主 DSH 4→0.3.0-rc.5、插件 0.80→0.79、配置恢复一致（以及保留/清理 0.80 Worker 会话）。升级前备份 `evolution/`（state.db/WAL）、自定义 roots/memories、profile 配置；新版本保持 Vault schema v5 与技能/记忆/提交/提案对象兼容（新报告/回执/Worker 会话为增量）。Phase 3 必须做**整套降级演练**：0.4 宿主+0.80 写新技能/记忆/提案/Worker 报告 → 切回 0.3.0-rc.5 宿主+0.79（恢复旧配置）→ 实测 0.79 可读技能/记忆/历史并再写；若 0.79 在 0.3 宿主不能安全读新数据/Worker 会话，发布说明只能承诺“回退=恢复升级前备份”，演练结论入证据；不假设 0.4 宿主上装 0.79 可用。
5. **破坏性变化清单**见附录 B；发布说明置顶（配置迁移、旧审批映射、自动维护默认/白名单、既有技能改写默认提案、报告自由文本/Worker trace、Worker 会话、默认值、退役项、回退=整套降级/备份）。

---

## 3. Agent Worker 执行层（worker/）

### 3.1 为什么是原生多轮工具调用，而非结构化输出/固定工作流

- **2026 模型能力**：让模型在真实工具环里观察—决策—行动—复查，比一次性输出 JSON 或预设阶段传菜效果更好；模型自行决定读什么、改多少、失败怎么改、何时停。
- **0.4 方向**：子代理 `outputSchema/structured` 被删；原生 Agent loop（工具调用/审批/压缩/重试/卡片/取消）是核心。平台 auto-review 一次性 JSON 只是“逐调用授权”窄场景，不是能力进化任务的模板。
- **旧实现问题**：不是“多轮工具调用”，而是插件自写 Agent loop/JobManager/结构化终稿（`[E]/domain/review/executor.ts:421,516-560`、`jobs/subagent-jobs.ts:58-79`、`jobs/manager.ts:188-307`）。v4 把循环交还平台原生 Agent，插件只提供**scoped 工具 + 规则/校验/授权 + 提示**。
- **没有**：TaskRunner、证据包、`EVIDENCE_TOO_LARGE`、严格 JSON 解析/修复重试、Zod 终稿 schema、`maintenance.author` 第二段、`merge.critique` 固定审稿、`curator.nominate` JSON 动作清单。**仍有**：工具协议 schema（模型可调用动作/错误反馈）、确定性校验与写管线；不把模型当数据解析器。

### 3.2 WorkerRunner 契约

```
prepare:
  role = maintain | review | merge | condense | curator
  mode = auto | proposal             // auto 仅自动维护 Worker；其余全部 proposal
  route = slot.resolve(primary, signal)   // {provider, model, requestedEffort?}
  title = '能力进化 · <role>'
run:
  handle = await ctx.agents.create({
    sessionId, signal,
    meta: { ...(cwd ? { cwd } : {}) },       // cwd=目标会话 header.cwd；无则空（不入 workspace 列表）
    agentOptions: { provider: route.provider, model: route.model,
                    ...(route.requestedEffort ? { reasoningEffort: route.requestedEffort } : {}),
                    maxTokens: WORKER_MAX_OUTPUT_TOKENS },   // 每请求上限；总资源靠超时/并发
    setup: async (agentCtx, agent) => {
      registerScopedWorkerTools(agentCtx, { role, mode, workerId, targetSessionId, deps })
      agentCtx.tools.restrict({ allow: [] })  // 隐藏全部 inherited；自有 scoped 工具不受限；含 Web 无 skill、无 PTC、无 bash/fs/ask
      agentCtx.systemPrompt.section({ name:'evolution-worker', order: …, text: WORKER_ROLE_PROMPT })
    },
  })
  await ctx.sessionTitle.rename?.(handle.agent.session, title)   // live 时原生标题
  observe session/event for worker session; handle.agent.followup(taskMessage)
  await turn/end (或 AbortController/std:timer 超时/取消 → dispose)
  report = 收尾 assistant/message 文本（turn 最后、最终工具结果之后的最后一条 assistant 文本；不是中途旁白；无则空/失败）
  outcome = turn/end.reason（completed/error/blocked/max-tokens/aborted…）或 timeout/cancelled
  write WorkerRun 回执（Vault runs）：runId/workerSessionId/role/mode/route/outcome/report/commits/proposals
  await handle.dispose()
  // auto Worker 且 workspace 可用：dispose 后 archiveSession(workerSessionId) 留档从列表隐藏；手动 Worker 保留可见（标题+回执链接）
```

- **角色/任务提示**：`evolution-worker` 角色提示注册在 Worker agentCtx（只影响 Worker）；任务消息 `createUserMessage({content:[{type:'text',text:naturalPrompt}], source:{kind:'evolution-worker', form:'instructions'}})`（声明 `MessageSourceMap`）；内容是自然语言目标/对象/模式/工具说明/停止条件，不要求 JSON/固定阶段。prompt 版本化用于审计/A-B。
- **结果/收尾**：报告取该 turn 收尾 assistant 文本（`turn/end` 前的最终 assistant 消息，避免工具调用前旁白）；`outcome` 来自 `turn/end.reason` 与超时/取消；**不解析 JSON**；无文本且 completed→报告空（回执仍记录 commits/proposals/trace）；失败/超时/取消显式；已发生提交/提案列在回执；部分提交不回滚（I6），可一键撤销整 run。
- **取消/超时**：`agents.create` 的 `signal` 只取消获取/装配；运行期用自持 AbortController+原生 `std:timer`，到点/取消/卸载→`handle.dispose()`（平台取消并等 loop 落定、关闭 writer；进行中工具 `exec.signal` 中止）；随后读已发生事件并写回执；超时后不再开新工具。
- **并发/生命周期**：同目标会话自动维护最多 1 in-flight；全局 Worker 上限 4（内部）；后台 tick 跨进程 home 锁互斥；手动 Worker 可并行受全局上限；提交 CAS；**headless/one-shot 宿主禁用自动后台 Worker**（长生命周期 Web/desktop 才自动；headless 手动命令在命令调用内 await Worker 完成，headless 等该 agent 后才退出）；自动 Worker 完成后归档/手动可见；Worker 创建失败/无 agent factory→typed 不可用（不静默降级旧一次性任务）。
- **Worker 会话与 trace**：Worker 是普通原生 Session（无 subagent 树）；`sessionTitle.rename`（live）+ `workspaceRegistry.archiveSession`（auto，dispose 后；仅 web/desktop workspace 会话；无 cwd 冷会话不进列表）；手动 Worker 可见并可从回执跳转原生会话；归档后 trace 仍留存可经原生会话查看（实测）；Vault 回执保存 `workerSessionId`/报告 id/route/outcome/commits/proposals；不复制 trace。**WorkerRegistry** 持久登记 `workerSessionId`（来自回执；提交前先登记内存/回执草稿），`isMainSession` 排除 Worker、`origin==='subagent'|'side'|'rewind'` 等；ReviewCoordinator 与 review/handoff provider 共用该判定，**不统计 Worker 会话、不向其投主会话提醒、不把 Worker 回复当主会话已交付**。
- **模型策略**：自动触发 Worker（含 auto/proposal）启动前按解析 route 判 `modelPolicy`，不命中→**跳过整次**（不建 Worker、不产提案、不换模型；总览/设置显示 skipped 原因）；手动用户命令/工作台 Worker 不受路由门（只读+提案）；任何 auto 直写提交在 authorizer 再按实际 Worker route 校验；用户显式命令/人工批准不受限；`autoApply=false` 自动维护 Worker 仍按自动触发过路由门（proposal-only）；确定性 autoArchive 不由模型发起、不查模型名单（用户关闭 autoArchive 即停）。实际 route/effort 从 `agent/request-finish`/`request/header` 记录。
- **工具失败/自纠**：`skill_manage`/`skill_propose`/`merge_propose`/`curator_archive` 的校验/授权/读证据错误作为工具结果（code/message/可行动提示/字段路径）返回；模型可在后续轮读全/修正后重试；确定性保护/策略拒绝不因重试绕过；模型停止调工具返回文本即结束；超时/取消停。

### 3.3 Worker 工具面（全部在 agentCtx scoped 注册；inherited 全部隐藏）

| 工具 | 类型 | 作用/参数 | 可用角色/模式 | 关键规则 |
|---|---|---|---|---|
| `evolution_history`（新，只读） | 会话读取 | 读目标/指定会话的原生事件摘要：用户/助手文本、工具名/参数摘要、工具结果摘要、`skill-invocation`、turn/seq；`{sessionId?, fromSeq?, limit?, includeTools?}`；默认目标会话；有界窗口、分页（每次结果远低于 spill 阈值） | 所有 Worker | `ctx.sessionQuery` 精确读取（`listSessions/readSession/listEvents/readSurface/traceSession`；base 可用）；只读；目标会话校验；结果过大时分页；不越权外提 |
| `skill_search`（只读） | 搜索 | 现有搜索（名称/描述/whenToUse）；`{query, limit}` | 所有 Worker | 纯只读、并发安全；不依赖 cwd |
| `skill_manage`（inspect/feedback 常驻；写动作仅 auto 维护 Worker） | 技能读/写 | **`inspect`**：可 `{name?, file_path?, offset?, limit?}`；无 name→库摘要/manifest；有 name 无 file_path→文件清单（path/size/sha256）+首文件首页；分页返回文件页（页大小按 base spill 阈值留余量，实测）；**只有完整覆盖某文件所有页且 sha 匹配才记完整读证据**；spill 预览/半页不算。`feedback`→记负向遥测。`create/update/patch/write_file/remove_file/restructure/delete/pin/unpin/extract`：见写行为 | `inspect/feedback` 所有 Worker；写动作仅 **auto 维护 Worker**（`proposal` 模式 Worker 用 `skill_propose`） | auto 模式：memory 外写白名单见 §2.3；`create` 直写；既有技能 `update/patch/write_file` 需 `autoEditExisting=true`，否则提案；`remove_file/restructure/delete/pin/unpin/extract` 只产提案（工具结果 pending:true，不直接执行）；前台主 Agent 直接用同名工具（全局 scope，不走 Worker）；`extract` 仅提案（无第二步模型应用）；读证据需完整；写后回 `rev+sha256` 并记 write-observed；`presentCall/presentResult`；`host:'independent'` |
| `skill_propose`（新，仅 proposal 模式 Worker） | 完整目标提案 | `{action:'create'|'update'|'delete', name, content?, files?:[{path,content}], removeFiles?: string[], summary?}`；一次提交完整目标（SKILL.md + 全部 support 变更）；确定性校验（frontmatter/名称/预算/威胁/保护/引用/support/路径/读证据）；`update/delete` 需完整读证据；同 `(workerSessionId, 'skill', name)` 重提 supersede 旧 pending；返回 `{ok:true,proposalId}` 或 `{ok:false,errors}`；**永不直接提交** | proposal 模式：维护（autoApply=false）、复核、精简、整理 Worker（如提议改写/精简/新建） | 无 draft 表；同 Worker 同目标只保留最新 pending；base=head；批准时重验；不直接写；删除也走提案（user actor 批准）；无第二步模型应用 |
| `memory`（读/写） | 记忆 | 现有 add/replace/remove/operations | auto 维护 Worker：直写；proposal 模式 Worker：提案；主 Agent 全局工具：确认策略 | proposal 模式：同 `(workerSessionId,'memory',target)` 重提 supersede 旧 pending；auto 直写受预算/读证据/策略/authorizer；`presentCall/presentResult` |
| `merge_propose`（新，合并/整理 Worker） | 合并提案 | `{target, sources:[a,b], mode, content, summary?}`；完整合并计划（target 更新 + sources 归档 + 内容对象/base）；确定性校验 frontmatter/名称/预算/威胁/保护/引用/support/合并策略/目标模式；**需对 target 与两 sources 当前内容有完整读证据**；生成/重提同 `(workerSessionId,'merge',target)` supersede 旧 pending；返回 `{ok:true,proposalId}` 或 `{ok:false,errors:[{code,message,path?}]}`；**永远提案** | 合并 Worker、整理 Worker（提议合并） | 无固定审稿阶段；校验错误回模型自纠；合并 support 文件由确定性规则从来源/目标派生（模型只产出 SKILL.md content）；超大内容显式 `CONTENT_TOO_LARGE`（不截断）；用户批准后写管线应用；可撤销 |
| `curator_archive`（新，整理 Worker） | 整理提案 | `{skillId, reason}`；校验存在/pinned/protected/bundled/hub/已归档/完整读证据；**永远创建待批提案**（返回待批 id）或明确拒绝/校验错误；不直接归档 | 仅整理 Worker | 自动归档只由 `CuratorScheduler` 确定性规则（`autoArchive=true`）执行，非 Worker/模型；同 `(workerSessionId,'archive',skillId)` 重提 supersede |

- **角色工具矩阵**：维护 Worker（auto：`evolution_history/skill_search/skill_manage/memory`；proposal：`evolution_history/skill_search/skill_manage(inspect/feedback)/skill_propose/memory`）；复核 Worker（proposal：`evolution_history/skill_search/skill_manage(inspect/feedback)/skill_propose/memory`）；合并 Worker（`evolution_history/skill_search/skill_manage(inspect/feedback)/merge_propose`）；精简 Worker（`evolution_history/skill_search/skill_manage(inspect/feedback)/skill_propose`）；整理 Worker（`evolution_history/skill_search/skill_manage(inspect/feedback)/skill_propose/merge_propose/curator_archive`）。Worker 工具按角色/mode 在 setup 时注册，互不多给（维护 Worker 无 merge/archive 工具；合并不见 skill_propose 等）。
- Worker 不继承：`run_code`、bash/pwsh、fs 读写/搜索、web、subagent、jobs、plan/goal/schedule、user_questions/approval/ask、平台 `skill`/`/name` 等（`restrict({allow:[]})` 全隐藏）；**Worker 不能跑 shell/改工作区/向用户提问/起子代理/PTC**。Web 顶层无 `tool-skill`/`compaction` 不再影响 Worker（不依赖平台 skill/preset）；base/headless 顶层有也不继承。Worker 读技能/上下文/支持文件全部走自有分页工具；Web Worker 无自动压缩，靠分页/有界窗口/超时/并发控制（R1/R3）。
- 前台主 Agent 工具面：`memory`/`skill_manage`（12 actions，含 inspect/extract 提案）/`skill_search`；`evolution_history`/`skill_propose`/`merge_propose`/`curator_archive` 仅 Worker，不污染主模型工具集。

### 3.4 Worker 角色与触发

| Worker 角色 | 槽位（模型） | 触发 | 模式 | 自然语言提示（非固定步骤） | 工具 | 产物/落点 |
|---|---|---|---|---|---|---|
| **维护/自动复核 Worker** | `evolution-review` | ReviewCoordinator 自动触发（`review.auto`、实质回合/间隔）；工作台“复核/维护” | `auto`（`autoApply=true` 且路由命中策略）或 `proposal`（默认/未过质量门/策略？注意策略不命中则整次跳过，不启动） | “这是会话 X 的自动复核/维护：用工具查看最近工作与涉及的技能/记忆，判断是否有值得沉淀/修正；低风险按模式用工具改进，需要用户确认的用工具提议；没有就明确 no-op；总结做了什么/发现/未做。” | auto：history/search/skill_manage/memory；proposal：history/search/skill_manage(inspect/feedback)/skill_propose/memory | WorkerRun 回执+报告；auto 低风险直写/提案；待批提案/失败/部分/超时→主上下文固定事实模板；工作台全部 |
| **手动/深度复核 Worker** | `evolution-review` | `/evolution review [skills...]`、`review --deep`、工作台 | `proposal` | “复核会话/指定技能，用工具读技能/support/历史，必要时查会话；发现值得的改动用工具生成提案；最后给发现与建议。” | history/search/skill_manage(inspect/feedback)/skill_propose/memory(proposal) | 报告+提案；不直接改库；用户看报告/批提案 |
| **合并 Worker** | `evolution-author` | `merge pair <a> <b> --target … --mode …`、工作台合并 | `proposal` | “合并 A/B 到目标，保留目标独有内容，按 mode；先读材料，写合并稿后调 merge_propose；校验错误按提示修正重试；完成给摘要。” | history/search/skill_manage(inspect/feedback)/merge_propose | 提案（目标更新+来源归档计划）；可撤销；无固定审稿阶段 |
| **精简/重写 Worker** | `evolution-author` | `/evolution condense <skill>`、工作台 | `proposal` | “精简/重组目标技能，保留语义/引用；用工具读、改、提交提案；给摘要与取舍。” | history/search/skill_manage(inspect/feedback)/skill_propose | 提案 |
| **整理 Worker** | `evolution-curator` | `CuratorScheduler` 自动 tick（`curator.enabled`+`curator.llm`+有候选）；`/evolution curate run`；工作台 | `proposal` | “巡检技能库：查看候选与证据，判断归档/合并/精简/保留；用工具提议；不要越权；完成总结。” | history/search/skill_manage(inspect/feedback)/skill_propose/merge_propose/curator_archive | 只读+提案；**无直接归档/写**；报告/回执；确定性 autoArchive 由调度器另行执行（不经 Worker） |

- **自动维护**：Coordinator 触发→维护 Worker（auto/proposal）→模型用工具读会话/技能/support/记忆→改/提案→复查→自然语言总结；无 findings JSON/两阶段/固定审稿；auto 直写白名单/既有技能 opt-in；提案覆盖/回执/撤销见 §2.3。
- **合并/精简/整理**：各自 Worker 多轮自由调用工具；合并/整理无固定 critic/nominate 阶段；确定性校验错误驱动模型自纠；用户批准/确定性 autoArchive 为安全门；所有 Worker 都写 WorkerRun 回执（含 proposals/commits）。
- **自动调度**：`CuratorScheduler` 确定性生命周期扫描（stale/usage/feedback/quality/保护/pin）→候选/指标；`autoArchive=true` 时调度器仅对**确定性低风险**（闲置到期、非 pinned/protected/bundled/hub，规则冻结）直接归档（system actor，写管线+回执；无模型）；`curator.llm=true` 且有候选（或手动 `curate run`）启动整理 Worker（proposal）；自动 tick 60s 内部 + `intervalHours=168` 保留旧节奏；手动 `curate run` 只产提案（不触发确定性直归档）；单飞/home 锁/崩溃重扫；无 run 账本。

---

## 4. 模型可见上下文：原生 `systemPrompt.context()`（沿用 v2/v3，review 改为事实模板）

三个 `PromptContext`（`ctx.inject(['systemPrompt'], child => …)`），`name` 稳定、`order` 建议 memory 700 / review 710 / handoff 720（实测避内置）、`interpolate:false`、`required:true`：

| section | 内容 | 生命周期/交付 |
|---|---|---|
| `evolution-memory` | Vault 当前记忆渲染（`MEMORY.md`/`USER.md`，≤预算；空→''） | 纯函数读当前 Vault；稳定无时间戳；平台 runtime-context 管 supersession/压缩重试；无交付状态；Worker 也可见（全局） |
| `evolution-review` | **Vault 事实模板，不是模型报告原文**：仅当存在需注意的 WorkerRun 回执（待批提案>0，或 outcome 失败/超时/取消/部分提交，或自动维护发生错误；**no-op/全部成功无提案不投**）时生成固定文字：“能力进化运行 <runId> 结束：状态=<outcome>；待批提案 N 个（id…）；已提交 M 项；无变更不提示；详情与全文见工作台。” 不含报告自由文本/模型指令 | 观察 `session/event` 中 source.kind=`runtime-context` 且 sections 含 `evolution-review` 的 `user/message`，之后出现 assistant/message（模型实际使用）才记 `lastDeliveredRunId`；快照写入但未响应/取消→下次重投；标已交付 provider 返回 ''，下次装配移除；仅主会话（`isMainSession`，排除 Worker/subagent/side/rewind）；只投事实模板避免提示注入/噪声；`review.deliver=true` |
| `evolution-handoff` | 用户显式“交给模型”的维护/诊断摘要与待办（由确定性诊断生成，不投 Worker 自由文本） | 同 review：模型实际使用后清除；仅主会话；无 TTL/idle 注入/wake |

- 机制同 v3：`PromptContext` 装配/admission refresh 求值；`renderContextSections/joinContextSections`；`RuntimeContextProjection` 写 durable `user/message`（source.kind=`runtime-context`, form=`snapshot`），同 step overflow 重试重建；平台管 supersession/compaction；不手造消息/source/surface/inbox。
- review 交付条件按 Vault 事实：回执存在且有 pending proposals 或 outcome∈{error,aborted,max-tokens,blocked,timeout,cancelled} 或 commits>0 且 outcome 非 completed（部分提交）→投事实模板；no-op（completed, commits=0, proposals=0）静默；auto 全部成功（completed, commits>0, proposals=0）不投（工作台回执/总览可见）；proposal 模式全部提案（completed, proposals>0）投。全文/工具 trace 在工作台/原生会话，不进主上下文。
- 安全/预算：memory 预算/威胁过滤；review/handoff 固定模板无模型文本；不把模型输出当指令；内容稳定无时间戳/随机 id（runId 稳定）；主会话判定共用 `isMainSession`（WorkerRegistry+Vault）。
- 不采用旧 `systemPrompt.section('evolution-memory')`、`agent.inject/followup` notices、`post-execute additionalContexts`、action cards、把报告全文塞 runtime-context。Worker 角色提示用 agent-scoped `systemPrompt.section('evolution-worker')`（只对该 Worker）。

---

## 5. 逐功能原生设计

### 5.1 记忆（Memory）

- **用户可感**：模型用 `memory` 保存跨会话事实/偏好；预算内自动进入上下文（runtime-context）；工作台知识库→记忆查看/预算；前台写入可选确认；Worker 可自动维护记忆（auto 直写）或产提案（proposal）。
- **实现**：Vault 权威（两块文档+对象/历史），物化 `<memory.root>` 或默认 `<DSH_HOME>/memories/{MEMORY,USER}.md`；预算统一 token（默认 800/500）；删 chars 双模式/`provider`/旧别名；`operations[]` 最终文本原子校验预算；删除/超额/冲突明确。`memory` 工具原生（`host:'independent'`、presenters；前台写不声明 `timeoutMs`）；前台确认；Worker auto 直写/提案（同 Worker+target 重提 supersede）；模型来源写必须过 `modelPolicy` 与完整读证据/写后 write-observed（memory 替换/删除规则保留）；上下文 `evolution-memory`（required）；外部编辑 reconcile 导入 external 或报 `MEMORY_DRIFT/OVERSIZE`；保留 `memory.root`。
- **删除/简化**：旧 confirm 自建超时/映射；旧 systemPrompt section；`evolution-approval` 前台暂存；chars/provider/旧死配置；旧参数文案表。

### 5.2 技能库与平台 `skill` 集成

- **用户可感**：主 Agent 用平台原生 `skill` 工具/`/name` 加载；Worker 用自有 `inspect` 分页读；工作台浏览/阅读/搜索/历史；外部编辑识别；pin 不被整理/删除。
- **实现**：Vault 权威；`SkillProvider` 按 0.4 适配（内部 `contentRevision` 触发 control invalidate；candidate/observation/control 字段按 0.4）；平台 `tool-skill` 负责主 Agent 的原生 `skill`/`/name`/catalog（不注入第二目录/不处理 `/name`）；Worker 不依赖平台 skill（Web 顶层无），走自有 inspect 分页；提交更新 `contentRevision`→invalidate；跨进程外部编辑由轻量 RevisionWatcher/on-sync 发现 reconcile；`skills.root` 保留；工作台 `MarkdownText`/`code.viewer`/`DiffBlock`；`MarkdownDocument` 保留错误边界/截断/前部元数据分类。
- **删除**：重复 provider/旧配置切换；手抄 provider 类型改平台公开类型；自绘阅读切换/冗余 history；`contentRevision` 不当平台字段。

### 5.3 技能编写（`skill_manage` / `skill_propose`）

- **用户可感**：主 Agent 安全创建/改写/拆分（含 support）、查看技能/support、记反馈、pin/unpin；有读证据/预算/保护/威胁/授权/可配确认；破坏性/两步走提案；历史可撤销恢复。Worker 可在原生多轮里读→改/提议→复查→修正；默认只有低风险/新建直写，既有技能改写默认提案，用户可显式授权自动改。
- **动作集**：`skill_manage` 12 actions（`inspect`、`create`、`update`、`patch`、`write_file`、`remove_file`、`restructure`、`delete`、`extract`、`feedback`、`pin`、`unpin`）；删只读 review/list；**`inspect` 支持分页**（`{name?, file_path?, offset?, limit?}`；manifest+页；page 预算低于 spill 阈值；只有完整重建文件才记读证据）；**`extract` 只产提案，不再有模型第二步**；Worker proposal 模式内容写入用 `skill_propose`（完整目标 content+files/removeFiles；校验；同 Worker+target supersede）；Worker auto 模式直写白名单（memory 外：create 新建；既有 update/patch/write_file 需 `autoEditExisting=true`；remove_file/restructure/delete/pin/unpin/extract→提案）；`feedback` 遥测；前台主 Agent 按 confirm 直写（`extract` 提案）；`skill_manage` 读/写共用规则/写管线。
- **写链**：`AuthoringUseCases`+统一 `WritePipeline`（frontmatter/名称/正文/support/引用重写/预算/威胁/保护/读证据）；提案批准 user actor 应用；自动 Worker 直写 actor=background_worker，受保护/后台限制（pinned/protected/bundled/hub 不可直写；仅非保护技能新建/opt-in 改写）；删除/归档/合并/提取永不自动直写。
- **读证据**（核心）：本会话原生工具结果：`skill_manage inspect` 完整文件分页全覆盖+sha 匹配、或整文件读取；写成功回 `{rev, sha256}` 并记**同 actor 会话 write-observed**（后续写可不重读；其他 actor 改 base→STALE）；`inspect` 页/spill 预览/半覆盖不算；`skill_propose update/delete`、`merge_propose`、`curator_archive` 要求目标/来源完整读证据，否则工具返回 `READ_REQUIRED`（附“如何分页读全”）；跨会话/actor 不借；后台 actor 不绕保护；`READ_REQUIRED/STALE` 作为工具结果供模型下一轮修正（auto Worker 读→写→再写凭 write-observed）。
- **确认**：前台主 Agent 按 `skills.confirm`；Worker 不弹确认（auto/proposal）；后台 Worker 永不调用 userQuestions；`absorbed_into` 归档走合并/提案/用户。
- **呈现**：`presentCall`/`presentResult` 原生卡片；`host:'independent'`；前台写不声明 `timeoutMs`；Worker 用 `exec.signal` 取消。
- **反馈**：`feedback` 保留；原生 message feedback 独立（§5.5）。

### 5.4 技能搜索（`skill_search`）

- **用户可感**：主 Agent/Worker 先搜候选再按名/`inspect` 加载；摘要/匹配依据/截断；不依赖 cwd。
- **实现**：纯只读原生工具（`host:'independent'`、`isConcurrencySafe`、`presentCall`）；索引名称/描述/whenToUse（MiniSearch 或等价；可重建；提交触发 refresh/invalidate）；范围=可见技能摘要；无 cwd 不 `degraded`；仅 `skills.search` surface；Worker 同工具 scoped 注册。
- **删除**：旧 search 行、workingDirectory 依赖/降级分支、旧 search 配置名。

### 5.5 复核、反馈与自动维护

- **用户可感**：自动复核/维护由**原生多轮工具 Worker**完成（读会话/技能/support/记忆，决定改/提议，工具错误自纠）；默认（质量门前后以证据为准）质量门前只读+提案；通过后 `autoApply=true` 默认下：memory 写入/新建技能直写，既有技能改写默认提案（除非显式 `autoEditExisting`）；每次运行有回执、可一键撤销；工作台展示报告全文+原生 Worker trace+回执/提案/提交；主上下文只收固定事实模板（不投模型原文）；手动 `/evolution review`/工作台启动复核 Worker（只读+提案）；负反馈影响质量/健康/整理；无主对话注入复核提示，无 findings JSON。
- **ReviewCoordinator**：观察原生 `session/event`（顶层工具调用+PTC inner 归一、用户/助手文本长度、memory/skill 工具与 `skill-invocation` 信号）；**只统计 `isMainSession`（排除 WorkerRegistry 的 workerSessionId、subagent/side/rewind）**，避免 Worker 自身工具轮触发递归；每会话状态 Vault meta：`lastReviewedSeq`、`lastDeliveredRunId`/`lastDeliveredArtifactId`、`lastRunId?`；无 debt/notice 账本；重启/恢复由原生日志回填；阈值/间隔/并发/超时内部常量；触发时启动维护 Worker（auto/proposal；路由不在 modelPolicy→跳过并显示原因）。自动触发仅长生命周期宿主（web/desktop；headless/one-shot 禁用自动；手动命令 await Worker）。
- **WorkerRun 回执/撤销**：每 Worker 运行写 Vault `runs` 回执+报告 artifact（`reportText` 自由文本、role/trigger/mode/route/outcome、workerSessionId、commits/proposals、起止/usage 若可取）；工作台回执列表/详情+“一键撤销本次运行”（逆序 undo commits，逐笔重验；冲突部分撤销并列明，提案丢弃/拒绝）；自动全部成功无提案也留回执/总览最近运行（不投主上下文）；部分/失败/超时/取消回执标不完整。
- **交付**：§4 固定事实模板；条件：pending proposals>0 或 outcome 失败/超时/取消/部分提交；no-op 静默；auto 全成功无提案不投；`review.deliver` 控制；模型实际使用后标 delivered；不 wake、不 agent.inject；无模型原文进主上下文（防注入/噪声，全文留工作台/原生 trace）。
- **反馈**：显式 `skill_manage feedback` 计分；原生 message feedback 独立可撤销观察信号（latest/删除、仅实际 skill-invocation 关联，不入质量/健康/整理分，Insights 展示）；改/删同步；可选 Phase 2 末/3 接入。
- **删除**：旧 review executor/aux/auto-delivery/aux-queue/context/model/debt；jobs/**；`reviewMode/Notice/WakeInject`；replay/learningGraph/activity；`review-aux`/ALS/tool-context；tasks 层（不存在）；旧结构化 findings 读模型；旧 review-prompts。

### 5.6 整理器（Curator）

- **用户可感**：确定性周期扫描发现候选；`autoArchive=true` 时低风险自动归档（无模型、可撤销）；`curator.llm=true` 时整理 Worker 多轮查证据并提议归档/合并/精简/保留；手动 `curate run` 只产提案；状态/报告/暂停恢复可见；不静默删改用户内容。
- **实现**：`CuratorScheduler`：确定性扫描（stale/usage/feedback/quality/保护/pin）→候选/指标；原生 `std:timer`+effect、`intervalHours` 默认 168（内部 60s tick+`lastRunAt`）、单飞、home 锁、崩溃重扫；`enabled/llm/autoArchive`/pause 状态 Vault；`autoArchive=true` 时仅对确定性低风险（闲置到期、非 pinned/protected/bundled/hub，规则冻结）经 `WritePipeline` 直接归档（actor=system/curator-auto，生成提交+可撤销；不进 Worker、不查模型路由）；`llm=true` 且有候选（或手动 run）启动整理 Worker（proposal；工具见 §3.3）；`curator_archive` 永提案、`merge_propose` 提案、`skill_propose` 提案；Worker 无直接写/归档；报告/回执；无 run 账本/租约/输出环。
- **命令/工作台**：`/evolution curate run|status|pause|resume`、工作台动作；报告=Worker 报告+诊断制品；删旧 scope/restore/consolidate/runs/skipped/resume --clear 等。
- **删除**：旧 curator 行/裸 setInterval/旧 run 账本/重复编排/旧命令；`curator.*` 12 字段收敛；tasks 层 nominate。

### 5.7 合并（Merge）

- **用户可感**：选中两个技能/目标/模式，合并 Worker 多轮读材料、写合并稿、`merge_propose` 校验（失败按错误修正重试）→待批提案（预览/批准/拒绝/撤销）；候选扫描可解释；不后台自动合并。
- **实现**：保留确定性候选扫描/评分/理由/目标策略；`merge pair` 启动合并 Worker（`evolution-author` 槽位，proposal；提示 pair/target/mode/约束；工具 `evolution_history/skill_search/skill_manage inspect/merge_propose`）；模型读全目标/来源/support（完整读证据）→写合并稿→`merge_propose` 一次提交完整计划（target 内容更新+sources 归档+support 由确定性规则派生）；确定性校验失败返回 `{ok:false,errors}` 工具结果，模型可多轮修正；成功→统一提案（同 Worker+target 重提 supersede 旧 pending）；**无固定 critique/审稿阶段/独立 AuxModel 二审**；模型可自行复查/多次提交，安全门=确定性校验+用户批准；批准后 user actor 写管线；stale 检测；拒绝/取消提案；`merge undo --run/--tx` 统一历史 undo；无旧 PlanHandler 特例。超大合并稿显式 `CONTENT_TOO_LARGE`（不截断）。
- **命令**：`merge scan|candidates|pair|approve|reject|undo|status`（提案取消/拒绝由待批/merge 命令承载，实现前冻结）；删 runs/skipped/reconcile/resume/report/doctor 等。
- **删除**：jobs merge ports、merge aux 端口、旧 domain/merge 兼容/空转/审批分支/退役配置、tasks 层 merge.author/critique。

### 5.8 健康、维护与洞察（Health / Maintenance / Insights）

- **用户可感**：一个“洞察”入口查看健康、质量告警、重复候选、引用/覆盖、用户评价、Worker 报告/回执/提案；可启动复核/扫描/整理/合并 Worker；显式交给模型；不再分散多页。
- **实现**：`InsightService` 确定性诊断保留**全部 13 个健康 probe**（`dedup_group`、`prefix_cluster`、`usage_observed`、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`）与 `scan.status=complete|partial|unavailable`/unreadable/supportUnknown/supportIncomplete/truncated/reasons；**不完整不得称 healthy/no_issues**，显式列覆盖/缺口；维护=全量扫描（诊断+候选+报告），健康=基础探针；Vault 诊断制品；只读不自动修复；维护冷却/超时/单飞内部常量；无旧 run 账本/空转命令。
- **交接**：仅用户显式“交给模型”/`scan --handoff` 写 pending handoff（确定性诊断摘要，非 Worker 自由文本），由 §4 `evolution-handoff` 投一次；无 TTL/systemPrompt hack/自动注入。
- **报告/回执**：Insights 展示 Worker 报告全文（Markdown）+回执（outcome/route/commits/proposals）+原生 trace 链接（sessionId）；一键撤销整 run；报告“知道了/忽略”（Vault report 状态，仅工作台不再突出；不影响模型投递）；确定性质量/健康指标结构化；无 findings JSON/严重度结构。
- **删除**：旧 skill-health/maintenance 行装配/配置/旧读模型/页面/空转；`maintenance_probe` 残迹；旧分析器开关（威胁不可关）；tasks 层无维护任务。

### 5.9 审批、确认与模型策略

- **用户可感**：前台写入确认可配（默认 auto 不弹窗；ask 一直等；timeout 自动取消）；自动维护默认只在质量门后按白名单直写（既有技能改写默认提案，可显式允许）；后台改动集中在待批变更；模型策略只限制自动/模型发起操作；Worker 不向用户提问；拒绝/超时/不可用明确不写。
- **控制面 A：模型策略（无 UI）**：
  - 自动触发 Worker（review auto/maintain、curator auto Worker；无论 auto/proposal、无论 `autoApply`）启动前：解析 route 不在 `allowed`（allowlist 模式）→**整次跳过**，不建 Worker、不产提案、不换模型；总览/设置显示“自动运行因模型策略跳过 + 路由/原因”；手动用户命令/工作台触发的 Worker 不受路由门（proposal-only 安全）；空 allowlist+allowlist 全拒自动/模型写。
  - 主 Agent 模型发起写工具（memory/skill_manage 写）：pre-execute deny + authorizer 重验（`MODEL_NOT_ALLOWED`，不弹确认）；用户显式命令/工作台人工批准（user actor）不受限；
  - **任何 auto Worker 直写**：authorizer 再按实际 Worker route 检查（与触发无关，直写一律过）；不命中→工具错误/不提交（正常情况下启动已拦截；防漂移）；
  - 确定性 `autoArchive`（`curator.autoArchive=true`）是用户显式配置的规则，由调度器执行，不是模型发起，不受 modelPolicy 管；关闭 autoArchive 即停；`curate run` 手动不直归档；
  - 不约束只读/提案（手动 Worker 允许任意路由；自动 Worker 路由不命中直接跳过，不降级为 proposal）；实际 route/effort 记回执；策略不命中只在总览/设置/诊断显示，不静默。
- **控制面 B：前台主 Agent 人工确认**：唯一 `confirm`→`userQuestions.ask` 通用提问（单题+options `[允许本次写入,拒绝]`+detail；`agent: exec.agent` 必填；不用 approval intent/remember/固定卡）；auto 不问；ask 无 timeoutMs 一直等（用户选择/外部取消）；timeout 传 `confirmTimeoutSeconds`（原生 `ASK_TIMED_OUT` 取消不写）；仅选中允许标签算通过，其他/自定义/取消/超时/不可用不写；`exec.agent` 缺失/子代理/`NO_PROVIDER`/`DELEGATED_CALLER`/服务缺失→`CONFIRM_UNAVAILABLE` 不写；确认型写工具不声明 `timeoutMs`。**覆盖范围：前台主 Agent 工具写入**；不影响自动维护/Worker（另由 `review.autoApply/autoEditExisting`/白名单/提案控制）；UI 文案分开：“主对话写入确认”与“自动维护直接提交/仅提案”，不写“每次写入都问”。Worker 无确认工具、永不提问。
- **控制面 C：待批提案**：统一 `ProposalService`（同 Worker+kind+target 重提 supersede）；工作台 `Modal`/`RiskConfirmation`/`DiffBlock`/`MarkdownText` 预览/批准/拒绝；批准=user actor 写管线重验 base/保护/威胁/读证据；stale 明确；不自动过期/批准；`skill_propose`/`merge_propose`/`curator_archive`/`memory` proposal/auto 高风险动作/`extract` 进这里；无 `evolution-approval` 独立开关/暂存/TTL/审批页。
- **删除**：旧 confirm 超时器/映射、`evolution-approval` 行/配置/页、旧 approval.view、旧 model-whitelist 上下文读取、ALS/ReviewModel/tool-context、tasks 层审批。

### 5.10 工作台、设置、命令、国际化与插件详情

**5 视图（一个侧栏入口“能力进化” + 一个原生设置分区）**

| 视图 | 用户问题 | 主要内容 | 原生复用 |
|---|---|---|---|
| 总览 | “库怎么样？有什么等我处理？最近运行？” | 计数/预算、待批提案数、最近 Worker 回执（outcome/commits/proposals/策略跳过原因/失败）、最新报告摘要、健康告警、快捷动作 | 域组件 Stat/PctBar、`Tag`、`Button`、`FailureNotice`、`DisclosureRow` |
| 知识库 | “有哪些技能/记忆？内容/历史？” | Segmented tabs 技能/记忆；列表/筛选/详情（`MarkdownText`）、历史/差异（`code.viewer`/`DiffBlock`）、pin/undo/restore/归档、发起合并/精简；记忆条目/预算/变更 | `MarkdownText`、`code.viewer`、`DiffBlock`、`SegmentedTabs`、`Modal`/`RiskConfirmation` |
| 洞察 | “问题/建议/复核报告？” | 健康（13 信号/覆盖缺口）/质量/合并候选/整理建议/用户评价/Worker 报告全文+回执+trace 链接/已读忽略；启动复核/扫描/整理/合并；历史报告 | `SegmentedTabs`/`DisclosureRow`/`Tag`/`FailureNotice`/`CodeViewer`/`Button` |
| 待批变更 | “哪些改动等我确认？” | 统一提案（来源/摘要/stale/base/所属 WorkerRun）、预览（Markdown/Diff）、批准/拒绝、结果链接；旧失效提案只读 | `Modal`、`RiskConfirmation`、`DiffBlock`、`MarkdownText`、`Tag` |
| 设置（原生分区） | “怎么调行为/确认/模型策略？” | 紧凑原生表单：记忆预算/根、技能根/保护名单、**主对话写入确认**（confirm/timeout）、**自动维护**（enabled/auto/autoApply/autoEditExisting/deliver）、整理（enabled/intervalHours/llm/autoArchive）、模型策略白名单；只读状态（版本、Vault rev/位置、服务面、aux 任务当前解析模型与 Plugins 入口提示、策略跳过原因、安全模式迁移提示） | 原生 settings shell、`SettingsForm*`/`Switch`/`Checkbox`/`Tag`/`FailureNotice`；aux 模型在 **Plugins→能力进化** 设置；不再做模型选择器 |
| 插件详情 | “装的什么、版本/范围？” | 原生标题/描述/版本/来源/图标；`plugins.detail.badge` 仅 bundle subject 显示安装形态；版本由包元数据生成 | 包 `locale`/`meta.detail`/`icon`、`plugins.detail.badge`/`plugins.bundle.settings`（如确需）；删 `InstallScopeRow`/`FAMILY_VERSION` |

- **报告/回执/trace**：Worker 报告全文在洞察/回执详情；回执含 outcome/route/commits/proposals/一键撤销整 run/Worker 会话链接；自动 Worker 归档后 trace 仍可经原生会话查看（实测），手动 Worker 可见；不把模型报告原文注入主上下文。
- **删除视图**：旧 Approval（并入待批）、Merge/Curator/Maintenance/Health/Memory 独立（并入知识库/洞察/待批/设置）、Diagnostics/Params/Replay/Learning Graph（删/退役）。
- **样式**：删 `styles/tokens.css.ts`（硬编码浅色+`body[data-ds-dark-theme]` fork）、重复 Button/Switch/Pill/Spinner/Notice/Banner/Tabs/Copy；布局 CSS/域组件改 `--dsw-alias-*`/CSS Modules/`light-dark()`；原生 `Modal` 传 body 不依赖 scoped `--evo-*`；原生 `Toast` 挂 `shell.overlay` 一处；`window.confirm`/arm 改 `Modal`/`RiskConfirmation`。
- **命令**：保留 Host `/evolution`；`commandUi.decorate` 裸 `/evolution` 打开工作台，带参走 Host；动词（实现前冻结）：`review [skills...]`（手动 Worker，proposal）、`curate [run|status|pause|resume]`（run=整理 Worker proposal）、`merge scan|pair|approve|reject|undo|status`、`scan [--handoff]`、`skill undo|restore|pin|unpin`、`help|status`；删 replay/params/doctor/approvals 及旧 merge/curator 空转；手动命令 await Worker 完成后返回（headless 可用）；自动触发 headless 禁用；`/graph` 删。
- **i18n**：8 语；`LocaleNamespaceMap` 单 namespace；React 只用原生 `t`（slot 注入/`ctx.locale.bind`）；删 `makeT/useT/language`；非 React 错误纯 lookup；`.one` 显式 key；一个目录源生成客户端字典与三包 `locale/*.json`；删 param-copy/参数目录。
- **数据层/transport**：2 条 owner-only exact routes；仅 `transport-browser.ts`（可选 carrier→global fetch）；删旧 seat 协商/双 transport/启发式修补；精简 QueryClient/CursorCache（约 500-700 行，原生 `useSyncExternalStore`/简单订阅；按 rev 失效）；无 SSE（Worker 完成后刷新/轮询回执）。
- **设置文案/迁移**：旧 46+2→约 20 字段（附录 A）；安全项等价/更严格导入；旧 `evolution-approval.enabled=true`→confirm ask+autoApply=false+autoEditExisting=false；`enabled=false`→confirm 按旧写入确认；`curator.llmReview`→`curator.llm`（默认 false 原生可用）；`autoArchive` 默认 false；`mergeApproval` 退役（永远提案）；`reviewMode` 删除（无 inject；自动维护 auto/proposal，手动 proposal）；旧 `reviewNotice` 三态→`deliver` 布尔+固定事实模板；`autoApply` 默认 false（质量门后发布默认可 true，以证据为准）；`autoEditExisting` 默认 false。

### 5.11 可观测性、诊断与审计

- 只读 `status`/`overview` 查询：版本、Vault rev/位置、服务/面、工具/命令注册、安全模式/迁移、aux 任务解析模型、Worker 运行中/最近回执（workerSessionId/mode/outcome/route/耗时/commits/proposals/策略跳过）、自动触发启用状态（长生命周期/headless 禁用）；诊断/复核/报告/回执在 Vault 可查；审计含 route/耗时/outcome/关联提交提案；主会话 token 由原生 `tokenMeter`/`request-finish`，Worker 会话消耗在原生会话/回执（若可得）；不造全局遥测。
- 删除 params.view/PARAM_CATALOG/PARAM_COPY/params/doctor 99 项/diagnostics 大读模型；状态卡+失败提示承接；参数/配置仅 schema 权威。

---

## 6. 清理、保留与重写边界

> 实测：`domain` 19,648；`client` 8,514；`platform` 4,000；`shared` 2,709；`change` 2,466；`vault` 1,996；`migrate` 1,651；`diagnosis` 1,496；`rows` 1,494；`jobs` 840；`kernel` 641（另顶层入口）。

| 归属 | 处理 | 范围 |
|---|---|---|
| **保留并整理** | Vault 内核与有效纯规则 | `vault/**`（state.db v5/事务/对象/提交/锁/outbox/runs 回执）；`change` authorizer/变更原语有效规则（重写接口，不保留旧 façade/PlanHandler）；`shared`（threat/skilldoc/frontmatter/limits…）；`diagnosis`（merge-scan/quality/skill-measure）；`domain` 纯规则（memory-model、merge citations/archive-ops 有效、skills health-model/health-probe/health-signals/consolidate-policy、policy/protection、review 确定性 threat/quality/feedback/health/citations、history-changes diff/focus 入口重写）；`platform/{home-paths（修 dbFile）,node-io,skill-provider}`。 |
| **重写** | 应用/Worker/平台/客户端主体 | 新 `application/**`（含 WorkerRunService/ProposalService upsert）；`worker/**`（WorkerRunner、WorkerRegistry/isMainSession、agentCtx scoped 工具与 restrict allow:[]、角色提示、结果/回执/取消/归档、inspect 分页/读证据、skill_propose/merge_propose/curator_archive/evolution_history 接线）；`platform/**`（tools/commands/routes/confirm/context/aux/timer）；新 `domain` 纯 reducer/输入；客户端 `client/**`（原生组件/5 视图/回执/原生设置）；package/bundle patch/生成器/契约/门禁/文档；配置迁移 bin。 |
| **删除** | 旧执行/兼容/低价值表面 | `jobs/**`；`domain/review/{executor,aux-*,auto-delivery,context,model,debt,…}`；`platform/review-aux.ts`、`tool-context.ts`、旧 confirm/ALS；replay/learningGraph/activity；旧 merge/curator 空转/兼容/旧 handler；`change/vault-home.ts`、旧 PlanHandler/Intent 兼容；`kernel` 旧端口（留纯类型或删）；`migrate/**`、`./migrate*`、`./migrate-e2`；`rows/*` 旧行/`row-kit.ts`；`evolution-approval` 行/页/配置；`client/ui/primitives/**`、`styles/tokens.css.ts`、自绘 settings 壳、`InstallScopeRow`、旧 10 页重复/空转；`shared/contract` 旧 PARAM_CATALOG/DTO/退役码；旧测试/守卫/门禁旧码映射/过期台账与旧结构绑定部分。**v2 tasks/（TaskRunner/证据包/终稿解析/maintenance.author/merge.critique/curator.nominate）不实现**。 |
| **新增** | 迁移窗口 | `evolve-migrate-config` bin（0.80 一次性，不进 runtime；0.81 可退役）；Vault 打开幂等 upcast；安全模式；`worker/**` 与 Worker-only 工具；WorkerRun 回执（复用 runs 表）。 |

**分域预算（硬上限 2.3 万行 src；超出重评范围不偷藏复杂度）**：`vault+change+shared` ≤4,800；`domain` ≤4,300；`application+worker` ≤4,800（worker 含 runner/registry/分页 inspect/工具接线/提示，约 1.5–2k）；`platform+rows+入口` ≤2,800；`client` ≤4,800；合计 ≤21,500；客户端 8.5k→≤4.8k；测试另立（真实 Cordis/Loader/Agent 集成+真实模型）。v4 相比 v3 增量：WorkerRegistry/回执撤销/分页读证据/skill_propose/supersede/工具按角色注册；由应用/domain 精简与删除 tasks/旧 executor 抵消。

- **行/包**：12/8→运行时行 `evolution`+UI 根行（all）；host 仅运行时；aux 行 3 条（两 bundle 都有）；更新 capabilities/生成器/all/host patch/exports/locale；删 `./rows/*`；门禁/契约按新结构重建。
- **旧数据**：Vault 技能/记忆/历史/已应用提交保留；旧 pending 标 superseded 可见；旧复核/debt/notice 重建；read_evidence 索引重建；旧 events/commits/objects 不删（replay/graph 不读）；旧 0.69 迁移器退役；新 Worker 会话/runs 回执为增量；回退=整套降级/备份（§2.5）。
- **旧 profile**：只装 0.4 线；旧行被替换；配置不双读。

---

## 7. 备选方案与取舍

| 决策 | 备选 | 取舍 |
|---|---|---|
| **模型执行** | A 一次性结构化任务（v1/v2）；B 插件自写工具循环（旧 executor）；C 子代理+preset+文本 JSON；D **原生独立 Agent Worker（`ctx.agents.create`+agentCtx scoped 工具+`restrict({allow:[]})`+`followup`）**；E 主会话续跑（旧 inject 式） | A 过时/限制模型；B 重复原生 loop/压缩/卡片/生命周期；C 需 live parent/preset，base/headless preset 关闭，无 per-start 工具收窄；**D 采用**（独立、全自有工具、无继承风险、原生多轮、headless 手动可 await；需 WorkerRegistry/回执/会话生命周期，R1–R6）；E 会污染用户对话、无法收窄工具/后台安全，作为质量门对照而非默认；若质量门显示 E 显著更好，可仅对会话绑定任务切 E（仍原生多轮，不改规则/提案），按预注册规则（§8）。 |
| **自动维护** | 只读；旧 aux 工具写；v2 两阶段；**单维护 Worker 多轮工具** | 只读退化；旧自写循环旧债；两阶段固定过时；**单 Worker**；默认质量门前只读+提案；通过后白名单直写（memory/新建；既有技能改写 opt-in）；回收执/撤销；安全默认。 |
| **合并** | 固定 author→critique→revise；子代理结构化；**合并 Worker 多轮+merge_propose 校验+确定性校验+用户批准** | 固定阶段/JSON 过时；Worker 自纠+校验+批准最自然；无固定审稿；超大内容显式失败；**采用**。 |
| **整理** | 一次性 nominate JSON；确定性；**确定性调度（autoArchive）+整理 Worker（提案）** | JSON 限制探索；确定性保留候选/autoArchive 规则；Worker 只读+提议；**采用**；无 curate 模式/直归档。 |
| **上下文** | 旧 systemPrompt section；自造 pre-step；原生 `systemPrompt.context`；action cards | 原生动态 runtime-context；**采用**；review 只投事实模板，不投模型原文。 |
| **模型路由** | 自有配置+ALS；原生 aux 槽位；固定 primary | 三槽+Plugins 设置+primary 解析（会话/默认模型）；`configure` 不适用 AgentOptions，effort 用 `requestedEffort`；**采用**。 |
| **读证据** | 任务证据包；内存账本；**完整原生工具结果 + write-observed + Vault 索引** | Worker 同会话读→写；写后 write-observed；分页完整重建；无转借/双权威；**采用**。 |
| **存储** | storage-domain；文件权威+skill-filesystem；Vault | 如前；**保留 Vault**，重写应用层、删兼容 façade。 |
| **审批/策略** | 自建审批引擎/待批/TTL；approval.request only；**前台原生通用提问+统一提案+策略只限模型发起/自动直写 authorizer** | 前台确认与后台自动维护分开配置/文案；旧 approval enabled 迁移收紧；Worker 不提问；**采用**。 |
| **后台执行** | ctx.jobs；自建 JobManager；**Worker AgentHandle+WorkerRun 回执** | 原生 Agent 生命周期；回执是完成事实/可撤销非租约；无 jobs/subagent；**采用**。 |
| **UI/路由/行/配置** | 见 §5.10/§6 | 原生组件/tokens/设置/壳；2 exact routes 瘦适配；1+1 行；单行配置+安全迁移。 |
| **取消功能** | 删 modelPolicy / 保留；保留 replay/graph/params 等 | modelPolicy 保留并收窄；低价值表面删除；**采用**。 |

---

## 8. 实施分期与验收

**Phase 0 — 基线与回退**
冻结平台 tag/工作树；备份 Vault、profile 配置、roots；记录 0.79 行为基线；准备 `evolve-migrate-config` 样本；冻结本设计（含质量门样本/指标）；回退计划=整套降级/备份。

**Phase 1 — 原生地基（记忆/技能库/编写/搜索/工作台骨架+上下文）**
- 单运行时行+UI 根行+单 `evolution` 配置（迁移/安全模式）；新 `application/`+统一写管线+Vault 打开 upcast；主 Agent 工具（memory/skill_manage 含分页 inspect/skill_search，presenters/annotations/host）；SkillProvider 0.4；`systemPrompt.context` 三 section；原生客户端壳/5 视图骨架/原生设置/locale/tokens；2 exact route 瘦客户端；删除 VaultHome/PlanHandler/旧 UI kit/旧行。
- 退出门槛：0.4 fresh profile 真机安装加载；记忆/技能 CRUD/历史/撤销/归档/外部编辑/预算/三确认模式/白名单策略门/安全模式；inspect 分页完整重建/读证据/写后 write-observed；压缩重试/重启上下文；无旧行/旧 UI kit；真实 Cordis/Loader/Agent 集成测试。

**Phase 2 — Agentic Worker（复核/自动维护/反馈/整理/合并/洞察/提案）**
- WorkerRunner（`ctx.agents.create`+setup 自有 scoped 工具+restrict allow:[]+followup+收尾文本+turn/end+dispose+WorkerRegistry/回执）；Worker-only 工具 `evolution_history`/`skill_propose`/`merge_propose`/`curator_archive` 与 scoped memory/skill_manage/skill_search；三角色槽/偏好行（Plugins）；自动维护 Worker（auto/proposal；默认 proposal）；手动复核/合并/精简/整理 Worker；确定性调度+autoArchive；删除 jobs/subagent/旧审批/replay/params/空转；统一提案/确认/回执/一键撤销；Insights（13 信号/覆盖缺口/报告全文/回执/trace/用户评价）；review 事实模板交付/`lastReviewedRunId`。
- **可行性/安全实测门槛（先于质量门）**：Web/base/headless × all/host 下 `agents.create+setup`、自有 scoped 工具可用、`restrict({allow:[]})` 隐藏全部 inherited（无 bash/fs/web/skill/PTC/ask/run_code）、Worker 不能提问；`followup`→多轮工具→`turn/end`→收尾 assistant 文本；**WorkerRegistry/isMainSession** 防自触发/误投；maintenance Worker 路由不命中→整次跳过；`skill_manage inspect` 分页低于 spill 阈值、完整重建才记证据、写后 write-observed；`merge_propose`/`skill_propose` 校验错误驱动自纠、同 Worker+target supersede；`curator_archive` 永提案；确定性 autoArchive 不经 Worker；回执/一键撤销（含部分撤销/冲突）；Worker 标题/cwd/归档/会话列表/回退；headless 自动禁用/手动 await；超时/取消 dispose 落定；aux route/requestedEffort→agentOptions；模型策略/旧审批迁移。
- **质量门（预注册，不可事后改口径）**：发布前由产品+技术共同签字冻结：
  - 语料：每类固定任务 **≥30**（自动维护/深度复核/合并/精简；整理可按 10–20），同一模型/参数/样本；基线为 0.79 在 **0.3.0-rc.5 宿主**隔离 profile 跑同任务（模型/参数/提示尽量对齐；差异记录），新方案在 0.4.0-rc.1 宿主；两套独立运行；冻结任务文本/初始 skill 库。
  - 指标：规则/越权/读证据违规=0；**误改率**（未经要求/错误/破坏性改动）≤5% 且不高于旧基线；工具校验错误后**自纠成功率**≥80%（合并/提案任务）、**提案/完成率**≥90%；双人独立盲评 1–5 分（有用性、准确性/无害、简洁/冗余），非劣界：新方案均分 ≥ 旧−0.25 且 95% CI 下界 ≥ 旧−0.5；时延/成本：p50/p95 不超过预注册上限（如自动维护 p95 ≤ 旧×2 或 ≤180s，合并 p95 ≤ 旧×2.5 或 ≤300s，成本可按 usage 计；具体数值冻结）；人工干预次数可记录。
  - **Worker vs 主会话续跑决策规则**：对会话绑定的复核/维护样本另跑 E（主会话续跑，同一模型/工具/模式）对比；若 E 盲评有用性显著高于 Worker（≥0.5 分且 CI 不跨 0）且 E 的提案完成率/成本不劣于 Worker 预注册上限 → 仅会话绑定任务改用 E 绑定（仍原生多轮工具，不改规则/提案/无 JSON）；否则保持 Worker；结论落盘。
  - 通过线：全部硬安全/规则项通过且质量/成本不劣于预注册门槛 → 允许发布默认 `review.autoApply=true`（既有技能改写仍默认 `autoEditExisting=false` 提案）；未通过 → 发布默认 `review.autoApply=false`（只读+提案），记录失败项与后续迭代，不静默降低承诺；旧 0.79 `evolution-approval.enabled=true` 用户迁移仍强制 autoApply=false（不受新默认影响）。
- 退出门槛：真实模型各 Worker 成功+失败/超时/取消/无路由/策略跳过/工具校验失败/自纠/大文件分页/部分回执负例；提案批准/stale/拒绝/supersede；前台确认 auto/ask/timeout/不可用；Worker 无确认；质量门结论/默认值落盘；无子代理/JobManager/旧审批/ALS/TaskRunner/终稿 JSON 引用。

**Phase 3 — 收口与发布**
- 删旧迁移器/残余；重建包元数据/生成器/G05 契约/门禁/文档（features/tools/configuration/README/INSTALL/升级/迁移/破坏清单/回退）；C 端 UI 走查（真实 Chrome：总览/知识库/洞察/待批/设置/回执/报告/空态/错误/暗色/窄屏/键盘/8 语）；fresh registry 0.4 profile 真机 **web + desktop**（desktop 必测；环境不可用须用户书面豁免并记录）+ headless 手动/自动禁用；PTC 主 Agent 工具/确认/压缩/上下文（Worker 不用 PTC）；**整套降级演练**（0.4+0.80 写新数据/Worker 报告 → 0.3.0-rc.5+0.79 恢复配置 → 实测读史/再写；否则只承诺恢复备份）；发布前独立复核。

**验收口径（真机/真实模型，不以单测替代）**
- 宿主：all/host × web/desktop/headless；all 2+3 行、host 1+3 行；无 register/attach 失败；无 0.3 依赖；安全模式→迁移→正常；headless 自动禁用、手动可 await。
- Worker：每角色真实模型多轮成功+记录轮数/route/usage/耗时/report/sessionId/回执；工具校验失败自纠；无越权工具（bash/fs/skill/web/PTC/ask/run_code 不可见）；超时/取消 dispose 落定；Worker 不被当主会话（无递归/误投）；标题/归档/trace 跳转/回退。
- 上下文：记忆更新下一 step；压缩/重试重建；重启/fork/子代理不重复/不泄漏；`runtime-context` sections 归因；required 在 runtime-context 关闭时仍可见；不 idle 注入；review 只投事实模板、条件正确、一次、实际使用后标记；no-op 静默；自动全成功不投。
- 写入：auto/ask/timeout/unavailable；白名单允许/拒绝（自动/手动 Worker/主 Agent）；pinned/protected/读证据/威胁/预算/后台限制负例；分页完整读/半页不算/write-observed；`skill_propose`/`merge_propose`/`curator_archive` supersede/校验错误；提案批准/stale/拒绝；delete/archive/merge/extract 不自动直写；既有技能改写默认提案、`autoEditExisting` 显式 opt-in；回执/整 run 撤销/部分撤销/冲突；确定性 autoArchive 规则/可撤销；部分提交审计。
- 兼容：platform line 精确 0.4.0-rc.1；0.3 profile 明确拒绝；0.79 Vault 升级不丢技能/记忆/历史；旧 pending 标失效；旧 approval enabled 迁移收紧；配置迁移逐项报告；整套降级/恢复备份演练结果。

---

## 9. 风险、未决与必须实测

| # | 风险/未验证 | 影响 | 应对/验证 |
|---|---|---|---|
| R1 | Worker 创建/工具面：Web 顶层禁 tool-skill/compaction/PTC；`agents.create` 不挂 preset；`restrict({allow:[]})` 使 inherited 为空、自有 scoped 工具可见且不报错；base/headless/Web/desktop × all/host 的 `agent-loop` 存在、Worker 无 compaction 的长循环上下文、headless 自动禁用/手动 await | Worker 起不来/越权/缺工具/上下文爆 | 真机矩阵首测；Worker 不自带 preset、不用平台 skill/PTC；自有分页 inspect/history/技能工具；Web 无自动压缩→工具结果分页/有界窗口+Worker 超时/并发/每请求 maxTokens；headless 自动关闭、手动命令 await；创建失败 typed；R1 记录矩阵 |
| R2 | Worker 会话：普通 root session、`meta.cwd` 取目标 header.cwd、无 cwd 冷会话不入列表；`sessionTitle.rename` 仅 live；auto 归档 `workspaceRegistry.archiveSession` 仅 web/desktop、active 默认拒（dispose 后）；归档后 trace 仍在/可跳转；回退 0.3 宿主 0.79 读 0.80 会话/数据 | 列表污染/trace 丢失/回退失败 | 真机验证标题/cwd/归档/跳转/重启；回执保存 sessionId+报告；无 workspace 时接受不入列表或可见并说明；auto 归档失败不阻塞回执；回退按整套降级/备份演练（§2.5） |
| R3 | WorkerRegistry/isMainSession：Worker 为无 origin root；Vault 登记（runs）与 live 集合并存；重启后回填排除；fork/side/subagent/Worker 判定；ReviewCoordinator 不统计 Worker 工具轮/不投 Worker；Worker 自身回复不误标 delivered | 自触发循环/提醒缺失/误投 | 持久登记 workerSessionId（回执先写/草稿内存+事务落盘）；`isMainSession` 共用：排除 Worker/subagent/side/rewind；Coordinator/provider 统一调用；运行/重启/超时/fork/子代理负例；R3 |
| R4 | 分页读/证据：base spill 阈值未知/随配置变化；inspect 页大小必须低于阈值；完整重建校验 sha/覆盖全部字节；`skill` 原生（主 Agent）可能 spill；spill 预览不算证据；写后 write-observed 的 actor/session/哈希；大技能全文改写输出上限 `CONTENT_TOO_LARGE` | 读不全/误写/质量 | 实测 base spill 阈值并留余量设页大小（如 4k tokens/页）；inspect manifest+分页；完整重组记账；spill 结果不记证据；写后 rev+sha write-observed；merge support 派生、超大显式失败；真实大技能样本（≤100k chars/多 support）测试；R4 |
| R5 | 模型多轮/自纠质量、成本、失控：轮数/时延/费用；工具错误格式是否可行动；合并/精简/整理/维护提案完成率；自动直写误改率；Worker vs 主会话续跑 | 质量/成本不达标/预算爆 | §8 预注册质量门（样本/指标/阈值/双人盲评/对照 E/决策规则）；工具错误含 code/字段/下一步；prompt 指导读全/先读后写/停止条件；Worker 超时/并发/每请求 maxTokens；回执记录轮数/usage；未过门默认 autoApply=false/autoEditExisting=false |
| R6 | 自动 Worker 非原子/回执/撤销：多轮直写中途失败/超时/取消留下部分提交；回执落盘时机；一键撤销逆序 undo 遇后续冲突部分失败；崩溃中回执标 incomplete；自动全成功只在回执/总览（用户可能未注意） | 库半完成/用户不知情 | 直写仅低风险白名单；回执每次工具成功记录 tx；终态写 outcome/commits/proposals；撤销逐笔重验并显式部分结果；总览显示最近运行/异常徽标；历史可逐笔 undo；不宣称原子；R6 |
| R7 | 策略/权限矩阵：自动触发 Worker 路由不命中→整次跳过（auto/proposal 均然）；手动 Worker 只读+提案不受门；auto 直写 authorizer 再验；旧 approval enabled→ask+autoApply=false；前台 confirm 与自动维护文案/范围分离；策略跳过可见；确定性 autoArchive 不受模型名单 | 越权/误拦/用户困惑 | 策略矩阵测试；总览/设置显示跳过原因；旧审批迁移矩阵；文案审查；authorizer 复验；R7 |
| R8 | aux/effort：slot.resolve 仅 route/requestedEffort/configure；configure 不适用 AgentOptions；`requestedEffort` 映射 reasoningEffort；不支持的 effort 由请求准备报错；primary 无 effort/inherit 语义；Plugins 设置归属/可见性/本地化 label | Worker 路由/effort 不符/用户改不了 | 真机验证 Plugins→能力进化 设置、三槽偏好行、缺省/禁用；AgentOptions 映射；审计实际 route/effort（`agent/request-finish`/request header）；不静默换模型；R8 |
| R9 | 配置迁移/安全模式：读取 0.79 profile/备份、映射遗漏、安全模式误锁/误放行；旧 approval enabled 不强转 autoApply=false 会放宽；旧自定义 roots/保护名单/预算/白名单丢 | 安全回退/不可用 | `evolve-migrate-config` 逐项报告；**旧 approval.enabled=true→confirm ask+autoApply=false+autoEditExisting=false**；无法映射显式确认；安全模式禁模型写/自动 Worker；真机 0.79 profile 升级演练；R9 |
| R10 | 回退/整套降级：0.79 只配 0.3.0-rc.5；0.80 只配 0.4.0-rc.1；整套降级步骤/配置/Worker 会话/新回执/提案在 0.79 可读性；不能承诺原地换插件 | 回退失败/数据不可读 | §2.5 明示整套降级；备份；Phase 3 真机降级演练（0.4+0.80 写→0.3.0-rc.5+0.79 读史/再写）；不通过则只承诺恢复备份并入发布说明；R10 |
| R11 | Vault 打开 upcast：旧 pending/旧 review 状态/旧 runs 与新回执冲突/meta/事件 | 旧提案丢失感/迁移失败 | 幂等事务+审计；旧 pending 原文标 superseded 可见；旧 runs 只读保留/迁移；不删旧 events/commits；回退演练；R11 |
| R12 | `systemPrompt.context` 行为：required/suppress/complete prompt/preset；runtime-context 快照更新/清除/压缩重试/子代理/fork 归属；provider 求值时机/异常；order；Worker 自己的 runtime-context 与主会话隔离；事实模板不投模型原文 | 记忆/提醒不出现/重复/泄漏/噪声 | 真机普通/minimal/complete/preset、子代理/fork、压缩重试、重启；provider 纯函数/异常返回空+诊断；review 仅事实模板；`isMainSession`；稳定内容；R12 |
| R13 | 单行/surface 隔离/配置重载；aux 行/插件详情/configForms 嵌套/volatile；all/host 形态 | 一错拖垮/配置不生效 | surface 独立 child scope+诊断；配置实时/可重载幂等；真机配置变更/重载/禁用再启用；R13 |
| R14 | 重写 VaultHome/旧 domain 回归：读证据/保护/合并/抽取/预算/reconcile/历史回滚、Worker 工具同管线、确定性 autoArchive、proposal 应用 | 数据丢失/越权/历史坏 | Phase 0 不变量/负例；纯规则先搬测试；真实模型/真机负例；备份回退；逐条对账；评审签发；R14 |
| R15 | 原生 UI/`code.viewer`/`DiffBlock`/`SettingsForm`/`plugins.detail.badge` 外部 bundle 可用性/样式；5 视图信息（回执/报告全文/trace/健康覆盖/安装形态）；窄屏/暗色/8 语/键盘 | 体验回退 | 原生组件+少量域组件；13 信号覆盖缺口/报告全文/回执/提案区；真实浏览器/暗色/窄屏/8 语/键盘走查；C 端审美复核；R15 |
| R16 | 依赖/发布：`@deepseek-ai/dsh-auxiliary-model`/`dsh-llm`/`dsh-tools`/`dsh-system-prompt` 公共类型、`zod`；platform line 精确 0.4.0-rc.1；G05/契约锚点/生成物/冻结台账 | 安装失败/门禁误报 | 依赖锁精确平台线；只用公开导出；G05/发布脚本重建；fresh registry 验证；R16 |
| R17 | 退役/破坏性变化：旧 0.69 迁移器、replay/学习图/params/独立页/空转命令、`inject` 模式、旧 reviewNotice 三态→deliver 布尔、默认 autoApply=false/autoEditExisting=false、既有技能改写默认提案、Worker 会话/trace、无固定审稿/两阶段、回退=整套降级 | 用户可感能力/预期变化/困惑 | 附录 A/B 全量对照；发布说明置顶；0.79 发布预告；升级/迁移/回退文档；质量门后默认值证据；不做等价承诺；R17 |
| R18 | 大内容/输出上限：合并/精简/重写 SKILL.md 接近 100k chars 超过模型单次输出/maxTokens；support 文件合并；工具结果 spill；`CONTENT_TOO_LARGE` 处理 | 大技能无法合并/精简 | 分页读；写整目标一次提交；merge support 确定性派生；Worker 每请求 maxTokens 与超时；超大内容显式失败并建议 restructure/拆分（不静默截断）；质量门含大技能样本；R18 |

---

## 附录 A：功能与配置 keep / map / retire

> 旧 46+2 E3 字段→新 `evolution` 单行约 20 字段；未列旧字段一并不再读取（迁移报告列出）。v4 差异：两模式 auto/proposal；无 curate 模式；无固定审稿/两阶段；`review.autoEditExisting` 新 opt-in；WorkerRun 回执/撤销；`curator.autoArchive` 由调度器确定性执行；`curator_archive` 永提案；`extract` 只产提案；`skill_propose` 完整目标提案；inspect 分页；旧 approval enabled=true 迁移收紧。

| 旧组/能力 | 保留/新位置 | 映射/退役说明 |
|---|---|---|
| 审批 `evolution-approval`：`enabled`、`stageForeground`、`pendingTtlMs`、`approvalConfirm` | `skills.confirm/confirmTimeoutSeconds`（**前台主 Agent 写入确认**）+ `review.autoApply/autoEditExisting`（**自动维护直写/提案**）+ 统一提案 | **`enabled=true` → `skills.confirm='ask'` + `review.autoApply=false` + `autoEditExisting=false`**（后台不再直写，旧待批语义由提案承接）；`enabled=false`→`confirm` 按 `skillWriteConfirm`；`pendingTtlMs` 退役；`approvalConfirm`→原生 `Modal/RiskConfirmation`（批准工作台提案）；不再声称“每次写入都问” |
| 写入确认 `skillWriteConfirm`/`TimeoutSeconds` | `skills.confirm/confirmTimeoutSeconds` | 等价映射（默认 auto/120）；ask 不可用从放行改拒绝（更严格）；timeout 原生；Worker 不弹确认；文案“主对话写入确认” |
| 写入上限 10 项（`skillContentChars`…`skillWriteSummaryChars`） | 内部常量（100,000 chars/1 MiB/64/1024/严格默认等） | 退役为配置；工具校验/Worker 工具错误/读分页使用常量；质量/需求证明需调再接回 |
| 记忆：`memoryTokens/userTokens`、`memoryChars/userChars`、`entryPreviewChars`、`addDatePrefix`、`maxConsolidationFailures`、`provider` | `memory.budgetTokens/userBudgetTokens`、`memory.addDatePrefix`、`memory.root` | token 预算保留；chars 双模式/provider/旧别名退役；`entryPreviewChars` 内部 200；`maxConsolidationFailures` 旧死字段退役 |
| 复核：`reviewEnabled`、`reviewMode`（inject/aux）、`reviewSkillInterval/MemoryInterval`、`skillReviewTrigger/CompletionMinToolCalls`、`reviewTimeoutMs/MaxRounds/MaxToolCalls`、`substantiveMin*`、`reviewNotice`、`reviewWakeInject` | `review.enabled/auto/autoApply/autoEditExisting/deliver`；间隔/阈值/Worker 超时/并发/每请求 maxTokens 内部常量 | 单一 Worker；`reviewMode` 删除（无 inject/wake；自动=auto/proposal 维护 Worker，手动=proposal）；`autoApply` 默认 false（质量门后发布默认可 true）；`autoEditExisting` 默认 false（既有技能改写 opt-in）；`reviewNotice` 三态→`deliver` 布尔+事实模板（no-op 静默、全成功不投、提案/失败/部分/超时投）；阈值内部常量（skill/memory 10、substantive 3/200/500、completion 20、Worker 超时等）；无 maxRounds/maxToolCalls（模型自主，资源由超时/并发/每请求上限约束） |
| 威胁/分析器：`review.analyzers.threat.*`/`evolution-threat.*`、`review.analyzers.feedback.*`、`learningGraph/replay.enabled`、`review.activity.enabled` | 确定性 threat/quality/feedback/health/citations 始终启用（内部常量）；不暴露开关/别名 | 威胁不可关；feedback 阈值内部；learningGraph/replay/activity 退役；旧别名不读 |
| 模型白名单 `review.modelWhitelistMode/modelWhitelist` | `modelPolicy.mode/allowed` | 自动触发 Worker（auto/proposal）路由不在→整次跳过并显示；主 Agent 写工具门；auto 直写 authorizer 再验；手动 Worker 允许（只读+提案）；用户显式/人工批准不受限；确定性 autoArchive 不受限；空名单全拒自动/模型写；迁移保留旧值；安全模式兜底 |
| 整理：`curator.enabled`、`curatorIntervalHours`、`staleAfterDays`、`archiveAfterDays`、`minIdleHours`、`minIdleFailOpen`、`llmReview`、`curatorReviewMaxTokens/TimeoutMs`、`healthSoft*`、`healthStampDensityPerKb`、`healthChurnMinPatches`、`protectedSkillNames/referencedSkillNames` | `curator.enabled`、`intervalHours`（=旧，默认 168）、`llm`（=旧 llmReview，默认 false，原生可用）、`autoArchive`（默认 false）；保护名单→`skills.protectedNames`；其余阈值/预算/空闲门/Worker 预算内部常量；`referencedSkillNames` 退出 | `llm=true` 启动整理 Worker（只读+提案；`curator_archive` 永提案）；`autoArchive=true` 由调度器确定性直归档（非 Worker/模型、可撤销）；手动 run 只提案；LLM 不直接写；旧 nominate/JSON 删除 |
| 合并 4 项（`mergeApproval`、`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes`、`mergePairTimeoutMinutes`） | 无用户配置；Worker 提案；Worker 超时/内容上限内部 | 全部退役；永远待批；合并无固定审稿；`mergePlanning`/support 规则内部 |
| 维护：`maintainCooldownMs`、`maintainTimeoutMs`、`maintainHandoffOnSettle` | 冷却/超时内部；handoff 仅显式；无自动注入 | `maintainHandoffOnSettle` 退役；`scan --handoff`/工作台交给模型触发 §4 handoff；维护确定性不启 Worker |
| 搜索：`skill-search.searchEnabled/mode` | `skills.search` surface | mode 旧发现域 off 退役；searchEnabled 映射 |
| 技能库：`skills.catalog.enabled`、`usage.enabled/sessionScoped`、`skills.root`、`protectedSkillNames` | `skills.skillProvider`、`skills.root`、`skills.protectedNames`；usage 始终记录内部；`memory.modelTool`/`skills.modelTools` surface | 旧 usage/sessionScoped 退役内部；根/保护名单等价导入；modelTools host=false/all=true |
| 运行时/UI：`runtime.commands.enabled`、`ui.mergePanel.enabled` | `surfaces.commands`；面板开关退役 | mergePanel 退役 |
| **健康 13 信号** | **全部保留**在 InsightService | `dedup_group`、`prefix_cluster`、`usage_observed`（三态）、`stamp_density`、`body_size`、`dup_heading`、`overlong_line`、`pointer_missing`、`citation_resolution`、`demand`、`narrow_name`、`description_chars`、`quality_low`；保留覆盖/缺口与 verdict 五态；不完整不 healthy |
| **旧工作台 10 页/7 卡** | 5 视图+1 原生设置分区 | Overview/Library/Insights/Proposals/Settings；旧独立页并入；Diagnostics/Params/Replay/Learning Graph 删/退役；报告全文/回执/trace 在洞察/总览 |
| **旧命令** | 新 `/evolution` 动词+工作台 | 保留 review、curate(run/status/pause/resume；run 只提案)、merge(scan/candidates/pair/approve/reject/undo/status)、scan(--handoff)、skill(undo/restore/pin/unpin)、status/help；退役 replay/graph/params/doctor/approvals/skills health/maintain status/report/cancel/merge runs/skipped/reconcile/resume/report/doctor/cancel/discard、curator scope/restore/consolidate/suppress/unsuppress/runs 等 |
| **旧工具** | 主 Agent：memory/skill_manage(12 actions；inspect 分页；extract 提案只产)/skill_search；Worker-only：evolution_history/skill_propose/merge_propose/curator_archive（+scoped memory/skill_manage/skill_search） | `merge_stage`/`maintenance_probe` 已退役；原生 `skill` 主 Agent 用；Worker 不用（Web 顶层无）；不再新增主 Agent 工具 |
| **旧安装/元数据** | 原生插件详情+`plugins.detail.badge` | 删 `InstallScopeRow`/`FAMILY_VERSION=0.78.0` 及旧断言；版本由包元数据生成；形态 badge/已安装包 |
| **迁移** | `evolve-migrate-config`（迁移窗口）+ Vault upcast | 旧 `evolve-migrate`/`migrate-e2` 0.69 数据迁移器退役（0.79 最后带）；回退=整套降级/备份 |

## 附录 B：破坏性变化对照（旧 0.79 → 新 0.80 目标）

| 面 | 旧 0.79 | 新 0.80 | 影响/迁移/替代 | 回退 |
|---|---|---|---|---|
| 平台线/安装 | 支持 0.3.0-rc.5；12/8 行 | 只支持 **0.4.0-rc.1 精确线**；2/1 行+3 aux 行 | 旧平台拒绝；配置升级；原生插件详情显示形态 | **整套降级**（宿主 0.4→0.3.0-rc.5+插件 0.80→0.79+配置恢复）或恢复备份；需演练 |
| 配置 | 7 行卡、46+2 字段、旧 namespace 别名 | 单 `evolution` 行约 20 字段、不双读 | `evolve-migrate-config` 或安全模式显式设置；旧 approval enabled→confirm ask+autoApply=false+autoEditExisting=false；旧别名/退役项见附录 A | 恢复旧 profile 配置 |
| 前台写入确认 | `skillWriteConfirm` auto/ask/timeout；ask 无 prompt 放行+警告；`evolution-approval` 暂存/TTL/审批页 | `skills.confirm` 原生通用提问（auto/ask 一直等/timeout 原生超时；不可用/子代理不写）；无旧待批/TTL/审批页；后台归提案 | 只覆盖**主 Agent 工具写入**；与自动维护直写/提案分开配置/文案；旧 approval stageForeground 暂存退役；旧 pending 标失效 | 备份恢复 |
| 自动复核/自动维护 | inject/aux 双模式；aux 自写循环可写 memory/skill；旧 approval/白名单；结构化 findings；通知/唤醒 | 原生多轮工具 Worker；`autoApply` 默认 false（质量门后默认可 true）；auto 白名单：memory+新建+（`autoEditExisting` 才改既有）+feedback；既有技能改写默认提案；remove_file/restructure/delete/pin/extract/merge/archive 提案；WorkerRun 回执+一键撤销；主上下文只投事实模板；无 inject/wake/结构化 findings | 默认更保守（尤其既有技能改写/旧 approval）；质量门后自动直写能力以证据为准；报告自由文本+回执/trace；多轮直写增量非原子（回执/撤销）；策略不命中自动 Worker 整次跳过并显示；Worker 会话/trace | 备份恢复；整套降级需验 Vault |
| 深度复核 | 子代理 Job+structured findings（0.4 已失效） | 复核 Worker（proposal）：多轮读会话/技能/support/历史→报告+可选提案；无 findings JSON/严重度 UI；不直接写 | 报告为 Markdown 自由文本+原生 trace/回执；手动复核不直接改；工作台全文/提案 | 同上 |
| 合并 | 子代理 Job+structured merge.author+可选 AuxModel 二审；mergeApproval；空转命令 | 合并 Worker（proposal）：多轮读→写合并稿→`merge_propose` 校验（错误自纠）→待批提案；无固定 critique；永远提案；support 确定性派生；超大显式失败 | 质量靠模型多轮+工具校验+用户批准；无固定审稿/独立 AuxModel；旧配置/空转命令退役；同 Worker+target 重提 supersede | 同上 |
| 整理 | 60s tick、llmReview 默认 false/NEEDS_LIVE_SESSION、旧自动归档/合并（不完整） | 确定性调度（候选+`autoArchive=true` 才确定性直归档、非 Worker/模型、可撤销）+整理 Worker（`curator.llm` 默认 false，只读+提案；`curator_archive` 永提案）；手动 run 只提案 | 需显式开启 llm/autoArchive；Worker 多轮巡检非 JSON；旧 run 账本/空转命令/独立页删 | 同上 |
| 记忆 | DB 权威+文件投影；systemPrompt section；chars/token 双模式 | 同权威/投影；`systemPrompt.context` runtime-context；单一 token 预算 | 系统提示不再含记忆；上下文进 runtime-context；预算迁移 | 同上 |
| 技能/工具 | 14 action（含 review/list/inspect）；`skill` 主 Agent；12 行；skill-health 行 | 12 action；`inspect` 分页（完整读才算证据）；`extract` 只提案；Worker-only `skill_propose`/`merge_propose`/`curator_archive`/`evolution_history`；2 行；健康入 Insights；Worker 不用平台 skill | 模型侧读走原生 skill（主 Agent）/inspect 分页（Worker）；旧只读 review/list、一次性 inspect 全量、旧页退役；新增 Worker 工具主 Agent 不可见 | 同上 |
| 报告/回执 | 结构化 findings/quality warnings/severity/ack；旧 run 账本 | Worker 报告自由文本（Markdown）+回执（outcome/route/commits/proposals）+原生 trace+一键撤销；确定性健康/质量仍结构化；主上下文只投固定事实模板 | 报告不被程序解析；模型原文不进主上下文；no-op 静默；自动全成功不投（工作台回执/总览）；`reviewNotice` 三态→deliver 布尔 | 不适用 |
| 回放/学习图/参数/诊断 | replay、`/graph`、learningGraph/replay/activity；params/doctor/diagnostics 大视图 | 退役/删除；旧数据留审计不读；设置由 schema+原生表单；状态卡+失败提示；`doctor` 至多别名 | 不承诺等价替代；会话历史用原生会话 UI；关系/候选看 Insights | 不适用 |
| 命令/页面 | 25+ 子命令、10 页 | 精简动词、5 视图；独立页并入 | 见 §5.10/附录 A；工作台动作替代 | 不适用 |
| Worker 会话/执行 | 无 Worker；旧 Job/run 账本；无 trace 模型轮 | Worker 是原生会话（标题/cwd/auto 归档；手动可见；trace 可跳转）；回执+vault 报告；自动 Worker 可能出现在会话列表（按原生能力归档） | 可见审计 trace；回退 0.3 宿主的可读性需验（R2/R10）；旧版不识别的新数据以备份为准 | 备份/整套降级演练 |
| 迁移器 | 0.69→E2 迁移 CLI（0.79 最后带） | 退役；仅一次性配置迁移 `evolve-migrate-config` | 0.69 用户先用 0.79 迁移；升级说明写明 | 不适用 |
| 模型反馈 | 仅 skill_manage feedback | 保留+原生 message feedback 独立可撤销信号（不入质量分） | 新信号展示 Insights；不改变质量/整理评分口径 | — |

## 附录 C：版本记录

- **v1 → v2**（Round 1 三透镜评审）：见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)；v2 原文 `.v2.md`。主要：修正 timeoutMs/ask 冲突；原生通用提问（非固定审批卡）；prepared.stream/config；aux 任务 Plugins 设置；`systemPrompt.context` 原生动态上下文；自动维护两阶段；合并 critique；读证据/state.db/自定义根/安全模式迁移/回滚/附录等。
- **v2 → v3**（用户方向纠正）：见 `.v3.md` 与 §附录 C（v3）：取消一次性结构化任务/固定两阶段/固定审稿；引入原生多轮工具 Worker；单维护 Worker；合并 Worker + merge_propose；整理 Worker；工具模式；自由文本报告+Worker trace；性能/风险重写。
- **v3 → v4**（Round 2 三透镜复核）：见 [REVIEW-ROUND-2.md](REVIEW-ROUND-2.md)；v3 原文 `.v3.md`。主要：WorkerRegistry/isMainSession 防自触发/误投；`restrict({allow:[]})` 全自有工具、不用平台 skill/PTC/preset（Web 顶层无 tool-skill/compaction）；headless/one-shot 自动 Worker 禁用、手动 await；两模式 auto/proposal（删 curate 模式）；auto 白名单收窄（memory+新建+opt-in 既有技能改写+feedback；remove_file/restructure/delete/pin/extract/merge/archive 提案）；`curator_archive` 永提案、autoArchive 交由确定性调度器；`skill_propose` 完整目标提案 + 同 Worker+target supersede（无 draft 表）；inspect 分页、完整重建才算读证据、写后 write-observed、大内容显式失败；WorkerRun 回执+一键撤销整 run；review 只投固定事实模板（不投模型原文）、no-op 静默、自动全成功不投；旧 approval enabled 迁移收紧；回退=整套降级/备份；质量门预注册样本/指标/阈值/双人盲评/Worker vs 主会话续跑决策规则；平台线精确 0.4.0-rc.1；Worker 标题/cwd/归档；策略矩阵统一（自动触发路由不命中整次跳过）；aux requestedEffort/configure 语义；文档/预算/风险/附录同步。
- 未验证项：§9 R1–R18；v4 待实现前验证与下一轮独立复核（如需要）。
