# S-03 产品决策：安全相关可选服务缺失走 fail-degraded（2026-12-11）

## 背景

05-F7：`evolutionPolicy` 缺失会让 protected-skill 保护整条失效；`evolutionMutationAuthority` 缺失会静默降级为目录文件锁/无跨进程租约；`evolutionApproval` 行缺失会完全跳过 staging。三条路径都无静默 fail-open 之外的用户可见后果。

## 决策

采用 **fail-degraded，不静默**：

1. 缺失仍允许启动（不 fail-closed 拒绝整机）——这些行是可选组合，用户/overlay 可以停用。
2. 首次进入安全相关写路径时 `warn` 一次（复用 `warnWriteGateOnce` latch），不得每个写都刷屏。
3. `/evolution doctor` 的 `capabilityAbsence` 必须列出该服务，并带后果：保护关闭/写退回目录锁/暂存关闭；C3 report 的 `security-fail-open` warning 同时存在。
4. 不新增 fail-closed 配置开关：需要硬保证的部署应把对应 row 设为 required（capability 声明）而不是运行时猜。

## 边界

- 不改变现有写语义；只增加可观测性与 doctor 后果说明。
- 若未来产品要求 fail-closed，另开 DCR 引入 required row，不在本决策内静默切换。

## 证据/落点

- `evolution-core` 写门 `warnWriteGateOnce`；
- `evolution-platform/src/access.ts` 的 `CapabilityReport` warnings；
- `evolution-core/src/platform-services.ts` 的 feature 文案（C4/G5 债务）。
