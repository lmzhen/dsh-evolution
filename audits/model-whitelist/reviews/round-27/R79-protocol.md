# R79 · 协议 / 可落地性独立评审（v28，第二十七轮）

- 评审者：全新上下文独立评审者；只读审查；不认识作者，不引用任何未亲自核过的他人结论（R76/R77/R78 仅作对照清单，以下每条均来自本轮亲读的 v28/COPY 文本与源码）。
- 评审对象（本轮 `Get-FileHash -Algorithm SHA256` 实测）：
  - `MODEL-WHITELIST-DESIGN.v28.md`：`03fb93850eae7e00919953fd347f9616c70d678b10f0eb4456a4a0a3bbc50b69`（与任务给定一致）。
  - `COPY-DECK.md`：`d75cdfde6865db19af5d14c125905da41c05ed615777739e5347fb69e8c7b4f6`（与任务给定一致）。
- 源码基线（`git rev-parse HEAD` 实测）：`D:\dsh\dsh-evolution-1.0` = `7befffaa33622451ac9edf0f679c93e106d8638a`；`D:\dsh\_lab\rc5-source` = `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 方式：`node packages\scripts\verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑 + 逐文件/逐行读 `packages/evolution/src` 与 rc5 源码。未实现、未跑宿主/浏览器/单测/安装/截图；只落盘本文件。

## Verdict

**`changes-required`**（高 0；**中 1**；低 10）。

唯一中阻塞：**R78 M2 的“立即整理”skip→中性 toast 可落地契约在 v28 仍未写入**——`failed>0` 优先级、`CommandOutcome` 的 `status/noticeTone/invalidate`、`hooks.tsx` 的 `onSuccess` 路径、`Curator.tsx` 的 `info` 中性样式、以及对应 G0-11/COPY 断言全部缺失（两份文档全文 grep `failed>0|noticeTone|invalidate|onSuccess|hooks\.tsx|\.info` 为 **0 命中**）。照 v28 现有文字直译，与同段要求的 ResultCard 显示、上次结果刷新、非绿色三者不能同时成立（源码实锤见 M1）。其余 v27 阻塞项（`reviewModeDraft`、platform 预算、`available`、两条新句、390 选择器）本轮已独立核实修好；剩余为低项/文档卫生。

## 一、高 / 中 / 低清单

### 高阻塞

无（纯设计阶段，未发现数据破坏、架构级不可实现或越权写入路径）。

### 中（阻塞，必须改）

#### M1（实锤：静态；R78 M2 原样未修）“立即整理”白名单 skip 的 `CommandOutcome`/Curator tone 契约缺失，三段要求互相打架（`v28:137`、`v28:224`、`COPY:186`、`COPY:199`）

- **v28 实际写了什么**：
  - `v28:137` 仅在长句里写“`client/models/commands.ts` 的“立即整理”toast 识别 `llm.status==='skipped'`→中性 `已跳过模型步骤（白名单）`，不显示绿色“本次整理已完成。””；同一段还要求“`ResultCard` 仅 `llm.status==='skipped'` 显本地化句”“上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(...)}`”。
  - `v28:224` 文件清单只写 `Curator.tsx`（工作台本地化、单行 skip+plain、ResultCard 仅 skip 显句、五组词表统一）、`client/models/commands.ts`（toast 识别 llm skipped）。
  - `COPY:186` 仅收录句子 `已跳过模型步骤（白名单）`（“立即整理”toast 中性提示句；不显示绿色“本次整理已完成。”）；`COPY:199-200` 无 toast 行为契约。
  - **全文（DESIGN+COPY）无**：`failed>0` 优先级、`status:'ok'`、`noticeTone:'info'`、`invalidate:'all-data'`、`onSuccess`、`hooks.tsx`、`info` 映射到中性样式、G0-11 对 toast/ResultCard/刷新/颜色的断言。
- **源码实锤（本轮亲读）**：
  - `client/models/commands.ts:36-44`：`r.skipped!==undefined` → `{status:'neutral', noticeTone:'info', invalidate:null}`；`r.failed.length>0` → `{status:'partial', noticeTone:'error', invalidate:'all-data'}`；否则 → `{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。', invalidate:'all-data'}`。
  - `client/workbench/hooks.tsx:112-132`：`status==='failed'` 走 onFailure；**`status==='neutral'`（:119-122）只 showNotice + doInvalidate 后 `return undefined`，不调用 `onSuccess`**；只有非 failed/非 neutral（:124-131）才 `await invokeHandler(handlers?.onSuccess, result.data)` 并 doInvalidate。
  - `client/workbench/pages/Curator.tsx:112`：`runResult` 只在 `onSuccess` 里 `patchUi({ runResult: normalizeCuratorRun(data) })`；`:124` 把非 error 的 notice tone 一律映射成 `'ok'`；`:136` 把非 error 一律渲染为 `cx('evo-notice', ... ? 'danger' : 'ok')`，即 `info` 也被画成绿色 `.ok`。
  - CSS 实锤：`client/styles/pages.css.ts:69-72` 与 `extra.css.ts:137-140` 只有 `.evo-notice`（基类中性）、`.warn`、`.danger`、`.ok`，**不存在 `.evo-notice.info`**；“Curator 中性 .info”若不写明是复用基类 `.evo-notice` 还是新增 `.info` 规则，实现者无从落地。
- **三种自然实现的后果（与 R78 结论一致，本轮独立核对源码后确认）**：
  1. 照现有 `r.skipped` 写法返回 `status:'neutral'` → `onSuccess` 不执行 → `runResult` 不写 → **ResultCard 的本地化 skip 句永不出现**；`invalidate` 缺省为 `null` → **“上次结果”不刷新**。
  2. 返回 `status:'ok' + noticeTone:'info' + invalidate:'all-data'` 但不改 `Curator.tsx:124/136` → **仍是绿色 `.ok`**，与“中性/不显示绿色”相抵；ResultCard 与刷新可通。
  3. 把 `llm.status==='skipped'` 判断放在 `r.failed.length>0` 之前（`commands.ts` 现顺序是 skipped→failed→ok）→ **skip+failed 时盖掉“本次整理部分完成…”错误**，确定性规则失败被中性句吞掉。
- **为何是中**：“立即整理”是用户点名的主路径反馈；v28 自己同时承诺“中性 toast / ResultCard 显 skip 句 / 上次结果刷新”，但现行框架下没有一个已写死的 `CommandOutcome` 能同时做到。这不是“需真机看效果”的 UI 细节，而是冻结稿缺少唯一实现规范：命令层返回什么、hooks 改不改、Curator 的 tone 映射与 `role=status` 怎么处理、skip 与 failed 谁先，均未定。`G0-11` 也只列 10 组 op×reason/无 llm 优先级/`curator.view.llm`/reportDegraded，**无一条断言 toast 文案与样式、ResultCard 出现、视图刷新、无“本次整理已完成。”**（`v28:231`），实现错了 G0 也抓不到。
- **实锤/需验证**：文本缺失 + 上述 4 处源码为**静态实锤**；toast 实际颜色、ResultCard DOM、刷新后的画面为**需验证**（未跑浏览器）。
- **最小修正（写死 A，推荐）**：
  1. `v28:137`（并同步 `COPY §6` 的说明）写死：`curatorRunDef.outcome` 保持 `r.skipped!==undefined` 首位（已有整理运行/暂停等既有中性态不变），随后 **`r.failed.length>0` → `partial/error/'all-data'`（错误优先）**，再 **`r.llm?.status==='skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`**；`hooks.tsx` 不改（`ok` 分支自然触发 `onSuccess` 与 `invalidate`，ResultCard 与“上次结果”都能刷新）。
  2. `Curator.tsx`：`:124` 保留三态（`error`→`error`，`info`→`info`，`ok`→`ok`）；`:136` 改为 `error`→`danger`、`info`→基类中性 `.evo-notice`（或明确新增 `.evo-notice.info` 并给 token；不要复用 `.ok`），`role=status`；`role=alert` 仅 `error`。把 `Curator.tsx` 与 `extra.css.ts/pages.css.ts` 的这处改动写进 `v28:224` 文件清单。
  3. 缺 `llm`/非 skipped 的兜底写死：**绝不**因 `llm` 缺失而显示白名单句；`llm.status==='skipped'` 才走白名单中性句；`llm` 缺失且 `r.skipped===undefined` 时沿用现有 ok/partial 判定（新宿主路径下 skip 必带 `llm`，此项为防御）；`COPY:186` 补一句该优先级。
  4. `G0-11` 增断言：白名单 skip（无 failed）→ toast 文案 `已跳过模型步骤（白名单）` 且非 `.ok` 绿色、ResultCard 可见且含本地化 skip 句、`上次结果` 变为 skip+计数、无“本次整理已完成。”；skip+failed → 仍报部分失败（`error`）；无 llm/非流式 → 先 `NEEDS_LIVE_SESSION` 不产生该 toast。`G0-15` 静态 key 覆盖含这两句与 `role/tone` 断言。

### 低（不阻塞，建议同批收口；均为实锤除非另标）

| ID | 位置 | 发现（本轮独立核） | 最小修正 |
|---|---|---|---|
| L1 | `v28:224` vs `COPY:199`、`client/models/curator.ts:78-86`、`DESIGN:137/172` | 390 验收示例串仍不一致：`v28:224` 写“末段（如 **`失败 0 个`**）完整可见”，但工作台“上次结果”走 `plainCuratorSummary` 的既有模板 `过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}`（zh 无“个”），实际末段是 **`失败 0`**；`失败 0 个` 只属于 CLI/`curatorSummaryText` 第二行。`COPY:199` 已改对为 `失败 0`，`v28:224` 仍是旧示例；`G0-7` 只写“末段可见”没写串。 | `v28:224` 改 `失败 0`（或“按实际渲染串匹配”）；`G0-7` 明写断言对象为“上次结果”行的实际末段（zh `失败 0`），不要用 CLI 的“个”去断言工作台；de/ru 长词用实际模板渲染串。 |
| L2 | `v28:107` 已修；`v28:231` G0-7 | `reviewModeDraft` 布尔冲突已修（`COPY:112` `=== true`、`COPY:119` 布尔定义、`v28:142/162` 同步）。但 G0-7 只有“**reviewModeDraft×off→on 不写**”与“busy（面板关）×off→on 不写”两条负向，**没有“无运行位置草稿 + 非 busy/refreshing + enable.ok（aux）→ off→on 必须成功写”**的正向断言；字面规则已自洽（no-draft 时 `reviewModeDraft===false`），但回归测试缺正向锁定。 | `G0-7` 补正向一条：无草稿、面板关、`enable.ok`、`reviewMode=aux` → 写 `mode=true` 成功；有不等值草稿被拦；保存/等值/被拒清草稿后可开。 |
| L3 | `v28:89/224/225` | `deep-run` 包装归属仍二义：`v28:89` 与 `v28:225` 把“deep-run 包装 5–8”列在 rows `其他 35–57`；`v28:224` 的 `rows/review.ts 107–135` 括号内又写“含…deep-run 包装”。两种读法总数都不超门：按 225 读（其他含包装）= 1265+107..135+35..57 = **1407–1457**；按 224 读（包装并入 review，其他去掉包装 30–49）= 1265+112..143+30..49 = **1407–1457**；但 AST 对账时 224 的分项会和总数对不上。 | 二选一并三处统一（建议：包装属 `rows/review.ts`，则 224 的 107–135 改成 112–143、225 的“其他”去掉 deep-run 包装；或 224 删“deep-run 包装”、保留 89/225 口径）。 |
| L4 | `COPY:172-174` vs `COPY:176-180`、`v28:101` | empty-list 未知模型已加总则（`COPY:172`：“整值 `model=unknown`，不写 `unknown/unknown`；模板用 `<model or unknown>`”），但 **memory/skill_manage 两条模板（`COPY:173-174`）字面仍是 `model=<provider>/<model>`**，与同一 bullet 的括号说明及 config-invalid/read-error 的 `<provider>/<model or unknown>` 不一致；on-empty 先于 route 判定，model 确实可能未知。规则可解读（未知→整值 `unknown`），但“逐字模板”下仍可能照模板写坏。 | 把 `COPY:173-174` 改成 `model=<provider>/<model or unknown>`（未知时整值 `model=unknown`）；`G0-11` 补 empty-list×未知 model 快照。 |
| L5 | `v28:78/224`、`v28:231` G0-13、`rows/review.ts:155-169` | `inserted` 契约已收敛：`injectNotice(...)→{inserted:true,message:{id,source}} | {inserted:false}`、`onInserted(sessionId,message)` 透传、message id 只生成一次、fire-and-forget、ack(true)/ack(false) 恰一次、G0-13“inserted→noticeEvent('inserted')+ack(true) 恰一次；agent 缺失/非函数/抛错→ack(false) 恰一次”，方向正确。剩余：① `source` 的**字面形状**未写死（现网 `rows/review.ts:156` 为 `{kind:'evolution-review', form:'notice', summary: plan.summary}`，`noticeAfter`/`isReviewNotice` 依赖它；G0-13 只写“透传同 id/source”）；② G0-13 未列“`onInserted` 同步抛/异步 reject → 仍 ack(true) 恰一次、不重入窗”两例。 | 在 `v28:224` 写死 `source:{kind:'evolution-review',form:'notice',summary?:string}` 及唯一生成点（inject 回调生成一次并同时给 `agent.inject` 与返回值，或 domain 生成后传入）；`G0-13` 补 onInserted 同步抛/异步 reject 两例与 inserted/claimed/discarded 同 id 断言。 |
| L6 | `v28:231` G0-11；`domain/curator/service.ts:339-350`（R78 L6 未清） | G0-11 仍只写“自动真实 timer 启用 llmReview”，未写自动 tick 首跑 `first-run-deferred` 只 seed 不 `#nominate`/gate，需 seed/注入时钟才能作为 gate 证据；`合法 JSON 缺 llm 不 reportDegraded` 只在正文/COPY 行为句，G0-11/G0-12 探针未显式断言。 | G0-11 写死 seed/注入时钟、把 `first-run-deferred` 单列为非 gate 证据；补“合法 JSON 缺 llm 不降级”断言。 |
| L7 | `COPY:18/28/38` vs `COPY:32`、`COPY:20`（R78 L1 部分未清） | `reviewEnabled` hint（`COPY:32`）已补“（自动整理另由整理设置控制）”；但主路径三处（子节说明 `COPY:18`、开关 hint `COPY:28`、`当前效果` `COPY:38`）仍只说自动复核+插件工具写入，未提 curator/condense 模型步骤也受名单限制（仅折叠“更多说明” `COPY:20` 有）。 | 在 `当前效果`（或子节说明）补半句“自动整理和手动压缩技能里用模型挑选或改写的步骤也只用名单内模型”；8 语同步。 |
| L8 | `v28:175`、`COPY:52`、`COPY:144`（R78 L4/L5 未清） | ① `v28:175` “Section `白名单模式已关闭`（坏条目中性提示）”仍像独立 key，但 COPY 无独立 `白名单模式已关闭`（只有开关值 `已关闭` 与 `白名单模式已关闭。模型白名单配置无效…`）；② `COPY:144` 仍未写死 `findings=0` 时只换 `h3` 还是整块（现网 `Review.tsx:52-58` 是 `h3`+`p` 引导）。 | 二选一：Section off 直接用 COPY:52 坏名单中性句+开关值，删独立引用，或 COPY 增独立 key+8 语；`COPY:144` 写明只换 `h3` 并保留 `p`（或明确删），G0-12 断言 `role=status`/文案。 |
| L9 | `v28:236/239/240/269`（R78 L7 部分未清） | 标题 `## 6. 仍需注意/未验证` 已去 `(v13)`、`v28:43` 已改“发布门槛 §5 Slice 3、§8”；但 `v28:239` 仍写“文案以 **COPY-DECK v27** 为准”、`v28:240` 仍写“v27 待第二十六轮全新独立评审”、`v28:269` 仍写“本文件 v27 = 第二十五轮全部阻塞修复稿；配套 `COPY-DECK.md` v27；第二十六轮见 `REVIEW-ROUND-26.md`”。 | 改为 v28/第二十七轮/round-27/`REVIEW-ROUND-26.md` 已归档。 |
| L10 | `v28:72/128/224`、`shared/contract.ts:111` | `CuratorViewData` 的 wire 增量只写了“`.llm` 用 `CuratorLlmReport`”，未在同一处列出行为句依赖的 `reportDegraded?: true`（`v28:73/128/137`、`normalizeCurator` 透传均要求该字段；现网 `shared/contract.ts:111` 仅 `{status,suppressed}`）；`v28:72` “rows 一行 `safeReviewView(() => review.view())` 后包 whitelist”的 `rows` 归属可读作 `rows/review.ts` 的 `view: () => review.view()`（现网 `rows/review.ts:119`，与 `rows/review` 预算“TTL/view 9–14”一致），但措辞建议明确写“rows/review.ts 提供的 `view` 包装”，避免被误读成 `platform/routes.ts` 调 domain（违反 R01）。 | `shared/contract.ts` 条补 `CuratorViewData.reportDegraded?: true`；`v28:72` 写明包装点在 `rows/review.ts`（routes `review.view` 不改）。 |

> 注：R78 L12（`待批` 8 语成品/`合并` 语义）属实现前母语审校，无新增文本变化，维持“需验证/低”，不计入本轮设计缺陷。

## 二、本轮逐项核对结论（对应任务 1–6）

1. **`reviewModeDraft` 与 G0-7**：规则已修——`COPY:112` 冻结 `off→on 在 refreshing || busy || reviewModeDraft === true || dirty 时阻止`（并注明“boolean，不写 `!== undefined`”）；`COPY:119` 定义 `reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== whitelistView.reviewMode`；`v28:142` 同步 `=== true`；`v28:162` 定义一致。`!== undefined` 守卫全文已无。**实锤已修**；G0-7 正向断言缺失见 L2。空名单恢复/关闭与开启中空草稿保存拦截两条路径：`v28:149-152`（`count===0&&invalidCount===0`：modeOn true→`关闭白名单模式？` 仅关模式；false→禁用+`没有可清空的模型。`；null→仅 `set mode=false`；与 panelOpen/草稿无关；成功后关面板/清草稿）与 `v28:160`（modeOn true 且规范化 draft 空→不调用 mutate、`至少保留一个模型；或先关闭白名单模式。`、`保留我的选择` 同拦截）互不混用；`COPY:55-59/61/111` 一致；G0-7“reset 六条+panelOpen 空×三模式（true 仅关/false 禁用旁注/null 仅关）+closed/修复态可用+refreshing 冻结”覆盖。**实锤一致**。

2. **platform 预算**：本机实跑 `verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` → `scanner=typescript-ast`、**PASS**；基线 `platform 3891/4000`（余 109）、`shared 2659/2712`（余 53）、`domain 18928/30000`、`rows 1492/1500`、`client 8192/10000`、`maxFile 598/600`（`vault/vault.ts`）、`fn.ge80 29/30`、`fn.over100 0`、`applyRowMax 160/200`、`tests.maxSpec 922/1000`、`scripts 7404/8000`，与 `v28:55/225` 一致。源码亲数：`platform/routes.ts` **590 非空/605 总行**；`feedbackViewOf` 在 `:336-347`（12 非空行）、`curator.view` 在 `:377-394`（18 非空行），移出共 30 行，新增 import/`feedbackDegraded` 组装/`viewPayload()` 调用约 6–10 行 → `routes` 566–571 可信且偏保守。逐文件净增：`model-policy 35–45`（全文唯一，无 35–50 残留）+ `view-degrade 17–20` + `curator-model 15–25` + `merge-aux 5–8` + `review-aux 3–6` + `commands −5..+8` + `config-schema 2–4` + `routes −19..−24`；**独立取极值**：min = 35+17+15+5+3−5+2−24 = **+48 → 3939**；max = 45+20+25+8+6+8+4−19 = **+97 → 3988**；`≤4000` 余 **12**；`>3995 或 >4000` 的减面只在不跨 shared 下进行、**仍 >4000 停下 DCR**；`G0-10` 明写 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑 + R01（`shared` 不 import domain、`commands` 只 shared、`deep-run` 不 import jobs、`runDeep` 注入）。`viewPayload` 上移 `domain/curator/service.ts`（~20–30）、`routes.ts` 只调 `svc.viewPayload()` 且不 import domain 类型、`platform/view-degrade.ts` 含 `feedbackViewOf` 迁入；`rows/review` 的 `view` 包装在 rows 内用 `safeReviewView`（`v28:72/89/224`），不违反 R01。**实锤已修；预算为预测，首提交须 AST 回写**（`shared` 余 53、`fn.ge80` 29/30 仍紧，需 G0-10 实测）。

3. **`available` / 非流式 / merge**：`v28:107` 改为唯一式 `llm!==undefined && streamOf(llm)!==undefined`（不读 config；rows 包装每次调用 `ctx.get('llm')` 并同判 `streamOf`，惰性不缓存）；`v28:110/224` 同式；`v28:116` `#nominate` 先 `model===undefined || !model.available()` → 既有 `NEEDS_LIVE_SESSION`/unavailable（gate 前）；`v28:117` condense 同；`v28:110` `merge-aux`/`rows/merge` 先 `if(!model.available()) return undefined`；merge 三例（无 llm/非流式/route 读抛错）进 `G0-7` 与 `v28:137` G0-11 尾。现网对照：`platform/curator-model.ts:14-22` 现以 `streamOf(llm)===undefined` 判 undefined、读 `curatorProvider/curatorModel` 缺/空回落默认；`rows/curator.ts:38-44` 每次 `createCuratorModelPort(host.config, ctx.get('llm'))`；`rows/merge.ts:24-29` 以 `createMergeAuxModelPort(...)!==undefined` 判 available；`platform/merge-aux.ts:19-48` 现有 `try` 包住 `complete`（`readGovernanceRoute` 放 try 内后调 `complete(input,route)` 可被既有 catch 成 `{ok:false}`，route 读抛错不误报可用）。“v27 只探测 llm”冲突已无。**实锤已修**；非流式/route 读抛错行为待 G0 注入验证。

4. **两条新句 / 390**：`模型步骤已跳过（白名单限制）` 与 `已跳过模型步骤（白名单）` 均进 `COPY:186`（“**新增用户可见句（必须逐条进 8 语 catalog）**”，含条件与 route=`unknown`），`COPY:199-200` 定义工作台兜底/本地化与 toast，`COPY:203` “文案 key 进 catalog 8 语与静态 key 测试”，`COPY:209` 动态 key 清单含 curator skipped；`v28:137` 引用同句。**实锤已进 COPY**；其行为断言缺失并入 M1。390 冻结为 **只作用于 `.evo-stat .evo-v.evo-text`**：`flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right`（`v28:224`、`COPY:200`），非 text 的 `.evo-v` 仍 `flex:0 0 auto`/右对齐、不改；源码核：`pages.css.ts:46`（`.evo-stat` flex/space-between）、`:57-58`（`.evo-v` nowrap；只有 `.evo-v.evo-text` 有 `white-space:normal;text-align:right`）；`extra.css.ts:87,96,120,122`（`.evo-v` nowrap + `flex:0 0 auto`）；`Curator.tsx:128-132` 的“上次结果”是 `.evo-stat` 直接子级 `.evo-v.evo-text`（无 `stacked`，不经 `.evo-stat-top`）；新规则特异性 0,3,0 > 0,2,0，无论放 `pages.css.ts:58` 还是 `extra.css.ts:122` 之后都覆盖 `flex:0 0 auto`，且 `text-align:right` 与既有 `pages:58` 同值；数字 `.evo-v` 不 grow、`text-align` 默认（靠右由 space-between 保持）不变。**选择器与对齐结论实锤正确**；真实 390/de/ru 渲染与 `scrollWidth` 需 G0-7/G0-15 实测。示例串残留见 L1。

5. **立即整理 / notice-inject**：toast 契约缺失见 **M1**。`notice-inject` 侧已写死到可落地：`injectNotice(...)→{inserted:true,message:{id,source}} | {inserted:false}`、message id 只生成一次、inserted true→`onInserted(sessionId,message)` 透传（=`review.noticeEvent('inserted')`）+ack(true) 恰一次、fire-and-forget 错误记录/忽略不让通知异常 ack(false)、inject false/throw→无事件+ack(false) 恰一次（`v28:224`）；`v28:78` 写入 `inserted` 由 `notice-inject` 调 `onInserted(sessionId,message)`、claimed/discarded 唯一 owner 仍为 `attachReviewInboxEvents→review-inbox.ts→noticeEvent`、feed 0 次；`G0-13` 列 insert 三例（inserted→noticeEvent+ack(true) 恰一次；agent 缺失/非函数/抛错→ack(false) 恰一次且不入窗）、inbox claimed/discarded 各 1、onInserted 同 id/source、无重复。现网 `rows/review.ts:155-169` 确为同一 `messageId`+`source={kind:'evolution-review',form:'notice',summary}` 同时进 `agent.inject` 与 `noticeEvent('inserted')`，`rows/review.ts:189-191,233` 为 inbox 两路；方向与现网一致、可实现。`source` 字面形状与 onInserted 抛错测试见 L5。

6. **sweep / deep-run / empty-list / 主路径 / hint / 文档**：`sweepDeadSessions` 已写入正文 `v28:89`（薄 listener“保留现有 `sweepDeadSessions` 1–2 行调用”）与 `G0-13`（`review.sweepDeadSessions 在薄 listener 保留调用（1–2 行）`），与现网 `rows/review.ts:181` turn-start 调用吻合；`v28:89` 还写 `runDeep` 14 迁 `domain/review/deep-run.ts` 20–30（runner 注入、不 import jobs；rows 包装 5–8）。deep-run 归属二义见 L3。empty-list 见 L4。主路径/hint 见 L7。文档卫生见 L9。`hint` 修复已核（`COPY:32` 新增“（自动整理另由整理设置控制）”）。未发现其余新增的高/中可落地性阻塞；`I1–I8`、`evaluateDelivery`、gate 真值表、`whitelistFailureReason`、`attach-failed` 抛错→`runtime.ts:143` 未注册→`inactive` 的路径（`rows/runtime.ts:142-148` 的 catch 记录 `runtime.apply-failed` 后 rethrow，路由未注册）与源码一致。

## 三、替代 / 更优解

1. **M1 用 `ok + info + 'all-data'`，不要 `neutral`**：保留 `onSuccess`（ResultCard 与 `lastSummary` 刷新都靠它）与 hooks 不动；只改 `curatorRunDef.outcome` 的 SKIP 分支和 `Curator.tsx` 的 tone 映射（`info`→基类 `.evo-notice` 中性/`role=status`，`error`→`.danger`）。把 `localizeCuratorSkip(llm, t)`（10-key + 通用句 + route `unknown`）做成 client 单函数，供 toast、`上次结果`、ResultCard 三处共用，避免三套映射漂移——这是比重写 `hooks.tsx` 或给 `CommandOutcome` 加新 status 更小的改动。
2. **390 验收用“实际渲染串匹配”**：从 `plainCuratorSummary` 的当前模板取实际串（zh `失败 0`），不要在设计示例里混入 CLI 的 `失败 0 个`；断言“末段可见 + `scrollWidth<=clientWidth` + 非 text `.evo-v` 的 `flexGrow==='0'`/对齐截图对照”。
3. **`notice-inject` 单一事实源**：`message` 对象由注入回调生成一次并返回，`onInserted` 只透传；`source` 字面形状写进设计；G0-13 共用同一 `{id,source}` 断言。比 rows 闭包偷存 lastMessage 干净，也满足 `noticeAfter` 的 `isReviewNotice`。
4. **预算**：把 `v28:225` 的逐文件区间做成唯一账本，`G0-10` 首提交实跑回填；`routes` 566–571 若有偏差以实测为准，`>3995/>4000` 的减面/DCR 规则保留；不要为压行删注释/挤行。
5. **文档卫生一次清**：`v28:239/240/269`、L1/L3/L4/L8 都是文字级改动，同一提交收口，避免下一轮再被当阻塞/低项反复计。

## 四、仍成立（本轮独立核过，不是引用他人结论）

- 哈希、HEAD、`verify-budget` 实跑（`typescript-ast`，PASS）与全部基线数值；`rows 1492−227=1265`（`rows/review.ts` 227 非空/234 总行实测）、`domain/review/service.ts` 573 非空/610 总行、`platform/commands.ts` 564 非空、`shared/contract.ts` 242 非空、`rows/curator.ts` 74 非空；`rows = 1265 + 107..135 + 35..57 = 1407..1457 ≤1470`（两种 deep-run 读法总数同）；`domain/review/service.ts` +8–12 ≤600；`commands` +8 ≤600；`shared` 子账 30–48 ≤53。**实锤**。
- `rows/runtime.ts:62` 的 try、`:73` `ctx.provide('evolution',host)`、`:143` `registerEvolutionRoutes`、`:145-149` catch 记录 `runtime.apply-failed` 后 rethrow；attach 放 provide 前、抛错→路由未注册→`inactive` 与 `attach-failed` 可观察性可实现。**实锤**。
- `rows/review.ts:116-123` 提供 `evolutionReview`（`view: () => review.view()`）、`:155-169` 注入同 id/source、`:181` sweep、`:233` inbox owner、`:230-232` `attachToolEvents`→薄 listener，与 v28 的 rows 归属与预算自洽。**实锤**。
- `platform/curator-model.ts:14-22`、`rows/curator.ts:38-44,66-75`、`rows/merge.ts:24-29`、`platform/merge-aux.ts:19-48` 与 v28 的 `available/complete(route)/completeLegacy/readGovernanceRoute`、自动 tick 把 `readCuratorSettings`+`svc.run()` 一起包进 try/catch（现网预读在 catch 外，`:66-71`）等修复方向一致。**实锤**。
- `domain/curator/service.ts:268-282`（`report()` null/坏 JSON 返回 null）、`:365-370`（`run()` 先 `#settings()`）、`:286-321`（`#nominate` 现有 `NEEDS_LIVE_SESSION` 与 try/catch）、`:379-390`（llm 构造）、`:405-428`（report/run 返回形状）、`client/models/curator.ts:78-86`、`client/models/commands.ts:36-44`、`hooks.tsx:112-132`、`Curator.tsx:112-136`；`reportDegraded` 四态、`lastSummary` 机器串、`curatorSummaryText`/`plainCuratorSummary` 分流与 v28 文字自洽。**实锤**。
- 空名单恢复/关闭 vs 空草稿保存拦截、`modeOn` 三态、`reviewModeDraft === true`、`available` 唯一式、390 安全选择器、`notice-inject` 同 id 方向、`sweepDeadSessions` 正文归属、`--deep`/learn/nominate 不在门控（`commands.ts:248-258,304-306`）、发布硬门（真实模型不发布除非用户明示豁免并记录、同 tag host+tools+UI、registry 新装 fresh profile、不移动 0.78.0）均保持收敛。**实锤（文本/源码）**。

## 五、需验证 / 未验证（不得当成已通过）

- 本评审只读：除 `verify-budget` 外未运行任何测试/构建/宿主/浏览器/真实模型；G0-1..15 全部未执行，不能据此认定通过。
- M1：`Curator.tsx` tone/`.evo-notice` 中性样式、hooks `onSuccess` 触发、`invalidate` 后 `上次结果` 更新、ResultCard DOM、skip+failed 合并场景均需实现后冒烟/G0-11 断言，本报告仅静态推演（源码为实锤，渲染未跑）。
- platform/rows/shared 的区间为设计预测；`routes` 566–571、`model-policy 35–45`、`shared` 30–48、`fn.ge80` 29/30 须 `G0-10` 首提交 AST 实跑回写；不可用预测当门禁结果。
- `available` 非流式/route 读抛错、merge 无 llm 三例、`onInserted` 同步抛/异步 reject、TOCTOU、`inject` 三例均需 G0-7/G0-11/G0-13 注入验证。
- 390/de/ru 长词实际渲染、`scrollWidth`、非 text 数字对齐（Overview/Review/Memory/Diagnostics/Curator 对照）、暗色、读屏、桌面端、8 语母语、`待批` 8 语与 `合并` 语义均未验证。
- 发布级：真实提供方强轮触发+弱轮跳过/写拒、rc5 全矩阵、registry 新装 fresh profile、同 tag 内容断言、G0-5/7/8/11 回写均未执行；本报告不背书发布。
- 外部边界（文件/shell/外部同步旁路、review 未激活→off、旧 aux 运行中切模式不半途终止、diagnostics 不持久、`--deep`/learn/job child 工具面、多 prepend 加载顺序只核到 rc5 源码未真机）在设计正文 `v28:238-239` 与 COPY §8 有写，发布记录尚未产生。

## 六、必须修清单

1. **M1（中，必须）**：`v28:137` / `v28:224` / `COPY §6` 写死“立即整理”白名单 skip 的 `CommandOutcome`：`r.skipped!==undefined` 既有态保留 → `r.failed.length>0` 先 `partial/error/'all-data'` → `r.llm?.status==='skipped'` 时 `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`Curator.tsx:124/136` 保留三态并把 `info` 渲染为中性（基类 `.evo-notice` 或新增 `.info`，`role=status`）；`hooks.tsx` 不改（`onSuccess` 自然执行 → ResultCard、刷新）；补 `llm` 缺失兜底优先级；`G0-11` 增 toast 文案/非绿、ResultCard 可见、上次结果刷新、无“本次整理已完成。”、skip+failed 报 partial、无 llm/非流式不产 toast 六类断言；`COPY:186` 补行为注记。
2. **建议同批清（低，不单独阻塞）**：L1 `v28:224` 示例改真实 `失败 0`；L2 G0-7 补无草稿 off→on 成功写；L3 deep-run 归属三处统一；L4 `COPY:173-174` 模板改 `<provider>/<model or unknown>`；L5 写死 `source` 字面形状 + onInserted 抛错/同 id 断言；L6 G0-11 补 first-run seed/缺 llm 断言；L7 主路径补 curator/condense 半句；L8 Section off key/findings=0 范围；L9 `v28:239/240/269` v27→v28/round-27 引用；L10 `CuratorViewData.reportDegraded` 进 contract 条、`v28:72` 写明 rows/review 包装点。

## 七、一句话结论

v28 已把 v27 的五项阻塞全部修实：`reviewModeDraft === true` 与布尔定义、platform 预算 +48–97→3939–3988（余 12，AST 基线本轮实跑 PASS）、`available=llm && streamOf`、两条新句进 COPY、390 只作用于 `.evo-stat .evo-v.evo-text`；空名单/空草稿、sweep、notice-inject 同 id 方向也自洽。但 **R78 M2 的立即整理 toast 契约整段没有落进 v28**（`failed>0`、`status ok+info+invalidate all-data`、`Curator.tsx` 中性 tone、`onSuccess`、G0-11 断言全部缺失），照字面实现必与 ResultCard/刷新/非绿色相抵，属中阻塞。**本轮 `changes-required`，不通过；修完 M1（并建议同批清 L1–L10）升版后重拉三位全新评审。**
