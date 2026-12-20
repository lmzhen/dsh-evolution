# WP7 补充验收：run outcome 的 home.state 提交纳入每 session review 持久化串行队列

- 日期：2026-12-20；状态：**完成**（稳定性/串行化增强；P2-9 的 run.finish 独立原子性仍未完成）
- 修改（`src/domain/review/service.ts`）：
  - 新增通用 `#withStateLock<T>(sessionId, work)`：按 session Promise 链串行执行任意 state 写工作并 finally 清理 tail
  - `#persist` 改为委托 `#withStateLock(sessionId, () => this.#persistNow(...))`
  - `#persistRunOutcome` 的 `home.state({ artifacts report + event + review.state + review.last })` 调用改为 `await this.#withStateLock(sessionId, () => this.#host.home.state({...}))`
  - 注意首次补丁误将 lock 包进 `#persistNow` 导致自锁测试挂起；已纠正为只包 `#persistRunOutcome`，验证单测无挂起
- 效果：同 session 的 turnEnd/#persist、clearCompletionLatch、completionFired latch 与 run outcome report/state 写入不再并发 CAS；#persistRunOutcome 内部的 STALE rebase 重试仍在锁内串行重试
- 验证：review-service + rows.test **24/24 pass**；全量（lab `wp7-outcome-lock-full.log`）**588/588 pass**；budget verdict 0（src.domain 17,660/30,000、src.total 41,134/50,000、src.maxFile 598/600）。
- 未完成：run.finish 仍通过 home.run.finish 独立写入，非 home.state 同一事务；无原子失败补偿测试。
