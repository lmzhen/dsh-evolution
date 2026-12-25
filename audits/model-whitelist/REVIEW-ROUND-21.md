# 模型白名单设计 v22 · 第二十一轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v22.md` sha256 `f4fb4a9fe416e5efb6fc6600a2235286686b047b4cff4d26ba13d91149c9ec11`；`COPY-DECK.md` sha256 `ed62c4e470462f18b7793f0989b55f0e36baef8ec0e35f1c4cb5908c3293e3a5`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-21/R61-protocol.md`（**changes-required**，0 高/2 中/5 低）、`R62-architecture.md`（**changes-required**，0 高/2 中/7 低）、`R63-product.md`（**pass-with-nits**，0 高/0 中/14 低）。产品连续第五轮通过；协议/架构 0 高，中项：`summaryOf` 跨层 R01、坏 `review.last` 无生产者、rows/review 140–155 无行级构造（实际可能 160–185→顶破 1500）。
- 结论：v23 全部修复后重拉第二十二轮。

## 1. 中阻塞与 v23 裁决

| # | 发现（来源） | 回查/判断 | v23 修复 |
|---|---|---|---|
| 1 | R61-M1/R62-M1/R63-L1：`summaryOf` 在 domain `run.ts`，platform commands 不能 import domain（R01）；第二行会是 `run: stale:...` 机器串/或需双写；`summaryOf` 私有无合法来源；两行仅对 `llm.status==='skipped'` 而非顶层 skipped 未写死 | 实锤（`verify-structure.mjs:79`、`domain/curator/run.ts:139`、`commands.ts:306,310`、`plainCuratorSummary`） | **新增 `shared/curator-summary.ts`（8–12）**：`summaryOf(report)` 五项计数 + `curatorSummaryText(report)` 本地化句 `待处理 {stale} 个、归档 {archived} 个、暂停 {pending} 个、已合并 {consolidated} 个、失败 {failed} 个`；**domain/client/platform 共用**（commands 只 import shared，不 import domain）；domain `run.ts` 移除 summaryOf/不双实现；`plainCuratorSummary` 复用同一计数；**两行仅当 `report.llm?.status==='skipped'`**（非顶层 paused/interval skipped）：第 1 行 skip message，第 2 行 `不靠模型的规则已照常运行（{curatorSummaryText(report)}）。`；`curator report`/`curator run`/上次结果同源；`formatResult` 仅非 skip JSON；G0-11 断言计数/本地化句/两行逐字/非 skip 不回归 |
| 2 | R62-M2：`lastRunDegraded` 无生产者且 G0-12 写“坏 JSON→lastRun:null 非降级”；service 仅 +4–6；坏 JSON 仍假空态 | 实锤（`service.ts:160-168,592-593`） | **`review.view()` 生产者**：raw 非空且 `parseJsonObject(raw)===null`→`lastRun:null,lastRunDegraded:true`；有效→lastRun；无 raw→null 无标记；`domain/review/service.ts` **+8–12**；G0-12 断言 lastRunDegraded 与局部句 `上次复核结果读取失败，暂时无法显示。`（不入白名单 degraded）；COPY 同步 |
| 3 | R61-M2：rows/review 140–155 仅算术非行级构造；runDeep+inject 迁出后约 193 行，需 imports/setup/deliver/inject 回调/映射+claim 60–80/TTL+view≈160–185→rows 1471–1521，可能破 1500；建议 raw 映射+claim+feed 下沉 domain | 实锤/推演 | **domain `turn-pipeline.feed(sessionId, raw, {isNotice})`** 承接 raw→事件映射、notice claim、证据构造、累加；rows 只传 raw+isNotice 布尔、不映射/不造证据/不 claim；**rows listener 15–25 行**；rows/review **115–135**（setup/provide 47、deliver 18–22、inject 回调 8–12、TTL/view 9–14、imports/helpers 10–15）；rows 其他 46–71；**rows 1426–1471**；目标 **≤1490**/硬 1500；>1490 停下 DCR/减面（无未验证兜底）；**增量是预测、基线是实测；Slice 1 首提交即实跑 G0-10+R01 回写**；`TurnFeedRaw` domain 结构接口；`observe` 供单测；G0-13 深等 |
| 4 | R62 低：`readRequestHeader` 漏 `.config.provider/model`；旧 `TurnAccumulatorStore` 双 TTL/`Date.now()` 未删；shared 子账可能越 53；rows >1495 减面不可执行；`readGovernanceRoute` 非空/字符串未定义；notice 过滤两处；G0-14 TOCTOU 缺；R63 低：非布尔诊断/tool 仍 invalid（声称同口径过头）；冲突计数坏名单括号；COPY:101/59；坏 last JSON；等 | 实锤/建议 | `readLastUsed` 取 wire `{lastUsed,next}.lastUsed` 归一 ModelRoute\|null；`readRequestHeader` 取 `EpochHeader.config.provider/model`；rows readers 归一后再进 domain；**删除 `turn-accumulator-store.ts`，单一 TTL/cap 归 pipeline，旧测试迁移**；shared 子账 model-whitelist 10–14 + curator-summary 8–12 + contract 10–18 + V1 2–4 = **30–48 ≤53**；rows >1490 **停下 DCR/减面**（无未验证承诺）；`readGovernanceRoute` 非空字符串(trim)否则抛→route-unreadable；notice 单属主=domain `feed`（rows 只传 isNotice 布尔）；G0-13/14 加 deliver true→false discard/TOCTOU；**非布尔 Section/Page=`模式配置异常`；诊断/tool 仍 `config-invalid`/配置无效（不再声称同一口径；detail 可带 modeOn）**；冲突/计数行加 `（含 m 个无效配置）`；refreshing 与 busy；空规则；COPY v23 |

**结论**：第二十一轮 0 高；中项全部采纳；R63 产品通过；v23 重拉第二十二轮。

## 2. 取舍说明

- summary：shared 共用计数+本地化文本；domain/client/commands 同源；两行只在 llm.status skipped；非 skip 不回归；G0-11。
- lastRunDegraded：service.view() 唯一生产者；raw 非空且 parse 失败；局部文案；不入白名单降级；G0-12。
- rows：raw 映射/claim/证据/累加全进 domain `feed`；rows 只传 raw+isNotice；rows/review 115–135，总 1426–1471，目标 ≤1490/硬 1500；增量预测、基线实测、首提交 AST 回写。
- 旧 TurnAccumulatorStore 删除/测试迁移；单一 TTL；readers 归一 ModelRoute|null；notice 单属主；route-unreadable 非空校验。
- 非布尔文案仅 Section/Page 区分，诊断/tool 仍 config-invalid（诚实不夸大）；计数括号/refreshing/COPY 同步。

## 3. v23 变更摘要

1. `shared/curator-summary.ts`（summaryOf+curatorSummaryText）；commands import shared；两行仅 llm.status skipped；G0-11；COPY 两行本地化。
2. `review.view()` lastRunDegraded 生产者；G0-12；COPY 局部句。
3. domain `feed` 映射/claim/证据/累加；rows 只传 raw+isNotice；rows/review 115–135；rows 1426–1471；目标≤1490/硬1500；增量预测；G0-10。
4. readers 归一；旧 TurnAccumulatorStore 删除/测试迁移；shared 子账 30–48；readGovernanceRoute 非空抛；notice 单属主；G0-13/14。
5. 非布尔诊断/tool 口径不再称统一；冲突计数括号；COPY:101 busy/refreshing、:59 空规则、:91/92 计数；COPY v23。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` + R01；feed 映射/证据深等/claim、summary shared/两行、lastRunDegraded 生产者、rows AST、TurnAccumulatorStore 删除、readers 归一、readGovernanceRoute 抛错、TOCTOU discard 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v23。
- v23 待第二十二轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-21/R61-protocol.md`、`R62-architecture.md`、`R63-product.md`；本文件 `REVIEW-ROUND-21.md`。
- v22 冻结 `MODEL-WHITELIST-DESIGN.v22.md`（`f4fb4a9f…`）；v23 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v23.md`）；`COPY-DECK.md` v23。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
