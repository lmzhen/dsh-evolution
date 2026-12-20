# WP8 Slice 8B 验收：JobManager 恢复孤儿 running Job、释放并发槽

- 日期：2026-12-19；设计：[WP8-slice8b-job-recovery.md](../design/WP8-slice8b-job-recovery.md)
- 状态：**Slice 8B 完成**；WP8 仍进行中
- 覆盖：`04 P1-04`

## 修改（`src/jobs/manager.ts`）

- 新增 `#recoverAllOrphans` / `#recoverOrphan`：
  - 扫描 store 中 running 但本 manager `#active` 无记录的孤儿行
  - 注销其 `childSessionId` 的 job-child 注册
  - 更新为 `status:'failed'`, `finishedAt: now`, `error:{code:'JOB_INTERRUPTED', params:{kind,reason:'orphan-running'}}`
  - 本 manager 活跃 run 不回收
- `startJob`：容量计数前先 `#recoverAllOrphans()`，重启遗留行不再占 maxConcurrent 槽
- `wait(runId)`：无 active 且 store 仍 running 时调用 `#recoverOrphan` 并返回 failed（不会永久 hang）
- `isChildOfRunningRun` / `runForChildSession`：查询前恢复孤儿并注销 child

## 测试

新增 `tests/jobs/job-recovery.test.ts`：

1. store 预置 running `run_orphan` + `childSessionId='child-orphan'` + `registerJobChild`；新 JobManager：
   - `isChildOfRunningRun('child-orphan') === false`、`isJobChildSession === false`
   - `wait('run_orphan')` 立即 failed、`error.code='JOB_INTERRUPTED'`、`reason='orphan-running'`
   - `startJob('review.deep',...)` 成功 running、runId 不同；旧 run 为 failed
2. 同 manager 活跃 run 保持 running，不误回收；再次同 kind startJob 仍按 maxConcurrent 返回 `JOB_UNAVAILABLE busy`；随后 cancel 清理。

## 验证（2026-12-19）

- 定向：job-recovery + jobs + job-activation-lifecycle：**12/12 pass**
- 全量默认测试：**566/566 pass，0 fail，0 skipped**（lab `wp8-slice8b-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,778/50,000`、`src.jobs 897/1,000`、`src.maxFile 599/600`、`tests.lines 21,455/55,000`
- 未发布、未打 tag

## 遗留 / 未覆盖

- 本片基于 JobManager 的 RunStore 语义恢复孤儿行；Vault DB 行更新与 Job 并发 reserve 的跨进程原子锁（VaultRunService 整合）仍属 WP5 G8 平台整合剩余。
- 其他 WP8 项：P1-05 操作员守卫、P2-06..P2-13 等。
- 其他 WP 未完成项见 PROGRESS。
