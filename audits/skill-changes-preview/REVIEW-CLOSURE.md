# 独立评审闭环记录 — v3.1 delta 复核 → v3.2 delta 回帖 → v3.3 落回

- 基线：源码 `e90dc4f81`；设计文档 `d8e9dce76`（v3.1）→ `ebdc4667a`（v3.2）→ 本文件同 commit（v3.3）；包版本仍 0.76.0、未发布；3080 仍 0.76.0。
- 方式：均为**新开的上下文独立子智能体**（不使用 fork），只读、未写实现；平台侧用 upstream rc.4 `parseGfmWithMath`/`math.ts` 实测 AST，未真机 DOM。本轮只做设计评审闭环，未写实现代码。

## 1. Round 3 delta 复核（v3.1，3 位新评审）

| 评审者 | 透镜 | 结论 | 是否可进入实施 |
|---|---|---|---|
| `review-protocol-delta` | 协议/可落地性 | `sound with fixes` | 是（前置：B1 空列表 bare 标记、B2 脚注惰性续行；无需再开轮，10 分钟文本回查即可） |
| `review-arch-delta` | 架构/替代方案 | `sound with fixes` | 是（条件式：B1–B3 列表列/保护态、位置 HTML/setext/段首标题；作为 Phase A 首批改动，flip 前绿；无需全轮） |
| `review-product-delta` | 产品/语义/发布 | `sound with fixes` | 否（仅 3 处默认路径：refs 掩码/文案、noBody→原文空框、首版长 frontmatter 归类；修订很小，一次极窄 delta 回查即可，无需全轮） |

v3.1 的三位均确认：A′ 接缝、A″-refs（引用/方括号退 plain + 切片 2 后置）、`strictRoot`、全局 moved 抵消、位置/摘要/fallback/首版/长卡折叠等主体成立；阻断项均为局部规则/文案修正。

## 2. v3.2 delta 回帖（v3.2，2 位新评审）

| 评审者 | 透镜 | 结论 | 是否可进入实施 | 剩余项 |
|---|---|---|---|---|
| `review-closure-pa` | 协议+架构 | `sound with fixes` | 否（先修 B1–B3；局部规则，无需重开全轮或三透镜） | B1 列表内围栏/活动列表内容列；B2 脚注空行接列表合并；B3 HTML type5/6/7 与 setext 首行 |
| `review-closure-product` | 产品/语义/发布 | `sound with fixes` | 否（仅剩 1 处默认文案；改完即可放行，不需要再开一轮设计评审） | `plainRefs` 误称「原文」可看排版（原文只是 raw diff）；其余均闭合 |

两位回帖同时确认：A″-refs 闭合、refs 文案（除该处外）/长文 hedge/长 plain 折叠、noBody/bodyChanged/blankOnlyDiff/bodyFormatOnly/原文非空框、首版 `FirstVersionDiff` + `history.body`、位置/摘要/diff、HTML 探针次序、缺失/解析失败 fallback、旧 30 项/历史口径等均闭合；非阻断建议已一并折入 §14.3。

## 3. v3.3 落回（§14；两位回帖给定最小修正逐条落实）

1. **PA B1**：活动列表内容列栈（`listStack`/`listContentIndent`）；仅 `hasList && openIndent>0 && listContentIndent <= openIndent` 才 `listFence`，否则顶层（闭合列 ≤3；`-   item` 内容列 4 后 `  ```` 为顶层、`    ```` 不闭合→保持到 EOF）；setext 下划线不置列表；列 0 非列表块清栈；补 `-   item`/`col0 重开`/`a\n-\n\n  1. b` 反例。
2. **PA B2**：脚注空行只结束保护态，不结束片段：下一非空 ≥4 缩进→继续脚注；否则交普通 `hasList` 合并（`[^1]: note\n1. a\n\n1. b` 同一片段、b=2）；非空行仅新保护起点结束脚注态；补多段/围栏反例。
3. **PA B3**：type6 `</?(blocktag)(\s|/?>|$)`；type5 `<![A-Za-z]`；type7 任意非原始标签单独一行（单独 `<string>` 属 HTML 块；`<string> text` 不是）；setext 跳段首定义行、排除 thematic break/定义/块；`[r]: /url\n---` 非 setext、`[r]: /url\ntext\n---` 是；HTML 探针与 refs 掩码分开（`<details>` 提示在掩标签前算）。
4. **产品阻断**：`plainRefs` 8 语改为 `这一项含方括号写法或引用/脚注，这里按原样显示；可在「两版正文」查看排版；「原文」可看原始写法（长文只显示前一部分）。`
5. **非阻断折入**：`bodyFormatOnly`/`blankOnlyDiff`/`noBody` 文案（代码块内空行/CRLF 边界）；DTO `bodyChanged` 与键清单（`reader.changes/newOnly/blankOnlyDiff/firstVersionInfoHint`、`changes.bodyFormatOnly/fallbackParse` 等）；`missing + hunks===0` 先判 missing、不出现“没有差异”并列；`<P>`/`<Promise<P>>`/`<string> text` 不提示、`<details>` 提示；`large` 文案；`focusPartial`/`metaUnavailable`/`wholeCompareNote`/`missing` 去重；`heading` 双侧口径；`涉及` 同侧；段首连续标题串取最后；路径保留叶；focus >400 回退首个不同行；长 plain 折叠；`summarizeChanges(t,data)`；en `Sections`；20 卡 ≤200ms；相似度真实长度种子；旧 30 项改写/历史口径。
6. **验收/实施**：两位回帖明确“按最小修正落回后放行、无需再开轮”；§14 已逐条落回，**据此进入实施**（Phase A→B→C；默认 flip 独立 commit；不发布 0.77.0、3080 不动；实施中若出现新阻断按“合并优先/拿不准退 plain/回评审”处理）。

## 4. 未验证/边界

- 平台 AST 证据来自 upstream rc.4 解析器（含真实 `math.ts` 扩展示例）；**未跑真机 `MarkdownText` DOM/Chromium**；8 语母语审校、en/de/ru 真实截图、20 卡 longtask、1000 段/200k 压测、跨版本 skew 真机均留实施/发布前；旧 30 项证据仅历史，不代表新默认通过。
- 切片 2（引用/脚注定义上下文渲染）未实施；门槛：`evidence/refs-cases.json` 冻结反例 + 真实语料 ref/footnote 改动卡占比 ≥10% 或用户要求 + 反例全绿 + 独立评审 + 首选平台同源解析/行映射；DTO 不变、客户端零改动。
