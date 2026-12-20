# WP8 P2-08 第四部分验收：Maintenance run 周期 heartbeat 续租

- 日期：2026-12-20；状态：**P2-08 部分完成（Curator/Maintenance 均周期续租 + Curator 提交前 fence）**
- 修改（`src/domain/ops/maintenance.ts` run）：claim 后 `leaseMs=timeoutMs+60_000`，启动 `setInterval(()=>void home.run.heartbeat(runId, owner, leaseMs).catch(()=>undefined), Math.max(1000, Math.floor(leaseMs/3)))`，`leaseTimer.unref?.()`；finally 在 active.delete 前 clearInterval，覆盖成功/取消/超时/异常所有路径。参数顺序按 LegacyVaultRun `(runId, owner, ttl)`。
- 验证：maintenance.test **8/8 pass**；全量（lab `wp8-p2-08-part4-full.log`）**588/588 pass**；budget verdict 0（src.total 41,130/50,000、src.maxFile 598/600）。未发布。
- 剩余：Maintenance persistReport 前无 owner/lease 重查 fence（心跳续租已避免常态过期）；无受控时钟慢模型/失租专项测试（timer 在测试中未到）；P2-09 TTL 来源一致性等未做。
