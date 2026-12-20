# WP1 Slice 4B-2 验收：commit 只 reconcile 受影响路径

- 日期：2026-12-19；设计：[WP1-slice4b2-targeted-reconcile.md](../design/WP1-slice4b2-targeted-reconcile.md)
- 状态：**Slice 4B-2 完成**；WP1 仍未完成（Slice 2、3B、4B 其余待）
- 覆盖：`01 P2-10` 的“每次 commit 默认全量 reconcile”主要部分

## 修改

- 新增纯函数 `src/vault/reconcile-scope.ts` `changedPaths(changes)`：put/delete → path，move → from+to（去重）；不新增状态/配置。
- `src/vault/vault.ts`：
  - `commit`、`stageProposal` 使用 `changedPaths(changeSet.changes)` 作为 `#reconcileLocked` 的 scope；
  - `approveProposalAtomic` 先取 proposal，再按 `changedPaths(proposal.changes)` 做受影响路径 reconcile（保持先查存在、再校验状态的语义）；
  - `#reconcileLocked` 将 scope 直接传给 `readReconcileDisk`，不再要求 `mode==='fast'` 才启用范围过滤；显式 `reconcile()`/`syncExternal()` 仍可全量或指定 paths，backup 保留全量 reconcile。
- 新增 `tests/vault/targeted-reconcile-scope.test.ts`：changedPaths 覆盖全部 op；两个技能已提交后仅更新 alpha，使用真实 io.readFile 记录证明提交过程不读取 unrelated `skills/other/SKILL.md`，other manifest 不变。

## 验证（2026-12-19）

- 定向：`targeted-reconcile-scope` + reconcile-sync-report + vault-home-sync + locking：**11/11 pass**。
- 全量默认测试（lab `wp1-slice4b2-full.log`）：**541/541 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,455/50,000`、`src.vault 1,692/2,600`、`src.maxFile 599/600`、`tests.lines 20,876/55,000`。
- 未发布、未打 tag。

## 剩余（WP1 未完成）

- Slice 2：单一全局 revision（01 P2-1）。
- Slice 3B：commit/outbox 物化失败恢复（01 P2-4）。
- Slice 4B 其余：诊断 O(n²) 预算（01 P2-11）、其它读/历史性能与缓存；WP3 证据持久化/资源身份等。
- WP3–WP11、S2 全部待执行。
