# WP4 Slice 4C 设计：switch/rollback 全临界区、memory 原子交换与显式回滚错误

## 读文档 / 定性

- 输入：`01 P1-3`、`08 A-05`（switch 的预检/memory 备份复制在 migration-lock 与 try 之外；失败/并发留下旧 home+新 memory 或回退已成功切换的 memory；回滚 rename 的 `.catch(()=>{})` 被吞，rollbackV1Switch 第二步失败不回退；assertSourceIdle 锁读取非 ENOENT 被当不存在）。TARGET I2/I5/I8。
- 目标：所有“检查 + memory 准备 + root rename + 验证 + receipt”在同一个 migration-lock 内、同一 try/catch；memory 先复制到同父临时目录再 overlay staging memory，不直接改 live；root/memory 回滚错误不再吞，失败自动回滚，回滚失败抛 `MIGRATION_ROLLBACK_FAILED {attempted, causes, manualSteps}`；rollbackV1Switch 锁内再校验、rename 第二步失败自动恢复新根，memory 用临时目录从备份恢复；`assertSourceIdle` 锁读取除 ENOENT 外 fail-closed。

## 设计

1. `assertSourceIdle` 锁读取：改用 `readFile` catch 仅 `code==='ENOENT'` 继续；其他错误（无权限/unreadable）→ `EvolutionError('MIGRATION_SOURCE_INVALID',{reason:'source-busy-unreadable',path:rel})` 或 HOME_BUSY；空文件/非数字/0 pid 目前视为无锁（新解析：若 raw trim 非空但 pid 非正/非整数 → fail closed HOME_BUSY reason lock-unparseable? 后台报告提到；至少 ENOENT-only）。
2. `switchV1Migration`：
   - 锁外只做纯 `assertDisjoint`、`mkdir backupRoot`；锁内重新做 source/staging/legacy/memory 路径存在与冲突检查、`assertSourceIdle`、`verifyBackupManifest`、`verifyV1Vault`、`assertSourceMatchesBackup`。
   - `memoryRoot` 定义时在锁内 try：
     - 若 live memoryRoot 存在：复制到 `backupRoot/memories`（不存在时），写 `memory-manifest.json`；记 `memoryBackup`。
     - 准备 `next = memoryRoot + '.migration-next-<nonce>'`：复制 live memoryRoot（若存在）到 next（保留旧文件语义），再把 `stagingRoot/memory`（若存在）overlay 到 next；准备失败删除 next 并抛，live 未改。
     - root 交换（source→legacy，staging→source）后：`previous = memoryRoot + '.migration-prev-<nonce>'`；若 live 存在 `rename(memoryRoot, previous)`，再 `rename(next, memoryRoot)`；成功后 verify、写 receipt；成功末尾 best-effort 清理 previous（备份已在 backupRoot）。
   - catch（在锁内）：按 memory→new root→legacy 逆序回滚：
     - memory：若 swapped：把新 target rename 回 next（或 rm），若曾有原 memory 将 previous rename 回 target；若 movedOld 未 swapped：previous→target；记录每步失败。
     - root：若 sourceHome 存在（新根）rename 回 stagingRoot；若 legacyRoot 存在 rename 回 sourceHome；不吞错误，记录。
     - 清理临时 next/previous 仅在不影响旧数据时；任何回滚错误 → throw `EvolutionError('MIGRATION_ROLLBACK_FAILED',{cause,attempted,errors,manualSteps})`；全部成功则重新抛原错误。
   - 原有锁外 memory 代码和 try/catch 删除。
3. `rollbackV1Switch`：
   - 所有前置检查（paths、receipt、manifests、source idle、source/legacy/staging 存在/不存在）在锁内重做（纯 assertDisjoint/receipt解析可先做）；锁内先准备 memory 恢复临时目录：若 receipt.memoryBackup 存在 cp 到 `memoryRoot.migration-rollback-*` 并写/验？备份 manifest 已验证；若没备份但有 memoryRoot（原始不存在）计划移除 target。
   - rename sourceHome→stagingRoot；若失败 throw；rename legacyRoot→sourceHome；失败则尝试 rename stagingRoot→sourceHome（恢复新根）并抛 `MIGRATION_ROLLBACK_FAILED`；成功则 memory 交换（用临时目录 rename 替换；失败按 restore previous 恢复）；错误显式。
   - 成功后清理临时目录。
4. 测试追加 `tests/migrate/v1-migration.test.ts`：
   - 内存 partial failure：构造 memoryRoot 中已有 `MEMORY.md='old user memory'` 与同名文件冲突目录场景（staging memory 有文件 `zzz.txt`，live 有同名目录 `zzz.txt/child`）：switch 必须失败且 live memoryRoot/MEMORY.md 仍为 old（不半覆盖）。实现 cp overlay to next 冲突发生在 next，live untouched；catch 删 next，旧 root 未动。
   - 锁内 source 变更（已有 P1-2 测试仍通过）、成功 switch+rollback memory 恢复现有测试。
   - `rollbackV1Switch` 第二步 rename 失败注入? Node fs rename hard to monkeypatch; skip maybe test source/staging restored? Could add unit for assertSourceIdle unreadable lock not easy on Windows; document.
5. 验收：全量测试；budget；未发布。

## 剩余 WP4

P2-5 mode；P2-7 历史 attrs/mode/归档映射。
