# DOM-as-parsed 改动预览原型实验报告（插件副本）

日期：2026-12-24（Asia/Shanghai）
目的：回应盲审（`audits/plan-blind-review/SUMMARY.md`）对“平台整篇渲染 → DOM 快照 diff → 静态克隆原位展示”提案的可行性质疑；在**插件代码副本**中实现最小可运行原型，真实 rc.4 宿主 + Chrome 实测，不触碰已发布 0.77.0、主仓库与 3080。

## 0. 环境与改动范围

- 插件副本：`D:\dsh\_lab\dom-spike\repo`（`git clone --local` 自主仓库，起点 `04621aaad`；仅 lab 修改，未提交/未发布）。
- 隔离 home：`D:\dsh\_lab\dom-spike\home`（复制自 seeded `reading-accept-20261223\home`）；将 lab 打包出的 runtime 装入该 home 的 `profiles/web/node_modules/@lmzhen/dsh-evolution`；宿主 3130（已停），3080（PID 232160）未动。
- 构建：使用 lab 构建 overlay（`D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`，被 lab family 覆盖；主仓库未变）执行 `ci-overlay` → `build-lib` → `prepare-release 0.77.0`；tarball 在 overlay `packages/evolution/dist`（lab 件，不是发布件）。
- 代码改动（仅 2 处）：
  1. 新增 `packages/evolution/src/client/workbench/pages/DomDiffSpike.tsx`（523 行，含诊断/样式；实验代码，非生产质量）。
  2. `SkillDetail.tsx` 默认 `changes` 分支由 `ChangeSummary + PreviewChanges` 换成 `<DomDiffSpike name v against />`（1 行）；其余 tab（两版正文/原文/首版）与首版逻辑未改。
- **服务端未改**：仍沿用现有 `history.diff includeChanges` 判定 ready/fallback 与 tab 可见性；本实验只验证客户端 DOM 渲染/diff/标注链路，服务端收薄（删除 history-changes、compare DTO）未实现也未测。
- 重现脚本：`D:\dsh\_lab\dom-spike\run-spike.mjs <skill>`（CDP headless Chrome 1440×1000；读 `token.txt`；写 `spike-<skill>.json`/`.png`；诊断挂 `window.__domSpike`）。

## 1. 原型做了什么

1. 用 `q.skillBody` 取旧/新两版显示正文；隐藏 staging（`position:fixed; top:0; width:660px; height:100vh; overflow:auto; opacity:0; pointer-events:none; z-index:-1`）内用平台 `MarkdownDocument → MarkdownText` 整篇渲染两版。
2. 等两帧后记录代码块是否已 `pre.shiki`；若存在未高亮代码块，把 staging 滚动容器按步滚动到文档底部并轮询等待 Shiki/懒语法（最多 4s）；再记录一次。
3. 从渲染根 `div.<hash>_markdown` 的**直接子节点**取顶层块（`h1–h6/p/ul/ol/table wrapper/code wrapper/math span/blockquote/footnotes/裸文本`），做快照：kind、归一化可见文本、含关键属性/内联结构的签名、原始文本与文本节点。
4. 纯快照 diff：块签名 LCS 锚定 → 同签名未锚定块 moved 抵消 → gap 内同 kind + 文本 bigram Dice≥0.2 相似配对 modified，否则 added/removed；容器（`ul/ol/table`）再对齐子项（`li/tr`，签名含 checked/href/style 等属性）；单文本节点 `p/h1–h6` 做字符级 LCS 并产出 `<del>/<ins>`；其余 fallback 旧块整块 ghost + 新块块级高亮。
5. 静态展示：`newRoot.cloneNode(false)` 作为根并**复制 staging 根的平台 class**；按新块顺序 append 克隆的新块，插入旧 ghost；未改块默认隐藏（保留改动前标题路径，footnotes 强制显示），顶部按钮“展开未改内容/只看改动”；`window.__domSpike` 记录诊断；staging 卸载后静态 DOM 保留。
6. 为实验修过的原型 bug（都是 DOM 适配问题，不是 Markdown 语法）：重复 ghost push；`removed` 计数；table wrapper 的 hashed class 导致整表 ghost → 改为检测子 `<table>` 做子行 diff；容器 modified 给整块 amber → 改为只标子项；checkbox-only 变化加“属性变化”徽标；无代码文档不再无条件滚动等待。

## 2. 七个真实种子技能的实测结果

命令：`node run-spike.mjs <skill>`（每次新 Chrome profile；无 console/page error；均 `ready:true`）。时间单位 ms，仅客户端（不含页面加载/选择技能）。

| 技能 | 块 old/new | 状态计数 | 行内 del/ins | ghost（整块/子项） | 代码高亮 before→after | total ms (scroll/snap/diff/build) | 克隆按钮 React 绑定 | 截图 |
|---|---|---:|---|---|---|---:|---|---|
| changes-edit | 6/7 | added 2, modified 2, removed 1, unchanged 3 | 0 | 2 整块（旧 code、被删段落）/1 子项（旧 li） | true,true → true,true | **21** (0/1/0/1) | 4/4 → **0/4** | `spike-changes-edit.png`（被平台“开始使用”登录弹层遮挡，diff 仍可见） |
| changes-items | 9/9 | modified 4, unchanged 5 | 1（段落） | 1 整块（旧 code）/2 子项（旧 li、旧 tr） | **false,false → true,true** | **1454** (1431/2/1/2) | 4/4 → **0/4** | `spike-changes-items.png`、`-table.png`、`-inline.png`、`-code.png` |
| changes-refs | 13/13 | modified 6, unchanged 7 | 0（含 link/footnote 的段落回退整块） | 5 整块（2 段落、code、math、raw HTML 文本）/1 子项（checkbox li，带“属性变化”） | false,false → true,true | **922** (907/1/1/1) | 4/4 → **0/4** | `spike-changes-refs.png` |
| changes-title-same | 2/2 | modified 1, unchanged 1 | 1（`安装`→`排查`：del 安装 / ins 排查） | 0 | 无代码 | **13** (0/0/0/1) | 0/0 | `spike-changes-title-same.png`、`-inline.png` |
| changes-many | 26/26（25 段+标题） | modified 25, unchanged 1 | 25（25 段全部 <del>/<ins>） | 0 | 无代码 | **23** (0/1/2/2) | 0/0 | `spike-changes-many.png` |
| changes-large | 3/3 | modified 1, unchanged 2 | 0（7k 字符单段超 160k 阈值） | 1 整块（旧 7k 段）+ 新 7k 段 | 无代码 | **14** (0/1/0/0) | 0/0 | `spike-changes-large.png` |
| changes-reorder | 4/4 | moved 2, unchanged 2 | 0 | 0 | 无代码 | **17** (0/1/0/0) | 0/0 | `spike-changes-reorder.png` |

- 所有 7 次运行 `styles.hMatch=true`、`styles.pMatch=true`（h1/h2/p 的 fontSize/color/lineHeight/fontFamily/fontWeight 计算值，staging vs 克隆静态视图）。
- snapshot/diff/build 合计仅 **1–6ms**；总耗时差异主要来自 staging 等待代码高亮（0ms vs 907–1431ms）。**耗时存在 rAF/懒加载竞态**：edit 前一次运行 before=false→after=true total 886ms，后一次 before=true→total 21ms；不能假定 render 完即终态。
- `changes-many` 显示全部 25 段（现方案有 20 卡上限）；`changes-large` 旧整块+新整块并置（各 ~7k 字符），无 focus/excerpt，体验明显差；`changes-reorder` 只显示 moved 的甲节/甲节内容，未改乙节隐藏（可展开）；`changes-title-same` 旧“安装”红色删除线 + 新“排查”绿色插入。

## 3. 盲审质疑逐项实测结论

### 3.1 隐藏渲染拿不到终态代码高亮 —— **属实，但有条件可绕过**
- `changes-items`：两版代码块在首屏下方；staging 固定 opacity:0、位于视口内时，初始 `pre.shiki=false, lines=0`；滚动 staging 到底后两版均 `pre.shiki=true, lines=30`，耗时 **1431ms**。
- `changes-refs`：短文档代码块本在首屏；初始检测 false，滚动+等待后 true；总耗时 907ms。`changes-edit` 两次运行结果不同（一次 874ms、一次 0ms 已 true），说明是否已高亮依赖时序/懒语法加载。
- 结论：**平台代码高亮确实受视口门控 + 懒语法异步重渲染**（与盲审源码证据一致）；原型用“视口内透明 staging + 滚动到底 + 轮询”能拿到终态，但带来约 **0.9–1.5s** 的等待（长文档/多代码块会更久），且必须专门设计；不是“整篇渲染完就拿到一致 DOM”。

### 3.2 静态克隆确定性丢失 React 事件 —— **实测确认**
- 含按钮的 3 个技能：原渲染树按钮 4 个，全部带 React props/fiber；克隆到静态视图后 4 个按钮，**0 个**带 React props/fiber。即代码块“自动换行/复制”按钮在静态视图是死控件（点击不会调用平台 handler）。refs 截图中仍可见复制图标，但不可用。
- 结论：要么保留活 React 组件（不再纯克隆），要么为每类控件重写交互；原型未解决。

### 3.3 根样式作用域 —— **实测确认“必须复制平台根 class”**
- staging 根 class 为构建哈希类 `G5Nw3G_markdown`；静态根通过运行时 `newRoot.className` 复制后，h1/h2/p 的字体/字号/行高/颜色/字重与 staging 计算值一致（7/7），代码/表格/公式/列表/脚注视觉正常（见截图）。
- 结论：这验证了盲审的担忧——方案并非“只依赖语义标签”；必须运行时抄平台根 hash class（或复制整套 CSS），是隐性耦合；如果平台 hash/样式结构变化，需要适配。只克隆子块到无该类容器会丢排版（未单独实测，源码与盲审已指出）。

### 3.4 顶层 DOM 结构与文本抽取 —— **确实不是语义标签平铺，需要适配规则**
- 实测真实根的直接子节点：`h1,h2,p,ul,ol,div.<hash>_tableScroll.md-table-wide,div.<hash>_block.md-code-block,span.katex-display,section.footnotes` 以及**裸文本节点**（raw HTML `<details>...` 为根级 text，不是元素）。
- 原型首版按 `classList.contains('tableScroll')` 识别失败 → 表格被当成 `div` 做整块旧/新；改为检测子 `<table>` 后正确做行级 ghost/高亮（`changes-items` 旧行红删除线 + 新行 amber，列对齐不变）。
- 裸文本 block：用合成 `<p>` 克隆显示，与平台直接渲染的裸文本排版可能不同（refs 的 `<details>` 行）。
- KaTeX：每个公式同时有 `.katex-mathml`（含 TeX annotation）与 `.katex-html`；原型取 `.katex-html`、跳过 `.katex-mathml/.sr-only/button/[data-code-block-banner]`；否则 textContent 重复/污染签名。代码块语言从 banner 取，代码取 `pre code`。
- 结论：需要一份约百行的“平台 DOM 适配器”规则；语义标签是主路径，但边界（表格/代码/公式/裸文本/脚注）必须逐项处理。

### 3.5 属性与内联结构变化 —— **可检测且可展示，但有明确边界**
- 勾选框：`changes-refs` 的 `- [ ] → - [x]` 文本完全一样；签名含 `input.checked` 后，被识别为子项 modified + 旧 li ghost + 新 li + “属性变化”徽标；截图可见旧未勾选（红删除线）→新已勾选（amber）。若无属性签名会被漏掉。
- 文本内联：单文本节点的 `p/h` 做字符 diff 成功：`changes-title-same` 旧“安装”（del）→ 新“排查”（ins）；`changes-many` 25 段全部 ins/del；`changes-items` 说明段 ins/del。截图可见。
- 带 inline link/footnote 的段落（`changes-refs` 的两段）：不是单文本节点，原型回退为“旧块红 ghost + 新块 amber 整块”，没有行内 del/ins；产品上可读，但不是精细 diff。行内 strong/em 位置变化、href/src/ol start 等属性变化在种子技能中未覆盖（仅 checkbox 实测）；`load=N` 假阳性未测。
- 结论：属性/内联结构 diff 不是免费；至少需要语义指纹（attrs + inline skeleton）与“属性变化”展示；复杂 inline 还需更细的 DOM range 算法或明确回退。

### 3.6 大块/截断/focus 与性能
- `changes-large` 7k 字符段落：旧整块 + 新整块 ~14k 字符同时显示，无 focus/excerpt/折叠；两版 inline diff 因 160k 字符乘积阈值未做；总耗时仅 14ms（无代码），但 UX 不可接受，需要 focus 窗口/词级 diff/截断/“只看改动”策略。
- `changes-many` 25 段均显示（无 20 卡限制），body 小所以 23ms；若全篇 20k 长文，隐藏未改块可减 DOM 可见量，但 staging 仍需渲染整篇（阅读本来也渲染整篇）。
- 原型未测：20k 长文、dark/16px/390/800、键盘/读屏、8 语、降级 fallback、两版正文/原文/首版回归、服务端 compare 收薄。

## 4. 实验结论（对应盲审）

1. **方向可行**：仅用公开 `MarkdownText`，不改平台，在真实 rc.4 宿主上能跑通“整篇渲染→DOM 快照→块/子项/文本 diff→原位高亮/行内 del/ins/旧 ghost/未改折叠”；引用、脚注、公式、代码、表格、原始 HTML 全部正常渲染，无需 plain 回退；7 个种子技能 0 console error；快照 diff/build 仅 1–6ms。
2. **盲审的硬质疑基本被证实为真实成本**，但多数可工程化绕过：
   - 代码高亮视口门控 + 懒加载：需要视口内 staging+滚动/等待；实测 0.9–1.5s 等待，不能即时快照；
   - 静态克隆：React 事件丢失是确定的（4/4→0/4），要么保活组件/重写按钮，要么接受死控件（不可接受为生产默认）；
   - 样式：必须运行时抄平台根 hash class，隐性耦合；
   - DOM 适配器：表格 hash wrapper、裸文本、KaTeX 重复文本、代码 banner 等都要专门规则；
   - 大块：删掉片段预算后，7k 字符改动会双份整段展示，需要新的 focus/词级 diff/折叠设计；
   - 属性/内联：checkbox 可测可标；复杂 inline 段落只能整块回退（本轮未做精细 range）。
3. **是否值得生产化**：原型证明“可以做出来”，但不证明“更短/更省心”。523 行实验组件只覆盖渲染/diff/展示主路径与诊断，不含可访问性、交互保活、长文/暗色/16px/390、8 语、完整 inline/属性展示、服务端收薄、测试/门禁。下一步更优的原型方向是：**新版文档保留活的 React `MarkdownText`**（不克隆整篇，直接在其 DOM 上标/隐/插 ghost），以自动保留样式、复制按钮与交互，并自然触发视口高亮；旧 ghost 仅克隆小块（或按需渲染）；可能显著减少 3.2/3.3 成本和部分等待。此方向需再实验验证 React 重渲染/协调与旧 ghost 高亮。
4. 主仓库未改、0.77.0 未动、3080（PID 232160）未动；实验宿主 3130 已停；lab 副本/证据保留在 `D:\dsh\_lab\dom-spike`。

## 5. 证据清单

- 原型源码：`D:\dsh\_lab\dom-spike\repo\packages\evolution\src\client\workbench\pages\DomDiffSpike.tsx`；`SkillDetail.tsx` 1 行替换；构建/运行脚本见 `D:\dsh\_lab\dom-spike`。
- 诊断：`spike-<skill>.json`（`window.__domSpike` 原样保存；含 blocks/statuses/counts/highlights/timings/styles/interactivity/childDiag）；运行日志 `run-<skill>.log`。
- 截图：`spike-<skill>.png` 及 `-table/-inline/-code.png`（编辑页截图被平台“开始使用”登录弹层部分遮挡，其余干净；均为真实 rc.4 宿主 + Chrome 1440×1000）。
- 盲审背景：`audits/plan-blind-review/SUMMARY.md`；发布基线：`v0.77.0`（`b04b7e0c8`）。
