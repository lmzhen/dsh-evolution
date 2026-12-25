# R17 — 架构 / 长期最优 / 反屎山透镜（第六轮，v7）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v7.md`，实算 sha256 `69545fb0d999d8125cc60fc94abc261b80a1ed392fa582bc7ddf9c33993ae1b0`；配套 `COPY-DECK.md` 实算 `694ea240103f09fa45d7fe9ad635ea6e36d4fae8c98f4c7c57ee2825152ab0ee`；均与任务给定一致。
- 源码基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（相对设计标注的 `0f1257a09` 只改了 `audits/` 设计稿，`packages/` 未变，`git diff --stat 0f1257a09..HEAD` 核对）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`；rc5 Cordis 实现读自 `rc5-source/vendor/cordis/src`（4.2.1）。
- 方法：只读；本人回源码逐条核对 v7 的架构断言；重跑 `verify-budget --json` 复核基线；未跑宿主/浏览器/测试/安装；不引用任何未亲自核过的他人结论。
- **裁决：`changes-required`（0 高 / 3 中 / 6 低）。** v7 的安全门骨架（必填 gate/route、单一 snapshot、prepend、condense 收进 domain、available 先于 gate）方向正确；仍有三处“契约按现设计落不了地、但矩阵已写成已关闭”的中等缺口，核心都是 **readError / skipped 的载体只修到一半**。

## 一、中（阻塞）

### M1 `ReviewService.view()`“总可渲染”只被设计为捕获 `settings()` 失败，`analyze()` 会读同一份配置并再次抛出

- v7 承诺：`review.view()` 总返回可渲染结构，`safeReviewView`“捕获 settings 读取失败 → 降级 view”（`MODEL-WHITELIST-DESIGN.v7.md:28`、`:156`）；`readError` 下 ReviewPage/Section 走优先级 0（`:156-158`）；G0-12 用全键抛错的真实 ConfigPort 走真实 rows/view 断言（`:319`）。
- 源码：`ReviewService.view()` 第一行 `const settings = this.settings()`（`domain/review/service.ts:587-588`），第二行 `const analyzers = this.analyze()`（`:589`）；`analyzeReview` 无条件调用 `analyzerSwitches(deps.config)`（`domain/review/analyzers.ts:184-185`），`analyzerSwitches` 逐项 `config.get`（`:69-82`，`readThreatSettings(config).enabled`、`readFeedbackEnabled(config)`、`bool(...)`，另 `:87` 再读一次）；`analyzerSwitches` 的 `bool` 在 `config` 存在时直接 `config.get`，不 catch（`:68-71`）。`liveConfigPort.get` 在 `configEditor.entries()` 故障时对所有 key 一起抛（`rows/row-kit.ts:109-121`，v7 `:78` 自己确认）。
- 后果：按 v7 的字面最小实现，`safeReviewView` 只包住 `settings()`，随后 `analyze()` 仍会在全键故障下抛出，`review.view` 仍失败，`rows` 根本走不到包 `whitelistView(readWhitelist(...))` 那一步；`whitelist.readError`、优先级 0 文案、Section 冻结全部不可达。G0-12 会把它测出来，但设计当前描述的修法不够，且“总可渲染”是未成立的硬声明。这不是口味问题：R14 M1 的根因（同源多次读取）在 `view()` 里还剩 `analyze()` 这一处。
- 附带（并入本项修）：降级 view 的载体未定义——`ReviewViewPayload` 无 `degraded`/`refreshFailure` 字段（`shared/contract.ts:103`），`refreshFailure` 是客户端查询层字段（`client/core/query.ts:14,106`），`ReviewPage` 只检查 `review.snapshot.refreshFailure`（`client/workbench/pages/Review.tsx:47`），不会检查 payload。若“选择性 settings 故障、snapshot 可读”时 safeReviewView 返回 `enabled=false` 且没有把降级标志送到页面，优先级 3 会显示“自动复核已停用”（`v7:161`），而运行时实际按 `config-invalid` 跳过（`:187`），口径不诚实。该分支在真实 `liveConfigPort` 下不可达（要么全键抛、要么不抛），但设计把它写进了矩阵（`:187`），不能既写进承诺又不给载体。
- **最小修正**：
  1. `safeReviewView` 改为包住**整个** view 组装（`settings` + `analyze` + `states`/`lastRun`），或显式降级分支不调用 `analyze()`（空 findings/quality/warnings 用常量），并写明“降级时跳过 analyzers，因为 `analyzerSwitches` 同样读 ConfigPort”；`domain/review/analyzers.ts:69-82,184-185` 列入 §2 源码事实。
  2. 在 `ReviewViewPayload` 增加显式 `degraded?: true`（必要时 `degradedReason?: 'config'`），`ReviewPage` 在 `degraded` 时显示刷新失败样式/专用提示且不再用合成 `enabled=false` 推导“自动复核已停用”；把该字段与 ReviewPage 分支写进 §6.1/§5.1 文件清单。
  3. G0-12 断言改为：真实 rows 在任意 key 都抛的 ConfigPort 下 `review.view` **不抛**、`view.whitelist.readError===true`、ReviewPage 渲染优先级 0；并单独断言选择性 settings 抛出时 `degraded` 展示。

### M2 curator / condense 的 `readError → skip` 在现契约下不可达；`governanceGate` 的 `route: ModelRoute` 在 readError 下无来源

- v7 矩阵与 §3.4 承诺：全键 config 读取抛错（readError）时“condense/curator gate 拒绝 skip；不写”（`v7:185`、`:193`、`:197-199`）；`governanceGate` 必填且返回 `{allowed:boolean; route:ModelRoute; reason?:string}`（`:137`）；`#nominate`/`condense` 先 `available()` 再 `gate()`（`:138-139`）；`readGovernanceRoute(config):ModelRoute` 是唯一运行期解析（`:137`、`:271`）；`run()` 顶层 `message`/`summaryOf` 并入 skip 文案（`:138`）。
- 源码（按调用顺序）：
  1. 自动 tick 的 `setInterval` 回调第一件事是 `readCuratorSettings(host.config)`（`rows/curator.ts:67-70`）；`readCuratorSettings` 的 `cfgNumber/cfgBool/cfgStrings` 直接 `config.get`，无 try/catch（`domain/curator/settings.ts:70-91`）。全键抛错时 tick 在进入 `service.run()` **之前**就同步抛出（setInterval 回调里的未捕获异常），不会产生任何白名单 skip 诊断/文案。
  2. 手动 `/evolution curator run` 走 `svc.run({ignoreGates:true})`（`platform/commands.ts:306` → `routes.ts:499`），而 `CuratorService.run()` 第一行就是 `const settings = this.#settings()`（`domain/curator/service.ts:365-366`），`#nominate` 在 `:379-380` 才被调用。全键抛错时同样在 `available()`/`gate()` 之前抛出。
  3. `condense` 迁入 domain 后需要 `curatorReviewMaxTokens/TimeoutMs`（现值在 `platform/commands.ts:408-411` 由 `deps.config.get` 读取），来源只能是 `#settings()`；若在 gate 前读，同 (2) 抛出；若在 gate 后读，gate 先要 `route`，而 `readGovernanceRoute(config)` 读的正是同一份抛错的 ConfigPort（`platform/curator-model.ts:14-25` 现于 `complete` 内读 `curator.curatorProvider/curatorModel`）。`governanceGate` 返回类型又强制 `route: ModelRoute`，readError 下没有任何合法来源。
- 后果：fail-closed 本身未破（是抛错，不是放行），但 v7 把“curator gate 拒绝 skip / 可观察”写进了矩阵与 G0-11/G0-12 的叙事，实际不可实现；实现者要么在 rows 里复制一套默认 route 字面量（破坏“默认字面量只在 `readGovernanceRoute`”），要么让 curator 在配置坏时以未捕获错误收场、跳过“已跳过模型挑选”的报告/诊断。G0-12 目前只写“真实 rows/view readError/降级”，没有断言 curator/condense 的 readError，缺陷会漏过。这是典型的“未验证硬声明 + 两个失败语义并存”。
- **最小修正（二选一，推荐 B；不要保留现状）**：
  - **B（推荐，范围诚实、架构最小）**：承认 readError 优先级只属于 review 自动/aux/view/写门；把 curator/condense 在**全键配置不可读**时的行为写成现有 settings 读取失败路径（不声称 skip、不声称白名单诊断），从 `v7:185,193` 的 curator 单元格与 §3.3 相关句删去“curator/condense gate 拒绝 skip”；`rows/curator.ts` 的 `governanceGate` 仍必填，但仅在 whitelist 自身不可读（`readWhitelist` 已 catch）时返回 `{allowed:false, reason:'read-error'}`——真实 liveConfigPort 下该分支属防御性、仅注入桩可达；`governanceGate` 返回类型改为 `{allowed:true; route:ModelRoute} | {allowed:false; route?:ModelRoute; reason:string}`，拒绝文案里 route 缺省用“默认治理模型/未知”并明确，或让 `governanceGate` 自己先把 snapshot 读出、只在非 readError 时解析 route。同步改 G0-11/G0-12 的判据与 §7 措辞。代价：curator 在坏配置下仍可能抛错（与 0.78 既有行为一致），需在 §1.3 写明为外部边界。
  - **A（若坚持全链路同语义）**：让 `readGovernanceRoute(config)` 成为**不会抛**的函数——内部 catch 全键读取失败并返回默认 route（默认字面量仍只在这一处），`rows/curator` 的 gate 先 `readWhitelist(config)`，`readError` 时直接返回 `{allowed:false, route: readGovernanceRoute(config), reason:'read-error'}`；`#nominate`/condense 所需 settings 改为 gate 通过后再读（`run()` 需把 settings 读取移到 gate/readError 判断之后，或捕获 `#settings()` 失败转成同一条 skip 结果），并让 `CuratorRunResult` 在 readError 下也能产出 `llm.message`；G0-12 增真实 rows 的 curator/condense readError 断言。代价：改动面扩到 `CuratorService.run` 的顺序与 `readCuratorSettings` 的错误边界，必须作为显式设计写清，不能一句“先 available 再 gate”带过。

### M3 自动 tick 的 skipped 文案到工作台仍没有服务端→客户端载体（R14 M3 只修了 report/命令侧）

- v7 承诺：“`normalizeCurator` 读取最新 report 的 `llm.message`，工作台‘上次结果’/`ResultCard` 显示；自动 tick 结果通过 report 在 `curator report`/工作台可见（`status()` 不声称含 typed llm）”（`v7:33`、`:141`、`:269`、`:309`）。
- 源码：`curator.view` 返回 `{status, suppressed}`（`platform/routes.ts:377-393`；`shared/contract.ts:109-111`），没有 report/llm 字段；`status.runs[].result` 是 run store 的 result，而 `run.finish` 只写 `llm: llm.status`（字符串）（`domain/curator/service.ts:402-413`），不含 message；`lastSummary` 来自 `summaryOf(report)`，现只拼计数（`domain/curator/run.ts:139-141,251`）。`normalizeCurator(data: CuratorViewData)` 只能收到上述字段（`client/models/curator.ts:54-67`）；`Curator.tsx:127` 的“上次结果”只经 `plainCuratorSummary(t, data.lastSummary)`，而它对 `run:` 开头的串只解析计数并**丢弃其它后缀**（`client/models/curator.ts:78-87`）。`CuratorService.report(runId?)` 服务端可读（`domain/curator/service.ts:267-282`），但 `curator.view` 从未调用它。
- 后果：仅把 `message` 并进 `summaryOf` 并不够（会被 `plainCuratorSummary` 的 `run:` 分支吞掉）；仅写进已持久化 report 也不够（client 看不到）。实现“`normalizeCurator` 读取最新 report 的 `llm.message`”必须新增一个 v7 未声明的 `CuratorViewData` 字段或改 `curator.view`/`status.runs` 载体——这正是 R14 M3 指出的“自动 tick 无 ResultCard、页面不读 report”问题，v7 仍缺契约级定义；且 §6.1/§6.2 的 shared 预算未列这项。`curator report` 命令（`platform/commands.ts:310`）用 `formatResult` 输出整包 JSON（envelope 无顶层 `message`），skip 文案只在 JSON 里混着，不是设计说的“命令输出 message”。
- **最小修正（选一个，写进 §3.4/§6.1/预算与 G0-11）**：
  - 推荐：`CuratorViewData` 增显式 `llm?: { status: 'off'|'ran'|'unavailable'|'skipped'; code?: string; message?: string }`（或 `latestReport?: { llm?: ... }`），`curator.view` 从 `svc.report()?.report.llm` 取最新一条；`normalizeCurator` 只做字段映射，`Curator.tsx` 的“上次结果”在 `llm.message` 存在时显示它（优先于/附于 lastSummary）；`shared/contract.ts`、`platform/routes.ts`、`client/models/curator.ts`、`Curator.tsx`、shared 预算行同步列入。
  - 备选（不推荐但也可闭环）：把 skip 文案作为 `lastSummary` 的结构化字段单独返回（不是塞进 `run:` 串），或让 `plainCuratorSummary` 明确渲染 `lastSummary` 的 `; message=...` 后缀；同时把 `normalizeCurator 读 report` 改为“读 `lastSummary`”，避免两套说法。
  - G0-11 必须断言：自动 tick → 持久化 report/state → `curator.view` → `CuratorPage` 可见跳过文案；手动 run 的 `ResultCard`、`/evolution curator report` 文本、诊断各一条。

## 二、低（不阻塞，建议随修订清掉）

1. **`whitelistView(snapshot, reviewMode, readErrorSnapshot?)` 第三参无名、且与 `snapshot.readError` 重复**（`v7:156`、`:258`），与“所有规则只吃 snapshot / `whitelistView` 全吃 snapshot”（`:98`、`:37`）矛盾。删掉第三参；若确有“settings 读错但 snapshot 可读”的独立 readError 维度，定义清楚类型与来源，否则不要留可选的影子参数。
2. **降级 view 的字段名与客户端已有 `refreshFailure` 混淆**（并入 M1）：`refreshFailure` 是 `query.ts:14,106` 的查询层字段，payload 里没有；`Review.tsx:47` 只看 snapshot 的该字段。不要在 `ReviewViewPayload` 造一个同名不同语义的字段；用 `degraded`（或 `configReadFailed`）。
3. **`createCuratorModelPort(config, llm)` 在 route 必填后 `config` 参数失去用途**：`complete(input, route)` 不再读配置，`available()` 只应判 `llm`（`streamOf`）。要么去掉 `config` 参数，要么写明它不读任何 key；否则实现者容易在构造/`available` 里再读一次配置，readError 下把 `available()` 变成抛错，破坏“model 不可用先于 gate”（`v7:137`、`:271`；`platform/curator-model.ts:14-25`）。
4. **`/evolution condense` 自此依赖 `evolutionCurator` 行**：现值走 `deps.config`/`deps.write`（`platform/commands.ts:405-425`），curator 行缺席也能跑；迁入 `CuratorService.condense` 后若 row 未挂载，`serviceOf('evolutionCurator')` 直接失败（`commands.ts:306` 的既有模式）。标准 all/host 恒含 curator 行，影响小；请在 §1.3/§3.4 明确“condense 随 curator 行关闭”，或保留无 row 时的显式 `NOT_IMPLEMENTED` 说明。
5. **`whitelistFailureReason` 的“唯一归因”口径与实际调用点不一致**：`v7:37` 说 auto/aux/view/tool 全用，但 `evaluateToolGate` 在 `:130` 仍内联 `snapshot.readError ? 'read-error' : 'config-invalid'`；`evaluateDelivery` 在 `:111` 也内联。建议三处都调用 `whitelistFailureReason(snapshot)`（或删掉该函数只留一处），避免以后新增 reason 时漂移。
6. **`attachModelPolicyGate` 伪代码把 `typeof ctx.effect !== 'function'` 的检查放在 `ctx.effect(() => {...})` 回调内**（`v7:129`）：`effect` 缺失时根本进不了回调。应在调用 `ctx.effect` 前后各做结构检查（`effect` 不存在直接抛；`effect` 存在则在回调内检查 `on` 并注册），再按 rc5 实测语义（`vendor/cordis/src/fiber.ts:446,550,564` 同步执行并重抛；见“仍成立”）抛出。另 `auto-delivery` deps 同时有 `review` 与 `ackDelivery`（`v7:112`），而 `ReviewService` 自带 `ackDelivery`（`domain/review/service.ts:310-324`）；保留一个即可，或在设计里写明注入 `ackDelivery` 只为测试可替换且生产必须绑定 `review.ackDelivery`，避免两条 ack 真相。

## 三、仍成立（本人独立核对后确认）

- **模型写入/调用面已穷尽到唯一入口**：全仓 `model.complete(` 仅 `domain/curator/service.ts:300`（#nominate）、`platform/merge-aux.ts:27`（只读复核）、`platform/commands.ts:414`（condense，v7 迁入 service）、`platform/curator-model.ts:14-25`（port 本体）与 `rows/curator.ts:38-43`（惰性包装器）；无其它模型调用。`merge-aux` 的 `review` 只解析 JSON 返回 `{ok, reason}` / `{ok:false, reason}`，不写任何技能/记忆（`platform/merge-aux.ts:23-47`）；merge 命令按用户要求不管，`merge-aux` 显式传 route 只是新 API 的必填接线，不是绕过。condense 迁入 domain、#nominate/condense 共用必填 `governanceGate` 后，除 merge-aux 只读复核外不存在第二个“模型输出直接写回”的独立入口。
- **`available()` 先于 gate 是对的方向，且生产必需**：`rows/curator.ts:38-43` 无论有无 llm 都传 model 包装器，旧 `model===undefined` 在生产不成立（v7 `:80` 已承认）；加 `available()` 并在 `#nominate`/`condense` 先判，能在配置可读的正常路径上把“无 llm”从 `MODEL_WHITELIST` 误报中救出，同时保留 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED` 优先。该结论以 M2 的配置不可读例外为边界。
- **`governanceGate` 必填、`complete(input, route)` 必填、`readGovernanceRoute` 单点解析默认值**：类型上消除了“漏传 gate 默认 allow”“port 内隐藏回退”两个 fail-open 后门；`CuratorService` 现只在 `rows/curator.ts:44` 与 `tests/curator/curator-service.test.ts:20` 构造，测试显式 allow-all stub 的成本可控。`merge-aux` 列入清单、显式传 route 的修法成立（其 `review()` 内若 `readGovernanceRoute` 抛错会被 `catch` 收成 `{ok:false, reason}`，不会写回）。
- **prepend 的 rc5 事实核对通过**：rc5 `vendor/cordis/src/events.ts:318-319` 的 `register` 以 `options.prepend ? 'unshift' : 'push'` 入队；`vendor/cordis/src/pipeline` 无关，实为 `packages/core/tools/src/pipeline.ts:314-320`：先 `waterfall('tools/pre-execute', ...)` 拿 gate，只有 `gate.kind==='ask'` 才 `serviceAsk`，deny 直接返回。auto-review 先例 `packages/experimental/auto-review/src/index.ts:745-785` 在 `:777` 先 `await next()` 再决定 ask，故不会抢跑 deny。I4 的“相对已注册非 prepend 监听器与平台 approval 先 deny”成立；多 prepend 因后注册 unshift 到更前（LIFO），后注册 prepend ask 确能先跑，v7 把它列为 G0-3 实测边界是诚实的；不能再写成绝对第一。
- **attach 失败传播与 runtime fail-closed 成立（前提是 L6 的写法）**：Cordis `fiber.effect` 同步执行 `execute`，同步异常原样重抛给调用者（`vendor/cordis/src/fiber.ts:446,550,564`）；rows/runtime 把 attach 放在 `ctx.provide('evolution', host)`（`rows/runtime.ts:73`）之前，且整个 apply 在 try 内，catch 记 `runtime.apply-failed`、`await home.close()` 再抛（`:146-149`）。因此 attach 抛错 ⇒ runtime apply 失败 ⇒ `evolution` 未提供 ⇒ 依赖它的 memory/skill/curator 行不挂载；不是“无门运行”。`ctx.effect` 缺失时应直接抛（见 L6）。旧宿主忽略第三参不可检测、以最低 rc5 + G0-3 兜底的说法，作为外部边界可接受；附注：`_lab/rc4-clean/vendor/cordis` 也是 4.2.1 且 `events.ts` 同样有 `prepend`，所以“旧宿主忽略第三参”更像对更老 Cordis 的保守假设，未验证，别在文档里写成 rc4 实测事实。
- **单一权威/视图方向成立**：`readWhitelist` 唯一读/解析，`evaluateEnable/evaluateDelivery/evaluateToolGate/evaluateGovernanceRoute/whitelistView` 都吃 snapshot；客户端无 parser、只消费 `ReviewViewPayload.whitelist`；`ModelRoute` 放 `shared/` 后 platform 只 import shared、不 import domain；写门跨行只读 review 配置、不复制规则到 platform；`evaluateToolGate` 每 tool 调一次 `readWhitelist` + 纯函数判断，以当前工具调用量级可接受（R14 判断认同），不建议在根治 readError 前加缓存。
- **预算基线独立复跑一致**（`verify-budget --json --typescript rc5-source/node_modules/typescript`）：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 29/30、tests.maxSpec 922/1000、scripts 7404/8000、rows/review apply 160/200、rows/runtime apply 108/200、SettingsPage 80、ReviewPage 85、createReviewPorts 98、buildRunChecks 90、CuratorPage 90、tests 136 specs/23398 lines。v7 §2/§6.2 的数字与实测一致。
  - rows ≤1450 估算合理但无余量兜底误差：`deliver` 约 37 行 + `recordOf/messageTextChars/emptyTurn` 约 27 行迁出后 ≈1428，再加 routeTracker/readWhitelist/injectNotice/view 包装/清理接线约 +15–25 ⇒ 约 1443–1453；**必须按 AST 实测**，若越过 1450 的自设线就停下改接线或 DCR，别用“实测可达 1438–1448”当保证。
  - shared 53 余量：`shared/model-whitelist.ts` 8–12 + `whitelist`/`degraded` 类型 4–8 + V1 目录/`V1_PARAMS` 约 3–5 ⇒ 约 28–38 余量；v7 说“仍余 ~45”只算了 model-whitelist，实际更紧但够用；若按 M3 增 `CuratorViewData.llm` 类型约 +2–4 行仍在限内。
  - fn.ge80 只有一个新增名额（29/30），所有新函数（controller/actions/Section/readWhitelist/evaluate*/auto-delivery/condense）必须 <80；`SettingsPage` 已是 80，v7 要求“保持 ≤80”意味着不能往里加 readError 分支，必须抽 controller/actions；`ReviewPage` 85、`CuratorPage` 90、`createReviewPorts` 98 已计入 ge80，只能 <100，不能再长。这些是硬约束，不是优化项。
  - 新增文件拆分（shared 类型、domain model-whitelist/{model,policy,context,turn}、auto-delivery、curator-model 单点、platform/model-policy、client catalog/controller/actions/review-whitelist）合理，未见为过预算而拆出无意义壳；`domain/curator/service.ts` 468 行加 condense 约 +45 仍 <600；`domain/review/service.ts` 573 + safeReviewView 约 +15–25 仍 <600。
- **长期边界可接受**：review 行配置唯一源 + runtime 跨行只读；`not-foreground` 不记诊断且不结算 notice/pending 债；无 `lastSkip` 靠 report/诊断；前台 `origin !== 'subagent' && !isJobChildSession`、side/rewind 视为前台；C2 冻结/V1 桶；文件/shell/外部同步不在拦截范围；五场景 off/on/on-empty/on-invalid/absent→off（readError 单列）；默认关闭；merge 命令不管；`--deep`/learn/nominate job prompt 只读、job child 工具面 G0-8；诊断 200 条不持久、JSON+白话/原文。这些是显式外部边界，不是屎山。
- **G0-1..G0-15 / Slice 1..3 / 通过标准**的骨架合理：先 host/domain/platform/配置/账，再 UI 同版本，再发布级真实模型/fresh profile；三评审一致才过。G0-11/12 需按 M1/M2/M3 补判据（见上），否则会像本轮一样“设计写了 skip，测试只测了 report.llm 或只测 review”。

## 四、需验证 / 未验证

- G0-1..G0-15 全部未跑；本次只做只读源码核对 + verify-budget。
- M1：全键抛错时 `analyze()` 的抛出行为按源码确定；`safeReviewView` 最终实现是否漏包它、G0-12 真实 rows 是否真不抛，需实现后实测。
- M2：`readCuratorSettings`/`readGovernanceRoute` 在真实 `liveConfigPort` 全键故障下的抛出时序按源码确定；选择 A 后 `run()` 的 settings 顺序/condense 的 maxTokens 来源需 G0-12 用真实 rows 验证。
- M3：`curator.view` 扩展后 `CuratorPage` 实际渲染、`curator report` 文本、自动 tick 的持久化读取需 G0-11 真机/集成验证。
- 多 prepend 之间的 Cordis 实际排序、后注册 prepend ask 的真实结果、dispose/reload 后 listener 是否回收：只核了 rc5 `events.ts:318-319` 的 unshift 与 auto-review 的 next 先例，未跑；G0-3 必测。
- `ctx.on` 在 rows 实际传入上下文上的可用性、平台 `tools/pre-execute` 对 native/PTC/aux/子代理/无 agent 的覆盖、deny 走 `materializeFinalResult` 的 `Error: [PROTECTED]` 与 durable info：源码路径（`pipeline.ts:314-336`）支持，仍需 G0-3/G0-9 实测。
- rows 实际落码行数（1443–1453 为估算）、shared 实际增量、fn.ge80、八语/390/暗色/真实模型均未验。
- rc4/更旧宿主对第三参的真实行为未核；仅确认 `_lab/rc4-clean/vendor/cordis` 源码有 prepend。

## 五、替代方案 / 推荐

1. **把“配置不可读”做成一个显式的读结果，而不是在每个入口各自 try**：M1 的最小做法是 `safeReviewView` 包住全 view；更长期可在 domain 增加一个 `readReviewViewInputs(config)`，一次产出 `{settings?, analyzers?, whitelist, readError}`，让 auto/aux/view 都从这一个结果派生，避免将来 analyzers 再加 key 时再次把 view 打穿。curator 若走 A 方案，同理让 `readCuratorSettingsSafe`/`readGovernanceRoute` 给出可判别结果；若走 B 方案，则在文档/矩阵显式承认 curator 沿用既有失败语义，不制造“统一 readError”的假象。**推荐 B**：白名单的核心不变量是自动复核与写门；把 readError 语义扩到整个 curator 配置面，收益主要是文案一致，代价是改动 `run()` 的 settings 顺序与 condense 的 token 读取，容易引入新竞态；不如明确边界，让 gate 的 readError 仅作为 whitelist snapshot 自身不可读的防御分支。
2. **skipped 用显式类型字段落 `curator.view`，不要在 `summaryOf` 字符串里塞文案**（M3）：`CuratorViewData.llm`（status/code/message）是唯一载体，report 持久化仍是审计真相；`summaryOf` 只保留计数摘要（或明确 `summaryOf` 只在服务端日志用），`normalizeCurator` 映射字段、`Curator.tsx` 渲染。这比让 client 从 `run:` 字符串解析/拼接更干净，也不新增 row/route/error code 或 lastSkip。
3. **gate 的返回类型与 readError 对齐**（M2）：要么 `{allowed:true; route} | {allowed:false; route?; reason}`，让“拒绝且无 route”在类型上合法；要么保证 `readGovernanceRoute` 永不抛并返回默认 route。不要保留“必填 route + readError 下读取会抛”的组合。
4. **不推荐**：在 client 侧再判断 config/猜 degraded（违背 client 零 parser）；在 `rows/curator` 里为 readError 复制默认 provider/model 字面量（第二真相）；为了让 `normalizeCurator` 看到 message 而把整份 report 塞进 `status()`（status 膨胀、持久化重复）；为过 M1 把 `analyze()` 全部 try 成空报告却不标 `degraded`（静默降级，界面会假装健康）；为过 M3 新增 lastSkip/新 row（回退到已被砍的设计）。

## 六、必须修清单（阻塞项）

1. **M1**：`ReviewService.view()` 的“总可渲染”覆盖整个组装（`settings()` + `analyze()` 的 ConfigPort 读取，`domain/review/service.ts:587-590`、`domain/review/analyzers.ts:69-82,184-185`）；`ReviewViewPayload` 加显式降级字段并由 `ReviewPage` 消费；G0-12 以真实 rows + 全键抛错 ConfigPort 断言不抛、readError 置位、优先级 0/降级文案可见。
2. **M2**：消除 curator/condense 的 readError skip 不可达矛盾（`v7:137-139,185,193` 对 `domain/curator/service.ts:365-380`、`domain/curator/settings.ts:70-91`、`rows/curator.ts:67-70`、`platform/curator-model.ts:14-25`）：选 B 则从矩阵/文案删除 curator readError skip 并改 gate 返回类型/边界说明；选 A 则 `readGovernanceRoute` 不抛 + gate 先判 readWhitelist + settings 读取后置或捕获 + rows 级读错测试。同步 G0-11/G0-12。
3. **M3**：给自动 tick skipped 文案一个真实的服务端→客户端载体（`CuratorViewData` 显式 `llm` 字段或等价结构，`platform/routes.ts:377-393` → `shared/contract.ts:109-111` → `client/models/curator.ts:54-87` → `Curator.tsx:127`），写进 §6.1/预算；G0-11 断言自动 tick 的 `curator.view`/页面/命令/诊断端到端可见；不要让 `plainCuratorSummary` 吞掉 `run:` 后缀或把文案塞进摘要字符串而不定义格式。

（以上 3 项均为中；清掉后本透镜可转 `pass`/`pass-with-nits`。低项 L1–L6 建议同版清掉，不单独阻塞。）
