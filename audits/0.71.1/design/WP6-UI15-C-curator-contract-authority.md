# WP6 UI-15 Slice C 设计：Curator 视图 DTO 单一权威

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-15。
- 事实：domain `CuratorStatus extends CuratorStateRecord` 返回 paused/lastRunAt/runCount/lastSummary/runs；service `suppressed()` 返回 `{names,version,future}`；route `curator.view` 将 scan 的 stale/archive/reactivate 投影为 plan/lifecycle。shared 却为两个 `JsonValue`，客户端 adapter 容忍数组/object map、actions/transitions/candidates 等十几种猜法。
- 决策：按 Merge/Review 同模式将真实 DTO 提升 shared，domain state/status 直接别名 shared；route 强类型构造 UI 投影；client 只做无猜投影。原始 scan 不再夹带进 UI payload（UI 不消费它，仍可在领域层读取）。

## 不变量

1. Curator state/status/suppressed/plan/lifecycle/run 类型只在 shared 定义；domain report/service 使用 shared 别名。
2. route `curator.view` 返回类型化 `{status,suppressed}`，无 `toJsonValue`/`as Record`/`unknown` cast；plan/lifecycle 仅由 scan 三个真实候选数组生成。
3. adapter 不再接受 suppressed 数组/对象映射、plan 字符串、旧 kind/action/type/mode 别名、paused/isPaused、lastRunAt aliases。
4. null 值在 render model 中保持缺省/unknown，不伪造 0/空摘要。

## 验收

- adapters/routes/curator-service 定向、client 全套、全量、budget、直接 tsc（shared/report/adapters）与既有 service 类型错误如实披露；写 acceptance/PROGRESS；UI-15 Maintenance/Health 仍开放。
