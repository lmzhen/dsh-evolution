# Evolution 插件目标架构：从第一性原理到长期最优方案

- 输入：`audits/0.71.1` 的 8 份独立审计报告与 `REMEDIATION-ANALYSIS.md`
- 约束：忽略短期工程量，允许大范围重写/重构；追求长期最优、整体最优、实现最简；拒绝把问题逐点补丁化
- 平台：DSH 0.3.0-rc.2（Cordis / LLM / Subagent / Jobs / Settings+ConfigForms / Storage / Skill provider / Session events）
- 范围：插件侧与平台侧的架构、代码逻辑、状态机、数据所有权、接口边界、测试/发布体系

## 0. 结论摘要

0.71.1 的多数 P0/P1 不是彼此独立的“bug”，而是同一个系统错误的多处症状：**运行时把事件日志当成当前状态、把平台库当成自己实现的旧版本假设、把同一不变量复制到多个调用点、把长任务状态与状态机拆散在多个 owner，再用兼容/兜底/静默默认值粘合。**

目标方案不是“再补 14 组修复”，而是把插件收敛成一个**单一状态内核 + 单一领域规则核心 + 单一平台适配层 + 薄适配外壳**：

1. **当前状态用关系表直接存**，历史/审计用 append-only 事件；当前状态永远不靠事件重放，revision 是单调整数。
2. **所有写入走同一条 `prepare → authorize → commit → project` 管线**；长任务与外部调用在事务外完成，提交时用 baseRevision 重新校验。锁只保护短事务，不保护模型调用。
3. **所有“规则”只有一个 canonical 实现**：路径/ID/根解析、预算、保护矩阵、威胁扫描、读证据、错误类型、配置解析。调用点只传上下文，不重复实现判断。
4. **平台边界只在一个 Anti-Corruption Layer 出现**：LLM/Subagent 的结果判定、平台 Jobs 的生命周期、ConfigForms 的返回语义、Skill provider 的同步/失效、session inbox 事件都在这一层适配成插件自己的稳定类型；domain 不直接依赖平台形状。
5. **状态机是纯函数 reducer + 持久化当前状态**：Review、Approval、Merge、Curator/Maintenance Run、Migration 都有显式状态与事件，边界适配器只负责调用 reducer，不再各自维护标志位。
6. **UI 与 API 共享一个真实契约**：DTO、参数表、枚举、i18n、配置描述从同一注册表生成；客户端只做真实结果判断，不做启发式修补。
7. **平台已有能力优先复用**：平台 `jobs` 管活任务生命周期/owner/cancel/wait；平台 `llm` 的 `FinishReason`/`SubagentResult.stopReason` 作为唯一真实契约；平台 `skill` provider 和 `configForms` 作为唯一对外接口。插件自己的 store 只保存领域权威状态、计划/审计/历史，不重复造平台通用机制。

按上一轮分型口径：**118 条可整合发现全部归入下面的系统框架；22 条保留为单点清单，单独修复，不强迫塞入大架构。** 方案不新增通用框架层；相反建议删除当前 Vault/Change/Jobs 的多套重放、重复校验、重复状态与兼容路径，长期净复杂度应下降。

## 1. 第一性原理与系统不变量

先问系统必须永远满足什么，而不是先问某个 bug 怎么补：

- **I1 状态权威性**：每个“当前值”只有一个权威存储；当前状态读取是对当前表的索引查询，不是对最近 N 条事件的重放。事件日志只用于审计、历史、重放/回滚，不作为当前状态的推导源。
- **I2 原子性与单调版本**：一次领域变更要么整体提交，要么完全不生效；提交使用单调递增 `revision`，乐观并发失败必须显式报错并可重试，不能读不到旧状态就当成“没有旧状态”。
- **I3 单一规则实现**：同一业务不变量（预算、保护、路径合法性、威胁扫描、读证据、错误映射、配置解析）只有一个 owner 函数/类型；所有入口复用它。
- **I4 外部副作用在事务外**：模型、工具、子代理、文件 IO 可能慢或失败，不得在持有数据库锁/长事务时执行；它们在事务外产生可重放/可丢弃的计划，提交时重新做授权与 CAS。
- **I5 投影可恢复**：数据库是权威，磁盘上的 `SKILL.md`/`MEMORY.md` 等是物化投影；投影失败是可观察、可重试的 outbox 状态，不能“DB 已提交但向上报失败”或相反。
- **I6 结果真实**：任何 API/工具/命令/UI 的成功都必须对应真实提交或真实外部结果；失败、部分、取消、超时、无端口、被拒绝都有 typed 结果，不用空 catch、默认值、`||` 把失败伪装成成功。
- **I7 安全 fail-closed**：未知路径、未知保护状态、无法解码的文本、扫描不完整、无法确认的审批状态一律拒绝或显式降级；不得跳过扫描/删除状态作为默认。
- **I8 生命周期单一 owner**：活的执行资源（Job、子代理、LLM 流、监听器、锁）有唯一 owner 和释放路径；持久状态只记录领域事实，不复制平台已有的通用生命周期。

这八条不变量是判断任何重写方案是否合格的最高准则。以下所有组件都是它们的实现，不是新的“架构装饰”。

## 2. 系统边界与数据所有权

| 关注点 | 权威 owner | 插件侧 | 平台侧 | 明确删除/禁止 |
|---|---|---|---|---|
| 技能/记忆/审批/合并/整理/维护/复核/历史 | 插件 `EvolutionStore`（SQLite 当前表 + 审计事件） | 领域 reducer/用例/查询 | 通过 skill provider、tools、commands、routes 暴露 | 不再用 `events` 重放当前状态；不再多份 Meta/Usage/Artifact 投影 |
| 会话/消息/inbox 事件 | 平台 session | 一个 session projection 消费事件，生成 review 信号、读证据、notice 窗口 | 平台是唯一事实源 | 不再由插件推断 discarded/rejected；不再模拟平台 inbox |
| 后台执行（模型/工具/子代理/进程） | 平台 `ctx.jobs`（`JobRegistry`） | 业务 run 记录保存 reportId/resultRef/领域结果 | 管理 jobId、owner、kill/wait、输出环、会话取消 | 删除插件自己的通用 JobManager/租约/重复 running 账本 |
| LLM 调用 | 平台 `llm` 服务 | 一个平台适配器把流归一为 typed completion/review port | `FinishReason` 判别联合、usage、abort/error 规范化 | 删除各模块自己的字符串 finish 判断与假类型 |
| 子代理 | 平台 `subagent` | 一个 `SubagentGateway` 返回 typed outcome | `SubagentResult.stopReason`、取消/失败语义 | 不再忽略 stopReason，不再把有部分输出的失败当成功 |
| 配置与设置 UI | 平台 `configForms/configEditor` + 插件 `SettingsRegistry` | 单一注册表生成 schema、说明、客户端字段、i18n、文档 | `mutate(): Promise<boolean>`、schema、`settings/describe` | 不再手写 params/param-copy/locale 多份清单；不保留无消费者假开关 |
| 技能文件视图 | 插件 store → 物化文件 | 物化/外部同步/reconcile/提交 | 平台文件/skill provider 读取 | 外部文件不是第二权威；删除会误删的 reconcile 分支 |
| 迁移 | 插件 migration engine | stage/verify/switch/rollback 独立工具，复用 store schema 与纯领域代码 | 不参与运行时迁移 | 不在 runtime 中做隐式旧数据兼容；不双读旧 home |
| HTTP/UI | 插件应用层 | 薄 transport + typed Result + 共享 DTO | exact fetch、commands、client 模块 | 不再用 `asArray`/启发式高层适配掩盖契约漂移 |

平台 `storage-domain` 提供 schema 校验 KV、单 domain 写链、`domain/changed` 事件；但它没有跨多表/多记录事务与带前提的 CAS 计划能力，不能满足技能+历史+证据+审批的原子不变量。因此**核心领域仍保留一个专用 SQLite store**（作为插件内唯一持久内核），但不再在它外面叠加 Vault/Change/event-sourcing/domain 多层适配；平台 storage-domain 最多用于与本插件核心无关的简单平台侧 KV，**不把核心状态拆到两套存储**。

## 3. 目标架构

```
┌──────────────────────────────────────────────────────────────┐
│ 平台 / 外部：Cordis、Session、LLM、Subagent、Jobs、Skills、  │
│ ConfigForms、HTTP/commands、文件系统、Vault SQLite            │
└──────────────┬───────────────────────────────────────────────┘
               │  仅通过一个 Platform ACL（适配/生命周期/错误归一）
┌──────────────▼───────────────────────────────────────────────┐
│ 1. Platform ACL + Composition Root                            │
│    · 一个 EvolutionRuntime 实例，每 home 一次装配              │
│    · LLM/Subagent/Job/Session/Config/SkillProvider 适配         │
│    · 所有监听器/服务/命令/工具由同一 runtime 注入              │
└──────────────┬───────────────────────────────────────────────┘
               │  稳定 typed API（不暴露 Cordis/平台 schema）
┌──────────────▼───────────────────────────────────────────────┐
│ 2. Application / Use Cases                                    │
│    · SkillUseCases、MemoryUseCases、ReviewCoordinator、        │
│       ApprovalUseCases、Merge/Curator/Maintenance、Migration   │
│    · StateMachine reducers（纯函数） + Plan/Command/Query      │
│    · 唯一 WritePipeline：validate→scan→authorize→commit→project│
└──────────────┬───────────────────────────────────────────────┘
               │
┌──────────────▼───────────────────────────────────────────────┐
│ 3. Domain Core（纯 TypeScript，无 IO/无 Cordis）               │
│    · 实体/值对象/不变量                                       │
│    · 唯一 PolicyEngine（路径/ID/根/预算/保护/审批/TTL）         │
│    · 唯一 ThreatScanner、EvidenceKey、MemoryBudget、           │
│      SkillDocument、ReviewReducer、ApprovalReducer 等           │
└──────────────┬───────────────────────────────────────────────┘
               │  单 writer 事务 API / typed query snapshots
┌──────────────▼───────────────────────────────────────────────┐
│ 4. EvolutionStore（唯一持久权威）                             │
│    · SQLite 当前态表（skills/memory/reviews/approvals/runs...）│
│    · append-only audit event/tx 表（只读历史/审计）             │
│    · 单一 write chain + 事务 + monotonic revision + outbox      │
│    · projection recovery；快照读；无事件窗口重放                │
└───────────────────────────────┬───────────────────────────────┘
                                │ 派生投影（可重建）
                       skills/、memories/ 文件视图
```

### 3.1 EvolutionStore：一次性重写为“当前表 + 审计日志 + outbox”

**第一性原理**：数据库的首要查询是“按 id/状态读当前值”，不是“从头重放日志”。因此：

- **当前态表**：`skills_current`、`skill_history`、`memory_current`、`memory_history`、`review_state`、`review_runs`、`proposals`、`runs`、`usage`、`settings_snapshot`、`projection_outbox` 等（具体表名按领域定，但每个对象只有一张当前表）。当前读取是索引查询，O(1)/O(log n)，不再有 5000 条窗口。
- **审计/历史**：`tx`、`tx_ops`、`events` 只追加；允许被显式规则裁剪的只能是可丢弃审计（永不包含当前状态来源）；历史版本用显式历史表/版本行保存，不靠 `events` 反推。
- **提交协议**：
  1. 外部调用前：`prepare` 纯计算 `ChangePlan`（含 `baseRevision`、资源版本、证据、预检结果；不写 DB、不写 blob）。
  2. 提交时：在一个短事务内 `authorize(plan)` 重读所有前提、执行 CAS、写当前表 + 历史行 + 审计事件 + outbox；SQLite 事务成功即唯一提交点。
  3. 提交后：`outbox` 投影器幂等物化文件；失败保留 `pending`/`failed` 状态并重试，不把已提交的 DB 改成“失败”，也不谎报文件已同步。
  4. 查询：只读事务/单一 snapshot 读取当前表；图/健康等跨实体操作必须在一个读事务中取一致快照。
- **单一版本**：`revision` 是 store 中单调递增的整数，每次事务提交 `+1`；所有响应、设置 CAS、proposal、approval、history 用同一版本。删除 `headSeq + 最近事件计数` 两套编号。
- **锁/并发**：Store 是唯一 write-chain owner；锁只保护短事务。长任务（review、merge authoring、curator、maintenance）在事务外执行，提交时按 `baseRevision`/资源 hash 重验，因此不需要跨模型调用的租约，也不存在“过期清理误杀运行中任务”。跨进程互斥只由 store 的 home 级独占锁/单 writer 负责。
- **删除项**：删除 `VaultHomeReader` 的 5000 条投影读取、`artifact`/`meta`/`usage` 事件重放代码、危险的未接线 `pruneEvents/pruneRuns/pruneHistory`、双 revision 逻辑、requestId 伪幂等分支（若保留幂等，则作为当前表唯一 `request_id` 唯一约束 + 请求载荷 hash 校验）。

这直接消灭 G2（P0 5000 截断/revision/CAS/O(C×P) 读放大/O(n²) 扫描），并消灭 G3 的大部分事务/物化/保留问题；也为 G8/G9/G10 提供唯一的 CAS 基础。

### 3.2 Domain Core：唯一规则与纯 reducer

**Domain Core 不导入 Cordis/平台类型/SQLite，只接受普通值对象并返回 typed Result/Plan。** 它包含：

- **PolicyEngine（唯一授权点）**：输入 `actor/origin/operation/target/baseRevision/evidence/policySnapshot`，输出 `allow | require_approval(proposalSpec) | deny(code)`。路径规范化、skillId、Windows 设备名/尾点/冒号、根路径保护、预算、保护矩阵、`allowBundled`、TTL 全部在这里，不再有 authorizer/内核/行三套实现。
- **ThreatScanner（唯一文本安全）**：完整规范化文本扫描或经数学证明有界的扫描；`NUL`/二进制有明确策略（拒绝或显式二进制类型，绝不 `continue` 跳过文本）；所有写入口（工具、命令、route、approval、undo、restore、migration、external sync）调用同一函数。
- **EvidenceKey**：资源身份 + 内容 hash + 实际展示版本，例如 `skill:<id>@<blobHash>`、`support:<id>:<rel>@<blobHash>`、`memory:<file>@<blobHash>`；空文件也有确定 hash；只有真实向模型展示的内容才记证据；撤销/过期由一个内存或持久化 evidence ledger 统一管理。
- **MemoryBudget**：唯一 token/char 预算解析与判定函数，接受 live settings + 当前 usage；domain、authorizer、审批、UI 都调用它；默认/显式单位、over-limit、remove-only 语义由同一结果驱动。
- **状态机 reducers（纯函数）**：
  - `ReviewReducer`（debt、oneShot、noticeWindow、run状态、failed/partial/timeout/aborted）
  - `ApprovalReducer`（pending/approved/rejected/cancelled/expired，操作员/TTL/重校验）
  - `MergeReducer`（queue、proposal、decision、runId、undo）
  - `RunReducer`（curator/maintenance/background run 的领域状态）
  - `MigrationReducer`（stage/verify/switch/rollback）
  所有状态变化由 `(state, event) → {state, effects/plans}` 定义；存储只持久化当前 state 与审计事件，不在行/UI/平台适配器里重复写 if 条件。
- **SkillDocument/MemoryDocument** 值对象和校验一次完成；`owner_covers`/`outcome` 等按文档契约作为显式类型建模，不用“参数存在就覆盖”的布尔魔法。

这是 G1/G4/G5/G6/G9/G10/G11 的统一规则核心。删除重复 `assertSkillId`/`parseLogicalPath`/根解析/错误类/费用预算判断；任何调用点最多组合这些纯函数。

### 3.3 Application：一条写入管线和薄用例

所有写入口最终走同一条管线：

```
Command/Input
  → normalize (typed input)
  → validate (pure)
  → threat scan (pure, full)
  → build plan + evidence + baseRevision (pure, no writes)
  → optional platform confirmation/approval
  → store.transaction:
       authorize(plan, currentState)  // CAS + policy recheck
       commit current tables + history + audit + outbox
  → project (idempotent; observable failure)
  → typed Result
```

- **Skill/Memory 写**：都走此管线的 specialization；不再在 skill-authoring、graph、commands、merge、curator、migration 各写一套。预检不能写 blob；提交时一次写对象/引用。
- **ReviewCoordinator**：`rows/review` 不再自己判断 trigger/cadence/rollback/notice；它只把平台事件和 `turnEnd` 转成 coordinator 输入。Coordinator 调用 `ReviewReducer` + `ReviewService`，统一处理：
  - `plan.trigger/kind/tasks` 原样传递；
  - completion 失败/不可用/异常的显式 rollback 或持久化重试；
  - executor 的 deadline `AbortController` 覆盖模型/工具/流读取全过程；
  - notice window 订阅平台 inbox 的真实 inserted/claimed/discarded/rejected 事件；
  - review 结果持久化在一个事务中，通知投递是审计后的副作用。
- **Approval/Merge/Curator/Maintenance**：都产生 plan 后调用同一审批/提交边界；AuxModel 复核必须在自动 stage proposal **之前**；proposal 保存 authoring runId；merge queue 先过滤后分页；curator/maintenance 结束用 CAS 写回当前状态；维护取消/超时在持久化边界检查。它们不再拥有独立 lease/状态副本。
- **外部同步/reconcile**：作为 store 投影的一部分，由 `source snapshot + file state → reconcile plan` 纯函数完成；held/quarantine 是 plan 的显式结果，不得再变成 delete；SyncReport 是 typed issues/repaired 的真实集合，provider `complete` 由同一结果派生。

### 3.4 Platform ACL：只在这里看平台真实契约

一个 `PlatformGateway`（可放在现有 `platform/` 内，不新建框架目录）统一处理：

1. **LLM**：按平台 `LlmRuntime.stream` 的 `StreamChunk` 类型消费；`FinishReason` 用判别联合分支：
   - `stop`：正常文本；
   - `tool-calls`：仅保留完整工具调用；
   - `error` / `aborted`：抛/返回 typed failure（带 `failure.code/message`）；
   - `max-tokens`：对“完整文本输出”类调用（如 condense）必须拒绝，不得写回截断内容；
   - 累计 `usage` 并传递给 review/curator 遥测。
   所有 `curator-model`、`review-aux`、`merge-aux` 使用同一个流消费 helper；删除各自的旧字符串判断和假类型测试。
2. **Subagent**：统一 `SubagentResult` 适配：检查 `stopReason`，只有正常结束才 `completed`；超时/取消/失败/中断返回 typed outcome；忽略 `output` 是否部分存在，不把部分输出当完整成功。
3. **Jobs**：直接使用平台 `ctx.jobs`：
   - `start(JobSpec)` 拿 `jobId`，`owner` 用当前 session（或显式无主后台 job），`kill` 由平台取消，`wait` 由平台等待；
   - `JobHooks.cancel` 转发 AbortSignal 到 LLM/工具/子代理；`done` 只在资源真正释放后 resolve；
   - 插件 `RunStore` 只存业务 run 的 `jobId/reportId/resultRef/领域状态`；不再有自建 `JobManager` 双状态机/租约/`running` 行恢复逻辑；
   - 平台会话销毁自动取消 owned job；重启后以平台 job 记录为准，未完成 run 在插件侧按 interrupted 清理，绝不永久占 busy。
4. **Session/inbox events**：只有一个 `SessionProjection` 订阅归一化后的平台事件；review、skill 使用、evidence、notice window 都从它得到输入。`discarded/rejected` 直接订阅平台事件，不靠合成推断；监听器由 `ctx.effect` 统一清理。
5. **ConfigForms/Settings**：适配 `mutate(): Promise<boolean>`；`false` 视为拒绝/冲突，绝不报保存成功；读取 live config 通过统一 `SettingsResolver`，domain/authorizer/UI 共用一份有效配置模型；不再有 `OptionalService` apply 时快照，所有可选服务由 Cordis 注入生命周期管理。
6. **Skill provider**：唯一 `SkillCatalog` 读取 store 当前表并物化；平台 `skill` provider 只做候选/正文映射；同步、held、revision watcher 只在一个 repository 内；`complete`/issues 与真实结果一致，platform invalidation 由单 `contentRevision` 驱动。

这一层吸收 G7/G8/G11 及所有平台接口误用；平台升级时只改此层与契约测试。

### 3.5 Client/UI：单一契约与显式结果

- **SettingsRegistry 单一来源**：字段（key、type、default、values、control、unit、i18n、owner、consumer、约束、migration）定义一次；生成/输出：
  - 平台 `config-schema`（schemastery）
  - 客户端参数描述（替代 `params.ts` + `param-copy.ts` 手写副本）
  - 八语文案（替代 `locale` 手写副本）
  - 参数文档/表
  - 契约测试（每个字段有消费者或明确标注仅展示）
- **没有“无消费者开关”**：`strictCrossSource`、`commands.enabled`、维护超时等设置要么进入真实 Policy/Coordinator，要么从 schema/UI/文案彻底删除；不保留表面开关。
- **API client**：共享 DTO 由服务端同一类型定义（或生成）并做运行时解码；删除 `asArray`/启发式适配器；结果统一 `Result<T, EvolutionError>`。
- **请求/动作**：超时覆盖响应体读取；写操作检查平台 boolean/领域 `ok`，失败保留草稿并显示真实错误；分页/刷新状态由明确的 resource state（cursor/rev）管理；`useAction` 有代际/in-flight token；store 选择器按资源/key 粒度订阅。删除整表订阅、隐式 `||` 成功。
- **状态机 UI**：审批 stale/expired、review 三态、merge 队列状态都共享 domain 类型/标签，不从字符串猜；所有 i18n 键由 registry 生成或契约测试确保完整。

### 3.6 迁移/投影/删除：迁移工具也是同一内核的应用

- `evolve-migrate` 使用与运行时相同的表 schema 与 Domain Core，不再维护第二套历史重建逻辑；stage 生成独立快照与 manifest，switch 在一个锁内完成 source fingerprint 校验、memoryRoot 复制、原子交换；失败自动回滚且错误可见；归档目录保留原 archiveId，不按 skillId 折叠；同 id 活动+归档是合法输入，不得 `ALREADY_ARCHIVED` 中止。
- 外部文件同步与物化共用 `projection outbox`；源文件变更走 `reconcilePlan`，超限/非法路径是 `held/reported`，不会生成 delete；`SyncReport.issues/repaired` 是真实数据。
- 迁移工具只保留一个正式入口（`plan → stage → verify → switch → rollback`）；删除 runtime 旧数据兼容分支、双读 home/事件、危险裁剪 API、旧 `lock.ts`、未使用 `SkillBodyMap`、重复错误类和旧错误映射。

## 4. 审计发现如何被统一框架吸收

下表覆盖全量组问题（G1–G14，含 118 条 grouped findings）：

| 组 | 统一吸收机制 | 关键保证 |
|---|---|---|
| G1 威胁扫描/NUL | Domain Core 的单一 `ThreatScanner`，所有写路径调用；完整扫描/有界证明，NUL 显式拒绝或二进制分类 | 安全边界不可因窗口/字节分叉；不用在各调用点加判断 |
| G2 Vault 状态投影/版本/性能 | `EvolutionStore` 当前表 + 单调 revision + 事务 + 索引/快照；删除事件重放 | 当前读取 O(query)，不再有 5000 截断/CAS 失效 |
| G3 事务/物化/外部同步 | 提交后 outbox + 幂等投影；reconcile plan 显式 held/issues；事务内提交/重验 | DB 为唯一提交点；外部失败可恢复、可见 |
| G4 迁移 | 独立 MigrationEngine + 同一 Store/Domain Core + 锁内 stage/switch/rollback；archiveId 保真 | 失败有痕可回滚；不阻断合法旧 home |
| G5 授权/证据/保护/校验 | 单一 PolicyEngine + EvidenceKey + canonical path/id/root；所有入口共用 WritePipeline | 不再有两套校验/证据/保护；同字节不同路径不能借证据 |
| G6 记忆/健康/图 | MemoryBudget 单一函数；统一 memory 状态/条目；健康/图单快照读取；UI 共用同一口径 | domain/authorizer/审批/UI 不会各算一套预算/状态 |
| G7 平台 LLM/Subagent 适配 | Platform ACL 单一 `PlatformGateway`，真实 `FinishReason`/`stopReason`/error.info.code；共享 stream/subagent 适配 | 错误/取消/截断不会被当成功或 partial |
| G8 Job/Run/Lease | 平台 `ctx.jobs` 管活任务；Store 存业务 run；提交重验替代长租约；取消/超时贯穿 AbortSignal | 一个生命周期 owner；重启不永久 busy、不双跑 |
| G9 Review 状态机 | 纯 `ReviewReducer` + 单一 Coordinator；plan trigger/rollback/notice/deadline/持久化一处实现 | 完成 one-shot、通知窗口、时间边界一致 |
| G10 审批/Merge/Curator/Maintenance | 统一 Proposal/decision 边界 + 纯业务状态机；AuxModel 先复核后暂存；TTL/runId/队列语义集中 | 拒绝的稿不能执行，操作员/TTL/队列一致 |
| G11 配置/服务/契约漂移 | SettingsRegistry 单一来源；所有配置有 owner/consumer/测试；可选服务走 Cordis 生命周期；统一 DTO/错误 | 不再有假开关、无消费者设置、apply 快照/错误成功 |
| G12 Client 写/超时/失败 | 平台 `mutate` boolean 真实处理；统一 Result/请求超时覆盖 body；维护/记忆按服务端字段渲染 | UI 不伪成功，不误报无问题/预算错误 |
| G13 Release/构建/测试门禁 | 契约/属性测试与真实平台组合测试；rehearsal 不可 PASS；门禁按 AST/真实断言而非非空行/非零退出 | 门禁不能假绿，测试能发现真实生命周期问题 |
| G14 重复/死代码/兼容面 | 删除旧 parser/错误类/锁/刷新钩子/prune API；单 runtime 实例/单服务组合 | 架构净收敛，不再在并行实现上打补丁 |

## 5. 剩余单点孤立问题清单

以下 22 条不共享上述根因，按单点顺序修复即可（详见 `REMEDIATION-ANALYSIS.md` 第 3 节）：

| 报告 | finding | 单点问题 |
|---|---|---|
| 02 | P2-7 | quality 分析把归档/删除技能 usage 计入评分 |
| 02 | P3-1 | 旧布尔 `reviewNotice` 设置页显示异常 |
| 02 | P3-2 | health 分析失败时 citations 静默零发现 |
| 03 | P-01 | `RevisionWatcher` 首轮只建基线漏首次失效 |
| 03 | R-01 | `skill_search` allowedSkillKeys 过滤顺序错误 |
| 04 | P2-12 | maintenance reachability 用有界样本冒完整引用集 |
| 04 | P3-15 | `merge doctor` 文案与真实 AuxModel 状态相反 |
| 05 | F14 | 命令解析折叠引号内空白 |
| 06 | UI-05 | 跨字段校验只保护一个方向、数值边界不镜像 schema |
| 06 | UI-06 | select 缺 schema 历史值选项（timeout、legacy bool） |
| 06 | UI-07 | 53 个参数/枚举缺本地化键 |
| 06 | UI-08 | merge 分页末页游标回退/刷新状态错 |
| 06 | UI-11 | 总览把技能/记忆总量当告警项 |
| 06 | UI-13 | `useResource` 订阅整张 store 导致全视图重渲染 |
| 06 | UI-14 | `useAction` 无 in-flight 代际/串行 |
| 06 | UI-16 | 侧栏待办/首屏计数只在挂载读取 |
| 06 | UI-17 | 技能详情描述复用列表截断样式 |
| 06 | UI-18 | 参数表 React key 重复（7 个 `skills.root`） |
| 06 | UI-19 | Tabs 缺 roving tabIndex/方向键/aria 关联 |
| 07 | F07 | `runEvolutionCommand` 折叠空白破坏双引号文本 |
| 07 | F08 | 引用重写按 token 全行替换改坏 URL/非引用文本 |
| 07 | F15 | `applyChanges` 未知 op 静默落入 `setAttrs` |

这些单点的修复同样遵守：**修当前逻辑、删错误分支、加边界测试，不针对单点新建抽象层。**

## 6. 实施路线（大重构但不失控）

按依赖关系分 6 个可验证阶段；每阶段都要求 `删除清单` 与实现同时完成，不允许新旧双轨长期共存。

### Phase 0：契约冻结与基线测试

- 从平台真实类型生成/手写契约测试夹具：`FinishReason` 五种 kind、`SubagentResult.stopReason`、`JobRegistry` 生命周期、`ConfigForm.mutate(): boolean`、平台 storage-domain 限制、skill provider 的真实 `list/get` 结果。
- 把审计中的定向复现转成回归/性质测试（安全扫描、5000 版本、审批/取消、reconcile/迁移）；先允许红，再实现。
- 写死验收不变量 I1–I8；建立真实 Cordis/Loader 组合测试 harness，替换纯 FakeCtx 的关键路径。禁止用源码字符串测试锁旧行为。

### Phase 1：Store v2（G2/G3 基础）

- 建当前表 schema + 历史/审计表 + monotonic revision + outbox + 事务 API；实现一次性 E2 数据迁移（当前 vault → 新表；旧文件仅作为输入，不双读）。
- 把所有 domain service 的 read/write 改为当前表查询/事务；删除事件投影窗口、旧 revision 逻辑、危险 prune API。
- 验收：>5001 次状态写入后旧 key/usage/revision/CAS 仍正确；并发 CAS 重试不丢更新；投影故障可恢复且不伪成功；read 性能基线。

### Phase 2：Domain Core 与写管线（G1/G5/G6/G3 reconcile）

- 收拢 PolicyEngine、ThreatScanner、EvidenceKey、MemoryBudget、Document 校验；删除重复 parser/root/error/policy。
- 实现唯一 WritePipeline 与所有入口迁移（tool/command/route/graph/approval/undo/restore/migration/sync）；落地 G1/G5/G6 修复。
- 验收：每个写入口对同一违反场景返回同一 typed code；NUL/长填充/跨窗口均被扫描；空文件/同字节不同路径证据隔离；预算 domain/authorizer/approval/UI 同结果。

### Phase 3：平台 ACL 与任务状态机（G7/G8/G9/G10）

- 建 `PlatformGateway`：LLM stream（对象 FinishReason/usage/max-tokens）、Subagent stopReason、平台 `ctx.jobs` 生命周期、session event projection、configForms 适配；删除插件 JobManager/自建 lease 路径。
- 把 Review/Approval/Merge/Curator/Maintenance 改为纯 reducer + 单一 Coordinator；实现 proposal/审批/merge 顺序/TTL/runId/队列修正；review executor deadline、one-shot rollback、notice window 全部走 coordinator。
- 验收：真实平台形状的错误/取消/截断测试；完成复核失败可在下一 completed 边界重试；Job 取消/父取消/重启/租约不双跑；拒绝的合并稿不可被查看/执行；reviewNotice 三态/旧布尔映射回归。

### Phase 4：Migration + 外部同步/Projection（G4/G3 余项）

- MigrationEngine 复用 Store schema 与 Domain Core；实现 stage fingerprint、锁内 switch/rollback、archiveId 保真、失败注入测试；删除旧迁移历史重建/双路径。
- reconcile 生成 plan，held/quarantine 不生成 delete；SyncReport 真实 issues/repaired；outbox 统一文件投影和外部同步。
- 验收：旧 1.0 home 含同名活动+归档可迁移；stage 后 source 变化被拒绝；回滚/失败恢复；超限外部文件保留/报告且不消失。

### Phase 5：平台配置、Client 与 UI（G11/G12 + 单点）

- SettingsRegistry 单一来源生成 schema/client/param/i18n/docs；删除手写 params/param-copy 副本与无消费者配置；所有 live 设置实际被读取。
- Client API/Result/timeout/分页/选择器/动作代际与 UI 状态机修复；DTO 统一真实类型；补完 22 条单点中与 UI/契约相关的项。
- 验收：真实浏览器（npm web、桌面 CUA）覆盖 settings 保存失败/恢复、维护 noIssues/false、memory token/char、approval stale/expired、reviewNotice、分页/刷新/错误和键盘可访问性；ui console/network 无异常。

### Phase 6：门禁、测试体系与删除收尾（G13/G14）

- 更新 release/workflow/gates：rehearsal 不能 PASS；G01 计真实复杂度/行数规则；G07 区分断言失败与崩溃；G12 绑定版本/commit/dist；生成器（含 UI 八语目录）可复现。
- 删除清单逐项落地（旧 lock/runtime 刷新钩子、SkillBodyMap、旧错误类/映射、JobManager/VaultRunService 重复状态、旧重放/兼容文件）；更新文档/架构规则（G02 层规则适配新结构），不靠放宽预算/新增豁免过门禁。
- 验收：删除后净行数/文件数下降，依赖规则通过，真实宿主 API/UI/CUA 全链路回归；独立复核确认没有双轨实现。

## 7. 反模式：本方案明确不做的事

- **不把 5000 调大、不增加“最近 N 条兼容兜底”**：这是把 P0 变成延迟更长的 P0；必须改当前表/索引。
- **不在每个调用点加 `if (reason 是对象)`、`if (result.error?.info?.code)`**：只在 Platform ACL 修一次；各模块不应知道平台协议细节。
- **不保留双手册/双配置/双校验/双存储**：删除旧 params/param-copy/生成副本、旧 parser/根解析/错误类、旧事件重放/旧 prune；只留一个真实实现。
- **不引入通用“框架层”/微服务/新数据库**：插件现有领域足够小；目标架构是在现有 repo 内减层、减重复，不是增加 10 个 internal package。
- **不把长任务放进数据库事务或用租约硬扛**：长任务计划化，提交用当前 revision 重验；平台 Jobs 管活执行，store 管领域事实；不重新造 lease/heartbeat/双重 job 状态机。
- **不静默降级为“成功/空/0/默认”**：未知、无法扫描、无法确认审批、投影失败都显式失败或不可用；拒绝空 catch/`||` 兜底/宽松 `as`。
- **不靠改预算、拆文件、测试豁免来让门禁变绿**；修复的真实复杂度应来自删除旧实现后的净简化。
- **不为旧数据/旧 API 保留永久兼容面**：一次性、有明确边界的迁移工具允许存在；运行时不做双读/双写/隐式旧别名。

## 8. 验收总表（目标不变量 → 验证方式）

| 不变量 | 验证 |
|---|---|
| I1 状态权威 | >5000 次状态写入后当前值/历史仍正确；任意读不依赖事件条数窗口；重启后当前状态一致 |
| I2 原子/版本 | 并发 CAS 失败可见且可重试；revision 严格单调；提交后无“报失败但已写入” |
| I3 单一规则 | 所有写入口对同一政策/路径/扫描/证据/预算违规返回同一 typed code；代码中仅一处扫描/路径/预算/错误映射实现 |
| I4 外部副作用在事务外 | 模型/子代理挂起不阻塞事务；取消/超时贯穿；过期清理不杀活动任务；提交时重验前提 |
| I5 投影可恢复 | 注入物化失败/磁盘故障后 DB 权威不变，outbox 可重试，状态可观察；无静默删除 |
| I6 结果真实 | API/工具/命令/UI 的错误/布尔拒绝/部分失败都有负例；真实浏览器无假成功 |
| I7 安全 fail-closed | NUL、长填充、跨窗口、非法路径、未知保护、不完整扫描均拒绝/报告，不跳过 |
| I8 生命周期单一 owner | 平台 Jobs/LLM/Subagent 生命周期真实测试；无重复 JobManager/租约/监听器泄漏；重启/卸载/取消路径通过 |
| 平台契约 | 真实平台对象/类型 + 真实 Cordis/Loader 组合测试；release gates rehearsal/崩溃变异不可假绿 |
| 可维护性 | 旧实现/死代码删除清单完成；模块层数不增、无新兼容层；净行数/重复率下降；文档与代码同源生成 |

**总结**：把 0.71.1 的问题看作一次系统设计缺陷曝光：不是需要更多局部 patch，而是需要把状态、规则、平台适配和生命周期收敛为四个清晰 owner。这样既消灭 P0/P1 的根因，也避免代码库膨胀——因为修复的主要动作是**替换与删除**，而不是叠加分支、别名、双写和新的抽象层。单点 22 条保持局部补丁，不污染这套系统框架。
