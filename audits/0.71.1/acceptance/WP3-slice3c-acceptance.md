# WP3 Slice 3C 验收：extract owner_covers 统一为必填显式断言，目标缺失返回 EXTRACT_TARGET_MISSING

- 日期：2026-12-19；设计：[WP3-slice3c-owner-coverage.md](../design/WP3-slice3c-owner-coverage.md)（原方案尝试基于目标同名标题推断覆盖；实测目标已有同名 heading 时 planExtract 必然 `extract-projection target-heading` 拒绝抽取，故按该 finding 明确允许的第二方案改为“强制显式断言”并同步产品工具/文档；设计漂移在此记录）
- 状态：**Slice 3C 完成**；WP3 仍进行中
- 覆盖：`03 S-01`（P1）

## 修改

- `src/domain/skills/extract-service.ts` `readExtractSnapshot`：
  - 目标不存在（`tgt===null`）先抛 `extractRefusal('target-missing', ...)` → typed `EXTRACT_TARGET_MISSING`（此前被 `EXTRACT_OWNER_GAP` 吞掉；现即使 `owner_covers:true` 也先报目标缺失）
  - 目标存在但 `input.ownerCovers !== true` → `EXTRACT_OWNER_GAP {reason:'owner-not-covered', source,target,neededOwner:target}`
  - 即采用契约：extract 第一步必须显式 `owner_covers:true` 声明现有 owner 已覆盖被移动内容；不自动推断、不自动创建/补齐目标
- 同步工具 schema/描述 `src/rows/skill-authoring.ts`：
  - `owner_covers` 描述改为 extract step 1 REQUIRED true 显式断言，缺/假返回 EXTRACT_OWNER_GAP
  - SKILL_MANAGE_DESCRIPTION 移除“only as an explicit override”，说明 step 1 必须显式断言
- 同步 `docs/tools.md`：
  - extract 行：第一步参数含必填 `owner_covers:true`；第二步仅 `proposal_id`/`outcome`；错误/行为说明改为显式断言语义
  - 错误汇总：EXTRACT_OWNER_GAP / EXTRACT_TARGET_MISSING 语义与操作建议更新（不再“提供 owner_covers 需确认语义”）
- 测试 `tests/domain/skill-archive-extract.test.ts`：
  - 缺失目标断言从 EXTRACT_OWNER_GAP/reason target-missing 改为 `EXTRACT_TARGET_MISSING` 且 `params.target==='ghost'`
  - 既有未带 owner_covers 的 `owner-not-covered`、带 owner_covers 的成功抽取、保护/二次步骤等全部回归通过

## 验证（2026-12-19）

- 定向：`skill-archive-extract.test.ts`：**8/8 pass**
- 全量默认测试：**577/577 pass，0 fail，0 skipped**（lab `wp3-slice3c-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,862/50,000`、`src.rows 1,493/1,500`（紧）、`src.maxFile 599/600`、`tests.lines 21,679/55,000`
- 未发布、未打 tag

## 剩余

- WP3：M-01/M-02 记忆预算/超限注入证据、S-05 extract outcome 互斥、S-03 资源级证据、M-03 replace 重复、G-01/G-02 健康/图单快照、D-03 preflight blob、H-01 probe detail 等
- 其他 WP 未完成项见 PROGRESS。
