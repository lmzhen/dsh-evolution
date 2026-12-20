# WP4 Slice 4B 验收：switch 在 migration-lock 内校验 source 未自 stage 变化

- 日期：2026-12-19；设计：[WP4-slice4b-switch-source-fingerprint.md](../design/WP4-slice4b-switch-source-fingerprint.md)
- 状态：**Slice 4B 完成**；WP4 整体仍进行中
- 覆盖：`01 P1-2`（stage 后旧 home 继续写入仍可 switch、静默漏数据）

## 修改

- `src/migrate/v1-migration.ts`：
  - 新增 `isVolatileSourcePath`（忽略 `home.lock`、`state.lock`、`.authority/home.lock` 文件/前缀）。
  - 新增 `assertSourceMatchesBackup(sourceHome, backupRoot)`：读取 stage 时写下的 `backup-manifest.json`（过滤易变锁文件），用 `filesUnder(sourceHome)` 重算当前数据文件清单并逐文件比较 bytes/sha256；新增/缺失/大小/hash 变化抛 `STALE {reason:'migration-source-changed', path}`；读错误上抛。
  - `switchV1Migration` 的 `io.withLock(lockAnchor)` 回调内、`rename(sourceHome, legacyRoot)` 前重新 `assertSourceIdle` 并 `assertSourceMatchesBackup`；失败不移动任何根、不触发 memory 恢复（此刻 memory 尚未改）。
- 测试追加到 `tests/migrate/v1-migration.test.ts`：
  - stage 后向 source home.db 插入新技能 `two` → switch 拒绝 `STALE reason=migration-source-changed`，source/staging 仍在、legacy 未创建；
  - stage 后仅新建空 `home.lock` → 不误报，switch 成功。

## 验证（2026-12-19）

- `v1-migration.test.ts`：**10/10 pass**。
- 全量默认测试（lab `wp4-slice4b-full.log`）：**551/551 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,517/50,000`、`src.migrate 1,576/2,500`、`src.maxFile 599/600`、`tests.lines 21,065/55,000`。
- 未发布、未打 tag。

## 剩余 WP4（未完成）

- `01 P1-3` / `08 A-05`：switch/rollback memoryRoot 移入锁与 try、自动回滚错误显式化/原子替换、rollback 第二步失败回滚、`assertSourceIdle` 锁读取非 ENOENT fail-closed。
- `01 P2-5`：legacy TxPlan/历史读 mode。
- `01 P2-7`：V1 历史 attrs/mode、归档历史映射保真。
- 其他未完成 WP 同 PROGRESS。
