# WP6 UI-15 Slice M2 设计：Maintenance 视图 DTO 单一权威

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-15。
- 事实：maintenance.view 真实返回 MaintainStatus|null、MaintainReportEnvelope|null、MaintainFacts（含完整 HealthReport/ReachabilityReport）、ReachabilityReport；shared 四字段全是 JsonValue，客户端 reportView/normalizeMaintenance 用大量别名/类型猜测，并把真实 DriftSignal.value 字符串、maintain findings.value 字符串、reachability.detail 对象混当数字/字符串/对象任意。

## 决策与不变量

1. shared 定义 API 面精确 DTO：MaintainFindingData(value:string)、MaintenanceCountsData（含 supportUnknown/supportIncomplete）、ReachabilityReadingData/ReportData、MaintenanceSignalData（真实 DriftSignal 子集 value:string）、MaintenanceHealthData（UI 消费的 rows/scan/library/warned）、MaintainFactsData、MaintainReportData、MaintainReportEnvelopeData、MaintainStatusData、MaintenanceViewData。
2. domain/ops reachability reading/report 与 maintenance finding/facts/report/envelope/status 均为 shared 类型别名；不保留平行结构。
3. route maintenance.view 强类型调用 status/report/facts，直接返回真实 DTO，不再 toJsonValue/unknown/cast，不再 fallback latestReport alias 或从 facts 猜 reachability。
4. client 删除 displayValue/detailText/reportView 及整套维护猜测；normalizeMaintenance 直接投影：report=外层 report.report；findings skillId→render skill；DriftSignal value 保字符串；reachability.detail 对象 JSON.stringify 显示；counts 取真实四项；null run/report 保持未知，绝不伪造 noIssues。
5. HealthRowsData/Health 专门适配器仍归下一片（Health），本 slice 不半改 Health。

## 验收

- adapters/routes/maintenance domain 定向；client 全套、全量、budget；直接 tsc shared/reachability/adapters 清洁，maintenance service 纳入时仅报告既有 HomeRunPort.heartbeat/get 三个类型错误；写 acceptance/PROGRESS；未发布。
