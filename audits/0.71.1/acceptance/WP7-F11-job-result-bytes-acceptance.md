# WP7 F11 验收：JobManager 执行声明输出上限 LIMITS.maxRunResultBytes（256 KiB 序列化 UTF-8 bytes）

- 日期：2026-12-20；状态：**F11 完成**
- 根因：LIMITS.maxRunResultBytes 声明 256 KiB 为 run.result_json 上限，但 JobManager.#complete 只 validateJobOutput 类型/schema，不检查输出大小，超大输出可写入 store/持久化。
- 修改（`src/jobs/manager.ts`）：
  - 导入 LIMITS
  - #complete：validateJobOutput 通过后计算 `new TextEncoder().encode(JSON.stringify(output) ?? 'null').byteLength`
  - 超过 LIMITS.maxRunResultBytes → 抛 `EvolutionError('JOB_OUTPUT_INVALID', { field:'result', reason:'max-run-result-bytes', bytes: resultBytes, limit: LIMITS.maxRunResultBytes })`
  - catch 走 #finishFailed：run 状态 failed，error.code JOB_OUTPUT_INVALID，params.reason max-run-result-bytes；不执行 toProposalDraft、不保存 result
- 测试（tests/jobs/jobs.test.ts 新增）：
  - review.deep 输出 summary 为 `'x'.repeat(maxRunResultBytes+100)` + findings []
  - done.status==='failed'; error.code==='JOB_OUTPUT_INVALID'; error.params.reason==='max-run-result-bytes'; done.result===undefined
- 验证：jobs.test 8/8 pass；全量（lab `wp7-f11-job-result-limit-full.log`）**590/590 pass**（新增1测试）；budget verdict 0（src.domain 17,643/30,000、src.total 41,069/50,000、src.maxFile 598/600、tests.lines 21,996/55,000）。
