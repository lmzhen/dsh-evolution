# S1 单点批次设计（后端/CLI/解析，10 条）

## 1. 读文档与范围

- 输入：`OPTIMIZATION-PLAN.md` S1（10 条）、`EXECUTION-CHARTER.md`、`TARGET-ARCHITECTURE.md` I3/I6、`REMEDIATION-ANALYSIS.md` 防膨胀约束。
- 原始 finding：02 P2-7/P3-2；03 P-01/R-01；04 P2-12/P3-15；05 F14；07 F07/F08/F15（共 10 个原始编号，其中 05 F14 与 07 F07 为同一个整行折叠空白缺陷）。
- 本批是局部单点修复，不新增共享层/框架、不改配置 schema（除显式错误字段已有类型）、不触碰发布。

## 2. 定性分析与代码事实

| ID | 根因/代码位置 | 最小修复 |
|---|---|---|
| 02 P2-7 | `domain/review/analyzers.ts:137-157` `qualityScoresOf` 把 `deps.usage.allUsage()` 全表传给 `computeQualityScores`，只给 live tree 补空，不删除非 live usage | 复制 usage map 后仅保留 `tree` 中的 skill key；非 live archived/deleted 不再评分/告警 |
| 02 P3-2 | `analyzers.ts:194-208` `health.assessHealth` 失败时 `health.error` 已存在，但 `citations` 仍返回 enabled true / findings[] / 无 error；health switch off 同理 | 当 citations 开启且 health 失败/关闭时把明确 error（`health.error` 或 `health analyzer is disabled`）写入 `citations.error`；不伪造 clean |
| 03 P-01 | `platform/revision-watcher.ts:152-159` `start()` 只 arm timer，首个 `tick()` 把首次读到的 revision 当 baseline 不 invalidate；启动窗口内跨进程修改漏失效 | `start()` 时在真实 Context 上同步读 `contentRevision()` 建立基线（失败走 `#onFailure` 退避），再 arm timer；保留首次 tick 兜底；`resume()` 复用同一逻辑 |
| 03 R-01 | `domain/skills/search-service.ts:153-172` 先全库 AND/OR 回退，最后才应用 allowed filter；允许集内 OR 命中被集外 AND 命中压掉 | 在每次 `engine.search` 结果上先按 allowed 过滤，再判断是否需要 OR 回退；`fallback` 与实际结果同集合 |
| 04 P3-15 | `domain/merge/commands.ts:211-218` doctor 文案固定 “AuxModel 复核未接线”，无视 `status.screening.auxModel.available` | 按真实 availability 输出 `available`/`unavailable` 状态，保留 deterministic screening 与 aux 分层描述 |
| 05 F14 / 07 F07 | `platform/commands.ts:271-275` `runEvolutionCommand` 在 tokenize 前 `rawInput.trim().replace(/\s+/g,' ')`，把引号内多空格/制表符/换行压平；`parseEvolutionLine` 本身已保留引号内字符 | 只 `trim()` 外层空白，保留原字符串给 tokenizer/后续命令；增加 offload heading 与 learn 请求保真测试 |
| 07 F15 | `shared/codec.ts:87-112` `applyChanges` 只有 put/delete/move 分支，所有其它 op（含拼写错误/未知 op）落入 setAttrs 且不校验 attrs | 显式 `setAttrs` 分支并校验 `attrs` 为非 null 非数组对象；未知 op 抛 `EvolutionError('PLAN_INVALID',{reason:'change-op',op})`；保留 put/delete/move 路径 |
| 04 P2-12 | `domain/ops/reachability.ts` 有界样本当完整引用集 → 后续单独处理（跨集合/full reader 改动较大） | 待实现，保留在 S1 未完成清单 |
| 07 F08 | `shared/references.ts:597-635` 按 raw token 整行替换 → 后续按位置 splice 单独处理 | 待实现，保留在 S1 未完成清单 |

## 3. 测试设计（先红后绿）

- `tests/review/`：新增/扩展现有 review 测试：non-live usage 不出现在 `quality.scores`/warned；health failure/disabled 时 `citations.error` 明确，findings 仍为空但不被当 clean。
- `tests/platform/skill-provider.test.ts` 或新 `tests/shared/`：watcher `start()` 立即 baseline；provider.list 在同 revision 记录 R0 → 外部 rev R1 → 首次 `tick()` 必须 invalidate；`start` 读取失败走失败计数/退避。
- `tests/domain/search-service.test.ts`（或现有 search-service 测试）：allowed 集合内仅 OR 命中时返回它并 `fallback:true`，不得被集外 AND 命中压掉。
- `tests/domain/merge-command*.test.ts`：有/无 auxModel 两种 doctor 文本；不要把 `available` 硬编码。
- `tests/platform/commands.test.ts`：`offload demo --heading "A  B"` 经 runEvolutionCommand 传给 handler 的 heading 保持 `A  B`；`learn` 请求多空白不压平；引号内制表符/换行保留。
- `tests/vault/`/`tests/shared/` codec 测试：`applyChanges` 未知 op 抛 `PLAN_INVALID reason=change-op`；`setAttrs` 缺 attrs/非对象同样 `PLAN_INVALID reason=change-attrs`；合法 setAttrs 保持行为。

## 4. 删除/修改清单

- 删除 `runEvolutionCommand` 中全局 `replace(/\s+/g,' ')`（不是仅在调用点补丁）。
- 删除 `qualityScoresOf` 的未过滤 usage 行为；删除 `applyChanges` 的隐式 else。
- 不新增兼容参数/新层；修改控制在现有文件内，净行数小幅变化（须在验收记录）。
- 未完成的两条（04 P2-12、07 F08）留待后续轮次，不伪报 S1 完成；PROGRESS 标 `S1 进行中`。
