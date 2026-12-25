# R23 — 架构 / 长期最优 / 反屎山透镜（第八轮，v9）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v9.md`，实算 sha256 `187804c6290c27ee92579edc71771d4c021b79197d633240aea0b30ff01edba3`；配套 `COPY-DECK.md`，实算 sha256 `ed1fc40bc2fc0bcae434744b935caa04cc24800583e567b6c4e4a495d0c0f2b5`；均与任务给定一致。
- 源码基线：仓库 `D:\dsh\dsh-evolution-1.0` 实际 HEAD `7befffaa33`；rc5 源码 `D:\dsh\_lab\rc5-source` 实际 HEAD `42235f1263`。本次源码均读自实际 HEAD（设计标注的 `0f1257a09` 不是当前 HEAD，但本轮所引文件与 R20 读数一致）。
- 方法：只读源码 + 重跑 `node packages/scripts/verify-budget.mjs --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；未运行宿主/浏览器/单测/安装/真机，未改其它文件，未把任何未亲自核过的他人结论当证据。
- **裁决：`changes-required`（0 高 / 5 中 / 10 低）。** v9 的主干（单一 snapshot、readError fail-closed、必填 gate、available 先于 gate、shared ModelRoute、prepend root 写门、skipped 载体、C2/V1 显式 DCR、发布硬门）成立，且 R20/R21 多数中项确有改进；但冻结稿中仍有 **四处“同一事实两套说法/两套权威”**（degraded 双标记与 feedback 失败时序、gate/complete/off-legacy 的 route 契约、预算目标 1450/1460 与 80/100、非布尔 mode 的开关与修复路径）以及 **curator 跳过文案/诊断两轨**。都是小改可闭合，不需推倒架构；但不能按“无中阻塞”放行。

## 一、中（阻塞）

### M1 degraded 仍是双权威，且 `feedbackViewOf` 失败被错误归因为“复核配置读取失败”

**位置**：v9 `:62`、`:64`、`:187`、`:197`；COPY-DECK `:45`、`:99`、`:124`；源码 `shared/contract.ts:103-104`、`platform/routes.ts:336-347,376`、`domain/review/service.ts:587-606`、`client/workbench/pages/Review.tsx:47`、`client/models/review.ts:22-28`。

**事实/推导**：

1. v9 有两处 `degraded`：`ReviewViewPayload.degraded`（`:62`、`:187`）与 `whitelistView(...).degraded`（`:187`、COPY `:124` 的 0b 条件明确读 `whitelist.degraded===true`）。`safeReviewView` 失败时两者可同时为真（rows 用同一个 `degraded` 算 `whitelist`）；但 `feedbackViewOf` 不在 `safeReviewView`/rows 里：现有 `routes.ts:376` 是先 `feedbackViewOf(deps)` 再 `serviceOf('evolutionReview').view()`，而 rows 的 `view()` 包装（v9 `:149`/`:187`）早已算好 `whitelist`。`feedbackViewOf` 失败后 routes 能补的只有顶层 `view.degraded=true`，**`whitelist.degraded` 仍是 false，`whitelist.reviewMode` 仍是旧 mode**；除非 routes 再反向改 nested 字段，但设计没写，且与“rows 一律 `whitelistView(...)` 单一计算”冲突。
2. 若 UI 按 COPY `:124` 只读 `whitelist.degraded`，feedback 失败时不会短路；若 UI 读顶层 `view.degraded`，Section 又拿不到一个已标 `degraded` 的 `whitelistView`（或拿到 `degraded:false` 的旧值）。这正是 R21-M1 关掉的“两个标记、消费者各读一个”的同类问题，换了个来源又出现。
3. 语义错位：`feedbackViewOf` 读的是 `deps.feedback.qualityRows()/aggregate()/quality()`（`routes.ts:336-346`），是反馈投影数据，不是复核配置。它失败时把整页标为 degraded，ReviewPage/Section 只显示 `复核配置读取失败：无法确认自动复核状态…`（COPY `:45`/`:124`），并隐藏本来可读的白名单开关/字段；用户会以为配置坏了，还失去修复入口。这是把“反馈区读取失败”与“配置读取失败”合并成同一异常域。
4. 验收未闭合：v9 `:64` 说“G0-12/G0-11 各补一条”，但 §8 `:352` 与 §8.1 `:360` 的 G0-12 注入清单只有“全键 config 抛错、选择性 settings 错、仅 whitelist 键错、analyze 抛错、view 组装失败”，**没有 `feedbackViewOf` 抛错**；G0-11 也没有 `svc.report()` 抛错条目。
5. `safeReviewView` 返回最小降级 `{degraded:true, whitelist?:...}` 时，`routes.ts:376` 仍以 `view: serviceOf<...>().view()` 包成 `ReviewViewData`；`Review.tsx:31` 先 `normalizeReview` 再算 `headNote`，v9 要求先判 degraded 再 normalize——方向对，但只有在**只有一个 degraded 权威**时才能做到。

**影响**：反馈投影读失败（可达，`home.read` 无 try/catch）会导致 0b 文案误报、Section 开关/字段被隐藏或从旧缓存显示；`ReviewViewPayload.degraded` 与 `whitelist.degraded` 可互相矛盾；违反“不合成假状态/单一权威”。这是中阻塞。

**最小修正**（推荐 A）：

- A（推荐，失败域分离）：`feedbackViewOf` 失败不置“复核配置”的 `degraded`。改为 `feedback: []` + 独立可选标记（如 `feedbackDegraded?: true`，或放进既有 `warnings`/`review.view` 的局部失败提示），ReviewPage 只在反馈区显示“反馈暂时无法读取，请重试”，统计/发现与白名单 Section 仍按真实配置渲染；G0-12 增加 `feedbackViewOf` 抛错注入与 DOM 断言（无配置失败文案、不隐藏 Section、不出现空反馈“还没有反馈记录”误报）。
- B（若坚持整页 degraded）：把 `feedbackViewOf` 的读取搬进与 `safeReviewView` 同一个组装点（rows `view()` 包装内），在算 `whitelistView` 之前得出唯一 `degraded`，然后 `view.degraded = whitelist.degraded = degraded`、`reviewMode` 置 null 由同一处派生；COPY `:45/:124` 的 0b 改为“部分复核数据读取失败…”且 G0-12 断言两个标记相等。不要保留“routes 事后补顶层、nested 不动”。
- 无论 A/B：明确唯一消费字段（建议读 `whitelist.readError/degraded`，顶层只作传输镜像并由测试锁相等），补 `feedbackViewOf` 与 `svc.report()` 故障注入到 G0-11/G0-12 条目；同步 §0.5 #4 与 §8。

### M2 curator gate / `complete` / off-legacy 的 route 所有权与类型自相矛盾

**位置**：v9 `:51`、`:63`、`:74`、`:77`、`:168`、`:170`、`:304`；源码 `platform/curator-model.ts:14-25`、`rows/curator.ts:38-44`、`domain/curator/service.ts:288-321,365-366`、`platform/curator-model.ts:14-25`。

**事实/推导**：

1. **类型自相矛盾**：`:63` 要求 gate 返回 total `{allowed:boolean; route?:ModelRoute; reason?:'read-error'|...}`，off 返回 `{allowed:true}` **不带 route**，拒绝时 route 可省；`:168` 却把 `CuratorService` deps 的 `governanceGate` 写成 `{(): {allowed:boolean; route:ModelRoute; reason?:string}}`（route 必填），并把 `createCuratorModelPort(llm)` 写成 `complete(input, route:ModelRoute)`（route 必填）。按 `:168` 实现，off 的 `{allowed:true}` 无法赋给 `route:ModelRoute`；按 `:63` 实现，`:168` 的类型就是错的。`:170` 的 `model.complete(input, gate.route)` 在 off 允许路径上 `gate.route===undefined`，也与 `:168` 的“必填”直接冲突。
2. **off-legacy 的 route 解析没有 owner**：`:63` 说 off 不解析 route，“调用 `complete(input)` 走端口旧 helper/try 降级”；`:51`/`:304` 说 `createCuratorModelPort(llm)` 不再收 config，`readGovernanceRoute(config)` 是唯一解析点。端口既无 config、`complete` 又要求 route 必填，那 off 路径的 `complete(input)` 用什么读 `curator.curatorProvider/Model`？现有降级来自 `rows/curator.ts:40` 每次调用时 `createCuratorModelPort(host.config,...)` 里 config 读取抛错、被 `#nominate` 的 try/catch 接住转 `NEEDS_LIVE_SESSION`（`service.ts:298-321`）。v9 没有说明由 rows 包装器在 `route===undefined` 时调用 `readGovernanceRoute(host.config)` 并 try/catch，也没有保留一个带 config 的 legacy resolver；`platform/curator-model.ts` 的 `complete(input, route: ModelRoute)` 无法自行完成“旧 helper”。结果是默认关闭（off）时的正常/选择性 route 键故障路径悬空：要么实现者把可选 route 偷回端口（重新读配置/重解析，破坏“同一次解析”），要么 off 调模型失败。R19-M1 要求保住的正是这条路径。
3. **`complete(input, route?)` 是长期双约定**：`:63`/`:77` 的 `route?` 与 `:168`/`:304` 的 `route` 必填并存；若按可选签名，on 允许路径可以漏传 route，端口/包装器就会走 legacy 重读或降级——类型不阻止，只靠 G0-11 测试和“必须传”的注释，属于 fail-open 形状；若按必填签名，off 路径无法表达。两种都写着，实现者只能选一个。
4. **condense 的全键故障 vs 选择性故障仍缺位置**：`:170` 的 condense 顺序是 `available → readDoc → gate → complete`，`:74` 只说 `#settings()`（maxTokens/timeout）在 full config 故障时“沿用既有失败”，没写它在 gate 前还是后。若按 `:170` 字面在 gate 后才 `#settings()`，全键故障时 gate 先看到 `snapshot.readError`、`readGovernanceRoute` 抛错 → 按 `:63` “on 时 readGovernanceRoute(config) 抛错→deny read-error”，会产出 `skipped/MODEL_WHITELIST`，与“全键故障不宣称 skip、沿用既有失败语义”（`:51`、`:63`、`:218`）相反。`#nominate` 因 `run()` 首句 `#settings()`（`service.ts:366`）先抛才偶然正确；condense 没有这个保证。

**影响**：默认 off（绝大多数用户）的治理路由读取、选择性 `curatorProvider/curatorModel` 读错降级、全键故障的既有失败语义、on 模式 route 同一次解析，这四条只能同时满足一部分；类型层面对 off/on 都不可编译或留后门。属中阻塞。

**最小修正**（推荐判别联合 + 分离 legacy 方法）：

```ts
type GovernanceDecision =
  | { allowed: true; legacy: true }                              // off：不解析 route
  | { allowed: true; legacy?: false; route: ModelRoute }         // on 命中（与 merge-aux）
  | { allowed: false; reason: 'read-error' | 'config-invalid' | 'empty-list' | 'not-allowed'; route?: ModelRoute }
```

- `createCuratorModelPort(llm)`：`available()` 只探 llm；`complete(input, route: ModelRoute)` **route 必填**（on/merge）。另给 `completeLegacy(input)`（或在 rows 包装器里显式 `readGovernanceRoute(host.config)` + try/catch 后调用 `complete`），只供 `decision.legacy===true` 的 off 路径使用；保留 `NEEDS_LIVE_SESSION`/unavailable 降级。不要用可选 `route?` 混在同一方法。
- `CuratorService` deps 的 `governanceGate` 类型改成上述 `GovernanceDecision`（`legacy` 分支无 route）；`#nominate`/condense 按 `legacy` 分支调用 `completeLegacy` 或 `complete(input, decision.route)`；`:168`、`:170`、`:304`、`:63`、`:77` 统一。
- condense 在 gate 前先 `#settings()`（放在 `available`/`readDoc` 之后，保 `SKILL_NOT_FOUND` 优先与现有全键失败抛错）；gate 仅在 `#settings()` 与 route 可读时进入；全键故障到不了 gate，选择性白名单键错时 `#settings()`/route 成功 → deny `read-error`。
- `evaluateGovernanceRoute` 写成一张真值表并加测试：`off→{allowed:true,legacy:true}`；on 无 route/`readGovernanceRoute` 抛→deny `read-error`；on 命中→allow(route)；on 未命中→deny not-allowed(route)；on-empty→deny empty-list；on-invalid+readError→deny read-error；on-invalid→deny config-invalid。G0-12 加“off + 选择性 route 键错仍按旧降级/确定性规则跑”“全键故障不产生 skip 文案”两条。

### M3 预算闭合仍两说：rows 1450 vs 1460、SettingsPage 80 vs 100（R20-M3 未闭合）

**位置**：v9 `:68`、`:149`、`:255`、`:327`、`:362`；实测基线见下。

**事实/推导**：

- 实测 `verify-budget`（本轮重跑，AST）：`src.rows 1492/1500`、`src.shared 2659/2712`、`src.platform 3891/4000`、`src.client 8192/10000`、`fn.ge80 29/30`、`fn.max 100`（`over100=0`，当前最大 `rows/review.ts apply 160`、`rows/runtime.ts apply 108`、`createReviewPorts 98`、`ReviewPage 85`、`SettingsPage 80`）、`tests.maxSpec 922/1000`、`scripts.lines 7404/8000`。与 v9 §6.2 基线一致。
- 但目标仍两套：
  - v9 `:68`/`:327`/`:362`：rows 目标 **≤1460**，估算 1443–1453，超 1460 再迁 helper 或停下 DCR；`:149` 却仍写“目标 rows **≤1450**”。按 R20-M3 的要求（在两套口径中选一个并给超界方案），这里仍是冻结稿内两套口径。
  - `:68`/`:327`：`SettingsPage` 可增长但 **≤100**（同一 ge80 槽，优先抽 `SettingsLayout` 保持 ≤90）；`:255` 却仍写 `SettingsPage **≤80**`。当前函数恰为 80（`SettingsPage.tsx:12-91`），只要加 controller hook/传参就 >80；按 `:255` 不可能，按 `:68` 可到 100。实现者无法同时遵守。
- 预算余量本身紧：rows 估算 1443–1453（目标 1460 仅余 7–17 行；硬上限 1500 余 40 行内），`fn.ge80` 仅 1 个空位（新 `ModelWhitelistSection`/controller 若任一 ≥80，就用掉最后 1 个；两个都 ≥80 则 31/30 失败）。v9 写了“新函数全部 <80”“不新增 ≥80 函数”，但没有给“若 Section/controller 超 80 如何拆”的兜底（行数兜底只写了 rows）。

**影响**：不是硬门已破（实测都在限内），而是 R20-M3 要求“预算闭合”的冻结稿仍留相反目标；实现时按严格值会无谓停下/DCR，按宽松值又可能越过自设目标。列中（与 R20-M3 同级）。

**最小修正**：

- 统一为 `:68` 的口径：删 `:149` 的 ≤1450 或改为 ≤1460；`SettingsPage` 目标统一 **≤100**，把 `:255` 的 ≤80 改为 ≤100 并注明“已在 ge80 计数内，不新增计数；实现若 >100 先抽 `openDiagnostics`/`SettingsLayout`，再停下 DCR”。保留`>1460 再迁 runDeep 等或停下 DCR`的兜底。
- 在 §6.2 明确 `fn.ge80` 的 1 个空位分配：优先把 `ModelWhitelistSection` 拆成“壳 + 面板/字段子组件”，controller 拆成纯函数（reducer/派生）与 hook；G0-10 实测记录 rows、shared、SettingsPage、ReviewPage、createReviewPorts、fn.ge80。
- shared 逐项 `8–12 + 6–10 + 3–5 + 2–4 = 19–31`（余 53，留 22–34）口径本身成立，但需 G0-10 实测；`degraded`/`whitelist`/`CuratorViewData.llm` 都要计入，不要把 `WhitelistView` 类型漏掉。

### M4 非布尔 mode（`modeOn===null`）：旧开关方向仍在，且“打开选择模型修复”是死路、恢复默认未定义

**位置**：v9 `:30`、`:66`、`:67`、`:178`、`:180`；COPY-DECK `:99`、`:100`。

**事实/推导**：

1. `:67` 新增 `modeOn`：仅 raw `mode===true` → true；`false/undefined` → false；非布尔/readError → null；并规定 `readError||degraded||modeOn===null` 隐藏开关/字段，不写 false。但 `:30` 仍写“若 `state!=='off'`（on/on-empty/on-invalid）→ **关闭**：`set mode=false`”，`:178` 同样写“若 `state!=='off'`（on/on-empty/on-invalid）→ 关闭：`set mode=false`”。非布尔 mode + 合法名单时 `readWhitelist` 给 `state='on-invalid'`、`invalidCount=0`、`models` 非空、`modeOn=null`；照 `:30`/`:178` 会直接写 `mode=false`，正是 `:67` 与 COPY `:99` 禁止的“不谎称开/关、不写 false”。必须按 `modeOn` 分流：`modeOn===true→关闭；modeOn===null→隐藏/修复；modeOn===false→off→on 校验`。`:30`/`:178` 是 v7/v8 旧句，未随 `:67` 更新。
2. 修复路径不存在：
   - raw `modelWhitelistMode="yes"` + 合法非空名单：`state on-invalid`、`invalidCount=0`、`modeOn=null`。Section 隐藏开关/字段，COPY `:99` 却写“显示 invalid 文案+打开选择模型修复”；COPY `:47` 写“可以打开选择模型重新保存，或恢复默认”。打开面板：`draft=enableView.models`（即合法全量），`invalidCount=0`、无勾选变化 → `dirty=false`，**保存禁用**；即使取消/重勾一个再保存，保存只写名单（`set list`），raw mode 仍为 `"yes"`，保存后仍是 `modeOn=null` + invalid。**打开选择模型无法修复非布尔 mode**。
   - 恢复默认对 `modeOn===null` 未定义：`:66`/`:182` 只分“mode on”与“mode off”；`modeOn=null` 既非 `true` 也非 `false`。若实现为“仅 `modeOn===true` 才先写 false”，则 `["bad"]`/合法名单 + 非布尔 mode 走“非空清空”只 `unset list`，mode 仍 `"yes"` → 仍 invalid，形成无修复出口的循环；若按“非 off 就关闭”写 false 又违背 `:67` 的“modeOn null 不写 false”，除非作为显式修复动作并确认。
3. `:180` 还留旧 readError 面板句“请关闭面板后重试”，与 `:65`/COPY `:46` 的“可以重试，或关闭面板（不保存）”不一致；`:29`/`:180` 的“重试可读后重建草稿…或保持关闭”与 `:65`/COPY `:46` 的“重试成功即关面板并丢弃草稿”不一致（见低项 L4）。

**影响**：非布尔 mode 是 v9 明确要覆盖的坏值（R21-M4 升中后修复项）；当前冻结稿会写出被禁止的 `false`，或让用户按文案去“打开选择模型重新保存”却永远修不好，只能手改配置。属中阻塞。

**最小修正**：

- 把 `:30`、`:178` 的开关方向改成唯一规则：`modeOn===true→set mode=false`；`modeOn===null→隐藏开关/字段`；`modeOn===false→` 才走 off→on 的 `enable`/inject/dirty/busy 校验；删除“state!=='off'→关闭”的旧句。
- 定义 `modeOn===null` 的修复动作：推荐恢复默认按“非 off 即关闭”处理——确认句 `关闭白名单模式并清空模型白名单？`（modeOn null 不显示“已开启”，但显式确认“关闭并清空”是修复动作），确认后先 `set mode=false` 再 `unset list`，失败分支沿用 `:182`；或新增一个只对 `modeOn===null` 的显式“修复并关闭白名单模式”动作（写 `mode=false` + 清空/保留名单，二选一并写文案）。若坚持不写 false，则 COPY 必须改掉“打开选择模型重新保存”，给出可执行的配置修复路径（如仅安装者/配置文件），否则不能声称可修复。
- 补测试：`mode="yes"` × 名单合法非空/空/`["bad"]` × 面板开/关 × 恢复默认；断言无“已开启/已关闭”矛盾、无 `set mode=false`（除非显式修复确认）、修复后有出口；G0-12 纳入非布尔 mode。

### M5 curator/condense 的 `llm.message` 与诊断白话仍是两套，read-error 的 nominate 文案自相矛盾

**位置**：v9 `:33`、`:63`、`:71`、`:208`；COPY-DECK `:143`、`:170`、`:172`；R21-M5 要求的“read-error 专用句”与 `:51` 的“全键不写 skip”。

**事实/推导**：

1. v9 正文仍保留 v8 合并句：`:33` “nominate/run → `自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效。`；condense → `已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回。把该模型加入白名单或关闭白名单模式后可重试。`”；`:208` 诊断白话又是 `…不在白名单或名单无效`。但 `:63` 说“reason 专用白话（read-error/config-invalid/empty/not-allowed；nominate/condense 各自文案+下一步）”，COPY `:143`/`:170` 写成 reason-specific：not-allowed 才说“不在白名单”，read-error 说“无法读取模型白名单配置”。
2. COPY 内部也不统一：`:170` 的 nominate 模板是“自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。”，括号注“empty/config-invalid/read-error 用对应 reasonText”；`:143` 的 read-error 只给了 `无法读取模型白名单配置`，并说“read-error 追加 `请检查配置服务后重试。`；not-allowed 追加 `可把该模型加入白名单或关闭白名单模式后重试。`”。按字面拼，read-error 的 nominate 会变成 `自动整理已跳过模型挑选：无法读取模型白名单配置。可把该模型加入白名单或关闭白名单模式后重试。请检查配置服务后重试。`——既让用户去加一个读不到的模型，又同时说检查配置服务。`:170` 只对 condense 给了 read-error 专用完整句，**没有给 nominate 的 read-error 完整句**。
3. COPY `:172` 的诊断白话仍写死 `自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效` / `已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效`，与 `:143` 的 reason 分支冲突；read-error/empty/config-invalid 的诊断白话会再次误说“不在白名单或名单无效”。
4. 载体：v9 `:71` 要求 `llm.message` 为唯一显示载体、`run().message` 并入、`summaryOf` 不承担 skip、`plainCuratorSummary` 遇 skip message 不吞；方向成立。`llm.message` 写入 report 后，`curator report`/命令/ResultCard/上次结果读取同一字符串；只要字符串本身有上述两套，8 语 key 与静态清单就会重复或错 key。

**影响**：read-error 是选择性/全键故障注入必经路径；用户/诊断会把“配置读不到”当成“模型不在白名单”，按提示去加模型/关模式，问题不解决；且 `llm.message` 与诊断白话两套会让 8 语/测试/实现各取一套。属中阻塞（与 R21-M5 同级，v9 未完全闭合）。

**最小修正**：

- 在 COPY-DECK 定稿**每个 op × reason 的完整句**（至少 4×2=8 条），逐字写死；删除 v9 `:33`、`:208` 的旧合并句和 COPY `:172` 的旧诊断句。建议：
  - `nominate`：not-allowed→`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。`；empty→`…模型白名单为空。请先选择至少一个模型，或关闭白名单模式后重试。`；config-invalid→`…模型白名单配置无效。请检查配置后重试，或关闭白名单模式后重试。`；read-error→`自动整理已跳过模型挑选：无法读取模型白名单配置。请检查配置服务后重试。`（**不得**含“加入白名单/关闭白名单模式后可重试”）。
  - `condense`：沿用 COPY `:170` 的 not-allowed/read-error 专用句，补齐 empty/config-invalid。
  - 诊断白话与 `llm.message` 共用同一 `plainCuratorSkip(op, reason, route)` 映射（或明确诊断是短版但 reason 文案同源），不再两套。
- G0-11/G0-12 断言：read-error 的 nominate/condense `llm.message` 与诊断**不含**“不在白名单”/“加入白名单”，含“无法读取”；8 语 key 清单按 op×reason 逐条列出；`llm.message`/`run().message`/`curator report` 同串。

## 二、低（不阻塞，建议同轮清掉）

- **L1 `evaluateDelivery` 纯函数顺序仍与编排不一致（R20-L2 未闭合）**：`:137-142` 纯函数顺序是 `off → reviewEnabled===false → foreground → inject`；`:145-147` 的 deliver 却是 `off → 非 off 先判前台（静默 return）→ readError → settings → 再交纯函数`。于是 `foreground=false && reviewEnabled=false`：纯函数返回 `off-by-switch`（按 `:146` 语义是“走既有 turnEnd、无 plan”），实际 deliver 是静默 return（不调 turnEnd、不读 settings）。`:72` 写的“两处语义由测试对齐（非前台/停用均无 plan/无诊断）”只对齐了“无 plan/无诊断”，没对齐 turnEnd/settings/诊断副作用；纯函数的 foreground 分支在编排里实际不可达。最小修：把纯函数 foreground 移到 `reviewEnabled===false` 之前（与 deliver 一致），或让 deliver 真正先调用纯函数再决定 settings 读取；测试补“非前台+停用：turnEnd 0 次/无 settings 读取/无诊断”。
- **L2 `whitelistFailureReason` 仍内联**：`:72` 要求“所有调用点统一 helper，不内联三元”，但 `:142`（evaluateDelivery）、`:161`（evaluateToolGate）仍写 `(snapshot.readError?'read-error':'config-invalid')`。改成调用 `whitelistFailureReason(snapshot)`；gate 的 on-invalid 分支同用。
- **L3 attach 伪代码与前置检查文本冲突（R20-L4 未闭合）**：`:73` 说“先检查 `ctx.on/ctx.effect` 存在，再调用 `ctx.effect(register)`”；`:160` 仍写 `ctx.effect(() => { if (typeof ctx.on!=='function'||typeof ctx.effect!=='function') throw; ...})`——`ctx.effect` 缺失时回调根本不执行，检查在死区；`ctx.on` 注册抛错也未包 try/catch。最小修：写死 `if (typeof ctx.on!=='function' || typeof ctx.effect!=='function') { record('attach-failed'); throw new Error(白话语) }` 后再 `try { ctx.effect(() => { ctx.on('tools/pre-execute', handler, {prepend:true}); return dispose }) } catch { record; throw }`；`RowContext` 目前无 `on`（`rows/row-kit.ts:20`），在 §6.1 明列加 `on?` 或 `model-policy.ts` 结构类型。
- **L4 readError 面板重试/旧文案两说（R21-L4 残余）**：`:180` 仍写旧句“请关闭面板后重试”，与 `:65`/COPY `:46` 的“可以重试，或关闭面板（不保存）”冲突；`:29`/`:180` 写“重试可读后重建草稿…或保持关闭”，`:65`/COPY `:46` 写“重试成功即关面板并丢弃草稿”。统一为“重试成功→关面板+丢草稿+`已重新读取配置；未保存的修改已丢弃。`”；补“重试仍失败”的提示（COPY 目前未给）。
- **L5 恢复默认 busy 句残留（R21-L1 残余）**：`:182` 仍写“`dirty/busy` → 禁用并提示 `先保存或取消模型选择，再恢复默认。`”，`:66` 与 COPY `:51` 已分“dirty 用前者、busy 用 `正在保存，请稍候。`”。`:182` 改成仅 `dirty`；busy 单独一句。
- **L6 COPY key 数/版本引用残留（R21-L6 等）**：v9 `:246` 仍写“`COPY-DECK.md` v7 唯一中文母稿……约 75–85 条”，`:75` 已改“约 100–130 条”；`:365` 标题“（v8）”、`:380` 重复“第六轮”条目。v9 应写 v9、100–130，清理标题/重复；实际 key 清单按 COPY §7 在实现前落表。
- **L7 `fn.ge80`/`ReviewPage`/`createReviewPorts` 的余量没有分配**：`fn.ge80 29/30` 仅 1 空位；v9 要求“新函数全部 <80”但新增 `ModelWhitelistSection`、`model-whitelist-controller`、actions、catalog 等，未给拆分兜底；`ReviewPage` 85 加 readError/degraded 短路+重试须 ≤100；`createReviewPorts` 98 加 `selection?` 须 ≤100。G0-10 先测骨架，Section 拆壳/面板，controller 拆纯函数；不要靠“估算”过。
- **L8 `merge-aux` 的显式 route 读取位置/调用点未写死**：v9 `:168`/`:305` 只说 merge-aux 显式 `readGovernanceRoute(config)` 后传 `complete`，但 `rows/merge.ts:25,27` 仍每次调 `createMergeAuxModelPort(host.config, ctx.get('llm'))`，`available()` 也走 `createMergeAuxModelPort`；`rows/merge.ts` 不在 §6.1 改动清单。需明确路由读取在 `createMergeAuxModelPort` 构造/每次 review、`available()` 是否只探 llm（若 `readGovernanceRoute` 抛错是否沿用现有 available 抛错），补 G0-11 merge 只读不因 whitelist readError 改道/不影响 merge 的断言。属低（merge 不管，且只读复核），但清单要闭合。
- **L9 `curator.view` report 失败静默省略 `llm`**：`:64` 失败→不返回 llm，其余正常；没有 warning/降级标记。不会假报 ran，但“上次结果”跳过句会静默消失。可在 client/`curator.view` 加可选 `llmUnavailable` 或在 G0-11 只断言“不拖垮 status/不谎报”，至少文档写明这一可见性边界。
- **L10 V1/verify-parity 的措辞**：`:334` 写“C2 99/44/tier 14-39-44-2 不动”，`:74` 又写“改 `verify-parity` 的 360/99/44 硬编码并重算 sha”。实际因 `PARAM_CATALOG` 101，脚本 `verify-parity.mjs:536-540` 的 `paramCatalog.length!==99`、extra 行检查、tier 计数必改（C2 子集仍 99/44，V1 独立数组/过滤；`EXPECTED_REQUIREMENTS=362`、sha 重算、gates 259→261）。把“语义不变”与“脚本硬编码必改”写清，逐项列 `verify-parity.mjs` 改动点；否则 G06 实现者会以为不用改。属低（已声明显式 DCR，方向成立）。
- **L11 旧缓存/刷新失败时 ReviewPage 与 Section 的边界**：`:64` 要求旧缓存时 Section 显示 degraded/readError+重试（不把旧值当实时），`:62` 又说 `refreshFailure` 仅旧数据刷新提示、`degraded` 优先短路。需在 §3.6/§6.1 写明 controller 映射：`snapshot.status==='loading'`→`正在读取白名单状态…` 禁用；`refreshFailure!==undefined`（有旧数据）→Section 进 error 态（只重试），ReviewPage 仍可按现有 `refreshFailure` 显示旧只读内容+提示；若要求 ReviewPage 也冻结旧白名单文案，另加状态，不能只靠 payload `degraded`。属低，但与 M1 一起修最稳。

## 三、仍成立（独立核对后确认）

- **单一 snapshot / readWhitelist / evaluateEnable / modeOn / readError / enable**：`readWhitelist(reader)` 单点解析、读错即 `on-invalid+readError`、off 仅字面 false/undefined（`v9:124-129`）方向成立；`evaluateEnable` 四态覆盖“mode 非布尔+合法非空→invalid”（`:128`）；`modeOn` 解决非布尔 mode 显示真值的方向是对的（只差 M4 旧句/修复）。
- **review 行配置 + runtime 跨行只读**：`rows/runtime.ts:50` `liveConfigPort(configEditor)`，`row-kit.ts:114-131` 按 `<rowId>.<field>` 读；写门/curator 门不复制状态成立。
- **写门骨架**：`rows/runtime.ts:51` `provide('evolution')` 之前可挂；`platform/tool-events.ts:354-369` 的 `ctx.on?/effect?` 结构模式成立；`rc5` prepend 先例成立；`ctx.on` 缺失/失败→attach-failed+Error、runtime apply 失败不 provide 方向成立（伪代码见 L3）。`evaluateToolGate` 受管工具仅 memory/skill_manage、只读三动作、reasonCode 5 类、模板/durable 方向成立。
- **仅 aux / 前台 / 轮次路由 / pinned**：`assistant/message.source`、`requestHeader()`、`lastUsed` 来源成立；`foreground=origin!=='subagent'&&!isJobChildSession`（`jobs/active-children.ts:15`、memory/skill-authoring 同型判断）可在 rows 注入；not-foreground 静默无诊断、side/rewind 前台、旧 aux pinned 保留、off 旧行为方向成立。
- **curator 端口/门方向**：`createCuratorModelPort(llm)` 只探 llm、`readGovernanceRoute` 单点默认、`available()` 先于 gate、`#nominate` 先 available（源码 `service.ts:288-321`、`rows/curator.ts:38-44`）、`merge-aux` 只读显式 route、`governanceGate` 必填无 allow-all 默认——方向成立（契约/类型见 M2）。
- **condense 归域**：`Platform/commands.ts:402-428` 现状直接建端口/complete/写；收进 `CuratorService.condense` + `CondenseWritePort` + `available→readDoc→gate→complete`、`SKILL_NOT_FOUND` 先于 gate 的方向成立（`#settings` 位置见 M2；readDoc≤1/complete 0/write 0 的 G0-11 判据成立）。
- **skipped 载体**：`CuratorReport.llm`（`domain/curator/report.ts:104`）、`run.ts:236-255` 写 report/state、`curator.view` 从 `svc.report()` 取安全子集、`CuratorViewData.llm`、`normalizeCurator`/`Curator.tsx`/`curator report`/`ResultCard` 读取链路成立；`status()` 不塞 typed llm 合理；`llm.message` 唯一显示载体方向成立（文案见 M5）。
- **degraded 的“不合成 enabled=false/不 fallback aux/不显示停用空态”意图**：`safeReviewView` 包 settings+analyze、降级最小 payload、`reviewMode` null、`ReviewPage/Section` 短路隐藏、`refreshFailure` 仅旧数据 的方向成立（双权威/feedback 见 M1）。
- **预算基线**：本轮 AST 实测与 v9 基线一致（数字见 M3）；rows 迁出 deliver/helpers 后加接线 1443–1453 的区间合理、有 >1460 兜底；shared +19–31 在余 53 内；scripts +10–20 在余 596 内；`fn.max 100` 下 `SettingsPage≤100`/`ReviewPage≤100`/`createReviewPorts≤100` 可行（目标文本见 M3、空位见 L7）。
- **发布/边界/公平性**：真实模型证据为发布硬门（v9 `:355`、`:361`、COPY §8；旧句已删，R21-H1 闭合）；同版同 tag、registry fresh 新装、三层证据、8 语/390/暗色/未验声明、文件/shell/外部同步旁路、review 行缺失→off、diagnostics 200 条不持久、prepend 多 listener 边界（最低 rc5）均已显式；G0-1..15 与 Slice 1–3 的分工基本可实施；G0-11 默认治理路由不可见时只能改 profile/目录、仍不可见停下，已写清。
- **R21-M2/M3 主体**：写失败 vs 回读失败已二分（`:65`、`:266`、COPY `:59/:87`）；恢复默认 `["bad"]` 走非空清空/关闭确认、dirty 规则、默认焦点取消/Esc 方向成立（仅 `modeOn===null` 例外见 M4）。

## 四、替代方案 / 推荐

1. **degraded 只留一个真相**：首选把“反馈读取失败”从“复核配置 degraded”里拆出去（局部失败局部提示，不动 Section/开关）；若坚持整页，就把 `feedbackViewOf` 搬进与 `safeReviewView` 同一组装层，先得单一 `degraded`，再派生 `view.degraded`、`whitelist.degraded`、`reviewMode=null`。配合 0b 文案改成“部分复核数据读取失败”，否则不要合并。
2. **治理门用判别联合，legacy 用独立方法**：`off→{allowed:true,legacy:true}`；on 命中 `{allowed:true,route}`；拒绝 `{allowed:false,reason,route?}`；端口 `complete(input, route: ModelRoute)` 必填，`completeLegacy(input)` 仅 off 用（rows 包装器内 `readGovernanceRoute` + try/catch 保持旧降级），不要可选 `route?`。condense 的 `#settings()` 放 gate 前，用“前置读取抛错=既有失败、gate 只处理配置可读的白名单/路由语义”一刀切。
3. **非布尔 mode 显式修复动作**：`modeOn===null` 下恢复默认可作为“关闭并清空”的显式修复（确认句写“关闭白名单模式并清空模型白名单？”），或单独“修复并关闭”。不要靠“打开选择模型重新保存”；它不写 mode。开关方向统一按 `modeOn`，删掉 `state!=='off'` 旧句。
4. **文案/诊断由一份表生成**：`op × reason → {llmMessage, diagnosticPlain}` 一张表，v9 正文、COPY §4/§6、8 语、静态 key 测试都引用它；read-error 永不出现“不在白名单/加入白名单”。M5 的 8 条句子一次定稿。
5. **预算 AST-first**：实现前先落 `shared/model-whitelist.ts` + contract 类型 + rows 最小接线跑 `verify-budget`；`SettingsPage` 先移出 `openDiagnostics`（或 `SettingsLayout`）再加 wiring；`ModelWhitelistSection` 一开始就拆壳/面板，避免最后一个 `ge80` 空位被吃掉后连环超限。目标文本统一 ≤1460 / ≤100。
6. **不推荐**：为过 degraded 把 `feedbackViewOf` 失败悄悄变空数组而不提示（会假空）；把 `feedbackViewOf` 失败叫“复核配置读取失败”；在 `rows/curator` 复制默认 provider/model 字面量；让 `complete` 接受可选 route 并在内部重读配置；把 `llm.message` 用“名单无效”合并 read-error；给 `modeOn===null` 写 `false` 却无确认/文案；为 `feedbackViewOf` 再加一套只有顶层有的 `degraded`。

## 五、实锤 / 需验证 / 未验证

**实锤（已读源码/实算）**：

- 两文件 sha256 与给定一致；仓库 HEAD `7befffaa33`、rc5 HEAD `42235f1263`；`MODEL-WHITELIST-DESIGN.v9.md` 381 行、`COPY-DECK.md` 190 行。
- M1：v9 `:62/:64/:187/:197` 与 COPY `:45/:99/:124` 字面；`routes.ts:336-347,376` 的 `feedbackViewOf` 在 `service.view()` 之外且无 try/catch；`shared/contract.ts:103-104` 现有必填字段；`Review.tsx:31,37,47`、`client/models/review.ts:22-28` 消费方式。
- M2：v9 `:63` vs `:168/:170/:304` 字面；`platform/curator-model.ts:14-25` 现构造时读 config；`rows/curator.ts:38-44` 现每调用创建端口；`service.ts:288-321,365-366` `#nominate` try/catch 与 `run()` 首句 `#settings()`；`rows/merge.ts:25,27` 调 `createMergeAuxModelPort`。
- M3：`verify-budget` 实跑数字（见 M3）；v9 `:149` vs `:68/:327`、`:255` vs `:68/:327`。
- M4：v9 `:30/:67/:178` 字面；`readWhitelist` 规则（`:126`）推得非布尔+合法名单 `on-invalid/invalidCount=0/modeOn=null`；`SettingsPage` 打开面板 `draft=enableView.models`、`invalidCount=0→dirty=false`（`:181`、`:261`）→保存禁用；`set list` 不改 mode（配置字段分开，`:123/:130`）。
- M5：v9 `:33/:63/:208` 与 COPY `:143/:170/:172` 字面。
- 低项 L1–L11 的 v9/COPY 行号与源码行号（`rows/row-kit.ts:20`、`rows/merge.ts:25,27`、`verify-parity.mjs:536-540` 等）均已亲自读/核。

**需验证（实现前/实现时钉死，不能当通过）**：

- M1：`feedbackViewOf` 真实抛错路径与 G0-12 注入；`ReviewViewPayload` 判别式在 `routes.ts:376` 的收窄；`safeReviewView` 返回最小 payload 后 `normalizeReview` 不被调用；`curator.view` report 抛错。
- M2：`readGovernanceRoute` 对空白/异常 provider/model 的行为；off 选择性 route 键错的真实降级；condense `#settings()` 前置后的 `SKILL_NOT_FOUND` 优先与全键故障；`complete` 签名改后全部调用点/测试 stub（`tests/platform/curator-model.test.ts`、`tests/curator/curator-service.test.ts` 等）。
- M3：rows/shared/SettingsPage 最终 AST 行数；`fn.ge80` 是否仍 29；`ReviewPage`/`createReviewPorts` ≤100。
- M4：真实 ConfigPort 下非布尔 mode 的读取；`set mode=false` 写入路径与确认；面板/恢复默认测试。
- M5：8 语 key 清单与静态测试；`curator report`/ResultCard/工作台“上次结果”最终字符串；read-error 诊断不误报。
- G0-1..G0-15 全部未跑：prepend 两注册顺序/后注册 prepend ask/dispose、root 覆盖、无 agent、durable info；rows 真实 `ctx.on`；routeTracker/观察顺序/清理；`isForeground` 真实 origin/job child；`available()` 真实 rows（无 llm）；自动 tick 前置（`llmReview`/间隔/空闲门）与 `curator.view` DOM；`curatorProvider/curatorModel` 目录可见性；`remote.models` fresh profile；`settings-save`/i18n 计数、`verify-parity` V1 重算 sha。

**未验证（本轮工作边界）**：

- 未运行宿主/浏览器/安装/单测/构建；未改实现、配置、插件；仅写本文件。
- 未验证真实模型提供方、桌面端、8 语母语、390/800、暗色、读屏、G0 真机；所有“应然”是设计/源码推演与最小修正建议，不是已验证结果。
- 未把“上一轮报告说已修”当事实；以上每条均以本轮 v9/COPY 字面与源码行为为据。

## 六、R19 / R20 / R21 中项闭合表

| 上轮中项 | 本轮核对 | 状态 |
|---|---|---|
| R19-M1 / R20-M2 / R21-M5：gate readError/off 无定义、与 I1 冲突 | 真值表已补、off 不解析 route、read-error 独立文案意图已给；但 gate 类型 route 必填 vs total 矛盾、off-legacy route 无 owner、condense `#settings()` 位置未定、read-error 文案两轨 | **未闭合**（M2+M5） |
| R19-M2：route 级 `feedbackViewOf`/`curator.view.report()` 保护 + 查询失败终态 | 两处 try/catch 已加；查询失败 Section `viewStatus` 已写；但 feedback 失败标 `degraded` 与 nested `whitelist.degraded` 不同步、误归因配置、G0-12 清单未列 feedback 注入 | **未闭合**（M1） |
| R20-M1 / R21-M1：degraded 旧句/占位/双标记 | `:167` 旧句已删；判别式/最小 payload/rows null/短路已写；但 feedback 来源又引入双标记与错误归因，且 `normalizeReview`/消费者约束未在契约清单锁死 | **部分闭合**（M1） |
| R20-M3：预算/函数闭合 | rows 目标改 ≤1460 并给兜底、shared 逐项、SettingsPage ≤100、scripts、G0-10 已写；但 `:149` 仍 ≤1450、`:255` 仍 ≤80，`fn.ge80` 1 空位无拆分兜底 | **未闭合**（M3+L7） |
| R21-H1：发布硬门两说 | v9 `:355`/`:361`、COPY §8 统一“拿不到不发布，除用户明确豁免并写记录”；旧句未再出现 | **闭合** |
| R21-M2：保存失败 vs 回读失败 | v9 `:65`/`:266` 与 COPY `:59/:87` 已二分；G0 两场景写入 | **闭合**（主体） |
| R21-M3：恢复默认空/坏/草稿 | `count===0&&invalidCount===0`、`["bad"]` 非空确认、修复态允许重置、默认焦点/Esc 已写；`modeOn===null` 的恢复默认仍无定义 | **大部分闭合**（余 M4） |
| R21-M4：非布尔 mode 开关真值 | `modeOn` 字段与隐藏规则已加；`:30/:178` 旧 `state!=='off'→set mode=false` 仍在；`modeOn===null` 无修复出口 | **未闭合**（M4） |
| R21-L 系列（busy、重复“本轮模型”、截断字段、readError 面板重试、key 数、确认焦点等） | 多数已改；busy `:182`、key 数 `:246` 75–85 vs 100–130、readError 重试 `:29/:180` vs `:65/COPY:46`、版本文本等仍残留 | **低项残留**（L4–L6） |

## 七、必须修清单（阻塞项）

1. **M1**：定一个 `degraded` 权威（推荐把 feedback 失败从配置 degraded 拆出；或搬进同一组装点后由同一 bool 派生 `view.degraded`/`whitelist.degraded`/`reviewMode=null` 并改 0b 文案）；`feedbackViewOf` 失败不得报“复核配置读取失败”或隐藏可读 Section；G0-11/G0-12 增 feedback/report 注入断言。
2. **M2**：`governanceGate` 返回判别联合（off `legacy:true` 无 route；on allow 必带 route；deny route 可省）；`complete(input, route)` 必填 + 独立 `completeLegacy(input)`（rows 包装器内 `readGovernanceRoute`+try/catch）或等价明确 owner；删 `:168` route 必填 gate 类型/`:304` 冲突；condense `#settings()` 置于 gate 前；补 off 选择性 route 错与全键不 skip 的 G0-12。
3. **M3**：统一 rows 目标为 ≤1460（删 `:149` ≤1450）、`SettingsPage` 目标为 ≤100（改 `:255` ≤80）；写 `fn.ge80` 空位分配/拆分兜底与 G0-10 实测项。
4. **M4**：`:30/:178` 开关方向改为按 `modeOn`；定义 `modeOn===null` 的显式修复/恢复默认（确认写 `mode=false` 或给出真实修复路径），改掉“打开选择模型重新保存”死路；补 mode="yes"×名单/面板/重置测试。
5. **M5**：删 v9 `:33/:208` 旧合并句与 COPY `:172` 旧诊断句；按 op×reason 写全 8 条 `llm.message`/诊断白话，read-error 的 nominate 不得含“加入白名单/不在白名单”；8 语/key 清单/G0-11 断言同步。
6. （随修低项）**L1–L11**，尤其 L1（纯函数/编排对齐）、L3（attach 先检查再无 effect 调用）、L4/L5（readError 重试/busy 旧句）、L6（key 数）、L7（ge80 拆分）、L8（merge-aux 归属）、L10（verify-parity 改动点）。

（以上 5 项为中；L1–L11 建议同版清掉，不单独阻塞。M1–M5 清掉后本透镜可转 `pass` 或 `pass-with-nits`；当前不能放行实现。）
