# WP4 Slice 4D 设计：legacy TxPlan 与历史读投影保留 mode

## 读文档 / 定性

- 输入：`01 P2-5`：`convertLegacyPlan` 写目标条目时只用 `previous?.mode`，忽略 `raw.mode`/`raw.content.mode`；`VaultHomeReader.#pathRecord` 固定 0o644；`listTxOps` beforeMode/afterMode 固定 0o644；History undo 用 beforeMode 构造恢复计划，导致可执行位 set/undo/restore 丢失、历史报告错误。
- 目标：legacy apply/propose/approve（含 SkillWriteService 写 script）尊重已校验的 op.mode/content.mode；新增文件默认 0o644 由 makeEntry 处理；History/TxOp 读 projection 返回真实 before/after modes；直接 Vault.commit 行为保留。

## 设计

- `change/legacy-plan-convert.ts`：在 compute blob 后取 `requested = raw.mode ?? raw.content?.mode`；校验若定义必须 integer 0..0o777（复用/等价 validateMode 规则），否则返回 `{error:'plan-mode-invalid',path}`；`mode = requested ?? previous?.mode`；`makeEntry(mapped, blob, attrs, mode)`。不要改变 archive/markers 逻辑。
- `change/vault-home-reader.ts`：
  - `#pathRecord` 返回 `mode: entry.mode ?? 0o644`（删除/合成记录保持 0644）；其他 hardcoded synthetic records保持默认。
  - `listTxOps` 的 push 增加 beforeMode/afterMode（默认 0o644）；put/delete/move 使用 beforeEntries/afterEntries 对应实体的 `mode ?? 0o644`；marker synthetic 0644；ensure History undo sees script 0755.
- 测试 `tests/change/legacy-mode.test.ts`：
  1. `home.apply` legacy 'test' plan with op write support `skills/demo/scripts/run.sh` content.mode 0o755（或 op.mode）；检查 vault head entry.mode 0o755，`home.read(r=>r.getPath(...)).mode===0o755`，`home.read(r=>r.listTxOps(commitId))` 的 afterMode 0o755、beforeMode 0o644。
  2. 二次 legacy apply 把 mode 改 0o644；listTxOps 该 tx beforeMode 0o755/afterMode 0o644；`HistoryService`/deriveUndoOps 或直接根据 listTxOps beforeMode 构造 legacy write 恢复 0o755 后 entry.mode 正确（可仅用 listTxOps + home.apply 验证端到端）。
  3. 非法 mode (如 0o1000 / -1) plan validation/convert rejects typed error（可能 kernel validatePlanShape already reject; use assert rejects）。
- 验收：全量测试；budget；WP4 剩余 P2-7。
