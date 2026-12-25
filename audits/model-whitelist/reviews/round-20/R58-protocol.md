# R58 · 协议/可落地性独立评审（第二十轮）

- 评审者：wl20-r58-protocol（全新上下文，只读；未实现、未跑宿主/浏览器/安装）
- 输入：v21 冻结稿 `MODEL-WHITELIST-DESIGN.v21.md`（实测 SHA-256 `d0dea264f85e3e422c80046ddd04461e9229b35f8440b19533e46db19e2b57d8`，与任务书一致）；`COPY-DECK.md`（实测 `abcb4fde9bee334c374b745626cb2e507cb64309685ac5a6e7e424aeb51bb50d`，一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263`（`git rev-parse` 实测）。
- 透镜：协议/可落地性（事件映射、轮次状态机、写门/notice/aux 时序、reset 协议、预算可落地性）。
- 说明：以下每条结论均来自本轮亲读源码；未引用 R55/R56/R57 任何结论（未打开其文件）。

## Verdict

**changes-required** — 2 个中等（阻塞）协议问题，0 个高。二者都是「v21 文本与现网源码/自身 G0 断言不一致」的实锤，且最小修正均为一行级，不需要改架构；但按裁决规则不能以“低/可后置”放行：一项静默改变现网自动复核触发口径并与 G0-13“深等”硬断言直接矛盾，一项在 inject 未插入路径上丢掉了现网 `ackDelivery(false)` 回滚（可能静默丢 completion 复核）。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1. `skill` 工具调用不再计入 skillSignal：与现网累加器不等、G0-13“深等”必败、自动复核节奏静默改变

- v21 位置：§3.2 第 78 行「signals/累加规则：tool-call `name==='memory'`→`signals.memory=true`，`name==='skill_manage'`→`signals.skill=true`，**其余工具只 toolCalls+证据**」；第 231 行 G0-13「**整份 TurnState（messages+signals）与现网累加器深等（fixture 含 memory/skill_manage）**」。
- 现网源码（实锤）：
  - `packages/evolution/src/rows/review.ts:207-210`：`acc.toolCalls += 1; acc.messages.push({role:'tool-call', ...})`，`if (toolName === 'memory') acc.memorySignal = true`，`if (toolName === 'skill_manage' || toolName === 'skill') acc.skillSignal = true`。
  - `packages/evolution/src/platform/tool-events.ts:23,26,407-421`：`SKILL_TOOL_NAME = 'skill'`（Platform skill loader tool），`FAMILY_MODEL_TOOL_NAMES = ['memory','skill_manage','skill_search','skill']`；`skill` 是真实会出现在 `tool/call` 里的工具名，不是死代码。
  - `packages/evolution/src/domain/review/model.ts:248-249`：`turnsSinceSkill += signal.skillSignal ? 1 : Math.max(1, signal.toolCalls)`；`skillSignal` 直接决定 `skillDue` 的计数节奏。`skill` 工具调用在现网是“技能活动”，v21 映射后变成纯 toolCalls 累加（`turnsSinceSkill += toolCalls`），触发时机不同（不是等价改写）。
  - 现网测试实际依赖 `skill` 作为 skill 信号：`packages/evolution/tests/ops/rows.test.ts:351,361,388-390`（`emit({type:'tool/call', data:{name:'skill'}})` 驱动 auto/review/completion/inject 路径）。
- 影响：`turn-pipeline` 的 listener 对所有 audited 会话先映射再交付，off 模式也走同一映射（v21 §3.2「off→legacy」只是不读白名单，仍由新 pipeline 产生 `signals`），所以这不是“白名单模式内的小差异”，而是**默认关闭（off）下也改变自动复核触发节奏**，且与 I2“自动复核沿用现有范围”以及 G0-13 的“与现网累加器深等”硬断言直接冲突：任何含 `skill` 的深等 fixture 必失败（实现若为过测试改 fixture，则是把回归藏进测试）。
- 最小修正（二选一，推荐 A）：
  - A（推荐）：§3.2 第 78 行改为 `name==='skill_manage' || name==='skill'`→`signals.skill=true`（`skill` 是平台技能加载工具，仍只读、不进写门，不影响 I3/I6）；G0-13 深等 fixture 同时含 `memory`、`skill_manage`、`skill` 三类调用，并断言 `signals.skill===true` 对后两者。
  - B（不推荐）：若确要收窄 signal 定义，必须删掉/改写 G0-13“与现网累加器深等”，并在 I2/§3.2/行为矩阵明确写“`skill` 工具调用不再计入技能信号、自动复核 cadence 较现网改变”，同时改现网测试基线与 docs——这是产品行为变更，超出“可选白名单模式”的用户诉求。
- 严重度判定：中。非崩溃、非安全旁路，但属于静默行为回归 + 与自身验收硬断言矛盾，满足“未验证硬声明/不静默失败”的阻塞口径。

### M2. inject 未插入（agent 缺失/`inject` 抛错/非函数）路径丢了 `ackDelivery(false)`，可能静默吞掉 completion 复核

- v21 位置：§3.2 第 89 行「`notice-inject.ts` 20–25：`inject` 回调返回 `{inserted:boolean}`，**仅 inserted 才 ack 一次/入通知窗**，未插入不 ack、不重复，claim 只一次」；第 231 行 G0-13 只断言「inject inserted→ack 恰一次」，未覆盖未插入；行为矩阵第 206 行仅覆盖 aux 的 `ack(false)`。
- 现网源码（实锤）：
  - `packages/evolution/src/rows/review.ts:150-169`：`let delivered = false`；`agent = agents?.get?.(sessionId)`；仅 `agent !== undefined && typeof agent.inject === 'function'` 且 `agent.inject(...)` 未抛时 `delivered = true`；随后无论成功失败**总是** `review.ackDelivery(sessionId, plan, delivered)`。`delivered=false` 时回滚 completion one-shot（设计 §2 第 51 行亦自述「`ackDelivery(false)` 仅回滚 completion one-shot」）。
  - 即：现网「inject 没插进去」不是“不 ack”，而是“不记 inserted 事件 + `ackDelivery(false)` 回滚 one-shot，下一个 completed 边界可重试”。v21 文本“未插入不 ack”若按字面实现，completion one-shot 保持 `completionFired=true`，重试被静默吞掉。
- 影响：只影响 inject 路径（off/legacy、off-by-switch、非 completed 原样路径；on 模式下 evaluate step 6/step 4 已把 inject 挡成 requires-aux，不会走注入）。但 off 是默认模式，且 completion 复核是一次性触发，丢了不会再触发——正是用户“不静默失败”的硬线。当前 G0-13/矩阵都未覆盖该分支，实现者按 89 行字面写就会回归。
- 最小修正：
  - 第 89 行改为：`inject` 回调返回 `{inserted:boolean}`；`inserted===true` → 记 `noticeEvent('inserted')` 恰一次并入通知窗 + `ackDelivery(true)`；`inserted===false`（agent 缺失/inject 非函数/注入抛错）→ **不记 inserted、不入通知窗，但必须 `ackDelivery(false)` 恰一次**（与现网 `rows/review.ts:166-169` 等价，回滚 one-shot）；两者互斥、恰好一次。
  - G0-13 增断言：agent 缺失、`inject` 非函数、`inject` 抛错三例 → `ackDelivery(false)` 恰好一次、无 `inserted` 事件、completion one-shot 回滚（下一轮可重试）；`inserted` 成功例 → `ack(true)` 恰好一次且不重复 ack。
- 严重度判定：中。协议状态机不完整/与现网语义相反，会静默丢复核；不是可后置的文案或小优化。

## 低 / 建议（不阻塞）

- L1（措辞澄清，非阻塞）：§3.2 第 81 行 `deliverCompletedTurn(deps,{sessionId,session,reasonKind,turn,messages,signals})` 同时写“turn/reasonKind/signals 均由 TurnState 提供”，但 auto-delivery 内部又自行 `readWhitelist()`/`take()`；建议在函数注释中明确“入参里的 turn/signals 已由 rows 从 `take(sessionId)` 结果展开，函数内不再读 `peek()`”，避免实现者重复 `take` 导致无态合成。当前文本可推断，不列为阻塞。
- L2（G0 补一行，非阻塞）：G0-13 无态 turn-end 合成 `turn: ev.turn ?? 0` 与现网 `rows/review.ts:216-220`（`const turn = typeof data?.turn === 'number' ? data.turn : acc.turn`，无态时 `emptyTurn(0).turn=0`）等价，建议把“无态 turn-end 且 `data.turn` 缺失→0”写成显式断言，避免 `ev.turn ?? 0` 被实现成 `acc?.turn ?? 0` 的差异；当前无实锤缺陷。
- L3（文案/诊断，非阻塞）：§3.7 第 178 行 auto skip 的 reason 集合含 `no-pinned|review-disabled` 仅 aux；建议把该“仅 aux”限制也写进 `review.model-whitelist-skip` key 的 G0-13 表（现文本已说明，不算缺）。

## 实锤 / 需验证

- **实锤（本轮亲读源码核对）**
  1. M1：`rows/review.ts:207-210`、`tool-events.ts:23,26,407-421`、`domain/review/model.ts:248-249`、`tests/ops/rows.test.ts:351,361,388-390`、v21 第 78/231 行。
  2. M2：`rows/review.ts:150-169`、`domain/review/service.ts:310-324`（`ackDelivery` 回滚 one-shot）、v21 第 51/89/206/231 行。
  3. 已核对且成立：`row-kit.ts:67-69` `safeGet` 柯里化、`row-kit.ts:114-132` `liveConfigPort.get` 缺行/缺键返回 `undefined`（不抛）、`row-kit.ts:93-98` 仅 `entries()` 抛错；`rows/runtime.ts:50` `const config = liveConfigPort(configEditor)` 为生产唯一 ConfigPort；`RuntimeHost.config` 即该 ConfigPort（`row-kit.ts:28-37`）；`RowsContext` 无 `on`（`row-kit.ts:20-25`）——v21 §3.1/§3.3 对 reader/写门注入的描述与源码一致（`createWhitelistReader(ctx, port)` 直接包已构造 port 可落地）。
  4. 已核对且成立：`platform/tool-events.ts:315-345` `sessionAudited` 探针在 scoped 时要求 `agents.get(id)` + `tools.get(name, agent)`，缺失返回 false；`rows/review.ts:175` 现网早退；v21“未审计不 claim/observe/deliver、无态残留”与现网一致，可实现。
  5. 已核对且成立：`rows/review.ts:185-195` 现网 notice claim 用 `acc.turn`（无态 `emptyTurn(0)`）、claim 前于 chars/messages；v21“notice claim 仅 audited、`turn=pipeline.peek()?.turn ?? 0`、不进 observe/messages/chars”与现网等价（`peek` 返回当前态；无态 0），可实现。
  6. 已核对且成立：`rows/review.ts:198-214` 现网 assistant 证据为 `data?.message`、tool-call 证据 `{role:'tool-call',name,id:data?.id ?? data?.callId,arguments:data?.arguments ?? data?.input ?? data?.args}`、tool-result 为整条 `data`；v21 §3.2 raw 映射与现网逐字段一致（`skill` signal 除外，见 M1）。
  7. 已核对且成立：`rows/review.ts:216-220` 现网 turn-end 取 `data?.turn`，缺失回退 `acc.turn`（无态 0），`reasonKind = data.reason?.kind ?? 'completed'`；v21 无态合成 `turn: ev.turn ?? 0`、`reasonKind: data.reason?.kind ?? 'completed'` 等价。
  8. 已核对且成立：`tool-events.ts:407-421` 的六类事件（`turn/start`、`user/message`、`assistant/message`、`tool/call`、`tool/result`、`turn/end`）与 v21 `TurnFeedEvent` 六类一一对应；`user` raw=`data`、assistant raw=`data.message`、tool-result data=整条 event data，映射可落地。
  9. 已核对且成立：rc5 `packages/core/tools/src/events.ts:18` 与 `pipeline.ts:313-343`：先 `waterfall('tools/pre-execute')`，`ask` 解析、guards，deny → `{content:[{type:'text',text:'Error: <reason>'}], isError:true, error:{message:<reason>, info}}`；v21 第 49/100 行“`exec.name`/`exec.arguments`/`exec.agent`、deny 文案与 durable info、prepend 先于非 prepend 与 approval”与源码一致。
  10. 已核对且成立：rc5 `vendor/cordis/src/events.ts:319-327` `prepend` 用 `unshift`（后注册 prepend 在更前，LIFO）；`experimental/auto-review/src/index.ts:745-785` 以 `{prepend:true}` 注册且 `downstream = await next()`、非 allow 时返回 downstream（与 v21 第 49 行“auto-review 先 await next() 兼容”一致）；`interaction/user-approval/src/index.ts:295-300` 明示后注册 prepend 会排在现有 gate 之前、“never” 由服务自身请求路径决定——v21 第 28 行“不声称跨所有扩展绝对第一、后注册 prepend ask 属 G0-3 边界”与源码事实相符，边界已写入文档，可接受。
  11. 已核对且成立：`rows/curator.ts:66-71` 现网自动 tick 的 `readCuratorSettings(host.config)` 在 `try` 外（仅 `service.run().catch` 在 catch 内）；v21 §3.4 第 138 行要求一并包入 try/catch，是真实必要的修正，可落地且不影响确定性规则。
  12. 已核对且成立：`platform/curator-model.ts:14-22` 现网 `createCuratorModelPort` 在构造时内联读 `curator.curatorProvider/curatorModel` 并回退 `deepseek-official`/`deepseek-v4-pro`；`rows/curator.ts:38-44` 每次 `complete` 重建端口；v21 §3.4 将 `readGovernanceRoute(config)` 抽出、`complete(input,route)` 只用传入值、`completeLegacy` 仅 off 路径委托读取，和现网调用点（`merge-aux.ts:19-31`、`rows/merge.ts`）一致，route-unreadable 与 off legacy 的可落地性成立。
  13. `COPY-DECK.md` 与 v21 在 M1/M2 相关行无冲突（deck 未涉及 signals/ack 的内部语义）。
- **需验证（本轮未亲跑，不能当已过）**
  - 预算全部为文档声称：rows 1492/1500、platform 3891/4000、`rows 1449–1495`、platform `+51–87→3942–3978`、fn.ge80 29/30、G0-10 AST（`--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）本轮**未实跑**，仅核对文本算术（1265+140–160+44–70 = 1449–1495，成立；platform 3891+51..87=3942–3978，成立）。实现时仍以 G0-10 实跑为准。
  - reset 协议（savedValid/selectionChanged/sameRouteSet、空×panelOpen 三模式、closed/修复态、busy/refreshing/selectionChanged 冻结）与 G0-7 六条：本轮只读文本，未逐分支对源码/UI 行为验证；文本内部未发现自相矛盾（空×panelOpen：true 仅关/false 禁用/null 仅关，§3.5 与 §3.6/deck 一致），但“可实现”待 G0-7。
  - `readWhitelist` 五态（off/on/on-empty/on-invalid/readError、isReviewActive false→off、modeOn 三态）与 `evaluateDelivery` step 1–8 顺序（audited 最先、非 completed 不读白名单、completed 非前台静默、readError 仅 completed 前台 skip、off 不预读 settings）本轮只做文本一致性与现网对照，未做故障注入/单测验证。
  - `evaluateToolGate` 的 `skill_manage` `args.action` 白名单 `{inspect,list,review}` 与 rc5 工具实际 action 枚举（如 `SKILL_ACTIONS` 14）未穷举核对；v21 要求 G0-3 穷举，属实现期硬门。
  - curator/condense 10 条 skip 文案、`report(reportRunId?)` 四态、`reportDegraded`、`run().message` 覆盖、`curator report` 两行、`ResultCard` DOM、condense 服务拆分的 `SERVICE_UNAVAILABLE` 边界：文本层自洽，未对 `routes.ts`/`commands.ts`/`Curator.tsx`/`commands` 逐行核实，标需验证（本轮时间预算内未展开）。
  - `readLastUsed`/`readRequestHeader` 的注入实现路径：源码存在 `Session.requestHeader()`（rc5 `core/session/src/session.ts:189`）与 `sessionProjections.getProjections(session, keys)`（rc5 `session/session-projection/src/index.ts:557-580`，`values.modelSelection.lastUsed`），但 v21 未点名 `readLastUsed` 从 `get('sessionProjections')` 还是别处取；属可落地（有公开读口）但需 G0-1/G0-4 实测，不能算实锤缺陷。
  - `attachModelPolicyGate` 在 `rows/runtime.ts` `provide('evolution')` 之前调用、`ctx.on/effect` 缺失即 throw 会让现有 runtime 测试 harness（`tests/ops/rows.test.ts` 的 `harnessOf` 等）是否需要补 `on` 未验证；若 harness 未提供 `on`，现有 runtime 测试会大面积 attach-failed，需在 Slice 1 同步 harness。标需验证（实现成本/测试影响，非设计矛盾）。

## 替代 / 更优解

- 对 M1：M1-A（把 `skill` 保留在 `signals.skill`）是源码现状的最小、最安全映射；无需引入“signal 定义双轨”。若团队确实认为 `skill`（只读加载）不应驱动 skill 复核节奏，应独立立行为变更单（改 `domain/review/model.ts` 与现有测试），不要夹带在“默认关闭、无副作用”的白名单设计里。
- 对 M2：把通知投递收口成单个纯函数式协议更稳：`deliverNotice({injected, inserted:boolean}) -> {events:['inserted'?], ack:true|false}`，由 `notice-inject.ts` 返回 ack 决策，rows 只执行；这样“恰好一次 ack”在类型/单测层可穷举（成功/缺失/抛错/非函数 四例），比在 89 行文字里描述更不易回归。v21 现有 `inject→{inserted}` 回调方向正确，只差把 false 分支的 `ackDelivery(false)` 写死并纳入 G0-13。
- 对预算：文本算术成立但余量仅 5 行（rows 目标 ≤1495，硬 1500；platform 余 22）。若 M1/M2 修正只改设计文本/G0 断言，不占源码行；实现期若 rows 实测 >1495，按 v21 既定“停下 DCR/减面”执行，不建议为过预算把 turn-pipeline 逻辑塞回 rows/review.ts。
- 对 `readLastUsed`：建议在 §3.2/§3.3 明写“rows/runtime 通过 `get('sessionProjections')?.getProjections(agent.session, ['modelSelection'])` 读 `values.modelSelection.lastUsed`，失败/缺服务→undefined→model-unknown 拒写（on 时）”，把注入路径可落地性从“需验证”降为“按源码可写”；本轮未改文件，留给作者。

## 仍成立（本轮核对后不构成阻塞的 v21 要点）

- 未审计会话：现网 `rows/review.ts:175` 早退，v21 I2/§3.2“listener 不 claim/不 observe/不 deliver、无状态残留”与之一致；audited 判定由 `createSessionAuditedProbe` 提供，`deliverCompletedTurn` 首行 `if(!deps.audited(sessionId)) return` 双保险不矛盾。
- 未审计×off=skip 非 legacy、非 completed 不读白名单/不记 read-error（含非前台）、completed 非前台静默（即使 readError）、readError 仅 completed 前台 skip 且不读 settings/不调 turnEnd：v21 I2/§3.2/矩阵/ G0-14 四处一致；`evaluateDelivery` step 1–5 顺序与矩阵一致。
- `routeUnknown` 粘性：§3.2“任一 assistant 路由非法粘性→routeUnknown 且不加入 routes/last，永不清零”；`evaluateDelivery` step 7 `started!==true||routes空||!last||routeUnknown===true`→model-unknown；G0-2/G0-14 混合合法+非法两顺序都断言 model-unknown，逻辑上两条顺序都必得 model-unknown（不依赖 `last`），一致；无态合成不置 routeUnknown（无态走 step 7 started=false），不矛盾。
- off/on 共用 `TurnState` 与 `readWhitelist` 快照：off 仍由新 pipeline 映射证据，只旁路白名单判定；M1 修正后即与现网深等。
- `routeKey=JSON.stringify([trim(provider),trim(model)])` 大小写敏感、保序去重：作为纯解析规则自洽；`evaluate` 用同一 `routeKey` 比对 routes/models，未发现大小写/空白分歧（服务端无归一化，纯字符串匹配，设计已注明）。
- `createWhitelistReader(ctx, port)` 直接包已构造 `ConfigPort`（不重复 `liveConfigPort`/entries）对应源码 `rows/runtime.ts:50`、`host.config`（`RuntimeHost` 即 ConfigPort）；若再包一层 entries 会恒 off 的坑已被 v21 显式避开。
- `isReviewActive()===false → off`（即使 entries 保留旧 review 配置）与 G0-9 三探针：与 `safeGet(ctx)('evolutionReview')` 语义一致；写门/curator 门同传 reader 的 I5⑤ 自洽。
- curator gate 真值表（off→legacy 不读 route；on-empty→empty-list；on-invalid+readError→read-error；on-invalid→config-invalid；on→读 route 抛错→route-unreadable；不在名单→not-allowed；命中→allow(route)）与“全键故障沿用既有失败语义、选择性白名单键错走 gate read-error、选择性 route 错 on→route-unreadable/off→legacy”在文本上覆盖完备，未发现遗漏分支；10 条 op×reason 文案完整、read-error 句不含“加入白名单”，一致。
- `ackDelivery(false)`（aux）cadence 保留、completion 回滚；off 旧 aux 关闭后仍用 pinned；on 强轮入队后切弱仍 pinned：v21 与现网 `service.ts:310-324`、`service.ts:467-473,516` 描述吻合（本轮只核到 service 行号与语义注释，未逐行读 aux 实现，标需验证）。
- 预算：rows 算术 1265+140–160+44–70=1449–1495；platform 3891+51..87=3942–3978；行号/函数槽（SettingsPage 80→≤100、ReviewPage 85→≤100、createReviewPorts 98→≤100、fn.ge80 29/30 不新增、runDeep 14 始终迁 deep-run）文本自洽；AST 需 G0-10 实跑。

## 未验证（明确声明）

- 未实现、未编译、未运行任何测试/宿主/浏览器/安装；未执行 G0-1..G0-15 任何一项；未做真机、真实模型、8 语、390/800、暗色/读屏验证（v21 §1.4/§6 已声明未验，不算隐瞒）。
- 未读 R55/R56/R57 内容，故不对“第十九轮问题是否已修”背书；仅对本报告列出的源码事实与 v21 文本负责。
- 未逐行核对 UI（Section/ReviewPage/ModelWhitelistPanel/reset 交互）、routes/commands/Curator.tsx、config-schema/verify-parity 计数、`shared/contract.ts` 判别式 TS 窄化；这些属其他透镜/实现期 G0 范围，本轮不声称通过。
- 未验证 `rows/runtime.ts` 现有测试 harness 是否提供 `on`/`effect`；若缺失，需在 Slice 1 同步补 harness，否则 attach-failed throw 会令现有 runtime/rows 测试失败（实现成本项）。

## 必须修清单（阻塞项，修完可复审/放行）

1. **M1**：v21 §3.2 第 78 行把 `skill` 重新计入 `signals.skill`（`name==='skill_manage' || name==='skill'`），或按 B 方案显式改行为变更并删改 G0-13 深等断言与现网测试基线；推荐前者。同步 G0-13 深等 fixture 加 `skill` 调用。
2. **M2**：v21 §3.2 第 89 行明确 `inserted===false` 时必须 `ackDelivery(false)` 恰一次（agent 缺失/非函数/抛错），不记 inserted/不入通知窗；G0-13 增加“未插入→ack(false) 恰一次 + one-shot 回滚 + 下轮可重试”断言；`inject` 回调 `{inserted}` 仅在实际注入成功后为 true。
3. （可选、不阻塞但强烈建议随修）§3.2/§3.3 明写 `readLastUsed` 的公开读口（`sessionProjections.getProjections(agent.session, ['modelSelection'])`）与失败降级；G0-13 增无态 turn-end `data.turn` 缺失→0 的显式断言。

---

结论：v21 的协议主体（未审计早退、audited-delivery 顺序、routeUnknown 粘性、reader/写门注入、curator gate 真值表、reset/空×panelOpen 文本）本轮核对未见架构级问题，方向与现网结构匹配；但 M1/M2 两处是实锤的协议/回归缺陷，且都在默认 off 或既有失败路径上，不满足“通过（pass/pass-with-nits）”标准。**Verdict：changes-required**。修完上述 1、2 后建议升 v22 并重拉全新评审。
