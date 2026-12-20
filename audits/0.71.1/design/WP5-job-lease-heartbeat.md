# WP5 设计：长任务 Job 自动续租，避免被 Vault run 过期清扫误杀

## 依据与定性

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、04 P1-04/P2-08、08 A-06。Curator/Maintenance 已有周期 heartbeat，但 JobManager 的 VaultRunStore 只 insert/update，无 heartbeat；Job 行 timeoutAt 初始 now+jobTimeout 后不再更新，而 `VaultRunService.#expiredLocked` 扫全部 running 行，任何 claim/takeoverExpired 都会把过期 Job 标 interrupted，与 JobManager 自身业务 timeout/结束时更新竞争。

## 决策

1. `RunStore` 增可选 `heartbeat(id, ttlMs): boolean`；内存 store 不需要过期清扫，保持可选未实现；VaultRunStore 实现：run 不存在/非 running 返回 false；否则持久化 `timeoutAt = vault.io.now() + floor(ttlMs)`（与 VaultRunService.heartbeat 同语义、无 owner token 变更），非法 ttl 显式 INVALID_INPUT。
2. JobManager 在 insert/active 注册后用 store.heartbeat 存在性决定启用 leaseTimer：间隔 `max(1, floor(timeoutMs / 3))`，unref；每次仅当本地 store 仍 running 才续租 ttl=timeoutMs。业务 timeout setTimeout 不变，到期仍 abort/失败。
3. `#cleanupActive` 统一 clearInterval(leaseTimer)；正常完成、失败、取消、超时都停止续租，不泄漏 timer。
4. 不把 Job 移出同一 runs 表，不引入第二生命周期；自动续租使活跃任务不被误回收，进程死亡停止续租后仍可过期恢复。

## 验收

jobs 定向：fake VaultRunStore-like 记录 heartbeat，慢任务跨多个 interval 被续租，完成后停止调用；VaultRunStore 真实现直接 heartbeat 行为由既有 vault/run-service 测试加定向覆盖；全量、budget。
