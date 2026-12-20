# WP7 P3-3 第四部分验收：删除只写不读的 dueWarned 半成品状态机，P3-3 关闭

- 日期：2026-12-19；设计：`02 P3-3`
- 状态：**P3-3 完成**（前面 part1–3 + 本片 dueWarned 清理）
- 覆盖：`02 P3-3` 的 dueWarned/markDueWarned 只写不读状态

## 修改

- `src/domain/review/model.ts`：
  - DebtBook 接口删除 `dueWarned`
  - createDebtBook 初始对象删除 dueWarned
  - transition 相等比较删除 dueWarned
  - 删除 export `markDueWarned(book)`（没有决策消费，只返回字段）
- `src/domain/review/debt.ts`：删除 markDueWarnedBook import 与 `DebtBookStore.markDueWarned(sessionId)`
- `src/domain/review/service.ts`：
  - TurnEndResult 接口删除 `dueWarned`
  - 删除所有 turnEnd 返回对象中的 `dueWarned` 字段
  - 删除 advancedDebt 分支中 `markDueWarned` 写入块（不再维护无用状态）
- `tests/review/review-model.test.ts`：删除 markDueWarned import 与两行断言（状态不再存在）
- P3-3 全量清理状态：
  - orDebtSafe 重复删除 → 复用 orDebt
  - warningsOf 统一 export 供 view/report 共用
  - adoptNotice 无调用删除
  - isReviewUnavailable 不可达分支删除
  - LoopState.cacheMiss 只写不读删除（report 保留 trace 计算）
  - sweepDeadSessions 已接线（P2-10 part2）
  - dueWarned 半成品删除
- 源码/测试无残留 `dueWarned|markDueWarned`

## 验证（2026-12-19）

- 定向 review-model + review-service + rows：**37/37 pass**
- 全量（lab `wp7-p3-3-part4-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,642/30,000`、`src.total 41,113/50,000`、`src.maxFile 598/600`、`tests.lines 21,849/55,000`
- 未发布、未打 tag

## 剩余（WP7 其它项）

- P2-8 剩余：sessionScoped=false 聚合/废弃、activity.maxItems、feedback.path 消费
- P2-9 run outcome 原子持久化、P2-11 aux 冻结父前缀工具结果/角色
- P2-10 并发/TTL 专项单测、rows timing 测试偶发 flaky 记录
- 其它 WP 见 PROGRESS
