# 版本差异「改动预览」— 块级改动渲染设计方案

- 版本：**v3**（v1 → v2 按 Round 1；v2 → v3 按 Round 2 三透镜评审修订；见 `REVIEW-ROUND-1.md`、`REVIEW-ROUND-2.md`）
- 日期：2026-12-23
- 基线：`evolution-1.0` @ `e90dc4f81`（源码），设计文档上一版 `30ee3e35e`；v3.1 阅读功能已实现并隔离验收、**未发布**；包版本仍 0.76.0；3080 仍运行旧 0.76.0；平台 `@deepseek-ai/dsh@0.3.0-rc.4`
- 流程：3 个新开上下文独立子智能体 × 多轮评审通过后再实施；本轮只写设计与评审记录，不写实现代码。源码相对本仓库；上游源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`。

## 1. 目标、基线纠正与用户假设

### 1.1 已实现基础（更正）

- 已实现（`e90dc4f81`，隔离真实宿主 30/30，**未发布**）：主正文/历史正文默认平台 `MarkdownText` `body` 预览、可切原文；差异 `原文`（raw `+`/`−`，单 hunk 40 行/20k）与 `整篇对照`（两版 `history.body` 上下堆叠、不标改动行，每版最多 20,000 字素）。
- **首版当前行为**：`查看整篇新增` 默认仍是 `原文`；`整篇对照` 才走 `PreviewSingle` 单侧预览（`SkillDetail.tsx:193,202,210`；`SkillDetailReading.tsx:74,117-119`）。本轮首版默认 `整篇新增` 是第二项有意行为变化。
- 正常版本差异当前默认 `原文`（`reading.ts:13-16` 的 `DEFAULT_DIFF_MODE='source'`，仅旧测试引用）。

### 1.2 本轮目标（C 端 PC）

- 正常版本差异默认 **`改动预览`**：按保守自包含 Markdown 片段呈现**新增/修改/删除**，带 `位置`、`改动处`（修改项的纯文本差异摘录）与白话摘要；`两版全文`（原“整篇对照”）、`原文` 为次级，一键可达。
- 首版差异默认 **`整篇新增`**（渲染全文）、`原文` 保留；去掉首版无意义的 `两版全文` tab；首版 `整篇新增` 不显示 raw `+a/−r` 统计。
- 不做：逐行/词级渲染 Markdown diff、WYSIWYG/编辑、新 Markdown 渲染器/依赖、用户开关（只读视图；回滚改默认常量或回退客户端提交）。
- **两类回滚**：默认回滚 = 改 `resolveDiffModes` 的两个默认常量（正常→source、首版→source）；整功能回滚 = 回退客户端提交（移除 `PreviewChanges`/首版改动，`reader.compare` 文案恢复）；服务端 `changes` 可选字段可保留（旧客户端忽略）；无数据迁移。

### 1.3 用户假设

- 一眼知道“改了什么”：摘要用“项”（严格等于卡片数）+ `涉及：…` 位置概览；修改项先看 `改动处` 改前/改后摘录，再看完整旧/新片段；列表改一项、表格改一格、代码改一行、长段落改一句无需逐行扫。
- 旧/新片段保持 Markdown 语义：围栏/表格/列表/引用/公式/HTML 不被切碎；正常引用/脚注/快捷引用在附定义上下文后渲染，不整块退源码；仅无法安全渲染/纯定义/超限时退 `plain`/`omitted` 并说明。
- 白话：无“块/元数据/frontmatter/渲染/hunk/差异块”；`改前/改后`、`改动处`、`位置`/`开头`、`技能信息/技能描述/适用场景/名称/未填写/其他设置`、`两版全文`、`整篇新增`、`原文`；无块类型标签、不做 raw YAML。

## 2. 方案（A′，Round 2 复核）

| 方案 | 结论 |
|---|---|
| **A′（推荐）**：`history.diff` 可选 `includeChanges`/`changes`；`HistoryService` 委托 domain 保守片段 builder；客户端 `改动预览` 默认 | 单请求、旧请求/旧响应零变化、rows 0 改动、无新 op/路由/依赖；需 `DCR-CHANGES-01` |
| B 纯客户端 `history.body` 扫描 | 只用原型：20k 截断+去 frontmatter、2 次大请求、client 预算 2170，拿不到元数据/完整 raw；拒绝 |
| C 两版全文+锚点/高亮 | 不满足“改动附近渲染”；`MarkdownText` 无源码映射；保留为 fallback/次级 |
| D 逐行渲染/`DiffBlock` | 拒绝：行非 Markdown 单元；`DiffBlock` 是源码行 diff（`ui-primitives/src/client/index.ts:109-133`） |
| E 新 `history.changes` op | 可行但契约面更大、旧宿主 `UNKNOWN_OP` 需额外 fallback、切原文需再取 diff；不选 |
| F 自研渲染器/新依赖 | 拒绝 |
| A″（Round 2 架构备选：全部 math/HTML/refs 退 plain、首版后置） | 保留其“拿不准就退 plain”的兜底原则；v3 通过严格形状校验+按引用过滤+首定义胜+受保护状态把可靠范围做足（§5.2/§5.5），不整体放弃正常引用/脚注渲染；首版默认按产品/协议意见同批保留 |

## 3. 源码/预算事实（Round 1/2 回查）

1. `HistoryPort`（`routes.ts:38`）、`ApiDeps.history`（`:83`）；`rows/runtime.ts:64,86` 直传 `HistoryService`；`domain/history.ts:544-571`；`queryHistoryDiff`（`routes.ts:245-258`）；`optBool`（`op-kit.ts:52-57`）把 `null` 当缺省，字符串/数字非布尔→`BAD_REQUEST`（HTTP 200 错误信封）；`run` 捕获异常；`routes.test.ts` 实测 706 行；`Platform` 不能 import domain。
2. **R01/R03**：`domain` 可 import domain/shared/kernel/diagnosis；`domain/skills/*` 反向依赖 `(root)`，故新 `domain/history-changes/*` **只 import `shared/skilldoc.ts`/`shared/contract.ts`/本地**，不 import `domain/skills` 或 `(root)`；`domain/history.ts`（root）→ `./history-changes/build.ts`，无回边；`R03` 无环。`shared/skilldoc.ts` 已导出 `readSkillDoc`、`codePointCount`、`SkillDoc`。
3. **G01 预算**：`shared` 2649/2712（余 63）；`platform` 3885/4000（余 115），`routes.ts` **584/600 非空行（余 16）**；`rows` 1492/1500（余 8，本方案 **0 改动**）；`domain` 17868/30000，`domain/history.ts` 533/600（余 67）；`client` 7830/10000（余 2170）；`ge80` 28/30；`tests.maxSpec` 922/1000 是 `platform/skill-provider.test.ts`；`scripts` 29/30；`maxFile` 598 是 `vault/vault.ts`（不是 routes）。**不改限额**。
4. **冻结账本**：127 条（ui-i18n 82、contracts 6、platform 9、rows 12、prompts 7、locale 8、entry 3）；`shared/contract.ts`、`shared/frontmatter-block.ts`、`shared/skilldoc.ts`、`platform/routes.ts`、全部 client 均在账本；`domain/history.ts`/新 domain 不在；`API_LIMITS`/`API_ROUTES`/`API_ERROR_CODES` 被 `check-assets` 哈希，不可改。
5. **`readSkillDoc`**：合法/frontmatter-only/rich 返回 doc；未闭合/无 frontmatter/纯空白返回 null；`catalogInvalid = strict===null || unsafeValues.length>0 || platformStringSplit.length>0`（`unsafeValues` 如 `user-invocable:false`、`version:1.0` 合法写法常见，不可整份 fallback）；`metadata:` mapping 只进 `doc.metadata`；`frontmatter` 是 strict 解析后的值（引号/流式/缩进键语义一致）；`header` 原始行；`strict===null`/`platformStringSplit` 时元数据不可靠。
6. **平台渲染**：`MarkdownText` 只从当前文本收集定义（first definition per identifier wins，identifier 为 `trim/collapse/lower→UPPER`；定义可嵌套于 blockquote/list；定义节点自身不渲染）；无定义 reference 退字面；HTML 字面；math 支持 `$$…$$` 与 `\[…\]`；无源码/DOM 映射。

## 4. 数据契约与接线（`DCR-CHANGES-01`）

### 4.1 请求/缓存/接线

- `history.diff` 可选 `includeChanges?: boolean`；缺省/`false`/`null`（`optBool` 约定）→ 响应与现在逐字段一致（无 `changes` 键）；字符串/数字等非布尔 → `BAD_REQUEST`。首版（`againstEntry===undefined`）即使 true 也不返回 `changes`。
- `client/core/api.ts` `QueryParams['history.diff']` 加 `readonly includeChanges?: boolean`（1 行）；`q.skillDiff` params 不加该字段；load **硬编码** `includeChanges: true`；key 加变体 `skill.diff:<name>:<v>:<against>:c`。
- `HistoryPort` 加可选 `changePreview?(oldRaw: string|null, newRaw: string): HistoryChangesData`（1 行）。**保持 optional 仅兼容既有测试 double**；生产唯一构造 `rows/runtime.ts:86` 直传 `HistoryService`（委托必有）；新增真实 runtime 测试证明生产接线；缺 port 仅测试/旧宿主 → fallback error。
- `domain/history.ts` `HistoryService.changePreview` 委托 `buildHistoryChanges`（import `./history-changes/build.ts`，+3–4 行）。
- `queryHistoryDiff`：`oldRaw = againstEntry===undefined ? null : versionText(deps, againstEntry)`（保留 null）；`base = {v, against, ...diffFacts(deps, oldRaw ?? '', targetText, target.path)}`；若 `include && againstEntry!==undefined`：`try { changes = deps.history.changePreview?.(oldRaw, targetText) ?? {status:'fallback',reason:'error'} } catch { changes = {status:'fallback',reason:'error'} }`；返回 `{...base, changes}`；否则 `base`。预计 +7–10 非空行（routes ≤596，实测 ≤600）。
- `rows/runtime.ts` 不改；`shared/contract.ts` 加类型（≤18 行）+ `SkillDoc` 相关小改（`shared/frontmatter-block.ts`、`shared/skilldoc.ts` 共 +≤8 行）计入 shared 预算（目标 ≤2685/2712）。

### 4.2 DTO（判别联合；唯一文本，无 `oldRender/newRender`）

```ts
export type ChangeKind = 'added' | 'removed' | 'modified'
export interface ChangeFocus { old: string; new: string; clipped: boolean }
interface ChangeBase { kind: ChangeKind; oldSection?: string; newSection?: string; oldStart?: true; newStart?: true; focus?: ChangeFocus; whitespaceOnly?: true }
export type HistoryChange = ChangeBase & (
  | { mode: 'markdown'; oldText?: string; newText?: string; html?: true }
  | { mode: 'plain'; reason: 'refs'; oldText?: string; newText?: string }
  | { mode: 'omitted'; reason: 'large'; excerpt?: string }
)
export interface HistoryMetaChange { field: 'name' | 'description' | 'whenToUse'; old: string; new: string }
export type HistoryChangesData =
  | { status: 'ready'; changes: HistoryChange[]; totalChanges: number; metaChanges: HistoryMetaChange[]; metaOtherChanged: boolean; metaTruncated: boolean; metaDiffHidden: boolean; metaUnavailable: boolean; reordered: boolean; truncated: boolean }
  | { status: 'fallback'; reason: 'too-large' | 'parse-failed' | 'missing' | 'error' }
export interface HistoryDiffData { /* existing… */ changes?: HistoryChangesData }
```

- `oldText/newText` 是**唯一渲染文本**：`markdown` = 原片段 + 所附定义（无附加时=原片段）；`plain` = 原片段；`omitted` 不传文本仅 `excerpt`（240 码点）。客户端渲染/focus/excerpt 不再需要原始片段；服务端在追加定义前算好 focus。
- `oldSection/newSection`：plain 文本（去行内 Markdown），单段 ≤120、路径 ≤240 码点（超出加 `…`）；`oldStart/newStart`：无标题的段落在标题栈为空时置 `true`（仅非标题段；顶层标题无父不置）；客户端位置规则见 §6.2。
- `totalChanges`=抵消移动后的完整卡片数；`changes.length`=可见卡片数；`truncated = changes.length < totalChanges`；`reordered` 仅表“存在未改内容的位置变化”；无 `id`/块类型。
- fallback 仅 `{status,reason}`；首版无 `changes`；无参无 `changes` 键；`Object.hasOwn` 测试三种（无参/false/首版+true）。

## 5. 服务端模型（`domain/history-changes/{scan,focus,defs,diff,build}.ts`）

只 import `shared/skilldoc.ts`/`shared/contract.ts`/本地；文件 <600 非空行、函数 <80 行（`ge80` 不增）；模块内限额：`maxRawChars=200_000`、`maxLines=8000`、`maxSegments=1000`、`maxChanges=20`、`maxChangeChars=24_000`、`maxRenderableText=6000`、`focusMax=240`、`sectionMax=120/240`、`metaMax=2000`、`contextMax=2000`、`excerptMax=240`。输出长度按 **code points**（`codePointCount`/数组切片，不切代理对；测试 emoji）。`buildHistoryChanges` 顶层 try/catch 不抛。

### 5.1 fallback（不抛异常）

| 条件 | 结果 |
|---|---|
| `oldRaw===null` | fallback `missing` |
| 任一侧 raw 码点 >200,000、行数 >8000、片段数 >1000 | fallback `too-large` |
| `readSkillDoc(oldRaw)===null` 或 `readSkillDoc(newRaw)===null`（无法定位完整 frontmatter 块：未闭合/无 frontmatter/纯空白） | fallback `parse-failed` |
| 其余（含 frontmatter-only、unsafe-only、strictFailed/platformStringSplit） | 正常出正文片段 diff；元数据按 §5.5（`metaUnavailable`）；**不整份 fallback** |
| 异常（含未预料结构） | fallback `error` |

`doc.body`（LF）用于片段；`doc.header/frontmatter/strictRoot` 用于元数据。`readSkillDoc` 的 `strictFailed/platformStringSplit` 不阻止正文。

### 5.2 保守自包含片段（Round 2 E1–E3 + 架构 H1）

**不变量**：片段是原正文连续完整行；单独渲染不改变该片段自身 Markdown 语义；允许粒度粗（标题可与后文同段）；**不再切出标题**（避免 list 内标题/HTML 块被切坏；`## Next | section` 紧跟表格留在同段，整段渲染仍正确；标题在段内按原样渲染）。`位置` 的标题栈独立扫描（§5.3）。

- 输入 `doc.body`（LF）；去掉首尾空行；段内保留原始行（尾随空格/硬换行/代码缩进全保留）。状态（按顺序、仅以下保护态跨空行）：
  1. **围栏代码**：顶层开 `^ {0,3}(`{3,}|~{3,})`；当前片段为列表（`inList`，首非空行匹配 `^ {0,3}([-+*]|\d+[.)])\s+`）时允许**任意缩进**（深层嵌套 list 内围栏）；记录字符、长度、`openIndent`（前导空白列，tab=4）。闭合：同字符、长度 ≥ open、缩进列 ≤（`inList ? openIndent+3 : 3`）、其后仅空白；未闭合到 EOF；内部空行不切。**代码内容里的缩进围栏不得当闭合**（E1）。
  2. **`$$` 数学**：开行去前导空白（列 ≤3，或 inList 任意）以 `$$` 开头，且去掉开头 `$$` 与尾随空白后**本行不再出现 `$$`** 才开（`$$a+b$$ is formula.` 为单行 inline，不开）；关闭：去尾空白后以 `$$` 结尾（前导空白可）；内部空行不切；未闭合到 EOF。
  3. **`\[` 数学**：开行去前导空白（列 ≤3 或 inList）以 `\[` 开头，且去掉开头 `\[` 后本行无 `\]` 才开；关闭：去尾空白后以 `\]` 结尾；空行不切；未闭合到 EOF。
  4. **HTML 注释/原始块**：`^ {0,3}<!--` 到 `-->`；`^ {0,3}<(pre|script|style|textarea)(\s|>|$)`（大小写不敏感）到对应闭合标签；`<![CDATA[` 到 `]]>`；`^ {0,3}<\?` 到 `?>`；`^ {0,3}<!`（非注释/CDATA）到 `>`；内部空行不切。其余行首 `<` 的通用 HTML 块不特殊保护（随空行分段；不切标题故 `<div>\n## h\n</div>` 保持同段字面）。
  5. **多段脚注定义**：顶层行 `^ {0,3}\[\^[^\]]+\]:` 开启脚注定义态；续行（非空、非新脚注定义行）并入；空行后下一非空行以 ≥4 空格/制表符缩进 → 并入（保留空行）；否则结束片段；新脚注定义行另起片段（或同段？另起安全）；内部不切。
- 空行（非保护态）：若当前段非空，lookahead 下一非空行：
  - 当前段是列表且下一行是列表项（`^ {0,3}([-+*]|\d+[.)])\s+`）或以 ≥2 空格/制表符缩进 → 并入（松散/嵌套列表、list 内围栏/代码保持同段；`1. a\n\n1. b` 保持编号顺序；`- parent\n\n  - child` 保持嵌套）。
  - 当前段是缩进代码（首行 ≥4 空格/制表符）且下一行仍 ≥4 空格/制表符 → 并入。
  - 否则结束段；空行丢弃；下一段从下一非空行开始。
- 没有 ATX/setext/表格/引用/HTML/定义的切分规则；setext 多行、表格无管道体行、lazy blockquote、`- - -`、缩进列表续行、`<div>\n##`、list 内缩进标题全部留在同一段/按空行安全分段。
- 不变量测试：用平台 `fromMarkdown+gfm+math` 对照“整篇块结构 vs 各片段块结构”的语义（或真实 `MarkdownText` 夹具/真机种子）：E1 代码内嵌套围栏、E2 list 内标题/`<div>\n##`、E3 `\[…\]`、多段脚注、深层 list 围栏、`$$a+b$$ is formula.`、`$$   ` 开行、紧/松/嵌套列表、表格无管道体行、setext 多行、lazy blockquote、`- - -`、CRLF/BOM、未闭合 fence、HTML 注释内定义。

### 5.3 位置（章节栈算法，Round 2 架构/协议/产品 M10）

- 仅**列 0 ATX 标题** `^#{1,6}(?:[ \t]|$)` 建栈，且不在围栏/`$$`/`\[`/HTML 注释/pre/CDATA/脚注定义行内；setext 标题不建栈（仅渲染）；缩进 ATX、list/quote 内标题不建栈；层级高于当前弹栈；标题纯文本：去行首 `#` 与尾随 `#`、链接/图片→文字、去掉 `** __ * _ ~~ \`` 标记、折叠空白、trim；路径 ` › ` 连接；单段 ≤120、整路径 ≤240 码点（截断加 `…`）。
- 对每侧片段序列扫描：维护标题栈；对每个片段：
  - 若片段去掉空行后**全部行都是列 0 ATX 标题行** → 该段 `section` = 第一个标题入栈前的父路径（不设 `start`）；随后依次入栈这些标题；顶层标题无父 → `section` 缺省，不设 start。
  - 否则逐行扫描段内列 0 ATX（非保护行）更新栈；`section` = 段末栈路径；若栈为空 → `oldStart/newStart=true`（非标题内容在文首）；否则 `section`=路径。
- 卡片位置：`section = kind==='removed' ? oldSection : newSection ?? oldSection`；`start = kind==='removed' ? oldStart : newStart ?? oldStart`；有 section → `位置：{section}`；无 section 且 start → `位置：开头`；都无 → 不显示位置。`modified` 只取新位置，绝不写“移到”。测试：无 H1 文末追加 `## 更新记录`（无位置）、文末追加 `#`（无位置）、文首段落（开头）、setext 多行（位置用父路径）、跳级、标题改名+正文修改（正文新位置）、list 内缩进标题不建栈。

### 5.4 片段匹配、移动抵消、相似度与顺序（Round 2 E6/架构）

- 精确 key = 片段原文（内部空行/尾随空白保留）；段间空行/文末空行不计。
- **纯重排**：旧/新片段多重集相同但序列不同 → `reordered:true`, `changes:[]`, `totalChanges:0`（不猜谁移到哪；`reorderedOnly` 文案）。
- **LCS**：对精确 key 做 LCS（n,m ≤1000；DP；确定性：相等即配对；否则 `L[i+1][j] >= L[i][j+1]` 前进 old，否则前进 new）；锚点不输出。
- **先抵消未匹配的相同 key（moved）**：在 LCS 锚点间的未匹配 old/new 中，对每个 key 取 `min(old未匹配数, new未匹配数)` 个（按出现顺序）**抵消**：不生成卡片、不参与 modified 配对；`reordered=true`；重复 key 按次数抵消；`[A,B,C]→[B,A]`：LCS 锚 B（或 A），未匹配交集 A 抵消，C 删除 → 1 张 removed C + reorderNote，不出现 modified C→A（E6）。
- **gap 内 modified 配对与顺序**：对剩余 old/new 做加权对齐 DP（按文档顺序输出操作，不再“先 removed 再 new”）：
  - 操作：`removed`（跳过 old，得分 0）、`added`（跳过 new，得分 0）、`modified`（配对，得分 `1 + sim`，仅当 `sim ≥ 0.2` 或剩余 old/new 各恰 1 个时允许；单对整段重写/加删行按 modified）。
  - `sim`：规范化（去行首 `#`/列表/引用标记、去 `* _ ~ \`` 等 Markdown 标记与空白）后字符二元组 Dice；空/单字符按相同=1 否则 0；`## 环境准备→## 常见问题` 得 0 → removed+added；`## 环境准备→## 环境准备好` 高 → modified；标题改名不承诺一律 modified（M7）。
  - DP 选择最大得分；tie-break：配对得分最高则配对；否则 `skipOld >= skipNew` 取 removed，否则 added；确定性；输出顺序即 DP 路径（`[alpha,beta]→[beta edited]`：removed alpha → modified beta；A/B→B/A 已抵消；旧 [甲,乙]→新 [甲'] 输出 modified 甲 → removed 乙）。测试固定。
- `reordered`：存在被抵消的 moved key（或纯重排）→ true；否则 false。混合：真实增删改卡 + reorderNote；纯重排：无卡 + reorderedOnly。无 `moved` kind/from→to；章节级移动概览后续。

### 5.5 元数据（`SkillDoc.strictRoot`，Round 2 E5）

- shared 小改：`readStrictFrontmatter` 返回 `root: loaded`（strict 成功时，`Readonly<Record<string,unknown>>`）；`SkillDoc` 增 `strictRoot?: Readonly<Record<string, unknown>>`；`readSkillDoc` 透传；`codePointCount` 已有。`shared/frontmatter-block.ts`、`shared/skilldoc.ts` 进 DCR/冻结；shared 预算 +≤8 行。
- `strictFailed || platformStringSplit.length>0` → `metaUnavailable:true`，`metaChanges=[]`，`metaOtherChanged=false`，`metaTruncated=false`，`metaDiffHidden=false`；正文照常。仅 `unsafeValues` 不置 unavailable。
- 否则：
  - `metaChanges`：按 `name, description, whenToUse` 顺序比较 `frontmatter[field] ?? ''`（codec 已 trim）；只输出变化；每值截 ≤2000 码点 + `…`；任一实际输出被截 → `metaTruncated:true`（未变化值不触发）；`metaDiffHidden`：任一变化字段 old≠new 且截断后 old/new 相同 → true。
  - `metaOtherChanged`：stable-stringify（递归排序 key、数组保序、处理基本值）去掉三字段后的 `oldDoc.strictRoot` 与 `newDoc.strictRoot` 比较；覆盖 metadata 嵌套、allowed-tools、数组/数值/其他 mapping、引号/流式/缩进/显式键（语义一致）；注释/引号/键序等纯格式变化不算设置变化（`noBody` 的“技能信息的写法/格式”涵盖；原文可见）；不返回其他键值/YAML。

### 5.6 引用/定义上下文与渲染模式（Round 2 E4/H1/H2；唯一文本 `oldText/newText`）

- **先判大小**：任一侧原片段码点 > `maxRenderableText=6000` → `mode:'omitted', reason:'large'`（不传文本；modified 仍算 `focus`；added/removed 取该侧前 `excerptMax=240` 码点 + `…` 作为 `excerpt`；成本=excerpt 长度）；**先于**纯定义/引用判定（首条成本上界：12k 文本 + 240 ≈12.2k < 24k；必有 ≥1 条）。
- **定义收集**（`defs.ts`；对每个版本整篇 body，按片段/行顺序；跳过围栏/数学/HTML 保护态内行；first definition wins）：
  - 归一：`normLabel(s)=s.trim().replace(/\s+/g,' ').toUpperCase()`（链接与脚注同；对齐平台 UPPER）。
  - 脚注：顶层脚注定义段（§5.2 状态 5 整段）→ `footnotes.set(id, 整段文本)`（含多段续块）；容器内单行 `[^id]: text`（去容器前缀）→ 单行文本；多段/非单行容器脚注→只记 `definedSomewhere` 不收集。
  - 链接定义：校验形状——`[label]: dest` 后 dest 为 `<...>` 或非空白 token，可选 title（`"..."`/`'...'`/`(...)`）且不能有多余未识别文本（`[note]: 这里 是说明` 非法）；或 `[label]:` 下一行 `^ {0,3}(\S.*)$` 给 dest（`[foo]:\n/url "title"` 合法）；同/下行 title；续行缩进内容并入定义文本。顶层合法定义收集原文；blockquote/list 内**单行**合法定义去容器前缀（`> `、列表标记、缩进）后收集为顶层定义文本；容器内多行/非法→只记 `definedSomewhere`。
  - `linkDefs: Map<UPPER,string>`、`footnoteDefs: Map<UPPER,string>`、`definedLinkLabels:Set`、`definedFootnoteIds:Set`；first wins（只首条写入 map；后续只记 definedSomewhere）。
- **纯定义片段**：片段去掉空行后全部由合法 link/footnote 定义（含续行/多段脚注）构成且至少一条 → `mode:'plain', reason:'refs'`，`oldText/newText`=原片段；modified 仍算 focus；`plainRefs` 文案“这一项带有引用或脚注，这里按原样显示”。（不是 noBody；真实变化。）
- **非纯定义片段**：
  - `probeText` = 原片段剥去围栏代码块、缩进代码块（连续 ≥4 空格行，段首/列表外）与行内代码 span（支持多反引号；未闭合反引号保守保留后续原文；转义 `\.` 在探测时屏蔽）；代码内 `dp[i][j]`/`[^1]`/HTML 不触发。
  - **引用探测**（仅在 probeText 上）：
    - 脚注引用 `[^id]`；full/collapsed `!?[text][label]`、`!?[text][]`；shortcut `!?[label]`（排除后随 `(`/`[` 的内联链接/已屏蔽 full 段）；label=norm。
    - 对 full/collapsed/shortcut：若 `linkDefs.has(label)` → 记入需追加；否则若 `definedLinkLabels.has(label)`（定义存在但无法安全收集，如容器内多行）→ 整项 `plain`；否则无定义 → 不追加（与整篇一样字面）。
    - 脚注：`footnoteDefs.has(id)` → 追加；否则 `definedFootnoteIds.has(id)` → `plain`；否则不追加（与整篇一样裸标记/字面）。
    - 普通 `[x](url)` inline link、任务 `- [x]`、`[注意]` 未命中任何定义 → 不追加、不 plain。
  - **传递闭包**：对将追加的定义文本再做探测（同样去代码），补充其引用到的定义（最多 20 轮）；仍受 2000 上限；不可收集→plain。
  - **追加**：按定义在文档中首次出现顺序；跳过片段内已含的同文本定义；追加总长（code points）≤ `contextMax=2000`；超出 → `plain`；`oldText/newText` = 原片段 + `\n\n` + 追加定义（无追加=原片段）。`html:true`：probeText 命中收窄 HTML 形态（`<!--`、`<tag ...>`/`</tag>`、`<?...?>`、`<![CDATA[...]]>`、`<!DOCTYPE...>`），排除自动链接 `<scheme:...>`/`<email>`；仅提示“这里含 HTML 标签，按原样显示”。
  - 追加后若片段去掉定义后无可见块（如只剩定义，但 pure-def 已拦）→ 不额外处理；若探测到定义语法但收集失败且引用在片段内 → 兜底 `plain`。
- `plain` 原因仅 `'refs'`（纯定义/无法安全解析定义/上下文超限）；文案通用；`markdown` 正常；`omitted` large；无 `oldRender/newRender`。
- **成本/截断**：成本 = 保留的 `oldText/newText` 码点 + `excerpt` 码点（focus/section/meta/raw hunk 不计入 24k，但文档列出响应上界：24k 文本 + ≤20×(480 focus+240 excerpt+480 section) + ≤12k meta + ≤40k base hunk，约 <80k 字符）；按 §5.7 顺序装入，超 `maxChanges=20` 或 `maxChangeChars=24_000` 停止；`totalChanges`=全部（抵消后）卡片数；`truncated`=可见<全部；首条必入（上界 12.2k）。

### 5.7 `focus` / `whitespaceOnly` / `excerpt`（Round 2 H2/M5/H1）

- `modified` 且非 `whitespaceOnly`：由原片段（追加定义前）算 `focus`；`old/new` 各 ≤240 码点，`clipped` 表截断/只摘前几段；最多 3 段差异 run，用 ` … ` 连接。
  - 行对齐：去公共前/后整行得 `oldMid/newMid`；两侧去空白后相同 → `whitespaceOnly:true`，不算 focus（客户端显示“这一项只调整了空行或空白，列表间距等可能变化”）；`large` 先于该判断？若 whitespaceOnly 且 >6000 → omitted large + whitespaceOnly? 优先级：先 >6000→omitted（focus 可算则算；whitespaceOnly 也置 true？客户端 omitted 先显示？简化：>6000 先 omitted；whitespaceOnly 仅在非 omitted 计算；大块空白变化走 omitted/excerpt/focus 文案；可接受）。 
  - 单行（`oldMid.length≤1 && newMid.length≤1`）：把行拆句（按 `。！？!?；;` 后切，≤80 单元）做 LCS 找不同 run；每 run 带前后各 ~24 码点上下文，run 间 ` … `；无句单元/单 run 用行内公共前后缀差异段+前后 24 码点；总 ≤240/侧；超 3 run 或截断→`clipped`；表格片段（首两非空行含 `|` 且有分隔行）在改行前加表头行（截 80 码点）+`\n…\n`（总 ≤240）。
  - 多行：对 `oldMid/newMid` 行做 LCS，取不同行 run（最多 3，含前后各 1 公共行可作上下文），run 间 ` … `；每侧 ≤240 码点；0 行侧对应 `''`（客户端只显示非空侧）；两侧皆空/仅空白→whitespaceOnly。
- `focus` 仅 `modified`（含 large modified）；`omitted` added/removed 用 `excerpt`（首 240 码点 + `…`）；客户端 `focus` 行：标签 `改动处`（`clipped` 用 `改动处（只摘录前一部分）`），只显示非空侧：`改前：{old}` / `改后：{new}`（纯文本 `pre-wrap`，保留原始标记/空白；不改判）。`whitespaceOnly` 显示提示；`excerpt` 在 `改前`/`改后` 下显示；`large` 文案见 §6.4。

## 6. 客户端 UI

### 6.1 模式解析与交互

- 新纯模块 `client/ui/markdown/changes.ts`（无 React/平台运行时；只 import type DTO）：`FIELD_KEYS = { name:'changes.field.name', description:'changes.field.description', whenToUse:'changes.field.whenToUse' } as const`（**不得写 `t('changes.field.'+field)`**，避免静态 i18n 扫描误报）；`resolveDiffModes(d)`：
  - `hunks.length===0` → `{available:[], default:null}`（无 tabs）。
  - 首版（against===null）→ `['new','source']`, default `'new'`。
  - 正常：`changes?.status==='ready'` → `['changes','compare','source']`, default `'changes'`；否则 `['compare','source']`, default `reason==='too-large' ? 'compare' : 'source'`。
  - `summarizeChanges(data)` → 结构化模型（§6.3），组件按 t 渲染；flat 测试枚举组合。
- `VersionDiff`：`chosen` state（`DiffMode|null='changes'|'compare'|'source'|'new'`），`effective = available.includes(chosen) ? chosen : default`；不写 effect/store；hooks 全在早返回前。`rootRef` 挂**所有分支**的外层 `<div>`（loading/failed/有数据）；`useEffect(() => { if (ready) rootRef.current?.scrollIntoView({ block:'nearest' }) }, [ready])`（`ready = d !== undefined`），冷缓存首次打开也滚到可见（E7）。
- `SkillHistory`：`lastTrigger` ref；触发 diff/正文按钮点击记录 `e.currentTarget`；`open` 从非空→null 时 `focus()` 回该按钮（不破坏现有 `useEffect` 清理/stale open）。
- 工具条：`ReadingToggle` + `收起比较`。tabs：正常 ready `改动预览 | 两版全文 | 原文`；正常 fallback/缺 `changes` `两版全文 | 原文`；首版 `整篇新增 | 原文`；`hunks===0` 无 tabs（首版空 raw→`reader.noBody`；正常→“这两个版本的正文没有差异。”；frontmatter-only/malformed 首版 targetText 非空→hunks 非空→默认 `整篇新增`→`PreviewSingle`→`noRenderBody`）。
- 顶部：`changes` 显示摘要（无 raw `+−`）；首版 `new` 无 `firstVersionStat`（说明在 `PreviewSingle` 内）；首版 `source`/正常 `compare`/`source` 保持现有 raw 统计；fallback 显示现有 raw 统计 + 中性提示。`原文`/两版全文既有统计/截断提示保留。
- 请求（新会话冷开；body 可缓存）：正常 changes=1 diff+0 body；切两版全文才 +2 body（或已有缓存更少）；切回 changes 0 新增；原文 0；首版 new=1 diff+1 body（若 body 未缓存）；首版 source=1 diff+0；fallback too-large 默认 compare=1 diff+2 body；其余 fallback 默认 source=1 diff+0。
- `PreviewSingle` 导出（`SkillDetailReading.tsx`）：`regionLabel` prop（首版传 `t('reader.newOnly')`）；`ScrollRegion` 接收 label；`PreviewPair`/`PreviewChanges` 各自 label；`PreviewDiff` 仅正常 compare（或保留兼容）。`reader.compare` 值改“两版全文”。

### 6.2 `改动预览` 组件（新 `SkillDetailChanges.tsx`）

- `ChangeSummary`（scroll 外）：按 §6.3 渲染摘要 parts；`角色/文本`；`涉及` 行；无 raw `+−`/无技术词。
- `PreviewChanges`：**仅当 `metaChanges.length + changes.length > 0`** 渲染 `<div className="evo-changes-scroll" role="region" aria-label={t('reader.changes')} tabIndex={0}>`（`max-height:min(70vh,720px); overflow-y:auto`）；无卡时只出摘要（不留空可聚焦区域/L4）。
  - 元数据卡（`metaChanges`）：字段标签 `t(FIELD_KEYS[field])`（名称/技能描述/适用场景）；`改前` 旧值 / `改后` 新值（纯文本 `pre-wrap`，无删除线；空值 `未填写`）；每字段一张/行；仅变化字段。
  - 正文卡（`changes` 顺序，`<article className="evo-change-card">`）：
    - 头：tag 文本 `新增/修改/删除`；位置：`section = kind==='removed' ? oldSection : newSection ?? oldSection`，`start = kind==='removed' ? oldStart : newStart ?? oldStart`；有 section→`位置：{section}`；无 section 且 start→`位置：开头`；都无→不显示位置（§5.3）。
    - `whitespaceOnly` → 提示 `这一项只调整了空行或空白，列表间距等可能变化`（不显示空 focus）。
    - `focus`（modified 非 whitespaceOnly）→ `.evo-change-focus`：标签 `clipped ? 改动处（只摘录前一部分） : 改动处`；只显示非空侧：`改前：{old}` / `改后：{new}`（纯文本 `pre-wrap`）。
    - `mode:'markdown'`：`html` 时显示 `这里含 HTML 标签，按原样显示`；按 kind 输出 `改前`/`改后` 段（removed 仅改前、added 仅改后、modified 上下）；每侧 `.evo-change-old/new`（左 2px `--evo-danger-line`/`--evo-accent-line` + 文本标签）内 `MarkdownDocument`（`text = oldText/newText`；labels useMemo；独立 ErrorBoundary/fallback 沿用 `reader.renderFallback`）；`min-width:0`/`overflow-wrap:anywhere`。
    - `mode:'plain'`：`改前`/`改后` 下 `<pre className="evo-codeblock">` `oldText/newText`（有 focus 则先显示）；提示 `这一项带有引用或脚注，这里按原样显示`。
    - `mode:'omitted'`：`focus`（modified）或 `excerpt`（added/removed，`改前`/`改后` 下文本）/`whitespaceOnly` 提示；文案 `这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版全文也可能只显示前一部分。`
- 不做未改内容、折叠/并排、词级高亮、章节跳转目录（后续）；`两版全文` 为顺序/全文核对入口（每版最多 20k 字素，文案如实）。

### 6.3 摘要状态机（纯函数 `summarizeChanges`；服务端只给事实）

`ready` 输入；输出 parts 顺序：
1. 正文：`totalChanges>0`：未截断 → `正文共 {n} 项变化` + 非零计数 `新增 {a} 项`/`修改 {m} 项`/`删除 {r} 项`；截断 → `正文共 {total} 项变化，当前显示前 {shown} 项；其余请看原文或两版全文（长文都只显示前一部分）`（不列子计数）。
2. `涉及`：从可见 `changes` 取 `newSection ?? oldSection` 去重（真实路径；不含开头；≤6 + `…`）；非空时：未截断 → `涉及：{paths}`；截断 → `当前显示涉及：{paths}`；路径用 `locationSep` 连接（zh/ja `、`，其他 `, `）。
3. 元数据：`metaChanges.length>0`：`onlyMeta`（`totalChanges===0 && !reordered && !metaOtherChanged && !metaUnavailable && !metaTruncated && !metaDiffHidden`）→ `只更新了技能信息`；否则 `技能信息已更新`；`metaOtherChanged` → `其他设置也有更新，原文可查看`（始终带指针）；`metaUnavailable` → `开头的技能信息这里未显示，其他设置的变化也请到原文查看`；`metaTruncated` → `技能信息较长，只显示前一部分，可到原文查看`；`metaDiffHidden` → `技能信息较长，变化在未显示的部分，可到原文查看`。
4. 重排：`reordered`：若 `totalChanges===0 && changes.length===0` → `这一版只调整了内容顺序，文字没有改；顺序请看两版全文。`；否则附 `有内容只是位置有变化`。
5. 若 `totalChanges===0 && changes.length===0 && metaChanges.length===0 && !metaOtherChanged && !metaUnavailable && !reordered` → `正文没有可见变化（可能只改了空行、换行或技能信息的写法/格式）；逐行差异请看原文`。
- fallback（VersionDiff，非摘要）：无 `改动预览` tab；tabs `两版全文 | 原文`；默认 `too-large`→`compare`，其余→`source`；提示：`too-large`/`parse-failed`/`error`/缺 `changes` → `改动预览暂不可用；可在「两版全文」或「原文」查看（长文只显示前一部分）。`；`missing` → `上一版内容缺失，无法比较；原文把当前版整篇标为新增。`；**不提供重试按钮**（传输失败走现有 `FailureBlock` 重试）；提示与当前 tab 不矛盾。
- 测试：`summarizeChanges` 全部组合（正文×meta×other×metaUnavailable×metaTruncated×metaDiffHidden×truncated×reordered×onlyMeta×noBody×locations）；`resolveDiffModes` 全部状态；i18n 动态键（FIELD_KEYS 3 + 全部 changes/reader 键）8 语非空/占位符/非 ja·zh 无汉字/长度上限。

### 6.4 文案（新 8 语 `i18n/catalog/changes.ts`，合并 `CATALOG`；`reading.ts` 改 `reader.compare`、`reader.wholeCompareNote`、`reader.previewSame` 的 8 语值；`target.ts`/`pages.ts` 原样）

- tabs 定稿（zh/en/de/ru）：`改动预览`/`Changes`/`Änderungen`/`Изменения`；`两版全文`/`Both versions`/`Beide Versionen`/`Обе версии`；`整篇新增`/`First version`/`Erste Version`/`Первая версия`；`原文` 沿用现有 `Source`/`Quelle`/`Исходник`。
- 键（约 32 个）：`reader.changes`、`reader.newOnly`、`reader.compare`（值改）、`reader.wholeCompareNote`（8 语重写，无旧名）、`reader.previewSame`（改“技能信息…”）；
  `changes.total`（正文共 {n} 项变化）、`totalPartial`（正文共 {n} 项变化，当前显示前 {shown} 项；其余请看原文或两版全文（长文都只显示前一部分））、`added`/`modified`/`removed`（新增/修改/删除 {n} 项）、`locations`（涉及：{paths}）、`locationsPartial`（当前显示涉及：{paths}）、`locationSep`（`、` zh/ja，`, ` 其他）、`meta`、`onlyMeta`、`otherSettings`（其他设置也有更新，原文可查看）、`metaUnavailable`、`metaTruncated`、`metaDiffHidden`、`noBody`、`reorderedOnly`、`reorderedNote`、`fallback`（中性见 §6.3）、`fallbackMissing`、`large`（这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版全文也可能只显示前一部分。）、`before`（改前）、`after`（改后）、`place`（位置：{path}）、`start`（开头）、`focus`（改动处）、`focusPartial`（改动处（只摘录前一部分））、`whitespaceOnly`（这一项只调整了空行或空白，列表间距等可能变化）、`plainRefs`（这一项带有引用或脚注，这里按原样显示）、`htmlNote`（这里含 HTML 标签，按原样显示）、`notSet`（未填写）、`field.name/description/whenToUse`（名称/技能描述/适用场景）。
- 8 语非空/占位符一致/非 ja·zh 无汉字；英文计数用标签式（`Added: {n}`、`Modified: {n}`、`Removed: {n}`、`Body changes: {n}`）避复数；tabs/主要摘要长度断言（如 tab ≤18 字符）；`grep 整篇对照|Whole-document view|全文比較` 在 src/README/docs 归零（历史 audits 保留原记录）；800/16px 中文真机截图；en/de/ru 真实截图若可切 locale 则补，否则列为未验证（不声称）。
- `noBody` 用“技能信息的写法/格式”；`metaUnavailable` 含“其他设置的变化也请到原文查看”。

## 7. 代码结构、预算、DCR、测试

- 新增 domain：`domain/history-changes/{scan,focus,defs,diff,build}.ts`（只 import shared/本地；函数 <80、文件 <600；`<root>→history-changes` 无回边）。
- 修改服务端/共享：`shared/contract.ts`（DTO ≤18 行）、`shared/frontmatter-block.ts`（`root` ~2 行）、`shared/skilldoc.ts`（`strictRoot` + `codePointCount` 既有，~4 行）、`platform/routes.ts`（`HistoryPort` 1 行 + handler ≤10 行；≤600；实测目标 ≤596）、`domain/history.ts`（委托 +3–4 行；≤600）；`rows/runtime.ts` **不动**。
- 客户端：`client/core/api.ts`（1 行）、`client/core/queries.ts`（key `:c` + includeChanges true）、`client/ui/markdown/reading.ts`（删过时 diff 常量）、`tests/client/reading.test.ts`（更新）、`client/workbench/pages/SkillDetail.tsx`、`SkillDetailReading.tsx`（导出 `PreviewSingle`/regionLabel/`ScrollRegion`）、新 `client/workbench/pages/SkillDetailChanges.tsx`、新 `client/ui/markdown/changes.ts`、新 `client/i18n/catalog/changes.ts`、`client/i18n/index.ts`、`client/styles/extra.css.ts`、`client/i18n/catalog/reading.ts`（reader.compare/wholeCompareNote/previewSame 8 语值）。
- 不修改：`API_LIMITS`/`API_ROUTES`/`API_ERROR_CODES`、旧 diff 字段/算法、`bodyViewOf`、`history.body`、`MarkdownDocument.tsx`（复用）、写路径/DB、`rows`、G05/G02、发布锁/expiry/gen-registry。
- 预算：shared 2649+≤26 ≈2675/2712；platform 3885+~10；rows 1492 不变；domain ≤~19000/30000；client ≤~8300/10000；total <48000/50000；`ge80` 28/30 不增；`tests.maxSpec` 922（新 spec 分别 <1000；routes.test +≤~40 → <750）；scripts 29 不增。实施后用 `verify-budget` 实测；超限先拆函数/文件，不改限额。
- `DCR-CHANGES-01`（lab 一次性脚本，不入库/不占 scripts）：冻结重基线 `shared/contract.ts`、`shared/frontmatter-block.ts`、`shared/skilldoc.ts`（contracts）、`platform/routes.ts`（platform）、`client/core/api.ts`、`queries.ts`、`SkillDetail.tsx`、`SkillDetailReading.tsx`、`ui/markdown/reading.ts`、`styles/extra.css.ts`、`i18n/index.ts`、`i18n/catalog/reading.ts`（ui-i18n）哈希；新增 `SkillDetailChanges.tsx`、`ui/markdown/changes.ts`、`i18n/catalog/changes.ts` 入 `ui-i18n`；`rows/runtime.ts` 不变；`domain/history.ts`/新 domain 不在账本；`allowedPaths={dcr:'DCR-CHANGES-01',paths:[]}`；`scope.version=0.76.0`；`check-freeze` + `check-assets`（三常量不动）绿；G05 `client.files` 82→85（检查数仍 12）。
- 测试（新 spec 拆分，各 <1000 行）：`tests/domain/history-changes-scan.test.ts`（E1–E3 全反例 + `fromMarkdown`/真实 `MarkdownText` 对照或真机）、`-focus.test.ts`、`-defs.test.ts`、`-diff.test.ts`（E6、`[alpha,beta]→[beta edited]`、顺序、相似度、重复、抵消、截断）、`-build.test.ts`（全链路、fallback、元数据 strictRoot/metadata、metaUnavailable、strictFailed、unsafe-only、引用追加/plain、large/excerpt/focus、位置/start、成本/码点、try/catch）；`tests/platform/routes.test.ts`（真实 `boot()`：旧响应 `hasOwn changes=false`、include true/false/null/非布尔、首版、missing/fallback、`runQueryOp` minimal deps 缺 port/抛错 200+raw+fallback error）；`tests/client/changes.test.ts`（flat：modes/摘要状态机全部组合/动态 i18n 键 8 语/长度/FIELD_KEYS）；`reading.test.ts` 更新；overlay 全量测试。

## 8. 真机验收（隔离 rc.4 + Chrome，克隆 3080 home；不碰 3080）

- 保留 reading-* 种子；新增/扩展 seed 版本覆盖：
  - `changes-edit`（修改段落、增改代码、删段、新增节）；
  - `changes-items`（30 项紧凑列表改 1 项；表格远列改 1 格（长单元格）；长代码改 1 行；长段落改 1 句；列表加/删一行；表格加/删一行；代码加/删一行；紧↔松列表；尾随空格/硬换行；30 项列表改 10 项 → clipped）；
  - `changes-meta`（仅 description/whenToUse；仅 allowed-tools；`metadata.hermes.tags` 嵌套；description+other；`strictFailed` YAML → metaUnavailable+正文；`user-invocable:false`/`version:1.0` unsafe-only 正常；引号/流式/缩进键只改 description 不误报 other；`metaTruncated`/`metaDiffHidden` 长值后段变化）；
  - `changes-refs`（普通 `[文档][ref]`、`[guide]` shortcut、`![img][pic]`、`[^1]`/多段脚注、定义在段尾/blockquote/list 内、>2000 defs + 普通行内链接段落、`dp[i][j]`/行内 `` `[^1]` ``/缩进代码内定义/HTML 注释内定义、仅定义变化 plain、`[foo]:\n/url`、非法 `[note]: 这里 是说明`）；
  - `changes-md-edge`（`\[…\]` 多行公式、`$$a+b$$ is formula.`、`$$   ` 开行、list 内缩进标题、`<div>\n## h\n</div>`、4 空格 ``` 在代码内、深层 list 内围栏、setext 多行）；
  - `changes-reorder`（纯重排两节互换；混合 `[A,B,C]→[B,A]`/`[A,B,C]→[B,A,D]`；标题改名+正文微调，含相似/不相似两种；纯重排+description/other）；
  - `changes-large`（>6000 修改块；>6000 新增块摘录；>6000 删除块摘录；大块位于 20k 字素之后）；`changes-huge`（>1000 段 → too-large 默认两版全文）；`changes-many`（25 处 → 前 20 项 + 涉及位置）；`changes-missing`（旧内容不可读/缺失，若可构造版本行 hash null → missing 默认原文+missing 文案；否则仅路由/单测）；
  - reading-demo（metadata-only、frontmatter-only、malformed、long 420 段正常改动预览、whitespace 邻接 fallback、transient fallback）；reading-edge 首版（整篇新增 → noRenderBody，无 raw 统计）；reading-insert 首版默认整篇新增（1 diff + 1 body，无 raw 统计）。
- 断言：默认/tabs（§6.1）；`改动预览` 摘要/`涉及`/卡片/`改前改后`/`改动处`/`位置`/`开头`/无块类型/无 raw YAML/无技术词/无旧名；`focus` 四类 + 多改 clipped + large 摘录；引用正常渲染（含定义在容器内/shortcut/脚注多段/代码不误伤/大 defs 行内链接）；仅定义 plain；HTML 提示（自动链接不提示）；纯/混合重排/标题改名不出现“移到”/假 modified；`whitespaceOnly` 提示不出现空 focus；`large` 增删改摘录/文案；`many` 摘要/涉及/卡数/滚动高度；`meta` 全组合/`metaUnavailable`/`metaDiffHidden`/`onlyMeta×reorder`；fallback（too-large 默认 compare、malformed/whitespace 默认 source、missing、缺 changes、无重试按钮、切 tab 文案不矛盾、传输失败 FailureBlock 重试）；首版/空/无差异/frontmatter-only/malformed；`两版全文`/`原文`/主阅读回归（旧 30 项按新默认改写为 firstNew/firstSource 等，非删测）；冷缓存从折叠线下首开 scrollIntoView、关闭焦点回位、键盘 Tab/Shift+Tab/PageDown、800×900 必测、390 smoke、暗色/16px 覆盖新卡片/摘要/focus/plain/large/工具条、20 卡 longtask、服务端 1000 段/200k 压测记录、请求计数（冷缓存/缓存态）、console/runtime error 0；真机截图（edit/focus/refs/large/excerpt/many/reorder/meta/fallback/首版/800/暗色/16px）。
- 证据入 `audits/skill-changes-preview/evidence/`（脱敏，无 token/host.log）；3127 验收后停；3080 不改。

## 9. 门禁/文档/发布/阶段

- 门禁：overlay `ci-overlay`/`build-lib`（gen/tsc -b/tsdown/build-client external 不变、无新依赖）、全量测试、G01–G07（G05 12 live checks、G06 259/95/0、G07 25/25；G01 实测预算）、freeze（`DCR-CHANGES-01`）、`check-assets`；G08–G12 不跑/不声称（不发布）。
- 文档：`docs/features.md`、`packages/evolution/README.md`、`DCR-CHANGES-01.md`、`IMPLEMENTATION-AND-ACCEPTANCE.md`、证据；口径统一：v3.1 与本功能“已实现并隔离验收、未发布”；3080 仍 0.76.0；不称已上线。
- 发布：仍不发布 0.77.0；版本锁/expiry/gen-registry/tag 不动；G08–G12/fresh/3080 升级待后续批准（npm 指纹）。
- 阶段：**Phase A 服务端/共享**（DTO+strictRoot、domain 五文件、HistoryService 委托、routes、domain/route 测试、G01/G02/G03/G06/G07、overlay build）→ **Phase B 客户端**（api/queries/reading/changes.ts/PreviewChanges/SkillDetail/Reading/i18n/styles/测试、flat/overlay build、DCR 重基线）→ **Phase C 真机/门禁/文档**：先按功能验证全部反例/回归（默认切换可在最后单独 flip 常量并重跑默认断言；回滚两级），全绿后提交；不发布。默认切换门槛：§8 全通过（含冷打开、定义上下文、large 增删、空白/零侧、重排、meta、fallback、800/暗色/16px/性能）；任一失败先修，不 flip 默认/不发布。

## 10. 验收清单（实现后逐条判）

- [ ] DTO/兼容/接线：无参/false/null 无 `changes` 键且旧字段不变（`hasOwn`）；首版无；非布尔 BAD_REQUEST（HTTP 200 信封）；缺 port/抛错 200+raw+fallback error；真实 runtime 接线；`q` key `:c`/硬编码 true；`api.ts` 类型；`routes.ts` ≤600、rows 0；shared 预算。
- [ ] 片段器：E1 代码内围栏/闭合缩进；E2 list 内标题/`<div>\n##`（不切 ATX）；E3 `\[…\]`；`$$` 行内/`$$   `；多段脚注；深层 list 围栏；setext/表格无管道/lazy quote/`- - -`/CRLF/BOM/未闭合 fence；真实 parser/MarkdownText/真机对照；不再承诺单语义块。
- [ ] 位置：列 0 ATX 栈；setext 不建栈；list/quote/缩进标题不建栈；改名/跳级/删除；无 H1 文末标题无位置；文首非标题 `开头`；`oldStart/newStart`；路径去标记/上限。
- [ ] 差异：纯重排无卡；moved 抵消（`[A,B,C]→[B,A]` 不出 modified/夸数）；混合真实卡+reorderNote；相似度去标记、`[alpha,beta]→[beta edited]`、顺序 DP、单对 modified、标题相似/不相似；`totalChanges`=真实卡数；截断；重复 key 抵消。
- [ ] focus：单行多句两处修改、长段落；列表 10 项改（clipped+focusPartial）；表格远列长单元格（表头上下文）；代码/列表加删行零侧；紧松/尾随空格 whitespaceOnly 无空 focus；multi-run ` … `；≤240/侧/码点安全；原始标记纯文本；large 仍算 focus。
- [ ] 引用：形状校验（非法不收集；`[foo]:\n/url` 合法）；顶层/容器单行/完整多段脚注；first-wins；UPPER 归一；referenced-only（>2000 defs+行内链接正常）；shortcut/collapsed/full/image；传递闭包；definedSomewhere 未收集→plain；>2000→plain；纯定义→plain+focus；代码/行内/缩进/转义不误伤；`dp[i][j]`/HTML 自动链接不提示/`<details>` 提示；无 oldRender 双份；`oldText/newText` 单一文本；成本/响应上界。
- [ ] 元数据：strictRoot 语义比较（引号/流式/缩进/显式键只改 description 不报 other；allowed-tools/metadata/数组/数值/其他 mapping 报 other；注释/格式不报设置）；unsafe-only 正常；strictFailed/platformStringSplit→metaUnavailable+正文；metaTruncated/metaDiffHidden 仅实际截断/同前缀；字段标签/`技能描述`/未填写；不显示 YAML。
- [ ] 摘要/文案：状态机全组合（含 onlyMeta×reordered、otherSettings 始终指针、metaUnavailable 含其他设置、noBody、locations）；`项`=卡数；`涉及` 去重/≤6/截断前缀/无路径省略；fallback 中性/缺 tabs/默认分流/missing 文案/无重试/切 tab 不矛盾；`改前/改后`/`改动处`/`位置`/`开头`；无技术词/旧名；8 语动态键/长度/非汉字；`wholeCompareNote`/`previewSame` 8 语重写。
- [ ] UI/交互：默认 changes/首版 new；tabs；hunks 0 无 tabs（首版空 noBody、正常无差异、frontmatter-only 首版 noRenderBody）；首版 new 无 raw 统计；`PreviewSingle` regionLabel；各区域 label；root wrapper/ready effect 冷打开滚动；关闭焦点回位；无卡不渲染空区域；HTML 提示窄；800/暗色/16px/键盘；20 卡 longtask；服务端压测；请求计数（冷/缓存）。
- [ ] 回归/门禁/文档/发布：`两版全文`/`原文`/主阅读/历史正文/相同/截断/首版入口按新默认改写回归；overlay build/tests/G01–G07/freeze/check-assets；DCR 独立文档；文档/README/证据/无敏感；不发布 0.77.0、3080 未动、3127 停；回滚两级说明。

## 11. 已知限制/未验证/待 Round 3 重点

- 不做逐行/词级 Markdown 高亮、WYSIWYG、`moved` 卡片/章节跳转目录；`focus` 是纯文本差异摘录（原始标记/空白可见）；标题改名相似才 modified，否则删+增；片段内加/删行按 modified；片段内重排（列表/表格项互换）按 modified（不触发 reordered）。
- 保守片段可较粗（标题+正文无空行同段；setext 不建栈；深层/容器结构只做行级保护）；`\[`/`$$`/HTML 注释/pre/CDATA/多段脚注为启发式，需真机夹具；`plain` 仅总定义/无法收集/超 2000；脚注重复 id 为已知无效 DOM id（无页内锚点）；附加定义≤2000；`large` 仅摘录；>20k 且原文 40 行窗外的改动界面任何视图看不到（文案已说可能看不全）；代码字号/亮色链接/Shiki 对比度/DOM 标题层级/外链图片等沿用 v3.1 平台限制。
- 8 语母语审校/en/de/ru 真实截图未做（除非真机可切 locale）；设计已定稿 tab/计数 zh/en/de/ru；真实技能库阈值/plain 比例/性能未量化；59 个本地技能统计仅参考。
- 旧宿主/缺 changes/重试：无重试按钮；缺字段/旧宿主按 fallback + 中性提示；跨版本 skew 真机未验证；无用户开关/无持久缓存。
- 发布：仍不发布 0.77.0；G08–G12/fresh/升级待后续；3080 仍 0.76.0；v3.1 与本功能均未上线。
- Round 3 重点：A′ + 严格定义层/引用上下文是否真正封闭（E1–E7、H1–H3、M1–M10、L1–L11 是否落回且无新反例）；`strictRoot` shared 小改是否可接受/预算；引用追加实现复杂度/是否仍有注入可见文本或漏解析；位置栈算法与片段不切标题的一致性；摘要/状态机/文案旧名/首版/fallback 是否自洽；预算/DCR/测试拆分/验收是否现实。

## 12. 变更记录

- v1（2026-12-23）：初稿；Round 1 三透镜均 `adopt with changes`（`REVIEW-ROUND-1.md`）。
- v2（2026-12-23）：Round 1 修订（HistoryService 委托/rows 0/routes ≤600、shared/skilldoc 避域环、api.ts/key `:c`、保守片段替代九规则、删 moved、focus、定义上下文、元数据、判别联合、fallback、文案、首版/无障碍等）。
- v2 评审：Round 2 三透镜均 `adopt with changes`（`REVIEW-ROUND-2.md`）：E1–E7、H1–H3、M/L 多项。
- v3（2026-12-23）：Round 2 修订：删 ATX 切分；fence 缩进上界/深层 list；`$$` 精确；`\[`/HTML 控制/多段脚注保护；定义形状校验/referenced-only/first-wins/容器单行/传递闭包/未收集→plain/单一文本；跨 gap moved 抵消；DP 顺序/相似度去标记/单对；focus 多 run/零侧/whitespaceOnly/表头/focusPartial/excerpt；位置章节栈+start；strictRoot 元数据+metaDiffHidden；摘要 locations/onlyMeta/other/metaUnavailable/fallback 中性/missing/删重试/改前改后/无空滚动区；root wrapper 冷滚/焦点；HTML 正则；tabs 定稿/wholeCompareNote 8 语；测试/种子/DCR/回滚/发布口径更新。待 Round 3 独立评审。
