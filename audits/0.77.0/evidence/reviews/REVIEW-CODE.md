# 0.77.0 代码质量 / 技术债 / 可维护性独立审查

- 日期：2026-12-23（Asia/Shanghai）
- 审查对象：当前 `HEAD` `e67b3da1d`；重点为 `e90dc4f81`（阅读）+ `562fae32c`（改动预览）+ `e7c7e59c9`（默认 flip）
- 审查透镜：仅代码质量 / 技术债 / 可维护性 / 测试债；bug 与发布流程由另一独立审查者负责。以下标为“真 bug/风险”的条目仍应交 bug 透镜复核
- 方法：只读仓库；实现逐文件阅读 + 纯域/纯客户端 flat 导入实测 + 官方只读 `verify-budget`；未运行 ci-overlay/build/pack/publish，未触碰 3080/桌面，未改任何既有文件
- 本文件是唯一新增文件

## 1. 结论

**不建议在现状下发布 0.77.0。** 未发现 P0（正常路径静默数据丢失/覆盖/崩溃）；发现 **2 个 P1 性能悬崖**，都在设计声明的合法输入上限内、都会在同步路由里阻塞宿主秒级，且设计明确写有“服务端 1000 段/200k P95 ≤1s”目标（验收文档也承认“未压测”）。另有 **7 个 P2**（含 3 个明确的用户可见正确性/摘录标注错误、默认 flip 的测试自证、测试空转/关键分支空缺、真机证据判别力不足、三套 Markdown 识别器重复实现）与 **8 个 P3** 清理项。

计数：**P0 = 0；P1 = 2；P2 = 7；P3 = 8（共 17 条）**。

阅读功能（`e90dc4f81`）本身未发现 P0/P1 级实现缺陷；主要问题在改动预览域（`562fae32c`）与两者的测试/证据债。`SkillDetail.tsx`、`SkillDetailChanges.tsx`、`SkillDetailReading.tsx` 并未逼近文件或函数预算（实测分别 287/126/109 非空行，最大函数 57 行）；真正逼近预算的是 `scanSegments`（97 行，占掉最后一个 `fn.ge80` 名额）与 `routes.ts`（590/600 非空行）。

## 2. 严重度口径

- **P0**：正常路径静默数据丢失/覆盖、崩溃、安全边界被突破。本次 0 条。
- **P1**：在声明允许的输入/路径上确定性违反硬目标，或阻塞宿主可用性；发布前必须处理。
- **P2**：用户可见的错误/误导（边界可复现），或会让关键回归漏检的测试/证据缺口，或明确的结构性技术债。建议发布前修；至少逐条书面决定。
- **P3**：死代码、重复/过导出、规格漂移、紧预算、文案/测试维护性等；可记债，不单独阻塞。

## 3. Top 发现

| ID | 级别 | 位置 | 一句话 | 发布前 |
|---|---|---|---|---|
| Q-01 | P1 | `diff.ts:53-75` | `MAX_PAIR_CELLS` 只关闭配对、不跳过 DP/相似度；1000 段完全改写 warm 3.6–3.7s | **必须（阻塞）** |
| Q-02 | P1 | `scan.ts:90-107,203-207,261-264,328-330` | 未闭合 `$$`/`\[` 每行都 lookahead 到 EOF；8000 行合法正文 warm 3.0–3.3s | **必须（阻塞）** |
| Q-03 | P2 | `scan.ts:301-344,376-424` | `lineFacts` 不识别脚注，脚注内标题污染章节栈，后续正文位置/涉及章节报错 | 必须（小修） |
| Q-04 | P2 | `scan.ts:202,267-268,339-341,430-445` | `detectSetext` 把列表/引用当段落；`段+列表+---` 误判 setext，首个内容段丢掉“位置：开头” | 必须（小修） |
| Q-05 | P2 | `focus.ts:41-53,146-150` | 尾部截断条件写错且用“…”反推 clipped；早段 diff 长后缀被截 16 码点却 `clipped:false`，自然“…”反被标 partial | 必须（小修） |
| Q-06 | P2 | `tests/client/changes.test.ts:13-22`、`changes.ts:13` | 默认 flip 的仓库测试用 `DEFAULT_DIFF_MODES` 断言自身；改回 `source` 测试仍绿 | 必须（1 行） |
| Q-07 | P2 | `tests/domain/history-changes.test.ts:72`、`112-191`、`routes.test.ts:298-319` | 路径叶断言空转；24k 成本截断、非隐藏 metaTruncated、platformStringSplit、route missing/error 等关键分支无测试 | 必须补关键项；其余记债 |
| Q-08 | P2 | `evidence/changes-acceptance-results.json:412-415`、`IMPLEMENTATION...:85-87` | 28/28 中 longtasks 是空样本假绿；改动验收脚本未入库；missing/parse-failed/error/暗色/16px 未真机；不能当性能/边界证明 | 证据口径必须收口 |
| Q-09 | P2 | `scan.ts:185-281 vs 301-344`、`probe.ts:53-93` | 三套独立 Markdown 识别（scan / lineFacts / probe mask）；设计声称“同一份 line facts”不成立；是 Q-03/04/10/11 的根因 | 建议随 Q-03/04 一并收口 |
| Q-10 | P3 | `scan.ts:66-73,108-126`、`probe.ts:53-93` | tab 缩进的 ``` / `$$` 被当顶层保护；tab-fence 吞标题，且可绕过 refs plain 保证 | 记债（或随 Q-09 修） |
| Q-11 | P3 | `scan.ts:247-253 vs 269-273` | 原始 HTML 分支未清 `listStack`，与块级 HTML 不一致；列表围栏闭合列行为分叉 | 记债 |
| Q-12 | P3 | `probe.ts:53-93,117-126` | 行内 HTML 注释未掩码，`说明 <!-- <div> -->` 误报 HTML 提示 | 记债 |
| Q-13 | P3 | `focus.ts:96-116,127-134` | 多行 focus 未按设计带前后 1 行公共上下文；表头截断 60 不是 80 | 记债 |
| Q-14 | P3 | `probe.ts:16-20`、`changes.ts:88-92`、`diff.ts:48,128` 等 | `isLongModified`/`lineCount` 死代码且 800/15 在两端重复；`AlignItem` 死导出；`SideOrState.snapshot` 未用；`strictRoot` 可选但恒有 | 记债 |
| Q-15 | P3 | `scan.ts:185-281`、`routes.ts`、`budget-G01.txt` | `scanSegments` 97 行吃掉最后一个 ge80 名额（29/30）；routes 590/600；设计“28/30、全 <80”与实测不符 | 记债（下次加函数前先拆） |
| Q-16 | P3 | `changes.test.ts:36-60,68-79,100`、`reading.test.ts:50-56` | 摘要/文案逐字锁+手工 key 清单；IMPLEMENTATION 写 38 key 实际 44 | 记债 |
| Q-17 | P3 | `SkillDetailReading.tsx:32,62-68,99`、`SkillDetail.tsx:209-278` | 空正文 VersionBody 早退丢掉“收起正文”；`snapshot` 死参；Normal/First 两套 chosen/effective/滚动逻辑重复；无组件级测试 | 记债 |

> Q-03/Q-04/Q-05 是我实际复现出的用户可见错误，不是“风格问题”；修复量都小（几行 + 回归用例），建议发布前一并处理。Q-09 是它们的共同结构根因：按“实现最简/拒绝补丁双写”的原则，建议统一为一次扫描产出 line facts，位置与探针共用；若时间不够，最低限度先修 Q-03/Q-04/Q-05，并把 Q-09 记为下一批必做债。

## 4. 详细发现

### P1

#### Q-01（P1，必须/阻塞）`alignGap` 让 `MAX_PAIR_CELLS` 形同虚设；1000 段合法输入同步阻塞 3.6–3.7s

- 位置：`packages/evolution/src/domain/history-changes/diff.ts:53-75`（`allow = a*b <= MAX_PAIR_CELLS` 在 53；`dp` 分配仍在 54；55-63 对每对都算 `similarity`；66-75 回溯再算；`MAX_PAIR_CELLS = 20_000` 在 6）。
- 机制：`allow` 只进入 `canPair`，没有在 `allow === false` 时短路。完全改写时没有 LCS anchor，单个 gap 为 1000×1000：仍分配 1,000,000 格 DP，DP 循环对 1,000,000 对调用 `similarity()`（每对遍历一个二元组 Set，约 190 次查找），耗时随 `a*b*段长` 增长；`singlePair` 为 false 时结果必然是“全部 removed 后全部 added”，却仍做了完整 DP。
- 实测（`D:\dsh\_lab\review-0.77.0\code\bench-final.mjs`，Node v26.15.1，JIT warmup 后 3 次）：
  - 1000 段/侧、每段 190 码点、CJK，raw 192,039 码点（<200,000），`scanSegments` 两侧均 1000 段（≤1000）：`buildHistoryChanges` = **3612 / 3681 / 3743 ms**，`status=ready`，`totalChanges=2000`。
  - 其它点：1000×100 非 CJK **2308ms**；500×390 CJK **2192ms**；250×790 CJK **1309ms**；1000×100 全改写 `diffSegments` **1865ms**，而同规模 only-one-changed 仅 **54ms**，说明耗时在 gap 对齐（`probe-perf3.mjs`）。
- 影响：`routes.ts:263` 的 `history.diff` 同步调用 `buildHistoryChanges`，单次请求在 Node 主线程阻塞 3–4 秒；合法上限内即可稳定复现，直接违反设计 §5/§8 的“1000 段/200k P95 ≤1s”目标（`IMPLEMENTATION...:87` 自认未压测）。不是极端恶意输入，是“整篇重写/大改”这一正常产品场景。
- 建议改法：在 `alignGap` 入口处，`if (!singlePair && !allow) return [...oldIdx.map(removed), ...newIdx.map(added)]`（与当前 DP 在 `pair=-1`、`skipOld>=skipNew` 下的输出同序，已核对：每 gap 先全部 removed 再全部 added）；或对 `allow` 外的 pair 不计算 `similarity` 且不分配完整 DP。补一个 1000×190/200k 上限的性能回归用例（可设合理上限，如宽松 1.5s，防回退）。
- 发布：**阻塞**。

#### Q-02（P1，必须/阻塞）未闭合块级数学的 lookahead 为 O(n²)，`scanSegments` 与 `lineFacts` 各做一遍；8000 行合法正文 3.0–3.3s

- 位置：`packages/evolution/src/domain/history-changes/scan.ts:90-107`（`mathClose` 扫到 EOF）、`108-126`（`mathOpen`）、`203-207`（`protectedStart` 每次在脚注态调用）、`261-264`、`301-344`（`lineFacts` 独立重复）、`328-330`。常量 `MAX_LINES=8000` 在 `build.ts:10`。
- 机制：一行以 `$$`/`\[` 开头但全文没有合法闭合时，`mathClose()` 每次都从该行扫到结尾。7990 行 `$$ x{i}` 每行都触发一次 ~7990 行的扫描，约 32M 次 `trim/endsWith`；`scanSegments` 与 `positionsFor` 的 `lineFacts` 各跑一遍，old/new 两侧再 ×2；`protectedStart` 在脚注态还会每行触发。这是“未闭合按普通文本处理”的正常回退路径，不是异常输入。
- 实测（`probe-scan-perf.mjs`、`bench-final.mjs`）：
  - 7990 行 `$$ x{i}`，raw 70,840 码点、7,996 行（≤8000）：`scanSegments` 834ms，`positionsFor` 792ms，`buildHistoryChanges` 3,169ms（一侧无差异）；改写后 changed 版本 **3007 / 3162 / 3360 ms**（warm 3 次）。
  - 4000 行脚注 + 未闭合数学：`scan` 990ms、`positions` 867ms、builder 3,124ms（`build` 7000+ 行/90k 码点）。
- 影响：同一同步路由阻塞宿主 3 秒级；用户粘贴含未闭合 `$$` 的较长技能正文即可触发；设计写的“1000 段/200k ≤1s”也被这一路径突破（与段数无关，看行数）。
- 建议改法：不要逐行向前扫。对两侧 body 各做一次从下往上的“下一个合法闭合行”预计算（`$$`/`\[` 各维护最近闭合行下标），`mathOpen`/`protectedStart` O(1) 查询；同时 `lineFacts` 不应再独立重算（并入 Q-09 的统一单遍）。补 8000 行未闭合数学的性能回归。
- 发布：**阻塞**。

### P2

#### Q-03（P2，发布前修）`lineFacts` 不建模脚注，脚注内标题泄漏进章节栈

- 位置：`scan.ts:301-344`（`lineFacts` 无 `footnote` 状态；`scanSegments` 在 193、239-246、265-266 有）；`positionsFor` 在 `376-424` 消费它；设计 §5.3 明确“跳过……脚注定义内”，§13.1.7 承诺“位置与扫描共享同一份 line facts”。
- 复现（已跑）：
  - `scanSegments('[^1]: note\n## Fake heading\n\nReal text here')` → `["[^1]: note\n## Fake heading", "Real text here"]`（按设计 `##` 留在脚注段内）。
  - `positionsFor(...)` → `[{"start":true}, {"section":"Fake heading"}]`。真正正文 `Real text here` 被标到 `Fake heading` 下。
- 影响：下一段/后续变更卡的“位置：Fake heading”、“涉及章节：Fake heading”是错误信息；正文实际没有这个章节。脚注里写 `##` 并不罕见（说明性脚注），且这是设计明确要跳过的保护面，不是已知限制。
- 建议改法：不要只给 `lineFacts` 补丁式加脚注；让扫描单遍产出每行的保护/事实（见 Q-09），或至少把 `scanSegments` 的 footnote/fence/raw 状态等价迁入 `lineFacts` 并补回归。补测试：脚注内 ATX（含缩进 `###`）、脚注内 HTML 块、脚注结束后的真实标题。
- 发布：建议发布前修（小修；若 Q-09 一起做则自然修复）。

#### Q-04（P2，发布前修）列表/引用被当成段落行，`段+列表/引用+---` 误判 setext，丢掉“位置：开头”

- 位置：`scan.ts:339-341`（`isListLine` 与 `^ {0,3}>` 都产出 `kind:'text'`）；`430-445`（`detectSetext` 只排除非 `text`）；`202`（`paraLike` 只看 `cur` 第一个非空行）；`267-268`（先判 setext，后判 THEMATIC）。
- 复现（已跑）：
  - `positionsFor(scanSegments('Paragraph intro\n- item one\n\nLater text'))` → `[{"start":true},{}]`。
  - `positionsFor(scanSegments('Paragraph intro\n- item one\n---\n\nLater text'))` → `[{},{}]`（第一段丢失 `start:true`）；引用版本 `Paragraph intro\n> quote\n---` 同样 `[{},{}]`。
  - 根因同时影响扫描：`---` 在 `scanSegments` 被当 setext 下划线，`listStack` 不重置，整段被合并，后续 `  ```` 仍按 listFence 判定；而 `detectSetext` 仍返回 true，因为 `- item one`/`> quote` 的 fact 是 `text`。
- 影响：首段（含列表/引用引导）修改时不再显示“位置：开头”；列表+分隔线/引用+分隔线的扫描边界与 CommonMark 不一致；与设计 §14.2“其后只有段落行（无空行/其它块）”直接冲突。
- 建议改法：`LineFact` 增加 `list`/`quote`/`code` 等块类型（或 `paragraphLike` 布尔）；`detectSetext` 只在连续 paragraph 行后接受 underline；扫描侧用“当前段是否仍为 paragraph”决定 `---`/`===` 是 setext 还是 thematic，而不是只看首行。补两个反例测试 + 正例（真 `a\nb\n---`、`[r]: /url\ntext\n---`）不回归。
- 发布：建议发布前修。

#### Q-05（P2，发布前修）`charWindow` 尾部截断条件写反 + 用“…”猜 clipped；摘录截断却标“完整”，天然省略号反标 partial

- 位置：`packages/evolution/src/domain/history-changes/focus.ts:41-53`（`const s` 是公共后缀长度；`postA` 只取 `s` 的前 24；`51-52` 两处尾部条件却写 `a.length - s > CONTEXT`）；`146-150` 用 `startsWith('…') || endsWith('…')` 反推 `clipped`。`docs/features.md:289` 承诺“溢出处注明只摘录了一部分”。
- 复现（已跑，`probe-perf2.mjs`）：
  - 早段 diff + 长公共后缀：old/new `'AAAAAOLDB' + '尾巴'.repeat(20)` vs `'AAAA5NEWB' + '尾巴'.repeat(20)`（各 49 码点）。输出各仅 33 码点（9 + 24 后缀），**丢掉 16 码点公共后缀**，没有尾部 `…`，`clipped:false`。`s=40 > 24`，但 `a.length-s=9 <= 24`，条件为 false。
  - 后段 diff + 短后缀：`'P'.repeat(100) + ' old'` → 输出 `…PPPP… old…`，末尾冗余 `…`（后缀 2 码点全部已显示，无需省略）；`clipped:true` 本身因前缀截断是对的，但尾部标记错。
  - 自然省略号：`buildFocus('前面一样，改这里…','前面一样，改那里…')` 输出完整两行（无截断），却因 `endsWith('…')` 得 `clipped:true`，UI 显示“改动处（只摘录了一部分）”。
- 影响：不是 diff 内容错误（变动本身仍显示），但摘录的“只摘录一部分”标识与文档承诺失真：早段单行修改是常见场景（句首改词+长句），用户看不到“被截过”的提示；同时 16 码点上下文被静默丢掉。属于可复现的用户可见错误。
- 建议改法：尾部省略条件改为 `s > CONTEXT`（两侧均用公共后缀长度）；`charWindow` 返回显式 `{ old, new, clipped }`（同时给 `oldClipped/newClipped`），`buildFocus` 不再用“…”文本推断 clipped。补 4 个用例：早 diff 长后缀、晚 diff 无后缀、晚 diff 短后缀、正文自带 `…`；并核对 `clipped=false` 时输出确实未被截断（可比较码点窗口/原始行）。
- 发布：建议发布前修（小修）。

#### Q-06（P2，发布前修）默认 flip 在仓库测试里是自证；改回 `source` 仍绿

- 位置：`tests/client/changes.test.ts:13-22`（14、19 行期望值都用导入的 `DEFAULT_DIFF_MODES.first/normal`）；`src/client/ui/markdown/changes.ts:13`（flip 后 `{ normal:'changes', first:'new' }`）；`e7c7e59c9` 只改常量/账本/DCR。
- 证据：测试从未断言 `DEFAULT_DIFF_MODES` 的字面值，也未断言 `resolveDiffModes(...).default === 'changes'` / `'new'`；若把常量改回 `{ normal:'source', first:'source' }`，`resolveDiffModes` 的 ready/first 断言仍通过（期望随常量一起变）。唯一对默认值的字面断言是 `reading.test.ts:54` 对 `DEFAULT_BODY_MODE`。【实测/确定】
- 影响：本次发布最核心的行为变化（默认 tab）在 `node --test` 门禁里无防回退；当前仅外部真机验收脚本（且未入库）检查了默认 tab。验收脚本若未重跑，门禁不能阻止回归。
- 建议改法：直接 `assert.deepEqual(DEFAULT_DIFF_MODES, { normal:'changes', first:'new' })`，并在 ready/first 两处断言字面 `'changes'`/`'new'`；或把测试改成用字面期望而不是常量。1 行级修复。
- 发布：建议发布前修（防止核心行为回退）。

#### Q-07（P2，发布前修/部分记债）测试空转与关键分支缺口

- 位置与证据：
  - **空转断言**：`tests/domain/history-changes.test.ts:72`：`assert.ok(!sec.startsWith('… › ' + ...3 parents) || sec.length <= 240)`。如果 `sec` 正常裁剪（不以那 3 个父标题开头），第一项为 true，整个断言无条件通过；如果裁剪完全失效、返回 381 码点完整路径（不带 `… › ` 前缀），第一项也为 true，仍通过。它既不验证 ≤240，也不验证叶节点保留；本轮实测 `longPath` 实际 `secLen=193, hasLeaf=true`，说明实现目前正确，但测试抓不到回归。`includes('标题'.repeat(10))` 只证明包含某 20 字片段。应改为 `assert.ok([...sec].length <= 240)` + `assert.ok(sec.endsWith(leaf))`（或 `includes(leaf)`）+ 每段截断 ≤120 的单独断言。
  - **缺关键分支**：`MAX_CHANGE_CHARS=24000` 成本截断没有测试（本轮 probe：5 段 5001 码点全 removed/added，`total=10, shown=4, truncated=true`，逻辑工作但无回归）；2000/2001 `metaTruncated` 非 hidden（probe：old 1500 A / new 2500 A+B → truncated true、hidden false、oldLen 1500/newLen 2001）无测试；`platformStringSplit → metaUnavailable` 无测试（probe：`description: [a]` → metaUnavailable true/changes 0；body 变时仍应正常）；`MAX_RAW` >200k、`MAX_LINES` >8000 无测试（只测了 1100 段 → too-large）；`MAX_CHANGE_CHARS` 边界；多 run（>3）/ >80 句单元 / >400 行 fallback；表格远列/表头 60 vs 80；emoji 码点路径；`metaOtherChanged` 的数组顺序/引号/缩进外语义（probe 验证当前行为正确：`[a,b]` 换序 true、引号风格 false、`1.0` vs `1` false）。
  - **路由 fallback 未测**：`routes.test.ts:298-319` 只覆盖无参/false/null、ready、首版、非布尔 4 种；`missing`（旧版本 hash 空/内容不可读）、`parse-failed`、`changePreview` throw → `{reason:'error'}` 仅代码/域路径；`IMPLEMENTATION...:85` 自认未做 stub 注入。`buildHistoryChanges` 的 top-level `catch` 也没有测试可触发（正常路径不会 throw）。
  - **测试名/变量误导**：`history-changes.test.ts:119-120` 名为 `quoted` 的两次 `raw('same\n','')` 是无引号、完全重复的 no-op；`133-134` `blankMeta` 的 `'description-is-not-a-key'` 是合法 YAML key（不是非法元数据）；`142` 变量 `missingOld` 实际测的是两个正常 body（不是 missing）；`changes.test.ts` 的 `keys` 为手工清单（当前 44+22 个 catalog key 均已覆盖，见 i18n 审计；但新增 key 不会自动被枚举）。
- 建议：至少补 Q-01/Q-02 的性能回归 + Q-03/Q-04/Q-05 的复现用例 + 路径长度/叶节点断言 + 24k 成本截断 + platformStringSplit + 路由 missing/error stub；其余边界测试列入技术债清单。
- 发布：关键补测发布前做；其余记债。

#### Q-08（P2，证据口径必须收口）28/28 真机结果里 longtasks 是空样本假绿；脚本未入库

- 位置：`audits/skill-changes-preview/evidence/changes-acceptance-results.json:412-415`（`"name":"longtasks","ok":true,"tasks":[],"over200":0`）；`IMPLEMENTATION-AND-ACCEPTANCE.md:85-87`（自认 missing/parse-failed/error、暗色、16px、键盘、longtask、P95 未测）；验收脚本实际位于 `D:\dsh\_lab\upgrade-3080-20261223\cdp-accept-changes.mjs`（`git show --stat 562fae32c` 无该脚本；对比阅读功能的 `evidence/scripts/` 已入库）。
- 证据（读脚本 + 结果）：脚本 22 行监听 `Performance.longTask`，但结果数组为空、从未采到样本；144 行 `ok: longtasks.filter(x=>x>200).length===0` 于是恒真（无论页面是否真的有 >200ms 长任务）；`record('meta.otherOnly', { ok: ... && !d.scroll || d.cards.length === 0 })`（87 行）因 `||` 优先级退化为“cards 为空即过”，summary 断言无效；验收结果尾部 `tasks: []` 与文档“只记录到空数组，不算实测”一致。
- 影响：28/28 不能支撑“20 卡无 >200ms 长任务”“服务端 P95 ≤1s”；Q-01/Q-02 的实测正好反证性能目标当前不成立。文档已如实列未验证，这是证据/门禁债，不是隐瞒；但发布说明若引用 28/28 需限定范围。
- 建议：要么用 PerformanceObserver/ tracing 真正采集 long task 并设阈值，要么把该项从“通过项”移出并明确写“未测”；修 `meta.otherOnly` 括号；将验收脚本（或其脱敏可复现版本）纳入 `audits/.../evidence/scripts/`；补 missing/parse-failed/error 的 stub 真机/路由测试；若保留“暗色/16px/8 语”声明需对应截图或标注未验证。
- 发布：证据口径发布前收口；不单独阻塞代码，但会阻塞“已验收性能/边界”的发布声明。

#### Q-09（P2，结构性技术债，建议随 Q-03/Q-04 收口）三套 Markdown 识别器 + 重复 helper；设计“共享 line facts”未落地

- 位置/事实：
  - `scan.ts:185-281` 的 `scanSegments` 维护 fence/math/raw/list/footnote 状态；`scan.ts:301-344` 的 `lineFacts` 又写了一套 fence/math/raw/html/list/ATX/setext 状态；`scan.ts:300-301,375` 的注释称“shared by position scanning”“no separate HTML/setext parser”，与实现不符（真正共享的只有 `fenceClose`/`mathOpen`/`rawHtmlOpen` 等局部函数；footnote 状态只在前者）。
  - `probe.ts:53-93` 的 `maskCodeMath` 是第三套 fence/math/comment/pre/indent 规则：fence open `^[ \t]*`（任意缩进，69 行），而 `scan` 顶层只许 ≤3 列；注释只认行首 `<!--`；`indentColsLocal`（94-98）重复 `scan.indentCols`（21-29）；`probe.cpLen/cpSlice`（3-7）与 `scan.codePointLength/cpSlice`（353-354）重复。
  - 另有两套 Markdown 文本规范化：`diff.ts:25-31` 的 `normalizeSim`（去 `#/引用/列表`、全局删 `*_~``）与 `scan.ts:346-352` 的 `stripHeading`（只给标题用，剥链接/图片/强调）目的不同但相邻逻辑分叉；两套 LCS DP：`diff.ts:9-24` 与 `focus.ts:17-33`。
- 实际后果（详见 Q-03/Q-04/Q-10/Q-11/Q-12）：同一输入在 scan、lineFacts、probe 之间给出不同判定——脚注标题进章节栈、列表+`---` 误 setext、tab 围栏吞标题且绕过 refs、raw HTML 不清 list、行内注释误报 HTML。这些不是单点笔误，是“必须靠人肉同步三份规则”的必然产物。
- 建议：先定义一份纯 `classifyLines(body): LineFact[]`（含 block kind、protected 状态、脚注/围栏/数学/HTML 结束行，单遍 + 数学闭合下标预计算）作为唯一事实源；`scanSegments`、`positionsFor`、`refsFlag`/`htmlFlag` 都从它派生；删掉 `lineFacts` 重复状态机与 `indentColsLocal`/重复 cp 工具。测试加“parity 表”：同一批设计反例在 scan/position/probe 下的一致性断言。按用户“实现最简、拒双写/compat”的偏好，这比给 `lineFacts` 再补脚注分支更符合长期方向。
- 发布：完整重构可记债；但 Q-03/Q-04 的症状修复与回归测试不能省。

### P3

#### Q-10（P3，记债）tab 缩进的围栏/数学被当作顶层保护；吞标题、可绕过 refs plain

- `scan.ts:66-73` `fenceOpen` 用 `^([ \t]{0,3})`（按字符数，tab 算 1），`indentCols` 随后把 tab 当 4 列，但仍作为 fence open；`mathOpen`（108-119）先 `trimStart()` 再看 `lead` 字符数，tab 同样得到 lead=1；设计 §5.2/§14.1 顶层开行只认 `^ {0,3}`（空格列；tab 是缩进代码）；`probe.ts:69` 更宽松，直接 `^[ \t]*`。
- 复现（已跑）：`scanSegments('\t```\n\tcode\n\n## 安装\n\n正文内容')` → 单段；`positionsFor` → `[{start:true}]`，`安装` 没被识别，`正文内容` 无 section（实际 Markdown 中 tab 行是缩进代码，`## 安装` 是标题）。
- 会绕过 plain：`\t```\n[text][ref]\n\n[ref]: https://example.com` → scan 单段（tab 开围栏到 EOF）；`refsFlag=false`；`buildHistoryChanges` mode=`markdown`。mdast `fromMarkdown` 对同一文本解析出 `code` + `linkReference` + `definition`（已不是“按原样显示”的普通文本；平台的 Markdown 渲染链路会按定义解析引用链接）；而设计/文档承诺引用写法整项 `plain`。4 空格版本因 scan 会拆出 definition 段，不产生同一后果，说明问题正是 tab 列宽处理。
- 建议：开行按列判定（`indentCols(line) <= 3` 且不把 tab 当 1 列；或直接禁止开行含 tab）；`maskCodeMath` 同步同一规则；补 tab 围栏/数学反例测试。
- 发布：P3 记债；若做 Q-09 一并修。

#### Q-11（P3，记债）raw HTML 分支不清 `listStack`，与块级 HTML 分叉

- `scan.ts:247-253` 的 `rawOpen === 'closed'` / `rawOpen !== null` 只 append，不重置 `listStack`；`269-273` 的 ATX/quote/`htmlBlockKind` 分支会清零，与设计 §14.1.1“HTML 块起点清空 listStack”不一致。
- 复现：`scanSegments('- a\n<!-- c -->\n\n- b')` → 单段；同结构 `<div>` 版本 → `['- a\n<div>','- b']` 两段。列表围栏场景 `- a\n<!-- c -->\n\n  ```\n  code\n    ```\n\n正文`：comment 版把 `    ``` ` 当 listFence 闭合（indent4 在 [2,5]），拆出 `正文`；`<div>` 版按顶层 fence 不闭合，`正文` 被吸进 fence 段；两者渲染/分段边界不同。
- 建议：raw 起点（含 closed 单行？按设计“HTML 原始块”起点）统一走非列表块起点清栈；与 Q-09 一起做。
- 发布：P3 记债。

#### Q-12（P3，记债）行内 HTML 注释未掩码，`htmlFlag` 误报

- `probe.ts:53-93` 只在行首匹配 `^ {0,3}<!--` 设置 comment；`117-126` `htmlFlag` 只在 `maskCodeMath` 结果上找标签，不剔除注释。实测：`htmlFlag('说明 <!-- <div> -->') === true`、`htmlFlag('说明 <!--\n<div>\n-->') === true`、`htmlFlag('<!-- <div> -->') === false`（行首注释被掩码）。设计 §13.3.4 说注释不提示；这里仅多一条“含 HTML”提示，不改 mode，属低危。
- 建议：`htmlFlag` 先用 `<!--[\s\S]*?-->` 剥离注释（或让统一掩码处理行内注释）；补测试。
- 发布：P3 记债。

#### Q-13（P3，记债）focus 规格漂移：多行无上下文行；表头截 60 非 80

- `focus.ts:96-116` `lineRuns` 只 emit 变更 gap；`trimCommon` 去掉公共前后缀后，公共中间行仅用于 LCS，不进入输出，`runCount` 也仅按变更 run 计。设计 §5.6（150 行）要求“多行：行 LCS 找不同行 run（≤3，各带前后至多 1 公共行作上下文）”。实测 `buildFocus('line a\nline b\nold one\nold two\nline e\nline f', 'line a\nline b\nnew one\nnew two\nline e\nline f')` → `old: "old one\nold two"`, `new: "new one\nnew two"`，无 `line b`/`line e`。
- `focus.ts:131-132` `withTableHeader` 用 `clip(oldHeader, 60)`，设计 §5.6/§11 写“截 80 码点”；属实现收紧/规格未同步。
- 影响：摘录仍正确但上下文较少；`clipped:false` 不表示“整段只显示 change run”是否违反承诺取决于产品是否接受。建议要么按设计补 1 行上下文与 80，要么把设计/文档改成现状；补多行/长表头测试。
- 发布：P3 记债。

#### Q-14（P3，记债）死代码、重复阈值、过导出、未用 props

- 已确认（`dead-exports.cjs`）：
  - `probe.ts:16-20` `lineCount` 仅被同文件 `isLongModified` 使用；`isLongModified` 全仓库仅定义、0 调用；客户端 `ui/markdown/changes.ts:88-92` 又写了一份 `isLongChange`，阈值 800/15 重复。应删除 domain 死函数/导出，或把阈值提到 shared 只留一处。
  - `diff.ts:48,128` `AlignItem` 定义并 re-export，但无任何消费；删除。
  - `scan.ts:8-10,18,21,285,299-301` 过导出：`FenceState`/`RawBlockState`/`BLOCK_TAGS`/`indentCols`/`mathClosingLine`/`LineFact`/`lineFacts` 均只在本文件用（`BLOCK_TAGS` 甚至只读）；收为内部。
  - `SkillDetailReading.tsx:62-68,99` `SideOrState` 接 `snapshot` 但从未读取；删 props 与调用处实参。`SkillDetailChanges.tsx:114` `c.kind as ChangeKind` 冗余断言（`c.kind` 已是 `ChangeKind`），删 import/cast。
  - `SkillDetailReading.tsx:27-45` `BodyReader` 在 `kind==='empty'` 直接 `return`（32），忽略 `onClose`/`closeLabel`：`VersionBody` 渲染空正文时没有“收起正文”按钮（行内“查看这一版正文”可再点关闭，不是死路；但与其他版本/规范不一致）。建议 empty 分支保留 toolbar/close。
  - `frontmatter-block.ts:41` `strictRoot?` 可选、`skilldoc.ts:43` 恒赋值（`strict?.root ?? {}`，strictFailed 时也为 `{}`）；`build.ts:61` 的 `?? {}` 永不触发。注释说成功分支空块 `{}`，失败分支同样 `{}` 容易误用。建议 `strictRoot` 在成功时必填、失败时省略，或改名为 `root` 并在消费处先检查 `strictFailed`；删掉无效的 `?? {}`。
- 发布：P3 记债；全部是低成本清理，可在同一批做，但不阻塞。

#### Q-15（P3，记债/紧预算）`scanSegments` 吃掉最后一个 ge80 名额；routes 只剩 10 行

- 实测（AST 脚本 + 官方 `verify-budget --typescript`，两者一致）：
  - 官方：`fn.ge80 29/30`，`fn.over100 0/0`；`src.maxFile 598/600`（是既有 `src/vault/vault.ts`，非本次新文件）；`src.platform 3891/4000`；`src.shared 2659/2712`（剩 53）；`src.domain 18852/30000`；`src.client 8186/10000`；`tests.maxSpec 922/1000`（设计/证据与官方一致）。
  - 本脚本（非空行）：`scan.ts` `scanSegments` 185-281 = **97 行**（唯一新 ≥80 函数，占用 29/30 的最后名额）；`routes.ts` **590/600**（剩 10 行；平台桶剩 109）；`SkillDetail.tsx` 287/600（`SkillHistory` 57、`SkillDetail` 56）；`SkillDetailChanges.tsx` 126/600（最大 `ChangeCard` 19）；`SkillDetailReading.tsx` 109/600（最大 `PreviewPair` 25）；`build.ts` 129、`focus.ts` 167、`diff.ts` 124、`probe.ts` 125；`shared` 余量 53 含未入账 `skilldoc.ts`。
- 对照：设计 §7（224 行）写“ge80 28/30 不增（全部函数 <80）”；DCR/IMPLEMENTATION 记录 `29/30`；`scanSegments` 97 行是设计承诺未兑现。本次预算门禁虽 PASS，但下一个 ≥80 行函数会直接触发 G01；routes 再塞 10 行非空也会失败。
- 建议：下一次触碰前先拆 `scanSegments`（见 Q-09 的单遍分类器，可自然拆小）；routes 新增接线后置（或抽出 `queryHistoryDiff` helper 到独立模块/域）；更新设计验收口径，别继续写“28/30”。
- 发布：不阻塞（门禁当前 PASS）；记为预算债。

#### Q-16（P3，记债）文案逐字锁 + 手工 key 清单 + 文档计数漂移

- `tests/client/changes.test.ts:36-60` 把摘要整句中文（含标点、空格、括号）逐字写进期望；`47-55` 连 `metaOnly`/`reorderedMeta` 等整段文案也逐字锁；`changes.test.ts:68-79`、`reading.test.ts:50-56` 亦有整句/整词精确断言。改动任何一句文案（哪怕产品有意改）都会让单测红，测试成了文案的第二份副本；同时不验证“选对了哪个 key/哪些条件同时出现”的结构性。建议摘要测试断言 key 集合/条件组合（或只断言关键 token、占位符、位置），逐字校对交给独立文案/验收；如保留快照，集中在一个专门的 copy 测试文件。
- key 清单手工维护：`changes.test.ts:68-79` 与 `reading.test.ts:8-13` 的数组需人肉跟 catalog 同步；本轮 i18n 审计结果是：`reading.ts` 22 键、`changes.ts` 44 键（其中 4 个 `reader.*`、3 个 `changes.field.*`），全部在 src 有引用，无死键/未知键/新重复；`error.unknown` 的重复是既有（`errors.ts` vs `target.ts`，后者覆盖前者），非本次范围。建议测试直接按 catalog 前缀枚举（`changes.*`/`reader.*`/`markdown.*`）并做 8 语非空/占位符/CJK；`FIELD_KEYS` 仍可动态覆盖。
- 文档漂移：`IMPLEMENTATION-AND-ACCEPTANCE.md:36` 写 `changes.ts` “38 个 key × 8 语”，实际文件 44 个（40 个 `changes.*` + 4 个 `reader.*`）；不是功能问题，但验收清单数字不可信。`changes.test.ts` 标题“动态键家族 … 全部八语”实际靠手工清单；当前覆盖完整，靠人肉审计才确认。
- 发布：P3 记债。

#### Q-17（P3，记债/阅读功能清理）阅读功能无 P0/P1；组件级测试空缺与少量重复

- 阅读实现（`reading.ts`/`MarkdownDocument`/`ReadingToggle`/`SkillDetailReading`）核心状态机简单、hook 位置正确（所有 hook 在早返回前）；`classifyDisplayBody`/`classifyPreviewPair`/`buildMarkdownLabels` 有 flat 测试；`DEFAULT_BODY_MODE='preview'` 有字面断言。未发现需要阻断的 bug。
- 小问题：
  - `BodyReader` empty 早退丢 `onClose`（`SkillDetailReading.tsx:32`）已在 Q-14 记；对 `VersionBody` 空正文，工具栏连同“收起正文”消失（行内按钮仍可收起，非死路）。
  - `NormalVersionDiff`（`SkillDetail.tsx:209-248`）与 `FirstVersionDiff`（249-278）重复 `chosen`/`effective`/`options`/`rootRef`/scroll effect/loading+failed 分派；可抽一个 `useDiffMode` 或共享 `DiffChrome`，但两者数据来源不同，当前 30-40 行可接受；记为可选清理。
  - 仓库测试只覆盖纯函数；`SkillDetailReading`/`SkillDetailChanges`/`SkillDetail` 的 JSX 状态机、效果（滚动、焦点回位、missing 分支、空正文 close）没有组件级/集成级测试，依赖外部 Chrome 脚本（且改动预览脚本未入库，见 Q-08）。阅读功能的 `cdp-accept.mjs` 已入库且断言更细，但本次未重跑。
- 发布：P3 记债；不影响 0.77.0 阻断结论。

## 5. 建议清理范围（发布前 vs 记债）

**必须发布前做（阻断级，按顺序）：**
1. Q-01：`alignGap` 超限 gap 快速路径；加 1000 段近上限回归。预计几行改动。
2. Q-02：数学闭合下标单遍预计算，`scanSegments`/`lineFacts` 共用（或至少各 O(1) 查询）；加 8000 行未闭合回归。预计 1 个 helper + 2 处调用。
3. Q-03/Q-04/Q-05：三处用户可见错误的小修 + 回归测试（脚注标题、列表/引用+`---`、早段 diff 长后缀/自然省略号）。
4. Q-06：默认 flip 字面断言；Q-07 中与上述修复配套的性能/路径/成本/路由 fallback 断言。
5. Q-08：验收口径收口——把 longtasks 从“通过项/性能证明”降级为未测（或换成真实采样）；修 `meta.otherOnly` 括号；把改动验收脚本纳入证据目录；发布说明不得声称未验证的性能/边界。

**建议同批做（结构/防再犯）：**
- Q-09：至少把 `scanSegments`/`lineFacts` 收成一份单遍 line facts（Q-03/Q-04/Q-10/Q-11 的根因），删 `lineFacts` 重复与 probe 的宽松 fence 规则；时间不足则只修 Q-03/Q-04 症状，但要记明“三套解析器仍在”的债。
- Q-14/Q-17 中零风险清理：删 `isLongModified`/`lineCount`/`AlignItem`、修 unused `snapshot`/冗余 cast、`BodyReader` empty 保留 close、收窄过导出。可在一个小 commit 里。

**记债不做（0.77.0 可不阻塞）：**
- Q-10/Q-11/Q-12（tab 围栏、raw HTML 清栈、行内注释提示；若 Q-09 统一则顺手覆盖）
- Q-13（focus 多行上下文/表头 60→80 的规格抉择：改实现或改设计，二者择一并在文档写清）
- Q-15（拆 `scanSegments`、routes 减重；下次触碰前）
- Q-16（文案逐字锁/手工 key 清单/文档数字；测试重构）
- Q-17（组件级测试、Normal/First 抽取；非本次阻断）

## 6. 实测后排除 / 可接受取舍（避免重复怀疑）

- `[A,B,C]→[B,A,C edited]` 输出 removed+added：C/C edited 为单字符，Dice=0 且原始 gap 非 1/1，按设计 §5.6/§13.6 是预期；用真实长度文本时会是 modified。不是 bug（已跑 `probe-diff.mjs`）。
- `MAX_CHANGE_CHARS` 成本截断逻辑正确（5×5001 码点 removed/added 场景 `total=10, shown=4, truncated=true`）；`platformStringSplit` → `metaUnavailable` 正确；2000/2001 非隐藏 `metaTruncated` 正确；`allowed-tools` 数组换序/引号/数值语义比较符合设计（已跑 `probe-build.mjs`）。
- `longPath` 实际输出 193 码点、保留叶节点；实现 OK，问题是测试空转（Q-07）。
- `htmlFlag` 的 `raw === lower || raw.length > 1` 看似怪异，但精确实现“小写标签或长度>1 的已知元素标签提示（`<P>` 不提示）”，不是死分支；本轮不做清理。
- `excerptOf` 240 码点 + `…` = 最多 241，符合设计“前240 + …”；不是越界。
- `clipPath` 极端多父节点时 `'… › ' + cpSlice(acc,236)` 可能把叶节点截掉末尾几字（需 4 层、路径求和 237–240 且还有更早父节点）；实测正常路径（193 码点）无影响，触发面极窄，未列正式发现；若重写 `clipPath` 可顺手改为“先保叶再分配父预算”。
- 三套 LCS 中的 `focus.lcsPairs` 有 `MAX_CELLS=200k` 与单行 `UNIT_MAX=80`，本轮未测出性能问题；`alignGap` 是唯一实测超标的 DP。
- `i18n`：44+22 键全部有 src 引用、无空值/未知键；唯一 `error.unknown` 重复是既有、非本次引入；新 key 已覆盖 8 语占位符/非 ja·zh 无汉字。
- CSS：新增 `.evo-reading-*`/`.evo-md`/`.evo-compare-*`/`.evo-change-*` 全部有 JSX 使用；新块无 raw hex/`!important`/transition/未定义 token；`.evo-body-reader` 无对应 CSS 规则，仅作 DOM 钩子（可能供验收脚本使用），非死样式。

## 7. 验证命令与结果（实际运行）

环境：Windows，Node v26.15.1；flat 仓库本地 `node_modules/yaml` junction 指向旧构建环境已失效，故纯域测试/脚本用 lab loader 将 `yaml` 解析到只读 overlay `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4\node_modules\yaml`；未改仓库或 overlay。脚本均在 `D:\dsh\_lab\review-0.77.0\code\`。

| 命令 | 结果 |
|---|---|
| `git status --short --branch`；`git log --oneline -12`；`git show --stat` 三提交 | 起初 clean（仅分支行）；HEAD `e67b3da1d`；三提交范围与提示一致 |
| `node --import file:///D:/dsh/_lab/review-0.77.0/code/register-loader.mjs --test packages/evolution/tests/domain/history-changes.test.ts packages/evolution/tests/client/changes.test.ts packages/evolution/tests/client/reading.test.ts` | **14 tests / 14 pass / 0 fail**（domain 7、changes 3、reading 4）；仅证明现有断言，未发现其空转/缺口之外的失败 |
| `node --import ... --test packages/evolution/tests/platform/routes.test.ts` | **环境性失败**：`ERR_MODULE_NOT_FOUND: @deepseek-ai/schemastery`（flat 根 node_modules 不含该 runtime 依赖）；非产品失败，未继续绕行；路由结果以已提交 `evidence/full-tests.log` 与静态阅读为准，未实跑复验 |
| `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4\node_modules\typescript\lib\typescript.js` | **PASS**；与 `budget-G01.txt` 一致：`fn.ge80 29/30`、`fn.over100 0/0`、`src.maxFile 598/600`、`src.platform 3891/4000`、`src.shared 2659/2712`；只读、无文件落盘 |
| `node D:\dsh\_lab\review-0.77.0\code\measure.cjs ...`（TS AST 自带脚本） | `scanSegments` 185-281=97 行；routes 590 非空行（606 总行）；SkillDetail 287、SkillDetailChanges 126、SkillDetailReading 109、build 129、focus 167、diff 124、probe 125；唯一新 ≥80 函数是 `scanSegments` |
| `node D:\dsh\_lab\review-0.77.0\code\bench-final.mjs`（warm 3 次） | 1000×190 CJK、raw 192,039cp、1000 段：build **3612/3681/3743ms**；7990 行未闭合 `$$`、raw 70,840cp、7996 行：**3007/3162/3360ms** |
| `probe-perf.mjs` / `probe-perf2.mjs` / `probe-perf3.mjs` | 1000×100 CJK 1797ms→warm 后续；1000×100 非 CJK 2308ms；500×390 2192ms；250×790 1309ms；100×1900 552ms；one-changed 54ms vs all-changed 1865ms（gap 主导）；1000×190 diffOnly 3746ms |
| `probe-scan-perf.mjs` | 8000 行 `$$`: scan 834ms、positions 792ms、builder 3169ms；8000 行 `$$ openN text`: 864/853/3603ms；脚注+未闭合数学: 990/867/3124ms |
| `probe-diff.mjs` | `[A,B,C]→[B,A,C edited]` removed+added（设计预期，非 bug）；`[A,B]→[B',A]` 无 reorder；重复 key 行为记录；DP 顺序正常 |
| `probe-build.mjs` | 成本截断 `total=10 shown=4 truncated=true`；21 卡→show 20；split→metaUnavailable true；hidden 边界 `metaTruncated=true/metaDiffHidden=false`；longPath `secLen=193/hasLeaf=true`；meta other 语义符合设计 |
| `probe-perf.mjs` 中的 focus/positions/scan 断言输出 | 早 diff 长后缀 33cp/`clipped:false`；晚 diff 尾 `…`；多行无上下文；脚注 Fake heading；setext 列表/引用 `[{},{}]`；tab fence 单段；`- a\n<!-- c -->\n\n- b` 单段 vs `<div>` 两段 |
| `node --import ... D:\dsh\_lab\review-0.77.0\code\i18n-audit.mjs` | `reading.ts` 22 键、`changes.ts` 44 键；全部 src 引用、无未知/空值；无新重复（仅既有 `error.unknown`）；测试清单当前覆盖所有键（3 个 field 经 `FIELD_KEYS`） |
| `dead-exports.cjs` | `isLongModified`/`lineCount`/`AlignItem` 等死项；`lineFacts`/`BLOCK_TAGS`/`indentCols` 等仅内部使用 |
| CSS/class/token 只读检查（PowerShell regex） | 新样式类均有 JSX 使用、无未定义 `--evo-*` token、无 raw hex/`!important`/transition；`.evo-body-reader` 无 CSS 规则（DOM 钩子） |
| `fromMarkdown` mdast oracle（overlay 只读） | `\t```\n[text][ref]\n\n[ref]: https://example.com` 解析出 `code + linkReference + definition`；4 空格版本同结构但 scan 会拆段（说明 tab 规则是 Q-10 根因） |

## 8. 未完成 / 未验证 / 范围边界

- **未运行**：ci-overlay、build-lib、build-client、prepare-release/verify-release-artifacts、G01–G12 全量门禁、G05 live、G07 mutations、发布/pack；未碰 3080/3127/桌面。
- **未复跑全量测试**：仅跑 3 个 flat 测试文件（14 pass）；`routes.test.ts` 因缺少 `@deepseek-ai/schemastery` 未能在此 flat 环境运行。`evidence/full-tests.log` 的 624 结果未独立复验。
- **未做真机/浏览器**：未启动/连接宿主、未重跑 `cdp-accept.mjs` 或改动验收脚本；视觉/暗色/16px/390/键盘/20 卡长任务未验证；Q-08 的脚本判断来自读取 lab 脚本与已提交结果，未运行它。
- **性能测量边界**：纯函数 flat 导入（v26.15.1，单机、warm 3 次、CJK/非 CJK 合成正文），不是完整 HTTP 路由的 P95，也不是 200k 段满负载；但 Q-01/Q-02 的耗时在允许上限的约 96% raw（Q-01 满 1000 段；Q-02 7,996/8,000 行）处稳定 >3s，足以否定“≤1s”；未做 CPU profile 归因到具体行（机制由代码 + 对照实验确定：one-changed 54ms vs all-changed 1865ms；scan/pos/builder 分段计时）。
- **未验证的设计面**：多语言母语审校/en/de/ru 截图、Windows 桌面/其他浏览器、旧宿主 skew 真机、永久 `content-missing` 重试文案、脚注重复 id、外链图片隐私面（均沿用实现文档的未验证口径，未扩大审查）。
- **未修改任何既有文件**；仅新增本报告。临时脚本在 `D:\dsh\_lab\review-0.77.0\code\`，未入仓。

## 9. 给 lead 的一句话

先做 Q-01/Q-02（性能阻塞）+ Q-03/Q-04/Q-05（三处可复现错误）+ Q-06（1 行防回归），同时把 Q-08 的“28/28 含性能”口径改真实；Q-09 三套解析器合并为单遍 line facts 是最值得的一次结构清理，可把 Q-03/Q-04/Q-10/Q-11 一并收掉；其余按 P3 记债，不单独拦 0.77.0。
