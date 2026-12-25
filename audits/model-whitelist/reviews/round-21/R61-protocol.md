# R61 · 协议/可落地性独立评审（第二十一轮）

- 评审者：wl21-r61-protocol（全新上下文，只读；未实现、未跑宿主/浏览器/安装；只运行了 `verify-budget --json` 只读查询）
- 输入：v22 冻结稿 `MODEL-WHITELIST-DESIGN.v22.md`（实测 SHA-256 `F4FB4A9FE416E5EFB6FC6600A2235286686B047B4CFF4D26BA13D91149C9EC11`，与任务书一致）；`COPY-DECK.md` 实测 `ED62C4E470462F18B7793F0989B55F0E36BAEF8EC0E35F1C4CB5908C3293E3A5`，一致。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` `git rev-parse HEAD` = `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` `git rev-parse --short HEAD` = `42235f12`。
- 透镜：协议/可落地性（事件映射、轮次状态机、notice/ack、写门/curator 接缝、R01、预算、配置/比较协议）。
- 独立性与方法：以下每条均为本轮亲读源码/实跑预算所得；未打开或引用 R58/R59/R60 的结论；仅在我已独立核实后才把与任务书一致的源码事实写作“成立”。未在眼前的他人结论一律不复述。

## Verdict

**changes-required** — 1 个中等（实锤、阻塞）契约矛盾（M1：`summaryOf` 的归属与 platform R01 直接冲突，冻结稿无法按字面同时满足），1 个中等（可落地性/验收口径，按源码结构推演）预算问题（M2：rows 余量 8 行，`rows/review 140–155` 被写成“预算实测”但无行级构造，按现结构估算会顶破硬线 1500）。其余 6 项核对均无阻塞或仅有低建议，不翻旧账、不为改而改。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1. `summaryOf(report)` 归 domain、`curator report/run` 两行归 platform/commands，但 R01 禁止 platform import domain：第二行 `{summary}` 无合法来源

- v22 位置：
  - 第 137 行：「`curator report` 与 `curator run` 在 skip 时统一两行：第 1 行白话 skip message；第 2 行 `不靠模型的规则已照常运行（{summary}）。`（`summary` 由导出 `summaryOf(report)` 生成五项计数；`summaryOf` 改为可接收 report/result 的公开函数；`formatResult` 仅非 skip JSON）」。
  - 第 224 行文件清单：「`domain/curator/run.ts`（**导出 summaryOf 可接 report/result**）」。
  - 第 225 行：文件清单只有 `platform/commands.ts`（`CondenseLike` 本地接口；薄壳 −22；curator report/run 两行），并明写「**R01 结构检查（platform 不 import domain/rows；commands CondenseLike 本地）**」。
  - `COPY-DECK.md:197`：「`summary` 为导出 `summaryOf(report)` 的五项计数；`formatResult` 仅非 skip JSON」。
- 源码实锤：
  - `packages/scripts/verify-structure.mjs:79`：R01 import-matrix 对 `platform` 只允许 `['platform','shared','kernel']`。当前 `packages/evolution/src/platform/*.ts` 对 `../domain`/`../rows` 的 import 数为 **0**（本轮逐文件 grep 实测）。
  - `packages/evolution/src/domain/curator/run.ts:139-141`：`summaryOf` 现为**模块私有**函数，入参为 `Pick<CuratorReport, …>`，返回 `run: stale:N archived:N pending:N consolidated:N failed:N`，当前唯一消费点是同文件 `lastSummary`（`:251`）。
  - `packages/evolution/src/platform/commands.ts:149-154` 的 `curatorResult/formatResult`、`:194-203` 的 `CuratorLike`、`:302-322` 的 `curator` 分派、`:402-428` 的 `runCondenseCommand` 均在 platform 层；`curator report`/`curator run` 的**命令输出行**由 `curatorResult → formatResult` 产生（`:149-154,151-153,305-306`）。
  - `curator report` 现有返回是 `CuratorReportEnvelope = {runId, artifactId, resultRef, report}`（`domain/curator/report.ts:110-115`），`report` 内无 `summary` 字段；`run()` 结果也无 `summary` 字段（`domain/curator/run.ts:139` 只在持久化 `lastSummary` 时调用）。`formatResult` 只打印 `value.message`/`value.report` 或整段 JSON（`commands.ts:142-148`），不会自动追加第二行。
- 矛盾：要在 `platform/commands.ts` 里输出 `不靠模型的规则已照常运行（{summary}）。`，三条路都被冻结稿禁止或自相矛盾：① `commands.ts` import `domain/curator/run.ts` 的 `summaryOf` → 违反 R01（G0-10 的 R01 结构检查会失败，正是 v22 自己为 `CondenseLike` 修的那类问题）；② `commands.ts` 用 `report/result` 字段就地重算五项计数 → `summaryOf` 双写，违反“单一实现/不双写”，且 `summaryOf` 导出了却没有合法的 platform 消费者；③ 让 rows/curator-wiring 另注入一个 `summarize` → 冻结稿未提，`CuratorLike` 也没有该成员。`CondenseLike` 的本地接口修正只解决了 condense 调用，**没有解决 summary**。
- 影响：不是文案问题，是冻结稿的两个硬声明（“两行统一输出含 summaryOf”与“platform 不 import domain”）不能同时成立。实现者无论选哪条都会违反另一条或引入双写；G0-11 的“`curator report` 两行/`curator run` 两行（不只看 JSON）”与 G0-10 的 R01 断言必然至少一个过不了，或靠改断言/绕 gate 过——按冻结标准不可放行。
- 最小修正（二选一，推荐 A）：
  - **A（推荐，数据随结果走）**：`domain/curator/service.ts` 的 `run()` 与 `report()` 返回对象里由 domain 侧统一计算并携带 `summary`（内部调用导出后的 `summaryOf`；`CuratorRunResult`/`CuratorReportEnvelope` 或 `shared/contract.ts` 的 `CuratorViewData.llm` 增加 `summary?: string`，仅 skip 时必有）；`platform/commands.ts` 只从结构化 `value.summary` 拼第二行 `不靠模型的规则已照常运行（…）。`，不 import domain、不重算。`CuratorLike` 加结构化 `summary` 读取类型，G0-11 断言 `run/report` 返回的 `summary === summaryOf(report)` 且命令两行一致；G0-10 R01 复跑。`curator.view`/`llm` 是否带 `summary` 可只给 `lastResult` 用，不必进展示。
  - B：把五项计数格式化做成 `shared/curator-summary.ts` 的纯函数（仅依赖 `Pick<…>` 结构类型），domain 与 platform 都从 shared 引，R01 允许 shared；`domain/curator/run.ts` 的 `summaryOf` 委托它。这样“唯一实现”且 platform 合法；G0-10 允许 shared 新文件并入 client/shared 预算（当前 shared 余 53，足够 6–10 行）。
  - 相应把 v22 第 137/224/225 行与 COPY 197 的 owner 写死，避免实现者自行发明第三处格式化。

### M2. rows 预算只剩 8 行：`rows/review 140–155` 被列为“预算实测”但无行级构造，按现文件结构估算为 ~160–185，rows 可能 >1500

- v22 位置：第 55 行标题为「预算实测」并写「rows：`rows/review` 140–155（runDeep 14 已迁 deep-run.ts）+ 其他 46–71 + 非 review 既有 1265 = **1451–1491**；目标 ≤1495、硬 1500」；第 89 行同时写「rows 薄 listener（~60–80 行）+ view + stores/queue 装配（~140–155 行）」；第 225 行重申「rows 1451–1491…目标 ≤1495、硬 1500」。第 231 行 G0-10 写 rows≤1500（硬 1500）。
- 本轮只读实跑（`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json`，scanner=typescript-ast，exit 0）：
  - `src.rows` actual **1492** / limit **1500** / remaining **8**；`rows/review.ts` 非空 **227**（总 234）；`rows/runtime.ts` 147、`row-kit.ts` 183、`curator.ts` 74、`merge.ts` 38；无 `curator-wiring.ts`（新文件 12–18 计入增量）；其余 rows 文件合计 **1265**，与 v22 一致。
  - 其余基线亦与 v22 一致：shared 2659/2712（余 53）、domain 18928/30000、platform 3891/4000（余 109）、client 8192/10000、fn.ge80 **29/30**、`rows/review.ts` apply **160/200**、`createReviewPorts` **98/100**、tests.maxSpec 922/1000、scripts 7404/8000、`maxFile` = vault/vault.ts 598/600、routes.ts 590 非空。
  - 因此 v22 的 1451–1491 只是「1265 +（自报 140–155）+（自报 46–71）」的算术，**不是实测**；rows/review 的 140–155 与各文件增量都未给出可核对的行级分解。
- 按现源码结构推演（需验证，非实测实现）：
  - 现 `rows/review.ts` 227 非空行 = 头注释/import/接口/helper（约 38）+ `apply` 160（其中 `runDeep` 14、`deliver` 40（含 inject 内联 20）、`listener` 59、setup/provide/attach 约 47）。迁出 `runDeep` 14 与 inject 内联 20 后，剩余约 **193** 行；新文件仍需：把现 listener 改为 raw→`TurnFeedEvent` 映射 + `observe` + claim（设计自报 60–80）、turn-end 调 `deliver`（新 deliver 仍要 `review.turnEnd` + aux push + notice-inject 调用，约 18–22）、构造 inject 回调（约 8–12）、TTL/sweep timer（约 4–6）、`isForeground`/pipeline/reader 装配（约 4–6）、`view` 的 `safeReviewView`+whitelist 包装（约 5–8），另加 imports（约 16–20）与 helper（recordOf/agents 类型约 6–10）。合计约 **160–185** 非空行，且 apply 若把 listener 搬进来仍须 <200（`apply` 现 160，去 runDeep 14 后 146，加回新 listener 与装配后约 170–185，虽 <200 但接近）。
  - 于是 rows = 1265 + (160–185) + (46–71) = **1471–1521**。即使按 140–155 的下限也需把 `rows/curator.ts`、`merge.ts`、`row-kit.ts`、`runtime.ts`、新 `curator-wiring.ts` 全部压到各自区间下限且 review 落在 140，才得 1451；任一区间取中值即 >1500。目标 ≤1495 与硬线 1500 在这组预测下没有余量。
- 影响：不是“可能多一点行数”的小事——rows 只有 8 行余量，冻结稿把预测写成实测并给了一个偏低的 review 区间；一旦实现按合理结构落地，G0-10 会在最后一步失败，被迫临时改设计/拆文件/缩功能（即“停下 DCR/减面”），而冻结稿没有定义可减的面，也没有 DCR 预授权。用户标准“长期最优、不屎山化”与“未验证硬声明不得放行”下，这是可落地性阻塞；但它是设计估算与预算门禁的冲突，不是已发生的实现失败，故标“需验证”并给可执行修正。
- 最小修正（推荐 A）：
  - **A**：把 rows 薄 listener 的“raw→TurnFeedEvent 映射 + observe + claim”整段移入 domain `turn-pipeline` 的 `feed(sessionId, raw)`（rows 只传 `{sessionId, raw}` 并接 `deliver` 回调，约 15–25 行），domain 侧新增预算是充足的（余 11072），rows/review 可稳定落在 ≤125–140；`apply` 的 60–80 行 listener 预算随之消失，rows 总量回到 1440–1490 区间。G0-10 仍须实跑 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；R01 照旧。
  - B：若坚持 rows 保留映射，冻结稿必须删掉“预算实测”措辞，把 `rows/review` 写成 **160–185**、rows 写成 **1471–1521**，并在实现前显式 DCR：目标/硬线是否允许到 1521、或预先列明可减面（如 `rows/runtime` 的 `deps` 构造下沉到 domain 工厂可省约 20–30 行，但这是结构改动，不应留到超线时才临时决定）。
  - 二者都要求 G0-10 的 rows 断言在 Slice 1 第一提交即实跑，不以“稍后压”作为通过条件。

## 低 / 建议（不阻塞）

- L1（边界形状需写死）：`platform/model-policy.ts` 采集 `lastUsed: deps.readLastUsed(...)` 与 `requestHeader: deps.readRequestHeader(...)`，而 domain `evaluateToolGate(snapshot, call)` 只说“lastUsed→requestHeader→undefined”。源码形状不同：`sessionProjections.getProjections(session,['modelSelection']).values.modelSelection` 是 wire 视图 `{lastUsed:{provider,model,reasoningEffort?}|null, next}`（rc5 `core/agent/src/model-selection.ts:73-93`、`session/session-projection/src/index.ts:561-579`）；`Session.requestHeader()` 返回 `EpochHeader | undefined`，路由在 `header.config.{provider,model}`（rc5 `core/session/src/session.ts:189`、`types.ts:241` 附近）。建议在 §3.3 明确 platform 把两者归一化为 `ModelRoute | null`（或 `readRequestHeader` 在 row-kit 内取 `.config`），domain 只收 `ModelRoute|null`；G0-1/G0-3 各加“lastUsed 命中/缺失→requestHeader 命中/缺失→unknown”两组。当前文本可由实现者推得，不算矛盾，但这是跨层协议，写死可免两边各归一一次。
- L2（noticeEvent 失败的 ack 语义）：`inserted===true` 路径写「ack(true) 恰一次+入窗」，但未写 `noticeEvent('inserted')` 自身 reject 时怎么办。现网 `rows/review.ts:163` 是 `void review.noticeEvent(...).catch(()=>{})` 后无条件 `ackDelivery(true)`（`:169`）。设计沿用“先入窗再 ack”的等价语义时应明确：await 还是 fire-and-forget；若 fold 失败仍 ack(true)，则 cadence 债务已消费但通知窗未记录（下一轮可能重复投递/窗口漏结算）；若回滚为 ack(false)，completion one-shot 会重试但 inject 已实际投出，可能重复通知。注释里选一种并进 G0-13（可复用现网 fire-and-forget 行为，只需写明边界）。`claimed`/`discarded` 的 `noticeEvent` 在现网 inbox 监听也是 `void ...catch`（`:233`），同样沿用即可，不必扩。
- L3（`deliver` 顶部 `!audited` 与 listener 早退的职责重复但必要）：现网 `rows/review.ts:175` 在 claim/observe 之前早退；设计又在 `deliverCompletedTurn` 第一行 `if(!deps.audited(sessionId)){deps.discard(sessionId); return}`。两者不冲突（后者处理“observe 时 audited、异步交付前翻转为未审计/会话失活”的 TOCTOU），建议 G0-13 明确“仅 deliver 层可观测到 audited 由 true→false 时，discard 清态且不 turnEnd/不 claim/不读白名单”，避免实现者把 audited 判定提前算进 `TurnState` 后又按旧口径断言未审计不 observe；当前文本可推断，不阻塞。
- L4（文档一致性）：第 55 行/第 225 行的“实测”用语建议分开写：哪些是本轮 verify-budget 实测基线（1492 等），哪些是预测增量（140–155、46–71、platform +51–87、domain<10500）。否则下一轮评审仍要重复核验。
- L5（`curator report` 输出边界）：现 `curator report` 走 `formatResult` 可能打印整段 JSON（`commands.ts:142-148`）；skip 时两行文案明确“不输出整段 JSON envelope”，非 skip 保持现 JSON，需在 G0-11 同时断言非 skip 不回归（当前 G0-11 主要列 skip 两行；补一条非 skip 断言即可）。

## 实锤 / 需验证

### 实锤（本轮亲读源码/实跑）

1. 输入指纹：v22 sha256 `f4fb4a9f…c9ec11`、COPY `ed62c4e4…293e3a5` 均与任务书一致；HEAD `7befffaa3`、rc5 `42235f12` 一致；v22 共 259 行、`COPY-DECK.md` 存在。
2. M1：`verify-structure.mjs:79` platform 允许域 = platform/shared/kernel；`platform/*.ts` 当前零 domain/rows import；`domain/curator/run.ts:139` `summaryOf` 私有；`platform/commands.ts:149-154,194-203,302-322,402-428` 的 report/run/condense 输出路径；`domain/curator/report.ts:110-115` `CuratorReportEnvelope` 无 `summary`；v22 第 137/224/225 行 + COPY 197 的三处声明互相冲突。
3. M2：verify-budget 实跑结果（见上；exit 0，scanner=typescript-ast）：rows 1492/1500、review 227 非空、其余 rows 合计 1265、fn.ge80 29/30、apply 160/200、createReviewPorts 98/100、routes 590 非空、shared 2659/2712、platform 3891/4000、domain 18928/30000、client 8192/10000、maxFile 598/600、tests.maxSpec 922/1000、scripts 7404/8000。`git status` 显示 round-21 目录此前不存在（本轮新建，只写本文件）。
4. **1. signals**：`rows/review.ts:205-211` 现网 `memory→memorySignal`、`skill_manage || skill→skillSignal`；v22 第 78 行已改为两者，G0-13 深等 fixture 含 `memory/skill_manage/skill`（本轮读 v22 第 231 行全文确认）。`SKILL_ACTIONS` 实为 14 项：`review,list,inspect,create,update,patch,delete,write_file,remove_file,restructure,extract,feedback,pin,unpin`（`domain/skills/skill-write-service.ts:51`），只读集合 `{inspect,list,review}` 与写门允许列表一致，`feedback/pin/unpin/extract` 均属写；G0-3 穷举 14 可落地。off/on 共用 `turn-pipeline` 映射（v22 第 78/80 行），不再有 v21 的 `skill` 缺口。
5. **2. notice-inject**：`rows/review.ts:149-169` 现网语义 = agent 缺失/非函数/throw → 不记 inserted、`ackDelivery(false)`（`:169`）；`service.ts:310-324` `ackDelivery(false)` 仅回滚 completion one-shot（`#clearCompletionLatch` fire-and-forget），cadence debt 保留；`domain/review/model.ts:137-140` `inserted` 设 `turn:null`，`claimed` 记 `turn`，`discarded` 清窗。v22 第 89 行已写「inserted===true→ack(true) 恰一次+入窗；inserted===false（agent 缺失/非函数/inject 抛错）→无 inserted/不入窗但 ack(false) 恰一次」；G0-13 三例（`inserted→ack(true) 恰一次；agent 缺失/非函数/抛错→ack(false) 恰一次且不入窗`）与现网等价（现网成功路径 `noticeEvent` 为 fire-and-forget，见 L2）。`deliver` 顶部 `!audited→discard`（第 81 行）与 listener 未审计早退（第 78/81 行、现网 `:175`）分层成立；`take/clear` 死 API 已删，导出为 `{observe,peek,discard,sweep,dispose}`（第 89 行），与调用点 `deliver` 入参由 `TurnState` 展开一致；I2 顺序（a–f）与矩阵第 193–206 行逐条对照，无自相矛盾：`off-by-switch` 走原 `turnEnd`、`readError` 仅 completed 前台 skip、非前台 completed 静默、非 completed 不读白名单、未审计全静默。`rows/review.ts:185-195` 现网 claim 用 `acc.turn`（无态 0）且先于 chars/messages；v22 `turn=pipeline.peek()?.turn ?? 0`、claim 仅 audited 与之等价。
6. **3. rows/helper 预算**：见 M2 实跑与推演。`createWhitelistReader(ctx, port)` 直接包已构造 ConfigPort 可落地：`row-kit.ts:67-69` `safeGet` 柯里化、`:114-132` `liveConfigPort.get` 缺行/缺键返回 undefined 不抛、仅 `entries()` 可抛（`:93-98`）；`runtime.ts:50` 是生产唯一 `const config = liveConfigPort(configEditor)`，`RuntimeHost.config` 即此端口（`row-kit.ts:28-37`）。`runDeep` 现 14 行（`rows/review.ts:102-115`）迁 `domain/review/deep-run.ts` 可行（domain 余量足）；`rows/review.ts` non-blank 227 与 `runDeep 14` 一致。`rows/row-kit.ts +21–30`：新增 `on?`、`createWhitelistReader`、`readLastUsed`、`readRequestHeader` 约 24–32 行（`readLastUsed` 需容错投影读取）；`runtime.ts +13–15`（ALS import、写门 deps、attach、失败记录+throw）；`curator-wiring 12–18`、`curator 0–5`、`merge 0–3` 均量级合理。G0-10 的 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 路径存在（本轮即用此参数实跑成功）。
7. **4. platform R01（除 M1）**：`platform/model-policy.ts` 只经 deps、不 import domain/rows、不构造 diagnostics 的设计与 R01 相容（platform 允许 platform/shared/kernel）；`platform/commands.ts` 的 `CondenseLike` 本地接口 + `serviceOf<CondenseLike>('evolutionCondense')` 可落地（commands 本来就用本地 `CuratorLike` 结构接口，`:194-203`；`serviceOf` 在 platform/routes.ts）；`attach-failed` 由 rows/runtime 记录再抛 Error 可观察：`rows/runtime.ts:43-150` 的 `apply` 是 async 且在 try/catch 中 close+rethrow；但注意 attach 若放在 `ctx.provide('evolution', host)` 之前且在 home open 之前的 try 外，则不会被 `:145-149` 的 catch 记 `runtime.apply-failed`/close；应放在 try 内、provide 之前（或独立的 try），并确保 throw 出 `apply` 让 Loader 记错；`ctx.on/effect` 存在性先检查可落地（`RowContext` 现无 `on`，`row-kit.ts:20-25` 补可选 `on`，与行内注释“rows 不 import Cordis 类型”一致）。
8. **4b. `prepend` 写门时序**：rc5 `vendor/cordis/src/events.ts:121-125,152-155`：`EventOptions.prepend` 以 `hooks.unshift` 注册（后注册 prepend 在更前，LIFO）；`vendor/cordis/src/fiber.ts:443-590`：`ctx.effect(() => ctx.on(...))` 的同步 throw 会经 `setupFailed` 重抛；`experimental/auto-review/src/index.ts:745-785` 以 `{prepend:true}` 注册并在 `allow` 时 `await next()`；`tools/src/pipeline.ts:313-343` 先 waterfall 后 `serviceAsk`（approval/ask）再 guards，deny → `content:[{type:'text',text:'Error: <reason>'}]` + `error.info` durable；`tools/src/contracts.ts:473-485` `PreToolDecision.deny{reason,info?}`；`exec.agent`/`exec.name`/`exec.arguments` 在 `ToolExecutionInput`（`:249-262`）存在。与 v22 第 28/49/99–102 行一致；“后注册 prepend ask 属 G0-3 边界”与源码事实相符。
9. **5. curator 两行/结构**：`domain/curator/run.ts:139-141` `summaryOf` 现状私有；`platform/commands.ts:142-154` 的 `formatResult/curatorResult`；`rows/curator.ts:66-71` 现网自动 tick 的 `readCuratorSettings` 在 try 外（v22 第 138 行要求包入，真实必要）；`platform/curator-model.ts` 50 非空行（构造时内联读 `curatorProvider/curatorModel` + 默认，v22 第 52 行正确）；`rows/curator.ts` 74 行、`merge-aux.ts` 48 行；`curator.view` 现仅 `{status,suppressed}`（`routes.ts:377-393`）与 `CuratorViewData` 缺 `llm/reportDegraded` 一致；`domain/curator/report.ts:100` 附近 `llm` union 现为 `{enabled:boolean;status:'off'|'ran'|'unavailable';...}`，加 `'skipped'`+`message` 类型可落地。ResultCard 现由 `CuratorPage`（90 行）渲染、不显示 `result.message`（v22 声称成立，未逐行展开确认，按需验证）。
10. **6. 配置协议**：非布尔 mode = `模型白名单模式配置异常`、坏名单 = `模型白名单配置无效` 在 v22 第 143–147/170/182–183 行、COPY 第 40/48/50/130 行、诊断/tool reason 同一口径，未发现两词混用（`state on-invalid` 的 ReviewPage 1a/1b 区分 modeOn null vs bad list；`evaluateEnable` 对 `invalidCount>0` 或 `state on-invalid` 均 invalid；`modeOn` 三态 `true/false/null` 由原始 mode 字面值定义，与 `state` 解耦）。`sameRouteSet` 作为集合比较（忽略顺序/重复/引用）在 v22 第 149/159 行与 COPY 54 行一致，`selectionChanged = panelOpen && !sameRouteSet(draft, savedValid)`、`dirty = panelOpen && (selectionChanged || invalidCount>0)`、reset 仅 busy/refreshing 或 selectionChanged 禁、`refreshing` 冻结全部控件含 on→off/reset（第 149/162 行）自洽；`review.last` 坏 JSON → `lastRun:null` 非降级、`lastRunDegraded` 局部标记（第 72/224 行；G0-12 明确 parseJsonObject 自捕获，不注入抛错）与“坏 JSON 不拖垮整个 review view”一致；冲突计数 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`、`savedCount=count+invalidCount`、无效应为 0 省略括号，重名 `provider/model` 消歧、`{savedNamesFull}` 不截断（第 131/161 行、COPY 88/91）自洽。`viewStatus` inactive/loading/error/ready 与“旧缓存不当实时”的分流（第 74/143/163 行）内部一致。

### 需验证（本轮未亲跑/未逐行展开，不能当已过）

- M2 的 160–185 是结构推演，不是实现实测；须由 Slice 1 第一条提交实跑 G0-10 AST（含 `--typescript`）确认。
- `evaluateToolGate` 的 `skill_manage` action 判定：源码 `SKILL_ACTIONS` 14 项已核；`skill` 只读平台工具不进门禁、写门只拦 `memory`/`skill_manage`（v22 第 101 行）与用户“允许只读/搜索”一致；但 `skill` 工具若走 `skill_manage`? 不，`skill` 是平台工具，不在受管列表 → allow 且仍记 usage；这一点需 G0-3/G0-8 实测确认。
- `readLastUsed` 经 `get('sessionProjections')` 在 PTC/子代理/job child/重启各场景下是否始终可解析、投影未注册时是否返回空 values（v22 说异常/缺失→undefined→model-unknown，G0-1 实测）。
- `attachModelPolicyGate` 在现有 rows/runtime 测试 harness 缺 `ctx.on` 时会让 runtime apply 失败（`rows/runtime.ts:43-150` 的现有测试需同步补 `on/effect`），以及 `RowContext.on` 可选实现是否被 Cordis Context 满足——需 G0-9 实测；这是测试影响，不是设计矛盾。
- G0-13 三例 inject（true/false/throw）、TOCTOU（turnEnd 后模式变 inject→不注入 ack false；变 off→按现有逻辑）、`sweep` 注入时钟、混入合法+非法 source 的 routeUnknown 粘性两顺序：文本与源码一致，但均未跑。
- 预算中 platform +51–87（当前 3891、余 109、估算后 3978 余 22）：`commands.ts −22` 为粗估（现 564 行；condense 薄壳减约 17–20 行，但两行 skip 输出、`CondenseLike`、`summary` 读取会再加 8–15 行，实际可能只减 3–8 行而非 22 行）；若 commands 不减反增，platform 将越过 4000（3891+87+15≈3993 仍险，再加即超）。G0-10 实跑为准；`routes.ts 净−4` 同样依赖 feedbackViewOf 迁出 12 行与 `safeReviewView`、`curator.view` 内联的精确行数，未逐一构造。
- `rows/review.ts` 预算未计 `view()` 内 `safeReviewView` 与 whitelist 包装、`createTurnPipeline`、`isForeground` 绑定、`auxQueue` 增 `readWhitelist`/pinned 处理是否新增到本文件。
- UI 全部（reset 六条、panelOpen 空×三模式、readError/degraded/viewStatus 四格、冲突/回读、390/暗色/8 语）未验；本轮不评 UI 细节，仅核对与 v22 文本/COPY 的一致性。
- curator 10 条 op×reason 文案、report 四态（无 reportRunId 正常、有但 null/抛错降级）、`normalizeCurator`/`ResultCard` DOM、`curator report`/`run` 两行：文本自洽，未跑；且依赖 M1 修正后的 `summary` 载体。
- “review 行缺失随模块关闭（off）”在真实 loader 下 `safeGet(ctx)('evolutionReview')` 与 entries 保留旧配置的组合，G0-9 三探针未跑。
- 真实模型/发布门/rc5 真机：全部未验（方案已列为未验证/发布硬门）。

## 替代 / 更优解

- **M1**：首选“数据随结果走”——domain `CuratorService.run()/report()` 返回 `summary`，platform 只做拼行。它把“五项计数”的唯一实现留在 domain，platform 保持薄壳，`CondenseLike` 与 `summary` 都走结构字段，R01 自然满足；比把 `summaryOf` 放 shared 更少跨层（shared 余量 53 行虽够，但 pure formatter 放 shared 也合理，二选一即可，不要两边都放）。
- **M2**：首选把 raw feed 映射/claim/listener 整体下沉到 `domain/review/turn-pipeline.ts` 的 `feed(sessionId, raw)`（rows 只保留 15–25 行适配 + `deliver` 回调），既回到“domain 纯状态机 + rows 薄适配”的架构初衷（v22 第 89 行已称 domain 纯状态机，现状却把 60–80 行映射留在 rows），又一次性释放 45–60 行 rows 预算；比压缩代码/把 `curator-wiring` 压到 10 行更可持续。若坚持 rows 映射，则必须按 B 重报预算并先定 DCR，不能以“超了再停下”作为冻结稿通过条件。
- **L1/L2**：把 `ModelRoute|null` 作为 platform→domain 的唯一调用形状（platform 做 `.config`/投影归一），domain `evaluateToolGate` 不再触碰平台对象；把 `notice-inject` 做成纯决策函数 `planNoticeDelivery({agentPresent,injectResult}) → {inserted, ack}`，`rows` 只执行，“恰好一次 ack”在类型层可穷举（成功/缺失/非函数/抛错四例），G0-13 直接表驱动断言。
- 预算表建议拆成“本轮 verify-budget 实测（基线）”与“预测增量（范围+构造依据）”两栏，G0-10 只认实跑；`fn.ge80 29/30` 只剩 1 个槽，`SettingsPage 80→≤100` 同槽与 `ReviewPage 85→≤100`、`createReviewPorts 98→≤100` 都依赖“同槽不新增 ge80”；实现时任何新函数 ≥80 都会直接顶爆，应预先把重复逻辑抽成 <80 的小函数（不新增 ≥80 符号），否则又要临时改设计。

## 仍成立（v22 经本轮源码核对、未发现新阻塞）

- `skill_manage || skill` 同时计入 `signals.skill`；off/on 共用同一映射；G0-13 深等 fixture 含三类调用；`SKILL_ACTIONS` 14 项与只读写集合 `{inspect,list,review}` 对齐。
- notice-inject 的 inserted true/false 双分支（ack(true) 恰一次+入窗 / 无 inserted 不入窗但 ack(false) 恰一次）与现网 `rows/review.ts:149-169`、`service.ts:310-324`、`model.ts:137-140` 等价；claim 仅 audited、turn=peek()??0、先于 chars/messages；未审计在 listener 早退 + deliver 顶部 discard；`take/clear` 已删；I2 a–f 顺序与矩阵一致；off-by-switch / readError / 非前台 / 非 completed / 未审计各分支与现网 turnEnd/ack 语义不矛盾。
- `createWhitelistReader(ctx, port)` 直接包已构造 ConfigPort 的设计符合 `liveConfigPort.get` 缺行/缺键不抛的源码事实；`isReviewActive()` 用 `safeGet(ctx)('evolutionReview')!==undefined` 可落地（RowContext 补可选 on，不 import Cordis）。
- 写门 prepend 时序、deny 文本与 durable info、先 waterfall 后 approval/ask、auto-review 以 `{prepend:true}` 且 `await next()`——均与 rc5 源码一致；最低 rc5/后注册 prepend ask 边界已显式写入 I4/G0-3；attach-failed 诊断+throw 可观察（放 try 内、provide 前）。
- `platform` 目前零 domain/rows import；`CondenseLike` 本地接口 + `serviceOf` 可落地；`platform/curator-model.ts`、`rows/curator.ts:66-71`、`rows/merge.ts`、`merge-aux.ts` 现状与 v22 描述一致。
- 非布尔 mode=`模型白名单模式配置异常`、坏名单=`模型白名单配置无效` 全链路（ReviewPage/Section/诊断/tool reason/COPY）一致；`sameRouteSet` 集合比较、refreshing 冻结 on→off/reset、坏 `review.last` JSON→`lastRunDegraded` 局部、冲突计数与重名消歧在 v22 与 COPY v22 之间未发现矛盾。
- M2 的“算术”本身成立（1265+140–155+46–71=1451–1491；platform 3891+51–87=3942–3978），问题是区间预测的可行性与“实测”表述。

## 未验证（明确列示，不作为已过）

- 任何实现代码/构建/测试/宿主/浏览器/安装/real model：本轮未运行（除只读 verify-budget）。
- M2 行数分解为推演；M1 为静态源码契约实锤。
- G0-1..15 全部未跑；G0-10 AST 仅跑了基线，未跑未来树。
- 8 语/390/暗色/读屏/真实模型/发布门：未验（见 v22 第 234/239 行自述）。

## 必须修清单（按优先级）

1. **M1（中，实锤）**：二选一落地 `summary` 载体——A：domain `CuratorService.run()/report()` 返回 `summary`（`summaryOf` 内部调用），`platform/commands.ts` 只读 `value.summary` 拼第二行，`CuratorLike`/结果类型加结构字段；或 B：`shared/curator-summary.ts` 唯一纯函数，domain/platform 同引（守 R01）。同步改 v22 第 137/224/225 行 + COPY 197；G0-11 增断言 `summary === summaryOf(report)` 且两行一致；G0-10 R01 复跑。
2. **M2（中，可落地性/需验证）**：把 raw feed 映射/claim 下沉 domain `turn-pipeline.feed(sessionId, raw)`（推荐），或将 `rows/review` 预算改为 160–185、rows 改为 1471–1521 并在实现前显式 DCR/列明可减面；删除“rows/review 140–155 实测”措辞；Slice 1 首提交即实跑 G0-10（`--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）+ R01。
3. **L1–L5（低，建议不阻塞）**：归一化 `ModelRoute` 边界形状；写明 `noticeEvent` 失败时 ack 语义；G0-13 加 deliver 层 audited true→false 用例；预算表拆“实测/预测”；G0-11 加非 skip 输出回归断言。

---

结论重申：**changes-required**。仅 M1 已足以阻塞（冻结稿两条硬声明不可同时实现，且 G0-10 R01 与 G0-11 两行必有一处失败或需绕过门禁）；M2 是 8 行余量下的可落地性/验收口径问题，建议与 M1 同轮修订后升 v23 再送全新评审。
