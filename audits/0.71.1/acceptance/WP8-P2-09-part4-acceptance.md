# WP8 P2-09 第四部分验收：TTL 调大/调小热改不重写 stored expiresAt 回归

- 日期：2026-12-20；状态：**P2-09 主链回归增强**；legacy `VaultHome.decide opts.ttlMs` seam 仍记录
- 测试追加（`tests/platform/routes.test.ts` approval flow）：
  - TTL=1000 时通过 history.undo 暂存 staged5；等 20ms；把配置改 pendingTtlMs=0（调小）
  - approval.pending status all：listedLong.expired===false 且 `expiresAt === createdAt + 1000`（stored deadline 未被热改重算/清空）
  - approval.pending 默认列表仍含 staged5（未过期）
  - 与既有 staged4（TTL=1 过期）及旧 TTL=0 pending 保持场景共同覆盖 TTL 调大/调小不追溯旧提案
- 验证：routes.test **5/5 pass**；全量（lab `wp8-p2-09-part4-full.log`）**588/588 pass**；budget verdict 0（platform 3,976/4,000、total 41,131/50,000、maxFile 598/600、tests 21,953/55,000）。
- 剩余：VaultHome.decide 仍接受显式 opts.ttlMs（仅测试调用）待清；其它 WP 见 PROGRESS。
