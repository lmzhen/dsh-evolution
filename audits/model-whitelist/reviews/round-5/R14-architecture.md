# R14 — 架构 / 长期最优 / 反屎山透镜（第五轮，v6）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v6.md`，实算 sha256 `1affa4063702cf206450156191c44f8ec72f64bceae302c418eff69f0e5b0d16`；配套 `COPY-DECK.md` 实算 `09e3cab37f7c3a02f63b040b8d043da8be34b7b76e5369d20194d632b2760ad3`；仓库 HEAD `7befffaa3`；rc5 源码 HEAD `42235f12`。
- 方法：只读；逐条回源码核对 v6 的架构断言；运行 `verify-budget --json` 复核基线；未跑宿主/浏览器/测试/安装。本次不引用任何他人结论。
- **裁决：`changes-required`（0 高 / 5 中 / 7 低）。** v6 的方向（condense 收进 domain、单一 snapshot、prepend、curator skipped 类型）是对的，但仍有 5 处“按现设计落不了地或默认放行”的架构缺口；不是文案/口味问题。

## 一、中（阻塞）

### M1 readError 在真实触发路径上被同源 `review.settings()` 抢占：UI 分支与 skip 的 `read-error` 不可达

- v6 自己把 `readError` 定义为 `readWhitelist(reader)` 中“任一 `get` 抛错”（设计 `:86-88`、`:117`），入口写入顺序是“先 snapshot；非 off → `try review.settings()`；抛错 → 记 `config-invalid` skip 并返回”（`:108-111`、`:117`）。也就是说 **readError 的因与 settings 抛错是同一个因**：同一个 `host.config.get` 抛错。
- 源码：`domain/review/service.ts:51-86` 的 `resolveReviewSettings` 对 `config.get` 不做任何捕获，`:224-225` 直接调用；`:587-589` 的 `view()` 第一行就是 `this.settings()`。`platform/routes.ts:376` 的 `review.view` 直接调 `service.view()`，异常由 `runQueryOp` 转失败；`ReviewPage` 拿不到任何 view。
- 后果：
  1. **自动/aux**：配置读取抛错时 snapshot=`on-invalid/readError`（不是 off），随后 `review.settings()` 必抛 → 命中 `config-invalid` skip，**永远到不了 `evaluateDelivery`/aux 的 `read-error` 分支**。v6 矩阵“on；读取抛错 → skip read-error”（`:191`、`:208`）与自己的顺序矛盾；诊断里也不会出现 `read-error`。
  2. **ReviewPage/Section**：`whitelistView(snapshot, v.mode)` 要等 `review.view()` 返回后才有；而 `review.view()` 在 `settings()` 处已抛，`whitelist.readError`、优先级 0 文案（`:159-167`）与 `enable.reason='read-error'` 都渲染不出来，用户只会看到通用“加载失败”。
  3. 只剩写门（不读 settings）能真实产出 `read-error`，即“readError 双处/三处”实际只有一处可用。
- 附带：`off + settings 抛错 → legacy`（`:32`、`:108`）在同一个 `ConfigPort` 下也不可达：能读成 off 就说明 `config.get` 没抛，除非人为做“第 N 次调用才抛”的时序桩。可作为防御性分支，但不能当成已验证的真实场景。
- **最小修正**：把“读配置”统一成一个可失败边界，明确优先级：
  - 方案 A（推荐）：domain 新增 `readReviewConfig(config) -> {settings, whitelist, readError}`；`settings` 读取抛错时 `whitelist.readError=true`；auto/aux 只要 `snapshot.readError` 就记 `read-error`（不论 settings 是否也抛）；`view()` 捕获 settings 读取异常，用默认 enabled/mode 构造仍可返回的 view（或把 `whitelist` 移出依赖 settings 的 `view()`），让 `ReviewPage` 能显示优先级 0 文案。
  - 方案 B：至少 auto/aux 在 `settings()` catch 里 `if (snapshot.readError) reason='read-error' else 'config-invalid'`；`rows/review.ts` 的 view 包装先捕获 `review.view()` 失败且 `snapshot.readError` 时返回安全 view。
  - G0-12 必须用“对任意 key 都抛的 ConfigPort”走 **rows/真实入口**，断言：`review.view` 仍返回 `whitelist.readError=true`、auto/aux 诊断 reason=`read-error`、ReviewPage 优先级 0、写门 `read-error`。只测 `readWhitelist` 单测不够。

### M2 “model 缺失先于 gate”在生产接线下不成立；condense 的 `NOT_IMPLEMENTED` 优先级会退化

- 设计：`#nominate`/`condense` 先判 `model===undefined` → `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED`（`MODEL-WHITELIST-DESIGN.v6.md:31`、`:142-143`、`:145`）；`rows/curator.ts` 只“+2~4 行注入 gate，不删/不换 model 端口”（`:276`）。
- 源码：`rows/curator.ts:38-44` 无论有没有 live llm **都传一个 `model` 对象**，`complete()` 内部才 `createCuratorModelPort(...)` 并在无 llm 时 reject。`domain/curator/service.ts:286-290` 的 `model===undefined` 分支在生产永远不成立；现有无 llm 的 `NEEDS_LIVE_SESSION` 是 `:319-321` catch 出来的。`platform/commands.ts:405-406` 现在则是在命令层先 `createCuratorModelPort===undefined → NOT_IMPLEMENTED`，然后才读 skill/调模型。
- 后果：迁入 domain 后，无 llm 且白名单 on 时：
  - gate 先跑；若治理路由不在白名单 → 返回 `skipped/MODEL_WHITELIST`，把“模型不可用”误报成“白名单跳过”（`#nominate` 与 condense 同样）；
  - 若 gate 放行 → `complete()` reject；`#nominate` 仍会变成 `unavailable/NEEDS_LIVE_SESSION`，但 condense 必须把 reject 映射回 `NOT_IMPLEMENTED`，v6 未定义该映射（`:143` 只说“先判 model 存在”，而它并不存在这个判据）。
- 这违反“model 不可用先 NOT_IMPLEMENTED”的自定优先级，也会让 G0-11 的“model===undefined 优先”单测通过而生产失败（单测直接 `new CuratorService(host,{})` 没传 model 就通过）。
- **最小修正**：给端口显式可用性，而不是靠 `undefined`：`CuratorModelPort` 增 `available?(): boolean`（或 `complete` 返回 `{ok:false, code:'MODEL_UNAVAILABLE'}`），domain 在 gate 之前调用；`rows/curator.ts` 必须同步改（不再只是 +2~4 行），`available()` 为 false 时 `NOT_IMPLEMENTED`/`NEEDS_LIVE_SESSION` 优先。G0-11 的“无 llm”用例必须走 rows 构造的真实 service，不能只测 `model` 缺省。

### M3 skipped 状态机的“自动 tick 报告可见”缺载体：report 无 message、lastSummary 不含 llm、页面不读 report

- 设计声称 `llm.status='skipped'` 贯穿 “report/run/client/结果卡/命令”，自动 tick 的**报告**也要可见跳过文案（`:30`、`:74`、`:145`、`:156`；COPY-DECK `:154-156` 明列“自动 tick 的报告”）。
- 源码链路：
  - `domain/curator/report.ts:100` 的 `llm` 只有 `{enabled,status,code?,warnings?}`，**没有 message**；`run.ts:227-248` 原样写入 report，`:249-251` 的 `lastSummary = summaryOf(report)`，而 `summaryOf` 只拼 `stale/archived/pending/consolidated/failed` 数字，不读 llm。
  - `service.ts:414` 的 run 顶层 `message` 固定是“完成：stale…”，与 llm 状态无关（除非另行改）。
  - `client/models/curator.ts:36-52` 的 `normalizeCuratorRun` 只处理 command MutationAck，确实丢 `llm`；`:54-68` 的 `normalizeCurator` 只映射 `status`，不读 report/llm。
  - `Curator.tsx:112` 只有手动“立即整理”的 `runResult` 进 `ResultCard`；`:127` 的“上次结果”只显示 `plainCuratorSummary(lastSummary)`；自动 tick 没有 ResultCard，也不读 report。
- 也就是说：手动 run 可以靠 `normalizeCuratorRun` + 新增 `ResultCard` 行显示；**自动 tick 这条最主要的路径没有任何可达载体**，`report.llm` 虽持久化但页面从不展示。仅把 `'skipped'` 加进联合类型、`normalizeCuratorRun` 保留 llm、ResultCard 加一行，无法兑现“自动 tick 的报告可见”。
- 另外整个设计没有钉死跳过文案的**唯一载体**（`result.message`？`llm.message`？`llm.warnings`？），而 `ResultCard` 目前连 `result.message` 都不显示（`Curator.tsx:45-71` 只有分组 + 技术详情）。这给实现留下“命令看顶层 message、卡片看 llm、自动 tick 什么都不看”的三套真相风险。
- **最小修正**：domain 内定一个载体，例如 `CuratorReport.llm` 增 `message?: string`（或 `notice`），`#nominate`/condense 返回 skipped 时同时写 `llm.message`；run 顶层 `message` 与 `llm.message` 二选一并统一；自动 tick 路径：`summaryOf` 纳入跳过文案，或把 `status.reportRunId` 对应的 report.llm 经 `curator.view` 透传到 `CuratorViewData`，`normalizeCurator` 保留、页面在“上次结果”显示；`normalizeCuratorRun` 保留 `llm` 供手动 ResultCard 用；client 只做展示，不翻译 reason。G0-11 必须断言 auto tick：`run()` → 持久化 report/state → `curator.view` → 页面文本；不能只断言 `run()` 返回值。

### M4 governance gate 缺省 = allow、`complete(input, route?)` 可回退：权限门是“接线约定”而非结构保证；merge-aux 是真实生产回退调用方

- 设计：`governanceGate?` 可选，“缺省无 gate→allow（兼容旧测试）”（`:31`、`:142`、`:145`）；`complete(input, route?)` 用给定 route，否则 port 内 helper 解析（`:140`、`:270`）。同时宣称“判定 route===调用 route、port 不二次读 config、默认字面量仅 helper”。
- 源码：`platform/merge-aux.ts:19-31` 的 `createMergeAuxModelPort` 调 `createCuratorModelPort(config,llm)`，随后 `model.complete({...})` **不传 route**；这是 merge 的真实生产路径（`rows/merge.ts:24-30`、`domain/merge/service.ts:360-361`）。merge 命令确实“不管”，且 merge-aux 只返回 `{ok}` 不改写内容，所以不构成白名单绕过；但它说明：
  1. “单次解析、port 不二次读 config”只对 nominate/condense 成立，merge-aux 仍每次在 port 内解析；
  2. `complete` 的可选 route + port 回退是**生产双约定**，不是仅测试兼容；
  3. 更关键的是，`CuratorService` 的 gate 可缺省且默认 allow：任何未来新建/重构的 `CuratorService` 实例（或另一个调用 `model.complete` 的域路径）只要漏注 gate，所有 curator 模型步骤就静默不受白名单约束，且没有任何类型错误或诊断。对一个安全门，这是 fail-open 默认值，正是“为兼容旧测试留的后门”。
- **最小修正**：
  - `governanceGate` 在 `CuratorServiceDeps` 里设为**必填**（或默认值是一个“白名单 on 时拒绝”的 fail-closed gate，而不是 allow）；测试显式传 `() => ({allowed:true, route})`；G0-11 加“缺 gate 不得放行 on 模式”断言。
  - `complete(input, route)` 的 route 设为必填；`createMergeAuxModelPort` 在每次 `review()` 里显式 `readGovernanceRoute(config)` 后传入（它本就每次读 timeout，顺手单次解析）；或让 port 构造时接收 route resolver。这样 `readGovernanceRoute` 仍是唯一默认字面值，但“解析”只在每个操作入口发生一次，`complete` 不再有隐藏回退。
  - `merge-aux.ts` 必须写进 §2/§6.1 的模型调用清单，并明确“merge 命令不管 → merge-aux 不门控、只读复核、不写回”，否则“唯一默认字面值/全路径”叙述会让实现者误以为所有 `complete` 都过 gate。加静态检查：`complete(` 调用不得省略 route。

### M5 prepend 不提供“deny 早于一切 ask”的绝对保证；attach 也无法识别“第三参被静默忽略”

- 设计 I4（`:52`）：“`tools/pre-execute` 以 `prepend:true` 注册；prepend 生效时 deny 早于其它 ask/approval/confirm/body”；`:72` 引 rc5 `pipeline.ts:312-320` 与 auto-review `index.ts:745-785`。
- 已核实：rc5 确支持 `ctx.on(..., {prepend:true})`（auto-review 同款，`packages/experimental/auto-review/src/index.ts:745-786`）；`pipeline.ts:314-320` 的 waterfall 在拿到 `ask` 后直接 `serviceAsk`，**不会再调用下游 listener**。因此“排在前面的 ask listener 若不调 next()，evolution 根本不会执行，批准后 body 会直接跑”这个风险机制是真实的。
- 但 prepend 的语义只是“注册时排到已有 listener 前面”，不是平台级唯一优先级：若之后另一个插件也 `{prepend:true}` 注册（auto-review 就是这样一个插件；加载顺序决定谁在前），或未来任何插件在 evolution 之后 prepend 一个“不调 next 直接 ask”的 listener，evolution 就不在它前面。auto-review 当前会先 `await next()` 再决定 ask（`index.ts:777-780`），所以今天安全；但这不是 I4 能保证的。多个 prepend 之间的实际次序本次未在 rc5 源码里核到 Cordis 实现，G0-3 必须实测两种注册顺序与“后置 prepend ask listener”。
- 另外：`ctx.effect(() => { if (typeof ctx.on !== 'function' ...) throw; ctx.on(...) })` 只能发现“`ctx.on` 不存在或抛错”。旧宿主若接受两个参数、忽略第三参（JS 额外实参静默丢弃），`ctx.on` 不抛，attach 会“成功”但 listener 在末尾——I4 静默失效，与“平台不支持→attach-failed”的承诺不符（`:125`）。rc5 支持 prepend，所以这是版本边界，不是 rc5 缺陷。
- **最小修正**：把 I4 改写为可证伪的表述：“在 rc5 上，以 prepend 注册；早于所有已注册的非 prepend 监听器与平台 approval/confirm/body；多个 prepend 监听器之间按 Cordis 的 prepend 语义/插件加载顺序决定；auto-review 先调 next，故不会抢跑；本插件不承诺对后续 prepend 的绝对优先”。G0-3 增加：①先后两个 ask listener（普通）+ 已注册 ask listener；②一个后置 prepend ask listener，记录实际结果并决定接受/上报 DCR；③监听器在 dispose/reload 后确实注销。对“平台不支持 prepend”，要么声明最低宿主版本（rc5+），要么在 attach 时做一次顺序自检（注册一个探针 listener 验证自己在头部）后才允许启动，否则不能声称 attach 会失败。

## 二、低（不阻塞，但建议随修订清掉）

1. **`condense` 的 write 端口与返回契约未定型**：方向（domain 不 import platform、commands 薄壳）成立；但 `write.execute` 由 commands 逐次传入，而 `CuratorService` 自身 run/consolidate 走 `#host.home`，同一服务两条写路径。建议在 domain 定义 `CondenseWritePort`/`CondenseResult`（`{ok:true, dryRun:true, text} | {ok:true, dryRun:false, receipt} | {ok:false, code:'NOT_IMPLEMENTED'|'SKILL_NOT_FOUND'|'INTERNAL_ERROR'|..., message}`），commands 只做 `ok/fail` 映射；或把 write 作为 `CuratorServiceDeps` 的构造依赖（由 rows 注入 `SkillWriteService`/deps.write）。同时明确 maxTokens/timeout 来自 `#settings()`，不要在 domain 再读 config。当前设计靠“沿用现有逻辑”带过，容易在实现时把命令层逻辑复制进 domain。
2. **condense 复用 curator 的“挑选”跳过文案语义不对**：COPY-DECK `:156` 让 `/evolution condense` 也输出“自动整理已跳过模型挑选：负责挑选的模型…”。condense 是压缩改写，没有“挑选”；建议独立 key（如“已跳过精简：负责改写的模型（{route}）不在白名单或名单无效。”），或按 `code` 区分展示；否则用户看到的是错误的操作名。
3. **`readWhitelist(reader)` vs `readWhitelist(config)` 两种签名混写**（`:86` vs `:123`、`:130`、`:141`）：定成一种 `WhitelistReader` 接口（`get<T>(key):T`）并在 domain 导出；否则“唯一读取”在类型上不清晰。
4. **`reviewModeDraft` 的“实际已保存值”要有唯一来源**：建议 `view.mode`（归一后的生效值）作比较基准、config form snapshot 只做 dirty 判断；并在坏值/缺失时测试（`drafts['reviewMode']` 可能是原始非法值，直接与归一值比较会永远 dirty）。明确后写进 §5.3。
5. **`ctx.effect` 伪代码的清理**：auto-review 用 `ctx.effect(function*(){ yield ctx.on(...) })`（`index.ts:744-786`）；v6 `:125` 的 `ctx.effect(() => { ... ctx.on(...) })` 未返回 disposer。若 Cordis 的 `ctx.on` 已按 fiber 自动清理则无碍，但请按已验证的模式返回 disposer，G0-3 断言 reload 后无重复 listener。
6. **`evaluateToolGate` 每 tool 调一次 full `readWhitelist`（两次 get+解析）**：当前规模可接受，且避免缓存失效的第二真相，我倾向保留；仅建议在 G0-10 用真实工具调用量测一次。若未来加缓存，必须挂在 config revision/volatile update 上，不得复制解析规则。
7. **`not-foreground` 不记诊断、`lastSkip` 砍、diagnostics 不持久**：作为“例行不适用 + 200 条环形 + 重启清空”的边界可接受，文档/诊断页已提示；但请注意自动 tick 的 skipped 目前既无 ResultCard 也无 lastSkip，唯一可追溯只剩持久化 report——这正是 M3 需要打通的原因。小 typo：`:271` “diagny+info”。

## 三、仍成立（独立核对后确认）

- **condense 旁路确实是此前唯一的“模型输出直接写回技能”绕过**：全仓 `model.complete` 只有 `domain/curator/service.ts:300`（#nominate）、`platform/commands.ts:414`（condense）、`platform/merge-aux.ts:27`（merge 第二遍只读复核，仅返回 `{ok,reason}`，不写回；merge 命令按用户确认不管）、`domain/curator/service.ts` 的 `complete` 封装。`write.execute` 的其余调用是用户命令/系统动作，不经模型输出（`commands.ts:396,423,518-519`、`routes.ts:474-478`）。把 condense 收进 `CuratorService` 后，除 merge-aux（只读）外不存在第二个模型改写路径；方向正确。
- **platform `model-policy` 不 import domain、不读白名单配置、不筛工具**：`evaluateToolGate` 回调从 rows/runtime 注入；每 tool 传结构化 call，domain 是受管工具/只读 action/路由/5 reason 文案的唯一权威。分层依赖方向（domain 不 import platform；platform 不 import domain；rows 可两者；client 只消费 view）没有被破坏。
- **写门受管工具面核对**：`SKILL_ACTIONS` 14 项（`domain/skills/skill-write-service.ts:51`：review/list/inspect 3 读 + create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin 11 写），与 v6 的“3 读/11 写、未知/缺 action 视为写”一致；`memory` 工具只接受 add/replace/remove（`rows/memory.ts:98`），全部是写，故“memory→写”不误伤只读；记忆读取在 UI/注入，不经过工具，v6 的放行口径成立。
- **prepend 在 rc5 上可用**：auto-review 先例与 `pipeline.ts` 的 waterfall/ask 关系已核（见 M5 的边界修正）。`ctx.on` 第三参在 rc5 的测试与插件中被广泛使用（`apps/web/tests/*.e2e.ts` 多处 `{prepend:true}`）；`ctx.on` 缺失/抛错时 `attachModelPolicyGate` 抛、runtime apply 失败、`evolution` 未 provide、依赖 `evolution` 的 memory/skill/curator 行不启动，fail-closed 机制成立。
- **runtime apply 失败清理**：`rows/runtime.ts:62-73` 的 attach/provide 都在 `try` 内，`:145-149` catch 记 `runtime.apply-failed`、`await home.close()` 再抛；不会泄漏已打开的 vault/home（只要 attach 放在 `provide` 前且不越过 try）。G0-9 仍需证明 Cordis 行加载器确实卸载依赖行。
- **预算基线复核**：`verify-budget --json` 实测 rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、maxFile 598/600（`vault/vault.ts`，不是本次改动文件）、fn.ge80 29/30、tests.maxSpec 922/1000、scripts 7404/8000、rows `apply` 160/200，与 v6 §2/§6.2 一致。`rows ≤1450` 在“deliver+helpers 真迁出、rows 只接线”的前提下可达，但余量只有 50（距硬上限仅 50+），Slice 1 必须立即 AST 复测；`fx.ge80` 仅 1 个余量，`SettingsPage` 拆分、新函数 <80 是硬要求，不是优化。`curator/service.ts` 当前 468 非空行，加 condense 约 +45 仍 <600，文件级无风险。
- **状态机/配置边界**：`llm.status` 加 `'skipped'` 比借用 `'unavailable'` 语义正确；`review` 行配置为唯一源、runtime 写门跨行只读、C2 冻结 + V1 桶、五场景 off/on/on-empty/on-invalid+readError/absent→off、默认 off、不自动改 reviewMode、merge 命令不管、文件/shell/外部同步边界显式、diagnostics 不持久、side/rewind 视为前台——作为长期边界均合理；没有发现需要靠新 row/新卡/新 error code 才能收口的理由。`not-foreground` 不记诊断可接受。G0-1..G0-15 覆盖较全，但 G0-11/12 需按 M1/M2/M3 加强到真实链路。

## 四、未验证 / 需 G0 实测

- G0-1..G0-15 全部未跑；本次只做了源码核对与 verify-budget。
- 多个 prepend 之间的 Cordis 实际排序、后注册 prepend 是否排在前面、旧宿主忽略第三参的行为：本次未在 rc5 `node_modules` 中找到 Cordis 实现源码（包不在可读路径），按机制与 JS 语义推断；G0-3 必须实测。
- `review.settings()` 在真实 ConfigPort 下的抛错时序、`readWhitelist`/`settings` 是否可能只失败一个：需 G0-12 用真实 configEditor 故障注入确认（按源码判断二者同源）。
- `ctx.on` 注册的 listener 在 dispose/reload 后是否自动回收：需 G0-3 实测（不重复注册）。
- rows 实际落地行数（1438–1448 为估算）、fn.ge80 是否守住 29/30、八语与 390/暗色/真实模型均未验。

## 五、替代方案 / 推荐

1. **先把“配置读取”做成一个失败类型，而不是两个 try**：`readReviewConfig` 一次产出 `{settings?, whitelist, readError}`；auto/aux/view 都消费它，readError 只有一处产生、一处优先级、一处文案。这同时消掉 M1 和“off+settings 抛错”的不可达矩阵，符合“单一权威”。
2. **curator 治理门做成必填端口 + 必填 route**：`governanceGate` 无默认、`complete(input, route)` 无回退；merge-aux 显式解析并列入清单。把“是否允许模型调用”从“调用者记不记得传参”变成类型系统保证，是长期最优；仅为旧测试留一个 allow-all 的测试 helper 即可，不要留在生产依赖默认值里。
3. **skipped 用已持久化的 report 作为唯一来源**：`CuratorReport.llm` 加 `message`，`status.reportRunId → curator.view` 透传最新 report 的 `llm`；页面“上次结果”与手动 ResultCard 都从同一字段渲染，不新增 lastSkip、不复制文案到 client。这比再加一个持久化字段更干净，也直接解决自动 tick 不可见。
4. **condense 的归属**：若目标是“一个治理模型入口”，可再抽象一个域内 `GovernanceModel`（持有 gate+route+complete）供 `#nominate` 与 condense 共用；`CuratorService.condense` 继续保留但只做 `readDoc→模型→write` 编排。首版不必上这个抽象；先把 write 端口/返回契约放进 domain 类型，避免 commands 继续持有规则。
5. **不推荐**：为过 M1 在 UI 侧再判断一次 config/猜 readError；为过 M2 在 domain 里再调一次 `createCuratorModelPort`；为过 M4 保留 `governanceGate?` 默认 allow 并在 rows 里“约定要传”；为过 M5 把 `prepend` 描述成绝对优先。这些都回到“两处真相/静默降级”。

## 六、必须修清单（阻塞项）

1. **M1**：readError 全链路可达与优先级——`review.view` 不得因 settings 读取失败而丢失 whitelist 视图；auto/aux 的 settings catch 按 `snapshot.readError` 归因 `read-error`；G0-12 用抛错 ConfigPort 走真实 rows/view 断言。
2. **M2**：curator 模型可用性显式化（`available()` 或可区分错误），gate 之前判；`rows/curator.ts` 同步改；无 llm 时 `NOT_IMPLEMENTED`/`NEEDS_LIVE_SESSION` 优先、不误报 `MODEL_WHITELIST`；G0-11 走真实 rows。
3. **M3**：定义 skipped 文案唯一载体（建议 `report.llm.message`），打通自动 tick 的 `report/state → curator.view → 页面` 与手动 ResultCard/命令；G0-11 断言自动 tick 端到端可见。
4. **M4**：`governanceGate` 必填、默认不放行；`complete` 的 route 必填或由调用点显式解析；merge-aux 列入清单并显式传 route；加“漏传 route/缺 gate 不放行”的静态或单测。
5. **M5**：I4 改为“相对已注册非 prepend 监听器与平台 approval 的顺序保证”，明确多 prepend/后置 prepend 的边界；G0-3 实测两种注册顺序与后置 prepend ask listener、dispose 回收；对旧宿主声明最低版本或 attach 顺序自检。

低项 L1–L7 可与上述一并修订，不单独阻塞。
