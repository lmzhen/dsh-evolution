# 技能 Markdown 阅读设计 — 独立评审 Round 3 记录

- 评审对象：`SKILL-HISTORY-MARKDOWN-DESIGN.md` **v3**（基线 `evolution-1.0` @ `41a263c37`，平台 `0.3.0-rc.4`）
- 评审方式：3 个**新开的**上下文独立子智能体（`subagent`，非 fork；未复用 Round 1/2 评审者），只读源码；透镜为协议/可落地性与发布、架构/替代方案/复杂度、产品/语义/视觉/发布。
- 评审时间：2026-12-23 18:20–18:31（Asia/Shanghai）
- 结论：**架构 `sound`；协议 `sound with fixes`（3 个局部中项，实施前落文/落签名）；产品 `adopt with changes`（4 个局部中项，明确“落回 v3.1 后可进入实施，无需再开评审轮”）**。无高、无 `reject`。主会话逐条回查后把修正写回 **v3.1**（见 §3），审查通过，可进入实施。

## 1. 三位评审结论

| 评审者 | 透镜 | Verdict | 一句话结论 |
|---|---|---|---|
| review3-protocol | 协议/可落地性/发布 | `sound with fixes` | 无架构/数据/协议阻断，**可进入实施**；3 个中项需先落文：`classifyDisplayBody` 未使用形参在 overlay TS6133、路径 B 漏 `gen-registry.json`/根 `package.json` 的 bump、空串抑制的作用域与“正常 diff 两侧非空”假前提 |
| review3-architecture | 架构/替代方案/复杂度/可维护性 | `sound` | 未发现未解决的高/中实锤，**可进入实施**；6 个低项（首版空正文、窗口守卫渲染侧、G02 `/client` 注释范围、fallback console.error 口径、代码字号 token 消费点、72ch 观感） |
| review3-product | 产品/语义/视觉/发布 | `adopt with changes` | 无高；4 个局部中项（纯新增/纯删除空侧行、代码字号 token 链写错、`markdown.*` 不在当前 catalog、标题上限与字号放大冲突）；落回 v3.1 后可进入实施，无需再开评审轮 |

## 2. 评审原文要点（归档摘录）

### review3-protocol
- **M1**：v3 §7.1 `classifyDisplayBody(display, truncated)` 保留未用形参，overlay `tsconfig.base.json:24-25` 开 `noUnusedLocals`/`noUnusedParameters`，`tsc -b` 报 TS6133；改为单参 `classifyDisplayBody(display)` 或 `_truncated`。也证明 Phase 1 必须实跑 overlay `tsc -b`。
- **M2**：路径 B（0.77.0）bump 清单漏 `gen-registry.json` 与根 `package.json`：`gen.mjs:204,246,265-266` 从 `packages/evolution/package.json` 读版本写 registry；`verify-generated.mjs:177-184` G03 直接 `gen.mjs --check`；`build-lib` 第一步在 overlay 自动 `gen.mjs`，若 flat 树没重生成会出现“CI 绿但 tag 树 registry 仍旧 0.76.0”；`verify-platform-contract.mjs:357-360` 锁 root `package.json` 版本 == family 版本。修正：bump 后在 **flat 树**跑 `node packages/scripts/gen.mjs` 并用 `--check` 确认；root + 3 包同 bump。
- **M3**：`diffFacts` 纯插入/纯删除会一侧 oldText/newText 为空（before `A\nB`→after `A\nX\nB`：oldRegion=[], newRegion=['x']）；现行 `SkillDetail.tsx:181` 对空串 `split('\n')` 会输出幽灵 `- ` 行；v3 只在首版条目禁空行并写“正常 diff 两侧非空”是假前提，且与“原文默认与现有行为一致”验收冲突。修正：对**所有** diff 抑制空侧行（`oldText===''` 不出 `- `、`newText===''` 不出 `+ `），删掉假前提，补正常版本纯新增/纯删除夹具；首版 raw 为空时优先首版空正文/统计，不落入“这两个版本的版本没有差异”文案。
- 低 L1：当前 catalog `markdown.*` 0 命中，旧 0.69 才有；“已有 8 语”是旧版本事实，必须随 `reader.*` 写入 `target.ts`，否则 `i18n.test.ts` missing/raw key 红。
- 低 L2：仓库无 DCR 登记处，`allowedPaths.dcr` 是自由字符串、`check-freeze` 不校验；路径 A 的 DCR 需在 audit 文档留真实记录；重基线先例 `8be4c3c51` 在 pkg 0.74.0 下把 ledger 重基到 `scope.version=0.74.0`、`allowedPaths.paths=[]`（无脚本要求 ledger 版本==RELEASE_VERSION）；路径 B 必须打 tag 前提交新 ledger。
- 已核对成立：`/client` 全链路、运行期 id 归一、G05/G02/G07/G08 消费面、tsconfig reference 路径、分类/截断/首版窗口/缓存、预算、G04 续期 0.78.0；未实跑项见风险。

### review3-architecture
- Verdict `sound`（可进入实施）；6 个低项：
  1. 首版恰空正文：`diffFacts('','')` → hunks=[]，v3 先判 hunks 空显示“这两个版本…”对首版不成立；`d.against===null` 优先分支（首版统计/空正文），非首版才用“这两个版本…”。
  2. 首版入口 200 守卫只守按钮未守渲染路径：`openVersion` 是持久 UI 状态，若指向 200 窗口最旧行且 `list.length>=200`，无 against 会让服务端返回 `against:null`，UI 误称首版；仅当 `previous===undefined && list.length<200` 才渲染无 against 的 `VersionDiff`，否则忽略/清掉该 openVersion。
  3. G02/G05 放行 `${pkg}/client` 范围略宽于“该包确有公共入口”；运行时 `resolveModuleId` 剥 `/client` 归一，不构成白名单绕过；规则注释明确“`dsh-client-*` 插件包统一以 `/client` 为公共入口”，不建第二注册表。
  4. fallback 路径 `ErrorBoundary.componentDidCatch` 固定 `console.error('evolution-ui: view render failed', …)`；真机验收“无 console/runtime error”应排除 fallback 夹具中该条预期日志。
  5. 代码字号：`--dsh-code-font-size` 在 `body` 上已解析为 `--dsw-font-markdown-code-block`（`gradient-shadow-text.css:56-63,170`），`.evo-md` 局部设 `--dsh-code-font-size` 不生效；`CodeBlock.module.css` 未找到正文消费该变量的规则。须二选一并写死，不留“若…否则记录”。
  6. `72ch` 在 14px 约 500px，比现 `<pre>` 窄很多；截图评审看观感而非只看不溢出。
- 已核对成立：`/client` 链、G05/G02 最小改动、B/B′/A′ 取舍、首版窗口守卫方向、组件/hooks/ErrorBoundary、API 形状、i18n 无冲突、冻结/发布两路径、`--evo-fs-*` 默认值等；`src/client/markdown/MarkdownText.tsx:189` 是文档描述路径误差（ANCHORS 不引用该文件）。

### review3-product
- **M1**：纯新增/纯删除的原文空侧幽灵行（同 protocol M3）；首版空正文分支需优先。
- **M2**：代码字号 token 链写错（同 architecture 5）；二选一：覆盖 `--dsw-font-markdown-code-block`（会覆盖用户代码字号设置）或**不覆盖、接受平台 11px、列为已知差异**；验收补 computed style 核对。
- **M3**：`markdown.*` 当前 catalog 零命中（同 protocol L1）；6 个旧 key + 新 keys 一起迁入 `target.ts`；新纯测试断言 8 语非空/占位符/非 ja、zh 无汉字。
- **M4**：标题上限与字号放大冲突：`--evo-fs-18=calc(18px+delta*1.15)` 等在 16px/18px 正文时 h1=20.3/22.6，按 v3 §11 字面上限与“字号放大”不能同时通过。修正：上限指**默认字号 delta=0**；放大时随 `--evo-font-delta` 同源缩放，只要求 h1 < 详情标题 `--evo-fs-20` 且不溢出；不再要求放大后 ≤18px。
- 低：文案去术语（`noRenderBody` = “这一版没有可预览的正文；请查看原文。”；`renderFallback` = “预览没能显示，下面先显示原文。”；`firstVersionNote` 改“这里从头显示这一版正文（超过上限只显示前一部分）…”，若该侧 `noRenderBody` 则不显示整篇说明）；亮色 Shiki `--shiki-token-constant #1c7ed6` 4.02:1 漏列；暗色 Shiki ≥6.9:1 非 ≥7；首版按钮也带 `aria-expanded`；硬编码 200 用 `API_LIMITS.maxListLimit` 或具名常量；`VersionBody` “收起正文”文末可同样置顶（可选，v3.1 采纳以对称）；390 宽表需真实触摸/键盘焦点验证，不只看静态截图；外链 http(s) 图片自动加载要在文档明确写“会加载外链图片”。
- 已核对成立：B 与旧行为关系（旧 0.69 也是上下叠放、无逐行高亮；B 只是整篇替换片段，避开半截围栏/YAML）、**B 语义与首版入口作为设计决定可接受，无需另行用户确认**（交付时必须对用户明说：整篇上下对照、不标改动行、逐行看原文；要在改动附近渲染需另立 A′/服务端方案）、首版入口源码前提、截断语义、YAML 分类闭环、视觉接入可行、i18n/Labels、发布/冻结两路径无漏项；未实测项列风险。

## 3. 主会话源码回查与 v3.1 采纳表

| # | 严重度 | 发现 | 回查结论 | v3.1 处理 |
|---|---|---|---|---|
| 1 | 中 | `classifyDisplayBody` 未使用 `truncated` 形参 → overlay TS6133 | **实锤**：overlay `tsconfig.base.json:24-25` 开 `noUnusedParameters`；`packages/tsconfig.pkg.json` 继承；`build-lib.mjs:86-88` `tsc -b` | `classifyDisplayBody(display: string)` 单参；删除“保留参数”描述；验收/测试同步；Phase 1 实跑 overlay `tsc -b` |
| 2 | 中 | 空侧幽灵行：纯新增/纯删除普通 diff 也会出现空 `- `/`+ `；v3 “正常 diff 两侧非空”假前提 | **实锤**：`routes.ts:148-149` 纯插入 `oldRegion=[]` → `oldText=''`；`SkillDetail.tsx:181` `split('\n')` 得 `['']`；与统计 `−0` 矛盾 | **对所有 diff** 抑制空侧行：`oldText===''` 不出 `- `、`newText===''` 不出 `+ `；删除假前提；原文其他行为保持；验收改为“原文行级内容/顺序不变，仅修复空侧幽灵行（首版/纯增/纯删）”；补正常纯新增/纯删除夹具 |
| 3 | 中 | 首版空正文 `hunks=[]` 落“这两个版本…”错误文案；首版入口 200 守卫未守渲染路径 | **实锤**：`diffFacts('','')` hunks=[]；`openVersion` 持久，`list.length>=200` 最旧行无 against 会得 `against:null` 被误称首版 | `VersionDiff` 渲染按 `d.against===null` 优先：首版空正文显示 `reader.noBody`（“这一版没有正文。”）或首版空状态，不显示“两个版本”；仅当 `previous===undefined && list.length<200` 才渲染无 against 的 `VersionDiff` 与首版按钮；`list.length` 用 `API_LIMITS.maxListLimit`；持久 `openVersion` 指向不可判行时忽略/清掉；首版按钮同样 `aria-expanded` |
| 4 | 中 | 路径 B 漏 `gen-registry.json`/根 `package.json` bump → 半 bump | **实锤**：`gen.mjs:204,246,265-266`、`verify-generated.mjs:177-184`、`build-lib.mjs:11-12` overlay 自动 gen、`verify-platform-contract.mjs:357-360` root 版本锁 | 路径 B 清单补：root `package.json` + 3 子包同 bump；bump 后在 **flat 树**运行 `node packages/scripts/gen.mjs`；`gen.mjs --check`/G03 在 flat 树绿后才提交/打 tag；`gen-registry.json` 一并提交；记录到 Phase 4/验收 |
| 5 | 中 | 代码字号 `--dsh-code-font-size` 局部覆盖不生效；token 链 | **实锤**：`gradient-shadow-text.css:56-63,170` 在 body 解析 `--dsw-font-markdown-code-block`；`.evo-md` 覆盖 `--dsh-code-font-size` 不重算；`CodeBlock.module.css:10,79` 消费 `--dsw-font-markdown-code-block` | **选择 (b)**：不覆盖代码字号；尊重平台 `--dsh-code-font-size`（默认 11px）与用户字号设置；将“当前 `<pre>` 12.5px → 预览平台 11px（默认）”列为已知差异；验收用 computed style 记录实际值；不写“代码字号必做校准” |
| 6 | 中 | `markdown.*` 不在当前 catalog；“旧 0.69 已有 8 语”是旧版本事实 | **实锤**：当前 `i18n/catalog/*` 对 `markdown.` 零命中；旧 0.69 `evolution-skill-history.ts` 有 8 语；缺 key 会 raw key | §2.8 改为“当前 1.0 catalog 无 `markdown.*`/`reader.*`；旧 0.69 有 6 个 `markdown.*` 8 语值，迁移/重写并逐语核对”；`target.ts` 新增全部 reader + 6 个 markdown keys；纯测试断言 8 语非空/占位符/非 ja、zh 无汉字 |
| 7 | 中 | 标题数值上限与字号放大冲突 | **实锤**：`--evo-fs-18/14-5/20` 随 `--evo-font-delta` 缩放；16px/18px 正文时超 18/16/14.5 | 上限明确为**默认字号 delta=0**；放大时随 `--evo-font-delta` 同源缩放，只要求 `h1 < --evo-fs-20` 详情标题、不溢出；验收按默认/放大两种口径分别判 |
| 8 | 低 | 文案“渲染/排版”自相矛盾、`firstVersionNote` 在 noRenderBody 时仍说显示整篇 | **实锤** | `noRenderBody`=“这一版没有可预览的正文；请查看原文。”；`renderFallback`=“预览没能显示，下面先显示原文。”；`firstVersionNote`=“首版整篇都是新增；这里从头显示这一版正文（超过上限只显示前一部分）；逐行差异请看原文，改动超过上限时也只显示前一部分。”；`PreviewSingle` 分类非 render 时只显示 `noRenderBody`，不显示整篇说明 |
| 9 | 低 | 对比度清单漏 `--shiki-token-constant #1c7ed6` 4.02:1；暗色 Shiki ≥6.9 非 ≥7 | **实锤**（评审实测 + shiki.css 核对） | 已知限制列表补：亮色链接 4.23（代码底 4.05）、Shiki constant 4.02、注释 3.18、字符串 3.30、参数 3.43、关键字 4.42；暗色 Shiki ≥6.9；不覆盖颜色，不声称全 AA |
| 10 | 低 | 首版按钮 `aria-expanded`、`200` 硬编码、`VersionBody` 收起按钮文末、390 宽表 hover、外链图片自动加载 | **实锤/合理** | 首版按钮带 `aria-expanded`；`list.length` 用 `API_LIMITS.maxListLimit`；`VersionBody` 的“收起正文”同样放顶部工具行（与 `收起比较` 对称，移除文末重复）；390 验收用真实触摸/键盘焦点（或等价的非 hover 路径）；docs 写明“外链 http(s) 图片会自动加载”；`G02` 注释写清 `/client` 是 `dsh-client-*` 公共入口（不建第二名单）；fallback 验收排除预期 `console.error`；`72ch` 观感截图评审；首版空正文夹具 |
| 11 | 低 | G02 `/client` 放行范围略宽；fallback 预期 console.error；代码字号/宽度低项 | 已纳入 #5/#9/#10 | 规则注释明确 `/client` 仅公共入口；不追求对未发布 `./client` 的包在 G02 建第二名单（运行时无注册即失败，G05 管包白名单）；验收口径写明；`72ch` 初值截图定值 |

**架构 `sound`，协议 `sound with fixes` 的三项与产品四项均为局部中项；主会话已按上表全部落回 v3.1，无未解决高/中实锤；产品明确“落回 v3.1 后可进入实施，无需再开评审轮”。审查通过，进入实施。**

## 4. 仍然成立/做得好的部分

- `/client` 导入链、G05/G02/ANCHORS/tsconfig reference、无隐藏 lookup/第二注册表；B 为当前约束下最优诚实选择；首版入口源码前提（`q.skillDiff` 可选 against、首版 `against:null`、`list.length<200` 窗口守卫）成立；截断/displays 分类、YAML 分类闭环、`omitHtml=false`、ErrorBoundary 复用/key、`body` + 受控校准数值、纯函数 flat 测试 + 真机验收、冻结/发布两路径结构均成立。
- B 语义与首版入口作为设计决定可接受（product 明确无需另行用户确认）；交付时须用一句话对用户说明：“版本差异新增的是整篇上下对照，不标改动行；逐行差异看原文；想在改动附近渲染需另立 A′/服务端方案。” 本审计将遵守。
- 未验证/风险：真实 `/client` 装载、G05 `--platform`、G06/G07、client bundle external、overlay `tsc -b`、真机视觉/长文耗时、真实边界数据（>2 万字/非法 frontmatter/空正文/60 行改动/8k 对照/纯增纯删）、fresh registry/3080 升级——按 Phase 1–3 逐项实跑留证，不推断代替。

## 5. 结论与下一步

- Round 3 结论：**审查通过（v3.1）**；无阻断项；进入实施。
- 实施顺序：Phase 1（平台接线/G05/G02/tsconfig/inject + overlay tsc/build + 真机 boot）→ Phase 2（reading.ts/纯测试、组件/UI/i18n/样式、首版、真机截图/长文计时、冻结 DCR/重基线）→ Phase 3（全量门禁/真机验收/文档）；发布 0.77.0 作为独立 Phase 4（若决定发布，按 v3.1 路径 B 全套 bump + gen-registry flat 树重生成 + G04 expiry 续 0.78.0 + ledger 0.77.0 + CI/fresh registry/3080）。
