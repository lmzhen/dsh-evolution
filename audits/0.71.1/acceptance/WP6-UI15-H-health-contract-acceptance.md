# WP6 UI-15 Slice H 验收：Health 视图 DTO 单一权威

- 日期：2026-12-20；设计：[WP6-UI15-H-health-contract-authority.md](../design/WP6-UI15-H-health-contract-authority.md)
- 状态：**Health slice 完成**

## 实现

- `src/shared/contract.ts`：新增真实 HealthDriftSignalData/HealthFindingData/HealthDimsData/HealthRowData/HealthScanInfoData；HealthScan 数组改 readonly；MaintenanceHealthData 改用 typed rows/scan；HealthRowsData.rows 从 JsonValue[] 改 HealthRowData[] 并删除旧 proposals/proposalStatus 幻影字段；MemoryViewData.state 收紧为真实五值 union。
- `domain/skills/health/health-model.ts`：DriftSignal、SkillHealthWireFinding/Dims/Row、HealthScanInfo 改 shared 别名（旧 import 通过 re-export 保持）。
- `platform/routes.ts`：HealthPort 强类型 rows/assessHealth；querySkillHealthRows 直接返回真实 rows/scan，删除 toJsonValue/unknown/cast 及 Array.isArray 丢数据分支。
- `client/adapters-pages.ts`：整个文件从 270 行降到 141 行；删除 healthFindingView(raw)/dimsView(raw)/healthRowView(raw)/signalValue/通用 normalizeSignals(raw map) 等全部猜测；normalizeHealth(data, facts?: MaintenanceHealthData) 直投真实 rows 与 facts.library；DriftSignal value 字符串原样进 count。
- `client/views/health.ts`：直接读取 typed maintenance facts.health，不再 cast unknown。
- `tests/client/adapters.test.ts`：Health fixture 补真实 dims 七字段/null、完整 scan 数组、health facts 的 rows/warned/字符串 library value；删除 object-map 信号猜测断言，改真实 library 投影与 not-run 顺序测试。

## 验证

- 定向（`wp6-ui15h-targeted.log`）：adapters + routes + health-service → **39/39 pass**。
- 客户端全套（`wp6-ui15h-client.log`）：**83/83 pass**。
- 全量（`wp6-ui15h-full.log`）：**597/597 pass，0 fail，0 skipped**。
- 预算（`wp6-ui15h-budget.json`）：`exit=0`、`violations=[]`；`src.shared 2,684/2,712`、`src.domain 17,451/30,000`、`src.client 6,703/7,500`、`src.total 40,587/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,128/55,000`。
- 直接 strict tsc：shared contract / health-model / adapters-pages **退出 0**（`wp6-ui15h-tsc.log`）。
- 最终针对性复验（MemoryView union 后，`wp6-ui15-final-targeted.log`）：adapters + contract + routes **29/29 pass**；diff check 0；shared 视图 JsonValue 字段 grep **0**；Health raw helpers grep **0**。

## 残余说明

- client adapters 仅保留 normalizeCuratorRun 对通用命令 ack(MutationAck) 的防御解析；它不属于任何 view DTO，视图 DTO 已全部强类型。
- 未做真实浏览器/真机布局验证，归 WP10；未释放/未打 tag。
