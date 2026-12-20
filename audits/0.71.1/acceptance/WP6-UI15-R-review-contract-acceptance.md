# WP6 UI-15 Slice R 验收：Review 视图 DTO 单一权威

- 日期：2026-12-20
- 设计：[WP6-UI15-R-review-contract-authority.md](../design/WP6-UI15-R-review-contract-authority.md)
- 状态：**UI-15 Review slice 完成；UI-15 整体仍开放（Curator/Maintenance/Health 等仍待收敛）**

## 实现

- `src/shared/contract.ts`：用真实 `ReviewFindingData`、`ReviewQualityScoreData`、`ReviewSettingsData`、`ReviewSessionStateData`、`ReviewViewPayload` 替换 `ReviewViewData.view: JsonValue`；外层保持 `{feedback: FeedbackView[], view: ReviewViewPayload}`。
- `src/domain/review/analyzers.ts`：删除平行 `ReviewFinding` 定义，改 import/alias/re-export shared `ReviewFindingData`。
- `src/domain/review/service.ts`：`ReviewView` 改为 shared `ReviewViewPayload` 别名，真实 settings/state/findings/quality/warnings/generatedAt 结构直接受 shared 契约约束。
- `src/platform/routes.ts`：`review.view` 不再 `toJsonValue(svc.view())` 抹平类型，直接返回 service 的 `ReviewViewPayload`。
- `src/client/adapters.ts`：删除 `levelOf`、`findingView`（字符串/旧别名猜测）、`qualityFromView`（由 quality scores 伪造 finding）、`analyzerWarnings`（读取不存在 `view.report`）；`normalizeReview` 只投影真实 enabled/lastRun/findings/feedback/quality/warnings/generatedAt。render model `quality` 仅取真实 findings 中 `area:'quality'` 子集，无 finding 时不合成告警。
- `tests/client/adapters.test.ts`：Review fixture 补真实 settings/state；删除旧宽松输入测试，改验证真实投影、quality scores 不伪造 findings、running/lastAt 来自真实 lastRun；`tests/client/localize-server.test.ts` QA-02 fixture 补真实 warnings/quality 数组，继续保持 generatedAt 不被误当 lastAt。

## 验证

- 定向（`wp6-ui15r-targeted.log`）：`adapters.test.ts` + `routes.test.ts` + `review-service.test.ts` → **37/37 pass**。
- 客户端全套（`wp6-ui15r-client2.log`）：**83/83 pass**。
- 全量（`wp6-ui15r-full.log`）：**597/597 pass，0 fail，0 skipped**。
- 预算（`wp6-ui15r-budget-final.json`）：`exit=0`、`violations=[]`；`src.shared 2,663/2,712`、`src.domain 17,560/30,000`、`src.client 6,966/7,500`、`src.total 40,947/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,136/55,000`；相关 diff `git diff --check` 退出 0。
- 直接 TypeScript strict 检查 shared contract / review analyzers / client adapters 三模块通过：`wp6-ui15r-tsc2.log` 退出 0。把 review service 纳入同一直接检查时出现 3 个既有错误（line 487 `baseline`、line 507 `finishRun` 不存在于 StatePlan、line 564 string|undefined），均在本次 Review DTO 改动之外；仓库 tsc -p 仍受 overlay references 缺失限制，本轮不将其伪报为全绿。

## 剩余

- UI-15 仍需统一 Curator / Maintenance / Health 的 shared DTO 并继续删除启发式适配器；Goal 保持 active，未释放/未打 tag。
