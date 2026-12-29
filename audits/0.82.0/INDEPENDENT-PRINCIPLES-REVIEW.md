# 0.82.0 Review 前缀不变量与文本完成协议独立审查

- 日期：2026-12-29
- 审查角色：上下文独立子智能体（只读审查；唯一新建文件为本结论）
- 仓库：`D:\dsh\dsh-evolution-1.0`，分支 `evolution-1.0`，审查对象为当前未提交改动（工作树）
- 权威设计：`audits/0.81.0/ROOT-FIX-DESIGN-PROBE.md` §1.1（前缀不变量、文本完成协议、`cacheMiss`/`cacheReuseRatio`）
- 平台事实核对源：`D:\dsh\_lab\dsh-040-rc1-source`（DSH 0.4.0-rc.1）
- 结论：**PASS — no P0/P1 found**（无 P0/P1 缺陷；下列 P2 观察项不阻塞，建议随发布顺手处理）

## 1. 审查范围

审查期间工作树被主会话并发更新（版本 0.81.0 → 0.82.0、freeze/expiry/gates/gen-registry、`install-scope.ts`、`tests/client/contract.test.ts`、文档）。本审查的 review 修复源码全部在这一轮并发更新之前定稿并保持未变（相关文件 mtime 为 2026-12-29 11:32；SHA-256 见 §6）。

- 审查时完整工作树 diff：32 个文件，+276 / −258（`git diff --shortstat`）。
- 本审查核心（review 修复源码）：11 个文件，+92 / −151：
  - `packages/evolution/src/domain/review/executor.ts`
  - `packages/evolution/src/domain/review/report.ts`
  - `packages/evolution/src/domain/review/service.ts`
  - `packages/evolution/src/domain/review/turn-pipeline.ts`
  - `packages/evolution/src/domain/review/auto-delivery.ts`
  - `packages/evolution/src/domain/review/aux-queue.ts`
  - `packages/evolution/src/domain/review/aux-delivery.ts`
  - `packages/evolution/src/platform/review-aux.ts`
  - `packages/evolution/src/platform/review-request.ts`
  - `packages/evolution/src/rows/review.ts`
  - `packages/evolution/src/shared/review-prompts.ts`
- 相关测试：8 个文件，+162 / −85（`tests/review/{review-executor,review-service,aux-delivery,model-whitelist}.test.ts`、`tests/platform/review-aux.test.ts`、`tests/contracts/platform-fixtures.test.ts`、`tests/ops/rows.test.ts`、`tests/client/contract.test.ts`〔仅版本字面量，由并发版本升级引入〕）。
- 文档：`docs/configuration.md`、`docs/features.md`、`packages/evolution/README.md`（+7 / −7）。
- 并发元数据/门禁（非本审查缺陷面，只核对未引入运行时/类型错误）：根与三包 `package.json`、`packages/evolution/src/client/workbench/settings/install-scope.ts`、`packages/scripts/{expiry-registry.json,freeze/ledgers.json,gates.json,gen-registry.json,_lib/release-common.mjs}`。

## 2. 审查方法

1. 逐行阅读工作树中的 review 源码与测试 diff（`git diff`、当前文件全文），对照设计 §1.1 四条实现方向。
2. 对照平台源码核实事件/类型/投影事实，而非只信测试 mock：
   - `assistant/message` 事件 data 携带 `usage`：`packages/core/agent-loop/src/agent.ts:578-587`（`usage: live.usage`），`assistant-stream.ts:127-130`（usage 取最后一次 usage chunk），`packages/llm/llm/src/types.ts:185-204`（`inputTokens` 未缓存输入、`cacheReadTokens`/`cacheWriteTokens` 单独且互斥）。
   - 平台 finish/usage/replayState 的流形状：`packages/llm/llm/src/assembler.ts:49-96`；`packages/llm/llm/src/types.ts:559-568`（`ToolHistory` 仅 `{tools, updates:[{messageId, additions}]}`）。
   - 工具更新投影：`packages/llm/llm/src/content.ts:372-...`（`projectToolUpdates`）；父请求形状：`agent.ts:670-674,739-746`（无 tools 时**省略** `tools` 字段；请求为 `...header.config, messages, toolHistory, tools?, sessionId, signal`）。
   - 消息 `id` 是否影响前缀/缓存：DeepSeek 线序列化只读 role/content（`packages/llm/llm-deepseek/src/serialize.ts:91-129`），不读平台 `message.id`；pi-ai 的 thinking 前缀摘要对**转换后的 provider context** 计算，不含平台 message id（`packages/llm/llm-pi-ai/src/prefix-binding.ts:76-101`、`context.ts` 转换不携带平台 id）。
3. 实际执行验证：
   - 定向测试（7 个 review/platform/rows/fixture 测试文件）：**68 tests / 68 pass / 0 fail**。
   - 全量测试 `node --test "packages/evolution/tests/**/*.test.ts"`：**666 tests / 665 pass / 0 fail / 1 skipped / 0 cancelled**（321,478.7 ms）。
   - 只读门禁：`verify-budget.mjs` PASS、`verify-structure.mjs` PASS、`freeze/check-freeze.mjs`（130 checked / changed 0 / missing 0）PASS、`verify-expiry.mjs` PASS（registry 0.82.0 / target 0.82.0）。
   - `verify-review.mjs`：CANNOT-DECIDE（缺 `dist/review-record.json` 独立复核回执；按脚本提示这是 G5 终审后产出的回执，非本轮代码缺陷）。
   - 额外临时运行（不落文件）：用真实 `runReview` + `buildAuxRequest` 驱动 3 轮对话（工具调用 → 非法文本 → 更正后合法 JSON），核对每轮请求的角色序列、对象标识、correction 位置。
4. 未在本平铺仓跑 `tsc`：`packages/scripts/build-lib.mjs` 说明平铺家族树不可构建、`tsc -b` 只在 overlay 解析平台引用；本仓 `node_modules` 无 `@types/node`。结论依据全量测试（Node 类型剥离执行）与平台源码对照；发布前仍需按 runbook 在 overlay 跑 tsc/构建。

## 3. 按审查要求逐项结论

### 3.1 前缀不变量（要求 1）— PASS

- `platform/review-request.ts:91-113`：`messages = [...prefix.messages, instructionMessage]`；`tools = [...prefix.header.tools ?? []]`；`toolHistory = { tools: [...history.tools], updates: history.updates.map(({messageId, additions}) => ({messageId, additions: [...additions]})) }`；其余仅展开 `prefix.header.config` 并附 `sessionId`/`signal`。无 developer addition、无顶层 tools 追加、无 toolHistory 新增 update、无 system 覆盖。
- `platform/review-aux.ts:45-71` 在边界同步复制 `requestHeader().config/tools`、`deriveMessages()`、`toolHistory()`；`rows/review.ts:86` 与 `review-aux.ts:101-107` 已不再传 `additions`；`executor.ts:472-476` 的 `offered` 仅为父目录（执行期 allowlist 仍在 `aux-delivery.ts:94,101` + `executor.ts:337-347`）。
- 多轮：每轮的 assistant 消息对象通过 `ReviewTurn.assistant` 保存并原样重放（`executor.ts:406-412,432`；`review-request.ts:92-98`），对象与 `source.replayState` 稳定；工具结果按 `call.id` 配对追加；correction 只在对应轮末尾追加（`review-request.ts:98`），实测第 3 轮角色序列为 `system,user,user,assistant,tool,assistant,user`，correction 为最后一条。
- 实测（3 轮）：父前缀消息在 3 个请求中为同一批对象；assistant 回放为同一对象；`instruction` 消息与 tool 结果消息每轮重建（新 `randomUUID`，`review-request.ts:68-80`）。**判定不构成 P0/P1**：这些消息的 `id` 不进入 provider wire（`serialize.ts:91-129` 只读 role/content/source；pi-ai context 转换不携带平台 id），服务端前缀 token 与缓存键不受影响；`ReviewUserInput` 也不是 durable session message。细节见 §4 观察项 3。

### 3.2 文本完成协议与终止条件（要求 2）— PASS

- 正常 JSON：`executor.ts:405-419`（无工具调用时 `parseReviewReport` 成功 → `done=true`、`report`、status `completed`）；解析器严格校验四字段与数组元素类型（`:186-205`）。
- 带工具调用回合：`:430-436` 先执行 allowlist 内工具（`:337-373`），注入结果后再进入下一轮；未把带工具调用的回合当完成。
- 解析失败：`:420-425` 在 `corrections < 1` 时追加一次 `AUX_REPORT_CORRECTION` 并 continue；第二次失败 `:426-428` → `partial` / `partialReason: 'invalid-report'`（`:516-520`）。测试 `review-executor.test.ts:165-199` 与 3 轮实测覆盖。
- 预算/超时/中止：maxRounds `:489-498`（`:497` 标记 `hitRoundLimit`）、maxToolCalls `:378-380,349-355`、timeout `:465-470,503-509`、abort `:398-400,435`；对应测试全部通过。`finalText`（`:403`）、usage 累加（`:402,521-528`）、`report/trace/cacheMiss`（`:524-538`）均有记录。
- edit-round ALS：`service.ts:569-572` 仍用 `runWithEditRound({kind:'run', source:'review-aux', runId})` 包裹整个执行；仅工具调用缺 id 的兜底取 `currentEditRound()`（`executor.ts:221-222`），文本完成路径不写 ALS；`review-service.test.ts` 的 ALS 绑测试更新为文本完成后通过。

### 3.3 `parentCacheReadTokens` 全链路与 `cacheMiss` / `cacheReuseRatio`（要求 3）— PASS（无断点；基线 0 边界见 P2-1）

- 平台事件：`agent.ts:578-587` 在 `assistant/message` data 写 `usage: live.usage`；`assistant-stream.ts:127-130` 的 usage 为最后一次 usage chunk；`llm/src/types.ts:185-204` 口径。
- 落链：`platform/tool-events.ts:407-421`（规范化保留 data）→ `turn-pipeline.ts:175-176`（`feed` 传 `usage`）→ `:130-136`（仅当 `cacheReadTokens` 为有限非负数才更新 `state.parentCacheReadTokens`，取最后一条 assistant 消息）→ `:159-163`（turn/end 随 state 返回）→ `rows/review.ts:110-116`（只有 completed 且捕获 prefix 的边界才进入 delivery，基线透传）→ `auto-delivery.ts:43,55,92`（参数第 7 位）→ `aux-queue.ts:15,26,56,64-65`（pending 保存并传给 deliver）→ `aux-delivery.ts:41,99-103`（写入 `ReviewBoundary.parentCacheReadTokens`）→ `service.ts:568-572`（boundary 原样交 `runReview`）→ `executor.ts:33,522-523`。
- 位置/参数顺序核对：所有 `push(...)` 调用均为 `(sessionId, plan, turn, messages, model, prefix, parentCacheReadTokens)`，无错位；`model-whitelist.test.ts:203` 断言第 7 位为 1234、未提供时为 `undefined`。
- `cacheMiss` 语义：`executor.ts:523` 在 `first.inputTokens > 0` 时，若基线为正则 `first.cacheReadTokens < baseline` 判 miss；无基线/基线 0 退回 `first.cacheReadTokens === 0`。基线为正时的比较逻辑与设计一致（父最后请求 cacheRead 即 aux 请求可复用的暖前缀）。
- `cacheReuseRatio`：`report.ts:101,127` = `round(first.cacheReadTokens / (first.inputTokens + first.cacheReadTokens) * 10000)/10000`，与设计公式一致（`inputTokens` 为未缓存输入、`cacheReadTokens` 单独计数）；测试断言 42496/(106+42496)=0.9975、18688/(8338+18688)=0.6915，均通过。
- 基线为 0/缺失的误报边界：见 §4 P2-1，不改变功能路径与完成状态，仅报告指标语义。

### 3.4 遗留代码/文档/协议引用（要求 4）— 源码无遗留；文档一处非阻塞陈旧

- 源码与测试中 `review_done`、`review_wait`、`REVIEW_ADDITION_TOOLS`、`review_done/wait` 工具常量、`waitCount`、`toolWaitMs`、`no-review-done` **已无残留**（全仓 grep；`additions` 仅剩 `review-request.ts:7,104` 的平台 `toolHistory` 历史字段，属合法平台形状）。
- 遗留文档：`packages/evolution-all/README.md:38` 的「已接线」仍写 `review_wait/done 经 developer tool-addition + 扩展 toolHistory`，且版本横幅仍为 0.81.0；不造成运行时/类型错误，但属于当前状态文档陈旧（§4 P2-5）。`docs/developer/verification.md:8` / `release-runbook.md:5` 是 0.81.0 历史记录，发布前应由主会话补 0.82.0 段，不算缺陷。
- `docs/configuration.md:271`、`docs/features.md:167,183,385`、`packages/evolution/README.md:44-45` 已按新协议更新，与代码一致。

### 3.5 测试是否真实覆盖 / mock 是否掩盖平台形状（要求 5）— 组件覆盖真实；端到端缺口已列明

- 定向 68/68、全量 665/666（1 skipped）通过；关键协议路径（JSON 成功、工具调用、一次更正、二败 invalid-report、maxRounds/maxToolCalls/timeout/abort、执行期 allowlist、ALS、报告 `cacheMiss`/`cacheReuseRatio`）均有断言，不是只改 mock 让旧断言通过。
- mock 形状核实：`review-aux.test.ts` 的 usage/finish/replayState 与平台 `assembler.ts:49-96` 一致；`review-aux` 使用 `finish.reason` 对象与 `assertStreamSuccess`（真实平台形状由 `platform-fixtures.test.ts:25-39` 与 `llm-stream.ts:41-55` 固化）；`assistant/message` 的 `{message, usage}` 形状与 `agent.ts:578-587` 一致（`model-whitelist.test.ts:132-135`）；`ToolHistory` 形状与 `types.ts:559-568` 一致。
- **测试缺口（非 P0/P1，建议发布真机阶段覆盖）**：① 无测试从真实 `rows/review` `session/event` feed 带 `usage` 一路走到 boundary 的端到端（`rows.test.ts` 的 assistant/message 未带 usage；组件测试分别覆盖 `turn-pipeline`、`auto-delivery`、`aux-delivery`、executor、report）；② 无真实平台流/真实模型验证文本 JSON 完成与更正后 assistant 回放（设计 §1.2/§4 已列为实施后真实模型回归项，建议 0.82.0 发布前真机补测 v4-pro/flash 首轮 cacheRead ≥ 父基线及更正路径）。

### 3.6 UI/报告/事件 payload 是否读取已删除字段（要求 6）— 无

- `src/client` 无 `waitCount`/`toolWaitMs`/`cacheMiss`/`execution.trace` 读取；`ReviewService.view()`（`service.ts:590-607`）只消费 `review.last` 的 `{runId,status,success,kind,trigger,at,reportId,resultRef}`（`:487`），不含已删字段。
- `runEventPayload`（`report.ts:141-190`）只吐 `runId/sessionId/kind/trigger/status/reportId/resultRef/summary/requests/toolCalls/actions/analyzerSummary` 及完成/失败附加字段，未引用 `waitCount`/`toolWaitMs`；`ReviewRunReport.execution` 改为 `cacheMiss` + `cacheReuseRatio`，无消费方按旧结构解析。
- 全仓 grep `src/` 中上述已删标识符 0 命中。

### 3.7 消息 `id`/对象复用风险（要求 7）— 不构成 P0/P1

- 实测：review 第 1/2/3 轮请求中，父前缀消息为同一批对象；`instruction` 与 tool 结果每次重建（新 UUID）；assistant 为建一次后跨轮同一对象；correction 只在末尾。
- 平台 API 要求核对：`GenerateOptions.messages` 的 `Message.id` 契约要求消息标识稳定，但 provider wire 与缓存/重放均不使用 user/tool/assistant 的平台 `id`（`llm-deepseek/src/serialize.ts:91-129`；pi-ai `prefix-binding.ts:76-101` 对转换后 context 摘要）；`llm/src/index.ts:1029-1047` 的 `forAdapter` 也只按 `source.provider` 处理 assistant 的 `replayState`。因此每轮重建的 `instruction`/tool 结果对象**不改变** provider 看到的 token 前缀、不破坏 DeepSeek 前缀缓存，也不影响 pi-ai thinking 前缀绑定；assistant 的 `replayState` 对象稳定。判定 P2 级健壮性（可选：缓存 msg 对象），非 P0/P1。

## 4. 非 P0/P1 观察项（不阻塞；建议顺手处理或记入后续）

1. **P2 — 基线为 0 时的 `cacheMiss` 误报边界**：`executor.ts:523` 对 `baseline === 0` 走 `first.cacheReadTokens === 0` 分支；若父最后请求本身无缓存（短会话首回合/单步回合，`parentCacheReadTokens` 为 0），aux 首轮同为 0 时 `cacheMiss=true`，把「本来就没有暖前缀」报成 miss（`cacheReuseRatio` 仍正确为 0）。建议：区分 `baseline === undefined` 与 `baseline === 0`；基线明确为 0 时不判 miss（或按设计阈值/说明文档固化）。仅指标语义，不改功能。
2. **P2 — 无 tools 的父请求被补成 `tools: []`**：平台父请求在 tools 为空时省略该字段（`agent.ts:673,743`），而 `review-request.ts:100` 恒输出 `tools: [...]`，对 `header.tools === undefined` 的 tool-less 父会话会发送 `tools: []`（与父请求对象不一致；DeepSeek 序列化器支持 `[]`：`llm-deepseek/tests/serialize.spec.ts:95`）。建议 `input.prefix.header.tools === undefined` 时不带 `tools` 字段，以严格满足「header.tools 原样」。
3. **P2 — `instruction`/tool 结果消息对象每轮重建**：`review-request.ts:68-80,91-98` 每次请求重新 `randomUUID`（assistant 对象经 `executor.ts:406-432` 稳定复用）。平台序列化/缓存不依赖这些 id（见 §3.7），无功能影响；如需严格保持平台 `Message.id` 稳定语义，可在 `ReviewTurn` 上缓存已生成消息。
4. **P2 — 未显式按设计检查 `finish.stop`**：设计 §1.1 写「executor 在 `finish.stop` 时解析该文本」，实现按 `calls.length === 0` 进入文本完成分支（`executor.ts:404-429`），模型端口未返回 `stopReason`；`assertStreamSuccess` 已拒绝 `error/aborted/max-tokens`（`review-aux.ts:110`、`llm-stream.ts:41-55`）。剩余风险仅是异常流：`finish.kind='tool-calls'` 但未解析出有效 tool call 且文本恰为合法 JSON 时会被当作完成。属健壮性边界。
5. **P2 — `packages/evolution-all/README.md` 陈旧**：`:38` 仍描述旧的 `review_wait/done + developer tool-addition` 协议，`:3-8` 版本横幅仍 0.81.0；源码与 `docs/features.md`/`docs/configuration.md`/`packages/evolution/README.md` 已更新。发布前应与版本升级一并刷新（不造成运行时/类型错误）。
6. **测试缺口（信息）**：无真实平台 `session/event → rows/review → boundary` 的 usage 端到端用例、无真实模型 JSON 完成/更正回归；组件级与平台源码形状均已核实，建议发布真机验证按设计 §1.2/§4 补上。

## 5. 结论

**PASS — no P0/P1 found.**

- 前缀不变量：符合设计 §1.1（父 `header.config`/`header.tools`（除 tool-less 的空数组边界）/`messages`/`toolHistory` 均原样；仅尾部追加 review user 指令；correction 仅在尾部）；无 developer addition、无 tools/toolHistory 新增、无 system 覆盖。
- 文本完成协议与终止条件：实现完整，测试与临时 3 轮实测通过；更正一次/二败 `invalid-report`、预算/超时/中止、`finalText`/usage/report、ALS 均有代码与测试证据。
- `parentCacheReadTokens` 从平台事件到 `ReviewBoundary` 全链无断点、无参数顺序错误；`cacheReuseRatio` 数学正确；仅基线 0 的指标语义存在 P2 误报边界。
- 遗留协议引用：源码/测试/UI/事件均无；仅 `packages/evolution-all/README.md` 一处陈旧文档（P2）。
- 以上 P2 均不改变核心功能、不构成 P0/P1，按「只关注 P0/P1」口径不阻塞。

## 6. 审查快照（review 修复源码 SHA-256；审查后若变化应以新 diff 复核）

| 文件 | SHA-256 |
|---|---|
| packages/evolution/src/domain/review/executor.ts | 872589ffe3577a4d2e3c8f676eb643e2c26798758a80f10175ef0299c805d1ca |
| packages/evolution/src/domain/review/report.ts | eae6efd1b6a525a7f2c4eaae2e775ccc3c9417ff0f943dc7b4d62e595638926f |
| packages/evolution/src/domain/review/service.ts | fdc87ce6f8aaca15752ac1defa44a76dcf035dd8a7f4c97e8f41f06017b8a251 |
| packages/evolution/src/domain/review/turn-pipeline.ts | 32ef7bb3b2c87e6494671256e4bb47ff0d88f222400040a285e5d1bf3e2a7e6f |
| packages/evolution/src/domain/review/auto-delivery.ts | 56938a20be1ecb19022264770425275147b8ada19c16594c8926fab23311064b |
| packages/evolution/src/domain/review/aux-delivery.ts | a672a163e9385d98ddee0ec544f360dc8eb85022bccee4bea9756f15268f718b |
| packages/evolution/src/domain/review/aux-queue.ts | 1fdca8a6296c722e7d0ca18e6922523964c35208021f1a439d9a790818c14841 |
| packages/evolution/src/platform/review-aux.ts | cded69a9c7392991205bb05d967bba9bac4bb2adf69b4b5c5482957fdee908ea |
| packages/evolution/src/platform/review-request.ts | c3f533a259811ff02c9e2a2b36c8b85c728580c5c598dedaebb07b31525c2bdc |
| packages/evolution/src/rows/review.ts | 29516747fbe6ae8b887908f73cf0bd807c856286dcb0d91987c29d1a8c592d08 |
| packages/evolution/src/shared/review-prompts.ts | bc12857ec24c21472c9a1c41c32f12d946f6c8f991eb719f41e4c248964402cf |

测试快照（同目录测试文件在审查后未变）：`review-executor.test.ts` 842f5925…、`review-service.test.ts` 2049893f…、`review-aux.test.ts` ec8f563b…、`model-whitelist.test.ts` 72057378…、`aux-delivery.test.ts` 103a4a09…。
