# WP1 Slice 4B-5 设计：`VaultHomeReader.listTx` A 类行的批量 JOIN 读（消除 N+1）

## 读文档 / 现状核对

- 输入：WP1 设计 §4.5（`listTx` 不再全量 `history(100000)`、批量预取 proposal/meta 映射、限制/分页），`01-vault-change-migrate.md` P2-9（建议 `listTx` 一次批量加载 proposal/meta 映射，避免 N+1），`08-architecture-security-debt.md` A-12；4B-1 设计/验收与本轮 4B-3/4B-4 验收的残余项。
- 现行代码（核对于 2026-12-20）：
  - `VaultHomeReader.#txRecord(commit)` 对每条 commit 调 `db.getTxMeta(commit.id)` 和 `db.getCommitGlobalRev(commit.parentSeq)`；`listTx` 先 `db.listCommitHeaders(Number.MAX_SAFE_INTEGER)` 再对每条 A commit 映射 `#txRecord`。4B-1 后 `rev` 已来自 header，但 `tx_meta`（runId/undoOf）与父 `global_rev`（baseRevision）仍是每行一次点查 → **2×A 行 N+1 查询**，且每次 `home.read` 新建 reader 不享受任何跨读缓存。
  - 实测（`D:/dsh/_lab/wp1-4b/bench-listtx-before.mjs`，`reconcileOnCommit:false`，`home.read(r=>r.listTx({class:'A',limit:100000}))`，包装 `vault.db.db.prepare` 计数）：A=3 → **9** 条 SQL/调用（均值 0.39ms）；A=40 → **83** 条（1.08ms）；A=120 → **243** 条（2.52ms），即固定 3 + 2×A。
  - `store.ts` 的 `tx_meta(commit_id TEXT PRIMARY KEY, meta TEXT NOT NULL)` / `commits(seq PK, parent_seq, global_rev UNIQUE)` 已有主键/唯一索引，可按 commit_id 与 parent_seq 直接 LEFT JOIN；无需 schema 改动。`store.ts` 的 run helpers（`updateRun`/`interruptRunIfExpired` 等）是另一审查线，本片只改 `CommitHeader`/`listCommitHeaders` 读方法区，**不动任何 run/revision allocation 代码**；`revision.ts` 完全不改。

## 设计

1. `vault/store.ts`：
   - `CommitHeader` 增加：
     - `readonly baseRevision: number`：父 commit 的 `global_rev`；根 commit（`parent_seq IS NULL`）为 0。
     - `readonly legacyMeta: Record<string, unknown> | null`：该 commit 的 `tx_meta.meta` 解析结果（无行 → null）。
   - `listCommitHeaders(limit)` 单条 SQL：
     ```sql
     SELECT c.seq, c.global_rev, c.id, c.parent_seq, c.intent, c.summary, c.reason, c.created_at, c.actor,
            p.global_rev AS parent_rev, m.meta AS tx_meta
       FROM commits c
       LEFT JOIN commits p ON p.seq = c.parent_seq
       LEFT JOIN tx_meta m ON m.commit_id = c.id
      ORDER BY c.seq DESC LIMIT ?
     ```
     保持原 `ORDER BY c.seq DESC LIMIT ?`、字段映射与 `reason` 可选语义。父缺失/父 `global_rev` 非正整数时继续抛 `EvolutionError('VAULT_CORRUPT',{reason:'commit-global-rev',seq:parentSeq})`（与原 `getCommitGlobalRev(parentSeq)` 一致，fail-closed 不静默 0）。`tx_meta` 解析用现有 `parseJson(..., {})`，`meta` 为 NULL 时才返回 null（列 NOT NULL，语义等同 `getTxMeta`）。
   - 不删除/不改 `getTxMeta`、`getCommitGlobalRev`、`getCommitById`；`getTx`/校验等非批量路径照旧。
2. `change/vault-home-reader.ts`：
   - `#txRecord(commit: CommitRecord | CommitHeader)`：对 header 直接用批量结果：
     - `legacy = 'legacyMeta' in commit ? commit.legacyMeta : db.getTxMeta(commit.id)`
     - `rev = 'rev' in commit ? commit.rev : db.getCommitGlobalRev(commit.seq)`（保持）
     - `baseRevision = 'baseRevision' in commit ? commit.baseRevision : commit.parentSeq === null ? 0 : db.getCommitGlobalRev(commit.parentSeq)`
   - `listTx` 流程不变：仍 `listCommitHeaders(Number.MAX_SAFE_INTEGER)` 取全部 A（保留 `limit`/`kind`/`runId`/`beforeRev`/混合 A/B 排序与截断原语义），`#proposalByCommit` 仍每 reader 只建一次；仅消除每行两次 SQL 点查。`getTx` 走 CommitRecord 分支继续兼容。DTO 字段、顺序、过滤行为零变化。
3. 验收关注：
   - 查询数不再随 A 行数增长：小/大两个 vault 的 `home.read(r=>r.listTx({class:'A',limit:100000}))` 的 `db.prepare` 次数相等；`getTxMeta`/`getCommitGlobalRev` 调用次数为 0（旧实现分别 A 次）。`listCommitHeaders` 单条 JOIN、proposal map 与 state_tx 各一条，总数为常数。
   - DTO parity：A 行与 `getTx(txId)`（CommitRecord 点查路径）逐字段 deepEqual；tx_meta 的 `runId`/`undoOf` 生效；`baseRevision`=父 global_rev；混合 A/B 的 rev 排序、`beforeRev`、`kind`、`runId`、`class`、`limit` 与既有 global-revision/vault-home 期望一致；`getCommitGlobalRev` 父缺失/非法仍失败。

## 测试

新增 `tests/vault/listtx-batch-read.test.ts`：
1. `listCommitHeaders` JOIN 字段与 `db.getTxMeta(id)` / 根 0 / `db.getCommitGlobalRev(parentSeq)` 一致。
2. 构造交替 A/B/A/B/A（A 带 `legacy.tx.meta` runId/undoOf/reason），断言 `listTx()` 全量 DTO 逐项、顺序、`baseRevision`、runId/undoOf；每条 A 行与 `getTx(txId)` deepEqual；`class/kind/runId/beforeRev/limit` 过滤组合与旧期望一致。
3. SQL 计数回归：小（2 A）/大（24+ A）vault 各执行一次 `home.read(r=>r.listTx({class:'A',limit:100000}))`，`db.prepare` 调用数相等；`getTxMeta` 与 `getCommitGlobalRev` spy 计数为 0；同时验证结果行数正确。
4. 回归 `commit-compact-reads`、`global-revision`、`vault-home`、`vault-home-history`、`history-limits`、`history-pagination-security` 等。

## 验收

- 定向+相关测试全绿；全量测试/tsc/build 可行则跑；`verify-budget.mjs --json` exit0 violations=[]；基准 before/after 记录（prepares 与耗时）。不改 PROGRESS/docs（除本设计与本片 acceptance），不发布/tag/push。
