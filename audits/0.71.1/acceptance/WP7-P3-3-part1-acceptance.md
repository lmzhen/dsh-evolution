# WP7 P3-3 第一部分验收：删除 orDebtSafe 重复实现并统一 view/report warningsOf

- 日期：2026-12-19；设计：`02 P3-3` + [WP7-P2-10-part1-max8-and-cumulative-cleanup.md](../design/WP7-P2-10-part1-max8-and-cumulative-cleanup.md)（同轮清理）
- 状态：**P3-3 部分完成**；cacheMiss/adoptNotice/sweepDeadSessions/dueWarned/unreachable branch 等剩余，不计 P3-3 关闭
- 覆盖：P3-3 的重复实现两项（orDebt / warnings）

## 修改

- `src/domain/review/service.ts`：
  - model 导入增加 `orDebt`
  - turnEnd 改调用 `orDebt(state.pendingDebt, book.owed, advancedDebt)`
  - 删除文件底部重复 `orDebtSafe(...)` 实现（10 行）
  - report 导入增加 `warningsOf`
  - view() 删除手写 warnings 组装循环（含 health scan.reasons + 5 analyzer error 列表），改为 `const warnings = warningsOf(analyzers)`
- `src/domain/review/report.ts`：`warningsOf` 由私有函数改为 export，run report 与 view 共用同一告警生成逻辑，避免新增分析器时漂移
- service.ts 净减 20 行非空（598/600，此前 600/600）

## 验证（2026-12-19）

- 定向 review-service + review-model：**28/28 pass**
- 全量（lab `wp7-p3-3-part1-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,625/30,000`、`src.total 41,093/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 剩余（P3-3 未完成）

- `LoopState.cacheMiss` 只赋值不返回/trace 重算永远 false
- `DebtBookStore.adoptNotice` 无调用、`sweepDeadSessions` 无调用方
- `isReviewUnavailable` 在 run ports undefined 拒绝后不可达分支
- `dueWarned` 只写不读半成品状态机（需接线节流或删除）
- 其它 WP7 P2-8 剩余、P2-9/11 等仍待；其它 WP 见 PROGRESS
