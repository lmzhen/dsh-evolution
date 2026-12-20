# WP8 Slice 8E 设计：Maintenance 报告持久化阶段提交屏障与取消/超时一致

## 读文档 / 定性

- 输入：`04 P2-07`：maintenance run 只在同步 #assess() 后、构建报告前检查一次 aborted/timeout；`await #persistReport` 内多次 await/CAS 重试期间无检查，之后直接 finish succeeded；`cancel` 只 controller.abort() 就返回 ok:true，不知道 commit 已开始；persist 阶段取消/超时后仍落盘报告+事件+last 且 run succeeded。
- 目标：引入明确 committing 阶段：进入 #persistReport 前最后一次检查 aborted/deadline；一旦开始持久化，标记 `#committing`（run 进程内）；此阶段 cancel 返回 `{ok:false, code:'ALREADY_COMMITTING'}` 不 abort；持久化成功即 run succeeded（即使期间时间过去，报告/事件/last/run 四者一致）；持久化前取消/超时仍取消/失败且零报告。完成/异常 finally 清 committing。不试图做 DB 补偿事务（不可撤销 commit，不假取消）。

## 设计（`src/domain/ops/maintenance.ts`）

- 类字段 `readonly #committing = new Set<string>()`。
- run：
  - #assess 后 aborted 检查（现有取消）；deadline 检查（现有 timeout）。
  - #buildReport 后、调用 #persistReport **之前**再检查：aborted → finish cancelled 返回 CANCELLED；`this.#now() - startedAt > timeoutMs` → finish failed RUN_EXPIRED；保证 deadline 后不开始 commit。
  - 通过后 `this.#committing.add(runId)`；`await #persistReport(...)`；之后直接 finish succeeded（不再把 persist 期间的 elapsed 当 timeout）。
  - finally：`#active.delete(runId)` + `#committing.delete(runId)`。
- cancel：若 active 存在且 `#committing.has(target)` → 返回 `{ok:false, runId:target, code:'ALREADY_COMMITTING', message:'维护报告已进入持久化提交阶段，不能取消。'}`；否则 abort + ok true 保持。
- 不改 report/persist API/数据库结构；持久化中仍在尽力 CAS。
- 测试 `tests/ops/maintenance.test.ts` 追加：
  - fake gate `f.host.home.state` 拦截 `kind==='report.put'`：记录进入 promise，await release。
  - `const running = svc.run()`；等待 entered；取得 running runId（home.read listRuns status running）；`const cancelled = await svc.cancel(runId)` → ok false、code ALREADY_COMMITTING；release；await running → ok true，run status succeeded，maintain.report artifact 1，maintenance.last 已写入（四者一致，未假取消）。
  - 既有同步 assess 内 cancel 测试仍 cancelled/no report；timeout 测试仍 failed/no report。
- 验收：定向 maintenance tests + 全量；budget；PROGRESS WP8 更新（P2-08 heartbeat 等剩余）。
