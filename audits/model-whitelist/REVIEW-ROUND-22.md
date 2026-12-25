# 模型白名单设计 v23 · 第二十二轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v23.md` sha256 `17e4dbd6cd3a9b4c84841be1ed532e9c03c848c268ccb9b63f2ba4c921556ce1`；`COPY-DECK.md` sha256 `237156cc12505fe4bd70182a30f3a6ee443f62798f4ef961bc469e43d13361b6`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-22/R64-protocol.md`（**changes-required**，0 高/5 中/5 组低）、`R65-architecture.md`（**changes-required**，0 高/6 中/7 低）、`R66-product.md`（**changes-required**，0 高/3 中/低）。本轮 **0 高**；中项：shared summary R01/旧 lastSummary 断链/计数词错、lastRunDegraded 位置与生产者、workbench 跳过本地化/三处未闭合、feed raw/claim 边界、runDeep→domain 违 R01、readGovernanceRoute 严格化破坏 off legacy、rows/platform 预算预测偏乐观、COPY 三处矛盾。
- 结论：v24 全部修复后重拉第二十三轮。

## 1. 中阻塞与 v24 裁决

| # | 发现（来源） | 回查/判断 | v24 修复 |
|---|---|---|---|
| 1 | R64-M3/R65-M1/R66-M1/M3：`shared/curator-summary` 不能 import domain `CuratorReport`；client 只有 `lastSummary` 串；`summaryOf` 改对象后 lastSummary 生产/8 语消费断链；五项词用“暂停/待处理”错误（pending=待批提案）；workbench 直出中文 `llm.message` 7 语不本地化；ResultCard 非 skip 多显 message；三处未闭合 | 实锤（`run.ts:139-141,251`、`plainCuratorSummary`、`Curator.tsx:45-53,127`、`contract.ts:105`、`result `run:` 串） | **shared 本地结构**：`CuratorSummaryLike {dryRun?, staleCandidates/archived/pending/consolidated/failed: readonly unknown[]}`；`summaryOf(reportLike): string` **保留旧机器串** `run: stale:N archived:N pending:N consolidated:N failed:N`（dry-run 前缀；`lastSummary` 口径不变、0.78 旧值兼容）；`countsOfSummary(summary)` 解析旧串；`curatorSummaryText(reportLike)=过期 N 个、归档 N 个、待批 N 个、合并 N 个、失败 N 个`（与既有 plainCuratorSummary 词表一致；**不 import domain**）；`run.ts` import shared `summaryOf`；client `plainCuratorSummary` 用 `countsOfSummary`+既有 t；commands 只 import shared `curatorSummaryText`；**仅 `report.llm?.status==='skipped'`** 两行：CLI 第 1 行 skip message、第 2 行 `不靠模型的规则已照常运行（{curatorSummaryText(report)}）。`；**workbench 不直出中文 message**：`llm` 增 `op/reason/route?`，`Curator.tsx` 用与诊断同一张 10 条 `t(key,{route})` 表本地化；上次结果**单行** `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`（390 换行）；ResultCard 仅 `llm.status==='skipped'` 显本地化 skip 句（非 skip 不显 message），五组标签与摘要统一 `过期/归档/待批/合并/失败`；`reportDegraded` 只失败句；非 skip 不回归；G0-11 跨 surface 断言/旧串/旧值/8 语/390 |
| 2 | R64-M2/R65-M2/R66-M2：`lastRunDegraded` 放外层但 `service.view()` 返回内层；`normalizeReview` 看不到；`[]`/`"x"`/空串/`{}` 假空态；渲染规则未写 | 实锤（`service.ts:122,160-168,587-608`、`contract.ts:103-104`、`routes.ts:376`、`Review.tsx:52-59`） | **内层 `ReviewViewOk.lastRunDegraded?: true`**（不进判别式、不设整体/白名单 degraded）；`service.view()` 唯一生产者：lastRaw 非 null 且非法 lastRun（非对象/数组/`{}`/空串/坏 JSON；**有效=对象且 `at` 为 number**）→lastRun:null+lastRunDegraded:true；有效→lastRun；无 raw→null 无标记；`normalizeReview` 映射 `ReviewModel.lastRunDegraded`；`Review.tsx`：`上次复核` 仍 `—`；findings=0 以 `上次复核结果读取失败，暂时无法显示。` 替换空态句；findings>0 统计下 `role=status` 提示；G0-12 六例（`[]`/`"x"`/空串/`{}`/坏 JSON/有效/无 raw） |
| 3 | R64-M1/R65-M3：feed raw 边界不成立（`normalizeSessionFeedEvent` 输出 `{kind,data}`、平台 raw `{type,data}`；映射混用 `raw.name`/`raw.data`；notice 需 source；`noticeEvent(raw)` 丢 sessionId/turn；`isReviewNotice` 在 rows 与单属主矛盾） | 实锤（`tool-events.ts:407-422`、`model.ts:124-141`、`service.ts:299-306`、`rows/review.ts:176-218`） | **`feed(sessionId, ev: {kind,data})`**：domain 全读 `ev.data`；`TurnFeedRaw {kind,data}`；`notice` 检测在 domain：`source=data.message?.source ?? data.source`、`id=data.message?.id ?? data.id`，命中→`turn=peek(sessionId)?.turn ?? 0` 调 `noticeEvent(sessionId,{kind,message:{id,source},turn})` 并 return；rows 只传 `{kind,data}`，不判断/不 claim/不传 turn；映射写 `data.name`/`data.id`/`data.arguments`/`data.turn`/`data.reason`；assistant source=`data.message.source`；证据 `tool-result data=整条 data`；G0-13 深等/claim 断言；noticeEvent 签名写入 |
| 4 | R64-M4/R65-M6：`readGovernanceRoute` 严格化（非空字符串否则抛）删除旧默认回落，破坏 off legacy（空配置曾回落默认模型）与 fresh 默认路由 | 实锤（`curator-model.ts:19-22`、`config-schema.ts:127-129`） | **保留旧回落**：缺失/空/非字符串→默认 `deepseek-official/deepseek-v4-pro`；**仅 `config.get` 读取抛错→route-unreadable**；`completeLegacy`/`merge-aux` 旧行为不变；G0-11（空配置 off/on legacy 默认、读错 route-unreadable） |
| 5 | R65-M5/R64 低：`runDeep` 迁 domain 但依赖 jobs（R01 domain 不含 jobs）；`attach` 需在 runtime try 内；`readers` 改为 domain；summary 取 `envelope.report` | 实锤（`rows/review.ts:26-28,100-115`、`verify-structure`） | **`domain/review/deep-run.ts` 20–30 纯编排，`runner`/`JobManager` 由 rows 注入（domain 0 jobs import）**；rows/review 增 runner 包装 5–8；**`readLastUsed`/`readRequestHeader` 移 `domain/review/tool-context.ts` 25–35**（结构入参；wire `{lastUsed,next}`→ModelRoute\|null；`EpochHeader.config`→ModelRoute\|null）；row-kit 仅 +5–8；**attach 放 `runtime.ts:62` 既有 try 内、provide 前**；commands 取 `envelope.report` 再 `curatorSummaryText`；G0-10 含 R01/edge 检查 |
| 6 | R65-M4/R64-M5/R66 低：rows 预算 1459–1521 风险；platform 3959–4019 风险；commands −22 不实/routes −4；COPY :101 busy vs refreshing、:91 count、:59 无草稿；空保存命名；非布尔诊断/tool 口径；坏 last JSON 等 | 实锤/复算 | **rows 重新闭合**：readers 移 domain → row-kit +5–8；rows/review 138–170；其他 35–57（runtime 13–15、curator 0–5、wiring 12–18、row-kit 5–8、merge 0–3、deep-run 包装 5–8）；**rows = 1265+138–170+35–57 = 1438–1492**；目标 ≤1495/硬 1500；>1495 停下 DCR；**增量预测/基线实测，Slice 1 首提交 AST+R01 回写**；**platform 毛增 77–113；扣 commands −5..+8 与 routes −4..0 → +68–116→3959–4007；目标 ≤3985/硬 4000；>4000 先执行已批准减面（merge-aux 展示移 shared −5–8 + view-degrade 压头/import −2–4）重跑；仍 >4000 停下 DCR**；shared 子账 32–50≤53；client 子账；**COPY :101 改 busy/refreshing、:91 加坏名单括号、:59 空名单恢复/关闭（与 panelOpen 无关）；空保存改名空名单恢复/关闭**；COPY :92 `{m}=合法模型数−3`；非布尔口径已明确；COPY v24 |

**结论**：第二十二轮 0 高；中项全部采纳；v24 重拉第二十三轮。

## 2. 取舍说明

- summary shared：`summaryOf` 保留旧机器串（lastSummary/旧值），`countsOfSummary` 解析，`curatorSummaryText` 本地化（过期/归档/待批/合并/失败）；跨层仅 shared；workbench 用 op/reason/route 查 10 条 key，不直出中文；ResultCard 仅 skip 显消息；390 单行换行。
- lastRunDegraded 内层唯一生产者；无效 lastRun 判据六例；Review.tsx 两种渲染；`上次复核` 仍 —；不入白名单降级。
- feed 全在 domain：raw `{kind,data}`、notice 读 `data.message?.source ?? data.source`、claim 在 domain 并带 sessionId/turn；rows 只传 raw；证据现网 role；深等。
- readGovernanceRoute 旧默认回落保留，仅读抛错 route-unreadable；off legacy/fresh 默认不破坏。
- runDeep 注入 runner；readers domain tool-context；row-kit 仅 5–8；rows 1438–1492≤1495；platform +68–116→≤4007，>4000 先减面再 DCR；引用诚实。
- COPY 同步 :59/:91/:92/:101 与空名单命名；非布尔/诊断口径明确；G0-11/12/15。

## 3. v24 变更摘要

1. shared curator-summary（summaryOf 旧串/countsOfSummary/curatorSummaryText 过期·归档·待批·合并·失败）；workbench op/reason/route 本地化；两行 CLI 仅 llm skipped；ResultCard 词表统一；G0-11。
2. lastRunDegraded 内层+service.view() 生产者+normalizeReview+Review.tsx 两种渲染；G0-12 六例。
3. feed 全 domain：`{kind,data}`、notice 检测/claim（sessionId/turn）在 domain；rows 只传 raw；G0-13。
4. readGovernanceRoute 旧默认回落；仅读抛错 route-unreadable；G0-11。
5. runDeep 注入 runner；readers domain tool-context；row-kit 5–8；attach runtime try 内；rows 1438–1492；platform +68–116→≤4007/减面预案；shared 32–50；G0-10 R01。
6. COPY v24（:59/:91/:92/:101、空名单恢复/关闭、lastRun 内层六例、单行 workbench、两行本地化、词表统一）。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；`summary` 旧串/本地化/8 语、lastRunDegraded 六例、feed raw/notice claim/深等、readGovernanceRoute 回落、runDeep runner 注入、readers 归一、rows/platform AST 与 >4000 减面、COPY 同步均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v24。
- v24 待第二十三轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-22/R64-protocol.md`、`R65-architecture.md`、`R66-product.md`；本文件 `REVIEW-ROUND-22.md`。
- v23 冻结 `MODEL-WHITELIST-DESIGN.v23.md`（`17e4dbd6…`）；v24 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v24.md`）；`COPY-DECK.md` v24。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
