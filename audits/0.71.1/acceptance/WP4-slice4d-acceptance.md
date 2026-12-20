# WP4 Slice 4D 验收：legacy TxPlan 与历史读投影保留 mode

- 日期：2026-12-19；设计：[WP4-slice4d-mode-preserve.md](../design/WP4-slice4d-mode-preserve.md)
- 状态：**Slice 4D 完成**；WP4 仍剩 P2-7（历史 attrs/mode、多归档映射）
- 覆盖：`01 P2-5`

## 修改

- `src/change/legacy-plan-convert.ts`：
  - write 使用已校验的 `raw.mode ?? raw.content?.mode`；非法模式（非整数/越界）返回 `plan-mode-invalid`；未指定时继承 previous?.mode。
  - 修复连带回归：`applyForSkill` 与 archive attrs 更新重建 `makeEntry` 时保留原 `entry.mode`（此前丢 mode 导致 put/attrs 误判，pin/unpin 也会被影响）；现在只有真实 mode 变化才触发 put，marker-only 变化仍走 setAttrs。
- `src/change/vault-home-reader.ts`：
  - `#pathRecord` 返回真实 `entry.mode ?? 0o644`；
  - `listTxOps` 的 beforeMode/afterMode 按 before/after manifest 条目实际 mode（put/delete/move；marker 合成 0644）。
- 新增 `tests/change/legacy-mode.test.ts`：legacy `skill.update` 写 support script content.mode=0o755 → manifest/getPath/listTxOps afterMode=0755、beforeMode=0644；改 0644 → 该 tx before 0755/after 0644；用真实 beforeMode 恢复 0755 成功；非法 0o1000 被 typed 拒绝。

## 验证（2026-12-19）

- 定向：`legacy-mode` + `vault/mode` + `vault-home-history` + commands G1b 测试通过。
- 全量默认测试（lab `wp4-slice4d-full2.log`）：**553/553 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,596/50,000`、`src.change 2,354/5,000`、`src.maxFile 599/600`、`tests.lines 21,122/55,000`。
- 未发布、未打 tag。

## 剩余 WP4

- `01 P2-7`：V1 历史重建 attrs/mode 用 finalMap、归档历史按旧映射折叠。
- 以及其他 WP 未完成项（见 PROGRESS）。
