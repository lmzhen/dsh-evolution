# 模型白名单设计 v25 · 第二十四轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v25.md` sha256 `b35f3663b4243c19f1e6b650b0a46d530e141f5529eba498c33c5d94e19f46ae`；`COPY-DECK.md` sha256 `4004393ff6824ccc4f0cfbe031352696f97956ed5a36bd1c326ea8d6bfa94be6`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-24/R70-protocol.md`（**changes-required**，0 高/2 中/低）、`R71-architecture.md`（**changes-required**，0 高/3 中/4 低）、`R72-product.md`（**pass-with-nits**，0 高/0 中/低）。产品连续通过；中项：claim 双源/单属主、platform 预算与减面（含 maxFile）、`CuratorLlmReport` 吞 enabled/warnings、COPY:112 reset/开关、rows/review 分项算术。
- 结论：v26 全部修复后重拉第二十五轮。

## 1. 中阻塞与 v26 裁决

| # | 发现（来源） | 回查/判断 | v26 修复 |
|---|---|---|---|
| 1 | R71-M1：v25「claim 单属主/rows 不 claim/恰一次」与现网 `rows/review.ts:233` `attachReviewInboxEvents`→`platform/review-inbox.ts:36-42`→`review.noticeEvent` 冲突；真实 notice 会被 inbox 与 feed 各 claim 一次（幂等但两次）；删 inbox 会丢权威 turn/discarded | 实锤（`inbox.ts:205`、`tests/ops/rows.test.ts:374-413`） | **保留现有 inbox 为 claimed/discarded 唯一 owner**（`attachReviewInboxEvents`→`review.noticeEvent`；权威 turn/discarded 不丢）；**domain feed 只过滤 notice、不调 noticeEvent/不 claim**（命中即 return，不进 messages/chars/不记诊断）；**`inserted` 仅 `notice-inject` 交付插入成功时调 `onInserted()`（现有 `review.noticeEvent('inserted')`）**；两类通知不重叠：inbox=claimed/discarded、delivery=inserted；feed 0 次 noticeEvent；删 `onClaimNotice`；G0-13 计数（inbox claimed/discarded 各 1、feed 0、inserted 0/1、无重复）；现有 inbox 接线在 rows/review setup 47 内 |
| 2 | R70-M1/R71-M2：platform 预算上界与兜底不闭合：删 view-degrade 内联 routes 净降 −3..+2（非 −7..−10）；routes 603–610 破 600；上界 4007–4012；逐文件无法复算 | 实锤/复算 | **保留 view-degrade（17–20，仅 feedback）；`curator.view` 的 report 四态/组装上移 `domain/curator/service.ts` `viewPayload()`（20–30；status/suppressed/scan/llm/reportDegraded）；routes 只调 `svc.viewPayload()`（不 import domain 类型），routes 净 −8..−12、≤600**；**platform 逐文件净增**：model-policy 35–45 + view-degrade 17–20 + curator-model 15–25 + merge-aux 5–8 + review-aux 3–6 + commands −5..+8 + config-schema 2–4 + routes −8..−12 = **+64–104→3955–3995 ≤4000**（余 5；目标 ≤3995/硬 4000）；>3995/>4000 只做不跨 shared 的减面（已计入 tool-context/view-degrade 头/merge-aux 展示入 rows 包装）；仍 >4000 停下 DCR；G0-10 真 AST+R01；routes ≤600 |
| 3 | R71-M3：`report.llm`/`run().llm` 收窄为 `{status,code?,message?,op?,reason?,route?}` 会吞既有 `enabled`/`warnings`（run artifact 原样、warnings 测试） | 实锤（`report.ts:100`、`run.ts:244`、`service.ts:386`、`curator-service.test.ts:455,467`） | **`shared/curator-summary.ts` 增 `CuratorLlmReport {enabled:boolean; status:'off'|'ran'|'unavailable'|'skipped'; code?; warnings?:string[]; message?; op?; reason?; route?:string}`**；**`report.llm`/`run().llm`/`CuratorViewData.llm` 三者同构保留 enabled/warnings**；`normalizeCuratorRun`/`normalizeCurator` 保留嵌套 llm；`curator.view` 安全子集不改字段；G0-11 ran-with-warnings/unavailable 不回归；不吞 persisted warnings |
| 4 | R70-M2/R72-L1：COPY:112 仍漏 `refreshing`/`reviewModeDraft`（off→on、reset、运行位置/折叠）；off→on 在 panel 关闭时字面允许写 mode=true | 实锤 | COPY:112 重写：off→on 在 `refreshing`、`reviewModeDraft` 存在、或 panelOpen 且（selectionChanged/坏名单 draft/busy）时阻止；运行位置/折叠在 refreshing/busy 或 panelOpen dirty 时阻止；reset 仅 busy/refreshing 或 selectionChanged 禁（关闭面板/修复态可用）；G0-7 锁 reviewModeDraft/refreshing 例 |
| 5 | R70 低：rows/review 分项之和 107–135（非 138–170）；COPY:144 非空 vs 非 null；empty-list×unknown；390 CSS 规则；onInserted/injectNotice 命名；plainCuratorSummary“原串回退/不显示裸 token”；available 非流式语义；G0-11 merge 三例；文档卫生；R72 低：空保存命名、390 断言、reportDegraded 口径、main path、reviewEnabled hint 等 | 实锤/建议 | rows/review **107–135**（setup 47 + deliver 18–22 + inject 8–12 + TTL/view 9–14 + imports/helpers 10–15 + listener 15–25）；rows 其他 35–57；rows **1407–1457**；目标 **≤1470**/硬 1500；>1470 停下 DCR；**`notice-inject` 定义**：`inject` 回调→`{inserted}`；inserted true→`onInserted()`（=review.noticeEvent('inserted')）+ack(true) 恰一次；false/throw→无事件+ack(false) 恰一次；**`available()=llm!==undefined && streamOf(llm)!==undefined`**；merge 无 llm/非流式/route 读抛错三例入 G0-11；COPY:144 改“非 null”；`plainCuratorSummary` 先 first-run→t、counts→t、**其余原串回退（未知串不删原文；不把 skip 当计数）**；empty-list 模板整值 `model=unknown` 不写 unknown/unknown；390 规则 `.evo-stat .evo-v {min-width:0;overflow-wrap:anywhere}` + `.evo-text` wrap + scrollWidth 断言；`reportDegraded` 仅 reportRunId 非空且 report() null/抛错（合法 JSON 缺 llm 不误报）；空名单恢复/关闭命名（与保存拦截分离）；`待批` 独立 key 8 语；更多说明主路径补 curator/condense；reviewEnabled hint 加“自动整理另由整理设置控制”；文档版本/§引用清理；COPY v26 |

**结论**：第二十四轮 0 高；中项全部采纳；R72 产品通过；v26 重拉第二十五轮。

## 2. 取舍说明

- notice 通知：保留现有 inbox 为 claimed/discarded 唯一 owner（权威 turn/discarded 不丢）；domain feed 只过滤；inserted 仅 delivery 调；两类回调不重叠；删 onClaimNotice；G0-13 计数。
- platform：report 组装上移 domain `viewPayload()`；routes 净 −8..−12；view-degrade 保留；platform +64–104→3955–3995 ≤4000；>4000 DCR；不再跨 shared/不破 maxFile。
- LLM 报告：shared `CuratorLlmReport` 完整保留 enabled/warnings/op/reason/route；三处同构；G0-11 不回归。
- rows：分项和 107–135；rows 1407–1457；目标 ≤1470/硬 1500；>1470 停下 DCR。
- COPY:112 补 refreshing/reviewModeDraft；空名单恢复/关闭命名；390 规则/断言；available streamOf；plainCuratorSummary 回退语义；reportDegraded 口径。

## 3. v26 变更摘要

1. inbox 唯一 claim/discarded owner；feed 仅过滤 notice（0 noticeEvent）；inserted 仅 notice-inject 调 onInserted；删 onClaimNotice；G0-13 计数。
2. domain `CuratorService.viewPayload()` 承接 report 四态/组装；routes 净 −8..−12；view-degrade 保留 17–20；platform +64–104→3955–3995；>4000 DCR；G0-10。
3. shared `CuratorLlmReport` 保留 enabled/warnings/op/reason/route；report/run/view 同构；G0-11 ran-with-warnings/unavailable。
4. COPY:112 refreshing/reviewModeDraft/reset；rows/review 107–135；rows 1407–1457/≤1470；notice-inject 两路 ack；available streamOf；merge 三例；G0-11。
5. 低项：COPY:144 非 null；plainCuratorSummary 回退；empty-list unknown；390 规则/scrollWidth；待批 key；reportDegraded；空名单命名；主路径 curator；hint；文档清理；COPY v26。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；inbox/feed/inserted 通知计数、viewPayload、platform/rows AST、CuratorLlmReport warnings、COPY:112 refreshing/reviewModeDraft、available 非流式、390、待批 key、lastRun 七例均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v26。
- v26 待第二十五轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-24/R70-protocol.md`、`R71-architecture.md`、`R72-product.md`；本文件 `REVIEW-ROUND-24.md`。
- v25 冻结 `MODEL-WHITELIST-DESIGN.v25.md`（`b35f3663…`）；v26 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v26.md`）；`COPY-DECK.md` v26。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
