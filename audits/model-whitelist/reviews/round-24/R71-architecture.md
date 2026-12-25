# R71 · 架构 / 长期最优 / 反屎山独立评审（v25）

## 0. 基线与方式

- 待审 `MODEL-WHITELIST-DESIGN.v25.md`：实测 sha256 `b35f3663b4243c19f1e6b650b0a46d530e141f5529eba498c33c5d94e19f46ae`，与委托一致；`COPY-DECK.md` 实测 `4004393ff6824ccc4f0cfbe031352696f97956ed5a36bd1c326ea8d6bfa94be6`，一致。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；平台 rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`；两处 `packages/evolution/src` 逐文件 SHA256 比对 **0 差异**（引用行号通用）。
- 只读核对源码并落盘本文件；未改产品/设计/其它审计文件，未跑宿主/浏览器/安装。
- 基线实跑：`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`。rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598/600（`vault/vault.ts`）、fn.ge80 29/30、scripts 7404/8000、tests.maxSpec 922/1000、AST 扫描器生效。与 v25 §2 基线一致。
- 结论：**changes-required**（0 高 / 3 中 / 4 低）。主干方向成立，但“claim 单属主/恰一次”与现有 inbox 通知路径未合流、平台减面算术未闭合、`llm` 同构类型有吞掉既有 `warnings/enabled` 的回归缺口，均不能以“实现时注意”放行。

## 1. Verdict

**`changes-required`**（存在中阻塞，须修订升版后重拉全新评审）。

v25 的 domain 单一 `TurnPipeline`、`shared/curator-summary` + `first-run-deferred`/未知串回退、`shared/model-whitelist`、runner 注入、`rows/curator-wiring` 同时接 platform/domain、显式 C2+V1 DCR 等主干选择成立；`onClaimNotice` 只由 domain `feed` 调用也确已把“user-message 检测”收进 domain。但以下三项为规范级矛盾/未闭合，不是文案小疵。

## 2. 高严重度

无。

## 3. 中严重度（阻塞）

### M1 · “claim 单属主 / 恰一次”与现网 inbox 通知路径冲突：`rows/review.ts:233` 仍会直接 `noticeEvent('claimed'/'discarded')`，同一通知会被 claim 两次

- v25:89 写“`onClaimNotice` 只由 `feed` 在 notice 命中时调用（claim 单属主）”“rows 不检测/不 claim/不调 `onClaimNotice`”；v25:78 写“notice 单属主（domain feed）”“rows 不检测/不 claim”；v25:231 G0-13 写“claim/inserted/ack(true/false) 恰一次”，并要求 `onClaimNotice(sessionId,notice)` 计数。全文没有提 `attachReviewInboxEvents`/`agent/inbox/claimed|discarded` 如何处理（grep v25 无 `inbox`）。
- 现网有两路真正的 claim：① `rows/review.ts:185-192` 从 `user/message` 的 `data.source/data.id` 识别 review notice 并 `review.noticeEvent(sessionId,{kind:'claimed',message,turn:acc.turn})`；② `rows/review.ts:233` 调 `attachReviewInboxEvents`，`platform/review-inbox.ts:36-42` 把平台 `agent/inbox/claimed` 直接转成 `review.noticeEvent(...,{kind:'claimed',...})`，`discarded` 同理；`tests/ops/rows.test.ts:374-413` 明确断言 inbox discarded 释放窗口、inbox claimed 的 turn 结算窗口（不能简单删掉）。rc5 实际顺序：`agent.ts:324` 先 `turn/start`，`inbox.claim()` 在 `core/agent-loop/src/inbox.ts:205` 发 `agent/inbox/claimed`（带 turn），随后 `agent.ts:453` 追加 `user/message`；所以一条真实 notice 会先由 inbox 路径 claim 一次、再由 feed 路径 claim 一次（同 `messageId`/同 `turn`，`noticeAfter` 幂等但调用是两次）。
- 后果：G0-13 若按字面统计 `noticeEvent('claimed')`/“恰一次”，现有实现必为 2 次；若为过 G0-13 而删掉 inbox 的 `claimed`，则丢掉平台先到 turn 的权威值，且 `discarded`（用户清队列、未 claim 的通知）仍只能走 inbox，形成“半删半留”的第二条轨；若保留 `attachReviewInboxEvents` 原样，则“rows 不 claim / 单属主”在源码上为假，v25:89 的 rows/review 138–170 行预算也把这条订阅的接线当成了“imports/helpers”而未点名。这不是可留待实现的细节：它决定 `service.noticeEvent` 的调用次数、inbox `claimed` 的 turn 是否覆盖 feed 的 `peek().turn`、以及 G0-13 的通过条件。
- 最小修正（二选一，写死）：
  - (a) **合并到单属主**：`rows/review` 只把 inbox `claimed/discarded` 作为输入事件转发给 `TurnPipeline`（或 domain 的通知窗口所有者），由同一 owner 串行决定 claim 的 turn 来源（inbox 的权威 turn 优先、feed 仅作去重兜底），`noticeEvent` 只在 owner 内调一次；G0-13 明确定义“恰一次”的观测点（`noticeEvent` 调用次数或 `DebtBook` 状态转移）与两路到达顺序。
  - (b) **明确双源且幂等**：保留 inbox 为平台权威 `claimed/discarded`，feed 只负责“识别 notice→不喂 messages/chars”，不再 claim；`onClaimNotice` 改由 inbox 回调调用或删除；同时补 `turn-end` 前 inbox 未到达/缺失时的兜底规则与 G0-13 计数。无论哪种，v25:78/89 的“单属主/rows 不 claim/恰一次”必须与保留的 `attachReviewInboxEvents` 一致，并写入 rows/review 的预算与 imports。

### M2 · 平台预算减面算术未闭合：删除 `view-degrade.ts` 同时把 8–10 行内联回同一个 platform 桶，净降只有 7–10 行，最坏仍 4000，目标 ≤3995 不保证

- v25:225 写：平台净增 +68–116 → **3959–4007**；>3995 触发“把 `feedbackViewOf` 的 try/catch 内联回 `routes.ts`、删 `view-degrade.ts`（**platform −17..20**；routes +8–10 仍 ≤600，shared 不动）……仍 >4000 停下 DCR”。v25:224 的 routes 基线是 590 非空（605 总行），并写 routes 净 −4..0（基线含 `feedbackViewOf` 12 行、移入 view-degrade 17–20 行；`platform/routes.ts:336-347` 实测 12 行）。
- 但 `routes.ts` 本身就在 `platform` 桶（verify-budget 的 `src.platform`；`routes.ts:336-347` 移出、再内联回来）。删 `view-degrade` 的 −17..20 与被内联回 `routes.ts` 的 +8..10 必须**相加**：净变化是 **−7..−10**，不是 −17..−20。按文内自己的上界 4007：4007−17+10 = **4000**，4007−20+8 = **3995**；即触发减面后落点 **3995–4000**，目标 ≤3995 只有最有利端点才成立，而“仍 >4000 停下 DCR”在 3996–4000 不会触发，留下“目标已破却无后续动作”的区间——这正是上一轮 M4 指出的闭合缺口。另 `platform/model-policy.ts` 在 v25:100 写 35–50、v25:224 写 35–45，`platform` 的 +68–116 又没有逐文件区间可复算（curator-model/merge-aux 的增量未列），当前上界本身不可核对。
- 最小修正：把减面净额改为 **−7..−10**，重算后区间 **3949–4000**（最坏 4000），并明确二选一硬规则：(i) 目标改为“减面后 ≤4000 硬门、>4000 停 DCR/继续减面（列出下一处可删项）”，同时把 3995 仅作理想目标；或 (ii) 补足第二个不跨 shared 的减面项（例如在内联时压缩 routes 其他行、合并 `curator.view` 分支，确保最坏 ≤3995），并把 `platform` 逐文件增量（model-policy、view-degrade、curator-model、merge-aux、commands、routes、review-aux、config-schema）列成可加总区间。G0-10 按该硬门断言；Slice 1 首提交 AST 实跑回写。

### M3 · `report.llm` / `run().llm` / `CuratorViewData.llm` 的“同构 {status,code?,message?,op?,reason?,route?}”漏掉现网 `enabled`/`warnings`，与“非 skip 不回归”和既有断言冲突

- v25:137 定义“`report.llm` 与 `run().llm` **同构** `{status,code?,message?,op?,reason?,route?:string('provider/model')}`”；v25:116 又说 skip 时构造 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}`；v25:224 把 `CuratorViewData.llm{status,code?,message?,op?,reason?,route?}` 写进 shared/contract；COPY:197-198 也写“同构含 op/reason/route”。但现网：
  - `domain/curator/report.ts:100`：`llm?: { enabled: boolean; status: 'off'|'ran'|'unavailable'; code?: string; warnings?: string[] }`，`llm.warnings` 会写入持久化的 `curator.report` artifact（`run.ts:244`、`service.ts:386`）；
  - `service.ts:412` 的 run finish 也记录 `llm: llm.status`；既有测试 `tests/curator/curator-service.test.ts:455,467` 显式断言 `ran.llm?.warnings` 含 fresh-skill / not valid JSON 警告（:450 `status='ran'`、:418-421 `status/code='unavailable'`）。
- 若按 v25:137/224 的字段列表字面实现（把 `llm` 收窄为那 6 个键），`enabled`/`warnings` 会从 `run().llm`、`report.llm`、`curator.view.llm` 丢失：既有 `warnings` 断言失败，持久化 artifact 不再保留 ran-with-warnings 信息，违反“非 skip 不回归/旧值不回归”；若只在 `CuratorViewData.llm` 收窄而 report 保留，则“同构”为假，类型与实现各写一套。另一个方向的风险是 `Curator.tsx`/`normalizeCuratorRun` 按“同构”直接消费 `llm` 时，`enabled`/`warnings` 的透传/保留无人负责。
- 最小修正：把“同构”写成**显式共享类型**，例如 `CuratorLlmReport = { enabled: boolean; status: 'off'|'ran'|'unavailable'|'skipped'; code?: string; warnings?: string[]; message?: string; op?: 'nominate'|'condense'; reason?: string; route?: string }`（`skipped` 时 `enabled:true`、`op/reason/route/message` 按需；`ran` 保留 `warnings`；`unavailable` 保留 `code/warnings`），`report.llm` 与 `run().llm` 都用它，`CuratorViewData.llm` 作为其只读子集/同构别名；`normalizeCurator`/`normalizeCuratorRun` 明确保留 `enabled`/`warnings`/`message`/`op`/`reason`/`route`；G0-11 新增“ran-with-warnings / unavailable 的 llm 字段不丢”断言，不只测 skipped。

## 4. 低严重度（不单独阻塞，建议同版修）

- **L1 · `shared/model-whitelist.ts` 两处范围/行数不一致**：v25:62 写“~8–12 行：`ModelRoute {provider,model}`”，v25:224 写“唯一定义 `ModelRoute`、`UNKNOWN`、`ReviewModel`，~10–14”。请统一导出清单与行数（`UNKNOWN` 是值还是符号、`ReviewModel` 是否 `ModelRoute|typeof UNKNOWN`、是否含运行时值时，shared 子账与 R01 断言才能各按一版实现）。
- **L2 · `platform/model-policy.ts` 行数 35–45（:224）vs 35–50（:100）**；与 M2 的逐文件账一起统一。
- **L3 · `available()` 的非流式语义仍靠推断**：v25:107 写“available() 只探测 llm（不读 config；rows 包装每次调用都 `ctx.get('llm')!==undefined`）”，v25:110 又要求“无 llm/非流式→aux 不可用旧行为（不尝试 complete）”。现网 `platform/curator-model.ts:17-18` 对非流式 `llm` 直接返回 `undefined`（`streamOf` 判定）；若 `available()` 只判 `llm!==undefined`，`merge-aux` 会对非流式对象返回 `{ok:false}` 而不是旧行为 `undefined`。请把 `available()` 写成 `streamOf(llm) !== undefined`（并注明与 rows 惰性重建的关系），或明确非流式的期望行为与测试。
- **L4 · condense 改挂 curator 行带来未列出的行为变化**：现网 `platform/commands.ts:402-428` 的 `/evolution condense` 只依赖 runtime 的 config/skills/write/llm，不依赖 `evolutionCurator`；v25:117 把 `CondenseService` 交给 `rows/curator` 提供，curator 行缺省/禁用时由“可用”变为 `SERVICE_UNAVAILABLE`。v25 只写了“缺行→SERVICE_UNAVAILABLE”，未列入用户确认边界或行为矩阵。请显式写“curator 行禁用时 condense 不可用”并获认可，或把 CondenseService 挂在 runtime 行提供的独立服务键上（保持“模型步骤门控”仍走同一 `gate`）。

## 5. 实锤 / 需验证

**实锤（本轮已直接核对源码/实测）**

- 两个 sha256 与委托一致；仓库与 rc5 的 evolution `src` 逐文件哈希 0 差异；`verify-budget --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 基线数字与 v25 §2 完全一致（含 maxFile 598、fn.ge80 29/30、tests.maxSpec 922）。
- rc5 `SessionFeedKind` 确为 `turn-start|user-message|assistant-message|tool-call|tool-result|turn-end`（`platform/tool-events.ts:406-422`）；`user/message` data 是 `UserMessage` 直带 `id/source`（`core/session/src/types.ts:310`），notice 现有检测 `rows/review.ts:187-189` 与 `domain/review/model.ts:124-129`；`assistant/message` 是 `{turn,step,message,stream,...}`（`types.ts:341-349`）。
- 现网 claim 双路：`rows/review.ts:185-192` + `rows/review.ts:233` + `platform/review-inbox.ts:36-42`；`tests/ops/rows.test.ts:374-413` 依赖 inbox claimed/discarded；rc5 `inbox.ts:205` 在 `turn/start` 后、`user/message` 前发 `agent/inbox/claimed`。
- `tools/pre-execute` 是 public waterfall（`core/tools/src/events.ts:18`），pipeline 先 waterfall 后 approval（`pipeline.ts:312-340`），deny 物化 `Error: <reason>`+info（`:328-338`）；`ToolExecution` 字段为 `exec.name`/`exec.arguments`/`exec.agent`（`contracts.ts:249-262,311-330`）；Cordis prepend 为 `unshift`（`vendor/cordis/src/events.ts:318-326`），auto-review 先例 `experimental/auto-review/src/index.ts:745-786`。
- 归属读取：`sessionProjections` 服务名与 `getProjections(session,keys)`→`values` 成立（rc5 `session/session-projection/src/index.ts:331,561-579`）；`modelSelection` wire 为 `{lastUsed,next}`（`core/agent/src/model-selection.ts:73-90`）；`Session.requestHeader()` 返回 `EpochHeader|undefined`（`core/session/src/session.ts:189`），`config.provider/model` 可归一到 `ModelRoute`。
- aux 写入确经平台的 `tools.execute({...,agent})`（`platform/review-aux.ts:107-139`），因此 `review.run` 内绑定的 ALS 能覆盖 aux 的 `skill_manage` 写；`ReviewService.run` 目前仅由 `aux-delivery.ts:36` 调用；`runWithEditRound` 在 `service.ts:565-568` 也紧包 `#executeAux`（新 ALS 与既有 edit-round ALS 并存可行、互相独立）。
- `ackDelivery(false)` 仅回滚 completion one-shot、cadence 债务保留（`service.ts:310-324`）；`turn-accumulator-store.ts:1-39` 的 TTL/cap 现状与 v25 迁移描述一致。
- `createCuratorModelPort` 现网在 `streamOf` 不可用时返回 `undefined`（`platform/curator-model.ts:14-22`）；`readGovernanceRoute` 旧默认是 `deepseek-official`/`deepseek-v4-pro`；`merge-aux.ts:19-31` 的 `model===undefined` 分支存在；`curator-model` 现为每次调用重建（`rows/curator.ts:38-43`）。
- `report.ts:100` 的 `llm` 含 `enabled/warnings`；`run.ts:244` 原样写入 report；`service.ts:386` 生成 `warnings`；`tests/curator/curator-service.test.ts:455,467` 断言 warnings。
- `commands.ts:402-428` 现网 condense 不依赖 curator 行；`curator report`（:310）走 `formatResult` JSON envelope、`curator run`（:306）走 `message`；`formatResult`（:142-148）行为与 v25 描述一致。
- `first-run-deferred` 在 `service.ts:344` 种子、`client/models/curator.ts:75,80` 本地化；`plainCuratorSummary` 现只解析 `run:` 不解析 `dry-run:`（:81-85），v25 的 `countsOfSummary` 覆盖两种是改进；`summaryOf` 现串在 `domain/curator/run.ts:139-141`；`lastSummary` 在 `run.ts:251` 写入。
- `shared` 不 import domain、`commands` 现仅 import shared、`domain` 不 import platform、`rows` 可 import platform+domain/jobs：`verify-structure.mjs:74-83` 的矩阵成立；`rows/curator-wiring` 同时 import 两侧可行；`SERVICE_NAMES`（`routes.ts:180`）与 `serviceOf`（`op-kit.ts:79-82`）与 v25 一致。
- R01 关键点：`domain/review/context.ts`、`tool-gate.ts`、`tool-context.ts`、`turn-pipeline.ts` 零 platform import 可行；`deep-run.ts` 不 import jobs、runner 注入可行（现网 `rows/review.ts:102-115` 的编排依赖 `jobs/manager` + `jobs/session-job` 可移出）。
- 模板/契约：`ToolErrorInfo` 支持 `{name,code,reason?}`（`contracts.ts:376-381`），v25 的 deny info 形状合法；`PreToolDecision` 支持 `{kind:'deny',reason,info?}`（`:481-485`）。

**需验证（未在本轮实测）**

- G0-1..15 全部未真机/未故障注入：rc5 真实 `session/event` 数据（`user/message` 是否总带 `id/source`、`turn/end.data.turn` 是否存在、`turn-start.data.turn`）、`tools/pre-execute` 两 prepend 加载顺序与后注册 ask、`exec.agent?.session` 在 PTC/子代理/aux 的真实值、`ctx.on`/`ctx.effect` 在真实行上下文挂载与 `attach-failed` 可观察性、inbox `claimed` 与 feed claim 的真实到达顺序（M1）。
- 最终的 platform/rows/shared/domain/client 行数与 fn.ge80/fn.max/applyRowMax：v25 仅是增量预测；M2 的减面后落点须 Slice 1 首提交 AST 实跑回写。`platform` 的 +68–116 缺逐文件区间，无法在本轮独立复算上界。
- 8 语 key 实计（约 110–140）、`待批` 新 key、10 条 op×reason 的 8 语本地化与 390 换行、`normalizeReview`/`normalizeCuratorRun` 对扩展后 `llm` 的透传、COPY 与正文逐字对齐（整份 COPY 未逐条对码；仅核 §6/§7 的 summary/llm/first-run 部分）。
- 真实模型/桌面/暗色/读屏/390/800 与 fresh profile `remote.models` 可见性（G0-5/G0-11）；`--deep`/learn/job child 工具面（G0-8）；`review` 行未激活三探针（G0-9）；真实行关闭 curator 后 condense 的行为（L4）。

## 6. 替代方案 / 推荐

1. **保留 v25 主干，不另起炉灶**：domain `TurnPipeline` + `auto-delivery`、`shared/curator-summary`（`summaryOf`/`countsOfSummary`/`curatorSummaryText`、`first-run-deferred`/未知串回退）、`shared/model-whitelist`、`rows/runtime` 写门 + `rows/curator-wiring` gate、`runDeep` runner 注入、`safeReviewView`/inner `lastRunDegraded`/局部 `feedbackDegraded`/`reportDegraded`、显式 C2+V1 DCR——均是删旧债而非叠新层，应保留。
2. **通知窗口收敛为单一所有者（修 M1）**：推荐 (a)：把 `attachReviewInboxEvents` 的 `claimed/discarded` 与 feed 的 notice 识别都交给 `TurnPipeline`/通知窗口 owner；inbox 的权威 turn 先到则记录，feed 只负责识别并去重；`ReviewService.noticeEvent` 仅由 owner 调一次。这样既保留 `rows.test.ts:374-413` 的 discarded/claimed 行为，又能兑现“单属主、恰一次”，rows 的 imports/预算也如实计入 `review-inbox` 一行。若时间紧，(b) 也可，但必须把“双源、幂等、G0-13 计数口径”写死，不能继续写“单属主/恰一次”。
3. **预算先减面再实现（修 M2）**：推荐不做 `view-degrade.ts`，直接把 `feedbackViewOf` 的 try/catch 内联回 `routes.ts`（当前 590 非空 + 8–10 ≤600），从源头省掉 17–20 行新增；平台毛增下修 17–20，落点约 3942–3990，避开“删了又加回来”的算账。若坚持新增 `view-degrade.ts`，必须按 M2 重算净额并补第二个减面项或明示“≤4000 硬门、3995 仅目标”，且列全 platform 逐文件区间。rows 上界 1492 已无余量（硬门余 8 行），Slice 1 首提交先量 AST 再继续；若 rows >1495 立即停并按文内 DCR，不靠“实现时注意”。
4. **`llm` 类型一张表（修 M3）**：`enabled`/`warnings` 保留，新增 `skipped` + `message/op/reason/route` 可选；`report.llm`/`run().llm`/`CuratorViewData.llm` 共用同一 `CuratorLlmReport`，客户端只按 `op/reason/route` 本地化，CLI 用 `message`，非 skip 原样；G0-11 同时断言 ran-with-warnings、unavailable、skipped 三类字段。

## 7. 仍成立（独立核对后认可）

- `SessionFeedKind` 词表、`user-message`→`user` 的 raw 映射修正、`assistant` 路由只取 `data.message.source`、`turn-end` 的 `turn=data.turn ?? state.turn` 回落与无态合成：与 rc5 源码一致；v25 已不再写不存在的 `user` kind。
- notice 命中时不喂 `messages`/`chars`、`turn=peek()?.turn ?? 0`、turn-start/end 提供 turn、`TurnAccumulatorStore` 删除并收进单一 TTL/cap + 注入时钟 `now`：与现网 `rows/review.ts:179-220`、`turn-accumulator-store.ts` 对齐。
- `evaluateDelivery` 顺序（audited 最先、off→legacy、非前台静默、readError→skip、disabled→off-by-switch 原 turnEnd、inject→requires-aux、routeUnknown 粘性→model-unknown、on-invalid/empty/not-allowed）：与 v25 的不变量及现网 `turnEnd` 契约自洽；`off-by-switch` 走原 `turnEnd` 且 `service.ts:339-341` 自己返回 plan null，不伪造 skip。
- `ack(false)` 语义、aux 队列 pinned 保存、`createReviewPorts(...,selection?)` 用 `selection ?? current()`、ALS pinned/UNKNOWN 优先于 lastUsed/requestHeader：与 `aux-queue.ts`、`aux-delivery.ts`、`service.ts:310-324,535-571`、`review-aux.ts:45-55` 对齐；`ReviewService.run` 仅 aux 调用，ALS 包 `#executeAux` 可行。
- 写门只拦 `memory` 与 `skill_manage` 写动作（`inspect/list/review` 放行，feedback/pin/unpin/extract 属写），只读/搜索仍记 usage/read-evidence：`SKILL_ACTIONS` 14 项（`skill-write-service.ts:51`）与 memory 工具仅写（`rows/memory.ts:193-230`）、`skill_search` 只读吻合；job child 只在 `memory.ts:221`/`skill-authoring.ts:218` 拒绝，门禁按自身模型是额外层。
- `rows/runtime.ts:49-51` 的 `config=liveConfigPort(configEditor)` 与 `row-kit.ts:114-132` 的 get 语义、`isReviewActive` 的 `safeGet(ctx)('evolutionReview')!==undefined`、直接包已构造 `ConfigPort`（不再 `liveConfigPort` 二次包）方向正确；`rows/runtime.ts:62` 既有 try 内、`provide('evolution',host)`（:73）之前 attach 可行，失败会走 `runtime.apply-failed`+rethrow。
- `createCuratorModelPort` 恒返回对象、`complete(input,route)` 必填 route、`completeLegacy` 委托 `readGovernanceRoute` 保旧回落、`merge-aux` 把 `readGovernanceRoute` 放既有 try 内、`#nominate` 先 `available()` 再 gate（gate 前不调模型）、`run()` 用 skip 文案覆盖 `message`、`lastSummary` 口径不变、report 四态按 `reportRunId` 判空：与 `curator-model.ts`、`merge-aux.ts`、`service.ts:286-322,365-430,267-282`、`run.ts:139-141,249-255` 对齐（M3 的 llm 字段与 L3 的 available 非流式除外）。
- `first-run-deferred`、`dry-run:`、未知串均不再丢；`summaryOf` 保留旧机器串；client 先特殊后 `countsOfSummary` 再原串回退；`curator report` 非 skip JSON envelope、`curator run` 非 skip `formatResult(message)` 不回归；工作台不直出中文 `llm.message`（按 op/reason/route 本地化）、五组标签统一 `过期/归档/待批/合并/失败`：与 `client/models/curator.ts`、`Curator.tsx`、`commands.ts:142-153,302-310` 一致；COPY §6/§7 已与 v25:137 对齐（旧 M2 的直出矛盾已消）。
- R01/结构：`shared` 只放 `ModelRoute`/summary 本地结构/契约类型；`domain` 零 platform；`commands` 不 import domain（`CondenseLike` 本地结构）；`rows/curator-wiring` 同时 import platform/domain；`SERVICE_NAMES` 只加 `evolutionCondense`（现网确无 `evolutionCuratorJobs` 在列，`commands.ts:242` 直接 get）：均与 `verify-structure.mjs:74-83`、`routes.ts:180`、`op-kit.ts:79-82` 一致。
- C2/V1：`verify-parity.mjs` 硬编码 360/99/44、`PARAM_CATALOG`、E3 46、G06 259 等为显式 DCR 重算而非既成机制；方向正确，具体数字未逐项复算（见下“未验证”）。
- 发布硬门（同版本/tag host+tools+UI、fresh profile registry 新装、至少一次真实提供方强轮触发+弱轮跳过/写拒可判定、拿不到不发布除非用户明确豁免、8 语/390/暗色/读屏明示未验、不移动 0.78.0）：符合用户“真机验收才算过”的要求，作为发布门成立。

## 8. 未验证（本轮的边界）

- 未跑宿主、浏览器、安装、测试、typecheck、build；未做 G0-1..15 或故障注入；未对 `verify-parity.mjs` 的 360/99/44、G06 259、E3 46、params 101、`settings-save` 46/7/27/11/7/1/4 等账逐项复算（仅核 C2/V1 的机制与基线）。
- 未核真实 rc5 `session/event` 负载与 `tools/pre-execute` 真实加载顺序；未核 8 语 110–140 key 的逐条母语质量与 390 布局；未核 `normalizeReview`/`normalizeCuratorRun` 扩展后的编译与端到端渲染；未核 `rows`/`platform` 最终 AST 与 fn 计数（仅基线实跑 + 文内区间可算的部分）。
- 未核 docs/发布记录更新内容；未核 `attach-failed` 在真实 Loader 的日志/Loader 错误表现；未核 `--deep`/learn/job child 的完整工具面（G0-8 仍为未验设计声明）。

## 9. 必须修清单（按最小改动排序）

1. **M1**：统一 claim 所有者——把 `attachReviewInboxEvents` 的 claimed/discarded 与 feed 的 notice 识别接到同一 owner（或写死双源幂等并删掉“单属主/rows 不 claim/恰一次”的矛盾表述），同步 v25:78/89/231、`rows/review` 预算与 G0-13 计数口径；不得靠删 inbox `discarded` 过测试。
2. **M2**：重算平台减面：删 `view-degrade`+内联 routes 净 **−7..−10**（不是 −17..−20）；按 4007 最坏得 3995–4000，补第二减面项或把硬门/目标改写到自洽；补 platform 逐文件区间，G0-10/Slice 1 以实跑 AST 为准，>硬门停 DCR。
3. **M3**：把 `llm` 同构类型定为一张表，保留 `enabled`/`warnings`，新增 `skipped`+`message/op/reason/route`；三处（report/run/view）共用，G0-11 增 ran-with-warnings、unavailable 不丢字段断言。
4. **L1/L2**：统一 `shared/model-whitelist.ts` 导出与行数（8–12 vs 10–14、是否含 `UNKNOWN`/`ReviewModel`）及 `model-policy.ts` 35–45 vs 35–50。
5. **L3**：钉死 `available()`=按 `streamOf(llm)` 判定（非流式→false/旧行为），或写清非流式期望并加测。
6. **L4**：condense 随 curator 行缺省而不可用需显式列入边界并获认可，或改挂 runtime 行保持原可用性。

—— 以上 3 中为阻塞；修后升版重拉全新独立评审，不以“可后置/实现时注意”放行。
