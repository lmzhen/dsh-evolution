# WP8 Slice 8A 设计：Merge AuxModel 二次复核前不移交自动暂存 Proposal

## 读文档 / 定性

- 输入：`04 P1-01`：merge row 给 JobManager 注入 proposals.stageMergeDraft，`merge.author` Job 一完成就在 `JobManager.#complete` 自动 `stageMergeJobDraft` 成 pending Proposal；`MergeService.author` 之后才运行 auxModel.review，AUX_REJECTED 时被拒绝的合并稿仍 pending 可执行。
- 目标：merge row 不再让 JobManager 自动暂存；JobManager 完成仅返回 validated output；MergeService 先 auxModel.review，通过后由既有命令/调用方 `submit(plan)` 或 `propose(plan)` 在真正提交时暂存 Proposal。保留通用 JobProposalPort 机制但 merge 生产路径不再用它。若自定义 author port 自行返回 proposalId 而 aux 拒绝，best-effort 由 system actor reject 该 proposal，防止 pending 可执行（正常生产路径 proposalId 不存在）。

## 设计

- `src/rows/merge.ts`：`jobs = new JobManager({ subagent, ...(host.jobStore...) })` 删除 `proposals: { stageMergeDraft ... }` 及 EvolutionError import；其余 `jobAuthor`/`service` 不变。`MergeService.stageMergeJobDraft` 暂留（通用 JobProposalPort 测试/其他调用者可继续），后续 WP11 清理死 API。
- `src/domain/merge/service.ts` `author()`：auxModel review 失败时若 `stagedProposalId !== undefined`，尝试 `await this.#host.home.decide(stagedProposalId,'reject',{type:'system'},{reason? no})` 包 try/catch 保留原 AUX_REJECTED 返回；正常 job path stagedProposalId undefined，不改返回行为。成功 aux 后 built 返回无 proposalId（命令层 `run` 会 `submit`，requiresApproval true 时 propose → proposal 只在成功后暂存）。`stageMergeJobDraft` 仍直供显式 JobManager proposals 调用（不在 merge row）。
- 测试：新增/调整 merge row 测试：
  - 走 real row merge.author + auxModel 拒绝：在 `rows/merge` 或 merge row test 构造 llm stream（MergeAuxModelPort parses JSON）返回 `{"ok":false,"reason":"missing requirement"}`；调用 `evolutionMerge.run pair...` or author via service? Existing pair-command test uses custom author + aux reject; add job row-level test maybe in tests/merge/row.test.ts; check existing test setup; if full row test needs agents/subagents and llm; we can first update existing expectations and add smaller service test with custom author that returns `proposalId`? Hmm P1 is job auto-stage; need test proving no pending proposal before aux pass.
  - Could inspect existing `tests/merge/row.test.ts`; modify/add test where llm returns reject JSON and job subagent resolves valid output; call merge service run/pair? Let's read test file before writing test.
- 验收：merge tests + full suite；budget（rows/merge lines likely shrink; domain merge +few）；PROGRESS WP8 in progress.
