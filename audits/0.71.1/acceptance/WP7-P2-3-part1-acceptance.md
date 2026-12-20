# WP7 P2-3 第一部分验收：aux run 执行中不再丢弃 turn-end 边界

- 日期：2026-12-19；设计：[WP7-P2-3-part1-no-drop-boundary.md](../design/WP7-P2-3-part1-no-drop-boundary.md)
- 状态：**P2-3 部分完成（turn-end 不再被 early return 丢弃）**；无立即 trailing run 队列，P2-3 未全部关闭
- 覆盖：P2-3 丢弃边界部分

## 修改（`src/rows/review.ts deliver`）

- 删除 `if (review.isReviewRunActive(sessionId)) return`
- listener 取出 acc 后始终调用 `review.turnEnd`：
  - cadence 累计、notice 结算、pendingDebt 锁存、completion 阈值/latch 均继续发生
- 若 plan aux 遇已有 active run：deliverAuxReview → review.run claim 单飞 RUN_ACTIVE/skipped；completion one-shot 回滚并清持久 latch，cadence 债务保留；下一完成边界重试，不会并发执行第二 run

## 验证（2026-12-19）

- 定向 rows.test + review-service.test：**23/23 pass**
- 全量（lab `wp7-p2-3-part1-full.log`）：**584/584 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.rows 1,492/1,500`（删 early return 少 1 行）、`src.total 41,051/50,000`、`src.maxFile 598/600`、`tests.lines 21,836/55,000`
- 未发布、未打 tag

## 剩余（P2-3 未全部完成）

- 未实现 run active 期间边界的 immediate trailing run 队列（当前 next boundary 重试；需确认 cadence 在无后续边界时会延迟）
- 未新增“active run 期间 turn-end 仍计入累计/债务”的专门并发回归测试（现有 full/rows 回归通过；需补 deferred/慢 run 测试）
- `isReviewRunActive/#inflight` 覆盖范围仍仅 executeAux 执行段，persist finish 段由 run claim 单飞保护
