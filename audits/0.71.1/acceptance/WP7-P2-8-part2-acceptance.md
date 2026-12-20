# WP7 P2-8 第二部分验收：移除未实现的 review.sessionScoped 死配置

- 日期：2026-12-19；设计：[WP7-P2-8-part2-remove-sessionScoped.md](../design/WP7-P2-8-part2-remove-sessionScoped.md)
- 状态：**P2-8 部分完成**；activity.maxItems / feedback.path 仍待，不计关闭
- 覆盖：P2-8 的 sessionScoped 字段

## 修改

- `src/platform/config-schema.ts`：reviewConfig 删除 `sessionScoped: z.boolean().default(false)` 及文档注释
- `src/domain/review/model.ts`：ReviewSettings 删除 `sessionScoped: boolean`
- `src/domain/review/service.ts`：REVIEW_CONFIG 与 resolveReviewSettings 删除 sessionScoped 键/读取（原读取无消费）
- `src/shared/contract.ts`：PARAM_CATALOG 删除 sessionScoped → review.sessionScoped 行
- `docs/configuration.md`：导入表删除 review.sessionScoped 并注明 1.0 从未实现聚合语义、review 始终按 session 隔离、已从 schema/契约移除；legacy 表删除 sessionScoped 行
- 测试更新：
  - config-schema.test：raw 含未知 sessionScoped 时未知键透传仍 true（保留断言）；reviewConfig({}) 默认 `.sessionScoped === undefined`（旧字段默认已删除）
  - routes.test：params.view 行数 99→98
  - commands.test：标题/断言/文案 99→98、review group 上限 <98

## 验证（2026-12-19）

- 定向 config-schema 8/8 pass；routes 5/5 pass；全量（lab `wp7-p2-8-part2-full3.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,119/50,000`（最终复跑 budget 前记录；该片只减少源码行）、`src.maxFile 598/600`、`tests.lines 21,941/55,000`
- 未发布、未打 tag

## 剩余（P2-8 未完成）

- `review.activity.maxItems` 仍无读取方（需支持消费或从 schema/contract/docs 移除）
- `review.analyzers.feedback.path` 仍无读取方（需接消费或移除）
- WP7 其它：P2-9 剩余（run.finish 独立写/原子性测试）
