# R7 · 协议/可落地性透镜（第三轮独立评审）

- 评审者：wl3-r7-protocol（全新独立上下文；未参与 v1–v4 撰写，未引用他人评审结论）
- 被审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v4.md`，sha256 实测 `61f9ac1fbf3ec4aaa3ccb209ecdfa41c3c59b3026de3d04645af05e832ff4ba0`（与派单一致）
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，HEAD `7befffaa3`（`git log`：`7befffaa3`/`0f1257a09` 均为 docs(design) 提交，设计基线 `0f1257a09` 之后无产品源码改动，属实）；平台 rc5 干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`
- 方法：只读源码逐条回查；未写实现、未改其它文件、未运行宿主/浏览器/安装/测试/verify-budget（预算数字未复测）
- 范围：协议与时序、执行路径覆盖、配置/UI 接缝可落地性、G0 覆盖与 `pass` 诚实性

## Verdict

**`changes-required`**

存在 1 个高严重度阻塞项（单一判定函数 `evaluateDelivery` 的分支表漏掉「白名单模式 off → 原行为」，按其自身列出的顺序会破坏默认关闭下的 inject 模式与轮中加载会话，直接违反 I1 与「默认关闭零变化」）和 1 个中严重度阻塞项（curator 自动 LLM 提名门选定的落点「省略/禁用 LLM port、不改 domain/curator」既无法区分自动 tick 与手动/工作台 `curator.run`，又会把白名单跳过误报成 `NEEDS_LIVE_SESSION`）。其余为低严重度/边界/未验证项。两个阻塞项都是**设计文本/落点层面**的错误，不需要推翻整体方案（C′ 的轮次来源、root pre-execute、runtime 挂门、domain 单入口、ALS、V1 桶均可落地）。

---

## 高严重度（必须改）

### H1. `evaluateDelivery` 没有「模式 off → 原行为」分支；按 v4 写死的顺序实现，默认关闭会打断 inject 模式、轮中加载轮次，并在 off 时记白名单诊断

- 设计位置：v4:117-122（判定纯函数）、v4:123-128（deliver 集成）、v4:63-64（I1/I2）、v4:200（off 不记诊断）、v4:216/239（矩阵「off＝原行为」）。
- v4:117-122 列出的返回分支只有：`off-by-switch`（仅 `reviewEnabled=false`）→ `requires-aux`（`reviewMode==='inject'`）→ `model-unknown`（`started!==true || routes.length===0 || !last`）→ `config-invalid` / `empty-list` / `not-allowed` → `allow`。**全文没有 `modelWhitelistMode` 非 on 时返回「走旧路径」的分支**；v4:122 明确写「顺序：reviewEnabled → inject → 路由/名单」。
- v4:124-128 的 deliver 集成同样只特判了 `reviewEnabled === false`，其余 completed 轮一律进入 `evaluateDelivery`；只有 `config-invalid`（list 非法）与 `empty-list`（list 空）才提及 `rawCfg`，而 `mode` 只被用于「on+invalid」判定，没有任何 `mode off` 的出口。
- 源码回查（现有默认行为）：
  - `domain/review/service.ts:379-388`：`completed` 时 `planDelivery({mode: settings.reviewMode, ...})` 返回 `inject` plan，`rows/review.ts:149-169` 才调用 `agent.inject` 注入；`resolveReviewSettings` 的 `reviewMode` 默认 `'aux'`、可显式 `'inject'`（`domain/review/service.ts:66-67`，`evolution-all/cordis.patch.yml` 的 review 行可写 `reviewMode`）。
  - 因此在白名单**默认 off**、用户现有配置为 `inject` 时，v4 的 `evaluateDelivery` 第二步 `reviewMode==='inject'` → `requires-aux` skip → `deliver` 跳过 `review.turnEnd` 且不注入。**所有 inject 模式用户的自动复核在升级后静默消失**，这不是「on→off 后恢复原逻辑」，而是升级即坏。
  - 同理 off + `started=false`（轮中加载/热重载）或 `routes` 为空（无 assistant 消息的轮次）命中 `model-unknown` → 跳过 `turnEnd`，而现行为是 `rows/review.ts:215-225` 无条件调 `review.turnEnd`（`service.ts:334-410` 会照常结算 notice window/pending debt）。
  - skip 分支按 v4:127 记 `review.model-whitelist-skip` 诊断，直接违反 v4:200「mode off 不记任何白名单诊断」。
- 「off 无副作用」目前只存在于 I1、§3.8 矩阵、on→off 行（v4:63,216,239）的**意图层**；实现者与测试若以 §3.2 的单一权威函数为准，就会得到错误行为。用户硬标准要求单一判定权威、不静默失败；这里是默认路径上的规格自相矛盾。
- 最小修正（改 v4:117-122、123-128、122 的顺序句）：
  1. `evaluateDelivery` 第一分支改为先归一化配置：`const cfg = readWhitelistConfig(rawCfg, readError)`；**`readError!==true && cfg.mode==='off'` → `{kind:'legacy'}`**（不记诊断、不要求 routes/started、不看 reviewMode、不判名单）；`readError===true`/mode 非布尔/on+invalid 仍走 on 路径（`config-invalid`），不得被 legacy 吞掉。
  2. `deliver` 的 completed 分支：`reviewEnabled === false` 照旧；否则 `evaluateDelivery`；`legacy` → 调现有 `review.turnEnd`，aux plan **不带 pinned** 入队（`auxQueue.push(sessionId, plan, turn, acc.messages)` 保持旧签名语义），让入口在 mode off 时继续 `createReviewPorts(..., selection)` 的 `selection ?? agent.model.current()` 旧路径；只有 on→allow 才带 `pinned:last`。否则即使 off 也把 `last` 当 pinned 传入，会在「turn 结束到 aux 执行之间用户切换模型」时改变旧行为（旧代码 `platform/review-aux.ts:48` 读 `agent.model.current()`），仍违反 I1。on→off 且已带 pinned 的队列项按 v4:239 用 pinned，可保留，但需在函数返回值上区分 `legacy`（无 pinned）与 `on-allow`（有 pinned）。
  3. 顺序句改为：**「配置归一化：off → legacy；readError/非法 → on+invalid → `config-invalid`；on 时 reviewEnabled → inject → 路由/名单」**。
  4. 矩阵与 G0-13 增加可执行用例：off+inject（必须仍注入）、off+started=false（仍 turnEnd）、off+空/非法 list（仍原行为、零诊断）、off→on→off、on+readError（必须 `config-invalid` 而非 legacy）、on→off 时已入队（无 pinned 走 `current()`）。
- 为什么不是「低/文案」：这是默认关闭路径的功能回归 + 诊断噪声，且是单一判定函数的缺口，不是措辞问题。

---

## 中严重度（必须改）

### M1. curator「跳过自动 tick 的 LLM 提名」落点不成立：共享 model 端口无法区分自动/手动 `run()`，且「省略/禁用端口」会被 `#nominate` 转成 `NEEDS_LIVE_SESSION` 误报

- 设计位置：v4:181（§3.5：「实现落点：`rows/curator.ts` 自动 tick/run 路径…条件省略/禁用 LLM port…不改 `domain/curator` 核心服务，手动 `/evolution condense` 与用户操作不拦」）、v4:91、v4:234-235（矩阵「自动 tick」vs「curator 手动 condense / … / 工作台 / … / 用户操作 不拦」）、v4:388（G0-11）。
- 源码回查：
  - `rows/curator.ts:38-44` 只构造**一个** `model` 端口对象并注入唯一的 `CuratorService`（`:44`）；`rows/curator.ts:66-75` 的自动 tick 调 `service.run()`；`platform/commands.ts:304-306` 的 `/evolution curator run` 调同一个 `svc.run({ignoreGates:true})`；`platform/routes.ts:499` 的工作台路由 `curator.run` 也调 `.run({ignoreGates:true})`。三者走同一个 `CuratorService.run`、同一个 `model.complete`。
  - `domain/curator/service.ts:365-390`：`run()` 内 `if (settings.llmReview) await this.#nominate(scan)`；`#nominate`（`:286-290`）在 `this.#model === undefined` 时返回 `{status:'unavailable', code:'NEEDS_LIVE_SESSION', detail:'…no live model port…'}`；`:299-321` 在 `model.complete` 抛错时也返回同样的 `NEEDS_LIVE_SESSION`；`run` 把两者统一写进 `llm = {enabled:true, status:'unavailable', code:'NEEDS_LIVE_SESSION', warnings:[detail]}`，后续 `runCuratorPass` 报表/运行记录按此落盘。
  - 结论（实锤，仅凭已读代码）：
    1. **范围**：若按 v4 字面在 `rows/curator.ts` 的共享 `model.complete` 里做「条件省略/禁用」，则自动 tick 与用户 `/evolution curator run`、工作台 `curator.run` **无法区分**，要么一起被跳过（违反 v4:235「工作台/用户操作不拦」与 §3.5「用户操作不拦」），要么需要设计未写明的 ALS/旁路标记（等于隐藏的调用者身份通道，且「不改 domain/curator」下 `run()` 本身没有 origin 入参可依赖；`actor`/`ignoreGates` 只是调用参数，自动 tick 与手动 run 都可能为 `{}` 或 `{ignoreGates:true}`，不能当作白名单豁免依据）。
    2. **诚实性**：即使只门控自动 tick，把端口置空或让其抛错都会走 `#nominate` 的 `unavailable/NEEDS_LIVE_SESSION` 分支：运行报告/`/evolution curator report`/工作台会显示「模型不可用/需要 live session」，而不是「因白名单跳过 LLM 提名」；只有额外的 `curator.model-whitelist-skip` 诊断无法纠正这份错误报告。用户硬标准是失败显式、不误导；v4:181 自己要求「跳过 LLM 提名（不调用治理模型）+ 诊断」，当前落点做不到「诚实跳过」。
- 最小修正（二选一，均需在 v4:181/§6.1 与 G0-11 写死）：
  - **方案 A（推荐，长期最优）**：把「跳过」做成 domain/curator 的显式一等结果，而不靠删端口。最小改动：`CuratorServiceDeps` 增一个 `nominationGate?: (route: {provider:string;model:string}) => {allowed:true} | {allowed:false; reason:string}`（或 `CuratorRunOptions` 增 `origin:'auto'|'manual'`）；`#nominate` 在调用 `model.complete` 前先查门，命中则返回 `{status:'skipped', code:'MODEL_WHITELIST', reason}`；`run()` 写 `llm = {enabled:true, status:'skipped', code:'MODEL_WHITELIST', reason}` 并记 `curator.model-whitelist-skip` 诊断；自动 tick 传 `origin:'auto'` 或只对自动 tick 注入门，手动 `curator run` / 工作台 `curator.run` / condense 不传门即为原行为。修改很小、可单测、报告诚实；同步改 v4:181 的「不改 domain/curator 核心服务」与预算（domain 余量 11072，足够）。
  - **方案 B（若坚持不改 domain）**：把范围诚实地收窄为「**包括**手动 `/evolution curator run` 与工作台 `curator.run` 在内的所有 `CuratorService.run()` 都受白名单门控（仅手动 condense/merge 不受限）」，并接受/在 UI/docs 写清 `llm.status='unavailable'`、`code='NEEDS_LIVE_SESSION'` 的语义（或另换 `code`）；但「误报成模型不可用」仍需在报告文案与诊断里消歧。此方案与用户/设计现有范围句冲突，需用户确认，不推荐直接采纳。
  - G0-11 的通过判据应改为：① 自动 tick + 治理模型不在名单：不调治理模型、确定性规则产出与基线一致、报告/诊断显示白名单跳过而非 `NEEDS_LIVE_SESSION`；② 手动 `/evolution curator run` 与工作台 `curator.run` 在治理模型不在名单时仍走 LLM 提名（方案 A）；③ 治理模型在名单时三条路径均正常提名；④ 读取治理路由的口径与 `platform/curator-model.ts:22-25` 完全一致（`curatorProvider || 'deepseek-official'`、`curatorModel || 'deepseek-v4-pro'`，空串回退——v4 的 `||` 写法侥幸一致，但应引用该文件而不是重写默认值，避免双份默认值漂移）。
- 备注：`rows/curator.ts:66-71` 的 tick 条件只读 `enabled`/`autoStart`，`curator.llmReview` 在 `run()` 内读；若门放在 `run()` 之外，需注意自动 tick 与 `pause`/间隔/首跑门控的交互不得改变确定性规则执行。方案 A 不触碰这些门。

---

## 低严重度（建议，不单独阻塞；H1/M1 修后随版处理）

### L1. aux 跳过时 `ackDelivery(false)` 对 cadence 债务是空操作；债务会保留并在下一个允许的强轮重排——把该语义写进矩阵与测试

- 位置：v4:139、v4:225-229、v4:230；源码 `domain/review/service.ts:310-324`（`ackDelivery`：`!accepted` 只对 `plan.oneShot==='completion'` 回滚 completion；`inject`+`cadence-debt` 只在 accepted 时 consume；aux plan 两者都不是 → **no-op**）、`:467-473,516`（aux 债务仅在 run `completed` 且非 manual 时 consume；completion 未完成时 rollback）。
- 回查结论：v4 写「skip → 不调 LLM、不发通知、`ackDelivery(false)`、诊断」是准确的，但容易被读成「债务已回滚」。实际：aux cadence 债务留在 `book.owed`/`state.pendingDebt`，下次允许的 completed 强轮（或 off 后原逻辑）会重新 plan aux，并以该强轮最后路由为 pinned；completion one-shot 才会回滚并允许重试。`review-disabled`/`requires-aux` 长时间跳过时债务持续保留，直至条件恢复。
- 最小修正：矩阵「旧 aux flush 跳过」「pinned 排队期间移出名单」「入口 reviewEnabled=false/inject」三行补一句「cadence 债务保留，下一允许强轮重试；completion one-shot 回滚」；G0-13 加一条「skip 后下一强轮重试且 pinned 为新轮 last」的断言；`review.view.whitelist` 不展示债务（保持现状静态）。

### L2. aux 入口 live 读取的异常路径未定义；`review.settings()` 抛错会被 `aux-queue.ts:52` 的空 catch 静默吞掉

- 位置：v4:136-140、v4:103-108；源码 `domain/review/service.ts:224-226`（`settings()` → `resolveReviewSettings` → `config.get`）、`domain/review/aux-queue.ts:49-52`（`deliver` 抛错 `catch { /* advisory */ }`，无诊断、无 ack）、`rows/row-kit.ts:93-98,114-121`（`entries()` 抛错会向上冒）、`platform/curator-model.ts:22-25` 同源。
- 回查结论：`readWhitelist()` 闭包按 §3.1 应自带 try/catch 并产 `readError:true`；但 `deliverAuxReview` 入口的 `review.settings()` 没有设计异常处理。若 `configEditor.entries()` 抛错（或 `review.settings` 未来抛错）：aux 项被丢弃、无任何诊断、completion 一步锁（`completionFired`）不会被 `ackDelivery(false)` 回滚——与「不静默失败」冲突（概率低，但路径真实存在）。
- 最小修正：v4:137-139 明确「入口读取整体 try/catch：任一步抛错 → 视作 `on+invalid`（`readError`），skip `config-invalid` + 诊断 + `ackDelivery(false)`」；G0-12 加「aux 入口 config.get 抛错必须出诊断且不吞」。若不愿在入口吞错，则至少给 `aux-queue.ts:52` 的 catch 加诊断（现有空 catch 不得承接白名单判定中的新抛错）。

### L3. 写门挂载「`ctx.on` 缺失时静默 no-op」必须避免；G0-3/G0-9 要断言监听器真的注册成功

- 位置：v4:153-155；源码 `platform/tool-events.ts:363-366`（`attachToolEvents` 在 `typeof ctx?.on !== 'function'` 时直接返回空 disposer，**不报错**）、`rows/row-kit.ts:18-23`（`RowContext` 类型未声明 `on`/`effect` 的 `on`）、`rows/review.ts:230-232`（现有先例靠 `as unknown as` 强转）、rc5 `packages/experimental/auto-review/src/index.ts:745`（root `ctx.on('tools/pre-execute',…)` 先例，说明真实 Cordis ctx 有 `on`）。
- 回查结论：真实 loader 下 runtime 行 ctx 是 Cordis Context，`on` 存在可挂；但 `model-policy` 若照抄 `attachToolEvents` 的「无 on 即空操作」风格，安全门会在无报错下失效。类型上还要扩展 `RowContext`/platform 结构类型，不能只靠 `as unknown as`（平台仓禁新增 `as unknown`，本仓 `verify-structure`/预算需核）。
- 最小修正：v4:153-155 增一句「`ctx.on` 不存在或注册失败 → 写诊断 + 启动失败（fail-closed）/或由 runtime 装配失败处理，不得静默 no-op」；G0-3/G0-9 增加「断言 pre-execute 监听器实际位于 events 列表（或真实拒绝一次写）」的判据；`RowContext` 增可选 `on` 声明（或 platform 结构类型提供 `register()` 返回 disposer 的显式结果）。

### L4. `reviewEnabled`/`reviewMode` 的取值来源与措辞收紧

- 位置：v4:118（`reviewEnabled !== true` 与「用 `=== false` 判」同句）、v4:46、v4:138；源码 `domain/review/service.ts:52-55,66-67,71`（`resolveReviewSettings` 已把 `reviewEnabled` 归一为 boolean 默认 true、`reviewMode` 归一为 `'inject'|'aux'`）。
- 回查结论：只要入参取自 `review.settings()`，`reviewEnabled !== true` 与 `=== false` 等价、`reviewMode==='inject'` 也严格成立；但若实现改为直接读 raw config（如 `config.get`），`'false'`/`null` 等非布尔会得到不同结果。v4:103-108 还让 `readWhitelistConfig` 自己归一 mode/list，两套归一职责相邻，易让人在 `evaluateDelivery` 里直接传 raw。
- 最小修正：v4:117 的签名注明 `reviewEnabled: boolean`、`reviewMode: 'aux'|'inject'` **只接受 `review.settings()` 的有效值**；判定统一写 `reviewEnabled === false`；`deliver` 读取 `review.settings()`（不读 raw）。`evaluateDelivery` 的配置入参统一用 `readWhitelistConfig` 的输出，不重复解析。

### L5. 文档版本标记残留（纯文案）

- v4:411 写「本文件 v3 = 第二轮采纳后的修订稿」、v4:82 标题「源码事实（v3 修订后）」、v4:396「仍需注意…（v3）」、v4:375「本任务只到设计 + 两轮评审」；而本文件是 v4/第三轮。与 v4:1-7 自相矛盾。
- 最小修正：改为 v4/第三轮；§10 增第三轮归档入口；`REVIEW-ROUND-3.md` 落盘后补链接。不影响实现，但评审归档需一致。

---

## 实锤 / 需验证 分列

### 实锤（本人在源码/设计文本眼前核过）

| 项 | 证据 |
|---|---|
| 轮次来源 `assistant/message.message.source={kind:'model',provider,model}` 成立；每步结算后、工具批次前 append | rc5 `packages/llm/llm/src/message.ts:285-295`（`createAssistantMessage` 补 `kind:'model'`）；`packages/core/agent-loop/src/agent.ts:548-565`（append 在 `:568-575` `tools.execute` 之前） |
| 失败/重试只写 `assistant/attempt`，不产生 `assistant/message` | `agent-loop/src/agent.ts:487-505,523-530`（error/aborted/max-tokens/retry 路径），`:548-565` 仅成功且非 error/aborted 的 finish 才建 message |
| `turn/end` 数据形状 `{turn, reason:{kind}}`；现有 `data.reason.kind` 读法正确，`completed` 可判；非 completed 含 `aborted`/`blocked`/`max-tokens` | `agent-loop/src/agent.ts:324,337-344,390-410`；`rows/review.ts:218-220`；v4:124-127 的 completed 门控以此为准（v4:231 括号写「aborted/error」略窄，但实现按 `reasonKind==='completed'` 不会误伤 max-tokens/blocked） |
| `normalizeSessionFeedEvent` 纯函数、对未知事件返回 null，提前到 `sessionAudited` 前不改变 accumulator 语义可行 | `platform/tool-events.ts:407-421`；`rows/review.ts:171-177`（现状先 `sessionAudited` 再 normalize） |
| `request/header` 是 `modelSelection.lastUsed` 唯一来源；wire view 为 `{lastUsed,next}`；`lastUsed` 只存 `{provider,model,reasoningEffort?}`；`requestHeader()` 返回 EpochHeader 且含 `.config` | `packages/core/agent/src/model-selection.ts:59-61,73-91`；`packages/core/session/src/session.ts:189`；v4:85 读法 `values.modelSelection.lastUsed` 与 `header.config` 与源码一致 |
| `getProjections(subject, keys)` 同步公开；可按 session 读 | `packages/session/session-projection/src/index.ts:561-579`；服务注册名/可从 runtime 行 `ctx.get('sessionProjections')` 到达：**需 G0-1 实测**（本次未验注册名） |
| `tools/pre-execute` 是公开 waterfall，decision 形状 `{kind:'allow'|'deny'|'cancel'|'ask', reason?, info?}`；`deny` 早于 ask/guards/body；模型见 `Error: <reason>`；`info` 进错误对象；`exec.arguments` 为已解析冻结参数、`exec.agent` 为调用方 agent；root 监听先例存在 | rc5 `packages/core/tools/src/events.ts:18`；`contracts.ts:249-280,311-330,473-485`；`pipeline.ts:312-340`；`auto-review/src/index.ts:745`；v4:86,155-156 的组装与源码一致 |
| PTC 内层调用携带 `agent` 且走 `executor.prepare`（即 pre-execute） | rc5 `packages/core/tool-registry-ptc/src/ptc.ts:568-579,645-647`；覆盖结论仍需 G0-3/G0-4 真机验证 |
| aux 内工具经 `platformTools.execute({calls, signal, agent})` 走同一平台管线；`runWithEditRound` 只包 `#executeAux`，ALS 放同处可覆盖 aux 工具循环 | `platform/review-aux.ts:108-138`；`domain/review/service.ts:565-568`；`domain/skills/edit-round.ts:10-21,23-25` |
| `createReviewPorts` 目前从 `agent.model.current()` 取 provider/model；加第 4 参 `selection?` 的改法可行（142 行文件、函数 98 行，仅改 1 行表达式；`aux-delivery.ts:29` 与 `aux-queue.ts:18,50` 的 `createPorts` 类型需同步扩为 4 参，否则 TS 报 extra arg） | `platform/review-aux.ts:45-51`；v4:133 只写了 `createReviewPorts` 签名，**未写 `aux-delivery.ts`/`aux-queue.ts` 的 `createPorts` 类型更新**——实现时一并改 |
| `memory` 工具只有写动作（add/replace/remove 及 operations[] 批写），无读动作 →「memory 全写」成立；`skill_manage` 14 动作，`review/list/inspect` 读、`feedback/pin/unpin` 写、`extract` 写 → 分类正确 | `domain/memory/memory-model.ts:26`；`rows/memory.ts:36-43`；`domain/skills/skill-write-service.ts:51`；`rows/skill-authoring.ts:58-61` |
| `ackDelivery(false)` 的债务语义（见 L1） | `domain/review/service.ts:310-324,467-473,516` |
| curator 三路径共享同一 `CuratorService.run`/`model`；`#nominate` 对缺端口/抛错都产出 `NEEDS_LIVE_SESSION` → M1 实锤 | `rows/curator.ts:38-44,66-75`；`platform/commands.ts:304-306`；`platform/routes.ts:499`；`domain/curator/service.ts:286-290,299-321,365-390` |
| `evaluateDelivery` 分支表缺 off 出口 → H1 实锤（文本内部矛盾 + 现有 inject 路径 `service.ts:379-388`、`rows/review.ts:149-169`） | v4:117-128,63,216,239；`rows/review.ts:149-169` |
| 配置读取路径：行 id 为 `runtime/memory/…/review/curator`；`liveConfigPort` 按 `<rowId>.<field>` 从 `configEditor.entries()` 即时取，runtime 行 config 在 all/host 均存在；因此 `review.modelWhitelistMode` 的读取对 runtime 挂门可行 | `packages/evolution-all/cordis.patch.yml:8-90`；`packages/evolution-host/cordis.patch.yml:7-`；`rows/row-kit.ts:110-121`；`rows/runtime.ts:44-50,68-73`；review 行在 all/host 均启用（`disabled` 仅由 `profileContext` 控制） |
| 客户端 configForms 支持 `snapshot.revision` 与 `mutate(ops, expectedRevision?)`，冲突重试用最新 revision 的 UI 设计有 API 支撑；现有 `saveFieldAction` 未传 revision，新 actions 可传 | `client/platform/context.ts:29-43`；`client/workbench/settings/settings-ops.ts:15-26` |
| runtime 行在 all（12 行）与 host（8 行）均挂载，是 memory 等行的依赖；memory 行在 host 为 `modelTool:false`，skill-authoring 仅 all → 写门挂 runtime 的生命周期论证成立 | `evolution-all/cordis.patch.yml:5-12`；`evolution-host/cordis.patch.yml:5-20` |
| 第五个「写门挂 runtime、review 行只留路由/门」不改变 `tools/pre-execute` 触发范围：root 监听与 agent-scoped 调用匹配，auto-review 先例 | rc5 `auto-review/src/index.ts:745`；`core/tools/src/events.ts:14-18` |

### 需验证（设计已列 G0 或本次未及）

- `sessionProjections` 服务在 runtime 行 `ctx.get` 可达、`exec.agent.session` 在 native/PTC/aux/子代理/无 agent 各路径存在与可读（G0-1/G0-3）。
- `assistant/message` 真机事件在失败重试/混合/工具步的实际条数与顺序（G0-2）。
- `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 在 rc5 configForms 的投影、默认值、`mutate set`、坏值不拒载 row（G0-6/G0-9）——若平台只接受类型化叶子，按 v4:41 的 union 回退；本次未验。
- `remote.models` 在只装 family 的 fresh profile 是否在服务图（G0-5）；`--deep`/`nominate` job child 工具面与只读保护（G0-8）。
- ALS 在真实 aux 工具循环 + 并发/嵌套下的保留与 `UNKNOWN` 拒绝（G0-4）。
- 行失败粒度（review 行未激活/白名单坏数据/其他字段非法）与 runtime 门读取 `undefined` 的边界（G0-9）。
- 预算 AST：rows ≤1496–1500、platform、client、fn.ge80、`createReviewPorts` ≤100、`SettingsPage`/`ReviewPage`/`buildRunChecks` 槽位、`tests.maxSpec`、scripts（G0-10）；本次未运行 `verify-budget`。
- 真实模型强/弱轮次、真实工具拒绝呈现、桌面端、8 语母语、390/800、暗色、读屏（v4:394,402；发布门槛）。

---

## 替代方案 / 更优解

1. **H1**：在 `evaluateDelivery` 内先做配置归一化并返回 `legacy`（单一权威），`deliver` 只按 `legacy / off-by-switch / skip / allow` 分派；不要把「mode off」判断放回 `deliver` 或 `rows/review`（那会变成两处判定，正是要避免的双路径）。`legacy` 不带 pinned，保证 off 下 aux 仍用 `agent.model.current()`。
2. **M1**：推荐方案 A（domain 增显式 `nominationGate`/`origin` + `llm.status='skipped'`）。备选「门放 `rows/curator.ts` 自动 tick 外层，通过 ALS 让 `model.complete` 感知自动来源」能少改 domain，但引入第二套 ambient 状态、且 `run()` 报告仍会写 `NEEDS_LIVE_SESSION`，不满足诚实性；不推荐。把门做进 `#nominate`（或 `run` 调 `#nominate` 前）单点、可单测、自动 tick/手动 run 都显式。
3. **写门**：runtime root pre-execute + domain 单入口是当前架构下最优点；把配置所有权迁到 runtime 以在 review 行故障时仍 fail-closed 属架构变更（v4:78 已说明另立设计），本版接受「review 行未装 → 白名单随模块关闭」的边界，但必须在 docs/`security-and-operations.md` 与发布记录写明（v4:74,78,400 已要求，实现/发布时兑现）。
4. **轮次缓存**：`TurnRouteTracker` 单独存 `{started,routes,last}`、TTL 30min/cap 1024（与 `TurnAccumulatorStore` 一致，`domain/review/turn-accumulator-store.ts:1-40`）；注意 tracker 对**所有**会话累计（v4:115），会话数上限与 audited accumulator 同量级时，TTL 过期会退化为 `started=false`（on 下 `model-unknown` 跳过，方向安全），实现时让 cap 独立且不挤占 accumulator。无需另立方案。

---

## 仍成立项（v4 中经源码核对没问题、建议保留）

- 轮次看 `assistant/message.message.source`（非 `request/header`、非 `current()`、非 `lastUsed` 集合）；忽略 `reasoningEffort`、精确 `{provider,model}` 对象身份；失败重试不计入——源码支持（见上表）。
- 看门 `tools/pre-execute` 在平台唯一公开、先于审批/guards/body、模型可见文案带 `Error:`、`info` 落 durable 的路径成立；「不改工具 schema/描述、不新增 error code」可落地。
- 写门挂 `rows/runtime.ts`、review 行只留自动复核门/路由的层次划分成立（all/host 均有 runtime；review 行未装边界诚实声明）。
- 写门仅拦 `memory` 全写与 `skill_manage` 写（含 feedback/pin/unpin，未知/缺 action 按写），放行 `inspect|list|review`、`skill`、`skill_search` 与其它工具，符合用户确认 5。
- ALS `UNKNOWN` 哨兵（旧 aux 运行中开模式 → 拒绝）与 pinned 优先、非 aux 用 `lastUsed` 回退 `requestHeader`、绝不读 `current()/pending`——源码路径与判据一致。
- `ReviewService.run` 总是绑定 `modelRoute ?? UNKNOWN` 放 `runWithEditRound` 外层可行且必要（`service.ts:565-568`）；platform 不 import domain、domain 单入口纯函数回调解耦成立。
- curator 自动 LLM 提名属于范围缺口、须门控（确定性规则/手动 condense/merge 不管）的方向正确；只是落点要按 M1 改。
- C2 冻结 + V1 独立桶（V1.count=2、101、46）方向与 G06 账务自洽；`PARAM_CARDS` 追加到 review 字段末尾、volatile 顺序与 `config-schema` 一致的要求正确（具体计数待 G0-10/G06 实测）。
- `review.view` 只增静态 `whitelist:{mode,count,reviewMode}`、砍 `lastSkip/lastDenied`、诊断白话 + 原文回退、`ReviewPage` 状态优先级——与现有 `review.view()`/`ReviewPage` 接缝相容（`rows/review.ts:116-123`、`service.ts:587-606`）。
- 配置草稿/冲突用最新 revision 重试、恢复默认安全顺序（先关 mode 再 unset 列表，不依赖多 op 原子）、`reviewMode` 守卫在 action 层——与 `ConfigFormLike.mutate(ops, expectedRevision?)` 接口兼容。
- 文件/shell/外部同步旁路、`reviewEnabled=false`+白名单 on 写门仍生效、子代理按自身会话、桌面/真实模型未验证的声明——边界表述诚实，需在 docs/UI/发布记录兑现。

---

## 未验证（本次评审明确未做）

- 未运行 `verify-budget`、任何单测/集成测试、rc5 宿主机、浏览器、桌面端；未安装/未发布。预算数字（rows 1492/1500 等）与 `SettingsPage` 80 行等统计未复测。
- 未核对 `configForms` 源码对 `z.any()`/`.volatile()` 的实际投影行为（G0-6）；未验证 `remote.models` 在 fresh profile 的服务图（G0-5）；未验证 `sessionProjections` 的注册名与 `ctx.get` 可达性（G0-1）；未验证真实模型强弱轮次与 job child 工具面（G0-8、发布门槛）。
- 未审 `COPY-DECK.md` 文案与 8 语（属产品/文案透镜）；未审 v3→v4 未列出的其他改动 diff（本报告只针对 v4 文本 + 源码）。

## 必须修清单（进入实现前）

1. **H1**：`evaluateDelivery` 增「配置归一化 → off 返回 `legacy`（不记诊断、不要求 routes/started、不看 reviewMode、不读名单）」为第一分支；`deliver` 的 `legacy` 走现有 `turnEnd` 且 aux **不带 pinned**；修正 v4:117-128 的签名/顺序/集成描述与 v4:122 顺序句；补 off+inject / off+started=false / off+空或非法名单 / on+readError（不得 legacy）/ on→off 的测试矩阵。
2. **M1**：放弃「省略/禁用 LLM port」落点，改为 `#nominate` 前显式门（推荐 `nominationGate`/`origin:'auto'` + `llm.status='skipped'` + `curator.model-whitelist-skip` 诊断）；同步改 v4:181/§6.1/G0-11 与范围句；G0-11 四判据（自动跳过真实不调模型且报告非 `NEEDS_LIVE_SESSION`、确定性规则一致、手动 `curator run`/工作台仍提名、治理路由取自 `platform/curator-model.ts` 同一默认值）。
3. **L1–L4 随 H1/M1 一并落**：L1 矩阵/测试写明 skip 后 cadence 债务保留与重试；L2 入口读取异常显式 `on+invalid`+诊断+ack(false)（或至少给 `aux-queue.ts:52` 的 catch 加诊断）；L3 写门「`ctx.on` 缺失/注册失败不得静默 no-op」，G0-3/G0-9 断言监听器实际生效，`RowContext`/`createPorts` 类型同步；L4 `reviewEnabled/reviewMode` 只取 `review.settings()` 有效值并统一 `=== false`。
4. **L5**：清掉 v4 内 v3/两轮评审的残留标记，第三轮归档落盘后补链。

> 说明：H1 与 M1 均不需要否定 C′ 架构；修完这两项并补测试矩阵后，其余项不构成设计层阻塞。I5「review 行未激活/配置不可读 → 白名单随模块关闭、不称无条件 fail-closed」按用户规则属可接受外部边界，条件是 docs（含 `security-and-operations.md`）与发布记录明确写出且 G0-9 交付回查证据；当前 v4 文本已写入，保留并兑现即可。
