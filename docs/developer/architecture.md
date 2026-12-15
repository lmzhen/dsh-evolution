# 架构

1.0 的目标架构见审计文档 `10-target-architecture.md`（v2 评审修订版）。本文只描述已落码的 1.0 源码树，章节与 `10` 的对应关系：

| 本文 | `10` |
|---|---|
| 分层与依赖、代码地图 | §5.1/§5.5、§6.9/§6.10 |
| 写链、TxPlan/Proposal、dirty/heal、外部编辑 | §6.1–§6.3 |
| 读证据、WritePolicy、工具事件 | §6.4 |
| 技能内容、provider、合并、整理、复核、记忆 | §6.5–§6.6 |
| 查询、审计、保留 | §6.7 |
| 清单、设置、命令、错误、HTTP 契约 | §6.8 |
| 迁移器与旧数据 | §6.11、`15` |
| 验证与门禁 | §6.12、`18`（见 [verification.md](verification.md)） |

## 三个包与目录

```
packages/
  evolution/          @deepseek-ai/dsh-evolution（发布名 @lmzhen/dsh-evolution）：运行时 + 客户端
    src/
      shared/         纯类型/常量/契约/路径/内容 hash/限额/错误/事件/物化（无 Node 之外依赖）
      kernel/         锁接口、SQLite 打开与 schema、TxEngine/apply、proposal、dirty/heal、外部同步、
                      状态 API（state）、run、读接口、保留/GC、重建、备份
      domain/         skills/ memory/ review/ merge/ curator/ ops/ policy/（业务规则；不 import rows/
                      client/platform 值；node:* 仅限非 fs/sqlite/IO）
      platform/       唯一值导入 @deepseek-ai/* 的目录：home-paths、lock、commands、routes、tool-events、
                      tool-evidence、confirm、skill-provider、revision-watcher
      rows/           runtime 行装配 + 10 能力行 + UI 根 index.ts（只装配/注册，不写业务、不直接写 DB）
      client/         唯一 React/平台 client 代码（只 import shared 与平台 client 包）
      migrate/        一次性迁移器（懒加载；不被 rows/runtime/入口 import）
    tests/            行为/不变量/崩溃/并发/属性/迁移/平台契约（node:test）
  evolution-all/      bundle + 生成的 cordis.patch.yml（12 行）+ locale
  evolution-host/     bundle + 生成的 cordis.patch.yml（8 行）+ locale
  scripts/            gen、build-lib、build-client、ci-overlay、inject-evolution-paths、prepare-release、
                      verify-* 门禁、gates.json、gen-registry.json、expiry-registry.json
```

入口与导出：`@deepseek-ai/dsh-evolution` 的包根 `index.ts` 是仅 all 挂载的 UI 根行（触发 `lib/client.js`）；`./runtime` 是运行时入口行；10 个 `./rows/<name>` 是能力行；all/host 两个 bundle 通过 `dsh.bundle.patch` 挂载行。exports 白名单固定 16 键（`.`、`./runtime`、10 个 `./rows/<name>`、`./client`、`./migrate`、`./locale/*.json`、`./package.json`），无 barrel、无 `./rows/*` 通配。

## 依赖矩阵

由 `verify-structure`（G02）递归强制，导入词法区分 `import type` 与值导入：

| 层 | 允许的本地依赖 | 允许的外部依赖 |
|---|---|---|
| shared | shared | `node:*`（不含 `node:module`；无动态访问） |
| kernel | kernel、shared | `node:*`（不含 `node:module`） |
| domain | domain、shared、kernel **public type-only**（`plan/read/home/lock/retention/state`）+ 值白名单 `{kernel/plan.ts: [validatePlanShape]}` | `yaml`、`minisearch`；`node:*` 不含 fs/sqlite/IO/`node:module` |
| platform | platform、shared、kernel 仅 `kernel/lock.ts`（值 `LockContentionError`/`LockReleaseError`，类型 `LockPort`/`LockWaitOptions`） | `node:*`（不含 `node:module`）；`@deepseek-ai/*` 白名单当前只有 `@deepseek-ai/dsh-atomic-write` |
| rows | rows、kernel、domain、platform、shared | 无（不直接 import node/bare/`@deepseek-ai`） |
| client | client、shared | `react`/`react-dom`/`react/jsx-runtime`/`react-dom/client`、`@deepseek-ai/dsh-client-*` |
| migrate | migrate、kernel、platform、domain、shared | `node:*`（不含 `node:module`） |
| root（`index.ts`/`runtime.ts`） | root、shared、rows | 无 |

要点：只有 `platform/` 值导入平台包；`domain/policy/` 是纯叶子（只允许 policy 自身、shared 值/类型、kernel public `import type`）；`migrate` 与运行时隔离；`client` 不 import kernel/domain/rows。R08 禁 `node:module`/`createRequire`/`process.getBuiltinModule`/`eval`/`Function`；R05 禁 `export *`。结构门禁规则与证据见 `packages/scripts/README.md`。

## 存储与布局

权威存储是 `<DSH_HOME>/evolution/home.db`（独立 SQLite 文件，不与平台 `storage-sqlite` 共用），`PRAGMA application_id` + `user_version` 在打开时校验，拒绝非本应用/未知版本库；WAL + `synchronous=FULL`。布局：

```
<DSH_HOME>/evolution/
  home.db (+ -wal/-shm)   # 唯一权威：meta/content/path/tx/tx_op/event/proposal/run/usage/artifact/dirty 等
  home.lock               # 平台 withFileLock(<home>/home) 的锁文件
  skills/                 # 技能物化树（可读/可编辑；外部编辑被导入/报告）
  stage/<runId>/          # 长任务暂存（非权威，终态 run 清理）
  legacy-0.69/            # 迁移后旧数据只读归档（零运行时读者）
  migration/              # 迁移 staging/ACTIVATE/report
<DSH_HOME>/memories/      # 记忆物化（默认；DB 权威；memory.root 可改）
```

11 张表（G1a 定稿，`kernel/schema.ts`）：`meta`、`content`、`path`、`tx`、`tx_op`、`event`、`proposal`、`run`、`usage`、`artifact`、`dirty`。要点：

- `content` 按 sha256 去重，存文本或字节；`path` 记录逻辑路径、kind、`content_hash`（DB 期望）与 `materialized_hash`（最后已知磁盘值，仅成功物化/导入/rebuild 后写）、stat。
- `tx` 分 A（内容/状态）/B（物化收尾、状态批写等），`rev` 唯一；`tx_op` 记 before/after；`dirty` 表示未物化路径。
- `proposal.plan_json` 是待批的唯一权威（内联内容/inputs/preview）；终态清空；`proposal.status` 为 `pending|applied|stale|rejected|cancelled`，无 `approved`/`executing`。
- `event` 22 类受控事件（`shared/events.ts`），`kind`、`type`、`payload_json` 有界；`artifact` 存报告/大文本；`usage` 存 `skill:<id>` 的 `all|legacy` 行；`run` 唯一约束保证单飞。
- 无 sidecar、无 blobs 目录、无 unit journal、无事件重放/投影 reducer；读模型 = SQL 查询 + 纯函数视图。

## 写链：TxPlan → WritePolicy → apply / Proposal

唯一写路径（`domain/skills/write-policy.ts` 注册 13 种 plan kind + `merge` 等）：

1. **构建 `TxPlan`**：`kind`、`actor`、`title`/`rationale`、`baseRevision`、`inputs[]`（读证据或 derived-from）、`ops[]`（write/delete：规范化逻辑路径 + 内联 content/bytes + hash + expectedBefore）、`preview.files: FileDiff[]`、`policy`（`requiresApproval`/`pendingOnly` 等）、`meta`。单 path 单 op；拒绝 no-op 与重复路径；无物理 rename（rename = write+delete）。计划大小上限 16 MiB。
2. **`WritePolicy` 预检（admission 与 apply 同源）**：在提交前/事务内校验读证据（`READ_REQUIRED`/`STALE`）、保护/pin/内置/保护未知、威胁扫描、内容预算/字素/字符/字节限制、引用闭包（`ReferenceIndex`/`citationPolicy`）、目标策略（`TARGET_*`）、路径与大小；支持行/审批策略。模型 actor 的覆盖、局部 patch、删除与支撑文件写必须有精确读证据；新建不需要；纯 append 由服务在事务内读当前 hash 作前值。
3. **路由**：`policy.requiresApproval` 或 `pendingOnly` → `home.propose(plan)` 落 `proposal`（`pendingOnly` 只允许 propose/approve；pending 本身是决定门，批准时不再要求 `requiresApproval`）；否则 `home.apply(plan)` 直接执行。`extract` 两步与 merge 待批复用同一机制。
4. **`apply`（`kernel/engine.ts`）**：拿 home 锁 → `healDirty` → 对 touched 路径（ops.paths ∪ inputs[].paths）做外部同步（hash 模式）→ 校验 → `BEGIN IMMEDIATE`：先插 `tx`（`rev=meta.revision+1`）→ `content` → `path` → `tx_op` → `dirty` → `event` → `proposal`/`run`/`meta` → `COMMIT`。DB 提交即权威。
5. **物化**：仅对本 tx 的 dirty 在锁内写/删文件（kernel 自实现 temp sibling + rename + mode；delete 用 rename-trash + hash 校验 + unlink），随后一个 B 事务写 `path.materialized_hash/stat`（delete → NULL）；冲突保留磁盘、清 dirty、记 `conflict` 事件；IO 失败保留 dirty + `MATERIALIZE_PENDING` 警告。回执含 `txId`、`rev`、files、warnings、events。
6. **`decide`**：`approve` 只应用存储的计划，重跑同一 `WritePolicy`（输入/基线/保护/预算/威胁），通过则按同一 apply 流程提交；`reject`/`cancel` 只改状态并清 plan；TTL 过期关闭为 `rejected`（`reason=ttl_expired`）；并发/幂等按状态返回 typed 错误。`ApprovalService` 的 `approve/reject/cancel` 带操作员守卫：只接受 `user`/`system` actor，模型/其他 actor 在 TTL/decide/证据之前被拒为 `PLAN_INVALID{reason:'approval-actor-not-operator'}`（G8-2）；路由/命令固定传 `user`。
7. **undo/restore**：由 `domain/history.ts` 注册为普通 plan kind（`undo`/`restore`），重推导并走同一校验/apply；`tx.undo_of`/`runId` 链支持按 run 撤销；`skillVersionKeep` 窗口外 `UNDO_UNAVAILABLE`；noop 不写事务。
8. **审批后证据**：人工批准成功时对计划原 actor 记 write-observed；命令/合并审批同样调用 `observeTxWrites`。

`home.state` 是 B 状态事务入口（`kernel/state.ts`）：meta/usage/artifact/events 批写 + CAS（`expectRev`）+ 限额，用于 feedback、usage、review 状态、curator 状态等非内容状态；`STATE_KIND_UNKNOWN` 拒绝未登记 kind。

## dirty/heal 与外部编辑

| 现场 | heal 动作 |
|---|---|
| 文件 hash == `after_hash` | 物化成功，清 dirty |
| 文件 hash == `before_hash` | 原子写 after（或按 delete 删除），清 dirty |
| 文件缺失且 after 存在 | 写 after，清 dirty |
| 文件缺失且 op=delete | 清 dirty |
| 文件存在但 hash 既非 before 也非 after | 保留外部文件，记 `conflict` 事件，清 dirty；后续按外部编辑导入 |
| 无 dirty 且磁盘 hash ≠ `materialized_hash` | 同步时按矩阵导入 `external.import`/`external.delete`/`external.issue`，不覆盖磁盘 |
| DB 已提交但物化失败 | 保留 dirty + `MATERIALIZE_PENDING`；下次 open/写前 heal；不谎报文件就绪 |

`touched` 路径仍有 dirty → `HOME_DIRTY_UNRESOLVED` 阻断该次写入。外部同步（`kernel/sync.ts`）有 `fast`（stat 快路径）与 `hash` 模式、`waitMs`/`skipIfBusy`/`maxItems`；`scope:'all'` 全树发现不截断（单次 200 项上限用于 provider 短同步，超限诚实报 skipped/`complete:false`）。同步 bus 不阻塞读；外部删除用 trash 校验，不跟随 symlink。

## 读证据（ReadLedger）与工具事件

- 读证据是 actor 级的内存账本（sessionId / review runId），记录 `{resource, versionHash, source, at}`；不写 DB、不取 home 锁。需要时把证据哈希写进待批计划 `inputs`；自动写在事务内校验。
- 唯一来源是 `platform/tool-events.ts` 的归一化：native `tool/call` + `tool/result.message.content`；PTC `tool/ptc-dispatch-start` + `tool/ptc-dispatch.content`；`/name` 的 `user/message`（`source.kind='skill-invocation'`，渲染后的 `<skill_content>` 信封）。一次 dispatch 只结算一次；跟踪表有界 4096；`attachToolEvents` 用 row 的 `effect` 生命周期订阅 `session/event`。
- 记录规则由 `platform/tool-evidence.ts` 执行：技能正文与 provider/DB 正文 hash 相等才记 `skill:<id>`；支撑文件读路径须在技能根下、映射到 `skills/<id>/<rel>`、且内容 hash 等于当前 DB 支撑内容；失败/截断/无信封/不匹配/二进制一律不记；`skills.usage.supportReadToolNames` 默认 `['read']`。
- usage 与证据分离：`UsageService` 通过 `home.state` 写 `usage` 行（`view`/`support` 计数）；review 通道不算需求；`sessionScoped` 探针（`memory`、`skill_manage`、`skill_search`、`skill`、`maintenance_probe`、`merge_stage`）失败时跳过并记诊断。
- 写证据：模型 actor 的提交写记 write-observed；外部导入记 `external.import`；记忆注入仅在 canonical/无过滤/未超限时记（服务层，当前 runtime 未接注入）。

## 领域层要点

- **技能内容**：`SkillDoc` 是唯一 codec（BOM/CRLF/frontmatter/正文往返）；`skillId` 是规范目录名，frontmatter `name` 必须一致；`ReferenceIndex` 精确解析 support/技能/外链（目录不算 support，不可读显式 `unreadable`）；`reference-rewrite` 在 restructure/extract/merge 中全量改写引用并重算 hash；`extract-plan` 两步（owner 覆盖校验/闭包）；`consolidate-plan` 单事务多源归档 + 目标写入。
- **provider**：`domain/skills/provider-rows.ts` 是唯一发布口径（SKILL 名合法、描述非空、frontmatter 可解析、正文非空）；`platform/skill-provider.ts` 只做映射与短同步（list fast/50ms、get hash/150ms），busy/失败不抛给平台，观察不完整时 `complete:false`；`RevisionWatcher` 约 1s 轮询并按退避/暂停容错。
- **review**：`domain/review/model.ts` 管 cadence/completion/实质回合阈值、通知窗口与债务；`executor.ts` 是 in-process aux 执行器（冻结前缀、无子会话、不追加父会话、`review_done` 一次、allowlist、轮次/工具/超时/abort），经注入的 `ReviewLlmPort`/`ReviewToolPort`；无端口 → `NEEDS_LIVE_SESSION`；`analyzers.ts` 汇总 threat/feedback/quality/citations/health/learningGraph/replay/activity 只读报告；`feedback-service.ts` 单写路径（单条 B 事务、CAS、阈值 `< -0.25`、折入旧 `legacy.record`）。
- **merge**：`prescreen.ts` 确定性预筛；`merge-policy.ts`/`target-policy.ts` 目标策略与 `TARGET_*`；`plan-build.ts`/`authoring.ts` 生成计划与作者输入；`stage.ts` 内存暂存 registry（`stage-tool.ts` 暴露 `merge_stage`）；`service.ts` 提交/决定/撤销与读模型（`view.ts`）；`commands.ts` 16 个动词文本。无 vendor 引擎、无磁盘第二状态；无 live-parent 端口时 `runAuthoring` 返回 `NEEDS_LIVE_SESSION`。
- **curator**：`lifecycle.ts` 确定性陈旧/归档判定与保护/引用约束；`consolidate.ts` 单 TxPlan；`service.ts` 运行/暂停/抑制/报告/范围/质量写回；LLM 提名可选且无端口时报 `NEEDS_LIVE_SESSION`；`settings.ts` 阈值与 `archiveAfterDays >= staleAfterDays` 纠正。
- **ops**：`approval.ts` 只做 `home.decide`/`expireProposals`/读视图，无第二队列；`maintenance.ts` 单飞/冷却/报告 artifact+event+meta/reachability 三读/handoff 载荷；`reachability.ts` 只读 DB。
- **memory**：`memory-model.ts` 是格式/条目/预算/批处理/去重/超限的唯一实现；`memory-service.ts` 负责写计划、审批门、渲染上下文与注入证据；`renderContext` 服务层已测试，runtime 注入未接。

## 事件、查询、保留

- **事件 22 类**（`shared/events.ts`）：`proposal.created/applied/rejected/cancelled/stale`、`skill.changed`、`memory.changed`、`external.import/delete/issue`、`conflict`、`run.started/finished`、`review.completed/failed`、`feedback.recorded`、`merge.applied/undone`、`curator.action`、`maintenance.report`、`migration.note`、`legacy.record`。新增类型是 schema/契约变更（DCR + 版本）。
- **查询**：读模型是 `home.read` 下的一致 SQL 查询 + 纯函数视图；`rev`/`contentRevision` 用于缓存与失效；无任务重放/投影注册；`activity`/`replay`/`health` 走查询或小聚合。
- **保留/GC**：默认 90 天窗口、`skillVersionKeep=20`、内容宽限 7 天、归档 365 天、tombstone 30 天；GC 保留被当前 path/pending proposal/undo 链/事件引用的内容，归档默认 `report`；GC 为内核 API，1.0 无用户入口（见 [security-and-operations.md](../security-and-operations.md#备份恢复gc-与保留)）。
- **限制常量**：`shared/limits.ts`（8 MiB 内容、16 MiB 计划、64 KiB 事件、64 事件/事务、256 KiB meta/run 结果、200 同步项、50 待批分页）；`shared/contract.ts` 的 `API_LIMITS`（64 KiB body、50 默认/200 最大列表、50 预览文件、20,000 字素、40 行/20,000 字符 diff）。

## 平台契约与客户端数据面

- 平台侧只用公开 API：`connection.fetch.register` 注册两条 exact 路由（handler 只拿 `Request`）；`commands.register`；`tools.register`；`ctx.inject(['skills'])` 注册 provider；`configEditor.entries()` 读根；`userQuestions.ask` 做工具确认；`withFileLock` 做锁；`session/event` 监听工具事件；`configForms` 由客户端写 E3。不读 `registrations`、不合成通用 Agent/scope、不调用 `approval.request` 作为提案通道。
- 客户端：单 `WorkbenchStore` 按 `rev` 存查询；`query`/`command` 只经两条路由；`files: FileDiff[]` 是唯一预览形状；分页/截断、失败重试、空态与失败态区分（列表失败显示重试，不显示为空）；`componentOf` 处理函数/`forwardRef`/`memo`；设置页由 `settings/params.ts` 的 7 卡 44 E3 元数据 + `param-copy.ts` 8 语 copy 驱动，写 `configForms`；错误码按 8 语本地化。真实浏览器渲染/交互未验。
- 清单与生成：`shared/capabilities.ts` 是运行时数据（12 行、安装形态、默认 config、工具、3 包元数据）；`scripts/gen.mjs` 只生成 3×8 locale + 2 个 bundle patch（+ registry），不生成命令/工具/路由/DTO/文档/测试；`verify-generated` 校验 freshness 与上限。`verify-parity` 从实现表（`EVOLUTION_COMMANDS`、`SKILL_ACTIONS`、`contract.ts` 等）实时抽取 360 项 C1/C2 需求。

## 读路径与客户端

1. **路由 handler**（`platform/routes.ts`）：`handleEvolutionRequest` 校验路径/方法，流式读取有界 JSON（64 KiB），按路径分派 `runQueryOp`/`runCommandOp`；handler 不碰 DB/文件系统，只经注入的 `ApiDeps`（`home.read/propose/apply/decide`、各读模型服务、`text` 截断、`services.get`）。
2. **op 层**：每个 query/command op 做参数校验（`reqString`/`reqName`/`optInt`/`optEnum`/`optBool`），调用读模型或领域服务，把 `EvolutionError`/`OpError` 归一为 `{code,params}`；成功响应附当前 `rev`。`/evolution` 命令复用同一 op 层（`runQueryOp`/`runCommandOp`）或经 `deps.services` 调领域服务，因此命令与路由的错误码/行为一致。
3. **读模型**：`overview` 由各服务计数拼装（memory 两文件条目、pending 有效待批、merge pending、health warn、review findings）；`skills.detail`/`history.*` 读 `SkillService`、`HistoryService`、`usage`、`feedback`；`approval.*` 读 kernel 待批并以 `toApprovalRow` 计算过期与可执行动作；`merge.*`/`review.view`/`curator.view`/`maintenance.view` 经 `services.get` 懒取并透传 JSON 化视图；`params.view` 遍历 `PARAM_CATALOG` 按 `config.get` 填值；`skillHealth.rows` 优先独立行、缺席回退 `HealthService`，统一 `toJsonValue` 边界转换。
4. **客户端**（`src/client/`）：`api.ts` 不直接调用 `globalThis.fetch`，而是通过 `transport.ts` 的注入端口发两条 exact 路由——seat 为 `evolutionClientTransport`（别名 `evolutionTransport`），可由宿主/route-client 适配器提供 `requestRaw`/`requestJson`/`fetch` 三种形状；无 seat 时每次调用返回 typed `TRANSPORT_UNAVAILABLE`（本地化、可重试），不显示空态。`store.ts` 按 `rev` 缓存查询结果与每查询 `idle|loading|ready|failed` 状态；`format.ts`/`errors.ts` 做截断、diff、错误 8 语本地化；10 个视图 + 7 卡设置页只消费共享 DTO（`contract.ts`），不复制领域状态。列表失败显示重试而不是空态；分页保留已加载页；落点/预览/撤销失败以纯函数判定并可单测。rc.2 平台没有公开 exact-fetch/route-client helper，宿主 transport 适配器属 G5 待接。

读路径没有事件重放、没有投影注册表、没有读取日志写入；`rev` 只在写入后递增，客户端据此刷新；外部文件变化通过 `contentRevision`/watcher 失效 provider 缓存，不改变读模型的一致性快照语义。

## 关键决策（DCR）摘要

| 决策 | 内容 | 落点 |
|---|---|---|
| ADR D1–D16（`10` §10） | 3 包；12/8 行；`node:sqlite` 单库+物化树；一把 home 锁；`TxPlan→apply`、仅待批落 Proposal；保留 SkillProvider；E3 元数据+家族设置页；入口 parity；平台缺口显式化；单向迁移；去 vendor merge；薄生成；major 1.0；2 条 exact routes；后台子代理需 live parent | 源码整体 |
| DCR-1..8（`10` §12） | 释放失败 commit-aware；锁诊断；`home.db` 与平台 storage 分文件；`maintenance` 行；patch 行名硬约束；HTTP 2 条 exact + 64 KiB streaming；单 client；DCR 表 | kernel/platform/bundle |
| DCR-G1a-1..20 | 无物理 rename；pending 内联内容/plan 唯一/终态清；根解析 fail-closed；commit 后 materialize/finalize/conflict/短同步+watcher；validator phase/apply auto/decide stored plan；无持久 approved/TTL→rejected；A/B/C 三类 tx；事件 22 类；staging/ACTIVATE/resume/rebuild；`content_hash` 与 `materialized_hash` 两列；保留/GC；`home.state`；schema NOT NULL/hex/sign CHECK（G1a-20）；`materialize` 迁 shared | kernel/domain/shared |
| DCR-G1b-*（`31`） | `yaml`/`minisearch` 仅 domain；`home.state`；domain 拆分；extract 两步；模型 actor 全量读证据；marker 不计版本单元/归档 365 天；内容 rev 失效；平台适配端口注入 + 结构契约（platform 不 import domain）；replay 单计划语义；可发布性更保守；`maxItemsPerSync=200` 诚实降级；DomainMap 契约；诊断码；watcher；读模型/健康语义；G1b-16..23 | domain/platform |
| DCR-MIG-1..11 | 见 [migration.md](../migration.md#6-dcr-mig-决定与未实现收缩项) | migrate |
| DCR-G3-1..5、CUR-2、G4-CONTRACT-2/3 | consolidate 进 WritePolicy 13 kind；merge 非保留 kind + 内存 stage + `TARGET_*`；`approval.release/restage` typed；D12 stats→overview；`migrate.state` shim；Review aux 执行器（端口注入/无端口 `NEEDS_LIVE_SESSION`）；Diagnostics schema v2；`contract.ts` 承载 99 参数/26 extras/26 旧错误/20 路由映射；parity 360 | domain/platform/client |
| DCR-G4-1/3/4（预算） | shared 1,000→1,250；platform 2,500→4,000；rows 1,200→1,500；总预算 50,000 不变；无 waiver；G5 复核 | `verify-budget.mjs` 常量 |

## 代码地图

| 位置 | 职责 | 规模（非空行，当前） |
|---|---|---|
| `src/kernel/` | db/schema/home/engine/plan/read/proposals/runs/state/sync/retention/maintenance/store/registry/lock/ids | 3,889 |
| `src/shared/` | capabilities/contract/errors/events/limits/paths/content/materialize | 1,198 |
| `src/domain/skills/`（含 health/）、`domain/memory/`、`domain/review/`、`domain/merge/`、`domain/curator/`（含 `scan.ts`）、`domain/ops/`、`domain/policy/`、`domain/history.ts`、`text-metrics.ts` | 业务规则与策略 | 21,800 |
| `src/platform/` | home-paths/lock/commands/routes/tool-events/tool-evidence/confirm/skill-provider/revision-watcher | 3,424 |
| `src/rows/` | runtime + 9 行模块 + index（行装配） | 1,211 |
| `src/client/` | 10 视图、设置页 7 卡、i18n 8 语、store/api/transport/format/errors | 6,911 |
| `src/migrate/` | CLI + 导入器 + 备份/ACTIVATE/legacy/profile | 2,492 |
| `tests/` | 73 specs，506 声明的测试 | 22,026 |

（数字来自 `verify-budget --json`；预算与余量见 [verification.md](verification.md)。）

运行入口链路：`runtime` 行 `resolveHomeRoots` → `HomeKernel.open` → 注册写/历史 handler → 组装 `ApiDeps` → `registerCommands` + `registerEvolutionRoutes` → 各能力 row 提供 `evolution*` 服务并注册工具/provider/watcher/事件桥 → 客户端经注入 transport 打两条 exact 路由查询/写入。

## 运行装配与服务映射

| 行 | 提供的服务名 | 注册的工具/端口 | 主要消费者 |
|---|---|---|---|
| `runtime` | `evolution`（RuntimeHost） | `/evolution`、`/graph`、`/skill-domain`（条件）、2 条 exact 路由 | 所有行经 `ctx.get('evolution')` 取 host；op 层经 `services.get` 懒取各服务 |
| `memory` | `evolutionMemory` | `memory`（`modelTool=true` 时） | memory ops、`memory.view`、工具 |
| `skills` | `evolutionSkills` | 平台 `SkillProviderAdapter` + `RevisionWatcher`（`catalog.enabled`） | 平台 `skill` 工具、`skills.detail`、历史/provider 读模型 |
| `skill-authoring` | `evolutionSkillAuthoring` | `skill_manage`；`session/event` 工具事件桥；确认端口 | `skill_manage` 13 actions、`/graph` 技能写 |
| `skill-search` | `evolutionSearch` | `skill_search` | 搜索工具、缓存刷新 |
| `skill-health` | `evolutionSkillHealth`（出厂禁用） | — | `skillHealth.rows`（缺席时回退 `HealthService`） |
| `review` | `evolutionReview` | 分析器/反馈/学习图/回放读模型、`isReviewSession` 探针 | `review.view`、curator/memory 的 review 通道判定 |
| `approval` | `evolutionApproval` | — | `approval.*` ops、待批视图、TTL 过期 |
| `curator` | `evolutionCurator` | — | `curator.*` ops、`/evolution curator`/`mutations`、生命周期/consolidate |
| `merge` | `evolutionMerge` | `merge_stage` 工具（仅绑定作者） | `merge.*` ops、`/evolution merge`、合并读模型 |
| `maintenance` | `evolutionMaintenance` | `maintenance_probe` 工具 | `maintenance.*` ops、`/evolution maintain*`、reachability |
| `ui`（仅 all） | — | 包根 UI 行 → `lib/client.js` | 工作台/设置页经两条路由 |

`/evolution` 命令的 `deps.services.get(name)` 对缺失服务抛 `SERVICE_UNAVAILABLE`；`evolutionSkillHealth` 缺席不阻断健康查询（回退 `HealthService`）。`/graph` 依赖 `evolution` 的图读模型与 `evolutionMemory` 的写通道；`/skill-domain` 依赖 `domainMap` 读模型（`DomainMapReadModel`）。

## 不变量与失败注入（G07 锚点对应）

`verify-mutations` 的 19 个行为锚点在 OS 临时副本上逐个注入故障，要求对应测试/门禁变红；它们对应本实现的核心不变量：

| 不变量 | 锚点/注入 | 期望失败 |
|---|---|---|
| 乐观并发 | 去掉 CAS/版本校验 | `STALE` 断言失败 |
| dirty 阻断 | 让 dirty 路径仍可写 | `HOME_DIRTY_UNRESOLVED` 断言失败 |
| 重开 heal | 去掉 open 时 heal | dirty 清理/恢复断言失败 |
| 外部编辑导入 | 去掉同步导入 | external 版本/冲突保留断言失败 |
| 路径逃逸 | 允许 symlink/junction 逃逸 | `PATH_OUTSIDE_HOME` 断言失败 |
| 单飞 | 去掉 run 唯一约束/claim | 并发 run 断言失败 |
| 锁残留修复 | 去掉自有 PID 修复 | 重开后锁可用的断言失败 |
| 读证据 | 去掉 `READ_REQUIRED`/`STALE` 门 | 未读写入/旧版本写入被拒断言失败 |
| 保护 | 去掉 bundled/hub 保护 | `PROTECTED` 断言失败 |
| 威胁 | 去掉 threat 扫描 | `THREAT_BLOCKED` 断言失败 |
| extract 审批 | 去掉 extract 审批门 | 未批准 extract 被拒断言失败 |
| extract CS-11 | 去掉支撑文件基线校验 | `SUPPORT_CHANGED` 断言失败 |
| 归档 marker | 去掉 marker 往返 | marker 保留/恢复断言失败 |
| provider 发布过滤 | 放开不可发布技能 | 候选过滤断言失败 |
| 搜索默认限制 | 放大默认 limit | 默认 3 条断言失败 |
| SkillDoc BOM | 去掉 BOM 处理 | 往返/字节断言失败 |
| 记忆 noop | 重复 add 仍写事务 | noop 不写断言失败 |
| 迁移备份白名单 | 放开 manifest 路径校验 | 越界备份被拒断言失败 |
| 迁移 ACTIVATE 白名单 | 放开 ACTIVATE 路径校验 | 篡改 marker 被拒断言失败 |

另有 10 个门禁锚点（F1 generated code、F3 eval、F4 policy leaf、import matrix、F2 AST function budget、file budget、generated stale/source stale、expiry second registry、platform client declaration），要求对应门禁的违例计数增加且 exit 1。
