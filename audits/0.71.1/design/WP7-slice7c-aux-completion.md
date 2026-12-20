# WP7 Slice 7C 设计：rows/review aux completion 传递真实 trigger/kind 并统一回滚 one-shot

## 读文档 / 定性

- 输入：`02 P1-1`：rows/review.ts aux 分支固定 `review.run({trigger:'cadence'})`，忽略 plan.trigger/kind；`#persistRunOutcome` 只对 trigger==='completion' 回滚失败 one-shot；ports 缺失直接 return、service unavailable/skipped 在 persist 前 return 也不回滚；run 抛错被空 catch 吞掉 → completionFired 留在 true；默认 aux + completion/both 任何失败/缺端口永久失去 completion 复核。
- 目标：rows 传 `plan.trigger` 与 `plan.kind`；aux 入口缺 ports 调 `ackDelivery(sessionId, plan, false)` 回滚 completion one-shot；service.run 在早期 unavailable/skipped 分支也回滚 completion；run 抛错的 rows catch 回滚并记录诊断；已成功 completion run 仍保持 one-shot 用掉。

## 设计

- `rows/review.ts` aux 分支：
  - ports undefined：`review.ackDelivery(sessionId, plan, false)` 后 diagnostics + return（cadence plan 的 ack false 只回滚 completion，无副作用）。
  - `review.run({ sessionId, trigger: plan.trigger, kind: plan.kind, boundary, ports })`。
  - 将 `run` 调用用 `.catch(error => { review.ackDelivery(sessionId, plan, false); diagnostics.record('review',{code:'aux-review-failed', detail}); return null })` 包裹；null return。服务内部 unavailable/skipped 也已回滚；completed 返回 ok true，不触发 catch。
- `domain/review/service.ts` `run()`：
  - `if (ports === undefined || input.boundary === undefined)`: 若 `trigger==='completion'` `this.#debt.rollbackCompletion(input.sessionId)` 再 return unavailable。
  - claim busy (`!claim.claimed || runId undefined`): 若 `trigger==='completion'` rollbackCompletion 再 return skipped。
  - 其余不变（#persistRunOutcome 已有 completed→consume / non-completed completion→rollback）。
- 测试 `tests/ops/rows.test.ts` 追加：
  - config reviewMode aux, memoryInterval 5000, skillInterval 5000, skillReviewTrigger completion, skillReviewCompletionMinToolCalls 1, reviewEnabled true。
  - applyReview；不提供 ports，emit turn1 tool-call skill + turn/end completed turn1；等待短时间（无 review.last）。
  - 提供 agents.get -> { model.current(){provider,model} }，llm.stream yield finish reason `{kind:'error'}`，tools getAll/execute；emit turn2 tool-call skill + turn/end completed turn2；waitFor review.last !== null（若 one-shot 未回滚则不会执行）；解析 review.last：trigger='completion'、kind='skill'、status='failed'。
  - 该测试同时验证 rows 实际传 plan.trigger completion/kind skill 而非 cadence（last JSON 里）。
- 验收：定向 review-service/ops rows tests；全量；budget；WP7 仍进行中（P1-4/P2/P3 剩余）。
