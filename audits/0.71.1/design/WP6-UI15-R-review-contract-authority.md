# WP6 UI-15 Slice R 设计：Review 视图 DTO 单一权威

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-15。
- 事实：`domain/review/service.ts:120-130` 的真实 `ReviewView` 已返回 `enabled/mode/settings/state/lastRun/findings/quality/warnings/generatedAt`；shared `ReviewViewData.view` 却是 `JsonValue`，route 用 `toJsonValue` 抹掉类型。客户端 `normalizeReview` 因此接受字符串 findings、`report` 包装、`reviewEnabled/autoReview`、`running/inFlight/active`、`lastAt`、`qualityFromView` 等旧猜测，并从不存在 `view.report` 再算 warnings。
- 结论：Review 与已完成的 Merge slice 同型；让 shared 定义真实 payload，domain service/finding 直接实现 shared 类型，route 不再抹类型，client 只做 DTO→渲染模型投影。

## 不变量

1. `ReviewFindingData` 是 finding 唯一定义（area 七值 union、level 三值 union、code、skillId?、detail?）；`domain/review/analyzers.ts` 仅 import/alias/re-export，不再平行声明。
2. shared `ReviewViewPayload` 含真实 10 字段；`ReviewSettingsData`/`ReviewSessionStateData`/`ReviewQualityScoreData` 精确描述嵌套结构；`ReviewViewData {feedback: FeedbackView[], view: ReviewViewPayload}`。
3. `domain/review/service.ts` 的 `ReviewView` 只是 shared payload 别名；`view()` 直接返回该类型，route `review.view` 直接返回 service view，不 `toJsonValue`。
4. 客户端 `normalizeReview` 不再接受字符串 finding、旧别名、`view.report`、`view.quality` 合成 finding；findings/quality/warnings 读取真实字段。render model 的 `quality` 仅是 findings 中 area=quality 的视图子集（真实 findingsOf 已产生 quality.* finding）。
5. `state.enabled` 来自真实 enabled；running 仅当真实 lastRun.status==='running'；lastAt 仅真实 lastRun.at 数字；generatedAt 永不被当 lastAt（QA-02 保持）。

## 实现边界

- `src/shared/contract.ts`：替换 ReviewViewData 并增加紧凑真实类型（约 +7 行，预算内）。
- `src/domain/review/analyzers.ts`、`service.ts`：移除重复声明，使用 shared 类型。
- `src/platform/routes.ts`：import ReviewViewPayload，`review.view` 无 casts 直接返回。
- `src/client/adapters.ts`：删除 levelOf/findingView/qualityFromView/analyzerWarnings 旧猜测，简化 normalizeReview。
- `tests/client/adapters.test.ts`：Review fixture 补真实 settings/state；删除旧别名/字符串/quality 合成用例，改断言权威字段直接映射、字符串假输入不再被当成 finding、无 quality finding 不伪造告警。

## 验收

- adapters 定向、routes、客户端全套、全量、budget、直接 tsc strict 检查 shared/review/adapters/routes 可检查部分；写 acceptance + PROGRESS，UI-15 其余 Curator/Maintenance/Health 仍开放，不发布。
