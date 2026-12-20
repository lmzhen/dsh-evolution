# WP6 总结验收：配置/服务生命周期与共享契约已确认项闭环

- 日期：2026-12-20；状态：**WP6 完成（映射到 WP6 的 02/05/07 已确认项均有验收）**
- 本轮为证据核对与状态核销，无产品代码变更。

## Finding → 证据

| 来源 | 完成范围 | 证据 |
|---|---|---|
| 05 F04 | `runtime.commands.enabled=false` 真关闭命令注册，路由保留 | Slice 6A `WP6-slice6a-acceptance.md` |
| 05 F11 | curator/merge 可选 llm 端口惰性读取，late provide/HMR 恢复 | Slice 6B `WP6-slice6b-acceptance.md` |
| 05 F10 | HealthRowsData/HealthScan 精确契约（partial/unavailable、unknown 等） | `WP5-F10-health-scan-contract-acceptance.md` + UI-15 H |
| 07 F06 | Curator 结构化失败→typed error/命令 [CODE] | `WP5-F06-curator-structured-failure-acceptance.md` |
| 07 F09 | 删除虚假 maintenance probe 与死 probeTimeoutMs，真实 run/facts | `WP5-F09-remove-fake-maintenance-probe-acceptance.md` |
| 07 F11 | Job 输出大小上限执行 | `WP7-F11-job-result-bytes-acceptance.md` |
| 07 F16 / 06 UI-15 | shared 契约单一权威；视图 JsonValue 字段清零，启发式适配删除 | `WP6-UI15-final-acceptance.md` |
| 02 P2-8 | substantive 阈值 live 生效；sessionScoped/activity.maxItems/feedback.path 无消费者死配置从 schema/contract/docs 删除 | PROGRESS WP7 P2-8 part1–3 + WP10 C2 retired correction |
| 06 UI-04/UI-10/UI-20 | 声明配置诚实禁用、审批状态机单一权威、参数文案完整性 | 对应 WP6 acceptance |

## 当前验证基线

- 真实 `tsc -b --force`：0 错误；真实构建/打包 G08 PASS（`round778-build3.log`、`round778-g08-run-gate.json`）。
- 全量：600/600 pass；预算 verdict0（`round778-budget.json`）。
- 最新门禁矩阵：G01–G08/G10 PASS；G11 FAIL=当前新产物不匹配历史 release-evidence；G09/G12 CANNOT-DECIDE。真机/独立复核未完成，不因 WP6 核销而视为通过。
- 整体目标未完成，未 release/tag/push。
