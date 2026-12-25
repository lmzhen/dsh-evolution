# 模型白名单设计 v1 · 独立评审 R3（产品／语义／发布透镜）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v1.md`（sha256 实测 `3cf7dd262ac40888a15689363b41b33b9b3751beec294d5c04a3e78ee1a3024e`，与冻结值一致）
- 仓库基线：`D:\dsh\dsh-evolution-1.0`，HEAD `1f906523c46bda33d5c96dbfc824f71c052ac821`（工作区仅有未跟踪的 `audits/model-whitelist/`）
- 平台基线：`D:\dsh\_lab\rc5-source`，HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`
- 评审范围：只读；仅写本文件。未运行宿主／浏览器／安装，未写实现。
- 结论：**adopt with changes**。核心方向（all 范围、两字段、轮次 `request/header` 身份、aux pin 最后请求模型、fail-closed、读操作与用户动作不拦）成立；但「范围与入口」「空列表开启」「开启前已入队的 aux」「用户可见状态」四处必须改，且发布账漏了 `verify-parity` 冻结登记。v2 修订后可进入 Phase 0。

---

## 0. 一句话判断与最小切片

设计把**最难的部分**（按轮次真实模型判定、不按 `current()`、弱模型直接工具写也拦）想对了，也诚实列了 G0 未验证项；问题主要在**用户看到的语义**与**状态转换**：一个真实会拦 `memory`/`skill_manage` 写、且默认关闭的「白名单模式」被放进「会话回顾」卡并推荐置顶，文案又用 `aux`／`memory`／`skill_manage` 说话；空列表还允许直接开启（默认 `reviewEnabled=true`，等于静默关掉自动复核并把所有模型写入锁死）；模式从 off 切 on 时，切换前已经排在队列里的 aux 没有 pinned 模型，可能用弱模型跑并借 `lastRequestModel=强` 放行写入。

推荐的最小切片（不砍硬约束、只砍枝节）：

1. **同版发布**（host 门控 + 工具门 + UI 多选），但内部按 Phase 0 探针 → host 核心 → UI/文案/账 → 真机验收推进；不单独发 host-only 版本（默认关闭且 UI 是用户硬要求，单发无用户价值、还要多一轮发布）。
2. 两字段仍放 `review` 行；**UI 上在「会话回顾」卡内做成独立子节，放在现有 8 个字段之后**，标题与说明用白话写清「会影响写技能/记忆」；不加第 8 张卡、不加新 row。
3. **空列表禁止开启**（先选至少一个模型），或在开启时弹明确确认；「恢复默认」在模式开启时清空列表也要确认。
4. **aux 执行入口 fail-closed**：白名单模式开着时，没有 pinned 模型或 pinned 模型已不在白名单 → 不调用模型，记诊断跳过（覆盖模式开启前已入队的旧 aux）。
5. 加一个**安静的状态面**：`review.view` 带白名单状态/最近跳过，复核页头部按白话显示（「自动复核已开启 · 仅白名单模型（N 个）」等）；诊断新码给白话映射或由复核页承接。**不在全局设置卡显示「当前会话模型」**。
6. v2 先附文字线框（本报告 §4 可直接用），再实现；8 语文案与 `verify-parity` 冻结登记单独列账。

---

## 1. 必须改（高）

### H1（高）「会话回顾」卡 + 推荐置顶，与「会拦 memory/skill_manage 写入」的范围不匹配

**证据**

- 卡名与提示：`packages/evolution/src/client/models/params.ts:118`（`titleKey: '会话回顾'`，hint 只说「检查间隔与运行位置」）；review 卡现有 8 个字段里第 5 个才是 `reviewEnabled`「启用自动检查」（`params.ts:124`）、第 6 个是 `reviewMode`「运行位置」（`params.ts:125`）。
- 实际写门覆盖：`rows/memory.ts:207-228`（`memory` 写入）、`rows/skill-authoring.ts:214-241`（`skill_manage` 14 个 action，写集合见 `domain/skills/skill-write-service.ts:51`），以及 aux 自动复核内工具面 `domain/review/aux-delivery.ts:35`（`memory`/`skill_manage`/`skill_search`）。
- 设计 §5.1（`MODEL-WHITELIST-DESIGN.v1.md:201`）自己意识到这点，却仍「推荐最前：用户打开会话回顾先看到总开关」；它把**白名单模式**误称为「总开关」——真正的自动复核总开关是 `reviewEnabled`（`params.ts:124`，默认 `true` 见 `platform/config-schema.ts:155`）。
- 白名单模式与 `reviewEnabled` 相互独立：`reviewEnabled=false` 时自动复核不跑，但写工具门仍生效（设计 §3.7 `:171`）。

**用户实际看到什么（v1 的问题）**

- 用户 A 打开「会话回顾」，第一眼是「白名单模式」开关，后面才是「启用自动检查」「运行位置」。他会以为这是会话回顾的总开关，或以为只是「自动复核用哪个模型」，不会想到它同时拦掉对话里 `memory` 工具和所有 `skill_manage` 写入。
- 用户 B 想「让弱模型别乱改记忆」，找到白名单模式打开；之后换用弱模型正常聊天，模型调 `memory` 保存时收到 `[PROTECTED] ... (reason=model-whitelist, tool=memory, ...)`（`shared/error.ts:6-11`；渲染见 `rows/row-kit.ts:150-167`），他看不出该去哪里改；若他对自动复核没有期待，甚至不知道白名单模式还管这个。
- hint 里的 `memory`/`skill_manage`/`aux` 是内部工具名与枚举值；现有设置页对用户展示的 `reviewMode` 值标签是「插件内辅助」「当前会话（调试）」（`client/i18n/param-copy.ts:88-89`），`aux` 不该出现在面向用户的句子里（用户偏好：术语白话、C 端大众产品审）。

**最小修正**

- 保留 7 张卡与 `review` 行（成本最低），在「会话回顾」卡内新增**独立子节**（比如一条分隔线 + 小标题 + 一句范围说明），放在现有 8 个字段**之后**（或至少放在 `reviewEnabled`/`reviewMode` 之后），不要放在 `启用自动检查` 前面抢占主位：
  - 子节标题（建议）：「只允许指定模型自动整理（白名单模式）」；列表标签「白名单模型」保留（用户点名要「白名单模式」）。
  - 一句话范围（可见、白话）：「开启后，只有下面选中的模型能自动总结技能、保存记忆；其他模型不能直接改技能或记忆。」
  - 一行边界（可见或紧跟其后）：「不影响：你自己在工作台／命令里的操作、待批确认，以及自动整理、合并。」（把 curator/merge/命令/审批边界从文档搬到用户眼前；`docs/features.md:217-222`、`:168-198`、`:253`，`rows/memory.ts:221`、`rows/skill-authoring.ts:218` 的 job-child 只读是既有保护。）
  - 卡 hint 改为「自动复核的检查间隔、运行位置与通知；还可选择只让指定模型自动整理技能与记忆」。
  - 长规则（混合轮次、pin 最后模型、重试/子代理）放一个安静的「判断规则」折叠（`<details>` 风格，现有 `TechDetails` 可参考 `client/ui/primitives/index.tsx`），不塞进主 hint；主 hint ≤2 句。
- 禁止在用户文案出现 `aux`/`inject`/`memory`/`skill_manage`/`PROTECTED`：写「插件内辅助」「记忆、技能」「不在白名单模式允许的范围」。通知不要说「运行位置已设为 aux」，说「已开启白名单模式；运行位置已改为『插件内辅助』并锁定」。
- 备选比较：
  - A（推荐）：卡内独立子节，7 卡不变，改 `SettingsCard` 渲染子节标题（小改 + 测试），`PARAM_CARDS` 仍 7 张。
  - B：拆成独立「模型白名单」卡但复用 `review` 行。**不是新 row**，无需改行数/config schema；只需给 `ParamCard` 增加独立 `id`（现在 `SettingsCard`/`openCards`/`notices` 都用 `card.row` 作 key，见 `SettingsPage.tsx:34-36,48-52,67-78`，两卡共用 `review` 会一起展开、共享提示），并把「7 卡」断言/文档改 8 卡。视觉上最诚实（一眼看到独立入口），成本中等；若用户希望最显眼，可考虑，但不是必须。
  - C：新 row/新 namespace：成本高（行数、门禁、装载、配置账），不推荐。

### H2（高）模式从 off→on 时，**开启前已经入队的 aux** 没有 pinned 模型：可能用弱模型执行，却按上一轮强模型放行写入

**证据与反例**

- aux 队列是**会话级 trailing、内存态**，`PendingAux` 只有 `plan/turn/messages`（`domain/review/aux-queue.ts:7-11,20-21`），`pending.set` 覆盖保留最新一条（`:57-60`），最多 8 个并发、超出的等待（`:24,27-30,45-50`）。因此「强轮次已触发但尚未开始执行」是正常状态（并发满或同会话已有 run）。
- 旧路径入队不带模型：`rows/review.ts:144-149` 当前只 `auxQueue.push(sessionId, plan, turn, acc.messages)`；设计 §3.3 步骤 3 只给**模式开启后**的 push 加 `modelRoute`；`aux-delivery.ts:29` 在无模型时仍调用 `createReviewPorts(llm, agent, tools)`，而 `platform/review-aux.ts:48-51` 用 `agent.model.current()` 取 LLM 模型。
- 旧 aux 无 pinned 模型 → 设计 §3.6 的 `runWithReviewModel(pinnedRoute, …)` 不会绑定 ALS → `memory`/`skill_manage` 的 `effectiveModelForTool` 退到「追踪器 `lastRequestModel`」（设计 §3.4 `:124-127`）。
- 反例时序：
  1. 白名单模式 **off**；强模型轮次结束，自动复核触发并入队（此时并发 8 个已满或同会话有 run，尚未执行；`:24,45`）。
  2. 用户切到弱模型（pending/current 变弱），并**打开白名单模式**（`reviewEnabled` 默认 true）。
  3. 旧 aux 开始 flush：`createReviewPorts` 读 `current()` = 弱模型 → **LLM 是弱模型**；没有 pinned → 不绑 ALS → 工具写看到 `lastRequestModel` 仍是上一轮**强模型**（用户还没发新请求，tracker 未更新）→ `allowed(strong)=true` → **弱模型执行了 aux 并成功写入 memory/skill**。
- 这是「开启白名单模式后，弱模型不应改 skill/记忆」的直接反例；窗口窄（切换时机 + 排队/并发），但机制上成立，且现有代码正有「排队等并发」路径。
- 另：已入队的 pinned 强模型 P 在复盘开始前被用户移出白名单——设计 §3.7 `:170` 只说「写入会被拒」；但设计目标 I3／§3.6 写的是「实际执行复盘的模型必须等于门控通过并 pin 住的模型」，此时 LLM 仍会用已不被允许的 P 跑完整轮，只靠写门拒；用户会收到一条「复盘完成」通知（`aux-delivery.ts:54-60`）却没有任何写入，属于「跑了但白跑」且与「仅白名单模型才自动复核」的承诺有落差。

**最小修正**

- 在 `deliverAuxReview`（或 auxQueue flush 前）执行时点做一次**实时复检**（读 live config）：
  - 若 `modelWhitelistMode !== true`：保持旧行为（允许无 pinned，旧 `current()` 路径）。
  - 若模式开启：
    - 有 pinned 模型 P：`allowed(P)` 为真才调用 `createReviewPorts`/`review.run`；否则不调用 LLM，记 `review.model-whitelist-skip`（`reason=not-allowed;models=P;allowed=n`），按「未执行」处理（别发 completed 通知）。
    - 无 pinned（模式开启前入队的旧项，或任何未携带模型的调用）：**fail-closed 跳过**并记 `review.model-whitelist-skip reason=model-unknown`；不要回退 `current()`。或者更稳：`auxQueue.push` 在**所有**模式下都尽量带上当时轮次最后模型（旧路径可由 listener 累加器给出），这样转换期也有明确身份可复检；两者都做更完整。
  - 若希望保留旧 aux 的执行机会：至少在 `createReviewPorts` 拿不到 pinned 且模式开启时不构造 ports（直接 unavailable/跳过），不要读 `current()`。
- 加两条回归：①强轮次入队排队 → 切弱 + 开模式 → flush，断言**未调用 LLM、无写入、诊断 skip**；②pinned P 在排队期间被移出白名单 → 断言未调用 LLM、无写入、无 completed 通知、诊断 skip。
- 设计 §3.7 矩阵补「模式开启前已入队/在途的 aux」「pinned P 在排队期间被移出白名单」两行；I3 补一句「模式开启时，无 pinned 的 aux 不得回退 current()」。

### H3（高）空列表允许开启 = 静默总关闭 + 锁死所有模型写入，且无确认

**证据**

- 默认：`reviewEnabled=true`、`reviewMode='aux'`、`reviewNotice='errors'`（`platform/config-schema.ts:155-159`）。也就是说用户本来就有自动复核；开启白名单模式 + 空列表后：自动复核不触发（设计 §3.3 `:108`）、不进债务、不注入通知（§3.3 `:110,116`）、所有模型（含强模型）的 `memory`/`skill_manage` 写被拒（§3.7 `:166,168`）。
- 现有保存是即时的：`settings-ops.ts:14-26` 一 mutate 即生效；没有二次确认；设置卡里除了开关下方一行警告没有别的提示（设计 §5.2 `:221`）。
- 复核页头部只按 `view.enabled` 显示「自动复核已开启」（`client/workbench/pages/Review.tsx:37`；`ReviewViewPayload` 无白名单字段，`shared/contract.ts:103`），用户从复核页也看不出它实际不会跑。
- 这正是「默认安静、异常优先」的反面：一个默认开启的自动能力被静默关掉，同时所有模型写工具被锁；用户只会看到模型突然不能保存记忆，或复核页一直没有新复核。

**最小修正**

- **阻止开启**：`reviewMode`/当前白名单为空时，点「白名单模式」开关不提交，开关弹回关闭，下方 `role="alert"` 提示「先选择至少一个模型，再开启白名单模式」并可直接展开选择面板。列表为空但模式关闭时允许保存（先配置再开），这已足够满足「先配置再开启」，不需要允许空列表开启。
- 若产品坚持允许空列表开启：必须弹**明确确认**（默认取消）：「还没有选择模型。开启后不会自动复核，任何模型都不能写入记忆或技能。仍要开启？」并在开启后让复核页同步显示禁用状态。
- 模式开启中把列表清空（取消勾选最后一个 / `恢复默认`）→ 保存前确认或阻止；现有「恢复默认」无确认（`settings-ops.ts:27-38`），在模式开启时清空会直接 deny-all，至少要确认并提示后果。
- 开启失败（revision 冲突/网络）不得留下半开状态：两 op 同一次 `mutate` 是原子的（设计 §5.2 `:218`），但空列表阻止应发生在 mutate 之前；`accepted!==true` 沿用现有「设置已被其他改动更新…」提示（`settings-ops.ts:23`），不要弹「已开启」。
- 用「四态状态句」取代单一警告（见 §4 线框），让用户在任何时候都能一眼看到当前实际效果。

### H4（中）开启了也静默：复核页／诊断没有白话状态，用户无法知道「为什么没触发」「刚才用了哪个模型」

**证据**

- `ReviewPage` 标题只显示 `model.enabled`（`pages/Review.tsx:37`）；`normalizeReview` 明明读了 `mode`（`models/review.ts:13-14,22-28`）却没用于展示；`ReviewViewPayload` 只有 `enabled/mode/settings/lastRun/...`（`shared/contract.ts:103`），没有白名单信息。
- 新诊断会进「诊断与参数」的 doctor 表：`models/diagnostics.ts:179` 把 `area` 映射为 `plainArea`，`AREA_PLAIN`（`:174`）**没有 `review`** → 现有及新 `review.*` 诊断的「区域」列直接显示英文 `review`；`pages/Diagnostics.tsx:118-122` 的「代码」「详情」列原样输出 `review.model-whitelist-skip`、`reason=not-allowed;models=…;allowed=2`。这就是用户能看到的全部，设计 §4 `:195` 把「显示当前会话模型供核对」列为可选且 v1 不做。
- 设计 §3.3 `:110` 明确跳过「不注入会话消息」；`reviewNotice` 默认 `errors` 只注入未完成结果（`features.md:160`），所以弱轮次/混合轮次/空列表/无模型这些最常见跳过在对话里完全无痕。
- 副作用还有一个：`reviewEnabled=false` 时设计说「不新增诊断」（§3.3 `:105`）；如果用户只开了白名单想拦写入、但忘了开自动复核，他从设置卡和复核页都得不到「自动复核没开」的明确合句（复核页会说「自动复核已停用」，这是对的；但设置卡没有把两件事关联起来）。

**最小修正（安静、单一状态面，不新增通知噪音）**

- `review.view` 增加最小只读状态：如 `whitelist: { mode: boolean; count: number; reviewMode: 'aux'|'inject'; lastSkip?: { reason: 'not-allowed'|'model-unknown'|'requires-aux'; models?: string[]; at: number } }`（`lastSkip` 可由 `review` 行在收到 skip 结果时写一个内存/轻量 meta；若不持久化，重启后为空即可，不夸大）。`ReviewViewPayload` 在 `shared/contract.ts:103` 增字段；`settings` 已列出全部 review 设置（`contract.ts:101`），新增两字段也需同步。
- 复核页 `headNote`（`pages/Review.tsx:37`）按状态显示：
  - 模式关：维持「自动复核已开启／已停用」；
  - 模式开 + 列表 N 个：「自动复核已开启 · 仅白名单模型（N 个）」；下方一行小字：「名单外的模型回合不会自动复核；这些模型也不能直接写记忆或技能。」+ 最近跳过（如「最近跳过：模型 X 不在白名单」），无跳过则不显示；
  - 模式开 + 列表 0：「未选择模型：自动复核不会运行，记忆和技能写入都会被拒绝」；
  - 模式开 + `reviewMode=inject`（手工改配置）：「运行位置为『当前会话（调试）』，白名单模式下不会自动复核」。
- 诊断：至少把 `review` 加进 `AREA_PLAIN`（`models/diagnostics.ts:174`），并给 3 个新 code 一段白话「说明」映射（可复用 `plainReviewWarnings` 的写法 `client/models/plain.ts:19-41`），原 code/detail 仍可放技术详情；或者复核页承接主要说明、诊断只作技术兜底。**不要只靠诊断**。
- **不要**在全局设置卡显示「当前会话模型」：设置页是全局的，多会话/多标签下会误导；「当前模型」只能出现在会话级页面（复核页若要做，也应标「最近一次轮次模型」，并区分多个会话）。设置卡只显示确定性的全局状态句（§4）。

### H5（中，若保留「自动改 reviewMode + 禁用」）锁定逻辑会留下可保存的旧草稿 / 可点的「恢复默认」/ 折叠丢草稿

**证据**

- `SettingsField` 的 `disabled` 只作用于控件本身（`SettingsField.tsx:34`），保存按钮与「恢复默认」按钮用的是 `saveDisabled = !writable || busy || invalid !== null || !differs` 与 `disabled={!writable || props.busy}`（`:40-41,63-64`），**不含** `disabled`/锁定态。
- 场景：`reviewMode` 原为「当前会话（调试）」（用户改过并已保存，或正在草稿中）；打开白名单模式 → 后端改成 `aux`、控件被禁用；但本地 `drafts['reviewMode']` 仍为 `inject`，与当前值不同 → `showSave` 为真，`保存` 按钮仍可点，可把 `reviewMode` 再写回 `inject`；或原值就是 inject 且 `overridden` 时，「恢复默认」按钮仍可点（unset → 默认 aux，虽无害，但违背「禁用」预期）。
- 折叠卡片会卸载整张卡体：`SettingsCard.tsx:39-68` 只在 `open` 时渲染 body；展开面板里改了一半的草稿，点卡头折叠就直接丢失，无提示。设计 §5.2 只说了「关闭面板不丢已保存值」，没定义折叠/保存中/取消的草稿语义。
- 保存中点「取消」/Esc/切复选框：设计只写「busy 时禁用保存」，没有冻结面板；请求若成功而面板已关，用户会以为取消了。

**最小修正**

- 若保留自动切换：
  - 把「锁定」作为显式 prop 传进 `SettingsField`（或 `SettingsCard`），锁定态同时禁用控件、保存、恢复默认，并清空该字段 `drafts['reviewMode']`；测试覆盖「先有 inject 草稿/override，再锁」。
  - 开关开启的 notice 用白话写清「已改为『插件内辅助』；关闭白名单模式后可再改」；关闭白名单不自动改回 inject（保持设计选择），但文档/提示明说「保留插件内辅助」。
  - 面板保存中冻结全部控件（保存/取消/关闭/Esc/复选框/恢复默认）；请求结束前不关闭；失败留在面板内、保留草稿、错误 `role="alert"`。
  - 卡片折叠/收起：要么把面板草稿提升到页面级（不随折叠卸载），要么折叠前有未保存草稿时阻止折叠或显示「有未保存的选择，收起将丢弃」；至少测试锁定行为。
- **建议替代（更简单、更符合 C 端）**：不自动改、不锁定；当 `reviewMode=inject` 时，点白名单开关直接不提交，提示「白名单模式只支持『插件内辅助』运行位置。请先把运行位置改回『插件内辅助』。」（或引导一键改）；`reviewMode` 保持可编辑，若用户在白名单开启时手动改成 inject，运行时按 §3.3 跳过 + 设置卡警告 + 复核页状态。这样没有隐藏的跨字段写、没有禁用态草稿/恢复默认的坑、也没有「我改了别处」的意外；代价是 inject 用户要多点一步（inject 本身标注「仅用于调试」）。若采纳，H5 的锁定修复可删，但复核页/设置卡对 inject 不一致状态的警告必须保留。

---

## 2. 必须改（中）：发布切片、证据与账

### M1（中）`verify-parity` 冻结登记不是「44→46 copy」这么简单：G06 会硬失败，且需要一次有意的基线更新

**证据**

- `packages/scripts/verify-parity.mjs:536-540`：`PARAM_CATALOG` 必须恰好 **99** 行；每行 legacy id 必须在 `C2_PARAMS` 列表里，否则 `PARITY_PARAM C2.params.extra`；tier 分布必须是 `E1 14 / E2 39 / E3 44 / E4 2`。
- `:657-662`：`PARAM_CARDS` 必须 7 行卡 + 8 旧 namespace 映射 + **44 E3 fields**，且 `e3Count` 是按 `/\n\s*f\('/g` 数出来的（→ 46，需改判定）。
- `:145-154`：需求登记冻结 `EXPECTED_REQUIREMENTS = 360` 与 `EXPECTED_IDS_SHA256 = 0020db…d287`；注释明确「新增/删除/改名任何 requirement，必须同一变更里更新两个常量」，否则 `PARITY_REGISTRY_DRIFT`（FAIL exit 1）。
- 设计 §6.2 `:250` 只写「`verify-parity`（44→46 E3 copy）」；另漏了 `commands.test.ts:231` 的「共 99 项参数」、`:233` 的 `< 99` 断言（设计只提到 `:201/208`），以及 `docs/configuration.md:33-34,71-75,84-99` 的 44/99/tier 分列同步。
- 与用户规则相关：新增两个 E3 公共参数（`/evolution params` 101 项、设置页 46 项）属于对外接口/计数基线变化；按既有维护规则（接口/分组/顺序变更先 DCR）应显式走一次基线/DCR 记录，而不是在实现里顺手改常量。

**最小修正**

- §6.2 改成明确清单：`C2_PARAMS` 追加 2 个 id（新 legacy/新 id 命名先定）；`verify-parity.mjs` 99→101、tier E3 44→46、card `e3Count` 44→46；`EXPECTED_REQUIREMENTS` 360→362 与 `EXPECTED_IDS_SHA256` 重算；`C2.locale.e3` 目标文案 44→46；DCR/基线记录（谁批准、为什么加两个 E3 字段）；`commands.test.ts:201-233`、`routes.test.ts:186-188`、`config-schema.test.ts:156-189`、`settings-save.test.ts:10-17`、`i18n.test.ts:68-75` 全部更新。
- 预算：这次是**加字段**，`PARAM_CATALOG` 每行要有 `[id, targetKey, group, tier, applies, ...]`；新 id 不能与现有一致；先定义再动账。

### M2（中）8 语不是「非空即可」：有自动扫描门禁，新组件每个中文 `t('…')` 都要有 8 语行

**证据**

- `tests/client/i18n.test.ts:41-66`：扫描 `clientRoot` 下所有非 i18n 文件里的 `t('中文')`/`t("中文")` 字面量；每个 key 必须在 `CATALOG`，8 语全部非空；含中文的 key 在非 zh/ja 语言里**不得出现中文**；占位符集合必须完全一致（`i18n.test.ts:52-65`）。
- `:21-39`：所有 catalog 行 8 语非空，且 `pagesRows` ≥826；`:68-75`：`PARAM_COPY.fields` 每个字段 label+hint 8 语非空；`i18n/index.ts:54-57` 支持 `.one` 单复数。
- 设计 §5.2 列了约 20–30 条新文案（加载、失败、重试、无模型、搜索/无结果、已选、保存/保存中/取消、不可用、警告、状态句、通知、面板标题/aria 等），每条 ×8 语 ≈ 160–240 条翻译；另有 2 个 E3 字段的 label+hint ×8。

**最小修正**

- 文案先定稿（见 §3）再翻译；主 hint 压到 2 句以内，长规则/边界放一个折叠或文档，减少翻译量与移动端高度。
- `param-copy.ts` 2 字段的 8 语 label+hint 与组件文案一起列进实现清单；每个 `t()` 用参数而不是拼接；占位符与中文两版逐一对齐；8 语母语审校按用户既有口径列入发布前待补（不声称已完成）。
- `PARAM_COPY.fields` 44→46、`i18n.test`、`verify-parity` 的 `C2.locale.e3` 同步。

### M3（中）发布切片：同版发，但验收证据要分三层，不能拿 mock 当真实模型效果

**证据**

- 0.78.0 明确**没有**在 rc5 重跑设置页/configForms、真实模型工具调用、PTC/aux、桌面：`audits/0.78.0/ISSUE-37-REPLY.md:35-36`；`docs/features.md:368` 与 `:293` 也写明「设置页/configForms 当前未在真实浏览器/宿主中验证」。所以这个特性是 0.78.0 之后第一次在 rc5 真机验证设置页保存；不能沿用旧 rc.4 的「验收过」。
- 设计 §6.3 `:271` 写「用可复现的弱/强 mock 模型或真实模型」「真实模型或 host 集成」——「或」太宽，容易把 mock 集成写成真实模型结论；用户明确要求不要声称未验证的真实模型/桌面效果。
- 用户既有口径：发布后验收用 registry 新装 fresh profile（旧 home/state 会掩盖新装缺行/缺字段）；真机验收才算过。设计 Phase 3 只写「rc5 fresh profile/真机行为验收」（§8 `:299`），未明确「新版本从 registry 新装」。

**最小修正**

- **同版发布**：host 门控 + 工具门 + UI 必须同版；Phase 1/2 只是内部顺序。理由：默认关闭的配置若没有 UI 用户无法打开，单发无价值；用户硬约束要求 UI 多选；分两版还要多一次完整发布/验收/文档/账。
- 证据分三层，报告里分开写：
  - **L1 逻辑/集成（fake）**：单元 + fake LLM/tools/agent；证明门控判定、失败不写、ALS 上下文、草稿状态。
  - **L2 rc5 真机宿主（候选包、fresh/clean home）**：设置页首次 rc5 真机保存/刷新/重启保留、模型目录真实 `remote.models`（分组/失败/不可用）、强/弱轮次、PTC/aux、写被拒后 DB/file 无变化、诊断、fail-closed、响应式/键盘/8 语。用可复现 mock 模型也可，但只声称「门控链路在真机宿主成立」，不声称「真实模型行为」。
  - **L3 真实模型（可做则做，不能做就明确未验证）**：在 rc5 用真实强/弱模型至少各跑一轮强触发/弱跳过/弱写被拒；做不到就写「真实模型未验证」，不要用 mock 结果替代。桌面端不在本轮范围，明确写未验证。
- Phase 3 改为：发布候选（本地 tarball/overlay）验收 → 发布 → **registry 新装的新版本到 fresh profile** 再验设置页/关键路径（确认新装包确实带新字段/新 UI，不靠旧 home/state）→ 记录证据（`audits/<version>/`）。
- G0-2 失败处理：用户硬要求「白名单模型多选（来自当前模型目录，不是手输文本）」。设计 §8 `:296` 说「G0-2 失败可降级 UI（阻塞多选则需用户确认）」——若多选做不了的降级只有手输文本，则违反硬约束；应改为：G0-2 失败 → 走 host 路由代理备选（设计 §5.3 `:232`），或在做 UI 前停下找用户确认范围；不要把「手输模型」当默认降级。
- 建议新增一个 Phase 0 项：**G0-6 rc5 设置页/configForms 基线探针**（0.78.0 没验过）——哪怕现有 44 字段的读写/8 语/布局也先过一遍，避免新功能同时背旧债；G0-7（可选项）：`review.view` 现有字段在 rc5 真机的读取（复核页头部状态依赖它）。

### M4（中）MVP 取舍：不砍硬约束，砍这些枝节

- **保留**：2 字段、all 范围（auto review + memory/skill_manage 写）、只读放行、fail-closed、轮次 `request/header` 身份、aux pin、多选 UI、8 语、文档/计数/门禁、rc5 真机验收。
- **可砍/可后置（降复杂度）**：
  - 自动改 `reviewMode` + 禁用 → 改为「inject 时阻止开启 + 提示」（见 H5 替代）；少一个跨字段写、少一组禁用态 bug。
  - 面板内「恢复默认」「关闭 X」→ 只留「取消/保存」；恢复默认留在字段级（与现有字段一致）。
  - 「已选」筛选、`全选`、长度上限、面板内「清空已选」→ 首版不做（`全选` 语义上等于关掉模式，反而危险）。
  - 设置卡显示当前模型 / 运行中模型 → 不做（全局页误导）；复核页只显示确定性状态与最近跳过。
  - host 路由代理目录 → 只在 G0-2 失败时启用，不进默认。
- **不要砍**：`request/header` 身份（不能退回 `current()`，设计 §7 C 的否定成立）、工具门禁在 confirm/写之前、pinned 传参、空列表禁止开启（H3）、旧的 queued aux 复检（H2）、8 语门禁、rc5 真机设置页验证。

---

## 3. 必须改（中，UI 语义与状态）

### U1（中）多选面板的「草稿=已保存 + 目录只加标签」规则没写死，有丢已保存条目的风险

**证据**

- 设计 §5.2 `:211-216` 说「点击切换本地草稿」「保存已有列表仍可用，不丢已保存条目」，但没定义：①草稿初始化；②目录加载完成/刷新后是否重算草稿；③目录失败时点保存会保存什么；④「恢复默认」在面板打开且草稿 dirty 时怎么处理；⑤未知条目在草稿中的归属。
- 若实现成「面板打开时 `draft = catalog 中勾选项`」或「刷新后用当前已选重建」，则目录失败/未加载/提供方 failures 时，已保存但不在目录里的 route 会被静默从草稿丢掉，点保存即删除——违反 I7。
- `SettingsCard.tsx:39-68` 折叠即卸载，面板内草稿无持久化。

**最小修正（写进 v2 的规则，测试逐条锁）**

1. 草稿 = 打开面板时的**已保存路由数组**（不是目录勾选结果）；已保存的每个 route 都在草稿里，无论目录是否认识它。
2. 目录加载/刷新/失败只影响「可新增的候选项与标签」，**绝不改草稿**；面板打开后再刷新，不重置用户已改的勾选。
3. 只有用户取消勾选某个已保存 route（含未知条目）并点「保存」，或字段级「恢复默认」，才移除；打开面板不改直接保存 = 原样写回（幂等）。
4. 目录读取失败时：仍显示已保存条目（可取消勾选移除）；`保存` 可用（保存草稿中的已保存集合）；不得因为目录不可用而清空。
5. 「恢复默认」放字段级、面板外；在面板打开时点它 → 关闭面板、清草稿、立即 unset（保持现有 `resetFieldAction` 语义 `settings-ops.ts:27-38`）；若模式开启，清空前确认（H3）。
6. 保存中：整个面板冻结（取消/关闭/Esc/勾选/恢复默认都禁用），按钮「保存中…」；失败留在面板、保留草稿、内联错误 `role="alert"`；revision 冲突复用现有文案「设置已被其他改动更新，请查看最新值后再保存。」并保留草稿。
7. 折叠卡：面板有未保存草稿时阻止收起或提示（或在页面级保存草稿，折叠不丢）；测试覆盖。

### U2（中）目录状态混在一起：加载中、加载失败、无可用模型、提供方失败、确认不存在，用户看到的标签必须不同

**证据**

- rc5 `ModelCatalog`（`packages/api/settings-controller/src/types.ts:50-93`）：`groups` 只含**至少有一个当前可用模型**的 provider；`failures` 是目录读取失败的 provider（含 message）；`routableProviders` 是有可用模型的 provider；还有 `default`。`ui-model-selection/src/client/catalog.ts:57` 经 `ctx.remote.models.catalog()` 拿整份目录，加载失败是整体 error。
- 因此「已保存 route 不在 groups 里」有四种原因：目录尚未加载；整份目录读取失败；该 provider 在 `failures` 里；确实被移除/禁用。设计 §5.2 `:212` 一律标「当前目录不可用」并「仍可移除」，在加载失败时等于断言不存在，会误导用户去删本来有效的模型。

**最小修正**

- 四种状态分别文案/分组：
  - 目录加载中：已保存条目正常显示（带 ids），不标不可用；提示「正在读取模型目录…」；待目录加载完成再补标签。首屏加载中 `保存` 可禁用（避免用户在未核对时误改），但**已保存条目仍可见**；失败后可保存（只改勾选）。
  - 目录整体失败：提示「模型目录读取失败，暂时无法核对已保存的模型。已保存的模型不会丢失；可以重试。」+ `重试`；已保存条目显示 ids，无「不可用」标签；`保存` 保留已保存/勾选改动（至少允许取消勾选移除，或禁用保存改为「仅重试」——二选一并写清；推荐允许，因为不丢数据）。
  - 提供方在 `failures`：该 provider 下提示「这个提供方的模型目录读取失败，暂时不能从这里新增；已保存的仍保留。」；其已保存条目显示「暂时无法核对」而非「不可用」。
  - 目录 ready 且 provider 不在 failures、route 真找不到：单独分组「已保存但当前目录里找不到（N）」，hint「仍会生效；不想保留就取消勾选后保存」。
  - 目录 ready 但 groups 为空：空态「当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。」不是错误，也不显示失败文案。
  - 搜索无结果：「没有找到匹配的模型。换个关键词，或清空搜索。」（设计未列，需补）。
  - 无 `remote.models` 服务/能力不可用：与整体失败同样的语气，但说明「当前版本读不到模型目录，暂时不能在这里选择模型；已保存的不会丢失」；不要显示成「没有模型」。
- 面板底部汇总 `failures`（哪些 provider 失败、可展开 message），不要逐条刷屏。

### U3（中）面板控件的取舍、布局与可访问性

**证据**

- 设计 §5.2 `:209-215` 列了：搜索、刷新、已选计数、关闭、分组 checkbox、取消、保存、恢复默认；未规定最大高度/内滚/底部固定、搜索无结果、chips 是否可删、保存中冻结、折叠行为、`aria-live`、移动端断行。现有设置卡是手风琴 + 纵向 field 流（`SettingsCard.tsx:32-68`；`extra.css.ts:196-211`），卡内没有独立滚动容器；`evo-field` 已有「label + help + control」样式（`extra.css.ts:205-211`），新面板需要新增类。
- 现有控件：`Switch`/`Button` 已有（`client/ui/primitives/`），没有 checkbox/multi-select 组件（设计 §2.3 `:61` 也承认）；原生 checkbox 是合理选择。

**最小修正（线框见 §4）**

- 字段行：`白名单模型` label + 一行状态/摘要 + `选择模型` 按钮；摘要展示已选（chips/文本，**只读不删**；删除统一走面板勾选 + 保存，避免「点一下就写」与「保存才写」两种语义并存）；空列表显示「未选择模型」；模式关闭时显示「白名单模式已关闭，列表暂不生效」（列表可编辑，允许先配置）。
- 面板：`role="group" aria-label="选择白名单模型"`；触发按钮 `aria-expanded`、`aria-controls`；面板 `max-height: min(60vh, 360px)` 内滚，搜索/底部按钮固定；原生 `<input type="checkbox">` + `<label>`；搜索框 autofocus；`已选 N` 用 `aria-live="polite"`；Esc 关闭（保存中不响应）；关闭后焦点回 `选择模型` 按钮；不设焦点陷阱（内联非模态）。
- 底部只留 `取消` / `保存`（保存主按钮）；`关闭 X` 与 `取消` 重复，去掉；`恢复默认` 留在字段级（或面板外，与现有 select/switch 的「恢复默认」位置一致 `SettingsField.tsx:54,64,71`）。
- 搜索：provider 名/id、model 名/id、description 子串，大小写不敏感；**多个空格分词 AND**（习惯与平台搜索一致，至少文档写清）；placeholder「搜索提供方或模型」。
- 390px：chips 换行、长 id `overflow-wrap:anywhere`/`min-width:0`（现有 base 已有 `overflow-wrap:anywhere`，`base.css.ts:11`）；面板行名称与 id 换行或 id 截断（title 全文）；按钮点击区 ≥44px；1440/800/390 三档截图；暗色不专门声明（按现有页面）。
- 不做：`全选`（语义上等于关闭模式，且会一键把弱模型放进白名单；想全部允许请关模式）；硬长度上限（若要防配置膨胀，可设一个宽上限如 200 个并在 UI 说明，非必须）；已选筛选/清空全部（首版不做；「恢复默认」即清空）。

### U4（低/中）文案与命名

- 开关 label 保留「白名单模式」（用户硬要求）；列表 label 用「白名单模型」或更白话的「允许的模型」均可，二选一在 v2 定稿；英文 `Whitelist mode` / `Whitelist models`，不要译成能力评分或「可信模型」。
- hint 建议（中文，约 2 句）：
  - 开关：「开启后，只有下面选中的模型能自动总结技能、保存记忆；其他模型不能直接改技能或记忆。仅用于把自动整理限制在少数模型，平时保持关闭。」
  - 列表：「白名单模式下生效。可多选；没选任何模型就不能开启。已保存但当前目录里找不到的模型会保留，除非你移除或恢复默认。」
  - `reviewMode` 锁定/不一致：「白名单模式只支持『插件内辅助』；关闭白名单模式后可改回『当前会话（调试）』。」
  - 范围/判断规则（折叠或小字）：「只按每一轮实际使用的模型判断：一轮里只要用过名单外的模型（含失败重试/自动切换），本轮就不自动复核。名单内轮次若触发，自动复核由该轮最后使用的模型执行；之后你切到别的模型，已开始的复核仍按该模型跑。子代理按它自己用的模型判断。手动 `/evolution review`、`/evolution learn` 仍可运行，但非白名单模型的写入会被拒绝。手动命令、工作台、待批批准、整理器、合并不受影响。」
- 不要写「弱模型不会修改 skill 和记忆」这种全称句（见 §5 边界）；说「不在名单里的模型不能直接改技能或记忆」。
- 「启用自动检查」为关闭 + 白名单开启：状态句「自动复核当前关闭；白名单模式只拦截模型写记忆/技能」。

---

## 4. 最小界面模拟（文字线框，v2 可直接采用）

### 4.1 「会话回顾」卡（推荐布局：核心复核字段在前，白名单子节在后）

```
┌ 会话回顾                                          10 项 ▾ ┐
│ 自动复核的检查间隔、运行位置与通知；还可选择只让指定模型自动整理技能与记忆。 │
│                                                          │
│ 技能检查间隔   [10] 次                                    │
│ 记忆检查间隔   [10] 次                                    │
│ 技能检查时机   [按间隔 ▾]                                 │
│ 完成时的最少工具调用 [20] 次                              │
│ 启用自动检查   [●] 已开启                                 │
│ 运行位置       [插件内辅助 ▾]   (白名单开启时禁用)         │
│ 结果通知       [仅未完成 ▾]                               │
│ 延后结果发提醒 [●] 已开启                                 │
│ ─────────────────────────────────────────────────────── │
│ 只允许指定模型自动整理（白名单模式）                      │
│ 开启后，只有选中的模型能自动总结技能、保存记忆；其他模型不能直接改技能或记忆。 │
│ 不影响：你在工作台/命令里的操作、待批确认，以及自动整理、合并。 │
│                                                          │
│ 白名单模式     [○] 已关闭                    [恢复默认](仅改过时) │
│   （模式已关闭时的状态行：）                              │
│   白名单模型   已选 2 个 · 暂不生效           [选择模型]   │
│                                                          │
│   （模式开启 + 已选 3 个时的状态行：）                    │
│   白名单模型   [深度求索 / deepseek-reasoner] […]  [选择模型] │
│   当前效果：仅这 3 个模型能自动复核；其他模型不能改技能或记忆。 │
│                                                          │
│   （模式开启 + 列表为空 —— 由 H3 阻止开启，所以此状态不应出现；若从配置侧产生：）│
│   ⚠ 未选择任何模型：自动复核不会运行，所有模型都不能写入记忆或技能。 [选择模型] │
│                                                          │
│   （模式开启 + 启用自动检查关闭：）                        │
│   当前效果：自动复核已关闭；白名单模式只拦截模型写记忆/技能。 │
└──────────────────────────────────────────────────────────┘
```

- 开关在空列表时点开 → 不提交，开关回弹，`role="alert"`：「先选择至少一个模型，再开启白名单模式。」+ 直接展开选择面板。
- 开启且 `reviewMode=inject`（建议替代方案）：不提交，`role="alert"`：「白名单模式只支持『插件内辅助』。请先把运行位置改回『插件内辅助』。」；若保留自动改：成功后 notice「已开启白名单模式；运行位置已改为『插件内辅助』并锁定；关闭白名单模式后可再改。」（不出现 aux）。
- 「白名单模型」行在模式关闭时仍可编辑（先配置再开启）；`恢复默认` 清空列表；模式开启时清空前确认。

### 4.2 选择模型面板

```
┌ 选择白名单模型 ──────────────────────────────────────────┐
│ [搜索提供方或模型…]                    已选 3 个  [刷新]  │
│                                                          │
│ 已保存但当前目录里找不到（1）                             │
│   [✓] 旧提供方 / old-model                               │
│       仍会生效；取消勾选并保存才会移除。                   │
│ ── 深度求索 ──────────────────────────────────────────── │
│   [✓] DeepSeek-R1        deepseek-reasoner               │
│   [ ] DeepSeek-V3.2      deepseek-chat                   │
│ ── 另一提供方（目录读取失败）────────────────────────── │
│   ! 暂时无法核对这里的模型；已保存的仍保留。              │
│   （这些提供方暂时不能新增模型）                          │
│                                                          │
│ [取消]                                         [保存]    │
└──────────────────────────────────────────────────────────┘
（面板 max-height 约 360px 内滚；底部固定；保存中：[保存中…] 冻结全部控件）
```

### 4.3 各状态用户实际看到什么

| 状态 | 设置卡（会话回顾） | 复核页 | 对话/工具结果 |
|---|---|---|---|
| 默认（off，无列表） | 白名单模式 已关闭；白名单模型 未选择模型；列表可编辑 | 与现版一致 | 与现版一致 |
| off，已保存 2 个 | 「白名单模型 已选 2 个 · 暂不生效」 | 与现版一致 | 与现版一致 |
| on，名单 3 个，模型在名单 | 「当前效果：仅这 3 个模型能自动复核；其他模型不能改技能或记忆。」 | 「自动复核已开启 · 仅白名单模型（3 个）」；有跳过则「最近跳过：…」 | 正常；强轮次触发，弱轮次无提示（安静） |
| on，弱模型直接写 | 同上 | 同上 | 模型收到 `[PROTECTED] 当前会话使用的模型不在白名单模式允许范围；这次没有写入记忆。可在 设置 → 会话回顾 → 白名单模式 里加入该模型，或换用名单内的模型。 (reason=model-whitelist, tool=memory, model=…)`；DB/file 无变化；用户会看到这条错误；诊断有记录 |
| on，弱轮次 | 同上 | 同上；最近跳过=不在白名单 | 无自动复核、无债务、无通知 |
| on，混合轮次/重试切到名单外 | 同上 | 同上；最近跳过=该轮用过名单外模型 | 不触发 |
| on，名单 0（不应能开启；配置侧产生） | ⚠ 未选择任何模型：自动复核不会运行，所有模型都不能写入记忆或技能。 | 「未选择模型：自动复核不会运行，记忆和技能写入都会被拒绝」 | 所有模型写被拒 |
| on，`reviewEnabled=false` | 「自动复核已关闭；白名单模式只拦截模型写记忆/技能。」 | 「自动复核已停用」 | 写门仍生效 |
| on，`reviewMode=inject`（手工配置） | 警告：「白名单模式只支持『插件内辅助』，当前运行位置不会自动复核。」 | 明确说明不会自动复核；`review` 仍只读可用 | 不自动复核；写门仍生效 |
| 目录加载中 | 打开面板：`正在读取模型目录…`；已保存条目仍在 | — | — |
| 目录失败 | 面板：`模型目录读取失败…已保存的不会丢失` + 重试；已保存保留 | — | — |
| 目录无模型 | 面板：`当前没有可选的模型…`（非错误） | — | — |
| 只读 | 卡头「当前设置为只读…」；开关/选择模型/恢复默认禁用 | — | — |
| 保存中/失败 | 面板冻结、`保存中…`；失败留面板保草稿、`role=alert`；成功后关闭并显示「已保存。」 | — | — |
| 390px | 卡片单列；chips 换行；面板内滚；底部按钮可用 | 同现版 | — |

---

## 5. 语义边界与「过度承诺」核对

**仍成立的核心语义（我核对源码后同意）**

- 只按每轮实际 `request/header` 判定，不按 `current()`/`pending`（设计 §3.3；`current()` 的「下一步」语义见设计所引 rc5 `runtime-types.ts`，我未重读该行，按 G0-1 待真机确认；`rows/review.ts:171-229` 确实是按原始事件驱动的 listener，`platform/tool-events.ts:375-403` 原样转发 `session/event`，扩展点存在）。
- 混合轮次任一非白名单不触发 + pin 最后请求模型：保守、可解释；比「最后请求模型」/「首请求模型」安全，尤其在重试/自动切换场景；同意设计。
- 跳过不调用 `review.turnEnd`、不推债务/不消耗（设计 §3.3 `:110,115`）：实现时用测试锁定即可；「旧债务由下一次允许的强轮次处理」可接受，但要在 docs/测试写明（弱轮次期间不推进 cadence/completion 计数，切强后可能需要若干强轮次才触发首次复盘）。
- 直接工具写：`memory`/`skill_manage` 覆盖了**模型可调用的家族写工具**；`tools.md:3-10` 只有 `memory`/`skill_manage`/`skill_search` + 平台 `skill`（只读）；`merge_stage`、`maintenance_probe` 已退役（`tools.md:84`）。`skill_manage` 14 个 action 与 `SKILL_ACTIONS` 完全一致（`skill-write-service.ts:51`）：只读 `review/list/inspect`，写 `create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin`。设计 §3.5 的枚举准确。
- 只读放行：`skill`、`skill_search`、`skill_manage inspect/list/review`、`memory` 注入（`rows/memory.ts:248-279` 只读 systemPrompt）——弱模型仍能查技能、读记忆，合理。
- `feedback` 按写拦：它写质量/usage meta（`features.md:147`），按写处理合理；产品上可在文档注明「弱模型仍可查技能，但不能记录反馈」。
- 审批/确认：模型 actor 不能批准（`features.md:253`），所以「待批」不会成为弱模型绕道；用户批准/拒绝是用户动作，受 I6 保护，合理；`skillWriteConfirm` 在写门之后、被拒时不弹确认（设计 §3.5），体验正确。
- 用户动作/命令/工作台/`/graph edit|delete`/`/evolution skill undo|restore`/`curator run` 不拦：合理，但必须**对用户说清**（H1）；「白名单模式」不是安全沙箱。
- 子代理按自己会话的模型判定：合理；`job` 子会话已有 `job-child-read-only` 写保护（`rows/memory.ts:221`、`rows/skill-authoring.ts:218`），额外安全。
- 关闭时零行为变化、列表保留、不自动删条目（I7）：正确且必要。
- 结构化 `{provider, model}`、忽略 `reasoningEffort`、不做大小写/别名/前缀：正确；模型 id 可含 `/`；用对象数组避免字符串歧义；目录 name 仅展示（设计 §3.1）。
- `curator`/`merge` 不在范围：与用户「只做 all + merge 不管」及现有架构一致；但这是**边界**，不是「弱模型完全不能改」的证明。

**必须避免的过度承诺（用户会怎样理解 vs 实际）**

| 用户可能理解 | 实际范围（证据） | 建议表述 |
|---|---|---|
| 「弱模型不会修改 skill 和记忆」＝任何东西都不能改 | 只拦家族 `memory` 工具与 `skill_manage` 写 action；`curator` 60s 自动 tick 仍可按规则归档/consolidate、可用自己的治理模型（`features.md:217-222`；`rows/curator.ts` 自动定时器 `features.md:222`）；`/evolution merge ...`、`/graph edit|delete`、`/evolution skill undo|restore`、工作台写入、`curator run/consolidate` 都是用户命令/用户动作，不受限（`features.md:255,265-267,325-330`；`rows/memory.ts:221` 等）；`skill` 读取/`skill_search` 放行；其他插件/MCP/直接改文件不受限；白名单里的弱模型仍可写 | 「只有名单里的模型能自动总结技能、保存记忆；其他模型不能直接改技能或记忆。手动命令、工作台、整理器、合并和你的批准操作不受影响。」+ docs 写完整边界 |
| 「白名单模式」＝模型强度检测，弱模型自动被识别 | 没有强度评分；只有用户显式维护的路由名单（设计非目标 §:6）；名单内若放了弱模型，它照样能写 | 「按你选的模型名单判断，不识别模型强弱。」 |
| 开了就自动复核 | 仍要 `reviewEnabled` 开、`reviewMode=aux`、该轮有 `request/header`、整轮模型全在名单、列表非空；`reviewMode=inject` 不自动复核（设计 §3.3） | 状态句四态（§4）；折叠规则写清「一轮里只要用过名单外模型（含重试/自动切换）本轮就不触发」 |
| 自动复核一定由「强模型」跑 | 由**该轮最后请求的模型**跑；若那一轮在名单内但名单里有弱模型，就是弱模型跑；`reviewMode` inject 不跑；手动的 `/evolution review` 仍由当前模型执行（弱模型会读技能并尝试写，写被拒） | 「由触发那一轮最后使用的名单内模型执行」；不要写「强模型复盘」 |
| 切到弱模型后旧强模型的复盘会跟着变弱/取消 | 已入队且 pinned 的 aux 仍用旧强模型跑；写入按 pinned 模型门禁（设计 §3.6）；若 pinned 被移出名单，v1 仍会跑 LLM 只拒写（H2 建议改为不跑） | docs/设置折叠写清；复核页显示最近跳过/最近运行模型 |
| 弱模型一点也不会动 | 弱模型手动的 `/evolution review`、`/evolution learn` 仍会运行（分析与注入当前会话），只是写工具被拒；`/evolution review --deep` 的 Job 子会话只读（既有）；手动命令的提示本身会进对话 | docs 写明；不拦手动命令可接受（用户没要求拦），但要写清 |
| 「全部拒绝」= 只是不自动复核 | 空列表同时让所有模型的 `memory`/`skill_manage` 写被拒（含强模型） | 用「自动复核不会运行，所有模型都不能写入记忆或技能」；并阻止空列表开启（H3） |
| 开了就能在设置里看到当前会话为什么没触发 | v1 只在诊断表里（技术文案；`AREA_PLAIN` 还没 review，`models/diagnostics.ts:174,179`） | H4 的状态面；不要承诺「实时诊断当前模型」 |
| 手动改 config 绕过 | UI 与运行时都检查；手工把 `reviewMode` 改成 inject → 自动复核跳过 + 写门仍生效；清空列表 → deny-all；配置值保留 | docs/状态句 |

---

## 6. 仍成立／做得好的方面

1. **问题定位准确**：抓住 `current()` 是「下一步选择」而非「刚结束轮次」这一点，并拒绝 `pending` 误判；把「读哪个模型」和「谁执行」分开（I3），方向正确。
2. **all 范围的落点选得对**：`memory`/`skill_manage` 是模型唯一写入口；`skill_manage` 14 action 的只读/写集合与源码一致；`feedback` 也按写处理；只读与 `memory` 注入放行；`job-child-read-only` 既有保护未被破坏。
3. **不误伤用户与治理路径**：明确排除工作台、命令、审批、curator、merge（merge 按用户要求不管）；I6 与 `docs/features.md` 的既有入口基本对得上；审批「模型不能批准」这一点让待批不成为绕道。
4. **fail-closed**：无 `request/header`/缺字段/空列表/非法配置 → 不自动复核、不写；模式关闭零变化、列表保留；这是正确的安全默认值（尽管「空列表允许开启」的交互要另修）。
5. **身份模型干净**：精确 `{provider, model}`、忽略 `reasoningEffort`、对象数组、不解析字符串、不别名/通配、UI 名不参与匹配；`reasoningEffort` 同模型归一是合理的（用户按模型而非档位理解）。
6. **不新增 row / 不新增 error code / 不改平台** 的克制：两字段放 `review` 行、复用 `PROTECTED{reason}`、诊断不写用户内容；预算、7 卡、12/8 行、G01–G08、freeze、独立复核都想到了，`44→46`/`99→101`/8 语/测试点名的计数我抽核全部属实（`i18n.test.ts:68-75`、`settings-save.test.ts:10-17`、`config-schema.test.ts:156-189`、`commands.test.ts:201-231`、`routes.test.ts:186-188`）。
7. **未验证项列得诚实**：`request/header` 投递、可选 `remote.models`、configForms 对象数组、ALS、PTC、新控件真机表现都标了待验证；`docs/features.md:293,368` 与 `audits/0.78.0/ISSUE-37-REPLY.md:35-36` 确实说明 rc5 设置页/configForms 还没验过，Phase 0/2 真机验收不是空话。
8. **ALS 不是空想**：同一代码库已有两处 `AsyncLocalStorage` 用法——`domain/skills/edit-round.ts:13-21` 并由 `domain/review/service.ts:565-568` 包住整段 aux 执行，在 `rows/skill-authoring.ts:225` 被读取；`platform/confirm.ts:85-108` 的 `runWithConfirmCall` 也跨 `service.execute`。这降低了 G0-4 的不确定性（仍需证明 `platformTools.execute` → `memory` 工具链；`skill_manage` 的 edit-round ALS 已在该链路使用）。v2 可把这条作为「已有先例」写进 Phase 0，而不是从零验证。
9. **备选比较（§7）有取舍**：拒绝只门控 auto review（不满足 all）、拒绝 `current()`、拒绝 domain 写服务层（误伤用户/curator）、拒绝按模型隐藏工具、拒绝字符串拼接、拒绝新卡/新 row、拒绝 host 路由默认，理由基本成立；只对「独立卡（复用 row）」与「自动切 reviewMode」两项有更便宜/更清晰的替代。
10. **诊断不写用户内容、不注入会话消息**：克制正确；问题只是可发现性，不是隐私。
11. **实现分期与门槛意识**：G0-1/G0-3/G0-4 全绿才进 Phase 1 的判断合理；G0-2 失败处理与 G0-5/G0-6 见 M3。

---

## 7. 已证伪／需修正的表述、需验证项

**已核实（设计所引事实成立）**

- `PARAM_CARDS` 7 张、review 第 6 张、8 字段；`SESSION` 行数、`OLD_CARDS` 映射与 `settings-save.test.ts:10-17` 一致。
- `reviewEnabled` 默认 true、`reviewMode` 默认 aux（`config-schema.ts:155-157`）；`reviewNotice` 默认 errors（`:159`）。
- `skill_manage` 14 action 与 `SKILL_ACTIONS` 一致（`skill-write-service.ts:51`）；`memory`/`skill_manage` 是模型可写工具（`tools.md:3-10`）。
- `auxQueue` 每会话只留最新 pending、最多 8 并发（`aux-queue.ts:20-24,57-60`）；aux allowlist 三工具（`aux-delivery.ts:35`）。
- `createReviewPorts` 用 `agent.model.current()` 取模型并把父 `agent` 传给 `tools.execute`（`review-aux.ts:48-55,107-119`）——所以「aux 内工具门禁会看到父会话」这个担忧成立，pinned/ALS 有必要。
- 0.78.0 未在 rc5 重跑设置页/configForms/PTC/真实模型/桌面（`audits/0.78.0/ISSUE-37-REPLY.md:35-36`；`docs/features.md:293,368`）。
- 计数断言与 `verify-parity` 的 99/44/360 冻结登记属实，且设计 §6.2 漏项（M1）。
- `review` 诊断区域在 doctor 表里无白话映射（`models/diagnostics.ts:174,179`；`pages/Diagnostics.tsx:118-122`），v1 的「诊断可见」对 C 端用户不够（H4）。

**设计里不成立/需改的表述**

- §5.1「推荐最前：用户打开会话回顾先看到总开关」——白名单模式不是总开关；`reviewEnabled` 才是。置顶会制造「它是总开关/只管复核」的双重误读（H1）。
- §5.1 hint 的 `aux`、`memory`、`skill_manage` 与 §5.2 通知里的 `aux`——不是用户术语（U4）。
- §3.7「`on；强模型轮次触发后用户切弱模型`」只覆盖了**开启后**入队的 pinned aux；漏了**开启前**已入队/在途的无 pinned aux（H2）。§3.7「`模式从 off→on`」只提旧债务，未提旧 aux 队列。
- §3.7「`on；aux 复盘暂停期间用户改白名单去掉 P`」——写被拒成立，但 LLM 仍用已不允许的 P 跑完整轮并发 completed 通知；与 I3 的「执行模型必须等于门控通过并 pinned 的模型」有落差；建议执行前复检（H2）。
- §5.2「失败按现有错误文案/内联错误，不丢草稿」——未定义目录刷新/失败时草稿来源与保存行为；按当前 `SettingsField` 结构，锁定/草稿/折叠还有实际漏洞（H5、U1）。
- §6.2「`verify-parity`（44→46 E3 copy）」——低估为改 copy；实际要改 99/101、E3 44/46、e3Count、360/362、sha256 与 C2_PARAMS（M1）。
- §8「G0-2 失败可降级 UI（阻塞多选则需用户确认）」——「手输文本」降级违反用户硬约束；应走 host 路由备选或停下确认（M3）。
- §6.3「用可复现的弱/强 mock 模型或真实模型」——验收报告不能混写；mock 只能证明门控链路（M3）。

**未验证（v1 §10 已列，附我的确认/补充）**

- `session/event` 是否原样投递 `request/header` 及 `data.header.config` 形状：我未在 rc5 源码里追到（按 lead 要求停止扩展阅读）；`platform/tool-events.ts:375-403` 只是原样转发，不保证平台广播该事件；G0-1 必须真机确认，失败则按设计作废自动复核身份方案。
- 可选 `ctx.inject(['remote','remote.models'])` / `ctx.get('remote.models')` 在家族 client（manifest `dsh.client.inject` 6 项）里能否拿到服务：rc5 是用例 `ui-model-selection/src/client/index.ts:109` 在 inject 里显式声明 `remote.models`、`catalog.ts:57` 调用 `ctx.remote.models.catalog()`；家族若要声明就必须动 manifest/允许清单（设计 §5.3 已说）。G0-2 未过之前不能承诺 UI 多选。
- configForms 对 `.volatile()` 的 `array<{provider,model}>` 投影/快照/写回/重启保留：未验证（G0-3）；对象数组写回是 UI 的基础，失败需改编码（设计备选）。
- ALS 在 `platformTools.execute` → `memory`/`skill_manage.execute` 的保留与多会话隔离：有 edit-round/confirm 先例（§6.8），但 `memory` 行当前不读 ALS；仍需集成测试（G0-4）。
- PTC 嵌套调用、重试/自动切换、子代理、`turn/start` 重置与 `request/header` 归属：G0-5；`review` listener 当前对 `turn/start` 会重建 accumulator（`rows/review.ts:179-184`），新 `models` 集合的边界要按实际事件序列测。
- 真机 rc5 设置页/configForms、真实模型、PTC/aux：0.78.0 未验（M3）；新 `modelList` 控件 1440/800/390、键盘、焦点、8 语、暗色、>400 行/长目录表现都未验证；不能声称。
- 桌面端：不在本轮，不声称。
- 真实模型行为（强/弱触发、弱写被拒）：mock/集成不能替代；未跑真实模型就写「未验证」。
- 新文案 8 语母语审校：未做；`i18n` 门禁只保证非空/无中文/占位符。
- 真实模型目录内容（groups/failures 的实际 provider 列表、是否含当前模型、目录大小）：未验证；影响搜索/面板高度/空态。

---

## 8. 优先修复顺序（给 v2 的落地建议）

1. **改写 §5.1/§5.2**：入口改为卡内后置子节（A 方案），白话文案 + 范围/边界句 + 四态状态句 + 文字线框（§4）；删 `aux/memory/skill_manage` 用户文案（H1/U4）。
2. **补 §3.3/§3.7 的转换与复检**：aux 执行入口 fail-closed（无 pinned/被移出名单 → 不调用 LLM、跳过、诊断、不发 completed）；补测试（H2）。
3. **改空列表交互**：阻止开启或确认；清空列表确认；开关失败不留半开（H3）。
4. **加状态面**：`review.view` 最小白名单/最近跳过 + 复核页状态；诊断白话映射（H4）。
5. **改 `reviewMode` 策略**：推荐「inject 时阻止开启 + 提示」；若保留自动改/锁定，按 H5 修草稿/恢复默认/折叠/保存中。
6. **写死目录/草稿/保存语义**：U1、U2、U3。
7. **补发布账与证据**：M1（verify-parity 冻结登记 + DCR/基线）、M2（8 语）、M3（同版发布、三层证据、G0-2 硬门槛、G0-6、registry fresh 验收、真实模型/桌面不夸大）。
8. **收窄 MVP**：M4 的「可砍」项列入不做清单。

---

**Verdict：adopt with changes。** 核心安全语义与实现落点经源码核对基本成立，不需要推翻重来；但按现状交付会出现「入口让人误以为只管复核」「空列表一开全锁且无提示」「旧队列弱模型借强请求身份写入」「复核页说已开启而实际静默跳过」「G06 冻结登记未更新」五类问题。H1–H3 修完、M1–M3 与 U1–U3 写进 v2 后，可进入 Phase 0。
