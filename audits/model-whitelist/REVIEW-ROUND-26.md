# 模型白名单设计 v27 · 第二十六轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v27.md` sha256 `3fdecf1d86f23ae77076649df6c32ab93d47d50469ace98ecae887acfcebd5e3`；`COPY-DECK.md` sha256 `5d4953f3bcc1bad1666ebabb0d1d6005b84d0c92a1ee8ff24e17a4e39c22ba73`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-26/R76-protocol.md`（**changes-required**，0 高/5 中/5 低）、`R77-architecture.md`（**changes-required**，0 高/4 中/9 低）、`R78-product.md`（**changes-required**，0 高/2 中/13 低）。本轮 **0 高**；中项：COPY:112 `reviewModeDraft!==undefined` 恒真、platform 预算极值方向/三处不一致、available 同文两说、两条新句未进 COPY、390 泛化选择器回归数值对齐、立即整理 toast 契约（status/info/invalidate/onSuccess/failed 优先）、notice-inject id/source 契约。
- 结论：v28 全部修复后重拉第二十七轮。

## 1. 中阻塞与 v28 裁决

| # | 发现（来源） | 回查/判断 | v28 修复 |
|---|---|---|---|
| 1 | R76-M1：COPY:112 `reviewModeDraft !== undefined` 与 DESIGN:162/COPY:119 的 boolean 定义矛盾恒真→无草稿 off→on 永被阻止 | 实锤 | `reviewModeDraft` 明确 boolean；off→on 守卫 **`refreshing \|\| busy \|\| reviewModeDraft === true \|\| dirty`**（设计/COPY 同改；不写 `!== undefined`）；G0-7 补“无草稿成功开启”+ busy(面板关)/reviewModeDraft 不写 |
| 2 | R76-M2/R77-M1：platform 逐文件极值方向错：正确 **+48–97→3939–3988**（非 +53–92）；余 12；L224 routes 仍 −8..−12、L100 model-policy 35–50 与 L224 35–45 冲突；按旧表 4004>4000 | 实锤/复算 | 全文统一：**model-policy 35–45**；routes **−19..−24**（566–571；下界取 −24、上界取 −19）；**platform +48–97→3939–3988 ≤4000（余 12；目标 ≤3995/硬 4000）**；routes 移出 feedback 12 + curator.view 17 行实测支持；>4000 停下 DCR；G0-10 真 AST+R01 |
| 3 | R76-M3：`available` 同文两说：L107 rows 只判 `ctx.get('llm')!==undefined`，L110/L224 判 `streamOf`；非流式 llm 会误走 gate skip 或 merge 失败而非先 NEEDS_LIVE_SESSION/AUX_UNAVAILABLE | 实锤（`curator-model.ts:17-18`） | 统一 **`available() = llm!==undefined && streamOf(llm)!==undefined`**；rows 包装每次调用都 `ctx.get('llm')` 并同判 streamOf，惰性不缓存；非流式→false→先 NEEDS_LIVE_SESSION/AUX_UNAVAILABLE，不进 gate；G0-11 加非流式例 |
| 4 | R76-M4/R77-M3：两条用户可见句 `模型步骤已跳过（白名单限制）`、`已跳过模型步骤（白名单）` 未进 COPY/8 语 | 实锤 | COPY §6 顶部列两条“新增用户可见句（必须进 8 语 catalog）”；设计 L137 写回；COPY:206 key 清单追加两句+局部句；G0-11/15 |
| 5 | R77-M2/R76-M5/R78-M1：390 泛化 `.evo-stat .evo-v { flex:1 1 auto }` 让所有非 text 数值成为 grow 项/失右对齐（Overview/Review/Memory/Diagnostics/Curator）；`上次结果` 是 `.evo-stat` 直接子级 `.evo-v.evo-text` 不经 `.evo-stat-top`；“失败 0 个”与真实 `plainCuratorSummary` 末段 `失败 0` 不符 | 实锤（`pages.css.ts:46,57-58`、`extra.css.ts:96,122`、`primitives:86-100`、`Curator.tsx:128-132`） | **只冻结文本选择器 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right }`**（特异性高于 extra:122；已有 text-align:right）；**非 text 数字 `.evo-v` 保持 `flex:0 0 auto`/右对齐不变**；`上次结果` 为 `.evo-stat` 直接子级 `.evo-text`；390 末段以真实 `失败 0` 验收（de/ru 长词）+scrollWidth；G0-11/15 加“非 text 统计值对齐不变”+“末段可见”断言；COPY 同步 |
| 6 | R78-M2：立即整理 toast 契约不成立：`status:'neutral'` 不调 onSuccess/不刷新；`status:'ok'+noticeTone:'info'` 在 Curator 仍渲染绿色 `.ok`；`failed>0` 优先级/onSuccess/invalidate/Curator info 样式未写 | 实锤（`hooks.tsx:119-122`、`Curator.tsx:112,124,136`） | **立即整理：`failed>0` 先走既有 partial；否则 `llm.status==='skipped'`→`{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`Curator.tsx` 把 `info` 映到中性 `.evo-notice.info` 样式（非绿色 `.ok`）；`onSuccess` 照常执行刷新 ResultCard/上次结果**；G0-11 断言 toast 文本/中性样式/ResultCard/上次结果刷新/failed>0 优先；COPY §6 同步 |
| 7 | R77-M4：`notice-inject` 的 id/source 契约未写死：`inject` 只回 `{inserted}`，`onInserted()` 无参，通知窗口登记需 `{id,source}`，会重复注入/同窗断言落空 | 实锤（`rows/review.ts:155-163`） | **`injectNotice(...)→{inserted:true, message:{id,source}} \| {inserted:false}`；id 只生成一次**；inserted true→`onInserted(sessionId,message)` 透传现有 `review.noticeEvent`（fire-and-forget；错误记录/忽略，不让插入成功后通知异常 ack(false)）+ack(true) 恰一次；inject false/throw→无事件+ack(false) 恰一次；G0-13 断言同 id/source/claimed/inserted 同窗 |
| 8 | R76/R77/R78 低：sweepDeadSessions 未进正文/L89；deep-run 包装归属三处；shared 子账 V1；empty-list 模板；`reviewEnabled` hint；主路径 curator；reportDegraded；dry-run lastSummary；condense skip 形状；`(v13)`/§1.4；待批 key 等 | 实锤/建议 | `sweepDeadSessions` 保留 1–2 行入 L89/L224/rows/review 107–135；deep-run runner 包装 5–8 仅在 rows 其他，L89/L224/L225 一致；shared 30–48（V1 2–4）；empty-list 模板 `<model or unknown>`、整值 unknown；reviewEnabled hint 已含“自动整理另由整理设置控制”；主路径补 curator/condense；`§1.4`→`§5 Slice 3、§8`、`(v13)` 去除；COPY v28；文档尾更新 |

**结论**：第二十六轮 0 高；中项全部采纳；v28 重拉第二十七轮。

## 2. 取舍说明

- 预算：platform 统一 model-policy 35–45/routes −19..−24/+48–97→3939–3988/余 12；>4000 DCR；G0-10 真 AST；routes 566–571。
- 390：只改 `.evo-text` 文本选择器（flex 1 1 auto+min-width+overflow-wrap+word-break+text-align:right）；数字值不变；以真实 `失败 0` 末段+scrollWidth+对齐不回归验收。
- 立即整理：failed>0 先 partial；else status ok+info+invalidate all-data；Curator info 中性样式；onSuccess 刷新；两条新句进 COPY/8 语。
- notice-inject：id/source 一次生成，inject 结果带 message；onInserted(sessionId,message) 透传；fire-and-forget；inserted/ack 恰一次。
- available=llm && streamOf（rows 同判）；reviewModeDraft boolean `=== true`；sweep/deep-run 归属一致；文档清理。

## 3. v28 变更摘要

1. COPY:112/设计 `reviewModeDraft === true`（boolean）；G0-7 无草稿开启+两格不写。
2. platform：model-policy 35–45、routes −19..−24/566–571、+48–97→3939–3988/余 12；G0-10。
3. available=llm && streamOf；rows 同判；G0-11 非流式。
4. 两条新句进 COPY §6/8 语/key 清单；G0-11/15。
5. 390 文本选择器 `.evo-stat .evo-v.evo-text`；数字对齐不变；真实 `失败 0` 末段/对齐断言；COPY 同步。
6. 立即整理 failed>0 优先/status ok+info+invalidate all-data/Curator 中性 .info/onSuccess 刷新；G0-11/COPY。
7. notice-inject `{inserted:true,message:{id,source}}`/onInserted(sessionId,message)/id 一次；G0-13。
8. sweepDeadSessions/deep-run 归属；empty-list unknown；主路径/hint；文档清理；COPY v28。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；platform/rows AST、390 文本/数字对齐/末段/scrollWidth、立即整理 toast/ResultCard/刷新、notice-inject 同 id/source、available 非流式、reviewModeDraft、两条新句 8 语均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v28。
- v28 待第二十七轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-26/R76-protocol.md`、`R77-architecture.md`、`R78-product.md`；本文件 `REVIEW-ROUND-26.md`。
- v27 冻结 `MODEL-WHITELIST-DESIGN.v27.md`（`3fdecf1d…`）；v28 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v28.md`）；`COPY-DECK.md` v28。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
