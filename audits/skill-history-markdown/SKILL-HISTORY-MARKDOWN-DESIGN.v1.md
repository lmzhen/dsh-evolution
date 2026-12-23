# 技能正文与版本差异的 Markdown 阅读功能 — 设计方案

- 版本：**v1**（待独立评审）
- 日期：2026-12-23
- 基线：`evolution-1.0` @ `41a263c37`（功能代码等同 `v0.76.0` `c71bc274e`）；平台 `@deepseek-ai/dsh@0.3.0-rc.4`；插件 `@deepseek-ai/dsh-evolution@0.76.0`
- 范围：设计/评审文档；**本阶段不写实现代码**。所有源码路径相对本仓库，平台源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`（含该目录时以 `upstream-rc4/...` 标识）。

## 1. 问题与用户目标

当前插件把技能正文和历史版本都按源码 `<pre>` 显示，没有 Markdown 阅读视图：

- 当前技能正文与“查看这一版正文”：[SkillDetail.tsx:124](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L124)、[SkillDetail.tsx:190](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L190)（均 `<pre className="evo-codeblock">`）
- 版本差异：`VersionDiff` 逐 hunk 输出 `<pre className="evo-diff">`：[SkillDetail.tsx:174-182](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L174)
- 用户目标：**恢复**版本差异界面和全文界面的“渲染 Markdown”能力；必须基于当前 1.0 插件架构、当前 paper workbench UI 与 rc.4 上游平台接口，不恢复已删除的 0.69 旧 panel，不自研 Markdown 解析器。

### 1.1 历史事实（需求来源）

- `v0.69.1`（`102f657f8`）的旧 `packages/evolution-ui/src/panels/history/client/document.ts` 有 `DiffBody`（“原文/排版”切换，默认原文；渲染时逐 hunk 叠放旧/新块）与 `PreviewBody`（全文默认用平台 `MarkdownText` 渲染，渲染器不可用退回 `<pre>`）；[markdown.ts](file:///D:/dsh/dsh-evolution-1.0/audits/0.76.0/LOCAL-NODE-UPGRADE-AND-CLEANUP.md) 是旧的平台接缝。
- 1.0 脚手架提交 `67c9bfec6`（2026-12-15 22:19）删除旧 `evolution-ui`（含 `markdown.ts`、`document.ts`）；`v0.70.0` 首发即仅 `<pre>`；`v0.70.1` 的 `views/skill-detail.ts` 中 markdown 引用为 0。`v0.74.0` paper workbench 重写为当前 `SkillDetail.tsx`，继承源码显示。
- 旧接缝用 `__dshClientRequire` 运行时查 `@deepseek-ai/dsh-client-ui-primitives` 的 `MarkdownText`，并处理了 `React.memo` 对象与引用稳定性问题。

## 2. 约束（来自当前架构与用户偏好）

1. **平台依赖边界**：`client` 只能导入 `@deepseek-ai/dsh-client-*`（`verify-structure.mjs` R02，[verify-structure.mjs:436-444](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/verify-structure.mjs#L436)），不可深路径导入；`build-client.mjs` 已 external `@deepseek-ai/*`（[build-client.mjs:89-101](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/build-client.mjs#L89)）。
2. **G05 冻结契约**：`verify-platform-contract.mjs` 的 `CLIENT_INJECT` 只有 5 个包（[verify-platform-contract.mjs:58](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/verify-platform-contract.mjs#L58)）；`dsh.client.inject` 必须在该表内（`:303`），client 平台 import 也必须在表内（`:514`）；`ANCHORS` 冻结了平台源码锚点（`:75`）。本设计有意扩大这一契约，需显式登记、更新锚点与验证，禁止用隐藏 require 绕过。
3. **不重复造平台能力**：使用 rc.4 `@deepseek-ai/dsh-client-ui-primitives` 的 `MarkdownText`；不自研/不引入第三个 Markdown 解析库；不复制平台 CSS；不用 `dangerouslySetInnerHTML`。
4. **不改服务端/数据**：不改数据库、历史记录、路由、DTO、scope/读模型。渲染只是展示层。
5. **当前 UI 语言**：paper workbench（C 端密度）：基准 14px/1.55、辅助 12.5–13.5px/1.6、详情标题 20px、分区标题 14px/650、正文/代码 `<pre>` 12.5px/1.7、代码块 11×13 padding/8px 圆角；颜色/边框/间距走 `--evo-*`（支持亮/暗）；当前没有 `.evo-doc-*` 阅读面样式。
6. **i18n**：当前客户端 8 语言合表 `t(key)`；新增文案必须 8 语言齐全，中文用白话，不用“渲染”作按钮文案。
7. **无障碍/安全**：切换控件可达、有语义状态；渲染为不可信内容安全路径（平台 MarkdownText 不执行 HTML、过滤不安全协议）；源码查看必须始终可达。
8. **门禁与发布**：`SkillDetail.tsx`、`i18n/catalog/target.ts`、`i18n/catalog/pages.ts`、`styles/extra.css.ts` 均在 `packages/scripts/freeze/ledgers.json` 冻结面；改动需按流程更新冻结账本/证据；G01 client 预算约 7.8k/10k 行；新代码应拆组件，避免 `SkillDetail` 膨胀与函数超 100 行。
9. **评审前置**：独立评审通过后再实施（本文件为 v1）。

## 3. 上游平台可用接口（rc.4 事实）

- `@deepseek-ai/dsh-client-ui-primitives` 是 rc.4 的 client row（`dsh.client.immediately: true`，`upstream-rc4/packages/client/ui-primitives/package.json`）；`MarkdownText` 从包根导出（`upstream-rc4/packages/client/ui-primitives/src/client/index.ts:131`）。
- `MarkdownText` props（`upstream-rc4/packages/client/ui-primitives/src/client/markdown/MarkdownText.tsx:190-205`）：
  `text`、`labels: MarkdownLabels`（`code.copyLabel/copiedLabel/toolbarLabels.{codeLabel,wrapLabel,unwrapLabel}` + `footnotes`）、可选 `variant: 'body'|'compact'`、`omitHtml`、`pathImages`、`fileMentions`、`streaming`、`textInteractionSource`。
- 默认 `body` 排版：基础 `var(--dsw-font-markdown-base)`（默认约 14px/24px，token 定义见 `upstream-rc4/packages/client/ui-theme/src/styles/gradient-shadow-text.css:93`）；h1 21/30、h2 19/28（同文件 `:65,:72`）；h1/h2/h3 上下 margin 32/16px，段落 16px（`MarkdownText.module.css`）。
- `compact` 排版（`MarkdownText.module.css:356-420`）：13px/20px（`--dsh-content-font-size-secondary`），标题继承字号/600、margin 8/4px，段落 margin 4px，文字颜色 `--dsw-alias-label-tertiary`。`MarkdownText` 根节点在 compact 时输出稳定属性 `data-markdown-variant="compact"`。
- `DetailDocument`（同包）带内层滚动 `max-height: min(560px, 60vh)`、骨架/标题/边框（`upstream-rc4/packages/client/ui-primitives/src/client/DetailDocument.module.css`），不适合当前整页阅读详情栏，**不采用**。
- 当前插件 `package.json` 的 `dsh.client.inject` 只有 5 个平台包（[package.json:16-26](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/package.json#L16)）；overlay 的 `tsconfig.json` references 目前不含 `client/ui-primitives`（[tsconfig.json:1-26](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/tsconfig.json)）；`upstream-rc4/node_modules/@deepseek-ai/dsh-client-ui-primitives` 与已建类型存在。

## 4. 方案空间与推荐

### 4.1 Markdown 接缝

- **推荐：显式静态导入 + 单一插件包装组件**。`import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives'`，在 `package.json` 的 `dsh.client.inject` 增列 `@deepseek-ai/dsh-client-ui-primitives`；在 `verify-platform-contract.mjs` 的 `CLIENT_INJECT` 与 `ANCHORS` 中登记该平台 row（`client/ui-primitives`，源码锚点如 `src/client/index.ts` 的 `MarkdownText`、`src/client/markdown/MarkdownText.tsx` 的 `MarkdownText`/`MarkdownLabels`）；overlay tsconfig 增加 `../../client/ui-primitives` 引用；类型只从包根导入。
- **拒绝：`__dshClientRequire` 运行时 lookup**。它可绕开 G05 `CLIENT_INJECT` 表，但属于 0.69 旧模式、隐藏未登记平台依赖，与当前 1.0 显式契约边界冲突；build wrapper 仍保留该变量不等于应使用。
- **拒绝：用 `DetailDocument`**（内层滚动/自带骨架/标题样式与当前详情页不符）。
- **拒绝：插件自研 Markdown 渲染器/引入新解析库**（重复平台能力、安全面、依赖/体积、与平台代码块/数学/脚注能力漂移）。

### 4.2 差异渲染：A（逐 hunk 片段）vs B（完整旧/新正文）

| 方案 | 做法 | 优点 | 缺点 |
|---|---|---|---|
| **A：hunk 块渲染（旧 0.69 行为）** | 对 `HistoryDiffData.hunks[].oldText/newText` 分别渲染，旧侧/新侧整块叠放，原文模式保留逐行 diff | 接近旧体验；只渲染变更附近；无需额外请求 | hunk 是 common head/tail 裁剪后的**片段**，可能截断代码围栏/列表/表格到半个结构；frontmatter/YAML 变更所在 hunk 不是完整 Markdown；要额外写 frontmatter 识别/剥离与“仅元数据”判断，且中间 YAML hunk 仍可能误渲染 |
| **B：完整旧/新正文对照（推荐）** | 渲染模式用现有 `history.body`（`q.skillBody`）分别取 `v` 与 `against` 的完整正文（服务端已 `displayBody` 去 frontmatter、限制字符数），上下/并列展示旧版与新版；`against===null`（首版）只显示新版；源文模式保持现有 hunk 行级 diff | 完整 Markdown 文档语义正确（围栏/列表/表格闭合）；无 frontmatter/YAML 误渲染；与全文预览复用同一个 `BodyReader`；**服务端/DTO 零改动**；只复用既有查询与缓存 | 预览展示的是双方完整正文，不是“仅变更附近”；长文档更占垂直空间；当 `against` 非空时需要两个 `history.body` 请求（有缓存、loading/error/retry 状态）；元数据-only 变更时双方正文相同，需要明确提示“正文无变化，元数据请看原文” |

**推荐：差异使用 B（完整旧/新渲染对照），A 作为不采纳的备选记录。** 理由：A 的片段解析与 YAML/frontmatter 问题无法用少量代码可靠根治，容易产生“看起来变了/渲染错位”的误导；B 直接复用服务端 `displayBody` 的既有正文视图与当前 `q.skillBody` 查询，语义诚实、前端代码更少，且与全文预览天然共用组件。若产品坚持“只渲染差异附近”，才考虑 A，并接受上述限制与额外的 hunk 片段提示。

### 4.3 全文阅读：主正文与历史全文

- 当前主正文与 `VersionBody` 都用 `BodyView.display`（服务端已去 frontmatter、`maxTextGraphemes` 限制）；二者共用同一个阅读组件：
  - 默认 **预览**（复刻旧 `PreviewBody` 的默认渲染）；
  - 同区域提供 `原文 | 预览` 分段切换，原文模式继续用现有 `<pre className="evo-codeblock">`（保持精确显示与 `truncated` 提示）；
  - `body.truncated` 在两种模式都显示现有“只显示前 {shown} / 共 {total} 字。”提示，不能把预览当作完整全文；
  - 空正文保持当前空状态/空 `<pre>` 行为（不渲染空块）。
- 旧 0.69 全文默认渲染、差异默认原文；本设计保持：**全文默认预览，差异默认原文**。

### 4.4 视觉/字号适配（必须做，不能默认直接用 body）

- **基线变体：`variant="compact"`**。当前 paper workbench 是 14px 基准、12.5–13.5px 辅助、紧凑间距的 C 端工作台；平台 `body` 的 h1 21px/h2 19px/32px 标题边距会压过 20px 详情标题并造成节奏断裂。`compact` 的 13/20、inherit 标题、8/4 边距是唯一无需重写平台 CSS 的近似基线。
- **容器与 token 桥接**（插件自有 CSS，不改平台 hash class）：
  - 新增 `.evo-md` 阅读容器：`min-width:0`、`overflow-wrap:anywhere`、必要的段间留白（全文预览可略宽于 diff 块，但都用现有 `--evo-*` 间距/圆角/边框）；表格/代码块横向滚动由平台组件/容器兜底，不能撑破右侧详情栏。
  - 在 `.evo-md` 内局部映射差异最大的平台语义别名到插件 paper token（如 `--dsw-alias-label-primary/secondary/tertiary` → `--evo-ink/--evo-ink-2`，`--dsw-alias-link` → `--evo-accent`）；只映射实际观察到不一致的 token，**不整体覆写平台排版 token**（保持平台字号设置 `--dsh-content-font-size` 联动与亮/暗主题一致）；亮/暗主题都要在 `.evo-md` 内验证。
  - compact 的 4px 段落间距对长全文可能过挤：优先用容器布局/少量局部间距修复；若仍需改段落间距，只允许在 `.evo-md` 范围做最小、可回归的覆盖并截图评审，不改平台源码。
  - 代码块/表格/脚注/复制按钮使用平台组件自带渲染；不复制旧 `.evo-doc-*` 样式。
- **验收视口**：1440×900、1280×800、390×844（窄屏）；亮/暗；平台字号默认与放大档（例如 `--dsh-content-font-size` 16px）；长正文、长 diff、宽代码块、表格、列表/引用/脚注/公式（如有）。

### 4.5 交互/信息架构

- **全文**
  - 主正文分区标题仍为“正文”，提示语保留；标题右侧放紧凑分段控件 `原文 | 预览`（`role="group"`、`aria-label="显示方式"`、按钮 `aria-pressed`）；默认预览；切换不改变滚动位置/不重拉请求（数据已在 `data.body`）。
  - `VersionBody` 顶部/操作区同样放 `原文 | 预览`；关闭按钮保留；默认预览；切换只重渲染不重新请求。
  - 状态局部于组件（切换技能/版本/关闭时随组件重置）；不写全局 UI store；不让隐藏模式同时挂载两份 `MarkdownText`（条件渲染）。
- **差异**
  - 保留现有 `VersionDiff` 头部统计与“与上一版比较”；标题行右侧或统计行下方放 `原文 | 预览`；默认原文。
  - 预览模式：按 B 方案分别读取 `v` 与 `against` 的 `history.body`；显示两块有明确标识的文档：
    - 旧侧：`− 旧版 v{against}`（`against` 存在时）；
    - 新侧：`+ 新版 v{v}`；
    - `against===null`（首版/没有上一版）：只显示新版（`+ 新版 v{v}`），不显示旧侧；
    - 每侧 `truncated` 时显示“只显示前 {shown} / 共 {total} 字。”并说明分块渲染；
    - 若双侧 `display` 相同且 `diff.linesAdded/linesRemoved` 表明只改元数据：预览区显示“正文没有变化；元数据变更请看原文。”，不重复渲染两份相同文档；
    - 加载/失败状态：每侧单独 loading/失败 + 重试；在未就绪时不显示空文档；不因一侧失败而丢原文切换。
  - 预览模式明确标注“预览展示双方完整正文；逐行精确差异请看原文。”，避免把整篇对照误认为行级差异高亮。
  - 元数据/frontmatter：因为使用 `history.body.display`（`bodyViewOf` 调 `displayBody`），YAML 不会进入渲染；原文模式仍完整展示 frontmatter/元数据差异。
- **可访问性**：切换用真实 `button`、`aria-pressed`、组标签；渲染区域不设 `aria-live`（避免长文朗读）；原文 `<pre>` 保留；焦点在切换后不丢失；色块标记（旧/新）同时有 `−`/`+` 文本与标题，不只靠颜色。
- `omitHtml={true}`：技能正文里的 HTML 注释/标签不作为渲染内容显示（源码模式仍可见）；`textInteractionSource` 不开；`pathImages` 暂不接入（相对图片不加载，绝对 HTTP(S) 图片由平台策略处理，后续另行评估）；不启用 `streaming`。

### 4.6 i18n 与文案

在现有 8 语言合表（`i18n/catalog/target.ts` 的 `r(zh,en,ja,es,fr,de,ru,pt)` 或 `pages.ts`）新增语义 key，至少：

- `reader.modeLabel`：显示方式 / Reading mode
- `reader.source`：原文 / Source
- `reader.preview`：预览 / Preview（旧 UI 用“排版”，本设计用更直白的“预览”；如需复刻旧肌肉记忆可换回“排版”）
- `reader.diffPreviewNote`：预览展示双方完整正文；逐行精确差异请看原文。 / Preview shows both full bodies; switch to Source for line-by-line changes.
- `reader.oldVersion`：旧版 v{v} / Previous · v{v}
- `reader.newVersion`：新版 v{v} / Current · v{v}
- `reader.metadataOnly`：正文没有变化；元数据变更请看原文。 / The body is unchanged; see Source for metadata changes.
- `reader.truncated`：可复用现有 `只显示前 {shown} / 共 {total} 字。`
- `markdown.copy` / `markdown.copied` / `markdown.footnotes` / `markdown.code` / `markdown.wrap` / `markdown.unwrap`（平台 `MarkdownText` 必需；复用 0.69 旧翻译并补齐 8 语）

不新增业务 error code、不改 DTO；`markdown.*` 前缀与现有 copy 不冲突（设计阶段需 grep 确认）。

### 4.7 代码结构与触及面（预估）

- 新增（客户端，预计合计约 180–260 行）：
  - `packages/evolution/src/client/workbench/markdown.tsx` 或 `.../DocumentView.tsx`：`useMarkdownLabels(t)`（稳定引用）、`MarkdownBody`（文本 → `MarkdownText`，compact + omitHtml + `.evo-md` 容器）、`ReadingModeToggle`、`BodyReader`（原文/预览切换 + 截断提示）、错误边界/失败兜底（见下）；不包含业务 API 调用。
  - 新样式可放 `styles/extra.css.ts`（若冻结面已需变更）或新增 `styles/reading.css.ts` 并加入 `styles/index.ts` 的 `CSS`；优先用现有 token。
- 修改：
  - `SkillDetail.tsx`：`BodyAndSupport` 用 `BodyReader`；`VersionBody` 用 `BodyReader`；`VersionDiff` 增加 `原文|预览` 与 `PreviewDiff`（每侧 `useQuery(q.skillBody…)` + `BodyPreview`）。
  - `i18n/catalog/target.ts`（或 `pages.ts`）：8 语文案。
  - `package.json`：`dsh.client.inject` 增加 `@deepseek-ai/dsh-client-ui-primitives`。
  - `packages/evolution/tsconfig.json`：references 增加 `../../client/ui-primitives`（overlay）；如 flat `tsc` 需要，补类型解析/说明（不新增 npm 运行时依赖）。
  - `packages/scripts/verify-platform-contract.mjs`：`CLIENT_INJECT`、`ANCHORS`、按需 `PLATFORM_PACKAGES` 及契约测试/说明（G05 显式登记）。
  - `packages/scripts/freeze/ledgers.json`：按流程重基线（`SkillDetail.tsx`/i18n/extra 或新样式引用所在文件均可能命中）。
  - 不改：`shared/contract.ts`、`platform/routes.ts`、服务端/domain/rows/vault、locale 生成 JSON、`.github` 发布流程。
- 预算：client 约 7856/10000 行（G01，`verify-budget.mjs` 限 10000），新增约 200–300 行后仍有余量；单文件 ≤600、函数 ≤100；`SkillDetail.tsx` 191 行应只做接线，核心阅读逻辑放新文件。
- 降级/错误：
  - 平台 row 是 rc.4 staticLinked/immediate 且已登记 G05/`inject`；静态 import 缺失属于平台契约破坏，不静默吞掉。
  - 渲染异常（平台组件抛错）由 `MarkdownBody` 外层 ErrorBoundary 兜住，回退为当前 `<pre>` 源码并显示一行提示（不显示空白）；错误边界只包渲染内容，不吞数据加载/切换逻辑。
- 不实现（非目标）：自研解析器、WYSIWYG 编辑、源码编辑、diff 行级高亮渲染、相对图片资源路由、support 文件版本渲染（只处理 content/正文；support 版本行保持现状）、旧 0.69 panel 恢复。

## 5. 替代方案比较（A–E）

| 方案 | 覆盖 | 成本/风险 | 结论 |
|---|---|---|---|
| **A（原方案修订）**：hunk 块渲染 + frontmatter 剥离 | 差异仅渲染变更块 | 片段 Markdown 可能畸形；YAML/半截块难可靠识别；要新增解析/测试；无服务端改动 | 不推荐作为渲染差异；仅作为“只看变更附近”的备选 |
| **B（推荐）**：完整旧/新正文对照（复用 `history.body`）+ 全文预览/原文切换 | 全文与差异都有真实渲染；语义完整 | 预览显示整篇旧/新正文；多两次查询（有缓存）；需 loading/error/truncation 文案；无服务端改动 | **采用** |
| **C**：插件自研 Markdown 渲染器/新依赖 | 可完全控制样式 | 重复平台能力、安全面、体积/依赖、与平台代码块/公式/脚注/链接策略漂移；违反“复用平台接口” | 拒绝 |
| **D**：仅全文渲染，差异仍纯原文 | 只满足一半需求 | 用户明确要版本差异渲染；无法解释“差异界面加回来” | 不满足需求 |
| **E**：复用平台 `DetailDocument` | 全文 | 内层滚动/骨架/标题/边框与详情页冲突；差异仍需另做 | 仅参考其 labels/omitHtml，不采用 |

## 6. 实施阶段与门槛（评审通过后）

### Phase 1：平台契约与基础接线（先做，可单独合并）
1. `dsh.client.inject` 增列 `@deepseek-ai/dsh-client-ui-primitives`；overlay tsconfig 增引用；确认 overlay `tsc -b` 与 flat 测试不受影响。
2. G05 显式登记：`CLIENT_INJECT` + `ANCHORS`（`client/ui-primitives` 源码锚点）；检查 `PLATFORM_PACKAGES`/依赖校验；补契约测试；运行 G05 live anchors（rc.4）。
3. 先加 `markdown.*`/reader 8 语 copy 与纯 labels 构造 helper（不接 UI）；测试 labels 引用稳定/8 语齐全。
4. 门槛：client build 输出含 external `require('@deepseek-ai/dsh-client-ui-primitives')` 且不被打入；G01/G02/G03/G05/G06/G07 通过；不改变现有页面行为。

### Phase 2：阅读组件与 UI 接入
1. `DocumentView`/`MarkdownBody` + `ReadingModeToggle` + ErrorBoundary；`BodyReader` 接入主正文与 `VersionBody`（默认预览）。
2. `VersionDiff`：原文保持现状；预览用 `q.skillBody` 取 v/against 完整 `display`，两块对照 + loading/error/truncation/metadata-only；原文/预览切换默认原文。
3. 容器/字号/token bridge 样式；8 语文案补齐。
4. 门槛：定向单测 + 组件/宿主验收 + 截图评审（1440/1280/390、亮/暗、字号默认/放大）通过；无 console/runtime error；无布局溢出；源码模式行为不回归。

### Phase 3：全量验证与发布切片
1. 全量 `node --test`（0.76.0 为 610 tests 基准）、client build、G01–G08、G07 mutants 重签（如锚点受影响）、freeze ledger 更新（按 DCR/发布流程）；真实宿主（3080 或隔离 seeded home）验收全文/历史全文/差异预览/原文切换/长 diff/首版/frontmatter-only/截断。
2. 发布：本功能为用户可见 UI 增量 + 平台契约新增，按版本政策确定 patch/minor（候选 `0.77.0`；`v0.76.0` 已发布不可移动）；发布前完成独立复核与 fresh registry 验收后再升版/发版（是否本轮发布由维护者决定）。
3. 回滚：纯前端 + G05 契约/tsconfig 变更，无数据迁移；回滚代码提交并恢复冻结账本/契约基线即可，不影响既有历史数据。

## 7. 验收清单（实现后逐条判）

- [ ] 主正文默认预览、可切原文；旧版本 `VersionBody` 默认预览、可切原文；切换不重拉数据、不丢滚动/焦点；空正文正常。
- [ ] `truncated` 在预览与原文都显示，且不暗示截断内容完整。
- [ ] 差异默认原文（现有逐行 `+`/`−` 行为不变）；预览显示旧版/新版完整正文（B），首版无旧侧；双侧 loading/error/retry 独立；metadata-only 显示提示；预览有多余正文导致“整篇对照”的说明。
- [ ] frontmatter/YAML 不出现在渲染正文里（由 `displayBody` 保证）；原文模式仍可见 YAML diff。
- [ ] 字号/视觉：compact 基线 + `.evo-md` token bridge 在 1440/1280/390、亮/暗、平台字号放大下无溢出/遮挡/标题压过详情标题；代码块/表格/长链接/脚注/复制按钮正常；不复制旧 CSS。
- [ ] 8 语言所有新增 key 有翻译；`t()` 无 fallback key；labels 引用稳定（useMemo，按语言变化才变）；按钮 `aria-pressed`/组标签可达。
- [ ] 静态 import 从包根；`dsh.client.inject`、G05 `CLIENT_INJECT`/`ANCHORS`、tsconfig 已登记；没有 `__dshClientRequire` 隐藏 lookup；client bundle 不包含 Markdown 解析器；无新增运行时依赖。
- [ ] 无服务端/DTO/数据库改动；client 行数在 G01 内；函数/文件限额通过；G01–G08、全量测试、client build、freeze ledger 与真实宿主验收通过。
- [ ] 错误边界能在 Markdown 渲染抛错时显示原文 + 提示（单测可注入抛错渲染器或模拟）。

## 8. 未决/请评审重点

1. **差异用 B（整篇旧/新预览）还是 A（hunk 块）**：B 语义更正确、复用 `history.body`；A 更接近旧版且只看变更；请评审从语义/成本/UX 选一个，给出理由与最小修正。
2. **全文及差异用 `compact` 还是 `body`**：当前 paper UI 下 compact 更像原生，但 compact 的 4px 段落间距/tertiary 颜色是否适合长全文？是否允许 `.evo-md` 局部 token 覆盖？请用当前 UI token 与平台 CSS 给出结论。
3. **G05 `CLIENT_INJECT` 增列 `ui-primitives`**：是否属于必须的契约变更，是否有更优的既有平台接口避免新增？登记表/锚点/测试是否足够，是否需 DCR 文档？
4. **静态 import 的错误边界/降级**：平台 row 缺失时是否接受“契约破坏不降级”；是否需要进一步 fallback；测试策略在 flat 仓库与 overlay 间如何分工。
5. **范围**：是否只做 content/正文；support 文件版本/当前 support 内容不渲染是否有遗漏；历史版本窗口/DTO 与 `q.skillBody` 的缓存/失效是否需要注意（如 review/approve 后版本变化）。
6. **发布**：是否随本批发新版本、版本号与发布门禁；本阶段是否只实现不发布。

## 9. 变更记录

- v1（2026-12-23）：初稿；基于 0.76.0 源码、rc.4 平台接口与 0.69.1 旧行为；提交独立评审。
