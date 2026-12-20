# S2 单点 UI-17 验收：技能详情完整描述不再被列表两行截断样式折叠

- 日期：2026-12-19；设计：[S2-UI17-skill-desc.md](../design/S2-UI17-skill-desc.md)
- 状态：**UI-17 完成**；S2 进行中（3/12）
- 覆盖：`06 UI-17`

## 修改

- `src/client/styles.ts`：
  - `.evo-skill-desc` 改为完整段落样式：`margin:0;color:var(--evo-fg-2);font-size:12px;white-space:pre-wrap`（保留换行，不 line-clamp）
  - 新增 `.evo-skill-desc--clamped{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}` 仅供列表摘要
- `src/client/views/skills.ts`：列表摘要 span class 改为 `evo-skill-desc evo-skill-desc--clamped`
- `src/client/views/skill-detail.ts` 保持 `evo-skill-desc` → 详情完整显示描述（含换行）

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui17-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,950/7,500`、`src.total 40,926/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- CSS/class 调整，未做真实浏览器截图验收（后续 WP9 真机矩阵）。
- S2 剩余：UI-05/06/07/08/13/14/16/19 与 02 P3-1（9 条）。
