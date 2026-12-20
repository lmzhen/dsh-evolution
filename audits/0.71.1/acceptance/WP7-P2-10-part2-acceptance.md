# WP7 P2-10 第二部分验收：接线 sweepDeadSessions 清理死亡会话 DebtBook

- 日期：2026-12-19；设计：[WP7-P2-10-part1-max8-and-cumulative-cleanup.md](../design/WP7-P2-10-part1-max8-and-cumulative-cleanup.md)（P2-10 系列）
- 状态：**P2-10 部分完成**；accumulators 消息引用清理与并发专项测试仍待，不计关闭
- 覆盖：P2-10 的 DebtBookStore.#books 只增不减/sweepDeadSessions 无调用方部分

## 修改

- `src/domain/review/service.ts`：新增一行 public `sweepDeadSessions(isAlive): number` 透传 `this.#debt.sweepDeadSessions(isAlive)`（service 599/600 内）
- `src/rows/review.ts` listener `turn-start`：
  - 读取 `ctx.get('agents')`；仅当存在可调用 `get` 时执行 `review.sweepDeadSessions(id => id === sessionId || agents.get!(id) !== undefined)`
  - 保留当前 turn 起始 session（避免同轮测试/尚未注册 agent 被误清）；其它无 agent 的旧 session 的 DebtBook 被移除
  - agents 不可用或 get 非函数时不清理（fail-safe，不在未知存活态乱删）
- 清理只在 turn-start 同步触发，无额外定时器/后台负担

## 验证（2026-12-19）

- 定向 rows + review-service + review-model：**37/37 pass**
- 全量（lab `wp7-p2-10-part2-full.log`）：**585/585 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,621/30,000`、`src.rows 1,495/1,500`、`src.total 41,091/50,000`、`src.maxFile 598/600`、`tests.lines 21,851/55,000`
- 未发布、未打 tag

## 剩余（P2-10 未全部完成）

- rows/review `accumulators` 中无 turn-end/崩溃会话的消息对象引用仍未按 TTL/dispose 清理（待实现）
- 未新增 8 并发背压/死亡债务清理专项单测（逻辑经全量/rows回归）
- `#inflight` 仅 executeAux 段覆盖（claim 单飞保护 persist/finish；P2-3/P2-12 已缓解）
- P2-8 剩余、P2-9/11、P3-3 dueWarned 等仍待
