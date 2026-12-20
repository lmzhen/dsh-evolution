# WP1 Slice 3A 验收：reconcile held 不删除 + 真实 SyncReport issues/repaired

- 日期：2026-12-19；设计：[WP1-slice3-reconcile.md](../design/WP1-slice3-reconcile.md)
- 状态：**Slice 3A 完成**；WP1 仍未完成（Slice 2 全局 revision、Slice 3B commit/outbox、Slice 4B 性能/分页仍待）
- 覆盖：`01 P1-4`、`01 P2-6`、`03 P-02`、`05 F09`、`08 A-04`（G3 reconcile/SyncReport 组）

## 代码修改

- `src/vault/disk.ts`
  - 新增 `ReconcileIssue`/`ReconcileReport`/`ReconcileDiskScan` 类型；`readReconcileDisk` 返回 `{disk,issues,repaired}`。
  - tracked 目录/非 file 替换、超限文件、非法 support 路径：先 `holdDiskPath` 保留外部文件到 held，再把 head 权威 blob 写回并加入 `disk` map（不再让 #reconcileLocked 误生成 delete）；记录 `held-replaced`/`held-oversize`/`held-invalid-support`，恢复路径列入 `repaired`。
  - untracked 异常文件继续隔离到 held，记录 `untracked-*` issue；不污染 tracked manifest。
- `src/vault/vault.ts`
  - `reconcile()` 返回 Promise<ReconcileReport>；`#reconcileLocked` 汇总 disk scan issues/repaired 与 protectedChanged 的 `protected-external-change` issue/repaired；对外导出 `ReconcileReport/ReconcileIssue`；调用方忽略返回值兼容。
- `src/change/vault-home.ts`
  - `syncExternal` 使用真实 `report.repaired` / `report.issues`，删除硬编码空数组；imported/deleted/skipped/busy/rev 行为保留。
- 测试：新增 `tests/change/reconcile-sync-report.test.ts`（3 tests）
  1. 已跟踪 SKILL.md 外部超 1MiB：held + 恢复权威内容，不删技能，issues 含 oversize/repaired/heldPaths；
  2. 受保护（bundled）外部改写：issues=`protected-external-change`、repaired 含 path、权威内容恢复；
  3. 普通外部编辑：仍 imported 且 issues/repaired 空。

## 验证（2026-12-19）

- 定向：`reconcile-sync-report.test.ts` + `vault-home-sync.test.ts` + `locking.test.ts` + requestId 测试全部通过。
- 全量默认测试（lab `wp1-slice3a-final-full.log`）：**538/538 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,415/50,000`、`src.vault 1,659/2,600`、`src.maxFile 598/600`、`tests.lines 20,810/55,000`。
- 为过文件预算将 requestId 幂等 helper 提取到新 `src/vault/request-ledger.ts`（vault.ts 从超 600 回到 598，属结构性拆分，不是压缩/放宽门禁）。
- 未发布、未打 tag。

## 新信息/记录

- 审计报告 P-02 文案举了 “pinned/bundled”；实际 `isProtectedEntry` 只包含 bundled/hubInstalled（`isProtected` 另加 protectedName），**pinned 不在 reconcile 的保护判定内**。本轮测试以实际受保护标记 `bundled:true` 验证，不伪造 pinned 已保护。pinned 外部编辑隔离是否纳入保护属于新语义需求，已在此记录，不偷偷扩权；若要纳入需在 WP1/后续安全决策中明确修订并同步文档/测试。

## 剩余未完成

- WP1 Slice 2：单一全局 revision（01 P2-1）。
- WP1 Slice 3B：commit/outbox 物化失败恢复（01 P2-4）。
- WP1 Slice 4B：读/历史性能分页（01 P2-9/P2-10/P2-11、08 A-12）。
- WP3–WP11、S2 未完成。
