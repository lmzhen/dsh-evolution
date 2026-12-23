# 0.77.0 发布前审查 — 正确性 / 边界 / 真 bug 透镜（上下文独立）

- 审查者：`review-bugs`（新会话，仅依据本提示、仓库源码与实测）
- 审查基线：`e67b3da1d`（工作树干净）；范围：`e90dc4f81`（阅读）、`562fae32c` + `e7c7e59c9`（改动预览）
- 依据：`audits/skill-changes-preview/CHANGES-PREVIEW-DESIGN.md` v3.3 §13/§14、`REVIEW-CLOSURE.md`、`IMPLEMENTATION-AND-ACCEPTANCE.md`
- 约束：只读仓库与 overlay；未运行 publish/build，未改 3080/桌面；所有复现脚本在 `D:\dsh\_lab\review-0.77.0\bugs\`（只新建本文件于仓库内）
- 实测环境：Node v26.15.1；flat `packages/evolution/src/...`（`--import ./loader.mjs` 把 `yaml` 指到 overlay 的只读副本）；平台解析器用 rc.4 真实 `parseGfmWithMath`（GFM+CJK strong+math+windows-path+local-image，`upstream-rc4/packages/client/ui-primitives/src/client/markdown/parse.ts`，只读 import）
- 复现脚本：`diff-scan.mts`（片段 AST 差分）、`fuzz2.mts`/`fuzz3.mts`（随机语料）、`pos-probe.mts`/`probe-pos2.mts`/`probe-html.mts`（位置/HTML/数学/setext）、`probe-focus.mts`/`probe-focus2.mts`/`final-repros.mts`（focus/probe，输出存 `final-repros.out.txt`）、`probe-build.mts`（build/meta/fallback）、`probe-diff.mts`、`probe-routes.mts`（`runQueryOp` 假 deps）、`probe-client.mts`

---

## 1. 结论

- **无 P0/P1**：未发现崩溃、数据损坏、越权、注入、响应结构破坏或默认路径整页不可用。`buildHistoryChanges` 全程不抛（顶层 try/catch，含 meta 递归异常场景）；路由/契约/缓存/摘要状态机与设计基本一致。
- **确认 2 个 P2（用户可见的预览行为错误）、若干 P3（边界解析/文案标注/设计口径差异）**。P2 都集中在“改动预览默认开启”后的主路径：
  1. **B1（P2）`focus` 字符窗口：截断尾部的公共后缀时既不输出 `…` 也不标 `clipped`**。长句/长列表项/长表格行/长标题只改开头几个字时，“改动处”只剩约 25–28 码点、无省略号、标签仍为“改动处”而非“改动处（只摘录了一部分）”。`final-repros.mts` 可稳定复现；现有测试只测了“前缀/后缀都 >24”和超长 diff 的样例，未覆盖此分支。
  2. **B2（P2）句级多 run 路径：`joinUnits` 加了前后 `…`（真实截断）但 `clipped` 仍为 false**；`clipped` 只看 `runs.length>3`，没看是否真的省略了上下文。中文长句/英文长段改中间一句即出现“带 `…` 却标‘改动处’”。
  3. **B3（P2→受触发面影响可列 P2/P3）`lineFacts`/`positionsFor`：HTML type7 单标签行在段落中间（或列表项懒惰续行中）被当作“HTML 块直到空行”，导致紧随其后的 ATX 标题不被建栈**：平台实际解析为 `paragraph | heading | paragraph`，卡片缺 `位置：安装`、摘要 `涉及章节` 漏节；同一根因使 `text\n<b>\n---`（平台是 setext 标题）被标成 `start:true` → 卡片 `位置：开头`。触发形态：段落下一行无空行地出现独立 `<b>`/`<br>`/`<img ...>` 等非块标签，然后接标题或 `---`。
  4. 其余 P3：type7 带引号属性含 `>` 误判；`</pre >` 提前闭合 raw HTML；脚注 + `$$`/`\[` 被拆段；`scanSegments` 无 HTML type6/7 状态；合法 angle-bracket 目的链接误退 plain；空标题路径产生 ` › B`/`… › `；`detectSetext` 把脚注定义/空目的定义当“定义样行”；表格判定只认旧侧且单列不认；表头上下文截 60（设计 80）；多行 run 无 1 行上下文。
- **发布建议**：P0/P1 = 0。B1/B2 是默认“改动预览”在**常见编辑**（长中文列表项/长英文段首词改动、长段落改中间句）下给出错误截断/错误“非摘录”标注，建议**发布前修掉并补回归**（改动集中在 `focus.ts` 的 `charWindow`/`joinUnits`/`clipped` 汇总，风险低）。B3 触发较窄但属“位置/涉及章节”核心信息错误；若本轮不修，必须在 `docs/features.md` 已知限制中写明 type7 在段落内续行时不建栈，并按“带病不发”口径由 lead 决定是否阻断。其余 P3 可延后，不阻塞（但 B7/B8/B9 建议至少记入已知限制）。
- 另：`IMPLEMENTATION-AND-ACCEPTANCE.md` §5 已承认“解析差异……仍可能与平台解析有边角差”“>400 行 focus 回退……未真机”“error/missing 未真机”，但 §2.3 声称“零侧 clipped 修复为仅在文本窗口真实带省略时标 clipped”与 B1/B2 相矛盾；`REVIEW-CLOSURE.md` 的“已闭合”只覆盖设计条目，不覆盖下列新反例。

---

## 2. 确认 bug 清单（按严重级）

> 格式：位置 / 最小输入 / 实际输出 / 期望（依据）/ 影响 / 建议修法 / 回归断言。

### B1（P2）focus 字符窗口：尾部公共后缀被静默截断，无 `…` 且 `clipped:false`

- 位置：`packages/evolution/src/domain/history-changes/focus.ts:41-54`（`charWindow`，尤其 51-52 行 `(a.length - s > CONTEXT ? '…' : '')`）、`:146-150`（`trimmed = startsWith('…')||endsWith('…')`）、`:163-169`（最终 `clipped`）；阈值 `:7` `CONTEXT=24`。
- 依据：设计 §5.6（`CHANGES-PREVIEW-DESIGN.md:147,149`）：“单 run 用行内公共前后缀差异段；任一截断/超 run/超上限 → `clipped:true`”；§13.6（`:345`）；§14.3（`:377`）。
- 根因：尾部省略号条件用了 `a.length - s > CONTEXT`（= 差异结束位置 >24），正确条件应是 `s > CONTEXT`（公共后缀本身被截掉 >24 个字符）。当差异结束位置 ≤24 而公共后缀 >24（即“改开头”）时：`postA` 只取 24 个后缀字符，其余后缀被丢弃，却没有 `…`；`trimmed()` 因此为 false，`clipped` 落成 false。另外当差异结束位置 >24 且 `s ≤ 24`（如差异在 300 字符处、后缀已完整包含）会**多加**一个尾部 `…`（`…xxxOLD…`），同样来自该条件写错。
- 最小复现（`final-repros.mts`，真实 `buildHistoryChanges`）：
  - 旧 body：`- 第一步：先安装依赖并检查环境变量是否完整，然后运行初始化脚本确认数据库连接正常。\n- 第二步：保持不变。`
  - 新 body：`- 第1步：先安装依赖并检查环境变量是否完整，然后运行初始化脚本确认数据库连接正常。\n- 第二步：保持不变。`
  - 实际 `changes[0].focus`（29 行 body 经 `readSkillDoc` + scan 后该段为单段；`oldText` 全文见脚本输出）：
    - `old = "- 第一步：先安装依赖并检查环境变量是否完整，然后运行初"`（28 码点）
    - `new = "- 第1步：先安装依赖并检查环境变量是否完整，然后运行初"`（28 码点）
    - `clipped: false`，且字符串无 `…`；被省略的尾部约 20 个汉字（“始化脚本确认数据库连接正常。”部分）。
  - 英文同类：`This is a very long instruction paragraph ...` → `That is a very long instruction paragraph ...`：`old = "This is a very long instruct"`（28 码点）、`clipped:false`，整句其余 ~150 字符无提示丢失。
  - 纯函数最小：`buildFocus('X'+'a'.repeat(100), 'Y'+'a'.repeat(100))` → `old="X"+"a"*24`（25 码点）、`clipped:false`；`buildFocus('x'.repeat(10)+'OLD'+'b'.repeat(25), 'x'.repeat(10)+'NEW'+'b'.repeat(25))` → 37 码点、`clipped:false`（少 1 个 `b` 也无省略号）。
- 影响：默认“改动预览”下，长行改开头时“改动处”只显示前 ~25–28 码点却自称完整摘录（标签“改动处”而非“改动处（只摘录了一部分）”），用户可能据摘录误判改动范围；改前/改后全文卡仍在下方，不丢数据。
- 建议修法：`charWindow` 尾部条件改 `s > CONTEXT`；`clipped` 由“是否真的省略了内容”决定（`p > CONTEXT || s > CONTEXT || oldClip.clipped || newClip.clipped || runs 被截`），不要把“文本里本来就有 `…`”当唯一判据（可让 `charWindow`/`joinUnits` 返回 `truncated` 标志）。同处加码点单测。
- 回归断言：`buildFocus('X'+'a'.repeat(100),'Y'+'a'.repeat(100)).clipped === true` 且 `old.endsWith('…')`；`buildFocus('x'.repeat(10)+'OLD'+'b'.repeat(25), ...).clipped === true`；`p=300,s=0` 时不应有尾部 `…`；上述中/英列表项与单句段落经 `buildHistoryChanges` 断言 `focus.clipped === true` 且含 `…`；短行（p≤24,s≤24）仍 `clipped:false` 且全文完整。

### B2（P2）`sentenceRuns`/`joinUnits`：输出带 `…` 的真实截断但 `clipped:false`

- 位置：`focus.ts:68-75`（`joinUnits` 按 `CONTEXT` 截前后并加 `…`）、`:76-95`（`sentenceRuns`，`:91` `clipped = runs.length > FOCUS_RUNS`）、`:168`（最终 `clipped` 只合并 `raw.clipped`、`clip`、表头、`runCount`）。
- 依据：设计 §5.6（`:147`）“任一截断/超 run/超上限 → `clipped:true`”；客户端标签 `SkillDetailChanges.tsx:23` 依 `clipped` 切 `changes.focusPartial`。
- 最小复现（`probe-focus.mts`）：
  - `buildFocus('第一句很长很长很长很长很长很长很长很长很长很长。第二句修改前。第三句也很长很长很长很长很长很长很长很长很长很长很长很长很长。', 同上改“修改后”)` → `old` 56 码点、**以 `…` 结尾**、`clipped:false`。
  - 英文：`'The first sentence is quite long and stays the same here. The second sentence says old words now. The third sentence is also long and unchanged in both versions.'` 改 `old→new` → 输出 90 码点、**以 `…` 开头且以 `…` 结尾**、`clipped:false`。
- 影响：同 B1：显示“改动处”但实际只摘了上下文窗口，未提示“只摘录了一部分”。
- 建议修法：`joinUnits` 返回 `{text, truncated}`（`s>0 || e<chars.length`）；`sentenceRuns` 的 `clipped = runs.length > FOCUS_RUNS || 任一侧任一 run truncated`；`lineRuns` 同理（若将来补上下文）。`buildFocus` 汇总时不要只依赖 `split(' … ').length`（内容含 ` … ` 会误计/漏计）。
- 回归断言：上述两段文本经 `buildFocus` → `clipped === true`；仅 1 个 run 且首尾完整包含（无 `…`）→ `clipped === false`；4 个 run → `clipped === true` 且只保留 3 段。

### B3（P2）type7 单标签行在段落/列表懒惰续行中被当作 HTML 块起点 → 后续 ATX 标题漏建栈；setext 首行误标 `start`

- 位置：`scan.ts:299-344`（`lineFacts`：`htmlUntilBlank` 在 `:308/320/325`；`htmlBlockKind` 返回 `'single'` 在 `:150`）；`positionsFor` `:376-424`；`Scan.ts:430-444`（`detectSetext`）。平台语义：CommonMark type 7 HTML 块**不能打断段落**（rc.4 `parseGfmWithMath` 实测）。
- 依据：设计 §14.2.1（`CHANGES-PREVIEW-DESIGN.md:366`）“type7：整行仅一个完整开/闭标签……”，§13.2.1/§13.2.2（`:299-304`）；§5.3 `start`/`heading`/`section` 口径（`:105-115`）。
- 最小复现 A（标题漏栈）：
  - body（old 与 new 仅末段不同）：
    ```
    para
    <b>
    ## 安装

    正文
    ```
  - 平台 AST（`probe-pos2.mts` / `pos-probe.mts`）：`paragraph[1-2] | heading(2)[3-3] | paragraph[5-5]`（`<b>` 是段落内 inline HTML；`## 安装` 是标题）。
  - 实际：`positionsFor(scanSegments(body))` → `[{"start":true},{}]`；`buildHistoryChanges`（`正文`→`正文改`）→ `{"kind":"modified","focus":{...},"oldText":"正文","newText":"正文改","mode":"markdown"}`，**无 `newSection`**。
  - 期望：`正文` 的 `newSection === "安装"`（卡片 `位置：安装`，摘要 `涉及章节：安装`）。
  - 同现象：`<img src="x">`、`<br>` 等独立非块标签；列表项懒惰续行 `- item\n<b>\n## 安装\n\n正文` 平台 AST `list[1-2] | heading[3-3] | paragraph[5-5]`，实际同样 `[{"start":true},{}]`。
- 最小复现 B（setext 误标开头）：
  - body：`text\n<b>\n---`（+ `\n\nbody`）；平台 AST：`heading depth=2 [1-3] | paragraph[5-5]`（`<b>` 不打断段落，`---` 是 setext 下划线）。
  - 实际：`positionsFor` → `[{"start":true},{}]`；把首行改成 `text changed` 后 `buildHistoryChanges` → `{"kind":"modified","newStart":true,...,"oldText":"text\n<b>\n---",...}`。
  - 期望：setext 首内容段不标 `start`（设计 §13.2.2/§5.3；`start:false`），卡片不应显示 `位置：开头`。
- 影响：仅“位置 / 开头 / 涉及章节 / heading 标志”元数据错误（片段渲染本身仍用平台解析器，卡片内容正确）；触发需段落后无空行紧跟独立 type7 标签再接标题或 setext 下划线。`changes-title`、`changes-notitle` 种子未覆盖该形态。
- 建议修法：`lineFacts` 维护 `inParagraph`（上一“块”为 text 段落/列表项/引用/脚注段且未遇空行/块起点）；`single` 仅在 `!inParagraph` 时置 `htmlUntilBlank`（`block`/raw type1–6 可打断段落，保持现行为）；`detectSetext` 的 `isParagraphLike` 已排除 `htmlBlockKind !== null`，修掉 type7 后 `text\n<b>\n---` 自然恢复 setext=true。补平台差分测试（本仓库 `tests/**` 不 import mdast，可在 lab oracle 冻结断言：`<b>` 后 `## H` 建栈、`text\n<b>\n---` 为 setext）。
- 回归断言：上面 A/B 两例 `positionsFor` 分别为 `[{"start":true},{"section":"安装"}]`（首段 start 允许）与 `[{},{}]`；`buildHistoryChanges` A 得 `newSection:"安装"`、B 无 `newStart`。

### B4（P3）type7 单标签正则不接受引号属性里的 `>`：`<a title="x>y">` 被当文本，后续标题错误建栈

- 位置：`scan.ts:150` `/^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*$/`（`[^<>]*` 不允许属性值内的 `>`）。
- 最小复现：body `<a title="x>y">\n## 安装\n\n正文`，改 `正文`→`正文改`。
  - 平台 AST（`probe-pos2.mts`/`pos-probe.mts`）：`html[1-2] | paragraph[4-4]`（`<a title="x>y">` 是合法完整 open tag → type7 HTML 块直到空行，`## 安装` 是块内原文，不是标题）。
  - 实际：`buildHistoryChanges` → `{"kind":"modified","newSection":"安装",...}`；`positionsFor` 第二段 `{"section":"安装"}`。
  - 期望：无 `newSection`（平台无标题 安装）。
- 影响：仅位置/涉及章节（及卡片 `heading` 判定）；HTML 提示 `htmlFlag` 仍能触发（`probe.ts:119` 的 `<a title="x>` 片段命中 `a`），故不是提示缺失。
- 建议修法：`htmlBlockKind` 的 type7 判定改为“解析一个完整 open/close tag”（允许 `'...'`/`"..."` 属性值内含 `>`、允许空白/`/`），或直接复用平台同源规则；补 `<a title="x>y">`、`<a title='a>b'>`、`<span title="[x]">` 回归。
- 回归断言：`positionsFor(scanSegments('<a title="x>y">\n## 安装\n\n正文'))` 第二段无 section；`<a title="a b">\n## 安装` 仍为 html 块（现有行为）；`<span>text` 不误判。

### B5（P3）`rawHtmlOpen` 的闭合正则 `</pre\s*>` 接受 `</pre >`/`</script\t>`，平台不接受 → raw HTML 提前结束

- 位置：`scan.ts:138-139`（`new RegExp('</' + tag + '\\s*>', 'i')`，`same` 与 `close` 同用）。
- 平台语义：CommonMark type 1 end condition = 行内含 `</pre>`（大小写不敏感）；`</pre >`、`</script\t>` 不结束（rc.4 oracle 实测：`<pre>\n</pre >\n## H\n\nbody` → 单个 `html` 块覆盖全文）。
- 最小复现：body `<pre>\n</pre >\n\n## 安装\n\n正文`，改 `正文`。
  - 平台 AST：`root > html "<pre>\n</pre >\n\n## 安装\n\n正文"`（整篇一个 html 块；无标题）。
  - 实际：`positionsFor` → `[{"start":true},{"heading":true},{"section":"安装"}]`；`buildHistoryChanges` → 正文卡 `newSection:"安装"`。
  - 期望：无 `newSection`；`<pre>` 所在段应吞到 EOF（与平台一致）。
- 影响：边界形态；位置错误；若 `## 安装` 行本身被改，卡片会把它渲染成标题而整篇是字面原始 HTML 文本（平台 `html` 节点按字面展示），属片段语义不一致。`</PRE>`（仅大小写）平台**会**结束（实测 `pre-close-upper` AST `html|heading|paragraph`），修法不要误伤大小写。
- 建议修法：`rawHtmlOpen` 闭合用 `</tag>`（大小写不敏感、不允许 `\s*`）；`same` 同改。回归：`</PRE>` 闭合、`</pre> tail` 闭合（行内含即可）、`</pre >`/`</script\t>` 不闭合；`<pre>` 未闭合到 EOF 与平台 AST 一致。

### B6（P3）脚注定义 + 未缩进 `$$`/`\[` 显示数学：平台把数学并入脚注定义（懒惰续行），scan 拆成两段

- 位置：`scan.ts:239-245`（脚注态遇 `protectedStart` → `flush()`）、`:203-208`（`protectedStart` 含 `mathOpen && mathClose>=0`）；设计 §14.1.3（`:363`）写“新保护起点（围栏/`$$`/`\[`/HTML 原始块/新 `[^n]:`）结束脚注态”。
- 平台语义（rc.4 oracle）：`[^1]: first\n$$\nx = 1\n$$\n\nafter` → `footnoteDefinition(paragraph "first", math "\nx = 1\n") | paragraph`；`\[…\]` 同（`probe-html.mts`/`probe-one.mts`：`fn-math-unindented` AST `footnoteDefinition > [paragraph, math]`）。而围栏/HTML 注释/pre 确实结束脚注（`fn-fence-unindented`/`fn-comment` 实测）。
- 最小复现：old body `[^1]: first\n$$\nx = 1\n$$`，new body 同改 `x = 2`（`probe-build.mts` `fn-math-only`）。
  - 实际：`scanSegments` → `["[^1]: first", "$$\nx = 1\n$$"]`；`buildHistoryChanges` → 1 张 modified 卡 `oldText:"$$\nx = 1\n$$"`、`newText:"$$\nx = 2\n$$"`、`mode:"markdown"`（卡片里渲染为独立公式块）。
  - 期望：整段保持一个片段 `[^1]: first\n$$\nx = 1\n$$`；卡片经平台渲染为脚注定义内含公式（`两版正文` / 整篇中公式位于脚注区，而非独立正文块）。当前 `改动预览` 把公式显示为正文独立块，与整篇/两版正文位置不同。
- 影响：脚注里写显示公式的形态（作者多在续行缩进 4 格；未缩进时触发）；公式内容仍可见，位置/归属错误，属片段不变量“片段单独渲染=整篇连续行”破坏。
- 建议修法：脚注态下对 `$$`/`\[` 不按保护起点 flush；先与 oracle 确认含空行的多行数学在脚注中的归属（`[^1]: note\n$$\nx\n\ny\n$$` 之类），再决定“整段并入脚注”还是按平台 `closingDelimiter` 的 `withinParagraph` 结果分派。若按设计原样保留，必须在已知限制中写明该差异（当前 `IMPLEMENTATION-AND-ACCEPTANCE` 只泛称“边角差”）。
- 回归断言：oracle 冻结上述 AST；`scanSegments('[^1]: first\n$$\nx = 1\n$$')` 长度 1（或与 oracle 块范围一致）；围栏/注释仍分 2 段（现有 `fn-fence-unindented`/`fn-comment` 不变）。

### B7（P3）`scanSegments` 无 HTML type6/7“到空行”状态：块内脚注定义/保护起点会触发 flush

- 位置：`scan.ts:247-273`（`htmlBlockKind(line) !== null` 只 append + 清 listStack；无 `htmlUntilBlank`）与 `:239-245`（脚注态）。
- 平台语义：type6/7 HTML 块从起始行到**空行**（或 EOF）都是原始 HTML；其中 `[^1]: note`、`<pre>`、`<!--`、`$$` 都不开始新块。
- 最小复现（`probe-build.mts` `html6-fn-dollars`）：body `<div>\n[^1]: note\n$$\nx = 1\n$$`，改 `x = 1`→`x = 2`。
  - 平台 AST：单个 `html`（`<div>` type6 一直无空行到 EOF；`$$…$$` 是原始文本，按字面显示，不渲染 KaTeX）。
  - 实际：`scanSegments` → `["<div>\n[^1]: note", "$$\nx = 1\n$$"]`；卡片 `oldText:"$$\nx = 1\n$$"`、`mode:"markdown"` → 卡片里 KaTeX 渲染公式；与整篇字面文本不一致。
  - 另一形态：`<div>\n[^1]: note\n<pre>\nold-text` → 平台单个 html 块；scan 拆 `<div>\n[^1]: note` + `<pre>\nold-text`；卡片会把 `<pre>` 当新块（`html:true` 提示 + 片段），丢 `<div>\n[^1]: note` 上下文。
- 影响：极窄（HTML 块内先出现脚注定义再出现保护起点）；raw HTML 平台按字面文本渲染，内容不丢，但 `mode`/片段归属错。
- 建议修法：`scanSegments` 增加 `htmlUntilBlank` 状态：`htmlBlockKind === 'block'|'single'` 时置位；置位时后续非空行只 append（并照常 `applyList`? 不需要——HTML 块内无列表；blank 清状态）不再进入 fence/math/raw/footnote 分派。与 type7 修复（B3）一起做更稳。
- 回归断言：对 `<div>\n[^1]: note\n$$\nx = 1\n$$` 期望 `scanSegments` 长度 1 且整段作为单片段 AST 与整篇一致（oracle）。

### B8（P3）`refsFlag`：合法 inline link 的尖括号目的地址 `[site](<https://example.com>)` 误退 plain

- 位置：`probe.ts:108-114`：先 `masked.replace(/<[^>]*>/g, ' ')`（110 行）再匹配 inline；inline 正则 `:111` 本身允许 `<…>` 目的。
- 依据：设计 §13.3.1（`:317`）“合法 inline link/image：`!?[text](dest)`，dest 非空、无空白/控制字符……放行”；且 `[x]()` 才拒。平台 mdast：`[site](<https://example.com>)` 是 `link`（合法 CommonMark）。
- 最小复现：old `See [site](<https://example.com>) here.` → new `... changed.`（`final-repros.mts` / `probe-focus.mts`）。
  - 实际：`mode:"plain", reason:"refs"`，`oldText:"See [site](<https://example.com>) here."`。
  - 期望：`mode:"markdown"`（合法 inline link 渲染为链接）；仅 `[site](<a b>)`（空白）与 `[site](<>)`（空 dest）保持 plain。
- 影响：产物降级为纯文本，不丢内容、不误渲染（保守方向）；但与“合法 inline 放行”承诺不符，且是常见写法（URL 含括号/空格时用 `<>`）。
- 建议修法：先移除合法 inline link/image，再做 `<[^>]*>` 标签掩码；或让标签正则跳过 `](` 之后的目的地址。回归：上述 markdown；`[site](<a b>)`、`[site](<>)`、`[site]()` plain；`[site](https://e.com/a(b)c)`、`![alt](https://e.com/a.png)` 仍 markdown。

### B9（P3）空标题文本导致章节路径畸形（` › B` / `… › ` / `A ›  › B`）

- 位置：`scan.ts:355-372`（`clipPath` 不跳空段；`acc===''` 分支会落到 `'… › ' + cpSlice(tail, 237)`）、`:346-352`（`stripHeading` 对 `## ` 得 `''`）、`:403-418`（空文本入栈）。
- 最小复现（`final-repros.mts`）：`positionsFor(scanSegments(body))`
  - `# \n## B\ntext` → `[{"section":" › B"}]`（期望 `B`，或至少不带前导分隔符）
  - `## A\n## \ntext` → `[{"section":"… › "}]`（期望 `A`）
  - `## A\n### \n#### B\ntext` → `[{"section":"A ›  › B"}]`（期望 `A › B`）
- 影响：标题为空文本时卡片“位置”/摘要出现孤立分隔符；平台正常渲染空标题（`heading depth` 无文本），属合法 Markdown；真机种子（`changes-title` 等）未覆盖。
- 建议修法：`clipPath` 先 `filter(p => p !== '')`；空栈/空路径返回 `undefined` 而非 `'… › '`；`positionsFor` push 时忽略空文本标题或保留但 clipPath 过滤。回归断言：上述三例分别得 `B`、`A`、`A › B`；全空标题 `headingOnly` 不产生 `section`。

### B10（P3）`detectSetext` / `isDefinitionLike` 过宽：脚注定义、空目的定义行被当“定义样行”

- 位置：`scan.ts:373` `isDefinitionLike = /^ {0,3}\[[^\]]+\]:/`（会匹配 `[^1]: note`、`[x]:`）；`:430-444`（`detectSetext` 跳过定义样行后判 text）；`:268`（`scanSegments` 的 setext 判定同样用 `isParagraphLike`，而 `isParagraphLike` 不排除定义样行，故 `[x]:\n---` 被当 setext）。
- 平台实测（`probe-pos2.mts`）：
  - `[x]:\n---` → `heading(2)[1-2]`（空目的不是 link definition；`---` 是 setext 下划线）；实际 `positionsFor` → `[{"start":true}]`（应无 `start`，属 setext 首段）。
  - `[^1]: note\nb\n---\n\nbody` → `footnoteDefinition[1-2] | thematicBreak[3-3] | paragraph[5-5]`（无标题）；实际 `positionsFor` → `[{},{}]`：`detectSetext` 跳过脚注行后误判 `b\n---` 为 setext，导致首段（脚注+hr）没有 `start:true`；期望首内容段 `start:true`（或至少不因 setext 误判）。
  - 设计 §14.2.2（`:367`）明确“段首可跳过若干链接定义样行（`^ {0,3}\[[^\]]+\]:`）”，所以代码与设计字面一致，但该正则与平台“真正 link reference definition”不一致；按设计测试 `[r]: /url\n---` 仍应保持非 setext（平台 `definition | thematicBreak`），不能改成“所有 `[...]:` 都不跳过”。
- 影响：仅 `start` 标志（`位置：开头` 显示/缺失），触发少；`[x]:` 空目的写法少见。
- 建议修法：区分脚注定义 `^ {0,3}\[\^[^\]]+\]:`（不跳过）与真 link definition（`\[\^?…\]:\s*\S` 且有目的）；或最小改：`isDefinitionLike` 排除 `[^` 前缀并要求 `:` 后有非空目的，再以 oracle 对 `[x]:\n---`、`[r]: /url\n---`、`[r]: /url\ntext\n---`、`[^1]: note\nb\n---` 钉回归。

### B11（P3）表格表头上下文：单列表格不认；只检查旧侧；截 60 而非设计 80

- 位置：`probe.ts:22` `TABLE_SEP` 要求 ≥2 个分隔单元（`(?:\|\s*:?-+:?\s*)+`）；`focus.ts:128` `if (!isTableSegment(oldText)) return ...`（只判旧侧）；`:131-132` `clip(oldHeader, 60)`；`:133` 旧/新表头分别取各自首非空行。
- 依据：设计 §5.6（`:151`）“以原片段首两非空行判定表格（含 `|` + 分隔行）；改行 run 不含表头时，run 前加该侧表头行（截 80 码点）+`\n…\n`”；§11（`:266`）“表格表头上下文截 80”。
- 复现 1（单列）：`buildFocus('| 名称 |\n| --- |\n| 发布 |', '| 名称 |\n| --- |\n| 发布改 |')` → `{old:"| 发布 |", new:"| 发布改 |", clipped:false}`（无表头）；平台 `| 名称 |\n| --- |` 是合法单列表格；`isTableSegment` 实测 false（两列 true）。
- 复现 2（只判旧侧，新侧误加“假表头”）：old `| 名称 | 状态 |\n| --- | --- |\n| 共享 | 行 |\n| keep | x |`（旧侧是表），new `| 共享 | 行 |\nchanged`（新侧不是表）（`b12.mts`）→ 实际 `focus.new = "| 共享 | 行 |\n…\n … changed"`：把新侧首行（实为与旧表匹配的普通文本行）当表头加 `…`；`focus.old = "| 名称 | 状态 |\n| --- | --- | … | keep | x |"`，`clipped:true`。期望新侧不带表头前缀（新侧不是表）。
- 复现 3（截 60 vs 80）：old/new 表头 `| `+80×`列`+` | b |`，改 `| a | b |`→`| a | c |` → `focus.old` 总长 72；表头被截成 59 个 `列` + `…`（=60 包括 `| `），而设计口径为截 80。
- 影响：表格 focus 可读性/口径；单列表格（含仅一列的状态表）无表头；跨类型改写时新侧出现误导性“表头”。
- 建议修法：`TABLE_SEP` 改为允许单列（如 `^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$` 且要求首行或分隔行含 `|`）；`withTableHeader` 分侧判断 `isTableSegment(oldText)`/`isTableSegment(newText)`；截断改 `80`（总 240 限制仍由 `clip` 兜底，`clipped` 保留）。回归：单列表格带表头、旧表→新非表不带假表头、新表→旧非表新侧带表头、表头截 80。
- 备注：`headerCut` 目前只要加了表头就令 `clipped:true`（因为 `…` 表示省略了中间行）；可保留。`isTableSegment` 用 `lines.filter(...)` 取首两非空行符合设计。

### B12（P3）多行 `lineRuns` 未带“前后至多 1 公共行上下文”

- 位置：`focus.ts:96-116`（`lineRuns` 只输出 LCS 未匹配行；`emit` 只切 `[oi, oEnd)`/`[ni, nEnd)`，匹配锚点被跳过）。
- 依据：设计 §5.6（`:150`）“多行：行 LCS 找不同行 run（≤3，各带前后至多 1 公共行作上下文），run 间 ` … `”。
- 最小复现（`probe-focus.mts`）：`buildFocus('l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8', 'l1\nl2\nl3\nX4\nl5\nl6\nl7\nl8')` → `{old:"l4", new:"X4", clipped:false}`（无 `l3`/`l5` 上下文）；8 行改 2 行 `mod1\nmod2` 也只输出两行。
- 影响：仅可读性/口径（改动行本身完整、`clipped` 无截断时准确）；不造成错误渲染。
- 建议修法：若按设计补齐：每个 run 前后各并入至多 1 个被 LCS 匹配的公共行（注意别把跨 run 的同一行重复、总长仍 `clip` 240 并计 `clipped`）；若决定不补，把设计与验收文档改为“仅不同行，无上下文”，避免“已闭合”口径不实。

### B13（P3，备注性质）内联 HTML 注释里的已知标签会触发 `htmlFlag`；整行注释不触发

- 位置：`probe.ts:117-126`（`htmlFlag` 只在 `maskCodeMath` 里掩“行首注释”，`:74`；内联 `text <!-- <details> -->` 不掩）。
- 实测（`probe-focus.mts`）：`htmlFlag('<!-- <details> -->') === false`（设计 §13.3.4 注释不提示）；`htmlFlag('text <!-- <details> -->') === true`；多行内联 `text <!--\n<details>\n-->` → true。
- 判断：rc.4 平台把 raw HTML 节点**按字面文本**渲染（`render.tsx:376-378`：`omitHtml ? null : node.value`），所以内联注释整段会作为文本显示，其中确实可见 `<details>` 字样，加提示与可见内容自洽；整行注释则按设计不提示。列为“行为不一致/非阻断”，不建议为它改代码；若要严格按设计“注释不提示”，需在 `maskCodeMath` 支持跨行内联注释，同时接受“可见 `<details>` 文本无提示”的反直觉。

---

## 3. 已实测通过 / 未发现问题的点（证据）

1. **现有测试**：`node --import file:///D:/dsh/_lab/review-0.77.0/bugs/loader.mjs --test packages/evolution/tests/domain/history-changes.test.ts packages/evolution/tests/client/changes.test.ts packages/evolution/tests/client/reading.test.ts` → **14 tests / 14 pass / 0 fail**（未跑全量 624；未跑 routes.test 真实 boot，改用假 deps `runQueryOp` 探针）。
2. **片段器 AST 差分**（`diff-scan.mts` + `oracle.mts`；`cases-scan.json` 76 例全部 `ok`：设计 §13/§14 反例列表、列表内容列/围栏归属、脚注空行接列表、数学开闭奇偶、HTML type1–7 常规、setext、表格、缩进代码、引用懒惰续行）。随机语料：`fuzz2.mts` 2,496 例（含脚注/type7）失败 28 例，逐条归因为 B3/B6/B7 及“link definition 跨片段”已知限制（引用/含 `[` 片段走 plain）；`fuzz3.mts` 2,996 例（无脚注/type7）失败 7 例，逐条归因为 type7 在列表/引用内续行的 AST 归属差（如 `- item\n<img ...>` 在整篇属于 list item、单独成段属 sibling；平台按字面文本显示，视觉基本等价）与尾随空行进入未闭合块的边界（已归一化，不是 bug）。未发现列表内容列 5+ 空格、`hasList` lookahead、围栏重开、setext 定义跳过、缩进代码的切段反例。
3. **数学**（`probe-html.mts`）：`$$`/`\[` 在段落、引用、列表、围栏内、KaTeX 非法公式、`$$$`、`\\$$`、`\$$`、单行 `$$a+b$$`、`\[a+b\]`、`$$a$$` 行内、货币 `$5 … $6`、`\$`、单 `$…$`、跨空行 `$a\n\nb$`、`\\(…\\)`、`text \[…\]` 等 20+ 例，片段单独 AST 与整篇一致或仅“过度合并”（渲染仍等于整篇）；未发现数学导致的错误切段（除 B6）。
4. **diff**（`probe-diff.mts`）：设计全部预期吻合：`[A,B,C]→[B,A]` 1 removed + reordered；`→[B,A,D]` removed+added + reordered；`→[B,A,C edited]`（真实长度）modified + reordered；单字符 `C→C edited` removed+added；`[alpha,beta]→[beta edited]` removed alpha + modified beta；纯重排 0 卡 reordered；重复 key `[A,B,A]→[A,A,B]` 纯重排、`[A,A,B]→[A,B]` removed index1、`[A,B]→[A,A,B]` added index1；`[A,B]→[B edited,A]` added0+removed1、reordered false；`[A,B,C]→[B,A,C changed]` modified + reordered；大小写不同按 removed/added/modified；>400 行/空侧/空片段无异常。`MAX_PAIR_CELLS` 超限走 removed+added；相似度阈值、DP tie（pair 优先、skipOld>=skipNew）与设计一致。
5. **focus 其它**：零侧（纯增/纯删）`clipped:false` 且无 `…`；p=24/s=100、p=25/s=100、p=300 前缀/后缀省略、>240 `clip`、`>400` 行与 `>200k cells` 回退 `clipped:true`；表格双列改行带各侧表头且 `clipped:true`；表头自身改动不重复加；`whitespaceOnly` 判定（含大块）；`excerptOf` 240/241 边界；`isLongChange` 800/801、15/16 行、零侧 false。**除 B1/B2/B11/B12 外无问题**。
6. **build/meta/fallback**（`probe-build.mts`）：`missing`/`parse-failed`（空 raw、无 frontmatter、未闭合）/`too-large`（>1000 片段；1000 片段 → ready 1001 总变化 truncated 前 20）/`error` 路径与设计一致；`oldRaw===null` 仅 missing；meta：引号/流式/缩进键序/注释/flow↔indent 不算变化；`user-invocable:false` vs `"false"`、`version:1.0` vs `"1.0"`、数组顺序、嵌套 metadata、`foo:null` vs 缺省、`.inf` vs 字符串 报变化；`1` vs `1.0`、`.nan` vs `.NaN` 不报；unsafe-only 正常；`description` 数字/`null` → `metaUnavailable:true` 且无 meta 卡；`strictFailed` 单侧 → `metaUnavailable`、正文卡正常；`hidden`/`metaTruncated`（2000/2001）符合；`bodyChanged`：纯 CRLF false、纯 BOM false、空白-only 行/`\u00A0` 行 true（后者平台渲染不可见，见“非 bug”）；`refs`/`html`/`large`/`excerpt`/`whitespaceOnly`/20 卡/24k 截断/首条必入/`large`+`whitespaceOnly` 无 focus 无 excerpt 均符合。
7. **probe 其它**：`[x](url "t")`/`[x]()`/`[note](see below)`/`[doc][ref]`/`[doc]`/`[^1]`/`- [x]`/`[注意]`/跨行 code span 均 plain；`[site](url)`/`![alt](url)`/嵌套括号/转义括号/反引号内 `[x](url)`/行内 `$a[x]$`/`\[…\]`/缩进代码/围栏/HTML attr `[x]`/`<https://x>`/`<a@b.com>` 不 plain；`<details>`/`<p>`/`<div>`/`<summary>`/`<Br>`/`<DIV>` 提示；`<P>`/`<Promise<P>>`/`<string> text`/`<string>`/注释行/PI/CDATA/`<?php`/自动链接/邮箱/代码内标签/缩进代码/`a < b > c` 不提示；非法 KaTeX 不误判（build 侧只影响 omitted 判定为 markdown，安全）——除 B8 外无问题。
8. **路由**（`probe-routes.mts`，假 deps 直接调 `runQueryOp`）：无参/false/null → 键仅旧 6 字段（无 `changes`）；true → 追加 `changes` 且 `changePreview(oldRaw, targetText)` 收到非空 oldRaw；首版+true → 无 `changes`、port 未调用、`against:null`；`against` 显式=首版 → 调 port 且 oldRaw=首版文本；`against` 不存在 → `NOT_FOUND{skillId,v,against}`；`against` 内容缺失 → `oldRaw=null`、`missing` fallback、`diffFacts` 以空 old 计 `linesAdded`；port 抛错 → `{fallback,error}` 且旧字段不变；port 缺失 → 同样 `error` fallback（try/catch 捕获）；非布尔 4 类 + `null`/缺省；坏 `includeChanges` + 不存在 v → 先 `BAD_REQUEST{field:includeChanges}`；坏 v + 坏 include → 先 v；坏 include + 首版 → BAD_REQUEST；`versions` 调用 1 次。与 §4.1/§6.3 一致。
9. **客户端纯模型**（`probe-client.mts`）：`resolveDiffModes` 全部边界（hunks=0→[]/null；against null+render/non-render；ready；fallback missing/others；缺 changes）；`summarizeChanges` 组合（noBody、bodyFormatOnly、meta+reorder、metaUnavailable-only/+正文、reorderedOnly/Note、locations ≤6+…、跳过 heading/开头、removed 用 oldSection、truncated 不列子计数、hidden 优先 truncated、only other、meta+空行）；`classifyDisplayBody` 9 例；`classifyPreviewPair` 3 态；`isLongChange` 阈值/零侧；i18n：静态+动态 799 个 `t()` 键引用在 8 语全部存在（唯一“缺失”是正则误抓的模板字符串，非键）；`changesRows`/`readingRows` 无重复键、无未引用行；`changes.field.*` 持字面映射；`reader.changes`/`reader.newOnly` 在 `changes.ts`；旧文案 `整篇对照/Whole-document view/全文比較` 在 src/docs/README 归零；`DEFAULT_DIFF_MODE`/旧 `DiffMode` 已无引用；`PreviewSingle`/`PreviewDiff` 仅被 `SkillDetail.tsx` 使用且签名匹配。
10. **客户端状态/交互（静态核对，未做 React 真机）**：`NormalVersionDiff` hooks 全在早返回前、`rootRef` 挂 loading/failed/undefined/数据四分支、`scrollIntoView` 仅 `ready` 翻转触发；`FirstVersionDiff` hooks 顺序稳定（diff+body 两 query + 2 ref/effect 在早返回前）、失败取 `diff.failure ?? body.failure`、重试两者、`PreviewSingle` 复用同一 `q.skillBody` 键无额外请求；首版请求=1 diff+1 body；正常 changes 请求=1 diff，compare 时才 +body；`:c` key；`chosen` 仅在 `available.includes` 时生效、切换版本/关闭重开组件卸载重置、刷新时保留但会回落默认；`missing` 先于 `!hasDiff`、`missing+hunks0` 只出 missingStat/fallbackMissing 不出“没有差异”；`blankOnlyDiff` 条件与 `SourceBody` 一致；`changesShown` 时隐藏 raw 统计；`d.truncated` 仅 source 非 missing 时提示；`ReadingToggle` 只在 `options.length>1` 显示；`SkillHistory` 关闭/自动清理时 `lastTrigger.focus()`、`aria-expanded`；`PreviewChanges` 无卡不渲染滚动区；`FocusRow/ExcerptRow/MetaCard/PlainBody/MarkdownBody` 长卡折叠、hidden 单值、omitted 提示、HTML 提示+两侧片段、zero-side 只显非空侧与设计一致；`PreviewSingle`/`BodyReader`/`PreviewPair`/`ScrollRegion`/`MarkdownDocument` 未发现由本次改动引入的回归（`PreviewDiff` 去掉 null 分支由 `VersionDiff` 分派替代；`DEFAULT_BODY_MODE` 等未动）。**未在真实浏览器/React 运行时执行，属静态+纯函数验证。**
11. **CSS**：新增规则用到的 `--evo-*` 变量全部在 `tokens.css.ts` 定义（`danger*`、`notice-warn-*`、`accent*`、`ink*`、`line*`、`code-bg`、`fs-12/12-5/13` 等）；无未知变量；颜色组合均为既有页面已用组合（浅色 `--evo-danger #9a3f26` on `--evo-danger-weak #fbf0eb`、`--evo-notice-warn-ink #74452a` on `--evo-notice-warn-bg #fdf9f5`；暗色为浅字+半透明底），未发现明显对比度问题；`.evo-changes-scroll` 限高内滚、卡片 `min-width:0`、焦点/正文 `pre-wrap`+`overflow-wrap:anywhere`、plain 复用 `.evo-codeblock`（`pre-wrap`）→ 未见新的横向溢出源（未做 390/800 真机复测，`IMPLEMENTATION-AND-ACCEPTANCE` §4.12 有历史截图）。
12. **`buildHistoryChanges` 不抛**：顶层 `try/catch` 覆盖 `readSkillDoc`/`scan`/`diff`/`focus`/`meta`；`stable` 对 NaN/±Inf/undefined/数组/对象/嵌套均已处理；YAML alias 成环等极端若抛会被捕获为 `fallback error`（未构造出崩溃输入；路由也再包一层 try/catch）。
13. **阅读功能回归**：`e90dc4f81..HEAD` 仅改 `reading.ts`（删 `DEFAULT_DIFF_MODE`/`DiffMode`）、`SkillDetailReading.tsx`（`ScrollRegion` 加 label、导出 `PreviewSingle`+`regionLabel`、`firstVersionInfoHint`、`PreviewDiff` 改签名为 `against:number`）与 `reading.ts` 文案；`BodyReader`/`PreviewPair`/`PreviewSingle`/`MarkdownDocument` 逻辑未破坏；无旧导出残留引用。

---

## 4. 与文档/验收声明不符（汇总）

- `IMPLEMENTATION-AND-ACCEPTANCE.md:49`（§2.3）“零侧 focus 误标 clipped……修复为仅在文本窗口真实带省略时标 `clipped`”→ 反例 B1（带省略未标、无省略却丢字）与 B2（带 `…` 未标）；该句只验证了零侧场景。
- `IMPLEMENTATION-AND-ACCEPTANCE.md:17` 称 `scan.ts` 覆盖“HTML type1–7、setext 段首定义跳过”→ B3/B4/B5/B10 显示 type7 段中续行、引号属性 `>`、`</pre >`、定义样行边界与平台不同；`:88` 的“边角差”泛称未列这些具体面。
- `IMPLEMENTATION-AND-ACCEPTANCE.md:19` 称 focus “多行 LCS 行运行、表格表头、24 码点上下文……clipped”→ B11（单列/旧侧/60 vs 80）、B12（无 1 行上下文）与设计口径不符。
- `IMPLEMENTATION-AND-ACCEPTANCE.md:5/54-60` 的“624 tests、G01–G07、28/28 真机、预算/freeze”未在本轮复跑（不在本透镜范围；仅确认相关 14 个 flat 测试通过、脚本与证据存在）；其“已验收”不代表上述未覆盖反例闭合。
- 设计 §14.1.3（脚注遇 `$$`/`\[` 结束）与平台不同（B6）；设计 §13.3.1（合法 inline 放行）与 `refsFlag` 实现不同（B8）；设计 §13.2.5/§5.3 的路径保叶未处理空标题（B9）。按“实现以 §14 为准”，B6 属设计本身与平台差；B8/B9 属实现偏离/缺口。

---

## 5. 可接受限制 / 非 bug（已核对，不建议改）

- 引用式/脚注/任务列表/带 title inline/`[x]()`/`[注意]`/方括号 → plain（设计 §11 已知限制）；跨行 code span 含 `[` → plain（保守方向）；片段内 link reference definition 跨段解析不同（segments 含 `[` 一律 plain，渲染无差）。
- `<img ...>` / `<b>` 等 type7 在列表项/引用段落中作为懒惰续行：整篇里属 list item/blockquote 子节点、单独成段为 sibling；平台把 raw HTML 当字面文本输出，视觉等价（fuzz3 的 ast-mismatch 归此类，非用户可见错误）。
- 尾随空行被未闭合围栏/HTML/code 吸收：`html/code/math` 值尾随 `\n` 差异，渲染等价（差分已归一化）。
- `A\n\nB → A\nB`、`## H\n\ntext → ## H\ntext`、紧↔松列表、`> q\n\ncont → > q\ncont`、表格空行断表等 → 0 卡 + `bodyFormatOnly`/`noBody`；设计 §13.4 明确接受并有文案覆盖边界变化。
- 纯 CRLF / 纯 BOM 差异 → `bodyChanged:false`、无卡，`noBody` 文案含“行尾换行/编码”；`原文` 仍逐行显示差异（平台原行为）。
- 空白-only 行（含 `\u00A0`）被 `trim()===''` 视作空行：`bodyChanged:true` → `bodyFormatOnly`；NBSP 段落平台不可见，不造成可见内容丢失/错渲染。
- 数学“过度保护”（KaTeX 非法 `$$…$$`、`$$$` 后仍有闭合、跨引用/列表的 `$$` 等）只合并片段、不切段，片段单独渲染仍等于整篇。
- 首版 ≥51 行 frontmatter 用 `history.body.display` 分类而非截断 hunk（`FirstVersionDiff` 正确传 `firstBodyKind`；`resolveDiffModes` 的 hunk 回退仅影响未传 kind 的调用方/测试）；空 raw 仍 1 diff+1 body（设计明确接受）。
- 首版 `hunks=0` 只可能是 raw 为空（`diffFacts` 对 `''` 返回 0 行），`reader.noBody` 准确；normal `hunks=0` 显示“这两个版本的正文没有差异”，meta-only 因 raw 含 frontmatter 行差必有 hunk，不落入该分支。
- `isLongModified`（probe.ts）为未使用导出（客户端用 `isLongChange`，阈值同）；`AlignItem` 未使用导出；不影响行为（可在质量透镜清理）。
- 单段标题 >120 码点截断无 `…` 标记（设计只写“单段 ≤120”，路径总长截断才加 `… › `）；属口径空白，非阻断。
- `stable` 对 `1`/`1.0` 视为相等（YAML 1.2 同为 number）、`yes` vs `true` 报变化（YAML 1.2 `yes` 是字符串，与平台 YAML 1.2 口径一致）；`foo: null` vs 缺省报变化；`unsafeValues` 不触发 unavailable——均符合设计 §5.7。

---

## 6. 未验证 / 未覆盖（如实声明）

- 未跑全量 624 tests、routes.test.ts 真实 boot、overlay 构建、G01–G07、freeze/budget、publish；未动 overlay/3080/桌面；未做真机 Chrome 渲染（`render.tsx` 仅阅读源码确认 raw HTML 字面输出；`mdast` 差分是语义代理，不是 KaTeX/DOM 字节级渲染）。
- 未做暗色/16px/390/800 真机复测；对比度只按 token 数值估算（未算 WCAG 比值）。
- 未做 8 语母语审校；只验键/占位符/键长/无汉字（现有测试）与文案内容静态阅读。
- 未做 1000 段/200k 压测与 20 卡 longtask；未测 React 交互（焦点回位、scrollIntoView、chosen 在刷新中的真实时序、请求计数）在浏览器中的实际行为，仅静态 + 纯模型核对。
- 随机 fuzz 统计：`fuzz2` 2,496 例/28 失败、`fuzz3` 2,996 例/7 失败（均逐条归因）；未做穷举/最小化器；未 fuzz `focus`/`diff`/`meta` 随机输入（用定向用例）。
- 未构造 YAML alias 环/超大 anchor 的实际 `error` fallback；未覆盖 `Math` 极长公式性能；未覆盖 ``\r`-only`（老 Mac）换行（`locateFrontmatterBlock` 只按 `\n` 切分，属既有 codec 行为，非本次引入）。
- 真实语料（当前库+历史）中上述触发形态（type7 段中续行、脚注+未缩进 `$$`、HTML 块内脚注、表格跨类型改写）的占比未量化；B3/B5/B6/B7/B10 更可能是边角而非主流，但 B1/B2 在常见长行编辑下会出现。

---

## 7. 发布阻塞判断（给 lead）

| 级别 | 编号 | 是否建议阻塞 0.77.0 |
|---|---|---|
| P2 | B1 focus 尾部静默截断 + `clipped:false`；B2 带 `…` 却 `clipped:false` | **建议修后发**（同一 `focus.ts` 小改 + 回归；默认预览主路径、常见编辑可见） |
| P2/P3 | B3 type7 段中续行漏标题 / setext 误标开头 | 建议同批修（`lineFacts` 加 `inParagraph` 小改）；若本轮不修，至少写入已知限制并由 lead 决定是否阻断 |
| P3 | B4/B5/B6/B7/B8/B9/B10/B11/B12/B13 | 不阻塞；建议记入 `docs/features.md` 已知限制，B11/B12 可随 B1/B2 顺手修或降级为文档口径修正 |

若严格执行“P0/P1 全关即可发”：当前 **P0/P1 = 0**；但我不建议把 B1/B2 留到 0.77.x（它们让默认“改动预览”在长行改开头/长段改中句时显示误导性的“完整摘录”），修完复跑上述回归与全量测试即可放行。
