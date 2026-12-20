# WP7 Slice 7B 验收：重启后 pendingDebt 水合，不被非完成边界/notice settle 清除

- 日期：2026-12-19；设计：[WP7-slice7b-pending-debt.md](../design/WP7-slice7b-pending-debt.md)
- 状态：**Slice 7B 完成**；WP7 仍进行中（P1-1/P1-4、其余 P2/P3）
- 覆盖：`02 P1-3`

## 修改（`src/domain/review/service.ts`）

- `turnEnd`：先读持久化 `state`，再 `book = this.#debt.mergeDue(sessionId, state.pendingDebt)`（替代 `#debt.read`），将重启后丢失的内存 owed 从 `pendingDebt` 幂等水合。
- `noticeEvent`：先读 state 并 `mergeDue(sessionId, state.pendingDebt)`，再做 foldNoticeEvent；settled 时 `#persist(..., result.book.owed)` 自动保留恢复的欠债（只清计数，不消费债务）。
- `#persist` 保持以传入 owed 为镜像，aux run 成功消费后 owed 为空会正常清 pendingDebt；模型/计数算法未改。

## 测试

`tests/review/review-service.test.ts` 追加 `WP7 persisted pendingDebt survives restart across aborted boundary, notice settle and completed retry`：

1. 首实例 turnEnd turn1 signals(10) → plan aux、state.pendingDebt {memory:true,skill:true}；不运行 aux（模拟重启）。
2. 新实例 turnEnd turn2 reasonKind=aborted → pendingDebt 仍双 true，returned owed 也双 true。
3. 新实例 noticeEvent inserted/discarded m1 → settled=true，pendingDebt 仍双 true。
4. 再新实例 completed turn3 → plan trigger cadence、mode aux、tasks [memory, skill]（从恢复欠债投递）。

## 验证（2026-12-19）

- `review-service.test.ts`：**10/10 pass**
- 全量默认测试：**561/561 pass，0 fail，0 skipped**（lab `wp7-slice7b-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,680/50,000`、`src.domain 17,408/30,000`、`src.maxFile 599/600`、`tests.lines 21,306/55,000`
- 未发布、未打 tag

## WP7 尚未完成

- P1-1：rows/review aux completion one-shot（失败/不可用/缺端口回滚）
- P1-4：inject notice 被 discarded/被拒 step 后卡死（平台 inbox 事件接线）
- 其余 P2/P3；以及其它 WP 未完成项。
