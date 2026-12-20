# WP7 P2-4 第一部分验收：completion 累计仅计 completed 回合

- 日期：2026-12-19；设计：[WP7-P2-4-part1-completed-only.md](../design/WP7-P2-4-part1-completed-only.md)
- 状态：**P2-4 部分完成（aborted/error 不再累计工具调用）**；P2-4 未全部关闭，WP7 仍进行中
- 覆盖：P2-4 的 aborted 回合污染 completion 阈值部分

## 修改（`src/domain/review/service.ts turnEnd`）

- `cumulative = (this.#cumulative.get(sessionId) ?? 0) + (completed ? input.signals.toolCalls : 0)`
- 非 completed（aborted/error/timeout 等）边界不再累加工具调用；返回的 cumulativeToolCalls 保持已有完成累计值

## 验证（2026-12-19）

- 定向 review-service.test：**13/13 pass**
- 全量（lab `wp7-p2-4-part1-full.log`）：**583/583 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,023/50,000`、`src.maxFile 598/600`、`tests.lines 21,812/55,000`
- 未发布、未打 tag

## 剩余（P2-4 未完成）

- `#cumulative` 仍只在内存 Map；未持久化到 review.state，重启新 service 会从 0 重新累计
- `completionFired` 仍只在内存 debt book；重启 one-shot 语义可能重复触发；失败 completion 的 rollback 也未同步持久化状态
- 未新增 aborted→completed 不提前触发与重启恢复的专门回归测试
- WP7 其余 P2-8 剩余、P2-3/4剩余/9/10/11/12、P3-3 等
