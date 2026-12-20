# WP7 P2-7 验收：quality 分析器仅评分 live 技能

- 日期：2026-12-19；设计：[WP7-P2-7-quality-live-only.md](../design/WP7-P2-7-quality-live-only.md)
- 状态：**P2-7 完成（代码现状已过滤 + 新增回归锁定）**；WP7 仍进行中
- 覆盖：`02 P2-7`

## 代码现状核对

`src/domain/review/analyzers.ts qualityScoresOf`：

- `tree = deps.skill.list()`（live）
- `usage = new Map(deps.usage.allUsage())`
- `live = new Set(tree); for (name of usage.keys()) if (!live.has(name)) usage.delete(name)`
- 仅 live 无 usage 才补 `emptyRecord(nowMs)` 后 `computeQualityScores`
- 结论：archived/deleted usage 已被过滤，P2-7 审计建议的修复在当前代码中已存在；本片未再改源码（避免重复实现），补回归测试锁定

## 测试

`tests/review/review-service.test.ts` 新增 `WP7 P2-7: quality analyzer excludes archived/deleted usage rows from scores and findings`：

- makeFixture + seedSkill live-skill
- state usage.bump key `skill:ghost`（state archived、created_at/archived_at 200 天前、view_count 2）
- report.quality.scores / warned 不含 ghost；live-skill 仍评分
- review.view().quality / findings 不含 ghost

## 验证（2026-12-19）

- 定向 review-service.test：**11/11 pass**
- 全量（lab `wp7-p2-7-full.log`）：**581/581 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.domain 17,555/30,000`、`src.total 41,023/50,000`、`src.maxFile 598/600`、`tests.lines 21,787/55,000`
- 未发布、未打 tag

## 剩余

- WP7 其余 P2-3/4/8/9/10/11/12、P3-2/3 等；
- 其它 WP 见 PROGRESS。
