# 技能正文与版本对照的 Markdown 阅读功能 — 设计方案

- 版本：**v2**（已按 Round 1 独立评审修订；v1 归档为 `SKILL-HISTORY-MARKDOWN-DESIGN.v1.md`）
- 日期：2026-12-23
- 基线：`evolution-1.0` @ `41a263c37`（功能代码等同 `v0.76.0` `c71bc274e`）；平台 `@deepseek-ai/dsh@0.3.0-rc.4`；当前插件 `@deepseek-ai/dsh-evolution@0.76.0`
- 评审记录：[REVIEW-ROUND-1.md](./REVIEW-ROUND-1.md)。**本轮只改设计与评审文档，不写实现代码；Round 2 通过后再实施。**
- 路径约定：源码相对本仓库；上游平台源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`（文中 `upstream-rc4/...`）。

## 1. 问题与目标

当前插件把技能正文、历史版本全文与版本差异都按 `<pre>` 源码显示（[SkillDetail.tsx:124](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L124)、[SkillDetail.tsx:174-190](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L174)）。用户要求：**在当前 1.0 插件架构、当前 paper workbench UI 与 rc.4 平台接口上，把“全文界面”和“版本差异界面”的 Markdown 渲染能力加回来**；保留可核对的纯文本视图，不自研解析器，不恢复已删除的 0.69 旧 panel。

### 1.1 历史事实与用户截图

- 最后一个带渲染的版本是 `v0.69.1`（`102f657f8`）：旧 `packages/evolution-ui/src/panels/history/client/document.ts` 的 `DiffBody` 默认“原文”、可切“排版”（逐 hunk 叠放旧/新块）；`PreviewBody` 全文默认用平台 `MarkdownText` 渲染、不可用退回 `<pre>`；旧 `markdown.ts` 通过 `platformUiModule()`/`__dshClientRequire` 取平台组件并处理 `React.memo` 对象。
- `67c9bfec6`（2026-12-15 22:19，`chore(1.0): scaffold three-package tree and kernel core (WIP)`）删除旧 `evolution-ui`；`v0.70.0` 起 1.0 客户端仅 `<pre>`；`v0.70.1`–`v0.73.0` 的 `views/skill-detail.ts` 无 markdown 引用；`v0.74.0` paper 重写为当前 `SkillDetail.tsx`，继承 `<pre>`。
- 用户截图显示“这是第一版，整篇都是新增 / 新增 449 行 / 删除 0 行”，该文案只存在于 `v0.69.1` 的 `diff.first`（当前 catalog 无此句）。它是 **0.69 界面参考**；当前 0.76 UI 的“与上一版比较”只在 `previous !== undefined` 时出现（[SkillDetail.tsx:132,140,144](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L132)），首版只有“查看这一版正文”。本设计不恢复首版 diff 入口（见非目标）。

### 1.2 非目标（明确不做/不在本轮）

- 不改服务端、路由、DTO、数据库、scope/读模型；不新增第三方 Markdown 解析/渲染依赖；不自研 Markdown 渲染器；不使用 `dangerouslySetInnerHTML`。
- 不恢复 `packages/evolution-ui` / `client-kit` / `platformUiModule` / `__dshClientRequire` 隐藏 lookup；不恢复旧 `.evo-doc-*` CSS。
- **差异预览不做“逐行差异高亮”或就地 hunk 片段渲染**（A/A′ 的片段/YAML/围栏半截问题在 Round 1 评审中被否决；本轮用整篇对照，见 §6.2）；后续若产品要求就地渲染，需另立设计（可考虑服务端 DTO 或保守的安全片段规则）。
- 首版“整篇新增”diff 入口（旧 `diff.first`）不恢复；首版由“查看这一版正文”的默认预览覆盖。
- 审批预览（`Approval.tsx:202`）、合并/合并建议正文（`Merge.tsx:175-205`）、support 文件版本（仅列表，`SkillDetail.tsx:168`）、WYSIWYG 编辑、相对图片/相对链接加载（`pathImages` 不接）、合并/审批页的渲染不在本轮范围。
- 不发布 0.77.0 作为本轮实现的前置条件；发布作为独立切片，见 §8 Phase 4。

## 2. 约束与基线（实测）

1. **平台边界**：`client` 只能导入 `@deepseek-ai/dsh-client-*` 的公开入口（`verify-structure.mjs` R02，[verify-structure.mjs:436-444](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/verify-structure.mjs#L436)）；当前 `build-client.mjs:100` 已 external `/^@deepseek-ai\//`；不得绕开 G05 契约表。
2. **G05 家族登记**：[verify-platform-contract.mjs:58](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/verify-platform-contract.mjs#L58) `CLIENT_INJECT` 当前 5 个包，`:303` 约束 `dsh.client.inject`，`:514,553-555` 约束 client 平台 import，`:69-76` `ANCHORS` 的 dir 是手写表。Round 1 确认：`ui-primitives` 是 rc.4 基线 external 且 `immediately:true`，所以这是**家族 G05 allowlist/DCR 更新**，不是上游平台契约变更；不改 `PLATFORM_PACKAGES`，不写入 dependencies。
3. **服务端行为事实（Round 1 实锤）**：
   - `bodyViewOf`（[routes.ts:123-128](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L123)）：先按 `API_LIMITS.maxTextGraphemes = 20_000`（[contract.ts:12](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L12)）截断 raw，再 `displayBodyText`。
   - `displayBodyText`（[frontmatter-locate.ts:50-54](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/frontmatter-locate.ts#L50)）：`found === null || found.body.trim() === ''` 时**返回原文**；因此 frontmatter-only、无合法围栏或未闭合截断的 `display` 可能是原始 YAML/片段。`client/models/merge.ts:3,56-57` 已在客户端用 `locateFrontmatterBlock`/`stripBom` 判别 `unclosedFrontmatter`，客户端可复用 `shared/frontmatter-locate.ts`。
   - `diffFacts`（[routes.ts:141-158](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L141)）：对 raw 全文做 common head/tail 裁剪，**只返回 0 或 1 个 hunk**（不是多 hunk）；行数是 raw 全文（含 frontmatter）行差。
   - `history.body`（`queryHistoryBody`，[routes.ts:260-270](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L260)）与 `skills.detail.body` 同源，返回 `BodyView`（`display/chars/shown/total/truncated`）；`HistoryDiffData` 为 `{v, against: number|null, linesAdded, linesRemoved, hunks, truncated}`（[contract.ts:71](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L71)）。
   - 当前 UI 的 `VersionDiff` 只在有上一版时挂载，`against` 恒为 number（[SkillDetail.tsx:132,140,144,174](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L132)）；`d.against` 可空仅为 DTO 防御。
4. **查询/缓存/状态**：`q.skillBody` key=`skill.body:<name>:<v>`、`tags:['skill']`（[queries.ts:13-16](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/core/queries.ts#L13)）；`query.ts` 有 retain/LRU/invalidate（READY 数据切换不重拉；`all-data` 失效/轮询）。`SkillDetail` 以 `key={selectedRow.name}` 重置（`Skills.tsx:86`），各版本子树独立；`openVersion` 在 undo 后仍指旧 v（旧内容不可变，显示正确，不自动跟随新版本，属既有行为）。
5. **当前 UI 字体/颜色**：基准 14px/1.55（`base.css.ts:3`）、辅助 12.5–13.5px、详情标题 20px（`extra.css.ts:40`）、分区标题 14px/650、代码块 12.5px/1.7（`extra.css.ts:50`）；`--evo-*` 亮/暗都有；`tests/client/design-contrast.test.ts` 要求正文/次级/强调 ≥4.5:1、禁止 `!important` 与 raw hex；`--evo-font-delta` 与平台字号设置同源。
6. **G01 实测（`verify-budget.mjs --typescript <overlay>/node_modules/typescript`，输出 `D:\dsh\_lab\upgrade-3080-20261223\budget-node2615.json`）**：client **7557/10000**（余 2443）；`ge80` 函数 **28/30**；`src.shared` 2649/2712（仅余 63，**不能往 shared 加代码**）；scripts files **29/30**（不新增脚本文件）；tests maxSpec 922/1000（新用例放新 spec 文件）；`src.maxFile` 598/600（`vault/vault.ts`，不碰）；当前声明 610 tests。
7. **冻结面**：`packages/scripts/freeze/ledgers.json` 的 `ui-i18n` 含全部 122 个 client/ui 文件（含 `SkillDetail.tsx`、`i18n/catalog/target.ts`、`i18n/catalog/pages.ts`、`styles/extra.css.ts`、`styles/index.ts` 等）；`allowedPaths` 为空。不手改 ledger；UI/i18n/样式改动在 Phase 2 走 DCR/`prepare-release` 重基线 + 独立复核。
8. **i18n**：`CATALOG = {...errorsRows, ...targetRows, ...pagesRows, ...overrideRows}`（`i18n/index.ts`）；`pagesRows` 覆盖同名 `targetRows`；旧 0.69 的 `markdown.copy/copied/footnotes/code/wrap/unwrap` 已有 8 语；新增 `reader.*` 语义 key 放 `target.ts`（当前 catalog grep 无冲突；需显式纯测试断言 8 语非空/占位符一致）。
9. **测试栈**：flat 根 `node_modules` 无 React/jsdom；`tests/client/*` 为纯模型/字符串测试；家族测试为 `node --test` `.test.ts`；overlay vitest 与家族不同轨。`verify-budget.mjs` 的 `TEST_META_RE` 禁止测试文件出现 gate/scripts 关键词。本轮不新增 jsdom/testing-library，不写会触 `TEST_META` 的测试；G05/G02 断言通过门禁脚本与 `--platform` 实跑覆盖。

## 3. 上游接口与接入方式（v2 修订）

### 3.1 导入必须是 `/client` 公共子路径

- rc.4 `@deepseek-ai/dsh-client-ui-primitives` 的包根 `"."` 映射到 Host stub（`upstream-rc4/packages/client/ui-primitives/src/index.js`，`tsconfig.base.json:357`），真正导出组件的是 `./client`（`tsconfig.base.json:358`、`ui-primitives/package.json` exports `./client` → `lib/types/client/index.d.ts`）；`upstream-rc4/packages/client/AGENTS.md` 要求仓库内从 `/client` 导入。Round 1 实测包根 import 在 overlay `tsc` 下报 TS7016；`/client` 正确解析到 `src/client/index.ts`。
- 因此：值 import 与 type import 统一写
  `import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'`。
- `build-client.mjs:100` 的 `/^@deepseek-ai\//` 已覆盖 `/client`；运行期 loader 的 `require('…/client')` 由 `resolveModuleId`/`stripClientSuffix` 归一到包 id（`upstream-rc4/packages/client/modules/src/client/system.ts:240-243`）；`PLATFORM_MODULES`（`upstream-rc4/packages/client/web/src/platform.ts:13-20`）含 ui-primitives，且该 row `immediately:true`。若某个 Web 组合缺 row，静态 import 会让整个 evolution client row 加载失败（不是局部降级）——这是显式契约的已知失败面，写入 §10 风险，Phase 1 用真实宿主验收。
- 不使用 `__dshClientRequire` 运行时 lookup，也不在插件 tsconfig 里覆盖平台 `paths`（会整体替换 758 条上游映射且触发 TS6059）。

### 3.2 家族 G05/G02/tsconfig 修改清单

1. `packages/evolution/package.json`：`dsh.client.inject` 增列裸包名 `@deepseek-ai/dsh-client-ui-primitives`（不写 `/client`、不写进 dependencies/peerDependencies）。
2. `packages/scripts/verify-platform-contract.mjs`：
   - `CLIENT_INJECT` 增列 `@deepseek-ai/dsh-client-ui-primitives`；`PLATFORM_PACKAGES` 不改；
   - `ANCHORS` 的 dir 映射补 `@deepseek-ai/dsh-client-ui-primitives: 'client/ui-primitives'`，并加入源码标记：`src/client/index.ts` 的 `MarkdownText`、`src/client/markdown/render.tsx` 的 `export interface MarkdownLabels`（`MarkdownText` 定义见 `MarkdownText.tsx:189`）；
   - `checkClient`（`:505-519`）与 `checkStatic`（`:547-560`）对 import specifier 先剥离 `/client` 再比对 `CLIENT_INJECT`；**manifest inject 校验（`:295-305`）保持裸包名精确匹配**；
   - 更新脚本注释/文档里“5 client inject packages / live anchors”的数量与证据；`--platform` 对 `upstream-rc4` 实跑（新增锚点不能只入册不验）。
3. `packages/scripts/verify-structure.mjs`：R02 client 平台 import 允许**已登记 client 包的公共 `/client` 入口**（精确 `${pkg}/client`；其他深路径仍 `PLATFORM_DEEP_IMPORT`；`ui-primitives` 先按 2 登记）；不放开 `/src`、`/lib` 等。`verify-mutations`/G07 锚点是否受触及由 Phase 3 实跑判定。
4. `packages/evolution/tsconfig.json`：references 增加 `{ "path": "../../client/ui-primitives" }`（overlay 路径）；不新增 npm 依赖。
5. 核验消费方：`prepare-release.mjs:191`、`verify-release-artifacts.mjs:140-144` 会消费 `inject`；G06 parity、G07 anchors、G05 `--platform`、fresh `--dump-config`/boot 在 Phase 3 实跑并记录。

## 4. 方案空间与最终选择

| 方案 | 做法 | 结论（v2） |
|---|---|---|
| **A：逐 hunk 片段渲染** | 对 `diff.hunks[0].oldText/newText` 直接 `MarkdownText`；旧/新块叠放 | **拒绝**。Round 1 纠正：diff 只产 0/1 个 common head/tail 裁剪片段（不是多 hunk）；片段常从围栏/表格/列表中间截断，YAML-only 时就是 YAML；无法可靠根治，除非加服务端上下文/DTO 或保守 A′ 判定 |
| **A′：安全片段（仅自足块渲染）** | 用完整 `display` 定位 hunk，验证非片段/非围栏内/非 YAML，否则原文片段 | **不在本轮**。更接近旧“差异附近”语义，但判定复杂、当前单段裁剪收益有限、误判风险仍高；作为未来可选增强，需单独设计与夹具 |
| **B：整篇旧/新正文对照（采用）** | 原文保持现有 hunk 行级 diff；`整篇对照` 用现有 `history.body` 取 `v` 与 `against` 的完整 `display`，上下堆叠渲染；首版无旧侧；分类处理截断/相同/无正文 | **采用，并诚实命名“整篇对照”**（不标改了哪几行；不称逐行差异渲染）。语义完整、无 YAML/半截片段问题、零服务端改动、复用 `q.skillBody` 缓存；代价是整篇较长、首屏最多两次请求、长技能内联占高度（仅上下堆叠，不做并列） |
| **B′：只渲染新版全文 + 旧版入口** | 预览只取 `v` 的 `history.body`；旧版看“查看这一版正文” | 备选回退：若真机截图证明整篇对照把版本列表埋没得不可用，再退到 B′（一次请求、无双侧状态）；本轮先按 B 做，截图评审有明确回退标准 |
| **C：服务端补规范化字段** | `history.diff` 返回去 frontmatter 的旧/新正文、各类截断标志、metadata 标志 | 最诚实但违反“不改服务端/DTO/数据”硬约束；若 B 的真实数据误判/截断问题频繁，再作为后续 DCR 提出；本轮不做 |
| **D：只做全文，差异保持原文** | 最小 | 不满足用户明确要求“版本差异界面也渲染”；且本设计已验证 B 可行，不做半交付 |
| **E：复用 `DetailDocument`** | 平台现成文档组件 | 拒绝：内滚 `max-height: min(560px,60vh)`、骨架/边框/单文档，不适合整页详情与双版本对照（`DetailDocument.module.css:11-12`） |
| **F：自研渲染器/新依赖** | — | 拒绝：重复平台能力、安全面/体积/漂移；平台已有 GFM/KaTeX/代码块/脚注能力 |
| **G：运行时 `__dshClientRequire`/本地 `.d.ts` shim** | — | 拒绝：隐藏未登记依赖/绕过 G05；手写类型漂移；不恢复 0.69 旧接缝 |

## 5. 全文阅读设计（主正文 + 历史全文）

- **默认预览**（复刻旧 `PreviewBody` 行为）；同区域放 `原文 | 预览` 分段切换（`reader.source` / `reader.preview`），原文继续用现有 `<pre className="evo-codeblock">`，保持“精确显示 + 截断提示”的现有行为。
- 主正文（`BodyAndSupport` 的 `data.body`）与 `VersionBody`（`data` 来自 `q.skillBody`）共用 `BodyReader`；`mode` 局部状态、默认 `'preview'`；组件随技能 `key={selectedRow.name}`/版本行子树/关闭重置；条件渲染，不同时挂两份 `MarkdownText`。
- **数据分类**（纯函数，见 §7）：
  - `display.trim() === ''` → `empty`：显示 `reader.noBody`（“这一版没有可显示的正文；请查看原文。”），不渲染空块；保留/提供原文切换？`display` 空则原文也空，显示提示即可，不显示切换。
  - `frontmatter-only`（`locateFrontmatterBlock(display)` 存在且 `found.body.trim() === ''`）→ 显示 `reader.noRenderBody`（“这一版没有可渲染的正文；请查看原文。”）；**绝不把 YAML 送进 `MarkdownText`**。
  - `unclosed-frontmatter`（`truncated && locateFrontmatterBlock(display) === null && stripBom(display).trimStart().startsWith('---')`）→ 显示 `reader.noRenderBody`（可附加“开头信息未完整读到”）；**不渲染疑似 YAML/截断开头**。
  - `render` → 用平台 `MarkdownText` 渲染。
  - 边界说明：若正文本身以 `---` 开头且构成完整围栏块，可能保守落入 `frontmatter-only`（不出错误内容，原文可核对）；这是有意的保守取舍，测试记录。
- 截断：`body.truncated` 时在文档**上方**显示 `reader.truncatedWarn`：“只显示前 {shown} / 共 {total} 字；末尾可能不完整，请以原文为准。”；原文模式仍显示现有“只显示前 {shown} / 共 {total} 字。”。不能把预览称为完整全文。
- `MarkdownText` 参数：`text=display`、`labels`（`useMemo` 按 `t` 稳定）、`variant="body"`、`streaming={false}`、`omitHtml={false}`（平台不执行 HTML，仅按字面显示；避免 `omitHtml=true` 静默吞掉 `<details>/<summary>/<br>`/注释内容）、`textInteractionSource={false}`、不传 `pathImages`/`fileMentions`。
- `ErrorBoundary`：复用现有 `client/ui/primitives/ErrorBoundary.tsx`；`MarkdownDocument` 用 `key={text + '|' + language}`（按正文/版本键）重置；fallback 直接渲染 `<pre className="evo-codeblock">{text}</pre>` + `reader.renderFallback`（“预览渲染失败，已显示原文。”）；不提供无意义的重试承诺。只兜渲染期同步异常，不兜数据加载失败或静态 import 失败。
- 原文语义：主正文/`VersionBody` 的“原文”是当前已有的 `display` 纯文本视图（通常已去 frontmatter、20k 截断；frontmatter-only 时即 YAML），不是 raw `SKILL.md` 全量；开头技能信息的变更只在“版本差异的原文模式”可见。文案/文档不写“完整 SKILL.md 原文可核对”。

## 6. 版本差异设计（整篇对照）

- 现有 `VersionDiff` 的原文视图（hunk 逐行 `+`/`−`、`第 {n} 处差异`、统计、`差异较长，只显示前一部分`、`这两个版本的正文没有差异。`）**保持不变**；默认 `原文`。
- 同区域加分段切换，文案 **`原文 | 整篇对照`**（`reader.source` / `reader.compare`；不叫“预览/渲染”，因为它不是逐行差异渲染）。整篇对照说明（置于文档上方）：`reader.wholeCompareNote` = “整篇对照把两版正文排在这里，不标出改了哪几行；超过 2 万字只显示前面部分；逐行精确差异请看原文。”。
- `VersionDiff` 的 `against` 仍为 number；整篇对照旧侧用 `d.against !== null` 防御（当前 UI 不会为 null），新侧为 `v`。**不做首版 diff 入口**（`previous === undefined` 时没有比较按钮；首版由 `VersionBody` 预览覆盖）。
- 查询结构（遵守 Hooks 规则）：
  - `d.hunks.length === 0`：沿用现有“这两个版本的正文没有差异。”；不挂载 `PreviewDiff`（不发额外请求）。
  - 否则条件挂载 `PreviewDiff`；其内部再按 `d.against !== null` 挂载 `PreviewPair`（两侧）或 `PreviewSide`（仅新版），**每个 `PreviewSide` 在自己的组件内无条件调用 `useQuery(q.skillBody, { name, v })`**；不能在同一组件内条件调用 hook，也不能用 `v: against ?? 0` 发无效请求。
  - 每侧状态：`data===undefined && loading` → 小型 `LoadingBlock`；`data===undefined && failed` → `FailureBlock` + `retry`；只有 data 才渲染。原文切换/关闭始终可用，不因一侧失败丢失原文入口。
  - 已知限制：`refreshFailure`（已有数据后刷新失败）沿用当前应用行为不新增提示；永久 `content-missing`（delete/external 版本）可能显示“稍后重试”式错误，作为低优先后续项记录；不阻塞本设计。
- 两侧数据取到后的分类（纯函数 `classifyPreviewPair(oldBody, newBody, hasDiff)`）：
  | 条件 | 结果 | 呈现 |
  |---|---|---|
  | `!hasDiff`（`hunks.length===0`） | `no-diff` | 现有“这两个版本的正文没有差异。” |
  | 双侧 `!truncated` 且 `display` 相同、`hasDiff` | `same-static` | **不重复渲染两份**；显示 `reader.previewSame`：“两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行精确差异请看原文。” |
  | 至少一侧 `truncated` 且 `display` 相同 | `same-truncated` | 不重复渲染两份；显示 `reader.previewTruncatedSame`：“两版都只预览到前 2 万字，后文可能有差异；逐行精确差异请看原文。”并在下方渲染**新版一侧**的预览（带截断提示）或不渲染均可；v2 选择显示提示 + 新版预览，避免用户看不到正文 |
  | 其他（display 不同） | `compare` | 上下堆叠：先旧侧、后新侧；各自先做 `classifyDisplayBody`，非 `render` 时显示对应提示；`truncated` 侧在上方显示截断警告 + 预览 |
- 侧标题/标签：`上一版 v{against}`（`reader.previousVersion`）与 `这一版 v{v}`（`reader.thisVersion`）；**不用“旧版/新版”**（避免与“当前”徽标冲突），**不用 `−/+` 大标记**（整篇对照不是整篇删除/新增）；颜色只作次要区分且同时有文字；仅上下堆叠，不做并列/响应式双栏。
- 整体对照是“两版正文整篇排在这里”，不承诺标出改动位置；对“120 行只改 1 行”的场景，原文默认仍是第一入口，说明文案明确引向原文。若用户评审坚持“必须在差异附近渲染”，则转入 A′ 或服务端 DTO 单独设计（非目标，见 §1.2）。

## 7. 纯逻辑、i18n 与文案

### 7.1 纯函数（无 React/无平台 import，平铺仓库可直接 `node --test`）

新建 `packages/evolution/src/client/workbench/reading-model.ts`（或 `client/ui/markdown/reading.ts`；只允许 import `shared/frontmatter-locate.ts`，不得 import 平台包）：

- `classifyDisplayBody(display: string, truncated: boolean): 'render' | 'empty' | 'frontmatter-only' | 'unclosed-frontmatter'`（按 §5 规则；用 `stripBom`/`locateFrontmatterBlock`）。
- `classifyPreviewPair(oldBody: BodyView, newBody: BodyView, hasDiff: boolean): 'no-diff' | 'same-static' | 'same-truncated' | 'compare'`（按 §6 表；仅 `display` 相等且 `hasDiff` 时才进 same 分支；截断守卫优先）。
- `buildMarkdownLabels(t: (key: string) => string): MarkdownLabels`：返回 `{ code: { copyLabel, copiedLabel, toolbarLabels: { codeLabel, wrapLabel, unwrapLabel } }, footnotes }`（当前 rc.4 `toolbarLabels` 可选，但按完整形状传递，与旧 0.69 一致；`t` 用语义 key）。
- 默认模式常量：`DEFAULT_BODY_MODE='preview'`、`DEFAULT_DIFF_MODE='source'`（可供测试断言）。

### 7.2 i18n keys（全部 8 语，放 `i18n/catalog/target.ts` 的 `r(zh,en,ja,es,fr,de,ru,pt)`）

语义 key（当前 catalog 已 grep 无同名冲突；不要与 `pagesRows` 重名）：

| key | 中文（zh） |
|---|---|
| `reader.modeLabel` | 显示方式 |
| `reader.source` | 原文 |
| `reader.preview` | 预览 |
| `reader.compare` | 整篇对照 |
| `reader.previousVersion` | 上一版 v{against} |
| `reader.thisVersion` | 这一版 v{v} |
| `reader.wholeCompareNote` | 整篇对照把两版正文排在这里，不标出改了哪几行；超过 2 万字只显示前面部分；逐行精确差异请看原文。 |
| `reader.previewSame` | 两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行精确差异请看原文。 |
| `reader.previewTruncatedSame` | 两版都只预览到前 2 万字，后文可能有差异；逐行精确差异请看原文。 |
| `reader.truncatedWarn` | 只显示前 {shown} / 共 {total} 字；末尾可能不完整，请以原文为准。 |
| `reader.noBody` | 这一版没有可显示的正文；请查看原文。 |
| `reader.noRenderBody` | 这一版没有可渲染的正文；请查看原文。 |
| `reader.renderFallback` | 预览渲染失败，已显示原文。 |
| `markdown.copy` / `markdown.copied` / `markdown.footnotes` / `markdown.code` / `markdown.wrap` / `markdown.unwrap` | 复制 / 已复制 / 脚注 / 代码 / 自动换行 / 取消换行（沿用 0.69 已有 8 语翻译并核对，不重新造词） |

- 不使用“渲染”“元数据”“完整正文”“旧版/新版”“排版”等易误解/术语化文案；整篇对照是中性白话；`reader.*` 与 `markdown.*` 均需 8 语非空、占位符 `{shown}/{total}/{against}/{v}` 一致。
- `useMarkdownLabels`/`buildMarkdownLabels` 以 `t`（`useT()` 按 lang memo）为依赖 `useMemo`，保证 `MarkdownLabels` 引用稳定（平台 `MarkdownText` memo 依赖 labels 身份）。

## 8. 视觉/字号/可访问性/安全

### 8.1 为什么是 `body`，不是 `compact`

- 平台 README 明示：默认 `variant="body"`；`compact` 用于 **secondary content**（13px/20px、各标题同字号 600、段距 4px、文字/链接/代码保持 tertiary 单色、代码 `color: inherit !important` 清空 Shiki）。`ui-primitives` 自身用户是思考过程等次级内容。
- 当前 paper workbench 基准 14px/1.55、正文主色 `--evo-ink #1b211b`、描述 14px/1.75；平台 `body` 是 14px/24px、主色文字、真实 h1/h2 层级、链接 `--dsw-alias-link`、Shiki 代码着色，更符合“可读的技能文档”而非灰色次级文本；`compact` 在亮色纸面约 3.7:1，低于 4.5:1 与本仓库对比度守卫，且抹平标题层级。
- 因此 v2 **采用 `body`**；v1 的 `compact` + token bridge 全部撤销（含暗色 `--evo-ink*` 来自 `--dsw-alias-*` 导致反向桥接成环的问题）。

### 8.2 容器与最小校准

- `.evo-md`：`min-width: 0; overflow-wrap: anywhere;` + 可读宽度（如 `max-width: min(100%, 72ch)`，由截图定）；不重写平台 `.markdown` 颜色/token；不映射 `--dsw-alias-*`，不复制平台 CSS；样式加入现有冻结的 `styles/extra.css.ts`（不新建会漏 `design-contrast` 检查的 CSS 模块；不用 `!important`、raw hex、host root）。
- 初始用平台 `body` 原生排版渲染，真机截图后决定是否加**少量作用域覆盖**（建议上限 ≤10 条声明）：仅在 `.evo-skill-detail .evo-md` 下调整标题字号/行高/上下边距（如 h1 压到约 18px、h2 约 16px、h3 约 14.5px；并收紧 32/16px 标题边距与 16px 段距）以匹配当前 20px 详情标题/14px 分区标题/紧凑纸面节奏；**只动字号/间距，不动颜色/代码 token**；不使用未文档化的 `data-markdown-variant`。若平台 11px 代码字号在纸面偏小，仅在截图确认后加一条作用域代码字号规则并记录。
- 视觉验收必须覆盖：1440×900、1280×800、390×844；亮/暗（`body[data-ds-dark-theme]`）；平台字号默认与放大（≥16px 或等效）；长正文（含 `#/##`、代码块、表格、引用、脚注、长链接、HTML）；宽表格/长代码横向滚动不撑破详情栏；切换控件不溢出；不宣称“与原生完全一致”，结论以截图对照为准。
- 亮/暗对比度：`body` 使用平台主色；在真实宿主上检查平台正文/链接/代码在纸面背景下的可读性（截图 + 必要时计算对比度）；若平台主色在亮纸面/暗纸面低于 4.5:1，再讨论是否做整套 semantic token 映射（不做半套映射；不默认改平台主题）。

### 8.3 可访问性/安全

- 切换控件：真实 `<button type="button">`，`role="group"` + `aria-label={t('reader.modeLabel')}`，按钮 `aria-pressed`；默认焦点顺序自然；不因切换丢焦点；窄屏可换行。
- 渲染区域不设 `aria-live`；`<pre>` 原文保留；截断/失败/无正文提示用 `role="status"`/`role="alert"`（失败用 alert）；侧标题是真实结构标题/带文本标签，不靠颜色单通道。
- `MarkdownText` 不执行 HTML/不安全协议；`omitHtml={false}`（字面显示原始 HTML，不静默吞内容）；绝对 http(s) 图片按平台策略加载（隐私/外链风险记录）；相对链接/图片保持文本/alt（文档说明）；两篇文档同时有脚注时平台固定 `id="footnote-label"` 可能重复（已知限制，记录并实测是否影响跳转）；不使用 `dangerouslySetInnerHTML`。

## 9. 代码结构与触及面（预估）

- 新增客户端文件（全部 `client/` 内，函数尽量 <80 行，避免占用 `ge80` 仅余 2 个名额）：
  - `client/workbench/pages/reading.ts` 或 `client/ui/markdown/reading.ts`：纯分类 + `buildMarkdownLabels` + 默认模式常量（无 React/平台 import，可 flat 测）。
  - `client/ui/markdown/MarkdownDocument.tsx`：唯一 import 平台 `MarkdownText`/`MarkdownLabels` 的文件；含 `ErrorBoundary` 包装、fallback 源码、`key` 重置；无业务/查询依赖。
  - `client/ui/markdown/ReadingToggle.tsx`：分段按钮组（props 小、无状态）。
  - `client/workbench/pages/SkillDetailReading.tsx`：`BodyReader`（原文/预览 + 截断/分类提示）、`PreviewDiff`（查询编排/分类/说明）、`PreviewPair`/`PreviewSide`（每侧 `useQuery` + loading/failure/render）；拆小函数保持 <80 行。
- 修改：
  - `SkillDetail.tsx`：`BodyAndSupport` 用 `BodyReader`；`VersionBody` 用 `BodyReader`；`VersionDiff` 接入 `ReadingToggle` + `PreviewDiff`（原文分支保留原 `<pre>`/hunk 逻辑）；总行数仍远 <600。
  - `i18n/catalog/target.ts`：8 语新 key；`styles/extra.css.ts`：`.evo-md`/toggle/侧块/截断提示样式（用 `--evo-*` token；无 raw hex/!important）。
  - `package.json`（inject）；`tsconfig.json`（reference）；`verify-platform-contract.mjs`（G05）；`verify-structure.mjs`（G02）；按流程更新 `freeze/ledgers.json`（不手改）与相关发布证据/文档（`docs/features.md`、`packages/evolution/README.md` 等实际文件在 Phase 3 核对）。
- 不改：`shared/contract.ts`、`routes.ts`、服务端/domain/rows/vault、locale 生成 JSON；不新增 `shared/` 文件（预算仅余 63）；不新增 `packages/scripts/` 文件（29/30）；不新增 npm 依赖；不修改 `ErrorBoundary.tsx`/`tokens.css.ts`/`styles/index.ts`（复用，不新建样式模块）。
- 不恢复：`__dshClientRequire`、`platformUiModule`、旧 `evolution-ui`、`DetailDocument`。

## 10. 阶段、门槛与测试

### Phase 1：平台接线与类型（可独立合并，不碰冻结 UI）
1. `package.json` inject；`tsconfig.json` reference；overlay `tsc -b` 实测 `/client` 类型通过（验证 Round 1 TS7016 已消除）。
2. G02 R02 放行已登记 client 包的公共 `/client` 子路径；G05 `CLIENT_INJECT`/`ANCHORS` dir+标记/import 归一化；更新注释/证据；`--platform` 对 `upstream-rc4` 实跑；跑 G02/G05/G01；不动 `PLATFORM_PACKAGES`、不加 dependencies。
3. client build；检查产物 `lib/client.js` 含 external `require("@deepseek-ai/dsh-client-ui-primitives/client")` 且未打包 Markdown/KaTeX/Shiki；真实 rc.4 宿主 boot 正常（inject 增列、HMR/无重复注册）；G06/G07/freeze check 保持绿。
4. 门槛：G01/G02/G03/G05/G06/G07 通过；现有页面零行为变化；无冻结 UI 改动。

### Phase 2：阅读模型、组件与 UI（冻结面，按 DCR/发布流程）
1. 先落纯逻辑 `reading.ts` + flat `node --test` 新 spec（`tests/client/reading.test.ts`，避开 `TEST_META_RE` 关键词；覆盖分类矩阵、labels 形状、8 语非空/占位符、默认模式）；G01 预算复查（client <10000；ge80 不超 30；新 spec <1000；不新增 scripts/shared）。
2. 实现 `MarkdownDocument`/`ReadingToggle`/`SkillDetailReading`；接入主正文、`VersionBody`、`VersionDiff` 整篇对照；i18n 8 语；`.evo-md` 初始样式。
3. 本地 client build + 隔离 rc.4 宿主 CDP 截图验收（1440/1280/390、亮/暗、字号放大、长文/代码块/表格/脚注/HTML/frontmatter-only/空正文/超 2 万字截断/仅元数据与换行差异/多版本）；对照 `body` 原样 vs（若需要）少量作用域校准；记录截图与结论；按截图决定是否加 §8.2 覆盖规则。
4. 门槛：分类矩阵与文案按验收清单全部通过；截图无溢出/遮挡/对比度问题；无 console/runtime error；原文模式行为不回归；组件函数 <80 行；client 预算通过。

### Phase 3：全量验证与文档
1. `node --test` 全量（0.76.0 基线 610 tests + 新 spec）、client build、G01–G08、G05 `--platform`、G07 anchors（若改动触及则按流程重签）、freeze/DCR（`prepare-release` 重基线，不手改）；`verify-release-artifacts`/`prepare-release` 若被 inject 消费，实跑或由发布阶段验证。
2. 隔离 seeded home 真实 rc.4 + Chrome 全链路验收（不打断用户 3080 并行会话）；若用户要求发布，发布后按 fresh registry + 新装 profile + 3080 升级验收；记录 API/UI/控制台/网络证据。
3. 文档刷最新：`docs/features.md`、`packages/evolution/README.md` 等记录阅读行为、2 万字/截断说明、非目标（审批/合并/support/首版 diff/相对图片链接）、已知限制；更新设计/评审记录（已在本轮）。

### Phase 4：发布 0.77.0（可选、独立决策）
若决定发布（新用户可见能力 + 平台依赖面，候选 `0.77.0`，不是补丁）：
- `RELEASE_VERSION`/`FAMILY_VERSION`/`contract.test.ts`、manifest/engines、G05 注释/anchors/证据、`platform-line` 相关、freeze 重新基线；
- **G04 到期锁**：`packages/scripts/expiry-registry.json` 的 `targetVersion=0.76.0`，`migrate-v1-e2.expires=0.77.0`；`verify-expiry.mjs:131` 对 `expires <= current` 报红；发布 0.77.0 必须同轮续到 0.78.0（或按 DCR 退役），并更新 `targetVersion`；
- CI 发布 + fresh registry 新装 + 真实宿主 + 3080 升级；发布前独立复核。若本轮只实施不发布，则**不动**版本锁/expiry/发布证据，避免半发布状态。

## 11. 验收清单（实现后逐条判）

- [ ] 主正文与 `VersionBody` 默认 `body` 预览；`原文 | 预览` 切换可达、`aria-pressed` 正确、不重拉数据、切换/关闭/换技能后状态重置、不丢焦点。
- [ ] `display` 为空 / frontmatter-only / 截断未闭合时**不调用 `MarkdownText`** 渲染 YAML/片段，显示对应白话提示；正常正文渲染；`omitHtml=false` 下 HTML 按字面显示不吞内容；原文模式可见原始文本。
- [ ] 截断提示置于文档上方且说明末尾可能不完整；原文模式现有提示不变。
- [ ] `VersionDiff` 原文默认与现有行为完全一致（统计、逐行 `+`/`−`、`这两个版本的正文没有差异。`、`差异较长，只显示前一部分。`）；`原文 | 整篇对照` 切换正常。
- [ ] 整篇对照：`hunks.length===0` 不额外请求、显示无差异；`compare` 上下堆叠 `上一版 v{against}` / `这一版 v{v}`，无 `−/+` 大标记；`same-static` 不重复渲染并显示 `reader.previewSame`；`same-truncated` 显示 `reader.previewTruncatedSame`；单侧截断在对应文档上方提示；任一侧 loading/failure 独立且有 retry，原文仍可用；无空侧/无效 `v:0` 请求。
- [ ] 不超过 2 万字且无 frontmatter-only 的普通正文，预览内容与 `display` 一致；>2 万字的截断/元数据提示不误报“未变”；>2 万字且后文变化时显示 `same-truncated` 提示而非 `same-static`。
- [ ] 视觉：1440/1280/390、亮/暗、字号放大下无溢出/遮挡；标题不与 20px 详情标题冲突（必要时有记录的少量作用域校准）；代码块/表格/引用/脚注/复制按钮正常；长链接/宽表横向滚动不撑破；`.evo-md` 只用 token；不复制平台 CSS/不依赖 `data-markdown-variant`。
- [ ] 8 语所有新 key 非空、占位符一致；`MarkdownLabels` 形状符合 rc.4（含可选 toolbarLabels）；labels 引用按语言稳定（useMemo）；无 `t()` raw key。
- [ ] 导入 `/client`、`package.json` inject 裸包名、G05 `CLIENT_INJECT`/`ANCHORS` dir+标记、G02 `/client` 白名单、tsconfig reference 全部生效；无 `__dshClientRequire`；client bundle external 正确且不打包 Markdown/KaTeX/Shiki；无新增依赖。
- [ ] G01 预算通过（client <10000、ge80 ≤30、scripts files 不超、shared 不增、新 spec <1000、函数 <80/≤100）；纯测试在 flat `node --test` 通过且无 `TEST_META` 命中；设计对比度测试通过。
- [ ] 隔离 seeded home 真实 rc.4 + Chrome CDP 验收（含 frontmatter-only、空正文、截断、HTML、仅元数据/换行、多版本、审批/合并入口非目标截图说明），保存截图/控制台/网络/请求数证据；无 console/runtime error；G01–G08、G05 `--platform`、client build、冻结/DCR 全部通过；文档更新。
- [ ] 若发布 0.77.0：G04 expiry、版本锁、G05 证据、freeze、CI、fresh registry、3080 升级全部完成；若未发布：明确记录未发布及 3080 仍运行 0.76.0。

## 12. 已知限制/风险（不声称已验证）

- 平台静态 import 缺 row 时整插件 client row 无法加载（非局部降级）；需真实 rc.4 宿主和未来 rc 升级的 G05 锚点守护。
- `body` 原生 h1 21px/32px 边距可能压过 20px 详情标题；以截图决定最小校准；不宣称“原生一致”。平台代码 11px、暗色/平台主色对纸面 token 的观感需实测。
- 整篇对照不是逐行差异渲染；长技能展开会占用较多垂直空间（仅上下堆叠，B′ 为截图评审后的回退）。不提供首版 diff 入口。
- `classifyDisplayBody` 对“正文本身以 `---` 开头且形成完整块”的极罕见情况保守判为不可渲染（原文可看）；`same-static` 覆盖“差异可能在开头技能信息、换行或空行”，不宣称精确归因元数据（精确归因需改 DTO，已拒绝）。
- `refreshFailure` 无新增提示；永久 `content-missing` 的失败文案可能仍是“稍后重试”；重复脚注 `id`、绝对外链图片加载、相对链接/图片不可点、`omitHtml=false` 的字面 HTML 观感是已知限制/待验收观察；审批/合并/support 版本不在本轮。
- 未验证：真实视觉效果、`/client` 运行时装载、G05 `--platform`、G06 parity、G07 anchors、`prepare-release`/`verify-release-artifacts` 对 inject 的消费、真实 >2 万字/空正文/非法 frontmatter 历史数据；实施 Phase 1–3 逐项实跑并记录。
- 发布窗口/版本锁/G04 expiry 见 Phase 4；本轮不自动发布。

## 13. 变更记录

- **v1**（2026-12-23）：初稿；平台 `MarkdownText` + B 差异对照 + `compact`/token bridge + 静态包根 import。归档于 `SKILL-HISTORY-MARKDOWN-DESIGN.v1.md`。
- **v2**（2026-12-23，按 Round 1 三评审修订）：
  1. 导入统一 `@deepseek-ai/dsh-client-ui-primitives/client`；补 G02 公共 `/client` 白名单、G05 import 归一化/ANCHORS dir 与源码标记、tsconfig reference；澄清是家族 G05 登记/DCR，不改 `PLATFORM_PACKAGES`/不加依赖。
  2. 撤销 `compact` 与 token bridge；改 `body` 原生 + `.evo-md` 容器 + 截图驱动的少量作用域字号/间距校准（不动颜色/代码着色/不使用 `data-markdown-variant`）。
  3. 新增 `classifyDisplayBody`/`classifyPreviewPair`；拦截 empty/frontmatter-only/unclosed-frontmatter；metadata-only 改 `same-static`（带截断守卫）+ 白话文案；截断提示置顶。
  4. 差异保留 B 但诚实命名 `原文 | 整篇对照`，侧标题 `上一版/这一版`，无 `−/+`，仅上下堆叠；首版 diff/逐行渲染/A′/服务端 DTO 列非目标/后续；`against` 用 `d.against` 防御。
  5. `omitHtml=false`；复用现有 `ErrorBoundary` + key 重置 + fallback 源码；删除注入式抛错单测承诺。
  6. 测试/阶段重切：纯逻辑 flat `node --test` + 真实宿主 CDP；Phase 1 不碰冻结 UI，Phase 2 冻结面走 DCR/`prepare-release` 重基线（不手改 ledger；样式进 `extra.css.ts` 不建新 CSS 模块）；发布 0.77.0 独立切片并纳入 G04 expiry/版本锁/freeze/docs/CI/fresh registry。
  7. 预算用实测（client 7557/10000、ge80 28/30、scripts 29/30、maxSpec 922/1000、shared 余 63）；拆小函数 <80 行；不新增 shared/scripts 文件，不新增 jsdom/React 测试依赖。
  8. 补非目标（审批/合并/support/首版 diff/相对图片链接/逐行高亮/WYSIWYG）、原文=display 的边界、已知限制/风险与 Phase 4 发布锁。
