# 架构

Evolution 2.0 当前版本 **0.83.0**（平台线 DSH `0.4.0-rc.2`；npm `next`；DSH `0.4.0-rc.1` 线使用 0.82.0，DSH 0.3.0-rc.5 线使用 0.79.0，`latest` 为 0.77.0 / rc.4；0.83.0 只做平台线升级 `0.4.0-rc.1` → `0.4.0-rc.2`，同步 `engines.dsh`/平台契约锚点/expiry/freeze 元数据，产品代码无变化；0.82.0 相对 0.81.0 将 review aux 请求改为父前缀精确扩展（父 header config/tools、父 messages、toolHistory 原样，仅末尾追加 review user 指令），完成协议改为最终 assistant 文本 JSON 报告（一次更正，再失败 partial `invalid-report`），删除 `review_wait`/`review_done` 工具，报告按父最后 assistant usage 的 `cacheReadTokens` 基线记录首轮 `cacheMiss`/`cacheReuseRatio`；保留 0.81.0 冻结父前缀/通知防自激修复，未改 schema/配置 key），以 E2 Vault/Change 为内部核心，旧 0.70.1 外壳/命令/设置/UI 表面继续由运行时服务承接。旧 HomeKernel 实现、旧 0.69 migrate 管线、旧 `WritePolicy` 注册处理器已删除；0.69 旧数据不再由本版本迁移。当前复核与根治验收以 `43-evolution-2-target-architecture.md` 的“清债后独立复核与根治方案（Round 1199，2026-12-18）”为准。

## 三个包与目录

```
packages/
  evolution/          @deepseek-ai/dsh-evolution（发布名 @lmzhen/dsh-evolution）：运行时 + 客户端 + 独立迁移 CLI
    src/
      shared/         纯类型/常量/契约/路径/内容 hash/codec/skilldoc/限额/错误/事件/政策配置
      kernel/         公共类型与计划/读模型/锁端口接口（无旧引擎实现）
      vault/          唯一权威状态：SQLite state.db + content-addressed objects + commits/events/proposals/runs/read_evidence/requests/meta
      change/         Intent/ChangeSet 授权与提交原语、VaultHome 兼容承接、提案视图/元数据、migration legacy plan 转换
      diagnosis/      纯规则：merge-scan、quality、skill-measure、共享类型
      agency/         Agency Runtime：TaskGateway/TaskDefinition、Coordinator、RunStore 契约、真实子代理执行器、子作用域 outcome 工具注入、任务子进程 fencing、merge 作者消费适配
      domain/         skills/ memory/ review/ merge/ curator/ ops/ policy/（旧业务服务与计划构建器）
      platform/       唯一值导入 @deepseek-ai/*：home-paths、lock、commands、routes、tool-events、tool-evidence、confirm、skill-provider、revision-watcher
      rows/           runtime 行装配 + 10 能力行 + UI 根 index.ts
      client/         唯一 React/平台 client 代码
      migrate/        一次性离线迁移（1.0 home.db → E2 Vault；独立 CLI，不被 runtime 导入）
    tests/            行为/不变量/迁移/平台/客户端测试（node:test）
  evolution-all/      bundle + 生成的 cordis.patch.yml（12 行）+ locale
  evolution-host/     bundle + 生成的 cordis.patch.yml（8 行）+ locale
  scripts/            gen、build-lib、build-client、ci-overlay、prepare-release、verify-* 门禁、gates.json、gen-registry.json、expiry-registry.json、freeze/
```

入口与导出：包根 `index.ts` 是仅 all 挂载的 UI 根行；`./runtime` 是运行时入口行；10 个 `./rows/<name>` 是能力行；`./client` 是客户端；`./migrate` 和 `./migrate-e2` 都是 E2 迁移 CLI 入口（bin `evolve-migrate → lib/migrate.js`）；`./locale/*.json`、`./package.json`。exports 白名单由 `scripts/gates.json`/release 脚本校验。

## 存储与布局

权威存储是 Vault：`<DSH_HOME>/evolution/state.db`（SQLite，8 表：`meta`、`objects`、`commits`、`events`、`proposals`、`runs`、`read_evidence`、`requests`），`PRAGMA application_id`/`user_version` 校验，WAL + synchronous=FULL。提交以 content-addressed blobs 与 manifests 表示；物化树只作为可编辑投影，不是第二权威。

```
<DSH_HOME>/evolution/
  state.db (+ -wal/-shm)   # 唯一权威（Vault）
  skills/                  # 技能物化树（外部编辑由 reconcile 导入/报告）
  held/ 或 <home>-held/    # 外部变更/冲突保护隔离
  legacy-0.69/             # 仅旧版本迁移保留的归档；不读
<DSH_HOME>/memories/       # 记忆物化（默认；DB 权威；memory.root 可配）
```

兼容读取由 `change/vault-home.ts` 的 `VaultMemoryHome` 提供：把旧服务 API 投影到 Vault（skill/memory/events/tx/proposal/run/state 读面），旧业务 domain 服务仍通过该 façade 运行。新写入经 `Intent → ChangeSet → authorizer → Vault.commit | pending proposal`；`VaultHome` 负责旧 TxPlan/Proposal 到 E2 ChangeSet 的转换、CAS/证据/保护矩阵、`setAttrs` marker 投影、`runId/undoOf` 元数据与 handler 兼容。运行记录由 `vault/run-ledger.ts` 的 `VaultRunLedger` 落既有 `runs` 表，读面/恢复语义与 0.79 兼容。

### Agency Runtime（0.80.0 内部执行架构）

`src/agency/` 取代原 `src/jobs/` 执行/生命周期层，只服务深度复核、合并作者、整理提名三个 live-session 模型任务；其它模型引擎（自动复核 aux/inject、merge AuxModel 二审、curator LLM/condense）与全部产品表面保持不变。

- `definitions.ts`：三个 `TaskDefinition`（输入校验、prompt、旧 output schema、完整业务校验、`toProposalDraft`/文本/提案的 sink 契约、固定 120s/并发 1/输入上限）；prompt 追加“用平台 `skill` 工具取证、不要用 `skill_manage`/`memory` 或 shell 探索”的只读任务指引与 `evolution_job_submit` 提交指引。
- `coordinator.ts`：`TaskCoordinator` 负责 run 状态机、持久 run 记录/租约心跳、120s 超时、并发/busy、父/命令取消、`childSessionId` 与 active-child fencing、孤儿恢复；保留旧错误码（`JOB_UNAVAILABLE`/`JOB_FAILED`/`JOB_TIMEOUT`/`JOB_INTERRUPTED`/`JOB_OUTPUT_INVALID`）与 `run_*` 记录形状；不包含平台/LLM/工具细节。
- `executor.ts` + `outcome-tool.ts`：`createPlatformTaskExecutor` 用真实 `subagents.startActivation({provider:'spawn'})` 启动子代理（不传已删除的 `outputSchema`；显式 `agentPreset:'standard'`，避免 PTC `run_code`/chat 工具过滤影响任务）；用 `agentOptions.evolutionJobToken` 内部标记关联本次 run；在 `agent/created`（首个模型装配前）通过 `agent.ctx.inject(['tools'], ...)` 仅向该子代理作用域注册 `evolution_job_submit`，并调用 `ctx.tools.restrict({deny:['pwsh','bash','terminal']})` 且 fail-closed（失败即 `JOB_UNAVAILABLE submit-tool-unavailable`）。工具执行完整校验（与 Coordinator 双校验）、首合法提交锁定、`exec.concludeTurn()` 收尾；最终 assistant 文本不解析；无提交/非 completed → 任务失败；子代理目录/面板/persona/系统提示/AGENTS.md/委派段/压缩/route/cwd/策略/配额/读证据/usage 均沿用平台；真实 terminal_* 与第三方 cua 工具未 deny。
- `gateway.ts`/`merge-author.ts`/`row-bridge.ts`：`createAgencyRuntime` 把平台 executor 绑定到 Coordinator；`runTask` 保持 `{ok,runId,result}|{code,params}` 旧返回；merge 作者适配保持 actor/origin 映射、结果投影、proposalId/错误形状；rows 只换接线，输出文本/提案/审批/undo 逻辑不变。
- `child-fence.ts`/`run-ledger.ts`：`job-child-read-only` 与 active-child 语义、`VaultRunLedger` 持久读面继续覆盖旧契约；`types.ts` 为 Runtime 自有类型（不依赖旧 jobs/port 抽象）。

### 保护与证据矩阵

- `change/authorizer.ts` 是唯一提交授权点：base CAS、actor/origin/job deny、读证据（模型/job）、路径/内容危险扫描（shared threat）、内容预算、保护矩阵（pinned/protectedSkillNames/background_review/bundled/hub-installed，含新 support 文件与 setAttrs）、archive/active 复用策略。
- 保护状态由 skill entry attrs（markers 投影）读取；`VaultHome.#legacyProtection` 从 legacy plan 的 origin/archive/extract meta 提供 foreground/backgroundReview/actorType/allowBundled/extractTargetSkill，禁止 background_review/subagent 绕过。
- 仍使用 legacy PlanHandler 的 kind 仅 `undo/restore`（HistoryService）与 `merge`（MergeService）；handler 校验后仍执行 E2 内容授权（旧兼容例外仅跳过 skill-doc content/evidence 与文档结构校验，不跳过 threat/budget/protection）。
- 读证据：模型 actor 的写必须有精确读证据（新建不需要）；`ReadEvidence` 可持久化；`VaultMemoryHome.evidence` 兼容旧内存账本。

## 写链与状态

1. 服务/命令/工具构建旧 TxPlan（或新 Intent/ChangeSet），经 `VaultHome.apply/propose/decide` 或 `Vault.commit/stageProposal/approveProposalAtomic`。
2. `VaultHome.#convert` 将 legacy ops 转为 E2 ChangeSet（内容 blob、archive 后缀、markers→attrs、`setAttrs` 等）；`#checkLegacyShape` 校验 kind/origin/actor 兼容、extract pendingOnly/reasons、NO_APPROVAL 规则。
3. `authorizeChange` 执行授权；`Vault.commit` 在 home 锁内校验 base/head、写入 commit/object/event/requests，物化后更新 materialized seq。
4. pending proposal：存 Intent/ChangeSet + proposal meta（含 events/inputs/meta）；`approveProposalAtomic` 在锁内重新授权/CAS（`#checkProposalCas` 对 ops/markers）并应用原 changeSet；`setAttrs` 提案投影对应 marker ops；`apply(plan,{runId})` 写 `legacy.tx.meta`。
5. 状态类 B 事务通过 `change/vault-state.ts` 写入 events/usage/artifacts/meta（`home.state` 兼容入口），不产生内容路径写。
6. 外部编辑/reconcile：`Vault.reconcile({paths,waitMs,skipIfBusy,mode})` 扫描磁盘并导入外部修改/删除；受保护路径隔离 held；`syncExternal` 支持 provider 短同步 `paths/maxItems/skipped/busy/mode/waitMs/skipIfBusy`（skipIfBusy 时锁等待 0）；`mode=fast` 带 paths 时跳过范围外文件读取/hash，`hash` 为全量内容校验。

## 迁移

`migrate/e2-cli.ts`（入口 `migrate.ts`，bin `lib/migrate.js`）提供 `plan/stage/verify/switch/rollback`，把旧 1.0 `home.db` 离线导入 E2 Vault：

- `stage`：校验 source/staging/backup 路径绝对且互不重叠；检查旧 home 活跃 run-owner/lease/锁/心跳；备份 source 到根外 backupRoot 并写 `backup-manifest.json`（逐文件 bytes/sha256）；建立 staging Vault 并导入内容、历史、usage/meta、pending proposals、runs/artifacts。
- `verify`：以 `autoReconcile:false/reconcileOnCommit:false` 只读打开 Vault 校验 head/entries/对象。
- `switch`：校验 backup manifest、staging Vault，根外保留 backup/legacy，把旧 source 重命名到 legacyRoot、staging 换为 active source，写 `backupRoot/switch-receipt.json` 与 CLI receipt；失败自动回滚。
- `rollback --receipt`：校验 receipt 路径/互不重叠、与 `backupRoot/switch-receipt.json` 完全一致、backup manifest 完整，并在回滚锁内恢复 source/memory。
- 旧 0.69 `migrate home`/`legacy-*` 已按 DCR-21 删除；`scripts/expiry-registry.json` 仅保留新 `migrate-v1-e2` migrator（sunset 0.72.0）与 PTC 平台例外。

## 门禁、预算与测试

- G01 预算（0.80.0 适配后代更新）：`src.total<=50,000`；`shared<=2,712`；`vault<=2,600`、`change<=5,000`、`diagnosis<=2,200`、`agency<=1,500`（取代旧 `jobs<=1,000`，包含新 Runtime 与提交工具注入/校验）、`migrate<=2,500`、`kernel<=4,000`、`platform<=4,000`、`rows<=1,500`、`client<=10,000`、文件<=380、单文件<=600、函数<=100 行。0.81.0 候选实测：`src.total=46,216`（`domain=20,053`、`rows=1,482`、`platform=3,911`、`shared=2,709`、`maxFile=598`）；`tests.lines=24,578` / 140 specs / 664 tests；详见 [verification.md](verification.md)。
- G02 结构：层依赖 `shared` 为叶子；`vault` 只 shared/platform/agency；`change` 只 shared/vault；`agency` 只 agency/shared/change（后者仅为 VaultHome 打开端口）；`domain` 只 shared/kernel 公共类型/自身/诊断；`platform` 允许 shared/kernel 锁端口与 @deepseek-ai；`migrate` 允许 migrate/shared/kernel/platform/domain/vault；`rows` 允许 rows/kernel/domain/platform/agency/shared。
- G03 生成物：`shared/capabilities.ts` → 3×8 locale + 2 patch + `gen-registry.json`；G04 过期登记（0.83.0：migrator `migrate-v1-e2` 续期至 0.84.0 的显式债务，零 waiver）；G05 平台契约（0.4.0-rc.2 冻结契约 + 12 个源码锚点，live 12 checks，`startActivation` 仅允许 `agency/executor.ts`/platform）；G06 parity 显式 DCR-21 白名单；G07 mutation anchors；G08 release artifacts。
- 全量测试当前 **666 tests / 140 specs，666 pass / 0 fail / 0 skip**（0.83.0 平台线/版本断言更新，0.82.0 新增缓存基线/报告指标/更正回放/usage 捕获断言；见 [verification.md](verification.md)）；测试预算 `tests.lines<=55,000`、spec<=450。

## 读路径与客户端

- 平台只经公开 API：`connection.fetch.register` 注册两条 exact 路由（`/api/evolution/v1/query`、`/api/evolution/v1/command`）、`commands.register`、`tools.register`、`skills` provider/watcher、`configEditor/configForms`、`userQuestions.ask`、`withFileLock`、`session/event`。
- 路由 handler 只接收 `Request`，流式读取有界 JSON；经 `ApiDeps`（`home` 读取/提案/apply/decide、domain 服务、`services.get`）调用 op 层；错误统一 `EvolutionError`/`OpError`，响应附当前 rev。
- 客户端 `api.ts` 不直连 fetch，只经注入 transport 发两条 exact 路由；`WorkbenchStore` 按 rev 缓存查询与 loading/failed/ready 状态；10 视图 + 7 卡设置页 + 8 语，列表失败显示重试而不显示空态。
- 0.71.0 已完成 fresh registry profile 真机验收（all 12/1、host 8/0、API/settings/browser；desktop 按用户 Web-only 口径 waived）。

## 当前状态与未完成项

- 0.71.0 已发布（measured `874ab623`、tag `v0.71.0` → tagCommit `9b54e758`、GitHub Actions run `50336774950`、OIDC provenance、registry G09 字节匹配、fresh registry profiles all/host 验收；post-tag evidence commit `b0c1fd4a`）。
- 已关闭 P0：保护矩阵真实写路径、evolve-migrate bin（shebang/realpath/symlink smoke）、release.yml freeze 依赖顺序、版本 0.71.0 同步、迁移安全、G06 显式白名单、G07 24 锚点、pending proposal/live-lock/备份/receipt 负例、provider skipIfBusy/waitMs 回归。
- 独立复核 7 轴 receipt、CI G01–G12、registry bytes/dist.attestations 与 fresh profile 真机验收均已完成；desktop 仍 waiver。
