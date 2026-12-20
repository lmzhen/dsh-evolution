# WP3 Slice 3E 验收：memory replace 拒绝制造重复条目

- 日期：2026-12-19；设计：[WP3-slice3e-memory-replace-duplicate.md](../design/WP3-slice3e-memory-replace-duplicate.md)
- 状态：**Slice 3E 完成**；WP3 仍进行中
- 覆盖：`03 M-03`（P2）

## 修改（`src/domain/memory/memory-model.ts` `applyMemoryBatch`）

- replace 分支在生成 `entryBody` 后、写入 working 前检查：
  - `working.some((entry, index) => index !== matchIndex && dedupeKey(entry, opts.addDatePrefix === true) === body)`
  - 命中则 `fail('PLAN_INVALID', position)`，不修改 working，避免 replace 产生与另一条相同的重复条目
- add 的去重逻辑、currentEntries `new Set`、预算/usage 计算未改；replace 后规范化正文不再可能新增重复，展示 entries 与真实存储/预算一致
- 非法重复替换被显式拒绝而非静默 noop

## 测试

`tests/domain/memory.test.ts` 追加 `WP3 memory replace rejects creating a duplicate of another entry`：

- raw `alpha\n§\nbeta\n`，replace old_text=alpha facts=beta → `ok:false`、`code:'PLAN_INVALID'`、position 1、entries 仍 `['alpha','beta']`
- 正常 replace alpha→gamma → ok:true、nextContent `gamma\n§\nbeta\n`、entries 无重复
- 既有 memory-model/memory-service 共 10 tests 全部通过

## 验证（2026-12-19）

- 定向：memory.test + memory-service.test：**10/10 pass**
- 全量默认测试：**578/578 pass，0 fail，0 skipped**（lab `wp3-slice3e-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,863/50,000`、`src.domain 17,524/30,000`、`src.maxFile 599/600`、`tests.lines 21,693/55,000`
- 未发布、未打 tag

## WP3 剩余

- M-01/M-02 记忆预算/超限注入证据、S-03 资源级读证据、G-01/G-02 健康/图单快照、D-03 preflight blob、H-01 probe detail 等
- 其他 WP 未完成项见 PROGRESS。
