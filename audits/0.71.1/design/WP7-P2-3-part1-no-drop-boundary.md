# WP7 P2-3 第一部分设计：aux run 执行中不再丢弃 turn-end 边界

- 输入：`02 P2-3`：rows/review deliver 开头 `if (review.isReviewRunActive(sessionId)) return` 先于 review.turnEnd，aux review 执行期间到达的 turn-end 被整段丢弃（计数/债务/notice settle/completion 全部不发生）。
- 修复：删除该 early return；turn-end listener 已从 accumulators 取出 acc 后仍调用 deliver → review.turnEnd 始终推进累计/节奏/债务/notice/completion 判定。
- 并发执行：若此时已有 aux run active，plan.mode aux 会调用 deliverAuxReview → review.run；claim 单飞返回 RUN_ACTIVE/skipped，service 对 completion trigger 回滚 latch（并清持久 latch），cadence 债务保持待还；下一边界重新生成 plan 重试。不会并发第二 run，也不丢边界；不是立即 trailing run 队列（记录剩余）。
- 验收：rows + review-service 23 pass；全量 584 pass；budget（rows 因删行 1492/1500）；PROGRESS 记录 P2-3 部分完成。
