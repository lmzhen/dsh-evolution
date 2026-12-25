# R74 · 架构 / 长期最优 / 反屎山独立评审（v26）

## 0. 基线与方式

- 待审 `MODEL-WHITELIST-DESIGN.v26.md`：实测 sha256 `722007851c8afe074e9bc3e202b8e2d2809c0e68a824dc33131b553f06ae7fe5`，与委托一致；`COPY-DECK.md` 实测 `2974483f1e6d29591a4e8b672651d609e99f4afb3493997100d4709a290e21cb`，一致。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 只读核对源码，落盘本文件；未改产品/设计/其它审计文件，未跑宿主/浏览器/安装。
- 基线实跑：`verify-budget --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` → rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598/600、fn.ge80 29/30、fn.applyRowMax 160/200、tests.maxSpec 922/1000、scripts 7404/8000，与 v26 §2 一致。预算按**非空行**计（rows 实测非空 1492 = 桶值；`rows/review.ts` 234 总行/227 非空；`routes.ts` 605 总行/590 非空；`domain/review/service.ts` 610 总行/573 非空）。
- 结论：**pass-with-nits**（0 高 / 0 中 / 8 低）。R71 的三项中阻塞（通知窗口归属、平台预算闭合、`llm` 同构类型）在 v26 已按源码核对成立；余下均为不阻塞的边界/口径/可观察性小项，其中 L1（`review.sweepDeadSessions` 无归属）建议 Slice 1 同版补一行。

## 1. Verdict

**`pass-with-nits`**（无高/中必须改项；仅有低严重度/可选优化）。

## 2. 高严重度

无。

## 3. 中严重度（阻塞）

无。

R71 M1/M2/M3 的独立复核结论：

- **M1 已闭合**：`claimed/discarded` 唯一 owner 为 `rows/review.ts:233` → `platform/review-inbox.ts:36-42` → `review.noticeEvent`；rc5 `inbox.claim` 对每条 claimed 消息发 `agent/inbox/claimed` 且带 `turn`（`inbox.ts:205`），`agent.inject` 只入 `next-step`（`agent.ts:185-188`），`preStep` 先 `inbox.claim(target, position.turn)`（`:290`）再追加 `user/message`（`:453`），故 inbox 的 claimed 是权威且早到；旧 `user-message` claim（`rows/review.ts:185-192`）删除后不丢事件。feed 只过滤、`notice-inject` 只发 `inserted`，两类通知按 kind 不重叠，`onClaimNotice` 删除后无第二调用点。G0-13 已把计数口径写死（inbox claimed/discarded 各 1、feed 0、inserted 0/1、ack(true/false) 恰一次）。
- **M2 已闭合**：逐文件子账可复算：35–45 + 17–20 + 15–25 + 5–8 + 3–6 + (−5..+8) + 2–4 + (−8..−12) = +64–104 → 3891+ = 3955–3995 ≤4000；且实测 `routes.ts` 移出 `feedbackViewOf`（`:336-347`，12 非空行）+ 移出 `curator.view` 组装（`:377-393`，17 非空行）后净减远不止 8–12（约 −25），上界实际更宽；`>3995 或 >4000` 的减面/停 DCR 规则与 G0-10/Slice 1 首提交 AST 实跑形成闭环。routes 无论按总行或非空行均 ≤600（最坏 605−? 实际移出后约 579 总行）；`domain/review/service.ts` 573+8–12=581–585≤600。见 L2 的口径小差。
- **M3 已闭合**：`shared/curator-summary.ts` 的 `CuratorLlmReport` 显式保留 `enabled` 与 `warnings`（现网 `report.ts:100`、`service.ts:386`、`run.ts:244`，既有断言 `tests/curator/curator-service.test.ts:455,467`），扩 `status:'skipped'` + `message/op/reason/route`；`report.llm`/`run().llm`/`CuratorViewData.llm` 共用一个类型，非 skip 的 `off/ran/unavailable` 形状不变（旧 artifact 缺新可选字段仍兼容）；`normalizeCurator`/`normalizeCuratorRun` 透传；`viewPayload()` 用 `base.reportRunId`（`''` 视同无报告）判 `reportDegraded`，合法报告缺 `llm` 不误报；dry-run 也写 artifact 并保留 `reportRunId`（`run.ts:161-186`），不会把正常 dry-run 误判为报告缺失。无“双轨类型”，只有 CLI 中文 `message` 与客户端 8 语 `t()` 的既有双表示，属既有模式。

## 4. 低严重度（不阻塞，建议同版处理）

- **L1 · 既有 `review.sweepDeadSessions` 调用在薄 listener 方案里没有归属**：现网 `rows/review.ts:180-181` 在 turn-start（agents.get 为函数时）调 `review.sweepDeadSessions(id => id===sessionId || agents.get(id)!==undefined)`；实现是 `DebtBookStore` 的 `#books` 有界清理（`service.ts:577`、`debt.ts:84-92`）。v26 的通篇 `sweep(now)` 指 `TurnPipeline` 的 turn 态 TTL（`:89`），`TurnAccumulatorStore` 删除后未写谁继续清 `#books`；新 listener 明确只做 `audited→feed→turn-end→deliver`。结果：长驻宿主每个曾收到 inject notice 的会话在 `#books` 留一条，属静默的内存回归（非白名单正确性问题，无现有测试覆盖）。最小修正：在 `deliverCompletedTurn` 的 turn-start 或 rows 的 TTL 回调里保留 1–2 行 `review.sweepDeadSessions(...)`（deps 注入 isAlive），或写死在 `auto-delivery` 的 turn-start 分支并在 G0-13 加一条“死会话 book 被清”断言。
- **L2 · `platform/model-policy.ts` 行数两处不一致、上界余量不实**：`:100` 写 35–50，`:224/:225` 写 35–45 并按 45 得 3995（“余 5”）。若按 50，上界为 4000（仍 ≤4000 硬门，但 `≤3995` 目标与“余 5”不成立）。另 `routes` 只记 −8..−12 明显保守于实际（约 −25），`curator-model`/`merge-aux` 的 +15–25/+5–8 也未给构成。请统一为 35–50 并重列区间（按实际 routes 净减，上界约 3980–3990）；G0-10 以实跑为准的硬门不变。
- **L3 · `shared/model-whitelist.ts` 的导出/行数仍有两版**：`:62` 只说 `ModelRoute {provider,model}` ~8–12 行，`:224` 说同时唯一定义 `ModelRoute/UNKNOWN/ReviewModel` ~8–12；`:91` 又写 `context.ts` 导出 `UNKNOWN`（应为 re-export 同一值并做身份断言）。请合并为一份导出清单（`ModelRoute`、`UNKNOWN` 值、`ReviewModel = ModelRoute | typeof UNKNOWN`），并确认 shared 侧 `UNKNOWN` 是值而非仅类型（G0-4 同实例断言需要）。
- **L4 · `CuratorLlmReport.op` 的 `'condense'` 载体未写死**：`:137` 只把 `report.llm`/`run().llm`/`CuratorViewData.llm` 绑定到该类型，两行 CLI 也只针对 `curator report`/`curator run`；condense 跳过结果（`:117` 的 `skipped/MODEL_WHITELIST`）未写是否携带 `llm`。若携带则 `op:'condense'` 有消费方（诊断/展示）；若不携带则 union 里该值无载体。请写明 condense skip 返回的字段形状（至少 `skipped`+`message`）及 CLI `/evolution condense` 的输出路径（当前 `formatResult` 取 `message` 即可），避免留下无消费者的字段或第二套文案出口。
- **L5 · rows `available()` 的 `streamOf` 口径措辞有歧义**：`:107/:110` 一处说“rows 包装每次调用都 `ctx.get('llm')!==undefined`”，一处说 `available=llm!==undefined && streamOf(llm)!==undefined`。若 rows 只判 `!==undefined`，非流式 `llm` 会通过 `available()` 进入 gate，产生 `MODEL_WHITELIST` skip 而非旧行为 `NEEDS_LIVE_SESSION`（R71 L3 的原问题）。请写成 rows 的 `available()` 每次以当前 `ctx.get('llm')` 构造/委托 platform port 的 `available()`（含 `streamOf`），G0-11 的“非流式”断言同时覆盖 nominate 与 merge。
- **L6 · `onInserted()` 抛错与 `inject` 抛错未区分**：现网 `rows/review.ts:163` 对 `noticeEvent('inserted')` 是 `void ...catch(()=>{})`，注入成功后即使 inserted 折叠失败也 `ackDelivery(true)`（`service.ts:310-324`）。新 `notice-inject`“inserted true→onInserted()+ack(true)；false/throw→无事件+ack(false)”若把 `onInserted()` 的异常也当 throw，会在消息已入队时 ack(false)（completion one-shot 回滚/cadence 保留），下一允许边界可能重复投递同一 prompt。请写死：`inject` 返回 true 后 `ackDelivery(true)` 恰一次，`onInserted()` 为 fire-and-forget（或内部 catch），其失败不改变 ack 方向，也不制造第二个 inserted 事件。
- **L7 · `curator report` 的空 envelope 与两行分支**：`:137` 两行仅在 `report.llm?.status==='skipped'` 时输出；`svc.report()` 可返回 `null`（`service.ts:267-282`），新代码取 `envelope.report` 前须保留 `formatResult(null)` 的既有 `（无）` 行为；G0-11 补一条“无报告 `curator report` 不抛、不输出两行”。
- **L8 · condense 读取顺序的小行为变化与 G06 账本落点**：现网 `commands.ts:402-428` 先 `readDoc`（`SKILL_NOT_FOUND`）再读 `curatorReviewMaxTokens/TimeoutMs`；v26 `:117` 把 `fsSettings` 放 `skill.readDoc` 之前。配置读抛错+技能缺失同时发生时错误码由 `SKILL_NOT_FOUND` 变为配置失败（COPY:197“condense 技能不存在先 SKILL_NOT_FOUND”只对可读配置成立）。建议保持 readDoc 先于 settings（或明确 G0-11 断言该组合的优先级）。另 G06 259+6+95→261+6+95 与 `EXPECTED_REQUIREMENTS` 360→362 自洽（`verify-parity.mjs:152,537,540,640,661`；`gates.json:88-89` 现为 360/259/6/95），请把 `gates.json` 文案与计数更正列入显式 DCR 清单（当前只在 `:226` 概括为“G06 259→261/6/95”）。

## 5. 实锤 / 需验证

**实锤（本轮直接核对）**

- 两个 sha256 与委托一致；基线预算数字与 v26 §2 一致。
- 通知路径：`rows/review.ts:163`（旧 inserted）、`:185-192`（旧 user-message claim）、`:233`（inbox 接线）；`platform/review-inbox.ts:27,36-42`（claimed 带 turn、discarded 无 turn）；rc5 `inbox.ts:205`、`agent.ts:185-188,290,324,453`（claimed 在 turn-start 后、user/message 前，携带 position.turn）；`domain/review/model.ts:132-141`（noticeAfter 语义）；`tests/ops/rows.test.ts:374-413`（依赖 inbox discarded/claimed 的旧测试，v26 保留后仍成立）；其余 inject 旧测试（`rows.test.ts:118,276`）只断言注入次数、不依赖 user-message claim；`tests/rows/skill-authoring.test.ts:500,512` 是 edit-round 来源测试（另一 listener），与 review 通知窗口无关。
- `review.sweepDeadSessions` 仅 `rows/review.ts:181` 一处调用（`service.ts:577`、`debt.ts:84-92`）；v26 全文无此符号、无 `#books` 清理归属。
- 现网 `report.ts:100` 的 `llm` 含 `enabled/warnings`；`run.ts:244` 原样入 report；`service.ts:380-400` 构造 off/ran/unavailable；`run.ts:161-186` dry-run 也写 artifact 并保留 `reportRunId`；`tests/curator/curator-service.test.ts:455,467` 断言 warnings。
- `routes.ts` 实测 590 非空/605 总行；`feedbackViewOf` 12 非空行（336-347）；`curator.view` 组装 17 非空行（377-393）；`curator-model.ts` 50 非空、`merge-aux.ts` 48 非空、`review-aux.ts` 137 非空（`createReviewPorts` 98 行，fn.ge80 列表实测）、`commands.ts` 564 非空、`config-schema.ts` 227 非空。
- `rows/review.ts` 234 总行/227 非空；`TurnAccumulatorStore` 见 `turn-accumulator-store.ts:1-39`；`fn.ge80` 实测 29 项含 SettingsPage 80、ReviewPage 85、createReviewPorts 98、`rows/review.apply` 160（applyRowMax 160/200）、`rows/runtime.apply` 108。
- `readCuratorSettings` 各字段 clamp 不抛（`settings.ts:51-69,72-97`），只有 `config.get`（entries 故障）抛；condense 改读整组 settings 不会因无关坏值失败。
- 结构规则：`ALLOWED_EDGES` domain→shared、platform→shared、rows→platform+domain、client→shared 均允许（`verify-structure.mjs:74-83`），故 `viewPayload()` 上移 domain、`ModelRoute` 落 shared、`model-policy` 不 import domain 均可行；`SERVICE_NAMES`/`serviceOf` 与 `rows/curator-wiring` 双向接线可行（R71 已核，未变）。
- `z.any()` 存在于 schemastery（`lib/types/index.d.ts:41-42` “Accept any value without validation”），`.volatile()/.default()` 可链（`:156,166`）；`volatileForm` 对 `z.any().volatile()` 的登记仍属 G0-6 实测项。

**需验证（未在本轮实测）**

- G0-1..15 全部未真机/未故障注入；尤其 G0-6 `z.any()` 的 `volatileForm`/坏值不拒载/mutate 回读、G0-13 真机 inbox claimed 与 inserted 的实际顺序与计数、G0-10 AST 最终落点、G0-11 10 组 op×reason 与 curator 五路径、G0-12 readError+degraded 优先级与各局部降级、G0-7 的 viewStatus 四态与 reset/空草稿矩阵。
- 最终 rows/platform/shared/domain/client 行数与 fn.ge80/fn.max/applyRowMax：仅有增量预测；`rows/review` 107–135 中 inbox 接线、`readWhitelist`/auto-delivery deps、TTL timer 未逐项拆行，上界是否守住 1470 目标需 Slice 1 首提交 AST 回写（硬 1500 余量 43–93，风险低）。`platform` 上界按 L2 重算后以实跑为准。
- `shared` 余 53 仅容 30–48；8–14 的 contract 增量（`ReviewViewOk/Degraded`、`WhitelistView/Enable`、`feedbackDegraded`、`CuratorViewData.llm`、V1）需实跑，超 2712 需停下减面。
- 8 语 key 实计（约 110–140）、10 条本地化 skip 句与 COPY 逐字对齐、390 换行、`normalizeReview`/`normalizeCuratorRun` 对扩展后联合/`llm` 的编译与渲染。
- `review.model-whitelist-skip`/`model-whitelist.tool-denied`/`curator.model-whitelist-skip` 诊断在真机 `tools/pre-execute` 下的触发与 plain 映射。

## 6. 替代方案 / 推荐

1. **保留 v26 主干，不另起炉灶**：inbox=claimed/discarded 唯一 owner、feed 纯过滤、delivery=inserted 的按 kind 分属，比 v25 的“domain 单 claim”更贴合 rc5 权威 `turn` 且保住 `rows.test.ts:374-413` 的 discarded/claimed 行为；G0-13 的计数断言足以锁死“无重复、无遗漏”，无需再加 owner 抽象层。
2. **`viewPayload()` 上移 domain 优于在 platform 内拼装**：domain 已持有 `status/report/scan/suppressed` 与 `reportRunId` 语义，routes 变薄、`platform` 减少（实际净减大于所述 −8..−12），且 `CuratorLlmReport` 三处同源；不再需要 `view-degrade.ts` 里放 curator 逻辑，`view-degrade` 仍只做 `feedbackViewOf` 局部降级，边界清楚。
3. **通知/交付边界建议在规范里画一张 3×2 小表**（inserted/claimed/discarded × 旧 owner/新 owner/调用次数），并把 L6 的 ack 规则写成“仅 inject 结果与 onInserted 无关”，可消除实现时唯一容易写反的地方。
4. **预算上界按实际 routes 净减重算**（L2）：不必再找减面项；把 `model-policy` 定在 35–50 后按最坏重列，G0-10 硬门 4000/目标 3995 关系写清（如“减面后 ≤4000 即可发布，3995 为理想目标”），避免 3996–4000 区间与文字“余 5”冲突。
5. **`review.sweepDeadSessions` 保留在 rows 的 turn-start 薄分支**（1–2 行，deps 注入 `isAlive`）比塞进 domain pipeline 更合适：它依赖平台 `agents` 存活探测，而 v26 明确 domain 不 `get('agents')`；这符合“现有能力不因重构受损”。

## 7. 仍成立（独立核对后认可）

- **通知边界**：`rows/review.ts:233` 现有 inbox 接线保留，“不改语义”；`inserted` 由 `notice-inject` 在注入成功后调 `onInserted()`；feed notice 命中只跳过（不喂 observe/messages/chars、不记诊断、不调 noticeEvent）；`claimed/discarded` 各 1、`inserted` 0/1、feed 0 的 G0-13 口径与 rc5 事件顺序一致；旧 WP7 测试与 inject 测试兼容（后者只断言注入次数）。
- **domain 归属**：`TurnPipeline` 持有路由+累加器+notice 过滤，rows 只传 `{kind,data}`；`user-message→{kind:'user',raw:data}`、`assistant-message→raw=data.message`、tool-call/tool-result 证据 role 逐字现网；`turn-end` 的 `turn=data.turn??state.turn` 与无态合成；`TurnAccumulatorStore` 删除后单一 TTL。
- **`evaluateDelivery` 顺序**：audited 最先、off→legacy、非前台静默、readError→skip、disabled→`off-by-switch`（独立分支走原 `turnEnd`，不进 skip 名单、不全清）、inject→requires-aux、routeUnknown 粘性→model-unknown、on-invalid/empty/not-allowed；与表 3.8 各行自洽。auto-delivery 首行 `!audited→discard`、非 completed 在 `readWhitelist` 前直接 `turnEnd`、off 不预读 settings、completed 非前台/readError 静默分支成立。
- **写门**：root `tools/pre-execute` prepend+`ctx.effect` 注册、`RowContext` 补 `on?`、attach 在 `rows/runtime.ts:62` try 内且 `provide('evolution',host)` 前、失败 best-effort 诊断+throw → runtime apply-failed；`evaluateToolGate` 只拦 `memory` 与 `skill_manage` 写（`inspect/list/review` 放行，`feedback/pin/unpin/extract` 属写）、`model-policy` 仅采集+委托、不 import domain/rows；ALS 无上下文返回 `undefined`（非 UNKNOWN）、pinned/UNKNOWN 优先、off 忽略；与 `rows/memory.ts:196,221`、`skill-write-service.ts:51`、`review-aux.ts` 现网一致。
- **curator/condense**：`readGovernanceRoute` 唯一解析+默认；`createCuratorModelPort` 恒返回对象、`available()` 只看 llm（配合 L5 的 streamOf）、`complete(input,route)` 必填、`completeLegacy` 委托旧路由；`merge-aux` 先 `available()` 再 `readGovernanceRoute` 于既有 try 内；gate 判别联合（allowed legacy / allowed route / deny 四 reason + route）与真值表自洽；`#nominate` 先 `available()` 后 gate、deny 不调模型、`run().message` 被 skip 文案覆盖、`lastSummary` 保持机器串；`CondenseService` 与 curator 生命周期分离、`CondenseLike` 本地结构接口不 import domain、`write` 由 wiring 注入、`evolutionCondense` 唯一新服务键；`readCuratorSettings` 放行/抛错语义与现网一致（clamp 不抛）；auto tick 把预读与 `run()` 同包 try/catch 修掉现有 catch 外同步抛风险。
- **`CuratorLlmReport` 三处同构**：保留 `enabled/warnings`，`ran/unavailable/off` 字段不变，`skipped` 带 `code/message/op/reason/route`；`report.llm` 与 `run().llm` 同型；`viewPayload` 按 `reportRunId` 判 `reportDegraded`；`normalizeReview/Curator` 透传；`shared/curator-summary` 的 `summaryOf/countsOfSummary/curatorSummaryText` 保留旧机器串/未知串回退/first-run-deferred，不把 skip 当计数。
- **C2/V1 账**：99/44/tier 不动、V1 2 项、PARAM_CATALOG 101、E3 copy 46、PARAM_CARDS 10（8 C2 f+2 V1 v1）、`/evolution params` 101、settings-save 46/7 卡、verify-parity 360→362 与 G06 259→261/6/95 一致，属显式 DCR。
- **发布硬门**：同版本/tag 同时含 host+tools+UI、registry 新装 fresh profile（新版本号、不混装、不移动 0.78.0）、至少一次真实提供方强轮触发+弱轮跳过/写拒可判定、拿不到不发布除非用户明确豁免、8 语/390/暗色/读屏明示未验：符合用户“真机验收才算过”。

## 8. 未验证（本轮边界）

- 未跑宿主、浏览器、安装、测试、typecheck、build；未做 G0-1..15/故障注入；未核真实 rc5 负载与 `tools/pre-execute` 真实加载顺序；未核 `ctx.on` 在真实 rows 挂载（沿用现网 `attachReviewInboxEvents` 既有接线，非新风险）与 `ctx.effect` 返回 disposer 的实际行为。
- 未逐项复算 C2/V1 的 360/362、G06 259/261/6/95、E3 46、params 101、settings-save 46/7/27/11/7/1/4、fn.ge80 最终 29 与各新增文件实际行数；未对 `z.any()` 的 `volatileForm` 实跑。
- 未核 8 语 110–140 key 的逐条母语质量/390 布局；未核 `normalizeReview` 联合与 `normalizeCuratorRun.llm` 的编译/端到端渲染；未核 docs/发布记录。

## 9. 必须修清单

无高/中必须改项。建议同版处理（按优先级）：

1. **L1**：给 `review.sweepDeadSessions` 归位（rows turn-start 或 TTL 回调 1–2 行，deps 注入 isAlive；G0-13 加断言）或显式记录删除并获认可。
2. **L2**：统一 `model-policy` 35–50，按实际 routes 净减重列 platform 上界与“余量”；G0-10/Slice 1 AST 回写。
3. **L5/L6**：写死 rows `available()` 含 `streamOf`；写死 `onInserted()` 失败不影响 `inject` 的 ack(true) 方向与 inserted 计数。
4. **L3/L4/L7/L8**：统一 shared 导出清单；写明 condense skip 的返回字段/输出路径；`curator report` 空 envelope 保 `（无）`；condense 保持 `readDoc` 先于 settings；把 `gates.json` 261/6/95 列入 DCR。

—— 本轮无阻塞；以上低项修后可直接进入实现，不再因架构/预算/通知边界重开。仅设计，未实现、未发布。
