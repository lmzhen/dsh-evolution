# WP7 P2-10 第三部分设计：TurnAccumulatorStore TTL/上限自动清理无 turn-end 会话消息引用

- 输入：P2-10 剩余：rows/review `accumulators` 仅 turn-end delete；session 崩溃/关闭无 turn-end 永久保留含完整消息对象的 acc。
- 修改：新增 `domain/review/turn-accumulator-store.ts`：`class TurnAccumulatorStore<T> extends Map<string,T>` 维护 `seen:Map<string,number>`，`TTL_MS=30*60_000`，`MAX_SESSIONS=1024`； override set(key,value)：`super.set`，seen.set(Date.now)，prune()；prune 删除 seen 中 now-last>TTL 的 key（super.delete + seen.delete），若仍 size>MAX 则按 seen 时间最旧淘汰直到≤MAX（至少保留刚 set 的）；override delete 同时 seen.delete。底层时间用 Date.now（TTL 墙钟，无需注入）。
- rows/review.ts：import TurnAccumulatorStore；`const accumulators = new TurnAccumulatorStore<TurnAccumulator>()` 替换 Map；其它调用（get/set/delete/size）兼容，不新增逻辑行。
- 验收：rows/review tests + full + budget；PROGRESS P2-10 进展。未做 TTL 时间推进专项单测（记录）。
