# WP7 P2-3 第二部分验收：每 session 最多一个 trailing aux run 队列

- 日期：2026-12-19；设计：[WP7-P2-3-part2-trailing-aux-queue.md](../design/WP7-P2-3-part2-trailing-aux-queue.md)
- 状态：**P2-3 完成**（part1 no-drop + part2 trailing queue）；WP7 仍进行中
- 覆盖：`02 P2-3`

## 修改

- 新增 `src/domain/review/aux-queue.ts createAuxQueue({ review, get, diagnostics })`：
  - per-session `pending`（最新 plan/turn/messages）+ `flushing` Set
  - `push` 记录最新 pending 后 `await flush(sessionId)`
  - flush：本 session 已 flushing 直接返回（执行者 loop 会继续）；否则循环取 pending，若 `review.isReviewRunActive(sessionId)` 仍真则放回并 break；否则 `await deliverAuxReview(...)`；catch 仅 advisory 不中断
  - 执行期间新边界只更新 pending；当前 run 结束后同一 loop 立即启动 trailing run，直到无 pending；claim 单飞保证不并发，只保留最新边界计划
- `src/rows/review.ts`：
  - 移除直接 deliverAuxReview import，改 import `createAuxQueue`
  - apply 时构建 `auxQueue = createAuxQueue({ review, get: name => ctx.get(name), diagnostics: ... })`
  - plan.mode aux 分支 `await auxQueue.push(sessionId, plan, turn, acc.messages)`，不再 try/direct call
  - part1 已移除 isReviewRunActive early return，turnEnd 始终推进累计/债务/notice

## 验证（2026-12-19）

- 定向 rows.test + aux-delivery.test + review-service.test：**23/23 pass**（含 rows aux completion 缺 ports 重试、single-flight、one-shot rollback）
- 全量（lab `wp7-p2-3-part2-full.log`）：**584/584 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,622/30,000`、`src.rows 1,491/1,500`（删 direct import 后更小）、`src.total 41,088/50,000`、`src.maxFile 598/600`、`tests.lines 21,836/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增“慢 aux run 执行期间到达多个 completed 边界→恰好一个 trailing run/累计全计入”的专项计时回归；现有 rows 单飞/重试/全量回归通过。
- 若 active run 来自外部 manual/其他入口且没有任何新边界 push，pending 会保留到下一次 push 才被 flush（无独立后台通知）。
- WP7 其余：P2-8 剩余、P2-9/10/11/12、P3-3 等。
