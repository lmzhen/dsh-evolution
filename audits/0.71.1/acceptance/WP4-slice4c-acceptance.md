# WP4 Slice 4C 验收：switch/rollback 统一临界区、memory 临时目录交换、显式回滚错误

- 日期：2026-12-19；设计：[WP4-slice4c-switch-lock-memory.md](../design/WP4-slice4c-switch-lock-memory.md)
- 状态：**Slice 4C 完成**；WP4 仍剩 P2-5/P2-7（及可能的 rollback 故障注入补充测试）
- 覆盖：`01 P1-3`、`08 A-05`（memory 锁/回滚边界、回滚错误显式化、rollback 原子恢复）

## 修改（`src/migrate/v1-migration.ts`）

- `assertSourceIdle`：锁文件读取仅 `ENOENT` 视为无锁；其他 unreadable → 作为 active `lock:...:unreadable` 阻挡（不再 catch 后忽略）。
- 新增 `attemptRollback` / `rollbackFailed`：回滚步骤逐步记录错误，失败抛 `MIGRATION_ROLLBACK_FAILED {cause, errors, manualSteps}`，不再 `.catch(()=>{})` 吞回滚错误。
- `switchV1Migration`：
  - 锁外只保留纯 `assertDisjoint` + `mkdir backupRoot`；所有存在性/idle/backup/staging/source-fingerprint 检查全部移入 `io.withLock(migration-lock)` 内重新执行。
  - memoryRoot 备份、manifest、staging 准备全部移入锁 + try：
    - 先复制 live memoryRoot → `backupRoot/memories`（若原存在）；写 `memory-manifest.json`；
    - 将 live memoryRoot 复制到 `memoryRoot.migration-next-*`，再把 `staging/memory` overlay 到该临时目录；live memoryRoot 在 root 交换前不被写入；
    - root swap 后将 `next` 与 live memoryRoot 原子 rename 交换（旧目录保留为 `.migration-prev-*` 直到验证/receipt 成功；随后清临时目录，backupRoot 仍保留）。
  - catch 在锁内逆序回滚：memory（new target→next，previous→target / 或恢复 movedOld）、新根→stagingRoot、legacyRoot→sourceHome；每一步失败记录，任何失败抛 `MIGRATION_ROLLBACK_FAILED`；全部成功重新抛原错误。
- `rollbackV1Switch`：
  - 锁内重新检查 roots 状态（source/legacy 存在、staging 不存在）；
  - 若 `memoryBackup` 存在，先复制备份到 `memoryRoot.migration-rollback-*` 临时目录；然后 sourceHome→stagingRoot，legacyRoot→sourceHome；第二步失败自动把 stagingRoot→sourceHome 恢复新根并显式抛 `MIGRATION_ROLLBACK_FAILED`；
  - memory 用临时目录 + rename 交换恢复（旧 current 留为 prev 临时目录，成功后清理）；无 memoryBackup 时移除 memoryRoot；失败步骤记录并显式抛错。

## 测试（`tests/migrate/v1-migration.test.ts`）

- 既有 10 迁移测试全部通过（含成功 switch+rollback、switch verify 失败自动恢复 root、tampered memory backup/receipt fail-closed、source changed/fingerprint、volatile lock）。
- 新增：`switch failure while preparing memory overlay leaves live memory and roots untouched`：live memoryRoot `zzz.txt` 目录与 staging `zzz.txt` 文件冲突，overlay 到临时目录失败 → 旧 memoryRoot 的 `MEMORY.md`/`zzz.txt/child` 完整保留，source/staging 仍在，legacy 未创建。
- `v1-migration.test.ts` **11/11 pass**；全量 `552/552 pass，0 fail，0 skipped`（lab `wp4-slice4c-full.log`）。
- `verify-budget` verdict 0：`src.total 40,592/50,000`、`src.migrate 1,651/2,500`、`src.maxFile 599/600`、`tests.lines 21,086/55,000`；未发布。

## 剩余 WP4

- `01 P2-5`：legacy TxPlan/历史读 mode。
- `01 P2-7`：V1 历史重建 attrs/mode、多归档历史映射（按新 archiveId）。
- 其它未完成 WP 见 PROGRESS。
