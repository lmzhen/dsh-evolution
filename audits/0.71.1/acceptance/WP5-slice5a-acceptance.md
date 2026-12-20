# WP5 Slice 5A 验收：平台 LLM/Subagent 结果判定统一

- 日期：2026-12-19；设计：[WP5-slice5a-platform-results.md](../design/WP5-slice5a-platform-results.md)
- 状态：**Slice 5A 完成**；WP5 整体进行中（Jobs lifecycle、可选服务生命周期、usage 累计、错误类统一等剩余）
- 覆盖：`04 P1-02`（finish.reason 对象）、`04 P1-03`（stopReason）、`05 F01`、`07 F02`、`07 F04`、`07 F10`、`02 P2-6`、`R-11`（review-aux）；`02 P2-5` 的 error/aborted/max-tokens 判定部分（usage 累计仍待）

## 修改

- 新增 `src/platform/llm-stream.ts`：
  - 单一 `streamOf`/`StreamChunkLike`/`finishFailure`/`assertStreamSuccess`（真实 `FinishReason` 对象联合；error/aborted/max-tokens 统一抛带 `finishKind/code` 的 `StreamResultError`；stop/tool-calls/扩展 kind 不误判）。
- `src/jobs/review-aux.ts`：
  - 删除本地 stream 类型/streamOf；finish 走 `assertStreamSuccess`（含 max-tokens，不再写回截断/吞失败）；
  - 工具结果错误码改读真实 `result.error.info.code`（不再读 `error.code`）。
- `src/platform/curator-model.ts`：删除本地 stream 类型/streamOf，改用 llm-stream；error/aborted/max-tokens 均拒绝；`merge-aux` 复用该端口自然受益。
- `src/jobs/subagent-jobs.ts`：读取 `SubagentResult.stopReason`；仅 `completed` 接受 structured/output，error/aborted/max-tokens/refusal/缺失 stopReason 一律 reject（带 diagnostic），部分输出不再被当成功。
- `src/jobs/manager.ts`：proposal-stage/主 catch 改为结构判别 `{code:string, params?}`，旧 `shared/errors.ts` typed error 的 `PLAN_INVALID/PROTECTED/STALE` 不再被降级成 `JOB_OUTPUT_INVALID/JOB_FAILED`（两套错误类完全合并仍留 WP5 后续）。
- 测试：新增 `tests/platform/platform-results.test.ts`（4 tests：FinishReason 对象分类、review/curator 拒绝 error/aborted/max-tokens、真实 error.info.code、subagent non-completed/missing 拒绝）；更新旧平台 fixture（review-aux/curator-model/merge-aux/commands/subagent-jobs/merge row/ops rows）用真实对象/stopReason；无生产兼容字符串分支。

## 验证（2026-12-19）

- 定向：`platform-results` + `review-aux` + `curator-model` + `merge-aux` + `subagent-jobs` + merge row + ops rows：**全部通过**（核心新/相关 9 tests）。
- 全量默认测试（lab `wp5-slice5a-full.log`）：**546/546 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,501/50,000`、`src.platform 3,927/4,000`（接近上限，后续需精简/提取）、`src.jobs 851/1,000`、`src.maxFile 599/600`、`tests.lines 20,961/55,000`。
- 未发布、未打 tag。

## 尚未完成（不隐藏）

- `02 P2-5` 的 **usage chunk 累计**仍未接入 Review/Curator 结果（错误/中止/截断已修，usage 统计仍丢失）；
- `07 F14/04 P3-16` 的两套 `EvolutionError` 类仍未合并（本轮只修跨边界 typed 降级）；`src.platform` 接近 4000 预算，合并时需减少重复而非堆 helper；
- WP5 其余：G8 Jobs/Run 生命周期（取消/超时激活窗口、平台 `ctx.jobs` 整合、lease/heartbeat）、可选服务 apply 快照/late provide、runtime 卸载顺序、session projection 等（R-05/R-08/R-09/R-15/R-11 中部分未动）；
- WP1 Slice 2、4B 其余；WP3–WP11、S2。
