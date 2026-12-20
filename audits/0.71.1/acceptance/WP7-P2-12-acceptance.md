# WP7 P2-12 部分验收：aux 复核绑定插件生命周期 AbortController

- 日期：2026-12-19；设计：[WP7-P2-12-aux-lifecycle-abort.md](../design/WP7-P2-12-aux-lifecycle-abort.md)
- 状态：**P2-12 部分完成（取消信号/通知抑制已接线）**；卸载后 service 终态持久化仍待，不计完整关闭
- 覆盖：P2-12 的 unload/HMR 无取消信号与队列继续执行部分

## 修改

- `src/rows/review.ts`：
  - apply 创建 `const lifecycle = new AbortController()`
  - `ctx.effect?.(() => () => { lifecycle.abort() })` 将 disposer 绑定插件 scope
  - createAuxQueue 传 `signal: lifecycle.signal`
- `src/domain/review/aux-queue.ts`：
  - deps 增必填 `signal: AbortSignal`
  - flush 每轮开始若 aborted：`pending.clear(); break`
  - deliverAuxReview 传 signal；await 返回后若 aborted clear+break，不再启动 trailing/消费 pending
- `src/domain/review/aux-delivery.ts`：
  - input 增可选 `signal?: AbortSignal`
  - 入口若 aborted 直接 return（不 ack/诊断）
  - review.run 传 `...(signal === undefined ? {} : { signal })`（run 已支持 input.signal → executor abort race）
  - await run 后若 aborted 立即 return，跳过 review.ackDelivery/失败诊断/结果 notice 投递（含 followup/inject）

## 验证（2026-12-19）

- 定向 rows.test + review-service.test：**23/23 pass**
- 全量（lab `wp7-p2-12-full.log`）：**584/584 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,629/30,000`、`src.rows 1,493/1,500`、`src.total 41,097/50,000`、`src.maxFile 598/600`、`tests.lines 21,836/55,000`
- 未发布、未打 tag

## 剩余（P2-12 未全部关闭）

- 未新增插件 unload/HMR 实机或取消计时回归测试
- `ReviewService.run` 在 signal abort 后仍可能按 executor aborted 结果执行 `#persistRunOutcome`（写 cancelled/failed artifact/event/run.finish 与 state 元数据）；尚未实现“卸载后完全不变更状态/不写回”，需在 service outcome 层增加 owner/lifecycle 取消检查或延迟清理策略
- rows/review `attachToolEvents` disposer 仍由 attach helper 管；abort 仅覆盖 review run 与 aux queue
