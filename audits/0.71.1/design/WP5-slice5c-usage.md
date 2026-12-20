# WP5 Slice 5C 设计：Review aux 端口累计平台 usage chunk

## 读文档 / 定性

- 输入：`02-review.md` P2-5（平台真实 `StreamChunk {type:'usage',usage:{inputTokens,outputTokens,cacheReadTokens?,cacheWriteTokens?}}` 被 review-aux 丢弃，统计缺失）；`platform/llm-stream.ts` 已有统一 `StreamChunkLike`；`domain/review/executor.ts` `ReviewModelTurn.usage?: ReviewUsage` 已存在并汇总进 `state.usage`/trace（`addUsage` 支持 input/output/cacheRead/cacheWrite）。
- 根因：`jobs/review-aux.ts` 只处理 text-delta/tool-call-delta/finish，不读取 usage chunk，也不把 usage 返回给 executor；只需在适配器累计并输出可选 `usage`，无需改域。
- 目标：review-aux 每个模型调用累计真实 usage（inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens，仅当平台提供时设置/累加）；返回 `ReviewModelTurnLike.usage`；无 usage chunk 时保持 undefined（不伪造 0）。`curator-model.complete` 返回值类型只有 `{text}`，本次不扩域端口（其调用者不使用 usage）；记录未扩为剩余。

## 详细设计

- `src/platform/llm-stream.ts` `StreamChunkLike` 增加可选 `usage?: {inputTokens?:number;outputTokens?:number;cacheReadTokens?:number;cacheWriteTokens?:number;totalTokens?:number}`（纯类型，无逻辑）。
- `src/jobs/review-aux.ts`：
  - `ReviewModelTurnLike` 增加 `usage?: {inputTokens?:number;outputTokens?:number;cacheReadTokens?:number;cacheWriteTokens?:number}`；
  - `next` 初始化 `usage` 累计器（undefined 直到看到真实 usage chunk）；遇 `chunk.type==='usage'` 且对象字段为 number 累加（inputTokens/outputTokens/cacheReadTokens/cacheWriteTokens；totalTokens 不写入 ReviewUsage，避免与 input/output 双重计数）；返回对象含 usage（若有）。
- 测试 `tests/platform/platform-results.test.ts` 增加：用 `textStream('...', { usage:{inputTokens:120,outputTokens:24,cacheReadTokens:6,cacheWriteTokens:4} })` 驱动 review-aux，断言 `turn.usage` 精确汇总；无 usage 的流（只有 text-delta+finish stop）→ usage undefined；两轮? 单次 next 只有一个 usage chunk；executor 已单测 addUsage，不重复。
- 验收：全量测试通过；budget；更新 acceptance 5C 与 PROGRESS WP5 状态（usage 累计 done）。
