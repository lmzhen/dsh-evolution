# WP7 Slice 7B 设计：重启后 pendingDebt 水合，不被非完成边界/notice settle 清除

## 读文档 / 定性

- 输入：`02 P1-3`：aux 完成边界把 merged 写 state.pendingDebt；进程重启 DebtBookStore 空，`turnEnd`/`noticeEvent` 读 book.owed={memory:false,skill:false}；非 completed 边界走 `#persist(..., book.owed)` 或 notice settle 传 empty owed，`#persist` 只按入参 owed 写 pendingDebt → 持久化欠债被清掉。
- 根因：DebtBookStore 内存 owed 与持久化 ReviewState.pendingDebt 未在服务入口合并水合；`#persist` 仅写 owed 镜像。
- 目标：`turnEnd` 与 `noticeEvent` 在读取时先把 `state.pendingDebt` 合并进 session book（`DebtBookStore.mergeDue` 幂等 OR），之后所有分支的 `book.owed`/`#persist` 自动保留欠债；`#persist` 继续以传入 owed 为唯一写镜像（aux run 成功消费后 owed 为空 → 正常清 pendingDebt，不伪造）。不改 model.ts 计数算法。

## 设计

- `service.ts`：
  - `turnEnd`：先 `let state=this.state(sessionId)`，再 `let book=this.#debt.mergeDue(sessionId, state.pendingDebt)`（替代 `book=this.#debt.read`）。
  - `noticeEvent`：先 `const state=this.state(sessionId)`；`this.#debt.mergeDue(sessionId, state.pendingDebt)`；再 foldNoticeEvent；settled 时 `#persist(..., result.book.owed)` 会包含恢复债务（settle 只清计数，不消费债务）。
  - `DebtBookStore` 不改 API；水合只在 service 入口（避免把持久化当第二权威写回，book 仍是进程内通知/one-shot 所有者）。
- 测试 `tests/review/review-service.test.ts` 追加：
  1. 首个 ReviewService（completingPorts）turnEnd turn1 signals(10) → state.pendingDebt 双 true；不执行 aux run（模拟重启前未消费）。
  2. 新建 ReviewService 同 host（新 book）→ `turnEnd({turn:2, reasonKind:'aborted', signals: signals(0)})` → state.pendingDebt 仍 {memory:true,skill:true}；`state.owed`/book owed via return `owed` 也含两 true。
  3. 另一个新 ReviewService → `noticeEvent inserted(m1)` + `noticeEvent discarded(m1)` settled true → pendingDebt 仍双 true。
  4. 再新实例 `turnEnd(turn:3, completed, signals(0))` → plan trigger cadence mode aux tasks memory+skill（从恢复的 owed 投递）。
- 验收：定向 review-service tests；全量；budget；WP7 仍进行中（P1-1/P1-4 等剩余）。
