# WP7 P2-10 补充验收：aux 全局 8 并发与 TurnAccumulatorStore TTL/上限专项测试

- 日期：2026-12-19；设计：[WP7-P2-10-part3-accumulator-ttl.md](../design/WP7-P2-10-part3-accumulator-ttl.md) 及 P2-10 part1
- 状态：**P2-10 专项测试缺口关闭**

## 修改

- `src/domain/review/aux-queue.ts`：createAuxQueue deps 增可选 `deliver?: typeof deliverAuxReview`（默认 deliverAuxReview，测试可注入 fake），flush 使用 `deliver(...)`；生产行为不变

## 新增测试 `tests/review/aux-queue-concurrency.test.ts`

1. **全局 8 并发**：fake deliver 用 deferred gates 挂起；10 个不同 session `queue.push` 并行；断言 maxActive=8、最终 started=10、active=0（释放槽位后 9/10 继续，全部排空）
2. **TurnAccumulatorStore TTL/上限**：mock Date.now；ttl=100 时 set a 后推进 101 set b → a 被 prune；capacity=2 时 set x/y/z → 最旧 x 被淘汰、size=2，delete 同步；finally 恢复 Date.now

## 验证（2026-12-19）

- 定向新 test：**2/2 pass**
- 全量（lab `wp7-p2-10-part4-full.log`）：**587/587 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,644/30,000`、`src.total 41,115/50,000`、`src.maxFile 598/600`、`tests.lines 21,909/55,000`
- 未发布、未打 tag

## 剩余

- 之前记录的 rows timing 测试偶发波动仍建议后续消除；P2-8 剩余、P2-9、P2-11 等 WP7 项仍待。
