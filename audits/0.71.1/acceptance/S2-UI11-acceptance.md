# S2 单点 UI-11 验收：Overview“需要处理”只含真正告警

- 日期：2026-12-19；设计：[S2-UI11-overview-attention.md](../design/S2-UI11-overview-attention.md)
- 状态：**UI-11 完成**；S2 进行中（2/12）
- 覆盖：`06 UI-11`

## 修改（`src/client/views/overview.ts`）

- TileSpec 增加 `attention: boolean`
- tilesOf：
  - skills / memoryEntries：`attention:false`（总量只展示于 TileGrid，不算告警）
  - pendingApprovals / mergePending / reviewFindings / healthWarn：`attention:true`
- attentionOf：仅 `tile.attention && typeof count==='number' && count>0`（null 未知仍排除；仅真正告警计数进入“需要处理”卡）
- Tile 的 `evo-tile-attention` class 也只在 `tile.attention && count>0` 时加，总量 tile 不再高亮告警

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui11-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,949/7,500`、`src.total 40,925/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增独立 overview 渲染单测（逻辑改在纯映射/过滤；全量回归通过）。
- S2 剩余：UI-05/06/07/08/13/14/16/17/19 与 02 P3-1（10 条）。
