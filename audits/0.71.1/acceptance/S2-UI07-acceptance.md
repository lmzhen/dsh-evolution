# S2 单点 UI-07 验收：补齐服务端真实枚举的八语本地化键

- 日期：2026-12-19；设计：[S2-UI07-enum-localization.md](../design/S2-UI07-enum-localization.md)
- 状态：**UI-07 完成**；**S2 12/12 单点全部完成**
- 覆盖：`06 UI-07`

## 修改

- `src/client/i18n/catalog.diagnostics.ts`：新增 `params.applies.none` 八语文案 → 53 条 applies='none' 参数不再显示英文 None
- `src/client/i18n/catalog.ops.ts`：新增 `curator.plan.kind.stale`、`curator.plan.kind.reactivate` 八语文案
- `src/client/i18n/catalog.legacy.ts`：新增 `merge.stage.verify` 八语文案
- 每键含 zh/en/ja/es/fr/de/ru/pt 全部语言；tryKey 已知协议值命中本地化，不再回退 humanize

## 验证（2026-12-19）

- 全量（lab `s2-ui07-full.log`）：**580/580 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.client 7,026/7,500`、`src.total 41,002/50,000`、`src.maxFile 598/600`、`tests.lines 21,765/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增运行时枚举覆盖遍历测试（finding 建议；已补齐明确缺失键并全量回归通过）。
- S2 单点批次 12/12 完成；其余大项（WP1 Slice2/4B、WP3 剩余、WP5/6/7/8/9 剩余、WP10–WP11）仍未完成，发布门关闭。
