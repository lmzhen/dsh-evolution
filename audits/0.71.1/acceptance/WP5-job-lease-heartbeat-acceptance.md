# WP5 验收：长任务 Job 自动续租，防止被 Vault run 过期清扫误杀

- 日期：2026-12-20；设计：[WP5-job-lease-heartbeat.md](../design/WP5-job-lease-heartbeat.md)
- 状态：**完成（Job 活跃期间自动续租持久 timeoutAt；终止清理）**

## 修改

- `jobs/types.ts`：RunStore 增可选 `heartbeat(id,ttlMs): boolean`；MemoryRunStore 无过期清扫无需实现。
- `vault/run-store.ts`：VaultRunStore.heartbeat 校验 ttl 为正有限数；run 不存在/非 running 返回 false 不改写；running 时持久更新 `timeoutAt = vault.io.now()+floor(ttlMs)`，与 VaultRunService 的 lease 字段同语义。
- `jobs/manager.ts`：ActiveJob 增 leaseTimer；仅有 store.heartbeat 时，在任务 active 注册后按 `max(1,floor(timeoutMs/3))` 周期续租（unref），只在本地 store 仍 running 时调用；#cleanupActive 统一 clearInterval，覆盖完成/失败/取消/超时。业务 setTimeout timeout 语义不变。
- 测试：
  - `jobs/jobs.test.ts` 新增加速回归：timeoutOverride180ms、真实间隔续租 ≥1 次且 ttl=180，任务完成后 80ms 观察不再续租。
  - `jobs/vault-run-store.test.ts` 新增真实 Vault 回归：running 行 heartbeat 后 timeoutAt 延长；terminal 返回 false 且 timeoutAt 保持；ttl=0 抛 INVALID_INPUT。

## 验证

- 定向 jobs 全套 + vault/run-service：**21/21 pass**（`wp5-lease-targeted.log`）；vault-run-store 单文件补测后 **2/2 pass**（`wp5-lease-vault.log`）。
- direct strict tsc jobs/manager.ts：exit0（`wp5-lease-tsc.log`）。
- 全量：**600/600 pass，0 fail，0 skipped**（新增2回归，`wp5-lease-full.log`）。
- 预算（`wp5-lease-budget2.json`）：exit0、violations=[]；`src.jobs 752/1,000`、`src.vault 1,767/2,600`、`src.total 40,549/50,000`、`src.maxFile 598/600`、`tests.lines 22,210/55,000`；diff check0。

## 剩余

- 自动续租已覆盖活跃 Job；未新增真实时间 minutes 级慢测（用加速 timeoutOverride 与真实 Vault timeoutAt 两条回归覆盖）。WP5 其它平台 Jobs 整合项继续保留，整体目标未完成，未发布。
