# WP1 Slice 4B-1 验收：历史/路径读路径去除全量 manifest 解码与 O(C×P) 提案匹配

- 日期：2026-12-19；设计：[WP1-slice4b-read-paths.md](../design/WP1-slice4b-read-paths.md)
- 状态：**Slice 4B-1 完成**；WP1 仍未完成（Slice 2、3B、4B 其余项待）
- 覆盖：`01 P2-9` / `08 A-12` 的主要读热点（路径/历史视图部分）

## 修改

- `src/vault/store.ts` 新增紧凑读取：
  - `CommitHeader` 类型 + `listCommitHeaders(limit)`：只取 history/tx 视图需要的列，不解码 manifest/changes；
  - `listCommitChanges(limit)`：只取 seq/id/changes，不解码 manifest；保持 `ORDER BY seq DESC` 与原遍历/覆盖顺序一致。
- `src/change/vault-home-reader.ts`：
  - `#pathInfo()`、`listPaths({includeDeleted:true})` 改用 `db.listCommitChanges`，不再调用 `listCommits`（不解析巨大 manifest）；
  - `listTx` 的 A 类改走 `db.listCommitHeaders`，不再调 `vault.history(100000)`；
  - `#proposalByCommit` 一次性 map（首个匹配规则与原 `find` 一致），消除每个 commit 全量 `listProposals()` 的 O(C×P) 扫描。
  - 对外返回字段/排序/过滤语义保持（既有 history/undo/limits/pagination 测试通过）。
- 新增 `tests/vault/commit-compact-reads.test.ts`：compact 读取与完整 commit 的摘要/变更一致；stub 使 `db.listCommits` / `vault.history` 抛错后，`listTx({class:'A'})` 与 `listPaths({includeDeleted:true})` 仍正常返回，证明读路径不再经过 manifest 解码旧入口。

## 验证

- 定向：`commit-compact-reads` + `vault-home` + `vault-home-history` + `history-limits` + `history-pagination-security`：**13/13 pass**。
- 全量默认测试（lab `wp1-slice4b1-full.log`）：**539/539 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,444/50,000`、`src.vault 1,681/2,600`、`src.change 2,352/5,000`、`src.maxFile 598/600`、`tests.lines 20,848/55,000`。
- 未发布、未打 tag。

## 仍未完成（不隐藏）

- WP1 Slice 2：单一全局 revision（01 P2-1）。
- WP1 Slice 3B：commit/outbox 物化失败恢复（01 P2-4）。
- WP1 Slice 4B 其余：每次 commit 默认全量 reconcile（01 P2-10）、诊断 O(n²) 预算（01 P2-11）、证据/历史进一步优化。
- WP3–WP11、S2 全部待执行。
