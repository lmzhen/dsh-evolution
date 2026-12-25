# R8 · 架构 / 长期最优 / 反屎山 独立评审（第三轮）

- 被审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v4.md`（sha256 `61f9ac1fbf3ec4aaa3ccb209ecdfa41c3c59b3026de3d04645af05e832ff4ba0`，已核对）＋ `COPY-DECK.md`
- 代码基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；平台 `D:\dsh\_lab\rc5-source` HEAD `42235f12`
- 方法：只读核对设计、源码、`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；未跑宿主/浏览器/安装/实现。未引用任何他人结论。
- 评审透镜：单一来源/单一权威、分层与依赖、配置与账、预算与复杂度、长期演进、阶段与发布。

## Verdict

**`changes-required`**（4 项中阻塞 + 1 项用户边界待确认；核心方案 C′ 成立，不需要推翻，但下列接缝必须在冻结前改掉，否则实现期会以“再补一行/再加个分支”的方式返工）

| # | 级别 | 结论 | 位置 |
|---|---|---|---|
| H1 | 高 | `review.view.whitelist` 不带“非法”态，复核页状态 1 和设置区修复流程无法由单一权威推导；客户端被迫再写一套校验，且非法非空名单会被显示成“正常” | v4:201,203-208,267,275；COPY-DECK:88-91 |
| M1 | 中 | 预算账自相矛盾（“净 +10–12”与“总 ≤1496–1500”不能同时成立）；`rows/review` 实际仍有约 18–23 行新逻辑，“只转发”未做到；建议把整段 completed-turn 自动交付编排迁入 domain | v4:127-128,321,333；rows/review.ts:131-170,227 非空行 |
| M2 | 中 | curator 门控落点不成立：auto tick 与手动 `/evolution curator run` 共用同一 `service` 与同一 `model` 端口，row 层无法“只拦自动 LLM 提名”；“不改 domain/curator 核心 + rows +2–6 行”不可信；治理路由默认值还会出现第二份 | v4:181,322；rows/curator.ts:38-44,66-75；domain/curator/service.ts:286-300,329,376-386；platform/commands.ts:306；platform/curator-model.ts:21-23 |
| M3 | 中 | “单一校验权威”只在文字里：`readWhitelistConfig`、`evaluateDelivery(rawCfg)`、`evaluateToolGate(raw)`、`evaluateGovernanceRoute(rawCfg)`、view 包装、客户端修复各有一套 raw 解析/兜底描述；受管工具名单还分在 platform 与 domain 两处 | v4:41,103-108,117-121,136,155-161,181,201；§5.2 |
| M4 | 中 | fail-closed 口径被“配置不可读 → off”污染：row 缺席（get 返回 undefined → off）与 get 抛错（`readError → on+invalid` → 拒绝）被写成同一个结果；矩阵 oracle 二义 | v4:67,108,241；row-kit.ts:114-122；platform:155-161 |
| M5 | 中（边界待确认） | 手动 `/evolution condense`、手动 `/evolution curator run` 被列为“用户操作不受限”，但二者会用治理模型直接改写/归档技能；用户只明示豁免 merge，未明示豁免这两条 | v4:68,76-77,181；commands.ts:306,402-406 |

低项 6 条见下。核心判断：**不要为省代码把配置挪走或把门挪回 review 行；保留“配置在 review 行、写门在 runtime 行、只读不双写”，但要把校验/状态收口成一个 domain 解析结果，并让 rows 真正只做接线。**

---

## 1. 单一来源 / 单一权威

### 成立的部分（核对过源码）

- **写门生命周期挂 runtime 行正确**：`rows/runtime.ts:43-50` 已有 `config`/`diagnostics`/`get`；`rows/review.ts:33` 自己导出 `reviewConfig`，若门挂在 review 行，schema 失败/行不激活即 fail-open。挂 runtime 让门与 memory/skill 工具同生命周期，是这一轮最对的修订。`liveConfigPort`（`rows/row-kit.ts:114-122`）按 `<row>.<field>` 动态读 `configEditor.entries()`，runtime 读 `review.*` 不需要 import review 行。这是跨行**只读**，不是第二份配置；§0.3.7 的“不跨行”措辞应改为“不跨行写/不复制”（见 M4）。
- **轮次来源用 assistant source 成立**：rc5 `packages/core/agent-loop/src/agent.ts:548-575` 在工具批次前 append `assistant/message`，`message.source={provider,model,...}`；失败/重试走 `assistant/attempt`（`agent.ts:503-511`），不污染轮次集合。`request/header` 只在请求期落，确实不能表示一轮里用过哪些模型。
- **写门归属用 `lastUsed`/ALS 成立**：rc5 `packages/core/agent/src/model-selection.ts:73-91` 的 `lastUsed` 由 `request/header` 推进，与当前步的 assistant 路由同源；`current()` 含 `pending`（`:106-121`），不用 `pending` 是对的（用户在强模型工具批次执行中预选弱模型，不应把强模型调用算到弱模型头上）。aux 内 pinned/UNKNOWN 优先 ALS，避免回退 `lastUsed` 放行旧 aux，逻辑闭合。
- **只读判定与 deny 契约核对无误**：`domain/skills/skill-write-service.ts:51-56` 14 action 中只读恰为 `review/list/inspect`；`rows/memory.ts:4,37` 的 memory 工具只有 add/replace/remove（真正写入），因此“memory 全写”不误伤只读。`ToolErrorInfo` 恰为 `{name,code,reason?}`、pre-execute `deny` 可带 `info`（rc5 `packages/core/tools/src/contracts.ts:376-382,483`），`PROTECTED + reason=model-whitelist` 设计可行。
- **merge 不经过工具写门**：merge 授权走子代理 Job 输出（`domain/merge/authoring.ts:144,170` 明确“Do not call a model tool”），AuxModel 是纯 completion 复核（`platform/merge-aux.ts:19-45`），落地由 runtime `home.apply` 完成，因此写门不会误伤 merge，“merge 命令不管”结构上成立。
- **`lastSkip` 砍掉、写门错误/诊断替代**：跨会话归属不成立，砍掉是诚实取舍；写拒绝有会话内模型可见文本 + durable `tool/result.error.info` + 诊断，可解释性够（自动复核跳过的可观测性弱点见 L3）。
- **review 行缺席时功能随模块关闭**：用户已确认（v4:16 第 4 条），作为外部边界可接受；不要求本版迁移配置所有权。

### H1（高）· `review.view.whitelist` 缺“非法”状态，导致两处真相

- 设计：`review.view` 只增 `whitelist: {mode: boolean; count: number; reviewMode: 'aux'|'inject'}`（v4:201）；但复核页优先级第 1 条要求“白名单 on + 名单空/**非法** → 模型白名单无效，自动复核与模型写入已暂停”（v4:204；COPY-DECK:90-91），设置区也要求“配置侧名单非法/部分损坏”显示警告并做“合法条目保留、坏条目丢弃”的修复（v4:267,275；COPY-DECK:77）。
- 源码：`Review.tsx:31-37` 只消费 `normalizeReview(review.snapshot.data)`；`client/models/review.ts:22-29` 只取 `view.enabled/mode/...`，`ReviewPage` 没有 configForms snapshot。`shared/contract.ts:103` 的 `ReviewViewPayload` 是复核页唯一数据源。`count` 未定义是“原始条数”还是“合法条数”：若原始条数，非法非空会被显示成“正常 N 个”；若合法条数，又无法与正常区分；若非法一律 count=0，则与空列表混同且丢失合法条数。**按现 payload，状态 1 不可实现。**
- 同时，`verify-structure.mjs:72-83` 的 `ALLOWED_EDGES` 里 client 只能 import `client/shared`，不能 import `domain/model-whitelist`；设置区要判断“已保存合法/坏条目”只能再写一套 parser。于是 v4:41 的“语义校验只在 domain 一处”在客户端破口；保存非法值后，host 拒绝一切写入而复核页可能显示正常/空，属于用户可见的错误状态（静默误导）。
- **最小修正**：让 rows/review 包装 view 时直接产出 domain 解析结果：`whitelist: {state: 'off'|'on-empty'|'on-invalid'|'on', count: 合法条数, invalidCount: number, reviewMode}`（可再加 `models: ModelRoute[]` 合法条目）。复核页只读 `state`；设置区的“已保存非法/修复提示/开启阻止”以 `state` 为准，草稿校验仅针对面板勾选结果（客户端本地的纯 UI 状态），文档明确“host 为权威、view 状态为唯一展示来源”。G0-6/G0-12 增加“坏列表下 view.state=on-invalid 且复核页/设置区显示非法而非正常”的断言。若要把 parser 真正共享，可放 `shared/`（client/domain 均可 import），但 shared 只剩 53 行（实测 2659/2712），本版不建议，view 派生状态更省且不改分层。

### M3（中）· 解析与工具名单未收口成“单一权威”

- v4:41 宣称“语义校验只在 `readWhitelistConfig` 一处”，但正文实际给出多套 raw 解析：
  - `readWhitelistConfig(raw, readError?)`：v4:103-108；
  - `evaluateDelivery(rawCfg, …)` 直接吃 rawCfg 并复述顺序：v4:117-121；
  - `evaluateToolGate(raw)` 又完整复述一遍 `readError → on+invalid / 字面 undefined|false → off / 其它 → on+invalid / list 校验`：v4:158-161；
  - `evaluateGovernanceRoute(rawCfg, governanceRoute)`：v4:181；
  - aux 入口再读 `readWhitelist()` 并另列一套 reason 顺序（`review-disabled/requires-aux/no-pinned/…`）：v4:138-140；
  - 客户端还要解析已保存值（见 H1）。
  只要实现者照 §3.3 另写一次 `evaluateToolGate`，以后改一条规则（例如 trim、重复项、mode 非法）就会在写门/复核/整理三处漂移；这类“同一状态机四份 if”正是屎山起点。
- 受管工具名单也是两处真相：platform 只把 `memory`/`skill_manage` 送进回调（v4:155），domain 又写“未知工具（platform 已过滤）→ allow”（v4:159）。未来新增/改名写工具（item 5）时，只改 domain 会被 platform 提前放行；只改 platform 会被 domain 当未知放行。**两处都错得静默。**
- 另外 `readError` 协议把“读两个 review 配置 key + catch”的动作复制到每个调用方（rows/review、aux-delivery、runtime gate）：v4:103,136,155-158。
- **最小修正**（推荐）：domain 只暴露一个原始入口 `readWhitelist(config: {get}, readError?)`（或 `parseWhitelist(raw)` + `readWhitelistPort`），返回封闭判别结果 `{state:'off'|'on', list, invalid: {reason}?}`；`evaluateToolGate/evaluateDelivery/evaluateAuxEntry/evaluateGovernanceRoute` 的入参**只收解析结果**，类型上禁止再吃 raw；所有 reason 顺序在各 evaluate 内按同一 helper 判定。tools 分类只在 domain 一处：platform 的 pre-execute 回调把所有调用的 `{tool, arguments}` 交给 rows 注入的 `evaluateToolGate`（rows 闭包内绑定 `readWhitelist(host.config)`），未受管工具由 domain 返回 allow；或至少由 domain 导出受管工具集合供 platform 使用且在 G0-3 加“注册工具表 vs 受管集合”覆盖断言。这样 platform 不再知道 `review.modelWhitelist*` key 与 `readError` 协议，未来配置所有权迁移只动 rows/domain。
- 注意：若按此改，G0-3 需验证把**所有**工具调用交给回调的每调用开销可接受（闭包读两次 config 仍是 O(1)）；否则保留 platform 名字预过滤，但受管名单必须来自 domain 单一常量。

### M4（中）· “配置不可读 → off”与“catch → on+invalid”冲突；跨行措辞

- v4:67 I5：“review 模块未安装/未激活/**其配置不可读** → 功能随模块关闭”；v4:241 矩阵：“review 行未激活/**配置不可读** → runtime 挂门但读不到 mode → **off**”。但 v4:32 与 v4:108 明确“`config.get` 抛错 → on+invalid（**不是 off**）”，v4:155-156,158 也按抛错走 `readError → invalid → deny`。
- 源码事实：`liveConfigPort.get`（`rows/row-kit.ts:114-122`）对不存在/未加载的 row entry 返回 `undefined`（→ off，模块未装），本身不抛；只有 `entries()`/getter 异常才抛（→ readError）。所以两种机制确实不同，但设计把“不可读”同时指两种，G0-9 的预期 oracle 二义：实现者可能把 `catch` 写回 off，直接制造静默 fail-open。
- **最小修正**：术语拆开并写进 I5/矩阵/G0-9：
  1. `review` entry 不存在/未激活 → 配置读取为 `undefined` → **off（模块未装，功能随模块关闭）**，文档边界；
  2. `review` entry 存在但 `config.get` 抛错 → `readError:true` → **on+invalid → 写门拒绝、自动复核跳过、诊断 config-invalid**；
  3. entry 存在、mode/list 未设 → 默认 off / []；
  4. mode 非布尔（含 `"true"`/`1`）→ on+invalid。
  G0-9 必须分场景实测（行未挂载 / 行在但读抛错 / 坏 mode / 坏 list），不得以一条“不可读”混测。另把“单一配置来源（不双写/不跨行）”改为“单一配置来源在 review 行；runtime 写门跨行只读，不复制、不跨行写”，避免与 v4:147-155 的事实冲突。
- 可选的长期硬化（非阻塞）：runtime 启动或 doctor 在 memory/skill 工具存在而 `review` entry 缺席时记一条 `model-whitelist.review-row-absent` 诊断，避免“保护静默消失”；用户已接受模块级边界，故不强制。

---

## 2. 预算与复杂度（实测）

实测基线（`verify-budget --json`，TS AST）：rows 1492/1500（余 8）、platform 3891/4000（余 109）、shared 2659/2712（余 53）、client 8192/10000（余 1808）、domain 18928/30000、fn.ge80 29/30、apply max `rows/review.ts:75` 160/200、`rows/runtime.ts:43` 108、`createReviewPorts` 98/100、`SettingsPage` 80、`ReviewPage` 85、`buildRunChecks` 90、maxFile 598/600、tests.maxSpec 922/1000。基线数字全部属实。

### M1（中）· rows 账算不平，“只转发”未做到

- 源码实测非空行：`rows/review.ts` 227；拟迁出的 `recordOf`（:50-52，3 行）+ `messageTextChars`（:54-69，16 行）+ `emptyTurn`（:71-73，3 行）= **22 行**。`deliver` 整段 :131-170 共 40 行仍留在 rows。
- v4:333 写“rows/review **净 +≤10–12**，runtime +4–8，curator +2~6；目标 ≤1496–1500”。按字面“净”相加：1492+10+4+2 = **1508**（最小）到 1492+12+8+6 = **1518**（最大），与 ≤1500 直接矛盾。唯一能凑出 ≤1496 的读法是：22 行迁出已扣掉，`review` **毛增** 10–12 行，再 +runtime 4–8 +curator 2–6 → 1486–1496。也就是“净”字写错，且上限只在毛增 12、runtime 8、curator 6 的角点上成立（1496），任何一项多 1–2 行即挤到 1500 或超限。
- 按设计职责数 `review.ts` 的毛增（不做偷压缩）：imports 2–3；`new TurnRouteTracker` 1；listener `observe` 1；turn-end `take` 1；deliver 内读配置 + `evaluateDelivery` + skip 诊断 + 清 accumulator + 取 `pinned` 约 7–9；inject 竞态不注入 + `ackDelivery(false)` + 诊断约 4–5；`auxQueue` 增 `readWhitelist` 1；`view` 白名单静态字段 1–2；合计约 **18–23 行**（即使把 `readWhitelist` 做成单调用也只省 2–3 行）。扣除 22 行后 review 净约 -4~+1，总 rows = 1492 + (-4..+1) + (4..8) + (2..6) = **1494–1507**，大概率需要动用“再迁 `runDeep`（14 行）兜底”，而 v4:333 把它写成超限后的临时兜底，不是计划的一部分。
- 更重要的是**分层**：`deliver`（completed 判定、白名单门、skip 诊断、清理 accumulator、inject 竞态回滚、pinned 传 aux）全是复核域的交付决策，却留在 row 的闭包里；这既导致预算紧，也只能靠 mock ctx 的 row 测试。v4:321 说“rows/review 只转发”，与 :127-128、:131-170 仍在 rows 写完整分支不符。
- **最小修正**：把 completed-turn 的自动交付编排整体迁 `domain/review/auto-delivery.ts`（或扩展已有 `aux-delivery.ts` 同域文件）：入参 `{review, auxQueue, diagnostics, readWhitelist, evaluateDelivery, agents, accumulators}`，返回/执行 skip/allow/inject 竞态；`rows/review.ts` 只保留服务装配、`routeTracker.observe/take` 与一次调用。这样 rows 约 1492 −22 −40 +（~12 接线）= 1442 左右，再 +runtime 8 +curator（若 row 仍需）6，仍余 ~40 行，才是真正“只转发”；domain 余 11k，行数无压力。`runDeep` 是否迁出可另议，不作为预算救命稻草。
- 其余桶判断：**可行**。platform 余 109 对 45–65 的 `model-policy` 够；`createReviewPorts` 98→≤100 只有 2 行余量，需 G0-10 实测，若超应抽 helper 而非压行；shared 余 53 对 `whitelist` 字段 2–4 行 + V1 catalog 行够，但若在 shared 放 validator 会紧（见 H1）；client 1808 对 550–800 够；fn.ge80 29/30 只有 1 槽，新函数必须全部 <80，`ReviewPage` 已 85、`buildRunChecks` 90、`createReviewPorts` 98 均不能再长，设计已识别；`SettingsPage` 80→≤100 可行但需把 whitelist dirty/busy 显式上提（见 L4）。

---

## 3. 配置 / 账 / C2 冻结 + V1

- **宽松叶子 + domain 校验方向正确**：strict schema 在坏值下让 review 行拒载，等于“写权限保护随坏配置静默消失”；宽松叶子让坏值进入 `on+invalid` 显式拒绝并可修复，长期更稳。前提是 G0-6 证明确实 `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 能被 `volatileForm` 投影、被 configForms `set` 写入、坏值不拒载；若必须回退 union，也要保持“任意坏值可载入、语义层拒绝”，不能退回 strict 导致行消失。G0-6/G0-12 覆盖。
- **C2 冻结 + V1 独立桶（B2）长期最优**：`C2_PARAMS` 是迁移审计的冻结事实，为了少一次基线变更把 99 改成 101 会篡改旧事实；新参数天然属于 1.0 之后的 V1。单独 `V1_PARAMS` + `V1.params.*` registry id、`PARAM_CATALOG=101`、E3=46、cards 用独立 `v1(...)` 不污染 C2 `f(` 计数，是诚实且可审计的演进；比 B1（不进 catalog）好，因为 `/evolution params` 能诊断到新字段。代价是 verify-parity 多一个桶和一次 DCR/基线提交，这是必要成本，不是债。**没有更干净的登记法**：除非平台提供动态 requirement registry，但当前是冻结表 + sha，沿用同一机制即可。设计列出的同步面（registry 362/sha/G06 261/E3 46/applies 46/分组 review 11/config 46/docs）看起来完整；实现前 G0-10 核对 `V1_PARAMS` 被 `registryIdentity()` 计入（`verify-parity.mjs:152-176` 当前只推送 `C2.params.*`，必须新增 `V1.params.*` 循环，否则 362 永远对不上）。
- `PARAM_CARDS` 10 字段 + `volatilePaths` 顺序必须把两字段追加在 `reviewConfig` 末尾（`platform/config-schema.ts:143-207` 当前 `reviewNotice/reviewWakeInject` 后还有非 volatile 字段；只要 card keys 与 volatile 顺序都追加末尾即可，`config-schema.test.ts:160` 约束成立）。`docs/configuration.md` 的“C2 99 映射”与“V1 2”分开写是对的。
- `E3_DEFAULTS.review` 补 `{modelWhitelistMode:false, modelWhitelist:[]}`；counts 27 number/11 switch/7 select/1 modelList/46 = 44 现有 + 2 新（1 switch + 1 modelList）核对无误（44 现有分布 27 number/10 switch/7 select）。

---

## 4. 分层与职责

- **R01 矩阵允许**（`verify-structure.mjs:72-83`）：domain→domain/shared/kernel/diagnosis，platform→platform/shared/kernel，rows→rows/shared/kernel/domain/platform/jobs，client→client/shared。`node:async_hooks` 在 domain 有先例（`domain/skills/edit-round.ts`、`domain/review/service.ts:33,565`）。设计 C′ 的 domain 策略/ALS、platform 原始采集、rows 接线、client 只 import 自身/shared，方向正确。
- `ReviewService.run` 绑 ALS（v4:130-134）：核对 `domain/review/service.ts:535-570`，`runWithEditRound` 在 :565 包住 `#executeAux`；在其外层并列包 `runWithReviewModel(modelRoute ?? UNKNOWN)` 可行，所有 aux 运行（含旧队列无 pinned、手动路径若未来存在）都覆盖。`createReviewPorts` 用 `selection ?? agent.model.current()`（v4:133）与 `platform/review-aux.ts:45` 现状兼容；`agent.model.current()` 在 pinned 为 route 时不使用，避免 `pending` 干扰。
- **`readWhitelistConfig` / `evaluateToolGate` / `evaluateDelivery` / `evaluateGovernanceRoute` 职责有重叠**：读+解析+决策+deny 文案都放 policy.ts 可以，但必须按 M3 收口；目前四个函数的 raw 入参与重复规则会让“policy 层”变成四份 if，而不是单一策略。建议按“解析结果 → 纯决策 → 文案”三段：`readWhitelist` / `evaluateDelivery(parsed, turn)` / `evaluateToolGate(parsed, call)` / `evaluateGovernanceRoute(parsed, route)` / `denyReason(decision)`；文案集中在一处供 tool error 与诊断复用。
- **`settings-actions.ts` / Section / controller 拆分**：方向和体量合理（controller 250–320 行管草稿/目录/revision/冲突/回读，Section 180–250 只管结构/面板，actions 120–180 管校验与提交），比塞进 `SettingsField` 或 `SettingsPage` 更可维护。但有两点需收紧：
  1. `settings-actions.ts` 实际是白名单专属动作，与通用 `settings-ops.ts` 并列会形成两个“设置写入入口”；建议命名 `model-whitelist-actions.ts`（或把 `saveFieldAction/resetFieldAction` 复用为内部 helper），并在文件头写清“仅白名单/reviewMode 守卫走这里，其余字段走 settings-ops”，避免后来人不知道新字段该加哪边（低）。
  2. `SettingsPage` 要同时持有 `drafts`（reviewMode 草稿）、`busyFields` 与 Section 上抛的 `whitelistDirty/whitelistBusy`；设计目前只说“Section 接收 busy/fieldError/draft 状态”“折叠 dirty 由 page 持有”，没有明确 Section 的草稿/保存中状态如何被 page 同步读取（`onDirty` 只覆盖 dirty，不覆盖 busy）。实现前应把“page 持有：openCards、drafts、busyFields（含白名单字段）、whitelistDirty；Section 持有：面板内 draft/catalog/conflict、通过回调上报 dirty/busy”写成状态所有权表；否则折叠拦截/开关冻结会漏（中→低，见 L4）。

### M2（中）· curator 自动 LLM 提名的门控落点不成立

- 现状：`rows/curator.ts:38-44` 给 `CuratorService` 一个共享 `model` 端口（每次 `complete` 才 `createCuratorModelPort(config, llm)`）；`rows/curator.ts:66-75` 的自动 tick 调 `service.run()`；手动 `/evolution curator run` 经 `commands.ts:306` 调同一 `service.run({ignoreGates:true})`；`service.run` 在 `domain/curator/service.ts:376-386` 只要 `settings.llmReview` 为真就调 `#nominate`，不看 `ignoreGates`；`#nominate` 在 :286-300 用 `this.#model.complete`。
- 因此“在 rows/curator 自动 tick 里加门控、不改 domain/curator 核心、只 +2–6 行”做不到设计的三条同时成立：
  1. 若在共享 `model.complete` 里按白名单拒绝，**手动 curator run 也被拦**（违反“用户操作不受限/手动 condense 不受限”）；
  2. 若在 timer 里未允许时改用一个不传 `model` 的第二个 `CuratorService`，`#nominate` 走 `model === undefined` 分支返回 `unavailable / NEEDS_LIVE_SESSION`（service.ts:288-290），报告 `llm.status='unavailable'` 与“因白名单跳过”语义不符；设计没有为“skipped”定义报告类型，需要改 domain 报告/服务；
  3. 若 timer 在调用前直接跳过整个 `service.run()`，确定性整理也被跳过（违反“确定性规则照常”）。
- 且治理路由默认值若由 rows 计算会出现第二份：`platform/curator-model.ts:21-23` 已硬编码 `deepseek-official`/`deepseek-v4-pro` 回退；v4:181 又写 `curatorProvider||'deepseek-official'`。一旦默认值或归一化改变，gate 与实际调用会漂移。
- **最小修正（推荐 domain 内收口）**：不动 model 端口语义，改为在 `CuratorRunOptions` 增加 `llmGate?: 'auto' | { allow: boolean; reason?: string }` 或让 `#nominate` 的入参带 `manual: boolean`；`#nominate` 在调用模型前用 domain `evaluateGovernanceRoute(readWhitelist(config), governanceRoute)`（governance route 由 domain 从 `curator.curatorProvider/curatorModel` 同源读取，或由 `CuratorSettings` 增加这两个字段，避免与 platform 默认值分叉），未允许时返回 `{status:'skipped', reason:'model-whitelist'}`，报告 `llm.status='skipped'`，由 `host.diagnostics.record('curator',{code:'curator.model-whitelist-skip',detail})`。自动 tick 传 `manual:false`，手动 `run({ignoreGates:true})` 传 `manual:true`；这样 rows/curator 基本不改（增量在 domain，预算充足），职责也在“谁拥有 run 语义”的 domain。若坚持 rows 接线，则必须改 `CuratorService` 暴露 skip 语义，别再宣称“不改核心/只 +2–6 行”。G0-11 的验收标准应是“auto 跳过 + 报告可解释 + manual 不受限 + 确定性规则照常 + 诊断存在”，而不只是“确认接线可行”。
- 另外，`/evolution condense` 的手动改写直接走 `commands.ts:405-430` 的 `createCuratorModelPort`（不经 `CuratorService`），所以“手动 condense 不受限”是现状而非门控结果，见 M5。

---

## 5. 长期演进

- **加工具/写入口**：`tools/pre-execute` 作为唯一写门是对的（覆盖 native/PTC/aux、早于 approval/body，rc5 契约已核）；但“受管工具名单”不能分两层（M3）。未来新增/改名写工具时，必须只改 domain 一张表；建议 G0-3 加“列出所有向模型注册的工具，断言写工具都在受管集合、只读工具被显式归类”的测试，防止新工具静默绕过。文件/shell 旁路已是用户确认边界，长期若要绝对隔离应走平台权限/沙箱或 domain 写入层统一 actor 校验，而不是继续在工具层打补丁；本版不做可接受。
- **更多模型提供方**：路由是 `{provider,model}` 精确匹配，忽略 `reasoningEffort`，与 rc5 `sameRoute` 一致；展示名不参与匹配，目录分组仅 UI。未来 provider 别名/多实例要匹配同一底层模型时，需要显式别名表，目前不预留是对的。
- **多用户/桌面端**：配置是全局设置（与现有 review 设置一致），写门按会话模型判定；`lastSkip` 砍掉避免全局页跨会话误导。桌面端与真实模型仍属未验证（G0/发布门槛），设计不声称，OK。
- **平台升级**：assistant source（`kind:'model'`+provider/model）、`tools/pre-execute` deny、`sessionProjections`、`requestHeader` 都属公开契约，但仍是平台内建形状；设计用结构类型 + G0 探针 + 运行期 fail-closed（读不到/未知就拒）应对，符合“升级先对齐事实”的家族做法。建议在 `platform/model-policy.ts` 文件头记录每个平台形状的来源与 rc 版本，升级时一眼可查（低）。
- **配置所有权是否迁 runtime**：不迁。用户已确认模块级边界，迁移要改 key 命名空间/旧配置兼容/卡片归属，代价大于收益；保留 review 行单一来源、runtime 只读。但必须把“跨行只读”写进架构文档和 `docs/architecture.md`，并在 I5 说清 row 缺席=off 是已确认边界，不是 fail-closed。

---

## 6. 阶段 / G0 / 切片 / 发布

- G0-1..G0-13 覆盖面整体充分（投影/assistant source/pre-execute/ALS/目录/宽松 schema/rc5 基线/job 工具面/行失败粒度/AST/curator/坏配置恢复/completed 弱轮 debt）。缺口与修正：
  - **G0-9**：按 M4 拆成“行缺席 / get 抛错 / 坏 mode / 坏 list”四种，各自断言 off vs deny；
  - **G0-11**：按 M2 改为验证“自动 tick 跳过且报告/diagnostic 明确、手动 run 不受限、确定性规则照常”，若按现设计接线必然暴露 auto/manual 不可分，应在实现前就定 domain 方案，不要等 G0 失败再临时绕；
  - **G0-12**：加“坏列表 → view.state=on-invalid → 复核页/设置区显示非法”断言（H1）；
  - **G0-10**：按 M1 重新算 rows（把 deliver 迁出后的 AST 实测作为 G0 通过条件），不要以“≤1496–1500”含糊目标替代；
  - **G0-8**：保留；结果回写 UI/docs 的要求对。
- **Slice 1/2 边界**：Slice 1 说“若 config schema/params 先不落地，读未声明 key 可用 ConfigPort”——`liveConfigPort` 读的是 `entry.options.config`，若 Cordis 按 schema 剥离未声明键，Slice 1 的 mode 永远是 undefined，写门/门控无法真实验证；若 schema 先落地，则 `config-schema`/`settings-save`/`i18n` 计数测试在 Slice 1 会红，与“Slice 1 全量单测/G06 绿”冲突。建议把“两字段 schema + V1 账 + 计数/DCR + 最小单测”并入 Slice 1（host 与配置同批落地），Slice 2 只做 UI/文案/8 语/截图；或明确 Slice 1 不承诺全量计数绿。这是计划清晰度问题（低），不影响最终质量但会影响“每 commit 全绿”的纪律。
- **发布门槛**：真实模型强/弱轮次、8 语母语、390 截图、rc5 fresh profile 新装、旧 aux/运行中开模式、curator、review 行未激活边界都已列；同意“拿不到真实模型必须标未验证，不得以 mock 代替”。另加两项发布证据：①坏配置下复核页/设置区显示非法且写门拒绝（H1/M4）；②review 行未激活时写门实际行为与文档一致（M4）。G06/账风险主要是 V1 registry 与 362/sha 同提交，设计已写“同一次提交/同一 DCR”，保留。

---

## 7. 低严重度 / 可选

- **L1** `reviewEnabled` 公式笔误：v4:118 写 `reviewEnabled !== true`，但 v4:46/§3.3/§3.4/aux 入口均为 `reviewEnabled === false` 才停用（`review.settings()` 的 `cfgBool(..., true)` 也把缺失/非布尔视为 true，`domain/review/service.ts:51-54,71`）。统一为 `=== false`，避免实现走偏。
- **L2** 无条件 route tracker 放在 `sessionAudited` 早退之前（v4:114-115）：route 只被 audited 会话的 deliver 消费，非 audited（如 sessionScoped chat）累计的 routes 永远不用，还会把 `normalizeSessionFeedEvent` 提前到廉价审计探测之前；建议把 `routeTracker.observe` 放在 `sessionAudited` 之后、与 accumulator 同生命周期（若坚持“无条件”以覆盖 probe 瞬时 false 的窗口，请把理由写进 §3.2 并保留 `started=false`）。另外 turn-end 必须**同步** `take(sessionId)` 后把 routes 快照交给异步 `deliver`，不能在异步回调里再读 tracker（下一轮可能已开始）；建议直接复用 `TurnAccumulatorStore`（`domain/review/turn-accumulator-store.ts`，已有 30min/1024 TTL+cap）而不是在 `TurnRouteTracker` 重写一份 prune。
- **L3** 可观测性上限：`InMemoryDiagnostics` 是进程内、上限 200、**不持久化**（`domain/policy/ports.ts:32-55`）；v4:30 把“最近跳过/被拒”交给诊断页，但重启后自动复核跳过原因无痕（写拒绝仍有 durable `tool/result.error.info` 与会话内错误文本）。这不是阻塞项，但应在 §1.3/§9/docs 明确“诊断仅当前进程、重启即失；自动复核跳过不做持久审计”；若长期需要事后追溯，另立“带 sessionId+turn 归属的 review 审计事件”，不要恢复全局 lastSkip。
- **L4** `settings-actions.ts` 命名与状态所有权：见 §4；并在 §5.3 明写 page/Section 各自持有状态与 `onBusy` 上报，避免 `busy` 只留在 Section 导致折叠/开关/恢复默认在保存中可点。`SettingsCard` 若因传 props 超 80 行，按设计抽 `ReviewCardBody`，不挤行。
- **L5** 手动 condense / 手动 curator run 的边界（M5）需在 §1.3 用户可见边界、COPY-DECK、docs/tools+security 中明写“白名单开启时，用户手动触发的 /evolution condense、/evolution curator run 仍可用治理模型改写/归档技能；这是用户主动操作，和白名单保护的自动路径不同”。若用户不认可，则把这两条也纳入治理路由白名单判定（挡住不在名单的治理模型，给出可行动提示）。
- **L6** `review.view.whitelist` 为可选字段对旧客户端兼容（v4:404）OK；但新客户端需对缺失字段做 `undefined` 处理（旧宿主），`ReviewWhitelistNote` 在字段缺失时不渲染，避免误显示“正常/关闭”。

---

## 8. 替代方案与推荐

1. **解析与状态（推荐）**：domain 单一 `readWhitelist(port)` → 封闭状态；`evaluate*` 只消费状态；view 带 `state/count/invalidCount`（H1/M3）。平台回调只收调用上下文，由 rows 闭包绑定配置读取；受管工具名单只在 domain。备选：shared 纯 parser 共享给 client，但 shared 仅余 53 行，不划算。
2. **自动交付落点（推荐）**：completed-turn 自动交付编排迁 `domain/review/auto-delivery.ts`；rows/review 只做事件→tracker→domain 调用（M1）。这同时解决预算、测试和“只转发”。
3. **curator 门控（推荐）**：domain/curator `#nominate` 增 `skipped` 语义 + `manual/auto` 区分，治理路由由 domain 从同一配置读取；rows/curator 不动或只传 `manual` 标志（M2）。备选：rows 传 `llmGate` 给 `CuratorService.run`，仍是 domain 改接口；不推荐“无 model 第二实例”（报告会误报 NEEDS_LIVE_SESSION）。
4. **配置所有权**：保持 review 行单一来源、runtime 只读，不迁（用户已确认模块级边界）；改措辞、拆术语、G0-9 分场景（M4）。
5. **C2/V1 账**：保留 B2，无更干净替代；`V1.params.*` 必须进 `registryIdentity()` 与 G06 映射同提交。
6. **客户端**：Section/controller/actions 拆法保留，但补状态所有权表；`settings-actions` 更名或写清边界。

## 9. 仍成立 / 做得好的

- 写门挂 runtime、配置留 review（单一来源、只读跨行）；aux 全部绑 ALS（含 UNKNOWN）；aux 执行入口 live 复检 reviewEnabled/inject/pinned；assistant source 作轮次来源；`lastUsed` 而非 `current()/pending`；宽松叶子 + 运行期 fail-closed（方向对）；C2 冻结 + V1 独立桶；`lastSkip` 砍掉；不新增 row/route/service/error code；`PROTECTED+reason` 与 deny info 契约；merge 不经工具写门；shell/文件旁路与模块级边界写进文档；G0 探针覆盖广；发布门槛含真实模型/8 语/390/rc5 fresh。
- 没有看到“为少写代码砍掉必要能力”的硬伤：只读/搜索放行、usage/read-evidence、空列表阻止、不自动改 reviewMode、首版无搜索、白名单在回顾卡底部、手动/自动边界基本都有落点；问题集中在**校验/状态没有真正单点化、预算账与两处落点（review 交付、curator 门控）没有按职责迁移**，不是方向错误。

## 10. 未验证 / 需 G0 或实现前核实（不声称成立）

- `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 在 family row configForms 的 `volatileForm`/snapshot/mutate/revision/重启/坏值不拒载（G0-6、G0-9、G0-12）。
- `sessionProjections.getProjections(session,['modelSelection']).values.modelSelection.lastUsed` 从 runtime root 在 native/PTC/aux/子代理/重启场景可读；`requestHeader()` 形状；刚切模型未发请求时 `lastUsed/pending` 的实际时序（G0-1）。
- root `tools/pre-execute` 覆盖 native/PTC 嵌套/aux、`exec.arguments` 为 parsed object、no-agent、deny info durable（G0-3）。
- `remote.models` 在只装 family 的 fresh profile 是否存在（G0-5）；`--deep`/nominate/learn job 子会话工具面与只读保护（G0-8）。
- review 行未激活/读抛错/坏 mode/坏 list 的精确行失败粒度与 `view.state`（G0-9、G0-12；本轮仅源码推演 `liveConfigPort` 对缺失 entry 返回 undefined，未在真机验证）。
- curator 自动 vs 手动路径与 `CuratorReport['llm']` 是否有 `skipped` 类型（G0-11；源码 `service.ts:376-386` 当前只有 `ran/unavailable`）。
- 真实模型强/弱轮次、桌面端、8 语母语、390/800、暗色、读屏（发布前）。
- 本轮未运行宿主/浏览器/安装；预算为静态 AST 实测；行数估算基于非空行计数，实现后须复跑 `verify-budget`。

## 11. 必须修清单（冻结前）

1. **H1**：`review.view.whitelist` 增加 host 派生的 `state`（off/on-empty/on-invalid/on）与合法/非法计数（可含合法 models）；复核页状态 1 与设置区非法/修复/开启阻止只读该状态；客户端不再自定义“合法/非法”规则（或明确 shared 共享并写预算）；G0-12 加坏列表 UI 断言。
2. **M1**：重算 rows 账并把 completed-turn 自动交付编排迁 domain（`domain/review/auto-delivery.ts`），rows/review 只做接线；修正 v4:333 的“净/毛”口径与 ≤1496–1500 目标，G0-10 以迁移后 AST 为准。
3. **M2**：curator 自动 LLM 提名门控改在 domain（`#nominate` 的 skipped 语义 + auto/manual 区分；治理路由单一来源），放弃“不改核心/+2–6 行”；G0-11 按新验收标准。
4. **M3**：domain 单一 `readWhitelist`/Parse 结果贯穿四个 evaluate、aux 入口、view；`evaluate*` 入参不再吃 raw；受管工具名单单一权威（platform 不预过滤或名单来自 domain 常量）+ 覆盖测试。
5. **M4**：I5/矩阵/G0-9 拆清“row 缺席→off（已确认模块边界）”与“get 抛错→on+invalid→拒绝”；“不跨行”改为“跨行只读、不复制不双写”。
6. **M5**：就 `/evolution condense` 与手动 `/evolution curator run` 的“用户操作不受限”取得用户明示确认并写入 UI/docs/tools/security 边界；未获确认则纳入治理路由白名单判定。

以上 1–5 完成并重跑三位独立评审通过前，不建议冻结 v4 进入实现。
