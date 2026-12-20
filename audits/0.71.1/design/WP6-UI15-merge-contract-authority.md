# WP6 UI-15 Slice M 设计：merge 视图 DTO 单一权威

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-15（P2）。
- 原始证据：shared `MergeViewData.active` 被声明为 `MergeRunSummary|null`、`degraded` 为 boolean、`last` 为新 view 不产出；实际 `domain/merge/view.ts` 返回 `active: MergeRow[]`、`expired: MergeRow[]`、`degraded?: string[]`、`readAt/notes`。客户端只能 `asArray(data.active)`，又把 `data.degraded` 当数组、读取不存在的 `last`，并保留 `summaryA/summaryBoth/actualTarget` 等旧别名猜测。
- 结论：这是 boundary contract 错误，不是适配技巧问题。按 bounded context 收敛：本轮把 merge DTO 提升为 shared 单一类型定义，domain/view 只实现这些类型；client adapters 只做 DTO→rendering model 的无猜映射；删除 shared 中虚构 `MergeRunSummary`/`last` 以及 UI 死 RunLine。
- 全量 UI-15 仍包含 Review/Curator/Maintenance/Health 等其它上下文，本轮只完成 Merge slice；不声称 UI-15 全关闭。

## 不变量

1. `shared/contract.ts` 是 MergeRow/MergeCounts/MergeViewData/MergeRowsData/MergeBodyData/MergeHistoryItem/MergeHistoryData/MergeDecisionResult 唯一定义；`domain/merge/view.ts` 不再维护平行声明，只 import + re-export 类型并实现 builders。
2. `MergeViewData` 只含真实字段 `counts,active,expired,readAt,notes,degraded?`；没有 `last`/`active run summary`。
3. `MergeRow` 反映真实 proposal-derived shape（queue/state/stage/pairKey/a/b/names/target/targetName/mode/summary/rationale/confidence?/createdAt/expiresAt/expired/failure:null/reason/runId/actions）。
4. `MergeRowsData.counts` 用四键 MergeCounts；`nextCursor: string|null`；`readAt:number`。Body side 用真实四值 union，totalBytes 必须；History 无虚报 readAt；Decision 带真实 `txId?`。
5. `normalizeMergeView` 不再 `asArray`/`asRecord(data.last)` 或读旧别名；直接映射真实字段。`mergeRowView` 移除 `summaryA/summaryB/summaryBoth/actualTarget` 兼容猜测。
6. 删除只为虚构 `view.last` 服务的 `RunLine` 与 `merge.run.lastTitle`/`merge.run.last` 文案；真实 merge stage/row 文案保留。

## 实现边界

- `src/shared/contract.ts`：用真实 DTO 替换旧的 MergeRunSummary/Merge* 假形状；行数 tight，类型单行化沿用现有风格以守 shared 预算。
- `src/domain/merge/view.ts`：删除本地重复 DTO 声明，改 import types from shared 并 re-export 给 service/commands；只保留查询输入类型与 builders/helpers。
- `src/client/adapters-pages.ts`：`MergeView` 删除 `last`，`degraded` 直接来自 DTO；`mergeRowView`/`normalizeMergeView` 无猜测、无 casts。
- `src/client/views/merge.ts`：删除 RunLine 与调用；更新 adapter import。
- `src/client/i18n/catalog.legacy.ts`/`catalog.ops.ts`：删两个死键。
- `tests/client/adapters.test.ts`：fixture 改成完整真实 MergeRow；删除旧别名容错断言；新增“shared 类型/真实 normalized 行为不含 last”回归，并验证 rows 真数组、degraded string[]、计数原样。

## 验收

- 定向 adapters/client merge tests、客户端全套、全量、`verify-budget --json`、`git diff --check`。
- 写 acceptance 与 PROGRESS，明确这是 UI-15 Merge slice，整体 UI-15/目标仍未完成、未发布。
