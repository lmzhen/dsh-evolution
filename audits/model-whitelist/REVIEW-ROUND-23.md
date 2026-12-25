# 模型白名单设计 v24 · 第二十三轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v24.md` sha256 `9193b38996a738f414586ed321f1cf85cdf943a21d39f319f4766b169454e601`；`COPY-DECK.md` sha256 `bb29b4e80b5cff013455acb15c180ee6d2b2a2163c153e48ab5d76a269ffcb9e`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-23/R67-protocol.md`（**changes-required**，0 高/5 中/5 低）、`R68-architecture.md`（**changes-required**，0 高/4 中/5 低）、`R69-product.md`（**changes-required**，0 高/1 中/低）。本轮 **0 高**；中项：COPY 三处与正文不一致、feed `user-message`/turn 回落、claim 回调与 inserted 回调未区分、预算旧数/减面跨桶、merge-aux available 路径、first-run-deferred 兼容、workbench COPY 旧路径。
- 结论：v25 全部修复后重拉第二十四轮。

## 1. 中阻塞与 v25 裁决

| # | 发现（来源） | 回查/判断 | v25 修复 |
|---|---|---|---|
| 1 | R67-M1/M2/R69-M1/R68-M2：COPY:101「仅 busy」vs 正文 busy/refreshing；COPY:91 冲突计数缺坏名单括号；COPY:197/198 仍写“plainCuratorSummary 遇 skip 原样保留/lastResult 优先 llm.message/ResultCard 显示上述 message”与 v24:137“工作台不直出中文、按 op/reason/route 本地化”相反 | 实锤（COPY:91/101/197/198；`Curator.tsx`、`plainCuratorSummary`、`service.ts:376-390`） | COPY:101 改 busy/refreshing；:91/:92 计数含 `（含 {invalidCount} 个无效配置）`；:92 `m=合法模型数−3`；**:197/198 重写**：`llm.message` 仅 CLI/report/诊断 fallback；工作台按 `llm.op/reason/route`（route 字符串 `provider/model`）10-key `t()` 本地化；上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`；ResultCard 仅 `llm.status==='skipped'` 显本地化句；五组标签/摘要统一 `过期/归档/待批/合并/失败`（新增 `待批` 独立 key 8 语）；`reportDegraded` 只失败句；`run().llm`/`report.llm` 同构含 op/reason/route；`normalizeCuratorRun` 保留嵌套 llm；`curator run` 非 skip 仍 `formatResult` message、`curator report` 非 skip 仍 JSON envelope；`plainCuratorSummary` 不把 skip message 当 lastSummary；COPY v25 |
| 2 | R67-M4/R68-M4：v24:55 其他 46–71/row-kit 21–30 与 v24:89 其他 35–57/row-kit 5–8 互斥；按 46–71 实算 1506>1500；platform 减面跨 shared 破 53；目标 ≤3985 在 3986–4000 无动作 | 实锤/复算 | 全文统一 **rows 其他 35–57（row-kit 5–8 + deep-run 包装 5–8 + runtime 13–15 + curator 0–5 + wiring 12–18 + merge 0–3）；rows/review 138–170；rows 1438–1492；目标 ≤1495/硬 1500**；**platform +68–116→3959–4007；目标 ≤3995、硬 4000；>3995 触发已批准且不跨 shared 的减面：`feedbackViewOf` try/catch 内联回 routes、删 view-degrade（platform −17..20；routes +8–10 仍 ≤600；shared 32–50 不变），重跑 AST；仍 >4000 停下 DCR**；`turn-pipeline` 拆 <80 函数；G0-10 真 AST+R01 |
| 3 | R67-M3/R68-M1：v24:78「rows 不调 noticeEvent」与 v24:81 injectNotice/G0-13「inserted→noticeEvent('inserted')」冲突；feed kind 写 `user` 但真实 union 是 `user-message`；turn-end 丢 `data.turn ?? state.turn` 回落；rows 传 normalized `{kind,data}` | 实锤（`tool-events.ts:406-422`、`rows/review.ts:185,218`、`service.ts:299-306`） | **两类回调明确**：`onClaimNotice(sessionId,notice)` 只由 domain `feed` 在 notice 命中时调（claim 单属主；rows 不检测/不 claim）；`onInsertedNotice('inserted')` 只由 `notice-inject` 在交付插入成功时调（另 `ack(true)`）；`inserted=false` 不调/`ack(false)` 恰一次；**kind 写真实 union** `turn-start/assistant-message/user-message/tool-call/tool-result/turn-end`；`user-message→raw=data`；`turn-end turn=data.turn ?? state.turn`；assistant source=`data.message.source`；G0-13 user-message/notice/深等/两回调区分 |
| 4 | R67-M5/R68 低：`createCuratorModelPort` 恒返回对象后 `merge-aux`/`rows/merge` 依赖 undefined 判无 llm/非流式→aux 不可用；无 llm 仍尝试 complete 破坏旧行为 | 实锤（`merge-aux.ts:20`、`rows/merge.ts:25,28`、`curator-model.ts:17-18`） | **`merge-aux`/`rows/merge` 先 `if(!model.available()) return undefined`**（保持无 llm/非流式/无 live port→aux 不可用旧行为，不尝试 complete）；`available()` 仍只探 llm 且每次调用；G0-11 |
| 5 | R68-M3/R69 低：`first-run-deferred` 回归（`countsOfSummary` 只解析 run:/dry-run:，首运行显示裸 token）；empty-list 模板、`lastRunDegraded` wire 枚举、非 null vs 非空、390 CSS、`待批` key 等 | 实锤/建议 | `countsOfSummary` 非 run 串返回 null；`plainCuratorSummary` **先保留 `first-run-deferred`→t、再 counts→t、否则原串回退**；`curatorSummaryText` 只 run/dry-run；two-line 仅 `llm.status==='skipped'`；G0-11 首运行/未知串；`ReviewViewOk` 内层列 `lastRunDegraded`；判据统一 **lastRaw 非 null**（非“非空”）；empty-list×unknown 模板写明整值 `unknown`；390 行样式入 `extra.css.ts`/`pages.css.ts` 文件清单；`待批` 独立 key 8 语入母稿；COPY v25；G0-11/12/15 |

**结论**：第二十三轮 0 高；中项全部采纳；v25 重拉第二十四轮。

## 2. 取舍说明

- COPY 与正文对齐：工作台全部本地化（op/reason/route 10-key），`llm.message` 只 CLI/report/fallback；两条命令非 skip 语义明确；词表统一 `过期/归档/待批/合并/失败`，`待批` 独立 key 8 语；390 换行/样式文件纳入。
- 预算：rows 统一 35–57/1438–1492/目标≤1495/硬1500；platform +68–116/目标≤3995/硬4000；>3995 前置且不跨 shared 的减面（删 view-degrade 内联 routes）；>4000 停 DCR；turn-pipeline 拆 <80。
- 回调：claim=domain feed 的 `onClaimNotice`；inserted=notice-inject 的 `onInsertedNotice`；rows 只传 raw；kind 真实 union/user-message；turn-end 回落；G0-13。
- merge-aux：先 `available()` 再 `complete`；无 llm/非流式→undefined 旧行为保留。
- first-run-deferred/未知串回退；lastRun 判据非 null；wire 内层列字段；empty-list unknown；COPY v25。

## 3. v25 变更摘要

1. COPY:91/:92/:101/:112/:197/:198 重写；工作台 10-key 本地化/单行 skip+摘要/ResultCard 仅 skip/词表统一含 `待批` 8 语；两条命令非 skip 语义；390 样式文件。
2. rows 统一 35–57/1438–1492/≤1495；platform +68–116→3959–4007/≤3995 目标/≤4000 硬；>3995 减面删 view-degrade 内联 routes（不跨 shared）；turn-pipeline <80；G0-10。
3. 回调区分 onClaimNotice/onInsertedNotice；真实 kind 含 `user-message`；turn-end `data.turn??state.turn`；G0-13。
4. merge-aux 先 `available()` 否则 undefined；G0-11。
5. first-run-deferred/未知串回退；lastRun 判据非 null；wire 内层列 lastRunDegraded；empty-list unknown；COPY v25。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；工作台 8 语/两条命令/390、claim vs inserted 回调、user-message 映射/深等、merge-aux 先 available、rows/platform AST 与 >3995 减面、first-run/未知串、lastRun 七例、empty-list unknown 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v25。
- v25 待第二十四轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-23/R67-protocol.md`、`R68-architecture.md`、`R69-product.md`；本文件 `REVIEW-ROUND-23.md`。
- v24 冻结 `MODEL-WHITELIST-DESIGN.v24.md`（`9193b389…`）；v25 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v25.md`）；`COPY-DECK.md` v25。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
