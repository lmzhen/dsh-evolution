# WP5 F13 验收：删除退役 platform/lock.ts 及其自维持测试；runtime refresh 钩子 no-op 清理

- 日期：2026-12-20；状态：**F13 完成**
- 依据：src 中无任何生产文件导入 `createPlatformLockPort`/`lockPathFor`，只有 tests/platform/lock.test.ts 自身引用；实际写锁经 `createNodeVaultIo().withLock`（平台 atomic-write withFileLock）。runtime refreshSkills 调 `ctx.get('evolutionSkills'/'evolutionSearch')` 的 refresh/invalidate 恒不存在（no-op），并 emit 无监听事件 `evolution/skills-refresh`。
- 修改：
  - 删除 `src/platform/lock.ts`（81 行退役平台锁适配器）
  - 删除 `tests/platform/lock.test.ts`（89 行只维持死代码的测试）
  - `src/rows/runtime.ts` refreshSkills：删除对 evolutionSearch/evolutionSkills refresh/invalidate 的 no-op 探测与 emit `evolution/skills-refresh`；保留 home.syncExternal 真实同步 + busy 透传返回；注释说明外部变更经 home revision/commit subscription 传播
  - 保留 `src/kernel/lock.ts` 中的 LockPort/LockContentionError 类型（skill-provider.test 仍引用 LockPort 契约）
- 验证：全量（lab `wp5-f13-dead-lock-cleanup-full.log`）**588/588 pass**（移除3个死锁测试后总数 591→588，其余全绿）；budget verdict 0（src.platform 3,901/4,000、src.rows 1,492/1,500、src.total 41,120/50,000、src.maxFile 598/600、tests.lines 21,952/55,000）。
