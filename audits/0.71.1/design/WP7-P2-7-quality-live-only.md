# WP7 P2-7 验收设计：quality 分析器仅评分 live 技能（排除 archived/deleted usage）

- 输入：`02 P2-7`：qualityScoresOf 取 allUsage() 未过滤非 live usage，archived/deleted 技能产生幽灵分数/告警。
- 现状核对：`src/domain/review/analyzers.ts qualityScoresOf` 当前已有：
  - `tree = deps.skill.list()`
  - `usage = new Map(deps.usage.allUsage())`
  - `live = new Set(tree); for (name of usage.keys()) if (!live.has(name)) usage.delete(name)`（仅保留 live usage）
  - 然后才给 live tree 补 emptyRecord 并 computeQualityScores
- 与 P2-7 对照此过滤已经存在（此前 slice 未单独记录）；本片补回归锁定：review-service.test 新增 `WP7 P2-7` 用真实 fixture 建 live-skill + usage.bump ghost(archived, 200天前) → report.quality.scores/warned/view.quality/view.findings 不含 ghost，live-skill 仍评分。
- 验收：review-service 11 pass；全量 581 pass；budget。PROGRESS WP7 记 P2-7 完成。
