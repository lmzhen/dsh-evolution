# R32 · 架构 / 长期最优 / 反屎山 独立评审（v12）

- 评审对象：`MODEL-WHITELIST-DESIGN.v12.md` sha256 `de321645e7221fe2b56f72d3fa41fec51abf1eace53317b88f49b99e1a7b3d9b`；配套 `COPY-DECK.md` sha256 `445b8b9321dc4ef185a03ebb88cb5420a6ae0ec9a6152ca9dcf5a8ae942055b8`（均实测一致）。
- 源码：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 方法：只读读码 + `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json`（exit 0，AST 可用）。未跑宿主/浏览器/安装/实现，未引用任何他人结论。
- 透镜：架构 / 长期最优 / 反屎山；只看本文件能自证的源码事实。

## Verdict

**changes-required**（无高阻塞；3 项中阻塞：核心降级层归属与预算不闭合、平台预算账自相矛盾并漏文件、aux pinned 契约自相矛盾；另 6 项低）。

方向本身成立（单快照、domain gate、ALS 归属、反馈/整理局部降级、curator 治理路由与 `route-unreadable` 拆分都是对的），但 v12 作为"唯一规范正文"在三个必须落码的接缝上仍两说/算错；按裁决规则不能 pass/pass-with-nits。三处都是文本级最小修正，不需要推翻设计。

## 高

无。

## 中

### M1 `safeReviewView` 无所有者、无签名、无预算行，且覆盖范围可能漏掉 `view()` 的其余读取

- 证据（设计）：v12 L72 是全文唯一给出行为的地方——"`safeReviewView` 包 settings+analyze 全组装；失败→最小降级内层；rows 包 `whitelistView(...)`"；L222 G0-12 把"view 组装失败→safeReviewView/degraded"列为硬探针。但 L215 的完整文件清单里**没有任何文件拥有 `safeReviewView`**：`platform/view-safe.ts` 被限定为"`feedbackViewOf`/`curator.view report` 的 try/catch 安全包装；不 import domain"（L215），`rows/review` 只"接线"，§3/§4 没有它的所属层、签名、返回值与行数预算。
- 证据（源码）：`domain/review/service.ts:586-606` 的 `view()` 依次做 `this.settings()`（588）、`this.analyze()`（589）、`findingsOf`（590）、`this.states()`（591）、`this.#host.home.read((reader) => reader.getMeta('review.last'))`（592）、`parseJsonObject`（593）；`rows/review.ts:119` 直接 `view: () => review.view()`；`service.ts:122` `export type ReviewView = ReviewViewPayload`。若 `safeReviewView` 只包 settings+analyze（L72 字面），`states()`/`getMeta` 任一抛错仍会让整个 `review.view` 失败退出、无降级内层，与 L72/L161/L222 的"复核视图暂不可用"承诺不一致；若"全组装"意为包整个 `view()`，则它与 `ReviewService.view()` 的边界（返回类型已是并集、谁负责构造 degraded）必须写明。
- 为什么中：这不是实现细节，是 G0-12 的核心 fail-closed 降级路径由谁构造；且 `rows` 实测 `1492/1500`（见 M2），目标 ≤1490 意味着还要净减 ≥2 行，而 L216 已把 row 新增接线记为 43–65 行——再把 `safeReviewView` 放 rows 会把 only-54 分支直接顶爆；放 platform 则 `view-safe.ts` 已声明"不 import domain"、且平台余量本身不闭合（M2）。三个位置都未定，规范无法直接落码。
- 最小修正：明确归属与签名，例如 `domain/review/view-safe.ts`（或 `ReviewService` 内部）`safeReviewView(read: () => ReviewView): ReviewView`，**包住整个 `view()`**（或在文中显式列出 `states()`/`getMeta` 不抛的既有契约并保留）；rows 只加 `safeReviewView(() => review.view())` 一行/闭包、再接 `whitelistView`；把该文件与增行数写进 §3/§4 文件清单与预算。推荐放 domain：domain 18928/30000 余量充足，rows 是硬瓶颈，routes 590/600 不能再吃。

### M2 预算"闭合"不成立：平台账按设计自身数字就算不平，rows 算术多处对不上，且有平台改动文件未入账

- 实测基线（本次 verify-budget，AST）：rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598（`vault/vault.ts`）、fn.ge80 29/30、`ReviewPage` 函数 85 行、`createReviewPorts` 98 行、`SettingsPage` 80 行、scripts 7404/8000、tests.maxSpec 922/1000。v12 L55/L216 的基线数大体属实，问题在**增量**。
- 平台（余 109）账对不上（v12 L216）：设计自己列的零件是 35–50（model-policy）+ 30–45（view-safe）+ 15–25（curator-model）+ 5–8（merge-aux）+ 4–6（routes）= **89–134 行**，却写成"净增 +60–100 → 3951–3991"。仅按零件就是 3891+89..134 = **3980–4025**，高值已破 4000；还要加两项设计未入账的改动：
  1. `platform/review-aux.ts`：`createReviewPorts`（`:45-48`）现签名 `(llm, agent, toolsService?)`、当前用 `agent.model?.current?.()`；L95 要 `selection?` 且"用 `selection ?? current()`"，至少 +1–2 行，**该文件不在 L215 平台文件清单**，也不在平台净增里（L216 只写"`createReviewPorts` 保持 ≤100"）。
  2. `platform/commands.ts`：condense 从现有 `runCondenseCommand`（`:402-428`，约 27 行）改成薄壳（L110/L215），应是**净减**约 12–18 行，但也未进账。
  加上后按设计区间仍是 3891 + 71..120 ≈ **3962–4011**；高值仍可能破 4000。"超 4000 停下 DCR/精简 view-safe"只是兜底，不是闭合证明。平台是硬门（verify-budget platform ≤4000），不能以区间下沿当落点。
- rows 算术（L216）：基线 1492。`1492−76+43..65 = 1459..1481`，文中写 1465–1487；`1492−54+43..65 = 1481..1503`，文中写 1472–1499。**"若只迁 54"的最坏值是 1503，已破硬上限 1500，而不是 1499**；且两条路径下沿都只是"接近/超过目标 1490"（1465 与 1481），"若只迁 54"还到不了 1490。设计确实写了"超 1490 兜底再迁 runDeep/helper 或停下 DCR"，但同一句把 54 方案写成 1472–1499 会误导实现按 54 迁出开工。
- 函数槽：实测 ge80 29/30、SettingsPage=80、ReviewPage=85。L214/L216 要 SettingsPage 持 dirty 做折叠/保存/重置拦截（→≤100，仍占 ge80 槽），又写"优先抽 SettingsLayout ≤90；不新增 ≥80 函数"：若 `SettingsLayout` 在 80–90 且 `SettingsPage` 仍 ≥80，两者都会计入 ge80，变 **30/30**（仍 pass 但零余量，任何别的 ≥80 新函数即超）；只有当 SettingsPage 降到 <80 才保持 29。这不是违规，但"fn.ge80 29/30 不变"不是自动成立，需要点名拆哪个函数、各自预估行数。`ModelWhitelistSection`/controller 全部 <80 只是约束，没有函数清单/预算。
- 最小修正：把平台/rows 估算改成**逐文件增减表**（含 `review-aux.ts`、`commands.ts` 净减、`view-safe.ts` 净增、rows 迁出去向与每处接线行数）；给出最坏值 ≤4000 的落点或明确补偿动作；把 rows 数字改对，删掉"只迁 54 → 1472–1499"（或改成"只迁 54 → 1481–1503，超硬限，故必须迁 ≥76"）；ge80 明确拆 Fun（SettingsLayout / SettingsPage 各自是否 ≥80）。

### M3 aux pinned 契约自相矛盾，且 queue/delivery/ports 三个必改文件不在清单

- 证据（设计）：L92 同一句先写"**`PendingAux.model?`**"，后写"`deliverAuxReview` 入参 `model`/`readWhitelist`（queue 传；**不进 PendingAux**）"——model 到底进不进 `PendingAux` 两说；L88 又写"`auxQueue.push(..., model:pinned)`"，像是对象参数。
- 证据（源码）：`domain/review/aux-queue.ts:7-11` `PendingAux = { plan; turn; messages }`；`:58-61` `push(sessionId, plan, turn, messages)` 是位置参数，flush 时 `deliver({ review, plan, sessionId, turn, messages, get, diagnostics, signal, createPorts })`（`:50`）；`domain/review/aux-delivery.ts:13-23` 入参无 `model`/`readWhitelist`；`platform/review-aux.ts:45` 无 selection 参数；`rows/review.ts:130` `createAuxQueue({ review, signal, get, diagnostics, createPorts: createReviewPorts })` 无 `readWhitelist`。这些文件都不在 L215 文件清单（L215 只列 rows/...、platform/...），L216 平台/rows 预算也未计 `aux-queue.ts`/`aux-delivery.ts`/`review-aux.ts` 的增行。
- 为什么中：I3 的"强轮入队后切弱模型→pinned P；通知按 P"和"旧 aux 无 pinned→UNKNOWN"完全取决于 pinned 被**存进队列项**并一路传到 `deliverAuxReview`→`review.run({modelRoute})`。若按括号"不进 PendingAux"实现，`push` 的第 5 参在入队后即丢失（或只能靠全局变量），强轮入队、执行前切模型时会落到 `current()`/UNKNOWN；若按 `PendingAux.model?` 实现则括号必须删。这不是措辞洁癖，是核心归属不变量。
- 最小修正：写成唯一版本——`PendingAux` 增 `model?: ModelRoute`；`push(sessionId, plan, turn, messages, model?: ModelRoute)`；`deliverAuxReview` 入参增 `model?: ModelRoute` 与 `readWhitelist: () => WhitelistSnapshot`（后者由 `createAuxQueue` deps 闭包注入，**不进 PendingAux**）；`createReviewPorts(llm, agent, tools, selection?: ModelRoute | null)`，`selection ?? agent.model?.current?.()`；把 `domain/review/aux-queue.ts`、`domain/review/aux-delivery.ts`、`platform/review-aux.ts` 列入文件清单与预算。

## 低

- **L1 `normalizeReview` 的并集收窄只说了行为，没说类型签名。** 现有 `client/models/review.ts:22-28` 的 `normalizeReview(data: ReviewViewData)` 直接读 `data.view.lastRun/findings/enabled/mode`；一旦 `ReviewViewData.view` 是 `ReviewViewOk | ReviewViewDegraded`，`Review.tsx` 在外部 `data.view.degraded===true` 短路后，`normalizeReview(data)` 仍以 `ReviewViewData` 传入，tsc 不会因调用点已判而收窄。请把签名写成 `normalizeReview(data: ReviewViewData & { view: ReviewViewOk })`（或 `(view: ReviewViewOk, feedback: FeedbackView[])`），并说明 `feedbackDegraded` 由 `Review.tsx` 读 `data.feedbackDegraded` 还是进 `ReviewModel`。G0-12 tsc 能兜住，但规范应一句话说清。
- **L2 `whitelistFailureReason` 的调用点与分支不实。** L69 宣称"所有调用点使用（auto/aux/记录；不内联三元）"，但 L85 的 auto 分支写的是"否则记 `review-settings-error`"，未说调用 helper；而按其定义，auto/aux 两处都是先排 `readError` 再传 `settingsError=true`，`'config-invalid'` 兜底在所有描述调用点都不可达（工具门用 `evaluateToolGate` 自有 reason；curator 用 `gate` 自有 reason）。要么让 auto catch 也调 `whitelistFailureReason(snapshot, true)` 并说明 `config-invalid` 只是穷尽兜底（或删），要么把 helper 定义收窄为 `read-error | review-settings-error`，避免出现无调用者的分支和"全调用点"的假声明。
- **L3 `off-by-switch` 与非前台顺序两说。** L80 顺序 2（`foreground!==true`）在 3（`reviewEnabled===false`）前；L84 非 off 先判前台、非前台直接静默 return，不读 settings、不调 turnEnd。因此 `on + reviewEnabled=false + 子代理/job child` 不会走 L86 所说"独立分支，走既有 `review.turnEnd`"，也不会被 `disabled×非前台` 同一条测试覆盖。实际行为差异应可证明为零（`service.ts:335-340` 在 `!reviewEnabled` 时只做内存 `mergeDue` 后立即返回、不持久化、无 plan），但 I2/§3.8/L86/L87 要把非前台 disabled 的期望写一致（静默、不调 turnEnd），或把 disabled 判定提到前台之前（会改 I1 语义，不推荐）。
- **L4 `rows/review.ts ≤590（maxFile 硬检查）`（L89）指标写错。** 实测 maxFile 是 `vault/vault.ts` 598/600；`rows/review.ts` 现 227 非空行，改后约 195–216，与 590 无关（按 L216，590/600 指 `platform/routes.ts`）。建议删掉或改为 `platform/routes.ts ≤600`。
- **L5 `overview` 是 `view()` 的未列消费者。** `platform/routes.ts:233` `evolutionReview.view()?.findings` 直接吃 rows 的返回：degraded 时返回 `{degraded:true}`→`findings` undefined→`reviewFindings=null`，与现在抛错被 235 行 catch 成 null 同结果，不算回归；但 L215/L222 没列这个消费点，建议在 G0-12 一并断言或在文中注明。
- **L6 `RowContext` 已有可选 `effect?`。** `rows/row-kit.ts:20-25` 已含 `effect?(execute...)`；L99 写"补可选 `on/effect` 类型"只需补 `on?`（这是无害措辞，顺手改即可）。

## 仍成立 / 做得好的部分（已对源码核过）

1. **nested wire 形状对得上现有契约。** `shared/contract.ts:103-104` 现为 `ReviewViewData { feedback: FeedbackView[]; view: ReviewViewPayload }`，`ReviewViewPayload` 是内层 `{enabled, mode, settings, state, lastRun, findings, quality, warnings, generatedAt}`；v12 的"外层 feedback/feedbackDegraded、内层 view 判别"与现状同构，`feedbackDegraded` 放外层不污染 `FeedbackView[]` 元素，`feedbackViewOf` 在 route 级（`routes.ts:336-347,376`）、view 在 rows 级（`rows/review.ts:119`）的生产者切分与设计一致。`ReviewViewDegraded` 只留 `degraded + whitelist?` 是足够小的。
2. **`rawMode`/`modeOn` 是最小且必要的三态。** `modeOn` 在 `readWhitelist` 内派生并随 Snapshot/View 暴露，RawMode 不进 `WhitelistView`（L71 的 View 字段清单不含 rawMode）；确实需要区分 `mode=true + 坏名单`（true，可点开关直接关）、`mode=false + 坏名单`（false，点开走 enable 校验）、`mode=非布尔`（null，仅恢复默认可写 false），`readError→null`。`evaluateEnable` 只看 `readError/invalidCount/count`，off+合法非空可开、on-invalid/empty/read-error 拒绝，与源码 `liveConfigPort` 原样返回 raw 值（`row-kit.ts:114-122`）相容。
3. **`review-settings-error` 是真实独立的读错面，不是造状态。** `resolveReviewSettings`（`domain/review/service.ts:63-86`）经 `config.get` 读 `reviewEnabled/reviewMode/...` 无捕获；白名单只读 `review.modelWhitelistMode/modelWhitelist` 两键，两者键集不相交，选择性读错可发生；`readError` 与 `settingsError` 互斥优先级（readError 先、settings 后、config-invalid 再）清楚；`evaluateToolGate` 不读 settings，只出现 read-error/config-invalid/empty-list/model-unknown/not-allowed，口径自洽。0/0b/1–6 的 headline 优先级与 `view.degraded` 唯一服务端标记、query 层 `refreshFailure` 不冒充 0b（`client/core/query.ts` 层字段）区分正确。
4. **归因入口核过：** 全仓只有 `domain/review/aux-delivery.ts:36` 调 `review.run`；`/evolution review` 是 `injectReviewPrompt`（`platform/commands.ts:486-495`），不走 `ReviewService.run`，因此"无 ALS→lastUsed→requestHeader"能覆盖手动复核与普通前台/PTC；`--deep`/learn 是 job/提示注入（`commands.ts:248-258`），job child 走自身投影/请求头。`ReviewService.run` 外层 `modelRoute ?? UNKNOWN` 与"只允许 aux 内 pinned/UNKNOWN、无 ALS 返回 undefined 不是 UNKNOWN"（L102）能同时满足旧 aux 运行中开模式 fail-closed 与普通前台写不被误杀。`current()` 不用于归属（`review-aux.ts:48` 的 current 只用于实际执行模型，不用于写门）是正确取舍。
5. **curator/condense 统一到 service+gate 去重正确。** 现状 `createCuratorModelPort` 在工厂期读 config 并内联默认（`platform/curator-model.ts:19-22`），`curator-model.ts` 只有约 50 行；把它拆成"纯 llm 端口 + 唯一 `readGovernanceRoute(config)`（可抛）"、`#nominate`/`condense` 都过必填 gate、`route-unreadable` 与白名单 `read-error` 分开，确实消除了"治理路由读错被误报成白名单配置无效"；`merge-aux` 的 `try` 在 `:26-48`，把 `readGovernanceRoute` 放进去可复用既有失败路径且只读不写；`runCondenseCommand` 现直接建端口/读配置/写（`commands.ts:402-428`），下沉到 `CuratorService.condense` + `CondenseWritePort` 后命令薄壳化是长期最优的去重，不是过度设计（domain 余量 11072 行）。
6. **局部降级分层对。** `feedbackDegraded` 只降反馈区，`reportDegraded` 只降"上次结果"，不把整页/整卡藏掉；`curator.view` 现只返回 `status/suppressed`（`routes.ts:377-393`），`report()` 本可抛（`domain/curator/service.ts:268-282` 的 home.read、#stateRecord），用 `view-safe.ts` 包一层再抽 `llm` 子集方向正确；不新增 DTO/error code（除显式列出的 `CuratorViewData.llm/reportDegraded`）克制。
7. **共享层归属克制。** `ModelRoute` 放 `shared/model-whitelist.ts`（platform 不 import domain，domain/platform/rows/client 可 import)符合现有分层；`WhitelistView/WhitelistEnable/ReviewViewOk/Degraded` 放 shared 与现有 G3 payload 在 `shared/contract.ts` 一致；`platform/model-policy.ts` 的 `call` 为结构化对象、`evaluateToolGate` 由 rows 注入、平台不维护工具名单、不读 config——接缝干净。`UNKNOWN` 由 domain/context 持有、rows 注入 `currentReviewModel`、平台只透传，可行（实现时 `pinned` 入参用 `unknown` 或 shared 的 `ModelRoute | null` 即可，不要让 platform import domain）。
8. **诊断/UI 文案与诊断分层不重造轮子。** `detail` 仍 string + 序列化前截断、`plainWhitelistDiagnostic` 在 client try JSON.parse 回退 raw、`AREA_PLAIN` 加两 area、不扩 `buildRunChecks`（现 `client/models/diagnostics.ts:37` 90 行/ge80 槽），`Diagnostics.tsx` 白话主行+原文次行；复核页不展示"最近跳过"，排查看诊断页，避免再加 lastSkip 状态——这些都在反"状态膨胀"的正确方向。

## 实锤 vs 需验证

**实锤（已读码/实测）**：M1 的所有权缺失与 `view()` 的实际调用序列；M2 的基线实测值、组件区间求和、rows 算术、`createReviewPorts`/`commands.ts` 现状行数与遗漏；M3 的 `PendingAux`/`push`/`deliverAuxReview`/`createReviewPorts`/`createAuxQueue` 现状签名；L1–L6 的源码行号。v12/COPY 两份 sha256 与两个 HEAD 一致。

**需验证（未跑，不能当已过）**：
- `ReviewViewPayload` 改为联合后 tsc 全量是否只影响 `Review.tsx`/`normalizeReview`/`service.ts:122`/`routes.ts:233,376`（本次 grep 到这些消费点；仍需真跑 tsc）。
- `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 在当前 configForms/Zod 版本下能否保存、回读、坏值不拒载、revision 冲突（G0-6）。
- `configEditor.entries()` 在 **review 行被禁用但 profile 中 config 保留** 时是否仍返回 `{id:'review',config:{...}}`：若仍返回，`readWhitelist` 会得 `on`（写门生效）但 UI/复核行不在，用户只能改 profile 或重启用；若返回 []/抛错则按 I5 ⑤ off/on-invalid。设计只写了"读返回 undefined→off"，请把"禁用但 config 保留"加进 G0-9 探针并回写行为。
- fresh profile `remote.models` 可见性（G0-5）、`z.any` 坏值、rc5 `prepend` 顺序与后注册 prepend ask（G0-3）、8 语 key 实计、真实模型发布硬门——设计已列未验，本次未跑，不重复宣称。

## 替代方案 / 推荐

1. **`safeReviewView` 放 domain（推荐）**：`ReviewService.view()` 保持纯同步组装；新增 domain 小函数 `safeReviewView(read: () => ReviewView): ReviewView`（或直接让 `view()` 内 try/catch 返回 degraded），rows 只 `safeReviewView(() => review.view())` 再接 `whitelistView`。理由：domain 余 11k 行、rows 只剩 8 行、platform 只剩 109 且已超算；routes 不碰业务降级。备选是放 `platform/view-safe.ts`，但与"不 import domain"冲突且把平台预算进一步推高，不推荐。
2. **平台预算两级核算**：先做 `model-policy.ts`/`view-safe.ts`/`curator-model.ts` 的逐函数行数探针（或空壳文件占位实测 AST），把 `commands.ts` 净减和 `review-aux.ts` 净增算进去，再冻结；若最坏值仍 >4000，优先压 `view-safe.ts`（合并 feedback/curator/review 三个薄包装为一个文件，减少 import/导出行），不要压 `model-policy.ts` 的错误/诊断路径。不要靠"超 4000 停下 DCR"作为唯一兜底。
3. **aux pinned 用位置参数而不是对象重载**：`push(sessionId, plan, turn, messages, model?)` 与现有 `push` 调用点兼容，`PendingAux` 内保存 `model`；`readWhitelist` 作为 queue deps 闭包，不进每个 PendingAux；`deliverAuxReview` 的 `model` 与 `readWhitelist` 都必传（类型上 `readWhitelist` 必填、`model` 可选）。这样"pinned 随队列入队项"成为类型可见的事实，不再依赖文字。
4. **不推荐**把 auto/aux/tool/curator 合成一个统一状态机：四者数据来源不同（turn routes / queued plan / tool call / governance route），强行抽象会回到"过度的状态机"；继续共享 `readWhitelist`/`evaluateEnable`/`whitelistFailureReason`/`gate` 四个纯函数即可。但 `whitelistFailureReason` 应收窄到真实两态，避免死分支。

## 必须修清单（升 v13 的最小集）

1. **[M1]** 指定 `safeReviewView` 的文件/层/签名/覆盖范围（包整个 `view()` 的 settings+analyze+states+getMeta，或明示排除并保证不抛）；rows 调用方式；写入 §3/§4 文件清单与预算。
2. **[M2]** 平台/rows 改成逐文件增减表：加入 `platform/review-aux.ts`（+2–3）、`platform/commands.ts`（condense 薄壳净减）与 `view-safe.ts` 实际净增；证明最坏值 ≤4000。修正 rows 算式（1492−76+43..65=1459..1481；1492−54+43..65=1481..1503），删/改"只迁 54→1472–1499"；ge80 点名 `SettingsLayout`/`SettingsPage` 谁 ≥80。
3. **[M3]** 统一 aux 契约：`PendingAux.model?`、`push(..., model?)`、`deliverAuxReview({model, readWhitelist})`、`createReviewPorts(..., selection?)`；把 `aux-queue.ts`、`aux-delivery.ts`、`review-aux.ts` 列入清单；删掉"不进 PendingAux"的括号或明确它只指 `readWhitelist`。
4. **[L1–L6，一并改文本即可]** `normalizeReview` 收窄签名与 `feedbackDegraded` 读取方；`whitelistFailureReason` 调用点/死分支；`off-by-switch` 非前台 disabled 期望；`rows/review.ts ≤590` 指标；`overview` 消费点入 G0-12；`RowContext` 只需补 `on?`。
5. **[需验证入 G0]** `review 行禁用但 config 保留` 时 `entries()` 行为（off / on-invalid / on 三种结果对应 UI 与写门），设计文本与探针同步。

（本报告只写此文件；未改设计/源码/其他评审文件。）
