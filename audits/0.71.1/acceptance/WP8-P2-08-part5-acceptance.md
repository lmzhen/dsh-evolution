# WP8 P2-08 第五部分验收：Maintenance 提交前 owner/lease fence，P2-08 关闭

- 日期：2026-12-20；状态：**P2-08 完成**（Curator/Maintenance 周期续租 + Curator apply/propose/report 前 fence + Maintenance commit 前 fence）
- 修改（`src/domain/ops/maintenance.ts`）：`this.#committing.add(runId)` / persistReport 前增加：
  - `const leaseView = home.run.get(runId)`
  - 若 `leaseView?.status !== 'running'` 或 `await home.run.heartbeat(runId, owner, leaseMs)` 返回 false → 抛 `RUN_NOT_ACTIVE: maintenance lease lost`
  - 随后才进入 committing/persist 阶段；被失租错误走 catch → finish failed，若 finish 也拒则原错保留，不写 report
- 验证：maintenance.test **8/8 pass**；全量（lab `wp8-p2-08-part5-full.log`）**588/588 pass**；budget verdict 0（src.total 41,132/50,000、src.maxFile 598/600）。未发布。
- 剩余记录：无受控时钟+慢模型专项测试（当前 timer 间隔未到/未实际触发续租与失租场景）；fence 检查与底层 Tx 提交非同一事务锁内（极小窗口；进程内锁/hb 常态续租保护）；WP8 P2-09 TTL 五来源一致性仍待。
