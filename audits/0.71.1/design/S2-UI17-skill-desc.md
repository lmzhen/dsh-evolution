# S2 单点 UI-17 设计：技能详情完整描述不再复用列表两行截断

- 输入：`06 UI-17（P3）`：skills 列表 `.evo-skill-desc` 用 -webkit-line-clamp:2 截断摘要；skill-detail.ts 详情描述复用同一 class 导致长描述永远折叠且无展开。修复：styles.ts 将 `.evo-skill-desc` 改为普通完整段落（margin/color/font/white-space:pre-wrap），新增 `.evo-skill-desc--clamped` 仅保留两行截断样式；skills.ts 列表摘要改用 `evo-skill-desc evo-skill-desc--clamped`；skill-detail.ts 保持 `evo-skill-desc` 完整显示并保留换行。验收：全量测试/budget；PROGRESS S2 3/12。
