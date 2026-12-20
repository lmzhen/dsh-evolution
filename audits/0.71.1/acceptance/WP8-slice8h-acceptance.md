# WP8 Slice 8H 验收：Merge 队列过滤下推、取消无 id 全量分页

- 日期：2026-12-19；设计：[WP8-slice8h-merge-queue.md](../design/WP8-slice8h-merge-queue.md)
- 状态：**Slice 8H 完成**；WP8 仍进行中
- 覆盖：`04 P2-11`

## 修改

- `src/domain/merge/view.ts` `mergeProposals(reader)`：
  - 由 `reader.listProposals({limit:500}).filter(kind==='merge')` 改为 `reader.listProposals({kind:'merge', limit:1_000_000})`
  - 过滤下推到 HomeReader/Vault 层（其先按 kind 过滤再排序/limit），不再被 >500 条更新的非 merge proposal 挤出
  - view counts/active/expired 与 rows/cursor 均基于完整 merge proposals
- `src/domain/merge/commands.ts` `cancelText` 无 id：
  - 循环读取 `ctx.rows({queue:'pending', limit:50})` 每页并逐条 `ctx.cancel`
  - 统计 cancelled/failures/attempted；无进展 break 防死循环
  - 结束后查询 pending remaining；返回实际 `已取消 N 条待批合并计划` + 失败/仍有剩余提示
  - 无待批返回原空文案
  - 更新既有 command test 对旧 `2/2` 文案的断言为新实际文案并断言无“仍有待批计划”

## 测试

新增 `tests/merge/queue-filter.test.ts`：

- fake HomeReader 记录 listProposals(query)
- `buildMergeView` / `buildMergeRows` 两次调用 query 均 `kind==='merge'` 且 `limit>=1_000_000`，证明不会先 500 截断所有类型
- 既有 merge command / approval-undo 回归通过

## 验证（2026-12-19）

- 定向：queue-filter + merge command + approval-undo 通过
- 全量默认测试：**576/576 pass，0 fail，0 skipped**（lab `wp8-slice8h-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,854/50,000`、`src.domain 17,517/30,000`、`src.maxFile 599/600`、`tests.lines 21,661/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未构造 >200 条真实 pending 批量取消测试（循环分页逻辑简单；若后续需要可补真实夹具）。
- WP8 剩余：P2-08 heartbeat/fencing、P2-09 TTL 一致性、P2-12 reachability 等；其他 WP 未完成项见 PROGRESS。
