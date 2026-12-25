# R59 架构 / 长期最优 / 反屎山 评审（round-20）

- 评审对象：`MODEL-WHITELIST-DESIGN.v21.md`，sha256 `d0dea264f85e3e422c80046ddd04461e9229b35f8440b19533e46db19e2b57d8`（实算一致）；`COPY-DECK.md` sha256 `abcb4fde9bee334c374b745626cb2e507cb64309685ac5a6e7e424aeb51bb50d`（实算一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source`（本轮只读核对 `core/tools`、`core/agent`、`core/session`、`session/session-projection` 等）。
- 方式：只读；`node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑；未运行宿主/浏览器/测试/安装。未引用任何未见过的他人结论；round-19 报告仅在完稿前用于对照 R56 条目是否真被修，实现事实均重新对源码核过。

## Verdict：**changes-required**

无高阻塞；**3 项中阻塞**（M1 rows 预算与新增 helper 归属仍未闭合；M2 未审计/discard 规范正文仍互相矛盾且 `discard`/`take` 成死 API；M3 platform 层两处写法按字面实现触犯 R01，R56 已点名的 `CondenseService` 类型未改成结构接口）。v21 对 R56 的四个中项有实质修复（见“仍成立/已修”），但上述三项属于“规范自相矛盾 / 硬门预算与硬门 R01 未闭合”，不能按低建议放行。

## 高（阻塞）

无。

## 中（阻塞）

### M1（中）rows 预算仍偏乐观，且两个新增 reader/工具门的文件归属未写死（R56 M1 的 4、5 只修了一半）

**实算基线（verify-budget 实跑）**：`src.rows 1492/1500`（余 8）、`src.platform 3891/4000`（余 109）、`src.shared 2659/2712`、`src.domain 18928/30000`、`fn.ge80 29/30`、`fn.applyRowMax 160/200`、`fn.over100 0`；`rows/review.ts` 非空 227、`rows/row-kit.ts` 183、`rows/runtime.ts` 147、`rows/curator.ts` 74、`rows/merge.ts` 38、`platform/routes.ts` 590、`domain/review/service.ts` 573。v21 的基数与“1265 非 review + 227 review”口径一致。

**逐项核 v21 算术**：
- `1265 + (140–160) + (row-kit 20–28 + runtime 9–12 + curator 0–5 + curator-wiring 15–22 + merge 0–3)` = `1265 + 140–160 + 44–70` = **1449–1495**，与 §2/§4 一致；`runDeep` 14 行**无条件**迁出已写明（`rows/review.ts:102-115` 实为 14 非空行）；“>1490 把 gate 移入 domain”的不可行兜底已删；G0-10 统一为 rows≤1500（硬 1500），与 §4 “目标 ≤1495、硬 1500”不再像 v20 那样两处阈值冲突。**这部分修好了。**
- 但 **runtime `+9–12` 装不下 v21 自己要求的接线**。按 §3.3 line 99，runtime 需新增：≥3 条 import（`platform/model-policy.ts`、`domain/review/context.ts`、domain 的 `evaluateToolGate`，至少 3 非空行；若 `readLastUsed`/`readRequestHeader` 在 row-kit 则 import 名合并到现有 row-kit import 可 0 行）；`attachModelPolicyGate(ctx, {…})` 调用与 7 个 deps 字段 ≥9 非空行；`readLastUsed` 需要 `sessionProjections` 读面（rc5 `session-projections/src/index.ts:561` `getProjections(session, ['modelSelection'])`；`model-selection.ts:73-91` 返回 `{lastUsed,next}`），capture/get ≥1–2 行；合计 **≥13–15 非空行**，不是 9–12。
- **row-kit `+20–28` 同时要装**：`RowContext.on?`（1）、`createWhitelistReader(ctx,port)`（约 8：get + 惰性 isReviewActive + 类型/import）、“readers”（按 §4 line 224 的用词）。而 R56 M1.4 点名的 `readLastUsed`/`readRequestHeader` 在 v21 全文没有独立文件名/行数，只能推测是 row-kit 的 “readers”。若两者都在 row-kit：`readLastUsed`（读 `sessionProjections.getProjections(session,['modelSelection']).values.modelSelection.lastUsed`、校验 `{provider,model}` 非空、容错）+ `readRequestHeader`（`session.requestHeader()?.config` 校验）至少 **12–20 非空行**；row-kit 合计约 **21–30**，上界已越过 28。
- **evaluateToolGate 无文件、无行预算**。§3.3 line 101 规定了完整行为（off、受管工具、skill_manage action 分类、pinned/UNKNOWN→lastUsed→requestHeader 优先级、5 种 reason、diagnostic、模板），§4 的 domain 文件表却只有 `snapshot.ts 40–60 / policy.ts 30–45（仅写 isForeground）/ enable.ts 15–25 / gate.ts 30–50（createGovernanceGate）`，**没有任何 domain 文件承接 `evaluateToolGate`**（`policy.ts` 30–45 连 isForeground+工具门+类型不可能装下）。domain 余量 11072 足够，所以这不是硬上限问题，但“文件清单/预算”本身没闭合，实现者只能自创文件，破坏 v21 自己“每文件有归属”的账。

**合并后的诚实上界**：按 v21 自身分项，runtime 13–15、row-kit 21–30、curator-wiring 15–22、curator 0–5、merge 0–3 → 其他 **49–75**；`1265 + 160 + 75 = 1500`，已零余量，`1265 + 140 + 49 = 1454`。声明上界 **1495 不成立**（最坏 1500，且只要 rows/review 实测 162 或 curator-wiring 23 即破 1500）。v21 留了“>1500 停下 DCR/减面”的熔断，这避免了“静默破限”，但不能替代设计阶段把归属与区间写诚实；v21 也没有像 R56 要求那样给出“超出后预先砍什么面”的具体清单（只写 DCR/减面）。长期看，`rows/review` 在剩余 8 行余量下靠“拆 domain”压到 140–160 是方向正确的，但必须把 `evaluateToolGate`/`readLastUsed`/`readRequestHeader` 的落点与各自行数写进 §4 并重算区间（至少 1454–1500，目标改 ≤1490 或明确接受零缓冲）。

**最小修正**：① 在 §4/§3.3 写死 `readLastUsed`/`readRequestHeader` 归属（推荐 row-kit，或独立 `rows/model-route-readers.ts` 并计行）与 `evaluateToolGate` 归属（推荐 domain/model-whitelist/tool-gate.ts 或并入 gate.ts 并改 gate.ts 行预算）；② 按上述实算把 rows 区间改为诚实值（row-kit 21–30、runtime 13–15，并给 rows/review 实测后回写），若不想零缓冲则先无条件迁出/再减一面（例如 `rows/review` 目标 ≤150、curator-wiring 压到 ≤18）；③ G0-10 仍以 AST `rows≤1500` 为硬门，超限即停并回写。

### M2（中）未审计分支 `discard` 仍自相矛盾；`discard`/`take` 在 v21 下无生产调用点（R56 M3 的残留、L3 未修）

- **同一条分支两处相反**：I2 a)（line 26）：“`audited=false`→deliver 顶部静默（不 claim notice/不读白名单/不调 turnEnd/不记诊断；**discard**）”；§3.2 line 81：“**第一行 `if(!deps.audited(sessionId)) return`**（未审计直接返回，**不 discard**/不 claim/不 observe；listener 已早退）”。一个要求 discard，一个明令不 discard，实现者无法同时满足，G0-14 只写“未审计=observe/claim/deliver 全 0”也没有判定 deliver 内部是否调用 discard。
- **后果不是纯措辞**：§3.2 line 78 明确“仅 audited 会话…observe；未审计不 claim、不 observe、不 deliver（rows/review.ts:175 早退）”。既然 listener 对未审计会话直接早退，`deliver` 的 audited=false 分支只在“observe 后 `sessionAudited` 翻转”的 TOCTOU/单测可达；此时按 line 81 不 discard，已观察到的 `TurnState`（messages 引用）会留到 TTL 30min 或下一次 sweep，期间若 probe 再翻回 audited，下一事件会接到旧累加态（turn-start 会覆盖，但轮中事件不会）。按 I2 a) discard 才是 R56 M3 要求的“观察后翻转时 discard 清态”。
- **死 API**：`turn-pipeline` 导出 `observe/peek/take/discard/sweep/dispose`（line 89）。`take` 在 v21 全文没有任何调用点（turn-end 用 `observe` 返回，notice claim 用 `peek`），R56 L3 已建议删除但 v21 保留；`discard` 若按 line 81 不调用也没有生产调用点（只在 I2 a) 的歧义里出现）。这与 v21 自己“clear() 由 dispose() 承接（不双 API）”的减法方向相反，留下两套永远不执行/互相矛盾的状态清理口。
- **最小修正**：二选一并全文一致——(A，推荐，贴合 R56 M3 建议) `deliverCompletedTurn` 开头 `if (!deps.audited(sessionId)) { deps.discard(sessionId); return }`，I2 a) 保持 discard，G0-14 明确“未审计常规路径不 observe/不调 deliver；deliver 的 audited=false/观察后翻转=discard 且不写诊断”，TOCTOU 用例断言状态被清；(B) 若坚持不 discard，则删 I2 a) 的 “discard”，把 `discard` 从 pipeline 导出删掉（或只留单测）并说明翻转态仅靠 TTL/sweep，同时删掉 line 87/85 的“清理 accumulators”（observe(turn-end) 已删态，无对象可清）。无论 A/B，删 `take`。G0-13 加“翻转后状态是否残留”的断言。

### M3（中）platform 层两处写法按字面实现违反 R01（`platform` 允许边只有 platform/shared/kernel），R56 L8 未真修

- **实锤**：`packages/scripts/README.md:183-190` 的矩阵：`platform` 允许目标 = `platform, shared, kernel`（仅 `kernel/lock.ts` 的少量符号），**不含 domain**；当前 `src/platform/*.ts` 对 `../domain`、`../rows` 的 import 为 0（已 grep）；`InMemoryDiagnostics` 定义在 `domain/policy/ports.ts:33`，当前唯一实例在 `rows/runtime.ts:10,52`。
- v21 line 117 仍写 `commands.ts` 薄壳 `serviceOf<CondenseService>('evolutionCondense')`，R56 L8 要求“在 commands 内声明结构接口 `CondenseLike`（或在 shared 放端口类型），不要为类型 import domain”；v21 只在 line 117 用了 domain 类名，未出现 `CondenseLike`/结构接口（§4 文件表 commands 也只写“薄壳 −22；curator report…”）。若照字面 import type，R01 会红（R01 递归区分 import type/value，但 platform 的 type 边同样不在允许表）。
- v21 line 99：“attach-failed 诊断写**本地 InMemoryDiagnostics**（抛出后路由未注册…）”。`platform/model-policy.ts` 在 platform 层，不能 `new InMemoryDiagnostics()`（需 import domain/policy/ports.ts → R01 红）。deps 里已有 `diagnostics`（由 runtime 注入的同一个 InMemoryDiagnostics），正解是 `deps.diagnostics.record(...)` 再 throw，而不是在 platform 新建；v21 用“本地 InMemoryDiagnostics”把两件事混在一起，照字面实现会触犯硬门。
- **最小修正**：① line 117 改为 `serviceOf<CondenseLike>`，在 §4/§3.4 明写 commands 内声明结构接口（`{condense(input): Promise<…>}`），platform 不 import domain；② line 99/§3.3 改为“attach-failed 经注入的 `deps.diagnostics` 记录后抛出；platform 不 new/不 import InMemoryDiagnostics；该 sink 随 runtime 失败释为不可观察，可观察性以抛出的 Error/Loader 日志为准”；G0-3/G0-10 加 R01 结构门证据。这不是新架构，只是把 R56 已点名的层边界写回规范，避免实现者按字面把 R01 弄红。

## 低（不阻塞；建议同轮清）

- **L1（dead API）**：`take` 无调用点；若 M2 选 B，`discard` 也无调用点；删多余导出。`deliverCompletedTurn` 两段流程（line 84/85 与 line 81–88）重复叙述，建议合并，删“清理 accumulators”“若 snapshot.readError→read-error（已提前）”这类死条件。
- **L2（TTL 实现双轨）**：v21 line 78 说“TTL/cap 复用现 TurnAccumulatorStore 值（常量不新增；时钟注入 now）”，但 `TurnAccumulatorStore`（`domain/review/turn-accumulator-store.ts:2-39`）内部是 `Date.now()`、`#seen` 私有，**接不进 `sweep(now)`**；若 pipeline 重写一份，则出现两套 TTL 实现，旧 store 只剩 `tests/review/aux-queue-concurrency.test.ts:41-53` 引用。R56 L4 的建议未真正落地。建议：pipeline 直接内联 TTL/cap 常量并迁/删旧 store 及测试，或改造旧 store 接受 `now` 并作为唯一实现；G0-13 用注入时钟测 TTL/cap/sweep。属低（不影响判定正确性，但长期双轨）。
- **L3（G0/文档口径）**：§6 标题仍写“（v13）”、line 259 仍写“本文件 v17 = …”；不改不影响实现，属陈旧。G0-10 说“fn.ge80 29/30、不新增”，但 `deliverCompletedTurn` 文件 90–120 若未按计划拆到 <80，会新增一个 ge80（30/30 仍过，但“不新增”不实）；请把拆法写成硬约束或把 ge80 预算改为 ≤30。
- **L4（readLastUsed 读面未写实现路径）**：§2 只引 `model-selection.ts:73-91`/`session-projection/index.ts:561-579`，§3.3 只给 `readLastUsed(exec.agent?.session)`。实现上需 `ctx.get('sessionProjections')`→`getProjections(session,['modelSelection']).values.modelSelection.lastUsed`（rc5 实测 API），并校验 `provider/model` 非空；`values` 缺失/投影抛错时回落 `requestHeader`，再由 handler 异常→null。建议把这 3 行读路径写进 §3.3，否则“lastUsed→requestHeader”这一写门主路径在设计中是黑盒（仍可由实现者补齐，故列低；若与 M1 一并改，正好把归属写死）。
- **L5（`modeOn=null`+`恢复默认` 与 modeOn=false 空态文案）**：空态 reset 的用户分支已自洽（见下），仅“空保存”小标题名不副实（实际讲的是 reset 空态），易误读为“保存空草稿”；建议改标题。

## 实锤（本轮亲核，非引用他人）

- 哈希/HEAD 一致；verify-budget 实跑：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、domain 18928/30000、fn.ge80 29/30、fn.applyRowMax 160/200、fn.over100 0、tests.maxSpec 922/1000、scripts 7404/8000、maxFile 598/600（`vault.ts`）。与 v21 §2 line 55 对齐。
- `rows/review.ts` 非空 227；`runDeep` 102–115 = 14 行；`turn-end` 现网 `accumulators.delete`（:217），skip 后无 accumulators 可清。
- reader 事实：`row-kit.ts:114-132` 的 `liveConfigPort.get` 缺行/缺键返回 undefined，仅 `entries()`（:93-98）会抛；`runtime.ts:50` 是唯一生产 ConfigPort；`createWhitelistReader(ctx, port)` 直接包已构造 port 的修正方向成立（`port.get` 对缺行返回 undefined→active 但缺配置=off）。
- 写门挂载：`runtime.ts:72-73` host 组装→`ctx.provide('evolution',host)`；`attachToolEvents` 检查 `ctx.on`（`tool-events.ts:363-366`）；`RowContext.on?` 缺失（`row-kit.ts:20-25`）；rc5 `tools/pre-execute` waterfall（`core/tools/src/events.ts:18`）、`ToolExecutionInput` 有 `name/arguments/agent?`（`contracts.ts:249-262`）、deny `{kind:'deny',reason,info?}`（:481-485）；`agent.session.requestHeader()` 存在（rc5 `core/session/src/session.ts:189`）；`modelSelection.lastUsed` 投影（rc5 `core/agent/src/model-selection.ts:73-91`）；`getProjections`（rc5 `session/session-projection/src/index.ts:561-579`）。
- `isJobChildSession` 在 `jobs/active-children.ts:15`；`rows/memory.ts:17,221`、`rows/skill-authoring.ts:24,218` 已 import jobs；domain 零 jobs import；v21 把 `isForeground(session,isJobChild)` 放 domain policy 纯函数、rows 注入 isJobChild 的方向符合 R01；G0-8/14 需锁 subagent/job child/side/rewind/普通前台。**R56 M2 已修。**
- 未审计：现网 `rows/review.ts:175` 早退；v21 明确“不 observe/不 claim/不 deliver、无状态残留”，矩阵 line 217 改对、G0-14 加“未审计=observe/claim/deliver 全 0”；**R56 M3 主矛盾已修**，仅剩 M2 的 discard 句。
- reset：`savedValid=whitelistView.models`、`selectionChanged=panelOpen && !sameRouteSet(draft,savedValid)`、`dirty=panelOpen && (selectionChanged || invalidCount>0)`；`reset 仅 busy/refreshing 或 selectionChanged 禁`；空×三模式（true 仅关/false 禁用+“没有可清空的模型。”/null 仅关）+ closed/修复态可 reset + 刷新冻结已写死并进 G0-7。逐组合核过：true+空+panelOpen 空草稿、true+bad+空合法集+draft=[]、off+空、null+空、off/true 非空 panelOpen 且 selectionChanged=false、修复态 draft=savedValid、改勾选 selectionChanged=true、panel closed → 均落到单一分支，无死按钮/矛盾。**R56 M4 已修。**
- 分层：gate 工厂 `createGovernanceGate({readSnapshot,readRoute})` 在 domain、回调注入（不 import rows/platform）；rows/curator-wiring 只做 reader/gate 接线；`evaluateGovernanceRoute` 纯判定在 domain；merge-aux 显式 route 在既有 try 内；`curator.view` 四态/`reportDegraded` 方向与源码对得上（`routes.ts:336-347,376-393`、`domain/curator/service.ts:268-282,365-428`、`rows/curator.ts:66-71` 现自动 tick 的 `readCuratorSettings` 确在 catch 外，v21 要求修是对的）。仅 M3/L1 所列残余。
- full-key readError 与 review-settings-error 的分流、`off-by-switch` 独立走 turnEnd、readError 仅 completed 前台、非 completed 先原 turnEnd：与 I2/矩阵/G0-13/14 交叉核对一致（非 completed 不读白名单/不记诊断；非前台 completed 即使 readError 静默；off legacy 不预读 settings）。
- C2/V1：v21 line 56/226 列出的 DCR 项与 `packages/scripts` 现有 360/99/44 基线口径一致（未逐项实现，属 DCR 范围）；发布硬门（真实模型证据/否则用户明示豁免）显式，符合用户“真机验收才算过”。

## 需验证（未亲核/待 G0，非本轮阻塞依据）

- `sessionProjections` 在 row ctx 的可取性、投影 `lastUsed` 在 root/PTC/aux/子代理/job child 的实际值与异常行为（G0-1/G0-2/G0-4）；ALS 到 `tools/pre-execute` 的传播（root/PTC/并发/嵌套/旧 aux 运行中开模式，G0-4）。
- `session.header?.origin` 在 rc5 的字段名与 'subagent' 取值（本轮未在限定时间内定位到声明，G0-8 必须断言；若字段不是 `origin` 或不是 'subagent'，前台谓词需按实际改）。
- 真实 prepend 两注册顺序/后注册 ask/attach 失败使 runtime apply 失败且 memory/skill 不挂载（G0-3/G0-9）；全部 G0-1..15 未真机。
- 预算区间需实现后 AST 回写（本轮只有当前基线，不能预知拆分后的真实行数）。
- 未逐条复核 rc5 `agent.ts:548-575`、`message.ts:192-195`、`tool-events.ts` 其余行号；v21 其余源码行号部分沿用；本轮列出的亲核项已逐条给出。

## 替代方案 / 推荐

1. **预算**：不要靠“每文件压缩到区间下沿”硬凑 1495。更长期稳妥的做法是：把 `rows/review` 的职责进一步收到“仅 Cordis listener 适配 + 装配”（目标 ≤140），把 `readLastUsed`/`readRequestHeader` 与 `evaluateToolGate` 明确落到 domain/row-kit 各一处，按 1454–1500 诚实报；若必须留缓冲，先把 `rows/curator.ts` 的 nominate/jobs 现有代码继续抽到 `curator-wiring` 之外或把 `rows/merge.ts` 的 0–3 保持为 0。硬门仍由 G0-10 AST 实跑裁决。
2. **未审计**：选 M2 的 (A) discard 方案，语义与 R56 建议一致：常规路径不观察、不产生状态；deliver 的 audited 守卫作为 TOCTOU 兜底并清态；`take` 删除。不要保留两套清理口。
3. **R01**：commands 用结构接口 `CondenseLike`；model-policy 只用注入 deps；把“platform 不 import domain/rows”写进 G0-10 的 R01 证据，代码评审时以 `verify-structure` 实跑为准。
4. **readLastUsed 读面**：在 §3.3 写明 `get('sessionProjections')` → `getProjections(session,['modelSelection'])` → `lastUsed` → 校验 → 失败回落 `requestHeader`；无投影服务时不要因此把强模型普通写误判，因为 `requestHeader` 仍在，且所有读取异常→handler null→model-unknown（on 时拒绝，方向安全）。

## 仍成立（v21 已核且成立）

- gate 工厂归属 domain、回调注入；`evaluateGovernanceRoute` 判别联合/真值表/10 条文案；curator/condense 共用 gate；`CondenseService` 与 curator 生命周期分离、commands 薄壳（类型接口见 M3）；merge 不管。
- 写门：`rows/runtime.ts` 在 `provide('evolution')` 前 attach，缺失 `on`/`effect`/注册失败→抛 Error→runtime apply 失败→不提供 evolution→memory/skill 行不挂载（`runtime.ts:142-149` 的 catch 会 close home 并 rethrow，方向对）；受管工具仅 memory、skill_manage；只读 `inspect/list/review` 放行、feedback/pin/unpin 属写；`exec.name/arguments/agent?.session` 与 rc5 接口对得上；UNKNOWN 放 shared 单一身份、无 ALS 返回 undefined。
- reader 闭包：`createWhitelistReader(ctx, port)` 直接包已构造 ConfigPort；active 三探针×auto/写门/curator；active 但 review 配置缺失→off（不是 readError）；readError 只来自 ports/entries 故障注入。
- reset 值比较/三模式/closed/修复态/refreshing/dirty 作用域；空×panelOpen 三模式；G0-7 六条；无死按钮/矛盾（仅标题 L5）。
- 未审计不 observe/claim/deliver；整份 TurnState（messages+signals）深等进 G0-13；routeUnknown 粘性、混合合法+非法两顺序→model-unknown；raw 映射（user raw=data、assistant raw=data.message、tool-call id/arguments 回退、tool-result 整条 data、turn-end reasonKind/turn）；notice claim 用 `peek()?.turn ?? 0`；TTL/cap 值、时钟注入方向（实现双轨见 L2）。
- `safeReviewView` 包整个 view、degraded 优先级、`feedbackDegraded` 仅外层、`normalizeReview(view,feedback)` 拆参、overview degraded→null；ReviewPage/Section 0→0b 短路；方向成立。
- 发布硬门显式（真实模型证据；拿不到不发布除非用户明示豁免并记发布记录）。

## 未验证

- 未运行任何宿主/浏览器/安装/测试/真实模型；G0-1..15 全部未执行。
- 未验证实现后的 rows/platform 实际行数、fn.ge80 实际新增；只核了当前基线。
- 未定位 `session.header.origin` 的 rc5 声明；列为 G0-8 必验。
- 未逐行复核 v21 中未列入“实锤”的引用（如 `agent.ts`/`message.ts` 等的具体行号）；不据此下结论。

## 必须修清单（回改 v22 后重送全新评审）

1. **M1**：§4/§3.3 写死 `readLastUsed`/`readRequestHeader` 与 `evaluateToolGate` 的文件与行数归属；按 runtime 13–15、row-kit 21–30 等重算 rows 诚实区间（当前最坏 1500），并写清超限时先减哪一面；G0-10 用 AST 实跑回写。
2. **M2**：统一未审计/discard 语义（推荐 A：deliver 的 audited=false 守卫 discard；常规未审计 listener 早退不 observe），G0-14 加断言；删 `take`（及按选择删 `discard`/冗余“清理 accumulators”）。
3. **M3**：`commands.ts` 改结构接口 `CondenseLike`（platform 不 import domain）；`attach-failed` 改为经注入 `deps.diagnostics` 记录后抛出，platform 不 new/import `InMemoryDiagnostics`；G0-3/G0-10 纳入 R01 实跑证据。
4. **低优先同轮清**：L2 TTL 单实现、L4 readLastUsed 读路径写明、L3 文档版本/G0 口径。
