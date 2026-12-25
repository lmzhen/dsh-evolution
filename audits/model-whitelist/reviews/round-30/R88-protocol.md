# R88 · 协议 / 可落地性独立评审（v31，第三十轮）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v31.md`（实测 sha256 `4585480aa9e472c6bd6671aa1e5879bbf519295d3a3e0a709c2206a2ef120d66`，273 行/长行）、配套 `COPY-DECK.md`（实测 sha256 `8fe1183124a5636e96f3b255ea4a8838e8fcbf62f928b648173f63223ea1b2dd`，219 行）。
- 基线核对：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。与 v31 自述一致。
- 范围：只读；未改其它文件、未实现、未跑宿主/浏览器/安装。以下结论均来自本轮亲读的设计文本与源码；对上一轮报告只用来确认“v31 声称修了什么”，不采信其结论。
- 行号约定：`v31:N` 指 `MODEL-WHITELIST-DESIGN.v31.md` 的整文件行号；源码路径相对各自仓库根。

## 0. Verdict

**`pass-with-nits`（高 0 / 中 0 / 低 6：其中 3 条为文档/文案一致性的静态实锤，3 条为可选口径收紧）**

- R86 的两项中阻塞（M1 单源通知、M2 EpochHeader 归一）v31 的修法**在源码上成立、可实现、且 G0 断言足以覆盖原故障窗口**；未发现新的高/中协议或可落地性阻塞。
- 遗留低项集中在：deep-run 归属的一处正文残留（L224 与 L55/L89/L225 仍矛盾）、COPY 两处旧文案残留（`model=<provider>/<model>`、de/ru `失败 0`）、以及若干建议写死的断言/字段口径。均不改变运行语义，不阻塞通过；建议与实现同批收口，否则 G0-15 快照/逐字测试可能按错误模板落地。

## 1. R86-M1：Curator 单源通知（核对通过；1 条措辞低项）

### 1.1 v31 声称（`v31:137`、`v31:224`、`COPY-DECK:200`、`v31:231` G0-11）

删除 `Curator.tsx` 页面局部 `notice` state 与 `notice ?? commands.notice`；暂停/不再整理/恢复整理/立即整理统一写 `commands.setNotice`；渲染只读 `commands.notice`；命令 notice 三态原样透传（info 不折 ok）；`CuratorActionCtx`/setNotice 含 info；`:136` 三态样式/role；`hooks.tsx` 不改；G0-11 三例（在途重叠/已落定旧 ok/正常成功）+ 内容断言。

### 1.2 逐行源码核对（全部实锤）

| 断言 | 源码证据 | 判定 |
|---|---|---|
| 现状确有双源 | `client/workbench/pages/Curator.tsx:99` 局部 `useState<{tone:'ok'|'error';...}>`；`:124` `notice ?? (commands.notice ... ok : ok)` 把 error 之外全折成 `ok`；`:73` `CuratorActionCtx.setNotice` 仅 `'ok'|'error'` | 成立 |
| 三个局部动作在请求完成后才写局部 ok | `Curator.tsx:77-78`（onSuccess 写一次、await 后再写一次）、`:83-84`、`:89-90` | 成立 |
| 在途重叠真实可达 | `Curator.tsx:112` 立即整理 loading 键为 `curator.run:`，`:142/:172/:177` 各自 loading 键；暂停/不再整理在途时立即整理仍可点；`hooks.tsx:137-139` 队列 `queue.current.then(perform, perform)` 串行 | 成立 |
| hooks 已有三态且可不改 | `client/core/commands.ts:6` `NoticeTone='ok'|'error'|'info'`；`:7` `CommandNotice`；`:22-28` `CommandsHandle.setNotice: (CommandNotice|null)=>void`；`hooks.tsx:76-79/114/120/124` 均按 `noticeTone ?? …` 透传；`:141` 返回 `setNotice`（即 `useState` setter，可直接写 `{tone:'info',...}`） | 成立；`hooks.tsx` 无需改 |
| perform 开头清上一条 | `hooks.tsx:89` `if (alive.current) { setBusy(key); setNotice(null) }` | 成立 |
| 单源后最终态必为最新 info | 轨迹：暂停 A `perform` 在途 → 立即整理 B 入队（`queue.current` 等待 A）→ A 落定：`onSuccess`/await 续写写 `commands.notice={ok}`（旧局部写者也写同一 state）→ B `perform` 开始 `setNotice(null)` → B skip 结局 `showNotice('info', text)`（`hooks.tsx:124`，`noticeTone:'info'` 原样）→ 最终 `{tone:'info'}`。即使 A 的 await 续写晚于 qA 链、也早于 B 的 `perform` 起步，B 的清空在其后 | 成立；旧 ok 不可能覆盖最终 info |
| `core/commands.ts` outcome 次序 | 现 `client/models/commands.ts:36-43` 仅 `skipped → failed>0 → ok`；v31 在 `failed>0` 后插入 `r.llm?.status==='skipped'` 返回 `{status:'ok',noticeTone:'info',noticeKey:'已跳过模型步骤（白名单）',invalidate:'all-data'}`，`hooks.tsx:124` 用 `verdict.noticeTone ?? 'ok'` 得 info；`:125` 调 `onSuccess`（`patchUi` ResultCard）；`:127-131` 用 `verdict.invalidate` | 成立，顺序与现码兼容 |
| `:136` 三态可判 | 现 `Curator.tsx:136` `cx('evo-notice', error?'danger':'ok')`、`role=error?'alert':'status'`；改为 error→`danger`+alert、info→`info`+status、ok→`ok`+status。`styles/index.ts:3-4` 同时注入 `pages.css.ts` 与 `extra.css.ts`，两处均有 `.evo-notice` 基类（`pages.css.ts:69-72`、`extra.css.ts:137-140`），基类本身即中性（`var(--evo-surface)`/`var(--evo-line)`），补 `.evo-notice.info` 为中性规则即可 | 成立 |
| G0-11 八类计数 | `v31:231` 所列：toast 文案 / 非绿 `.evo-notice.info` / `role=status` / ResultCard 含本地化 skip 句 / 上次结果刷新 / 无“本次整理已完成。” / failed>0 优先 / paused 不误判 = 8 类；另三例（已落定、在途重叠、正常成功仍 ok） | 计数成立；三例齐 |

### 1.3 低项（可选，不阻塞）

- **L6（措辞）**：`v31:137`“所有页面动作（暂停自动整理/不再整理/恢复整理/立即整理）统一写 `commands.setNotice`”——实际“立即整理”的通知由 `hooks.run` 自己写（`perform` 开头 `setNotice(null)` + 结局 `showNotice`）；页面只需删局部 state、渲染读 `commands.notice`，保留 onClick 的 `onSuccess: patchUi`。若照字面在立即整理 onClick 再写 `commands.setNotice(null)` 也无害（B 的 perform 仍会再清一次），但建议写成“三个局部动作经 `commands.setNotice` 写；立即整理沿用 `commands.run` 内置通知；渲染只读 `commands.notice`”，避免实现者误以为要在页面层重造一套 outcome。`CuratorActionCtx.setNotice` 可直接取 `CommandsHandle['setNotice']`（类型已含 info）。

## 2. R86-M2：`EpochHeader.config` 归一（核对通过；1 条断言措辞低项）

### 2.1 rc5 源码实锤

- `packages/core/session/src/session.ts:189`：`requestHeader(): EpochHeader | undefined`。
- `packages/core/session/src/types.ts:241-252`：`interface EpochHeader { config: LlmCallConfig; adapterDefaults?; tools?; system?: never }`。
- `packages/llm/llm/src/call-config.ts:30-33`：`interface LlmCallConfig extends LlmCallControls { provider: string; model: string }` → 正确读法是 `header?.config?.provider` / `header?.config?.model`，**顶层没有 provider/model**。
- `packages/core/agent/src/model-selection.ts:73-91`：`wire.view = state => ({ lastUsed, next })`，`lastUsed` 为 `ModelSelection {provider, model, reasoningEffort?} | null` → `values.modelSelection.lastUsed` 路径正确，且可能为 `null`；`sessionProjection/index.ts:561-579` `getProjections(subject, keys)` 返回 `{values, meta, ...}`，键未注册时 `values.modelSelection` 可缺（需 `?.`）。
- `sessionProjections` 是真实 Cordis 服务名（`ctx.get('sessionProjections')` 的多处平台用法，如 `packages/api/workspace-files/src/index.ts:91`），`getProjections(session,['modelSelection'])` 签名与设计一致。
- 工具侧：`packages/core/tools/src/contracts.ts:249-280,311-330` `ToolExecution.agent?: Agent`，`Agent` 有 `readonly session: Session`（`core/agent/src/runtime-types.ts:191-195`）；`exec.agent?.session` 可读。

### 2.2 v31 口径核对

- `v31:100`：`readRequestHeader` 取 `header?.config?.provider/model` 转非空字符串(trim) 成 `{provider,model}`，缺/空/非字符串→`undefined`，明确“不把 EpochHeader 原样当路由”；`readLastUsed` 同样归一路由；投影缺失/null 且 requestHeader 有值→用 requestHeader；异常→null。
- `v31:101`：domain 只吃已归一结果，优先级 `pinned===UNKNOWN→undefined`；`pinned route→用`；否则 `lastUsed→requestHeader→undefined`；`on-empty→empty-list` 先于 route undefined→model-unknown；命中则 allow。顺序与“lastUsed 缺失/null 时 header 兜底”一致，且 UNKNOWN 不被 header 顶替（符合 I3）。
- `v31:231` G0-1“lastUsed 投影缺失/null 且 requestHeader 有值→用归一后的 header.config 路由”；G0-3“EpochHeader.config 归一（非 ModelRoute 原样）”。
- 结论：原 R86-M2 的类型错配已从读路径、类型、判定、探针四处写死；实现者按文照做不会再把 `EpochHeader` 当 `ModelRoute`。**成立**。

### 2.3 低项（可选）

- **L4（断言粒度）**：G0-1 只写“用归一后的 header.config 路由”，未逐字写 allow/deny 两侧与“两者皆无→model-unknown”；G0-3 括号“非 ModelRoute 原样”是反例约束。契约本身（`v31:101`）已写死，G0-3 有 deny/info、G0-14 有写门矩阵，覆盖上不算缺口；但建议 G0-1 直接写死四例：① lastUsed 缺失/null + header 有值 + 名单内强模型 → allow；② 同前置 + 名单外 → deny `not-allowed` 且诊断 `model=header 路由`；③ lastUsed 与 header 皆无 → deny `model-unknown`；④ aux pinned/UNKNOWN 优先于两者。另在 G0-14 写门矩阵点名一行“requestHeader 兜底（投影缺失）”。

## 3. 低项逐条核对（`v31:116/137/224/225/231/239-240/273`、COPY）

| 项 | 核对 | 结论 |
|---|---|---|
| `run()` llm 含 `op/reason/route` | 现 `domain/curator/service.ts:376-390,426` 的 `llm` 仅有 `enabled/status/code/warnings`，`report.ts:100` 同；`v31:116` 已写 `run()` 据 `#nominate` 的 `{ran:false,skip:{code,message}}` 构造 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message,...}` 并改写 `run().message`；`v31:137/224` 要求 `run().llm` 与 `report.llm` 同构含 `op/reason/route`，`report.llm` 原样保留；G0-11 断言专用句（not-allowed 带 `{route}`、read-error 对应句）。`routes.ts:499` 的 `serviceResult` 返回 `result as MutationAck`（`result` 原对象，额外字段运行时保留）；`run()` 返回 `report`（`service.ts:425`），CLI `curator run` skip 两行可同时取 `message` 与 `report`；`curator report` 取 `CuratorReportEnvelope.report`（`report.ts:106-110`、`service.ts:268-282`）——两行数据来源均可达 | **已修**；L1 成立 |
| deep-run 归属 | `v31:55`：`rows/review 107–135`（分项 47+18–22+8–12+9–14+10–15+15–25=107–135，**不含** deep-run 包装；runDeep 14 迁 `domain/review/deep-run.ts`）；`v31:89` 同；`v31:225` 把“deep-run 包装 5–8”列入“其他 35–57”。**但 `v31:224` 仍写** `review.ts **107–135**（feed adapter/setup 含现有 attachReviewInboxEvents/deliver/TTL/view/deep-run 包装）`，与前三处矛盾 | **未清净 → 低 L1**（静态实锤，文档自相矛盾；总账 1407–1457 不受影响） |
| normalize 普通对象 llm | `v31:137/224`：`normalizeCuratorRun`/`normalizeCurator` 保留嵌套普通对象 `llm`，非对象坏值不保留/不抛；`CuratorRunResult` 增 `llm`。现 `client/models/curator.ts:30` 已有 `rec`（非 null 对象）口径可复用；现 `normalizeCurator` 不透传 `llm`（`:54-68`），需加 | **已写死，可落地**；建议 L5 明确“普通对象 = `typeof==='object' && !==null && !Array.isArray`，与 `rec` 同口径”，内层字段由 `Curator.tsx` 的 `op/reason` 缺失/非法→通用句、`route` 缺失→`unknown` 兜底（`v31:137`） |
| onInserted 抛/reject | `v31:224`：`injectNotice(...)→{inserted:true,message:{id,source}}|{inserted:false}`；inserted→`onInserted(sessionId,message)` 透传 `review.noticeEvent`，**fire-and-forget，错误记录/忽略，不因通知异常 ack(false)**，ack(true) 恰一次；`v31:231` G0-13 增“**onInserted 同步抛/异步 reject 两例（不 ack(false)、仅记录/忽略）**” | **已补**；G0-13 未重述“ack(true) 恰一次”，同句前文已写，可接受 |
| 文档尾 v31/第三十轮；COPY v31 | `v31:1` 标题 v31；`:6` “配套 `COPY-DECK.md` v31”；`:239` “文案以 COPY-DECK v31 为准”；`:240` “v31 待第三十轮全新独立评审”；`:273` “第三十轮见 `REVIEW-ROUND-30.md`”；COPY 首行 v31 | **已修**（R86 L6 ③ 清净） |
| COPY 模板/文案残留 | ① `COPY-DECK:174` empty-list skill_manage 仍 `model=<provider>/<model>`，而 `:172` 同组声明“模板统一 `model=<model or unknown>`；整值 `unknown`，不写 `unknown/unknown`”，`:165` 占位规则“model 未知时写 `unknown`”。`on-empty` 在判定上先于 route（`v31:101`），route 未知可达 → 按字面会渲染 `unknown/unknown` 或快照写错。② `COPY-DECK:200` 仍写“长 skip+五项（de/ru）末段 `失败 0` 完整可见”，而 `v31:231` G0-11/G0-15 已按 locale：zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0` | **未清净 → 低 L2/L3**（静态实锤，文案/快照口径；不影响拒绝行为与 reason） |

## 4. 高 / 中 / 低清单

**高：0。**

**中：0。**

**低（6，均不阻塞）：**

| ID | 位置 | 类型 | 发现 | 最小修正 |
|---|---|---|---|---|
| L1 | `v31:224` vs `:55/:89/:225` | 文档自相矛盾（实锤） | `v31:224` 仍把“deep-run 包装”列入 `rows/review.ts 107–135`；三处已把包装 5–8 归入 rows 其他 35–57、runDeep 14 迁 domain | `:224` 改 `review.ts **107–135**（feed adapter/setup 含现有 attachReviewInboxEvents/deliver/TTL/view；deep-run 包装 5–8 计入 rows 其他）`；总式不变 |
| L2 | `COPY-DECK:174`（对照 `:165/:172`、`v31:101`） | 文案模板内部不一致（实锤） | empty-list × skill_manage 的 `model=` 占位与同组声明及占位规则冲突；on-empty 且 route 未知可达 | `:174` 改 `model=<model or unknown>`；补 empty-list × 未知 model 快照断言 |
| L3 | `COPY-DECK:200`（对照 `v31:231` G0-11/G0-15） | 文案/断言不一致（实锤） | 仍写 de/ru 末段 `失败 0`；G0 已改为按 locale | `:200` 改“zh 末段 `失败 0`、de/ru 为各自 catalog 末段（`Fehlgeschlagen 0`/`Ошибок 0`）” |
| L4 | `v31:231` G0-1/G0-3/G0-14 | 断言粒度（可选） | G0-1 未逐字给出 allow/deny/diagnostic model/两者皆无→model-unknown；G0-14 矩阵未点名 requestHeader 行 | 见 §2.3 四例写死；G0-14 加一行 |
| L5 | `v31:137/224` | 字段/类型口径（可选） | `CuratorSummaryLike` 字段未写死：`CuratorReport` 是 `staleCandidates`（`domain/curator/run.ts:139` 当前 `summaryOf` 亦取 `staleCandidates`），`run()` 结果是 `stale`（`service.ts:419`）；`normalize*` 的“普通对象”未定义 | 写死 `CuratorSummaryLike = {dryRun?:boolean; staleCandidates?:readonly unknown[]; archived?:readonly unknown[]; pending?:…; consolidated?:…; failed?:…}`（结构类型、不 import domain），或明确 `curatorSummaryText` 只接 `CuratorReport`；普通对象判定写死与 `client/models/curator.ts:30 rec` 同口径 |
| L6 | `v31:137`、`COPY-DECK:200` | 措辞（可选） | “所有页面动作（含立即整理）统一写 `commands.setNotice`”与 hooks 实际（`perform` 清空 + `showNotice` 写）不符；`CuratorActionCtx.setNotice` 可类型化为 `CommandsHandle['setNotice']` | 改为“三个局部动作经 `commands.setNotice` 写（或直接 `commands.setNotice`）；立即整理沿用 `commands.run` 内置通知；渲染只读 `commands.notice`”；`ctx.setNotice` 取 `CommandsHandle['setNotice']` |

## 5. 实锤 / 需验证

**静态实锤（本轮亲读源码/文本）**：M1 的单源可行性与时序（`Curator.tsx:73,77-78,83-84,89-90,99,112,124,136`；`core/commands.ts:6,22-28`；`hooks.tsx:59-62,74-142`，尤其 `:89/:124/:137-139`）；M2 的 rc5 形状（`session.ts:189`、`types.ts:241-252`、`call-config.ts:30-33`、`model-selection.ts:73-91`、`session-projection/index.ts:561-579`、`tools/contracts.ts:249-280,311-330`）；L1（`v31:224` 文本）；L2/L3（COPY 文本）；`run()`/report 的 llm 现状（`service.ts:376-390,426`、`report.ts:100`、`run.ts:244`）与路由透传（`routes.ts:499` + `serviceResult`）；CLI 两行数据来源可达（`service.ts:425`、`report.ts:106-110`）；`normalizeCuratorRun`/`normalizeCurator` 现状不保留 `llm`（`client/models/curator.ts:36-68`）。

**需验证（实现/真机，设计已列 G0，不当作已通过）**：
- 单源后真实 DOM 的 class/颜色/role、在途重叠的实际渲染时序（静态控制流已闭合，但浏览器时序属 G0-11）。
- 真机上构造“`sessionProjections` 缺失/投影无 lastUsed 但 `requestHeader()` 有值”：rc5 类型上 `LlmCallConfig.provider/model` 恒为 string（`call-config.ts:30-33`），trim/非字符串分支只能通过坏 fixture/旧日志覆盖；实际宿主如何构造该兜底场景属 G0-1/G0-3。
- `shared/curator-summary.ts` 12–18 行容纳 5 个导出、shared 总余 53、platform 上界 3988 等预算数字仍为预测，按 `v31:225` 由 Slice 1 首提交 AST 实跑回写。
- `run()` 的 skip 分支是否在所有确定性路径（failed>0、dry-run、first-run-deferred 等）保持 `llm/report/message` 口径，属 G0-11 实跑。

## 6. 替代 / 更优解（均非必须）

- M1：单源（方案 A）已是当前代码下最小且彻底的解，优于任何“入口清一次 + 双源约定顺序”的 B 方案；可进一步把 `CuratorActionCtx.setNotice` 整个删掉，动作函数直接闭包 `commands.setNotice`，类型自动继承 `CommandsHandle['setNotice']`，少一个可漂移的签名。
- M1 CSS：`.evo-notice` 在 `styles/pages.css.ts:69-72` 与 `styles/extra.css.ts:137-140` 各有一份（`styles/index.ts:3-4` 两文件都注入）；`.evo-notice.info` 只需加一份即可生效，但建议两处同步（或只留一份定义），避免后续改色漂移；G0 断言 class+role 可判。
- L5：把“llm 仅保留普通对象”抽成 shared 的 `isRecord`/`plainLlm` 小函数，同时供 `normalizeCuratorRun`/`normalizeCurator` 使用，避免两处各写一遍 `typeof` 判定（仍在 12–18 行预算内）。
- L4：若不想扩 G0 文本，可把 M2 的“归一后 allow/deny”并入 G0-14 写门矩阵一行（该矩阵本来就按写门用例计数），G0-1/G0-3 保留“投影缺失→header 兜底”的存在性断言即可。

## 7. 仍成立（本轮独立核过，不因修订而动摇）

- `I1–I8` 与 `v31:101` 的 gate 优先级/拒绝原因集合、`v31:115` 治理路由真值表（off 不读 route、on 抛错→route-unreadable）、`v31:117` CondenseService 独立 + `CondenseLike` 本地结构接口、`v31:137` 的 CLI 两行/工作台本地化/`plainCuratorSummary` 回落/`待批` 独立 key、`v31:224-225` 预算总账与 rows/platform 上界、C2/V1 显式 DCR、`onInserted` fire-and-forget + ack 恰一次、`v31:231` G0-11 八类 + 三例。
- 当前 `Curator.tsx:50-51` 仍是 `待确认`/`已合并` 旧词，而 `client/models/curator.ts:83` 摘要已是 `待批`/`合并`；v31 要求统一五组词表并新增 `待批` key 8 语，方向与现状一致，属可实现改动（非回归）。
- `hooks.tsx` 三态能力已存在，v31“不改 hooks”不是侥幸而是核过事实（`core/commands.ts:6` 与 `hooks.tsx:76-79,120,124,141`）。

## 8. 未验证（不在本轮范围 / 不能当已通过）

- 真实模型/桌面/390/800/暗色/读屏/8 语母语；真实宿主上的 G0-1..G0-15 全部未真机（任务禁止跑宿主/浏览器）。
- 三位评审中产品/架构透镜的结论不引用；本轮只给协议/可落地性一票。
- 预算数字、`i18n` key 实计、`routes.ts` 行数等需实现后实测，设计已自述为预测。

## 9. 必须修清单

**阻塞通过（高/中）：无。**

**建议同批收口（低，不阻塞；L1–L3 是冻结稿内的静态矛盾，最好在实现前改掉，避免快照/逐字测试按错口径落地）：**
1. **L1**：`v31:224` 删除 `review.ts 107–135` 括号内的“deep-run 包装”，与 `:55/:89/:225` 统一（包装 5–8 计入 rows 其他）。
2. **L2**：`COPY-DECK:174` 的 `model=<provider>/<model>` → `model=<model or unknown>`；补 empty-list × 未知 model 快照。
3. **L3**：`COPY-DECK:200` 的 de/ru `失败 0` → 按 locale 表述（与 G0-11/G0-15 一致）。
4. **L4**（可选）：G0-1/G0-3 写死 M2 的 allow/deny/model-unknown 四例；G0-14 点名 requestHeader 行。
5. **L5**（可选）：写死 `CuratorSummaryLike` 字段与“普通对象”判定。
6. **L6**（可选）：澄清“立即整理”通知由 `commands.run` 写；`CuratorActionCtx.setNotice` 用 `CommandsHandle['setNotice']`。

## 10. 一句话结论

v31 把 R86 的两项中阻塞真正改到了根上：M1 删除局部 notice 双源、由 `commands.setNotice`/`commands.notice` 单源承担三态（`hooks.tsx` 现有队列与 noticeTone 透传即可支撑，源码行号已逐一核过），M2 按 rc5 `EpochHeader.config` 归一并在 domain 侧以 `ModelRoute` 消费（rc5 类型与投影形状已核过）；遗留仅 3 条文档/文案静态残留与 3 条可选口径收紧，无高/中阻塞——**Verdict：`pass-with-nits`（高 0 / 中 0 / 低 6）**。
