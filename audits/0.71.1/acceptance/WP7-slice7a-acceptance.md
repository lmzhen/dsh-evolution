# WP7 Slice 7A 验收：Review executor deadline 真正中止 model/tool 调用

- 日期：2026-12-19；设计：[WP7-slice7a-executor-deadline.md](../design/WP7-slice7a-executor-deadline.md)
- 状态：**Slice 7A 完成**；WP7 仍进行中（P1-1 aux completion one-shot、P1-3 pendingDebt 重启、P1-4 inject discarded、其余 P2 等）
- 覆盖：`02 P1-2`

## 修改（`src/domain/review/executor.ts`）

- 新增 `withAbort(promise, signal)`：signal 已中止时吞掉底层 promise rejection 后立刻 reject；否则监听 abort once 与 Promise.race，并在 resolve/reject 后移除 listener。即使 model/tool port 忽略 signal，挂起调用也会在 abort 时立刻结束。
- `RoundEnv` 增加 `timedOut: () => boolean`；`runReview`：
  - 创建 `deadlineTimer = setTimeout(...)`：到期且 controller 未中止时置 `timedOut=true` 并 `controller.abort()`；`unref`
  - loop 包 try/finally：finally `clearTimeout(deadlineTimer)` + 移除 external abort listener
  - 最终若 `timedOut`：强制 `status='timeout'`、`done=false`、`clear hitRoundLimit/error`、`partialReason='timeout'`
- `runRound`：
  - round 开始检查 aborted 时 timeout 优先返回 `{status:'timeout',partialReason:'timeout'}`
  - `model.next` 用 `withAbort` 包裹；catch 中 aborted 且 timedOut 返回 timeout
  - 模型返回后若 signal 已 aborted：pushTrace aborted 并立即 stop（timeout/aborted），不接受迟到 review_done
  - `tools.execute` 用 `withAbort` 包裹；末尾 roundAborted 时按 timedOut 返回 timeout/aborted
- 外部 signal abort 仍保持 `aborted`，不会误标 timeout。

## 测试

`tests/review/review-executor.test.ts` 新增：

- hanging `model.next`（返回 never promise 且忽略 signal）+ timeoutMs=25 → 在 <1s 结束，status=timeout、done=false、partialReason=timeout、传入 signal 最终 aborted=true
- hanging `tools.execute` + timeoutMs=25 → status=timeout、done=false、tool signal aborted=true

既有 timeout-before-next-round、external abort、model failure 等全部通过；修复了 signal 已 aborted 时底层 rejected promise 的 unhandledRejection。

## 验证（2026-12-19）

- `review-executor.test.ts`：**15/15 pass**
- 全量默认测试：**560/560 pass，0 fail，0 skipped**（lab `wp7-slice7a-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,679/50,000`、`src.domain 17,407/30,000`、`src.maxFile 599/600`、`tests.lines 21,280/55,000`
- 未发布、未打 tag

## WP7 尚未完成

- P1-1：rows/review aux completion one-shot（失败/不可用/缺端口未回滚）
- P1-3：重启后 pendingDebt 被未完成边界/notice settle 清掉
- P1-4：inject notice 被 discarded/被拒 step 后卡死（平台 inbox 事件接线）
- 其余 P2/P3 与 WP1 Slice 2/4B、WP3、WP5 其余、WP6、WP8–WP11、S2。
