# 模型白名单设计 v17 · 第十六轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v17.md` sha256 `992b20b9ed40ba0fd1da4897beeb9cfc421343e077c5dd09c1fe532161cee69c`；`COPY-DECK.md` sha256 `004b2a37ab06819943b134b4e00e67d6439a7dad14527e0280234cd8b08b0494`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-16/R46-protocol.md`（**changes-required**，1 高/3 中/低）、`R47-architecture.md`（**changes-required**，1 高/3 中/低）、`R48-product.md`（**pass-with-nits**，0 高/0 中/14 低）。产品连续两轮通过；协议与架构在本轮指向同一处：**turn pipeline 未承接 accumulator/signals/messages，deliver 签名无法构造 `TurnEndInput`/aux push**，另有非 completed×非前台、reader 端口、预算/函数账。
- 结论：v18 修掉 H1 + 全部中项后重拉第十七轮。

## 1. 高/中阻塞与 v18 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v18 修复 |
|---|---|---|---|---|
| 1 | **高** | R46-H1/R47-H1：turn-pipeline 未承接 accumulator/signals；`TurnFeedEvent` 只有 3 类；`TurnEndInput.signals` 必填（`model.ts:24-30`、`service.ts:104-110`）；aux push 需 messages；deliver 参数/deps 无 signals/acc；若 accumulator 留 rows 则 rows/review 120–140 与 rows 1441–1468 作废；非审计会话谁清累加器未写 | 实锤（`rows/review.ts:127-146,185-214`、`service.ts:104-110,334-360`） | **domain pipeline 持有 routeTracker+accumulator**：`TurnFeedEvent` **六类** `turn-start/assistant-message/user/tool-call/tool-result/turn-end`（含 `route/chars/toolCalls/memory/skill/turn`；domain 自有，rows 映射平台字段）；`TurnState {started,routes,last?,turn,messages,signals:TurnSignals}`；turn-end `observe` 返回 TurnState 并删态；`take/discard/sweep`；deliver 参数 `{sessionId,session,reasonKind,turn,messages,signals}`（由 TurnState 提供；TurnEndInput turn/signals；aux push messages/pinned）；**deliver 顶部 `if(!deps.audited){deps.discard(sessionId);return}`**（未审计也清状态）；deps 增 `discard`；rows/review 125–140（薄 listener ~55–70 + 装配）；rows 1441–1468（review=140→1478，先迁 `runDeep` 14 至 `domain/review/deep-run.ts`）；G0-13/14 |
| 2 | 中 | R46-M1/R47-H1：`observe(ev): void` 与 `observe(ev): TurnRoutes|undefined` 同句互斥；TurnRoutes 无 signals/messages | 实锤 | **唯一返回 `TurnState|undefined`**（不再有 void 版本）；`TurnState` 含 turn/messages/signals；`take` 兜底返回；`sweep(now)` 调用者明确（rows TTL/容量时机；非 debt sweep）；`sweepDeadSessions` 归 rows 适配器（DebtBookStore，audited turn-start） |
| 3 | 中 | R46-M2/R47-M1/R48-L1：非 completed×非前台三处互斥（§3.2 先 turnEnd、矩阵说前台先于非 completed 静默、I2 两说）；影响 audited subagent/job child 的 notice/debt | 实锤（`rows/review.ts:175`、`service.ts:334-374`） | 统一保留现状：**未审计顶部静默→audited 非 completed 一律既有 turnEnd（含非前台）→off legacy→completed 非前台静默→readError/settings→evaluate**；I2/§3.2/矩阵/更多说明同步；G0-14 覆盖非前台×非 completed、未审计×非 completed、非前台×completed |
| 4 | 中 | R46-M3：`createWhitelistReader` 的 `get` 写“走 liveConfigPort”歧义；runtime/host.config 已是 ConfigPort，再 `liveConfigPort(config)` 会 entries 空→恒 off→写门/curator fail-open | 实锤（`rows/runtime.ts:50`、`row-kit.ts:93-132`） | **`createWhitelistReader(ctx, port: ConfigPort)`**：`get: key => port.get(key)`；直接包 runtime 的 `config`/`host.config`；不再调 `liveConfigPort(config)`；不重复 entries 包装；G0-9 写门/curator/auto 三探针 |
| 5 | 中 | R47-M2：`rows/curator.ts` apply 45 行 +25–40 → 70–85 可能新增 ≥80；rows 1441–1468 仅按 review=130，140→1478；runDeep 迁移目标未写 | 实锤（AST apply=45） | **`rows/curator.ts` apply 保持 <80**：服务/端口/gate 装配拆 **`rows/curator-wiring.ts` 25–40**；rows 总数同；`fn.ge80` 29/30 不新增；若 rows/review=140→1478，**先迁 `runDeep` 14 至 `domain/review/deep-run.ts` 20–30**；G0-10 |
| 6 | 中 | R47-M3：view-degrade 实际 35–45（非 30–36）；platform 上限 3993–3997 非 3989；兜底净省 0–8 不足；漏列 `domain/curator/service.ts`/`report.ts:100`；`report()` 无参重读 state | 实锤/复算 | **`platform/view-degrade.ts` 仅 17–20 行**（只迁 `feedbackViewOf` 12 行+try/catch+degraded）；**routes 内联 report 四态**（try report(base.reportRunId)；routes 净 **−4**，≤600）；platform：model-policy 35–50 + view-degrade 17–20 + curator-model 15–25 + merge-aux 5–8 + review-aux 3–6 + commands −22 + config-schema 2–4 + routes −4 = **+51–87→3942–3978 ≤4000**（余 22）；**>3978 触发：feedback try 并入 routes、删 view-degrade（省 ~8–10 行）重跑 AST；仍 >4000 停下 DCR**；补 `domain/curator/service.ts`（CuratorModelPort/#nominate/llm skipped）、`report.ts:100`；**`report(reportRunId?)` 显式传 `base.reportRunId` 同快照**；G0-11/10 |
| 7 | 低（随修） | R48/R46/R47 低：更多说明“此前已允许自动复核”不可自查（补例子）；ReviewPage inactive 旧内容+刷新提示；reviewHeadline/sectionHeadline 命名；字段级恢复默认；重名消歧/冲突计数；`{m}`/`{disallowed}`；SERVICE_NAMES 只加 `evolutionCondense`；z.any/inactive 快照/empty-list 模板/readError 下一步；platform 记法；fallback 不夸大；G0-11 profile 键/first-run/timer | 实锤/建议 | 更多说明改“只在当前设置下本来就会自动复核的会话中触发（例如当前会话原本不会自动复核，开启白名单也不会让它开始）”（设计/COPY 逐字）；ReviewPage inactive 有旧缓存=旧内容+刷新失败提示（不清空/不换 FailureBlock/不新增白名单错误）；`reviewHeadline` 共用优先级、按 surface 取行（Section 成品句可称 sectionHeadline）；字段级按钮明确 `恢复已保存值`；坏名单面板/冲突行含无效计数、`{savedNamesFull}` 重名消歧；`{m}=总数−3` 仅>0、连接符本地化；`SERVICE_NAMES` 只加 `evolutionCondense`；z.any；inactive 快照 modeOn false；G0-11 补 profile 路径/键/first-run/timer/`reportRunId:''`/同快照；COPY v18 |

**结论**：R48 产品通过；R46/R47 高+中全部采纳；v18 重拉第十七轮。

## 2. 取舍说明

- pipeline 拥有累加器与 signals：TurnFeedEvent 六类 + TurnState（turn/messages/signals）+ 唯一 observe 返回；rows 只做平台事件映射/薄 listener；deliver 从 TurnState 取 turn/messages/signals；未审计顶部 discard。
- 顺序：未审计→非 completed→off→completed 非前台→error/settings→evaluate；保留现状 turnEnd 行为，矩阵/I2/更多说明一致。
- reader：`createWhitelistReader(ctx, port)` 直接包 ConfigPort，避免重复包装恒 off。
- 函数/预算：curator apply<80 + curator-wiring 25–40；view-degrade 17–20；platform +51–87→3942–3978；>3978 前置删除 view-degrade；rows 1441–1468/1478 迁 runDeep 至 deep-run.ts；G0-10 真 AST。
- report 同快照：`report(base.reportRunId)`。

## 3. v18 变更摘要

1. domain pipeline 六类事件+accumulator+TurnState（turn/messages/signals）；observe 唯一返回；deliver 参数与 deps（discard）；未审计清理；rows/review 125–140；rows 1441–1468/runDeep→deep-run.ts。
2. 非 completed×非前台统一（未审计→非 completed 原 turnEnd→off→completed 非前台静默）；I2/矩阵/更多说明；G0-14。
3. reader `createWhitelistReader(ctx, port: ConfigPort)`（get=port.get；不重复 liveConfigPort）；curator-wiring 拆 apply<80；SERVICE_NAMES 只加 evolutionCondense。
4. platform：view-degrade 17–20（只 feedback 安全包装）+ routes 内联 report 四态（−4）→ +51–87→3942–3978；>3978 触发；补 curator service/report 文件；report(base.reportRunId)。
5. 低项：更多说明例子、ReviewPage inactive 旧内容、headline 命名、字段级按钮、重名/计数、`{m}`/`{disallowed}`、G0-11 profile/timer、COPY v18。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；pipeline TurnState 实现/acc 六类事件/observe 返回/turn/messages/signals、deliver 签名、未审计 discard、非 completed×非前台、reader 包 ConfigPort、curator-wiring/apply<80、view-degrade 行数、platform 净增、runDeep 迁移、report 同快照、inactive 旧内容、更多说明/8 语/390/暗色/读屏均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v18。
- v18 待第十七轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-16/R46-protocol.md`、`R47-architecture.md`、`R48-product.md`；本文件 `REVIEW-ROUND-16.md`。
- v17 冻结 `MODEL-WHITELIST-DESIGN.v17.md`（`992b20b9…`）；v18 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v18.md`）；`COPY-DECK.md` v18。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
