# 模型白名单设计 v19 · 第十八轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v19.md` sha256 `16d487a9ee4f5c203bf67b804542149395fd4207eec2110b8fea4afc7323c8ae`；`COPY-DECK.md` sha256 `a5e36b209eb539de8579c8f12b91077ab1425fff7c48ed04625307a5d7a5dc01`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-18/R52-protocol.md`（**changes-required**，0 高/2 中/低）、`R53-architecture.md`（**changes-required**，0 高/3 中/低）、`R54-product.md`（**changes-required**，0 高/1 中/12 低）。本轮 **0 高**；六项中：非 completed×readError 顺序、证据对象角色、pipeline 的 turn/notice/clear、rows 预算、reset 谓词空洞、curator skip 落点。
- 结论：v20 修全部中项后重拉第十九轮。R54 明确 M2/M3 已真修；R53/R54 对 pipeline 与 reset 的实锤为核心。

## 1. 中阻塞与 v20 裁决

| # | 发现（来源） | 回查/判断 | v20 修复 |
|---|---|---|---|
| 1 | R52-M1/R53-M3：非 completed×readError 顺序四处矛盾（总则 readError 先、I2“一律”、deliver 非 completed 先、矩阵相反） | 实锤（`service.ts:334-410`） | **唯一顺序 A**：deliver：audited? 否则顶部静默 discard → **`reasonKind!=='completed'` 直接既有 `turnEnd({turn,signals})`（不读白名单/settings、不写诊断、不看前台；在 readWhitelist 之前）** → `readWhitelist` → off legacy → completed 非前台静默 → readError skip → `try settings` → evaluate；pure evaluate：audited→off→foreground→readError→disabled→inject→state；I2/§3.2/矩阵/总则同步；G0-13/14 |
| 2 | R52-M2：pipeline 合成 `role:'tool'` 非现网形状，`parentText` 只识别 `tool-call`/`tool-result`；丢 id；tool-result data 未定义 | 实锤（`rows/review.ts:207,214`、`review-aux.ts:26-43`） | **证据逐字沿用现网**：`tool-call {role:'tool-call',name,id?,arguments}`、`tool-result {role:'tool-result',data:整条 event data}` 由 rows 提供；`parentText` 不动；G0-13 深等现网 `TurnAccumulator.messages`；G0-11 边界含 `[tool-call …]`/`[tool-result]` |
| 3 | R53-M1：pipeline turn 来源/notice claim/assistant route 双源/`take` 无调用/缺 clear/dispose；`user/message` 无 turn | 实锤（`rc5 session/types.ts:310`、`rows/review.ts:186-191,207,214`） | `TurnFeedEvent`：turn 只由 turn-start[/turn-end] 提供；user/assistant/tool 事件不带 turn；`{sessionId,kind:'assistant-message',raw}`，**route 由 domain 从 raw.source 解析**（缺失/非法→started=true/routes 空→model-unknown）；`tool-call/evidence`、`tool-result/evidence`；**`peek(sessionId)`（不删）供 notice claim 取 turn**；`clear()/dispose()`（listener dispose 调）；`take` 兜底；notice claim 仅 audited（`turn=pipeline.peek()?.turn ?? claimed.turn ?? 0`；非 audited 不 claim，保持现状）；无态 turn-end 合成 `{started:false,routes:[],turn:ev.turn??0,...}`；TTL/cap 复用现 TurnAccumulatorStore 值（不新增；G0-13 记录）；G0-13/14 |
| 4 | R53-M2/R54-M1：rows 预算 146–176（非 125–140）；`injectNotice`/isForeground/readers/TTL 未归属；rows 1457–1514 破 1500；curator-wiring 34–43；runtime +9–12 装不下 gate；**reset 谓词空洞**：面板关闭 draft 未定义→`draft!==savedValid` 恒真→关闭面板所有 reset 被禁；dirty 作用域矛盾 | 实锤/复算（`SettingsField`、`rows/review`、`SettingsPage`） | **`injectNotice` 逻辑拆 `domain/review/notice-inject.ts` 20–25**（rows 传 inject 回调）；`isForeground` 纯 helper 在 policy；rows/review **140–160**；rows 总量 **1451–1498**；目标 **≤1490**：>1490 把 gate 构造移入 domain gate helper 省 10–15 或停下 DCR；硬 1500；`curator-wiring` **34–43**；`runtime` +9–12 仅 attach+ALS（gate 在 curator-wiring）；**定义 `panelOpen`/`selectionChanged = panelOpen && draft!==savedValid`；`dirty = panelOpen && (selectionChanged || invalidCount>0)`；面板关闭 dirty=false 且 reset 可用（正常/坏名单/modeOn null）；reset 仅 `busy || selectionChanged` 禁；修复态（invalidCount>0,draft===savedValid）允许；dirty 作用域统一（保存/折叠/off→on/运行位置仅 panelOpen+vale）**；G0-7 六条断言 |
| 5 | R54-M1（续）/R52/R53 低：curator skip 落点：ResultCard 现不显示 message、`curator report` 现输出 JSON envelope；`formatResult`；`{m}` 口径；冲突计数坏名单括号；readError 下一步；Section/页非布尔“配置异常/无效”；inactive 旧缓存 0/0b；坏 review.last JSON 假空态；v19:259 v17/§1.4 引用；routes 590 非空/605 总行；view-degrade 归属句 | 实锤（`Curator.tsx:45-71`、`commands.ts:310`、`formatResult:142-148`） | **`Curator.tsx` ResultCard/“上次结果”渲染 `result.message`/`llm.message`；`commands.ts:310` 的 `curator report` 在 skip 时输出白话 skip message（非 JSON envelope）；`curator run` 同；`formatResult` 仅非 skip**；G0-11 DOM/白话断言；`{m}=合法模型数−3`（不含无效）；冲突计数行含 `（含 m 个无效配置）`；inactive 忽略旧缓存 0/0b、不渲染白名单状态；`review.last` 坏 JSON→lastRun null 非降级/非假错误；readError 下一步保留“检查配置”；非布尔 Section/ReviewPage 使用 `模型白名单模式配置异常`（坏名单用 `模型白名单配置无效`）；view-degrade 仅 feedback wrapper、routes 内联 report 四态；routes 590 非空/605 总行、净 −4；文件/预算/G0 更新；COPY v20 |

**结论**：第十八轮 0 高；全部中项采纳；v20 重拉第十九轮。

## 2. 取舍说明

- 顺序：audited→非 completed 直接原 turnEnd（不读白名单）→readWhitelist→off→completed 非前台→readError→settings→evaluate；readError 只 completed 前台；非前台/非 completed 不写白名单诊断、不调 skip；G0-13/14。
- 证据：rows 逐字提供现网 `tool-call`/`tool-result`（含 id/整条 data）；domain 只存 `messages: unknown[]`；不重建、不双写；深等测试。
- pipeline：turn 由 turn-start/end 提供；assistant route 从 raw.source 解析；peek/clear/dispose/take；notice claim 仅 audited，用 peek turn；无态合成 started:false；TTL 复用。
- rows：injectNotice 拆 domain；isForeground domain；rows/review 140–160；总 1451–1498；>1490 移 gate 构造或停；curator-wiring 34–43；runtime 只 attach+ALS。
- reset：panelOpen/selectionChanged/dirty 精确定义；关闭面板 reset 可用；修复态允许；G0-7 六条。
- curator skip：nominate 结果→run llm/message→report(base.reportRunId)→ResultCard/上次结果/curator run/curator report 白话（非 JSON）；G0-11。

## 3. v20 变更摘要

1. 唯一顺序 A：audited→非 completed 原 turnEnd（在 readWhitelist 前）→off→completed 非前台→readError→settings→evaluate；I2/矩阵/总则/G0-13/14。
2. TurnFeedEvent raw/evidence（role:'tool-call'含 id/role:'tool-result' data）；route domain 解析；turn 来源；peek/clear/dispose/take；notice claim 仅 audited；无态合成；深等测试。
3. rows：injectNotice 拆 notice-inject；isForeground domain；review 140–160；总 1451–1498；>1490 移 gate 构造；curator-wiring 34–43；runtime 仅 attach+ALS；view-degrade 17–20/routes 内联 report −4；G0-10 真 AST。
4. reset：panelOpen/selectionChanged/dirty；关闭面板/修复态 reset 可用；仅 busy/selectionChanged 禁；G0-7 六条。
5. curator skip 落点：ResultCard/上次结果 message、curator run/报告白话 skip（非 JSON）；G0-11 DOM/白话。
6. 低项：`{m}` 合法数−3、冲突坏名单括号、inactive 忽略旧缓存 0/0b、review.last 坏 JSON、非布尔配置异常、readError 下一步、v19 引用/§1.4；COPY v20。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；pipeline 六类 raw/evidence、peek/clear/dispose、无态合成、notice claim、顺序 A、deep-equal 证据、curator skip DOM/白话、reset 六断言、rows/platform AST、view-degrade/routes 行数、inactive 旧缓存、坏 JSON 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v20。
- v20 待第十九轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-18/R52-protocol.md`、`R53-architecture.md`、`R54-product.md`；本文件 `REVIEW-ROUND-18.md`。
- v19 冻结 `MODEL-WHITELIST-DESIGN.v19.md`（`16d487a9…`）；v20 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v20.md`）；`COPY-DECK.md` v20。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
