# 0.81.0 独立审查记录（只关注 P0/P1）

- 审查者：上下文独立子智能体 `principles-reviewer`（单独上下文，不共享主会话历史；只读，不修改文件）。
- 审查口径：开发者明确要求——①前缀缓存复用严格；②存储增速有界（程度）；③父会话插入只在必要时且简短/直接/有效（程度）；与三性质无关且不损伤它们的现有 AUX 功能可保留；后续只修 P0/P1，不做 P2/风格过度修正。

## Round 1（2026-12-29）：FAIL

- **性质 1（严格前缀）**：代码路径成立（`review-request.ts` 原样重放父消息/父 assistant reasoning+replayState、developer tool-addition+toolHistory、无 system 覆盖；`platform/review-aux.ts` 删除文本重建；`executor.ts` 完整目录 offer + 执行时 allowlist；与平台 `projectToolUpdates`/`BlockAssembler`/`agent.ts` 请求构造核对一致）。未发现残留 `parentText`/`assistantRequestText`/`llm-messages`。
- **P0×1（通知回合早退可被平台注入 user 上下文绕过）**：
  - 证据：`domain/review/turn-pipeline.ts:106-114,144` 把任意非 notice 的 user 消息（含 `skill-catalog`/`time-context`/`runtime-context`，带 `source.form`）置 `userObserved=true` → `noticeTurn = noticeObserved && !userObserved` 变 false → `auto-delivery.ts:47` 早退失效 → `service.ts:341-342/365-392` 立刻用 retained `pendingDebt`（或 completion one-shot）重新规划 aux 复核。
  - 触发条件：复核失败/部分完成后，通知回合的平台 pre-step 注入上下文（例如 aux 复核修改技能描述导致 `skill-catalog` 摘要变化；`time-context.refreshIntervalMs=0`；runtime-context sections 变化）。
  - 审查者内联复现：`result notice + skill-catalog` → `noticeTurn:false,userObserved:true`，随后 `deliverCompletedTurn` 走 `turnEnd+push`。
- **P2（本轮不修，按用户要求只关注 P0/P1）**：失败通知保留模型错误原文（截断 160 字符）入父会话；`createReviewPorts` additions 默认 `[]` 与 executor 固定 offer 不一致；max-tokens 剪枝分支因 `assertStreamSuccess` 先抛而不可达；`aux-queue` 既有“后推覆盖前未取走计划”语义；预算余量紧。

## 修复（P0）

- `packages/evolution/src/domain/review/turn-pipeline.ts`：新增 `messageSourceOf` / `isPlatformContext`；`userObserved` 仅在非平台上下文 user 消息时置位；带 `source.form` 的上下文与已知 `runtime-context`/`skill-catalog`/`time-context` 不算真实输入（仍保留在 messages/userChars，不影响既有 cadence 统计）；`noticeTurn` 公式不变。
- 新增负例：`tests/review/model-whitelist.test.ts`（result notice + skill-catalog 上下文 → noticeTurn 仍 true、userObserved false；真实用户 source.kind:'user' → false；混合真实用户 → false）；`tests/ops/rows.test.ts`（result notice + skill-catalog 上下文 + `skillReviewTrigger:'both'` → 0 次模型调用、无 review.last/state 写入）；`tests/review/aux-queue-concurrency.test.ts`（prefix 透传）；`tests/platform/review-aux.test.ts`（capture 抛错返回 undefined 而不跳过 turnEnd）。
- 顺带边界收紧（不扩展功能）：`aux-delivery.ts` 白名单下冻结请求头缺路由 → `route-unavailable` skip；`model.ts` `reviewNoticeText` detail 与 status 同词时省略重复；测试夹具父 developer messageId 与 toolHistory 对齐。
- 修复后本地验证：定向 68/68 pass；全量 **664/664 pass**（262,707 ms）；G01–G08 **8/8 PASS**；最终 0.81.0 包隔离真机成功路径 trace cacheRead 13,056/14,336，失败路径（`both`+`reviewTimeoutMs=1`）通知 1 次且 20s 内无二次 review、pendingDebt 保留；证据见 `IMPLEMENTATION-EVIDENCE.md` 与 `evidence/`。

## Round 2（复审）：PASS

- 结论：**上轮 P0 已关闭；本次修复未引入新的 P0/P1。**
- P0 关闭证据（审查者复核）：`domain/review/turn-pipeline.ts:63-74` 的 `messageSourceOf`/`isPlatformContext` 与 `:124` 的 `userObserved` 条件生效（`userChars`/`messages` 仍保留、`:156` noticeTurn 公式不变）；审查者用当前源码复跑 result notice + `skill-catalog` / `time-context` / `runtime-context` 均得到 `noticeTurn:true,userObserved:false`，真实用户 `source.kind:'user'` 仍为 `noticeTurn:false,userObserved:true`；平台生产 pre-step 注入源（tool-skill/time-context/runtime-context/agent-instructions/todo-reminder 等）均带 `form`，复核自身改动触发的目录刷新不会绕过守卫。负例测试 `tests/review/model-whitelist.test.ts`、`tests/ops/rows.test.ts`（trigger both 下 notice+skill-catalog 回合 0 模型调用/无状态写入）通过；审查者复跑相关 5 个测试文件 31/31 PASS、G01/G02 PASS；核对全量日志 664/664、G01–G08 8/8 与真机证据（成功 trace cacheRead 13,056/14,336；失败后仅 1 个 failed run、pendingDebt 保留、无第二次复核）。
- 残余边界（审查者明确不作为本轮 P0/P1）：`isPlatformContext` 仍认“带 `form` 或三个已知 kind”；少数外部事件触发且无 `form` 的 stock 注入源（`schedule`、`working-directory`、`user-approval`、`cordis-host-runner`、实验性 hooks 上下文）只有恰好与结果通知同回合被 claim 时才可能让 noticeTurn=false，每次需要新的外部事件，不构成自激/无界增长；如需“任何平台注入都不算真实输入”的硬语义，可改为仅 `source.kind:'user'`（及 `/skill-invocation` 的用户手势）计为真实输入，属于后续口径。通知回合的 assistant 回复仍入父会话历史（长度由父模型决定）；失败无额外熔断；P2 未修项见 Round 1。
