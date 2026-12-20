# WP5 Slice 5E 设计：Run owner 原子 claim、锁内 owner 校验 heartbeat/finish

## 读文档 / 定性

- 输入：`08 A-06`（P2 高概率：LegacyVaultRun.claim 两阶段先插 running 无 owner 再补 owner；finish 在锁外比对 owner；heartbeat 完全忽略 owner；任何持 runId 调用者可续租/结束别人的 run）；`01 P1-6` 相关 run 恢复；架构 Vault 唯一权威 + run 生命周期。
- 代码：`vault/run-service.ts` claim 事务只写 `{runKey}`；`change/vault-run.ts` LegacyVaultRun.claim 第二次 `withHomeLock` 才 updateRun owner；finish 锁外 `getLegacyRun` 后 owner/status 预检，再调 service.finish（service 只检查 running）；heartbeat(runId, ttlMs) 忽略 owner，LegacyVaultRun.heartbeat 也忽略 _owner。
- 目标（本轮 A-06 核心）：owner 与 run 行同一 claim 事务写入（消除两阶段无主窗口）；service.finish/heartbeat 接受可选 owner，在 home lock + DB 当前行上校验 owner+status（不匹配 `RUN_NOT_OWNER`，非 running false/INVALID_STATE）；LegacyVaultRun 不再锁外预检 owner/status，所有检查/写入在同一 service 锁内；保留 service 无 owner 现有调用语义。自动续租/平台心跳驱动/重启孤儿回收仍留后续并记录。

## 设计

- `run-service.ts`：
  - 导出 `VaultRunOwner { instanceId: string; pid: number }`；`VaultRunClaimInput.owner?: VaultRunOwner`。
  - helper `ownerOf(record)` 读 `input.ownerInstance/ownerPid`；`sameOwner(record, owner)` 严格字符串/数字比对。
  - `claim`：record.input 增 `...(input.owner ? {ownerInstance,ownerPid}:{})`，同事务插入 run + started event；LegacyVaultRun.claim 直接把 owner 传给 service.claim 并删除第二次 withHomeLock update。
  - `heartbeat(runId, ttlMs, owner?)`：锁内 record null/非 running → false；`owner !== undefined && !sameOwner` → throw `EvolutionError('RUN_NOT_OWNER',{runId})`；仅通过则更新 timeoutAt。
  - `finish(runId,status,result?,owner?)`：锁内 record；null→NOT_FOUND；非 running→INVALID_STATE（保持 service 现有测试）；`owner!==undefined && !sameOwner`→`RUN_NOT_OWNER`；仅通过则 updateRun+event。
- `change/vault-run.ts`：
  - claim 调 `#runs.claim({..., owner: input.owner})`，不再二次锁/update；返回 activeRun 由 getLegacyRun 读取同事务结果。
  - finish：删除锁外 get/owner/status 预检；调 `#runs.finish(runId,status,result,owner)`；catch 将 NOT_FOUND→LegacyError('RUN_NOT_FOUND')、INVALID_STATE→LegacyError('RUN_NOT_ACTIVE',{runId,status:current?})（RUN_NOT_OWNER 透传）；成功返回 txId/rev。
  - heartbeat：调 `#runs.heartbeat(runId,ttlMs,owner)`。
- 测试（`tests/change/vault-home-run.test.ts` 追加）：
  - claim 后立即看到 ownerInstance/ownerPid（原子）；`service.get`/legacy get 一致。
  - 错误 owner heartbeat reject RUN_NOT_OWNER 且 timeoutAt 不变；正确 owner heartbeat true 且 timeoutAt 延长。
  - 错误 owner finish reject RUN_NOT_OWNER 且 run 仍 running；正确 finish 成功；再次 finish RUN_NOT_ACTIVE；不存在 RUN_NOT_FOUND。
  - 现有 `vault/run-service.test.ts`、`vault-home-run.test.ts` 全回归。
- 验收：全量测试；budget；WP5 仍进行中（自动续租/平台 ctx.jobs/可选服务等）。

## 新信息 / 边界

- 本片不新增自动 heartbeat 定时器；长任务仍依赖调用者续租，A-06 剩余关于自动续租/owner pid 存活探测/过期并行 worker 的围栏需后续（记录，不标 A-06 全关）。
- service.finish 签名 owner 为可选末参，不破坏现有 domain 调用。
