# WP5 设计：移除 Maintenance 虚假 probe 模式与死配置

## 依据与定性

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、报告 `07-shared-jobs-contracts.md` F09。route 枚举接受 `mode:'probe'` 却当完整 run；命令裸 `/evolution maintain` 固定发送 probe；service 仅有 `{factsOnly?:boolean}`→`mode:'run'|'facts'`，`probeTimeoutMs` 仅被读取进 settings 从未使用。文档却宣称 probe 不落报告/120s。

## 产品决策

二选一中选择删除虚假承诺而非新造半成品并发模式：维护只有两种真实语义：
- `mode:'run'`（默认，含裸 `/evolution maintain`）：完整审计 run，写报告 artifact/event/run，受 maintainTimeoutMs/冷却；
- `mode:'facts'`（`--facts`）：零写入事实预览，立即返回 facts，无冷却/run。

## 实施

1. routes `maintenance.run` enum 仅 `['run','facts']`；移除客户端 API 类型中的 probe。
2. commands 裸 maintain 发送 mode:'run'（timeout 可用），--facts 仍 facts。
3. 删除 `probeTimeoutMs` 从 domain MAINTENANCE_DEFAULTS/类型/reader、config-schema、docs/configuration 与 features/commands 的 probe 承诺；清理测试里的伪配置。
4. PARAM_CATALOG 旧 `evolution-maintenance.probeTimeoutMs` target 置空并加入 verify-parity PARAM_RETIRED，保留 99 C2 台账；不兼容读取未知旧键。

## 验收

定向 config-schema/rows commands/routes/maintenance + G06 + 全量 + budget；更新 docs/commands/configuration/features。platform 已4000/4000，修改 commands/routes 必须净不增行。
