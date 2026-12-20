# WP7 P2-8 第二部分设计：移除从未实现的 review.sessionScoped 契约/配置

- 输入：`02 P2-8`：review.sessionScoped 被 settings/schema/docs 承诺 false=process-wide，但 state key/计数/债务全按 session 隔离，读入后无使用。
- 决策（finding 允许移除）：review 始终按 session 隔离，该开关从未实现聚合语义且删除不改变行为；从 schema/contract/settings/docs 移除，避免死配置 API。
- 修改：config-schema.ts 删除 sessionScoped 默认字段；ReviewSettings/REVIEW_CONFIG/resolveReviewSettings 删除 sessionScoped；shared/contract.ts PARAM_CATALOG 删除 sessionScoped 行（99→98）；docs/configuration.md 导入表删除该项并注明 1.0 从未实现、始终按 session、已移除；legacy 表删除该行。
- 测试：config-schema raw unknown keys 保留断言仍 true（未知键透传不丢），默认 reviewConfig({}).sessionScoped 断言 undefined；routes.test/commands.test catalog 计数更新 99→98 及文案。
- 验收：定向 config/routes/commands + full 588 pass；budget；PROGRESS P2-8 进展（activity.maxItems/feedback.path 仍待）。
