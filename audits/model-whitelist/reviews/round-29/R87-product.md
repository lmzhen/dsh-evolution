# R87 · 产品 / 语义 / 发布 / UX 独立复核（v30）

- 评审者：`wl29-r87-product`（全新上下文，只读；未实现、未跑宿主/浏览器/安装/真机）。本报告只代表产品/语义/发布/UX 透镜；架构/协议结论请以对应评审为准。
- 输入（均在本机实测）：
  - `MODEL-WHITELIST-DESIGN.v30.md`，sha256 `777071d2ee4b0064747b7b9d5b5030f5996cd7ffb26c2719f554a75795a71547`（与来件一致；272 行）。
  - `COPY-DECK.md`，sha256 `3c26803186fc4eb2825310ee06ce4cb5a5110e99192d2d56dc4db20837cbf037`（与来件一致；219 行）。
  - 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方法：`git diff --no-index` 实核 v29→v30 只改了标题/历史/状态、`:137`、`:224`、`:231` 与归档尾（11 行增 / 8 行删；其余正文同 v29），因此对**本次改动**逐字重核，对未改部分按 v30 当前全文与源码事实抽核；上轮 R82/R84 仅作对照，不引用未在本轮亲自核过的结论。结论中「实锤」= 文档/源码文本可直接验证；「需验证」= 真机/运行期/翻译母语审/实测才能定。

## Verdict

**`pass-with-nits`** —— 高 **0**，中 **0**，低 **12**（含 1 项边界并发竞态与若干文案/文档/验证残留）。没有高/中产品阻塞；R82 中项的顺序主路径已闭合，390 规则在现行 CSS 下成立；外部边界与发布硬门表述清楚且未夸大。低项不阻塞通过，但“低项已清”不成立（见 §2），建议实现同批收口 L1/L8/L9/L2/L10。

---

## 1. 高 / 中清单

### 高阻塞：无

### 中阻塞：无

### R82 中项闭合核验（按 v30 + 源码重推，不采信口头结论）

| 子项 | v30 契约 | 源码实锤 / 推演 | 判定 |
|---|---|---|---|
| “立即整理”skip 不再走绿色完成句 | `r.skipped`→`failed>0`→`r.llm?.status==='skipped'`→`{status:'ok',noticeTone:'info',noticeKey:'已跳过模型步骤（白名单）',invalidate:'all-data'}` | 现网 `commands.ts:36-44`：`skipped`→neutral/info（`:38-41`）；`failed>0`→partial/error/all-data（`:42`）；否则 ok/ok/“本次整理已完成。”（`:43`）。新增跳过分支接在 `failed>0` 后，命中即 info；`hooks.tsx:124` `showNotice(verdict.noticeTone ?? 'ok', text)` 吃 `info`（`core/commands.ts:6` 已有 `NoticeTone='ok'|'error'|'info'`）；`:125` 调 `onSuccess`、`:131` 走 `invalidate:'all-data'`；`q.curator` tags 含 `curator`，`query.ts` 的 `DATA_TAGS` 含 `curator` | **成立（实锤）** |
| `commands.notice` 三态不折 ok | `Curator.tsx:124` 的 `notice ?? commands.notice`；命令 notice 三态原样透传；`:136` 三态 error→danger / info→`.evo-notice.info` 中性/role=status / ok→`.evo-notice.ok` | 现网 `:124` 写死 `tone === 'error' ? 'error' : 'ok'`（info 被折 ok）；`:136` 非 error 一律 `.evo-notice.ok`；`pages.css.ts:69-72` / `extra.css.ts:137-140` 无 `.info`；`.evo-notice` 基类本身中性（surface+line，无 color）。改映射 + 加 `.info` 规则即可；`role` 现为 error→alert 否则 status，info/ok 均 status，与契约相容 | **成立（实锤）** |
| 入口清局部，旧暂停/不再整理/恢复整理 ok 不盖 skip | “立即整理”onClick 先 `setNotice(null)` 清页面局部 notice | 现网 `Curator.tsx:99` 局部 `notice`（ok/error），`:73` `CuratorActionCtx.setNotice`；`:74-91` 三个动作在开始时 `setNotice(null)`、完成后 `setNotice(ok)`（`:77-78`、`:83-84`、`:89-90`）；`:124` 局部优先于 `commands.notice`；`:112` “立即整理”现无清理。顺序场景（先等暂停/不再整理/恢复整理完成，再点立即整理）下：入口清局部 → 命令 info 显示，**成立**。并发未完成时仍有边界竞态，见 §2 L1（低，不阻塞） | **顺序路径成立（实锤）；竞态见 L1** |
| `paused` 不误判、`failed>0` 优先 | 顺序 `r.skipped`→`failed>0`→`llm skipped`；`paused` 不误判 | `routes.ts:499` 工作台 `curator.run` 传 `{ignoreGates:true}`；`service.ts:327-355` 有 `ignoreGates` 时跳过 paused/interval/idle/first-run 门，paused 不会返回 `skipped:'paused'`（`#enterRun:331` 在 `!ignoreGates` 内）；因此 paused 时点立即整理仍进入 run，若白名单 skip 则 `r.skipped` 为空、`failed` 为 0、命中 `llm skipped`→info。若确定性规则有失败，`failed>0` 先走 partial/error（`:42`），不是绿色完成句；ResultCard 仍带本地化 skip 句与失败组 | **成立（实锤）** |
| `hooks.tsx` 不改 | 因 `status:'ok' + noticeTone:'info'` 仍会做 `onSuccess` + `invalidate` | `hooks.tsx:124-132`：showNotice→onSuccess→invalidate→return；`status:'partial'` 同样走 `:124-132`（`failed` 才提前 return）；`status:'neutral'` 在 `:119-122` 不调 onSuccess（这是既有 `r.skipped` 路径） | **成立（实锤）** |
| G0-11 两例 + 内容断言 | v30:231 写“先暂停/不再整理/恢复整理→立即整理 skip 仍 info 中性（`setNotice(null)` 清局部）；同前置正常成功仍 ok 绿”，并含文案/非绿/ResultCard 含本地化 skip 句/上次结果刷新/无“本次整理已完成。”/failed>0 优先/paused 不误判 | 探针文字已落到内容级；`ResultCard 可见且含本地化 skip 句`、`上次结果刷新为 {本地化 skip 句} · {plainCuratorSummary}`、`无“本次整理已完成。”` 均写出；`normalizeCuratorRun`/`CuratorRunResult` 保留 llm 是 onSuccess 后 `patchUi` 能显示 skip 句的前提，已在 v30:137/224 写明 | **成立（文本）；真机未验** |

> 说明：`ResultCard` 在 `onSuccess` 里由 `normalizeCuratorRun(data)` 生成；只有当 `normalizeCuratorRun` 保留嵌套 `llm`（含 `status/op/reason/route`）时，`Curator.tsx` 才能按 `llm.status==='skipped'` 显示本地化句。v30 已写该前提；实装时 `CuratorRunResult` 类型须同步加 `llm`，否则 TS 会挡（设计已列“保留 llm”）。

---

## 2. 低清单（不阻塞；建议实现同批/发布前收口）

| ID | 位置 | 实锤 / 问题 | 建议（最小修正） | 验证级别 |
|---|---|---|---|---|
| **L1（边界竞态，建议根治）** | `v30:137`、`v30:224`、`COPY:200`；源码 `Curator.tsx:74-91,99,112,124`、`hooks.tsx:88-89,124-132,137-139` | 入口 `setNotice(null)` 只清**点击那一刻**已有的局部 notice。若“暂停自动整理/不再整理/恢复整理”的命令尚未返回就点“立即整理”：点击 run 先清局部 → 在途动作完成后 `setNotice({tone:'ok',...})`（`:78/:84/:90`，尤其 `await` 之后那行）又把局部设为 ok → run 完成时 `commands.notice=info` 但 `notice ?? commands.notice` 仍显示旧绿色 ok；若 run 为失败/partial，同样会盖住 error。`hooks.tsx:137-139` 的队列保证 pause 完成后才跑 run，因此该顺序真实可发生（需主机慢/快速连点；本次未运行验证）。skip 仍会在 ResultCard 与上次结果中可见，故不升级为阻塞。 | 长期最优：删页面局部 `notice`，三个动作与“立即整理”统一用 `commands.setNotice`（`CommandsHandle` 已暴露 `setNotice/clearNotice`，`core/commands.ts:25-26`、`hooks.tsx:141`），`noticeText` 只读 `commands.notice`，根除双源与 `??` 优先级。若保留局部：在 run 的 `onSuccess`/`onFailure`（或 `commands.notice` 变为非空时）清局部。G0-11 加一例“暂停 Promise 未 resolve 即点立即整理（延迟 Promise）→ 最终为 info 中性、不是旧 ok”。 | 静态实锤；竞态未运行 |
| **L2** | `v30:172-174`、`v30:168,176-180`、`COPY:165,172-174,181` | **empty-list 模板字面未统一**：`:172` 写“模板统一 `model=<model or unknown>`”，但 `:174` skill_manage 仍 `model=<provider>/<model>`；`:168` not-allowed、`:176-180` config-invalid/read-error 写法也不同（`<provider>/<model or unknown>`）。按 `COPY:165`（`<provider>/<model>`=实际模型，未知写 `unknown`）+`:172`（整值 `unknown`，不写 `unknown/unknown`）可推出正确输出，但字面与“统一”断言不一致；且 `evaluateToolGate` 先判 state（`:101`）再判 route，**empty-list × route 未知是真实可达路径**，skill_manage 若按 `<provider>/<model>` 机械展开有 `unknown/unknown` 风险。`COPY:181` 只写“快照逐 reason×tool”，缺 empty-list×已知/未知。 | 在 §5 开头写一次占位规则并覆盖 5 个 reason：route 已知写 `<provider>/<model>`；未知整值写 `unknown`；不写 `unknown/unknown`/`<provider>/unknown`。10 个模板统一同一写法（如 `model=<model or unknown>`）。G0-11 加 empty-list × known/unknown（memory+skill_manage）与 config-invalid/read-error × unknown 快照。 | 文本/源码实锤 |
| **L3** | `v30:186`、`COPY:20`、`COPY:3`；§1.2/I6 | **更多说明用户词/范围仍有残留**：仍写“自动整理（自动 tick、…）”（`tick` 不在 COPY:3 的内部词豁免表）与“`/evolution curator nominate` 与 `--deep`/`learn`”（`--deep`/`learn` 不是完整命令）；“反馈、置顶/取消置顶属于写操作，同样受白名单限制”未限定“**模型通过插件工具**”，与同段“其他不经模型的用户操作…不受影响”及 I6（用户 `/evolution skill pin|unpin` 不拦）易被读成矛盾。 | 改为“自动整理（后台定时整理、手动整理 `/evolution curator run`、工作台立即整理）”；“`/evolution curator nominate`、`/evolution review --deep`、`/evolution learn` 的模型步骤不在本门控范围”；“模型通过插件工具提交的反馈、置顶/取消置顶属于写操作，同样受白名单限制”。8 语同步。 | 文本实锤 |
| **L4** | `COPY:18,28,38`；R84 L5 未清 | **主路径未提 curator/condense**：子节说明、开关 hint、“当前效果”只说自动复核 + 插件工具写入；自动整理/压缩技能被 skip 只在折叠“更多说明”与“上次结果/结果卡/命令输出”里出现。非静默（有 skip 句），故低。 | 在“当前效果”或子节说明补半句：“自动整理与手动压缩技能里用模型挑选或改写的步骤，也只用名单内模型；不在名单只跳过该模型步骤。”8 语同步。 | 文本实锤 |
| **L5** | `COPY:144`、`v30:231` G0-12；源码 `Review.tsx:52-58` | **findings=0 范围未写死**：现网空态是 `h3`（这次复核没有需要关注的问题。/还没有复核记录。）+ `p`（需要留意的发现会列在这里…/输入 /evolution review…）。COPY 只写“findings=0 替换空态句、findings>0 统计下 role=status”，未说只换 `h3` 还是整块、`p` 是否保留，实现/快照会漂。 | 写死：`findings=0 && lastRunDegraded` 时仅把 `h3` 换为“上次复核结果读取失败，暂时无法显示。”，保留引导 `p`；G0-12 断言旧空态两句不出现、`p` 仍在、`role=status`。 | 源码/文本实锤 |
| **L6** | `COPY:208`、G0-15；`errors.ts` 摘要键 | **`待批` 8 语成品未给，五组标签自然度未审**：`待批` 是新增独立 key，现有 8 语摘要键有 Pending/Ausstehend/Ожидают 可参考，但 COPY 只列 key 不列 8 语；`合并` 在 de 复用现有 `Zusammenführen`（动词，见 `errors.ts` 摘要模板），作分组标签“合并 · 0”是否自然未做母语确认。 | 实现前落 `待批` 8 语并排母语审五组标签；若 `合并` 作标签不自然，用中性名词或明确与摘要键分开（不扩大功能）。 | 翻译质量需验证 |
| **L7** | `v30:175`、`COPY:52,53,27` | **Section off 独立 key 仍悬空**：`:175` 写 Section `白名单模式已关闭`（坏条目中性提示），但 COPY 无独立 key `白名单模式已关闭`；只有完整句 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`（COPY:52）与开关值 `已关闭`（COPY:27/53）。若实现按字面新建 key，会与 COPY/G0-15 漂移。 | `:175` 改为“Section 用 COPY:52 完整句；开关值 `已关闭`”，不另造 key。 | 文本实锤 |
| **L8** | `v30:239,240`；`v30:6,272` | **文档尾版本自相矛盾**：`:239` 仍写“文案以 COPY-DECK v27 为准”，与本稿 `COPY-DECK.md` v30（头行、v30:6/272）冲突；`:240` 仍写“v29 待第二十八轮全新独立评审”，本稿已是 v30/第二十九轮。另已确认：v27/v28/v29 归档行已换真换行（旧字面 `\n` 已清），v29 hash `a92b4004` 实测正确。 | `:239` 改“COPY-DECK v30”；`:240` 改“v30 待第二十九轮”或删该行。 | 文本实锤 |
| **L9** | `COPY:200`、`v30:224`、`v30:231` G0-7 | **390 / COPY 同步差半步**：`COPY:200` 仍写“长 skip+五项（de/ru）末段 `失败 0` 完整可见”，但 de/ru 实际末段是 `Fehlgeschlagen 0` / `Ошибок 0`（`errors.ts` 摘要模板实锤）；`v30:224` 同句；G0-11/G0-15 已写“按 locale（zh 失败 0/de Fehlgeschlagen 0/ru Ошибок 0）”，但 G0-7 仍只“390 末段可见/scrollWidth”，缺 locale 与非 text 对齐回归（R84 L1 要的 G0-7 同步未完全）。 | COPY:200 / v30:224 统一改“该语言实际渲染末段（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）”；G0-7 补“非 text `.evo-v` 仍 `flex:0 0 auto` 右对齐”回归；其余 390 规则本身成立（见 §4）。 | 文本实锤；真机未验 |
| **L10** | `v30:137`、`COPY:199-200`、G0-11 | **“上次结果”skip 前缀条件未字面写**：只对 ResultCard 明写“仅 `llm.status==='skipped'`”；对“上次结果”只写 `{本地化 skip 句} · {plainCuratorSummary}`，未明写“仅 `view.llm?.status==='skipped'` 时前置，否则只显 plainCuratorSummary”。正常 run 的 `llm` 无 `op/reason`，若实现无条件拼兜底句会误显“模型步骤已跳过（白名单限制）”。`无计数仅 skip 句/不拼 —` 也未落成可断言条件。 | 补一句：`skipText = view.llm?.status==='skipped' ? localizeSkip(llm) : null`；`lastResult = reportDegraded ? 失败句 : [skipText, counts].filter(Boolean).join(' · ')`（counts 缺失时只显 skipText，不拼 `—`）；G0-11 断言正常 run 的上次结果无 skip 句。 | 文本实锤 |
| **L11（观察）** | `service.ts:401-402`、`Curator.tsx:18,159-160`、`COPY:186` | **运行记录仍显绿色 `正常`**：skip 轮仍以 `status:'succeeded'` 收尾（`:401-402` 无条件），`runStatus` 把 `succeeded`→`正常` tone ok（`:18`）；“最近运行记录”新行会显示绿色 `正常`。这不是 toast、也不是“本次整理已完成。”；它是运行级（确定性规则成功），且 `llm unavailable` 旧行为同样如此；skip 已由 ResultCard/上次结果表达。若团队把“无绿色成功”理解为整页任何绿色都不可出现，则会冲突；按现有语义可接受。 | 在 G0-11/COPY 注明“运行记录 `正常` 为运行级状态，模型步骤 skip 由上次结果/ResultCard 呈现”；不建议本轮为此改 run status 语义（会扩大范围、影响旧 unavailable 行为）。 | 源码实锤 |
| **L12（文案/维护小项）** | `v30:231,137,224`、`COPY:199,200,155` | ① G0-11 写“八类断言”但实际列 9 项（toast/非绿/ResultCard/上次结果/无完成句/failed 优先/paused/先暂停后 skip/同前置成功）；② `.evo-notice.info` 落 `pages.css.ts` 还是 `extra.css.ts` 未钉（两文件都有 `.evo-notice` 规则，R82 建议钉一处）；③ `:137`“info→基类 `.evo-notice.info` 中性”措辞绕（实际是新增中性 modifier，基类本就中性）；④ `COPY:199/200` 与 `v30:137/224` 把 skip 契约重复两遍，易漂；⑤ `COPY:199`“`envelope.report`”用于 `curator run` 时实际是 `run().report`（`curator report` 才是 envelope），实现时别照字面取错；⑥ auto skip plain `not-allowed` 句自带句号再接 `（本轮模型：…）`，且 `disallowed` 与 `roundModels` 重复列模型，读感略拗口；⑦ route-unreadable 句“检查配置文件中整理使用的模型设置（不在设置页）”偏技术，但仅治理路由读抛错兜底、且避免让用户在设置页空找，可接受。 | 计数改“九项”或删数；钉死 CSS 落一文件；措辞改“info→新增 `.evo-notice.info` 中性规则”；COPY §6 留一处规范源另一处引用；`curator run` 取 `value.report`；plain 句可把 `（本轮模型：…）` 改逗号连接或去掉重复；route-unreadable 可保留但文档注明是高级故障。 | 文本实锤；均低 |

---

## 3. “立即整理”状态表（v30 契约 + 现网源码推演；真机未跑）

| 起点 | 点击“立即整理”后实际结果 | 页面 notice（按 v30） | ResultCard | 上次结果 | 运行记录 | 判定 |
|---|---|---|---|---|---|---|
| 干净页面；强轮/名单内；`llmReview` 开；白名单 on | gate allow；nominate ran；`r.failed=[]`；`llm.status='ran'` | `commands.notice`=ok/“本次整理已完成。”→ `.evo-notice.ok` 绿（`hooks:124` `noticeTone ?? 'ok'`，`:43`） | 本地化句不显示（非 skipped）；五组统一标签 | 仅 `plainCuratorSummary`（无 skip 前缀） | 新行 `正常`（succeeded，绿） | 既有路径不回归 |
| 已点“暂停自动整理”且已完成（局部 ok“已暂停自动整理。”） | 工作台 `curator.run` 走 `ignoreGates:true`（`routes:499`），paused 不拦（`service:331` 在 `!ignoreGates` 内）；gate deny→`llm.status='skipped'`；确定性 pass 照常；`r.failed=[]` | 入口清局部（`:112`）→ `commands.notice`=info/“已跳过模型步骤（白名单）”→ `.evo-notice.info` 中性/role=status；**不显示**“本次整理已完成。”也不显示旧“已暂停自动整理。” | `normalizeCuratorRun` 保留 llm → 可见且含 10-key 本地化 skip 句（op/reason/route；非法→通用句；route 缺→unknown） | `invalidate:'all-data'` 刷新 q.curator；`lastSummary` 由 pass 写 `run: stale:0 archived:0 pending:0 consolidated:0 failed:0` → `{skip} · 过期 0 · 归档 0 · 待批 0 · 合并 0 · 失败 0`（zh；de `Fehlgeschlagen 0`/ru `Ошибок 0`） | 新行 `正常`（L11 观察） | **顺序路径成立** |
| 同上，但“暂停/不再整理/恢复整理”**尚未返回**就点“立即整理” | 队列先暂停后 run（`hooks:137-139`）；run 仍按 paused 忽略门运行并 skip | 点击 run 清局部 → 在途动作完成时 `setNotice(ok)` 写回局部（`:78/:84/:90`）→ run 的 info 在 `commands.notice` 被 `notice ?? ...` 盖住：**仍显示旧绿色 ok**（若 run 失败则盖 error） | 仍可见 skip 句 | 仍刷新为 skip+counts | 同上 | **L1 低（边界竞态）** |
| 已点“恢复自动整理”完成（局部 ok） | 同“已点暂停完成” | 入口清局部 → info 中性 | 同 | 同 | 同 | 顺序路径成立 |
| 已点“不再整理 X”/“恢复整理 X”完成（局部 ok） | 同上 | 入口清局部 → info 中性 | 同 | 同 | 同 | 顺序路径成立 |
| 已点暂停但 `reviewEnabled=false`、白名单 on | 手动 run 不读 reviewEnabled（它是自动复核开关）；gate 仍按白名单；若弱→skip info；强→allow | 弱→info；强→ok 绿（正常成功） | 弱→skip 句；强→不显示 | 弱→skip+counts；强→counts | 正常 | 与“curator 门仍按快照”一致 |
| 白名单 skip 且确定性规则有失败（`failed>0`） | `llm skipped` + `failed` 非空 | outcome 顺序 `failed>0` 先：partial/error + `本次整理部分完成…`（error，非绿）；`r.llm skipped` 分支不执行 | 可见 skip 句 + `失败` 组（含失败条目/原因）；不显示“本次整理已完成。” | `{skip} · … · 失败 N` | 新行 `正常`（run succeeded） | 符合“failed>0 优先” |
| `llm` 缺失（旧宿主/坏 wire）或 `llm.status` 为 `off/ran/unavailable` | 不判 skip；走既有 ok/partial/error | ok→绿“本次整理已完成。”；unavailable 旧路径同样绿 | 非 skipped 不显 skip 句/不直出 message | 仅 counts（除非 reportDegraded/旧串） | 旧行为 | 与“llm 缺失不判 skip”一致 |
| `r.skipped`（仅 `already-running` 在手动 run 可达；paused/interval/idle/first-run 被 ignoreGates 绕过） | 既有 `{skipped:'already-running'}`，`r.llm` 无 | 既有 neutral/info“已有整理在运行，请等它结束。”；`invalidate:null` 不刷新、不更新 ResultCard | 不变 | 不变 | 不变 | 既有路径保留 |
| report 读取失败（`reportRunId` 非空且 report null/抛错） | 上一次结果读不到（与本次点击无关） | 不涉及本次 toast | 本次 run 的 ResultCard 仍可显示 | `上次整理结果读取失败，暂时无法显示。`（reportDegraded；不返回 llm；合法 JSON 缺 llm 不降级、无 reportRunId 不降级） | 旧记录仍列 | 契约成立；真机待验 |
| 白名单 on、reviewMode=inject（手工配置） | 自动复核 skip requires-aux；手动立即整理属 curator 门，不受 reviewMode 影响 | 若弱→info skip（同 gate） | 同 | 同 | 同 | 与“手动 run 仍按 gate”一致；UI 另有 inject 警告+改为插件内辅助 |

**关键源码锚点**：`commands.ts:36-44`；`hooks.tsx:76-79,88-89,119-132,137-139,141`；`Curator.tsx:18,45-71,74-91,99,112,124,127-145`；`routes.ts:499`；`service.ts:327-355,365-432`；`run.ts:139,251`；`curator.ts:78-86`；`errors.ts` 的 `过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}`（zh/de/ru 实测）。

---

## 4. 390 文字线框与规则核验

### 4.1 现行布局事实（比我上一版估计更宽）

- `extra.css.ts:8`：`.evo-main { container-type: inline-size; container-name: evo-main; }`；`:86` `.evo-stat-row { flex-wrap: wrap; --evo-stat-min: calc(140px + var(--evo-font-delta)*8); }`；`:87-88` `.evo-stat`/`.is-wide` 的 `min-width`。
- `extra.css.ts:181-186`：`@container evo-main (max-width: 460px) { .evo-stat { flex-basis: 100%; } .evo-stat.is-wide { flex-basis: 100%; } }`。**390 视口下 `.evo-main` 容器 ≤460，三张 stat 卡各自整行**；`上次结果` 是 1.7x 宽卡、整行，不是“三列里挤 64px”。
- `StatRow`（`ui/primitives/index.tsx:86-105`）：Curator 的 `lastResult` 项是 `wide:true, text:true`，非 stacked → 直接子级 `<span class="evo-v evo-text">`（不经 `.evo-stat-top`），与 v30:224 一致。
- `pages.css.ts:58` 已有 `.evo-stat .evo-v.evo-text { white-space:normal; text-align:right }`；`extra.css.ts:122` `.evo-stat .evo-v { flex:0 0 auto }`（0,2,0）。新规则 `.evo-stat .evo-v.evo-text`（0,3,0）压过 `flex:0 0 auto`；`flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right` 与既有 `white-space:normal` 合成后可换行、可收缩；只命中 `.evo-text`（`上次结果`、`上次整理` 日期），非 text 数字（`运行次数` 的 `N 次`）仍 `flex:0 0 auto` 右对齐。`extra.css.ts:96` 的 `white-space:nowrap` 也被 `pages.css.ts:58`（0,3,0）覆盖。
- 结论：**规则成立**；390 下整行宽约 `390-2*16`（compact padding，extra:167）`-2*12`（卡 padding）=326；再减标签“上次结果”约 50 与 gap 12 → 值区约 260px；中文 10-key 句约 3–4 行、de/ru 稍多但可读；不会出现 64px 窄列。

### 4.2 线框

```
390（容器 ≤460：三卡各占一行；.evo-stat-row 直接子级）
┌ 上次结果 ─────────────────────────────────────────────┐
│ 上次结果   模型步骤已跳过（白名单限制）：自动整理已跳过   │
│            模型挑选：负责挑选的模型（provider/model）    │
│            不在白名单。可把该模型加入白名单或关闭白名单   │
│            模式后重试。 · 过期 0 · 归档 0 · 待批 0 ·     │
│            合并 0 · 失败 0                              │  ← zh 末段 = 失败 0（无“个”）
└─────────────────────────────────────────────────────────┘
（de 末段 Fehlgeschlagen 0；ru 末段 Ошибок 0；按当前语言实际串断言）
┌ 运行次数                                      12 次 ┐  ← 非 text：.evo-v 仍 flex:0 0 auto，右对齐
└──────────────────────────────────────────────────────┘
（无计数：只显本地化 skip 句，不拼 “—”；reportDegraded：只显失败句）
```

- 需真机验证：390（含 compact 布局）下 `scrollWidth<=clientWidth`、末段完整可见、非 text 数字仍右对齐；`待批`/de `Zusammenführen` 的排版与母语自然度。
- 设计文档 G0-11/G0-15 已带 locale 末段；COPY:200 仍写固定 `失败 0`（L9）。

---

## 5. 发布 / 边界 / 文案逐项核验

| 项 | 设计/COPY 位置 | 核验结果 |
|---|---|---|
| 真实模型发布硬门（不发布除非用户明确豁免并记录；mock 不可代替） | `v30:234`、`COPY:218`、`v30:230` | **成立**：明确“至少一次真实提供方：名单内强模型轮次触发+名单外弱模型轮次跳过/写拒（可判定断言）；拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替”；与用户“真机验收才算过”一致。 |
| 三层验收（fake 集成 / rc5 真机宿主 / 真实提供方） | `v30:234` | **成立**，三层分开不互相替代。 |
| 同版本/同 tag 同时含 host+tools+UI | `v30:234`、`COPY:216` | **成立**：tag 内容断言；不可 host-only；同版保证 old host/new client 不混（也呼应“llm 缺失→不判 skip”仅兼容旧宿主 view）。 |
| registry 新装 fresh profile / 新版本号 / 不与 0.78.0 混装 / 不移动 v0.78.0 | `v30:234`、`COPY:216` | **成立**；用新版本号 + fresh profile，旧 home/state 不掩盖新装缺行。 |
| 8 语母语/390 de/ru/暗色/读屏/桌面：截图或明示未验 | `v30:234`、`v30:43,239`、`COPY:211,219` | **成立**：桌面端列入未验/发布记录，不声称；8 语母语未验明示；390 需真机。 |
| G0-5/7/8/11 结果回写 | `v30:234` | **成立**；G0-5 回写 docs/runbook（`v30:231`）。 |
| G0-11 真实 rows / 真实 timer / 五路径 | `v30:231` | **成立（作为探针）**：自动真实 timer 启用 llmReview、手动 run、工作台 curator.run、condense、dry-run；`rows/curator.ts:66-71` 现网同步 `readCuratorSettings` 在 timer 回调中无 try/catch，v30:138 已写“必须修（一起包 try/catch）”，与源码一致。 |
| G0-11 profile 路径 / 默认治理路由可见性 | `v30:231` 末、`COPY:219` | **成立**：`curatorProvider/curatorModel` 是 E2 none 不在设置卡；`curator-model.ts:17-18` 默认 `deepseek-official`/`deepseek-v4-pro`；fresh 目录不可见→G0-11 失败/停下升版，不假设可在设置页点选。外部边界清晰。 |
| COPY v30 | `COPY:1`、`v30:6,272` vs `v30:239` | 头行/主文为 v30；`:239` 仍 v27（L8，低）。 |
| 10 条 op×reason 逐字 | `v30:119-127`、`COPY:189-198` | **实锤**：我用脚本逐条比对 10 句（5 reason×2 op），两文件 `Contains` 全 True；`read-error` 不含“不在白名单/加入白名单”；`route-unreadable` 指治理路由读不到；`not-allowed` 带 `{route}`；`condense` 句带“技能内容未改动，未写回”；第 2 行用 `curatorSummaryText`（“过期 N 个、…”）与工作台摘要（`·`、无“个”）区分，未见混用。 |
| `route-unreadable` 仅读抛错、默认回落 | `v30:106,114-115,138`、`COPY:197-198`、`curator-model.ts:14-22` | **成立**：缺/空/非字符串→默认回落（与现网 `providerRaw/modelRaw` 逻辑一致）；仅 `config.get` 抛错→`route-unreadable`；白名单可读+on 才走 route 读取；off 不解析 route（legacy）；read-error 不含加入白名单。G0-11 注入 route 读抛错。 |
| 更多说明逐字一致 | `v30:186`、`COPY:20` | **实锤**：两文件该段 555 字符完全相等（脚本比对 True）。语义范围与 I6/§3.4 一致（automatic tick/手动 run/工作台/condense 门控；merge、用户动作、nominate/--deep/learn 模型步骤不门控）；用户词残留见 L3。 |
| 外部边界（文件/shell/脚本/外部同步旁路；review 未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；桌面/8 语/390 未验） | `v30:36,43,239`、`COPY:219` | **成立且不夸大**；未把旁路说成被拦；没有“完全不能改”的绝对句（COPY §1 承诺口径；`COPY:52` 关闭时中性）。 |

---

## 6. 仍成立（本轮独立源码/文本核过）

- **R82 中项顺序路径**：`outcome` 的 `failed>0` 优先、`llm skipped`→ok+info+all-data、`hooks.tsx` 不改、`Curator.tsx` 三态/CSS、`normalize` 保留 llm、`ResultCard`/上次结果内容——全部能从现网源码对上（见 §1/§3）。R82 的 M1 不再构成阻塞。
- **“上次结果”刷新机制**：`invalidate:'all-data'` → `q.curator`（tags `curator`）满足 `DATA_TAGS`（`query.ts`）；`runCuratorPass` 在 skip 时仍写 report+state（`run.ts:244-253`），`lastSummary` 为 `summaryOf` 机器串（`run.ts:139-141`），`plainCuratorSummary` 现有 8 语模板 z h/de/ru 末段与 G0-11 断言一致；`curatorSummaryText` 新函数用于 CLI 第二行的“个/、”格式与工作台现有格式不同是刻意区分，未见冲突。
- **`paused` 不误判**：`routes.ts:499` 的 `{ignoreGates:true}` + `service.ts:331` 的 `!ignoreGates` 守卫；手动立即整理在 paused 时不会走 `r.skipped='paused'`。
- **reportDegraded**：`CuratorViewData.reportDegraded?: true` 已显式写入 v30:224；`viewPayload()` 上移、routes 只调 `svc.viewPayload()`；无 `reportRunId`/`''` 正常空态；有 `reportRunId` 且 `report()` null/抛错→`reportDegraded:true` 且不返回 `llm`；合法 JSON 缺 llm 不降级；`Curator.tsx` 只显失败句。G0-11/12 有断言。**成立**（真机/故障注入未验）。
- **390 选择器**：0,3,0 压过 extra.css:122 的 0,2,0；只命中 `.evo-text`；数字仍 flex 0 0 auto；390 下卡整行（`extra.css:181-186`）；无需改布局。**成立**。
- **settings 路径**：`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式` 与现网 `caps.ts`/`pages.ts` 的“能力进化”“会话回顾”命名一致；双语路径在 5 组模板中一致。
- **只读/写分类**：`SKILL_ACTIONS` 14 = `review/list/inspect` 3 只读 + `create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin` 11 写；`memory` 工具仅 add/replace/remove（无读）；与 v30:101 的 allow/写分类一致；“查看和搜索技能、读取记忆视图不受限”不冲突（记忆视图是工作台/查询，不是 memory 工具）。
- **用户确认的边界**：空列表阻止开启（`enable.empty`→alert+展开）、模式关可先配名单、不做搜索框/全选/清空全部、当前会话（调试）阻止+提示+不自动改写（`enable` 的 inject 提示、`saveReviewModeAction` 拒绝并清 draft、手工 inject 警告+“改为插件内辅助”、关闭白名单不改运行位置）、白名单放卡最下面、允许弱模型只读/搜索/记 usage/read-evidence——均在 v30/COPY 有对应规则，未削弱。
- **发布硬门/边界**：见 §5；`v30:234` 与 `COPY:216-219` 未把“真实模型/桌面/8 语/390”说成已验，不夸大。

---

## 7. 未验证 / 需验证

1. 本轮只有静态核对：**未**在真实宿主/浏览器/390 视口/暗色/读屏/安装包上运行；390 末段、`scrollWidth`、`.evo-notice.info` 实际颜色/role、ResultCard 位置与可读性、`reportDegraded`/`lastRunDegraded`/反馈降级的真实 DOM 均待真机。
2. `L1` 竞态为静态推演，未真机复现；若实现改用单源 notice，应加延迟 Promise 测试。
3. `待批` 8 语成品、`合并`/`Zusammenführen` 等 de/ru 标签自然度、长 de/ru skip 句的 390 可读性：未做母语审/截图。
4. `curator.view` 的 `viewPayload()` 故障注入（report 缺失/损坏/抛错、合法 JSON 缺 llm、`scan()` 抛错）、`reportDegraded`、默认治理路由 fresh 目录可见性、真实 timer 自动 tick、profile 配置路径：G0-11/12 未跑。
5. `run().message`=skip 文案、`report.llm`/`curator.view.llm` 同构、`normalize` 保留 llm、CLI 两行输出（`curator run`/`curator report` 各 5 组）与 `formatResult` 非 skip 回归：未跑 CLI/单测；`curator run --dry-run` 是否有独立路径未核（当前 CLI `curator run` 传 `{ignoreGates:true}` 无 dry-run，工作台同；`--dry-run` 仅 `condense` 有）。
6. 发布：同 tag 内容断言、registry 新装 fresh profile、0.78.0 不混装、真实提供方强/弱轮次、三层验收、桌面不声称——均为发布前门，未发生，不能当已通过。
7. 架构 R83 传输失败不在本报告透镜内；本报告不构成对架构/协议项的通过意见。

---

## 8. 必须修清单

**高/中必须修：无。** 按裁决规则 v30 达到 `pass-with-nits`，无高/中阻塞，可进入下一轮/实现（实现前仍须过 §5 G0 与 Slice 3 发布门）。

**低项（建议同批/发布前，按优先级；不阻塞通过）：**
1. **L1**：把“暂停/不再整理/恢复整理 → 立即整理”的 notice 收成单一来源（推荐 `commands.setNotice`，删局部 `notice` 与 `notice ?? commands.notice`），或至少在 run 的 onSuccess/onFailure/命令 notice 出现时清局部；G0-11 加“在途动作未返回即点立即整理”的延迟 Promise 例。
2. **L8**：v30:239 改 COPY-DECK v30；v30:240 改 v30/第二十九轮或删。
3. **L9**：COPY:200/v30:224 改“该语言实际末段”；G0-7 补非 text 对齐/locale 回归。
4. **L2**：10 个工具拒绝模板统一占位写法；G0-11/COPY:181 加 empty-list × known/unknown（至少 skill_manage×unknown、memory×unknown）。
5. **L10**：“上次结果”明写仅 `llm.status==='skipped'` 前置 skip 句；正常 run 断言无 skip 句；“无计数只显 skip 句、不拼 `—`”。
6. **L3/L4/L7**：更多说明用户词与主语；“当前效果/说明”补 curator/condense 半句；Section off 引用 COPY:52，不另造 key。
7. **L5/L6**：findings=0 只换 h3 并保留 p；`待批` 8 语成品 + 五组标签母语审。
8. **L11/L12**：说明运行记录 `正常` 为运行级；校正“八类”计数、钉 `.evo-notice.info` 落点、去重 §6 规范源、`curator run` 取 `value.report`。

---

## 9. 替代建议（不扩已确认范围）

1. **notice 单源**：`CuratorPage` 删除 `const [notice, setNotice] = useState(...)`；`togglePauseAction`/`suppressAction`/`unsuppressAction` 继续调用 `commands.run`，成功后用 `commands.setNotice({tone:'ok', text})`（`hooks.tsx:141` 已提供）；“立即整理”无需手动清；`noticeText = commands.notice`；三态样式/role 一处渲染。这样 `perform` 开始时的 `setNotice(null)`（hooks:89）天然清旧，`showNotice` 写 info/ok/error，任何完成顺序都正确；代码更少、无 `??` 优先级，符合“最简/不双写”。
2. **上次结果**：`const skip = data.llm?.status==='skipped' ? localizeSkip(t, data.llm) : undefined`；`const lastResult = data.reportDegraded ? t('上次整理结果读取失败，暂时无法显示。') : (skip !== undefined ? [skip, plain].filter(x => x !== undefined && x !== '' && x !== '—').join(' · ') : plain)`；正常 run 无 skip 句，无计数不拼 `—`，测试可直接断言。
3. **工具模板**：在 COPY §5 写一次 `model` 占位规则，10 个模板统一；实现用同一 helper 生成 `tool`/`action`/`model` 后缀（`model=unknown` 或 `provider/model`），快照覆盖 5 reason × 2 tool × {known,unknown}（not-allowed/model-unknown 固定已知/未知）。
4. **390**：无需改布局；保留现有整行容器查询；G0-11 用 locale 实际渲染串断言末段，并断言非 text `.evo-v` 的 `flexGrow==='0'`、`textAlign==='right'`（或计算样式等价）与 `scrollWidth<=clientWidth`。

---

## 10. 结论

v30 是一个**很小的修订稿**（v29→v30 仅 11 增/8 删，集中在 137/224/231 与尾注），它确实闭合了 R82 中项的顺序主路径：`failed>0` 优先、`llm skipped`→ok/info/all-data、`hooks.tsx` 不改、`Curator.tsx` 三态透传与 `.evo-notice.info`、`ResultCard`/上次结果内容、G0-11 两例与内容断言、390 的 locale 断言都落到了文字；我逐项回到现网源码验证，未发现高/中阻塞。同时，“已清低项”不成立：empty-list 模板字面、更多说明用户词与主语、主路径 curator/condense、findings=0 范围、`待批` 8 语、Section off key、文档尾 v27/v29、COPY/390 de/ru 措辞、G0-7 同步等仍是低项（§2）；另有一个并发点击竞态（L1，低）会让“在途暂停/不再整理/恢复整理”的旧绿色 ok 在边界下盖住 skip info，建议按单源 notice 根治而不是再加一处清理。

**裁决：`pass-with-nits`（高 0、中 0、低 12）。** 无高/中产品阻塞；低项建议实现同批收口，但不阻塞通过；实现与发布仍受 §5 G0、三层验收与真实模型硬门约束，未验证项不得在发布记录中声称已验。
