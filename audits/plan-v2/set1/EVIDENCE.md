# 实验证据摘要（R1–R3，匿名）

> 供评审核对“方案 v2”的原型依据。全部为**插件副本 lab 实验**：真实 DSH `0.3.0-rc.4` 宿主 + Chrome headless 1440×1000（另 390×844 视觉探针），7 个 seeding 技能；不修改平台；服务端在 R1–R3 中**未改**（仍沿用 0.77.0 的 `includeChanges` 判断 ready/fallback；v2 的服务端收薄尚未实现）。

## R1：整篇静态克隆（2026-12-24 早）
- 做法：隐藏/透明 staging 同时渲染旧+新整篇 → DOM 快照 diff → 克隆选中 DOM 到插件自有静态展示层；行内 del/ins、旧 ghost、未改折叠。
- 结果：7 个技能 0 console error；snapshot/diff/build 1–6ms；**所有克隆按钮 0 React 绑定**（原树 4/4 → 克隆 0/4）；平台根样式为 hash class `G5Nw3G_markdown`，必须复制到静态根才保住 h1/h2/p 排版计算值（7/7）；表格真实结构是 `div.G5Nw3G_tableScroll > table`（按 class 判失败→改检测子 table），raw HTML 是根级裸文本节点，KaTeX 有 `.katex-mathml` 重复文本。
- 高亮等待：隐藏 staging 初始 `pre.shiki=false, lines=0`；滚动 staging 到底后 items old/new 都 `shiki=true, lines=30`，scroll+wait 1431ms，ready 总 1454ms；refs 922ms；edit 一次 886ms、另一次已提前高亮 21ms（竞态）。
- 问题：静态克隆死控件、根样式依赖、新版也要等 Shiki。

## R2：新版保持 live React `MarkdownText`、只克隆旧 ghost
- 做法：新版可见、平台原生 live DOM 上直接标注/隐藏/行内；旧版只做透明 staging 提 oldSnaps/ghost；只旧 ghost 含 code 时滚旧 staging 等 Shiki。
- 交互：新版 live 复制按钮 2/2 React 绑定；实际点击写入 clipboard（items `const v1 = 1\nconst v2 = 2…`、refs `const v = dp[i][j] + 1`、edit `const x = 2`），aria 复制→已复制；ghost 按钮 0 React、点击无反应。
- 样式：新版原生 root 自带样式；ghost 插在 live root 内继承；不再手工复制根 class。
- 时间：items 753ms（oldScroll 733）、refs 460ms（432）、edit 474ms（438）；无代码 title 16ms、many 19ms、large 14ms、reorder 20ms；snap/diff/build 1–6ms。旧 ghost code 实测 Shiki 高亮；新版 live code 未滚入视口时 plain，滚入后自然高亮。
- 稳定性：7 技能 consoleErrors=0、关闭比较卸载后 unmountErrors=0；toggle/展开收起后 ins/del/ghost/React 绑定保持。
- 问题：raw HTML 裸文本在 live 根中无元素可标注（首次 refs 抛 `Cannot read properties of null (reading 'classList')`；改为跳过并记录 `textBlocks {total:1, unannotated:1}`）；ghost 按钮虽死仍显示；7k 大块仍旧+新重复。

## R3：收口实验
- **ghost 按钮移除**：克隆旧块后删除所有 button；items/edit/refs 默认模式 ghost DOM button=0；live 新版 2/2 React + 真实复制 + aria 已复制；console/unmount 错误均 0。
- **plain 旧稿（#oldghost=plain，不等 Shiki）**：refs oldScroll 0 / ready **28ms**（默认 457ms）、items **24ms**（775ms）、edit **31ms**（464ms）；items/refs 旧 ghost code 为 plain `Cv2Uha_plain`（无语法色）；edit 因旧 code 恰在首屏仍被自然高亮；live 复制仍正常；错误 0。
- **大块前/后缀裁剪 inline**：`changes-large`（7k 段尾字符 `甲`→`乙`）→ inlineApplied=1、oldGhosts=0、ins/del 1/1、ready **22ms**、错误 0；只显示单段琥珀正文，不再并置旧 7k 段；但改动在段落底部视口外（需跳转/自动滚动）。
- **raw HTML**：默认标记 + 旧 `<p>` ghost（新文本不高亮）；`#wrapraw=1` 把 live 根级裸文本包进 `<p class="evo-dom-rawtext evo-dom-modified">` → `wrapped=1`，旧 ghost 红、新文本琥珀高亮；refs 上 toggle 展开正常、关闭比较卸载 **0 错误**；改变了裸文本→p 的 DOM 结构/排版。
- **1100 块文档**：`#spikeHuge=1` 强制 changes-huge（服务端原 too-large fallback）走 live-spike：old 1 块 / new 1100 块（added 1100/removed 1）；snapshot 10ms + diff 5ms + build 4ms + ready **62ms**；0 console/unmount 错误；关闭比较正常。**不是 1000×1000 最坏对齐**，文本 13k 字，非 20k。
- **dark/390 探针（refs）**：light body `rgb(255,255,255)`；dark body `rgb(21,21,23)`/文字 `rgb(249,250,251)`；1440 与 390×844 均 `docScrollWidth == innerWidth`（无横向溢出；390 时 host 宽 343、scrollWidth 343）；hidden/ghosts 数量保持。**发现**：原型工具栏按钮/`evo-dom-chip` 硬编码浅色背景（`#fff/#eaeef2`），暗色下浅底浅字、对比度不足。
- 未测：16px、键盘/读屏/触屏、8 语、版本切换/语言变化非卸载重渲染、多裸文本块、1000×1000 最坏 LCS、真实 20k 全文、脚注复杂 ghost/id 去重、fallback/missing/两版正文/原文/首版回归；服务端未收薄、未删旧实现、未跑完整测试/门禁/DCR。

## 原型规模
- R1 `DomDiffSpike.tsx` 523 行（含诊断/实验 CSS）；R2/R3 `DomLiveSpike.tsx` 239 行（复用快照/diff/applyInline/markChildren 等共享核心 ~525 行，含实验开关/诊断）；`SkillDetail.tsx` 1 行接入 + 实验性 forceHuge 条件；服务端未改。lab 原型代码不是生产质量，不含完整 lifecycle/a11y/主题/大块摘要/测试。
