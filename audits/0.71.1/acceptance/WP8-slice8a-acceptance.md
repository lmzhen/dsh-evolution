# WP8 Slice 8A 验收：Merge AuxModel 复核前不自动暂存 Proposal

- 日期：2026-12-19；设计：[WP8-slice8a-aux-before-stage.md](../design/WP8-slice8a-aux-before-stage.md)
- 状态：**Slice 8A 完成**；WP8 进行中（P1-04、P1-05、P2-06..P2-13 等仍待）
- 覆盖：`04 P1-01`

## 修改

- `src/rows/merge.ts`：
  - 删除给 JobManager 的 `proposals.stageMergeDraft` 自动暂存注入（以及无用的 EvolutionError/legacyActorFromJob/legacyOriginFromJob import）
  - `merge.author` Job 完成后仅返回 validated output；随后 MergeService 先运行 auxModel.review，通过后才由命令/调用方 `submit(plan)`（requiresApproval→propose）暂存 Proposal
- `src/domain/merge/service.ts` `author()`：
  - auxModel review 返回 `{ok:false}` 时：若自定义 author port 已自行返回 `stagedProposalId`，best-effort 用 system actor `home.decide(proposalId,'reject')` 撤销为 rejected，再返回原 `AUX_REJECTED`；正常 job 路径无 proposalId，不会创建任何 Proposal
  - 保留通用 `JobProposalPort`/`stageMergeJobDraft` 供显式调用（当前 merge row 不使用）；后续 WP11 清理评估

## 测试

`tests/merge/row.test.ts` 新增 `WP8 merge row aux rejection happens before any Proposal is staged`：

- 真实 mergeRow + Job subagent 返回合法 merge.author structured output
- 注入 llm stream 返回 `{"ok":false,"reason":"draft misses required target content"}` + finish stop
- 调用 `service.run('pair ...')` → 返回文本包含 `AUX_REJECTED`
- 断言 `listProposals({status:'pending'}).length === 0` 且 `listProposals().length === 0`（没有先暂存再拒绝的残留）
- 既有 merge row 成功路径仍最终生成一个 pending Proposal（经 submit 暂存）

## 验证（2026-12-19）

- 定向：merge row 4/4 pass；merge 全套 + jobs merge-author-port 66/66 pass
- 全量默认测试：**564/564 pass，0 fail，0 skipped**（lab `wp8-slice8a-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,764/50,000`、`src.rows 1,475/1,500`、`src.domain 17,469/30,000`、`src.maxFile 599/600`、`tests.lines 21,413/55,000`
- 未发布、未打 tag

## WP8 剩余

- P1-04 持久化 Job running 行恢复/清理（WP5 G8 平台整合相关）
- P1-05 VaultHome.decide 操作员守卫/merge session capability
- P2-06 Curator 旧快照写回、P2-07 Maintenance cancel/timeout、P2-08 heartbeat/fencing、P2-09 TTL、P2-10 runId、P2-11 队列截断、P2-12 reachability、P2-13 allowBundled 等
- 其他 WP 未完成项见 PROGRESS。
