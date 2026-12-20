# WP7 P2-11 设计：aux 冻结父前缀保留角色边界与工具调用/结果内容

- 输入：`02 P2-11`：parentText 只取文本块、所有父消息压成一条 user；tool/call 只计数不进 messages，tool/result 未归一化，aux review 看不到工具结果/技能正文。
- 修改：
  - `platform/tool-events.ts`：SessionFeedKind 增 'tool-result'，normalizeSessionFeedEvent map 加 'tool/result' → 'tool-result'。
  - `rows/review.ts` listener：
    - tool-call 分支在计数同时 push `{role:'tool-call', name, id, arguments: data.arguments ?? data.input ?? data.args}`（保留调用参数）
    - 新增 tool-result 分支：取/建 acc，push `{role:'tool-result', data}`，不改变 toolCalls 计数或 usage；保持 turn-end 前累积
  - `jobs/review-aux.ts`：
    - parentText 识别 synthetic tool-call（`[tool-call name] JSON(args)`）与 tool-result（`[tool-result] JSON(data)`）；assistant content 中非 text block（含 tool-call block/skill_instructions 等）不再丢弃，JSON 序列化保留；
    - createReviewPorts model.next 父前缀改为逐条构造：assistant（raw.role==='assistant' 或 raw.message.role==='assistant'）保留 role:'assistant'，其余 user；不再合并一条 `[parent n]` user；空父消息仍回落提示；review 自己 conversation 历史原样。
- 验收：rows + review-service 24 pass；全量 587 pass；budget rows 1497/1500；P2-11 行为部分修复（未加专门 boundary snapshot 测试、tool-result 以 user 文本标签投影而非平台 tool role；记录剩余）。
