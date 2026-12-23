# 版本差异「改动预览」— 块级改动渲染设计方案

- 版本：**v2**（v1 → v2 已按 Round 1 三透镜独立评审修订；见 `REVIEW-ROUND-1.md`）
- 日期：2026-12-23
- 基线：`evolution-1.0` @ `e90dc4f81`（v3.1 阅读功能已**实现并在隔离宿主验收，尚未发布**；包版本仍 0.76.0；3080 仍运行旧 0.76.0）；平台 `@deepseek-ai/dsh@0.3.0-rc.4`
- 流程：评审通过后再实施；3 个新开上下文独立子智能体 × 多轮（`design-proposal-neutral-review`）。本轮只写设计与评审记录，不写实现代码。
- 源码相对本仓库；上游源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`。

## 1. 背景、目标与用户假设

### 1.1 已实现基础（基线更正）

- 已实现（`e90dc4f81`，隔离真实宿主验收 30/30，**未发布**）：主正文/历史正文默认平台 `MarkdownText` `body` 预览、可切原文；差异模式有 `原文`（raw `+`/`−`，单 hunk 40 行/20k）与 `整篇对照`（两版 `history.body` 上下堆叠；不标改动行，每版最多 20,000 字素）。
- **首版当前行为（v1 写错，已更正）**：`查看整篇新增` 打开后默认仍是 `原文`；`整篇对照` 才走 `PreviewSingle` 单侧预览（`SkillDetail.tsx:193,202,210`；`SkillDetailReading.tsx:74,117-119`）。本轮首版默认改为 `整篇新增` 是第二项行为变化。
- 正常版本差异当前默认 `原文`（`reading.ts:13-16` 的 `DEFAULT_DIFF_MODE='source'`，仅旧测试引用）；`整篇对照` 为次选。
- 用户诉求：无门槛 C 端 PC 用户要“**在改动附近渲染 Markdown**”；不要 `+`/`−`/YAML/行号开发者视图，不想在两篇长文里找不同。

### 1.2 本轮目标

- 正常版本差异新增并默认 **`改动预览`**：按保守自包含 Markdown 片段呈现**新增/修改/删除**，带 `位置`、`改动处`（修改项的纯文本行/句/字符级聚焦摘录）与 C 端白话摘要；`两版全文`（原“整篇对照”改名）、`原文` 保留为次级。
- 首版差异：默认 `整篇新增`（渲染全文）、`原文` 保留；**去掉首版无意义的“整篇对照”tab**。
- 不做：逐行渲染 Markdown diff（行不是 Markdown 语义单位，代码围栏/表格/列表会碎）；词级/行内高亮（平台 `MarkdownText` 无源码映射；以完整片段旧/新 + `改动处` 纯文本摘录表达）；WYSIWYG/编辑；不引入新 Markdown 解析器/渲染器/依赖；不做用户开关（只读视图，默认 + 原文一键可达；回滚改默认常量）。

### 1.3 用户假设（C 端 PC）

- 一眼知道“改了什么”：摘要用“项”（严格等于卡片数）；修改项先看 `改动处` 旧/新摘录，再按需看完整旧/新排版片段；列表改一项、表格改一格、代码改一行、长段落改一句都不用逐行扫。
- 旧/新片段必须保持 Markdown 语义：完整围栏/表格/列表/引用/公式不被切碎；正常引用式链接/脚注在带定义上下文下渲染，不整块退源码。
- 无技术词：界面不出现“块/元数据/frontmatter/渲染/hunk/差异块”；`旧/新` 改 **`原来/现在`**；无块类型标签（内容已渲染）；位置用 `位置：…`/`开头`；`整篇对照` 改 **`两版全文`**；`原文` 保留。
- 仍可核对：`两版全文`、`原文` 一键可达；fallback 不出现空改动预览/假无改动。

## 2. 方案选择（Round 1 复核后）

| 方案 | 结论 |
|---|---|
| **A′（推荐）：`history.diff` 可选扩展 + domain 保守片段模型 + `HistoryService` 委托 + 客户端 `改动预览`** | 默认路径仅 1 次 `history.diff`；旧请求/旧响应零变化；raw 全文与元数据都在服务端；不改 rows/runtime；不新增 op/路由/依赖；需 `DCR-CHANGES-01` |
| A（v1 原接缝：`ApiDeps.changePreview` 经 rows 注入 + 九规则“完整块”） | 接缝与切分模型被 Round 1 否决（rows 预算 8 行、`routes.ts` 单文件 600 上限、域环、切分反例）；由 A′ 取代 |
| B 纯客户端 A′ 块扫描 | 只可原型：`history.body` 已去 frontmatter 且截 20k 字素，元数据拿不到；两版 2 次大请求；client 预算 2170；不作为默认实现 |
| C 现有两版全文 + 锚点/高亮 | 不够满足“改动附近渲染”；`MarkdownText` 无源码/DOM 映射；保留为 fallback/次级入口 |
| D 逐行渲染 Markdown / 平台 `DiffBlock` | 拒绝：`DiffBlock`/`ReadBlock` 是源码行 diff（`ui-primitives/src/client/index.ts:109-133`）；`MarkdownText` 无源码映射；逐行必碎 |
| E 新 query op `history.changes` | 可行但次优：旧 op 无需变，但新 op 需 `QUERY_OPS`/handler/parity 面，旧宿主返回 `UNKNOWN_OP` 要额外 fallback，切原文需再取 diff；实测新增 op 不改 259/95/0，但契约面更大 |
| F 自研渲染器/新三方依赖 | 拒绝：渲染仍用平台 `MarkdownText`；保守片段器不是第二个渲染器 |

**推荐 A′**。本轮是对 v3.1“不改服务端/DTO”的有意扩展：仅给 `history.diff` 增加可选 `includeChanges` 与可选 `changes`，旧请求/旧响应逐字段不变；需 DCR + Round 2 独立评审通过后实施。

## 3. 源码约束与预算（Round 1 回查事实）

1. **数据/行为**：`platform/routes.ts:245-258` `queryHistoryDiff` 读 raw `versionText` 两版（old 可为 `null`）、`against` 缺省上一版、`diffFacts` raw 单窗 40 行/20k；`bodyViewOf` 截 20k 字素并 `displayBodyText`；`HistoryPort`（`routes.ts:38`）、`ApiDeps.history`（`:83`）；`rows/runtime.ts:85-141` 直接放 `HistoryService`；`domain/history.ts:544+` `HistoryService`。
2. **分层（R01）**：`platform` 只可 import platform/shared/kernel，**不能 import domain**；`domain` 可 import domain/shared/kernel/diagnosis；`rows` 可 import domain/shared/platform。`domain/skills/*` 反向 import `(root)`（`skill-doc.ts:18 → ../text-metrics.ts` 等），所以 **(root) 或新子目录不能再 import `domain/skills/*`**（否则 `R03 DOMAIN_CYCLE`，G02 红）。
3. **预算（G01 实测）**：`shared` 2649/2712（余 63）；`platform` 3885/4000（余 115），但 **`platform/routes.ts` 单文件 584/600 非空行（余 16，`maxFile` 600）**；`rows` 1492/1500（余 8，本方案 **0 改动**）；`domain` 17868/30000（余 12132）、`domain/history.ts` 533/600（余 67）；`client` 7830/10000（余 2170）；`ge80` 28/30；`tests.maxSpec` 922/1000；`scripts` 29/30。所有计数按 `verify-budget` 非空行；实施后以实测为准，**不改限额**。
4. **冻结面**：`freeze/ledgers.json` 127 条：`ui-i18n` 82（含全部 client）、`contracts` 6（含 `shared/contract.ts`）、`platform` 9（含 `routes.ts`）、`rows` 12、`prompts` 7、`locale` 8、`entry` 3。`domain/history.ts` 与新 domain 文件不在账本；`client/core/api.ts`、`queries.ts`、`SkillDetailReading.tsx`、`reading.ts` 在账本。`API_LIMITS`/`API_ROUTES`/`API_ERROR_CODES` 文本被 `check-assets` 哈希，**不得修改**（限额放 domain）。
5. **测试事实**：`tests/platform/routes.test.ts` 可 import domain/rows 并用真实 `boot()` 走 runtime（R01 只扫 `src`）；旧 diff 断言只查字段，需加 `Object.hasOwn(diff,'changes')===false`；`reads\SkillDetail` 当前首版见 §1.1；`readSkillDoc` 对合法/frontmatter-only/rich 返回 doc，对未闭合/纯空白返回 null；`catalogInvalid = strict===null || unsafeValues.length>0 || platformStringSplit.length>0`（`unsafeValues` 含 `user-invocable:false`、`version:1.0` 等合法写法——真实 SKILL.md 实测 2/27 中招）；`metadata:` mapping 只进 `doc.metadata` 不进 `frontmatter`；`SkillDoc.header` 保留原始 header 行。
6. **平台渲染**：`MarkdownText` 只从当前 text 收集引用/脚注定义；无定义的 reference 退字面（`render.tsx:743-767`）；定义节点自身不渲染；HTML 字面显示（`omitHtml=false`）；`$$` 块数学在 settled 解析生效；平台无源码/DOM 映射。

## 4. 数据契约（`DCR-CHANGES-01`）

### 4.1 请求/接缝

- `history.diff` 新增可选布尔 `includeChanges`（`optBool`，非布尔 → `BAD_REQUEST`）。缺省/`false`：响应与现在**逐字段一致**（无 `changes` 键）。
- 客户端 `q.skillDiff`：
  - `client/core/api.ts` `QueryParams['history.diff']` 加 `readonly includeChanges?: boolean`（1 行）。
  - `q.skillDiff` 的 params **不加**该字段；load **硬编码** `includeChanges: true`（不可参数化，避免同 key 被无字段调用毒化）。
  - key 加变体：`skill.diff:<name>:<v>:<against>:c`（`queries.ts`）；旧缓存键隔离；`q` params 仍 `{name,v,against?}`。
- 路由不新增 op/路由；首版（`againstEntry===undefined`）不返回 `changes`，即使带 `includeChanges`。

### 4.2 接线（rows 0 改动，routes ≤600）

- `platform/routes.ts` `HistoryPort` 加可选方法（1 非空行）：`changePreview?(oldRaw: string | null, newRaw: string): HistoryChangesData`。
- `domain/history.ts` `HistoryService` 加委托方法（~3 行）：`changePreview(oldRaw, newRaw) { return buildHistoryChanges(oldRaw, newRaw) }`；import `./history-changes/build.ts`。`HistoryService` 直传 `ApiDeps.history`（`rows/runtime.ts` 不改）。
- `platform/routes.ts` `queryHistoryDiff`：
  - `include = optBool(params,'includeChanges')===true`；
  - `oldRaw = againstEntry === undefined ? null : versionText(deps, againstEntry)`（**保留 null**，不可用 `?? ''` 传给 builder）；`diffFacts` 仍用 `oldRaw ?? ''`；
  - 算出旧响应 `base` 后，若 `include && againstEntry !== undefined`：`try { changes = deps.history.changePreview?.(oldRaw, targetText) ?? {status:'fallback',reason:'error'} } catch { changes = {status:'fallback',reason:'error'} }`；返回 `{...base, changes}`；否则返回 `base`。
  - 预计 +7–10 非空行（含 try/catch），实测 `routes.ts` ≤600 非空行（目标 ≤596）；`routes.test.ts` 现有旧字段断言不动，新增 `hasOwn` 断言（其 922/1000 预算内）。
- `shared/contract.ts` 只加类型（§4.3，目标 ≤18 行；shared 2649→≤2667 ≤2712）；不改三个资产常量。
- `rows/runtime.ts` 不动；`freeze` 的 rows 哈希不变。

### 4.3 DTO（判别联合，避免非法组合）

```ts
export type ChangeKind = 'added' | 'removed' | 'modified'
export interface ChangeFocus { old: string; new: string; clipped: boolean }
interface ChangeBase { kind: ChangeKind; oldSection?: string; newSection?: string; focus?: ChangeFocus }
export type HistoryChange = ChangeBase & (
  | { mode: 'markdown'; oldText?: string; newText?: string; oldRender?: string; newRender?: string; html?: true }
  | { mode: 'plain'; reason: 'refs'; oldText?: string; newText?: string }
  | { mode: 'omitted'; reason: 'large' }
)
export interface HistoryMetaChange { field: 'name' | 'description' | 'whenToUse'; old: string; new: string }
export type HistoryChangesData =
  | { status: 'ready'; changes: HistoryChange[]; totalChanges: number; metaChanges: HistoryMetaChange[]; metaOtherChanged: boolean; metaTruncated: boolean; metaUnavailable: boolean; reordered: boolean; truncated: boolean }
  | { status: 'fallback'; reason: 'too-large' | 'parse-failed' | 'missing' | 'error' }
export interface HistoryDiffData { /* existing… */ changes?: HistoryChangesData }
```

- fallback 无空数组伪造；`ready` 时字段齐全；`changes.length`=可见卡片数；`totalChanges`=完整卡片数；`truncated = changes.length < totalChanges`（仅输出上限截断）；不暴露 `id`/`block kind`/`renderable`/`plain` 旧形态。
- `oldSection/newSection`：plain 文本（行内 Markdown 标记去除），单段 ≤120、整路径 ≤240 码点（超出截断加 `…`）。

## 5. 服务端模型（`domain/history-changes/{scan,diff,build}.ts`）

只 import `shared/skilldoc.ts`、`shared/contract.ts`（不 import domain/skills、不 import (root)，无域环）；不 import 平台/IO/DB。`domain` 层文件常数为模块内 `const`（不进 shared/API_LIMITS）。

### 5.1 输入/fallback（不抛异常）

`buildHistoryChanges(oldRaw: string | null, newRaw: string)` 顶层 `try/catch`，任何异常返回 `{status:'fallback',reason:'error'}`。

| 条件 | 结果 |
|---|---|
| `oldRaw === null` | fallback `missing` |
| 任一侧 raw 码点 > 200,000、行数 > 8000、或片段数 > 1000 | fallback `too-large` |
| `readSkillDoc(oldRaw)===null` 或 `readSkillDoc(newRaw)===null`（frontmatter 块无法定位：未闭合/无 frontmatter/纯空白） | fallback `parse-failed` |
| 其余（含 frontmatter-only、`unsafeValues` 触发 `catalogInvalid`、strictFailed/platformStringSplit） | 正常出正文片段 diff；元数据按 §5.4 处理（`metaUnavailable`），**不整份 fallback** |

- `doc.body` 为 LF 规范化正文（`SkillDoc.body`），只用于片段；`doc.header`/`frontmatter`/`metadata` 用于元数据。
- 限额（domain 常量；文档记录）：`maxRawChars=200_000`、`maxLines=8000`、`maxSegments=1000`、`maxChanges=20`、`maxChangeChars=24_000`、`maxRenderableText=6000`、`focusMax=240`、`sectionMax=120/240`、`metaMax=2000`、`contextDefsMax=2000`；输出/长度按 **code points**（`[...text]`，不切代理对；测试 emoji）。

### 5.2 保守自包含片段（不是 Markdown parser；Round 1 H4）

**目标**：切出的每段是连续完整行，在平台 `MarkdownText` 中单独渲染不改变该段自身的 Markdown 语义（不出现半截围栏/错位表格/重复列表编号/错 setext）；粒度允许比语义块粗（一个片段可含标题+列表/表格/引用/多段），**不再承诺“每段=单个语义块”**。

- 输入 `doc.body`，LF；去掉首尾空行；段内保留原始行（**不去行尾空格/制表符**，保留硬换行与代码尾随空格）。
- 状态（仅以下情况跨空行保护）：
  1. **围栏代码**：段首/行首 `^[ \t]{0,3}(`{3,}|~{3,})`；若当前片段为列表（`inList`），允许缩进最多 8 个空格/制表符（list 内围栏）；闭合：同字符、长度 ≥ open、行尾空白；未闭合到 EOF；内部空行不切。
  2. **`$$` 块数学**：行首 `^ {0,3}\$\$` 且本行不以闭合 `$$` 结束（单行 `$$…$$` 不开状态）→ 开启；到下一行去尾空白后以 `$$` 结束；内部空行不切（对齐平台 `parseGfmWithMath` 的 settled 语义；真机种子覆盖）。
  3. **HTML 注释**：`^ {0,3}<!--` 到含 `-->`；**`pre/script/style/textarea`**：`^ {0,3}<(pre|script|style|textarea)(\s|>|$)` 到对应闭合标签（大小写不敏感）；内部空行不切。
- 分段规则（非保护状态）：
  - 空行：若当前段非空，则看下一非空行：
    - 当前段是列表（首非空行匹配 `^ {0,3}([-+*]|\d+[.)])\s+`）且下一行是列表项（同上）或以 ≥2 个空格/制表符缩进 → **并入当前段**（跨空行：松散列表/嵌套列表/list 内代码保持同一段，避免 `1. a\n\n1. b` 重排编号或 `- parent\n\n  - child` 丢嵌套）。
    - 当前段是缩进代码（首行以 ≥4 空格或制表符开头）且下一行仍缩进 ≥4 空格/制表符 → 并入。
    - 其他（含 `> quote` 跨空行）→ 结束当前段；空行丢弃；下一段从下一非空行开始。
  - **ATX 标题行**（`^ {0,3}#{1,6}(?:[ \t]|$)`，非保护状态）→ 先结束当前段，再单独成段（标题后紧跟正文无需空行也切；`## Next | section` 不会被表格段吞掉；list 内 `- ##` 不匹配）。
  - 其余行（含 setext 多行标题、无管道表格体行、lazy blockquote 续行、缩进列表续行、HTML 块、段落）按上述规则留在同一段；不按列表/表格/引用/HTML/定义单独写识别规则。
- 结果：`segments: string[]`，每段是原正文的连续行区间（保留内部空行、行尾空白），段间空行不保留。
- 测试必含：setext 多行标题、表格体行无 `|`、紧凑/松散/嵌套列表、list 内围栏带空行、非 1 开头有序列表、lazy blockquote、`- - -`/`* * *`、HTML 注释/`pre` 跨空行、`$$` 多行公式、围栏未闭合、CRLF（SkillDoc 归一）、BOM（SkillDoc 处理）、引用/脚注定义续行、尾随空格硬换行；对照真实 `MarkdownText` 渲染夹具或真机种子确认。

### 5.3 片段匹配、修饰配对与 `focus`（无 `moved`）

- **精确 key** = 片段原文本（含内部空行与行尾空白；不做空白归一）；块间空行/文末空行不参与（不产生改动）；硬换行/代码尾随空格/列表紧松会改变片段 → 报 modified（结构/空白变化，见文案边界）。
- **纯顺序调整**：若旧/新片段的多重集合完全相同（排序后逐项相等）但序列不同 → `reordered:true`, `changes:[]`, `totalChanges:0`（不猜谁移到哪；提示看 `两版全文`）。
- **LCS**：否则对精确 key 做 LCS（`n,m ≤ 1000`；DP 表 `(n+1)*(m+1)`；回溯确定性：相等即配对；否则 `L[i+1][j] >= L[i][j+1]` 时前进 old，否则前进 new；测试钉住）。锚点之间为 gap。
- **gap 内配对**：
  - 相同精确 key 不会出现在 gap（已被 LCS 或作为重排处理）；剩余 old/new 先按**相似度**配对为 `modified`，其余 `removed`/`added`。
  - 单对（gap 内 old 1 / new 1）→ `modified`（即使相似度低；整段重写按修改呈现）。
  - 其他：相似度 = 字符二元组（去空白后）Dice 系数；阈值 `0.2`；对 gap 做最大权非交叉匹配 DP（可跳过 old=removed、跳过 new=added、配对仅当 sim≥0.2）；确定性 tie-break：配对得分严格大于跳过才配对，否则优先 removed（`skipOld >= skipNew`）。反例 `[alpha,beta] → [beta edited]`：beta↔beta edited 高分配对，alpha removed（不把 alpha→beta edited）。
  - 输出顺序：每个 gap 先 old 顺序 `removed`，再 new 顺序 `modified`/`added`；末尾 gap 同理；锚点（未变）不输出。测试固定期望。
- **`reordered`（混合重排）**：若最终存在“old、new 中均未匹配的完全相同的 key”（内容未改但位置变了），`reordered=true`；这些内容按 `removed`+`added` 如实列出（不标“移动”），摘要附“有内容只是位置有变化”。纯重排走上面的 `reorderedOnly`。标题改名 + 正文微调：标题与新正文各按 `modified`；`modified` 只显示现位置，不写“移到”。
- **`focus`（仅 `modified`；由完整 old/new 片段文本计算）**：
  - 去公共前/后整行；剩余 old/new 行：
    - 各仅 1 行：行内去公共前/后字符，展示差异段前后各 ~24 码点上下文（旧/新分别）；总长 ≤240 码点/侧，超出加 `…`，`clipped:true`。
    - 多行：old/new 改动行各 join `\n`，取前 ≤240 码点（加 `…` 若截断，`clipped:true`）；`focus.old/new` 为原始文本（可含 Markdown 标记/空白；纯文本展示）。
  - 目标：30 项列表改 1 项→只在 focus 出现该项旧/新；表格改 1 格→改动的表格行；代码改 1 行→该行；长段落改 1 句→句子差异片段；带上下文/大小由卡片完整片段兜底。
- **`totalChanges`/截断**：
  - 先得完整 `all` 列表；`totalChanges = all.length`（严格卡片项数）。
  - 逐条构造成 DTO（§5.5 成本）并按序装入：若加入会超 `maxChanges=20` 或 `maxChangeChars=24_000` 且已装入 ≥1 → 停止；`changes`=已装入；`truncated=true`。首条成本上界 ≤ 2×6000 + 2×2000 = 16,000 < 24,000，必有 ≥1 条（除非 all 为空）。
  - `reordered` 纯重排：`changes=[]`，`totalChanges=0`，`truncated=false`，`reordered=true`；混合：按上述正常装入并置 `reordered=true`。

### 5.4 元数据（friendly，含嵌套/其他 header）

- `doc` 存在且 `strictFailed || platformStringSplit.length>0` → `metaUnavailable:true`，`metaChanges=[]`，`metaOtherChanged=false`，`metaTruncated=false`；正文照常（§5.1）。仅 `unsafeValues` 触发 `catalogInvalid` 不置 unavailable。
- 否则：
  - `metaChanges`：按 `name, description, whenToUse` 顺序比较 `frontmatter[field] ?? ''`（codec 已 trim）；只输出变化项；每值截到 2000 码点（超出加 `…`，任一截断 → `metaTruncated:true`；未变化值不截断、不触发）。
  - `metaOtherChanged`（任一）：
    a) 除三字段外的 `frontmatter` 键字符串值不同（含数组/数值/布尔）；
    b) `doc.metadata` 稳定序列化（递归排序 key 的 JSON）不同（含空↔有）；
    c) `doc.header` 去除 `name/description/whenToUse` 三个顶层 key 块（顶层 key `^[A-Za-z0-9_-]+:`，连同其缩进续行/块标量；直到下一顶层 key）后的剩余行规范化（去行尾空格/CR）不同——覆盖 `metadata:`/其他嵌套 mapping/注释/引号/顺序等格式变化；仅友好字段变化不误报 other。
  - 不返回其他键值/YAML；界面只说“其他设置也有更新”；原文可看。
- 仅定义变化/仅其他设置/仅空白等语义由 §5.6 摘要区分，不用 `noBody` 含糊兜底。

### 5.5 每片段渲染模式、引用上下文与成本（Round 1 H7/H6）

- **纯定义片段**（段内每个非空行都是引用/脚注定义或缩进续行，且至少一条定义）→ `mode:'plain', reason:'refs'`，保留 old/new 文本，`focus`（modified 时）照算；客户端 `<pre>` 显示并提示“这一项带有引用或脚注，这里按原样显示”；不再当 `noBody`。
- 其他片段：
  - 从**该版本整篇 body**（跳过围栏）收集定义：link refs `^ {0,3}\[(?!\^)([^\]]+)\]:`（key 规范化为 trim/折叠空白/小写）与 footnotes `^ {0,3}\[\^([^\]]+)\]:`，各含紧随的缩进续行；形成 `linkDefs`/`footnoteDefs`。
  - 对片段文本先去围栏代码、再去行内代码 span（反引号）得 `probeText`；代码/行内代码中的 `dp[i][j]`/`[^1]`/`[a][b]` **不触发**引用/HTML 检测，代码围栏保持 `mode:'markdown'`、正常高亮。
  - `probeText` 含 `[` 且版本存在 linkDefs → 把片段内未包含的 linkDefs 追加到渲染文本（定义不可见；shortcut `[text]`/`![alt]`/collapsed/引用式链接均可解析；普通 `[x](url)` 不受影响）。
  - `probeText` 中 `[^id]` → 追加该版本中匹配且片段内未包含的 footnote 定义（脚注区在该卡片内渲染）。
  - 附加定义总长 ≤2000 码点/侧；超出或需要但无法构造 → 该片段 `mode:'plain', reason:'refs'`（保留原文本；提示同上）。无定义引用的 footnote 不追加（与整篇一样显示裸标记）。
  - 需要附加时给 `oldRender`/`newRender`（= 原片段 + `\n\n` + 定义文本）；否则客户端用 `oldText/newText`。`oldText/newText` 始终保留原片段（focus/哈希/预算）。
  - `probeText` 含 HTML 标签/注释（`/<[a-zA-Z!/][^>]*>/`）→ `html:true`（客户端提示“这里含 HTML 标签，按原样显示”；平台字面显示）。
- **模式与成本**（`oldText/newText` 为各侧原片段；`oldRender/newRender` 为需附加时的渲染文本）：
  - 任一侧原片段 > `maxRenderableText=6000` 码点 → `mode:'omitted', reason:'large'`，**不传文本**（focus 仍由完整文本计算）；成本 0。
  - 否则按是否纯定义/引用上下文失败 → `plain` 或 `markdown`；成本 = 保留到卡片的渲染文本长度（`oldRender ?? oldText` + `newRender ?? newText`，无该侧为 0；`plain` 也计入；`omitted` 不计）。超 24k 预算按 §5.3 截断。
- 真实性：`large` 卡片文案只说“这一项较长，这里没有展开；原文和两版全文也可能只显示前一部分。”；全文/对照/原文描述统一为“前一部分”（各上限 20k 字素/40 行/20k 字符），不再称“完整阅读入口”。

### 5.6 摘要状态机（客户端纯函数，服务端只给事实）

输入 ready data；按顺序输出：
1. 正文：`totalChanges>0`：未截断 → `正文共 {n} 项变化` + 各非零计数 `新增 {a} 项`/`修改 {m} 项`/`删除 {r} 项`；截断 → `正文共 {total} 项变化，当前显示前 {shown} 项；其余请看原文（原文较长时也只显示前一部分）`（不再列可见子计数）。
2. `metaChanges.length>0`：正文有改动 → `技能信息已更新`；正文无改动且无 `metaOtherChanged` 且无 unavailable/truncated → `只更新了技能信息`（否则用 `技能信息已更新`）。
3. `metaOtherChanged` → `其他设置也有更新`（若只有它且无正文/无友好 meta/无 unavailable → `其他设置也有更新，原文可查看`）。
4. `metaUnavailable` → `技能信息这里未显示，可到原文查看`。
5. `metaTruncated` → `技能信息较长，只显示前一部分，可到原文查看`。
6. `reordered`：纯重排（changes=[]）→ `这一版只调整了内容顺序，文字没有改；顺序请看两版全文。`；混合且有正文 → 附 `有内容只是位置有变化`。
7. 全部为空（正文 0、无 meta、无 other、无 unavailable、reordered false）→ `正文没有可见变化（可能只改了空行、换行或开头其他信息）；逐行差异请看原文`。
- 组件顺序：摘要（scroll 外）→（fallback 时提示 + `重试`）→ 卡片滚动区（元数据卡在前，正文卡在后）。
- `hunks.length===0` 时不出 tabs/不走摘要：首版空正文 → 现有 `reader.noBody`；正常版本 → 现有“这两个版本的正文没有差异。”。

## 6. 客户端 UI

### 6.1 模式解析与默认

- 新纯模块 `client/ui/markdown/changes.ts`（无 React/平台运行时）：
  - `resolveDiffModes(d: {against:number|null; hunks: readonly unknown[]; changes?: HistoryChangesData})`：
    - `hunks.length===0` → `{available:[], default:null}`（无 tabs；首版空显示 noBody，正常版显示无差异）。
    - 首版（`against===null` 且有 hunk）→ `{available:['new','source'], default:'new'}`。
    - 正常：`changes?.status==='ready'` → `{available:['changes','compare','source'], default:'changes'}`；否则 `{available:['compare','source'], default: reason==='too-large' ? 'compare' : 'source'}`。
  - `summarizeChanges(data)`：§5.6 的结构化 parts（`total/partial/counts/meta/onlyMeta/other/onlyOther/metaUnavailable/metaTruncated/reordered/reorderedOnly/noBody`）；组件按 `t` 渲染；flat 测试枚举组合。
- `VersionDiff`：`const [chosen,setChosen]=useState<DiffMode|null>(null)`；`effective = modes.available.includes(chosen) ? chosen : modes.default`；不写 effect/store；hooks 全在早返回前（`useT`/`useState`/`useRef`/`useEffect`/`useQuery`）。切换技能/版本/关闭随子树重置（现有行为）；`diff.retry()`（`refresh()` 强制重载）用于 fallback 重试。
- `VersionDiff` 打开时 `rootRef.scrollIntoView({block:'nearest'})`（`useEffect(...,[])`）：打开后工具条/摘要在视口内；内滚时工具条与摘要在滚动区外可见（不再声称外层滚动时“始终”可见）。
- `SkillHistory`：记录触发 diff/正文按钮的 `lastTrigger`（ref）；监听 `open` 从非空→null 时 `lastTrigger.current?.focus()`；三个触发按钮点击时记录；不破坏其它行操作。
- 工具条：`ReadingToggle`（真实按钮 `aria-pressed`）+ `收起比较`。tabs：
  - 正常 ready：`改动预览 | 两版全文 | 原文`；
  - 正常 fallback/缺 `changes`：`两版全文 | 原文`（默认按 reason；通用提示；带 `重试`）；
  - 首版：`整篇新增 | 原文`（默认 `整篇新增`；无 `两版全文`）。
  - `reader.compare` 值改 **`两版全文`**（键不变）；`reader.changes` 新增；`reader.newOnly` 新增。
- 顶部行：`changes` → 摘要（无 raw `+a/−r`）；首版 `new` → 不显示 `firstVersionStat` raw 统计（`PreviewSingle` 说明已含“整版新增”）；首版 `source`/正常 `compare`/`source`/fallback → 现有 raw 统计；fallback 另加提示（§6.3）。`原文`/两版全文的既有统计、截断提示保留。
- 请求：正常 changes = 1 次 `history.diff`（带 `includeChanges`）+ 0 `history.body`；切 `两版全文` 才 +2 `history.body`；切回 changes 0 新增；切 `原文` 0；首版 `整篇新增` = 1 diff + 1 `history.body`；首版 `原文` = 1 diff + 0 body；fallback `too-large` 默认 compare = 1 diff + 2 body；fallback 默认 source = 1 diff + 0 body。

### 6.2 `改动预览` 组件（新 `SkillDetailChanges.tsx` + `PreviewChanges`）

- `ChangeSummary`（scroll 外，`role="status"` 可省；普通文本 + 文本标签）：按 §5.6 渲染 parts；`truncated` 用 `totalPartial`；`metaOther` 等纯文本；无 raw `+−`、无技术词。
- `PreviewChanges`：`<div className="evo-changes-scroll" role="region" aria-label={t('reader.changes')} tabIndex={0}>`（`max-height:min(70vh,720px); overflow-y:auto`；不套第二层滚动；工具条/摘要在外）。
  - 元数据卡（`metaChanges`）：字段标签 `名称/技能简介/适用场景`（`t('changes.field.'+field)`，动态键枚举测试）；`原来` 旧值、`现在` 新值（纯文本 `pre-wrap`，无删除线；空值 `未填写`）；每字段一个 card/row；仅变化字段输出。
  - 正文卡（`changes` 顺序）：`<article className="evo-change-card">`
    - 头：`<span className="evo-change-tag">` 文本 `新增/修改/删除`（使用强调/警示 token 文本+弱底；不靠颜色单独传意）；`位置：{newSection ?? oldSection ?? 开头}`（`changes.place`/`changes.start`；modified 只用 newSection；removed 用 oldSection；added 用 newSection；heading 片段 section 为父路径；同节标题改名后正文 modified 显示新位置，不写“从…移到…”）。
    - `modified` 且有 `focus`：`.evo-change-focus` 行：`改动处` + 两行/两列 `原来：{focus.old}` / `现在：{focus.new}`（纯文本 `pre-wrap`；≤240 码点/侧；原始 Markdown 标记可保留，不渲染；不要求等于完整块）；`clipped` 时文案已含 `…`。
    - 正文：
      - `mode:'markdown'`：`html:true` 时先显示小提示 `这里含 HTML 标签，按原样显示`；`原来`/`现在` 按 kind 输出（removed 仅原来；added 仅现在；modified 两段上下，原来在上/现在在下）；每侧 `.evo-change-old`/`.evo-change-new`（左 2px 边线 `--evo-danger-line`/`--evo-accent-line` + `.evo-change-side` 文本标签 `原来/现在`）；每侧 `MarkdownDocument`（`text = oldRender ?? oldText` / `newRender ?? newText`；相同 `labels` useMemo；独立 ErrorBoundary/fallback 沿用 `reader.renderFallback`）；`min-width:0`、`overflow-wrap:anywhere`。
      - `mode:'plain'`：`原来`/`现在` 的 `<pre className="evo-codeblock">` 原文文本（有 focus 则先显示）；提示 `这一项带有引用或脚注，这里按原样显示`。
      - `mode:'omitted'`：不显示旧/新全文；有 focus 则显示 `改动处`；提示 `这一项较长，这里没有展开；原文和两版全文也可能只显示前一部分。`
- 不做未改动内容、不做折叠/并排、不做词级高亮、不做章节短目录（后续）；`两版全文` 是完整阅读/顺序核对入口（受现有 20k 字素上限，文案如实）。

### 6.3 fallback 与重试

- `changes.status==='fallback'` 或缺 `changes`（正常版本）：无 `改动预览` tab；tabs `两版全文 | 原文`；默认：`reason==='too-large'` → `compare`，否则（`parse-failed`/`missing`/`error`/缺省）→ `source`。
- 提示：`too-large` → `changes.fallbackLarge`（“这份差异较大，改动预览暂不可用；已显示两版全文（长文只显示前一部分）。”）；其他 → `changes.fallback`（“这份差异暂时无法生成改动预览，已显示逐行差异。”）；旁边 `重试`（复用 `common.retry`，`onClick={() => diff.retry()}`）。缺 `changes` 用通用 `fallback`。
- 首版无 `changes`，不显示 fallback 提示。

### 6.4 文案（新 8 语 `i18n/catalog/changes.ts`，合并进 `CATALOG`；`reading.ts` 仅改 `reader.compare` 的值为“两版全文”/对应译文，其余原样；`target.ts`/`pages.ts` 原样）

- `reader.changes` 改动预览；`reader.newOnly` 整篇新增；`reader.compare` 值改 两版全文（键不变）。
- `changes.total` 正文共 {n} 项变化；`changes.totalPartial` 正文共 {n} 项变化，当前显示前 {shown} 项；其余请看原文（原文较长时也只显示前一部分）；`changes.added`/`modified`/`removed` = 新增 {n} 项/修改 {n} 项/删除 {n} 项；
- `changes.meta` 技能信息已更新；`changes.onlyMeta` 只更新了技能信息；`changes.otherSettings` 其他设置也有更新；`changes.onlyOtherSettings` 其他设置也有更新，原文可查看；`changes.metaUnavailable` 技能信息这里未显示，可到原文查看；`changes.metaTruncated` 技能信息较长，只显示前一部分，可到原文查看；`changes.noBody` 正文没有可见变化（可能只改了空行、换行或开头其他信息）；逐行差异请看原文；
- `changes.reorderedOnly` 这一版只调整了内容顺序，文字没有改；顺序请看两版全文。；`changes.reorderedNote` 有内容只是位置有变化；
- `changes.fallback` 这份差异暂时无法生成改动预览，已显示逐行差异。；`changes.fallbackLarge` 这份差异较大，改动预览暂不可用；已显示两版全文（长文只显示前一部分）。
- `changes.before` 原来；`changes.after` 现在；`changes.place` 位置：{path}；`changes.start` 开头；`changes.focus` 改动处；`changes.plainRefs` 这一项带有引用或脚注，这里按原样显示；`changes.large` 这一项较长，这里没有展开；原文和两版全文也可能只显示前一部分。；`changes.htmlNote` 这里含 HTML 标签，按原样显示；`changes.notSet` 未填写；`changes.field.name/description/whenToUse` 名称/技能简介/适用场景。
- 约 25 个 key（无块类型/移动/from→to 键）；8 语非空、占位符一致、非 ja/zh 无汉字；英文等用标签式计数避开复数（`Added: {n}`、`Modified: {n}`、`Removed: {n}`）；标签尽量短（tabs ≤ 合理长度）；`changes.test.ts` 枚举动态键（3 field + 全部摘要组合）做 8 语检查，并做简单长度上限断言；母语审校未做列未验证。

## 7. 代码结构、预算与 DCR

### 7.1 文件

- 新增（domain，不冻结）：
  - `packages/evolution/src/domain/history-changes/scan.ts`：保守片段器、定义收集、去代码/HTML 探测、focus 辅助、code-point 截断；只 import shared/本地。
  - `packages/evolution/src/domain/history-changes/diff.ts`：LCS、gap 相似度配对、reorder 检测、输出顺序；只 import 本地。
  - `packages/evolution/src/domain/history-changes/build.ts`：`buildHistoryChanges` 编排/元数据/渲染上下文/限额/fallback/try-catch；import `shared/skilldoc.ts`、`shared/contract.ts`、scan/diff。全部函数 <80 行、每文件 <600 非空行；测试见 §7.3。
- 修改（服务端）：
  - `shared/contract.ts`：DTO 类型 + `HistoryDiffData.changes?`（≤18 行，不动资产常量）。
  - `platform/routes.ts`：`HistoryPort.changePreview?`（1 行）、`queryHistoryDiff` 可选调用 + try/catch（+7–10 行；实测 ≤600 非空行）；导入类型并入现有 import 行。
  - `domain/history.ts`：`HistoryService.changePreview` 委托（+3–4 行；≤600）。
  - `rows/runtime.ts` **不改**。
- 修改（客户端，冻结，DCR 重基线）：
  - `client/core/api.ts`：`history.diff` params + `includeChanges?: boolean`（1 行）。
  - `client/core/queries.ts`：`q.skillDiff` key 加 `:c`，load 硬编码 `includeChanges: true`。
  - `client/ui/markdown/reading.ts`：移除过时 diff 常量/类型（body 分类器原样）；`tests/client/reading.test.ts` 同步更新（不再断言旧默认）。
  - `client/workbench/pages/SkillDetail.tsx`：`VersionDiff` 模式/默认/摘要/fallback/重试/scrollIntoView/`PreviewChanges`/`PreviewSingle`；`SkillHistory` 焦点回位；`VersionBody` 不变。
  - `client/workbench/pages/SkillDetailReading.tsx`：导出 `PreviewSingle`、加 `regionLabel`；`PreviewPair`/`ScrollRegion` label 化；`PreviewDiff` 仅正常版本（或保留兼容）；原有 `BodyReader`/`PreviewPair`/`same-*` 行为不变。
  - `client/workbench/pages/SkillDetailChanges.tsx`：`ChangeSummary`/`PreviewChanges`/`ChangeCard`/`MetaCard`/`FocusRow`（组件函数 <80 行；可拆）。
  - `client/ui/markdown/changes.ts`：`resolveDiffModes`/`summarizeChanges`/类型（纯；只 import type shared）。
  - `client/styles/extra.css.ts`：`.evo-changes-scroll`、`.evo-change-*`、`.evo-change-focus`、`.evo-change-side`、`.evo-change-meta`、`.evo-change-plain`；只用 `--evo-*` token，无 raw hex/`!important`/transition；明暗/对比度满足 design-contrast。
  - `client/i18n/catalog/changes.ts`（新，8 语）+ `client/i18n/index.ts`（合并）；`reader.compare` 值改“两版全文”（`reading.ts` catalog 改这一项值；键不变）。
- 不修改：`API_LIMITS`/`API_ROUTES`/`API_ERROR_CODES`、`history.diff` 旧字段/算法、`bodyViewOf`、`history.body`、写路径/DB、`rows/runtime.ts`、G05/G02、`MarkdownDocument.tsx`（复用）、发布锁/expiry/gen-registry。

### 7.2 预算/DCR

- 目标：shared ≤2667/2712；platform ≤~592/600（`routes.ts` ≤600）；rows 1492/1500 不变；domain ≤~18800/30000；client ≤~8200/10000；total ≤~46500/50000；`ge80` 不增（28/30）；新 spec 各自 <1000 行且 `routes.test.ts` <1000；scripts 不增文件。实施后用 `verify-budget` 实测，超限先重构/拆文件，**不改限额**。
- 冻结重基线：`DCR-CHANGES-01`（lab 一次性脚本、不入库、不占 scripts 29/30）：更新 `shared/contract.ts`（contracts）、`platform/routes.ts`（platform）、`client/core/api.ts`/`queries.ts`/`SkillDetail.tsx`/`SkillDetailReading.tsx`/`ui/markdown/reading.ts`/`styles/extra.css.ts`/`i18n/index.ts`/`i18n/catalog/reading.ts`（ui-i18n）哈希；新增 `SkillDetailChanges.tsx`、`ui/markdown/changes.ts`、`i18n/catalog/changes.ts` 入 ui-i18n；`rows/runtime.ts` 不变；`domain/history.ts`/新 domain 不在账本；`allowedPaths={dcr:'DCR-CHANGES-01',paths:[]}`；`scope.version=0.76.0`；`check-freeze` + `check-assets`（常量未动）绿。
- G01–G07（overlay + live platform + TS）：G05 仍 12 live checks；G06 仍 259/95/0（无新 op/路由）；G07 25/25；G03/G04 不动；新 DTO 类型在 shared 不触发生成物；overlay `tsc -b`/build-client 保持 external `/client`、无新依赖。

### 7.3 测试

- `tests/domain/history-changes-scan.test.ts`：片段反例（setext 多行、表格无管道体行、紧凑/松散/嵌套列表、list 内围栏带空行、非 1 开头有序列表、lazy blockquote、`- - -`、HTML 注释/`pre`、`$$` 多行、未闭合 fence、定义续行、硬换行/尾随空格、CRLF/BOM）；定义收集/去代码/HTML 探测/focus 截断（emoji 码点）。
- `tests/domain/history-changes-diff.test.ts`：LCS 确定性、纯重排、混合重排、gap 相似度反例（`[alpha,beta]→[beta edited]`）、单对整段重写、拆并段、同 kind 不同内容、输出顺序、`reordered`、空/同文、20 项截断/字符预算、refs 计入预算。
- `tests/domain/history-changes-build.test.ts`：`buildHistoryChanges` 全链路：ready/fallback 各 reason、payload 判别联合、`metaChanges`/`metaOtherChanged`（metadata mapping、`user-invocable:false`、`version:1.0`、仅友好字段不误报）、`metaUnavailable`（strictFailed/platformStringSplit）、`metaTruncated`、unresolved/上下文定义、shortcut/footnote、纯定义 plain、large focus/omit、html 标志、大块在 20k 后（raw full 可算）、unclosed/whitespace fallback、builder 不抛（异常/怪异输入）、code point 边界、`totalChanges` 与截断自洽。
- `tests/platform/routes.test.ts`（现有，+≤~35 行）：无 `includeChanges` 时 `Object.hasOwn(diff,'changes')===false` 且旧字段不变；`includeChanges:true` 走真实 `boot()`/builder：ready、首版无 changes、`includeChanges:false` 无、非布尔 BAD_REQUEST、fallback missing/parse-failed（用构造版本或 stub port）；另加新 spec 或 `runQueryOp` minimal deps 测 port 缺省/抛错 → 200 + raw 字段 + fallback error。
- `tests/client/changes.test.ts`（flat 纯）：`resolveDiffModes` 全部状态（hunks 0、首版/正常、ready/fallback too-large/parse-failed/missing/error/缺字段、首版空）；`summarizeChanges` 组合枚举（正文×meta×other×metaUnavailable×metaTruncated×truncated×reordered×onlyOther×noBody）；动态 i18n 键（3 field + 全部摘要 key + reader.changes/newOnly/compare）8 语非空/占位符/非 ja·zh 无汉字/标签长度；`reading.test.ts` 更新。
- 新 client 组件用真机验收覆盖（无 jsdom 依赖）；i18n.test 静态扫描之外的动态键由 `changes.test.ts` 覆盖。

## 8. 真实宿主验收（隔离 rc.4 + Chrome，克隆 3080 home；不碰 3080）

- 种子（Vault/TxPlan 原生写入；保留现有 reading-* 技能）：
  - `changes-edit`：v1→v2 修改段落 + 新增/修改代码块 + 删除段落 + 新增一节；
  - `changes-long-items`：30 项紧凑列表改 1 项、5 列表格改 1 格、长代码块改 1 行、长段落改 1 句（分版本/技能覆盖高 3）；
  - `changes-meta`：仅 description/whenToUse；仅 `allowed-tools`/其他 header；`metadata.hermes.tags` 嵌套变化；description+other 同时改；
  - `changes-unsafe`：`user-invocable: false` + `version: 1.0`（仅 unsafeValues）→ 正常改动预览；`strictFailed`（引号/冒号 YAML）→ 正文改动预览 + `metaUnavailable`；
  - `changes-refs`：段落带 `[文档][ref]`、`[guide]` shortcut、`[^1]` 且定义在片段外 → 正常渲染（非 plain）；代码块 `dp[i][j]`/行内 `` `[^1]` `` → 代码高亮、非 plain；仅引用定义变化 → plain 卡 + focus；
  - `changes-ref-error` / `changes-reorder`：纯重排（两节互换）→ reorderOnly 无卡；混合重排 + 编辑 → reorderNote + 增删卡；标题改名 + 正文微调 → modified 只显新位置；
  - `changes-large`：单个 >6000 码点片段（含代码/段落）修改 → focus + large 文案；大块位于 20k 字素之后 → focus 可见、原文/全文只到上限的提示准确；
  - `changes-huge`：>1000 片段（如 1100 短段）→ fallback too-large、默认 `两版全文` + 提示 + 重试；
  - `changes-many`：>20 处修改 → `正文共 25 项变化，当前显示前 20 项…` + 20 卡；
  - 现有 `reading-demo`：metadata-only（description）、frontmatter-only/malformed 混排（malformed → fallback 原文）、long A/B（420 段 <1000，应正常出改动预览：最后标记段 focus + meta；不再因 400 阈值 fallback）、whitespace 邻接版本 fallback；`reading-insert` 纯新增（首版/正常）；`reading-long` 主阅读；`reading-edge` frontmatter-only。
- 真机断言：
  - 正常版本默认 `改动预览`、tabs `改动预览 | 两版全文 | 原文`；首版默认 `整篇新增`、tabs `整篇新增 | 原文`、无 `整篇对照`、无 raw `+a/−r` 统计、首版默认请求 1 diff + 1 body；`两版全文`/`原文` 回归（滚动/缓存/截断/同文/首版）；`查看整篇新增` 入口/`aria-expanded`。
  - 摘要全部组合与卡片一致（`项`数=卡片数；截断 `totalPartial`；`onlyMeta`/`onlyOther`/`metaUnavailable`/`metaTruncated`/`reordered`/`noBody` 不矛盾）；无 raw YAML；无技术词；无块类型标签；`原来/现在`/`改动处`/`位置` 正确。
  - focus：30 项列表改 1 项只摘该行旧/新；表格改 1 格/代码改 1 行/长段落改 1 句可一眼看出；完整旧/新块在下方仍保持 Markdown；大块 focus + 准确提示。
  - 引用：普通 refs/footnote/shortcut 带定义上下文渲染为链接/脚注（不显 `[x][ref]` 原文）；代码 `dp[i][j]`/`` `[^1]` `` 高亮不降级；仅定义变化 plain + focus；`HTML` 提示；定义/脚注错误不崩。
  - 重排/改名：纯重排只提示无假卡；混合重排提示+增删；标题改名 + 正文修改只显新位置，不出现“移到”；无 `moved` 假方向。
  - fallback：malformed/whitespace/缺 port 等默认原文 + 通用提示 + 重试（重试可触发重新请求）；too-large 默认两版全文 + `fallbackLarge`；两版全文/原文仍可用；无空改动预览/无假无差异。
  - 请求：changes 默认 1 diff + 0 body；compare 才 +2 body；切回 changes 0 新增；首版 new 1 diff + 1 body；首版 source 1 diff + 0 body；fallback too-large 默认 compare 1 diff + 2 body；`diff.retry` 再发 1 diff；无无效 `v:0`；查询 key 带 `:c`。
  - 视图：1440 默认截图（edit/focus/refs/large/many/reorder/meta/first）；800×900 必测（tabs 不溢出、卡片单列、内滚、工具条可见）；390 smoke 非阻断；暗色与 16px 必须覆盖新摘要/卡片/refs/large/plain/focus/工具条；键盘 Tab/Shift+Tab/PageDown、关闭后焦点回触发按钮；打开时 `scrollIntoView` 使工具条在视口；20 卡/24k 字符渲染 longtask 记录（目标 <1s 无阻塞；实测记录）；console/runtime error 0。
  - 回归：主正文预览/原文、历史正文预览/原文、same-static/same-partial、首版说明/截断提示、整篇对照旧行为（改名后 tab 文案）按新默认更新验收（不要求旧 30 项原样全绿）；旧 30 项里 `firstSource/firstCompare` 等按新行为改写。
- 32xx 测试宿主验收后停；3080 不重启/不改；证据脱敏入 `audits/skill-changes-preview/evidence/`（截图/结果/脚本；不含 token/host.log）。

## 9. DCR、文档、发布与回滚

- `DCR-CHANGES-01`：可选 `history.diff` 扩展（请求 `includeChanges`、响应 `changes`、DTO 判别联合）、`HistoryPort.changePreview?`/`HistoryService` 委托、冻结重基线清单（§7.2）；说明旧请求/旧响应零变化、无新 op/路由/依赖、不发布 0.77.0（版本锁/expiry/gen-registry/tag 不动）；`allowedPaths` 指向 DCR。
- 文档：`docs/features.md`（默认改动预览、两版全文/原文、原来/现在、改动处、引用上下文、元数据友好字段/其他设置、限额/fallback/截断、非目标/已知限制、未发布状态）；`packages/evolution/README.md`；`audits/skill-changes-preview/IMPLEMENTATION-AND-ACCEPTANCE.md`。
- 发布：仍不发布 0.77.0；G08–G12/fresh/3080 升级留待后续批准；3080 仍运行旧 0.76.0；v3.1 亦未发布（统一口径“已实现并隔离验收”，不称已上线）。
- 回滚：服务端 `changes` 可选字段向后兼容、可保留；客户端把 `resolveDiffModes` 默认改回 `source`/隐藏 `changes`（或移除 `PreviewChanges` 挂载）即回到 v3.1 阅读（首版可回 source）；无数据迁移；不新增用户开关。实现期先在隔离宿主跑语义反例；默认切换只在 §8 全部通过后生效。
- 阶段：**Phase A 服务端**（DTO、domain 三文件、HistoryService 委托、routes、domain/route 测试、G01/G02/G03/G06/G07、overlay build）→ **Phase B 客户端**（api/queries/reading/changes.ts/PreviewChanges/SkillDetail/Reading/i18n/styles/测试/flat/overlay build、`DCR-CHANGES-01` 重基线）→ **Phase C 真机/门禁/文档/证据**（隔离 seed 全部场景、800/16px/暗色/键盘/性能、请求计数、全量测试、G01–G07、freeze、文档、证据；不发布）。

## 10. 验收清单（实现后逐条判）

- [ ] DTO/兼容：无 `includeChanges` 响应无 `changes` 键且旧字段完全不变；`includeChanges:false` 同；首版无 `changes`；非布尔 BAD_REQUEST；缺 port/抛错 → 200 + raw + fallback error；lab 真机旧/新客户端兼容；`api.ts` 类型与 `q` key `:c`/硬编码 true；`routes.ts` ≤600 非空行、rows 0 改动。
- [ ] 片段器：§5.2 全部反例（setext 多行、无管道表格体行、紧凑/松散/嵌套列表、list 内围栏带空行、非 1 开头有序列表、lazy blockquote、`- - -`、HTML 注释/pre、`$$`、未闭合 fence、定义续行、硬换行/尾随空格）保持渲染语义；有真实 `MarkdownText`/真机确认；不再声称“单语义块”。
- [ ] 差异语义：无 `moved`/无 from→to；纯重排 → reorderOnly 无卡；混合重排 → reorderNote + 增删；标题改名+正文修改 → 只显新位置；gap 相似度反例 `[alpha,beta]→[beta edited]` → removed alpha + modified beta；单对整段重写 → modified；30 项列表/表格/代码/长段落 focus 可定位；`focus` 240 码点/裁剪标记正确；LCS 确定性/输出顺序有测试。
- [ ] 引用/渲染：普通 `[text][ref]`/`[guide]` shortcut/`![alt]`/`[^1]` 定义在片段外 → 正常渲染（非 plain、不丢链接）；代码 `dp[i][j]`/行内 `` `[^1]` ``/围栏内标记不误伤；仅定义变化 → plain 卡 + focus（不当 noBody）；定义上下文 >2000 码点 → plain；HTML 提示；large 不传文本、focus 仍出、文案准确；`large` 在 20k 后可见 focus + 提示。
- [ ] 元数据：description/whenToUse/name 友好字段；仅友好 → onlyMeta；友好+other → meta+otherSettings；仅 other（allowed-tools/metadata mapping）→ onlyOtherSettings；`metadata.hermes.tags`、`version:1.0`、`user-invocable:false` 单测/真机；仅友好字段变化不误报 other；`metaUnavailable`（strictFailed/platformStringSplit）不误报 other、正文仍出；meta 截断只在实际输出变化值；不显示 YAML；原文可看。
- [ ] 摘要/文案：状态机全组合测试；`项`=卡片数；截断 totalPartial 不说全部；raw 相同走“这两个版本的正文没有差异”；raw 仅空行/其他信息差异 → noBody 文案准确；首版 new 无 raw 统计；8 语非空/占位符/无汉字/动态键/长度；无技术词；“两版全文”“原来/现在”“改动处”“位置/开头”正确；无 `原文差异` 误称。
- [ ] fallback：too-large（>1000 段或 >200k 行）默认两版全文 + fallbackLarge + 重试；parse-failed（未闭合/无 frontmatter/纯空白）默认原文 + 通用 fallback；missing/error 同；缺 changes 同；重试触发重新请求；两版全文/原文可用；无空改动预览。
- [ ] 首版/模式：正常 ready 默认 changes/顺序 3 tab；首版默认 new/2 tab/无对照/无 raw stat；hunks 0 无 tabs（首版 noBody、正常无差异句）；`PreviewSingle` label newOnly；滚动区域 label 随模式；打开 scrollIntoView、关闭焦点回触发按钮；键盘/800/16；`两版全文`/`原文` 既有行为与缓存不回归（旧验收按新默认更新）。
- [ ] 请求/性能：正常 changes 1 diff + 0 body；compare +2 body；切回 0；首版 new 1 diff+1 body；source 1 diff+0；fallback too-large compare；retry 1 diff；20 卡/24k longtask 记录；无 console error。
- [ ] 门禁/冻结/文档/发布：overlay tsc/build/tests（新 spec 全绿、旧测试按新默认更新）、G01–G07（G05 12、G06 259/95/0、G07 25/25）、`routes.ts`≤600、shared/platform/rows/domain/client/total/ge80/tests 预算实测、freeze 重基线 `DCR-CHANGES-01`、check-assets、真实宿主证据、文档、DCR/IMPLEMENTATION、无 token；不发布 0.77.0（版本锁/expiry/gen-registry/tag 不动）；3080 未动；3127 停后释放。

## 11. 已知限制/未验证/待评审重点

- **不做词级/行内高亮**：focus 是纯文本摘录（可能含 Markdown 标记、原始空白），完整旧/新片段才排版；“整段重写”可能按 modified 或 removed+added（相似度阈值 0.2），不承诺与作者编辑操作一一对应。
- **不做 `moved`/章节移动概览**：纯重排只提示；混合重排按增删+reorderNote；章节级移动概览/可点击章节目录为后续项。
- **保守片段可能较粗**：如标题+段落、表格体行、setext 标题整体为片段；一个片段被改时旧/新旧/新整段展示 + focus；不做精确 AST 块。`$$`/HTML 注释/`pre`/list 内围栏保护为启发式，需真机夹具验证；平台 math/HTML 边缘仍可能比完整 doc 略不同，属已知边界。
- **空白语义**：片段间空行/文末空行不计改动；行尾硬换行/代码尾随空格/列表紧松变化算 modified（focus 可能只显示空白差异，肉眼弱）；`noBody` 仅表示“片段文本完全相同”，不判断排版影响。
- **`large`/长文**：>6000 码点片段不展开全文（仅 focus）；`history.body`/两版全文/原文均各有 20k/40 行上限，界面无法看到完整超长版本；`changes` 计算用完整 raw（≤200k/8000 行/1000 片段），超限 fallback；未量化真实技能库超限/unsafe/refs 比例。
- **渲染**：脚注定义追加到卡片末尾，同一脚注在多个卡片/多版本中出现时仍可能重复 `id`（平台已知）；普通引用/脚注追加定义总长 ≤2000 码点，超出退 plain；快捷键/图片引用按解析；HTML 字面显示；卡片内标题 h1/h2 层级与平台一致；外链图片自动加载；相对链接不加载；暗色/对比度沿用平台；卡片内代码字号 11px 平台默认。
- **其他语言**：8 语非空/占位符/无汉字/长度/动态键已测；母语审校与真实 800/16px 各语言 UI 截图未做（未验证；不声称）。
- **性能**：最多 20 张卡片、每卡最多 2×`MarkdownText`（含 Shiki/KaTeX），可能 40 个渲染实例；需真机 longtask/内存记录；目标不阻塞 >1s，若超限需降卡片数/预算并回到评审。
- **旧宿主/缺 changes**：`q` key `:c` 隔离；缺字段按 fallback + 重试；旧宿主无 `includeChanges` 时不会返回 changes，重试仍可能 fallback；跨版本 skew 真机未验证；无用户开关/无持久缓存。
- **发布状态**：v3.1 与本改动均未发布 0.77.0；3080 仍旧 0.76.0；G08–G12/fresh registry/升级/回滚真机不在本轮“通过”范围；产品说“彻底完成”仍需后续发布路径 B（root+3 包、RELEASE/FAMILY、expiry 续期、gen-registry、ledger 0.77.0、CI/fresh/3080；npm 指纹批准）。
- **待 Round 2 评审重点**：A′ 保守片段是否真正解决块语义；“按版本定义上下文追加”是否安全/够简单（shortcut/脚注/重复 id/性能）；无 `moved` + `reordered` + 相似度配对 + focus 是否满足产品高 3；摘要/`项`/fallback 分流/首版默认是否自洽；预算（routes ≤600、shared DTO 行数、domain/ge80/测试拆分）是否现实；`catalogInvalid`/`metaUnavailable`/`metaOtherChanged` 规则是否准确；旧 30 项验收更新/真机种子是否足够；是否仍有未覆盖的反例。

## 12. 变更记录

- v1（2026-12-23）：初稿；Round 1 三透镜均 `adopt with changes`（见 `REVIEW-ROUND-1.md`）。
- v2（2026-12-23）：按 Round 1 修订：`HistoryService` 委托/rows 0 改动/routes 单文件约束；`shared/skilldoc.ts` 导入避域环；`api.ts`/key `:c`；保守自包含片段替代九规则；删除 `moved`、增 `reordered`；`focus` 改动处；引用定义上下文；元数据 metadata/header/metaUnavailable/parse-failed 收窄；DTO 判别联合；fallback 分流/重试；文案/术语/首版默认/可达性/请求计数/预算/验收全量更新。待 Round 2 独立评审。
