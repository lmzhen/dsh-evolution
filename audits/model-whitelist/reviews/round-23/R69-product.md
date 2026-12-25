# R69 · 产品 / 语义 / 发布 / UX 独立评审（v24）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v24.md`（sha256 `9193b38996a738f414586ed321f1cf85cdf943a21d39f319f4766b169454e601`，已核）+ `COPY-DECK.md`（sha256 `bb29b4e80b5cff013455acb15c180ee6d2b2a2163c153e48ab5d76a269ffcb9e`，已核）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source`（只读核对；未实现、未跑单测/G0、未启动宿主/浏览器/安装/截图）。
- 透镜：产品 / 语义 / 发布 / UX。协议、账本、预算、prepend/ALS 等由 R67/R68 另评；本报告只对**我自己在源码与两稿中核过的内容**下结论，不引用他人未核结论。
- 结论只针对 v24 两稿；"已修"均以我重新读到的文字/源码为准。

## 0. 裁决

**`changes-required`**：无高阻塞；**1 项中阻塞（M1）**：`COPY-DECK.md`（自称"唯一中文母稿"，且 v24:239 写"文案以 COPY-DECK v24 为准"）仍保留两处**工作台直出 `llm.message`、`lastResult` 优先 `llm.message`、"上次结果"= message+计数不二选一**的旧指令，与 v24:137"工作台不直出中文 `llm.message`、用 `llm.op/reason/route` 走 10 条 `t()`、上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`"直接相反。R66 M3 的三个位置里，设计正文与 COPY:197 后半已闭合，**COPY:197 前半与 COPY:198 没有同步**——按母稿实现即退回 8 语界面中文泄漏。最小修正为纯文字改写，不动机制/范围/发布门。

R66 三项中阻塞的设计侧状态：

| R66 项 | v24 设计正文 | 母稿 COPY | 判定 |
|---|---|---|---|
| M1 五项词 | `curatorSummaryText`=`过期/归档/待批/合并/失败`；ResultCard 五组改为同词表（v24:137）；`暂停`消失 | COPY:197 同；COPY:197 还写 `待批/合并/失败` | **闭合**（另见 L7 `待批` 独立 key） |
| M2 坏 review.last | 内层 `ReviewViewOk.lastRunDegraded`；有效=对象且 `at` number，`{}`/空串/`[]`/`"x"`/坏 JSON→降级；findings=0 替换空态、findings>0 `role=status`、`上次复核` 仍 `—`、不入白名单降级（v24:72/224/231、COPY:144） | COPY:144 同步 | **基本闭合**（wire 枚举与"非空/非 null"措辞见 L5/L6） |
| M3 工作台本地化 | 工作台用 `llm.op/reason/route` 走 10 条 `t()`；上次结果单行本地化句+`plainCuratorSummary`；ResultCard 仅 skip 显本地化句；非 skip 不显 message；`reportDegraded` 只失败句（v24:137） | COPY:197 前半、COPY:198 仍为旧路径 | **未闭合（M1）** |

低项：v24 声称"清低项"，但 R66 点名的 COPY:91、COPY:92、COPY:101、COPY:112 与"空保存"命名、`empty-list×unknown`、G0-11 真实 timer/profile 路径、G0-15 快照清单、文档头尾仍未清（见 §2）。均不单独阻塞，但应随 M1 同批清掉。

## 1. 中阻塞（逐条：位置 / 实锤 / 后果 / 最小修正 / 需验证）

### M1（中）工作台 8 语本地化：母稿仍写"显示上述 message / lastResult 优先 llm.message"，与 v24:137 相反

- **位置**：`COPY-DECK.md:197`（句中旧括号）、`COPY-DECK.md:198`（整条）；对照 `MODEL-WHITELIST-DESIGN.v24.md:137`、`:116`、`:224`、`:239`。
- **v24 定稿（:137）**：**"工作台不直出中文 `llm.message`**：`Curator.tsx` 用 `llm.op/reason/route` 走与诊断同一张 10 条 `t(key,{route})` 表本地化；"上次结果"**单行** `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`（390 换行；无计数→仅 skip 句）；ResultCard 仅 `llm.status==='skipped'` 显本地化 skip 句（非 skip 不显 message/不重复五组）"；v24:239"文案以 COPY-DECK v24 为准"。
- **COPY 仍在的原文（逐字）**：
  1. COPY:197：`formatResult` 仅非 skip JSON；非 skip 输出不回归；**上次结果 message+计数（不并入 summaryOf；`summaryOf` 不承担 skip，`plainCuratorSummary` 遇 skip message 原样保留，`lastResult` 优先 llm.message）**；同一条后半才是 "ResultCard 仅 skip 显示本地化 skip 句（按 op/reason/route 走 10 条 key；**不直出中文 message**）… 工作台"上次结果"单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`"。——**同一条 COPY 内自相矛盾**。
  2. COPY:198：**"工作台 ResultCard/"上次结果"显示上述 message（不二选一）；自动 tick 后 `curator.view.llm.message`（经 `CuratorViewData.llm`）在工作台可见；`curator report` 输出白话 message；不再只靠展开 JSON。"**——整条是 v23 旧文，未随 v24 改写。
- **实锤（源码，均我亲自读）**：
  1. `packages/evolution/src/domain/curator/service.ts:376-390,414,426-427`：`run()` 的 `llm` 在域层构造；skip 时 v24 要求 `llm.message` 是**中文完整句**（v24:137、COPY:186-196）；`run().message` 也被改写成该中文句（v24:116）。`routes.ts:407-410,499` 的 `serviceResult` 原样把 `run()` 结果作为 data 返回，因此 `curator.run` 的响应天然带中文 `llm.message`。
  2. `client/workbench/pages/Curator.tsx` 全页走 `t()`（:6-14、:94-96、:127-131），没有直出中文的自由文本位置；`client/models/curator.ts:78-86` 的 `plainCuratorSummary` 也只认 `run:` 串与 `first-run-deferred`，**没有**"skip message 原样保留"的分支；`CURATOR_SKIP_KEYS`（:70-76）只覆盖 paused/interval/active-session/first-run-deferred 这类顶层 `skipped`，与本次 `llm.status='skipped'` 不是一回事。
  3. `client/workbench/pages/Curator.tsx:127-131`："上次结果" 是 `StatRow` 的单个 `value: lastResult`（`wide:true,text:true`）；现有 `plainCuratorSummary` 输出五组本地化计数。若按 COPY:197 旧句"遇 skip message 原样保留 / `lastResult` 优先 llm.message"，`上次结果` 在 de/ru 等 7 语会直接显示中文 skip 句；若按 COPY:198"ResultCard 显示上述 message"，手动 run 的卡片同样直出中文——**正是 R66 M3-1 要闭合的中文泄漏**。
- **后果**：两份文档对同一条主路径给出相反指令。v24:239 明说文案以 COPY 为准；COPY:197/198 又写得具体（"不二选一""显示上述 message""优先 llm.message"）。实现者若按母稿照做，8 语工作台（自动 tick 后的"上次结果"与手动 run 的 ResultCard）出现中文；G0-11 要断言的"8 语工作台本地化 / DOM"会与按 COPY 的实现冲突。若实现者按 v24:137 做，则 COPY:197/198 仍是错的"唯一母稿"，下一轮/验收对稿必再起争议。
- **最小修正（纯文字，改 COPY:197 的旧括号 + COPY:198 整条；v24 正文不动）**：
  1. COPY:197 删去"上次结果 message+计数（…`plainCuratorSummary` 遇 skip message 原样保留，`lastResult` 优先 llm.message）"，改为："`llm.message` 只作 CLI（`curator run`/`curator report`）第 1 行、report artifact 字段与诊断 fallback；工作台不渲染 `llm.message`；自动 tick 后的"上次结果" = `{本地化 skip 句（llm.op/reason/route → 10 条 t()）} · {plainCuratorSummary(t,lastSummary)}`（无计数仅 skip 句）；ResultCard 仅 `llm.status==='skipped'` 显示同一条本地化句 + 五组；非 skip 不显 message。"
  2. COPY:198 改为："工作台 ResultCard/"上次结果"显示**本地化后的 skip 句**（来源 `curator.view.llm.{op,reason,route}`，不是 `llm.message` 原文）；自动 tick 后 `curator.view.llm`（经 `CuratorViewData.llm`）的工作台可见形态是本地化句；`curator report` 输出白话 message（CLI 中文，允许）；不再只靠展开 JSON。"
  3. 同句顺便把数据形状写死（见 L8）：`run().llm` 与 `report.llm` 同构，含 `{status,code?,message?,op?,reason?,route?}`；`normalizeCuratorRun` 保留的是**嵌套 `llm`**（含 `op/reason/route`）与顶层 `message`；`route` 在 `llm`/diagnostic 中是字符串 `provider/model`（不是 `ModelRoute` 对象），否则 `t(key,{route})` 会插出对象。
- **需验证**：G0-11 的 8 语工作台（de/ru 至少）自动 tick "上次结果"、手动 run skip ResultCard；断言 DOM 中不含 `自动整理已跳过` 等中文（非 zh/ja）且不含 `[object Object]`；非 skip 五组不变；0.78 旧 `run:` 串仍解析。

## 2. 低 / 非阻塞清单（建议随 M1 同批清；不单独构成阻塞）

| 编号 | 位置 | 实锤 / 问题 | 最小修正 |
|---|---|---|---|
| L1 | COPY:91；v24:161 | R66 L1-c 未清：冲突只读块计数仍写 `已保存 {savedCount} 个 · 已选 {n} 个`，**缺** `（含 {invalidCount} 个无效配置）`；v24:161 与 COPY:92 都带注记 | COPY:91 对齐为 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`；`invalidCount=0` 省略括号 |
| L2 | COPY:92；v24:131/161；COPY:165 | R66 L1-d/L2-b 部分未清：COPY:92 仍写 `m=总数−3`（v24:131/COPY:165 是 `合法模型数−3`，含无效配置时会多算）；`最新已保存` 无重名消歧；`{draftOnly}`/`{savedOnly}` 仍只"显示名或 id"，v24:131 只对 `{savedNamesFull}` 写明 `provider/model` 消歧 | COPY:92 改 `m=合法模型数−3`（不含无效）；全局规则：**任何展示名重名即 `provider/model` 消歧**（chips/`最新已保存`/差异/动作提示）；COPY:92/165 同步 |
| L3 | COPY:101、COPY:112；v24:142/149；COPY:54/68 | 冻结语义母稿内部不一致：COPY:101 仍写 on→off"**仅 busy 阻止**"（v24:142/COPY:112 是 busy/refreshing）；COPY:112 reset 仍写"仅 busy 或 selectionChanged 禁"（漏 refreshing，与 v24:149/COPY:54"refreshing/busy 冻结 reset"相反）；COPY:112 off→on 条件"panelOpen 且（selectionChanged/坏名单 draft/busy）"漏 `refreshing` 与 `reviewModeDraft`（v24:142 为 `dirty/busy/refreshing/reviewModeDraft`；COPY:68 也有"先取消运行位置选择"提示） | COPY:101 改"仅 busy/refreshing 阻止"；COPY:112 reset 改"仅 busy/refreshing 或 selectionChanged 禁"、off→on 改"dirty / busy / refreshing / reviewModeDraft 阻止"；三处与 v24:142/149 逐字同源 |
| L4 | v24:152；COPY:54/61；对照 v24:160、COPY:57/111 | "空保存"命名冲突仍在：v24:152 标题仍为"空保存"，COPY:54/61 仍用"空保存×panelOpen/空保存仅关模式"；同一状态（modeOn=true、count=0、invalid=0、空草稿、点保存）v24:160/COPY:111 要求**拦截** `至少保留一个模型；或先关闭白名单模式。`，而 v24:152/COPY:54 的"空保存→关闭确认"字面是**关闭模式**。COPY:57 已改名"空名单恢复/关闭"，但设计头/COPY:54/61 未跟 | v24:152 标题改"**空名单恢复/关闭**"；文首加"保存空草稿只走拦截句（v24:160），空名单点恢复默认才走本段"；COPY:54/61 同改；G0-7 加"点保存/点恢复默认"两条断言 |
| L5 | v24:72 vs v24:224/231/COPY:144 | `lastRunDegraded` 的位置已在 v24:224/G0-12/COPY:144 写死为**内层 `ReviewViewOk`**，但 §3.1 的 wire 形状（v24:72）`ReviewViewOk`=既有内层字段+`whitelist?` **仍未列 `lastRunDegraded?: true`**；只读 v24:72 会漏字段 | v24:72 的 `ReviewViewOk` 增 `lastRunDegraded?: true`；`ReviewViewDegraded` 不列它；与 224/COPY:144 对齐 |
| L6 | COPY:144、v24:231 vs v24:224 | 空串归类措辞："lastRaw **非空**且非有效 lastRun（…**空串**…）"——空串又是"非空"的反例；v24:224 已正确写"**非 null**"。按"非空"（`!== ''`）实现会漏掉空串，落到"还没有复核记录"假空态 | COPY:144、v24:231 改为 "`lastRaw !== null`（含空串）；`parseJsonObject(raw)===null` 或对象无数字 `at` → 降级"；G0-12 保留空串断言 |
| L7 | v24:137、COPY:197/206；catalog 现状 | ResultCard 五组改用 `过期/归档/待批/合并/失败`；我核 catalog：`过期/归档/失败` 各 1 个独立 key，`合并` 有（`client/models/skills.ts:90`），**独立 `待批` key 不存在**（`pages.ts` KEYS 只有 ` · 待批 ` 带空格的旧复合碎片、`合并待批`、`待批提案`；`errors.ts:61` 的 `待批` 只在整句 key 里）；`待确认`/`已合并` 独立 key 另有用处（Approval/Merge） | COPY:206 新句清单与 catalog 明确补独立 `待批`（8 语）；`t('待批')` 入 i18n 扫描；同步 ResultCard 快照；`待确认`/`已合并` 保留给其它页 |
| L8 | v24:116、:137、:224；COPY:197 | 数据链措辞未收紧：① v24:116 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}` **未写 `op/reason/route`**，而 v24:137 要求 `report.llm` 含它们、`normalizeCuratorRun`"保留 llm/message/op/reason/route"；② `CuratorRunResult`（`client/models/curator.ts:4-13` 现无 `llm`）未列新增字段；"保留 llm/message/op/reason/route" 未说 `llm` 是嵌套对象还是拍平（ResultCard 规则按 `llm.status`，必须是嵌套）；③ `llm.route`/诊断 `route` 未写类型：若是 `ModelRoute` 对象，`t(key,{route})` 出 `[object Object]`；④ "**`formatResult` 仅非 skip JSON**"与现状不符：`platform/commands.ts:142-147` 对带非空 `message` 的对象先返回 **message**（`curator run` 非 skip 正是 `service.ts:414` 的 `完成：stale…` 中文句，不是 JSON）；只对 `curator report` 是 JSON envelope | 写死：`run().llm` 与 `report.llm` 同构且构造时即含 `op/reason/route`；`CuratorRunResult.llm?: CuratorViewData['llm']`；`normalizeCuratorRun` 原样收窄 `llm`（嵌套）+ `message`；`route` 为 `provider/model` 字符串；`formatResult` 仅服务非 skip 且**保持现行 `curator run` 输出 `完成：…` 句**（`curator report` 非 skip 仍 JSON 不变）；G0-11 断言非 skip stdout 不变 |
| L9 | v24:137、COPY:35/197；styles 现状 | "390 换行"只有验收语，无 CSS 规则、文件清单/预算也未列样式文件；现有 `StatRow`：`extra.css.ts:122` `.evo-stat .evo-v { flex: 0 0 auto; }`，`pages.css.ts:58` `.evo-v.evo-text` 只有 `white-space: normal`（无 `min-width:0;overflow-wrap:anywhere`），`extra.css.ts:86-88` `.evo-stat` 无 `min-width:0`；not-allowed skip 句+计数约 100 字符，可能不收缩而溢出/被 `.evo-view-pad{overflow-x:hidden}` 裁掉 | 写明 `lastResult` 的 `min-width:0;overflow-wrap:anywhere`（或 `word-break:break-word`）与 `.evo-stat` 容器 `min-width:0`；把样式文件列入文件清单/预算；G0-11 在 390 断言 `scrollWidth<=clientWidth` 且"重试/五项计数"不被裁切；COPY:35 同步 |
| L10 | COPY:165、:172-174；v24:101 | empty-list×unknown 仍未完全写死：empty-list 两模板仍 `model=<provider>/<model>`，靠表头"（model 可填实际或 unknown）"和 COPY:165"model 未知时写 `unknown`"推断；"可填实际或 unknown"仍可被读成只替换 `<model>` 槽位→`unknown/unknown` | 统一模板为 `model=<provider>/<model or unknown>`，并注明"模型未知时**整值**写 `unknown`，不写 `unknown/unknown`"；G0-11/G0-15 加 empty-list×unknown 快照（memory 与 skill_manage） |
| L11 | v24:128 vs COPY:142 | `reportDegraded` 的"损坏"未定义：v24:128 是 `report()` 返回 null/抛错；现状 `report()`（service.ts:268-282）只对缺 artifact/kind 不符/缺 content/JSON 解析失败返回 null；合法 JSON 但形状坏（`{}`、`llm:"x"`）会返回非 null 信封，`llm` 安全子集为空、不置 reportDegraded，回落到 `lastSummary` 计数 | COPY:142 改为"report() 返回 null（含解析失败）或抛错→降级；合法 JSON 但缺 `llm`→按无 llm 正常显示计数，不误报"；G0-11 明确该例 |
| L12 | COPY:206；v24:225 | 新增 key 仍是"约 110–140 条"估算，无逐条清单；v24 又新增 `待批` 独立 key、`上次复核结果读取失败…`、`正在读取白名单状态…`、`无法读取复核状态，请重试。`、viewStatus/inactive、`采用最新值/保留我的选择`、`{savedNamesFull}` 等，§2.2 已约 60+ 行，实现前固定时可能 ≥140；client 预算只写"~110–140 key + curator 700–1000 + 余量" | 实现前生成逐条 key 清单（中文+8 语占位符）并固定计数；把 `待批` 等新 key 列入；若 >140 重估 8 语/预算；不把估算当实测 |
| L13 | v24:231 G0-11/G0-15；COPY:200/217 | R66 L3-b/L3-c 未清：① 真实 timer：`rows/curator.ts:67-71` 每 60s tick，service `#enterRun`（service.ts:339-350）在 `lastRunAt===null` 时只写 `first-run-deferred` 基线并返回；首次自动 tick 不会跑 `#nominate`，须 seed `curator.state.lastRunAt` 早于 interval（最小 1h/默认 168h）或注入时钟；v24 只写"自动真实 timer 启用 llmReview"；② profile 路径只有"改 profile 配置"，无绝对路径与 `curatorProvider/curatorModel` 两键；③ condense skip→commands 的 `ok(message)`、`--dry-run` 不输出 content 仍只在 COPY:200 一句；④ G0-15 仍只有"动态 8 语 key/静态测试/COPY-DECK 对齐"，未列重名、3 合法+2 无效冲突、empty-list×unknown、390 长名单、坏名单修复态 reset、modeOn null×诊断/tool 快照 | G0-11 写死 seed/注入时钟与 timer fixture；写 profile 绝对路径+两键；写 condense skip stdout/--dry-run 断言；G0-15 列快照清单（同 R66 L3-c） |
| L14 | COPY:18/28/32/38；v24:186；rows/curator.ts:67-71 | R66 L3-a 未清：主路径（子节说明、开关 hint、reviewEnabled hint）仍未提"自动整理/手动压缩"的模型步骤；`reviewEnabled` hint（COPY:32）"关闭后不会自动总结技能或保存记忆"仍可能被读成关掉所有自动总结，而自动整理由独立 `curator.enabled/autoStart/llmReview` 驱动（`rows/curator.ts:67-71` 只看 curator 设置），`reviewEnabled=false` 时白名单 on 的自动整理仍可运行模型挑选/改写技能（治理模型在名单时）；R66 L3-a 已建议加半句 | 主路径加半句"自动整理和手动压缩技能里用模型的步骤，也只用名单内模型"；`reviewEnabled` hint 加"（自动整理另由整理设置控制）"；不改机制 |
| L15 | v24:175 vs COPY:36/52；R66 L3-e | Section off 仍写 `白名单模式已关闭`，COPY 无此独立 key（只有坏名单句与摘要 `已选 {n} 个 · 白名单模式关闭，暂不生效`、开关值 `已关闭`）；实现可能自造未列文案 | 统一为"开关值 `已关闭` + 摘要条 + 既有 hints"（推荐）或把该句补进 COPY:36/catalog；不要两者并存 |
| L16 | COPY:130-135 vs v24:170-173 | ReviewPage 的 1a/1b/2/4 句只有"不会运行/会被拒绝"，无修复入口/位置提示；Section 有 `打开选择模型`/`恢复默认`/`改为插件内辅助`。ReviewPage 是独立入口，用户看到原因但不知道去哪修（0/0b 有"请重试/检查配置"，3 也是状态句）。既有 enabled=false 亦仅状态句，故非新阻塞 | 低/可选：ReviewPage 1a/1b/2 句尾加"请到会话回顾设置修复"（或 `reviewHeadline` 仅 Section 长句、Page 短句加定位）；若保持现状，至少文档说明 ReviewPage 只显示状态、不提供操作 |
| L17 | v24:224、COPY:144；Review.tsx:52-58 | 坏 last + findings=0 的"空态句"替换未写死是仅 `<h3>` 还是标题+副句；现空态有 `<h3>还没有复核记录。</h3>` 与 `<p>输入 /evolution review 可以立即复核…</p>`；若只换 h3，副句仍引导立即复核（可接受）；若整块替换则副句丢失 | 写死：标题=`上次复核结果读取失败，暂时无法显示。`；副句保留"输入 /evolution review 可以立即复核…"（推荐）；`上次复核` 仍 `—`；G0-12 DOM 断言不含"还没有复核记录" |
| L18 | v24:137、COPY:197 | "上次结果"无计数判定未写：`plainCuratorSummary` 对 `undefined/''` 返回 `—`、对 `first-run-deferred` 返回"首次整理稍后开始，无需操作"、对未知串原样返回；"无计数→仅 skip 句"需明确以 `countsOfSummary(lastSummary)===null` 判定，且 unknown 串不得把旧中文/机器串拼进 8 语行 | 写死：`countsOfSummary(lastSummary)` 非空才拼 ` · {plainCuratorSummary}`；`first-run-deferred`/`undefined`/未知→仅本地化 skip 句；G0-11 加该例 |
| L19 | v24:137、:128；COPY:142/197 | `llm.status==='skipped'` 但缺 `op/reason/route` 的兜底未写（旧报告只可能无 skipped；但腐败/手改 report 可现）；缺字段时 `t()` 无法命中，可能回退显示中文 `llm.message` 或空 | 写死：缺 `op/reason` 的 skipped 不渲染中文 message；显示通用本地化失败句（或仅五组）并记录；G0-11 加该例；`route` 缺失时 not-allowed 用 `unknown` |
| L20 | v24:186 vs v24:30/136；COPY:20 | "更多说明"写"工作台、自动整理和手动整理（包括手动压缩技能 /evolution condense）里**凡是用模型挑选或改写的步骤**都会核对"；但 v24:136 覆盖清单不含 `/evolution curator nominate` job（v24:30：nominate job prompt 只读、job child 工具面 G0-8），`--deep` 手动复核也不在自动门控内（只读、弱写仍拒）。该句对"手动整理"的范围略宽 | 低：把"更多说明"限定为"自动整理与手动整理（run / condense）的模型步骤"；对 nominate/`--deep` 明说"只读、不改技能/记忆；其通过插件工具写入仍会被拒"；不改门控覆盖 |
| L21 | v24:75/176；COPY:139-140；`client/core/query.ts:94-104` | C 端 UX 提醒（非阻塞）：`error` 含"缓存旧 payload + refreshFailure"，ReviewPage 会短路只显示 `无法读取复核状态，请重试。`，丢弃仍可读的旧 findings/feedback；现行页面是旧内容+`刷新失败，仍显示上次读取的内容。`（`Review.tsx:47`）。inactive 分支反而保留旧内容+提示（COPY:138）。保守选择符合"不把旧缓存当实时"，但只读页一次刷新失败即全页空白，信息损失大于设置侧 | 低/可选：ReviewPage 保留旧 findings/feedback/统计（`上次复核` 可显示旧值并标"刷新失败"），仅把白名单状态区隐藏/显示 error 句；或明确接受"error 整页只显示本条"并在 COPY/发布记录说明；不阻塞 |
| L22 | v24:102、COPY:82/138 | `viewStatus='loading'`（含首载/刷新中）即冻结既有 8 字段并阻止保存；首载时 review 卡其余设置会短暂不可编辑，若 q.review 慢/挂起则整卡不可编辑。R66 已接受方向，仅提示边界 | 低/可选：loading 仅冻结白名单 Section，8 字段在首载 ready 前保持既有状态（若安全上必须冻结则保留）；G0-7 记录 |
| L23 | v24:236、:259、:43 | 文档头尾卫生（R66 L4 未清）：§6 标题仍"（v13）"、§7 末行仍"本文件 v17 = 第十五轮全部阻塞修复稿"、§1.4 末仍"发布门槛 §1.4"（实际在 §5 Slice 3/COPY §8）、历史行未列本轮 v24 | 升版顺手改；不影响实现 |

## 3. 核对结果（按要求的四项，逐项给结论）

### 3.1 五项词 / 本地化

- **`summaryOf` 旧机器串**：`domain/curator/run.ts:139-141` 现行 `run: stale:N archived:N pending:N consolidated:N failed:N` / `dry-run:` 前缀；v24:137 保留该格式供 `lastSummary` 与 0.78 旧值兼容；`run.ts:251` 持久化 `lastSummary: summaryOf(report)`；`contract.ts:105` `lastSummary: string | null` 不变——**设计成立**。`run().message` 被 skip 文案覆盖（v24:116）不进入 `summaryOf`，不污染机器串——成立。
- **`countsOfSummary`**：解析旧 `run:`/`dry-run:`；现 `plainCuratorSummary`（`client/models/curator.ts:78-86`）只 `^run:`，设计明确兼容 dry-run 与旧值——**方向成立**；`first-run-deferred`/`—`/未知串保留（L18 需写死）。
- **`curatorSummaryText`**：`过期/归档/待批/合并/失败`（v24:137、COPY:197）与既有 `plainCuratorSummary` 词表（`errors.ts:61`）一致；`暂停`不再出现；`pending` 来源是待批准提案（`run.ts:67-77,104,128-130`），`待批`准确；`consolidated` 同时含已执行与待批合并（`run.ts:127-132`），`合并`比旧 `已合并` 更不误导（旧 ResultCard `待确认/已合并` 与旧摘要已存在三套词；v24 统一为旧摘要两词）——**成立**。ResultCard 改词后 `t('待批')` 需新 key（L7）。
- **两行 CLI 仅 `llm.status='skipped'`**：v24:137/COPY:197 一致；顶层 `skipped`（paused/interval/etc.）不走两行（`service.ts:331-354,432` 的 `#skipped` 无 report/llm）；`unavailable` 不显示为 skip（`service.ts:381-382,414`）——**成立**。`formatResult` 对 `curator run` 非 skip 是 message 不是 JSON（L8 措辞）。
- **工作台 10-key 本地化 / 不直出中文 message**：v24:137 明写，`op/reason/route` 进 `report.llm`/`curator.view.llm`/`normalizeCuratorRun`；10 条文本 v24:119-127 与 COPY:187-196 **逐条脚本比对 10/10 一致**；`更多说明` v24:186 与 COPY:20 **465 字逐字一致**（脚本比对 `len=465`）——**设计成立；母稿 COPY:197/198 相反（M1）**。
- **"上次结果"单行 skip+计数**：v24:137 模板成立；`llm` 缺/计数缺/非 skip 的边界见 L8/L18/L19；390 换行 CSS 见 L9。
- **ResultCard 仅 skip 显本地化句、非 skip 不显 message**：v24:137/COPY:197 后半一致；`result.llm` 数据链见 L8；`result.message` 非 skip 现为 `完成：stale…`（`service.ts:414`），只五组、不显示——成立；旧 `待确认/已合并` 标签与 `合并` 语义已核（上述）。
- **`reportDegraded` 只失败句**：v24:128/137、COPY:142 一致；`report()` 现状与"损坏"词见 L11；`reportDegraded` 时不返回 llm、不显示旧计数——成立。
- **用户是否看到原因+下一步+五项一致、无 `run:` 机器串/暂停误读/中文泄漏**：
  - 原因+下一步：CLI 两行=原因+下一步+五项；工具错误英文 10 模板全部 `[PROTECTED]`+路径+`do not retry.`；Section readError/degraded/modeOn null/bad list/inject/on-empty 均有原因+动作（COPY:40-53）；ReviewPage 1a/1b/2/4 无定位（L16，低）。**设计侧成立**。
  - 五项一致：CLI `curatorSummaryText`、`plainCuratorSummary`、ResultCard 三处词表在 v24 一致（L7 key 数）；**成立**。
  - 无 `run:` 机器串：`plainCuratorSummary` 解析旧串；`summaryOf` 仅持久化；`curator report` 非 skip 仍是 JSON envelope（现状），不含 `run:` 明文；**成立**（前提：不按 M1 旧句把 skip message 塞进 lastSummary）。
  - 暂停误读：`暂停` 仅用于 Curator 页面既有 `自动整理已暂停`/`暂停自动整理`（`Curator.tsx:139-142`），五项里已无 `暂停`；`pending` 叫 `待批`——**成立**。
  - 中文泄漏：设计正文禁止；**母稿 COPY:197/198 仍允许/要求**（M1）。

### 3.2 `lastRunDegraded`

- **内层**：v24:224/G0-12/COPY:144 均写 `ReviewViewOk.lastRunDegraded:true`，不进 `ReviewViewDegraded`；`normalizeReview(view, feedback)` 读内层；`safeReviewView` catch 产生的是整体 `degraded:true`，两者正交——**设计成立**；§3.1 wire 枚举漏列（L5）。
- **六例/七类**：`lastRaw=null`→`lastRun:null`、无标记；`[]`/`"x"`/`''`/`{}`/坏 JSON→`parseJsonObject` 为 null 或对象无数字 `at`→`lastRun:null`+`lastRunDegraded:true`；有效=对象且 `at` number→`lastRun` 正常（`service.ts:483` 实际写入 `at:finishedAt` number；`service.ts:592-593` 现 `parseJsonObject` 对数组/标量/坏 JSON→null，`{}` 现会误判有效，v24 定义已覆盖）；无 raw 不误报——**成立**；"非空"措辞见 L6。
- **Review.tsx**：findings=0 替换空态句（不显示"还没有复核记录"/"这次复核没有需要关注的问题"）；findings>0 统计下 `role=status` 局部提示、不遮发现；`上次复核` 从未定义 `lastRunAt` 得 `—`（`normalizeReview` 由 `lastRun.at` 推导，`Review.tsx:43`）；不隐藏 Section/8 字段、不改白名单 `readError/degraded`——**设计成立**；空态副句见 L17。
- **反馈局部**：`feedbackDegraded` 只影响反馈统计/句（COPY:142），与 `lastRunDegraded`/白名单正交——成立。`feedbackDegraded` 在外层、`normalizeReview` 不接收它，ReviewPage 需直接读 `data.feedbackDegraded`（v24:72 写"feedbackDegraded===true 时…"；`normalizeReview` 只返回 feedback 数组）；实现时勿只看 `model.feedback.length`，否则仍显示"还没有反馈记录"——**G0-12 断言**。

### 3.3 文案 / 状态

- **COPY:59**：已改"仅 mode off 且 count=0 且 invalidCount=0（与 panelOpen 无关）：恢复默认按钮禁用旁注；开启中保存空草稿仍走 `至少保留一个模型；或先关闭白名单模式。`"——与 v24:149/152/160 一致，**闭合**（"空保存"命名另见 L4）。
- **COPY:91**：未清（L1）。**COPY:92**：m/重名未清（L2）。**COPY:101**：未清（L3）。**COPY:112**：reset/off→on 冻结未清（L3）。**COPY:54/61**："空保存"命名（L4）。
- **空名单恢复/关闭**：v24:149-152 的三模式（true 仅关/false 禁用旁注/null 仅关）与 COPY:57-59 一致；`modeOn=null` 且空只 `set mode=false` 不 unset；`modeOn=false` 空恢复默认禁用；`panelOpen` 空草稿同规则——**成立**（L4 命名）。
- **非布尔 Section/Page 配置异常 vs 诊断/tool `config-invalid`**：v24:170/COPY:130-131 用 `模型白名单模式配置异常`；v24:101/179/COPY:155-157 诊断/tool 仍 `config-invalid`/`配置无效`，不再声称同句；detail 可带 modeOn；工具英文句 `the model whitelist is invalid`——**成立**（粗粒度 reason 可接受；无需新 code）。
- **坏名单计数**：`savedCount=count+invalidCount`、`已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`，invalid=0 省略括号；`最新已保存` 用 `invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`；`{m}=合法模型数−3`——设计侧成立，COPY:91/92 未同步（L1/L2）。
- **重名**：设计 `{savedNames}`（v24:161）与 `{savedNamesFull}`（v24:131）已写 `provider/model` 消歧；COPY:92/165 与 `{draftOnly}/{savedOnly}` 未全覆盖（L2）。
- **refreshing**：v24:142/149/153/159/162 冻结全部控件（含 on→off/reset）、面板已开文案、重试中 `正在读取白名单状态…`、`viewStatus='loading'`——设计成立；COPY:101/112 两处仍缺（L3）。`refreshing` 时开关 on→off 不被允许：v24:142 明"仅 busy/refreshing 阻止"，COPY:112 也有，仅 COPY:101 异常——**按 v24 实现即正确**。
- **空×panelOpen**：三模式 + "与草稿无关"+保存空草稿拦截 + 成功句 + 失败句（COPY:58/60-61/66-67）——设计侧成立（L4 命名；L10 empty×unknown）。
- **modeOn=null 流程**：隐藏开关/字段；保留 `打开选择模型` 与 `恢复默认`；唯一写 false 出口；空→只关不 unset；非空/坏→关并清空；保存名单后提示 `已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`；确认文案 `恢复默认（关闭白名单模式）？`；`mode="yes"` 回归——**逐字与 COPY:50/58 一致，成立**。注意：null 非空时"恢复默认"会清空名单（用户须重选），文案已明示"关闭并清空"，不构成隐瞒。
- **readError 下一步 / English do not retry**：中文 readError 句 `…请重试或检查配置。`+`重试`；面板句 `无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`+旁注；重试成功句；degraded/error 分句——成立（"重试成功句即使无未保存修改"仍是 R66 L2-e 的旧低项，未改；可接受）。英文 COPY:167-180 10 条模板全部含 Settings 路径、tool suffix、`do not retry.`，无省略号，`<action>` 缺失→`action=unknown`、model 未知规则——**成立**（empty-list unknown 措辞 L10）。
- **empty-list×unknown**：见 L10；v24:101 与 COPY:172-174 的"model 可填实际或 unknown"方向可读，但未到 R66 要求的写死级别；G0 缺该快照。不阻塞，但请同批清。
- **390 长名单**：chips `min-width:0;overflow-wrap:anywhere`、面板 `max-height:min(60vh,360px)` 内滚、长名/id 断行、`已选 N` 不截断——方向成立；"上次结果"长句换行缺 CSS 规则（L9）；结果卡 `.evo-callout-card` 有 `overflow-wrap:anywhere`（`extra.css.ts:104`）。
- **aria**：Section `role=group`+`aria-labelledby`+`h4`；`aria-describedby`；面板 `role=group aria-label`、`aria-expanded/controls`、`已选 N` `aria-live=polite`、`aria-busy`、原生 checkbox+整行≥44px、无焦点陷阱、Esc/默认焦点 `取消`/`继续编辑`、读屏未验——**方向成立**（未真机/读屏）。
- **主路径 curator**：COPY:18/28/32/38 仍不提及自动整理/condense 模型步骤（R66 L3-a 未清，L14）；折叠"更多说明"覆盖且与设计逐字一致；`reviewEnabled` hint 仍可能误导（L14）；"更多说明"对 nominate/--deep 范围略宽（L20）。
- **8 语**：10 条 op×reason 中文定稿一致；动态 key 清单/8 语非空/占位符一致/非 zh-ja 不含中文的测试方向成立；未生成逐条 8 语清单；`待批` 新 key；未母语审校（明示未验）。
- **坏 review.last**：见 3.2；`{}` 已归坏（与 R66 L2-f 一致）；空串已列入降级例（"非空"措辞 L6）；`上次复核` —；不显示假空态；不入白名单降级——**语义闭合，待 G0-12 实渲染**。

### 3.4 发布 / 边界

- **10 条 op×reason**：v24:119-127 vs COPY:187-196 **逐条一致 10/10**；`read-error` 不含"加入白名单"；`route-unreadable` 指治理路由配置（不在设置页）；nominate/condense 前缀正确——**成立**。
- **route-unreadable 仅读抛错（默认回落保留）**：v24:115（on→try `readGovernanceRoute`，抛错→deny route-unreadable；白名单可读不误报 read-error）、v24:224（缺/空/非字符串→默认 `deepseek-official/deepseek-v4-pro`；仅 config 读取抛错→route-unreadable）；off→legacy 不调 route；on-invalid/on-empty 不读 route——**成立**（协议细节 R67/R68 复核）。
- **真实模型发布硬门**：v24:234/COPY:216：拿不到不发布，除非用户明确豁免且发布记录写明豁免范围；不能 mock 代替；三层证据分开——**成立，无夸大**。
- **同 tag host+tools+UI**：v24:234/COPY:214 tag 内容断言，不可 host-only——成立。
- **registry 新装 / 新版本 / 不混 0.78**：v24:234/COPY:214 新版本号、fresh profile、不与 0.78.0 混装、不移动 v0.78.0——成立。
- **三层验收**：fake 集成 / rc5 真机宿主 / 至少一次真实提供方；证据分开——成立。
- **G0-5/7/8/11 回写**：v24:234 列入；G0-11 另有真实 timer seed/profile 路径/condense 输出缺口（L13）；G0-12 新增注入未列入发布回写清单（低，可加）。
- **G0-11 profile 路径 / 真实 timer**：见 L13；风险是 G0 做不到而非产品错误。
- **桌面不声称**：v24:239 与 COPY:217 明示桌面端/8 语母语/390/800/暗色/读屏/真实模型未验并列入发布记录；未夸大——成立。
- **边界**：文件/shell/run_code/外部同步旁路、review 模块未激活→off、旧 aux 运行中切模式不半途终止、diagnostics 不持久、`--deep`/learn/job child 工具面、子代理/job child 静默、merge 不管、feedback/pin/unpin 属写、只读/搜索仍记 usage——v24:30-43/186/188-218 显式；**成立**（`nominate` job 范围见 L20）。
- **是否还有高/中产品阻塞**：**除 M1 外无高/中**；R66 M1/M2 的设计侧已闭合；M3 设计侧闭合但母稿尾巴未清（M1）。低项若干不阻塞。

## 4. 文字线框 / 状态表

### 4.1 curator skip：v24 定稿 vs 母稿残留

```
CLI（v24:137/COPY:197 定稿，中文）：
$ /evolution curator run | /evolution curator report
自动整理已跳过模型挑选：负责挑选的模型（provider/model）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。
不靠模型的规则已照常运行（过期 2 个、归档 1 个、待批 2 个、合并 0 个、失败 0 个）。
（仅 report.llm?.status==='skipped' 两行；非 skip：run 仍输出 完成：stale …；report 仍 JSON envelope；不可见的两行）
condense：已跳过技能改写：负责改写的模型（provider/model）不在白名单；技能内容未改动，未写回。可把该模型加入白名单或关闭白名单模式后重试。
（condense 只一行；不输出改写内容；--dry-run 同样不调/不写）

工作台 ResultCard（手动 run，skip）：
本次整理结果
  [本地化 skip 句：t('负责挑选的模型（{route}）不在白名单…' 类 10 条 key)]   ← v24:137 / COPY:197 后半；COPY:198 仍写“显示上述 message” ✗
  过期 · 2   归档 · 1   待批 · 2   合并 · 0   失败 · 0                     ← 词表统一
非 skip：不显示 message（不出现“完成：stale …”）；仅五组。

工作台「上次结果」（自动 tick / 刷新后）：
上次结果 | {本地化 skip 句} · 过期 2 · 归档 1 · 待批 2 · 合并 0 · 失败 0   ← v24:137；COPY:197 旧括号仍写“lastResult 优先 llm.message” ✗
非 skip：过期 2 · 归档 1 · 待批 2 · 合并 0 · 失败 0（plainCuratorSummary，旧 run: 串解析）
reportDegraded：上次整理结果读取失败，暂时无法显示。（只此句，不显示旧计数）
无计数（countsOfSummary 为空）：仅本地化 skip 句。
旧 0.78 lastSummary='run: stale:…'：同上正常解析。
```

### 4.2 坏 `review.last`（v24:224/231 + COPY:144）

| `review.last` raw | `parseJsonObject` / 有效判定 | `lastRun` | `lastRunDegraded` | 空态（findings=0） | `上次复核` 统计 | 白名单 |
|---|---|---|---|---|---|---|
| 无记录（null） | — | null | 不置 | `还没有复核记录。`（既有） | `—` | 不受影响 |
| `''`（空串） | `raw!==null`，parse→null | null | **true** | `上次复核结果读取失败，暂时无法显示。`（不显示"还没有复核记录"） | `—` | 不受影响 |
| `[]` / `"x"` / `123` / `null` 文本 | 非对象→null | null | **true** | 同上 | `—` | 不受影响 |
| 坏 JSON（截断/语法错） | parse 抛→null | null | **true** | 同上 | `—` | 不受影响 |
| `{}` / `{"at":"x"}` / `{"at":null}` | 对象但 `at` 非 number | null | **true** | 同上 | `—` | 不受影响 |
| 有效 `{"at":123,…}` | 对象且 `at` number | 原对象 | 不置（false/缺省） | `这次复核没有需要关注的问题。`（既有） | 时间 | 不受影响 |
| `home.read` 抛错 | `safeReviewView` catch | — | 整 view `degraded:true`（0b，非 `lastRunDegraded`） | 0b 句+重试；不显示统计/空态 | — | 0b 不合成 readError |
| 同时 readError | 0 优先 | — | 0 句+重试 | — | — | — |

findings>0 且 `lastRunDegraded`：统计行下 `role=status` 显示 `上次复核结果读取失败，暂时无法显示。`；不遮发现；`上次复核` 仍 `—`。
注：⚠ "非空"措辞（COPY:144/v24:231）覆盖空串；v24:224 的"非 null"为准（L6）。

### 4.3 冻结 / 开关状态（v24:142/149 vs COPY:101/112）

| 状态 | on→off（已开启点关） | off→on | 保存空草稿（modeOn true） | 恢复默认 | 折叠/运行位置 |
|---|---|---|---|---|---|
| 正常 ready | 允许（dirty 也可；direct close 只写 mode=false） | 需 enable.ok、非 inject、非 dirty/busy/refreshing/reviewModeDraft | 拦截 `至少保留一个模型；或先关闭白名单模式。`，不 mutate | 按 §3.5；空名单 true→仅关；off 空→禁用 | dirty/busy/refreshing 阻止 |
| busy | 阻止（`正在保存，请稍候。`） | 阻止 | 阻止 | 阻止 | 阻止 |
| refreshing | **阻止**（v24:142/149；COPY:112；**COPY:101 仅写 busy ✗**） | **阻止**（v24:142；**COPY:112 漏 ✗**） | 阻止 | **阻止**（v24:149/COPY:54；**COPY:112 漏 refreshing ✗**） | 阻止 |
| readError/degraded/error/loading | 隐藏开关/字段；Section 只错误+重试；既有 8 字段冻结；面板开则冻结/关闭/重试 | 同左 | 同左 | 同左 | 冻结 |
| inactive（服务不可用/路由未注册/attach-failed） | 不渲染 Section；8 字段可编辑；保存/每字段 reset 不弹假 alert | — | — | — | 既有 |
| modeOn=null | 隐藏开关/字段；仅 `恢复默认` 可写 mode=false；`打开选择模型` 只规范化名单，保存后仍提示异常 | — | 空草稿拦截（若打开面板保存） | 空→`恢复默认（关闭白名单模式）？`仅 set false；非空/坏→关闭并清空 | 同 dirty/busy |

空名单 × panelOpen 三模式（v24:149-152/COPY:54-59，已对）：

| modeOn（raw） | 空名单（count=0,invalid=0），panelOpen 空草稿 | 恢复默认 | 保存空草稿 | 文案 |
|---|---|---|---|---|
| true（on-empty） | 是 | `关闭白名单模式？`→仅 set false；成功 `已关闭白名单模式。`；关面板/清草稿 | **拦截** `至少保留一个模型；或先关闭白名单模式。`，不写 | COPY:57/111；v24:152 仍标题"空保存"、COPY:54/61 用"空保存"（L4 命名） |
| false（off） | 是 | 禁用+`没有可清空的模型。` | 可存空（无改动无坏条目保存禁用） | COPY:59 已改与 panelOpen 无关；一致 |
| null（非布尔） | 是 | `恢复默认（关闭白名单模式）？`→仅 set false；成功 `已关闭白名单模式。` | 保存仅在 open panel 有 draft 时；空名单无 draft→无改动；有 draft 保存写合法集后仍提示异常 | COPY:50/58；一致 |

### 4.4 错误/降级/重试（摘要）

| 场景 | Section | ReviewPage | 8 字段/面板 |
|---|---|---|---|
| whitelist `readError` | 0 句+重试；隐藏自身字段 | 0 句+重试；短路 | 8 字段禁用/阻止保存与每字段 reset（alert `无法读取复核状态，暂时不能修改会话回顾设置。`；运行位置另句）；面板开→readError 句+关闭/重试+旁注 |
| `degraded`（settings/analyze/states/home.read 抛错） | 0b 句+重试；隐藏 | 0b 句+重试；短路 | 同冻结；面板开→degraded 句 |
| query `viewStatus=error`（首载失败或缓存+refreshFailure；非 refreshing） | `无法读取复核状态，请重试。`+重试；隐藏自身字段 | 同句+重试；短路（旧缓存不参与） | README L21；inactive 不冻结 |
| `inactive`（SERVICE_UNAVAILABLE/unmounted/notFound） | 不渲染 Section/Note；不冻结 8 字段；不弹假 alert | 既有不可用态（缓存旧内容+刷新失败提示；不清空/不换 FailureBlock） | 可编辑；保存/reset 正常 |
| `feedbackDegraded` | 反馈区局部句；统计 `反馈 —`；不显示"还没有反馈记录" | 同 | 不禁用；不设 view/whitelist degraded |
| `reportDegraded` | —（Curator 页） | — | `上次结果`=失败句；不显示旧计数；整理页可用 |
| `lastRunDegraded` | 复核页局部（§4.2） | 同 | 不冻结、不 hiding；不改白名单 |

## 5. 替代建议（等价/更省，不改已确认范围）

1. **M1**：不要把 skip 句当显示文案载体。保持 `llm.message` 只作 CLI/report 字段；`curator.view` 与 `curator.run` 响应至少带 `op/reason/route`；工作台唯一渲染源是 `t(key,{route})`。这样 8 语、旧 report、非 skip 回归、ResultCard/上次结果用同一函数，不双写。COPY:197/198 改成"字段/CLI 路径"描述即可，不再出现"工作台显示 message"。
2. **L8 数据链**：`CuratorRunResult.llm` 直接复用 `CuratorViewData['llm']` 类型（shared 已定义）；`normalizeCuratorRun` 只挑 `{status,code,message,op,reason,route}` 字段，不散落；`formatResult` 不加分支，`curator run`/`curator report` 在 `curatorResult`/`runReportCommand` 层先判 `report.llm?.status==='skipped'`，是则 `ok(twoLines)`，否则原 `formatResult` 路径。这样非 skip 输出零回归。
3. **L4 命名**：与其保留"空保存"，把 v24:152 改名"空名单恢复/关闭（保存空草稿见 §3.6）"；一处改名即可消除 v24:152/COPY:54/61 与 v24:160/COPY:111 的"点保存 vs 点恢复默认"撞车。G0-7 加两按钮断言。
4. **L3 冻结**：以 v24:142/149 为唯一真源，把 COPY:101/112 的括号条件全部写回同一句（`busy/refreshing`；off→on `dirty/busy/refreshing/reviewModeDraft`），不再在 COPY 另写简化版；后续 rounds 的审稿对账以"一处定义、他处引用"减少第四种说法。
5. **L7 词表**：`待批` 可复用于 `t('待批')` 8 语（EN Pending/JA 承認待ち/…），不要改回 `待确认`；ResultCard 与摘要同词表已比旧三套好；`已合并` 的旧 key 留给 Merge 页。
6. **L9 390**：给 `.evo-stat .evo-v.evo-text` 加 `min-width:0; overflow-wrap:anywhere; word-break:break-word`，`.evo-stat` 加 `min-width:0`，并在 G0-11 以 `scrollWidth<=clientWidth` 断言（不只截图目测）。
7. **L10**：empty-list 两模板直接写 `<provider>/<model or unknown>`，与 config-invalid/read-error 同形；表头注"未知时整个 `model=` 写 `unknown`，不写 `unknown/unknown`"；G0-11 加空名单×未知快照。
8. **L13**：G0-11 自动 tick 用"seed `curator.state.lastRunAt` 早于 interval 的 profile"或注入时钟；首跑只写 `first-run-deferred`，不能拿首跑当自动复核验证；fresh 目录可见性失败时按设计停下升版，不手输。
9. **L14/L20**：主路径加半句自动整理/condense；"更多说明"把 nominate/--deep 归入"只读、弱写仍拒"而非"凡是用模型挑选都核对"；不改门控。
10. **可选 L21**：ReviewPage 刷新失败保留旧 findings/feedback 并在白名单状态区显示 query error 句；这既满足"不把旧缓存当实时"，又不在只读页一次网络抖动就清空信息；若安全上坚持全页 error，请把它写进 COPY/发布记录的"已知体验边界"。

## 6. 仍成立（我独立核过/可确认）

- **范围与用户确认**：默认关闭、只做 all 模式、仅前台按轮次、空名单阻止开启、不做搜索框/全选/清空全部/硬上限、白名单放会话回顾卡最下面独立子节（8 字段后、脚注前，不加第 8 卡/row/模块）、模式关可先配名单、运行位置"阻止+提示、不自动改写"、关闭不回滚 reviewMode、手工 inject+白名单如实显示+警告+`改为插件内辅助`、merge 命令不管、只读/搜索放行并记 usage/read-evidence、feedback/pin/unpin 属写——v24:11-17/30-43/186/188-218 与源码现状（`Curator.tsx`、`run.ts`、`service.ts`、`contract.ts`）不冲突；**方向成立**。
- **核心机制的一句话**：仅前台 completed 轮全部 assistant 路由在白名单→最后路由 pinned 执行 aux；写门 root `tools/pre-execute` prepend；curator/condense 过治理路由门；off 不门控；merge 不管——v24:21 与 §3.8 矩阵自洽；本次未发现产品侧新矛盾。
- **五项词与语义**：`pending`=待批准提案、`consolidated`含待批/已执行合并、`stale`=过期候选、`archived`=归档、`failed`=失败；以 `待批/合并/过期/归档/失败` 统一 ResultCard、摘要、CLI 第二行与 `plainCuratorSummary`，比旧 `待确认/已合并` 与第三套 `待处理/暂停` 更准；**成立**（R66 M1 闭合）。
- **lastRunDegraded**：内层字段、七类 raw 判定、findings=0/大于 0 两渲染、`上次复核 —`、不改白名单降级、不显示假空态——**设计闭合**（L5/L6/L17 为措辞/枚举遗漏）。
- **readError/degraded/viewStatus/inactive**：0 优先于 0b；`normalizeReview(view, feedback)` 拆参；readError/degraded 隐藏 Section 自身控件、既有 8 字段冻结且保存/每字段 reset 拦截；inactive 不渲染/不冻结/不弹假 alert；ReviewPage inactive 保持既有不可用态；query error 固定句+重试；refreshing 走 loading——**设计成立**（S 级行为由 R67/R68 复核）。
- **CLI 两行/工具错误/诊断白话**：10 条 op×reason 逐字 10/10；工具 5 reason×2 tool 英文模板完整、路径固定、`do not retry.`；diagnostic plain 用同 10 句（read-error 不含"加入白名单"；route-unreadable 指治理路由）；`attach-failed` 抛错可观察——**成立**。
- **发布硬门/边界**：真实模型不发布除非明确豁免且记录；同 tag host+tools+UI；registry 新装 fresh profile、新版本号、不与 0.78 混装；三层验收分开；G0-5/7/8/11 回写；桌面/8 语母语/390/暗色/读屏/真实模型明示未验；文件/shell/外部同步旁路、review 未激活→off、旧 aux 不半途终止——**方向成立，未夸大承诺**。
- **源码事实（我亲自读）**：`Curator.tsx:47-53` 五组旧标签、`:127-131` 上次结果/StatRow、`:139-142` 暂停；`client/models/curator.ts:70-86` `CURATOR_SKIP_KEYS`/`plainCuratorSummary`；`run.ts:67-77,104,128-130,139-141,171,251`；`service.ts:268-282` report、`:331-350` gates、`:365-430` run、`:376-390,414,426-427` llm/message、`:483,587-605` review.last/view；`commands.ts:142-153,302-310,402-424`；`routes.ts:336-347,377-393,407-410,499`；`contract.ts:103-105,111`；`Review.tsx:39-58`；`client/models/review.ts:22-28`；`extra.css.ts:86-96,122,185`；`pages.css.ts:58`；catalog `待批` 独立 key 不存在、`errors.ts:61` 旧五词 key；`rows/curator.ts:67-71` 自动 tick 只看 curator 设置。以上是 M1/L1-L23 与"已闭合"判断的事实基础。

## 7. 未验证 / 需验证

- 本报告只读：未实现、未跑单测/G0、未启动宿主/浏览器/安装、未截图；所有"页面实际表现"为设计/源码推演，需实现后 G0-7/G0-11/G0-12 实测。
- 8 语未生成逐条清单、未母语审校、未 390/800 实渲染/暗色/读屏；`待批` 新 key 8 语待补；`lastResult` 390 溢出需实测；`llm.route` 类型/`t()` 插值需 G0-11 DOM 断言（不得 `[object Object]`）。
- R61/R62 类协议/架构/账本（prepend 多监听器顺序、ALS/UNKNOWN、rows/platform/shared/client 预算、route 未注册、inactive 三对照、同 tag/registry）由 R67/R68 复核；本报告未重复判定。
- 真实模型硬门未触发；真实 timer 首跑 `first-run-deferred` 与 seed/时钟（L13）；profile 绝对路径与 `curatorProvider/curatorModel` 两键；condense skip `ok(message)`/dry-run 输出；`curator run`/`report` 真实 stdout 两行；`curator.view.llm` 安全子集（不泄漏 warnings/prompts）；旧 0.78 `curator.state.lastSummary` 升级读取；`report()` 合法 JSON 形状坏的回退；G0-12 `[]`/`"x"`/`''`/`{}`/坏 JSON/有效/无 raw 实注入。
- `reviewEnabled=false` 时自动整理真实运行（需 `curator.enabled/autoStart/llmReview` on）与白名单门控的交互；主路径文案是否足够提示（L14）；`nominate` job/`--deep` 工具面（G0-8）与"更多说明"范围（L20）。
- 逐条新增 key 数（L12）；client 1808 余量；`待批`/`上次复核结果读取失败…` 等是否超出 140 条估算。

## 8. 必须修清单（M1 闭合前 `changes-required`）

1. **M1（唯一中阻塞）**：重写 `COPY-DECK.md:197` 的旧括号与 `COPY-DECK.md:198` 整条——删除"工作台 ResultCard/'上次结果'显示上述 message（不二选一）""`plainCuratorSummary` 遇 skip message 原样保留，`lastResult` 优先 llm.message""自动 tick 后 `curator.view.llm.message` 在工作台可见"的旧路径；与 v24:137 一致地写死：`llm.message` 只给 CLI/report/诊断 fallback；工作台用 `llm.{op,reason,route}` 走 10 条 `t()`；"上次结果"单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`；ResultCard 仅 `llm.status==='skipped'` 显本地化句；非 skip 不显 message。
2. **同批必清（低，但与 M1 同属被点名项，不应再遗留）**：COPY:91（含无效配置注记）、COPY:92（`m=合法−3`+重名）、COPY:101（`busy/refreshing`）、COPY:112（reset 加 refreshing；off→on 加 refreshing/reviewModeDraft）、"空保存"改名三处（v24:152/COPY:54/61）、`待批` 独立 key、L8 数据链/`formatResult` 措辞、L9 390 CSS+文件项、L10 empty-list×unknown。
3. **可随后/实现时清（低）**：L5 wire 枚举、L6 非 null、L11 损坏定义、L12 key 清单、L13 G0-11/15 细节、L14/L20 主路径/更多说明范围、L15 Section off key、L16 ReviewPage 定位、L17/L18/L19 边界、L21/L22 UX/loading、L23 文档头尾。
4. 不要求改动：范围、用户确认项、五项词选择、lastRunDegraded 内层判定、readError/degraded/viewStatus 方向、发布硬门、同 tag/registry/三层/桌面不声称边界、curator 10 条文案、route-unreadable 规则、merge 不管——这些在 v24 已闭合或清晰可接受。

> 结论重申：**`changes-required`（无高；1 中 M1；低若干）**。M1 是 COPY:197/198 两处旧指令未随 v24:137 同步，属纯文案/母稿对齐；改完并复核 COPY:91/92/101/112/命名/`待批` 后可再拉全新评审。设计机制、语义方向与发布边界本身未发现新的高/中问题。
