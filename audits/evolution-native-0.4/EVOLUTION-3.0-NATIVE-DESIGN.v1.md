# Evolution 原生 DSH 0.4 架构设计（v1）

- 状态：**v1 设计基线，待独立评审**（2026-12-27）。
- 目标平台：`dsh-v0.4.0-rc.1`，tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码树 `D:\dsh\_lab\dsh-040-rc1-source`。
- 插件现状：`@lmzhen/dsh-evolution*` 0.79.0，platform line `0.3.0-rc.5`，仓库 `D:\dsh\dsh-evolution-1.0`（本设计未写实现代码）。
- 证据记号：`[P]` = 0.4.0-rc.1 源码树（路径相对 `[P]/packages`）；`[E]` = 插件源码（路径相对 `[E]/packages/evolution/src`）；`[A]` = 插件 `audits/`。
- 前置事实：[A] `dsh-0.4.0-compat/REPORT.md` 已确认 0.4 移除子代理结构化输出协议、0.79.0 不能仅改声明兼容；本文件回答“那应该怎样原生地重做”。

---

## 0. 结论摘要

**Evolution 3.0 不再自带一个小平台，而是 DSH 0.4 原生能力上的「知识库 + 演化治理」插件。**

- **唯一持久权威仍是 Vault**：技能/记忆内容、内容寻址历史、提案、提交/回滚、读证据、技能反馈与使用记账、复核/诊断制品都在插件自己的 SQLite Vault；物化文件是投影。平台 0.4 的 `storage-domain` 没有多表事务/记录级 CAS，`ctx.fs` 默认沙箱拒绝写 profile home，session projection 不能由第三方追加事件且缓存可滞后，`skill-filesystem` 不扫描 Vault 根且无作者 API —— 这些都不适合替代 Vault（§1）。
- **所有模型判断统一成一次性结构化 LLM 任务**：通过平台公开的 `AuxiliaryModel.bindSlot` + `ctx.llm.prepareCall/stream`，输入由插件从 Vault 组装成有界证据包，输出按平台 `auto-review` 同款严格“最后一条 text 块 = JSON”协议解析并用 schema 校验。**不再有子代理、工具循环、JobManager、RunStore、ReviewExecutor**；0.4 删除 `outputSchema/structured` 因此不再是“破口”，而是旧执行模型整体消失。
- **所有模型可见的演化上下文统一走原生 `agent/pre-step` + `ContextFormed`**：记忆快照、复核提醒、维护交接不再改 systemPrompt、不再 `agent.inject/followup` 造用户消息、不再追踪 inbox claimed/discarded；上下文成为 Session 日志里可审计、可压缩恢复的 user-role context message（平台 `latest-reminder`/`runtime-context` 已确立此模式）。
- **写入门禁与确认改用平台原生语义**：硬限制用 `tools.guard`/`tools/pre-execute` deny；前台确认用原生 `userQuestions.ask` 的 approval intent（原生卡片、`timeoutMs` 原生超时、无自造 ConfirmTimer）；后台变更统一成**待批提案**，只在工作台确认后经同一条提交管线落盘。取消独立的“审批引擎 + 待批页 + TTL”。
- **UI 改用平台原生外壳与组件**：保留 `sidebar.panellist` + keyed `main` + `settings.section` 的官方扩展点；删除自有 tokens/dark fork、Button/Switch/Pill/Tabs 等重复原语、自绘设置头/滚动/安装范围行；改用 `ui-primitives`、`--dsw-*` tokens、`SettingsForm`、`Modal`/`RiskConfirmation`、`Toast`、`code.viewer`/`DiffBlock`、原生 `locale`，并收敛为 5 个用户视图。
- **结构大幅收缩**：12 个能力行（all）/8 个（host）→ **1 个运行时行 + 1 个 UI 根行**（host 仅运行时行，另 3 个平台 auxiliary preference 行）；单行嵌套配置替代 7 行配置；删除 replay、学习图 `/graph`、独立健康行、99 项参数目录/params 页、merge/curator 一批无账本的空转命令、旧 0.69 迁移器、自定义审批引擎、旧 UI 设计系统、旧 `VaultHome`/`PlanHandler` 兼容层。源码量从约 4.5 万行目标压到约 2.0–2.3 万行（客户端约 0.85 万 → 0.4–0.5 万）。
- **只支持 0.4 新体系**：不做 rc.5 双线、不保留旧配置名双读、不保留旧 `/evolution` 空转动词；已有 Vault 数据（技能/记忆/历史/提案）保留并做一次性状态/配置迁移；发布为破坏性大版本，变更说明写清设置重置与命令对照。

### 目标不变量（最高准则）

| # | 不变量 |
|---|---|
| I1 | **单一权威**：知识/历史/提案/反馈/复核/诊断审计只在 Vault（+物化投影）；会话事件只在平台 Session；不双写、不把平台可重建缓存当权威。 |
| I2 | **单一写管线**：所有内容写入（工具、命令、提案批准、恢复、整理、合并）走同一条 `validate → authorize → commit → project`；提案只是延迟的输入，不是第二套写入器。 |
| I3 | **单一规则实现**：预算、保护、威胁扫描、读证据、名称/frontmatter、合并/整理决策、质量/健康评分各只有一份纯实现；入口只传上下文。 |
| I4 | **模型调用在事务外**：LLM/文件/耗时操作不持数据库锁；写前按 base revision/CAS 重验；失败可重试且不产生“已写无历史”。 |
| I5 | **模型只做判断，不做工具探索**：每个模型任务是有界证据包 + 明确 JSON 输出契约的一次调用；确定性校验/规则永远在插件侧，不外包给模型。 |
| I6 | **失败显式、可预期**：超时、取消、无模型/无路由、输出不合 schema、确认不可用、证据超限都有 typed 结果；不空 catch、不静默截断证据、不伪造成功。 |
| I7 | **只用平台公开扩展点**：不依赖 `appendPluginRecord`、私有 Cordis 键、内部路径 import、平台实验包作为依赖；对平台的所有接触集中在 `platform/`。 |
| I8 | **模型上下文可审计、可恢复**：所有注入是带 `source + form` 的 Session 消息；快照按内容哈希/压缩存活状态重注入；不劫持父会话、不把状态藏在内存账本里跨重启。 |
| I9 | **生命周期单一 owner**：监听、定时器、AbortController、模型流、文件锁由插件 Fiber/effect 统一释放；后台任务不持久化“running”假状态。 |
| I10 | **删优先于兼容**：旧路径不是要保的功能就删除；不为旧名字加别名/双读/死开关。每个保留的配置项必须有真实消费者和用户可感差异。 |

---

## 1. 平台侧事实：哪些 0.4 能力决定架构，哪些不能用

> 以下均为 rc.1 源码核对结论；建议与事实分开标注。

| 平台机制 | 0.4.0-rc.1 事实（证据） | 对本设计的后果 |
|---|---|---|
| **AuxiliaryModel 槽位** | 第三方 bundle 可在激活时 `AuxiliaryModel.bindSlot(ctx,{id,label,defaultModel,defaultEffort,...}, page?)`；bundle patch 提供 `auxiliary-model-<task>` 偏好行（`name: '@deepseek-ai/dsh-auxiliary-model/slot'`）；任务出现在原生 Models/Plugins 设置中；缺省/禁用偏好行时用声明默认（`[P]/llm/auxiliary-model/README.md:62-66`、`src/index.ts:132-165`、`src/slot.ts:24-46`）。 | **采用**：Evolution 的三个模型任务用原生槽位选模型/推理强度；删除自有模型选择配置与读取路由逻辑。槽位只是偏好，不是授权（见下）。 |
| **原生 auto-review** | 只是 Auto 权限预设下逐工具调用的 LLM 授权门：固定 policy、无工具、严格 JSON、`AuxiliaryModel.bindSlot` → `prepareCall` → 最后一条 text 块 JSON 解析；仅一个 `auto` 预设注册者，实验包默认不装（`[P]/experimental/auto-review/README.md`、`src/index.ts:619-699,741-760`）。 | **不当作通用复核框架**；只借用其“aux 槽位 + 直连 LLM + 严格 JSON”模式。Evolution 自动复核是另一功能，保留自己的 prompt/validators。 |
| **子代理** | `startActivation` 只返回 `{output: ContentBlock[], diagnostic?, stopReason}`；无 `outputSchema/structured`，无工具白名单参数；agentPreset 需要 preset 服务且 base 默认关闭；`subagentModelSelection` 不约束程序化 activation（`[P]/subagent/subagent/src/types.ts:150-196,228-245`、`src/index.ts:229-272,631-637`；`[P]/subagent/tool-subagent/src/model-selection-settings.ts:35-85`）。 | **不采用子代理**：三个旧 Job 的真实需求都是有界数据上的判断/写作，不需要自主工具探索；见 §2 备选比较。 |
| **Agent 创建/团队** | `ctx.agents.create` 创建顶层空会话 Agent；`ctx.agentTeams` 只是活子代理树上的共享任务板，不执行/不分配（`[P]/core/agent/src/index.ts:79-84,368-383`；`[P]/team/agent-team/src/index.ts:91-163`）。 | 不采用；无多代理编排需求。 |
| **LLM 公开调用** | `ctx.llm.prepareCall(route, signal, configure)` → `prepared.stream(options)`；`AuxiliarySlot.resolve(primary?, signal?)` 返回 `{route, configure}`（`[P]/llm/auxiliary-model/src/index.ts:45-64,224-245`；auto-review 的实际调用 `[P]/experimental/auto-review/src/index.ts:674-699`）。 | 任务层唯一模型入口；平台 `auto-review` 的 `readDecision` 是现成协议范式。辅助调用的 token usage 不进 Session/tokenMeter，若需成本审计由 Evolution 在自己的任务记录里保存（usage 可用时）。 |
| **`ctx.jobs`** | 进程内、非持久化 JobRegistry；有 live owner/controller 才可 start；输出是字节环 + 最终字符串 `result`，无结构化载荷/恢复；jobs-local 重启即失（`[P]/jobs/jobs/src/types.ts:144-229`、`[P]/jobs/jobs-local/README.md:32,142`、`[P]/jobs/tool-jobs/src/index.ts:309-317`）。 | **不采用**：Evolution 的任务是短时有界单次 LLM 调用，结果权威在 Vault 制品/提案，不在进程内存；引入 `ctx.jobs` 会增加 owner/controller/notice 耦合而不带来持久性或结构化结果。若未来出现分钟级、流式进度、用户要求“后台任务列表可停”的多步任务，再单独评估。 |
| **Session projection** | 第三方可 `ctx.sessionProjections.register` 纯 fold 并可选 `wire` 给客户端；但**第三方没有受支持的持久化自定义 Session 事件类型**（`appendPluginRecord` 仅限仓库内实验包）；缓存可能滞后，不能用于门禁（`[P]/session/session-projection/src/index.ts:75-125,337-351,628-647`；`[P]/core/session-store/README.md:140,265`）。 | **不作权威状态**：复核/通知/使用/读证据/提案不搬进 projection。可选只读 UI 徽标/摘要投影以后再说，不进本期。读复核证据仍以 Vault + 原生事件为准。 |
| **sessionQuery / sessionSearch** | `ctx.sessionQuery` 提供 live 优先的精确读取/过滤/lineage trace；`ctx.sessionSearch` 提供有界子串/词项检索（只索引 title/user-authored/assistant/tool-call，tool result 默认关，可 `complete:false`，无调用者鉴权）；base 里 SQLite search 以 `openAt: never` 挂载，查询服务本身可用（`[P]/session-query/session-query/src/index.ts:159-214,288-367`、`[P]/session-search/session-search/src/types.ts:13-19`、`[P]/session-search/session-search-sqlite/src/extract.ts:26-36`）。 | **只读增强**：用于重启后的复核/活动回填、会话/子代理 lineage 判定、按会话查历史证据；不用于写入授权/门禁，也不镜像整份会话日志。 |
| **原生 message feedback** | 平台 `/feedback` 评分写入 Session 日志事件 `feedback/message-*`，按 Session+message 定位，带版本/分类/备注（`[P]/feedback/message-feedback/README.md:12-50`、`src/types.ts:14-160`）。 | **互补信号**：用户对某条助手回复的负评，可与该回合调用/加载过的技能关联，作为技能负反馈的新来源；不替代 `skill_manage feedback`（模型报告“技能不好用”），二者在反馈事件里标来源、去重。 |
| **storage-domain / fs / skill-filesystem / skill 工具** | `storage-domain` 无跨表事务、无记录级 CAS/多进程可见性；`ctx.fs` 默认 workspace-write 沙箱不允许写 `<DSH_HOME>/evolution|memories`；`skill-filesystem` 只发现标准目录并 watch，无作者 API；原生 `skill` 工具/catalog/`/name` 加载已完整负责读侧（`[P]/storage/storage-domain/README.md:85-90,146-148`；`[P]/fs/fs-sandbox/README.md:46-52`；`[P]/skill/skill-filesystem/README.md:12-56`；`[P]/skill/tool-skill/README.md:12,49-58`）。 | **保留 Vault + 物化投影 + 自建 SkillProvider + skill_manage**；平台 `tool-skill` 独占 catalog/加载/`/name`，插件不重复注入 catalog、不处理 `/name`。`ctx.fs` 只用于用户主动的 workspace 导入/导出（如以后需要），不用于 home 权威写入。 |
| **tools 契约与呈现** | `ToolDefinition` 支持 `output`、`timeoutMs`、`isConcurrencySafe`、`host`、`presentCall`、`presentResult`、`projectContent/finalizeContent`；`tools/pre-execute` 返回 `allow|deny|cancel|ask`；`post-execute` 可附加上下文/阻断；`ctx.tools.guard` 单调拒绝（`[P]/core/tools/src/contracts.ts:57-175,482-505`；`src/index.ts:267-290,575-597`）。 | **采用**：工具声明 `host:'independent'`（操作插件本地 home，与 agent 目标执行主机无关）、读工具并发安全、写入带 `timeoutMs`、`presentCall/presentResult` 生成原生工具卡片；硬策略用 `guard`/pre-execute deny。 |
| **审批 / 提问** | `tools/pre-execute` 的 `ask` 走原生 approval；`ctx.approval.request` 需要 open turn、返回 once/rejected/cancelled/unavailable；`ctx.userQuestions.ask` 支持 `timeoutMs`、approval intent（原生卡片、`approve/reject/remember?/subject/display`）、只接受精确 live root Agent；CUA 已用 `userQuestions` + timeout + caller-owned remember 做人工确认（`[P]/interaction/user-approval/src/index.ts:226-262`、`[P]/interaction/user-questions/src/types.ts:36-53`、`src/index.ts:346-369`、`[P]/computer-use/cua/src/application-access.ts:375-416`）。 | **采用**：前台确认统一经一个 `confirm` 端口调用 `userQuestions.ask`（approval intent；ask=不超时等待、timeout=原生 `timeoutMs` 自动取消、auto=不问）；不可用/无 root 时返回 typed 不可用、不写入。后台不弹确认，只生成提案。`PreToolDecision.ask` 需要 open turn 且无 timeout，故不用于“可超时确认”；硬拒绝用 pre-execute/guard。 |
| **`agent/pre-step` + `ContextFormed`** | `agent/pre-step` 可在请求形成前追加 durable user-role 消息；`ContextFormed` 有 `instructions/catalog/snapshot/notice/relay/recall` 形式；`latest-reminder` 用 `snapshot`、`createUserMessage`、<system-reminder> 包裹；`runtime-context` 跟踪 surface 上保留的快照并在差异/压缩后重注入（`[P]/context/latest-reminder/src/index.ts:51-106`、`[P]/llm/llm/src/message.ts:95-160`、`[P]/core/agent-loop/src/runtime-context.ts:11-110`）。 | **核心采用**：记忆/复核/维护交接全部走 pre-step context 消息；`snapshot` 带 sections、`notice` 带一行 summary；按 surface 保留状态与内容哈希决定注入/重注入；systemPrompt 不再随记忆变化。 |
| **`std:timer`** | Cordis Timer 服务键改为 `std:timer`，`ctx.timer` 移除，helper 走 `ctx.std.timer`（`[P]/docs/upgrade-guide/v0.4.0-alpha.2/cordis-std-timer/guide.zh.md`）。 | 定时器/超时统一用原生 `std:timer` helper（或 effect 内 AbortController + 原生 timer），不裸 `setInterval`。 |
| **UI 原生能力** | `sidebar.panellist` + keyed `main` 是唯一全局页面扩展点；`settings.section/icon` 是原生设置分区（shell 负责弹窗/导航/关闭）；`ui-primitives` 提供 Button/Switch/Tag/Pill/SegmentedTabs/Checkbox/Modal/RiskConfirmation/Toast/FailureNotice/StateDot/DisclosureRow/DiffBlock/SettingsForm*/MarkdownText 等；`--dsw-alias-*` 为语义 token（含暗色 `light-dark()`）；`code.viewer` 是原生只读 CodeMirror factory；`commandUi.decorate` 可增强既有 Host 命令；`shell.overlay` 是 frame 级 Toast 位；`plugins.detail.badge`/`plugins.bundle.settings`/`plugins.detail.section` + 包 `locale/*.json` meta 提供原生插件详情（`[P]/client/ui-layout/src/client/index.ts:200-210`、`[P]/client/ui-settings/src/client/contract/slots.ts:60-83`、`[P]/client/ui-primitives/src/client/index.ts:8-147`、`[P]/docs/web-styling.md:9-21`、`[P]/client/ui-code-viewer/src/client/index.ts:35-45`、`[P]/client/commands/src/types.ts:67-122`、`[P]/client/ui-plugin-manager/src/client/slot-contract.ts:334-365`）。 | **采用**：删除自有设计系统/主题分叉/设置壳/安装范围行；保留域组件与页面布局 CSS（消费 `--dsw-*`），其余用原生组件；Toast 走 `shell.overlay`；确认走 `Modal`/`RiskConfirmation`；`/evolution` 裸调用用 `commandUi.decorate` 打开工作台。 |
| **本地化** | `client/locale` 内置 8 语种、`ctx.locale.register/bind/t`、`{name}` 插值、无复数规则；Evolution 已向原生注册字典，但另有一套 `makeT`/语言订阅（`[P]/client/locale/README.md:12,40,96,138-140`、`src/client/index.ts:390-478`、`[E]/client/index.ts:37-76`）。 | **采用**：React 侧只用原生绑定的 `t`；保留纯 lookup 给非 React 错误格式化；`.one` 等复数改显式 key；一个目录源生成客户端字典与包 `locale/*.json`。 |
| **Transport** | 外部插件没有 turnkey Typert remote 流程（生成器要求 workspace/`tsconfig.host.json`/`packages`，`api-remotes` 只挂硬编码列表）；exact Fetch routes 是公开、owner-only 的原生路径（`[P]/docs/cookbook/adding-a-remote-api.md:5-12,90-111`、`[P]/api/remotes/src/client/index.ts:209-222`、`[P]/client/connection/src/rpc-host.ts:151-158`）。 | **保留 2 条 exact route**（query/command，owner-only）但收敛成单一瘦 fetch 适配器；不迁 Typert。若未来需要服务端推流/事件，再评估自挂 `./remote` 生成物。 |
| **Hook 协议 / action cards** | `hook-protocol` 是 Claude Code/Codex command-hook 桥接引擎，不是原生插件 API；`action-cards` 是主会话最终回答里的模型输出栅栏块，不是审批/通用通知（`[P]/experimental/hook-protocol/README.md:12,28-32,65-71`；`[P]/interaction/action-cards/README.md:12,42-47,57-59`）。 | 不使用；直接监听 Cordis 原生事件。 |

---

## 2. 目标架构

```
                     ┌──────────────────────── Client (native shell) ────────────────────────┐
                     │ sidebar.panellist + main（1 个「能力进化」页，5 视图）              │
                     │ settings.section（原生设置壳内，1 个紧凑设置页）                    │
                     │ ui-primitives / --dsw-* / MarkdownText / code.viewer / DiffBlock     │
                     │ locale.register(8) · commandUi.decorate · shell.overlay Toast        │
                     │ 2 exact routes ← 一个 fetch adapter / Query/Command 薄客户端         │
                     └──────────────────────────────┬───────────────────────────────────────┘
                                                    │ POST /api/evolution/v1/{query,command}
┌───────────────────────────────────────────────────▼───────────────────────────────────────┐
│ 平台接入层 platform/（唯一接触 @deepseek-ai/* 的地方）                                   │
│  tools（定义/annotations/presenters/guard）· commands · routes · SkillProvider              │
│  agent/pre-step 上下文注入器 · auxiliary-model 任务槽位 · userQuestions confirm 适配        │
│  std:timer · Config / profileContext · 公共平台类型与 createUserMessage                     │
├────────────────────────────────────────────────────────────────────────────────────────────┤
│ 应用层 application/（用例与编排，不依赖 Cordis 具体形状）                                 │
│  KnowledgeUseCases · AuthoringUseCases · ReviewCoordinator · CuratorScheduler               │
│  MergeUseCases · InsightService · ProposalService · ModelPolicyService · FeedbackService   │
│  单一 WritePipeline：prepare → authorize → commit → project；单一 Proposal 工作流           │
├───────────────────────────────┬────────────────────────────────────────────────────────────┤
│ 任务层 tasks/                │ 领域层 domain/（纯 TS，无 IO / Cordis / 平台类型）          │
│  唯一 LLM TaskRunner         │  SkillDocument/frontmatter · diff/merge/restructure      │
│  3 个 aux 槽位 + 5 个任务定义 │  预算/保护/威胁扫描/读证据/合并目标/整理规则/质量健康    │
│  证据包 → prompt → strict JSON│  反馈聚合 · 复核确定性分析器 · 纯 reducer                  │
├───────────────────────────────┴────────────────────────────┬───────────────────────────────┤
│ 持久内核 Vault（唯一权威）：home.db v5 的 objects/commits/  │ 物化投影 outbox：             │
│ proposals/events/read_evidence/meta/usage/artifact 等表     │  skills/、memories/ 文件      │
│ 事务 · CAS · 内容寻址历史 · 单写者锁 · 外部编辑 reconcile    │ （可重建，不是第二权威）    │
└─────────────────────────────────────────────────────────────┴───────────────────────────────┘
```

### 2.1 分层职责（每层只做一件事）

1. **持久内核 `vault/`**：沿用现有 SQLite Vault（`home.db` v5 的 objects/commits/proposals/events/read_evidence/usage/artifact/meta 表与锁/事务/CAS/回滚/物化 outbox）；不改 schema 语义，只删掉上层为兼容旧服务而生的概念。物化文件继续是投影；外部编辑由 reconcile 导入为 external 版本或报告冲突，不做“文件即第二权威”。
2. **领域 `domain/`**：纯函数与数据模型。保留已验证的纯规则并合并重复实现：技能文档/frontmatter、diff/章节定位、合并规划与目标策略、整理生命周期/合并策略、记忆预算/条目模型、威胁扫描、保护矩阵、质量/健康评分、反馈聚合、复核确定性分析器（threat/quality/feedback/health/citations）。**删除** replay、learningGraph、activity 回填、旧兼容 plan handler、旧策略副本。
3. **应用 `application/`**：用例编排与状态机；唯一 `WritePipeline`；唯一 `ProposalService`；`ReviewCoordinator`；`CuratorScheduler`；`MergeUseCases`；`InsightService`；`ModelPolicyService`；`FeedbackService`。**删除 `change/vault-home.ts`、旧 `PlanHandler`、`Intent→ChangeSet` 兼容转换、旧域服务逐入口自建事务的写法**：所有写入先用新 domain 规则生成计划，再走统一管线；旧 `undo/restore/merge` handler 重写为同一管线的 first-class 操作。
4. **任务 `tasks/`**：唯一 `TaskRunner` + 任务定义（§4）。没有 JobManager/RunStore/子代理/工具循环。
5. **平台接入 `platform/`**：工具、命令、路由、SkillProvider、pre-step 上下文注入、aux 槽位、确认适配、定时器、配置读取；只在这里 import 平台包。优先使用平台公开类型/helper（`createUserMessage`、`ContextFormed`、`ToolDefinition`、`SkillProvider` 等）而不是手抄 `*Like` 结构；域层不出现平台类型。
6. **客户端 `client/`**：5 个视图 + 原生组件/设置；不 import 域/Node 代码；数据只经两条 exact route；不裸 fetch（仅 `transport-browser.ts` 一个适配器）；`renderFactorySlot`/`t` 由宿主 slot 注入并向下传，不再自建语言/主题上下文。
7. **包结构**：保留 3 个发布包（`evolution` 运行时+客户端、`evolution-all`、`evolution-host`），all/host 的 patch 从 12/8 行缩到 **2/1 行**；另在两个 bundle patch 中各加 3 行平台 `auxiliary-model-evolution-*` 偏好行（见 §4）。`evolution` 的导出收敛为 `.`（UI 根行）、`./runtime`、`./client`、`./locale/*.json`、`./package.json`；删除 `./rows/*`、`./migrate*`。`dsh.client` 只在 `evolution` 包，all 挂根行、host 不挂。

### 2.2 数据所有权

| 关注点 | 权威 owner | 写入者 | 读取者 | 明确禁止 |
|---|---|---|---|---|
| 技能/记忆内容、历史、提交、读证据、提案、技能反馈/使用、复核/诊断/整理制品 | Evolution Vault（`<home>/evolution/home.db` + objects） | 仅应用层 `WritePipeline` | 应用层/任务证据包/客户端 read ops | 直接 SQL 写、文件为第二权威、平台 storage 另存一份 |
| 技能/记忆物化文件 | Vault 投影 | Vault outbox / reconcile | 用户编辑器、平台（如用户配置） | 外部编辑被当作已提交版本（必须经 reconcile 成新版本） |
| 会话消息/工具事件/上下文消息/原生反馈 | 平台 Session log | 平台 Agent/工具/我们的 pre-step 消息 | 平台 UI/压缩/查询、Evolution 事件观察器 | 把整份会话日志镜像进 Vault；以平台缓存作门禁 |
| 模型任务路由（复核/写作/整理用哪个模型/effort） | 平台 `auxiliary-model` 偏好行（仅偏好） | 平台原生设置 UI | TaskRunner `slot.resolve` | 在 Evolution 配置里另存一套 aux 模型选择 |
| 哪些模型可触发自动写入/自动任务 | Evolution `modelPolicy` 配置 + 规则 | 用户在 Evolution 设置或原生设置表单 | pre-execute guard、任务准入 | 把 aux 偏好当授权；依赖 `subagentModelSelection` 约束程序调用 |
| 人工确认的一次性结果 | 平台 approval/userQuestions 记录（会话内） | 平台原生卡片 | 工具执行上下文 | 自建 ConfirmTimer/审批记录副本 |
| 待批后台变更（merge/curator/condense/extract） | Evolution Vault `proposals` | 后台任务/用户命令生成，仅 user actor 打开 | 工作台、命令 | 后台任务直接弹确认/直接落盘（除非显式 auto 设置） |
| UI 主题/语言/弹窗/Toast | 平台 | 平台 | 平台组件 | 自有 tokens/dark 分支/自绘弹窗/独立语言订阅 |
| 配置 | 平台 loader 的 `evolution` 行配置 | 原生 SettingsForm + configForms | 插件 runtime | 旧行名双读、旧参数目录、死开关 |

### 2.3 写管线与状态机

```
工具/命令/提案批准
  → 解析/规范化输入（纯域）
  → 读当前 base（Vault 快照）+ 读证据检查 + 保护/威胁/预算/模型策略/actor 授权
  → 在短事务内 Vault.commit：写 objects/commits/events/outbox（+ 提案状态变更）
  → 事务后物化（幂等、可重试、问题显式上报；不改变已提交事实）
```
- **不变量**：LLM 调用、文件物化、外部同步都在短事务外；提交时按 base revision/CAS 重验；读证据来自当前会话的原生工具结果（skill 加载/文件读取）并核对当前内容哈希，失效返回 `READ_REQUIRED/STALE`；后台复核 actor 不能绕过 pinned/protected；模型 actor 的写入必须有精确读证据。
- **提案**：唯一 `Proposal` 模型（`pending → applied | rejected | superseded`）。来源：`extract` 两步、merge authoring、curator 的归档/合并草案、condense/restructure 草案。提案存计划与 base 哈希，不提前改变内容；批准时重跑完整授权与 CAS，过期/冲突标 stale 并给出原因；不自动过期、不自动批准（除非显式 auto 的低风险生命周期规则由应用层以 user actor 直接执行，不进提案）。**前台工具写入不暂存为提案**：`approval` 设置若为 ask/timeout 就走原生确认，否者直接提交。
- **复盘/诊断/整理**是读模型或模型任务制品（追加事件+artifact），不是新的写入口；它们产生的任何内容变化必须走提案或显式 auto 规则。

### 2.4 配置与行拓扑

- **单个运行时行 `evolution`**：`inject: ['configEditor']` 为必需；其余平台服务（`tools`、`commands`、`skills`、`agents`、`systemPrompt` 不用了、`auxiliaryModel`、`llm`、`userQuestions`、`sessionQuery`、`std:timer`、`connection`、`profileContext` 等）通过 `ctx.inject([...], child => …)` 可选能力绑定；缺某服务时只关闭对应表面并记录原因，不以整插件崩溃或静默假成功代替。单一 `EvolutionApp` 实例持有 Vault、服务、任务 Runner 与 disposer；不再每个能力行各自实例化一份 domain 服务。
- **一个 UI 根行**（仅 all，裸包根 `.`）：只做客户端模块加载与原生槽位/语言注册；无后台逻辑。
- **配置 schema**（`evolution` 行，单行嵌套；具体默认值实现时冻结并进文档）：

| 分组 | 字段（目标） | 说明 |
|---|---|---|
| `memory` | `enabled`, `budgetTokens`（MEMORY），`userBudgetTokens`（USER） | 单一 token 估算口径；删除 chars 双模式和 `provider` 开关（内置文件投影固定） |
| `skills` | `modelTools`, `skillProvider`, `search` 三个 surface 开关；`confirm: 'auto'│'ask'│'timeout'`, `confirmTimeoutSeconds` | modelTools 在 host 形式默认 false；confirm 覆盖 create/delete 等需要确认的写；只保留一个确认策略，不再有 `skillWriteConfirm` + `evolution-approval` + `approvalConfirm` 三套开关 |
| `review` | `enabled`, `auto`（默认 true）, `deliver`（默认 true） | 自动复核间隔/阈值/超时/轮数是内部常量（文档可见），不再暴露 10+ 调参；深度复核与自动复核同一任务，命令行按需触发 |
| `curator` | `enabled`, `intervalMinutes`, `autoArchive`（默认 false） | LLM 提名/合并永远产提案；`autoArchive` 只允许确定性生命周期低风险归档；无 run 账本/TTL 配置 |
| `merge` | 无独立配置（或仅 `enabled`） | 合并永远显式命令触发并产提案；删除旧 merge 配置/模型根/审批开关 |
| `modelPolicy` | `mode: 'off'│'allowlist'`, `allowed: {provider, model}[]` | 仅约束“模型发起的写入/自动任务”；用户显式命令与工作台人工批准不受限；空名单 + allowlist 一律不放行 |
| `approval` | （并入 `skills.confirm` 或不单列） | 所有需要人工确认的写动作共用一组 auto/ask/timeout 语义；后台不改这套 |

- **配置迁移**：0.79 的 7 行配置名（`review`、`curator`、`memory`、`skills`、`skill-authoring`、`skill-search`、`merge`、`maintenance` 等）**不双读**；运行时只读 `evolution` 行。升级文档给出旧→新映射表，设置量已大幅减少；需要保留旧值的用户运行一次性 `evolve-migrate config`（离线读取旧 profile 配置并写新行；不在 runtime 热路径），否则使用默认值。旧的无效/退役 key 一律忽略并在一次性迁移报告中列出。
- **Auxiliary 偏好行**：`auxiliary-model-evolution-review`、`auxiliary-model-evolution-author`、`auxiliary-model-evolution-curator` 三行在 all/host patch 中都存在；默认 `model: primary`（不静默降级到廉价模型），`reasoningEffort` 继承 primary 或用户选择；用户可在原生设置中按任务改模型/effort。Evolution 自己的设置页只展示当前解析结果与入口提示，不再实现模型选择器（模型白名单仍用原生模型目录数据做多选）。
- **破坏性版本**：本设计对应一个破坏性大版本（0.80 线），发布说明列设置/命令/页面变更；不提供 0.3 兼容包或双入口。

---

## 3. 任务层：唯一模型执行模型（tasks/）

### 3.1 为什么是“一次性结构化任务”，而不是子代理/Job

三个旧 Job 的真实信息流都是**有界输入 → 判断/写作 → 结构化结果**：
- `review.deep`：对用户选定（`--skills`）或自动挑出的技能，根据证据给出复核发现；
- `merge.author`：对 2 个来源 + 目标已有正文合并出一份 `SKILL.md`（`[E]/domain/merge/authoring.ts:160-172` 本就已把材料拼进 prompt）；
- `curator.nominate`：对候选技能给出整理动作/理由。

旧实现把它们交给带工具的通用子代理，再用 `outputSchema/structured` 收结果（`[E]/jobs/subagent-jobs.ts:58-79`、`[E]/jobs/manager.ts:188-307`、`[E]/jobs/specs.ts:68-100`），于是需要：子代理生命周期、JobManager 租约/计时/active children、结构化协议、结果校验与转换四层。0.4 删除结构化协议后，**正确反应不是改回文本 JSON 继续用子代理**，而是让任务层只承担它真正需要的东西：

| 旧执行模型 | 新执行模型 |
|---|---|
| 子代理自主决定读哪些文件/工具；结果取决于模型探索路径，难以复现 | 插件按确定性规则组装证据包（名称、正文、support 摘要、健康/质量/反馈/使用数据、合并约束），模型只做判断/写作 |
| 工具循环最多 12 轮/50 次调用、300s；每轮都是父会话外的一次完整 agent | 1 次 `prepareCall/stream`；严格 JSON 输出；超时/上限/重试次数固定且可审计 |
| 结果靠 `structured` 或碰运气 `JSON.parse`；prompt 只说“match the schema”却不再下发 schema | prompt 内嵌字段说明与完整 JSON 示例/schema 描述；解析“最后一条 text 块”，Zod 校验；无效最多一次修复重试；仍无效显式失败 |
| JobManager/RunStore 维护 running/lease/output；重启后状态不确定 | 无持久 running 状态；任务结果（findings/author draft/report）写入 Vault 制品/提案；进程重启自然重来（幂等） |
| 模型路由由自有配置 + `readGovernanceRoute` + ALS 上下文拼出 | 原生 `AuxiliaryModel` 槽位解析 route；任务记录保存实际解析出的 provider/model/effort |

**边界**：这不是“为了不用子代理而不用”。若未来某个用户可感能力确实需要自主探索（例如让模型自行检索跨多个技能/会话再决定），那应由产品显式引入“探索型复核”，用平台原生受限 preset 的 `startActivation` 承载，并按新的需求重新设计；它不属于本次 1:1 替代，也不应保留旧 JobManager 作为兜底。

### 3.2 TaskRunner 契约

```
TaskSpec<T> = {
  id: 'review.auto' | 'review.deep' | 'merge.author' | 'curator.nominate' | 'condense' | ...
  slot: 'evolution-review' | 'evolution-author' | 'evolution-curator'
  schema: ZodType<T>                // 输出 JSON 的结构与语义
  buildInput(args, ctx): {          // 纯/只读；返回有界证据包
    system: string                  // 固定角色、规则、输出契约（含字段/示例）
    prompt: string                  // 证据包与问题
    evidenceRefs: {...}             // 可审计的来源 id/hash，校验 findings 引用只能来自它
    maxTokens: number
  }
  postValidate?(output: T, input): T // 确定性校验/归一化（如引用必须存在、目标名合法）
  retryOnInvalid?: 0 | 1            // 仅 JSON/schema 不合规时允许一次修复重试；不重试网络/取消
}
```

- **路由**：`slot.resolve(primary, signal)` 取 `{route, configure}`；`primary` 来自当前会话 `agent.model.current()`/`modelSelection.lastUsed`/`request.header.config`（后台无会话时用 `'primary'` 语义/任务记录中的基线）；`ctx.llm.prepareCall({...route, temperature: 0}, signal, configure)` → `prepared.stream({system, messages:[{role:'user', content:[{type:'text', text: prompt}]}], maxTokens})`。具体参数名以 0.4.1 源码为准（`[P]/experimental/auto-review/src/index.ts:674-699` 已给出可用写法）。
- **严格读取**：只吞 reasoning 块后跟**恰好一个**最终 text 块；遇到 tool call、非 text 块、多个 text 块、空流、stopReason 非正常完成、超时/取消 → typed 失败；不把“流式拼接里有 JSON 片段”当成功。参考平台 `readDecision/parseDecision`（`[P]/experimental/auto-review/src/index.ts:619-671`）；我们额外做 Zod 校验与一次修复重试。
- **有界证据**：每个任务声明字节/token 上限；超限不截断到“看起来完整”（那会让结论失真），返回 `EVIDENCE_TOO_LARGE` 并给出缩小范围的具体建议（例如逐技能复核）；支持把 `review.deep` 拆成每技能一次任务并确定性汇总，保持单次输入有界。证据包构建是纯函数并记录 `inputHash`，同一证据+prompt 版本的结果可去重/缓存（可选，默认不复用，避免陈旧判断）。
- **审计**：每次任务追加 `task` 记录/事件：task id、prompt 版本、实际 route/effort、开始/结束、耗时、usage（若流提供）、outcome、错误码、inputHash、输出制品 id/提案 id。模型路由/结果在审计里可见；不记录原始敏感内容到日志（内容在 Vault 对象/制品里按现有访问控制）。
- **并发/取消**：进程内每会话最多 1 个自动复核任务；全局/进程并发上限（如 4）固定常量；用户在命令触发时透传原生 `command signal`，工具触发时透传 `exec.signal`；后台任务用原生 `std:timer` 超时 + 插件级 AbortController，卸载时全部取消。跨进程（web+desktop 同 home）后台 tick 用 home 锁/单写者租约互斥（复用 Vault 锁机制，不新建租约系统；拿不到锁就跳过本次 tick）。
- **失败策略**：网络/模型失败按一次性重试（最多 1 次，仅可重试错误）或直接失败；JSON/schema 失败只允许一次“修复”重试；仍失败则记录 `TASK_OUTPUT_INVALID` 并把原始响应（有界、脱敏）挂到制品诊断；不产生提案/写入。

### 3.3 任务与槽位表

| 槽位（平台行） | 任务 | 触发 | 输出（校验后） | 落点 |
|---|---|---|---|---|
| `evolution-review`（`auxiliary-model-evolution-review`） | `review.auto`、`review.deep` | turn 完成后的自动复核；`/evolution review` / 工作台“复核” | findings[]/summary（引用必须指向证据包内 id/技能） | 复核制品 + 可选下一步 context notice；不直接写内容 |
| `evolution-author`（`auxiliary-model-evolution-author`） | `merge.author`、`condense`、（如有）`restructure` 文本段 | 用户显式 `merge pair` / 整理/精简命令或工作台动作 | 合并/精简后的完整文本或分段；确定性结构校验 | 作为提案计划（base 哈希 + 内容对象）等待用户批准 |
| `evolution-curator`（`auxiliary-model-evolution-curator`） | `curator.nominate`（含 consolidation 草案） | 后台 tick（有候选时）或 `/evolution curate run` | 对候选技能的动作（archive/merge/condense/keep）+ 理由 | 归档/合并/精简分别进入确定性生命周期或提案；`autoArchive` 仅自动执行确定性低风险归档 |

- 槽位名/标签/默认值需在真实 0.4 profile 验证（`page:'builtin'` 或 `'bundle'` 的选择；`[P]/llm/auxiliary-model/README.md:62-66` 说明两者差异）。默认三个槽位都用 `primary`，用户可在原生设置中按任务换模型；`evolution-curator` 若选 `automatic` 则走平台自动候选链。Evolution 不实现模型下拉框。
- 失败/重试/模型策略都围绕这三个槽位统一处理，不再有 `reviewMode/mergeAuxModelsRoot/modelWhitelist*` 与任务级 `models` 配置。

### 3.4 Prompt / schema 资产

- 所有 prompts 放 `src/tasks/prompts/<task>.ts`（或 `.md` 经构建内联），每个含 `version`；测试锁定“prompt 包含完整输出契约与证据边界说明”；不在业务代码里拼散落英文指令。
- 输出 JSON Schema 即 Zod schema 的单一来源；prompt 中的字段说明由同一 schema 的元数据/固定模板生成（避免“schema 与 prompt 不一致”再次发生）；`postValidate` 做语义检查（引用的技能/发现必须存在、合并目标名合法、不能返回空/超长正文、不得出现未提供的技能 id）。
- 示例性任务输出：复核 `{summary:string, findings:[{skillId?:string, severity:'info'|'warn'|'critical', kind:string, message:string, evidenceRefs:string[], suggestion?:string}]}`；整理 `{summary, actions:[{skillId, action:'archive'|'merge'|'condense'|'keep', reason, targetSkillId?}]}`。具体枚举形态实现前在方案内冻结，但必须是不含自由文本嵌套的扁平可校验结构。

---

## 4. 模型可见上下文：原生 `agent/pre-step`（core/context.ts）

**唯一上下文出口**。不再注册 systemPrompt 记忆 section（旧 `[E]/rows/memory.ts:253-268`），不再 `agent.inject/followup` 制造 review 通知/维护交接，不再维护 `reviewNotice/reviewWakeInject/noticeWindow/inbox claimed|discarded` 的交付状态机（旧 `[E]/domain/review/auto-delivery.ts:104-123`、`[E]/rows/review.ts:119-120`）。

| 上下文 | source kind / form | 内容 | 何时注入/重注入 | 交付记录 |
|---|---|---|---|---|
| 记忆快照 | `evolution-memory` / `snapshot`，sections=`[{name:'memory', text:...},{name:'user', text:...}]`（空 section 省略） | 当前预算内 `MEMORY.md`/`USER.md` 文本（`<system-reminder>` 包裹，重复标题/边界说明由 section name/渲染保证） | `agent/pre-step`：当前会话 surface 上保留的本插件最近快照内容哈希 ≠ 当前记忆版本哈希 → 追加新消息；压缩/替换把旧快照 shadow 掉后也重注入；无记忆不注入 | Session 日志中的 `user/message`（source.kind=`evolution-memory`, form=`snapshot`）即记录；插件观察自己的消息/从 `session.surface` 恢复 retained；不需要额外 claim 状态 |
| 复核提醒 | `evolution-review` / `notice`（或 `snapshot` 若多条发现需要展开）；summary ≤120 字符（`boundContextSummary`） | 最新未读 actionable findings 的紧凑摘要 + 指向工作台/证据的 id + “需要时用 skill_manage 修复/忽略，勿重读整库” | 复核制品写入后，下一次进入该会话的 pre-step 注入一次；内容哈希/artifact id 去重；如果 surface 在下一轮前被压缩掉且发现仍 actionable，需要重注入一次 | 观察自己的 `user/message` 事件标记 artifact delivered；无 inbox 归属/丢弃推断 |
| 维护/整理交接 | `evolution-handoff` / `snapshot`，sections=`[{name:'maintenance', text:...}]` | 最近一次 scan 的摘要、待处理项与建议（用户点“交给模型”/命令 `--handoff` 才生成） | 下一次 pre-step 注入一次，之后靠内容哈希去重；不设 TTL/一次性 systemPrompt section | 同上；不伪造模型已读 |

- 实现遵循平台既有模式：`createUserMessage({content:[{type:'text',text:'<system-reminder>\n...\n</system-reminder>'}], source:{kind:'evolution-memory', form:'snapshot', sections}})`；在 `@deepseek-ai/dsh-llm/types` 做 `MessageSourceMap` 声明合并；保持 `sections` 与实际拼接文本完全一致（`runtime-context` 同样约束），便于审计/压缩重建。
- **保留判断**：以 `session.surface`/`runtime-context` 的 surface 保留判定为准（替换/surface 事件）；快照是否仍生效由“surface 上最新本插件快照的 sections 哈希”决定，不靠内存标志。进程重启后首次 pre-step 先扫描当前 surface 恢复 retained（参考 `[P]/core/agent-loop/src/runtime-context.ts:27-110`）。
- **副作用**：systemPrompt 稳定（记忆/复核不再重编译系统提示，利于 provider prompt cache）；上下文进入 Session 日志、可回放/审计，用户也能看到系统为何这样提醒；压缩后丢失会按 surface 状态重注入。不向 idle 会话注入（不 wake），提醒只在下一次模型 step 到达；提醒同时在工作台展示，用户可立即查看。
- **安全/预算**：注入文本走同一威胁扫描/限额；记忆按预算渲染；复核提醒只放有界摘要+id，不内联完整技能正文；不把模型输出当可信指令直接加 `<system-reminder>` 指令，而是标明为“Evolution 复核建议”，提示模型自行核对。
- **不采用**：systemPrompt section（静态、需重编译、非审计消息）；`agent.inject/followup` notice（保留旧 inbox claim/discard 复杂度，且是用户可见消息而非 context）；`tools/post-execute additionalContexts`（只适合即时工具反馈，异步复核/记忆不适用）；action cards（只属于主回答的模型输出，见 §1）。

---

## 5. 逐功能原生设计

> 统一说明：所有工具均为平台原生 `ToolDefinition`，声明 `output`、`host:'independent'`、只读工具 `isConcurrencySafe`、写工具 `timeoutMs`、`presentCall/presentResult` 原生卡片；工具写入走 `WritePipeline`，模型来源必须持有当前内容的精确读证据；技能/记忆文件仍是 Vault 投影。

### 5.1 记忆（Memory）

- **用户可感**：模型用 `memory` 保存跨会话事实/偏好；预算内自动进入模型上下文；工作台“知识库→记忆”可查看条目与预算；写入可选确认（auto 直接写 / ask 等用户 / timeout 自动取消）。
- **新版实现**：
  - 数据仍在 Vault（两块文档 + 对象/提交历史），文件投影 `<DSH_HOME>/memories/{MEMORY,USER}.md`；删除 `memory.provider`/`memoryChars`/`userChars` 双模式与旧字段别名；预算统一为估算 token（沿用现公式或冻结一个明确估算口径，默认 800/500）。一次调用的 `operations[]` 在最终文本上原子校验预算并提交；删除/超额/冲突语义保持明确。
  - `memory` 工具：原生 `ToolDefinition` + `presentCall`（“保存记忆/更新偏好”卡片）与 `presentResult`；写入前确认经统一 `confirm` 端口；`memoryPolicy` 在 `pre-execute`/authorizer 校验模型白名单。
  - 上下文：§4 的记忆快照 pre-step 注入；不再注册 systemPrompt section，不再暴露 `memory section` 配置。
  - 写入结果返回 entries/用量/是否待确认；确认被拒/超时/不可用有 typed 错误（`MEMORY_CONFIRM_*` 或统一 `CONFIRM_*`），不静默写。
  - 外部直接编辑文件在 reconcile 时导入为 external 版本或报告 `MEMORY_DRIFT/OVERSIZE`（保留现有不变量，不把文件当权威）。
- **删除/简化**：`platform/confirm.ts` 的自定义 userQuestions 映射/超时器（换原生 approval intent + timeoutMs）、`evolution-approval` 的前台暂存路径、`rows/memory.ts` 的 systemPrompt section 注册与旧 action 校验膨胀（并入统一 schema 工具层）、`memory.root` 等非核心配置（root 固定默认，除非真实需求出现）。

### 5.2 技能库与平台 `skill` 集成

- **用户可感**：模型通过平台原生 `skill` 工具（以及 `/name` 用户调用）加载技能；工作台浏览/搜索/阅读技能、查看历史与支撑文件；外部编辑文件可被识别；pin 的技能不被后台整理/删除。
- **新版实现**：
  - Vault 仍是权威；`SkillProvider` 适配器按 0.4 契约注册（保留 `source:'evolution'`/rank/invocation/resourceBase/complete/invalidate），平台 `tool-skill` 独占目录装配/加载/`/name` 调用/系统提示（不注入第二份技能列表，不处理 `/name`）。`skills.catalog` 开关仅作为 provider 是否注册的 surface。
  - 内容变更通过统一提交更新 `contentRevision` 触发 provider invalidate；跨进程外部编辑继续由轻量 RevisionWatcher/on-sync 发现，reconcile 走同一写管线；不新增“文件权威”。
  - 工作台阅读用原生 `MarkdownText`（`MarkdownDocument` 仅保留错误边界/截断/前部元数据分类）、源码/历史用原生 `code.viewer`，结构化比较用 `DiffBlock` 或统一 diff 交给 `code.viewer`；不再自绘阅读切换/原语。
  - `workingDirectory.ensure` 仅用于 workspace 导入等真正需要 cwd 的路径；技能库读取/搜索不依赖 cwd。
- **删除**：`rows/skills.ts` 的重复 provider/旧配置切换；自定义 provider 手抄类型改用平台公共类型；`client` 的自绘阅读切换/部分 history 视图。

### 5.3 技能编写（`skill_manage`）

- **用户可感**：模型可以安全地创建/改写/拆分技能（含支撑文件）、记录负面反馈、pin/unpin；写入有读证据/预算/保护/威胁门禁与可配确认；破坏性/后台动作进入待批提案；历史可撤销/恢复。
- **新版实现**：
  - **动作集收缩**：删除只读的 `review`、`list`、`inspect`（平台 `skill` 工具/workbench/`skill_search` 已覆盖读），保留写入与状态动作：`create`、`update`、`patch`、`write_file`、`remove_file`、`delete`、`restructure`、`extract`（两步提案）、`feedback`、`pin`、`unpin`（共 11 个；具体边界与错误码在实现前冻结）。`skill_manage` 的 schema/prompt 体积因此显著下降，模型选择更清晰。
  - 写入逻辑统一 `AuthoringUseCases` + `WritePipeline`：文档/frontmatter/支撑文件/引用重写/预算/威胁/保护/读证据规则保留并去重；`extract` 第一步只生成统一 `Proposal`（不写内容、不做审批引擎特例），第二步按 `proposal_id` 应用；后台来源（自动复核/整理/合并）永远不能直接写，只能产提案或由显式 auto 规则应用。
  - 读证据：模型必须已通过平台 `skill` 加载/读取当前技能（或通过可验证完整读的工具结果），证据与当前内容哈希对齐；不再维护与 Session 日志脱节的“只存在内存账本”的副本（证据来自当前会话原生事件/统一证据账本，重启/resume 可重建）；失效给 `READ_REQUIRED/STALE`。
  - 确认：create/delete 等按 `skills.confirm` 走统一 `confirm` 端口（§5.9）；不写前台待批提案，不再有 `evolution-approval.stageForeground`。
  - 工具呈现：`presentCall` 显示“创建/更新技能 X”、`presentResult` 显示成功/失败/待批/提案摘要；原生工具卡片替代旧 `row-kit` 文案拼接。
  - 反馈：保留 `feedback` 动作（模型报告 skill 不可用/过时/不完整/不安全）；同时 FeedbackService 消费原生 `feedback/message-*` 用户评分作为互补来源（见 §5.5）。
- **删除**：`skill_manage` 只读动作及其实现重复路径；`evolution-approval`/`approve` 引擎为前台写入做的暂存/重校验/审批页；`domain/skills` 中与统一管线重复的旧 handler/策略副本（保留纯规则并搬入 `domain/`）。

### 5.4 技能搜索（`skill_search`）

- **用户可感**：技能多时，模型先搜候选再按名加载；返回摘要、匹配依据、截断标记；不依赖会话 cwd。
- **新版实现**：保留一个纯只读原生工具（`host:'independent'`、`isConcurrencySafe`、`presentCall`），索引维护/刷新逻辑沿用（MiniSearch 或等价纯实现，索引可重建；`refresh/invalidate` 由提交事件触发）；搜索范围只返回当前可见/可用技能摘要；无 cwd/会话不再返回 `degraded`（技能库是全局资源）。不再把 `workingDirectory` 作为依赖注入；不需要单独 search 行/配置，仅 `skills.search` surface 开关。
- **删除**：旧 `skill-search` 能力行与 cwd 降级分支；`searchEnabled` 旧名。

### 5.5 复核与反馈（Review / Feedback）

- **用户可感**：自动在重要回合后给出针对所用技能的复核发现；可随时 `/evolution review [技能...]` 或在工作台触发复核；发现可在工作台查看并在下一轮提醒模型；用户/模型负反馈影响技能质量与整理；不再有“主对话被注入一段复核提示”的旧模式。
- **新版实现**：
  - **单一复核引擎**：自动复核与手动/深度复核都走 `review` 任务（§3.3）。自动触发由 `ReviewCoordinator` 观察原生 `session/event`（工具调用数、用户/助手文本长度、memory/skill 工具/`skill-invocation` 信号）在 Vault 保存轻量复核状态（每个 session 的计数/debt/lastArtifact）；只处理主会话，跳过/去重子代理与 fork 继承前缀（用原生 session header/parent/surface 信息）；阈值/间隔/并发/超时是内部常量（文档化），配置只留 `review.enabled/auto/deliver`。
  - **证据包**：确定性分析器先跑（threat、quality、feedback、health、citations）；证据=涉及技能的文档/支撑文件摘要、健康/质量指标、反馈与使用统计、该回合用户请求与工具结果摘要（有界）；findings 必须引用证据 id/技能 id；证据超限明确报错或拆成逐技能任务后汇总。
  - **复核制品**：写入 Vault（review artifact + events），含 prompt/task 版本、route、inputHash、findings。去重/竞态：同一 base 版本不重复运行；写入以 CAS 追加；失败/取消不标记完成，下一个触发点可重试。
  - **交付**：§4 的 `evolution-review` context notice；仅在 `deliver` 且有 actionable findings 时注入；工作台总能看到全部；不再有 inject/aux 两种模式、`reviewNotice/reviewWakeInject`、wake 注入或 notice window 状态机。
  - **反馈**：`skill_manage feedback` 与原生 `feedback/message-*` 合并进 `FeedbackService`：原生评分事件经 `session/event` 观察（或 `sessionQuery` 回填），按“该助手消息所属回合实际使用/加载过的技能”归属；只计负向评分作为负反馈（与现行为一致），记录来源/消息 id；同一回合同一技能若模型 feedback 与用户评分同时存在，聚合时按来源分别计数/去重规则冻结；不臆造用户评分。质量/健康/整理沿用反馈聚合。
  - 事件观察器替代旧 `platform/tool-events.ts` 的大结构归一化副本：仅保留实际需要的信号（工具名/参数/结果摘要、skill invocation、feedback 事件），统一读取原生事件类型定义；其余交给 `sessionQuery` 回填。
- **删除**：`domain/review/{executor,aux-delivery,auto-delivery,aux-queue,context,model,debt?}` 的旧执行/投递/通知状态机；`jobs/*`（见 §5.6/§7）；`reviewMode/reviewNotice/reviewWakeInject/...` 配置；`replay`/`learningGraph`/`activity` 分析器及对应读模型/页面；`platform/review-aux.ts` 工具循环与 ALS；`platform/tool-context.ts` 等为旧路由服务的上下文。

### 5.6 整理器（Curator）

- **用户可感**：后台按周期整理技能库：发现长期未用/过时/低质量/重复项，给出归档/合并/精简建议或按明确设置自动归档低风险项；状态/报告/暂停恢复在工作台与命令可见；不静默删除/改写用户内容。
- **新版实现**：
  - 确定性生命周期扫描（stale/usage/feedback/quality/保护/pin）继续作为纯规则；LLM 仅在“提名/草案”需要语言判断时用 `evolution-curator` 任务（有候选才调用，单次有界；优先给出 action+理由，不直接产全文；合并/精简全文交 `evolution-author` 生成提案）。
  - 调度：原生 `std:timer` + effect 托管；插件实例内单飞；跨进程用 home 锁；`enabled=false` 不创建 timer；`pause/resume` 写入 Vault 状态并影响是否调度/是否 auto 行为；无 run 账本/租约/输出环，lastRun/lastError/status 写入 meta 即可；崩溃后下一 tick 重扫（幂等）。
  - `autoArchive`（默认 false）只允许确定性低风险归档（未使用/闲置到期且非 pinned/protected 等，规则冻结）；LLM 提名/合并/精简永远只产提案，等待工作台/用户批准；保护矩阵仍由 authorizer 强制。
  - 旧的多套 `curator.*` 配置、`llmReview` 开关（LLM 提名由任务与候选驱动，默认开启受 `review.curator`？统一为 `curator.enabled` 自动运行 + 有候选即提名；若用户不想模型参与，用原生 aux 配置也不够——需要一个 `curator.llm` 开关；保留 `curator.llm` boolean）/`autoConsolidate/autoArchive` 等逐个按真实价值收拢为 `enabled/intervalMinutes/autoArchive/llm`。
  - 命令/工作台：保留 `run/status/pause/resume/report`；删除历史 `scope/restore/consolidate/runs/skipped/resume --clear/...` 空转/重复动词；恢复走历史 undo/restore；合并走 merge；精简走 authoring 提案。
- **删除**：`rows/curator.ts` 的裸 `setInterval` 与旧 run 账本/租约；`domain/curator/{run,service,settings,...}` 中重复编排/旧兼容命令；`jobs/manager.ts` 对应的 curator Job 路径；旧 `curator.*` 大量参数与 `curator` 行的独立配置。

### 5.7 合并（Merge）

- **用户可感**：用户选中两个重叠技能，指定合并目标/模式，模型生成合并稿，确定性检查通过后作为待批提案展示（可预览改动），用户批准后写入并可撤销；候选扫描可解释，不后台自动合并。
- **新版实现**：
  - 保留确定性候选扫描/评分/理由与目标策略；`merge pair` 使用 `merge.author` 任务（`evolution-author` 槽位）直接产合并稿：证据包=来源与目标正文/保留片段/约束（沿用 `authoring.ts:160-172` 的 target-only/citation 信息），不依赖子代理读文件；确定性校验（frontmatter/name/预算/威胁/保护/引用/支撑文件规则/目标策略）在生成后、入提案前执行，失败则明确不产提案或标记错误。
  - 模型二次复核（旧 `mergeAux`/AuxModel 审核）不作为独立子系统保留：若需要质量把关，作为同一作者任务的“自检/修订”提示或用户在工作台复核；不额外维护第二套 aux 模型/端口/开关。是否保留一个独立 `merge.critique` 任务待真实模型质量评审决定；本设计基线不保留。
  - 输出仅成为统一提案（plan：目标/来源/归档/内容对象/base 哈希）；批准后走 `WritePipeline` 一次性提交（目标更新、来源归档、历史/回滚），stale 检测；拒绝/取消标提案状态；`merge undo --run/--tx` 走统一历史 undo 事务，不再有旧 PlanHandler 特例。
  - 命令收缩为 `merge scan|candidates|pair|approve|reject|undo|status`；`pending/cancel/discard/report/doctor` 中凡只是队列视图/工作台已覆盖的删去；`runs/skipped/reconcile/resume` 等无账本说明命令删除。
- **删除**：`jobs/merge-author-port.ts`/`session-job.ts`、`platform` 中 merge aux 模型端口、`domain/merge/{commands,features,config,decision,...}` 的旧兼容/空转命令与旧审批分支；`mergeModelsRoot` 等退役配置。

### 5.8 健康、维护与洞察（Health / Maintenance / Insights）

- **用户可感**：在工作台一个“洞察”入口查看技能库健康、质量告警、重复候选、覆盖/引用问题与待办；一键运行扫描/维护；可把摘要交给模型处理；不再分散在健康页/维护页/诊断页/参数页。
- **新版实现**：
  - 一个纯 `InsightService`/诊断引擎，汇总 deterministic probes：技能健康（13 项信号的保留子集）、合并候选、低质量/负反馈告警、保护/归档状态、记忆预算、视图可达性（合并旧 `ops/reachability` 真正有用的部分）；维护=`全量扫描`（诊断+候选+报告），健康=`基础探针`；结果写诊断 artifact（可历史查看）并更新工作台摘要。
  - 不单独注册 `skill-health` 能力行/工具/配置（旧行已 disabled）；删除 `maintenance_probe` 遗留概念、systemPrompt 一次性 handoff/TTL：交接改由 `evolution-handoff` pre-step 快照（仅在用户显式“交给模型”/命令 `--handoff` 时生成）；扫描默认只读，不自动改内容；修复入口保持明确（skill_manage/merge/curator）。
  - 工作台 Insights 视图：健康/质量/合并候选/整理建议分 tab 或分区；操作按钮“复核/扫描/整理/合并”；历史报告用原生 `DisclosureRow`/`CodeViewer` 查看。
- **删除**：`rows/skill-health.ts`/`maintenance.ts` 旧行装配、`domain/ops/{reachability,maintenance}` 中只为旧页面/旧报告格式存在的代码（保留有用规则迁入诊断引擎）、旧健康/维护读模型/页面与配置项；`maintenance_probe` 相关残迹。

### 5.9 审批、确认与模型策略（统一控制面）

- **用户可感**：默认不弹窗、直接执行；可在设置里改成“每次写入都问（一直等）”或“超时自动取消”；被模型策略禁止的模型不能写入/不能触发自动任务；后台整理/合并改动集中到“待批变更”确认；拒绝/超时/不可用明确告知且不写入。
- **新版实现**：
  - **两类控制，不混用**：
    1. **策略门（无 UI）**：`ModelPolicyService` + `tools.guard`/pre-execute deny。`modelPolicy.mode='allowlist'` 时，模型发起的 `memory`/`skill_manage` 写入、自动复核、自动整理/精简等任务，其实际路由（agent 当前 model route；aux 槽位 resolve 结果）必须命中 `allowed`；用户显式命令、用户在提案上的批准不受限（user actor）；空名单不放行；`auto` 后台规则若由模型提案触发，应用时仍需策略/授权。拒绝返回 `MODEL_NOT_ALLOWED`（不弹确认）。路由只需原生 `agent.model.current()`/`modelSelection`/`request.header.config` 与 `slot.resolve` 结果，不再有 ALS/ReviewModel 上下文。
    2. **人工确认**：一个 `platform/confirm.ts` 适配器，把统一的 `confirm({title, subject, summary, timeoutMs?, signal})` 映射为原生 `userQuestions.ask`（`intent:{kind:'approval', approve:true, reject:true, subject, display}`；`questions` 单题/标签互斥，按 0.4 校验规则），不自己计时：`auto` 不调用；`ask` 不传 `timeoutMs`（一直等，直到用户答复/取消）；`timeout` 传配置 `timeoutMs` → `ASK_TIMED_OUT` 自动取消；工具只在 root 会话/有 userQuestions 时调用，子代理/无 answerer/服务缺失返回 typed `CONFIRM_UNAVAILABLE` → **不写入**（不静默放行）；`remember` 若启用由 Evolution 写回自己的设置（profile 级），不伪造平台策略。错误映射统一 `CONFIRM_DECLINED/TIMED_OUT/UNAVAILABLE`，presentResult 展示。
  - **待批提案**：后台/两步产生的变更统一进 `ProposalService`（§2.3）；工作台“待批变更”用原生 `Modal` + `RiskConfirmation`/`DiffBlock` 展示，批准即 `user` actor 调 `WritePipeline`，stale 明确显示原因；不再有 `evolution-approval` 开关、前台暂存、TTL 定时过期、`approval.view` 独立引擎/页面。
  - **删除**：`domain/policy/confirm.ts` 自定义超时器/`platform/confirm.ts` 旧映射；`evolution-approval` 行/配置/页；`domain/model-whitelist/{gate,policy,snapshot}` 中读取旧配置/上下文部分保留纯规则为新 `ModelPolicyService`；`domain/review/context.ts`/tool-context 的 ALS 相关代码。

### 5.10 工作台、设置、命令、国际化与插件详情

**目标信息架构（5 个视图，一个侧栏入口 + 一个原生设置分区）**

| 视图 | 用户问题 | 主要内容 | 原生复用 |
|---|---|---|---|
| 总览 | “现在库怎么样？有什么等我处理？” | 技能/记忆计数与预算、待批提案数、最新复核发现、健康告警、快捷动作（复核/扫描/整理/合并） | `Stat` 类域组件、`Tag`、`Button`、`FailureNotice`、`DisclosureRow` |
| 知识库 | “我有哪些技能/记忆？技能内容/历史是什么？” | Segmented tabs 技能/记忆；技能列表/筛选/详情（`MarkdownText`）、历史版本/差异（`code.viewer`/`DiffBlock`）、pin/undo/restore/归档、发起合并/精简；记忆条目/预算/最近变更 | `MarkdownText`、`code.viewer`、`DiffBlock`、`SegmentedTabs`、`Modal`/`RiskConfirmation` |
| 洞察 | “库有什么问题？能怎么改进？” | 健康/质量/合并候选/整理建议分区；运行复核/扫描/整理/合并；历史报告 | `SegmentedTabs`/`DisclosureRow`/`Tag`/`FailureNotice`/`CodeViewer` |
| 待批变更 | “哪些改动等我确认？” | 统一提案列表（来源/摘要/stale 原因/base）；预览改动（Markdown 预览或 Diff）；批准/拒绝；结果链接 | `Modal`、`RiskConfirmation`、`DiffBlock`、`MarkdownText`、`Tag` |
| 设置（原生分区） | “怎么调行为/确认/模型？” | 紧凑原生表单：记忆预算、技能确认策略、复核开关/交付、整理开关/自动归档/周期、模型策略白名单；只读状态（版本、Vault rev、存储位置、aux 任务当前解析模型与入口提示） | 原生 settings shell、`SettingsForm`/`SettingsFormModel`/`SettingsValueField`/`Switch`/`Checkbox`、`Tag`、`FailureNotice`；aux 模型在原生 Models/Plugins 设置中配置 |
| （插件详情） | “装的是什么版本/范围？” | 原生插件页标题/描述/版本/来源/图标；附加 `plugins.detail.badge`（可选）；不再自绘“安装范围”行 | 包 `locale/*.json` meta、`icon`、`plugins.detail.badge`（窄 subject 匹配）、`plugins.bundle.settings` 如有必要 |

- **删除的视图**：旧 10 页中独立的 Approval（并入待批变更）、Merge（并入知识库/洞察动作+待批）、Curator（并入洞察/总览+设置）、Maintenance（并入洞察）、Health（并入洞察）、Memory 独立页（并入知识库）、Diagnostics/Params（删除；只读状态进设置）、Replay/Learning Graph（退役）。页面数 10→4 主视图+设置；导航不再堆叠无信息量的入口。
- **样式**：删除 `client/styles/tokens.css.ts`（硬编码浅色 + `body[data-ds-dark-theme]` 分支）、重复 Button/Switch/Pill/Spinner/Notice/Banner/Tabs/Copy 原语；保留 `PageFrame`/布局 CSS 与域组件（StatRow、PctBar、EmptyState、Pager、WhitelistEditor、compare/change 卡片等）并改用 `--dsw-alias-*` 语义 token/CSS Modules/`light-dark()`；原生 `Modal` 传送到 `body`，因此不能依赖 scoped `--evo-*` 变量——这也是删除自有 token 的硬理由。原生 `Toast` 挂 `shell.overlay` 一处；`window.confirm` 与连点两次 arm 确认改 `Modal`/`RiskConfirmation`。
- **命令**：保留 Host 注册的 `/evolution`（原生 commands 服务），参数由同一个命令解析器处理；`commandUi.decorate` 让裸 `/evolution` 打开工作台，带参数仍走 Host 命令；新动词清单（实现前冻结）：`review [skills...]`、`curate [run|status|pause|resume]`、`merge scan|pair|approve|reject|undo|status`、`scan [--handoff]`、`skill undo|restore|pin|unpin`（或工作台操作优先）、`help/status`。删除 `replay`、`params`、`doctor`、`approvals`（并入待批/工作台）及旧 merge/curator 空转动词；工作台提供同样动作按钮，避免只能记命令。
- **i18n**：8 个 locale 保留；`interface LocaleNamespaceMap { evolution: ... }` 单 namespace；React 侧用平台绑定 `t`（`ctx.locale.bind(NS)` 或 slot 注入的 `t`），删除 `makeT/useT/language` 订阅；非 React 错误文案保留纯 lookup；`.one` 复数改显式 key（native 无复数规则）；一个 `i18n/` 源生成客户端字典与三包 `locale/*.json`（标题/描述/detail/图标），删除 `param-copy`/`param-catalog` 重复表。
- **数据层/transport**：保留两条 owner-only exact routes（`/api/evolution/v1/query|command`）；客户端只保留一个 `transport-browser.ts`（可选注入 carrier 优先，否则 global fetch）；删除旧 seat 协商/双 transport 分支与自定义错误启发式。查询缓存/游标可保留精简版 QueryClient/CursorCache（~500-700 行，若平台 `useSyncExternalStore`/原生 store 足够可再缩），但不再为每个旧视图维护独立 query/command 模型；命令成功即按返回 rev 失效相关 key。无 SSE/推流需求（任务短时；需要时轮询/刷新）。
- **插件元数据**：`package.json`/`locale/*.json` 使用平台 `meta.title/description/detail`/icon；版本从包元数据生成（消除 `install-scope.ts` 硬编码 0.78.0 与测试断言旧值的缺陷）；不再注册 `InstallScopeRow`；`plugins.detail.section` 仅在 bundle subject 且确需附加信息时渲染。

### 5.11 可观测性、诊断与审计

- **保留**：一次只读 `status`/`overview` 查询提供版本、Vault rev/位置、服务可用性、行/工具注册状态；诊断/复核/整理制品在 Vault 可查；任务审计记录实际模型路由/耗时/结果；原生 `agent/request-finish`/tokenMeter 已度量的主会话消耗无需插件重复记录，Evolution 自己的辅助调用在任务记录里保存 usage（若提供）。
- **删除**：`params.view`/`PARAM_CATALOG`/`PARAM_COPY`/`/evolution params`/`doctor` 99 项自检表/`diagnostics` 大而全读模型；`/evolution doctor` 由“总览/设置里的状态卡 + 失败提示”替代（若保留 `doctor` 只作为一键诊断报告的别名，不维护参数清单）。这是“参数/配置只有配置 schema 一个权威、设置 UI 直接由原生组件渲染”的直接结果。
- **不采用**：自建全局遥测/通知系统；原生 `notifications`/action cards 不属于插件。

---

## 6. 清理、保留与重写边界（代码圈定）

> 行数来自当前树实测（2026-12-27 前缀统计）：`domain` 19,648；`client` 8,514；`platform` 4,000；`shared` 2,709；`change` 2,466；`vault` 1,996；`migrate` 1,651；`diagnosis` 1,496；`rows` 1,494；`jobs` 840；`kernel` 641（另有顶层入口）。

| 归属 | 处理 | 具体范围 |
|---|---|---|
| **保留并整理** | Vault 内核与数据 | `vault/**`（schema/事务/对象/提交/锁/物化 outbox）；`change` 中 authorizer/变更原语的有效规则（重写接口，不保留旧 `VaultHome` 兼容层与 `PlanHandler` 旧 kind）；纯规则：`shared/{threat, skilldoc, frontmatter, limits, ...}`、`diagnosis/{merge-scan,quality,skill-measure}`、`domain/{memory/memory-model, merge/citations, merge/archive-ops 有效部分, skills/health-*, skills/consolidate-policy, policy/protection, review/analyzers 的 threat/quality/feedback/health/citations}`、`platform/{home-paths,node-io,skill-provider}`、`domain/history-changes` 中 diff/聚焦逻辑（按新模型重写入口）。 |
| **重写** | 应用/任务/平台/客户端主体 | 新 `application/**`、`tasks/**`、`platform/**`（工具、命令、路由、confirm、context、aux、timer）、新 `domain/**` 纯 reducer/use-case 输入；客户端 `client/**` 统一用原生组件/5 视图/原生设置；`package.json`/bundle patch/生成器/契约/门禁/文档。 |
| **删除** | 旧执行/兼容/低价值表面 | 整个 `jobs/**`；`domain/review/{executor,aux-*,auto-delivery,context,model,debt?,...}` 旧执行与投递；`platform/review-aux.ts`、`tool-context.ts` 等 ALS/工具循环；`domain` 中 replay/learningGraph/activity 回填、旧 merge/curator 空转命令、旧 `ops/reachability` 中仅服务旧诊断页的代码；`change/vault-home.ts` 及旧 handler/plan 兼容转换；`kernel` 旧端口（只保留仍需的纯类型或删除）；`migrate/**` 与 `./migrate*` bin/导出；`rows/*` 旧 11 个能力行与 `row-kit.ts`；`evolution-approval` 行/页/配置；`client/ui/primitives/**`、`styles/tokens.css.ts`、自绘 settings header/accordion、`InstallScopeRow`、旧 10 页中的重复/空转页；`core/{cursor,query}` 中不再需要的通用缓存复杂度（可保留精简版）；`shared/contract` 中 PARAM_CATALOG/旧 DTO/退役码表；对应旧测试/守卫/门禁旧码映射/过期台账中与旧结构绑定的部分。 |
| **目标规模** | 约 2.0–2.3 万行 src（含客户端 4–5k），而不是旧 4.5 万；域/应用/任务/平台合计约 1.2–1.5 万，客户端约 4–5k，shared/vault 精简后约 4–5k。 | 数字是预算目标，实施时按实测与价值取舍；**不以行数压缩牺牲不变量**。 |

- **旧设置/旧数据**：Vault 里的技能/记忆/历史/已应用提案保留；旧复核状态/debt/notice 状态不再迁移（新模型重新计算）；旧 pending 提案在升级迁移时标 stale（不静默应用/删除，工作台可见原因）；旧 0.69 数据通道随 `migrate` 退役（0.79 是最后带迁移器的线，已有 expiry 说明；升级文档写明）。
- **旧 profile**：新版本只装 0.4 线；旧 `cordis.patch.yml` 里的旧行被新 bundle patch 替换；旧配置不双读（§2.4）。0.79 的其他包/旧安装说明按发布文档切换，不保留 rc.5 兼容代码。

---

## 7. 备选方案与取舍

| 决策 | 备选 | 取舍理由 |
|---|---|---|
| **模型任务执行** | A. 继续子代理，补文本 JSON 协议 | 保留 JobManager/子代理工具循环/租约/结构化校验四层；输入取决于模型探索；0.4 已删协议。只解决表面破口，不满足“为功能找更合适实现”。**否**。 |
| | B. 原生子代理 + 受限 Agent Preset + 文本 JSON | 对探索型任务合理；但 base/headless 默认无 preset 服务，需额外平台配置；三个旧任务不需要探索；多一层 agent 生命周期/容量/取消/会话记录。**暂不采用**；未来探索型功能再评估。 |
| | C. 一次性 aux 槽位 + 证据包 + strict JSON（本设计） | 信息流最匹配；无 JobManager/子代理；输入确定、可审计、可单测、可限时；平台 auto-review 已验证模式；局限是上下文有界，需要明确的证据分块/超限策略。**采用**。 |
| **模型路由** | 自有 provider/model 配置 + ALS 路由器 vs 原生 `AuxiliaryModel` 槽位 vs 固定 primary | 权威原生设置、按任务选、可自动候选、用户无需学两套；槽位不是授权，所以策略仍由插件管。**采用原生槽位**；Evolution 不再有模型选择器。 |
| **上下文注入** | systemPrompt section / agent.inject notice / pre-step durable context | 前两者要么重编译系统提示、要么依赖 inbox claim/discard 且是用户消息；pre-step 是 0.4 原生 durable context（latest-reminder/runtime-context 已验证），可审计、抗压缩、KV 友好。**采用 pre-step**；只保留一个出口。 |
| **会话状态** | 平台 projection 作权威 / 继续 Vault meta | 第三方不能追加自定义事件、projection 缓存可能滞后、审计/门禁需要内容哈希与跨会话聚合；Vault 已是现成权威。**继续 Vault**；可选 UI projection 不在本期。 |
| **存储** | native storage-domain / 文件权威 + skill-filesystem / Vault | 见 §1；Vault 的事务/历史/提案不可替代；文件权威会重新引入双权威+reconcile 复杂度且沙箱不允许；**保留 Vault**，但重写其上的应用层、删兼容层。 |
| **审批** | 自建审批引擎/待批页/TTL vs 原生 approval only vs userQuestions approval-intent + 统一提案 | 自建与平台重复且审批页是旧债；approval.request 需要 open turn 无 timeout、后台无法可靠调用；userQuestions 有原生卡片、timeout、remember（CUA 先例），后台则用持久提案+工作台确认。**混合为两控制面**（§5.9）：策略门 + 前台原生确认 + 后台提案。 |
| **后台任务** | 原生 `ctx.jobs` vs 自建 JobManager vs 无任务层 | 任务短时且有界；`ctx.jobs` 非持久、需 live owner/controller、只有输出环，带不来价值；自建 JobManager 已证明是复杂度/租约 bug 来源。**移除任务层**，保留请求内异步 + 原生 timer/取消。 |
| **UI 框架** | 继续自建设计系统 vs 原生 primitives/tokens + 域组件 | 自建 tokens/dark 与平台主题脱节、原生 Modal portal 不继承 scoped 变量、重复维护 8 语/多套控件；原生组件已覆盖大部分，保留少量域组件与布局 CSS 更轻且更一致。**采用原生**。 |
| **路由/远程** | Typert remote vs exact routes | 外部包 Typert 生成/自挂复杂且非 turnkey；两条 owner-only exact route 足够；无服务端推流需求。**保留 exact routes 瘦适配**。 |
| **行粒度** | 保留 12 能力行 vs 单运行时行+UI 行 | 行是旧多包切分与每行独立服务实例化的来源；用户可见安装形态只有 all/host；配置和 surface 在一个 schema 内更易检查一致性；平台 native aux 偏好行独立于我们的行。**合并为 1+1**（+3 平台行）。 |
| **配置** | 保留旧行名/双读 vs 单行+一次性映射/重置 | 双读是长期兼容债；设置量大幅减少后重置可接受，必要时离线映射；**单行、不双读**。 |

---

## 8. 实施分期与验收（设计基线，不含实现承诺）

**Phase 0 — 基线与回退（先于写码）**
- 冻结精确平台 tag/工作树；备份现有 Vault 与 profile；记录 0.79 行为基线；确认本设计评审通过并升版。
- 回退：保留 0.79 安装包/分支与 Vault 备份；新版本使用同 schema，回退只需重装旧包（旧包不识别新状态时保留数据但可能重算状态，需在发布说明标明）。

**Phase 1 — 原生地基（可展示功能：记忆/技能库/编写/搜索/工作台骨架）**
- 完成单运行时行+UI 根行、单 `evolution` 配置、Vault 新应用层/统一写管线（删除 VaultHome/PlanHandler 兼容层）、原生工具（memory/skill_manage/skill_search，含 presenters/annotations/host）、SkillProvider 适配、pre-step 记忆上下文、原生客户端壳/5 视图骨架/原生设置/原生 locale/原生组件与 tokens、exact route 瘦客户端。
- 退出门槛（全绿才进 Phase 2）：0.4 fresh profile 真机安装与加载；记忆/技能 CRUD/历史/撤销/归档/外部编辑/预算/确认三模式/模型策略策略门；重启/压缩后记忆上下文正确；无旧 UI kit/tokens/旧行；单元 + 真实 Cordis/Loader/Agent 集成测试。

**Phase 2 — 原生智能（复核/反馈/整理/合并/洞察/提案）**
- 完成 TaskRunner + 3 个 aux 槽位/偏好行 + 5 个任务与 strict JSON/修复重试；删除 jobs/subagent 依赖；复核自动/手动统一、pre-step 提醒、原生 message feedback 接入；整理调度与提案；合并作者+确定性校验+提案；洞察/健康/维护合并；统一提案工作台与确认；删除旧审批/replay/params/空转命令。
- 退出门槛：真实模型（非 mock）完成自动复核、手动复核、整理提名、合并作者、精简；无效 JSON/schema/超时/取消/无路由分别有 typed 结果且不写入；提案批准/stale/拒绝全路径；模型策略/三确认模式在 root 与子代理/无 UI 环境下行为符合设计；无子代理/JobManager/旧审批引用。

**Phase 3 — 收口与发布**
- 删除旧迁移器/退役命令/残余页面/脚本/测试/过期台账；重建包元数据/生成器/G05 契约/门禁/文档（features/tools/configuration/README/INSTALL/升级说明）；C 端 UI 走查（真实 Chrome，看板/列表/空态/错误/暗色/窄屏/键盘焦点）；fresh registry 0.4 profile 真机 web + desktop；PTC 模式内调用 Evolution 工具、确认/权限、上下文注入、重启恢复；发布前独立复核。

**验收口径（必须真机/真实模型，不以单测替代）**
- 0.4 宿主：两形态 all/host × web/headless（desktop 按环境）；all 2+3 行、host 1+3 行（aux 偏好行）；无 register/attach 失败；无 0.3 兼容代码/包引用。
- 真实模型任务：`review.auto`/`review.deep`/`merge.author`/`curator.nominate`/`condense` 各至少 1 次成功 + 各自失败/超时/畸形输出负例；记录实际 route/usage/耗时/artifact。
- 上下文：记忆更新后下一 step 生效、systemPrompt 不变；压缩/重启后重注入；复核 notice 只投一次且不可在 `<system-reminder>` 内注入指令；子代理/ fork 不重复计数。
- 写入：确认 auto/ask/timeout/unavailable；模型白名单允许/拒绝；pinned/protected/读证据/威胁/预算负例；提案批准/stale；撤销/恢复/合并回滚。
- 兼容边界：只声明/只运行 0.4.0-rc.1+；旧 0.3 profile 明确拒绝安装；0.79 Vault 数据升级不丢技能/记忆/历史。

---

## 9. 风险、未决问题与必须实测项

| # | 风险/未验证 | 影响 | 应对/验证 |
|---|---|---|---|
| R1 | 外部 bundle 的 `AuxiliaryModel.bindSlot` + `auxiliary-model-*` 偏好行在 all/host × web/desktop 的原生设置中是否按预期出现（`page:'builtin'` vs `'bundle'` 的归属/可见性/标签本地化） | 用户找不到/不能改任务模型 | Phase 2 首件事在 0.4 真机验证；必要时改 `page`/行位置/label；保留“缺省 primary”兜底但不静默降级 |
| R2 | 外部插件的自定义 `MessageSourceMap` source（`evolution-memory/review/handoff`）在平台 Session 持久化重载、压缩、UI 渲染、desktop 中的接受度 | 上下文不显示/被拒/丢消息 | 用 `createUserMessage` + 0.4 真机验证 session reload/compaction/UI；不依赖未知 event type（只是 user/message 的 source 字段） |
| R3 | 一次性证据包 + ≤4 技能全文可能超模型上下文；review/merge 质量是否达到旧子代理/工具循环水平 | 证据超限或判断质量下降 | 明确 `EVIDENCE_TOO_LARGE`/逐技能拆分/汇总；实现前用真实模型在现有样本上 A/B 评估复核与合并质量；若核心质量不足，再把“探索型”任务作为独立新设计（原生受限 preset 子代理）评估，不恢复旧 JobManager |
| R4 | `userQuestions.ask` 在子代理/无 UI/headless/desktop 不可用时的实际返回与等待行为 | 确认卡死或误放行 | 适配器把 `unavailable`/异常映射为 typed 不可用 → **不写入**；`ask` 仅在 root live agent 下调用；超时用原生 `timeoutMs`；真机覆盖 auto/ask/timeout 与无 answerer |
| R5 | 模型白名单对 aux 任务的语义：aux route 解析结果与允许名单的匹配（自动/候补/回退 primary）；策略只限模型发起操作，用户显式操作不受限 | 误拦截/漏拦截 | 在 TaskRunner/authorizer 记录实际 route 后再判定；空 allowlist 拒绝；真机验证自动复核/自动整理被跳过、用户命令/批准仍可用 |
| R6 | 双进程共享 home（web+desktop/多 profile）时自动复核/整理重复运行、提案并发 | 重复模型调用/提案竞态 | 复核按 session 只由持有 live session 的进程调度；整理 tick 用 Vault/home 锁互斥；提交 CAS 冲突显式 stale；真机双进程验证 |
| R7 | 单行/单包与原生插件管理器/bundle 详情/aux 行的关系；12→2 行导致旧门禁/契约/计数全部重写；配置不双读导致 0.79 用户设置丢失 | 安装/升级体验、门禁大改 | 一次性迁移 CLI+升级说明；门禁按真实公开接口重建（不再维护行清单锚点）；fresh registry 验两种安装形态；设置重置在发布说明置顶 |
| R8 | 删除 replay/学习图/params/独立页/旧命令/迁移器影响少数用户 | 用户可感能力减少 | 设计判断：这些是重复/旧账/低信号表面；在发布说明列“退役清单+替代入口”（如 replay→原生会话/工作台、params→设置、doctor→状态卡）；保留的有价值能力（历史/恢复/合并/整理/复核/反馈/健康）都保留 |
| R9 | 需新增平台包依赖（如 `@deepseek-ai/dsh-llm`、`@deepseek-ai/dsh-tools` 类型、`@deepseek-ai/dsh-auxiliary-model`/`slot`、`schemastery` 已用、`zod`），与 plugin 发布依赖/semver/平台线约束 | 安装失败/版本错配 | 依赖锁到平台线；G05/发布准备脚本按新平台线生成；只用公开导出；真实 fresh profile 验证 |
| R10 | 复刻 `VaultHome`/旧 domain 的规则到新应用层可能引入回归（读证据、保护矩阵、合并/抽取、预算、reconcile） | 数据丢失/越权写 | Phase 0 冻结不变量与负例；纯规则先搬测试；真实模型/真机负例；备份+回退；评审要求逐条对账 |
| R11 | 原生 `code.viewer`/`DiffBlock`/`SettingsForm` 在外部插件 bundle 中的可用性与样式一致；历史对比（Markdown 渲染对比 vs 行 diff）的语义 | UI 体验回退 | 用原生组件为主、保留少量域组件；不假装文本对比是行 diff；真实浏览器/暗色/窄屏截图验收 |
| R12 | 不在本期但应留下接口的能力：探索型复核、服务端推流/任务列表、UI badge projection、workspace/远程主机执行 | 未来扩展成本 | 架构预留：TaskRunner 可增加探索任务类型；exact routes 可升级 remote；projection 可作纯 UI；不提前实现死抽象 |

---

## 10. 设计变更记录

- v1（2026-12-27）：首版，待独立评审。
