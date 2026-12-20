# WP8 Slice 8D 验收：consolidate allowBundled 投影到保护矩阵

- 日期：2026-12-19；设计：[WP8-slice8d-consolidate-bundled.md](../design/WP8-slice8d-consolidate-bundled.md)
- 状态：**Slice 8D 完成**；WP8 仍进行中
- 覆盖：`04 P2-13`

## 修改（`src/change/vault-home.ts` `#legacyProtection`）

- 新增读取 `plan.meta.consolidate.allowBundled`
- `allowBundled` 投影条件扩展为：
  - `(plan.kind==='skill.archive' && meta.archive.allowBundled===true) || (plan.kind==='skill.consolidate' && meta.consolidate.allowBundled===true)`
- authorizer 规则未放宽：bundled archive 仍要求 `allowBundled===true && actorType==='system'`；用户/其他 actor 的 plan meta 不能绕过
- 系统 curator 剪内置来源的 consolidate 计划现在能通过保护矩阵

## 测试

`tests/curator/consolidate-policy.test.ts` 追加：

- seed umbrella/src-a，rawWrite `markers/src-a/.bundled` ''
- system actor/origin 但无 allowBundled → apply 拒绝 `PROTECTED`，src-a 仍存在
- system actor/origin + allowBundled:true → apply 成功 kind=`skill.consolidate`，src-a 归档、umbrella 含 Lesson A

## 验证（2026-12-19）

- `consolidate-policy.test.ts`：**7/7 pass**
- 全量默认测试：**571/571 pass，0 fail，0 skipped**（lab `wp8-slice8d-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,794/50,000`、`src.change 2,355/5,000`、`src.maxFile 599/600`、`tests.lines 21,543/55,000`
- 未发布、未打 tag

## WP8 剩余

- P2-06 Curator 旧快照写回、P2-07 Maintenance cancel/timeout、P2-08 heartbeat/fencing、P2-09 TTL 一致性、P2-10 runId、P2-11 队列截断、P2-12 reachability 等
- 其他 WP 未完成项见 PROGRESS。
