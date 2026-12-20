# WP7 F17 验收：LEGACY_ERROR_MAP 中已退役的 E-304/E-306 改映到 REMOVED，不再宣告不可发射的 NOT_SUPPORTED/NOT_RESTAGEABLE

- 日期：2026-12-20；状态：**F17 完成**
- 根因：LEGACY_ERROR_MAP 把旧 E-304 映到 NOT_SUPPORTED、E-306 映到 NOT_RESTAGEABLE，但 approval.release / 旧 restage replay 已按 DCR-12 退役，1.0 当前不发射这两个目标码，旧 UI/脚本会继续等不存在的错误。
- 修改：
  - `packages/evolution/src/shared/contract.ts` LEGACY_ERROR_MAP：
    - E-304 → `REMOVED`（说明 old approval release/restage lease retired，用 proposal decide/restage）
    - E-306 → `REMOVED`（说明 old restage replay retired，proposal decide/restage 替代）
    - 表长度仍 26 条，其余映射不变
  - `docs/errors.md` E-304/E-306 行目标码改 `REMOVED` 并注明 1.0 不再发射旧目标；迁移说明已明确旧 E-304 用 approval.reject/cancel。
- 验证：全量（lab `wp7-f17-legacy-error-map-full.log`）**589/589 pass**；budget verdict 0（src.shared 2,658/2,712、src.total 41,066/50,000、src.maxFile 598/600、tests.lines 21,984/55,000）。
