# WP7 补充验收：run outcome 整个持久化（state/债务/run.finish）持有同一 per-session 锁

- 日期：2026-12-20；状态：**完成**（串行化/顺序一致性增强；崩溃级原子事务仍未实现，P2-9 仅部分）
- 修改（`src/domain/review/service.ts`）：
  - `run()` 最终调用包为 `this.#withStateLock(input.sessionId, () => this.#persistRunOutcome(...))`
  - `#persistRunOutcome` 内部 home.state 不再二次获得同一锁（避免自锁）
  - 因此从 projection owed/report/artifact/event/state/last meta → 成功后内存债务 consume/rollback → `run.finish` 全程持有该 session 的 review 持久化串行锁；同 session 的新 turnEnd/#persist 必须等待整个 outcome 写回+finish 完成，不会插入其间造成状态/运行记录乱序
  - 不同 session 不互相阻塞（per-session map）
- 验证：review-service + rows.test **24/24 pass**；全量（lab `wp7-outcome-whole-lock-full.log`）**588/588 pass**；budget verdict 0（domain 17,660/30,000、total 41,134/50,000、maxFile 598/600）。
- 未完成：若进程在 home.state 提交后、run.finish 前崩溃，run 行仍可能残留 running（需下一恢复/takeover 或原子端口）；未新增该失败注入测试。
