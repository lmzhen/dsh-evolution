# WP4 Slice 4E 设计：V1 历史逆推不套最终 attrs/mode，并按保留 archiveId 映射

## 读文档 / 定性

- 输入：`01 P2-7`：`reverseStates` 对历史版本套用 finalMap 的 attrs/mode（pinned/archivedAt/archiveName/mode 泄漏到早期版本；已不存在路径 attrs/mode 丢失）；`archiveSkills` 把全部旧 archive 目录映射到 skillId，且与新 4A 保留 original archiveId 的最终 manifest 不一致；`ops` 先 `ORDER BY seq DESC` 又 `.reverse()` 导致多步同路径 tx 回滚顺序可能错。
- 目标：历史逆推只重建可证实的 blob；attrs/mode 不从未知/最终版本伪造：若旧 `tx_op` 提供 `before_mode`/`before_attrs` 则使用（可选列探测），否则历史条目省略 attrs/mode（默认不作为事实）；最终状态仍使用 finalManifest（真实 attrs/mode）。archive 路径只保留 finalManifest 中选中的 archiveId 目录（4A 语义），未选归档组的 op 跳过（不串内容）。单个 tx 的 ops 按真实逆序撤销（seq DESC，不再反转成 ASC）。

## 设计

- `v1-history.ts`：
  - `OldOpRow` 增 `before_mode?: number|null; before_attrs?: string|null`；`tx_op` 查询基于 `PRAGMA table_info(tx_op)` 动态选择可选列（无则 `NULL AS before_mode, NULL AS before_attrs`）。
  - `mapPath(path, selectedArchiveDirs)`：`archive/<dir>/...` 若 dir 在 finalManifest 选中归档目录集合中则保持 `archive/<dir>/...`；否则 null；markers/.archive-* meta 跳过；skills/memory 保持。移除 path 表的 archiveSkills→skillId 映射（旧折叠来源）。
  - `reverseStates`：对每个 tx 按 opStatement 的 seq DESC 顺序（去掉 `.reverse()`）撤销；恢复旧状态条目时 attrs/mode 仅取 op.before_attrs/before_mode（校验/JSON parse/normalize；无效忽略）；不使用 finalMap 的 attrs/mode；`before_hash===null` 删除。最终 `states[txs.length]` 仍为 finalMap（最终 manifest 真实 attrs/mode）。
  - 保留 `finalManifest` final commit 行为；`diffMaps` 未变（历史缺 mode/attrs 时 diff 会产生真实最终导入变更，不伪造历史）。
- 测试 `tests/migrate/v1-history.test.ts` 追加：
  - 旧 home 有 skill old→new 两 tx + marker `.pinned`（最终 pinned）；导入后 snapshot(tx历史提交) 中 skill 历史版本不应含最终 `pinned` attrs；最终 head 含 pinned。若旧 path 表有 mode（可选列）也验证历史不继承 final mode（至少确认未把 final attrs 复制到历史）。
  - archive 历史：构造 selected archive 目录 `archive/demo-20260101/SKILL.md` + tx 修改，旧未选组 `archive/demo-20250101/...`；导入后历史/最终 archive 路径保持 `demo-20260101`，不产生 `archive/demo/...`。
  - 既有 history/runtime/migration 测试全部回归。

## 验收

全量测试；budget；WP4 可标完成（若全部测试通过）；PROGRESS/验收更新；未发布。
