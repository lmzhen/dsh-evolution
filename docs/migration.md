# 从 1.0 home 迁移到 E2 Vault

`evolve-migrate` 把旧 1.0 home 离线转换为 E2 Vault（`state.db` + 物化树）。它是独立 CLI（`lib/migrate.js` / `lib/migrate/e2-cli.js`），不被 runtime/rows 导入；0.69 旧迁移管线和旧 `migrate home` CLI 已按 DCR-21 删除。

1.0 运行时不会读取旧 `home.db`，也不会自动搬运；直接给 E2 runtime 旧数据会被 `HOME_NOT_MIGRATED` 拒绝。迁移在旧根外备份、暂存、校验后再切换；失败保留旧根与备份用于回滚。

## 命令

```text
evolve-migrate plan     --source <evolution-1.0-dir>
evolve-migrate stage    --source <evolution-1.0-dir> --staging-root <dir> --backup-root <dir>
evolve-migrate verify   --root <vault-root> [--memory-root <memories-dir>]
evolve-migrate switch   --source <evolution-1.0-dir> --staging-root <dir> --backup-root <dir> \
  --legacy-root <dir> [--memory-root <memories-dir>] --receipt <file>
evolve-migrate rollback --receipt <file>
```

退出码：成功 `0`；失败/校验失败 `1`；用法或输入错误返回结构化 JSON 错误。成功输出 `{ok:true, command, value}`，失败输出 `{ok:false, error:{code, params}}`。

`@lmzhen/dsh-evolution/migrate` 仍导出同一实现的 `runE2Migrate`/`main`；`evolve-migrate` bin 指向 `lib/migrate.js`。包的另一导出 `./migrate-e2` 保持可用。

## 生命周期与安全检查

1. **plan**：只读读取 1.0 `home.db`、`skills/`、memories 与相关表，报告 counts/skipped/attributes 等，不建库不写入。
2. **stage**：在根外做完整备份（源 home、skills、memories）；在 `staging-root` 建立 E2 Vault 并导入当前有效内容、历史、usage/meta、pending proposal、runs 等；逐项校验后返回 headSeq、entries、backupRoot、stagingRoot 与报告。源目录保持只读。
3. **verify**：校验 E2 Vault 的 head/entries/对象完整性；带 `--memory-root` 时还校验 memory 物化。
4. **switch**：校验备份与 staging 后原子切换：把旧 source 移到 `legacy-root`，把 staging 换为 active root；memory 迁入目标 memory-root；写入 `receipt` 文件。任一步失败自动回滚。
5. **rollback --receipt**：按 receipt 恢复旧 source 与 memory，撤下切换后的 E2 根；要求先停止新宿主。

安全边界：

- 源 root 在 `stage` 前只读；staging 与 backup 不得与 source 重叠；备份含 manifest/sha，篡改或越界路径零写拒绝。
- `switch` 与 `rollback` 需要独占锁；旧宿主仍写入时失败关闭，不产生半迁移状态。
- 迁移不重放旧写、不执行旧脚本；旧 pending proposal 只在可执行且规则通过时导入，其余在报告列明。
- 失败保留 source、staging 与 backup；不要手工删除 staging 或 backup 来“修复”。

## 迁移后核对

1. `evolve-migrate verify --root <active-root>` exit 0，head/entries 与 `stage` 报告一致。
2. 启动 E2 宿主后检查 `/evolution doctor`：revision/skills/paths 与迁移报告一致，`dirty=0`。
3. 抽查旧技能、归档、marker/pin、memory、usage/feedback、pending proposal 与历史。
4. 保留 backup 与 receipt 直到确认无需回滚；确认后可按部署策略清理。

## 错误与排障

- `HOME_NOT_MIGRATED`：仍是旧 1.0 home 或迁移未完成；先跑 `evolve-migrate plan`。
- `MIGRATION_SOURCE_INVALID`：源 home 损坏、schema 不符或存在未清理 dirty 路径；按错误 params 检查源。
- `PLAN_INVALID`：输入/备份/receipt/路径校验失败；检查 source/staging/backup/receipt 与权限，零写拒绝。
- `HOME_BUSY`：source 或目标根被运行中进程/锁占用；停止相关进程后重试。
- `MIGRATION_STAGING_INVALID`：staging/backup 校验失败；保留现场并按错误 params 修复，不要手工改 staging。

错误码完整列表见 [errors.md](errors.md)。

## 已删除的旧路径（DCR-21）

旧 `dsh-evolution migrate home/verify/rollback/purge-legacy` 与 0.69 `legacy-*` 源适配器、旧 `home.db` 直写管线及对应测试已删除。0.69 旧 home 不再由本版本迁移；需要 0.69 数据的用户先使用旧版本迁移器或保留旧 home。
