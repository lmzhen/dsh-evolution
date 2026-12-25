# R89 · 架构 / 长期最优 / 反屎山独立评审（v31，第三十轮）

- 评审者：全新独立评审（架构 / 长期可维护 / 替代方案透镜）。只读；未实现、未跑单测/G0、未起宿主/浏览器、未安装、未截图；只写本文件。
- 评审对象（本轮亲算 sha256 一致）：
  - `audits/model-whitelist/MODEL-WHITELIST-DESIGN.v31.md`：`4585480aa9e472c6bd6671aa1e5879bbf519295d3a3e0a709c2206a2ef120d66`（273 行）。
  - `audits/model-whitelist/COPY-DECK.md`：`8fe1183124a5636e96f3b255ea4a8838e8fcbf62f928b648173f63223ea1b2dd`（219 行）。
- 源码基线（本轮亲核）：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 干净源 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 方法：本轮实跑 `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`（PASS）复测基线；逐行打开 v31 关键段与现网 `Curator.tsx` / `hooks.tsx` / `core/commands.ts` / `models/commands.ts` / `rows/review.ts` / `platform/review-inbox.ts` / `domain/review/{service,model,debt}.ts` / `platform/routes.ts` 核对；rc5 核对 `session.ts` / `types.ts` / `call-config.ts` / `model-selection.ts` / `session-projection/src/index.ts` / `agent-loop/src/inbox.ts` / `auto-review/src/index.ts`。**未读取 round-29 其它评审报告**（只知任务书转述的中项标题）；结论均来自本轮亲眼源码/文本。

## 0. Verdict

**`pass-with-nits`（高 0；中 0；低 7，均为不阻塞的低严重度/可选收口）。**

- R86 两项中项本轮独立核对**已闭合**：
  1. **通知单源**：v31 删除 `Curator.tsx` 局部 `notice` state 与 `notice ?? commands.notice` 优先级，四个动作统一写 `CommandsHandle.setNotice`，渲染只读 `commands.notice`；三态 `info` 已由现网 `NoticeTone`、`hooks.showNotice`、`showNotice` 调用路径原样支持，`hooks.tsx` 无需改。按现网队列/微任务顺序推演，在途的暂停/不再整理/恢复整理迟到 `ok` 会在“立即整理”的 `perform` 开头 `setNotice(null)` 被清掉，最终为 info；已落定旧 ok 同样被清；正常成功仍为 ok 绿。**不是“点击清一次”的时序补丁，而是单一状态所有者**，无新竞态。
  2. **header 归一**：v31:100 已写死取 `session.requestHeader()` 的 `EpochHeader.config.provider/model` → 非空 trim 的 `{provider,model}`，缺/空/非字符串→undefined，明确“不把 EpochHeader 原样当路由”；domain:101 只吃已归一 `lastUsed→requestHeader→undefined`；G0-1/G0-3 均有“投影缺失/null + header 有值”“EpochHeader.config 归一（非 ModelRoute 原样）”探测。rc5 源码证实 `requestHeader(): EpochHeader|undefined`、`EpochHeader.config: LlmCallConfig{provider,model}`，兜底路由可成立，失败方向为 fail-closed。
- 预算/结构面复核成立：rows `1265+107–135+35–57=1407–1457`（自现网 1492 净降；≤1470 目标 / ≤1500 硬门），platform `3891+48–97=3939–3988`（≤3995 目标 / ≤4000 硬门），shared 30–48≤53、domain/client 余量、fn.ge80 29/30、maxFile 598/600 与实跑基线一致；deep-run 归属迁移、`rows/runtime` 挂载点、C2/V1 显式 DCR、发布硬门、G0-1..15 / Slice 1–3 均在文本中闭合或写明硬停规则。
- 低项：1 条 header 归一**归属/命名表述**残留（v31:99 仍写 `readRequestHeader→session.requestHeader()`，v31:100 又把 `readRequestHeader` 写成归一者；行为与 G0 探测已写死，不致阻塞）；其余为 `llm` 生产字面口径、deep-run 行归属、audited 翻转清理、预算下界偏乐观、单源动作写点/`ok:false` 细节、COPY 两处旧句。

## 1. 高阻塞

无。

## 2. 中（阻塞）

无。

## 3. 低（不阻塞，建议同批收口；除注明外均为静态实锤）

| ID | 位置 | 发现（本轮亲核） | 最小修正 |
|---|---|---|---|
| L1 | `v31:99` vs `v31:100`、`v31:231` G0-1/G0-3 | **header 归一的“谁做归一”命名残留**：`v31:99` 在 rows/runtime 注入依赖里写 “`readRequestHeader`→`session.requestHeader()`”，紧接着 `v31:100` 在 platform/model-policy 写 “**`readRequestHeader` 归一**：…取 `header?.config?.provider/model` 转 `{provider,model}`”，同名的 `readRequestHeader` 既是“原始读取”又是“归一者”。两种读法：①rows 注入原始 accessor，platform 取 `.config` 归一（与 v31:100 的 `header?.config` 字面一致，行为正确）；②rows/runtime 的 `readRequestHeader` 自己归一为 `ModelRoute|null`，则 platform 再取 `.config` 恒 undefined，M2 兜底复活。G0-1 的“用归一后的 header.config 路由”与 G0-3 的“EpochHeader.config 归一（非 ModelRoute 原样）”能在实现后抓住错读，但设计文本未把 `call.requestHeader: ModelRoute\|null` 的类型与归一点写成唯一。 | 二选一写死：**推荐** rows/runtime 注入的 `readRequestHeader` 返回原始 `EpochHeader\|undefined`（仅 `session?.requestHeader?.()` 加 try/catch→undefined），由 platform/model-policy 在采集时归一为 `ModelRoute\|null` 再交 domain；或在 rows/runtime 归一、platform 直接透传。同步改 `v31:99` 的路径句与 `v31:100` 的“readRequestHeader 归一”措辞，并把“投影缺失+header 有值→allow/deny 按 header 模型、两者皆无→model-unknown”写成 G0-1 的显式断言。 |
| L2 | `v31:116` vs `v31:137`、`v31:224`、`v31:231` G0-11 | **`run()` 的 skip `llm` 生产字面仍漏 `op/reason/route`**：`v31:116` 仍写 `run()` 构造 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}`；而 `v31:137/224` 要求 `run().llm` 与 `report.llm` 同构含 `op/reason/route`，工作台 `Curator.tsx` 按 `llm.op/reason/route` 选 10 条专用句、缺失才回退通用句 `模型步骤已跳过（白名单限制）`。若照 `v31:116` 字面实现，ResultCard/“上次结果”恒为通用句/`route=unknown`，10-key 专用句只在 CLI/诊断生效；G0-11 现只写“含本地化 skip 句”与“10 组 op×reason”，未强制 ResultCard/上次结果出现带 `{route}` 的专用句，可能被通用回退满足。 | `v31:116` 的 llm 字面补 `op:'nominate', reason, ...(route===undefined?{}:{route})`（report.llm 同源）；`v31:137` 已有同构要求；G0-11 的 not-allowed 例断言 ResultCard 与“上次结果”出现带 `{route}`（如 `负责挑选的模型（p/m）不在白名单`）的专用句，read-error 断言对应专用句；op/reason 缺失/非法仅作旧 report/坏值回退用例。 |
| L3 | `v31:224` vs `v31:89`、`v31:225` | **deep-run 包装归属仍双口径**（R86 L2 未全清）：`v31:224` 仍写 `review.ts 107–135（…含…deep-run 包装）`；`v31:89` 的分项 `47+18–22+8–12+9–14+10–15+15–25=107–135` 不含包装，`v31:55/225` 又把“deep-run 包装 5–8”列入“其他 35–57”。物理在 review.ts 时实际是 112–143、其他非 review 30–49，总数仍 1407–1457。 | 统一三处：①删 `v31:224` 的“deep-run 包装”（按 :89/:225，物理文件 112–143、其他 30–49）；或 ②`v31:89/224` 改 112–143、:55/:225 去掉包装。建议①，并明确 `rows/review.ts ≤135` 只作预测不作硬门（硬门是 rows 总量）。 |
| L4 | `v31:26 I2 a)`、`v31:78`、`v31:81`、`v31:89`、`v31:231` G0-13 | **`deliver` 顶部 `audited=false→discard` 经薄 listener 仍不可达**：`v31:78` 仅 audited 才 feed，“未审计不 feed/不 claim/不 deliver”；`v31:89` listener 是 `audited→feed→turn-end 返回 TurnState→deliver`；若 turn-start 时 audited=true 已 feed、turn-end 前翻 false，listener 早退不进 deliver → 顶部 `discard` 不执行，累加器等 TTL `sweep`。G0-13 仍列“deliver audited true→false discard”，多半只能直接单测 deliver。 | 写死 listener 未审计分支：`if(!sessionAudited(id)){ pipeline.discard(id); return }`，G0-13 断言“turn 中翻 false→累加器立即清/无诊断”；或删该承诺，改为“只由 TTL sweep 清”并改断言。二者皆低风险。 |
| L5 | `v31:55/225/224`、`v31:89` | **两处增量下界偏乐观，余量紧**：①`rows/runtime +13–15` 要含 imports + 原始 `readLastUsed`/`readRequestHeader` accessors + 依赖对象 + `attachModelPolicyGate` 调用 + 失败诊断 best-effort + throw；只 attach+诊断+throw 已近 8–10 行，两个 reader 至少 4–8 行，R86 估 16–19；若 20–24，按 rows 上界 135+57 计总量 1464–1468，仍 ≤1470 目标与 1500 硬门，但余量所剩无几。②`platform/model-policy 35–45` 要含 deps 类型 + handler 采集（5 字段）+ `.config`/lastUsed 归一 + deny 诊断 + attach；若 ~50–55，加上其余上界，platform 可到 ~3993–3998，越过 3995 目标，距 4000 硬门仅 2–7。③`rows/review 107–135`：现网 234 行/227 非空 = 14 行头注释 + 15 行 imports + 3 行常量 + 14 行接口 + 25 行 helper + 160 行单 `apply`；迁走 `runDeep`(:102–115,14)、feed 累加 listener(:171–228,~58)、deliver(:131–169,~39) 后，剩 setup 27 + provide 15 + attach/tail ~10 + imports ~18 + 常量/接口 ~10 ≈ 80–100，107–135 可达，但前提是删头注释、把接口迁 domain，且 `imports/helpers 10–15` 的下界基本不可达（仅 imports 就约 15–20 行）。 | Slice 1 首提交按 `v31:225` 实跑 AST 并把**分项实际值**回写（尤其 rows/runtime、model-policy、review.ts）；把 reader accessor 放 `row-kit` 或直接列进 `rows/runtime` 分项，不靠“13–15”硬塞；platform 若 >3995 先按 `v31:225` 预批准减面（`model-policy` 的读上下文逻辑移 `domain/tool-context`、压 `view-degrade`、`merge-aux` 展示入 rows 包装），仍 >4000 停下 DCR。设计已有硬停规则，本项不构成阻塞，但不要把上界 3988/1457 当宽裕。 |
| L6 | `v31:137`、`v31:224`、`Curator.tsx:73-91/99/124/136`、`platform/routes.ts:500-509`、`domain/curator/service.ts:246-265` | **单源迁移的两处实现细节未写死**：①`Curator.tsx` 三个局部动作现各写两次 ok（`onSuccess` + `await` 后），迁到 `commands.setNotice` 后两写同源不再有盖 info 的竞态，但设计未说是否合并为一次；建议只在 `onSuccess` 写（或只在 await 后写一次），去掉另一处。②`togglePauseAction` 现对 `r.ok===false` 仍用 **ok 色调**显示“未能切换自动整理的状态，请稍后重试。”；实际 `curator.pause` 路由直接返回 service 结果（`routes.ts:503` 不经 `serviceResult`）、service 只返回 `ok:true` 或抛错（`service.ts:258,264`），suppress/unsuppress 则经 `serviceResult` 把 `ok:false` 转 OpError（`routes.ts:507-509`）——该分支今天基本不可达。单源改造时若保留它，应写清失败用 error 色调；若删除，也写清以 hooks 失败路径为准。 | 写死：三个局部动作成功提示统一走 `commands.setNotice({tone:'ok',text})`（一次即可，删除重复写）；失败由 hooks 的 error 路径负责，不再在 `onSuccess` 里用 ok 色调报“未能…”。`CuratorActionCtx` 的 `setNotice` 可直接改为 `CommandsHandle['setNotice']`（类型含 info）。 |
| L7 | `COPY-DECK:174`、`COPY-DECK:200`、`v31:239` | **COPY 两处上一轮低项残留**：①`COPY:174` skill_manage empty-list 模板仍写 `model=<provider>/<model>`，与 `COPY:172` 声明的“模板统一 `model=<model or unknown>`；整值 `unknown`，不写 `unknown/unknown`”不一致（`COPY:165` 又允许 `model 未知时写 unknown`）；按 165 渲染可一致，但逐字快照易写坏。②`COPY:200` 仍写“长 skip+五项（de/ru）末段 `失败 0` 完整可见”，而 `v31:231` G0-11/G0-15 已按 locale 写 `zh 失败 0 / de Fehlgeschlagen 0 / ru Ошибок 0`；`v31:239` 已改 COPY-DECK v31（该子项已清）。 | `COPY:174` 的 `model=<provider>/<model>` 改为 `model=<model or unknown>`（或与 165 统一为 `<model or unknown>` 并补 empty-list×未知 model 快照）；`COPY:200` 改为按 locale 各写各自末段。均文案卫生，不改行为。 |

> 说明：未发现新的高/中项。L1/L3/L4/L5 都是“文本口径/分项估算”的残留，不改变安全方向，也不改变总预算公式；L2 是生产字面与消费契约的口径差；L6/L7 是实施细节与文案卫生。它们应在 Slice 1 前顺手收口，但没有一项需要重开设计架构。

## 4. 逐项核对（对应任务 1–4）

### 4.1 通知单源（v31:137/224、COPY §6、G0-11）

| 核对点 | 本轮亲核的源码事实 | v31 写法 | 结论 |
|---|---|---|---|
| 现网双源根因 | `Curator.tsx:99` 局部 `notice`；`:124` `notice ?? commands.notice`；`:136` 非 error 一律折成 `.evo-notice.ok`；`:73` 局部 setNotice 仅 ok\|error | 删局部 state 与 `??` 优先级；四动作统一写 `commands.setNotice`；渲染只读 `commands.notice`；三态原样 | **单源，闭合**。 |
| `CommandsHandle.setNotice` 现成 | `core/commands.ts:6` `NoticeTone='ok'\|'error'\|'info'`；`:22-27` 暴露 `setNotice`；`hooks.tsx:141` 直接返回 `setNotice` | 用现成能力，不改 hooks | **成立**。 |
| 三态 info 透传 | `hooks.tsx:124` `showNotice(verdict.noticeTone ?? 'ok', text)`（success 路径）；`:120` neutral 用 `noticeTone ?? 'info'`；`:114` failed；`showNotice` `:76-78` 无色调折叠 | info 不折 ok；error→danger/alert、info→`.evo-notice.info`+`role=status`、ok→`.evo-notice.ok`+status | **成立**。`.evo-notice` 基类中性已存在（`pages.css.ts:69`、`extra.css.ts:137`），新增 `.evo-notice.info` 可只是显式化；`role` 与 class 由渲染按 tone 决定。 |
| 立即整理 skip 顺序 | `models/commands.ts:36-44` 现网 `r.skipped`→`failed>0`→ok；`hooks.tsx:119-122` neutral 不调 onSuccess、`invalidate:null`；`:124-131` ok 路径 showNotice→onSuccess→invalidate | 保留 `r.skipped`；`failed>0` 先走既有 partial/error；仅 `r.llm?.status==='skipped'` 返回 `{status:'ok',noticeTone:'info',noticeKey:'已跳过模型步骤（白名单）',invalidate:'all-data'}`；hooks 不改 | **成立**。status ok + info → `showNotice('info')`、`onSuccess` 渲染 ResultCard、`all-data` 刷新；`failed>0` 走 `status:'partial', noticeTone:'error'` → 第 124 行 error 提示 + onSuccess + all-data，不吞失败。 |
| 在途重叠时序（R86 M1 场景） | `hooks.tsx:137-139` 队列串行；`:89` 每次 perform 开头 `setBusy(key); setNotice(null)`；`onSuccess` 在 `perform` 内 `await`（`:125`）；`curatorPause/suppress/unsuppress` 是 `MutationAck` 无 outcome（`models/commands.ts:71-73`） | 局部动作的 ok 只能经 `commands.setNotice` 写；立即整理 info 由 hooks 写同一 state；无局部状态可盖 | **成立且无新竞态**。推演：暂停点击→`next_p=queue.then(perform_p)`、`queue1=next_p.then(…)`、`await next_p` 续体登记在 queue1 之后；暂停响应→onSuccess 写 ok→next_p resolve→①queue1 处理器 resolve queue1 并排入 `perform_r`；②暂停续体（若保留写）写 ok；③`perform_r` 运行，第一行 `setNotice(null)` 清掉 ok，随后 skip 最终 `showNotice('info')`。最终 info。已落定旧 ok→点立即整理：`perform_r` 开头清。正常成功：showNotice('ok','本次整理已完成。') 后 onSuccess，最终 ok 绿。反向顺序（立即整理先、暂停后）最终是后发暂停的 ok，属“最新动作结果”，不是旧 ok 盖 skip。 |
| 刷新/ResultCard | `hooks.tsx:125` onSuccess 在 notice 之后调用；`:126-131` invalidate；`:134` finally 清 busy | ResultCard 由 onSuccess 写 `runResult`；`all-data` 刷新 `q.curator` | **成立**。skip 时 `onSuccess` 仍被调用（status ok），ResultCard 会显示（前提是 llm 被 normalize 保留，见 L2）；`上次结果` 取刷新后的 `data.lastSummary` 与 `view.llm`（见 4.3 说明）。 |
| `CuratorActionCtx` 类型 | `Curator.tsx:73` 现 `setNotice` 仅 ok\|error；`actionCtx` 于 `:126` 传同一 `commands` | `CuratorActionCtx`/setNotice 类型含 info；或直接用 `CommandsHandle['setNotice']` | **成立**（实现时同步类型；见 L6）。 |
| 已落定/在途/正常成功三例 | G0-11 已含“先…已落定→skip info”“在途重叠…两者落定后仍 info”“同前置正常成功仍 ok 绿”；COPY §6 重复 | 与上述时序一致 | **闭合**。 |

### 4.2 header 归一（v31:99-101/231 G0-1/G0-3）

- **rc5 实锤（本轮亲读）**：
  - `D:\dsh\_lab\rc5-source\packages\core\session\src\session.ts:189` `requestHeader(): EpochHeader | undefined`。
  - 同包 `types.ts:241-243` `interface EpochHeader { config: LlmCallConfig; … }`；`packages\llm\llm\src\call-config.ts:30-32` `LlmCallConfig { provider: string; model: string; … }`。
  - `packages\core\agent\src\model-selection.ts:19-24` 状态 `{lastUsed: ModelSelection|null; pending: ModelSelection|null}`；`:76-85` lastUsed 由 `request/header` 的 `selectionOfHeader` 更新；`:88-89` 视图 `{lastUsed, next: pending ?? lastUsed}`。`getProjections(session, keys?)` 在 `packages\session\session-projection\src\index.ts:561` 存在，返回 `{values, meta, …}`；`values.modelSelection.lastUsed` 形状正确（wire 视图也有 `lastUsed`）。
  - `tools/pre-execute` 的 exec 有 `agent?: Agent`（`packages\core\tools\src\contracts.ts:262`）；rc5 auto-review `index.ts:745-785` 以 `ctx.on('tools/pre-execute', handler, {prepend:true})` 先例成立（本轮只复核该行段）。
- **v31 写法**：`v31:100` 明确 `EpochHeader.config.provider/model` → 非空 trim `{provider,model}`，缺/空/非字符串→undefined，“不把 EpochHeader 原样当路由”；`readLastUsed` 同样归一；domain:101 `pinned===UNKNOWN→undefined；pinned route→用；否则已归一 lastUsed→已归一 requestHeader→undefined`；G0-1（投影缺失/null+header 有值→归一后的 header.config 路由）、G0-3（EpochHeader.config 归一（非 ModelRoute 原样））在列。
- **结论**：M2 的**行为契约已闭合**。缺省/异常→undefined→`route undefined→model-unknown`，为 fail-closed（不会把未知路由误当 allow）；pinned/UNKNOWN 优先于投影与请求头；不读 `current/pending`（`current()`=pending??lastUsed??options，确实不是归属）。残留是 L1 的命名/归属与 `call.requestHeader` 类型未写成一行；建议按 L1 收口，不阻塞。
- **未验证**：投影缺失+header 有值在真实宿主（root/PTC/子代理/重启）下的行为；`getProjections` 在无注册/释放后返回 `values.modelSelection` 缺失的兜底；这些 G0-1 均列为需实测，本轮不视为已通过。

### 4.3 预算 / 架构

- **基线复测（本轮实跑 PASS）**：shared `2659/2712`（余 53）、platform `3891/4000`（余 109）、domain `18928/30000`（余 11072）、rows `1492/1500`（余 8）、client `8192/10000`（余 1808）、fn.ge80 `29/30`、fn.applyRowMax `160/200`、tests.maxSpec `922/1000`、scripts `7404/8000`、maxFile `598/600`。与 `v31:55/225` 逐项一致；rows 1492 = 非 review 1265 + 现 review 227。
- **rows 账**：`1265 + (107..135) + (35..57) = 1407..1457`；分项 `47+18..22+8..12+9..14+10..15+15..25 = 107..135`、其他 `13..15+0..5+12..18+5..8+0..3+5..8 = 35..57` 算术正确；上限 1457 ≤1470 目标 ≤1500 硬门；>1470 停 DCR/减面写死。**可行性**：现网 `rows/review.ts` 234 行/227 非空，主体是单 `apply` 75–234（160 行）；迁走 `runDeep`（102–115，14 行）、feed/listener（171–228，~58 行）、deliver（131–169，~39 行）后剩余约 80–100 行；落到 107–135 需同时移走 14 行文件头注释与 14 行接口（`v31:224` 的 imports/helpers 10–15 仅 imports 就约 15–20，见 L5）。总量上即便 review.ts 落到 140–150，rows 仍是 1405–1472，≤1500；但 1470 目标可能擦线，应让 Slice 1 实测分项回写。**非阻塞**。
- **platform 账**：`3891 + [35..45 + 17..20 + 15..25 + 5..8 + 3..6 + (−5..+8) + 2..4 + (−24..−19)] = 3939..3988`；下界取 routes −24、上界取 −19，算术正确；≤3995 目标、≤4000 硬门，余 12。现网 `routes.ts` 590 非空/605 总行；routes 净减来自移出 `feedbackViewOf`（`routes.ts:336-348` 约 13 行）与 `curator.view` 组装（`:377-394` 约 18 行）共约 −31，加回 wrap/overview/viewPayload 调用约 +7..+12，−19..−24 合理。上界贴近硬门，且 `model-policy 35–45` 须含归一/类型/attach/deny（见 L5）；已写“>3995 减面、>4000 停 DCR”，不把超限藏成后置。**非阻塞**。
- **shared/domain/client**：shared 30–48≤53（余 5，最紧）；domain 新文件合计约 700–900 行 + service 增量，余 11072 充足；client 余 1808 覆盖 catalog 110–140 与 curator/Review/设置/actions/CSS，充足。`fn.ge80 29/30` 是除 rows/platform 外最紧的门：`SettingsPage 80→≤100`、`ReviewPage 85→≤100`、`createReviewPorts 98→≤100` 必须留在原槽或抽 helper；`deliverCompletedTurn` 90–120 与 `turn-pipeline` 140–180 已写拆 <80；G0-10 明列这些实跑。**成立**。
- **deep-run 归属**：`v31:89` 写 `runDeep 14 迁 domain/review/deep-run.ts 20–30（runner 注入、纯编排、不 import jobs；rows 包装 5–8）`；现网 `rows/review.ts:102-115` 14 行依赖 `runSessionJob/SessionJobOptions`（`:28`）与 `JobManager`（`:26,100-101`）；迁 domain 时由 rows 注入 runner 可行，R01“deep-run 不 import jobs”可守。**成立**；但 `v31:224` 的错误归属见 L3。
- **C2/V1**：本轮抽核 `verify-parity.mjs:152` `EXPECTED_REQUIREMENTS=360`、`:65` `C2_PARAMS`/E3 列表、`:524` tier 校验；`shared/contract.ts:150` `PARAM_CATALOG` 95 行（多行一项）；v31:226 的显式 DCR（V1_PARAMS 2 项、PARAM_CATALOG 101、EXPECTED_REQUIREMENTS 362+sha、G06 259→261/6/95、E3 copy 46、PARAM_CARDS 10、volatile 46、settings 46/7/27/11/7/1/4、i18n 46、verify-parity 360/99/44 修改重算）是显式 DCR 而非暗改；本轮**未重算** sha/G06 计数/全量 parity（设计阶段无实现），按“实现时 verify-parity 实跑”验证，不视为已通过。
- **发布硬门**：`v31:234` 明写真实提供方证据为硬门（拿不到不发布，除用户明确豁免且记录范围；不以 mock 代替），同 tag 含 host+tools+UI、registry 新装 fresh profile、rc5 真机矩阵、三层验收；`COPY §8:218-219` 同步。**成立**。G0-1..15 / Slice 1（host/domain/platform/配置/账）→Slice 2（UI 同版本）→Slice 3（发布级）分界清楚，未发现需新增第 4 切片或跨切片隐藏大改；G0-10 首次 AST 回写与预算硬停已在 Slice 1/G0 写明。

### 4.4 低项闭合情况

| 上轮低项 | v31 状态 | 本轮判断 |
|---|---|---|
| `run()` llm 含 op/reason/route | `v31:137/224` 已写，但 `v31:116` 生产字面未改；G0-11 未强制带 `{route}` 专用句 | **部分闭合 → L2**（低） |
| normalize 普通对象 | `v31:137` “保留嵌套普通对象 llm（非对象坏值不保留/不抛）”；`:224` `normalizeCuratorRun`/`normalizeCurator` 保留普通对象 llm | **闭合**（实现时按 `typeof==='object' && !==null && !Array.isArray`；不抛）。 |
| `onInserted` 抛/reject | `v31:224` fire-and-forget，不让通知异常 ack(false)；`v31:231` G0-13 明列“onInserted 同步抛/异步 reject 两例（不 ack(false)、仅记录/忽略）” | **闭合**。 |
| deep-run 归属 | 主文 :89/:225 已清，:224 残留 | **部分闭合 → L3**（低） |
| audited 翻转清理 | `v31:81` 保留 deliver 顶部 discard；listener 未写清态 | **未闭合 → L4**（低） |
| COPY 尾 (174/200/239) | :239 已改 v31；:174/:200 残留 | **部分闭合 → L7**（低） |
| 模板/末段/文档 v27 | `v31:239` 已 v31；COPY 两处见 L7 | 部分闭合。 |

## 5. 仍成立（本轮独立核过）

1. **通知单源**：`Curator.tsx:99/124/136`、`hooks.tsx:76-78/89/119-131/137-141`、`core/commands.ts:6/22-27`、`models/commands.ts:31-44/71-73` 与 v31 方案逐项对上；删除局部 state、四动作统一 `commands.setNotice`、只读 `commands.notice` 是根治而非时序补丁；在途重叠/已落定/正常成功三例均能由现网队列保证；`hooks.tsx` 确实不必改。
2. **claimed/discarded 单一 owner 反而清掉一处重复来源**：现网 `rows/review.ts:185-191` 在 user-message 分支对 review notice 调 `noticeEvent('claimed')`；同时 `platform/review-inbox.ts:38-43` 监听 `agent/inbox/claimed|discarded`；rc5 `agent-loop/src/inbox.ts:203-205` 对每个被 claim 的消息（含注入的 review notice）发 `agent/inbox/claimed` 且带 `{message, turn}`；`model.ts:132-138` 的 `noticeAfter` 对同 id claimed 幂等设置 `turn`。v31 把 claimed/discarded 唯一 owner 归 inbox、feed 只过滤不通知（`:78`），既与现网等价又去掉 user-message 这条重复 emitter；`inserted` 只由 `notice-inject` 成功插入后调 `onInserted`，`id` 只生成一次。**归属清晰**。需真机确认 notice 注入确实经 inbox claim（G0-13 在列）。
3. **header 归一**：rc5 `session.ts:189`、`types.ts:241-243`、`call-config.ts:30-32`、`model-selection.ts:19-24/76-85`、`session-projection/src/index.ts:561` 全部与 v31:100-101 对得上；`lastUsed→requestHeader→undefined` 方向正确，缺省 fail-closed；`getProjections(session, ['modelSelection'])` 是合法读法，`values.modelSelection.lastUsed` 存在。
4. **预算基线**：本轮实跑全部 PASS 且数值与 v31 一致；rows/platform/domain/shared/client 公式与上界均自洽；>1470/ >3995/ >4000 的停手规则明确；Slice 1 首提交 AST 回写写入 G0-10。
5. **deep-run 迁 domain**：现网 14 行依赖可在 domain 内以 runner 注入替代，rows 包装 5–8 行；`runDeep` 唯一归属 domain 的方向成立（文本残留见 L3）。
6. **`attachModelPolicyGate` 挂载点与平台边界**：rc5 `tools/pre-execute`、`prepend` 先例（auto-review `index.ts:745-785`）、`exec.agent?.session`、`exec.name`/`exec.arguments` 均成立；platform 不 import domain/rows、不读 config、不维护工具名单，读快照/路由由 rows 注入闭包；失败可观察以抛出的 Error/Loader 日志为准（attach-failed 诊断 best-effort）合理。
7. **C2/V1 DCR 与发布硬门**：显式 DCR 清单在 `v31:226`，C2 99/44/tier 常量不动的方向正确；`EXPECTED_REQUIREMENTS=360`、`C2_PARAMS`、`PARAM_CATALOG` 现状亲核；发布硬门（真实模型、fresh registry、同 tag host+tools+UI、8 语/390/暗色/读屏）在 `v31:234`、`COPY §8` 写明。G0-1..15 覆盖与本设计匹配，Slice 1–3 分界清楚。
8. **外部边界**：文件/shell/run_code/脚本/外部同步旁路、review 模块未激活→off、旧 aux 运行中开模式不半途终止、diagnostics 不持久、`--deep`/learn/nominate 不经治理门、多 prepend 顺序、真实模型/桌面/8 语/390/暗色/读屏未验，在 v31/COPY 均显式声明；本轮不把它们当已通过，也不把声明当实现证据。

## 6. 替代方案 / 推荐

1. **L1 直接按“rows 原始 accessor + platform 采集时归一”写死**：`readRequestHeader(session): EpochHeader|undefined`（只读 `session?.requestHeader?.()`，异常→undefined）；model-policy 内 `toModelRoute(header)` 取 `header?.config?.provider/model`、trim、非空才返回；`call.requestHeader: ModelRoute|null` 交给 domain；`readLastUsed` 由 rows 归一到同一 `toModelRoute`（`{provider,model}` 顶层）。或在 rows 归一、platform 透传，二选一。这样 `evaluateToolGate` 完全不知道 `EpochHeader`，边界最干净；也在 G0-1 增一条对 `call.requestHeader` 形状的直接断言。不建议 platform 与 rows 都“顺手归一”（会互相抵消）。
2. **L2 把 `run()` 的 llm 生产改为与 report 同源**：在 `#nominate` 返回 skip 时一并带 `{op:'nominate', reason, route?}`，`run()` 直接展开为 `CuratorLlmReport`；不要只依赖 `v31:137` 的“应含”而留着 `v31:116` 的旧字面。G0-11 的断言要检查 ResultCard/上次结果出现**带 route 的专用句**，不能只匹配“模型步骤已跳过”。
3. **L4 二选一写死**：推荐 listener 未审计分支 `pipeline.discard(id)`；若担心每次事件都多一次 probe，可接受“TTL sweep 清”并改 G0-13 的承诺，不要保留一个生产不可达的断言。
4. **L3/L5/L7 按上表逐字改**；预算不要因为“公式内”就放松：Slice 1 首提交 AST 实际值写回，rows 总量 ≤1470 为目标、≤1500 硬门，platform ≤3995 目标、≤4000 硬门，任何超限先减面再 DCR。`rows/runtime` 的 reader 放 `row-kit` 或如实列为 16–20，不要把下界写成 13。
5. **单源迁移的落地细节（L6）**：三个局部动作只在 `onSuccess` 写一次 `commands.setNotice({tone:'ok',text})`；删 `await` 后重复写；失败交给 hooks 的 error 提示；`CuratorActionCtx` 去掉或改用 `CommandsHandle['setNotice']`。这样 `Curator.tsx` 的局部状态彻底消失，后续再加动作也不会复发。

## 7. 未验证 / 需验证（不得当成已通过）

- **需验证（实现后）**：G0-1..15 全部真机；单源通知修复后的在途重叠/已落定/正常成功真实 DOM `.evo-notice.info`、`role=status`、文案与颜色；`ResultCard`/`上次结果` 的带 route 专用句（L2）；`lastUsed` 投影缺失/null + `requestHeader` 有值在真实宿主的 allow/deny 与两者皆无的 `model-unknown`；`getProjections` 在投影未注册/释放时的兜底；`onInserted` 同步抛/异步 reject 的真实行为与 ack/入窗计数；inbox claimed 对注入通知确实触发且带 turn；`tools/pre-execute` prepend 两注册顺序、后注册 ask、dispose、root 覆盖、attach-failed Loader 可观察；`readWhitelist`/`createWhitelistReader` 在 rows/runtime 注入与 review 行先后加载下的 active→off 三探针；`rows/review` 实跑行数（107–135 是否可达）、rows 总量 ≤1470、platform ≤3995；`routes.ts`≤600、`domain/review/service.ts`≤600、`ReviewPage`≤100、`createReviewPorts`≤100、fn.ge80 29/30；curator 真实 timer/五路径/10 组 op×reason；CLI 两行逐字；`curator.view` reportDegraded；390 zh/de/ru 真实末段与 `scrollWidth`；8 语 key 实计与母语/暗色/读屏。
- **未验证**：改后 AST（本轮只复测基线）；`ReviewViewPayload` 判别式与 `normalizeReview` 的 TS 窄化/tsc；shared 实际是否 ≤2712、platform 是否 ≤4000；verify-parity sha/G06 259→261/6/95 等全量 DCR 实跑；旧宿主无 whitelist 的兼容；review 模块未激活/旧 aux 运行中开模式/文件与 shell 旁路的真实边界；`curator.pause` `ok:false` 是否可经配置/故障路径产生（当前 service 只 ok:true/throw）。
- **外部边界**：review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；多 prepend 加载顺序（最低 rc5 源证，未真机）；`--deep`/`learn`/`nominate` 不经治理门；真实模型/桌面/8 语母语/390/800/暗色/读屏未验；发布硬门未执行。这些在 v31/COPY 已显式声明，本轮不把它们当“已通过”，也不把设计声明当实现证据。

## 8. 必须修清单

- **高：无。中：无。**
- 低项（建议同批收口，不阻塞通过）：
  1. **L1**：`v31:99` 与 `v31:100` 统一 `readRequestHeader` 的原始/归一归属，写死 `call.requestHeader: ModelRoute|null` 与归一点，G0-1 加对 `call.requestHeader` 形状的直接断言。
  2. **L2**：`v31:116` 的 `run()` llm 字面补 `op/reason/route`；G0-11 断言 ResultCard/上次结果出现带 `{route}` 的专用句而非通用回退。
  3. **L3**：统一 `v31:224` 与 `:89/:225` 的 deep-run 包装归属。
  4. **L4**：写死 listener 未审计清态或改 TTL 口径/G0-13 断言。
  5. **L5**：Slice 1 首提交按实际 AST 回写分项（尤其 `rows/runtime`、`model-policy`、`review.ts`），不要以 13–15/35–45 下界当预算；超 3995/1470 按既有减面/停 DCR 规则。
  6. **L6**：单源迁移的局部动作写点（`onSuccess` 一次、删重复）、`ok:false` 失败色调处理写死。
  7. **L7**：`COPY-DECK:174` 的 empty-list skill_manage 模板统一为 `model=<model or unknown>`；`COPY-DECK:200` 的 de/ru 末段改为 locale 句。

## 9. 一句话结论

v31 把 R86 的两项中项都真正修到了根上：通知改为单一状态所有者（删局部 `notice`/优先级、四动作 `commands.setNotice`、只读 `commands.notice`，在途重叠/已落定/正常成功三例由现网队列可证），header 归一把 `EpochHeader.config` 映射与投影缺失兜底写进 platform/model-policy 并配 G0-1/G0-3；rows 1407–1457 / platform 3939–3988 预算、C2/V1 显式 DCR、发布硬门与 G0/Slice 分界均成立。剩余 7 条全是低项（命名归属、llm 字面、行归属、audited 清理、分项下界、单源动作细节、COPY 旧句），无需改架构或加面——**Verdict：`pass-with-nits`（高 0 / 中 0 / 低 7）**。
