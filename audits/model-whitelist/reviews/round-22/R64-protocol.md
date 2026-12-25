# R64 · 协议/可落地性独立评审（第二十二轮）

- 评审者：wl22-r64-protocol（全新上下文，只读；未改其它文件、未实现、未跑宿主/浏览器/安装；仅只读源码与 `verify-budget --json`）
- 输入：`MODEL-WHITELIST-DESIGN.v23.md`（实测 sha256 `17e4dbd6cd3a9b4c84841be1ed532e9c03c848c268ccb9b63f2ba4c921556ce1`，与任务书一致）；`COPY-DECK.md`（实测 `237156cc12505fe4bd70182a30f3a6ee443f62798f4ef961bc469e43d13361b6`，一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 透镜：协议/可落地性。以下每条均为本轮亲读源码/规范所得；未打开或引用 R61/R62/R63 的结论（仅在写完判断后确认任务书所述旧项方向）。

## Verdict

**changes-required** — 0 高、**5 中（实锤、阻塞）**、5 组低。核心阻塞不是文案口味，而是 v23 新引入/未收口的五处契约矛盾：① `feed` 的 raw 边界形状、`isReviewNotice(raw)` 与 `noticeEvent(raw)` 无法按字面同时成立；② `lastRunDegraded` 的类型在 envelope 外层、生产者却在 `service.view()` 内层，且 `normalizeReview(view, feedback)` 拿不到外层；③ `summaryOf` 改为返回计数对象后，持久化 `lastSummary` 的生产者/8 语消费者断链；④ `readGovernanceRoute` 对缺失/空/非字符串改为抛错，删掉了现网默认回落，破坏 off legacy 与默认治理路由（含 fresh profile）；⑤ COPY 与设计在开关关闭、空规则、冲突计数三处的规范性文字仍互相矛盾。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1（中，实锤）`feed` 的 raw 形状未定义且三处按字面不可能成立：`raw.name` vs `raw.data.name`、`isReviewNotice(raw)`、`noticeEvent(raw)` 无 turn

- 规范位置：v23:78（「`normalizeSessionFeedEvent` 后…`pipeline.feed(sessionId, raw, {isNotice: isReviewNotice(raw)})`」「`rows` 只传平台 raw 与一个布尔 `isNotice`（不映射字段/不造证据/不算 turn）」；`TurnFeedRaw` 为 `{kind, turn?, message?, data?, name?, id?, callId?, arguments?, input?, args?, reason?}`；映射写「user→raw=data；assistant→raw=data.message；tool-call→`name=raw.name, id=raw.id??raw.callId, arguments=raw.arguments??raw.input??raw.args`；tool-result→`data:整条 raw.data`；turn-end→`raw.reason?.kind`、`raw.turn`」；「`opts.isNotice` 时 domain 用 `turn=peek(sessionId)?.turn ?? 0` 调注入的 `noticeEvent(raw)` 并 return」）；v23:81（`noticeEvent?` 无 turn 形参）；v23:89（`createTurnPipeline({now, noticeEvent:(raw)=>void})`、`feed(sessionId, raw: TurnFeedRaw, opts?)`）。
- 源码实锤：
  - `platform/tool-events.ts:407-421`：`normalizeSessionFeedEvent(event)` 只接受平台事件 `{type,data}`，映射成 `{kind, data}`；`data` 才是消息/工具负载。
  - `rows/review.ts:176-218`：现网全部字段都在 `ev.data` 之下：`data.turn`、`data.message`、`data.name`、`data.id`、`data.arguments`、`data.reason`；`tool-result` 证据是 `{role:'tool-result', data}`（整个 `ev.data`）。若按 v23 把平台 raw `{type,data}` 传进 `feed`，则 `raw.kind/name/turn/reason` 全为 `undefined`；若把归一化 `{kind,data}` 传进去，则 `raw.name/turn/reason` 仍为 `undefined`，必须读 `raw.data.*`，与映射文字「`raw.name`/`raw.turn`/`raw.data` 混用」相反。`TurnFeedRaw` 没有 `type` 字段，无法接收真正的平台 raw。
  - `domain/review/model.ts:124-129`：`isReviewNotice(message)` 读 `message.source`；`rows/review.ts:187-189` 现网是从 `data.id` 与 `data.source` 重新构造 `{id, source:{kind,form,summary}}` 再判定。平台 raw 与归一化 `{kind,data}` 的顶层都没有 `source`；`TurnFeedRaw` 也没有 `source` 字段。故 `isReviewNotice(raw)` 恒为 false，所有 review notice 会被当普通 user 消息喂进 chars/messages，claim 永不发生。
  - `domain/review/service.ts:299-306` 与 `model.ts:124-141`：`noticeEvent` 的 `claimed` 折叠依赖 `event.turn` 写入 `notice.turn`，这是 inject 通知窗口在本轮完成时结算的依据（现网 `rows/review.ts:190` 传 `turn: acc.turn`）。v23 注入签名是 `noticeEvent:(raw)=>void`，domain 算出的 `turn` 没有出口；rows 的闭包也拿不到（除非反向读 pipeline，设计未写）。若 claimed.turn 恒缺失/为 null，通知窗口无法正确结算，违反 G0-13「claim 恰一次、窗口/债务」与 I2 `off`/`on` 共用行为。
- 最小修正（推荐 A）：把边界写死为归一化事件 `{kind, data}`，rows 在 `normalizeSessionFeedEvent` 后原样传 `ev`，不做任何字段映射；domain 映射全部从 `raw.data` 取：user←`raw.data`、assistant←`raw.data.message`、tool-call←`raw.data.{name,id??callId,arguments??input??args}`、tool-result←`raw.data`、turn-end←`raw.data.{turn,reason}`。`isNotice` 由 domain 导出一个纯函数 `isReviewNoticeEvent(ev)`（内部按 `rows:187-189` 同规则从 `ev.kind==='user-message'` 的 `ev.data.id/source` 构造 `NoticeMessage` 调 `isReviewNotice`），rows 仍只传布尔；或直接让 `feed` 只收 `ev`，由 pipeline 内部调该纯函数，rows 连布尔都不算。`noticeEvent` 形参改为 `(raw, turn)`，或由 `feed` 返回 `{state, notice?:{raw,turn}}` 交 caller claim；G0-13 断言 `claimed.turn === peek().turn`，并加 raw 平台事件→归一化→claim 的端到端 fixture。B（不推荐）：保留平台 raw，则 `TurnFeedRaw` 必须含 `{type,data}` 并全部改读 `raw.data`，且 `source` 仍无处放。
- 需验证：仅「按 G0-13 实现后 notice.turn/claim 是否结算」；契约矛盾本身是实锤（读规范+源码即可复现），非实现猜测。

### M2（中，实锤）`lastRunDegraded` 生产者在内层 `service.view()`、类型却挂在 `ReviewViewData` 外层，客户端的 `normalizeReview(view, feedback)` 结构性拿不到

- 规范位置：v23:72「`ReviewViewData { feedback; feedbackDegraded?; view: ReviewViewPayload }`；`view` 内层 `ReviewViewPayload = ReviewViewOk | ReviewViewDegraded`；`ReviewViewOk`=既有内层字段 + `whitelist?`」「`Review.tsx` … `normalizeReview(data.view, data.feedback)` 签名只接 `ReviewViewOk`+`feedback`」；v23:224 文件表「`shared/contract.ts` … **`ReviewViewData.lastRunDegraded?: true`**」「`domain/review/service.ts` +8–12（… bad `review.last` 生产者：raw 非空且 parseJsonObject(raw)===null→`lastRun:null,lastRunDegraded:true`…）」；v23:231 G0-12「`lastRunDegraded`（service.view() 生产者）」；COPY:144「`review.view()` 生产 `lastRunDegraded:true`」。
- 源码实锤：
  - `domain/review/service.ts:122`：`export type ReviewView = ReviewViewPayload`；`:587-606` 的 `view()` 返回 `ReviewViewPayload`（内层），不是 `ReviewViewData`。
  - `platform/routes.ts:376`：`case 'review.view': return { feedback: feedbackViewOf(deps), view: serviceOf<{view(): ReviewViewPayload}>(...).view() } satisfies ReviewViewData`；路由没有把内层字段提升到外层。
  - `client/models/review.ts:22-28`：现 `normalizeReview(data: ReviewViewData)` 读 `data.view.lastRun`；v23 改成 `normalizeReview(view: ReviewViewOk, feedback)` 后只拿到内层。
- 矛盾：若字段按 v23:224 放外层，`service.view()`（返回内层）无法产出、`routes.ts:376` 也没写提升；若按 v23:224/231/COPY:144 由 `service.view()` 产出，则它只能在内层 `ReviewViewPayload`，但 §3.1 的 wire 形状没有列它、外层类型又声明了一份，`normalizeReview` 不接收外层 `data`，`Review.tsx` 即便读 `data.lastRunDegraded` 也没有规范说明。两端都按字面写必然 TS 越界或字段丢失，坏 JSON 仍落「还没有复核记录」假空态（R62 M2 原问题只修了生产者一半）。
- 最小修正（推荐 A）：把 `lastRunDegraded?: true` 放进 `ReviewViewOk`（内层 `ReviewViewPayload`，`ReviewViewDegraded` 不要求）；`service.view()` 按 v23 判坏后在内层返回；`routes.ts` 原样透传；`normalizeReview(view, feedback)` 把 `lastRunDegraded` 拷进 `ReviewModel`（`lastRunDegraded:true`，`lastRunPresent` 不参与判定）；`Review.tsx` 用 `model.lastRunDegraded` 显示局部句；删除 §4 的 `ReviewViewData.lastRunDegraded`。B：外层放字段，则明确 `routes.ts` 从 `service.view()` 提升并让 `Review.tsx` 在 `normalizeReview` 之前/之外读取；同步 §3.1、§4、COPY:144、G0-12。G0-12 断言 raw 非空坏 JSON→内层/外层唯一位置的 `lastRunDegraded:true`、`degraded` 非真、白名单不受影响，且客户端 DOM 显示局部句。
- 需验证：G0-12 真机/单测；字段位置矛盾是实锤。

### M3（中，实锤）`summaryOf` 改为计数对象并从 `run.ts` 移出后，`lastSummary` 的字符串生产/8 语消费契约断链

- 规范位置：v23:116「`lastSummary` 口径不变」；v23:137「`shared/curator-summary.ts` 导出 `summaryOf(report)`（**五项计数对象**）、`curatorSummaryText(report)`=`待处理 {stale} 个、…`（本地化摘要，**不用 `run: stale:...` 机器串**）；domain `run.ts` 与 `commands.ts` 都 import shared；`plainCuratorSummary` 复用同一计数；…非 skip 的 report/run 输出不回归；`summaryOf` 从 domain run.ts 移出」；v23:224「`domain/curator/run.ts`（移除 summaryOf，改 import shared；不双实现）」「`client/models/curator.ts`（plainCuratorSummary 复用 shared 计数）」。
- 源码实锤：
  - `domain/curator/run.ts:139-140` 现私有 `summaryOf(report)` 返回**字符串** `run: stale:N archived:N pending:N consolidated:N failed:N`（dry-run 前缀 `dry-run:`），`:251` 唯一消费是写 `lastSummary: summaryOf(report)`；`shared/contract.ts:105` 与 `domain/curator/service.ts` 的 `CuratorStateData.lastSummary: string | null` 是持久化字符串。
  - `client/models/curator.ts:78-86` `plainCuratorSummary(t, summary: string|undefined)` 仅对 `^run:` 解析五数并用 `t('过期 {stale} · 归档 …')` 本地化，其余原样返回；`Curator.tsx:127` 直接影响「上次结果」。
- 矛盾：v23 要求 `summaryOf` 返回对象且从 `run.ts` 移除（不再有机器串生产者），但 `lastSummary` 仍是 `string|null`，且 `plainCuratorSummary` 只有字符串入口。三条路都未被规范闭合：① 写 `curatorSummaryText(report)`（中文）→ `plainCuratorSummary` 不匹配 `^run:` 原样返回，7 个非中文语言「上次结果」变中文，违反 8 语与「非 skip 不回归」；② 写 `JSON.stringify(summaryOf(report))` → 类型虽 string 但客户端不解析、旧 `run:` 持久值兼容未写；③ 在 `run.ts` 保留一份旧 `run:` 拼串 → 与「移除 summaryOf / 不双实现」冲突，且 shared 里的 `summaryOf` 对 `lastSummary` 无用。另 `summaryOf(report)` 若按字面 import `CuratorReport` 会违反 R01（`shared` 只允许 import shared，`packages/scripts/verify-structure.mjs:72` `shared:['shared']`），必须用 shared 内结构 `Pick` 类型。
- 最小修正（推荐 A）：shared 明确定义三条：`summaryOf(report)`（结构 Pick→五数对象）、`curatorSummaryText(report)`（中文 CLI 句，仅 domain 自动 tick/CLI 用）、`curatorSummaryMachine(report)`（旧 `run:`/`dry-run:` 串）；`run.ts:251` 写 `lastSummary: curatorSummaryMachine(report)` 保持持久口径；`plainCuratorSummary` 从 shared 导出的 `countsOfSummary(summary)`（解析 `^run:`/`^dry-run:`，含旧持久值）取数后本地化；`Curator.tsx` 的 skip 首行 `llm.message` 优先原样，计数仍走 `plainCuratorSummary`。B：把 `lastSummary` 改为结构化 `{stale,archived,pending,consolidated,failed}`（contract/state 升版），`normalizeCurator` 兼容旧字符串；这样 `plainCuratorSummary` 直接用对象。同步 G0-11：断言 `run()`/`report()` 返回与 `lastSummary` 持久值、8 语「上次结果」、旧 `run:` 值不回归、非 skip 的 `curator run/report` 输出不回归。
- 需验证：实现与 8 语 DOM；契约缺口是实锤。

### M4（中，实锤＋需验证）`readGovernanceRoute` 对缺失/空/非字符串一律抛错，删除了现网默认回落：off legacy 与 fresh 默认治理路由一起回归

- 规范位置：v23:106「唯一 `readGovernanceRoute(config): ModelRoute`（可抛）」；v23:109「`completeLegacy(input)` 委托 `readGovernanceRoute(config)` 解析旧路径（可抛；由 `#nominate` 既有 try/catch 降级 `NEEDS_LIVE_SESSION`/unavailable）」；v23:115 真值表「on→try `readGovernanceRoute`，抛错→deny route-unreadable」；v23:224「`readGovernanceRoute`：provider/model 非空字符串(trim) 否则抛，route-unreadable」；v23:231 G0-11「默认 route 同源与 fresh 目录可见性（`curatorProvider/curatorModel` E2 none 不在设置卡…或让 `deepseek-official/deepseek-v4-pro` 在模型提供方目录可见）」。
- 源码实锤：`platform/curator-model.ts:19-22` 现网对 `curator.curatorProvider`/`curator.curatorModel` 的 `undefined`/非字符串/空串**静默回落** `deepseek-official`/`deepseek-v4-pro`；`platform/config-schema.ts:127-129` 两键 `z.string().default(...)` 无 `min(1)`（空字符串是合法 schema 值）；`liveConfigPort.get`（`rows/row-kit.ts:114-122`）直接读 `entry.options.config` 的原始字段，不保证把 schema 默认写回。`rows/curator.ts:38-44` 每次以 `host.config` 重建端口，即走这条回落。`curator-provider/model` 为 E2 none，不在设置页，fresh profile 很可能依赖默认回落。
- 后果：按 v23 字面，缺失/空/非字符串即抛，则 (a) **off** 模式 `completeLegacy` 抛错落入 `#nominate` 既有 catch → `NEEDS_LIVE_SESSION`/unavailable，原来能用默认模型跑的整理被降级，违反 I1/行为矩阵「off→legacy 旧行为」；(b) **on** 模式 fresh 配置未显式写两键时 gate 得 `route-unreadable`，G0-11 期望的默认治理路由 `deepseek-official/deepseek-v4-pro` 根本到不了白名单比对；文档又要用户「让默认模型在目录可见」——默认回落已被删，这是自相矛盾。另外 `merge-aux` 在 off 时也显式走 `readGovernanceRoute`（v23:110），同样受影响。
- 最小修正（推荐）：`readGovernanceRoute` 保留现网默认回落：`config.get` 抛错才抛；缺失/非字符串/空串/trim 后为空→`{provider:'deepseek-official',model:'deepseek-v4-pro'}`（与现网逐字一致；可抽常量）；显式非空字符串 trim 后使用。on 模式下默认路由也要过白名单（不在名单→not-allowed，而不是 route-unreadable）。`route-unreadable` 只表示 `config.get` 读抛错。G0-11 增加：未配置/空串/数字两键 × off/on，off 走默认 route 正常、on 用默认 route 判白名单；`config.get` 抛错才 route-unreadable。若产品坚持「缺省即配置错误」，则必须同时改 off legacy（不调用该函数，保留旧内联默认）、fresh 默认可见性叙述、G0-11 与 COPY 的 route-unreadable 文案，并显式升版/DCR，不能保留「off 旧行为/默认 route」声明。

### M5（中，实锤）COPY 与设计三处规范性文字仍互相矛盾，其中两处改变行为（开关可关条件、空名单 reset 可用性）

- 规范位置与矛盾：
  1. **COPY:101**「`modeOn===true`…点开关（关闭）…**仅 busy 阻止**」vs v23:142「仅 busy/refreshing 阻止」、COPY:112「开关 on→off 仅 busy/refreshing 阻止」、v23:74/COPY:140「loading 含 `refreshing===true`（重试中）…禁开关/字段」。`refreshing` 时到底能否关闭模式存在两种规范；允许关闭会在刷新在途时写 `mode=false`，与「不把旧缓存当 ready/冻结全部控件」相抵。母稿（COPY）应统一为「仅 busy/refreshing 阻止」。
  2. **COPY:91**（冲突只读块）计数行 `已保存 {savedCount} 个 · 已选 {n} 个`（`savedCount=count+invalidCount`），无 `（含 {invalidCount} 个无效配置）`；而 v23:161 冲突计数写全 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`，COPY:92（回读不一致）也有括号，COPY:165 明写「普通坏名单 `已保存 {savedCount} 个` 追加 `（含 {invalidCount} 个无效配置）`」。冲突态遇坏名单会少括号，违背用户点名「冲突计数含坏名单括号」。修 COPY:91 补齐并在 G0-15 对冲突×坏名单逐字断言。
  3. **COPY:59**「`没有可清空的模型。` 仅 mode off 且 count===0 且 invalidCount===0 且**无草稿**：按钮禁用旁注」vs v23:149「`modeOn===false` 且空 → 按钮禁用+`没有可清空的模型。`」、v23:152「以上与 panelOpen/草稿是否存在无关（面板打开空草稿同规则）」、COPY:54「panelOpen 空草稿同…禁用」。面板打开且草稿为空（无新增、无坏条目）时，按 COPY:59 不禁用、按设计禁用；前者会让 reset 落到「无空可清」路径。修 COPY:59 为「且草稿为空（含面板打开空草稿）」。
- 说明：三处均为母稿/规范文本实锤，不依赖实现；严重度按「会产生不同可执行行为或计数错误」定中，不按文案口味。
- 最小修正：按上列逐字改 COPY:101/91/59；同步检查 COPY:57/58 与 v23:149/152 的「无草稿」提法统一为「草稿为空」；G0-15 加三组快照（refreshing 点开关、冲突×invalidCount>0 计数、panelOpen 空草稿×off reset）。

## 低（不阻塞；建议同版清掉）

- **L1 readers 归一（成立，补写死）**：rc5 `session-projection/src/index.ts:561-579` `getProjections(subject, keys)` 返回 `values.modelSelection` 为 wire `{lastUsed:{provider,model,reasoningEffort?}|null, next}`（`core/agent/src/model-selection.ts:73-93`），取 `lastUsed` 正确；`core/session/src/session.ts:189` `requestHeader(): EpochHeader|undefined`，路由在 `EpochHeader.config.provider/model`（`core/session/src/types.ts:241-252`），设计取 `.config` 正确。但 `readLastUsed`/`readRequestHeader` 只写「归一 `ModelRoute|null`」，未像 `readGovernanceRoute` 那样写「非空字符串 trim 否则 null」；空串/非字符串进入路由会导致 `model-unknown` 判定不一。建议在 v23:224 与 G0-1/G0-3 明写这两个归一都做 trim+非空校验；并写明 `getProjections`/`requestHeader` 抛错时分别返回 null/undefined，由 `evaluateToolGate` 归 `model-unknown`。
- **L2 shared 摘要的定位**：`curatorSummaryText` 是中文 CLI 句（COPY:197 也写「五项中文摘要」），**不得**被 client 直接用于 8 语界面；client 只应使用 `summaryOf` 计数 + `t()`。建议在 §3.4/COPY 明确「shared 只产中文语义句与计数对象；8 语由 client catalog 负责」，避免实现者把 shared 句直接渲染到非中文页。`summaryOf` 的参数用 shared 内结构 `Pick`，不 import domain `CuratorReport`（R01 shared 只能 import shared）。
- **L3 `curator report` 的取数形状**：`CuratorService.report()` 返回信封 `{runId, artifactId, resultRef, report}`（`domain/curator/service.ts:268-282`），`run()` 结果也有 `.report`（`:406-419`）；两行渲染应统一读 `value.report`（report 对象），不是把信封本身传给 `curatorSummaryText`。建议 G0-11 写死 `curator report` 取 `envelope.report`、`curator run` 取 `result.report`，并断言 skip 时 `report.llm.status==='skipped'`（信封外层没有 llm）。
- **L4 G0-15 的 mode="yes" 跨面快照**：v23:170 与 COPY:130-131、155-157、175-177 现在已一致（Section/ReviewPage=`模式配置异常`；诊断/tool/curator=`config-invalid`/`配置无效`，不再声称同一句），成立。建议 G0-15 明确加一条 `mode="yes"` × {Section 长句, ReviewPage 1a, auto skip plain, tool 英文模板, curator nominate/condense config-invalid} 的逐字快照，防止实现时又合并。
- **L5 预算与旧 store**：本轮只读实跑 `verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`：`src.rows 1492/1500`、`rows/review.ts` 非空 227、`fn.applyRowMax 160/200`、`platform 3891/4000`、`shared 2659/2712`、`domain 18928/30000`、`fn.ge80 29/30`、`src.maxFile 598/600`，与 v23:55 基线一致；v23 已把 1265+115–135+46–71 明确为「基线实测、增量预测」并保留 `Slice 1 首提交实跑 AST+R01`，方向正确。`rows/review` 115–135 仍只是预测（现文件 227 行扣 runDeep 14、listener 59、旧注入内联 20 等后落点需首个 commit 实测）；`domain/review/turn-accumulator-store.ts` 现为 39 行、内部 `Date.now()`、仅 `rows/review.ts:127` 与 `tests/review/aux-queue-concurrency.test.ts:41-53` 引用，删除/迁移与注入时钟测试须按 v23:78/231 执行，G0-13 写「旧 TurnAccumulatorStore 删除迁移」已覆盖。

## 实锤（本轮亲核）

- 哈希与 HEAD：v23/COPY 两份 sha256 与任务书一致；仓库 HEAD `7befffaa3`；rc5 HEAD `42235f12`。
- 预算：上述实际值均为本轮 `verify-budget --json` 亲跑（scanner=typescript-ast，exit 0）。
- 源码逐处：`rows/review.ts:127,163-169,176-218`；`platform/tool-events.ts:407-422`；`domain/review/model.ts:124-141`；`domain/review/service.ts:122,160-166,299-306,587-606`；`domain/curator/run.ts:139-141,251`；`client/models/curator.ts:78-86`；`client/workbench/pages/Curator.tsx:127`；`client/models/review.ts:22-28`；`platform/routes.ts:336-340,376`；`platform/commands.ts:142-153,304-310`；`domain/curator/service.ts:268-282,365-419`；`platform/curator-model.ts:14-22,27-31`；`platform/merge-aux.ts:19-31`；`platform/config-schema.ts:125-130`；`rows/row-kit.ts:93-132`。
- rc5：`session/session-projection/src/index.ts:561-579`；`core/agent/src/model-selection.ts:73-93`；`core/session/src/session.ts:189`；`core/session/src/types.ts:241-252`。
- R01：`packages/scripts/verify-structure.mjs:72-84`（shared 仅 shared；platform 可 platform/shared/kernel；domain 可 domain/shared/kernel/diagnosis）；`platform/commands.ts` 现无 domain import；v23 的 `commands.ts`→shared 与 `run.ts`→shared 方案在 R01 下合法。

## 仍成立（已独立核对）

- **summary 归属方向**：`summaryOf` 下沉 `shared/curator-summary.ts` 解决 R01（platform→shared 合法），`commands.ts` 不 import domain；`curatorSummaryText(report)` 作为 CLI 第二行、`formatResult` 仅非 skip、`curator report`/`run` 两行同源、`llm.status==='skipped'` 判定（非顶层 paused/interval skipped）均与现源码可对接；`report.llm` 类型补 `skipped` 与 `run().message` 改写路径成立（`service.ts:379-433`）。
- **lastRunDegraded 生产者**：v23 已把 `service.view()` 的「raw 非空且 `parseJsonObject(raw)===null`」判坏写死（`parseJsonObject` 现 `:160-166` 对坏 JSON/非对象/数组返回 null，可区分 raw null 与非空坏串），方向已修；剩 M2 的位置/消费链。
- **非布尔 Section/Page vs 诊断/tool**：已从 v22「同一口径」改为 Section/Page `模式配置异常`、诊断/tool `config-invalid/配置无效`；COPY:130-131、155-157、175-177 与 v23:170 一致，不再有 v22 的假声明（G0-15 补快照见 L4）。
- **坏名单括号/空规则/刷新冻结的设计侧**：v23:143、149、152、159、161 的设计侧文字已写全；冲突计数括号在 v23:161 已有（问题只在 COPY:91 未同步）。
- **readers 读面形状**：rc5 投影 wire `{lastUsed,next}` 与 `requestHeader().config` 与 v23 方向一致（L1 为补写死）。
- **G0-12/13/14/15 覆盖**：v23:231 已列坏 review.last 三态、deliver audited true→false discard、TOCTOU、混合合法+非法 source 粘性、audited 非 completed×readError、refreshing 冻结、inactive 三对照等，方向成立；但需在 M1/M2/M3/M4/M5 修正后按新边界重跑。

## 需验证（实现/真机后才知道）

- `feed` 归一化边界按 M1 修正后的端到端 claim/turn/chars/messages 与现网累加器逐字段深等（G0-13）。
- `lastRunDegraded` 内层/外层定稿后的 TS 编译、`normalizeReview` 拆参、ReviewPage 局部句与白名单/降级互不干扰（G0-12）。
- `lastSummary` 新格式的旧持久值兼容与 8 语「上次结果」；`plainCuratorSummary` 复用 shared 计数后非 skip 回归（G0-11）。
- `readGovernanceRoute` 修改后，fresh profile 未配置/空串两键 × off/on 的真实 `config.get` 返回值（profile 是否物化默认）与 G0-11 默认路由可见性（不能只靠 mock `config.get`）。
- `rows/review 115–135`、`rows 1426–1471` 的 AST 实测与 `fn.ge80`/`apply`；旧 `TurnAccumulatorStore` 删除后测试迁移（`tests/review/aux-queue-concurrency.test.ts`）。
- 全部 G0-1..15、8 语母语/390/暗色/读屏、真实模型发布硬门（本轮均未跑）。

## 替代 / 更优解（汇总）

- **M1**：统一 `feed(sessionId, ev:{kind,data}, opts)`，rows 只传 `normalizeSessionFeedEvent` 结果；domain 内完成 raw 映射、notice 判定与 claim；`noticeEvent` 带 turn（或 `feed` 返回 claim 指令）。这样 rows 真正「不映射字段、不造证据、不算 turn」，与预算 115–135 一致。
- **M2**：`lastRunDegraded` 作为内层 view 字段（`ReviewViewOk`），`normalizeReview` 拷入 `ReviewModel`，Review.tsx 只管渲染；避免外层信封加字段却无提升代码。
- **M3**：shared 明确 `summaryOf`（结构对象）+ `curatorSummaryText`（中文 CLI）+ `curatorSummaryMachine`（旧 `run:` 串）/`countsOfSummary`（旧串解析）；持久化 `lastSummary` 不改格式，client 用计数+t() 本地化；无需升 state schema。
- **M4**：`readGovernanceRoute` 保留现网默认回落，仅 `config.get` 抛错触发 route-unreadable；这样 off legacy、merge-aux、fresh 默认路由、G0-11 全部自洽，改动最小。
- **M5**：以 design 行为规则为准修 COPY:101/91/59，并在 G0-15 加逐字快照；不新增实现分支。

## 必须修清单

1. **M1**：定稿 `feed` 的 raw 输入形状为归一化 `{kind,data}`（或完整平台 `{type,data}`，二选一并全文一致），重写 v23:78/89 的 raw 映射；`isNotice`/`isReviewNotice` 改按 `data.id/source` 判定或由 domain 纯函数；`noticeEvent` 传入 `turn`；G0-13 加 fixture。
2. **M2**：把 `lastRunDegraded` 放进 `ReviewViewOk`（或写死外层提升），同步 v23 §3.1/§4/COPY:144、`normalizeReview`/`ReviewModel`/Review.tsx 与 G0-12。
3. **M3**：定义 `summaryOf`（对象）、CLI 句、`lastSummary` 持久串的生产/消费与旧值兼容；`lastSummary` 口径不是「保持不变」一句话可交；G0-11 加 8 语上次结果与非 skip 回归。
4. **M4**：`readGovernanceRoute` 对缺失/空/非字符串恢复默认回落（仅读抛错才抛）；改 v23:106/109/115/224 与 G0-11；加 off/on × 未配置/空串/非字符串 × config.get 抛错用例。
5. **M5**：改 COPY:101「仅 busy/refreshing」、COPY:91 冲突计数补 `（含 {invalidCount} 个无效配置）`、COPY:59「无草稿」改「草稿为空（含面板打开空草稿）」；G0-15 加对应逐字快照。

> 按评审规则：存在中阻塞项，Verdict 为 **changes-required**；上述 5 项修完后需重新拉三位全新独立评审，不以「可后置/不影响首版」放行。
