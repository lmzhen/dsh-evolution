# WP7 Slice 7C 验收：rows/review aux completion 传真实 trigger/kind 并回滚 one-shot

- 日期：2026-12-19；设计：[WP7-slice7c-aux-completion.md](../design/WP7-slice7c-aux-completion.md)
- 状态：**Slice 7C 完成**；WP7 仍进行中（P1-4、其余 P2/P3）
- 覆盖：`02 P1-1`

## 修改

- `src/rows/review.ts` + 新 `src/domain/review/aux-delivery.ts`（为避免 rows 超 1500 预算提取的 aux 投递 glue）：
  - aux 分支改为 `deliverAuxReview(...)`：用 `createReviewPorts(ctx.get('llm'), agent, ctx.get('tools'))`；缺 ports → diagnostics `aux-review-unavailable` + `review.ackDelivery(sessionId, plan, false)` 回滚 completion one-shot。
  - `review.run({ sessionId, trigger: plan.trigger, kind: plan.kind, boundary, ports })`（不再固定 trigger:'cadence'）。
  - review.run 抛错 catch → `ackDelivery(..., false)` 回滚 + `aux-review-failed` 诊断，返回不吞掉 one-shot。
  - 失败/失败通知仍按 `reviewNoticeAllowed` 走 followup/inject advisory。
- `src/domain/review/service.ts` `run()`：
  - ports/boundary 缺失 → 若 trigger==='completion' 先 `rollbackCompletion(sessionId)` 再返回 unavailable
  - claim busy（!claimed/无 runId）→ 若 trigger==='completion' 先 rollbackCompletion 再返回 skipped
  - 其余完成/失败结算路径沿用 `#persistRunOutcome`（completed consume；non-completed completion rollback）
- 测试 `tests/ops/rows.test.ts` 追加：
  - aux + skillReviewTrigger=completion + minToolCalls=1；turn1 无 ports → completion 计划回滚，无 review.last
  - 提供 live agent/llm（finish reason `{kind:'error'}` 失败）/tools；turn2 completed 边界 → 重新触发并持久化 review.last
  - 断言 review.last trigger='completion'、kind='skill'、status='failed'、success=false（证明 rows 不再固定 cadence）

## 验证（2026-12-19）

- 定向：ops/rows + review-service：**18/18 pass**
- 全量默认测试：**562/562 pass，0 fail，0 skipped**（lab `wp7-slice7c-full2.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,716/50,000`、`src.rows 1,479/1,500`（提取后回落）、`src.domain 17,464/30,000`、`src.maxFile 599/600`、`tests.lines 21,337/55,000`
- 未发布、未打 tag

## WP7 尚未完成

- P1-4：inject notice 被 discarded/被拒 step 后永久卡死（平台 inbox 事件接线）
- 其余 P2/P3（P2-1 结果通知被误认提示、P2-2 等）
- 其它 WP：WP1 剩余、WP3、WP5 其余、WP6、WP8–WP11、S2。
