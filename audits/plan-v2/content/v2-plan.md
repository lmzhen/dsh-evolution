# 方案描述 v2（生产化方案，匿名）

> 成熟度：**尚未实现为生产代码**；核心机制（活新版渲染、DOM 快照 diff、行内 del/ins、ghost 克隆、按钮移除、plain 旧稿模式、大块裁剪 inline、raw 文本 wrap、1100 块文档、dark/390 探针）已在插件副本中做过 R1–R3 三轮真实 rc.4 宿主 + Chrome 实验；实验数据见随附《实验证据摘要》。现有 0.77.0 是已实现上线的对照方案。

## 0. 一句话

**新版文档直接保持为平台 React 活的 `MarkdownText`；旧版仅在准备阶段渲染在视口外/透明 staging 提供只读旧块克隆；插件把渲染后的 DOM 当作块结构做快照 diff，在活新版 DOM 上原位加标注、隐藏未改块、做行内 `<del>/<ins>`、插入旧 ghost；服务端只提供两版正文、raw diff 统计与严格 YAML 元数据。**

## 1. 架构与数据流

```
SKILL.md 两版
 ├─ 元数据 → 服务端 strict YAML → metaChanges / hidden / truncated / unavailable（保持现有语义）
 ├─ raw 统计/hunks → 服务端 raw diff（原文 tab、两版都看；不做正文结构分析）
 └─ 两版 display 正文（沿用 20k 字素显示上限，客户端解析/渲染的就是同一份文本）
        │
        ▼ 客户端（只使用公开 @deepseek-ai/dsh-client-ui-primitives/client 的 MarkdownText/MarkdownDocument）
      1) 新版：live、可见、React 管理的 MarkdownDocument（不克隆整篇、不抄根 class）
      2) 旧版：仅在 prepare 期间挂载的透明 staging（视口外/不参与可见布局，卸载后不残留 id）；只为克隆旧块
      3) DOM 快照（platform-dom-model）：顶层块 + 子单元（li/tr/blockquote 内块）+ 文本节点 + 标题大纲
         - 只依赖语义标签/结构；表格按子 <table> 识别，不依赖 hash class
         - 可见文本抽取跳过 button/svg/sr-only/katex-mathml/code banner；代码取 pre code，公式取 .katex-html
         - 结构指纹包含内联标签、a[href]、img[src,alt]、input.checked、ol[start]、td/th align/style 等
      4) 纯快照 diff：块签名 LCS/锚定 → 同签名 moved 抵消 → gap 内同 kind+相似度配对 modified；容器递归子项；
         单文本节点 p/h 做字符级 diff；输出 counts/状态/旧 ghost 索引/行内 ops/摘要/涉及章节
      5) 在 live 新根上原位标注（不克隆新文档）：
         - 未改块：加 evo-dom-unchanged；非上下文加 evo-dom-hidden（CSS class 控制显隐；顶部“展开未改内容/只看改动”）
         - 新增/修改/移动：加对应 class/data；修改的 p/h 用 applyInline 做行内 del/ins（前后缀裁剪 + 中间 LCS，阈值内）
         - 容器（ul/ol/table）：子项级旧 ghost（li/tr）+ 新子项高亮；整块重写且无子项匹配时整块旧 ghost
         - 旧块 ghost：从旧 staging cloneNode 后 **移除所有 button**、加红色旧版样式、insertBefore 到 live 根
         - 大块策略：见 §3.3；自动滚到首处改动 + 上一处/下一处按钮
         - 顶层裸文本（raw HTML 字面块）：见 §3.4；默认把该裸文本节点包进 <p class="evo-dom-rawtext"> 以标注
      6) 清理：prepare 完成后卸载旧 staging；旧 ghost/DOM 改动随 live 根一起由 React 卸载；key 绑定 compare 身份+locale revision
        │
        ▼
   展示：tabs 仍为“改动预览 | 两版正文 | 原文”；首版整篇新增走现有 PreviewSingle；两版正文/原文/阅读不变
   元数据卡片：复用现有服务端 metaChanges 展示
```

## 2. 服务端收薄（一次性替换，无双轨）

- 删除：`domain/history-changes/{scan,probe,focus,diff,build}.ts`（约 1,050 非空行）、`includeChanges` 正文 changes DTO/分支、`SkillDetailChanges` 卡片渲染器、plain/omitted/large/focusPartial 等卡片文案与片段预算。
- 保留：shared frontmatter strict codec + 元数据语义比较（名称/描述/适用场景/hidden/其他设置/unavailable）、raw diff/hunks、正文读取与 20k 上限、两版正文/原文/首版/阅读。
- 比较接口（内部 API，直接替换，不保留旧 `changes` DTO；客户端与宿主同版本交付）：

```ts
interface HistoryCompareData {
  v: number; against: number | null
  before?: BodyView; after: BodyView     // display 正文
  linesAdded: number; linesRemoved: number; hunks: TextDiffHunk[]; truncated: boolean
  meta?: { changes: HistoryMetaChange[]; otherChanged: boolean; truncated: boolean; diffHidden: boolean; unavailable: boolean }
  bodyChanged: boolean
}
```

- `too-large/parse-failed` 等“正文结构解析”fallback 不再需要；只有适配失败/异常时客户端降级到“两版正文/原文”并提示；`missing` 语义保留（无上一版，只能看当前原文/整篇新增）。
- 现有 raw diff 行数/体积限制继续保留，仅用于原文 tab 与统计；正文 diff 结果由客户端 DOM diff 产生，不再受“20 卡/24k/6000/240 窗口”预算约束。

## 3. 关键决策（均基于 R1–R3 证据）

### 3.1 旧 ghost 代码高亮：默认**不等**（plain/机会式），ghost 只读
- R3 `#oldghost=plain`：跳过旧 staging 滚动等待后，refs **28ms**、items **24ms**、edit **31ms** 准备完成（默认高亮旧稿为 457/775/464ms）。旧 ghost 代码：在首屏内可能被平台自然高亮（edit 31ms 仍带色），在首屏外是 plain（items/refs）；两种都可读、无错误。
- 决策：**不为旧 ghost 等待 Shiki**；旧 staging 保持不可见，ghost 克隆时若尚未高亮就接受 plain；不承诺旧代码语法色。ghost 内 **全部 `<button>` 移除**，旧块只读；新 live 代码块保留原生复制/自动换行（R2/R3 实测真实 clipboard 写入 + aria 已复制）。
- 理由：改动视图的首要目标是“打开即看差异”；旧 ghost 是只读对照，等待 0.4–0.8s 的代价大于颜色收益；新版 live 代码仍由平台按需高亮。

### 3.2 状态/生命周期与 React 安全
- 组件 key = `name + v + against + locale revision`；版本、比较对象、语言变化都**整块重挂载**（重新跑 prepare），不尝试在非卸载重渲染后修补手工 DOM。
- 允许的手工 DOM 仅限：当前已挂载的 live root 内加/移除 class、`data-*`、替换单文本节点为 del/ins 片段、插入旧 ghost/标记/包裹裸文本；不移动或删除 React 管理的元素。
- `展开未改内容/只看改动` 只切换 class，不触发 MarkdownText props 变化；R2/R3 的 7 个技能 toggle、展开/收起、关闭比较卸载均 **0 console / 0 unload error**，ins/del/ghost/React 按钮绑定保持。
- 关闭/切换时先由 React 卸载 live 根（ghost/包裹节点随根移除），再丢弃快照；旧 staging 在 prepare 结束时卸载。需补：版本切换、快速连续切换、语言切换、反复开合、旧 footnote id 去重的 lifecycle 测试（见 §7）。

### 3.3 大块：裁剪 inline + 紧凑“重写摘要”，不重复整块
- 已实测：`applyInline` 公共前后缀裁剪后，7k 段落仅尾字符变化 → `inlineApplied=1, oldGhosts=0, ins/del 1/1, ready 22ms`；不再并置旧 7k 段。
- 对裁剪后中间段乘积 ≤160k：字符 LCS 行内 diff（现有）；对大段中间变化：用词级/行级 Myers（O(ND)）优先保持 inline。
- 若仍超阈值（例如整段重写）：**不再整块旧+新并置**；隐藏 live 新块（class）并在其位置插入插件自有紧凑卡片：`“大块重写：旧 N 字 → 新 M 字” + 首处不同前后各 ~80 字纯文本摘录 + “展开完整新版”切换（恢复 live 块显隐）+ 提示去“两版正文/原文”`。卡片是插件自有静态文本（不重渲染 Markdown），不搬平台渲染片段。
- 自动滚动：prepare 后若首处改动不在视口，滚到首处（或提供“跳到首处改动”按钮，由焦点/滚动位置策略决定）；顶部提供上一处/下一处跳转（按改成/子项/行内标记定位）。R3 的 7k 尾字符改动在屏幕外，必须补此能力。

### 3.4 raw HTML 顶层裸文本
- 平台把 raw HTML 块渲染为根级裸文本节点，没有元素可加 class。R3 `#wrapraw=1` 实测：把裸文本节点包进 `<p class="evo-dom-rawtext evo-dom-modified">` 后旧 ghost 红 + 新文本琥珀高亮，refs 的 toggle、收起比较 React 卸载 **0 错误**；默认“标记+旧 ghost”兜底也可用（新文本不高亮）。
- 决策：采用 **wrap 裸文本**（让新 raw 文本可标），并在验收中强制跑完整 lifecycle 矩阵（版本/语言/反复开合/多裸文本块）；若出现任何 React 警告/异常或平台结构不符，**回退为“HTML 文本块（新文本未高亮）”标记+旧 ghost** 的兜底（单一实现按 gate 二选一，不长期并存）。wrap 会使裸文本从根级文本变为 `<p>` 段落排版，需视觉确认接受。

### 3.5 主题与可访问性
- 所有插件自有颜色（工具栏按钮/chip/高亮/del/ins/ghost/标记）使用主题变量或 `currentColor`/半透明色，禁止硬编码 `#fff/#eaeef2` 浅底；R3 dark 1440 截图显示工具栏硬底浅色导致对比度不足，必须修复。
- 保留原生 DOM 语义：不改动平台链接/脚标/表格结构（除 raw 文本 wrap）；ghost 加 `aria-label`/视觉旧版标记，不参与 Tab 按钮；跳转按钮/折叠按钮有键盘焦点与 aria-expanded；live 正文读屏可读；选中复制保留平台行为（不替换平台根）。
- 验收覆盖 light/dark × 1440/800/390、16px、键盘焦点、读屏树、8 语。

### 3.6 性能与规模
- 实测 R3：无旧稿代码等待时准备 **24–31ms**；需旧稿一致高亮时 457–775ms（不采用为默认）；无代码文档 14–22ms；1100 块/13k 字（旧1→新1100）snapshot 10ms + diff 5ms + build 4ms + ready **62ms**；全部 0 console/卸载错误。
- 目标：典型文档 ready ≤100ms（不等旧稿高亮）；1100 块/13k 字 ≤200ms；20k/1000×1000 最坏块对齐需基准（原型 DP LCS 未在该最坏场景实测，生产改用 Myers/锚点或上限回退）；无 >200ms longtask；打开改动视图不重复请求正文（`history.compare` 一次返回两版正文+meta+raw；阅读正文缓存沿用）。
- 显示上限仍是 20k 字素；超出只对已显示正文做 diff，提示看原文；不解析未显示后文。

## 4. 文件/删除/新增清单

- 删除：`domain/history-changes/*`；`SkillDetailChanges.tsx` 卡片/预算/fallback 渲染；旧 `includeChanges` 正文 DTO/路由分支；`changes.ts` 中片段模式/预算/摘要大段；对应旧测试（扫描/位置/片段 oracle 等）与 i18n 键（plainRefs/htmlNote/large/focusPartial/omitted 等）；`history.diff includeChanges` 字段。
- 新增：`client/workbench/dom-diff/{platform-dom-model.ts, snapshot-diff.ts, annotate.ts, SkillDomDiff.tsx, theme.css}`（或等价少量文件；仅客户端）。复用现有元数据卡片/摘要/两版正文/原文/阅读/首版组件。i18n 新增约 15–20 键（新增/修改/删除/移动、章节、未改块展开、大块重写、旧版 ghost、属性变化、跳转、适配失败等）。
- 服务端新增 `history.compare`（或扩展 diff 一次返回正文+meta+raw）；其余改动为删除。
- 代码规模预估（未实现，供评审参考）：删除约 1,500+ 非空行生产代码与大量旧测试；新增客户端约 600–900 非空行（含适配、diff、标注、视图、主题；不含测试），服务端约 100 行；测试另计。**不承诺比现有更短**，但插件内不再有 Markdown 语法规则。

## 5. 错误与降级

- 平台 DOM 适配失败（找不到 `.evo-md` 根/顶层块结构异常/快照抛错）：不渲染部分标注；显示友好提示，降级默认到现有“两版正文/原文”tab（组件级 catch + error boundary）。
- 旧版正文缺失：保持 `missing` 语义，不展示改动预览，只能看当前原文/整篇新增。
- 无正文差异（bodyChanged false 或渲染快照一致）：显示“渲染结果没有可见变化；若只改了写法/空行/格式请看原文”；不改动 DOM。
- 元数据 unavailable/truncated：沿用现有服务端 meta 语义与展示；不因正文预览失败而隐藏元数据。
- raw 回退：wrap 失败时按 §3.4 回退标记；绝不把 raw HTML 当 Markdown 执行（平台本身按字面显示，插件不改变）。
- 20k 截断：只对显示正文进行；提示“只显示前一部分”。

## 6. 测试与验收矩阵

1. **DOM 适配契约（真机 Chrome，rc.4）**：冻结语料（现有 29 项 + lists/tables/code fences/math/HTML/footnote/refs/task/empty/title-only/CRLF/BOM/51 行 frontmatter/7k 大段/1100 块/多代码块/首版）的顶层块快照（kind/文本/结构指纹）与降级判定；平台升级先跑契约。
2. **纯 diff 单测**：对齐/移动/相似配对/子项/行内 ops/属性指纹/大块策略/摘要；合成快照；不依赖 DOM。
3. **React lifecycle（本轮新增重点）**：版本切换、快速连续切换、语言切换、反复开关“改动预览”、展开/收起、切两版正文/原文再切回、旧 footnote id/锚点、raw wrap 下 toggle/卸载/重挂载、多裸文本块——全部 0 console error/exception，标注与交互计数正确，无重复 id 残留。
4. **交互**：live 复制真实写入 clipboard + aria 已复制；ghost 无按钮/只读；链接/脚注回跳/本地文件按钮（若平台启用）保持；键盘跳转/折叠；读屏树。
5. **视觉**：light/dark × 1440/800/390，16px，8 语；本轮 dark 工具栏对比度修复后重截；无横向溢出；高亮/ghost 对比度可读；390 表格/代码横向滚动。
6. **性能**：典型/7k 尾改/20k/1100 块/1000×1000 最坏、多代码块；longtask/内存；ready 预算；旧 staging 不等待。
7. **异常**：fallback/适配失败/missing/无差异/空正文/truncated/首版/两版正文/原文回归；raw wrap 失败降级。
8. **门禁/发布**：更新插件内部 API 契约（DCR）、G01–G08、budget、freeze/账本、全量 tests、确定版本（建议 0.78.0）；一次性替换默认改动预览、删除旧实现；不保留用户可见开关/双轨；0.77.0 作为回滚版本；发布前独立审查/逐条复验、registry 新装 fresh-profile 真机、证据归档。

## 7. 已知未解决/风险（如实）

- 生产实现尚未写；R3 数据来自 lab 原型（`DomLiveSpike.tsx` 239 行 + 共享快照/diff 核心 525 行，含诊断/实验开关；不是生产质量）。
- 旧 ghost 代码颜色机会式（首屏内可能带色、首屏外 plain）；若产品要求旧代码一致高亮，需 +0.4–0.8s 或另设计后置高亮。
- raw wrap 仅 refs 的 toggle/卸载 0 错；版本/语言/反复开合/多裸文本未验证，故设 gate 与回退。
- 大块“重写摘要”卡片、自动跳转、主题修复、Myers 大规模对齐均未实现/实测；7k 种子只覆盖首尾小改。
- 1100 块仅旧1→新1100；20k/1000×1000 最坏未测。
- 16px、键盘、读屏、触屏、8 语、版本/语言切换未测；服务端收薄/删除旧实现/测试/门禁/DCR 未做。
- 平台升级可能改变 DOM 结构（表格包装/代码/公式/脚注/裸文本）；适配器集中维护 + 契约测试 + 降级是设计应对，但平台大改仍需适配。
