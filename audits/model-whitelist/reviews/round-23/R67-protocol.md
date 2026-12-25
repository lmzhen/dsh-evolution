# R67 · 协议/可落地性独立评审（第二十三轮）

- 评审者：wl23-r67-protocol（全新上下文，只读；只写本文件；未实现、未跑宿主/浏览器/安装；仅只读源码与 `verify-budget --json`）
- 输入：`MODEL-WHITELIST-DESIGN.v24.md`（实测 sha256 `9193b38996a738f414586ed321f1cf85cdf943a21d39f319f4766b169454e601`，与任务书一致）；`COPY-DECK.md`（实测 `bb29b4e80b5cff013455acb15c180ee6d2b2a2163c153e48ab5d76a269ffcb9e`，一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。未打开或引用 R64/R65/R66 的结论来支撑以下任何一条；每条均为本轮亲读源码/规范所得。

## Verdict

**changes-required** — 0 高、**5 中（实锤、阻塞）**、5 组低。v24 对上一轮五处协议断链的主体修正是成立的（feed `{kind,data}`、内层 `lastRunDegraded`、`summaryOf` 保留旧机器串、`readGovernanceRoute` 旧回落、`summaryOf` shared 定位），但规范文本仍留有五处可执行层面的自相矛盾/缺口：① COPY:101 仍写「仅 busy 阻止」而正文与 COPY:112 写「仅 busy/refreshing」；② COPY:91 冲突计数仍缺 `（含 {invalidCount} 个无效配置）`；③ v24:78「rows 不调 noticeEvent」与 v24:81 的 `injectNotice`、交付注入路径及 G0-13「inserted→noticeEvent('inserted')+ack(true)」直接冲突；④ rows 预算两套子账互相矛盾，按 v24:55 自己的 46–71 上界实算 1506 > 硬门 1500，却写成 1438–1492；⑤ `createCuratorModelPort` 从可返回 `undefined` 改为恒返回对象后，未写 `merge-aux`/`rows/merge.ts` 的「无 llm → available false / 返回 undefined」路径。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1（中，实锤）COPY:101 的关闭条件仍与正文/COPY:112/loading 规范冲突：`refreshing` 时能否点开关有两种规范

- 规范位置：v24:142「`modeOn===true`…点击直接 `set mode=false`…**仅 busy/refreshing 阻止**；dirty 可关」；COPY:112「**开关 on→off 仅 busy/refreshing 阻止**」；v24:74/COPY:140「loading 也包含 `refreshing===true`（重试中）…禁开关/字段」。
- 源码/规范实锤：COPY:101 仍写「**直接关闭** `set mode=false`：不查 enable/名单/inject；**仅 busy 阻止**；dirty 面板也不阻止关闭」。按 COPY:101，refreshing 在途时允许写 `mode=false`；按 v24:142/COPY:112，refreshing 在途时禁止。这是「点下去会不会发生写调用」的可执行差异，不是措辞口味。R64 M5.1 点名的正是这一处，v24 的正文改了、母稿 COPY:101 未改。
- 最小修正：把 COPY:101 的「仅 busy 阻止」改为「仅 busy/refreshing 阻止」，并在 G0-7/G0-15 加一条 `refreshing===true` 点 on→off 开关：不调用 mutate、保持真实 modeOn 显示。

### M2（中，实锤）冲突只读块计数 COPY:91 仍缺无效配置括号，与 v24:161、COPY:92、COPY:165 不一致

- 规范位置：v24:161「计数 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`（savedCount=count+invalidCount；无效应为 0 省略括号）」；COPY:92 回读不一致计数已含括号；COPY:165「普通坏名单 `已保存 {savedCount} 个` 追加 `（含 {invalidCount} 个无效配置）`」。
- 规范实锤：COPY:91 冲突块仍写「`已保存 {savedCount} 个 · 已选 {n} 个`（savedCount=count+invalidCount）」，无括号、无追加说明。冲突态遇 `invalidCount>0`（例如他人改坏名单或本地坏条目修复中）会显示一个把无效项算进 savedCount 却不解释的数字。R64 M5.2 点名未修。
- 最小修正：COPY:91 该句改为 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`（invalidCount=0 省略括号，与 COPY:92 逐字一致）；G0-15 加「冲突 × invalidCount>0」计数快照。

### M3（中，实锤）notice 归属自相矛盾：「rows 不调 noticeEvent」与 `injectNotice`/交付注入/G0-13 的 `inserted→noticeEvent('inserted')` 不能同时成立

- 规范位置：v24:78「**notice 单属主（domain `feed`）**…命中→…调注入 `noticeEvent(sessionId,{kind,message:{id,source},turn})` 并 return…（**rows 不调 noticeEvent/不判断 isReviewNotice**）」；v24:81 auto-delivery deps 含 `injectNotice`；v24:88 allow 路径仍做 turnEnd→inject 交付；G0-13「**inject 三例：inserted→noticeEvent('inserted')+ack(true) 恰一次；agent 缺失/非函数/抛错→ack(false) 恰一次且不入窗**」。
- 源码/规范实锤：现网 `rows/review.ts` 的 inject 交付在 rows 内调用 `review.noticeEvent(sessionId,{kind:'inserted',...})`，claim 也在 listener 内调用 `review.noticeEvent(...kind:'claimed'...)`。v24 把 claim 移入 domain `feed` 是正确的；但 `inserted` 只有 rows 持有 `agents.get(sessionId).inject` 与 `messageId`，domain `feed` 看不到注入动作，G0-13 也要求 inserted 由某处调用 noticeEvent 并配 ack(true)。若按 v24:78 字面「rows 不调 noticeEvent」，inserted 永不入窗，`noticeAfter` 的 claimed 窗口无法正确结算；若按 G0-13/v24:81 实现，则 rows 显然调用了 noticeEvent。协议未写清「谁调、调哪一类」，两个实现者会得到不同的 notice 语义。
- 最小修正（推荐）：在 v24:78 把句子限定为「**rows listener 不检测 notice、不调 claim 的 noticeEvent**；`inserted` 仍由 rows 的 inject 交付路径在调用 `agent.inject` 成功后调用注入的 `noticeEvent`（恰一次），失败/无 agent 不调用；`claimed` 仅由 domain `feed` 调用」；v24:81 的 `injectNotice` 明确为 rows 传入的 `(notice) => review.noticeEvent(sessionId, notice)`；G0-13 分别断言 claim 调用计数=1（domain）与 inserted 调用计数=1（交付）、ack 恰一次。若产品要「全部 noticeEvent 归 domain」，则必须把 insert 动作也交给 domain 注入回调并删掉 rows 的 noticeEvent 调用，同时改 G0-13；不要保留现在的两读法。

### M4（中，实锤）rows 预算子账两套数字互斥，按 v24:55 自己的上界实算 1506 > 硬门 1500，却写成 1438–1492

- 规范位置：v24:55「`rows/review` 138–170 + 其他 **46–71**（runtime 13–15、curator 0–5、curator-wiring 12–18、**row-kit 21–30**、merge 0–3）+ 非 review 既有 1265 = **1438–1492**」；v24:89「rows 其他：runtime 13–15 + curator 0–5 + curator-wiring 12–18 + **row-kit 5–8**（仅 `on?`+`createWhitelistReader`；readers 移 domain）+ merge 0–3 + **deep-run 注入包装 5–8** = **35–57**；rows = 1265 + 138–170 + 35–57 = 1438–1492」。
- 实算：v24:55 的 46–71 = 13–15 + 0–5 + 12–18 + 21–30 + 0–3，遗漏 deep-run 包装 5–8；1265 + 138 + 46 = 1449，1265 + 170 + 71 = **1506**，不等于 1438–1492。v24:89 的 35–57 才与 1438–1492 相符。两处对 row-kit 增量（5–8 vs 21–30）与 deep-run 包装是否计入不一致。
- 实测基线（本轮亲跑 `node packages/scripts/verify-budget.mjs --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`，scanner=typescript-ast）：`src.rows 1492/1500`；rows 各文件非空行：`review.ts 227`、`row-kit.ts 183`、`runtime.ts 147`、`curator.ts 74`、`merge.ts 38`，非 review 其他合 1265；`fn.ge80 29/30`、`fn.applyRowMax 160/200`、`fn.max 100`、`src.platform 3891/4000`、`src.shared 2659/2712`、`src.maxFile 598/600`、`tests.maxSpec 922/1000`、`scripts.lines 7404/8000`，与设计基线一致。
- 影响：按 46–71（row-kit 21–30）实施时上界 1506 已越过 1500 硬门；此时不能再声称「目标 ≤1495、硬 1500」可行，必须事先减面/DCR。按 35–57 则上界 1492，仅 8 行余量，row-kit 若写到 10 行或 rows/review 到 172 行即破 1495 目标/逼近 1500。估算本身是预测（可接受），但两个互斥子账 + 错误合计数是实锤文档错误，且影响「能否在硬门内落地」的判断。
- 最小修正（推荐）：统一采用 v24:89 的子账（row-kit 5–8 + deep-run 包装 5–8，其他 35–57），删除 v24:55 的「row-kit 21–30 / 其他 46–71」；把 v24:55 改写成「1265（既有非 review）+ 138–170（review 新文件）+ 35–57（其他增量）= 1438–1492；上界仅余 8 行，Slice 1 首提交若 AST >1495 即先压 wiring≤10 或减面，>1500 停 DCR」；G0-10 已要求 AST 实跑 + R01，保留。

### M5（中，实锤＋需验证）`createCuratorModelPort` 改为恒返回对象后，`merge-aux`/`rows/merge.ts` 的「无 llm」判定未写，可能把 merge 的 aux 从不可用误报为可用

- 规范位置：v24:106「`createCuratorModelPort(config,llm)` 返回 `{available():boolean; complete(input, route:ModelRoute):Promise<...>; completeLegacy(input):Promise<...>}`」；v24:110「`merge-aux` 显式 `readGovernanceRoute(config)` 放在既有 `try` 内（`merge-aux.ts:30` 起）后调 `complete(input,route)`（只读；读路由失败按既有读复核失败处理，不留暂存提案/不写）；`rows/merge.ts` 为调用方」；v24:224「merge.ts 0–3」；矩阵「merge 不管 / 非 skip 不回归」。
- 源码实锤：现 `platform/curator-model.ts:14-23` 在 `streamOf(llm)===undefined` 时返回 `undefined`；`platform/merge-aux.ts:19-22` 依赖 `const model = createCuratorModelPort(config, llm); if (model === undefined) return undefined`；`rows/merge.ts:25` `available: () => createMergeAuxModelPort(host.config, ctx.get('llm')) !== undefined`，`:27-28` 在 live 为 undefined 时回答 `{ok:false, reason:'AUX_UNAVAILABLE: merge aux model is not configured'}`。新工厂不再返回 `undefined`（无 llm 时对象仍在，只是 `available()` 为 false），若 merge-aux 仅按 v24:110 加 `readGovernanceRoute` + `complete(input,route)` 而不加 `available()` 判定，则 `createMergeAuxModelPort` 恒非 undefined：`rows/merge.ts` 的 `available()` 恒 true，没有 llm 时 merge 仍尝试 aux 并走 `complete` 失败/抛错，改变现网「无 llm 时 merge aux unavailable、不阻塞 merge」的既有语义。此处属 off/legacy 旧行为回归风险。
- 最小修正：在 v24:110 补写：`createMergeAuxModelPort` 先 `if (!model.available()) return undefined`（保留现签名 `MergeAuxModelPortLike | undefined` 与 `rows/merge.ts` 的 `available()`/AUX_UNAVAILABLE 分支），再走既有 `readGovernanceRoute` + `complete`；`rows/merge.ts` 可保持 0–3 行不变。G0-11 加两例：无 llm × merge（aux available=false、merge 正常走确定性/报告路径）；有 llm × route 读抛错（既有失败语义、不留提案/不写）。同时 `commands.ts:405-406` 的旧 `createCuratorModelPort(...)===undefined` 分支随 condense 迁出一起删除（`CondenseService` 改用 `model.available()`），避免留下死判断。
- 需验证：实现后无 llm 的 merge 路径；当前契约缺口（工厂返回值删除 `| undefined` 而调用方仍按 `undefined` 判）是实锤。

## 低（不阻塞；建议同版清掉）

- **L1 平台溢出兜底未计 shared 余量**：v24:225 平台上界 4007 > 4000，兜底为「`merge-aux` 展示/格式化移 shared（−5–8）+ `view-degrade` 压缩（−2–4）」。shared 余量仅 53，新 shared 子账已占 32–50；若再移入 5–8 行，shared 可达 37–58，可能越过 2712。建议在兜底句中写明「移入前先按 shared 实跑余量判定；若 shared 也将溢出，则减面或停 DCR，不静默破 2712」。另平台毛增 77–113 扣 commands（−5..+8）与 routes（−4..0）的算式上界为 118、下界 69，与所写 68–116 略有出入；统一重算一次即可。
- **L2 `first-run-deferred`/任意旧 `lastSummary` 的跳过行**：COPY:197「上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`…无计数→仅 skip 句」。现 `client/models/curator.ts:78-86` 对 `first-run-deferred` 返回本地化句、对未知串原样返回、对空/undefined 返回 `—`；v24 未写「无计数」如何判定（`countsOfSummary(lastSummary)===null`？）以及此时是否仍保留 `first-run-deferred` 旧行为。建议明写：`counts=countsOfSummary(lastSummary)`；`counts!==null` → skip 句 + `·` + 既有五组 t；否则仅 skip 句；非 skip 路径完全保留现 `plainCuratorSummary` 三态（含 `first-run-deferred`）。并在 G0-11 加「skip 后 lastSummary 为 `run:` 串 / 旧 `dry-run:` 串 / `first-run-deferred` / 空」四例。
- **L3 `readGovernanceRoute` 旧回落应按 key 独立**：v24:224「缺/空/非字符串→默认」未写逐键独立还是任一坏即双双默认。现 `platform/curator-model.ts:19-22` 是逐键：`provider` 坏→默认 provider，同时保留合法 `model`；`model` 坏同理。建议明写「逐键：非字符串/空串→该键默认；trim 后空→默认」，保持现网完全等价，并加「provider 坏 + model 合法」「provider 合法 + model 坏」两例；只有 `config.get` 抛错才 `route-unreadable`。
- **L4 `turn-pipeline` 140–180 行与 `fn.max 100`**：G0-10 要求 `fn.ge80 不新增`、`fn.max 100`。v24:89 只把 `createTurnPipeline` 写成导出工厂，未写其内部按函数拆分；若按字面写成一个 140–180 行函数会直接破 `fn.max`。建议明写「turn-pipeline 以模块级小函数（<80 行/个）组合，`createTurnPipeline` 仅装配容器；feed/observe/映射/claim/证据/TTL 各一函数」，避免 Slice 1 返工。同类：`deliverCompletedTurn` 已写拆 precheck/apply<80；`domain/condense/service.ts` 80–120 行也须确保单函数不 ≥80/不 >100。
- **L5 `push` 签名记法**：v24:88 写 `auxQueue.push(..., model:pinned)`（对象字面量式），v24:92 写 `push(plan,turn,messages,model?)`；现 `aux-queue.ts:59` 是 `push(sessionId, plan, turn, messages)`。建议统一为 `push(sessionId, plan, turn, messages, model?)` 与 `createAuxQueue({...readWhitelist})`，避免实现时位置参数错位；`deliverAuxReview` 参数同步加 `model`、`readWhitelist`。

## 实锤（本轮亲核，v24 成立项）

- 哈希/HEAD：两份 sha256 与任务书一致；仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- **shared summary（v24:137/224）成立**：`domain/curator/run.ts:139-141` 现 `summaryOf(report)` 返回字符串 `run:`/`dry-run:` 五计数；`:251` 是 `lastSummary` 唯一写点；`:249-254` 的 `userState` 在 dry-run 时不写 state（`persistPassReport:171` 的 `dryRun ? {} : ...` + meta 为空），因此 lastSummary 实际只会是 `run:` 旧值或 `first-run-deferred`，`countsOfSummary` 额外解析 `dry-run:` 是纯兼容、无害。`client/models/curator.ts:78-86` 现 `plainCuratorSummary` 只解析 `^run:`、其余原样、undefined/'' 为 `—`；搬 `countsOfSummary` 后保留三态即可满足「8 语不回归」。`run.ts`/`commands.ts`/`client` 均 import shared 在 R01 内（`verify-structure.mjs:72-84`：shared 只允许 shared，domain 可 shared，platform 可 shared，client 可 shared）。`curator report` 返回信封 `{runId,artifactId,resultRef,report}`（`service.ts:267-282`），`curator run` 结果有 `.report` 与 `.llm`（`:406-428`）；两行取 `value.report`/`envelope.report` 可行，L3 已在 R64 提过，v24 COPY:197 已写「不输出整段 JSON envelope」。`curator.run` 路由 `routes.ts:499` 原样返回 service 结果，`normalizeCuratorRun` 可取到 `llm/message`；`ResultCard` 按 `llm.op/reason/route` 10 key 本地化可行。`CuratorReport.llm` 现无 `skipped`（`report.ts:99`），按 v24 扩联合可行；`llmReviewEnabled` 与 `llm` 可并存。
- **`lastRunDegraded`（v24:72/224/231，COPY:144）成立**：`service.view()` 返回内层 payload（`service.ts:587-606`）；`parseJsonObject` 对 `[]`/坏 JSON/空串→null，`{}`→对象；真实写入 `lastValue` 恒含 `at`（`:488`）。故「lastRaw 非 null 且（非对象/`{}`/无数字 `at`）→lastRun null+lastRunDegraded:true；无 raw→null 无标记」可判且不影响旧有效值。`client/models/review.ts:22-28` 现 `normalizeReview(data)` 取 `data.view.lastRun` 与 `data.feedback`，拆成 `(view: ReviewViewOk, feedback)` 后可读内层 `lastRunDegraded`；`Review.tsx:33-52` 现 findings=0 走 `lastRunPresent` 两态、`上次复核` 由 `lastRunAt` 决定（degraded 时 undefined→`—`），按 v24 加 `lastRunDegraded` 局部句与 findings>0 的 `role=status` 可落地；`feedbackDegraded` 在 `ReviewViewData` 外层、`normalizeReview` 拆参，绕开 TS 只窄化 `view` 不窄化 `data` 的问题成立。`routes.ts:233` overview 调 `view?.()?.findings`，degraded 返回无 `findings` 的对象自然得 `null`，与现 catch 等价；`routes.ts:376` 原样透传内层，`safeReviewView` 包在 domain（`safe-review-view.ts`）并归 rows 暴露的 `evolutionReview.view` 即可。
- **feed（v24:78/79/81/89/G0-13）主要部分成立**：`platform/tool-events.ts:409-425` `normalizeSessionFeedEvent` 返回 `{kind,data}`，`rows/review.ts:194-226` 现网全部读 `data.*`（`data.turn/message/name/id/arguments/reason/source`），`user-message` 的 source 在 `data.source`、id 在 `data.id`；v24 的 `data.message?.source ?? data.source`/`data.message?.id ?? data.id` 是兼容性冗余、现网路径落在 `data.source`/`data.id`，可行。`isReviewNotice` 读 `message.source.kind/form/summary`（`domain/review/model.ts:124-129`），domain 从 `data.source` 构造 `{id,source}` 调它是可行的；claim 传 `turn=peek()?.turn ?? 0` 与现网 `rows/review.ts:190` 等价。`tool-call` 映射（name/id??callId/arguments??input??args）、`tool-result` 整条 data、`skill_manage||skill` 信号、turn-end 删态、无态合成 turn 均与现网 `rows/review.ts:201-225` 一致，`TurnState` 字段可覆盖 `TurnAccumulator`+route；`domain/review/turn-accumulator-store.ts` 现 35 行、仅 rows 与一处测试引用，迁 pipeline 可行。`runSessionJob` 纯编排入 `domain/review/deep-run.ts` 由 rows 注入 runner，domain 不 import jobs，符合 R01（domain 不允许 jobs）。
- **写门挂载/归属（v24:99-102）协议成立**：rc5 `tools/src/events.ts:18` `tools/pre-execute` waterfall `(exec, next)`；`contracts.ts:249-262` 字段是 `exec.name`/`exec.arguments`/`exec.agent`；`Agent.session` 存在（`core/agent/src/runtime-types.ts:195`）；`pipeline.ts:314-333` 先 waterfall 后 `ask`/approval，deny 的 `reason`/`info` 落错误；`PreToolDecision.deny` 可用。aux 内工具经 `platform/review-aux.ts:106-133` 的 `platformTools.execute({agent})` 走 root 工具管道，能命中 root listener，由 ALS 的 pinned/UNKNOWN 覆盖 `lastUsed`；因此 `currentReviewModel`/UNKNOWN 设计可成立。`sessionProjections.getProjections(session,['modelSelection'])` 的 wire 为 `{lastUsed,next}`（rc5 `session-projection/src/index.ts:561-579`、`core/agent/src/model-selection.ts:73-93`），`lastUsed` 字段正确；`session.requestHeader()` 返回 `EpochHeader`，路由在 `.config.provider/model`（`core/session/src/types.ts:241-252`）正确。`runtime.ts:51-62` 的 try 起点与 `provide('evolution',host)` 位置允许在 provide 前 attach；失败 throw 使 runtime row 不 provide、其余 row `inject:['evolution']` 不激活，与「相关功能未启动」一致（可观察性以 Loader/Error 为准，v24 已写）。
- **`readGovernanceRoute` 旧回落（v24:110/224）方向成立**：现 `platform/curator-model.ts:19-22` 对缺/空/非字符串回落 `deepseek-official/deepseek-v4-pro`，`config.get` 可抛；v24 保留回落、只把读抛映射为 `route-unreadable`，使 off legacy 与 on 默认 route 都不再回归（R64 M4 的修法正确）。`merge-aux.ts:19-31` 调 port 只读、`rows/merge.ts` 构造 aux，`completeLegacy`/`merge-aux`/off legacy 的具体落点可写；`rows/curator.ts:37-44` 每次 `host.config` 重建、`rows/curator.ts:66-71` 自动 tick 预读在 catch 外需修（v24:138 已点名），与现源码相符。
- **预算基线（本轮亲跑 AST）**：`src.rows 1492/1500`、`src.platform 3891/4000`、`src.shared 2659/2712`、`src.domain 18928/30000`、`src.client 8192/10000`、`fn.ge80 29/30`、`fn.over100 0/0`、`fn.applyRowMax 160/200`、`fn.max 100`、`src.maxFile 598/600`、`tests.maxSpec 922/1000`、`scripts.lines 7404/8000`；`rows/review.ts` 非空 227、`row-kit.ts` 183、`runtime.ts` 147、`curator.ts` 74、`merge.ts` 38，非 review 其他合 1265；`platform/routes.ts` 590 非空/605 总行、`domain/review/service.ts` 573/600。`verify-budget` scanner=typescript-ast 用 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 退出 0。

## 替代/更优解

- M1/M2 是母稿文本同步问题：以「正文唯一规范 + COPY 逐字母稿」为准，把 COPY:101/91 按正文改；建议加一个可执行的 COPY↔design 关键句对照测试（G0-15 已有逐字断言，把这两句纳入），避免下轮再漂。
- M3 推荐采用「claim 归 domain、inserted 归 rows 交付」的所有权切分（最小改动、与现网 insert/ack 结构一致），并在 `auto-delivery` deps 里明确 `injectNotice` 是 turnEnd 的 inject 交付回调而非 claim 回调；比「全部 noticeEvent 归 domain」更少搬动（后者需把 agent.inject 能力注入 domain，违反 rows 才持有 agents 的现状）。
- M4 建议把预算写成「基线 + 文件级终值/增量」的两列表，并只保留一套合计；在首提交把 AST 输出粘进审计，任何上界超线即停 DCR，不用「约」掩盖超线。
- M5 建议 `createCuratorModelPort` 返回类型仍可为 `| undefined`（无 llm 即 undefined）或在 v24 明写所有调用方必须用 `available()`；前者对现网调用方（merge-aux）零语义迁移，后者就补 `if (!model.available()) return undefined`。二选一写死，别留「新工厂恒对象 + 旧调用方 ===undefined」的错配。

## 仍成立（v24 已闭合，无需再改）

- feed 归一化边界 `{kind,data}` 与 domain 单点映射/claim（M1 之外）；`noticeEvent(sessionId,{kind,message:{id,source},turn})` 三参形；`routeUnknown` 粘性 / 任一非法 assistant source→model-unknown；`audited` 最先、`not-foreground` 静默不记诊断、非 completed 先于 readWhitelist 直接既有 turnEnd、未审计不 claim；`off-by-switch` 独立分支；`skip` 不调 turnEnd/不结算 notice；`allow` turnEnd 后重读白名单 TOCTOU + ack(false)；`off` 旧 aux 无 pinned 用 current()、有 pinned 用 pinned。
- `lastRunDegraded` 内层 `ReviewViewOk`、生产者 `service.view()`、六/七例、`normalizeReview(view,feedback)` 拆参、`Review.tsx` findings=0/>0、`上次复核 —`、`safeReviewView` 包整个 view、overview degraded→null；`feedbackDegraded` 外层 + 局部句；`reportDegraded` 四态（无 reportRunId 正常空态、有 reportRunId 但 null/抛错降级）。
- `shared/curator-summary.ts` 本地结构不 import domain；`summaryOf` 保留旧机器串、`countsOfSummary` 解析旧 `run:`/`dry-run:`、`curatorSummaryText` 五项中文、`run.ts` import shared、client `plainCuratorSummary` 用 shared 计数、commands 只 import shared；仅 `report.llm?.status==='skipped'` 两行；ResultCard 仅 skip 显本地化句 + 五组统一；`readGovernanceRoute` 默认回落、仅读抛 `route-unreadable`；`runDeep` runner 注入、domain 0 jobs import；`runtime.ts` attach 在 try 内 provide 前；R01 矩阵下 shared/domain/platform/rows/client 依赖合法。
- 写门所有权：`platform/model-policy.ts` 只 deps；root `tools/pre-execute` prepend，approval 后置；`SKILL_ACTIONS` 14 穷举由 G0-3 覆盖；`memory`/`skill_manage` 受管、`skill_manage` 只读三动作放行、其余写拒；`feedback`/`pin`/`unpin` 属写；`current/pending` 不参与归属；`UNKNOWN` 仅 aux 无 pinned 时设置；无 ALS 返回 `undefined`。

## 未验证

- 全部 G0 探针仍未真机：G0-1 projection（root/PTC/aux/子代理/重启）、G0-2 source/retry/混合、G0-3 prepend 两注册顺序/后注册 prepend ask/dispose/attach-failed 可观察、G0-4 ALS 并发/嵌套/旧 aux、G0-5 fresh `remote.models`、G0-6 宽松 schema/坏值不拒载、G0-7 rc5 设置页/q.review 四种 viewStatus/refreshing/readError+degraded 同真、G0-8 --deep/learn/job child 工具面、G0-9 三探针×写门/curator/auto、G0-10 AST+R01 首提交、G0-11 五路径+10 组+merge-aux 无 llm/抛错、G0-12 故障注入/坏 review.last 六例/feedback/report/overview、G0-13 domain feed 深等/claim/inserted 三例/TOCTOU/旧 TurnAccumulatorStore 迁移、G0-14 前台/子代理/job child、G0-15 8 语逐 key/COPY 对齐。
- 真实模型发布硬门（名单内强轮触发 + 名单外弱轮跳过/写拒）、桌面端、8 语母语、390/800、暗色、读屏、rc5 fresh 设置页基线均未验；`curatorProvider/curatorModel` fresh 默认路由目录可见性待 G0-11。
- rows 预算终值、platform 上界是否落 ≤4000、shared 是否 ≤2712、`fn.ge80` 是否仍 29、`ReviewPage/SettingsPage/createReviewPorts` 拆后 ≤100、`domain/review/service.ts ≤600`、`routes.ts ≤600`、`maxFile` 598/600 仍由 `vault/vault.ts` 占（任何新文件/搬移都可能顶破 600，需 Slice 1 首提交 AST 实测）。
- `countsOfSummary` 对 `first-run-deferred`/空/未知串的实际客户端表现；`CuratorReport.llm` 加 `skipped` 后 `report` 持久化与旧 client 兼容；`curator.view` report 四态在真实 routes 下的返回形状与 8 语 DOM。

## 必须修清单（按优先级）

1. **COPY:101**：`仅 busy 阻止` → `仅 busy/refreshing 阻止`；G0-7/G0-15 加 refreshing on→off 不写断言。（M1）
2. **COPY:91**：冲突计数补 `（含 {invalidCount} 个无效配置）`（invalidCount=0 省略），与 COPY:92/165 逐字一致；G0-15 加冲突×坏名单快照。（M2）
3. **v24:78 + v24:81 + G0-13**：写死 notice 所有权——domain feed 仅调 `claimed`；rows 交付路径在 inject 成功时调 `inserted` 恰一次（失败/无 agent 不调）+ ack 恰一次；`rows 不调 noticeEvent` 限定为 listener/claim；同步 `injectNotice` 定义与 G0-13 计数。（M3）
4. **v24:55 与 v24:89**：统一 rows 子账为 35–57（row-kit 5–8、deep-run 包装 5–8），删除「其他 46–71 / row-kit 21–30」；修正合计为 1438–1492 并注明上界仅余 8 行的减面/DCR 触发条件；或若坚持 46–71，则先写「上界 1506 > 1500，Slice 1 前必须减面/DCR」。（M4）
5. **v24:110/224 + G0-11**：补 `merge-aux` 的 `available()`/`undefined` 路径（`if (!model.available()) return undefined`，保留 `rows/merge.ts` 现有 available/AUX_UNAVAILABLE 语义）；G0-11 加「无 llm × merge」「有 llm × route 读抛错」两例；删除 `commands.ts:405-406` 旧 undefined 死分支。（M5）
6. 低项 L1–L5 建议同版清掉（shared 余量兜底、`first-run-deferred` 判定、`readGovernanceRoute` 逐键回落、turn-pipeline 拆函数、`push` 签名统一）。
