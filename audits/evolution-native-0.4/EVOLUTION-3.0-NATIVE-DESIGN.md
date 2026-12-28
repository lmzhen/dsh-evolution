# DSH 0.4 原生目标架构（v7 · 从需求从头设计，产品契约冻结）

- 状态：**v7 从零设计稿**（2026-12-28）。此前 v1–v6 原文留存 `.v1.md`…`.v6.md`；本稿**不沿用旧设计结构**，只保留经源码/评审验证的关键事实、用户约束与经验教训，按“最新要求 + 0.4 原生能力 + 2026 模型工具调用现实”重新推导。
- 目标平台：`dsh-v0.4.0-rc.1` 精确线（tag `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码 `D:\dsh\_lab\dsh-040-rc1-source`）；不做 0.3 双线；后续 0.4.x 按平台线升级流程推进。
- 产品基线：0.79.0（`@lmzhen/dsh-evolution*`，platform line `0.3.0-rc.5`）的用户可感功能契约；证据来源 `docs/features.md`、`docs/tools.md`、`docs/configuration.md`、既有命令/API/UI/测试/平台真机探针。
- **最新要求（本稿最高约束）**：宏观用户可感功能不变；只做 0.4 必须要做的；有意选择只允许“实现变化、用户可感功能不变”；任何非做不可的功能侧变动逐条详细汇报，不得隐瞒；不把旧设计里的实现假设带进来。
- 历史评审：Round 1/2/3 见 `REVIEW-ROUND-1.md`…`REVIEW-ROUND-3.md`；v7 为新推导，待独立复核。

---

## 1. 设计立场：为什么是“从头设计”，以及保留什么

### 1.1 两条正交的轴

| 轴 | 本稿处理方式 |
|---|---|
| **产品契约轴（冻结）** | 用户可感的功能、入口、输入/输出、设置/默认值、页面/命令、审批/白名单语义、错误/超时/回退、子代理/运行可观测性、数据与迁移——按 0.79 基线**逐项冻结**；不是“旧代码结构”，而是“用户可观察行为”。 |
| **实现架构轴（重设）** | 不继承 v1–v6 的组件划分/旧 `JobManager`/旧端口抽象/旧执行器假设；从“产品需要哪些能力 + 0.4 原生提供什么 + 2026 模型如何工作”重新定义组件、职责与边界。只在能证明“用户可感不变”的前提下做实现重构。 |

### 1.2 只保留的“之前重点结论/思路”

1. **0.4 唯一确定强制改的接口**：子代理结构化输出协议被删（`outputSchema`、`structured`、`structured.ts`），直接影响旧 3 个 Job 型能力；其它旧依赖面在 0.4 仍可用（已豁免装载 0.79 的 host/API/UI/设置/白名单/curator 探针；但旧功能全链路尚未全验，列前置门）。
2. **2026 模型能力判断（用户）**：模型直接多轮调用工具效果最好；结构化终稿/固定工作流已过时。模型任务应采用原生 Agent loop + 工具，让模型自主读/判断/提交/自纠；最终 assistant 文本是给人看的摘要，不做程序解析。
3. **真实子代理承载可观测性/上下文**：子代理 catalog/descriptor/面板/continuable/配额/深度、父 preset/persona/system prompt/AGENTS.md/委派段/compaction、继承工具/读证据/usage 是旧功能体验的一部分；独立 Worker 会确定丢失这些（v5 教训）。
4. **提交必须走完整业务校验**；成功必须要求原生 turn `completed`；错误码/阶段映射要与旧一致；merge 任务 prompt 不能留“Do not call a model tool”冲突；测试/文档/回退同样要改；禁止静默降级/顺手扩围。
5. **产品契约一致性优先于内部优雅**：任何实现重构都必须能通过冻结契约测试 + 旧功能 0.4 兼容前置门 + 真实模型 A/B；未验证不得宣称“无缝”。

### 1.3 不保留什么（防过拟合规则）

- 不把旧文件边界（`jobs/manager.ts`、`JobSubagentPort`、`rows` 的调用方式）当作架构起点；它们只是旧实现。新架构的组件由**职责与产品契约**推出（§4）。
- 不保留旧 `JobManager` 的机制细节（租约/父子状态/端口形状）作为必然；只保留用户可观测的 run 记录/状态/错误/childSessionId/timeout/cancel/busy/active-child 语义。
- 不把 v4/v5 的 Worker/aux 槽位/单配置/UI 合并/额度默认等带入；它们不是产品需求。
- 不把“为了最小 diff 而保留旧设计”当默认答案；但**实现圈定**仍遵守“只做必须/不改变可感功能”——见 §7：新 Runtime 只接管被 0.4 强制的执行子系统，其余产品引擎冻结保留。

---

## 2. 冻结的产品契约（设计规格）

> 这些是“用户可感功能不变”的具体化；新架构必须满足。实现可重写，契约不可漂移。完整清单以 0.79 文档/测试为准，以下为设计锚点。

### 2.1 能力域与不可改契约

| 能力域 | 必须保持的用户可感结果（摘要） | 本批是否动内部实现 |
|---|---|---|
| 记忆 | `memory` 工具操作/预算/文件投影/注入时点/确认/错误；工作台记忆视图 | 否 |
| 技能库/搜索/作者 | `skill` 加载、`skill_manage` 14 动作（含 inspect 全量、extract 两步、反馈、pin）、`skill_search`、历史/撤销/恢复/归档、外部编辑 reconcile；工作台 10 页中相关视图 | 否 |
| 自动复核/自动维护 | `reviewMode=inject|aux`、自动写、通知/唤醒/notice、阈值/cadence、budget/evidence/审批/白名单、`review.view` | 否（旧 ReviewExecutor + 既有链路保留） |
| **深度复核 / 合并作者 / 整理提名** | 入口/输入/输出文本或提案、只读或提案不直接写、二级审稿/审批/undo、runId/错误/超时/并发、真实子代理的目录/面板/trace/可打开/continuable/配额/深度/上下文/工具/读证据/usage | **是：仅这 3 项的执行/交付子系统**（§3–§6） |
| 整理/精简/合并下游 | curator 确定性扫描/autoArchive/llmReview/condense/报告/命令；merge AuxModel 二审/提案/审批/undo/命令 | 否（消费新 Task 输出同旧对象） |
| 审批/确认/模型白名单/政策 | `evolution-approval` 待批/TTL/页面/确认策略、`skillWriteConfirm`(含 ask 不可用旧行为)、mergeApproval、白名单/ALS/route gating、保护/读证据/预算/威胁/模型策略 | 否 |
| 上下文/通知 | 记忆 systemPrompt section、review inject/aux notice/wake、handoff、消息事件 | 否 |
| 交互面 | 12/8 能力行、7 卡 46+2 字段及默认、10 页、25+ 命令、2 exact routes、工具 schema/文案、8 语、安装范围行、导出/bin | 否 |
| 审计/诊断/退役面 | run/诊断/健康/维护/回放/学习图/params/doctor/迁移器（migrate/migrate-e2）/错误码；旧数据兼容 | 否（新 Runtime 须兼容旧 run 记录/读 API/诊断语义） |

### 2.2 3 个强制任务的冻结契约（从产品反推，不是从旧端口反推）

| 契约项 | 深度复核（deepReview） | 合并作者（mergeAuthor） | 整理提名（curateNominate） |
|---|---|---|---|
| 用户入口 | `/evolution review --deep`（选定技能） | `/evolution merge pair`（target/sources/mode/instruction） | `/evolution curator nominate <skills...>` |
| 前置 | 需要 live 会话/父 Agent；无则旧错误（`NEEDS_LIVE_SESSION`/`JOB_UNAVAILABLE` 语义） | 同左 | 同左 |
| 输入约束 | skills≤4、input≤256KiB、技能名合法/去重等旧校验 | target/sources≤4、source≠target、instruction 可选等旧校验 | skills≤4、旧校验 |
| 执行体可观察性 | **真实子代理**：继承父 preset/persona/system prompt/AGENTS.md/委派段/compaction/工具/route/maxTokens/cwd/策略/配额/深度；子代理目录/面板/运行徽标/可打开/continuable；`childSessionId`；读技能 usage/证据如旧；job-child-read-only 仍拦 `skill_manage`/`memory`；超时 120s/并发 1/busy/cancel 同旧 | 同左 | 同左 |
| 模型行为 | 原生多轮工具调用；读技能/支持文件/证据；**不写库**；可自纠。 | 原生多轮工具调用；读材料/约束；产出合并稿/support；**不写库**；下游既有 AuxModel 二审/提案/审批/undo 原样。 | 原生多轮工具调用；读技能/证据；**不写库**；只提名/理由。 |
| 输出契约 | `{summary, findings:[{skillId, severity:'info'|'warn'|'error', message}]}`；下游拼 `深度复核完成（runId）:…` 文本 | `{target, content, sources, supportFiles?:[{path,content}]}`；下游 `toProposalDraft`/AuxModel 二审/提案 | `{summary, nominations:[{skillId, reason, action:'archive'|'merge'|'consolidate'}]}`；下游拼文本 |
| 失败/状态 | run 记录/状态/错误码同旧：校验/下游拒绝 `JOB_OUTPUT_INVALID`；无有效结果/非 completed→`JOB_FAILED`；unavailable/busy/timeout/cancel 同旧；timeout 120s（自启动计时） | 同左 | 同左 |
| 运行可观测性 | runId（`run_*`）、childSessionId、status、input/result/error、proposalIds、active child 期间排除、孤儿恢复/持久化行为；rows/诊断读法同旧 | 同左 | 同左 |
| 无新增 | 新配置/新 UI/新工具不暴露主 Agent/新提案类型/新默认/新治理 | 同左 | 同左 |

### 2.3 产品契约的判定规则

- 只有“用户可观察行为”算契约：命令/工具/设置/页面/API/DTO/错误码/输出字段/默认值/顺序/持久化/可观察 trace/子代理可见性/配额/读证据/usage。
- 纯内部模块边界、类名、锁实现、事件内部结构不算契约，可重写；但若其改变上述可观察项即不算“可感不变”。
- 任何无法避免的契约差异必须列入 §8 并由用户知情；不自行把“改善”当“不变”。

---

## 3. 0.4 原生约束与关键事实（只保留决定设计的）

| 事实 | 设计含义 |
|---|---|
| 子代理结构化输出被删；`SubagentResult` 仅 `{output,diagnostic?,stopReason}`；`startActivation` 不再传/校验 outputSchema。 | 3 个旧 Job 的“平台终稿结构化结果”不可用；必须换结果交付协议。 |
| 真实 `startActivation` 是完整原生多轮工具 Agent：子代理继承父选项（`parent.model.current()`+`parent.options.maxTokens` 等）、父组合（无独立 preset 时 `composeFrom(parent)`）、父 cwd/lineage/origin/delegationDepth/agentPreset；manager 写 descriptor/catalog/占配额/写子代理事件；子代理有完整 UI/续聊/compaction/工具/读证据。 | 保真的执行载体是真实子代理（不是独立 Worker/伪 origin）。产品契约（trace/catalog/工具/上下文/配额/证据）只有它全部满足。 |
| 平台 `agent/created` 在 Agent setup 完成之后、首轮装配之前触发；可在 `agent.ctx.inject(['tools'], scope => scope.tools.register(...))` 向该 Agent 作用域注册工具；`tools.register` 只进本 scope；父/其它 Agent 不可见。 | 新 Runtime 可以在不污染主 Agent、不替换继承工具/提示的前提下，给本次任务子代理注入“结果提交工具”。这是从原生扩展点推出的机制，不是旧端口延伸。 |
| `AgentOptions` 合并可扩展（`assertAgentOptions` 只校验 maxTokens）；`startActivation` 支持 `agentOptions` 覆盖；`exec.concludeTurn()` 可结束当前 turn；`defineTool`/`ToolDefinition`/`output` schema 是公开工具协议。 | 子作用域工具可用**内部任务标记**（如 `agentOptions.evolutionJobToken`）与 run 精确关联；提交后可原生收尾；结果作为工具调用参数，不是终稿 JSON。 |
| 0.4 base 的 `spill-policy`（12500 inline）、Web 顶层无 `tool-skill`/无 `compaction`/不自动挂 preset、headless 只等自身 agent 等。 | 这些都影响“独立自建 Agent/Worker”方案；真实子代理继承父组合/压缩，自然规避；不使用 Worker/不挂 preset/不做自有读工具。旧功能 0.4 兼容另设前置门。 |
| 旧 3 Job 之外依赖（`llm.stream`、`tools.getAll/execute`、`userQuestions`、`approval`、`systemPrompt.section`、`configForms`、`skill` provider、`connection.fetch`、slots/primitives/locale、`agent.inject/followup`、`available` 条件）在 0.4 源码仍在；旧豁免探针部分通过；完整旧功能链路未全验。 | 旧功能不因该删除失效，本批不必改；但必须做 0.4 旧功能全链路前置门，发现平台导致的断裂单列证据/最小修复/汇报。 |
| 2026 模型：多轮工具调用 > 一次性结构化终稿/固定流水线；用户方向明确。 | 新任务执行采用原生 Agent loop + 工具；结果用工具提交；不解析终稿；不设固定阶段；校验错误由工具反馈供模型自纠。 |

---

## 4. 从零推导：设计空间与目标架构

### 4.1 设计问题分解（先于组件）

对“3 个被 0.4 打破的模型任务”，需要同时满足：
1. **结果可机器消费**（旧下游要同形对象/同错误码/同 run 记录）；
2. **模型以 2026 方式工作**（原生多轮工具、自主推理、工具提交/自纠，不解析终稿、不固定 workflow）；
3. **完整保留旧执行体可观察性**（真实子代理 catalog/UI/trace/continuable/配额/深度/父 preset/persona/系统提示/AGENTS.md/委派段/compaction/继承工具/读证据/usage/route/cwd/policy/120s/busy/cancel）；
4. **不改变主 Agent/父 Agent/其它子代理的工具面与行为**；
5. **协议/校验/失败/完成语义可靠且与旧契约一致**；
6. **实现边界清晰、长期可扩展**（未来其它模型任务可迁入同一 Runtime 而不改产品契约）；
7. **只做强制范围**（其余产品引擎冻结）。

### 4.2 候选设计（全部从头评估，不只比较旧方案）

| 方案 | 结果交付 | 可观察性/上下文 | 对主 Agent 影响 | 结论 |
|---|---|---|---|---|
| A 真子代理 + 子作用域提交工具（`agent/created` 注入、内部任务标记关联） | 工具调用参数（完整校验），自由文本仅摘要 | 真实子代理全部保留（catalog/工具/preset/压缩/证据/配额） | 无（工具仅子代理 scope） | **采用** |
| B 真子代理 + 全局提交工具 | 同上 | 真子代理保留 | 主 Agent 工具列表多一个工具（产品契约变） | 否 |
| C 真子代理 + 自定义 preset/单独工具面 | 同上 | 改父组合/persona/工具；base/headless 无 preset 服务 | 可能变 | 否 |
| D 独立原生 Worker + 自有只读工具/restrict/伪造 subagent-origin | Worker 自有提交工具 | 丢真实子代理面板/打开 trace/继承 preset/提示/工具/压缩/证据/usage/配额/深度；伪 origin 还打不开 UI | 无 | 否（Round 3 已证） |
| E 真子代理 + 终稿文本 JSON 解析 | 解析 assistant 文本 | 真子代理保留 | 无 | 否：2026 方向反对结构化终稿；脆弱/无工具自纠/旧实现正因此坏 |
| F 主会话续跑/inject 让主模型做这些 Job | 主模型在对话内完成 | 改变用户对话/无独立子代理 run/trace/超时语义 | 有 | 否：改变可感行为 |
| G 一次性结构化 TaskRunner/固定两阶段 | JSON 终稿 | 无原生工具环 | — | 否：方向过时且改变任务质量/行为 |
| H `ctx.jobs` | 需另接输出 | 无子代理继承/非持久/需 controller | — | 否：不解决子代理上下文/结果协议 |

**选择 A 的第一性理由**：只有 A 同时满足 §4.1 的 1–5。它不是“旧 port 的保留”，而是从原生扩展点（`agent/created` 子作用域工具、`AgentOptions` 扩展、`exec.concludeTurn`、真实 `startActivation` 继承）推导出的机制。

### 4.3 目标架构（新组件，不沿用旧 Job/Port 结构）

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 产品表面（冻结契约）                                                         │
│ commands · 2 HTTP routes · tools(memory/skill_manage/skill_search) ·         │
│ settings(7卡46+2) · client(10页/原生UI既有) · plugin rows(12/8) · i18n/meta   │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ 同一 DTO/命令/查询/文本/错误/提案/事件
┌───────────────────────────────▼─────────────────────────────────────────────┐
│ 应用/领域引擎（产品行为 owner；本批冻结）                                    │
│ ReviewService/ReviewCoordinator/ReviewExecutor(aux/inject) · MergeService(+Aux 二审)│
│ CuratorService/CondenseService · Memory/Skills/Authoring/Search/Health ·      │
│ Approval/Policy/Whitelist/ReadEvidence/Budget/Threat · Diagnostics/Insights   │
│ Vault/Change/ReadModels/Projection · 旧迁移器                                 │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ 3 个强制任务改走新的 TaskGateway
┌───────────────────────────────▼─────────────────────────────────────────────┐
│ ★ Agency Runtime（本批从头新建，唯一内部重写面）                              │
│  TaskGateway ── run(kind,input,opts)→TaskOutcome / start / wait / cancel      │
│  TaskDefinitions[deepReview, mergeAuthor, curateNominate]                     │
│     prompt composition · outcome schema/完整 validator · result sink · limits │
│  TaskCoordinator（run 生命周期/状态机/超时/并发/取消/live parent/active-child） │
│  RunLedger（Vault runs 持久记录/恢复/读模型；兼容旧 run 字段/读法）            │
│  TaskExecutor（真实 startActivation spawn；不改继承/预设/工具/提示）            │
│  OutcomeInjector（agent/created 子作用域注册 evolution_job_submit；内部标记关联）│
│  OutcomeTool（工具参数=旧 outcome schema；完整校验；首合法提交锁定；concludeTurn）│
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ 原生子代理/Agent loop/工具/会话
┌───────────────────────────────▼─────────────────────────────────────────────┐
│ DSH 0.4 原生：subagent(spawn/catalog/preset/composition/compaction/tools/    │
│ evidence/usage/quota) · agent loop · session log · systemPrompt · tools      │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │ 权威状态
┌───────────────────────────────▼─────────────────────────────────────────────┐
│ Vault（state.db 既有 schema v5）：objects/commits/proposals/events/runs/      │
│ read_evidence/meta… + skills/memories 物化投影（全部不因本批改 schema）        │
└─────────────────────────────────────────────────────────────────────────────┘
```

**边界原则**
- **产品表面/应用领域引擎**：冻结；测试与 A/B 以它们的行为为准。
- **Agency Runtime**：新设计，只服务 3 个被 0.4 打破的模型任务；旧 `jobs/` 的通用执行/端口/租约/状态实现不保留为设计骨架。只保留产品可观察的 run 语义（§5.3）与结果/错误契约。
- **非强制模型引擎**（旧 ReviewExecutor aux/inject、merge AuxModel 二审、curator LLM/condense）：留在冻结应用层；未来若迁入 Agency Runtime，必须作为独立项目证明可感不变；不构成本批依赖。
- **数据**：Vault/run 表/schema 不变；RunLedger 适配既有表/读法/恢复语义；不新增表/字段类型/迁移（如需要内部字段则仅使用既有列/JSON，不改变可观察输出）。

---

## 5. Agency Runtime 详细设计（从头定义）

### 5.1 TaskGateway（产品与执行之间的唯一契约）

```ts
type TaskKind = 'deepReview' | 'mergeAuthor' | 'curateNominate'
interface TaskRunRequest<K> { kind: K; input: InputOf<K>; sessionId: string; actor: Actor; origin: Origin; signal?: AbortSignal; model?: string }
type TaskOutcome<K> = { runId: string; result: OutcomeOf<K> } | { code: string; params: Record<string, unknown> }
interface TaskGateway {
  available(): boolean                      // 与旧一致：agents.get + subagents.startActivation 可用
  run<K>(req: TaskRunRequest<K>): Promise<TaskOutcome<K>>
  // 旧对外读/控制只需这些；不暴露旧 JobManager/Port 类型
}
```
- `run` 保持旧行为：校验/并发/live parent/等待终态；成功返回 `{runId,result}`；失败返回 typed `{code,params}`（旧 rows/merge/curator/命令的转换错误码逻辑原样保留在消费适配器，或 Runtime 返回同旧 `JobRun` 状态供适配器读取）。
- 消费者适配器：`rows/review.ts runDeep`、`merge-author-port.ts`、`rows/curator.ts runNominate` 改为经 `TaskGateway` 取同形 `result`/错误，输出文本、提案、二审、审批、undo 逻辑原样。产品代码的其余部分不认识 Runtime。
- 旧 `JobManager`/`JobSubagentPort`/`session-job`/`active-children` 等作为旧设计骨架删除/不再被新 Runtime 继承；其行为契约由 TaskCoordinator/RunLedger 重新实现并测试锁定。

### 5.2 TaskDefinition（每个任务的产品契约单元）

```ts
interface TaskDefinition<I, O> {
  kind: TaskKind
  limits: { maxSources: number; maxInputBytes: number; timeoutMs: number; maxConcurrent: number } // 三个均沿用旧值：4 / 262144 / 120000 / 1
  validateInput(raw: unknown): I
  buildPrompt(input: I, parentContext): ContentBlock[] | string   // 旧任务语义 + 输入 + 提交工具说明；不写固定阶段/不要求终稿 JSON
  outcome: {
    schema: JsonSchema                                             // = 旧 output schema 字段（见 §2.2）
    validate(outcome: unknown, input: I): asserts/typed errors     // 完整业务校验；调用/复用旧 validateJobOutput 的确定性规则
    toolName: 'evolution_job_submit'
    description: string
  }
  sink(input: I, outcome: O, run: TaskRun, deps): SinkResult       // 只读/提案/文本的数据准备；新 Runtime 不写库；既有下游执行与记录
}
```
- 3 个定义：
  - `deepReview`: input `{skillIds}`；prompt 原任务语义（只读、findings 证据约束）+ 输入 + “完成后调用 `evolution_job_submit` 提交 `{summary,findings[]}`；最终回复只给简短摘要”；sink 产出同旧 findings 对象供 `rows/review` 拼文本/run 记录；**不写库**。
  - `mergeAuthor`: input `{target,sources,instruction}`；prompt 由 `domain/merge/authoring.ts` 现有合并规则/内容快照生成，**两处 “Do not call a model tool” 改为通过 `evolution_job_submit` 提交**（其余规则/字段说明保留）；提交 schema `{target,content,sources,supportFiles?}`；sink 交旧 `toProposalDraft`/merge 提案 + AuxModel 二审不变；**不写库**。
  - `curateNominate`: input `{skillIds}`；prompt 原只提名语义 + 提交说明；schema `{summary,nominations[]}`；sink 交旧文本拼装；**不写库**。
- **旧 `jobs/specs.ts`/`jobs/output.ts` 的字段/限制/确定性校验规则保留为产品契约测试基线；新 Runtime 以自己的 TaskDefinitions 实现同规则（可复用纯函数/常量；不把旧 JobManager/Port 结构带入）。**

### 5.3 TaskCoordinator + RunLedger（运行生命周期，重新实现旧可观察语义）

状态机：`running → completed | failed`（含超时/取消/启动失败；孤儿恢复=旧行为）。字段/读法保持旧 run 记录可观察项：
- 标识/上下文：`id`（`run_*` 格式）、`kind`、`status`、`actor`、`origin`、`trigger`、`sessionId`、`input`、`createdAt`、`timeoutAt`、`finishedAt`、`childSessionId`、`result`、`error{code,params}`、`proposalIds`；持久化到 Vault `runs`（旧表/旧读法/旧恢复兼容）。
- `start` 流程：`validateInput` → 必须 live parent/available（否则旧错误）→ 并发检查（运行中同 kind ≥ maxConcurrent → `JOB_UNAVAILABLE reason busy`）→ 持久 running 记录 → 启动超时（120s；从启动前计时，同旧）→ `TaskExecutor.start`（真实 startActivation spawn + OutcomeInjector）→ 登记 `childSessionId` 到 run/active-child fencing → 等待子代理结果/提交。
- 超时/取消：`AbortSignal` 取消子代理（`activation.dispose`/signal）；状态终态与旧一致（failed/cancelled 语义、`error.code`）；清理 active-child/监听/pending；不遗留运行中记录（旧恢复逻辑在打开时处理孤儿 running，RunLedger 重实现同语义）。
- 结果：子代理 `stopReason==='completed'` 且已接受合法提交 →（若 sink 产出 proposal）跑既有 merge 提案/AuxModel 二审等下游；成功记 result/proposalIds → completed；无提交/非 completed → failed error（下游适配器映射 `JOB_FAILED`，同旧）；提交对象通过工具校验但 downstream 校验失败 → `JOB_OUTPUT_INVALID`；异常/启动/无服务 → 同旧 `JOB_UNAVAILABLE` 等。
- active-child：run 的 `childSessionId` 在运行期间进入旧同款 active-child 集合（供 review 排除/工具只读门/取消）；结束后移出；行为契约与旧一致（旧 job-child-read-only 仍拦该子代理的 `skill_manage`/`memory`）。
- 读/恢复：保留旧 run 读取接口/诊断字段/恢复策略；不新增用户可见字段；内部实现可为新 RunLedger 但落同一 Vault 表/格式（`vault/run-store.ts` 兼容或替换实现，不迁移 schema）。
- **不保留的旧内部**：旧 JobManager 的端口接口/租约计时器结构/父子 active 结构/handle 形状；只重新实现其产品契约，不把旧实现作为新架构抽象。

### 5.4 TaskExecutor + OutcomeInjector（真子代理；最小侵入）

- `TaskExecutor.start(def, input, parent, signal)`:
  - 仍调用 `ctx.subagents.startActivation({provider:'spawn', parent, prompt:def.buildPrompt(...), signal, delivery:'caller', label:旧 label=kind, agentOptions:{evolutionJobToken: runToken}})`；**不传 outputSchema**；不传 agentPreset/cwd（与旧一致）；不改变父 route/preset/tools/persona/compaction。
  - 子代理为真实子代理（catalog/descriptor/continuable/面板/配额/深度/证据/usage 全同旧）。
- `OutcomeInjector`:
  - 创建 runToken（随机、仅内部）；`pending: Map<token, {def,input,run,socket}>`；监听 `agent/created`（ownerCtx.effect 托管/卸载清理）。
  - 收到 `agent/created`：取 `agent.options.evolutionJobToken`；只在 marker 命中、且 `agent.session.header.origin==='subagent'` 时处理；通过 `agent.ctx.inject(['tools'], scope => scope.tools.register(def.tool(...)))` 注册子作用域 `evolution_job_submit`；无 `restrict`、不改父/主/其它工具；注册失败置错，TaskExecutor.start 在 `startActivation` 返回后检查失败→dispose+`JOB_UNAVAILABLE`（fail-closed，不静默退回旧协议/文本解析）。
  - 关联：marker 置于 `AgentOptions`（扩展字段，仅内部；不进入模型/请求/持久化/用户配置）；不靠 label/parent 碰撞匹配。
  - 生命周期：pending 在 run 终态/取消/启动失败清理；子作用域工具随子代理 scope 释放；不注册全局工具。
- `OutcomeTool`:
  - 名字 `evolution_job_submit`（仅 Job 子代理内部可见；主/父/其它 Agent 不可见；不写入 `docs/tools` 的主工具列表，只说明内部）。
  - `parameters` = def.outcome.schema（需 spike 验证平台工具 schema 接受该 JSON Schema；若需形态适配，保持字段/语义/校验不变并汇报）。
  - `execute(args, exec)`：首个合法提交前，`validate` 完整规则（旧 `validateJobOutput` 同语义）+ `maxInput/输出限制`；失败抛工具错误（含清晰可行动信息），模型可下一轮修正；成功即锁定 `accepted`（后续提交返回错误，不覆盖）；调用 `exec.concludeTurn()`（若平台可用/生效）结束本轮；返回 `{ok:true}`。**不写库/不触发审批/白名单写门**（提交不是领域写操作）。
  - `TaskExecutor` 的 result：等待 `activation.result`；仅 `stopReason==='completed'` 且 `accepted` 存在时 resolve accepted object；否则 reject（→ failed/`JOB_FAILED` 路径）；`accepted` 对象再交由 sink/downstream（若 downstream 校验拒绝→`JOB_OUTPUT_INVALID`）。最终 assistant 文本不解析，仅作为子代理 trace 里的摘要。
- 取消/超时：TaskCoordinator 的 signal abort→`activation.dispose()`（旧 cancel 语义）；OutcomeInjector/pending 清理；子代理工具随 scope 释放；`result` 必然落定（防 unhandled）。
- 安全：提交工具不提供写/审批能力；子代理原有继承工具/策略/审批与旧一致；`job-child-read-only` 旧门仍生效；不新增模型工具给主 Agent。

### 5.5 为什么这不是“旧设计换名字”

- 新 Runtime 的所有抽象（TaskGateway/TaskDefinition/TaskCoordinator/RunLedger/OutcomeInjector/TaskExecutor）都从 §2 产品契约与 §4.1 设计问题推出；**没有**旧 `JobSubagentPort`/`JobManager` 的租约/端口/active-children 结构；旧实现只作为**需要重新满足的行为规格**（测试/文档）与**模型规则/validator/sink 的纯逻辑来源**。
- 选择真实子代理不是因“旧代码这样”，而是因 §4.2 的可观察性/上下文/工具/证据/配额要求只有它能满足（独立 Worker 的反例已由 Round 3 证实）。
- 结果用工具提交不是因“旧协议”，而是因 2026 模型多轮工具原则 + 需要机器可消费结果 + 保留工具自纠；不是解析终稿/固定 workflow。
- 其它非强制引擎保留在应用层，不是“旧架构惯性”：改变它们会直接影响用户可感行为且 0.4 未要求；新 Runtime 与之隔离，未来可独立迁移。

---

## 6. 产品链路的接入（不改产品其它部分）

- 3 处消费适配：`rows/review.ts`（deep 文本）、`merge-author-port.ts`（merge 提案输入）、`rows/curator.ts`（nominate 文本）改为调用 `TaskGateway.run`，保持输入/输出/错误/runId/文本/提案/二审/审批/undo 与旧一致；其它 rows/domain/UI/commands/HTTP 零改。
- `domain/merge/authoring.ts` 两处 prompt 改为通过提交工具提交（保留全部规则/字段说明）；其它 prompt 逻辑不改。
- 旧 `jobs/` 执行/生命周期模块由 `agency/` 取代；修改/删除文件白名单见 §7；`vault/run-store` 以兼容方式继续存/读 run（或 RunLedger 替换实现但落同表/同读法，不改 schema）；旧 `tests/platform/subagent-jobs*` 等重写为对 Runtime 的契约测试（保留旧断言/错误码/结果形状，加提交/注入/失败矩阵）。
- 不接入的：ReviewExecutor aux/inject、merge AuxModel 二审、curator 确定性/LLM/condense、approval/whitelist/policy、memory/skills/UI/settings/routes/i18n、迁移器、其它功能；不新增配置/行/页面/工具（主 Agent）/数据表/迁移。

---

## 7. 实现圈定、分期与验收

### 7.1 改动面（内部架构重设，但只限强制执行子系统）

- **新建 `agency/`**（约 700–1100 行 src）：`types.ts`/`gateway.ts`、`definitions/{deep-review,merge-author,curate-nominate}.ts`（prompt 构造、outcome schema、完整校验、sink 合同）、`coordinator.ts`（run 状态机/超时/并发/取消/live parent/fencing/恢复）、`run-ledger.ts`（Vault runs 兼容存储/读模型）、`executor.ts`（真实 startActivation/cancel）、`outcome-injector.ts` + `outcome-tool.ts`（agent/created 注入/校验/锁定/concludeTurn）、`index.ts`。
- **删除/替换**：旧 `jobs/manager.ts`、`jobs/subagent-jobs.ts`、`jobs/session-job.ts`、`jobs/merge-author-port.ts` 的 Job 端口/类型（具体哪些纯函数迁入 definitions/sink；不把旧类骨架保留为 Runtime 基类）；`jobs/active-children` 的 fencing 由 coordinator 重实现同语义；`jobs/output.ts` 的校验/规则可作为纯规则迁移/复用（不作为旧设计骨架）；**不改变**旧外部 run 记录/读法/诊断/错误/提案。
- **修改**：`rows/review.ts`、`rows/merge.ts`、`rows/curator.ts`（TaskGateway 接入与输出适配）；`domain/merge/authoring.ts` 两行 prompt；`platform/commands.ts` 若调用路径需要适配（尽量不动）；测试；平台线/G05/锚点/文档（仅更新“平台 subagent Job/结构化输出”说明+内部工具说明）；依赖/构建/TS7.1 按平台线。
- **冻结不动**：其余所有模块（§2.1 未标“是”的行）——尤其 UI/client、config/schema/rows、审批/白名单/通知/自动维护/ReviewExecutor、合并 AuxModel/审批/undo、curator 确定性/LLM/condense、skill_manage 动作/evidence、迁移器、11 个其它能力行、all/host patch、命令面（除必要的 port 调用）、i18n/文案/默认值。
- 预算：新增 ~700–1100 + 测试 ~300–500；删除旧 jobs 执行层（~840+）后净增可控；**不新增运行时依赖**（工具定义/metadata 用平台公开结构或既有类型；如必须新增公共包依赖，列入 diff 并汇报）。

### 7.2 分期与门槛

- **Phase 0（冻结 + 前置门）**：冻结 §2 契约测试与基线；用现有 0.79 在 0.4 上跑**旧功能全链路兼容前置门**（aux 写/inject/notice/wake、审批/TTL/mergeApproval、白名单/ALS、merge 二审/undo、curator/condense/autoArchive、memory、14 动作/evidence/extract、health/maintenance/replay/graph/params/doctor、10 页/7 卡、PTC、迁移器、整套降级）；发现 0.4 平台导致旧功能断裂→单列证据/最小修复/汇报，不混入本批。
- **Phase 0.5（关键 spike，未过不动工）**：`agent/created` 注入工具首轮可见/父主不可见；marker 在 `agent.options` 稳定；`evolution_job_submit` schema 注册/调用；完整校验与工具错误自纠；首合法提交锁定；`exec.concludeTurn()`→turn/end completed；无提交/非完成/校验失败/超时/取消/并发/busy/childSessionId/active-child/孤儿恢复行为矩阵；真实子代理继承（preset/persona/工具/压缩/证据/quota/UI）与旧一致。**失败则停下汇报用户**，不静默改 Worker/全局工具/文本解析。
- **Phase 1（Agency Runtime + 3 任务接入 + 平台线）**：实现 §5；重写 3 消费适配、prompt、测试；平台线/G05/锚点/文档/构建；旧测试全量（仅列出的旧 Job 测试按新协议重写并保留旧断言/错误码/结果形状）；diff 白名单审计。
- **Phase 2（验证/发布）**：预注册 A/B（每路径固定真实任务 ≥20；旧 0.79/0.3.0-rc.5 宿主 vs 新 0.80/0.4.0-rc.1 宿主；同模型/参数/输入）：提交率/任务成功率 ≥95%、超时率不高于旧+2pt、schema/范围/限额违规 0、旧可复现输出不缺失、merge 提案+二审+审批/撤销成功率 ≥95%、非劣界（-0.25/5 分）或盲评、p95 时延上限（预注册）；未过停下汇报。真机 fresh registry profile（web+desktop；headless 按旧行为）；旧功能兼容门复验；整套降级/回退演练；发布前独立复核。

### 7.3 回退

- 本方案不改 Vault schema/配置/数据格式/UI/其它功能；新 Runtime 的 run 记录/子代理/childSessionId 保持旧兼容格式；回退=整套降级（宿主 0.4→0.3.0-rc.5 + 插件 0.80→0.79），数据/配置兼容，需 0.3+0.79 实测读技能/记忆/历史/审批/run/子代理会话并再写；不行则“回退=恢复升级前备份”写入发布说明。不假设 0.4 宿主上直接装 0.79。

---

## 8. 必须向用户汇报的功能侧变动（只有这些；不得隐瞒）

### 8.1 强制：3 个任务的结果交付协议变化

- **旧**：真实子代理，平台按 `outputSchema` 捕获结构化终稿（`structured`），JobManager 校验后交下游/拼文本/提案。
- **新**：**仍是真实子代理**（目录/面板/打开/continuable/配额/深度/父 preset/persona/系统提示/AGENTS.md/委派段/compaction/继承工具/route/cwd/policy/读证据/usage/120s/busy/cancel/childSessionId 全部保留）；子代理多轮工具调用后，调用仅其作用域可见的 `evolution_job_submit`，以工具参数提交同 schema 结果；工具内做完整校验（失败可自纠），首个合法提交锁定，`concludeTurn` 收尾；最终 assistant 文本只是摘要、不解析；JobManager 仍双校验；下游/文本/提案/AuxModel 二审/审批/undo 全不变。
- **对用户可感影响**：宏观功能/命令/输入/输出/错误/提案/子代理可见性不变；**可感知/需实测的差异**：
  1. 子代理 trace 中结果提交表现为一次 `evolution_job_submit` 工具调用（而非平台结构化终稿）；
  2. 子代理系统提示不再有平台结构化输出说明/schema 段，改为工具 schema+prompt 说明；子代理工具列表多一个内部提交工具（父/主 Agent 不可见）；
  3. merge 作者 prompt 两处 “Do not call a model tool” 必要改为通过提交工具提交（内部提示词，可能影响模型输出）；
  4. 失败诊断细节：无提交/非 completed→`JOB_FAILED`（原无 structured/非完成同路径）；下游校验拒绝→`JOB_OUTPUT_INVALID`；提交工具校验提前且可自纠（旧为终稿后校验）；错误文案可能不同；
  5. 模型轮数/时延/输出质量可能变化；A/B 预注册门槛；不达标停下汇报；
  6. 其它：无。不新增/删除/改默认/改 UI/配置/审批/白名单/其它功能；不引入 Worker 会话/aux 槽位/回执/新默认。

### 8.2 非功能但须说明

- 安装/平台线：0.3.0-rc.5 拒绝 0.80、0.4.0-rc.1 精确线、`next` 渠道、依赖/构建/TS7.1/G05/锚点/文档/expiry 随平台线更新；不改功能面。
- 平台 0.4 自身变化（模型目录/compaction/PTC 等）可能影响旧功能；由旧功能兼容前置门发现/汇报，不算本方案主动改动。
- 回退=整套降级/备份（§7.3）。
- 文档只改“平台 subagent Job/结构化输出”说明与内部提交工具说明；不改功能/命令/错误码/字段/默认描述。

### 8.3 新架构不引入额外功能侧变动

- 新 Runtime 是内部执行架构重设；所有可观察 run/错误/trace/子代理行为须与旧契约一致；若实现中发现旧契约无法在 0.4/新 Runtime 下完全保持，**停下汇报具体差异**，不得隐瞒或自行“优化”产品行为。
- 非强制旧引擎（auto review aux/inject、merge AuxModel、curator/condense 等）不迁移；若将来迁入 Agency Runtime，单独立项并按同一冻结契约/前置门验收。

---

## 9. 风险与未验证

| # | 风险 | 应对/验证 |
|---|---|---|
| R1 | `agent/created` 注入工具首轮不可见/marker 丢失/父主可见/平台组合差异 | Phase 0.5 spike；marker 走 `agentOptions` 扩展（assert 仅校验 maxTokens）；`agent.ctx.inject(['tools'])` 先例；真机 all/host×web/headless/desktop；不通过即停/汇报，不静默改 Worker/全局工具 |
| R2 | 提交工具 schema/参数/完整校验/首提交锁定/`concludeTurn`/completed 行为不符 | Phase 0.5 + 状态矩阵单测 + 真机；参数形状适配保持字段/语义；只认 completed+合法提交；失败码矩阵锁定 |
| R3 | 新 Runtime 重实现旧 JobManager 行为（run 记录/恢复/超时/取消/并发/active-child/fencing/诊断）出现回归 | 旧行为契约测试逐项冻结；old run-store/读法兼容；真机/旧功能前置门；A/B；不达标停下汇报；回滚整套降级 |
| R4 | 真实模型质量/提交率/时延在“工具提交+无平台结构化提示”下变化 | 预注册 A/B（≥20/路径；阈值 §7.2）；记录轮数/usage/失败；未过停下汇报；不擅自改 prompt/默认/行为；merge prompt 两处改写纳入 A/B |
| R5 | 旧功能在 0.4 隐性断裂（aux 写/inject/notice/wake、审批/TTL、mergeApproval、白名单/PTC、迁移器、全 UI 等） | Phase 0 前置门全链路实测；断裂单列证据/最小修复/影响汇报，不夹带进本方案；不能证明前不宣称“其它完全不变” |
| R6 | 新 Runtime 与冻结消费者/旧测试衔接：删旧 jobs 后 rows/review/merge/curator/诊断读法/旧测试 mock 需同步 | 文件白名单+契约测试；旧断言/错误码/结果形状保留；只改列出的消费接入/测试；独立 diff 审计 |
| R7 | 平台线/G05/锚点/TS7.1/依赖/发布/文档过期 | 按平台升级流程重建；全量旧测试/门禁；G05 0.4 树复验；fresh registry profile |
| R8 | 回退：0.79 只配 0.3.0-rc.5，新 run/子代理数据在旧版可读性未验 | 整套降级演练；不改 schema/配置/数据格式/子代理格式；不行则只承诺恢复备份；发布说明写明 |
| R9 | 提交工具仅子代理可见被旧 `job-child-read-only`/模型白名单 pre-execute 误拦或误放 | 验证旧门只拦 `skill_manage`/`memory` 等写工具；提交工具名不被拦；策略测试矩阵；必要时仅对提交工具放行（汇报，不改产品策略） |
| R10 | 大技能/support/长 prompt/120s/压缩：真实子代理继承旧工具/压缩/预算，仍可能超时 | 旧 0.3/0.79 基线对照；A/B 含大技能样本；超时率对比；与旧一致则记录，不新增读工具/分页/改限制（若旧本身有界，必要时停下汇报） |
| R11 | 实施时带入未要求的 UI/配置/功能/默认改动 | 冻结契约+文件白名单+diff 审计+停门：出现新功能变动停下汇报；不顺手修版本显示等无关 bug |

**未验证（必须实测）**：Phase 0 旧功能全链路；Phase 0.5 注入/提交/完成/错误 spike；真实模型三路径 A/B；新 Runtime 旧 Job 行为回归；平台线/G05/TS7.1/fresh 安装；整套降级；平台 0.4 自身模型目录/compaction/PTC 对旧功能影响。

---

## 10. 版本与评审

- **v7**（2026-12-28）：按“只留重点结论/思路、依最新要求从头设计、防止旧设计过拟合”重写：冻结产品契约；以第一性推导 Agency Runtime（TaskGateway/TaskDefinition/TaskCoordinator/RunLedger/TaskExecutor/OutcomeInjector）替代旧 Job/Port 设计；保留真实子代理+子作用域提交工具；其余非强制引擎冻结；明确功能侧变动仅 3 个任务交付协议；未写实现代码、待独立复核。
- 历史：v1–v6 存档 `.v1.md`–`.v6.md`；Round 1/2/3 评审记录；v6 为上一版最小迁移方案，v7 在其经验基础上重新设计主体而非沿用旧结构。

## 11. 实现回填（2026-12-28，0.80.0；发布状态见 `audits/0.80.0/RELEASE-EVIDENCE.md`）

- 已按本稿落地 `agency/` 执行子系统并由真实 0.4 宿主验证三任务冒烟；实现证据见 `audits/0.80.0/IMPLEMENTATION-EVIDENCE.md`。
- **诚实修正**：`TaskCoordinator` 的生命周期算法（状态机/租约/激活窗口/终态不重写/恢复/active-child）在实现上是对旧 `JobManager` 的**行为保持等价搬迁**，并补了两处旧缺陷修复（非 EvolutionError 的带 code 平台异常归一化为 `JOB_UNAVAILABLE`；store.update 单点失败时本地 waiter 落定而非悬挂）；`VaultRunLedger` 亦为旧 `VaultRunStore` 逻辑的新文件/新类名等价迁移。本稿不是“算法从零重写”；新的是模块归属/类型/边界/依赖方向（不再依赖旧 jobs/port 抽象），旧 `src/jobs/` 9 文件与旧测试全部删除。原“旧设计骨架不保留”的表述应理解为旧模块/旧接口不保留，生命周期行为契约按产品要求原样保持。
- 实现偏差：新增 `agency/row-bridge.ts` 与 `agency/vault-home.ts` 以满足分层；任务 prompt 增加取证指引（用平台 `skill` 工具、不要用 `skill_manage`/shell 探索），并在任务子代理作用域 `tools.restrict({deny:['pwsh','bash','terminal']})` 且 fail-closed，因真实模型在未指引时调用 `pwsh` 造成宿主卡住（根因未定位，旧 0.79 同样继承工具）。**任务子代理改为显式 `agentPreset:'standard'`**（spawn 的独立 preset）：最终候选验证前在中间构建上发现 PTC 父会话子代理 `run_code → tools.skill` 卡住宿主；固定 standard 后 PTC/chat/standard 三种父会话的 deep/nominate 与 merge pair 在最终候选上均成功、无 pwsh/run_code 调用（详见 `IMPLEMENTATION-EVIDENCE.md` §4）；代价是任务子代理不继承父 preset 工具面（内部行为变化），且 shell deny 仅覆盖 `pwsh`/`bash`/`terminal`（真实 `terminal_*`/cua 未列）。`evolution_job_submit` 声明 `host:'independent'`；`FAMILY_VERSION` 从历史漂移 `0.78.0` 修为 `0.80.0`；重新生成的 bundle patch 带上了配置 schema 既有的 `modelWhitelistMode:false` 默认（默认值未改，只是生成物与 schema 对齐）。
- 未关闭/未验边界：旧功能 0.4 全链路前置门、真实模型预注册 A/B、整套降级回退、旧版/新版统计对比、G09–G12/registry fresh 发布后验收；host-only 形态无技能目录导致深度任务无法读技能（既有形态限制，实测 180s 未完成，见 verification）；`terminal_*`/cua 未 deny；以上写入发布说明与 `RELEASE-EVIDENCE.md`。发布已获用户明确批准，tag/CI 结果见 `audits/0.80.0/RELEASE-EVIDENCE.md`。
