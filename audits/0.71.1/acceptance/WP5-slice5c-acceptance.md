# WP5 Slice 5C 验收：Review aux 累计平台 usage chunk

- 日期：2026-12-19；设计：[WP5-slice5c-usage.md](../design/WP5-slice5c-usage.md)
- 状态：**Slice 5C 完成**；`02 P2-5` 的 usage 丢弃部分已关闭（错误/中止/截断/usage 全）
- 修改：`src/platform/llm-stream.ts` StreamChunkLike 增真实 usage 结构；`src/jobs/review-aux.ts` 读 `{type:'usage',usage}` 累计 inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens 并返回 `ReviewModelTurnLike.usage`（无 chunk 时 undefined，不伪造 0）；executor 既有 `addUsage`/trace 直接消费。
- 测试：`platform-results.test.ts` 增加真实 `textStream(... usage)` 断言精确汇总；无 usage 流断言 undefined。
- 验证：定向 7/7 pass；全量 **548/548 pass，0 fail，0 skipped**；`verify-budget` verdict 0（`src.total 40,498/50,000`，`src.platform 3,928/4,000`，`src.jobs 860/1,000`，`tests.lines 20,985/55,000`）；未发布。
- 未做：Curator 端口只返回 `{text}` 未暴露 usage（其调用者未使用；记录遗留）；WP5 其余 Jobs lifecycle/可选服务/lifecycle 等仍未完成。
