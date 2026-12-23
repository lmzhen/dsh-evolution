# 独立评审 Round 3 — 版本差异「改动预览」v3

- 基线：`evolution-1.0` @ `e90dc4f81`；设计 v3 commit `87ce1617e`；包版本仍 0.76.0（v3.1 已实现并隔离验收、未发布；3080 仍运行旧 0.76.0）。
- 方式：3 个新开的上下文独立子智能体（不使用 fork），只读；用平台 `fromMarkdown+gfm+math` 探针/仓库源码实测。主会话逐条回查/采纳后归档。本轮未写实现代码。
- 评审者：`review-protocol-r3`、`review-arch-r3`、`review-product-r3`。

## 三位结论

| 透镜 | 结论 | 一句话 |
|---|---|---|
| 协议/可落地性 | `adopt with changes` | A′ 接缝/接线/预算/缓存/DCR 骨架可进 Phase A；但 v3 片段器（list 状态、`\[`/围栏）、定义/引用层（假阳性/漏收/回落）、位置栈、focus 上限/摘要状态机有实测反例；H1–H5 修订+窄复核前不得 flip 默认 |
| 架构/替代方案 | `adopt with changes` | 方向与 A′ 成立；但 defs 是第三个 Markdown 扫描器，无法封闭（块上下文/容器围栏/HTML/多行 title/转义 label 反例）；建议 **A″-refs：本轮引用/脚注/方括号卡整项 `plain`（指向「两版正文」），删除 defs 层，引用上下文后置为证据驱动的切片 2**；scanner 修 list 状态；`changePreview` 改 required；`strictRoot` 值得；位置/focus/摘要修正 |
| 产品/语义/发布 | `sound with fixes` | 方向、默认、信息架构、发布切片成立；H1 无标题“开头”误标、H2 旧章节回退、H3 标题改名规则矛盾是默认 flip 硬门槛；M1–M6/low 文案与长卡、meta hidden、两版正文改名、too-large 默认、首版不可渲染默认、`涉及` 父路径、长修改卡减负；无需完整第 4 轮，v3.1 折入后做 delta 短复核即可 |

## 已回查并采纳（v3.1）

### 核心架构收敛：A″-refs（引用/定义退 plain，删除 defs 层）

- 架构/协议实测证明：定义能否成立取决于块级上下文（是否块起点、段落续行、通用 HTML 块、容器内围栏/首块）、多行 title、转义引号/`]`、容器内代码等；行扫描+前缀剥离无法封闭，过收会造幻链接/注入可见文本，漏收会丢链接。架构明确推荐 **A″-refs**。
- **v3.1 采纳 A″-refs**：`defs.ts`、形状校验、first-wins、容器扫描、传递闭包、≤2000 上下文、`definedSomewhere` 全部删除；`oldText/newText` 单一文本即原片段；引用/脚注/方括号/定义卡整项 `mode:'plain', reason:'refs'`，文案 `这一项含引用或脚注，这里按原样显示；「两版正文」里可以看到排版。`；普通 inline `[text](url)`/`![alt](url)` 仍正常 Markdown 渲染；代码内方括号不触发（检测先掩掉代码区间）；`plain` 卡仍有 focus/whitespaceOnly，用户一键到「两版正文」。
- 引用上下文/脚注定义渲染后置为**切片 2（证据驱动、不进 0.77.0 除非另行评审）**：DTO 不变（`plain`→`markdown`）、客户端零改动；门槛：真实语料 ref/footnote 卡占比有量 + 完整块上下文/定义收集反例全绿 + 独立评审。
- 简化后 domain 四文件：`scan.ts`（含 list 状态/保护态/章节栈/位置）、`focus.ts`、`diff.ts`、`build.ts`；无 `defs`。`plain` 触发保守（宁可多 plain，不误渲染）：去掉围栏/行内代码后，剩余的 `[`（含快捷键/引用/任务/脚注/定义/失效内联链接）或 `![` 未构成合法 inline link → plain；`[text](url)`/`![alt](url)` 合法 inline 放行；`<details>` 等仅提示。

### 高严重度修正（协议 H1–H5、架构 H1/H2、产品 H1–H3）

| # | 反例/问题 | v3.1 修正 |
|---|---|---|
| P-H1/架构H1 | `inList` 只看首非空行：`说明：\n1. 甲\n\n1. 乙`、`## H\n- a\n\n    ```…`、`intro\n- a\n\n  cont` 等丢失列表上下文→编号重置/正文变代码/围栏碎 | `hasList` 改为**本段已出现列表项行**（非保护态）的段级状态；空行合并、围栏/数学/HTML/脚注任意缩进保护均用 `hasList`；列出实测反例加入测试/种子 |
| P-H2/P-H3/架构H2 | 定义层过收/漏收/回落（段落续行、容器、HTML、多行 title、转义、`[note](see below)`、代码 span label、多行 shortcut、转义 label） | **A″-refs 整层删除**；保守 refs 探测：掩掉 fenced/inline code 后，仅放行合法 inline link/image（`[text](dest)`/`![alt](dest)`，dest 无空白/括号配对），其余任何 `[`/`![` 引用样 → `plain`；`[note](see below)`→plain；代码 span 内 bracket 不触发；`dp[i][j]`/`` `[^1]` `` 正常渲染；无幻链接/注入/漏链接（宁可 plain） |
| P-H4 | `\[` 闭符 `\\]` 被误当闭合；`$$` 的 `\\$$`/`$$$`；反引号围栏 info 含反引号 | `\[` 闭合要求 `]` 前紧邻奇数反斜杠（`/(?:^|[^\\])(?:\\\\)*\\\]\s*$/`）；开行若出现第二个 `\[` 可不开（保守）；`$$` 闭合要求尾部 `$` run 恰为 2 且前一个字符非 `\`、非 `$`（`$$$`/`\\$$` 不闭，保守保持开态）；反引号围栏开行要求 run 后 info 不含反引号，波浪号不限；`$$a+b$$ is formula.`/`$$   ` 规则保留 |
| P-H5/架构M4/产品H1/H2 | 位置栈：HTML 块内 `##` 被当标题；段末栈错标；`## C#` 被截；`start` 栈空误标；非 removed 回退旧章节；标题卡把父路径塞进 `涉及` | 章节扫描**复用 scan 的保护态**并跳过通用 HTML 块（`^ {0,3}<[A-Za-z]` 至空行）；`start`=该侧**首个非标题内容段**（前面没有任何内容；非“栈空”）；非 removed **只取 new 侧**（section 或 newStart→开头；否则不显示）；removed 用 old 侧；`heading?: true` 标记纯标题段，`涉及` 跳过标题卡；`## C#` 只剥 `[ \t]+#+[ \t]*$`；标题纯文本去链接/代码/`**`/`__`/`~~`（不伤 `my_skill_name`）；段含标题时按首行位置取（首行标题→该标题路径；首行正文→进入段时栈/开头；段内后续标题只更新栈）；标题-only 先按 level 弹栈再取父；测试 `<div>\n## h\n</div>`、`## 安装/p/## 配置/p` 单段、无标题多段、删标题+改正文、移到文首、`C#`、同级追加标题 |
| 产品H3/架构M2 | 单对规则 vs 标题改名删+增矛盾；`[A,B,C]→[B,A,D]` 单对误配 | **单对判定看 moved 抵消前该 gap 原始未匹配 old/new 各恰 1**：单标题改名→modified（不看相似度）；`[A,B,C]→[B,A,D]` 抵消 A 后旧 C/新 D 但原始 gap 不是单对 → 相似度 0 → removed C + added D；多候选才用相似度；单标题+正文重写（旧 [H,p]/新 [H2,p']）多候选→标题删+增、正文 modified；测试钉死 |
| 架构M1 | 空行边界变化：`A\n\nB→A\nB`、`## H\n\ntext→## H\ntext`、紧↔松列表被拆成 modified+removed/added 假卡 | 切段前先做**整篇 nonBlank 行序列**（保留行尾空白）比较：完全相同 → `changes:[]`, `totalChanges:0`, `reordered:false`（元数据照算）；摘要 `noBody` 文案“改动预览里没有可见变化（可能只改了空行、换行、列表间距或技能信息的写法/格式）；逐行差异请看原文”；紧↔松→0 卡+该提示；行尾空格/硬换行/缩进等行文本不同的仍由 `whitespaceOnly` 卡处理 |
| 架构M5 | `changePreview?` optional 无真实 double、静默降级 | 改 **required**：`HistoryPort.changePreview(oldRaw,newRaw): HistoryChangesData`；唯一实现 `HistoryService`；`rows/runtime.ts` 直传；routes 直接调用，仅 `try/catch`→`fallback error`；无“缺 port”分支；真实 `boot()` 测试覆盖；不新增 `ApiDeps` 字段 |
| 产品H1 | 无标题 3 段改第 3 段每卡都“开头” | `start`=该侧首个非标题内容段（见上）；改第 1 段→开头、第 3 段→不显示位置；文末新增段无位置；setext-only 无位置；`涉及` 不含开头 |
| 产品H2 | 删除标题/移到文首后 modified 回退旧 section | 非 removed 只取 new section/newStart，绝不回退 old；`涉及` 同源（removed→old，其他→new）；测试 A/B |
| 产品H3 | 标题改名自相矛盾 | 见上：单标题段（原始未匹配 1/1）→modified；多候选相似度；`## 环境准备→## 常见问题`（单独）→modified；`## 环境准备→## 常见问题` + 正文重写→标题删+增、正文 modified；`## 环境准备→## 环境准备好`（+正文改）→modified；设计/验收/单测统一 |

### 中/低修正（产品 M1–M6/L、架构 M3/M6/M7/M9、协议 M1–M7/L）

- **`metaDiffHidden` 卡与摘要**（产品 M1/协议 M2）：`HistoryMetaChange` 增 `hidden?: true`；hidden = `old!==new && (cp(old)>2000 || cp(new)>2000) && prefix2000(old)===prefix2000(new)`（按码点前缀，不比较带 `…` 输出）；卡片 hidden 项只显示一次截断值 + `变化在未显示的部分，可到原文查看`（不再并排两份）；摘要 `metaDiffHidden ? 第二句 : metaTruncated ? 第一句 : 无`；测试。
- **`两版全文`→`两版正文`**（产品 M2）：`reader.compare` 值、`wholeCompareNote`（8 语重写，明确每版最多 2 万字/长文只显示前一部分）、`PreviewPair` aria-label、fallback/文案统一；en/de/ru `Both versions`/`Beide Versionen`/`Обе версии` 本中性；不再称“全文/完整”。`reader.previewSame` 对齐“技能信息”。
- **fallback 默认统一 `原文`**（产品 M3/协议 M7）：所有 fallback（too-large/parse-failed/error/缺 changes）默认 `source`；`missing` 仅 `available:['source']`（不出两版正文 tab，避免旧 body FailureBlock 重试）；`missing` 提示 `上一版内容缺失，无法比较；以下按整篇新增显示（长文只显示前一部分）。`；`missing` 时 raw 统计改为 `上一版内容缺失，以下按整篇新增显示：+{added} 行`（不显示“vX 与 vY 比较”）；`hunks===0` 无 fallback 提示（正常无差异/首版 noBody）；`oldRaw===''` → parse-failed；`optBool` 校验在 `reqName`/`v` 校验后、读取 versions 前（非布尔字符串/数字/对象→BAD_REQUEST，field includeChanges，HTTP 200 信封；null/缺省同未传；首版+非布尔同样先报错）。
- **首版不可渲染默认 `原文`**（产品 M4/架构 M3）：`resolveDiffModes` 首版用 `d.hunks[0].newText` 经 `displayBodyText`+`classifyDisplayBody` 判；`render`→默认 `new`；frontmatter-only/malformed/其他→默认 `source`；tabs 仍 `整篇新增 | 原文`；`PreviewSingle` 保持 `noRenderBody`（切 new 时）；`firstVersionNote` 增暗示 `开头的技能信息请看原文`（`reader.firstVersionInfoHint`）；首版 `new` 无 raw 统计。
- **长修改卡减负**（产品 M5）：`modified` 且 `oldText/newText` 任一侧 >800 码点或 >15 行 → 默认只渲染 `改后` 全文；`改前` 全文放 `<details className="evo-change-before">`，summary `查看改前全文`（默认折叠，focus 始终置顶）；短片段仍上下双份；added/removed 不变；`large` 无全文；测试/种子记录 30 项列表、30 行表格、100 行代码、5k 段落单卡高度与 20 卡总高，断言 focus 展开前可见；helper `isLongModified` 纯函数；`changes.showBeforeFull`。
- **`涉及` 跳过标题卡**（产品 M6）：`heading?: true`；locations 从可见卡取 `removed → oldSection`，其他 → `newSection`；跳过 heading 卡、空、开头；去重 ≤6 + `…`；摘要 `涉及章节：{paths}`/`当前显示涉及章节：{paths}`（产品 L1 可选采用“涉及章节”）。
- **摘要独立输出**（产品 M1/M3、架构 M3、协议 M3）：删除 `onlyMeta` 与 `onlyOtherSettings`；规则：① `totalChanges>0` 正文总/计数；② `locations` 非空 → 涉及章节；③ `metaChanges.length>0` → `技能信息已更新`；④ `metaOtherChanged` → `其他设置也有更新，原文可查看`；⑤ `metaUnavailable` → `开头的技能信息这里没法比较（写法没能解析），有没有变化请到原文查看；其他设置也一样。`；⑥ `metaTruncated` → `技能信息较长，只显示前一部分，可到原文查看`；⑦ `metaDiffHidden` → `技能信息较长，变化在未显示的部分可到原文查看`（与⑥ else-if：hidden 优先）；⑧ `reordered`：`changes.length===0` → `正文只调整了内容顺序，文字没有改；顺序可看「两版正文」或「原文」（长文只显示前一部分）。`；否则 `另有内容只换了位置`；⑨ `noBody` 仅当无正文卡、无 metaChanges、无 other、无 unavailable、无 reordered：`改动预览里没有可见变化（可能只改了空行、换行、列表间距或技能信息的写法/格式）；逐行差异请看原文`。所有条件独立/else-if 明确；测试全组合含 only-other、metaUnavailable-only、metaUnavailable+正文、meta+reorder、metaTruncated/metaDiffHidden。
- **`focus` 细则**（协议 M4/架构 M6/产品 M5/L）：常量 `focusMax=240`, `focusMaxRuns=3`, `focusContext=24`, `focusMaxLines=400`, `focusLcsMaxCells=200_000`, `focusUnitMax=80`；多行 LCS 仅当两侧行数 ≤400 且乘积 ≤200k，否则退“公共前后缀 + 前 3 个差异行/首 240 码点”，`clipped:true`；单行拆句加英文 `.`（后随空白），>80 单元→退字符公共前后缀首差异窗，`clipped`；run 上下文 24 码点、` … ` 计入 240，超出从尾部截并 `clipped`；`clipped` 条件列全；表头基于**原片段**首两行（`|`+分隔行），改行不含表头时加表头（≤80 码点）+`\n…\n`，表头自身改时用各自旧/新表头；0 行侧→`''`，客户端只显示非空侧；两侧去空白相同→`whitespaceOnly:true` 且不输出 focus（`large` 也先算 `whitespaceOnly`，置 flag；omitted+whitespaceOnly 卡显示空白提示 + large 文案）；`whitespaceOnly` 文案 `这一项的显示效果可能不同（只调整了空行或空白）。`；`focus.old/new` 两侧皆空不发 focus；`large` 仍算 focus（非 whitespaceOnly）；`excerpt` added/removed 首 240 +`…`；`focusPartial` 标签 `改动处（只摘录前一部分）`。
- **成本/性能上限**（协议 M5/架构 M6）：`cost = cp(oldText)+cp(newText)+cp(excerpt)`；`used+cost>24000 && changes.length>0` 停止；首条 ≤12,240（无追加定义）必入；`maxSegments=1000`、`maxLines=8000`、`maxRawChars=200_000`；gap 相似度 DP 仅当 `oldGap*newGap ≤ maxPairCells=20_000` 且每段预计算 bigram，否则该 gap 不做 modified 配对（removed/added 按顺序输出）；`maxChanges=20`；响应上界按码点约 24k + focus 20×480 + excerpt 20×240 + sections 20×480 + meta 12k + base hunk ~40k ≈ **100k 码点**（UTF-16 可能更大；文档列明）；服务端 1000 段/200k 压测记录（目标 P95 ≤1s；超限记录并调阈值回评审）。
- **`missing`/fallback 细节**（协议 M7/架构 M7）：见上；验收限定“fallback 提示区无重试按钮”；传输失败仍 FailureBlock；`PreviewChanges` 无卡只摘要。
- **moved 抵消全局化**（协议 M1/架构 M2）：对去掉 LCS 锚点后的**全篇未匹配** old/new 按 key 计数全局取 min 抵消（按出现顺序移除）；`[A,B,C]→[B,A]`、`[A,B,C]→[B,A,D]`、`[A,B,C]→[B,A,C edited]` 测试；`reordered` 定义明确为“精确 key 的 moved 抵消/纯重排”，`[A,B]→[B',A]`（改写+移动）不置 true（限制写明）；单对判定用抵消前原始 gap（见上）。
- **`strictRoot` 边界**（协议 M2/架构 L4）：`readStrictFrontmatter` 所有成功分支都返回 `root`（空块/空 YAML 给 `{}`）；`SkillDoc.strictRoot`；builder `strictRoot ?? {}`；`stableStringify` 类型标签处理 NaN/Infinity/null/undefined；`metaDiffHidden` 用 cp 前缀；`metaUnavailable` 时 meta 全空；`metadata`/other mapping via strictRoot。
- **账本更正**（协议 L1/架构 M8）：`shared/skilldoc.ts` **不在**冻结账本；本轮 contracts 重基线仅 `shared/contract.ts`、`shared/frontmatter-block.ts`；`skilldoc.ts` 改动不入账（仍受预算/结构约束）；新客户端 3 文件入 ui-i18n（82→85），账本 127→130，contracts 6、ui-i18n 85；DCR 写明。
- **测试可行性**（协议 M6/架构 M9）：`tests/**` 不 import 平台 mdast/math；domain 单测只断言扫描器/DTO 输出或手写不变量；**lab 一次性差分脚本**（`upstream-rc4` 内用 mdast+gfm 对非 math 种子/片段对照，math 用真机 `MarkdownText`/DOM 或 lab 桩）结果入 `evidence/differential.json`；真机种子覆盖 math/HTML/list/定义边界；不新增依赖。
- **HTML 提示**（产品 L3/架构 L2）：仅对**已知 HTML 元素标签**（`details/summary/div/span/p/br/a/img/table/pre/code/kbd/sup/sub/mark/b/i/strong/em/ul/ol/li/blockquote/hr/h1-h6/section/article/aside/figure/figcaption/del/ins/small/textarea/script/style/iframe/video/audio/picture/source/svg` 等）提示 `这里含 HTML 或尖括号标签，按原样显示`；`<https://…>`/`<user@example.com>`/`<string>`/`<!--注释-->`/`<?…?>`/CDATA 不提示（注释按平台实际显示；真机验证）。
- **`noBody`/`reordered`/`totalPartial` 文案**（产品 L1/架构 L1）：见上；`totalPartial` `其余请看原文或两版正文（长文也可能只显示前一部分）`；fallback `这里无法显示改动预览；可在「两版正文」或「原文」查看（长文只显示前一部分）。`；`large` `这一项较长，这里只显示摘录；其余内容这里看不到，原文和两版正文也可能只显示前一部分。`；`plainRefs` `这一项含引用或脚注，这里按原样显示；「两版正文」里可以看到排版。`；`reorderedOnly`/`reorderedNote` 见上。
- **`whitespaceOnly`/`onlyMeta`**：`onlyMeta` 删除；`noBody` 由 nonBlank 行相同/无卡判定；`whitespaceOnly` 行内空白。
- **`DEFAULT_DIFF_MODES`**（架构 L7）：`changes.ts` 导出 `DEFAULT_DIFF_MODES = { normal:'changes', first:'new' }`；默认 flip 用独立 commit 只改该常量/相关断言；回滚=revert 该 commit；整功能回滚=revert 客户端提交；服务端 `changes` 可留。
- **`HistoryPort` required**（架构 M5）：见上；无缺 port 分支；新增真实 runtime 测试与 throw stub（`try/catch` → fallback error）。
- **产品 L4 docs**：`docs/features.md`/README/旧 `IMPLEMENTATION-AND-ACCEPTANCE.md` 加历史口径说明；更新 new docs；`grep 整篇对照|Whole-document view|全文比較` 在 src/docs/README 归零（历史 audits 保留原文加注）。
- **产品 L5**：保留 `改动预览`、`技能描述`、`适用场景`；8 语母语审校/en/de/ru 真机截图仍未验证（发布前补/书面接受）。

## 未采纳/收窄

- **引用/脚注上下文渲染**：本轮不实施（A″-refs），改为 plain 卡 + 指向两版正文；列为切片 2（DTO/客户端不变，证据驱动）。理由：R2/R3 两轮实测均证明手写定义/引用层无法在 domain 内封闭；架构推荐、协议接受“拿不准退 plain”；C 端 loss 有限（原文完整可见、focus 保留、两版正文一键）。
- **标题改名一律相似才 modified**：改为单标题段（原始未匹配 1/1）必 modified；多候选相似度；`## 环境准备→## 常见问题` 单独改名→modified；+正文重写→标题删+增/正文 modified（产品 H3/架构 M2）。
- **保留 `位置`**：不砍；按 M4/H1/H2 修正（HTML 块跳过、start 首内容、按侧、heading flag、首行定位）；setext/缩进 ATX/容器内标题不建栈为已知限制。
- **`两版全文` 名称**：改 `两版正文`（产品 M2）。
- **`too-large` 默认 compare**：改为所有 fallback 默认 source（产品 M3/协议 M7）。
- **`missing` 仍显示两版正文 tab**：仅 source（架构 M7）。
- **`focus` 整段长卡折叠**：产品 M5 采纳：>800 码点或 >15 行的 modified，改前全文 `<details>` 默认折叠、改后全文默认显示；不砍渲染/不引入虚拟化。
- **`maxSegments` 1000**：保留 1000，配 `maxPairCells=20_000` 与 focus 上限；压测证据决定是否调。
- **不发布 0.77.0/3080 不动**：保持；发布前另走发布流程与批准（npm 指纹）。

## 仍然成立/做得好的方面

- A′ 接缝（单请求、可选字段、旧响应零变化、`rows` 0、无新 op/依赖、`HistoryService` 委托）；`strictRoot` 元数据；`totalChanges`/`truncated`/不计 moved 卡；不切 ATX/合并优先；focus/whitespaceOnly/omitted/excerpt 的 C 端方向；`改前/改后`、`改动处`、`涉及`、无开关、两级回滚；验收/证据/发布口径。

## v3.1 变更摘要

1. 引用/定义层整体删除（A″-refs）；保守 refs plain 探针 + 合法 inline link/image 放行；plain 文案指两版正文；切片 2 后置。
2. `hasList` 状态；`\[`/`$$`/反引号围栏转义与 info；多段脚注/HTML 保护保留。
3. 位置：与扫描同源保护态、跳过 HTML 块、start=首内容段、按侧取、`heading` 标记、首行定位、`C#`、纯文本规则。
4. diff：全局 moved 抵消；单对用抵消前原始 gap；相似度去标记；DP 顺序；`reordered` 精确定义；nonBlank 行相同→0 卡；`whitespaceOnly`。
5. focus：多 run/零侧/表头/常量/上限/裁剪/长卡折叠。
6. 元数据：`strictRoot` 全分支 root、`hidden` per field、`metaDiffHidden` cp 前缀、`metaUnavailable` 文案。
7. 摘要：独立条件、删除 onlyMeta/onlyOtherSettings、`涉及章节` 跳过标题、`noBody`、fallback/missing/reordered 文案。
8. 首版：可渲染默认 new、否则 source；`firstVersionInfoHint`；`PreviewSingle` noRenderBody。
9. 两版正文改名；fallback 全默认 source；missing 仅 source/无两版正文/统计改写；无卡不渲染区域；HTML 标签白名单。
10. 接线：`changePreview` required；DCR 账本更正（skilldoc 不入账）；测试 lab 差分；成本/响应/上限；`DEFAULT_DIFF_MODES`；长卡折叠；验收种子/反例/性能/旧 30 项改写。
