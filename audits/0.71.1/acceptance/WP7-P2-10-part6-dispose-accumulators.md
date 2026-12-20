# WP7 P2-10 补充验收：插件 dispose 时清空 accumulators，卸载后不保留未完成会话消息引用

- 日期：2026-12-20；修改：`src/rows/review.ts` ctx.effect disposer `lifecycle.abort()` → `{ lifecycle.abort(); accumulators.clear() }`。插件 unload/HMR 时除取消在飞 aux queue/run，也立即释放 TurnAccumulatorStore 中所有未 turn-end 会话的消息对象引用；与 TTL/1024 上限互为兜底。
- 验证：全量（lab `wp7-p2-10-dispose-full.log`）**588/588 pass**；budget verdict 0（src.rows 1,497/1,500、src.total 41,132/50,000、src.maxFile 598/600）。未发布/未打 tag。
- 剩余：无 unload 专项并发测试；DebtBook #books 仍只靠 turn-start sweep（unload 不直接清）；其它 WP 见 PROGRESS。
