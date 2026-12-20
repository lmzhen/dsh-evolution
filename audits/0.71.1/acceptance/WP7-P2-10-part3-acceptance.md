# WP7 P2-10 第三部分验收：TurnAccumulatorStore TTL/上限自动清理无 turn-end 会话消息引用

- 日期：2026-12-19；设计：[WP7-P2-10-part3-accumulator-ttl.md](../design/WP7-P2-10-part3-accumulator-ttl.md)
- 状态：**P2-10 关闭**（max8 信号量 + 去掉 #cumulative Map + sweepDeadSessions 接线 + accumulators TTL/上限）
- 覆盖：`02 P2-10`

## 修改

- 新增 `src/domain/review/turn-accumulator-store.ts`：
  - `TurnAccumulatorStore<T> extends Map<string, T>`
  - 参数默认 `ttlMs=30*60_000`、`maxSessions=1024`
  - 私有 `#seen: Map<string, number>` 记录最后一次 set 的墙钟时间
  - override set：super.set → seen.set(key, Date.now()) → prune
  - override delete：seen.delete + super.delete
  - prune：
    - 删除 seen 中 now-at > ttlMs 的 key（super.delete + seen.delete）→ 无 turn-end/崩溃会话消息引用最多保留 30 分钟活动期
    - 若 size > maxSessions，按 seen 最旧淘汰直到 ≤1024
- `src/rows/review.ts`：import TurnAccumulatorStore；`const accumulators = new TurnAccumulatorStore<TurnAccumulator>()` 替换 Map；所有 get/set/delete 调用兼容
- 与 part1/2：全局 aux 并发 ≤8；#cumulative Map 已删除（累计持久化 state）；#books 在 turn-start 通过 agents.get 清理死亡 session
- P2-3/P2-12 已保证边界的 trailing/取消；claim 单飞保护 persist/finish

## 验证（2026-12-19）

- 定向 rows + review-service：**24/24 pass**
- 全量第一次（lab `wp7-p2-10-part3-full.log`）：584/585，rows.test “WP7 rows/review aux completion retries after missing ports…” 计时断言失败；单独 rows test 通过；立即重跑全量（`wp7-p2-10-part3-full2.log`）：**585/585 pass，0 fail，0 skipped**（记录该计时敏感波动）
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,656/30,000`、`src.rows 1,496/1,500`、`src.total 41,127/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增 TTL 时间推进/容量淘汰与 8 并发背压专项单测（逻辑经全量/rows 回归；建议后续 fake timers/慢 deliver 单测）
- 上述 rows timing 测试在并发全量下偶发失败，需后续消除计时敏感（记录）
- WP7 剩余：P2-8 剩余项（sessionScoped/activity.maxItems/feedback.path）、P2-9/11、P3-3 dueWarned 等
