# WP4 Slice 4A 验收：迁移保留原归档目录 archiveId（同名活动技能 + 归档不再失败）

- 日期：2026-12-19；设计：[WP4-slice4a-archive-preserve.md](../design/WP4-slice4a-archive-preserve.md)
- 状态：**Slice 4A 完成**；WP4 整体进行中
- 覆盖：`01 P1-1`（活动技能与同名归档并存时 ALREADY_ARCHIVED 阻断迁移）

## 修改

- `src/migrate/v1-source.ts`：
  - `readV1Home` archive 分支保留原始 `archive/<group>/...` 路径作为 E2 archiveId，不再改写成 `archive/<skillId>/...`（仍按 `chooseArchiveGroups` 只取选中归档组）。
  - `archiveAttrsFor` 以 `selection.group`（archiveId）为 key，并写入 `attrs.archiveName = skillId` 记录原技能身份；`archive/<archiveId>/` 路径 attrs 正确应用。
  - `importV1Home` 删除 `seenActive/seenArchive` 跨命名空间 ALREADY_ARCHIVED 检查（活动 namespace `skills/` 与归档 namespace `archive/` 合法并存）。
- 测试：
  - 更新 `tests/migrate/v1-archive.test.ts`：期望 `archive/demo-20260101/SKILL.md` 且 `attrs.archiveName='demo'`，其余 archivedAt/archiveReason/markers/listArchived 仍通过。
  - 新增 `tests/migrate/v1-active-and-archive.test.ts`：同一 1.0 home 同时含 `skills/demo/SKILL.md` 与 `archive/demo-20250101/SKILL.md`；importV1Home 成功 committed，两个路径均保留，archiveAttrs archiveName=demo/archivedAt 正确，不再出现 `archive/demo/SKILL.md` 折叠。

## 验证（2026-12-19）

- 迁移定向：`v1-active-and-archive` + `v1-archive` + `v1-history` + `v1-runtime`：**5/5 pass**。
- 全量默认测试（lab `wp4-slice4a-full.log`）：**549/549 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,487/50,000`、`src.migrate 1,546/2,500`、`src.maxFile 599/600`、`tests.lines 21,032/55,000`。
- 未发布、未打 tag。

## 剩余 WP4（未完成）

- `01 P1-2` switch 不校验 source 自 stage 后变化。
- `01 P1-3` / `08 A-05` switch/rollback memoryRoot 在锁/try 外、回滚错误被吞、rollback 原子性。
- `01 P2-5` legacy TxPlan/历史读丢弃 mode。
- `01 P2-7` V1 历史重建 attrs/mode 套用最终值、归档历史映射（本轮 archiveId 路径变更后，v1-history 的归档映射仍需按新 archiveId 修正；本轮已有 v1-history 测试通过但多归档/历史保真待后续切片）。
- WP1 Slice 2/4B 其余；WP3、WP5 其余、WP6–WP11、S2。
