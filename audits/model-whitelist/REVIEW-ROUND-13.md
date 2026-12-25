# 模型白名单设计 v14 · 第十三轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v14.md` sha256 `d92c415b77fa89674a1a4031f9888934f8547e884a5e1976411d3f030c065b94`；`COPY-DECK.md` sha256 `db0bd496ddd4599b42a06897d0eb3d3c44856e0099079baae85aa7469f6f9a5d`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-13/R37-protocol.md`（0 高/2 中/4 低）、`R38-architecture.md`（**2 高**/3 中）、`R39-product.md`（0 高/1 中/13 低）；均 **changes-required**。
- 结论：产品仅剩 inactive 态 1 中；协议 2 中（探针不可达、平台账）；架构 2 高（`isReviewActive` 探针在真实调用点丢失；turn-pipeline 放 domain 无合法端口）+ 3 中（平台预算、condense 归属、函数拆分）。v15 全部修复后重拉第十四轮。核心方向与绝大部分文案/状态机已获认可。

## 1. 高/中阻塞与 v15 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v15 修复 |
|---|---|---|---|---|
| 1 | **高** | R38-H1/R37-M1：`WhitelistReader.isReviewActive?` 可选，真实调用点写 `readWhitelist(config)`/`readWhitelist(host.config)`（`ConfigPort` 无探针，TS 不报错）；`host.rows?.isActive` 不存在；loader.entries() 含 disabled 保留配置 → 写门/curator 仍按旧 on 生效 | 实锤（`row-kit.ts:28-37,114-121`、`config-editor`/`loader tree`、`rows/review.ts:116`） | **`WhitelistReader {get; isReviewActive(): boolean}` 必填**；**唯一工厂 `rows/row-kit.ts` `createWhitelistReader(ctx, config)`**：`get` 走 liveConfigPort，`isReviewActive: () => safeGet(ctx,'evolutionReview') !== undefined`（惰性；rc5 无 rows 注册表，不用不存在的 API）；**auto/aux、rows/runtime 写门、rows/curator gate、rows/review 一律传该 reader**；inactive→off（即使 entries 保留配置）；G0-9 三探针×写门/curator/auto；删 `host.rows` |
| 2 | **高** | R38-H2：turn-pipeline 下沉 domain 无合法端口（listener 依赖 platform `normalizeSessionFeedEvent`/`createSessionAuditedProbe`/`attachToolEvents`；domain 零 platform import）；rows 1410–1446 不成立 | 实锤（`rows/review.ts:171-229,23,85-94,230-232`） | **domain 仅纯状态机**（`domain/review/turn-pipeline.ts` ~100–140，零 platform import：routeTracker/accumulator/reducer/auto-delivery 决策）；**rows/review 保留薄传输适配 listener（~55–65 行）** + view/queue 装配 ~120–140；不搬 listener 进 domain；rows ≈1395 + 其他 +34–73（runtime 9–12、curator 25–40、row-kit 12–18、merge 0–3）≈ **1429–1468**；目标 ≤1470/硬 1500；G0-10 |
| 3 | 中 | R38-M1/R37-M2：platform 分项和与上界不一致（+67..110→3958–4001/4018）；`view-safe` 30–45 vs +15–25；model-policy 35–50 vs +55–70；漏 config-schema；兜底非冻结 | 实锤/复算 | **reader 移 rows/row-kit（+12–18）**；platform：model-policy **35–50**（attach/映射/调 deps）+ view-safe **12–20**（总行数；feedback 12 迁入+report 包装）+ routes **−9** + curator-model **15–25** + merge-aux **5–8** + review-aux **3–6** + commands **−22**（薄壳 ≤8 非空）+ config-schema **2–4** = **+42–83 → 3933–3974 ≤4000**（余 26）；rows ≈1395+34–73=**1429–1468**；超 platform 4000 冻结兜底：先 view-safe 并入 review-aux/再减包装，仍超停下 DCR；rows >1470 迁 runDeep 14/停下；G0-10 必须真 TS AST；`review.ts` 非 maxFile |
| 4 | 中 | R38-M2：把 `/evolution condense` 塞进 `CuratorService` 混淆技能写与 curator 生命周期；“commands 薄壳不建端口”却又传 `write`；rows/curator 无两服务/端口装配 | 实锤/建议 | **独立 `CondenseService`（`domain/condense/service.ts` ~80–120）+ 共享 gate 工厂（`domain/model-whitelist/gate.ts` ~30–50）**；`CondenseService` deps `{model,gate,skill,write,settings}`，write port 由 `rows/curator` 装配时注入；commands 薄壳 `serviceOf('evolutionCondense').condense({name,dryRun,signal})`，**不建端口/不传 write**；`rows/curator` 同 row 提供 `evolutionCurator`+`evolutionCondense`（不新增 row/card/route/error code；唯一新增服务键，显式记账）；`CuratorService` 只留 nominate/run/report；文件/预算/G0-11/Slice 同步 |
| 5 | 中 | R38-M3：createReviewPorts 98→≤100 仅 2 行、fn.ge80 29/30 仅 1 槽；SettingsPage/ReviewPage “优先抽”非确定拆分；缺 TS 时 CANNOT-DECIDE | 实锤/需验证 | **确定拆分点**：SettingsPage 抽 `SettingsLayout`（本体 ≤90）；ReviewPage 抽 `ReviewPageBody`+`ReviewStatusLine`（超 100 即拆）；createReviewPorts 抽 `resolveReviewSelection` 到 `platform/review-aux.ts`（函数 ≤100，文件 137 非空只计函数）；`deliverCompletedTurn` 拆 `precheck`/`apply` 各 <80；`safeReviewView`<25；fn.ge80 29/30 不新增；G0-10 必须可用 TS AST（scanner CANNOT-DECIDE 不算通过） |
| 6 | 中 | R39-M1：review 行未激活时 `review.view` 抛 `SERVICE_UNAVAILABLE`，按 v14 会显示固定错误并冻结既有 8 字段/重试永失败，与“随模块关闭”冲突 | 实锤（`params.ts:62,118`、`SettingsPage`、`routes.ts:376`、`rows/review.ts:116`、`op-kit.ts:79-82`） | 新增 **`viewStatus='inactive'`**：`q.review` 失败且 `SERVICE_UNAVAILABLE`/review 服务未提供 → 不渲染 Section/Note、不显示错误句、**不冻结/不禁用既有 8 字段**、ReviewPage 既有不可用态；仅 active 但 view/payload 失败→degraded，查询层失败→error；G0-7/G0-9 对照 row-inactive vs active-but-error |
| 7 | 低（随修） | R37/R39/R34 低：`parseJsonObject` 自捕获（不可注入抛错）；`reportRunId===''`；rows 三套阈值/1465–1487、≤1490 残留；viewStatus loading vs error 首载失败；`{savedNames}` 全量/截断；普通坏名单 savedCount 无效项；跨 provider 重名；Section/ReviewPage enabled=false 两套；COPY readError 面板缺重试旁注；`卸载 dirty/busy 阻止` vs 离页丢草稿；modeOn null 空名单仅关失败句；`完成标准`生造词；`配置服务`生造词；G0-11 profile/timer；config-invalid auto 不可达措辞 | 实锤/建议 | G0-12 改“坏 JSON→lastRun:null 非降级”，safeReviewView 注入 states/home.read/analyze/settings/feedback/report；`reportRunId===''` 视无报告；rows 全文统一 **1429–1468、目标 ≤1470/硬 1500**、G0-10 rows≤1470；viewStatus loading=首载中/refreshing，error=非 refreshing 且首载失败/refreshFailure；`{savedNames}` 只读前3+还有m、`{savedNamesFull}` 动作提示全量（重名 provider/model 消歧）、连接符按语言目录、普通坏名单 `已保存 N 个（含 m 个无效配置）`；`reviewHeadline` 共用优先级，Section/ReviewPage 文案按 COPY 各行（不称逐字同一句）；COPY readError 面板加重试旁注；页内折叠/切换受守卫、离页/刷新丢草稿（卸载阻止仅指页内）；modeOn null 空名单仅关失败 `关闭白名单模式失败，请重试。`；`完成时的最少工具调用`；`配置服务`→`配置`；G0-11 profile 配置路径+真实 `setInterval` 驱动（启用 llmReview、短 interval、绕过 first-run；不直调 service.run；tick try/catch）；`whitelistFailureReason` config-invalid 回退仅纯函数默认，auto/aux 不可达（settingsError=true）；COPY v15 |

**结论**：第十三轮 2 高 + 全部中项采纳；v15 修；无驳回。

## 2. 取舍说明

- 探针：`createWhitelistReader` 唯一工厂，必填 `isReviewActive`（惰性 `safeGet(ctx,'evolutionReview')`），四处统一；inactive→off 且 UI inactive 不误报/不冻结。
- turn pipeline：domain 纯状态机，rows 保留薄 listener（避免 domain→platform）；rows 目标 ≤1470/硬 1500；实跑 AST。
- 预算：reader 归 rows/row-kit；platform 净 +42–83→≤3974，余 26；冻结兜底；G0-10 必须真 AST。
- condense：独立 CondenseService + 共享 gate 工厂；同 row 提供 `evolutionCondense`；commands 不建端口不传 write；write 由 rows/curator 注入。
- 函数：确定拆分点（SettingsLayout/ReviewPageBody/ReviewStatusLine/resolveReviewSelection/precheck/apply）；fn.ge80 不新增。
- 产品：inactive 态；其余文案/状态/拆参/报告逻辑已获认可。
- 低项随同：`{savedNamesFull}`、reportRunId ''、parseJson 坏 JSON、viewStatus 首载/错误、G0-11 timer/profile、生造词修正。

## 3. v15 变更摘要

1. `WhitelistReader.isReviewActive()` 必填 + `createWhitelistReader(ctx,config)`；四调用点统一；inactive→off；G0-9 三探针；删 host.rows。
2. domain 纯 turn-pipeline + rows 薄 listener；rows ≈1429–1468/≤1470；platform +42–83→3933–3974；G0-10 真 AST。
3. 独立 `CondenseService` + `domain/model-whitelist/gate.ts`；`evolutionCondense` 同 row 服务键；commands 不传 write；CuratorService 仅 nominate/run/report。
4. 函数确定拆分点；fn.ge80 29/30；review active/UI inactive；viewStatus 首载/刷新/错误；G0-7/9/11/12。
5. 低项：reportRunId ''、parseJson 坏 JSON、rows 阈值统一、`{savedNamesFull}`、坏名单计数、重名消歧、Section/Page 文案归属、readError 面板旁注、离页边界、modeOn null 空名单失败句、完成时的最少工具调用、配置服务→配置、G0-11 timer/profile、config-invalid 措辞、COPY v15。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；inactive/active-but-error、isReviewActive 四调用点、turn-pipeline 行数、rows/platform AST（需可用 TS）、CondenseService 双服务、createReviewPorts 拆分、视图拆分、`parseJson` 坏 JSON、reportRunId ''、`{savedNamesFull}`/8 语、viewStatus 首载/重试、modeOn null 空名单、G0-11 真实 timer/profile 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v15。
- v15 待第十四轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-13/R37-protocol.md`、`R38-architecture.md`、`R39-product.md`；本文件 `REVIEW-ROUND-13.md`。
- v14 冻结 `MODEL-WHITELIST-DESIGN.v14.md`（`d92c415b…`）；v15 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v15.md`）；`COPY-DECK.md` v15。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
