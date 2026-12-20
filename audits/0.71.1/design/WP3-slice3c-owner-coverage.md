# WP3 Slice 3C 设计：extract 真正判断 owner 覆盖、目标缺失返回 EXTRACT_TARGET_MISSING

## 读文档 / 定性

- 输入：`03 S-01（P1）`：extract-service readExtractSnapshot 仅 `tgt===null || ownerCovers!==true` 即抛 EXTRACT_OWNER_GAP；目标缺失也报 OWNER_GAP（extractRefusal 的 EXTRACT_TARGET_MISSING 分支不可达）；文档/tool 称 owner_covers 是覆盖不足时显式 override，示例不传该参数。
- 方案：目标不存在先抛 `extractRefusal('target-missing', message, {source,target,neededOwner:target})` → `EXTRACT_TARGET_MISSING`（typed code 正确）；owner 覆盖用确定性规则：目标 skill body 中存在每个请求 heading 的同名 Markdown 标题（大小写/空白经 normalizeHeading 归一）视为已覆盖，不需 owner_covers；否则未显式 `owner_covers:true` → EXTRACT_OWNER_GAP reason owner-not-covered，neededOwner target。仅标题匹配最保守，不因正文出现关键词误判覆盖；doc/tool 的 override 语义与示例一致。保护/证据/planExtract 逻辑不改。

## 设计

- `extract-service.ts`：
  - helper `coversHeadings(body, headings)`：提取 `/^#{1,6}\s+(.+?)\s*#*\s*$/gm` 标题 normalizeHeading 后，要求每个请求 heading 在集合内。
  - readExtractSnapshot：`if (tgt === null) throw extractRefusal('target-missing', ..., {source,target,neededOwner:target})`；然后 `if (input.ownerCovers !== true && !coversHeadings(tgt.body, parsed.requests.map(r=>r.heading))) throw new EvolutionError('EXTRACT_OWNER_GAP',{source,target,neededOwner:target,reason:'owner-not-covered'})`。
- 测试 `tests/domain/skill-archive-extract.test.ts`：
  - 更新现有 missingTarget 断言：`EXTRACT_TARGET_MISSING`，不再要求 OWNER_GAP；
  - 新 test：创建 managed source（含 ## Details）与 managed target 含 ## Details；extract 不传 owner_covers 成功（ok true），证明真实覆盖判定；再创建 target 不含 Details，不传 owner_covers → EXTRACT_OWNER_GAP owner-not-covered；owner_covers:true 可覆盖。
  - 其余 extract tests 回归。
- 验收：定向 extract tests + full；budget；PROGRESS WP3 更新。
