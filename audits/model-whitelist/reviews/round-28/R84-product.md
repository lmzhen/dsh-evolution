# R84 · 产品 / 语义 / 发布 / UX 独立评审（v29）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v29.md`；`audits/model-whitelist/COPY-DECK.md`。
- 实测 sha256：设计 `a92b4004423475456af4016936e32f5b5861a78018f61a3ceea34eafb345a64c`（与送审一致）；COPY `aacc668bf44411653fd545b8253e659753cc86e6217b2af60969180af6fcf83a`（与送审一致）。
- 实测基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；`D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。v27/v28 冻结稿 sha256 实测与 v29 历史行一致（`3fdecf1d…` / `03fb9385…`）。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；未实现、未跑单测/G0、未起宿主/浏览器、未安装、未截图。未引用 R79/R80 结论；对上一轮仅把“送审说明/上一轮诉求”当对照，所有源码点均本轮亲自打开核对。
- 方法事实：`v28 → v29` 全文 diff 为 **9 行增 / 9 行删**；改动集中在 `:5-6`（历史/状态）、`:137`、`:224`、`:231`、`:239-240`、`:268-269`，即把“立即整理 skip”契约塞进既有长行并更新少量标题/历史。`COPY-DECK.md` 相对 git HEAD 是 v3→现稿，无法做 v28→v29 字节级 diff；以下 COPY 结论均按**当前 219 行文本**逐条核过，不采信“低项已清”的口头结论。

## 0. 裁决

**裁决：`pass-with-nits`（高 0；中 0；低 11）。**

- **M1（上一轮唯一中项）在本轮已闭合到可实现的契约层**：`v29:137`、`v29:224`、`COPY:186/199/200` 写死了 `r.skipped → failed>0 → r.llm?.status==='skipped' → ok/info/all-data` 的优先级；写死 `hooks.tsx` 不改、`Curator.tsx` 三态（含 `.evo-notice.info` 中性、`role=status`）与新增 `.evo-notice.info`；写死 `normalizeCuratorRun`/`CuratorRunResult` 保留 `llm`、`llm` 缺失回既有路径；`G0-11` 增了 toast/非绿/ResultCard/刷新/无“本次整理已完成。”/skip+failed 优先/paused 误判断言。按现行 `hooks.tsx:119-131`、`Curator.tsx:112/131/136/145`、`commands.ts:36-43`、`service.ts:415-427` 推演，三件事（非绿色、ResultCard 可见、上次结果刷新）现在能同时成立，不再是上一轮那种“直译必然二选一”的设计缺口。（实锤：静态源码；真机待验，见 §7。）
- **390 规则层与主要验证层已对齐**：`.evo-stat .evo-v.evo-text` 只命中文本值；`StatRow` 非 stacked 分支把 `.evo-v.evo-text` 作为 `.evo-stat` 直接子级（`client/ui/primitives/index.tsx:86-105`），`Curator.tsx:131` 的“上次结果”正是 `text:true, wide:true`；`pages.css.ts:58` 的既有 `white-space:normal;text-align:right` + 新规则特异性（0,3,0）压过 `extra.css.ts:122` 的 `.evo-stat .evo-v{flex:0 0 auto}`（0,2,0）；非 text 数字仍 `flex:0 0 auto`，由 `space-between` 推右。两稿全文已无 `失败 0 个`；`v29:224` 改为“工作台真实 `失败 0`，无‘个’”；`G0-11`/`G0-15` 增了“末段可见 / 非 text 对齐不变 / scrollWidth”。
- **发布/边界项全部仍成立**（§5）。
- **但“已清低项”不成立**：v29 只把 `G0-11` 的 seed/注入时钟与“合法 JSON 缺 llm 不降级”、390 断言、empty-list 的“整值 unknown”说明等部分推进；**更多说明用户词、两句 skip 文案不统一、主路径未提 curator/condense、findings=0 范围、`待批` 8 语成品、`白名单模式已关闭` key、文档卫生（v27/字面 `\n`）、empty-list 模板字面统一、G0-11 内容级断言、`commands.notice` 折叠点**仍在（§2）。这些均属低/文案/验证细节，**不构成高/中阻塞**，但不应被写成“低项已清”。

## 1. 高 / 中清单

### 高阻塞：无

### 中阻塞：无

### M1（上一轮中项）闭合核验——实锤

| 用户可见要求 | v29/COPY 写死的契约 | 源码静态核验（本轮亲读） | 结论 |
|---|---|---|---|
| 白名单跳过不能显示绿色成功 | `r.llm?.status==='skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`Curator.tsx` info→`.evo-notice.info` 中性；新增 `.info` CSS | `hooks.tsx:124` `showNotice(verdict.noticeTone ?? 'ok', text)` 原样吃 `info`；`client/core/commands.ts:6` `NoticeTone` 已含 `info`；`Curator.tsx:136` 现按 tone 只分 error/非 error，契约要求改为三态；`pages.css.ts:69-72`/`extra.css.ts:137-140` 现无 `.info`，新增规则落在中性 base 上即可 | 契约成立；真机 class/颜色待验 |
| 不能丢 ResultCard | `status:'ok'` 调 `onSuccess`；`Curator.tsx` 保留 `llm`；ResultCard 仅 skip 显本地化句 | `hooks.tsx:125` 非 failed/neutral 即 `invokeHandler(onSuccess, result.data)`；`Curator.tsx:112` 的 `onSuccess` 正是 `patchUi({runResult: normalizeCuratorRun(data)})`；`:145` 渲染；`useUi` 独立于 query invalidation（`hooks.tsx` useUi 走 runtime.ui，不随 all-data 清空）；`curator.run` 路由 `serviceResult` 原样返回 `run()` 对象（`routes.ts` `serviceResult`），`service.ts:415-427` 已把 `llm`/`report` 放进返回对象 | 契约成立；需 `normalizeCuratorRun` 保留 `llm`（已写入文件清单） |
| 上次结果必须刷新并显示跳过 | `invalidate:'all-data'`；`viewPayload()` 返回 `llm`；上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}` | `hooks.tsx:127-131` 明确 `verdict.invalidate` 优先，`all-data` 触发 q.* 重取；`run.ts:251-253` 在跳过时仍写 `lastSummary = summaryOf(report)`、`reportRunId`；`run.ts:244` 把 `input.llm` 写进 report；`Curator.tsx:131` 渲染 `lastResult` | 契约成立；真机刷新时序待验 |
| 不吞 failed>0 部分失败 | 顺序 `r.skipped`→`failed>0` 先既有 `partial/error/all-data`→`llm skipped`→ok | `commands.ts:42` 现成 `failed.length>0 → partial/error/all-data`；`hooks.tsx:124-131` 对 partial 仍 `showNotice(error)` + `onSuccess` + `invalidate`；ResultCard 里 skip 句与 failed 组并存 | 契约成立 |
| paused 不误判 | `r.skipped` 最先，保留既有 `neutral/info`、`invalidate:null` | `commands.ts:38-41`；`service.ts:331` paused 时返回 `{skipped}`，不会走到 `#nominate`，无 `llm`；`hooks.tsx:119-122` neutral 不调 onSuccess（既有行为） | 契约成立 |
| llm 缺失不误报 | “`llm` 缺失→不判 skip（回既有路径）”；合法 JSON 缺 llm 不降级 | `r.llm?.status` 可选链；`report()` 四态见 `v29:128`/`COPY:142`；`curator.view` 无 reportRunId 返回正常空态 | 契约成立 |
| ResultCard 内容/上次结果文字 | ResultCard 仅 `llm.status==='skipped'` 显本地化句；上次结果 `{skip} · {summary}`；无计数仅 skip 句 | 见 §1 结论；但 `G0-11` 只写“ResultCard 可见 / 上次结果刷新”，未写“含跳过句 / 刷新后文本为 …”（低，见 L8） | 规范成立；验收断言需补强 |

> 说明：`hooks.tsx` 的 neutral 分支（`:119-122`）不调 `onSuccess`；M1 采用 `status:'ok'` 而不是 `neutral`，正好绕开该限制，且不改 hooks。这是现有框架能支持的最小面方案，不是补丁式堆叠。

## 2. 低 / 非阻塞清单（11 项）

| ID | 位置 | 发现（本轮独立核对） | 建议（最小修正） | 实锤 / 需验证 |
|---|---|---|---|---|
| L1 | `v29:224/231`；`COPY:200`；`errors.ts:61-62`；`G0-7` | **390 验证层仍差半步**：`G0-11`/`G0-15` 有“末段 / 非 text 对齐 / scrollWidth”，但两处都没显式写 **de/ru**；`G0-7` 仍是旧的“390 末段可见/scrollWidth”。另：`v29:224` 写“末段（工作台真实 `失败 0`…含 de/ru 长词）”，但 de 实际末段是 `Fehlgeschlagen 0`、ru 是 `Ошибок 0`（`errors.ts:62`），断言应写“该语言本地化的末段”，避免误写成固定中文 `失败 0`。 | `G0-11`/`G0-15` 写死“de/ru 长词下，末段为对应语言失败计数（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）完整可见且 `scrollWidth<=clientWidth`”；`G0-7` 同步非 text 对齐回归。 | 文本 + `errors.ts:62` 实锤；真机未验 |
| L2 | `COPY:165,172-174,181`；`v29:101` | **empty-list 模板“统一”只改了说明，模板字面未改**：`:172` 写“模板统一 `model=<model or unknown>`”，但 `:173-174` 仍 `model=<provider>/<model>`；`v29:101` 又写“model 或 unknown”。按 `:165`（`<provider>/<model>`=实际模型；未知写 `unknown`）+`:172`（整值 `unknown`，不写 `unknown/unknown`）可推出输出：已知→`provider/model`，未知→`unknown`；但三处措辞不一致；且 config-invalid/read-error 的 `model=<provider>/<model or unknown>` 仍可能被读成 `provider/unknown`；`COPY:181` 只写“快照逐 reason×tool”，未写 empty-list×已知/未知。 | 把占位规则写一次并覆盖 5 个 reason：“route 已知写 `<provider>/<model>`；route 未知时整值写 `unknown`，不写 `unknown/unknown`/`<provider>/unknown`”；模板统一成同一种写法；快照补 empty-list×已知/未知。 | 文本实锤；未真机 |
| L3 | `COPY:20`；`v29:186` | **更多说明用户词未清**：仍是“自动整理（自动 tick、…）”与“`/evolution curator nominate` 与 `--deep`/`learn`”；`tick` 不在 COPY 自己的内部词豁免表，`--deep`/`learn` 不是完整命令（scope 本身正确：nominate/--deep/learn 不在门控）。 | “自动整理（后台定时整理、手动整理 `/evolution curator run`、工作台立即整理）”；`/evolution review --deep`、`/evolution learn`；8 语同步。 | 文本实锤 |
| L4 | `COPY:186,199-200`；`v29:137` | **两句 skip 文案仍不统一**：`已跳过模型步骤（白名单）`（立即整理 toast）vs `模型步骤已跳过（白名单限制）`（ResultCard/上次结果/兜底）；语序、括号内容不同。两条已列入 COPY §6“必须逐条进 8 语”，但同一事件的提示口径不一致。 | 统一为一句（或明确“toast 短句/结果句”是两 surface 定稿并 8 语母语审）；若保留两句，补一行“何时用哪句”。 | 文本实锤 |
| L5 | `COPY:18,28,38`；`v29:137` | **主路径未提 curator/condense 同受名单约束**：子节说明、开关 hint、当前效果都只说自动复核 + 插件工具写入；自动整理/压缩技能的模型步骤只在折叠“更多说明”和实际跳过句里出现。用户开白名单后可能不懂为什么自动整理不提名了（workbench 上次结果会显示 skip 句，非静默，故不阻塞）。 | 在“当前效果”或子节说明补半句：“自动整理与手动压缩技能里用模型挑选或改写的步骤，也只用名单内模型。”8 语同步。 | 文本 + 范围实锤（`COPY:20`） |
| L6 | `v29:239,268,175`；`COPY:52` | **文档卫生仍留 3 处**：`:239` 仍写“文案以 COPY-DECK v27 为准”（应为 v29）；`:268` 把第二十五/二十六/二十七轮三条 bullet 用**字面 `\n`** 串在一行（原始行 211 字符，含 2 个反斜杠 n）；`:175` 写 Section `白名单模式已关闭`（坏条目中性提示），但 COPY 无此独立 key，只有 `:52` 的完整句 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`（开关值另有 `已关闭`）。v29:5 的 v27/v28 哈希实测正确。 | `:239` 改 v29；`:268` 换真换行；`:175` 改“Section 用 COPY:52 完整句（不另造 key）”或明确独立 key 并补 8 语。 | 文本实锤 |
| L7 | `COPY:144`；`v29:231` G0-12；`Review.tsx:52-58` | **findings=0 范围仍未写死**：COPY 只写“findings=0 替换空态句、findings>0 统计下 role=status”；未说只换 `h3` 还是整块、`p` 引导是否保留。实源码空态是 `h3`（“这次复核没有需要关注的问题。”/“还没有复核记录。”）+ `p`（“需要留意的发现会列在这里…”/“输入 /evolution review…”）。两种做法都不算坏 UX，但快照/测试会漂。 | 写死：findings=0 且 `lastRunDegraded` 时只把 `h3` 换成“上次复核结果读取失败，暂时无法显示。”、保留 `p`（或明确整块替换）；G0-12 断言 `h3`/`role=status`/不出现两条旧空态句。 | 源码 + 文本实锤 |
| L8 | `v29:231` G0-11；`COPY:199-200` | **G0-11 的“六类”是 7 个 slash 项且内容断言偏弱**：toast 文案/非绿/ResultCard 可见/上次结果刷新/无“本次整理已完成。”/failed>0 优先/paused 不误判 = 7 项；其中只写“ResultCard 可见”“上次结果刷新”，没写“可见且含本地化跳过句”“刷新后文本为 `{跳过句} · {plainCuratorSummary}`（无计数只显跳过句，不拼 `—`）”。规范本身在 `v29:137`/COPY 有，但探针不落到内容，实现只显示空 ResultCard/只刷新计数也能过这些字面断言。 | G0-11 改为“七项”，并补：ResultCard 含当前语言 skip 句；上次结果刷新后为 `{skip} · {计数}`，无计数时仅 skip 句且无 `—`；skip-only 时页面无“本次整理已完成。”；failed>0+skip 为 partial/error 且 ResultCard 同时有失败组与 skip 句。 | 文本 + 源码推演实锤；真机未验 |
| L9 | `v29:137,224`；`Curator.tsx:124,136` | **`commands.notice` 的 info 折叠点未点名**：现行 `Curator.tsx:124` 是 `tone === 'error' ? 'error' : 'ok'`，会把 `commands.notice` 的 `info` 折成 `ok`（`:136` 即绿）。v29 写“Curator.tsx 保留三态：error→danger、info→…、ok→…”在结果上要求改这里，且 G0-11 非绿断言能抓住；但没像“本地 notice state/commands.notice 映射不要折叠 info”那样点名 `:124`。另“上次结果”的 skip 条件只从“本地化 skip 句”推断，未字面写 `view.llm?.status==='skipped'`。 | 在 `Curator.tsx` 条目加一句：“`commands.notice` 的 `info` 不再折成 `ok`；仅 `view.llm?.status==='skipped'` 时在 `上次结果` 前置本地化 skip 句，否则只显 `plainCuratorSummary`。” | 源码实锤（`:124`）；G0-11 可兜底 |
| L10 | `COPY:200,208`；`pages.ts:4` 键表 | **`待批` 8 语成品未给，`合并` 标签自然度未验**：`pages.ts` 键表里已有 `合并` 的 8 语（EN `Merge` / JA `マージ` / DE `Zusammenführen` / RU `Объединение`），可直接复用；但**没有精确 `待批` key**（只有 `待批提案` 等；现有 `待确认`、`已合并` 仍在），需新增 `待批` 的 8 语（可参考 errors.ts 摘要里的 Pending/Ausstehend/Ожидают）。COPY 只写“新增 `待批` 独立 key 8 语”，无成品、无母语审；`合并` 作分组标签在 de 用动词 `Zusammenführen`、缺主语，是否自然未做母语确认。 | 实现前落 `待批` 8 语；对五组标签（尤其 `合并 · 0` 的 de/ru）做母语审；若不自然，新增中性 `合并` 标签 key 或改回状态词（不与摘要键混用）。 | 键表/翻译实锤；母语审未做（需验证） |
| L11 | `COPY:199-200`；`v29:137,224` | **COPY §6 skip 契约重复两遍**：`COPY:199` 与 `:200` 各写一遍“上次结果 / 390 / ResultCard / 立即整理 / 两行 CLI”，内容当前一致，但两份长段维护期易漂移；设计 `:137` 与 `:224` 也各有一份。 | 保留一处为规范源（如 §6 首段），另一处只引用“见上”；或至少把两处差异点列明。 | 文本实锤（低维护项） |

> 计数：高 0、中 0、低 11。L1/L8/L9/L10 与 M1/390 的验证闭环最相关，建议优先在实现同批处理；其余为文案/文档卫生。

## 3. “立即整理”被白名单跳过 · 应有状态表（v29 契约 + 源码推演）

| 条件 | `curatorRunDef.outcome` | toast 文案 / 视觉 / role | ResultCard | 刷新 / 上次结果 |
|---|---|---|---|---|
| `r.skipped`（paused / interval / active-session / first-run-deferred / already-running） | 既有 `neutral/info`、`invalidate:null` | 既有“自动整理已暂停。”等；三态后 `.evo-notice.info` 中性、`role=status` | 不显示（既有；`hooks:119-122` 不调 onSuccess） | 不刷新（既有） |
| `failed>0`（可同时有 `llm.status='skipped'`） | 既有 `partial/error`，**先于** llm skip | “本次整理部分完成，有技能没有处理成功；详情见结果。”；`.danger`/`role=alert` | 显示；失败组在；若 llm skipped 另含本地化 skip 句 | `all-data` 刷新；上次结果 `{skip} · {计数}` |
| `llm.status==='skipped'` 且 `failed===0` | **`ok/info` + `invalidate:'all-data'`**（v29 新增） | “已跳过模型步骤（白名单）”；`.evo-notice.info` 中性、**非绿**、`role=status`；**无“本次整理已完成。”** | 显示；含本地化 skip 句（10-key；op/reason 缺失→`模型步骤已跳过（白名单限制）`，route 缺失→`unknown`） | `all-data` 刷新；上次结果 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`；无计数只 skip 句 |
| `llm` 缺失 / 旧载荷 / 非 skip（ran、off、unavailable） | 既有路径（无 skip 分支） | 既有“本次整理已完成。”或既有路径 | 既有；不显 skip 句、不显 `llm.message` | `all-data`（既有） |
| `reportDegraded`（有 reportRunId，report() null/抛错） | 不涉及 outcome（view 侧） | — | — | 上次结果只显“上次整理结果读取失败，暂时无法显示。”；合法 JSON 缺 llm 不降级 |

> 源码依据：`hooks.tsx:107-131`、`Curator.tsx:112/124/136/145`、`commands.ts:36-43`、`service.ts:415-427`、`run.ts:244/251-253`；`ResultCard` 只在 `onSuccess` 写入 `ui.runResult`。

## 4. 390 · 文字线框（按现行 DOM/CSS + v29 冻结规则推演，真机未跑）

```
上次结果（宽卡；标签块 + .evo-v.evo-text 直接子级，flex:1 1 auto; min-width:0）
┌──────────────────────────────────────────────┐
│ 上次结果   已跳过模型步骤（白名单限制）：…   │  label 左；值右对齐逐行折
│            … · 过期 0 · 归档 0 · 待批 0 ·    │  overflow-wrap:anywhere
│            合并 0 · 失败 0                   │  zh 末段 = 失败 0
└──────────────────────────────────────────────┘
（de）… · Fehlgeschlagen 0   （ru）… · Ошибок 0     ← 断言应是“对应语言末段”，非固定中文
数字行（非 text，未改）：
┌ 运行次数                             12 次 ┐  .evo-v 仍 flex:0 0 auto；space-between 推右
└────────────────────────────────────────────┘
```

- 源码实锤：`StatRow`（`primitives/index.tsx:86-105`）非 stacked 直接输出 `span.evo-v(.evo-text)`；`pages.css.ts:58` 已有 `white-space:normal;text-align:right`；`extra.css.ts:96` 的 `nowrap` 同被更高特异性覆盖；`extra.css.ts:122` 的 `flex:0 0 auto` 只对非 text 生效；`Curator.tsx:131` 是 `.evo-stat` 直接子级 `.evo-v.evo-text`，不经 `.evo-stat-top`；无 stacked+text 命中。
- 结论：规则不会把 Overview/Review/Memory/Diagnostics/Curator 的数字挤走；390 下文本值可收缩换行、末段在最后一行；`scrollWidth` 真机待验（L1）。

## 5. 发布 / 边界核对（本轮逐条核过，仍成立）

- **COPY v29**：头 `v29 配套`；设计 `:6` 与 `:269` 均 v29；但 `:239` 仍 v27（L6）。
- **10 条 op×reason**：`:119-127` 与 `COPY:189-198` 均为 nominate 4 + condense 4 + route-unreadable 2 = 10；read-error 句不含“加入白名单”；route-unreadable 句指治理路由配置、不误报白名单。
- **route-unreadable 仅读抛错**：`v29:106` 明写 `readGovernanceRoute` 缺/空/非字符串→默认回落；`:115` 真值表 on→try 读，抛错→deny route-unreadable；`:224` 再确认“仅读抛错→route-unreadable”。`route-unreadable` 只出现在 on 路径；off/legacy 不解析 route（`:112`、`:195`）。
- **发布硬门**：`:234` 真实模型为硬门（拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替）；`COPY:218` 同义。**同 tag host+tools+UI**、**registry 新装 fresh profile 用新版本号、不与 0.78.0 混装、不移动 v0.78.0**、**三层验收（fake 集成 / rc5 真机 / 至少一次真实提供方，三层证据分开）**、**G0-5/7/8/11 回写** 均在 `:234`/`COPY:216-218`。
- **G0-11 profile 路径 / 真实 timer**：`:231` 有“自动真实 timer 启用 llmReview”与“首跑 first-run-deferred 用 seed/注入时钟”；默认治理路由 fresh 可见性写死“改 profile 配置或让目录可见；仍不可见→G0-11 失败/停下升版”；`COPY:219` 同。
- **桌面不声称**：`:43`、`:239`、`COPY:219` 均列桌面/真实模型/8 语母语/390/800/暗色/读屏未验；发布记录/未验证清单含桌面端。
- **已确认约束未被削弱**：默认关闭；空列表阻止开启（`COPY:107`）；仅 aux；inject“阻止+提示、不自动改写”（`COPY:101-110,120`）；不做搜索框（`COPY:74` 不搜索/不全选/不清空全部）；白名单在会话回顾卡最下面独立子节、不新增卡/row（`v29:16,222`）；只读/搜索/读记忆视图不拦并记 usage/read-evidence（`v29:17,30`、`COPY:20`）；merge 不管（`v29:30,39,136`、`COPY:20`）；`--deep`/learn/nominate 不在自动门控但弱写仍拒（`v29:30,213`、`COPY:20`）；feedback/pin/unpin 属写。
- **承诺口径**：`COPY:8` 统一“名单外模型尝试通过插件工具改技能或记忆会被拒绝”（有主语、有限定）；未发现“完全不能改/写入必被拒绝”的绝对句；`COPY:182` 明说“是否转述由模型决定，界面不保证”。
- **未发现夸大或新边界**：真实模型豁免条款是显式边界，符合“外部边界已清楚写明可接受”；`待批` 8 语、母语审、桌面等均列为未验，不声称已过。

## 6. 仍成立（本轮独立核过）

- 哈希/基线/历史哈希；`v28→v29` 仅 9 行改动。
- M1 契约可实现（§1 表）：`ok/info/all-data` 利用既有 `hooks.tsx:124-131` 的 onSuccess + invalidate 覆盖，不改 hooks；`service.ts:415-427` 返回 `llm`/`report`；`run.ts:244/251-253` 跳过时仍写 report/lastSummary/reportRunId；`routes.ts` 的 `serviceResult` 原样返回 run 对象。
- 390 规则安全（§4）：只作用 `.evo-text`；非 text 数字不动；`上次结果` 是直接子级；无 stacked+text。
- `reportDegraded` 四态（`:128`、`COPY:142`）：无 reportRunId 正常；有 reportRunId+report() null/抛错→降级且不返回 llm；正常→llm；合法 JSON 缺 llm 不降级；`normalizeCurator` 透传。不误报首次/从未整理。
- 五组标签只差 `待批` 一个新 key：`合并`/`过期`/`归档`/`失败` 在 `pages.ts` 键表已有 8 语；`合并`=Merge/マージ/Zusammenführen/Объединение（作标签的自然度见 L10）。
- 10 条 op×reason、route-unreadable/read-error 区分、发布/边界、核心约束（§5）。
- 无新的高阻塞；无新增夸大承诺。

## 7. 未验证 / 需验证

- 本报告是只读设计评审：未实现、未跑单测/G0、未起宿主/浏览器、未安装、未截图；以下均未验：
  - **M1**：真机“立即整理”skip 后 toast 实际 class（`.evo-notice.info`、非 `.ok`）与 computed 颜色；`role=status`；ResultCard 可见且含当前语言 skip 句；上次结果刷新后为 `{skip} · {计数}`；无“本次整理已完成。”；failed>0+skip 走 partial/error 且 ResultCard 同时有失败组与 skip 句；paused 不误报；无计数不拼 `—`；`reportDegraded` 只显失败句；`llm` 缺失不判 skip；`lastSummary` 为未知串时回退原串。
  - **390**：真机 390/800 下 de/ru 长词末段可见、`scrollWidth<=clientWidth`；非 text 数值在 Overview/Review/Memory/Diagnostics/Curator 的右对齐回归（截图或 computed style）；暗色。
  - **8 语**：`待批` 新 key、本地化 skip 10 条、两句新文案、两行 CLI 第二行、`curatorSummaryText`、反馈/报告局部句、`reviewHeadline` 状态、面板组/目录状态；母语审；`合并` 作分组标签在 de/ru 的自然度。
  - **G0**：G0-1..15 全部未真机；尤其 G0-11 真实 timer 首跑、`curator.view.llm`、报告降级/缺 llm、10 组文案、390；G0-12 故障注入；G0-7 refresh 四格/loading/error/inactive。
  - **发布**：真实提供方强轮触发/弱轮跳过与写拒、同 tag 内容、registry fresh 新装、桌面/读屏均未验；不得在设计与发布记录中写成已验。

## 8. 必须修清单

**高/中必须修：无。** 按裁决规则 v29 达到 `pass-with-nits`；无高/中阻塞，可进入下一轮/实现。

**不阻塞 v29、但建议实现前/同批闭合（按优先级）**：

1. **L8 + L9（M1 验证闭环）**：在 `G0-11` 写死 ResultCard 含本地化 skip 句、上次结果刷新后文本为 `{skip} · {计数}`（无计数仅 skip 句、无 `—`）；在 `Curator.tsx` 条目点名 `commands.notice` 不折叠 `info`（现行 `:124` 是 `error ? error : ok`），并写明上次结果仅 `view.llm?.status==='skipped'` 前置 skip 句。
2. **L1（390 验证闭环）**：`G0-11`/`G0-15` 明确 de/ru，断言对象写“对应语言末段”（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`），补 `G0-7` 非 text 对齐；真机 390 截图/computed style。
3. **L2（empty-list 快照）**：统一 5 个 reason 的占位规则与模板字面；快照补 empty-list×已知/未知，避免 `unknown/unknown`/`provider/unknown` 歧义。
4. **L10（8 语成品）**：实现前落 `待批` 8 语；对 `合并` 标签（de `Zusammenführen` 等）与两句 skip 文案做母语审；不自然则加中性标签 key。
5. **L6（文档卫生）**：`:239` 改 v29；`:268` 换真换行；`:175` 用 COPY:52 或明确独立 key。
6. **L3/L4/L5（文案）**：去“自动 tick”、补全 `--deep`/`learn` 命令；统一或明示两句 skip 句分工；主路径补半句 curator/condense 同受约束。
7. **L7（findings=0）**：写死只换 `h3` 还是整块、`p` 是否保留；G0-12 对应断言。
8. **L11（维护）**：COPY §6 重复段落去重或标单一规范源。

## 9. 替代建议（不扩已确认范围）

1. **M1 维持 `status:'ok' + noticeTone:'info' + invalidate:'all-data'`**：`hooks.tsx` 不改是正确取舍；不要改回 `neutral`（那条路要改 hooks 或自造 onSuccess 旁路，且丢 ResultCard）。把三态映射写进 `Curator.tsx` 条目（L9），把内容断言写进 G0-11（L8）。
2. **“上次结果”文字生成抽一个纯函数**：`curatorLastResultText(t, { view, lastSummary })`（仅 `view.llm?.status==='skipped'` 前置 skip 句；`reportDegraded` 返回失败句；否则 `plainCuratorSummary`；空计数不拼 `—`），在 `Curator.tsx` 单测里覆盖 ran/off/unavailable/skipped/缺失 llm/reportDegraded/无计数；G0-11 真机再验。比在 JSX 里三目更稳。
3. **empty-list 占位单一事实**：把“route 已知写 `<provider>/<model>`；未知整值 `unknown`”写成 COPY §5 顶部唯一规则，5 个 reason 全部引用；模板字面用 `<model or unknown>` 或统一 `<provider>/<model>`，不要一个注里一种、模板里另一种；快照覆盖已知/未知。
4. **跳过文案统一**：建议工作台与 toast 都收敛为 `已跳过模型步骤（白名单限制）`／`已跳过模型步骤（白名单）` 之一；若产品要保留 toast 短句，就在 COPY §6 明示“toast 用短句、ResultCard/上次结果用带‘限制’句”，并让 8 语母语审覆盖两处。
5. **更多说明白话化**：“自动 tick”→“后台定时整理”；裸 `--deep`/`learn`→完整命令；主路径“当前效果”补一句 curator/condense；这样 `COPY:20` 的长折叠仍是唯一边界来源，但主路径不再让用户对自动整理停止提名感到意外。
6. **`待批` 8 语先落表**：`pages.ts` 的 `合并` 已有 8 语，可复用；`待批` 用现有摘要词的对应语言（Pending/Ausstehend/Ожидают 等）先落，再做母语审；若 `合并` 作标签在 de/ru 不自然，加 `mergeGroupLabel` 中性 key，不与 `已合并` 混。

## 10. 结论

v29 确实把上一轮唯一中项（立即整理 skip 的三件事不可同时成立）修到了可实现的契约层：`failed>0` 优先、`llm skipped → ok/info/all-data`、`hooks.tsx` 不改、`Curator.tsx` 三态 + `.evo-notice.info`、`normalize` 保留 `llm`、ResultCard/上次结果文字、G0-11 断言主干都已在稿中；390 规则层与主要断言也已对齐；发布/边界与已确认约束未被削弱。**没有发现新的高/中阻塞，裁决 `pass-with-nits`。** 但“已清低项”不成立：空列表模板字面未统一、更多说明仍有“自动 tick”/裸 `--deep`/`learn`、两句 skip 句不统一、主路径未提 curator/condense、findings=0 范围、`待批` 8 语成品、`白名单模式已关闭` key、v27/字面 `\n` 文档卫生、G0-11 内容级断言、`commands.notice` 折叠点均仍是低项（§2、§8）；它们不阻塞 v29，但应在实现同批/发布前闭合，否则“8 语/390/立即整理”容易在实现期漂移。建议按 §8 顺序处理后再拉下一轮全新独立评审；若三位中其他透镜发现高/中，仍以阻塞项合并升版。
