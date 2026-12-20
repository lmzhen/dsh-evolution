# WP7 P2-11 部分验收：aux 父前缀保留角色与工具调用/结果

- 日期：2026-12-19；设计：[WP7-P2-11-aux-parent-roles-tools.md](../design/WP7-P2-11-aux-parent-roles-tools.md)
- 状态：**P2-11 主要行为已修（部分验收）**；未补 snapshot 专项测试、tool-result 仍以 user 文本标签投影，未宣称完全关闭

## 修改

- `src/platform/tool-events.ts`：SessionFeedKind 增 `tool-result`；映射 `'tool/result'` → `'tool-result'`
- `src/rows/review.ts`：
  - tool-call 分支计数同时 push synthetic `{ role:'tool-call', name, id, arguments: data.arguments ?? data.input ?? data.args }`
  - 新增 compact tool-result 分支：push `{ role:'tool-result', data }` 到当前 acc；不影响 toolCalls/usage/债务
  - rows 文件 1497/1500 上限内
- `src/jobs/review-aux.ts`：
  - `parentText` 识别 synthetic tool-call → `[tool-call name] JSON(arguments)`；tool-result → `[tool-result] JSON(data)`（含完整工具结果/技能正文内容）
  - assistant content 的非文本 block（type 非 text，例如 tool-call 结构）改为 JSON.stringify 保留而非丢弃；text block 仍原文
  - `createReviewPorts.model.next` 父前缀逐条生成 messages：assistant（raw.role 或 raw.message.role==='assistant'）保留 `role:'assistant'`，其余 `role:'user'` 并带工具标签；不再把全部前缀合成一条 `[parent n]` user 文本
  - 空父消息回落原提示；review 自身 conversation turns 历史格式不变

## 验证（2026-12-19）

- 定向 rows.test + review-service.test：**24/24 pass**
- 全量（lab `wp7-p2-11-full.log`）：**587/587 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,644/30,000`、`src.rows 1,497/1,500`、`src.total 41,123/50,000`、`src.maxFile 598/600`、`tests.lines 21,909/55,000`
- 未发布、未打 tag

## 剩余

- 未新增带工具结果/加载技能的 aux boundary snapshot 专项测试（记录）
- tool-result 以带 `[tool-result]` 标签的 user 消息投影（保留完整内容），未使用平台 `role:'tool'`/tool_call_id 原生结构；如需严格原生 tool role 需按平台 API 再验证
- P2-8 剩余（sessionScoped/activity.maxItems/feedback.path）、P2-9 原子结果、P2-10 小项/rows timing flaky 等仍待
