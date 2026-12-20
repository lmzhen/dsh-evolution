# S2 单点 UI-08 验收：Merge 分页 nextCursor/页面身份重置，空列表保留刷新失败

- 日期：2026-12-19；设计：[S2-UI08-merge-pagination.md](../design/S2-UI08-merge-pagination.md)
- 状态：**UI-08 完成**；S2 进行中（5/12）
- 覆盖：`06 UI-08`

## 修改（`src/client/views/merge.ts` RowsPane）

- 分页状态统一为 `stored = {key, rows, next:string|null, loading, failure}`：
  - `pageKey` 由首屏 `readAt + nextCursor + rows ids` 构成
  - 首屏 resource 更换（refresh/invalidate/切换队列/expired）→ 派生 `pager` 与 effect 重置 moreRows/next/failure；晚到的旧页响应按 key 丢弃
  - 单一游标 `pager.next`：初始=首屏 nextCursor；loadMore 成功后=响应 nextCursor??null；null 表示已到末尾，hasMore=`pager.next !== null`，不再由首屏旧 cursor 造成无限重复末页
  - append 行按 row.id 去重（首屏+已有 more 已见 id）
  - moreFailure/loadingMore 来自同一 state，刷新重置
- 空列表分支：先渲染 `resource.lastFailure` 的 FailureBlock（含 onRetry=refresh），再显示 EmptyState；刷新失败不再被空态吞掉

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui08-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,985/7,500`、`src.total 40,961/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增 >50 行跨三页/refresh 的组件级测试（全量通过；分页状态机已按 finding 重构，后续 WP9 浏览器矩阵可补）。
- S2 剩余：UI-05/06/07/13/14/16 与 02 P3-1（7 条）。
