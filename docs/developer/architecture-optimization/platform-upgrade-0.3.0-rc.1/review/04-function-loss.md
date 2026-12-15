# 04 · 功能损失复核（0.68.0 一次性到位版）

> 审查者：plan-scope2（只读源码/方案，只新增本文件；未改方案、代码、配置、tag）
> 审查时间：2026-12-14 16:32–16:45（Asia/Shanghai）
> 路径约定：插件/方案路径相对 `D:\dsh\dsh-evolution-mirror`；平台路径相对 `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`。

## 0. 审查快照（必须先看）

审查期间方案文档被并发更新：`03-适配方案与工作量.md` 已改名为 `03-迁移执行清单.md`，新增 `07-功能保持与行为不变量.md`，00/05/06 重写。本报告的结论以以下快照为准；若之后文档再变，需按差异重核。

| 文档 | sha256 前 16 位 | mtime | 字节 |
|---|---|---|---|
| `00-执行摘要.md` | `AD69B23B5211EB23` | 16:34:40 | 4023 |
| `03-迁移执行清单.md` | `67E24BE52D75791F` | 16:35:11 | 5485 |
| `05-宏观重构设计-平台原生.md` | `3027B3E5ABD3BA94` | 16:35:31 | 27189 |
| `06-功能与代码迁移矩阵.md` | `7F53D7B385403EC2` | 16:35:50 | 14952 |
| `07-功能保持与行为不变量.md` | `45156E5BDC0449B8` | 16:35:00 | 11374 |

关于“0.68 先兼容、0.69 再重构”：**16:32 的旧快照确实通篇是双阶段**（旧 00:21-23、旧 03 全文、旧 05:1-5/235-248、旧 06:5/196-202），已构成不符合；**当前快照已改成只发 0.68.0、内部阶段不单独发布**（00:9-11、03:3-5/72-75、05:3/235-237/263、06:5/194、07:3），版本层面的双阶段问题已被修掉。本报告以下只对当前快照判“是否真的到位”。

## 1. 判定

- **版本一次性到位：符合**。当前五份文档无 0.69/兼容版第二阶段；S1–S6 明确是同一版本内部顺序（03:16、05:235-244、06:194）。
- **功能保持：部分符合**。aux 冻结前缀、阈值/节点、其他功能矩阵都已写进 00/07，但有 **3 个 P0 机制错误**（PTC 替换、structured_output 回执、review 状态投影化）和一批 P1 缺口；按现方案实施会丢 PTC review、改坏 aux 边界或丢 review 持久状态。
- **一次性到位（实现内容）：部分符合**。发布物层面不再双版本，但仍保留“后续 DCR / spike 通过后才切换 / 直到可读性验证 / 迁移期保留”等未定终态（P1-11），不是“一次到位”，只是“一次发布前允许内部实验”。

**最终判定：部分符合。** 修完 P0 并关闭 P1 后可判符合。

## 2. P0（必须修；按现文实施会丢功能或自相矛盾）

### P0-1 PTC review 的替换机制不成立，“dynamic restricted preset 管 allowlist”与代码不符

- 文档位置：`05:135`、`05:240`；`06:78-80`；`07:84`、`07:102`；`03:12`、`03:38`。
- 代码事实：
  - aux 的 PTC allowlist 不来自 preset：`packages/evolution-review/src/index.ts:1218-1239` 用 `AUX_TOOL_ALLOW`、`ptcOnly` 判定和 `ptcToolHost.channel(..., allowed set, ...)`；`packages/evolution-review/src/review-ptc-channel.ts:39-56` 用 `filterToolSet` 把程序内 SDK 裁到 allowlist；`packages/evolution-review/src/index.ts:1284` 的 `tools.execute` 带父 `agent` 并显式过滤。`evolution-review` 全包没有 `ensureRestrictedPreset`/`restrict` 调用（grep 结果只有注释里的 preset 字样）。dynamic restricted preset 的真实使用点是维护/合并 authoring：`packages/evolution-core/src/subagent/kernel.ts:70-112`。
  - PTC 的 nested dispatch 会写 `exec.agent.session`：`packages/core/tool-registry-ptc/src/ptc.ts:597-610`（`tool/ptc-dispatch` append）、`:637-643`（`tool/ptc-dispatch-start`）、`:649`（`executor.dispatch(prepared.exec)`，`exec.agent` 取自外层调用）。这正是 `review-child.ts` 存在的唯一原因（`packages/evolution-platform/src/review-child.ts:4-12`：PTC 的 nested frame 不能写到父 Session）。
  - `ctx.ptcRuntime` 不是“给 program 就 run”：`packages/ptc-runtime/ptc-runtime/src/index.ts:174` 要求先 `resolve(request): PtcRunSpec`，`:181` 才是 `run(spec)`；直接 `run({program, bindings})` 签名不成立。且绕过 `tool-registry-ptc` 意味着插件自己实现 program transport、bindings、nested dispatch 日志/审批/结果整形。
- 后果：按现文只有三条路，且都没写：① 仍用 detached child Session → 违反“aux 无 child Session”；② 丢 PTC-only review → 功能损失；③ 用 `ptcRuntime` 重建一套 run_code 语义 → 不是一句“替换伪 child”的工作量，方案未设计。`03:38` 的“或明确 0.68.0 未完成（不能静默降级）”把②合法化，直接违背一次性到位。
- 修改要求：在 05/07 写死唯一目标并删掉“未完成”选项：
  - 若坚持“aux 无 child Session”为绝对不变量：必须设计无 agent 的 `tools.execute({calls, signal})`（平台允许无 agent：`packages/core/tools/src/registry.ts:71-88`），并说明 review 归属标记、pinned 保护、approval 语义如何保持；PTC 去留一并决定。
  - 若保留 PTC-only：明确“detached child Session 是 PTC-only 的唯一例外”，用 0.3 `sessions.prepare/enter/announce` 重建（`packages/core/session-data/src/augment.ts:11-24`、`packages/core/session/src/store.ts:29-60`、`packages/core/session-store/src/index.ts:656`），并证明父 Session 无 append、nested 事件只在 child。
  - 删除 `03:38` 的“明确未完成”退路；`06:78` 的“dynamic restricted preset 已用于 allowlist”改成“native channel 用 `tools.execute` 显式过滤；PTC 用 child 或独立 bindings，preset 只属于维护/合并 authoring”。

### P0-2 `structured_output` 不能作为 review 的完成回执（它是 child 专属）

- 文档位置：`05:137`；`06:79-80`；`07:84`（“`review_done/review_wait` 或 `structured_output` 语义等价”）。
- 代码事实：`packages/subagent/subagent/src/structured.ts:1-20` 开头即“Child-scoped structured-output tool… Each child registers its real schema on its own scope”；`:57-62` 的 `attachStructuredRuntime(childCtx,…)` 只在 child activation 创建窗口内挂载；平台测试明确“a plain agent never sees the tool”（`packages/subagent/subagent/tests/structured.spec.ts:703`）。review 的 aux 路径没有 activation（`index.ts:1085-1417` 全程是插件自有循环），`review_done/review_wait` 是执行器内置工具与一次完成闩锁（`review-executor.ts:114-128`、`:653-663`、`:711-719`；`index.ts:1280` 的 `AUX_COMPLETION_INSTRUCTION`）。
- 后果：把完成回执改成 `structured_output`，唯一实现方式是给 review 造一个 child activation —— 直接破坏“无 child Session / 父前缀缓存复用”，并把已收敛的 `review_done` one-shot 协议改成 activation 结果通道。
- 修改要求：05/06/07 删除 review 用 `structured_output` 的表述；`structured_output` 只允许用于维护/合并的“真实 child”路径。review 完成协议保持 `review_done`（唯一终态）+ `review_wait`（锁重试）+ `channel.completion()`。

### P0-3 “当前审查状态”放进 sessionProjections 与 review 的持久事实冲突（且 05 与 07 自相矛盾）

- 文档位置：`05:120`（“review 轮次/状态”）、`05:193`（表：会话派生统计/当前审查状态 → `sessionProjections`）；对照 `07:48` 要求 `ReviewState{turnsSinceMemory,turnsSinceSkill,lastTurn,pendingDebt,inFlightReview}` 走 state transaction。
- 代码事实：
  - review 的计数/debt/in-flight 是 `evolutionState` 的带锁 RMW：`index.ts:532-548`（`transactReviewState`）、`:556-592`（in-flight 记录的 set/clear、orphan 判别）、`:1188-1216`（lease acquire/renew）、`:855-889`（在同一个状态事务里推进计数、合并 debt、冻结 boundary）。
  - 阈值来自 live policy/settings（`index.ts:462-491`、`:355-371`；`evolution-core/src/policy.ts:48-75`），不是 Session 事件可重放的常量；未结窗口由 `agent/inbox/*` 事件驱动（`index.ts:705-707`），这些不是 Session 事件。
  - 平台投影契约是“纯同步 fold + plain JSON + 只 fold 已提交 SessionEvent”：`packages/session/session-projection/src/index.ts:80-137`。in-flight/lease/pendingDebt/notice/completionFired 无法由 Session 事件派生。
  - review 历史是跨会话账本：`evolution-activity/src/index.ts:161`（`applyReviewActivityEvent`）、`:547-561`（消费 `evolution/plan-applied`、`evolution/review-completed`）；UI 直接读 `snapshot.global.reviews`（`evolution-ui/src/panels/history/client/StatsPage.ts:183-224`）。
- 后果：按 05:193 实施会丢 in-flight/lease/orphan 防护和 review 历史；按 05:120 实施会与 07:48 形成“持久 ReviewState + 投影”的双事实。
- 修改要求：把 05:120/193 拆成两行：
  - 可投影：`evolutionSignals`（每 turn toolCalls/userChars/assistantChars/memorySignal/skillSignal 等，现有 `evolution-core/src/session-projection.ts`）。
  - 不可投影：`ReviewState`（计数、pendingDebt、inFlightReview）、notice 窗口、completion one-shot、lease —— 继续走 `evolutionState` + state transaction（07:48 的写法对）。
  - review 历史/StatsPage 数据来自 activity 侧车，不迁投影；在 05 §5.3/§6 表里显式列出 review 账本。

## 3. P1（必须在发布门之前关闭）

### P1-1 review 的“投递/节奏/账本”整层在 05/06 的功能清单里缺席

- 文档位置：`06:77-82`（当前入口只列 `review-executor/review-ptc-channel/review-child`；当前实现只写 frozen executor/single-flight/lease/timeout/账本；不删只列执行器/lease/账本/preset）；`05:52-58`（不能删清单没有 review 调度层）；`05:132-138`（Review/Curator/Maintenance 只写执行器与 PTC）。
- 代码事实（未进矩阵的资产）：
  - `delivery.ts`（四行投递计划：aux/inject × cadence/completion，`delivery.ts:27-123`；`inject` 是兼容模式，`delivery.ts:12-19`）。
  - `debt-book.ts`（owed/notice/completionFired/dueWarned，`debt-book.ts:31-48`；one-shot 与 rollback，`:131-139`、`:213-221`）。
  - `review-notice.ts`（未结通知窗口状态机）、`session-state.ts`（per-session 集合注册/清理）。
  - `index.ts:804-941` 的 `runOnTurnEnd`（阈值触发、deferred、completion、settle、wake、notice、mode 选择）。
  - 领域事件与下游：`evolution/review-scheduled`（`index.ts:64-78`）、`evolution/review-completed`/`plan-applied`（`index.ts:1339-1393`）、`evolution/review-error`（`index.ts:723`）；下游 `evolution-activity/src/index.ts:547-561`、`evolution-activity/src/replay/index.ts:458`、StatsPage 的 review 列表。
  - review 并发闸门 `MAX_INFLIGHT_AUX_REVIEWS=8`（`index.ts:49-51`、`:1110-1115`）；`reviewWakeInject`/`reviewNotice`（`:141-149`、`:192-193`、`:1007-1071`）。
- 修改要求：`06 §7` 的“当前入口/不删/验收”补齐上述文件与事件；`05 §5.5` 增加一句“review 投递/债务/通知/cadence 层保留，不因平台变化改写语义”；验收直接引用 07 §1–§3 并补“事件链：review-scheduled/completed/plan-applied/review-error 的下游（activity/replay/StatsPage）不变”。

### P1-2 07 自身的不变量冲突：“不创建伪 Agent/Session” vs PTC 伪 child

- 位置：`07:22`（不变量 4）与 `07:84`（“仅 PTC-only 分支创建伪 child”）。
- 后果：两条同时执行时，实现者二选一，验收也二选一。
- 修改要求：把 07:22 改为“native/主 aux 路径不创建伪 Agent/Session；PTC-only 的 child 例外按 P0-1 的最终决定写明（若最终决定无 child，则删掉例外并给出替代证明）”；07:102 同步。

### P1-3 `07:101` 推荐 `snapshotEvents`（同步读）与 0.3 方向及本方案自己的约束相反

- 位置：`07:101`（“用新 Session 接口的 `deriveMessages/toolHistory/requestHeader/snapshotEvents`”）。
- 代码事实：0.3 `snapshotEvents` 仍是同步读且已被标记 deprecated 路线（`packages/core/session/src/session.ts:90`），`readEvents` 才是异步公开面（`:99`）；00:17、03:11 已把 `readEvents` 异步列为硬变。
- 修改要求：07:101 改成“`deriveMessages/requestHeader/toolHistory/seq`（边界捕获）+ `readEvents` 异步（如需日志）；禁止新增 `snapshotEvents` 同步读”。

### P1-4 `07:112` “并发上限（8）”指代错

- 位置：`07:112`。
- 事实：review 自己的并发闸门是 `MAX_INFLIGHT_AUX_REVIEWS = 8`（`index.ts:49-51`）；平台 subagent 的 active child limit 也是 8（`packages/subagent/subagent/src/activation.ts:25-40`），两者不同。
- 修改要求：写成“review 并发闸门 8（`MAX_INFLIGHT_AUX_REVIEWS`）；若涉及 subagent child 另测平台 active child limit 8”。

### P1-5 `07 §2/§3` 的“清零时机/节点顺序”与代码有偏差

- 位置：`07:46`（“在消费点（deferred review 交付/注入）同一状态事务里清零”）、`07:59`（第 3 步“在同一个 state transaction 中……冻结 boundary”）。
- 代码事实：
  - aux 的清零发生在 **deferred 的固化点**：completed turn 且 aux 时，在同一 state transaction 里合并 `pendingDebt`、清零计数并 `captureReviewBoundary`（`index.ts:878-887`）；即使 boundary 因 Session 已前进而拿不到（`captureReviewBoundary` 返回 undefined，`review-executor.ts:65-78`），计数也已经清零、debt 保留重试。因此“消费点清零”会让实现以为失败要回滚计数。
  - inject 的清零走通知窗口 settle（`index.ts:657-680`、`:928`），与 aux 不同路径。
  - boundary 只在 completed 且 aux 且有 debt 时冻结（`index.ts:878-887`）；非完成 turn 只 `mergeDue` + 一次 warn（`:912-923`），不冻结。07:59 第 3 步写成所有 turn 都冻结，07:60 第 4 步又重复冻结，会误导实现。
- 修改要求：07:46 改为“aux：completed turn 在固化 debt/冻结 boundary 的同一事务清零（失败不回收清零，debt 保留）；inject：未结通知 settle 时清零”；07 §3 把 3/4 步合并为“仅 completed+aux+有 debt 时冻结 boundary”，非完成 turn 只置 debt。

### P1-6 `reviewNotice` 语义与“父 Session 无 append”验收需要写清（否则验收必假红/假绿）

- 位置：`07:21`（“不得向父 Session append prompt/tool 事件”）、`07:27`（“父 Session 事件数在 review 前后不变”）、`07:70`（wakeup）；`index.ts` 事实。
- 代码事实：aux review 结束时默认会投一条结果通知（`reviewNotice=true`，`:149`），通过 `deliverMessage` 生成 `source:{kind:'evolution-review',form:'notice'}` 的 user message 并 `followup`/`inject`（`:1021-1066`、`:1324-1337`）——这会写父 Session。`reviewNotice=false` 时只抑制结果通知，绝不抑制 review prompt（`:1024-1030`）。
- 后果：07:27 的“事件数前后不变”在默认配置下会被结果通知打破；同时“无 parent append”如果不限定为 prompt/tool，会与产品行为冲突。
- 修改要求：07:21 明确“aux 不 append review prompt/tool 事件；允许配置的 review 结果 notice（默认开，`reviewNotice` 控制）”；07:27 验收加“测量窗口排除完成后的 notice；或 `reviewNotice=false` 下测；并单列 notice 行为：`reviewNotice=false` 不抑制 prompt，未结 notice 期间不重复投递（`index.ts:1036-1044`）”。

### P1-7 `reviewMode`/阈值的行为包含“策略 > 行”的优先级，方案没写

- 位置：`00:31`、`03:28`、`07:1.2` 都只写“默认 aux/配置键不变”；`05:129`、`06:123` 只说参数卡逐步迁平台 Config。
- 代码事实：`resolveReviewSettings` 的优先级是“用户显式 > policy 快照 > 行 Config”，`reviewMode` 和两个 interval 被 policy 遮蔽（`index.ts:340-371`，尤其 `:370`；`evolution-core/src/policy.ts:102-106`）。shipped 组合里 policy 行覆盖 review 行值，还会告警（`index.ts:465-491`）。
- 后果：如果按 05:129/06:123 把参数卡迁成“每行 Config”，而 evolutionPolicy 不再承载这些字段，用户已配置的 `reviewMode`/interval 会失效；07 的“行为不变”无法成立。
- 修改要求：07 §1.2/§2 增加“优先级：用户 > policy > 行；`reviewMode`/`reviewMemoryInterval`/`reviewSkillInterval`/substantive 仍由 `evolutionPolicy` 快照承载；迁移后读数逐项一致”；05:129/06:123 明确 policy 行保留。

### P1-8 `evolutionPolicy` 控制面在 06 没有对应行，05:150 的“不再复制一整套 policy”表述可能被读成删除

- 位置：`05:150`、`06:112`（“policy 用 `approval.overrideOf/setPolicy` 读取，不再复制 policy”）；`06` 全文没有 `evolutionPolicy`/policy 控制面行。
- 代码事实：`evolutionPolicy` 是家族控制面，承载 `reviewMode`、两个 interval、substantive 三项、curator/memory 预算、citation/reference/archive 等（`evolution-core/src/policy.ts:48-75`、`:102-106`）；review 直接读它（`index.ts:448-491`）。平台 approval policy 的读取已经由家族自行派生（`evolution-approval/src/index.ts:325-332` 用 `approval.overrideOf`），没有“整套复制”。
- 修改要求：05:150 改成“平台 approval policy 只读 `overrideOf`（设置用 `approval.setPolicy(agent, …)`，`interaction/user-approval/src/index.ts:213-222`、`:271-280`）；`evolutionPolicy` 的 review/curator/预算/写策略字段全部保留”；06 §9/§10 加一行 policy 控制面（owner=evolution-core）；验收“policy 不双写 = 不复制 approval policy，不是删 evolutionPolicy”。

### P1-9 UI：把 `sessionPanelActivities` 当“运行中名单”会吞掉 durable run/review 历史

- 位置：`05:163`（“不要自建第二套运行中名单”）、`06:135`（“运行中工作用 sessionPanelActivities”）、`06:137`（“无第二套运行状态名单”）。
- 代码事实：现有界面不是“运行中名单”：merge 面板同时渲染 active 与 **last** run（`evolution-merge-ui/src/client/MergeRunStrip.ts:8-20`），数据来自 durable `RunRegistry`（`evolution-ui/src/panels/history/host.ts:42-52`）；历史 StatsPage 渲染 review 列表/汇总（`evolution-ui/src/panels/history/client/StatsPage.ts:183-224`），数据来自 activity 账本（跨会话、跨重启）。
- 后果：按现文删“第二套运行状态名单”会把 last-run/review 历史视作重复删掉；`sessionPanelActivities` 只是 in-turn live 展示，不能回放重启后的 run/review。
- 修改要求：05:163/06:135/137 改成“live 活动用 `sessionPanelActivities` 补充；durable run 索引/最后运行/review 历史的现有面板保留（RunRegistry + activity 账本），不重复造 live 名单”。

### P1-10 06 §8 没点名维护探针（`maintenance_probe`）这个模型可见工具

- 位置：`06:88-93`（入口只写 `evolution-maintenance`，验收只写“维护扫描/报告”）；`05:136` 只写 maintenance authoring；`07:93` 写了一行“维护探针”。
- 代码事实：`maintenance_probe` 是独立的模型可见工具（`evolution-maintenance/src/tools.ts:67-76`、`:126`；纯计算 `probe.ts:13-27`、`:49-60`），与 maintenance 的 authoring subagent 不是一条路径。
- 修改要求：06 §8 的“当前入口/不删/验收”补 `evolution-maintenance/src/{probe,tools}.ts` 与 `maintenance_probe` 工具；05 §5.5 加一句“maintenance 的模型可见行与 probe 工具保持，不并入 authoring”。

### P1-11 “一次到位”在实现内容上仍有未定终态（发布内容二义）

- 位置与形态：
  - `05:74`（“物理合并是后续 DCR，不作为 0.68.0 的发布阻断项”）与 `05:76`（“必须做的合并只有低风险项”，含 merge-engine 并入）自相矛盾；`05:81`（“再决定是否物理拆包”）。
  - `05:44`/`05:164`/`05:225`、`06:68`、`03:43`：Typert/exact fetch 取决于 spike 结果，发布时可能是两套或一套。
  - `05:177`、`06:167-170`：API catalog “可读之前保留生成事实”，发布时可能同时存在生成事实与 inspect provider。
  - `05:129`、`06:123-124`：“参数聚合视图迁移期保留，表单逐项迁”，发布物可能双控制面。
  - `05:212/216/218`、`06:179`：“双读窗口后删”“保留旧路由直到 Remote spike 通过”“不删域/侧车直到投影等价证明”。
- 判定：这些不是“多版本”，但都是“发布内容未定 + 后续阶段再删”，与“一次性到位”冲突。
- 修改要求：逐项在 0.68.0 前定死终态，写成“发布只含 A，不含 B”：
  - 包拓扑：要么 0.68.0 完成 merge-engine 并入，要么明确“本版本不做物理合并，且不列入必须项”，删掉“后续 DCR/再决定”。
  - 传输：发布前决定“切换 Typert”或“exact fetch 为唯一传输、client-kit 传输层不删并改写 05:79 的包拓扑目标”；不能以 spike 结果作为发布二义。
  - 平台事实：发布前决定“inspect provider 为唯一事实源并删生成表”或“生成表为唯一事实源、不做 inspect 平台表”；不能两条都留。
  - 参数：发布前决定“平台表单覆盖并删参数卡”或“参数卡为唯一控制面”；删“迁移期保留”。
  - 数据：允许“数据迁移窗口 + 只读旧 head”，但不允许“旧路由/旧写入并行”；把 05:216 改为“迁移在 0.68.0 发布前完成，旧路由不保留”。

### P1-12 `03:38` 的“明确 0.68.0 未完成”退路必须删除

- 位置：`03:38`。
- 后果：与 00:9-11、03:72-75 的一次性到位承诺直接冲突；PTC-only review 是功能，不是可选实验。
- 修改要求：改成“PTC-only review 按 P0-1 的最终决定在 0.68.0 内完成；未完成则不得发布”。

### P1-13 `03:11`“review 子路径”表述与 aux 无 child 的目标冲突

- 位置：`03:11`。
- 后果：若 review-child 最终被删除（P0-1 的无 child 方案），就不存在需要改的“review 子路径”；若保留，则要按 P0-1 的例外显式写。当前表述两边都像。
- 修改要求：与 P0-1 结论保持一致，改成“PTC 分支的会话创建按最终决定处理（无 child 则删除 review-child；保留则用 prepare/enter/announce 重建）”。

### P1-14 06/07 没写 `inject` 的回归探针

- 位置：`07:1.2` 只写行为；`06` 无。
- 代码事实：mutation probe `beh-review-inject-fallback` 把 `reviewMode` 默认值钉在 aux（`packages/evolution-review/tests/review-inject.mutation.json:2-11`；`delivery.ts:12-19` 说明它保留兼容模式的理由）。若删 `inject` 或改默认，门禁会红。
- 修改要求：07 §1.2/§6 加“mutation probe `beh-review-inject-fallback` 保持绿；如确要删 inject，需单独 DCR 并同步改探针，不得静默丢弃”。

## 4. P2（表述/覆盖精度，不影响判定但应顺手改）

1. `05:135` 的 `ctx.ptcRuntime.run({program, bindings, ...})` 签名错：应写 `run(resolve(request))`（`packages/ptc-runtime/ptc-runtime/src/index.ts:174,181`）。并入 P0-1 修改。
2. `06 §7 验收`（`06:82`）缺“父前缀缓存复用 + 父 Session 无 prompt/tool append + 阈值/节点”；应直接引用 07 §1–§3。
3. `07:43` 的“memory signal 计 1”要补“skill signal 同样计 1”（代码 `signals.ts:230,235`），否则 skill 侧的加权语义没有验收。
4. `07:72` 已写 sessionScoped；补充 `reviewEnabled` 总开关（`index.ts:175,354,809`）也保留。
5. `05:109`“平台 skill-filesystem 可作为低优先级 provider 或降级”应写清组合：0.3 web-app 在 host 面禁用该行、由 preset 自持（`packages/bundle/web-app/cordis.patch.yml:639-650`；preset `presets/cordis.patch.yml:123-131`），家族 provider 仍 rank 390（`evolution-skill-discovery/src/catalog/index.ts:52-69,300-390`）。
6. `05 §6.1`（`05:211-218`）区分“数据只读窗口”（可保留）与“代码双读/双路”（不保留）；`05:212`“双读窗口后删”容易被实现成代码双读。
7. `06:9-16`/`06:132-137` 的“逐步/按 spike 结果”建议改为发布终态描述（与 P1-11 一致）。
8. `05:150` 的“家族只保留自己的策略字段”与 `06:112`“不再复制 policy”应统一为 P1-8 的写法。

## 5. 逐条核对

### 5.1 `reviewMode:'aux'` 四项不变量

| 要求 | 代码事实 | 当前文档 | 结论 |
|---|---|---|---|
| 父会话冻结前缀 | `review-executor.ts:65-78`（`captureReviewBoundary`，`session.seq!==seq` 拒绝）；`index.ts:884`（事务内冻结）、`index.ts:1259-1263`（启动前再校验 seq） | 00:31、07:11-25、03:27 已写；05:53/134 只写“保留执行器” | 保持（07 已覆盖）；05/06 应引用 07 并补入口清单（P1-1） |
| 无 child Session | native aux 无 child；PTC-only 会建 detached child（`index.ts:1224`、`review-child.ts:78-127`） | 00:31、07:22 写“无 child”；07:84 又保留 PTC 伪 child | 自相矛盾，P0-1/P1-2 |
| 无 parent append | review 循环用本地 messages（`review-executor.ts:425`、`:570-582`、`:647-664`）；仅结果 notice 会 append（`index.ts:1324-1337`、`:1021-1066`） | 00:31/07:21 写“无 parent append”；07:27 验收“事件数不变” | 需限定“prompt/tool 不 append；notice 例外”，P1-6 |
| 父前缀缓存复用 | `runReview` 用父 `sessionId` + 冻结 `messages/tools/toolHistory`（`review-executor.ts:570-582`），首轮 `cacheMiss`/`cacheReadTokens` 记账（`:511`、`:600-616`）；平台 `GenerateOptions` 仍按 sessionId 发送（`packages/llm/llm/src/types.ts:564-605`），平台侧按 session 缓存键的说明见 `packages/experimental/auto-review/README.zh.md:113` | 00:31、07:14/27 已写；05/06 未写 | 07 覆盖；05/06 应写明“同一父 sessionId + 逐字节同前缀，不改写前缀/不换 Session”，并加进 06 §7 验收（P2-2） |
| `inject` 只是兼容模式 | 默认 aux（`index.ts:178`）、`inject` 定义（`index.ts:111-115`）、四行 plan（`delivery.ts:27-123`）、加载告警（`index.ts:496-498`）、mutation probe（`tests/review-inject.mutation.json:2-11`） | 00:31、07:29-32、03:29 已写 | 保持；补 probe（P1-14） |

### 5.2 阈值与节点

| 要求 | 代码事实 | 当前文档 | 结论 |
|---|---|---|---|
| `reviewSkillInterval`/`reviewMemoryInterval` 默认 10 | `evolution-core/src/constants.ts:124-125`；`policy.ts:102-103`；`review/index.ts:350-351,368-369` | 00:32、07:40-41 | 保持 |
| `skillReviewCompletionMinToolCalls=20` | `constants.ts:133`；`index.ts:353,935`；`shouldCompletionReview` `:1439-1441` | 00:32、07:47 | 保持（07 未写默认值，只写“累计>=20”，可补） |
| substantive 3/200/500 | `constants.ts:134-136`；`signals.ts:220-222`；`index.ts:865-867` | 00:32、07:42 | 保持 |
| turn 无工具调用计 1、memory/skill signal 计 1 | `signals.ts:230,235`（`signal ? 1 : max(1, toolCalls)`） | 00:32、07:43 | 保持；07 需补 skill signal（P2-3） |
| 阈值触发不 mid-task | `index.ts:912-923`（只 `mergeDue` + 一次 `dueWarned` 警告） | 00:32、07:45 | 保持 |
| 完成 turn 才 deferred cadence | `index.ts:840`（`completed`）、`:896-910`（completed 先走 cadence plan） | 00:32、07:60 | 保持；07 §3 节点顺序需按 P1-5 修 |
| completion 通道一次性 | `debt-book.ts:37,131-139`；`index.ts:929-940`（`markCompletion`）、`:785`（拒绝时 rollback） | 00:32、07:47 | 保持 |
| 计数何时清零 | aux：`index.ts:878-887`（固化 debt 的同一事务清零）；inject：notice settle（`:657-680`、`:928`） | 07:46 写“消费点交付时清零” | 需改（P1-5） |
| `reviewWakeInject`/`reviewNotice` | `index.ts:141-149,192-193`；`:1057-1059`（followup vs inject）；`:1027-1044`（notice 抑制与未结窗口） | 00:32、07:70；07 未写 `reviewNotice` 细节 | 保持但补（P1-6） |
| 总结开始节点 | `turn/end`+`reason.kind==='completed'`（`:840`），cadence/完成通道二选一（`:902-940`） | 00:32、07 §3 | 保持；节点顺序修（P1-5） |

### 5.3 其他功能（对照 05/06 矩阵与代码）

| 功能 | 矩阵位置 | 代码核实 | 结论 |
|---|---|---|---|
| PTC review | 06:77-82；05:135/229；07:84 | 伪造 child 原因 `review-child.ts:4-12`；nested append `ptc.ts:597-610`；allowlist 由 `index.ts:1218-1239` + `review-ptc-channel.ts:39-56` | 机制错（P0-1） |
| 后台 pending 审批 | 05:57/148-151；06:106-115 | 平台 approval 需 open turn（`packages/interaction/user-approval/src/index.ts:243-249`）；userQuestions 拒 subagent（`packages/interaction/user-questions/src/index.ts:144,301-302`）；家族 pending 用 storageDomain 三表（`evolution-core/src/constants.ts:31-33`、`evolution-core/src/state/domain/index.ts:170`） | 保持；06:113 的“Typert spike 通过再迁 route”是条件路径（P1-11） |
| merge authoring | 05:136/169-170；06:62-71/139-148 | `evolution-core/src/subagent/kernel.ts:70-112`（restricted preset + activation）；`evolution-merge/src/index.ts:273-274`（真实 subagent channel） | 保持 |
| SkillProvider rank 390 / 同步 invalidate / 行级 filter | 05:94-109；06:7-16 | `evolution-skill-discovery/src/catalog/index.ts:52-69`（rank）、`:90-100`（include/exclude/invocation）、`:300-390`（provider + registerProvider）；平台 `skill` 支持 control.invalidate（`packages/skill/skill/src/index.ts:292-295,411`） | 保持 |
| 命令解析/help/i18n | 05:128；06:117-126 | 平台 commands 是扁平注册（`packages/interaction/commands/src/index.ts:32,60-78`） | 保持 |
| activity/feedback/replay/threat/policy/skillUsage | 05:121/182-186；06:99-104 | 账本/回放/threat 均在 `evolution-activity`；review 历史也是该账本（`evolution-activity/src/index.ts:161,547-561`） | 大体保持；policy 控制面无矩阵行（P1-8）、review 账本未列（P0-3/P1-1） |
| 维护探针 | 07:93；06 §8 未点名 | `maintenance_probe` 工具（`evolution-maintenance/src/tools.ts:67-76,126`） | 覆盖不足（P1-10） |
| UI | 05:159-165；06:132-137 | durable run/review 历史 UI（`MergeRunStrip.ts:8-20`、`history/host.ts:42-52`、`StatsPage.ts:183-224`） | 有吞掉风险（P1-9） |
| review 事件链 | 05/06 未列 | `review-scheduled/completed/plan-applied/review-error`（`index.ts:64-78,723,1339-1393`），下游 activity/replay/StatsPage | 未覆盖（P1-1） |

### 5.4 “是否真的到位”：旧/新双路径审计

| 类别 | 当前文档 | 判定 |
|---|---|---|
| 版本双阶段 | 00:9-11、03:3-5/72、05:3/263、06:5/194、07:3 全部只发 0.68.0 | 已修，符合 |
| Session/tools/React 双实现 | 00:25、03:50、03:73 明令一次替换、不留兼容分支 | 符合 |
| 传输双路径 | 05:164/225、06:68、03:43：spike 通过才切，否则保留 exact fetch | 发布内容二义（P1-11），需先定死终态 |
| 平台事实双路径 | 05:177、06:167-170：API catalog 可读前保留生成事实 | 二义（P1-11） |
| review 状态双事实 | 05:120/193 投影 vs 07:48 持久 ReviewState | 冲突（P0-3） |
| 参数/表单双路径 | 05:129、06:123-124：参数卡“迁移期保留” | 二义（P1-11） |
| 包拓扑延后 | 05:74/81：物理合并“后续 DCR / 再决定” | 与“一次到位”冲突（P1-11）；或明确本版本不做且不列为必须 |
| 数据迁移窗口 | 05:211-218：旧 head 只读/migrate state 窗口 | 允许数据回滚窗口；不允许旧路由/旧写入并行（P1-11/P2-6） |
| 内部阶段 S1–S6 | 03:16、05:235-244、06:194 | 同一版本内部顺序，符合用户“内部可分批”的口径 |

## 6. leader 应修改的具体条目

### 00-执行摘要.md
- 00:31 保留（aux 四不变量已对）；补一句“review 结果 notice 是唯一允许的父会话写入（`reviewNotice` 控制），不违反无 append”。
- 00:32 补 `reviewSkillInterval=10`/`reviewMemoryInterval=10` 的“策略 > 行”优先级与 `reviewNotice` 语义；`skillReviewCompletionMinToolCalls=20` 写默认值。
- 00:33 的“PTC review”改为“PTC-only review 的最终机制见 05/07（native 无 child；PTC 例外或替代方案已定）”，避免与 P0-1 矛盾。

### 03-迁移执行清单.md
- 03:11 按 P0-1/P1-13 改“review 子路径”的写法（无 child 则删 review-child；保留则 prepare/enter/announce 重建）。
- 03:12 删除“dynamic restricted preset 管 allowlist”的表述；PTC 按 P0-1 的唯一方案写。
- 03:27-30 保留；在 03:28 补“优先级：用户 > policy > 行”。
- 03:38 删除“或明确 0.68.0 未完成”；改为“按 P0-1 决定在 0.68.0 内完成，否则不发布”。
- 03:43 补“发布前定死单传输；若 spike 不切换，exact fetch 为唯一传输并改 05:79 包拓扑目标”。
- 03:47 补“平台服务表/生成事实二选一，发布前定死”。
- 03:49 区分数据只读窗口与代码双读（P2-6）。
- 发布门 03:54-62 增加：父前缀缓存读数、父 Session 无 prompt/tool append、review 事件链下游、durable run/review 历史 UI、`maintenance_probe`。

### 05-宏观重构设计-平台原生.md
- 05:53 的“不能删”清单补：`delivery.ts`、`debt-book.ts`、`review-notice.ts`、`session-state.ts`、review 投递层、`evolutionPolicy`、review 事件链。
- 05:120 改写：可投影的只有 `evolutionSignals`；review 计数/debt/in-flight/notice/completion 走 `evolutionState`（对齐 07:48）。
- 05:121 的跨会话清单补“review 历史/StatsPage 账本”。
- 05:129 补“reviewMode/interval/substantive 仍由 evolutionPolicy 快照承载；参数卡与平台表单二选一，发布前定死”。
- 05:135 PTC 段按 P0-1 重写（删 preset 保证 allowlist；写明 child 例外或独立 bindings；`ptcRuntime.run(resolve(...))`）。
- 05:137 删除 structured_output 用于 review；只保留 maintenance/合并 child。
- 05:150 改为 P1-8 的写法（保留 evolutionPolicy 字段；approval policy 只读 overrideOf/setPolicy）。
- 05:163 改为“live 用 sessionPanelActivities 补充；durable run/review 历史保留”。
- 05:164/05:177/05:225 按 P1-11 定死单路径（传输、平台事实）。
- 05:193 表行按 P0-3 拆成“派生统计/已提交信号 → projection；审查状态/debt/in-flight → evolutionState；review 历史 → activity”。
- 05:240 删除“ctx.ptcRuntime/现有 restricted preset”的混写，引用 P0-1 的最终机制。
- 05:74-81 按 P1-11 决定物理合并是否在 0.68.0 做；删“后续 DCR/再决定”或明确“本版本不做且不列必须项”。
- 05:212/216/218 改为“迁移在发布前完成；旧 head 只读保留，旧路由/旧写入不保留”。
- 05:248-258 验收增加：aux 缓存读数、父 Session 无 prompt/tool append、阈值/节点（引用 07）、PTC 最终机制、review 事件链、durable UI、`maintenance_probe`。

### 06-功能与代码迁移矩阵.md
- 06 §7（77-82）全表重写：
  - 当前入口补 `delivery.ts/debt-book.ts/review-notice.ts/session-state.ts` 与 `runOnTurnEnd`。
  - 当前实现补 reviewMode aux/inject、cadence/completion、notice/debt/one-shot、事件、并发 8。
  - 新接口删除 structured_output 与“dynamic restricted preset 管 allowlist”；PTC 用 P0-1 的最终机制。
  - 不删补投递/债务/通知/`ReviewState`/事件 + consumers/`inject` 兼容。
  - 验收补：缓存读数、父 Session 无 prompt/tool append、阈值 10/10/20、substantive 3/200/500、deferred 节点、completion 一次、notice 窗口、`beh-review-inject-fallback`。
- 06 §8（88-93）补 `maintenance_probe`/`probe.ts`/`tools.ts` 到入口与验收。
- 06 §9（99-104）补 review 账本与 review 事件消费；06 §10（110-115）按 P1-8 写 policy；06 §11（123-124）删除“迁移期保留”二义；06 §12（135-137）按 P1-9 改写“live vs durable”；06 §15（167-170）按 P1-11 定死平台事实；06 §16（179）同步。
- 06 §18（194-201）删“Typert spike 后才切”的发布二义，改为发布前已定的单传输。

### 07-功能保持与行为不变量.md
- 07:21-22 按 P1-2/P1-6 拆“native 无 child / PTC 例外 / notice 例外”。
- 07:27 验收按 P1-6 限定测量窗口。
- 07:46/07:59-60 按 P1-5 修正清零与 boundary 冻结条件。
- 07:84/07:102 删除“dynamic restricted preset 管 allowlist”“structured_output 等价”的表述，引用 P0-1/P0-2 的最终机制。
- 07:101 删除 `snapshotEvents`，改 `readEvents`（P1-3）。
- 07:112 改为 `MAX_INFLIGHT_AUX_REVIEWS=8` 并区分平台 subagent limit（P1-4）。
- 07 §2 补“默认值/优先级”；§3 补 `reviewNotice` 细节；§6 补 mutation probe 与 durable UI/事件链（P1-1/P1-14）。

## 7. 建议的真机验收读点（替代“单测绿”）

1. **aux 缓存复用**：同一条真实会话，触发一次 aux review；从 `evolution/review-completed` 的 `usage.cacheReadTokens`/`cacheMiss` 读（`index.ts:1339-1376`、`review-executor.ts:511`），确认首轮命中父前缀；同时比对 review 前后父 Session 事件数（排除结果 notice）。
2. **父 Session 无 prompt/tool append**：review 期间记录父 Session 的 `seq` 与事件类型；断言无 review prompt/tool 事件；结果 notice 单独按 `reviewNotice` 配置验证（`index.ts:1324-1337`）。
3. **阈值/节点**：按 07 §3 的 turn 序列（10 工具调用前不触发；未完成 turn 只 debt+warn；completed turn 恰一次 deferred；下一任务段重新计数；completion 20 一次）。
4. **PTC-only**：在 PTC 预设、无 native aux 工具的真实会话触发；验证 review 完成、allowlist、并发隔离、restricted preset 不参与（P0-1 后的最终机制）。
5. **review 事件链/UI**：`review-scheduled/review-completed/plan-applied` 下游 activity/replay 有记录，StatsPage 的 review 列表/汇总有数据；merge 面板 last-run 在重启后仍在。
6. **pending/命令/维护探针**：后台跨回合审批一次；`/evolution` 子命令 help/别名；`maintenance_probe` 12+1 signal 中至少 library/skill 各一条；`beh-review-inject-fallback` mutation 绿。

## 8. 关键代码证据索引（便于复核）

- aux 执行/边界：`packages/evolution-review/src/{index,review-executor,delivery,debt-book,review-notice,session-state}.ts`
- PTC：`packages/evolution-review/src/{review-ptc-channel,review-child}.ts`；`packages/evolution-platform/src/review-child.ts`
- 阈值：`packages/evolution-core/src/{constants,signals,policy}.ts`
- review 历史/UI：`packages/evolution-activity/src/index.ts`；`packages/evolution-ui/src/panels/history/{host.ts,client/StatsPage.ts}`；`packages/evolution-merge-ui/src/client/MergeRunStrip.ts`
- 平台：`packages/session/session-projection/src/index.ts`；`packages/subagent/subagent/src/{structured,types,activation}.ts`；`packages/core/tool-registry-ptc/src/ptc.ts`；`packages/ptc-runtime/ptc-runtime/src/index.ts`；`packages/core/session/src/session.ts`；`packages/core/session-data/src/augment.ts`；`packages/core/tools/src/registry.ts`；`packages/interaction/{user-approval,user-questions,commands}/src/index.ts`；`packages/core/agent/src/runtime-types.ts`；`packages/skill/skill/src/index.ts`
