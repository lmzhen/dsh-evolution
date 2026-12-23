# 技能 Markdown 阅读设计 — 独立评审 Round 2 记录

- 评审对象：`SKILL-HISTORY-MARKDOWN-DESIGN.md` **v2**（基线 `evolution-1.0` @ `41a263c37`，平台 `0.3.0-rc.4`）
- 评审方式：3 个**新开的**上下文独立子智能体（`subagent`，非 fork；未复用 Round 1 评审者），只读源码；透镜分别为协议/可落地性、架构/替代方案、产品/语义/视觉/发布。
- 评审时间：2026-12-23 18:00–18:19（Asia/Shanghai）
- 结论：三位均为 **`adopt with changes`**（无 `reject`；均认为方向/主架构成立，但各有中级别问题需写回设计）。按用户“方案审查通过后再实施”，本轮不改实现代码；修订为 **v3** 后进入 Round 3 验证。

## 1. 三位评审结论

| 评审者 | 透镜 | Verdict | 一句话结论 |
|---|---|---|---|
| review2-protocol | 协议/可落地性 | `adopt with changes` | `/client`+inject+tsconfig+G02/G05/ANCHORS 链成立；但 PreviewSide 自取数结构与 same-static 不重复渲染矛盾、same-truncated 单侧截断失实、非截断未闭合 YAML 仍会进渲染、freeze 重基线不是 prepare-release 行为 |
| review2-architecture | 架构/替代方案/复杂度 | `adopt with changes` | `/client` 静态导入 + body + B 是当前约束下最诚实最简合法路线；但冻结账本机制写错、未截断/前导空白的 frontmatter 仍能进渲染、same-truncated 单侧/硬编码 2 万不实、长对照把“收起比较”埋到文末且 B′ 无门槛 |
| review2-product | 产品/语义/视觉/发布 | `adopt with changes` | Round 1 四个高项已修实；但 B 是整篇对照不是版本差异、截图恰是首版 diff 却被列非目标；原文 hunk 自己只显示前 40 行/2 万字，“逐行精确差异请看原文”过度承诺；empty/截断文案自相矛盾；对比度/字号部分已知低于目标却写成“若/必要时”；冻结/发布路径不自洽 |

## 2. 评审原文要点（归档摘录）

### review2-protocol
- 中 1：`PreviewSide` 各自 `useQuery` 并“data 才渲染”与 `same-static`/`same-truncated` 需先比较两侧 `display` 再决定不重复渲染相矛盾。最小修正：把两侧 `useQuery` 无条件上提到 `PreviewPair`（仅由 `PreviewDiff` 在 `d.against !== null` 时条件挂载）；先处理双侧 loading/failure，再 `classifyPreviewPair`；`PreviewSide` 纯展示；`d.against===null` 单侧用 `PreviewSingle` 调一次。
- 中 2：`same-truncated` 条件“至少一侧 truncated”与文案“两版都只预览到前 2 万字”冲突；反例：旧版 raw 恰 20,000 grapheme 未截断，新版追加 100 字截断后 display 相同。须区分或改“至少一版…”，且不硬编码 20,000。
- 中 3：`unclosed-frontmatter` 仅在 `truncated` 时生效；非截断未闭合/非法 frontmatter（`---\nname: x\n`、开头带空白）`displayBodyText` 回原文 → 判 `render` → YAML 进 `MarkdownText`。修正：`locate===null && stripBom(display).trimStart().startsWith('---')` 无论是否截断都归 `malformed-frontmatter`；补夹具。
- 中 4：`prepare-release.mjs` 对 `ledger|freeze` 匹配数 0，重基线不是它的行为；`check-freeze` 逐字节比 122 条；新文件不入账本；`release.yml:77-82` 不带 allowed 跑 freeze。修正：写明二选一可执行步骤（最终树重基线，新增文件纳入 ui-i18n；或 DCR allowedPaths 放行后发布切片重建），脚本放 `_lab`（scripts files 29/30），并补 `scripts.lines 7393/8000`。
- 低：`no-diff` 分支与“hunks.length===0 不挂 PreviewDiff”矛盾；empty 隐藏切换却提示“请查看原文”；`reading.ts` 禁平台 import 但返回 `MarkdownLabels` 类型冲突；VersionDiff 的 `useState` 必须在早返回之前；测试路径应写 `packages/evolution/tests/client/reading.test.ts`。
- 未验证：真实 tsc/build/boot、视觉、G05 `--platform`、G06/G07/fresh registry。

### review2-architecture
- 中 1：冻结重基线并非 `prepare-release` 行为；账本 122 条、77 条 `ui-i18n`、`allowedPaths=[]`、`scope.version=0.76.0`；改 `SkillDetail.tsx`/`target.ts`/`extra.css.ts` 任一即 `check-freeze` 红；新文件不在账本内。须写明最终树重基线（新 client 文件纳入 ui-i18n、全量重算、`allowedPaths=[]`、留 diff/日志、脚本放 lab 不占 scripts 名额）或 DCR 临时 allowedPaths 后发布重建；预算补 `scripts.lines 7393/8000（余 607）`。
- 中 2：`classifyDisplayBody` 漏“未截断、frontmatter 不在第 0 行”：`locateFrontmatterBlock` 要求 lines[0] === '---'，前导空行/BOM/尾随空格的 `---` 都会 `found===null` → `display` 原文 → 非截断归 `render`。修正：`locate===null && trimStart().startsWith('---')` 归 `malformed-frontmatter`，无论是否截断；补夹具。
- 中 3：`same-truncated` 单侧反例；文案“两版都”与三处硬编码“2 万字”不实；修正：区分双侧/单侧或改“至少一版…”，用 `{shown}/{total}` 或“预览上限”，不写死 20,000。
- 中 4：整篇对照内联，`收起比较` 在 `SkillDetail.tsx:144` 位于 `VersionDiff` 之后；两篇各 20k → 5–12 屏；“收起比较”够不到；B′ 只少渲一侧不解决埋没列表。修正：切换与“收起比较”同一顶部工具条；给对照独立滚动/最大高度或单侧切换；给 B′ 可测门槛（或不做 B′），验收加 ≥8k 字首屏可收起；两篇 20k 同步 parse/挂载耗时需实测。
- 低：`reader.noBody` 文案与空正文无切换矛盾；G02 不应新增第二份注册表，按现有前缀对称放行精确 `${pkg}/client`；`reading.ts` 位置定死并允许 type-only import `MarkdownLabels`；脚注重复 id 只是无效 HTML，无跳转消费；`extra.css.ts` 禁止 `transition:`，toggle 不做动效或进 motion；预算补 scripts.lines。
- 已核对成立：`/client` 运行时映射、ui-primitives 为 immediately row、inject 增列有平台先例（ui-agent-team/ui-jobs/ui-schedule/ui-session-panel/ui-subagent 均列）、tsconfig reference 路径正确、G05/G02/ANCHORS/消费方改动点完整、B 为当前约束下最优诚实选择、查询/组件边界与 ErrorBoundary 复用合理。

### review2-product
- 中 1：B 是“两篇全文”不是“版本差异”；用户截图恰是首版 diff，而 v2 把首版 diff 列非目标。首版 diff 无需改服务端：`q.skillDiff` 的 `against` 可选，缺省时首版返回 `against:null`/`before=''`/整份 new hunk。至少应纳入本轮或明确需用户确认不做；B 须用户确认（“120 行只改 1 行”整篇对照无改动标记，是降级成新的对照阅读）。
- 中 2：“逐行精确差异请看原文”过度承诺：原文 hunk 自身只显示改动区前 40 行 / 2 万字（`textDiffMaxLines:40`、`textDiffMaxChars:20_000`），截断只写“差异较长，只显示前一部分。”；>2 万字的 `history.body` 也只到前 2 万字，B 不“语义完整”。修正：文案写清两条上限；加 60 行改动夹具断言两处提示。
- 中 3：未截断未闭合/非法 frontmatter 仍进 `MarkdownText`（反例同前）；去掉 `truncated &&`；补两个夹具。
- 中 4：empty 隐藏切换却提示“请查看原文”；`truncatedWarn`“请以原文为准”为假（原文也是同一个截断 `display`）；`previewTruncatedSame` 单侧反例。修正文案。
- 中 5：长文整篇对照埋没版本列表/收起；B′ 不是回退；修正：顶部工具条 + 最大高度/独立滚动或单侧切换 + 可判验收（≥8k 字 ≤1 次点击收起）。
- 中 6：视觉判据不闭合：亮色平台链接 4.23:1、亮色 Shiki 注释 3.18 / 字符串 3.30 / 参数 3.43 / 关键字 4.42，低于 4.5；正文主色 18.90/17.45 通过；body h1 21/700、h2 19、h3 18 与 20px 详情标题/14px 分区标题冲突是已知而非可能；验收须写死校准边界（h1 ≤18px 且 ≤详情标题、h2 ≤16、h3 ≤14.5、块间距 ≤16、最大宽度定值）与对比度口径（正文/evo chrome ≥4.5；平台链接/Shiki 低对比为已知限制 + 实测值，不声称无对比度问题）。
- 中 7：冻结/发布路径不自洽：`prepare-release` 只改版本并打包，不碰 freeze/expiry；若 Phase 2 bump 0.77.0 则 `RELEASE_VERSION` 仍 0.76.0 → G05 红；`verify-expiry` 以 targetVersion 0.77.0 为 current → `EXPIRED`。须写清两条路径：只实施不发布（版本 0.76.0，冻结用 DCR allowedPaths 或最终树重基线；不动 expiry）；发布切片（一次性 bump manifests+RELEASE_VERSION+targetVersion+expiry 续 0.78.0+ledger 重基线+G05 证据）。
- 低：切换控件位置未定；`hunks.length===0` 时开关/`no-diff` 分支未定；Merge 正文是 `<p>` 不是 `<pre>`；代码默认换行（点“不换行”才横向滚动）；DOM h2→h3→h1 跳级为已知限制。
- 已核对成立：`body` 正确（compact 3.71:1 实测）；平台文档面均 body；`MarkdownText` 接口/labels/omitHtml/streaming/ErrorBoundary 形状；`display` 边界；差异默认与命名；数据层/缓存；发布锁定点；验收主体可判。

## 3. 主会话源码回查与采纳/拒绝表

| # | 严重度 | 发现 | 源码回查结论 | v3 处理 |
|---|---|---|---|---|
| 1 | 中 | PreviewPair/PreviewSide 取数与 same-* 决策矛盾 | **实锤**（逻辑推演 + `useQuery` 仅按 key 订阅，`hooks.tsx:14-24`）。若两侧各自 `useQuery` 并直接渲染，无法先比较两侧 `display` 再决定不重复渲染 | **采纳**：`PreviewPair` 无条件各调用一次 `useQuery(q.skillBody,{name,v:against})`/`{name,v}`；先处理两侧 loading/failure；两 data 齐后 `classifyPreviewPair` 决定；`PreviewSide` 改为纯展示（收 body）；`d.against===null` 由 `PreviewSingle` 单次查询；`PreviewDiff` 仅由 `VersionDiff` 条件挂载 |
| 2 | 中 | `same-truncated` 单侧截断失实 + 硬编码 2 万字 | **实锤**：`bodyViewOf` 按 raw >20,000 判截断（`routes.ts:125-128`）；旧 20,000 未截断 + 新 20,100 截断后 display 相同 | **采纳**：分类结果改 `same-static` / `same-partial`（至少一侧截断）；文案不含“两版都/2 万字”固定值：`reader.samePartial` = “至少一版只显示到预览上限，两版预览相同；后文可能有差异；逐行精确差异请看原文（原文差异超过上限时也只显示前一部分）。”；`reader.previewTruncatedSame` 删除；单侧/双侧截断反例入测试矩阵 |
| 3 | 中 | 非截断未闭合/非法/前导空白 frontmatter 仍进渲染 | **实锤**：`locateFrontmatterBlock` 要求第 0 行 `---`（`frontmatter-locate.ts:27-38`），`displayBodyText` 在 `found===null` 返回原文（`:50-54`）；`---\nname: x\n`、`\n---\nname: x\n---\n` 等非截断样例会归 `render` | **采纳**：去掉 `truncated &&`；`classifyDisplayBody`：`empty` → `frontmatter-only`（`found!==null && found.body.trim()===''`）→ `malformed-frontmatter`（`locate===null && stripBom(display).trimStart().startsWith('---')`，无论截断与否）→ `render`；`noRenderBody` 提示 + 原文可看；如果正文本身以 `---` 开头且通篇无闭合/构成完整块，保守不渲染，记入已知限制；补非截断未闭合、前导空白/BOM 夹具 |
| 4 | 中 | 冻结重基线不是 `prepare-release` 行为；路径会卡死 | **实锤**：`prepare-release.mjs` 检索 `ledger|freeze` 命中 0；账本 122 文件 / `ui-i18n` 77 / `allowedPaths={dcr:'DCR-12',paths:[]}` / `scope.version=0.76.0`；`check-freeze` 只按账本逐字节比；`release.yml:77-82` 不带 allowed；`scripts.lines` 7393/8000 | **采纳**：v3 写两条可执行路径：**只实施不发布** → DCR 临时 allowedPaths 放行本次冻结文件（或最终树重基线：新 client 文件纳入 `ui-i18n`、全量重算 sha256、`allowedPaths=[]`、scope.version 保持 0.76.0），重基线一次性脚本放 `D:\dsh\_lab\...`（不写入 `packages/scripts`），提交 ledger+diff/日志+DCR；`check-freeze` 必须绿；`prepare-release` 不更新 ledger；**发布 0.77.0** → 同轮 bump manifests/`RELEASE_VERSION`/`targetVersion=0.77.0` + expiry 续 0.78.0 + ledger 重基线到 0.77.0 + G05 证据/CI/fresh/3080；两路径不得混用（不运行半发布） |
| 5 | 中 | 长对照把“收起比较”埋到文末；B′ 回退不解决 | **实锤**：`SkillDetail.tsx:144` 的 `收起比较` 在 `VersionDiff` 之后；`VersionDiff` 无 max-height；`docs/configuration.md:258` 允许正文至 100k 字；`extra.css.ts` 无对照高度限制 | **采纳**：① `VersionDiff` 接收 `onClose`（或 `onClose` 渲染在顶部工具行），顶部工具行 = `ReadingToggle` + `收起比较`，不随文档下沉；② 整篇对照预览放入 `.evo-compare-scroll` 有界区域：`max-height: min(70vh, 720px); overflow-y: auto; overscroll-behavior: contain;`（顶部工具条在区域外）；整篇对照用内部滚动换取版本列表可达；顶部条始终可见；验收：≥8k 字技能，打开对照后“收起比较”首屏可见且 ≤1 次点击收起，下一条版本行在预览块后可达；③ 取消 v2 的模糊 B′ 回退说法，改为“若真实长文挂载耗时/可用性不达标，再按测量决定 B′/单侧切换/服务端方案，不静默降级”；记录两篇各 20k 同步 parse/挂载耗时与长任务指标（Shiki 视口门控只免高亮，不免 parse/React） |
| 6 | 中 | 首版 diff 被排除而用户截图正是首版；B 需用户确认（整篇对照不是逐行差异） | **实锤**：`q.skillDiff` 的 `against` 可选（`queries.ts:13-14`）；`queryHistoryDiff` 缺省 against 对首版返回 `against:null`、`before=''`、整份 new hunk（`routes.ts:256-258`）；当前 `SkillHistory` 只对 `previous!==undefined` 显示比较（`SkillDetail.tsx:132,140`）；旧 0.69 `diff.first` 存在 | **采纳（设计建议，Round 3 复核）**：本轮纳入**首版 diff 入口**（旧 `diff.first` 的客户端恢复）：`SkillHistory` 对无上一版的行显示 `查看整篇新增`（仅 `list.length < 200` 时确认是首版；历史窗口满时不做首版入口，避免把窗口最旧行误称首版）；`VersionDiff` 的 `against` 改可选，首版调用 `q.skillDiff({name,v})`（不传 against）；源文统计用 `reader.firstVersionStat`（“这是第一版，整篇都是新增：+{added} / −{removed} 行”，8 语，参考旧 `diff.first`）；空 `oldText` 不输出 `- ` 空行；首版 `d.against===null` 走 `PreviewSingle`（仅“这一版 v{v}”正文预览），说明 `reader.firstVersionNote`；B 仍诚实命名 `原文 | 整篇对照`，不标行级差异；**不实现 A′/服务端 DTO**；最终用户若要求“差异附近渲染”，另立设计；发布前在说明中明确 B 语义 |
| 7 | 中 | 原文 diff 自身 40 行/2 万字上限，“逐行精确差异请看原文”过度承诺；B 不“语义完整” | **实锤**：`diffFacts` `window()` 截到 `textDiffMaxLines`/`textDiffMaxChars`（`routes.ts:151-158`；`contract.ts:12` 40 行/20,000 字）；`history.body` 各侧 20k；现有截断文案只有“差异较长，只显示前一部分。” | **采纳**：删除“语义完整/完整正文”等词；`reader.wholeCompareNote` = “整篇对照把两版正文排在这里，不标出改了哪几行；超过显示上限时只显示前一部分；原文按行标出差异，改动超过上限时也只显示前一部分。”；`reader.firstVersionNote` 同样说明上限；`reader.sourceDiffTruncated` 可复用现有 `差异较长，只显示前一部分。`；加 **60 行改动**夹具验收：原文显示现有截断提示、整篇对照按上限显示且不声称完整；`reader.samePartial` 同步说明原文上限 |
| 8 | 中 | empty/截断文案自相矛盾或失实 | **实锤**：`display.trim()===''` 时原文也空且无切换；`display` 被截断时原文=同一个截断文本，末尾同样不可见；`previewTruncatedSame` 单侧反例 | **采纳**：`reader.noBody` = “这一版没有正文。”；`empty` 不显示切换；`reader.noRenderBody` = “这一版没有可渲染的正文；请查看原文。”（有原文可切）；`reader.truncatedWarn` = “只显示前 {shown} / 共 {total} 字；后面的内容这里看不到。”；删除“以原文为准/两版都只预览到前 2 万字”；整篇对照上限提示统一用“预览上限/显示上限”，具体数字由 `{shown}/{total}` 与文档说明（当前 20k/40 行）给出；测试覆盖 empty/单侧/双侧/恰好 20000+1 |
| 9 | 中 | 视觉判据不闭合：平台链接/Shiki 亮色低于 4.5；标题层级与 20px 详情标题冲突是已知；校准写成“必要时” | **实锤**（评审实测 + token 核对）：`design-platform.css:267` 亮色 `--dsw-alias-link` 为 deepseek-500（rgb 65,118,230，白底 4.23:1）；`shiki.css:11-14` 注释/字符串/关键字/参数亮色 3.18–4.42；`gradient-shadow-text.css:65-84` h1 21/700、h2 19、h3 18；当前详情标题 20/700、分区标题 14/650、正文 14/1.55、代码 12.5 | **采纳**：① 明确**必做**最小作用域校准（不是“必要时”）：`.evo-skill-detail .evo-md` 下 h1 ≤18px（≤详情标题 20px）、h2 ≤16px、h3–h6 ≤14.5px，标题上下边距 ≤12/8px（h2/h3 更小），段落/列表/引用块间距 ≤8px，首尾块无多余外边距；`max-width` 取 `min(100%, 72ch)` 并在 1280/1440 截图定值；代码字号若平台 11px 与当前 12.5px 不协调，仅在 `.evo-md` 局部通过平台 token（先核对 `--dsh-code-font-size` 被 CodeBlock 消费）对齐到 `--evo-fs-12-5`；不改颜色/代码着色、不用 `!important`/`data-markdown-variant`；② 对比度口径：evo chrome + 正文主色 ≥4.5（亮 18.90/暗 17.45 实测通过）；平台亮色链接 4.23、Shiki 3.18–4.42 为**已知平台配色限制**，记录实测值，不声称“无对比度问题”；若要求链接/代码也达 AA，另立作用域 token 覆盖方案（本轮不做）；③ 验收按数值判：标题字号/边距/段距/最大宽度/截图/对比度口径；DOM h2→h3→h1 跳级列为已知限制；④ 代码块默认 `localWrapped=true`，默认换行、点“不换行”才横向滚动，验收按实际行为；表格由平台滚动容器处理 |
| 10 | 低 | G02 再建“已登记包”注册表会与 G05 漂移 | **实锤**：`verify-structure.mjs:435-444` 现为纯前缀允许根导入；G05 才是包白名单 | **采纳**：G02 按现有前缀对称放行精确 `${pkg}/client` 公共子路径（仍拒 `/client/x`、`/src`、`/lib`），不引入第二份名单；G05 保持包白名单并在 import 时剥离 `/client` |
| 11 | 低 | `reading.ts` 禁平台 import 与 `MarkdownLabels` 类型冲突；位置未定 | **实锤**：设计自相矛盾 | **采纳**：定死 `packages/evolution/src/client/ui/markdown/reading.ts`；允许 `import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'`（仅类型、Node 运行擦除，flat `node --test` 可用）；或本地结构类型；实现时用 type-only import 并实测 flat 测试；纯函数不 import React/运行时平台值 |
| 12 | 低 | `no-diff` 分支不可达；hooks 位置；测试路径；`scripts.lines`/transition 等 | **实锤**：`hunks.length===0` 不挂 `PreviewDiff`；`VersionDiff` 早返回需 mode state 在之前；测试根目录 `packages/evolution/tests`；`extra.css.ts` 禁 `transition:` | **采纳**：`classifyPreviewPair` 只返回 `same-static | same-partial | compare`（删除 `no-diff`；父级在 `hunks.length===0` 时不挂载对照/不发请求，并保留现有无差异提示）；`VersionDiff` 的 `useState` 放在 loading/failure 早返回之前（或拆外壳/内容子组件）；测试路径 `packages/evolution/tests/client/reading.test.ts`；新函数 <80 行；toggle 不做 `transition`（或仅 motion.css，但本轮不做动效）；`scripts.lines` 7393/8000 列入预算；Merge 正文是 `<p>` 非 `<pre>`（非目标表述校准）；读取/保存 `d.against` 防御 |

**拒绝项**：不采用 A/A′ 片段渲染（本轮）；不采用服务端新增字段（本轮）；不采用 `compact`/token bridge/`DetailDocument`/`__dshClientRequire`/自研解析器；不为了长文改回无界 B′；不将发布 0.77.0 与实现捆在一起；不声称亮色平台链接/Shiki 全达 AA；不声称原文是完整 SKILL.md；不声称“语义完整”。

## 4. 仍成立/做得好的部分

- `/client` 导入链、ui-primitives 为 immediate baseline row、inject 增列有上游先例、tsconfig reference 路径、G05/G02/ANCHORS 修改点、消费方检查均成立（protocol/architecture 已核对）。
- B 仍是当前“不改服务端/DTO、不引依赖”约束下最诚实最简的合法路线；`body` 优于 `compact`（实测 compact 3.71:1；平台文档面均用 body）；ErrorBoundary 复用、q.skillBody 缓存/不可变、局部状态/key 重置、纯逻辑 flat 测试 + 真机验收分工成立。
- 数据边界：`display` 先截取再 displayBody、frontmatter-only 回原文、空正文、原文=display、diff 单 hunk/40 行/20k、`hunks.length===0` 当且仅当 raw 相等、当前 UI against 恒数字（v3 扩展首版可选 against）等均已核对。
- 发布锁定点（G04 expiry、targetVersion、RELEASE_VERSION/FAMILY_VERSION/contract.test、freeze 122/77/ui-i18n、fresh/3080）识别正确；v3 按两条路径写清。

## 5. v3 变更清单（对应 Round 2）

1. 首版 diff 纳入本轮：`查看整篇新增`（仅 `list.length<200` 确认非窗口截断时）、`VersionDiff.against` 可选、`q.skillDiff` 不传 against、源文首版统计/无 `- ` 空行、`PreviewSingle`；不实现 A′/服务端 DTO。
2. `PreviewPair` 上提双侧查询；`PreviewSide` 纯展示；`PreviewSingle` 单侧；`PreviewDiff` 仅条件挂载；`no-diff` 从 classifier 移除（父级处理）。
3. `classifyDisplayBody` 增 `malformed-frontmatter`（任何 `locate===null && trimStart().startsWith('---')`，不论截断）；`frontmatter-only`/`empty`；文案/夹具补齐。
4. `classifyPreviewPair` 改 `same-static | same-partial | compare`；去掉硬编码 2 万；`same-partial` 用“至少一版…”；`truncatedWarn` 改“后面的内容这里看不到”；empty 文案改“这一版没有正文。”。
5. 首版/整篇对照说明写清两条上限（正文预览上限、原文差异 40 行/2 万字）；删除“语义完整/完整正文”；60 行改动夹具。
6. 顶部工具条（toggle + `收起比较`）；整篇对照 `.evo-compare-scroll` 最大高度 `min(70vh,720px)` 内滚；验收 ≥8k 字首屏可收起/下一条版本可达；记录 20k×2 parse/mount 耗时；不做模糊 B′ 回退。
7. 视觉校准写死数值边界并改为必做；对比度实测口径（正文/evo 通过；平台亮色链接 4.23、Shiki 3.18–4.42 为已知限制）；代码默认换行、h2→h3→h1 跳级为已知限制。
8. 冻结/发布两条路径写清：不发布 → DCR allowedPaths 或最终树重基线（脚本在 lab、新文件入 ui-i18n、`allowedPaths=[]`、version 0.76.0；`prepare-release` 不更新 ledger）；发布 0.77.0 → 一次性 bump 全套 + expiry 续 0.78.0 + ledger 0.77.0；不混用。
9. G02 不建第二份注册表（对称放行精确 `/client`）；`reading.ts` 定位于 `client/ui/markdown/reading.ts`，允许 type-only `MarkdownLabels`；hooks 位置/test 路径/`scripts.lines`/无 transition 等修正。

## 6. 未验证与下一轮

- 本轮仍只读/设计，无实现代码；未跑真实 overlay tsc/build/boot/G05 `--platform`/G06/G07/fresh registry/截图/性能。
- 首版 diff 入口、B 语义是产品范围取舍；v3 已按用户截图纳入首版 diff 并诚实命名整篇对照；若用户/ Round 3 认为应改 A′ 或服务端 DTO，另行设计。
- 进入 **Round 3** 独立评审 v3；通过后按 Phase 1→2→3 实施，发布 0.77.0 作为独立决策。
