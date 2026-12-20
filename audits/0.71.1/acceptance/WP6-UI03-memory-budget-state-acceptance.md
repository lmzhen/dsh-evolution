# WP6 UI-03 验收：记忆页按 tokenLimit 选择 token/字符预算与进度条，完整映射 over-limit/external/oversized 状态

- 日期：2026-12-20；状态：**UI-03 实现完成（client/i18n 既有测试；未新增挂载级 view 测试）**
- 根因：MemoryPane 把 data.limit（已可能是 tokenLimit）当字符上限，只比较 data.chars > limit；token 模式默认 limit=800 会把 chars 当字符与800比较并显示“字符”；stateTone/ MEMORY_STATES 漏真实 over-limit/external/oversized，透出英文且无错误 tone；over 由 chars 猜测而非服务端 state。
- 修改 `src/client/views/memory.ts`：
  - stateTone：ok/empty/canonical→ok；warn→warn；over/over-limit/external/oversized/unavailable→error；其余 unknown
  - MEMORY_STATES 补齐 over-limit/external/oversized（已有 ok/warn/over/unavailable/unknown/empty/canonical 保留）
  - MemoryPane：
    - tokenMode = tokenLimit !== undefined && >0；limit=tokenMode?tokenLimit:(data.limit>0?data.limit:undefined)；used=tokenMode?data.tokens:data.chars
    - over = data.state==='over'||'over-limit'（服务端 state 唯一来源，不再用 chars>limit 推导）
    - budgetText：无 limit→none；tokenMode→memory.budget.tokens({used:tokens,limit})；否则 memory.budget.chars({used:chars,limit})
    - facts：budget 行按上述单位；tokenMode 下不再重复显示一个“Estimate tokens”行；char 模式保留估算 tokens used 辅助行
    - state 行超限差值只用 over && limit defined && used>limit → n=used-limit（token 模式为 tokens 差值）
    - BudgetBar used/limit/label 按 tokenMode：token 模式 used=tokens limit=tokenLimit label=memory.tokens.label；char 模式 used=chars limit=charLimit label=memory.budget
    - 超限 notice 同规则用 used-limit
  - `src/client/i18n/catalog.memory.ts`：新增八语 memory.state.over-limit / external / oversized 键（中文=超出上限/外部编辑/文件过大；英文=Over the limit/External edit/File too large 等八语）
- 验证：client tests **79/79 pass**（含 i18n coverage）；全量（lab `wp6-ui03-memory-budget-full.log`）**592/592 pass**；budget verdict 0（src.client 7,063/7,500、src.total 41,106/50,000、src.maxFile 598/600、tests.lines 22,017/55,000）。
- 备注：未新增 MemoryPane 挂载断言（隐藏 state/token fixture 尚缺），已按服务端 MemoryReadView 多态语义实现；建议后续 view ack fixture 回归。
