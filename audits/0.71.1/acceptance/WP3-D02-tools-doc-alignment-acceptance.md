# WP3 D-02 验收：docs/tools.md 技能工具契约与实现/测试对齐（文档修正）

- 日期：2026-12-20；状态：**D-02 完成（以目标语义为准校正文档，不改变已由测试固定的实现行为）**
- 修改（docs/tools.md）：
  1. `create`：名称不得与 **live 现有** 技能冲突（SKILL_ALREADY_EXISTS）；归档同名可重建（allowArchivedReuse 策略），之后 restore 才按 live 冲突拒绝。不再声称与归档冲突。
  2. `patch`：多处精确匹配默认只替换第一处并在消息提示；仅 replace_all 全换，不返回 SKILL_AMBIGUOUS_EDIT；old_string 必须非空，new_string 允许空串（删除匹配文本），新旧相同按 noop；保留 section/replace_all 互斥说明。
  3. `extract`：external 引用不复制并产生 `external-support-not-copied:` warning，不返回 EXTRACT_EXTERNAL_UNSAFE；保留已实现的两步/owner_covers/EXTRACT_TARGET_MISSING/PLAN_INVALID args-mutex 契约（此前 3C/3D 已对齐实现）。
  4. `feedback`：仅校验名称格式的遥测，可接受未注册/不存在合法 skillId，不查技能表，不返回 SKILL_NOT_FOUND；保留 note/rating removed/FEEDBACK_UNAVAILABLE。
  5. 错误汇总移除未用于对应工具的 EXTRACT_EXTERNAL_UNSAFE 与泛化的 SKILL_AMBIGUOUS_EDIT（memory-model 的 replace 歧义仍存在，但不在 skill_manage 工具契约错误汇总误导）。
- 验证：仅文档变更；最近代码全量（`wp3-d01-scope-key-cleanup-full.log`）**589/589 pass**，预算 verdict 0 未变。无 release/tag/push。
- 备注：D-02 原报告还提到未使用错误码常量（errors.ts 保留 EXTRACT_EXTERNAL_UNSAFE/SKILL_AMBIGUOUS_EDIT 定义，其中 SKILL_AMBIGUOUS_EDIT memory replace 仍在用；EXTRACT_EXTERNAL_UNSAFE 常量是否完全删除留待后续清债，不影响文档契约对齐）。

## 追加（Round 204）：删除未使用 EXTRACT_EXTERNAL_UNSAFE 错误码常量及 docs/errors.md 宣告

- `packages/evolution/src/shared/errors.ts`：从 ERROR_CODES 移除 `EXTRACT_EXTERNAL_UNSAFE`（生产零抛出处，全仓仅 errors 文档/定义引用；SKILL_AMBIGUOUS_EDIT 仍保留，memory replace 使用）。
- `docs/errors.md`：技能/提取/记忆/反馈错误数 20→19；错误列表与对照表移除 `EXTRACT_EXTERNAL_UNSAFE`；`EXTRACT_*` 注释改为 owner 覆盖不足/目标缺失不可写，外部引用仅 `external-support-not-copied:` warning 不复制。
- `docs/tools.md` extract 行删除对 `EXTRACT_EXTERNAL_UNSAFE` 的提及，仅保留 external 引用 warning 说明。
- 验证：全量（lab `wp3-d02-remove-unused-extract-error-full.log`）**589/589 pass**；budget verdict 0（src.shared 2,658/2,712、src.total 41,072/50,000、src.maxFile 598/600、tests.lines 21,984/55,000）。
