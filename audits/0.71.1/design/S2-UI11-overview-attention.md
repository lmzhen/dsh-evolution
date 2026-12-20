# S2 单点 UI-11 设计：Overview“需要处理”只包含真正告警，不含技能/记忆总量

- 输入：`06 UI-11（P2）`：attentionOf = tilesOf.filter(count>0)，tiles 含非告警总量 skills、memoryEntries，任何非空库都进“需要处理”warn 卡，quiet 只在两库都空时出现。修复：TileSpec 增加 `attention: boolean`；skills/memory `attention:false`；approval/merge/review/health `attention:true`；attentionOf 过滤 `tile.attention && count>0`（null 未知仍排除）；Tile 的 `evo-tile-attention` class 也只在 attention && count>0。总量只在 TileGrid 展示。验收：客户端现有 tests + full；budget；PROGRESS S2 2/12。
