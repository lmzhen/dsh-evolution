# WP8 P2-12 设计：Maintenance reachability 完整扫描，不再把有界样本当完整引用集

## 依据与定性

`EXECUTION-CHARTER.md`（执行章程）、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、报告 `04-ops-approval-merge-curator.md` P2-12。S1 已把 500/1000 样本截断降级成 `unmeasured`，避免假孤儿但仍不能在后报告增长后给出精确结果。

根因有两层：VaultHomeReader 的公开 limit 被硬夹到 500(artifacts)/5000(events)/100000(tx)，listLegacyRuns 又被夹到 500；reachability 固定只取 500/1000 并把“数量达到门槛”等同截断。底层 SQLite 支持任意 LIMIT。

## 决策

1. 保留默认小 limit 对普通 UI 查询的保护；仅当调用者显式传大 limit 时允许到 `Number.MAX_SAFE_INTEGER`。`listArtifacts/listEvents/listTx/listLegacyRuns` 的 max 改为 MAX_SAFE_INTEGER；listTx 的 commit headers 也按请求扫描全部。
2. `domain/ops/reachability.ts` 的 runs/proposals/events/txs/artifacts 全部用 MAX_SAFE_INTEGER 完整读取；删除 sentinel 数量/truncated/reasons/unmeasured 降级分支。真实读失败或历史 stored-but-unreferenced 不可见仍显式 unknown，不伪造。
3. 引用集合来自全部 runs.result、全部 proposals.reportArtifactId、全部 events.payload；孤儿计算基于全部报告 artifacts，不因 >500/>1000/>2000 而误报。

## 不变量与验收

- 600 个报告 artifacts、500 个引用 run 时 reachable=500、unreachable=100、allMeasured=true；旧代码会把 reports 标 unmeasured 且不报数。
- 既有真实 maintenance facts/read-only 回归；更新 S1 降级测试为精确扫描断言；全量、预算。
