# R25 · 协议 / 可落地性透镜 · 第九轮独立评审（v10）

- 审查对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v10.md`（sha256 `1943b153…f08527d`，实测一致）；配套 `COPY-DECK.md`（sha256 `ab89a676…e74f0623`，实测一致）。
- 审查者：全新子代理 `wl9-r25-protocol`，协议/可落地性透镜；只读，未实现、未跑宿主/浏览器/安装、未写其它文件。
- 源码基线：`D:\dsh\dsh-evolution-1.0` 工作树 HEAD `7befffaa3`（`git status` 仅审计文档改动/未跟踪，无实现代码）；`D:\dsh\_lab\rc5-source` HEAD `42235f12`；`platform-line.json` = `0.3.0-rc.5`。v10 自述设计基线 `0f1257a09` 与当前 HEAD 不同，但工作树源码即 Reviewed 版本（无实现改动）。
- 方法：逐条读源码核对协议声明；运行只读 `node packages/scripts/verify-budget.mjs --json --typescript node_modules/typescript/lib/typescript.js`（AST 部分仍 `cannot-decide`：本地 tsconfig/TS 扫描器报找不到 typescript；字节/行数项有效）。未引用任何他人结论。

## Verdict

**changes-required**（高：0；中：4；低：4）。v10 的 gate 判别联合、port 三方法、`#nominate`/condense 顺序、写门 prepend/ALS、modeOn 三态与恢复默认流程在协议上基本闭合（见"仍成立"）；但冻结稿仍把单文件预算约束记错文件且未给真正逼近 600 行的 `platform/routes.ts` 行预算；`feedback.degraded` 在 wire 上无可用承载形状；`ReviewViewPayload` 判别式没有落到客户端收窄点；设计正文与 COPY-DECK 对 `summaryOf` 是否承载 skip 文案互相矛盾。按规则（无高/中阻塞才通过）不能放行。

## 高（阻塞）

无。

## 中（必须修）

### 中-1（实锤）预算认错约束文件：真正逼近单文件 600 行上限的是 `platform/routes.ts`（590/600 非空行），v10 记成 `rows/review.ts`（227 非空行 / 234 行），且 routes.ts 的两处改动没有行预算或迁出方案

- 证据（verify-budget 实测）：`src.maxFile = vault/vault.ts 598/600`；`source.largest` 前四：`vault/vault.ts 598`、`platform/routes.ts 590`、`domain/review/service.ts 573`、`platform/commands.ts 564`；`src.rows 1492/1500`、`src.shared 2659/2712`、`src.platform 3891/4000`、`src.client 8192/10000`、`tests.maxSpec 922/1000` 与 v10 一致。`rows/review.ts` 实测 227 非空行（234 行），不是 598，也不接近 600。
- v10 声明：第 55 行 "maxFile 598/600（`rows/review.ts`）"；第 88、213 行 "`review.ts` ≤590（maxFile 硬检查）"；第 212 行把 `platform/routes.ts`（feedback 局部降级、`curator.view` llm/reportDegraded）列为改动文件；第 213 行仅说 "platform 余 109（… routes 小改）"。
- 为何是阻塞：`platform/routes.ts:336-347`（`feedbackViewOf` 当前返回数组）与 `:376-393`（`review.view`/`curator.view`）要加两处 try/catch、条件字段与类型；该文件只有 10 个非空行余量到 600。仅 `feedback` 局部降级约 +4–6 行、`curator.view` 取 `svc.report()` 安全子集约 +6–10 行（含局部变量/分支），合计 +10–16 行，极可能触发 `FILE_OVER_600`（`verify-budget.mjs:116-119`），G0-10 必红。即使靠压行侥幸 ≤600，v10 也没有给任何净增行数或结构方案；而 "`rows/review.ts` ≤590" 对 227 行的文件是空约束，保护不到真正危险的文件。另 `domain/review/service.ts` 573/600 要包 ALS（约 +3–6 行），同样没有 ≤600 的跟踪项。
- 最小修正：
  1. 改 §2:55 与 §4:213：实测 maxFile = `vault/vault.ts` 598/600（本次不改）；真正受限的是 `platform/routes.ts` 590/600；`rows/review.ts` 227 非空行。
  2. 给 routes.ts 明确结构方案，二选一并在文件清单落地：(a) 把 `feedbackViewOf` 的 fail-soft 包装与 `curator.view` 的安全 `llm/reportDegraded` 组装抽到新的 `platform/view-safe.ts`（或并入 137 行的 `platform/review-aux.ts`），routes.ts 只留薄调用且净增 ≤0–2 行；或 (b) 在 §4 写清每处改动的净增行数与压行后目标，并接受 `routes.ts ≤600` 为硬项。
  3. G0-10 增加断言：`platform/routes.ts ≤600`、`domain/review/service.ts ≤600`，并修正 "maxFile（review.ts）" 的错误描述。

### 中-2（实锤）`feedback.degraded` 的 wire 形状未定义，现有类型/序列化不可承载

- 证据：`shared/contract.ts:96` `FeedbackView` 是单条反馈元素；`:104` `ReviewViewData { feedback: FeedbackView[]; view: ReviewViewPayload }`；`platform/routes.ts:336-347` `feedbackViewOf` 返回 `FeedbackView[]`，`:376` 原样返回；`client/models/review.ts:18,28` `ReviewModel.feedback: readonly FeedbackView[]`、`feedback: data.feedback`；`client/workbench/pages/Review.tsx:41`（`.length`）、`:67`（`.length` / `.map`）。
- v10 声明：第 73 行 "`feedbackViewOf(deps)` 失败→空 feedback + `feedback.degraded:true`（`review.view` 响应局部字段）"；第 212 行 "`shared/contract.ts`（… `FeedbackView.degraded`、… `ReviewData feedback.degraded` …）"。`contract.ts` 没有 `ReviewData` 类型；`feedback` 是 JSON 数组，`JSON.stringify` 不能携带非索引属性 `.degraded`；若按 "`FeedbackView.degraded`" 加在元素上，则变成每条反馈带降级标记，语义错误且空数组时标记消失（恰好失败时是空 feedback）。
- 影响：wire DTO 冻结不了，实现者必须自造形状；`normalizeReview`/ReviewPage 必改但 §4 文件清单（第 212 行）没有 `client/models/review.ts`；G0-12 "feedbackDegraded 各归其位" 没有可断言的字段路径。另 COPY-DECK:? / v10:73 文案 "部分反馈数据读取失败，暂时只显示部分内容" 与设计 "空 feedback" 矛盾（见低-4）。
- 最小修正：在 §3.1/§4 明确写出唯一 wire 形状并同步客户端与 G0-12。推荐二选一并全篇统一：
  - 方案 A（改动最小、不破坏现有消费者）：`ReviewViewData` 增同级 `feedbackDegraded?: true`，`feedback` 仍为 `FeedbackView[]`（失败返回 `[]` + `feedbackDegraded:true`）；`normalizeReview` 透传 `feedbackDegraded`；ReviewPage 反馈区据此显示提示。
  - 方案 B（若坚持 `feedback.degraded`）：`ReviewViewData.feedback: { rows: FeedbackView[]; degraded?: true }`，同步改 `feedbackViewOf`、`normalizeReview`、`Review.tsx:41,67`、类型与测试；文案改为"暂时无法显示反馈数据"或保留部分行。
  - 无论哪种，把 `client/models/review.ts` 加入 §4 文件清单。

### 中-3（实锤）`ReviewViewPayload` 判别式没有落到客户端收窄点：`normalizeReview` 直接解引用 `data.view.*`，`ReviewPage` 在数据检查后立即调用它

- 证据：`client/models/review.ts:22-29` 无守卫读取 `data.view.lastRun / findings / enabled / mode / quality / warnings`；`client/workbench/pages/Review.tsx:28-31` 在 loading/failed 分支之后直接 `const model = normalizeReview(review.snapshot.data)`，此时未看 `degraded`。
- v10 声明：第 72 行 `ReviewViewPayload` 改判别式（正常载荷 | `{degraded:true, whitelist?:…}`）；第 165 行只说 "readError/degraded 时 ReviewPage 短路只显示 0/0b + 重试"；第 226 行把 "`ReviewViewPayload` 判别式对 normalizeReview/tsc" 列为 "需实测"；第 212 行文件清单没有 `client/models/review.ts`。
- 为何是阻塞：`ReviewViewPayload` 变联合后，`normalizeReview(data: ReviewViewData)` 在 `data.view` 上访问正常分支字段会 tsc 报错；`ReviewPage` 若先调用 `normalizeReview` 再判 degraded 会崩（正常分支字段不存在），若先判 degraded 返回，则 `normalizeReview` 的入参仍需收窄（`ReviewViewData` 仍是联合）。这是可从现有源码直接判定的编译期/分支落点问题，不是运行时"需实测"的未知；v10 没有给出 `normalizeReview` 签名或 ReviewPage 收窄位置的方案，按稿实现会卡在 tsc 或把降级载荷送进 `normalizeReview`。
- 最小修正（二选一，写明并落文件清单）：
  - 方案 A：`ReviewPage` 在 `data` 检查后先判 `data.view.degraded === true` → 渲染 0b 文案 + 重试并 return；`normalizeReview` 签名改为只接受正常分支（如 `NormalReviewView`）或内部先判 `'degraded' in view` 返回一个 `degraded:true` 的安全模型；`client/models/review.ts` 入 §4 文件清单与 G0-10/G0-12 断言（`tsc` + 渲染降级页）。
  - 方案 B：保持 `normalizeReview` 签名，内部首行 `if (('degraded' in view) && view.degraded === true) return { degraded:true }`，`ReviewPage` 据 `model.degraded` 短路线；同样要写入设计并补测试。

### 中-4（实锤，文档冲突）`summaryOf` 是否承载 skip 文案：v10 与 COPY-DECK 互相矛盾

- 证据：v10:128 "`plainCuratorSummary` 遇 skip message 原样保留；`summaryOf` 不承担 skip"、"唯一显示载体=`llm.message`"；COPY-DECK:183 "`llm.message` 写入 report 并并入 `run().message`/`summaryOf`"。源码：`domain/curator/run.ts:139-141` `summaryOf` 生成 `run: stale:… archived:…`，`:251` 写入 `lastSummary`；`client/workbench/pages/Curator.tsx:127` "上次结果" 用 `plainCuratorSummary(t, data.lastSummary)`；`client/models/curator.ts:78-86` 只识别 `first-run-deferred` 与 `^run:`。
- 影响：两处都是 v10 冻结规范（v10 自称"单一规范正文重写"）。若按 COPY-DECK 把 skip message 并入 `summaryOf`，`lastSummary` 不再是 `run:…` 格式，`plainCuratorSummary` 走原样返回，与 `curator.view.llm.message` 形成两个显示载体，直接违反 v10"唯一显示载体=`llm.message`"，且 `lastSummary` 的持久化语义/旧数据兼容被改变。若按 v10，COPY-DECK 的 "/`summaryOf`" 是错的实现指令。
- 最小修正（推荐）：改 COPY-DECK:183 为 "`llm.message` 写入 report 并并入 `run().message`；`summaryOf` 保持计数格式，不承载 skip；工作台'上次结果'优先 `curator.view.llm.message`"（与 v10:128、`run.ts:139-141` 一致）。若确实要 `summaryOf` 承载，则必须同步改 v10:128、`plainCuratorSummary`、`lastSummary` 兼容测试与 G0-11，并删掉"唯一显示载体"的表述。

## 低（建议修 / 可选）

### 低-1（实锤，落点含糊）`merge-aux` 的 `readGovernanceRoute` 必须放进 `review()` 的既有 try，否则会逃出 `MergeService` 并在失败时遗留已暂存提案

- 证据：`platform/merge-aux.ts:25-53` 的 try/catch 从 `:30` 开始，仅包住 `model.complete`/解析；`domain/merge/service.ts:360-371` 直接 `await this.#auxModel.review(...)` 无 try/catch，`:366-370` 在 `review.ok === false` 时才 `decide(stagedProposalId,'reject')`；若 `review()` reject，暂存提案不会被撤销，merge 进程抛异常而不是 `AUX_REJECTED`。
- v10:109 只说 "`merge-aux` 显式 `readGovernanceRoute(config)` 后调 `complete(input,route)`（只读；读路由失败→merge aux 读复核失败/按既有失败，不写）"；若实现者把 `readGovernanceRoute` 放进 `createMergeAuxModelPort` 工厂（甚至 `rows/merge.ts:25` 的 `available()`）或 try 之前，读错会从 `available()`/`review()` 逃出，与"按既有失败"不符。
- 最小修正：在 v10:109 明写 "`readGovernanceRoute` 在 `review()` 的既有 `try` 内解析；抛错→`{ok:false,reason}`→`MergeService` 走 AUX_REJECTED 并拒绝暂存提案"；G0-11 增加 "route 读抛错" 断言（提案不残留、merge 不写）。

### 低-2（实锤，源码事实错）§2 "`liveConfigPort.get` 全键抛" 与现源码不符；全键 readError 只能是故障注入态

- 证据：`rows/row-kit.ts:114-132` 的 `get` 经 `entriesOf(configEditor)`（`:93-98`，`entries()` 不存在即 `[]`）与 `nested`（`:100-107`，缺失返回 `undefined`）读取，**对缺失/坏值不抛**；仅当 `configEditor.entries()` 自身抛错才抛。`rows/runtime.ts:51` 的 `config.get('runtime.commands.enabled')` 在 `try`（`:62`）之前，若此读抛错，`:145-148` 的 `runtime.apply-failed` 与内存诊断都不会触发（设计在 G0-12 已单列 "启动期 rows/runtime.ts:51 失败单列"，但 §2:50 仍写 "全键抛（row-kit.ts:105-122）"）。
- 影响：I5/矩阵 "全键 config 读错（readError）" 在现 `liveConfigPort` 下不是自然可达状态（缺键=undefined→off）；G0-12 必须靠注入 throwing config harness 才能测。设计把注入态写成了既有源码行为，事实陈述不实。
- 最小修正：§2:50 改为 "`liveConfigPort.get` 对缺失/坏值返回 undefined，不抛；仅 `entries()` 自身抛错时传播；全键 readError 由 G0-12 故障注入覆盖（非现网自然态）"；保留 startup `:51` 例外说明，并在 G0-12 写明注入 seam（`config` 端口包装或 `entries()` 抛错）与断言。

### 低-3（实锤，归因/诊断语义）`review.settings()` 抛错被归为 `config-invalid`（"模型白名单配置无效"），白名单本身可能完好

- 证据：v10:69 `whitelistFailureReason(snapshot) = snapshot.readError ? 'read-error' : 'config-invalid'`；v10:85 **非 off** 自动交付先 `try review.settings()`，抛错→按 `whitelistFailureReason` 记 skip；v10:92 aux 入口同；v10:167/171 诊断 reason `config-invalid` 的 plain 是 "模型白名单配置无效"；G0-12 明列 "选择性 settings 错"（只有非白名单的 review.* 键读失败，白名单两键可读）。
- 影响：白名单有效、仅其它复核设置读失败时，诊断/文案却让用户修白名单；且 settings 读取在 `evaluateDelivery` 之前，弱轮也会得到 `config-invalid` 而非 `not-allowed`。fail-closed 结果正确，不静默（有诊断），但归因误导。
- 最小修正：任选其一并在 §3.1/§3.2/§3.7/矩阵/G0-12 统一：(a) 新增 skip reason（如 `settings-error`）及专用 plain/8 语（仅自动交付 skip 诊断，不属于 curator 8 条 op×reason）；或 (b) 不改 reason 枚举，但把 `review.settings()` 读取失败归到既有 `auto-review-delivery-failed` 诊断（aux 侧按既有 `aux-review-*`），不冒充白名单配置错误；至少把 plain 改为 "复核配置无法读取（白名单配置未必无效）"。

### 低-4（可选 nit）文案/边界小项

- COPY-DECK 与 v10:73："部分反馈数据读取失败，暂时只显示部分内容。" 但设计是 "空 feedback"；显示为空时"部分内容"不成立。若选方案 A/B 保留部分行则 OK；若返回 `[]` 建议改 "暂时无法显示反馈数据"。
- `Section viewStatus='error'`：初次 `q.review` 查询失败（无旧 payload、无 `whitelist.readError/degraded` 标记）时，v10:74/165 只说 "按 degraded/readError 文案+重试"/"走同 0b/重试"；建议明确无数据时固定用 0b（"复核配置读取失败：无法确认自动复核状态…"）或专用离线句+重试，避免实现者按旧缓存 `readError` 误显示 0。
- `available()`/factory 在 `llm` 缺失或 `streamOf(llm)===undefined` 时是返回 `undefined` 还是 `available()===false` 的对象，v10:105-106 未写死；`#nominate`/condense 已同时处理 `model===undefined || !model.available()`，实现可行，建议一句钉死 "工厂仍在 llm 不可用时返回 undefined；rows 传 undefined" 以免 rows 包装 `ctx.get('llm')!==undefined` 与工厂探测不一致。

## 实锤 / 需验证 划分

- **实锤（我直接对源码/已运行检查）**：中-1（verify-budget 实测 + 行数）；中-2（类型/序列化/消费者）；中-3（`normalizeReview`/`ReviewPage` 无收窄）；中-4（两份冻结文本 + `run.ts`/`Curator.tsx`）；低-1（`merge-aux.ts` try 范围与 `merge/service.ts:360-371` 无 catch）；低-2（`liveConfigPort.get` 不抛 + `runtime.ts:51` 在 try 外）；低-3（三条代码路径与文案）；低-4 的文本冲突。
- **需验证（真机/G0，本次未跑）**：`assistant/message` 的 `message.source.kind==='model'` 包装（我在 `agent-loop/agent.ts:548-555` 核到 `source:{provider,model}` 直接写入 assistant/message；`kind:'model'` 由 `createAssistantMessage` 补，未逐行核到 `message.ts`）；PTC/aux/子代理下 `sessionProjections.getProjections(session, ['modelSelection'])` 的 `lastUsed` 可见性与 `requestHeader()` 回退（G0-1/2）；rows harness 注入 throwing config 的 seam 与 `rows/runtime.ts:51` 启动失败可观察性（G0-12）；`ctx.on(..., {prepend:true})` 经 RowContext 真机注册/释放/attached-failed Loader 日志（G0-3/9）；`ReviewViewPayload` 判别式对 `normalizeReview` 实际 tsc 结果与降级页渲染（本报告为静态推导，未编译）；`curator.view` `svc.report()` 抛错路径与 `reportDegraded` 渲染、自动 tick 真 timer 端到端（G0-11）；fresh 目录下 `deepseek-official/deepseek-v4-pro` 可见性（G0-5/11）；真实模型/桌面/8 语/390/暗色/读屏（发布门，设计已如实列为未验）。

## 仍成立（我已独立核过、不反对）

- **写门落点与 rc5 顺序**：rc5 `core/tools/pipeline.ts:312-340` 先 `ctx.waterfall('tools/pre-execute')`、再 `serviceAsk`（仅 `gate.kind==='ask'`）、再 `checkGuards`，deny 在 `:328-339` 生成 `Error: <reason>` 并保留 `error.info`（`contracts.ts:481-485`）；`exec.name`/`exec.arguments` 与 `contracts.ts:249-262` 一致；Cordis `prepend` 是 `unshift`（`vendor/cordis/src/events.ts:319-327`），非 prepend 已注册监听器在后；auto-review 的 prepend（`experimental/auto-review/src/index.ts:745-785`）先 `await next()` 且对 `downstream.kind!=='allow'` 原样返回，故 gate 在其后注册仍先 deny、在其前注册时 auto-review 会把下游 deny 传出；"后注册 prepend ask 不调 next"确为瀑布盲区，v10 I4/G0-3 如实列为边界、未宣称绝对第一——可接受为外部边界。
- **工具面与 fail-closed 挂载**：`SKILL_ACTIONS` 14 项（`domain/skills/skill-write-service.ts:51`），只读子集 `{inspect,list,review}` 与"其余/未知/缺失/feedback/pin/unpin/extract 皆写"吻合；`memory`/`skill_manage` 工具由 `rows/memory.ts:24`、`rows/skill-authoring.ts:38` 的 `inject=['evolution']` 行注册，runtime 在 `provide('evolution')` 前失败时这两行不会挂载，确实"不出现无门运行"。
- **归属原料**：`modelSelection` 投影确含 `lastUsed`（rc5 `core/agent/src/model-selection.ts:73-91`）且经 `sessionProjections.getProjections` 公共读（`session/session-projection/src/index.ts:561-579`）；`Session.requestHeader()` 存在（`core/session/src/session.ts:189`），`EpochHeader.config` 含 provider/model（`core/session/src/types.ts:241-252`）；`request/header` 仅 initial/resume/change/series 与 design §2 一致。
- **gate/port 顺序**：off→legacy 不读 route；`complete(input,route)` 只吃传入 route；`completeLegacy` 在 `#nominate` 既有 try/catch（当前 `service.ts:299-321`）内读旧 provider/model，抛错降级 `NEEDS_LIVE_SESSION` 可行；全键故障先由 `#settings()`（`service.ts:365-370`）抛、不进入 gate，与"既有失败"一致；condense 原在 `commands.ts:402-428`，改为 service 薄壳并把 gate 放在 readDoc 之后、write 之前，协议可落地。
- **`curator.view`/报告链**：`report()` 读 state/artifact（`service.ts:268-281`）、`runCuratorPass` 透传 `llm`（`run.ts:244`）、`normalizeCuratorRun` 当前不保留 `llm`（`client/models/curator.ts:36-52`），v10 增 `llm/reportDegraded`、`normalizeCuratorRun` 保留 `llm`、`curator.view` 调 `svc.report()` 安全子集是必要且正确的方向；`CuratorViewData` 当前仅 `{status,suppressed}`（`contract.ts:111`、`routes.ts:377-393`）。
- **modeOn/恢复默认/保存回读**：三态（true 直接关、false 走 enable、null 隐藏且只经恢复默认写 false+unset）、`enable` 不看 state、dirty 不含关闭、空=count===0&&invalidCount===0、恢复默认两步顺序（先 mode=false 后 unset）与失败句、回读三结果（一致/不一致/失败）在协议上闭合，与现有 `liveConfigPort`/`configForms` 的 `set/unset/mutate` 能力匹配；`reviewModeDraft` 定义与现有 `drafts`/`settings-ops.ts` 机制一致。
- **预算其余数字**：rows 1492/1500、shared 2659/2712、platform 3891/4000、client 8192/10000、domain 18928/30000、tests.maxSpec 922/1000、`rows/review.ts` 227 非空行均实测吻合；单文件约束问题仅在中-1 所列。

## 替代 / 更优解（与最小修正的关系）

1. 预算（中-1）：首选"把降级组装抽成纯平台 helper"而非在 routes.ts 里压行——`feedbackViewOf` 与 `curator view` 的 report 安全子集都是可单测的纯函数，抽到新 `platform/view-safe.ts`（或 `review-aux.ts` 旁）既让 routes.ts 远离 600 行，又让 G0-12 能在函数级注入失败（无需 HTTP/harness 绕行）。次选：接受 routes.ts 压缩到 ≤600，但必须在 v10 写净增行数并在 G0-10 加断言。
2. `feedback.degraded`（中-2）：推荐方案 A（同级 `feedbackDegraded?: true`）——`feedback` 保持 `FeedbackView[]`，不破坏现有 `normalizeReview`/ReviewPage 的 `.length/.map` 与所有既有视图测试；若团队坚持嵌套 `feedback.degraded`，则必须整体切 `{rows,degraded}` 并把 `normalizeReview`/ReviewPage 纳入文件清单（B）。反对"每条 `FeedbackView` 带 `degraded`"（空数组时标记消失）。
3. `ReviewViewPayload`（中-3）：推荐把"降级判别"放在 page 边界（`ReviewPage` 先窄化，`normalizeReview` 只接受正常载荷或对联合做首行守卫返回 degraded 安全模型）；不要靠 `as` 强转或让 `normalizeReview` 对缺失字段给 `?? []` 兜底（会合成 enabled=false/空态，违反 v10 自己的"不合成"）。
4. settings 读错归因（低-3）：若不想扩 skip reason 枚举/i18n，最小改为"自动交付路径 settings 读错→记既有 `auto-review-delivery-failed` 诊断并清理 accumulators、不调 turnEnd（aux 侧按既有 `aux-review-*` 或 `review.model-whitelist-skip` 仅在白名单快照本身异常时使用）"；这样 `config-invalid` 只表示白名单配置真坏，G0-12 的 "选择性 settings 错" 有独立、真实的断言面。

## 必须修清单（按优先级）

1. [中-1] 修正 v10:55/88/213 预算事实（maxFile = vault/vault.ts 598；真正受限 = platform/routes.ts 590/600；rows/review.ts 227）；给 routes.ts 两处降级改动定结构方案（推荐抽 `platform/view-safe.ts`，routes.ts 净增受控）并加 `routes.ts ≤600`、`domain/review/service.ts ≤600` 的 G0-10 断言。
2. [中-2] 钉死 `feedback.degraded` 的 wire DTO（推荐 `ReviewViewData.feedbackDegraded?: true`）并同步 `contract.ts`、`routes.ts`、`normalizeReview`/`Review.tsx`、文件清单、G0-12。
3. [中-3] 钉死 `ReviewViewPayload` 判别式在 `ReviewPage`/`normalizeReview` 的收窄点与签名；把 `client/models/review.ts` 纳入 §4 与 G0-10/12。
4. [中-4] 统一 v10:128 与 COPY-DECK:183：`summaryOf` 不承载 skip、`lastSummary` 保持 `run:…` 计数格式、"上次结果"优先 `llm.message`。
5. [低-1] v10:109 明写 `readGovernanceRoute` 在 `merge-aux` `review()` 的既有 try 内；G0-11 加 route 读抛错断言（暂存提案被拒、无写）。
6. [低-2] 修正 §2:50 `liveConfigPort.get` 事实；G0-12 写清 throwing-config 注入 seam 与 `rows/runtime.ts:51` 例外。
7. [低-3] `review.settings()` 读错不要归因为 `config-invalid`（独立 reason 或沿用既有交付失败诊断）；同步矩阵/G0-12。
8. [低-4] 文案/边界二处（空 feedback 的"部分内容"措辞；无数据 `viewStatus='error'` 固定文案），随 1–4 一并改。

**结论：本轮不予通过（changes-required）。中-1 与中-2/中-3 是实锤的协议/可落地性缺口，中-4 是两份冻结规范的直接冲突；修完这四项（低项建议同批）后可重拉全新评审。**
