# WP5 Slice 5D 设计：JobManager 激活窗口超时/取消/父取消与资源释放

## 读文档 / 定性

- 输入：WP5（G8 Job/Run/Lease）、`07 F03`：JobManager timeout 从 activate resolve 后才开始；activate 挂起永不超时；activate 期间 cancel 标记 aborted 后，resolve 的 handle 不会被 cancel，仍运行至超时；父取消未覆盖（controller.abort 后 activate 若忽略 signal 仍挂起/不清理）；`04` Jobs 与 `07` 测试债。
- 根因：`startJob` 把 `await subagent.activate` 放在 timeout/cancel 语义之外，ActiveJob 没有“激活中/终态已请求”状态；发布 handle 后无条件装 timer/接 result，未检查 run 已非 running；activate reject 后 timer/parent listener 未清理；`#finish` early-return 若 run 已终态则不释放 active。
- 目标（本轮 G8 子片）：timeout 从 start 时刻开始（覆盖 activate 窗口）；timeout/cancel/parent abort 在 activate 挂起时立即把 run 置终态并唤醒 wait；activate 后返回的 handle 若 run 已离场，自动 `cancel(reason)` 且不 attaching result/timer；正常离场统一清理 timer、parent listener、active map、child registration；activate reject 清理并保留原 typed code。完整 platform ctx.jobs 统一/lease/重启恢复留后续。

## 设计

- ActiveJob 增 `timedOut: boolean`, `cancelReason?: string`, `settled: boolean`（或由 active map/run 状态派生）。`#finish` 清理逻辑改为即使 run 已非 running 也清理 active resources（但只更新 store 一次状态、resolve 一次）。
- startJob：
  1. 创建 run/active，绑定 parentSignal；`onAbort` 不仅 `controller.abort()`，还记录取消意图 `active.cancelReason='parent-aborted'`；启动一个异步 `cancelOnSignal`？父取消时立即 `void this.cancel(runId)`（若 run 还 running）以便激活挂起也能结束；cancel 是幂等的。
  2. 在 `await this.subagent.activate(...)` **之前**安装 timeout timer：到期 `controller.abort(); active.cancelReason='timeout'; active.handle?.cancel?.('timeout')` 并 `#finishFailed(JOB_TIMEOUT)`；若 run 已经终态则忽略。
  3. 等待 activate；resolve 后若 `!active still current || store run.status !== 'running'`：对刚返回 handle 调用 `cancel?.('timeout'或'cancelled')`（用记录 reason，不 attach result/timer），返回当前 JobHandle；不要留下活跃 child。
  4. 正常 running：保存 handle、childSessionId/register、attach result handlers（then catch）；若 `controller.signal.aborted` 或 active.cancelReason 已设置，立即调用 cancel；正常时保留 timer。
  5. activate reject：清理 active/timer/listener（通过 #finishFailed 或 catch），抛 typed error（若 run 已被 timeout/cancel 先终态，则返回当前 JobHandle？若 activate reject after timeout, catch would throw; better if run status not running return handle or rethrow? Existing callers expect error if activation rejected; if timeout already marked failed during hang then activate later rejects: settle already done; throwing maybe okay but could confuse. In catch: if store run status==='running' finishFailed & throw; else (already timeout/cancelled) return current handle? But await startJob already awaiting; after timeout happened timer marks failed; activate eventually rejects; returning handle with status failed seems reasonable; we'll return current JobHandle rather than throw for already-terminal cancellation/timeout; but code catch currently always throws. We can handle:
```
} catch(error) {
  if (store.get(runId)?.status === 'running') { finishFailed(...); throw ...}
  return current JobHandle...
}
```
Need keep expected tests.
- cancel(runId):
  - if run null NOT_FOUND; if status !==running { // ensure active cleanup if exists
      const active=this.#active.get(runId); if(active){ this.#finish(runId,{status:run.status,...})? better cleanup active via new #cleanupActive(runId) } return
    }
  - active?.controller.abort(); active.cancelReason='cancelled'; const handle=active?.handle; if handle?.cancel try await; then `#finish(runId,{status:'aborted',finishedAt})`. Even if activation pending, active map still has entry; mark aborted and cleanup active/listener/timer; when activate resolves, it sees run no longer running and calls cancel handle.
  - `#finish` must call handle.cancel? cancel does explicitly. Timeout does cancel handle if present; if not activate later cancels.
- helper `currentHandle(runId)` maybe.
- Timer unref.
- Potential race when handle.resolve after timedout: `handle.result.then` not attached if already ended; good.
- Parent cancel listener: on abort set cancelReason='parent-aborted'; call `void this.cancel(runId)` but cancel reads run and awaiting handle.cancel; if activate pending, returns after marking aborted. Fine. In startJob after await activate, status likely aborted; calls handle.cancel('parent-aborted' maybe reason mapping `'cancelled'`? use cancelReason 'cancelled' if parent? tests maybe no exact reason). Use active.cancelReason ?? 'cancelled'.

Need tests: add to `tests/jobs/jobs.test.ts` or new `tests/jobs/job-lifecycle.test.ts` using JobManager with fake subagent; existing jobs.test helpers maybe easier to copy pattern. Inspect jobs.test top fixtures quickly.<｜end▁of▁thinking｜>

<｜｜DSML｜｜ calls>
<｜｜DSML｜｜ invoke name="pwsh">
<｜｜DSML｜｜ parameter name="description" string="true">Read existing JobManager tests fixture shape