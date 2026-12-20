# WP5 总结验收：平台执行网关与任务生命周期

- 日期：2026-12-20；状态：**WP5 完成（映射到 WP5 的报告 04/07/08 finding 全部有完成验收）**
- 本轮为证据审计与状态核销，不改产品代码；不改变原始报告事实。

## Finding → 证据

| 来源 | 完成范围 | 证据 |
|---|---|---|
| 04 P1-02/P1-03 | FinishReason/子代理 stopReason/error.info.code 真实对象语义 | Slice 5A `acceptance/WP5-slice5a-acceptance.md` |
| 04 P2-05 | review-aux stream usage 正确累计，无 usage 不伪造 | Slice 5C |
| 07 F02/F04/F10 | 复核/子代理失败不冒充成功，工具失败码读 error.info.code | Slice 5A |
| 07 F03 / G8 | 取消/超时覆盖 activation 挂起、父取消、late handle 清理 | Slice 5D |
| 07 F06 | Curator run/restore/consolidate 结构化失败→typed error，命令 [CODE] | `acceptance/WP5-F06-curator-structured-failure-acceptance.md` |
| 07 F09 | 删除虚假 maintenance probe/死 probeTimeoutMs，真实 run/facts | `acceptance/WP5-F09-remove-fake-maintenance-probe.md` |
| 07 F11 | Job 输出 maxRunResultBytes 上限执行 | `acceptance/WP7-F11-job-result-bytes-acceptance.md` |
| 07 F12 | routes/commands effect* 自动归属/失败回滚，无 disposer 泄漏 | PROGRESS line 213 |
| 07 F13 | 可选平台 agents/subagents 动态解析，晚挂载/热替换恢复 | `acceptance/WP5-F13-lazy-subagent-job-port-acceptance.md` |
| 07 F14 / 04 P3-16 | 单一 EvolutionError 类/isEvolutionError | Slice 5B |
| 07 F16 / 05 F10 | HealthRowsData/HealthScan 精确契约，shared/domain/client 单一权威 | UI-15 final acceptance + F10 |
| 07 F15 | 未知 op 不再误走 setAttrs | S1 acceptance |
| 04 P1-04 / P2-06/07/08 | 原子 owner claim、锁内校验、终态恢复、lease heartbeat/fence | Slice 5E、WP8 8B/8E/8F、P2-08 五部分、`acceptance/WP5-job-lease-heartbeat-acceptance.md` |
| 08 A-06 | 原子 owner/owner 校验 + 活跃 Job 自动续租 | Slice 5E + Job heartbeat（2026-12-20） |

## 当前验证基线

- 最新产品全量：**600/600 pass，0 fail，0 skipped**（`wp5-lease-full.log`）。
- 最近门禁：G01–G07/G10 PASS（G05 单适配器白名单后复验 `round775-g05.json`）；预算 verdict0（`wp5-lease-budget2.json`：domain17429、jobs752/1000、vault1767/2600、total40549、maxFile598、tests22210）。
- 真实发布/registry/真机/独立复核仍属 WP10 最终门，不因 WP5 核销而视为完成。

## 剩余

- 整体目标未完成：WP1、WP6、WP9、WP10 真机/发布门、WP11 仍开放；未 release/tag/push。
