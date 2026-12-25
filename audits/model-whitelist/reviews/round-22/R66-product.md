# R66 · 产品 / 语义 / 发布 / UX 独立评审（v23）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v23.md`（sha256 `17e4dbd6…56ce1`，已核）+ `COPY-DECK.md`（sha256 `237156cc…61b6`，已核）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（只读核对源码；未实现、未跑宿主/浏览器/安装/测试）。
- 透镜：产品 / 语义 / 发布 / UX。协议/架构/账本项由 R61/R62 另评；本报告只对**我自己在源码与两稿中核过的内容**下结论，不引用他人未核结论。

## 0. 裁决

**`changes-required`**：无高阻塞；**3 项中阻塞**（M1 五项计数用词错误、M2 坏 `review.last` 字段落点与渲染未闭合、M3 工作台 skip 展示三处未闭合：`llm.message` 未本地化 / `lastSummary` 载体矛盾 / 「上次结果」合成无模板），另有若干低项与 COPY 未同步。均可在 v24 小改闭合，不要求改已确认范围、reset 清空口径或发布硬门。

| 级别 | 编号 | 一句 |
|---|---|---|
| 中 | M1 | `curatorSummaryText` 把 `stale` 叫「待处理」、把 `pending` 叫「暂停」；同页 ResultCard 叫「过期/待确认」，且 `pending` 实为待批准提案，「暂停」误导 |
| 中 | M2 | `lastRunDegraded` 声明在**外层** `ReviewViewData`，生产者却是返回**内层** payload 的 `service.view()`；wire 形状/`ReviewViewOk` 未列，`normalizeReview(view,feedback)` 拿不到，ReviewPage 渲染规则未写 |
| 中 | M3 | 工作台「上次结果」/ResultCard：`llm.message` 是域层中文直出 8 语界面；`summaryOf(report)` 改对象但 `lastSummary` 仍 `string` 且“口径不变”；“message+计数”无定稿模板/条件 |
| 低 | L1–L4 | COPY:59/:101/:91/:92 未同步；“空保存”命名与打开面板的保存路径相撞；重名/`{m}`/empty-list 模板；主路径 curator、G0-11 timer/路径/condense 映射、G0-15 快照、key 计数、文档版本号等 |

---

## 1. 中阻塞（逐条：位置 / 实锤 / 后果 / 最小修正 / 需验证）

### M1（中）五项计数词表：`待处理`/`暂停` 误述 `stale`/`pending`，与同页既有标签三套并行

- **位置**：v23:137、v23:224；COPY:197、COPY:206；G0-11（v23:231、COPY:197）。
- **v23 原文**：`curatorSummaryText(report)` = `待处理 {stale} 个、归档 {archived} 个、暂停 {pending} 个、已合并 {consolidated} 个、失败 {failed} 个`；第二行 `不靠模型的规则已照常运行（{curatorSummaryText(report)}）。`；仅 `report.llm?.status==='skipped'`；`run().message` 被 skip 句覆盖。
- **实锤（源码）**：
  1. `packages/evolution/src/client/workbench/pages/Curator.tsx:47-53`：ResultCard 五组既有标签是 `过期`（stale）、`归档`（archived）、`待确认`（pending）、`已合并`（consolidated）、`失败`（failed）；`:30` `kindLabel('stale')` 也是 `过期`；`:36` lifecycle 是 `已过时`。
  2. `src/client/models/curator.ts:81-84` + `src/client/i18n/catalog/errors.ts:61-62`：既有 `lastSummary` 本地化词表是 `过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}`。
  3. `src/domain/curator/run.ts:67-77, 86-109, 112-135`：`pending` 的唯一来源是 `settlePlan` 在 `plan.policy.requiresApproval` 时 `host.home.propose()` 产生的**待批准提案**（archive / consolidate）。不是“暂停”，也不是“skipped/paused”。
  4. `Curator.tsx:139-142` 页面既有 `自动整理已暂停` / `暂停自动整理`（`paused`）；`:175-178` 既有 `不再整理`（suppressed）。`暂停` 在该页已被占用为另外两个不同状态。
- **后果**：skip 时第二行将读作 `不靠模型的规则已照常运行（待处理 2 个、归档 1 个、暂停 2 个、已合并 0 个、失败 0 个）。` 同一次 run 的 ResultCard 五组却显示 `待确认 · 2`；用户会以为 2 项被暂停（或以为自动整理被暂停），实际是 2 条待批准提案，需要去「待我确认」处理。`待处理` 与 `pending` 的直觉也相反（真正“待处理/待确认”的是 `pending`）。同一页同一 run 出现 `待确认`/`待批`/`暂停` 三套叫法，违反 C 端白话与术语一致；R63 L1 的最小修正原本建议复用既有词表，v23 改成第三套，属于新引入而非闭合。
- **最小修正（二选一，推荐 A）**：
  - A. `curatorSummaryText` 改为 `过期 {stale} 个、归档 {archived} 个、待确认 {pending} 个、已合并 {consolidated} 个、失败 {failed} 个`（与 ResultCard 完全对齐；`待批` 若保留则全页统一为 `待批`，但不要再用 `暂停`）；或直接沿用既有 `过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}` 并加“个”。
  - B. 第二行不用五项全称，改为 `不靠模型的规则已照常运行（过期 2 个、待确认 2 个、归档 1 个、已合并 0 个、失败 0 个）。`——仍然必须用既有词。
  - 同步 v23:137/224、COPY:197/206、G0-11；G0-11 增“同一 run 的 ResultCard 分组标签与第二行五词一致”的快照断言；`summaryOf` 字段名保持 `stale/archived/pending/consolidated/failed` 不变。
- **需验证**：G0-11 真实 stdout/DOM 快照；8 语第二行各语言用同一词表（不得各语言各造）。

### M2（中）坏 `review.last`：`lastRunDegraded` 的落点（外层 vs 内层）、读取路径与页面渲染三处未闭合

- **位置**：v23:72（wire 形状与 `ReviewViewOk/Degraded`）、v23:224（`service.view()` 生产者 + `ReviewViewData.lastRunDegraded` + Review.tsx 文件项）、v23:231（G0-12）；COPY:144；`Review.tsx`/`normalizeReview` 规则缺失。
- **实锤（源码）**：
  1. `src/domain/review/service.ts:587-606`：`view()` 返回 `ReviewView`（即内层 payload）；`src/shared/contract.ts:103-104`：`ReviewViewPayload` 为内层，`ReviewViewData { feedback; view }` 为外层；`src/platform/routes.ts:376` 外层由 routes 拼 `{ feedback: feedbackViewOf(deps), view: serviceOf(...).view() }`；`src/rows/review.ts:119` `view: () => review.view()`。
  2. `service.ts:160-168, 592-593`：`parseJsonObject(raw)` 对坏 JSON、数组、非对象返回 `null`，不抛；现 `view()` 只做 `lastRun = parseJsonObject(lastRaw)`，无标记。
  3. `client/workbench/pages/Review.tsx:52-59`：`findings.length===0` 时用 `lastRunPresent` 决定 `这次复核没有需要关注的问题。` / `还没有复核记录。`；`client/models/review.ts:22-28` 现 `normalizeReview(data)` 只接外层 `ReviewViewData`，v23 改为 `(view: ReviewViewOk, feedback: FeedbackView[])`。
- **矛盾**：v23:224 明确把 **`ReviewViewData.lastRunDegraded?: true`** 放进 `shared/contract.ts` 的**外层**；但同一行又说生产者是 `service.view()`（返回**内层** `ReviewViewPayload`），并说 `domain/review/service.ts` 在 `view()` 里产出 `lastRunDegraded:true`。v23:72 的 wire 形状（`ReviewViewData { feedback; feedbackDegraded?; view: ReviewViewPayload }`）和 `ReviewViewOk = 既有内层字段 + whitelist?`、`ReviewViewDegraded = {degraded:true; whitelist?}` **都没有** `lastRunDegraded`；rows 只写 “`safeReviewView(() => review.view())` 后包 whitelist”，没有把字段从内层提升到外层。`normalizeReview(view, feedback)` 只接收内层与 feedback，看不到外层字段。COPY:144 与 v23:224 只写 “复核页显示 `上次复核结果读取失败，暂时无法显示。`”，**没写**在哪个区块、是否只替换空态、发现非空时是否仍显示、`上次复核` 统计是否仍为 `—`。
- **后果**：按字面实现至少三处必有一处违背：① 字段加在内层 → 与 `ReviewViewData.lastRunDegraded` 的 contract 声明不符，且 `ReviewViewOk` 判别式未列；② 字段加在外层 → `service.view()` 不能合法产出，`normalizeReview(view, feedback)` 与 `ReviewModel` 拿不到，Review.tsx 若读 `data.lastRunDegraded` 还得绕过 `normalizeReview`；③ 实现者猜一个，G0-12 断言“service.view() 生产者”与“外层字段”二选一落空。坏 `review.last`（`[]`、`"x"`、非法 JSON）仍可能落到 `还没有复核记录。` 假空态——正是 R62 M2 要闭合的承诺。另 “raw 非空” 未定义：空串 `''` 是 `raw !== null` 但不是“非空”，按“非空”写法会漏掉空串坏值。
- **最小修正（推荐 A）**：
  - A（内层，推荐）：把 `lastRunDegraded?: true` 移入 **`ReviewViewOk`**（不进 `ReviewViewDegraded` 判别式，不设 `view.degraded`、不设白名单 `readError/degraded`），contract.ts 的 `ReviewViewData.lastRunDegraded` 删除；`service.view()` 判定写死：
    `const lastRunDegraded = lastRaw !== null && parseJsonObject(lastRaw) === null`（含空串；`raw===null` 不置位；`{}` 归类见 L2）。
    `normalizeReview(view, feedback)` 读取 `view.lastRunDegraded` 映射为 `ReviewModel.lastRunDegraded`；ReviewPage：`上次复核` 统计仍 `—`；`findings.length===0 && lastRunDegraded` → 空态标题/正文用 `上次复核结果读取失败，暂时无法显示。`（可保留原副句“输入 /evolution review 可以立即复核…”），**不显示** `还没有复核记录。` 与 `这次复核没有需要关注的问题。`；若 `findings.length>0` 同时存在（损坏的 last 与已有发现并存）→ 在统计行下以局部 `role=status` 提示同句，不遮发现；无论哪种都不隐藏 Section/8 字段、不改白名单判定、不把整页降级。
  - B（外层，备选）：写明 `service.view()` 返回 `{ view, lastRunDegraded? }`（或 rows 从 `view()` 返回对象中 `delete`/提升该字段）→ 外层 `ReviewViewData` 由 routes 设置；`Review.tsx` 直接读 `data.lastRunDegraded`，不传 `normalizeReview`；同样补渲染规则。**二选一写死，不能两处都写。**
  - 同步 v23:72/224/231、COPY:144；G0-12 增 `[]` / `"x"` / 空串 / `{}` / 有效 / 无 raw 六例，并断言 `degraded` 非真、白名单 `readError/degraded` 不受影响、`上次复核` 值 `—`、ReviewPage 局部句。
- **需验证**：G0-12 注入 `home.read`/`parseJsonObject` 边界 + ReviewPage 实渲染；`{}` 是否算坏（见 L2）。

### M3（中）工作台 skip 展示三处未闭合：`llm.message` 未本地化、`lastSummary` 载体矛盾、「上次结果」message+计数无模板

- **位置**：v23:73、v23:116、v23:128、v23:137、v23:224、v23:231；COPY:142、COPY:197、COPY:198、COPY:207；`Curator.tsx:45-71, 119-132`；`client/models/curator.ts:50-51, 78-86`；`domain/curator/run.ts:139-141, 249-254`；`domain/curator/service.ts:61-77, 365-430`；`shared/contract.ts:105, 111`；`platform/routes.ts:377-394`；`platform/commands.ts:142-148`。
- **实锤与缺口（三小项，同属一个工作面）**：
  1. **`llm.message` 是域层中文，8 语工作台直出**：v23:119-127/137 规定 skip 文案是域层中文完整句，写入 `report.llm.message`；`curator.view` 把 `CuratorViewData.llm`（只有 `{status, code?, message?}`）下发；v23:137 指定“唯一显示载体=`llm.message`”、“`Curator.tsx` 上次结果优先 `data.llm.message`”、“手动 ResultCard 渲染 `result.message`/`llm.message`+五组”；COPY:197-198 同。`Curator.tsx` 现在所有文案走 `t()`（如 `:104-105, 127, 131, 139-142`），而 `llm.message` 已经插入 `{route}`（如 `负责挑选的模型（deepseek/…）不在白名单`），**无法**用静态 `t(key, {route})` 命中 catalog 的 10 条 op×reason key（COPY:207 把 “curator skipped” 列为动态 key 保护，但直出已插值中文并不经过 key）。`CuratorViewData.llm` 没有 `op/reason/route`，客户端无法重建本地化句；`code='MODEL_WHITELIST'` 对 10 条原因不够。非中文 7 语下「上次结果」与 ResultCard 将显示中文（这是本次新增的主路径文案）。另：`ResultCard` 若按字面“渲染 `result.message`”，**非 skip** 的 `result.message` 是 `service.ts:414` 的 `完成：stale N，归档 N，待批 N，合并 N，失败 N。`（中文+英文键），既与五组重复，又在 8 语界面出现中文+`stale` 机器词；必须写清只在 `llm?.status==='skipped'` 时渲染 message，非 skip 保持现状（只五组）。
  2. **`summaryOf` 对象 vs `lastSummary: string`**：v23:137/224 定义 `summaryOf(report)` 为**五项计数对象**，`shared/curator-summary.ts` 由 `domain/curator/run.ts`、client、platform 共用，`run.ts` “移除 summaryOf，改 import shared；不双实现”；但 `shared/contract.ts:105` `CuratorStateData.lastSummary: string | null`，`run.ts:251` 现为 `lastSummary: summaryOf(report)`，`Curator.tsx:127` → `plainCuratorSummary(t, data.lastSummary)` 按 `^run:` 正则解析字符串（`client/models/curator.ts:78-86`）。v23 同时写 “`lastSummary` 口径不变”（:116）与 “`plainCuratorSummary` 复用同一计数”（:137/:224），却**没有**写：`lastSummary` 新持久化格式是什么（对象不能赋给 `string`；若 `JSON.stringify` 或本地化中文，则 `plainCuratorSummary`/8 语/旧数据各有问题）、0.78.0 已写入的 `run: stale:…` / `dry-run:…` 旧状态升级后怎么读、`plainCuratorSummary` 从哪里拿“同一计数”（它只收到 `string | undefined`，没有 report）。COPY:197 “`plainCuratorSummary` 遇 skip message 原样保留” 又暗示它可能收到 message，但 `lastSummary` 何时会是 message 未写。按字面不可编译或会分叉。
  3. **“上次结果 message+计数”无定稿**：v23:137 说“优先 `data.llm.message`”，COPY:197 又说“上次结果 message+计数（不二选一）”“`lastResult` 优先 llm.message”；“优先”是 fallback 还是与计数并列？没有合成模板：是一条 `{message} · {counts}`、两行、还是换行？`CuratorViewData` 只增 `llm`/`reportDegraded`，没有 counts/`lastSummary` 新字段；`CuratorRunResult` 无 `lastSummary`；`StatRow` 的 value 是单字符串（`Curator.tsx:127-132`）。G0-11 要断言“DOM/白话”，但没有可断言的定稿文本；skip 句很长（如 not-allowed 的 56 字+计数），`上次结果` 行 `wide:true,text:true` 在 390 的换行也未写（COPY:35 的 `overflow-wrap:anywhere` 只覆盖 chips）。
- **最小修正（一条闭环，改动集中在 llm 载体 + summary 模块 + Curator.tsx）**：
  - a) `report.llm` 与 `CuratorRunResult.llm` 增结构化 `op:'nominate'`、`reason`（not-allowed/empty-list/config-invalid/read-error/route-unreadable）、`route?`；skip 时必有；`curator.view` 安全透传 `{status, code?, op?, reason?, route?, message?}`。`llm.message` 保留给 CLI `curator run/report`、report artifact 与诊断 fallback。工作台 `Curator.tsx` 用与诊断**同一张 10 条 op×reason 表**（`t(key,{route})`）本地化 skip 句；`normalizeCurator`/`normalizeCuratorRun` 透传 `op/reason/route`（缺失时回退 `llm.message`，如旧 report）。
  - b) `summaryOf(report)` 返回计数对象只作内存/新 API；**持久化兼容二选一写死**：推荐 `lastSummary` 持久化继续写旧 `run:`/`dry-run:` 串（`shared/curator-summary.ts` 提供 `legacySummaryOf(report)` 或保留 `formatLegacySummary`；`run.ts` 用它写 `lastSummary`），`curatorSummaryText(report)` 只服务 CLI/第二行，`shared` 另导出 `countsOfSummary(string): CuratorSummaryCounts`（解析旧串）与 `summaryText(t, counts)`——client `plainCuratorSummary` 用 `t` + 固定 key（8 语，`过期 {stale} 个、归档 {archived} 个、待确认 {pending} 个、已合并 {consolidated} 个、失败 {failed} 个`）格式化；旧 `run:` 串、`first-run-deferred`、未知字符串原样兼容。或者：新持久化 `JSON.stringify(summaryOf(report))`，`countsOfSummary` 同时接受旧 `run:` 串与 JSON，`CuratorStateData.lastSummary` 类型不改仍 `string`。**不要**写“对象 + 口径不变 + `string` 字段”三句并存，也**不要**持久化本地化中文（8 语）。
  - c) 定稿「上次结果」：skip → 本地化第 1 行（与 ResultCard/CLI 第 1 行同一句）+ 本地化五项（与 ResultCard 分组同词），格式写死，例如 `value = '{skipMessage} · 过期 {stale} 个、归档 {archived} 个、待确认 {pending} 个、已合并 {consolidated} 个、失败 {failed} 个'`，并给 `lastResult` 行 `min-width:0;overflow-wrap:anywhere`（390 可换行）；或两行（value 支持 `\n`，CSS `white-space:pre-line`）——二选一并写进 COPY/G0-11。非 skip 保持 `plainCuratorSummary(t,lastSummary)` 原样；`暂停/interval/first-run-deferred` 仍单行 `message`；`reportDegraded` 时 `上次结果` = `上次整理结果读取失败，暂时无法显示。`（不显示旧计数，或写明是否在次行保留旧计数——建议只显示该句，避免“读失败仍给计数”的歧义）。
  - d) ResultCard：仅 `llm?.status==='skipped'` 显示本地化 skip 句；非 skip 不显示 `完成：…` 中文句（保持现有五组）；`llm` 缺失（旧数据）按现有五组。
- **需验证**：G0-11 工作台 8 语（至少 de/ru 截图）：自动 tick 后“上次结果”、手动 run ResultCard（skip/非 skip/暂停/interval/first-run）、`reportDegraded`、0.78.0 旧 `curator.state`（`run:` 串）升级读取、390 长句换行；`curator run/report` CLI 两行仍为中文（CLI 无 8 语，允许）。

---

## 2. 低项清单（不阻塞；建议 v24 顺手清）

| 编号 | 位置 | 实锤/问题 | 最小修正 |
|---|---|---|---|
| L1-a | COPY:59 | “仅 mode off 且 count===0 且 invalidCount===0 且**无草稿**”与 v23:149/152“与 panelOpen/草稿是否存在无关”、COPY:54“panelOpen 空草稿同 … 禁用+`没有可清空的模型。`”冲突 | 改“草稿为空（含面板打开空草稿）” |
| L1-b | COPY:101 | “仅 busy 阻止”与 v23:142/COPY:112“仅 busy/refreshing 阻止”不一致 | 改“仅 busy/refreshing 阻止” |
| L1-c | COPY:91 | 冲突计数写 `已保存 {savedCount} 个 · 已选 {n} 个`，**缺** `（含 {invalidCount} 个无效配置）`；v23:161 与 COPY:92 都有 | 对齐 v23:161/COPY:92；`invalidCount=0` 省略括号 |
| L1-d | COPY:92 vs v23:131/COPY:165 | `最新已保存` 的“`还有 {m} 个`，m=总数−3”与“`{m}=合法模型数−3`（不含无效配置）”口径不一；坏名单+3 个以上合法模型时按“总数(savedCount)”会多算无效项 | COPY:92 改为“`m=合法模型数−3`（不含无效）”，与 COPY:165 同源 |
| L2-a | v23:152/COPY:57/COPY:111/COPY:54 | 标题“**空保存**”实际列的是空名单下的**恢复默认/关闭**（modeOn false 分支是“按钮禁用+`没有可清空的模型。`”，null 分支是“恢复默认（关闭白名单模式）？”）；而 v23:160/COPY:111 规定 `modeOn===true` 保存空草稿→`至少保留一个模型；或先关闭白名单模式。`。同一个“modeOn true + count=0 + panelOpen 空草稿”点**保存**时，152/COPY:57 字面读成 `关闭白名单模式？`，160/COPY:111 读成拦截句，二者撞车 | 152/COPY:57 的“空保存”改名“空名单恢复/关闭”；明写“保存空草稿只走拦截句（不触发关闭确认）；空草稿点恢复默认才走 `关闭白名单模式？`”；G0-7 加“点保存/点恢复默认”两条断言 |
| L2-b | COPY:92/165、v23:131/161 | 重名消歧只写进 `{savedNamesFull}`；`{savedNames}`（`最新已保存`）仅在 v23:161 补、COPY:92 未写；`{draftOnly}`/`{savedOnly}` 只说“显示名或 id”，跨 provider 重名时会歧义 | 全局规则：任何展示名出现重名时以 `provider/model` 消歧；同步 COPY:92/165 与 v23:131/161 |
| L2-c | COPY:172-174 vs 165/176-180 | empty-list 模板仍 `model=<provider>/<model>`，config-invalid/read-error 是 `<provider>/<model or unknown>`；注记“model 未知时写 `unknown`”可被读成只替换 `<model>` → `unknown/unknown` | empty-list 两模板统一 `<provider>/<model or unknown>`，明写“模型未知时整值写 `unknown`，不写 `unknown/unknown`”；G0-11 加空名单×未知快照（R63 L8 未清） |
| L2-d | COPY:130/157/176-177；v23:170 | 非布尔 mode：UI `模型白名单模式配置异常`，诊断/tool 仍 `config-invalid/配置无效`——已不再声称同口径、不算自相矛盾（配置/模式配置均属配置无效，修复入口相同）；但诊断 plain 只有“配置无效”，没有“模式异常”或下一步；模型英文句是 “model whitelist is invalid … to repair it” | 可接受为更粗的排障码；建议 detail 带 `modeOn` 并在诊断 plain 追加“请到会话回顾设置恢复默认后重新配置”，或至少文档写明；不必为它新增 code |
| L2-e | v23:143/COPY:46/47 | 面板已开遇 readError/degraded，重试成功句固定 `已重新读取配置；未保存的修改已丢弃。`，即使当时没有未保存修改 | 改“已重新读取配置；如有未保存的修改，已一并丢弃。”或按 dirty 区分；低 |
| L2-f | v23:224/231、COPY:144 | 坏 `review.last` 的 `{}`（合法对象但缺 `at`/`runId`）会被 `parseJsonObject` 判有效 → `lastRun={}`、`lastRunPresent=true` → 显示 `这次复核没有需要关注的问题。`；与 `[]`/`"x"` 降级不一致。R63 L6 要求核 `[]`/`"x"`/缺键 | 明确 `{}`/缺 `at` 归类：建议凡不是含数字 `at` 的对象都算坏（`lastRun` 归 null + `lastRunDegraded:true`）；至少 G0-12 六例里写死 `{}` 的期望 |
| L3-a | COPY:18/28/32/38、v23:186 | 主路径（子节说明、开关 hint、当前效果、reviewEnabled hint）仍未提 curator/condense；只有折叠“更多说明”说；`reviewEnabled` hint 仍可能被读成“关掉自动复核=关掉所有自动总结”，而自动整理仍可在 `reviewEnabled=false` 时改写技能并受白名单门控（R63 L11 未清） | 低：主路径可加半句“自动整理和手动压缩技能里用模型的步骤，也只用名单内模型”，reviewEnabled hint 加“（自动整理另由整理设置控制）”；不加也可接受（发生时有 skip 句，不静默） |
| L3-b | v23:231 G0-11、COPY:200/217 | 仍未写真实 timer fixture（`curatorIntervalHours` 最小 1h/默认 168h、首跑只写基线 `first-run-deferred`，需 seed `curator.state.lastRunAt` 早于 interval 或注入时钟）、profile 配置绝对路径（只有键名/默认值）、condense skip→commands 输出 `ok(message)` 与 `--dry-run` 不输出 content 的映射（只在 COPY:200 一句）（R63 L12 未清） | 写进 G0-11/§3.4：seed/时钟、profile 绝对路径+两键、condense skip 输出断言 |
| L3-c | v23:231 G0-15 | 仍只写“动态 8 语 key/静态测试/COPY-DECK 对齐”，未列跨 provider 重名、3 合法+2 无效冲突、empty-list×unknown、390 长名单、坏名单修复态 reset、modeOn null×诊断/tool 快照（R63 L12 未清） | G0-15 列快照清单 |
| L3-d | COPY:206、v23:137/224 | “约 110–140 条新增；§2.2 已约 60+；实现前逐条 key 清单固定计数”。§2.2 逐行实际约 70+ 条、§2.3 约 25+、§2.4 约 20、§3–§6 约 35+，实现前固定时很可能 ≥140（我无法不靠实现清单精确计数，不把“超 140”当实锤）；8 语/测试/预算需按实数 | 实现前按 COPY:206 生成逐条 key 清单，回写实际计数；若超 140 重新评估 8 语工作量和 client 预算 |
| L3-e | v23:175 vs COPY | v23:175 写 off 时 Section 显示 `白名单模式已关闭`；COPY 没有该独立 key（只有坏名单句 `白名单模式已关闭。模型白名单配置无效…` 和摘要 `已选 {n} 个 · 白名单模式关闭，暂不生效`） | 统一为“开关 `已关闭` + 摘要条 + 现有 hints”，或把该句补进母稿/catalog；避免实现加未列 key |
| L4 | v23 文档头尾 | §6 标题“仍需注意/未验证（v13）”；§7 末行“本文件 v17 = 第十五轮全部阻塞修复稿”；§1.4 末“发布门槛 §1.4”（实际在 §5 Slice 3 / COPY §8）；历史行未列第二十一轮修订说明 | 升 v24 顺手改；不影响实现 |

---

## 3. 仍成立（我独立核过/可确认的点）

- **范围与用户确认**：默认关闭、只做 aux、空名单阻止开启、不做搜索框/全选/清空全部/硬上限、白名单放会话回顾卡最下面独立子节（8 字段后、脚注前，不加第 8 卡/row/模块）、模式关可先配名单、运行位置“阻止+提示、不自动改写”、关闭不回滚 reviewMode、手工 inject+白名单如实显示+警告+`改为插件内辅助`、merge 命令不管、白名单只拦自动复核 + `memory`/`skill_manage` 写 + curator/condense 的模型步骤、只读/搜索仍放行并记 usage/read-evidence、`feedback`/`pin`/`unpin` 属写——v23:11-17/30-38、COPY:18-38/97-120/186 与源码现状（`Curator.tsx:47-53` 五组、`run.ts` 的 `pending` 语义、`service.ts` 的 `report.llm` 现状）不冲突，方向成立。
- **curator 10 条 op×reason**：v23:119-127 与 COPY:187-196 逐字比对：8 条自动一致（not-allowed/empty-list/config-invalid/read-error × nominate/condense），2 条 route-unreadable 人工核对一致；第 5 组指向“配置文件里的整理模型设置（不在设置页）”，且 `read-error` 文案不含“加入白名单”，`route-unreadable` 不误报白名单——**成立**。“更多说明”v23:186 与 COPY:20 **465 字逐字一致**（脚本比对）。
- **非布尔 / 坏名单措辞**：Section/ReviewPage 1a `模型白名单模式配置异常`（modeOn null）与 1b `模型白名单配置无效`（坏名单）在 v23:145-147/170-176、COPY:40/48/50/130/131 一致；均保留修复入口（打开选择模型 / 恢复默认），modeOn null 下 `打开选择模型` 只规范化名单、保存后提示仍异常、唯一写 false 出口是 `恢复默认`；无自相矛盾，且不再声称与诊断/tool 同句。诊断/tool 的 `config-invalid/配置无效` 是更粗口径，可接受（见 L2-d）。
- **reset / 空 × panelOpen 三模式 / 六条**：v23:149-152 的 reset 规则（closed 非空/坏名单/modeOn null 可用；修复态 `invalidCount>0 && draft===savedValid` 可用；仅 `busy/refreshing` 或 `selectionChanged` 禁；true 空→仅关；false 空→禁用+`没有可清空的模型。`；null 空→`恢复默认（关闭白名单模式）？` 仅 set false；非空/坏→先 set false 成功再 unset 两步失败分开；成功后关面板/清草稿/`已选 0`）与 COPY:54-67/101-112 的设计侧一致；`refreshing` 冻结 on→off/reset（v23:142/149/159、COPY:112）成立；`selectionChanged` 按 routeKey 集合比较、`dirty` 定义成立。**缺口只在 COPY:59/101/91/92 与“空保存”命名（L1/L2-a）。**
- **冲突计数/重名/`{m}` 的设计侧**：v23:161 冲突只读块 `最新已保存：{savedNames}`（前 3+`还有 {m} 个`；重名 `provider/model`；空 `未选择模型`；`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`）+ 计数 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`（`savedCount=count+invalidCount`；0 省略括号）+ `{savedNamesFull}` 不截断/重名消歧 + `{m}=合法模型数−3`——设计侧自洽；需同步 COPY:91/92 并全局化重名（L1-c/L1-d/L2-b）。
- **readError / degraded / viewStatus**：0（readError）优先于 0b（degraded）、`normalizeReview(view, feedback)` 拆参、readError 隐藏 Section 开关/字段只重试、既有 8 字段冻结且保存/每字段 reset 同步拦截、面板已开冻结、`inactive` 不渲染 Section/不冻结 8 字段/忽略旧缓存 0/0b、ReviewPage inactive 保持既有不可用态、`error` 固定 `无法读取复核状态，请重试。` + 重试、refreshing 走 `正在读取白名单状态…`、`feedbackDegraded` 只降级反馈区且统计 `—`、`reportDegraded` 仅 `reportRunId` 非空时——语义方向与文案一致；`readError` 句“请重试或检查配置”+重试、英文 5 组工具错误均以 `do not retry.` 收尾并给 Settings 路径——**成立**（细节见 L2-e/L3-e）。
- **empty-list×unknown / 390 / aria**：COPY:165 注“model 未知时写 `unknown`” + COPY:172 “model 可填实际或 unknown”可推出空名单+未知的模板；390 chips `min-width:0;overflow-wrap:anywhere`、长名/id 断行不截 id、面板 `max-height:min(60vh,360px)` 内滚；`role=group aria-labelledby`、`aria-describedby`、`aria-expanded/aria-controls`、`已选 N` `aria-live=polite`、`aria-busy`、原生 checkbox+整行 ≥44px、无焦点陷阱——方向成立（但“上次结果”长句 390 换行未覆盖，见 M3）。
- **发布/边界**：真实模型证据为发布硬门，拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替（v23:234、COPY:216）；同版本/同 tag 同时含 host+tools+UI 并做 tag 内容断言；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；三层验收 fake 集成/rc5 真机宿主/至少一次真实提供方，证据分开；G0-5/7/8/11 结果回写；G0-11 默认治理路由 fresh 可见性（profile 改配置或让默认模型在目录可见，仍不可见→不通过/停下升版，不假设设置页可点选）；桌面/8 语母语/390/800/暗色/读屏/真实模型/文件 shell 旁路等列入未验证或明示未验；工作台不展示最近拒绝、`lastSkip` 已砍、`--deep`/learn/job child 工具面列 G0-8——**方向成立**，未夸大承诺。
- **源码事实（我亲自读）**：`Curator.tsx` 五组标签与“上次结果”/firstRun/技术详情；`client/models/curator.ts` 的 `normalizeCuratorRun`/`normalizeCurator`/`plainCuratorSummary` 与 `CURATOR_SKIP_KEYS`（paused/interval/active-session/first-run-deferred 的顶层 `skipped` 与本次 MODEL_WHITELIST skip 是两回事，v23:137 指定只认 `report.llm?.status==='skipped'` 正确）；`run.ts` 的 `pending` 来源与 `lastSummary` 写入；`service.ts` 的 `report()`/`run()`/`#nominate`/`view()`/`parseJsonObject`；`contract.ts:103-105,111`；`routes.ts:376-394`；`commands.ts:142-153,302-310,402-424`；`Review.tsx:28-59` 空态与统计。以上是 M2/M3 与“非 skip 不回归”的事实基础。

---

## 4. 文字线框 / 状态表（如缺）

### 4.1 curator skip：CLI 与工作台（现状→v23→缺什么）

```
CLI（v23 已定稿，中文）：
$ /evolution curator run        $ /evolution curator report
自动整理已跳过模型挑选：负责挑选的模型（provider/model）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。
不靠模型的规则已照常运行（待处理 2 个、归档 1 个、暂停 2 个、已合并 0 个、失败 0 个）。   ← 词表待改（M1）

工作台 ResultCard（手动 run，skip）：
本次整理结果
  [skip 原因+下一步 本地化句]                      ← 现设计直出 llm.message 中文（M3-1）；非 skip 是否显示“完成：stale…”未定（M3-1）
  过期 · 2      … 结果.stale
  归档 · 1
  待确认 · 2    … 结果.pending
  已合并 · 0
  失败 · 0

工作台「上次结果」行（自动 tick / 刷新后）：
上次结果 | {skip 原因+下一步} · {过期 2 个、归档 1 个、待确认 2 个、已合并 0 个、失败 0 个}   ← 合成格式/计数来源/8 语均未定（M3-2/3）
（非 skip 保持：过期 2 · 归档 1 · 待批 2 · 合并 0 · 失败 0）
（reportDegraded：上次整理结果读取失败，暂时无法显示。）
```

### 4.2 空名单 × panelOpen 三模式（设计 v23:149/152/160 vs COPY）

| modeOn（raw） | 空名单（count=0,invalid=0），panelOpen 空草稿 | 点「恢复默认」 | 点「保存」 | COPY 现状 |
|---|---|---|---|---|
| true（on-empty） | 是 | `关闭白名单模式？`→仅 set false；成功 `已关闭白名单模式。`；关面板/清草稿 | 应走 v23:160/COPY:111 拦截：`至少保留一个模型；或先关闭白名单模式。`，不写 | COPY:57 写“on-empty+**空保存**”= `关闭白名单模式？`；与 COPY:111 字面撞车（L2-a）；COPY:54 一致 |
| false（off） | 是 | 禁用 + `没有可清空的模型。` | 可存空（无改动无坏条目时保存禁用，实际无写） | COPY:59 多“且无草稿”（L1-a 冲突）；COPY:54 一致 |
| null（非布尔 mode） | 是 | `恢复默认（关闭白名单模式）？`→仅 set false；成功 `已关闭白名单模式。` | 未写（R63 L14 未清）：按字面可存空→清空名单、mode 仍异常；或拦截——建议明写“允许保存清空，随后仍显示模式配置异常、恢复默认仅关模式” | COPY:58 只写恢复默认；未写保存（L2/ R63 L14） |

### 4.3 坏 `review.last` 载体与页面（M2）

| 情况 | 现网 | v23 文字 | 需补写死 |
|---|---|---|---|
| raw 为 `null`（无记录） | `lastRun:null`，空态 `还没有复核记录。` | 同左，不置 degraded | ReviewPage 空态不变 |
| raw 非空且 `parseJsonObject(raw)===null`（非法 JSON / `[]` / `"x"` / 空串） | `lastRun:null`，**假空态 `还没有复核记录。`** | `lastRun:null,lastRunDegraded:true`；`上次复核结果读取失败，暂时无法显示。`；不入白名单降级 | 字段在哪层（外层 `ReviewViewData` vs 内层 `ReviewViewOk`）；`normalizeReview` 是否传；空串算不算“非空”；findings 非空时放哪；`上次复核` 统计仍 `—` |
| 有效对象（含 `{}`？） | `lastRun={}` → `lastRunPresent=true` → `这次复核没有需要关注的问题。` | “有效→lastRun；无 raw→null 无标记” | `{}`/缺 `at` 归 valid 还是 bad（L2-f） |

### 4.4 `lastRunDegraded` 的三种落法（推荐 A）

```
A（推荐）：service.view() 内层 → ReviewViewOk.lastRunDegraded?: true
  service.view() 产出 → rows safeReviewView 包 whitelist → routes 外层 {feedback, feedbackDegraded?, view}
  normalizeReview(view, feedback) 读 view.lastRunDegraded → ReviewModel.lastRunDegraded → ReviewPage 渲染
B（备选）：service.view() 返回对象/rows 提升 → 外层 ReviewViewData.lastRunDegraded
  routes 设外层；ReviewPage 直接读 data.lastRunDegraded；normalizeReview 不接
C（v23 现状）：外层声明 + 内层生产者 + 两处都未列 → 不可按字面实现（M2 中阻塞）
```

---

## 5. 替代建议（等价/更省，不改已确认范围）

1. **M1**：五项词直接复用 ResultCard 的 `过期/归档/待确认/已合并/失败`，或直接沿用已有 catalog 的 `过期/归档/待批/合并/失败`；不新增第三套词。若想缩短第二行，可写 `不靠模型的规则已照常运行（过期 2 个、归档 1 个、待确认 2 个、已合并 0 个、失败 0 个）。`——信息一个不少。
2. **M2**：字段放内层 `ReviewViewOk`（不进判别式、不设整体 degraded），既保住 R62 “局部损坏标记与白名单正交”的意图，又让生产者、`normalizeReview(view, feedback)`、Review.tsx 一条线；外层不增字段。若坚持外层，则 `service.view()` 改为返回 `{view, lastRunDegraded?}` 或 rows 提升，并在 v23:72/224 写死。
3. **M3**：给 `llm` 加 `op/reason/route`（比塞整份 report 小、无信息泄漏），工作台用与诊断同一张 10 条 op×reason `t()` 表；`lastSummary` 持久化保持旧 `run:` 串（兼容 0.78.0），shared 导出 `countsOfSummary(string)` + `summaryText(t, counts)`，CLI 用 `curatorSummaryText(report)`；`上次结果` 定稿为 `{本地化 skip 句} · {本地化五项}`，非 skip 原样；ResultCard 只在 skip 显示消息。这样 8 语、旧数据、非 skip 回归、390 换行四处一次闭合，且不双写。

---

## 6. 仍需验证 / 未验证

- 本报告只读：未实现、未跑单测/G0、未启动宿主/浏览器/安装、未截 UI 图；所有“页面实际表现”均为设计文本推导，需实现后 G0-7/G0-11/G0-12 实测。
- 8 语（de/ru 长词与 390）、暗色、读屏、桌面、真实模型、真实 timer、fresh profile 目录可见性均未验；发布硬门未触发。
- 精确新 key 数未生成逐条清单（L3-d）；`{}` 坏 last 归类（L2-f）；0.78.0 旧 `curator.state.lastSummary` 升级读取（M3-2）；`curator run`/`report` 真实 stdout 两行（M1/M3）；`上次结果` 的 DOM 文本/换行（M3-3）；`review.last` `''`/`[]`/`"x"` 实际注入（M2）。
- 协议/架构/账本（prepend 顺序、ALS、rows/platform/shared/client 预算、route 未注册、inactive 三对照、同 tag/registry）由 R61/R62 复核；本报告未重复判定，只对自己核到的源码事实与两稿文字负责。

---

## 7. 必须修清单（全部闭合前 `changes-required`）

1. **M1**：`curatorSummaryText` 五项改为既有词表 `过期/归档/待确认（或待批）/已合并/失败`，同步 v23:137/224、COPY:197/206、G0-11，并加跨 surface 一致性断言。
2. **M2**：二选一写死 `lastRunDegraded` 的字段层（推荐内层 `ReviewViewOk`，剔除 `ReviewViewData` 声明），补 `normalizeReview`/ReviewModel/ReviewPage 渲染规则、`raw !== null` 判定、`{}` 归类、G0-12 六例。
3. **M3**：给 `llm` 加结构化 `op/reason/route` 并本地化工作台（ResultCard 仅 skip 显 message；非 skip 不显 `完成：…`）；`summaryOf` 对象 vs `lastSummary: string` 二选一写死（推荐保持旧串 + shared `countsOfSummary/summaryText`，兼容旧数据）；定稿「上次结果」skip/非 skip/`reportDegraded` 文本与 390 换行；同步 contract/G0-11/COPY。
4. **建议同 v24 清**：COPY:59/:101/:91/:92（L1）；“空保存”改名与保存空草稿路径写明（L2-a）；其余 L2–L4 可随实现或下一批，但 COPY 与设计“唯一母稿”不应保留直接冲突。

> 结论重申：**`changes-required`（无高；3 中；低若干）**。M1–M3 都是收口级小改，不需要推翻 v23 的范围/机制/发布硬门；修完并同步母稿后，可再拉全新评审。
