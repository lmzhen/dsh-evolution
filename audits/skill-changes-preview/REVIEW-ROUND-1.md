# 独立评审 Round 1 — 版本差异「改动预览」v1

- 基线：`evolution-1.0` @ `e90dc4f81`；设计 v1 `CHANGES-PREVIEW-DESIGN.md`；包版本仍 0.76.0（v3.1 阅读功能已实现并隔离验收，**尚未发布**；3080 仍运行旧 0.76.0）。
- 方式：3 个新开的上下文独立子智能体（不使用 fork），只读；分别从协议/可落地性、架构/替代方案、产品/语义/发布透镜审查 v1；评审原文不改仓库；主会话逐条回查源码后归档。本轮**未写实现代码**。
- 评审者：`review-protocol-r1`、`review-arch-r1`、`review-product-r1`。

## 三位结论

| 透镜 | 结论 | 一句话 |
|---|---|---|
| 协议/可落地性 | `adopt with changes` | 可选扩展 + domain builder 方向成立；但域模块导入 `domain/skills/skill-doc.ts` 会触发 R03 域环，漏改 `client/core/api.ts`，`catalogInvalid`/`moved`/refs/归一化/切分有多处源码级反例；修掉后可进入实施 |
| 架构/替代方案 | `adopt with changes` | 服务端结构化 raw 块 + 客户端 `MarkdownText` 方向正确；但 v1 九规则切分不是真“完整块”，`routes.ts` 只剩 16 非空行（单文件 600 上限），应把 builder 挂现有 `HistoryService/HistoryPort`（rows 0 改动）并改保守自包含片段；先 `added/removed/modified`，`moved` 后置 |
| 产品/语义/发布 | `adopt with changes` | “改动附近按完整 Markdown 块渲染”方向对；但 v1 的移动归因、修改块章节描述、长块内改动可见性、计数/摘要/兜底语义不够诚实，不能按 v1 直接设默认；修完后方向可作 C 端默认 |

## 已回查并采纳的高严重度问题

| # | 漏洞（评审证据 → 主会话回查） | 修正（v2） |
|---|---|---|
| H1 | **域环**：`domain/history-changes.ts` 若导入 `domain/skills/skill-doc.ts`，因 skills 子域反向导入 `(root)`（`skill-doc.ts:18 → ../text-metrics.ts`、`extract-plan.ts:20`、`plan-common.ts:21` 等）形成 `skills → (root) → skills`；`verify-structure.mjs:418-425,490-516` 报 `R03 DOMAIN_CYCLE`（G02 红）。回查：`skill-doc.ts` 确有 `../text-metrics.ts` 导入；`shared/skilldoc.ts:26` 即 `readSkillDoc` 本体。 | 新 builder 放 `domain/history-changes/`（`scan.ts`/`diff.ts`/`build.ts`），只导入 `shared/skilldoc.ts` 与 `shared/contract.ts`，不导入 `domain/skills/*`；`domain/history.ts` 根文件只导入 `./history-changes/build.ts`，无环。 |
| H2 | **漏改 `client/core/api.ts`**：`QueryParams['history.diff']`（`api.ts:77`）无 `includeChanges`；`queries.ts` 传该字段会 TS2353，overlay `tsc -b` 红；该文件在冻结账本 ui-i18n。回查：`api.ts:77` 确为 `{name,v,against?}`。 | `api.ts` 加 `readonly includeChanges?: boolean`（1 行）；列入修改清单与 DCR；`q.skillDiff` 的 params 不加该字段，load 内硬编码 `includeChanges: true`。 |
| H3 | **`routes.ts` 单文件硬上限**：评审实测 584/600 非空行（`budget-reading.json`、`verify-budget.mjs:50,116-119`），只剩 16 行；v1 按 platform 桶余 115 估算 ~10-15 行不成立。回查：`routes.ts` 非空行确为 584。 | 不为接线动 rows（`rows/runtime.ts` 保持 1492/1500、账本不变）；`HistoryPort` 加可选 `changePreview?(oldRaw: string|null, newRaw: string): HistoryChangesData`（+1 行）；`HistoryService`（`domain/history.ts`，533/600，不再被冻结）委托 builder（~3-4 行）；`queryHistoryDiff` 增加 ~6-8 非空行 + try/catch（总增量 ≤12，实测须 ≤600）；不动 `API_LIMITS`（资产门禁）。 |
| H4 | **块切分不是完整 parser**：九规则在 setext 多行标题、无管道表格体行、松散/嵌套列表、list 内 fence 带空行、lazy blockquote、HTML 注释/`pre` 跨空行、`$$` 多行公式等与平台 mdast/GFM 不一致，会“表格少行/列表编号重复/标题变段落+分隔线”；“完整块/不碎”强承诺不成立。回查：上游 `parseGfmWithMath` 与 `render.tsx` 行为与评审 mdast 探针一致；仓库 `domain/merge/target-content.ts` 仅有 heading/paragraph/code，不能复用。 | **改为保守“自包含片段”切分**（§5.2）：空行分段；围栏/`$$`/HTML 注释/`pre` 等受保护状态内空行不切；list/缩进续行跨空行并入；仅 ATX 标题行切出独立段；不再按表格/引用/列表/HTML/定义各写一套语法。粗粒度但保持 Markdown 渲染语义；不再承诺“单个语义块”。 |
| H5 | **`moved` 归因不诚实且无法给 from→to**：LCS 锚点歧义把让位节当移动；整节/同节移动时 `oldSection===newSection` 给不出方向；标题改名 + 正文微调把 `modified` 写成“从旧标题移到新标题”；验收与 DTO 矛盾。产品/协议/架构三透镜一致。回查：section 栈规则在 v1 自相矛盾（`oldSection/newSection` 对同级节移动相同）。 | **v1 取消 `moved` 分类与一切 `movedFromTo` 文案**；未匹配内容按 `removed`/`added` 如实列。新增 `reordered:boolean`：仅当旧/新片段多重集相同但顺序不同 → 纯顺序调整，不出卡片，提示“只调整了内容顺序，文字没有改”；混合重排时未匹配同内容按增删列出并提示“有内容只是位置有变化”。`modified` 只显示现位置 `位置：{newSection}`，不写“移到”。`moved`/章节级移动概览列为后续项。 |
| H6 | **长块内无定位**（产品高 3）：30 项列表改 1 项/表格改 1 格/代码改 1 行/长段落改 1 句时旧/新整块堆叠，C 端仍要逐行扫；v1 仅列已知限制不可接受。回查：截图与列宽 543–649px 与产品观察一致。 | `modified` 卡在旧/新完整片段之前增加**改动处摘要 `focus`**（纯文本行/句/字符级 diff，带少量上下文，≤240 码点/侧，`clipped` 标记；大块也计算）；`focus` 仅基于块文本，不做 Markdown 逐行渲染；列表改一项显示该项旧/新，表格改一格显示该行旧/新，长代码/长段落显示改动片段。验收必含四类反例。 |
| H7 | **refs/footnote 整块退 `<pre>`**（产品中 6、协议 M4、架构 H4）：普通段落带 `[^1]` 或 `[ref]` 变源码，C 端像坏了；正则误伤代码 `dp[i][j]`/行内代码；shortcut `[text]`/`![alt]` 漏检会丢链接；定义块会产出不可见/空卡。回查：`render.tsx:743-767` 无定义退字面，定义节点自身不渲染；`MarkdownText.tsx:38-40` 只从当前 text root 收集定义。 | 服务端按整篇版本收集引用定义（link refs + footnote defs）；对非定义段渲染时附加所需定义生成 `oldRender/newRender`（link defs 全加、footnote defs 加被引用且不在段内的）；shortcut/普通引用/脚注在完整定义上下文中渲染；**引用代码/行内代码不触发**（先剥离 fence 与 inline code）；`plain:'refs'` 仅用于**仅引用/脚注定义的片段**（真实变化→plain 卡 + focus，不再 noBody）；测试 `dp[i][j]`、`` `[^1]` ``、shortcut、定义在块外、仅定义变化。 |
| H8 | **`catalogInvalid` 一票否决过宽**：`unsafeValues` 使 `user-invocable: false`、`version: 1.0` 等合法技能整份 fallback（评审在 27 个真实 SKILL.md 中实测 2 个中招；回查 `skilldoc.ts:46` 与 `frontmatter-block.ts:170-199` 确如此）。 | `parse-failed` **仅** `readSkillDoc===null`（frontmatter 块无法定位：未闭合/无 frontmatter/纯空白）；`doc` 存在即做正文片段 diff；`metaUnavailable=true` 仅当 `strictFailed || platformStringSplit.length>0`（元数据不可靠）；仅 `unsafeValues` 不阻止元数据与正文 diff；`metaOtherChanged` 不误报；加 `user-invocable:false`/`version:1.0` 单测与真机 seed。 |
| H9 | **读屏/可达性**（产品中 8、协议 B4）：首版复用 `PreviewSingle` 的 `ScrollRegion` 硬编码 `aria-label=reader.compare`；首版改“整篇新增”后区域名不符；关闭后焦点丢失；打开时工具条可能不在视口；“始终可见”只对内滚成立。回查：`SkillDetailReading.tsx:49,74-87` 与 `SkillDetail.tsx:207` 属实。 | `PreviewSingle` 导出并加 `regionLabel`（首版传 `reader.newOnly`）；`ScrollRegion`/`PreviewPair`/`PreviewChanges` 区域 label 分别取当前模式；打开 `VersionDiff` 时 `scrollIntoView({block:'nearest'})`；`SkillHistory` 记录触发按钮，关闭时 `focus()` 回原按钮；验收加键盘/焦点/800 宽/16px；文案改为“打开时滚到可见；内滚时工具条与摘要在滚动区外”。 |
| H10 | **`metaOtherChanged` 漏嵌套 mapping/数值/格式**（架构 H5、协议 M2、产品中 7）：`metadata:` mapping 只进 `doc.metadata` 不进 `frontmatter`；`version:1.0` 变 `"1"`；其他 mapping 丢失。回查：`frontmatter-block.ts:105-122` 属实。 | `metaOtherChanged` 比较：其他顶层 key 的 `frontmatter` 值 + `doc.metadata` 稳定 JSON + **header 去掉 `name/description/whenToUse` 三个顶层 key 块后的剩余行**（顶层 key `^[A-Za-z0-9_-]+:`，含其缩进续行/块标量）；加 `metadata.hermes.tags`、`user-invocable`、`version:1.0`、仅友好字段变化不误报测试。 |
| H11 | **builder 抛异常会连 raw diff 都拿不到**（架构 H7、协议 B7）：新客户端总带 `includeChanges:true`；异常经 `run()` 变错误信封，原文/两版全文入口一起失效。 | `buildHistoryChanges` 顶层 `try/catch` 返回 `{status:'fallback',reason:'error'}`（新增 reason `'error'`）；`queryHistoryDiff` 对 port 调用也 try/catch；旧字段先算好始终返回；route 测试 stub 抛错验证 200 + raw 字段 + fallback。 |
| H12 | **`totalChanges`/“处”不是用户理解的次数**（产品中 1）：“处”实际是块/配对计数；拆并段/整节替换会误读。 | `totalChanges` 严格等于**卡片项数**（`added/removed/modified` 条目数）；摘要用“正文共 {n} 项变化”，计数用“新增 {n} 项/修改 {n} 项/删除 {n} 项”；截断用“共 {n} 项，当前显示前 {m} 项”；不做隐式分组。 |
| H13 | **`large` 省略文本且原文/对照也可能看不全**（产品中 5、架构 B11.3）：>6000 块省略文本；`history.body`/raw hunk 也只到 20k/40 行；不能称“完整阅读入口”。 | `large`/`omitted` 仍计算 `focus`（有界改动摘录），卡片先显示改动处；文案只写“这一项较长，这里没有展开；原文和两版全文也可能只显示前一部分。”；全文/对照/原文描述统一为“前一部分”而非“完整”；加“大块在 2 万字之后”验收（focus 可见、提示准确）。 |
| H14 | **首版基线描述错误**：当前首版默认 `source`，`PreviewSingle` 私有且藏在 `整篇对照`；v1 写成“已单侧预览”，且修改清单漏 `SkillDetailReading.tsx`、未列冻结/DCR；`DEFAULT_DIFF_MODE='source'` 与旧测试成第二事实源。回查：`SkillDetail.tsx:193,202,210`、`SkillDetailReading.tsx:74,117-119`、`reading.ts:13-16`、`reading.test.ts:55` 属实。 | 更正基线：v3.1 首版打开默认原文、整篇对照显示单侧预览；v2 明确首版默认 `new`（新增 1 次 `history.body`）、tabs `整篇新增 | 原文`、去掉首版整篇对照；导出 `PreviewSingle`+label；`SkillDetailReading.tsx`、`reading.ts`、`reading.test.ts` 列入修改/DCR；`changes.ts` 独占 diff 模式解析与默认，删除 `reading.ts` 过时 diff 常量；旧 30 项验收按新默认更新（不是“旧测试全绿”）。 |

## 已回查并采纳的中/低问题

- **`noBody`/raw 相同**（产品中 2、协议 B11.4）：`hunks.length===0` 保持现有“这两个版本的正文没有差异。”，不出 tabs/不显示 noBody；只有 raw 有差异但片段完全相同才显示“正文没有可见变化（可能只改了空行、换行或开头其他信息）；逐行差异请看原文”。行尾空白不再统一 strip（保留硬换行/代码尾随空格；改为精确片段文本），列表紧/松变化算结构变化（可能为 modified，不再承诺零空白噪声）。
- **`onlyMeta` 自相矛盾**（产品中 3）：摘要状态机纯函数化，`只更新了技能信息` 仅当无正文、有友好 meta、无 other、无 metaTruncated/metaUnavailable；否则用“技能信息已更新”+“其他设置也有更新”等；测试枚举（正文×meta×other×metaUnavailable×metaTruncated×truncated×reordered）。
- **首版 raw 统计冲突**（协议 B5）：首版 `new` 模式不显示 `firstVersionStat`（`+a/−r 行`），只保留 `PreviewSingle` 的说明与提示；`source` 模式保留 `firstVersionStat`；“摘要/卡片不含 raw +−”限定为 `改动预览`（首版新增无 raw）。
- **默认/回滚**（产品）：正常版本默认 `改动预览`（ready 时）；首版默认 `整篇新增`；不新增用户开关；回滚只需把 `resolveDiffModes` 默认改回 `source`/隐藏 `changes`（服务端字段向后兼容、可保留）；完整验收通过前不切默认、不发布。
- **命名/文案**：`整篇对照` → **`两版全文`**（`reader.compare` 改值，键不变）；`旧/新` → **`原来/现在`**（en Before/After、fr Avant/Après、de Vorher/Nachher、ru Было/Стало、es Antes/Después、pt Antes/Depois）；删除块类型标签（7 个 key 不需要）；`位置`/`所在章节` 用 `位置`；空 section 显示 `开头`；`原文差异` 这个不存在的词不再使用，统一 `原文`/`两版全文`；英文等用标签式计数（`Added: {n}` 等）避开复数；8 语非空/占位符/非 ja·zh 无汉字 + 标签长度约束 + 动态键枚举测试；其他语言母语审校未做列为未验证。
- **计数/标签**：不改 `API_LIMITS`/`API_ROUTES`/`API_ERROR_CODES`（资产门禁）；限额常数在 domain；输出按 **code points** 计（仿射安全），测试 emoji；`section` 单段 ≤120、整路径 ≤240 码点（超出加 `…`）；`metaTruncated` 仅对实际输出且被截断的变更值置 true；`refs` 保留文本计入 24k 总预算；`large` 省略不计；测试 20 条 refs 总长度受限 + 截断提示。
- **缓存/协议**：`q.skillDiff` key 加变体后缀 `:c`（`skill.diff:<name>:<v>:<against>:c`），load 硬编码 `includeChanges:true`；`q` params 不加该字段；旧响应（无参）不产生 `changes` 键（`Object.hasOwn` 断言）；缺字段/旧宿主走 fallback + 通用提示，fallback 提示旁提供 `重试`（复用 `common.retry`，调 `diff.retry()` → `refresh()` 强制重载，源码已核）；`includeChanges` 非布尔由 `optBool` 拒绝（BAD_REQUEST），补测试。
- **首次/空正文**：`resolveDiffModes(d)` 必须看 `hunks.length`：`hunks.length===0` 无 tabs（首版显示 `reader.noBody`，正常版本显示“这两个版本的正文没有差异。”）；首版空正文不出“整篇新增”tab、不请求 `history.body`。
- **fallback 默认/文案**（产品中 4）：`reason` 区分 `too-large` → 默认 `两版全文`（`compare`）+ `fallbackLarge` 文案；`parse-failed`/`missing`/`error` → 默认 `原文` + 通用 `fallback` 文案（不猜“较长/格式特殊”）；三态 + error 互斥可测；缺 `changes` 按通用 fallback；`两版全文`/`原文`保持可用。
- **`large`/refs/HTML 提示**：如上；HTML 片段加 `html:true` 提示“这里含 HTML 标签，按原样显示”；普通引用/脚注不再 plain。
- **`catalogInvalid`/meta**：如上；`metaUnavailable` 时摘要“技能信息这里未显示，可到原文查看”；不误报 `metaOtherChanged`；`metadata:` mapping 变化提示“其他设置也有更新”；“开头其他信息”统一改“其他设置”。
- **测试/接线**（协议 B10、B11.6-8、架构）：测试可 import domain；新路由测试用真实 `boot()`（或 `runQueryOp` minimal deps）测 `includeChanges` 真实 builder；现有 `routes.test.ts` 补 `hasOwn` 断言（在其 1000 行预算内）；新 domain 测试拆 `history-changes-scan.test.ts`/`-diff.test.ts`/`-build.test.ts`（各 <1000）；新 client `changes.test.ts` 测 mode/摘要状态机/动态 i18n 键；域文件拆分避免单文件 >600/函数 ≥80。
- **阈值证据**：`maxSegments` 从 400 提到 **1000**（1M 单元毫秒级；420 段长文可正常出改预览，不因阈值误 fallback）；`maxRawChars=200_000`、`maxLines=8000`；`too-large` 用 >1000 段或 >200k/8000 行夹具（新增 `changes-huge` 1100 段）验证默认两版全文；`maxChanges=20`、`maxChangeChars=24_000`、`maxRenderableBlockChars=6000`、`focusMax=240`；限额为暂定值，真机验收记录长文/多改动/大块耗时与响应大小。
- **验收**：390 从阻断门槛降为非阻断 smoke；800×900 必测；暗色/16px 必须覆盖新卡片/refs/large/摘要/工具条（不只主阅读）；键盘 Tab/Shift+Tab/PageDown、关闭焦点回位；20 卡/24k 字符渲染 longtask；8 语长标签 800/16px 检查（至少 zh + i18n 长度断言；其他语言母语审校列未验证）；首版默认 new 请求计数单列（1 diff + 1 body）；正常 changes（1 diff + 0 body）、compare（+2 body）、切回 changes（0 新增）、首版 source（1 diff + 0 body）；`两版全文`/`原文`/主正文回归保留但不要求旧 30 项原样全绿（首版断言按新默认更新）。

## 未采纳/收窄的建议（说明理由）

- **产品建议“保留 moved 但做节级概览/只做严格移动”**：三透镜均指出方向归因不可观测且 `oldSection/newSection` 无法支撑；v1 先完全去掉 `moved` + 增 `reordered` 诚实提示，把章节级移动概览列为后续项；seed 不再要求“移动卡片给 from→to”。
- **产品建议“脚注/引用用文档级或节级完整上下文渲染”**：采纳其目标，但实现为**片段 + 按版本收集的定义上下文**（`oldRender/newRender`），而非整篇/整节渲染；避免整节重复与超预算，shortcuts 也能解析；仅定义段 plain。
- **产品建议“摘要外再加改动章节/条目短目录/跳转”**：本轮不做（卡片已有 `位置`，20 项上限+内滚已控制）；记为后续体验项，不阻塞默认。
- **产品“需求原生 8 语母语审校”**：本轮做到 8 语非空/占位符/无汉字/标签长度上限与动态键枚举；母语审校是真机前待办/未验证，不声称已做。
- **协议 B8 “key 可不变”**：采纳其“load 硬编码 true、不 params-gate”的正确约束，同时采用架构建议的 key 变体 `:c`，避免旧形状缓存/多消费者污染；两者不冲突。
- **架构 H9“仅引用定义变化不得 noBody”**：采纳为 plain refs 卡片（真实变化），验收修改；与产品“refs 不整块退 plain”不冲突（普通引用段带定义渲染，只有纯定义段 plain）。

## 仍然成立/做得好的方面（保留）

- 方向与方案选择：服务端 raw 块 + 客户端 `MarkdownText`，不逐行渲染、不复用 `DiffBlock`、不引新渲染器/依赖；整篇对照与原文保留兜底。
- 可选扩展向后兼容、旧请求旧响应零变化、无新 op/路由、G06/G05 不变；限额不放 `API_LIMITS`；lab 脚本重基线不占 scripts 29/30；不碰 3080/版本锁。
- 首版/正常默认方向（正常默认改动预览；首版默认整篇新增、去掉无意义对照）获产品同意；保留原文一键可达；不做用户开关；回滚简单。
- 客户端 `chosen`+派生 `effective`（不用 effect/store）、`aria-pressed`、文本标签不只颜色、每段独立 ErrorBoundary、labels useMemo；上下堆叠适合现有列宽。
- 诚实意识：截断/`totalChanges`/fallback/不夸大/不声称 G08–G12/不发布 0.77.0。

## v2 变更摘要

1. 接线：`HistoryService/HistoryPort` 委托 + domain 新目录 `domain/history-changes/{scan,diff,build}.ts`（只 import `shared/skilldoc.ts`）；rows 0 改动；routes 增量 ≤12 非空行（≤600、≤16）；`api.ts`/`queries.ts` 更新与 key `:c`。
2. 块模型：保守自包含片段（fence/`$$`/HTML 注释/`pre` 保护、list/缩进续行、ATX 切分；不承诺单语义块）；无 `moved`，`reordered`；`focus` 改动处；exact 文本比较。
3. 引用：文档级定义上下文 `oldRender/newRender`；`plain:'refs'` 仅纯定义段；代码/行内代码不误伤；HTML 提示。
4. 元数据：`metaUnavailable`/`metaOtherChanged` 含 metadata mapping/其他 header；`parse-failed` 仅 `readSkillDoc null`；unsafe-only 不 fallback。
5. DTO：判别联合（`ready|fallback`、`ready` 条目 `markdown|plain|omitted`），`reason` 含 `error`；`oldRender/newRender`、`focus`、`html`、`reordered`、`metaUnavailable`；`id`/`block`/`renderable/plain` 旧形态删除；`changes` 条目数=“项”。
6. UI/文案：tabs `改动预览 | 两版全文 | 原文`、首版 `整篇新增 | 原文`；`原来/现在`、`改动处`、无块类型标签；`整篇对照`→`两版全文`；摘要状态机；fallback 默认分流/重试；`PreviewSingle` 导出/region label/scrollIntoView/焦点回位；首版 new 无 raw 统计。
7. 限额/预算：输出按码点；section/meta 上限；refs 计入 24k；`maxSegments=1000`；大块 focus+准确文案；域文件/测试拆分；预算/G01 实测。
8. 验收：新增语义反例（被移动节/改名+改文/30 项列表/表格格/代码行/长段落、raw no-op、meta+other、metadata mapping、定义-only、refs 代码误伤、shortcut、大块位于 20k 后、unsafe-only、builder 抛错、旧宿主缺 changes、首版空/非空）；暗色/16px/键盘/焦点/性能/请求计数；390 降为非阻断 smoke。
