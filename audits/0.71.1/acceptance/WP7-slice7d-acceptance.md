# WP7 Slice 7D 验收：订阅平台 agent/inbox claimed/discarded 结算 notice 窗口 + result notice 过滤

- 日期：2026-12-19；设计：[WP7-slice7d-inbox-notice.md](../design/WP7-slice7d-inbox-notice.md)
- 状态：**Slice 7D 完成；WP7 全部 P1（P1-1..P1-4）关闭**；其余 P2/P3 仍待
- 覆盖：`02 P1-4`、`02 P2-1`（user/message + inbox 路径的结果通知不再被当 prompt notice）

## 修改

- 新 `src/platform/review-inbox.ts`：`attachReviewInboxEvents(ctx, onEvent)`：
  - 结构 ctx.on 订阅 `agent/inbox/claimed` 与 `agent/inbox/discarded`（平台真实事件；无 Cordis 类型依赖）
  - normalize payload：`agent.session.id`（fallback agent.id）、`message.id/source{kind,form,summary}`、claimed turn
  - listener 异常吞掉（advisory event feed）；返回手动 disposer
- `src/rows/review.ts`：
  - apply 末尾注册 `attachReviewInboxEvents`：回调 `review.noticeEvent(sessionId,event)`
  - user/message 推断分支：构造带原 `summary` 的 source，只有 `isReviewNotice(notice)` 才作为 claimed 送 noticeEvent 并 return；结果通知（summary=REVIEW_RESULT_SUMMARY）不再误触发 notice 窗口/清计数，会作为普通消息进入 acc.messages
- 测试 `tests/ops/rows.test.ts`：
  - harness `ctx.on` 按 event name 收集 `eventListeners`（session/event 仍原 listeners，旧 `h.listeners.length==1` 断言保持）
  - 新增 inject 模式回归：turn1 → 注入 prompt1；发 `agent/inbox/discarded`（agent.session.id=sess-inbox，message=prompt1）→ turn2 再注入 prompt2；发 `agent/inbox/claimed` prompt2 turn3 → turn3 结束后不重复投递；turn4 再注入 prompt3（1→2→2→3）
- 修复了测试中 turn 内容/配置的构造（需与既有 inject cadence 测试一致：substantive user/assistant 文本 + skill tool calls）。

## 验证（2026-12-19）

- 定向：ops/rows + review-service：**19/19 pass**
- 全量默认测试：**563/563 pass，0 fail，0 skipped**（lab `wp7-slice7d-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,767/50,000`、`src.rows 1,483/1,500`、`src.platform 3,975/4,000`（接近上限，后续优先精简）、`src.maxFile 599/600`、`tests.lines 21,386/55,000`
- 未发布、未打 tag

## WP7 剩余（不隐藏）

- 其余 P2/P3：P2-1 的其它路径（如 inbox inserted 重复/结果通知进入 acc 后计数语义）需逐条核对；P2-2..、P3 等 review 报告未完成项。
- 其它 WP：WP1 Slice 2/4B 其余、WP3、WP5 其余（平台 ctx.jobs/续租/可选服务）、WP6、WP8–WP11、S2。
