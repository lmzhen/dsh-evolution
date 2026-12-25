# R82 · 协议 / 可落地性独立评审（v29，第二十八轮）

- 评审者：全新独立评审（协议 / 可落地性透镜）。只读；未实现、未跑宿主 / 浏览器 / 安装；未修改任何其它文件。
- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v29.md`（sha256 `a92b4004423475456af4016936e32f5b5861a78018f61a3ceea34eafb345a64c`，本轮亲算一致）；`COPY-DECK.md`（sha256 `aacc668bf44411653fd545b8253e659753cc86e6217b2af60969180af6fcf83a`，本轮亲算一致）。
- 源码基线（本轮亲核）：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 干净源 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 说明：只读调用 `verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 做基线复测；不引用任何未在本轮亲读的他人结论。

## Verdict

**`changes-required`**（高 **0**；中 **1**；低 **7**）。

唯一中阻塞：**v29 把“立即整理 skip → 中性 `.evo-notice.info` toast”的命令层 / hooks / 渲染三态写死了，但没有处理 `Curator.tsx` 的两个 notice 来源（页面局部 `notice` 与 `commands.notice`）的优先级**——`Curator.tsx:124` 是 `notice ?? commands.notice`，`:112` 的“立即整理”入口又不清理页面局部 `notice`；用户只要先点过暂停 / 恢复 / 不再整理 / 恢复整理，之后的“立即整理”skip 仍显示旧的绿色 `.evo-notice.ok`（如“已暂停自动整理。”），v29 承诺的 info skip toast 在该常见状态不可达。G0-11 现有断言在“无局部 notice”的干净页面会通过，抓不到此路径。

## 一、高 / 中 / 低清单

### 高阻塞

无。

### 中（阻塞，必须改）

#### M1（静态实锤）`Curator.tsx` 两条 notice 来源的优先级未定义：“立即整理”skip 的中性 toast 会被旧局部 ok notice 覆盖（v29:137、v29:224、COPY:199/200；源码 `Curator.tsx:73,77-90,99,112,124,136`、`hooks.tsx:76-79,107-132`）

- **v29 写了什么**：
  - v29:137 / v29:224 / COPY:199-200：`curatorRunDef.outcome` 顺序 `r.skipped`→`failed>0` 先 `partial/error/'all-data'`→`r.llm?.status==='skipped'`→`{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`hooks.tsx` 不改；`Curator.tsx` 保留三态 `error→danger`、`info→.evo-notice.info` 中性/`role=status`、`ok→.evo-notice.ok`；新增 `.evo-notice.info` CSS；G0-11 断言 toast 文案/非绿/ResultCard/刷新/无“本次整理已完成。”/failed 优先/paused 不误判。
  - **v29 与 COPY 全文没有**：`setNotice`、`noticeText`、`commands.notice`、页面局部 notice 的清空或优先级、“立即整理入口先清局部 notice”之类的规则（本轮逐词搜索确认；相关行只有 137/224/231 与 COPY 186/199/200）。
- **源码实锤（本轮逐行亲读）**：
  1. `client/workbench/pages/Curator.tsx:99`：页面局部 `const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)`；`:73` 的 `CuratorActionCtx.setNotice` 同样只有 `ok | error`。
  2. `Curator.tsx:74-91`：`togglePauseAction` / `suppressAction` / `unsuppressAction` 成功后都 `setNotice({ tone: 'ok', text: … })`（如“已暂停自动整理。”“不再整理「x」。”）；`setNotice(null)` 只在这些动作自己的开头调用。
  3. `Curator.tsx:112`：“立即整理”`onClick={() => { void commands.run(curatorRunDef, {}, { onSuccess: (data) => { patchUi({ runResult: normalizeCuratorRun(data) }) } }) }}`——**没有 `setNotice(null)`**，也没有任何清除局部 notice 的路径。
  4. `Curator.tsx:124`：`const noticeText = notice ?? (commands.notice === null ? null : { tone: commands.notice.tone === 'error' ? 'error' as const : 'ok' as const, text: commands.notice.text })`——**页面局部 `notice` 先于命令 `commands.notice`**；且命令 tone 的非 error 一律折叠成 `ok`。
  5. `Curator.tsx:136`：`className={cx('evo-notice', noticeText.tone === 'error' ? 'danger' : 'ok')} role={… ? 'alert' : 'status'}`——只渲染 `noticeText` 这一条。
  6. `hooks.tsx:76-79`：每次 `run()` 开头 `setNotice(null)`（只清 hook 自己的 `commands.notice`），不出结果不写局部 state；`:124-131`：`status==='ok'` 时 `showNotice(noticeTone ?? 'ok', text)` 把命令 notice 置为 `{tone:'info', text:'已跳过模型步骤（白名单）'}`，再 `onSuccess`、`doInvalidate('all-data')`。
- **可复现时序（纯静态推演，均可由上面行号确定）**：
  1. 打开“自动整理”页 → 点“暂停自动整理” → 局部 `notice = {tone:'ok', text:'已暂停自动整理。'}`；`commands.notice` 为空（`curatorPause = simple(...)` 无 `outcome`，`:71`）。
  2. 白名单 on、当前弱模型 → 点“立即整理” → `curatorRunDef.outcome` 按 v29 返回 `status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'`。
  3. `hooks.tsx` 把 `commands.notice = {tone:'info', text:'已跳过模型步骤（白名单）'}`；`onSuccess` 写 `runResult`；`invalidate('all-data')` 刷新视图。
  4. 渲染：`noticeText = notice ?? …` 取到仍是 `{tone:'ok', text:'已暂停自动整理。'}` → 画成 **`.evo-notice.ok` 绿色**，skip info 句**不显示**。
  - 结果：ResultCard 可见（含本地化 skip 句）、`上次结果` 会刷新（这两项成立）；但 v29 写死的“toast 文案=`已跳过模型步骤（白名单）`”“非绿 `.evo-notice.info`”不成立。且局部 notice 一旦置上不会被“立即整理”清除，之后每次“立即整理”的 toast（skip 或既有成功）都被这行旧提示盖住，直到再次点某个局部动作。
  - 同类前置：不再整理 / 恢复整理（`:80-91`）后同样发生；先“立即整理”（命令 notice）再暂停则无碍，因为暂停开头 `setNotice(null)` 清局部、hooks 又清命令 notice。因此问题精确在“**局部 notice 已存在 → 命令 notice 产生**”这一方向。
- **为什么是中（不是低/审美）**：
  - “立即整理”是用户点名的主路径反馈；v29 本轮修的正是该主路径的 skip 反馈契约，R79/R80/R81 上一轮的唯一中阻塞即此项。
  - 这不是“需真机看效果”的细节：是确定性控制流（`??` + 未清 state），实现者按 v29 字面只改 `commands.ts`、`Curator.tsx:124/136` 与 CSS，就会保留 `notice ?? commands.notice` 与 `:112` 不清局部 notice 的现状，缺陷必然存在。
  - G0-11 的现有断言（toast 文案/非绿/ResultCard/刷新/无完成句/failed 优先/paused 不误判）如果从干净页面起手会全绿，**测试抓不到**；这正是“冻结稿缺少唯一实现规范、G0 抓不到”的中阻塞范式。
  - 属于“两根 notice 线 + 旧绿色覆盖新中性”的既有双写；若不在本次把优先级定死，新白名单反馈会继承该屎山并产生误导性的绿色提示（用户以为暂停提示就是全部反馈 / 以为整理未发生或已完成）。
- **最小修正（写死 A，推荐）**：
  1. 在 v29:137 / v29:224 与 COPY §6 写明**单一 banner 优先级**：推荐“**立即整理入口 `Curator.tsx:112` 先 `setNotice(null)` 清页面局部 notice**（每次点立即整理都以本次命令结果为准），`noticeText` 保留 `notice ?? commandNotice`”；或反向统一为“命令 notice 优先于局部 notice”（`noticeText = commands.notice !== null ? {tone: commands.notice.tone, text: commands.notice.text} : notice`）。二选一写死，不要只写“保留三态”。
  2. 写明 `Curator.tsx` 三态要覆盖**两处映射**：`:124` 的 `commands.notice.tone` **原样透传** `error | info | ok`（不得再把非 error 折成 ok）；`:136` 的 className/role 映射 `error→danger+alert`、`info→info+status`、`ok→ok+status`；局部 `notice` state 与 `CuratorActionCtx.setNotice` 的类型改为 `NoticeTone`（`client/core/commands.ts:6` 已有 `'info'`）或明确局部仍只用 ok/error、仅命令 notice 三态透传（两种都可编译，写死一种）。
  3. `G0-11` 增断言（至少两例）：
     - 先点“暂停自动整理”（或“不再整理”/“恢复整理”）产生局部 ok notice → 再点“立即整理”白名单 skip → 页面 banner 为 `.evo-notice.info`（不得含 `ok`/`danger` 类）、文案=`已跳过模型步骤（白名单）`、无“已暂停自动整理。”/“本次整理已完成。”残留；ResultCard 可见且含本地化 skip 句；`上次结果` 已刷新。
     - 同一前置下“立即整理”正常成功 → 仍显示既有 `.evo-notice.ok`“本次整理已完成。”，即清局部 notice 不破坏既有成功 toast。
  4. COPY:186 旁补一句实现备注：toast 用 `.evo-notice.info` 中性且**本次命令结果覆盖页面旧局部提示**；8 语目录本身不需新增句子（仍两条新句）。
- **替代 / 更优解**：长期最优是把页面局部动作提示也统一进 `commands.setNotice`（一条 notice 状态、一个渲染点，彻底消除 `notice ?? commands.notice` 双源）；但该改动面比“入口 `setNotice(null)` + 三态透传”大，若本版不重构，至少把“立即整理以本次命令结果为准”写死并由 G0-11 锁定。不要用“status neutral + 改 hooks 调 onSuccess”方案（多改框架且 R79 已论证不优）。
- **实锤 / 需验证**：文本缺失 + 上述 6 处源码行为为**静态实锤**；实现后 toast 的实际 class / 颜色 / DOM、局部 notice 清除后的画面为**需验证**（未跑浏览器）。

### 低（不阻塞；建议同批收口；除注明外均为静态实锤）

| ID | 位置 | 发现（本轮亲核） | 最小修正 |
|---|---|---|---|
| L1 | v29:239、v29:268、v29:5 | 文档尾已基本升到 v29/第二十八轮（L1 标题、L6、L240、L269 均正确；L269 写“第二十八轮见 REVIEW-ROUND-28.md”），但 **L239 仍写“文案以 COPY-DECK v27 为准”**（COPY-DECK.md 现为 v29，L6/L269 亦写 v29）；**L268 把第二十六/二十七轮两条用字面 `\n` 粘在同一行**；L5 历史从 v10 直接跳到 v27（可顺手补全）。 | L239 改 `COPY-DECK v29`；L268 拆成三行；可选补全 L5 历史。 |
| L2 | v29:89/224/225 | deep-run 包装归属仍二义（R79 L3 未清）：v29:224 的 `rows/review.ts 107–135` 括号内仍写“含…**deep-run 包装**”，而 v29:89 与 v29:225 把“**deep-run 包装 5–8**”列在 rows“其他 35–57”（13–15+0–5+12–18+5–8+0–3+5–8=35–57）。两种读法各自总账都可能落到 1407–1457，但 AST 分项对账时 224 与 225 会互相重复/缺口。 | 二选一：224 删“deep-run 包装”，保留 89/225 口径（最省事）；或 225“其他”去掉 5–8 并调整 89/224 的 rows/review 为 112–143、“其他”30–49。 |
| L3 | COPY:165/172-174；v29:101 | empty-list 规则与模板字面仍不齐（R79 L4 未清）：COPY:172 写“模板统一 `model=<model or unknown>`”，但 173–174 两条模板字面仍是 `model=<provider>/<model>`（config-invalid/read-error 用 `<provider>/<model or unknown>`）。按 COPY:165 占位规则（`<provider>/<model>` 未知时写 `unknown`），渲染输出一致（`model=unknown`），功能无歧义；但“逐字模板/快照”在 empty-list×未知 model 时易写坏。 | 173–174 改为 `model=<provider>/<model or unknown>`；G0-11 补 empty-list×未知 model 快照（整值 `unknown`，不写 `unknown/unknown`）。 |
| L4 | COPY:200、v29:224/231；`client/i18n/catalog/errors.ts:61-62` | 390 验收串混语言：COPY:200 写“长 skip+五项（**de/ru**）末段 `失败 0` 完整可见”，但 de/ru 的摘要实际按 catalog 渲染为 `… · Fehlgeschlagen 0` / `… · Ошибок 0`（errors.ts:62），不会出现中文 `失败 0`。v29:224/G0-11 的 `失败 0` 应理解为 zh 实际串。 | COPY:200 改成“zh 末段 `失败 0`（无“个”）；de/ru 用各自 catalog 的末段串”；G0-11/G0-15 断言“按当前语言实际渲染串末段可见 + `scrollWidth<=clientWidth`”。 |
| L5 | v29:224、COPY:199/200；`shared/contract.ts:111`；v29:231 G0-13 | ① `shared/contract.ts` 清单仍未显式列 `CuratorViewData.reportDegraded?: true`（现网 `shared/contract.ts:111` 只有 `{status;suppressed}`），而 v29:128/137、COPY:142/199 行为依赖该 wire 字段与 `normalizeCurator` 透传（R79 L10 未清）。② G0-13 已写 inserted 0/1、onInserted 透传同 id/source、`inject 三例`，但未列“`onInserted` 同步抛 / 异步 reject → 仍 ack(true) 恰一次、不重复入窗”（R79 L5② 未清）；v29:224 也仍未写 `source` 字面形状（现网 `rows/review.ts:156` 为 `{kind:'evolution-review',form:'notice',summary:plan.summary}`，`isReviewNotice`/`noticeAfter` 依赖）。 | ① v29:224 的 shared/contract 条写 `CuratorViewData.{llm?: CuratorLlmReport; reportDegraded?: true}` 与 `normalizeCurator` 透传；② G0-13 补 onInserted 抛/reject 两例；在 224 的 notice-inject 条写死 `source` 形状。 |
| L6 | v29:231 G0-7 | 只写两条负向（busy（面板关）×off→on、reviewModeDraft×off→on 不写），仍无“无草稿、非 busy/refreshing、面板关、`enable.ok===true`（aux）→ off→on 必须成功写 mode=true”的正向断言（R79 L2 未清）。规则本身自洽（COPY:112）。 | G0-7 补该正向一条，并保留“有不等值草稿 / reviewModeDraft===true / busy 时被拦”。 |
| L7 | v29:175、COPY:52；v29:137（`normalize` 保留 llm 的校验） | ① v29:175 “Section `白名单模式已关闭`（坏条目中性提示）”仍像独立 key，但 COPY 只有完整句 COPY:52 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`（R79 L8① 未清）。② `normalizeCuratorRun`/`normalizeCurator` 只写“保留 llm”，未写只接受对象（`typeof llm === 'object' && llm !== null`）；`CuratorRunResult` 为 `readonly` typed，wire 坏值原样进视图虽不会让 `?.status` 抛（非对象读数安全），但类型上与 `CuratorLlmReport` 不符。 | ① 175 直接引用 COPY:52 句（或删独立引用）；② 写明 `llm` 仅当对象时保留，否则缺失；`op/reason` 仍由 Curator 兜底（COPY:186/200 已有）。 |

> 另记两个不计入阻塞的观察：v29:137 的“基类 `.evo-notice.info` 中性”措辞略绕（实际是新增 `.evo-notice.info` 规则，`.evo-notice` 基类本就是中性 surface/line）；G0-11 称“六类断言”而实际列了 7 项（toast 文案/非绿/ResultCard/刷新/无完成句/failed 优先/paused 不误判）——均不影响落地，编辑时可顺手统一。

## 二、本轮逐项核对结论（对应任务 1–4）

### 1. 立即整理契约（v29:137/224、COPY §6、G0-11/15）

| 核对点 | 源码事实（本轮亲读） | v29 写法 | 结论 |
|---|---|---|---|
| `curatorRunDef.outcome` 顺序 | `commands.ts:38-43`：`r.skipped!==undefined`→`neutral/info/(CURATOR_SKIP_KEYS)/null`；`r.failed.length>0`→`partial/error/'本次整理部分完成，有技能没有处理成功；详情见结果。'/'all-data'`；否则 `ok/ok/'本次整理已完成。'/'all-data'` | v29:137/224、COPY:199：`r.skipped`→`failed>0` 先 `partial/error/'all-data'`→`r.llm?.status==='skipped'`→`ok/info/'已跳过模型步骤（白名单）'/'all-data'`；`llm` 缺失不判 skip、回既有路径；`paused` 等既有 `r.skipped` 不误判 | **已写死、可落地**。注意 `partial/error/'all-data'` 是“status/noticeTone/invalidate”的压缩记法，`CommandOutcome.status` 里没有 `'error'`（`core/commands.ts:9-17`），实现时按现有 `:42` 原样复用即可。 |
| `hooks.tsx` 不改 | `hooks.tsx:112-132`：`failed`→onFailure；`neutral`→showNotice+doInvalidate+`return undefined`（不 onSuccess）；`ok`/`partial`→showNotice(noticeTone ?? 'ok') + `onSuccess` + `doInvalidate(verdict.invalidate ?? def.invalidate)`；`:124` 只在 `noticeKey!==undefined` 时 showNotice；`:76-79` showNotice 接受 `NoticeTone`（含 `info`）；`core/commands.ts:6` 已定义 `NoticeTone='ok'|'error'|'info'` | v29:137/224：`hooks.tsx` 不改（status ok 调 onSuccess 并刷新） | **成立**。`ok+info+'all-data'` 确实同时触发 info notice、onSuccess、全量失效；不需要改 hooks。 |
| `normalizeCuratorRun`/`CuratorRunResult` 保留 llm | 现网 `CuratorRunResult`（`models/curator.ts:4-13`）无 `llm`；`normalizeCuratorRun`（`:36-52`）只取 skipped/message/runId/stale/archived/pending/consolidated/failed，丢弃 `record.llm`；`MutationAck` 有 `[key:string]:unknown`（`shared/contract.ts:143`）；服务端 `run()` 在 `llm!==undefined` 时已把 `llm` 放进返回对象（`domain/curator/service.ts:426`），`routes.ts:499` 的 `serviceResult` 是 `return result as MutationAck` 透传（本轮核过 helper），故 wire 上 `llm` 已存在 | v29:137/224：`normalizeCuratorRun`/`CuratorRunResult` 保留 `llm`；`normalizeCurator` 透传 `llm`/`reportDegraded` | **可落地**；client 只需在 normalizer 里读 `record.llm` 并加入结果，无路由类型阻塞（`serviceResult` 透传）。建议补对象校验（L7）。 |
| `Curator.tsx` 三态 | `:99` 局部 notice 仅 ok/error；`:124` 把 `commands.notice.tone` 的 info 折成 ok；`:136` 非 error 一律 `.evo-notice.ok` | v29:137/224：error→danger、info→`.evo-notice.info` 中性/`role=status`、ok→`.evo-notice.ok` | **渲染映射可落地；但两源优先级未写死 → M1**。另注意 `:124` 必须透传 info，仅改 `:136` 不够；局部 state 类型/`:73` 需同步。 |
| CSS | `pages.css.ts:69-72` 与 `extra.css.ts:137-140`：`.evo-notice`（surface+line，无 color）、`.warn`、`.danger`、`.ok`；**无 `.evo-notice.info`**；`client/styles/index.ts:8` 将 `pagesCss`、`extraCss` 都拼进 CSS | v29:137/224：新增 `.evo-notice.info` 中性 CSS；`extra.css.ts`/`pages.css.ts` 都列入文件清单 | **可落地**。两文件都是同一套 `.evo-notice` 规则且按 pages→extra 拼接；把规则加到其中一处（或两处同文）均可，建议写死加在哪一处以免漂移（非阻塞）。基类本身即中性；`.info` 显式写成 `border-color: var(--evo-line); background: var(--evo-surface); color: var(--evo-ink)` 并与基类一致即可。 |
| G0-11 | 现网无对应断言；v29:231 已增：`立即整理 skip 六类断言：toast 文案/非绿 .evo-notice.info/ResultCard 可见/上次结果刷新/无“本次整理已完成。”/failed>0 优先/paused 不误判`；另含 390 末段/首跑 first-run-deferred/合法 JSON 缺 llm 不降级 | 与 v29:137 契约一致 | **gaps：缺“先有局部 notice 再立即整理”前置用例与“清局部后正常成功仍 ok”回归例 → M1**；其余覆盖充分。 |
| COPY 同步 | COPY:186 两新句必须 8 语：`模型步骤已跳过（白名单限制）`、`已跳过模型步骤（白名单）`；COPY:199-200 写死 outcome/hooks/ResultCard/刷新/两行 CLI/390；COPY:203 key 进 catalog；COPY:208 §2–§6 全部 key（含“两行 CLI 第二行、本地化 skip 10 条”） | — | **已同步**（除 M1 的实现备注与 COPY 的 de/ru 末段措辞 L4）。 |

### 2. 390 与安全选择器

- **选择器实锤**：`pages.css.ts:58` 现有 `.evo-stat .evo-v.evo-text { font-size:13px; white-space:normal; text-align:right; line-height:1.35 }`（无 flex/min-width/wrap）；`extra.css.ts:122` `.evo-stat .evo-v { flex:0 0 auto }`（2 个类，特异性 (0,2,0)）。新规则 `.evo-stat .evo-v.evo-text` 是 (0,3,0)，**无论放在 pages 还是 extra 都压过 `flex:0 0 auto`**；`flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right` 与现有 `white-space:normal` 合成后可换行、可收缩；**只命中带 `.evo-text` 的文本值**，数字 `.evo-v`（如 `运行次数` 的 `{n} 次`）仍 `flex:0 0 auto` 右对齐。
- **DOM 结构实锤**：`ui/primitives/index.tsx:86-107` 的 `StatRow` 非 stacked 时输出 `<div class="evo-stat …"><div><div class="evo-k">label</div></div><span class="evo-v evo-text">value</span></div>`——`.evo-v.evo-text` 是 `.evo-stat` 的**直接子级**，不经 `.evo-stat-top`。`Curator.tsx:131` 的 `上次结果` 项即 `{ key:'lastResult', wide:true, text:true }`，满足新规则。全站其他 `.evo-v.evo-text` 也会变可换行，属同一语义（次级文本），无副作用。
- **真实 `失败 0`**：`plainCuratorSummary`（`models/curator.ts:78-86`）实际模板是 `t('过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}', …)`，zh 末段 **`失败 0`**（无“个”）；`失败 0 个` 只出现在 CLI `curatorSummaryText` 第二行（CLI 形态），v29:224 已改口“工作台真实 `失败 0`，无‘个’”，G0-11/G0-15 已列入。**R79 L1 的工作台示例已闭合**；仅 COPY:200 的 de/ru 措辞见 L4。
- **G0-11/15 与 COPY**：G0-11 有 `390 末段 失败 0 可见/非 text 数字对齐不变/scrollWidth`；G0-15 有 `工作台 390 末段可见/非 text 对齐/scrollWidth`；COPY:200 有“长 skip+五项（de/ru）末段 `失败 0` 完整可见、scrollWidth 不超；非 text 数字 `.evo-v` 仍 `flex:0 0 auto`/右对齐”。覆盖完整，但 **真实换行/末段完整/scrollWidth=0 需实现后在 390px 实测**（未跑浏览器）。

### 3. 预算、低项、文档

- **基线复测（本轮实跑）**：`verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 结果：`src.shared 2659/2712`、`src.platform 3891/4000`、`src.rows 1492/1500`、`src.client 8192/10000`、`fn.ge80 29/30`、`fn.applyRowMax 160/200`、`tests.maxSpec 922/1000`、`scripts 7404/8000`、`src.maxFile 598/600`——与 v29:55/225 的基线逐项一致。
- **rows 账**：`1265 + (107..135) + (35..57) = 1407..1457`；其他分项 `runtime 13–15 + curator 0–5 + curator-wiring 12–18 + row-kit 5–8 + merge 0–3 + deep-run 包装 5–8` 下界 13+0+12+5+0+5=35、上界 15+5+18+8+3+8=57；≤1470 目标、≤1500 硬门；>1470 停 DCR 减面写明。**算术与门限自洽**（归属二义见 L2）。
- **platform 账**：`3891 + (35..45 + 17..20 + 15..25 + 5..8 + 3..6 + (−5..+8) + 2..4 + (−24..−19))`：下界 35+17+15+5+3−5+2−24=48，上界 45+20+25+8+6+8+4−19=97 → **3939–3988**，余 12；极值取法正确（下界取 routes −24、上界取 −19）；`createReviewPorts` 98→≤100、`routes.ts` 566–571≤600、`domain/review/service.ts` 573+8..12≤600；>3995 优先减面、仍 >4000 停 DCR 写明。**自洽**。
- **shared/domain/client**：shared 30–48≤53；domain 各新文件上界合计 20+60+45+60+35+25+180+120+25+25+30+12+30+120+50=837 ≪ 11072；client +~110–140 catalog + ~700–1000 ≤1808；与门限相符。
- **deep-run**：现网 `rows/review.ts:102-115` 恰 14 行（`runDeep`），依赖 `runSessionJob, SessionJobOptions`（`jobs/session-job.ts`，`:5/:15`）；v29 的“迁 `domain/review/deep-run.ts` 20–30、runner 注入、不 import jobs、rows 包装 5–8”在结构上可落地（domain 自持 options/outcome 形状，rows 注入 `(kind,input,opts)=>runSessionJob(jobs,kind,input,opts)` 即可）；归属记账歧义见 L2（非阻塞）。
- **`onInserted`**：现网 `rows/review.ts:150-169` 生成一次 `messageId` 与 `source={kind:'evolution-review',form:'notice',summary:plan.summary}`，`agent.inject` 后 `void review.noticeEvent(sessionId,{kind:'inserted',message:{id:messageId,source}}).catch(()=>{})`，再 `ackDelivery(…, delivered)`；`NoticeEventKind`（`domain/review/model.ts:121`）与 `service.noticeEvent` 的 `message:{id, source?}`（`domain/review/service.ts:299`）形状一致。v29 的 `injectNotice→{inserted:true,message:{id,source}}|{inserted:false}`、id 只生成一次、inserted 才 `onInserted` 透传、fire-and-forget 且不因通知异常 ack(false)、ack(true)/ack(false) 恰一次，与现网等价且可落地；`claimed/discarded` 仍由 `attachReviewInboxEvents`（`rows/review.ts:233`）→`platform/review-inbox.ts` 唯一 owner，无重叠。G0-13 已写 inserted 0/1、同 id/source、三例 inject；仅 onInserted 抛/reject 两例与 source 字面形状未写（L5）。
- **empty-list**：见 L3（规则可落地，字面占位不一致）。
- **两条新句 8 语**：COPY:186 明确“必须逐条进 8 语 catalog”，COPY:208 “逐条收录本文件 §2–§6 全部中文 key…（含…两行 CLI 第二行、本地化 skip 10 条…）”，G0-15 “含 `待批` 独立 key、两行第二行、**两句新文案**、工作台 390…”。`待批` 作为独立 key 当前 catalog 无 `t('待批')` 调用（现有只有整句模板里的“待批 {pending}”与 pages 表里的分隔项），属新增独立 key 合理；`合并`/`过期`/`归档`/`失败` 现有 catalog 有独立 key（`合并` 已被 `models/skills.ts:90` 使用）。**覆盖成立**。
- **文档尾**：L1 标题 v29、L6 COPY v29、L240 “第二十七轮 R79/R80/R81 已归档；v29 待第二十八轮”、L269 “本文件 v29…配套 COPY-DECK.md v29；第二十八轮见 REVIEW-ROUND-28.md”均正确；遗留 L239 `COPY-DECK v27` 与 L268 字面 `\n` 见 L1。
- **COPY v29**：COPY:1 标 v29；与 v29:6/L269 一致。

### 4. 其它高/中可落地性

- 未发现新引入的架构/协议硬阻塞：`curator.run` 的 `llm` wire 透传已核（上面 1）；`available=llm!==undefined && streamOf(llm)!==undefined` 与 `platform/curator-model.ts:11,17`（`streamOf` 来自 `llm-stream.ts`，现网已在用）一致（本轮未重跑其流式判定全逻辑）；`rows/curator.ts:66-71` 现网 `readCuratorSettings(host.config)` 确在 `setInterval` 回调内、无 try/catch（同步抛会逸出），v29:138 已写“把 `readCuratorSettings` 与 `svc.run()` 一起包在 try/catch 内（含同步抛）”，修复点找得对。
- 除 M1 外，没有第二个中/高项；低项 L1–L7 均不阻塞。

## 三、仍成立（本轮独立核过，不是引用他人结论）

- 预算基线（shared/platform/rows/client/fn.ge80/applyRowMax/tests.maxSpec/scripts/maxFile）实跑一致；rows/platform/shared/domain/client 增量预测算术自洽且各有减退面规则。
- 390 安全选择器：`.evo-stat .evo-v.evo-text` 特异性 (0,3,0) 压过 `extra.css.ts:122` 的 (0,2,0)，只影响文本值；`上次结果` 为 `.evo-stat` 直接子级 `.evo-v.evo-text`（`StatRow` 非 stacked 分支）。
- 工作台真实末段为 `失败 0`（zh），`失败 0 个` 仅属 CLI/`curatorSummaryText`；v29:224、G0-11、COPY:200 主串已对齐。
- 立即整理 `ok+info+'all-data'` 经 `hooks.tsx` 现有分支可同时做到 info notice、onSuccess（ResultCard）、all-data 刷新；`hooks.tsx` 无需改。
- `curator.run` 服务端返回对象已带 `llm` 且路由 `serviceResult` 透传；`normalizeCuratorRun`/`CuratorRunResult` 保留 `llm` 无类型/路由阻塞。
- `r.skipped→failed>0→llm skip` 顺序与现有 `r.skipped` 既有语义（含 `paused` 不误判）兼容；skip+failed 不会吞部分失败错误。
- notice-inject 的 `{id,source}` 一次生成、`onInserted` 透传、fire-and-forget、ack 恰一次与现网 `rows/review.ts:150-169` 行为一致；`claimed/discarded` 唯一 owner 不变。
- deep-run 14 行现网事实、`SessionJobOptions` 归属 jobs、domain 注入 runner 后不 import jobs 可行。
- 两条新句与 `待批` 独立 key、两行 CLI 第二行均进 COPY §6/§7.2 与 G0-15；文档尾（除 L239/L268）已升 v29/第二十八轮。

## 四、替代 / 更优解

1. **M1（推荐先做小修）**：`Curator.tsx:112` 的立即整理 `onClick` 先 `setNotice(null)`，并保留 `notice ?? commands.notice`（命令结果覆盖旧局部提示）+ `:124` 三态透传 + `:136` 三态样式；G0-11 加“先暂停/不再整理再立即整理”与“正常成功仍 ok”两例。**长期**再把页面局部动作提示也迁到 `commands.setNotice`（单源），但不必在本次白名单特性里顺手大改；前提是本次写死“立即整理以本次命令结果为准”。
2. **390 验收用“实际渲染串”**：zh 断言末段 `失败 0`；de/ru 从 `plainCuratorSummary` 当前语言模板取末段（如 `Fehlgeschlagen 0`/`Ошибок 0`），同时断言 `.evo-v.evo-text` 可收缩换行、`scrollWidth<=clientWidth`、非 text `.evo-v` 的 `flexGrow==='0'`。不要拿中文 `失败 0` 去断言 de/ru 页面。
3. **M1 不要选 neutral+改 hooks**：`status:'neutral'` 不触发 `onSuccess` 且要改框架；`ok+info+all-data` 是现行框架已支持的最小路径（与 R79 方案一致，本轮亲核 hooks 成立）。
4. **契约书写位置**：v29 的 L137/L224 是超长单行（l137 约 2.2k 字符），建议把“立即整理 toast 契约”在 L224 拆成独立 bullet 或指向 COPY §6 的唯一小节，减少下一轮漏读。

## 五、未验证 / 需验证（不得当成已通过）

- **需验证（实现后）**：`.evo-notice.info` 实际渲染颜色/class 与 `role=status`；局部 notice 清除后立即整理 skip 的真实 toast 文案/非绿/ResultCard/上次结果刷新；skip+failed 合并；390px zh/de/ru 真实末段可见与 `scrollWidth`、非 text 数字对齐；`.evo-notice.info` 加在 pages 还是 extra 的实际产物；G0-11/G0-15 全部真机断言。
- **未验证**：G0-1..15 全部未真机；真实宿主、真实模型（发布硬门）、桌面端、8 语母语、暗色、读屏；`available`/`streamOf` 非流式分支真机；`onInserted` 同步抛/异步 reject 实际行为；post-change AST 预算（本轮只复测了基线，改后需 `--typescript` 重跑并 R01）；`ReviewViewPayload` 判别式、`safeReviewView`、curator 报告降级等其它透镜项未在本报告重审。
- **外部边界**：文件/shell/run_code/脚本/外部同步旁路、review 模块未激活→off、旧 aux 运行中切模式不半途终止、diagnostics 不持久、`--deep`/learn/job child 工具面、多 prepend 加载顺序（最低 rc5 源证）——仍在 v29:238-239 与 COPY §8 有边界声明，但发布记录尚未产生，不能当成已通过。

## 六、必须修清单

1. **M1（中，必须，阻塞通过）**：在 v29:137、v29:224 与 COPY §6 写死 `Curator.tsx` 两条 notice 来源的优先级：立即整理入口（`Curator.tsx:112`）以本次命令结果为准（`setNotice(null)` 清局部，或命令 notice 优先）；`:124` 三态原样透传 `info`、`:136` 三态样式/role；局部 state 类型与 `CuratorActionCtx` 同步；G0-11 增“先暂停/不再整理/恢复整理 → 立即整理 skip”与“同前置正常成功仍 ok”两例。零改代码不可放行（否则按字面实现必现旧绿色提示覆盖 skip toast，G0-11 干净页面还会误绿）。
2. **低项（建议同批清，不单独阻塞，也不因“可后置”被忽略）**：L1 文档尾 v27/字面 `\n`；L2 deep-run 归属统一；L3 empty-list 模板占位统一 + unknown 快照；L4 de/ru 末段串措辞；L5 `reportDegraded` wire 字段显式化 + onInserted 抛/reject 断言 + `source` 字面形状；L6 G0-7 正向 off→on 成功写；L7 Section off 独立 key 引用与 `normalize` llm 对象校验。

## 七、一句话结论

v29 已把上一轮唯一中阻塞“立即整理 skip 的 outcome/hooks/Curator 三态/CSS/G0-11”写实到可落地（`ok+info+'all-data'` 与 `hooks.tsx:112-132` 全部对得上），预算（本轮实跑基线一致、rows 1407–1457、platform 3939–3988 余 12）、390 选择器（特异性压过 `flex:0 0 auto`、只作用 `.evo-text`、真实 `失败 0`）、notice-inject/onInserted、两条新句与文档尾主项均成立；但 `Curator.tsx:124` 的 `notice ?? commands.notice` 与 `:112` 不清局部 `notice` 使“暂停/不再整理后立即整理 skip”仍显示旧绿色 ok 提示，v29/COPY 未写该优先级、G0-11 也抓不到——**1 中（M1）+ 7 低，Verdict：`changes-required`**，补上 M1 的四点（优先级、三态透传、入口清局部、G0-11 前置用例）即可升版复审。
