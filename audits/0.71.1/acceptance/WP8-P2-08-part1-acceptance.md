# WP8 P2-08 第一部分验收：Curator 运行期间周期 heartbeat 续租

- 日期：2026-12-19；依据 `04 P2-08`
- 状态：**P2-08 部分完成（Curator lease 续租已接线）**；失租 fencing / Maintenance lease 调整 / 专项慢测仍待，不计关闭
- 覆盖：P2-08 的 Curator 固定 10 分钟 lease 从不 heartbeat 部分

## 修改（`src/domain/curator/service.ts` run）

- claim 成功、拿到 `runId/owner` 后，启动周期 timer：
  - `setInterval(() => void home.run.heartbeat(runId, RUN_TTL_MS, owner).catch(()=>undefined), Math.max(1_000, Math.floor(RUN_TTL_MS/3)))`
  - timer.unref?.()，不阻止进程退出
- 整个 run body 包在 try/finally 中：任何 return/throw（包括 runCuratorPass 失败 catch finish failed、成功 finish、nominate 异常）都 clearInterval；确保不会运行后泄漏 timer
- heartbeat 带 owner：RUN_NOT_OWNER 时吞掉 Promise 拒绝（不覆盖 run，由后续 claim/finish 校验）
- 续租间隔约 TTL/3，长任务期间 lease 不再固定过期被第二个 claim 并行启动

## 验证（2026-12-19）

- 定向 curator*.test：**19/19 pass**
- 全量（lab `wp8-p2-08-part1-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,646/30,000`、`src.total 41,121/50,000`、`src.maxFile 598/600`
- 未发布、未打 tag

## 剩余（P2-08 未全部完成）

- 失租后旧 pass 提交副作用前缺 owner/lease fencing（runCuratorPass 内 apply/propose/persist report 前未检查 owner+running+timeoutAt）；heartbeat 若失败只能等 finish 拒绝，期间仍可能写
- Maintenance 仍将 lease ttlMs 设成业务 timeoutMs（允许任务用满预算却同 deadline），未改为单次失联容忍 TTL；Maintenance 无 heartbeat
- 未新增受控时钟+模型延迟 slow run 测试（续租/第二 claim 被拒/失租后不写）；未触发实际 heartbeat 验证（timer 间隔 10min/3 在测试内未到）
- 其它 WP 见 PROGRESS
