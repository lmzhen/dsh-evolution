# S2 单点 UI-19 验收：共享 Tabs 键盘/roving tabIndex/aria 关联

- 日期：2026-12-19；设计：[S2-UI19-tabs-a11y.md](../design/S2-UI19-tabs-a11y.md)
- 状态：**UI-19 完成**；S2 进行中（4/12）
- 覆盖：`06 UI-19`

## 修改

- `src/client/ui/primitives.ts`：
  - 新增 `tabPanelId(label)` / `tabButtonId(label,id)` 确定性 id helper（基于 encodeURIComponent）
  - Tabs 每 button 增 `id`、`aria-controls=tabPanelId(label)`、roving `tabIndex`（active=0 其他=-1）
  - onKeyDown 支持 ArrowLeft/ArrowUp 上一个、ArrowRight/ArrowDown 下一个、Home 首个、End 最后（循环）；preventDefault 后 onSelect 并 focus 新 tab button（document 存在时）
- 调用点均包裹 `role=tabpanel` + `id=tabPanelId(label)` + `aria-labelledby=tabButtonId(label,active)` + `tabIndex:0`：
  - diagnostics view-body
  - memory MemoryPane
  - merge RowsPane
  - skills body
  - approval body（仅 expiredRows>0 有 Tabs 时）
- 外观/数据逻辑未改

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui19-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,978/7,500`、`src.total 40,954/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增键盘交互/读屏专属测试（SSR/全量回归通过；后续 WP9 真机浏览器矩阵验证焦点/方向键）。
- S2 剩余：UI-05/06/07/08/13/14/16 与 02 P3-1（8 条）。
