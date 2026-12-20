# WP8 Slice 8B 设计：JobManager 恢复孤儿 running Job 行，释放并发槽

## 读文档 / 定性

- 输入：`04 P1-04`：持久化 JobRun（VaultRunStore）进程崩溃/重启后仍为 running；JobManager 只用进程内 `#active`/timer，不调用 VaultRunService.takeoverExpired；`startJob` 容量计数 `store.list(1000).filter(running kind)` 含孤儿行，maxConcurrent=1 → 永久 JOB_UNAVAILABLE busy；`wait`/`get` 返回 running 永不 settle。
- 目标：JobManager 启动后/容量判定前/等待孤儿行时，把“store 中 running 但本 manager `#active` 无记录”的行原子恢复为 failed `JOB_INTERRUPTED {kind,reason:'orphan-running'}`（finishedAt=now），注销其 childSession 注册；随后容量统计不再计入、wait 立即返回 failed。活跃于本 manager 的 run 不回收。保持内存/DB store 接口，不改 Vault schema。

## 设计

- `jobs/manager.ts`：
  - 新增 `#recoverOrphan(runId): JobRun | null`：取 run；若 run null/status!=='running' 或 `#active.has(runId)` 返回原；否则 `if (run.childSessionId!==undefined) unregisterJobChild(run.childSessionId)`；`store.update(runId,{status:'failed',finishedAt:now,error:{code:'JOB_INTERRUPTED',params:{kind:run.kind,reason:'orphan-running'}}})`；返回更新后。
  - `startJob`：在容量计数前 `for (const run of store.list(1_000_000)) if (run.status==='running' && !this.#active.has(run.id)) this.#recoverOrphan(run.id)`；然后再统计 running（现在仅本 manager 活跃）。
  - `wait(runId)`：无 active 时取 run；若 null throw；若 status==='running' → `#recoverOrphan(runId)` 后返回最新（立即 settle 不发 hang）。
  - 可选：`list`/`get`/`isChildOfRunningRun` 读路径也按需恢复孤儿？不直接自动写；但 startJob/wait 后状态正常；`runForChildSession` 若旧 child 注册残留，可在 startJob 恢复时 unregister；测试先覆盖 startJob/wait。为彻底避免 `isChildOfRunningRun` 阻挡，构造时/首次访问也可 recover；实现 `#recoverAllOrphans()` 并在 `isChildOfRunningRun/runForChildSession/list`? 只在 startJob/wait 调用，重启后 child 检查可能仍 true 直到 start/wait。报告重点槽位；我们可在 constructor 不写 DB，因 store 可能尚未 ready? 已是 store；可在 `isChildOfRunningRun` 前调用 recover? 同步方法可。`isChildOfRunningRun`/`runForChildSession` 调用 recoverAll 再查 findRunningByChildSession；`get/list` 也可恢复? 为不改变纯读期望，只 startJob/wait/isChild/runForChild。测试覆盖 startJob + wait + child。
- 测试（新 `tests/jobs/job-recovery.test.ts`）：
  - 使用 MemoryRunStore 插入 `run_orphan` kind review.deep status running timeoutAt future/过期、childSessionId 'child-orphan'、input{}；registerJobChild('child-orphan') 模拟残留；同一 store 新建 JobManager（fake subagent available）：
    - `manager.isChildOfRunningRun('child-orphan') === false`（恢复注销）
    - `wait('run_orphan')` 立即返回 failed、error.code='JOB_INTERRUPTED'
    - `startJob('review.deep',{},startBase)` 成功返回 running（不 busy），新 run id 不同；旧 run 状态 failed。
  - 活跃 run 不被回收：同一 manager startJob 后（fake subagent 不 resolve），store 中 run 仍 running；再 start 第二（maxConcurrent1）应 busy JOB_UNAVAILABLE。
- 验收：定向+全量；budget；WP8 P1-04 关闭（平台 ctx.jobs 整合仍 WP5 剩余）。
