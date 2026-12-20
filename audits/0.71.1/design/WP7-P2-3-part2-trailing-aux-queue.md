# WP7 P2-3 第二部分设计：每 session 最多一个 trailing aux run 队列

- 输入：P2-3 剩余：active run 期间到达的 turn-end 已推进 turnEnd，但 plan aux 调 run 被 claim 跳过，需要等下一用户边界才重试；无立即 trailing run。
- 修改：新增 `domain/review/aux-queue.ts createAuxQueue({review,get,diagnostics})`：per-session `pending`（只保留最新 plan/turn/messages）与 `flushing` Set。`push(sessionId,plan,turn,messages)` 存最新 pending 后 `await flush(sessionId)`；flush 若本 session 已 flushing 直接返回（正在跑的执行者 loop 结束后会继续）；否则循环取 pending：若 `review.isReviewRunActive(sessionId)` 仍真则放回并 break（等下次 push 重试）；否则 `await deliverAuxReview(...)`；执行期间新 push 只更新 pending，当前 await 完后循环立即启动至多一个 trailing run，直到无 pending。保证 claim 单飞、不并发，且同 session 仅保留最新边界债务计划（旧 owed 仍由 service debt 累积/锁存）。
- rows/review.ts：import createAuxQueue；构建 auxQueue（get/diagnostics 同前）；plan.mode aux 分支调用 `await auxQueue.push(sessionId, plan, turn, acc.messages)`，不再直接 deliverAuxReview（删除旧调用缓存文件保持不变）。
- 验收：rows/review aux 测试 + full + budget；PROGRESS P2-3 完成记录。未做长模型延迟专门计时测试（记录）。
