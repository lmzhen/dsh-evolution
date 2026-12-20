# WP6 UI-15 Slice M 验收：merge 视图 DTO 单一权威

- 日期：2026-12-20
- 设计：[WP6-UI15-merge-contract-authority.md](../design/WP6-UI15-merge-contract-authority.md)
- 状态：**UI-15 Merge slice 完成；UI-15 整体仍开放（Review/Curator/Maintenance/Health 等仍待收敛）**

## 实现

- `src/shared/contract.ts`：用真实 DTO 替换错误 Merge 类型。删除虚构 `MergeRunSummary` 和 `MergeViewData.active/last/degraded:boolean/startCommands` 假形状；新增真实 `MergeCounts`、完整 proposal-derived `MergeRow`、真实 `MergeViewData {counts,active,expired,readAt,notes,degraded?}`、`MergeRowsData`（四键 counts/nextCursor string|null/readAt）、`MergeBodyData`（side 四值 union/totalBytes 必填）、`MergeHistoryItem/Data`（无虚报 readAt）、`MergeDecisionResult`（补真实 txId?）。
- `src/domain/merge/view.ts`：删除平行 DTO 声明，改为 import type + re-export shared 类型；查询输入类型 `MergeRowsQuery`/`MergeBodyQuery` 与 `MergeUndoResult` 留领域，builders 直接实现 shared 类型。shared 成为唯一定义。
- `src/client/adapters-pages.ts`：`mergeRowView` 删除 `summaryA/summaryB/summaryBoth/actualTarget/failure` 等旧别名猜测与宽松 cast，直接映射权威字段；`normalizeMergeView` 不再 `asArray(data.active)` / `asRecord(data.last)` / 伪造缺省 counts，直接投影真实数据类型；`MergeView` 删除不存在的 `last`，`readAt` 改为必填。
- `src/client/views/merge.ts`：删除只为虚构 `view.last` 服务的 `RunLine` 与调用（新模型无 run-summary）。
- `src/client/i18n/catalog.legacy.ts` / `catalog.ops.ts`：删除原被 RunLine 动态前缀掩盖的 24 个 `merge.run.*` 死文案键及 `merge.run.lastTitle`/`merge.run.last`，避免继续保留 0.69 run ledger 残留。
- `tests/client/adapters.test.ts`：fixture 改为完整真实 `MergeRow`；删除旧别名容错断言与“缺失 counts 猜 0”的假 fixture，断言 authorized view 不含 `last`、rows/counts/notes/degraded 按真实 DTO 原样投影。

## 验证

- 定向（`wp6-ui15m-targeted.log`）：`tests/client/adapters.test.ts` + `tests/platform/routes.test.ts` + `tests/merge/queue-filter.test.ts` → **22/22 pass**。
- 客户端全套（`wp6-ui15m-client2.log`）：**83/83 pass**（首次运行暴露 24 个被 RunLine 动态前缀掩盖的死键，清理后全绿）。
- 全量（`wp6-ui15m-full.log`）：**597/597 pass，0 fail，0 skipped**。
- 预算（`wp6-ui15m-budget2.json`）：`exit=0`、`violations=[]`；`src.shared 2,658/2,712`、`src.domain 17,574/30,000`、`src.client 7,019/7,500`、`src.total 41,009/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,138/55,000`。相关 diff `git diff --check` 退出 0；grep 确认 adapters-pages/merge view/i18n 中 merge 旧别名与 `merge.run.*` 残留为 0。
- 直接 TypeScript strict 检查本次 shared contract/domain merge view/client adapters-pages 三模块通过：`tsc --noEmit --strict --target es2024 --module esnext --moduleResolution bundler --allowImportingTsExtensions --skipLibCheck --types node --typeRoots <overlay>/node_modules/@types …` → 退出 0（`wp6-ui15m-tsc3.log`）；仓库整体 `tsc -p` 仍受迁移后的 tsconfig references 缺失限制，未作为本轮门禁。

## 剩余

- UI-15 仍需继续统一 Review/Curator/Maintenance/Health 的 shared DTO 与去掉其余启发式适配器（该上下文占 adapters 大部）。
- 未释放、未打 tag，Goal 保持 active。
