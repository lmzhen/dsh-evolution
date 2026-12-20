# WP7 P2-2 验收：review CAS STALE 重试按最新快照三方 rebase

- 日期：2026-12-19；设计：[WP7-P2-2-review-cas-rebase.md](../design/WP7-P2-2-review-cas-rebase.md)
- 状态：**P2-2 完成**；WP7 仍进行中
- 覆盖：`02 P2-2`

## 修改（`src/domain/review/service.ts`）

- 新增 top-level `rebaseReviewState(baseline, desired, fresh)`：
  - 仅对 desired 与 baseline 不同的字段采用 desired，其余保留 fresh 并发值
  - 字段：turnsSinceMemory / turnsSinceSkill / lastTurn / pendingDebt（无债删除）
- `#persist`：
  - 首轮读 prev 为 baseline；STALE 重试读取最新 prev 并 normalize，next = rebase(baseline, desired, fresh)
  - 成功返回实际持久化 next（不再返回 stale payload）
- `#persistRunOutcome`：
  - baseline = 初读 state；attempt>0 时 nextState = rebase(baseline, desired, normalize(prev.state))
  - 原 artifacts/events/last meta/run.finish 一步提交保持

## 验证（2026-12-19）

- 定向 review-service.test + review-model.test：**23/23 pass**
- 全量（lab `wp7-p2-2-full.log`）：**580/580 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,555/30,000`、`src.total 41,023/50,000`、`src.maxFile 598/600`、`tests.lines 21,765/55,000`
- 未发布、未打 tag

## 剩余

- 未新增注入并发 STALE 的专门回归测试（逻辑经现有 review 全量回归；建议后续补 deferred CAS 测试）。
- WP7 其余：P2-3/4/7/8/9/10/11/12、P3-2/3 等。
