# 模型白名单设计 v26 · 第二十五轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v26.md` sha256 `722007851c8afe074e9bc3e202b8e2d2809c0e68a824dc33131b553f06ae7fe5`；`COPY-DECK.md` sha256 `2974483f1e6d29591a4e8b672651d609e99f4afb3493997100d4709a290e21cb`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-25/R73-protocol.md`（**changes-required**，0 高/2 中/10 低）、`R74-architecture.md`（**pass-with-nits**，0 高/0 中/8 低）、`R75-product.md`（**changes-required**，0 高/1 中/12 低）。架构通过；协议中项：platform 预算方向/COPY:112 busy；产品中项：390 CSS 规则无效。
- 结论：v27 全部修复后重拉第二十六轮。

## 1. 中阻塞与 v27 裁决

| # | 发现（来源） | 回查/判断 | v27 修复 |
|---|---|---|---|
| 1 | R73-M1：platform 逐文件和算错（+60–108→3951–3999，非 +64–104）；“余 5”实余 1；routes 移出 feedback 12 + curator.view 组装（R74 实测净减约 −25）；>3995 减面无落点 | 实锤/复算 | routes 净 **−19..−24**（566–571）；platform：model-policy 35–45 + view-degrade 17–20 + curator-model 15–25 + merge-aux 5–8 + review-aux 3–6 + commands −5..+8 + config-schema 2–4 + routes −19..−24 = **+53–92 → 3944–3983 ≤4000**（余 17；目标 ≤3995/硬 4000）；去掉 >3995 空泛兜底；>4000 停下 DCR；G0-10 真 AST+R01 |
| 2 | R73-M2：COPY:112 off→on 仍把 `busy` 嵌在 panelOpen 内；modeOn true reset 的 set false 后、unset 第二步 busy=true、面板关、modeOn=false 时会放行 set mode=true；G0-7 缺 busy(面板关)×off→on、reviewModeDraft×off→on | 实锤 | COPY:112：**off→on 在 `refreshing \|\| busy \|\| reviewModeDraft !== undefined \|\| dirty` 时阻止（与面板是否打开无关）**；运行位置/折叠在 refreshing/busy 或 panelOpen dirty 时阻止；reset 仅 busy/refreshing 或 selectionChanged 禁；G0-7 加 busy(面板关)×off→on、reviewModeDraft×off→on 均不写断言 |
| 3 | R75-M1：390 CSS 规则无效：`.evo-stat .evo-v { flex:0 0 auto }` 未被覆盖；`min-width:0` 无对象、`overflow-wrap:anywhere` 不降 flex base；`.evo-stat-top nowrap` + `.evo-view-pad overflow-x:hidden` 下长 skip+计数被裁；`失败 0 个` 不可见 | 实锤（`extra.css.ts:120-122`、`pages.css.ts:58`、`Curator.tsx:127-131`、`primitives:90-103`） | **覆盖为 `.evo-stat .evo-v { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }`（或 `.evo-stat .evo-v.evo-text` 同值）**；`.evo-text` wrap；`.evo-stat-top` nowrap 下可收缩；G0-11/G0-15 加 390 **末段可见（含 de/ru 长词）+ scrollWidth**；文件 `extra.css.ts`/`pages.css.ts` 入清单 |
| 4 | R74/R73/R75 低：`sweepDeadSessions` 失去调用点（旧 rows:180-181）；`onInserted` 抛错不应让 inject 成功后 ack(false)；`available()` 需 rows wrapper 同判 streamOf；COPY reportDegraded 仍写“损坏”；empty-list 模板；skip op/reason 缺失回退/立即整理 toast；主路径 curator；more说明范围（nominate/--deep/learn 不过 gate）；空保存标题；390 细节；文档卫生等 | 实锤/建议 | 薄 listener **保留 `sweepDeadSessions` 1–2 行调用**（rows/review 107–135 含）；notice-inject：inserted true→`onInserted()`（**fire-and-forget，错误记录/忽略，不让插入成功后因通知异常 ack(false)**）+ack(true) 恰一次；inject false/throw→无事件+ack(false) 恰一次；`available=llm!==undefined && streamOf(llm)!==undefined`（rows wrapper 同判，非流式不误走 skip）；merge 三例入 G0-11；**`op/reason` 缺失/非法→本地化通用句 `模型步骤已跳过（白名单限制）`，route 缺失→`unknown`**；**`client/models/commands.ts` 立即整理 toast 识别 `llm.status==='skipped'`→中性 `已跳过模型步骤（白名单）`，不显示绿色“本次整理已完成。”**；**更多说明限定为自动 tick/手动 run/工作台立即整理/condense；明确 `/evolution curator nominate` 与 `--deep`/learn 不在门控**（设计/COPY 逐字）；空名单恢复/关闭标题（与保存拦截两条路径）；COPY reportDegraded 改“null（含损坏 JSON）或抛错；合法 JSON 缺 llm 不降级”；empty-list unknown；`reviewEnabled` hint 加“自动整理另由整理设置控制”；主路径补 curator/condense；G0-11 首运行 seed/timer；文档卫生；COPY v27 |

**结论**：第二十五轮 0 高；中项全部采纳；R74 架构通过；v27 重拉第二十六轮。

## 2. 取舍说明

- platform：routes 实际净减 −19..−24；platform +53–92→3944–3983；删除空泛 >3995 兜底，硬门 4000 + G0-10 真 AST；>4000 DCR。
- COPY:112：off→on 独立于 panelOpen，busy/refreshing/reviewModeDraft/dirty 任一阻止；G0-7 加两格。
- 390：CSS 真正可收缩（flex 1 1 auto + min-width:0 + overflow-wrap:anywhere）；末段可见/scrollWidth 断言；de/ru 长词。
- 通知：inbox claim/discarded 保持；onInserted 失败不影响已成功插入的 ack(true)；available streamOf 统一；sweepDeadSessions 保留。
- 文案：更多说明缩到实际门控范围（不含 nominate/--deep/learn）；skip 缺失 op/reason 回退与立即整理 toast 中性；空名单命名；reportDegraded 口径；主路径/hint。

## 3. v27 变更摘要

1. platform routes −19..−24/566–571；+53–92→3944–3983；>4000 DCR；G0-10。
2. COPY:112 off→on 独立判 busy/refreshing/reviewModeDraft/dirty；G0-7 两格。
3. 390 CSS `flex:1 1 auto;min-width:0;overflow-wrap:anywhere` + 末段可见/scrollWidth；G0-11/15。
4. sweepDeadSessions 保留；onInserted fire-and-forget；available streamOf；merge 三例。
5. skip op/reason 回退/立即整理 toast；更多说明范围限定；空名单命名；reportDegraded；empty-list unknown；reviewEnabled hint；主路径；COPY v27；文档尾全量更新。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；platform/rows AST、390 末段/scrollWidth、off→on busy/reviewModeDraft、onInserted 失败 ack、available 非流式、merge 三例、skip 回退/toast、更多说明逐字、G0-11 timer seed 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v27。
- v27 待第二十六轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-25/R73-protocol.md`、`R74-architecture.md`、`R75-product.md`；本文件 `REVIEW-ROUND-25.md`。
- v26 冻结 `MODEL-WHITELIST-DESIGN.v26.md`（`72200785…`）；v27 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v27.md`）；`COPY-DECK.md` v27。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
