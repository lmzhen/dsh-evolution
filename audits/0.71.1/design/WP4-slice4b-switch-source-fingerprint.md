# WP4 Slice 4B 设计：switch 在 migration-lock 内校验 source 未自 stage 变化

## 读文档 / 定性

- 输入：`01 P1-2`（`switch` 只 `assertSourceIdle` + 校验 backup/staging，不比较当前 sourceHome 与备份清单；stage 后继续写旧 home 仍可 switch，静默丢失更新）；WP4 设计剩余 P1-2；`docs/migration.md`/security-and-operations 承诺失败自动回滚/不移动根。
- 根因：`stageV1Migration` 已把 sourceHome 完整复制到 `backupRoot/evolution` 并写 `backup-manifest.json`（逐文件 bytes/sha256），但 `switchV1Migration` 从不拿它比对当前 sourceHome；只在入口检查 idle（不反映内容），且比对必须在 `migration-lock` 临界区内、rename 前。
- 目标（本轮只做 P1-2）：在现有 `io.withLock(lockAnchor)` 回调内、`rename(sourceHome, legacyRoot)` 之前，重新 `assertSourceIdle` 并比较当前 sourceHome 的数据文件与 backup manifest；变化/新增/删除（忽略易变锁文件）→ typed `STALE {reason:'migration-source-changed', path}`，不移动任何根。P1-3/A-05 的锁内 memory 备份/回滚/错误显式化仍留下一片。

## 设计

- 新增 helper `isVolatileSourcePath(rel)`：忽略 `home.lock`、`state.lock`、`.authority/home.lock`（文件本身及前缀子项），避免旧宿主正常加解锁被误报内容变化。
- `assertSourceMatchesBackup(sourceHome, backupRoot)`：读取已由 `verifyBackupManifest` 验证过的 `backupRoot/backup-manifest.json`；过滤 volatile 后形成 expected `path→{bytes,sha256}`；用 `filesUnder(sourceHome)` 过滤 volatile 得 actual；数量/缺文件/大小/hash 任一不同抛 `EvolutionError('STALE',{reason:'migration-source-changed',path})`（无变化返回）。源文件读取错误按错误上抛（不吞）。
- `switchV1Migration`：现有锁外预检/备份/复制暂不改（P1-3 下一片）；在 `io.withLock` 回调开头、`rename(sourceHome, legacyRoot)` 之前加 `await assertSourceIdle(options.sourceHome); await assertSourceMatchesBackup(options.sourceHome, options.backupRoot)`；失败直接 throw 离开锁，不触发外层 memory 回滚（memory 此时未动），不改 source/staging/legacy。保留原 verifyBackupManifest/verifyV1Vault 预检；因为 source 比较在锁内且 rename 紧随其后，缩小 TOCTOU。
- 测试（追加 `tests/migrate/v1-migration.test.ts`）：
  - 用 `oldHome()` 创建 source；`stageV1Migration`；向旧 `home.db` 插入新 skill `skills/two/SKILL.md`（及 content 行）；`switchV1Migration` 必须 reject `STALE` 且 `params.reason='migration-source-changed'`；断言 sourceHome 仍存在且原 home.db 仍可读/含新 skill，stagingRoot 仍存在，legacyRoot 不存在，backupRoot 保留。
  - 另一 case：source 内容未变但 touch/创建/删除 volatile `home.lock`（或 state.lock）文件不应误报，switch 成功（若 lock file 残留于备份中，expected 过滤掉；actual 过滤掉；若 backup manifest 无 lock file，也无影响）。
  - 现有迁移成功/失败测试回归。

## 验收

全量测试通过；budget；PROGRESS WP4 剩余 P1-3/A-05/P2-5/P2-7；未发布。
