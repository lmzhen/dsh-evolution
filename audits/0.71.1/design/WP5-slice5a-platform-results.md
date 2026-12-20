# WP5 Slice 5A 设计：平台 LLM/Subagent 结果判定统一（FinishReason 对象、stopReason、error.info.code）

## 读文档 / 定性

- 输入：OPTIMIZATION-PLAN WP5（G7 平台 LLM/Subagent 适配器与错误契约）；04 P1-02/P1-03/P3-16；05 F01；07 F02/F04/F10/F14；02 P2-5/P2-6；05 风险3 review-aux；WP0 平台真实 fixtures（`FinishReason` 对象联合、`SubagentResult.stopReason`、`ToolExecutionFailure.error.info.code`）。
- 根因：各适配器手写旧形状/字符串假设：`review-aux.ts`/`curator-model.ts` 把 `chunk.reason` 当字符串 `'error'`；`subagent-jobs.ts` 不读 `SubagentResult.stopReason`，失败/中止部分输出可当成功；`review-aux` 读 `result.error.code` 而非真实 `error.info.code`；`JobManager` 仅 `instanceof shared/error.ts EvolutionError`，旧 `shared/errors.ts` typed error 被降级通用异常。
- 目标：用现有 `platform/` ACL 内单一小 helper 统一 LLM stream 形状/finish 判定；适配器只消费真实对象；Subagent 非 completed stopReason 必须失败；工具错误码读真实嵌套位置；JobManager 保留任何结构化 typed error 的 code/params。命令/平台包不增新依赖，沿用当前结构类型。

## 代码上下文

- `src/jobs/review-aux.ts`：本地 `StreamChunk{reason?:string}`、`streamOf`；流循环只处理 text-delta/tool-call-delta，`if (chunk.type==='finish' && chunk.reason==='error') throw`；`PlatformToolsLike.execute` result.error.code。
- `src/platform/curator-model.ts`：本地 `reason?:string`/`streamOf`；同错误比较；`merge-aux` 复用 curator 端口，无需单独改。
- `src/jobs/subagent-jobs.ts`：`createPlatformSubagentJobPort` 启动 activation 后 `result.then(raw => structured ?? outputText JSON else throw)`，未读 `stopReason`。
- `src/jobs/manager.ts:1,169-177`：catch 用 `error instanceof EvolutionError`；旧类 `shared/errors.ts` 非继承。
- 现有测试 `tests/platform/review-aux.test.ts`、`curator-model.test.ts`、`subagent-jobs.test.ts` 用旧字符串/no-stopReason fake（WP0 已确认这是测试债），需改用真实形状 fixtures；新增负例。

## 详细设计

1. 新增 `src/platform/llm-stream.ts`（结构工具，域无依赖）：
   - `export interface LlmStreamLike { stream(options: Record<string,unknown>): AsyncIterable<StreamChunkLike> }`，`StreamChunkLike` 含真实可选字段 `type,text,id,name,argumentsDelta,index,reason:unknown,signal?`。
   - `streamOf(value)` 返回带函数 stream 的服务（仅实现一次）。
   - `finishFailure(reason: unknown): { kind:'error'|'aborted'|'max-tokens'; message:string; code?:string } | null`：仅接受真实对象 kind（error/aborted 读 `failure:{message,code}`；max-tokens 返回截断失败）；非对象视为未知/无失败？为避免假字符串悄悄通过，返回 null for stop/tool-calls/unknown；调用方对未知 reason 不阻断（平台可扩展 merge-extensible），但错误/aborted/max-tokens 必须处理。
   - `assertStreamSuccess(reason, context)`：failure 为 null 返回；否则抛 `StreamResultError`（Error 带 `code` 与 `finishKind`，message `${context}: ...`）。对 error/aborted/max-tokens 三态都抛，杜绝截断写入/失败当成功。
2. `review-aux.ts`：删除本地 stream 类型/streamOf，改从 llm-stream 导入；chunk.reason 走 `assertStreamSuccess(reason,'review model stream failed')`；`PlatformToolsLike` result.error 形状 `{message?:string;info?:{name?:string;code?:string;reason?:string}}`，code 取 `result.error?.info?.code`；旧 `result.error?.code` 不再读取。
3. `curator-model.ts`：删除本地 chunk/streamOf，改用 llm-stream；流 finish 走 `assertStreamSuccess(reason,'curator model stream failed')`；error/aborted/max-tokens 均拒绝，merge-aux 自然继承失败 `{ok:false,reason}`。
4. `subagent-jobs.ts`：`raw` 形状加 `stopReason?:unknown, diagnostic?:unknown`；只有 `stopReason === 'completed'`（真实平台正常值）才接受 structured/output；非 completed 抛 Error message 包含 stopReason 与 diagnostic；缺少 stopReason 也拒绝（fail-closed，真实 SubagentResult 必填）。保持 cancellation/call shape 不变；deep/merge 调用方会把 Job 置 failed，不再当完成。
5. `jobs/manager.ts`：新增局部结构判别 `typedFailure(error): error is {code:string;params?:Record<string,unknown>}`（object && typeof code==='string'）；proposal-stage catch 与主 catch 用其保留 code/params，不再依赖两套 `instanceof`；非 typed 才 `JOB_FAILED`/`JOB_OUTPUT_INVALID`。错误类统一/死兼容清理留给 WP5 后续（G7/G14），本轮只消除跨边界降级。
6. 测试：
   - 改 `tests/platform/review-aux.test.ts`、`curator-model.test.ts` 使用 `platform-fixtures.ts` 真实 `textStream/toolCallStream/finishChunk/llmFailure/toolFailureResult`；断言 error/aborted/max-tokens 拒绝、真实 `error.info.code` 被映射（新增 helper 类型测试）。
   - `subagent-jobs.test.ts` 使用 `subagentResult`：completed structured/text 仍成功；error/aborted/max-tokens/refusal 即使带 structured+output 也 reject；stopReason 缺失 reject。
   - 新增 `tests/jobs/` manager typed error test：stage callback 抛旧 `shared/errors.ts` `new LegacyEvolutionError('PLAN_INVALID',{...})` 时 run.error.code 保留 `PLAN_INVALID` 而非 `JOB_OUTPUT_INVALID`（可用现有 JobManager 测试 fixture 或直接构造）。
   - 回归 `merge-aux` 测试可能用旧 finish string，需更新。
7. 验收：相关测试 + 全量 pass；budget/vault 不涉；更新 PROGRESS WP5 仍进行中（剩余 Jobs lifecycle、config/lifecycle 等）。

## 剩余 WP5

- G8 Jobs/Run lifecycle（取消/超时激活窗口、platform jobs integration、leases）、G7 其它、G11 等。
