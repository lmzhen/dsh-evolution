# WP6 UI-15 Slice H 设计：Health 视图 DTO 单一权威（收尾）

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-15。
- 事实：domain health-model 已定义 DriftSignal(value:string)、SkillHealthWireFinding/Dims/Row、HealthScanInfo；route `skillHealth.rows` 仍 toJsonValue/cast，shared `HealthRowsData.rows: JsonValue[]`，client normalizeHealth/normalizeSignals 接受字符串/对象 map/value 数字字符串任意猜测。Maintenance facts health 用 unknown 边界。

## 决策与不变量

1. shared 定义 HealthDriftSignalData、HealthFindingData、HealthDimsData、HealthRowData、HealthScanInfoData、HealthScan、MaintenanceHealthData、HealthRowsData；MaintenanceSignalData 是 HealthDriftSignalData 别名；MaintenanceHealthData.rows/scan/library 与真实 HealthReport 结构兼容。
2. domain/health-model 的 DriftSignal/WireFinding/WireDims/WireRow/HealthScanInfo 改 shared 别名，不再平行声明。
3. route HealthPort 强类型 rows/assessHealth；querySkillHealthRows 直接返回真实 rows/scan，删除 toJsonValue/unknown/cast/Array.isArray 丢弃。
4. client adapters-pages 删除所有 raw 猜测 helper（healthFindingView(raw)/dimsView(raw)/healthRowView(raw)/signalValue/object-map normalizeSignals）；normalizeHealth(data, facts: MaintenanceHealthData|undefined) 直投真实 rows，normalizeSignals(library: HealthDriftSignalData[]) 按固定 13 信号顺序 map（value 字符串→count），缺失 not-run；view/health.ts 直接取 typed facts.health。
5. shared MemoryViewData.state 从 string 收紧为真实 `'empty'|'canonical'|'external'|'over-limit'|'oversized'`；shared 中除 JsonValue 类型定义自身外无视图字段使用 JsonValue。

## 验收

- adapters/routes/health-service 定向、client 全套、全量、budget、直接 strict tsc（shared/health-model/adapters-pages）；最终 grep：shared 视图 JsonValue=0、Health raw helper=0。写 Health acceptance 与 UI-15 总结验收；整体 Goal 仍未完成、不发布。
