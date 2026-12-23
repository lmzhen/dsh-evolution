# 版本差异「改动预览」— 实施与真机验收记录

> **0.77.0 收口说明（2026-12-23）**：本文件记录 0.77.0 发布前的实施与候选验收（28/28 为 flip 前 0.76.0 本地候选，longtask 当时为空样本；624 tests / G01–G07 对应 flip 前提交）。独立审查后的清理、最终树门禁与 29/29 真机验收（真实 PerformanceObserver）见 `audits/0.77.0/RELEASE-EVIDENCE.md`、`audits/release-0.77.0/CLEANUP-ADJUDICATION.md`；下列历史计数（如 38 key、18846/18852、624 tests）以新证据与 `docs/features.md` 为准。

- 日期：2026-12-23（Asia/Shanghai）
- 设计基线：`CHANGES-PREVIEW-DESIGN.md` **v3.3**（Round 1–3 全轮 + Round 3 delta + v3.2 delta 回帖；见 `REVIEW-ROUND-1/2/3.md`、`REVIEW-CLOSURE.md`）
- 结论：**功能已落地并通过隔离真实 rc.4 宿主 + Chrome 真机验收：28/28 项通过、0 console/runtime error、0 横向溢出；全量测试 624（623 pass / 1 skipped / 0 fail）；G01–G07 全 PASS（G05 在 `DSH_EVOLUTION_PLATFORM` 下 12 live checks；G07 25/25 killed）；budget / freeze 130 / check-assets 全绿。未发布 0.77.0；3080 仍为原 PID 232160、0.76.0，未重启/未改其 home；隔离宿主 3127 已停。**
- 代码与文档已提交推送：实现 `562fae32c`（默认未翻转，`{normal:'source', first:'source'}`）+ 独立默认 flip `e7c7e59c9`（`{normal:'changes', first:'new'}`；回滚 `git revert e7c7e59c9` 即回旧默认，改动预览 tab 仍可选）。本文件与验收结果对应最终树 `e7c7e59c9`。

## 1. 实现内容

### 服务端/共享（纯域，无新依赖/路由/op）

| 文件 | 变更 |
|---|---|
| `src/shared/contract.ts` | 新增 `ChangeKind`/`ChangeFocus`/`HistoryMetaChange`/`HistoryChange`/`HistoryChangesData` DTO；`HistoryDiffData.changes?` |
| `src/shared/frontmatter-block.ts` | `StrictFrontmatterValues.root`（空块/YAML null → `{}`；成功分支带根映射） |
| `src/shared/skilldoc.ts`（不在冻结账本） | `SkillDoc.strictRoot` |
| `src/domain/history-changes/scan.ts` | 保守片段器（空行分段 + 围栏/缩进代码/数学/HTML/脚注保护 + 列表内容列栈/B1、脚注空行接列表/B2）；`lineFacts`/`positionsFor`（HTML type1–7、setext 段首定义跳过、段首连续 ATX 取末、heading-only、路径保留叶、`C#`）；`stripHeading` |
| `src/domain/history-changes/probe.ts` | 引用/HTML 探针与掩码（代码/围栏/缩进/数学/注释/自动链接/inline code；合法 inline link/image 放行；HTML 白名单大小写规则）；`excerptOf`/`isWhitespaceOnly`/`isLongModified` 等 |
| `src/domain/history-changes/focus.ts` | 纯文本“改动处”：公共整行裁剪、单行句级/字符窗、多行 LCS 行运行、>400 行回退首差行、表格表头、24 码点上下文、≤3 段、每侧 ≤240 码点、clipped |
| `src/domain/history-changes/diff.ts` | 精确 LCS 锚定、全局 moved 计数抵消、单对原始 gap 规则、相似度（去 Markdown 标记/空白后字符二元组 Dice，阈值 0.2）、加权 DP、`maxPairCells=20_000`、纯重排 |
| `src/domain/history-changes/build.ts` | `buildHistoryChanges(oldRaw,newRaw)`：missing/too-large/parse-failed/error fallback；meta（strictRoot 语义比较、三友好字段截断 2000 + hidden、platformStringSplit/strictFailed → metaUnavailable）；模式（>6000 码点 omitted/excerpt/focus、refs→plain、否则 markdown + html 标志）；预算（20 卡/24k 码点成本，首条必入，totalChanges/truncated）；`bodyChanged`/`reordered` |
| `src/domain/history.ts` | `HistoryService.changePreview` 委托 `buildHistoryChanges` |
| `src/platform/routes.ts` | `HistoryPort.changePreview` **required**；`queryHistoryDiff` 在 `v` 后校验 `includeChanges` 布尔（非布尔 → `BAD_REQUEST` field=`includeChanges`，HTTP 200 信封）；缺省/false/null 响应无 `changes` 键；首版即使 true 无 `changes`；读取版本前校验；仅 try/catch → `{status:'fallback',reason:'error'}` |

### 客户端

| 文件 | 变更 |
|---|---|
| `src/client/core/api.ts` | `history.diff` params 加 `includeChanges?: boolean` |
| `src/client/core/queries.ts` | `skillDiff` load 硬编码 `includeChanges: true`；key 加 `:c`（`skill.diff:<name>:<v>:<against>:c`） |
| `src/client/ui/markdown/reading.ts` | 删除旧 `DEFAULT_DIFF_MODE`/`DiffMode`（默认改由 `changes.ts` 管） |
| `src/client/ui/markdown/changes.ts`（新） | `DEFAULT_DIFF_MODES={normal:'changes',first:'new'}`、`FIELD_KEYS`/`KIND_KEYS`/`COUNT_KEYS`、`resolveDiffModes`、`summarizeChanges`（独立条件：正文计数/涉及章节/技能信息/其他设置/格式问题/hidden/截断/重排/仅格式/无可见变化）、`isLongChange` |
| `src/client/workbench/pages/SkillDetailChanges.tsx`（新） | `ChangeSummary`、`PreviewChanges`（`role=region`/`aria-label=改动预览`/`tabIndex=0`/限高内滚）、`ChangeCard`、`MetaCard`、`FocusRow`/`ExcerptRow`；markdown 侧块 + 长修改折叠改前；plain `<pre>` + `plainRefs` 新文案；omitted focus/excerpt/large 提示；HTML 提示 + 仍给改前/改后片段 |
| `src/client/workbench/pages/SkillDetailReading.tsx` | 导出 `PreviewSingle`（`regionLabel`）；`ScrollRegion` 带 label；首版 render 显示 `firstVersionNote` + `firstVersionInfoHint`；`PreviewPair` label 用 `reader.compare`（两版正文） |
| `src/client/workbench/pages/SkillDetail.tsx` | `VersionDiff` 分派 `FirstVersionDiff`（同时取 diff+body；按 `history.body` 分类；render→默认整篇新增；non-render→原文；空 raw 无 tabs；1 diff+1 body）/ `NormalVersionDiff`（tabs/default/hidden 状态；changes/missing/fallback；`SourceBody` 空框 `blankOnlyDiff`；`rootRef` 挂所有分支并 `scrollIntoView({block:'nearest'})`）；`SkillHistory` 记录触发按钮并在关闭后 focus 回位（保留 stale open 清理） |
| `src/client/i18n/catalog/changes.ts`（新） | 44 个 key × 8 语（40 个 changes.* + 4 个 reader.*）（含 `changes.tagAdded/Modified/Removed` 标签与计数键分离、`plainRefs` v3.3 新文案、`reader.blankOnlyDiff`、`metaUnavailable`、`missingStat` 等） |
| `src/client/i18n/catalog/reading.ts` | `reader.compare` = 两版正文；`wholeCompareNote`/`previewSame` 重写（每版最多 2 万字；不再称开头技能信息） |
| `src/client/i18n/index.ts` | 合并 `changesRows` |
| `src/client/styles/extra.css.ts` | 改动预览/卡片/focus/元数据/折叠/内滚样式（只用 `--evo-*`，无 raw hex/`!important`/transition） |

### 文档

`docs/features.md`（版本差异条目重写 + 非目标/已知限制）、`packages/evolution/README.md`、旧 `audits/skill-history-markdown/IMPLEMENTATION-AND-ACCEPTANCE.md` 顶部历史说明、`DCR-CHANGES-01.md`、本文件、`evidence/`、`REVIEW-CLOSURE.md`。

## 2. 实施中自查发现并修复的问题（真机/测试驱动，如实记录）

1. **标签文案混用计数键**：初版 `KIND_KEYS` 指向 `changes.added/modified/removed`（带 `{n}` 的计数句），卡片标签显示成“修改 {n} 项”；真机验收第一轮抓到。修复：新增 `changes.tagAdded/Modified/Removed` 8 语标签键，`KIND_KEYS` 指向标签、`COUNT_KEYS` 指向计数句；`changes.test.ts` 枚举新键。
2. **HTML 卡只有提示、无全文**：`MarkdownBody` 在 `html:true` 时提前返回提示，焦点外看不到改前/改后原文，与“按原样显示”提示不符；修复为提示 + 正常改前/改后片段（平台 `MarkdownText` 原生按字面显示标签）。
3. **零侧 focus 误标 clipped**：`buildFocus` 在旧侧为空（纯新增行）时把 `oldMid.length!==newMid.length` 当 clipped；修复为仅在文本窗口真实带省略时标 `clipped`；`changes-edit` 与列表新增复核。
4. **围栏/HTML/引用探针**：`rawHtmlOpen` 同行闭合（`<!-- c -->`）原先被误当跨行保护起点，导致整段吞到 EOF；改为 `'closed'` 分支；`maskInlineCode` 闭合反引号判定修正（`用 \`[^1]\` 访问` 不误判 refs）；长路径 `clipPath` 丢父级时补 `… › ` 前缀；`buildHistoryChanges` 无未用参数。

## 3. 测试与门禁

- **新增测试**：`tests/domain/history-changes.test.ts`（7 个 test：scan B1/B2/围栏/数学/脚注；positions HTML/setext/段首标题/heading-only/C#/路径；diff 重排/单对/相似度/DP 顺序；focus 零侧/双句/表头/裁剪/空白；build 核心/meta/fallback；refs/HTML/large/truncation；位置/标题/首版侧）；`tests/client/changes.test.ts`（3 个 test：模式解析；摘要状态机；长卡与 8 语动态键/占位符/无汉字/标签长度）；`routes.test.ts` 增加 `includeChanges` 省略/false/null hasOwn、ready 形状、首版无 `changes`、非布尔 4 种 `BAD_REQUEST field` 断言（并入现有 spec）。
- **全量**：`node --test "packages/evolution/evolution/tests/**/*.test.ts"` → **624 tests / 623 pass / 1 skipped / 0 fail**（`evidence/full-tests.log`）。
- **G01–G07**（overlay 最终树）：G01 budget PASS、G02 structure PASS、G03 generated PASS、G04 expiry PASS、G05 platform-contract PASS、G06 parity PASS（259 implemented / 95 deleted / 0 pending）、G07 mutations PASS（25/25 killed，56.1s）（`evidence/gates-G01-G07.log`、`evidence/gates-G01-G07.json`）。
- **G05 live**：`DSH_EVOLUTION_PLATFORM=...upstream-rc4\packages` → `platform anchors platform-source (12 live checks); rows 12/8; client envelope=true`（`evidence/gates-G05-live.json`；最终 G05 单跑重验）。
- **G01 预算**：shared 2659/2712、platform 3891/4000、domain 18928/30000、client 8186/10000、total 44288/50000；rows 0 改动；`fn.ge80 29/30`、`fn.over100 0/0`、`src.maxFile 598/600`、`tests.maxSpec 922/1000`（`evidence/budget-G01.txt`）。
- **freeze**：`checked=130`（ui-i18n 85 / contracts 6 / platform 9 / rows 12 / prompts 7 / locale 8 / entry 3），`changed=[] missing=[] approved=[]`；**check-assets exit 0**（`evidence/freeze-check.json`、`evidence/assets-check.json`、`DCR-CHANGES-01.md`）。
- **构建**：overlay `ci-overlay --no-clean` + `build-lib`（tsc -b + client tsdown）OK；`prepare-release --scope @lmzhen --version 0.76.0` 本地打包 OK（仅本地，不发布）；新 runtime 包装入隔离 clone home 后真机验收。

## 4. 隔离真机验收（rc.4 平台 + 真实 Chrome headless 1440×900）

- 环境：克隆 home `D:\dsh\_lab\reading-accept-20261223\home`（含旧 reading-* 与新增 15 个 `changes-*` 技能，经 Vault 原生写入）；宿主 3127（`DSH_HOME` 指克隆 home，新 runtime 包，rc.4）；Chrome CDP 独立 profile；验收后 3127 已停；3080 未动。
- 脚本/结果：`D:\dsh\_lab\upgrade-3080-20261223\cdp-accept-changes.mjs`（脱敏结果/日志入 `evidence/`）；**28/28 PASS，accept-exit=0，57 个 evolution API 请求，console/runtime error 0**。
- 覆盖与结果：
  1. `changes-edit`：tabs `改动预览 | 两版正文 | 原文`、默认改动预览；摘要“正文共 5 项变化 / 新增 2 / 修改 2 / 删除 1 / 涉及章节：发布核对 › 步骤、发布核对 › 示例、发布核对 › 附录”；4+ 卡带位置/focus/渲染；打开请求 1 `history.diff` + 0 `history.body`；切两版正文 +2 body、0 diff；切原文 0；切回改动预览 0（缓存）；关闭后焦点回“与上一版比较”；`region` role/label/tabindex 合规。
  2. `changes-notitle`：无标题第 1 段 `位置：开头`、第 3 段无位置；均带 focus。
  3. `changes-items`：30 项列表/30 行代码 → `查看改前全文` 折叠改前；5 行×4 列表格两侧全文 + 表头 focus（`只摘录了一部分`）；两句段落 focus 含改前/改后。
  4. `changes-meta`：v2 vs v1 仅简介 → 1 元数据卡（旧/新）；v3 vs v2 `allowed-tools` → 只出“其他设置也有更新，原文可查看”，无卡；v5（strictFailed）→ `metaUnavailable` 句 + 正文修改卡；v7 vs v6（恰 2000 字上限）→ 2 元数据卡（描述/适用场景，边界不截断）+ 正文卡 + 其他设置；v8 vs v7（2001 字）→ `metaDiffHidden` 摘要 + 1 张 hidden 卡（只显示一次截断新值 + “变化在未显示的部分，可到原文查看”）。
  5. `changes-refs`：6 卡：首段引用/footnote → plain + 新 `plainRefs` 文案（`「原文」可看原始写法`、不再称原文看排版）；任务列表 → plain；inline link/code `dp[i][j]`/行内 `$x[y]$`/math 块 → markdown；`<details>` → `htmlNote` + 改前/改后片段；HTML 提示确实出现在掩标签前。
  6. `changes-reorder`：纯换序 → 0 卡、摘要“正文只调整了内容顺序…”；无多余提示。
  7. `changes-title`：标题+正文重写 → 删除/新增/修改三卡，修改卡 `位置：常见问题`，标题卡无位置；`changes-title-same`：仅标题改名 → 1 张修改卡、无位置、无“涉及章节”。
  8. `changes-large`（大块修改）/`-add`/`-del`：omitted 焦点（只摘录一部分）、新增仅“改后”摘录、删除仅“改前”摘录 + large 提示；无完整全文假称。
  9. `changes-huge`（1100 段 > 1000 片段）：无“改动预览” tab；`两版正文 | 原文` 默认原文；中性 fallback 提示；原文差存在。
  10. `changes-many`（25 处）：摘要“正文共 25 项变化，当前显示前 20 项…”+“当前显示涉及章节：多改动”；恰好 20 卡；`region` 内滚（clientHeight 559 / scrollHeight 5250）。
  11. 首版 `changes-fm-long`（51 行 frontmatter + 正文）：tabs `整篇新增 | 原文`、默认整篇新增、`firstVersionInfoHint` 与渲染正文“长开头正文”；切原文显示 `这是第一版…` 统计 + `+58/−0` 且 0 新请求；`changes-empty-first`（frontmatter-only 空正文）：默认原文 + `firstVersionStat`，可切整篇新增 → `noRenderBody` 提示、无 `.evo-md`。
  12. 视口/响应式：1440 正常；800×900 `scrollWidth=800=innerWidth`；390×844 `scrollWidth=390`、卡片宽 334，无横向溢出；console 0 error。
- 截图（`evidence/screenshots/`）：01-edit-default、02-edit-compare、03-notitle、04-items、05-meta-hidden、06-refs、07-title、08-large、09-huge-fallback、10-many、11-first-long-fm、12-first-source、13-edit-1440、14-edit-800、15-edit-390。
- 验收过程真实问题：首轮/二轮真机暴露“标签 {n}”与“HTML 卡只有提示”（已修，见 §2）；其余失败为验收脚本断言口径（版本号是全局 v17/v18 非 skill 内 v1/v2、meta 卡无 tag、v7 无 whenToUse 多一张元数据卡、large-added 的摘录也复用 focus 样式、HTML 卡不渲染 `.evo-md` 是旧行为），已在脚本改用行索引与真实 DOM 断言后复跑全绿。

## 5. 未验证 / 边界（发布前待补，不声称已过）

- **未发布 0.77.0**：版本锁/expiry/gen-registry/tag 未动；未跑 G08–G12；未做 npm 发布/2FA；3080 仍 0.76.0。
- **未真机覆盖的 fallback/边界**：`missing`（上一版内容不可读）仅域单测覆盖（`buildHistoryChanges(null,…)`），真机无 missing 夹具；`parse-failed`、路由 `changePreview` 抛错 → `error` fallback 仅代码/域路径，未做真实 stub 注入验收；`error` 提示中性句沿用 `fallback`。
- **未真机覆盖的显示面**：暗色主题、16px 字号、真实键盘 Tab/PageDown、20 卡 longtask 性能（验收脚本未注入 PerformanceObserver 的 longTask，只记录到空数组，不算实测）、>400 行 focus 回退、CRLF/编码-only 的 `noBody`、代码块内空行删除的 `bodyFormatOnly`/`blankOnlyDiff` 真机、非隐藏的 `metaTruncated`（恰 2000 边界与 hidden 已覆盖；非 hidden 的 >2000 截断单测/真机未单独构造）、`missing + hunks===0` 真机。
- **语言/平台**：8 语仅做结构/占位符/无汉字/标签长度自动断言，**未做母语审校/en/de/ru 真实截图**；390 仅 smoke（无真实触摸滚动验证）；未在 Windows 桌面客户端/其它浏览器测试；服务端 1000 段/200k 输入 P95 未压测（仅功能正确性与阀值单测）。
- **解析差异**：改动预览的片段器是保守启发式，不等同完整 CommonMark/GFM AST；引用/脚注/方括号退 plain 是已接受的产品损失；`[...]`/`$$`/`\[` 未闭合、`<P>`/`<Promise<P>>` 等按设计规则处理，仍可能与平台解析有边角差；8 语 `wholeCompareNote` 的 en/de/ru 数字格式按文本写死“20,000/20 000/20 000”，未按 locale 数字本地化。
- **下游**：切片 2（引用/脚注定义上下文渲染）未实施，门槛见设计 §8/§13.6；本次真机种子中 refs 整项 plain 属已知限制，不是缺陷。

## 6. 回滚

- 默认 flip 独立 commit：`git revert <flip-commit>` 后正常差异回到“两版正文”（旧默认），`changes` 字段仍可被旧客户端忽略/新客户端不再请求；整功能回滚 revert 客户端接入提交并保留服务端可选字段，或连同域/路由一起 revert（旧响应无 `changes` 键）。
- 回滚后重跑 G01–G07/全量测试/重打本地包；发布与 3080 升级仍需用户明确批准。
