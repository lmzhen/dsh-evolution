# 0.77.0 独立审查 → 清理裁决与复核记录

- 日期：2026-12-23（Asia/Shanghai）
- 审查基线：`e67b3da1d`（0.77.0 发布前）；独立审查报告：[REVIEW-CODE.md](./REVIEW-CODE.md)（代码质量/技术债）、[REVIEW-BUGS.md](./REVIEW-BUGS.md)（正确性/bug）、[REVIEW-RELEASE.md](./REVIEW-RELEASE.md)（发布就绪/证据）。
- 本文件由主会话在**逐条复核（读实现 + 独立复现 + rc.4 mdast oracle）**后写定；三份报告保持原文，不被改写。原则：不盲从报告；证据优先；能修则修，误报驳回并留反证，未做项明确记债。

## 1. 结论

- 三份报告中的 **P0=0**；代码质量报告的 2 个 P1（Q-01 大 gap DP、Q-02 未闭合数学 O(n²)）与 bug 报告的 P2（B1/B2 focus 截断、B3 type7 位置）均**已修复并补回归**；其余可复现小 bug 多数修复。**Q-03 经 rc.4 parser 复核为误报，已驳回并保留平台一致行为**。
- 清理后最终候选树验证：**全量 626 tests（625 pass / 1 skipped / 0 fail）**；**G01–G08 8/8 PASS**（G05 `DSH_EVOLUTION_PLATFORM` 12 live checks；G07 25/25 killed；G08 3/3 tarballs，文件 329/13/13）；budget PASS（domain 18928、client 8192、total 44288、fn.ge80 29/30、over100 0、maxFile 598/600）；freeze 130 绿、assets exit 0；隔离 rc.4 候选真机 **29/29**（真实 `PerformanceObserver` longtask：`[60,79,100,112,100]`，max 112ms≤200ms；脚本已入库）。
- 0.77.0 发布准备：版本/门禁常量/expiry/gen-registry/freeze 账本/工作流标签/文档/证据已齐；发布后以 tag CI 与 registry 新装为准。

## 2. 逐条裁决

### 2.1 代码质量报告（Q-01…Q-17）

| ID | 级别 | 裁决 | 处理与证据 |
|---|---|---|---|
| Q-01 | P1 | **已修** | `diff.ts` `alignGap` 在 `!allow && !singlePair` 直接返回全 removed + 全 added（与旧 DP 同序）；新增 `performance` 测试：1000×1000 不允许配对 gap 本地 **28ms**（原 1865ms / builder 3.6s）；事件数 2000、顺序 removed→added。 |
| Q-02 | P1 | **已修** | `scan.ts` 新增 `buildMathIndex`（每侧单遍倒序求最近合法闭合行），`scanSegments`/`lineFacts` 均 O(1) 查询；新增性能回归：7990 行未闭合 `$$` 下 `scanSegments+positionsFor` 本地 **22ms**（原 834+792ms）。 |
| Q-03 | P2 | **驳回（平台事实不符）** | 用 rc.4 `parseGfmWithMath` 实测 `[^1]: note\n## Fake heading\n\nReal text here` → `footnoteDefinition | heading("Fake heading") | paragraph`：脚注定义行后的 `## Fake heading` 是**真实标题**，后续段落本就属于该章节。原 `positionsFor` 输出 `section:"Fake heading"` 正确；临时抑制脚注内标题反而丢失真实位置，已回退并在测试钉住平台一致行为（设计 B2 把标题并入同一片段只是安全过度合并，片段渲染仍正确）。 |
| Q-04 | P2 | **已修** | `scan.ts`：`detectSetext` 要求 underline 前为连续段落行（拒绝列表/引用/缩进/HTML 块，允许 type7 段落续行、保留 `a\n[r]: /url\n---` 的 setext 语义）；扫描侧 `setextPreceding(cur)` 按当前段实际行判定，列表/引用+`---` 不再误当 setext，`listStack` 正常重置。回归：`a\n> q\n---`、`a\n- b\n---` 得 `start:true`；`a\n[r]: /url\n---`/`a\nb\n---` 仍 setext；oracle 对照一致。 |
| Q-05 | P2（同 B1/B2） | **已修** | `focus.ts`：`charWindow` 尾部条件改为 `s > CONTEXT`，返回显式 `clipped`（不再用文本 `…` 猜测）；`joinUnits` 返回 `{text,truncated}`，`sentenceRuns` 汇总 `truncated`；零侧/回退显式。回归覆盖长前缀、早段 diff+长后缀（49→不再丢 16 字符且 `clipped:true`）、晚段无后缀（无冗余尾部 `…`）、自然省略号（`clipped:false`）、B2 中英句级截断。 |
| Q-06 | P2 | **已修** | `tests/client/changes.test.ts` 增加 `assert.deepEqual(DEFAULT_DIFF_MODES, {normal:'changes', first:'new'})`，并把首版/正常默认断言改为字面 `'new'`/`'changes'`；改回 `source/source` 即红。 |
| Q-07 | P2 | **已修关键项** | 路径断言改为 `cpLen≤240` + 保留叶 + `… › ` 前缀 + 单标题>120 截断带 `…`；补 24k 成本（omitted 按 raw old+new+excerpt 计费：3 个大修改只见 1 卡 + truncated；5×2500 段落成本截断）、非 hidden `metaTruncated`（1500→2500，new 2001 带 `…`）、`platformStringSplit → metaUnavailable`（body 仍出卡）、`MAX_RAW=200001`/`MAX_LINES` too-large；routes 新 stub 测试覆盖 missing（旧内容 hash 不可读）、port throw→`error`、首版不调用、校验顺序 `reqName/v → includeChanges → against/versions`（非布尔 4 型 + 6 组顺序断言，versions 0 调用）。其余边角测试记为后续债。 |
| Q-08 | P2 | **已修证据口径** | 验收脚本入库 `audits/0.77.0/evidence/scripts/cdp-accept-changes.mjs`；`longtasks` 改真实 `PerformanceObserver` + 70ms 校准 busy loop 证明采样生效；候选 0.77 结果 **29/29**，观测 `[60,79,100,112,100]`、max 112ms、>200ms=0、`observer:true`；`meta.otherOnly` 括号/优先级修正并断言 summary 含“其他设置也有更新”、不含“正文”、0 卡、toggle 默认改动预览；新增打开后工具栏可见断言（top 84 / bottom 114 / vh 802）。旧的 28/28 归为“flip 前候选、含空 longtask”，由 0.77 候选 29/29 取代；历史文件保留但注记。 |
| Q-09 | P2 | **部分修复 + 明确记债** | 已共享：数学闭合索引、fence 开/闭、raw/type7 tag 判定、setext 判定辅助、HTML/列表规则；`scanSegments` 与 `lineFacts` 在 type7/脚注/数学/HTML/列表状态上对齐并有 oracle 回归。**未完成**：`probe.ts` 仍是独立掩码器，`scan`/`lineFacts` 仍是两套循环；`diff`/`focus` 各有一套 LCS。列为下一批结构性债务（不宣称已统一）；本次以冻结 oracle + fuzz + 回归约束三处行为。 |
| Q-10 | P3 | **已修** | `fenceOpen`/`mathOpen` 顶层开行只认空格 ≤3（tab 不算缩进空位）；`probe.maskCodeMath` 围栏开行同样 `^ {0,3}`、缩进（含 tab）按代码行掩码。回归：`\t```\n\tcode\n\n## 安装\n\n正文内容` → 3 段，`安装` 为真实章节；refs 不因 tab 围栏绕过。 |
| Q-11 | P3 | **已修** | raw HTML（含同行闭合注释）在列 0 时重置 `listStack`；`- a\n<!-- c -->\n\n- b` 现分两段（`- a\n<!-- c -->` + `- b`），与 `<div>` 行为一致、AST 为 list|html|list。 |
| Q-12 / B13 | P3 | **已修提示误报** | `htmlFlag` 先剥离 `<!--…-->`（含多行/行内）再匹配标签；`说明 <!-- <div> -->`、`text <!--\n<details>\n-->` 不再提示 HTML；不改变 mode/内容（备注：平台对注释按字面渲染，无渲染风险）。 |
| Q-13 / B12 | P3 | **部分修 + 记债** | 表头截断改为 80（与设计一致）；多行 `lineRuns` 仍只输出变更行、无前后 1 行公共上下文（实现未按设计补上下文）；写入 `docs/features.md` 已知限制与设计漂移记录，不声称已实现。 |
| Q-14 | P3 | **已修** | 删除 `probe.isLongModified/lineCount`、`diff.AlignItem`；`scan` 内部类型/函数取消过导出；`SideOrState.snapshot` 死参删除；`SkillDetailChanges` 冗余 `as ChangeKind` 删除；`BodyReader` 空正文时保留工具栏/“收起正文”；`strictRoot` 仍恒为对象（`build.ts ?? {}` 不触发）未重构，记为微小债。 |
| Q-15 | P3 | **记债（门禁仍绿）** | `scanSegments` 仍 ≥80 行（fn.ge80 29/30）；`routes.ts` 仍 590/600 非空行；未新增 ≥80 函数、over100=0；下次触达前拆分/再次预算。 |
| Q-16 | P3 | **部分修 + 记债** | 文档 key 数修正为 44（40 changes.* + 4 reader.*）；i18n 审计 44+22 键全部有引用、无死键/无未知键；French `n’a ajouté` 拼写修正。摘要/文案逐字断言与手工 key 清单保留（本轮未重构为结构断言）。 |
| Q-17 | P3 | **部分修 + 记债** | BodyReader 空正文 close 已修；Normal/First 两套 chosen/effective/scroll 逻辑未合并；JSX 状态机仍无组件级单测（依赖入库的 Chrome 验收脚本）；记为维护债。 |

### 2.2 正确性报告（B1…B13）

| ID | 级别 | 裁决 | 处理 |
|---|---|---|---|
| B1 | P2 | **已修** | 同 Q-05：尾部 `s > CONTEXT`、显式 `clipped`；回归覆盖 28→正确带 `…`/`clipped:true`、早 diff 长后缀、晚 diff 短后缀、自然 `…`。 |
| B2 | P2 | **已修** | `joinUnits` 返回 `truncated`，`sentenceRuns` 合并；中英句级多 run 截断均 `clipped:true`；单 run 完整仍 false。 |
| B3 | P2 | **已修** | `lineFacts`/`scanSegments` 增加 `inParagraph`：type7 单标签在段落/列表懒惰续行中按行内 HTML（不吞后续标题、`text\n<b>\n---` 保持 setext）；块起始处 type7 仍为 HTML 块至空行。回归：`para\n<b>\n## 安装\n\n正文` → `[start, section:安装]`，`buildHistoryChanges` 得 `newSection:"安装"`；`text\n<b>\n---` 无 `start`；`<b>\n## h\n</b>` 仍 HTML 块；rc.4 oracle 一致。 |
| B4 | P3 | **已修** | `isSingleTagLine` 手写标签扫描：引号属性值可含 `>`，支持开/闭/自闭合与尾空白；`<a title="x>y">` 为 type7 HTML 块（不建章节），`<span>text`/`<https://x>`/`<Promise<P>>` 不误判；oracle 一致。 |
| B5 | P3 | **已修** | raw HTML 闭合改为精确 `</tag>`（忽略大小写，不接受 `</pre >`/`</script\t>`）；`</PRE>`/`</pre>` 仍闭合；`<pre>\n</pre >` 吞到 EOF 与 oracle 一致。 |
| B6 | P3 | **已修** | 脚注态遇合法 `$$`/`\[` 不再 flush，改为进入数学保护状态并留在同一脚注片段；`[^1]: first\n$$\nx=1\n$$\n\nafter` → 1 段（脚注+公式）+ after；围栏/HTML 仍结束脚注（oracle 一致）。 |
| B7 | P3 | **已修** | `scanSegments` 增加 `htmlUntilBlank`：type6/type7 块起始至空行内所有行原样并入，不再被脚注/数学/围栏起点切分；`<div>\n[^1]: note\n$$\nx=1\n$$` 单段，与 oracle 单 html 块一致。 |
| B8 | P3 | **已修** | `refsFlag` 先去注释、先移除合法 inline link/image（含 `<https://…>` 尖括号目的），再掩标签；`[site](<https://example.com>)` → markdown；`[site](<a b>)`、`[site](<>)`、`[site]()` 仍 plain。 |
| B9 | P3 | **已修** | `positionsFor` 建栈/前导/后续标题过滤空文本；`clipPath` 过滤空段并对单段 >120 截断加 `…`；`# \n## B\ntext` → B，`## A\n## \ntext` → A，`## A\n### \n#### B\ntext` → A › B；无 ` › B`/`… › `。 |
| B10 | P3 | **已修** | `isDefinitionLike` 收紧为真链接定义（非 `[^`、冒号后非空 dest）；`detectSetext` 段首遇脚注定义直接 false、空 dest `[x]:` 按 setext、`[r]: /url` 仍 definition+hr；`[^1]: note\nb\n---` 首段 `start:true`；oracle 一致。 |
| B11 | P3 | **已修** | `isTableSegment` 允许单列（首行或分隔行需含 `|`）；`withTableHeader` 分侧判断旧/新是否表格（只给真表格侧加表头）；表头截断 80；回归：单列表格带表头、旧表→新非表新侧不放假表头、长表头 80。 |
| B12 | P3 | **记债** | 同 Q-13：多行 focus 无公共上下文行；已写入已知限制，不再声称“按设计带上下文”。 |
| B13 | P3 | **已修** | 同 Q-12。 |

### 2.3 发布就绪报告

- **采纳**：0.77.0 版本/常量/expiry/gen/freeze/workflow/README/docs 全部同步（见 `audits/0.77.0/RELEASE-EVIDENCE.md`）；旧证据不冒充新树，0.77.0 全部重出；G09–G12 不在 1.0 发布链（本条发布只声明 G01–G08，G09 发布后可选补跑；不声明七轴 receipt/旧 evidence）；shipped README/用户文档当前状态与 0.77.0 对齐，历史文档明确历史口径或更新当前条目；旧 ignored `dist/` 不用于 0.77.0 打包（用 overlay 新 dist）；发布后 registry 新装 fresh profile 真机与 dist-tags 校验照做；3080 保持 0.76.0、PID 232160 不动，发布后由用户另行决定升级。
- **发布候选事实**（本地，不是 registry）：三 tarball `lmzhen-dsh-evolution-0.77.0.tgz`（837,813 B，sha256 `24b55e88…`）、`-all`（5,284 B，`3d6ad1b3…`）、`-host`（4,092 B，`d52b3824…`）；最终 CI 打包/发布以 tag 工件为准。
- **未验证/边界**（不因清理而改变）：missing/parse-failed/error 已补 stub/域测试但未真机；暗色/16px/键盘/390 触摸滚动未真机；8 语仅结构断言与母语审校未做；服务端 200k/1000 段 HTTP P95 未压测（纯函数修复后明显改善：大 gap 28ms、未闭合数学 22ms）；fuzz 剩余边界（type7 容器归属/脚注+数学/链接定义跨片段）与 Q-09/Q-13/Q-15/Q-16/Q-17 记债；切片 2 后置。
