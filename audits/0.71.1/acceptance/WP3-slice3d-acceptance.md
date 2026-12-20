# WP3 Slice 3D 验收：extract outcome/owner_covers 明确为第一步参数，第二步仅 proposal_id

- 日期：2026-12-19；设计：[WP3-slice3d-extract-args-contract.md](../design/WP3-slice3d-extract-args-contract.md)
- 状态：**Slice 3D 完成**；WP3 仍进行中
- 覆盖：`03 S-05`（P2）

## 修改

- `src/rows/skill-authoring.ts`：
  - `outcome` schema 描述从 “extract (step 2): outcome kind when applying a proposal” 改为：
    - “extract (step 1 only): outcome kind recorded in the staged plan; not accepted with proposal_id (step 2 resume takes only proposal_id).”
  - `owner_covers` 已是上一切片的 step 1 REQUIRED true 描述
- `docs/tools.md` extract 行：
  - 第一步参数：`name` + `extract:[...]` + `owner_covers:true` + 可选 `outcome:'extract'|'mixed'`（仅记录于暂存计划）
  - 第二步：**仅** `proposal_id`
  - 行为/错误说明：第二步带 `outcome`/`owner_covers` 为 `PLAN_INVALID reason=args-mutex`；缺/假 `owner_covers` 为 `EXTRACT_OWNER_GAP`；目标缺失 `EXTRACT_TARGET_MISSING`
- 代码层 `SkillWriteService.#extract()` 现有 args-mutex（proposal_id 与 outcome/owner_covers 互斥）与 `ExtractResumeInput` 只读存储计划保持不变，并在文档中如实声明

## 测试

`tests/domain/skill-write.test.ts` 在已有 args-mutex 断言旁追加：

- `proposal_id:'p1' + outcome:'extract'` → `PLAN_INVALID reason=args-mutex`
- `proposal_id:'p1' + owner_covers:true` → `PLAN_INVALID reason=args-mutex`
- 既有 extract outcome 非法、owner_covers 非布尔等参数表测试通过

## 验证（2026-12-19）

- 定向：skill-write + skill-archive-extract + platform/skill-authoring：**17/17 pass**
- 全量默认测试（lab `wp3-slice3d-full.log`）：**577/577 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.rows 1,493/1,500`、`src.total 40,862/50,000`、`src.maxFile 599/600`
- 未发布、未打 tag

## 剩余

- WP3：M-01/M-02、S-03 资源级读证据、M-03 replace 重复、G-01/G-02 健康/图单快照、D-03 preflight blob、H-01 probe detail 等
- 其他 WP 未完成项见 PROGRESS。
