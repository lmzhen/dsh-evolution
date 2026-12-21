# 最干净的“同一轮修改”判定：执行轮次令牌（EditRound）+ 原因标注

- 日期：2026-12-21（Asia/Shanghai）
- 状态：**设计建议，尚未实现**；在 [UI-PROPOSAL.md](UI-PROPOSAL.md) 与 [SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md) 基础上给出推荐方案。
- 一句话：**不统计/不检测“语义”，在写入发生的那一刻从执行上下文取一个 `editRoundId`；触发/注入/通知只作为 `causes[]` 标注；读取时按 `editRoundId` 等值分组。**

## 1. 为什么不靠统计/启发式检测

[SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md) 已证明：

- `sessionId + turn` 在 inject 模式下触发 turn ≠ 生效 turn；aux 模式没有平台 turn；通知会开新 turn 或延后；子代理换 session；
- 时间窗口、内容相似度、调用次数、相邻版本等统计/启发式更差：aux 运行/Discord 审批可能跨很久，用户同一轮可能改多个东西，不同轮可能只隔几秒；规则无法解释、无法稳定测试，最终变成一堆按模式特判的“屎山”。

**结论：不要从历史侧反推“同一轮”。让每个版本在写入时携带执行上下文的轮次身份。**

## 2. 语义单位：执行轮次（EditRound）

“同一轮修改”定义为**同一次实际执行作用域**——不是“同一个触发”，也不是“同一次投递”：

1. **agent turn**：一个平台模型轮次（`turn/start` 到 `turn/end`，内含任意多个 step、任意多次工具调用，包括 `skill_manage` 多次 `patch`/`update`）。
   - 同一 turn 里如果同时被 claim 了用户消息 + 复核提示/通知（inject 可与下一条用户消息同 turn），它们都属于**同一个执行轮次**；不同输入作为 `causes[]` 记录，不硬拆也硬猜“哪次调用是哪个输入引起的”。语义上这就是模型的一次回应轮次。
2. **进程内运行（run）**：aux 复核的一次 `review.run`（内部可有多轮模型/工具循环）、curator/merge/深度复核 job 等插件控制的运行；`editRoundId = runId`（带来源前缀）。
3. **没有执行轮次的写入**（手动回退/恢复/归档、外部磁盘同步、迁移等）：不强行造轮次，按来源单列或不分；旧版本无 `editRoundId` 保持不分组。

关键点：**触发（threshold）与生效（inject/notice）不是分组键。** 触发轮次、注入消息 ID、通知 ID 都是执行轮次的 `causes` 元数据。UI 可以显示「第 18 轮触发 → 第 19 轮生效」，但版本按实际执行轮次 19 分组；不会把触发 N 和编辑 M 错当同一 turn。

## 3. 数据模型

### 3.1 原始事实（随写入持久化）

```ts
type EditRoundSource = 'agent-turn' | 'review-aux' | 'curator' | 'merge' | 'deep-review' | 'manual' | 'external' | 'other'

interface EditRoundCause {
  kind: 'user-message' | 'review-inject' | 'review-notice' | 'review-trigger' | 'steer' | 'run' | 'other'
  messageId?: string        // 用户消息 / 注入提示 / 通知的 message id
  deliveryId?: string       // 注入复核提示的 delivery id（同 messageId 亦可）
  triggerTurn?: number      // 触发该次复核/整理的平台 turn（仅在触发语义存在时）
  claimedTurn?: number      // 注入消息实际被 claim 的 turn
  reviewRunId?: string      // aux 复核 run id
  runId?: string            // 其他运行
}

interface EditRoundRef {
  id: string                // 稳定唯一：如 'turn:<sessionId>:<turn>' 或 'run:<source>:<runId>'
  source: EditRoundSource
  sessionId?: string        // 执行写入的 agent/子会话（run 型可为父/子会话）
  origin?: string           // foreground | subagent | background_review | ...
  turn?: number             // 仅 agent-turn 执行轮次
  step?: number
  causes?: EditRoundCause[] // 本轮实际携带/关联的输入；可多个
}
```

**版本记录只增加** `editRound?: EditRoundRef`（至少 `id/source/sessionId/turn?/causes?`）；版本号、txId、hash、summary、action、回退/比较语义全部不变。`versionsFor`/`historySummariesFor` 的计数逻辑不变。

### 3.2 写入路径只认一个入口

所有 `skill_manage` 写操作最终都走 `SkillWriteService.execute` → `plan*` → `home.apply(plan)` / `home.propose(plan)`：

1. `createSkillManageTool.execute` **解析一次** `EditRoundRef`：
   - 优先取环境上下文（见 §4 的 ALS）：aux 复核、curator/merge 等插件内运行在进入运行时 `withEditRound(...)` 绑定；
   - 否则按当前工具执行的 `exec.callId` 查平台 session `tool/call` 事件映射，得到 `(sessionId, turn)` → `turn:<sessionId>:<turn>`（普通模型直调；映射由插件现有 session 事件桥维护，不用时间猜）；
   - 都没有 → `undefined`（写入仍成功，只是不分组）。
2. 把 `editRound` 放进 `SkillManageRequest` / `plan.meta`；`propose` 的 proposal meta 与 `restage` 原样保留；批准/生效时 `apply` 把它随 A 事务元数据持久化（类似现有 `runId`/`legacy.tx.meta` 的做法）。
3. `VersionEntry`/history DTO 透出 `editRound`（可选字段）；旧记录缺省。
4. UI 只按 `skillId + editRound.id` 分组；组头用 `editRound.causes` 生成事实文案。**历史读模型和 UI 没有任何按 `reviewMode`/`trigger`/`wakeInject` 的分支。**

## 4. 各模式如何绑定（每个入口一小段，互不污染）

| 模式 | 绑定位置 | `editRound` | `causes` |
|---|---|---|---|
| 普通对话模型直调 | `skill_manage.execute` 通过 `exec.callId` → session `tool/call` 事件 `{turn, step}`（或平台补的 turn seam） | `turn:<sessionId>:<turn>` | 该 turn 用户消息（可记录 messageId） |
| `reviewMode=inject`（cadence/completion） | 不需要在触发时建轮次；提示在后续 turn M 被 claim 后，M 内的 `skill_manage` 自然解析为 `turn:<sessionId>:M` | `turn:<sessionId>:M`（实际执行轮次） | `review-inject`：`deliveryId`、`triggerTurn=N`、`claimedTurn=M`；若 M 同轮还有用户消息，一并列 `user-message`。组头写「本次复核提示生效轮（第 N 轮触发）」；不写「触发那一轮」 |
| `reviewMode=aux` | `deliverAuxReview` 在 `review.run` 外包 `withEditRound({id:'run:review-aux:<runId>', source:'review-aux', sessionId, origin:'background_review', causes:[{reviewRunId, triggerTurn}]})`；ALS 随 `runReview` → `platformTools.execute` → `skill_manage.execute` 传播（插件已有 `AsyncLocalStorage` 先例：`platform/confirm.ts` 的 `runWithConfirmCall`） | `run:review-aux:<reviewRunId>` | `review-aux`：`reviewRunId`、`triggerTurn=N`、trigger kind；aux 内部多轮工具调用全部同组，父会话进入后续 turn 不影响 |
| aux 结果通知（`reviewWakeInject=true/false`） | `aux-delivery` 发通知时给 notice 挂 `noticeId` + 原 `reviewRunId`/`triggerTurn`；通知被 claim 的 turn（followup 自己的 turn 或 inject 延后的 turn M）内，`skill_manage` 解析为 `turn:<sessionId>:M` | `turn:<sessionId>:M`（通知后的实际执行轮次） | `review-notice`：`noticeId`、`messageId`、`reviewRunId`、`triggerTurn`；可选 `parentRoundId=run:review-aux:<runId>` 供 UI 关联；**不并入 aux run 组** |
| `runDeep`/插件启动的 subagent job | 启动任务时把 `editRound` 作为运行上下文传入；子会话内普通 turn 若需要可复用任务轮次或子会话 turn | `run:deep-review:<jobRunId>`（或子会话 turn） | `run`：job/runId、父会话/父触发信息 |
| 模型自行调用的子代理 | 平台子会话有自己的 `sessionId+turn`，`skill_manage` 解析为子会话的 `turn:<childSessionId>:<turn>`；插件无法从平台获得可靠父链时不伪造父子关系 | 子会话 turn | 子会话自身用户/触发来源；如平台提供父 session/callId 则附 `parentRoundId` |
| curator / merge 运行 | 计划/运行创建时 `withEditRound({id:'run:curator:<runId>' / 'run:merge:<runId>'})`；若已有 `runId` 传入 `home.apply(plan,{runId})` 则共用 | run 轮次 | 运行 `runId`、trigger/actor |
| 手动 undo/restore/archive、external sync、迁移 | 无 agent 执行轮次 | 无（或 source 级 tag） | `manual` / `external` / `migration` 来源；不分组 |

说明：
- **inject 与 aux 的根本差异被自然吸收**：inject 的编辑一定发生在某个真实 agent turn（M），所以用 M 的 turn token；aux 的编辑不在 agent turn 内，所以用 run token。UI 分组逻辑完全相同（按 `editRound.id`）。无需在历史/UI 里写 `if (mode === 'inject') ... else if (mode === 'aux') ...`。
- 通知后的 turn 与 aux run 是两次执行轮次，分组上分开是语义诚实的；若产品希望把“复核 + 通知后修改”看作一个更大的因果链，可用 `causes.reviewRunId`/`parentRoundId` 做二级折叠/关联，但不改变底层版本分组。

## 5. 统计、触发与检测

- **触发**：只在“执行轮次入口”绑定，不在“阈值触发点”绑定。阈值/注入只产生 `causes` 元数据；这样不会把触发 turn 与生效 turn 混为一谈。
- **检测**：写入时只做一次“当前执行上下文里有没有 `editRound`”的取值（ALS 优先，其次 callId→tool/call turn，最后 `undefined`）。没有推断、没有时间窗口、没有内容相似度、没有“同 session 连续调用”聚类。
- **统计**：读取时按 `(skillId, editRound.id)` 分组、计数；组内按原版本排序；单版本组不显示组头；没有任何按模式的统计分支。新投递方式只需在对应入口记录 `causes`/绑定 ALS，不改历史与 UI 逻辑。
- **失败降级**：映射缺失/跨进程丢失/旧记录 → `editRound` 缺省 → 不分组；**宁可不分，不错分**。

## 6. 需要补的接缝（实施前逐项验证）

1. **普通 turn 的 `turn` 获取**：`ToolRunContext` 无 turn；`agent-loop` 以 `log:{turn,step}` 发 `tool/call` 事件（`core/agent-loop/src/agent.ts` L573；`core/session/src/types.ts` L361）。插件现有 session 事件桥可维护 `callId → {sessionId,turn,step}`；需验证 `tool/call` 写入与工具 `execute` 的先后顺序（若 execute 早于事件写入，改为在工具入口注册/读取平台 seam，或从 `toolStep` 所属 step 反查）。**不要用当前时间/最近 turn 猜。**
2. **aux 的 ALS 传播**：`deliverAuxReview` → `review.run` → `runReview` → `platformTools.execute` → `skill_manage.execute` 链路均在 Node 同异步链内；插件已有 `AsyncLocalStorage` 先例（`platform/confirm.ts` L32、L95–105）。需验证平台 `tools.execute` 不脱离 ALS 上下文（同进程 Promise 链通常保留）；若不可，改为 `ReviewPorts.tools.execute` 透传/包装上下文，而不是在 skill_manage 里猜。
3. **inject/notice 的 cause 关联**：`rows/review.ts` L155–163 已生成注入消息 `messageId`；L185–191 已在 `user/message` claim 时按 `source` 识别 review notice 并记录 claim turn；`review-notice` 的 messageId/source 同样可关联。把 `deliveryId/noticeId + triggerTurn + claimedTurn` 持久化到对应轮次的 `causes`；注入尚未被 claim 则没有版本；被取消/丢弃则无版本。
4. **proposal/restage**：`SkillWriteService.execute` 的 plan.meta / `home.propose` proposal meta 要带 `editRound`；`restage` 保留原始 `editRound`（它是原修改轮次的内容，重暂存/批准不产生新的编辑轮次归属）；批准时 A 事务落盘同一 `editRound`。
5. **持久化与旧数据**：`editRound` 随 A 事务/事件元数据存（可选 JSON 字段，不需要改版本表主键）；历史读模型缺省 `undefined`；旧记录不回填、不按时间猜。跨重启的 inject 映射若丢（例如插件重启后通知/提示已被 claim），则按无轮次处理，不伪造。
6. **子代理/深度复核**：`runDeep` 由插件 `runSessionJob` 启动，可传 job runId 作为 `editRound`；模型自行调用的子代理只有平台给出的子会话身份，无法可靠回连父轮次时用子会话 turn（或 job run），绝不把子会话编辑并入父会话 turn 组。

## 7. 为什么这是最不容易屎山的

- **一个概念**：`EditRound`（谁在哪个执行轮次写了这一版）+ `causes`（本轮由哪些输入/触发促成）。
- **一个解析点**：`skill_manage.execute` 只在写入入口解析一次；`SkillWriteService`/plan/tx 只透传。
- **一个分组规则**：`GROUP BY editRound.id`；历史/UI 不出现投递模式分支。
- **触发与生效解耦**：阈值、注入、通知只追加 cause 元数据；inject 延后到哪个 turn 都不影响“版本属于哪一个实际执行轮次”。
- **新增模式零扩散**：未来增加新投递（hook、定时任务、其他 retriever）只需在该入口 bind ALS 或记录 cause；历史与 UI 不动。
- **不牺牲版本正确性**：版本仍按提交事务逐个保留、逐条可回退；分组只是标签，不合并存储版本；旧数据/无上下文安全降级为不分组。

## 8. 实施顺序建议

1. 先落 `EditRoundRef` + 写入入口解析（callId→turn 映射 + ALS 上下文）+ plan/proposal/tx 持久化 + `VersionEntry` 透出；旧值缺省。
2. 先接 **aux（ALS）** 与 **inject/notice（messageId/claim turn causes）**——这两个是 `sessionId+turn` 失效区；普通 agent turn 的 turn 映射同步落地。
3. UI 按 `editRound.id` 轻量分组，组头由 `source + causes` 生成（「本轮对话」「本次复核 · 第 N 轮触发 · 本轮生效」「本次复核 · 第 N 轮触发」「复核通知后的本轮」）；组内逐版比较/回退不变。
4. curator/merge/deep/subagent 按现有 runId/job 接入；手动/外部不分组。
5. 用真实数据统计每组版本数分布，再决定默认折叠、二级因果折叠或组级回退是否值得做。
