# R29 — 架构 / 长期最优 / 反屎山透镜（第十轮，v11）

- 评审对象：`MODEL-WHITELIST-DESIGN.v11.md`（sha256 `122992c1…51d9`）、`COPY-DECK.md`（sha256 `e174953e…fe9c`）——均与委托值一致，已亲算。
- 源码基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（实际 `7befffaa33622451ac9edf0f679c93e106d8638a`）；rc5 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。只读；未改实现、未跑宿主/浏览器/安装。
- 预算实跑：`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`（仓库根 `node_modules/typescript` 是悬空项，默认跑会 `CANNOT-DECIDE`；用 rc5 的 TS 才得到 AST 结果）：rows **1492/1500**、platform **3891/4000**、shared **2659/2712**、client **8192/10000**、fn.ge80 **29/30**、fn.max **160**（`rows/review.ts apply`）、`SettingsPage=80`、`ReviewPage=85`、`createReviewPorts=98`、`buildRunChecks=90`、`CuratorPage=90`、`maxFile=598`（vault）、tests.maxSpec 922、scripts 7404。
- **裁决：`changes-required`（0 高 / 3 中 / 8 低）。**

v11 对 R26 三项中项的“方向”都是对的：`off-by-switch` 已独立成支（`:80,:86,:87`）；`feedbackDegraded` 改为与 `feedback` 同级（`:73`）；`route-unreadable` 已进入 gate 判别联合与 10 条文案（`:114-115,:127-128`）；`modeOn` 三态/恢复默认/保存回读刷新/8 字段禁用也已写细。但冻结正文仍有 **三处自相矛盾/不可落地的合同**，不是观点分歧，是实现者按字面写就会 tsc 失败或 UI 状态算不出来：

## 一、中（阻塞）

### M1 `modeOn` 三态无法从声明的 `WhitelistSnapshot` 导出（on-invalid 下 raw mode 丢失）

- 证据：v11 `:64` 定义 `readWhitelist → WhitelistSnapshot {state, models, count, invalidCount, readError?}`，**没有 raw mode / modeOn 字段**；`:70` 却要求 `modeOn：仅 raw mode===true→true；字面 false/undefined→false；非布尔/读取错误→null`；`:71` `whitelistView(snapshot, reviewMode?, degraded?)` 只接 snapshot 与 reviewMode/degraded，却要产出 `{..., modeOn, ...}`；`:135` 开关按 `modeOn` 分三态；`:137-140` 三态修复出口都依赖它（非布尔 mode 隐藏开关但保留修复入口；raw true+bad list 开关可见为开、可直接关；off+坏名单开关为关）。
- 反例（按 `:64-67` 逐条推）：① `mode=true` + list 含坏条目 → `state='on-invalid', invalidCount=1, models=合法子集, readError=false`，期望 `modeOn=true`（`:138`）；② `mode="yes"` + list 合法 → `state='on-invalid', invalidCount=0, models=[...], readError=false`，期望 `modeOn=null`（`:140` 隐藏开关）。两者在声明的 Snapshot 上**字段完全同构**，任何纯函数都无法区分。`evaluateEnable` 不看 mode 尚可工作，但 `modeOn` 不能。
- 最小修正：`readWhitelist` 返回的 Snapshot 增 `rawMode: 'true'|'false'|'invalid'`（或直接 `modeOn: boolean|null`，读取错误另由 readError 表达）；`:64/:70/:71` 按新字段改写；`G0-12` 增 `mode="yes"` × 合法名单 / `mode=true` × 坏名单两条单测断言 `modeOn` 与开关可见性相反。不要靠 `state` 或 `invalidCount` 反推（上两例 invalidCount 0 与 1 也不唯一）。

### M2 `ReviewViewPayload` 判别式的“层级/形状”仍自相矛盾：`data.view.degraded` 与 `ReviewViewOk = ReviewViewData & {degraded?…}` 不能同时成立

- 现有源码：`shared/contract.ts:103` `ReviewViewPayload` 是**内层** view（`enabled/mode/settings/state/...`）；`:104` `ReviewViewData = {feedback: FeedbackView[]; view: ReviewViewPayload}`；`:96` `FeedbackView` 是行类型；`client/models/review.ts:22-28` 的 `normalizeReview(data: ReviewViewData)` 直接读 `data.view.enabled/mode/lastRun`；`client/workbench/pages/Review.tsx:31` 直接 `normalizeReview(review.snapshot.data)`。
- v11 `:72` 字面：`正常载荷 ReviewViewOk = ReviewViewData & {degraded?: false, feedbackDegraded?: true}`（即 `degraded/feedbackDegraded` 在 **data 顶层**，`data.view` 仍是旧的 `ReviewViewPayload`）；同一句又要求 `ReviewPage/Review.tsx 先判 data.view.degraded===true`，`:72` 末尾还写 `view.degraded 与 whitelist.degraded 同源同值`；`:73` 明确 `feedbackDegraded` 与 `feedback` 同级（顶层）。`:72` 又说 `降级载荷 ReviewViewDegraded = {degraded:true, whitelist?:...}`（没有 `feedback`、没有 `view`），同时 `rows 包 whitelistView(...)`。
- 三种读法互斥：若 `degraded` 在顶层，`data.view.degraded` 不存在，`normalizeReview` 的收窄也没有类型依据；若 `data.view` 是判别联合，则 `ReviewViewOk = ReviewViewData & …` 把外层 data 塞进内层 view（`ReviewViewData.view: ReviewViewPayload`，而 Payload 又含 `ReviewViewData & …`）构成循环且 `data.feedback` 不存在于 Ok 的 `view`。另外正常载荷的 `whitelist` 挂在 `data.view.whitelist` 还是 `data.whitelist` 全文未写，降级载荷的 `whitelist` 又是顶层；Section/controller 无法按一个路径取。`normalizeReview` 若仍收 `ReviewViewData`，tsc 不会强制调用前已收窄（现有调用点 `Review.tsx:31` 即先例）。
- 最小修正（任选其一，全文统一，不能两说）：
  - 推荐“内层判别”：
    ```
    interface ReviewViewData { feedback: FeedbackView[]; feedbackDegraded?: true; view: ReviewViewPayload }
    type ReviewViewPayload = ReviewViewOk | ReviewViewDegraded
    type ReviewViewOk = { /* 现有 9 字段 */; whitelist: WhitelistView; degraded?: false }
    type ReviewViewDegraded = { degraded: true; whitelist: WhitelistView }
    ```
    `ReviewPage` 先判 `data.view.degraded===true` 渲染 0b，再以 `data.view` 为 `ReviewViewOk` 调 `normalizeReview`（签名收 `{feedback, feedbackDegraded?, view: ReviewViewOk}` 或 `data: ReviewViewData & {view: ReviewViewOk}`）；Section 两态都读 `data.view.whitelist`（degraded 必带）；`feedbackDegraded` 留在顶层。
  - 或“顶层判别”：`ReviewViewOk = ReviewViewData & {whitelist: WhitelistView; degraded?: false; feedbackDegraded?: true}`、`ReviewViewDegraded = {degraded: true; whitelist: WhitelistView}`；则 `ReviewPage` 判 `data.degraded`、Section 读 `data.whitelist`；删掉所有 `data.view.degraded` / `view.degraded` 措辞（`:72,:167,:221` 相应改）。两种都不引入双轨；不要同时保留 `degraded` 与 `whitelist.degraded` 两个“唯一标记”（`:72` 现在两种写法都出现，G0-12 应断言只有一个服务端来源）。
- 同时把 `ReviewViewData` 的定义行、`ReviewViewOk` 是否含 `whitelist`、`normalizeReview` 的入参类型、Review.tsx 判空路径写成代码级签名；这是上一轮 M2 的残留，不能以“G0-12 加 tsc 断言”代替合同本身闭合。

### M3 归因体系仍有两处把“治理路由读不到”写成 `read-error`，且矩阵把 curator 路由故障错挂到 auto 复核列

- 已写对的：`:114-115` gate 真值表 `on→try readGovernanceRoute(config)，抛错→deny route-unreadable`；`:128` `read-error 仅用于白名单配置本身读不到；route-unreadable 用于治理路由配置读不到；config-invalid 仅用于白名单配置无效`；`:127` 两条 route-unreadable 文案；`:69` helper 分 `read-error / review-settings-error / config-invalid`。
- 仍然写错的：
  1. `:131` 末句：“**+on 时 gate 读 route 抛错→read-error**”——与 `:115/:128` 直接冲突，且 `:127` 的 route-unreadable 文案明确要求“检查整理设置”而非“检查配置服务”。实现者若按 `:131` 编码，`route-unreadable` 永不产生，10 条文案里第 9/10 条成死文案。
  2. `:187` 矩阵行“选择性 curatorProvider/Model 读错 + on”：auto 列写“**read-error**（若 route 读不到→gate deny read-error）”，curator 列写“**gate deny read-error**”。两处都错：auto 复核只读 `review.*`（`review.settings()` 见 `domain/review/service.ts:63-85,334-335`），不读 curator 路由，选择性 curatorProvider/Model 读错时 auto 应**不影响**（正常按名单评估、不记任何白名单诊断）；gate 应 deny `route-unreadable`。
  3. 同表 `:186` 的 off 行只写“legacy 旧行为”，未写选择性 provider/Model 读错 + off 时 auto 也不受影响；建议一行写死：auto 永不读 `curator.*`。
- 最小修正：`:131` 改“+on 时 gate 读 route 抛错→deny `route-unreadable`（文案/诊断均 route-unreadable；`read-error` 仍仅白名单两键读错）”；`:187` auto 列改“不读 curator 路由，正常评估/无白名单诊断”，curator 列改“gate deny `route-unreadable`；不调模型/不写”；`G0-12` 四组故障（全键抛 / 选择性 review 设置错 / 仅白名单两键错 / 选择性 curatorProvider/Model 错）分别断言 auto 诊断、gate reason、UI/命令文案，且断言 route-unreadable 的文案不含“白名单/加入白名单/配置服务”，read-error 的文案不含“整理设置”。

## 二、低（不阻塞，建议同轮清掉；不改变上述裁决）

- **L1 文案条数“8 条 vs 10 条”三处不一致**：v11 `:118` 标题“op×reason 完整文案（8 条）”实际列 8 条 + 第 5 组 2 条 = 10；`:221` G0-11 写“+8 组 op×reason+…”；`COPY-DECK.md` §6 首句“8 条 op×reason 完整句”而同节末尾写“逐条断言 10 组”。统一为 10 条/10 组（5 reason × 2 op），否则静态 key 测试/G0-11 会按 8 条漏掉 2 条。
- **L2 rows 预算：可迁出行数被高估，“≤1460 / ≤1490 / 硬门 1500”三个目标并存**：v11 `:89` “目标 rows ≤1460”，`:215` “rows ≤1490”，硬门 1500。实算 `rows/review.ts`（227 非空）：`deliver` 40（`:131-170`）+ 接口 14（`:35-48`）+ `recordOf` 3 + `messageTextChars` 16 + `emptyTurn` 3（`:50-73`）= 76；若只迁 deliver+接口（54），`recordOf/messageTextChars/emptyTurn` 仍被保留的 listener（`:171-229`，59 行）使用，则 1492−54+43..65 = **1481..1503**，按设计自己给出的上界 65 会撞穿 1500 硬门、更到不了 1490。要到 `:215` 说的 1422 基线，必须把 `recordOf/messageTextChars/emptyTurn` 也迁到 `domain/review/auto-delivery.ts` 再由 rows 反向 import（或把 accumulator 处理整段迁出），净省 ~74。请写死“迁移清单 + 反向 import”或把增量上界压到 ≤52；同时把目标统一为一个数（建议 `rows ≤1490`，硬门 1500）。
- **L3 platform 预算口径：`review-aux ≤100` 与现状矛盾，净增未逐文件列**：`platform/review-aux.ts` 现 137 非空/142 总行（`createReviewPorts` 一个函数 98 行），`:215` 写“platform 余 109（model-policy ~35–50 + view-safe ~30–45 + review-aux ≤100 等）”无法相加（35+30+100=165 > 109），应是想写“review-aux 增 ≤10”。按源码净算：+model-policy 35–50 +view-safe 30–45 +curator-model +18–25（现 50 非空） +merge-aux +3–5 +review-aux +2–5 −routes 20–25（现 590） −commands 20–25（condense 移出，现 564）≈ **+48..80 → 3939..3971**，余 29–61，理论可行但无余量再塞任何额外 helper；请把每文件净增写死、删掉 `review-aux ≤100` 歧义，并把兜底从“view-safe 合并/精简”改为具体可退项（如 `feedbackViewOf` 保留在 routes、view-safe 只放 curator report 包装），在 Slice 1 首个 commit 跑 `verify-budget` 再签。
- **L4 fn.ge80 只剩 1 个空位，`deliverCompletedTurn` 未纳入分配**：实跑 ge80=29/30，现有占位含 `SettingsPage=80`、`ReviewPage=85`、`createReviewPorts=98`、`buildRunChecks=90`、`CuratorPage=90`；非 apply 函数硬门 ≤100（`verify-budget.mjs:45-53,220-236`）。v11 `:215` 写“新函数全部 <80；SettingsPage 可≤100仍占同一槽”，但 §3.2 的 `deliverCompletedTurn` 要覆盖 non-completed/off/非前台/readError/settings 两种错/off-by-switch/skip 诊断/allow/inject-ack 全部分支，按旧 deliver 40 行 + 新增分支估算很容易 ≥80；`ModelWhitelistSection`/controller 同理。它一旦 ≥80 就吃掉第 30 槽；此后任何新函数或 `SettingsPage/ReviewPage` 超 100 都直接 fail。请预先点名拆分（如 `legacyTurnEnd`/`skipAuto`/`emitAutoSkip`；`ModelWhitelistPanel`/`ModelWhitelistSummary`；`useWhitelistDraft` + `useWhitelistSave`），或明确“`deliverCompletedTurn` 允许占第 30 槽，其余新函数必须 <80”，G0-10 第一件事实测 AST。`createReviewPorts` 只要把 `:48` 改成 `selection ?? (agent as …).model?.current?.()`、签名加可选参，可维持 98–99 行，不必抽 helper。
- **L5 `off-by-switch` 的“无 plan”不是不变量（TOCTOU）**：`turnEnd` 自己再读一次 `this.settings()`（`domain/review/service.ts:334-341`）；auto 在 `:85` 先读一次判 `off-by-switch`，两次读之间用户若把 `reviewEnabled` 从 false 改回 true，`turnEnd` 可能返回非空 plan（aux/inject）。`:86` 写“走既有 turnEnd（无 plan…）”；若分支只是 await 后忽略 plan，aux 的 pendingDebt 已持久但没有执行、inject 计划被丢弃且未 ack。最小修正：off-by-switch 与 legacy 共用“turnEnd→按返回 plan 交付”的执行器（aux 走 pinned=undefined 旧路径、inject 走现有注入），仅在诊断/测试标签上区分；或分支显式检查返回 plan 并处理；补一个“disabled→enabled 同 tick”单测。另：disabled×非前台在 `:84` 提前静默 return（不调 turnEnd），disabled×前台走 off-by-switch，两种分支不同；`:86` 的测试“disabled×强/弱/非前台”请在矩阵加一行写明，避免被读成 disabled 下非前台也调 turnEnd。
- **L6 `readWhitelist`“任一 get 抛错→readError”与 I5①“mode false/undefined→off（即使名单坏）”边界需写明**：只读 `review.modelWhitelist` 抛错而 `review.modelWhitelistMode` 可读为 false 时，按 `:65` 是 `on-invalid+readError`，不是 `off`；写门会全拒、auto 走 read-error，即使模式已关。这是 fail-closed 的可辩护选择，但 I5① 的“即使名单坏”只覆盖值坏不覆盖键读抛错，且 `:25` I1 写“off（仅可读且 mode 字面 false/undefined）”，`:70` modeOn 读错→null。请在 I5/§1.4 明确“选择性 list 键读错 + mode=false → readError（不复用 off）”，并加 G0-12 一条；否则 UI 会出现“模式关但写全拒/只显示读失败”的意外。
- **L7 `/evolution condense` 归入 `CuratorService` 后新增行可用性依赖与域→命令回写端口**：现 `commands.ts:402-428` 直接用 `deps.config/deps.skills/deps.write`，不依赖 `evolutionCurator` 行；新设计 `commands.ts` 薄壳 `serviceOf('evolutionCurator').condense(...)`（`:117`），curator 行未挂载/不可用时 condense 从可运行变为 SERVICE_UNAVAILABLE；且 domain 服务要接一个由命令层注入的 `write` 捕获端口。单入口+同 gate 的方向正确，但这是新行为边界，请写进 §1.4/矩阵并在 G0-11 加“curator 行未挂载时 condense 的结果”断言；`CondenseWritePort` 形状与失败映射（`write.execute` 抛 `EvolutionError`/审批 pending 时命令如何呈现）也要写死，不能留给实现自由发挥。
- **L8 “review 行/模块未激活→读返回 undefined→off”与“写门挂 runtime”交叉行读取的口径**：挂门在 `rows/runtime.ts`、`readWhitelist(config)` 从 configEditor 读 `review.*` 键（`:99`），而 I5⑤（`:29`）把“模块未激活”等同于“读返回 undefined”。若 review 行被禁用/未挂载但其 config 条目仍留在 profile（configEditor 是否仍返回该 entry 未验证），runtime 门会继续按残留 mode=true/list 拒绝写入，auto 却因 review 行不存在不运行——与 I5⑤/`:40`“随模块关闭”不一致。请 G0-9 明测“review 行禁用但 config 保留”两种情况（entry 消失 vs 保留）并写死期望：建议明确以“review 行未激活即 off”需在 runtime 门可观测行激活，或反向明确“写门只看配置、与 review 行是否挂载无关（fail-closed）”；无论选哪个都要写进 I5 与矩阵，不能依赖“读返回 undefined”这个未验证假设。

## 三、实锤 / 需验证 / 未验证

**实锤（本轮亲读源码/实算）**：

- M1：v11 `:64,:70,:71,:135,:137-140` 字面；`readWhitelist` 自称“唯一读/解析”而 Snapshot 无 raw mode；`whitelistView` 签名只接 snapshot。
- M2：`shared/contract.ts:96,103-104` 现类型；`client/models/review.ts:22-28`、`Review.tsx:31` 直接消费；v11 `:72,:73,:167,:221` 字面（`ReviewViewData &`、`data.view.degraded`、`view.degraded`、`whitelist?:`）。
- M3：v11 `:115,:128` 与 `:131,:187` 字面冲突；`domain/review/service.ts:63-85,334-335` 证明 auto 只读 review 设置、不读 curator 路由；`shared/contract.ts:111` `CuratorViewData` 现无 `llm/reportDegraded`。
- 预算：如上实跑；`rows/review.ts:35-48,50-73,131-170,171-229` 非空行逐段计数 14/3+16+3/40/59；`platform/review-aux.ts:45-142`=98 非空；`client/workbench/settings/SettingsPage.tsx:12`=80（AST）；`Review.tsx:14`=85；`verify-budget.mjs:45-53` 函数门。
- 其他已核事实：`domain/review/aux-queue.ts:7-11,57-61` 无 model；`aux-delivery.ts:29,54` 现 createPorts 三参、run 后读 settings；`rows/curator.ts:38-44,66-74`；`rows/merge.ts:24-29`；`merge-aux.ts:19-31`；`curator-model.ts:14-22`；`service.ts:135-146` `#settings()`=`readCuratorSettings` 全量键；`commands.ts:402-428` 现 condense 顺序；`rows/runtime.ts:43-74,142-149` 挂门位置与 catch 关 home；`client/platform/config-forms.ts` / `context.ts:39-43` `mutate(ops, expectedRevision)` 冲突返回 false；`rows/row-kit.ts:114-122` `liveConfigPort`；`shared/contract.ts:150-206` `PARAM_CATALOG` 99 行；`platform/tool-events.ts:357-400` `attachToolEvents` 静默降级先例。

**需验证（设计已列 G0 但本报告不能当通过）**：

- M1/M2/M3 修正后的 tsc 收窄与 DOM：`modeOn` 三态 × 开关显隐 × 修复出口；`data.view.degraded` 严格判别；`normalizeReview` 只在正常分支调用；`feedbackDegraded` 空反馈不显示假空态；10/10 文案与诊断 reason 一一对应；四组故障注入（全键抛 / 选择性 review 设置错 / 仅白名单两键错 / 选择性 curatorProvider/Model 错）下 auto 诊断、gate deny、命令/UI 文案。
- `readWhitelist` 的 reader 实际来源（rows/runtime/curator/merge 四处）在 `liveConfigPort` 下是否都“自捕获”且行为一致；review 行禁用/config 保留时 runtime 门的真实读数；review 行未挂载时 `curator` 行/`condense` 的可用性。
- 预算全部是估算，需 Slice 1 落最小编译骨架后跑 `verify-budget --typescript …` 实测：rows、platform、shared(+20–32 是否够 `WhitelistView/Enable` 9+ 字段与判别式)、fn.ge80（deliverCompletedTurn/Section/controller 是否 <80 或占第 30 槽）、ReviewPage/SettingsPage ≤100、createReviewPorts ≤100、routes ≤600、service.ts ≤600。
- 其余 G0-1..15 全部未真机（prepend 双注册/后注册 ask/dispose、ALS 并发/旧 aux、routeTracker 真 feed、`origin`/job child、保存回读刷新/冲突、8 语 key 实计、verify-parity V1 重算 sha、fresh profile 目录等），本轮只读未验证。

**未验证/外部边界（沿用并须认可）**：文件/shell/run_code/脚本/外部同步旁路；review 模块未激活→off（见 L8 未闭环）；旧 aux 运行中开模式不半途终止；diagnostics 不持久；`--deep`/learn job child 工具面；多 prepend 顺序；真实模型/桌面/8 语/390/暗色/读屏；真实模型发布硬门；`curatorProvider/Model` 在 fresh 目录不可见→G0-11 停升版。

## 四、仍成立 / 做得好的方面（不因上面问题否定）

- 单一读/解析 `readWhitelist` + 纯 `evaluateEnable`/`evaluateDelivery`/`evaluateToolGate` + 单一 `reviewHeadline`：方向是反双轨的；`whitelistFailureReason` 把“复核设置读错”独立成 `review-settings-error` 是对的（只需修 M3 的残留与调用点穷举）。
- gate 判别联合（legacy/route/deny）与三方法端口（`available/complete/completeLegacy`）比旧“工厂读 config + 单 complete”清晰；`complete(input,route)` 必填 route、`completeLegacy` 委托唯一 `readGovernanceRoute`（v11 `:109` 已明写委托，R26 L6 闭合）；`merge-aux` 读 route 放既有 try（`:110`）、off 不解析 route 保留旧行为。
- `off-by-switch` 独立成支且不写白名单 skip 诊断/不清 accumulator 的方向正确（仅需处理 L5 的 TOCTOU 与矩阵补行）；`review-disabled` 仅 aux 用、auto 用 off-by-switch 的分工可解释。
- `feedbackDegraded` 作为 `feedback` 同级局部标记、不牵连整页 degraded、不显示假空态；`curator.view` 的 `reportDegraded` 不带 `llm`；`viewStatus` loading/error/ready 三态与 `refreshFailure` 边界、保存/回读/刷新三结果、冲突“采用最新值/保留我的选择/取消”、恢复默认安全顺序与 modeOn 三态修复出口：产品语义细，方向正确（待 M2 形状与 L 项闭合后可由实现验证）。
- `platform/view-safe.ts` 不是过度拆分：routes 590/600 非空、feedback/curator report try/catch 抽出是合理的 fault-isolation seam（且不 import domain），只是预算与职责需按 L3 写死；`rows/review` 只接线、domain `auto-delivery` 承接编排的方向正确。
- `review 行配置+runtime 跨行只读`、`complete/completeLegacy`、`merge-aux try`、`feedback/report` 局部降级、`prepend` 先 deny、`C2 冻结/V1 显式 DCR`、`G0-1..15/Slice 1–3`、真实模型发布硬门：这些长期边界本身成立，未发现新的高/中架构债（除 M1–M3）；V1 计数/硬编码清单与 `verify-parity.mjs` 的 360/99/44、G06 259/6/95 对得上（`:216` 已列，未发现漏项）。

## 五、替代方案 / 推荐

- 对 M1：不要新增“modeOn 服务端再读一遍配置”第二权威；让 `readWhitelist` 一次读同时产出 `{rawMode, snapshot, modeOn}`（或 `snapshot.modeOn`），`whitelistView` 纯组合。备选“在 view 侧单独读 mode”会产生两次读不一致（保存中间态），不取。
- 对 M2：推荐内层判别（见 M2 推荐形状）：维持 DTO 顶层 `{feedback, feedbackDegraded?, view}`，view 内判别，whitelist 随 view 走（normal/degraded 同一路径）；`normalizeReview` 只接 `ReviewViewOk`，用类型把“先判 degraded”变成编译期约束而非约定。备选顶层判别也可，但必须删 `view.degraded` 并把 Section 路径统一到 `data.whitelist`；不要两套。
- 对 M3：reason 词表保持 5 个 gate reason + `review-settings-error`/`review-disabled` 两个 skip-only；`route-unreadable` 唯一对应治理路由读取失败；auto 永不读 curator 路由，诊断里不出现 route 相关 reason。helper 可扩为 `gateFailureReason(snapshot, routeError?)` 统一 gate 的 `read-error/config-invalid/route-unreadable`，避免三处手写。
- 对预算：先落最小编译骨架（只加类型/空函数/移行）跑 AST 再冻结，特别是 rows 迁移清单与 `deliverCompletedTurn` 的拆分点；比冻结文字后再“超了再说”更省一轮评审。

## 六、必须修清单（阻塞项，全部闭合才可转 pass/pass-with-nits）

1. **M1**：给 `WhitelistSnapshot` 增 raw mode（或 `modeOn`），使 on-invalid 下 raw true / 非布尔可区分；改 `:64/:70/:71`，加 `mode="yes"`×合法名单、`mode=true`×坏名单单测断言 `modeOn` 与开关显隐。
2. **M2**：按所选层级重写 `ReviewViewPayload/ReviewViewOk/ReviewViewDegraded/ReviewViewData` 的代码级定义（含 `whitelist` 必填位置、`feedbackDegraded` 顶层），统一 `ReviewPage` 判别路径、`normalizeReview` 入参、Section 取 `whitelist` 路径；删 `view.degraded` 与 `data.view.degraded` 二者之一及 `whitelist.degraded` 双来源措辞；G0-12 tsc/DOM 断言以该定义为准。
3. **M3**：`:131` 与 `:187` 的 `read-error`→`route-unreadable`；`:187` auto 列改为“不读 curator 路由、正常评估/无白名单诊断”；`:186` 补同一句；加 G0-12 四组故障归因断言（route-unreadable 文案不含“白名单”，read-error 文案不含“整理设置”）。
4. **L1–L8 建议随 v11 修订一并清掉**（不改架构，均为口径/清单/边界补全；其中 L2/L4 的 AST 实测是 Slice 1 第一件事，L3 的 `review-aux ≤100` 必须删，L5 的 plan 处理与 L8 的模块边界需在设计正文写死）。

（本评审只读，未写实现代码；本文件为唯一写入。）
