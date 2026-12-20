# WP7 P2-10 第一部分验收：全局最多 8 个在飞 aux review + 去掉 #cumulative 常驻 Map

- 日期：2026-12-19；设计：[WP7-P2-10-part1-max8-and-cumulative-cleanup.md](../design/WP7-P2-10-part1-max8-and-cumulative-cleanup.md)
- 状态：**P2-10 部分完成**；accumulators/debt sweep 清理仍待，不计 P2-10 关闭
- 覆盖：P2-10 的全局并发上限与 #cumulative 泄漏部分

## 修改

### `src/domain/review/aux-queue.ts`

- 每个 auxQueue 实例全局信号量：
  - `MAX_ACTIVE = 8`
  - `active` 计数 + `waiters: Array<() => void>`
  - `acquire()`：active<8 则 active++；否则等 waiter
  - `release()`：有 waiter 直接交接槽位（active 不变）；否则 active--
- flush 在 `deliverAuxReview` 前 `await acquire()`，外层 try/finally release
- 等待/获得槽后若 `deps.signal.aborted`：清 pending break（finally 仍 release）
- 不同 session 的 flush 并发至多 8；同 session 仍由 flushing Set 保证最多一个执行、新边界合并 pending

### `src/domain/review/service.ts`

- 删除 `#cumulative` Map 字段及写入
- completionToolCalls 已持久化到 ReviewState，turnEnd 累计只读 `state.completionToolCalls ?? 0`（completed 时写回 state）
- reviewEnabled 早退返回 `state.completionToolCalls ?? 0`
- 消除 per-session 只写不删 Map 泄漏；service.ts 减至 598/600

## 验证（2026-12-19）

- 定向 review-service + rows：**24/24 pass**
- 全量（lab `wp7-p2-10-part1-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,645/30,000`、`src.total 41,113/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 剩余（P2-10 未全部完成）

- 未新增 8-concurrency 背压专项单测（逻辑经 full/rows 回归；需 fake slow deliver 验证第9个等待/槽位交接）
- rows/review `accumulators` 在会话关闭/崩溃无 turn-end 时仍可能保留消息引用（需 dispose/TTL cleanup）
- `DebtBookStore.sweepDeadSessions` 仍无调用方/清理接线；#inflight 仅执行段覆盖（前面 P2-3/P2-12 已部分缓解）
- P2-8 剩余、P2-9/11、P3-3 等仍待
