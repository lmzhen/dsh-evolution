# R16 · 协议 / 可落地性独立评审（round-6，v7）

- 评审者：wl6-r16-protocol（全新上下文，仅协议/可落地性透镜；不引用任何未亲自核过的他人结论）
- 被审：`MODEL-WHITELIST-DESIGN.v7.md`（sha256 实算 `69545fb0…ae1b0`，与任务给值一致）；`COPY-DECK.md`（实算 `694ea240…ab0ee`，一致）
- 源码基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`；只读查阅，未跑宿主/浏览器/安装、未实现、未改其它文件
- 评审时间：2026-12-25

## Verdict

**`changes-required`：0 高 / 4 中 / 4 低。**

方向、单一快照、prepend 接缝、SKILL_ACTIONS 14 枚举、必填 gate/route、ack(false) 语义等主体成立；但 v7 三处“第五轮中项已修”的承诺在真实链路上仍缺一段：curator 的 readError skip/route、settings 失败下的降级 view、自动 tick skipped 文案到工作台的载体；另有一处 G0-11 断言与自身顺序直接矛盾。均可在现架构内小改闭合，无需推倒。

## 一、中（阻塞）

### M1. curator 的 `readError → gate 拒绝 skip` 与 `governanceGate.route` 在真实读故障下不可同时成立

- **设计**：`:137` `governanceGate` 必填且返回 `{allowed, route: ModelRoute, reason?}`、`readGovernanceRoute(config)` 唯一解析；`:138` `#nominate` 先 `available()` 再 `gate()`；`:139` `condense` 先 `available()`→`readDoc`→`gate()`；`:185` 矩阵“全键 config 读取抛错（readError）→ … deny read-error；condense/curator gate 拒绝 skip；不写”；`:202-203` 同。
- **回查源码**：
  - `domain/curator/service.ts:365-370`：`run()` 第一句 `this.#settings()`（`:135-141` 经 `readCuratorSettings` 读 `curator.*`，无捕获），之后才 `scan()`/`#nominate`。全键 `entries()` 抛错时（`rows/row-kit.ts:114-122`），手动 run 在进入 `#nominate`/gate **之前**就抛错，命令走既有错误信封，不是 `skipped/MODEL_WHITELIST`、无白名单诊断。
  - `rows/curator.ts:66-74`：自动 tick 在调 `service.run()` 前也读 `readCuratorSettings(host.config)`；全键抛错被 `setInterval` 回调抛出，没有任何报告/诊断。
  - `platform/curator-model.ts:14-25`：`createCuratorModelPort` 在**构造时** `config.get('curator.curatorProvider'/'curatorModel')`。若 `available()` 按 v7 `:278` 写成“live port !== undefined”而继续调用该工厂，全键读错时 `available()` 本身先抛，连 gate 都到不了；若写成“只看 llm”，则下一步 `readGovernanceRoute(config)` 同样抛错。
  - `governanceGate` 的返回类型要求 `route`，诊断 `curator.model-whitelist-skip` 的 `{route}` 也必须有值；但 readError 下同一 ConfigPort 无法给出 route。v7 没有定义“readError 时 route 取什么/诊断是否可省略/是否只做 best-effort 读取”的约定。
- **结论**：全键 readError 下，“curator/condense 都 skip 且带 route 诊断”按 v7 字面无法实现；实际会是 `run()` 抛错、auto tick 静默、condense 在 available/route 处抛错。fail-closed 本身未被破坏（不调模型、不写），但承诺的报告/UI/诊断/测试不可达。
- **最小修正（二选一并写死）**：
  1. 推荐：把治理门做成**总函数**：`evaluateGovernance(snapshot, routeResult)`，在调用 `model.available()` 后先 `readWhitelist`；`snapshot.readError` 时**不要求** `readGovernanceRoute` 成功，直接返回 `{allowed:false, reason:'read-error', route: null | bestEffortRoute}`；`complete` 只接受 allowed 分支的必填 `ModelRoute`，诊断 `route` 允许 `unknown`（或只在 route 可读时携带）。`available()` 明确只探 `llm`、不读任何配置。`run()` 若要保持“readError → skipped 报告”，需在 `#settings()` 前先读白名单快照并捕获 curator 配置读取异常，把它归入 typed skip；至少要明确把 `:185` 的全键行收窄为“仅白名单键故障、curator 键可读时 gate 拒绝；全键故障时 curator 走既有错误路径且不写”。
  2. 若采用收窄方案：`:185` 表、`:202-203`、G0-11/G0-12 均按“全键”与“仅白名单键”分开列，condense 明确 `available()` 不读配置；不声称全键 readError 下 curator skip。
- **实锤/需验证**：源码实锤；`available()` 的具体实现未定，是需在修稿中钉死的点。

### M2. `safeReviewView` 降级 view 没有接入现有刷新失败样式；settings-only 失败会把存储的 inject 误报成 aux 并保留白名单可写入口

- **设计**：`:28` “`review.view()` 总返回可渲染结构：settings 读取失败时返回降级安全 view（enabled=false、空统计、`degraded:true`/`refreshFailure` 文案），rows 包 `whitelistView(readWhitelist(host.config),'aux')`”；`:156` 同，并称“由 `ReviewPage` 已有刷新失败样式呈现”；`:37` 只把 settings 读取抛错按 `whitelistFailureReason(snapshot)`（可读快照时为 `config-invalid`）；`:311` G0-12 真实 rows/view。
- **回查源码**：
  1. `ReviewViewPayload`（`shared/contract.ts:103`）没有 `degraded`/`refreshFailure` 字段；v7 `:280` 也只为它加 `whitelist`。
  2. `ReviewPage.tsx:47` 的提示读的是 `review.snapshot.refreshFailure`，不是 view；`client/core/query.ts:86,106-107` 只在**已有旧数据**的 refresh 失败时设它，首次失败是 `status:'failed'` 走 `ReviewPage.tsx:29` 的 `FailureBlock`。若 `view()` 捕获后返回成功降级 payload，`snapshot.refreshFailure` 为 undefined：现有“刷新失败，仍显示上次读取的内容。”**不会出现**；页面会拿空统计/空 lastRun 渲染“还没有复核记录”“质量检查没有异常”，把读取失败说成真实空态。
  3. 更严重的是 settings-only 失败（白名单两键可读、其中一个 `review.*` key 抛错）：`readWhitelist.readError=false`，降级 view 的 `mode` 按设计取字面 `'aux'`、`enabled=false`；`rows` 包出的 `whitelistView.reviewMode='aux'`。`reviewHeadline`（`:157-165`）优先级 3 先命中，显示“自动复核已停用 · 白名单模式仍会拒绝…”，隐藏了存储值可能是 `inject` 的事实；Section 因 `readError=false` 不冻结，开启校验若读这个 fallback，就会在**存储运行位置是 inject** 时放行 `set mode=true`，违背 §3.4/§5.3“仅 aux、inject 阻止开启”。（即使 auto-delivery 随后因 settings 抛错而 skip，UI 的“有效运行位置/已停用”仍是误报。）
- **结论**：“总可渲染”在 type/UI 两层都未闭环；现有 refreshFailure 机制不能承接 view 内降级；把读不出的 mode 默认成 aux 不是安全默认值。
- **最小修正**：
  - `ReviewViewPayload` 增明确的降级字段（如 `degraded?: {settings?: true}`，或直接让 rows 在 settings 读取失败时把 `whitelist.readError` 置真）；`ReviewPage` 以独立优先级（高于 `enabled=false` 的优先级 3）显示专属“无法读取复核设置，当前状态未知；白名单写入保护仍按配置生效/无法核对”类文案（COPY-DECK 补 key 与 8 语），不复用“仍显示上次读取的内容”。
  - 降级态 Section 与 readError 同样冻结（只重试），开启/运行位置判定不得读取 fallback 的 `aux`；`reviewModeEffective` 读不到时拒绝开启并提示，而不是默认 aux。
  - G0-12 增加 settings-only 失败断言：不出现“自动复核已停用/还没有复核记录”误报；存储 inject 时不放行开启。
- **实锤/需验证**：源码实锤（字段、query 语义、ReviewPage 分支）；是否另有未写的视图改造需作者确认。

### M3. 自动 tick 的 `report.llm.message` 仍到不了工作台：“normalizeCurator 读最新 report”没有客户端数据源

- **设计**：`:33` “`normalizeCurator` 读取最新 report 的 `llm.message`，工作台‘上次结果’/`ResultCard` 显示；…自动 tick 结果通过 report 在 `curator report`/工作台可见”；`:141` 同；`:280` 只给 `ReviewViewPayload` 加字段，`:281` 称 curator 只做“对 llm/message/skipped 的处理”。
- **回查源码**：
  - 工作台 curator 唯一查询是 `client/core/queries.ts:31-33` 的 `curator.view`；`platform/routes.ts:377-392` 只返回 `{status, suppressed}`（`CuratorViewData`，`shared/contract.ts:111`），**不含 report**。没有 `curator.report` 查询。
  - `status.runs[].result` 来自 `home.run.finish`，`domain/curator/service.ts:402-413` 只写 `llm: llm.status`（字符串，如 `'skipped'`），不写 `llm.message`；`:414` 顶层 `message` 仍是固定“完成：stale …”，与 skipped 文案无关（v7 说会并入，但 run record 没带 message）。
  - `client/models/curator.ts:54-67` 的 `normalizeCurator` 只吃 `CuratorViewData`，`runs` 只映射 `{runId,status,at}`；它没有“最新 report”可读。`curator report` 命令是服务端命令，工作台不调用。
  - 结果：手动 run 可靠 `normalizeCuratorRun` + 顶层 message 显示；**自动 tick** 写入的 `report.llm.message` 仍只在 artifact 里，工作台“上次结果”只能看到旧的 `lastSummary` 或 `runs[].result.llm='skipped'`，看不到白话跳过句。R14-M3 的载体缺口在客户端侧仍未闭合。
- **最小修正**：在 `curator.view` 返回中显式带最新 report 的安全子集（至少 `llm: {status, code?, message?}`，或 `lastLlm`），同步 `CuratorViewData`/`normalizeCurator`/`Curator.tsx`；或者把 `llm.message` 写入 run record 的 result 并由 `status()`/`curator.view` 映射到 view。二者都需进 §6.1 的 contract/routes 清单与 G0-11 的“自动 tick 端到端”断言（断言工作台 DOM 显示跳过句，而不只断言 report artifact）。
- **实锤/需验证**：源码实锤；若作者计划另加查询/改 DTO 但未写进 v7，则属设计遗漏而实现可修——仍须在 v7 写明，否则按稿实现必缺。

### M4. G0-11 的“condense gate 拒绝→不调模型/不读不写”与 v7 自己的顺序矛盾

- **设计**：`:31` “condense 顺序：available/NOT_IMPLEMENTED → readDoc（SKILL_NOT_FOUND 优先于 gate）→ gate → model”；`:139` “→ `skill.readDoc`（缺失→`SKILL_NOT_FOUND`，先于 gate）→ `gate()`；拒绝→不调模型、不读/不写”；`:309` “gate 拒绝→不调模型/不读不写”；`:203` “gate 拒绝→skipped+condense 文案+不调/不写”。
- **矛盾**：gate 之前已经 `readDoc` 读了技能正文。按 `:139/:309` 字面写断言（例如 spy `readDoc` 为零次、或“gate 拒绝不读”），要么测试失败，要么迫使实现把 gate 挪到 `readDoc` 前，从而推翻 `:31` 的 `SKILL_NOT_FOUND` 优先（并回到 R13-L4 已指出的“技能不存在却说白名单跳过”）。
- **最小修正**：统一为“gate 拒绝后**不再**调用模型、不再读技能正文/目录、不执行写回；gate 前仅允许一次 `skill.readDoc` 用于存在性判定（dry-run 同样不调模型/不写）”。G0-11 断言改为：`model.complete` 0 次、`write.execute` 0 次、技能 artifact/revision 不变；`readDoc` 允许且仅 1 次。同步改 `:139`、`:309` 的“不读”措辞（`:203` 已是“不调/不写”，无需改）。
- **实锤/需验证**：文档内部矛盾，实锤；不涉及安全，但直接决定 G0-11 能否按字面通过。

## 二、低（不阻塞，建议一并修）

### L1. I1“关闭无副作用/与 0.78.0 完全一致”在全键 readError 下不成立，且与 §0.3 #8/#10 冲突
- `:56` I1 说 snapshot off → legacy、不记诊断；`:52`/`:29` 说默认关闭与 0.78 完全一致。但 `readWhitelist` 任一 key 抛错即 readError（`:93-95`），无法判 off；`:114` auto 对 readError 先 skip、`:122` aux 先 skip、`:185` 表对 readError 拒绝写入。于是默认关闭用户在全键读故障时会被 skip/deny——这是有意的 fail-closed，但 I1 必须写例外：“可确认 off（无 readError）时；readError 独立按 §3.7”。同时“off 旧 aux 用 current()/无 pinned”也与 `:122`“off 有 pinned 用 pinned”及矩阵“旧 aux 哨兵忽略”不完全一致：on 期间入队、off 后才执行的旧 aux 会保留 pinned 执行。请把 I1 改为“新入队无 pinned；既有 PendingAux 的 pinned 不在 off 时清除”，并说明这是与 0.78 的差异。
- **最小修正**：改 I1/§0.3 #1 的措辞，加一个“readError 例外”与“off 后旧 aux pinned”注记；不改行为。

### L2. G0-12“任意 key 都抛的真实 ConfigPort 走真实 rows/view”若指完整 runtime 启动，会先死在 `rows/runtime.ts:51`
- `rows/runtime.ts:51` 在 attach/provide 之前就 `config.get('runtime.commands.enabled')`；全键抛错的 ConfigPort 会使 runtime apply 直接失败，rows/view 根本不存在。真实产品里全键故障若发生在启动时是既有 runtime apply 失败；readError UI 只在**启动成功后**运行期配置服务故障（或仅白名单键故障、其余键可读）时可达。
- **最小修正**：G0-12 写明“先正常启动（或直接构造 rows 的 host，不经过 runtime apply），再让 `entries()` 对所有 key 抛错”；并补一条启动时全键失败仍按既有 apply 失败/启动错误处理。不要声称启动时也能走到 readError UI。
- **实锤/需验证**：源码实锤；取决于“真实 rows”是否绕过 runtime；从字面看需澄清。

### L3. readError / settings 抛错下，非前台会话仍会写白名单 skip 诊断
- `:114` auto-delivery 在进入 `evaluateDelivery` 前先处理 `snapshot.readError` 与 settings 抛错；`:108` 的 `not-foreground` 判断在其后。于是 audited 的子代理/job child 会话在 on + readError 时会记 `review.model-whitelist-skip{reason:'read-error'}`；非 off + settings 抛错时会记 `config-invalid`。这违反 `:57` I2“not-foreground 无诊断”、`:167`“not-foreground 不记”、`:319` G0-14“子代理/job child 无诊断”。
- **最小修正**：在 auto-delivery 的 readError/settings 分支之前先判前台（`not-foreground` 直接 return，不记诊断）；或在诊断写入处统一抑制。纯诊断噪声，无写入/模型调用，故列低。

### L4. `routeKey` 用 `'\0'` 拼接可被含 NUL 的 provider/model 碰撞；以及 `on-invalid` 把非布尔 mode 显示为“已开启”
- `:96` `routeKey=trim(provider)+'\0'+trim(model)`：`("a","b\0c")` 与 `("a\0b","c")` 同键，去重会误合并。模型 ID 实际不含 NUL，但用 `JSON.stringify([provider, model])` 或长度前缀是零成本的严格键。`:159-160` 对 mode 非布尔（如 `"true"`）也显示“白名单模式已开启”；行为是 fail-closed 合理，但文案对“值损坏、不知是否开启”略过实，可在 on-invalid 文案里加“（配置值无效，按开启处理）”。均不阻塞。

## 三、已核实成立（可保留）

1. **prepend 与 rc5 接缝成立**：`vendor/cordis/src/events.ts:319-327` 以 `unshift` 实现 prepend；`packages/core/tools/src/pipeline.ts:314-320` 先跑完整 waterfall，`gate.kind==='ask'` 才进 `serviceAsk`。故 prepend 的 deny 在已注册非 prepend 监听器与平台 approval 之前；后注册 prepend ask 可先返回 ask，设计 `:59` 已明确不保证绝对第一并经 G0-3 锁定，I4 在当前措辞下准确。旧宿主忽略第三参由最低 rc5 约束（`packages/evolution/package.json` `engines.dsh` 已为 `0.3.0-rc.5`，all/host 同）；需在发布记录再写明，但非漏洞。
2. **skill_manage 枚举与只读集合正确**：`domain/skills/skill-write-service.ts:51` 恰 14 项：`review,list,inspect,create,update,patch,delete,write_file,remove_file,restructure,extract,feedback,pin,unpin`；只读 `{review,list,inspect}`、其余（含 feedback/pin/unpin/extract）写，与 v7 `:130` 一致。`memory` 工具只有 `add/replace/remove`（`rows/memory.ts:37,97-110`），全部写，无被误拦的只读 action。
3. **`ackDelivery(false)` 语义**：`domain/review/service.ts:310-324` 仅对 `oneShot==='completion'` 回滚、清 latch；`cadence-debt` 不 consume；aux 入口 skip 前 ack(false) 与 v7 `:123` 一致。
4. **condense 收进 domain、available 先于 gate、readDoc 先于 gate 的方向正确**：现 `platform/commands.ts:402-428` 确在命令层直接建端口/complete/写；`rows/curator.ts:38-44` 的惰性端口导致 `model===undefined` 生产不可达；v7 `available()` 与先 `readDoc` 分别对症（除 M1/M4）。
5. **必填 `governanceGate` / `complete(input, route)` / `readGovernanceRoute` 方向正确**；`ModelRoute` 放 `shared/` 解除 platform→domain 类型依赖可行；`merge-aux` 只读、显式 route、不门控符合“merge 不管”。
6. **`evaluateEnable` 修法成立**：`on-invalid || invalidCount>0 → invalid` 覆盖了 v6 的“mode 非布尔+合法非空误 ok”；`count===0 → empty`；`off+合法非空 → ok`；readError 优先。四态无漏。
7. **`readGovernanceRoute` 单次解析、route 必填、缺 gate 构造即抛、默认路由与 config-schema 同值用测试锁定**，是对 R14-M4 的正确回应（实现时须真删掉 `curator-model.ts:19-22` 的内联默认或改为唯一 helper）。
8. **auto/aux 的 readError 优先对可达场景成立**：启动后运行期配置故障时，`readWhitelist` 先读、跳过 `settings` 与 turnEnd/LLM，与 `service.ts:587-589`／`:334-335` 的抢占关系相符；aux `ack(false)`/诊断不吞只要按设计接即可。
9. **`ReviewPage` 的 readError 优先级 0 与 Section 隐藏/冻结**在 readError 可达时逻辑自洽；问题是 M2 的“降级但非 readError”旁路，不是 readError 本身。
10. **R14 的 prepend 边界、R13-L2/L3 已修**；I4 不再声称绝对第一；`evaluateEnable` 不再误 ok。

## 四、需验证 / 未验证

- **需验证（设计未钉死）**：`available()` 是否只探 `llm`（M1）；`governanceGate` readError 分支的 route 值与诊断形态（M1）；`readGovernanceRoute` 在 `curator.curatorProvider/Model` 缺失/非字符串时的默认行为是否仍单源；`curator.view` 是否计划扩 DTO（M3）；SELECTIVE settings 故障是否被 G0-12 纳入（M2）。
- **未验证（本透镜未跑，也不声称）**：G0-1..15 全部真机/集成结果；`sessionProjections.lastUsed` 与 `requestHeader()` 在 PTC/子代理/无 agent 的时序；`ctx.on('tools/pre-execute', …, {prepend:true})` 在真实 Cordis 组合中的根作用域覆盖与 dispose；`attach-failed` 时 Loader 实际日志；`review.view` 的 `feedbackViewOf` 在 home 读故障下是否也抛（safeReviewView 只包 service.view）；8 语/390/暗色/读屏；真实模型；`manifest` 的 engines 是否被安装器强制（若非强制，旧宿主静默忽略 prepend 的外部边界必须升级为安装期硬门）。
- **实锤边界**：本报告所有源码行均已在上述两个 checkout 中直接读过；`R14/R15/R13` 的结论只作背景，未见其具体原文、未引用为证据。

## 五、替代 / 更优解（不改造现有架构）

1. **配置失败单一判定**（同时收口 M1/M2）：把“readWhitelist + review.settings 的读取”做成一个 domain `readReviewPolicy(config)` 返回 `{snapshot, settings?, readError}`；auto/aux/view/gate 只消费这一个结果。这样 readError 不再分“白名单键抛错”与“settings 键抛错”，UI 天然全部冻结，curator gate 也能在无 route 时给出明确 `read-error` 分支；比零散 `try/catch` 少分支、少不可达。若暂不做大改，至少 M2 的降级字段 + 冻结与 M1 的 total gate 要补。
2. **治理门的返回类型改成判别联合**：`{allowed:true, route:ModelRoute} | {allowed:false, reason:'...', route?: ModelRoute}`，从类型上禁止“拒绝时却声称有 route”；`complete` 只接受 `allowed:true` 的 route。配合 `available()` 只探 llm，全键故障不可能误走 `complete`。
3. **跳过文案载体**：不扩 `CuratorViewData` 的话，可让 `run.finish` 的 result 携带 `llm:{status,code?,message?}`，`status()` 原样带出（`CuratorRunData.result` 已是 `Record<string,unknown>`），`normalizeCurator` 从最新 run result 读 message；比新增 report 查询改动更小，也天然覆盖自动 tick。若坚持从 report 读，则 `curator.view` 必须新增字段，不能只改 normalize。
4. **诊断的 not-foreground 抑制**：把 foreground 判定提到 auto-delivery 入口（读快照后、任何诊断前），而不是留在 `evaluateDelivery` 第 3 步；这样所有故障分支一致满足“非前台无诊断”。
5. **G0-12 的故障注入**：boot 用正常 config；随后把 `configEditor.entries` 替换为抛错（或直接构造 rows host），同时保留“启动时全键故障 → runtime apply 失败”的独立用例。这比“启动即全键抛错走真实 rows”可行且更贴近产品。

## 六、必须修清单（按优先级）

1. **M1**：定义 readError 下 curator/condense 的 total gate 与 route 约定；`available()` 不读配置；`run()` 的 `#settings()` 前置读错要归入 typed skip 或明确收窄全键行；G0-11/G0-12 加对应真实 rows 断言。
2. **M2**：`ReviewViewPayload`/`ReviewPage` 真正接上降级字段与专属文案；降级态 Section 冻结；不得用 fallback `'aux'` 做运行位置/开启判定；补 settings-only 失败测试。
3. **M3**：给自动 tick 的 `llm.message` 一条到工作台的真实数据路径（扩 `curator.view`/`CuratorViewData` 或写入 run result），并在 G0-11 端到端断言工作台显示。
4. **M4**：把 condense“gate 拒绝不读”改为“gate 后不再读/写、不调模型；之前仅 readDoc”；G0-11 断言按此重写。
5. **L1–L3**：I1 加 readError 例外与旧 aux pinned 注记；G0-12 写清启动时序/rows harness；not-foreground 诊断提前抑制。**L4** 可选顺手修。

> 说明：M1–M4 都是“按 v7 文字直接实现/写 G0 会得到与 v7 自己的承诺或 G0 断言不一致，或客户端仍看不到跳过句”，不是文风偏好；M2 还触及存储 inject 被误报与开启守卫。Fixing 这四项后，主体协议面可望 pass。
