# WP1 设计：EvolutionStore v2（持久化、当前态投影、事务/投影/同步与性能）

## 1. 读文档（输入）

- `EXECUTION-CHARTER.md`、`OPTIMIZATION-PLAN.md` WP1（1.1–1.7、覆盖 17 条 findings、完成门）、`TARGET-ARCHITECTURE.md` I1/I2/I5/I8 与 §3.1。
- `REMEDIATION-ANALYSIS.md` G2/G3 及防膨胀约束。
- `audits/0.71.1/08-architecture-security-debt.md` A-01/A-04/A-12/A-13/A-15、A-06 相关、`01-vault-change-migrate.md` P1-4/P1-5/P2-1/P2-4/P2-6/P2-8/P2-9/P2-10/P2-11/P3-1、`03-memory-skills.md` P-02、`05-platform-rows-runtime.md` F09。
- `docs/developer/architecture.md`（Vault 8 表/写链/读路径）、`docs/security-and-operations.md`、`docs/configuration.md`。

## 2. 定性分析

### 2.1 根因（同一系统错误）

1. **事件日志同时充当当前态表**：`meta/usage/artifact/state-tx/legacy.tx.meta` 是 B 类事务写入的事件，但当前读取通过 `queryEvents({limit:5000})` 重放最近窗口。超过窗口即“旧状态消失/计数重置/revision 饱和”，且每次读取是 O(事件) 重放（A-01/01 P1-5/A-12）。
2. **读-改-写在锁内但基于有损读**：`applyLegacyState` CAS 依赖 `getMeta/getUsage` 的窗口结果；读到 `null` 即把旧值当不存在，乐观锁失效。
3. **多版本规则**：A 事务用 `commit.seq` 派生 `rev=seq*2-1/base=parentSeq*2`，B 用 `eventSeq+1` 与 `headSeq + B count`，两套编号在同一 listTx/Tx 契约里碰撞、排序不稳，receipt.rev 不等于新 revision（01 P2-1）。
4. **提交与投影合一**：`Vault.commit` 先提交 DB 再在 home lock 内 await 物化；树物化失败向上抛错但 DB 已永久 accepted（01 P2-4）。外部 reconcile 同一锁内全库读/hash 并在超限/非法 support 时先 held 再当 delete（01 P1-4/A-04）；`SyncReport` 丢失 issues/repaired（P2-6/P-02/05 F09）。
5. **性能/保留**：每次 commit 默认全量 reconcile（P2-10）；历史读每次 listCommits(100000)+逐 commit manifest 解码/提案匹配（P2-9/A-12）；诊断 O(n²)（P2-11）；未接线的 prune API 可删除当前投影来源/running run（P2-8/A-13）。
6. **幂等与证据**：requestId 幂等只校验 action/存在性，重放不校验 payload、同 id 跨操作可能同时写 commit+request（P3-1/A-15/R-16）；读证据同字节互相借用是 WP3 的证据模型问题（不在 WP1）。

### 2.2 WP1 不可变性目标

- I1：当前态只从当前表读取；事件只作审计/历史。
- I2：一个事务只产生一个提交点；修订号单调且全局可比；CAS 使用真实当前值；失败不能留下“报错但 accepted”。
- I5：落盘树是投影；DB 提交后通过 outbox 重试，物化失败可观察、可恢复、不伪成功；外部同步产生类型化计划（held 不删除）。
- I8：长任务提交时重验；Store 只做短事务、单一 write-chain；删除重复通用 Job 生命周期（WP5 负责平台 jobs，但 WP1 提供单事务 run/写接口）。

## 3. 代码上下文（已读）

- `src/vault/schema.ts`：schema v2，8 表（meta/objects/commits/events/proposals/runs/read_evidence/requests），`SCHEMA_VERSION=2`。
- `src/vault/store.ts`：`VaultDb.appendEvent/queryEvents`（limit 硬钳 5000）；`runTransaction`/`readTransaction`；`pruneHistory/pruneEvents/pruneRuns` 无保护。
- `src/vault/vault.ts`：`#insertCommit` 在事务中写 commit/head/events/proposals/request；`#materializeLocked` 在同一 home lock 内 await 写文件；`#reconcileLocked` 全库读/hash、putObject、external commit；`commit/stageProposal/approveProposalAtomic/reconcile`.
- `src/change/vault-state.ts`：`applyLegacyState` 在 home lock 里 `read(getMeta/getUsage/getArtifact)` 做 CAS，然后 `db.runTransaction` 直接 append `meta.recorded/usage.recorded/artifact.recorded/legacy.state.tx`；receipt rev 返回 headSeq（非新 revision）。
- `src/change/vault-home-reader.ts`：`revision()` = headSeq + 最近 5000 条 legacy.state.tx；`getMeta/listMeta/getUsage/#artifactProjection/#txRecord/#stateTxRecords` 全部 `queryEvents(limit:5000)`；`#pathInfo/listPaths` 每次解码 listCommits(100000) 全量 manifest；`getTx/listTx` 全量 history map。
- `src/change/vault-home.ts:140`：`revision()` 同 5000 窗口；`apply/propose/decide` 通过 `#convert` 用 `revision()` 检查 baseRevision。
- 现有测试：`tests/change/vault-home.test.ts:153` 精确断言表集合等于 `REQUIRED_TABLES`（需同步更新）；`tests/vault/events.test.ts` 断言 appendEvents 幂等/事件顺序；`vault-home-state.test.ts` 覆盖 state CAS；无 >5000 投影测试（WP0 红探针已补）。

## 4. 详细设计（目标架构 + 分片实施）

### 4.1 当前态表（schema v3）

新增表（`REQUIRED_TABLES` 同步）：

```sql
meta_state(key TEXT PRIMARY KEY, value TEXT NOT NULL);
usage_state(key TEXT NOT NULL, window TEXT NOT NULL, count INTEGER NOT NULL,
            meta TEXT, updated_tx TEXT, updated_rev INTEGER, PRIMARY KEY(key, window));
artifact_state(id TEXT PRIMARY KEY, kind TEXT NOT NULL, content_hash TEXT NOT NULL,
               created_at INTEGER NOT NULL, meta TEXT);
state_tx(seq INTEGER PRIMARY KEY, tx_id TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
         actor TEXT NOT NULL, at INTEGER NOT NULL, rev INTEGER NOT NULL,
         run_id TEXT, result TEXT NOT NULL, base_revision INTEGER NOT NULL DEFAULT 0);
tx_meta(commit_id TEXT PRIMARY KEY, meta TEXT NOT NULL);
```

- 事件 `appendEvent` 是所有状态事件的唯一写入口：在**同一 SQLite 事务**内，写完 `events` 后按 kind 更新对应当前表：
  - `meta.recorded` → `meta_state` upsert，`value:null` 删除（保留 tombstone 语义：不存在 = null）；
  - `usage.recorded` → `usage_state` upsert（JSON meta）；
  - `artifact.recorded` → `artifact_state` upsert；
  - `legacy.state.tx` → `state_tx` insert（`seq` 为 event seq，`rev` 保持写者提供；后续统一 revision 时写同一全局 rev）；
  - `legacy.tx.meta` → `tx_meta` upsert by commitId。
- 所有当前读改读当前表：`VaultHomeReader.getMeta/listMeta/getUsage/getArtifact/listArtifacts/#stateTxRecords`、`#txRecord`；`#commitMeta` 用 `tx_meta` 直接查；`revision()` = `snapshot.seq + db.countStateTx()`（先消除 5000 饱和；统一 revision 见 4.2）。
- `appendEvents`/`applyLegacyState`/任何 `appendEvent` 调用自动获得投影更新，不允许旁路直写 `events` SQL；`applyLegacyState` 的锁内 CAS 读当前表，读到 null 就是真无值。
- **Schema 升级**：`SCHEMA_VERSION=3`；`VaultDb.open` 对 userVersion 2 在写事务中创建新表并按 `events.seq ASC` 回放一次（只做升级，不做运行时回放），`user_version=3`/`schema_version=3`；只读打开旧 schema 报清晰 `schema-version` 错（需可写升级）。新库直接建全部表。
- **删除旧路径**：`VaultHomeReader`/`VaultHome` 中所有 `queryEvents({kinds:[meta/usage/artifact/state.tx/legacy.tx.meta],limit:5000})` 删除；不再在读取时重放；不保留“旧读 fallback”。

### 4.2 单一 revision 与 CAS

- 目标：引入 `meta.revision` 全局单调计数器：每次 A commit（`#insertCommit`）与 B state tx（`applyLegacyState`）在同一事务内 `newRev = revision+1`；`commits.rev`/`state_tx.rev` 持久化；所有 receipt/响应/tx 记录/listTx 排序/`beforeRev` 用同一 rev；`contentRevision` 仍只随内容 commit 增（UI 内容缓存），`revision` 随任意领域写增。
- Legacy 兼容映射：`LegacyPlan.baseRevision` 对外继续用 `home.revision()`（全局 rev）；内部 `ChangeSet.base` 仍是 commit seq 以保持 Vault 内容 CAS；转换处使用当前真实 `revision()` 校验，不假设 `2*seq`。`listTx` class A/B 返回各自持久化 rev，混合排序按 rev DESC；`state()`/receipt.rev 返回新全局 rev（修复 01 P2-1）。升级旧 schema 时按事件/提交顺序回填全局 rev（先 A commit 后 B state tx 的事件顺序需确定；如有历史不可判定，保留旧值映射但新写入使用全局计数；在实现前用 golden 测试锁定现有 `vault-home` 预期）。
- 所有 CAS 错误显式，提交重试只基于新读当前表；`#persist` 等上层 retry 不得用旧快照（WP7/8 协作）。

### 4.3 提交/物化/Outbox

- DB 提交点是唯一 accepted：将内容 DB 修改与“投影 outbox（例如 materialize:pending/paths/targetSeq）”同事务写入；`Vault.commit` 成功返回 DB commit，不在同一调用链里把物化失败反向变成“提交失败”。
- `materialize` 由 `projectOutbox()` 执行：按 pending targetSeq 幂等写文件，成功后清除/推进 `materialized_seq`；失败保留 pending + diagnostics，下一次打开/commit/显式 `flushProjection` 重试；状态可由 doctor 查看。若用户需要同步已物化，提供 `commit(...).projection: 'done'|'pending'|'failed'` typed 结果（不再抛一个已 accepted 的失败）。
- 但具体物化失败 recovery 需与文件系统/外部编辑协调：保留当前 `#materializeLocked` 的写逻辑作为 projector 实现，先将提交与投影拆开；outbox 不引入双写——当前表/commits 是唯一权威，outbox 只记录目标 seq 与重试计数。
- 删除 `commit` 内把失败反向等同于未提交的路径；测试注入物化失败后验证 accepted 状态、重试与 doctor 可观察。

### 4.4 外部同步/Reconcile 类型化

- 将 `#reconcileLocked` 重构成纯/显式 `reconcilePlan({scope,mode})`：
  - 返回 `{imported, deleted, held, issues, protected}`，每个 issue 含 path/reason/code；
  - 已跟踪 support 路径非法或超限：先分类 `held`，**不进入 delete changes**；保留/隔离原文件并报告，不允许从 manifest 消失（A-04/01 P1-4）。
  - 二进制/保护路径走显式 held/issue，不生成静默覆盖。
  - 只有 `issues` 为空才算 complete；`SyncReport`/provider/refresh 直接把真实 issues/repaired 传出（修复 P2-6/P-02/05 F09）；`Vault.syncExternal`/`home.syncExternal` 不再丢弃 busy。
- 外部导入按 `reconcilePlan` 的 changes 单事务提交（一处代码）；避免当前 `#adoptCandidates` 与 reconcile 双实现合并成一个；物化走同一 outbox。

### 4.5 读性能/保留/幂等

- `#pathInfo/listPaths`：用 `commits` 当前读或 `path_state` 表（如需要）替代每次解码 10 万 manifests；`getTx/listTx` 分页 SQL + 索引（`commits(seq)`现有，`proposals(commit_id)`/`state_tx(rev)` 索引），`listTx` 不再全量 `history(100000)`；证据/历史读在单读事务一致快照（WP3/8 协作）。
- 诊断 merge candidates O(n²) 加显式预算/默认上限（超限返回 partial/truncated，不阻塞；具体归诊断纯模块）。
- 保留 API：在 WP1 中要么删除未接线 `pruneHistory/pruneEvents/pruneRuns`；若保留，必须仅处理明确终态且不删除当前态/运行 run、事务化、写入审计。WP1 目标先删除危险未接线入口（接口如测试依赖再保留合理终态版本），不保留可删当前状态的死代码。
- requestId 幂等：所有带 requestId 的写统一存 `requests(request_id PRIMARY KEY, action, payload_hash, result)`；重放必须 action+payload hash 相同才返回原结果，否则 `REQUEST_CONFLICT`；不允许 commit/request 双写/跨操作复用（01 P3-1/A-15）；删除仅按 action 的旧伪幂等分支。
- `evidence` 持久化在 WP3 统一模型；WP1 只提供当前表/事务基础，不在此发明第二套证据。

### 4.6 分片执行顺序（依赖）

1. **Slice 1（本轮优先）**：schema v3 当前态表 + appendEvent 原子投影 + 回填升级 + `VaultHomeReader/VaultHome` 读改当前表 + `revision` 去 5000 饱和；删旧读重放；WP0 红探针 `state-projection-5000` 转绿；补 >5000/重启/升级测试。
2. **Slice 2**：单一全局 revision + CAS/receipt/listTx/Tx 混合编号修复（01 P2-1）。
3. **Slice 3**：commit/outbox/projection 分离与失败恢复（01 P2-4）、reconcile plan/held/issues/SyncReport（01 P1-4/P2-6/03 P-02/05 F09/08 A-04）。
4. **Slice 4**：性能/分页/索引/保留 API/requestId（01 P2-8/P2-9/P2-10/P2-11/P3-1、08 A-12/A-13/A-15）。每片完成都删除旧实现对应片段并追加回归测试，不叠兼容分支；全部完成后才将 WP1 标完成。

## 5. 验收（完整 WP1 完成门）

- >5000 状态写入后所有 meta/usage/artifact/state_tx/tx_meta 当前值正确；重启一致；v2 DB 升级回填一次正确；无事件窗口重放生产读路径。
- 全局 revision 严格单调、A/B 混合无碰撞/排序正确、receipt/state rev 为新值、CAS 失败显式可重试、不丢更新。
- 投影失败不伪成功且可恢复；reconcile held 不删除、issues/repaired 真实、busy 不丢；外部文件/同步/原始投影单事务。
- 性能基线（读/历史/诊断）下降；危险 prune 不再可删当前状态/运行 run；requestId 同 payload 幂等、异 payload 冲突。
- 全量默认测试 + WP0 探针全绿；净代码不膨胀（删除旧重放/重复 reconcile/prune/兼容路径）；无新层/依赖；真机验收进入 WP10。
