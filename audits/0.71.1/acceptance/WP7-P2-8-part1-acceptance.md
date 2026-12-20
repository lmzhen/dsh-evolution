# WP7 P2-8 第一部分验收：substantiveMin* 配置接入运行时

- 日期：2026-12-19；设计：[WP7-P2-8-part1-substantive-config.md](../design/WP7-P2-8-part1-substantive-config.md)
- 状态：**P2-8 部分完成**；P2-8 未全部关闭，WP7 仍进行中
- 覆盖：P2-8 的 substantiveMinToolCalls / substantiveMinUserChars / substantiveMinAgentChars 三项

## 修改（`src/domain/review/service.ts resolveReviewSettings`）

- substantiveMinToolCalls：`substantive?.minToolCalls ?? cfgNumber(config,'review.substantiveMinToolCalls', default, 1)`
- substantiveMinUserChars：`substantive?.minUserChars ?? cfgNumber(config,'review.substantiveMinUserChars', default, 1)`
- substantiveMinAgentChars：`substantive?.minAgentChars ?? cfgNumber(config,'review.substantiveMinAgentChars', default, 1)`
- 显式 opts 仍最高优先；live config 必须有限且 ≥1，否则回落默认 3/200/500；非整数沿用既有 cfgNumber 行为（未强制整数）

## 测试

`tests/review/review-service.test.ts` 新增 `WP7 P2-8: substantive review thresholds resolve from live review.* config`：

- f.config.review = { substantiveMinToolCalls:7, substantiveMinUserChars:250, substantiveMinAgentChars:600 } → settings 返回 7/250/600
- explicit opts substantive.minToolCalls=2 → 2 覆盖，其他仍取 config 250/600
- config substantiveMinToolCalls=0 → 不低于下限1，回落默认 3

## 验证（2026-12-19）

- 定向 review-service.test：**12/12 pass**
- 全量（lab `wp7-p2-8-part1-full.log`）：**582/582 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,555/30,000`、`src.total 41,023/50,000`、`src.maxFile 598/600`、`tests.lines 21,803/55,000`
- 未发布、未打 tag

## 剩余（P2-8 未完成）

- `review.sessionScoped=false` 的聚合状态未实现或需从契约/文档移除
- `review.activity.maxItems`、`review.analyzers.feedback.path` 仍无消费点，需接入或删除并在文档/schema 同步
- WP7 其余 P2-3/4/9/10/11/12 等未做
