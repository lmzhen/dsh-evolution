# R4 协议/可落地性透镜 · 模型白名单设计 v2 独立评审（round 2）

- 审查对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v2.md`（sha256 `749b8ae6e8a7a8c887398a669661edc43836f52c493283b697b4c857e9ab0965`，380 行；与任务给定 sha 一致）。
- 核对源码：仓库 `D:\dsh\dsh-evolution-1.0` 实际 HEAD `0f1257a0989152d00dd59b2fe162f7c6a9ca549b`（**设计 §头部写的基线 `1f906523c` 与当前树不符**；本文所有 `path:line` 按当前树核对）；平台 rc5 干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 方式：只读审查；不运行宿主/浏览器/安装，不引用任何未亲眼核对的他人结论。标注：**实锤**＝当前源码可直接证明；**需验证**＝源码未见或只能靠真机/运行时探针。
- 结论针对 v2 的**协议与可落地性**，不代替架构/产品透镜。

## Verdict

**`sound with fixes`**：v2 换到 `assistant/message.source` 轮次路由 + `tools/pre-execute` 单点写门 + 投影 `lastUsed` + aux pinned/ALS 的主骨架，经 rc5 源码核对成立（每步模型、deny 时序、deny 文本与 durable info、PTC/aux 的 agent 传播、root 监听覆盖均佳）；但存在 **1 个可被弱模型利用的实锤放行缝（旧 aux 运行中开白名单，无 pinned/无 ALS 回退 `lastUsed`）**、**1 个 aux 执行前漏复检 `reviewMode` 的实锤缝**、**curator LLM 整理可自动写技能而设计未获用户豁免**、**`lastSkip` 无写入归属**，以及若干竞态/跳过语义/UI 接缝需先钉死。**问题都在既有骨架上可局部修，不需改平台或推翻方案。**

**推荐最小切片**（不要按 v2 §8 的 Phase 1「host 先行、UI 后置」原样走）：

1. **Slice A（1–2 天，只读探针 + fake）**：跑 G0-1..G0-6 外加本文新增 **G0-9..G0-13**；重点先证 `tools/pre-execute` root 监听在真实 rc5 loader 下收到 native/PTC/aux 三种调用、ALS 可读、`sessionProjections` 在 row ctx 可读。任一失败就停。
2. **Slice B（单版本内完成，host + 配置 + 最小多选 UI）**：domain policy/context、`platform/model-policy.ts`、`rows/review.ts` 路由与门控、aux 复检（白名单 **+ reviewMode**）、**所有 aux 运行都绑定 ALS（无 pinned 用 UNKNOWN 哨兵，模式开时拒绝）**、2 个 `.volatile()` 字段、`review.view.whitelist`（含 `lastSkip` 的唯一写入点）、最小多选面板（无搜索/无全选）；同时一次性完成 G06/parity/settings-save/config-schema 计数 DCR（见 §6），不把「只有配置没有 UI」或「只有 host 没有 DCR」的半成品发布出去。
3. **Slice C**：文案/诊断白话/8 语/390/文档全量刷新 → rc5 fresh 真机 + 真实强弱模型验收 → 发布级独立复核。curator 豁免或改门（H3）必须在 Slice B 前由用户确认。

---

## 一、错误 / 不可实现 / 需修正的声明（高→低）

### H1【高 · 实锤】旧 aux 运行中开启白名单：无 pinned、无 ALS，写门回退 `lastUsed` 可放行由非白名单模型执行的工具写入

设计 §3.2（L111-113）只在 `deliverAuxReview` **入口**按 live 配置复检；§3.3（L142）说 `runWithReviewModel`「仅当 modelRoute 有值」；§3.7 只覆盖「on；aux 执行中把 P 移出名单」（有 pinned 的情况）。**漏了「模式关闭时已启动/已入队、运行中或入口读完配置后才开启白名单」的旧 aux：它没有 pinned、`ReviewService.run` 不会绑定 ALS，写门会走 `currentReviewModel()` 为空 → 投影 `lastUsed` 回退。**

源码链（实锤）：

- `platform/review-aux.ts:45-51`：aux 实际执行模型取 `agent.model.current()`（`const modelSelection = (agent as ...).model?.current?.()`，`platform/review-aux.ts:48`）。
- `core/agent/src/model-selection.ts:106-121`：`current()` = `pending ?? lastUsed ?? options`；`recordedSelection()` 先 `state.pending` 后 `state.lastUsed`（`model-selection.ts:118-121`）。
- `core/agent/src/model-selection.ts:73-90`：`pending` 由 `model/selection` 事件写入（`:78-81`），`lastUsed` 只在 `request/header` 时更新（`:82-85`）。
- `domain/review/aux-delivery.ts:27-29,36-42`：现入口直接 `agents.get` → `createPorts` → `review.run`，没有「模式开启时无 pinned 就跳过」的检查（这是 v2 要加的）；但**已经在跑的 aux 不会再经过入口**。
- `domain/review/service.ts:565-568`：ALS 唯一可绑位置（`runWithEditRound` 处）；设计只在该处「仅当 modelRoute 有值」包 `runWithReviewModel`。
- `core/tools/src/pipeline.ts:312-340`：写门在 `tools/pre-execute`，按设计 §3.3 第 4 步（L126-129）ALS 空则读 `sessionProjections.lastUsed`。

最小反例（可复现路径）：

1. 白名单 off。强模型 S（之后会进白名单）的轮次完成；用户切到弱模型 W（发出 `model/selection`，**尚未发下一次请求**，`lastUsed` 仍为 S，`pending` 为 W）。
2. 上一轮队列/正在跑的旧 aux 用 `current()`=**W** 启动（`createReviewPorts` 在 aux 真正开始时才读 `current()`）。
3. 用户此时开启白名单模式（或 aux 已启动、入口读到的还是 off，随后才开）。
4. 旧 aux 调用 `memory`/`skill_manage` 写：ALS 无 pinned → 回退 `lastUsed`=S → S 在白名单 → **放行**；实际执行模型是 W。若 aux 启动时 `current()` 还是 S，则归因只是碰巧正确，但写门并未验证「谁在执行」。
5. 即使没有切模型，只要用户在旧 aux 的 LLM 调用/工具循环期间开启模式，该 aux 的写入也不应被 `lastUsed` 放行——设计自己的矩阵也承认「aux 执行中把 P 移出名单 → 后续每次 live 检查拒绝」，但这条路径没有 P 可查。

影响：直接违反「弱模型不应修改 skill/记忆」和 §1.2 I3/I5「aux 由 pinned P 执行、无 pinned → 不运行、fail-closed」。窗口是「模式 off 时启动的 aux + 模式在其运行中（或入口读配置之后）被打开」，但用户开启白名单的时机恰好常发生在刚切弱模型之后，不是纯理论。

最小修正（二选一，推荐前者）：

- **修正 A（推荐，改 ALS 契约）**：`ReviewService.run` 对**所有** aux 运行都绑定 `runWithReviewModel(modelRoute ?? UNKNOWN)`（`UNKNOWN` 是 domain 内哨兵/空路由，不是 `undefined`）。写门在 mode on 时：`currentReviewModel()` 返回 `UNKNOWN` → deny `model-unknown`；返回有效路由才按名单判；只有**不在任何 review 运行内**（ALS 完全未设置）才回退 `lastUsed`/`requestHeader`。mode off 时写门直接 `next()`，不读 ALS，旧 aux 行为不变（仍用 `current()`）。这样旧 aux 在模式开启后无论谁在跑，工具写入一律拒绝；同时不改变 off 行为。
- **修正 B（补充）**：写门 deps 增加 `isAuxActive(sessionId)`（`ReviewService.isReviewRunActive` 已有，`domain/review/service.ts:574-576`；row 已向 `evolutionReview` 暴露，`rows/review.ts:122`）。mode on + ALS 空 + `isAuxActive(exec.agent.session.id)` → deny `model-unknown`。若同时保留 A，B 可作为第二道保险（例如 ALS 因意料外异步链丢失时）。
- 必加测试（G0-9）：旧 aux 运行中 mode 由 off→on，其工具调用 deny、`error.info.reason='model-whitelist'`、无落盘、无通知逻辑不变；mode off 全程保持原行为；并发两条 async 链（旧 aux + 新直接调用）互不串 ALS。

> 附带澄清：**手动 `/evolution review`、`/evolution learn` 不是 `ReviewService.run`，不会命中 H1**。它们只是 `agent.inject` 注入 user 提示（`platform/commands.ts:207-223,479-495`），随后的写入是普通 agent 步骤的直接工具调用，`lastUsed` 就是当前步模型，弱模型会被拒。`--deep` / `curator nominate` 走 job 子会话，工具体另有 `job-child-read-only`（`rows/memory.ts:221`、`rows/skill-authoring.ts:218`；`jobs/specs.ts:65-68` 还要求 prompt 不写）。全仓 `ReviewService.run` 的生产调用者只有 `domain/review/aux-delivery.ts:36` 一处（已 grep `*.ts`）。所以 §3.6 对 `--deep`/learn 的担心可收窄为「确认 job 子会话模型归属与只读体生效」，不是本设计的新门。

### H2【中高 · 实锤】白名单开时只复检「是否允许的模型 + 是否 aux 入队」，没有在执行前复检 live `reviewMode`；模式被手工切成 inject 后，已入队/运行中的 aux 仍会运行

设计 §3.4（L147）说「`reviewMode === 'inject'` 且白名单 on → `deliver` 不规划/不注入」；§3.2 aux 执行复检（L111-113）只写了 `model`/白名单 `allowed`，**没有查 `reviewMode`**。`review.settings()` 在 `domain/review/service.ts:224-226` 可取，`resolveReviewSettings` 只在 `modeRaw === 'inject'` 时为 inject（`domain/review/service.ts:66-67`）。

反例（实锤路径）：白名单 on + aux，强轮次 T1 已入队 aux（pinned S，合法）；用户在队列等待期间把运行位置手工改成 `inject`（UI 会阻止，但部署/手工配置可达成，设计 §3.4 L151 明确把「手工配置 inject+白名单开」列为支持的状态）。`deliverAuxReview` 只看白名单，S 仍合法 → aux 照跑，与「白名单只允许 aux」「inject 下自动复核不运行」矛盾；写仍由 S 执行（写门合法），但**自动复核本身不该在 inject 模式跑**。

最小修正：`deliverAuxReview` 在现有 live 白名单复检旁加一条：`review.settings().reviewMode === 'inject'` 且模式 on → 不调 LLM、`ackDelivery(false)`、诊断 `review.model-whitelist-skip reason=requires-aux`、return。注意 `deliver` 在 `turnEnd` 后对 `plan.mode==='inject'` 的抑制（§3.2 L110）本身是对的，但**只覆盖「aux→inject 竞态导致 turnEnd 返回 inject plan」，不覆盖「aux plan 已入队后切成 inject」**。加测试：入队后切 inject → flush 不调 LLM、无通知、ack(false)、无写入。

### H3【中高 · 实锤 · 范围需用户确认】curator 的 LLM 整理（`curator.llmReview`）可自动归档/合并技能，白名单既不拦也未获用户豁免；用户只说了「merge 命令不用管」

设计 I6（L48）、§1.3（L56）、§3.6（L166）、§5.1 范围句（L213）把「curator 自动整理」列为不受影响，理由写「curator 使用治理模型/活跃门控，不改」。但任务给的用户硬约束只豁免 **merge 命令**；「同时弱模型不应修改 skill/记忆」没有说治理模型例外。源码显示 curator 不是纯确定性规则：

- `rows/curator.ts:38-44`：注入 `model` 端口；`:66-75` 每 60s tick 在 `enabled && autoStart` 时 `service.run()`（自动路径）。
- `domain/curator/service.ts:379-386`：`settings.llmReview` 为真时 `#nominate(scan)`，其 `archiveCandidates`/`nominations` 进入 pass（`:286-318`，`prunings` 直接并入归档候选 `:318`）。
- `domain/curator/run.ts:69-77`：`settlePlan`：`policy.requiresApproval` 为 false 时直接 `host.home.apply(stamped)`；`:86-110` 归档、`:112-137` 合并。
- `domain/curator/consolidate.ts:89-107`：审批由 `evaluateApprovalGate` 决定；`platform/config-schema.ts:27-30` `approvalConfig.enabled` 默认 `false`（自动应用）。
- 治理模型来自 `platform/config-schema.ts:127-129` 的 `curatorProvider`/`curatorModel`（默认 `deepseek-official`/`deepseek-v4-pro`），与轮次白名单无关；`curator.llmReview` 默认 `false`（`config-schema.ts:95`），但用户可在设置页打开。

因此：用户打开 `curator.llmReview`、审批关闭（默认）、开启白名单后，**一个不在白名单的治理模型**可以经由 curator 自动归档/合并技能（不经过 `memory`/`skill_manage`，写门看不到）。这是「弱模型（会话模型）不能改技能」之外的独立模型写路径，设计自己把它划出范围却未列为需用户确认项。

最小修正（先定范围再动手）：

1. 把「curator 的 LLM 整理是否也受白名单限制」列为**待用户确认项**，不得在 I6 里默许。两种落法二选一：
   - **A（推荐，最小一致）**：白名单 on 时，`#nominate` 的模型路由（`curatorProvider/curatorModel`）不在白名单 → 不跑 LLM 提名（确定性规则仍跑），诊断记录 `review.model-whitelist-skip reason=not-allowed, scope=curator`；在名单 → 照跑。只加一个 pre-check，不改 curator 写入层。
   - **B**：白名单 on 时，把 curator 的 LLM 提名产生的 archive/consolidate 强制降级为待批（`requiresApproval` 强制 true）或直接不生成计划；确定性规则归档仍自动（非模型写）。
2. 无论 A/B，都要改 §5.1 范围句与 §1.3：不要笼统写「不影响：…自动整理」，改为准确的「与模型无关的自动整理规则仍自动执行；治理模型提名…」。
3. 若用户明确说「curator 也豁免」，则在 §0.1 增加用户确认条目和 UI 范围句，不能只在设计里写 I6。

> `merge` 是用户明确豁免，不在此项；但注意 `merge.author` 也是模型驱动的技能作者（`jobs/specs.ts`/`jobs/merge-author-port.ts`），只是结果经 merge 提交/审批。UI 范围句应写「合并（按你的决定不受白名单影响）」，并在文档注明 merge 的模型作者路径也是豁免的一部分。

### H4【中 · 实锤】`review.view.whitelist.lastSkip` 只有形状、没有所有者/写入接缝；诊断 `record` 不能反哺视图

设计 §4（L200-202）声明 `ReviewPage` 展示「最近一次跳过/拒绝」`lastSkip`，但：

- `rows/review.ts:116-123` 的 `view: () => review.view()`；`domain/review/service.ts:587-606` 的 `view()` 只返回 settings/state/lastRun/...，**没有 whitelist 字段，也没有 lastSkip 存储**。
- 自动复核跳过发生在 `rows/review.ts` 的 `deliver` 或 `domain/review/aux-delivery.ts`（后者只拿到 `diagnostics(code, detail)` 回调，`aux-delivery.ts:20,43-45,52`，写不了任何内存状态）。
- 写门拒绝发生在 `platform/model-policy.ts`（新增，只有 `diagnostics` 依赖）；`host.diagnostics.record` 是给诊断页/doctor 的 sink，设计没有说可读回，也没有说谁在 `view()` 里合并。
- 跨会话：`review.view` 是行级/工作台级视图，不是会话级；`lastSkip` 若全局共享，页面在用户看别的会话时显示另一个会话的跳过/拒绝，与 §4（L204）自己拒绝「显示当前会话模型（多会话误导）」的理由相同。

最小修正：定义唯一写入点，例如在 `ReviewService` 增 `recordWhitelistSkip({sessionId, reason, models, action, at})`（只存进程内一个对象或按 session 小表），`view()` 里带 `whitelist: {mode, count, reviewMode, lastSkip}`；`rows/review.ts` 的 deliver skip、`aux-delivery`（通过 `review` 自身方法，不再经 diagnostics）、`platform/model-policy`（row 传回调）三处都调它。`ReviewPage` 文案写「最近一次跳过（任意会话）」或按 `sessionId` 只在匹配时显示；测试多会话切换不串。或者干脆第一版**不做 `lastSkip` 展示**，只留诊断，减少一个未定义状态——如果保留，必须把写入点写进 §6.1 分层与 §6.4 测试矩阵。

### M5【中 · 实锤】「skip 不调用 `turnEnd`」会连带跳过 `turnEnd` 里的非复核收口；设计对 non-completed 轮/notice 窗口/重启合并的语义未定

设计 §3.2 L109 说 skip 时「直接 return；不调用 `review.turnEnd`（不推进 cadence/completion 计数、不增/耗债务、不设 notice、不改变 one-shot）」，L110 又说「诊断只对 completed 白名单 skip 记录（避免 aborted 噪声）」。这两句并存意味着 **aborted/error/max-tokens 的弱轮也 skip**（不记诊断），但 `turnEnd` 并不只做复核规划：

- `domain/review/service.ts:334-410`：`turnEnd` 内还负责 (a) `#debt.mergeDue(sessionId, state.pendingDebt)`（`:338`）——把持久化的 pendingDebt 合进内存债本；`#debt` 是内存对象，不调 `turnEnd` 就不会合并；(b) `settlesHere` 结算 outstanding notice 窗口（`:345-351`）；(c) `advanceReview` 的 `advancedDebt` 对非 completed 轮仍会推进/合入（`:353-360,390-393`）；(d) `completionToolCalls` 累积（`:343-344`）。
- 设计只描述了「不增/耗债务」，没有说 outstanding notice 的结算、非 completed 轮、重启后 persisted `pendingDebt` 由谁在下一个允许强轮处理（矩阵只有一句「旧 pending debt 由下一允许强轮按现有 turnEnd 处理」）。
- 边缘反例：强轮 T1 的 aux 结果通知插入 → 用户在弱轮 T2 认领（`noticeEvent(claimed, turn=T2)`，`rows/review.ts:188-191`）→ T2 skip `turnEnd`，`book.notice` 不结算（`settlesHere` 只在 `turnEnd` 内）；只要之后不再出现强轮，`notice` 一直 outstanding，且 `pendingDebt`/`completionFired` 的持久化状态与内存 `#debt` 可能长期不一致（重启后 `mergeDue` 要等下一个 `turnEnd`）。若之后白名单关闭、下一轮 T3（`T3>=T2`）则会在 `turnEnd` 结算并 `settlesHere` 返回 null——即关闭后的第一轮被旧 notice 吃掉一次触发，用户可能不解。功能上不丢数据，但这是**行为改变**，必须显式规定。

最小修正：

1. 明确「白名单 skip」只针对 **completed** 轮；non-completed 轮（aborted/error/blocked/max-tokens）**照旧调用 `turnEnd`**（不产生 plan，不触发复核，但保留 notice 结算/债务推进），与「诊断只对 completed」一致。若产品坚持 weak aborted 也不计数，则需在 `deliver` 里单独做 notice settle + debt merge，并写测试与文档。
2. `reviewEnabled === false` 的判定放到 `reviewMode==='inject'` 之前（当前 evaluateTurn 顺序 L101-103 先判 inject，会为 reviewEnabled=false 的 inject 配置记录 `requires-aux` 诊断，和「不记白名单 skip」矛盾）。
3. 测试矩阵补：弱轮 skip 时 pending notice 的认领/结算、强→弱→强、弱轮后关闭白名单、重启后 persisted pendingDebt、non-completed 弱轮；断言 `#debt`/持久化 state 与诊断一致。

### M6【中 · 实锤】`readWhitelistConfig` 对「读取抛错」没有定为 fail-closed；`undefined|false → off` 的写法容易被实现成 catch→off

设计 §3.1（L82-86）：`modeRaw = config.get(...)`：`undefined|false → off`；`true → on`；其他 → on+invalid。没有说 `config.get` **抛异常**（配置服务未就绪/部署 patch 损坏/行配置不可读）时怎么判。

- 若实现包了 `try { ... } catch { return off }`，则运行时读取失败会**静默关闭**白名单，工具写门全部 `next()` → 弱模型可写，违反 I5「配置异常 → 自动复核不运行；写调用拒绝」。
- 若不 catch：写门 handler 抛错会被 `tools/pipeline.ts:345-347` 捕获成 `toolErrorResult(error)`（仍是失败，但 `info` 不是 `PROTECTED/model-whitelist`，文案与诊断不对）；`deliver` 的 promise reject 走 `auto-review-delivery-failed`（`rows/review.ts:221-225`），自动复核不跑——技术上 fail-closed，但形态不符合规范。
- 另外「`undefined → off`」应限定为「字段未配置/默认 false」；不能把「配置整体不可读」也归到 undefined。

最小修正：`readWhitelistConfig` 的输入是 `get` 回调，内部只对 `undefined`/`false` 判 off；`config.get` 抛出或返回非布尔 → 返回 `{mode:'on', invalid:'mode'}`（等价 `config-invalid`），并让 `deliver`/写门/aux 复检都按 fail-closed 走（deny/skip + 诊断），不要 catch 成 off。补测试：get 抛错、get 返回 `"true"`、返回 `null`、`0`、`{}`；模式 on + list 读取抛错 → deny/skip `config-invalid`；模式 off + list 非法 → 放行且不记诊断。

### M7【中 · 实锤】`modelWhitelistMode` / `reviewMode` 的阻断规则不能只靠「SettingsPage 只增保存/通知接线」+ 不改 `saveFieldAction` 签名；需要明确拦截层，且 `modelWhitelistMode` 与 `reviewMode` 不能走通用 `saveFieldAction` 的裸写

- `client/workbench/settings/SettingsField.tsx:50-55`：switch 直接 `props.onSave(next)`；`:56-65`：select 先 `onDraft`，点保存才 `onSave(text)`。
- `client/workbench/settings/SettingsPage.tsx:80`：`onSave` 一律 `saveFieldAction(opsCtx, card.row, field, value)`；`settings-ops.ts:14-26` 的 `saveFieldAction` 不做任何白名单/跨字段判断，直接 `form.mutate(saveOps(field, text))`。
- 设计 §5.2（L219）只写「`settings-ops.ts` 新增 `saveRoutesAction`（或组件回调）…不改 `saveFieldAction` 签名；`SettingsPage` 只增保存/通知接线」，§5.3（L244-247）又要求：
  - off→on：读**已保存** `reviewMode` 与列表，inject 阻止、空列表阻止并展开面板；
  - `reviewMode` 改 inject 且白名单 on：阻止保存 + alert；
  - 字段级「恢复默认」在模式 on 时确认后**原子** `[unset modelWhitelist, set modelWhitelistMode=false]`——但现有 `resetFieldAction` 是单字段 `unsetOp(field)`，`SettingsField` 的「恢复默认」只传 `field`，没有多 op 通道。
- 这不是不可实现，但设计不能只说「只增接线」：必须明确**由谁拦截**（建议：`SettingsPage` 新增 `saveWhitelistAware(field, value)`，按 `field.key` 分派：`modelWhitelistMode`、`reviewMode`、`modelWhitelist` 三类走新 action；其余仍走 `saveFieldAction`；`resetFieldAction` 对 `modelWhitelist` 走新 `resetWhitelistAction`，确认后一次 `mutate([unset, set mode=false])`）。`SettingsCard` 的 `onReset` 也要按字段分派。
- `SettingsCard` 还须把 `modelWhitelistMode`/`modelWhitelist` 从通用 `card.fields.map` 的 `SettingsField` 列表中**跳过或归入独立子节**：`SettingsCard.tsx:47-63` 目前对 `card.fields` 无差别渲染；设计说「PARAM_CARDS 仍含两字段」「独立子节（共 10 项）」「现有 8 字段顺序不动」，但没写渲染分组规则。建议 `PARAM_CARDS.review.fields` 保持 10 项元数据（供计数/`settings-save` 断言），`SettingsCard` 渲染前 8 项走通用循环、尾 2 项进 `ModelWhitelistField`（子节）；`field.control === 'modelList'` 不会被 `SettingsField` 渲染（`SettingsField` 的 switch/select/else 三分支没有 modelList，若误入会落进 text input 分支，`SettingsField.tsx:66-73`！**这是实锤的实现陷阱**：必须在进入 `SettingsField` 前分流，不能只依赖 `SettingsField` 里加个分支）。
- `effectiveValue` 对数组走 `controlText` 的 `JSON.stringify` 兜底（`params.ts:166-175`），摘要显示必须走独立 controller，不能复用 `controlText` 输出（设计已说 chips 独立；确认）。
- 模式开时字段级「恢复默认」的确认：现有 `SettingsField` 无确认原语（`client/ui/primitives/` 仅 Button/Switch/ErrorBoundary/cx，已核对 `src/client/ui/primitives` 目录），设计说「确认后一次 mutate」但没定确认 UI（内联二次确认/按钮变「确认关闭并清空」？）。可做但需在 §5.2 写死为内联确认（不弹平台 Modal），并纳入测试。

### M8【中 · 实锤 · 边界】「弱模型不应修改 skill/记忆」的威胁模型只覆盖 `memory`/`skill_manage` 两个工具；通用文件/Shell 工具仍可能改到技能/记忆落盘文件

- 写门只匹配 `exec.name === 'memory' | 'skill_manage'`（设计 §3.3 L124）。平台的 `skill` 工具是只读加载（`rc5 packages/skill/tool-skill/src/index.ts:122-190` 只 `skills.list/get`，无写），`skill_search` 只读，这部分没问题。
- 但 Evolution 的 `skillsRoot` 是真实目录（`rows/skill-authoring.ts:251` `skillsRoot: host.paths.skillsRoot`，`:253-258` 从 `skills/<id>/<rel>` 读支持文件），记忆也在 home/文件中（`rows/memory.ts:208` 的 `memory.files.enabled`）。模型若有通用 `write`/`edit`/`bash` 工具，完全可能直接改 `skillsRoot` 下的文件、或改 home 里的记忆文件，不经 `memory`/`skill_manage`，写门看不到。
- 设计 §1.1 写「同时弱模型不应修改 skill/记忆」，§3.3 的模型可见文案「this memory write was blocked」是准确的；但文档/UI 若沿用「不在名单里的模型不能直接改技能或记忆」（§1.3 L54）会被读成绝对保证。设计已避免「不会以任何方式修改」全称句，方向对；但仍需把威胁模型写清：「白名单只约束 Evolution 的模型写工具（memory / skill_manage）；不约束通用文件/Shell 工具；不构成沙箱」。

最小修正：文档/错误文案统一为「不能通过进化工具（保存记忆/整理技能）修改」；G0-8 增查：`skillsRoot`/记忆文件是否在模型 fs/shell 可达范围、平台有无对 home 路径的保护；如要覆盖此路径，属于额外范围（需用户确认，别悄悄宣称）。

### L9【低 · 实锤】设计基线与笔误

- §头部 L4 写「仓库 HEAD `1f906523c`」，实际 `0f1257a09`；请把基线更新为评审时 HEAD（本文所有行号按 `0f1257a09` 核对，仍匹配，说明行号可用）。
- §3.2 L92 写「在 `routes/review.ts` 的 `listener` 最前」应为 `rows/review.ts`。
- §3.2 L97 说「`assistant/message` 已归一化」正确；但建议在路由采集处显式校验 `message.source.kind === 'model'`（`ModelMessageSource` 见 `rc5 packages/llm/llm/src/message.ts:23,135-140,192-195`）。当前两个 producer 都是 model source（`agent-loop/src/agent.ts:548-555` 正常、`:487-498` interrupted），但「source 缺失/非 model/字段非法」应把该轮标 `unknown`（fail-closed），**不要静默跳过该 assistant/message**，否则未来新增非 model assistant 消息会让轮次集合被低估而误放行。
- §3.7 表「on；强轮次 `reviewEnabled=false` → 不触发（原逻辑）；不记白名单 skip」：evaluateTurn 顺序应先 reviewEnabled 再 inject（见 M5-2）。

---

## 二、覆盖缺失与执行接缝（按设计章节逐项核）

### 2.1 轮次模型捕获（设计 §3.2）

- **每步可取：成立（实锤）**。`assistant/message` 在模型响应结算后、工具批次前追加（`agent-loop/src/agent.ts:548-575`）；`message.source = {provider: request.provider, model: request.model, ...}`（`:550-554`），`AssistantMessage.source` 是 `ModelMessageSource`（`rc5 packages/llm/llm/src/message.ts:192-195`）；`request` 来自 `buildRequest(config, ...)`，`config` 已由 `prepareRequest` 解析（`agent.ts:432,461`），`agent/request` waterfall 若改 provider/model 会抛错（`agent.ts:617-621`），所以 `request.provider/model` 就是实际路由。**发起工具调用的步骤也算**：`assistant/message` 在 `tools.execute` 之前 append（`:557-575`）。`max-tokens` 步也 append（`:557-566`），但该轮通常 non-completed，不会产 plan。
- **失败/重试/中断：部分需补口径**。失败/重试的未提交 attempt 写 `assistant/attempt`（`agent.ts:503-530`），不进 routes ✓（设计正确）。**中断但有部分输出的步会写 `assistant/message`（`interrupted:true`，`agent.ts:487-501`）且 source 为 model**——它会计入 routes。该轮 reason 为 aborted（`turn/types.ts:201-204`），不会产 plan；但若未来有「aborted 也有 plan」或设计对走 `turnEnd` 的 aborted 轮做白名单诊断，需明确「interrupted 步属于本轮实际执行模型」。目前只影响诊断，不影响触发；建议 G0-2 覆盖。
- **`started:false` 插件轮中加载：可行**。`turn/start` append 在每轮最前（`agent.ts:324`）；插件轮中加载后收到 `assistant/message` 而无 `turn/start` → 记录 `started:false`；下一轮 `turn/start` 重置为 true。注意：现有 `attachToolEvents` 订阅的是 `ctx.on('session/event', ...)`（`platform/tool-events.ts:376`），**raw `session/event` 已在现有文件中**，设计不新增 raw 字面量是正确方向（G05 RAW_EVENTS 不会因本设计新增）；但把 `normalizeSessionFeedEvent` 提前到 `sessionAudited` 早退前只是代码顺序调整，`normalize` 无副作用（`:407-422`）✓。
- **早退前累计对现有 accumulator/debt 的影响**：route 记录必须是**独立 store**，不能复用 `TurnAccumulatorStore` 的 acc（acc 只在 `sessionAudited` 后创建，且 acc.messages 被 aux 使用）。设计已说「与消息累加器分开，同类 TTL/cap」✓。`turn-end` 删除 route 记录必须无条件（包括非 audited/whitelist off）：设计 L95 说「记录随后删除（无论是否 audited）」✓；实现时注意 `deliver` 是 `void` 异步，**不能在 `deliver` 里删 route 记录**，要在 `listener` 的 `turn-end` 分支同步快照后立即删，再把 routes/pinned 作为参数传 `deliver`（v2 §3.2 L95 说传给 deliver，但 §3.2 deliver 集成只列了 pinned；建议把 routes 也传，避免 deliver 反查已删记录）。另：**`reviewEnabled=false` 时 turn/end 也要删 route 记录**（否则泄漏到下一轮）；`turn-end` 缺事件（崩溃）依赖 TTL/cap 清理。
- **混合轮次/跨轮切换**：routes 按轮聚合，`turn/start` 重置 ✓。跨轮切换：`turn/end` 快照 + `deliver` 闭包持有该轮 routes/pinned；新轮 `turn/start` 重置不影响旧 deliver（若 deliver 仍在 `await review.turnEnd`）。**但** `deliver` 在 `turnEnd` 后才 `auxQueue.push`，此时可能已存在下一轮 routes；只要 pinned/routes 是值传递就没问题——实现时必须值拷贝 routes，不要引用可变记录。
- **与 `request/header` 关系：设计正确（实锤）**。`request/header` 只在 `!requestHeaderLogged`（initial/resume）或 header 变化（change）或 `startsSeries`（series）时 append（`agent.ts:657-673`）；`requestHeaderLogged` 实例期只置一次（`:664`，字段定义见 `:125` 附近）。稳态同模型多轮/多步无 header。`lastUsed` 投影只由 `request/header` 更新（`model-selection.ts:59-61,82-85`），所以**不能**用 `request/header` 当轮次集合、也不该用 `lastUsed` 判混合轮次——v2 的两条判断都正确。
- **缺的验证**：`turn/end` 的 event data 是否总带 `turn`/`reason.kind`（现有 listener 已依赖 `data?.turn`/`data?.reason?.kind`，`:218-220`，生产在跑 → 基本可信）；G0-2 需补 **interrupted 步**、**轮中加载**、**subagent/job 子会话也发 turn/start/end 的归属**、**多次 turn-end 与 deliver 并发**。

### 2.2 直接工具写门禁（设计 §3.3）

- **root 监听覆盖 native/PTC/aux：成立（实锤）**。
  - `tools/pre-execute` 是公开 Cordis waterfall（`rc5 packages/core/tools/src/events.ts:18`），`pipeline.prepare` 用 `scopeTarget(this.tools, exec.agent)` 派发（`pipeline.ts:313-317`）；`scopeTarget` 对 **未打 scope tag 的监听器一律放行**（`rc5 packages/core/scope/src/index.ts:170-185`，`:176 tag === undefined → true`），根/行 ctx 注册的 listener 收得到 agent-scoped 调用。review 行现有 `attachToolEvents` 就是用行 ctx 收全局 `session/event`（`rows/review.ts:230-232`），同一 ctx 注册 `tools/pre-execute` 结构一致。
  - **PTC 嵌套**：`ptc.ts` 传播 `agent: exec.agent`（`rc5 packages/core/tool-registry-ptc/src/ptc.ts:568-579`，`:574`），并走 `executor.prepare`（`:647`；`executor` 即 tools registry 的 pipeline）→ 命中同一 pre-execute。
  - **aux**：`platform/review-aux.ts:107-119` 用 `platformTools.execute({calls, signal, agent})` 传真实 `agent`，同样走 pipeline。
  - 全 rc5 源码里 `'tools/pre-execute'` 的监听者只有 `core/tools/src/events.ts:18` 声明与 `pipeline.ts:315` 派发（grep 了 core/api/guard/interaction/sandbox 的 src，排除 tests/lib）→ **没有更早的平台 approval 监听器**，本门就是最前面的用户级 pre-execute。family 仓库 `platform/`、`rows/`、`domain/` 也没有任何 `tools/pre-execute` 注册（grep 无匹配）→ 无自抢先例。
- **早于 family confirm/approval/threat/body：成立（实锤）**。`pipeline.prepare` 顺序：pre-execute waterfall → 若 `ask` 才 `serviceAsk` → `checkGuards` → `deny` 生成结果 → 之后才 `dispatch` 调 body（`pipeline.ts:312-344`、`:421-429`）。family 的 confirm 在工具体/domain 写层（`rows/skill-authoring.ts:234` `runWithConfirmCall(..., () => service.execute(request))`；`platform/confirm.ts` 是 userQuestions 端口），不是 pre-execute 监听；所以**门返回 deny 且不调用 `next()` 时，body/confirm/approval/threat 都不执行** ✓。注意：若门对非目标工具调用 `next()`，后续/更晚注册的监听器照常跑；对目标工具返回 deny 是短路。
- **`exec.arguments` 形状与冻结：成立（实锤）**。native：agent loop 传 `tool-call` blocks，`batch.ts:67` `parseArguments(block.arguments)` 后进 pipeline；`pipeline.ts:254-258` 用 `args.value`（已解析对象），contracts 注释明确「Parsed arguments cross one lossless-JSON materialization boundary before policy and are deep-frozen」（`contracts.ts:304-310`）。PTC 嵌套：`ptc.ts:559-573` `jsonNormalizeArgs(rawArgs)`，`normalized.dispatched` 传给 input.arguments。所以 `exec.arguments` 是对象；`skill_manage` 读 `exec.arguments.action`、`memory` 不解析都可行 ✓。`exec.arguments` 在 pre-execute 是只读冻结（门只读，不改写，符合 `PreToolDecision` 不支持改参，`contracts.ts:473-479`）。
- **deny `{reason, info}` 的模型可见文本/durable 结果：成立（实锤）**。`pipeline.ts:329-339`：`content:[{type:'text',text:'Error: '+reason}]`、`isError:true`、`error:{message:reason, info}`；`ToolErrorInfo = {name, code, reason?}`（`contracts.ts:376-381`）；`PreToolDecision.deny` 定义 `contracts.ts:483`。durable：`batch.ts:252-260` 的 `tool/result` 事件写 `error: result.error.info`（即 `{name:'EvolutionError', code:'PROTECTED', reason:'model-whitelist'}`），模型消息 content 是 `Error: <reason>`，`isError: true`；`turn/types.ts:375-384` 的 `tool/result.error` 正是 `{name,code,reason?}`。设计 §3.3 第 6 步与 §5.4 的 durable 断言 ✓。
- **无 agent/无 session/standalone**：`exec.agent` 可选（`contracts.ts:262`）；无 agent 时 `exec.agent?.session` 为 undefined → route undefined → mode on deny `model-unknown`（fail-closed）。需确认：**aux 永远传 agent**（`review-aux.ts:118`）；PTC 父有 agent 则传播；`run_code` 无 agent 时其内嵌调用也不会有 agent（会 deny，合理）。standalone `/evolution skill`（命令）不走工具，不受影响。
- **pending/current 不参与：成立（实锤）**。写门只读投影 `lastUsed`（`model-selection.ts:82-85` 仅 `request/header` 更新；`pending` 是 `model/selection`），不读 `AgentModel.current()`，所以用户切到弱模型但当前步仍是强模型时，强模型本步的工具调用不会被误拒；反之弱模型步的 header 一旦写入，其工具调用被拒。**注意**：`platform/review-aux.ts:48` 的 `current()` 仍用于旧 aux 的执行模型（H1 的根因之一），新 aux 设计用 pinned `selection` 覆盖 ✓；`review-aux.ts` 里**所有** `current()` 必须在传入 selection 时绕过（当前只有 `:48` 一处，✓；但 `createReviewPorts` 仍要求 agent 存在，`:47`）。
- **fallback `session.requestHeader()`：可行（实锤）**。`Agent.session` 公开（`rc5 packages/core/agent/src/runtime-types.ts:195`），`Session.requestHeader(): EpochHeader | undefined`（`core/session/src/session.ts:189`），`EpochHeader.config` 即 `{provider, model, ...}`（`model-selection.ts:59-61` 的 `selectionOfHeader` 直接用 `config.provider/config.model`，`turn/types.ts:241+`）。投影优先、header 兜底合理；两者都是「最近一次已记录请求」，在工具调用时都等于当前步模型（header 在流开始前写，`agent.ts:657-673` 先于 `:548` 的 assistant/message 与 `:572` 的 tools.execute）。
- **`sessionProjections.getProjections(...lastUsed)` 真实可读性：结构上支持，行 ctx 待 G0-1**。注册在 agent-loop init（`agent-loop/src/index.ts:218`），`register()` 把 `refs` 置 1（`session-projection/src/index.ts:451-469`），`getProjections` 只跳过 `refs===0`（`:567-569`），所以只要 agent-loop 活着就能读。返回 `values.modelSelection` 是 wire `{lastUsed, next}`（`model-selection.ts:87-90`）。row 的 `safeGet(ctx)('sessionProjections')` 是否在 row ctx 拿得到、冷启动/重载后是否仍注册，是 G0-1 的真问题；失败则用 header fallback（有 `exec.agent.session` 就可用）✓。
- **job 子会话/子代理/PTC 归属**：`exec.agent.session` 就是调用方 agent 的 session（native 由 `ToolBatchInput.agent` 写入，`batch.ts:245-249`；PTC 传播 agent；aux 传父 agent）。因此 job child/subagent 各自读自己的 `lastUsed`；`request/header` 在各自 session 记录。✓ 需 G0-3 真机确认 subagent/job child 的 `exec.agent.session.requestHeader()` 与投影可读。**注意**：aux（父 agent）与父会话直接工具共享 `exec.agent.session`，区分靠 ALS（H1 的哨兵修正后：模式开 + ALS UNKNOWN → 拒，不会误用父会话 `lastUsed`）。
- **缺的验证**：真实 host 下 `tools/pre-execute` 的 `exec.agent` 是否始终有 `session` 属性、PTC 嵌套 `exec.arguments` 是否一定是对象（`jsonNormalizeArgs` 后）、无 agent standalone 的报错形态、deny 的 `Error: <reason>` 是否被模型/客户端展示（durable `info` 已由源码证明）。

### 2.3 aux gate 与竞态（设计 §3.2/§3.3）

- **ALS 绑定位置可行（实锤）**：`ReviewService.run` 在 `domain/review/service.ts:565-568` 用 `runWithEditRound({kind:'run',source:'review-aux',runId}, () => this.#executeAux(...))` 包住整个执行；把 `runWithReviewModel(modelRoute, ...)` 套在同一处（外层/内层皆可）即可覆盖 `#executeAux` 内 `ports.model.next`/`ports.tools.execute` 全链。`runWithEditRound` 已有先例（`domain/skills/edit-round.ts:10-21`；`rows/skill-authoring.ts:225` 读取），row 侧读 ALS 的 `currentReviewModel()` 经回调传入写门（platform 不 import domain）✓。辅助确认：domain 内 `node:async_hooks` 不违反结构规则（已有 edit-round 先例）。
- **ALS 在并发/嵌套 async 保留：需 G0-4 实锤**。`ports.tools.execute` → `platformTools.execute` → `pipeline.prepare` → `ctx.waterfall` 全在同一 `await` 链内（Node ALS 跨 await 保留；无 worker/定时器 detachment，`platform/review-aux.ts:107-138` 直接 await）。唯一风险是 Cordis waterfall 或工具 registry 内部是否 `Promise.resolve().then` 之外的 detached 调度（`batch.ts` 的 `fillPool`/`Promise.race` 仍在同一 async 上下文里启动）；需真实/fake pipeline 测试断言 `currentReviewModel()` 可见；**失败不得静默退化**（设计 G0-4 已写「失败则停下重评」，保留）。
- **auxQueue pinned 模型：可行**。`PendingAux` 增加 `model?: ModelRoute`、`push` 末参（`domain/review/aux-queue.ts:7-11,20,58-60`）；每会话仍只保留最新 pending（`:59` 覆盖语义），`model` 与 plan 同生命周期 ✓。`deliverAuxReview` 入参加 `model?`，`aux-queue.ts:50` 透传 ✓；`createReviewPorts` 第四参 `selection` 由 aux-delivery 传入（`platform/review-aux.ts:45-51`）；`review.run` 增可选 `modelRoute` 并在 `runWithEditRound` 处绑定（`service.ts:565-568`）✓。`createReviewPorts` 当前 45-142 共 98 行，改 `:48` 一行取 `selection ?? current()` 不增行；设计担心超 100 行属过虑（但 `fn.ge80` 全仓只剩 1 余量，新/改函数一律 <80 要守住；`createReviewPorts` 已经 98 行——若把 `selection` 逻辑加进去仍 98-99 行，**注意 `fn.ge80` 是按函数体行数还是总行数计**，若 98 已 ≥80 可能当前已计入 29 个；改完不能把它推过 80 的新阈值？现有限制 30 个，`fn.ge80` 29/30，改它不会新增 ge80 计数，只要别新函数超 80）。
- **`deliverAuxReview` 执行前 live 复检：设计方向对，但漏 reviewMode（H2）与旧 aux 无 pinned 的运行期（H1）**。已核对 `deliverAuxReview` 现有入口顺序（`aux-delivery.ts:24-35`）：aborted → agents.get → createPorts → `review.run`。设计说「在 `agents.get`/`createPorts` 前读 live whitelist」可行（需把 config/read callback 传进 `deliverAuxReview`；`get` 已能从 rows 传 `get('config')` 或直接传 `config`/read 函数，`aux-queue.ts:15` 的 deps 可加）。跳过时 `review.ackDelivery(sessionId, plan, false)`：
  - `ackDelivery(false)` 语义（`service.ts:310-324`）：只有 `plan.oneShot === 'completion'` 时才 `rollbackCompletion` + `clearCompletionLatch`；cadence-debt/inject 的 false 不消费、不回滚。`plan.mode` 是 `'aux'`（`planDelivery` 返回 aux plan），`oneShot` 可能是 completion 或 cadence-debt。
  - 对旧 aux（cadence）：skip 后不消费债务 → 内存 `#debt.owed` 与持久化 `pendingDebt` 仍在，下一允许强轮 `turnEnd` 会再次规划 → 符合「旧 pending debt 由下一允许强轮处理」；但**设计说「不增/耗债务」只对 deliver 前 skip 成立**；aux 执行前 skip 的 cadence 债务是「保留」不是「清掉」，文档/矩阵要写清（下一强轮可能用新的 pinned 重跑）。对 completion 计划：false 回滚 one-shot（`rollbackCompletion` + 清 latch），下一次强轮可再触发 completion；这改变了「一次完成触发」的计数时机，但属合理 fail-closed；测试要断言 completion rollback 与状态持久化（`clearCompletionLatch` 是 async void，`service.ts:314`，测试需等它落地）。
  - **注意 `ackDelivery(false)` 对 `plan.mode==='inject'` 且 `oneShot==='cadence-debt'` 不消费**（现有行为）：设计在 deliver 把「turnEnd 返回 inject plan 但白名单 on」抑制并 ack(false)（§3.2 L110）。该 inject 债务不消费、下一强轮会再出 plan 再抑制——每轮诊断/跳过一次，不注入 ✓，但**模式开+inject 手工配置下，每次 completed 强轮都会走 turnEnd 再抑制**（不是提前 skip requires-aux 吗？若 evaluateTurn 已判 inject→requires-aux，则根本不调 turnEnd；只有「evaluate 时 aux、turnEnd 时已切 inject」的竞态才走抑制+ack(false)）。这条窄路可行。
- **`reviewMode` 切换边界**：见 H2；另 **mode on + `reviewEnabled=false`** 顺序见 M5。
- **通知**：skip 在 `review.run` 前 → 不会产生 aux 结果通知（`aux-delivery.ts:54-60` 的 `reviewNotice` 在 run 后）；已存在的 notice 窗口逻辑不变 ✓。`deliver` skip 不调 `turnEnd` 也不产生 inject `agent.inject`（在 `rows/review.ts:150-169`）✓。注意 `review.noticeEvent('inserted')` 由 `rows/review.ts:163` 只对 inject 插入调用；whitelist on 不会新增 inserted ✓。
- **`review.run` 仅 aux 调用**（grep 证实），故手动 `--deep`/learn 不改 ALS/门；`review.run` 的 `modelRoute` 不传时 `current()` 旧行为保留给模式 off 的旧 aux（H1 修正后模式 on 的旧 aux 会因 UNKNOWN 被拒，不再依赖 `current()`）。

### 2.4 配置/模块（设计 §3.1/§3.5/§6）

- **`readWhitelistConfig` off/on/invalid/空列表语义**：设计合理（§3.1），但补 M6 的读取异常；另「空列表阻止开启」是 UI 校验，运行时 schema 默认 `[]` + mode on → `empty-list` deny-all ✓。`mode off` + 非法 list → 放行且零诊断（I1/I5）✓；schema 自身校验仍可能拒绝部署 patch，Phase 0 记录。
- **`.volatile()` 对象数组 write/read/重启**：**先例成立（实锤）**：`rc5 packages/subagent/tool-subagent/src/model-selection-settings.ts:34-39` 正是 `z.array(AllowedModelRouteSchema).default([]).volatile()`；平台 `packages/settings/settings/tests/configuration-fixture.ts:42` 也有 `z.array(z.object({...})).volatile()`。family `compat` 里同样用 `z`（`platform/config-schema.ts` 的 `.volatile()` 已有 44 字段；`reviewConfig` 被 review 行作为 `Config` 导出，`rows/review.ts:33`）→ 加 2 个 volatile 字段可行。仍需 G0-6：**row configForms 的 snapshot/mutate/readback/重启**（上例是 host service config，不是 row 的 configForms UI；family 44 字段都是标量，没有数组/对象数组的 UI 先例），以及 `z.array(AllowedModelRouteSchema)` 的 schema 具体形状（`AllowedModelRouteSchema` 是否为严格 object、`provider/model` 是否 `min(1)`）——建议 family 自己的 `modelWhitelistEntrySchema = z.object({provider:z.string(), model:z.string()})` 与 `readWhitelistConfig` 的 normalize 对齐；非法条目在 schema 层被拒绝 vs 运行层 `config-invalid` 要统一（UI 永远写合法形状，运行层仍防御）。
- **对象数组 write 形状**：`mutate([{op:'set',path:['modelWhitelist'], value: routes}], revision)` 与 `saveOps` 的 row-relative path 一致（`params.ts:236-242`、`settings-ops.ts:22`）✓；`ConfigFormLike.mutate(ops, expectedRevision?)` 已在 family 结构类型里（`client/platform/context.ts:40-44`），平台 `ConfigFormSnapshot.revision: number | undefined`、`mutate` 支持 expectedRevision fence（`rc5 packages/client/ui-settings/src/client/config-form-types.ts:27-28,46-48`）✓。**`revision` 可能为 undefined**（首次 Host view 前），`draftRevision = snapshot.revision` 为 undefined 时 design 的「用该 revision」等于不传；保存前应确认 snapshot 已 ready 且 revision 有值（否则禁用保存）。
- **`review.view.whitelist` 数据来源/不持久化/多会话**：见 H4。另 `ReviewViewPayload` 在 `shared/contract.ts:103`（`src/shared` 下；设计行号按 `src/shared/contract.ts` 理解），行 `view` 需合并；客户端旧版对新增可选字段容错（design 用 `whitelist?`）✓。
- **`reviewMode === 'inject'` 口径**：`resolveReviewSettings` `modeRaw === 'inject' ? 'inject' : 'aux'`（`service.ts:66-67`）；`ReviewService.view()` 的 `mode` 用 `settings.reviewMode`（`:597`）；`turnEnd` 用 `settings.reviewMode`（`:361,373,380,382,403`）；`planDelivery({mode: settings.reviewMode,...})`（`:382,403`）✓。UI 的 `effectiveValue` 读 snapshot value/base 原始值：若配置为非法值（schema 拒绝不会进 snapshot），显示与运行时 `resolveReviewSettings` 的 clamp 可能不同；设计已说「如实显示实际值+警告」，需保证 `whitelist.reviewMode` 取自 clamped `settings()`（与运行时一致），而 `SettingsCard` 显示原始值；两者在合法值下一致，非法值下 UI 可能显示不了非法值（schema 拦截）→ Phase 0 记录即可。
- **`--deep`/`learn`/merge/命令/工作台是否漏绕道**：见 H1 尾注与 H3；`rows/curator.ts` 的 `service.run()` 是唯一已发现的「治理模型自动写技能」路径；merge 用户豁免；工作台/命令/审批走 domain 写（不经 pre-execute），按 I6 不受限 ✓；`/evolution skill undo|restore` 等用户动作不经模型工具 ✓。**待确认**：审批队列批准一个白名单开启前由弱模型生成的 pending 写入（`evolution-approval` approve）——按 I6「用户审批不受限」会落地；这是弱模型生成内容经用户确认后落盘，需在文档/§0.1 写明（或批准时按写入 provenance 再拦；当前 pending 可能不存模型 provenance，最小是文档说明 + G0-12 验证）。`memory` 的 `origin` 区分 `background_review`/`subagent`/`foreground`（`rows/memory.ts:223`），但未存模型路由。
- **只读遥测边界**：`skill`/`skill_search`/`skill_manage inspect|list|review` 放行（写门只拦 memory + skill_manage 写，src 核对 `skill-write-service.ts:51,226-251`：`review/list/inspect` 是只读，`feedback/extract/pin/unpin/create/update/patch/delete/write_file/remove_file/restructure` 为写）；读取仍可能写 usage/read-evidence（`platform/tool-evidence.ts`、`rows/skill-authoring.ts:235-239,300-306`）——设计 §0.1 #5 已把它排除在「修改内容」外 ✓；`memory` 工具本身无读 action（`rows/memory.ts:193-231` 只有 write）✓；记忆视图/注入是 row 之外（`rows/memory.ts:248-280` systemPrompt section），不经过工具、不受门限制 ✓。**`skill_manage feedback` 写的是 B-state 反馈/质量数据而非技能正文**，归类为写是保守且与 `skill-write-service.ts:51,250` 的 `#feedback` 写状态一致；可以接受，但文档说「不能修改技能」时 feedback 被拒属超集，建议文案/文档说明「反馈等状态写入也算」。`extract` 是否写技能？`#extract` 可能创建/归档（`skill-write-service.ts:251`），归写正确。

### 2.5 客户端/目录（设计 §5）

- **`remote.models.catalog()`：API 存在（实锤）**。`api/settings-controller/src/models.ts:108-146`：`ModelController` namespace `models`，`@Remote catalog(): Promise<ModelCatalog>`；`ModelCatalog = {default, routableProviders, groups[{id,name,models[{id,name,description?,badge?,reasoning?}]}], failures[{id,name,message}]}`（`api/settings-controller/src/types.ts:50-93`）✓；客户端 `ui-model-selection/src/client/catalog.ts:57-69` 调 `this.ctx.remote.models.catalog()`，按 `response.ok` 解 `RemoteResult`（`!response.ok` 抛 `error.code/error.message`，成功 `response.value`）✓；`ui-model-selection` 的 `inject` 含 `remote`、`remote.models`（`src/client/index.ts:109`）✓；`api/remotes/src/client/index.ts:12` 装载 `settingsControllerRemote`（models 命名空间来源）。设计 §2 对 `ModelCatalog` 字段的引用 ✓。
- **家族客户端可选访问：结构上可行，但 manifest 结论需 G0-5**。family `ClientContext` 有 `get?`/`inject?`（`client/platform/context.ts:67-75`），且已用 `ctx.inject(['configForms'], ...)`、transport seat（`client/platform/config-forms.ts:17-22`、`transport.ts:32-40`）——opt-in `ctx.inject(['remote','remote.models'], cb)` 与现有模式一致。**但**：`dsh.client.inject` 是包级依赖边（不是 Cordis service 依赖），平台 loader 用它保证依赖 factory 先到达（`rc5 packages/client/modules/src/client/manifest.ts:98-121`、`system.ts:433-436`）；`remote.models` 是 `api/remotes` 客户端组合提供的 Cordis service。family manifest 的 6 项（`packages/evolution/package.json` 的 `dsh.client.inject`）**不含** `@deepseek-ai/dsh-api-remotes`。如果该 web 组合默认不加载 `api-remotes` 行（或 family 的 client graph 只装 6 个平台包），`ctx.inject` 回调永不触发、`ctx.get('remote.models')` 为 undefined → 设计只能走「目录不可用」提示或 host 路由备选。**「manifest 保持 6 项不变」只在 api-remotes 已在图里时成立**，需 G0-5 在**干净 fresh profile + 只装 family** 的 rc5 真实 web 里测；否则补 `@deepseek-ai/dsh-api-remotes` 到 `dsh.client.inject` 会触发 G05 `CLIENT_INJECT` 计数/冻结变化（另一项 DCR）。design 已把「失败走 host 路由备选或停下确认」列为 Phase 0，保留，但**host 路由备选目前没有设计**，应在 G0-5 失败时先出最小设计再决定，不要默认降级手输（与用户多选要求冲突）。
- **对象数组 configForms 可行**：见 2.4；`PARAM_CARDS` 追加 2 字段（`review` 8→10）与 `ParamControl` 加 `'modelList'`（`client/models/params.ts:22`）是纯类型/元数据改动；`SettingsCard`/`SettingsField` 分流见 M7。
- **多选面板在现有 `SettingsPage`/`SettingsCard`/`settings-ops` 架构下可落地，但设计低估了接线面**：现有 `SettingsPage` 91 行（非空约 80，设计基准「80 行」按非空计；`≤100` 约束需实测）、`SettingsCard` 71 行、`SettingsField` 79 行、`settings-ops` 39 行；`SettingsCard` 用 `useConfigForm(card.row)` 拿 snapshot，子组件可同样拿；`attachConfigForm` 有订阅/重绑（`config-forms.ts:37-55`）；`useConfigForm` hook 在 `workbench/hooks.tsx`（未逐行读，G0-7 确认）。新组件/controller 500–800 行 + 8 语 + 诊断 + 复核页文案，`fn.ge80` 仅 1 余量、`SettingsPage` ≤100、`tests.maxSpec` 922/1000——**预算紧但可拆**；`ModelWhitelistField` 独立组件 + controller、`SettingsCard` 只加分支与折叠保护、`SettingsPage` 只加分派是正确切法。需补设计的具体点：
  1. **冲突恢复（中）**：`draftRevision` 在打开面板时捕获；若期间同卡其他字段保存导致 revision 变化，whitelist 保存返回 `accepted !== true` → 现有文案「设置已被其他改动更新，请查看最新值后再保存。」（`settings-ops.ts:23`）。设计说「保留草稿/面板」，但**没有说如何用新 revision 重试**——如果每次保存都带旧 `draftRevision`，用户会永久卡在冲突。修正：冲突时重新读取 `snapshot.revision`（保留草稿），提示用户再次点保存；或本轮以新 revision 显式重试一次（需避免覆盖他人改动：重新读值后合并/让用户确认）。至少要有「已刷新最新值，请确认后再次保存」的状态和测试。
  2. **保存中冻结**：`SettingsField` 现有 `busy` 由 `busyFields`（父级 Set）控制；`ModelWhitelistField` 若自持 busy，`SettingsPage` 需把 `modelList` 的 key 加进/移出 `busyFields` 或由 controller 提供；`SettingsCard` 折叠保护（有未保存草稿时阻止收起并提示）需要 `SettingsPage.toggleCard` 能查询面板的 dirty 状态（当前 `toggleCard` 只改 `ui.openCards`，`SettingsPage.tsx:48-52`）。设计说「推荐阻止收起」，但没写状态提升/回调；最小实现：controller 把 `dirty` 上报 `SettingsPage`（新增 `whitelistDirtyRef`/state），`toggleCard` 检查后提示并 return。**这是实锤的实现缺口**（不是不可行）。
  3. **Esc/取消/焦点回按钮**、无焦点陷阱、`aria-expanded/aria-controls`、`role=group`：无平台原语，需要自写；设计已列。`Switch`/`Button` 现有原语可复用（`ui/primitives/Switch.tsx`、`Button.tsx`）；checkbox 需新样式（`styles/extra.css.ts`），可行。
  4. **8 语**：`client/i18n/param-copy.ts` 已有 8 语表，新增 2 字段 label/hint；面板/状态句是组件内新文案（可能走 `t()` 字典或 `i18n/catalog/*.ts`），设计说 8 语，需明确这些新 UI 文案的挂载点（现有组件大量用 `t('中文')` 内联字典机制？`SettingsPage.tsx` 用 `t('中文')`，`i18n/index.ts` 的 `makeT` 按 8 语目录查；需确认新组件同样用 `t` 而非裸中文，否则 i18n 测试抓不到——`tests/client/i18n.test.ts` 只查 44→46 参数文案，不查组件内中文；设计应加一条「组件新文案全部走 `t()`」并在 G0-7/UI 验收查非 zh 渲染）。**需验证**：`t('中文')` 的 8 语覆盖机制对任意新中文 key 是否自动有 fallback 还是未翻译即原样中文；若是后者，8 语质量需翻译表。

### 2.6 阶段门槛 G0-1..G0-8 是否足够

**基本覆盖正确，但缺 5 项关键验证**（建议加入 Phase 0，编号 G0-9..G0-13）：

- **G0-9（高）**：旧 aux 运行中开启白名单（无 pinned/无 ALS）→ 写门必须 deny（H1）；并发「旧 aux + 新直接调用」ALS 不串；`ReviewService.run` 对所有 aux 都绑定 ALS（含 UNKNOWN 哨兵）；deny 的 `info` durable 与模型文本。
- **G0-10（高）**：aux 已入队/运行中把 live `reviewMode` 切 inject（白名单 on）→ 不调 LLM、无通知、`ack(false)`、无写入、诊断 requires-aux（H2）；`deliver` 的 inject plan 抑制路径（evaluate aux → turnEnd inject）也测。
- **G0-11（中高）**：curator `llmReview` + 审批关闭 + 白名单 on 的实际行为（治理模型不在名单时是否自动归档/合并技能）；先做范围决定再实现（H3）。同时测：白名单开启前已 pending 的弱模型写入在开启后经用户审批落地（I6 边界）。
- **G0-12（中）**：`readWhitelistConfig` 读取抛错/字段类型异常/空/非法 → 运行时 fail-closed（`config-invalid`/`empty-list`），模式 off 时无视列表异常；**降级/升级**：写入了 whitelist 字段的 profile 回退 0.78.0 再升回，配置不丢、schema 不炸（`z.object` 对未知键的行为、平台是否重写 user patch）；`review.view.lastSkip` 的会话归属与写入点（H4）。
- **G0-13（中）**：non-completed 弱轮（aborted/error/max-tokens）与 notice 窗口/debt/重启合并语义（M5）；`reviewEnabled=false` 与 inject 的判定顺序与诊断；`sessionScoped` chat 会话的 route 清理/内存 TTL。
- 另细化已有项：
  - G0-2 增：interrupted 步的 `assistant/message`、`source.kind==='model'`/缺字段的 fail-closed 规则、subagent/job 子会话的 turn/start/end 归属、多次 turn-end 与 deliver 并发。
  - G0-3 增：`exec.agent.session` 在真实 host（native/PTC/aux/job child/subagent/standalone）的可读性；deny 的 `Error: <reason>` 在真实模型/客户端显示；`exec.arguments` 对象/冻结形状（PTC 与 native）。
  - G0-5 增：fresh profile 只装 family 的 web client graph 是否加载 `api-remotes`/`remote.models`；若不加载，manifest `dsh.client.inject` 增包的 G05/parity 影响与 host 路由备选。
  - G0-6 增：`snapshot.revision` 初始 undefined/ready 时机；面板打开时同卡其他字段保存 → 冲突 → 恢复路径；一次 `mutate` 同时 `unset+set` 的原子性（模式开恢复默认）。
  - G0-7 增：新组件所有文案走 i18n 机制、非 zh 渲染无中文泄漏；折叠保护状态提升。

---

## 三、替代方案与推荐

- **主方案（C）确认**：`assistant/message.source` 轮次 routes + pinned aux + domain ALS + 投影 `lastUsed`/`tools/pre-execute` + review 行接线。相比 v1 的 tracker/request-header 方案，这套用平台既有公开事件与公开投影，无新服务/无 rows 两工具改动/无新平台 API，源码核对支持；**保留**。
- **F1 的替代**：若不想引入 UNKNOWN 哨兵，也可在 `deliverAuxReview` 入口把旧 aux 的 `model` 显式设为「运行开始时 `current()` 的快照」并在 `review.run` 绑定 ALS；但 `current()` 取到的可能是 pending 弱模型（正确拒绝），也可能在模式开启后仍被 `lastUsed` 回退；**只有「ALS 必设 + 未知即拒」能同时保证所有运行中 aux 的正确归属**。哨兵是 domain 内部类型（`ModelRoute | null`），不影响对外协议。
- **F2 的替代**：在 `deliverAuxReview` 入口统一用 `review.settings()` 读取 `reviewMode`（与 `deliver` 同一口径），不额外读 config；若 `reviewMode==='inject'` 且白名单 on → skip。这比在 `deliver` 只拦 inject plan 更完整，且不依赖 turnEnd 瞬间的配置。
- **F3（curator）的替代**：A「白名单 on 且治理模型不在名单 → 跳过 LLM 提名，确定性规则仍跑」最小且符合「只允许名单内模型参与模型驱动的技能修改」；B「强制待批」保留提名但需要用户点批准，交互弱化；若用户明确豁免，则无需代码但需改范围文案与 §0.1。**推荐 A**（默认 llmReview=false，影响面小）。
- **F4（lastSkip）的替代**：第一版不做 `lastSkip`（只留诊断 + `whitelist.mode/count/reviewMode` 状态句）最省；若保留，用 `ReviewService.recordWhitelistSkip` 统一写入 + view 合并 + 页面标「任意会话」。推荐保留但后置到 Slice C，Slice B 只做 `mode/count/reviewMode` 与诊断。
- **不推荐**：把 `lastSkip` 源做成读 diagnostics ring；把 `reviewMode` 改成自动写 aux；为 UI 多选新开 row/服务；在 G0 前先做 UI 面板（G0-5/6 未过会返工）。

---

## 四、仍成立 / 做得好（已核对，勿在修订中丢掉）

1. **轮次来源改用 `assistant/message.source`** 是 v2 最关键的正确修订：每步（含发起工具调用的步）都有、`request/header` 非每轮；`lastUsed` 只作工具归属、不作轮次集合；两者分工正确（`agent.ts:548-575,657-673`；`model-selection.ts:73-90`）。
2. **`tools/pre-execute` 单点写门**：源码证明时序（早于 ask/approval/guards/body）、root 监听覆盖 agent-scoped 调用、deny 文本 `Error: <reason>` 与 durable `info`、PTC/aux 的 agent 传播；`exec.arguments` 对象已解析冻结；family 无既有 pre-execute 监听，不会抢跑。**这是本设计最扎实的部分**。
3. **投影 `lastUsed` + `requestHeader` fallback**：`lastUsed` 正是「最近一次已记录请求」的模型，对直接工具调用（当前步）归属正确，且不受 `pending` 影响；`current()` 被排除是正确的（除旧 aux 执行模型，需 H1 修正）；`getProjections` 在 agent-loop 存活期可读的结构成立。
4. **aux pinned/ALS 的方向**：`ReviewService.run:565-568` 是唯一且正确的绑定点；`auxQueue` 每项带 model、live 复检、`createReviewPorts(selection)`、`review.run(modelRoute)`、`ack(false)` 不调 LLM/不通知的骨架成立；`isReviewRunActive` 可用于辅助归属。
5. **只读豁免与遥测边界**：`skill`、`skill_search`、`skill_manage` 的 `inspect/list/review` 放行且不视为内容修改；`memory` 工具全写、无读 action；`skill_manage` 14 actions 的 3 读/11 写分类与 `SKILL_ACTIONS`（`domain/skills/skill-write-service.ts:51`）一致；unknown/missing action → 写（fail-closed）正确。`feedback` 归写是保守选择，可接受。
6. **默认 off / 不自动改 reviewMode / 空列表阻止开启 / 白名单只在 review 卡**：符合用户确认，无跨字段写、无新 row/路由/error code；`reviewConfig` 作为 review 行 Config 天然承载新字段；`review.view` 可合并新状态。
7. **UI 架构判断正确**：不扩 `SettingsField` 的 `string|boolean` union、独立 `ModelWhitelistField` + controller、草稿规则 1-7（尤其「目录失败不删已保存」「打开面板不重置草稿」「保存中冻结」「折叠保护」）都针对真实风险；`remote.models.catalog()` 的 API/shape 核对正确；与平台的修订/冲突/回读语义方向一致（`ConfigFormSnapshot.revision`、`mutate(ops, expectedRevision)` 存在）。
8. **手动词/工作台/merge 的边界基本对**：`/evolution review`/`learn` 是提示注入、`--deep`/`curator nominate` job 子会话只读体、工作台直接 domain 写——除 curator LLM 路径（H3）与 fs 工具残留（M8）外，不构成新绕道；G0-8 保留有意义。
9. **预算/基线意识**：G06/parity 是冻结闭集、需要显式 DCR 而非静默改计数；`rows/review.ts` 迁出 `messageTextChars`/`emptyTurn` 腾余量、`platform` 新建文件控行、`createReviewPorts` 98/100 的担忧（实测一行即可）方向正确；`SettingsPage` 实测 91 行总行，距 100 有空间但不大。

---

## 五、未验证与风险（需真机/fresh 验收，不要当已成立）

1. **G0-1**：`sessionProjections` 在 review 行 ctx / root ctx 的真实可读性、返回 `values.modelSelection.lastUsed` 在稳态/刚切模型未发下一请求/PTC 父/子代理/aux 父 agent/重启恢复下的值；`getProjections` 是否因 `refs`/缓存/未注册而在某些加载顺序为空。fallback `session.requestHeader()` 的可用性（结构已证，真实 agent 对象形态待验）。
2. **G0-2**：真实 rc5 的 `session/event` 投递顺序/时序（`assistant/message` 是否总在 `turn/end` 前、interrupted 步、轮中插件加载、subagent/job 子会话是否有 turn/start/end、`turn` 字段类型）；`source.kind === 'model'` 是否总为真；若 session 事件在 `session/event` 上被其他监听者消费/转换，route 读取是否受影响。
3. **G0-3**：真实 loader 下 root `tools/pre-execute` 对 native/PTC/aux 的覆盖与 `exec.arguments`/`exec.agent` 形态；无 agent standalone 的报错与 deny 行为；deny 的 `Error: <reason>` 在真实模型/客户端可见性；`info` durable 在真实会话日志/DB 的落盘。源码只能证 pipeline 语义，真实 Cordis 生命周期/作用域链需真机。
4. **G0-4**：ALS 在 `ReviewService.run` → `#executeAux` → `ports.tools.execute` → `platformTools.execute` → `pipeline.prepare` → `ctx.waterfall` 的真实保留与并发隔离；若平台 waterfall/调度有任何 detach，写门会回退 `lastUsed` 或误拒（需断言，失败即停，不静默退化）。
5. **G0-5**：fresh profile（只装 family）的真实 web client graph 是否提供 `remote.models` 服务、`ctx.get`/`ctx.inject` 回调是否触发、`RemoteResult` 解包/失败态；`dsh.client.inject` 不加包是否成立；目录失败/部分失败（provider failures）的真实返回；刷新事件能否订阅（`catalog()` 无订阅，design 的「刷新」是自建重载，别声称平台推送）。
6. **G0-6**：row configForms 对对象数组 `.volatile()` 的 snapshot/mutate/revision/重启保留/非法值/降级兼容（平台先例是 host service Config 与测试 fixture，不是 row UI）；`z.array` 条目 schema 校验与 `readWhitelistConfig` 的 invalid 口径一致；一次 mutate `unset+set` 的原子性。
7. **G0-7 / UI**：0.78.0 在 rc5 上设置页/configForms/8 语/目录基线本就未重跑（设计已写）；`SettingsCard`/`useConfigForm` 在 rc5 的行 id（`review`）与 configForms 映射、`snapshot.revision` 初值、写失败回读、只读态；新组件 8 语非 zh 渲染、390/800 布局、暗色、键盘/读屏/焦点回退；折叠保护状态提升。
8. **真实模型层**：强/弱/混合轮次的真实模型触发与弱模型写拒、aux pinned 真实执行、PTC 嵌套、子代理/job 归属，需真实模型或可验证适配器分层取证（design 已写「mock 只证明链路」）；桌面不声称。
9. **预算精确行数**：`fn.ge80` 仅 1 余量、`SettingsPage` ≤100、`tests.maxSpec` 922/1000、`shared` 余 53、`platform` 余 109（新增 60–85 要留余量）——实现前跑 `verify-budget --json`；`platform/model-policy.ts` 若真实 85+ 行会挤压余量；`SettingsCard` 折叠保护/分派改造可能超 `fn.ge80` 或 `SettingsPage` 行数，需先算。
10. **curator LLM 与 fs 残留**：H3/M8 是范围事实，不是待验证；但「确定性 curator 规则/merge/工作台/审批」是否符合用户意图需用户确认边界；`curator.autoStart`/`enabled` 默认值未在本次逐字段核（`platform/config-schema.ts:83-107` 未含 enabled/autoStart 字段，`readCuratorSettings` 默认值在 `domain/curator/settings.ts`，未读——请主会话回查其默认自动运行行为）。

---

## 六、建议主会话回查的编号条目（每条给精确核对目标）

- **Q1（H1·高）**：回查 `domain/review/aux-delivery.ts:27-42`、`platform/review-aux.ts:45-51`、`core/agent/src/model-selection.ts:106-121`、`domain/review/service.ts:565-568`、`core/tools/src/pipeline.ts:312-340`，确认「旧 aux 运行中开 white-list、无 pinned/无 ALS → 回退 lastUsed 可放行由 `current()` 执行的弱模型写入」成立；并确认修正 A（所有 aux 绑 ALS，UNKNOWN 哨兵）与 row 的 `isReviewRunActive` 可作为第二道保险。
- **Q2（H2·中高）**：回查 `domain/review/aux-delivery.ts:24-42` 与设计 §3.2 L111-113，确认 aux 执行前复检没有 `reviewMode`；设计 §3.4 L147 只覆盖 `deliver`。要求补 `review.settings().reviewMode === 'inject'` → skip（`ack(false)`+诊断），并加入 G0-10。
- **Q3（H3·中高）**：回查 `rows/curator.ts:38-44,66-75`、`domain/curator/service.ts:286-318,379-386`、`domain/curator/run.ts:69-77,86-137`、`platform/config-schema.ts:27-30,95,127-129`，确认 `llmReview` + 默认审批 off 时治理模型可自动归档/合并技能且不经 `memory`/`skill_manage`；向用户确认 curator 是否豁免；建议 A（不在白名单 → 不跑 LLM 提名）。
- **Q4（H4·中）**：回查 `rows/review.ts:116-123`、`domain/review/service.ts:587-606`、`domain/review/aux-delivery.ts:20,43-45,52`，确认 `lastSkip` 无写入点/无所有者；要求定义 `ReviewService.recordWhitelistSkip` 或行级状态与 `view()` 合并，或第一版砍掉 `lastSkip` 展示。
- **Q5（M5·中）**：回查 `domain/review/service.ts:334-410`，确认 skip `turnEnd` 会跳过 `settlesHere`/`mergeDue`/`completionToolCalls`；修正为「仅 completed 轮 skip，non-completed 照旧 turnEnd」，并把 `reviewEnabled === false` 判定提前到 inject 之前；补测试 notice/debt。
- **Q6（M6·中）**：回查设计 §3.1 L82-86 与 `config.get` 实际异常形态（`platform/config-schema.ts`/`RowContext` 的 config 端口，未读其抛错行为），要求「只有字面 undefined/false → off；读取抛错/类型异常 → on+invalid」；不要 catch→off。
- **Q7（M7·中）**：回查 `client/workbench/settings/SettingsField.tsx:50-73`、`SettingsPage.tsx:48-52,80`、`settings-ops.ts:14-38`，确认 `modelList` 若无分流会落进 `SettingsField` 的 else 文本输入分支；确认 `modelWhitelistMode`/`reviewMode` 需新分派 action、字段级恢复默认需多 op 原子 mutate、折叠保护需 dirty 上报 `toggleCard`；设计应把「谁拦截」写进 §5.2/§6.1。
- **Q8（M8·中）**：回查 `rows/skill-authoring.ts:248-264`（`skillsRoot`）与 `rows/memory.ts:208,248-280`（记忆文件/注入），确认技能/记忆是否以普通文件落在模型 fs/shell 可达处；若是，把用户文案/文档范围改为「通过进化工具」，并记录为残余风险（或另立范围）。
- **Q9（客户端 G0-5·中）**：回查 `packages/evolution/package.json` 的 `dsh.client.inject` 6 项、`rc5 packages/client/modules/src/client/manifest.ts:98-121`/`system.ts:433-436`、`rc5 packages/api/remotes/src/client/index.ts:12`，确认 `remote.models` 是 `api/remotes` 提供的 Cordis service 而 family 未声明该包边；G0-5 必须在「只装 family 的 fresh profile」验证；若失败，评估给 manifest 加 `@deepseek-ai/dsh-api-remotes` 的 G05/parity 影响或先出 host 路由设计。
- **Q10（UI 冲突恢复·中）**：回查 `rc5 packages/client/ui-settings/src/client/config-form-types.ts:8-48`（`revision: number | undefined`、`mutate(ops, expectedRevision)`）与 `settings-ops.ts:22`（现无 revision 传参）；确认设计「打开面板即捕获 draftRevision」在期间其他字段保存后的冲突恢复路径（重新取 `snapshot.revision` 再保存）必须写进 §5.2 并测。
- **Q11（G0 增项）**：把 G0-9..G0-13 加入 §8 与 §6.4，特别是 G0-9/G0-10/G0-11 应先于 Phase 1 代码；G0-12 覆盖降级/读取异常/lastSkip；G0-13 覆盖 non-completed/notice/重启。
- **Q12（低）**：更新设计头部基线为实际 HEAD `0f1257a09`；修正 `routes/review.ts` 笔误；在 route 采集处明确 `source.kind === 'model'` 校验与非法 source → 本轮 unknown（fail-closed）；评估 `fn.ge80`/`SettingsPage`/`platform` 余量是否够 `ModelWhitelistField`+controller+折叠保护。

---

## 附：本次核对到的关键源码行（便于回查）

- 轮次：`rc5 packages/core/agent-loop/src/agent.ts:324`（turn/start 最前）、`:487-501`（interrupted assistant/message）、`:503-530`（failed/aborted attempt 无 assistant/message）、`:548-575`（assistant/message 在 tool execute 前；source=request.provider/model）、`:657-673`（request/header 只在首/变/series）；`:617-621`（agent/request 不得改 route）；`rc5 packages/llm/llm/src/message.ts:23,135-140,192-195`（ModelMessageSource/AssistantMessage）。
- 投影：`rc5 packages/core/agent/src/model-selection.ts:73-91`（lastUsed/pending 折叠、wire `{lastUsed,next}`）、`:106-121`（current=pending??lastUsed??options）；`rc5 packages/core/agent-loop/src/index.ts:218`（注册）；`rc5 packages/session/session-projection/src/index.ts:451-469,561-579`（refs/getProjections）；`rc5 packages/core/agent/src/runtime-types.ts:195`（session）；`rc5 packages/core/session/src/session.ts:189`（requestHeader）。
- 工具门：`rc5 packages/core/tools/src/events.ts:18`；`pipeline.ts:305-348,421-429`；`contracts.ts:249-330,376-381,473-485,509-517`；`batch.ts:67,243-260`；`rc5 packages/core/scope/src/index.ts:170-185`；`rc5 packages/core/tool-registry-ptc/src/ptc.ts:568-579,647`。
- aux/review：`rows/review.ts:116-123,131-170,171-234`；`domain/review/aux-delivery.ts:13-62`；`domain/review/aux-queue.ts:7-62`；`platform/review-aux.ts:45-142`；`domain/review/service.ts:66-67,224-226,310-324,334-410,535-571,574-576,587-606`；`domain/review/aux-delivery.ts:35-40`（工具 allowlist `memory/skill_manage/skill_search`）。
- 写工具：`rows/memory.ts:193-231,196,221`；`rows/skill-authoring.ts:51,96-114,202-243,218`、`domain/skills/skill-write-service.ts:51,226-251,309-310`；`rows/skill-authoring.ts:251-264`（skillsRoot）。
- 配置/命令/任务：`platform/config-schema.ts:27-30,83-129,142-190`；`platform/commands.ts:207-223,248-259,479-495`；`rows/curator.ts:32-75`；`domain/curator/service.ts:284-320,361-422`；`domain/curator/run.ts:69-77,86-137`；`domain/curator/consolidate.ts:89-107`；`jobs/specs.ts:65-68`；`jobs/active-children.ts:15`。
- 客户端：`client/models/params.ts:22,62-142,149-175,229-249`；`client/workbench/settings/SettingsField.tsx:23-79`；`SettingsCard.tsx:23-70`；`SettingsPage.tsx:12-91`；`settings-ops.ts:14-38`；`client/platform/context.ts:22-44,67-75`；`config-forms.ts:12-55`；`transport.ts:11-45`；`packages/evolution/package.json` dsh.client.inject 6 项；`rc5 packages/api/settings-controller/src/models.ts:108-146`、`types.ts:50-93`；`rc5 packages/client/ui-model-selection/src/client/catalog.ts:48-83`、`index.ts:109`；`rc5 packages/client/ui-settings/src/client/config-form-types.ts:8-48`；`rc5 packages/client/modules/src/client/manifest.ts:98-121`、`system.ts:433-436`；`rc5 packages/subagent/tool-subagent/src/model-selection-settings.ts:34-39`；`rc5 packages/settings/settings/tests/configuration-fixture.ts:42`。
