# 独立评审 Round 2 — 版本差异「改动预览」v2

- 基线：`evolution-1.0` @ `e90dc4f81`；设计文档 commit `30ee3e35e`（v2）；包版本仍 0.76.0（v3.1 已实现并隔离验收、**未发布**；3080 仍运行旧 0.76.0）。
- 方式：3 个新开的上下文独立子智能体（不使用 fork），只读；对 v2 全文独立审查并用平台 `fromMarkdown + gfm + math.ts` / 仓库 `readSkillDoc` 做只读探针；主会话逐条回查源码/探针结论后归档。本轮**未写实现代码**。
- 评审者：`review-protocol-r2`、`review-arch-r2`、`review-product-r2`。

## 三位结论

| 透镜 | 结论 | 一句话 |
|---|---|---|
| 协议/可落地性 | `adopt with changes` | A′ 接缝、绑定位置、预算、账本、兼容/缓存经实测成立；但片段器有 E1–E3 破渲染反例、引用定义收集/追加不成立（E4）、header 行剥离误报（E5）、混合重排抬计数（E6）、冷打开滚动失效（E7）；修 E1–E7 后可实施 |
| 架构/替代方案 | `adopt with changes` | A′ 接缝最简可行（rows 0、routes ≤600、域目录无环）；但“保守片段 + 整篇定义上下文”仍是未封闭解析器：`\[` 数学、列表内标题、多段脚注、深层 list fence、定义收集/首定义胜有反例；建议 A″ 缩切片或按 H2 条件做 referenced-only + 嵌套收集 + 完整脚注 + 首定义胜；`oldRender/newRender` 双份应删；`scrollIntoView` 冷打开失效；`reordered/onlyMeta`、gap 顺序、header 比较、`large` 无内容需修 |
| 产品/语义/发布 | `adopt with changes` | 方向、默认（正常改动预览/首版整篇新增）、`两版全文` 改名、无开关都对；但 H1 `large` 增删无内容、H2 零侧/空白 focus、H3 20 卡无位置概览是默认前必解；M1/M2/M3/M4/M5/M6/M7/M8/M9/M10 文案/状态机/引用/滚动/术语需修 |

## Round 2 高严重度问题与采纳（已回查/探针核对）

| # | 漏洞（证据） | v3 修正 |
|---|---|---|
| E1 | **围栏闭合缺缩进上界**：顶层闭合围栏必须 `^ {0,3}`；代码内容里 4 空格 ` ``` ` 被 v2 当闭合，后续代码行漏成正文（协议实测整篇 vs 片段）。回查：平台 CommonMark 规则与协议一致。 | 记录 `openIndent`；顶层开/闭均 `^ {0,3}`；list 内开允许任意缩进（深层嵌套），闭行缩进 ≤ `openIndent+3`；同字符、长度 ≥ open、其后仅空白；未闭合到 EOF；测试代码内嵌套围栏。 |
| E2 | **ATX 切分会切开 list 内标题与 HTML 块**：`- item\n  ## sub` 是 list 内 heading；`<div>\n## h\n</div>` 是 HTML 块；v2 切在 `##` 上改语义。 | **移除 ATX 切段**（合并永远保语义）：片段只按空行/受保护状态切；标题留在原段（标题+正文无空行时整段渲染，仍正确）；`位置` 的章节栈单独扫描段内 ATX（见 §5.6），不依赖切分。`## Next | section` 不切也不会被表格吞（整段渲染）。 |
| E3 | **只保护 `$$`，`\[…\]` 多行公式被切碎**：平台 math.ts 支持 `$$` 与 `\[`；空行切开后公式变段落（协议实测）。 | 增加 `\[` 保护态（开行去空白后以 `\[` 开头且本行无闭合 `\]`；到去尾空白以 `\]` 结尾的行；空行不切；未闭合到 EOF；单行 `\[ a \]` 不开）；`$$` 规则精确为“去尾空白后以 `$$` 开头，且同一行后面不再出现 `$$` 才开；关闭：去尾空白后以 `$$` 结尾”；`$$a+b$$ is formula.` 属单行 inline，不开状态。 |
| E4 | **引用/脚注定义收集与整包追加不成立**：非法定义（dest 含空格）被收集→注入可见文本；`[foo]:\n/url` 被截断成非法；多段脚注续段被切成代码；HTML 注释内定义被收集；全量追加使普通 `[x](url)` 卡片退 plain/吃预算；shortcut/容器内定义漏；first-wins 未做。回查平台 `render.tsx:135-179`：定义可嵌套收集、first definition per identifier wins、定义节点自身不渲染。 | **重写定义层**（§5.5）：只收集**形状合法**的定义（`[label]: dest` dest 非空/`<...>`，可选同/下行 title；`[label]:` + 下一行 0–3 空格 dest；脚注 `[^id]:` + 缩进续段/空行+4 空格续段整块）；扫描全部片段，支持顶层、blockquote/list 内**单行**定义（去容器前缀），footnote 整块；label/footnote id 按平台 `trim/collapse/lower→UPPER` 归一；**first wins**；仅追加片段实际引用到的标签（full/collapsed/shortcut/image + `[^id]`，剥围栏/行内代码/转义）；不合法/未定义保持与整篇一致；`labelDefinedSomewhere` 但无法收集（如容器内多行/多段）→ 整项 `plain`；附加定义总计 ≤2000 码点，超出→`plain`；定义全部不可见（纯定义片段）→`plain`；**删除 `oldRender/newRender`**，`oldText/newText` 直接承载“渲染文本（原片段 + 所附定义）”，`plain` 为原片段，`omitted` 不传；成本按唯一一份文本计；纯定义 >6000 先按 `omitted` 处理（§5.5 先判顺序）。 |
| E5 | **`metaOtherChanged` header 行剥离会误报**：引号键/流式映射/统一缩进/显式键/注释位置使友好字段变化也报“其他设置也有更新”；嵌套/数值/其他 mapping 也难准确。回查 `frontmatter-block.ts` strict 解析已有 `loaded` 根对象；`SkillDoc` 未暴露。 | 给 `SkillDoc` 增 `strictRoot?: Readonly<Record<string, unknown>>`（`readStrictFrontmatter` 返回 `root: loaded`；`readSkillDoc` 透传；shared 余 63 行足够）；`metaOtherChanged = stableStringify(strip(name,description,whenToUse)(old.strictRoot) ) !== …new`，覆盖引号/流式/缩进/显式键、metadata 嵌套、allowed-tools、数组/数值/其他 mapping；注释/引号/键序等纯格式变化不算设置变化（raw 可看；正文无变化时 `noBody` 说“技能信息的写法/格式”）；`strictFailed`/platformStringSplit→`metaUnavailable`；**删除 frontmatter 其他键/ metadata/header 三路拼凑**。改 `shared/frontmatter-block.ts`、`shared/skilldoc.ts`（冻结，进 DCR）。 |
| E6 | **混合重排把未改内容列成删除+新增，抬高 `totalChanges`**：`[开场,安装,常见]→[安装,开场,附录]` 变 4 卡而真实 3 项；`[A,B,C]→[B,A]` 中 A 被单对配对成 modified C→A，`reordered` 漏报。 | **先跨 gap 抵消未匹配的完全相同 key（moved）**：命中 key 不生成 removed/added 卡片，仅置 `reordered=true`；从相似度/单对配对中排除；`totalChanges` = 抵消后的真实卡片数；全被抵消且无其他卡 → `reorderedOnly`；混合 → `reorderedNote` + 真实增删改卡。`[A,B,C]→[B,A]`：A 抵消、C removed（1 卡）→ “删除 1 项”+ reorderNote，不报 modified。重复 key 按出现次数抵消；测试固定。 |
| E7 | **`scrollIntoView` 在冷缓存首次打开不触发**：`VersionDiff` 首帧早返回 `LoadingBlock`，ref 未挂；`[]` effect 空跑。 | `rootRef` 挂在**所有分支都渲染的外层 wrapper**（loading/failed/数据都包）；`useEffect(...,[ready])`（`ready = d !== undefined`）；验收必须冷缓存从折叠线下方的版本行首次打开，断言工具条在视口、`收起对比`可点、关闭后焦点回触发按钮。 |
| H1（产品） | **`large` 的 added/removed 无任何内容**：新增/删除 7000 字段只显示“较长未展开”，原文/两版全文也可能看不到。 | `omitted` 增 `excerpt?: string`：added 取新片段前 240 码点 + `…`；removed 取旧片段前 240；modified 仍用 `focus`；卡片在 `改前`/`改后` 下展示摘录；`changes.large` 文案“这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版全文也可能只显示前一部分。”；种子加删除/新增 7000 字段；`excerpt` 计入成本/响应上界说明。 |
| H2（产品）+协议中 | **零行侧/空白-only focus 无定义**：列表/表格/代码加删一行时一侧 0 行；紧松/尾随空格 focus 两侧为空或肉眼相同。 | `focus` 重写为**改动 run 摘录**（§5.4）：最多 3 段差异 run，各带 ~24 码点上下文，` … ` 连接，≤240/侧；单行用句子/字符 diff run，多行用行级 LCS run；一侧为空只输出有内容的一侧（客户端只显示非空侧）；两侧去空白/空行后相同 → `whitespaceOnly:true`，不输出 focus，客户端卡片提示“这一项只调整了空行或空白，列表间距等可能变化”；`focusPartial` 标签 `改动处（只摘录前一部分）`；列表/表格/代码加删行按 `modified` 呈现（片段内增删视为修改，文案/验收明示）；表格行 focus 带表头行上下文（截到 80 码点）；测试/种子覆盖。 |
| H3（产品） | **20 卡无位置概览**：摘要只有计数，`位置` 在每张卡里；20 卡上万像素内滚仍不知改了哪些章节。 | 摘要增加 `涉及：{paths}` / 截断时 `当前显示涉及：{paths}`：从可见卡片 `newSection ?? oldSection` 去重（真实路径；不含“开头”），最多 6 个 + `…`；纯重排/无路径不显示；`locations`/`locationsPartial`/`locationSep` 键；1440/800 截图 + 30 项卡高度/总滚动高度记录；完整章节跳转目录仍列后续。 |

## Round 2 中/低问题与采纳

- **i18n 动态键**（协议中）：不用 `t('changes.field.'+field)`（静态扫描会把 `'changes.field.'` 当 key 报 missing）；用字面映射 `FIELD_KEYS = { name:'changes.field.name', description:'changes.field.description', whenToUse:'changes.field.whenToUse' } as const`；`changes.test.ts` 枚举动态键 8 语；`i18n.test.ts` 保持绿。
- **重试死按钮/刷新失败**（产品 M2、协议中）：**删除成功态 fallback 上的 `重试`**；传输失败仍走现有 `FailureBlock` 重试；fallback 文案中性、不猜原因、不随 tab 变化：
  - `changes.fallback` = `改动预览暂不可用；可在「两版全文」或「原文」查看（长文只显示前一部分）。`（too-large/parse-failed/error/缺 changes 通用，无“暂时/已显示”）；`too-large` 默认 `两版全文`，其余默认 `原文`。
  - `changes.fallbackMissing` = `上一版内容缺失，无法比较；原文把当前版整篇标为新增。`（missing 默认 `原文`；不误当有效逐行差异）；`missing` 在路由/单测构造 `oldRaw=null` 验证。
- **onlyMeta/onlyOther × reordered**（产品 M1、协议中）：`onlyMeta = totalChanges===0 && !reordered && !metaOtherChanged && !metaUnavailable && !metaTruncated`；`onlyOtherSettings` 取消，统一 `otherSettings` = `其他设置也有更新，原文可查看`；纯重排 + 友好 meta → `技能信息已更新`? 不是“只”，摘要：正文无卡、reorderedOnly + `技能信息已更新`（或 `技能信息已更新` + reorderOnly 两句不冲突）；纯重排+only other → `其他设置也有更新，原文可查看` + reorderOnly；测试 `reorderedOnly×meta/other/metaUnavailable`。
- **`整篇对照`残留**（产品 M3、协议中）：`reader.compare` 值、`reader.wholeCompareNote` 8 语全部重写（不再出现“整篇对照/Whole-document view/全文比較”）；`reader.previewSame`/`reader.samePartial` 若有“开头技能信息”与“其他设置”对齐；实施后 `git grep '整篇对照|Whole-document view|全文比較' -- packages/evolution/src packages/evolution/README.md docs/features.md` 为零（历史 audits 保留原记录）；旧截图/验收更新。
- **`otherSettings` 指针**（产品 M4）：统一带“原文可查看”；正文+other 组合测试。
- **`focus` 截断**（产品 M5）：`changes.focusPartial` = `改动处（只摘录前一部分）`；`large` 文案说明其余可能看不到；多 run 实现见上；测试长段落两处修改、列表 10 项修改。
- **引用全量追加**（产品 M6、协议 E4）：改为 referenced-only + 形状校验 + first-wins + 嵌套单行/脚注整块 + `labelDefinedSomewhere`→plain；>2000 字 defs + 普通行内链接段落正常渲染；shortcut/full/collapsed/image 解析；`dp[i][j]`/`` `[^1]` `` 不误伤；定义内再引用脚注做传递闭包（仍受 2000 上限；仍有未解析引用 → plain 或裸标记与整篇一致；实现简单队列）；探针去代码鲁棒性：未闭合反引号/双反引号/转义 `\[` 测试；缩进代码/围栏不触发 HTML/refs（`stripCode` 含围栏与缩进代码，HTML 检测在剥离后的文本上；`dp[i][j]` 在行内/围栏/缩进代码均不触发）。
- **标题改名 overclaim**（产品 M7）：设计/验收改为“标题相似度 ≥0.2 → modified，否则删除+新增；正文 modified 只显新位置，绝不出现‘移到’”；单测钉住 `## 环境准备→## 常见问题`（删除+新增）与 `## 安装→## 排查`（modified）两种；相似度计算去掉常见 Markdown 标记影响（协议/产品提示）：相似度前规范化去掉行首 `#`、列表标记/常见标点/空白，仅比较文字字符二元组（同时保留整段相似；见 §5.3）；测试。
- **`原来/现在` → `改前/改后`**（产品 M9）：`changes.before` = 改前、`changes.after` = 改后；en Before/After；fr Avant/Après；de Vorher/Nachher；ru Было/Стало；es Antes/Después；pt Antes/Depois；ja 変更前/変更後；卡片、focus、meta、plain 全部用；`改动处` 保留。
- **顶层标题“位置：开头”**（产品 M10）：DTO `ChangeBase` 增 `oldStart?: true; newStart?: true`；客户端位置：有 section → `位置：{section}`；无 section 但对应侧 `start` → `位置：开头`；都无 → 不显示位置（标题片段无父不显示）；章节栈算法见 §5.6；测试无 H1 文末追加 `## 更新记录`（无位置）、文首段落（开头）、文末追加 `#`（无位置）。
- **首版空/frontmatter-only/malformed**（产品 L3、协议中）：更正 `hunks===0` 仅当 targetText 为空；首版 frontmatter-only/malformed 的 target 非空 → hunks 非空 → 默认 `整篇新增` → `PreviewSingle` → `noRenderBody`（不是 `noBody`）；首版纯空 raw → hunks 空 → 无 tabs + `noBody`；验收加 `reading-edge`/frontmatter-only 首版与空 raw 单测；首版 `new` 不显示 raw `firstVersionStat`。
- **空滚动区**（产品 L4、架构低）：仅当 `metaChanges.length + changes.length > 0` 渲染 `.evo-changes-scroll` 的 `role=region/tabIndex=0`；纯 other/reorderOnly/noBody/metaUnavailable-only 只显示摘要（非焦点容器）；测试。
- **HTML 提示正则**（产品 L5、协议低）：收窄为 `/<(?:!--|\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>]*)?\/?|\?[^<>]*\?|!\[CDATA\[[^]]*\]\]|![A-Za-z][^<>]*)>/` 且排除自动链接（以 `<scheme:`/邮箱形态）；`<https://…>`/`<user@example.com>` 不提示；`<details>`/`<!--` 提示；代码内不提示。
- **表格 focus**（产品 L6）：表格片段（首两非空行含 `|`/分隔行）的 focus 将表头行（≤80 码点）作为上下文前缀 `header\n…\n` 加入改前行；超过 240 截断并标 clipped；测试宽表远列改一格。
- **8 语文案/键数**（产品 L7）：实际约 30 个 key；设计给出 tab 标签 zh/en/de/ru 定稿：`改动预览`/`Changes`? 使用 `Preview`? 设计表：zh `改动预览`、en `Changes`、de `Änderungen`、ru `Изменения`；`两版全文`/`Both versions`/`Beide Versionen`/`Обе версии`；`整篇新增`/`First version`/`Erste Version`/`Первая версия`；`原文`/`Source`/`Quelle`/`Исходник`（沿用 reader.source 译文）；摘要计数英文标签式 `Added: {n}`/`Modified: {n}`/`Removed: {n}`；正文总数 `Body changes: {n}`；800/16px 中文真机截图 + 8 语长度断言（tabs/计数/主要摘要 ≤ 合理上限，如 tab ≤18 字符）；en/de/ru 真实截图未做列未验证（若真机可切 locale 则补；不声称）。
- **`metaTruncated` 后段变化**（产品 L8）：DTO 增 `metaDiffHidden: boolean`：任一变化字段 old≠new 且两者截断后 2000 输出相同 → true；摘要附 `技能信息较长，变化在未显示的部分，可到原文查看`；卡片仍显示截断值；测试。
- **`noBody` 措辞**（产品 L1）：`正文没有可见变化（可能只改了空行、换行或技能信息的写法/格式）；逐行差异请看原文`；`reader.previewSame` 同步改为“技能信息…”。
- **`技能简介`→`技能描述`**（产品 L2）：字段标签 `名称/技能描述/适用场景`（与 Overview/Skills 现有“技能描述”一致）；`changes.field.description` 值改 `技能描述`。
- **`totalPartial` 指路**（产品 L10）：`正文共 {n} 项变化，当前显示前 {shown} 项；其余请看原文或两版全文（长文都只显示前一部分）`；已知最坏情况：>20k 且原文 40 行窗外改动，界面任何视图都看不到（文档限制）。
- **`metaUnavailable` 文案**（产品 L11）：`开头的技能信息这里未显示，其他设置的变化也请到原文查看`。
- **`metaOtherChanged` 语义/文案**（架构中）：用 strictRoot 语义比较后，注释/引号/键序等格式变化不算“设置”；`otherSettings` 文案改 `其他设置也有更新，原文可查看`（若仅格式变化 → `noBody` 的“技能信息的写法/格式”涵盖）；不再用 header 行剥离。
- **DTO 去重/成本/顺序**（架构中、协议 E6/中）：删除 `oldRender/newRender`；`oldText/newText` 为唯一渲染文本（含所附定义）或 plain 原文；`omitted` 不传文本、仅 `excerpt`（240）；成本=保留的 `oldText/newText` 码点（含 plain/定义追加），`omitted` 只计 `excerpt`/`focus` 小量：总响应上界=24k 文本 + 20×~480 focus + 20×240 excerpt + sections 20×480 + meta 12k + base(≤40k raw hunk) ≈ <75k 字符；文档写明；`maxChangeChars` 仍只约束变更文本（不约束 base hunk/meta）。
- **gap 输出顺序**（架构中、协议中）：用**加权对齐 DP 输出**（在 gap 内按顺序输出 removed/modified/added；不再“先全部 removed 再 new”）；moved-exact 已抵消；`[alpha,beta]→[beta edited]` 输出 removed alpha、modified beta（文档顺序）；测试固定。
- **单对 modified/相似度**（架构中、协议中）：gap 内先抵消 moved exact；剩余 old1/new1 → modified（无论相似度；整段重写/加删行都按修改）；多对用相似度 DP（规范化去 Markdown 标记后的字符二元组 Dice ≥0.2）；`alpha→beta edited` 反例；拆并段、整段重写、列表/表格/代码加删行按 modified（片段内增删行=修改，文案/种子明示）。
- **`位置` 章节栈算法**（架构中、协议中、产品 M10）：仅**列 0 ATX 标题**（`^#{1,6}(?:[ \t]|$)`）建栈，且不在围栏/`$$`/`\[`/HTML 保护态/脚注定义/代码内；setext 标题不建栈（留段内渲染，位置用父路径）；缩进 ATX、list/quote 内标题不建栈；标题文本剥行内 Markdown（链接/图片→文字、去掉 `* _ ~ \`` 标记、trim、折叠空白），单段 ≤120、整路径 ≤240 码点，` › ` 连接；标题行所在段：若该段仅由 ATX 标题行组成（去空白行后）→ section=父路径且不设 start；否则扫描段内标题并更新栈，段 section=段末栈路径；无标题内容的段：若栈空 → `start=true`；否则 section=当前栈；层级弹栈按 level；改名的标题在旧/新各按各自栈；modified 正文位置只取新路径；测试 setext/跳级/改名/删除/无 H1/列表内标题。
- **`HistoryPort.changePreview?` 保持可选**（架构低建议 required）：生产唯一构造方 `rows/runtime.ts:86` 直传 `HistoryService`（委托必有）；optional 仅为兼容既有大量测试 double，缺 port 仅测试/旧宿主 → fallback error；新增真实 runtime 测试证明生产接线；不引入新 service/不占 rows 预算。
- **`includeChanges:null`**（协议低）：`optBool` 把 null 当缺省（与现有约定一致）；设计改“缺省/null 视同未传；字符串/数字/对象等非布尔→`BAD_REQUEST`（HTTP 200 错误信封）”；测试 `"true"`/`1`、首版+非布尔。
- **首版请求/缓存**（协议低）：请求计数用**新会话冷开**或按缓存状态断言“≤”；首版 `new` = 1 diff + 1 `history.body`（若 body 未缓存）；首版 `hunks` 含整份 YAML（原文）；默认 new 不显示 raw 统计。
- **`元数据` `strictRoot` shared 改动**：`shared/frontmatter-block.ts` + `shared/skilldoc.ts` + `shared/contract.ts` 进 DCR/冻结哈希；shared 预算 +≤~25 行仍 ≤2712；`check-assets` 不动三常量。
- **预算归属更正**（架构/协议）：`maxFile` 598 是 `vault/vault.ts`（不是 routes）；routes 584/600 余 16；`tests.maxSpec` 922 是 `skill-provider.test.ts`；`routes.test.ts` 实测 706 行（+≤~40 行仍 <1000，余 259）；`domain/history.ts` 533/600；`shared` 余 63；`ge80` 余 2；`rows` 余 8（0 改动）。
- **回滚两级**（产品 L9）：默认回滚 = 改 `resolveDiffModes` 两个默认常量（正常 source、首版 source/隐藏 changes）→ 回到“默认原文”（首版无两版全文、标签已改名）；整功能回滚 = revert 客户端提交/隐藏 `PreviewChanges` 与首版改动，服务端 `changes` 可保留（旧客户端忽略）；无数据迁移；不设用户开关；实现顺序：服务端+客户端功能先落（默认仍 source）→ 隔离宿主全部反例通过 → 最后单独 flip 默认（正常 changes/首版 new）并回归；发布仍待后续批准（0.77.0 未发、3080 不动）。
- **首版默认翻转**：按产品/协议意见本轮同批保留（`整篇新增` 默认、去两版全文），不后置；独立常量便于回滚；arch 建议后置未被采纳的理由：与 v3.1 同批发布、风险可控、旧验收按新默认改写。
- **定义/标题/内容验证**：新增真机/单测反例集 `changes-md-edge`（`\[` 公式、列表内缩进标题、`<div>\n##`、多段脚注、`[foo]:\n/url`、`[note]: 这里 是说明`、4 空格 ``` 在代码内、`$$a+b$$ is formula.`、`$$   ` 开行、缩进 10 空格 list 内围栏、定义在 blockquote/list 内、HTML 注释内定义、>2000 defs + 行内链接、shortcut/full/collapsed/image、`\u005b^1\u005d` 行内代码、转义/双反引号）；平台 parser 对照/真实 `MarkdownText` 夹具或真机验证；真实语料回放（59 个本地 SKILL + 历史）仅作统计参考，不入验收门槛但记录；服务端 1000 段/200k 压力单测/计时；20 卡 longtask。

## 仍未采纳/明确边界

- **不做 `moved` 卡片/章节移动概览**：混合重排抵消未改内容（不出卡），仅 `reordered` 提示；纯重排无卡；用户看 `两版全文` 顺序。章节级移动目录为后续。
- **逐行/词级 Markdown 高亮、WYSIWYG、行内修订**：不做（平台无源码映射；`focus` 为纯文本摘录）。
- **定义上下文不追求任意 GFM 嵌套多行定义**：支持顶层合法 link/footnote、容器内单行、完整多段脚注；不支持/无法收集但确实定义过 → 整项 plain；附加定义 ≤2000；first-wins；重复脚注 id 为已知 DOM 无效 id（平台引用/回链无锚点，不阻断）；`plain` 仅定义-only/引用无法安全解析时，普通引用不算 plain。
- **其他语言母语审校/真实 en/de/ru 截图**：若真机无法切 locale，则长度断言 + 中文 800/16 截图；列为未验证，不声称完成。
- **发布**：不发布 0.77.0；G08–G12/fresh/升级待后续；3080 仍旧 0.76.0；v3.1 与本功能均未上线。

## v3 变更摘要

1. 片段器：删 ATX 切分；fence 闭合缩进上界（顶层 ≤3、list ≤openIndent+3；list 开任意缩进）；`$$` 精确开/闭；新增 `\[`、`\[`/`\]`、HTML `<?`/CDATA/声明、多段脚注保护；HTML 通用块不切；不切标题后 `位置` 用独立章节栈。
2. 定义层：形状合法校验、first-wins、UPPER 归一、顶层/容器单行/完整脚注、referenced-only、传递闭包、`definedSomewhere→plain`、纯定义/空渲染→plain、≤2000、`oldText/newText` 承载渲染文本、删 `oldRender/newRender`。
3. 差异：先跨 gap 抵消相同 key（moved→reordered，不出卡）；相似度规范化去 Markdown 标记；单对 modified；gap 加权对齐 DP 顺序输出；`totalChanges` 真实卡片数；`whitespaceOnly`；`focus` 多 run/零侧/表头/`focusPartial`；`omitted` excerpt（added/removed）。
4. 元数据：`SkillDoc.strictRoot`（shared 小改）；strictRoot 去三字段稳定比较；`metaUnavailable`/`metaTruncated`/`metaDiffHidden`；`技能描述`；`metaUnavailable` 文案含其他设置。
5. 摘要/UI：`涉及` 位置概览；删除 fallback 重试（保留传输 FailureBlock）；中性 fallback/missing 文案；`onlyMeta`/reorder 修正；`改前/改后`；`无滚动区` 仅在无卡时；HTML 正则收窄；tabs 标签 en/de/ru 定稿；`reader.wholeCompareNote` 8 语重写；`reader.previewSame` 对齐；`两版全文`/`原文`/`整篇新增`。
6. 位置：章节栈算法与 `oldStart/newStart`；顶层标题无父不显示；文首非标题 `开头`。
7. 滚动/焦点：root wrapper 全分支 + effect 依赖 ready；冷打开验收；关闭焦点回位。
8. 预算/测试/DCR：shared 改 3 文件；routes ≤600；rows 0；domain 拆 scan/focus/defs/diff/build；测试拆多 spec；DCR 冻结清单加 shared 两文件；验收补 Round 2 全反例与真机种子；发布/回滚/口径更新。
