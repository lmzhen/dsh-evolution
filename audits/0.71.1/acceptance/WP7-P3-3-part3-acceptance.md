# WP7 P3-3 第三部分验收：删除只写不读的 LoopState.cacheMiss，保留 report 从 trace 的唯一计算

- 日期：2026-12-19；设计：`02 P3-3` 清理项
- 状态：**P3-3 部分完成**；sweepDeadSessions/dueWarned 等仍待，不计关闭
- 覆盖：P3-3 的 cacheMiss 死状态

## 修改（`src/domain/review/executor.ts`）

- 删除 LoopState 接口字段 `cacheMiss: boolean`
- 删除 `newLoopState`（traceOf 工厂）初始化 `cacheMiss: false`
- 删除 round===1 处只写不读的 `state.cacheMiss = true`（usage 已写入 trace；round 1 trace 的 inputTokens/cacheReadTokens 由 report.ts 的 `cacheMiss` 计算直接读取，不丢报告语义）
- 保留 `ReviewRunReport.cacheMiss` / `report.ts` 从 `execution.trace[0]` 的唯一计算来源

## 验证（2026-12-19）

- 定向 review-executor + review-service：**30/30 pass**
- 全量（lab `wp7-p3-3-part3-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,620/30,000`、`src.total 41,088/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 剩余（P3-3 未完成）

- `DebtBookStore.sweepDeadSessions` 无调用方（P2-10 资源清理需接线，或删除）
- `dueWarned`/`markDueWarned` 只写不读半成品状态机（接线节流通知或删除，并同步返回字段/测试）
- WP7 其它：P2-8 剩余、P2-9/11、P2-10 accumulators 等
