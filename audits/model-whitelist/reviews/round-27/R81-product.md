# R81 · 产品 / 语义 / 发布 / UX 独立评审（v28）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v28.md`；`audits/model-whitelist/COPY-DECK.md`。
- 实测 sha256：设计 `03fb93850eae7e00919953fd347f9616c70d678b10f0eb4456a4a0a3bbc50b69`（与送审值一致）；COPY `d75cdfde6865db19af5d14c125905da41c05ed615777739e5347fb69e8c7b4f6`（一致）。
- 实测基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；未实现、未跑单测/G0、未起宿主/浏览器、未安装、未截图；未引用 R76/R77 的任何结论；R78 仅作上一轮诉求对照，所引源码点均本轮亲手核过。
- 关键方法事实：`v27 → v28` 全文 diff 仅 **13 行增 / 13 行删**（12 行内容 + 标题/历史/状态行）；`COPY-DECK.md` 只改版本头与少量措辞。以下"未修"均以此为准，不采信"已清低项"的口头结论。

## 0. 裁决

**裁决：`changes-required`（高 0；中 1；低 9）。**

- **M1（中）**：R78 的 M2「立即整理 skip 的中性 toast + 保留 ResultCard + 刷新上次结果」在 v28 中**一行未落地**。v28 与 COPY 全文搜不到 `noticeTone` / `onSuccess` / `failed>0` / `failed.length` / `invalidate` / `.evo-notice.info` 任一字样；`v28:137`、`v28:224` 只保留了"中性 `已跳过模型步骤（白名单）`，不显示绿色“本次整理已完成。”"这一句描述，`G0-11` 也无 toast 样式 / ResultCard / 刷新 / skip+failed 优先级断言。按 v28 直译实现，"非绿色 + 出现结果卡 + 上次结果刷新"三件事仍**不能同时成立**（见 §1 M1 状态表与源码实锤）。
- **390（R78 M1）**：**规则层已改对**（只作用于 `.evo-stat .evo-v.evo-text`，含 `text-align:right`，非 text 数值不动；`上次结果` 确为 `.evo-stat` 直接子级 `.evo-v.evo-text`，我核过 `StatRow` 源码），但**验证层未闭合**：v28 没加"非 text 数值仍靠右"的 G0 断言；G0-15 仍只有 `工作台 390 scrollWidth`，没有"末段可见（de/ru）"；`v28:224` 仍写"末段（如 `失败 0 个`）"，与 COPY:200 的 `失败 0` 不一致（见 L1）。
- 送审清单中"G0-11/15 加非 text 对齐不变 / 末段可见"与"empty-list `<model or unknown>`"两个陈述**与冻结文件不符**：前者不在 v28；后者 COPY 新增了自相矛盾的"整值 `model=unknown`"且模板未改（L2）。
- 发布/边界、10 条 op×reason、route-unreadable 仅读抛错、真实模型硬门、同 tag/新版本/三层验收、COPY 两条新句、`reviewEnabled` 注记、更多说明范围：本轮核过，**成立**。
- 无新的高阻塞；无夸大承诺。但中阻塞存在，v28 不能通过。

## 1. 高 / 中清单

### 高阻塞

无。

### M1（中｜主路径交互 / 规格缺口）"立即整理"白名单跳过仍缺实现契约：中性 toast、ResultCard、上次结果刷新三者不可同时成立

- **位置**：
  - `v28:137`（状态/载体与本地化；立即整理 toast 仅一句"中性…不显示绿色…"）；
  - `v28:224`（client 清单：`Curator.tsx`、`commands.ts` 只写功能名，未写 tone 映射 / `onSuccess` / CSS）；
  - `COPY-DECK.md:186`、`:200`（只有 toast 中文句与"不显示绿色"要求，无样式 / 刷新 / 优先级契约）；
  - `v28:231` G0-11（无 toast 颜色、ResultCard、视图刷新、skip+failed 断言）。
- **v28 实际写了什么**：`v28:137` 仅："`client/models/commands.ts` 的“立即整理”toast 识别 `llm.status==='skipped'`→中性 `已跳过模型步骤（白名单）`，不显示绿色“本次整理已完成。”"；`v28:224` 仅列 `client/models/commands.ts`（toast 识别 llm skipped）与 `Curator.tsx`（工作台本地化…、ResultCard 仅 skip 显句、五组词表统一）。**没有** `failed>0` 优先、没有 `status:'ok' / noticeTone:'info' / invalidate:'all-data'`、没有 `Curator.tsx` 对 `info` 的处理、没有 `.evo-notice.info` 样式、没有 `onSuccess` / 刷新、没有 G0-11 断言。全文 grep 结果为 0。
- **源码实锤（本轮亲核）**：
  - `client/workbench/hooks.tsx:119-122`：`verdict.status === 'neutral'` 分支只 `showNotice(verdict.noticeTone ?? 'info', text)` + `doInvalidate(verdict.invalidate ?? null)`，然后 `return undefined`，**不调用 `handlers.onSuccess`**；`invalidate` 未给时默认 `null`（不刷新）。
  - `client/workbench/hooks.tsx:124-125`：只有非 failed / 非 neutral（即 `ok` / `partial`）才 `showNotice(verdict.noticeTone ?? 'ok', text)` 并 `await invokeHandler(handlers?.onSuccess, result.data)`，随后按 `def.invalidate`（`curatorRunDef.invalidate = all-data`，`client/models/commands.ts:34`）刷新。
  - `client/workbench/pages/Curator.tsx:112-113`：`commands.run(curatorRunDef, {}, { onSuccess: (data) => { patchUi({ runResult: normalizeCuratorRun(data) }) } })`；**ResultCard 只在 `onSuccess` 里产生**（`:99` 的 `notice` state 类型为 `{ tone: 'ok' | 'error' }`；`:145` 才渲染 `ui.runResult`）。
  - `Curator.tsx:124`：`const noticeText = notice ?? (commands.notice === null ? null : { tone: commands.notice.tone === 'error' ? 'error' as const : 'ok' as const, text: commands.notice.text })` —— **`info` 被折叠成 `'ok'`**。
  - `Curator.tsx:136`：`className={cx('evo-notice', noticeText.tone === 'error' ? 'danger' : 'ok')}` —— 所有非 error 的 notice（含 `info`）都渲染为 **`.evo-notice.ok` 绿色成功样式**（`client/styles/pages.css.ts:72`、`extra.css.ts:140`：`--evo-notice-ok-bg/ink` 绿色；`pages.css.ts:69-72` / `extra.css.ts:137-140` 只有 base / `warn` / `danger` / `ok`，**不存在 `.evo-notice.info` 规则**；v28:224 的 CSS 清单也没有给 `.info` 新增规则的预算）。
  - `client/models/commands.ts:36-43`：当前 `curatorRunDef.outcome` 只有三分支：`r.skipped !== undefined` → `{status:'neutral', noticeTone:'info', noticeKey:<既有跳过句>, invalidate:null}`；`r.failed.length > 0` → `{status:'partial', noticeTone:'error', noticeKey:'本次整理部分完成…', invalidate:'all-data'}`；否则 → `{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。', invalidate:'all-data'}`。**没有 `r.llm` 分支**。
  - `client/models/curator.ts:4-12`：`CuratorRunResult` 无 `llm` 字段；`:36-52` `normalizeCuratorRun` 不保留 `llm`；`:54-76` `normalizeCurator` 不保留 `llm`。`Curator.tsx:45-51` 的 `ResultCard` 无跳过句，五组仍为 `过期/归档/待确认/已合并/失败`；`:127,131` 的"上次结果"只有 `plainCuratorSummary(t, data.lastSummary)`。
  - `platform/routes.ts:377-394`：`curator.view` 当前不读 `report()`、不返回 `llm`（v28:110/137 的 `viewPayload()` 设计是对的，但属待实现项）。
  - 数据路径本身存在：`domain/curator/run.ts:234-255` 在模型步骤跳过时仍写 `report`（含 `llm`）、`lastSummary`、`reportRunId`；`domain/curator/service.ts:404-425` 返回 `llm` 与 `report`。实现打通后"上次结果"能显示；但契约不写死，实现者无从同时满足三条。
- **为什么是中**：这是唯一主动作（"立即整理"）的用户可见反馈，直接决定用户是否被误导"本次整理已完成"（绿色成功）或看不到结果 / 不刷新（无 ResultCard / 上次结果不变）。v28 是"主路径含立即整理被核对"的设计，却在主路径反馈上留了无法同时满足的三要求；且 R78 已把它列为中阻塞并将修复 A 写清，v28 未采纳、也未提出替代路径。不是审美或可选优化。
- **两种自然实现的实测推演**：

| 实现（按 v28 直译） | toast 文案 | 视觉（现行代码） | ResultCard | "上次结果"刷新 | 结论 |
|---|---|---|---|---|---|
| `status:'neutral', noticeTone:'info'`（沿用现有 `r.skipped` 写法） | 已跳过模型步骤（白名单） | `Curator:124` 把 info→ok，`.evo-notice.ok` **绿色** | `hooks:119-122` 不调 `onSuccess` → **不出现** | 默认 `invalidate:null` → **不刷新** | 丢结果卡、不刷新，且仍绿（若改 info 映射才中性） |
| `status:'ok', noticeTone:'info', invalidate:'all-data'` | 已跳过模型步骤（白名单） | 现状仍 `.evo-notice.ok` **绿色**；只有改 `Curator.tsx` + 加中性 `.info` 样式才不绿 | 调 `onSuccess`，但需 `normalizeCuratorRun` 保留 `llm` 且 `ResultCard` 加句才显示跳过句 | `all-data` 刷新；"上次结果"需用 `data.llm` 才显示跳过句 | 保住了结果卡/刷新，但 v28 未写，直译即绿色 |
| 不改 `outcome`（保持现状） | **"本次整理已完成。"** | 绿色 | 出现（但无跳过句） | 刷新（但无跳过句） | 误报成功 |

- **最小修正（v29 必须写死）**：
  1. `v28:137`/`224` 写死 `curatorRunDef.outcome` 顺序：① `r.skipped !== undefined` → 既有 neutral（`paused/interval/active-session/first-run-deferred/already-running` 不误报白名单，保留"自动整理已暂停。"等）；② `r.failed.length > 0` → 既有 `partial/error`（"本次整理部分完成…"，**优先于** skip，不能中性化盖掉确定性规则失败）；③ `r.llm?.status === 'skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；④ 否则既有 `ok/ok`。`hooks.tsx` 不改。
  2. `Curator.tsx`：保留三态 `NoticeTone`（`client/core/commands.ts:6` 已含 `'info'`；本地 `notice` state 与 `commands.notice` 映射不要折叠 info）；`error → .evo-notice.danger`、`info → .evo-notice.info`（`role=status`）、`ok → .evo-notice.ok`；在 `pages.css.ts`/`extra.css.ts` 增中性 `.evo-notice.info`（用 base `--evo-surface/--evo-line/--evo-ink` 或 `--evo-info-*`，绝不使用 `--evo-notice-ok-*`）；390 冻结规则不动。
  3. `normalizeCuratorRun` / `normalizeCurator` / `CuratorRunResult` / `CuratorView` 保留 `llm`（`CuratorLlmReport`）；`ResultCard` 仅 `llm.status==='skipped'` 增本地化跳过句（op/reason/route 10-key；缺失回退通用句、route 缺失 `unknown`），非 skip 不显 `message`、不重复五组；"上次结果" `llm?.status==='skipped'` 时显示 `{本地化跳过句} · {plainCuratorSummary(...)}`，无计数只显跳过句不拼 `—`；`reportDegraded` 只失败句。
  4. `COPY:186`/`:200` 保持中文句并补"toast 用 `.evo-notice.info` 中性（非 `.ok` 绿），`status:'ok'` 以触发 onSuccess + all-data 刷新"的一句实现备注。
  5. `G0-11` 增断言：skip toast 文案 + 非绿色（class 含 `info` 且不含 `ok`，或 computed bg/border/color 不等于 `--evo-notice-ok-*`）；ResultCard 可见且含本地化跳过句；`上次结果` 在刷新后为 `{跳过句} · {计数}`；页面不出现"本次整理已完成。"；`failed>0 + llm skipped` → partial/error（不中性）；paused → 既有暂停句；无计数只显跳过句；de/ru 390 下 `失败 0` 末段可见（与 L1 合测）。
- **替代建议**：不必改框架 `hooks.tsx`（现有 `status:'ok' + noticeTone:'info' + invalidate` 已能保留 onSuccess 与刷新）；若坚持 `neutral`，则必须额外给 `hooks.tsx` 加 onSuccess 调用或另设 onSuccess 旁路，改动面更大，**不推荐**。把这一段从 `v28:137` 的超长单行里拆成短条目（见 §4）。
- **实锤 / 需验证**：**静态实锤**（上述文件与行号可逐条复核；`info`→`.ok` 是确定性映射）。真机 toast 颜色 / ResultCard / 刷新按规则属**需验证**，本轮未跑。

## 2. 低 / 非阻塞清单

| ID | 位置 | 发现（本轮独立核过） | 最小修正 | 实锤 / 需验证 |
|---|---|---|---|---|
| L1 | `v28:224/231`；`COPY:200`；对照 `errors.ts:61-62` | **R78 M1 的验证层未闭合**：规则层已改对（见 §3.1）；但 `v28:224` 仍写"末段（如 `失败 0 个`）"，而工作台"上次结果"实际是 `失败 0`（`errors.ts:61-62` 模板无"个"；COPY:200 已改为 `失败 0`）；G0-7 只写"390 末段可见 / scrollWidth"（未标 de/ru，未提非 text 对齐）；G0-11 无 390；G0-15 仍只有"工作台 390 scrollWidth"。送审清单声称的"G0-11/15 加非 text 对齐不变 / 末段可见"**不在 v28**。 | `v28:224` 改 `失败 0`；G0-7 增：非 text `.evo-v` 仍 `flexGrow:0` / 右缘贴近卡片右内边距（Overview/Review/Memory/Diagnostics/Curator 对照截图或 computed style）、390 下 `scrollWidth<=clientWidth` 且 de/ru `失败 0` 末段完整可见；G0-15 同步"末段可见（de/ru 长词）"。 | 文本实锤；真机未验 |
| L2 | `COPY:165,172-174`；`v28:101`；对照 `COPY:158` | **R78 L3 未清且新增矛盾**：`COPY:172` 写"（整值 `model=unknown`，不写 `unknown/unknown`；模板用 `<model or unknown>`）"，但 `:173-174` 模板仍是 `(tool=memory, model=<provider>/<model>)` / `(tool=skill_manage, action=<action>, model=<provider>/<model>)`；`v28:101` 又写"model 或 unknown"。空名单时路由可能已知（`evaluateToolGate` 的 `on-empty` 先于 `route undefined`，model 可来自 lastUsed/requestHeader），也可能未知；"整值 model=unknown"会丢已知模型，且与"模板用 `<model or unknown>`"自相矛盾，快照测试无法同时满足。 | 两模板统一为 `model=<model or unknown>`；注改为"路由已知写 `<provider>/<model>`；未知时整值写 `unknown`，不写 `unknown/unknown`/`provider/unknown`"；快照覆盖 empty-list × 已知/未知。 | 文本实锤；未真机 |
| L3 | `COPY:20`；`v28:186` | **R78 L9 未清**：用户可见的"更多说明"仍是"自动整理（自动 tick、手动整理 /evolution curator run、工作台立即整理）"与"`/evolution curator nominate` 与 `--deep`/`learn`"；`tick` 不在内部词赦免表，C 端不熟；`--deep`/`learn` 不是完整命令。 | 改"自动整理（后台定时整理、手动整理 `/evolution curator run`、工作台立即整理）"；`/evolution curator nominate`、`/evolution review --deep`、`/evolution learn`；8 语同步。 | 文本实锤 |
| L4 | `COPY:186,200`；`v28:137` | **R78 L10 未清**：两条新句仍不统一：`模型步骤已跳过（白名单限制）`（工作台兜底）vs `已跳过模型步骤（白名单）`（立即整理 toast）；语序、括号内容不同；立即整理只跑 nominate，toast 用泛称"模型步骤"与全篇"模型挑选"不一致。 | 统一口径（如 `已跳过模型挑选（白名单限制）` / `已跳过模型挑选（白名单）`），或明确两句为不同 surface 的定稿并进 8 语、母语审。 | 文本实锤 |
| L5 | `COPY:18,20,28,32,38,39`；`v28:18` | **R78 L1 部分清**：`COPY:32` `reviewEnabled` hint 已加"（自动整理另由整理设置控制）"；更多说明 `COPY:20` 已讲 curator/condense。但主路径（子节说明 / 开关 hint / 当前效果）仍只讲自动复核 + 插件工具写入，没提"自动整理的模型挑选/改写也用名单内模型"。用户开白名单后可能不懂为什么自动整理被跳过。 | 在"当前效果"或子节说明补半句："自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型。"8 语同步；不阻塞。 | 文本 + 范围实锤（`settings`/`rows` 源码：`reviewEnabled=false` 时自动整理仍可跑） |
| L6 | `v28:239,240,269,175`；`COPY:52` | **R78 L7/L5 未清**：`v28:239` "文案以 COPY-DECK v27 为准"；`:240` "v27 待第二十六轮全新独立评审"；`:269` "本文件 v27…配套 `COPY-DECK.md` v27"；`:175` 仍写"Section `白名单模式已关闭`（坏条目中性提示）"，像独立 key，但 COPY 只有开关值 `已关闭`/关闭成功句与 `COPY:52` 长句，R78 L5 仍在。 | 三处改 v28 / 第二十七轮 / 已归档；`:175` 改"Section 用 COPY:52 坏名单中性句（配合开关值/摘要），不另造 key"或增独立 key 8 语。 | 文本实锤 |
| L7 | `COPY:144`；`v28:231` G0-12 | **R78 L4 未清**：findings=0 时只说"替换空态句"，未写死只换 `h3` 还是整块、`p` 引导是否保留；G0-12 未写断言。 | 写死：findings=0 且 `lastRunDegraded` 只把 `h3` 换"上次复核结果读取失败，暂时无法显示。"，保留 `p` 引导（或明确删）；G0-12 断言 `role=status`/`h3`。 | 文本实锤 |
| L8 | `v28:231` G0-11/G0-12；对照 `service.ts:337-349` | **R78 L6 未清**：自动 tick 真实 timer 首跑会 `first-run-deferred`（只 seed `lastRunAt/lastSummary`，不调 `#nominate`/gate）；G0-11 未写 seed/注入时钟/单列非 gate 证据；G0-11/G0-12 未写"合法 JSON 缺 llm 不 reportDegraded"断言。 | G0-11 写"seed 或注入时钟越过首跑；first-run-deferred 单列为非 gate 证据"；G0-11/G0-12 加缺 llm 不降级断言。 | 源码 + 文本实锤 |
| L9 | `COPY:200,206,208`；`errors.ts:61-62`；`pages.ts:4` | **R78 L12 未清**：`待批` 只写"独立 key 8 语"，无成品；`合并` 现有 key 在 en/ja/de/ru 等为过去分词（Merged/Zusammengeführt/Объединено），作 ResultCard 分组标签"合并 · 0"是否自然未确认（R78 已指出）。 | 实现前补 `待批` 8 语并母语审；若 `合并` 作分组标签不顺，新增中性 `合并` key 与 `已合并` 分开；G0 静态覆盖；`.evo-notice.info` 一并进 8 语/样式验收。 | 需验证（翻译成品未做） |

> 说明：R78 的 L13（skip+failed 优先级）已并入 M1；R78 的 L11（routes 账目）已清（`v28:224` 现为 `净 −19..−24、566–571`）；R78 的 L2（两条新句进 COPY）母稿层已清（`COPY:186`）。R78 的 L1/L3/L4/L5/L6/L7/L8/L9/L10/L12 仍有上述残留；其中 L3 因新增"整值 model=unknown"反而加重。

## 3. 文字线框 / 状态表

### 3.1 390 · "上次结果"（按 v28 冻结规则 + 现行 DOM/CSS 推演）

源码事实（亲核）：`StatRow`（`client/ui/primitives/index.tsx:86-105`）非 stacked 分支直接输出 `[<div><div class="evo-k">label</div>…</div>, <span class="evo-v evo-text">value</span>]`，两子级都在 `.evo-stat`（`display:flex; justify-content:space-between; gap:12px`，`extra.css.ts:87`）下；`Curator.tsx:131` 的"上次结果"是 `{ value: lastResult, wide: true, text: true }` → `.evo-stat.is-wide` 内直接子级 `.evo-v.evo-text`，**不经 `.evo-stat-top`**（v28 的机制说明正确）。`pages.css.ts:58` 已有 `.evo-stat .evo-v.evo-text { white-space:normal; text-align:right; … }`；`extra.css.ts:122` 的 `.evo-stat .evo-v { flex:0 0 auto }` 被新规则 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right }`（特异性 0,3,0 > 0,2,0）覆盖；`extra.css.ts:96` 的 `white-space:nowrap` 同样被 pages.css:58 覆盖。非 text 数字仍命中 `.evo-stat .evo-v`（0,2,0）→ `flex:0 0 auto`，由 `space-between` 推右。所有 stacked 统计当前都是数值（Overview 六卡），没有 stacked+text 组合；未改非 text。

390 推演（`.evo-view-pad` 紧凑左右 16；`@container evo-main (max-width:460px)` 下 `.evo-stat.is-wide { flex-basis:100% }`；`.evo-stat` 内宽约 358−24=334；标签约 52 + gap 12 → 值区约 270）：

```
┌ 上次结果 ─────────────────────────────────┐
│ 上次结果   已跳过模型挑选：… · 过期 0 ·   │  label 左；值 flex:1 1 auto / min-width:0
│            归档 0 · 待批 0 · 合并 0 ·     │  每行右对齐；de/ru 长词 anywhere 断行
│            失败 0                         │  末段在最后一行，完整可见
└───────────────────────────────────────────┘
（数值型，如"运行次数"）
┌ 运行次数                          12 次 ─┐  .evo-v 仍 flex:0 0 auto；space-between 推右
└───────────────────────────────────────────┘
```

结论：**规则本身不会回归** Overview/Review/Memory/Diagnostics/Curator 的数字对齐；390 下"上次结果"可收缩换行、末段 `失败 0` 可见、`scrollWidth` 不超；de/ru 长词由 `overflow-wrap:anywhere` 断行。需真机确认（未跑）。缺口只在验证项（L1）。

### 3.2 "立即整理"被白名单跳过 · 应有状态表（v28 缺失；现行代码可确定）

| 条件 | `outcome`（应有的 v29 契约） | toast 文案 / 视觉 | ResultCard | 刷新 / 上次结果 |
|---|---|---|---|---|
| `r.skipped`（paused / interval / active-session / first-run-deferred / already-running） | 既有 `neutral/info`（v28 未改） | 既有"自动整理已暂停。"等；**非绿色**需 `.info` 中性（现状：info→ok 绿） | 不显示（既有） | 不刷新（既有） |
| `failed>0`（确定性规则有失败；可能同时 llm skipped） | 既有 `partial/error`，**优先于** skip | "本次整理部分完成，有技能没有处理成功；详情见结果。"（error） | 显示；含失败组与跳过句 | `all-data` 刷新 |
| `llm.status==='skipped'` 且 `failed===0` | **`ok/info` + `invalidate:'all-data'`（v28 未写）** | "已跳过模型步骤（白名单）"；**中性 `.evo-notice.info`**（非 `.evo-notice.ok` 绿） | 显示，含本地化跳过句；无"本次整理已完成。" | `all-data` → 刷新"上次结果"为 `{跳过句} · {过期 … 失败 0}` |
| 正常 | 既有 `ok/ok` | "本次整理已完成。"（绿色） | 显示五组，无跳过句 | `all-data` 刷新 |
| 现状（不改 `outcome`，仅保留 `llm`） | 落到 `ok/ok` | **"本次整理已完成。"绿色 → 误报** | 显示但无跳过句 | 刷新但无跳过句 |

## 4. 替代建议（不扩已确认范围）

1. **M1 采用 R78 方案 A**：`status:'ok' + noticeTone:'info' + invalidate:'all-data'`；`hooks.tsx` 不动；只改 `commands.ts`、`Curator.tsx`、curator 展示模型与 CSS。这是最小面且保 ResultCard/刷新/非绿三者同时成立。不要选 `neutral`（那条路要改 hooks 或自造 onSuccess 旁路，且丢失 ResultCard）。
2. **拆短条目，不再往 `v28:137` 长行里塞**：新增一个 4 行"立即整理 skip 契约"清单（优先级 → outcome 三元组 → Curator tone/CSS → G0-11 断言）。这一轮 M2 漏修很可能就是长行编辑漏项；拆短后实现者可直接按行落码与写测试。
3. **COPY 占位符单一事实**：`empty-list` 两条模板改 `<model or unknown>`，并把"未知时整值写 `unknown`"作为唯一规则，删除"整值 model=unknown"；这样与 `config-invalid`/`read-error` 五组整齐、快照可判。
4. **更多说明白话化**：把"自动 tick"改"后台定时整理"、`--deep`/`learn` 写全命令；`nominate` 如果保留，写成"`/evolution curator nominate` 的提名任务"；其余边界不变。
5. **G0 只补三处缺口**：① 390 非 text 对齐回归 + de/ru 末段；② G0-11 toast/ResultCard/刷新/skip+failed/paused；③ G0-11/12 seed 首跑 + 合法 JSON 缺 llm 不降级。不需要扩大探针面。

## 5. 仍成立（本轮独立核过）

- **哈希 / 基线**：两文件 sha256 与送审一致；`7befffaa3` / `42235f12` 一致；`v27→v28` 仅 13 行变更（因此"全部中项已修"不成立，见 §0/§1）。
- **390 规则层（R78 M1 主体）**：`v28:224` 与 `COPY:200` 冻结的 `.evo-stat .evo-v.evo-text` 规则正确且安全：只作用于文本值；`text-align:right` 保留；非 text 数字仍 `flex:0 0 auto`（`extra.css.ts:122`）并由 `space-between` 右对齐；"上次结果"确为 `.evo-stat` 直接子级 `.evo-v.evo-text`（`primitives/index.tsx:99-104` + `Curator.tsx:131`）；无 stacked+text 命中。**规则可进实现**；G0 验证项见 L1。
- **立即整理数据链路可行**：`runCuratorPass` 即使模型步骤跳过也会写 `report.llm`、`lastSummary`、`reportRunId`（`domain/curator/run.ts:234-255`）；`service.ts:404-425` 返回 `llm/report`；因此一旦按 M1 修正，`lastSummary` + `view.llm` 足以让"上次结果"显示 `{跳过句} · {计数}`，不是死路。`curator.view` 当前还没返回 report/llm（`routes.ts:377-394`），设计已把 `viewPayload()` 列入待实现，此项本身成立。
- **两条新句已进 COPY 母稿**（`COPY:186`；R78 L2 母稿层清）；`reviewEnabled` hint 含"（自动整理另由整理设置控制）"（`COPY:32`）；更多说明范围含自动 tick/手动 run/工作台立即整理/condense，明确不含 `/evolution curator nominate` 与 `--deep`/`learn` 的模型步骤（`COPY:20`，与 I6 及 `commands.ts:238-245` 的 `curator nominate` 走 session job、`--deep`/`learn` 走 live 会话的源码一致）。
- **10 条 op×reason**：`v28:119-127` 与 `COPY:189-198` 均为 nominate 4 + condense 4 + route-unreadable 2 = 10；read-error 句不含"加入白名单"；`route-unreadable` 仅"读 route 抛错"（`v28:110,115`，缺/空/非字符串默认回落），文案指治理路由配置、不误报白名单。
- **发布/边界**：同版本同 tag 含 host+tools+UI、registry 新装 fresh profile 用新版本号、不混 0.78.0、不移动 v0.78.0、三层验收、G0-5/7/8/11 回写、G0-11 profile 路径/真实 timer、真实模型为发布硬门（拿不到不发布，除非用户明确豁免且发布记录写明范围，不能用 mock 替代）（`v28:234`、`COPY:216-219`）；桌面不声称（`v28:43,239`、`COPY:219`）。
- **核心用户约束未被削弱**：默认关闭；空名单阻止开启（`COPY:107`）；仅 aux；inject"阻止+提示、不自动改写"（`COPY:108,110,120`）；不做搜索框；白名单在会话回顾卡最下面、不新增卡/row；弱模型只读/搜索与 usage/read-evidence 保留；merge 命令不管；`reportDegraded`/`feedbackDegraded`/`lastRunDegraded` 局部降级口径成立。
- **已清低项**：R78 L2（COPY 两条新句）、R78 L11（routes 账目 −19..−24/566–571）；R78 L1 的 `reviewEnabled` 注记部分、L7 的 §1.4→§5 与 §6 去 `(v13)` 部分。R78 L5/L6/L7/L8/L9/L10/L12/L13 未清或部分未清（见 §2）。
- **未发现新的高阻塞或夸大承诺**：发布豁免条款是"用户明确豁免并记录"的显式边界，符合"外部边界已清晰写明可接受"；"上次结果"、toast、ResultCard 的承诺没有超出实现可及范围，缺的是 M1 的契约与断言。

## 6. 未验证 / 需验证

- 本报告是**只读设计评审**：未实现、未跑单测/G0、未起宿主/浏览器/安装、未截图；以下均未验。
- **M1**：真机"立即整理"skip 后 toast 文案/颜色（`.info` 中性、不是 `.ok` 绿）、ResultCard 可见且含本地化跳过句、`上次结果` 刷新为 `{跳过句} · {计数}`、无"本次整理已完成。"；`failed>0 + skip` 走 partial/error；paused 不误报；无计数不拼 `—`；16 处 t() 8 语成品。
- **390**：真机 390/800 下"上次结果" `scrollWidth<=clientWidth`、de/ru `失败 0` 末段完整可见；非 text 数值在 Overview/Review/Memory/Diagnostics/Curator 的右对齐回归（golden 截图或 computed style）；暗色。
- **COPY/8 语**：`待批` 独立 key、`过期/归档/待批/合并/失败` 五组（尤其 `合并` 作标签在 en/de/ru 的自然度）、10 条 op×reason、两条新句、两行 CLI 第二行、`curatorSummaryText`、反馈/报告局部句、viewStatus/inactive 句；母语审校未做。
- **G0**：G0-1..15 全部未真机；尤其 G0-11 实时 timer 首跑 seed、route-unreadable 真实配置读错、`curator.view.llm` / reportDegraded / 缺 llm 不降级；G0-12 故障注入；G0-7 refresh 四格/loading/error/inactive。
- **发布**：真实提供方强轮触发/弱轮跳过与写拒、同 tag 内容、registry fresh 新装、桌面/读屏均未验；不得在设计/发布记录里写成已验证。

## 7. 必须修清单

**必须修（中阻塞，1）**

- **M1**：在 `v28:137`/`224` 与 `G0-11` 写死"立即整理"skip 契约：`failed>0` 先既有 `partial`；否则 `llm.status==='skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`hooks.tsx` 不改；`Curator.tsx` 保留三态 tone（error→danger、info→`.evo-notice.info` 中性、ok→`.evo-notice.ok`），新增 `.evo-notice.info` 中性 CSS（不绿），本地 notice 类型接收 `info`；`normalizeCuratorRun`/`normalizeCurator`/`CuratorRunResult`/`CuratorView` 保留 `llm`；ResultCard 仅 skip 显本地化句；`上次结果` 用 `llm.status==='skipped'` 显 `{跳过句} · {计数摘要}`；G0-11 断言 toast 文案/非绿/ResultCard/刷新/无"本次整理已完成。"/skip+failed 优先级/paused 不误报。

**建议同批清（低，不单独阻塞；v28 不能称"低项已清"）**

- **L1**：`v28:224` `失败 0 个`→`失败 0`；G0-7/G0-15 补"非 text 数值仍右对齐 + 390 de/ru `失败 0` 末段可见 + scrollWidth"（R78 M1 验证层）。
- **L2**：COPY 两处 empty-list 模板改 `model=<model or unknown>`，删"整值 model=unknown"矛盾注；快照覆盖已知/未知 model。
- **L3**：更多说明去掉"自动 tick"与裸 `--deep`/`learn`，写全命令/白话；8 语同步。
- **L4**：统一兜底句与 toast 措辞（或明确不同 surface 定稿并 8 语/母语审）。
- **L5**：主路径（当前效果或子节说明）补半句 curator/condense 同受名单约束。
- **L6**：`v28:239/240/269` 的 v27 版本串改 v28/第二十七轮；`:175` 的 Section off key 改为 COPY:52 或增 key。
- **L7**：findings=0 时只换 `h3` 还是整块、`p` 是否保留写死；G0-12 加断言。
- **L8**：G0-11 写 seed/注入时钟、`first-run-deferred` 单列；G0-11/12 加"合法 JSON 缺 llm 不降级"。
- **L9**：实现前落 `待批` 8 语并母语审；确认 `合并` 作分组标签是否自然（不顺则新增中性 `合并` key）；`.evo-notice.info` 一并进样式/8 语验收。

## 8. 结论

v28 相对 v27 只改了 13 行：390 的 CSS 主规则改对了，`上次结果` 直接子级的机制说明也改对了，这是实打实的修正；**但 R78 的 M2（立即整理中性 toast）原封不动**——送审清单里描述的 `status:'ok'/noticeTone:'info'/invalidate:'all-data'`、`Curator.tsx` info→中性 `.evo-notice.info`、`onSuccess` 刷新、G0-11 断言，全部不在 v28 与 COPY 中；按现行 `hooks.tsx:119-125`、`Curator.tsx:124/136`、`commands.ts:36-43` 与 `.evo-notice` 样式，直译实现必落入"绿色成功"或"丢 ResultCard/不刷新"之一。此外 empty-list 模板仍自相矛盾、G0-15 末段/非 text 对齐断言缺失、多条低项未清。

**裁决：`changes-required`（高 0；中 1；低 9）。** 建议按 M1 最小修正升 v29，并同批清 L1–L9（尤其 L1/L2 与 M1 同源，均属本轮 390/立即整理改动的验证与文案契约），再拉三位全新独立评审；通过前不进入实现。
