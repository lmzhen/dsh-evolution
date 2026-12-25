# 模型白名单设计 v21 · 第二十轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v21.md` sha256 `d0dea264f85e3e422c80046ddd04461e9229b35f8440b19533e46db19e2b57d8`；`COPY-DECK.md` sha256 `abcb4fde9bee334c374b745626cb2e507cb64309685ac5a6e7e424aeb51bb50d`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-20/R58-protocol.md`（**changes-required**，0 高/2 中/3 低）、`R59-architecture.md`（**changes-required**，0 高/3 中/低）、`R60-product.md`（**pass-with-nits**，0 高/0 中/13 低）。产品连续第四轮通过；协议/架构 0 高，中项为：`skill` 工具信号、inject 未插入路径 ack(false)、rows helper 归属/预算、未审计 discard/take 死 API、platform R01（CondenseService 类型/本地 diagnostics）、空名单×面板打开 reset、curator run/report 两行/摘要、非布尔口径、savedValid 集合比较。
- 结论：v22 全部修复后重拉第二十一轮。

## 1. 中阻塞与 v22 裁决

| # | 发现（来源） | 回查/判断 | v22 修复 |
|---|---|---|---|
| 1 | R58-M1：`skill` 工具调用被移出 `signals.skill`；现网 `rows/review.ts:210` 为 `skill_manage || skill`；off/on 共用，默认关闭会静默回归 | 实锤（`platform/tool-events.ts:23,26,407-421`、`model.ts:248-249`、`tests/ops/rows.test.ts:351,361,388-390`） | `name==='skill_manage' || name==='skill'`→`signals.skill=true`；G0-13 整份 TurnState 深等 fixture 含 `memory`/`skill_manage`/`skill`；默认 off 节奏不变 |
| 2 | R58-M2/R59-M2：inject 未插入/抛错路径丢 `ackDelivery(false)`；现网 `rows/review.ts:150-169` 在 agent 缺失/非函数/throw 时仍 ack(false) 回滚 completion；未审计 discard 矛盾；`take` 无调用/`clear` 冗余 | 实锤 | **`notice-inject`：inserted===true→ackDelivery(true) 恰一次+入窗；inserted===false（agent 缺失/非函数/throw）→无 inserted/不入窗，但必须 `ackDelivery(sessionId,plan,false)` 恰一次**；claim 一次；G0-13 三例；**deliver 顶部 `if(!audited){deps.discard(sessionId);return}`**（TOCTOU/单测清态）；listener 未审计早退不 observe；I2/矩阵一致；**删 `take`/`clear` 死 API**（仅 observe/peek/discard/sweep/dispose） |
| 3 | R59-M1：rows 预算仍偏乐观：runtime 实为 13–15；row-kit 21–30；`evaluateToolGate` 无落点；诚实上界 ≈1500 无缓冲 | 实锤/复算 | runtime **13–15**；row-kit **21–30**；`domain/review/tool-gate.ts` **40–60**（evaluateToolGate 完整行为）；curator-wiring **12–18**（两服务/端口/write+两 lambda）；rows/review **140–155**；其他 **46–71**；rows=1265+140–155+46–71=**1451–1491**；目标 ≤1495/硬 1500；>1495 先压 wiring≤10/停下 DCR；超 1500 停下 DCR/减面；`runDeep` 14 始终迁 deep-run.ts；`readLastUsed` 读路径写死（`get('sessionProjections').getProjections(session,['modelSelection'])`→lastUsed）；G0-10 真 AST + R01 |
| 4 | R59-M3：platform 两处 R01 违例写法：`serviceOf<CondenseService>`（domain 类型进 platform）；`InMemoryDiagnostics` 若在 model-policy 构造需 import domain | 实锤（`verify-structure.mjs`/README:183-190） | **`commands.ts` 用本地结构接口 `CondenseLike`，不 import domain 类型**；platform `model-policy` 只经 deps（`evaluateToolGate/recordDenial/readers`），不构造 diagnostics、不 import domain/rows；**attach 失败诊断由 rows/runtime 用注入 diagnostics best-effort 记录后再抛 Error**；可观察性以 Error/Loader 日志为准；G0-10 纳入 R01 |
| 5 | R60-L1/L2/L3：`curator run` 只显示 skip 句丢五项计数、`summaryOf(result)` 无私服；非布尔 Section“配置异常” vs ReviewPage/诊断“配置无效”；savedValid 序列 vs 集合；refreshing 时 on→off 是否可关；坏 review.last JSON 假空态；冲突计数缺坏名单括号/重名消歧 | 实锤/建议 | **`curator report` 与 `curator run` 统一两行**：第 1 行 skip message；第 2 行 `不靠模型的规则已照常运行（{summary}）。`（**导出 `summaryOf(report)` 接受 report/result 五项计数**；`formatResult` 仅非 skip JSON）；上次结果 message+计数；ResultCard 五组+message；**非布尔统一 `模型白名单模式配置异常`（Section/ReviewPage 优先级 1a/诊断/tool）；坏名单 `模型白名单配置无效`（1b）**；`sameRouteSet` **集合比较**（routeKey 忽略顺序/重复）统一 L149/L159；**refreshing 与 busy 同冻结（含 on→off）**；计数行 `已保存 N 个（含 m 个无效配置）`；`{savedNames}` 重名以 provider/model 消歧；**坏 review.last JSON→`lastRunDegraded:true` 局部 + `上次复核结果读取失败，暂时无法显示。`**（不入白名单 degraded）；COPY v22；G0-7/11/12/15 |

**结论**：第二十轮 0 高；中项全部采纳；R60 产品通过；v22 重拉第二十一轮。

## 2. 取舍说明

- skill/skill_manage 均计 skill 信号；notice-inject 插入/未插入两路 ack 恰一次；未审计在 listener 早退、deliver 顶部 discard 清态；删 take/clear 死 API。
- rows helper 逐项归属：tool-gate 新 domain 文件、readers row-kit、gate 工厂回调注入；rows 1451–1491；>1495 先压 wiring 或停；G0-10 真 AST+R01。
- platform 不 import domain：CondenseLike 本地接口、model-policy 只走 deps/无本地 diagnostics；attach 失败 rows 记后再抛 Error。
- curator run/report 两行（skip 句+确定性摘要）；summaryOf 导出接 report/result；formatResult 仅非 skip。
- 非布尔=`模式配置异常`、坏名单=`配置无效` 全链路；集合比较 routeKey；refreshing 冻结；坏 last JSON 局部 lastRunDegraded。
- 坏名单计数/重名消歧/next step/readError 等低项随修。

## 3. v22 变更摘要

1. `skill || skill_manage`；G0-13 fixture。
2. notice-inject inserted/未插入 ack(true/false) 恰一次；deliver 顶部 discard；删 take/clear；G0-13 三例。
3. rows 1451–1491/目标≤1495/硬1500；runtime 13–15、row-kit 21–30、wiring 12–18、tool-gate 40–60；readers 路径；G0-10 真 AST+R01。
4. platform CondenseLike/无本地 diagnostics；attach 失败 rows 记录+throw；R01。
5. curator run/report 两行+summaryOf 导出；非布尔配置异常/坏名单无效；sameRouteSet 集合；refreshing 冻结；bad last JSON `lastRunDegraded`；计数括号/重名消歧；COPY v22。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` + R01；skill 信号/inject 三例 ack/未审计 discard/rows AST/platform 净增/run 两行/非布尔口径/集合比较/refreshing/lastRunDegraded 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v22。
- v22 待第二十一轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-20/R58-protocol.md`、`R59-architecture.md`、`R60-product.md`；本文件 `REVIEW-ROUND-20.md`。
- v21 冻结 `MODEL-WHITELIST-DESIGN.v21.md`（`d0dea264…`）；v22 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v22.md`）；`COPY-DECK.md` v22。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
