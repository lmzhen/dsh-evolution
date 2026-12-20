# WP8 Slice 8E 验收：Maintenance 报告持久化提交屏障与取消/超时一致

- 日期：2026-12-19；设计：[WP8-slice8e-maintenance-commit-phase.md](../design/WP8-slice8e-maintenance-commit-phase.md)
- 状态：**Slice 8E 完成**；WP8 仍进行中（P2-08 heartbeat 等剩余）
- 覆盖：`04 P2-07`（report persist 阶段取消/超时一致性）

## 修改（`src/domain/ops/maintenance.ts`）

- 新增 `#committing = new Set<string>()`。
- `run()`：
  - 同步 `#assess()` 后原有 aborted/timeout 检查保留；
  - `#buildReport` 之后、调用 `#persistReport` **再次**检查：
    - aborted → finish cancelled `CANCELLED`，不写报告
    - `now-startedAt > timeoutMs` → finish failed `RUN_EXPIRED`，不开始 commit
  - 开始持久化前 `#committing.add(runId)`；持久化成功即 finish succeeded/return ok（persist 期间经过的墙钟时间不再事后改判 timeout，保证 artifact/event/meta/run 四者一致）
  - `finally` 删除 `#active` 与 `#committing`。
- `cancel(runId?)`：若 active controller 存在且 `#committing.has(target)`，返回 `{ok:false, code:'ALREADY_COMMITTING', runId, message:'...报告持久化阶段，不能取消'}`，不 abort、不假成功。
- 未改 DB schema/report API；没有伪造补偿事务撤销已提交报告（不可逆阶段明确拒绝取消）。

## 测试

`tests/ops/maintenance.test.ts` 追加：

- 拦截 `home.state` 的 `kind==='report.put'` 进入 gate；`svc.run()` 到 gate 期间 `svc.cancel(runId)` 返回 `ok:false` / `code:'ALREADY_COMMITTING'`
- 放行后 run 返回 ok:true、run row succeeded、`maintain.report` artifact 1、`maintenance.last` 非 null（四者一致）
- 既有同步 assess 内 cancel → cancelled/no report、timeout → failed/no report 等 7 项回归通过

## 验证（2026-12-19）

- `maintenance.test.ts`：**8/8 pass**
- 全量默认测试：**573/573 pass，0 fail，0 skipped**（lab `wp8-slice8e-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,818/50,000`、`src.domain 17,487/30,000`、`src.maxFile 599/600`、`tests.lines 21,586/55,000`
- 未发布、未打 tag

## 剩余 / 说明

- P2-07 核心已修：deadline 后不开始 commit；commit 期间取消显式 ALREADY_COMMITTING；commit 期间超时按已提交一致性记 succeeded（不会出现报告已落盘却 run 标 timeout/cancelled）。如后续需要真正撤销已落盘报告需补偿事务，另属设计变更。
- WP8 剩余：P2-06 Curator 旧快照、P2-08 heartbeat/fencing、P2-09 TTL、P2-10 runId、P2-11 队列、P2-12 reachability 等；其它 WP 未完成项见 PROGRESS。
