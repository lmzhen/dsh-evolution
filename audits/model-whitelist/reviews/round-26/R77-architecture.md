# R77 · 架构 / 长期最优 / 反屎山独立评审（v27，第二十六轮）

- 评审者：全新上下文；只读审查；不引用任何未亲自核过的他人结论。
- 审对象：`MODEL-WHITELIST-DESIGN.v27.md` sha256=`3fdecf1d86f23ae77076649df6c32ab93d47d50469ace98ecae887acfcebd5e3`（实测一致）；`COPY-DECK.md` sha256=`5d4953f3bcc1bad1666ebabb0d1d6005b84d0c92a1ee8ff24e17a4e39c22ba73`（实测一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方式：`node packages\scripts\verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑 + 逐文件/逐行读源码。未跑宿主/浏览器/安装。

## Verdict

**`changes-required`**（1 项高？无；**中 4 项**：预算账不可复算且两处自相矛盾、390 CSS 首选写法会回归全站统计值对齐、COPY-DECK 缺两条新增用户可见文案、notice `inserted` 的 id/source 契约未写死；低 6 项）。修复面都不大（主要是定稿文字/一处选择器/两行文案/一个签名），但按“无中阻塞才算通过”的规则，本轮不能判 pass。

## 高（阻塞）

无。

## 中（阻塞，必须改）

### M1 · platform 预算账算术错误且三处自相矛盾，“余 17 / ≤3995”不实（`v27:L100`、`L224`、`L225`、`L55`）

- 基线实测（本轮实跑）：`src.platform 3891/4000`（余 109）、`src.shared 2659/2712`（余 53）、`src.rows 1492/1500`、`src.domain 18928/30000`、`src.client 8192/10000`、`fn.ge80 29/30`、`fn.applyRowMax 160/200`、`tests.maxSpec 922/1000`、`scripts 7404/8000`、`maxFile 598/600`；与 `v27:L55` 一致。
- `v27:L225` 的逐文件求和是错的：`35–45 + 17–20 + 15–25 + 5–8 + 3–6 + (−5..+8) + 2–4 + (−19..−24)` 的下界应取 routes 的 **最小值 −24**、上界取 **−19**，正确为 **+48–97 → 3939–3988**，不是 `+53–92 → 3944–3983`；“余 17”实际是 12（按 L225 自己的区间）。`v27:L55` 的 `+53–92` 同样错。差值来自把 routes 的 −19/−24 方向取反。
- 逐文件表 `v27:L224` 又与 `L55/L225` 冲突：L224 写 `model-policy 35–45` 与 `routes 净 −8..−12`，L100 写 `model-policy ~35–50`。按 L224 自己的表：`35–45 + 17–20 + 15–25 + 5–8 + 3–6 + (−5..+8) + 2–4 + (−8..−12)` = **+60–108 → 3951–3999**；若同时取 `L100` 的 50，上界 **4004 > 4000 硬门**——此时“>4000 停下 DCR”会被触发，而正文却声称 3944–3983。
- 实锤依据（源码亲数，非空行）：`platform/routes.ts` 590 非空/605 总行；`feedbackViewOf` 在 `platform/routes.ts:336-347`（12 非空行）、`curator.view` 组装在 `:377-393`（17 非空行），二者移出共 29 行；`routes` 新调用点约 5–10 行 → `−19..−24 → 566–571` 是可信的；因此 L224 的 `−8..−12` 是陈旧残留。`model-policy` 究竟是 35–45 还是 35–50 必须二选一（按 50 且 routes −19..−24：上界 3993，距目标 3995 仅 2 行、距硬门 4000 仅 7 行；按 45：上界 3988，余 12/7）。
- 最小修正：统一 `model-policy` 区间（建议 35–50）；把 L224 routes 改为 `−19..−24`（注明移出 29 行、新增 5–10 行）；重算 L55/L225 为 `+53–97` 或 `+48–97`（取决于 model-policy 取值），并写实际余量；G0-10 仍以 Slice 1 首提交 AST 实跑为准。预算本身在正确口径下仍闭合（3939–3993 ≤ 4000，≤3995 目标在 50 口径下仅剩 2 行），所以这是“账不实/不可复算”，不是确认超支；但按 R73 M1 同类先例，预算声明不实属阻塞。

### M2 · 390 CSS 的首选写法（不限定选择器）会把全站非文本统计值从右对齐改成贴左，必须定死 `.evo-text` 作用域（`v27:L224`）

- 现网事实：`.evo-stat` 是 `display:flex; justify-content:space-between; gap`（`client/styles/pages.css.ts:46`）；值 `.evo-v` 默认 `white-space:nowrap`（`pages.css.ts:57` / `extra.css.ts:96`）；`flex:0 0 auto` 在 `extra.css.ts:122`。**只有 `.evo-v.evo-text` 有 `text-align:right` 与 `white-space:normal`**（`pages.css.ts:58`）。`StatRow` 非 stacked 分支的 DOM 是 `.evo-stat > div(label) + span.evo-v`（`client/ui/primitives/index.tsx:86-100`），**不经过 `.evo-stat-top`**——工作台「上次结果」`Curator.tsx:128-132` 正是非 stacked（无 `stacked` 字段），所以“`.evo-stat-top` nowrap 下仍可收缩”对本次目标行不适用；真正要覆盖的是 `.evo-stat` 行内 `.evo-v` 的 `flex:0 0 auto`。
- 若按 L224 的首选写法 `.evo-stat .evo-v { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }`：所有统计值（Curator「运行次数」、Review、Diagnostics、Memory、Overview 的 stacked 数字等 6 个页面，`<StatRow` 见 Curator:144、Diagnostics:61/104、Memory:51、Overview:58、Review:49）都会 flex-grow 占满剩余空间，但非 `.evo-text` 没有 `text-align:right`，数字会贴到 label 后面而不是卡片右缘——这是全局布局回归，不是只影响 390。只有 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word }` 是安全的最小修正（或同时给所有 `.evo-v` 加 `text-align:right`，但那是更大的行为改动）。
- 最小修正：删掉未限定的第一个候选，只保留 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word }`（可选再允许 `.evo-stat.is-wide .evo-stat-top` 之类，但与本行无关）；G0-15/G0-7 增一条“非 text 统计值对齐不变 + 工作台 390 scrollWidth/末段可见”的断言。

### M3 · 新增的两条工作台用户可见文案只在设计里，COPY-DECK（唯一中文母稿）没有，8 语与动态 key 清单无源（`v27:L137`；`COPY-DECK.md` 全文）

- `v27:L137` 新增：立即整理 toast 中性句 `已跳过模型步骤（白名单）`；`op/reason` 缺失/非法时的兜底 `模型步骤已跳过（白名单限制）`。`COPY-DECK.md` 全文（实测 grep）**没有**这两句；`COPY:3/11/206-207` 自定规则是“唯一中文母稿，任何新增 `t('中文')` 必须逐条进本文件并补齐 8 语、进入静态 key 清单”。
- 现在 `client/models/commands.ts:31-44` 的 `curatorRunDef.outcome` 只在顶层 `skipped` 时中性，白名单 skip 只有 `llm.status='skipped'`，v27 已正确要求识别它并改中性（方向对）；但文案与 8 语来源缺失，G0-11 的“DOM/白话/8 语”和 G0-15 的“COPY-DECK 对齐/动态 key 保护”无权威文本可对；实现者只能自造翻译，违反母稿约束。`COPY:197-198` 也未提 toast。
- 最小修正：在 `COPY-DECK §6` 明确两行：toast 中性句 `已跳过模型步骤（白名单）`（`commands.ts` 专用 key）与工作台兜底 `模型步骤已跳过（白名单限制）`（仅 `llm.status==='skipped'` 且 op/reason 不在 10 条表内时用，永不回退 `llm.message`），并列入动态 key 清单与 G0-11/G0-15 断言。

### M4 · `notice-inject` 的 message id/source 契约仍未写死：`inject` 只回 `{inserted}`、`onInserted()` 无参，无法把同一 `{id,source}` 交给 `noticeEvent('inserted')`（`v27:L81`、`L224`；对照 `rows/review.ts:155-169`、`domain/review/model.ts` `noticeAfter`）

- 现状：`rows/review.ts:155` 生成 `messageId=crypto.randomUUID()`，`:156-163` 构造 `source={kind:'evolution-review', form:'notice', summary}` 注入，并把**同一个 `{id, source}`** 传给 `review.noticeEvent(sessionId,{kind:'inserted',message:{id,source}})`；`domain/review/model.ts` 的 `noticeAfter`：`inserted` 必须 `isReviewNotice(event.message)` 为真，并用 `event.message.id` 记 `messageId`；之后 `claimed/discarded` 靠同一 id 结算窗口（`debt.ts:61-73`、`service.ts:299-306`）。
- v27 把交付拆进 `domain/review/notice-inject.ts`：`inject 回调→{inserted}`、`inserted true→onInserted()（=现有 review.noticeEvent('inserted')）+ack(true)`（L224）；`auto-delivery` deps 只有 `injectNotice` 名字（L81），无签名；全文无 `messageId/randomUUID/{id,source}` 流。若照字面实现，`onInserted()` 拿不到刚注入消息的 id/source，只能靠隐式闭包状态或传空/错 message——`noticeAfter` 不会登记通知窗口，`noticeOutstanding` 可能错误为 false，重复注入风险；G0-13 的“inserted 0/1、与 claimed/discarded 同窗口”无法保证。这是 R73 L5 的未清项，且 v27 的模块拆分使归属更不明确。
- 最小修正（写死其一）：`injectNotice(sessionId, plan): {inserted:true; message:{id:string; source:{kind:'evolution-review';form:'notice';summary?:string}}} | {inserted:false}`；`onInserted(sessionId, message)` → `review.noticeEvent(sessionId,{kind:'inserted',message})`；id 由 rows 的 inject 回调生成一次并同时用于 `agent.inject` 与 `noticeEvent`；或由 domain 生成 `{id,source}` 后传给 `injectNotice` 与 `onInserted`。G0-13 断言 inserted/claimed/discarded 使用同一 id。

## 低（不阻塞；建议同版清掉）

- **L1 · `sweepDeadSessions` 仍只在 G0-13，正文无归属**：`v27:L231` 有“薄 listener 保留调用（1–2 行）”，但正文 listener 规范 L89 只写”audited→feed→turn-end→deliver；不检测/不 claim/不调 noticeEvent“，L224 分项无它，L81 deps 无 `isAlive`。现网调用在 `rows/review.ts:181`（turn-start 时 `review.sweepDeadSessions(id => id===sessionId || agents.get(id)!==undefined)`，`debt.ts:84-92`）。请写进 L89/L224（turn-start 分支或 TTL 回调保留 1–2 行），并保留 G0-13“死会话 book 被清”断言；否则实现者按 L89 会删掉它。
- **L2 · rows `deep-run 包装 5–8` 归属二义仍在**：L89 的分项和（47+18–22+8–12+9–14+10–15+15–25=107–135）不含包装；L224 把 `deep-run 包装` 列进 rows/review；L225 又把 `deep-run 包装 5–8` 列进“其他”。两种读法 total 同为 1407–1457（≤1470），不破门，但请二选一并统一，便于 AST 对账。
- **L3 · `available()` 的 rows 措辞仍不完整**：L107 写“rows 包装每次调用都 `ctx.get('llm')!==undefined`”，而 L110/L224 写 `available=llm!==undefined && streamOf(llm)!==undefined`。现网 `curator-model.ts:17-18` 正是 `streamOf(llm)===undefined` 返回 undefined；若 rows 只判 `llm!==undefined`，非流式 llm 会通过 gate 变成 `MODEL_WHITELIST` skip 而不是旧 `NEEDS_LIVE_SESSION`（R74 L5 原问题）。请把 L107 写明“rows 每次以当前 `ctx.get('llm')` 构造 port 并调用 port.available()（含 streamOf），不缓存”，并在 G0-11 的 nominate/merge 两处都断言非流式。
- **L4 · shared 余量紧且 `V1 2–4` 无落点**：30–48 ≤ 53 的账上界只余 5 行；`curator-summary.ts` 5 个导出（内含 `summaryOf/countsOfSummary/curatorSummaryText`）12–18 行、`contract.ts` 8–14 行（ReviewViewOk/Degraded、WhitelistView/Enable、CuratorViewData、2 条 PARAM_CATALOG）偏乐观。`PARAM_CATALOG` 现于 `shared/contract.ts:150-189`；`V1_PARAMS` 目前并不存在于源码（verify-parity 只有冻结 `C2_PARAMS` `verify-parity.mjs:65`），需写明 V1 常量/类型定义放哪。建议 Slice 1 首提交 AST 实测 shared，若 >2712 按 `>4000 DCR` 同类显式处理，不要临时删注释/挤行。
- **L5 · COPY §5 empty-list 模板仍未对齐**：`COPY:173-174` 仍写 `model=<provider>/<model>`（靠 `:165` 总注“未知写 unknown”），而 `config-invalid/read-error` 用 `model=<provider>/<model or unknown>`；请统一成 `model=<provider>/<model or unknown>` 并写明未知整值写 `unknown`（不写 `unknown/unknown`），与设计 L101 的“model 或 unknown”对齐；G0-11 两工具快照锁定。
- **L6 · 文档卫生残留**：`v27:L236` 标题仍是 `## 6. 仍需注意/未验证（v13）`；`L43` 仍写“发布门槛 §1.4”（实际在 §5 Slice 3 / COPY §8）；请改为 v27/第二十六轮并把发布门引用改到 §5。
- **L7 · `上次结果` 的 `llm` 与 `lastSummary` 来源可能不同步（低，当前 UI 路径不可达）**：`viewPayload` 以 `report(base.reportRunId)` 取 `llm`，而“上次结果”取 `status.lastSummary`；`run.ts:171-172` 里 dry-run 更新 `reportRunId` 但不更新 `lastSummary`，所以一次被白名单跳过的 dry-run 之后，工作台会显示“跳过句 · 上一次真实运行的计数”。当前 CLI `curator run` 与工作台 `curator.run` 都不传 dryRun（`routes.ts:499`、`commands.ts:306`），故暂不可从 UI 触发；G0-11 把 dry-run 列进路径，建议写明 dry-run 不参与“上次结果”拼接（或 viewPayload 仅在 report run 与 lastSummary 对应时给 skip 前缀），并加一条断言。
- **L8 · condense skip 结果的字段形状未写死**：`CuratorLlmReport.op` 已含 `'condense'`（L137），但 L117 只说 condense deny 返回 `skipped/MODEL_WHITELIST+message`，未说是否带 `llm` 及 CLI 输出哪一行；若不带 `llm`，`op:'condense'` 在类型里无载体；若带，写明 `llm:{enabled:true,status:'skipped',code:'MODEL_WHITELIST',message,op:'condense',reason,route?}` 与 `/evolution condense` 的输出路径（现状 `commands.ts:142-153` `formatResult` 取 `message`）。
- **L9 · `onInserted` 抛错语义已对，但应写实现形态**：L224 的“fire-and-forget，错误记录/忽略，不让 ack(false)”方向正确（现网 `rows/review.ts:163` 即 `void ...catch(()=>{})`，随后 `:169` ackDelivery）；建议直接写 `try { void onInserted(...).catch(()=>{}) } catch {}` 或 `queueMicrotask` 包裹，确保同步抛也不跳过 `ack(true)`，G0-13 用“onInserted 同步抛/异步 reject”两例断言 ack(true) 恰一次。

## 实锤（本轮亲核）

1. 哈希/HEAD/预算基线已实跑核对（见上）。
2. `rows/review.ts` 227 非空/234 总行，`1492−227=1265`；`1265+107..135+35..57=1407..1457≤1470`（目标）/`≤1500`（硬），rows 账在“deep-run 归属任一读法”下都成立（L2）；即使 runtime/curator 等上界略超 +7，仍 ≤1464。`domain/review/turn-pipeline.ts` 140–180、`auto-delivery.ts` 90–120 等新模块与现有 `TurnAccumulatorStore`（`domain/review/turn-accumulator-store.ts`）替换关系清楚，`rows/review` 现 `deliver`（~36 行）+ `listener`（~66 行）+ 累加器辅助（~30 行）足以支撑 107–135 的缩减。
3. `domain/review/service.ts` 573 非空/610 总行，+8–12=581–585≤600；`platform/commands.ts` 564 非空，+8=572≤600；`routes.ts` 590→566–571；`maxFile` 为 `vault/vault.ts` 598，均不触 600。
4. rows 抽取方向（domain 纯状态机 + rows 薄 listener；`CondenseService` 独立；`curator-model` 的 `available/complete(route)/completeLegacy`；`shared/model-whitelist` 唯一定义 `ModelRoute/UNKNOWN/ReviewModel`；`context.ts` re-export 同一 `UNKNOWN`）与现网结构吻合，没有把业务逻辑留在 rows，也没有 platform→domain 反向 import；`ctx.on` 的 prepend 在 rc5 Cordis 已核（`vendor/cordis/src/events.ts:318-326` `options.prepend ? 'unshift' : 'push'`），`RowContext` 补可选 `on` 可行（`platform/review-inbox.ts` 已在用 `ctx.on`）。
5. 通知归属：现网 `rows/review.ts:163`（inserted）与 `:233`（inbox claimed/discarded 经 `platform/review-inbox.ts:36-42`）是两路；v27 把 inserted 收敛到 `notice-inject`、feed 仅过滤（`tool-events.ts:407-421` normalized `{kind,data}` 与设计 raw 映射一致），claimed/discarded 唯一 owner 保留 `attachReviewInboxEvents`；ack 失败路径与 `service.ts:310-324` 的 `ackDelivery(false)`（completion one-shot 回滚、cadence 保留）一致，`noticeEvent` 的窗口语义（`service.ts:299-306`、`model.ts noticeAfter`）要求同 id（见 M4）。
6. `available` 的 `streamOf` 谓词已在 L110/L224 写对；`merge-aux` 三例（无 llm / 非流式 / route 读抛错）在 `rows/merge.ts:25-29` + `merge-aux.ts:19-32` 现有 try/catch 下可实现，且已进 G0-7/G0-11；`rows/curator.ts:40-44,66-71` 的现状确认了 v27 要修的“自动 tick 预读在 catch 外”和“每次重建端口不固化”。
7. `reportDegraded` 四态与源码一致：`service.ts:268-282` `report(id)` 对 `id===undefined/''` 返回 null、artifact 缺失/JSON 损坏返回 null；`status()`（`:161-166`）返回 `...state` 含 `reportRunId`；`viewPayload` 用同一 `base.reportRunId` 判定、合法 JSON 缺 llm 不降级可行；dry-run 也写 reportRunId（`run.ts:252`）。`curatorSummaryText/countsOfSummary/summaryOf` 的 shared 化能去掉 `run.ts:139-141` 与 client 的两套计数逻辑，方向正确。
8. C2/V1 账：`PARAM_CATALOG` 99 行（`shared/contract.ts:150-189`）、`C2_PARAMS` 冻结在 `verify-parity.mjs:65`、`EXPECTED_REQUIREMENTS=360`、`C2.params.count=99`、tier 14/39/44/2（`:537-540`）；新增 V1 `V1_PARAMS` 2 项→101、360→362、E3 copy 46、PARAM_CARDS 10（8+2）、config-schema 46 的方向自洽；`verify-parity` 硬编码 360/99/44 的显式 DCR 已列入，非既成机制。V1 常量落点见 L4。
9. 发布硬门（L234、COPY §8）：真实提供方“强轮触发 + 弱轮跳过/写拒”可判定断言、mock 不替代、用户明示豁免才可除外，与用户“真机验收才算过”一致；Slice 3 同 tag 含 host+tools+UI、registry fresh、8 语/390/暗色/读屏/桌面未验明示，无“已保证”虚标。
10. 更多说明（L186/COPY:20）已限定 nominate/`--deep`/learn 不在门控范围、直接改盘/run_code 不在拦截范围，范围声明已收口；空名单命名已改“空名单恢复/关闭”（L152），与“开启中保存空草稿拦截”（L160）分开，前轮歧义已清。

## 替代方案 / 推荐

- **CSS**：不要动所有 `.evo-v`。只对 `.evo-stat .evo-v.evo-text` 放开 grow/shrink（`flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word`）；`.evo-stat` 本身已是 `justify-content:space-between`（`pages.css.ts:46`），无需改 `.evo-stat-top`。在 G0-15 加一条非 text 统计值视觉/对齐不变的回归（可只断言计算样式 `text-align` 或截图对比）。
- **预算**：把 L225 改成“逐文件表是唯一账本，合计由脚本按区间求和”；`model-policy` 统一 35–50；routes 统一 −19..−24；重算后写 `3939–3993`、余量 `7/12`（按 45 则 `3939–3988`、余 `7/12`），并把 `>3995/ >4000` 的减面规则保留。G0-10 实跑是最终裁判。
- **通知契约**：把 `injectNotice`/`onInserted` 写成显式值对象（id/source 由一处生成，两处消费），并让 `notice-inject` 的单元测试与 G0-13 共用同一 `{id,source}` 断言；这比在 rows 里用闭包偷存 lastMessage 干净，也避免同一条 notice 两个真相源。
- **文案与测试**：把两条 toast/兜底句先写进 COPY §6，再在 `client/models/commands.ts` 的 `outcome` 与 `Curator.tsx` 的本地化 helper 共用一个小 `localizeCuratorSkip(llm, t)`（op/reason 10-key + 默认句 + route `unknown`），避免 toast、上次结果、ResultCard 三处各拼一次表。
- **非阻塞优化**：将 `isCuratorLlmAvailable(llm)` 收成 `platform/llm-stream.ts` 或 `curator-model.ts` 的单函数，rows 只传 `ctx.get('llm')`，消除 L107 的口径分叉；`available` 的每次调用自然带上 streamOf 判定。

## 仍成立（独立核对后认可）

- 总体分层：白名单解析/评估/门控在 domain（`snapshot/policy/enable/tool-gate/tool-context/turn-pipeline/auto-delivery/notice-inject/gate/condense`），platform 只做结构适配（`model-policy/view-degrade/curator-model/merge-aux/review-aux/commands/routes`），rows 薄接线，shared 只放类型/摘要/配置账；无双向依赖、无跨行复制、无第二个白名单真相源。
- 单一读解析 `readWhitelist(reader)` + `isReviewActive()` 的 fail-closed 五态（I5）与“active 但缺 review 配置→off、非 readError”区分清晰；G0-9 三探针×写门/curator/auto 覆盖到；`createWhitelistReader` 直接包已构造 `ConfigPort`（不重新 `liveConfigPort`）避免 entries 丢失导致恒 off，方向正确。
- 写门：root `tools/pre-execute` prepend、`exec.name/exec.arguments`、`Error: <reason>`+durable info、`SKILL_ACTIONS` 只读白名单、ALS pinned/UNKNOWN 优先、current/pending 不参与、非受管工具放行，与 rc5 事件/执行体事实一致；unavailable/attach-failed 用抛出 Error 而非静默降级，符合“不静默失败”。
- 审计/未审计与前台边界、非 completed 直接原 turnEnd、off 零副作用、readError 只在 completed 前台 skip、TOCTOU（turnEnd 后重读）与 G0-13/G0-14 矩阵详尽，未发现新的高/中逻辑漏洞。
- `CondenseService` 独立与 `commands.ts` 的 `CondenseLike` 结构接口（不 import domain）符合 R01；`viewPayload()` 上移 domain 减少 routes 组装并去掉 `CuratorStatusData/CuratorViewData` 在 routes 的类型耦合，是正确方向。
- G0-1..15、Slice 1–3、真实模型发布硬门作为最终验收结构完整；在 M1–M4 修完后可作为实现基线。

## 未验证（本轮边界）

- 所有 G0-1..15 均未在真机/实现上运行；预算的最终数字只在实现后由 AST 实跑确认（本轮仅核基线、源码行数与区间可复算性）。
- 390/de/ru 渲染未实际截图；M2 是按 `StatRow` 真实 DOM + CSS 层叠推演（`pages.css.ts:46,57-58`、`extra.css.ts:96,120-122`、`index.tsx:86-100`、`Curator.tsx:128-132`），需真机验证。
- 8 语母语、暗色、读屏、桌面端、真实提供方、fresh profile 目录可见性（G0-5/G0-11）未验。
- 未验证 rc5 宿主上 `ctx.on('tools/pre-execute', …, {prepend:true})` 与 `ctx.effect` 的真实注册/释放行为（只核了 Cordis 源码与现有 `attachToolEvents` 用法）；未验真实 `tools/pre-execute` 的 approval/ask 次序。
- `shared/curator-summary.ts`/`contract.ts` 实际行数是否落在 12–18/8–14 的区间未验证（仅估）。

## 必须修清单（按优先级）

1. **M1**：统一 `model-policy` 35–45/35–50；L224 routes 改 `−19..−24`；重算 L55/L225 的 `+48–97`（或 `+53–97`）与真实余量（`L100/L224/L225/L55`）。
2. **M2**：删掉未限定的 `.evo-stat .evo-v { flex:1 1 auto }`，定死 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word }`；G0-15 加非 text 对齐回归（`v27:L224`）。
3. **M3**：COPY-DECK §6 增加 `已跳过模型步骤（白名单）` 与 `模型步骤已跳过（白名单限制）` 两条（8 语 + 动态 key 清单 + G0-11/G0-15 断言）（`v27:L137`、`COPY-DECK.md`）。
4. **M4**：写死 `injectNotice`/`onInserted` 的 `{id,source}` 契约与生成方，并让 G0-13 断言 inserted/claimed/discarded 同 id（`v27:L81/L224`）。
5. 低项：L1 sweep 写进正文；L2 deep-run 归属统一；L3 `available` rows 委托 `streamOf`；L4 shared/V1 落点与预算实跑；L5 COPY empty-list 模板；L6 文档 v13/§1.4 引用；L7 dry-run 与 `lastSummary` 配对；L8 condense skip 形状；L9 `onInserted` fire-and-forget 的实现形态与两例测试。
