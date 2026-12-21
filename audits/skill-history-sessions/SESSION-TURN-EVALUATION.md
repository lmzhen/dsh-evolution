# 评估：`sessionId + turn` 能否在所有投递方式下锁定同一次阈值触发/注入生效的完整 Skill 多轮编辑

- 日期：2026-12-21（Asia/Shanghai）
- 评估对象：Evolution 0.74.0 插件（`review` 行/复核投递/`skill_manage`）与上游 DSH `0.3.0-rc.4` 平台源码（rc.4 checkout：`D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`）
- 关联方案：[UI-PROPOSAL.md](UI-PROPOSAL.md)（来源记录与 UI 分组已认可，尚未实现）
- 性质：只读源码评估；未修改代码。

## 1. 结论

**不能。`sessionId + turn` 只在“普通 agent turn 内、模型直接调用 `skill_manage` 的写入”这一种情况下可靠；不能覆盖插件的所有投递方式，也不能可靠锁定“同一次阈值触发 + 注入生效下的完整 Skill 多轮编辑”。**

具体：

1. **inject 模式（cadence 与 completion 都走 `agent.inject`）**：复核提示在触发 turn 的 `turn/end` 后被投递，但上游 `Agent.inject` 是“放入 next-step 的模型上下文、**不唤醒** driver”。turn 结束时 driver 空闲后，该提示会**一直 pending 到下一次 follow-up/steer 唤醒**，通常在**后续 turn（N+1 或更晚）**才被 claim；且会和下一次用户消息在同一 turn 一起被 claim。触发 turn ≠ 生效/编辑 turn；提示还可能因取消/销毁被丢弃，或永远不被消费。因此按触发 turn 分组会漏掉实际编辑；按实际编辑 turn 分组又无法证明编辑来自这次注入，且会混入用户自己的请求。
2. **aux 模式（cadence 与 completion）**：复核在插件进程内 `review.run` 运行，`skill_manage` 经 `platformTools.execute({calls, signal, agent})` 执行。上游这个调用**不带 `log`/`toolStep`**，`ToolRunContext` 本身也**没有 `turn` 字段**；因此 aux 里的写工具调用没有平台 turn 编号，`sessionId` 仍是父 agent 的 session，且 aux 异步排队/执行期间父会话可能已经进入后续 turn。`sessionId + turn` 对 aux 写入既取不到可靠 turn，也无法区分“触发 turn N 的复核”与父会话当前 turn。aux 自己的 `review.runId` 才是可锁定整次辅助复核编辑的键，但当前没有传进 `skill_manage`。
3. **aux 结果通知（`reviewWakeInject`）**：默认 `true` 时 `agent.followup(notice)`，上游 `followup` 会为通知开一个**自己的新 turn**；`false` 时 `agent.inject(notice)` 同样延后到后续 turn（或丢弃）。如果模型因通知继续编辑 Skill，这些编辑发生在通知生效的新 turn，而不是触发复核的 turn；需要通知消息 ID / 复核 run 关联，不能靠触发 turn。
4. **子代理/深度复核等跨会话路径**：`runDeep` 走 subagent session job；若子代理调用 `skill_manage`，`sessionId` 是子会话而不是父会话，父会话的 `sessionId+turn` 完全不匹配；需要 job/runId 或显式上下文传递。
5. **即使普通对话**：同一 `sessionId + turn` 只能锁住“同一 turn 内”的多 step/多工具调用；用户下一轮“继续改”或子代理接手会跨 turn/跨 session。因此它最多是**来源分组键之一**，不能作为唯一通用键。

> 设计含义：不能先按 `sessionId + turn` 落库作为通用 `groupKey`。应记录**来源类型 + 该来源真实的关联字段**（普通 turn 用 `sessionId+turn`；aux 用 `sessionId+reviewRunId`/triggerTurn；inject 用 deliveryId/claimedTurn；通知用 noticeId/followup turn；运行型用 runId；跨会话用子会话/运行 ID），读取时按来源派生分组。UI 必须区分“触发轮次”与“生效/编辑轮次”，不能把 inject 的后续 turn 文案写成“触发那一轮”。

## 2. 上游平台实际语义（rc.4 源码）

### 2.1 turn / step 的定义与编号

- 一个 turn 在 `Agent.turn()` 开始时 `turn = phase.turn + 1`，并 `session.append('turn/start', {turn})`；一个 turn 内可以有多个 step，每个 step 是一次模型调用加其工具执行（`packages/core/agent-loop/src/agent.ts` L314–348；`core/session/src/types.ts` L289–300）。
- 普通模型工具调用由 agent loop 传入 `log: { turn, step }` 与 `toolStep`（`core/agent-loop/src/agent.ts` L573）；session 事件 `tool/call` / `tool/result` 的 data 带 `{turn, step, callId, name}`（`core/session/src/types.ts` L361、L375）。
- **但 `ToolRunContext` 不直接带 `turn`**：`ToolExecutionInput`/`ToolRunContext` 只有 `callId`、`rootCallId`、`agent`、`toolStep`、`signal`、`deferContext`、`concludeTurn`（`core/tools/src/contracts.ts` L249–280、L311–330、L350–367）；`toolStep` 是当前 step 声明的工具集合，不是 turn 编号（`core/tools/src/step.ts` L15–30）。`turn/step` 只在 session 事件和 `ToolBatchInput.log` 中；`log` 被省略时 root call/result 不写入 session（`core/tools/src/registry.ts` L72–81）。
- `tool/call` 的 `callId` 是模型工具调用 ID；普通 turn 内调用可通过 `exec.callId` 关联 session `tool/call` 事件取得 turn/step，但需要额外关联或平台接缝，不能从 `exec` 直接读 turn。

### 2.2 `followup` / `steer` / `inject` 三者的差别

`core/agent/src/runtime-types.ts`：

- `followup(message)`（L247–252）：排入一个普通 follow-up turn 并唤醒 driver；消息成为它自己 turn 的唯一普通消息。
- `steer(message)`（L254–261）：投给最近 step；唤醒，running driver 在下个 step 边界消费；idle driver 会开新 turn。
- `inject(message)`（L263–271）：**排队给下一个 pre-step 的模型上下文，不唤醒 driver**。running driver 在最近后续 step 边界消费；**idle driver 会让它 pending，直到 follow-up 或 steering 唤醒**；可能错过已经 claim 完本批的请求；取消或销毁可能丢弃 pending 上下文。

实现见 `core/agent-loop/src/agent.ts` L168–187：

- `followup` → `send(input, 'next-turn', true)`（wakeup=true）
- `steer` → `send(input, 'next-step', true)`（wakeup=true）
- `inject` → `send(input, 'next-step', false)`（wakeup=false；若显式唤醒导致 wakingAfterAbort 则转 next-turn）
- `inbox.claim(target, turn)` 永远先取 `next-step` 的全部消息，再在 `target='next-turn'` 时取 `next-turn` 的一条（`core/agent-loop/src/inbox.ts` L195–207）；因此 pending 的 inject 提示会在下一次被唤醒的 turn 里，与那次用户 follow-up 消息**同 turn**被 claim。
- `turn()` 在 `finally` 发出 `turn/end`；随后若 inbox 有 pending（L415）则继续下一轮 turn（turn 号 +1），否则 driver 退出并在 `kick()` 中置 idle（L271–283）。

## 3. 插件投递方式矩阵

### 3.1 触发（阈值）层

`rows/review.ts` 监听 session 事件，按 `turn/start`/`user/message`/`assistant/message`/`tool/call`/`tool/result` 累积每 session 每 turn 的 `TurnAccumulator`（含 `toolCalls`、`userChars`、`assistantChars`、`memorySignal`、`skillSignal`），在 `turn-end` 调用 `deliver(sessionId, turn, reasonKind, acc)`（`rows/review.ts` L127–225）。

`ReviewService.turnEnd` 在已结束 turn 的边界做债务/节奏推进，并生成 `DeliveryPlan`（`domain/review/service.ts` L333–409）：

- 触发：`review.skillReviewTrigger` = `cadence`（默认）/`completion`/`both`；`completion` 需 `reasonKind === 'completed'` 且累计工具调用达到 `skillReviewCompletionMinToolCalls`（`service.ts` L341–343、L396–407；`model.ts` L260–263）。
- 投递模式：`review.reviewMode` = `aux`（默认）或 `inject`（`service.ts` L65–66、L71）；`planDelivery` 返回 `channel: 'inject' | 'aux' | 'completion'`（`model.ts` L285–325）。其中 `completion` 只出现在 `mode='inject' + trigger='completion'`，实际仍由 `rows/review.ts` 的 inject 分支处理（L149–169），不是第三种执行引擎。
- `reviewWakeInject` 默认 `true`（`service.ts` L79），只影响 **aux 复核结束后的结果通知**（`aux-delivery.ts` L54–60），不影响复核提示本身的投递。

### 3.2 各投递路径行为与 `sessionId+turn` 判定

| # | 路径/配置 | 实际投递与执行 | `skill_manage` 执行上下文 | `sessionId+turn` 能否锁定 | 需要的关联键 |
|---|---|---|---|---|---|
| 1 | 普通对话中模型直接编辑（无 review 触发） | 模型在同一个 agent turn 内可发多个 step、多个 `skill_manage` 调用；agent loop 以 `log:{turn,step}` 记录 `tool/call` 事件 | `exec.agent` = 当前 agent；sessionId 可读；turn 需由 `exec.callId` 关联 session `tool/call` 事件取得（exec 无 turn） | **同一 turn 内可行（但需补关联）**；跨 turn 的“继续改”/子代理/深度复核不行 | `sessionId + turn`（仅普通 turn）；跨会话需子会话/run 信息 |
| 2 | `reviewMode='inject'` + `trigger='cadence'`（含 `both` 的 cadence 分支） | turn-end（触发 turn N）→ `review.turnEnd` 返回 `mode='inject'` → `agent.inject({role:'user', source:{kind:'evolution-review', form:'notice', summary:'auto-review:…'}})`（`rows/review.ts` L149–169）；inject 不唤醒 | 提示通常在下一次用户唤醒的新 turn M（M>N）被 claim（next-step 全部 + 一条 next-turn）；模型在 M 内可多 step 编辑；也可能 pending 被取消/丢弃 | **不能锁定“触发 N → 编辑 M”**；按 N 分组漏编辑；按 M 分组不知道是注入引起还是用户请求且混在同 turn | `triggerTurn=N` + `deliveryId`（提示消息 id）+ `claimedTurn=M`；若跨 turn 继续，需按 deliveryId 归组 |
| 3 | `reviewMode='inject'` + `trigger='completion'` | 同上：`planDelivery` 返回 `channel:'completion'`、`mode:'inject'`（`model.ts` L292–303）；`rows/review.ts` 仍调用 `agent.inject`（L149–169）；completion latch 防重复（`service.ts` L397–406） | 同 #2：触发在完成 turn N；提示延后到后续 turn M 才被 claim | **不能**；同 #2，且 completion 提示与“完成任务那轮”本身不同轮 | 同 #2；另记录 completion trigger / latch 信息 |
| 4 | `reviewMode='aux'` + cadence / completion | turn-end N → `auxQueue.push(sessionId, plan, N, messages)`（`rows/review.ts` L144–147）；插件进程内 `deliverAuxReview` → `review.run({sessionId, trigger, boundary:{turn:N, messages}, ports})`（`aux-delivery.ts` L13–53）；`ReviewService.run` 创建 `review` run 并取 `runId`（`service.ts` L534–575）；aux 内部多轮模型/工具循环由 `runReview` 执行 | `createReviewPorts` 用 parent agent；工具走 `platformTools.execute({calls, signal, agent})`（`platform/review-aux.ts` L106–118）；**没有 `log`/`toolStep`**；`ToolRunContext` 无 turn；`skill_manage` 拿到 parent `agent`（sessionId=父会话）、`isReviewRunActive(sessionId)` 使 origin=`background_review`；父会话可能已开始 turn N+1 或更晚；当前 `home.apply(plan)` 不带 runId | **不能**：aux 写入没有平台 turn 号；按父会话当前/最后 turn 会漂移；按 trigger turn N 需要显式传入；单个 aux 的多次内部编辑应由 runId 归组 | `sessionId + reviewRunId`（+ `triggerTurn=N`、`origin='background_review'`）；通过执行上下文/AsyncLocalStorage 等将 review run 上下文传入 `skill_manage` |
| 5 | aux 结果通知，`reviewWakeInject=true`（默认） | aux 完成后若 `reviewNoticeAllowed`：`agent.followup(notice)`（`aux-delivery.ts` L54–60）；上游 followup 为普通 follow-up 开**自己的新 turn M**（`agent.ts` L177–179；`runtime-types.ts` L247–252）；通知 source=`evolution-review` form=`notice` | 若模型在通知后的 turn M 中编辑 Skill：这是普通 agent-turn 工具调用，sessionId 仍是父会话、turn=M；`isReviewRunActive` 已结束，origin 通常为 foreground（或 subagent） | **不能**按触发 turn N 锁定；按 M 只能锁定“通知后那一轮”，无法证明是因为该次 review 通知（需 notice/delivery 关联） | `noticeId` + 原 `reviewRunId`/`triggerTurn` + followup 的 turn M |
| 6 | aux 结果通知，`reviewWakeInject=false` | `agent.inject(notice)`（`aux-delivery.ts` L58–59）；不唤醒；pending 到下一次唤醒的 turn M（或取消/丢弃） | 同 #2 的延后/混轮问题；模型若在 M 响应通知而编辑，编辑 turn 是 M | **不能**；同 #2/#5 | `noticeId` + `reviewRunId` + `claimedTurn` |
| 7 | 手动/深度复核（`runDeep`）或子代理接手 | `runDeep` 通过 `runSessionJob` 启动 subagent job（`rows/review.ts` L100–114）；子代理在子会话内调用 `skill_manage`，origin=`subagent` | sessionId 是子会话（不是父会话）；子会话有自己的 turn；父会话的 `sessionId+turn` 不匹配 | **不能**用父会话 `sessionId+turn`；若子代理多次跨 turn，只能按子会话 turn 或 job/run 关联 | 子会话 `sessionId+turn` 或 job/runId；与父会话的关联需显式记录 |

> 补充：`review.sessionScoped` 只影响哪些 session 被自动复核（`rows/review.ts` L79–98，基于工具面），不改变上述投递/turn 语义；不在此表展开。

## 4. 为什么“同一注入生效下完整多轮编辑”无法由单一 `sessionId+turn` 锁定

1. **触发层和生效层在不同 turn（inject 路径）**：`turn/end` 事件里插件先 `await review.turnEnd(...)` 再 `agent.inject`，而 `inject` 不唤醒。`deliver` 是异步的：`turn()` 在 L415 检查 inbox 时通常尚未入队，随后 driver 退出并进入 idle；提示直到下一次 follow-up/steer 才被 claim（`inject` 契约本身也只保证“下个 pre-step”，idle 时保持 pending）。`inbox.claim` 把它和下一次 `next-turn` 消息放进同一个后续 turn M。即使竞态下 driver 尚未 idle、在后续 pre-step 才消费，`turn/end` 已经发出，消费也只能发生在下一个 turn（`turn` 号在 `turn()` 开头 +1）。所以**触发是 N，编辑是 M（M>N）**。同一个 `(sessionId, turn)` 不能同时等于 N 和 M。
2. **生效 turn 可能混入非 review 原因**：M 的 next-step 提示与用户的新一轮 follow-up 在同一 turn 被 claim（`inbox.claim` 先 next-step 再 next-turn），模型的同一轮输出可能既回应 review 又回应用户；同 turn 的 `skill_manage` 调用不能全部归因给 review 注入。
3. **aux 根本没有平台 turn**：aux 的 `platformTools.execute` 入参只有 `calls/signal/agent`，没有 `log`/`toolStep`；`ToolRunContext` 无 turn；aux 的 tool loop 是插件进程内多轮 `runReview`（不等同于平台 agent turn），且与父会话异步并发/排队；`sessionId+turn` 没有可用的 turn 值。
4. **aux 结果通知另起 turn**：`followup` 为通知开自己的 turn；`inject` 延后到后续 turn；通知触发的编辑既不在触发 turn，也不在 aux run 内；只有 `noticeId`/原 `reviewRunId` 能关联回触发。
5. **跨会话**：deep review/子代理的写入在子会话（独立 sessionId）；父会话的 `sessionId+turn` 不匹配；需要子会话/运行信息。
6. **即使同一普通 turn，多轮“继续”也跨 turn**：如果一个 Skill 修改会话由用户多轮“继续/再改”组成，`sessionId+turn` 每轮都不同；它只能分组单 turn 内的 tool calls，不是完整语义会话的天然边界。
7. **上下文/调用 ID 取数缺口**：当前 `skill_manage` 的 `exec` 结构只读了 `agent`/`signal`；普通 turn 的 turn 需 `callId` 关联 `tool/call` 事件或改平台 seam；aux 路径没有 `tool/call` 事件（root call/result 被省略）。所以“直接拿 `exec` 的 session+turn”目前对普通 turn 也需补采集，对 aux 更不可能。

## 5. 建议的来源模型（替代单一 `sessionId+turn`）

保留 [UI-PROPOSAL.md](UI-PROPOSAL.md) 的 UI 方案，但把记录层改为**来源感知的原始 provenance**，读时按 `source` 派生 groupKey，而不是写死一个 `sessionId+turn`：

```ts
interface SkillEditProvenance {
  source: 'agent-turn' | 'review-aux' | 'review-inject' | 'review-notice' | 'curator' | 'merge' | 'manual' | 'external' | 'migration' | 'subagent-job'
  sessionId?: string        // 执行写入的 agent/子会话
  origin?: 'foreground' | 'subagent' | 'background_review' | string
  turn?: number             // 仅当写入真在某个平台 agent turn 内发生（普通模型直调/通知后的普通 turn）
  step?: number
  callId?: string           // 工具调用 ID（审计/关联 tool/call）
  rootCallId?: string
  triggerTurn?: number      // 阈值触发所在 turn（可能 ≠ 写入 turn）
  claimedTurn?: number      // 注入提示实际被 claim 的 turn（inject 路径）
  deliveryId?: string       // 注入提示/通知消息 ID
  reviewRunId?: string      // aux 复核 runId
  runId?: string            // 其他运行型（curator/merge/job）
}
```

读时派生分组（示例）：

- 普通直接编辑：`agent-turn:${sessionId}:${turn}`；子代理自己的普通 turn 用子会话 sessionId+turn。
- aux 复核：`review-aux:${sessionId}:${reviewRunId}`；另存 `triggerTurn` 用于文案。
- inject 复核提示生效后的编辑：`review-inject:${deliveryId}`（或 `sessionId + claimedTurn + deliveryId`）；触发 turn N 只作为 `triggerTurn` 展示，不用于分组。
- aux 通知后的编辑：`review-notice:${noticeId}`；保留原 `reviewRunId`/`triggerTurn`。
- curator/merge/运行型：已有 `runId` 或显式运行标识；手动/外部/迁移：按来源单列或不分。
- 旧记录缺 provenance：不分；不按时间猜。

**实施前必须验证/补齐**：
- 普通 turn：`skill_manage` 执行时记录 `exec.callId`/`rootCallId`，并与 session `tool/call` 事件关联取 `turn/step`；或由平台提供明确 seam（`ToolRunContext` 无 turn，不能凭空读）。
- aux：通过异步上下文（如 `runWith...`/ALS）把 `deliverAuxReview` 的 `{sessionId, triggerTurn, reviewRunId, trigger}` 传入 `skill_manage`/`SkillWriteService`；或给平台 `platformTools.execute` 增加可透传的 provenance（不改上游前提下优先插件侧上下文）。
- inject：记录 `deliveryId`（`rows/review.ts` L155 的 message id）、触发 turn、`claimedTurn`（`noticeEvent claimed` 的 turn）；不要假定它等于触发 turn。
- notice followup：记录 `noticeId` 与 followup 产生的 turn/上下文关联；不要把它并进 aux `reviewRunId` 的“执行编辑”组除非明确要表示“通知后的追加轮次”。
- 子代理/深度复核：跨会话需记录子会话/ job run 关联；不能只用父会话。

## 6. 对已认可 UI 方案的影响

- [UI-PROPOSAL.md](UI-PROPOSAL.md) 的 UI 原则全部保留；但**组头措辞不能一律写“同一轮对话”**：
  - 普通 agent-turn 直接编辑 →「本轮对话 · N 次修改」可以成立。
  - 注入复核（inject）→ 显示事实，例如「本次复核 · 第 18 轮触发 · 第 19 轮生效 · 2 次修改」；不能写成“同一轮”。
  - aux 复核 →「本次复核 · 第 18 轮触发 · 2 次修改」（run 内多轮工具调用归一组）。
  - aux 通知后的追加轮次 →「复核通知后的修改 · 1 次」或按 noticeId 组；不混进 aux run 组。
  - 无法确认来源的旧/外部记录 → 不分组。
- 结论：**记录字段必须先按来源区分，不能先统一落 `sessionId+turn` 再做 UI**；否则 inject/aux 两种主要路径都会出现错组/漏组。

## 7. 建议决策

1. 采纳 [UI-PROPOSAL.md](UI-PROPOSAL.md) 的 UI 方案与“先记录、后分组展示”的顺序；
2. **放弃把 `sessionId+turn` 作为通用分组键**；采用第 5 节的来源感知 provenance；
3. 先实现来源元数据（普通 turn、aux run、inject delivery、notice、run 型来源）；UI 分组作为下一阶段；旧记录不分组；
4. 若短期只能做一部分：优先记录 **aux 的 `reviewRunId + triggerTurn`** 与 **inject 的 `deliveryId + triggerTurn + claimedTurn`**，因为这两个路径是 `sessionId+turn` 直接失效的地方，且数据不记录就无法事后恢复。

> 后续设计收敛（2026-12-21 追加）：最干净的落地不是让历史/UI 按投递模式分别拼 key，而是把分组单位定为**实际执行轮次**（agent turn 或插件进程内 run）的 `editRoundId`，触发/注入/通知只作为该轮次的 `causes[]` 标注；见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)。本评估的逐模式结论仍成立，并作为该设计的动机与接缝验证清单。

> Round 1 独立审查修订（2026-12-22 追加）：审查发现 PTC 需用 `rootCallId`、aux 必须在 `run` claim 后绑定且复用 `tx.runId`、通知账本缺失、审批/restage/extract 不自动持久化、晚批准造成非连续组、job 子会话只读等；修订版设计见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md) v2，审查记录见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)。

> Round 2 独立审查修订（2026-12-22 追加）：新开的 3 个独立评审复评 v2（均为 `adopt with changes`），发现 ALS 优先级应优先、`legacy.tx.meta` 多事件覆盖、PTC 自动复核默认因审计探针不触发、inject 触发事实不能靠内存 ReviewNotice、审批/重暂存/extract 永不成组、手动 `/evolution review` 注入来源、merge runId 边界、8 语言/隐私/窗口等；设计升为 v3，见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md) 与 [REVIEW-ROUND-2.md](REVIEW-ROUND-2.md)。
