# DOM-as-parsed 实验第三轮：ghost 控件、plain 旧稿、大块 inline、裸 HTML 与暗色/390/大文档

日期：2026-12-24（Asia/Shanghai）
目标：针对第二轮遗留的 (1) 旧 ghost 死控件、(2) 旧 ghost 代码高亮等待、(3) 7k 大块重复、(4) raw HTML 裸文本不可标注、(5) dark/390/大文档未测，做下一轮插件副本实验；主仓库/发布版/3080 未动。

## 0. 改动与运行

- lab 副本 `D:\dsh\_lab\dom-spike\repo`（基于 `cd5522f1c` 的 R2 原型）；产物 `lmzhen-dsh-evolution-0.77.0.tgz`（843,676 B）安装到 lab home；宿主 3130（已停）。
- 本轮代码改动：
  1. **ghost 控件**：`makeGhost` 克隆旧块后移除其中所有 `<button>`（记录移除数），ghost 只读；live 新版控件保持 React 原生。
  2. **大块 inline**：`applyInline` 先做 O(n) 公共前后缀裁剪，再对中间段做 LCS（中间乘积阈值仍 160k）；7k 段只改尾字符时不再走整块 ghost。
  3. **raw HTML 裸文本**：默认模式给新裸文本前插入“HTML 文本块（新文本未高亮）”标记 + 旧 `<p>` ghost；`#wrapraw=1` 实验模式把 live 裸文本节点包进 `<p class="evo-dom-rawtext evo-dom-modified">` 并给旧 ghost；诊断记录 `textBlocks {total, unannotated, wrapped, wrapMode, oldMode}`。
  4. **旧稿高亮策略开关**：`#oldghost=plain` 跳过旧 staging 滚动/等待（`oldScroll=0`），旧 ghost 代码块取当时 DOM（可能 plain，也可能恰好在首屏自然高亮）；默认仍滚动旧 staging 等 Shiki。
  5. **大文档强制走 spike**：`#spikeHuge=1` 允许 `too-large` fallback 的 `changes-huge` 也渲染 `DomLiveSpike`（仅实验，绕开服务端 fallback；默认生产逻辑未改）。
  6. 模式参数从 URL hash 读（`#oldghost=plain` / `#wrapraw=1` / `#spikeHuge=1`），因为 token 查询参数在 app 启动后被清掉。
- 运行：`run-live.mjs <skill> '<hash-param>' <tag>`；每次新 Chrome profile 1440×1000；结果 `live-<skill>-<tag>.json/.png` 在 `D:\dsh\_lab\dom-spike`。
- 另一独立 `visual-live.mjs` 用 CDP `Emulation.setEmulatedMedia(prefers-color-scheme)` + `setDeviceMetricsOverride(390×844)` 做 dark/390 截图与溢出检查。

## 1. 默认模式（ghost 按钮移除 + 旧稿高亮 + raw 标记）

| 技能 | 结果 | 行内/子项 | oldScroll / readyTotal | ghost 按钮 | live 按钮/复制 | 错误 |
|---|---|---|---:|---|---|---|
| changes-items R3 | mod 4, unchanged 5；旧 li + 旧 tr ghost；旧 code ghost | inline 1（ins/del 1/1） | 758 / **775ms** | 移除 2 个；DOM ghost button=0 | 2/2 React；真实复制 `const v1…`、aria→已复制 | 0/0 |
| changes-edit R3 | +2 改2 删1 未改3；旧 li ghost；旧 code/段落 ghost | inline 0 | 433 / **464ms** | 移除 2；DOM 0 | 2/2 React；复制 `const x = 2`、aria→已复制 | 0/0 |
| changes-refs R3 | 改6 未改7；旧 5 整块 ghost（2 段、code、math、raw HTML）+ 旧 li ghost | inline 0；checkbox“属性变化”；raw 标记 | 436 / **457ms** | 移除 2；DOM 0 | 2/2 React；复制 `const v = dp[i][j] + 1`、aria→已复制 | 0/0 |
| changes-large R3 | 改1 未改2；**单段 inline，无旧整块 ghost** | inline 1（del 甲 / ins 乙） | 0 / **22ms** | 无 | 无代码 | 0/0 |

- 三个含旧 ghost 代码块的技能：ghost 内按钮已全部移除（`domButtons=0`、`ghostButtons=[]`、`copyTest.ghostBefore=null`）；live 新版复制按钮仍真实可用（clipboard 写入 + aria 已复制）。
- `changes-refs` 默认 raw HTML：`attrNotes=2`（checkbox“属性变化” + “HTML 文本块（新文本未高亮）”标记），`textBlocks {total:1, unannotated:1, wrapped:0}`；新 raw 文本无高亮，旧 raw ghost 红。截图 `live-changes-refs-r3.png`。
- toggle/展开/卸载：全部 0 错误；ghost/ins/del/React 绑定保持。
- `changes-large`：`inlineApplied=1, oldGhosts=0, ins=1, del=1`；ready 22ms；截图 `live-changes-large-r3.png`：只显示一段 7k 琥珀色正文，尾字符 `甲`→`乙` 的行内 del/ins 在段落最末尾（当前视口看不到，需要滚到底或“跳到改动”）；不再出现旧 7k 段重复。若大段中间完全不同（裁剪后中间乘积 >160k），仍回退旧 ghost + 新整块（种子未覆盖，未实测）。

## 2. `#oldghost=plain`：跳过旧稿滚动/等待

| 技能 | oldScroll | readyTotal（对比 highlight） | 旧 ghost 代码 | live 复制 | 错误 |
|---|---:|---:|---|---|---|
| changes-refs | 0 | **28ms**（vs 457ms） | plain `Cv2Uha_plain`，无语法色（旧代码在折叠区/首屏外） | 真实写入 + 已复制 | 0/0 |
| changes-items | 0 | **24ms**（vs 775ms） | plain（旧 code 在长列表下方，未进入首屏） | 真实写入 + 已复制 | 0/0 |
| changes-edit | 0 | **31ms**（vs 464ms） | **仍被自然高亮**（旧 code 在旧 staging 首屏，IntersectionObserver 自动触发） | 真实写入 + 已复制 | 0/0 |

- 结论：旧稿代码高亮等待（约 0.43–0.76s）**可以省掉**，代价是旧 ghost 代码颜色**不稳定**：首屏内旧 code 可能自然带色（edit），首屏外是 plain（items/refs）。三种技能 ready 都降到 **24–31ms**；ghost 仍是可读的红底代码块，只是无语法色。生产策略需要二选一：一致高亮（等 0.4–0.8s）或一致/机会式 plain（不等）；后者对“打开即看改动”明显更快，但视觉不一致需产品决策（或旧 ghost 不显示代码块内容而只显示摘要）。
- 截图：`live-changes-refs-plain.png`、`live-changes-items-plain-code.png`、`live-changes-edit-plain-code.png`。

## 3. `#wrapraw=1`：把 raw HTML 顶层裸文本包成 `<p>` 以标注

- changes-refs：`wrapped=1, wrapMode=true, attrNotes=1`（只剩 checkbox 属性徽标，无“未高亮”标记）；新 raw 文本被包进 `<p class="evo-dom-rawtext evo-dom-modified">`，截图中“补充”新行变为琥珀色高亮，旧行红 ghost；`consoleErrors=[]`、`unmountErrors=[]`、toggle 展开正常（hiddenVisible=1）、收起比较后 livePanel=false 且技能页仍在。截图 `live-changes-refs-wrap.png`。
- 结论：**插件侧可以把裸文本包进 `<p>` 做标注**，且本轮测试的 toggle 重渲染 / 关闭卸载未抛 React 异常；但改变 DOM 结构（裸文本→p，段落间距/排版与平台原始裸文本不同），且未验证 labels/props 变化导致的非卸载重渲染。默认“标记 + 旧 ghost”是安全兜底；wrap 可作为候选，需要更多 React 协调/视觉测试后才能选。

## 4. `#spikeHuge=1`：13k 字 / 1100 块大文档

- changes-huge（服务端原本 `too-large` fallback；强制走 spike）：old 1 块、new **1100 块**；counts added 1100 / removed 1；`snapshot=10ms, diff=5ms, build=4ms, readyTotal=62ms`；oldGhosts=1；无 console/unmount 错误；展开/收起与关闭比较正常（afterClose livePanel=false）。
- 说明：这是“旧 1 块 → 新 1100 块”的新增场景（LCS 不是 1000×1000 最坏情况），文本 13k 字；真实 20k/1000×1000 大改的最坏 diff/布局未测；服务端 fallback 路径仅实验绕过。

## 5. dark / 390 视觉探针（changes-refs）

- light 1440：body bg `rgb(255,255,255)`、文字 `rgb(15,17,21)`；docScroll 1418×902，无横向溢出；hidden=1、ghosts=5。
- dark 1440（`prefers-color-scheme: dark`）：body bg `rgb(21,21,23)`、文字 `rgb(249,250,251)`；旧/新高亮背景、代码/公式/脚注在暗色下可见；hidden=1、ghosts=5；无横向溢出。截图 `visual-dark-1440-changes-refs.png`。
  - **发现**：原型顶部工具栏按钮/`evo-dom-chip` 用了硬编码浅色背景（`#fff`/`#eaeef2`），暗色下出现浅底浅字、对比度不足（截图顶部 bar 可见）；需要改为主题 token/继承色。ghost/标注颜色暗色下基本可读。
- dark/light 390（390×844）：`innerWidth=390`，`docScrollWidth=390`（无横向溢出）；host width 343、host scrollWidth 343；hidden=1、ghosts=5；截图 `visual-dark-390-changes-refs.png`、`visual-light-390-changes-refs.png`。390 下代码/表格/公式横向滚动容器与旧 ghost 正常；工具栏换行可用。
- 未测：16px 字体/缩放、键盘导航/读屏、触屏手势、8 语切换、版本切换（非卸载重渲染）、语言 labels 变化重渲染。

## 6. 三轮横向对照

| 项目 | R1 整篇静态克隆 | R2 活新版 + 旧 staging | R3 活新版 + 收口 |
|---|---|---|---|
| 新版复制 | 死（0/4 React） | 活（2/2；真实写入） | 活（同；ghost 按钮已移除） |
| ghost 控件 | 死按钮残留 | 死按钮残留 | **已移除**（ghost 只读；无死按钮） |
| 样式 | 需复制根 hash class | live 原生；ghost 继承 | 同；dark 发现工具栏硬编码浅色对比问题 |
| 旧 ghost 高亮 | 必须滚动旧+新 | 滚动旧（460–753ms） | 可 `plain` 不等（24–31ms）；默认仍 457–775ms |
| 新版高亮 | staging 等待 | 天然懒高亮（滚动触发） | 同 |
| 7k 大块 | 旧+新重复 | 旧+新重复 | **尾改动走 inline（22ms，无重复）**；首尾大改/中间大改仍待设计 |
| raw HTML 裸文本 | 新旧合成 p | 新文本不可标；旧合成 p | 默认标记+旧 ghost；`wrapraw` 包 p 可标（toggle/unmount 本轮 0 错） |
| 大文档 | 未测 | 未测 | 1100 块/13k 字 62ms（旧1→新1100；非最坏 LCS） |
| dark/390 | 未测 | 未测 | refs 探针通过布局/溢出；暗色工具栏对比度需修；16px/键盘/a11y/8 语未测 |
| 错误 | 0 console | 0 console / 0 unmount | 0 console / 0 unmount（全部运行） |

## 7. 仍未解决 / 生产化前还要做

1. **旧 ghost 高亮策略未定**：plain 模式 24–31ms 但旧代码可能无色且不确定；高亮模式 0.46–0.78s。需要产品选择，或只在旧 ghost 可见/需要时懒加载高亮（后置升级 ghost，未实验）。
2. **大块只解决“首尾小改”**：首尾裁剪 + 160k 中间阈值；完全重写的 7k 段仍回退旧+新整块；且 7k 尾字符改动时用户需要“跳到改动处/自动滚到首处改动”，当前只是整段琥珀色、改动在屏幕外。
3. **raw HTML wrap 的 React 安全与样式**：本轮 toggle/卸载 0 错，但只测了 refs；需版本切换、语言切换、props 变化、多文本块、反复 toggle 的回归；`<p>` 包裹后的视觉是否被接受需产品确认；否则保留默认标记（新文本不高亮）。
4. **暗色工具栏**：`evo-dom-bar button`/`evo-dom-chip` 硬编码浅色导致暗色对比度不足，需要改 CSS 变量/主题 token 并重测暗色截图。
5. **未测**：16px、键盘/读屏、8 语、触屏、真实 20k/1000×1000 最坏 diff、旧 ghost 的 footnote/ref 上下文复杂情形、fallback/error/missing、两版正文/原文/首版回归、版本切换/语言变化非卸载重渲染。
6. **尚未动服务端/发布链**：未删除 `history-changes`、未做 `history.compare` 收薄、未做 DCR/完整测试/门禁/真机 29 项重写；当前仍是 lab 原型。

## 8. 结论

- R3 把上一轮列出的可工程化问题基本推进到“有明确选项”：
  - ghost 死控件 → **移除，已实测**；
  - 旧 ghost 高亮等待 → **plain 模式降至 24–31ms**，代价是旧 ghost 代码可能无色；
  - 7k 尾修改 → **前后缀裁剪后 inline，22ms，无旧块重复**；
  - raw HTML 裸文本 → **默认标记兜底；wrap 实验可高亮且本轮 toggle/unmount 0 错**；
  - 1100 块/13k 字 → **62ms，0 错误**；390/dark 布局无溢出（暗色工具栏对比度待修）。
- 方向已经具备可用原型的性能与交互基础（无旧代码高亮等待时 ~25–30ms；需高亮旧代码时 ~0.46–0.78s；无代码文档 ~20ms；1100 块 62ms）。但离“替换 0.77.0 默认实现”仍差：旧 ghost 高亮策略、大块 jump/focus、raw wrap 的完整 React 回归、暗色工具栏、a11y/8 语/20k 最坏情况、服务端收薄/删除旧实现、完整测试与真机验收。建议再做一轮“生产化前决策+完整验收设计”，而不是此刻切换。
- 主仓库仅新增实验档案；0.77.0 与 3080（PID 232160）未动；3130 已停；证据在 `D:\dsh\_lab\dom-spike`。
