# WP5 Slice 5E 验收：Run owner 原子 claim、锁内 heartbeat/finish owner 校验

- 日期：2026-12-19；设计：[WP5-slice5e-run-leases.md](../design/WP5-slice5e-run-leases.md)
- 状态：**Slice 5E 完成**；A-06 部分完成（原子 owner + owner 校验；自动续租/平台驱动剩余）
- 覆盖：`08 A-06` 核心原子 owner/锁外校验/心跳忽略 owner 问题

## 修改

- `src/vault/run-service.ts`：
  - 导出 `VaultRunOwner`；`VaultRunClaimInput.owner?`
  - `claim` 在同一事务插入的 run.input 内写入 `{ runKey, ownerInstance, ownerPid }`，消除“running 无 owner”两阶段窗口
  - 新增 `ownerMatches(record, owner)` 读取当前 DB 行
  - `heartbeat(runId, ttlMs, owner?)`：home lock 内读取当前行；null/非 running 返回 false；owner 不匹配抛 `RUN_NOT_OWNER`；通过才更新 timeoutAt
  - `finish(runId, status, result?, owner?)`：锁内检查 NOT_FOUND/INVALID_STATE 后 owner 不匹配抛 `RUN_NOT_OWNER`，通过才 updateRun + event
- `src/change/vault-run.ts`：
  - `LegacyVaultRun.claim` 把 owner 直接传给 service.claim，删除第二次 `withHomeLock` 补写 owner 的代码
  - `finish` 删除锁外 owner/status 预检；调用 service.finish(..., owner)；catch 映射 NOT_FOUND→RUN_NOT_FOUND、INVALID_STATE→RUN_NOT_ACTIVE，RUN_NOT_OWNER 透传
  - `heartbeat` 把 owner 传入 service.heartbeat
- 测试追加 `tests/change/vault-home-run.test.ts`：
  - claim 后立即读到 ownerInstance/ownerPid（无两阶段窗口）
  - 错误 owner heartbeat → RUN_NOT_OWNER，lease 不变；正确 owner heartbeat 延长 lease
  - 错误 owner finish → RUN_NOT_OWNER，run 仍 running；不存在 → RUN_NOT_FOUND；正确 finish 成功；再次 finish → RUN_NOT_ACTIVE

## 验证（2026-12-19）

- 定向：vault-home-run + run-service + ops/rows：**11/11 pass**
- 全量默认测试：**558/558 pass，0 fail，0 skipped**（lab `wp5-slice5e-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,644/50,000`、`src.vault 1,725/2,600`、`src.change 2,353/5,000`、`src.maxFile 599/600`、`tests.lines 21,249/55,000`
- 未发布、未打 tag

## 剩余（不隐藏）

- A-06：长任务自动续租/平台心跳驱动、过期判断对仍在执行的 worker 的围栏（fencing token）、平台 `ctx.jobs` 整合与重启孤儿 run 回收。
- WP5 其余：G11 可选服务生命周期/late provide、Curator usage 端口等。
- 其他 WP 未完成项见 PROGRESS。
