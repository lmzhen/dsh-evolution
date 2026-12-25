# R20 — 架构 / 长期最优 / 反屎山透镜（第七轮，v8）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v8.md`，实算 sha256 `59b417dd8bbd3023e3e385d4a0c5780b55b7093e718efa941387db71ce303c30`；配套 `COPY-DECK.md` 实算 sha256 `64435556307f26f73ba9220264c1dd1c46382d120fef66eec74ba03890dcd90f`；均与任务给定一致。
- 源码基线：仓库 `D:\dsh\dsh-evolution-1.0` 实际 HEAD `7befffaa33`（设计标注基线 `0f1257a09`；本次源码均读自实际 HEAD）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263`。
- 方法：只读；独立回源码核对 v8 的架构断言；复跑 `verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；未跑宿主/浏览器/测试/安装/真机；未把任何未亲自核过的他人结论当证据。
- **裁决：`changes-required`（0 高 / 3 中 / 7 低）。** 骨架（单一 snapshot、readError fail-closed、必填 gate/route、available 先于 gate、shared ModelRoute、prepend root gate、无 lastSkip、C2/V1 显式 DCR）成立；v8 新增的 degraded 契约与 curator skipped 载体方向正确，但 **degraded 合同仍自相矛盾（line 167 仍写 `'aux'` fallback + `refreshFailure` + 合成 `enabled=false`）**、**curator 对“仅白名单键读错”没有语义归属**、**预算/函数闭合仍靠估算且 SettingsPage 无提取计划**，均可在现架构内小改闭合，不需推倒。

## 一、中（阻塞）

### M1 `degraded` 契约自相矛盾：line 167 仍是 v7 的 `'aux'` fallback/`refreshFailure`，并强制合成 `enabled=false`

- v8 承诺（`:50`、`:167`、`:177`、COPY-DECK `:45`、`:122`）：`ReviewViewPayload.degraded?: true`；`safeReviewView` 包住 settings+analyze；`whitelistView(snapshot, reviewMode?, degraded?)` 的 reviewMode 可为 `null`，**不再用 `'aux'` fallback 做判定**；`degraded` 时 ReviewPage/Section **短路/隐藏**；**不合成 `enabled=false` 当真实状态**；不再用 `refreshFailure`。
- 但当前设计正文 `:167` 仍写：
  - “`safeReviewView` 捕获 settings 读取失败 → 降级 view（**`enabled=false`**、空统计、**`refreshFailure`/`degraded` 文案），rows 包 **`whitelistView(readWhitelist(host.config),'aux')`**”；
  - `:177` 又写“不合成 enabled=false 作为真实状态”；`:50` 写“不再用 refreshFailure”。同一节直接互相否定。
- 源码约束使“不合成”无法靠现有类型成立：`shared/contract.ts:103` 的 `ReviewViewPayload` 中 `enabled`、`mode`、`settings`、`state`、`lastRun`、`findings`、`quality`、`warnings` 全是必填；`safeReviewView` 要返回该类型就必须填占位值，最少会填 `enabled:false`、`mode:'aux'` 和一个合成 settings。v8 只加了 `degraded?: true`，没有把这些字段改为可选/联合类型，也没有在契约里声明“degraded 时其余字段是占位、消费者必须先 narrow”。
- 直接后果（若按 `:167` 实现）：选择性 settings 故障（白名单两键可读）时 `snapshot.readError=false`，rows 传 `'aux'` 且**不传 `degraded=true`**，于是 `whitelist.reviewMode='aux'`、`whitelist.degraded=false`；`reviewHeadline` 不会走 0b，Section 不会短路，而会按优先级 3 显示“自动复核已停用”（`Review.tsx:37` 现有 headNote 逻辑同样由 `enabled` 推导），甚至 off→on 的 inject 校验会拿伪造的 `aux` 放行——这正是 R16-M2 / R17-M1 要关掉的口子。P0 优先级 0 的 readError 分支不受影响，但 degraded 分支会错。
- 契约文件清单也不完整：`:293` 写 `ReviewViewPayload.whitelist` 字段仅 `(state/count/invalidCount/models/reviewMode/readError/enable)`，漏掉 `degraded`，也漏掉 top-level `degraded?`；若照清单落 `contract.ts`，`COPY-DECK:122` 的 `whitelist.degraded===true` 无类型来源。
- **最小修正**（二选一，推荐前者）：
  1. 保留 `degraded?: true` 但把降级时的 `enabled/mode/settings/state/...` 改为可选（或定义 `ReviewViewPayload = NormalView | DegradedView` 判别联合），`safeReviewView` 只返回 `{degraded:true, generatedAt, ...}`；`normalizeReview`/ReviewPage 在窄化后读取。这样“不合成”在类型上成立。
  2. 若为少改类型仍填占位，必须删掉 `:167` 的 `refreshFailure`/`'aux'` 旧句，明确写“degraded 时其余字段仅占位、消费者必须先检查 degraded，不得据此判停用/运行位置/开关方向”，并把 `degraded` 补进 `:293` 与预算。
  - 无论哪种，rows 都应只有一个真相：`const degraded = v.degraded === true; whitelistView(readWhitelist(host.config), degraded ? undefined : v.mode, degraded)`；`reviewMode` 绝不由 fallback 产生；Section/ReviewPage 同用 `readError || degraded` 短路。
- **实锤/需验证**：设计文本矛盾 + 源码类型约束为实锤；G0-12 用“仅 settings key 抛错、白名单可读”真实 rows 断言 `whitelist.reviewMode===null`、`degraded===true`、页面不出现停用/空态即可复现。

### M2 curator/condense 的“仅白名单键读错”无归属，B 的“readError 只属于 review”与 gate/I5 冲突

- v8 方案 B（`:51`、`:198`）说：“**readError 只属于 review 自动/aux/view/写门**；curator/condense **全键配置故障**沿用既有失败语义（设置/治理路由无法解析 ⇒ 不调模型/不写；不宣称 `MODEL_WHITELIST` skip、不写 skip 文案）”。这是对“全键坏配置”的诚实收窄，方向可接受。
- 但 `readWhitelist` 的 `readError` 不等于全键 config 坏：`:104-105` 规定**任一 `get` 抛错**就返回 `readError`；`G0-12` 与 `:332` 明确包含“**仅 whitelist 键错**”。在仅白名单两键抛错、curator 路由键可读时：
  1. `CuratorService.run()` 的 `#settings()`（`domain/curator/service.ts:365-366`）读 curator keys，成功；`scan()` 成功；
  2. `#nominate` 的 `available()` 成功，进入 `gate()`（`:148-149`）；
  3. rows gate 里 `readWhitelist` 返回 `readError=true`，`readGovernanceRoute(config)` 读 curator keys 成功，拿到 route；
  4. I5（`:71`）写“仅 ①② 放行；on-empty/on-invalid/**readError 拒写/跳过**”，`evaluateGovernanceRoute` 应返回 `{allowed:false, route, reason:'read-error'}`；但 v8 没有写 gate 对 `snapshot.readError` 的返回/异常语义，也没有为 curator 定义 read-error 的文案；
  5. 若按现有 gate 拒绝 → `#nominate` 落 `llm.status='skipped', code='MODEL_WHITELIST'`、message 是“负责挑选的模型（{route}）**不在白名单或名单无效**”（`:149`、COPY `:141`/`:168`）。实际是配置读不出来，**并非模型不在名单**；condense 还提示“把该模型加入白名单或关闭白名单模式后可重试”，会误导用户去改一个无关的名单项。这直接违背 B 的“不宣称 MODEL_WHITELIST skip、不写 skip 文案”。
  6. 若让 gate 在 `snapshot.readError` 时抛错，则“仅白名单键错”的 curator 走异常/既有失败，与 `:51` 的“readError 只属于 review…”反而一致，但 `:148-149`/I5 的 gate 拒绝语义与 `m.available→gate` 顺序又没写这个分支；且自动 tick 是 `void service.run().catch(() => {})`（`rows/curator.ts:66-71`），会静默失败，需要与“全键故障”一起显式为外部边界。
- 这是 **双约定**：`snapshot.readError` 有两种成因（仅白名单键坏 vs 全键坏），v8 只交代了后者，前者既列进 G0-12 又没有 curator 语义/文案，实现者必须自行猜；两种猜法都不满足“诚实、不误导”。
- **最小修正**（推荐 A）：
  - A. 明确区分 `configReadError`（settings/route 无法解析 → curator 既有失败）与 `whitelistReadError`（仅白名单键坏、route 可解析）：后者 gate 返回 `{allowed:false, route, reason:'read-error'}`；`#nominate`/condense 对 `reason==='read-error'` 用独立白话（如“无法读取模型白名单配置，已跳过模型挑选/技能改写；请检查配置服务”），不套“不在白名单或名单无效”与“加入白名单可重试”；`diagnostic {op,route,reason:'read-error'}`；G0-12 增加仅白名单键错的 curator/condense 断言（complete 0、write 0、skipped/read-error 文案）。
  - B. 若坚持 curator 完全不碰 whitelist readError，则 gate 在 `snapshot.readError` 时抛错（与全键故障同属既有失败），并把 `:51` 改为“任何 readError 都不产生 curator skip”，删掉 I5 对 curator 的 readError 拒写/跳过承诺，同时在 `:198` 增加“仅白名单键错”行；G0-12 断言调用失败而非跳过。
  - 两者都要明确自动 tick 的 `.catch`/timer 前置 `readCuratorSettings`（`rows/curator.ts:67-70`）是既有静默/未捕获异常边界，不要写成“已有 skip 或诊断”。
- **实锤/需验证**：源码读链（`readWhitelist` 单键 catch、curator `#settings` 先读、gate 经 route 读取）与 v8 文本冲突为实锤；仅白名单键错的真实注入结果需 G0-12 验证。

### M3 预算/函数闭合仍靠估算：rows 上限 1453 超过自设 ≤1450；SettingsPage 80 无提取计划

- 基线已独立复跑，与 v8 §6.2 一致：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 29/30、tests.maxSpec 922/1000、scripts 7404/8000、rows/review apply 160、rows/runtime apply 108、createReviewPorts 98、SettingsPage 80。硬上限尚有空间，但 v8 的“目标闭合”不成立：
  1. **rows**：`:302` 写“接线/runtime/curator ~+16–26→**≤1450**（实测可达 ~1438–1448）”，`:57`/`:342` 又写“rows ~**1443–1453** 实测”。上界 1453 > 目标 1450，且迁出量本身是 `deliver` 约 37–40 行 + helpers 约 24–30 行（`rows/review.ts:50-73,131-170`），没有为新增 routeTracker/listener/view 包装/cleanup 留出超过上界的余量。R17 已要求“越过 1450 就停下改接线或 DCR”，v8 仍以估算当保证，没有列出再迁出一块（如把 route tracker/accumulator 观察也收进 auto-delivery 或 turn.ts）的兜底。
  2. **SettingsPage**：`:235` 要求 `SettingsPage` 持 `dirty`、向 `SettingsCard` 传 `snapshot/whitelistView/drafts/busy/onDirty`，`:258` 要求 controller 挂 review view/配置刷新；而 `SettingsPage.tsx:12-91` 当前函数恰为 80 行（AST start 12/end 91）。在函数内至少加 controller hook/state 一行 + 传参一至两行，**不先移出既有代码就不可能保持 ≤80**。v8 未列任何提取（例如把 `openDiagnostics` 的 10 行移到模块级 helper，或把 dirty/controller 做成 provider 包在 SettingsPage 外层）。硬门 `ge80` 计数不会因 SettingsPage 变长而增加（当前 29/30），所以这不是 1500/100 的硬上限失败，但它是 v8 自己写死的“80 不能涨”承诺未闭合；若按“保留 1 个 ge80 名额给新函数”理解，也需明说。
  3. **shared**：`:305` 只估 `~8–12 + 4–8 + V1`，但未把 `ReviewViewPayload.degraded`、`CuratorViewData.llm`、`V1_PARAMS`/2 条 catalog、type 导入与注释逐项计入；`2659+25=2684` 仍余 28，风险不大，但“+15–25”需以 AST 实测为准，不能当保证。
- **最小修正**：
  - rows：把目标写成两档——“计划 ≤1450；若 AST 在 1451–1490 之间且只来自已列接线，允许在 G0-10 记录后继续，>1490 停下 DCR”，或明确列出额外迁出项与预计行数，确保上界 ≤1450；不要同时保留 1438–1448 与 1443–1453 两套口径。
  - SettingsPage：在 §5.1/§6.1 明确“把 `openDiagnostics`（或等价 3 行以上）移到模块级 helper/Provider”，并给提取后行数；或把 dirty/wiring 放到 `model-whitelist-controller.ts`/Provider，仅让 SettingsPage 增加 1 行挂载。
  - shared：把 `degraded`/`llm`/V1 计入 §6.2，并写“AST 实测 >45 即把类型合并到 contract 或另拆”。
- **实锤/需验证**：基线 AST 为实锤；改动后 rows/shared/SettingsPage 行数需实现后 `verify-budget` 实测，当前是设计预算缺口而非已超硬门。

## 二、低（不阻塞，建议同版清掉）

1. **L1 curator skipped 文案仍有多载体，`summaryOf` 与 `report.llm.message`/`run.message` 可能重复或被吞**：`:33`/`:149`/`:152` 同时要求把 message 并入 `summaryOf`、`run().message`、`report.llm.message`，client 又从 report 读 `llm.message`（`:52`）。现 `plainCuratorSummary` 对 `run:` 前缀只解析计数并丢弃其余后缀（`client/models/curator.ts:78-86`），`summaryOf` 现只拼计数（`domain/curator/run.ts:139-141`）。若保留 message 进 `summaryOf`，要么被 `plainCuratorSummary` 吞掉（无意义），要么 client 改解析后又与 `view.llm.message` 重复。建议按 R17 的推荐：`summaryOf`/`lastSummary` 只留计数；`report.llm.message` 是持久化真相，`CuratorViewData.llm.message` 是唯一 client 载体，`run().message`/`curator report` 为命令层派生；在 Curator.tsx 明确“计数 + 消息”的显示顺序与去重（ResultCard 同理）。
2. **L2 `evaluateDelivery` 与 `deliverCompletedTurn` 的前台/reviewEnabled 顺序不一致**：`:116-122` 先 `reviewEnabled===false → off-by-switch`，再 `foreground!==true → not-foreground`；`:125` 却规定非 off 时**先判前台**，非前台静默 return（不读 settings、不调 turnEnd）。于是“非前台 + reviewEnabled=false”在纯函数是 off-by-switch，在实际 deliver 是静默 skip；单测与 E2E 会给出两个答案。把 `evaluateDelivery` 的 foreground 移到 reviewEnabled 之前（或让 deliver 真正复用它并显式处理 off 例外）。
3. **L3 `whitelistFailureReason` 的“全用”口径未落文本**：`:37`/`:109` 说 auto/aux/view/tool 全用归因函数，但 `:122` 的 `evaluateDelivery` 与 `:141` 的 `evaluateToolGate` 仍写内联 `(snapshot.readError ? 'read-error' : 'config-invalid')`。统一调用，删掉内联三元，避免以后加 reason 时漂移。
4. **L4 `attachModelPolicyGate` 伪代码仍先调用 `ctx.effect` 再检查它**：`:57` 说“在调用 effect 前检查 ctx.on/ctx.effect”，但 `:140` 写成 `ctx.effect(() => { if (typeof ctx.on!=='function'||typeof ctx.effect!=='function') throw; ... })`。`RowContext.effect?` 是可选的（`rows/row-kit.ts:20-25`），缺失时根本进不了回调，也记不到 `attach-failed`。应写成 `if (typeof ctx.on !== 'function' || typeof ctx.effect !== 'function') { record; throw ... }` 后再包 `ctx.effect`；`ctx.on` 注册抛错同样要包在 try/catch 转 attach-failed。
5. **L5 degraded 与现有 query/refreshFailure、`feedbackViewOf` 的边界未写明**：`:50` 说“不再用 refreshFailure”，但 `Review.tsx:47` 的 `refreshFailure` 是查询层“刷新失败仍显示旧内容”，与 payload 级 `degraded` 不同；传输刷新失败时旧 whitelist 控件仍会显示/可点。另 `routes.ts:336-347,376` 的 `feedbackViewOf` 在 `service.view()` 之外，home 读失败仍会让 `review.view` 整包 reject，不进入 `degraded`。建议在 §3.6/§6.1 明确：degraded 仅覆盖 `ReviewService.view()` 的 settings/analyze/states 组装；query 失败沿用 FailureBlock/旧数据+刷新失败提示，不冻结旧控件；home/feedback 读失败属查询失败而非配置降级。若要求“旧控件在刷新失败时冻结”，需另加字段，不能假称 degraded 覆盖。
6. **L6 condense 的 settings 读取位置与 `CondenseResult` dry-run 字段未定义**：`:150` 顺序只写 `available→readDoc→gate→complete`，但 `complete` 需要 `curatorReviewMaxTokens/TimeoutMs`（现 `commands.ts:409-412`；`readCuratorSettings` 在 `settings.ts:42-43,89-90`），迁入 domain 后谁在何时读 `#settings()` 未写；`CondenseResult` 只说 `ok/skipped/错误`，没定义 dry-run 时把压缩正文放在哪个字段（现命令 `commands.ts:422` 直接 `ok(content)`），而 `commands.ts` 又要“只做 `serviceOf...condense`”。建议明确 `#settings()` 在 gate 前/后（与 B 的全键故障语义一致），`CondenseResult` 至少含 `message` 与 `content?`，命令对 dry-run 输出 `content`、跳过输出 `message`、写回输出 `message`；补 G0-11。
7. **L7 V1 桶不是既成机制，verify-parity 当前硬编码 C2 99/360/44**：`verify-parity.mjs:152` `EXPECTED_REQUIREMENTS=360`、`:537` 强制 `PARAM_CATALOG` 99 行、`:540` tier 14/39/44/2。v8 的 V1（101 行、362、C2 仍 99/44）需要显式改 gate 的 C2 子集/并集逻辑并重算 sha；这是 DCR 实施项而非纯计数。建议把“V1 条目单独数组、C2 冻结数组不动，视图层合并”作为更干净的替代；若保留现 V1_PARAMS 字符串方案，至少把 `verify-parity.mjs` 的改动点逐行列进 §6.3 与 G0-10/G06。

## 三、仍成立（独立核对后确认）

- **单一 snapshot 与 fail-closed 骨架成立**：`readWhitelist` 唯一解析、`evaluateEnable` 覆盖 `readError/invalid/empty`、`off` 仅可读 mode false/undefined；auto/aux/write gate/curator 门吃同一 snapshot；不新增 row/card/route/error code；client 无白名单 parser。
- **review 行配置 + runtime 跨行只读成立**：`rows/runtime.ts:50` 用 `liveConfigPort(configEditor)`，`row-kit.ts:114-131` 按 `<rowId>.<field>` 跨 entries 读；写门/curator 门读 review 行配置不需复制状态。
- **curator 端口/门方向成立**：`createCuratorModelPort(llm)` 只探测 llm；`complete(input, route)` route 必填；`readGovernanceRoute` 单点默认；`merge-aux` 显式 route 仅只读复核；`rows/curator.ts:38-44` 生产必产包装器、`available()` 必要；`#nominate` 先 available 再 gate、condense 先 available/readDoc 再 gate，顺序在可读配置下正确；`governanceGate` 必填无 allow-all 默认，仅两处构造（`rows/curator.ts:44`、`tests/curator/curator-service.test.ts:20`），测试显式 stub 成本可控。
- **自动 tick skipped 的服务端→客户端载体方向成立**：`report.llm` 进 `runCuratorPass` 报告 artifact（`domain/curator/run.ts:227-254`）并写 `curator.state.reportRunId`（非 dry-run），`curator.view` 从 `svc.report()` 取安全子集进 `CuratorViewData.llm`，可在工作台/`curator report` 看到；`status()` 不塞 typed llm 是对的。G0-11 需断言的正是“自动 tick→report→view→DOM”整链，而不是只测 report。
- **R16/R17 中项逐项**：
  - R16-M1/R17-M2：全键配置失败采用 B 的既有失败语义是诚实的范围收窄；`readGovernanceRoute` 可抛、`available()` 只探 llm 避免“无 llm 误报 skipped”。**仅白名单键读错**的 curator 分支未闭合，见 M2。
  - R16-M2/R17-M1：`safeReviewView` 改为包住 settings+analyze、新增 degraded、rows 传 degraded、ReviewPage/Section 短路/隐藏，方向已改对；但 `:167` 旧句与必填字段合成使其**未完全闭合**，见 M1。
  - R16-M3/R17-M3：`CuratorViewData.llm` 从 report 取安全子集、normalize/ResultCard/命令/`curator report` 已列；载体闭合，余 L1。
  - R16-M4：condense 允许 gate 前一次 `readDoc` 存在性读取，`SKILL_NOT_FOUND` 优先，gate 拒绝后不再读/不写/不调模型；G0-11 判据（readDoc≤1、complete 0、write 0、artifact 不变）闭合。
- **readError/degraded/readonly/unavailable 关系**：readError/degraded 隐藏开关/字段只重试（不再用禁用二值开关泄露开/关方向）；readonly/unavailable 全禁用+既有说明；旧宿主无 `whitelist` 不渲染；恢复默认/保存/冲突/空坏名单的顺序与文案对象（COPY-DECK）基本自洽。
- **边界显式**：not-foreground 静默+无诊断+无 lastSkip；side/rewind 视为前台（rc5 `SessionOrigin='subagent'|'side'|'rewind'` 核对）；文件/shell/外部同步旁路；review 行缺失→off；diagnostics 200 条不持久；prepend 仅保证相对已注册非 prepend 与平台 approval 先 deny，多 prepend/后注册 prepend ask 作为 G0-3 实测边界；最低 rc5 与既有 `engines.dsh` 一致。这些作为外部边界可接受。
- **预算基线实测一致**（见 M3 数字），rows/runtime/curator/domain/platform/client 的文件拆分与依赖方向合理（shared 放 ModelRoute、platform 不 import domain、domain 不 import platform、client 不 raw fetch）。
- **G0/Slice 1–3/三评审通过标准**骨架合理；真实模型证据作为发布硬门、fresh profile 新装、G0-11 默认治理路由可见性兜底都已写清；`G0-12` 区分启动期 `rows/runtime.ts:51` 失败与正常启动后注入，可实施。

## 四、需验证 / 未验证

- G0-1..G0-15 全部未跑；本次只读源码 + 基线 `verify-budget`，不声称任何真机/集成/桌面/8 语/390/暗色/读屏/真实模型结果。
- M1：`safeReviewView` 最终实现是否按 `:50` 而非 `:167`；`whitelist.degraded` 是否真的由 rows 传入；G0-12 需在“仅 settings key 抛错、白名单可读”下断言 `reviewMode===null`、`degraded===true`、不出现停用/空态，并覆盖面板已开后降级。
- M2：真实 `liveConfigPort` 全键故障只会抛全键；选择性白名单键故障需注入 ConfigPort/rows harness；G0-12 要明确断言 curator/condense 在两种故障下的 skip/异常/文案。
- M3：改动后的 rows/shared/SettingsPage 行数必须 AST 实测；`rows 1443–1453`、`shared +15–25` 均为估算；V1 对 `verify-parity`/G06 的基线改动未落。
- 多 prepend 实际排序、后注册 prepend ask 的真实结果、dispose/reload 回收；`ctx.on` 在 rows 实际上下文的覆盖与 attach-failed 的 Loader 日志；`session.header.origin`/job child 在真实事件流中的可见性（G0-3/8/14）。
- curator 自动 tick 真实定时器/报告 artifact 写入/`curator.view` 的 llm 透传/工作台 DOM；`summaryOf`、`run.message`、`report.llm.message` 最终是否重复显示（L1）。
- 默认治理路由 `deepseek-official/deepseek-v4-pro` 在 fresh profile 模型目录是否可见（G0-11 已给退路，未验）。

## 五、替代方案 / 推荐

1. **degraded 采用判别联合或可选字段，单一 degraded 真相**：`type ReviewViewPayload = NormalView | { degraded: true; generatedAt: number }`（`whitelist` 仍由 rows 尽量附，或 `whitelist` 内含 `degraded`，二选一为权威，另一处派生），`ReviewPage` 先 narrow 再渲染。这比“必填字段填占位 + 旁路布尔”更能防止将来新消费者误读 `enabled=false`/`mode='aux'`；若嫌大改，至少做 M1 的文案清理 + 契约注释 + `:293` 补全，并在 `normalizeReview` 里集中校验。
2. **curator 的 readError 分两层**（M2 A）：`whitelistReadError` 只 deny 白名单门，保留 `MODEL_WHITELIST` skip 但必须独立文案（“无法读取白名单配置”），`configReadError`（route/settings 也坏）沿用既有失败；不要用“不在白名单或名单无效/加入白名单可重试”覆盖读故障。若不想引入第二套文案，选 B 并让 gate 抛错、把“readError 只属于 review”写死到 I5/矩阵/G0-12，二者不要混。
3. **skipped 展示单载体**：`report.llm.message`（持久化审计）→ `CuratorViewData.llm`（client 唯一消息载体）；`summaryOf/lastSummary` 只留计数；`Curator.tsx` 明确 `上次结果 = 计数摘要 +（llm.message 存在时）消息`，`ResultCard` 显示 `run.message` 或 `run.llm.message` 其一并去重；`curator report` 做 curator 专用格式化（不改通用 `formatResult` 的语义）。这样不会出现 report/status 两套真相，也不会被 `plainCuratorSummary` 吞掉。
4. **attach 先结构检查再 `ctx.effect`**：`if (typeof ctx.on!=='function' || typeof ctx.effect!=='function') { diagnostics; throw Error(...) }`，把 `ctx.on(...)` 包在 try/catch 内统一转 attach-failed；避免伪代码把检查放在根本执行不到的回调里。
5. **预算改为 AST-first 门**：实现前先落 `model-whitelist`/contract 类型与 rows 接线的最小骨架跑 `verify-budget`，按实测决定是否再把 `routeTracker.observe` 或 `injectNotice` 等迁入 domain；SettingsPage 先移出 `openDiagnostics`（或 provider 化）再加 wiring，避免边写边挤 80 行。
6. **不推荐**：为过 degraded 把 `analyze()` 全 try 成空报告却不标 degraded；把 readError 当普通 invalid 交给 curator 文案；在 `rows/curator` 复制默认 provider/model 字面量；把 report 整包塞进 `status()`；为自动 tick 再加 lastSkip/新 row；把 `'aux'` 作为任何未知运行位置的默认。

## 六、必须修清单（阻塞项）

1. **M1**：清理 `MODEL-WHITELIST-DESIGN.v8.md:167` 的 `enabled=false`/`refreshFailure`/`whitelistView(...,'aux')` 旧句；`whitelist.degraded` 与 `ReviewViewPayload.degraded` 只留一个权威或显式派生；`shared/contract.ts:103` 的必填字段要么改可选/判别联合，要么在契约中明确 degraded 时占位不可读，并补进 `:293` 与预算；G0-12 增“仅 settings key 抛错、白名单可读 → reviewMode null/degraded true/不显停用/不开错方向”断言。
2. **M2**：明确“仅白名单键读错、curator 路由键可读”时 `evaluateGovernanceRoute`/`#nominate`/`condense` 的返回或异常；按 A 给 `read-error` 独立 skip 文案并加 G0-12，或按 B 让 gate 抛错并删改 `:51/:71/:109/:148-149/:198` 的相反承诺；不得用“不在白名单或名单无效/加入白名单可重试”描述读故障。
3. **M3**：rows 目标与上界统一（在 ≤1450 与 1443–1453 之间选一个并给额外迁出/放宽 DCR 方案）；`SettingsPage` 明确提取 `openDiagnostics` 或 provider 化以保持 ≤80；shared 预算把 `degraded`/`CuratorViewData.llm`/V1 计入并在 AST 实测后复核；G0-10 记录实测。
4. （随修低项）L1 单载体、L2 顺序、L3 归因 helper、L4 attach 前置检查、L5 边界、L6 condense 字段、L7 V1 gate 改动点。

（以上 3 项为中；L1–L7 建议同版清掉，不单独阻塞。M1/M2/M3 清掉后本透镜可转 `pass-with-nits`；当前不能放行实现。）
