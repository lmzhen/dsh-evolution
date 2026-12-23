# 版本差异「改动预览」— 块级改动渲染设计方案

- 版本：**v3.2**（v1→v2 Round 1；v2→v3 Round 2；v3→v3.1 Round 3；v3.1→v3.2 Round 3 delta 复核；§13 为本轮修订并**优先于前文冲突表述**）
- 日期：2026-12-23；基线源码 `e90dc4f81`；设计文档上一版 `d8e9dce76`；平台 `@deepseek-ai/dsh@0.3.0-rc.4`
- 状态：v3.2 待**极窄 delta 回查**（仅核 §13 是否闭合 delta 阻断项）；通过后实施。已实现并验收的是 `e90dc4f81` 阅读功能（未发布）；本设计尚未实施；包版本仍 0.76.0；3080 仍运行旧 0.76.0。
- 源码相对本仓库；上游源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`。

## 1. 目标、基线、用户假设

- 已实现（`e90dc4f81`，未发布）：主正文/历史正文默认平台 `MarkdownText` `body` 预览 + 原文；差异 `原文`（raw `+`/`−`，单 hunk 40 行/20k）与 `整篇对照`（两版 `history.body` 上下堆叠，不标改动行；每版最多 20,000 字素）。
- **首版当前行为**：`查看整篇新增` 默认仍是 `原文`；`整篇对照` 才走 `PreviewSingle` 单侧预览（`SkillDetail.tsx:193,202,210`；`SkillDetailReading.tsx:74,117-119`）。本轮首版默认 `整篇新增` 是第二项有意变化。
- 正常版本差异当前默认 `原文`（`reading.ts:13-16` `DEFAULT_DIFF_MODE='source'`，仅旧测试引用）。
- **本轮目标（C 端 PC）**：正常版本差异默认 **`改动预览`**：保守自包含 Markdown 片段呈现新增/修改/删除，带 `位置`、`改动处`（纯文本差异摘录）、白话摘要与 `涉及章节`；`两版正文`（原“整篇对照”）、`原文` 为次级一键可达。首版：有可渲染正文时默认 `整篇新增`、否则默认 `原文`；tabs `整篇新增 | 原文`（无 `两版正文`）；首版 `整篇新增` 不显示 raw `+a/−r` 统计。
- **不做**：逐行/词级渲染 Markdown diff、WYSIWYG/编辑、新渲染器/依赖、用户开关、`moved` 卡/章节跳转目录、本轮不做引用/脚注定义上下文渲染（见 §5.4 A″-refs）。
- **A″-refs（Round 3 架构推荐）**：本轮引用/脚注/方括号/定义卡整项 `plain`（原样显示 + focus + 一键 `两版正文`），**删除整层定义收集/形状校验/上下文追加**；普通 inline `[text](url)`/`![alt](url)` 正常渲染；代码内方括号不触发。引用上下文渲染后置为**切片 2**（DTO 不变、客户端零改动；证据驱动：真实语料 ref/footnote 改动卡占比有量 + 块上下文/定义收集反例全绿 + 独立评审）。C 端代价有限：卡片仍完整可见原文、focus 仍指出改动、`两版正文` 一键看排版。
- **两级回滚**：默认 flip 用 `DEFAULT_DIFF_MODES = { normal:'changes', first:'new' }` 独立常量/独立 commit；回滚=revert 该 commit（回到默认原文）；整功能回滚=revert 客户端提交（服务端 `changes` 可选字段可留，旧客户端忽略）；无数据迁移。

## 2. 方案（A′ + A″-refs）

| 方案 | 结论 |
|---|---|
| **A′ + A″-refs（推荐）** | `history.diff` 可选 `includeChanges`/`changes`；`HistoryPort.changePreview` **required**，`HistoryService` 委托 domain 保守片段 builder；客户端 `改动预览`；引用/定义退 plain。单请求、旧请求/旧响应零变化、rows 0、无新 op/路由/依赖；需 `DCR-CHANGES-01` |
| 引用上下文渲染（A′ 原 v3） | 后置切片 2：R2/R3 两轮实测证明手写在 domain 内的定义/引用层无法封闭（块起点/容器围栏/HTML/多行 title/转义/shortcut 回落）；本轮不做 |
| B 纯客户端 `history.body` 扫描 | 拒绝：20k 截断+去 frontmatter、2 次大请求、client 预算、拿不到元数据/完整 raw |
| C 两版正文+锚点 | 不满足“改动附近渲染”；`MarkdownText` 无源码映射；保留为 fallback/次级 |
| D 逐行渲染/`DiffBlock` | 拒绝：行非 Markdown 单元；`DiffBlock` 是源码行 diff |
| E 新 `history.changes` op | 契约面更大、旧宿主 `UNKNOWN_OP`、切原文需再取 diff；不选 |
| F 新渲染器/依赖 | 拒绝 |
| A‴ 整节级 | 不消除引用问题且“一节改一句扫整节”；保留为极端排期降级备选，非目标 |

## 3. 源码/预算事实（已回查，Round 3 更正）

1. `HistoryPort`（`routes.ts:38`）、`ApiDeps.history`（`:83`）、`rows/runtime.ts:64,86` 直传 `HistoryService`；实测**无任何 `ApiDeps`/`HistoryPort` 字面量测试 double**（routes.test 经真实 `apply()`），`changePreview` 可安全 **required**。`queryHistoryDiff`（`routes.ts:245-258`）；`optBool`（`op-kit.ts:52-57`）null→缺省、非布尔→`BAD_REQUEST`（HTTP 200 信封）；`run` 捕获异常。
2. **R01/R03**：新 `domain/history-changes/{scan,focus,diff,build}.ts` 只 import `shared/skilldoc.ts`/`shared/contract.ts`/本地；`domain/history.ts`(root) → `./history-changes/build.ts`；无回边；`platform` 不 import domain。
3. **G01 预算**：shared 2649/2712（余 63）；platform 3885/4000；**`routes.ts` 584/600 非空行（余 16）**；rows 1492/1500（**0 改动**）；domain 17868/30000；`domain/history.ts` 533/600；client 7830/10000；`ge80` 28/30；`tests.maxSpec` 922/1000（`platform/skill-provider.test.ts`）；`routes.test.ts` 706 行；`scripts` 29/30；`maxFile` 598（`vault/vault.ts`）。不改限额。
4. **冻结账本（更正）**：127 条 = ui-i18n 82、contracts 6（`authoring-limits/capabilities/contract/errors/frontmatter-block/frontmatter-locate`）、platform 9、rows 12、prompts 7、locale 8、entry 3。**`shared/skilldoc.ts` 不在账本**；`shared/frontmatter-block.ts`、`shared/contract.ts`、`platform/routes.ts`、全部 client 在账本；`domain/history.ts`/新 domain 不在。`API_LIMITS/API_ROUTES/API_ERROR_CODES` 被 `check-assets` 哈希，不可改。
5. **`readSkillDoc`**：合法/frontmatter-only/rich 返回 doc；无有效 frontmatter 块（未闭合/无 frontmatter/纯空白）返回 null；`---\n---\n   ` 仍返回 doc；`catalogInvalid = strict===null || unsafeValues.length>0 || platformStringSplit.length>0`（`unsafeValues` 如 `user-invocable:false`、`version:1.0` 不整份 fallback）；`strictFailed`/platformStringSplit → 元数据不可靠；`strictRoot` 由 strict 解析 `loaded` 透传（空块/空 YAML 给 `{}`）。
6. **平台渲染**：`MarkdownText` 只从当前 text 收集定义（first per identifier wins；定义节点自身不渲染；无定义 reference 退字面）；HTML 字面；math 支持 `$$` 与 `\[`；`$$a+b$$ is formula.` 是 inline 段落；`$$   ` 可开；`a = 1 \\]` 不是 `\[` 闭符；反引号围栏 info 含反引号则不是围栏；无源码/DOM 映射。

## 4. 数据契约与接线（`DCR-CHANGES-01`）

### 4.1 请求/缓存/接线

- `history.diff` 可选 `includeChanges?: boolean`；缺省/`false`/`null`（`optBool` 约定）→ 响应与现在逐字段一致（无 `changes` 键）；字符串/数字/对象等非布尔 → `BAD_REQUEST`（field `includeChanges`，HTTP 200 错误信封）；**校验位置在 `reqName`/`v` 校验后、读取 versions 前**（坏 include + 不存在 v → 先 BAD_REQUEST；首版+非布尔同样先报错）；首版（`againstEntry===undefined`）即使 true 也不返回 `changes`。
- `client/core/api.ts` `QueryParams['history.diff']` 加 `readonly includeChanges?: boolean`（1 行）；`q.skillDiff` params 不加；load 硬编码 `includeChanges: true`；key 加 `:c`（`skill.diff:<name>:<v>:<against>:c`）。
- `HistoryPort` **required**：`changePreview(oldRaw: string|null, newRaw: string): HistoryChangesData`；`HistoryService.changePreview` 委托 `buildHistoryChanges`（import `./history-changes/build.ts`，+3–4 行）；`rows/runtime.ts` 不改；routes 直接调用 `deps.history.changePreview(oldRaw, targetText)`，仅 `try/catch` → `{status:'fallback',reason:'error'}`；无“缺 port”分支。
- `queryHistoryDiff`：`oldRaw = againstEntry===undefined ? null : versionText(deps, againstEntry)`；`base = {v, against, ...diffFacts(deps, oldRaw ?? '', targetText, target.path)}`；若 `include && againstEntry!==undefined` → try/catch changes → `{...base, changes}`；否则 `base`。+≤8–10 非空行，实测 routes ≤596（硬限 ≤600）。
- `shared/contract.ts` DTO（≤18 行）+ `shared/frontmatter-block.ts`（`root`，~2 行）+ `shared/skilldoc.ts`（`strictRoot` + 透传，~4 行；**不入账**）；shared 目标 ≤2690/2712。

### 4.2 DTO（判别联合；唯一文本）

```ts
export type ChangeKind = 'added' | 'removed' | 'modified'
export interface ChangeFocus { old: string; new: string; clipped: boolean }
interface ChangeBase { kind: ChangeKind; oldSection?: string; newSection?: string; oldStart?: true; newStart?: true; heading?: true; focus?: ChangeFocus; whitespaceOnly?: true }
export type HistoryChange = ChangeBase & (
  | { mode: 'markdown'; oldText?: string; newText?: string; html?: true }
  | { mode: 'plain'; reason: 'refs'; oldText?: string; newText?: string }
  | { mode: 'omitted'; reason: 'large'; excerpt?: string }
)
export interface HistoryMetaChange { field: 'name' | 'description' | 'whenToUse'; old: string; new: string; hidden?: true }
export type HistoryChangesData =
  | { status: 'ready'; changes: HistoryChange[]; totalChanges: number; metaChanges: HistoryMetaChange[]; metaOtherChanged: boolean; metaTruncated: boolean; metaDiffHidden: boolean; metaUnavailable: boolean; reordered: boolean; truncated: boolean }
  | { status: 'fallback'; reason: 'too-large' | 'parse-failed' | 'missing' | 'error' }
export interface HistoryDiffData { /* existing… */ changes?: HistoryChangesData }
```

- `oldText/newText`：`markdown`=原片段（无定义追加）；`plain`=原片段；`omitted` 不传文本仅 `excerpt`（240 码点）；无 `oldRender/newRender`。
- `oldSection/newSection` plain 文本、单段 ≤120、路径 ≤240 码点；`oldStart/newStart` 仅“该侧首个非标题内容段”且无 section；`heading:true` 仅纯标题段（`涉及` 跳过；卡片位置照常）；`focus` 仅 modified 非 whitespaceOnly；`whitespaceOnly` modified 去空白相同（含 omitted）。
- `totalChanges`=抵消 moved 后完整卡片数；`changes.length`=可见；`truncated = changes.length < totalChanges`；`reordered` 仅“检测到精确 key 的 moved 抵消或纯重排”（`[A,B]→[B',A]` 改写+移动不置 true，限制写明）。
- fallback 仅 `{status,reason}`；首版无 `changes`；无参无 `changes` 键（`Object.hasOwn` 三态测试：无参/false/首版+true）。

## 5. 服务端模型（`domain/history-changes/{scan,focus,diff,build}.ts`）

只 import shared/本地；文件 <600 非空行、函数 <80 行；模块常量：`maxRawChars=200_000`、`maxLines=8000`、`maxSegments=1000`、`maxChanges=20`、`maxChangeChars=24_000`、`maxRenderableText=6000`、`excerptMax=240`、`focusMax=240`、`focusMaxRuns=3`、`focusContext=24`、`focusMaxLines=400`、`focusLcsMaxCells=200_000`、`focusUnitMax=80`、`sectionMax=120/240`、`metaMax=2000`、`maxPairCells=20_000`。输出长度按 code points（`codePointCount`/数组切片；测试 emoji）。`buildHistoryChanges` 顶层 try/catch 不抛。

### 5.1 fallback

| 条件 | 结果 |
|---|---|
| `oldRaw===null` | fallback `missing` |
| 任一侧 raw 码点 >200,000、行数 >8000、片段数 >1000 | fallback `too-large` |
| `readSkillDoc(oldRaw)===null` 或 `readSkillDoc(newRaw)===null`（无有效 frontmatter 块；`oldRaw===''` 亦走此） | fallback `parse-failed` |
| 其余（含 frontmatter-only、unsafe-only、strictFailed/platformStringSplit） | 正常正文 diff；元数据按 §5.6；不整份 fallback |
| 异常 | fallback `error` |

### 5.2 保守自包含片段（Round 3：`hasList`、转义、围栏 info）

- 输入 `doc.body`（LF）；去首尾空行；段内保留原始行（尾随空白/硬换行/缩进全保留）。无 ATX/setext 切分。
- **段级状态 `hasList`**：本段（非保护态）已出现 `^ {0,3}([-+*]|\d+[.)])\s+` 行 → true；不再用“首非空行是列表”。空行合并、围栏/数学/HTML/脚注的任意缩进保护都用 `hasList`。
- 保护态（跨空行，按顺序）：
  1. **围栏代码**：顶层开 `^ {0,3}(`{3,}|~{3,})`；`hasList` 时允许任意缩进（深层嵌套）；**反引号围栏开行要求 run 之后 info 不含反引号**（` ``` a`b ` 不是围栏；波浪号不限）；记录字符/长度/`openIndent`（前导空白列，tab=4）。闭合：同字符、长度≥open、行尾仅空白、缩进列 ≤（`hasList ? openIndent+3 : 3`）；未闭合到 EOF；内部空行不切（代码内缩进围栏不得当闭合）。
  2. **`$$` 数学**：开行去前导空白（列 ≤3，或 hasList 任意）以 `$$` 开头、run 恰 2 个 `$`，且去掉开头 `$$` 与尾随空白后本行不再出现 `$$` 才开（`$$a+b$$ is formula.` 不开；`$$   ` 开）；关闭：去尾空白后尾部 `$` run **恰为 2**，且其前一字符不是 `\` 也不是 `$`（`$$$`/`\\$$` 不闭，保守保持开态）；内部空行不切；未闭合到 EOF。
  3. **`\[` 数学**：开行去前导空白（≤3 或 hasList）以 `\[` 开头、去掉开头后本行无 `\]`；若开行后面再出现 `\[` 则不开；关闭：去尾空白后 `\]` 且 `]` 前紧邻**奇数**个反斜杠（`/(?:^|[^\\])(?:\\\\)*\\\]\s*$/`；`a = 1 \\]` 不闭）；空行不切；未闭合到 EOF。
  4. **HTML 注释/原始块**：`^ {0,3}<!--` 到 `-->`；`^ {0,3}<(pre|script|style|textarea)(\s|>|$)`（忽略大小写）到闭合标签；`<![CDATA[` 到 `]]>`；`^ {0,3}<\?` 到 `?>`；`^ {0,3}<!`（非注释/CDATA）到 `>`；内部空行不切。
  5. **多段脚注定义**：顶层 `^ {0,3}\[\^[^\]]+\]:` 开启；续行/空行后 ≥4 空格或 tab 缩进行并入；否则结束；不切内部。
- 空行（非保护）：当前段非空时 lookahead 下一非空行：
  - `hasList` 且下一行是列表项或以 ≥2 空格/tab 缩进 → 并入（松散/嵌套列表、列表内围栏/代码、引导句/标题后列表、`> q\n1. a\n\n1. b`、`[ref]: /url\n1. a\n\n1. b`、`<!-- c -->\n1. a\n\n1. b`、`说明：\n1. 甲\n\n1. 乙` 均同一段；编号/缩进保持整篇语义）。
  - 当前段是缩进代码（首行 ≥4 空格/tab）且下一行仍 ≥4 空格/tab → 并入。
  - 否则结束段；空行丢弃。
- 不变量：片段单独 `MarkdownText` 渲染与整篇对应连续行语义一致；合并优先于切分。测试：Round 3 全部反例（title/intro+松列表+4 空格续段/围栏/`$$`/`\[`/`<pre>`/脚注、`- item\n## sub`、`<div>\n## h\n</div>`、`\[` `\\]`、`$$` `\\$$`/`$$$`/单行/`$$   `、反引号 info、多段脚注、深层 list 围栏、setext、表格无管道体行、lazy quote、`- - -`、紧/松列表、CRLF/BOM、未闭合 fence）。平台解析器仅用于 **lab 差分脚本**（§7），`tests/**` 不 import mdast/math。

### 5.3 位置（与扫描同源；Round 3 H5/架构 M4/产品 H1/H2/M6）

- 仅**列 0 ATX** `^#{1,6}(?:[ \t]|$)` 建栈；跳过围栏/`$$`/`\[`/HTML 注释/pre/CDATA/脚注定义内；**跳过通用 HTML 块**（行 `^ {0,3}<[A-Za-z!/?]` 起到空行止；与 scan 保护态一致）；缩进 ATX、list/quote 内标题不建栈；setext 不建栈。
- 标题纯文本：去行首 `#`；**只剥 closing 序列 `[ \t]+#+[ \t]*$`**（`## C#`→`C#`）；链接/图片→文字；去反引号与 `**`/`__`/`~~`（不删单个 `_`/`*`，保 `my_skill_name`）；折叠空白；trim；单段 ≤120、路径 ` › ` 连接 ≤240 码点（超出加 `…`）。
- 每侧片段序列扫描（entry stack + `seenContent`）：
  - 收集段内列 0 ATX（保护/HTML 跳过）；`headingOnly` = 段内所有非空行都是这些 ATX 行；`startsSetext` = 首两非空行第二行匹配 `^ {0,3}(=+|-+)\s*$` 且首行非 ATX/HTML。
  - `headingOnly`：依次处理标题；每个先按 level 弹栈（`>= level`）；第一个的父路径（弹后、入栈前）= `section`；push；`heading:true`、`start:false`；最终栈更新。
  - 否则若首非空行是 ATX：处理该标题（弹/push）；`section`=当前栈路径；再处理段内其余标题更新栈；`start:false`。
  - 否则（首行正文/列表/引用/HTML/缩进）：`section`=entry stack 路径；`start = !seenContent && entryStack 为空 && !startsSetext`；再处理段内出现的标题更新栈（供后续段）；`seenContent=true`。
  - 无 section、非 start、非 heading → 无位置。
- 卡片：removed → `oldSection`/`oldStart`；added/modified → `newSection`/`newStart`（**绝不回退 old**）；有 section → `位置：{section}`；否则 start → `位置：开头`；否则不显示。`heading`：removed 取旧段 heading；added/modified 取新段 heading（modified 任一侧 heading-only 则 true）。
- `涉及章节`：从可见卡取 `removed ? oldSection : newSection`；跳过 `heading:true`、空、开头；去重 ≤6 + `…`。
- 测试：无标题三段改第 3 段（无位置）/第 1 段（开头）/文末新增（无位置）；setext-only 无位置；`前言\n# 标题` 单段（开头；后续段在标题下）；`## 安装/p/## 配置/p` 单段（位置安装，不按段末配置）；`## 已有` 后追加 `## 更新记录`（无位置）；`## C#`；删顶层标题+改正文（开头）；移到文首（无位置/开头）；list 内缩进标题不建栈；`<div>\n## h\n</div>` 不建栈；`heading` 卡不进 `涉及`。

### 5.4 匹配、moved 抵消、相似度、顺序（Round 3 E6/架构 M1/M2/协议 M1）

- **空行/边界先判**：`nonBlankLinesRaw(body)`（保留行尾空白的非空行序列）两版完全相同 → `changes:[], totalChanges:0, reordered:false`（元数据照算；`noBody` 摘要）；覆盖 `A\n\nB→A\nB`、`## H\n\ntext→## H\ntext`、紧↔松列表（0 卡 + 提示）；行尾空格/硬换行/缩进等行文本不同继续走 diff/`whitespaceOnly`。
- 精确 key = 片段原文；段间/文末空行不计。
- **纯重排**：多重集相同但序列不同 → `reordered:true`, `changes:[]`, `totalChanges:0`。
- **LCS** 精确 key（n,m≤1000；相等配对；否则 `L[i+1][j] >= L[i][j+1]` 前进 old，否则 new）。
- **moved 抵消（全篇全局）**：对去掉 LCS 锚点后的**全部未匹配 old/new**（跨 gap 合计）按 key 计数取 `min(oldCount,newCount)`，按出现顺序移除（抵消）；这些 key 不生成卡片、不参与 modified、不参与“单对”判定；`reordered=true`（若发生抵消或纯重排）。`[A,B,C]→[B,A]`：A 抵消、C removed（1 卡）+ reorderNote，无 modified；`[A,B,C]→[B,A,D]`：A 抵消、C removed + D added（2 卡）+ reorderNote。
- **gap 剩余 old/new 的 modified 配对与顺序**：各 gap 独立，按文档顺序输出（加权对齐 DP）：
  - **单对规则**：若该 gap 在**抵消前**原始未匹配 old/new 各恰 1 个（且未被抵消）→ modified（不看相似度；单标题改名、单段重写、单段加删行）；若抵消前不是 1/1，则配对仅当 `sim ≥ 0.2`；否则 removed/added。
  - DP：操作 `removed`（跳 old，0 分）、`added`（跳 new，0 分）、`modified`（配对，`1+sim` 分，仅允许时）；取最大分；tie：配对分最高则 pair；否则 `skipOld>=skipNew` 取 removed，否则 added；输出顺序为 DP 路径（文档序）。
  - `sim`：规范化去行首 `#`/列表/引用标记、去 `* _ ~ \`` 与空白后字符二元组 Dice；空/单字符相同=1 否则 0；`## 环境准备→## 常见问题` 得 0（多候选→removed+added）；`## 环境准备→## 环境准备好` 高；`[alpha,beta]→[beta edited]` removed alpha → modified beta；`[甲,乙]→[甲']` modified 甲 → removed 乙。测试钉死：单标题改名、单标题+正文重写、不相似标题+正文改写、`[A,B,C]→[B,A]`、`→[B,A,D]`、`→[B,A,C edited]`。
- `reordered` 只由精确 key 抵消/纯重排触发；`[A,B]→[B',A]`（改写+移动）为 added/modified/removed、`reordered=false`（限制写明）。片段内重排（列表/表格项互换）是 modified（不触发 reordered）。
- `totalChanges`=抵消后全部卡片数；`truncated`=可见<全部。

### 5.5 渲染模式（A″-refs）与成本

- **先判大小**：任一侧原片段码点 > `maxRenderableText=6000` → `mode:'omitted', reason:'large'`；modified 仍算 `focus`（非 whitespaceOnly）；added/removed 取该侧前 `excerptMax=240` 码点 + `…` 为 `excerpt`；成本=excerpt 码点；`whitespaceOnly` 先算（见 §5.6）并置 flag。
- **引用/方括号探测（保守）**：对原片段做 `maskCode`：掩掉围栏代码块（含内容）与行内代码 span（反引号 run 匹配；未闭合 backtick 视为字面不掩）；在掩码文本上：
  - 先移除**合法 inline link/image**：`!?[text](dest)`，dest 为非空、无空白/控制字符、括号配对（可含一层平衡括号）的 token（不支持 title；带 title 的 inline 会保守退 plain）；大小写/图片 `!` 均支持。
  - 剩余掩码文本若含 `[` 或 `![` → `mode:'plain', reason:'refs'`（覆盖引用式链接、shortcut、脚注、任务列表、定义、失效 inline `[note](see below)`、普通方括号/`[注意]`；宁可多 plain，不错渲染、不造链接/不注入）；定义-only 片段自然 plain；无 `[` → 继续。
  - 代码内 `dp[i][j]`/`[^1]`/`<div>` 不触发；合法 inline `[官网](https://…)`/`![图](https://…)` 正常 Markdown；自动链接 `<https://…>`/`<user@example.com>` 正常。
  - 不再收集定义/追加上下文/校验形状；无 `oldRender/newRender`；`oldText/newText`=原片段。
- **`html`**：掩码文本命中**已知 HTML 元素标签**（`details|summary|div|span|p|br|a|img|table|thead|tbody|tr|td|th|pre|code|kbd|sup|sub|mark|b|i|strong|em|ul|ol|li|blockquote|hr|h1-6|section|article|aside|figure|figcaption|del|ins|small|textarea|script|style|iframe|video|audio|picture|source|svg`，`</?tag(\s[^<>]*)?/?>`，忽略大小写）→ `html:true`（提示 `这里含 HTML 或尖括号标签，按原样显示`）；`<https://…>`/`<user@example.com>`/`<string>`/`<!--注释-->`/`<?…?>`/CDATA 不提示（注释按平台显示；真机验证）。
- `plain` 文案：`这一项含引用或脚注，这里按原样显示；「两版正文」里可以看到排版。`；`markdown` 照常渲染；`omitted` large；`reason:'refs'` 唯一 plain 原因。
- **成本/截断**：`cost = cp(oldText)+cp(newText)+cp(excerpt)`（focus/section/meta/base 不计入 24k）；按序装入，若 `used+cost > maxChangeChars=24_000` 且已装入 ≥1 → 停止；`maxChanges=20`；`truncated`；首条 ≤12,240 必入。响应上界（码点，约）：24k 文本 + 20×480 focus + 20×240 excerpt + 20×480 sections + meta ≤12k + base hunk（`diffFacts` 两侧各 ≤20,000 字素，码点可更大）≈ 100k 码点（UTF-16 可能更大）；文档列明。

### 5.6 `focus` / `whitespaceOnly` / `excerpt`（Round 3 M4/M5/M6）

- `modified`：先算 `whitespaceOnly`：原片段 `old!==new` 且去掉所有空白字符后相等 → true（即使 >6000/omitted；缩进、硬换行、尾随空格、行内空白差异）；`whitespaceOnly` 不输出 focus；客户端提示 `这一项的显示效果可能不同（只调整了空行或空白）。`；`omitted+whitespaceOnly` 同时显示空白提示与 large 文案，无 excerpt/focus。
- 非 whitespaceOnly 的 modified（含 large）算 `focus`：
  - 常量 `focusMax=240`、`focusMaxRuns=3`、`focusContext=24`、`focusMaxLines=400`、`focusLcsMaxCells=200_000`、`focusUnitMax=80`；`old/new` 各 ≤240 码点；最多 3 段差异 run，` … `（3 码点）连接并计入上限；任一截断/超 run/超上限 → `clipped:true`。
  - 行对齐：去公共前/后整行得 `oldMid/newMid`；行 LCS 仅在两侧行数 ≤400 且乘积 ≤200,000 时做；超限退“去公共前后缀 + 旧/新首 240 码点”，`clipped:true`；0 行侧输出 `''`（客户端只显示非空侧）；两侧皆空 → 不发 focus。
  - 单行（两侧各 ≤1 行）：拆句单元（`。！？!?；;` 与英文 `.` 后随空白）做 LCS；≤80 单元；每 run 带前后 ~24 码点上下文；run 间 ` … `；>80 单元 → 退字符公共前后缀差异段（前/后各 24 码点）并 `clipped:true`；单 run 用行内公共前后缀差异段；总 ≤240/侧。
  - 多行：行 LCS 找不同行 run（≤3，各带前后至多 1 公共行作上下文），run 间 ` … `；每侧 ≤240。
  - 表格：以**原片段**首两非空行判定表格（含 `|` + 分隔行）；改行 run 不含表头时，run 前加该侧表头行（截 80 码点）+`\n…\n`（总计入 240）；表头自身被改时不重复加、用各自旧/新表头；超限截断并 clipped。
  - `excerpt`（omitted added/removed）：该侧原片段前 240 码点 + `…`（若更长）。
- 客户端 `focus` 行：标签 `clipped ? 改动处（只摘录前一部分） : 改动处`；只显示非空侧：`改前：{old}` / `改后：{new}`（纯文本 `pre-wrap`，保留原始标记/空白）；`whitespaceOnly` 提示；`excerpt` 在 `改前`/`改后` 下；`large` 文案见 §6.4。
- 长修改卡减负：`isLongModified(oldText,newText)` = 任一侧 >800 码点或 >15 行（`newText/oldText` 均存在，按行计）；`modified` 且 `mode:'markdown'` 且长 → 默认只渲染 `改后` 全文；`改前` 全文放 `<details className="evo-change-before"><summary>查看改前全文</summary>` + `MarkdownDocument` 旧文本（默认折叠；focus 始终置顶）；短片段上下双份；added/removed 不变；plain/omitted 不折叠（plain 已 raw；omitted 仅摘录）。helper 纯函数；`changes.showBeforeFull`。

### 5.7 元数据（`strictRoot`，Round 3 E5/M2/L4）

- shared：`readStrictFrontmatter` 所有成功分支返回 `root: Readonly<Record<string, unknown>>`（空块/空 YAML → `{}`；`loaded` 为对象）；`SkillDoc.strictRoot?: Readonly<Record<string, unknown>>`；`readSkillDoc` 透传；`shared/skilldoc.ts` 不入账（仅预算），`shared/frontmatter-block.ts` 入账重基线。
- `strictFailed || platformStringSplit.length>0` → `metaUnavailable:true`，其余 meta 空/false；正文照常。仅 `unsafeValues` 不 unavailable。
- 否则（`strictRoot ?? {}`）：
  - `metaChanges`：`name, description, whenToUse` 比较 `frontmatter[field] ?? ''`；只输出变化；每值截 ≤2000 码点 + `…`；`metaTruncated` 仅实际输出被截；`hidden` per field = `old!==new && (cp(old)>2000 || cp(new)>2000) && prefix2000(old)===prefix2000(new)`；`metaDiffHidden = any(meta.hidden)`；变化在末尾如 old 2000A/new 2000A+B：new 截断 `A×2000…`，old 不截断 `A×2000`，前缀相同 → hidden true（不是比较带 `…` 输出）。
  - `metaOtherChanged`：`stableStringify`（对象 key 排序、数组保序、类型标签区分 string/number/boolean/null/NaN/Infinity/undefined）比较两版 `strictRoot` 去掉三个友好键后的结果；覆盖引号/流式/缩进/显式键、metadata 嵌套、allowed-tools、数组/数值/其他 mapping；注释/引号/键序纯格式不算设置变化；无 YAML 展示。

## 6. 客户端 UI

### 6.1 模式与交互

- `client/ui/markdown/changes.ts`（纯，无 React/平台运行时；import type DTO/`classifyDisplayBody`/`displayBodyText`）：
  - `FIELD_KEYS = { name:'changes.field.name', description:'changes.field.description', whenToUse:'changes.field.whenToUse' } as const`（**不得 `t('changes.field.'+field)`**）。
  - `DEFAULT_DIFF_MODES = { normal:'changes', first:'new' }`（默认 flip 只改这一行/commit）。
  - `resolveDiffModes(d: {against:number|null; hunks: readonly {newText?:string}[]; changes?: HistoryChangesData; truncated?: boolean})`：
    - `hunks.length===0` → `available:[], default:null`。
    - 首版：`kind = classifyDisplayBody(displayBodyText(d.hunks[0]?.newText ?? ''))`；`available:['new','source']`；`default = kind==='render' ? DEFAULT_DIFF_MODES.first : 'source'`（frontmatter-only/malformed/非 render → source；`new` 仍可选，切过去显示 `noRenderBody`）。
    - 正常 ready → `available:['changes','compare','source']`, default `DEFAULT_DIFF_MODES.normal`。
    - 正常 fallback/缺 `changes`：`reason==='missing'` → `available:['source']`, default 'source'；其他 → `available:['compare','source']`, default 'source'。
  - `summarizeChanges(data)` §6.3；`isLongModified`；flat 测试枚举。
- `VersionDiff`：`chosen` state + 派生 `effective`；hooks 全在早返回前；`rootRef` 挂**所有分支**外层 `<div>`（loading/failed/数据）；`useEffect(() => { if (ready) rootRef.current?.scrollIntoView({ block:'nearest' }) }, [ready])`（冷缓存首次打开也滚到可见）。
- `SkillHistory`：`lastTrigger` ref；diff/正文触发按钮记录 `e.currentTarget`；`open` 非空→null 时 `focus()` 回该按钮（保留现有 stale open 清理 effect）。
- 工具栏 `ReadingToggle` + `收起比较`。tabs：正常 ready `改动预览 | 两版正文 | 原文`；正常 fallback/缺 changes：missing `原文`（仅一个 tab 则可不渲染 toggle/或仅原文）；其他 `两版正文 | 原文`；首版 `整篇新增 | 原文`；`hunks===0` 无 tabs（首版空 raw→`reader.noBody`；正常→“这两个版本的正文没有差异。”）；首版 frontmatter-only/malformed → 默认原文（raw/统计），`整篇新增` 可切（noRenderBody）。
- 顶部：changes 摘要（无 raw `+−`）；首版 new 无 `firstVersionStat`；首版 source/正常 compare/source 保持现有 raw 统计；fallback 显示 raw 统计 + 中性提示；missing 的统计改为 `上一版内容缺失，以下按整篇新增显示：+{added} 行`（`missingStat`）；`hunks===0` 不显示 fallback 提示。`原文`/两版正文既有统计/截断提示保留。
- 请求（新会话冷开；body 可缓存）：正常 changes=1 diff+0 body；切两版正文才 +2 body（或缓存更少）；切回/原文 0；首版 renderable 默认 new=1 diff+1 body；首版 non-render 默认 source=1 diff+0；首版 source 1 diff+0；fallback 默认 source=1 diff+0；用户切两版正文再 +2；missing 无两版正文 tab。
- `PreviewSingle` 导出 + `regionLabel`（首版 `reader.newOnly`）；`ScrollRegion` 接收 label；`PreviewPair` label `reader.compare`（两版正文）；`PreviewChanges` label `reader.changes`；`PreviewDiff` 仅正常 compare（或保留兼容）；`reader.compare` 值 `两版正文`。

### 6.2 `改动预览` 组件（`SkillDetailChanges.tsx`）

- `ChangeSummary`（scroll 外）：按 §6.3；`role="status"` 可省；普通文本；无 raw `+−`/技术词。
- `PreviewChanges`：**仅当 `metaChanges.length + changes.length > 0`** 渲染 `.evo-changes-scroll`（`role="region" aria-label={t('reader.changes')} tabIndex={0}`；`max-height:min(70vh,720px); overflow-y:auto`）；无卡只出摘要（不留空可聚焦区）。
  - 元数据卡：字段标签 `t(FIELD_KEYS[field])`（名称/技能描述/适用场景）；普通项：`改前`/`改后`（纯文本 `pre-wrap`，无删除线；空值 `未填写`）；`hidden` 项：只显示一次新值（截断）+ 提示 `变化在未显示的部分，可到原文查看`（不并排两份）。
  - 正文卡（`changes` 顺序 `<article className="evo-change-card">`）：
    - 头：tag `新增/修改/删除`；位置：removed → `oldSection`/`oldStart`；added/modified → `newSection`/`newStart`（不回头取 old）；有 section → `位置：{section}`；否则 start → `位置：开头`；否则不显示。
    - `whitespaceOnly` → 提示 `这一项的显示效果可能不同（只调整了空行或空白）。`
    - `focus`（modified 非 whitespaceOnly）→ 标签 `clipped ? 改动处（只摘录前一部分） : 改动处`；只显示非空侧 `改前：{old}`/`改后：{new}`（纯文本 `pre-wrap`）。
    - `mode:'markdown'`：`html` → 提示 `这里含 HTML 或尖括号标签，按原样显示`；removed 仅改前、added 仅改后、modified 默认上下双份（旧 `.evo-change-old` 上、新 `.evo-change-new` 下；左 2px `--evo-danger-line`/`--evo-accent-line` + 文本标签 `改前/改后`）；长 modified（`isLongModified`）→ 新全文默认显示、旧全文在 `<details className="evo-change-before"><summary>{t('changes.showBeforeFull')}</summary><MarkdownDocument old/></details>`；每侧 `MarkdownDocument`（labels useMemo；独立 ErrorBoundary/`reader.renderFallback`）；`min-width:0`/`overflow-wrap:anywhere`。
    - `mode:'plain'`：`改前`/`改后` 下 `<pre className="evo-codeblock">` 原片段（有 focus 则先显示）；提示 `这一项含引用或脚注，这里按原样显示；「两版正文」里可以看到排版。`
    - `mode:'omitted'`：modified 有 focus 则显示；whitespaceOnly 提示；added/removed 在 `改前`/`改后` 下显示 `excerpt`；文案 `这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版正文也可能只显示前一部分。`
- 不做未改内容/并排/词级高亮/章节跳转；`两版正文` 为顺序/全文核对入口（每版最多 20k 字素，文案如实）。

### 6.3 摘要状态机（纯 `summarizeChanges`；服务端只给事实）

`ready` 输入；用独立条件/明确 else-if（**不再有 onlyMeta/onlyOtherSettings**）：
1. 正文：`totalChanges>0`：未截断 → `正文共 {n} 项变化` + 非零 `新增 {a} 项`/`修改 {m} 项`/`删除 {r} 项`；截断 → `正文共 {total} 项变化，当前显示前 {shown} 项；其余请看原文或两版正文（长文也可能只显示前一部分）`（不列子计数）。
2. `涉及章节`：locations 非空 → `涉及章节：{paths}`（截断时 `当前显示涉及章节：{paths}`）；paths 用 `locationSep`（zh/ja `、`，其他 `, `）；≤6 + `…`。
3. 元数据独立：`metaChanges.length>0` → `技能信息已更新`；`metaOtherChanged` → `其他设置也有更新，原文可查看`；`metaUnavailable` → `开头的技能信息这里没法比较（写法没能解析），有没有变化请到原文查看；其他设置也一样。`；`metaTruncated`/`metaDiffHidden`：hidden 优先 → `技能信息较长，变化在未显示的部分，可到原文查看`；否则 truncated → `技能信息较长，只显示前一部分，可到原文查看`。
4. 重排：`reordered`：`totalChanges===0 && changes.length===0` → `正文只调整了内容顺序，文字没有改；顺序可看「两版正文」或「原文」（长文只显示前一部分）。`；否则附 `另有内容只换了位置`。
5. `noBody`：仅当 `totalChanges===0 && changes.length===0 && metaChanges.length===0 && !metaOtherChanged && !metaUnavailable && !reordered` → `改动预览里没有可见变化（可能只改了空行、换行、列表间距或技能信息的写法/格式）；逐行差异请看原文`。
- fallback（VersionDiff）：无 `改动预览` tab；默认全 `source`（`too-large`/`parse-failed`/`error`/缺 changes）；`missing` 仅 `['source']`；提示：`too-large`/`parse-failed`/`error`/缺 changes → `这里无法显示改动预览；可在「两版正文」或「原文」查看（长文只显示前一部分）。`；`missing` → `上一版内容缺失，无法比较；以下按整篇新增显示（长文只显示前一部分）。`；**无重试按钮**；`hunks===0` 不显示提示；missing 统计见 §6.1。
- 测试：全部组合（仅 other、metaUnavailable-only、metaUnavailable+正文、metaChanges+reorder、reorder+other、metaTruncated vs metaDiffHidden、noBody、locations、fallback 各 reason、首版 renderable/non-render/空、缺 changes）。

### 6.4 文案（新 8 语 `i18n/catalog/changes.ts` + `reading.ts` 改值；`target/pages` 原样）

- tabs：`改动预览`/`Changes`/`Änderungen`/`Изменения`；`两版正文`/`Both versions`/`Beide Versionen`/`Обе версии`；`整篇新增`/`First version`/`Erste Version`/`Первая версия`；`原文` 沿用现有 `Source`/`Quelle`/`Исходник`。
- `reading.ts` 改 8 语值：`reader.compare`（两版正文）、`reader.wholeCompareNote`（重写：这里把两版正文上下排在一起，不标出改了哪几行；每版最多显示前一部分；原文按行标出差异，改动超过上限也只显示前一部分。无“整篇对照/Whole-document view/全文比較”）、`reader.previewSame`（“技能信息、换行或空行”）；新增 `reader.firstVersionInfoHint`（开头的技能信息请看原文。）。
- `changes.*`（约 34 键）：`total`、`totalPartial`、`added/modified/removed`、`locations`（涉及章节：{paths}）、`locationsPartial`（当前显示涉及章节：{paths}）、`locationSep`、`meta`（技能信息已更新）、`otherSettings`（其他设置也有更新，原文可查看）、`metaUnavailable`、`metaTruncated`、`metaDiffHidden`、`metaFieldHidden`（变化在未显示的部分，可到原文查看）、`noBody`、`reorderedOnly`、`reorderedNote`（另有内容只换了位置）、`fallback`、`fallbackMissing`、`missingStat`（上一版内容缺失，以下按整篇新增显示：+{added} 行）、`large`（这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版正文也可能只显示前一部分。）、`before`（改前）、`after`（改后）、`place`（位置：{path}）、`start`（开头）、`focus`（改动处）、`focusPartial`（改动处（只摘录前一部分））、`whitespaceOnly`（这一项的显示效果可能不同（只调整了空行或空白）。）、`plainRefs`（这一项含引用或脚注，这里按原样显示；「两版正文」里可以看到排版。）、`htmlNote`（这里含 HTML 或尖括号标签，按原样显示）、`showBeforeFull`（查看改前全文）、`notSet`（未填写）、`field.name/description/whenToUse`（名称/技能描述/适用场景）。
- 8 语非空/占位符一致/非 ja·zh 无汉字；英文标签式计数（`Body changes: {n}`/`Added: {n}`/`Modified: {n}`/`Removed: {n}`）；标签/主要摘要长度断言；`grep 整篇对照|Whole-document view|全文比較` 在 src/docs/README 归零（历史 audits 保留+加注）；母语审校/en/de/ru 截图仍未验证（发布前补/书面接受）。
- `noBody` 用“改动预览里没有可见变化…”；`whitespaceOnly` 用“显示效果可能不同”；`plainRefs` 指向两版正文；`large` 指向两版正文。

## 7. 结构、预算、DCR、测试

- 新增 domain：`domain/history-changes/{scan,focus,diff,build}.ts`（无 defs；只 import shared/本地；函数 <80、文件 <600）。
- 改服务端/共享：`shared/contract.ts`（DTO ≤18 行）、`shared/frontmatter-block.ts`（`root` ~2 行；入账）、`shared/skilldoc.ts`（`strictRoot` ~4 行；**不入账**）、`platform/routes.ts`（`HistoryPort.changePreview` required + handler/try-catch ≤10 行；≤600）、`domain/history.ts`（委托 ~4 行）；`rows/runtime.ts` 不动。
- 改客户端（入账）：`client/core/api.ts`（+includeChanges）、`queries.ts`（key `:c` + includeChanges true）、`ui/markdown/reading.ts`（删过时 diff 常量）、`workbench/pages/SkillDetail.tsx`、`SkillDetailReading.tsx`（导出 `PreviewSingle`/`regionLabel`/`ScrollRegion`）、`i18n/catalog/reading.ts`（compare/wholeCompareNote/previewSame/firstVersionInfoHint）、`i18n/index.ts`、`styles/extra.css.ts`（新 `.evo-changes-scroll`、`.evo-change-*`、`.evo-change-before` 等；只用 `--evo-*`，无 raw hex/`!important`/transition）。
- 新增客户端（入 ui-i18n）：`workbench/pages/SkillDetailChanges.tsx`、`ui/markdown/changes.ts`、`i18n/catalog/changes.ts`。
- 不改：`API_LIMITS/API_ROUTES/API_ERROR_CODES`、旧 diff 字段/算法、`bodyViewOf`、`history.body`、`MarkdownDocument.tsx`、写路径/DB、`rows`、G05/G02、发布锁/expiry/gen-registry。
- 预算：shared 2649+~24 ≈2673/2712；platform 3885+~10；rows 不动；domain ≈19000/30000；client ≈8300–8500/10000；total <48000/50000；`ge80` 28/30 不增（全部函数 <80；`PreviewChanges`/`buildHistoryChanges` 拆小）；新 spec 各自 <1000；`routes.test.ts` 706+≤40 <1000；scripts 29 不增。实施后 `verify-budget --typescript <overlay TS>` 实测。
- **DCR-CHANGES-01**（lab 一次性脚本，不入库/不占 scripts）：冻结重基线：`shared/contract.ts`、`shared/frontmatter-block.ts`（contracts 6 不变）、`platform/routes.ts`（platform 9）、`client/core/api.ts`、`queries.ts`、`SkillDetail.tsx`、`SkillDetailReading.tsx`、`ui/markdown/reading.ts`、`styles/extra.css.ts`、`i18n/index.ts`、`i18n/catalog/reading.ts`（ui-i18n）；新增 3 client 入 `ui-i18n`（82→85）；账本 127→**130**；`shared/skilldoc.ts` 不入账；`allowedPaths={dcr:'DCR-CHANGES-01',paths:[]}`；`scope.version=0.76.0`；`check-freeze` + `check-assets`（三常量不动）绿；G05 `client.files` 82→85（checks 12 不变）；G06 259/95/0；G07 25/25。
- 测试（`tests/**` 不 import mdast/math）：`tests/domain/history-changes-scan.test.ts`（Round 3 全部片段反例/`hasList`/转义/围栏 info/多段脚注/HTML/位置章节栈/start/heading/`C#`/HTML 块/首行定位）、`-focus.test.ts`（多 run/零侧/表头/上限/whitespaceOnly/长段落两处/列表 10 项/clipped/emoji）、`-diff.test.ts`（nonBlank 行为 0 卡/纯重排/全局 moved 抵消/单对原始 gap/相似度去标记/DP 顺序/重复 key/`[A,B,C]→[B,A,D]`/`→[B,A,C edited]`/标题案例/截断/成本）、`-build.test.ts`（全链路/fallback 各 reason/metadata strictRoot/hidden/metaUnavailable/metaOtherChanged/metaDiffHidden/refs plain 反例/inline link 放行/代码方括号/HTML 白名单/large/excerpt/focus/positions/成本/码点/try-catch）；`tests/platform/routes.test.ts`（真实 `boot()`：无参/false/null/首版+true `hasOwn changes=false`；include true ready；非布尔在 v 校验后 BAD_REQUEST；首版不返回；missing/parse-failed fallback；throw stub → 200+raw+fallback error；真实 `HistoryService` 接线）；`tests/client/changes.test.ts`（flat：modes 首版 renderable/non-render/空/正常 ready/fallback 各 reason/missing；摘要全组合；isLongModified；8 语动态键 FIELD_KEYS+全部 changes/reader 键；长度；无旧名）；`reading.test.ts` 更新（删 DEFAULT_DIFF_MODE 断言）。
- **lab 差分脚本**（不进 `tests/`）：`audits/skill-changes-preview/evidence/scripts/diff-oracle.mjs`，在 upstream 内用 mdast+gfm（非 math）对片段/种子对照块结构；math/HTML 由真机 `MarkdownText` DOM 对照；结果 `evidence/differential.json`（含 E1–E4/H1 反例）。

## 8. 真机验收（隔离 rc.4 + Chrome，克隆 3080 home；不碰 3080）

- 种子（保留 reading-*；补 `changes-*`）：
  - `changes-edit`：修改段落、增改代码、删段、新增节；含一个无标题短技能（3 段）与引导句+列表。
  - `changes-items`：30 项紧凑列表改 1 项；表格远列长单元格改 1 格；长代码改 1 行；长段落改 1 句；列表/表格/代码加/删一行；引导句/标题 + 松散有序列表 + 4 空格续段/4 空格围栏；`A\n\nB→A\nB`、`## H\n\ntext→## H\ntext`、紧↔松、尾随空格、硬换行；30 项改 10 项（clipped）；无标题多段改第 1/3 段。
  - `changes-meta`：仅 description/whenToUse；仅 allowed-tools；`metadata.hermes.tags` 嵌套；description+other；`strictFailed` YAML；`user-invocable:false`/`version:1.0` unsafe-only；引号/流式/缩进键只改 description；`metaTruncated`/`metaDiffHidden`（末尾变化/同前缀）卡与摘要；only-other；metaUnavailable-only；metaUnavailable+正文；meta+reorder。
  - `changes-refs`：普通引用/脚注/shortcut/图片/任务列表/纯定义/失效 inline `[note](see below)`/代码 `dp[i][j]`/行内 `` `[^1]` ``/缩进代码定义/HTML 注释内定义 → 正常 inline link 渲染；引用样 plain + focus + 指向两版正文；`plainRefs` 文案；`dp[i][j]` 高亮不 plain。
  - `changes-md-edge`：`\[…\]` 多行、`a = 1 \\]`、`$$a+b$$ is formula.`、`$$   `、`$$$`/`\\$$`、list 内缩进标题、`<div>\n## h\n</div>`、4 空格 ``` 在代码内、` ``` a`b `、深层 list 围栏、引导句+列表+续段、setext 多行、`<!--注释-->`/`<details>`（提示仅元素标签）、`<string>`/`<https://…>` 不提示。
  - `changes-reorder`：纯重排两节互换；`[A,B,C]→[B,A]`、`→[B,A,D]`、`→[B,A,C edited]`；单标题改名（`## 环境准备→## 常见问题`）→modified；标题改名+正文重写→标题删+增/正文 modified；`## 安装→## 排查` 单标题；`[A,B]→[B',A]` 限制；纯重排+meta/other。
  - `changes-large`：>6000 修改块（focus+large）；新增 >6000（excerpt）；删除 >6000（excerpt）；>6000 仅空白（whitespaceOnly+large 提示）；大块在 20k 字素后；2×6000 长块带引用（只 plain 文本，成本）；长修改卡折叠（30 项列表/30 行表格/100 行代码/5k 段落：`改前` 折叠、`focus` 可见）。
  - `changes-huge`（>1000 段→too-large，默认原文+中性提示，无两版正文自动切；用户可切）；`changes-many`（25 处→前 20 项 + 涉及章节；标题卡不进涉及）；`changes-missing`（旧内容不可读/hash null→仅原文 tab、missing 文案/统计、无重试；若难以构造则路由/单测 + 验收 stub）；`reading-demo`（metadata-only、frontmatter-only、malformed、long 420 段正常、whitespace 邻接 fallback、`changes` absent 旧宿主 fallback）；`reading-edge` 首版（frontmatter-only → 默认原文、整篇新增 tab 可切→noRenderBody）；`reading-insert` 首版默认整篇新增（renderable；1 diff+1 body；无 raw 统计）；首版空 raw 无 tabs + noBody。
- 断言：默认/tabs/modes（含首版非 render 默认 source）；摘要全部组合（only-other/metaUnavailable-only/onlyMeta 已删除/meta+reorder/metaTruncated vs metaDiffHidden/涉及跳过标题/`noBody`/fallback 中性/missing）；`改前/改后/改动处/位置/开头`；无技术词/旧名/raw YAML；focus 四类/多 run/表格远列/零侧/whitespaceOnly/长卡折叠；refs plain 与 inline link/code 不 plain；HTML 提示白名单；位置反例（无标题第 3 段、删标题+改正文、移到文首、单段多标题、`C#`、HTML 块、同级追加）；diff 反例（`[A,B,C]→[B,A]` 1 卡、`→[B,A,D]` 2 卡、单标题改名 modified、标题+正文重写、`[alpha,beta]→[beta edited]` 顺序、空行边界 0 卡）；large/excerpt/whitespaceOnly；首版/空/无差异/frontmatter-only/malformed；`两版正文`/`原文`/主阅读回归（旧 30 项改写为 firstNew/firstSource 等，不删测）；冷缓存折叠线下首开滚动可见、关闭焦点回触发按钮、键盘 Tab/Shift+Tab/PageDown、800×900 必测、390 smoke、暗色/16px 覆盖新卡片/摘要/focus/plain/large/折叠/工具条、20 卡 longtask、服务端 1000 段/200k 压测记录（P95 目标 ≤1s；超限调阈值回评审）、请求计数（冷/缓存）、console/runtime error 0；截图（edit/focus/refs-plain/large/excerpt/many/reorder/meta/fallback/首版/折叠/800/暗色/16px）。
- 验收后停 3127；3080 不动；证据脱敏入 `audits/skill-changes-preview/evidence/`。

## 9. 门禁/文档/发布/阶段

- 门禁：overlay `ci-overlay`/`build-lib`（gen/tsc -b/tsdown/build-client external 不变、无新依赖）、全量测试、G01–G07（G05 12 live checks/文件数 85、G06 259/95/0、G07 25/25）、`verify-budget --typescript` 实测、freeze（`DCR-CHANGES-01`，账本 130）、`check-assets`；G08–G12 不跑/不声称（不发布）。
- 文档：`docs/features.md`、`packages/evolution/README.md`、`DCR-CHANGES-01.md`、`IMPLEMENTATION-AND-ACCEPTANCE.md`、证据；旧 `audits/skill-history-markdown/IMPLEMENTATION-AND-ACCEPTANCE.md` 顶部加历史口径说明；统一“已实现并隔离验收、未发布”；3080 仍 0.76.0；不称已上线。
- 发布：仍不发布 0.77.0；版本锁/expiry/gen-registry/tag 不动；G08–G12/fresh/3080 升级待后续批准（npm 指纹）。
- 阶段：**Phase A 服务端/共享**（DTO + `strictRoot`、domain 四文件、HistoryService 委托、routes required port、domain/route 测试、G01/G02/G03/G06/G07、overlay build）→ **Phase B 客户端**（api/queries/reading/changes.ts/PreviewChanges/SkillDetail/Reading/i18n/styles/测试、flat/overlay build、DCR 重基线）→ **Phase C 真机/门禁/文档**：功能验收全部反例/回归（默认可先 source，全绿后 flip `DEFAULT_DIFF_MODES` 为 changes/new 并重跑默认/flip 断言；flip 独立 commit）；全绿后提交；不发布。门槛：§8 全通过（含 refs-plain/large/长卡/无标题位置/标题改名/冷打开/800/暗色/16px/性能）；任一失败先修，不 flip/不发布。

## 10. 验收清单（实现后逐条判）

- [ ] DTO/接线：无参/false/null 无 `changes` 键且旧字段不变（`hasOwn`）；首版无；非布尔在 v 校验后 BAD_REQUEST；`HistoryPort.changePreview` required；真实 boot 接线；throw stub → 200+raw+fallback error；`q` key `:c`/硬编码 true；`api.ts`；routes ≤600、rows 0；shared 预算；DCR 账本 130/ui-i18n 85/skilldoc 不入账。
- [ ] 片段器：`hasList` 列表反例全过；E1–E4/围栏 info/转义 `\[`/`$$`/`\\]`/多段脚注/HTML/深层 list；真实 MarkdownText/差分脚本；不切 ATX；不承诺单语义块。
- [ ] 位置：HTML 块跳过、start 首内容、按侧、heading、首行定位、`C#`、无标题/删标题/文首/单段多标题/同级追加/setext；`涉及` 跳过标题/开头/去重/≤6/截断。
- [ ] diff：nonBlank 行相同→0 卡（`A\n\nB`/紧松）；纯重排；全局 moved 抵消；单对原始 gap；相似度去标记/DP 顺序；单标题改名/标题+正文重写/不相似标题+正文；`[A,B,C]→[B,A]` 1 卡、`→[B,A,D]` 2 卡；重复 key；`reordered` 精确定义；截断/成本/首条。
- [ ] refs/plain：掩码代码；合法 inline link/image 放行；引用式/shortcut/脚注/任务/定义/失效 inline/方括号→plain；`dp[i][j]`/`[^1]` 代码内不 plain；plain focus/文案；无 defs 层/无 oldRender；HTML 标签白名单/自动链接/泛型/注释不提示；`<details>`/`<div>` 提示。
- [ ] focus/whitespaceOnly/长卡：多 run/零侧/表头/上限/裁剪/英文句点/emoji；单行两处/列表 10 项/表格远列/代码行；`whitespaceOnly` 行内与 large 先算；`excerpt`；`isLongModified` 折叠 `改前`、`focus` 置顶；large 文案；`[A,B]→[B',A]` 限制。
- [ ] 元数据：`strictRoot` 全分支 root、空块归一；`metaOtherChanged`（引号/流式/缩进/只改 description 不误报；metadata/allowed-tools/数组/数值/其他 mapping 报）；`unsafeOnly` 正常；`strictFailed`/split→metaUnavailable；`metaTruncated`/`hidden` per field（末尾变化/同前缀/2000 边界）；`metaDiffHidden` 卡只一份 + 摘要 else-if；`技能描述`/未填写；无 YAML。
- [ ] 摘要/文案：全组合（无 onlyMeta/onlyOther）；`涉及章节`；`noBody`；`reorderedOnly` 含 meta；fallback 中性/missing 专用/无重试/`hunks===0` 无提示；tabs `改动预览|两版正文|原文`、首版 `整篇新增|原文`；`改前/改后/改动处/位置/开头`；`两版正文`改名与 `wholeCompareNote`/`previewSame`/`firstVersionInfoHint` 8 语；grep 旧名零；长度/动态键/无汉字。
- [ ] UI/交互：首版 renderable→new、non-render→source、空→无 tabs；首版 new 无 raw 统计；`PreviewSingle` regionLabel；各区域 label；root wrapper/ready effect 冷开滚动；关闭焦点回位；无卡无滚动区；长卡折叠；missing 仅原文；800/暗色/16px/键盘/20 卡 longtask/服务端压测/请求计数（冷/缓存）。
- [ ] 回归/门禁/文档/发布：`两版正文`/`原文`/主阅读/历史正文/相同/截断/首版入口按新默认改写；overlay build/tests/G01–G07/budget/freeze/check-assets；DCR 独立文档；文档/README/历史注记/证据/无敏感；不发布 0.77.0、3080 未动、3127 停；默认 flip 独立 commit/回滚两级。

## 11. 已知限制/未验证/待 delta 复核重点

- 引用/脚注/方括号卡本轮 plain（不渲染引用上下文）；合法 inline link/image 正常；`[注意]`/任务列表等凡含方括号（非合法 inline）会 plain（宁可多 plain，不错渲染）；切片 2 后置。
- 不做逐行/词级高亮、WYSIWYG、`moved` 卡/章节跳转目录；`focus` 纯文本摘录（原始标记/空白可见）；标题改名：单标题段必 modified，多候选相似才 modified 否则删+增；`[A,B]→[B',A]` 改写+移动不置 reordered；片段内加删行/重排按 modified；`A\n\nB→A\nB`/紧松列表 0 卡 + noBody；`whitespaceOnly` 仅行文本差异；8,000 行 large focus 有上限/裁剪；表格表头上下文截 80；英文句点拆分；`<string>` 等非 HTML 标签不提示；`<!--注释-->` 真机显示按平台（不提示）。
- 保守片段可较粗；`hasList` 合并可能把引导句+列表并成一段（标题/正文无空行同段）；setext/缩进 ATX/容器内标题不建栈（无位置/父位置近似）；HTML 块/注释/pre/脚注保护为启发式，需真机夹具与 lab 差分；`\[`/`$$` 转义规则保守保持开态可能过并；脚注定义内再引用/脚注重复 id 仅影响 `两版正文`（平台限制）；`oldText/newText` 不追加定义，无重复 id 新问题。
- 响应上界 ~100k 码点（UTF-16 可能更大）；20 卡 longtask/服务端压测未测；真实语料 ref/plain/大块/无标题/长列表占比未量化（59 本地技能仅参考）；8 语母语审校/en/de/ru 截图未做（发布前补/书面接受）；旧宿主 skew 未真机；旧 30 项按新默认改写。
- 发布：仍不发布 0.77.0；G08–G12/fresh/升级待后续；3080 仍 0.76.0；v3.1 与本功能均未上线。
- **delta 复核重点**：Round 3 阻断项（`hasList`、A″-refs 封口、`\[`/围栏 info、位置 H1/H2/heading/首行、单对原始 gap、全局 moved、空行 0 卡、required port、meta hidden/strictRoot 全分支、摘要独立、missing 仅 source/统计、首版 non-render 默认、长卡折叠、两版正文、DCR 账本更正）是否真正落回且无新阻断反例；预算/测试/验收是否可落地；是否可进入实施（无需再全轮）。

## 12. 变更记录

- v1（2026-12-23）：初稿；Round 1 三透镜 `adopt with changes`。
- v2：Round 1 修订；Round 2 三透镜 `adopt with changes`。
- v3：Round 2 修订；Round 3 三透镜：产品 `sound with fixes`、协议/架构 `adopt with changes`（无拒绝）。
- v3.1：Round 3 修订：A″-refs 删除定义/引用层；`hasList`；`\[`/`$$`/围栏 info/转义；位置重写（HTML 块/首内容/按侧/heading/首行/C#）；全局 moved 抵消/单对原始 gap/DP；空行 0 卡；`whitespaceOnly`；focus 上限/多 run/表头/长卡折叠；`strictRoot` 全分支/hidden per field/metaDiffHidden 前缀；摘要独立/删除 onlyMeta、onlyOtherSettings；`两版正文`；fallback 全 source/missing 仅 source/统计改写；首版 non-render 默认 source；`PreviewSingle` regionLabel/firstVersionInfoHint；HTML 白名单；`DEFAULT_DIFF_MODES`；`changePreview` required；DCR 账本更正；lab 差分；测试/种子/限制全量更新。
- v3.2（Round 3 delta 复核修订；本 §13 优先于前文冲突处）：见 §13。
- v3.3（delta 回帖修订；§14 优先于前文/§13 冲突处）：见 §14。

## 13. v3.2 — delta 复核修订（优先于前文）

以下为 Round 3 三位 delta 评审（协议/架构/产品均 `sound with fixes`）的局部规则修正；不改 DTO 结构（仅加 `bodyChanged` 字段）、不改接缝/预算主体，仅修正片段器/位置/引用掩码/首版判定/noBody/文案与种子，之后做一次极窄 delta 回查。

### 13.1 片段器（协议/架构 delta B1/B2）

1. **列表项判定包含 bare 标记**：`isListLine = /^ {0,3}([-+*]|\d+[.)])(?:[ \t]+|$)/`（`1.`、`10.`、`-`、`-\tx` 空项也置 `hasList`）；空行合并仍 `hasList && (下一非空行为列表项 || 以 ≥2 空格/tab 缩进)`；补 `1.\n\n  1. 乙`、`10.\n\n1. a`、`-\n\n-\tx` 反例。
2. **保护开行不再用 hasList 任意缩进**：围栏、`$$`、`\[`、HTML 注释/pre/script/style/textarea/CDATA/PI/声明、脚注定义的开行一律只认 `^ {0,3}`（顶层）；列表内 4+ 空格的缩进块由 `hasList` 的“跨空行并入”整段保留（渲染等同整篇），不再开跨空行保护态。避免把列表内缩进代码里的假 ```` ``` ````/`$$`/`<pre>`/`<!--` 当保护到 EOF（B2a）。
3. **列表内围栏容器感知**：`^ {0,3}` 围栏开行若此时 `hasList` 且缩进 >0 → 记 `listFence`，`openIndent` = 开行缩进；闭合要求同字符、长度≥open、行尾仅空白、缩进列在 `[openIndent, openIndent+3]`；顶层围栏闭合缩进 ≤3。若保护中遇到缩进**小于**当前 `openIndent` 的围栏行（如列表内 2 空格围栏遇到 col0 ```` ``` ````）：不闭合，按**新的开行**处理（替换状态；col0 即顶层开行，未闭合到 EOF）→ 与平台“列表内 code + 顶层未闭合 fence”一致（B2b）；遇到 indent > `openIndent+3` 的围栏行视为内容。
4. **`$$`**：开行（≤3 空格）`$$` run 恰为 2，去掉开头 `$$` 与尾随空白后本行不含 `$$`；**向前 lookahead 找到合法闭合行才开**（否则不开，不吞尾）；闭合行：trim 后尾部 `$` run 恰为 2，其前连续反斜杠数为**偶数**（`\\$$` 闭合、`\$$` 不闭；`$$$` 不闭）；`$$ 表示…`/`$$` 无闭合→不开；单行 `$$a+b$$ is formula.` 不开。
5. **`\[`**：开行（≤3 空格）`\[`，去掉开头后本行无 `\]` 且不再出现第二个 `\[`；**lookahead 找到合法闭合行才开**；闭合：trim 后以 `]` 结尾，其前连续反斜杠数为**奇数**（`\]`/`\\\]` 闭；`\\]` 不闭）；无闭合→不开。
6. **脚注保护态（B2）**：
   - 空行：仅当其后首个非空行**不以 ≥4 空格/tab 缩进**时才结束脚注态/片段；否则并入空白与后续行。
   - 非空行：仅当它是**新的跨空行保护起点**（围栏开行 / `$$` 开行 / `\[` 开行 / HTML 注释或 pre|script|style|textarea / CDATA / PI / 声明 / 新的 `^ {0,3}\[\^n\]:` 定义）才结束当前脚注段并按新起点重新分派；其余非空行（含惰性续行 `second`、`> q`、`1. a`、`===`/`---`、缩进 `<pre>`/`$$`/`\[` 等）留在脚注内；列表项行照常置 `hasList`；嵌套 `[^n]:` 另起片段。补 `[^1]: first\nsecond\n\n    third`、`[^1]: note\n1. a\n\n1. b`、`[^1]: note\n```\ncode\n\nmore\n````、`[^1]: a\nb\n===\n\n    x`、`[^1]: a\nb\n---\n\n    x`。
7. 片段/位置共用同一份 **line facts**（`scan.ts` 导出/内部共享）：每行 `protected`（fence/math/HTML 原始块/脚注）、`htmlBlock`（type 1–7）、`atx`、`setextUnderline`；位置扫描不再另写一套 HTML/setext 规则。

### 13.2 位置（协议/架构 delta B3、产品 delta 建议）

1. **HTML 块精确类型**（位置与 refs/html 探针均用）：
   - type 1 `<!--` 到 `-->`；type 2 `<pre|script|style|textarea` 到闭合标签；type 3 `<![CDATA[` 到 `]]>`；type 4 `^ {0,3}<\?` 到 `?>`；type 5 `^ {0,3}<!`（非注释/CDATA）到 `>`：均**只消费到闭符所在整行**（`<!-- c -->\n## 安装` 的 `## 安装` 正常建栈）。
   - type 6：行首 `^ {0,3}<(blocktag)(\s|>|$)`（blocktag 列表：address/article/aside/base/basefont/blockquote/body/caption/center/col/colgroup/dd/details/dialog/dir/div/dl/dt/fieldset/figcaption/figure/footer/form/frame/frameset/h1-h6/head/header/hr/html/iframe/legend/li/link/main/menu/menuitem/nav/noframes/ol/optgroup/option/p/param/search/section/summary/table/tbody/td/tfoot/th/thead/title/tr/track/ul）→ 到空行。
   - type 7：整行仅一个完整开/闭标签（`<tag ...>` 或 `</tag>`，其后仅空白；tag 不是 pre/script/style/textarea）→ 到空行。
   - 非块标签带文本 `<span>text`、`<b>粗体`、`<https://x>` 自动链接、`<string>` 不是 HTML 块；`<div>\n## h\n</div>`、`<b>\n## h\n</b>` 是 HTML 块。
2. **setext 判定**：首非空行为 paragraph-like（非 fence/quote/list/indent≥4/HTML 块/ATX），且其后的下划线行 `^ {0,3}(=+|-+)\s*$` 之前只有段落行（无 ATX/list/quote/HTML/空行中断）才 `startsSetext=true`；`> q\n---`、`- a\n---`、fence 首行 → false；`a\nb\n---` → true（首内容段不标开头）。
3. **段首连续标题串**：段首若有多行连续列 0 ATX 后才出现正文（`## 安装\n### 步骤\n改`、`## A\n## B\ntext`），`section` = 处理完这段**段首连续标题串**后的栈路径（安装 › 步骤 / B）；其后段内再出现的标题只更新栈、不改本段 section。`headingOnly`（全部非空行为 ATX）：`section`=首个标题 pop 后父路径、`heading:true`；`start` 仅首个非标题内容段（entry stack 空、非 setext-start、非 headingOnly）。
4. **`heading` 口径**：removed 取旧侧 `headingOnly`；added 取新侧 `headingOnly`；modified **仅两侧都 headingOnly** 才 `heading:true`；`涉及章节` 跳过 `heading:true`；modified 只取新侧位置（section/start），不回头取旧。
5. **路径截断保留叶节点**：从当前节向上取整段，总长 ≤240（超出在左侧加 `… › `，保留最近的父/当前节）；单段 ≤120。
6. 补测：`<!-- c -->\n## 安装`、`<pre>x</pre>\n## 安装`、`<span>text\n## 安装`、`<b>粗体\n## 安装`、`<https://x>\n## 安装`、`<div>\n## h\n</div>`、`<b>\n## h\n</b>`、`> q\n---`、`- a\n---`、`a\nb\n---`、`## 安装\n### 步骤\n改`、`## A\n## B\ntext`、长路径保留叶。

### 13.3 refs/plain 掩码与文案（产品 delta 1、协议 N2/N4、架构 B1）

1. **`maskForRefs(segment)`**（仅探测用）依次掩掉：
   - 围栏代码块（与 scan 同 fence 规则，含内容）；
   - 缩进代码行（行首 ≥4 空格或 tab；`<pre>` 块整段到 `</pre>`）；
   - 数学：块级 `$$…$$`/`\[…\]`（与 scan 同 lookahead/奇偶规则）、行内 `$$…$$`、`$…$`（不跨行、成对）、`\(…\)`；
   - HTML 注释 `<!--…-->`、HTML 标签 `<[^>]*>`（含属性）、自动链接 `<scheme:…>`/`<email>`；
   - 合法 inline link/image：`!?[text](dest)`，dest 非空、无空白/控制字符、括号配对（可含一层平衡括号、转义），不含 title（`[x](url "t")` 保守 plain；`[x]()` 非空 dest 拒）；匹配为 `![` 也要 `!` 前缀一致。
   - 剩余掩码文本若含 `[` 或 `![` → `plain refs`；否则 markdown。代码内 `dp[i][j]`/`[^1]`、缩进代码 `Click loc=[x, y]`、`\[…\]`/`$a[x]$` 不 plain；任务列表/`[注意]`/失效 inline/带 title inline/普通方括号 plain（已接受保守面）。
   - **行内代码匹配**仅在段内、以空行/块为界；反引号 run 等长配对，未闭合 backtick 当字面（不掩），拿不准退 plain 优先；补 `` `a``b` [t](url) ``、跨空行反引号+定义在段外反例。
2. **`plainRefs` 文案**（8 语）：`这一项含方括号写法或引用/脚注，这里按原样显示；可在「两版正文」或「原文」查看排版（长文只显示前一部分）。`（不再断言只是引用/脚注；长文 hedge）。
3. **长 plain modified 也折叠改前**：`isLongModified` 对 `markdown` 与 `plain` 都生效：旧全文（含 `<pre>`）放 `<details>`，默认显示新；added/removed 不变；omitted 不折叠。
4. **HTML 提示**：仅小写标签或长度>1 的已知元素标签（`<p>`/`<div>`/`<details>` 提示；`<P>`/`<Promise<P>>`/`<string>`/`<https://…>`/注释/PI/CDATA/声明不提示）；文案 `这里含 HTML 或尖括号标签，按原样显示`。
5. **切片 2 门槛可操作**：`evidence/refs-cases.json` 冻结 R2/R3 引用反例；真实语料（当前库+历史）中 ref/footnote 改动卡占比 ≥10% 或用户明确要求；块上下文/定义收集反例全绿 + 独立评审；DTO 不变、客户端零改动；首选平台同源解析/行映射而非再手写 defs。

### 13.4 noBody / 原文空框 / `bodyChanged`（产品 delta 2、协议 N3）

1. DTO `ready` 增 `bodyChanged: boolean`（`oldDoc.body !== newDoc.body`；LF 规范化后比较；纯 CRLF 差异为 false）。
2. 客户端原文：`hasDiff && d.hunks.every(h => h.oldText==='' && h.newText==='') && (d.linesAdded>0 || d.linesRemoved>0)` → 显示 `reader.blankOnlyDiff` = `这处只增删了空行或换行，逐行内容看不出差别；行数变化已计入上方。`（不再空 `<pre>`）；否则正常 `DiffSource`。
3. 摘要：
   - 新增 `changes.bodyFormatOnly` = `正文只调整了空行或格式；引用块/代码块等的范围可能随之变化。`；当 `totalChanges===0 && changes.length===0 && !reordered && bodyChanged` 时输出（可同时有 meta/other/unavailable/truncated/hidden 句；不再被 meta 吞掉）。
   - `noBody` 仅当 `totalChanges===0 && changes.length===0 && !reordered && !bodyChanged && metaChanges.length===0 && !metaOtherChanged && !metaUnavailable`：`改动预览里没有可见变化（可能只改了技能信息的写法/格式）；逐行差异请看原文`。
   - `blankOnlyDiff`（原文占位）与 `bodyFormatOnly` 可同屏；补 `A\n\nB→A\nB`、`## H\n\ntext→## H\ntext`、紧↔松、`> q\n\ncont→> q\ncont`、meta+空行、frontmatter 格式 only 的测试；旧 30 项/新验收断言原文不为空框。
4. `large` 文案改 `这一项较长，这里没有展开全文；原文和两版正文也可能只显示前一部分。`（focus/excerpt 仍显示在上方；omitted+whitespaceOnly 只显示空白提示+此句，无“只显示摘录”）。
5. `focusPartial` = `改动处（只摘录了一部分）`；`metaUnavailable` = `开头的技能信息这里没法比较（格式有问题），有没有变化请到原文查看；其他设置也一样。`；`wholeCompareNote` 写“每版最多显示前 2 万字；长文只显示前一部分”；`missing` 去重：`fallbackMissing` = `上一版内容缺失，无法比较；下面按整篇新增显示。`、`missingStat` = `按整篇新增显示：+{added} 行（长文只显示前一部分）`；`parse-failed` 用 `changes.fallbackParse` = `这里无法显示改动预览，请到「原文」查看（长文只显示前一部分）。`（两版正文可能只有 noRenderBody，不指它）；`missing` 先于 `hunks===0` 判定（`missing + hunks 0` 仍显示 missing 提示/仅原文）。

### 13.5 首版归类用 `history.body`（产品 delta 3、协议 N1）

- 首版使用专用 `FirstVersionDiff`（`VersionDiff` 在 `against===undefined` 时返回它；非首版不请求 body）：同时 `useQuery(q.skillDiff)` + `useQuery(q.skillBody)`；`kind = classifyDisplayBody(body.display)`（与 `PreviewSingle` 同源）；`resolveDiffModes({against:null, hunks, firstBodyKind: kind})`：available `['new','source']`；default `kind==='render' ? 'new' : 'source'`；body loading → LoadingBlock，failed → FailureBlock；首版 new 显示 `PreviewSingle`（同一 `q.skillBody` 缓存，无额外请求；`regionLabel=reader.newOnly`；`firstVersionInfoHint` 在 render 时显示）；首版 non-render 默认 source（原文/统计），`整篇新增` 可切→noRenderBody；空 raw（hunks=0）仍无 tabs + noBody（`FirstVersionDiff` 仍先取 body，请求=1 diff+1 body；可接受并验收）。请求：首版任何情况 = 1 diff + 1 body（冷缓存）；首版 new 无 raw 统计。
- `reader.firstVersionInfoHint` = `开头的技能信息请看原文（过长只显示前一部分）。`；由 `PreviewSingle` 在 `kind==='render'` 时与 `firstVersionNote` 一起渲染。
- 种子：51 行 frontmatter（如 flyai 形态）、40/45 行边界、长 frontmatter-only → 默认 `整篇新增`（render）或 `原文`（non-render），不得因 hunk 窗口误判；补单测/真机。

### 13.6 其余 delta 非阻断项采纳

- `heading` 口径见 §13.2.4；`涉及` 用对应侧 section（removed old，其余 new），跳过 `heading:true`/空/开头；en 用 `Sections`（“涉及章节”），不称 Chapters。
- `focus` >400 行/超 cells 回退：若 `oldMid/newMid` 首 240 码点相同（看不到差异），改为取**首个不同行**的字符级公共前后缀窗口（前后各 24 码点，≤240，`clipped:true`）；保证摘录能看出差异；补测试。
- 摘要 `summarizeChanges(t, data)` 签名：纯函数接收 `Translate` 与 ready data，返回 `{texts: string[], locations: string[], ...flags}`（组件直接渲染 texts；flat 测试用 `makeT(lang)` 枚举 8 语）；`reader.changes`/`reader.newOnly` 列入新增文案键清单；`changes.field.*` 只经 `FIELD_KEYS` 字面映射；`firstVersionInfoHint` 绑定见 §13.5。
- 20 卡性能门槛：真机 longtask 目标**无 >200ms 任务**（记录实际值；超出先优化/下调 `maxChanges` 并回评审）；服务端 1000 段/200k P95 目标 ≤1s（记录）。
- 相似度测试用真实长度文本：`[A,B,C]→[B,A,C edited]` 中 `C` 与 `C edited` 若单字符则 sim=0（按规则 removed+added）；要测 modified 请用 `C 段落原文`→`C 段落改写后` 等；`→[B,A,D]` 的 D 与 C 不相似才 2 卡；标题+正文重写需正文相似才 modified，完全重写按 removed+added；种子/单测钉死实际期望；`[A,B]→[B',A]` 预期新增 B'（开头）+删除 B、无 reorder 提示，写入限制。
- 设计口径统一：“已实现并验收的是 `e90dc4f81` 阅读功能（未发布）；本设计尚未实施；0.77.0 未发布；3080 仍 0.76.0。”
- 验收种子补充：任务列表/`[注意]`/titled link/invalid inline、缩进代码 `[x, y]`、`\[…\]` 与含 `[` 的 `$…$`、51 行 frontmatter 首版、noBody→原文非空框、`## 安装\n### 步骤\n改`、`## A\n## B\ntext`、meta+空行、missing+空 raw、parse-failed 进两版正文（notice 指原文）、`[^1]: first\nsecond\n\n    third`、`1.\n\n  1. 乙`、`10.\n\n1. a`、`> q\n\ncont`、`Promise<P>`/`<P>` 不提示、`<details>` 提示；en/de/ru 与 390 compare 截图如不可做则列未验证（发布前补）。
- 测试/验收组织：扫描器/位置/focus/diff 边角放 domain spec + lab oracle（mdast+gfm + 平台 math 探针；真机 MarkdownText DOM）；真机聚焦默认路径与风险卡；新 spec 若近 1000 行按 position/refs/meta 拆。

## 14. v3.3 — delta 回帖修订（优先于前文/§13）

v3.2 经两位独立 delta 回帖（`review-closure-pa`、`review-closure-product`）均 `sound with fixes`：产品仅剩 1 处文案阻断（`plainRefs` 误称「原文」可看排版）；协议/架构剩 B1–B3 局部规则（列表围栏列、脚注空行接列表、HTML type5/6/7 与 setext 首行）。两位都明确：按下列最小修正落回后即可放行，**无需再开全轮或三透镜**。以下为最终落回（实现以本节为准）：

### 14.1 片段器（PA B1/B2）
1. **活动列表内容列栈**：扫描列表项时按 CommonMark 计算该项**内容列**（前导列 + 标记长度 + 标记后空白列；tab 按 4 列展开；bare `1.`/`-` 内容列=标记末+1）；维护 `listStack`：新列表项 lead 小于栈顶则弹栈；`listContentIndent = 栈顶`。遇到列 0/≤3 的非列表块起点（ATX、围栏、引用 `>`、HTML 块、thematic break）清空 `listStack`；**setext 下划线不置列表**（段已为 paragraph-like 且行匹配 `^ {0,3}(=+|-+)\s*$` 时先判 setext）；普通文本/缩进续行/惰性续行不清栈。`hasList = listStack.length>0`。
2. **列表围栏判定**：只有 `hasList && openIndent>0 && listContentIndent <= openIndent` 才记 `listFence`（闭合列 `[openIndent, openIndent+3]`）；否则按**顶层围栏**（开行仍只认 `^ {0,3}`；闭合列 ≤3；`openIndent` 可为 2 的顶层围栏如 `-   item`(内容列4) 后 `  ```` 为顶层，列4 `    ```` 不闭合 → 保持到 EOF，`正文` 仍在代码内，与平台一致）。低缩进围栏行重开规则只对 `listFence` 生效；顶层围栏只认闭合列 ≤3，其它行为内容。补 `-   item\n  ```\n  code\n    ```\n\n正文`、`- item\n  ```…\n```…`（col0 重开顶层）、`a\n-\n\n  1. b`（`-` setext 非列表）。
3. **脚注空行只结束保护态、不结束片段**：脚注态遇空行：
   - 下一非空行 ≥4 空格/tab 缩进 → 继续脚注态并并入（多段脚注）；
   - 否则退出脚注态，交由普通空行合并规则：若 `hasList`（脚注内/后已见列表项）且下一非空行为列表项或 ≥2 缩进 → 并入同一片段；否则结束片段。
   - 非空行仅在新保护起点（围栏/`$$`/`\[`/HTML 原始块/新 `[^n]:`）时结束脚注态并重新分派；其余（含 `1. a`、`> q`、`===`、`---`）留在当前片段并照常更新 `hasList`/setext 事实。补 `[^1]: note\n1. a\n\n1. b`（同一片段，b=2）、`[^1]: first\nsecond\n\n    third`、`[^1]: note\n```…`。

### 14.2 位置（PA B3）
1. **HTML type6**：`^ {0,3}</?(blocktag)(?:\s|/?>|$)`（支持 `</div> text`、`<div/> text`）→ 到空行；**type5**：`^ {0,3}<![A-Za-z]`（`<! not html` 不是 type5）→ 到 `>`；type1/2/3/4 先处理；type6 块标签列表不变；**type7**：整行仅一个完整开/闭标签（其后仅空白），任意非 pre/script/style/textarea 标签（单独 `<string>` 属 type7 HTML 块；`<string> text` 因后有文本不是）；`<span>text`/`<b>粗体`/`<https://x>` 不是 HTML 块。
2. **setext**：段首可跳过若干链接定义样行（`^ {0,3}\[[^\]]+\]:`，仅段首、未出现正文前）；首正文行须 paragraph-like（非 fence/quote/list/thematic break/HTML/indent≥4/ATX/定义）；其后到 `^ {0,3}(=+|-+)\s*$` 之前只有段落行（无空行/其它块）→ `startsSetext=true`；`[r]: /url\n---` 不是 setext（定义+hr）；`[r]: /url\ntext\n---` 是 setext；`a\nb\n---` 是；`> q\n---`/`- a\n---`/fence 首行不是。
3. 其余同 §13.2（段首连续标题串、`heading` 双侧/侧别、路径保留叶、按侧取 section/start、`涉及` 跳过 heading/开头）。
4. **HTML 探针与 refs 掩码分开**：`html` 标志在**掩掉 HTML 标签之前**的文本上计算（只掩围栏/缩进代码/数学与自动链接/邮箱）；否则 `<details>` 永不触发提示。`maskForRefs` 再掩 HTML 注释/标签/属性/自动链接；`html` 元素白名单大小写规则同 §13.3.4（`<details>`/`<p>` 提示，`<P>`/`<Promise<P>>`/`<string> text`/`<https://…>`/注释/PI/CDATA/声明不提示）。

### 14.3 文案/文档收口（产品 delta 阻断 + 非阻断）
- **`plainRefs`（8 语，阻断修复）**：`这一项含方括号写法或引用/脚注，这里按原样显示；可在「两版正文」查看排版；「原文」可看原始写法（长文只显示前一部分）。`（不再称原文能看排版）。
- `bodyFormatOnly` = `正文只调整了空行或格式；段落、列表、引用块、代码块的内容或边界可能随之变化。`；`blankOnlyDiff` = `这处只增删了空行或换行，逐行内容看不出差别；行数变化已计入上方。空行若在代码块内也可能改变内容，可到两版正文核对。`；`noBody` = `改动预览里没有可见变化（可能只改了技能信息、行尾换行/编码或格式的写法）；逐行差异请看原文`。
- 键清单补：`reader.changes`、`reader.newOnly`、`reader.blankOnlyDiff`、`reader.firstVersionInfoHint`、`changes.bodyFormatOnly`、`changes.fallbackParse`、`changes.plainRefs`（新文案）、`changes.large`（新文案）、`changes.focusPartial`（只摘录了一部分）、`changes.metaUnavailable`（格式有问题）、`changes.fallbackMissing`/`missingStat`（去重）、`changes.wholeCompareNote`（每版最多前 2 万字）、`changes.locations/locationsPartial/locationSep`、`changes.showBeforeFull`、`changes.notSet`、`changes.field.*`；`summarizeChanges(t,data)`；`reader.changes/newOnly` 放入 `catalog/changes.ts` 或 `reading.ts`（键存在即可）。
- `missing + hunks===0`：先判 missing：显示 `fallbackMissing`/`missingStat`、tabs 仅 `原文`、**不得**同时出现“这两个版本的正文没有差异。”/空框；`原文` 空 hunk 用 `blankOnlyDiff` 占位（仅当 linesAdded/Removed>0 或 body 有变化；纯 0/0 可显示空提示）。
- 文本/文档一致性：§4.2 DTO 增 `bodyChanged: boolean`；§6.1/§6.4 以 §13/§14 为准；旧键/旧顺序不再照抄。
- 其余同 §13（首版 `FirstVersionDiff`/`history.body`、`bodyChanged`/`blankOnlyDiff`/`bodyFormatOnly`、长 plain 折叠、focus 回退、`heading` 口径、20 卡 ≤200ms、相似度真实长度种子、旧 30 项改写/历史口径、发布不变）。

### 14.4 实施与验收（按上述最终稿）
- 评审闭环：Round 1/2/3 全轮 + Round 3 delta + v3.2 delta 回帖；两位回帖均 `sound with fixes` 且明确“按最小修正落回后放行，无需再开轮”。§14 已逐条落回；**据此进入实施**（Phase A 服务端/共享 → Phase B 客户端 → Phase C 真机/门禁/文档；默认 flip 独立 commit；不发布 0.77.0、3080 不动）。实施时若发现新的阻断反例，按“合并优先/拿不准退 plain/回评审”处理，不静默降级。
- 验收按 §8 + v3.3 反例补：`-   item\n  ```…`、`[^1]: note\n1. a\n\n1. b`、`</div> text\n## 安装`、`<div/> text\n## 安装`、`<! not html\n## 安装`、`<string> text\n## 安装`（heading 可见）/单独 `<string>`（type7 跳过）、`[r]: /url\n---`/`[r]: /url\ntext\n---`、HTML 探针 `<details>` 提示/`<P>`/`<Promise<P>>`/`<string> text`/自动链接不提示、`plainRefs` 新文案、原文空框占位、`missing+hunks0`、`large`/`bodyFormatOnly`/`noBody`、首版 51 行 frontmatter、long plain 折叠、20 卡 longtask ≤200ms、服务端压测。


