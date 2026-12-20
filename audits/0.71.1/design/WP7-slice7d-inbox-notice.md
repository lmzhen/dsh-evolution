# WP7 Slice 7D 设计：订阅平台 agent/inbox claimed/discarded，结算 notice 窗口（含 P2-1 result notice 过滤）

## 读文档 / 定性

- 输入：`02 P1-4`：rows/review 只在 agent.inject 成功后发 inserted、在 session/event user/message 推断 claimed；平台 `agent/inbox/claimed` 与 `agent/inbox/discarded` 从未订阅 → discarded / 被拒 step 后 book.notice 永远残留，noticeOutstanding 阻断所有后续 cadence/completion 投递直到重启。`02 P2-1`：user/message 分支丢 source.summary，结果通知（summary=REVIEW_RESULT_SUMMARY）被构造为 review notice，误清计数/跳 completion。
- 平台源码：runtime-types `agent/inbox/claimed(payload {agent,message,turn})`、`agent/inbox/discarded(payload {agent,message})`；agent.session.id 是会话 id；listener 在 Cordis ctx.on 注册；claimed 后若 proposed step 被拒不会再有 user/message/discarded，因此 claimed 事件本身必须让 turnEnd 结算。
- 目标：rows 注册两个 inbox 事件，按 agent.session.id 映射 session、透传完整 message（id/source{kind,form,summary}）；claimed 的 turn 传入；discarded 立即 noticeEvent discarded（service 会 settle+持久化）。user/message 推断保留为测试/兼容，但传完整 summary 且只有 isReviewNotice 才当 notice，否则当普通用户消息保留在 acc.messages。

## 设计

- 新 `src/platform/review-inbox.ts`：`attachReviewInboxEvents(ctx, onEvent)`：结构 ctx.on（不依赖 Cordis 类型）；订阅 `agent/inbox/claimed`、`agent/inbox/discarded`；normalize payload：agent.session.id 或 agent.id；message.id/source kind/form/summary；claimed turn number；listener 异常吞掉（advisory event feed）；返回手动 disposer。rows budget 1479/1500 紧，逻辑放 platform（3928/4000，新增约40行仍 <4000）。
- `rows/review.ts`：
  - import `attachReviewInboxEvents`、`isReviewNotice`；apply 末尾注册，回调 `void review.noticeEvent(sessionId,event).catch(()=>{})`。
  - user/message 分支：构造带 summary 的 source notice；仅当 `isReviewNotice(notice)` 才 `noticeEvent claimed` 并 return；结果通知/非 review 消息落入普通 messages/tool 计数（P2-1）。
- 测试 `tests/ops/rows.test.ts`：扩展 harness `on` 按 event name 保存 `eventListeners`（保持 session/event listeners 原样，兼容 h.listeners.length==1 断言）；新增 test：
  - inject 模式 turn1 → 注入 prompt1；发 `agent/inbox/discarded` agent.session.id=sess-inbox, message prompt1 → 窗口释放；turn2 → 再次注入 prompt2。
  - 发 `agent/inbox/claimed` prompt2 turn:3；turn3（同 turn）结束后不重复投递；turn4 后投递 prompt3。
  - 断言注入次数 1→2→2→3。
- 验收：定向 ops/rows + review-service；全量；budget；WP7 P1-4/P2-1 关闭（其余 P2/P3 仍在）。
