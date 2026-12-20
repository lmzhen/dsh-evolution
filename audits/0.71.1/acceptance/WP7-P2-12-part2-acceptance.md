# WP7 P2-12 第二部分验收：lifecycle-aborted run 不写 artifact/event/state，只取消 run 行并回滚 completion latch

- 日期：2026-12-19；设计沿用 [WP7-P2-12-aux-lifecycle-abort.md](../design/WP7-P2-12-aux-lifecycle-abort.md)
- 状态：**P2-12 完成**（取消信号接线 + 卸载后不写回综述）；未做真机 unload 测试

## 修改（`src/domain/review/service.ts`）

- ReviewRunResult 联合新增 `{ ok:false; status:'aborted'; code:'REVIEW_ABORTED'; detail:string }`
- run 在 `#executeAux` 返回后检查 `input.signal?.aborted === true`：
  - 仅 `home.run.finish(runId, owner, 'cancelled', {status,kind,sessionId})` 清掉 run 行
  - 若 trigger completion：rollbackCompletion + clearCompletionLatch（允许重载后重试）
  - 直接返回 `REVIEW_ABORTED`，不调用 #persistRunOutcome → 不写 report artifact、不追加 review.completed/failed event、不写 review.state/review.last meta
  - aux-delivery 对返回的 aborted（无 execution 字段）不投递结果通知（part1已跳过 aborted 通知/ack）
- service.ts 文件 600/600 上限内（长单行压缩）

## 验证（2026-12-19）

- 定向 review-service + rows：**23/23 pass**
- 全量（lab `wp7-p2-12-part2-full.log`）：**584/584 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,631/30,000`、`src.total 41,099/50,000`、`src.maxFile 600/600`（平台上限 600，后续新增须净减或提取）、`tests.lines 21,836/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增生命周期 unload/HMR 或信号取消计时专项回归（逻辑经全量回归；后续 WP9 真机/专项可补）
- `run.finish` 取消状态仍更新运行记录（必要资源清理），但不写 review 语义状态/报告/事件/通知
- 后续若在 service.ts 新增代码须先净减（已到 600/600 上限）
