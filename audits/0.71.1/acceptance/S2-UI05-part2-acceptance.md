# S2 UI-05 第二部分验收：设置页数值 min/max 镜像 config-schema

- 日期：2026-12-19；设计：[S2-UI05-part2-numeric-bounds.md](../design/S2-UI05-part2-numeric-bounds.md)
- 状态：**UI-05 完成**；S2 进行中（10/12）
- 覆盖：`06 UI-05` 两方向：双向 stale≤archive（part1）+ 数值 min/max 镜像

## 修改（`src/client/settings/params.ts`）

- 新增 `NUMERIC_BOUNDS` 按字段相对 key 表列与 `src/platform/config-schema.ts` 一致的 min/max：
  - pendingTtlMs / mergeSkippedTtlDays / mergeRunTimeoutMinutes min 0
  - skill* 5 个数值字段 min 1
  - curatorIntervalHours / staleAfterDays / archiveAfterDays min 1；minIdleHours min 0；curatorReviewMaxTokens min 1；curatorReviewTimeoutMs [1, 2_147_483_647]；health* 4 字段 min 1
  - reviewSkillInterval / reviewMemoryInterval / skillReviewCompletionMinToolCalls min 1
  - memoryChars / userChars / memoryTokens / userTokens / maxConsolidationFailures / entryPreviewChars min 1
- invalidReason 数值分支：有限数检查后校验 bounds（<min 或 >max 返回 `settings.invalidNumber`），再走双向跨字段规则；空文本 unset 合法
- 注：平台 schema 这些字段为 `z.number()` 无 integer/step 约束；小数（如 healthStampDensityPerKb=1.5）仍合法，未添加无来源的整数拒绝

## 测试（`tests/rows/config-schema.test.ts` 追加）

- pendingTtlMs `'-1'` 被拒；`'0'` 通过
- reviewSkillInterval `'0'` 被拒
- curatorReviewTimeoutMs `'2147483648'` 被拒；`'2147483647'` 通过
- memoryChars `'1'` 通过
- healthStampDensityPerKb `'1.5'` 通过
- 既有 part1 双向断言与 config 测试全部通过

## 验证（2026-12-19）

- 定向 config-schema.test：8/8 pass
- 全量（lab `s2-ui05-part2-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.client 7,007/7,500`、`src.total 40,983/50,000`、`src.maxFile 598/600`、`tests.lines 21,743/55,000`
- 未发布、未打 tag

## 剩余

- S2 剩余：UI-07 枚举本地化键（53 条）、UI-13 useResource 选择器（2 条）。
