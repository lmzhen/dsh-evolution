# 模型白名单模式（Model Whitelist）设计 v16（第十四轮评审后修订；第十五轮候选）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅**前台会话**按轮次实际使用模型命中白名单时，自动复核（技能总结/记忆保存）才运行；名单外模型不能**通过插件写入工具**修改技能或记忆；只允许「插件内辅助」；开关与多选白名单在设置页；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，HEAD `7befffaa3`（`0f1257a09` 之后仅审计文档提交，产品源码无差异）；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审历史：…→ v9（`187804c6…`）→ 八轮 R22/R23/R24 → v10（`1943b153…`）→ 九轮 R25/R26/R27 → v14（`d92c415b…`）→ 十三轮 R37/R38/R39 → v15（`ecfe3e5c…`）→ 十四轮 R40/R41/R42（`reviews/round-14/`、`REVIEW-ROUND-14.md`）→ **本 v16**。单一规范正文；历史裁决见各 `REVIEW-ROUND-N.md` 与 `reviews/`。
- 状态：仅设计，无实现代码、未发布；配套 `COPY-DECK.md` v16。实现前过 §5 G0；**三位全新独立评审均 `pass`/`pass-with-nits`（无高/中阻塞）才算通过**。
- 长期标准（用户）：长期最优、不屎山化；不双写/不补丁堆叠/不静默失败/不以“可后置”放行架构债。

## 1. 范围、用户确认、不变量、边界

### 1.1 用户确认（硬约束）

1. 空列表阻止开启；模式关闭时可先配置名单。
2. 第一版不做搜索框（按提供方分组多选；不筛选/不全选/不清空全部/不设硬上限）。
3. 运行位置「阻止 + 提示，不自动改写」：只支持「插件内辅助」；关闭不自动回滚 reviewMode；手工 inject+白名单如实显示实际值+警告+「改为插件内辅助」。
4. 白名单放「会话回顾」卡最下面独立子节；不新增第 8 卡/新 row/新模块；review 行缺失时功能随模块关闭（标准 all/host 恒含）。
5. 允许名单外模型只读/搜索技能及读记忆视图，仍写 usage/read-evidence 统计；不算修改内容；白名单只阻止自动复核与 `memory`/`skill_manage` 写入。

### 1.2 机制一句话

**自动复核**：仅前台会话 completed 轮、该轮全部 `assistant/message.source` 模型路由在白名单 → 由最后路由 P 执行 aux；否则不触发、不记债务、不通知（非前台静默无诊断）。**写入**：`memory`/`skill_manage` 写调用在 root `tools/pre-execute`（prepend）被拦；调用所属模型（aux pinned/UNKNOWN；否则 `lastUsed`→`requestHeader()`）不允许→完整可行动英文错误。**curator**：自动 tick、手动 curator run、工作台 curator.run、`/evolution condense` 的模型步骤都经同一 domain gate；`off` 不门控；`on` 拒绝时跳过模型步骤（确定性规则照常；merge 不管）。**默认关闭**与 0.78.0 一致（§1.3 例外注记）。

### 1.3 不变量

- **I1 关闭无副作用（边界）**：`readWhitelist` 得 `off`（仅可读且 mode 字面 false/undefined）→ auto 走 legacy（不预读 settings、不记白名单诊断、原 turnEnd；turnEnd 自身读取/失败/原有 `auto-review-delivery-failed` 保留）；写门 allow；curator/condense 不门控。**全键 readError 属 fail-closed 非 off**；关闭前已入队且带 pinned 的旧 aux 关闭后仍用 pinned（保留强轮入队模型；文档/矩阵写明）。
- **I2 强轮次才自动复盘**：仅 completed 前台轮、`state='on'`、所有 assistant 路由非空且在白名单→`{kind:'allow',pinned:last}`；否则不调 turnEnd、不增/耗债务/不改 completion/不通知。非 completed 轮一律现有 turnEnd（不记白名单）；`reviewEnabled===false` 走现有 turnEnd 无 plan/无白名单诊断；非前台静默无诊断。
- **I3 谁执行谁受限**：aux 由 pinned P 或 UNKNOWN；工具归属：aux 内 ALS（pinned/UNKNOWN），其他 `lastUsed`→`requestHeader()`；不用 current/pending；UNKNOWN 在 on 时 deny model-unknown、off 忽略。
- **I4 写入拒绝时序**：root `tools/pre-execute` 用 `{prepend:true}`；保证相对**已注册的非 prepend 监听器与平台 approval/ask** 先 deny；多 prepend 顺序依赖加载顺序（auto-review 先 `await next()` 兼容；后注册 prepend ask 属 G0-3 边界）；最低宿主 rc5；prepend 注册失败/不支持→attach-failed（诊断+抛出 Error）+runtime apply 失败；被拒不产生 DB/file 写入；不声称跨所有扩展绝对第一。
- **I5 fail-closed 五场景**：① 可读且 mode 字面 false/undefined → `off`（即使名单坏）；② mode true+合法非空 → `on`；③ mode true+空 → `on-empty`；④ mode true+坏值/非布尔或读抛错 → `on-invalid`（`readError` 独立）；⑤ `createWhitelistReader.isReviewActive()` false（`safeGet(ctx,'evolutionReview')===undefined`；review 行未挂载/禁用）→ `off`（**即使 loader.entries() 保留旧 review 配置**；UI/自动复核/写门/curator 门全随模块关闭；G0-9 三探针：entries 不含→off；entries 含保留配置但 `evolutionReview` 不存在→off；active 且存在→按配置；写门/curator 门同样传 reader）。仅 ①② 放行；on-empty/on-invalid/readError 拒写/跳过；不宣称无条件 fail-closed。
- **I6 边界**：不经模型的用户动作（`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete`、用户审批/拒绝、迁移）、merge 命令不拦；curator 所有模型挑选/改写（自动 tick、手动 curator run、工作台 curator.run、`/evolution condense`）过治理路由门（off 不门控）；确定性规则照常；只读/搜索不拦仍记 usage/read-evidence；`feedback`/`pin`/`unpin` 属写；手动 review/learn 弱写仍拒；`--deep`/nominate job prompt 只读，job child 工具面 G0-8。
- **I7 配置不丢**：目录/刷新/失败/只读/冲突/取消不自动改/清名单；仅显式保存移除或确认恢复默认才清；坏条目保留原值直到显式修复；目录失败仍可移除已保存项；readError 不写任何内容。
- **I8 结构**：不自动跨字段写、不新增 row/card/route/error code、不改平台；不双写/不跨行复制（写门跨行只读 review 配置）；client 不解析白名单配置，只消费 `review.view`；单一快照权威；治理 gate 必填；`ModelRoute` 类型在 shared（platform 不 import domain）。

### 1.4 边界（UI 更多说明 / COPY-DECK / docs / 发布记录）

- 白名单 = **自动复核 + 通过插件写入工具（memory/skill_manage）+ curator 的模型挑选/改写步骤**；**不拦** shell/文件编辑/run_code/脚本直接改物化技能/记忆文件/DB、外部编辑经 external sync 导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；不改平台文件/沙箱；文案只用「通过插件工具」。
- 只读/搜索不拦；usage/read-evidence 仍记；`feedback` 属写。
- 前台 = `session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；`side`/`rewind` 视为用户可见前台；子代理/job child 在 on 时不触发自动复核（静默无诊断）；写门对所有会话按自身模型（job child 只读；子代理弱拒/强允）；off 保留现有行为；G0-8/14。
- curator：自动/手动 run/工作台/condense 的模型步骤门控；确定性规则照常；merge 不管；跳过文案按 op×reason 专用、报告/工作台/命令可见；失败不显示为模型不可用；G0-11。
- review 模块未激活/读返回 undefined→off（随模块关闭）；读取抛错→on-invalid+readError（UI 隐藏可写控件只重试）；标准 all/host 恒含；G0-9。
- `reviewEnabled=false`+白名单 on：自动复核停用；写门/curator 门仍按快照；复核页/Section 说明。
- 诊断 200 条进程内环形不持久；非前台不记；不展示 lastSkip；诊断页/文档写“本次运行期间保留，重启清空”。
- 文件/shell/外部同步旁路；真实模型/桌面/8 语母语/390/暗色/读屏未验；发布门槛 §1.4。

## 2. 源码事实（已核）

- `assistant/message` 在每步结算后、工具批次前追加，`message.source={kind:'model',provider,model}`（`agent.ts:548-575`、`message.ts:192-195`）；失败重试只写 `assistant/attempt`（`:503-530`）；`request/header` 仅 initial/resume/change/series（`agent.ts:125,657-673`）——轮次路由只看 assistant source。
- `modelSelection.lastUsed` 投影（`model-selection.ts:73-91`、`session-projection/index.ts:561-579`）；`Session.requestHeader()`（`session.ts:189`）；`current()`=pending??lastUsed??options（`:106-121`）不用于归属。
- `tools/pre-execute` 公开 waterfall（`tools/src/events.ts:18`）；`PreToolDecision` deny `{kind:'deny',reason,info?}`（`contracts.ts:473-485`）；执行体字段是 `exec.name`/`exec.arguments`（`:249-262`，不是 `args`）；pipeline 先 waterfall 后 approval（`:312-340`）；`Error: <reason>`+durable info（`:328-338`）；rc5 Cordis `prepend`（`vendor/cordis/src/events.ts:319-327`，auto-review `index.ts:745-785` 先例；后注册 prepend 为 LIFO、ask 不调 next 属 G0-3 边界）。
- `review.settings()`/`analyzeReview` 同源未捕获读配置（`service.ts:51-86,587-590`、`analyzers.ts:184-185,69-87`）；`liveConfigPort.get` 全键抛（`row-kit.ts:105-122`）；`view()` 先 settings 后 analyze（`:587-590`）；`refreshFailure` 是 query 层字段（`client/core/query.ts:94-107`），不是服务端 payload；`feedbackViewOf(deps)` 在 route 级（`routes.ts:336-347,376`）。
- `ackDelivery(false)` 仅回滚 completion one-shot（service `:310-324`；aux cadence 保留 `:467-473,516`）；aux 生命周期/旧 aux 无 pinned 存在；`ctx.on` 缺失 `attachToolEvents` 静默（`tool-events.ts:363-366`）；`RowContext` 无 on（`row-kit.ts:20-25`）。
- curator：`run()` 先 `#settings()`（`service.ts:365-370`）→ `#nominate` 的 `model.complete` 在 try/catch 内（`:299-321`）；condense 原在 `commands.ts:402-428` 直接建端口/complete/写；`platform/curator-model.ts:14-22` 工厂读 config 并内联默认；`rows/curator.ts:38-44` 每次用 `host.config` 重建端口；`merge-aux.ts:19-31` 调 port（只读，不改写）；`report.ts:100` 无 skipped；`service.ts:392-393,414`；`run.ts:249-251`；`client/models/curator.ts:36-87`；`Curator.tsx:45-72,112-145`；`routes.ts:377-393` `curator.view` 仅 `{status,suppressed}`；`commands.ts:142-153,304-306`。
- 诊断：`domain/policy/ports.ts:26-33` detail:string；`routes.ts:80`；`Diagnostics.tsx:116` 只显示 raw；`diagnostics.ts:173-179` 动态 `t(AREA_PLAIN[var])`；200 条（`ports.ts:32-55`）。
- 运行位置：`SettingsField.tsx:58-63` 等值改回 Save 隐藏但 drafts 保留；`settings-ops.ts` 仅保存/恢复清 draft；`Rows`/query 现有 workbench `q.review`。
- 预算实测：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、fn.ge80 29/30、fn.max 100、row apply 160/200、`createReviewPorts` 98/100、`SettingsPage` 80、ReviewPage 85、buildRunChecks 90、tests.maxSpec 922/1000、scripts 7404/8000；**maxFile 598/600 是 `vault/vault.ts`**；`platform/routes.ts` 为 **590/600**；`domain/review/service.ts` 为 **573/600**；`rows/review.ts` 仅 227 非空行（234 行）——不是 maxFile。rows：domain 纯 reducer + rows 薄 listener；rows ≈1395 + 其他 +46–73 ≈ **1441–1468**（若 rows/review 取 140 → 1478，必须先迁 `runDeep` 14 再接线；目标 ≤1470/硬 1500）；目标 ≤1470、硬 1500；超 1470 迁 `runDeep` 14/停下 DCR。
- C2/V1：`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661` 硬编码 360/99/44；新增 V1 需显式 DCR 修改 C2 常量不动、加 `V1_PARAMS` 2 项、360→362、sha、G06 259→261/6/95、E3 copy 46、`PARAM_CATALOG` 101；`/evolution params` 101；`/evolution params` 99+2；`PARAM_CARDS` 8 C2 `f`+2 V1 `v1`；config-schema 46；settings-save 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；i18n 46。

## 3. 最终设计（唯一规范）

### 3.1 类型、配置、唯一快照、view 状态

- `shared/model-whitelist.ts`（~8–12 行）：`ModelRoute {provider,model}`（domain/platform/rows/client 可 import；platform 不 import domain）。
- 配置字段追加 `reviewConfig` 末尾（volatile）：`review.modelWhitelistMode` 宽松叶子 `z.any().default(false).volatile()`；`review.modelWhitelist` 宽松数组 `z.array(z.unknown()).default([]).volatile()`（G0-6；若需类型化叶子用覆盖合法 JSON 标量/数组的 union，仍不让坏值拒载 row）；`E3_DEFAULTS.review` 两默认。
- **`readWhitelist(reader: WhitelistReader)`**（唯一读/解析；**`WhitelistReader {get(key):unknown; isReviewActive(): boolean}`（必填，不再可选）**；自捕获；**`isReviewActive()===false`→直接返回 `off` 快照（即使 loader.entries() 仍含 disabled review 的保留配置）**；**唯一工厂 `rows/row-kit.ts` 的 `createWhitelistReader(ctx, config)`**：`get` 走 `liveConfigPort`，`isReviewActive: () => safeGet(ctx,'evolutionReview') !== undefined`（惰性；`safeGet` 已有 row-kit:72-82 先例；rc5 无 `host.rows`/rows 注册表，不用不存在的 API）；**auto/aux、`rows/runtime` 写门、`rows/curator` gate、`rows/review` 一律传该 reader**（不写 `readWhitelist(config)`/`readWhitelist(host.config)`）；review 行未提供 `evolutionReview` → off；G0-9 三探针×写门/curator/auto→ `WhitelistSnapshot {state, models, count, invalidCount, readError?, rawMode: unknown, modeOn: true|false|null}`：**rawMode=原始 mode 值**；`modeOn` 在 readWhitelist 内按 rawMode 派生（readError→null；rawMode===true→true；字面 false/undefined→false；其他→null）；任何键读取抛错（即使 mode=false 但 list 键抛错）→readError fail-closed。
  - 任一 get 抛错 → `state='on-invalid'`、models=[]、count=0、invalidCount=1、readError=true。
  - 成功：mode 字面 false/undefined → 解析 list（合法子集/坏数）→ `state='off'`（off 不因 list 坏拒绝）；mode 字面 true → 继续；其他类型 → `on-invalid`（合法子集/坏数）。
  - list：undefined→[]；数组→逐项校验 `{provider,model}` 非空字符串（trim、忽略多余字段），保序去重（`routeKey=JSON.stringify([trim(provider),trim(model)])`，大小写敏感）；任何坏条目→on-invalid（models=合法子集、invalidCount=坏数）；非数组→on-invalid（models=[]、invalidCount=1）；mode true+合法非空→on；true+空→on-empty。
- **`evaluateEnable(snapshot)`**：`readError`→`{ok:false,reason:'read-error'}`；`state==='on-invalid' || invalidCount>0`→invalid；`count===0`→empty；否则 `{ok:true}`（不看 state；off+合法非空可开；mode 非布尔也 invalid）。
- **`whitelistFailureReason(snapshot, settingsError?)`**：`snapshot.readError→'read-error'`；`settingsError===true`（白名单快照可读但 `review.settings()` 读错）→**`'review-settings-error'`**；否则 `'config-invalid'`；所有调用点使用（auto/aux/记录；不内联三元、不把复核设置读错说成“白名单配置无效”）。
- **`modeOn`**（已包含在 Snapshot/View）：仅 raw mode===true→true；字面 false/undefined→false；非布尔/读取错误→null；测试 `mode=true`+坏名单→true 与 `mode="yes"`+合法名单→null 可区分。
- **`whitelistView(snapshot, reviewMode?, degraded?)`** = `{state,count,invalidCount,models,reviewMode: reviewMode ?? null,readError,enable,modeOn,degraded}`；`reviewMode` 取同一次 review view 的 `v.mode`（degraded 时 null；不用 fallback aux 做判定）。
- **wire 形状（对齐现有 `contract.ts:103-104`）**：`ReviewViewData { feedback: FeedbackView[]; feedbackDegraded?: true; view: ReviewViewPayload }`；**`view` 内层** `ReviewViewPayload = ReviewViewOk | ReviewViewDegraded`：`ReviewViewOk`=既有内层字段 + `whitelist?: WhitelistView`（`degraded?: false`）；`ReviewViewDegraded = {degraded:true; whitelist?: WhitelistView}`；`feedbackDegraded` 仅在外层（数组不变）；不合成 enabled/统计/aux。`WhitelistView`/`WhitelistEnable`/`ReviewViewOk`/`ReviewViewDegraded` 类型放 shared。**`Review.tsx` 顺序：先判 `data.view.whitelist?.readError===true`（优先级 0）→ 再判 `data.view.degraded===true`（0b）→ 均短路渲染对应文案+重试（不读统计/空态/空发现）；仅正常且非 readError 才 `normalizeReview(data.view, data.feedback)`（签名 `normalizeReview(view: ReviewViewOk, feedback: FeedbackView[]): ReviewModel`；不依赖外层 TS 窄化；R34 TS6 实测：只窄化 `data.view` 不窄化 `data`，拆参解决）**；`feedbackDegraded===true` 时反馈统计显示 `—` + 局部句，不显示“还没有反馈记录”；Section 读 `data.view.whitelist/degraded`，readError 优先。**`safeReviewView(run: () => ReviewViewPayload): ReviewViewPayload` 归 `domain/review/safe-review-view.ts`（`safeReviewView` 包整个 view）、`domain/review/context.ts`（ALS 唯一实例）（新 ~15–25 行）**，包**整个 `review.view()`**（含 settings、analyze、`states()`、`home.read(getMeta('review.last'))`、`parseJsonObject`）；catch→`{degraded:true}`；rows 一行 `safeReviewView(() => review.view())` 后包 whitelist；`routes.ts:233` overview 消费 `view()`：degraded→`reviewFindings:null`（与现 catch 等价）；G0-12 注入 states/home.read/parseJson；**G0-12 加 readError+degraded 同真→优先级 0、overview degraded→null**。
- **反馈/整理局部降级**：`ReviewViewData` 保持 `feedback: FeedbackView[]`，新增同级 **`feedbackDegraded?: true`**（不放进数组元素）；`feedbackViewOf(deps)` 失败→空数组+`feedbackDegraded:true`，**不设 view/whitelist degraded、不隐藏 Section/ReviewPage**；反馈区显示 `反馈数据读取失败，暂时无法显示反馈信息。`（不显示“还没有反馈记录”假空态）；`Review.tsx` 的“反馈”统计在 `feedbackDegraded` 时显示 `—`（不是 0）。`curator.view` 的 `svc.report()` try/catch 失败→`reportDegraded:true` 且不返回 `llm`；工作台“上次结果”显示 `上次整理结果读取失败，暂时无法显示。`；G0-11/12。
- **Section/ReviewPage 数据源与 viewStatus**：controller 经现有 workbench `review.view` 查询（`q.review`）取 `whitelist`；**`inactive`：`q.review` 失败且为 `SERVICE_UNAVAILABLE`（review 服务未提供；`platform/op-kit.ts:79-82`、`routes.ts:376`、`rows/review.ts:116`）** 或 **transport unmounted/notFound（无 code；路由未注册：runtime 行关闭/attach-failed 抛错时 `runtime.ts:143` 未注册；`transport.ts:137`）**；缓存旧 payload+refreshFailure 且路由 unmounted 同样 inactive→不渲染 Section/Note、不显示错误句、**不冻结/不禁用既有 8 字段**、ReviewPage 保持既有不可用态（不是 error）；**仅 active 但 `view()`/payload 失败才 degraded；查询层失败才 error**；G0-7/G0-9 对照 row-inactive vs active-but-error。`viewStatus: 'inactive'|'loading'|'error'|'ready'`：**`inactive`（见上）；`loading`（首载无 payload 且未失败，或 `refreshing===true`，含重试中）**→`正在读取白名单状态…`（不显示假开关/旧值、禁开关/字段）；**`error`（非 refreshing 且 `refreshFailure` 或首载失败；缓存旧 payload 的 readError/degraded 不参与）**→**固定文案 `无法读取复核状态，请重试。`** + `重试`（Section 隐藏自身开关/字段；ReviewPage 短路只显示本条；**不把旧缓存当实时**）；**`ready`（仅 fresh 成功且非 refreshing）**→按 payload **readError 优先于 degraded** 短路。G0-7 覆盖：缓存{ok,readError,degraded}×refreshFailure、refreshing 重试中、readError+degraded 同真。

### 3.2 轮次、前台、自动交付

- **路由记录**：所有会话（bounded TTL/cap；同型/复用 TTL store）在 `attachToolEvents` listener 的 `normalizeSessionFeedEvent` 后、`sessionAudited` 早退前喂 `routeTracker.observe(sessionId, normalized)`：turn-start→`{started:true,routes:[],last}`；assistant-message→取 `data.message.source`（kind model、provider/model 非空）保序去重、更新 last；无记录→`started:false` 累计；turn-end→同步 `take`+删除（无论 audited/completed）；TTL/cap 清理；不新增 raw；不改 tool-events。
- **前台**：`foreground = session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；rows 注入 `isForeground`；side/rewind 视为前台；G0-8/14。
- **`evaluateDelivery(snapshot, {started,routes,last,foreground,audited,reviewEnabled,reviewMode})`** 顺序（唯一）：1 `state==='off'`→`legacy`；2 `foreground!==true`→skip `not-foreground`（静默）；**3 `audited!==true`→skip `not-audited`（静默；自动复核沿用现有 `sessionScoped`/`sessionAudited` 范围，白名单不改它；`sessionScoped` 需 chat preset 暴露 memory/skill_manage 等工具，见 `tool-events.ts:315-335`；routeTracker 仍在 audited 早退前 observe，但不触发/不记诊断/不调 turnEnd）**；4 `reviewEnabled===false`→`off-by-switch`；5 `reviewMode==='inject'`→`requires-aux`；6 `started!==true||routes空||!last`→`model-unknown`；7 state on-invalid→(`readError?'read-error':'config-invalid'`)，on-empty→`empty-list`，任一 route 不在 models→`not-allowed`，否则 `{kind:'allow',pinned:last}`。
- **`auto-delivery.ts` deps**：`{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`（rows 注入 injectNotice/ackDelivery；domain 不 get('agents')）。`deliverCompletedTurn(deps,{sessionId,session,reasonKind,messages,routes})`：
  - 非 completed：直接既有 `review.turnEnd` 返回（不记白名单诊断；原 notice/aborted/pending debt 行为）。
  - 先 `snapshot=readWhitelist(reader)`；`off`→legacy：既有 `review.turnEnd`；aux push `model:undefined`；**不预读 settings**、不记白名单诊断；turnEnd 自身读取/失败按原样（`auto-review-delivery-failed`）。
  - 非 off：**先判前台**：`!isForeground`→静默 return（不记诊断、不调 turnEnd、不读 settings；写门独立 fail-closed）；**再判 `audited`：false→静默 return（沿用现有会话审计范围；不记白名单诊断/不调 turnEnd）；**
  - 前台：`snapshot.readError`→记 skip `read-error`、清理 accumulators、**不调 turnEnd/不读 settings**、return；否则 `try review.settings()`：抛错分两种——若 `snapshot.readError`→`read-error`（已提前），否则记 **`review-settings-error`** skip+诊断+清理+return（不调 turnEnd）；成功→`evaluateDelivery`。
  - **`off-by-switch`（`reviewEnabled===false`）**：**独立分支**，走既有 `review.turnEnd`（无 plan、无白名单诊断；其自身 notice/debt 行为按原样；不当作 skip、不清理/不跳 turnEnd）；测试 disabled×强/弱/非前台。
  - `skip`：`not-foreground` 不写诊断；其他 reason（含 `review-settings-error`、`read-error`、empty/config-invalid/not-allowed/model-unknown/requires-aux/no-pinned/review-disabled）写 `review.model-whitelist-skip` `{reason,roundModels,whitelist,disallowed}`（每字段总长≤80）；清理 accumulators；**不调 turnEnd**；completed 弱/非前台：不结算既有 inject notice window（留待允许强轮/off）、不合并 pending/aborted debt、不增 completion；重启不变；测试锁定。
  - `allow`：`review.turnEnd`；aux plan→`auxQueue.push(..., model:pinned)`；**turnEnd 后重新 `readWhitelist(reader)`**：若最新快照仍非 off 且 plan.mode inject→不注入、`ackDelivery(sessionId,plan,false)`、记 requires-aux、return；若最新快照已 off（模式已关，非“不可达”）→按现有逻辑不拦；G0-13 覆盖 TOCTOU。
- **turn pipeline：domain 纯状态机 + rows 薄 listener 适配**：新 `domain/review/turn-pipeline.ts`（~100–140；**零 platform import**）承接 routeTracker/accumulator/reducer/auto-delivery 决策（纯状态机）；**导出签名/状态**：`createTurnPipeline(deps): {observe(ev: NormalizedFeedEvent): void; take(sessionId): TurnRoutes | undefined; sweep(now: number): void}`；`TurnRoutes {started:boolean; routes: ModelRoute[]; last?: ModelRoute}`；reducer 输出 `{observe:'noop'|'accumulate'|'take', turn?: TurnRoutes}`；无 platform import/无 ctx；**rows/review 保留薄传输适配 listener（~55–65 行：platform `normalizeSessionFeedEvent`/`createSessionAuditedProbe`/`attachToolEvents` + `sweepDeadSessions`（`get('agents')` 周期清理，原 `rows/review.ts:180-181`；归属 rows 适配器）+ 调 domain reducer）** + view 一行 `safeReviewView(...)`+whitelist + stores/queue 装配（**~120–140 行**）；不把 listener 搬进 domain（避免 domain→platform）；`rows/runtime` 挂门 +9–12、`rows/curator` gate 闭包/两 service 端口 +25–40、`rows/row-kit` readers+`createWhitelistReader`+`on?` +12–18、`rows/merge` +0–3；**rows 目标 ≤1470、硬 1500**（1492 −(227−130)≈1395 + rows 其他 +46–73 ≈ **1441–1468**（review.ts 取 140 时 1478 → 触发迁 `runDeep` 14）；rows 目标 ≤1470/硬 1500；AST 实测；超 1470 再迁 `runDeep` 14/停下 DCR）；`rows/review.ts` 227 非空行、不是 maxFile。
- **aux/ALS**：
  - **`domain/review/context.ts`（新 15–20 行；零 platform import）**：`AsyncLocalStorage<ModelRoute|UNKNOWN>`；导出 `runWithReviewModel`/`currentReviewModel`/`UNKNOWN`；`ReviewService.run` 写；`rows/runtime` import 后注入 `attachModelPolicyGate` deps；platform 不 import domain；G0-4 同实例断言。
  - **`PendingAux` 增 `model?: ModelRoute`（pinned 必须随队列保存；强轮入队后切弱模型仍按 Pinned P）**；`push(plan,turn,messages,model?)`；`createAuxQueue` deps `readWhitelist`（闭包，不存 PendingAux）；`deliverAuxReview({plan,turn,messages,model,readWhitelist})`；`domain/review/aux-queue.ts`、`aux-delivery.ts`、`platform/review-aux.ts`、`rows/review.ts` 入文件/预算/TTL 测试。
  - 入口：先 `snapshot=readWhitelist(reader)`（reader 来自 `createWhitelistReader(ctx,config)`）；`snapshot.readError`→skip read-error+ack(false)+诊断+return（不读 settings/不调 LLM/不通知）；`off`→旧行为（有 pinned 用 pinned/无 pinned current()；不预读 settings；既有 notice 读取/失败按旧）；非 off→`try review.settings()`，抛错→按 `whitelistFailureReason(snapshot, true)`（→`review-settings-error`，不是 config-invalid）skip+ack(false)+诊断+return；再 reviewEnabled===false→review-disabled；inject→requires-aux；on-empty→empty-list；on-invalid→config-invalid；!model→no-pinned；不在 models→not-allowed；skip 不调 LLM/不通知/ack(false)/诊断；allow→`createPorts(llm,agent,tools,model)`→`review.run({modelRoute:model})`。
  - `ackDelivery(false)`（aux）：cadence 债务保留、completion one-shot 回滚；下一允许强轮再排；不产生 notice。
  - `createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? current()`；98–100 行；运行中开模式旧 aux 写被 UNKNOWN 拒；off 哨兵忽略。

### 3.3 写入门禁

- **挂载**：`rows/runtime.ts` 在 `ctx.provide('evolution',host)` **前**调用 `attachModelPolicyGate(ctx,deps)`；**先检查** `ctx.on`/`ctx.effect` 存在（`RowContext` 补可选 `on/effect` 类型），通过后 `ctx.effect(() => ctx.on('tools/pre-execute', handler, {prepend:true}))` 并返回 disposer；缺失/注册失败→记录 `model-whitelist.attach-failed` 诊断 + **抛出 Error（`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`）**，runtime apply 失败（不提供 `evolution`；memory/skill 行不挂载；不出现无门运行）。deps：`get`（读 sessionProjections）、`diagnostics`、`currentReviewModel`、`evaluateToolGate:(call)=>domainEvaluateToolGate(readWhitelist(createWhitelistReader(ctx,config)),call)`（reader 唯一工厂；不写 `readWhitelist(config)`）；platform 不读 config、不维护工具名单。
- **platform/model-policy.ts**（~35–50；不 import domain）：handler 对**每个** tool call 采集 `{tool: exec.name, args: exec.arguments, pinned: currentReviewModel(), lastUsed: readLastUsed(get, exec.agent?.session), requestHeader: readRequestHeader(exec.agent?.session)}`（**显式 name→tool、arguments→args 映射**；不读 current/pending；异常→null）→`evaluateToolGate(call)`；allow→next；deny→诊断（detail=JSON string）+`{kind:'deny',reason,info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}}`；不误调 next。
- **domain `evaluateToolGate(snapshot, call)`**：off→allow；受管工具仅 memory、skill_manage；skill_manage `args.action∈{inspect,list,review}`→allow（只读），其余/缺失/非字符串/未知/feedback/pin/unpin/extract→写；memory→写；其他→allow；路由：pinned===UNKNOWN→undefined；pinned route→用；否则 lastUsed→requestHeader→undefined；判定：on-invalid→(`readError?'read-error':'config-invalid'`)；on-empty→empty-list；route undefined→model-unknown；不在 models→not-allowed；on 命中→allow；返回 `{allow:true}` 或 `{allow:false,reasonCode,reason,diagnostic:{tool,action?,model,reason}}`；reasonCode ∈ not-allowed/model-unknown/empty-list/config-invalid/read-error；模板见 COPY-DECK §5（**逐字**：5 reason × 2 tool，含 [PROTECTED]/双语路径/tool/action/model 或 unknown/do not retry；skill_manage `<action>` 缺失/非法写 `action=unknown`；无省略号；快照测试）。
- 覆盖 native/PTC/aux/无 agent；readError/坏/未知拒；只读/其它放行；不改工具描述/schema/assets；无新 error code；**ALS/currentReviewModel 契约：无 ALS 上下文返回 `undefined`（不是 UNKNOWN；否则普通前台写会被误判 model-unknown）；UNKNOWN 只由 ReviewService.run 在 aux 无 pinned 时设置**；aux 内 pinned/UNKNOWN 优先；foreground/PTC 投影 lastUsed→requestHeader；current/pending 永不参与；测试 aux pinned/UNKNOWN/普通 undefined/off 忽略。

### 3.4 curator / condense（含选择性读错与 off 旧行为）

- **类型/端口**：`shared/model-whitelist.ts` `ModelRoute`；`platform/curator-model.ts` 唯一 `readGovernanceRoute(config): ModelRoute`（可抛）；`createCuratorModelPort(config,llm)` 返回 `{available():boolean; complete(input, route:ModelRoute):Promise<...>; completeLegacy(input):Promise<...>}`：
  - `available()` **只探测 llm**（不读 config；rows 包装 `ctx.get('llm')!==undefined`）；
  - `complete(input, route)` **必填 route**，只用传入值（不再读 config）；
  - `completeLegacy(input)` **委托 `readGovernanceRoute(config)`** 解析旧路径（可抛；由 `#nominate` 既有 try/catch 降级 `NEEDS_LIVE_SESSION`/unavailable，确定性规则照常；allowed-route 的 `complete` 失败同样在既有 try/catch 内处理）；仅 off 允许路径使用；
  - `merge-aux` 显式 `readGovernanceRoute(config)` **放在既有 `try` 内**（`merge-aux.ts:30` 起）后调 `complete(input,route)`（只读；读路由失败按既有读复核失败处理，不留暂存提案/不写）；`rows/merge.ts` 为调用方；列入文件清单；`curator.view` 调用 `report()` 的 try/catch 移入 `platform/view-degrade.ts` 以控 `routes.ts` 行数。
- **gate 判别联合/所有者**（`governanceGate` 必填；零参；**由 `rows/curator.ts` 构造闭包**：读 `readWhitelist(createWhitelistReader(ctx,host.config))` + 调 `platform/curator-model.ts` 的 `readGovernanceRoute(host.config)`；纯判定 `evaluateGovernanceRoute(snapshot, routeOrError?)` 在 domain；rows 同时 import 两者；行数计`rows/curator +15–25`）：
  - `{allowed:true, legacy:true}`（snapshot off；**不调用 readGovernanceRoute**；保留旧行为）
  - `{allowed:true, route:ModelRoute}`（on 且 route∈models）
  - `{allowed:false, reason:'read-error'|'config-invalid'|'empty-list'|'not-allowed'|'route-unreadable', route?:ModelRoute}`
  - 真值表：off→legacy；on-empty→deny empty-list（不读 route）；on-invalid+readError→deny read-error（不读 route）；on-invalid（非 readError）→deny config-invalid；on→try `readGovernanceRoute(config)`，**抛错→deny `route-unreadable`**（白名单可读、治理路由读不到，不误报 read-error）；route∉models→deny not-allowed(route)；route∈models→allow(route)。
- **`#nominate`**：先 `model===undefined || !model.available()`→现有 `NEEDS_LIVE_SESSION`/unavailable（gate 前；不调 gate）。再 `gate()`：`legacy`→`model.completeLegacy(input)`（在既有 try/catch 内；失败降级 NEEDS_LIVE_SESSION、确定性规则照常）；`allowed route`→`model.complete(input, gate.route)`；`deny`→不调模型、返回 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message:<op×reason 文案>}`、诊断 `{op:'nominate',route?,reason}`、确定性规则照常。
- **独立 `CondenseService`（domain `domain/condense/service.ts` ~80–120）+ 共享 gate 工厂（`domain/model-whitelist/gate.ts` ~30–50）**：技能改写与 curator 生命周期分离；`CondenseService` deps `{model, gate, skill, write: CondenseWritePort, settings}`（write port 由 `rows/curator` 装配时注入；**commands 不建端口、不传 write**）；`commands.ts` 薄壳 `serviceOf<CondenseService>('evolutionCondense').condense({name,dryRun,signal})`；`rows/curator` 在同一 row 内提供 `evolutionCurator` 与 `evolutionCondense` 两个服务（不新增 row/card/route/error code；gate 工厂/两服务端口由该 row 构造；**`SERVICE_NAMES`/服务类型清单加 `evolutionCondense`**；唯一新增服务键；**condense 因此依赖 curator 行可用**（现命令直接取 `llm`；标准 all/host 恒含；行缺失→`SERVICE_UNAVAILABLE`，列入边界/G0-11）；顺序：`model===undefined||!model.available()`→`NOT_IMPLEMENTED`；`fsSettings` 读取 maxTokens/timeout（**gate 前**；全键故障沿用既有失败，不进入 gate/skip）；`skill.readDoc`（缺失→`SKILL_NOT_FOUND`；仅一次存在性读取，不修改）；`gate()`：legacy→completeLegacy（既有 try/catch）；allowed route→`complete(input,gate.route)`；deny→不调模型、不再读/不写、`skipped/MODEL_WHITELIST`+condense 文案+诊断 `{op:'condense',route?,reason}`；允许后空输出错误→dry-run 返回压缩 `content`/写回 `write.execute(update)`（gate 后不读不写不调模型；gate 前仅一次 readDoc）。`CuratorService` 移除 condense，保留其余现有方法（`run/#nominate/report/status/suppressed/scan/history` 等，不声称“只保留 nominate/run/report”）。
- **op×reason 完整文案（10 条；read-error 不含“不在白名单/加入白名单”；诊断 plain 同 reasonText）**：
  - nominate not-allowed：`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。`
  - nominate empty-list：`自动整理已跳过模型挑选：模型白名单为空。请先把模型加入白名单或关闭白名单模式后重试。`
  - nominate config-invalid：`自动整理已跳过模型挑选：模型白名单配置无效。请打开会话回顾设置修复后再试。`
  - nominate read-error：`自动整理已跳过模型挑选：无法读取模型白名单配置。请检查配置后重试。`
  - condense not-allowed：`已跳过技能改写：负责改写的模型（{route}）不在白名单；技能内容未改动，未写回。可把该模型加入白名单或关闭白名单模式后重试。`
  - condense empty-list：`已跳过技能改写：模型白名单为空；技能内容未改动，未写回。请先把模型加入白名单或关闭白名单模式后重试。`
  - condense config-invalid：`已跳过技能改写：模型白名单配置无效；技能内容未改动，未写回。请打开会话回顾设置修复后再试。`
  - condense read-error：`已跳过技能改写：无法读取模型白名单配置；技能内容未改动，未写回。请检查配置后重试。`
  - 第 5 组（`route-unreadable`）：nominate `自动整理已跳过模型挑选：无法读取负责挑选的模型配置。请检查配置文件中整理使用的模型设置（不在设置页）后重试。`；condense `已跳过技能改写：无法读取负责改写的模型配置；技能内容未改动，未写回。请检查配置文件中整理使用的模型设置（不在设置页）后重试。`
  - `report()` 语义：`curator.view` **一次取 `base=svc.status()`**，用同一 `base.reportRunId` 判定：**undefined 或 ''**（从未整理/无报告）→不返回 `llm`、不置 `reportDegraded`（正常空态，`Curator.tsx` 现有 `—`/首运行文案）；**有 `reportRunId`（非空字符串；`reportRunId===''` 视为无报告）** 时 try `report()`：null/抛错→不返回 `llm` 且 `reportDegraded:true`（显示 `上次整理结果读取失败，暂时无法显示。`）；正常→`llm` 安全子集；`normalizeCurator` 透传 `llm`/`reportDegraded`；G0-11 两例（无报告正常/有报告但 artifact 缺失或 JSON 损坏降级）。
- 诊断 `action?` 边界：skill_manage 写必有（缺失写 `action=unknown`）；memory 无 action；模板/快照逐字。
- 优先级 3 的子条件：优先级 1（invalid）/2（empty）已先截走，3 实际仅剩 `on` 且 `enabled=false`；G0-12 断言。
- 占位符格式：`{savedNames}`=只读行前 3 名+`还有 {m} 个`；**`{savedNamesFull}`=完整显示名/ids（动作提示用，不截断；重名以 `provider/model` 消歧）**；`{draftOnly}`/`{savedOnly}`=显示名或 id；列表连接符按语言目录（非中文不用 `、`）；普通坏名单的 `已保存 {savedCount} 个` 追加 `（含 {invalidCount} 个无效配置）`；`{route}`=`provider/model`；`{disallowed}`=`provider/model` 以 `、` 连接；空侧不渲染。
- **离页/刷新边界**：草稿只在 session 内存；离开设置页/刷新/关闭标签会丢失未保存草稿（不弹 beforeunload）；卡片折叠/切换、页面内导航受 dirty/busy 守卫。
- **非前台×disabled**：非前台静默返回（不读 settings、不调 turnEnd，即使 reviewEnabled=false）；前台且 disabled→off-by-switch 走既有 turnEnd；矩阵注明。
- **whitelistFailureReason**：auto/aux 的 settings 抛错固定传 `settingsError=true`（snapshot.readError 已提前）；`whitelistFailureReason` 的 config-invalid 回退在 auto/aux 不可达（auto/aux settings 抛错均传 settingsError=true；snapshot.readError 已提前；该回退仅作纯函数默认）；tool/evaluate 走 readError/config-invalid；统一 helper，无内联。
- 诊断 `curator.model-whitelist-skip`：`{op,route?,reason}`；plain 用同一 reasonText（nominate/condense 各自前缀）；read-error 仅用于白名单配置本身读不到；route-unreadable 用于治理路由配置读不到；config-invalid 仅用于白名单配置无效。G0-11 断言 10 组；
- **覆盖**：自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense` 全部经同一 `CuratorService`+gate；merge 命令不管；用户非模型动作不拦。
- **状态/载体**：`report.llm` 联合加 `'skipped'`，含 `code?/message?`；skipped 写入 `llm.message` 并入 `run().message`；`normalizeCuratorRun` 保留 llm；**唯一显示载体=`llm.message`**：`CuratorViewData` 增 `llm?:{status,code?,message?}` + `reportDegraded?:true`；`curator.view` 从 `svc.report()` 取安全子集（try/catch；失败→无 llm+reportDegraded）；`normalizeCurator`/`Curator.tsx` 的“上次结果”优先 `data.llm.message`；手动 ResultCard 显示 message；`curator report` 输出白话 `llm.message`（无则既有）；`plainCuratorSummary` 遇 skip message 原样保留；`summaryOf` 不承担 skip；`status()` 不声称含 typed llm；G0-11 自动 tick 真实 timer（启用 llmReview、绕过 first-run 门）端到端。
- **全键配置故障**：curator/condense 沿用既有失败语义（`#settings`/readCuratorSettings 先抛；手动命令报错；**自动 tick 把 `readCuratorSettings` 与 `svc.run()` 一起包在 try/catch 内（含同步抛；等价既有忽略；`rows/curator.ts:66-71` 现预读在 catch 外，必须修）**；不调模型/不写；不宣称 MODEL_WHITELIST skip）；选择性 **仅白名单键** readError 走上面 gate read-error；选择性 curatorProvider/Model 读错 + off 走 legacy `completeLegacy` 既有 try/catch 降级（确定性规则照常）；+on 时 gate 读 route 抛错→deny **route-unreadable**（不是 read-error；白名单可读）；**auto 只读 `review.*`，不受 curator 路由错影响**；G0-12/G0-11 分别断言（nominate/condense × on/off）。

### 3.5 启用、开关、非法/坏名单、恢复默认、readError/degraded

- **开关（按 modeOn，不是 state）**：**`viewStatus!=='inactive' && (readError || degraded || viewStatus!=='ready')`**→**隐藏开关/字段**（inactive 不渲染 Section）；`modeOn===null`（非布尔 mode）→**隐藏开关/字段**（不谎称开/关、不写 false）；`modeOn===true`→显示已开启，点击直接 `set mode=false`（含 on-empty/on-invalid(raw true) 坏名单；仅 busy 阻止；dirty 可关；只写 mode=false，不动名单/草稿/运行位置）；`modeOn===false`→显示已关闭，点击走 off→on 校验：`dirty/busy/reviewModeDraft` 禁用/提示；`enable.ok===false` 按 reason（read-error/invalid/empty）alert+必要时展开；生效 reviewMode inject→alert；否则 `set mode=true`。**开关写失败闭环**：不做乐观切换；`set mode=false` 失败→回弹到真实 modeOn（仍开）、alert `关闭白名单模式失败，请重试。`、刷新 snapshot/view；`set mode=true` 失败→回弹（仍关）、alert `开启白名单模式失败，请重试。`、刷新 snapshot/view；G0-7 注入两方向写失败+8 语/静态 key。
- **readError/degraded 终态**：Section **隐藏**其自身开关值/摘要/选择模型/保存/恢复默认，只显示对应文案 + `重试`；`review` 卡既有 8 字段（含 `运行位置`/`启用自动复核`）仍由 `SettingsField` 按 config 快照显示，但 ****`viewStatus!=='inactive' && (readError || degraded || viewStatus!=='ready')`** 时全部禁用/阻止保存（**inactive 不冻结/不禁用**；8 字段可编辑、保存/reset 不弹假 alert）**：`SettingsPage`/`model-whitelist-actions` 对 review 行任意保存字段 **与每字段 `恢复默认`（`SettingsField` 的 reset 走 `settings-ops.resetFieldAction`，必须同步拦截）** 返回 alert `无法读取复核状态，暂时不能修改会话回顾设置。`（运行位置额外提示 `无法读取复核状态，暂时不能修改运行位置。`），不写配置；`SettingsField.tsx`/`settings-ops.ts` 入文件清单与测试；ReviewPage 短路只显示对应文案 + `重试`（不渲染统计/发现/空态/开关/字段）；不合成 enabled=false/停用；面板已开遇 readError/degraded/**viewStatus=error**：`无法读取模型白名单配置/复核状态，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`（按 readError/degraded/查询失败分别措辞），冻结勾选/保存/恢复默认/开关/运行位置，只允许关闭/取消（不写）或重试（**重试按钮旁提示 `重试会重新读取配置并丢弃未保存的修改。`**）；readError 面板同此旁注；重试成功→关面板、丢弃草稿、`已重新读取配置；未保存的修改已丢弃。`；**refreshing 中→`正在读取白名单状态…` 禁全部控件（不把旧值当 ready）**；不写 []/不清空。
- **非法/坏名单修复（modeOn 三态）**：
  - `modeOn===true` + bad list（state on-invalid，开关可见为开，点击可关）：警告 `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝。可以打开选择模型重新保存，或恢复默认。` + `打开选择模型`（invalidCount>0 时 draft=valid、dirty=true，保存写规范化合法集；修好后 mode true/state on）或 `恢复默认`（关闭并清空）。
  - `modeOn===false` + bad list（state off+invalidCount>0）：中性 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`；开关显示关；点击 on→enable invalid alert+展开；面板保存规范化后 enable 可开；或恢复默认（清空）。
  - `modeOn===null`（非布尔 mode；state on-invalid）：警告 `模型白名单模式配置异常：自动复核不会运行，模型通过插件工具写入也会被拒绝。请恢复默认（关闭白名单模式并清空模型白名单）后重新配置；也可以先打开选择模型核对名单。`；开关/字段隐藏；保留修复入口 `打开选择模型` 与 **`恢复默认`**（唯一能写 mode=false 的出口；确认 `关闭白名单模式并清空模型白名单？`→安全顺序 `set mode=false` 成功后 `unset list`；成功 `已关闭白名单模式并清空模型白名单。`；失败文案见下）；`打开选择模型` 只规范化名单，raw mode 仍异常，保存后提示 `已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`；测试 `mode="yes"`×名单/面板/恢复默认。
- **恢复默认**（`恢复默认` 按钮；默认焦点 `取消`、Esc 关闭确认回按钮）：
  - 条件：`busy` → 禁用+`正在保存，请稍候。`；用户改了勾选（`draft !== savedValid`，包括干净面板之外）→ 禁用+`先保存或取消模型选择，再恢复默认。`；仅 `invalidCount>0` 且 `draft===savedValid`（修复态）**允许重置**；无坏条目且未改勾选：按名单/模式判定。
  - “空” = `count===0 && invalidCount===0`。
  - 非空或 invalidCount>0 或 modeOn===null：**清空+关模式**（modeOn===null 也走此路，强制写 false）确认：`关闭白名单模式并清空模型白名单？`（modeOn true/null）或 `清空模型白名单？`（modeOn false）。**modeOn===true/null** 安全顺序：先 `set mode=false`（失败→中止无变化、`关闭白名单模式失败，未清空模型白名单。请重试。`；空+mode on 仅关路径失败→`关闭白名单模式失败，请重试。`），成功后 `unset list`（失败→mode off+名单保留、`已关闭白名单模式，但清空模型白名单失败；请重试。`）；**modeOn===false** 只 `unset list`（无冗余写 mode=false；失败→`清空模型白名单失败，请重试。`）；不依赖多 op 原子；成功 `已关闭白名单模式并清空模型白名单。`（true/null）/`已清空模型白名单。`（false）；**只要重置成功（干净或仅坏条目修复态，含面板开启），就关面板/清草稿/revision/view 刷新/`已选 0`**；用户改勾选 dirty 时重置禁用提示；测试。
  - 空+无草稿+modeOn true：`关闭白名单模式？`（仅关模式；成功 `已关闭白名单模式。`）；**关闭成功句（开关 direct close）**：`已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`；空+无草稿+modeOn false：按钮禁用+`没有可清空的模型。`；**modeOn===null 且 count===0 且 invalidCount===0**：`恢复默认（关闭白名单模式）？` / `恢复默认` / `取消`→只 `set mode=false`（**不调用 unset list**，无“清空”）；成功 `已关闭白名单模式。`；G0-7 补“modeOn null+合法非空名单（invalidCount=0）→警告为配置异常而非名单无效、仅恢复默认能写 false+unset/空名单只关模式”。
- **每次 mutate（成功或部分失败）后立即刷新 config snapshot + `review.view`（modeOn/enable/readError/degraded/whitelist）再决定下一步**：set mode=false 成功但 unset list 失败→UI 已按 modeOn=false 显示（不再“已开启/配置异常”）；提示 `已关闭白名单模式，但清空模型白名单失败；请重试。`，重试走 modeOn=false 的 unset-only 路径；刷新失败也保留失败提示并要求重试刷新；G0-7/12。
- **模式关**可预先配置/清空（清空确认）；不改运行位置；`reviewEnabled` 字段走现有路径，保存后刷新 view。

### 3.6 面板、保存/回读、运行位置草稿

- 面板：三组已选（已保存且目录可见 / 已保存但无法核对或 ready 找不到 / 草稿新增但当前目录找不到）；`已选 N`=draft 总数；不混标“已保存”；加载中已保存项按 ids 正常显示、不标不可用/无法核对；整体失败时**目录状态/候选区**只显示失败+重试、已保存组仍显示可取消/保存、不显示空 groups；provider failures 专属可取消+汇总；有 failures 且 groups 空先 failures+`暂时没有可新增的模型；已保存的仍保留。`；仅 ready+无 failures+groups 空→`当前没有可选的模型…`；`failures`/空态文案见 COPY。
- 草稿：打开 `draft=whitelistView.models`；`invalidCount>0` 时 `dirty=true`（保存=规范化修复）；目录加载/刷新/失败不改 draft、不重置勾选、保留草稿新增项；无改动无坏条目保存禁用；页内折叠/切换 dirty/busy 阻止（on→off 可关）；离开设置页/刷新丢草稿（不弹 beforeunload，不使用“卸载阻止”措辞）；Esc/取消 dirty → `放弃未保存的模型选择修改？` / 仅坏条目（draft==savedValid 且 invalidCount>0）→`放弃修复无效的模型名单？`（默认焦点继续编辑；Esc 关确认回面板；放弃后焦点回触发按钮）；保存中全冻结（面板/开关/运行位置/折叠/恢复默认/取消/Esc）；`保存中…`；`aria-busy`。
- **开启中保存空草稿**：`modeOn===true` 且规范化 draft 为空（含 `invalidCount>0` 但合法子集被清空）→**不调用 `mutate`**，alert `至少保留一个模型；或先关闭白名单模式。`，保草稿/面板；`保留我的选择` 同样受此校验（不能借此保存空）；`modeOn===false` 可存空；`draftRevision` 冲突优先；G0-7/12 断言无写调用。
- **保存/回读/刷新与“最新已保存”可见**：开启中空草稿拦截见上；保存带 `draftRevision`；正常写成功+回读一致→关面板/清草稿/`已保存。`/刷新 view。**冲突**→`设置已被其他改动更新，请查看最新值后再保存。` + 只读块：`最新已保存：{savedNames}`（模型显示名/ids，前 3 + `还有 {m} 个`；无合法模型→`未选择模型`；`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`）+ **差异只渲染非空段**（两侧→`差异：草稿新增 {draftOnly}；草稿移除 {savedOnly}`；仅新增→`差异：草稿新增 {draftOnly}`；仅移除→`差异：草稿移除 {savedOnly}`；两侧都无→`与当前选择无差异`）+ 计数 `已保存 {savedCount} 个 · 已选 {n} 个`（**savedCount=count+invalidCount**）；**选择前保存禁用**。**动作提示定稿**：`采用最新值`——两侧 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`；仅新增 `将丢弃当前未保存的新增 {draftOnly}。`；仅移除 `将恢复已移除的 {savedOnly}。`；无差异不弹提示（直接重建/复检）。`保留我的选择`——最新非空 `保存后将用当前选择覆盖最新已保存的 {savedNamesFull}。`；最新为空 `保存后将用当前选择覆盖最新已保存的名单。`；真实保存按钮旁/二次确认展示此句；modeOn true 且 draft 空按空草稿拦截。`取消`→关面板丢草稿。`采用最新值`：draft=最新 models、revision=最新、清错误、留面板并按 §3.5 复检；`保留我的选择`：保 draft、用最新 revision，保存启用（冲突态清除）。若最新 reviewMode inject/名单空/readError/degraded 按 §3.5 提示不覆盖。**写调用失败**→`保存失败，请重试。`。**写成功但回读失败**→`保存结果未确认；请刷新状态核对。` + `刷新状态`（保存禁用、保草稿、不盲重试）；刷新一致→关面板/清草稿/`已保存。`；不一致→`已确认与当前选择不一致，请查看最新值后保存。` + 同上只读块/动作（选择前保存禁用）；刷新失败→`刷新失败，请重试。`。`刷新模型目录` 只刷目录；`刷新状态` 刷 config/view；generation 防陈旧；面板/摘要显示 `已保存 {savedCount} 个 · 已选 {n} 个`；G0-6/7 含五态无空占位。
- `reviewModeDraft`：`drafts['reviewMode']!==undefined && drafts['reviewMode']!==whitelistView.reviewMode`；等值清 draft；被拒清 draft；`恢复已保存值` 清草稿；面板 dirty 时改运行位置提示 `先保存或取消模型选择，再修改运行位置。`；busy `正在保存，请稍候。`；`saveReviewModeAction` 拒绝 inject 时清 draft 回显实际值+alert；手工 inject+白名单→显示 inject+警告+`改为插件内辅助`（成功/失败内联）；关闭白名单不改运行位置。
- 只读/unavailable：Section 全禁用+既有说明；旧宿主无 `whitelist` 字段→不渲染 Section/Note；`viewStatus` inactive/loading/error/ready 见 §3.1；**inactive（服务不可用/路由未注册/attach-failed/runtime 行关闭）不渲染 Section、不冻结 8 字段、不弹假 alert**。

### 3.7 诊断、复核页、错误、文案

- **复核页（唯一 `reviewHeadline({enabled?, whitelist})`；ReviewPage headNote/detail 与 Section 共用；与 COPY-DECK 逐字一致；0/0b 短路不依赖 `enabled`；仅 ready 正常路径用 `enabled`）**：
  0. `readError===true` → `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置。`
  0b. `degraded===true`（非 readError）→ `复核视图暂不可用：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`（不断言“配置读取失败”；settings 可能可读/自动复核仍在运行）
  1. `state==='on-invalid'`（非 readError）→ `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝`（不谎称已开启）
  2. `state==='on-empty'` → `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件工具写入也会被拒绝`
  3. `enabled===false` 且 state on/on-empty/on-invalid（非 readError）→ `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆`
  4. `state==='on'` 且 reviewMode inject → `白名单模式仅支持「插件内辅助」 · 自动复核不会运行；名单外模型通过插件工具写技能或记忆仍会被拒绝`
  5. `state==='on'` 正常 → `自动复核已开启 · 仅白名单模型（{n} 个）`
  6. `state==='off'` → 现有 `自动复核已开启/已停用`；Section `白名单模式已关闭`（坏条目中性提示）。
  - `readError/degraded` 时 ReviewPage 短路只显示上述 0/0b + `重试`；**readError 优先于 degraded**（同真走 0；全键读错时两者同真）；Section 隐藏自身开关/字段只显示 0/0b/中态警告+修复动作/重试；**Section 与 ReviewPage 共用优先级/判定，但按 surface 取 COPY 对应页/节文案（并非同一句；enabled=false 的 Section/Page 各用本行）**；query 层 `viewStatus='error'`（无 fresh 成功且非 refreshing）固定显示 `无法读取复核状态，请重试。`（**不走 0/0b**，不把旧值当实时）；仅 fresh 成功才走 payload 0/0b；G0-7 四格/刷新中/12。
- **诊断（detail 仍 string；全部 `JSON.stringify(对象)`，序列化前结构化截断：`roundModels/whitelist/disallowed` 各自总长≤80；字段短；record 仍 string；200 条环形不持久；诊断页提示 `仅本次运行期间保留，重启清空。`）**：
  - `review.model-whitelist-skip`：`{reason,roundModels,whitelist,disallowed}`；reason：auto skip ∈ requires-aux|model-unknown|empty-list|config-invalid|read-error|review-settings-error|not-allowed；**aux 额外含 no-pinned|review-disabled（auto 的 disabled 走 off-by-switch，不进 skip 名单）**；非前台不记；off 不记。
  - `model-whitelist.tool-denied`：`{tool,action?,model,reason}`；reason ∈ not-allowed|model-unknown|empty-list|config-invalid|read-error。
  - `curator.model-whitelist-skip`：`{op,route?,reason}`。
  - `model-whitelist.attach-failed`：`{reason}`（随后 throw；不依赖可读）。
  - `review.model-whitelist-skip` plain：`自动复核已跳过：{plainReason}（本轮模型：{roundModels 或 “未知”}）`；not-allowed→`本轮使用了名单外的模型：{disallowed}。`；model-unknown→`无法确定本轮使用的模型`；empty-list→`模型白名单为空`；config-invalid→`模型白名单配置无效`；read-error→`模型白名单配置无法读取`；review-settings-error→`复核配置读取失败，无法确认自动复核状态`；requires-aux→`白名单模式只支持「插件内辅助」`；no-pinned→`排队中的复核没有固定的执行模型`；review-disabled→`自动复核已停用`。
  - `tool-denied` plain：`模型通过插件工具写入被拒绝：{toolText}；原因：{reasonText}`；reasonText：not-allowed→`模型 {model} 不在白名单`、empty-list→`模型白名单为空`、config-invalid→`模型白名单配置无效`、read-error→`模型白名单配置无法读取`、model-unknown→`无法确定本次调用的模型`；toolText：memory→`保存/修改记忆`；skill_manage 写→`技能写操作（{action}）`（缺 action→`技能写操作（未指定动作）`）；未知回退 raw。
  - `curator` plain 按 op×reason 使用 §3.4 reasonText（nominate→`自动整理已跳过模型挑选：…`；condense→`已跳过技能改写：…`）；attach-failed→`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`；`AREA_PLAIN` 加 `review`→`复核`、`model-whitelist`→`白名单`；`plainWhitelistDiagnostic(area,code,detail)` try JSON.parse 失败仅 raw →`{plain,raw}`；`Diagnostics.tsx` 识别成功显示白话主行+raw 折叠/次行，未知原样；不扩 `buildRunChecks` 90。
- **工具被拒**：模型见 `Error: [PROTECTED] …`（COPY-DECK §5 完整模板）；durable `info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}`；无用户弹窗/无会话注入；诊断聚合；复核页无最近记录；界面不保证模型向用户转述；不显示当前会话模型。
- **更多说明（最终，与 COPY-DECK 逐字一致）**：`判断按每一轮实际使用的模型：一轮里出现过名单外的模型，本轮不会自动复核。名单内轮次触发后，由该轮最后使用的模型执行；之后切换模型，已经开始的复核仍按原模型运行。只在前台会话里触发自动复核——正在和你对话的这层会话，不含子代理和后台任务。查看和搜索技能、读取记忆视图不受限，仍计入使用统计。自动复核沿用现有会话审计范围（仅已启用且工具面符合的会话）；未审计的会话不会触发，也不会记白名单跳过诊断。合并命令、其他不经模型的用户操作、等待你确认的待处理事项不受影响；工作台、自动整理和手动整理（包括手动压缩技能 /evolution condense）里凡是用模型挑选或改写的步骤，都会核对负责挑选或改写的模型，不在名单只跳过该模型步骤（不靠模型的规则照常运行）。反馈、置顶/取消置顶属于写操作，同样受白名单限制。手动复核由当前模型执行，若模型不在名单内，它通过插件工具写入技能或记忆的操作仍会被拒绝。通过命令行、脚本、run_code 或文件工具直接改磁盘上的技能/记忆文件、改数据库，或者外部同步导入，不在本拦截范围。`

### 3.8 行为矩阵（最终；与正文一致）

| 场景 | 自动复核 | 直接模型写 / curator |
|---|---|---|
| off（可读 mode false/undefined），含 inject/轮中加载/空坏名单 | legacy：不预读 settings、不记白名单诊断、原 turnEnd、aux 无 pinned 旧 current()；turnEnd 自身读取/失败按原样 | 全放行；curator/condense 不门控（off→legacy，不解析 route） |
| 全键 config 读错（readError） | 前台：read-error skip；不读 settings；不调 turnEnd；诊断；ReviewPage/Section 优先级 0，UI 阻止写只重试/关闭；非前台：静默 | 写门 deny read-error；curator/condense：**既有失败语义**（#settings/readCuratorSettings 先抛；不调模型/不写；无 MODEL_WHITELIST skip） |
| 仅白名单两键读错（curator 设置/route 可读） | 同上 read-error；写门 deny read-error | curator/condense on：gate deny read-error（不调模型/不写/artifact 不变；read-error 文案无“加入白名单”）；off：legacy（不解析 route；旧 try/catch 降级） |
| 选择性 curatorProvider/Model 读错 + off | legacy 旧行为 | gate legacy（不解析 route）；completeLegacy 走旧 try/catch→NEEDS_LIVE_SESSION/unavailable；确定性规则照常 |
| 选择性 curatorProvider/Model 读错 + on | **不受影响**（auto 只读 review.*；白名单可读正常判定） | gate 读 route 抛错→deny **route-unreadable**；不调模型/不写；文案指治理路由配置，不误报白名单 |
| on；稳态同模型多轮 | assistant source 命中→触发；pinned=last | 命中→允许 |
| on；单模型弱轮/名单外 | 不触发；不调 turnEnd；诊断 `{reason,roundModels,whitelist,disallowed}`；not-allowed 只列差集 | deny；无写入 |
| on；混合轮 | 不触发；诊断 roundModels/whitelist/disallowed | 每次按所属模型 |
| on；子代理/job child（非前台） | 静默返回：不触发、不记诊断、不调 turnEnd；即使 readError | 写门按自身模型（job child 只读；子代理弱拒/强允） |
| on；轮中加载 started=false/无 assistant | model-unknown | 投影/请求头；未知拒 |
| on；空/坏/非布尔 mode/readError | skip empty-list/config-invalid/read-error；写全拒 | deny 对应；文案专用 |
| on；reviewMode inject | requires-aux；不注入；turnEnd 后变 inject 也不注入 ack false | 写门/curator 门仍生效 |
| on；completed 弱/非前台 + notice/pending debt | 不调 turnEnd；notice 不结算（留待允许强轮/off）；pending 不合并；completion 不增；重启不变 | — |
| on；非 completed | 原 turnEnd（不记白名单）；settings 自身行为按原样 | 按模型 |
| on；aux 旧队列无 pinned/越权/entry disabled/inject/empty/invalid/readError/入口抛错 | skip 对应；不调 LLM/不通知/ack(false)（cadence 保留、completion 回滚）；诊断；抛错不吞 | — |
| on；旧 aux 已运行后模式才开 | ALS=UNKNOWN；写工具 deny model-unknown；不半途终止 | 旧 aux 调用拒；直接调用按投影 |
| on；强轮入队后切弱模型 | pinned P；通知按 P | 新弱模型直接拒；aux 内 pinned 允许 |
| on；aux 运行中切 inject/disabled | 已启动不半途终止；后续写按 live 拒；边界文档 | — |
| on；curator 自动 tick/手动 run/工作台 curator.run | — | model 不可用先 NEEDS_LIVE_SESSION（不 gate）；gate legacy→legacy；route→complete(route)；deny→skipped/MODEL_WHITELIST+message+诊断/报告/UI；确定性规则照常；治理模型在名单→正常 |
| on；`/evolution condense` | — | available→settings→readDoc(SKILL_NOT_FOUND)→gate；legacy/route/deny；deny 不调/不再读/不写；允许→dry/写回；merge 不管 |
| on；feedback/pin/unpin | — | 属写拒绝 |
| on；手动 review/learn/--deep | 自动门控不拦；弱写仍拒；job 工具面 G0-8 | 按模型/curator 门 |
| on；bash/write/edit/run_code/脚本/外部同步 | 不在范围 | 不在范围 |
| on；只读 skill/skill_search/skill_manage inspect|list|review/memory 视图 | 不拦；仍记 usage/read-evidence | 允许 |
| on；review 模块未激活/读返回 undefined | off（随模块关闭；G0-9；不称无条件 fail-closed） | off |
| on→off / off→on | modeOn 分流（真→直接关；假→enable 校验；null/readError/degraded→隐藏）；按当前快照；off 旧 aux 哨兵忽略 | 按当前快照；condense 随 mode |

## 4. UI 结构与预算

- review 卡 8 字段不动；之后、兼容脚注前 `ModelWhitelistSection`（`<section role=group aria-labelledby>`、`h4 只允许指定模型自动复核（白名单模式）`、说明、折叠更多说明、开关/字段（readError/degraded/modeOn=null 隐藏）、内联状态/警告/成功；目录面板内联；viewStatus loading/error 态）。
- `PARAM_CARDS` review 10 字段（8 C2 `f`+2 V1 `v1` 追加末尾，`section:'model-whitelist'`/bucket V1）；`SettingsCard` 对 section 字段不交 `SettingsField`，传 snapshot/whitelistView/drafts/busy/onDirty/viewStatus；`SettingsPage` 持 dirty 做折叠拦截，**≤100**（同一 ge80 槽；优先抽 `SettingsLayout` ≤90；不新增 ≥80 函数）；Section/controller/actions 全部函数 <80（必要时拆 `ModelWhitelistPanel`/`ModelWhitelistSummary`）。
- 文件：`shared/model-whitelist.ts`（ModelRoute，~8–12）；`shared/contract.ts`（ReviewViewPayload 判别式（ReviewViewOk/ReviewViewDegraded）、ReviewViewData.feedbackDegraded、CuratorViewData.llm/reportDegraded、WhitelistView/WhitelistEnable、V1 catalog、C2 注释）；`rows/row-kit.ts`（`effect?` 已有，补 `on?` + **`createWhitelistReader(ctx,config)`（唯一工厂，`isReviewActive` 惰性 `safeGet(ctx,'evolutionReview')`）** + readers `readLastUsed`/`readRequestHeader` +12–18）；`rows/runtime.ts`（挂门）；`rows/review.ts`（接线）；`rows/curator.ts`（**共享 gate 工厂 + 两服务/端口装配**；提供 `evolutionCurator`+`evolutionCondense`；`CondenseWritePort` 在此注入；+25–40）；`rows/merge.ts`（merge-aux 调用方/route 显式；只读）；`platform/model-policy.ts`；`platform/curator-model.ts`；`platform/merge-aux.ts`；`platform/commands.ts`（`serviceOf('evolutionCondense').condense` 薄壳；不建端口/不传 write；−22）；`domain/condense/service.ts`；`domain/model-whitelist/gate.ts`；`platform/routes.ts`（调用 `platform/view-degrade.ts`；**≤600**）；`platform/view-degrade.ts`（新，~30–45：`feedbackViewOf`/`curator.view report` 的 try/catch 安全包装；不 import domain）；`shared`/`domain` 文件见 §3；client：`model-catalog.ts`、`model-whitelist-controller.ts`（hook：snapshot/view/draft/busy/notice/revision/目录代际/`reviewModeDraft` 按同次 view/viewStatus/重试/保存回读刷新）、`ModelWhitelistSection.tsx`、`model-whitelist-actions.ts`、`client/models/review-whitelist.ts`（reviewHeadline/sectionHeadline/plainWhitelistDiagnostic/reviewModeDraft）、`client/models/curator.ts`、`Curator.tsx`、`client/i18n/catalog/whitelist.ts`（~110–140 key）、`params.ts`/`param-copy.ts`/`SettingsCard`/`SettingsField.tsx`/`SettingsPage`/`settings-ops.ts`（review 行 reset 拦截）/`Review.tsx`/`client/models/review.ts`（normalizeReview 只接正常载荷）/`diagnostics.ts`/`Diagnostics.tsx`；无 domain/platform import、无 raw fetch；client 不解析白名单配置。
- 预算（AST 实测；实现前/每 commit）：**rows 目标 ≤1470、硬上限 1500**（见 §3.2：domain 纯 reducer + rows 薄 listener；rows ≈1395 + 其他 +46–73 ≈ **1441–1468**（若 rows/review 取 140 → 1478，必须先迁 `runDeep` 14 再接线；目标 ≤1470/硬 1500）；超 1470 迁 `runDeep` 14/停下 DCR；`rows/review.ts` ≈120–140、原 227 非空行、不是 maxFile；G0-10 断言 rows≤1470）；**platform 净增按文件**：model-policy（attach 检查/prepend/handler 映射/调 deps；**两 reader 在 rows/row-kit**）**+35–50** + view-degrade（**总 24–32 行**：迁入 feedbackViewOf 12 行+四态 report 包装；`routes` 净 **−9**）**+24–32** + curator-model **+15–25** + merge-aux **+5–8** + review-aux（selection）**+3–6** + commands（condense 迁出，薄壳 ≤8 非空）**−22** + config-schema（两新字段）**+2–4** = **+53–94 → 3944–3985 ≤4000**（余 15；`createReviewPorts` 仍 ≤100、文件 137 非空只计函数）；**触发预案：实测 platform >3985 → 先把 `feedbackViewOf` 的 try 并入 routes 侧、view-degrade 只保留 report 包装（省 ~8–10 行），重跑 AST；仍 >4000 停下 DCR**；**domain**：新增 `context.ts` 15–20 + `safe-review-view.ts` 15–25 + `turn-pipeline.ts` 100–140 + `auto-delivery.ts`（现有/新增按源码，含在 domain 预算）+ `condense/service.ts` 80–120 + `model-whitelist/gate.ts` 30–50 + snapshot/policy/enable < 余 11072；**shared** 余 53（+20–32）；**client** 余 1808（~110–140 key/组件/诊断 ~850–1200）；**fn.ge80 29/30**：既有槽 SettingsPage（80→≤100 同槽；**确定拆分点：抽 `SettingsLayout` 后本体 ≤100（SettingsLayout 必须 <80，若 ≥80 则不抽、SettingsPage 留在同槽 ≤100）**）、ReviewPage（85→≤100 同槽；**确定拆分：`ReviewPageBody`+`ReviewStatusLine`，超 100 即拆**）、createReviewPorts（98→≤100 同槽；**确定拆分：`resolveReviewSelection` 抽 `platform/review-aux.ts`**）；不新增 ≥80；`safeReviewView`<25、`deliverCompletedTurn` 拆 `precheck`/`apply` 各 <80；`SettingsLayout` 若 ≥80 不新增（改由 SettingsPage 同槽 ≤100）；buildRunChecks 90 不动；tests.maxSpec 922/1000（新 spec 拆分）；scripts 7404/8000（verify-parity V1 硬编码 ~10–20 行）；assets 不变；**G0-10 必须用可用 TypeScript AST 实跑（scanner CANNOT-DECIDE 不算通过）**。
- 账（显式 DCR）：C2 99/44/tier 14-39-44-2 不动；新增 `V1_PARAMS='review.modelWhitelistMode:E3,review.modelWhitelist:E3'`；`PARAM_CATALOG` 101（99 C2+2 V1）；`V1.params.*` 2 新 id；`EXPECTED_REQUIREMENTS` 362、sha 重算、G06 259→261/6/95；E3 copy 46（C2 44+V1 2）；`PARAM_CARDS` 10（8 C2 `f`+2 V1 `v1`）；volatile 46；`/evolution params` 101；commands/routes 101（注明 99+2）；`settings-save` 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`i18n` 46；`config-schema` 46+顺序+`E3_DEFAULTS`；docs configuration/commands/features/tools/errors/security-and-operations/developer/README；freeze 重基线/新文件入 scope；`verify-parity` 360/99/44 硬编码修改并重算 sha（显式 DCR，非既成机制）。

## 5. 测试 / G0 / 阶段 / 发布

- **评审通过标准**：三位全新上下文独立评审均 `pass` 或 `pass-with-nits`（无高/中阻塞）才通过；`changes-required` → 回查、修订升版、重拉三位全新评审者，直到通过；不以“可后置/首版”放行架构债/静默失败/未验证硬声明；外部边界须显式文档化并获认可。
- **G0 探针**：G0-1 projection（root/PTC/aux/子代理/重启）；G0-2 assistant source/失败重试/混合/轮中加载；G0-3 prepend 两注册顺序/后注册 prepend ask/dispose/root 覆盖/deny/info/durable/无 agent/监听器真注册/SKILL_ACTIONS 14 穷举/attach-failed 可观察（Loader 错误/日志）；G0-4 ALS pinned/UNKNOWN/并发/嵌套/旧 aux 运行中开模式；G0-5 fresh profile `remote.models` 来源（api/remotes；失败→加包 G05 或 host 路由设计，不手输；结果回写 docs/runbook）；G0-6 configForms 宽松 schema `.volatile()`/mutate/顺序/默认/revision/冲突/回读/坏值不拒载/`unset+set`；G0-7 rc5 设置页基线/q.review 刷新/降级/失败链路/开关关闭/readError/degraded/viewStatus/保存回读刷新；G0-8 --deep/learn/nominate/merge/job child 工具面/前台 origin/job 活跃窗口/子代理写；G0-9 五场景+**review active 三探针（entries 不含/含保留配置但 inactive/含且 active）×写门/curator 门**+写门挂载/prepend 失败可观察+旧宿主 view；G0-10 AST 预算/函数/volatilePaths/`v1(...)`/动态 i18n/`routes.ts`≤600、`domain/review/service.ts`≤600、ReviewPage≤100、createReviewPorts≤100、rows≤1470（硬 1500）、fn.ge80 29/30；G0-11 curator 真实 rows/五路径（自动真实 timer 启用 llmReview、手动 run、工作台 curator.run、condense、dry-run）+10 组 op×reason+无 llm 优先级+gate 必填/route/legacy/`completeLegacy` 选择性 provider 错+merge-aux 显式 route+`curator.view.llm`/reportDegraded/默认 route 同源与 fresh 目录可见性（`curatorProvider/curatorModel` E2 none 不在设置卡：改 profile 配置或让默认模型在目录可见；仍不可见→G0-11 失败/停下升版）；G0-12 正常启动后故障注入/rows harness（全键 config 抛错且 readError+degraded 同真→优先级 0、选择性 settings 错、仅 whitelist 键错（**真实 liveConfigPort.get 每次读 entries，选择性单键错不可由真实 port 产生，只在 ports 层注入**）、analyze 抛错、states/home.read 抛错、**坏 JSON→lastRun:null 非降级（parseJsonObject 自捕获，不注入抛错）**、feedbackViewOf 抛错、curator.view report 无 reportRunId 正常/有 reportRunId 且 null 或抛错降级、view 组装失败、overview degraded→null）→ safeReviewView/degraded/feedbackDegraded/reportDegraded 各归其位；启动期 `rows/runtime.ts:51` 失败单列；G0-13 notice/pending debt/aborted/重启；G0-14 前台/子代理/job child 自动复核（无诊断）与写门矩阵；G0-15 动态 8 语 key/静态测试/COPY-DECK 对齐。
- **Slice 1（host/domain/platform/配置/账，测试全绿，不发布）**：shared ModelRoute/contract 判别式/Feedback/CuratorViewData；domain snapshot/policy/enable/context/turn/auto-delivery；review service/aux/curator（gate 必填/available/#nominate/condense/skipped/报告）；platform model-policy(prepend)/curator-model/merge-aux/commands 薄壳/routes 局部降级；rows runtime/review/curator/merge/row-kit；config schema+PARAM_CATALOG V1+verify-parity V1 基线+计数/测试/文档/freeze 同次落地；全量 tests+G01/G05/G06+G0-1..4/G0-9..14。
- **Slice 2（UI，同版本内，不单独发布）**：Section/controller/actions/catalog/headline/curator UI/diagnostics 白话+原文/8 语/390；tests+rc5 真机 readError/degraded/feedback/report/开关/失败/冲突/折叠/运行位置/复核页/诊断/curator；G0-5/6/7/10/15。
- **Slice 3（发布级，后续版本）**：同版本/同 tag 同时含 host+tools+UI（tag 内容断言）；独立发布复核；**registry 新装 fresh profile**（新版本号，不与 0.78.0 混装）；rc5 fresh 真机全矩阵；三层验收：fake 集成/rc5 真机宿主/**至少一次真实提供方**（名单内强模型轮次触发+名单外弱模型轮次跳过/写拒；可判定断言）；**真实模型证据为发布硬门（用户“真机验收才算过”）：拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替**；8 语母语/390 de/ru/暗色/读屏截图或明示未验；README/docs/errors/tools/security 更新；G0-5/G0-7/G0-8/G0-11 结果回写；不移动 v0.78.0。

## 6. 仍需注意/未验证（v13）

- G0-1..15 全部未真机；prepend 多 listener/后注册 ask、feedback/curator.view/report 降级、gate legacy/route/read-error、选择性 curatorProvider 错、自动 tick 真实 timer、保存/回读/刷新状态、modeOn 非布尔修复、坏名单恢复、预算 AST、`routes.ts`/`service.ts`/`ReviewPage`/`createReviewPorts`/`fn.ge80`、`ReviewViewPayload` 判别式对 normalizeReview/tsc、`safeReviewView` 包 states/home.read/parseJson、存量 G0-1..15 的 fail 注入、8 语 key 实计均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发不记诊断；多 prepend 加载顺序（最低 rc5；rc4-clean 源证未真机）；默认治理路由 fresh 可见性（profile 配置路径）；真实模型/桌面/8 语母语/390/800/暗色/读屏未验；真实模型发布硬门（除用户明确豁免）；lastSkip 已砍；文案以 COPY-DECK v16 为准。
- 评审：第十四轮 R40/R41/R42 已归档；v16 待第十五轮全新独立评审；通过前不进入实现。

## 7. 评审归档

- 第一轮：`MODEL-WHITELIST-DESIGN.v1.md`、`reviews/round-1/`、`REVIEW-ROUND-1.md`。
- 第二轮：`.v2.md`（`749b8ae6…`）、`reviews/round-2/`、`REVIEW-ROUND-2.md`。
- 第三轮：`.v4.md`（`61f9ac1f…`；v3 `2d490066…`）、`reviews/round-3/`、`REVIEW-ROUND-3.md`。
- 第四轮：`.v5.md`（`d6999830…`）、`reviews/round-4/`、`REVIEW-ROUND-4.md`。
- 第五轮：`.v6.md`（`1affa406…`）、`reviews/round-5/`、`REVIEW-ROUND-5.md`。
- 第六轮：`.v7.md`（`69545fb0…`）、`reviews/round-6/`、`REVIEW-ROUND-6.md`。
- 第七轮：`.v8.md`（`59b417dd…`）、`reviews/round-7/`、`REVIEW-ROUND-7.md`。
- 第八轮：`.v9.md`（`187804c6…`）、`reviews/round-8/`、`REVIEW-ROUND-8.md`；v10 冻结 `.v10.md`（`1943b153…`）。
- 第九轮：`reviews/round-9/`、`REVIEW-ROUND-9.md`；v11 冻结 `.v11.md`（`122992c1…`）。
- 第十轮：`reviews/round-10/`、`REVIEW-ROUND-10.md`；v12 冻结 `.v12.md`（`de321645…`）。
- 第十一轮：`reviews/round-11/`、`REVIEW-ROUND-11.md`；v13 冻结 `.v13.md`（`2f1ad857…`）。
- 第十二轮：`reviews/round-12/`、`REVIEW-ROUND-12.md`。
- 第十三轮：`reviews/round-13/`、`REVIEW-ROUND-13.md`。
- 第十四轮：`reviews/round-14/`、`REVIEW-ROUND-14.md`。
- 本文件 v16 = 第十四轮全部阻塞修复稿；配套 `COPY-DECK.md` v16；第十五轮见 `REVIEW-ROUND-15.md`。仅设计，无实现/发布。
