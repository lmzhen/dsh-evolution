# WP8 Slice 8D 设计：consolidate allowBundled 投影给授权矩阵

## 读文档 / 定性

- 输入：`04 P2-13`：`domain/curator/run.ts` 在 pruneBuiltins && bundledNames.includes(from) 时给 consolidate 传 allowBundled:true；`consolidate.ts` 写进 meta.consolidate.allowBundled；`change/vault-home.ts #legacyProtection` 仅从 `meta.archive.allowBundled` 投影 skill.archive，不读 consolidate → 系统 curator 合法剪内置合并仍 PROTECTED bundled。
- 目标：`#legacyProtection` 对 `skill.consolidate` 读取 `meta.consolidate.allowBundled === true` 并设置保护矩阵 `allowBundled:true`；authorizer 仍要求 system actor 才允许 bundled archive（policy 现有规则不放宽）。用户/其他 actor 即使带 plan meta allowBundled 也由 authorizer actorType 检查拒绝。

## 设计

- `vault-home.ts #legacyProtection`：`const consolidate = (plan.meta as { consolidate?: { allowBundled?: unknown } }|undefined)?.consolidate`；`allowBundled = (plan.kind==='skill.archive' && archive?.allowBundled===true) || (plan.kind==='skill.consolidate' && consolidate?.allowBundled===true)`。
- 测试 `tests/curator/consolidate-policy.test.ts` 追加：
  - seed umbrella/src-a；rawWrite `markers/src-a/.bundled` ''（或 `.bundled` marker path 正确形式参见 archive tests；若 marker 需要通过 rawWrite 写空文件）
  - `build(f,{actor:{type:'system',id:'curator'},origin:'system',allowBundled:true})` → f.home.apply(plan) 成功，src-a 归档、umbrella 含 Lesson A
  - 另一个 fresh fixture：不带 allowBundled 的 system build/apply → 抛 PROTECTED bundled（保护仍在）。
- 验收：定向 consolidate-policy tests + curator tests + 全量；budget；PROGRESS WP8 更新。
