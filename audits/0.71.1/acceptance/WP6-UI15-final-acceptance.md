# WP6 UI-15 总结验收：前端视图 DTO 权威契约与去猜测适配

- 日期：2026-12-20；原始条目：[06-client-ui.md](../06-client-ui.md) UI-15。
- 状态：**UI-15 关闭（视图 DTO 漂移根治）**；报告 06 已确认缺陷全部处理完毕。

## 分片证据

1. **Slice M Merge**：`WP6-UI15-M-merge-contract-acceptance.md`；shared 真实 MergeView/Row/Rows/Body/History/Decision，删除 MergeRunSummary/last 与旧别名猜测/RunLine/24 个 merge.run.* 死键。
2. **Slice R Review**：`WP6-UI15-R-review-contract-acceptance.md`；shared 真实 ReviewFinding/Quality/Settings/State/ViewPayload，route 不再 toJsonValue，client 删除字符串 finding/旧别名/qualityFromView/analyzerWarnings。
3. **Slice C Curator**：`WP6-UI15-C-curator-contract-acceptance.md`；shared 真实 State/Run/Plan/Lifecycle/Status/Suppressed，route 强类型投影 plan/lifecycle，client 删除 planItemView/suppressedFrom/lifecycleFrom 约 4KB。
4. **Slice M2 Maintenance**：`WP6-UI15-M2-maintenance-contract-acceptance.md`；shared 真实 Maintain*/Reachability*/Health facts DTO，route 直接返回 typed status/report/facts/reachability，client 删除 displayValue/detailText/reportView 约 4KB。
5. **Slice H Health**：`WP6-UI15-H-health-contract-acceptance.md`；shared 真实 HealthDriftSignal/Finding/Dims/Row/ScanInfo/HealthRows，domain aliases，route typed rows/scan，client 删除全部 raw health helper，adapters-pages 270→141 行。

## 最终不变量

- `shared/contract.ts` 中除 `JsonValue` 类型定义自身外，视图字段对 JsonValue 的引用数 = **0**。
- 所有 API 视图包装：ReviewViewData、CuratorViewData、MaintenanceViewData、HealthRowsData、Merge* 均已具名强类型；domain 对应结构使用 shared 类型/别名。
- 客户端 adapters.ts 560→317 行、adapters-pages.ts 270→141 行；无 `as unknown` 视图 cast；仅 normalizeCuratorRun 保留对通用命令 ack 的解析（非 view DTO）。
- 最终预算：`src.shared 2,684/2,712`、`src.domain 17,451/30,000`、`src.client 6,703/7,500`、`src.total 40,587/50,000`、`src.maxFile 598/600`、`tests.lines 22,128/55,000`、`violations=[]`。
- 最终运行证据：全量 **597/597 pass**（`wp6-ui15h-full.log`）、client **83/83 pass**、最终定向 29/29 pass（`wp6-ui15-final-targeted.log`）；直接 strict tsc 各切片 shared/domain model/client adapter 可检子集通过。既有全仓 tsc -p overlay references 与 review/maintenance service 的 HomeRunPort/StatePlan 旧类型错误仍记录在各切片验收，未伪报全绿。

## 说明

- UI-15 关闭不代表全部优化完成：其余 WP/WP10 真机、独立复核、发布门仍开放；未 release/tag/push。
