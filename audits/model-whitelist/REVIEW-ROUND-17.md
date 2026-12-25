# 模型白名单设计 v18 · 第十七轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v18.md` sha256 `719ac387bb153995a758e24d4de126596b2b9346b2ea176d1cf913224aca0e7f`；`COPY-DECK.md` sha256 `81c4ec9e1fa45978b113852331d3198427a5cb42c138b927e454d97daf7d487a`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-17/R49-protocol.md`（**changes-required**，1 高/3 中/低）、`R50-architecture.md`（**changes-required**，2 高/4 中/3 低）、`R51-product.md`（**changes-required**，0 高/3 中/13 低）。
- 结论：v18 大半修对，但三方在**同一个根因**相遇：pipeline 的 `messages` 是 number/事件无载荷、notice claim 未归属，无法构造 aux `/ TurnEndInput`；另 reader 旧句、readError×disabled/inject 优先级、curator skip 数据流、预算算术、恢复默认/mutate false/reviewMode hint。v19 全部修复后重拉第十八轮。

## 1. 高/中阻塞与 v19 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v19 修复 |
|---|---|---|---|---|
| 1 | **高** | R49-H1/R50-H1/R51：TurnState.messages 是 number 但 aux 需证据数组（`unknown[]`）；六类事件无载荷/name/arguments/reasonKind；notice claim 路径未归属；无态 turn-end 未定义；`#nominate` 返回 llm vs run 组装；take/sweep 无调用 | 实锤（`aux-queue.ts:7-20,58-60`、`aux-delivery.ts:40`、`review-aux.ts:59-75`、`rows/review.ts:146,185-220`、`service.ts:286-322,379-387,414`、`report.ts:100`） | **`TurnFeedEvent` 六类携载荷判别联合**：turn-start / assistant-message{route,message} / user{message} / tool-call{name,arguments} / tool-result{name,data} / turn-end{reasonKind}；`TurnState {started,routes,last?,turn,reasonKind?,messages: unknown[]（证据数组）,signals}`；domain accumulator 由事件构造证据（与现 TurnAccumulator 等价）；**无态 turn-end 合成 started:false 返回**；**`isReviewNotice` 由 rows 在映射前 `noticeEvent(claimed)` 并 return**（不进 messages/不进 userChars）；deliver 参数 `{reasonKind,turn,messages:unknown[],signals}`；`createReviewPorts(...,selection?)` 第 4 参入 aux-queue/aux-delivery 签名；pipeline 内部每次 observe 剪枝 + rows turn-end/TTL timer 调 `sweep(now)`；take/discard；未审计 turn-end 后 discard；G0-13/14 |
| 2 | 中 | R49-M1/R50-M2：reader 旧句“get 走 liveConfigPort”与“直接包 ConfigPort”矛盾；源事实 `liveConfigPort.get` 缺键返回 undefined（仅 entries 抛）；active 但 review 配置缺失→off 非 invalid/readError | 实锤（`row-kit.ts:93-132`、`runtime.ts:50`） | §2 事实改为“缺行/缺键 undefined；仅 entries() 抛；生产唯一 ConfigPort=runtime:50；active 缺配置→off；readError 只能 ports 层注入”；§3.1 删旧句：`createWhitelistReader(ctx, port: ConfigPort)`、`get: key => port.get(key)`（不调 liveConfigPort、不重复 entries）；G0-12 |
| 3 | 中 | R49-M2：readError×disabled/inject 优先级互斥：readError 先于 settings（无法判定 disabled/inject）应走 read-error skip 不调 turnEnd；I2/注记/矩阵说 disabled/inject 在前 | 实锤 | **顺序写死**：deliver 顶部未审计→**snapshot.readError→read-error skip（先于 settings/disabled/inject；不读 settings、不调 turnEnd、不记 disabled/inject）**→audited 非 completed 原 turnEnd→off legacy→completed 非前台静默→settings 抛错→evaluate（disabled 先于 inject、inject 先于 state）；I2/§3.2/矩阵/总则；G0-14 加 readError×disabled/inject 两行 |
| 4 | 中 | R49-M3：`#nominate` 返回 llm vs `run()` 组装；`run().message` 固定计数句“并入”无规则；ResultCard/`curator run` 可能不显示 skip；`report.ts:100` 锚错（`report(runId?)` 在 service.ts:268） | 实锤（`service.ts:286-322,379-387,414,268`、`report.ts:100`） | `#nominate` 返回 `{ran:false, skip:{code,message}}`；`run()` 在既有结果组装处构造 `llm={status:'skipped',code:'MODEL_WHITELIST',message}`，**skipped 时 `run().message` 改写为该 skip message（不是固定计数句）**；`summaryOf/lastSummary` 不承担 skip；**`report(reportRunId?)` 在 service.ts:268（已支持传参）；`report.ts:100` 仅 llm 类型 union**；`curator.view` 调 `svc.report(base.reportRunId)`；ResultCard/`curator run`/`curator report`/工作台逐条显示；G0-11 断言手动 run 也显示原因 |
| 5 | 中 | R50-M1/M3：notice-window claim 无归属；sweep/take 无调用者；R51-M1：字段级按钮实际是 `恢复默认`（非 `恢复已保存值`）；坏名单修复态被 dirty 禁 reset；R51-M2：mutate false 不一定是冲突；R51-M3：reviewMode hint“后台完成不写进当前对话”被默认 notice errors/wakeInject 反证 | 实锤（`SettingsField.tsx:54,64,71`、`config-form.ts:129-138`、`config-schema.ts:158-161`、`aux-delivery.ts:50-60`） | notice claim/无态/sweep 见 #1/#3；**字段级保持 `恢复默认`；`恢复已保存值` 仅运行位置草稿动作**；**reset 禁用条件仅 busy 或 `draft!==savedValid`（用户改勾选）；invalidCount>0 且 draft===savedValid 修复态允许 reset**（dirty 仅控保存/折叠）；**mutate false→先刷新 config/view；仅当最新 revision≠draftRevision 或已保存集合≠期望→冲突句；否则→`保存失败，请重试。`**；**reviewMode hint 改“插件内辅助（复核过程不写进当前对话；结果通知受「结果通知」设置控制）”**；COPY/设计/G0-7 |
| 6 | 中 | R50-M4/R49 低：rows 精确 1436–1478（非 1441–1468）；platform +55–91→3946–3982（非 51–87/3942–3978）；SettingsLayout 槽位策略不自洽；evaluate audited 应在 off 前；行号/§6(v13) 陈旧；overview；createPorts 第 4 参 | 实锤/复算 | rows **1436–1478**；>1470 先迁 `runDeep` 14→deep-run.ts（→1422–1464）/硬 1500；platform **+55–91→3946–3982**（余 18）；>3982 触发删 view-degrade（省 8–10）；仍 >4000 停下 DCR；**SettingsPage 不抽 SettingsLayout（不新增 ≥80）**，仅 ReviewPage/createReviewPorts 确定拆分；evaluate `audited` 第一步（未审计×off=skip 非 legacy）；G0-13 加 TOCTOU、G0-14 加 readError×disabled/inject；`report` 锚点修正；`createPorts` 第 4 参；COPY v19 |
| 7 | 低（随修） | R51 低：更多说明例子同义反复；`{m}` 与坏名单计数歧义；重名消歧仅 savedNamesFull；empty-list×unknown 占位；readError 下一步；配置异常/无效；坏 review.last JSON；inactive 旧缓存；主路径 curator；G0-11 runbook；长名单 390；modeOn null 核对流程；8 语 | 实锤/建议 | 更多说明删例子（“只在当前设置下本来就会自动复核的会话中触发；不符合不触发、不记诊断”）；`{m}=合法模型数−3`（不含无效）、`savedCount=count+invalidCount`、坏名单面板/冲突行含无效计数；冲突计数行用 `{savedNamesFull}`；更多说明已含 curator/condense；坏 review.last JSON→lastRun null 非降级；readError/empty-list 模板边界见 COPY；未验证项保留；COPY v19 |

**结论**：第十七轮 3 高（2 项同根 H1 + R50 H1）+ 全部中项采纳；v19 重拉第十八轮。

## 2. 取舍说明

- pipeline 全量承接累加器与证据：事件携载荷判别联合；messages=`unknown[]`；无态 turn-end 合成 started:false；notice 由 rows claim 早退；未审计 discard；sweep 调用明确。
- 顺序：未审计→readError→非 completed→off→completed 非前台→settings→evaluate；readError 不可判定 disabled/inject，走 read-error；矩阵/总则/I2 同步。
- curator skip：`#nominate` 只返回 skip 结果，`run()` 构造 llm 并改写 `run().message`；`report(base.reportRunId)` 同快照；显示全链路。
- 状态/文案：字段级 `恢复默认` 与运行位置 `恢复已保存值` 分离；修复态允许 reset；mutate false 刷新后再判冲突；reviewMode hint 如实含结果通知。
- 预算：rows 1436–1478/迁移 runDeep→1422–1464；platform +55–91→3946–3982；不抽 SettingsLayout；G0-10 真 AST。

## 3. v19 变更摘要

1. TurnFeedEvent 六类携载荷；TurnState messages unknown[]/reasonKind；无态合成；notice claim；sweep/take；aux 4 参；deliver 签名；未审计 discard。
2. reader 源事实/去旧句；createWhitelistReader(ctx, port) get=port.get。
3. 顺序 readError 先于 settings/disabled/inject；I2/矩阵/G0-14。
4. curator skip：nominate 结果、run llm/message、report(base.reportRunId)、ResultCard/命令/工作台；锚点。
5. reset 修复态/字段级 `恢复默认`；mutate false 刷新后判冲突；reviewMode hint。
6. rows 1436–1478；platform +55–91→3946–3982；不抽 SettingsLayout；evaluate audited 第一步；G0-13/14；COPY v19。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；pipeline 六类事件/证据数组/无态合成/notice claim/sweep/discard、deliver 签名、curator skip 显示全链路、reader port、readError×disabled/inject、reset 修复态、mutate false 刷新、rows/platform AST、runDeep 迁移、G0-11 timer/profile 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v19。
- v19 待第十八轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-17/R49-protocol.md`、`R50-architecture.md`、`R51-product.md`；本文件 `REVIEW-ROUND-17.md`。
- v18 冻结 `MODEL-WHITELIST-DESIGN.v18.md`（`719ac387…`）；v19 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v19.md`）；`COPY-DECK.md` v19。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
