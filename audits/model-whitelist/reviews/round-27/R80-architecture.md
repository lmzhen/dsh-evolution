# R80 · 架构 / 长期最优 / 反屎山独立评审（v28，第二十七轮）

- 评审者：全新上下文，只读审查；不引用未亲自核过的他人结论；未改其它文件、未实现、未跑宿主/浏览器/安装。
- 审对象：`MODEL-WHITELIST-DESIGN.v28.md` sha256=`03fb93850eae7e00919953fd347f9616c70d678b10f0eb4456a4a0a3bbc50b69`（实测一致）；`COPY-DECK.md` sha256=`d75cdfde6865db19af5d14c125905da41c05ed615777739e5347fb69e8c7b4f6`（实测一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方式：`verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑 + v28/COPY 全文逐行 + 源码逐文件核对。

## Verdict

**`changes-required`**（**0 高 / 1 中阻塞 / 7 低**）。预算、390、COPY:112、两条新句、available、notice-inject 的 `{id,source}` 核心契约均已修实且我本轮亲核通过；但 **R78-M2「立即整理」skip 的 CommandOutcome/Curator tone/onSuccess/invalidate/failed 优先契约在 v28 正文与 COPY 中完全不存在**（两份文档 `onSuccess`/`all-data`/`noticeTone`/`partial` 出现次数均为 0），按现稿实现仍会在“中性/非绿”“ResultCard 出现”“上次结果刷新”三者中至少丢一项。该契约同时是 UI/产品主路径与命令层接口契约，属中阻塞；按规则不能判 pass / pass-with-nits。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1 · 立即整理白名单 skip 的 outcome/tone/invalidate/onSuccess 契约在 v28 中缺失，且 G0-11 未断言（`v28:137`、`v28:224`、`COPY:186`、`v28:231`）

- **v28 实际只写了什么**：`v28:137` 写 `client/models/commands.ts` 的“立即整理”toast“识别 `llm.status==='skipped'`→中性 `已跳过模型步骤（白名单）`，不显示绿色‘本次整理已完成。’”，以及“ResultCard 仅 `llm.status==='skipped'` 显本地化句”“上次结果单行”。`v28:224` 的 client 清单只写 `commands.ts（toast 识别 llm skipped）`。`COPY:186` 只列两条新句，其中对 toast 只标注“中性提示句；不显示绿色‘本次整理已完成。’”。全文检索（v28 + COPY）：`onSuccess`=0、`all-data`=0、`noticeTone`=0、`partial`=0；`Curator.tsx:124`/`hooks.tsx`/`.evo-notice.info` 均无落点。`G0-11`（`v28:231`）只列 10 组 op×reason、无 llm 优先级、gate 等，**没有** toast 文案/样式、ResultCard 可见、视图刷新、`failed>0` 优先的断言。
- **为什么这是中阻塞（源码实锤，我逐行读过）**：
  - `client/models/commands.ts:36-44` 现在只有三条：`r.skipped`（顶层字符串）→`{status:'neutral', noticeTone:'info', noticeKey, invalidate:null}`；`r.failed.length>0`→`{status:'partial', noticeTone:'error', …, invalidate:'all-data'}`；否则→`{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。', invalidate:'all-data'}`。**没有 `r.llm?.status==='skipped'` 分支。**
  - `client/workbench/hooks.tsx:119-122`：`status==='neutral'` 只 `showNotice(...)` + `doInvalidate(verdict.invalidate ?? null)` 后 `return undefined`，**不调 `onSuccess`**；`status:'ok'` 才走 `:124-131`（`showNotice`→`invokeHandler(onSuccess)`→`doInvalidate`）。
  - `client/workbench/pages/Curator.tsx:112`：`runResult` 只在 `onSuccess` 里写；`:124` 把 `commands.notice.tone` 映射为 `error` 或 `ok`（`info` 被折成 `ok`）；`:136` 用 `noticeText.tone === 'error' ? 'danger' : 'ok'` 渲染，**`info` 仍是绿色 `.evo-notice.ok`**。
  - 因此照 v28 的“中性”直译：选 `status:'neutral'` → ResultCard 永不出现、“上次结果”不刷新；选 `status:'ok'+noticeTone:'info'` → `onSuccess`/刷新成立但仍是绿色；若把 `info` 改成中性却未写进设计，实现者只能自行发明。三条已承诺行为（`v28:137`）不能同时成立。
  - `failed>0` 与 skip 同时出现时也未定优先级：若把 skip 判断放在 `failed>0` 前并返回非 partial，会盖掉“有技能没有处理成功”的错误；确定性规则确实可能产生 failed。
- **最小修正（建议 A，写入 `v28:137`、`v28:224`、`COPY §6`、`G0-11`）**：
  1. `curatorRunDef.outcome`：**先** `if (r.failed.length > 0)` → 既有 `{status:'partial', noticeTone:'error', noticeKey:'本次整理部分完成，有技能没有处理成功；详情见结果。', invalidate:'all-data'}`；**否则**若 `r.llm?.status==='skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；否则既有 `{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。', invalidate:'all-data'}`。顶层 `r.skipped` 分支保持现有 `neutral/info/null` 不动。
  2. `hooks.tsx` 不改（`status:'ok'` 自然调用 `onSuccess` 并 `invalidate:'all-data'`）。
  3. `Curator.tsx` 把 `commands.notice.tone` 保留三态：`error→danger`（`role=alert`）、`info→中性 .evo-notice.info`（非绿色、`role=status`）、`ok→.evo-notice.ok`；`v28:224`/`COPY §6` 写明 `Curator.tsx` 改 tone 映射。
  4. `G0-11` 增断言：toast 文案= `已跳过模型步骤（白名单）` 且样式非绿色；`ResultCard` 可见且含本地化 skip 句；`上次结果` 更新为本地化 skip 句 + 计数；无“本次整理已完成。”；`failed>0`+skip 时显示 partial 错误且 ResultCard 仍出现、视图仍失效刷新；非 skip 不回归。
  5. `COPY §6` 同步该契约（toast 的 `status/noticeTone/invalidate`、`failed>0` 优先、Curator info 中性样式）。
- **实锤/需验证**：以上均为静态实锤（文档文本 + 现有源码）；真实 toast/ResultCard/样式未跑，需 G0-11 真机验证。

## 低（不阻塞；建议同版清掉）

- **L1 · deep-run 包装归属仍双列，R77-L2 未真正清掉**：`v28:89` 把 `rows 包装 5–8` 列在 `rows/review 107–135` 分项之外；`v28:225` 的“其他 35–57”也含 `deep-run 包装 5–8`；但 `v28:224` 又写 `review.ts 107–135（…/deep-run 包装）`。两种读法若不重复计数 total 仍为 1407–1457；即使按“两处都算”也仅 1412–1465，仍 ≤1470 目标，不破门。请统一为“rows/review 不含包装；包装 5–8 计入 rows 其他”，并删掉 `v28:224` 括号里的 `deep-run 包装`，便于 AST 对账。
- **L2 · notice-inject：`onInserted` 的依赖来源未写清，G0-13 未逐字要求“同一 id/source”**：`v28:224` 写 `notice-inject` 在 inserted true 时调 `onInserted(sessionId,message)` 透传 `review.noticeEvent`，但 `v28:81` 的 auto-delivery deps 清单只有 `injectNotice`、`ackDelivery`，没有 `onInserted`；也没写 `onInserted` 是由 rows 构造进 `injectNotice` 闭包还是单独注入。核心契约（`{inserted:true,message:{id,source}}`、id 只生成一次、fire-and-forget 不让 ack(false)、ack(true) 恰一次）已闭合，M4 不再构成中项；但请：(a) 在 `v28:81` 或 `v28:224` 指定 `onInserted` 的唯一提供方（建议 rows 构造 `injectNotice` 闭包，内部用同一 `message` 调 `review.noticeEvent('inserted')`，auto-delivery 只调 `injectNotice`；或显式加入 deps）；(b) G0-13 增“inserted/claimed/discarded 使用同一 `{id,source}`、claimed=1/discarded=1/inserted=0 或 1、feed noticeEvent=0”；(c) 补 R76-L1 两例：`agent.inject` 返回 `void` 视为 inserted true；`onInserted` 同步抛或异步 reject 仍只 ack(true) 一次。现文 `v28:231` 只写 `onInserted(sessionId,message)`，未逐字写“同一 id”。
- **L3 · shared 余量仍只有 5 行，V1 落点与 12–18 行估计偏乐观，需 Slice 1 首提交实跑**：基线 `src.shared 2659/2712`（余 53），`v28:225` 子账 8–12 + 12–18 + 8–14 + 2–4 = 30–48，上界余 5。`shared/curator-summary.ts` 目前并不存在（现 `summaryOf` 在 `domain/curator/run.ts:139-141`，`plainCuratorSummary` 在 `client/models/curator.ts:78-86`）；新文件要放 `CuratorSummaryLike`、`CuratorLlmReport`、`summaryOf`、`countsOfSummary`、`curatorSummaryText` 五个导出，实际约 15–20 行的可能性高；`contract.ts` 要从 1 行 `ReviewViewPayload` 拆成 `ReviewViewOk/Degraded` + `WhitelistView/Enable` + `CuratorViewData.llm` + 2 条 catalog，8–14 行也贴上限。上界不破，但任一项超 3–5 行就会碰 2712；`V1_PARAMS` 放哪个文件、shared 子账里 “V1 2–4” 具体是什么仍未写明。建议：`V1_PARAMS` 明确落 `packages/scripts/verify-parity.mjs`（与 `C2_PARAMS` 同处）；Slice 1 首提交先跑 AST 回写，若 shared >2712 按显式 DCR/减面处理，不靠挤注释或压行硬过。
- **L4 · model-policy 35–45 仍紧（attach + handler + 类型/imports）**：`v28:99`/`v28:100` 让 `platform/model-policy` 同时承担 `attachModelPolicyGate` 的 `ctx.on/ctx.effect` 检查、prepend 注册/disposer、handler 采集/判定/deny/info、以及 deps 接口；`v28:224` 把 `attach` 的失败诊断归 rows/runtime，但未明确 `attachModelPolicyGate` 函数本体在哪个文件。按这些职责，35–45 可行但贴下界；R77 曾建议 35–50。**非阻塞**：即使 model-policy=50，platform 上界为 3993，仍 ≤3995 目标与 ≤4000 硬门（余 7）；若 Slice 1 AST 实测 >3988，按文内 >3995 减面/ >4000 DCR 执行即可，不要为守 3988 删职责。
- **L5 · COPY empty-list 模板与总注自相矛盾**：`COPY:172` 写“整值 `model=unknown`，不写 `unknown/unknown`；模板用 `<model or unknown>`”，但 `COPY:173-174` 两个模板仍写 `(tool=memory, model=<provider>/<model>)`。`COPY:165` 的“model 未知时写 `unknown`”能兜住语义，但请统一模板为 `<provider>/<model or unknown>`（或删掉 `:172` 的“模板用”表述），否则快照测试逐字取哪份会再起歧义。
- **L6 · 文档尾仍是 v27/第二十六轮**：`v28:239` “文案以 COPY-DECK v27 为准”、`v28:240` “v27 待第二十六轮全新独立评审”、`v28:269` “本文件 v27…配套 COPY-DECK v27；第二十六轮…”。应改为 COPY v28 / v28 待第二十七轮 / 本文件 v28。
- **L7 · C2/V1 的 verify-parity 校验口径只写了“硬编码修改”，tier 检查易被“14-39-44-2 不动”误读**：`verify-parity.mjs:536-540` 现在按 C2 注册表检查 `PARAM_CATALOG`：非 C2 行会触发 `PARITY_PARAM C2.params.extra`、长度必须 99、tier 分布必须 `{E1:14,E2:39,E3:44,E4:2}`；新增 2 条 V1（均 E3）后 E3 实为 46。`v28:226` 同时写“C2 99/44/tier 14-39-44-2 不动”和“verify-parity 360/99/44 硬编码修改”，实现者若只改 360→362、99→101 而保留 536/540，G06 必红。请在 `v28:226` 写清：C2 常量不动；`PARAM_CATALOG` 长度检查 99→101、extra 检查与 E3 检查（`verify-parity.mjs:626` 的 `paramItems` 目前只取 `C2_PARAMS`）须并入 `V1_PARAMS`；tier 检查对 `PARAM_CATALOG` 期望 `{E1:14,E2:39,E3:46,E4:2}`（C2-only 常量仍 14/39/44/2）；`PARAM_CARDS` 的 `f('` 计数 44→46。方向与算术（360→362、259→261/6/95）我核对成立，仅口径需写死。

## 实锤（本轮亲核，不引用他人结论）

1. **冻结基线**：v28/COPY 哈希实测匹配；HEAD `7befffaa3`、rc5 `42235f12`。
2. **预算实跑**：`src.shared 2659/2712`、`src.domain 18928/30000`、`src.platform 3891/4000`、`src.rows 1492/1500`、`src.client 8192/10000`、`src.maxFile 598/600`、`fn.ge80 29/30`、`scripts 7404/8000`。`rows/review.ts` 非空 227 → `1492−227=1265`；`1265+107..135+35..57=1407..1457`（目标 ≤1470、硬 1500），在“deep-run 包装不双计”的读法下闭合。
3. **platform 账可复算**：`35–45 + 17–20 + 15–25 + 5–8 + 3–6 + (−5..+8) + 2–4 + (−19..−24)` 下界 `35+17+15+5+3−5+2−24=48`、上界 `45+20+25+8+6+8+4−19=97` → `3939–3988`，余 12（硬门 4000）/余 7（目标 3995）。`routes.ts` 实测 590 非空；`feedbackViewOf` 在 `routes.ts:336-347` 12 行、`curator.view` 组装在 `routes.ts:377-394` 约 17–18 行；移出 + 新调用，净 −19..−24 可信（−19 取保守端）。`viewPayload` 上移 domain 后 routes 只调 `svc.viewPayload()`，`feedbackViewOf` 迁 `platform/view-degrade.ts`，没有 platform→domain 反向依赖，方向正确。
4. **立即整理**：`client/models/commands.ts:31-45`、`hooks.tsx:107-125`、`Curator.tsx:112,124,136`、`core/commands.ts:6-16` 已逐行核；v28/COPY 中 `onSuccess/all-data/noticeTone/partial` 均为 0；`G0-11` 无对应断言（M1）。
5. **390 选择器**：`pages.css.ts:46` `.evo-stat` 为 flex + `justify-content:space-between`；`:57` `.evo-v` 默认 `white-space:nowrap`；`:58` 仅 `.evo-v.evo-text` 有 `white-space:normal; text-align:right`；`extra.css.ts:122` `.evo-stat .evo-v { flex:0 0 auto }`。`v28:224`/`COPY:200` 已冻结为 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right }`，只作用文本值；非 text 数字 `.evo-v` 仍 `flex:0 0 auto`/右对齐不变。`StatRow`（`client/ui/primitives/index.tsx:86-100`）非 stacked 分支正是 `.evo-stat` 直接子级 `<span class="evo-v evo-text">`；`Curator.tsx:128-132` 的“上次结果”为 `text:true, wide:true`，不经 `.evo-stat-top`。R77-M2 的回归风险已消除。
6. **COPY:112 boolean 与两条新句**：`COPY:112` 已写 `reviewModeDraft === true`（boolean，不写 `!== undefined`）；`COPY:186` 明列 `模型步骤已跳过（白名单限制）`、`已跳过模型步骤（白名单）` 并注明“必须逐条进 8 语 catalog”；`v28:137` 同步引用。R77-M3/R76-M4 已闭合（8 语实计待 G0-15）。
7. **available**：`v28:107` 已写 `llm!==undefined && streamOf(llm)!==undefined`，rows 每次 `ctx.get('llm')` 同判 `streamOf`、不缓存；`v28:110/224` 同口径；非流式先 `NEEDS_LIVE_SESSION`/`AUX_UNAVAILABLE`、不进 gate。R77-L3/R76-M3 已闭合。
8. **notice-inject 与通知归属**：现 `rows/review.ts:155-169` 在 rows 生成 `messageId/source`、`agent.inject`、`void review.noticeEvent('inserted')`、`ackDelivery`；`domain/review/model.ts` 的 `noticeAfter` 依赖 `inserted` 事件的 `message.id/source` 建窗，`claimed/discarded` 靠同 id 结算；`platform/review-inbox.ts:36-42` 是 `agent/inbox/claimed|discarded` 的既有 owner；rc5 `core/agent-loop/src/inbox.ts:205,311` 确会发这两个事件。`v28:78/224/231` 把 claimed/discarded 唯一 owner 保留在 `attachReviewInboxEvents`、feed 只过滤不 claim、inserted 仅 `notice-inject` 经 `onInserted(sessionId,message)` 透传、id 一次生成、fire-and-forget 不让 ack(false)，核心契约成立；缺口见 L2。
9. **sweepDeadSessions**：`v28:89` 的 rows listener 保留调用 1–2 行；`v28:231` G0-13 明列；现 `rows/review.ts:181` 调用 `review.sweepDeadSessions(id => id===sessionId || agents.get(id)!==undefined)`。R77-L1 已闭合。
10. **C2/V1 与 G06**：`shared/contract.ts:150-189` 的 `PARAM_CATALOG` 现 99 行；`verify-parity.mjs:152` `EXPECTED_REQUIREMENTS=360`、`:65` `C2_PARAMS`、`:536-540` 99/tier 检查、`:626` E3 ids、`:659` `f('` 计数 44；`gates.json:88` 记 360=259 implemented+6 equivalent+95 deleted。加 2 条 V1 后：362=261+6+95、PARAM_CATALOG 101、E3 46、PARAM_CARDS 10（8 `f`+2 `v1`）、`settings-save` 46（27 number/11 switch/7 select/1 modelList/4 non-live，对照现测试 `settings-save.test.ts:10` 的 44/7/27/10/7/4），数字自洽；校验口径问题见 L7。
11. **发布硬门与阶段**：`v28:234`/`COPY:218` 要求真实提供方（名单内强轮触发 + 名单外弱轮跳过/写拒）作为发布硬门，拿不到不发布、仅用户明确豁免且记录范围、mock 不替代；Slice 3 同 tag 含 host+tools+UI、registry fresh profile；G0-1..15 未真机如实写明。该边界与用户“真机验收才算过”一致，架构上不构成债。
12. **架构分层**：`readWhitelist(reader)` 唯一解析 + `isReviewActive` fail-closed 五态；写门 root `tools/pre-execute` prepend + ALS `pinned/UNKNOWN` + 非受管工具放行；domain 纯状态机（turn-pipeline/auto-delivery/notice-inject/tool-gate/gate/condense）+ platform 薄适配（model-policy/view-degrade/curator-model/merge-aux/review-aux/commands/routes）+ rows 薄接线；`shared/model-whitelist` 唯一定义 `ModelRoute/UNKNOWN/ReviewModel`；`merge-aux` 显式 route 且先 `available`；`CondenseService` 独立、`commands.ts` 只 import shared 的 `CondenseLike`。未发现新的双向依赖、第二真相源或跨行复制。

## 替代方案 / 推荐

- **M1**：采用上文的方案 A（`failed>0` 先 partial；否则 `status:'ok' + noticeTone:'info' + invalidate:'all-data'`；`Curator.tsx` 三态 tone，`info` 走中性 `.evo-notice.info`；hooks 不改）。**不推荐** `status:'neutral'` 方案：它要改 `hooks.tsx` 或在 `Curator` 外另设 `runResult` 通道，且仍需 `invalidate:'all-data'`，改动更大、更易把 skip 与 ResultCard/“上次结果”拆成两套时序。也不推荐“保留 info 但接受绿色”——与“中性/不显示绿色”的用户可见要求相抵。
- **预算**：保持 `model-policy` 35–45 为预测下限、50 为可接受上限（到 50 仍 3993 ≤3995）；Slice 1 首提交按文件回写 AST 实际值，若 shared >2712 或 platform >3995 按 DCR/减面处理，不挤注释、不删测试。shared 的 `curator-summary` 先按紧凑单行类型/函数实现（估算 15–20 行），把 `V1_PARAMS` 落 verify-parity。
- **notice-inject**：让 rows 构造 `injectNotice` 闭包并在闭包内生成一次 `{id,source}`、调用 `agent.inject`、返回 `{inserted:true,message}`；`onInserted` 也由该闭包持有/或显式进 auto-delivery deps，二选一写死；G0-13 用同一 `message` 断言 inserted/claimed/discarded 同 id/source，并补 `void inject` 与 `onInserted` 抛错两例。不要在 rows 用闭包偷存 `lastMessage`。
- **不再加模块**：当前 `domain/model-whitelist/*`、`domain/review/*`、`domain/condense/*` 的拆分已到“每个文件 15–60 行”的细粒度上限；不建议再拆小文件，也不建议把白名单逻辑塞进 `rows` 或 `platform`。M1 修完后整体分层可作为实现基线。

## 仍成立（独立核对后认可）

- 分层方向与单真相源：白名单解析/评估/门控在 domain，platform 仅结构适配，rows 仅接线，shared 仅类型/摘要；写门不依赖平台工具名单；curator/condense 共用 gate 工厂；`complete(input, route)` 必填且 `completeLegacy` 只给 off 路径。
- 预算在声明口径下闭合：platform 3939–3988（余 12/目标 7）、rows 1407–1457（≤1470 目标/≤1500 硬）、shared 30–48（≤53，余 5）、domain <10800、client 余 1808、fn.ge80 29/30、maxFile 598 为 vault。无高/中预算阻塞（仅 L3/L4 需实跑确认）。
- 390 选择器已收窄到 `.evo-text`，非 text 统计值保持 `flex:0 0 auto`/右对齐；`reviewModeDraft` 为 boolean 且守卫 `=== true`；两条新句进 COPY §6；`available` 统一含 `streamOf`；notice-inject 的 id/source 一次生成与 fire-and-forget/ack 语义；`sweepDeadSessions` 保留；C2/V1 数字方向自洽；G0 与 Slice 1–3、真实模型发布硬门结构成立。**除 M1 外未发现新的高/中架构、预算或 G06 阻塞。**

## 未验证（本轮边界）

- G0-1..15、Slice 1–3 全部未在实现/真机上运行；本轮只做只读源码与基线验证。
- Slice 1 首提交的 AST 实际增量（尤其 `model-policy` 是否 ≤45、`shared` 是否 ≤2712、`runtime` 是否 ≤+15）未验；`>3995/>4000` 与 shared 超限的减面/DCR 未触发。
- 立即整理真实 toast/ResultCard/“上次结果”刷新、`failed>0`+skip 组合未跑（G0-11 待实现后验）。
- 390px de/ru 长词、暗色、读屏、8 语母语、桌面、真实提供方均未验；`verify-parity` 加 V1 后 G06 实际输出 362/261/6/95 未跑。
- rc5 真机上 `tools/pre-execute` prepend + 多 listener/LIFO、inbox claimed/discarded 与 feed 过滤的并发时序未跑（只核了 rc5 源码与现网接线）。
- `notice-inject` 的 `onInserted` 真实注入失败/同步抛/reject 行为未验；`available` 非流式真机未验。

## 必须修清单（按优先级）

1. **M1（中阻塞）**：在 `v28:137`/`v28:224` 与 `COPY §6` 写死立即整理契约：`failed>0` 先 partial/error；否则 `llm.status==='skipped'` → `status:'ok' + noticeTone:'info' + invalidate:'all-data'`；`Curator.tsx` 保留三态 tone 且 `info` 为中性非绿样式；`onSuccess` 照常刷新 ResultCard/上次结果；`G0-11` 加对应断言。修完才可再判 pass。
2. **L1**：deep-run 包装只归 rows 其他，删 `v28:224` 的 `review.ts` 内重复描述。
3. **L2**：指定 `onInserted` 唯一提供方；G0-13 增同 id/source 与 void/同步抛两例。
4. **L3**：写明 `V1_PARAMS` 落点与 shared “V1 2–4” 内容；Slice 1 首提交实跑 AST，超 2712 走 DCR/减面。
5. **L4**：确认 `attachModelPolicyGate` 所在文件与 35–45 预算；若实测 >3988 按 >3995/>4000 规则处理，不临时加职责。
6. **L5**：COPY empty-list 模板统一 `<model or unknown>`；**L6**：文档尾版本引用改 v28/第二十七轮；**L7**：写清 verify-parity 对 101/V1/E3 46/tier 的校验口径。

**结论**：v28 已把上一轮除立即整理外的中项修实，架构与预算在声明口径下闭合；但 M1 是主路径接口契约缺失（不是低/文案瑕疵），按“无高/中阻塞才算通过”的规则，本轮唯一裁决为 **`changes-required`**。修 M1（并建议同版清 L1–L7）后重拉全新评审。
