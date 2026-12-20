# WP7 P2-10 第一部分设计：全局最多 8 个在飞 aux review + 去掉 #cumulative 常驻 Map

- 输入：`02 P2-10`：文档承诺最多 8 个复盘在飞实际无上限；#cumulative per-session Map 只写不删。其余 accumulators/debt sweep 仍待。
- 修改：
  - `domain/review/aux-queue.ts`：模块实例（per createAuxQueue）全局 `MAX_ACTIVE=8` 信号量 `activeCount` + `waiters:Array<()=>void>`；`acquire()` 有空位 active++ 否则等 waiter；`release()` 有 waiter 时直接交接槽位（active 不变）否则 active--。flush 在实际 deliverAuxReview 前 await acquire，try/finally release；等待/获得后若 deps.signal.aborted 释放并清 pending break。这样不同 session 的 flush 并发至多 8 个；同 session 仍最多一个执行（flushing），新边界合并 pending。
  - `domain/review/service.ts`：completionToolCalls 已持久化到 ReviewState，删除 `#cumulative` Map 字段与写入；turnEnd 累计只读 state.completionToolCalls ?? 0（完成时写 state），reviewEnabled 早退返回 state.completionToolCalls ?? 0。消除只写不删 Map 泄漏，service.ts 行数净减（此前 600/600）。
- 验收：review/rows tests + full + budget；PROGRESS P2-10 部分记录（accumulators cleanup/sweepDeadSessions 未做，不声称 P2-10 关闭）。
