# Evolution 0.71.1 独立代码审计 — Review 领域

- 审计日期：2026-12-19
- 仓库：`D:\dsh\dsh-evolution-1.0`
- HEAD：`80da0a357cba7dc8115d506bdc048674e62f9c06`（工作树干净；`packages/evolution/package.json` 版本 `0.71.1`。本 checkout 中 `git tag --points-at HEAD` 未列出标签，本文以给定 HEAD 与源码为准）
- 平台参考：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`、`overlay\vendor`（忽略 `overlay/packages/evolution` 副本）
- 方式：只读审计。未修改、提交或格式化任何源码/配置，未运行发布命令、未触碰任何 DSH profile。仅运行现有 `node --test` 与不落盘的 `node --input-type=module -` 定向探针（fixture 使用系统临时目录）。

## 范围与方法

系统通读了以下实现及对应测试：

- `packages/evolution/src/domain/review/{model,debt,service,executor,report,analyzers,quality}.ts`
- `packages/evolution/src/rows/review.ts`
- `packages/evolution/src/jobs/review-aux.ts`（`rows/review.ts` 直接依赖的 platform model/tool port）
- `packages/evolution/src/shared/review-prompts.ts`
- `packages/evolution/src/platform/tool-events.ts`（通知窗口依赖的事件归一化与订阅）
- `packages/evolution/src/platform/config-schema.ts` 的 `reviewConfig`（139–206 行）
- `packages/evolution/src/client/settings/{params,param-copy}.ts` 与 `client/views/settings.ts` 的 review 设置卡
- `packages/evolution/src/client/{adapters.ts,views/review.ts}` 的 review 读模型
- `tests/review/*.test.ts`、`tests/platform/review-aux.test.ts`、`tests/ops/rows.test.ts`（review 段）、`tests/rows/config-schema.test.ts`（review 段）
- 既有文档：`docs/developer/architecture.md`、`docs/features.md`、`docs/tools.md`、`docs/commands.md`、`docs/security-and-operations.md`、`docs/configuration.md` 中 review 相关承诺
- 平台契约：`core/tools/src/{contracts,registry,index,batch}.ts`、`core/agent/src/runtime-types.ts`、`core/agent-loop/src/{agent,inbox}.ts`、`llm/llm/src/{types,index,message}.ts`、`llm/llm/src/assemble*.ts` 等实际类型与实现

现有测试基线：运行 review 相关的 5 个测试文件，`38/38 pass`（`review-model`、`review-executor`、`review-service`、`platform/review-aux`、`review/analyzer-health-signals`）。这些测试没有覆盖下文多数边界，且个别测试的 mock 形状与平台真实形状不一致。

## 结论摘要

共 **19** 条发现：**P0 0 条，P1 4 条，P2 12 条，P3 3 条**。所有列出的已确认缺陷均有静态代码证据，其中多条另用不改源码的定向探针复现。

最优先：

1. **P1** aux 模式的 completion 复核失败/不可用时永不重试（行适配器把 `trigger` 写死为 `cadence`，且端口缺失路径不回滚 one-shot）。
2. **P1** executor 的超时只在两轮之间检查，执行中的 model/tool 调用没有 deadline 定时中止；真实适配器也不看 `deadlineAt`，挂起的 review 可无限占住单飞租约。
3. **P1** 持久化的 `pendingDebt` 只写不读：进程重启后若先遇到一个未完成（aborted 等）边界或 notice settle，欠下的复核债务被 `#persist` 静默清掉。
4. **P1** inject 通知窗口只接线 `inserted`/`claimed`（claimed 还是靠 `user/message` 推断），从不观察平台 inbox 的 discarded / 被拒 step；一条未认领的提示被取消或拒绝后，该会话的自动复核窗口永久卡死到进程重启。

## 已确认缺陷（P1）

### P1-1 aux 模式完成通道的 one-shot 在失败/不可用时永久丢失

- 严重级别：P1
- 位置：`packages/evolution/src/rows/review.ts:133-138`（尤其 135 行 `trigger: 'cadence'`）、`rows/review.ts:128-131`、`rows/review.ts:139-145`、`packages/evolution/src/domain/review/service.ts:376-380`、`service.ts:443-447`、`service.ts:506-524`
- 置信度：已确认（定向探针复现）
- 机制/证据：
  - `turnEnd` 投递 completion 计划时执行 `markCompletion`（`service.ts:375-377`），返回 `plan.trigger === 'completion'`、`plan.kind === 'skill'`、`plan.tasks === ['skill']`（`model.ts:292-305`）。
  - `rows/review.ts` 的 aux 分支完全忽略 `plan.trigger`/`plan.kind`/`plan.tasks`，固定调用 `review.run({ trigger: 'cadence', ... })`。`#persistRunOutcome` 只在 `trigger === 'completion'` 时回滚 one-shot（`service.ts:445-447`），所以失败、partial、timeout、aborted 的 completion run 全都把 `completionFired` 留在 `true`。
  - 端口缺失时 `rows/review.ts:128-131` 直接 return，根本没有调用 `run()` 或回滚；`run()` 返回 `unavailable`/`skipped`（`service.ts:506-524`）也在 `#persistRunOutcome` 之前返回，同样不回滚。`run()` 抛错则被 `rows/review.ts:145` 的空 catch 吞掉。
  - 之后所有完成的边界都因 `!book.completionFired` 为假而不再进入完成通道（`service.ts:375`）。
- 定向验证：使 `skillReviewTrigger='completion'`、默认 aux；第一次 `turnEnd` 得到 `plan:{mode:'aux',trigger:'completion',kind:'skill',...}`；用失败端口再按行代码传 `trigger:'cadence'` 执行 `review.run`，得到 `failed` 且 `report.trigger='cadence'`；下一次 completed `turnEnd` 的 `plan` 为 `null`。现有测试 `review-service.test.ts:147-176` 通过直接传 `trigger:'completion'` 绕过了行适配器，因此没发现。
- 影响：默认 aux 模式下，只要启用 `skillReviewTrigger=completion|both`，任何一次模型失败/缺端口/并发跳过都会永久失去该会话的 completion 复核；与文档 `docs/features.md:155` 的“失败/超时回滚 completion one-shot，下一边界重试”直接矛盾（RT-15 只在服务单测的调用方式下成立）。
- 建议修复：`rows/review.ts` 必须传 `trigger: plan.trigger`、`kind: plan.kind`，并在 aux 执行入口对 `ports === undefined`、`run` 的 `unavailable/skipped`、`run` 抛错统一回滚 completion（或改为由 `turnEnd` 只在真正成功执行后消费、其余情况显式 `rollbackCompletion`）。补一条走 `rows/review.ts` 的 completion 失败→下一 completed 边界重试的测试。

### P1-2 executor 超时根本没有在 model/tool 调用中执行

- 严重级别：P1
- 位置：`packages/evolution/src/domain/review/executor.ts:498-508`（只创建外部 signal 的监听，没有 deadline timer）、`executor.ts:425-445`（只在每轮开始检查 `deadlineAt`）、`executor.ts:360-421`（工具批次没有剩余时间检查/中止）、`executor.ts:525-545`（结束状态推断）；真实端口 `packages/evolution/src/jobs/review-aux.ts:114-146`（`next` 不读取 `deadlineAt`，只透传未在超时点 abort 的 `signal`）
- 置信度：已确认（定向探针复现）
- 机制/证据：
  - `runReview` 只有在 `external` signal abort 时调用 `controller.abort()`；`deadlineAt` 只在 `runRound` 开头被比较（`executor.ts:427-429`），模型请求和工具执行期间没有任何定时器或 `AbortSignal.timeout`。
  - 真实 `createReviewPorts().model.next` 接收 `input.signal` 并直接传给 `llm.stream`，不消费 `deadlineAt`；工具 port 连 `deadlineAt` 都拿不到。因此模型流挂住、工具写锁死等情况下 review 无上限等待。
  - 超时后模型若正常返回 `review_done`，`runRound` 会返回 `completed`（`executor.ts:479`），实际耗时早已超过 `reviewTimeoutMs`。
  - `service.run` 的 claim TTL 是 `max(1000, deadlineAt-now+30_000)`（`service.ts:521`）。挂住超过租约后，`VaultRunService.claim` 会把旧 run 标 `interrupted` 并允许新 run 启动（`src/vault/run-service.ts:88-121`）；旧执行若之后返回，`#persistRunOutcome` 先写 completed 事件/artifact/状态，再 `run.finish` 时因 `record.status !== 'running'` 抛 `INVALID_STATE`（`vault/run-service.ts:135-147`），形成 run 行 interrupted 但事件 completed 的分裂（另见 P2-13）。
- 定向验证：`runReview({timeoutMs:30, ports:{model:{next:()=>new Promise(()=>{})},...}})` 在 150ms 后仍未 settle，且传给 model 的 `signal.aborted === false`。现有 `review-executor.test.ts:202-217` 只测了“model 30ms 后返回，下一轮开始前看到已过 deadline”，没有测执行中挂起。
- 影响：`reviewTimeoutMs` 名义预算在真实接线中不约束单次模型/工具调用；一次挂起的 aux review 可以永久占用该 session+kind 的 claim（直到租约过期后又被重复启动），并在后台保留工具执行/状态写入，超时状态也常被误报为 completed/partial。
- 建议修复：在 `runReview` 用 `setTimeout` 在 `deadlineAt`（以及每轮 `min(remaining, 60s)` 若需要）abort 内部 controller，并区分 `timeout` 与外部 `aborted`；向 model/tool port 传递已会在 deadline abort 的 signal；工具批次/等待前检查剩余时间；结束时 `clearTimeout`。`review-aux` 的 model/tool 应把 signal 真正连到 `llm.stream`/`tools.execute`。

### P1-3 重启后持久化的 `pendingDebt` 会被未完成边界/notice settle 清掉

- 严重级别：P1
- 位置：`packages/evolution/src/domain/review/service.ts:244-267`（`#persist` 只按传入的 `owed` 决定是否写 `pendingDebt`，且不合并 `state.pendingDebt`）、`service.ts:318-320`（notice settle）、`service.ts:342`（non-aux/非 completed 只传 `book.owed`）、`service.ts:196,308`（新实例的 `book.owed` 为空）
- 置信度：已确认（定向探针复现）
- 机制/证据：
  - aux 完成边界把 `merged = OR(state.pendingDebt, book.owed, advancedDebt)` 写入 `state.pendingDebt` 并清零对应计数（`service.ts:330-335`），随后 `#debt.mergeDue` 也进入内存 `book.owed`。
  - 进程重启后 `DebtBookStore` 是空的（`book.owed = {memory:false,skill:false}`）。下一次 `turnEnd` 若 `reasonKind !== 'completed'`，走 `else` 分支后 `completed && aux` 为假，`#persist(sessionId, state, book.owed)` 用空 owed 调用；`#persist` 构造 `next` 时只写 `hasDebt(owed) ? {pendingDebt: owed} : {}`，不保留 `state.pendingDebt`，于是已持久化的欠债被删除。`noticeEvent` 在重启后 settle 也同理传 `result.book.owed`（空），同样清掉。
  - 定向探针输出：进程一 completed 边界后 `{"turnsSinceMemory":0,"turnsSinceSkill":3,"lastTurn":1,"pendingDebt":{"memory":true,"skill":false}}`；新建 `ReviewService` 后先来一个 aborted 边界，状态变为 `{"turnsSinceMemory":0,"turnsSinceSkill":3,"lastTurn":2}`（`pendingDebt` 消失），owed 全 false；再 completed 边界 `plan:null`，memory 复核债务永久丢失。
- 影响：违背 `docs/features.md:154` 的“债务/计数持久化在 `review.state:<sessionId>` meta；重启可续”。用户在 aux review 尚未执行/消费时重启，只要下一个边界被中止（或仅触发一个 notice settle），已欠的 memory/skill 复核便丢失。
- 建议修复：`DebtBookStore` 在每 session 读取时从 `state.pendingDebt` 水合（或 `turnEnd/noticeEvent/#persist` 在计算 owed 时总是 `orDebt(state.pendingDebt, book.owed)`，并让 `#persist` 从完整 state 复制 `pendingDebt` 而非只看入参）。补“重启 + aborted 边界 + 下一 completed 边界仍投递 debt”的测试。

### P1-4 inject 通知窗口在消息被 discarded / 被拒 step 后永久卡死

- 严重级别：P1
- 位置：`packages/evolution/src/rows/review.ts:170-223`（session/event 监听只处理 turn-start/user-message/assistant-message/tool-call/turn-end；通知只发 `inserted` 和由 `user/message` 推断的 `claimed`）、`rows/review.ts:162-163`、`packages/evolution/src/domain/review/service.ts:274-281`（`noticeEvent` 支持 discarded）、`service.ts:346-358`（`noticeOutstanding` 阻断新计划）、`packages/evolution/src/domain/review/debt.ts:67-82`
- 置信度：已确认（静态；平台事件契约已核对）
- 机制/证据：
  - 插件只在 `agent.inject` 成功后 `void review.noticeEvent(..., {kind:'inserted'})`，之后仅在 `session/event` 的 `user/message` 里推断 `claimed`。源码中没有任何 `discarded` 调用方（仅测试调用），也没有订阅平台 Cordis 事件 `agent/inbox/discarded` / `agent/inbox/claimed`。
  - 平台 `runtime-types.ts:318-337` 明确定义三种 inbox 事件；`core/agent-loop/src/inbox.ts:285-311` 在 clear/cancel 丢弃消息时 emit `agent/inbox/discarded`。另外 `runtime-types.ts:319-329` 说明若 proposed step 被拒绝，claimed 消息不会重发 `user/message` 也不会 discarded，直接结束。
  - 一旦提示被丢弃/被拒，`book.notice` 留在 `{messageId, turn:null}`（或始终没被置为 claimed）且 `noticeEvent(discarded)` 从未调用。之后每个 completed 边界的 `noticeOutstanding = book.notice !== undefined && !settlesHere` 恒真（`service.ts:349`），`plan` 返回 null；completion 分支也因 `!noticeOutstanding` 失败（`service.ts:375`）。`book` 仅内存保存，只有进程重启能恢复。
- 影响：inject 兼容模式（文档称持续支持）下，用户在一次待处理自动复核提示被取消/清空/stepper 拒绝后，该会话的自动复核和完成通道复核全部停止，直到重启。aux 若通过错误路径写入了 notice 同样受影响。
- 建议修复：直接监听平台 `agent/inbox/inserted|claimed|discarded`（或 session 侧对应持久事件），用 `agent.session.id` 映射 session，并把完整 message 交给 `noticeEvent`；至少在每次 `turn/end`/session 生命周期对账未决 notice（超时/已不在队列则 settle）。补 discarded 与被拒 step 的行级测试。

## 已确认缺陷（P2）

### P2-1 结果通知被误认成复核提示，导致下一回合计数被清零并跳过完成通道

- 严重级别：P2
- 位置：`packages/evolution/src/rows/review.ts:142-143`（结果通知 source 含 `summary: REVIEW_RESULT_SUMMARY`）、`rows/review.ts:184-186`（claimed 时只传 `{kind:'evolution-review', form:'notice'}`，丢掉 summary）、`packages/evolution/src/domain/review/model.ts:121-127`（`isReviewNotice` 靠 summary 排除结果通知）、`model.ts:130-139`、`service.ts:315-320,370-371`
- 置信度：已确认（定向探针复现）
- 机制/证据：`isReviewNotice` 设计上排除 `source.summary.startsWith('self-improvement review')` 的结果通知。但行适配器处理 `user/message` 时对所有 `source.kind === 'evolution-review' && form === 'notice'` 的消息都构造**没有 summary** 的 source 调用 `noticeEvent(claimed)`。结果通知（`reviewNotice=all` 的 completed，或默认 `errors` 的 partial/failed/timeout/aborted）因此被当作 prompt notice：若当前没有 notice，`noticeAfter` 创建 `{messageId: 结果通知 id, turn: acc.turn}`；该回合 `turnEnd` 命中 `settlesHere`（turn 相等），清零计数并直接 `return`，不执行 `advanceReview`，也不进入完成通道。
- 定向验证：turn 1 后状态 `{turnsSinceMemory:3,turnsSinceSkill:3,lastTurn:1}`；用结果通知 id + 无 summary source 调 `claimed(turn:2)`，返回 `notice:{messageId:'result-notice-id',turn:2}`；turn 2 completed（toolCalls=2）后状态变为 `{turnsSinceMemory:0,turnsSinceSkill:0,lastTurn:1}`，`plan:null`、`delivery:null`。
- 影响：默认 `errors` 模式下每次非完成结果通知都会污染通知窗口；`reviewWakeInject=true`（默认）用 followup 开出的结果回合尤其会被吞掉全部信号；`reviewWakeInject=false` 时结果通知在下一次用户回合被认领，会把用户该回合的计数/完成机会清零。同时结果通知被排除在 `acc.messages` 之外，窗口状态与 `reviewNotice` 语义不一致。
- 建议修复：claimed 事件保留原始 `data.source`（至少 `summary`），并先用 `isReviewNotice` 过滤；结果通知不应进入 `noticeEvent`。增加一条“结果通知 user/message 不改变 notice/计数”的测试。

### P2-2 `#persist`/`#persistRunOutcome` 的 CAS 重试写入过期快照，丢失并发更新

- 严重级别：P2
- 位置：`packages/evolution/src/domain/review/service.ts:239-267`（`next` 在循环外一次性构造，重试只重读 `prev` 作为 `expect`）、`service.ts:451-473`（`state` 在循环前读取，重试仍写同一 `nextState`）；注释 `service.ts:241-242` 声称“recomputed from the fresh value”但代码未做
- 置信度：已确认（定向探针复现）
- 机制/证据：`#persist` 先计算 `next`，然后在每次重试只重新读取 `prev`，`home.state` 成功后写的是旧 `next`。`home.state` 的 meta CAS 在 `change/vault-state.ts:197-200` 对 `expect` 不匹配抛 STALE，失败事务不提交。若两个同 session 的边界并行（或 run outcome 与边界并行），后一个重试会用旧快照整体覆盖前一个的计数/`lastTurn`。
- 定向验证：同一 `ReviewService` 并发 `Promise.all(turnEnd(turn1, toolCalls=3), turnEnd(turn2, toolCalls=4))`，最终持久状态 `{"turnsSinceMemory":4,"turnsSinceSkill":4,"lastTurn":2}`，而不是预期的累计 7（或至少不丢 turn1）；`lastTurn` 也只保留 2。
- 影响：并发 turn/end 或 aux run 结束与新边界重叠时静默丢失 review 计数/欠债/最后回合号，可能延迟复核、错误重置节奏。`#persistRunOutcome` 同理还会用旧 `state` 覆盖新计数。
- 建议修复：每次重试都从 `home.read` 取最新 state 重新执行 `advanceReview/mergeDue` 与状态构造（或把整个 turnEnd 事务化到单次锁内/CAS 循环内）；必要时对同 session 加 in-process 串行队列。补并发测试。

### P2-3 aux review 执行期间到达的 turn-end 边界被整段丢弃

- 严重级别：P2
- 位置：`packages/evolution/src/rows/review.ts:108-110`（`if (review.isReviewRunActive(sessionId)) return` 在 `turnEnd` 之前返回）、`rows/review.ts:170-219`（turn-end 已从 `accumulators` 删除）、`packages/evolution/src/domain/review/service.ts:403-425`（`#inflight` 只在 `#executeAux` 期间 +1/-1）、`service.ts:530-533`
- 置信度：已确认（静态代码路径）
- 机制/证据：listener 在 turn-end 先 `accumulators.delete(sessionId)`，再异步 `deliver`。`deliver` 开头若 `isReviewRunActive` 为真（aux review 正在 model/tool loop 中，默认最多 12 轮、300s 名义超时），直接 return；该边界的 `advanceReview`、`cumulative` 累加、`notice` settle、完成通道判断全部没有发生。`isReviewRunActive` 只看 `#inflight`，而且在 `#executeAux` 的 `finally` 中先减到 0，之后 `#persistRunOutcome` 还有一段 await 窗口同样可被新边界并发进入。
- 影响：aux review 运行期间用户继续对话时，这些已完成回合不计入 cadence、不触发 completion、不清算已认领 notice；与文档 `docs/features.md:154` 的“超出保留债务到下一个完成边界”不同——这里连计数与边界本身都丢了。
- 建议修复：`deliver` 无论是否有 run 在飞都应先 `turnEnd` 推进计数/债务；只在启动第二个执行时排队/延迟，或返回计划后由服务层合并为“最多一个 trailing run”。把 `#inflight` 的覆盖范围延伸到整个 claim→persist→finish 或明确分离“执行中”与“持久化中”。

### P2-4 完成通道累计值只在内存、且把 aborted 回合的工具调用也算进去

- 严重级别：P2
- 位置：`packages/evolution/src/domain/review/service.ts:197`（`#cumulative` 仅内存）、`service.ts:344-345`（所有 `turnEnd` 无条件累加 `input.signals.toolCalls`，不检查 `completed`）、`service.ts:375`（用累计值判断完成阈值）、`model.ts:260-263`
- 置信度：已确认（定向探针复现）
- 机制/证据：`#cumulative` 不写入 `review.state`；每次 `turnEnd`（除 `reviewEnabled=false` 早退）在分支合并前无条件 `+ input.signals.toolCalls`。因此 aborted/error 回合的工具调用进入完成阈值。探针：`skillReviewCompletionMinToolCalls=3`，turn1 `reasonKind='aborted', toolCalls=5` → `cumulative=5`、plan null；turn2 `reasonKind='completed', toolCalls=0` → 直接触发 completion plan（`cumulative=5`）。新建 service 对同一 session 再做 completed 边界时 `cumulative` 从 0 重计（探针输出 `cumulative:1`、completion plan null）。
- 影响：与 `docs/features.md:153-154`“累计所有完成回合的工具调用”“计数持久化…重启可续”不符：中止回合会提前触发 completion，重启会丢掉阈值进度；另外 `completionFired` 也是内存态，重启后同一 session 可能再次触发 completion one-shot。
- 建议修复：把累计值（至少按 session）纳入 `ReviewState` 持久化，或从持久的事件/tool 计数推导；只在 `completed` 边界累加（并明确是否排除 review 自身回合）；`completionFired` 若要求真正每 session 一次应持久化并说明重启语义。

### P2-5 平台 LLM 的 `finish.reason` 是对象而非字符串，错误/中止被误判为 partial；usage 也完全丢弃

- 严重级别：P2
- 位置：`packages/evolution/src/jobs/review-aux.ts:8-16`（本地 `StreamChunk.reason?: string`）、`review-aux.ts:136-145`（`chunk.reason === 'error'` 永不成立）、`review-aux.ts:26-29,146`（不收集 usage）；平台契约 `D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages\llm\llm\src\types.ts:163-172`（`FinishReason` 是 `{kind:'stop'|'tool-calls'|'max-tokens'|'aborted'|'error'}` 对象）、`types.ts:496-508`（`finish` 与 `usage` chunk 定义）、`llm/src/index.ts:1060-1137`（适配器异常被归一化为 terminal failure chunk，而不是抛出）
- 置信度：已确认（定向探针复现）
- 机制/证据：真实流终态 `reason` 是对象；平台 `LlmRuntime.stream` 把 adapter/prepare 异常转成带 `reason:{kind:'error',failure}` 的 finish chunk（或 `reason:{kind:'aborted'}`），`for await` 正常结束不抛。`review-aux` 用 `chunk.reason === 'error'` 判断，永远为假，返回空 toolCalls 的普通 turn；executor 的 `runRound` 见 `calls.length===0` 返回 `partialReason:'no-review-done'`，最终 `status='partial'`，`error` 为空，`review.failed` 事件里也没有 provider 错误文本。定向探针：`llm` yield `{type:'finish',reason:{kind:'error',failure:{message:'provider down'}}}`，`model.next` 正常 resolve `{text:'',toolCalls:[]}`。
  - 同时 `review-aux` 从不处理 `{type:'usage',usage}`；`ReviewModelTurn.usage` 永远缺失，`#persistRunOutcome` 的 usage 统计和 `report.execution.usage` 永远为空，`trace` 的 token 列恒为 0，`cacheMiss` 恒 false（report.ts:124）。
- 影响：模型/供应商失败、外部 abort、max-tokens 截断都被错误归类为 `partial/no-review-done`，错误原因不可见、通知文案与 run 状态失真；成本/缓存指标全丢，`cacheMiss` 质量信号失效。
- 建议修复：按平台 `StreamChunk` 类型（最好直接引用平台类型或做收窄校验）处理 `reason.kind`：`error` throw 带 `failure.message` 的错误（让 executor 归 `failed`）、`aborted` 按 signal/abort 处理、`max-tokens` 可视为 partial 并记录原因；累加 `usage` chunk 到 `ReviewModelTurn.usage` 并让 trace/报告使用。补平台真实形状的测试。

### P2-6 平台工具错误码位于 `result.error.info.code`，适配器读了不存在的 `result.error.code`

- 严重级别：P2
- 位置：`packages/evolution/src/jobs/review-aux.ts:51-53`（`PlatformToolsLike.execute` 的返回类型写成 `error?: { code?: string }`）、`review-aux.ts:162-172`（`result.error?.code`）；平台契约 `D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages\core\tools\src\contracts.ts:375-389`（`ToolFailure` 是 `{ message, info?: ToolErrorInfo }`，`ToolErrorInfo.code` 在 `info` 下）、`contracts.ts:459-466`（`ToolExecutionFailure.error: ToolFailure`）、`core/tools/src/registry.ts:84-95`（返回 `ToolCallResult.result`）
- 置信度：已确认（平台类型/实现静态核对；插件现有测试 mock 了错误形状）
- 机制/证据：平台真实失败的 `result.error` 没有顶层 `code`，`code` 在 `result.error.info.code`。`review-aux` 把 `result.error?.code` 转成 `ReviewToolResult.code`，所以真实接线中 code 永远 undefined；executor 的 `errorKindOf`（`executor.ts:228-236`）映射的 STALE/READ_REQUIRED/HOME_BUSY/SKILL_AMBIGUOUS_EDIT 等 action.errorKind 全部丢失。`tests/platform/review-aux.test.ts:49-52` 的 mock 返回 `result: {isError:false,...}` 没测失败；`review-executor.test.ts` 的 fake port 直接传 `code`，因此均未发现。
- 影响：真实复核的失败动作只剩 `{status:'error'}`，无法在报告/UI/诊断里区分 stale、busy、unobserved、ambiguous、not-found 等；`review_wait`/重试指导与错误归因质量下降。与执行器协议“code 是结构化错误码”契约不一致。
- 建议修复：读取 `result.error?.info?.code`（并按平台类型收窄 content/error），或将 `ReviewToolResult.code` 的映射函数抽成共享适配；新增用真实 `ToolExecutionFailure` 形状的测试。

### P2-7 quality 分析器把已归档/已删除技能的 usage 记录也纳入评分与告警

- 严重级别：P2
- 位置：`packages/evolution/src/domain/review/analyzers.ts:137-157`（先取全部 `deps.usage.allUsage()` 并直接传给 `computeQualityScores`，只对 live `tree` 补空记录，未过滤非 live 项）、`packages/evolution/src/domain/review/quality.ts:68-90`（对 usage map 每一项评分，不看 state）、`packages/evolution/src/domain/skills/usage-service.ts:158-162,195-214`（`allUsage` 包含非 live 的 archived/deleted 记录）；对照 `packages/evolution/src/domain/curator/scan.ts:104-111` 明确先过滤 `liveUsage`
- 置信度：已确认（定向探针复现）
- 机制/证据：`allUsage()` 返回所有 `skill:*` usage 行（包括非 live 记录，并按 archive 历史标 `state:'archived'`）。`qualityScoresOf` 注释称“over current library”，但只给 live tree 补 `emptyRecord`，没有像 curator 一样把 usage 过滤到 `tree` 后再评分。探针：在空技能库中仅写入一条 `skill:ghost` 的 archived usage（200 天前），`review.analyze().quality.scores` 返回 `[["ghost",0.26375,true]]`，`review.view().quality` 与 `findings` 中都出现 `quality.low ghost`。
- 影响：已删除/归档技能会继续出现在 review 的 quality 告警和 UI 质量表中，制造幽灵 finding；与 curator 的 live-set 评分/写回不一致。长期运行后归档越多，误报越多。
- 建议修复：像 `curator/scan.ts` 一样构造 `treeSet` 过滤 `usage`（或过滤 `computeQualityScores` 结果到 `tree`），只对 live 技能出评分/告警；补 archived-skill 排除测试。

### P2-8 多个 review 配置项被 schema/文档承诺但运行时从未读取

- 严重级别：P2
- 位置：`packages/evolution/src/domain/review/service.ts:62-85`（`substantiveMin*` 只取 `substantive` 参数，不读 `config`；`sessionScoped` 读入 settings 后无任何使用）、`packages/evolution/src/rows/review.ts:79`（构造 `ReviewService` 未传 `substantive`）、`packages/evolution/src/platform/config-schema.ts:163-170,195-199`、`docs/features.md:151`、`docs/configuration.md:167-168,191-193`；全 src 无 `review.activity.maxItems`、`review.analyzers.feedback.path` 消费点
- 置信度：已确认（静态 grep + 配置读取链）
- 机制/证据：
  - `review.substantiveMinToolCalls/MinUserChars/MinAgentChars` 默认 schema 3/200/500 看似可配，但 `resolveReviewSettings` 的 `settings.substantiveMin*` 只取 `substantive?.min* ?? REVIEW_DEFAULTS.*`（`service.ts:82-84`）；生产唯一构造点 `rows/review.ts:79` 没传 `substantive`。所以用户改这三个 key 完全无效，永远用常量 3/200/500，与 `docs/features.md:151`“阈值来自 review.substantiveMin*”矛盾（`config-schema.ts:165` 的注释也承认“not read by the 1.0 service”）。
  - `review.sessionScoped` 读进 `ReviewSettings.sessionScoped`（`service.ts:81`），但 `turnEnd/state/#stateKey` 永远按 `sessionId` 分状态（`service.ts:222-237,305-343`）；schema 注释“false 时 process-wide”不成立。
  - `review.activity.maxItems`（schema 195-199）没有任何读取方；`review.analyzers.feedback.path` 也无运行时读取。通过 `/evolution params` 或 configForms 修改这些字段不会改变行为。
- 影响：运维/用户改配置得到“保存成功但行为未变”，排查和调参失效；形成死配置 API 与文档承诺漂移。`review.sessionScoped=false` 时实际上仍按 session 隔离，与 schema 契约相反。
- 建议修复：在 `resolveReviewSettings` 里从 `config` 读取三个 substantive 阈值并 clamp 到合理整数/下限；实现 `sessionScoped=false` 的聚合状态或把该字段明确标为废弃/移除；给 `activity.maxItems`/`feedback.path` 接上消费点或从 schema/设置页/文档删除。每条都补配置→行为变化的测试。

### P2-9 run 结果持久化非原子：先改内存债务，再写 artifact/event/meta，最后单独 finish run

- 严重级别：P2
- 位置：`packages/evolution/src/domain/review/service.ts:441-447`（先 `consume`/`rollbackCompletion` 改内存 book）、`service.ts:458-468`（`home.state` 写 artifact/event/meta/state）、`service.ts:475-482`（独立 `home.run.finish`）；`packages/evolution/src/vault/run-service.ts:135-147`（finish 遇非 running 抛 `INVALID_STATE`）
- 置信度：高（静态事务边界核对；未注入故障复现）
- 机制/证据：`#persistRunOutcome` 在持久化成功前就修改了 in-memory `#debt`；`home.state` 的 B 事务只包含事件/artifact/meta，不包含 run 状态；`home.run.finish` 是另一个独立事务，且在 run 被租约回收后必定抛错。故障路径：
  - 若 `home.state` 因 PLAN_TOO_LARGE/STALE 耗尽/IO 错误失败：in-memory 已 `consume`，但持久化 state 仍带旧 `pendingDebt`；下次同进程边界 `orDebt(state.pendingDebt, book.owed, advancedDebt)` 会“复活”欠债并重复跑一遍，或若持久化成功而 finish 失败则债务已消费但 run 行仍是 interrupted。
  - 若 `home.state` 成功而 finish 失败（挂起超过租约后非常现实，见 P1-2）：事件已 `review.completed`、artifact 已落库、债务已消费，但 run 行由 `VaultRunService.claim` 标为 interrupted，审计视图出现 completed 事件 + interrupted run 的分裂；`review.run` 还会向调用方抛错，被 `rows/review.ts:145` 吞掉。
- 影响：崩溃/租约过期/持久化错误时 run 记录、事件、债务、报告不一致，可能重复执行或永久漏复核；审计不可信。
- 建议修复：把“写 report/event/meta/state + run finish + debt 结算”纳入同一事务或可回滚协议：先做持久化（含 run 终态）再提交内存债务；若必须分两步，失败时恢复内存 book 并提供补偿/重试。至少 `finish` 前检查 lease/owner，并把租约回收与结果提交冲突定义成明确结果而非先写事件后抛错。

### P2-10 并发/内存治理缺失：文档承诺“最多 8 个复盘在飞”，实际无上限；session 级 Map 无清扫

- 严重级别：P2
- 位置：`docs/features.md:154`、`packages/evolution/src/domain/review/service.ts:197-198`（`#cumulative`、`#inflight`）、`service.ts:344-345`（只写不删 `#cumulative`）、`packages/evolution/src/domain/review/debt.ts:92-102`（`sweepDeadSessions` 无任何调用方）、`rows/review.ts:107,177-211`（`accumulators` 只在 turn-end delete，session 中途销毁/无 turn-end 则永久驻留消息引用）
- 置信度：已确认（静态；未压测）
- 机制/证据：全 review 源码没有全局并发计数/信号量/队列上限，`#inflight` 只是按 session 计数，且只在 `#executeAux` 内；不同 session 的每个 completed 边界都立即 `void deliver` 启动 aux model loop（最多 12 轮、每轮工具批次），并发数随活跃 session 无界增长。`#cumulative` 对每个出现过的 session 永久保留；`DebtBookStore.#books` 只增不减，提供的 `sweepDeadSessions` 从没接线。`accumulators` 在 turn-start 创建，仅 turn-end 删除；若 session 被关闭/崩溃/清空而未发 turn-end，会保留包含完整消息对象的数组。
- 影响：长期运行/多会话时内存单调增长（`accumulators` 还会 retain 大消息内容）；大量会话同时完成边界会造成模型/工具/数据库并发尖峰，缺少文档承诺的背压与全局成本上限。
- 建议修复：实现全局最多 8 个在飞（按 session 合并/排队），超出保留债务待完成/空闲重试；在 session disposed/clear 或 TTL 后清理 `#cumulative`、`#books`（调用 `sweepDeadSessions`）与 `accumulators`；把文档的 8 并发规则变成测试。

### P2-11 aux 复核的“冻结父前缀”丢失全部工具结果与角色，所有消息被压成一条 user 文本

- 严重级别：P2
- 位置：`packages/evolution/src/rows/review.ts:170-208`（只把 `user/message` 的 data 与 `assistant/message` 的 `data.message` 放入 `acc.messages`；`tool-call` 只计数；`tool/result` 甚至不在 `normalizeSessionFeedEvent` 映射 `platform/tool-events.ts:468-482` 中）、`packages/evolution/src/jobs/review-aux.ts:84-99`（`parentText` 只提取 text block/字符串）、`review-aux.ts:115-125`（把所有父消息前缀加 `[parent n]` 合并成一条 `role:'user'` 消息）
- 置信度：已确认（静态；平台 session 事件中工具结果是独立 `tool/result` 事件）
- 机制/证据：aux reviewer 的上下文只包含 user 文本与 assistant 的文本块；工具调用参数、工具结果内容（命令输出、读文件结果、`/skill` 加载的 `skill_instructions` 正文）全部不进 boundary。`parentText` 即使遇到 `assistant/message` 的 tool-call/非文本 block 也丢弃；随后所有父消息不论 user/assistant 都塞进一条 `role:'user'` 字符串。system prompt 让模型“Review the conversation above”，并判断“loaded skill proved wrong/incomplete”或“reusable technique emerged”，但它看不到实际工具结果/加载的技能正文，只能基于助手总结文本猜测。
- 影响：这是 aux 复核质量的结构性缺陷——模型可能看不到关键证据（报错、命令结果、已加载技能内容）却要判定是否沉淀技能/记忆，导致遗漏、误写或泛泛 no-op；也是“冻结父前缀”承诺与实际发给模型的内容不一致。
- 建议修复：订阅/归一化 `tool/result`（以及 assistant content 的非文本块），按真实角色与 tool-call/tool-result 结构重建请求；至少保留 `messages` 的 role/content 边界并把工具结果作为 role tool（或平台认可的投影）提供给模型；如需成本控制做有界摘要而非删除。补一条带工具结果/加载技能的 aux boundary 快照测试。

### P2-12 aux 复核未绑定插件生命周期/取消信号，卸载或 HMR 后仍在执行与写回

- 严重级别：P2
- 位置：`packages/evolution/src/rows/review.ts:72-227`（`apply(ctx)` 只对事件订阅经 `attachToolEvents` 走 effect；`review` 是闭包局部，没有 `ctx.effect` 返回 disposer）、`rows/review.ts:133-138`（调用 `review.run` 不传 `signal`）、`packages/evolution/src/domain/review/service.ts:135-148`（run 支持 signal）、`service.ts:516-527`、`jobs/review-aux.ts:128-135,157-161`（signal 只来自 executor，而 executor 只接外部 signal 或内部 timeout，当前 timeout 不 abort）
- 置信度：已确认（静态代码路径）
- 机制/证据：`ReviewService` 在 `apply` 内 new 出来，没有向插件 ctx 注册释放回调，`deliver` 的 `review.run` 没传 `signal`；`runReview` 的 external signal 永远 undefined。插件被禁用/重载/会话关闭时，`attachToolEvents` 的 disposer 只移除 listener，已在飞的 aux model loop 继续运行并可通过 parent agent 的 tools 执行 `memory`/`skill_manage` 写操作；完成后还会用闭包里的 `agent.followup/inject` 往已卸载的会话送通知（`rows/review.ts:140-144`）。`#inflight` 仅内存状态，卸载后同样不清理。
- 影响：热重载/禁用插件后出现“幽灵复核”继续消耗模型、写技能/记忆并投递通知；生命周期不可控，用户关闭插件不能立即停止后台工作，也与平台“operation-lifecycle controller / disposal”约定不符。
- 建议修复：在 `apply` 用 `ctx.effect`/生命周期信号创建 `AbortController`，`deliver` 把 signal 传给 `review.run`，卸载时 abort 所有在飞 review；`runReview` 同样应确保 timeout abort（见 P1-2）。卸载后不要再投递结果通知或变更状态。

## 已确认缺陷（P3）

### P3-1 旧布尔 `reviewNotice` 在设置页被显示成非法值/首个选项，与运行时映射不一致

- 严重级别：P3
- 位置：`packages/evolution/src/client/settings/params.ts:121`（select 仅 `['errors','all','off']`）、`packages/evolution/src/client/views/settings.ts:60-64,91`（直接以 `controlText(effectiveValue)` 作 select value）、`params.ts:159-162`（布尔值显示为 `'true'/'false'`）；运行时映射 `packages/evolution/src/domain/review/service.ts:67-68`（`true→all`、`false→off`），兼容测试 `tests/rows/config-schema.test.ts:611-618`
- 置信度：已确认（静态）
- 机制/证据：schema 保留 `z.boolean()` 旧值兼容，运行时把 `true` 解析为 `all`、`false` 解析为 `off`；但设置页 select 的选项只有三个字符串，当前值 `true` 没有匹配 option，UI 呈空白或浏览器显示首项 `errors`，`invalidReason` 判定 `'true'` 不在 values 中而禁用 Apply，用户看到的值与真实运行值相反/不可解释。
- 影响：升级用户残留布尔配置时设置卡显示错误状态，容易误判当前通知模式；虽不改变运行时行为，但属于旧兼容分支与客户端呈现脱节。
- 建议修复：客户端显示层把布尔旧值 normalize 成 `all/off`（或迁移/写回字符串），`effectiveValue` 对 select 做兼容映射并加客户端测试；长期可在 schema 迁移后移除旧布尔。

### P3-2 health 分析失败时 citations 静默变成“已启用但零发现”

- 严重级别：P3
- 位置：`packages/evolution/src/domain/review/analyzers.ts:178-208`（citations 只从 `report` 生成，`report===null` 时为空，无 citations.error）、`analyzers.ts:53`（citations 只有 enabled/findings/incomplete/error?）、`analyzers.ts:7-10`（模块头承诺“failed/absent read is never reported as a clean pass”）、`analyzers.ts:188-219`（health 异常仅写 health.error，citations 保持 enabled:true/findings:[]/incomplete:[]）
- 置信度：已确认（静态）
- 机制/证据：`assessHealth()` 抛错时 `healthOf` 返回 `{report:null,error}`，`citations` 初始 `{enabled:true, findings:[], incomplete:[]}` 后因 `report === null` 不填任何内容且没有 error；`review.view().warnings` 只加 `health analyzer: ...`，`citations` 读模型无法区分“检查过且无问题”和“未检查”。
- 影响：健康扫描失败/禁用时，review 的引用完整性结论变成静默 clean，可能漏报悬空引用；与模块自身不伪造 clean pass 的契约矛盾。
- 建议修复：给 citations 增加 unavailable/error（健康失败时透传 `analyzers.health.error` 或标记 `enabled:false`/`incomplete` 含未知标记）；在 findings/warnings 中显式暴露未计算。

### P3-3 死代码与重复实现（含未使用状态/重复 OR/warnings）

- 严重级别：P3
- 位置：
  - `packages/evolution/src/domain/review/debt.ts:80-82` `adoptNotice` 全仓无调用
  - `packages/evolution/src/domain/review/executor.ts:309,447,523,559` `LoopState.cacheMiss` 只赋值不返回，`report.ts:124` 又从 trace 重新计算一份，且因 usage 未采集永远 false
  - `packages/evolution/src/domain/review/service.ts:575-584` `orDebtSafe` 与 `domain/review/model.ts:158-167` `orDebt` 重复实现（service 未复用导出函数）
  - `packages/evolution/src/domain/review/report.ts:73-82` `warningsOf` 与 `service.ts:550-560` `view()` 的 warnings 组装重复，新增分析器时容易漂移
  - `packages/evolution/src/domain/review/service.ts:417` `isReviewUnavailable(outcome) ? failedExecution('unavailable after claim')` 不可达：`run()` 已在 506 行拒绝 `ports===undefined`，`runReview` 仅在 ports undefined 返回 unavailable
  - `packages/evolution/src/domain/review/debt.ts:92-102` `sweepDeadSessions` 无调用方（资源问题见 P2-10）
  - `packages/evolution/src/domain/review/model.ts:104,201-203` `dueWarned`/`markDueWarned` 只写不读（仅回传字段，不参与任何决策），是半成品状态机
- 置信度：已确认（grep/代码阅读）
- 影响：增加维护认知负担、修改时两份语义漂移；部分字段给读模型/测试虚假的安全感（如 `cacheMiss` 永 false）。
- 建议修复：删除或接线：复用 `orDebt`、抽一个 `warningListOf(analyzers)` 供 view/report 共用、移除不可达分支和未用 `cacheMiss`/`adoptNotice`/`dueWarned`（或让 `dueWarned` 真正影响通知节流）。纳入下一轮清理，不单独阻塞发布。

## 平台接口误用/契约偏差速查

| 插件位置 | 平台实际契约 | 结论 |
|---|---|---|
| `jobs/review-aux.ts:8-16,144` | `llm/llm/src/types.ts:163-172,496-508`：`FinishReason` 是对象 | 误用，P2-5 |
| `jobs/review-aux.ts:128-145` | `types.ts:502`：`{type:'usage',usage}` chunk | 未读取，统计丢失，P2-5 |
| `jobs/review-aux.ts:51-53,171` | `core/tools/src/contracts.ts:375-389,459-466`：错误码在 `error.info.code` | 误用，P2-6 |
| `domain/review/executor.ts:498-508` + `review-aux.ts:114-146` | 平台 stream 靠传入的 AbortSignal 取消；无内置 deadline | 超时未下发，P1-2 |
| `rows/review.ts:170-223` | `core/agent/src/runtime-types.ts:318-337`：inbox inserted/claimed/discarded 事件；claimed 可不出 `user/message` | 漏订阅，P1-4 |
| `rows/review.ts:133-138` | `ReviewService.run` 的 trigger/kind 决定债务结算与 one-shot 回滚（`service.ts:443-447`） | 未传 plan.trigger/kind，P1-1 |
| `jobs/review-aux.ts:157-161` 不传 `log` | `core/tools/src/registry.ts:72-81`：不传 log 才不写会话 tool/call、tool/result | 正确，避免复核工具事件回流父会话（已核对） |

## 更优实现与架构建议

1. **状态机与持久化合并**：把 per-session 的 counters、`pendingDebt`、`completionFired`、`completionCumulative`、notice 窗口（或至少 notice 的 messageId/turn）统一成一个 `ReviewState` 持久对象，所有转移在单一 CAS/事务内完成；`DebtBookStore` 只做瞬时缓存/水合，不在 `#persist` 再单独决定写不写 `pendingDebt`。这能同时消掉 P1-3、P2-2、P2-4。
2. **Turn 边界处理与执行解耦**：`turnEnd` 应是纯同步/串行状态机（始终推进），执行器作为可取消的后台任务由队列管理（全局并发上限 8、每 session 最多 1 个执行 + 1 个 trailing 触发）；结果只通过回调结算，不在边界入口因执行中而丢弃。可消掉 P2-3、P2-10。
3. **统一取消/超时/租约**：为每次 review 建立独立 `AbortController` + deadline timer + row effect disposer；executor 在 deadline abort 并给出 `timeout`，服务层在 claim TTL 前完成或主动 renew；租约过期与结果提交要有确定胜负（先查状态再写或同事务），避免 P1-2/P2-9/P2-12。
4. **适配器贴着平台类型写**：`review-aux` 直接导入/声明平台的 `StreamChunk`、`ToolExecutionFailure`、inbox 事件类型，用穷尽 switch；增加与平台真实 chunk（error/aborted/usage）及真实 ToolFailure 的契约测试，避免本地 mock 形状漂移（P2-5/P2-6）。
5. **审核上下文保真**：aux boundary 直接持有/序列化平台会话事件（含 tool-call/tool-result 与角色），不要只收集 user/assistant 文本后压平成一条 user 字符串；若考虑 token 预算，可裁剪/摘要但保留关键工具结果，并为 boundary 内容写 golden 测试（P2-11）。
6. **配置单一事实源**：schema、`resolveReviewSettings`、`rows/review.ts` 构造点、client 设置页与文档由同一注册表生成/校验；删除未消费字段或接线，并加“改配置→行为变化”的测试，防止 `substantiveMin*`/`sessionScoped`/`activity.maxItems` 这类静默无效（P2-8、P3-1）。
7. **只读分析器边界**：`analyzeReview` 应对一份 live snapshot 评分/扫描，过滤非 live usage；各分析器明确 unavailable/error 传播（citations 等），并可考虑对 `review.view` 的整库扫描做按 rev 的短暂缓存（当前每次 `view()` 及每次 run outcome 都全量读技能、support 目录与健康扫描，库大时是潜在性能点，未单独列为已确认缺陷）。

## 明确核实未发现问题清单

- `reviewNotice` 纯函数 `reviewNoticeAllowed`：`errors` 仅非 completed、`all` 全部、`off` 全部关闭，与期望一致（`model.ts:89-92`，`tests/review/review-service.test.ts:23-29`）。
- `reviewNotice` 旧布尔兼容的运行时映射与 schema 接受：`true→all`、`false→off`、`'errors'/'all'/'off'` 正常、非法值回落 `errors`；`tests/rows/config-schema.test.ts:611-618` 覆盖。仅客户端显示有 P3-1 问题。
- `review_done` 必须是唯一调用、非法 JSON 参数可重试、执行期 allowlist（未列工具不进入 port）、结构化报告解析、工具错误不按文本猜测、usage 累加（fake port 形状下）等 executor 协议测试均通过（`review-executor.test.ts` 38 项中相关项）。
- `advanceReview` 的重复 turn 去重、实质回合阈值、`resetOnFire` 两种模式、domain signal 只加 1、计数单调与消费点清零：模型单测与 `turnEnd` 的 aux 分支一致（`review-model.test.ts:23-65`，`review-service.test.ts:60-107`）。
- `review.state:<sessionId>` 对不安全 sessionId 的 hash 与 meta key 约束：`report.ts:58-61` 与 `model.test` 覆盖，key 长度在 Vault meta 限制内。
- `review.report` artifact id 确定性、`resultRef` 格式、事件载荷裁剪（summary 2000、actions 64、skillsChanged/unresolved 64）与 completed/failed 事件判定：`report.ts:48-71,97-187` 与 `review-service.test.ts:79-103` 一致；未发现路径泄漏或把报告写成文件系统路径。
- `DebtBookStore.update` 的参考相等 CAS 循环在单线程同步执行下正确，不会丢并发 merge/consume（`debt.ts:34-46`，`review-model.test.ts:67-90`）。
- `review.view` 客户端 normalizer 的 `enabled`/`lastRun.at`（QA-02 不以 generatedAt 冒充 lastAt）与服务端 `lastRun` 写入字段匹配；`ReviewView.state` 客户端字段与服务端 `{sessions,count,persisted}` 虽同名不同形，但 normalizer 实际读的是顶层 `enabled` 与 `lastRun.at`，未发现显示错位（`client/adapters.ts:138-167`，`client/views/review.ts:49-68`）。
- `/evolution review` 手动注入使用 `source:{kind:'user'}`（`platform/commands.ts:201-217`），不会被 review 通知窗口误判为 prompt/result notice；也不经 `review.run` 自动路径。
- 复核 aux 的工具批不传 `log`，平台 `ToolsService.execute` 因此不向父会话追加 `tool/call`/`tool/result` 事件（`core/tools/src/registry.ts:72-81`、`core/tools/src/batch.ts:243-265`），不会因复核写工具而回灌父会话 cadence；`isReviewSession` 在工具执行期间对 memory/skill_authoring 的 origin 判定可生效（`#inflight` 覆盖整个 `runReview` 调用）。
- 分析器基本正确性（threat 命中、feedback 阈值、quality 六因子、citations 悬空引用、health signal 过滤、review.view 只读）由 `tests/review/review-service.test.ts:241-301` 与 `analyzer-health-signals.test.ts` 验证通过；本文指出的 quality 非 live 记录、citations 错误传播属其未覆盖边界。
- 只读审计未发现 review 领域写入 DSH profile、发布或安全越权路径；`tool-events.ts` 的 `attachToolEvents` 使用 `ctx.effect` 管理订阅释放、listener 异常被包含（`tool-events.ts:425-465`）。

## 复现/定向测试命令（未改仓库）

工作目录 `D:\dsh\dsh-evolution-1.0\packages\evolution`，Node v26.4.0。现有测试：

```powershell
node --test tests/review/review-model.test.ts tests/review/review-executor.test.ts tests/review/review-service.test.ts tests/platform/review-aux.test.ts tests/review/analyzer-health-signals.test.ts
# 38 pass / 0 fail
```

定向探针（均通过 `node --input-type=module -` 从 stdin 运行，使用 `tests/domain/write-fixture.ts` 的临时 home，不写仓库）：

- P1-1：completion 计划后以 `review.run({trigger:'cadence', ports:failing})` 执行，观察 `report.trigger==='cadence'`，下一 completed `turnEnd` 的 `plan===null`。
- P1-2：`runReview({timeoutMs:30, ports:{model:{next:()=>new Promise(()=>{})},...}})`，150ms 后仍 pending，model 收到的 `signal.aborted===false`。
- P1-3：service1 completed 边界后 `pendingDebt={memory:true}`；新建 service2 做 aborted 边界后 `state` 无 `pendingDebt`，再 completed 边界 `plan===null`。
- P2-1：结果通知 id + 无 summary source 调 `noticeEvent(claimed,turn:2)`，再 completed turn 2，观察 `notice` 被创建且计数清零、`lastTurn` 停在 1。
- P2-2：并发 `Promise.all([turnEnd(turn1,3), turnEnd(turn2,4)])` 最终 `turnsSinceSkill=4`（丢 turn1 的 3）。
- P2-4：`aborted` 回合 5 次工具调用后，下一 `completed` 回合 0 工具调用即触发 completion；新 service 对同 session 累计值归零。
- P2-5：`llm` 只 yield `{type:'finish',reason:{kind:'error',failure:{...}}}`，`createReviewPorts(...).model.next(...)` 正常 resolve `{text:'',toolCalls:[]}`，不抛错。
- P2-7：仅写 `skill:ghost` 的 archived usage（无 live skill），`review.analyze().quality.scores` 与 `review.view().quality/findings` 仍出现 ghost low-quality。

（报告完）
