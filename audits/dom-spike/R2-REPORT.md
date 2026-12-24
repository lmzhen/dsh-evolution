# DOM-as-parsed 实验第二轮：活新版（live React `MarkdownText` + 原位标注）

日期：2026-12-24（Asia/Shanghai）
目标：针对第一轮结论“保留新版 React 活的 `MarkdownText`、直接在其 DOM 上标注/隐藏/插旧 ghost，旧 ghost 仅从隐藏 staging 克隆”，实测能否解决第一轮的静态克隆死控件、根样式复制、代码高亮等待与大块问题；全程仅在插件副本（`D:\dsh\_lab\dom-spike\repo`）与隔离宿主 3130 中，主仓库/发布版/3080 未动。

## 0. 改动与运行

- 新增 `packages/evolution/src/client/workbench/pages/DomLiveSpike.tsx`（239 行；复用第一轮抽出的 `DomDiffSpike.tsx` 的 snapshot/diff/applyInline/markChildren/hasReactProps 等导出，523 行 → 仍为共享核心）。
- `SkillDetail.tsx` 的默认 `changes` 分支换为 `<DomLiveSpike key=... />`（1 行）；`DomDiffSpike.tsx` 增加导出与 `BlockSnap.rawNode` 字段（裸文本节点引用）；服务端仍未改（仍用现有 `includeChanges` 判 ready/fallback）。
- 运行：lab 打包（843,267 B）→ 安装到 lab home `profiles/web/node_modules/@lmzhen/dsh-evolution` → 宿主 3130（已停）；`run-live.mjs <skill>` 每次新 Chrome profile 1440×1000；诊断挂 `window.__domLiveSpike`；截图/JSON 在 `D:\dsh\_lab\dom-spike\live-*`。
- 注：lab 宿主冷启动/预热很慢（本机约 2–4 分钟，首屏偶尔“加载中/重新连接中”）；热替换 `lib/client.js` 会触发 `client-modules: duplicate factory registration`（模块系统 rev 不一致），因此正式实验用**完整安装 + 重启**；这是实验台/加载时序问题，不是插件方案结论。

## 1. 第二轮做法

1. **新版**：直接可见、React 管理的 `<MarkdownDocument text={newText} />`；不做整篇克隆、不复制根 class。
2. **旧版**：仅在准备期间挂一个视口内透明 staging（fixed 视口内、opacity 0、可滚动），用于给 `oldSnaps` 和 ghost 克隆；准备完成后卸载该 staging。
3. 快照旧/新（新文本在渲染后立即取；代码块文本/语言在 plain 与 shiki 下一致）；块级/子项/文本 diff 与第一轮相同。
4. 若旧 ghost 中包含**代码块**（removed 或 modified old code），滚动旧 staging 至底部并等 Shiki（仅旧文档需要等待；新版不等待）；否则不滚动。
5. 在**活的 newRoot** 上直接操作：给顶层块加 class/data；未改块加 `evo-dom-unchanged` + `evo-dom-hidden`；修改块行内 `<del>/<ins>`（替换 live 文本节点）；列表/表格子项插入旧 ghost；旧整块 ghost 直接 `insertBefore` 到 live root。
6. `展开未改内容/只看改动` 按钮通过 class 切换 live 未改块显隐；React 父组件重渲染后检查标注/交互是否保留。
7. 测试真实复制：覆盖 `navigator.clipboard.writeText` 记录调用，点击新版代码块“复制”和旧 ghost 的“复制”，读 `aria-label`（复制→已复制）与 clipboard 写入；关闭“收起比较”测试带手工 DOM 变更的 React 卸载是否报错。
8. 截图前循环关闭平台 onboarding/登录弹层（“关闭”按钮），避免遮挡。

## 2. 七个真实种子技能结果（完整安装后的最终运行）

| 技能 | 状态计数 | 行内/子项/属性 | oldScroll / import 总耗时（readyTotal） | 新版复制按钮 | 旧 ghost 复制按钮 | 控制台/卸载错误 | 隐藏块 & 展开 |
|---|---|---|---|---|---:|---|---|---|
| changes-edit | added 2, modified 2, removed 1, unchanged 3 | inline 0；旧 li ghost+新 li；旧 code/段落 ghost | 438ms / **474ms**（snap 1, diff 1, build 1） | 2/2 React 绑定；真实写入 `const x = 2`，aria→已复制 | 2 个，0 React；点击无写入、aria 仍“复制” | 0 / 0 | 无隐藏块（标题/上下文全显示） |
| changes-items | modified 4, unchanged 5 | inline 1（说明段 ins/del 1/1）；旧 li + 旧 tr ghost；新 li/tr 高亮；旧 code ghost | 733ms / **753ms**（snap 2, diff 1, build 2） | 2/2 React；写入 `const v1 = 1\nconst v2 = 2…`，aria→已复制 | 2 个，0 React；点击无写入/无变化 | 0 / 0 | 无隐藏块（全为标题/上下文） |
| changes-refs | modified 6, unchanged 7 | inline 0（含 link/footnote 段落整块回退）；checkbox “属性变化”（childAttr 1）；旧 li ghost；旧 code/math/raw HTML ghost | 432ms / **460ms**（snap 1, diff 0, build 2） | 2/2 React；写入 `const v = dp[i][j] + 1`，aria→已复制 | 2 个，0 React；无反应 | 0 / 0 | hidden 1（未改行内公式段）；展开后可见 1；ghost=5 保持 |
| changes-title-same | modified 1, unchanged 1 | inline 1（旧“安装”del → 新“排查”ins） | 0 / **16ms** | 无代码 | — | 0 / 0 | hidden 1（未改段落）；展开后可见并出现“正文内容保持不变。”；ins/del 保持；收起后恢复隐藏 |
| changes-many | modified 25, unchanged 1 | inline 25（25 段 ins/del 各 25） | 0 / **19ms** | 无代码 | — | 0 / 0 | 无隐藏；标注保持 |
| changes-large | modified 1, unchanged 2 | inline 0（7k 字符单段）；旧整块 ghost + 新整块 | 0 / **14ms** | 无代码 | — | 0 / 0 | hidden 1（开头段）；展开可见“开头。”；大块重复问题仍在 |
| changes-reorder | moved 2, unchanged 2 | moved 2；未改 2 隐藏 | 0 / **20ms** | 无代码 | — | 0 / 0 | hidden 2；展开后完整新顺序“乙节／乙节内容／甲节／甲节内容”；标注保持 |

- 所有 7 次：`consoleErrors = 0`；关闭“收起比较”触发 React 卸载后 `unmountErrors = 0`，`livePanel=false`、技能页仍在；**手工改写的文本节点（ins/del）、插入的 ghost 节点、添加的 class 未导致 React 卸载异常**。展开/收起（父组件 setState 重渲染）后 ins/del/ghost/React 按钮绑定计数不变。
- 旧 ghost 代码块实测为 **Shiki 高亮**（`ghost:true, shiki:true, preClass:"shiki css-variables"`；截图旧 code 红色带语法色）。新版 live 代码块在未滚入视口时是 plain（`pre.Cv2Uha_plain`），滚入/重排可见后由平台自然高亮（截图新 code amber 带语法色）；**新版无需提前等待**。
- 首次 refs 运行遇到 `TypeError: Cannot read properties of null (reading 'classList')`：raw HTML 顶层块是**裸文本节点**，`nb.el=null`，无法 class/hide/wrap；修复为跳过并记录 `textBlocks {total:1, unannotated:1}`，旧 raw HTML 用合成 `<p>` ghost；新 raw HTML 文本无高亮（见 refs 截图“补充”两行：旧红、新普通）。

## 3. 与第一轮对照（同为 7 个种子技能）

| 维度 | 第一轮（整篇静态克隆） | 第二轮（活新版 + 旧 ghost 克隆） |
|---|---|---|
| 新版交互 | 全部克隆：原始 4/4 React 绑定 → 克隆 **0/4**；复制按钮死 | 新版 live：**2/2 React 绑定**；实际点击复制写入 clipboard、按钮变“已复制”；ghost 按钮仍 0 React（死） |
| 根样式 | 必须运行时复制平台根 hash class（`G5Nw3G_markdown`）才保住排版 | 新版是平台原生 root，天然有样式；ghost 克隆插在 live root 内继承样式；不再手工抄根 class（但 ghost 仍依赖 live root） |
| 代码高亮等待 | 必须滚动/等待**旧+新**两篇 staging；items 1431ms、refs 907ms、edit 886ms（有时 21ms 竞态） | 只需滚**旧** staging 给 ghost；新版靠平台自然高亮；ready：items 753ms、refs 460ms、edit 474ms（约省 40–50%）；无代码文档 14–20ms |
| 新版代码高亮 | staging 阶段全部提前高亮 | live 自然懒高亮：未滚入视口时 plain，滚入后高亮；不阻塞 ready |
| 行内 del/ins | 单文本节点 p/h 可用；title-same/items/many 成功；ins/del 替换克隆文本 | 直接替换 live 文本节点：同样成功；展开/收起/卸载后无 React 错误；title-same/items/many 结果一致 |
| 属性/内联结构 | checkbox 可检测 + “属性变化”；复杂 inline 段落回退旧 ghost+新块 | 同；refs checkbox 正常，两段 link/footnote 段落仍是旧 ghost+新 amber；旧 ghost 的 raw HTML 合成 `<p>`，新 raw 文本无标注 |
| 大块 | 7k 段旧 ghost+新块并置，无 focus/截断 | 同样并置（14ms）；需重新设计大块展示，未解决 |
| React 安全 | 静态节点不归 React 管（无协调冲突） | 直接改 React 管理的 DOM：本轮 toggle/卸载/点击复制均 0 错误、标注存活；但未覆盖**props/labels 变化触发的非卸载重渲染**、版本切换（有 key 会重挂载）等完整场景 |
| 裸文本/HTML 块 | 新旧都合成 `<p>`，至少可标色 | 旧 ghost 合成 `<p>`；新裸文本无法标注/隐藏（textBlocks 限制，实测报错后修复为跳过） |
| ghost 控件 | 全部死 | 仍死（旧 code ghost 复制/自动换行无反应）；应隐藏/替换 ghost 控件或改为活组件 |
| 代码/改动定位 | `DomDiffSpike.tsx` 523 行（含诊断/CSS）+ 1 行接入 | 新增 `DomLiveSpike.tsx` 239 行；共用第一轮快照/diff 核心；服务端未改 |

## 4. 新发现/仍未解决

1. **活新版方向有效**：解决了第一轮最直接的“新文档死按钮、根样式复制、新版高亮等待”；复制按钮实测可用，样式原生，标注在父组件重渲染与卸载中存活（本实验覆盖范围内）。
2. **旧 ghost 仍是静态克隆**：ghost 按钮（复制/自动换行）死；旧 ghost 代码高亮仍需旧 staging 滚动/等待（ready 的 460–753ms 几乎全是 oldScroll）；ghost 样式依赖插入 live root 的上下文。若要严格无死控件，ghost 里隐藏按钮或改用活组件按块渲染（后者会回到引用/脚注上下文问题）。
3. **raw HTML 裸文本块无法标注**：平台把它作为顶层文本节点；活新版里没有元素可加 class/hide/del/ins。当前只能旧 ghost 红 + 新文本普通显示，或接受不改 DOM（可能需在源头让平台包一层，但插件侧不可行；或插件接受此限制/在文本前加旁注标记——后者也需插入节点，得另测 React 兼容）。第一轮至少新旧都合成 `<p>` 可标色，但样式已非平台原生。
4. **大块重复未解**：changes-large 仍把 7k 旧段 + 7k 新段同时展示；14ms 很快但 UX 不可接受。删掉片段预算后必须补“大块 focus/词级 diff/折叠/省略”策略，这仍是设计工作。
5. **行内/属性覆盖有限**：只有单文本节点 p/h 的 del/ins；带 inline link/footnote 的段落整块回退；属性仅实测 checkbox checked；href/src/ol start/`load=N` 假阳性、inline strong 位置变化未覆盖。
6. **准备阶段 UX/时序**：live 新版在标注前会先完整显示（可能闪一下整篇）；旧 staging 透明且滚动等待时，用户会先看到未折叠的新版；需要 loading/preparing 过渡、避免 CLS；旧 staging 透明 overlay 与折叠后的布局变化对滚动位置/焦点影响未测。
7. **未测**：dark/16px/390/800、键盘/读屏、8 语、20k 长文/多 code block、版本切换/快速连续切换、标签/语言变化重渲染、fallback/too-large 路径、两版正文/原文/首版回归、服务端 compare 收薄/删除 history-changes、完整测试/门禁/DCR。

## 5. 结论

- **第二轮把第一轮最硬的几个点往前推了一大步**：新版保持活组件后，实际复制可用、样式天然正确、无需等待新版高亮、准备时间约减半（代码文档 460–753ms，几乎全是旧 ghost 高亮等待；无代码 14–20ms）；toggle/重渲染/卸载在 7 个技能上均无 React 错误。
- **但离“可发布实现”仍有明确距离**：旧 ghost 静态克隆死控件、raw HTML 裸文本不可标注、7k 大块重复、复杂 inline/属性边界、旧 staging 高亮等待与准备期 UX、未测的 20k/暗色/16px/390/a11y/8 语/版本切换/服务端收薄。下一轮若继续：优先解决 (a) ghost 控件处理与旧 ghost 高亮策略（是否接受 plain old code 省 0.4–0.7s）、(b) raw HTML 块展示决策、(c) 大块策略、(d) dark/390/20k/版本切换的 React 安全与视觉验收；在此之前不建议替换 0.77.0 的默认实现。
- 主仓库仅新增实验档案；0.77.0 与 3080（PID 232160）未动；实验宿主 3130 已停；lab 源码/证据保留在 `D:\dsh\_lab\dom-spike`。
