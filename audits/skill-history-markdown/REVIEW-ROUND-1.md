# 技能 Markdown 阅读设计 — 独立评审 Round 1 记录

- 评审对象：`SKILL-HISTORY-MARKDOWN-DESIGN.md` **v1**（2026-12-23，基线 `evolution-1.0` @ `41a263c37`，功能代码等同 `v0.76.0` `c71bc274e`；平台 `0.3.0-rc.4`）
- 评审方式：3 个新开的、上下文独立子智能体（`subagent`，非 fork），只读源码，不接触作者对话；分别负责协议/可落地性、架构/替代方案、产品/语义/发布透镜。
- 评审时间：2026-12-23 17:37–17:56（Asia/Shanghai）
- 结论：三位均为 **`adopt with changes`**；无 `reject`。设计按实锤修订为 **v2**。

## 1. 三位评审结论

| 评审者 | 透镜 | Verdict | 一句话结论 |
|---|---|---|---|
| reviewer-protocol | 协议/可落地性 | `adopt with changes` | B 方案在现有 `history.body` 查询下可行；但包根 import 在 overlay 会 TS7016，须改 `/client` 并同步 G02/G05/tsconfig/ANCHORS；`display` 不保证去 frontmatter；metadata-only 在截断下会误判 |
| reviewer-architecture | 架构/替代方案 | `adopt with changes` | 复用平台 `MarkdownText` + B 是当前约束下最诚实最简路线；但 v1 导入接缝写不通，`compact` + token bridge 与平台约定相悖且大半无效，B 的空正文/截断判断须修正 |
| reviewer-product | 产品/语义/视觉/发布 | `adopt with changes` | 方向成立；但 B 是“整篇对照”不是逐行差异渲染，必须如实命名与说明；`compact` 是给次级内容的，亮色对比度/标题层级/代码着色都不适合技能正文，应改 `body`；空正文/截断/文案/发布锁定项需补 |

## 2. 评审原文要点（归档；完整输出见各评审者返回正文）

### reviewer-protocol（摘录）
- Verdict：`adopt with changes`；推荐最小切片：`import ... from '@deepseek-ai/dsh-client-ui-primitives/client'` + overlay 引用 + G02/G05 放行 `/client` + ANCHORS dir 映射 → 先全文预览（主正文、VersionBody）→ 再差异预览（B，按 `d.against` 守卫，元数据判定加 `!truncated && shown===total` 守卫）→ 最后样式；不建议把发布 0.77.0 与实现捆在同一刀。
- 高：包根静态导入 overlay TS7016；`displayBodyText` 空正文/无围栏返回原文，YAML 会进入渲染；`linesAdded/Removed` 是 raw 全文行差，截断/换行/空行会使 metadata-only 误判。
- 中：`against===null`/首版 diff 在当前 UI 不可达（首版没有比较按钮）；“原文”= `display` 不是 raw `SKILL.md`；flat 测试无 React/jsdom，组件/ErrorBoundary 单测无落点，“补契约测试”会触 `TEST_META`；暗色 `--evo-ink*` 来自 `--dsw-alias-*`，反向桥接会成环；新样式模块需扩 `design-contrast` 守卫；发布 0.77.0 会触发 `expiry-registry.json` 的 0.77.0 到期锁，以及 `RELEASE_VERSION`/`FAMILY_VERSION`/`contract.test.ts`/freeze ledger 等版本锁。
- 低：`toolbarLabels` 可选；G01 实测 client 7557/10000、`ge80` 28/30、scripts files 29/30、maxSpec 922/1000；`VersionBody`/`VersionDiff` 未展示 `refreshFailure`；永久性 `content-missing` 用“稍后重试”误导；`PLATFORM_PACKAGES` 不应改，也不应加 dependencies；可复用现有 `ErrorBoundary`（需按 text 重置，fallback 直接给源码）；`resolveModuleId` 会归一 `/client`，平台 `PLATFORM_MODULES` 包含 ui-primitives；静态 import 缺 row 时整个插件客户端 row 加载失败，不是局部降级。

### reviewer-architecture（摘录）
- Verdict：`adopt with changes`；推荐最小切片：`/client` 导入 + tsconfig 引用 + G05 登记规范化 `/client` + G02 放行公共子路径 → `client/ui/` 下一个 `body` 变体的薄 `MarkdownDocument`（无 token bridge）+ 纯函数 labels + 两个按钮的切换 → 全文接 `BodyReader` → 差异两个堆叠全文（删空侧分支、修截断/空正文、文案改“全文对照”）→ 复用 `ErrorBoundary` → 纯函数单测 + 真机截图；冻结面走 `allowedPaths`。
- 高：包根 import 在 overlay 下 TS7016；`/client` 会被 G02（`PLATFORM_DEEP_IMPORT`）与 G05（`CLIENT_INJECT.includes` 精确匹配）拒绝；G05 `ANCHORS` 的 dir 映射是手写表，只加包名不加 dir 会 `--platform` 抛错；v1 修改清单漏 `verify-structure.mjs`。
- 中高：`compact` 固定 13px/tertiary、链接继承、代码 `color: inherit !important` 清空 Shiki；平台 README 明示 compact 用于 secondary content；平台自己的文档面（MarkdownBody/PlanPreview/DetailDocument）与旧 0.69 全文都用 `body`；应默认 `body`、不做 token bridge、`.evo-md` 只做宽度/换行；如真机截图证明 h1 压过详情标题，只加 1–2 条作用域规则；不要依赖未文档化的 `data-markdown-variant`。
- 中：B 的“display 相同 ⇒ 正文没变 / 只改元数据”在截断与空正文/非法 frontmatter 回退下为假；“预览展示双方完整正文”也过强；`against===null` 是死分支；A 的“多 hunk/中间 YAML hunk”事实错误——`diffFacts` 只产出 0 或 1 个 hunk，真正问题是单段裁剪片段；
- 低：G01 client 7557（非 7856），另限 ≥80 行函数 ≤30（当前 28/30）；冻结账本锁 122 个 client/ui 文件、`allowedPaths` 空，不能手改 ledger；flat 无 React/jsdom、overlay vitest 与家族 `node --test` 不同轨；ErrorBoundary 应复用；文案/标签用“上一版/这一版”，不用“旧版/新版”与 `−/+` 大色块；i18n key 放 target.ts 需单独测 8 语非空。
- 替代方案：B 推荐（修正后）；B′ 只渲染新版（若整篇内联埋没历史列表时的最小回退）；C 服务端补字段（最诚实但违反本约束，本轮不做）；A 不推荐；D（只做全文）不满足；E 拒绝；F 拒绝。

### reviewer-product（摘录）
- Verdict：`adopt with changes`；推荐一次 0.77.0 交付全文 + 差异；差异可做 A′（安全片段）+ B 混合，若砍掉 A′ 则 B 必须改名“整篇对照”并明确不标行，且取得用户对语义变化的确认。
- 高：空正文/无合法 fence/截断未闭合时 `display` 返回整份 YAML，会进入渲染；metadata-only 在 2 万字截断后误报；须客户端守卫 + 截断守卫，不能声称 YAML 一定不进渲染。
- 中：包根 import 不合平台约定；`dsh.client.inject` 增列是家族 G05 allowlist/DCR 更新，不是上游平台契约新增（ui-chat 也不列它，因为它是 immediate row）；`against===null` 是死路径；组件/ErrorBoundary 单测不可直接实现。
- 视觉：`compact` 13px/20px、全标题同字号 600、段距 4px、tertiary 灰（亮色约 3.7:1，低于 4.5:1 与插件自己的对比度守卫）、链接 inherit、代码单色被 `!important` 固定；典型 `SKILL.md` 的标题层级消失。应默认 `body`（14/24、h1 21/h2 19、主色文字、链接走 accent、Shiki 代码高亮）；若 h1 21px 压过 20px 详情标题，用 `.evo-md` 作用域少量规则收敛标题/边距；不要宣称“原生一致”，最多是“平台渲染器 + 纸面 token/布局校准”。
- 差异语义：B 是“整篇对照”不是“差异渲染”；120 行只改 1 行时，B 要人眼找改动，可能比原文难用；建议 A′ 安全片段为主 + B 折叠/次级，或至少诚实改名并提示。首版/元数据-only/截断/空正文文案与位置要修：截断提示放文档上方；“上一版 v{against}/这一版 v{v}”；不用 `−/+` 大标签；元数据改用白话；原文= `display` 不是完整 SKILL.md；相对链接/图片不可用需说明。
- 范围/发布：审批预览（`Approval.tsx:202`）与合并正文（`Merge.tsx:175-205`）仍是源码，须列为非目标；support 仅列表无查看入口；docs 需更新；发布 0.77.0 会撞 `migrate-v1-e2.expires=0.77.0` 的 G04 到期锁，须续期/DCR；freeze ledger 122 文件不能手改；`omitHtml=true` 可能吞掉 `<details>/<summary>`，需实测；390/暗/字号放大/长文/脚注重复 id/外链图片均应实测。推荐 `body` 为主，不采用 compact。

## 3. 主会话源码回查与采纳/拒绝表

> 评审原文不是证据；以下每项均由主会话重新读取源码/运行只读探针确认后才写入 v2。

| # | 严重度 | 发现 | 源码回查结论 | v2 处理 |
|---|---|---|---|---|
| 1 | 高 | 包根 import 在 overlay 下 TS7016；须 `/client`；G02/G05 精确匹配拦住 `/client` | **实锤**。`upstream-rc4/tsconfig.base.json:357-358` 根映射到 `src`（只有 Host stub `src/index.js`，文件头说明 exports 是 `/client`），`/client` 映射到 `src/client/index.ts`；`packages/client/AGENTS.md` 要求 UI 从 `/client` 导入；`verify-structure.mjs:439-444` 把 3 段以上 `dsh-client-*` 判 `PLATFORM_DEEP_IMPORT`；`verify-platform-contract.mjs:514,553-555` 用完整 specifier 精确比对 `CLIENT_INJECT` | **采纳**：源码 import + 类型统一 `@deepseek-ai/dsh-client-ui-primitives/client`；G02 白名单放行公共 `/client` 子路径；G05 导入校验先剥 `/client` 再比 allowlist（manifest inject 仍裸包名）；tsconfig 加 `../../client/ui-primitives` |
| 2 | 高 | G05 `ANCHORS` 的 dir 映射漏加会 `--platform` 抛错；`PLATFORM_PACKAGES` 不需改；`dsh.client.inject` 是家族 G05 登记而非上游平台契约 | **实锤**。`verify-platform-contract.mjs:69-76` dir 为手写表（只含 5 个包）；`:295-305` 校验 inject 裸包名在 `CLIENT_INJECT`；`:342-350`（protocol 回查）`PLATFORM_PACKAGES` 只约束依赖；`ui-primitives/package.json` 有 `dsh.client.immediately:true`，`web/src/platform.ts:13-20` 把它列入 baseline `PLATFORM_MODULES`；`modules/src/client/system.ts:240-243` 的 `resolveModuleId` 用 `stripClientSuffix` 归一 `/client` | **采纳**：G05 增补 `CLIENT_INJECT`、`ANCHORS` dir 映射与源码标记（`src/client/index.ts` 的 `MarkdownText`、`src/client/markdown/render.tsx` 的 `export interface MarkdownLabels`）；不改 `PLATFORM_PACKAGES`、不写 dependencies；措辞改为“家族 G05 登记/DCR 更新”；`--platform` 真跑 |
| 3 | 高 | `displayBodyText` 在无围栏/空正文时返回原文；frontmatter-only/未闭合截断会把 YAML 送进渲染 | **实锤**。`shared/frontmatter-locate.ts:50-54`：`found===null || found.body.trim()===''` 返回原文；`routes.ts:123-128` `bodyViewOf` 直接使用；`client/models/merge.ts:3,56-57` 已在客户端用 `locateFrontmatterBlock`/`stripBom` 识别 unclosed 场景 | **采纳**：新增纯分类 `classifyDisplayBody(display, truncated)`：`empty` / `frontmatter-only` / `unclosed-frontmatter` / `render`；非 `render` 不进 `MarkdownText`，显示白话提示 + 原文入口；补 frontmatter-only、空正文、超长未闭合夹具；v1“YAML 不会进入渲染”改为“非空有效正文会去 frontmatter；特殊/截断由客户端拦截” |
| 4 | 高 | metadata-only 判定在截断/换行/空行下误报；“完整正文”过强 | **实锤**。`routes.ts:123-128` 先截到 `maxTextGraphemes`（`contract.ts:12` 20,000）再 `displayBodyText`；`diffFacts:141-158` 对 raw 全文做差；`displayBodyText` `body.replace(/^\s*\n/,'')` 吃开头空行；`diffFacts` 返回单 hunk | **采纳**：纯分类 `classifyPreviewPair`：`no-diff`（`hunks.length===0`，沿用现有“这两个版本的正文没有差异。”）/ `same-static`（双侧 `!truncated` 且 `display` 相同且 hunks 非空 → 只提示“两版正文预览相同（差异可能在开头技能信息、换行或空行）；逐行精确差异请看原文。”）/ `same-truncated`（任一截断且 display 相同 → 提示“两版都只预览到前 2 万字，后文可能有差异；请看原文。”）/ `compare`（双侧渲染）；文案不再断言“只改元数据”；截断提示放文档上方；不再说“完整正文” |
| 5 | 高 | `compact` 不适合当前 paper workbench：13px/20、tertiary 灰、标题同字号、代码去色；token bridge 无效/暗色成环 | **实锤**。`ui-primitives/README.md` 写明 default `body`，`compact` 用于 secondary content（13px/20px，全标题 600 同号，段距等）；`MarkdownText.module.css:356-420` compact 文字 `--dsw-alias-label-tertiary`、链接 inherit、代码 `color: inherit !important`；`tokens.css.ts` 暗色 `--evo-ink*` 来自 `--dsw-alias-*`，反向桥接会循环；`tests/client/design-contrast.test.ts` 要求 4.5:1；平台自己的文档面用 `body`（`MarkdownBody.tsx`/`PlanPreview.tsx`/`DetailDocument.tsx`） | **采纳**：改用 `variant="body"`（默认）；**不做 token bridge**；`.evo-md` 只做 `min-width:0; overflow-wrap:anywhere;` 与阅读宽度；如真机截图证明 h1 21px/32px 边距压过 20px 详情标题，再加少量 `.evo-skill-detail .evo-md` 作用域排版覆盖（只调字号/行高/边距/段距，不改颜色、不用 `!important`、不依赖 `data-markdown-variant`），并以截图留证；亮/暗/字号放大/窄屏实测 |
| 6 | 中 | `against===null` 与首版 diff 在当前 UI 不可达；`VersionDiff` 的 `against` 必填数字 | **实锤**。`SkillDetail.tsx:132,140,144` 仅在 `previous!==undefined` 时渲染“与上一版比较”；`SkillDetail.tsx:174` props `against: number`；`routes.ts:254-258` 显式 against 找不到即 NOT_FOUND；`HistoryDiffData.against` 仅 API 可空 | **采纳**：当前 UI 差异必为相邻旧版；预览旧侧用 `d.against !== null` 防御、不把 null 当首版主路径；首版只走“查看这一版正文”（全文预览）；不恢复旧 `diff.first` 入口（用户截图来自 0.69.1；如需首版“整篇新增”对照是另一项 UI 行为变更，列为非目标/待用户确认） |
| 7 | 中 | 差异方案 B 是“整篇对照”不是逐行差异；A 是单段片段不是多 hunk；产品建议 A′ 混合 | **实锤**。`diffFacts` 返回 `hunks: [{path, oldText,newText}]` 单一裁剪片段（`routes.ts:150-158`）；`contract.ts:69-70` 注释说明 common head/tail 裁剪；旧 0.69 `renderedBlocks` 逐 hunk 叠放；A′ 安全片段需定位/围栏/表格/列表/引用上下文判断，复杂且当前只有单段裁剪，收益有限 | **部分采纳 + 明确拒绝 A′ 本轮**：差异预览用 B（上下堆叠整篇正文），开关与文案改名 `原文 | 整篇对照`，说明“不标出改了哪几行；逐行精确差异请看原文”；标为整篇对照而非差异高亮；不实现 A′（复杂度/误判风险；单段片段收益有限；后续若需就地高亮，另立设计并考虑服务端 DTO）。A 不推荐 |
| 8 | 中 | 视觉/交互细节：`旧版/新版` 与 `当前` 冲突、`−/+` 易误解为整篇增删；titles 用 `上一版/这一版`；截断提示放上方；`原文`=display 非 raw；相对链接/图片说明 | **实锤**。`SkillDetail.tsx:135-145` 用“当前”徽标、`与上一版比较`；`VersionBody`/主正文 `<pre>` 是 `display`；`MarkdownText` 相对链接/图片不加载 | **采纳**：侧标签 `上一版 v{against}` / `这一版 v{v}`；整篇对照无 `−/+` 大标记；仅上下堆叠（不做并列）；截断提示置于对应文档上方并说明末尾可能不完整；文案说明开头技能信息/元数据变更只在原文差异可见；相对链接/图片在预览中不加载（非目标）；`omitHtml` 改 `false` 避免静默吞 `<details>/<summary>/<br>`/注释，实测 HTML 夹具 |
| 9 | 中 | flat 测试栈无 React/jsdom；组件/ErrorBoundary 单测无落点；`TEST_META` 限制；overlay vitest 与家族测试不同轨 | **实锤**（评审实测 + 仓库结构）。`tests/client/*` 均为纯模型/字符串测试；`verify-budget.mjs` `TEST_META_RE` 禁止测试出现 gate/scripts 关键词；无 npm devDeps 变化要求 | **采纳**：所有可判定逻辑放纯 `.ts`（分类、labels、模式默认值、8 语 key 断言）在 flat `node --test` 新 spec；组件交互/焦点/截图/ErrorBoundary 回退由隔离 seeded home + rc.4 真实 Chrome CDP 验收；不新增 jsdom/testing-library；ErrorBoundary 实际抛错不做注入式单测，fallback 仅代码审查/真机不触发；契约断言放 G05 脚本与 `--platform`，不写进会触 `TEST_META` 的测试文件 |
| 10 | 中 | `ErrorBoundary` 重复造；现有组件需按 text 重置，fallback 要给源码而非重试 | **实锤**。`client/ui/primitives/ErrorBoundary.tsx:3-13` 存在；`ViewBoundary.tsx:10` 示范 `key` 重置；fallback 是 `fallback(retry)`；确定性异常重试无效 | **采纳**：复用 `ErrorBoundary`；`MarkdownDocument` 外层 `key={text + ':' + lang? + ':' + mode?}`（按正文/版本键）重置；fallback 直接输出 `<pre className="evo-codeblock">{text}</pre>` + 提示，不提供“重试”承诺；仅兜渲染期同步异常，不兜加载/静态 import 失败 |
| 11 | 中 | 冻结账本低估：全部 122 个 client/ui 文件在 `ui-i18n`，`allowedPaths` 为空；不手改 ledger；Phase 1 如加 i18n 已动冻结面 | **实锤**。`packages/scripts/freeze/ledgers.json` 的 scope 含 `SkillDetail.tsx`、`i18n/catalog/target.ts`、`pages.ts`、`styles/extra.css.ts` 等全部 122 个 ui 文件；`check-freeze` 仅遍历账本内路径；`allowedPaths` 空 | **采纳**：Phase 1 仅做契约/G05/tsconfig/inject/build（不碰冻结 UI 文件）；Phase 2 才动 UI/i18n/样式，并统一走 `prepare-release` 的新版本重基线/DCR+独立复核，不手改 ledger；新增文件不触发 freeze 但仍受 G01/design-contrast 约束；样式加进 `extra.css.ts`（已冻结）而非新建 CSS 模块，避免 `design-contrast` 数组漏项 |
| 12 | 低 | G01 实际数字与函数预算：client 7557/10000；`ge80` 28/30；scripts files 29/30；maxSpec 922/1000；shared 2649/2712 仅余 63 | **实锤**（主会话实跑 `verify-budget.mjs --typescript ...`，输出在 `D:\dsh\_lab\upgrade-3080-20261223\budget-node2615.json`） | **采纳**：v2 改用实测；新增函数尽量 <80 行（`PreviewDiff`/`PreviewSide`/`BodyReader`/`ReadingToggle` 小函数，纯逻辑外移）；不新增 shared 文件；不新增 scripts 文件；新测试放新 spec（远小于 1000 行）；client 总预算余 2443 足够 |
| 13 | 低 | `i18n`：旧 `markdown.*` 已有 8 语；新 key 放 `target.ts`（`pagesRows` 后合并会覆盖同名）；需显式 8 语断言 | **实锤**。`CATALOG = {...errorsRows,...targetRows,...pagesRows,...overrideRows}`；旧 0.69 `evolution-skill-history.ts` 有 `markdown.copy/copied/footnotes/code/wrap/unwrap` 8 语；当前 catalog grep 无 `markdown.*`/`reader.*` 冲突 | **采纳**：`markdown.*` 旧 8 语移植；新增 `reader.*` 语义 key 放 `target.ts`；在纯测试里断言 8 语非空与占位符一致；不使用与 `pagesRows` 同名 key |
| 14 | 低 | `refreshFailure`/永久 `content-missing` 错误文案/脚注重复 id/外链图片/`omitHtml` 等边界 | **实锤**。`query.ts:104-107` 保留旧数据并置 refreshFailure；`routes.ts:264-268` content-missing NOT_FOUND；`FailureBlock` 固定“稍后重试”；两篇文档同时有脚注会重复 `id="footnote-label"`；`MarkdownText` 绝对 http(s) 图片直接加载 | **采纳为已知限制/风险**：不扩大本轮 scope；`omitHtml=false` 避免静默吞内容；相对图片/链接不加载写入文档；重复脚注 id/外链图片/永久性错误文案列入风险与后续项；验收记录不覆盖为“已验证” |
| 15 | 低 | 发布 0.77.0 的锁定点：`RELEASE_VERSION`/`FAMILY_VERSION`/contract test、G04 expiry `migrate-v1-e2 expires 0.77.0`、freeze 重基线、G05 注释/anchors 证据、docs、fresh registry | **实锤**。`packages/scripts/_lib/release-common.mjs:23` `RELEASE_VERSION='0.76.0'`；`client/workbench/settings/install-scope.ts:1`；`tests/client/contract.test.ts:16`；`packages/scripts/expiry-registry.json` `targetVersion=0.76.0`，`migrate-v1-e2.expires=0.77.0`；`verify-expiry.mjs:131` `expires <= current` 红 | **采纳**：v2 将“实现/验收”与“发布 0.77.0”分开为独立切片；本轮用户只要求方案审查后才实施，若实施后决定发布 0.77.0，必须同步 G04 续期或退役 DCR、版本锁、manifest、G05 证据、freeze 重基线、docs、CI/fresh registry；若不发布则不动版本锁/expiry；禁止把 0.77.0 发布与实现捆绑假定 |
| 16 | 低 | 范围外仍源码的入口（审批预览 `Approval.tsx:202`、合并正文 `Merge.tsx:175-205`、support 版本）、docs 更新 | **实锤**（product 指出；本会话 grep 确认 `Approval.tsx`/`Merge.tsx` 均为 `<pre>` 类展示；`SkillDetail.tsx:168` support 仅版本列表） | **采纳**：v2 非目标明确列出：审批预览、合并/合并建议正文、support 版本、首版 diff 入口、相对图片/链接；docs/README 列入交付（行为/上限/非目标） |

**未采信/拒绝项**：
- 不采用 `compact`、不采用 token bridge（按 #5 推翻 v1 §4.4；两轮评审一致证据）。
- 不采用 A′ 安全片段混合（本轮）：产品建议作为“更接近旧语义”的可选增强；协议/架构评估 A/A′ 复杂且当前只有单段裁剪、误判风险不低；v2 采用 B 并诚实改名/说明，将“逐行差异高亮/就地渲染”列为非目标。若用户评审明确要求“必须在差异块内渲染”，再单独出 A′ 或服务端 DTO 设计。
- 不采用服务端新增字段（架构 C 方案）：违反本轮“不改服务端/DTO”约束，列为后续 DCR 备选。
- 不采用“运行时 `__dshClientRequire` 查 row”或“自研解析器/加依赖”；不采用 `DetailDocument`。
- 不采纳“先发 0.77.0 与实现捆在一起”的建议：实现/验收与发布分开决策。

## 4. 仍成立/做得好的部分（评审共识）

- 方向正确：复用 rc.4 `@deepseek-ai/dsh-client-ui-primitives` 的 `MarkdownText`；不自研解析器、不引第三方 Markdown、不用 `dangerouslySetInnerHTML`、拒绝 `DetailDocument`（内层滚动/骨架/边框）与旧 0.69 `__dshClientRequire` 隐藏 lookup。
- B 方案复用现有 `history.body` / `q.skillBody` 查询，不改服务端/DTO/数据；`v`/`against` 版本内容不可变，`skill`/`all-data` 失效语义可用；`q.skillBody` 缓存+LRU/失效路径成立（`queries.ts:13-16`、`query.ts:109-149`）。
- 全文默认预览 + 原文切换、差异默认原文、`truncated` 提示、源码始终可达、空正文不渲染空块、切换不写全局 store/不重拉数据、组件局部状态随 `key={selectedRow.name}`/版本子树重置，符合当前 `useQuery`/`useState` 架构。
- 平台能力事实基本准确：`MarkdownText` 导出/props/labels、`body`/`compact` 样式、`omitHtml` 语义、不执行 HTML/不安全协议、绝对 http(s) 图片可加载、相对链接/图片不加载。
- i18n 8 语、无障碍（真 button、`aria-pressed`、组标签、纯文本标记、不设 aria-live）、`omitHtml` 安全考虑、旧行为来源（v0.69.1 `document.ts`/`markdown.ts`，`67c9bfec6` 删除）均核对成立。

## 5. v2 变更清单（对应本评审）

1. 导入改为 `@deepseek-ai/dsh-client-ui-primitives/client`；新增 G02 公共 `/client` 子路径白名单、G05 导入归一化 + `CLIENT_INJECT`/`ANCHORS` dir 映射/源码标记；tsconfig 引用；不改 `PLATFORM_PACKAGES`/不加 dependencies；改称家族 G05 登记/DCR。
2. `compact` → `body`；删除 token bridge；`.evo-md` 仅容器宽度/换行；只在真机截图证明必要时加少量作用域排版覆盖；不动平台颜色/代码着色，不用 `data-markdown-variant`。
3. 新增客户端纯分类：`classifyDisplayBody`（`render`/`empty`/`frontmatter-only`/`unclosed-frontmatter`）与 `classifyPreviewPair`（`no-diff`/`same-static`/`same-truncated`/`compare`）；拦截 YAML/截断未闭合/空正文；元数据提示加截断/相等守卫并改白话；截断提示放文档上方。
4. 差异预览：保留 B；标签改 `原文 | 整篇对照`；侧标题 `上一版 v{against}`/`这一版 v{v}`；仅上下堆叠；不标 `−/+`；说明不标行差异/不完整预览；旧侧用 `d.against !== null` 防御；首版 diff 入口不做（非目标）；A′/服务端 DTO 列为后续备选。
5. `omitHtml` 改 `false` 并加 HTML 夹具验收；相对链接/图片/重复脚注 id/外链图片列为已知限制。
6. ErrorBoundary 复用现有组件 + 按文本/版本键重置，fallback 输出源码 + 提示；不写注入式单测；删除“渲染抛错单测”验收承诺。
7. 测试改为纯函数 flat `node --test` + 真实宿主 CDP 截图；纯逻辑放新 spec，不新增 jsdom/React 测试依赖，不写会触 `TEST_META` 的测试；G05 `--platform` 真跑。
8. 阶段重切：Phase 1 纯契约/G05/tsconfig/inject/build（不碰冻结 UI、不写 i18n）；Phase 2 UI/i18n/样式（冻结面走 prepare-release 重基线/DCR，不手改 ledger；样式进 `extra.css.ts`）；Phase 3 全量门禁 + 隔离 seeded home 真机验收；发布 0.77.0 作为独立切片（G04 续期/DCR、版本锁、G05 证据、freeze、docs、CI/fresh registry），未决定发布则不动版本锁。
9. 预算用实测值（client 7557/10000、ge80 28/30、scripts files 29/30、maxSpec 922/1000、shared 仅余 63）；新函数 <80 行，拆小 `PreviewSide`/`PreviewPair`/`BodyReader`/`ReadingToggle`/`MarkdownDocument`；不新增 shared/scripts 文件。
10. 非目标补全：审批预览、合并/合并建议正文、support 版本、首版 diff 入口、相对图片/链接、逐行渲染 diff 高亮、WYSIWYG；docs/README 更新列入交付；明确“原文”= 已有纯文本/原文 diff 视图（不是 raw `SKILL.md` 全量）。

## 6. 未验证与下一轮

- 本轮未写任何实现代码；未跑 overlay `tsc -b`/client build/真实 3080 宿主；TS7016 与 `/client` 运行时由评审者只读探针/源码推断，实施 Phase 1 必须实跑验证。
- 真实视觉效果（`body` 下 h1 21px/32px 边距与 20px 详情标题、代码块 11px、暗色/字号放大/390 窄屏）尚无截图；v2 已把截图评审列为实施门槛，不能用静态推断代替。
- 待 Round 2 独立评审确认 v2 修订是否消除高/中风险并接受 B 的命名/范围；通过前不进入实施。
