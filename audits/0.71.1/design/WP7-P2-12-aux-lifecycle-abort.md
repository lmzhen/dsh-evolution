# WP7 P2-12 设计：aux 复核绑定插件生命周期 AbortController，卸载/HMR 取消在飞并禁止后续通知

- 输入：`02 P2-12`：rows/review apply 局部 review 无 disposer；deliverAuxReview 调 review.run 未传 signal；插件卸载后 aux loop 继续 tool 写入/通知。
- 修改：
  - rows/review.ts apply：`const lifecycle = new AbortController(); ctx.effect?.(() => () => { lifecycle.abort() })`；createAuxQueue 传 `signal: lifecycle.signal`。
  - aux-queue.ts：deps 增 `signal: AbortSignal`；flush 每轮开始若 aborted 则 pending.clear+break；deliverAuxReview 传 signal；循环后若 aborted break（不再消费 pending/trailing）。
  - aux-delivery.ts：input 增可选 `signal?: AbortSignal`；review.run 传 `...(signal ? {signal}: {})`（run 已支持 input.signal→executor）；await 返回后若 signal.aborted 立即 return，不 ack/诊断/通知（run 自身已在 executor/abort race 取消并保存失败 outcome）。
- 验收：review/rows/aux tests + full + budget；PROGRESS P2-12 记录。未新增插件 unload 实机测试（记录）。
