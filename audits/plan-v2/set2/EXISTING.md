# 方案描述（匿名）

> 成熟度：**已实现、已验收并已作为当前版本默认行为上线**（当前发布版 0.77.0；以下机制均可在当前实现中找到；本文由评审组织者按实现事实匿名整理，不是宣传稿）。

## 0. 一句话

服务端对两版正文做**保守的 Markdown 片段切分 + 结构化 diff**，返回“每处改动是什么、在哪里、改前/改后片段是什么”的数据；客户端用**标签页 + 摘要 + 改动卡片**展示：默认“改动预览”按卡片把 `改前/改后` 小块交给平台 `MarkdownText` 渲染；引用/脚注/方括号等拿不准的片段整项退回 plain 原文；另有两个兜底视图“两版正文”（整篇堆叠渲染）和“原文”（raw 行 diff）。

## 1. 背景与已有基础

- 技能阅读功能已经存在且默认使用平台 `MarkdownText`：主正文与历史正文默认渲染预览、可切原文；“两版正文”上下堆叠两版整篇渲染（各受 20k 字素上限）；“原文”是服务端 raw 行 diff（40 行/20k 上限）。
- 版本差异原先默认“原文”，用户要求“在改动附近渲染 Markdown”。该方案在保持平台渲染器不变、不修改平台、不改渲染管线的前提下，新增“改动预览”作为默认 tab。

## 2. 架构与数据流

```
两版 raw SKILL.md（服务端）
   │ readSkillDoc（共享 frontmatter codec，body LF 归一）
   ├─ 元数据：strict YAML 根映射 → 名称/描述/适用场景比较（2000 截断、hidden、其他设置语义比较、strictFailed/platformStringSplit → metaUnavailable）
   └─ 正文：
        scanSegments(body)        空行分段 + 保护态（围栏/缩进代码/数学 $$ 与 \[/HTML 注释与原始块/脚注定义）；列表跨空行合并；不切标题
        positionsFor(segments)    lineFacts：ATX/setext/HTML type1–7/脚注/列表状态；标题栈 → section 路径、开头、heading-only
        probe(segment)            refs：掩码代码/数学/HTML 标签/自动链接/inline link 后仍含 `[`/`![` → plain；html：已知元素白名单 → html 标志
        diffSegments(old,new)     LCS 锚定 + 全局 moved 抵消 + 相似度配对（字符二元组 Dice≥0.2）+ 加权 DP；单对 gap 不看相似度
        buildHistoryChanges       组装 ready：changes[]（added/removed/modified + mode markdown/plain/omitted + focus + whitespaceOnly + html）、
                                   totalChanges、metaChanges/…、reordered、bodyChanged、truncated；
                                   fallback：too-large（raw>200k/行>8000/片段>1000）/parse-failed/missing/error
        focus（modified）          去公共前后整行 → 单行句级/字符窗、多行行 LCS（≤3 段，±24 码点上下文）、表格加表头；每侧 ≤240 码点，clipped 标记
        预算                       每卡 20 项 / 24,000 码点成本 / 单片段 >6000 码点 → omitted（excerpt/focus）；首条必入
   │ history.diff 可选 includeChanges:true（否则响应与旧版逐字段一致）
   ▼
客户端（SkillDetail / SkillDetailReading / SkillDetailChanges）：
   tabs：改动预览 | 两版正文 | 原文；首版：整篇新增（可渲染时）| 原文
   改动预览 = 顶部摘要（正文共 N 项/分类计数/涉及章节/技能信息/其他设置/重排/仅格式/无可见变化，独立条件组合）
             + 元数据卡（改前/改后、hidden 单值+提示）
             + 改动卡：标签（新增/修改/删除）、位置（section 或“开头”）、改动处 focus、改前/改后片段（平台 MarkdownText）；
               长修改卡（>800 码点或 >15 行）改前折叠；plain 用 <pre> + 提示看“两版正文”的排版/“原文”的原始写法；omitted 只给 focus/excerpt/提示；HTML 卡给提示并显示改前/改后
   两版正文：既有 PreviewDiff（两版整篇渲染）
   原文：既有 raw diff（空 hunk 用 blankOnlyDiff 提示）
   请求：正常默认 1 diff + 0 body；切两版正文 +2 body（有缓存后 0）；切换改动预览/原文不重拉；首版 1 diff + 1 body
```

## 3. 关键设计决定

1. **服务端结构化、客户端纯展示**：所有 Markdown 识别、差异、位置、预算在共享/域层完成，路由只做 `includeChanges` 布尔校验与 try/catch 兜底（error fallback）；客户端无 Markdown 解析逻辑。
2. **自包含片段**：只按空行分段并合并受保护块/列表/脚注；不切标题、不在标题处切段；每个片段交给 `MarkdownText` 单独渲染的语义应与整篇连续渲染相同（设计不变量；通过规则与反例测试约束）。
3. **A″-refs 保守降级**：片段中若（代码/数学/HTML 标签/inline link 之外）仍含 `[` 或 `![`（引用、脚注、任务列表、带 title 链接、空目的链接、字面方括号等），整项 `plain`，不做引用定义上下文渲染；提示用户去“两版正文”看排版、“原文”看原始写法。
4. **保守解析器**：不依赖平台内部 mdast；纯域代码零外部依赖；所有规则可单测/fuzz/oracle 对照；平台升级不影响解析结果。
5. **位置/摘要**：位置由服务端标题栈与段落/标题/HTML/脚注状态推导；涉及章节跳过标题卡与开头；摘要由 DTO 条件计算（前端 `summarizeChanges` 纯函数）；DTO 文本与渲染完全解耦。
6. **分层兜底**：`large/omitted` → 摘要提示 + focus/excerpt；`too-large/error/缺 changes` → 不了改动预览 tab，默认原文；`missing` → 仅原文按整篇新增，明确“上一版内容缺失无法比较”；`parse-failed` → 仅原文；`hunks===0` 无 tab 兼容既有“没有差异”。
7. **首版**：有可渲染正文默认“整篇新增”（单侧 `PreviewSingle`，1 diff+1 body），frontmatter-only/空等默认原文，可手动切；空 raw 无 tabs + noBody。
8. **交互**：工具栏常驻；改动预览区限高内滚；打开时滚动到根节点可见；关闭后焦点回触发按钮；标题/焦点/折叠/键盘/8 语/暗色/16px/390/800 有真实 Chrome 验收；旧 30 项阅读验收做回归。

## 4. 代码与验证现状（事实）

- 新增/改动的生产代码约 1,500–1,600 个非空行（其中新增新文件约 1,300：`domain/history-changes/{scan,probe,focus,diff,build}` 约 1,050；客户端纯逻辑/组件/样式/i18n 约 450；shared/routes 约 28），新增测试约 500 行；另有设计与评审档案（约数千行，不在运行时代码内）。
- 设计先经过多轮独立评审（协议/架构/产品/边界），实现后经过 626 tests（625 pass/1 skip/0 fail，本地）、G01–G08 门禁、冻结账本、rc.4 真实宿主 + Chrome：候选 29/29、registry 新装 fresh-profile 29/29（0 console error；longtask max 94ms）。
- 已知限制/债（已在文档记录）：引用/脚注/方括号整项 plain（产品损失，切片 2 后置）；无标题第二段起无位置；“片段单独渲染=整篇”由启发式规则保证，不是完整 Markdown 语义（type7 容器归属、脚注+数学、定义跨片段等残余 fuzz 边界）；多行 focus 只含改动行、无额外公共上下文行；表格表头截 80、单行句级窗口 240；长文各视图均限 20k/40 行；`metaUnavailable` 仅 strictFailed/platformStringSplit；暗色/16px/键盘等未在最新一轮专门截图；三处 Markdown 识别器（分段/行事实/探针掩码）未完全统一；Normal/First 状态机有重复；部分摘要/文案测试逐字锁。

## 5. 已知的优点（供评审参考，不是结论）

- 已上线、已验收、回滚与降级路径明确；每条改动可独立阅读（卡片），不要求用户在两版全文里找。
- 服务端一次请求给齐数据；默认请求少（1 diff + 0 body）；弱客户端/低性能环境只需渲染小片段。
- 对平台渲染 DOM 零依赖、对平台内部解析器零依赖；平台 DOM 结构改变不影响本方案。
- 保守 plain 保证不会错误渲染引用/脚注；fallback/missing/空正文/首版等异常路径有明确文案与降级。
- 位置/摘要是结构化 DTO，便于单元测试、缓存与后续复用（如变更列表、导出）。

## 6. 已知的缺点/风险（供评审参考，不是结论）

- 插件里存在一套**近似 Markdown 解析器**（且分段、行事实、探针是三套独立规则），围栏、列表列、脚注空行、type7、setext、HTML 闭合、tab、定义行、空标题等反例靠逐类补丁与测试覆盖；对设计不变量只是启发式保证，边界仍有残余差异。
- 代码长、概念多：片段/位置/focus/plain/omitted/预算/多种 fallback/首版/长卡折叠/状态机；修改一处规则需要同时核对多套识别器与多组测试。
- 用户可见的功能限制：含引用/脚注/任务列表/带 title 链接等整项退 plain，不能在新卡片里看到排版；位置仅按标题栈（无标题第二段起不标），列表内/容器内标题不建栈；`omitted`/长文无法看全；多行 focus 无上下文；表格表头 60/80 截断等。
- 每次新增一种 Markdown 边界（如新语法/容器）都可能需要改服务端规则并重出 DTO；平台升级若改变语法，当前解析器不会自动跟随（可能比平台渲染更保守或出现“片段错误地不是自包含”的偏差）。
- 维护债：三识别器、重复 LCS/状态机、逐字文案测试、注释/设计文档与实际口径需持续同步。
