# WP3 Slice 3E 设计：memory replace 拒绝制造重复条目，保持 entries/预算与真实内容一致

## 输入 / 定性

`03 M-03（P2）`：applyMemoryBatch 读入时 new Set 去重、add 去重，但 replace 直接 `working[matchIndex]=entryBody`，可与另一条相同 → nextContent 含重复（`beta\n§\nbeta`）；MemoryService.read/write 展示侧再 Set 去重，chars/tokens 与存储不一致；remove 对重复只删第一条。目标：replace 新正文若等于另一条已有条目（按 dedupeKey 规则比较 index≠matchIndex，支持 addDatePrefix）则显式失败 PLAN_INVALID（position），不写重复；add 去重/现有行为保留；读入 currentEntries 已 Set；replace 后无重复不变量。

## 设计

- `memory-model.ts` applyMemoryBatch replace 分支计算 entryBody 后：
  - `if (working.some((e, idx) => idx !== matchIndex && dedupeKey(e, opts.addDatePrefix === true) === body)) return fail('PLAN_INVALID', position)`
  - 再 `working[matchIndex] = entryBody`
- 测试 `tests/domain/memory.test.ts` 追加：
  - `applyMemoryBatch({raw:'alpha\n§\nbeta\n', operations:[{action:'replace',old_text:'alpha',facts:'beta'}], opts:{target:'memory',...LIMITS,date:'2026-12-19'}})` → `ok:false`, code PLAN_INVALID, position 1, entries 保持 ['alpha','beta']；
  - 正常 replace 到新值 ok:true 且 nextContent 无重复、usageOf(entries) 与真实 render 一致（existing regression）。
- 验收：定向 memory tests + full；budget；PROGRESS WP3 更新。
