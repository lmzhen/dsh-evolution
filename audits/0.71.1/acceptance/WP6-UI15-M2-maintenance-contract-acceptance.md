# WP6 UI-15 Slice M2 验收：Maintenance 视图 DTO 单一权威

- 日期：2026-12-20；设计：[WP6-UI15-M-maintenance-contract-authority.md](../design/WP6-UI15-M-maintenance-contract-authority.md)
- 状态：**Maintenance slice 完成；UI-15 整体仍开放（Health 与剩余容错清理）**

## 实现

- `src/shared/contract.ts`：新增真实 MaintainFindingData/MaintenanceCountsData/ReachabilityReadingData/ReachabilityReportData/MaintenanceSignalData/MaintenanceHealthData/MaintainFactsData/MaintainReportData/MaintainReportEnvelopeData/MaintainStatusData；`MaintenanceViewData` 四字段从 JsonValue 改为真实 status|null/report|null/facts/reachability。
- `domain/ops/reachability.ts`：ReachabilityReading/Report 改为 shared 别名；`domain/ops/maintenance.ts`：MaintainFinding/Facts/Report/ReportEnvelope/Status 改 shared 别名。
- `platform/routes.ts`：maintenance.view 强类型读取 status/report/facts，直接返回 `{status,report,facts,reachability:facts.reachability}`；删除 toJsonValue/unknown/casts、latestReport 与 reachability 回退猜法。
- `client/adapters.ts`：删除 displayValue/detailText/reportView 约 4KB 通用猜测；normalizeMaintenance 只投影真实 DTO：findings.value/DriftSignal.value 保字符串、skillId→skill、reachability.detail 对象 JSON 展示、counts 取真实四项、null status/report 不伪造。
- `tests/client/adapters.test.ts`：Maintenance fixture 补真实 schemaVersion/reportId/resultRef/rev/facts/runs.result/counts.support*/readings.detail 对象；删除 null facts 与旧别名/数字值假 fixture；UI-02 使用真实嵌套 report，仍只信显式 noIssues 并保留 partial reason。

## 验证

- 定向（`wp6-ui15maint-targeted.log`）：adapters + routes + ops/maintenance → **29/29 pass**；adapters 15/15。
- 客户端全套（`wp6-ui15maint-client.log`）：**83/83 pass**。
- 全量（`wp6-ui15maint-full.log`）：**597/597 pass，0 fail，0 skipped**。
- 预算（`wp6-ui15maint-budget.json`）：`exit=0`、`violations=[]`；`src.shared 2,679/2,712`、`src.domain 17,492/30,000`、`src.client 6,786/7,500`、`src.total 40,707/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,127/55,000`；diff `--check` 退出 0，旧维护 helper grep 0。
- 直接 strict tsc：shared contract/reachability/adapters clean；纳入 domain/ops/maintenance.ts 只有 3 个既有 `HomeRunPort.heartbeat/get` 错误（line 440/461/462），非本次 DTO 改动，未伪报全绿。

## 剩余

- UI-15 下一片 Health（SkillHealthWireRow/Finding/Dims、HealthRowsData、normalizeHealth/normalizeSignals 去通用猜测）；目标未完成、未发布。
