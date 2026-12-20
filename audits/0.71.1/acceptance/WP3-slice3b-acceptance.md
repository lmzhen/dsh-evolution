# WP3 Slice 3B 验收：memory.addDatePrefix 使用本地日期

- 日期：2026-12-19；设计：[WP3-slice3b-local-date.md](../design/WP3-slice3b-local-date.md)
- 状态：**Slice 3B 完成**；WP3 仍进行中
- 覆盖：`03 M-04`（P3）

## 修改（`src/domain/memory/memory-service.ts`）

- 新增模块级 `localDate(ms)`：用 `new Date(ms)` 本地 getter `getFullYear/getMonth/getDate` 补零组成 `YYYY-MM-DD`
- `buildPlan` 的 `opts.date` 从 `new Date(now).toISOString().slice(0,10)` 改为 `localDate(now)`
- 不再在正偏移时区凌晨写成前一天 UTC 日期

## 测试

`tests/domain/memory-service.test.ts` 追加：

- 固定时间戳 `new Date(2026,0,2,1,30,0).getTime()`（本地 01:30）
- config `memory.addDatePrefix=true`
- `MemoryService.buildPlan(add dated fact)` → nextContent 以本地 `## YYYY-MM-DD\n` 开头（按本地 getter 计算期望），包含 dated fact
- 既有 memory-service / memory-model 测试全部通过

## 验证（2026-12-19）

- 定向：memory-service + memory-model 测试：**9/9 pass**
- 全量默认测试：**577/577 pass，0 fail，0 skipped**（lab `wp3-slice3b-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,861/50,000`、`src.domain 17,522/30,000`、`src.maxFile 599/600`、`tests.lines 21,679/55,000`
- 未发布、未打 tag

## WP3 剩余

- M-01/M-02 记忆预算/超限注入证据、S-01/S-05 extract 语义、S-03 资源级读证据、M-03 replace 重复、G-01/G-02 健康/图单快照、D-03 preflight blob、H-01 probe detail 等
- 其他 WP 未完成项见 PROGRESS。
