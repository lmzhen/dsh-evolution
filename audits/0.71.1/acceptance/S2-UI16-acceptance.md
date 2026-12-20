# S2 单点 UI-16 验收：Shell 待办计数随 store epoch 刷新

- 日期：2026-12-19；设计：[S2-UI16-shell-counts-refresh.md](../design/S2-UI16-shell-counts-refresh.md)
- 状态：**UI-16 完成**；S2 进行中（7/12）
- 覆盖：`06 UI-16`

## 修改（`src/client/shell.ts` WorkbenchPage）

- import `useStoreState`；取 `const epoch = useStoreState(base.store).epoch`
- 计数加载 `useEffect` 依赖从 `[base]` 改为 `[base, epoch]`
  - 任何 store invalidate/刷新使 epoch 变化 → 重新查询 `approval.pending`（仅非 expired 行）与 `merge.view` counts
  - `alive` cleanup 丢弃晚到的旧响应
  - `countsRef` 累积 patch；landing 逻辑保持（仅未显式选择且当前 overview 时决定落地）
- 批准/合并后侧栏待办角标自动刷新，不再需整页重载

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui16-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,992/7,500`、`src.total 40,968/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增 shell 交互渲染测试（全量回归通过；epoch 驱动刷新为 React hook 依赖变更）。
- S2 剩余：UI-05/06/07/13 与 02 P3-1（5 条）。
