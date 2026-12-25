# R43 — 协议 / 可落地性透镜独立评审（v16）

- 评审者：wl15-r43-protocol（全新独立；未读取 `reviews/round-14/` 或 `REVIEW-ROUND-*.md` 的任何内容，不引用他人结论；只读源码与本稿）。
- 待审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v16.md`（实测 sha256=`21e4a15ada1435b97c7cd6eaa318458f982ea84fd26c3a653789dd2651787732`，257 行）；`COPY-DECK.md`（实测 sha256=`2c839a8313797fc5cf720ff6681f9e3030229b7aefffac9e790e1f092e54fcd6`，哈希均一致）。
- 源码基线：仓库 HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`（工作树仅 `audits/model-whitelist/` 文档变更，无产品源码改动）；rc5 源码 HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 方法：逐条对照源码与 `verify-budget.mjs`（只读；加 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 走 AST 扫描）；未跑宿主/浏览器/安装/测试。

## Verdict

**`pass-with-nits`**（高：0；中：0；低：9 条，均为签名/契约措辞与文档精确度层面的非阻塞项，已给出最小修正）。

协议/可落地性主链（audited 秩序、ALS 单实例与跨行访问、唯一 reader/`isReviewActive`、inactive 判据、budget 基线、view 降级与 normalize 拆分、curator/condense 分流）在 v16 已闭合，且关键源码事实与预算基线均经我独立复核成立。无高/中阻塞，不应为下列低项再开一轮修订；建议把 L1–L4 当作实现首日的接口补全与 G0 断言点，L5–L9 作为文档/验收备注。

## 高（阻塞）

无。

## 中（阻塞）

无。

## 低（非阻塞；建议在实现/验收中闭合）

**L1. `deliverCompletedTurn` 的 deps/params 清单缺 `turn` 与 `audited`（唯一一处核心签名不完整）。**
v16 `:81、:84、:89` 声明 `deps={review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`、`deliverCompletedTurn(deps,{sessionId,session,reasonKind,messages,routes})`，但同一段要求"再判 `audited`：false→静默 return"，且 `evaluateDelivery` 需要 `{started,routes,last,foreground,audited,reviewEnabled,reviewMode}`。源码：`ReviewService.turnEnd` 的 `TurnEndInput` 必填 `turn: number`（`domain/review/service.ts:104-110`），`auxQueue.push(sessionId,plan,turn,messages,model?)` 与 `deliverAuxReview` 的 `boundary.turn` 都需要它（`domain/review/aux-queue.ts:7-9,44-46`、`domain/review/aux-delivery.ts:36-41`、现 `rows/review.ts:131-146` 均传 `turn`）；`TurnRoutes` 只有 `{started,routes,last}`，不含 `turn`。`audited` 在 deps/params 中也没有来源（rows listener 已早退，传 `true` 行为等价但会让 §3.2 的 auto-delivery audited 分支成为死代码，G0-14 的 audited=false 只能下沉到 `evaluateDelivery` 单测）。
最小修正：`deliverCompletedTurn(deps,{sessionId,session,turn,reasonKind,messages,turnRoutes,audited})`，deps 增 `isAudited`（rows 注入 `sessionAudited`）或 params 显式带 `audited`；`evaluateDelivery` 收 `{started,routes,last}` 来自 `turnRoutes`。行为不变（rows 先 `sessionAudited` 早退，双重判定为防线）。低：编译器会强制暴露，不影响语义。

**L2. `turn-pipeline` 对外 `observe(ev): void` 与"reducer 输出 `{observe:'noop'|'accumulate'|'take', turn?}`""turn-end→同步 take+删除"三者接口不一致。**
v16 `:78、:89`。`observe` 若返回 `void`，rows listener 在 `turn-end` 拿不到 `TurnRoutes`（唯一来源只能是随后调 `take(sessionId)`）；若 `observe` 内部已 `take+删除`，则再调 `take` 得 `undefined`、routes 丢失。两种读法都能落地，但"唯一规范"应写明一种。
最小修正（推荐后者，改动最小）：明确 `observe(ev): {observe:'noop'|'accumulate'|'take'; turn?:TurnRoutes}`（或直接返回 `TurnRoutes|undefined`），rows 在 `turn-end` 用返回值；`take(sessionId)` 保留给未走 observe 的读取/测试并返回剩余项。配合 G0-1/G0-2/G0-13 断言"混合轮 routes 完整、turn-end 后 map 已删"。

**L3. `UNKNOWN` 哨兵跨 platform↔domain 的类型归属未写明。**
v16 `:91` 把 `UNKNOWN` 放 `domain/review/context.ts`，`:99` 要求 `platform/model-policy.ts` 不 import domain、只采集 `pinned: currentReviewModel()` 后交给 `evaluateToolGate(call)`，`:101` 的 domain gate 又按 `pinned===UNKNOWN` 判别。platform 侧 deps 若要显式类型 `ModelRoute|typeof UNKNOWN|undefined` 就必须 import domain，与 I8 冲突；用 `unknown` 透传则 domain 的 `ToolGateCall.pinned` 需接受 `unknown` 并做结构校验。
最小修正（择一写入 §3.1/§3.3）：(a) 把 `ReviewModel = ModelRoute | typeof UNKNOWN`（或 `'unknown'` 字面量）放 `shared/model-whitelist.ts`（+2–3 行，shared 余 53 行足够）；或 (b) 明文规定 platform 的 `currentReviewModel: () => unknown`、`ToolGateCall.pinned: unknown`，由 domain gate 判别，rows 适配。建议 (a)，类型更窄、G0-4 可断言同实例。低：tsc 会立即暴露。

**L4. "写调用失败"与"冲突"在 `ConfigForm.mutate` 语义下未映射清楚。**
v16 `:161` 同时要求"冲突→`设置已被其他改动更新，请查看最新值后再保存。`"与"写调用失败→`保存失败，请重试。`"。rc5 `ConfigForm.mutate(ops, expectedRevision?)` 返回 `false` 表示"Host refusal **或** skipped writes（冲突/拒绝），`true` 表示接受，传输失败才 reject"（`packages/client/ui-settings/src/client/config-form-types.ts:36-71`；现 `workbench/settings/settings-ops.ts:22-25` 正是 `accepted!==true`→冲突句、`catch`→`saveErrorText`）。若把 Host 因 schema/writable=false 的拒绝也当"写失败"，与"冲突"不可区分。
最小修正：明文"写调用失败=`form.mutate` reject/throw（含回读传输失败）；返回 `false` 一律按冲突/拒绝→冲突句+只读最新已保存块"。低：与既有 `saveFieldAction` 惯例一致即可。

**L5. `ReviewPage` 在 `inactive` 且带缓存旧 payload 时的显示未与现有实现对齐。**
v16 `:74、:163` 称 inactive 时"ReviewPage 保持既有不可用态（不是 error）"。现 `workbench/pages/Review.tsx:28-30` 对 `data===undefined` 才走 Loading/Failure；有缓存旧数据时（`query.ts:104-107` 保留 `status:'ready'` + `data` + `refreshFailure`）第 47 行渲染"刷新失败，仍显示上次读取的内容。"+ 旧统计/发现。即 inactive+缓存 的"既有行为"是"旧内容+刷新失败提示"，不是不可用页。
最小修正：写明"inactive 且 `data!==undefined` → 保留旧内容与既有刷新失败提示（不显示新增 `无法读取复核状态` 错误句）；`data===undefined` → 现有 FailureBlock/LoadingBlock"；或要求短路为不可用态（需新增显式 UI，不建议首版加）。低：文案/行为歧义，不涉及安全或数据。

**L6. 矩阵单条件行与"唯一顺序"在组合条件下不一致（需一句总则）。**
v16 `:80` 顺序为 …→`reviewEnabled===false`→`reviewMode==='inject'`→`started/routes/last`→`state`；`:93` aux 同序（inject 先于 empty/invalid）。因此 `on-empty`/`on-invalid`（非 readError）+`inject` → `requires-aux`；`on-empty`+无 assistant → `model-unknown`。矩阵 `:202`"on；空/坏/非布尔 mode/readError→empty-list/config-invalid/read-error"与 `:203`"inject→requires-aux"是单条件枚举，组合时会与读者直觉冲突（readError 在 auto 被前置为 read-error，不受影响；aux 的 readError 也前置）。
最小修正：在 §3.8 表头加一句"组合条件按 §3.2/§3.4 的判定顺序，矩阵各行只列单条件主结果"。低：§3.2/§3.4 已唯一确定，实现按序即可。

**L7. curator 行的 `available()`/端口必须保持"每次调用时解析 `ctx.get('llm')`"，设计未写明惰性。**
v16 `:106-110` 称 `available()` 只探测 llm、rows 包装 `ctx.get('llm')!==undefined`；源码现 `rows/curator.ts:38-44` 是每次 `complete` 重建端口并 `ctx.get('llm')`，`:66-75` 的 tick 直接调 `service.run()`。若实现改成 apply 时取一次 `llm` 并在缺省时固化为 `available()===false`，则 llm 晚到/重载后 curator 会永久降级为 `NEEDS_LIVE_SESSION`（静默、无白名单诊断），与现状不一致。
最小修正：明文"`available: () => ctx.get('llm')!==undefined`、`complete/completeLegacy` 调用时取 llm（或每次重建端口）"；G0-11 加"curator 行先于/晚于 llm 挂载"一例。低：一行实现约束。

**L8. `platform` 预算预案的"省 ~8–10 行"算术偏乐观（方案本身有安全阀）。**
v16 `:224` 计划值为 `35+24−9+15+5+3−22+2=53` 至 `50+32−9+25+8+6−22+4=94`（已含 routes 净 −9；我核对 3891+53=3944、3891+94=3985）。预案"把 `feedbackViewOf` 的 try 并入 routes 侧、view-degrade 只留 report 包装"意味着 `feedbackViewOf` 体（现 11 非空行）回到 routes：相对计划 routes 从 −9 变约 +2（+11），view-degrade 从 24–32 降到约 12–20（−12 左右），**净省约 0–8 行而非 8–10**；若实测 >4000，该预案未必够。安全阀"仍 >4000 停下 DCR"仍在，可接受。
最小修正：把"省 ~8–10 行"改为"约 0–8 行；触发后实测，仍 >4000 即停下 DCR"；或预案改为直接削 `review-aux`/`merge-aux` 增量（≤6 行）。低：只是预案描述精确度，不改架构（且当前 3944–3985 本身在 4000 内）。

**L9. 占位符/分隔符两处自相矛盾的小措辞。**
v16 `:131` 先写"`{disallowed}`=`provider/model` 以 `、` 连接"，后写"列表连接符按语言目录（非中文不用 `、`）"；固定中文模板直接内嵌 `{disallowed}`，非中文 locale 若翻译模板仍经同一 join 会保留 `、`。另"`{savedNames}`=只读行前 3 名+`还有 {m} 个`"未限定 `m>0` 才追加（恰 3 个时不应出现"还有 0 个"）。
最小修正：`{disallowed}` 定义改为"按语言目录连接符连接（zh 用 `、`）"；`{savedNames}` 写明"超过 3 个时追加 `还有 {m} 个`（m=总数−3）"；`{savedNamesFull}` 重名消歧规则保持"重名时以 `provider/model` 显示"。低：文案/格式，逐字快照在 G0-15/COPY 侧兜底。

## 实锤（我独立核对成立；均 path:line）

1. **audited 秩序的源码前提成立**：现 listener 是 `sessionAudited` 早退（`rows/review.ts:175`）后才 `normalizeSessionFeedEvent`（`:176`）；`createSessionAuditedProbe` 在 `tool-events.ts:315-345`，scoped 时要求 `ctx.tools.get(name, agent)` 暴露 `FAMILY_MODEL_TOOL_NAMES=['memory','skill_manage','skill_search','skill']`（`:26,317-331`）——保留 sessionScoped 是 chat preset 工具面的硬约束。`sweepDeadSessions`+`get('agents')` 现位于 `rows/review.ts:180-181`，迁 rows 薄适配器成立。`normalizeSessionFeedEvent` 映射 `turn/start|user/message|assistant/message|tool/call|tool/result|turn/end`（`tool-events.ts:407-422`）。
2. **轮次路由只看 assistant source 成立**：`agent.ts:548-568` 在工具批次前 append `assistant/message`，`source:{provider,model,...}` → `createAssistantMessage` 归一为 `{kind:'model',...}`（`message.ts:285-296`）；失败重试走 retry/attempt 不落 assistant。`lastUsed` 在 `modelSelection` 投影为 `{lastUsed: ModelSelection|null, pending}`（`model-selection.ts:26-33,97-102`），`sessionProjections.getProjections(session, keys)` 存在（`session-projection/src/index.ts:561`），`Session.requestHeader(): EpochHeader|undefined`（`session.ts:189`）且 `EpochHeader.config` 含 provider/model（`types.ts:241-243`）。`Agent.session` 可用（`exec.agent?.session`，`tools/src/contracts.ts:256-262`）。
3. **prepend/deny 协议成立**：`tools/pre-execute` waterfall 的 prepend 走 `unshift`（LIFO，`vendor/cordis/src/events.ts:318-326`）；auto-review 先例 `packages/experimental/auto-review/src/index.ts:745-785` 先 `next()` 或等待后 `next()`，非 allow 的 downstream 原样返回（`:777-783`）。`PreToolDecision.deny={kind:'deny',reason,info?:ToolErrorInfo}`（`tools/src/contracts.ts:473-485`），`ToolErrorInfo={name,code,reason?}`（`:376-381`）与 v16 的 `info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}` 完全吻合；`exec.name`/`exec.arguments`/`exec.agent` 字段名成立（`:256-262`）。
4. **`isReviewActive` 判据成立**：Cordis `reflect.get(name, strict=true)` 对未提供或提供 fiber 非 ACTIVE 返回 `undefined`（`vendor/cordis/src/reflect.ts:280-289`），`provide` 的 disposer 从 store 删除（`:344-346`）；`liveConfigPort.get` 按 `entries` 的 `options.id` 找行、**不看行 enabled**（`rows/row-kit.ts:93-98,114-122`），故"entries 保留旧 review 配置但行 disabled"是真实场景，`safeGet(ctx)('evolutionReview')!==undefined` 正是必要且充分的活跃判据（跨 sibling row 共享 root isolate，`:333-335`）。
5. **inactive 判据成立**：`serviceOf` 对 undefined/null/unavailable 抛 `OpError('SERVICE_UNAVAILABLE')`（`platform/op-kit.ts:79-82`），`review.view` 用它取 `evolutionReview`（`routes.ts:376`）；业务错误经信封到客户端成 `{kind:'refused',code}`（`client/core/transport.ts:188-194`），路由未注册/请求 404 成 `{kind:'notFound',status}` 无 code（`:124,137,212`）；路由注册是 effect-scoped（`routes.ts:590-604`），runtime 行关闭→注销、attach-failed 抛错→从未注册（`rows/runtime.ts:143` 在 try 内、`:145-149` rethrow）。`query.ts:86-107` 证实 `refreshing`/`refreshFailure`/缓存旧 `data` 语义与 v16 §3.1 一致；`q.review` 无轮询（客户端只有 invalidate/显式 refresh），把 `refreshing` 视为 loading 不会长期禁用控件。
6. **`review.view` 降级面成立**：`service.ts:587-593` 先 `settings()`→`analyze()`→`states()`→`home.read(getMeta('review.last'))`→`parseJsonObject`；`parseJsonObject` 自捕获（`:160-166`），坏 JSON→`lastRun:null` 不抛、不降级成立；`settings/analyze/states/home.read` 均可抛，`safeReviewView` 包整个 `review.view()` 必要。`routes.ts:231-236` overview 本已 try/catch→`reviewFindings:null`，与"degraded→null"等价。
7. **curator/condense 事实成立**：`rows/curator.ts:66-75` 的自动 tick 把 `readCuratorSettings(host.config)` 放在 `catch` 外（必须修，v16 §3.4 已指出）；`#nominate` 的 `model.complete` 在 try/catch 内（`domain/curator/service.ts:299-321`）；`createCuratorModelPort` 50 行、每次 `complete` 读 `curatorProvider/Model`（`platform/curator-model.ts`）；`CuratorStatusData.reportRunId?` 存在（`shared/contract.ts:110`），`status()` 与 `report()` 分离；`SERVICE_NAMES` 在 `routes.ts:180`，`feedbackViewOf` 在 `routes.ts:336-347`。
8. **配置写入原语成立**：`unsetOp`/`saveOps`（`client/models/params.ts:240-249`）、`CONFIG_INVALIDATE.review=['params','review','overview']`（`:305-313`，含 `review` tag，可刷新 `q.review`）、`ConfigForm.mutate(ops, expectedRevision?)` 支持带 revision 的原子多 op（`ui-settings/src/client/config-form-types.ts:36-71`）⇒ "保存带 draftRevision / 安全顺序 set mode=false 后 unset list / 冲突回读" 都有现成原语。
9. **预算基线逐项实测一致**（`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 输出 PASS，scanner=typescript-ast）：shared 2659/2712（余 53）、domain 18928/30000（余 11072）、platform 3891/4000（余 109）、rows 1492/1500（余 8）、client 8192/10000（余 1808）、maxFile 598/600、fn.ge80 29/30、fn.over100 0、fn.applyRowMax 160/200、scripts 7404/8000、tests.maxSpec 922/1000。与 v16 §2 `:55` 完全一致。注意：**默认不带 `--typescript` 运行时本仓库报 `CANNOT-DECIDE`（typescript 未装在仓内 node_modules）**；G0-10 必须写明用 `--typescript <rc5>/node_modules/typescript`（或安装 typescript）实跑。
10. **既有实现细节与 v16 引述吻合**：`Review.tsx:28-31,39-47`（先 loading/failed 再 `normalizeReview(data)`，缓存旧数据时显示"刷新失败，仍显示上次读取的内容。"）；`ReviewPage` 函数 85 行（14–98）、整文件 112 行；`rows/review.ts` 234 行/227 非空；`routes.ts` 590 非空；`service.ts` 573 非空；`feedbackViewOf` 11 非空行；`rows/curator.ts` 76 行。

## 需验证（G0/实现时；不能只靠文档）

- **R34 TS6 窄化与 `{...base, whitelist}` 判别联合 spread**：v16 引用的"实测"我未复跑；`Review.tsx` 拆参 `normalizeReview(view: ReviewViewOk, feedback)` 后，rows 侧 `const base = safeReviewView(() => review.view()); return { ...base, whitelist }` 是否通过 strict TS6，需 G0-10 的 tsc 实跑（若失败，最小改法：按 `base.degraded===true` 分支对象字面量，不用 spread union）。
- **`ctx.get('sessionProjections')` 在真实 rc5 profile 的可用性**：`sessionProjections` 为 Context 服务（`session-projection/src/index.ts:33,294-302`），我未在宿主实跑；G0-1 projection 必测 `readLastUsed` 取到 `lastUsed`、`lastUsed:null` 回退 `requestHeader()`、两者皆无→`model-unknown`。
- **行上下文上的 `ctx.on` 真注册/prepend 与 dispose**：`RowContext.on?` 为新增可选字段；现有 `attachToolEvents` 对 `ctx.on` 缺失静默（`tool-events.ts:363-366`），故不能以"现 listener 在工作"推断；G0-3 必须断言"监听器真注册、prepend 生效、dispose 后不再拦、attach-failed 可观察"。
- **`UNKNOWN` 哨兵与 `ctx.get('llm')` 惰性**（L3/L7）由 G0-4/G0-11 断言。
- **inactive 在真实宿主的三条路径**（review 行 disabled→SERVICE_UNAVAILABLE；runtime 行关闭→notFound；attach-failed→notFound）与 `refreshFailure` 缓存组合，G0-7/G0-9 实跑。
- **预算增量与 fallback**：只核了基线；新增行数、rows≤1470、platform≤4000、fn.ge80≤30 须实现时 AST 实测（G0-10）。

## 替代 / 更优解（仅就低项给最小方案，不主张改架构）

- L1：把 `turn` 并入 `TurnRoutes`（`{started,routes,last,turn}`）可让 listener 只传一个 `turnRoutes` 对象，同时解决 L2 的"turn-end 取回"——`observe(ev): TurnRoutes|undefined`（仅 turn-end 返回）；`take` 可删除或降为私有。比"void observe + 另调 take"更少歧义。
- L3：`shared/model-whitelist.ts` 同时放 `ModelRoute`、`WhitelistReader`（纯结构类型）、`ReviewModel` 判别联合；domain 的 `UNKNOWN` 作为 `ReviewModel` 的 `'unknown'` 字面量导出，platform 不用 import domain 也能类型化 deps。
- L8：预案优先削 `model-policy` 的 attach 检查辅助（可移入 rows 闭包）而非把 `feedbackViewOf` 搬回 routes；保持"实测 >4000 停下 DCR"的硬阀。
- L9：`{disallowed}` 不在模板里写死连接符，改为"先按 locale 连接后整体代入 `{disallowed}`"，一处定义同时满足固定中文模板与 8 语。

## 仍成立（v16 的关键不变量在源码上站得住）

- I1 off 的"仅可读且 mode 字面 false/undefined 才 off"与 `liveConfigPort` 行为一致；off 走 legacy 不预读 settings、不记白名单诊断可落地（`readWhitelist` 只读 `review.*` 两键且自捕获）。
- I3/I4 的路由归属、`pinned===UNKNOWN`、lastUsed→requestHeader、prepend deny 早于 approval/ask（非 prepend 后置；prepend 间 LIFO 已在 §2/I4 写明为 G0-3 边界，不虚称绝对第一）；`ToolErrorInfo` 形状吻合。
- I5 五场景：全键 readError fail-closed、on-empty/on-invalid 拒写、`isReviewActive()===false → off`（即使 entries 保留配置）在 Cordis strict get + liveConfigPort 上均成立，且 G0-9 三探针能真区分。
- I8 "platform 不 import domain" 目前仓库成立（`platform/*.ts` 无 `../domain/` import；rows/runtime 可同时 import 两侧做装配）；`domain` 已有 `node:async_hooks` 先例（`domain/skills/edit-round.ts:10`），`domain/review/context.ts` 不违反结构。
- "四处 reader"落点清楚：`rows/review.ts`（auto/aux/view 共用一个 `createWhitelistReader(ctx,config)`）、`rows/runtime.ts` 写门、`rows/curator.ts` gate；`readWhitelist(reader)` 为唯一解析入口，不出现 `readWhitelist(config)`。
- curator/condense：`available()` 先于 gate、`complete(input,route)` 必填 route、`completeLegacy` 只在 off/legacy 路径、`merge-aux` 显式 route 放既有 try 内、`evolutionCondense` 为唯一新增服务键且由 `rows/curator` 同 row 提供（`inject:['evolution']`，`rows/curator.ts:29,45-48`）→ "condense 依赖 curator 行可用"的披露与源码一致。
- 10 组 op×reason、`reportRunId===''` 视为无报告、`readError>degraded`、`normalizeReview(view,feedback)`、旧 aux 无 pinned→UNKNOWN、`reviewEnabled=false` 走 off-by-switch 不记 skip——文本自洽，无发现相互冲突的硬声明（组合条件见 L6）。

## 未验证（明确不在本轮结论内）

- COPY-DECK 与正文的逐字一致性、8 语翻译与 `{disallowed}` 实际分隔、UI 文案/母语审查（非本透镜；我仅核了 COPY-DECK 哈希）。
- 真实宿主行为：route 未注册时客户端失败种类、`refreshing` 时序、诊断页 JSON 白话、`Curator.tsx`/`Review.tsx` 实际渲染；G0-1..15 全部未跑——本报告只确认"设计可落地/契约自洽"，不确认"实现已通过"。
- `CuratorService` 方法清单（v16 `:117`）逐方法对照、`createReviewPorts` 98/100 现值的函数行数（我只跑了汇总预算，未单独打印该函数）。
- 性能/并发：ALS 在 aux 工具批次、PTC 嵌套、`--deep`/job child 的传播，只有 G0-4/G0-8 能定论。
- 我未读 `REVIEW-ROUND-14.md`/`reviews/round-14/*`，因此"上一轮各条是否已修"不在本报告断言范围；本报告只按 v16 文本 + 源码独立判断。

## 必须修清单

- 高：无。
- 中：无。
- **无阻塞必须修项。** 非阻塞建议修（实现首日一并做，不需要为它们再升版）：L1（补 `turn`/`audited`、合并 `TurnRoutes.turn`）、L2（`observe` 返回 `TurnRoutes|undefined` 或写明 turn-end 由 `take` 取）、L3（`ReviewModel`/`UNKNOWN` 类型归属）、L4（mutate `false`=冲突/拒绝、throw=写失败）、L5（inactive+缓存 的 ReviewPage 行为）、L6（矩阵总则）、L7（`ctx.get('llm')` 惰性）、L8（预案算术措辞）、L9（占位符/分隔符措辞）。以上均不改变 §1.2 机制、I1–I8 与任何安全/降级边界。

## 裁决

**`pass-with-nits`**：v16 在协议/可落地性透镜下无高/中阻塞；9 条低项均为签名/措辞/验收备注层面的非阻塞精确化。通过前不要求为本报告再修订；若作者顺手补 L1–L4，可在实现同 commit 或 G0 记录中体现，不必重开三位评审。
