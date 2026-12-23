# 技能正文与版本对照的 Markdown 阅读功能 — 设计方案

- 版本：**v3.1**（按 Round 3 独立评审修订；v1/v2/v3 分别归档为同目录 `.v1.md`/`.v2.md`/`.v3.md`）
- 日期：2026-12-23
- 基线：`evolution-1.0` @ `41a263c37`（功能代码等同 `v0.76.0` `c71bc274e`）；平台 `@deepseek-ai/dsh@0.3.0-rc.4`；当前插件 `@deepseek-ai/dsh-evolution@0.76.0`
- 评审记录：[REVIEW-ROUND-1.md](./REVIEW-ROUND-1.md)、[REVIEW-ROUND-2.md](./REVIEW-ROUND-2.md)、[REVIEW-ROUND-3.md](./REVIEW-ROUND-3.md)。**Round 3 结论：架构 `sound`、协议 `sound with fixes`（中项已在 v3.1 落文）、产品 `adopt with changes`（中项已落 v3.1，明确无需再开评审轮）；审查通过。**
- 实施与验收记录：[IMPLEMENTATION-AND-ACCEPTANCE.md](./IMPLEMENTATION-AND-ACCEPTANCE.md)、[DCR-READING-01.md](./DCR-READING-01.md)。
- 路径约定：源码相对本仓库；上游平台源码相对 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`（文中 `upstream-rc4/...`）。

## 1. 问题与目标

当前插件把技能正文、历史版本全文与版本差异都按 `<pre>` 源码显示（[SkillDetail.tsx:124](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L124)、[SkillDetail.tsx:174-190](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L174)）。用户要求：**在当前 1.0 插件架构、当前 paper workbench UI 与 rc.4 平台接口上，把“全文界面”和“版本差异界面”的 Markdown 渲染能力加回来**；保留可核对的纯文本视图，不自研解析器，不恢复已删除的 0.69 旧 panel。

### 1.1 历史事实与用户截图

- 最后一个带渲染的版本是 `v0.69.1`（`102f657f8`）：旧 `packages/evolution-ui/src/panels/history/client/document.ts` 的 `DiffBody` 默认“原文”、可切“排版”（逐 hunk 叠放旧/新块）；`PreviewBody` 全文默认用平台 `MarkdownText` 渲染；首版 diff 用 `diff.first`（“这是第一版，整篇都是新增”）；旧 `markdown.ts` 通过 `platformUiModule()`/`__dshClientRequire` 取平台组件。
- `67c9bfec6`（2026-12-15 22:19）删除旧 `evolution-ui`；`v0.70.0` 起 1.0 客户端仅 `<pre>`；`v0.70.1`–`v0.73.0` 的 `views/skill-detail.ts` 无 markdown 引用；`v0.74.0` paper 重写为当前 `SkillDetail.tsx`，继承 `<pre>`。
- 用户截图（“这是第一版，整篇都是新增 / 新增 449 行 / 删除 0 行”）来自 **0.69 界面**：`diff.first` 文案只存在于 `v0.69.1`。当前 0.76 UI 的“与上一版比较”只在 `previous !== undefined` 时出现（[SkillDetail.tsx:132,140,144](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/workbench/pages/SkillDetail.tsx#L132)），首版只有“查看这一版正文”。**v3 将首版 diff 入口纳入本轮**（纯客户端恢复，见 §6.4），以对应用户截图。

### 1.2 非目标（明确不做/不在本轮）

- 不改服务端、路由、DTO、数据库、scope/读模型；不新增第三方 Markdown 解析/渲染依赖；不自研 Markdown 渲染器；不使用 `dangerouslySetInnerHTML`。
- 不恢复 `packages/evolution-ui` / `client-kit` / `platformUiModule` / `__dshClientRequire` 隐藏 lookup；不恢复旧 `.evo-doc-*` CSS；不使用 `DetailDocument`。
- **差异预览不做“逐行差异高亮”或就地 hunk 片段渲染**（A/A′ 的片段/YAML/围栏半截问题被 Round 1/2 否决）；本轮用“整篇对照”并诚实命名。若用户最终要求“在改动附近渲染”，另立设计（A′ 或服务端规范化字段 DTO），不在本轮。
- 审批预览（`Approval.tsx:202`，`<pre>`）、合并/合并建议正文（`Merge.tsx:175-205`，纯文本 `<p>`）、support 文件版本（仅列表，`SkillDetail.tsx:168`）、WYSIWYG 编辑、相对图片/相对链接加载（`pathImages` 不接）、逐行渲染 diff 高亮不在范围。
- 不发布 0.77.0 作为本轮实现的前置条件；发布作为独立切片，见 §10 Phase 4。

## 2. 约束与基线（实测）

1. **平台边界**：`client` 只能导入 `@deepseek-ai/dsh-client-*` 的公开入口（`verify-structure.mjs` R02，[verify-structure.mjs:436-444](file:///D:/dsh/dsh-evolution-1.0/packages/scripts/verify-structure.mjs#L436)）；`build-client.mjs:100` 已 external `/^@deepseek-ai\//`；不得绕开 G05 契约表。
2. **G05 家族登记**：`verify-platform-contract.mjs:58` `CLIENT_INJECT` 当前 5 个包；`:303` 约束 `dsh.client.inject`；`:514,553-555` 约束 client 平台 import；`:69-76` `ANCHORS` 的 dir 为手写表。Round 1/2 确认：`ui-primitives` 是 rc.4 基线 external 且 `immediately:true`，因此这是**家族 G05 allowlist/DCR 更新**，不是上游平台契约变更；上游 `ui-agent-team`/`ui-jobs`/`ui-schedule`/`ui-session-panel`/`ui-subagent` 也把 `@deepseek-ai/dsh-client-ui-primitives` 列入 `dsh.client.inject`；不改 `PLATFORM_PACKAGES`，不写入 dependencies。
3. **服务端行为事实**：
   - `bodyViewOf`（[routes.ts:123-128](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L123)）：先按 `API_LIMITS.maxTextGraphemes = 20_000`（[contract.ts:12](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L12)）截断 raw，再 `displayBodyText`。
   - `displayBodyText`（[frontmatter-locate.ts:50-54](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/frontmatter-locate.ts#L50)）：`found === null || found.body.trim() === ''` 时**返回原文**；`locateFrontmatterBlock` 要求第 0 行恰为 `---`（`:27-38`），前导空行/BOM/`--- ` 尾随空格会 `found===null`。因此 frontmatter-only、无有效围栏、前导偏移、未闭合或超长截断的 `display` 可能是原始 YAML/片段。`client/models/merge.ts:3,56-57` 已在客户端使用 `locateFrontmatterBlock`/`stripBom`。
   - `diffFacts`（[routes.ts:141-158](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L141)）：对 raw 全文做 common head/tail 裁剪，**只返回 0 或 1 个 hunk**；行数是 raw 全文（含 frontmatter）行差；`window()` 截到 `textDiffMaxLines=40` / `textDiffMaxChars=20_000`；`hunks.length===0` 当且仅当 raw 全等。
   - `history.body`（[routes.ts:260-270](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L260)）与 `skills.detail.body` 同源，返回 `BodyView{display,chars,shown,total,truncated}`；`HistoryDiffData={v,against:number|null,linesAdded,linesRemoved,hunks,truncated}`（[contract.ts:71](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L71)）。
   - `queryHistoryDiff`（`:245-258`）：`against` 可省略；缺省时 `againstEntry=entries[index+1]`；对最旧/首版 `againstEntry===undefined` → `against:null`、`before=''`、整份目标文本进入 new 区（首版整篇新增）；显式 `against` 找不到才 NOT_FOUND。`q.skillDiff` 的 `against` 本来可选（`queries.ts:13-14`）。
4. **查询/缓存/状态**：`q.skillBody` key=`skill.body:<name>:<v>`、`tags:['skill']`（[queries.ts:13-16](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/core/queries.ts#L13)）；`query.ts` retain/LRU/invalidate；READY 数据切换不重拉。`SkillDetail` 以 `key={selectedRow.name}` 重置（`Skills.tsx:86`），各版本子树独立。`useT()` 按 `lang` memo（`runtime.tsx:89-92`）。`openVersion` 在 undo 后仍指旧 v（旧内容不可变，显示正确；不自动跟随新版本，既有行为）。
5. **当前 UI 字体/颜色**：基准 14px/1.55（`base.css.ts:3`）、辅助 12.5–13.5px、详情标题 20px/700（`extra.css.ts:40`）、分区标题 14px/650、代码块 12.5px/1.7（`extra.css.ts:50`）；`--evo-*` 亮/暗都有；`tests/client/design-contrast.test.ts` 要求 evo 正文/次级/强调 ≥4.5、禁止 `!important` 与 raw hex、`extra.css.ts` 禁 `transition:`；`--evo-font-delta` 与平台字号设置同源。平台 `design-contrast` 覆盖不到平台 token（见 §8.2）。
6. **G01 实测**（`verify-budget.mjs --typescript <overlay>/node_modules/typescript`，输出 `D:\dsh\_lab\upgrade-3080-20261223\budget-node2615.json`）：client **7557/10000**（余 2443）；`ge80` 函数 **28/30**；`src.shared` 2649/2712（仅余 63，**不能往 shared 加代码**）；scripts files **29/30**、scripts lines **7393/8000**（余 607）；tests maxSpec 922/1000（新用例放新 spec 文件）；`src.maxFile` 598/600（`vault/vault.ts`，不碰）；当前声明 610 tests。
7. **冻结面（Round 2 实锤）**：`packages/scripts/freeze/ledgers.json` 的 `ui-i18n` 含 77 条 client/ui 文件（总 122 条；含 `SkillDetail.tsx`、`i18n/catalog/target.ts`、`pages.ts`、`styles/extra.css.ts` 等）；`allowedPaths={dcr:'DCR-12',paths:[]}`；`scope.version=0.76.0`。`check-freeze.mjs` 只遍历账本路径逐字节比 sha256；**`prepare-release.mjs` 不更新 ledger**（对 `ledger|freeze` 检索命中 0；它只改版本/manifests 并打包）；`release.yml:77-82` 不带 `--allowed` 跑 freeze。新 client 文件不在账本内。冻结处理见 §10 Phase 2/4 两条路径。
8. **i18n**：`CATALOG = {...errorsRows, ...targetRows, ...pagesRows, ...overrideRows}`（`i18n/index.ts`）；`pagesRows` 覆盖同名 `targetRows`；**当前 1.0 catalog 对 `markdown.*`/`reader.*` 均为 0 命中**；旧 0.69（`v0.69.1:packages/evolution-client-kit/src/generated/i18n/evolution-skill-history.ts`）有 6 个 `markdown.copy/copied/footnotes/code/wrap/unwrap` 的 8 语值，需从历史提交迁移/重写并逐语核对；新增全部 `reader.*` 与 6 个 `markdown.*` 语义 key 放 `target.ts`（当前无同名冲突；需显式纯测试断言 8 语非空/占位符一致；非 ja/zh 译文不得含汉字，见 `i18n.test.ts:41-66`；`i18n.test.ts` 会抓 `t('markdown.*')` 字面量，漏写会 missing/raw key）。
9. **测试栈**：flat 根 `node_modules` 无 React/jsdom；`tests/client/*` 为纯模型/字符串测试；家族测试 `node --test` `.test.ts`（root `package.json` 只收 `packages/evolution/tests/**/*.test.ts`）；overlay vitest 与家族不同轨。`verify-budget.mjs` 的 `TEST_META_RE` 禁止测试文件出现 gate/scripts 关键词。本轮不新增 jsdom/testing-library；G05/G02 断言通过门禁脚本与 `--platform` 实跑覆盖。
10. **发布锁**：`release-common.mjs:23` `RELEASE_VERSION='0.76.0'`；`workbench/settings/install-scope.ts:1` `FAMILY_VERSION='0.76.0'`；`tests/client/contract.test.ts:16` 断言；`prepare-release.mjs` 还消费 `inject`（`:191`）；`expiry-registry.json` `targetVersion=0.76.0`、`migrate-v1-e2.expires=0.77.0`；`verify-expiry.mjs:110,131` 以当前版本（默认 targetVersion）判 `expires <= current` 红。

## 3. 上游接口与接入方式（v3）

### 3.1 导入必须是 `/client` 公共子路径

- rc.4 `@deepseek-ai/dsh-client-ui-primitives` 的包根 `"."` 映射到 Host stub（`upstream-rc4/packages/client/ui-primitives/src/index.js`，`tsconfig.base.json:357`）；真正导出组件的是 `./client`（`tsconfig.base.json:358`、`ui-primitives/package.json` exports `./client` → `lib/types/client/index.d.ts`）；`upstream-rc4/packages/client/AGENTS.md` 要求 UI 从 `/client` 导入。Round 1 只读探针确认包根 import 在 overlay `tsc` 下报 TS7016；`/client` 解析到 `src/client/index.ts`。
- 值 import 与 type import 统一写
  `import { MarkdownText, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'`。
- `build-client.mjs:100` 的 `/^@deepseek-ai\//` 覆盖 `/client`；运行期 loader `require('…/client')` 经 `resolveModuleId`/`stripClientSuffix` 归一到包 id（`upstream-rc4/packages/client/modules/src/client/system.ts:240-243`；`manifest.ts:283-285`）；本机已装 rc.4 的 `dsh-client-ui-primitives/lib/client.js` 注册 id 为裸包名；`PLATFORM_MODULES`（`upstream-rc4/packages/client/web/src/platform.ts:13-20`）含该包，且 `immediately:true`。`dsh.client.inject` 增列后 loader `arriveGraphRow` 会按 `row.inject` 先到达依赖（`system.ts:433-436`）。
- 若某个 Web 组合缺 row，静态 import 会让整个 evolution client row 加载失败（不是局部降级）——这是显式契约失败面，写入 §12 风险，Phase 1 真实宿主验收。
- 不使用 `__dshClientRequire` 运行时 lookup，也不在插件 tsconfig 覆盖平台 `paths`（会整体替换 758 条上游映射且触发 TS6059）。

### 3.2 家族 G05/G02/tsconfig 修改清单

1. `packages/evolution/package.json`：`dsh.client.inject` 增列裸包名 `@deepseek-ai/dsh-client-ui-primitives`（不写 `/client`、不写 dependencies/peerDependencies）。
2. `packages/scripts/verify-platform-contract.mjs`：
   - `CLIENT_INJECT` 增列 `@deepseek-ai/dsh-client-ui-primitives`；`PLATFORM_PACKAGES` 不改；
   - `ANCHORS` 的 dir 映射补 `@deepseek-ai/dsh-client-ui-primitives: 'client/ui-primitives'`，源码标记：`src/client/index.ts` 的 `MarkdownText`、`src/client/markdown/render.tsx` 的 `export interface MarkdownLabels`（`MarkdownText` 定义 `MarkdownText.tsx:189`）；
   - `checkClient`（`:505-519`）与 `checkStatic`（`:547-560`）对 import specifier 先剥 `/client` 再比对 `CLIENT_INJECT`；**manifest inject 校验（`:295-305`）保持裸包名精确匹配**；
   - 更新脚本注释/文档里“5 client inject packages / live anchors”的数量与证据；`--platform` 对 `upstream-rc4` 实跑。
3. `packages/scripts/verify-structure.mjs`：R02 client 平台 import **按现有前缀对称放行精确 `${pkg}/client` 公共子路径**（`pkg` 为 `@deepseek-ai/dsh-client-*`；其他 `/client/x`、`/src`、`/lib` 仍 `PLATFORM_DEEP_IMPORT`）；**不新增第二份包注册表**，包白名单仍由 G05 `CLIENT_INJECT` 把守。`verify-mutations`/G07 由 Phase 3 实跑判定。
4. `packages/evolution/tsconfig.json`：references 增加 `{ "path": "../../client/ui-primitives" }`（overlay 路径；该包 composite 且其引用工程在 `upstream-rc4` 均存在）；不新增 npm 依赖。
5. 核验消费方：`prepare-release.mjs:191`、`verify-release-artifacts.mjs:140-145`（对 `@deepseek-ai/` 前缀放行）已由 Round 2 源码核对可通过；G05 `--platform`、G06 parity、G07 anchors、fresh `--dump-config`/boot/HMR 在 Phase 1/3 实跑并记录。

## 4. 方案空间与最终选择

| 方案 | 做法 | 结论（v3） |
|---|---|---|
| **A：逐 hunk 片段渲染** | 对 `diff.hunks[0].oldText/newText` 直接渲染，旧/新块叠放 | **拒绝**。diff 只产 0/1 个 common head/tail 裁剪片段；片段常从围栏/表格/列表中间截断，YAML-only 时就是 YAML；无可靠根治（除非服务端上下文/DTO 或保守 A′） |
| **A′：安全片段** | 用完整 `display` 定位 hunk，验证自足块/非围栏/非 YAML，否则原文片段 | **不在本轮**；更接近旧“差异附近”语义但判定复杂、单段裁剪收益有限、误判风险；未来可选，需单独设计与夹具 |
| **B：整篇旧/新正文对照（采用）** | 原文保持现有 hunk 行级 diff；`整篇对照` 用现有 `history.body` 取 `v` 与 `against` 的 `display`，上下堆叠渲染；首版单侧；分类处理截断/相同/无正文 | **采用**，诚实命名“整篇对照”（不标改了哪几行）；在显示上限内两版正文完整、无 YAML/半截片段问题、零服务端改动、复用缓存；代价是较长/首次最多两次请求/长文需有界滚动（§6.5）；**不称“语义完整”**（两版各截到 20k、原文 diff 40 行/20k） |
| **B′：只渲染新版全文 + 旧版入口** | 只取 v；旧版看“查看这一版正文” | 不再作为“回退方案”；若真机长文挂载耗时/可用性不达标，按测量再决定单侧切换/B′/服务端方案，不静默降级 |
| **C：服务端补规范化字段** | `history.diff` 返回去 frontmatter 旧/新正文、截断/元数据标志 | 最诚实但违反“不改服务端/DTO/数据”；若真实数据误判/截断频繁再作为后续 DCR；本轮不做 |
| **D：只做全文，差异保持原文** | 最小 | 不满足用户明确要求；v3 已能覆盖全文 + 差异 + 首版整篇新增，不做半交付 |
| **E：复用 `DetailDocument`** | 平台现成文档组件 | 拒绝：内滚 `max-height: min(560px,60vh)`、骨架/边框/单文档（`DetailDocument.module.css:11-12`） |
| **F：自研渲染器/新依赖** | — | 拒绝：重复平台能力、安全面/体积/漂移；平台已有 GFM/KaTeX/代码块/脚注能力 |
| **G：运行时 `__dshClientRequire`/本地 `.d.ts` shim** | — | 拒绝：隐藏未登记依赖/绕过 G05；手写类型漂移；不恢复 0.69 旧接缝 |

## 5. 全文阅读设计（主正文 + 历史全文）

- **默认预览**（复刻旧 `PreviewBody`）；同区域放 `原文 | 预览` 分段切换（`reader.source`/`reader.preview`），原文继续用现有 `<pre className="evo-codeblock">` + 现有截断提示。
- 主正文（`BodyAndSupport` 的 `data.body`）与 `VersionBody`（`q.skillBody`）共用 `BodyReader`；`mode` 局部 `useState<'source'|'preview'>('preview')`，在组件顶层（任何早返回之前）；组件随技能 `key={selectedRow.name}`/版本行子树/关闭重置；条件渲染，不同时挂两份 `MarkdownText`。
- `BodyReader` 顶部渲染紧凑工具条 `.evo-reading-bar`：`ReadingToggle` 右对齐；`h3`/提示语保留在 `BodyAndSupport` 外层。`display.trim()===''` 时不显示切换，直接显示 `reader.noBody`（“这一版没有正文。”）。
- **数据分类**（纯函数，见 §7）：
  - `empty`：`display.trim()===''` → `reader.noBody`；不渲染、不显示切换（原文也空）。
  - `frontmatter-only`：`locateFrontmatterBlock(display) !== null && found.body.trim() === ''` → `reader.noRenderBody`（“这一版没有可渲染的正文；请查看原文。”）；**不进 `MarkdownText`**；原文切换可用。
  - `malformed-frontmatter`：`locateFrontmatterBlock(display) === null && stripBom(display).trimStart().startsWith('---')`（**无论是否 truncated**，覆盖前导空行/BOM/未闭合/非法围栏/超长截断）→ `reader.noRenderBody`；不进 `MarkdownText`；原文切换可用。
  - `render`：其他 → 平台 `MarkdownText` 渲染。
  - 边界说明：若正文本身以 `---` 开头且通篇无闭合围栏，可能保守落入 `malformed-frontmatter`（不出错误内容，原文可核对）；若正文以 `---...---` 构成完整块，可能保守落入 `frontmatter-only`；均为有意保守取舍，写入已知限制与测试矩阵。
- 截断：`body.truncated` 时在预览文档**上方**显示 `reader.truncatedWarn`：“只显示前 {shown} / 共 {total} 字；后面的内容这里看不到。”；原文模式保留现有“只显示前 {shown} / 共 {total} 字。”放置不动。**不写“以原文为准”**（原文=同一截断 `display`，末尾同样看不到）。
- `MarkdownText` 参数：`text=display`、`labels`（`useMemo` 按 `t` 稳定）、`variant="body"`、`streaming={false}`、`omitHtml={false}`（平台不执行 HTML，仅按字面显示；避免 `omitHtml=true` 静默吞 `<details>/<summary>/<br>`/注释内容）、`textInteractionSource={false}`、不传 `pathImages`/`fileMentions`。
- `ErrorBoundary`：复用现有 `client/ui/primitives/ErrorBoundary.tsx`；调用处按正文/版本键重置（`key={...text}` 或含 name/v）；fallback 直接输出 `<pre className="evo-codeblock">{text}</pre>` + `reader.renderFallback`（“预览渲染失败，已显示原文。”）；不提供无意义重试；只兜渲染期同步异常，不兜数据加载失败或静态 import 失败。
- 原文语义：主正文/`VersionBody` 的“原文”是当前已有的 `display` 纯文本视图（通常已去 frontmatter、20k 截断；frontmatter-only/malformed 时即原文/YAML/片段），不是 raw `SKILL.md` 全量；开头技能信息的变更只在“版本差异的原文模式”可见。文案/文档不写“完整 SKILL.md 原文可核对”。

## 6. 版本差异设计（原文 + 整篇对照 + 首版整篇新增）

### 6.1 原文模式（保持 + 两处明确修正）

- 现有 `VersionDiff` 原文视图（hunk 逐行 `+`/`−`、`第 {n} 处差异`、统计、`差异较长，只显示前一部分。`、`这两个版本的正文没有差异。`）保持；默认 `原文`。
- **空侧行抑制（v3.1 修正，适用于所有 diff，不只首版）**：`diffFacts` 对纯插入/纯删除会产生 `oldText===''` 或 `newText===''`（例：`A\nB`→`A\nX\nB` 得 `oldText=''`、`newText='X'`）；现行 `split('\n')` 会渲染幽灵 `- ` / `+ ` 行，与统计 `−0`/`+0` 矛盾。实现改为：`h.oldText !== ''` 才输出旧行、`h.newText !== ''` 才输出新行；删除“正常 diff 两侧非空”的错误前提。除该幽灵行修复外，原文行级内容/顺序/统计/提示不变；验收夹具含正常版本纯新增/纯删除。
- 首版（`d.against === null`）：统计改用 `reader.firstVersionStat`（“这是第一版，整篇都是新增：+{added} / −{removed} 行”）；源文只渲染 new 行（空侧规则同上）；`d.truncated` 时继续显示现有截断提示。
- **首版空正文优先**：`d.against === null` 且 `d.hunks.length === 0`（`diffFacts('','')`）时是空首版，不显示“这两个版本的正文没有差异。”（那是两个版本的语气）；显示 `reader.noBody`（“这一版没有正文。”）或首版空状态；只有非首版（`d.against !== null`）的 `hunks.length===0` 才显示“这两个版本的正文没有差异。”。
- 原文 diff 自身截到 40 行/2 万字（`diffFacts` `window()`）；不得宣称原文一定完整。

### 6.2 切换与工具条

- `VersionDiff` 接收 `onClose: () => void`；顶部工具行 = `ReadingToggle`（`原文 | 整篇对照`；`reader.source`/`reader.compare`）+ `收起比较` 按钮（现有 `pages.ts` 文案），**始终位于展开内容顶部**，不随长文下沉；`SkillHistory` 不再在 `VersionDiff` 之后重复渲染关闭按钮。
- `VersionDiff` 内 `const [mode, setMode] = useState<'source'|'compare'>('source')` 必须放在 `useQuery` 之后、任何 loading/failure 早返回之前（或拆成外层/内容组件，state 在内容组件顶层）。
- `d.against === null` 优先分支：首版空正文（`hunks.length===0`）显示 `reader.noBody`/首版空状态、无开关、不请求；首版非空才显示 `reader.firstVersionStat` 与开关。
- 非首版 `d.hunks.length === 0`（raw 全等）：显示现有“这两个版本的正文没有差异。”，**不显示 `整篇对照` 开关**、不挂载 `PreviewDiff`、不发额外请求（`classifyPreviewPair` 不再需要 `no-diff` 分支）。
- 否则显示开关；`整篇对照` 条件挂载 `PreviewDiff`；`原文` 条件渲染现有 hunk；切回原文卸载对照/销毁大 DOM；再次切对照时已有 `q.skillBody` READY 缓存不重拉。

### 6.3 整篇对照（B）

- 说明（在对照区域顶部、文档之前）：`reader.wholeCompareNote` = “整篇对照把两版正文排在这里，不标出改了哪几行；超过显示上限时只显示前一部分。原文按行标出差异，改动超过上限时也只显示前一部分。”。
- **查询编排（Round 2 修订）**：
  - `PreviewDiff`（无 hooks）按 `d.against !== null` 分支：`null` → `<PreviewSingle>`（内部一次 `useQuery(q.skillBody,{name,v})`）；非 null → `<PreviewPair>`（内部**无条件各调用一次** `useQuery(q.skillBody,{name,v:against})` 与 `{name,v}`）。
  - `PreviewPair` 先处理两侧状态：某侧 `data===undefined && loading` → 加载态（可一侧先显示 loading，另一侧有 data 也不分类，等两侧 data 齐）；某侧 `data===undefined && failed` → 该侧 `FailureBlock`+`retry`；两侧 data 齐后调用 `classifyPreviewPair(oldBody,newBody)`（不再传 hasDiff；此组件仅在 `hunks.length>0` 时挂载）。
  - `PreviewSide` 改为**纯展示组件**（props `{title, body, t}`，不调用 hook）；`PreviewSingle`/`PreviewPair` 拿到数据后传给 `PreviewSide`。
- 分类（纯函数，输入 `BodyView`）：
  | 条件 | 结果 | 呈现 |
  |---|---|---|
  | 双侧 `!truncated` 且 `display` 相同 | `same-static` | 不重复渲染；`reader.previewSame` = “两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行差异请看原文，原文改动超过上限时也只显示前一部分。” |
  | 至少一侧 `truncated` 且 `display` 相同 | `same-partial` | 不重复渲染两份；`reader.samePartial` = “至少一版只显示到预览上限，两版预览相同；后文可能有差异。逐行差异请看原文，原文改动超过上限时也只显示前一部分。”；下方渲染**这一版（新版）** `PreviewSide`（含截断提示），旧侧不渲染（预览相同） |
  | 其他（display 不同） | `compare` | 上下堆叠：先 `上一版 v{against}`（旧侧），后 `这一版 v{v}`（新侧）；每侧先 `classifyDisplayBody`，非 `render` 显示对应提示；`truncated` 侧在上方显示 `reader.truncatedWarn` + 预览；两侧都 `truncated` 各自提示 |
- 侧标题/标签：`上一版 v{against}`（`reader.previousVersion`）、`这一版 v{v}`（`reader.thisVersion`）；不用“旧版/新版”（避免与“当前”徽标冲突），不用 `−/+` 大标记（整篇对照不是整篇删除/新增）；颜色只作次要区分且同时有文字；仅上下堆叠。
- 整篇对照区域有界滚动：`.evo-compare-scroll { max-height: min(70vh, 720px); overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }`；把 `wholeCompareNote`/相同提示/侧文档放在该区域内（工具条在区域外、始终可见）；区域可聚焦（`tabIndex={0}`、`role="region"`、`aria-label={t('reader.compare')}`）；整篇对照有界内滚是为了版本列表/收起按钮始终可达（全文阅读不设内滚）。验收：≥8k 字技能，打开对照后“收起比较”首屏可见、≤1 次点击收起、下一条版本行在预览块后可达；长文滚动内部不撑破详情栏。
- 性能实测：记录两篇各 20k 文档首次挂载 parse+React 时间与长任务（Shiki 视口门控只免离屏高亮，不免 parse/React）；若 >1s 长任务或不可用，再评估单侧/B′/服务端方案，不静默降级。
- 首版（`d.against === null`）：`PreviewSingle` 若正文可预览，则显示说明 `reader.firstVersionNote` = “首版整篇都是新增；这里从头显示这一版正文（超过上限只显示前一部分）；逐行差异请看原文，改动超过上限时也只显示前一部分。” + 单侧 `PreviewSide`（`这一版 v{v}`；`truncated` 上方提示）；若该侧分类为 `empty`/`frontmatter-only`/`malformed-frontmatter`，只显示对应 `reader.noBody`/`reader.noRenderBody`，**不显示“这里从头显示整篇”**；不发旧侧请求。
- 已知限制：`refreshFailure`（已有数据后刷新失败）沿用当前应用行为不新增提示；永久 `content-missing`（delete/external）仍可能显示“稍后重试”式错误，列低优先后续；首版/整篇对照不提供逐行差异高亮。

### 6.4 首版 diff 入口（v3 新增，客户端恢复旧 `diff.first`）

- `SkillHistory` 对 `previous === undefined` 的行：仅当 `list.length < API_LIMITS.maxListLimit`（即 `list.length < 200`；确认没有被 200 条窗口截断，最旧可见行即真正首版；`API_LIMITS` 来自 shared/contract，客户端可 import）显示 `查看整篇新增` 按钮（`reader.viewFirstDiff`），按钮同样带 `aria-expanded`（与 `与上一版比较` 一致）；点击 `openVersion={v, mode:'diff'}`；`list.length >= limit` 时保持现状不显示，避免把窗口最旧行误称首版（已知窗口限制）。`list` 是 `sortVersions(rows.content)`，长度上限即 `history.versions` 的 200。
- **渲染侧守卫（v3.1）**：`openVersion` 是持久 UI 状态；`SkillHistory` 只在 `canDiff = previous !== undefined || (previous === undefined && list.length < limit)` 时渲染 `VersionDiff`。若持久 `openVersion` 指向 `previous===undefined && list.length>=limit` 的行，忽略该展开（不渲染无 against 的 `VersionDiff`）；可用 `useEffect` 清空该 stale `openVersion`（或仅渲染守卫；清空更干净），避免把窗口最旧行显示成“第一版”。
- `VersionDiff` props：`{name, v, against?: number, onClose: () => void}`；`against` 有值 → `q.skillDiff({name,v,against})`；无值（首版）→ `q.skillDiff({name,v})`（`against` 不发送）。`d.against===null` 即首版（仅对 `previous===undefined && list.length<limit` 渲染）；正常版本 `d.against` 为 number（显示 `v{v} 与 v{against} 比较`）。
- 首版/正常版本切换语义：不修改服务端/DTO；`q.skillDiff` key 对无 against 为 `skill.diff:<name>:<v>:`（`queries.ts:13-14` 已支持）；空侧行规则见 §6.1（适用于所有 diff）；原文首版统计/整篇新增说明见 §6.1/§6.3。
- 不实现 A′/服务端 DTO；如果用户最终要求“差异附近渲染”，另立设计。

## 7. 纯逻辑、i18n 与文案

### 7.1 纯函数（无 React/无运行时平台 import，flat `node --test` 可跑）

位置定死：`packages/evolution/src/client/ui/markdown/reading.ts`（从该文件到 shared 的相对路径 `../../../shared/frontmatter-locate.ts`；`import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'` 仅类型、Node 运行擦除，flat 测试可 import；**不 import React/运行时平台值**）。

- `classifyDisplayBody(display: string): 'render' | 'empty' | 'frontmatter-only' | 'malformed-frontmatter'`（**单参**；不保留未使用形参，overlay `noUnusedParameters` 下避免 TS6133）：
  - `display.trim()===''` → `empty`；
  - `found=locateFrontmatterBlock(display)`；`found!==null && found.body.trim()===''` → `frontmatter-only`；
  - `found===null && stripBom(display).trimStart().startsWith('---')` → `malformed-frontmatter`；
  - 否则 `render`（不依赖截断标志，避免漏掉非截断未闭合/前导空白/非法 YAML）。
- `classifyPreviewPair(oldBody: BodyView, newBody: BodyView): 'same-static' | 'same-partial' | 'compare'`：
  - `oldBody.display === newBody.display` 且 `!oldBody.truncated && !newBody.truncated` → `same-static`；
  - `display` 相同且至少一侧 `truncated` → `same-partial`；
  - 否则 `compare`。**不包含 `no-diff`**（父级 `hunks.length===0` 不挂载/不请求）。
- `buildMarkdownLabels(t: (key: string) => string): MarkdownLabels`：`{ code: { copyLabel, copiedLabel, toolbarLabels: { codeLabel, wrapLabel, unwrapLabel } }, footnotes }`（`toolbarLabels` 在 rc.4 可选，但按完整形状传；`t` 用 `markdown.*`）。
- 常量：`DEFAULT_BODY_MODE='preview'`、`DEFAULT_DIFF_MODE='source'`。

### 7.2 i18n keys（全部 8 语；放 `i18n/catalog/target.ts` 的 `r(zh,en,ja,es,fr,de,ru,pt)`；避免与 `pagesRows` 重名）

| key | 中文（zh） |
|---|---|
| `reader.modeLabel` | 显示方式 |
| `reader.source` | 原文 |
| `reader.preview` | 预览 |
| `reader.compare` | 整篇对照 |
| `reader.previousVersion` | 上一版 v{against} |
| `reader.thisVersion` | 这一版 v{v} |
| `reader.viewFirstDiff` | 查看整篇新增 |
| `reader.firstVersionStat` | 这是第一版，整篇都是新增：+{added} / −{removed} 行 |
| `reader.firstVersionNote` | 首版整篇都是新增；这里从头显示这一版正文（超过上限只显示前一部分）；逐行差异请看原文，改动超过上限时也只显示前一部分。 |
| `reader.wholeCompareNote` | 整篇对照把两版正文排在这里，不标出改了哪几行；超过显示上限时只显示前一部分。原文按行标出差异，改动超过上限时也只显示前一部分。 |
| `reader.previewSame` | 两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行差异请看原文，原文改动超过上限时也只显示前一部分。 |
| `reader.samePartial` | 至少一版只显示到预览上限，两版预览相同；后文可能有差异。逐行差异请看原文，原文改动超过上限时也只显示前一部分。 |
| `reader.truncatedWarn` | 只显示前 {shown} / 共 {total} 字；后面的内容这里看不到。 |
| `reader.noBody` | 这一版没有正文。 |
| `reader.noRenderBody` | 这一版没有可预览的正文；请查看原文。 |
| `reader.renderFallback` | 预览没能显示，下面先显示原文。 |
| `markdown.copy` / `markdown.copied` / `markdown.footnotes` / `markdown.code` / `markdown.wrap` / `markdown.unwrap` | 复制 / 已复制 / 脚注 / 代码 / 自动换行 / 取消换行（沿用 0.69 8 语并逐语核对） |

- 不写死 20,000/40 行进 i18n；数字通过 `{shown}/{total}` 或“预览上限/显示上限”表达；文档（`docs/...`）记录当前 20,000 字素/40 行上限。不使用“渲染/元数据/完整正文/旧版/新版/排版”等易误解或术语化文案（`noRenderBody`/`renderFallback` 也不含“渲染”）；“原文按行标出差异……”是中性说明；`firstVersionStat` 沿用旧 `diff.first` 语义。
- `useMarkdownLabels`/`buildMarkdownLabels` 以 `t` 为依赖 `useMemo`，`MarkdownLabels` 引用稳定；非 ja/zh 译文不含汉字；8 语非空/占位符一致由纯测试覆盖。

## 8. 视觉/字号/可访问性/安全

### 8.1 为什么是 `body`，不是 `compact`

- 平台 README 明示默认 `body`；`compact` 用于 secondary content（13px/20px、标题同字号 600、段距 4px、文字/链接/代码保持 tertiary 单色、代码 `color: inherit !important` 清空 Shiki）。Round 2 实测 compact tertiary 白底 3.71:1，低于 4.5；平台自身文档面（`MarkdownBody`/`PlanPreview`/`DetailDocument`）都用 `body`。
- `body`：14/24 基准、真实 h1/h2/h3 层级、主色文字（实测白底 18.90:1、暗色 17.45:1）、链接走 `--dsw-alias-link`、Shiki 代码着色；与当前 14px paper workbench 同基准。v2 的 compact/token bridge 全部撤销（含暗色 `--evo-ink*` 来自 `--dsw-alias-*` 的成环问题）。

### 8.2 必须做的最小作用域校准（不是“必要时”）

- 平台 `body` 原生 h1 21/700、h2 19、h3 18，标题上下边距 32/16px、段距 16px；当前详情标题 20/700、分区标题 14/650、正文 14/1.55。**已知会层级倒置/间距偏大，必须校准**；仅作用于 `.evo-skill-detail .evo-md`（插件自有 `extra.css.ts`；特异性高于平台 `.markdown h1`；不用 `!important`、不用 `data-markdown-variant`、不改颜色/代码着色）。**以下数值上限均指默认字号（`--evo-font-delta = 0`）**；平台字号放大时随 `--evo-font-delta` 同源缩放，只要求 `h1 < --evo-fs-20`（详情标题）且不溢出，不再要求放大后 ≤18px：
  - h1：默认 ≤18px、行高约 1.35–1.45、上/下边距 ≤12/8px（初始 `var(--evo-fs-18)`、650–700、`12px 0 8px`；放大时仍低于 `var(--evo-fs-20)`）；
  - h2：默认 ≤16px、行高约 1.4、上下边距 ≤12/6px（初始 `calc(16px + var(--evo-font-delta))`）；
  - h3–h6：默认 ≤14.5px、上下边距 ≤10/4px（初始 h3 `var(--evo-fs-14-5)`、h4–h6 `var(--evo-fs-14)`）；
  - 段落/列表/引用块 `margin: 8px 0`（上限 16px 内；首尾块无多余外边距）；列表/表格/代码块由平台内部排版；
  - `.evo-md { min-width: 0; overflow-wrap: anywhere; max-width: min(100%, 72ch); }`（宽度在 1280/1440 截图定值；diff 侧块同宽）；
  - 代码字号：**不覆盖**。`--dsh-code-font-size` 在 `body` 已解析为 `--dsw-font-markdown-code-block`，在 `.evo-md` 局部改它不生效；复用平台 `--dsw-font-markdown-code-block`/默认 11px 尊重用户字号设置，将“当前 `<pre>` 12.5px → 预览默认平台 11px”列为已知差异；验收用 computed style 记录实际值。
  - 标题权重/字号/边距/段距/最大宽度均按数值验收（截图 + computed style），不以“已记录”代替校准；最终值如经截图微调须在验收记录写明。
- 颜色/对比度口径（Round 2 实测 + token 核对）：
  - 正文主色（平台 `--dsw-alias-label-primary`）白底 18.90:1、暗色 17.45:1，通过 4.5；evo 自身 chrome 由 `design-contrast.test.ts` 守卫；
  - **已知平台配色限制**：亮色 `--dsw-alias-link`（deepseek-500）白底 4.23:1、代码块底 4.05:1；亮色 Shiki `--shiki-token-constant #1c7ed6` 4.02、注释 3.18、字符串 3.30、参数 3.43、关键字 4.42，均低于 4.5；暗色链接/Shiki ≥6.9:1（非 ≥7）。本轮**不覆盖平台颜色/代码着色**，明确记录实测值为已知限制，不声称“无对比度问题”；验收只卡 evo chrome + 正文主色 ≥4.5；若要求链接/语法高亮也达 AA，另立作用域 token 覆盖方案（需整套/可验证，不做半套映射）。
- 其他已知限制：DOM 标题层级为页面 `<h2>` 标题 → 分区 `<h3>` → 文档 `<h1>` 的跳级（平台标签固定，记录）；代码块默认 `localWrapped=true` 自动换行，点“不换行”才横向滚动（验收按实际行为）；两篇文档同时有脚注时固定 `id="footnote-label"` 重复（无效 HTML；平台脚注无页内跳转消费，记录）；**绝对 http(s) 图片会自动加载（预览即请求第三方 URL，隐私面写入文档）**；相对链接保持文本、相对图片退化为 alt（不加载）；`omitHtml=false` 时 HTML 按字面文本显示。

### 8.3 视觉/可访问性/安全验收

- 视口：1440×900、1280×800、390×844；亮/暗（`body[data-ds-dark-theme]`）；平台字号默认与放大（≥16px 或等效）；长正文（含 `#/##`、代码块、表格、引用、脚注、长链接、HTML）、frontmatter-only、非截断未闭合、空正文、>20k 截断、恰好 20,000/20,001 边界、60 行改动、≥8k 长对照。
- 切换控件：真实 `<button type="button">`，`role="group"` + `aria-label={t('reader.modeLabel')}`，`aria-pressed`；首版“查看整篇新增”与“与上一版比较”一样带 `aria-expanded`；窄屏可换行；不做 `transition`（`extra.css.ts` 禁）；不丢焦点；条件渲染不重复挂载。390 宽表需用真实触摸/键盘焦点（或等效非 hover 路径）验证滚动，不只看静态截图。
- 渲染区不设 `aria-live`；`<pre>` 原文保留；截断/失败/无正文提示用 `role="status"`（失败用 alert）；侧标题用文本标签；对照滚动区可键盘聚焦，`tabIndex=0`、`role="region"`、aria-label；颜色非唯一通道。
- 安全：平台 `MarkdownText` 不执行 HTML/不安全协议；`omitHtml=false` 字面显示不吞内容；不 `dangerouslySetInnerHTML`；不引入第三方 Markdown 解析器；`textInteractionSource=false`、`streaming=false`、不传 `pathImages`/`fileMentions`。真机“无 console/runtime error”口径排除 fallback 夹具中 `ErrorBoundary.componentDidCatch` 固定的那条预期 `console.error`；正常路径不得出现。

## 9. 代码结构与触及面（预估）

- 新增客户端文件（全部 `client/` 内；函数尽量 <80 行，核心逻辑拆小；client 预算余 2443 足够约 300–450 行）：
  - `client/ui/markdown/reading.ts`：纯分类/`buildMarkdownLabels`/默认常量；只 import shared `frontmatter-locate.ts` + type-only `MarkdownLabels`；无 React/平台运行时 import。
  - `client/ui/markdown/MarkdownDocument.tsx`：唯一运行时 import `MarkdownText`（来自 `/client`）/`MarkdownLabels` 的文件；含 `ErrorBoundary` 复用、fallback 源码 + 提示；无业务/查询依赖；调用处按正文键重置。
  - `client/ui/markdown/ReadingToggle.tsx`：无状态分段按钮组（`role="group"`、`aria-pressed`）。
  - `client/workbench/pages/SkillDetailReading.tsx`：`BodyReader`（mode state + 分类/提示 + 切换）、`PreviewDiff`（无 hooks，按 `against` 分支）、`PreviewPair`（两侧 `useQuery` 上提 + 双侧状态 + 分类 + 有界滚动容器）、`PreviewSingle`（单次 query）、`PreviewSide`（纯展示）；`PreviewPair` 可能较长，拆纯子函数/小组件以守 <80 行；避免与 `SkillDetail.tsx` 循环依赖。
- 修改：
  - `SkillDetail.tsx`：`BodyAndSupport` 用 `BodyReader`；`VersionBody` 用 `BodyReader`；`VersionDiff` 改 `against?: number` + `onClose` + mode state（早返回前）+ 顶部工具行 + 原文全 diff 空侧抑制/首版空正文优先/首版统计 + 条件 `PreviewDiff`；`SkillHistory` 首版“查看整篇新增”按钮（含 `aria-expanded`）、渲染侧 `canDiff` 守卫、清理 stale `openVersion`（`list.length` 用 `API_LIMITS.maxListLimit`）；移除文末重复关闭按钮；`VersionBody` 的“收起正文”同样移入顶部工具行（与 `收起比较` 对称）；总行数仍远 <600。
  - `i18n/catalog/target.ts`：8 语 `reader.*`/`markdown.*`；`styles/extra.css.ts`：`.evo-md` 容器/校准、`.evo-reading-bar`、`.evo-compare-scroll`、侧块/提示样式；用 `--evo-*` token；无 raw hex/!important/transition。
  - `package.json`（inject）、`tsconfig.json`（reference）、`verify-platform-contract.mjs`（G05）、`verify-structure.mjs`（G02）。
  - `freeze/ledgers.json`：按 §10 Phase 2/4 的冻结路径处理（不手改、不靠 `prepare-release`）；新 client 文件纳入 `ui-i18n`。
- 不改：`shared/contract.ts`、`routes.ts`、服务端/domain/rows/vault、locale 生成 JSON、`ErrorBoundary.tsx`、`tokens.css.ts`、`styles/index.ts`；不新增 shared（余 63）或 scripts 文件（29/30）；不新增 npm 依赖；不恢复 `__dshClientRequire`/旧 panel/`DetailDocument`；**不覆盖代码字号/平台颜色**。

## 10. 阶段、门槛、冻结与发布

### Phase 1：平台接线与类型（不碰冻结 UI，可独立验证）
1. `package.json` inject；`tsconfig.json` reference；overlay `tsc -b` 实测 `/client` 类型通过（消除 Round 1 TS7016）。
2. G05 `CLIENT_INJECT`/`ANCHORS` dir+标记/import 归一化/注释证据；G02 精确 `/client` 放行（规则注释写明：`dsh-client-*` 插件包以 `/client` 为公共入口；不建第二份包白名单，包白名单仍由 G05 管；运行时无注册的包自行失败）；不改 `PLATFORM_PACKAGES`/不加依赖；`--platform` 对 `upstream-rc4` 实跑；G02/G05/G01 通过。
3. client build；检查 `lib/client.js` 含 external `require("@deepseek-ai/dsh-client-ui-primitives/client")` 且未打包 Markdown/KaTeX/Shiki；真实 rc.4 宿主 boot/HMR 正常；G06/G07/freeze 保持绿；`verify-release-artifacts`/`prepare-release` 消费 inject 由 Phase 3/4 实跑。
4. 门槛：G01/G02/G03/G05/G06/G07 通过；现有页面零行为变化；无冻结 UI 改动。

### Phase 2：阅读模型、组件与 UI（冻结面）
1. 先落 `reading.ts` + 纯测试 `packages/evolution/tests/client/reading.test.ts`（新 spec，避开 `TEST_META_RE` 关键词；覆盖分类矩阵、labels、8 语、占位符、默认模式；反例：frontmatter-only、非截断未闭合、前导空白/BOM、恰好 20,000/20,001、单侧/双侧截断、display 相同/不同、空正文）；flat `node --test` 通过；G01 复查（client <10000；ge80 ≤30；shared 不增；scripts 不新增；新 spec <1000）。
2. 实现 `MarkdownDocument`/`ReadingToggle`/`SkillDetailReading`；接入主正文/`VersionBody`/`VersionDiff`（含首版 diff）；i18n 8 语；`.evo-md` 校准/工具条/有界对照样式（无 transition）。
3. 本地 overlay 构建（`packages/scripts/build-client.mjs` 在 overlay 或等价流程；不新增脚本）→ 隔离 seeded home + rc.4 真实宿主/Chrome CDP：按 §8.3/§11 截图与交互验收；记录两篇 20k 首次挂载耗时；观察脚注重复 id/宽表/代码换行/暗色/字号放大/390；按截图微调校准值（在数值边界内）。
4. **冻结账本（两条路径，禁止半发布）**：
   - **路径 A（只实施不发布，默认）**：版本保持 `0.76.0`，不跑 `prepare-release --version 0.77.0`，不动 manifests/`RELEASE_VERSION`/`targetVersion`/expiry；实现期间可用 DCR 记录 `allowedPaths` 放行本次冻结文件；提交前按 0.75/0.76 先例做**最终树重基线**：把新增 client 文件纳入 `ui-i18n` 类别，重算全部冻结文件 sha256，写回 `freeze/ledgers.json`（`scope.version=0.76.0`、`allowedPaths.paths=[]`、DCR 字段记录本次变更），一次性重算脚本放 `D:\dsh\_lab\...`（不写入 `packages/scripts`），保存 diff/日志/审计记录；`check-freeze` 必须绿；`prepare-release` 不会更新 ledger，不要依赖它。`allowedPaths.dcr` 只是自由字符串、`check-freeze` 不校验所指文档是否存在：须在本审计目录留下真实 DCR 记录（如 `audits/skill-history-markdown/DCR-FREEZE-READING.md`，写明改动文件、重基线哈希、独立复核），`dcr` 字段引用该记录；不要只改字符串或覆盖 DCR-12 却无记录。
   - **路径 B（发布 0.77.0，独立决定）**：一次性 bump manifests/`package.json` 版本、`RELEASE_VERSION`/`FAMILY_VERSION`/`contract.test.ts`、`expiry-registry.json` `targetVersion=0.77.0` 且 `migrate-v1-e2.expires` 续到 `0.78.0`（或按 DCR 退役；否则 `verify-expiry` 红）、G05 证据/anchors 注释、`freeze/ledgers.json` 重基线到 0.77.0（含新文件）、docs、CI release、fresh registry、3080 升级；未发布则不得出现半 bump 状态。**v3.1 增补**：同时 bump 根 `package.json` 与 3 个子包（`verify-platform-contract.mjs:357-360` 锁 root 版本 == family 版本）；bump 后在 **flat 树**运行 `node packages/scripts/gen.mjs` 重新生成 `gen-registry.json`（及 24 locale + 2 patch），用 `gen.mjs --check`/G03 在 flat 树确认；`gen-registry.json` 一并提交；不可只依赖 overlay 构建时自动 gen（`build-lib` 第一步在 overlay 跑 gen，会造成 tag 树 registry 仍旧版本而 CI 绿）。
4. 门槛：分类/首版/对照/原文（含正常版本纯新增/纯删除空侧行修复、首版空正文）/截断/错误边界（fallback 夹具排除预期 `console.error`）/8 语按验收清单通过；截图与长文指标留证；无 console/runtime error；原文模式除空侧幽灵行修复外行为不回归；函数 <80/≤100；client 预算通过；冻结检查通过。

### Phase 3：全量验证与文档
1. `node --test` 全量（0.76.0 基线 610 + 新 spec）、client build、G01–G08、G05 `--platform`、G07 anchors（触及则按流程重签）、`node packages/scripts/freeze/check-freeze.mjs`；`--dump-config`/boot/HMR 实跑；`prepare-release`/`verify-release-artifacts` 只在发布路径实跑；记录真实输出。
2. 隔离 seeded home 真实 rc.4 + Chrome 全链路验收（不打断用户 3080 并行会话）；发布后按 fresh registry + 新装 profile + 3080 升级验收（若发布）；保存 API/UI/console/network/请求数/截图/耗时证据。
3. 文档刷最新：`docs/features.md`、`packages/evolution/README.md` 等写明阅读行为、当前显示上限（20,000 字素/40 行）、首版整篇新增、非目标（审批/合并/support/逐行渲染/A′/相对图片链接/WYSIWYG）、已知限制（原文=display、平台亮色链接/Shiki 对比度、DOM 标题跳级、重复脚注 id、外链图片、refreshFailure/content-missing 文案、长文耗时结论）；更新设计与评审记录。

### Phase 4：发布 0.77.0（可选、独立）
按 Phase 2 路径 B 一次性执行并独立复核（含 root+3 子包 bump、flat 树 `gen.mjs` 重生成 `gen-registry.json` 并 `--check`、`expiry-registry.json` `targetVersion=0.77.0` + `migrate-v1-e2.expires=0.78.0`、ledger 0.77.0、G05 anchors/证据、docs、CI/fresh/3080）；未发布则明确记录 0.77.0 未发布、3080 仍运行 0.76.0。

## 11. 验收清单（实现后逐条判）

- [ ] 主正文与 `VersionBody` 默认 `body` 预览；`原文 | 预览` 切换可达、`aria-pressed` 正确、不重拉数据、切换/关闭/换技能后状态重置、不丢焦点；`empty` 不显示切换且显示“这一版没有正文。”。
- [ ] `frontmatter-only`、`malformed-frontmatter`（非截断未闭合/前导空行/BOM/`--- ` 尾随/截断未闭合）**均不调用 `MarkdownText`**、显示 `reader.noRenderBody`、原文可看；正常正文渲染；`omitHtml=false` 下 HTML 字面显示不吞 `<details>/<summary>/<br>`；原文模式可见原始文本。
- [ ] `reader.truncatedWarn` 位于预览文档上方、显示 `{shown}/{total}`，不写“以原文为准”；原文模式现有提示不变。
- [ ] `VersionDiff` 原文默认：统计、逐行 `+`/`−`、`第 {n} 处差异`、非首版 `这两个版本的正文没有差异。`、`差异较长，只显示前一部分。` 保持；**唯一有意修正**：所有 diff 的空侧（首版/普通纯新增/纯删除）抑制幽灵空 `- `/`+ ` 行（`oldText===''`/`newText===''`），原文行级内容/顺序/统计不变；夹具含 `A\nB`→`A\nX\nB` 与反向纯删除；非首版 `hunks.length===0` 时无“整篇对照”开关、不发额外请求；首版 `hunks.length===0` 显示 `reader.noBody`/首版空状态（不显示“两个版本”）；顶部工具行含切换 + `收起比较`，不随文末下沉；`VersionDiff` hooks 顺序正确；`VersionBody` 的“收起正文”同样在顶部工具行。
- [ ] 首版（`list.length < API_LIMITS.maxListLimit`，当前 200）有“查看整篇新增”（带 `aria-expanded`）：`q.skillDiff` 不传 against；源文统计 `reader.firstVersionStat`、无空 `- ` 行；`整篇对照` 走 `PreviewSingle` 仅新侧，可预览时显示 `reader.firstVersionNote`（`empty`/`noRenderBody` 时只显示对应提示，不显示“从头显示整篇”）；无旧侧请求；`list.length>=limit` 不显示首版入口；渲染侧 `canDiff` 守卫同时拦住持久 `openVersion` 指向不可判最旧行（忽略/清空），不会误称首版。
- [ ] 整篇对照：`PreviewPair` 两侧 `useQuery` 上提、`PreviewSide` 纯展示、`PreviewSingle` 单侧；任一侧 loading/failure 独立可重试、原文仍可用；`compare` 上下堆叠 `上一版 v{against}`/`这一版 v{v}`、无 `−/+` 大标记；`same-static` 不重复渲染并显示 `reader.previewSame`；`same-partial`（单侧或双侧截断）不重复渲染两份并显示 `reader.samePartial`，新版预览带截断提示；单侧/双侧截断/恰好 20,000+1 反例通过；无空侧/`v:0` 请求。
- [ ] 原文 diff 与整篇对照上限诚实：60 行改动时原文显示现有截断提示、整篇对照说明含“显示上限…只显示前一部分”，不声称完整/语义完整；>2 万字截断/后文变化用 `same-partial` 而非 `same-static`。
- [ ] 长对照可用：`.evo-compare-scroll` 有界（`min(70vh,720px)` 内滚）；≥8k 字技能打开对照后“收起比较”首屏可见、≤1 次点击收起、下一条版本行可达；记录两篇 20k 首次挂载耗时/长任务；无内滚的全文正文不受影响。
- [ ] 视觉按数值验收：**默认字号（delta=0）** h1 ≤18px 且 ≤20px 详情标题、h2 ≤16、h3–h6 ≤14.5、标题/段落边距边界满足 §8.2；字号放大时随 `--evo-font-delta` 同源缩放，要求 h1 < `--evo-fs-20` 详情标题且无溢出（不要求放大后仍 ≤18px）；`max-width` 初值 `min(100%, 72ch)` 按 1280/1440 截图定值并检查窄列观感；1440/1280/390、亮/暗、字号放大无溢出/遮挡；表格/代码（默认换行，点不换行横向滚动；代码字号采用平台默认 11px、不覆盖，记录 computed style 与“当前 12.5px → 预览 11px”已知差异）/引用/脚注/复制按钮正常；`.evo-md` 仅 token、无 `!important`/raw hex/`transition`；不依赖 `data-markdown-variant`；对比度口径：正文主色与 evo chrome ≥4.5；平台亮色链接 4.23（代码底 4.05）、Shiki constant 4.02/注释 3.18/字符串 3.30/参数 3.43/关键字 4.42、暗色 ≥6.9 记录为已知限制，不声称全 AA。
- [ ] 8 语所有新 key 非空、占位符一致、非 ja/zh 无汉字；`MarkdownLabels` 形状符合 rc.4；labels 按语言稳定（useMemo）；无 raw key；`reader.*`/`markdown.*` 不与 pages 冲突。
- [ ] 导入 `/client`；inject 裸包名；G05 `CLIENT_INJECT`/`ANCHORS` dir+标记/import 归一化；G02 精确 `/client` 白名单（不建第二注册表）；tsconfig reference；无 `__dshClientRequire`；client bundle external、不打包 Markdown/KaTeX/Shiki；无新增依赖。
- [ ] G01：client <10000、ge80 ≤30、shared 不增、scripts files 不增（且 lines <8000）、新 spec <1000、函数 <80/≤100；纯测试 flat `node --test` 通过且无 `TEST_META` 命中；design-contrast 通过；client build/overlay tsc 通过。
- [ ] 冻结：按路径 A（真实 DCR 记录在本审计目录、DCR allowedPaths/最终树重基线、新文件入 ui-i18n、`allowedPaths=[]`、version 0.76.0、lab 脚本日志）或路径 B（0.77.0 全套 bump + root/3 子包 + flat 树 `gen.mjs` 重生成 `gen-registry.json` 并 `--check` + ledger 0.77.0）；`check-freeze` 绿；不手改/不依赖 prepare-release 更新 ledger；`prepare-release` 不产生半 bump。
- [ ] 真机：隔离 seeded home + rc.4 + Chrome CDP 覆盖正常/首版/首版空正文/正常版本纯新增与纯删除/整篇对照/截断/非截断未闭合/前导空白/empty/HTML/60 行改动/仅元数据与换行/≥8k 长文/亮暗/390（真实触摸或键盘焦点验证宽表）/字号放大；保存截图/console/network/请求数/耗时；正常路径无 console/runtime error（fallback 夹具仅允许 `ErrorBoundary` 预期那条 `console.error`）；G01–G08、G05 `--platform`、G06、G07、client build、freeze、文档全部通过。
- [ ] 若发布 0.77.0：路径 B 全部完成（含 root+3 子包、flat 树 `gen-registry.json`/G03、G04 expiry 续 0.78.0、版本锁、G05 证据、ledger 0.77.0、CI、fresh registry、3080 升级）；若未发布：记录 0.77.0 未发布、3080 仍 0.76.0、expiry/版本锁未动。

## 12. 已知限制/风险（不声称已验证）

- 平台静态 import 缺 row 时整个 evolution client row 无法加载（非局部降级）；需真实 rc.4 宿主与未来 rc 升级的 G05 锚点守护。
- 平台 `body` 原生层级/间距已知偏大，已改为必须做作用域校准（默认字号数值见 §8.2；放大时随 `--evo-font-delta` 同源缩放，h1 仍低于详情标题 `--evo-fs-20`），但真实观感仍需截图确认；平台代码默认 11px（不覆盖，尊重用户字号设置；当前 `<pre>` 12.5px → 预览 11px 为已知差异）、亮/暗链接与 Shiki 对比度为已知平台限制（亮色链接 4.23、代码底 4.05；Shiki constant 4.02/注释 3.18/字符串 3.30/参数 3.43/关键字 4.42；暗色 ≥6.9），本轮不覆盖颜色；若需 AA 另立方案。
- 整篇对照不是逐行差异渲染（不标改动行）；长文需在预览区内滚动；两篇 20k 同步 parse/React 耗时未实测；若 >1s 长任务/不可用，再评估单侧/B′/服务端；整篇/原文各有 20k/40 行显示上限，不称“完整”。
- `classifyDisplayBody` 对“正文本身以 `---` 开头且无闭合/构成完整块”的罕见情况保守不渲染；`same-static`/`same-partial` 只比较 `display`，文案只说“差异可能在开头技能信息、换行或空行”，不精确归因元数据（精确归因需改 DTO，本轮不做）。
- `refreshFailure` 无新增提示；永久 `content-missing` 失败文案可能仍是“稍后重试”；重复脚注 id（仅无效 HTML，无跳转消费）、外链 http(s) 图片自动加载（预览即请求第三方 URL，隐私面）、相对链接/图片不可点、`omitHtml=false` 字面 HTML 观感、DOM 标题 h2→h3→h1 跳级、`list.length>=API_LIMITS.maxListLimit` 时首版入口不可判（窗口；持久 `openVersion` 指向该行时被 `canDiff` 守卫忽略/清空）、首版空正文走 `reader.noBody` 而非“两个版本无差异”、正常版本纯新增/纯删除空侧幽灵行被修复（其余原文行为保持）均为已知限制/明确行为。
- 未验证：真实视觉效果、`/client` 运行时装载、G05 `--platform`、G06 parity、G07 anchors、`prepare-release`/`verify-release-artifacts` inject 消费、真实 >2 万字/非法 frontmatter/空正文/60 行改动/8k 长文数据、两篇 20k 耗时；Phase 1–3 逐项实跑并记录，不用推断代替。
- 发布窗口/版本锁/G04 expiry/冻结重基线见 §10 路径 A/B；本轮不自动发布。

## 13. 变更记录

- **v1**（2026-12-23）：初稿；平台 `MarkdownText` + B + `compact`/token bridge + 包根 import。归档 `.v1.md`。
- **v2**（2026-12-23，按 Round 1 三评审修订）：`/client` 导入 + G02/G05/ANCHORS/tsconfig；撤销 compact/token bridge 改 `body` + 截图驱动校准；新增分类（empty/frontmatter-only/unclosed/未截断 bug 待 v3）；B 诚实命名 `原文 | 整篇对照`；`omitHtml=false`；ErrorBoundary 复用；纯函数 flat 测试 + 真机；冻结/发布初版；预算/已知限制。归档 `.v2.md`。
- **v3**（2026-12-23，按 Round 2 三评审修订）：
  1. **首版 diff 入口纳入**：`查看整篇新增`（仅 `list.length<200`）、`VersionDiff.against` 可选、`q.skillDiff` 不传 against、`firstVersionStat`/无空 `- ` 行、`PreviewSingle`；B 仍诚实命名整篇对照；不实现 A′/服务端 DTO。
  2. `PreviewPair` 上提双侧查询；`PreviewSide` 纯展示；`PreviewSingle` 单侧；`PreviewDiff` 仅条件挂载；`no-diff` 从 classifier 移除。
  3. `classifyDisplayBody` 增 `malformed-frontmatter`（任何 `locate===null && trimStart().startsWith('---')`，不论截断）；empty/frontmatter-only；文案/夹具补齐。
  4. `classifyPreviewPair` 改 `same-static | same-partial | compare`；删除硬编码 2 万/“两版都”文案；`truncatedWarn` 改“后面的内容这里看不到”；empty 改“这一版没有正文。”。
  5. 首版/整篇对照说明写清正文 20k 与原文 40 行/2 万上限；删除“语义完整/完整正文”；60 行改动夹具。
  6. 顶部工具行（toggle + `收起比较`）；整篇对照 `.evo-compare-scroll` 有界内滚（`min(70vh,720px)`）；验收 ≥8k 首屏可收起/下一条版本可达；记录 20k×2 挂载耗时；取消模糊 B′ 回退。
  7. 视觉校准写死数值边界并改为必做；对比度口径（正文/evo 通过；平台亮色链接 4.23、Shiki 3.18–4.42 为已知限制）；代码默认换行、DOM 标题跳级为已知限制。
  8. 冻结/发布两条路径写清：不发布 → DCR allowedPaths/最终树重基线（lab 脚本、新文件入 ui-i18n、`allowedPaths=[]`、version 0.76.0；`prepare-release` 不更新 ledger）；发布 0.77.0 → 一次性 bump 全套 + targetVersion 0.77.0 + expiry 续 0.78.0 + ledger 0.77.0 + G05 证据/CI/fresh/3080；不混用。
  9. G02 不建第二份注册表（对称放行精确 `/client`）；`reading.ts` 定位于 `client/ui/markdown/reading.ts`，允许 type-only `MarkdownLabels`；hooks 位置/test 路径/`scripts.lines 7393/8000`/无 transition 修正；Merge 正文表述校准。
- **v3.1**（2026-12-23，按 Round 3 三评审修订；架构 `sound`、协议 `sound with fixes`、产品 `adopt with changes`，中项全部落文，审查通过）：
  1. `classifyDisplayBody(display: string)` 改单参，删除未使用的 `truncated` 形参（避免 overlay `noUnusedParameters` TS6133）；测试/调用同步。
  2. 空侧幽灵行抑制适用于**所有** diff（首版/普通纯新增/纯删除）；删除“正常 diff 两侧非空”假前提；原文除该修复外保持；首版空正文优先走 `noBody`/首版空状态，非首版才显示“这两个版本的正文没有差异。”。
  3. 首版渲染侧 `canDiff` 守卫（`previous!==undefined || list.length < API_LIMITS.maxListLimit`）；持久 `openVersion` 指向不可判最旧行时忽略/清空；`list.length` 用 `API_LIMITS.maxListLimit`；首版按钮带 `aria-expanded`。
  4. 路径 B 增补 root `package.json` + 3 子包 bump、flat 树 `node packages/scripts/gen.mjs` 重生成 `gen-registry.json`（及 24 locale + 2 patch）并 `gen.mjs --check`/G03 绿、提交 registry；不可依赖 overlay 自动 gen；路径 A 增补真实 DCR 审计记录文件（`allowedPaths.dcr` 是自由字符串，`check-freeze` 不校验）。
  5. 代码字号不覆盖：接受平台默认 11px（尊重 `--dsh-code-font-size`/用户设置），列“当前 12.5px → 预览 11px”已知差异；computed style 记录；删除局部设 `--dsh-code-font-size` 无效方案。
  6. 标题数值上限明确为**默认字号 delta=0**；放大时随 `--evo-font-delta` 同源缩放，只要求 h1 < `--evo-fs-20` 且不溢出；验收分默认/放大两口径。
  7. 文案去“渲染”：`noRenderBody`=“这一版没有可预览的正文；请查看原文。”；`renderFallback`=“预览没能显示，下面先显示原文。”；`firstVersionNote`=“首版整篇都是新增；这里从头显示这一版正文（超过上限只显示前一部分）；逐行差异请看原文，改动超过上限时也只显示前一部分。”；首版 `noRenderBody`/`empty` 时不显示整篇说明；当前 catalog 无 `markdown.*`/`reader.*`，6 个旧 markdown keys 也须写入 `target.ts` 并做 8 语纯测试（不改“旧 0.69 有 8 语值”的历史事实表述为当前已有）。
  8. 已知限制补：亮色 Shiki constant 4.02、暗色 ≥6.9、平台代码 11px、外链图片自动加载隐私面、fallback 预期 `console.error` 口径、390 宽表真实触摸/键盘验证、`VersionBody` 收起正文同样置顶；G02 `/client` 注释范围；`72ch` 观感截图定值；Merge 正文 `<p>` 校准（已在 v3 完成）。
