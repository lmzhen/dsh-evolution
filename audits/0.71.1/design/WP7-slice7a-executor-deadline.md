# WP7 Slice 7A 设计：Review executor deadline 真正中止 model/tool 调用

## 读文档 / 定性

- 输入：`02 P1-2`：`runReview` 只监听外部 signal，deadlineAt 只在每轮开始检查；model.next/tools.execute 挂起时 review 永不结束；真实 review-aux 只把 signal 透传给未超时的 stream/tools；超时后若模型晚返回 review_done 还会被标 completed；与 service run TTL 造成 interrupted 行 + completed 事件分裂。
- 目标：deadline 到期用 setTimeout abort 内部 controller 并向 model/tool 传同一已中止 signal；即使 port 忽略 signal，也用 Promise.race 在 abort 时立刻结束等待，返回 timeout（不是 aborted/completed）；外部 abort 仍为 aborted；清理 timer/external listener。
- 本轮只做 P1-2（executor 本层）；service 的 stale worker 提交 fence 与 P1-1/P1-3/P1-4 留后续切片。

## 设计

- `executor.ts`：
  - 新增 helper `withAbort<T>(promise, signal): Promise<T>`：若 signal 已 aborted reject `Error('aborted')`；否则注册 once abort listener，`Promise.race([promise, abortPromise])`，finally 移除 listener。让忽略 abort 的 port promise 不阻塞。
  - `RoundEnv` 增 `timedOut: () => boolean`（或 mutable 对象）；runReview 中 `let timedOut=false`，创建 deadline timer：`setTimeout(() => { if (!controller.signal.aborted) { timedOut=true; controller.abort() } }, Math.max(0, deadlineAt - now()))`；`timer.unref?.()`；finally `clearTimeout` + external.removeEventListener。
  - `runRound`：`await withAbort(env.ports.model.next(...), controller.signal)`；模型返回后若 controller.aborted，pushTrace aborted 并返回 `{stop,status:'aborted',partialReason: timedOut?'timeout':undefined}`，不再接受 review_done；`executeCalls` 中 `await withAbort(env.ports.tools.execute(...), env.controller.signal)`（catch 现有逻辑），随后 `runRound` 末尾 `if (roundAborted)` 返回 `timeout` 优先（若 env.timedOut()）或 aborted。轮首检查 `env.controller.signal.aborted` 同理；`deadlineAt-roundStart<=0` 保留 timeout。
  - 最终状态推断：若 timedOut 且未 done/成功，强制 `status='timeout'`、`done=false`、`partialReason='timeout'`、清除 hitRoundLimit/error 以免误报；否则原推断（state.status already set by outcome）。
  - `service`/snapshot 返回结构不变。
- 测试 `tests/review/review-executor.test.ts` 追加：
  - model.next 返回 never-resolving Promise（不理会 signal）且 timeoutMs=25 → runReview 在合理时间结束，status timeout、done false、partialReason timeout；传入 model 的 signal 在结束后 aborted=true。
  - tool execute 挂起 never Promise + timeoutMs=25，model 立即返回 tool call → 结束 timeout（不是挂起/partial）。
  - 外部 signal abort 仍 aborted（现有测试回归）；existing timeout-before-next-round 测试仍通过（若 fake deadline 10ms timer 触发后 model30ms resolve -> withAbort rejects -> status timeout）。
- 验收：定向+全量测试；budget；PROGRESS WP7 状态（进行中，Slice 7A 完成）。
