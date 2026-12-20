# WP7 P2-2 设计：review persist / persistRunOutcome CAS STALE 重试按最新快照三方 rebase

- 输入：`02 P2-2`：`#persist` 与 `#persistRunOutcome` 重试读最新 prev 仅用于 expect，payload 仍为初次 stale state，重试覆盖并发更新丢失字段。
- 修复：`domain/review/service.ts` 新增 `rebaseReviewState(baseline, desired, fresh)`：对 turnsSinceMemory/turnsSinceSkill/lastTurn/pendingDebt 逐字段比较 desired 与 baseline；仅 caller 实际改变（dirty）的字段取 desired，未改字段保留 fresh 并发值；pendingDebt 无债时删除。
  - `#persist`：首轮 fresh=baseline；STALE 重试 next=rebase(baseline, desired, normalize(prev))，成功返回实际持久化 next。
  - `#persistRunOutcome`：baseline=this.state(sessionId) 的初读 state，desired 基于 state+owed；attempt>0 对下一次 state 用 rebase(baseline,nextState,fresh) 重建，随后与原 artifacts/events/last meta/run.finish 一步提交不变。
- 验收：review-service + review-model 23 pass；全量 580 pass；budget；PROGRESS 追加。未新增并发注入 STALE 单测（记录剩余）。
