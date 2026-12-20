# WP7 P2-8 第一部分设计：review.substantiveMin* 配置真实接入运行时

- 输入：`02 P2-8`：resolveReviewSettings substantiveMin* 只取 opts.substantive 参数和默认常量，不读 config；生产 rows/review 未传 substantive，三个 schema key 修改无效。
- 修复：`domain/review/service.ts resolveReviewSettings` 三个阈值改为 `substantive?.min* ?? cfgNumber(config, 'review.substantiveMinToolCalls|MinUserChars|MinAgentChars', REVIEW_DEFAULTS.substantiveMin*, 1)`：显式 opts 仍最高优先，其次 live config（有限数且≥1，否则默认），默认 3/200/500。
- 测试：review-service.test 新增 WP7 P2-8 substantive 测试，live config 7/250/600 生效、explicit opts.minToolCalls=2 覆盖且其他取 config、config 0 clamp fallback 默认3。
- 剩余（P2-8 未全部关闭）：sessionScoped=false 聚合语义或废弃、review.activity.maxItems、review.analyzers.feedback.path 消费/移除。验收：review-service 12 pass；全量 582 pass；budget。
