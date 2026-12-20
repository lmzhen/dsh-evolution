# WP3 D-01 部分验收：删除从未接线的 SkillBodyMap 快捷路径，技能读证据只保留 DB 比较唯一实现

- 日期：2026-12-20；状态：**D-01 部分完成**（SkillBodyMap/bodyMap 死码已清；scopeKey 幽灵参数、use 计数残留等其余 D-01 子项仍未清，不计全部关闭）
- 依据：全仓 grep `SkillBodyMap`/`bodyMap` 仅定义于 tool-events、tool-evidence 类型与测试；rows/skill-authoring buildToolEvents 从未传 bodyMap，所有生产证据实际走 DB `readSkill` 比较。
- 修改：
  - `src/platform/tool-events.ts`：删除未使用 `sha256Hex` import；删除 `SkillBodyMap` class（LRU/TTL provider body hash 映射，约45行）
  - `src/platform/tool-evidence.ts`：删除 `type SkillBodyMap` import 与 ToolEventsDeps.bodyMap 可选端口；recordSkillRead 只保留 DB readSkill current.body === envelope.body 精确比较（`matched` 命中 current hash），无缓存双路径；更新文件头注释不再承诺 provider short cache
  - `tests/platform/tool-events.test.ts`：移除只测试死 SkillBodyMap 的用例与 NEW_HASH 常量（测试数 −1）；其余 DB 比较/skill tool/name invocation/PTC/support 证据回归全保留通过
- 验证：tool-events.test 8/8 pass；全量（lab `wp3-d01-skill-bodymap-cleanup-full.log`）**589/589 pass**（590→589 移除1死测试）；budget verdict 0（src.platform 3,855/4,000、src.total 41,074/50,000、src.maxFile 598/600、tests.lines 21,984/55,000）。
- 剩余 D-01：scopeKey 通过 spread 传给不读它 service 的幽灵参数；use kind 无生产者的兼容残留与文档。后续清理需读 provider/usage 上下文。

## 追加（2026-12-20 Round 202）：移除 scopeKey 幽灵参数

- `src/rows/skill-search.ts`：删除 agent.id/session.id → scopeKey 的计算；`service.search(..., { cwd })` 不再 spread `scopeKey`（SearchService 的 SkillSearchRequestOptions 只声明 cwd/allowedSkillKeys）
- `src/domain/skills/search-service.ts` 文档 `@param options` 改为 cwd view + optional allow list/policy layers，不再承诺 scopeKey 裁剪
- 回归：rows/skill-search.test 4/4 pass、domain/search-service.test 7/7 pass；全量（lab `wp3-d01-scope-key-cleanup-full.log`）**589/589 pass**；budget verdict 0（src.rows 1,491/1,500、src.domain 17,649/30,000、src.total 41,073/50,000、src.maxFile 598/600、tests.lines 21,984/55,000）。
- 剩余 D-01：`use` kind 无生产者兼容残留及文档。仍未全部关闭。

## 追加（Round 207）：删除无生产者的 `use` UsageMutationKind，D-01 完成

- 依据：全仓 tests/src grep 无 `kind:'use'` 的实际 mutation 调用；UsageService mutation 的 `'use'` 分支只增 `use_count`/`last_used_at`，1.0 无生产者。
- 修改：
  - `src/domain/skills/usage-service.ts`：`UsageMutationKind` 移除 `'use'`；删除 `case 'use'` 分支（use_count++/last_used_at/iso）；`#sessionAllows` 注释同步移除 use 列举
  - 保留：`usage-model` 的 `use_count`/`last_used_at` 字段归一化/默认、quality/lifecycle/skill-service 读使用——用于读取历史迁移 usage 行与已存在计数（非新生产路径，避免迁移数据失真）
  - `tests/domain/usage-service.test.ts` 用例标题移除 `/use/`（未修改测试断言；原测试本就不调用 use mutation）
- 验证：usage-service*.test **6/6 pass**；全量（lab `wp3-d01-remove-use-kind-full.log`）**589/589 pass**；budget verdict 0（src.domain 17,643/30,000、src.total 41,066/50,000、src.maxFile 598/600、tests.lines 21,984/55,000）。
- D-01 三项清理完成：SkillBodyMap 死缓存删除、scopeKey 幽灵参数删除、use mutation kind 无生产者删除（历史 use_count 只读兼容保留并说明）。
