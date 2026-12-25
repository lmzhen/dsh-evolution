# R36 · 产品/语义/发布/UX 独立评审（v13 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v13.md`，sha256 `2f1ad857b5fc8ebf4e7b111fdae73dc721fc3b70922b0cb30bd57319d3d18810`；`audits/model-whitelist/COPY-DECK.md`，sha256 `0f79775920c60572f911ad2e3dbf4a58664d6e685d53272d6f2cba1d3e62e01e`。两项在评审开始与落盘前重算一致；两文件均按全文读取。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 透镜：产品 / 语义 / 发布 / UX。只读审查：v13 全文、COPY-DECK v13 全文，并独立对读 `domain/review/service.ts`、`domain/curator/service.ts`、`domain/curator/report.ts`、`client/workbench/pages/Curator.tsx`、`Review.tsx`、`SettingsField.tsx`、`SettingsPage.tsx`、`settings-ops.ts`、`param-copy.ts` 等源码。未改其它文件、未实现、未跑宿主/浏览器/安装；不引用任何未在本轮亲自核对过的他人结论。
- **Verdict：changes-required（0 高 / 3 中 / 低项若干）**

一句话：v13 对上一轮三项核心修复（开关写失败、viewStatus error 定义、差异/最新值）大部分是实打实的；但 **readError 与 degraded 的优先级在正文里仍是两说**、**`report()===null` 的“无报告/坏报告”被合并成同一状态**、**冲突块“保留我的选择”提示仍不分侧且最新为空时产生空占位**。三项都是用户可见、可直接由文本+源码对读证明的设计缺口，按“不放水”原则不能给 pass/pass-with-nits。

---

## 一、中阻塞（必须修）

### M1 `readError` 与 `degraded` 同时为真时优先级相反；“全键 config 读错”会按 §3.1 渲染成 0b

- **位置**：v13:72（wire 与 Review.tsx 算法）、v13:167-169（复核页优先级）、v13:176（`degraded` “并优先”）、v13:143（面板冻结按 readError/degraded 分别措辞）；对照 v13:193（矩阵）、COPY:45、COPY:127-128、COPY:136。
- **实锤（三处文本互相冲突）**：
  1. v13:167-169：优先级 0 = `readError===true`；0b = `degraded===true` **且非 readError**。COPY:127-128 同。
  2. v13:72：`Review.tsx` **先判 `data.view.degraded===true`（渲染 0b）**，或“非降级但 `readError===true`”（渲染优先级 0）。即两者同真时走 0b。
  3. v13:176：“`degraded` 由服务端判别式提供**并优先**”。再次把 degraded 放到 readError 之前。
  4. 矩阵 v13:193 对“全键 config 读错（readError）”明确写“ReviewPage/Section **优先级 0**，UI 阻止写只重试/关闭”。
- **同时为真不是边角，而是全键故障的常态**：
  - `safeReviewView(() => review.view())` 包住整个 `view()`；`domain/review/service.ts:587-593` 的 `view()` 先 `this.settings()`，而 `resolveReviewSettings` 读 `review.*` 配置（`domain/review/service.ts:51-86`）；全键 config 抛错会让 `view()` 抛错 → `degraded:true`。
  - 同一时刻 `readWhitelist` 也读同一 config（v13:64-65），任一键抛错 → `readError:true`。
  - 因此 v13:230 G0-12 的“全键 config 抛错”注入会出现 `{readError:true, degraded:true}` 组合；v13:72/176 会输出 0b，v13:167-169/193 要求输出 0。
- **用状态表说明后果**：

| `readError` | `degraded` | 3.7 / 矩阵要求 | 按 v13:72 实际 | 用户看到的差别 |
|---|---|---|---|---|
| false | false | 1–6 正常 | 1–6 | — |
| true | false | 0 | 0 | 正确 |
| false | true | 0b | 0b | 正确 |
| **true** | **true** | **0** | **0b（错）** | 0 说“无法读取白名单配置；自动复核不会运行，写入也会被拒绝”；0b 说“无法确认自动复核状态；写入仍按白名单配置执行”。此时白名单实际读不到，写门按 readError 全拒（v13:29、101），0b 反而把保护状态说轻了 |

- **影响**：最常见的配置服务故障下，复核页与 Section 可能显示 0b 而不是“白名单配置读不到、写入会被拒绝”；用户会把“读不到、已 fail-closed”理解成“状态不明、写入仍照配置”。这是保护语义上的误导，不是纯文案。
- **最小修正（写死）**：
  1. 统一优先级为 **`readError` > `degraded`**：`Review.tsx` 不再手写“先判 degraded”，直接调用唯一 `reviewHeadline({enabled, whitelist})`；或先判 `data.view.whitelist?.readError===true`，再判 `data.view.degraded===true`。删掉 v13:72 的“先判 degraded（0b）”分支。
  2. v13:176 删“**并优先**”，改成“`degraded` 仅在非 readError 时生效；readError 始终优先”。
  3. v13:143 面板已开时同真也按 readError 句：`无法读取模型白名单配置，不能保存修改；…`，不能落到“无法读取复核状态…”。
  4. G0-12 增一条**两者同真**的显式 DOM 断言（全键 config 抛错）：ReviewPage、Section 均只出现 0、不出现 0b；面板冻结用 readError 句；不出现 0b 的“写入仍按白名单配置执行”。
  5. COPY:44/45 与 §3 表头补一句“readError 优先于 degraded；同时为真按 readError”。

### M2 `report()` 的 `null` 被一律当作 `reportDegraded`：首次/从未运行也会报“上次整理结果读取失败”

- **位置**：v13:73（“`curator.view` 的 `svc.report()` try/catch 失败→`reportDegraded:true`”及显示句）、v13:128（“`report()` 解析失败返回 null 的语义：`curator.view` 视为无 `llm` 且 `reportDegraded:true`（不抛）”）、v13:137（`reportDegraded` 数据载体）、v13:230（G0-11 只写“注入损坏 report”）。
- **实锤（源码直接对读）**：
  - `packages/evolution/src/domain/curator/service.ts:268-282` 的 `report()` 在**五种情况**返回 `null`：
    1. `state.reportRunId` 为 `undefined` 或空串（**还没有任何报告**，`report.ts:43-44` 的空状态即无 `reportRunId`）；
    2. artifact 不存在或 kind 不是 `curator.report`；
    3. content 不存在或 `text===null`；
    4. JSON 解析失败（`catch` → `null`）；
    5. 记录存在但被清理/损坏导致 artifact 缺失。
  - `Curator.tsx:127-131` 的“上次结果”统计是**始终渲染**的；首次运行/从未运行的正常状态当前显示 `—` 或 `first-run-deferred` 对应的正常文案（`firstRun` 只改“上次检查”标签），不是错误。
  - v13:128 只给了“解析失败→`reportDegraded:true`”，没有把情况 1（无报告）与情况 2–5（有报告但取不到/坏）分开；按字面实现 `curator.view` 调 `svc.report()`，得到 `null` 就置 degraded，那么**每个新 profile/从未跑过 curator 的“上次结果”都会显示 `上次整理结果读取失败，暂时无法显示。`**。反之，若实现者只 catch 抛错，情况 2–4 的 `null` 又会被静默忽略，出现损坏报告却没有 `reportDegraded`，与 G0-11“注入损坏 report”冲突。
- **状态表（缺）**：

| 情形 | `reportRunId` | `report()` 返回 | 应有 `reportDegraded` | 应有 UI |
|---|---|---|---|---|
| 从未运行/首次运行前 | 无 | `null` | **否** | 既有 `—` / 首次运行正常文案；不报错 |
| 有报告且正常 | 有 | envelope（含 `llm`） | 否 | 优先 `llm.message`；无则既有 summary |
| 有报告但 artifact 缺失/错 kind/content 空 | 有 | `null` | **是** | 无 `llm`；`上次整理结果读取失败，暂时无法显示。` |
| 有报告但 JSON 损坏 | 有 | `null` | 是 | 同上 |
| 读 home/hash 抛错 | 有 | throw | 是（try/catch） | 同上 |
| 有报告且 `llm` 缺失/旧格式 | 有 | envelope，无 `llm` | 否 | 既有 summary；不报错 |

- **影响**：新装或从未整理过的正常状态被误报为读取失败，直接违反“异常优先、不制造假错误”；坏报告/缺 artifact 又可能被静默吞掉。正常空态和故障态分不开，G0-11 无法唯一判定。
- **最小修正（写死一种，推荐 A）**：
  - **A**：`curator.view` 先取 `base = svc.status()`。若 `base.reportRunId`/`reportArtifactId` 不存在：视为“尚无报告”，不返回 `llm`、**不置 `reportDegraded`**。只有已记录 report 引用时，才调用 `svc.report(base.reportRunId)`；抛错或返回 `null`（包括解析失败/artifact 缺失/内容缺失）→ 无 `llm` + `reportDegraded:true`。`report()` 可保持不变。
  - 或 **B**：`report()` 改为带标签的返回值（`none` / `ok` / `degraded`），`curator.view` 不再用 `null` 兼表两义。
  - G0-11 增两条：① 新 profile/无 `reportRunId` → 不出现 `上次整理结果读取失败…`，显示正常空态；② `reportRunId` 存在但 artifact 缺失/JSON 损坏 → `reportDegraded:true`、无 `llm`、出现失败句、不显示假“正常/已跳过”。G0-12 保留抛错用例。

### M3 冲突/回读不一致的“保留我的选择”提示仍不分侧，最新为空时出现空占位；“采用最新值”双侧句未定稿

- **位置**：v13:131、v13:161；COPY:90-91。对照上一轮已提出的“仅当 `savedOnly` 非空才提示覆盖、否则保存当前选择（新增）”。
- **实锤**：
  - v13:161 的动作提示只有一个无条件句：`保留我的选择`（`保存后将用当前选择覆盖最新已保存的 {savedNames}`）。`{savedNames}` 的定义是“显示名或 id 以 `、` 连接；空侧不渲染”（v13:131），而最新已保存为空时，读只读块写 `未选择模型`（v13:161；COPY:90-91）。
  - 因而在“另一客户端清空名单（mode off）后，本端草稿新增 A、B 再保存”的冲突里，`保留我的选择` 提示二选一：
    - 按空侧不渲染 → `保存后将用当前选择覆盖最新已保存的 `（空占位/残句）；
    - 把 `{savedNames}` 填成 `未选择模型` → `保存后将用当前选择覆盖最新已保存的 未选择模型`（语义别扭、不是“覆盖”任何模型）。
  - 仅新增（最新 A、B；草稿 A、B、C）时，提示仍只报“覆盖最新已保存的 A、B”，不说明操作仅是新增 C、不删除已保存项；仅移除时也不点名被移除的是 B（虽有差异行辅助）。差异行本身已修好单侧，但决定按钮的后果提示没有随之收口。
  - 两者都有时，`采用最新值` 的提示仍是 `将丢弃当前未保存的新增 {draftOnly}` **及/或** `恢复已移除的 {savedOnly}`（v13:161；COPY:90-91）：两段同时存在时 UI 的最终句子没写死，8 语无法逐字翻译，也没有标点/连接词规范。
- **冲突提示四态（建议写死）**：

| 情形 | 最新已保存 | 草稿 | 差异 | `采用最新值` 提示 | `保留我的选择` 提示 |
|---|---|---|---|---|---|
| 最新为空 | 无 | A、B | 草稿新增 A、B | `将丢弃当前未保存的新增 A、B` | **`将保存当前选择（新增 A、B）。`**（不提“覆盖”） |
| 仅新增 | A、B | A、B、C | 草稿新增 C | `将丢弃当前未保存的新增 C` | **`保存后将新增 C（保留 A、B）。`** 或 `将保存当前选择（新增 C）。` |
| 仅移除 | A、B | A | 草稿移除 B | `将恢复已移除的 B` | **`保存后将用当前选择覆盖最新已保存的 B（移除 B）。`** |
| 两侧都有 | A、B | A、C | 草稿新增 C；草稿移除 B | **`将丢弃当前未保存的新增 C，并恢复已移除的 B。`**（写死连接词，不用“及/或”） | **`保存后将用当前选择覆盖最新已保存的 A、B（移除 B、新增 C）。`** |
| 无差异 | A、B | A、B | `与当前选择无差异` | 不提供/不显示“采用最新值”或只清冲突；`保留我的选择` 无需“覆盖”提示 | 直接清冲突；说明“当前选择与最新已保存一致” |
- **影响**：冲突/回读不一致时，用户最后一步的确认文案在“最新为空”时是残句；仅新增时仍说“覆盖”已保存项，容易让用户误以为会改动/丢掉 A、B；双侧 `采用最新值` 的提示未定稿，8 语/静态 key/G0-7 无法逐字验收。属于决定提示的错误/空占位，不是审美。
- **最小修正（写死）**：
  1. 按上表把 `保留我的选择` 做成四态（至少区分：`savedOnly` 非空→覆盖已保存项；`savedOnly` 空→只说明新增/保存当前选择；最新为空→“当前没有已保存模型，将保存当前选择（新增 …）”；无差异→不出现“覆盖”）。
  2. `采用最新值` 双侧写成一条完整句（如 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`）；单侧沿用现有两句；删掉设计/COPY 里的“及/或”。
  3. `{savedNames}`/`{savedOnly}` 在提示中的截断规则写死；建议提示只用差集/本侧相关名字，不让 `{savedNames}` 在“最新为空”时进入“覆盖”句。
  4. COPY:90-91、v13:131/161、8 语、静态 key 同步；G0-7 四态 + “最新为空（另一客户端清空）”五例，断言无空占位、无“覆盖”仅新增、按钮提示与点击后结果一致。

---

## 二、低严重度 / 可选（不单独阻塞，但建议同轮清）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| L1 | v13:186 vs COPY:20 | **“更多说明（最终）”与 COPY 不逐字**：v13 用 `…` 省掉了“一轮里出现过名单外的模型，本轮不会自动复核。名单内轮次触发后，由该轮最后使用的模型执行；之后切换模型，已经开始的复核仍按原模型运行。”；并把“只在前台会话里触发自动复核——正在和你对话的这层会话”改成“只在前台会话（正在……）里触发”；“含/包括”“不在名单则/不在名单只”也不同。硬检查项 5 的“更多说明与 COPY 逐字”不成立。 | 以 COPY:20 为唯一母稿整段回填 v13:186（或反过来只保留一处并删“最终/逐字”声明）；G0-15 做程序化整段比对。虽不阻塞运行时，但这是核心规则披露，应同轮清。 |
| L2 | v13:151-152；COPY:55、66 | `modeOn===null` 且 `count===0&&invalidCount===0` 没有走“仅关模式”分支：确认 `关闭白名单模式并清空模型白名单？`、成功 `已关闭白名单模式并清空模型白名单。`，仍执行一次空 `unset list`。空名单无物可清，文案与动作不一致（上一轮 L12 未修）。 | 给 `modeOn===null + 空名单` 单独分支：确认 `关闭白名单模式？`/按钮 `关闭`，成功 `已关闭白名单模式。`，只 `set mode=false` 不 unset；或至少在文案上区分“没有名单可清空”。G0-6/7 加 `mode="yes"` + 空名单断言。 |
| L3 | v13:74、143、153、161；COPY:49、136 | **面板已打开时遇 `viewStatus='error'`（refreshFailure/查询失败）的规则缺失**：v13:143 的“面板已开遇 readError/degraded”冻结句只覆盖 readError/degraded；v13:74 只写 Section 隐藏开关/字段，没有说已打开的面板是冻结、关闭还是保留可保存。另 `q.review` 在 `refreshing:true` 时是“旧 data 仍在、refreshFailure 为空”，v13 未把它归入 loading/ready 哪一态；“ready 仅 fresh”若实现成 `status==='ready'` 会把旧载荷当新鲜。 | 把面板冻结条件扩成 `readError || degraded || viewStatus!=='ready'`，error 时给固定冻结句（`无法读取复核状态，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`），重试成功才丢草稿；`refreshing` 明确归 loading（或显示“正在刷新，暂不可操作”），不得按旧载荷渲染/保存。G0-7 增“面板已开 + refreshFailure（缓存 ok/readError/degraded）”三例。 |
| L4 | v13:142 vs COPY:111、67；v13:159 vs 132/COPY:140 | ① **dirty 面板能否直接关开关两说**：v13:142 与 COPY:100 明确“dirty 可关、仅 busy 阻止”，COPY:111 却写“面板 dirty / reviewModeDraft / busy 禁用或阻止开关”，COPY:67 的提示“先保存或取消模型选择，再切换白名单模式”也可能被用于关闭方向。若实现按 111，开启中空草稿 alert 让用户“先关闭白名单模式”，而 dirty 面板又拦住关开关，用户只能先放弃草稿。② 运行位置只有 `恢复已保存值`，没有“取消”（COPY:67/118）；③ v13:159 仍写“折叠/**卸载** dirty/busy 阻止”，与 v13:132/COPY:140 的“离开设置页/刷新/关闭标签会丢失草稿（不弹 beforeunload）”冲突（平台无 before-close 契约）。 | 统一为：关闭方向（modeOn true）仅 busy 阻止，dirty/reviewModeDraft 不阻止；dirty/reviewModeDraft 只阻止开启方向与运行位置/折叠。COPY:111 限定为“开启开关/运行位置/折叠”。COPY:67/118 把“取消运行位置选择”改成“恢复已保存值”。删“卸载阻止”，只保留页内卡片折叠/切换守卫；如需在 dirty 时提示离页会丢草稿，可加面板底部提示（不新增 beforeunload）。 |
| L5 | v13:143；COPY:46-47 | **重试会丢草稿，但只在成功后告知**：冻结句“可以重试，或关闭面板（不保存）”没有告诉用户“重试会丢弃未保存修改”；用户点重试成功后才发现 draft 被丢（`已重新读取配置；未保存的修改已丢弃。`）。上一轮 L9 未修。 | 冻结句改为“重试会放弃未保存的修改；已保存的内容不会被改动。可以重试，或关闭面板（不保存）。”；或重试前二次确认（默认继续编辑/取消）。G0-7 断言告警在点击前可见。 |
| L6 | COPY:32；v13:169、182；COPY:45、148 | ① `启用自动复核` hint 的“按检查间隔或**完成标准**自动复核”仍是生造词；现有 `param-copy.ts:32` 是“按任务完成/按任务完成时”，C 端不顺。② 0b 的“写入仍按白名单配置执行”在 mode off 时仍可能被读成“仍会拒绝”；建议改成“开启时会拒绝名单外写入；关闭时按当前模式放行”或“写入保护按当前白名单模式执行（以实际模式为准）”。③ `review-settings-error` 的诊断 plain 只有“复核配置读取失败，无法确认自动复核状态”，没有下一步；可与 0b 一致加“请重试或检查会话回顾设置；白名单写入保护不变”。④ “请检查配置服务”对 C 端仍是生词，可在“更多说明/docs/排障”映射到“重试；仍失败重启 DSH 或查看启动日志/诊断”。 | 逐条改 COPY 母稿并同步 8 语；不要求进错误条堆技术词，但要给下一步。 |
| L7 | v13:131、161；COPY:37、90-91、200 | **占位符/8 语细节未钉死**：① `{savedNames}`/`{draftOnly}`/`{savedOnly}`/`{disallowed}` 设计统一以 `、` 连接，未说明非中文语言用本地化逗号/空格还是 `、`；英文/德文/俄文若出现 `A、B、C` 不符合大众产品。② 冲突提示中的 `{savedNames}` 是否套“前 3+还有 m 个”的截断未说；`最新已保存` 与 `保留我的选择` 可能一处截断一处全量。③ 空 `savedNames` 与 `另有 {invalidCount} 个无效配置` 同时出现时的连接词（`，`/`；`）未定；`还有 {m} 个` 是否只计合法项、`m=0` 是否省略已隐含但未示例。 | 在 COPY 给 3+ 名称、混合无效项、空名单的完整示例；分隔符按语言（zh/ja 可用 `、`，其余用本地逗号）；决定 `{savedNames}` 是否截断（建议提示用全量或只用差集，避免截断后“覆盖”对象不完整）；8 语快照覆盖 390。 |
| L8 | v13:230；COPY:211；v13:238 | **G0-11 的“默认路由 profile 路径/真实 timer”仍未写死**：只给键 `curatorProvider/curatorModel` 和“改 profile 配置”，没有具体 profile 文件/配置段路径；“自动真实 timer”没有说 fake timer 驱动真实 `setInterval`、临时短 interval 还是直接调 `run`（上一轮 L14 未完全闭合）。 | 实现前在 `docs/runbook` 写死 profile 文件路径与键、timer 驱动方式及可判定断言（真实 rows、绕过 first-run 门、自动 tick 端到端）；G0-11 失败即停下升版，不靠手输/假设。此项主要是可重复性/发布验收低风险，不单独阻塞。 |
| L9 | COPY:53 vs v13:142；COPY:63 vs v13:161 | 文档同步小疵：COPY:53 说关闭成功句“design/COPY 逐字一致”，但设计 v13 全文没有 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`；`已确认与当前选择不一致，请查看最新值后保存。` 只在 COPY:63/91，设计 v13:161 只写“不一致→同上只读块+动作”。以 COPY 为母稿不算产品错误，但“design/COPY 逐字”声明不实。 | 把两句回填 v13 或删掉“design/COPY 逐字一致”的注记，G0-15 以 COPY 为单一来源做全量 diff。 |

---

## 三、已核对成立 / 本轮认可（不要求推翻）

1. **开关写失败（检查项 1）基本闭合**：v13:142 与 COPY:103 明确不做乐观切换、失败回弹真实 `modeOn`、两个方向各有专用 alert `开启白名单模式失败，请重试。` / `关闭白名单模式失败，请重试。`、刷新 snapshot/view、G0-7 两方向注入；无成功句；关闭成功句在 COPY:53/100 存在。空草稿：v13:160 明确 `modeOn===true`（含 `invalidCount>0` 合法子集清空）规范化 draft 为空 → 不调用 mutate、alert `至少保留一个模型；或先关闭白名单模式。`、保草稿/面板；`保留我的选择` 同受校验；`modeOn===false` 可存空；`draftRevision` 冲突优先；G0-7/12 断言无写调用。这些文本一致，未发现新的反例。
2. **viewStatus 的 error 定义已收口**：v13:74/176 与 COPY:136 均写“error ⇔ 本次刷新没有新的成功载荷（首载失败或 refreshFailure）；缓存旧 payload 的 readError/degraded 不参与；固定 `无法读取复核状态，请重试。`+重试”；G0-7 四格；仅 fresh 成功才走 0/0b。旧缓存不再被当实时（M1 的同真优先级是另一条轴，不影响本项成立）。
3. **差异/最新值主块已修实**：单侧差异只渲染非空段（两侧/仅新增/仅移除/无差异四种），`与当前选择无差异` 兜底；`采用最新值` 单侧提示“丢弃新增/恢复移除”；`最新已保存` 前 3+`还有 {m} 个`、空 `未选择模型`、`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`；计数 `已保存 {savedCount} 个 · 已选 {n} 个` 且 `savedCount=count+invalidCount`；选择前保存禁用；写调用失败 `保存失败，请重试。`；写成功回读失败 `保存结果未确认；请刷新状态核对。`+刷新状态、保存禁用、不盲重试；刷新一致/不一致/失败三路有句。M3 是其中“保留我的选择”/双侧提示的剩余缺口，不是推翻整块。
4. **归因/局部降级方向正确**：read-error（白名单配置读不到）、config-invalid（白名单无效）、route-unreadable（负责挑选/改写模型配置读不到，且写明“不在设置页”）、review-settings-error（复核设置读错）在词表、auto/aux、gate 真值表、矩阵与 10 条文案中一致；10 条 op×reason 与 COPY 逐字一致（已程序对读，route-unreadable 两条亦一致）；read-error 两句不含“加入白名单/不在黑名单”；5 reason×2 tool 模板 10 条齐全且无省略号；错误模板 `action=unknown`、诊断/plain 的 `action=unknown`/`未指定动作` 边界写明；诊断 JSON/plain/raw、`AREA_PLAIN` 加 review/model-whitelist、动态 key 静态测试要求、`仅本次运行期间保留，重启清空` 与 `InMemoryDiagnostics` 事实一致。0b 中性化、feedbackDegraded 局部句+统计 `—`、reportDegraded 局部句（M2 的映射缺口除外）、ReviewPage/Section 短路、review 既有 8 字段禁用/阻止保存+每字段 reset 拦截（`SettingsField.tsx`/`settings-ops.ts`/`resetFieldAction` 已入清单）、面板 readError/degraded 冻结句、重试成功关面板/清草稿并在成功后提示，均已落文。
5. **恢复默认/三态/坏名单**：`modeOn` 三态区分 raw true+坏名单 vs 非布尔 mode；modeOn null 仅经恢复默认写 false+unset；空=`count===0&&invalidCount===0`；修复态（invalidCount>0 且 draft===savedValid）允许重置；用户改勾选/busy 禁用与提示、默认焦点取消、Esc 回按钮；modeOn true/null 先 set false 再 unset、set false 失败无变化、unset 失败提示且重试走 unset-only；modeOn false 只 unset；每次 mutate 后刷新 config/view；重置成功关面板/清草稿/`已选 0`；modeOn true 空+无草稿只关模式；modeOn false 空+无草稿禁用 `没有可清空的模型。`。除 L2 的 modeOn null 空名单文案外，流程闭环。
6. **文案/8 语/发布硬门**：10 条/10 组、`完成标准`（但见 L6 措辞）、`恢复已保存值`、`启用自动复核` 替换旧“启用自动检查”并废弃旧句、约 110–140 key 以逐条 key 清单为准并实现前固定、动态 key 静态清单、占位符基础规则、母语/390/暗色/读屏列验收且不声称已验；发布硬门：真实提供方名单内强轮触发+名单外弱轮跳过/写拒、拿不到不发布除非用户明确豁免且记录范围、mock 不替代、同版本/同 tag 含 host+tools+UI、registry 新版本新装 fresh profile、不与 0.78.0 混装、不移动 v0.78.0、三层验收、G0-5/7/8/11 回写、G0-11 默认路由 fresh 不可见即停下升版、桌面不声称。除 L1/L7/L8 外未发现新的过度承诺。

---

## 四、替代 / 更优实现建议（不改需求前提）

- **优先级收口到唯一纯函数**：把 0/0b 的选择做成 `reviewStatusHeadline({enabled, whitelist})` 或直接复用 `reviewHeadline`，`Review.tsx`、Section、面板冻结三处都不再手写 `degraded` 判断；测试直接穷举 `{readError, degraded}` 四格，而不是靠文档保持同步。这样 M1 类“两说”在结构上消失。
- **报告读取用带标签结果**：`reportView()` 返回 `{kind:'none'}` / `{kind:'ok', report}` / `{kind:'degraded'}`（或 `curator.view` 仅在 `status.reportRunId` 存在时调用 `report(runId)` 并把 `null`/throw 都归 degraded）。不要用 `null` 兼表“没有”与“坏了”；这是 M2 的根因，单改文案兜不住。
- **冲突提示用纯函数生成**：`describeConflict(latest, draft)` 一次返回 `{savedNamesText, diffText, adoptPrompt, keepPrompt, countsText}`，四种差集 + 最新为空分支由单测穷举；UI 不拼接半句、不在两处重复“覆盖/新增”判断；8 语只翻成品句。这能同时消掉 M3 与后续占位符回归。
- **面板冻结与“草稿会丢”共用状态机**：`panelLock = readError || degraded || viewStatus!=='ready'`；锁定原因映射到文案（readError 句 / degraded 句 / error 句），重试前明确告知会丢弃草稿；离页边界在 dirty 时给一条可见提示即可，不承诺不存在的 beforeunload。
- **占位符列表本地化**：`savedNames/draftOnly/savedOnly/disallowed` 统一经 `joinList(lang, items)`（zh/ja `、`，其余 `, `），并在 COPY 给每组语言的 3+ 示例；不要用全局 `、` 写死 8 语。

---

## 五、实锤 / 需验证

### 5.1 实锤（文本/源码直接可对读，不依赖真机）

- **M1**：v13:72 先判 degraded（0b）；v13:167-169 与 COPY:127-128 写 0b 仅“非 readError”；v13:176 写 degraded“并优先”；v13:193 全键 config 读错要求“优先级 0”。源码 `domain/review/service.ts:587-593` 的 `view()` 先 `settings()`（`:51-86` 读 config），全键 config 抛错时与 `readWhitelist`（v13:64-65）同源失败 → `readError+degraded` 同时为真。
- **M2**：`domain/curator/service.ts:268-282` 对无 `reportRunId`、无 artifact、错 kind、无 content、JSON 解析失败均返回 `null`；`report.ts:43-44` 空状态无 `reportRunId`；`Curator.tsx:127-131` “上次结果”始终渲染；v13:128 把 `null` 一律视为 `reportDegraded:true`，未区分无报告与坏报告；G0-11 只提“注入损坏 report”，没有无报告正常态断言。
- **M3**：v13:161/COPY:90-91 的 `保留我的选择` 仍只有 `覆盖最新已保存的 {savedNames}`，未按 `savedOnly`/新增条件分侧；v13:131“空侧不渲染”与 v13:161“空 `未选择模型`”对空 `savedNames` 进入该句没有定义；`采用最新值` 双侧仍是“及/或”。冲突四态中仅差异行、单侧采用提示、计数已写死。
- **低项**：v13:186 vs COPY:20 省略句与虚词差异（已程序对读，设计短 65 字）；v13:151-152/COPY:55/66 的 modeOn=null 空名单仍用“清空”；v13:143 面板冻结只列 readError/degraded，COPY:49 的 review 字段冻结含 viewStatus=error，但未覆盖面板；COPY:111 与 v13:142/COPY:100 的 dirty 关开关冲突；`settings-ops.ts:14-38` 的 save/reset 均需按 v13:143 拦截（已入文件清单）；`param-copy.ts:32` 现有“按任务完成”对照 COPY:32“完成标准”。

### 5.2 需验证（实现后 / G0）

- M1/M2/M3 修后的真实 DOM/行为：`readError+degraded` 同真只出 0；全新 profile 无报告时不出现失败句，坏 report/缺 artifact 才出现；冲突五态（含最新为空）无空占位且提示与结果一致；G0-12/G0-11 按上述补断言后跑绿。
- 其余 G0-1..15 全部未跑；`viewStatus` 的 `refreshing` 归类、面板已开 + refreshFailure 的实际冻结/草稿保留、离页/折叠/重试丢草稿、8 语母语/390/de/ru/暗色/读屏、真实 timer、默认治理路由 fresh 可见性、真实提供方强/弱轮次与写拒，均待真机/实现证据。本报告不把任何未跑项当通过。

---

## 六、未验证（本轮未做）

- 未实现、未跑宿主/浏览器/安装/G0，未产生截图或 DOM 证据；M1/M2 的运行时后果（0b 误显、fresh profile 假报错）是按上述文本+源码推导，实锤在文本/调用关系，最终显示以 G0 复现为准。
- 未做全量 8 语/COPY 逐条 key 清单比对（本轮对 10 条 op×reason、0b、readError 两句、route-unreadable 两条、switch 两句、empty-draft 句、feedback/reportDegraded、latest/diff 句等做了定向对读；L1 的更多说明整段做了程序化对读）；key 数仍为约 110–140，未固定。
- 未做上游平台/其他插件的新对照；未验证真实模型、桌面端、390/800、暗色、读屏；不将未跑项当通过。

---

## 七、必须修清单（进入实现前）

**必须（中阻塞 3 项）**

1. **M1**：统一 `reviewHeadline` 优先级为 `readError > degraded`；删 v13:72 的“先判 degraded（0b）”与 v13:176“并优先”；面板冻结同真按 readError 句；G0-12 加全键 config 抛错（两者同真）的 ReviewPage/Section/面板 DOM 断言；COPY §3 表补优先级注。
2. **M2**：区分“无报告”与“有报告但读不到/损坏”：`curator.view` 仅当 `reportRunId`/`reportArtifactId` 存在时把 `report()` 的 `null`/throw 判为 `reportDegraded:true`；无报告不置 degraded、不返回 llm；G0-11 加无报告正常态 + reportRunId 存在但 artifact 缺失/JSON 损坏两例；文案/8 语不变。
3. **M3**：`保留我的选择` 提示按 `savedOnly`/新增分侧四态（最新为空不得出现“覆盖最新已保存的 ”或“覆盖…未选择模型”）；`采用最新值` 双侧写成一条完整句（删“及/或”）；`{savedNames}` 截断/空值规则写死；COPY/设计/8 语/静态 key 同步；G0-7 加五态断言（含最新为空、仅新增、仅移除、两侧、无差异），断言无空占位、无盲覆盖。

**同轮建议（低，不单独阻塞；其中 L1 为硬检查项、L2/L4 与用户确认的流程直接相关，建议一并清）**

4. **L1**：更多说明整段回填 COPY:20 并删“最终/逐字”不一致；G0-15 程序化比对。
5. **L2**：modeOn=null + 空名单改“仅关模式”文案/分支（`关闭白名单模式？`/`已关闭白名单模式。`，不 unset 空列表）。
6. **L3**：面板已开 + viewStatus=error 冻结/重试/丢草稿规则；`refreshing` 归 loading；G0-7 补面板失败用例。
7. **L4/L5**：统一 dirty 关开关规则（仅 busy 阻止关闭；COPY:111 收窄）；“取消运行位置”改“恢复已保存值”；删“卸载阻止”或限定页内；重试前告知会丢弃草稿。
8. **L6/L7/L8/L9**：`完成标准`→任务完成时；0b/`review-settings-error` 补下一步与中性措辞；占位符分隔符与截断示例本地化；G0-11 补 profile 路径/timer 驱动方式；回填关闭成功句/刷新不一致句或删“design/COPY 逐字”注记。
