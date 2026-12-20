# WP1 Slice 4B-1 设计：历史/路径读路径去除全量 manifest 解码与 O(C×P) 提案查找

## 读文档 / 定性

- 输入：WP1 设计 §4.5、`01-vault-change-migrate.md` P2-9（`VaultHomeReader` 历史读每次解码 10 万 commits 全量 manifest、O(C×P) 提案匹配）、`08-architecture-security-debt.md` A-12 读热点、TARGET I1/性能目标。
- 根因：
  1. `VaultHomeReader.#pathInfo()` 用 `vault.db.listCommits(100000)`（每次 `rowToCommit` 解码巨大 manifest JSON）只为了读 `changes`；`listPaths` 一次即可触发；
  2. `#txRecord()` 每个 commit 调一次 `this.#vault.listProposals().find(commitId)`，`listTx` 遍历 10 万 commit 时是 O(C×P) 全表解码 proposals；
  3. `listTx()` 使用 `vault.history(100000)` 全量 CommitRecord（含 manifest）但只使用 commit 摘要字段。
- 目标：不改外部返回语义的前提下，读取只取所需列；proposal 匹配改为一次性 map；路径历史从 compact `changes` SQL 行读取，不再解码 manifest；这是 WP1 Slice 4B 的性能子片，不涉及状态物化/outbox。

## 代码上下文

- `store.ts listCommits(limit)`：`SELECT * FROM commits ORDER BY seq DESC LIMIT ?` + `rowToCommit`（`decodeManifest`）。
- `vault.ts history(limit)` 只是 `db.listCommits(limit)`。
- `vault-home-reader.ts #pathInfo()` 遍历 `listCommits(100000)` 的 `changes`（`put/delete/move`）构造 `#revs` map；`listPaths(includeDeleted)` 也遍历 `listCommits(100000)` 的 changes；`#txRecord()` 使用 `commit.{id,intent,actor,createdAt,parentSeq,seq,summary,reason}` 且每条 `this.#vault.listProposals().find(p=>p.commitId===commit.id)`；`listTx()` 调 `vault.history(100000)`。
- 现有测试 `vault-home.test.ts`、`vault-home-history.test.ts`、`history-limits/pagination` 验证输出 shape/排序/过滤。

## 详细设计

1. `store.ts` 新增紧凑读取（不改变旧 API）：
   - `export interface CommitHeader { seq:number; id:string; parentSeq:number|null; intent:string; summary:string; reason?:string; createdAt:number; actor:Actor }`
   - `listCommitHeaders(limit=100): CommitHeader[]`：`SELECT seq,id,parent_seq,intent,summary,reason,created_at,actor FROM commits ORDER BY seq DESC LIMIT ?`（不取 manifest/changes/policy；actor JSON parse）。
   - `listCommitChanges(limit=100000): Array<{seq:number; id:string; changes:Change[]}>`：`SELECT seq,id,changes FROM commits ORDER BY seq DESC LIMIT ?`（ORDER DESC 保持原 #pathInfo 的遍历顺序/覆盖语义，避免行为漂移；不解码 manifest）。
2. `vault-home-reader.ts`：
   - `#pathInfo()` 与 `listPaths(includeDeleted)` 改用 `db.listCommitChanges`；不再调用 `listCommits`。
   - 新增缓存字段 `#proposalByCommit?: Map<string,string>`；填充用 `this.#vault.listProposals()` 一次遍历（pending? 原 `listProposals()` 返回全部状态；保持全部，取相同 find 规则：原 find 第一个匹配；map 填充只保留首个）。`#txRecord` 用它；对同一 reader 多 commit 不重复扫 proposals。
   - `listTx()` 对 class A 使用 `db.listCommitHeaders(100000)` 并传入 `#txRecord`（把 #txRecord 参数类型放宽为 `CommitRecord | CommitHeader`，需要的摘要字段一致）；B 路径不变。
3. 测试（新增 `tests/vault/commit-compact-reads.test.ts`）：
   - `listCommitHeaders` 返回与 `getCommit` 相同的 seq/id/intent/summary/reason/createdAt/actor/parentSeq，且条目不含 manifest/changes 属性；`listCommitChanges` 与 `getCommit.changes` 逐项一致、顺序 DESC 与原 listCommits 一致。
   - `VaultHomeReader` 的 `listTx({class:'A'})` / `listPaths({includeDeleted:true})` 在普通历史下输出与修复前既有测试预期一致（既有测试回归 + 新增混合 A/B/状态 tx/提案关联的 txRecord.proposalId 正确）。
   - 通过 instrument db 方法计数/替代不必要调用：可对 `vault.db.listCommits` 加 spy？为不改生产 API，可在测试中包装 `vault.db.listCommits = () => { throw ... }` 后调用 reader.listPaths/listTx，证明路径不再调用 manifest 解码旧方法（纯测试 stub，不进入生产）。
4. 验收：全量测试通过；`verify-budget` 通过；`src.total` 小幅变化记录；不改变对外 DTO。

## 剩余 WP1

- Slice 2 全局 revision；Slice 3B outbox/commit；Slice 4B 其余：`#revision`/健康图缓存、commit 后默认全量 reconcile 降频、诊断 O(n²) 预算、`evidence` 持久化（WP3）等。
