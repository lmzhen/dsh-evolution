# 模型白名单设计 v16 · 第十五轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v16.md` sha256 `21e4a15ada1435b97c7cd6eaa318458f982ea84fd26c3a653789dd2651787732`；`COPY-DECK.md` sha256 `2c839a8313797fc5cf720ff6681f9e3030229b7aefffac9e790e1f092e54fcd6`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-15/R43-protocol.md`（**pass-with-nits**，0 高/0 中/9 低）、`R44-architecture.md`（**changes-required**，1 高/4 中/低）、`R45-product.md`（**pass-with-nits**，0 高/0 中/13 低）。本轮两票通过、一票因具体实现接缝未过。
- 结论：协议与产品已通过；架构的 1 高 + 4 中为具体可修复接缝（safeGet 柯里化、audited 接入 deliver、turn-pipeline 接口、reader 依赖归属、platform 预算），v17 全部修复后重拉第十六轮。

## 1. 高/中阻塞与 v17 裁决（架构）

| # | 严重度 | 发现（来源） | 回查/判断 | v17 修复 |
|---|---|---|---|---|
| 1 | **高** | R44-H1：v16 三处仍写 `safeGet(ctx,'evolutionReview')`；实签柯里化 `safeGet(ctx)(name)`（`rows/row-kit.ts:67-69`），按字面 TS 不过或恒真→inactive 失效（未激活仍拦截、UI 隐藏） | 实锤 | 全文统一 `safeGet(ctx)('evolutionReview')`（I5、readWhitelist 工厂、文件清单）；明确柯里化/缺或 throw→false→off；G0-9 三探针 |
| 2 | 中 | R44-M1：audited 未进 deliver deps/签名；`sessionAudited` 早退与 evaluate audited 二选一矛盾；取消早退则非审计非 completed 首次调 turnEnd（改变现状） | 实锤（`rows/review.ts:175`） | deps 增 `audited: (sessionId)=>boolean`；**deliver 顶部 `if(!deps.audited(sessionId)) return`**（未审计：不调 turnEnd/不记诊断/不触发，保留现状）；listener 不再早退，routeTracker 仍先 observe；deliver 参数补 `turn`；非 completed 仅 audited 走原 turnEnd；pure evaluate 保留 audited false skip（单测），deliver 传 true；G0-14/矩阵/更多说明 |
| 3 | 中 | R44-M2：turn-pipeline 接口矛盾（`observe(sessionId,normalized)` vs `observe(ev)`；`NormalizedFeedEvent` 属 platform；observe void vs take/turn 输出；sweep 无调用者） | 实锤 | domain 自有 `TurnFeedEvent {sessionId,kind,route?,turn?}`；`observe(ev): TurnRoutes|undefined`（turn-end 返回 take）；`TurnRoutes {started,routes,last?,turn}`；`take(sessionId)`、`sweep(now)` 由 rows 调用；rows adapter 把平台事件映射为 TurnFeedEvent；`sweepDeadSessions` 是 DebtBookStore 债务清理（仅 audited turn-start，`rows/review.ts:180-181`），非 route sweep，归 rows 薄适配器（deps `sweepDebt`/`get('agents')`；G0-13） |
| 4 | 中 | R44-M3：platform reader 依赖归属不清（deps 无 readers；rows/row-kit 的 readers 不能 platform→rows） | 实锤（`verify-structure` R01） | `attachModelPolicyGate` deps 由 rows/runtime 注入 `{get,diagnostics,currentReviewModel,readLastUsed,readRequestHeader,evaluateToolGate}`；platform model-policy 只调 deps；platform 不 import domain/rows；rows/row-kit 提供 readers/ALS 来自 domain context；G0-4 |
| 5 | 中 | R44-M4：view-degrade 文件清单 30–45 vs 预算 24–32；实际 30–36；platform 3950–3998 而非 3944–3985；domain 文件/行数/签名缺失；context 15–20 vs 25 | 实锤/复算 | view-degrade **30–36**；platform：model-policy 35–50 + view-degrade 30–36 − routes 9 + curator-model 15–25 + merge-aux 5–8 + review-aux 3–6 − commands 22 + config-schema 2–4 = **+59–98→3950–3989 ≤4000**（余 11）；>3989 触发（feedback try 并入 routes、view-degrade 只留 report 包装；净省保守计 0–8）；仍 >4000 停下 DCR；domain 文件/行数明确：context 15–20、snapshot 40–60、policy 25–40、enable 15–25、turn-pipeline 100–140、auto-delivery 80–110、safe-review-view 15–25、condense 80–120、gate 30–50；rows 1441–1468/1478 触发 runDeep；G0-10 真 AST |
| 6 | 低→随修 | R43/R44/R45 低：`turn` 缺、UNKNOWN 类型归属、mutate false/reject 映射、`available()` 惰性、fallback 净省高估、`{disallowed}` 分隔符/`{m}`、ReviewPage inactive+缓存旧 payload、矩阵重叠口径、`SERVICE_NAMES`、z.any、inactive 快照 modeOn、Section/Page 文案、坏名单计数、G0-11 profile/timer、summaryOf、readError 面板旁注、modeOn null 空名单警告/失败句 | 实锤/建议 | TurnEndInput/aux 带 `turn`；`shared` 放 `ReviewModel=ModelRoute|typeof UNKNOWN`；mutate false/reject 分别走冲突/保存失败；`available()` 每次 `ctx.get('llm')`；fallback 净省保守 0–8；连接符本地化/`{m}=总数−3` 仅 m>0；ReviewPage inactive=保持现有旧内容+刷新提示（非白名单假错/不清空）；矩阵加总则（inject 先于 state/disabled 先于 state/前台先于 disabled/未审计最前）；`SERVICE_NAMES` 含两服务与现有 jobs；两字段 z.any；inactive 快照 `{state:'off',...,rawMode:undefined,modeOn:false}`；Section/Page 共用优先级按 surface 取行；坏名单面板 `含 N 个无效配置`；G0-11 profile 路径/真实 timer；summaryOf 不承担；COPY v17 |

**结论**：R43/R45 已通过（低项不阻塞，可顺手清）；R44 高+中全部采纳；v17 重拉第十六轮。

## 2. 取舍说明

- safeGet 柯里化全文统一；reader 工厂必填 isReviewActive。
- audited：deliver 顶部非审计静默（保留现状），routeTracker 先 observe；pure evaluate 保留 audited 分支；更多说明用白话“此前已经允许自动复核的会话”。
- turn-pipeline：domain 自有事件类型/签名/输出；rows 薄 adapter 映射+TS；sweepDeadSessions/DebtBookStore 归属修正。
- platform：readers 经 deps 注入；view-degrade 30–36；platform +59–98→3950–3989（余 11）；触发 >3989；G0-10 真 AST。
- 低项：turn、UNKNOWN shared、mutate 映射、available 惰性、连接符/`{m}`、ReviewPage inactive、矩阵总则、z.any、inactive 快照、G0-11。

## 3. v17 变更摘要

1. safeGet(ctx)('evolutionReview') 全文统一；inactive 快照显式 modeOn false。
2. audited 进 deliver deps/顶部静默；TurnEndInput/aux 带 turn；更多说明白话；G0-14。
3. TurnFeedEvent/TurnRoutes/observe/take/sweep；rows adapter 映射；sweepDeadSessions 归属；G0-13。
4. platform readers deps 注入；platform/model-policy 不 import domain/rows；G0-4。
5. 预算：view-degrade 30–36；platform +59–98→3950–3989；>3989 触发；domain 新文件/行数；rows 1441–1468/1478 触发；G0-10。
6. 低项：UNKNOWN/ReviewModel shared、mutate false/reject、available 惰性、fallback 净省 0–8、连接符/`{m}`、ReviewPage inactive、矩阵总则、z.any、SERVICE_NAMES、G0-11 profile/timer、COPY v17。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑（默认 CANNOT-DECIDE）；safeGet 柯里化、audited 矩阵、TurnFeedEvent 映射/observe 输出/turn、reader deps/ALS 同实例、inactive 三路径/旧内容、platform 净增、rows AST、`{disallowed}`/`{m}`、G0-11 profile/timer 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v17。
- v17 待第十六轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-15/R43-protocol.md`、`R44-architecture.md`、`R45-product.md`；本文件 `REVIEW-ROUND-15.md`。
- v16 冻结 `MODEL-WHITELIST-DESIGN.v16.md`（`21e4a15a…`）；v17 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v17.md`）；`COPY-DECK.md` v17。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
