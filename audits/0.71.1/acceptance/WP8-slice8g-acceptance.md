# WP8 Slice 8G 验收：Merge 计划/提交保存 authoring runId，undo --run 可用

- 日期：2026-12-19；设计：[WP8-slice8g-merge-runid.md](../design/WP8-slice8g-merge-runid.md)
- 状态：**Slice 8G 完成**；WP8 仍进行中
- 覆盖：`04 P2-10`

## 修改

- `src/domain/merge/plan-types.ts`：`MergePlanMeta` 增可选 `runId?: string`（authoring run 归属）
- `src/domain/merge/service.ts`：
  - 新增 `mergeRunIdOf(plan)` / `withMergeRunId(plan, runId)`（写入 plan.meta.merge.runId，不伪造空 id）
  - `author()`：生成 built plan 后写入 `opened.runId ?? input.runId`，返回的 plan 带 authoring runId
  - `stageMergeJobDraft(draft)`：接受 draft.runId（JobProposalPort 传入）并写入 plan meta 后再 propose
  - `apply(plan)`：调用 `home.apply(plan, { runId: mergeRunIdOf(plan) })`，使 legacy.tx.meta 记录 runId
- `src/change/vault-home.ts #proposalEvents`：
  - 取 proposalMeta.meta.merge.runId；存在且未在事件中时追加 `legacy.tx.meta {runId}` 事件
  - 审批 approve 的 commit 同样携带 runId；旧无 runId 计划不伪造关联

## 测试

`tests/merge/approval-undo.test.ts` 追加 `WP8 merge apply and approval persist authoring runId so undo --run resolves the real run`：

- direct apply：plan meta.merge.runId='run_author_direct_001' → submit 后 `listTx({runId})` 查到该 merge tx；`merge.undo({runId, actor:USER})` ok:true
- staged approval：plan meta.merge.runId='run_author_staged_002' → home.propose pending → approve applied → `listTx({runId})` 查到 tx
- 既有 undo by runId/tx fallback、create-umbrella undo、approval flow 全部回归

## 验证（2026-12-19）

- `approval-undo.test.ts`：**6/6 pass**
- 全量默认测试：**575/575 pass，0 fail，0 skipped**（lab `wp8-slice8g-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,845/50,000`、`src.domain 17,508/30,000`、`src.change 2,361/5,000`、`src.maxFile 599/600`、`tests.lines 21,640/55,000`
- 未发布、未打 tag

## WP8 剩余

- P2-08 heartbeat/fencing、P2-09 TTL 一致性、P2-11 队列截断/cancel 无 id、P2-12 reachability 等
- 其他 WP 未完成项见 PROGRESS。
