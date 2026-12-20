# WP4 Slice 4A 设计：迁移保留原归档目录 archiveId，不再折叠成 skillId

## 读文档 / 定性

- 输入：OPTIMIZATION-PLAN WP4（覆盖 01 P1-1/P1-2/P1-3/P2-5/P2-7、08 A-05）；`01-vault-change-migrate.md` P1-1：`readV1Home` 把 `archive/<group>/...` 无条件改写成 `archive/<skillId>/...`，`importV1Home` 的 seenActive/seenArchive 再抛 ALREADY_ARCHIVED，合法“同名活动技能+同名多归档”1.0 home 整次迁移失败；E2 `parseLogicalPath`/attrs.archiveName 已支持 archiveId ≠ 技能名。
- 本轮先修 P1-1（单根因、局部）；P1-2/P1-3/P2-5/P2-7/A-05 保留在 WP4 后续切片。
- 目标：旧归档目录名原样保留为 E2 archiveId；`attrs.archiveName` 记录原 skillId（用于展示/身份）；不再因同名活动技能存在而拒绝；移除 `importV1Home` 的跨 namespace ALREADY_ARCHIVED 检查；归档历史/迁移测试更新为新真实路径。

## 代码上下文

- `migrate/v1-source.ts:176-182`：archive 分支选 `chosenArchive.get(skillId)?.group !== group` 跳过未选中组；随后 `sourcePath = ['archive', skillId, ...]` 归一化。修复：保留 `sourcePath = row.path`，仅选组过滤保留。
- `v1-source.ts:113-128 archiveAttrsFor`：以 skillId 为 key 组装 archivedAt/archiveReason/markers 等 attrs，并合并 active attributes；改为以 `selection.group`（archiveId）为 key，且 `raw.archiveName = skillId`（保留原身份名）；没有额外字段也至少 archiveName 非空。
- `v1-source.ts:248-257 importV1Home`：`seenActive/seenArchive` 检查跨 `skills/<id>/` 与 `archive/<id>/` 抛 ALREADY_ARCHIVED；因 archiveId 独立命名空间，删除集合检查。`archive` attrs 应用循环改按 archiveId key（与 `archive/<archiveId>/` 路径匹配）。
- 现有 `tests/migrate/v1-archive.test.ts` 预期归一化为 `archive/demo/SKILL.md`，需更新为 `archive/demo-20260101/SKILL.md` 且 `attrs.archiveName='demo'`；ArchiveService/listArchived 读 archiveName 应仍识别技能 demo。
- `migrate/v1-history.ts` 仍使用旧 archive 映射假设（P2-7 待后续），本轮变更后其历史测试可能受影响：如现有测试仅检查最终 active manifest/归档列表则更新；若历史测试失败需评估并记录为下一轮 P2-7 根因（不得用回退折叠恢复）。

## 详细设计 / 测试

1. 修改 v1-source.ts 上述三处；不新增配置/层。
2. 更新 `tests/migrate/v1-archive.test.ts` 路径/attrs 断言；确保 listArchived 仍返回 archived[0] skill identity demo（ArchiveService 使用 attrs.archiveName/ dir）。
3. 新增 `tests/migrate/v1-active-and-archive.test.ts`：构造 1.0 home.db 同时含 `skills/demo/SKILL.md`（active）与 `archive/demo-20250101/SKILL.md` + `.archive-name demo`；调用 `importV1Home`；断言 head 同时含 active path 与原 archiveId 路径、archive attrs.archiveName=demo、无 ALREADY_ARCHIVED；清理临时 dir。可加历史多归档场景视 P2-7 待修（仅最终状态断言）。
4. 验收：全量测试通过；budget；记录 WP4 仍进行中。

## 剩余 WP4

P1-2 switch source 指纹、P1-3/A-05 migration lock/memory/rollback/error surfacing、P2-5 mode 转换/history、P2-7 v1 历史 attrs/mode/多归档。
