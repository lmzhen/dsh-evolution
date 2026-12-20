# WP7 P2-11 补充验收：aux 父前缀角色/工具证据快照回归，P2-11 关闭

- 日期：2026-12-19；设计：[WP7-P2-11-aux-parent-roles-tools.md](../design/WP7-P2-11-aux-parent-roles-tools.md)
- 状态：**P2-11 完成**（行为修复 + 专项快照回归；原生 tool role 采用有标签 user 投影说明保留）

## 新增测试 `tests/platform/review-aux.test.ts`

`WP7 P2-11: aux parent prefix preserves assistant/user roles and tool-call/tool-result payloads`

- fake llm stream 捕获模型请求 options.messages
- boundary.messages：
  1. user `fix the build`
  2. assistant 对象（raw.message.role='assistant', content text `inspecting` + tool-call block input `{path:'a.ts'}`）
  3. synthetic `{role:'tool-call', name:'read', arguments:'{\"path\":\"a.ts\"}'}`
  4. synthetic `{role:'tool-result', data:{callId:'c1', message:{content:[{type:'text',text:'ERROR: missing export'}]}}}`
- 断言：
  - 请求 messages roles `['user','assistant','user','user']`（assistant 角色保留、不再全部压成一条 user）
  - assistant 文本包含 `inspecting`、`tool-call` 与参数 `a.ts`（非文本 block 不再丢失）
  - 工具调用文本含 `[tool-call read]` 和 `a.ts`
  - 工具结果文本含 `[tool-result]` 和 `ERROR: missing export`
  - 不再出现 `[parent n]` 合并前缀

## 验证（2026-12-19）

- 定向 review-aux.test：**3/3 pass**
- 全量（lab `wp7-p2-11-tests-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.total 41,123/50,000`、`src.maxFile 598/600`、`tests.lines 21,941/55,000`
- 未发布、未打 tag

## 剩余

- tool-result 以带 `[tool-result]` 标签的 user 文本投影完整 JSON 内容（非平台原生 tool role/tool_call_id）；若平台要求原生 tool 消息，后续可在保持角色/内容证据前提下进一步适配
- WP7 剩余：P2-8 剩余项（sessionScoped / activity.maxItems / feedback.path）、P2-9 run outcome 原子持久化、P2-10 rows timing flaky 记录
