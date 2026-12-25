# 模型白名单设计 v10 · 第九轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v10.md` sha256 `1943b153fa949343d01eff2b08f53c1a9f3159ac9dfab6004b6c6df81f08527d`；`COPY-DECK.md` sha256 `ab89a6762ddc0c066c5e3d3ad951d0bebe63441c418ebe1bd67757dee74f0623`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-9/R25-protocol.md`（0 高/4 中/4 低）、`R26-architecture.md`（0 高/3 中/8 低）、`R27-product.md`（0 高/7 中/低）；均 **changes-required**。
- 结论：v10 核心合同（gate 判别联合/三方法端口/off 不读 route、modeOn 三态+恢复默认出口、8 条文案、保存/回读/刷新、发布硬门）被认可；中项集中在 v10 重写的**可落地细节**：预算认错 maxFile、feedback/DTO 与客户端判别式未落地、off-by-switch 分支在正文丢失、非白名单配置读错误归因、本地降级句/最新值载体/坏名单重置清面板/运行位置禁用等。v11 全部修复后重拉第十轮。

## 1. 中阻塞与 v11 裁决

| # | 发现（来源） | 回查/判断 | v11 修复 |
|---|---|---|---|
| 1 | R25-M1：预算认错约束文件：maxFile=vault 598/600；真正逼近是 `platform/routes.ts` 590/600；`domain/review/service.ts` 573/600；`rows/review.ts` 仅 227 行；v10 写 review.ts≤590 错 | 实锤（R25 AST 实测；v10:55/88/213） | 预算事实改：maxFile=vault；`routes.ts` 590/600 必须 ≤600；feedback/curator.view try/catch 移新 `platform/view-safe.ts`（~30–45，不 import domain），routes 调它并 G0-10 硬检查；`domain/review/service.ts` 573/600（ALS +4→≤585）；rows：1492−helpers 30−deliver 40=~1422；新接线按源码枚举 +43–65→**1465–1487**，**rows 目标 ≤1490**（超则迁 runDeep 14 行/helper 或停下 DCR）；`review.ts` 不再写 maxFile；ReviewPage 85+~10 必须 ≤100（拆 body/status）；createReviewPorts 98+selection 必须 ≤100（抽 helper）；fn.ge80 29/30 分配写明 |
| 2 | R25-M2/M3、R26-M2、R27-M3：`feedback.degraded` wire 形状未定义（`ReviewViewData.feedback` 是数组无法带标记；空数组丢标记+假空态）；`ReviewViewPayload` 判别式未落客户端（`normalizeReview` 无守卫读 `view.*`；文件清单缺 client/models/review.ts）；`feedbackDegraded`/`feedback.degraded` 三说 | 实锤（`contract.ts:96,104`、`client/models/review.ts:22-29`、`Review.tsx:28-31,41,67`） | **定死**：`ReviewViewData.feedback: FeedbackView[]` 不变；新增同级 **`feedbackDegraded?: true`**；`ReviewViewPayload = ReviewViewOk（正常完整 + feedbackDegraded?） | ReviewViewDegraded {degraded:true, whitelist?}`；`WhitelistView/WhitelistEnable/ReviewViewOk/ReviewViewDegraded` 入 shared；`client/models/review.ts` 的 `normalizeReview` **只接正常载荷**；`Review.tsx` 先判 `data.view.degraded===true` 短路，再 normalize；`feedbackDegraded` 时反馈区显示 `反馈数据读取失败，暂时无法显示反馈信息。`（不显示假空态）；`curator.view` report 失败→`reportDegraded:true`+无 llm，工作台显示 `上次整理结果读取失败，暂时无法显示。`；文件清单/G0-12 tsc+DOM；COPY 补两句子 |
| 3 | R26-M1：v10 重写丢失 `off-by-switch` 分支（纯函数返回、deliver 无分支，skip 又不调 turnEnd）；`reviewEnabled=false` 应走既有 turnEnd（其 notice/debt 行为按原样），不能当 skip | 实锤（v10:80/83-87/167；`service.ts:334-374`） | auto-delivery 显式 **`off-by-switch` 独立分支**：走既有 `review.turnEnd`（无 plan、无白名单诊断；不 skip/不跳 turnEnd/不清理）；`reviewEnabled===false` 只由该分支处理；补 disabled×强/弱/非前台测试；纯函数顺序与编排说明对齐 |
| 4 | R25-M4/R26-M3/R27-M1：非白名单配置读错误归因：`review.settings()` 抛错被归 `config-invalid`（白名单可能完好）；`readGovernanceRoute` 抛错被归 `read-error`（白名单可读、治理路由读不到） | 实锤（`resolveReviewSettings`、`curator-model.ts:19-22`；v10:85/92/118-125/171） | 新增 reason：**`review-settings-error`**（白名单快照可读但 settings 读错；`whitelistFailureReason(snapshot, settingsError?)` 统一；auto/aux skip/plain `复核配置读取失败，无法确认自动复核状态`）；gate deny **`route-unreadable`**（白名单可读、治理路由读错；替代 read-error；2 句专用文案：nominate/condense 各一，不出现“白名单配置无效/加入白名单”）；`read-error` 只留给 snapshot.readError；`config-invalid` 只留给白名单配置无效；COPY/诊断/G0-11/12 断言错误归因 |
| 5 | R27-M2/M4/M5/M6/M7：local 降级句不在 COPY；viewStatus error 二说；坏名单修复态重置后清面板条件矛盾（invalidCount>0 ⇒ dirty，但要求“干净”才清）；回读不一致/冲突“查看最新值”无载体；readError/degraded 是否隐藏运行位置两说（运行位置属既有 8 字段） | 实锤（v10:73/74/142/149/165、COPY:134/44-45/101） | COPY 补 `反馈数据读取失败，暂时无法显示反馈信息。`、`上次整理结果读取失败，暂时无法显示。`、`无法读取复核状态，请重试。`（viewStatus=error 固定句；Section 隐藏自身开关/字段、ReviewPage 短路；不把旧缓存当实时）；**重置成功（含修复态/面板开启）一律关面板/清草稿/revision/view 刷新/`已选 0`**；用户改勾选 dirty 才禁用提示；新增 `最新已保存：{savedSummary}` 只读行 + `采用最新值`/`保留我的选择`/`取消`（冲突/回读不一致；采用最新值以最新 models 重建 draft/revision 并按 §3.5 复检）；面板显示 `已保存 {savedCount} 个 · 已选 {n} 个`；**运行位置/启用自动复核等既有 8 字段在 readError/degraded/viewStatus=error 时禁用/阻止保存**（alert `无法读取复核状态，暂时不能修改会话回顾设置。`；运行位置另 `…不能修改运行位置。`），Section 只隐藏自身开关/字段；不合成假值 |
| 6 | R27-M3 及低项、R25/R26 低：COPY 中 summaryOf 与“不承担 skip”冲突；merge-aux readGovernanceRoute 未钉在既有 try；§2“全键抛”不实；COPY dirty 开关过宽；modeOff 恢复默认冗余写 false；`summaryOf`/`plainCuratorSummary`/lastSummary；available 工厂；completeLegacy 委托/merge undefined；key 数；HEAD；whitelist 可选/normalizeReview 清单；空 feedback 文案；G0-11 timer 等 | 实锤/建议 | COPY 改为 `run().message` 并入（删除 summaryOf 承担 skip）；`summaryOf` 不承担 skip、`plainCuratorSummary` 遇 skip message 原样保留、`lastResult` 优先 `llm.message`；merge-aux route 读入既有 try（`merge-aux.ts:30`），失败不留暂存提案/不写；`rows/merge.ts` 列清单；§2 改为 `liveConfigPort` 缺键 undefined、只有 entries() 抛错/`runtime.ts:51` 启动期失败单列（全键 readError 由 G0-12 注入）；COPY 开关规则改“on→off 仅 busy、dirty 可关；off→on dirty/reviewModeDraft/busy 阻止；运行位置/折叠 dirty/busy 阻止”；**modeOn===false 恢复默认只 unset list，不冗余写 false**；`completeLegacy` 委托 `readGovernanceRoute(config)`（既有 try/catch 内）；available 只探 llm；merge-aux 用 `readGovernanceRoute`+`complete`（不靠 undefined）；key 约 110–140；HEAD 改 `7befffaa3`；`client/models/review.ts`/`WhitelistView` 入清单；feedback/pin/unpin 写归类进更多说明；G0-11 真实 timer 精确；G0-10 加 routes/service/ReviewPage/createReviewPorts/rows；COPY v11 |

**结论**：第九轮 0 高；中项全部采纳，无中项驳回；C′ 主线保持。v11 局部闭合后重拉第十轮。

## 2. 取舍说明

- 预算：承认 rows 接线实际 +43–65，目标调为 ≤1490；maxFile 保护对象改为真正逼近的 `platform/routes.ts`（590/600）与 `domain/review/service.ts`（573/600）；通过 `platform/view-safe.ts` 控制 routes 行数；`rows/review.ts` 227 行不受 maxFile 威胁。
- feedback/DTO：选同级 `feedbackDegraded?: true`（不破坏数组），`normalizeReview` 只接正常载荷，ReviewPage 先短路；`WhitelistView` 类型入 shared。
- 归因：`review-settings-error` 与 `route-unreadable` 独立于 read-error/config-invalid，避免“白名单配置无效/无法读取白名单”误报；所有调用点用 helper。
- `off-by-switch`：独立分支走既有 turnEnd，保留 notice/debt 原行为，不当 skip。
- 运行位置：Section 只隐藏自身字段；既有 review 8 字段在读取异常/降级时禁用/阻止保存（不隐藏、不假值），文案明确。
- 最新值载体：`最新已保存` 只读行 + `采用最新值`/`保留我的选择`/`取消`，解决“盲覆盖或丢弃”。
- 重置：成功即关面板/清草稿（含修复态），用户改勾选才禁用；modeOff 只 unset。

## 3. v11 变更摘要

1. 预算事实与目标（routes/service/view-safe/rows≤1490/ReviewPage≤100/createReviewPorts≤100）；G0-10 硬检查。
2. feedbackDegraded 同级 + ReviewViewPayload 判别式 + normalizeReview 只接正常 + ReviewPage 短路 + 局部反馈/report 句。
3. off-by-switch 独立分支 + disabled 测试。
4. review-settings-error / route-unreadable 归因与 2 句 route-unreadable 文案（共 10 条 op×reason）；helper 统一。
5. 重置成功清面板/草稿；最新已保存/采用最新值/保留我的选择；既有 review 字段禁用/阻止保存；modeOff 只 unset。
6. COPY v11 全部新增句/10 条/110–140 key；merge-aux try；source fact；summaryOf 对齐；HEAD/清单/低项；G0-11/12/15。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；review-settings-error/route-unreadable 注入、feedbackDegraded/reportDegraded、normalizeReview 判别式 tsc/DOM、off-by-switch notice/debt、最新值动作、重置清面板、既有字段禁用、routes/service AST、真实 timer、新鲜目录路由可见性均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v11。
- v11 待第十轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-9/R25-protocol.md`、`R26-architecture.md`、`R27-product.md`；本文件 `REVIEW-ROUND-9.md`。
- v10 冻结 `MODEL-WHITELIST-DESIGN.v10.md`（`1943b153…`）；v11 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v11.md`）；`COPY-DECK.md` v11。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
