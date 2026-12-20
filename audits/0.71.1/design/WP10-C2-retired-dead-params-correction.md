# WP10 设计纠正：三个 C2 旧参数必须显式退休，不能 declared-only

## 新信息与冲突

上一轮静态门禁修复将 `maxItems`、`evolution-feedback.path` 标为 declared-only 以补齐 C2 99 行。但 PROGRESS Round 消息（WP7 P2-8 part2/part3）与 02 P2-8 明确记录：`review.sessionScoped`、`review.activity.maxItems`、`review.analyzers.feedback.path` 均无 1.0 消费者，已从 schema/ReviewSettings/contract/docs 删除，P2-8 因此关闭。重新把它们伪装成 declared-only 可配置项会重开“保存成功但无效果”的缺陷。

## 决策

1. PARAM_CATALOG 三行保留以满足 C2 99 历史参数台账，但 target 全部为空：sessionScoped、maxItems、evolution-feedback.path。
2. verify-parity `PARAM_RETIRED` 加入三者；`evolution-activity.maxItems` 旧 switch 也归入显式退休 switch，按旧参数行 id `maxItems` 查找已退休记录，归类 deleted，绝不 pending 或 implemented。
3. 不引入兼容读取；不恢复 schema keys；UI 参数目录仍显示 99 历史项但无可用声明配置。G06 汇总应为 requirements360 = implemented260 + equivalent6 + deleted94，pending0 violations0。

## 验收

G06 PASS；routes/commands 定向20 pass；全量597；budget。新 acceptance 覆盖旧验收中 declared-only 描述。
