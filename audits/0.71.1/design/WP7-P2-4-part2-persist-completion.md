# WP7 P2-4 第二部分设计：completion 累计与 one-shot latch 持久化

- 输入：P2-4 剩余：`#cumulative` 与 `completionFired` 仅内存，重启丢阈值进度/重复触发 one-shot；已完成 part1 仅 completed 回合累计。
- 修改：
  - `model.ts ReviewState` 新增可选 `completionToolCalls?: number`、`completionFired?: boolean`；normalizeReviewState 正有限数 floor>0 保留，completionFired===true 保留（旧状态缺省不带字段）。
  - `service.ts`：
    - turnEnd 在 completed 分支前计算 cumulative = (state.completionToolCalls ?? map ?? 0) + (completed ? toolCalls : 0)；写回 map，completed 时 state.completionToolCalls=cumulative 随 #persist 一起 CAS 持久化。
    - #persist desired 与 rebaseReviewState 支持 completionToolCalls / completionFired（dirty 三方合并语义同前）。
    - completion 触发条件加 `(state.completionFired !== true || #completionCleared.has(sessionId))`；markCompletion 后 `state = await #persist(sessionId,{...state,completionFired:true},book.owed)` 持久化 latch，随后返回。
    - 新增 `#clearCompletionLatch`：标记 cleared、若 state.completionFired true 则 #persist 去除字段；用于 ackDelivery 拒绝（fire-and-forget）、run 缺 ports 或 claim skipped（await）及 #persistRunOutcome 失败回滚（从 nextState 移除 field 并 mark cleared）。
- 验收：review-service + review-model 26 pass；rows.test + review-service 22 pass（含 rows/review aux completion 缺 ports 重试）；全量 583 pass；budget compact service ≤598 nonempty；PROGRESS 追加，P2-4 关闭。未新增独立新 service 实例恢复计数/锁的专用测试（现有持久化 pendingDebt 与 rows retry 回归覆盖；后续可补）。
