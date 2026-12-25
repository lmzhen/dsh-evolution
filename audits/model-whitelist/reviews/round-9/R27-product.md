# R27 · 产品/语义/发布/UX 独立评审（v10 冻结稿）

- 评审对象：`MODEL-WHITELIST-DESIGN.v10.md` sha256 `1943b153fa949343d01eff2b08f53c1a9f3159ac9dfab6004b6c6df81f08527d`；`COPY-DECK.md` sha256 `ab89a6762ddc0c066c5e3d3ad951d0bebe63441c418ebe1bd67757dee74f0623`（两者已核，评审期间未改）。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 HEAD `42235f12`、版本 `0.3.0-rc.5`；包版本 `0.78.0`。设计头写“设计基线 HEAD `0f1257a09`”，该提交是 HEAD 祖先；`git diff 0f1257a09..HEAD` 仅 `audits/model-whitelist/` 文档（源码未动），故不造成源码事实漂移（见 L8）。
- 方法：只读；自行读 v10、COPY v10、round-8 要求原文与相关源码（`service.ts`、`routes.ts`、`Review.tsx`、`contract.ts`、`curator-model.ts`、`row-kit.ts`、`curator/settings.ts`、`commands.ts`）。不引用任何未核结论；不实现、不跑宿主/浏览器/安装。

## Verdict：**changes-required**（0 高 / 7 中 / 若干低）

方向与第八轮的大多数修正是成立的：`modeOn` 三态与非布尔 mode 的“恢复默认”出口已真正闭环；readError/degraded 短路与反馈/整理局部降级的分层方向正确；8 条 curator op×reason 完整句在 v10 与 COPY 逐字一致；A→“更多说明”已不再声称工作台整体不受影响；发布硬门（真实模型、同 tag、fresh 新装、三层验收、G0 回写、不声称桌面）齐全。

但仍有 7 个**中**等产品/语义问题：错误归因、反馈/整理局部降级未闭环（含 8 语母稿缺 2 条用户可见句）、`viewStatus=error` 文案仍二说、坏名单“修复态”下恢复默认后的面板清理条件与 dirty 定义冲突、回读不一致/冲突时“查看最新值”无可见载体、readError/degraded 是否隐藏“运行位置”两说。按裁决规则不能给 pass/pass-with-nits。

---

## 一、中阻塞（必须修）

### M1 失败归因仍把“复核/整理配置读失败”说成“白名单配置无效/无法读取”
- 位置：v10:85、92、114、118-125、171；COPY:142-143、175-182；源码 `domain/review/service.ts:63-86`（`resolveReviewSettings` 读 `review.enabled/mode/间隔/…` 多个键）、`:587-590`（`view()` 先 `settings()` 后 `analyze()`）；`platform/curator-model.ts:14-22`（route 读 `curator.curatorProvider/curatorModel`）；`curator/settings.ts:72-90`（`readCuratorSettings` 不读 provider/model）。
- 实锤（设计文本）：
  1. auto-delivery：v10:85 “`try review.settings()`，抛错→按 `whitelistFailureReason(snapshot)` skip+诊断”。`whitelistFailureReason`（v10:69）只在 `snapshot.readError` 时给 `read-error`，否则给 `config-invalid`。当白名单两键可读且有效（`state=on`），但其它 `review.*` 键读错时，`settings()` 抛错 → 诊断 reason=`config-invalid`，plain（v10:171 / COPY:143）写“模型白名单配置无效”。白名单实际有效，复核页同一故障的 0b 文案（v10:158）却说“复核配置读取失败”，两处归因相反。
  2. aux：v10:92 同样“非 off→`try review.settings()`，抛错→按 `whitelistFailureReason` skip”，落到同一错误归因。
  3. curator/condense：v10:114 “on→try `readGovernanceRoute(config)`，抛错→deny read-error”；v10:118-125 / COPY:175-182 的 read-error 句全写“无法读取模型白名单配置”。当白名单可读、仅 `curatorProvider/curatorModel` 读错时（v10:185 矩阵明确列为一种场景），实际是“负责挑选/改写的模型配置读不到”，不是白名单配置读不到。
- 影响：排障方向错（让用户修一个没坏的配置）；诊断白话与复核页 0b 互相打脸；违反“degraded/feedback 归因准确”。
- 最小修正：不要让 `review.settings()` 抛错走 `whitelistFailureReason`；为它单列 reason（如 `review-config-read-error`）并在诊断/通知用“复核配置读取失败，已跳过自动复核…”；`readGovernanceRoute` 抛错单列 `route-read-error`，nominate/condense 文案改为“无法读取负责挑选/改写的模型配置（或模型白名单配置）…”（read-error 句不再指认“白名单配置”）。G0-12 增断言：白名单可读 + 选择性 settings/route 读错时，诊断 reason/plain 与复核页 0b 同指“复核/整理配置读取失败”，不出现“白名单配置无效/无法读取”。
- 严重度理由：中（错误信息把用户引向错误修复对象；不是主路径，但在设计明确支持的故障注入/选择性读错场景必然出现）。

### M2 反馈/整理局部降级的两条用户可见句不在 COPY 母稿，8 语与静态 key 测试必然漏
- 位置：v10:73（`部分反馈数据读取失败，暂时只显示部分内容。`、`上次整理结果读取失败，暂时无法显示。`）；COPY 全文无这两句（已逐条检索）；COPY:1 “唯一中文母稿…代码里的 `t('中文')` 必须逐条出现在本文件并补齐 8 语”；COPY:192 “逐条收录本文件 §2–§6 全部中文 key”。
- 实锤：两条都是新增的、会显示的失败提示；v10 自己的 §4 清单和 G0-12/G0-15 都要求 feedback/report 降级有真机与 8 语断言，但 COPY 没有对应 key、没有 8 语定义。实现者只能自行造词，破坏“母稿唯一”。
- 影响：反馈读取失败、上次整理结果读取失败在 7 个语种无文案或静默回退中文；G0-15“COPY-DECK 对齐”无法通过，或测试被绕过。
- 最小修正：把两句加入 COPY §2（反馈区/工作台“上次结果”），纳入 §7 的逐条 key 清单与静态 key 测试；在 G0-12/G0-15 明确逐语断言。
- 严重度理由：中（用户可见失败态的 8 语交付缺口，冻结稿自相矛盾）。

### M3 反馈局部降级的契约形状三说，且未禁止把读取失败显示成“反馈 0 / 还没有反馈记录”
- 位置：v10:73 “空 feedback + `feedback.degraded:true`（`review.view` 响应局部字段）”；v10:212 “`FeedbackView.degraded` … `ReviewData feedback.degraded`”；v10:219 G0-12 “`feedbackDegraded`”；源码 `shared/contract.ts:96`（`FeedbackView` 是单条反馈）、`:104`（`ReviewViewData { feedback: FeedbackView[]; view: ReviewViewPayload }`）；`client/workbench/pages/Review.tsx:41`（统计“反馈”取 `model.feedback.length`）、`:67`（空态“还没有反馈记录。”）。
- 实锤：
  - 变体至少四个名字；`ReviewViewData.feedback` 目前是数组，JSON 数组不能承载 `.degraded`；若按 `FeedbackView.degraded` 逐条标，则“空 feedback”时没有任何条目可标，客户端收不到降级信号。必须写死为一种容器形状。
  - v10:73 只说“反馈区显示提示”，没有说失败时**不渲染**“反馈 0”和“还没有反馈记录。”；ReviewPage 仍从空数组算统计，读者会把读取失败读成“没有反馈”。这与本轮对 readError/degraded 坚持的“不合成空态/0 统计”是同一原则。R23 在 round-8 已明确要求“不出现空反馈‘还没有反馈记录’误报”，v10 未把它写进规范或 G0。
- 影响：客户端可能消费不到标志或消费错；失败被显示成“没有反馈”，是用户可见的事实错误。
- 最小修正（二选一写死）：A）保留 `feedback: FeedbackView[]`，新增**顶层** `feedbackDegraded?: true`（≤ shared 余量）；B）改 `feedback: { rows: FeedbackView[]; degraded?: true }`，同步 `normalizeReview`/`Review.tsx`/`contract.ts`/G0-12。无论哪种：反馈区降级时用提示**替换**列表/空态，统计“反馈”显示 `—`（或明确带“读取失败”），G0-12 增 DOM 断言“无‘还没有反馈记录’，无‘反馈 0’”。
- 严重度理由：中（失败态语义错 + 契约不落地）。

### M4 `viewStatus=error` 的文案仍未写死：查询失败没有服务端标志，却仍写“按 degraded/readError 文案”
- 位置：v10:74 “`error`（查询失败或 `refreshFailure`）→按 degraded/readError 文案+重试”；COPY:134 同句；v10:165 又写“Section 视 `viewStatus='error'` 走同 0b/重试”。
- 实锤：`review.view` 请求失败/客户端查询失败时，根本没有服务端 `whitelist.readError/degraded` 字段（round-8 R24 M5 已指出）；此时“按 degraded/readError 文案”无法判定，v10:165 的“0b”与 v10:74/COPY:134 的“按 degraded/readError”两说。另 v10:165 只规定 Section 在 `refreshFailure` 时走 0b；ReviewPage 自身 `refreshFailure`（旧缓存 + 现有“刷新失败，仍显示上次读取的内容” + 旧统计/旧 headNote，见 `Review.tsx:28-47`）是否短路、是否仍把旧统计当实时，没有规定。
- 影响：实现者会在“首帧查询失败/刷新失败/有旧缓存”三种情况下各自猜文案或继续显示旧值；这正是第八轮的要求修改项，v10 未真正闭合。
- 最小修正（写死状态表）：客户端查询失败且无服务端标志 → **固定 0b** + `重试`、不渲染旧缓存/开关/摘要；服务端 `readError` → 0；服务端 `degraded` → 0b；`refreshFailure` 且缓存了服务端 `readError/degraded` 时以缓存标志的 0/0b 为准，否则固定 0b。补齐缓存/无缓存的错误表；ReviewPage 同样明确“查询失败/refreshFailure 不把旧统计当实时”（要么同短路，要么保留现有“仍显示上次读取的内容”并明确不宣称实时、headNote 用 0b/0 而非旧 enabled）。
- 严重度理由：中（核心错误态行为二说，直接落在本轮审查点）。

### M5 坏名单“修复态”下恢复默认后的面板清理条件“干净”与 `dirty` 定义冲突，可留下陈旧草稿
- 位置：v10:149（“`invalidCount>0` 时 `dirty=true`”）；v10:140（“仅 `invalidCount>0` 且 `draft===savedValid`（修复态）允许重置”）；v10:142（“面板打开且干净时重置成功后关面板/清草稿/`已选 0`”）。
- 实锤：`invalidCount>0` ⇒ `dirty=true`（v10:149）。因此在唯一允许“面板打开 + 重置”的坏名单修复态（`draft===savedValid && invalidCount>0`），面板按 dirty 标志并不“干净”。若实现把“干净”理解为 `dirty===false`，重置成功后不会关面板/清草稿/`已选 0`：host 已清空、mode 已关，但面板仍勾着旧合法项、`已选 N` 仍显示旧数，甚至可把旧名单再保存回去，与成功句“已关闭白名单模式并清空模型白名单。”矛盾。该路径覆盖 modeOn true/false/null 三种坏名单恢复，正是本轮“用户是否真能脱困”的核心。
- 影响：主恢复路径可能显示“已清空”但面板仍保留旧选择，造成误解和二次污染。
- 最小修正：把清理条件改为“面板打开且 `draft===savedValid`（含仅坏条目的修复态）→ 关面板/清草稿/`已选 0`”；另在 G0-7/G0-12 增：modeOn true/false/null × 仅坏条目 × 面板已开 × 恢复默认成功 → 面板关闭、`已选 0`、视图 empty；以及用户改过勾选时恢复默认禁用。
- 严重度理由：中（核心恢复路径的状态残留/成功提示与界面不一致）。

### M6 “刷新状态”不一致与保存冲突时让用户“查看最新值”，但打开面板时看不到最新值
- 位置：v10:150（冲突“保草稿、刷新最新 snapshot/revision/view”；回读不一致“刷新 revision/view（保草稿）”+ `已确认与当前选择不一致，请查看最新值后重新保存。`）；COPY:86（“`已选 {n}`（draft 总数；`savedCount` 另计）”——但全稿没有 `已保存 N` 或对比展示的文案/key）；COPY:89-90；v10:148 三组均按 draft 勾选组织。
- 实锤：回读不一致时“保草稿 + 刷新 revision/view”；面板的勾选与 `已选 N` 都是 draft，最新 host 名单（`savedValid`）只在后台更新，没有规定任何“当前已保存：…”只读行、diff、或“采用最新值/用我的选择覆盖”的控件/文案。用户照着“请查看最新值后重新保存”去看，看到的仍是自己的旧草稿；要看到最新值只能取消并丢弃草稿（确认放弃后）再重开——文案没有给这条路，且“放弃修改”是另一含义。冲突路径同样。`savedCount 另计` 是无对应显示的悬空要求。
- 影响：多端/并发编辑/回读不一致时，用户无法“查看最新值”再做决定：只能盲目再次保存覆盖别人改动，或丢弃自己的草稿。属于 R24 M7 同类的“恢复指令无操作入口”，v10 只修了刷新按钮，没修“看见最新值”。
- 最小修正（写死一种）：在面板内增只读“当前已保存（{n} 个）：…”行（或新增/移除 diff），并给两个动作 `采用最新值`（草稿重置为 host）/`用当前选择覆盖`（显式再次保存）；对应文案入 COPY（补上 `savedCount` 的显示 key）与测试。若不加显示，则把文案改成可执行路径，例如“已确认与当前选择不一致。可取消并重新打开查看最新值，或再次保存用当前选择覆盖。”并明确“再次保存”是覆盖语义、冲突与不一致各自的行为。G0-7 真机加：保存回读失败→刷新状态→不一致→用户能看见最新值并分别走两条路。
- 严重度理由：中（恢复指令不可执行；并发/回读异常下用户无法做知情选择）。

### M7 readError/degraded 要不要隐藏“运行位置”两说；该字段不属于 Section，且 COPY/§4 未写
- 位置：v10:134 “Section **隐藏**开关值/摘要/选择模型/保存/恢复默认/**运行位置**”；v10:165 “Section 隐藏开关/字段只显示 0/0b…”，未列运行位置；COPY:44-45、101、125-126 均只写隐藏开关/摘要/选择模型/保存/恢复默认/字段，无运行位置；v10:210 / §4 “review 卡 8 字段不动；之后… ModelWhitelistSection”（`运行位置` 是 8 字段之一，在 Section 之前，由 `SettingsField` 渲染）；COPY:42/107 等依赖运行位置控件。
- 实锤：运行位置不是 Section 内的字段，Section 无法“隐藏”它；若按 v10:134 实现，readError/degraded 时 review 卡会只剩 7 个字段（跨字段隐藏，且 COPY 未给文案/说明）；若按 COPY/§4 不隐藏，则 `whitelistView.reviewMode` 在 degraded 时为 `null`（v10:71），`reviewModeDraft`、inject 校验与 `saveReviewModeAction` 在“白名单状态未知”时如何阻止保存 inject 未定义（v10:151）。
- 影响：错误态用户可见控件（运行位置是否还能改）两种实现；若保留可改，可能把运行位置保存成 inject 而当时白名单不可读/开启，恢复后自动复核直接停摆。
- 最小修正（二选一写死）：A）确实要隐藏：改为“readError/degraded 时由 Section 协管、隐藏 review 卡的运行位置字段（其余 7 字段照常）”，同步 COPY:44/45/101/125-126 与 G0-7 断言；并说明隐藏时不做 reviewMode 保存。B）不隐藏：删除 v10:134 的“运行位置”，并规定 readError/degraded 时 `saveReviewModeAction` 对 inject 的处理（建议 fail-closed：不允许保存 inject，或保存前要求最新白名单快照可读）。
- 严重度理由：中（错误态用户可见行为两说，且涉及“白名单未知时仍能写 inject”的边界）。

---

## 二、低严重度 / 可选（不单独阻塞）

- **L1 更多说明与 COPY 不逐字一致**：v10:175 “（含手动压缩技能 /evolution condense）…不在名单则跳过” vs COPY:20 “（包括手动压缩技能 /evolution condense）…不在名单只跳过”。COPY 自称唯一母稿；v10 应逐字引 COPY 或反向统一；否则 `t('中文')` 对齐测试会二选一。
- **L2 旧 `models` 措辞未清零**：COPY:149 “`models` 只显示 provider/model，截断 ~80”仍把 `models` 当字段；v10:166 与 COPY:140/142 已改为 `roundModels/whitelist/disallowed`。改为“模型字段只显示 provider/model，各字段总长≤80”，并删旧 `models`。
- **L3 COPY:66/109 的“dirty 时开关”过宽**：v10:133/COPY:99 明确 `modeOn===true` 时 dirty 也可关、仅 busy 阻止；COPY:66/109 泛写“dirty 时…切换白名单模式/禁用或阻止开关”。限定为“关闭→开启”及“busy/保存中”，否则实现可能阻止关模式（用户仍可取消草稿，不致死锁）。
- **L4 保存/回读边界小缺口**：① 正常保存成功路径未明写“关面板/清草稿/`已保存。`/刷新 view”（只写了回读刷新一致时如此，v10:150）；② 写成功回读失败只说“不盲重试”，未写是否禁用 `保存`（建议禁用，只留 `刷新状态`、编辑/取消；否则用户仍可点保存=盲重试）；③ 面板重试仍失败时的反馈未写（v10:134/COPY:46 只写成功）；④ 重试成功会丢弃草稿但事前无提示（round-8 L7 仍存，建议提示“重试会丢弃未保存的修改”或先确认）。
- **L5 modeOn===null 时“打开选择模型只规范化名单”与“空草稿阻止保存”可能打架**：COPY:108 泛写“白名单开启中保存空草稿→阻止”；但 modeOn null 不是开启，且 v10:138 要求全坏名单时也能通过面板保存规范化（可能为 `[]`）后再恢复默认。写死“空草稿阻止仅当 `modeOn===true`；modeOn===null 允许保存规范化名单（含空），随后仍提示恢复默认”，并加 G0 用例；否则用户只剩恢复默认一条路（仍可脱困，故低）。
- **L6 更多说明未提 feedback/pin/unpin 属写**：COPY:20 仍只列“查看和搜索技能、读取记忆视图不受限”；而 v10:100/COPY:146 将 `feedback/pin/unpin` 归写并拒绝。弱模型给技能反馈/固定会被拒，用户/模型意外（round-8 L6）。可在更多说明补半句或把 toolText 写具体（如“技能反馈/固定（feedback/pin）”）。
- **L7 G0-11 “真实 timer”仍不精确**：v10:219 “自动真实 timer（启用 llmReview、绕过 first-run 门）端到端”未说明是“fake timer 驱动真实 `setInterval` 回调/临时短 interval”，还是直接调 `service.run()`；后者不能称真实 tick（round-8 L5）。另“默认治理路由 profile 配置路径”仅写“改 profile 配置”，具体键位置留待 G0 回写；建议 G0-11 结果写实路径与 timer 断言方式。
- **L8 基线元数据陈旧**：v10:4 “设计基线 HEAD `0f1257a09`”，实际仓库 HEAD `7befffaa3`；仅审计文档差异、源码未变，改为“基线 `7befffaa3`（源码同 `0f1257a09`）”。
- **L9 key 数未固定，实测口径可能低估**：COPY:192 仍“约 100–130（实现前固定）”；实测 COPY 中带中文的独立反引号片段 ≥150（含英文工具错误、说明文字与标签；去噪后用户可见 key 仍可能高于 130），加上 M2 的两句会再增。按 COPY 自己的“逐条 key 清单”在实现前生成并固定，复测 client 预算（client 余 1808）。
- **L10 `whitelist?` 可选与文件清单小缺口**：v10:72 “降级载荷 `{degraded:true, whitelist?:…}`”，但 ReviewPage/Section 全靠 `whitelist.degraded/readError` 短路；建议新服务端降级载荷中 `whitelist` 非可选或客户端先判顶层 `degraded` 再走 0b，避免旧宿主路径误落。v10:212 客户端文件清单未列 `client/models/review.ts`（`normalizeReview` 需适配判别式/反馈降级，G0-12 也点名 normalizeReview/tsc），补列与预算。
- **L11 诊断白话小重复**：`review-disabled` → “自动复核已跳过：自动复核已停用（本轮模型：X）”；可简为“复核已停用”。单弱轮 not-allowed 会有“本轮使用了名单外的模型：X。（本轮模型：X）”，信息重复但不算错（round-8 L1 已接受外层+差集口径）。
- **L12 反馈/整理局部失败提示无重试引导**：ReviewPage/CuratorPage 顶部有 `刷新`，但两条局部失败句只说“暂时…”，未点名刷新；可选在句尾加“可点刷新重试”或提供内联重试。

---

## 三、文字线框 / 缺失状态表

### 3.1 Section `viewStatus`（v10:74/165 合并后的应有表；当前 74 与 165 不一致，M4）
```
数据来源：q.review（现有 whitelist 快照）
┌──────────────────────┬──────────────────────────────┬──────────────────────────────────┐
│ 条件                 │ Section 显示                 │ 开关/字段/摘要/动作              │
├──────────────────────┼──────────────────────────────┼──────────────────────────────────┤
│ loading（无可用数据）│ 正在读取白名单状态…          │ 不渲染；不得显示旧/假“已开启/关”│
│ 查询失败/无服务端标志│ 固定 0b + 重试               │ 隐藏；不渲染缓存/旧值           │
│ 服务端 readError     │ 0（readError 句）+ 重试      │ 隐藏；不渲染缓存/旧值           │
│ 服务端 degraded      │ 0b（复核配置读取失败）+ 重试 │ 隐藏；不渲染缓存/旧值           │
│ refreshFailure+旧缓存│ 有 readError→0；有 degraded→0b；否则 0b │ 不把旧值当实时；不显示旧开关     │
│ ready 正常           │ 现稿状态/字段/面板           │ 按 modeOn 三态                   │
└──────────────────────┴──────────────────────────────┴──────────────────────────────────┘
ReviewPage：服务端 readError→0+重试；degraded→0b+重试；查询失败/refreshFailure 的旧统计
如何处理须与 Section 同表写死（M4）。
```
### 3.2 反馈/整理局部降级（M2/M3 的应有形态，当前缺失）
```
feedback 读取失败（不升级 view/whitelist.degraded）：
  反馈区：只显示「部分反馈数据读取失败，暂时只显示部分内容。」（替换列表与“还没有反馈记录。”空态）
  “反馈”计数：显示 —（不得显示 0）
  复核页其余统计/发现/白名单 Section 正常
curator.view report() 读取失败（局部 reportDegraded:true，无 llm）：
  “上次结果”：显示「上次整理结果读取失败，暂时无法显示。」（不得回退到旧 lastSummary/空态）
  其余状态/运行记录正常
```
### 3.3 坏名单恢复默认 + 面板已开（M5）
```
modeOn=true/false/null 且 invalidCount>0、draft===savedValid：
  恢复默认=允许（修复态）；成功 → 关面板、清草稿、已选 0、view 为空（“干净”=draft===savedValid，不是 dirty=false）
用户改过勾选（draft!==savedValid）：
  恢复默认=禁用 + 先保存或取消模型选择，再恢复默认。
```
### 3.4 回读/冲突时“最新值”的可见位（M6 建议）
```
面板顶部/底部只读行：当前已保存（{n} 个）：chips/全部（与 draft 区分）
一致 → 已保存。关面板清草稿
不一致/冲突 → 显示最新值只读行 + 两个动作：采用最新值（重置草稿） / 用当前选择保存（明确覆盖）
```

## 四、替代建议（不改需求前提）
- **M1**：与其给每个子故障加新 reason，也可保留 reason 集合但把 read-error/config-invalid 的**用户句改成不指认具体键**的中性句（如“无法读取复核配置，已跳过自动复核；请检查配置服务后重试”/“复核配置无效…”），由诊断 detail 增加 `source` 字段区分（`whitelist`/`review-settings`/`curator-route`）；但 `review.settings()` 抛错当前落在 `config-invalid` 仍会误报“白名单配置无效”，至少要改成中性“复核配置无效”或单列 reason。推荐单列 reason + 准确句，排障最清晰。
- **M2/M3**：若 shared 预算紧，A 方案（数组 + 顶层 `feedbackDegraded?:true`）比把 `feedback` 改成对象改动面小；但仍须在 `ReviewViewData` 与 `normalizeReview` 显式消费，且反馈区替换空态/统计显示 `—`。
- **M5**：也可用“重置成功后若面板仍开则强制关面板”的规则，不依赖“干净”措辞，减少实现歧义。
- **M6**：若不想新增 diff 组件，最低可只做只读“当前已保存：…”一行 + 把动作收窄为“取消（重新打开看最新值）”；比“再次保存覆盖”更安全，但需写明覆盖语义。

## 五、仍成立（本轮认可，不反复改）
- 非布尔 mode 修复出口：`modeOn===null` 隐藏开关/字段、保留 `打开选择模型` 与 `恢复默认`，仅恢复默认写 `mode=false` 成功后 `unset list`；成功/失败文案与不带“已开启/已关闭”谎称；`mode="yes"` 测试要求已写（v10:70、133、138-143；COPY:49、100-101）。`draft=valid; dirty=invalidCount>0` 修复态可重置；用户改勾选禁用、busy 提示、确认默认焦点取消/Esc 回按钮均明确。
- `modeOn===true` 直接关（含 raw true 坏名单/on-empty；仅 busy 阻止；dirty 可关；只写 mode=false 不动名单/草稿/运行位置）；`modeOn===false` off→on 按 `enable` 分派（read-error/empty/invalid/inject 四种 alert；read-error 不展开、empty/invalid 展开；不改运行位置）；`reviewModeDraft` 同次 view 存储值、等值/被拒清 draft、恢复已保存值、三句提示（v10:133、151；COPY:99-109、116）。
- readError/degraded 的 0/0b 文案、面板两套独立文案（readError 说“模型白名单配置”，degraded 说“复核状态”）、重试成功关面板/丢草稿/`已重新读取配置；未保存的修改已丢弃。`、只重试或关闭（不写）、不写 []/不清空：正确且已区别于旧句（v10:134、157-158；COPY:44-47、125-126）。
- 反馈失败不隐藏 Section/ReviewPage、report 失败只影响“上次结果”的分层方向正确；curator report 的 `llm.message` 唯一载体、手动 ResultCard/“上次结果”/report 命令可见、`NEEDS_LIVE_SESSION` 优先于 skip、`MODEL_WHITELIST` 不作为模型不可用：v10:128、199-200、COPY:183-187。
- 8 条 op×reason 完整句 v10:118-125 与 COPY:175-182 逐字一致；read-error 不含“不在白名单/加入白名单”；empty/config-invalid 有下一步；route 仅在 not-allowed；诊断 plain 同句；旧合并句/旧“等 N 个”/旧“已开启”主文案清零；`通过插件工具` 统一（除 L2 的 `models` 内部备注与 L1 的更多说明两词差异）。
- 更多说明已从“工作台不受影响”改为“工作台、自动整理、手动整理（含 condense）的模型步骤核对，不靠模型的规则照常运行”，并写明 shell/脚本/run_code/文件/DB/外部同步旁路、读记忆视图/搜索不受限；不再把反馈/整理/手动写说成不受限；无“模型完全不能改”绝对句。
- 发布：真实模型硬门（除用户明确豁免并记录）、同 tag host+tools+UI、registry 新装 fresh profile + 新版本号不与 0.78.0 混装、三层验收、G0-5/7/8/11 回写、G0-11 默认治理路由 fresh 可见性失败即停下、不声称桌面/母语/390/暗色/读屏；G0-1..15 全未真机如实标注（v10:222、226-227；COPY:200-203）。
- 8 语/可访问性结构：`role=group/aria-labelledby`、`aria-describedby`、`aria-expanded/controls`、`aria-live`、`aria-busy`、44px、焦点回按钮/确认默认焦点/Esc、`role=alert/status`、390 换行与面板内滚；`正在读取白名单状态…` 已入 COPY:134；`正在保存，请稍候。`、`保存中…`、`刷新模型目录` vs `刷新状态`、`保存失败` vs `保存结果未确认` 已分清。

## 六、需验证 / 未验证
- 以上 M1-M7 均为**设计文本/契约层面的实锤**（可直接对读 v10、COPY、源码），不依赖真机；其中 M1 的选择性 settings/route 读错在真实 `liveConfigPort`（`row-kit.ts:114-122`）下通常整棵 `configEditor.entries()` 一起抛（会走 readWhitelist 的 readError），只有在按 v10:219 G0-12 的故障注入/可分键读错 harness 下才出现——但设计明确把它列为受支持场景并要 G0 断言，故仍须修正。M6 是否已有未写入设计的“当前已保存”展示需实现时确认；M7 取决于作者选 A/B。
- G0-1..15 全部未真机；feedback/report 局部降级实际 DOM、`viewStatus=error` 查询失败（无缓存/有缓存）、保存回读三结果与刷新状态、modeOn null 全链路、坏名单恢复（面板开/关 × true/false/null）、guard 选择器/预算 AST、normalizeReview 判别式/tsc、8 语 key 实计与母语、390 de/ru、暗色、读屏、真实模型/桌面、G0-5/7/8/11 回写均未验。
- 发布证据：真实提供方强轮触发+弱轮跳过/写拒、G0-11 真实 timer、fresh profile 默认治理路由可见性、registry 新装 fresh、同 tag 内容、rc5 设置页 baseline 均未跑（设计如实列为硬门）；本轮不据此放行或否决，只记“未验证”。

## 七、必须修清单（最小修正，按优先级）
1. **M1**：拆 `review.settings()` 抛错/`readGovernanceRoute` 抛错的归因，不再借 `whitelistFailureReason` 或 read-error 句说“白名单配置无效/无法读取”；诊断 plain 与复核页 0b 同源；G0-12 增断言。
2. **M2**：把 `部分反馈数据读取失败，暂时只显示部分内容。`、`上次整理结果读取失败，暂时无法显示。` 补入 COPY §2 与 §7 逐条 key/8 语/静态测试；G0-12/15 覆盖。
3. **M3**：定死反馈降级字段形状（推荐 `feedbackDegraded?:true` 顶层或 `feedback:{rows,degraded}`），删 `FeedbackView.degraded`/`ReviewData` 等混名；反馈降级替换空态、统计不显示假 0；G0-12 DOM 断言；同步文件清单与 normalizeReview。
4. **M4**：统一 v10:74 / COPY:134 / v10:165 为无标志查询失败固定 0b（有缓存按服务端标志 0/0b）；补 ReviewPage 的查询失败/refreshFailure 行为；G0-7 真机覆盖。
5. **M5**：清理条件改为 `draft===savedValid`（含仅坏条目修复态），或直接“重置成功强制关面板”；G0 覆盖三种 modeOn × 面板已开。
6. **M6**：给“最新值”可见只读展示 + 明确动作（采用最新值/覆盖保存），或改成可执行的取消重开文案；补 `savedCount` 的显示 key；G0-7 真机、COPY/8 语同步。
7. **M7**：二选一写死 readError/degraded 下运行位置是否隐藏（A 隐藏：改 v10:134 为“Section 协管 review 卡运行位置字段”+COPY+G0；B 不隐藏：删 v10:134 的“运行位置”+规定白名单不可读时 saveReviewModeAction 对 inject 的 fail-closed 行为）。
- 低项建议同轮清：L1（更多说明逐字 COPY）、L2（删旧 `models`）、L3（dirty 开关限定 off→on）、L4（保存成功路径/回读时禁保存/重试失败与丢草稿提示）、L5（modeOn null 空保存）、L6（feedback/pin/unpin 属写说明）、L7（真实 timer/profile 路径写实）、L8（基线 HEAD）、L9（key 逐条清单与计数）、L10（降级载荷 `whitelist` 非可选/补 normalizeReview 文件）、L11/L12（文案与重试引导）。

**结论**：v10 的骨架、非布尔 mode 出口、readError/degraded 分层、8 条句子与发布硬门均值得保留；但 M1-M7 是实锤的产品/语义/错误态/8 语交付缺口，存在高或中阻塞，故本轮 **changes-required**，不通过；修完上述最小项后建议重新冻结升版并另起全新独立评审。
