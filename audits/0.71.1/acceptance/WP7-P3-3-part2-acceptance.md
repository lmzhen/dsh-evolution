# WP7 P3-3 第二部分验收：删除 adoptNotice 死代码与 isReviewUnavailable 不可达分支

- 日期：2026-12-19；设计：`02 P3-3` 清理项
- 状态：**P3-3 部分完成**；cacheMiss/sweepDeadSessions/dueWarned 等剩余，不计关闭
- 覆盖：P3-3 的 adoptNotice 无调用、isReviewUnavailable 不可达分支

## 修改

- `src/domain/review/debt.ts`：删除无调用的 `DebtBookStore.adoptNotice(sessionId, notice)` 方法（3 行 + 空行）
- `src/domain/review/service.ts`：
  - 移除不再使用的 `isReviewUnavailable` import
  - `#executeAux` 返回 `outcome as ReviewExecutionResult`：run() 已在 ports===undefined 时拒绝，runReview 仅在 ports undefined 返回 unavailable，故原 `isReviewUnavailable(outcome) ? failedExecution('unavailable after claim') : outcome` 不可达；类型保持 ReviewExecutionResult
  - service.ts 净至 596 nonempty

## 验证（2026-12-19）

- 定向 review-service + review-model：**28/28 pass**
- 全量（lab `wp7-p3-3-part2-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,622/30,000`、`src.total 41,090/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 剩余（P3-3 未完成）

- `LoopState.cacheMiss` 只赋值不返回/trace 重算永远 false
- `DebtBookStore.sweepDeadSessions` 无调用方（P2-10 资源清理仍需接线）
- `dueWarned` 只写不读半成品状态机（接线节流或删除）
- WP7 其它：P2-8 剩余、P2-9/11、P2-10 accumulators 等
