# WP7 P2-9 最终验收：review outcome 的 report/state/events 与 run.finish 同一 DB 事务原子提交/回滚

- 日期：2026-12-20；状态：**P2-9 完成**
- 根因：此前 #persistRunOutcome 先 `home.state` 提交 review.state/review.last/report artifact/event，再单独 `home.run.finish`；若后者失败或崩溃，state 已写但 run 残留 running。串行化只解决并发交错，不解决原子性。
- 修改：
  - `src/change/vault-state.ts`
    - `LegacyStatePlan` 新增可选 `finishRun: { runId; status: 'succeeded'|'failed'|'cancelled'|'interrupted'; result?: Record<string,unknown>; owner?: {instanceId,pid} }`
    - NormalizedState 保留 finishRun；normalizeState 校验 shape/status/result plain/owner 类型
    - applyLegacyState：在写 events 前校验 finishRun 对应 run 存在（RUN_NOT_FOUND）、状态 running（RUN_NOT_ACTIVE）、owner 匹配 record.input.ownerInstance/ownerPid（否则 RUN_NOT_ACTIVE reason owner-mismatch）
    - 同一 `vault.db.runTransaction` 内：append state events、legacy.state.tx、updateRun(status,finishedAt,result)、appendEvent('run.finished',{kind:'system'}, payload runId/kind/status + result 中 txId/proposalId/reportId/error/command/progress/parentRunId 摘要)
    - 任一步校验失败抛错 → DB 事务回滚；state meta/artifacts/events/run row 均不落盘
  - `src/domain/review/service.ts` #persistRunOutcome
    - 计算 runResult；在 home.state 输入中带 `finishRun:{runId,status:runStatus,result:runResult,owner}`
    - 删除提交后单独 `home.run.finish(...)` 调用；成功后仅同步内存 debt consume/rollback 与返回；#withStateLock 仍串行整个 outcome
- 回归测试（`tests/review/review-service.test.ts` 新测试）：
  - claim review run；第一次 home.state 带 review.state meta + review.report artifact + finishRun 错误 owner → 拒绝 RUN_NOT_ACTIVE；断言 meta 仍 null、artifact 仍 null、run 仍 running、vault events 计数不变（全回滚）
  - 第二次正确 owner → meta 写入、artifact 可读、run status succeeded、run.finished event payload.reportId=art_atomic_review
- 验证：review-service.test **16/16 pass**；全量（lab `wp7-p2-9-atomic-finish-full.log`）**591/591 pass**（新增1测试）；budget verdict 0（src.change 2,404/5,000、src.domain 17,649/30,000、src.total 41,199/50,000、src.maxFile 598/600、tests.lines 22,030/55,000）。
- 说明：run() 的 aborted 分支仍仅 home.run.finish(cancelled) 不写 state/artifact；该分支无两阶段落盘问题。串行锁保留作并发顺序保证。
