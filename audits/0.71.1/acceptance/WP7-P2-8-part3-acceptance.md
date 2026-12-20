# WP7 P2-8 第三部分验收：移除无消费的 activity.maxItems 与 analyzers.feedback.path 死配置，P2-8 关闭

- 日期：2026-12-19；设计参见 part1 substantive 配置接入、part2 sessionScoped 移除、`02 P2-8`
- 状态：**P2-8 完成**（part1 substantive 三阈值真实读取 + part2 sessionScoped 移除 + part3 两死字段移除）
- 覆盖：`02 P2-8`

## 修改

- `src/platform/config-schema.ts`：
  - `review.analyzers.feedback` 删除 `path: z.string().default('')`（无读取方）
  - `review.activity` 删除 `maxItems: z.number().min(1).default(200)`（无读取方；`activity.enabled` 保留仍被开关消费）
- `src/shared/contract.ts`：PARAM_CATALOG 删除 `maxItems`→review.activity.maxItems 与 `evolution-feedback.path`→review.analyzers.feedback.path 两行（98→96）
- `docs/configuration.md`：
  - feedback 导入表移除 `.path`，注明 1.0 无消费方已移除
  - 删除 maxItems / evolution-feedback.path 旧参数表行与旧别名表对应项
- 测试：routes/view params 行数 96、commands 标题/断言/文案/review group 上限更新 98→96；config-schema 旧 raw 中未知字段透传断言仍 true（未知键保留是一般契约）

## P2-8 合计（关闭）

- `substantiveMinToolCalls/UserChars/AgentChars`：从 live `review.*` config 读取（显式 opts 优先，cfgNumber≥1，默认回退），part1 测试覆盖
- `review.sessionScoped`：从未实现聚合语义，已从 schema/ReviewSettings/REVIEW_CONFIG/contract/docs 移除，review 始终 per-session
- `review.activity.maxItems`、`review.analyzers.feedback.path`：无消费方，已从 schema/contract/docs 移除
- 全部保留消费字段行为不变；未知原始配置键仍透传不丢（兼容性）

## 验证（2026-12-19）

- 定向 config-schema + routes + commands：**26/26 pass**
- 全量（lab `wp7-p2-8-part3-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,117/50,000`、`src.maxFile 598/600`、`tests.lines 21,941/55,000`
- 未发布、未打 tag

## 剩余（WP7 其它项）

- P2-9：run.finish 仍独立于 home.state 写、缺失败补偿专项测试
- WP7 其它见 PROGRESS；真机验收/独立复核/发布仍关闭
