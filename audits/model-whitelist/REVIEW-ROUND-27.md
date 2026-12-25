# 模型白名单设计 v28 · 第二十七轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v28.md` sha256 `03fb93850eae7e00919953fd347f9616c70d678b10f0eb4456a4a0a3bbc50b69`；`COPY-DECK.md` sha256 `d75cdfde6865db19af5d14c125905da41c05ed615777739e5347fb69e8c7b4f6`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-27/R79-protocol.md`（**changes-required**，0 高/1 中/10 低）、`R80-architecture.md`（**changes-required**，0 高/1 中/7 低）、`R81-product.md`（**changes-required**，0 高/1 中/9 低）。三位**同一个中项**：立即整理 skip→中性 toast 契约在 v28 仍缺失（`noticeTone`/`onSuccess`/`failed>0`/`invalidate`/`.evo-notice.info` 全文 0 命中）；其余 R76/R77/R78 中项已被亲核关闭（预算 +48–97→3939–3988/余 12、reviewModeDraft boolean、available streamOf、390 `.evo-text` 收窄、两条新句入 COPY）。
- 结论：v29 修复唯一中项及低项后重拉第二十八轮。

## 1. 中阻塞与 v29 裁决

| # | 发现（来源） | 回查/判断 | v29 修复 |
|---|---|---|---|
| 1 | R79-M1/R80-M1/R81-M1：v28 只写“toast 识别 llm skipped→中性”，无数据流/状态/样式/刷新/优先级契约；现网 `commands.ts:31-45` 无 llm skipped 分支；`hooks.tsx:119-122` neutral 不调 onSuccess/不刷新；`Curator.tsx:124/136` 非 error 一律绿色 `.ok`；无 `.evo-notice.info` 规则；`normalizeCuratorRun` 不保留 llm；skip 若先于 failed>0 会吞 partial；G0-11 无断言 | 实锤（`commands.ts`、`hooks.tsx`、`Curator.tsx:99,112,124,136`、`pages.css.ts:69-72`、`extra.css.ts:137-140`、`models/curator.ts:4-12,36-52`） | **契约写死**：保留既有 `r.skipped` 路径；顺序 `r.skipped`→`failed>0` 先走既有 partial/error/all-data→`r.llm?.status==='skipped'` 返回 `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；**`hooks.tsx` 不改**（status ok 调 onSuccess 并刷新）；**`normalizeCuratorRun`/`CuratorRunResult` 保留 `llm`**；**`Curator.tsx` 保留三态：error→danger、info→基类 `.evo-notice.info` 中性/`role=status`、ok→`.evo-notice.ok`**；**新增 `.evo-notice.info` 中性 CSS**（`extra.css.ts`/`pages.css.ts`，与 `.ok` 绿色区分）；`llm` 缺失→不判 skip（回既有路径）；**G0-11 六类断言**：toast 文案/非绿 `.evo-notice.info`/ResultCard 可见/上次结果刷新/无“本次整理已完成。”/`failed>0` 优先/paused 不误判；COPY §6 同步行为契约 |
| 2 | R79/R81 低：design L224 仍写 `失败 0 个`（真实工作台 `失败 0`）；G0-11/15 390 断言不全；COPY empty-list 模板仍 `<provider>/<model>`；主路径/更多说明、findings=0 范围、`待批` 8 语、文档尾 v27/第二十六轮；R80 低：deep-run 双列、onInserted 提供方、shared 余量、V1、verify-parity | 实锤/建议 | design `失败 0 个`→`失败 0`；**G0-11 补 390 末段 `失败 0` 可见/非 text 数字对齐不变/scrollWidth、首跑 seed/注入时钟、合法 JSON 缺 llm 不降级**；G0-15 补两句新文案/390 末段/对齐；COPY empty-list 模板统一 `model=<model or unknown>`、整值 `unknown` 不写 `unknown/unknown`；`更多说明` 已限定自动 tick/手动 run/工作台立即整理/condense 且明确 nominate/`--deep`/learn 不在门控；文档头/尾/评审链更新到 v29/第二十八轮；低项随实现/发布前清单；COPY v29 |

**结论**：第二十七轮 0 高；唯一中项（立即整理 skip 契约）三透镜一致；v29 修复后重拉第二十八轮。

## 2. 取舍说明

- 立即整理：不改 hooks；利用 status ok 触发 onSuccess/刷新；noticeTone info 由 Curator 映射到中性 `.evo-notice.info`（新增 CSS），非绿色 `.ok`；failed>0 先于 llm skip（不吞部分失败）；r.skipped 保留；normalize 保留 llm；llm 缺失不判 skip。
- 390：`.evo-text` 收窄已成立，本轮补验证层（末段 `失败 0`/非 text 对齐/scrollWidth）；不改数字 `.evo-v`。
- 文档/模板：empty-list 统一 `<model or unknown>`；失败计数真实无“个”；评审链/尾更新。

## 3. v29 变更摘要

1. 设计 L137/L224 写死立即整理契约（r.skipped→failed>0→llm skipped；status ok+info+noticeKey+invalidate all-data；hooks 不改；normalize 保留 llm；Curator 三态/`.evo-notice.info` 中性 CSS；llm 缺失回退）。
2. COPY §6/工作台条目同步该契约；G0-11 六类断言+390/首跑/缺 llm 断言；G0-15 两句新文案/390。
3. 390 真实 `失败 0`；empty-list 模板统一；文档头尾 v29/第二十八轮；COPY v29。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；立即整理 toast 真实 DOM/中性色/ResultCard/刷新/失败优先、390 末段/对齐、available 非流式、notice-inject 同 id/source、platform/rows AST、8 语均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v29。
- v29 待第二十八轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-27/R79-protocol.md`、`R80-architecture.md`、`R81-product.md`；本文件 `REVIEW-ROUND-27.md`。
- v28 冻结 `MODEL-WHITELIST-DESIGN.v28.md`（`03fb9385…`）；v29 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v29.md`）；`COPY-DECK.md` v29。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
