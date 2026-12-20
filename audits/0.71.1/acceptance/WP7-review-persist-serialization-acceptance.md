# WP7 稳定性修复验收：review.state 持久化按 session 串行化，消除 clear latch fire-and-forget 与下一边界 CAS 竞争

- 日期：2026-12-20；关联 P2-4/P2-10/rows flaky；状态：**实现完成，待更多全量重复验证 flaky 是否彻底消失**
- 根因假设：ackDelivery 拒绝 completion one-shot 时 `void #clearCompletionLatch` 异步读旧 state 并 #persist；下一完成边界很快到达并发 turnEnd/#persist，两个 CAS 循环（各最多 3 次）可能互相制造 STALE 耗尽 → turnEnd 抛错 → listener 不写 review.last，出现全量并发下 rows aux completion 等待超时。
- 修改（`src/domain/review/service.ts`）：
  - 新增 `#statePersistLocks = new Map<string, Promise<void>>()`
  - 原 `#persist` 重命名 `#persistNow`（内部三方 rebase CAS 逻辑不变）
  - 新 `#persist(sessionId,state,owed)` 返回 Promise：取该 session 上一 tail（默认 resolved），在其后串行运行 `#persistNow`（无论前项成功失败继续）；设置新 tail 并 finally 清理 map 条目。
  - 所有调用点（turnEnd、noticeEvent、clearCompletionLatch、completionFired 标记）仍走 #persist，因此同 session 的 clear/下一次 turnEnd/标记不会并发 CAS 互斥；不同 session 不互相阻塞。
- 验证：review-service.test + rows.test **24/24 pass**；全量（lab `wp7-review-persist-lock-full.log`）**588/588 pass**；budget verdict 0（domain 17,659/30,000、total 41,133/50,000、maxFile 598/600）。
- 剩余：需重复并发全量/压力触发原 flaky 验证不再出现；#persistRunOutcome 直接 home.state 尚未纳入此串行队列（可能与其他 #persist 竞争但自身有 rebase）。
- 后续压力复验（2026-12-20）：在首次全量绿后连续再跑全量 2 次（lab `wp7-persist-lock-stress1.log`、`stress2.log`），均 **588/588 pass**（96.8s / 96.5s）；串行化后连续 3 次全量绿，先前偶发 rows aux completion 等待 flake 未再复现，记录为高度可能已由该竞争修复（仍保留更多压力验证建议）。
