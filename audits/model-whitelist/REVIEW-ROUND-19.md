# 模型白名单设计 v20 · 第十九轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v20.md` sha256 `79cf1e089742ef22169e1a27a5b8a8b22e6baff32fa00bd95c13b78b86a48e3a`；`COPY-DECK.md` sha256 `0bef6503d5dbb4c66524766bc4ede56610042c4537ded7ddd2cce66f2f7108c6`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-19/R55-protocol.md`（**changes-required**，0 高/6 中/低）、`R56-architecture.md`（**changes-required**，0 高/4 中/10 低）、`R57-product.md`（**pass-with-nits**，0 高/0 中/18 低）。产品连续第三轮通过；协议/架构的 0 高 + 中项集中在：矩阵残留、未审计 observe、混合路由 routeUnknown、reader 注入签名、signals 累加、rows 预算/阈值、isForeground 分层、空名单×面板打开 reset。
- 结论：v21 修全部中项后重拉第二十轮。

## 1. 中阻塞与 v21 裁决

| # | 发现（来源） | 回查/判断 | v21 修复 |
|---|---|---|---|
| 1 | R55-M1/R56-M3：矩阵 readError 行未限定 completed；未审计 observe 矛盾（§3.2 不 observe vs 矩阵“已 observe 后 discard” vs 现网早退） | 实锤（`rows/review.ts:175`） | **未审计不 claim、不 observe、不 deliver（保持现网早退；无状态残留）**；矩阵 readError 行：completed 前台 read-error skip / completed 非前台静默 / 非 completed 不读白名单、直接原 turnEnd（不记 read-error）；deliver 顶部 `if(!audited) return`（不 discard）；删除“未审计也 observe 后 discard”；G0-13 aborted/error×readError、G0-14 observe/claim/deliver 全 0 |
| 2 | R55-M3：混合轮合法+非法 source 可 fail-open（routes 非空即 allow） | 实锤 | `TurnState.routeUnknown:boolean` 粘性；assistant source `kind==='model'&&provider/model 非空(trim)` 才有效，缺失/非法→routeUnknown=true 且不加入 routes/last，永不清零；evaluate 第 7 步 `started!==true||routes空||!last||routeUnknown===true`→model-unknown；G0-2 两顺序混合用例 |
| 3 | R55-M4：auto/aux deps 只写 `readWhitelist` 却调用 `readWhitelist(reader)`；纯函数/闭包签名不闭合 | 实锤 | 统一 **`readWhitelist: () => WhitelistSnapshot` 零参闭包**；auto/aux 正文全部 `readWhitelist()`；rows 注入 `() => readWhitelist(createWhitelistReader(ctx,port))`；写门/gate 仍显式 reader；deps/G0-14 |
| 4 | R55-M5：pipeline 事件清单未写 memory/skill 信号与 chars 累加；按字面会改复审计数（off/on 共用，违 I1） | 实锤（`rows/review.ts:207-210`、`model.ts:241-249`） | tool-call `name==='memory'`→`signals.memory=true`、`skill_manage`→`signals.skill=true`；其余只 toolCalls+证据；user/assistant 按现网 chars 规则累加；G0-13 **整份 TurnState（messages+signals）与现网累加器深等**（fixture 含 memory/skill_manage）；off/on 共用不改节奏 |
| 5 | R55-M6/R56-M1：rows 阈值 1470 vs 1490；其他增量 46–73 是旧数；实际 55–81→1460–1506；G0-10 1470；gate 构造不能移 domain；row-kit +20–28；runDeep 条件迁移不自洽 | 实锤/复算 | **统一 rows ≤1495 目标/≤1500 硬门/G0-10 rows≤1500**；gate 工厂 `domain/model-whitelist/gate.ts` 导出 `createGovernanceGate({readSnapshot,readRoute})`（回调注入，不 import rows/platform）；`rows/curator-wiring` 只留两服务/端口/write+两个 lambda → **15–22**；row-kit **+20–28**（含 readers）；rows 其他 **44–70**（runtime 9–12、curator 0–5、wiring 15–22、row-kit 20–28、merge 0–3）；rows/review **140–160**；`runDeep` 14 **始终**迁 `deep-run.ts` 20–30（不再条件）；rows=1265+140–160+44–70=**1449–1495**；超 1500 停下 DCR/减面；platform +51–87→3942–3978；G0-10 真 AST |
| 6 | R56-M2：isForeground 放 domain 却引用 jobs 的 `isJobChildSession`（domain 不得 import jobs） | 实锤（R01；`jobs/active-children.ts:15`） | domain policy 导出 **`isForeground(session,isJobChild)` 纯函数**（isJobChild 布尔/回调入参，不 import jobs）；rows 绑定 `isJobChildSession` 注入；G0-14 |
| 7 | R56-M4/R57-L1/L2：空名单×面板打开（draft=[]、savedValid=[]、modeOn false）reset 启用却无动作；refreshing 未入冻结；savedValid 未定义/引用比较 | 实锤 | **`savedValid=whitelistView.models`，`selectionChanged=panelOpen && !sameRouteSet(draft,savedValid)`（routeKey 集合比较）**；`refreshing` 与 busy 同冻结（含 reset）；**reset 分流按空保存（count=0&&invalidCount=0）**：modeOn true→仅关模式确认（panelOpen 空草稿同，成功后关面板/清草稿）；modeOn false→禁用+`没有可清空的模型。`（panelOpen 空也是禁用旁注，非死按钮）；modeOn null→只关模式确认；非空/坏→清空+关模式；**panelOpen 空×三模式**入 G0-7；关闭面板/修复态允许 reset；仅 busy/refreshing/selectionChanged 禁 |
| 8 | R55/R56 低：`claimed.turn` 悬空；injectNotice/notice-inject inserted/ack 恰一次未写；raw 映射/id 回退/turn-end 默认；TTL/时钟；take/clear/dispose；UNKNOWN 唯一定义；view 两次 mode；platform 口径；curator report 确定性摘要；Section/页；坏 review.last JSON 等 | 实锤/建议 | notice claim `turn=peek()?.turn ?? 0`；`notice-inject.ts`：inject→`{inserted}`，仅 inserted 才 ack 一次/入窗，未插入不 ack/不重复、claim 一次；raw 映射写死（user raw=data；assistant raw=data.message；tool-call name/id??callId/arguments??input??args）；turn-end reason 缺省 completed；clock 注入 `now:()=>number`；TTL/cap 复用；`dispose` 取代 clear（不双 API）；`take` 兜底；UNKNOWN 唯一定义 shared + 身份断言；`view` 同一次 snapshot/v；platform +51–87→3942–3978；`curator report` skip 两行（skip message + summaryOf 摘要），上次结果同；`{m}=合法模型数−3`；冲突计数含坏名单括号；readError 下一步；Section/Page 非布尔“配置异常”/坏名单“配置无效”；inactive 忽略旧缓存 0/0b；坏 review.last JSON→lastRun null；COPY v21 |

**结论**：第十九轮 0 高；全部中项采纳；R57 产品通过；v21 重拉第二十轮。

## 2. 取舍说明

- 未审计：完全保持现网早退（不 claim/observe/deliver）；deliver 顶部守卫保留给直接测试；矩阵/§3.2/G0-14 一致。
- 路由：assistant 单源 raw.source；`routeUnknown` 粘性防混合 fail-open；无态合成 started:false；证据 role 逐字现网；signals/messages/整份 TurnState 深等。
- reader：auto/aux 零参闭包，写门/gate 显式 reader；notice claim turn 来自 peek；inject 插入→ack 恰一次。
- rows：gate 工厂回调注入（domain 不 import rows/platform）；wiring 15–22；row-kit 20–28；rows 1449–1495；目标≤1495/硬1500；runDeep 始终迁 deep-run；G0-10 真 AST；platform +51–87→3942–3978（余 22）。
- reset：savedValid 值比较；空保存×panelOpen 三模式明确；refreshing 冻结；无死按钮；G0-7。
- curator：skip message 覆盖 run().message；report/上次结果 = skip message + summaryOf 摘要（不丢确定性计数）；G0-11 DOM/白话。

## 3. v21 变更摘要

1. 未审计不 claim/observe/deliver；矩阵 readError 行限定 completed；G0-13/14。
2. routeUnknown 粘性；assistant source 单源；G0-2 两顺序。
3. auto/aux `readWhitelist()` 零参闭包；rows 注入；deps/签名。
4. signals（memory/skill）+chars 规则；整份 TurnState 深等；off/on 共用。
5. rows 1449–1495/目标≤1495/硬1500；gate 工厂回调；wiring 15–22；row-kit 20–28；runDeep 始终 deep-run；platform +51–87→3942–3978；G0-10。
6. isForeground 纯函数入参 isJobChild；rows 绑定；G0-14。
7. savedValid/selectionChanged/refreshing；reset 空保存×panelOpen 三模式；G0-7。
8. 低项：claimed.turn→peek；inject inserted/ack 恰一次；raw/id/args/turn-end 映射；注入时钟；TTL；dispose/take；UNKNOWN 单一；curator report 两行；Section/页；inactive 旧缓存；坏 review.last JSON；COPY v21。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；pipeline 六类/routeUnknown/signals/messages 深等、未审计 observe=0、reader 闭包、notice inserted/ack、reset 空×panelOpen、isForeground 注入、gate 工厂、rows/platform AST、runDeep 迁移、curator skip 两行、坏 JSON 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v21。
- v21 待第二十轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-19/R55-protocol.md`、`R56-architecture.md`、`R57-product.md`；本文件 `REVIEW-ROUND-19.md`。
- v20 冻结 `MODEL-WHITELIST-DESIGN.v20.md`（`79cf1e08…`）；v21 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v21.md`）；`COPY-DECK.md` v21。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
