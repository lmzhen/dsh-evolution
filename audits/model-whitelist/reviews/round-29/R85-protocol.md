# R85 · 协议 / 可落地性独立评审（v30，第二十九轮）

- 待审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v30.md`（sha256 `777071d2ee4b0064747b7b9d5b5030f5996cd7ffb26c2719f554a75795a71547`）；配套 `audits/model-whitelist/COPY-DECK.md`（sha256 `3c26803186fc4eb2825310ee06ce4cb5a5110e99192d2d56dc4db20837cbf037`）。两个哈希本轮起止各核一次，一致。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（工作区只有 `audits/` 下文档改动，产品源码无差异）；rc5 干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方式：只读。逐行读 v30/COPY、当前 HEAD 的 `Curator.tsx`、`hooks.tsx`、`client/models/commands.ts`、`client/core/commands.ts`、`client/models/curator.ts`、`Button.tsx`、CSS、`errors.ts`、`contract.ts`、`domain/curator/service.ts|run.ts`、`rows/review.ts`、`platform/` 相关文件，并实跑只读 `verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`。上一轮报告 `reviews/round-28/R82-protocol.md`、`R84-product.md` 与 `REVIEW-ROUND-28.md` 作为待核对材料读过，不引用其中未经本轮源码复核的结论。

## Verdict

**`pass-with-nits`**（高 0 / 中 0 / 低 11）。R82-M1 的顺序主场景已在规范层闭合，v30 未再发现高/中可落地性阻塞；以下低项不阻塞进入实现，但其中 L2/L3/L4/L5/L6/L7 是文档/账目/验证层的实锤残留，建议实现前同批收口，不应被写成“低项已清”。

## 一、R82-M1 修复核验（逐项对照当前源码）

| 规范项 | v30/COPY 位置 | 当前源码（HEAD `7befffaa3`）实锤 | 结论 |
|---|---|---|---|
| 入口“立即整理”先清局部 notice | v30:137、v30:224、COPY:200 | `Curator.tsx:112` 现为内联 `onClick`，只 `void commands.run(...)`，不清 `notice`；`:99` 局部 state 只有 `ok\|error`，`:73` `CuratorActionCtx.setNotice` 同样只有 `ok\|error` | 规范要求明确；实现者必须把 `:112` 改成 `setNotice(null); void commands.run(...)`。**顺序场景可落地** |
| 命令 notice 三态原样透传 | v30:137、v30:224 | `Curator.tsx:124` 现为 `tone === 'error' ? 'error' : 'ok'`，确实会把 `info` 折成 `ok`；`hooks.tsx:124` 已 `showNotice(verdict.noticeTone ?? 'ok', text)` 原样传 `info`；`client/core/commands.ts:6` `NoticeTone='ok'\|'error'\|'info'` | 规范明确、类型已具备；改 `:124` 为透传即可 |
| 局部 state/Ctx 含 `info` | v30:137、v30:224 | `Curator.tsx:99`、`:73` 现仅 `ok\|error`；`hooks.tsx:141` 返回的 `Notice` 已含 `info` | 可落地（局部动作仍只产 `ok`/`error`，放宽类型无害） |
| `:136` 样式/role 三态、`.evo-notice.info` | v30:137、v30:224、COPY:200 | `Curator.tsx:136` 现为 `tone === 'error' ? 'danger' : 'ok'`、`role=alert : status`；`pages.css.ts:69-72` 与 `extra.css.ts:137-140` 现只有 `.warn/.danger/.ok`，无 `.info`；基类 `.evo-notice` 本身中性（surface/line、无 color 覆盖） | 三态映射明确；`.info` 新规则必须保证中性（见 L9 对“声明未写死/仅断言 class”的提醒） |
| `hooks.tsx` 不改、`ok+info+'all-data'` | v30:137、COPY:199 | `hooks.tsx:112-132`：`ok` 分支 `noticeKey` 存在时 `showNotice(noticeTone ?? 'ok', text)` → `onSuccess` → `invalidate(verdict.invalidate)`；`neutral` 在 `:119-122` 提前 return，不走 `onSuccess`。`info` 走 `ok` 分支、`noticeTone:'info'`、`invalidate:'all-data'` 可同时成立 | 成立；`commands.ts` 契约无需改 hooks |
| commands 顺序 `r.skipped→failed>0→llm skipped` | v30:137、v30:224、COPY:199 | `client/models/commands.ts:36-44` 现为 `r.skipped`→`failed.length>0`→`ok`；`r.llm` 是新增字段，`normalizeCuratorRun`（`client/models/curator.ts:36-52`）保留后即可读；`domain/curator/service.ts:376-390,414-428` 的 `run()` 不会给 skip 写顶层 `skipped`（`#skipped` 仅 `#enterRun` 的 paused/interval/active-session/first-run-deferred/already-running 用，`:432`），因此 llm skip 能落到新分支 | 成立；`paused` 等既有 `r.skipped` 不会被误判为白名单 skip |
| G0-11 两例 + 内容断言 | v30:231 | 顺序执行“暂停→（完成）→立即整理 skip”时：入口清局部 → `commands.notice=info` → banner 取 `notice ?? commands.notice` = info；正常成功则命令 `ok` → 绿。按源码推演成立 | **顺序主场景闭合**；并发窄窗残留见 L1，断言盲区见 L9 |
| COPY §6 备注 | COPY:200 | 含 `setNotice(null)` 清局部、三态原样透传、`info` 不折 `ok`、`:136` 三态、先暂停/不再整理/恢复整理→立即整理 skip 中性、正常成功仍 ok | 已写 |

## 二、高 / 中清单

- 高：无。
- 中：无。
- 低：见下（均不构成阻塞；L1 是实现层并发残留，不是 v30 字面主路径缺失）。

## 三、低清单

| ID | 位置 | 发现（本轮亲核） | 最小修正 | 实锤/需验证 |
|---|---|---|---|---|
| L1 | v30:137、v30:224、v30:231；`Curator.tsx:76-78,83-84,89-90,112,124`；`hooks.tsx:137-139`；`Button.tsx:13` | **M1 修复的并发窄窗**：入口 `setNotice(null)` 在点击“立即整理”的瞬间执行；若此时“暂停/不再整理/恢复整理”的 `commands.run` 仍在飞行中（in-flight），该动作的 `onSuccess`（`:77/:83/:89`）及 `await` 后的 `setNotice(ok)`（`:78/:84/:90`）会在入口清空**之后**才落盘；`hooks.tsx:137-139` 把立即整理串行排队，其 `perform` 随后清的是 hook 自己的 `commands.notice`，清不掉已落盘的局部 `ok`。立即整理若被白名单 skip（info），`:124` 仍是局部 `ok` 优先 → 页面显示旧绿“已暂停自动整理。”/“不再整理…”/“恢复整理…”，skip info 不可见。立即整理按钮只在 `commands.busy === 'curator.run:'` 时 `loading`（`:112`），暂停/抑制进行中该按钮仍可点（`Button.tsx:13` 只按自身 `loading` 禁用）。顺序点击（等暂停完成）不受影响，R82 复现路径已闭合；G0-11 两例也未覆盖重叠点击 | 二选一写死：(a) **命令 notice 优先** `noticeText = commands.notice !== null ? { tone: commands.notice.tone, text: commands.notice.text } : notice`（对失败/成功/顺序/重叠都稳）；或 (b) 立即整理按钮 `loading={commands.busy !== null}`（任何命令进行中禁用）。G0-11 补一例“点暂停后不等响应立即点立即整理→最终 banner 为 info、ResultCard 含 skip 句”；不建议只在 `onSuccess` 里清局部（失败路径仍会被旧 ok 盖） | 静态实锤（控制流可推演）；真机时序未验 |
| L2 | v30:224、COPY:200；v30:231 G0-11/G0-15；`client/i18n/catalog/errors.ts:61-62` | **390 的 locale 末段未全稿同步**：G0-11/G0-15 已正确写 `zh 失败 0 / de Fehlgeschlagen 0 / ru Ошибок 0`，但 v30:224 仍写“末段（工作台真实 `失败 0`，无‘个’）完整可见（含 de/ru 长词）”，COPY:200 仍写“长 skip+五项（de/ru）末段 `失败 0` 完整可见”。de/ru 实际由 catalog 渲染为 `Fehlgeschlagen 0` / `Ошибок 0`，不会出现中文 `失败 0`（`errors.ts:61-62` 实锤） | v30:224 与 COPY:200 改成“该语言渲染的末段（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）”；保留 G0 的 locale 断言 | 文本实锤；真机布局未验 |
| L3 | COPY:172-180；v30:101；v30:231 G0-11/G0-3 | **empty-list 模板字面仍未统一**：COPY:172 写“模板统一 `model=<model or unknown>`；整值 `unknown`”，但 COPY:174 skill_manage 仍 `model=<provider>/<model>`；COPY:176/179 memory 的 config-invalid/read-error 仍 `model=<provider>/<model or unknown>`（易读成 `provider/unknown`）。按 COPY:165 的 `<provider>/<model>`=实际模型、未知写 `unknown` 可推出输出，但“逐字模板/快照”仍会漂；G0 未见 empty-list×route 未知快照 | 三选一写死并统一：全部改用 `model=<model or unknown>` 或统一 `<provider>/<model or unknown>` 并在 :165 说明整值 unknown；G0-11/G0-3 补 empty-list×已知/未知快照（unknown 时 `model=unknown`，不写 `unknown/unknown`） | 文本实锤；未真机 |
| L4 | v30:239、v30:240；v30:1,6,271-272；COPY:1 | **文档尾仍有旧版本残留**：v30:239 仍“文案以 COPY-DECK v27 为准”（COPY 现为 v30）；v30:240 仍“第二十七轮 R79/R80/R81 已归档；v29 待第二十八轮全新独立评审”（当前是 v30、第二十九轮候选）。与 v30:1/6/271-272 及 COPY:1 矛盾。R82 L1/R84 L6 指出的正是这两处，v30 只重写了 :268–272，未改 :239–240 | v30:239 改 `COPY-DECK v30`；:240 改“第二十七轮 R79/R80/R81 已归档；第二十八轮 R82/R84 已归档（R83 传输失败）；v30 待第二十九轮全新独立评审；通过前不进入实现” | 文本实锤 |
| L5 | v30:89、v30:224、v30:225 | **deep-run 包装归属仍二义**：v30:224 的 `rows/review.ts 107–135` 括号内仍含“deep-run 包装”，而 v30:225 的“其他 35–57”又列“deep-run 包装 5–8”，v30:89 也单列“rows 包装 5–8”。同一 5–8 行同时落进 `review.ts 107–135` 与“其他 35–57”，AST 分项对账会重复/缺口（总账仍可能落 1407–1457，但分项不可逐项对平） | 二选一：v30:224 删“deep-run 包装”，保留 89/225 的“其他 5–8”；或 225 去掉 5–8，并同步把 224 的 review.ts 改成 112–143、其他改 30–49；全稿只留一种口径 | 文本/算术实锤；实现后 AST 必测 |
| L6 | v30:78、v30:224、v30:231 G0-13；`rows/review.ts:150-169`；`domain/review/service.ts:299` | **onInserted 抛/reject 未进 G0，source 字面未写进规范**：v30:224 要求 `onInserted` fire-and-forget、错误记录/忽略、不让插入成功后因通知异常 ack(false)；但 G0-13 只列“inject 三例：inserted→noticeEvent('inserted')+ack(true) 恰一次；agent 缺失/非函数/抛错→ack(false) 恰一次且不入窗”，没有 onInserted 同步抛/异步 reject 两例。`source` 现网字面为 `{kind:'evolution-review', form:'notice', summary: plan.summary}`（`rows/review.ts:156`），v30 只写“透传同 id/source”，未把该字面写进 `notice-inject` 规范；`noticeEvent` 是 async（`service.ts:299`），若实现把 `onInserted` 放进与 `agent.inject` 同一个 try，同步抛仍可能误走 ack(false) | v30:224 notice-inject 条写死 `source={kind:'evolution-review',form:'notice',summary:plan.summary}` 且 `id` 只生成一次；G0-13 加两例：`onInserted` 同步抛 / 返回 rejected Promise → 仍 ack(true) 恰一次、不 ack(false)、不重复入窗、错误被记录/忽略；另保留现有 inject 三例 | 规范契约已写、探针缺失为实锤；onInserted 实际异常行为需验证 |
| L7 | v30:137、v30:224；`client/models/curator.ts:30,36-52,54-68` | **normalize 的 llm 仅“保留嵌套”未写对象校验**：现有 `normalizeCuratorRun`/`normalizeCurator` 均无 `llm` 字段；v30 要求新增保留，但未写“仅当 `llm` 是普通对象（非 null/非数组）才保留，否则视为缺失”。坏 wire 值（字符串/数字）在 `?.status` 下不会抛，但 `CuratorRunResult.llm?: CuratorLlmReport` 的类型承诺与实际对象不一致，也会让 `llm.op/reason/route` 访问面依赖调用点自觉 | 写死：`llm` 仅当 `typeof llm === 'object' && llm !== null && !Array.isArray(llm)` 时保留（否则省略）；`normalizeCuratorRun`/`normalizeCurator` 各加坏值/缺失用例；G0-11 既有“合法 JSON 缺 llm 不降级”旁补坏 llm 不崩溃/不判 skip | 源码+文本实锤；坏值行为需验证 |
| L8 | v30:137、COPY:200；`client/models/curator.ts:78-86`；v30:231 G0-11 | **“上次结果”的 skip 条件与“无计数”边界未字面写死**：v30/COPY 只对 ResultCard 明写“仅 `llm.status==='skipped'` 显本地化句”；“上次结果”只写单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}` 与“无计数仅 skip 句”，未写条件必须是 `data.llm?.status==='skipped'`，也未定义“无计数”是 `lastSummary` 缺失/`''`、非 `run:` 串，还是 `first-run-deferred`。按当前 `plainCuratorSummary`：`undefined/''→'—'`、`first-run-deferred→t('首次整理稍后开始，无需操作')`、`run:`→五项计数、其他原串回退 | 写明：仅 `data.llm?.status==='skipped'` 时在“上次结果”前置本地化 skip 句；“无计数”定义为 `lastSummary` 缺失/空或 `countsOfSummary` 为 null 且非 `first-run-deferred` 时只显 skip 句、不拼 `—`/首跑句；G0-11 增“skip+无计数”“skip+计数”“非 skip+计数”三例 | 文本/源码实锤；实现后 DOM 需验证 |
| L9 | v30:137、v30:224、v30:231 G0-11；COPY:200；`pages.css.ts:69-72` | **G0-11 对三态只断言 class/文本，未锁 role 与“中性”计算样式；且“八类”实列 9 项**：G0-11 写“非绿 `.evo-notice.info`”，但只查 class 时，即使 `.evo-notice.info` 实际规则误用 accent/绿色也能过；`role=status` 未进 G0-11；`.evo-notice.info` 新 CSS 的声明内容在 v30:137/224 只写“中性 CSS/中性样式”，未像 390 那样给具体 token/规则（基类 `.evo-notice` 已中性，可空规则或显式中性）。另“八类断言”逐项数：toast 文案/非绿/ResultCard 含句/上次结果刷新/无完成句/failed>0 优先/paused 不误判/先暂停→skip info/同前置正常成功 ok = 9 项；R84 L8 已指出计数漂移，v30 从“六类”改“八类”后仍差 1 | 写死 `.evo-notice.info` 的中性声明（或明确“仅加 class，样式继承基类中性”）；G0-11 改为“九类”并断言：`role=status`、class 仅 `evo-notice info`（不含 `ok`/`danger`）、计算色/边框不等于 accent/green（至少不等于 `.evo-notice.ok`）；补 failed>0+skip 时 ResultCard 同时含失败组与本地化 skip 句 | 文本/CSS 实锤；实际 class、颜色、role 需真机 |
| L10 | `REVIEW-ROUND-28.md:16`；R84:44-52；v30:186、COPY:18,20,28,38,144 | **上一轮记录对“低项已清”的表述超出 v30 实际**：`REVIEW-ROUND-28.md:16` 声称 v30“G0-11 加 onInserted 抛/reject/source 形状/`normalize` llm 对象校验”“主路径已补 curator/condense”“文档尾重写”“COPY empty-list 模板统一”；实际 v30 中这些未落（见 L3/L4/L6/L7；COPY:20/186 仍含“tick”“`--deep`/`learn`”，主路径 COPY:18/28/38 未提 curator/condense，COPY:144 findings=0 仍未写 h3/`p` 范围，`待批` 仍未给 8 语成品，COPY:199/200 与 v30:137/224 仍各重复一份 skip 契约）。这些本身是 R84 已判的低项，不改变高/中结论，但“低项已清”不成立 | 修正 REVIEW-ROUND-28 记录，或把上述低项真正补进 v30/COPY 后再写“已清”；至少不要把未落的项写成 v30 修复 | 文本实锤 |
| L11 | COPY:199-200、v30:137、v30:224 | **§6 skip 契约与实现备注各重复两遍**：COPY:199 与 :200、v30:137 与 :224 各写一份 `上次结果`/390/ResultCard/立即整理/两行 CLI；目前两份文字已出现细节漂移（如 locale 措辞只在 G0 更新，COPY:200/224 未跟；onInserted 只在 224 有） | 保留一处为规范源（如 COPY §6 首段），另一处只引用“见上”；或每次同步时列差异清单 | 文本实锤 |

> 计数：高 0、中 0、低 11。L1 是 M1 修复的并发窄窗（顺序主场景已闭合）；L2–L7、L10 是实锤文档/账目/验证残留；L8/L9/L11 是实现前应写死的边界/探针/维护项。均不阻塞实现，建议同批收口。

## 四、实锤 / 需验证

**静态实锤（本轮亲核）**

- M1 主场景：`Curator.tsx:73-74,99,112,124,136` 当前形态与规范要求一一对得上；`hooks.tsx:124` 的 `info` 透传、`:119-122` 的 `neutral` 提前 return、`:137-139` 串行队列与 `Button.tsx:13` 自身 `loading` 才禁用，均实读。
- L1 并发窄窗：`Curator.tsx:76-78,83-84,89-90` 的 `onSuccess`/`await` 后局部 `setNotice(ok)` 与 `:112` 入口清局部、`:124` 局部优先、`hooks.tsx:137-139` 队列顺序，构成可推演时序。
- 390：`pages.css.ts:57-58`（`.evo-stat .evo-v` nowrap 与 `.evo-text` 的 13px/white-space normal/右对齐）、`extra.css.ts:122`（`flex:0 0 auto`，特异性 (0,2,0)）、`pages.css.ts:46`（`.evo-stat` flex/space-between）、`extra.css.ts:184-185`（容器 ≤460 时 `flex-basis:100%`）、`ui/primitives/index.tsx:86-107`（非 stacked 时 `.evo-v.evo-text` 是 `.evo-stat` 直接子级）、`Curator.tsx:131`（`lastResult` 为 `wide:true,text:true`）、`errors.ts:61-62`（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）；新选择器 (0,3,0) 压过 (0,2,0)、只命中带 `.evo-text` 的值、数字 `.evo-v` 仍 `flex:0 0 auto`。**规则自洽；实际 390 渲染需真机。**
- 预算基线：本轮实跑 `verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`：`src.rows 1492/1500`、`src.platform 3891/4000`、`src.shared 2659/2712`、`src.client 8192/10000`、`src.maxFile 598/600`、`fn.ge80 29/30`、`fn.applyRowMax 160/200`、`tests.maxSpec 922/1000`、`scripts 7404/8000`；与 v30:55/225 基线逐项一致。rows `1265+(107..135)+(35..57)=1407..1457`、platform `3891+(+48..+97)=3939..3988` 的算术自洽（L5 的分项归属除外）。
- 契约/状态：`shared/contract.ts:103-111` 当前 `ReviewViewPayload` 为单接口、`CuratorViewData` 无 `reportDegraded/llm`；v30:224 已把 `CuratorViewData.reportDegraded?: true` 与 `CuratorViewData.llm` 列入。`MutationAck` 带索引签名（`contract.ts:143`），`routes.ts:499` 的 `serviceResult` 原样返回 run 结果，`llm` 可透传到 `normalizeCuratorRun`；`run.ts:251` 在 skip 时仍写 `lastSummary=summaryOf(report)`，与“上次结果 `{skip} · {summary}`”一致。`domain/curator/service.ts:432` 证实 `skipped` 仅来自 `#enterRun`，白名单 skip 不会被 `r.skipped` 抢先吞掉。
- notice-inject 现状：`rows/review.ts:150-169` 显示 `messageId` 只生成一次、`source={kind:'evolution-review',form:'notice',summary:plan.summary}`、`noticeEvent` async 调用后 `.catch(()=>{})`、`ackDelivery` 在 finally 后按 `delivered` 调用；v30:224 的抽离映射与 G0-13 的 inject 三例在行为上对得上（onInserted 异常两例除外，见 L6）。
- 文案：两条新句 `模型步骤已跳过（白名单限制）`/`已跳过模型步骤（白名单）` 已在 COPY:186、208 与 v30:137、231 出现；`已跳过模型步骤（白名单）` 为 `commands.notice` key，`hooks.tsx:79` 用 `t(noticeKey)` 渲染，能进 8 语（新增 key 需进 catalog 与静态清单；未验成品）。
- 运行位置草稿：`SettingsPage.tsx:20-33` 现有 `drafts` 为 `Record<string,string>`、`setDraft`/等值删除机制与 v30:162 的 `reviewModeDraft = drafts['reviewMode']!==undefined && drafts['reviewMode']!==whitelistView.reviewMode` 可对接；`COPY:112` 的 off→on 四条件与 G0-7 新增正向不冲突。

**需验证（实现后，不得当作已通过）**

- 顺序“暂停→立即整理 skip”与“同前置正常成功”在真实浏览器/真实 host 下的 toast class、文本、`role`、计算色、ResultCard、上次结果刷新时序；L1 重叠点击是否真会命中（窗口取决于 API 时延）。
- 390px（zh/de/ru）真实换行、末段可见、`scrollWidth<=clientWidth`、数字 `.evo-v` 对齐不变；`.evo-notice.info` 的具体声明与产物。
- `onInserted` 同步抛/异步 reject 时 ack/notice 计数；`source` 实参形状；`normalize` 遇到非对象 llm 的行为。
- G0-11/G0-13/G0-15 全部 DOM/白话断言、8 语 catalog 成品（尤其 `待批`、两句新句、10 条 op×reason）、双行 CLI 输出、failed>0+skip、skip+无计数。
- 改后 AST 预算（本轮只复测了基线）、`--typescript` 与 R01；`rows` 落点是否真的 ≤1470/1500；`shared` 新增 `curator-summary.ts` 是否守住余 53。

## 五、替代 / 更优解（不扩已确认范围）

- **L1（推荐）**：把页面局部动作提示也统一进 `commands.setNotice`，或至少改“命令 notice 优先于局部 notice”（`noticeText = commands.notice ?? localNotice`）。这比“入口清局部”更能覆盖并发/失败路径；若保留入口清局部，则把立即整理在所有命令进行中禁用（`loading={commands.busy !== null}`），并加重叠点击 G0。不要只在 `onSuccess` 清局部（命令失败时旧 ok 会盖 error）。
- **L3**：模板只保留一个占位规则与一个渲染器（`routeLabel(route)` 返回 `provider/model` 或 `unknown`），`COPY:172-180` 全部写成同一形式，再由 G0 快照锁输出；避免“说明统一、字面不统一”。
- **L6/L7**：`notice-inject` 的参数里直接传 `source` 构造器/字面，`onInserted` 在独立 `try/catch` 中调用；`normalize` 复用现有 `rec` 辅助做对象判定，避免各调用点重复兜底。
- **L8/L9**：把“上次结果”的 skip 判断、无计数判断、ResultCard 的 skip 判断抽一个 `skipText(t, llm)`/`isSkipped(llm)` 共用；G0-11 以数据驱动表列全 9 类断言（含 role、计算色、failed 组合），不再用“八类”概数。
- **L4/L5/L10/L11**：文档定一个“唯一版本尾巴 + 单一 skip 规范源 + 单一 deep-run 归属”，其余引用；`REVIEW-ROUND-28` 的修复表以 v30 实际文本为准回填，避免下一轮评审再核对“记录说的修复不存在”。

## 六、仍成立（本轮独立核过，不是引用）

- **R82-M1 顺序主场景闭合**：入口 `setNotice(null)` + 命令 notice 三态透传 + `:136` 三态 + `.evo-notice.info` + `hooks.tsx` 不改 + `commands.ts` 顺序，按当前源码推演可实现；先暂停/不再整理/恢复整理后（等待完成）立即整理 skip 走 info 中性，同前置正常成功走 ok 绿。
- 390 安全选择器与 locale 末段规则（G0-11/G0-15）成立；实际值 de `Fehlgeschlagen 0`、ru `Ошибок 0` 与 `errors.ts:62` 一致（仅 COPY:200/v30:224 的旧措辞未同步，L2）。
- 预算基线（实跑）与 rows/platform 算术成立；`reportDegraded` 已入 contract 清单；G0-7 已补“无草稿 off→on 成功写 mode=true”；两条新句已入 COPY；`reviewModeDraft` 机制保留（`SettingsPage.tsx:20-33` 可对接，G0-7 两负一正）。
- `available`/merge-aux 重构方向与现网 `platform/curator-model.ts:14-22`、`platform/merge-aux.ts:19-31`、`rows/curator.ts:38-44`、`rows/merge.ts:24-29` 结构兼容（`createCuratorModelPort` 恒返回对象后，merge 侧先判 `available()` 再调 `complete` 可行）。
- `onInserted` 透传同 id/source、claimed/discarded 仍归 `attachReviewInboxEvents`→`platform/review-inbox.ts`、feed 0 次 noticeEvent 的职责划分与 `rows/review.ts:150-169,233` 现网不冲突（异常探针见 L6）。

## 七、未验证

- G0-1..15 全部未真机；本轮未跑浏览器、宿主、安装、真实模型；未改任何产品源码。
- 8 语母语/成品（`待批`、两新句、10 条 op×reason、双行 CLI 第二行）、桌面端、暗色、读屏、390/800 实际布局未验。
- `onInserted` 抛/reject、`normalize` 坏 llm、`available()` 非流式/无 live port、merge 三例、TOCTOU、`curried reader`、`liveConfigPort.get` 故障注入等运行期行为未验。
- 改后 AST 预算、`--typescript`、R01 未跑（只复测基线）；外部边界（文件/shell/外部同步旁路、review 模块未激活→off、旧 aux 运行中切模式、diagnostics 不持久、`--deep`/learn/job child 工具面、多 prepend 顺序）仍按 v30:238-239 与 COPY:219 为边界，发布记录尚未产生，不能当成已通过。

## 八、必须修清单

- **高/中必须修：无**（本报告不以“可后置”放行任何高/中项；本轮未发现）。
- **低项建议同批修（不阻塞；按优先级）**：
  1. L1 并发窄窗：命令 notice 优先或立即整理在 `commands.busy !== null` 时禁用 + G0-11 重叠用例。
  2. L2 locale 末段：v30:224、COPY:200 与 G0-11/G0-15 对齐。
  3. L4 文档尾：v30:239-240 改 v30/第二十九轮；L5 deep-run 归属二选一。
  4. L6 写死 `source` 字面 + G0-13 onInserted 抛/reject 两例；L7 normalize llm 对象校验。
  5. L8/L9 写死“上次结果”skip/无计数条件、G0-11 改“九类”并补 role/计算色/failed 组合；L3 模板统一 + empty-list×未知快照。
  6. L10 修正 `REVIEW-ROUND-28.md:16` 的“已清”表述或补齐对应低项；L11 单一 skip 规范源。

## 九、一句话结论

v30 把 R82-M1 的顺序主场景写实了（入口清局部 + 三态透传 + `.evo-notice.info` + hooks/commands 契约全部对得上），G0-11/G0-15 的 locale 断言、G0-7 正向、contract `reportDegraded` 也已落；但 COPY:200/v30:224 的 de/ru 末段措辞、COPY:172-180 的 empty-list 模板、v30:239-240 的旧版本尾巴、224/225 的 deep-run 归属、onInserted/normalize 的验证缺口仍在，且“入口清局部”在“暂停仍在飞行中→立即整理”的重叠点击下会复现旧 ok 盖 info——均属低/并发窄窗，无高/中阻塞，**本透镜 `pass-with-nits`**；补上上述低项后进入实现。
