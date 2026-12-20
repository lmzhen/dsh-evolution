# WP3 Slice 3D 设计：extract outcome/owner_covers 明确为第一步参数，第二步仅 proposal_id

## 输入

`03 S-05（P2）`：tool schema/docs 把 `outcome` 描述为第二步参数、`owner_covers` 第二步可覆盖，但 SkillWriteService #extract 对 proposal_id 与 outcome/owner_covers 做 args-mutex 拒绝，ExtractResumeInput 无这些字段，resume 只读存储计划。按 finding 允许方案：二者都是 step1 决策/断言元数据，不属于 step2；同步 schema 描述、docs，明确 step2 带它们会 PLAN_INVALID args-mutex。

## 修改 / 测试

- `rows/skill-authoring.ts`：outcome 描述改为 extract (step 1): outcome kind recorded in staged plan (extract|mixed)；带 proposal_id 时不接受（step 2 仅 proposal_id）；owner_covers 已为 step1 REQUIRED true 描述。
- `docs/tools.md` extract 行：第一步参数 name+extract+owner_covers:true+可选 outcome；第二步仅 proposal_id；说明第二步带 outcome/owner_covers 被 args-mutex 拒绝。
- 测试 `tests/domain/skill-write.test.ts` 在已有 args-mutex 断言旁追加：带 proposal_id + outcome:'extract' → PLAN_INVALID reason=args-mutex；带 proposal_id + owner_covers:true → 同。
- 验收：定向 skill-write + extract tests + 全量；budget；PROGRESS WP3 更新。
