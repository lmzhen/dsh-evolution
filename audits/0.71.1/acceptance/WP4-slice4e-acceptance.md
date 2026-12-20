# WP4 Slice 4E 验收：V1 历史不继承最终 attrs/mode，并按保留 archiveId 映射

- 日期：2026-12-19；设计：[WP4-slice4e-history-fidelity.md](../design/WP4-slice4e-history-fidelity.md)
- 状态：**Slice 4E 完成，WP4 全部覆盖项完成**
- 覆盖：`01 P2-7`

## 修改（`src/migrate/v1-history.ts`）

- `mapPath`：archive 路径仅当目录属于 `finalManifest` 选中的 archiveId 时原样保留 `archive/<archiveId>/...`；未选中旧归档组跳过（不再按 `path.skill_id` 折叠到 `archive/<skillId>/`），与 WP4 Slice 4A 语义一致。
- `reverseStates`：
  - 历史版本恢复不再取 `finalMap.get(mapped)?.attrs/mode`；仅使用旧 `tx_op` 的可选 `before_attrs`/`before_mode`（先 `PRAGMA table_info(tx_op)` 探测列，无该列则 NULL；attrs JSON 校验/normalize，mode 校验 0..0o777）；
  - 恢复旧状态时未知 attrs/mode 省略，不伪造最终 pinned/archive/mode；
  - 每个 tx 的 op 按 `ORDER BY seq DESC` 真实逆序撤销（去掉 `.reverse()`）；
  - 最终 `states[txs.length]` 仍为 finalManifest，最终真实 attrs/mode 保留。
- 测试新增 `v1-history.test.ts`：`WP4 v1 history does not copy final attrs onto earlier skill versions`：旧 home 有 skill create/update 两 tx + 最终 `.pinned` marker；导入后 snapshot(1) 历史版本 `attrs.pinned` 为 undefined，head 最终版本 `attrs.pinned === true`。

## 验证（2026-12-19）

- `v1-history.test.ts`：**3/3 pass**；migration 全套（v1-migration/v1-history/v1-archive/v1-active-and-archive）通过。
- 全量默认测试（lab `wp4-slice4e-full.log`）：**554/554 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,609/50,000`、`src.migrate 1,664/2,500`、`src.maxFile 599/600`、`tests.lines 21,159/55,000`。
- 未发布、未打 tag。

## WP4 覆盖核对（全部完成）

- 01 P1-1：Slice 4A（archiveId 保留 + 同名 active+archive）。
- 01 P1-2：Slice 4B（source 指纹锁内校验）。
- 01 P1-3 / 08 A-05：Slice 4C（lock/try/memory 原子交换/显式回滚/rollback 恢复）。
- 01 P2-5：Slice 4D（mode 保留 + history before/afterMode + marker mode 保留）。
- 01 P2-7：Slice 4E（历史 attrs/mode/选中 archiveId 保真）。

遗留说明：rollbackV1Switch 的第二步 OS 级 rename 失败未注入实测（代码已实现显式恢复/失败抛出）；其它 WP 见 PROGRESS。
