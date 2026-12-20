# WP7 P2-4 第二部分验收：completion 累计与 one-shot latch 持久化

- 日期：2026-12-19；设计：[WP7-P2-4-part2-persist-completion.md](../design/WP7-P2-4-part2-persist-completion.md)
- 状态：**P2-4 完成**（part1 仅 completed 累计 + part2 持久化）；WP7 仍进行中
- 覆盖：`02 P2-4`

## 修改

### `src/domain/review/model.ts`

- ReviewState 新增可选 `completionToolCalls?: number`、`completionFired?: boolean`
- normalizeReviewState：正有限 completionToolCalls floor>0 保留；completionFired===true 保留；旧状态无字段时输出形状不变

### `src/domain/review/service.ts`

- turnEnd：在 completed 分支计算 `cumulative = (state.completionToolCalls ?? map ?? 0) + (completed ? toolCalls : 0)`；写 map；completed 时 `state.completionToolCalls=cumulative` 随 #persist CAS 持久化
- #persist desired 与 `rebaseReviewState` 支持两字段（dirty 三方合并语义同前）
- completion 触发条件加 `(state.completionFired !== true || #completionCleared.has(sessionId))`；markCompletion 后 `await #persist(...,{...state,completionFired:true},book.owed)` 持久化 latch
- 新增 `#clearCompletionLatch(sessionId)`：标记 cleared，若 state.completionFired true 则 #persist 去除字段
  - ackDelivery 拒绝 completion one-shot：rollbackCompletion + fire-and-forget clear
  - run 缺 ports 或 claim skipped（RUN_ACTIVE）：rollbackCompletion + await clear
  - #persistRunOutcome 失败 completion 回滚：nextState 去除 completionFired 并 mark cleared

## 验证（2026-12-19）

- 定向 review-service + review-model：**26/26 pass**
- review-service + rows.test：**22/22 pass**（含 rows/review aux completion 缺 ports 后重试成功）
- 全量（lab `wp7-p2-4-part2-full2.log`）：**583/583 pass，0 fail，0 skipped**（之后仅把 run claim skipped 的 rollback 也接入 clearCompletionLatch，同模式一次性改动；定向 review-service 13 pass、budget 复检 pass）
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,584/30,000`、`src.total 41,052/50,000`、`src.maxFile 598/600`（曾 service.ts 602>600，compact 后通过）、`tests.lines 21,812/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增“新 service 实例恢复 cumulative/锁”专项测试；现有持久 pendingDebt 与 rows retry 回归覆盖主要链路，后续可补。
- WP7 剩余：P2-8 剩余、P2-3/9/10/11/12、P3-3 等；其它 WP 见 PROGRESS。
