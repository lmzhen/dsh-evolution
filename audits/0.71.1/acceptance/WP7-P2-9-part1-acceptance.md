# WP7 P2-9 第一部分验收：run outcome 持久化成功前不再提前改内存债务

- 日期：2026-12-19；依据 `02 P2-9`
- 状态：**P2-9 部分完成**；run finish 与原子的持久层单事务仍未实现，不计关闭
- 覆盖：P2-9 的“先改内存债务，再写 artifact/event/meta，失败可能丢 outcome 但内存已消费”部分

## 修改（`src/domain/review/service.ts #persistRunOutcome`）

- model 导入增加 `consumeDue`、`rollbackCompletion`
- 在 home.state 前不再调用 this.#debt.consume/rollback；改为从 `this.#debt.read(sessionId)` 计算投影：
  - `consumeDebt = completed && trigger !== 'manual'`
  - `rollbackDebt = trigger === 'completion' && !completed`
  - `projected = consumeDebt ? consumeDue(book, debtTake) : rollbackDebt ? rollbackCompletion(book) : book`
  - `owed = projected.owed` 用于 nextState.pendingDebt
- home.state CAS（artifacts report + event + review.state/last meta）全部成功后，才：
  - `this.#debt.consume(sessionId, debtTake)` 或 `this.#debt.rollbackCompletion(sessionId)`
  - 随后 run.finish（未变）
- 若 home.state 抛错/重试耗尽的路径：内存债务未被提前消费/回滚；失败 completion 的持久 latch clear 仍按既有 state 逻辑（此路径后续不 finish run，仍需外层处理，记录剩余）

## 验证（2026-12-19）

- 定向 review-service + review-model：**28/28 pass**
- 全量（lab `wp7-p2-9-part1-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,645/30,000`、`src.total 41,124/50,000`、`src.maxFile 598/600`、`tests.lines 21,941/55,000`
- 未发布、未打 tag

## 剩余（P2-9 未全部完成）

- `home.run.finish` 仍是 home.state 之后的独立写入（非同一事务）；finish 失败时 report/state 已提交且内存债务已消费，run 行可能残留 running 直到恢复/超时
- 未新增 home.state 强制失败后验证内存债务未消费/run finish 原子性的专项测试
- 需评估把 run finish 纳入同一提交/状态端口或完成补偿恢复
- WP7 剩余：P2-8 剩余（sessionScoped/activity.maxItems/feedback.path）、P2-9 剩余、其它 WP 同 PROGRESS
