# R56 架构 / 长期最优 / 反屎山 评审（round-19）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v20.md`（实测 sha256 `79cf1e08…a48e3a`，与送审一致）；`COPY-DECK.md`（`0bef6503…2f7108c6`，与送审一致）。
- 源码：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（`git status --short packages` 空）；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方法：只读逐条对账源码 + 只读运行 `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json`（exit 0）。未运行宿主/测试/安装/浏览器；未读取本轮其它评审者的报告（round-19 目录内 R55/R57 未打开，结论独立形成）。

## Verdict：**changes-required**

无高阻塞；有 **4 项中阻塞**（无高）：**M1** rows 总账与自身分项不自洽（最坏 1506 > 硬上限 1500），G0-10 阈值两处冲突（1470 vs 1490），`readLastUsed`/`readRequestHeader` 无文件/行数归属，且 >1490 的兜底“把 gate 构造移入 domain”在层矩阵下不可行；**M2** `isForeground` 放 `domain/review/policy.ts` 而公式引用 `isJobChildSession`（jobs 层），按字面实现会触犯 R01（domain 不得 import jobs），谓词注入契约与行数未写；**M3** “未审计是否 observe/discard”在 I2 a)、§3.2、行为矩阵、G0 之间互相矛盾；**M4**“恢复默认”在“空名单 + 面板打开 + 未改勾选”下被谓词判为可用但 §3.5 没有任何动作分支（on/off 两个状态都落空），且“reset 仅 busy 或 selectionChanged 禁/始终可用”与 readError/degraded 冻结 reset 的条款未对齐。

v20 对 R53 的主干修复（pipeline 六类事件/route 单源/`peek`/`clear`/`dispose`/证据深等；readError 顺序统一；reset 面板关闭态；rows/review 140–160 与 `injectNotice`/`isForeground` 归属）方向基本成立，但上述四处仍会在实现/门禁时反噬，必须回改后再送全新评审。

## 高（阻塞）

（无）

## 中（阻塞）

### M1（中，rows 预算：分项和 ≠ 声明区间，硬 1500 不闭合，G0-10 自相矛盾，兜底违反层矩阵）

**1. “其他 46–73”是 v19 旧数，与 v20 自己的分项不符。**
- v20:89/225：“rows 总量 = 1265 + 140..160 + **其他 46..73** = 1451–1498”。
- 同一句及 v20:224 的分项：`rows/runtime` +9–12、`rows/curator.ts` apply <80（现状 74 非空行 → +0..+5）、`rows/curator-wiring.ts` **34–43**、`rows/row-kit` +12–18、`rows/merge` +0–3 → **55–81**。
- `46–73` 正好是 v19 的旧组合（9–12 + 12–18 + **25–40** + 0–3）；v20 把 curator-wiring 改成 34–43 后没有回改总数。
- 修正后：`1265 + 140 + 55 = 1460`，`1265 + 160 + 81 = 1506` → **1460–1506**，上界已越过“硬 1500”。即使扣掉兜底 10–15，最坏为 **1491–1496**，仍高于“目标 ≤1490”；声明区间 1451–1498 没有任何组合能对上。

**2. 兜底“>1490 把 gate 构造部分移入 domain gate helper 省 10–15”（v20:89/225）在 R01 下不可行。**
- `packages/scripts/verify-structure.mjs:71-84`：`domain: ['domain','shared','kernel','diagnosis']`；domain **不能** import rows/platform/jobs。`createWhitelistReader` 在 `rows/row-kit.ts`（v20:64/99），`readGovernanceRoute` 在 `platform/curator-model.ts`（v20:106/111）；`rows/curator-wiring.ts` 的 gate 闭包必须同时拿 `ctx`、row-kit、platform 路由读取器与 domain 纯判定——它只能在 rows 层构造。v20:111 自己也写“由 rows/curator-wiring.ts 构造闭包…纯判定 evaluateGovernanceRoute 在 domain”。
- 把这段移入 domain 要么让 domain import rows/platform（R01 红），要么只是换一个回调工厂、rows 仍要写 `readSnapshot`/`readRoute` 两个 lambda 与 import，省不到 10–15 行。即：**越线后唯一合规兜底是“停下 DCR”**，而设计把“移入 domain”列为首选兜底并据此声称 1451–1498 可控，属于把预算风险后置。

**3. G0-10 的阈值与 §4 冲突。**
- v20:89/225：“目标 ≤1490 / 硬 1500”、“G0-10 rows≤1490/硬1500”。
- v20:231（G0-10）：“**rows≤1470（硬 1500）**”。
- 按 1470 门，设计自己认可的 1471–1498 区间全部失败；按 1490 门，1471–1490 才通过。实现前必须统一唯一阈值（建议目标/门禁均 ≤1490、硬 1500，或保留 1470 则必须无条件先迁出更多行）。

**4. `readLastUsed`/`readRequestHeader` 无明确归属，`row-kit +12–18` 装不下。**
- v20:99：`attachModelPolicyGate` deps 含 `{get, diagnostics, currentReviewModel, readLastUsed, readRequestHeader, evaluateToolGate}`，“ALS/reader 函数来自 domain context/row-kit”。
- v20:224：`row-kit.ts +12–18（on?、createWhitelistReader(ctx,port)、readers）`；v20:89：`rows/runtime +9–12（只 attach+ALS，gate 在 curator-wiring）`——两者都没给这两个 reader 留出独立行数。
- 源码成本：`readLastUsed` 需经 `sessionProjections.getProjections(session, ['modelSelection'])`（rc5 `packages/session/session-projection/src/index.ts:552,561-579`，同步返回 `{values:{modelSelection:{lastUsed}}}`）并校验 `{provider,model}` 非空 + try/catch，约 8–12 行；`readRequestHeader` 走 `Session.requestHeader()`（rc5 `packages/core/session/src/session.ts:189`）+ 校验，约 4–6 行；`createWhitelistReader` 约 6–8 行；`RowContext.on?` 1 行；加 import 2–4 行 → **row-kit 约 +20–28**，不是 +12–18。若放进 runtime，则“+9–12 只 attach+ALS”也不成立（deps 对象 6 项 + 两个 reader 闭包）。
- 这项与第 1 项叠加：rows 最坏可能再 +8–10（**~1510–1516**）。

**5. `runDeep` 仍为条件迁移，与 `rows/review 140–160` 不自洽。**
- v20:89：“rows/review 140–160”；v20:224：`domain/review/deep-run.ts`（“仅在需迁 runDeep 时 20–30”）。
- 现状 `rows/review.ts:100-115`（subagent/jobs/runDeep）约 17 行；当前 review.ts 是非空 227 行、apply 160 行（`verify-budget`: `applyRowMax rows/review.ts 160`）。R53 按源码逐块估算“迁出 runDeep 后 146–176”；v20 的 140–160 只有在 **runDeep 无条件迁出** 并进一步压缩 listener 时才成立。若保留 runDeep，140–160 基本不可能，且“其他”没有为它留位（+17 → 最坏 ~1527–1533）。

**最小修正**：① 按分项重算并写诚实区间（至少 1460–1516，或先无条件迁 `runDeep` 后再给区间）；② 明确 `readLastUsed`/`readRequestHeader` 的文件归属与行数（推荐新 `rows/model-route-readers.ts` 或在 row-kit 计 +20–28，并同步 runtime 的 deps 行数）；③ 统一 G0-10 与 §4 的阈值；④ 删除“把 gate 构造移入 domain”的兜底，改为“AST 实测 >1500 即停下 DCR；要保 ≤1490 必须预先无条件迁出/精简（如 `runDeep` 无条件迁出、`rows/review` 的真实上界按 160 计）”；⑤ G0-10 必须 `--typescript rc5/node_modules/typescript` 真跑后回写区间。

### M2（中，`isForeground` 放 domain policy 与 jobs 层依赖冲突；谓词注入与行数未定义）

- v20:79：“`foreground = session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；rows 注入 `isForeground`”。
- v20:89：“`isForeground` 纯 helper 在 domain policy”；v20:224：“`policy.ts` 30–45（含 isForeground helper）”。
- 源码：`isJobChildSession` 在 `packages/evolution/src/jobs/active-children.ts:15`（读进程内 `Map`）；`verify-structure.mjs:78` 的 domain 允许边里**没有 jobs**；现有 `src/domain/**` 无任何 `jobs/` import（已全量 grep 0 命中）。
- 结果：若把公式照抄进 `domain/review/policy.ts`，会新增 `domain/review/policy.ts → jobs/active-children.ts` 价值 import，**G02 R01 直接红**。若按 v20:79 由 rows 注入 `isForeground`，则 helper 不应在 domain（或 domain 的 helper 必须接受 `isJobChild: (id)=>boolean` 谓词参数、由 rows 绑定 `isJobChildSession`）——v20 没写这个签名，也没把 rows 侧绑定/import 的行数计入 M1 的 `row-kit +12–18`/`runtime +9–12`。
- 另外，`session.header?.origin` 来自回调 `session`，`isJobChildSession` 来自 `sessionId`：注入的 `isForeground` 必须同时拿到二者（`(session, sessionId)` 或闭包按次构造），签名为 `deps.isForeground(session)` 还是 `(session, sessionId)` 也未写死；`deliverCompletedTurn(deps,{sessionId, session, ...})` 传了 `session`（v20:81）说明可以做到，但需明确。
- **最小修正**：二选一并写死——(A，推荐) `domain/review/policy.ts` 导出纯 `isForeground(session, isJobChild: (sessionId:string)=>boolean)`，rows 注入 `isForeground: (session, id) => policyIsForeground(session, isJobChildSession)`（rows import `jobs/active-children.ts` +1 行、绑定 1–3 行，计入 rows 总账）；`auto-delivery` 只调 `deps.isForeground(session, sessionId)`；(B) 整个 helper 放 rows（domain 不出现 `isForeground`，同步改 §4 文件表与 policy.ts 行数）。G0-8/G0-14 断言 subagent、job child、side/rewind、普通前台四类；G02 R01 纳入发布门证据。

### M3（中，未审计会话“是否 observe/discard”在规范正文与行为矩阵中相反）

- v20:78：“**未审计会话不 claim/不 observe（保持现状；notice claim 仅 audited）**”；v20:81：deliver 第一行 `if(!deps.audited(sessionId)) { deps.discard(sessionId); return }`；v20:217 矩阵：“未审计会话…| 静默…；**routeTracker 已 observe，turn-end 后 discard 清累加器/路由**”。
- v20:26（I2 a)）又写：“`audited=false`→deliver 顶部静默（…；discard）”。即三套说法：① 不 observe、不 deliver（§3.2）；② 已 observe、turn-end discard（矩阵）；③ deliver 顶部对 !audited 兜底（I2/§3.2 首行）。现状源码 `rows/review.ts:175` 是在 normalize/累加前 `if (!sessionAudited(sessionId)) return`，即现状是①。
- 影响：按②实现会让所有未审计会话（chat preset、未暴露工具的会话）也持有证据数组与路由状态，直到 turn-end/TTL/cap；与“保持现状”相反，也改变内存滞留面；按①实现则 §3.2 的 `discard` 与 I2 a) 在生产不可达（仅 TOCTOU/单测），矩阵 217 为假；单测可能锁出相反的 observe/状态断言。G0-13 只断言“未审计×off=skip 非 legacy”，未锁“未审计不产生 pipeline 状态”。
- **最小修正**：选①（推荐，符合“保持现状”与最小状态面）：矩阵 217 改为“不 claim、不 observe、不产生状态/无需 discard；写门/curator 门独立”；I2 a) 与 §3.2 注明 deliver 的 `audited!==true` 守卫仅兜底“observe 后 probe 翻转”的 TOCTOU/单测，不是常规路径；G0-13 增“未审计会话不产生 pipeline 状态、不调 deliver/noticeEvent；观察后翻转时 discard 清态”。若选②，则删 §3.2“未审计不 observe”、把观察范围改为全部会话并重算 TTL/cap/内存与 rows listener 行数（`sessionAudited` 只能用于 claim 与 deliver），影响 M1 预算——不建议。

### M4（中，恢复默认：“空名单 + 面板打开 + 未改勾选”谓词判可用但无动作分支；冻结条款与“仅 busy/selectionChanged 禁”未对齐）

- v20:149 把 `panelOpen` 与 `draft` 绑定：“面板关闭时 draft 未定义”“面板关闭（无草稿）时 reset 始终可用”；v20:159：“reset 仅 busy 或 selectionChanged 禁；面板关闭/修复态可用”。`selectionChanged = panelOpen && draft !== savedValid`。
- 状态：`count===0 && invalidCount===0`，`panelOpen=true`，`draft=[]===savedValid` → `selectionChanged=false`，`busy=false` → **reset 可用**（面板关闭才叫“无草稿”；打开面板后 `draft` 存在，即使为空）。COPY:54/112 与之一致（“面板关闭/修复态可用”“仅 busy 或 selectionChanged 禁”）。
- 但 v20:151/152 的动作分支：①“非空或 invalidCount>0 或 modeOn===null → 清空+关模式”；②“空+**无草稿**+modeOn true → 关闭白名单模式？”；③“空+**无草稿**+modeOn false → 禁用+没有可清空的模型”；④“modeOn===null 且空 → 仅 set false”。对 `modeOn=true/false` 且空名单+面板打开，①不适用（空且非法），②③都要求“无草稿”（面板关闭），④不适用 → **reset 按钮可用但无确认/动作分支**（死按钮或实现自行发明 no-op/关面板）。
- 可达性：空名单是首次配置的默认态；`on-empty` 文案直接给“打开选择模型”按钮（COPY:51），用户点开后即处于该态；`modeOn=false` 空名单开面板新增模型时同样处于该态。G0-7 六条只覆盖“面板关闭正常/坏名单/modeOn null；panelOpen 改勾选；panelOpen 坏名单未改；busy”，**未覆盖空名单×面板打开**。
- 另：v20:149“面板关闭…reset **始终可用**”、v20:159“reset 仅 busy 或 selectionChanged 禁”未加限定，而 v20:143 明确规定 `readError/degraded/viewStatus!=='ready'/模式面板冻结` 时“冻结…恢复默认”，且 `viewStatus=error/loading` 下 Section 隐藏/冻结；`inactive` 才是不冻结。两处并举会让实现者对“readError 时面板关闭的 reset 是否真的可用”产生分歧。
- **最小修正**：把 reset 谓词写成一条可判定式并覆盖空名单：
  `resetDisabled = busy || selectionChanged || (modeOn===false && count===0 && invalidCount===0)`（`inactive` 除外；`readError/degraded/loading/viewStatus=error` 时按 §3.5 冻结/隐藏优先）。空名单时不再依赖“无草稿”分支：`modeOn===true`（含面板打开）→ `关闭白名单模式？` 仅 `set mode=false`，成功关面板/清草稿；`modeOn===false` → 禁用+`没有可清空的模型。`（不论面板是否打开）；`modeOn===null` 空 → 既有仅 `set false`。把 v20:149/159 的“始终可用/仅 busy 或 selectionChanged 禁”改为“除 busy/selectionChanged/空名单且模式关（以及 §3.5 的读错冻结）外可用”。G0-7 六条扩为：空名单×{面板开/关}×{on,off,null} 的 reset 可用性、动作、确认句与成功后关面板；readError/degraded/loading/viewStatus=error 下面板开/关 reset 均不可用且不弹假 alert。

## 低（不阻塞；建议同轮清）

- **L1 `shared/model-whitelist.ts` 的范围前后不一，`UNKNOWN` 身份风险**：v20:62 说该文件只放 `ModelRoute`（8–12 行）；v20:224 说放 `ModelRoute、UNKNOWN、ReviewModel`（10–14 行）；v20:91 让 `domain/review/context.ts` “导出…UNKNOWN”。平台 `model-policy.ts` 不 import domain，所以 `UNKNOWN`/`ReviewModel` 必须**单一定义在 shared**，`context.ts` 只 import/re-export，`evaluateToolGate` 的 `pinned===UNKNOWN` 才与平台拿到的值同一身份。请统一 §3.1 与 §4 并在 G0-4 加 `Object.is`/身份断言（否则若 context 另建哨兵，aux 无 pinned 的 UNKNOWN 会被当普通 route/undefined，落到 lastUsed→requestHeader，弱/未知写门判定反转）。
- **L2 `claimed.turn ?? 0` 是悬空标识（v20:78）**：`claimed` 对象全文未定义；rc5 `user/message` data 是 `UserMessage`（`packages/core/session/src/types.ts:310`），无 `turn` 字段。按现状 `acc.turn` 只是 pipeline 状态的 turn，直接用 `pipeline.peek(sessionId)?.turn ?? 0` 即可（不要保留不存在的 `claimed.turn`）。G0-13 断言 claimed 事件携带的 turn 等于当前 turn-start 的 turn、无状态时为 0。
- **L3 死 API/双清理口**：`take(sessionId)` 仍只有“兜底”字样、无调用点；`clear()` 与 `dispose()` 都“清全部”、没写 listener dispose 调哪个；TTL timer 的 `clearInterval` 未写进 teardown。建议删 `take`（`observe` 的 turn-end 返回 + `peek` 已覆盖），只留 `dispose()` 并在 `ctx.effect` 同时 `clearInterval` + `pipeline.dispose()`；`discard` 保留给 M3 的 TOCTOU。
- **L4 TTL/cap 复用口径不清、两个时钟风险**：`domain/review/turn-accumulator-store.ts:7,15,26` 的 TTL 30min/cap 1024 硬编码 `Date.now()`，没有 `sweep(now)`；v20:78/89 既说“复用现 TurnAccumulatorStore 值（不新增）”，又让 pipeline 暴露 `sweep(now)`、由 rows 在 turn-end/TTL timer 调用。若 pipeline 内部继续用该 store，`sweep(now)` 接不进私有 `#seen`；若重写一份，就出现两套 TTL 实现，旧 store 只剩单测（唯一生产引用是 `rows/review.ts:127`）。建议把 TTL/cap/`sweep(now)` 统一收进 `turn-pipeline.ts`（时钟可注入），删除或改造 `TurnAccumulatorStore` 并迁移其测试（`tests/review/aux-queue-concurrency.test.ts:41-53`），只保留一份实现。
- **L5 §3.2 交付段落重复与“清理 accumulators”空操作**：v20:84 与 v20:85 是同一流程的两份详述（85 还保留“抛错分两种——若 snapshot.readError→read-error（已提前）”的冗余条件）；`observe(turn-end)` 已删态（v20:78/89），skip 路径再“清理 accumulators”没有对象可清，`discard` 只在 M3 的未审计/TOCTOU 有意义。请合并成一段、删“清理 accumulators”，避免实现者再造一个清理路径。
- **L6 G0-13 真值表缺 readError 三格**：正文顺序已统一（audited→非 completed 原 turnEnd→off legacy→非前台静默→readError skip→settings→evaluate），但 G0-13 只列了 `readError×disabled/inject=read-error skip`、`audited 非 completed×非前台=原 turnEnd`、`非前台×completed=静默`，未明确 `readError×{非 completed, 非前台, off}`。建议补齐三格断言（非 completed/off 不看 readError；非前台 completed 即使 readError 也静默无诊断）。
- **L7 assistant 路由“有效”谓词与证据回退未写死**：v20:78 只说“解析 valid model route，缺失/非法→model-unknown”；rc5 `assistant/message` 的 `message.source` 由 `createAssistantMessage` 固定为 `{kind:'model',provider,model}`（`packages/agent/llm/src/message.ts:192-195`、`agent-loop/src/agent.ts:548-575`）。建议在 §3.2 写死：要求 `source.kind==='model'` 且 `provider`/`model` 为非空字符串（trim 后），其余（含 `kind` 非 model、空串、缺字段、非对象）一律算非法，本轮 `routes` 保持空 → `model-unknown`；G0-2 加 missing/non-model/empty 三例。tool-call 证据的旧回退 `id: data.id ?? data.callId`、`arguments: data.arguments ?? data.input ?? data.args`（`rows/review.ts:207`）也应在映射表写明；G0-13 deep-equal 已能覆盖。
- **L8 `commands` 不应用 domain 类型**：v20:117 写 `serviceOf<CondenseService>('evolutionCondense')`，但 `platform/commands.ts` 属 platform 层，`verify-structure.mjs:79` 的 platform 允许边只有 `platform/shared/kernel`，不能 import `domain/condense/service.ts`。照现有 `CuratorLike` 先例（`commands.ts:194-204,305`）在 commands 内声明结构接口 `CondenseLike`（或在 shared 放端口类型），`serviceOf<CondenseLike>`；不要为类型 import domain。另 `curator run` 因 `run().message` 改写 + `formatResult` 优先 message（`commands.ts:145`）会自动白话输出；`curator report` 需在 `commands.ts:310` 加 3–4 行读取 `report.llm.message`（envelope 顶层无 `message`，`domain/curator/report.ts:80-101`），这部分行数应计入 L9。
- **L9 platform 预算的 gross/net 口径**：v20:225 的 `commands −22` 是删除 `runCondenseCommand`（`commands.ts:402-428`，27 行）换 5 行薄壳的毛节省；`curator report` skip 白话再 +3–4 行 → 净约 −18–−19。`routes −4` 也偏乐观：`feedbackViewOf` 12 行（`routes.ts:336-347`）移出换 1–2 行（−10），`curator.view` 内联 report 四态约 +6–10，`overview` degraded 0–2 → 净约 −4…+2。修正后 platform 最坏约 **3986–3988**（余 12–14），仍 ≤4000，但“余 18”不实；保留 >3982 的删 `view-degrade` 兜底（省 8–10）并在 G0-10 记净值。
- **L10 文档陈旧**：v20:236 标题仍写“（v13）”，v20:259 仍写“本文件 v17 = …”；v20:259 “仅设计，无实现/发布”与 v20:6 当前状态可一并更新（不影响架构）。

## 实锤 / 需验证

**实锤（已亲核）**
- 送审两文件 sha256 与送审值一致；仓库 HEAD `7befffaa3`、`packages` 无脏改动；rc5 HEAD `42235f12`。
- `verify-budget --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json` exit 0：rows **1492/1500**、platform **3891/4000**、domain **18928/30000**、shared **2659/2712**、client **8192/10000**、total 44288/50000、maxFile **598/600（vault/vault.ts）**、`fn.ge80 29`、`fn.max rows/review apply 160/200`、`createReviewPorts 98/100`、ReviewPage 85、SettingsPage 80、`routes.ts` 590、`review/service.ts` 573。与 v20:55 一致。
- 文件非空行（与 budget 桶吻合）：`rows/review.ts` 227（234 总行，apply 75–234=160）、`rows/runtime.ts` 147（150 行）、`rows/row-kit.ts` 183（201 行）、`rows/curator.ts` 74（76 行，apply 32–76=45 行）、`platform/commands.ts` 564、`platform/routes.ts` 590、`domain/curator/service.ts` 360–425/`report` 268–282。
- 层矩阵：`verify-structure.mjs:71-84`；domain 允许边无 jobs、无 platform/rows；platform 允许边无 domain。`src/domain/**` 当前 0 个 `jobs/` import；`jobs/active-children.ts:15` 即 `isJobChildSession`。
- rc5 事件形状：`user/message: UserMessage`（`core/session/src/types.ts:310`，无 turn）；`turn/start`/`turn/end`/`tool/call`/`tool/result` 才带 turn（`:289,298,361,375`）；`tool/call` data 为 `{turn,step,callId,name,arguments}`（`:361`）。现网证据映射见 `rows/review.ts:185-220`（notice claim 用 `acc.turn`；tool-call 含 `id: data.id ?? data.callId`、`arguments: data.arguments ?? data.input ?? data.args`；tool-result 整条 `data`；assistant 为 `data.message`）。
- `sessionProjections.getProjections` 同步、返回 `{values}`（rc5 `packages/session/session-projection/src/index.ts:552,561-579`）；`Session.requestHeader()` 在 `packages/core/session/src/session.ts:189`。
- `TurnAccumulatorStore` TTL/cap 及 `Date.now()` 实现（`domain/review/turn-accumulator-store.ts:7,15,26`），生产仅 `rows/review.ts:127` 引用，另有测试 `tests/review/aux-queue-concurrency.test.ts:41-53`。
- 写门相关工具面：`FAMILY_MODEL_TOOL_NAMES=['memory','skill_manage','skill_search','skill']`（`platform/tool-events.ts:26`）；注册点 `rows/memory.ts:196/286`、`rows/skill-authoring.ts:206/311`、`rows/skill-search.ts:100/137`。`memory` 无只读 action；`skill_manage` 只读三动作与写门分类一致（R53 已核 `SKILL_ACTIONS` 14；本轮未重读 14 项清单，按设计声明接受）。
- `rows/curator.ts:66-71` 自动 tick 的 `readCuratorSettings` 确在 `try/catch` 外、`service.run()` 在 `catch` 内；v20 修法正确。
- `curator run` 白话自动输出链路：`runCuratorResult`→`formatResult`（`commands.ts:142-152`）优先返回 `value.message`；`curator report`（`:310`）当前只 `formatResult(envelope)`，envelope 顶层无 `message`（`domain/curator/report.ts:80-101`），需按 L8 加分支。

**需验证（未亲核/待 G0）**
- rows 实际落码（`rows/review`、`runtime`、`row-kit`、`curator-wiring`、`curator`）与 G0-10 AST；本报告区间为按分项与现状源码的算术，不是实现实测。
- `readLastUsed`/`readRequestHeader` 在 live rows 的 `ctx.get('sessionProjections')` 可达性、`getProjections` 的 `modelSelection.lastUsed` 实际 wire 形状、`exec.agent?.session` 在 PTC/无 agent 调用的稳定性（G0-1/G0-3）。
- `isForeground` 的 `session.header.origin` 在 side/rewind/subagent/job child 的真实值（G0-8/14）；`ctx.on('tools/pre-execute', handler, {prepend:true})` 的返回值、多 prepend 顺序、dispose、root/PTC 覆盖、attach-failed 的 Loader 可观察性（G0-3/G0-9）。
- `UNKNOWN` 实际定义/重导出位置与身份（G0-4）；ALS 到平台 pre-execute 的传播、并发/嵌套、旧 aux 运行中开模式（G0-4）。
- G0-1..15 全部未真机（含 readError/degraded/feedback/report 降级注入、viewStatus、curator 五路径、自动 tick 真实 timer、condense 真 skip 不写回、notice/pending debt/aborted/重启、TOCTOU 重读、sweep 清理）。
- 真实模型发布硬门、桌面、8 语母语、390/800/暗色/读屏、registry fresh profile 均未验（Slice 3 范围）。

## 替代方案 / 推荐

1. **rows 预算（M1）**：不要再用“>1490 移入 domain”这种在 R01 下走不通的兜底。先做**无条件** `runDeep → domain/review/deep-run.ts`；把 `readLastUsed`/`readRequestHeader` 放进 `rows/model-route-readers.ts` 或显式计入 `row-kit +20–28`；`rows/review` 的真实区间按 150–165 或先压到 140–150 后再定；重新给 rows 总量上界，保证 **≤1500 由构造保证**，目标 ≤1490 要么用无条件迁移达成，要么直接把目标写成 ≤1495 并让 G0-10 一致。若最终 AST >1500，唯一合规动作是停下 DCR（不把 rows 代码塞进 domain/platform）。另一条更彻底的替代：把 `rows/review.ts` 的 listener 适配整体变成 `rows/review-wiring.ts`（仍在 rows 桶，不省总量）不算解法——只有把纯逻辑真正落到 domain、平台 only 的注入落到 platform（两边都不 import 对方）才省；`injectNotice` 已落 domain、`isForeground` 需按 M2 带谓词落 domain，剩下主要是装配行，不能再凭空省 10–15。
2. **前台判定（M2）**：domain 只留 `isForeground(session, isJobChild)` 纯函数，jobs 的 `isJobChildSession` 由 rows import 并绑定；这样 G02 R01 不会红，`rows` 只多 1 个 import + 1–3 行闭包。G0-8/G0-14 用真实平台 `session.header.origin` 与 job 注册表验证，而不是只测谓词。
3. **未审计路径（M3）**：选“不 observe”并把 matrix/I2 改成同一句话；用一个 `TurnPipeline` 状态断言替代“discard 清理”叙事，避免为了 `discard` 让未审计会话进入观察面。
4. **reset（M4）**：用一条 `resetDisabled` 谓词 + 按 `{count,invalidCount,modeOn,panelOpen,selectionChanged}` 的完整真值表替代散落条件；把空名单从“无草稿”里解耦。建议把 G0-7 做成表驱动（行=状态，列=可用/确认句/成功句/失败句/面板与草稿结果），一次覆盖正常/坏名单/modeOn null/空名单×面板开/关/readError/degraded/loading/error。
5. **UNKNOWN/TTL（L1/L4）**：`shared/model-whitelist.ts` 定义 `UNKNOWN=Symbol.for('evolution.model-whitelist.unknown')`（或冻结对象）与 `ReviewModel`，context 只 re-export；TTL/cap 只留 pipeline 一份（`sweep(now)` 注入时钟），删旧 store 或让其成为 pipeline 的内部实现。这样长期不会出现“两个哨兵/两个 TTL”。

## 仍成立（v20 已核且成立）

- R53 **M1 主干已闭合**：六类 `TurnFeedEvent` 可 TS 构造（turn 仅 turn-start/end；assistant 只带 raw，domain 单源解析 `message.source`；tool-call 带 `id`、tool-result `data=整条 event data`；user/assistant raw 语义与现网证据一致，G0-13 deep-equal 可验）；`observe/peek/sweep/discard/clear/dispose` 提供；无态 turn-end 合成 `started:false` 与现网 `emptyTurn(0)` 后 `data.turn` 优先等价；未审计不 claim（除 M3 的 matrix 残留）；证据路径 `parentText`（`platform/review-aux.ts:26-43`）不改。仅剩 L2/L3/L5/L7。
- R53 **M3 顺序主干已闭合**：I2 a–f、§3.2 交付段、`evaluateDelivery` 步骤、矩阵 193–205、G0-13 现在同一序列：audited → 非 completed 原 turnEnd → off legacy → 前台判定 → readError skip → settings → disabled/inject/state/route；非 completed 不读白名单、非前台 completed 静默、readError 仅 completed 前台；`evaluateDelivery` 的 audited/readError 分支明确标注为单测保留。仅剩 L6 的 G0 三格与 L5 重复文案。
- **reset 面板关闭/修复态主修成立**：`panelOpen`/`selectionChanged`/`dirty` 三态写死，面板关闭正常/坏名单/modeOn null 可 reset、修复态可 reset、改勾选禁、busy 禁、G0-7 六条对应；R54 M1 的“面板关闭时 reset 被误禁”已消除（仅剩 M4 空名单×面板开）。
- **reader 事实与 active 边界成立**：`createWhitelistReader(ctx,port)` 直接包已构造 `ConfigPort`（`rows/runtime.ts:50`、`row-kit.ts:114-132`；`get` 缺行/缺键返回 undefined、仅 `entries()` 抛）；`isReviewActive` 惰性 `safeGet(ctx)('evolutionReview')!==undefined`；active 但 review 配置缺失→off、readError 只来自 ports/entries 故障注入；G0-9 三探针×auto/写门/curator、I5 五场景与 `modeOn` 三态自洽。
- **写门挂载**：`rows/runtime.ts` 在 `provide('evolution')` 前 attach；`RowContext.on?` 可选；`ctx.effect(() => ctx.on('tools/pre-execute', handler, {prepend:true}))` 与 rc5 先例一致；失败抛 Error 使 runtime apply fail、不提供 `evolution`、memory/skill 行不挂载（不出现无门运行）；`exec.name`/`exec.arguments`、`exec.agent?.session`、deny info `{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}` 与现网 `PreToolDecision`/`toolErrorResult` 对齐；受管工具仅 memory/skill_manage，`skill_manage inspect|list|review` 只读，feedback/pin/unpin 归写；只读/搜索/usage/read-evidence 不受损；无其它插件写工具（工具面已枚举）。
- **curator/condense 方向成立**：`readGovernanceRoute` 唯一化、`complete(input,route)` 必填 route、`completeLegacy` 仅 off、`merge-aux` 显式 route 放既有 try、gate 判别联合/真值表/10 条文案、`#nominate` skip、`run().message` 覆盖、`report(reportRunId?)`、`curator.view` 四态与 reportDegraded、自动 tick try/catch 修复（`rows/curator.ts:66-71`）、`CondenseService` 与 curator 生命周期分离、`/evolution condense` 只经 `evolutionCondense`（commands 不建端口）、merge 不管，均与源码对得上；`curator run` 白话由 `formatResult` 自动走 `message`（`commands.ts:145`）。仅 L8 的类型/行数口径需补。
- **局部降级与 wire 形状**：`ReviewViewPayload` 判别式、`feedbackDegraded` 仅外层、`safeReviewView` 包整个 `view()`（含 settings/analyze/states/home.read/parseJson）、`feedbackViewOf` 移 `view-degrade`、overview degraded→null、`normalizeReview(view, feedback)` 拆参、`Review.tsx` 0→0b 短路，方向合理；readError/degraded 同真走 0 已写进 G0-12。
- **其它预算**：platform 即使按 L9 修正净增约 +62–97 → 3953–3988 ≤4000（余 12–14，仍可接受但需保留兜底）；shared +20–32 后 2679–2691 ≤2712；domain 新增合计 ~+680–700（18928→~19610）远低于 30000；client 新增粗估 ~900–1300（含 110–140 key 的单行 8 语 catalog）低于余量 1808（未逐文件实计，列入需验证）；`fn.ge80` 现有 3 个将增长函数（SettingsPage 80→≤100、ReviewPage 85→≤100、createReviewPorts 98→≤100）仍在原槽，不新增 ≥80 函数即保持 29/30；`rows/review.apply` 拆后 <200、`rows/curator.apply` <80、`routes.ts` 净减/持平、`domain/review/service.ts` 573+4–6≤600——方向成立（rows 总量见 M1）。
- **C2/V1 账**：`verify-parity.mjs:15,65,152-153,540,626-640,659-661` 的 360/99/44 与 v20:56/226 的 DCR 清单一致（尚未逐项实现，属 DCR 范围）；未见新的 G06 阻塞。

## 未验证

- 未运行任何宿主/浏览器/安装/测试；G0-1..15 全部待实测（含本轮 4 个中项的 G0 断言）。
- 未逐条核对 v20 中所有引用的精确行号；已亲核的列在“实锤”，其余（`agent.ts:548-575`、`message.ts:192-195`、`routes.ts:233`、`tool-events.ts:363-366`、`service.ts:51-86,587-590`、`executor.ts` 等）沿用声明并标为需验证/未逐行复核。
- 真实模型发布硬门、桌面、8 语母语、390/800/暗色/读屏、registry 新装 fresh profile 均未验。

## 必须修清单（回改 v21 后重送全新评审）

1. **M1**：按分项重算 rows 总量（当前至少 1460–1506；`readLastUsed`/`readRequestHeader` 归属与行数补齐、`runDeep` 无条件迁出或改区间）；删除不可行的“gate 构造移入 domain”兜底，改为 >1500 停下 DCR；统一 §4/G0-10 的 rows 阈值（1470 或 1490 二选一）；G0-10 真 AST 回写。
2. **M2**：`isForeground` 的层归属与签名写死（domain 纯函数带 `isJobChild` 谓词 + rows 绑定，或整体放 rows 并改文件表/行数）；补 rows 侧 import/绑定行数到 M1；G0-8/14 + G02 R01 断言。
3. **M3**：统一“未审计不 observe”（矩阵 217、I2 a)、§3.2 首行、G0-13 同一表述）；删/限定 `discard` 语义；G0-13 加未审计无状态断言。
4. **M4**：写死 `resetDisabled` 谓词，覆盖空名单×面板开×{on,off,null} 的动作/确认/成功句；把“始终可用/仅 busy 或 selectionChanged 禁”与 readError/degraded/loading/viewStatus=error 冻结对齐；G0-7 扩表。
5. **低项（建议同轮）**：L1 `UNKNOWN`/`ReviewModel` 单一定义在 shared + 身份断言；L2 去掉 `claimed.turn`；L3 删 `take`/统一 `dispose`+timer 清理；L4 TTL/cap 单一实现+可注入时钟；L5 合并 84/85 重复、删空操作清理；L6 G0-13 补 readError 三格；L7 写死 assistant route 有效性 + tool-call 回退；L8 `CondenseLike` 结构类型、`curator report` 行数入账；L9 platform 净增范围修正；L10 陈旧标题/版本句。
