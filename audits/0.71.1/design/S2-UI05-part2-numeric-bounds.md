# S2 UI-05 第二部分设计：设置页数值 min/max 镜像 config-schema

- 输入：UI-05 剩余数值边界（config-schema.ts 逐字段 min/max；z.number 无 integer/step 约束，故不添加找不到来源的整数拒绝）。
- 修改：client/settings/params.ts 增 `NUMERIC_BOUNDS` 表按相对 key（与当前 7 卡内 key 唯一）列出与 src/platform/config-schema.ts 一致的 min/max：
  - pendingTtlMs [0]；mergeSkippedTtlDays [0]；mergeRunTimeoutMinutes [0]
  - skillContentChars/maxSkillFileBytes/maxSkillNameLength/maxDescriptionLength/skillWriteConfirmTimeoutSeconds [1]
  - curatorIntervalHours/staleAfterDays/archiveAfterDays [1]；minIdleHours [0]；curatorReviewMaxTokens [1]；curatorReviewTimeoutMs [1,2147483647]；healthSoftBodyTokens/healthSoftBodyChars/healthStampDensityPerKb/healthChurnMinPatches [1]
  - reviewSkillInterval/reviewMemoryInterval/skillReviewCompletionMinToolCalls [1]
  - memoryChars/userChars/memoryTokens/userTokens/maxConsolidationFailures/entryPreviewChars [1]
  - invalidReason 在有限数检查后校验 bounds（<min 或 >max 返回 settings.invalidNumber），再走跨字段双向规则；空文本 unset 仍合法。decimal 值如 1.5 对 min 有效（schema 本就 z.number）；负值/0 对 min1/上限超界被拒。
- 测试：config-schema 追加 pendingTtlMs -1 拒、min0 的 0 过、review 间隔 0 拒、curatorReviewTimeoutMs 2147483648 拒、memoryChars 1 过、小数值按 bounds 判断；full/budget；PROGRESS S2 10/12。
