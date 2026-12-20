# WP8 P2-08 第二部分验收：Maintenance run lease TTL 加 60s 失联容忍，不再等于业务 timeout

- 日期：2026-12-19；依据 `04 P2-08`；状态：**P2-08 部分完成**
- 修改（`src/domain/ops/maintenance.ts`）：claim 的 `ttlMs: timeoutMs` → `timeoutMs + 60_000`。任务允许用满业务 timeout 时 lease 仍有 60s 余量，不会在同一 deadline 先过期被另一 claim 并发接管；业务超时仍由既有 `now-startedAt > timeoutMs` 返回 RUN_EXPIRED/finish failed 控制。
- 未做：Maintenance 周期 heartbeat（仅延后 TTL）；Curator 失租后 apply/propose/persist fencing；受控时钟/慢模型专项测试。
- 验证：定向 maintenance.test 8/8 pass；全量（lab `wp8-p2-08-part2-full.log`）588/588 pass；budget verdict 0（src.total 41,121/50,000、src.maxFile 598/600）。未发布/未打 tag。
