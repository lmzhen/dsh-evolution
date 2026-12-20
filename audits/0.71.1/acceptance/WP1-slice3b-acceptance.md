# WP1 Slice 3B 验收：提交权威与投影失败 pending/可重试

- 日期：2026-12-19；设计：[WP1-slice3b-projection-pending.md](../design/WP1-slice3b-projection-pending.md)
- 状态：**Slice 3B 完成**；WP1 尚未整体完成（剩余 Slice 2 全局 revision、Slice 4B 其余）
- 覆盖：`01 P2-4`（commit 先提交 DB 再物化失败却报错/重试 STALE）

## 修改

- `src/vault/store.ts`：`CommitResult` 增可选 `projection?: 'done'|'pending'`、`projectionError?: string`。
- 新增 `src/vault/projecting.ts`：`projectAfterCommit(db, materialize, base)`：
  - 成功物化 → `projection:'done'` + 返回 externalCommit；
  - 物化失败 → `db.setMeta('projection_error', message)` 并返回已 accepted 的 commit（`projection:'pending'`、`projectionError`），**不抛出、不撤销 DB 提交**。
- `src/vault/vault.ts`：`commit` 与 `approveProposalAtomic` 改用 `projectAfterCommit`；`#materializeLocked` 成功推进 materializedSeq 时清除 `projection_error`。`importHistory` 保留迁移必须物化成功的语义。
- 现有 `materialized_seq` 作为投影待办游标，下一次 `commit`/`reconcile()`/打开自动 reconcile 会先补物化；未新增重复队列/双写。
- 新增 `tests/vault/projection-pending.test.ts`：注入 `io.writeFileAtomic` 一次失败 → commit resolve、commit 记录存在/head 已推进、`projection:'pending'` + error + materializedSeq 落后；`vault.reconcile()` 自动补物化、磁盘为权威内容、错误清空；随后 base=1 新提交成功且 projection done。

## 验证（2026-12-19）

- 定向：`projection-pending` + `targeted-reconcile-scope` + `request-idempotency`：**6/6 pass**。
- 全量默认测试（lab `wp1-slice3b-full.log`）：**542/542 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,475/50,000`、`src.vault 1,712/2,600`、`src.maxFile 599/600`、`tests.lines 20,916/55,000`。
- 未发布、未打 tag。

## 剩余（WP1 未完成）

- **Slice 2**：统一全局单调 revision（01 P2-1）。
- **Slice 4B 其余**：诊断 merge candidates O(n²) 预算（01 P2-11）、其它读性能/缓存；WP3 证据模型等。
- WP3–WP11、S2 全部待执行。
