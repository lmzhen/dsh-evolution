# R13 · 协议 / 可落地性独立评审（round-5，v6）

- 评审者：wl5-r13-protocol（全新上下文，仅本透镜；不引用任何未亲自核过的他人结论）
- 评审对象：`MODEL-WHITELIST-DESIGN.v6.md`、`COPY-DECK.md`（设计只读；未实现、未跑宿主/浏览器/安装）
- 校验：`MODEL-WHITELIST-DESIGN.v6.md` sha256=`1affa4063702cf206450156191c44f8ec72f64bceae302c418eff69f0e5b0d16`；`COPY-DECK.md` sha256=`09e3cab37f7c3a02f63b040b8d043da8be34b7b76e5369d20194d632b2760ad3`（均与任务书一致）
- 源码：evolution HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`
- 结论时间：2026-12-25

## Verdict

**`changes-required`**（0 高 / 5 中 / 6 低）。无安全绕过或数据丢失级高项；写门、prepend、ALS、condense 收进 domain 的方向与 rc5 事实基本吻合。但 v6 有 5 个中阻塞：condense 无模型时的 `NOT_IMPLEMENTED` 在真实 rows 接线中不可达；readError / settings 抛错 / off 的分类与真实 `liveConfigPort` 的全有全无抛错方式不一致（readError 的 UI 与 aux skip 基本不可达）；“off 不读 settings”与现有 `turnEnd/run/notice` 冲突；attach-failed 诊断在 runtime apply 失败时无人可读；curator skipped 的白话与 `{route}` 没有定义数据载体。

---

## 一、中阻塞

### M1. condense 的 `model === undefined → NOT_IMPLEMENTED` 在真实接线中永远不成立

**位置**：v6 §3.4 `:143`、§6.1 `:267`、G0-11 `:316`；`packages/evolution/src/rows/curator.ts:38-44`；`packages/evolution/src/platform/curator-model.ts:14-18`；`packages/evolution/src/platform/commands.ts:405-406`；`packages/evolution/src/domain/curator/service.ts:32-34,286-290`。

**实锤**：
- `rows/curator.ts:38-44` 无条件构造一个惰性 `model` 包装对象并传给 `new CuratorService(..., { skill, usage, archive, model })`：
  `complete(input) { const live = createCuratorModelPort(host.config, ctx.get('llm')); return live === undefined ? Promise.reject(new Error('curator model unavailable: no live llm service')) : live.complete(input) }`。
  因此 `CuratorService.#model` 在生产 rows 里**永远不是 undefined**；只有单测直接 `new CuratorService(domain)` 才可能缺省。
- 旧 `/evolution condense` 的“无平台 LLM → `NOT_IMPLEMENTED`”来自 `commands.ts:405-406` 对 `createCuratorModelPort(deps.config, deps.services.get('llm')) === undefined` 的直接判断，发生在读文档/调模型之前。
- v6 把 condense 收进 domain 后，只写“先判 model 存在（`NOT_IMPLEMENTED` 优先）”。按此实现：无 llm 时 `#model` 仍是包装对象 → 过 gate → `model.complete(...)` 才 reject 通用 `Error('curator model unavailable: no live llm service')` → condense 走“写回/异常”分支，返回的不是 `NOT_IMPLEMENTED`（具体错误码取决于 condense 的 catch，但设计没有定义把该 Error 映射回 `NOT_IMPLEMENTED` 的路径）。旧命令的错误契约被改掉，G0-11 的“model 不可用先 NOT_IMPLEMENTED”在真实 `evolutionCurator` 路径上必然失败。
- 同理，`#nominate` 的“model===undefined → NEEDS_LIVE_SESSION 优先”在真实 rows 也不触发；今天实际靠 `complete` reject 后 catch 成 `unavailable`（`service.ts:323-325`），这不是 v6 新引入的错，但说明拿 `#model === undefined` 当“模型不可用”判据与现有端口形态不符。

**最小修正**（任选，推荐 A）：
- A. 把 rows/curator 的 model 改成**按调用解析**：`model: { complete(input, route) { const live = createCuratorModelPort(host.config, ctx.get('llm'), route); return live === undefined ? Promise.reject(taggedUnavailable) : live.complete(input, route) } }` 且 domain 暴露/调用 `available()`（或在 condense/#nominate 内 `try` 捕获 tagged `MODEL_UNAVAILABLE` 映射 `NOT_IMPLEMENTED` / `NEEDS_LIVE_SESSION`）。`available()` 必须在每次调用时读 `ctx.get('llm')`，不能 apply 时快照，否则 llm 晚挂载后永久不可用。
- B. 让 `CuratorModelPort` 增加 `available(): boolean`，rows 包装器实现它；domain 在 gate 之前判 `!model || !model.available()` → `NOT_IMPLEMENTED`。
- G0-11 必须**经 rows/curator 包装器 + 缺 llm** 断言 `NOT_IMPLEMENTED` 且模型调用 0、写 0；只测 `new CuratorService(domain,{})` 不覆盖生产路径。

---

### M2. readError / settings 抛错 / off 的故障模型与真实 `ConfigPort` 不符；readError 的 UI 与 skip 文案基本不可达

**位置**：v6 §3.1 `:87-91`、§3.2 `:105,108-109,117`、§3.6 `:160,169`、矩阵 `:194-195,208`；`packages/evolution/src/rows/row-kit.ts:105-122`；`packages/evolution/src/domain/review/service.ts:224,588`；`packages/evolution/src/rows/review.ts:119`；`packages/evolution/src/platform/tool-events.ts` 无关；`packages/evolution/src/domain/review/aux-delivery.ts:52`；`COPY-DECK.md:110,124-127,148-150`。

**实锤**：
1. `liveConfigPort.get(key)`（`row-kit.ts:106-113`）每次都调用 `entriesOf(configEditor)` → `source.entries()`（`row-kit.ts:89-93`），**没有 try/catch**。`entries()` 一旦抛错，**所有 key 一起抛**；不存在“白名单两个 key 抛、review.settings 的 key 不抛”的生产形态（除非 `entries()` 恰好间歇恢复）。`review.settings()` 走同一 `host.config`（`service.ts:224`），`turnEnd` 第一行就读它（`:335`），`run` 也读（`:536`），aux 通知读它（`aux-delivery.ts:52`）。
2. 因此真实配置读取故障下：
   - `readWhitelist` → `on-invalid/readError:true`（非 off）；
   - auto-delivery：非 off → `try review.settings()` → 同一次 `entries()` 抛 → 走 `config-invalid` skip + 诊断（v6 `:109`），**不是 read-error**；
   - aux：同序 `try settings` 抛 → `config-invalid`（v6 `:117`）；即便 settings 侥幸成功，v6 的 aux 顺序写的是“on-invalid→config-invalid”，**也没有 readError 分支**，所以 aux 的 `read-error` skip 永远不出现；
   - 写门直接 `readWhitelist` → `deny read-error`；
   - 同一故障，诊断/跳过显示“配置无效”，界面写门显示“无法读取”，原因不一致。
3. `review.view()` 第一行 `const settings = this.settings()`（`service.ts:588`）在返回 `{enabled, mode, ...}` 之前就抛；`rows/review.ts:119` 是 `view: () => review.view()`。v6 的“view 包 `whitelistView(snapshot, v.mode)`”必须拿到 `review.view()` 才能拿到 `mode`；`entries()` 抛错时 `review.view()` 先抛，`whitelistView(readError)` 根本到不了 ReviewPage/Section。结果是真实的读取故障在 UI 表现成 query 失败/加载失败，而不是 v6 优先级 0 的 `readError` 文案；`readError` 的 UI 优先、eval 分支、aux 分支只在“选择性抛错”的测试替身上成立。
4. auto-delivery 的 `read-error` 只在“snapshot 读到 readError，但下一次 settings 读取成功”的窗口里出现（例如 `entries()` 瞬态恢复），分类随调用时序翻转，不可作为稳定契约。

**最小修正**（推荐把配置读取收敛成单一故障判定）：
- auto-delivery：先 `snapshot = readWhitelist()`；**若 `snapshot.readError` → 直接记 `read-error` skip、清理、return，不再调 `review.settings()`**；非 readError 再 `try settings` → 抛错记 `config-invalid`。aux 同序：`readError` 优先 → `read-error`；on-invalid（非 readError）→ `config-invalid`。
- view：rows/review 先 `const snapshot = readWhitelist(host.config)`；`try { const v = review.view(); return {...v, whitelist: whitelistView(snapshot, v.mode)} } catch` 构造最小 view（至少 `mode` 回退 `aux` 或 `undefined`）并带 `whitelist: whitelistView(snapshot, undefined)`；或让 `review.view()` 接受已解析 settings/容忍 settings 失败。目标：`entries()` 抛错时 ReviewPage 仍能拿到 `whitelist.readError:true` 并显示优先级 0 文案。
- 测试不要只喂“白名单 key 抛、settings key 不抛”的 reader；加一个“任意 `get` 都抛（或 `entries()` 抛）”的 reader，断言 auto/aux/UI/写门四处的 reason 一致为 read-error。
- 若产品上决定“配置服务整体故障统一报 config-invalid”，则删掉 readError 的独立 reason/UI 优先级/aux 分支，只保留写门 read-error 或也统一；不允许两套并存。

---

### M3. “off 不读 settings / 不记诊断”与现有 `turnEnd`、`run`、aux notice 的 settings 读取冲突

**位置**：v6 I1 `:49`、§3.2 `:108,117`、矩阵 `:185,195`；`packages/evolution/src/domain/review/service.ts:224,335,536`；`packages/evolution/src/domain/review/aux-delivery.ts:52`；`packages/evolution/src/rows/review.ts:130-169,221-224`。

**实锤**：
- `review.turnEnd` 第一行 `const settings = this.settings()`（`service.ts:335`）。v6 的 off 分支是“直接 legacy：既有 `review.turnEnd`（不读 settings）”——**调用方不预读 settings 不等于 turnEnd 不读**；turnEnd 仍读。若 settings 抛错（测试替身选择性抛 review keys），turnEnd 抛错，rows 监听器的 catch（`rows/review.ts:221-224`）会记 `auto-review-delivery-failed`。这与 v6 I1“不读 settings、不记诊断”、矩阵“off + settings 抛错 → legacy 不读 settings”矛盾。
- `review.run` 第一行也读 settings（`service.ts:536`）；aux 运行结束后的通知判定 `const settings = review.settings()`（`aux-delivery.ts:52`）在 off 的旧 aux 路径也会执行（v6 说“off 不读 settings”，但要保留 reviewNotice 行为就必须读）。若为了“off 不读 settings”删掉这次读取，会改变 off 下的通知语义（不是 legacy）。
- 另外，按 M2，真实生产 `entries()` 抛错时读白名单就已经 readError，不会得到 `off`。所以“off + settings 抛错”这个矩阵行只能由**选择性抛错**的测试 reader 制造，不是生产可发生状态；把它当作 I1 的验收场景会误导实现。

**最小修正**：
- 二选一并在全文一致：
  - A（推荐，最小改动）：保留 legacy 服务内部的 settings 读取。把 I1/矩阵改成“off 不**新增**白名单预读，不记**白名单**诊断；legacy 自身对 settings 的读取与失败行为原样保留（turnEnd 抛错仍由行级 catch 记 `auto-review-delivery-failed`；aux 通知仍按 reviewNotice 读取）”。off+settings 抛错的测试断言“与 0.78 相同（throw → 既有 catch 诊断）”，不要断言“不读/不记”。
  - B：真要“off 不读 settings”，给 `turnEnd/run/deliverAuxReview` 增加可选的已解析 `settings` 入参，auto-delivery 在 off 时传“全默认 settings”（不读 config）；但这样 off 的用户配置在 settings 故障时被忽略，属于语义变更，不推荐。

---

### M4. attach-failed 诊断写在必然失败的 runtime 里，没人能读到；“请查看诊断”不可执行

**位置**：v6 §3.3 `:123-125`、诊断 `:172,177`、COPY-DECK `:130`；`packages/evolution/src/rows/runtime.ts:43-73,142-148`；`packages/evolution/src/domain/policy/ports.ts`（`InMemoryDiagnostics` 进程内 200 条）；`packages/evolution/src/rows/curator.ts:29`、`memory.ts:31`、`skill-authoring.ts:33`（均 `inject = ['evolution']`）。

**实锤**：
- v6 要求 `attachModelPolicyGate` 在 `ctx.provide('evolution', host)` **之前**调用；失败 → 记 `model-whitelist.attach-failed` 诊断 + throw → runtime apply 失败。
- 现有 runtime：`diagnostics = new InMemoryDiagnostics()` 是 `apply` 内**局部对象**（`runtime.ts:52`）；`ctx.provide` 在 `:73`；`registerCommands`/`registerEvolutionRoutes` 在 `:142-143`，都在 try 内且在 provide 之后；catch 把 `runtime.apply-failed` 记到**同一个局部 diagnostics**（`:146`），`home.close()`，rethrow（`:147-148`）。attach 失败发生在 provide 之前 → 不会 provide `evolution`、不会注册命令/诊断路由；所有 rows `inject=['evolution']` 不挂载；`InMemoryDiagnostics` 不持久、无其他读者。
- 结果：`model-whitelist.attach-failed` 和 `runtime.apply-failed` 两条记录随失败的 runtime 一起消失，诊断页（`diagnostics.view` 路由/命令）根本不存在。用户唯一可能看到的是 Cordis Loader 的插件失败日志/异常消息；而 COPY-DECK 让用户“请重启或查看诊断”——诊断页此时不可用。v6 把 attach-failed 视为可解释性的关键失败面，却没有可观察通道。
- 附带：attach 失败导致整个 runtime（review/merge/history/commands）不启动；这是 fail-closed 的激进取舍，用户可能只看到“Evolution 挂了”而不知是白名单保护挂载失败。

**最小修正**：
- 把**用户可见文案放进抛出的 Error message**（`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。…原因: <detail>`），让 Loader 的插件失败展示/宿主日志能带出；同时用平台可用 logger（`ctx.logger`/console）写一条带 `attach-failed` code 的日志。throw 仍是最后动作。
- 如果坚持“诊断页可见”，必须让诊断存储与读取通道独立于失败 row（例如写 home 内持久诊断文件并让 Doctor/诊断命令从宿主侧读取，或把诊断路由注册移到 gate 之前且不依赖 `evolution` 服务）；否则删掉“查看诊断”字样，改为“重启；若仍失败请查看宿主日志”。
- G0 增加“attach 失败可观察性”验收：实际制造失败（临时 stub `ctx.on` 缺失/抛错），断言用户在宿主日志或 UI 能看到带白话的错误，而不只是单测里 `diagnostics.list()` 有一条（该 list 在生产失败路径不可达）。

---

### M5. curator skipped 的白话与 `{route}` 没有定义数据载体；`run().message` / `ResultCard` / commands 的现有路径不会自动显示

**位置**：v6 §3.4 `:142,145`、`:30`；COPY-DECK §6 `:156-159`；`packages/evolution/src/domain/curator/service.ts:384-425`；`packages/evolution/src/domain/curator/run.ts:227-255`；`packages/evolution/src/domain/curator/report.ts:100`；`packages/evolution/src/platform/commands.ts:145-153`；`packages/evolution/src/client/workbench/pages/Curator.tsx:45-72`；`packages/evolution/src/client/models/curator.ts:36-50`；`packages/evolution/src/platform/routes.ts:499` + `serviceResult`。

**实锤**：
- `report.ts:100` 的 `llm` 只有 `{enabled,status,code?,warnings?}`，**没有 message/route 字段**；加 `'skipped'` 后，跳过文案里的 `{route}` 只能塞进 `warnings[0]`（可行但 v6 未写）。
- `run()` 末尾 `message` 是固定模板：`完成：stale …，归档 …，待批 …，合并 …，失败 …。`（`service.ts:392-393`）。`/evolution curator run` 走 `curatorResult → formatResult`，只打印 `value.message`（`commands.ts:145-153`）；所以命令输出仍是“完成：…”，不会出现“自动整理已跳过模型挑选：…”。`run()` 的 `llm` 虽保留在返回值，commands 目前不看它。
- 工作台 `curator.run` 经 `routes.ts:499 serviceResult` 返回整对象，`llm` 能透传；`normalizeCuratorRun` 目前丢弃 `llm`（`client/models/curator.ts:36-50`），v6 计划保留；但 `ResultCard`（`Curator.tsx:45-72`）目前既不显示 `message` 也不显示 `llm`。COPY-DECK 允许 ResultCard 显示同义短句 `已跳过模型挑选（白名单）`，所以它可仅凭 `llm.status==='skipped'` 渲染短句；命令路径则必须依赖 `message` 或 `llm.warnings[0]` 才能带 `{route}`。
- 自动 tick 的 `service.run()` 结果被丢弃（`rows/curator.ts:70`），唯一可见的是 report artifact 的 `llm`（`run.ts:244` 已把 `input.llm` 写进 report）和 run.finish 的 `llm:'skipped'` 字符串（`service.ts:412`）。v6 写“`service.run()/status()/CuratorRunResult` 保留 `llm`”，但 `status()` 的类型 `CuratorStatusData` 没有 `llm` 字段，只有 `runs[].result` 里一个字符串；别把“status 保留 llm”当报告展示依据。
- 结论：按 v6 字面实现（只加 `'skipped'` union、保留 `llm`、`ResultCard`/命令显示 `message`）→ 命令与 ResultCard 可能都显示通用“完成：…”，违反 COPY-DECK §6 的“命令/工作台可见 `自动整理已跳过模型挑选：…（{route}）`”。

**最小修正**：
- 在 dev 侧定义唯一跳过句构造（含 route 与 reason）：`llm = { enabled:true, status:'skipped', code:'MODEL_WHITELIST', warnings:[skipSentence] }`（或给 `llm` 显式加 `message` 字段，需同步 `CuratorReport.llm` 类型与 report schema 版本考虑；用 `warnings` 最省）。
- `run()` 返回的 `message` 在 skipped 时追加该句（如 `message: 完成：… + ' ' + skipSentence`，或 `llm?.warnings?.[0]` 前置）；commands 的 `/evolution curator run` 自然带出；ResultCard 优先显示 `llm.status==='skipped'` 的短句/`llm.warnings[0]`，并保留普通 `message`。
- condense 同样从同一 helper 取句；测试断言 `run().message`、命令输出、normalize 后 ResultCard、report.llm 四处都含 route 文案；删掉“status() 保留 llm”的表述（改为“run.finish 的 result.llm 字符串保留；展示走 run()/report()”）。

---

## 二、低项（不阻塞，但建议一并改）

### L1. prepend “平台不支持 → attach-failed”不可检测；I4 的“早于其它 ask”过宽

- **位置**：v6 `:29,52,71-72,123-125`；rc5 `vendor/cordis/src/events.ts:124,155,319`；`packages/experimental/auto-review/src/index.ts:745-785`；`packages/experimental/hooks-claude-code/src/index.ts:247-252`；`packages/core/tools/src/pipeline.ts:312-340`。
- **实锤**：rc5 支持 `{prepend:true}`，`ctx.on` 返回 disposer，**不返回是否采纳 prepend**。宿主若 `ctx.on` 存在但忽略第三参（旧 Cordis），注册成功、监听器追加到末尾，attach 不会失败——`attach-failed` 无法覆盖“平台不支持”。另外 prepend 是 `unshift`：**后注册**的 prepend 监听器会排在 evolution 前面；rc5 的 auto-review 也用 prepend，若它比 evolution 晚挂载，会在 evolution 的 deny 之前先跑 `classifyRisk`（不过它的 `askUser` 只在 `await next()` 返回 allow 后调用，故不会抢在 deny 前弹审批；hooks-claude-code 的 ask 是非 prepend 追加，evolution prepend 会先于它）。
- **修正**：`engines.dsh` 已钉 `0.3.0-rc.5`（`packages/evolution/package.json`），把“prepend 可用”写成 rc5 版本契约而非运行时探测；`attachModelPolicyGate` 的失败分支只承诺“`ctx.on` 缺失/抛错/返回值不是函数 → attach-failed”。G0-3 增加“evolution 之后注册的 prepend ask-before-next 监听器”用例，明确边界；I4 改为“在所有已注册的 prepend 监听器与全部非 prepend 监听器之前；之后注册的 prepend 监听器仍可能排在其前”，或由宿主保证加载顺序。

### L2. `ModelRoute` 放在 domain，却要求 platform 的 `readGovernanceRoute` 返回它；与“platform 不 import domain”分层自相矛盾；端口签名与转发也要写死

- **位置**：v6 §6.1 `:254,270,281`；§3.4 `:140`；`packages/evolution/src/platform/curator-model.ts:14-53`；`packages/evolution/src/rows/curator.ts:38-44`；`packages/evolution/src/domain/curator/service.ts:32-34`。
- **实锤**：`ModelRoute` 定义在 `domain/model-whitelist/model.ts`（v6 `:254`），而 `platform/curator-model.ts` 要导出 `readGovernanceRoute(config): ModelRoute`（`:270`）——platform 必须 import domain 的类型，违反 `:281` own 规则。另：domain 的 `CuratorModelPort`（`service.ts:32-34`）目前只有 `complete(input)`，v6 只说 platform 的 `complete(input, route?)`；domain 端口与 rows/curator 的包装器（`curator.ts:39` 只接收 `input` 并调 `live.complete(input)`）都必须同步改成 `complete(input, route)` 并**把 route 透传**给 `createCuratorModelPort(..., route)`。否则 `#nominate/condense` 传的 `gate.route` 被包装器丢弃，helper 二次读 config，`判定 route===调用 route` 与“单次解析/port 不二次读 config”只在“config 不变”时巧合成立。
- **修正**：把 `ModelRoute`、`routeKey`、`UNKNOWN` 提到 `shared/`（或 `shared/contract.ts` / 新 `shared/model-route.ts`），domain 与 platform 都只依赖 shared；或 platform helper 返回结构化 `{provider:string;model:string}`、domain 的 gate 接受结构类型。明确列出 `CuratorModelPort.complete(input, route?: ModelRoute)` 与 rows/curator 包装器的 `complete(input, route)` 转发，加单测：gate 返回 route 与 port 实际 `service.stream({provider,model})` 参数相等，且 config 在两次调用间变化不影响。</br>

### L3. `evaluateEnable` 用 `invalidCount>0` 判 invalid，可能漏掉“mode 非布尔、名单合法非空”的 on-invalid

- **位置**：v6 §3.1 `:87-91`；§3.5 `:151-152`；COPY-DECK `:83-96`。
- **实锤**：`readWhitelist` 对“mode 其他类型”写 `on-invalid（models=合法 list 子集、invalidCount计数）`，没有说 mode 本身贡献 `invalidCount`；若 `invalidCount` 只数坏 list 条目，则 mode=`'true'` + 合法非空 list → state=`on-invalid`、invalidCount=`0`、count>0 → `evaluateEnable` 返回 `ok:true`。于是“on-invalid 开启阻止”不成立（UI 状态说配置无效，但 enable.ok 允许开启；开启动作写 `mode=true` 恰好修复，算可用行为，但与 `:151`/COPY-DECK `:88` “invalid → alert+展开”不一致，且 `whitelistView.invalidCount=0` 与 on-invalid 状态矛盾）。
- **修正**：定义 `invalidCount` 包含“非法 mode 本身 +1”，或 `evaluateEnable` 先判 `state==='on-invalid' && !readError → invalid`；补测试 `mode:'true' + 合法非空 list → enable.invalid`。
- 同时确认：`off + 合法非空` → ok（已对）；`off + 空` → empty（已对）；`off + 坏条目` → invalid（已对）；`readError` 先于 invalid（已对）；空 list + mode true → empty（已对）。

### L4. condense 的 gate 先于 `readDoc/SKILL_NOT_FOUND` 会把“技能不存在”说成“因白名单跳过模型挑选”

- **位置**：v6 `:143`；`packages/evolution/src/platform/commands.ts:403-422`。
- **实锤**：旧流程 `model 可用 → readDoc → SKILL_NOT_FOUND → 调模型`。v6 写“先判 model 存在 → 同一 gate → 拒绝则 skipped…；允许则 model.complete”，gate 在 readDoc 前。若治理模型不在名单且目标技能不存在，命令输出“自动整理已跳过模型挑选：…”而不是 `SKILL_NOT_FOUND`；用户无法从提示看出技能名写错/不存在；且“模型挑选步骤”本来就不会发生，报“已跳过”是误诊。
- **修正**：顺序定为 `model 可用（NOT_IMPLEMENTED）→ readDoc（SKILL_NOT_FOUND）→ gate → model.complete → 空输出/写回`；或在 v6 明确“gate 先于存在性且 skip 优先”并接受此误诊（不推荐）。G0-11 加“名单外 + 不存在技能”用例。

### L5. “默认字面量只在 helper 一处”与 config schema 默认值冲突；G0-11 的 grep 断言会失败

- **位置**：v6 `:31,140,145,307`；`packages/evolution/src/platform/config-schema.ts:127-129`；`packages/evolution/src/platform/curator-model.ts:21-22`；`packages/evolution/src/platform/merge-aux.ts:20`。
- **实锤**：`config-schema.ts:127-129` 早已有 `curatorProvider: z.string().default('deepseek-official')`、`curatorModel: z.string().default('deepseek-v4-pro')`；就算把 `curator-model.ts:21-22` 的兜底搬进 `readGovernanceRoute`，源码里仍有两处字面量。`merge-aux.ts:20` 也会调用 helper（merge 不门控，正确）。
- **修正**：把断言限定为“**运行时回退**字面量只在 `readGovernanceRoute` 一处（config-schema 默认值不计）”，或让 helper 不再写回退、直接信任 schema 默认（但空串/缺失时仍需回退，建议保留并修正断言口径）。顺带在 §3.4 明确 `merge` 用 helper 只是路由解析、不过 gate。

### L6. G0 覆盖缺口（补进 §8）

- 加：attach-failed 可观察性（M4）；真实 `ConfigPort` 全键抛错下的 auto/aux/view/gate 一致性（M2）；off + settings 抛错的 legacy 期望（M3）；命令/ResultCard skipped 文案含 route（M5）；rows/curator 无 llm 时 condense NOT_IMPLEMENTED（M1）；`mode` 非布尔 + 合法非空（L3）；名单外 + 不存在技能（L4）；后注册 prepend ask-before-next 监听器（L1）。
- 现 G0-3 只测“前置 ask listener”；G0-11 已有“模型不可用先 NOT_IMPLEMENTED”，但按当前 rows 接线它过不了——是好的拦截点，应保留并让它驱动 M1 的修正，而不是在实现时改成“测试走 domain 无 model 端口”。

---

## 三、已核实成立（v6 这些点与源码一致，可保留）

1. **condense 旁路确实存在，收进 domain 的方向正确**：`platform/commands.ts:402-428` 直接 `createCuratorModelPort(deps.config, llm)`（`:405`）→ `model.complete`（`:414`）→ `deps.write.execute({action:'update',...})`（`:423`），不经 `CuratorService/#nominate/`写门；`curator-model.ts:21-22` 在 `complete` 内读配置并内联默认；`rows/curator.ts:38-44` 与 commands 各建端口。v6 把判定/调用 route 收归 `CuratorService` + `readGovernanceRoute`、commands 变薄壳，方向正确（实现细节见 M1/L2/L4）。
2. **rc5 `prepend` 真实可用且先例成立**：`vendor/cordis/src/events.ts:124,155,319`（`{prepend?:boolean}`，`options.prepend ? 'unshift' : 'push'`）；`packages/experimental/auto-review/src/index.ts:785` 使用 `ctx.on('tools/pre-execute', ..., {prepend:true})`；`pipeline.ts:312-340` 先 `waterfall('tools/pre-execute', exec, ...)`，再 `serviceAsk`（ask 决策）、再 `checkGuards`、再 dispatch；deny 直接短路到最终错误结果（无 ask/body）。`hooks-claude-code/src/index.ts:247-252` 的 ask 是非 prepend 追加，evolution prepend 先于它；auto-review 的 ask 只在 `await next()` 返回 allow 后执行（`:766-780`），evolution deny 时不会弹审批。故“rc5 上 deny 早于 shipped ask/approval/body”成立（边界见 L1）。
3. **runtime apply 失败的 fail-closed 形态成立**：`attachModelPolicyGate` 放在 `provide('evolution')` 之前；memory/skill-authoring/curator/review 行都 `inject=['evolution']`（`rows/memory.ts:31`、`skill-authoring.ts:33`、`curator.ts:29`、`review.ts:41`）；`rows/runtime.ts:145-149` catch 关 home 并 rethrow → 这些行的工具不会以“无门”形态注册。问题只在 attach-failed 诊断可观察性（M4）。
4. **curator 报告链路判断正确**：`report.ts:100` 联合确实只有 `off|ran|unavailable`；`run.ts:244` 已把 `input.llm` 写进 report；`service.ts:384-394` 把 `#nominate` 结果映射为 `llm` 并传入 `runCuratorPass`；`run.finish`（`:412`）只存 `llm.status` 字符串；`client/models/curator.ts:36-50` 的 `normalizeCuratorRun` 确实丢 `llm`；`Curator.tsx:45-72` ResultCard 不显示 message/llm；`commands.ts:145-153` 只打 message；`service.status()/report()`（`:161-164,269-282`）现状如上。加 `'skipped'`、保留 `llm`、显示 message 的清单方向正确（载体见 M5）。
5. **`SKILL_ACTIONS` 14 个 = 3 读 + 11 写**：`skill-write-service.ts` 的 `SKILL_ACTIONS = ['review','list','inspect','create','update','patch','delete','write_file','remove_file','restructure','extract','feedback','pin','unpin']`；`review/list/inspect` 为读，其余 11（含 `feedback/pin/unpin`）为写，与 v6 `:129,303` 一致。
6. **`evaluateDelivery` 顺序除 settings 预读外自洽**：off→legacy；`reviewEnabled===false`→off-by-switch；`foreground!==true`→not-foreground（不记诊断）；`reviewMode==='inject'`→requires-aux；`started!==true || routes 空 || !last`→model-unknown；on-invalid/on-empty/not-allowed/allow→pinned=last。`not-foreground` 不进诊断/plainReason 枚举，与 COPY-DECK §4 一致。
7. **`ackDelivery(false)` 语义与 v6 描述一致**：`service.ts:309-330` 未 accepted 时只在 `plan.oneShot==='completion'` 回滚 completion one-shot 并清 latch，cadence debt 保持；`accepted` 才在 inject+cadence-debt 消费。skip 后“cadence 保留、completion 回滚、下一允许强轮再排”成立。`aux-delivery.ts:36-50` 的 `review.run` catch 会 ack(false) 且不吞错（v6 要求入口抛错不吞、ack false 保留）。
8. **`liveConfigPort.get` 读的是同一 `host.config`，`readWhitelist` 捕获后 fail-closed 的写门语义成立**：写门路径 `readWhitelist` 抛 → on-invalid+readError → `evaluateToolGate` 拒绝；不会因读失败放行。
9. **COPY-DECK §5 工具拒绝模板**：5 reason × 2 tool（memory/skill_manage）共 10 条逐字模板均含 `[PROTECTED]`、双语设置路径、tool/action、model（或 unknown）、`do not retry`，无省略号；`info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}` 与 pipeline 的 `denialInfo` 透传一致（`pipeline.ts:334-340` 把 `info` 放进 `error.info`）。`skill_manage` 只读 3 action 放行、其余/缺 action 当写，和 `toolText` 的 `{action}`/`未指定动作` 对应。
10. **`readWhitelist` 五场景与 `evaluateEnable` 除 L3 外一致**：off 仍解析 list 以显示修复提示、off+合法非空 enable ok、off+空 empty、off+坏条目 invalid、mode true+合法非空 on、true+空 on-empty、true+坏值/非数组 on-invalid、readError 优先；`routeKey=trim(provider)+'\0'+trim(model)` 大小写敏感、展示名不参与，能保序去重；只读/搜索/`memory` 视图不拦、`feedback/pin/unpin` 属写的口径在 domain 单入口收口正确。

---

## 四、需验证 / 未验证（不冒充实锤）

- rc5 真实宿主下 `tools/pre-execute` 的**完整**注册顺序（shipped composition 中 auto-review、hooks-claude-code、tool-jobs、workspace-changes、evolution 的加载先后；后注册 prepend 监听器是否可能返回 ask-before-next）。
- DSH Loader 在 runtime apply 失败时实际向用户展示什么（决定 M4 的最小修正：Error message 是否足够，还是必须外置日志/持久诊断）。
- `configEditor.entries()` 在真实宿主抛错的触发条件与恢复行为；`review.view()` 失败时 ReviewPage 实际展示（是 FailureBlock 还是保留旧数据）。
- `sessionProjections.getProjections(session, ['modelSelection'])` 在无 agent/PTC 嵌套/子代理/job child 下对 `exec.agent.session` 的可用性与时序（v6 指向 `model-selection.ts:73-91`、`session-projection/index.ts:561-579`；后者的路径在 rc5 是 `packages/session/session-projection/src/index.ts`，键名是 `modelSelection` 且 view 为 `{lastUsed,next}`，实现时应以实际键名为准）。
- `runWithReviewModel(modelRoute ?? UNKNOWN)` 的 ALS 是否能贯穿 `createReviewPorts → tools` 的 in-process 工具调用（G0-4 待真机/集成）；旧 aux 运行中开模式、并发/嵌套。
- 真实模型、桌面、8 语、390/800、暗色、读屏、fresh profile `remote.models`、condense 真机（全部 G0 未跑；v6 §9 已声明，不重复要求）。
- v6 行数预算（rows ≤1450、platform 等）为估算，需 AST 实测；本评审未运行任何构建/测试。

---

## 五、替代 / 更优解（供 v7 取舍）

1. **配置故障只保留一个判定入口**：`readWhitelist` 已经捕获全部配置读取异常；auto/aux 在拿到 snapshot 后先处理 readError（不读 settings），只有“snapshot 正常但 settings 抛错”才是 config-invalid。这样不需要在 auto、aux、write gate、UI 各写一套优先级，也符合“单一读取/解析/快照权威”的 I8。比 v6 的“try settings 抛错→config-invalid + evaluateDelivery 再判 readError”少一条不可达分支。
2. **view 不依赖 settings 才能暴露 readError**：rows/review 先取 snapshot，再 `try review.view()`；失败时返回带 `whitelist.readError` 的最小 view 或让 `review.view` 接受已解析 settings。否则“readError 状态”在真实故障中永远被 query 失败盖掉。
3. **模型不可用用能力探针而不是 `undefined` 端口**：现有 rows/curator 的惰性包装器是为了“llm 晚挂载也能用”；保留它就必须给端口加 `available()` 或让包装器抛带 code 的 typed error，domain 映射 `NOT_IMPLEMENTED/NEEDS_LIVE_SESSION`。这同时解决 M1 和 `#nominate` 的“model===undefined 优先”形式化问题。
4. **attach 失败用异常/日志做主通道，诊断环只记录非致命事件**：诊断页/环形缓冲依赖 runtime 成功启动；用它记录“导致 runtime 启动失败”的错误在结构上不可达。抛出带完整白话的 Error + 平台 logger 是最小且真实的通道；若要做持久诊断，需要独立于 evolution 的存储/读取者，不建议在首版加。
5. **跳过文案只构造一次**：`curatorSkipSentence(route, t)` 同时用于 `llm.warnings[0]`、`run().message`、commands、ResultCard、condense 输出；避免 commands 与 UI 各自拼句导致 route 不一致。`CuratorReport.llm` 用既有 `warnings` 承载即可，不扩 schema 字段。
6. **prepend 的契约写成版本事实**：`engines.dsh` 已钉 rc5；在文档/测试里写“rc5 上 prepend 生效；后注册 prepend 监听器可排其前”，不要承诺运行时能识别“忽略 prepend 的旧 Cordis”。若必须覆盖旧宿主，只能在插件加载前要求平台版本/特性声明，而不是靠 `ctx.on` 返回值。

---

## 六、必须修清单（按优先级）

1. **M1**：定义 condense 无 LLM 的可达判据（`available()`/typed unavailable 或 resolver），确保真实 `evolutionCurator` 路径返回 `NOT_IMPLEMENTED`；补 rows 级测试。
2. **M2**：配置读取故障统一分类：auto/aux 先处理 `snapshot.readError`，aux on-invalid 区分 readError；view 在 settings 失败时仍能暴露 `whitelist.readError`；用全键抛错 reader 测 auto/aux/view/gate/写门一致。
3. **M3**：修正 I1/矩阵：要么让 legacy 服务接受已解析 settings（不推荐），要么明确“off 不新增预读；legacy 既有的 settings 读取/抛错/诊断原样保留”，并把测试期望改成 legacy 实际行为。
4. **M4**：attach-failed 的用户可见通道落地（Error message + logger 或外置持久诊断），同步 COPY-DECK 指引；G0 加实际失败可观察性验收。
5. **M5**：定义 skipped 的 `{route}` 文案载体（`llm.warnings[0]` + `run().message`）并落到 commands/ResultCard/condense；补四处文案断言；删“status() 保留 llm”的表述。
6. **L1**：I4/prepend 表述收窄到 rc5 已注册顺序；G0-3 加后注册 prepend 监听器边界。
7. **L2**：`ModelRoute` 移到 shared（或平台侧结构类型）；domain `CuratorModelPort` 与 rows 包装器补 `route` 形参并透传；加 route 一致性/配置变化测试。
8. **L3**：`evaluateEnable` 对 mode-invalid 的判定补全（invalidCount 含非法 mode 或检查 state）；加 `mode:'true' + 合法非空` 用例。
9. **L4 / L5 / L6**：condense 顺序明确；默认字面量断言口径修正；补齐 G0 缺口。

> 说明：M1–M5 均为“按 v6 文字直接实现会得到与 v6 自身承诺/G0-11/COPY-DECK 不一致的行为或不可达分支”，不是文案偏好；L1–L6 为低成本收口。修完 M1–M5 并明确 L2/L3 后可再送全新独立评审。
