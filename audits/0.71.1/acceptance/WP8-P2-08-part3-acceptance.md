# WP8 P2-08 第三部分验收：修正 Legacy heartbeat 参数顺序并加 Curator 提交前 lease fencing

- 日期：2026-12-20；依据 `04 P2-08`；状态：**P2-08 部分完成（Curator 续租真实生效 + 提交前 owner/running 检查）**
- 重要修正：part1 的周期 heartbeat 与原 assertLease 误用 VaultRunService 参数顺序 `(runId, ttlMs, owner)`；domain host `LegacyVaultRun.heartbeat` 实际签名是 `(runId, owner, ttlMs)`，导致每次调用 `INVALID_INPUT: run-ttl`（part1 的 curator 测试未覆盖真实心跳路径，full 当时通过是 timer 未到/错误被 swallow；本轮 fence 调用暴露）。已改为 `heartbeat(runId, owner, RUN_TTL_MS)` 两处（timer + assertLease）。

## 修改

- `src/domain/curator/service.ts`：
  - 周期 timer heartbeat 参数改 `(runId, owner, RUN_TTL_MS)`，真实续租生效；timer unref + run try/finally clear 保持
  - `runCuratorPass` 传入 `assertLease`：先 `home.run.get(runId)` 必须 status='running'（不存在/终止则抛 RUN_NOT_ACTIVE: curator lease lost），再 `await home.run.heartbeat(runId, owner, RUN_TTL_MS)` 成功（owner 匹配/RUN_NOT_OWNER 会拒绝）
- `src/domain/curator/run.ts`：
  - CuratorPassInput 增可选 `assertLease?:()=>Promise<void>`
  - runArchivePhase 在 settlePlan（archive apply/propose）前 await assertLease
  - runConsolidatePhase 在 settlePlan（consolidate apply/propose）前 await assertLease
  - persistPassReport 每次 CAS attempt 读取/写 state 前 await assertLease（报告 artifact/event/state 提交前校验）
  - settlePlan 的 errors 在 archive/consolidate catch 中记 failed 后下一候选仍会重新 assertLease；报告 persist 的 assertLease 向外抛，service catch finish failed 并退出，不写报告
- 注意：未在 report build 与 finish 之间做分布式原子锁；heartbeat 检查与实际 Tx 提交间仍有极短窗口（单进程锁内校验非同一事务 fencing），记录剩余。

## 验证（2026-12-20）

- 定向 curator-service + curator-lifecycle：**18/18 pass**（期间两次挂起/失败定位为 Legacy heartbeat 参数顺序 + 删除时钟比较后修复；调试 console 已删除）
- 全量（lab `wp8-p2-08-part3-full2.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,126/50,000`、`src.maxFile 598/600`
- 未发布、未打 tag

## 剩余（P2-08 未全部完成）

- Maintenance 只延后 TTL(+60s) 无周期 heartbeat；无 Curator 失租/受控时钟慢模型专项测试；无分布式原子事务级 owner fencing（校验与提交间窗口）
- 其它 WP 见 PROGRESS
