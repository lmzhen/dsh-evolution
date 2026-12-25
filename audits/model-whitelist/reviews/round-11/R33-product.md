# R33 · 产品/语义/发布/UX 独立评审（v12 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v12.md`（sha256 `de321645e7221fe2b56f72d3fa41fec51abf1eace53317b88f49b99e1a7b3d9b`）；`audits/model-whitelist/COPY-DECK.md`（sha256 `445b8b9321dc4ef185a03ebb88cb5420a6ae0ec9a6152ca9dcf5a8ae942055b8`）。两值评审开始与落盘前各重算一次，均一致。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 透镜：产品/语义/发布/UX。只读：v12 全文、COPY-DECK v12 全文、round-10 R30（仅作历史背景，不引用其未核结论）、相关客户端/服务源码（`Review.tsx`、`Curator.tsx`、`SettingsField.tsx`、`SettingsPage.tsx`、`settings-ops.ts`、`params.ts`、`param-copy.ts`、`routes.ts`、`curator/service.ts`、`curator/report.ts`、`contract.ts`、`policy/ports.ts`）。未改其它文件、未实现、未跑宿主/浏览器/安装。
- **Verdict：changes-required（0 高 / 3 中 / 若干低）**

v12 对 round-10 的修复是实打实的：10 条 op×reason 逐字一致、route-unreadable 不再指向设置卡、0b 中性化、`最新已保存` 有名称+差异+选择前禁保存、reset 拦截进文件清单、恢复默认 partial failure 有刷新与 unset-only 重试。但仍有 3 处落在**主开关写失败、刷新失败错误态、冲突块单侧差异**的中等缺口，直接影响“不静默失败 / 不两说 / 不盲覆盖”，按规则不能给 pass/pass-with-nits。

---

## 一、中阻塞（必须修）

### M1 白名单模式开关的写入失败没有闭环：关失败完全未规定，开失败只有“错误”两字、无文案无断言

- **位置**：v12:135（开关按 modeOn 分流）、v12:146（每次 mutate 后刷新）、v12:222（G0-7 探针）；COPY:100（关开关）、COPY:107（开开关）；对照 COPY:43、59-61、62-63。
- **实锤**：
  - 关：COPY:100 只写“**直接关闭** `set mode=false`…成功 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`”，**通篇没有 `set mode=false` 失败的文案、回弹/回滚规则、是否刷新、是否保留草稿**。设计正文 v12:135 同样只写点击后直接 `set mode=false`。
  - 开：COPY:107 只写“**允许 `set mode=true`**（成功 `已开启白名单模式。`；**失败回弹+错误**）”——“错误”没有对应 key；现有 `saveErrorText`（`models/params.ts:301-304`，`保存没有成功，请稍后重试；如果一直失败，可以刷新页面后再试。`）也没有被声明复用。
  - 现状里几乎每个写路径都有专用失败句：列表保存 `保存失败，请重试。`（COPY:62）、恢复默认 `关闭白名单模式失败…`/`清空模型白名单失败…`（COPY:59-61）、改为插件内辅助 `修改失败，请重试。`（COPY:43）；唯独最高频的两个开关方向没有。G0-7 只列“开关/失败/冲突…”，没有点名断言“开/关写失败”。
  - 这些失败真实可达：`set mode=true/false` 与列表保存走同一 config mutate；配置只读/服务故障/冲突时都会失败。
- **影响**：
  - 关失败时实现者只能自选行为：静默无提示（用户以为没点到）、或先乐观关再失败不回弹（界面显示已关闭而 host 仍开启——对“保护是否生效”的直接误解）。
  - 开失败时“错误”无 key，容易临时拼一句或复用列表的 `保存失败，请重试。`，8 语/静态 key 清单/G0-7 都无法逐字验收；与“不静默失败、异常优先”冲突。
- **最小修正（写死）**：
  1. COPY §2.4 增两行：开失败 `开启白名单模式失败，请重试。`；关失败 `关闭白名单模式失败，请重试。`（或明确复用 `保存失败，请重试。`，二选一写死，推荐专用句）。均为 Section 内联 `role=alert`。
  2. 两方向都**不做乐观切换**：开关始终由实际 `modeOn` 驱动（失败即保持/回到原状态，即“回弹”），失败后刷新 config snapshot + `review.view` 再渲染；不得显示成功句；保留面板/草稿（若开）。
  3. G0-7 增两条故障注入：`set mode=true` 写失败、`set mode=false` 写失败——断言 host 状态不变、开关与警告仍按真实 `modeOn` 渲染、alert 逐字、无 `已开启/已关闭白名单模式…` 成功句、无成功 `已保存。`；8 语与静态 key 断言覆盖这两句。
- **严重度**：中（主控件失败路径未定义 → 静默失败或错误保护状态）。

### M2 `viewStatus=error` 仍被“且无服务端 readError/degraded 标记”切掉一块：带缓存标志的 refreshFailure 会走旧 0/0b，与“不把旧缓存当实时/不走 0b”两说

- **位置**：v12:74、v12:168；COPY:135；对照 v12:72（`ready` 按 payload 的 readError/degraded 短路）、v12:161（0/0b 优先级）。
- **实锤**：
  - v12:74 / COPY:135 定义：`error`（查询失败/`refreshFailure` **且无服务端 readError/degraded 标记**）→固定 `无法读取复核状态，请重试。`；同一句又写“**不把旧缓存当实时**”。
  - v12:168 写：“query 层 `refreshFailure`/查询失败且无服务端 0/0b 标记 → `viewStatus='error'` 固定显示…（**不走 0b**，不把旧值当实时）”；v12:74 又写 `ready`→正常（按 payload 的 readError/degraded 短路）。
  - 组合起来：`refreshFailure=true` 且缓存 payload 里带 `readError:true`（或 `degraded:true`）→ 按定义不是 `error` → 落 `ready` → 渲染缓存的 0 或 0b。也就是**只有“缓存里没有服务端标记”的 refreshFailure 才走固定句**；缓存里有标记时反而把旧 0/0b 当实时。两处括号与“不把旧缓存当实时/不走 0b”直接冲突。
  - 场景真实存在：先加载到 readError（配置服务故障），随后服务恢复但本次 q.review 刷新失败 → 界面仍显示 0 `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。`——这是旧快照对当前保护状态的强断言；实际可能已恢复、模式 off、写入已放行。既有 `Review.tsx:47` 对 refreshFailure 的“刷新失败，仍显示上次读取的内容。”正说明旧数据不可当实时。
  - G0-7 要求断言“readError/degraded/viewStatus”，但未给“缓存带 readError/degraded × refreshFailure”的期望，两种实现都能自称符合。
- **影响**：固定错误句不再固定；用户可见文案取决于缓存内容；刷新失败这一普通网络故障可能被说成“白名单配置读不到、写入会被拒绝”的陈旧断言；实现/G0-7 无法唯一判定。属于上一轮 M4 要求的“定义统一/删掉‘且无服务端标记’歧义”未闭合。
- **最小修正（写死一种，推荐 A）**：
  - A）`viewStatus='error'` ⇔ **本次刷新周期没有拿到新的成功载荷**（首次请求失败，或 `refreshFailure` 存在），**与缓存 payload 里是否有 readError/degraded 无关**；固定 `无法读取复核状态，请重试。` + `重试`；Section 隐藏自身开关/字段、ReviewPage 短路只显示本条；既有 8 字段禁用/阻止保存与 reset；缓存的 `readError/degraded/whitelist` 不参与本轮渲染。只有 `viewStatus='ready'` 的**新鲜**载荷才按 0/0b/优先级表短路。
  - B）若产品坚持“缓存有服务端标记就显示 0/0b”：删掉“不把旧缓存当实时/不走 0b”的绝对句，改写为“仅当缓存带 readError/degraded 时沿用 0/0b + 重试；否则固定句”，并承认 0 是快照断言。
  - 二选一后 G0-7 增四格 DOM 断言：缓存 {ok, readError, degraded} × refreshFailure → 固定句+重试 / 8 字段及 reset 不写 / 面板冻结规则；并断言不出现旧 0/0b（选 A 时）。
- **严重度**：中（错误态定义两说、用户可见归因随缓存漂移）。

### M3 冲突/回读不一致的“差异”与两个动作提示没有定义单侧为空：常见单侧差异会渲染空占位，`采用最新值` 的提示还会漏说“草稿移除会被恢复”

- **位置**：v12:153；COPY:90、COPY:91（冲突与回读不一致）；对照 v12:144（恢复默认的 dirty 判定）、COPY:63。
- **实锤**：
  - 文案只有两个模板：`差异：草稿新增 {draftOnly}；草稿移除 {savedOnly}`，以及“无则 `与当前选择无差异`”。**“无则”只在两侧都为空时成立**；任意一侧为空（单侧差异）没有规定占位/省略。
  - 两个动作的提示同样无条件引用差集：`采用最新值`（“将丢弃当前未保存的 {draftOnly}”）、`保留我的选择`（“保存后将用当前选择覆盖最新已保存的 {savedOnly}”）。
  - 单侧差异不是边角：另一客户端只改了 `reviewEnabled`/`reviewMode`/其他字段也会 bump revision，导致本端列表保存冲突；本端草稿相对基准可能只加了一个或只删了一个。另有回读不一致场景（写成功但被其他写者覆盖）同样单侧。
  - 具体坏结果：
    - 草稿只新增：`差异：草稿新增 C；草稿移除 `；`保留我的选择` 提示 `保存后将用当前选择覆盖最新已保存的 。`（其实是新增 C，不涉及覆盖）。
    - 草稿只移除：`差异：草稿新增 ；草稿移除 B`；`采用最新值` 提示 `将丢弃当前未保存的 。`——但采用最新值实际会**恢复 B**（丢弃“草稿移除 B”这个未保存修改），提示完全没说，空占位也不是“丢弃新增”。
- **影响**：本轮要求“真不盲选、不盲覆盖”的只读块/动作提示，在最常见的单侧差异下出现断句、空占位和错误后果描述；上面的 `最新已保存`/差异行仍能让人推断，但用户若照提示按钮做决定，`采用最新值` 的后果被说错。8 语按模板直译会带空占位。
- **最小修正（写死）**：
  1. 差异行：两侧都空→`与当前选择无差异`；否则只渲染非空段（或空侧统一写 `无`）：如 `差异：草稿新增 C` / `差异：草稿移除 B`。8 语同样规则。
  2. `采用最新值` 提示覆盖两侧真实后果：草稿只新增→`将丢弃当前未保存的：草稿新增 {draftOnly}`；草稿只移除→`将恢复最新已保存的 {savedOnly}（放弃草稿移除）`；两侧都有→一句同时点名“丢弃新增 {draftOnly}、恢复移除 {savedOnly}”。至少不能出现空 `{draftOnly}`。
  3. `保留我的选择`：仅当 `savedOnly` 非空时提示 `保存后将用当前选择覆盖最新已保存的 {savedOnly}`；`savedOnly` 为空时不提“覆盖”，改为 `将保存当前选择（新增 {draftOnly}）。` 或直接不弹覆盖提示；`draftOnly` 为空同理不说“新增”。
  4. COPY、设计正文、8 语、静态 key 同步；G0-7 增四例：仅新增 / 仅移除 / 两侧都有 / 无差异，断言无空占位、无“丢弃当前未保存的 。”、按钮提示与点击后结果一致。
- **严重度**：中（常见并发差异下决策提示错误/空占位）。

---

## 二、低严重度 / 可选（不单独阻塞；同轮能清则清）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| L1 | COPY:177 | 仍写“使用下方 **8 条** op×reason 完整句”，实际列 10 条（178-187）；设计 v12:118/128、G0-11 v12:222 均为 10 | 改“10 条”；确认静态 key/8 语按 10 组 |
| L2 | v12:152；文件清单 v12:215；COPY 无 | 仍写“折叠/卸载 dirty/busy 阻止”，但清单只有 `SettingsPage` 折叠拦截；设置卡在宿主设置面板折叠/关闭/切视图即卸载，平台无 before-close 契约（`client/index.ts` SettingsHost）。承诺无落点，关闭设置页可能静默丢草稿 | 要么提供可用的离开/关闭确认或草稿提升，要么删“卸载阻止”、如实写“关闭设置页/切走会丢弃未保存草稿”；G0-7 增关闭设置页用例定行为 |
| L3 | v12:153；COPY:90 | 冲突后“若最新 reviewMode inject/名单空/readError/degraded 按 §3.5 提示不覆盖”没有对应规则：§3.5 无“最新 inject/名单空”的“不覆盖”句；而读错/降级应冻结，inject 应只提示不改写，最新空+开启时“保留我的选择”反而能修 on-empty | 写死：readError/degraded→按面板冻结句不写；最新 inject→仅警告+不改运行位置；最新名单空且开→允许保留选择修复 on-empty（或明确禁止）；删“按 §3.5 提示不覆盖” |
| L4 | COPY:67 vs COPY:37、117 | 提示“先保存或**取消**运行位置修改”，但运行位置只有 `恢复已保存值`，没有叫“取消”的按钮 | 改“先保存或恢复已保存值，再切换白名单模式。”或加 `取消` |
| L5 | v12:160、COPY:44/103/126；COPY:186-187；COPY:145 | ①“请检查配置服务”对 C 端是生词；② route-unreadable 新句如实说“配置文件中整理使用的模型设置（不在设置页）”，不再误指设置卡，但未指明哪个文件/键/文档锚点，普通用户仍可能脱不了困；③ 诊断 plain“复核配置读取失败”与 UI“复核视图暂不可用”/设置卡“会话回顾设置”术语漂移 | 保留“不在设置页”；在“更多说明”/README/排障给出 profile 配置位置与 `curatorProvider/curatorModel` 说明；read-error 可写“重试；仍失败请重启 DSH 或查看启动日志/诊断”；plain 改“会话回顾设置读取失败”更一致 |
| L6 | COPY:32 | `启用自动复核` hint“按检查间隔或**完成条件**”是生造词；现有文案是“按任务完成”/“完成时的最少工具调用”（`param-copy.ts` skillReviewTrigger） | 改“按检查间隔或任务完成时自动复核” |
| L7 | v12:161；COPY:45/127 | 0b “仍按白名单配置执行”在 mode off 时也出现，可能被读成“仍会拒绝”；其实可读 payload 的 state | 改“写入保护仍按当前白名单模式执行（名单外写入被拒/放行以实际模式为准）”或“开启时会拒绝名单外写入” |
| L8 | COPY:91 | `已保存 {savedCount} 个` = `view.models` 合法子集；坏条目 2 合法+1 坏时显示“已保存 2 个”，与原始名单不等 | 改“已保存 {savedCount} 个有效模型”或同显“另有 {invalidCount} 个无效条目”；G0-7 增坏名单计数断言 |
| L9 | COPY:46-47 | 面板冻结态只事后告知“重试成功→丢弃草稿”；用户点重试前不知道 8 语/草稿会没 | 冻结句加“重试会丢弃未保存的修改”或重试前确认（已保存内容不动不变） |
| L10 | v12:136 | 面板已开遇 `readError/degraded` 有冻结规则；面板已开遇 `viewStatus=error`（refreshFailure，无服务端标记）未写 | 并入同一冻结/关闭/重试规则（若 M2 选 A，所有 refreshFailure 都走固定句并冻结面板） |
| L11 | v12:230、v12:227、v12:178 vs COPY:20 | ①“文案以 COPY-DECK **v10** 为准”、§6 标题“（v10）”；②设计要求“更多说明（最终）”与 COPY:20 非逐字：缺“一轮里出现过名单外的模型，本轮不会自动复核。名单内轮次触发后，由该轮最后使用的模型执行；之后切换模型，已经开始的复核仍按原模型运行。”，另有“含/包括”“只在前台会话（…）里/只在前台会话里——…”差异 | 清 v10 引用；更多说明以 COPY:20 为唯一母稿并回填设计（或反之），G0-15 逐字比对 |
| L12 | v12:144；COPY:55 | `modeOn===null` 且名单为空（`count===0&&invalidCount===0`，如 mode="yes"+list 未写）走“清空+关模式”，确认/成功句仍说“清空模型白名单”，实际无可清空；且要求再 unset 空列表 | 单独分支出 `关闭白名单模式？`/`已关闭白名单模式。`（只写 mode=false）或至少改成功句；并入 G0-6/7 |
| L13 | v12:153；COPY:91、178-187 | `{savedNames}` 的格式（`provider/model`？显示名？分隔符）、`{route}`/`{disallowed}` 的格式与空/多值分隔没写死；8 语（de/ru 长词、390）与“还有 {m} 个”位置未定 | 在 COPY 定死占位符格式与示例（如 `deepseek-official/deepseek-v4-pro`、中文顿号、外文逗号），G0-15 快照 |
| L14 | v12:222（G0-11）；COPY:208 | “自动真实 timer（启用 llmReview、绕过 first-run 门）端到端”仍没写是 fake timer 驱动真实 `setInterval` 还是临时短 interval/直接调 run；默认路由只写“改 profile 配置”，未给文件/键路径 | 实现前写死 timer 驱动方式与 profile 文件/键路径（`curator.curatorProvider/curatorModel`），结果回写 docs/runbook；不满足即按 G0-11 停下升版 |
| L15 | v12:130；`client/models/curator.ts:54-68`、`routes.ts:377-393` | 现状 `curator.view` 不读 `report()`、`normalizeCurator` 不保留 `llm/reportDegraded`；设计写“normalizeCurator/Curator.tsx 的‘上次结果’优先 `data.llm.message`”但未点明 normalize 需保留 `llm` 与 `reportDegraded`（`CuratorView` 当前无此字段） | 在 §3.4/文件清单写死 normalize 透传 `llm`、`reportDegraded`，`Curator.tsx` 用同一安全子集；G0-11 DOM 断言 reportDegraded 时“上次结果”显示失败句、无假“正常/已跳过” |
| L16 | COPY:197；v12:215、222 | key 数仍“约 110–140、以实现前生成的逐条 key 清单为准并固定计数”，未附清单；预算余量有限 | 实现前先出逐条 key 清单并固定总数、入静态 key 测试与账（G0-15）；不把“约”带进实现 |
| L17 | v12:174；COPY:145-146 | `review-settings-error` 的 plain 只有“复核配置读取失败，无法确认自动复核状态”，没有下一步；0b 至少说“请重试” | plain 补“请重试或检查会话回顾设置；白名单写入保护不受影响”之类（与 0b 不冲突） |
| L18 | v12:72；v12:168 | “Review.tsx 先判 `data.view.degraded===true` → 短路渲染 0b”是简写；readError 与 degraded 可同时为真（readWhitelist 与 safeReviewView 同时失败），按优先级必须渲染 0 而非 0b | 写“统一走 `reviewHeadline` 取 0/0b”；G0-12 增 `readError+degraded` 同真断言 0 文案、不出现 0b |

---

## 三、文字线框 / 状态表（补缺）

### 3.1 开关写失败（M1，建议写死）

```
白名单模式  [已开启] （或 [已关闭]）
点击 -> set mode false/true
  ├─ 成功：按 §3.5 刷新 snapshot+view -> 更新开关/警告；内联 role=status：
  │        开：已开启白名单模式。   关：已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。
  └─ 失败：不乐观切换；按真实 modeOn 渲染（回弹）；刷新 snapshot+view（刷新也失败按 viewStatus=error 处理）；
           内联 role=alert：开：开启白名单模式失败，请重试。
                            关：关闭白名单模式失败，请重试。
           不显示成功句；不写名单/草稿/运行位置。
```

### 3.2 viewStatus × 缓存（M2，推荐 A）

| 本次刷新结果 | 缓存 payload | viewStatus | 渲染 |
|---|---|---|---|
| 首载/成功拿到新载荷 | 任意 | ready | 按新鲜 payload：readError→0；degraded→0b；否则优先级 1-6 |
| 首次失败（无载荷） | 无 | error | `无法读取复核状态，请重试。`+重试；ReviewPage 短路；8 字段/面板冻结 |
| refreshFailure | ok（无标记） | error | 同上（不显示旧统计/发现/空态） |
| refreshFailure | 带 readError | error（推荐 A；不显示旧 0） | 同上；缓存标记不参与 |
| refreshFailure | 带 degraded | error（推荐 A；不显示旧 0b） | 同上；缓存标记不参与 |

### 3.3 冲突只读块 + 动作提示（M3，建议写死）

```
设置已被其他改动更新，请查看最新值后再保存。
最新已保存：A、B、C            （>3：A、B、C 还有 {m} 个；空：未选择模型）
差异：草稿新增 C               （仅新增；不出现“草稿移除 ”）
已保存 3 个 · 已选 4 个
[采用最新值] 提示：将丢弃当前未保存的：草稿新增 C
[保留我的选择] 提示：将保存当前选择（新增 C）。（savedOnly 为空时不提“覆盖”）
[取消]

草稿只移除 B：
差异：草稿移除 B
[采用最新值] 提示：将恢复最新已保存的 B（放弃草稿移除）
[保留我的选择] 提示：保存后将用当前选择覆盖最新已保存的 B
（选择前保存禁用；选“保留我的选择”后清冲突、用最新 revision、保存启用）
```

---

## 四、替代/更优实现建议（不改需求前提）

- **开关写失败**：不要为 Section 另写一套 mutate 错误处理；让开/关、恢复默认第一步、`改为插件内辅助` 共用一个小函数 `runModeWrite(op) -> {ok, errorKey}`：写→refresh→按真实快照渲染→成功 status/失败 alert。文案表由 `reason→key` 覆盖，8 语静态清单一次覆盖，避免“有的路径有失败句、有的没有”。
- **viewStatus**：做成纯选择器 `viewStatus(snapshot) = noFreshPayload ? 'error' : 'ready'`（`loading` 仅在无数据且未失败时），**不读缓存里的服务端标记**；0/0b 只在 fresh payload 分支。G0-7 的四格用同一函数直测 + DOM 双测，避免两处口径。
- **差异/提示**：抽纯函数 `describeWhitelistDiff(draft, saved)` 返回 `{draftOnly, savedOnly, diffText, adoptPrompt, keepPrompt}`，四态分支（都空/只新增/只移除/都有）由单测穷举；UI 不拼接“草稿移除 {空}”，8 语只翻成品句。
- **route-unreadable 指引**：句子保持“不在设置页”的诚实方向即可；把可执行路径集中在“更多说明”/docs/README 的排障锚点（profile 配置、`curatorProvider/curatorModel`），不要求用户在错误条里照抄键名。
- **恢复默认**：保留 v12 的 `set false → 刷新 → unset → 刷新` 与 partial failure 路径；把 `modeOn=null+空名单` 也纳入同一状态机但用“仅关模式”分支，避免说“清空”却无物可清。

---

## 五、实锤 / 需验证

### 5.1 实锤（文本/源码直接可对读，不依赖真机）

- M1：COPY:100 无失败规则；COPY:107“错误”无 key；v12:135/146 无开关失败文案；G0-7 未列开关写失败；现有 `settings-ops.ts:14-26`/`params.ts:301-304` 的通用 `saveErrorText` 未被声明复用。
- M2：v12:74、v12:168、COPY:135 的“且无服务端 readError/degraded 标记”与“不把旧缓存当实时/不走 0b”对读；`Review.tsx:47` 现有 refreshFailure 明确显示“仍显示上次读取的内容”；0/0b 优先级见 v12:160-161。
- M3：v12:153、COPY:90-91 只给两侧全空规则；`{draftOnly}`/`{savedOnly}` 无条件出现在差异行与两个提示中。
- 低项：COPY:177“8 条”对 178-187 十条；v12:230/227 的 v10 引用；v12:178 与 COPY:20 逐字差异（已程序对读）；v12:152“卸载阻止”与 v12:215 仅折叠拦截；COPY:67 与 COPY:37/117 控件名；`Review.tsx:41` 反馈统计、`Curator.tsx:131` 上次结果、`routes.ts:377-393` 不读 report、`normalizeCurator` 不透传 llm、`SettingsField.tsx:54/64/71` reset、`settings-ops.ts:27-38` resetFieldAction、`params.ts:118-131` review 8 字段、`Diagnostics.tsx:118-126` 诊断表无“本次运行期间保留”提示（设计 v12:169/176 要求新增）。
- 已逐字核对：10 条 op×reason 设计 119-127 与 COPY 178-187 完全一致（设计另含两处 `…` 摘要占位，不算句）；read-error 两句均不含“加入白名单/不在白名单”；route-unreadable 两句均不含“整理设置”，写明“不在设置页”；G0-11 写 10 组；`skill_manage` `<action>` 缺失/非法→`action=unknown`（COPY:172）；5 reason×2 tool 模板 10 条齐全（COPY:158-171）；diag JSON/plain/raw 与 `AREA_PLAIN` 见 v12:169-176、COPY:143-152。
- 已核源码形状：`shared/contract.ts:103-104` 现为 `ReviewViewData { feedback; view }`，v12:72 的“外层 feedback/feedbackDegraded + 内层 view 判别式”与之对齐；`routes.ts:376` review.view、`:377-393` curator.view；`service.ts:268-280` report() 可抛/可 null；`Review.tsx` 现有 refreshFailure 横幅；`Diagnostics.tsx` GROUP_NAMES/GROUP_DISPLAY 与 `AREA_PLAIN` 两套映射需在同一改动里收口（设计只点名 `AREA_PLAIN`）。

### 5.2 需验证（实现后/G0）

- M1/M2/M3 修完后的真实 DOM：开关写失败两方向、refreshFailure×缓存四格、冲突四态无空占位、按钮提示与结果一致；均在 G0-7/G0-12 用故障注入 + DOM 断言。
- 其余 G0-1..15 全部未跑（v12:229 已如实列）；本报告不把任何未跑项当通过。

---

## 六、仍成立（本轮认可，不要求推翻）

- **归因/指引（检查项 1）**：read-error（白名单配置读不到）/ config-invalid（白名单无效）/ route-unreadable（负责挑选/改写的模型配置读不到）/ review-settings-error（复核设置读错）在词表、`whitelistFailureReason`（v12:69）、auto（v12:85）、aux（v12:93）、gate 真值表（v12:115）、矩阵（v12:188）已一致；v12:131/187 的旧 `read-error` 已改 `route-unreadable`；10 条逐字一致、read-error 无“加入白名单”、route-unreadable 不再指向设置卡、G0-11 10 组。用户能分清“白名单配置读不到/无效/负责挑选模型配置读不到/复核设置读不到”；剩余只是 L5 的术语与可发现性。
- **0b / viewStatus / 局部降级（检查项 2）**：0b 中性化（不断言配置读失败），与 COPY:45/127 一致；viewStatus=error 固定句写死；feedbackDegraded 句 + 统计 `—` + 不显示假空态；reportDegraded 句；ReviewPage/Section 短路；readError/degraded 下 Section 隐藏自身、8 字段禁用/阻止保存含 reset，文件清单含 `SettingsField.tsx`/`settings-ops.ts`；面板已开遇 readError/degraded 冻结、关闭/重试丢弃草稿并告知；不合成 enabled=false/停用/空态。除 M2 的缓存标记缺口外方向正确。
- **最新已保存/保存回读（检查项 3）**：`最新已保存` 有名称（前 3+还有 m/未选择模型）+ 全量差异（草稿新增/移除）+ 计数；选择前保存禁用；`采用最新值`/`保留我的选择`/`取消`；正常保存成功路径（关面板/清草稿/已保存/刷新）、写调用失败（保存失败，请重试）、写成功回读失败（保存结果未确认+刷新状态，保存禁用不盲重试）、刷新三结果、同数量不同模型也能看到名称与差集；`保留我的选择` 有覆盖提示。除 M3 单侧空占位外，决策信息本身不再缺失（`最新已保存` 截断前 3 可接受：差异列全量已覆盖决策相关集合）。
- **恢复默认/开关/修复（检查项 4）**：`modeOn` 三态进 snapshot 且 rawMode/modeOn 可区分 `mode=true`+坏名单 vs `mode="yes"`+合法名单；`readError/degraded/viewStatus!=='ready'` 隐藏；`modeOn===null` 隐藏但保留 `打开选择模型`+`恢复默认` 且只有恢复默认写 false+unset；空=`count===0&&invalidCount===0`；坏名单/mode 非布尔/修复态/用户改勾选/busy/默认焦点取消/Esc/成功失败句；modeOn true/null 安全顺序 set false→unset，set false 失败无变化、unset 失败提示“已关闭…但清空失败”并重试 unset-only；modeOff 仅 unset；每次 mutate 后刷新；reset 拦截；关闭不改运行位置；只允许 aux 且不自动改写运行位置（含 `改为插件内辅助`、dirty 提示、被拒清草稿）。除 M1 的开关写失败与 L2-L4/L12 外，流程闭环成立。
- **文案/8 语/发布（检查项 5）**：10 组 op×reason、5 reason×2 tool、`action=unknown`、诊断 JSON/plain/raw、`AREA_PLAIN`、动态 key 静态测试、param-copy 46、旧“启用自动检查”废弃、母语/390/暗色/读屏列验收不声称、约 110–140 key 以逐条为准（实现前固定）；发布硬门：真实模型轮次触发+跳过/写拒至少一次、拿不到不发布除非用户明确豁免并记录、mock 不替代、同 tag host+UI、registry 新装 fresh profile、新版本号不混 0.78.0、三层验收、G0-5/7/8/11 回写、G0-11 默认路由 fresh 不可见即停下升版、桌面不声称；`仅本次运行期间保留，重启清空` 与 `InMemoryDiagnostics`（`policy/ports.ts:32-59`）事实一致。除 L11/L13-L17 外无过度承诺。

---

## 七、未验证（本轮未做，按 G0/发布门处理）

- 未实现、未跑任何 G0/真机/浏览器/安装：G0-1..15 全部未验证；真实提供方强/弱轮次与写拒、8 语母语、390/de/ru、暗色、读屏、桌面端均未验（v12:225、229 已如实列）；key 数未固定；`COPY` 与设计逐字对齐仅做了本轮抽查（10 句、0b、read-error、route-unreadable、feedback/reportDegraded、restore 文案），未做全量 key 清单比对；G0-11 的“真实 timer”与 profile 路径、G0-5 的 `remote.models` 来源、G0-12 的故障注入均待实测证据。发布判断不在本轮，不将任何未跑项当通过。

---

## 八、必须修清单（进入实现前）

1. **M1**：COPY/设计补开关开/关写失败两句 + 行为（不乐观切换、真实快照回弹、刷新、role=alert、无成功句）；G0-7 注入两方向；8 语/静态 key 覆盖。
2. **M2**：统一 `viewStatus=error` 定义：本次刷新无新成功载荷（含 refreshFailure）即 error，缓存标记不参与；删“且无服务端…标记”歧义与“不走 0b/不把旧缓存当实时”的冲突；G0-7 增缓存 {ok,readError,degraded}×refreshFailure 四格 DOM 断言；面板已开同规则。
3. **M3**：差异行/两个动作提示的单侧为空规则写死；`采用最新值` 提示同时覆盖“丢弃新增/恢复移除”；`保留我的选择` 仅在有 savedOnly 时说覆盖；COPY/8 语/静态 key 同步；G0-7 增仅新增/仅移除/两侧/无差异四例，断言无空占位。
4. **同轮清（低）**：L1“8 条→10 条”；L11 清 v10 引用并统一更多说明母稿；L2 卸载承诺定行为；L4 控件名与提示对齐；L5 排障锚点/术语；L8 计数口径；L9 重试丢草稿预告知；L10 viewStatus=error 面板规则随 M2 一并写；L13 占位符格式；L15 normalize 透传 llm/reportDegraded；L16 逐条 key 清单。
