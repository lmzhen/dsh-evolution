# S2 UI-05 第一部分验收：staleAfterDays ≤ archiveAfterDays 双向校验

- 日期：2026-12-19；设计：[S2-UI05-bidirectional-crossfield.md](../design/S2-UI05-bidirectional-crossfield.md)
- 状态：**UI-05 部分完成（双向跨字段规则）**；S2 仍进行中（9/12，不将 UI-05 计入完成）
- 覆盖：UI-05 的跨字段单向漏洞；数值整数/最小/最大 schema 镜像仍待完成

## 修改

- `src/client/settings/params.ts invalidReason`：
  - 数值字段当 `field.key==='staleAfterDays' && peerField?.key==='archiveAfterDays'` 且两者值有限、stale > archive 时返回 `t('settings.invalidAtLeast', { n: archive, unit: 天, field: archiveAfterDays label })`
  - 保留 archiveAfterDays 的 atLeast stale 原方向；空文本视为 unset 仍合法

## 测试

`tests/rows/config-schema.test.ts` 追加：

- stale '100' + peer archive '40' → `'settings.invalidAtLeast'`
- archive '40' + peer stale '100' → `'settings.invalidAtLeast'`
- stale '40' + peer archive '100' → null
- stale 空文本 → null
- 既有 config 测试全部通过

## 验证（2026-12-19）

- 定向 config-schema.test：8/8 pass
- 全量（lab `s2-ui05-part1-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.client 6,997/7,500`、`src.total 40,973/50,000`、`src.maxFile 598/600`、`tests.lines 21,731/55,000`
- 未发布、未打 tag

## 剩余（UI-05 未全部完成）

- 数值校验尚未镜像 schema 的 integer/min/max（如 pendingTtlMs 负值/小数、间隔小数等）；需按 config-schema 为所有 number 字段建立一份共享/表驱动边界规则并补遍历测试。
- S2 剩余：UI-05 数值边界、UI-07 i18n 枚举键、UI-13 useResource 选择器。
