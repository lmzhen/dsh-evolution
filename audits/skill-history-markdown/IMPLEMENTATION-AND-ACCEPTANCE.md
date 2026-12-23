# 技能 Markdown 阅读功能 — 实施与真机验收记录

> **历史说明（2026-12-23 后加）**：本文件记录的是已实现并提交的 `e90dc4f81`（阅读：主正文/历史正文默认 Markdown 预览 + 原文、差异 `原文 | 两版正文`、首版 `整篇新增`）当时的状态。其中 30 项真机截图、默认“原文”、标签“整篇对照/Whole-document view”等**已被后续未发布的“改动预览”设计与实现取代**（正常差异默认“改动预览”，标签 `两版正文`，首版默认“整篇新增”）；旧截图仅作历史证据，不代表当前默认行为。当前设计与验收见 `audits/skill-changes-preview/`。两轮实现均**未发布 0.77.0**，3080 仍运行 0.76.0。

- 日期：2026-12-23（Asia/Shanghai）
- 设计基线：`SKILL-HISTORY-MARKDOWN-DESIGN.md` **v3.1**（Round 1–3 独立评审通过；见 `REVIEW-ROUND-1/2/3.md`、`DCR-READING-01.md`）
- 结论：**功能已落地，在隔离真实 rc.4 宿主 + Chrome 中通过 30 项自动检查（0 失败、0 console error），G01–G07 全 PASS、全量测试 614（613 pass / 1 skip / 0 fail）、freeze 127 条绿。未发布 0.77.0；3080 仍运行原 0.76.0（PID 232160，未重启/未改其 home）。**

## 1. 实现内容

### 1.1 平台接线（G05/G02）

- `packages/evolution/package.json`：`dsh.client.inject` 增列 `@deepseek-ai/dsh-client-ui-primitives`（裸包名，不写依赖/peerDependencies）。
- `packages/evolution/tsconfig.json`：references 增加 `../../client/ui-primitives`。
- `packages/scripts/verify-platform-contract.mjs`（G05）：`CLIENT_INJECT` 增加 `@deepseek-ai/dsh-client-ui-primitives`；`CLIENT_ANCHOR_FILES` 为它登记 `src/client/index.ts` 的 `MarkdownText` 与 `src/client/markdown/render.tsx` 的 `export interface MarkdownLabels`；`ANCHORS` dir 映射补 `client/ui-primitives`；`checkClient`/`checkStatic` 对 `@deepseek-ai/dsh-client-*/client` / `dsh-api-*/client` import 归一化后比对 allowlist；manifest `inject` 仍要求裸包名。
- `packages/scripts/verify-structure.mjs`（G02 R02）：对 `@deepseek-ai/dsh-client-*` 对称放行精确公共入口 `${pkg}/client`（`/src`、`/lib`、`/client/x` 等仍拒）；不新增第二份包注册表。
- 运行期导入统一 `@deepseek-ai/dsh-client-ui-primitives/client`；`build-client` external 保留 `require("@deepseek-ai/dsh-client-ui-primitives/client")`，**未**打包 Markdown/KaTeX/Shiki/micromark；`/client` 经 loader `stripClientSuffix` 归一到包 id；真实 rc.4 宿主 boot 通过。
- 无 `__dshClientRequire` 隐藏 lookup；无新增运行时依赖；`PLATFORM_PACKAGES` 未改。

### 1.2 客户端实现（设计 v3.1）

| 文件 | 作用 |
|---|---|
| `src/client/ui/markdown/reading.ts` | 纯逻辑（无 React/平台运行时 import）：`classifyDisplayBody(display)`（`render`/`empty`/`frontmatter-only`/`malformed-frontmatter`）、`classifyPreviewPair`（`same-static`/`same-partial`/`compare`）、`buildMarkdownLabels(t)`、默认模式常量；仅 type-only 引用 `MarkdownLabels`。 |
| `src/client/ui/markdown/MarkdownDocument.tsx` | 唯一运行时 import 平台 `/client` 的组件：`MarkdownText`（`variant="body"`、`streaming=false`、`omitHtml=false`、`textInteractionSource=false`、不传 `pathImages`/`fileMentions`）+ 复用现有 `ErrorBoundary`（`key={text}` 重置；fallback 直接给源码 `<pre>` + “预览没能显示，下面先显示原文。”）。 |
| `src/client/ui/markdown/ReadingToggle.tsx` | 无状态分段按钮组（`role="group"`、`aria-label`、`aria-pressed`；无 transition）。 |
| `src/client/workbench/pages/SkillDetailReading.tsx` | `BodyReader`（主正文/历史正文，默认预览 + 原文切换；截断提示在预览上方；empty 无切换；frontmatter-only/malformed 不进渲染器；顶部含“收起正文”可选）；`PreviewDiff`（按 `d.against` 分支）；`PreviewPair`（两侧 `useQuery(q.skillBody,{name,v})` 无条件上提；loading/failure 分侧；`classifyPreviewPair` 决策；`.evo-compare-scroll` 有界内滚）；`PreviewSingle`（首版单侧）；`PreviewSide` 纯展示。 |
| `src/client/i18n/catalog/reading.ts` + `i18n/index.ts` | 新增 `reader.*`（17 个）与 `markdown.*`（6 个）8 语文案；在 `CATALOG` 合并；`target.ts`/`pages.ts` 未改。所有非 ja/zh 译文无汉字、占位符一致。 |
| `src/client/workbench/pages/SkillDetail.tsx` | 接入 `BodyReader`、`PreviewDiff`、`ReadingToggle`；`VersionDiff` 支持 `against?: number | undefined` + 顶部工具条（切换 + 收起比较）+ 首版统计/空正文/源文空侧抑制（全 diff）；`SkillHistory` 首版“查看整篇新增”（带 `aria-expanded`）、`list.length < API_LIMITS.maxListLimit` 的渲染侧 `canDiff` 守卫与 stale `openVersion` 清理；移除文末重复关闭按钮。 |
| `src/client/styles/extra.css.ts` | `.evo-md` 容器（`min-width:0; max-width:min(100%,72ch); overflow-wrap:anywhere`）；`.evo-skill-detail .evo-md` 字体校准：h1 18px/650/12/8、h2 16px/12/6、h3 14.5px/10/4、h4–h6 14px、段落/列表/引用 `8px 0`（默认 delta=0；随 `--evo-font-delta` 缩放）；`.evo-reading-bar/.evo-reading-toggle/.evo-reading-option`；`.evo-compare-scroll` `max-height:min(70vh,720px)` 内滚；`.evo-compare-side/title`；无 `!important`/raw hex/`transition`。 |
| `tests/client/reading.test.ts` | 纯 flat `node --test`：分类矩阵（frontmatter-only、非截断未闭合、前导空白/BOM、`--- ` 尾随、正文以 `---` 开头保守边界、恰好 20000 未截断 + 20001 截断、单侧/双侧截断、display 相同/不同、空正文）、labels 形状、8 语非空/占位符/无汉字、默认模式。 |
| `audits/skill-history-markdown/...` | 设计 v1–v3.1、Round 1–3 评审、DCR-READING-01、本记录、`evidence/`（结果 JSON/日志/截图/复现脚本）。 |

### 1.3 与设计的偏差（均记录）

1. 8 语文案放在新文件 `i18n/catalog/reading.ts` 并在 `i18n/index.ts` 合并，而非直接改 `target.ts`（`target.ts`/`pages.ts` 原样；`CATALOG` 合并顺序不变，`i18n.test.ts` 通过）。
2. 代码字号**不覆盖**（设计选择 b）：采用平台 `--dsw-font-markdown-code-block`/用户代码字号设置（默认 11px）；与原文 `<pre>` 12.5px 的差异列为已知差异，未声称校准。
3. `check-freeze` 重基线按路径 A（未发布）：新增 5 文件入 `ui-i18n`，账本 127 条（`ui-i18n` 82），`allowedPaths={dcr:"DCR-READING-01",paths:[]}`；`scope.version=0.76.0`；未改版本锁/`expiry-registry.json`/`gen-registry.json`。

## 2. 构建与门禁（overlay：`D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`）

- `ci-overlay.mjs --no-clean`：family aliases 17，`platform_line=0.3.0-rc.4`，overlay packages `evolution,evolution-all,evolution-host`。
- `build-lib.mjs --root <overlay>`：gen（24 locale+2 patch+registry，version 0.76.0）、`tsc -b evolution evolution-all evolution-host`（含新 `client/ui-primitives` reference，0 错）、tsdown、build-client 全部成功。
  - 产物 `lib/client.js`：791,615 B（body 791,364 B）；包含 `dsh-client-ui-primitives/client` external；**未包含** katex/shiki/micromark（`false`）。
- **G01–G07（overlay、live platform anchors、TypeScript AST）**：`run-gates.mjs --only G01,G02,G03,G04,G05,G06,G07` → **overall PASS exit 0**；证据 [evidence/gates-G01-G07.json](./evidence/gates-G01-G07.json)：
  - G01 verify-budget PASS：client **7830/10000**（原 7557）；`ge80` 28/30（未新增 ≥80 行函数）；scripts 29 files / 7404 lines；新 spec <1000；shared 2649/2712 未增；src.maxFile 598/600 未动；1 pending 项为既有文档预算 PENDING。
  - G02 verify-structure PASS；G03 verify-generated PASS；G04 verify-expiry PASS。
  - G05 verify-platform-contract PASS：`platform anchors platform-source (12 live checks)`（原 11，新增 ui-primitives）；rows 12/8；client envelope=true。
  - G06 verify-parity PASS：259 implemented / 95 deleted / 0 pending / 0 violation。
  - G07 verify-mutations PASS：25/25 anchors killed（60.3s）。
- **全量测试（overlay）**：`node --test "packages/evolution/evolution/tests/**/*.test.ts"` → **614 tests：613 pass / 1 skip / 0 fail**（0.76.0 基线 610 + 新 `reading.test.ts` 4 tests）。flat 仓库缺平台依赖，全量测试在 overlay 运行（既有约定）；纯 `reading.test.ts` 在 flat 亦通过（10 tests 含 i18n/design-contrast）。
- **冻结/资产**：`check-freeze.mjs` → `checked 127, changed [], missing [], approved []` exit 0；`check-assets.mjs`（`DSH_EVOLUTION_TYPESCRIPT=<overlay>/node_modules/typescript/lib/typescript.js`）通过；`freeze/ledgers.json` 修改见 DCR-READING-01 与 [evidence/freeze-rebaseline-log.json](./evidence/freeze-rebaseline-log.json)。
- **未跑/不适用**：G08–G12 为发布门禁（需要 release dist/evidence/tag/registry/fresh 输入），本轮未发布 → 未运行，不声称通过；doc-links 未单独在 gate step 运行（`--only` 过滤），新增 docs 仅普通反引号文本，无新相对 Markdown 链接；发布前按 v3.1 Phase 4 路径 B 一次性补齐。

## 3. 隔离真实宿主验收（rc.4 + Chrome CDP）

- 环境：克隆 3080 home 的 SQLite 一致性快照（`VACUUM INTO`）到 `D:\dsh\_lab\reading-accept-20261223\home`；不修改源 home；全局 rc.4 CLI（`@deepseek-ai/dsh@0.3.0-rc.4`）；端口 `127.0.0.1:3127`（验收后已停止，端口释放）；Chrome headless=new 1440×900（CDP driver-owned，lab profile），另有 800×900 / 390×844 窄宽检查。
- 本地插件：在 overlay 用 `prepare-release.mjs --scope @lmzhen --version 0.76.0`（仅本地、不发布）打包出 `lmzhen-dsh-evolution-0.76.0.tgz` 等 3 个 tarball；把 runtime tarball 解到克隆 home 的 `profiles/web/node_modules/@lmzhen/dsh-evolution`（client id/bundle 名均为 `@lmzhen`）；-all/-host 保持 0.76.0 安装；**未修改 global npm 插件、未触碰 3080 home/profile**。
- 种子（5 技能，经 Vault/TxPlan 原生写入，非手改 DB）：`reading-demo`（9 版本：首版富 Markdown、纯新增、仅元数据、frontmatter-only、未闭合、超长 A、超长 B、whitespace-only、最终富 Markdown）、`reading-insert`（2 版本：同 frontmatter 纯追加）、`reading-partial`（2 版本：同 frontmatter、两侧截断且前 20k 相同）、`reading-long`（单版本 >20k）、`reading-edge`（frontmatter-only 当前）。脚本见 [evidence/scripts/](./evidence/scripts/)。
- 自动验收：**30 项检查全部 ok，0 失败、0 console error/exception**（[evidence/acceptance-results.json](./evidence/acceptance-results.json)、[evidence/acceptance-run.log](./evidence/acceptance-run.log)）；截图在 [evidence/shots/](./evidence/shots/)。
  - **主正文预览**：`.evo-md` 渲染 h1 `发布前核对`、h2、表格、fenced 代码（Shiki 高亮）、引用、脚注；`<details>` 作为字面文本显示且 DOM 无 `<details>` 元素；相对链接保持文字、外链正常；`原文` 切换为去 frontmatter 的 `display`，0 额外请求；按钮 `aria-pressed` 正确。
  - **字号/校准（桌面）**：h1 18px/25.2、h2 16px/22.4、详情标题 20px；`.evo-md` 宽度在 1440 约 600–616px；与 paper UI 层级/间距协调（截图 01）。
  - **长正文**：`reading-long` 默认预览，上方提示 `只显示前 19946 / 共 27628 字；后面的内容这里看不到。`；渲染 h1/正文；9,000+ 字长正文挂载 `longtask` 记录 52–54ms；未观察到 >1s 长任务。
  - **frontmatter-only/空正文**：`reading-edge` 主正文显示“这一版没有可预览的正文；请查看原文。”、`.evo-md` 不存在、切换保留、原文显示 raw YAML；`reading-demo` v5（frontmatter-only）与 v6（未闭合）在全文/对照中均不进入 `MarkdownText`；未截断未闭合/前导空白/BOM 等由纯测试矩阵覆盖。
  - **首版 diff**：`查看整篇新增`（带 `aria-expanded=true`）；源文统计 `这是第一版，整篇都是新增：+36 / −0 行`、`.evo-del=0`、`.evo-add=36`（无幽灵空删除行）；`整篇对照` 单侧 `这一版 v2`、`reader.firstVersionNote`、`role=region`/`aria-label=整篇对照`/`tabindex=0`；工具栏含 原文/整篇对照/收起比较。
  - **正常纯新增**：`reading-insert` v14 vs v13：源文 `+4 / −0 行`、`del=0`、`add=4`；整篇对照两侧 `上一版 v13`/`这一版 v14`、2 个 `.evo-md`、说明含“不标出改了哪几行”；首次对照新增 2 个 `history.body` 请求；切回原文再切回对照新增 0 请求（缓存复用）。
  - **仅元数据**：`reading-demo` v4 vs v3：源文 +1/−1（description）；整篇对照显示 `两版正文预览相同（差异可能在开头技能信息、换行或空行）…`，不重复渲染（`.evo-md=0`）。
  - **frontmatter-only / malformed 混排**：v5 vs v4：旧侧渲染、新侧 noRenderBody；v6 vs v5：两侧均 noRenderBody、`.evo-md=0`、YAML 不进渲染；v7 vs v6：旧侧 noRenderBody、新侧超长渲染（截断提示在文档上方），对照区 `clientHeight 559 / scrollHeight 17276`。
  - **same-partial**：`reading-partial` v16 vs v15：两侧超 20k、前 20k 相同 → `至少一版只显示到预览上限，两版预览相同…`、仅渲染新版一侧（`.evo-md=1`、`.evo-compare-side=1`、`这一版 v16`）、警告 `只显示前 19947 / 共 23010 字…`。
  - **空侧**：whitespace 版本 v9 vs v8：旧侧长文渲染、新侧 `这一版没有正文。`；`md=1`、`noBody=1`、两侧并存。
  - **长对照有界滚动与收起**：对照区 `max-height:561.4px`（min(70vh,720px)）、`overflow-y:auto`、`role=region`；20k 长文 `clientHeight 559 / scrollHeight 20563`，内部 `scrollTop=20004` 时顶部工具条仍 `top=64..94` 在视口内；下一版本行存在可达；短对照（reading-insert）工具条 `top=217..246` 可见、无内滚。
  - **历史全文**：v4 的 `查看这一版正文` 默认预览渲染（`.evo-md`、原文/预览、`收起正文` 在顶部工具条）；切原文显示 `# 发布前核对…`（无 frontmatter）；v5 frontmatter-only 显示 noRenderBody、无 `.evo-md`。
  - **窄屏**：800×900 桌面窄宽：主预览 `docScrollWidth=800`、workbench 744（client 744）、detail 56..795，无横向溢出；390×844 捕获（宿主切回移动端首页前）：`docScrollWidth=390`、workbench 390、detail 0..385、无溢出、渲染/切换正常；390 对照 `md=1/sides=1/scroll 589/823/overflow=false/region=region`。清理后的 390 主预览截图见 [evidence/shots/14-narrow-390-main.png](./evidence/shots/14-narrow-390-main.png)；800 主/对照见 `14-narrow-800-main.png`、`14b-narrow-800-compare.png`。**已知环境行为**：DSH Web shell 在 390 宽度下随后会切回移动端首页（宿主响应式布局，非插件错误）；插件自身的窄宽布局在呈现时无横向溢出。
  - **暗色**：`body[data-ds-dark-theme]` 下 body 背景 `rgb(21,21,23)`、正文/标题 `rgb(249,250,251)`；截图 15（平台 + `--evo-*` token 跟随暗色，未覆盖颜色）。
  - **字号放大模拟**：`body --dsh-content-font-size=16px` → 插件 docFont 16px、h1 20.3px、h2 18px、详情标题 22.5px（h1 < 标题、无横向溢出）；平台 body 16px 同源缩放；截图 16。
  - **请求/缓存**：验收期间 query ops：overview 1、history.skills 1、skills.detail 5、history.versions 5、history.diff 8、history.body 12；对照首次 2 请求、切换复用 0 请求；主正文原文切换 0 请求。无 `history.body` 用 `v:0` 的无效请求。
- 验收后：精确 PID 停止 3127 宿主；确认 3127 释放；3080 仍 PID 232160 监听、未重启/未改其 home；桌面端未动。

## 4. 已知限制与未验证（诚实边界）

- **3080 当前仍运行旧 0.76.0 代码**：本功能只在隔离 3127 真实宿主验收；3080 未升级/未重启；要上线需 0.77.0 发布路径 B + 升级（见 DCR-READING-01 §4）。v0.76.0 tag 未移动；未发布 npm。
- **未跑 release 门禁 G08–G12**、无 0.77.0 发布证据/fresh registry/3080 升级验收；发布前需按 v3.1 Phase 4 全量执行（含 root+3 包 bump、flat 树 `gen.mjs`、`targetVersion=0.77.0` + `migrate-v1-e2.expires=0.78.0`、ledger 0.77.0、G05 证据、CI/fresh/3080）。npm 发布需用户指纹批准。
- 整篇对照**不是逐行差异渲染**（不标改动行）；原文/对照上限各 20,000 字素、原文 diff 40 行/20,000 字符；不实现 A′ 片段渲染/服务端 DTO；首版入口在 200 条版本窗口不显示（窗口限制）。
- 平台亮色链接 4.23、代码底 4.05，亮色 Shiki constant 4.02/注释 3.18/字符串 3.30/参数 3.43/关键字 4.42（低于 4.5）为已知平台配色限制；暗色 Shiki ≥6.9；正文主色 18.90/17.45 与 evo chrome 通过。未覆盖平台颜色/代码着色；代码字号平台默认 11px vs 原文 12.5px 为已知差异。
- 外链 http(s) 图片会自动加载（隐私面）；相对链接/图片不加载；HTML 按字面显示；两篇文档同时脚注的重复 `id` 为无效 HTML（无页内跳转消费）；DOM 标题 h2→h3→h1 跳级；`refreshFailure`/永久 `content-missing` 错误文案沿用现状；未对真实 >2 万字非法 frontmatter/历史数据做全量抽样（用种子边界夹具验证）。
- 390 宽屏下 DSH shell 随后会切回移动端首页（宿主行为）；插件窄布局仅在 shell 呈现工作台时验证；未在真实桌面端/移动 App 上验收；桌面端/3080 未做发布后升级验收。

## 5. 关键证据索引

- [evidence/acceptance-results.json](./evidence/acceptance-results.json)（30 项自动检查原始结果）
- [evidence/acceptance-run.log](./evidence/acceptance-run.log)
- [evidence/gates-G01-G07.json](./evidence/gates-G01-G07.json)
- [evidence/budget-reading.json](./evidence/budget-reading.json)
- [evidence/freeze-rebaseline-log.json](./evidence/freeze-rebaseline-log.json)
- [evidence/narrow800-results.json](./evidence/narrow800-results.json)、[evidence/narrow390-results.json](./evidence/narrow390-results.json)
- [evidence/shots/](./evidence/shots/)（01 主预览、02 原文、03 长正文、04 边缘 frontmatter、05 首版对照、05a 首版原文、06 纯新增对照、06a 纯新增原文、07 仅元数据、08 frontmatter 对照、09 malformed 对照、10 长文对照、11 same-partial、12 空侧、13 历史正文预览、14/14b 窄宽、15 暗色、16 字号放大）
- [evidence/scripts/](./evidence/scripts/)（真实宿主种子、CDP 验收、截图、冻结重基线脚本；均从 lab 复制，无 token）
- 设计/评审：[SKILL-HISTORY-MARKDOWN-DESIGN.md](./SKILL-HISTORY-MARKDOWN-DESIGN.md)、[REVIEW-ROUND-1.md](./REVIEW-ROUND-1.md)、[REVIEW-ROUND-2.md](./REVIEW-ROUND-2.md)、[REVIEW-ROUND-3.md](./REVIEW-ROUND-3.md)、[DCR-READING-01.md](./DCR-READING-01.md)
