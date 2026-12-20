# WP8 Slice 8H 设计：Merge 队列过滤下推、取消无 id 全量分页

- 输入：`04 P2-11`：mergeProposals `listProposals({limit:500})` 先截断再 filter kind merge；全库 >500 非 merge 历史时早先 pending merge 静默消失；`merge cancel` 无 id 只取 rows pending limit 200，取消后仍剩余却报 200/200 成功。
- 目标：过滤下推到 reader（`listProposals({kind:'merge',limit:1_000_000})`），merge view/counts/rows/cursor 都基于完整 merge proposals，不再被非 merge 记录挤出；cancel 无 id 循环读取 pending 页并逐条取消直到无剩余或本轮无法推进，报告实际 cancelled/failures/remaining，不依赖展示页 200 上限。

## 设计

- view.ts `mergeProposals`：`reader.listProposals({ kind: 'merge', limit: 1_000_000 })`（去掉 `.filter(kind)`）；`vault-home-reader.listProposals` 已按 kind filter 后 sort/slice，因此完整 merge 集进入 view/rows/cursor；counts 由完整 active 计算。
- commands.ts `cancelText` 无 id：
  - 循环 `ctx.rows({ queue:'pending', limit: 50 }).rows`；空则 break
  - 逐条 `await ctx.cancel(row.id)` 统计 cancelled/failures；若本轮 progressed(ok 或已非 pending?) 0 则 break 防止死循环
  - 结束后 `remaining = ctx.rows({queue:'pending',limit:1}).rows.length`；返回 `merge cancel：已取消 ${cancelled} 条待批合并计划` + failures/remaining 提示；attempted==0 返回无待批文案。
- 测试：新增 `tests/merge/queue-filter.test.ts`：
  - fake HomeReader `{listProposals(query){seen=query;return []}}` 调 `buildMergeView`/`buildMergeRows` 断言 query.kind==='merge' 且 limit 足够大（≥1000000），不是先请求无限所有类型再本地 slice。
  - 真实命令行为已有 command tests 回归；bulk cancel 逻辑代码小，未单独模拟 201 条（写明）。
- 验收：merge tests + full；budget；PROGRESS WP8 更新。
