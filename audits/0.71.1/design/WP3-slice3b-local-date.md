# WP3 Slice 3B 设计：memory.addDatePrefix 使用本地日期而不是 UTC ISO 截断

## 读文档 / 定性

- 输入：`03 M-04（P3）`：memory-service buildPlan 用 `new Date(now).toISOString().slice(0,10)` 生成 date；memory-model 注释契约 `Local date`；UTC+8 的本地 00:00–08:00 会写成前一天。目标：本地日期 YYYY-MM-DD（Date 本地字段 getFullYear/getMonth/getDate 补零），不依赖 toISOString。

## 设计

- `domain/memory/memory-service.ts` 新增模块级 `localDate(ms)`：`new Date(ms)` 的本地年/月/日补零 `YYYY-MM-DD`；`buildPlan` 的 opts.date 用 `localDate(now)`。
- 测试 `tests/domain/memory-service.test.ts` 追加：固定时间戳 `new Date(2026,0,2,1,30,0).getTime()`（本地 01:30；在正偏移 TZ 下 UTC 仍前一日），config `memory.addDatePrefix=true`，MemoryService buildPlan add facts 'dated fact' → nextContent 以 `## ${getFullYear}-${pad(month)}-${pad(day)}\n` 开头（按本地 getter 计算期望），不出现 UTC toISOString 日期（若与本地不同）。至少断言与本地期望一致。
- 验收：定向 memory-service/memory tests + full；budget；PROGRESS WP3 更新。
