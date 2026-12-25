# R5 — 架构 / 代码经济性 / 替代方案 / 账（独立评审，round 2）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v2.md`，sha256 `749b8ae6e8a7a8c887398a669661edc43836f52c493283b697b4c857e9ab0965`（实测一致）。
- 核对源码：`dsh-evolution-1.0` HEAD `0f1257a09`；平台 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 评审方式：只读源码/实测门禁；未改仓库其他文件、未写实现、未起宿主/浏览器/安装。
- 透镜：分层与依赖方向、预算/账、门禁与替代方案、UI 信息架构、阶段切片。凡标「实锤」的均已在本轮亲自读源码或实测；标「需验证」的列为 Phase 0 / 主会话回查项。

## 结论

**Verdict：adopt with changes（方向成立，但 H-1/H-2/H-3/H-4 必须先落成纸面修订，再进实现）。**

预判成立的部分：以 `assistant/message.message.source` 替代 `request/header` 做轮次路由、`tools/pre-execute` 做单点写门、`ReviewService.run` 绑 ALS 让 aux 写走 pinned、`PROTECTED + reason` 复用、只读放行、无新 row/服务/路由/error code、UI 用内联面板而非 modal、C2/G06 不静默改——这些在本轮源码核对中均成立（见「仍成立」）。需要改的是四处「按稿会落不下去」的地方：platform 与 domain 的决策边界没闭合、写门挂在可能不激活的 review 行上、「跨字段守卫/折叠保护」在组件图里没有落点、rows 预算低估；另有一处门禁哲学问题：把 1.0 新参数塞进 C2 冻结闭集不是最优，应单独 bucket 或干脆不进 `PARAM_CATALOG`。

## 0. 本轮实测（可复现）

- `verify-budget --json`（直接跑）在本 checkout：`scanner=unavailable`，`fn.ge80=null`，因为 `D:\dsh\dsh-evolution-1.0\node_modules\typescript` 的 junction 目标 `D:\dsh\_lab\evolution-1.0\build-env2\...` 不存在。加 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 后 `scanner=typescript-ast`，结果与设计 §2/§6.2 数字一致：
  - rows 1492/1500；platform 3891/4000；shared 2659/2712；domain 18928/30000；client 8192/10000；total 44288/50000；files 275/380；maxFile 598/600（`vault/vault.ts`）；tests.maxSpec 922/1000（`platform/skill-provider.test.ts`）；tests.specs 136/450；scripts 29/30（7404/8000）；generated 26/30。
  - 函数：total 4002，`ge80` 29/30，`ge100` 2（`rows/review.ts apply` 160、`rows/runtime.ts apply` 108），`over100` 0，`applyRowMax=160`；`createReviewPorts` 98/100；`SettingsPage` 80；`ReviewPage` 85；`buildRunChecks` 90；`MaintenancePage` 98、`MergePage` 97、`CuratorPage` 90、`MemoryPage` 80；`SettingsCard` 不在 ≥80 名单。
  - 注意：这是当前仓库 `node_modules` 残缺导致的「默认不可判定」；实现/CI 要么修 junction，要么显式传 `--typescript`，否则 G01 的函数预算无法决定。
- `verify-parity --json`：requirements 360（implemented 259、equivalent 6、deleted 95、pending 0、violations 0）；`C2.params` 88 implemented + 11 deleted = 99；`C2.cards` 1 implemented。
- 测试现状：`settings-save.test.ts:10-15` 44 字段 / 27 number / 10 switch / 7 select / 非 live 4；`i18n.test.ts:68-69` 44；`config-schema.test.ts:156-190` 44（且 `:160` 要求 `volatilePaths(schema)` **顺序**等于 card keys）；`commands.test.ts:208,231` 99；`routes.test.ts:188` 99。
- 文档现状：`docs/configuration.md:71-80` 明写「99 个参数目录」「共 99 行、7 个分组」「tier E3 44/E2 39/E1 14/E4 2；applies live 44/none 53/restart 2」；`docs/commands.md:32,106,204` 99。

## 高严重度（实锤；修完再实现）

### H-1 `platform/model-policy.ts` 的「不 import domain」与 §3.3 handler 自相矛盾（R01 会红或被迫双写）

- 设计：§3.3 第 1 步在 platform handler 里 `readWhitelistConfig(config)`（v2:123），第 3 步硬编码只读 action 集合（v2:125），第 4 步调用 domain 纯 `resolveCallRoute`（v2:126-129、138-140），第 5 步调用 `decide(cfg, ...)`（v2:130-133）；§6.1 明写 platform「不 import domain」（v2:277），deps 仅 `{config, get, diagnostics, decide, currentReviewModel}`（v2:121）。
- 源码：`verify-structure.mjs:78-80` 的 R01 矩阵：domain 只能 import `domain/shared/kernel/diagnosis`；platform 只能 import `platform/shared/kernel`。`readWhitelistConfig`/`classifySkillAction`/`resolveCallRoute` 若都在 domain（v2:270-271），platform 调不到；除非在 platform 复制规则（与「策略只写一份」冲突）。
- 最小修正（推荐）：把「读原始 config → 归一化 → 分类 action → 解析 route → 出决策」收敛成**一个** domain 入口，例如 `evaluateToolCall({modeRaw, listRaw, tool, args, pinned, lastUsed, requestHeader}) → {kind:'off'|'allow'|'deny', reason, detail}`；rows 把这个函数作为 `decide` 传进 platform。platform 只做：读 `exec.name`、把 `exec.arguments` 原样交回、读投影 `lastUsed`/`requestHeader`、调用 `currentReviewModel()`（ALS 回调）、组装 `{kind:'deny', reason, info:{name:'EvolutionError', code:'PROTECTED', reason:'model-whitelist'}}` 与诊断。这样既守住 R01，也避免 platform 出现 `inspect|list|review` 第二份清单。若坚持拆 5 个 domain helper，则 deps 必须显式新增 `readConfig`/`classifySkillAction`/`resolveCallRoute`，不推荐。
- 佐证：`rows/review.ts:29` 已从 `platform/tool-events.ts` 拿平台 helper；rows→platform 合法（`verify-structure.mjs:80`），反过来不合法。

### H-2 写门挂在 `rows/review.ts`，review 行不激活时写门静默消失，与 I5「fail-closed」矛盾

- 设计：写门由 `rows/review.ts` apply 调 `attachModelPolicyGate`（v2:120、280）；同时又承认「review 行未挂载/配置不可读时功能静默关闭」「配置 schema 加载失败按平台既有行为，行可能不激活」（v2:58、372）。
- 源码：`shared/capabilities.ts:9-16` 中 `memory`/`skill-authoring` 与 `review` 是**独立 row**（`memory` all+host、`skill-authoring` all）；生成的 `packages/evolution-all/cordis.patch.yml` 是逐 row 的 `insert` 项；`platform/config-schema.ts` 由各 row 自己 `export { reviewConfig as Config }`（`rows/review.ts:33`）。即：review 行因 `review.modelWhitelist` 非法/其它 schema 失败而不激活时，`memory` / `skill_manage` 工具仍由别的 row 挂载，而 `tools/pre-execute` 监听未注册 → 模式 on 时写门 **fail-open**。
- 用户硬约束是「弱模型不应修改 skill/记忆」，I5 也写「配置异常 → 写调用拒绝」（v2:47、179）。`review` 行缺席时「随模块静默关闭」（v2:14、58）只适用于自动复核，不适用于写门。
- 最小修正：把 `attachModelPolicyGate` 的注册移到 **`rows/runtime.ts`**（`shared/capabilities.ts:9`：runtime 在 all+host 都是第一行；`rows/runtime.ts:43` 已有 `host.config`/`diagnostics`/`ctx.get`，`runtime.apply` 108 行，加 4-8 行远低于 200）。runtime 可直接 import domain 的 `currentReviewModel`/`evaluateToolCall`（rows 允许），也可复用 review 行里的纯逻辑；review 行只留自动复核/aux/view。这样门禁不依赖 review 行激活，也不新增 row/服务。预算上 runtime 多 4-8 行、review 少 attach 2-3 行，rows 总量基本持平（仍需 H-4 的迁出）。
- 需验证：rc5 对 row config schema 失败的粒度（只该 row 不激活，还是整包回滚）。若整包回滚则 H-2 不至于 fail-open（工具也没了），但设计不能同时假设「仅 review 行可能不激活」又声称 fail-closed；G0 必须实证并在设计里写死。推荐仍迁 runtime：成本极小、消除前提依赖。

### H-3 跨字段守卫（空列表阻止开启、inject 阻断、reviewMode→inject 阻断）与折叠保护在组件图里没有落点

- 设计：只新增 `ModelWhitelistField` + controller 处理 `modelList`（v2:219、285）；`modelWhitelistMode` 仍是 `control:'switch'`（v2:219），`reviewMode` 仍是通用 select；§3.4/§5.3 要求开关 on 前读已保存名单与生效 reviewMode、失败不提交并 alert/展开面板（v2:148-150、157、244）。折叠保护要求「有未保存草稿时阻止收起」（v2:229）。
- 源码：`SettingsCard.tsx:23-25` 在 Card 内 `useConfigForm(card.row)`，`:52-66` 对所有 `card.fields` 统一渲染 `SettingsField`，`:60` 的 `onSave` 直接透传；`SettingsField.tsx:52` switch 的 `onChange` 直接 `props.onSave(next)`；`SettingsPage.tsx:71` `onSave → saveFieldAction(opsCtx, card.row, field, value)`，`:48-52` 的 `toggleCard` 直接改 `openCards`，折叠按钮在 `SettingsCard.tsx:37` 调 `props.onToggle`，而 controller 若在 body 内会随折叠卸载。于是：
  1. 开关切 on 会**先提交** `set modelWhitelistMode=true`，无法在提交前检查名单/reviewMode；`saveFieldAction` 没有跨字段入口。
  2. `reviewMode` 改 inject 走通用 `saveFieldAction`，不知道白名单是否开启。
  3. 草稿 dirty 只在 panel controller 内部，折叠按钮在 Card/Page 层无从得知；要阻止收起必须把 dirty 上提或把 controller 挂在 Card 级。
- 最小修正（推荐）：把白名单做成**一个卡级子节组件** `ModelWhitelistSection`（同时渲染开关 + 模型列表 + 状态句），由 Card 级 controller/hook 持有 `draft/readback/saved mode/list/reviewMode/dirty`；`PARAM_CARDS` 仍保留两个字段用于元数据/计数/`volatilePaths` 顺序，但 `SettingsCard` 识别这两个字段后**只渲染一次** Section（跳过第二个字段的通用渲染）。`reviewMode` 的 `onSave` 在 Card 层先过守卫（`next==='inject'` 且白名单 on → 不调 `saveFieldAction`，alert）。dirty 由 Section 通过回调上抛给 Card，Card 在 `onToggle` 前拦截。平台先例正是把 `enabled` + `allowedModels` 作为一个 staged card 管：`rc5/packages/client/ui-settings-subagent/src/client/subagent-model-selection-card-controller.ts`（420 行，`enabled`/`allowedModels`/`defaultModel` 同状态）、`SubagentModelSelectionFields.tsx:68-112` 一次渲染 enabled + 勾选列表。稿子只抄了列表，没抄「开关与列表同状态机」这一半。
- 备选（不推荐）：保留通用开关，在 `SettingsPage`/`SettingsCard` 对 `modelWhitelistMode` 与 `reviewMode` 做 key 拦截并把 dirty 上提；入口分散、两个保存路径，后续容易漏。若坚持通用开关，至少必须把「开关 on 前预检」放进一个不提交的包装回调，而不是 `SettingsField.onSave`。

### H-4 rows 预算估计偏低；按稿大概率 1499~1512，且 `apply` 逼近 200

- 设计：迁出 `messageTextChars`+`emptyTurn` 19 行（`rows/review.ts:54-73`），新增估 +16~23（v2:300：route 记录 6-9、deliver 门控 4-6、import 1-2、attach/回调 2-3、auxQueue 0-1）→ 1489~1496。
- 但清单漏计（均在 `rows/review.ts`，都是 rows bucket）：
  - `view: () => review.view()`（`:119`）要包 `whitelist: {mode,count,reviewMode,lastSkip}` 并提供 `lastSkip` 状态：约 6-10 行（含 type/默认值/更新）。
  - 诊断写入：skip 与 tool-deny 两处 `host.diagnostics.record` + detail 截断（`:89`、`:223` 已有写法），约 3-5 行；若诊断后还要更新 `lastSkip`，再 +2。
  - listener：`normalizeSessionFeedEvent` 要提到 `sessionAudited` 早退（`:175`）之前；turn-start 重置 route、assistant-message 在 early-return 前累加、turn-end 在 early-return 前取/删 route（否则未 audited 会话 route 记录泄漏），约 8-12 行（现有 `:179-184`、`:198-203`、`:215-225` 要重排）。
  - attach 调用 + deps 对象（config/get/diagnostics/decide/currentReviewModel + 可选 onDeny）：约 4-6 行。
  - 合计新增 ≈ 27-38；1492-19+27~38 = **1500~1511**；中位约 1505，超 1500。
- `apply`：现 160/200（实测），上述逻辑几乎全在 `apply` 内，+25~33 → 185~193，仍在 200 内，但只剩 7-15 行余量；`fn.ge80` 不新增槽（它已在名单）。`rows/runtime.ts` 若承接 H-2 再加 4-8 行（apply 108→112-116、文件 150→154-158），rows bucket 更紧；必须同时迁出更多行或把逻辑放进 domain。
- 最小修正：
  1. 把「turn 路由记录归约 + 交付判定 + skip/deny detail 格式化 + view 状态组装」做成 domain 纯 helper（例如 `domain/model-whitelist/turn.ts`：`applyTurnRouteEvent(state, ev)`、`evaluateDelivery(cfg, {started,routes,last,reviewMode,reviewEnabled})`、`whitelistView(cfg, reviewMode, lastSkip)`；以及 `domain/review/turn-accumulator.ts` 放 `messageTextChars`/`emptyTurn`/`recordOf`）。rows 只做：建 store、转发事件、调用 helper、attach、`auxQueue.push` 多一参、`view` 一行 spread。目标 rows 新增 ≤10-12 行，落在 1490±4。
  2. `recordOf`（`:50-52`）若一并迁走可再省 3 行（`turn-accumulator.ts` 本来就要做 record 适配）。
  3. 实现前用 AST 实跑（见 §0 命令），不接受估算；若仍紧，再评估迁 `runDeep`（`:102-115`，14 行）到 jobs/domain helper。
  4. 新 UI 组件/controller **全部** 函数 <80：平台同型 `SubagentModelSelectionFields.tsx`（199 行/单组件）、`subagent-model-selection-card-controller.ts`（420 行）不能照搬函数粒度；`SettingsCard` 现在 <80，加 Section 分支+折叠保护若 ≥80 就吃掉最后一个 `ge80` 槽（29→30）。`createReviewPorts` 反而低风险：`review-aux.ts:45-51` 改成 `selection ?? agent.model.current()` 可 0~1 行净增（98/100 保持），不必抽 helper；`ReviewPage` 85 与 `buildRunChecks` 90 见 M-5。

## 中严重度

### M-1 「C2_PARAMS +2 → 101」不是最优：改写冻结的 C2 闭集，且漏了顺序/注释/分布项

- 源码事实：
  - `verify-parity.mjs:15` 定义 C2 = 「§4 99 registry params（legacy id + tier）→ PARAM_CATALOG」；`:536-540` 明写「PARAM_CATALOG 每行都必须在 C2 99 registry」「长度必须 99」「tier split 必须 E1 14/E2 39/E3 44/E4 2」；`:626-640` 用 C2 E3 ids 查 8 语 copy；`:659-661` 硬编码 `PARAM_CARDS` 的 `f(` 计数 = 44；`:169` 用 C2_PARAMS 生成 requirement ids；`:152-153` 的 360/sha 是整张 registry 的冻结指纹。
  - `shared/contract.ts:147-149`：`ParamCatalogEntry` 注释是「One C2 registry row」「The 99 PARAM_EXPOSURE rows mapped to 1.0」。
  - 设计 §6.3（v2:309）打算 `C2_PARAMS +2 → 101`、tier E3 44→46、`e3Count` 44→46、360→362、sha、G06 259→261、commands/routes 101。这能让门禁变绿，但把 **C2 旧 99 的事实**改写成 101：`C2.params` 组会报 90 implemented（原 88），tier split 不再是 C2 的 14/39/44/2，`docs/configuration.md:71-80` 的「C2 99」语义与 `PARAM_CATALOG` 注释都要跟着说谎。用户偏好「旧不变量执行化、不要补丁/双轨」，这不是最佳做法。
- 最小修正（推荐，二选一）：
  - **B2（要 `/evolution params` 展示新字段）**：`PARAM_CATALOG` 仍为 101 行（99 C2 + 2 V1），但 verify-parity 增设独立桶 `V1_PARAMS = 'review.modelWhitelistMode:E3,review.modelWhitelist:E3'`（与 `C2_PARAMS` 并列）：
    - `C2_PARAMS` / C2 tier split / C2 `e3Count===44` / `C2.params` 组保持不动；
    - 校验 `paramCatalog.length === 99 + 2`；C2 ids 必须在、V1 ids 必须在、无其它 extra；C2 tier split 仍按 C2 子集算；V1 断言 E3=2；
    - E3 copy ids = C2 E3 44 ∪ V1 E3 2（`:623-640` 的 `e3Ids` 改成并集）；`PARAM_CARDS` 计数改为「C2 `f(` 44 + V1 2」，新字段用独立 helper（如 `v1(...)`）或显式排除，避免触发 `:659` 的 44 检查；`C2.cards` 仍报 44 C2 + 7 卡；
    - registry identity 新增 `V1.params.*` 2 个 id（这是**新增**不是改写），`EXPECTED_REQUIREMENTS` 360→362、`EXPECTED_IDS_SHA256` 重算（必须与新增 id 同一次改，不能只改 C2_PARAMS）、G06 implemented 259→261；`C2.locale.e3` 仍报 44 C2（V1 copy 由 i18n 46 检查或新增 `V1.locale.e3`）。
  - **B1（最大经济性，若 `/evolution params` 可仍只作 C2 99 视图）**：`PARAM_CATALOG`/`C2_PARAMS`/360/44/99 全部不动；`params.ts` 用 `f(..., { applies: 'live' })` 显式给两新字段 live（`params.ts:57` 的 `extra` 会覆盖 lookup），新字段用 `v1(...)` 以免 C2.cards 的 `f(` 计数变 46；`/evolution params` 仍 99（文档写明它只映射 C2 旧参数，新 1.0 设置在 `docs/configuration.md` E3 节另列）。这样 commands/routes/docs commands 的 99→101 全部不用改，C2/G06 一行不动。代价是 `/evolution params` 看不到 2 个新字段。
  - 不推荐照稿的「C2_PARAMS +2」。若主会话认为必须改 C2，至少改名为「C2 99 + V1 2」并在 `docs/configuration.md` 与 `verify-parity` 头部同时说明，不能只改数字。
- 稿子漏项（无论 B1/B2）：
  - `config-schema.test.ts:160` 要求 `volatilePaths(schema)` 顺序 == `PARAM_CARDS` 该卡 keys。两个新字段必须**追加在 `reviewConfig` 末尾**，与 review 卡 10 个字段顺序一致；若为了逻辑把 `modelWhitelistMode` 插到 `reviewMode` 后就红。`E3_DEFAULTS.review` 补 `modelWhitelistMode:false`、`modelWhitelist:[]`（`:194-200` 会逐字段核 schema default）。
  - `docs/configuration.md:75` 的 applies 分布：新增两个 live → live 44→46、none 53 不变、restart 2；分组 `review 9→11`；tier 分布若 B2 为 E3 46、B1 仍 44 C2 + 2 V1（文档分开写）。
  - `shared/contract.ts:103` `ReviewViewPayload` 加可选 `whitelist`，shared 余 53 行足够（实际 +2~4 行）；但 `PARAM_CATALOG` 两行会改 `routes.ts:163-166` 的 groups 顺序（新行 group=review 已存在，无新组）。`/evolution params` 文本末行由 `rows.length` 生成；commands/routes 断言按 B1/B2 分别改。
  - `docs/commands.md:32,106,204` 仅在 B2 改 101；`docs/configuration.md:33-34,71-80` 两案都改（E3 字段 44→46，说明 2 个 1.0 新字段）；`docs/features.md`/`tools.md`/`errors.md` 按稿。

### M-2 aux 执行前 live 复检的 config 来源没接

- `deliverAuxReview` 现入参只有 `{review, plan, sessionId, turn, messages, get, diagnostics, createPorts, signal}`（`domain/review/aux-delivery.ts:13-23`）；config 在 `ReviewService` 私有 `#host.config`，`review.settings()` 只返回 review 设置（`service.ts:223-226`）。设计 §3.2 说「在 agents.get/createPorts 前读取 live whitelist config」（v2:111-112），§6.1 只说 aux-delivery「接收 model」（v2:274），rows 侧 `createAuxQueue` deps 也没加 reader（`rows/review.ts:130`、`aux-queue.ts:13-20`）。
- 最小修正：`createAuxQueue` deps 加 `readWhitelist: () => WhitelistConfig`（rows 传 `() => readWhitelistConfig(host.config)`），`PendingAux`/`deliverAuxReview` input 透传；`aux-delivery` 在 `agents.get` 前调用。`model` 同理经 `PendingAux.model` 透传（v2:114）。不新增服务、不 import 平台。

### M-3 弱轮跳过 `turnEnd` 对既有 notice window / aborted 轮的边界要写死

- `turnEnd` 的既有语义：`reviewEnabled=false` 直接早退（`service.ts:339-341`，不动 debt/notice）；aborted 轮仍会推进/合并 debt（`:390-393`）；`settlesHere` 会结算并清空既有 inject notice（`:346-352`）。设计规定白名单 skip「不调用 `review.turnEnd`」（v2:109-110），且「诊断只对 completed 白名单 skip 记录」（v2:110）。
- 后果：若弱轮正好是既有 inject notice 的 claiming turn，`settlesHere` 不会发生，notice window 保持 outstanding，直到下一次「白名单允许的强轮」才结算（可能顺延一整个弱轮）；弱轮是 aborted 时也不会走 aborted debt 合并。这与「不改 debt/completion/notice」一致，但 §3.7 矩阵没写，容易被验收当成 bug。
- 最小修正：在 §3.7 增加两行：「弱轮不结算既有 inject notice window（留待下一次允许的强轮/关闭白名单后的原逻辑）」；「弱轮 aborted 同样不调 turnEnd（不合并 aborted debt）」。测试补：先有 pending notice/notice window，再弱轮结束→强轮结束，校验 notice 结算发生在强轮；on→off 后弱轮恢复原逻辑。不要为此改 `turnEnd` 或双路径。

### M-4 信任边界/文案过宽：pre-execute 只拦 `memory` 与 `skill_manage`，不是文件/OS 沙箱

- 设计 §1.3 用户可见句「不在名单里的模型不能直接改技能或记忆」（v2:54），§5.1 文案「其他模型不能直接改技能或记忆」（v2:212、220），§3.7「写入失败不落盘」（v2:46）都容易被读成全称。实际门禁只覆盖工具名 `memory`/`skill_manage`（v2:124-125；`rows/memory.ts:196`、`rows/skill-authoring.ts:61`）；模型若同会话拥有 shell/文件写入类工具（rc5 有 `packages/shell/bash-local`、`tool-bash` 等，部署决定），可直接改技能目录/记忆文件或 DB；`run_code`/PTC 里调用 `memory`/`skill_manage` 会被拦（nested pre-execute），但 `run_code` 直接读写 FS 不在本门禁范围。
- 这是插件层工具门禁的固有边界（不改平台源码/不新增平台 API 的约束下无法做成 FS 沙箱），不是实现 bug；但文案与 docs 必须收窄为「不能**通过进化插件的写入工具**改技能或记忆；不改变 DSH 对 shell/文件工具的权限」，并在 `docs/tools.md`/`docs/features.md` 写边界。另：`skill_manage` 的 `feedback` 被归写（`SKILL_ACTIONS` 14 项，3 只读 + 11 写，`domain/skills/skill-write-service.ts:51`；v2:125、138），弱模型不能提交 feedback——用户只确认了只读/搜索 + usage/read-evidence，文档要明确「反馈也拒绝」，避免验收口径争议。
- 需验证：真实会话默认工具面是否含 FS 写工具（取决于 preset）；但无论有无，文案都应限定范围。

### M-5 `ReviewPage`（85 行）与 `buildRunChecks`（90 行）已近 `fn.max=100`

- 实测：`Review.tsx:14` `ReviewPage` 85 行；`diagnostics.ts:37` `buildRunChecks` 90 行；`fn.ge80` 只剩 1 槽，函数硬上限 100。设计要加 4 种 whitelist 状态句 + `lastSkip` 白话（v2:201-203）与诊断白话映射（v2:203），若直接写进这两个函数，很容易 >100 触发 `fn.max` 违规（且会占/超 ge80 槽）。
- 最小修正：`client/models/review-whitelist.ts` 新增 <80 纯函数 `whitelistStatusText(model, t)` + `<ReviewWhitelistNote>` 小组件，`ReviewPage` 只插一个组件（+1~2 行）；诊断白话用 `buildDoctor` 里 `records` 的组装点（`diagnostics.ts:179`，该函数不在 ge80 名单）或独立 `plainDiagnostic(detail)` 小函数，不扩 `buildRunChecks`。`SettingsCard` 改分支前也先实测函数长度（当前 <80）。

### M-6 阶段 0 的 G0-8 可从源码先回答一半；缺「行不激活/写法落点」探针

- `jobs/specs.ts:65-78`（review.deep）与 `:96-109`（curator.nominate）prompt 明写「do not request or perform writes」「never modify skills directly」；`merge.author`（`:80-95`）输出仅是候选，运行时负责 staging；`/evolution learn` 是注入提示（`platform/commands.ts:479-485`），不是 job。故 `--deep`/`curator.nominate` 不直接写 skill/记忆，G0-8 只剩「子代理/ job 的工具白名单里是否有 `skill_manage`/`memory`、job 子会话是否真的只读」需验证（rc5 的 `job-child-read-only` 本轮未确认）；不构成「绕道」担责的大部分已有源码证据。
- 缺的探针：G0-9「review 行 config schema 失败时哪些 row 仍激活」（H-2）、G0-10「预算 AST 与 `volatilePaths` 顺序/数组 schema 实跑」（H-4/M-1）、G0-11「`tools/pre-execute` root 监听与 `exec.agent` 在 aux 的实测」（`review-aux.ts:115-119` 给 `tools.execute` 传了 `agent`；但 `exec.agent?.session` 在 aux/PTC 是否都在需 G0-3/4）。

## 低严重度

- **L-1 基线 commit 写错**：设计头部写仓库 HEAD `1f906523c`（v2:4），实测 `git rev-parse --short HEAD` = `0f1257a09`。改设计基线或注明「设计基于 1f906523c，当前 0f1257a09」；rc5 `42235f12` 一致。
- **L-2 `lastSkip` 语义混合**：v2:201 定义「最近一次白名单跳过/拒绝」，既可能是自动复核 skip，也可能是 tool-deny；复核页「最近一次跳过：…」（v2:202）若展示的是工具拒绝，会误导。建议结构加 `kind: 'turn-skip'|'tool-deny'` 或文案分开「最近一次未触发复核 / 最近一次写入被拒」。也可以直接砍掉 `lastSkip`（见「可后置」），只留诊断记录，省 rows/shared/client/ReviewPage 改动。
- **L-3 诊断 detail 原样展示回退**：`Diagnostics.tsx:121` 直接渲染 `r.detail ?? '—'`；`AREA_PLAIN`（`diagnostics.ts:174`）没有 `review`/`model-whitelist`。加映射时未知 detail 必须回退原文，`r.code` 仍原样展示；`host.diagnostics.record('review',...)` 的 area 已存在。`AREA_PLAIN` 加 `review:'复核'`、`'model-whitelist':'白名单'` 即可。
- **L-4 `review.view` 兼容性**：`ReviewViewPayload`（`shared/contract.ts:103`）加可选 `whitelist` 是加法；`client/models/review.ts:22` `normalizeReview` 按已知字段取，旧客户端忽略未知字段；`routes.ts` 的 `review.view` 返回 `evolutionReview.view()`，旧测试 `rows.test.ts:105-111` 用 `Record<string, unknown>`，不会破。保持 `whitelist?` 可选、`reviewMode` 用有效值 `'aux'|'inject'`、`lastSkip` 不带用户内容即可。
- **L-5 函数/文件预算备注**：`platform/model-policy.ts` 若按 H-1 单入口实现可压到 ~45-60 行（余量 109 → 仍余 ~50）；若按稿 ~60-85 也在预算内；但 `platform` 行数满 3891，新增文件后 `maxFile` 不紧张（598 是 vault，不改）。`client` 余 1808：控制器 250-350 + 组件 150-200 + catalog port 60-90 + params/card/page/review/diag/css 100-150 + copy 5-10 行 ≈ 600-800，可行但没给「全部函数 <80」的拆法；建议在 Phase 0 用平台同型先例拆出函数清单再落码。

## 仍成立 / 做得好

1. **轮次模型来源换成 `assistant/message.message.source` 是对的**：`agent.ts:548-565` 在模型响应结算后、工具批次前落 `assistant/message`，`source:{provider,model,...}`；`request/header` 仅在 initial/resume/change/series 追加（`agent.ts:657-673`），稳态同模型多轮确实没有。现有 `rows/review.ts:198-203` 已处理 `assistant-message` 且 `normalizeSessionFeedEvent` 已映射（`platform/tool-events.ts:407-421`），用 normalized kind 不触碰 raw 字面量，符合 G05 的「单 raw owner」设计。
2. **`tools/pre-execute` 单点优于 per-tool execute/domain 写层**：`pipeline.ts:312-340` 在 ask/approval/guards/body 之前跑 waterfall；deny 形状 `contracts.ts:481-485`，模型可见 `Error: <reason>`（`:335`），info 可进 error；平台自身插件也用 root `ctx.on('tools/pre-execute')`（rc5 `experimental/auto-review/src/index.ts:745`），`exec.agent?.session` 是公开用法（`deliverables/workspace-changes/src/index.ts:184`）。per-tool 要改 `rows/memory.ts`（288 行）与 `rows/skill-authoring.ts`（313 行）两处、各包 execute；domain 写层要把 model actor 穿进 MemoryService/SkillWriteService 并区分非模型写者（curator/merge/用户/迁移），范围大且易误伤；pre-execute 明显更省更对。唯一代价是只管工具层（见 M-4），设计应明说。
3. **ALS 先例与放置成立**：`domain/skills/edit-round.ts:10-21` 用 `node:async_hooks`；`service.ts:565-568` 在 `runWithEditRound` 包 `#executeAux`；R03 的 `DOMAIN_NODE_DENY` 不含 `node:async_hooks`（`verify-structure.mjs:112-115`）。在 `ReviewService.run` 包 `runWithReviewModel` 能覆盖 `#executeAux → ports.tools.execute → platformTools.execute → pipeline` 的调用栈，aux 的 pinned 优先于投影 lastUsed；直接/PTC 无 ALS 走投影。方向正确。
4. **`ReviewService.run` 依赖方向**：domain 不 import platform；ALS 在 domain；platform 只通过 rows 传的 deps 取 `currentReviewModel` 回调，不 import domain（H-1 修完即闭合）。rows 同时 import domain+platform 合法（`verify-structure.mjs:80`）。
5. **`modelSelection.lastUsed` 只做工具调用路由、不做轮次集合**：`agent/src/model-selection.ts:73-91` 确认 lastUsed=最近 request/header config、pending 另有其值；公开读 `getProjections`（`session-projection/src/index.ts:561-579`）。混合轮次必须靠 assistant 路由集合，方向对；用 lastUsed 判断「本次工具调用所属模型」也比 `current()`（`pending ?? lastUsed ?? options`，`:106-121`）准确。
6. **`createReviewPorts` 改造成本低**：`review-aux.ts:45-51` 取 provider/model，`:66` 用其构造 assistant 前缀、`:79-86` 用其 stream；换成 `selection ?? agent.model.current()` 净增 0~1 行，98/100 能保持；不需要为此抽 helper/fn。`aux-delivery.ts:35` 的 aux 允许集不含 `run_code`，PTC-aux 声明克制。
7. **用户确认项与 IA**：review 卡末尾子节、不新增第 8 卡、内联面板（`SettingsCard` 折叠即卸载，modal 还要处理平台 token/focus，内联更稳）、无搜索/全选/清空、列表只在勾选+保存时改、目录失败绝不清空、草稿规则 1-7、空列表阻止开启、不自动改 reviewMode、`PROTECTED+reason`、只读放行且 usage/read-evidence 仍记（`platform/tool-evidence.ts`）、`review.view` 可选扩展、旧 DTO 兼容——这些都符合已确认约束，比另开第 8 卡/host 路由更省。`PARAM_CARDS` 提供元数据 + 独立 controller 的动机（`SettingsField` 草稿是 `Record<string,string>`、`SettingsPage.tsx:20-22`，开关靠 `string|boolean`）成立；问题仅在没把开关/reviewMode 守卫纳入同一状态机（H-3）。
8. **门禁不被静默改**：设计主动把 G06/parity 列为显式基线决定（v2:307-309），没有偷改 LIMITS；方向对，但「怎么改」按 M-1 修正。

## 替代方案与推荐

| 方案 | 机制 | 判断 |
|---|---|---|
| A. 只门控 auto review | 只在 turnEnd 拦截 | 否；用户明确要 all（写门） |
| B. v1 tracker + per-execute + request/header | 见 v1 | 否；轮次错、重复服务、预算不闭合 |
| **C′（采用并修正）** | assistant 路由 + pinned aux + domain ALS + **runtime 行**挂 pre-execute（H-2）+ **单一 domain decide**（H-1）+ **卡级 Section**（H-3）+ 迁 helpers 进 domain（H-4）+ C2 冻结、V1 独立桶（M-1） | **推荐** |
| D. domain 写层门禁 | 在 MemoryService/SkillWriteService 按 actor 拒 | 否（二期加固可选）：需传模型上下文、非模型写者/merge/curator/未来 model 路径易误伤，改动面大 |
| E. 按模型隐藏工具/registry wrapper | 隐藏或包 execute | 否：隐藏会丢只读；wrapper 时序/覆盖不如 pre-execute |
| F. 只用 current() | 最简 | 否：pending 是下一步选择，会漏/误拒 |
| G. 只用 request/header 投影做轮次集合 | 最简 | 否：稳态无 header，且丢混合轮次；只可做工具调用路由 |
| H. 自动改 reviewMode=aux 并禁用 | 省一步 | 否：跨字段副作用、禁用后草稿/回滚难；用户确认阻止+提示+一键改 |
| I. 空列表允许开启（panic deny-all） | 配置先行 | 否：静默全拒；用户确认空列表阻止开启；运行时空/非法仍 fail-closed |
| J. 新 row/卡/路由 | 更重 | 否；白名单放 review 卡，门禁放 runtime 行已够 |
| K. 把写门放 runtime 且删掉 review 行的 attach 依赖 | 同 C′ 的 H-2 | 推荐：runtime 在 all+host 恒在，`rows/runtime.ts:43` 已有全部 deps |

推荐一句话：**C′ = 稿子的 C + H-1/H-2/H-3/H-4 + M-1（C2 不动，V1 单独桶）**。

## 阶段 / 切片建议

1. **Phase 0 增补（先做，只读/最小原型）**：G0-1..G0-8 保留；新增 G0-9 row config 失败粒度 + runtime 行挂载可行性；G0-10 用 rc5 typescript 实跑 AST 预算（当前默认不可判定）+ 对象数组 volatileForm/顺序；G0-11 root pre-execute + aux `exec.agent.session` + ALS 穿透的最小仿真；G0-12（可选）查看真实会话工具面，给 M-4 文案定界。G0-8 可缩：jobs 三件套虽 read-only（`specs.ts:65-109`），仍需确认子代理工具面。
2. **Slice 1（host/domain/platform，无 UI）**：domain policy/context/turn helper；`platform/model-policy.ts` 单入口；**`rows/runtime.ts` 挂门**；`rows/review.ts` 路由/门控/aux pinned/view；domain aux 队列/交付；诊断；单测/G01/G05/G06。此时先不发布、不加 UI 字段。注意：若 config schema 先加两字段，`config-schema`/`settings-save` 计数测试会先红；可把 schema/params/i18n 全部放 Slice 2，Slice 1 的 `readWhitelistConfig(host.config)` 直接读未声明 key（需确认 `ConfigPort.get` 对未声明 key 的返回，现有 `resolve*Settings` 已读非 volatile 键，G0 可验）。
3. **Slice 2（UI/账）**：Section/controller/catalog port、review 卡子节、联动、`review.view.whitelist`、ReviewPage/Diagnostics 小函数、8 语、PARAM_CATALOG/V1 桶决定、commands/routes/docs/freeze 重基线、`settings-save`/`i18n`/`config-schema` 计数；全量 tests+G01–G08。
4. **Slice 3（发布级）**：同版发 host+tools+UI；rc5 fresh profile 真机（设置保存/重启、强/弱/混合轮次、弱模型直写被拒且无落盘、aux pinned、PTC 嵌套、无模型 fail-closed、诊断/复核状态、目录失败）；真实模型层与 mock 层证据分开；独立复核；不移动 v0.78.0。
5. **可后置/可砍**：`lastSkip`（改由诊断页展示）；复核页「最近一次跳过」文案；诊断白话映射若预算紧可先只做 `AREA_PLAIN` + 未知回退；`requestHeader()` 备选（若 G0-1 投影在 root/PTC/aux 均可用则删掉，少一条分支）；`modelWhitelistMode` 的 `apply-only` 恢复默认若与 Section 冲突可只保留「关闭并清空」确认路径。**不可砍**：写门、空列表阻止开启、inject 阻断、只读放行、真实模型/无模型验收。

## 未验证 / 建议主会话回查编号

1. **H-2 前提**：rc5 的 row config schema 校验失败时，是仅该 row 不激活、其他 row 继续，还是整包失败？查 rc5 Cordis config/row loader 与 `cordis.patch.yml` 逐项 insert；决定 H-2 是实锤 fail-open 还是前提不成立。
2. **root pre-execute 覆盖**：`tools/pre-execute` 的 scope 过滤（`core/tools/src/events.ts:14-18` 注释「agent-scoped listeners receive only that agent's calls」）下 root listener 是否收到所有 agent 的调用；`ToolsService.execute({agent})`（`review-aux.ts:115-119`）是否把 agent 放进 `exec.agent`；`exec.agent?.session` 在 aux/PTC 是否均在。查 `core/tools/src/index.ts` execute 入参、`pipeline.ts:305-315` 的 `scopeTarget`、dsh-scope。
3. **`sessionProjections` 从 row ctx 可读**：`safeGet(ctx)('sessionProjections')` 的 service 名、注册时机、`getProjections(session,['modelSelection'])` 返回 `values.modelSelection.lastUsed`；在 root ctx、PTC 父、子代理、aux 父 agent、重启、刚切模型未发下一请求、pending 切换时各是什么值；`exec.agent.session.requestHeader()?.config` 备选形状。
4. **`assistant/message.source` 真实形状**：`data.message.source` 是否恒为 `{kind:'model',provider,model}`；失败/重试/多 step/PTC/子代理；`started:false` 的轮中加载；listener 移到 audit 早退前是否影响现有事件语义（`rows/review.ts:175`、`:215-225`）。
5. **ALS 穿透**：`ReviewService.run` 的 `runWithReviewModel` 包住 `#executeAux` 后，`platformTools.execute` 的异步链是否保留 ALS；并发多会话/嵌套 async 是否串；`exec.agent.session` 在 aux 无 ALS 时的兜底。
6. **对象数组 configForms**：review 行 `z.array(z.object({provider,model})).volatile()` 的 snapshot/base/value、`mutate([{op:'set',path:['modelWhitelist'],value:routes}])`、revision、回读 `matchesHost`、重启保留、非法持久值是否阻断 review 行（与 1 同一实验）。
7. **remote.models opt-in**：家族 client 是否能 `ctx.get('remote.models')` / `inject(['remote','remote.models'])` 取 `catalog()`；`RemoteResult` 解包、groups/failures/default、刷新与 generation；失败时是否需 host 路由（稿子未设计细节，G0-5）。参考 rc5 `client/ui-model-selection/src/client/catalog.ts:57-69`、`index.ts:109`。
8. **job 子代理工具面**：`review.deep`/`curator.nominate`/`merge.author` 的子会话是否带 `skill_manage`/`memory`、是否 `job-child-read-only`；`/evolution learn` 注入后由弱模型写是否被 pre-execute 拒（`jobs/specs.ts:65-109`、`platform/commands.ts:479-485`、R5 本轮未确认 `job-child-read-only` 是否存在）。
9. **deny 的 durable/可见形态**：真实 host 中 pre-execute deny 是否产出 `Error: [PROTECTED] ...`、`tool/result.error.info={code:'PROTECTED',reason:'model-whitelist'}`、会话日志/DB/file 无变化、顺序早于 family confirm/approval/threat；`Diagnostics.tsx:121` 的 detail 展示。
10. **预算 AST 与函数**：当前 checkout `node_modules/typescript` junction 目标缺失，默认 `verify-budget --json` 返回 `scanner=unavailable`；用 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实测见 §0。实现后 `ReviewPage`（85）、`buildRunChecks`（90）、`createReviewPorts`（98）、`SettingsCard`（<80）、新 Section/controller 是否越线；`apply` 160→? 是否 ≤200。
11. **rc5 设置页基线（G0-7）**：0.78.0 在 rc5 上的设置页/configForms/8 语/模型目录未跑；本轮无法验证，保留。
12. **计数清单核对**：`settings-save.test.ts:10-15` → 46/7/27 number/11 switch/7 select/1 modelList/非 live 4；`i18n.test.ts:68-69` → 46；`config-schema.test.ts:156-190` → 46（`:160` 顺序）；`commands.test.ts:208,231` 与 `routes.test.ts:188` 按 B1/B2；`docs/configuration.md:33-34,71-80`、`docs/commands.md:32,106,204`；`verify-parity.mjs:152-153,169,514-540,626-640,659-661`。

## 预算账（本评审核对）

| 桶 | 实测/上限 | 余 | 评审判断 |
|---|---|---|---|
| rows | 1492/1500 | 8 | 迁出 19→余 27；按稿新增实为 27-38 → **1500~1511（爆/贴线）**；H-4 修后应 ≤1496；若 H-2 迁 runtime 再 +4-8，需从 review 迁出 `recordOf`/`runDeep` 兜底 |
| platform | 3891/4000 | 109 | 单入口 `model-policy` ~45-60 行，余 ~49；按稿 60-85 也够；`createReviewPorts` 98→98/99 |
| shared | 2659/2712 | 53 | `ReviewViewPayload.whitelist` + 2 catalog 行（B2）约 +4-7 行；B1 只 +2-4 行；够 |
| domain | 18928/30000 | 11072 | 新 120-160 行 + 从 rows 迁入 ~25-35 行；充足；注意 domain 内 DAG（model-whitelist 不 import review） |
| client | 8192/10000 | 1808 | 600-800 行估计可信下限；Section+controller 若照平台先例函数粒度（199/420 行）会越函数限制并逼近 1000；copy 按 target.ts 行式只需 ~10 行，翻译质量是工作量不是行数 |
| fn.ge80 | 29/30 | 1 | 新函数必须全部 <80；`SettingsCard` 若 ≥80 用掉最后一槽；`ReviewPage`/`buildRunChecks`/`createReviewPorts` 已在名单，改后不得 >100 |
| row apply | 160/200 | 40 | rows/review apply 加 25-33 → 185-193，贴线但可；runtime apply 108→112-116 |
| maxFile | 598/600 | 2 | 不改 vault；新文件 ≤600 容易 |
| tests.maxSpec | 922/1000 | 78 | 新 spec 拆文件（每行数测试不超 1000）；现有 `skill-provider.test.ts` 922 不动 |
| tests.specs | 136/450 | 314 | 足够；建议 domain policy、rows/review、platform pre-execute、client section 分 4+ 文件 |

## 只列「实锤」与「需验证」汇总

- 实锤：H-1、H-2（设计自相矛盾 + 独立 row 事实；平台失败粒度需验证）、H-3、H-4（预算估算漏项）、M-1（C2 闭集语义+顺序+分布漏项）、M-2、M-3、M-4（边界/措辞）、M-5、M-6（部分）；成立项 1-8。
- 需验证：rc5 row 失败粒度、root listener/PTC/aux 覆盖、projection 可读性与 lastUsed 时点、assistant source 真实形状、ALS 穿透、对象数组 configForms、remote.models opt-in、job 子代理工具面、deny durable/info、真实 rc5 设置页基线（G0-7）。
