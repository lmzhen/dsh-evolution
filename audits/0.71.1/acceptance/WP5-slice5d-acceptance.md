# WP5 Slice 5D 验收：JobManager 激活窗口超时/取消/父取消与资源释放

- 日期：2026-12-19；设计：[WP5-slice5d-job-lifecycle.md](../design/WP5-slice5d-job-lifecycle.md)
- 状态：**Slice 5D 完成**；WP5 仍进行中（平台 ctx.jobs/lease/重启恢复/可选服务等）
- 覆盖：`07 F03`（activation window timeout/cancel/parent abort）核心；G8 的 JobManager 子片

## 修改（`src/jobs/manager.ts`）

- ActiveJob 增 `cancelReason`（cancelled/timeout/parent-aborted）。
- `startJob`：
  - timeout 计时器在 `await subagent.activate(...)` **之前**安装，覆盖激活挂起窗口；超时即 abort signal、取消已有 handle（late handle 在 activate resolve 后立即 cancel）、run 标 failed `JOB_TIMEOUT`。
  - 父 signal：预已 abort 或事件触发时设置 cancelReason + abort + 立即调用 `cancel(runId)`，挂起激活也能结束 wait。
  - activate resolve 后若 run 已非 running 或 active 已清理：不 attach result/timer/child registration，立即调用 late handle.cancel(timeout/cancelled)，返回当前终态 JobHandle。
  - activate 正常时保存 handle/注册 child/attach result；若 controller 已 aborted 立即 cancel。
  - activate reject：若 run 仍 running 清理并保留原 typed error；若已被 timeout/cancel 先终结则返回当前终态 handle，不覆盖终态。
  - `#finish`/`#cleanupActive`：即使 run 已终态也清理 active、timer、listener、child registration；resolve wait 仅一次。`cancel` 对非 running 的 active 也清理资源；取消中/激活中无 handle 也能立即把 run 置 aborted。
- 新增 `tests/jobs/job-activation-lifecycle.test.ts`：
  - hanging activation + timeoutMs=25 → signal aborted、wait 得 failed JOB_TIMEOUT、late handle 收到 cancel('timeout')、不注册 child；
  - cancel during activation → run 即 aborted，late handle 收到 cancel('cancelled')；
  - parentSignal abort during activation → run aborted、late handle cancel。

## 验证（2026-12-19）

- `job-activation-lifecycle` + `jobs.test`：**10/10 pass**。
- 全量默认测试（lab `wp5-slice5d-full.log`）：**557/557 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,632/50,000`、`src.jobs 883/1,000`、`src.maxFile 599/600`、`tests.lines 21,225/55,000`。
- 未发布、未打 tag。

## WP5 尚未完成（不隐藏）

- 平台 `ctx.jobs` / LocalJobRegistry 统一、取消/超时与平台生命周期联动、重启恢复 running rows；
- Lease/heartbeat/fencing（A-06/VaultRunService 两阶段 claim/owner 校验）；
- G11 可选服务 apply 快照/late provide、runtime 卸载顺序、Curator usage 端口等；
- WP1 Slice 2/4B 其余；WP3、WP6–WP11、S2 同 PROGRESS。
