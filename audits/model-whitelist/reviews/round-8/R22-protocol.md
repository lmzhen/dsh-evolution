# R22 · 协议/可落地性独立评审 · v9

- 评审者：wl8-r22-protocol（全新上下文，未引用任何他人未核结论）
- 被审：`MODEL-WHITELIST-DESIGN.v9.md`（sha256 `187804c6…`，与给定一致）、`COPY-DECK.md`（sha256 `ed1fc40b…`，一致）
- 独立核对基线：仓库 HEAD `7befffaa3`（工作树仅审计文档未提交）；rc5 源码 HEAD `42235f12`
- 方法：只读读源码 + 只读跑 `packages/scripts/verify-budget.mjs --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`；未跑宿主/浏览器/安装/测试
- 透镜：协议与可落地性（契约能否同时满足、失败路径谁负责、顺序是否可复现）

## 裁决：`changes-required`

1 个高（核心治理门/端口协议自相矛盾，按 v9 冻结稿无法同时满足 off 兼容与 on fail-closed）+ 3 个中（非布尔 mode 修复路径死/未定义；`feedbackViewOf` 降级无归属且越界；condense 全键故障顺序未闭合）。低项若干（规范正文残留旧文案/旧预算/`RowContext` 缺 `on`）。修完后再拉全新评审，不接受“可后置/实现时再定”。

---

## 高

### H1（实锤）治理 gate / `complete` / 端口三处契约互相冲突：off 兼容路径没有可落地归属，“漏 route 不放行”不可满足

- v9 内证：
  - L63：`governanceGate` 返回 `{allowed:boolean; route?:ModelRoute; reason?:…}`；**off 返回 `{allowed:true}` 且不解析 route**；“`complete(input, route?)`：on 允许路径 route 必填并传入；**off 允许路径无 route，调用 `complete(input)` 走端口旧 helper/try 降级**”；“off 不解析 route（保留 0.78 旧行为：**端口内 helper 解析**、选择性 `curatorProvider/Model` 读错由端口既有 try/catch 降级为 NEEDS_LIVE_SESSION）”。
  - L168：`CuratorService` deps `governanceGate: {(): {allowed:boolean; **route:ModelRoute**; reason?:string}}`；`createCuratorModelPort(llm)`（**只收 llm**）返回 `{available():boolean; complete(input, route:ModelRoute)}`（**route 必填**）。
  - L169/L170：允许→`model.complete(input, gate.route)` / `model.complete({prompt,…}, gate.route)`（**不区分 off/on**）。
  - L31–L32、L304、L352：`complete(input, route)`“route 必填（无可选回退）”；“缺 gate/缺 route 不放行”；G0-11 断言“缺 gate/漏 route 不放行”。
- 源码对照（实锤）：
  - `platform/curator-model.ts:14-22`：现有 `createCuratorModelPort(config, llm)` 在**工厂构造时**同步 `config.get('curator.curatorProvider')/('curator.curatorModel')`，再在 `complete` 里用该值调模型；端口离开 `config` 就做不了旧 helper 解析。
  - `domain/curator/service.ts:299-321`：现有 `#nominate` 的 try/catch 包住 `model.complete(...)`，把配置读取/模型调用失败统一降级为 `{unavailable, NEEDS_LIVE_SESSION}`。也就是说“选择性 `curatorProvider/Model` 错 + off → NEEDS_LIVE_SESSION”的既有能力，实际由 **service 的 try/catch + 工厂内的 config 读取**共同提供，不是“端口内 try/catch”。
  - `rows/curator.ts:38-44`：现在每次 `complete` 内重新 `createCuratorModelPort(host.config, ctx.get('llm'))`；去掉 config 后 `available()` 只能探测 llm，off 路径无法再解析旧 helper。
  - `platform/merge-aux.ts:19-31`、`platform/commands.ts:402-425` 也都依赖 `config` 读取；v9 把 merge-aux 改成显式 route、commands 收进 service，可以；但 rows 的 off 兼容仍缺 config 归属。
- 为什么不是“写代码时顺手定”：两个要求在字面上互斥——
  1. 若 `complete(input)` 在无 route 时走旧 helper，则端口无法区分“显式 off 调用”与“on 路径漏传 route”；后者会绕过白名单直接解析治理路由并调模型，**恰好违反 G0-11“漏 route 不放行”**。
  2. 若 `route` 真的必填、缺 route 即拒绝，则 off 路径无法调用 `complete(input)`，L63 的“off 无 route 旧行为”不成立。
  3. 若按 L168 把 `route` 写成必填且端口只收 `llm`，off 分支要么 TypeScript 不过，要么运行时把 `undefined` 传入并被端口当“旧 helper”——又回到第 1 条。
  4. gate 返回类型 L63（`route?`）与 L168（`route` 必填）直接矛盾；`{allowed:true}` 的 off 返回值过不了 L168 的类型。
- 最小修正（必须写进 v10，并统一 L31/L32/L63/L168/L169/L170/L304/L352 以及 §6.1）：
  1. gate 结果改为**判别联合**：`{allowed:true; route:ModelRoute} | {allowed:true; legacy:true} | {allowed:false; reason:'read-error'|'config-invalid'|'empty-list'|'not-allowed'; route?:ModelRoute}`；off 分支只能返回 `{allowed:true, legacy:true}`，on 允许分支**必须**带 `route`。
  2. 端口恢复 `createCuratorModelPort(config, llm)`（或 `complete(input, route?, legacy?: {config})` 显式传），签名 `complete(input, route?: ModelRoute)`；`route !== undefined` → 只用传入 route，**绝不读治理配置**；`route === undefined` → 仅旧 helper 读取 `curatorProvider/Model`（供 `legacy` 路径）。
  3. `#nominate`/condense：`gate.legacy === true` → `model.complete(input)`；否则 `model.complete(input, gate.route)`；`!gate.allowed` → skipped。若 gate 返回 `{allowed:true}` 既无 `route` 又无 `legacy` → **抛错/拒绝**（把“漏 route 不放行”落在可判别的协议上）。
  4. `available()` 只探测 llm：用 `llm` 判空/`streamOf`，或仅在端口构造时不读 config；不得用“造出完整端口”当可用性探测（否则又会读 `curatorProvider/Model`，破坏“先于 gate”的顺序与“off 不解析 route”）。
  5. G0-11 拆三条断言：on 允许必有 `route` 且传入；on 缺 `route`/缺 `legacy` 的伪造 gate 必须不放行；off 返回 `legacy:true` 时允许无 `route` 走 helper，且助手 `curatorProvider` 坏时仍按旧行为降级 `NEEDS_LIVE_SESSION`。
  6. 同步修正“端口内 helper/try 降级”的措辞：旧行为是“**端口工厂读 config + service try/catch 降级**”，不是端口内 try/catch。

---

## 中

### M1（实锤）非布尔 mode（`modeOn===null`）的修复路径自相矛盾：字段隐藏与“打开选择模型/恢复默认”文案不可同时成立；恢复默认分支未定义

- v9 内证：
  - L67：`readError||degraded||modeOn===null` → **隐藏开关/字段**（非布尔 mode 不谎称开/关、不写 false）；测试只写“非布尔 mode（开关隐藏+invalid 文案+不写 false）”。
  - L180：`readError/degraded` 终态才明确“隐藏开关值/摘要/选择模型/保存/恢复默认；只显示对应文案+重试”。L274 同。
  - L178：`state!=='off'`（on/on-empty/on-invalid）→ 直接 `set mode=false`；**没有 `modeOn===null` 例外**。
  - L181：非法名单的修复入口是 `invalidCount>0` → 打开选择模型/恢复默认；但非布尔 mode 可以 `invalidCount===0`（名单本身合法），此时“保存”只规范化名单，**不会改 mode 键**（I8 L94：不自动跨字段写），不能修复非布尔值。
  - L182：恢复默认只定义了“模式开/关 × 非空/空/草稿”；`modeOn===null` 既非开也非关，确认句、安全顺序、`空+无草稿` 的禁用/仅关分支全部未定义。
  - COPY-DECK L47：非布尔 mode+on-invalid 的文案是“可以打开选择模型重新保存，或恢复默认”，按钮 `打开选择模型`；若 L67 的“字段”按 L180 同义（含选择模型/保存/恢复默认）执行，该文案指向的按钮不存在。
- 后果：手工把 `modelWhitelistMode` 写成 `"true"`/`1` 进入 on-invalid（写门拒写、自动复核跳过、开关隐藏）。用户既不能开/关（不写 false），保存名单也不改 mode，若恢复默认也被“隐藏字段”吞掉，则 UI 无任何修复路径，只能直接改配置文件——与“坏名单恢复默认”的同类可修复承诺不一致。
- 最小修正：
  1. 明确 `modeOn===null` 只隐藏**开关**（避免二值化谎称开/关、避免写 false），**保留** invalid 文案 + `打开选择模型` + `恢复默认`（或明确唯一修复入口）；“字段隐藏、只重试”只用于 `readError/degraded`。
  2. 写死“打开选择模型并保存”对非布尔 mode 的效果：推荐**保存按钮在非布尔 mode 下禁用/仅提示恢复默认**（保存不修 mode，避免用户误以为已修复），或显式设计为保存时把 mode 归一为 `true`（会跨字段写，需 DCR，不推荐）；若保持“保存只写名单”，文案改为“请恢复默认或检查配置”。
  3. 定义 `modeOn===null` 的恢复默认：确认句（如“清除无效的白名单模式配置并清空模型白名单？”）、默认焦点取消、安全顺序（先 `unset mode`，失败中止无变化；成功后 `unset list`，失败提示 mode 已清除但名单保留；或单次原子写入两键——二选一写死）、草稿/空名单分支。
  4. 补测试：`mode="yes"`+合法非空/空/坏名单 ×（开关不渲染、不写 false、不调 enable、修复按钮可见、恢复默认确认/失败顺序、保存语义）。
  5. L178/L274 同步加 `modeOn===null` 分支（当前只藏在 §0.5 #7，规范正文没跟上）。

### M2（实锤）`feedbackViewOf` 失败 → `degraded:true` 没有可落地的归属：`degraded` 的唯一计算点在 rows/service，而失败点在 route；且 `ReviewViewData` 无 degraded 字段

- v9 内证：
  - L62/L187：`degraded` 是服务端唯一标记；`rows/review.ts` 一律 `whitelistView(readWhitelist(host.config), degraded ? undefined : v.mode, degraded)`；`safeReviewView` 在 service 内包 settings+analyze。
  - L64：`platform/routes.ts` 的 `feedbackViewOf(deps)` 失败 → 空 feedback + `degraded:true`，不得让整个 `review.view` 拒绝。
  - COPY L45/L123–124：优先级 0b 读的是 `whitelist.degraded===true`（`whitelist.readError===false`）。
- 源码对照（实锤）：
  - `platform/routes.ts:336-347` 的 `feedbackViewOf` 只返回 `FeedbackView[]`；`routes.ts:376` 是 `return { feedback: feedbackViewOf(deps), view: serviceOf('evolutionReview').view() }`；外层 `ReviewViewData` 在 `shared/contract.ts` 只有 `{feedback, view}`，**没有 degraded 字段**。
  - `rows/review.ts:119` 目前 `view: () => review.view()`（service 直出）；`whitelistView` 按 v9 要在 rows 里包，而 `feedbackViewOf` 在 platform 调用之后才知道失败。
- 为什么落不了地：route catch 掉 feedback 失败后，只能做 `{...view, degraded:true}` 之类的补丁；但此时 `view.whitelist` 已由 rows 以 `degraded=false`、`v.mode` 算好——`whitelist.degraded` 仍是 `false`，COPY 的优先级 0b 不触发，Section 不会短路；若在 route 里把 `whitelist` 也改成 `degraded:true`，platform 就要重新计算 snapshot/whitelistView（routes 当前不 import domain，v9 L316 禁止 platform import domain，且 raw readWhitelist 属 domain）；若把 `feedback` 投影搬进 service/`safeReviewView`，又改变 `evolutionReview.view()` 的返回形状（route 目前负责拼 `{feedback, view}`）。
- 另外：feedback 聚合失败只是“反馈列表读不到”，review 配置（settings/whitelist）完全可读；把它升级为全页 `degraded` 会显示“无法确认自动复核状态”并隐藏正常可用的白名单开关，是错误归因和过度降级。
- 最小修正（二选一写死）：
  - **推荐 A（按域降级）**：`ReviewViewData` 增 `feedbackDegraded?: true`（或 `feedback: {rows, degraded}` 判别，视 shared 预算）；route 只 catch `feedbackViewOf` → 空 feedback + `feedbackDegraded:true`；ReviewPage 的反馈区单独显示“反馈暂时读不到 + 重试”，不影响白名单/开关/统计；`review.view` 的 `view.degraded` 只由 `safeReviewView` 产出。
  - **B（全页降级）**：把 feedback 投影并入 `safeReviewView`/rows `view()` 同一 try，使失败时由同一处返回 `{degraded:true}` 且 `whitelistView(snapshot, undefined, true)` 同步计算；route 不再碰 degraded。需同步改 `evolutionReview` 提供形状与 route 拼装，并在 §6.1 列出 `shared/contract.ts`/`routes.ts`/`rows/review.ts` 的改动与预算。
- G0-12 增：feedback 聚合抛错 + review settings/analyze 正常 → review.view 不抛、白名单字段仍可用（A）或整页 degraded 且 copy 不谎称“无法确认复核状态”（B）；feedback 失败 + 白名单键也坏时 readError 仍优先。

### M3（实锤）condense 全键配置故障的“既有失败语义”取决于 `#settings()` 在 gate 前读取，但 L170 给出的顺序没有它

- v9 内证：
  - L170：condense 顺序“`model.available()` → `skill.readDoc`（SKILL_NOT_FOUND 先于 gate）→ `gate()` → 拒绝不调模型 → 允许 `complete` → 空输出 → dryRun/写回”。
  - L74 只说“condense `#settings()` 读取（maxTokens/timeout）在 full config 故障时沿用既有失败”。
  - L51/L218：全键配置故障在 curator/condense **沿用既有失败语义**，不宣称 `MODEL_WHITELIST` skip。
- 源码对照（实锤）：
  - 现有 `platform/commands.ts:405-412` 在 `readDoc` 之前构造端口（读 `curatorProvider/Model`），在 `readDoc` 之后读 `curatorReviewMaxTokens/TimeoutMs`；`config.get` 抛错时由外层 try/catch（L413/425）→ 命令失败。`domain/curator/settings.ts:51-56` 的 `cfgNumber` 直接 `config.get`，**不 catch**。
  - `run()` 之所以保持既有失败，是因为 `service.ts:366` **先** `this.#settings()` 再进 `#nominate`/gate；condense 是新入口，没有这行前置。
- 若按 L170 实现（gate 先于 `#settings()`）：全键故障时 `readWhitelist` 先捕获异常 → snapshot readError → gate 返回 `{allowed:false, reason:'read-error'}` → condense 返回 `skipped/MODEL_WHITELIST` + 白名单 read-error 文案。这就把“全键配置服务故障”说成了“白名单配置无法读取”，违反方案 B 与 G0-12。
- 最小修正：
  1. 在 L170/§3.4 顺序中显式加入 `const settings = this.#settings()`，位置写死为 **`available()` 之后、`readDoc`/gate 之前**（与现有“配置坏先于 SKILL_NOT_FOUND”一致；若要求 SKILL_NOT_FOUND 优先于全键故障，则需显式改现有优先级，不能默默变）。
  2. 顺序表写成：`model.available()` → `#settings()`（失败=既有 error，不 gate）→ `readDoc`（缺失=SKILL_NOT_FOUND）→ `gate()`（仅白名单键坏/名单坏/不在名单→skip；全键故障已在 `#settings()` 抛出）→ `complete` → 空输出 → dryRun/写回。
  3. 说明 off 路径：`#settings()` 成功、gate=legacy、`complete(input)` 内旧 helper 读 `curatorProvider/Model` 失败 → 由现有 try/catch 降级；on 路径 `readGovernanceRoute` 失败 → gate deny read-error。
  4. G0-12 增 condense 全键故障断言：不返回 `skipped/MODEL_WHITELIST`、不调模型、不写；另加“仅 whitelist 键坏 + settings 可读 → skipped read-error，readDoc≤1、write 0、artifact 不变”。

---

## 低

- **L1（实锤）`RowContext` 无 `on`，但计划未列 `rows/row-kit.ts` 改动**：v9 L109 自己写“`RowContext` 无 on（`row-kit.ts:18-23`）”；`rows/row-kit.ts:20-25` 只有 `get/provide/effect?/inject?`；L159/L309 要求 `attachModelPolicyGate` 先检查 `ctx.on/ctx.effect` 再 `ctx.on('tools/pre-execute',…,{prepend:true})`。在 `rows/runtime.ts` 直接写 `ctx.on` 会 TS 报错；需给 `RowContext` 增 `on?(event:string, handler:(...args:any[])=>unknown, opts?:{prepend?:boolean}): (()=>void)|void`（或受控结构类型 cast），并列入 §6.1 文件/预算（1–2 行）。同时注意 Cordis `ctx.on` 的返回值是否为 disposer 仍须 G0-3 真机确认（auto-review 在 `ctx.effect` 内 `yield stopListener`，说明它返回 disposer；但 rows 的 `RowContext` 类型不表达）。
- **L2（实锤）规范正文残留与 §0.5 冲突、易误导实现**：
  - L180 仍写旧面板文案 `…请关闭面板后重试。` +“重建草稿或保持关闭”，与 L65 与 COPY L46（`…可以重试，或关闭面板（不保存）。`、重试成功即关面板丢弃草稿）冲突。COPY 是唯一母稿可救，但 L180 在“核心设计/启用…终态”里应为最新口径。
  - L208 仍写固定 curator skip 文案“不在白名单或名单无效”，与 L63“reason 专用白话”、COPY L143（not-allowed/empty-list/config-invalid/read-error 分句+下一步）冲突。
  - L246 写“COPY-DECK.md v7 …约 75–85 条”，与 COPY 头部 v9、L179“约 100–130 条”冲突。
  - L255/L362 写 `SettingsPage ≤80`，与 L68/L327“可增至 ≤100（优先抽 SettingsLayout 保持 ≤90）”冲突。
  - L149/L310 写 rows 目标 `≤1450`，L322/L362 写 `≤1460`；实际预算上限 1500（实测 1492）。
  - 建议一次清掉旧句，避免第八轮之后再因“规范正文 vs 修订清单”二义升版。
- **L3（源码事实，非阻塞）`ToolExecution` 字段名**：rc5 `packages/core/tools/src/contracts.ts:249-262` 是 `name` 与 `arguments`，不是 `args`；v9 L160 写“采 `{tool,args,pinned,lastUsed,requestHeader}`”，需在 platform 明确 `tool=exec.name`、`args=exec.arguments`（含非对象/缺失归一），否则 domain 的 `args.action` 取不到 action，`skill_manage` 会落到 `action=unknown` 而把 `inspect/list/review` 误当写拒。属实现细节，但建议写进 pseudocode。
- **L4（实锤）`maxFile 598/600`**：AST 实测、最大文件即 `rows/review.ts`（598）；v9 要求 rows/review.ts 迁出 deliver/helpers 后再接线，方向对，但“只接线”仍会占几行，若迁出不足将直接触发 maxFile 而非 rows 桶。预算表应把“review.ts 迁出后 ≤590”列为硬检查，不只 rows 总量。
- **L5（低）`refreshFailure` + 旧缓存**：`client/core/query.ts:94-107` 刷新失败且已有 data 时保持 `status:'ready'`、只设 `refreshFailure`；`Review.tsx:47` 现有无条件提示“刷新失败，仍显示上次读取的内容。”。v9 说 degraded 优先短路、不显示假话，但 Section 的 `viewStatus` 未写 `refreshing`/`refreshFailure` 时的取值：旧 cache 是正常视图 + `refreshFailure`（此时是否当 degraded、用哪条文案、是否隐藏开关）；保存/切换成功后的 `refresh` 失败又该显示什么。建议在 controller 状态机里写死：`refreshFailure!==undefined` → 视为未知状态（非 readError 时用 degraded 文案）+ 只重试，不显示旧的白名单字段；`refreshing` 时保留旧值但标“正在刷新…”且禁写。

---

## 实锤 / 需验证

| 结论 | 等级 | 依据 |
|---|---|---|
| off 兼容 vs route 必填/漏 route 不放行不可同时按 v9 签名满足；端口只收 llm 无法做旧 helper 解析 | 实锤 | v9 L31/32/63/168–170/304/352；`platform/curator-model.ts:14-22`；`domain/curator/service.ts:299-321`；`rows/curator.ts:38-44`；`platform/merge-aux.ts:19-31` |
| 非布尔 mode 修复路径死/恢复默认未定义 | 实锤（文本） | v9 L67/178/180–182/274；COPY L47；I8 L94 |
| feedbackViewOf 失败无 degraded 归属；ReviewViewData 无字段 | 实锤 | v9 L62/64/187；`platform/routes.ts:336-347,376`；`shared/contract.ts` ReviewViewData；`rows/review.ts:119` |
| condense 全键故障若 gate 先于 settings 会误报 skip | 实锤（条件于顺序） | v9 L170/L74/L51/L218；`service.ts:366`；`commands.ts:405-412,425`；`settings.ts:51-56` |
| 预算基线（实测 AST） | 实锤 | 本次实跑：shared 2659/2712（余 53），rows 1492/1500（余 8），platform 3891/4000（余 109），domain 18928/30000，client 8192/10000，fn.ge80 29/30，maxFile 598/600，applyRowMax 160/200，tests.maxSpec 922/1000，scripts.lines 7404/8000，src.files 275/380 |
| prepend 先例与 deny 载体 | 实锤 | rc5 `experimental/auto-review/src/index.ts:745-785`（`ctx.on('tools/pre-execute', handler, {prepend:true})`，`yield` 返回值）；`core/tools/src/contracts.ts` PreToolDecision deny + ToolErrorInfo `{name,code,reason?}`；`core/tools/src/pipeline.ts:330-337` 生成 `Error: ${reason}` 与 info |
| 旧行为“选择性 curatorProvider/Model 错 + off → NEEDS_LIVE_SESSION” | 实锤（但机制措辞需改） | `service.ts:299-321` + `curator-model.ts:19-22`；是 service try/catch + 工厂读 config，不是端口内 try/catch |
| 非布尔 mode 实际渲染/修复按钮 | 需验证（设计矛盾需先修） | 无法从设计判定按钮是否随“字段”隐藏 |
| rows 插件运行期 ctx 是否真有 `on` 且返回 disposer | 需验证（G0-3） | 源码只证明行是 Cordis plugin 形状（`row-kit.ts:1-24`），未实跑插件加载 |
| 多 prepend 顺序、后注册 prepend ask | 需验证（G0-3） | 本次未检查 rc5 cordis `on` 的 prepend 实现（node_modules 搜索超时中止，未取证），不引用任何未核结论 |
| `available()` 实现能否完全不读 config | 需验证（修 H1 后） | 取决于 `createCuratorModelPort` 是否接受 config |

## 替代 / 更优解

1. **gate 用判别联合而不是 `route?` 可选字段**（H1）：避免“有没有 route”成为可忽略的偶然；`legacy:true` 显式表示 off，任何 on 允许缺 route 都是编程错误，service 可抛。这样端口签名保持 `complete(input, route?)` 同时 G0-11 能在 service/gate 层真正测“漏 route 不放行”。
2. **把“谁解析治理路由”收成一次显式策略**（H1 附带）：`resolveGovernanceRoute(config): {kind:'off'} | {kind:'on', route}` 与 gate 同源；off 才交给端口旧 helper。或者更彻底：off 也由 gate 解析 route 后传给 `complete`（只用于执行，不用于判断）——这样 `complete` 可保持 route 必填、彻底删掉 off 回退，唯一要改的是“off + curatorProvider 坏”的降级行为：gate 解析失败按 off legacy 返回 `{allowed:true, legacy:true}`，仍由 service 以旧 helper 语义处理。两条都比“可选 route + 端口 fallback”少一个 fail-open 面。
3. **feedback 降级按域而非全页**（M2 推荐 A）：反馈聚合失败不该隐藏可用的白名单配置与开关，也不该显示“无法确认自动复核状态”；单独 `feedbackDegraded` 或反馈区局部重试，语义更准，也避免 platform/rows 争抢 degraded 所有权。
4. **非布尔 mode 的修复动作只留一个明确出口**（M1）：推荐 `恢复默认`（清除两个键，安全顺序）为唯一出口；`打开选择模型` 保留但保存只写名单的语义要如实说明，别让用户以为保存能修 mode。若想少写分支，可在 parser 层把非布尔 mode 视为 `invalid mode` 并在恢复默认确认里写死“清除无效配置并清空名单”，不在 UI 里再分 on/off。
5. **condense 顺序在 §3.4 写成编号步骤**（M3），把 `#settings()` 放在 `available()` 后、`readDoc`/gate 前；`readDoc` 只做存在性只读一次，gate 后不再读。这样“全键故障=既有 error / 仅白名单键坏=skip / 技能不存在=SKILL_NOT_FOUND / 不可用=NOT_IMPLEMENTED”四条优先级一眼可测。
6. **`available()` 与 `readGovernanceRoute` 共用 llm 探测 helper**（H1）：`hasLiveModel(llm)` 只调 `streamOf`，端口可用性不再触 config；`readGovernanceRoute` 唯一解析点保留在 platform，rows 包装器只传 `available: () => hasLiveModel(ctx.get('llm'))`。

## 仍成立（v9 已修/可落地，不因上述问题否定）

- **发布硬门统一**：L355/L361/L369 一致为“真实模型证据=硬门；拿不到不发布，除非用户明确豁免且发布记录写明豁免范围”；未再发现“标未验证可发布”的旧句。
- **degraded 最小 payload 方向正确**：`ReviewService.view()` 第一行 `settings()` 会抛（`service.ts:587-589`），`safeReviewView` 包住整个组装并返回 `{degraded:true}`（不合成 `enabled=false`/空统计/`'aux'`）可落地；`Review.tsx:28-31` 目前先 `normalizeReview(data)`（会读 `view.lastRead/findings/enabled/mode`），所以 v9 要求 ReviewPage 在 normalize 前短路是必要且正确的，落地时须明确放在 L31 前，且 `normalizeReview` 的 `ReviewModel` 类型需能表达 degraded（或仅短路分支不调用它）。
- **readError 优先级与 I1/I5 自洽**：off 仅指可读且 mode 字面 false/undefined；全键 readError 属 fail-closed；写门 deny read-error；`reviewEnabled=false` 走既有 turnEnd 无白名单诊断；`not-foreground` 不记诊断——文本内部一致，且与现有 auto-delivery 位置（`rows/review.ts:131-170` 的 deliver、L171-229 listener）可接线。
- **写门载体**：`prepend:true` 先例、deny + `ToolErrorInfo` 持久 info、`Error: [PROTECTED]` 呈现路径均已在 rc5 源码核实；auto-review 在自身先 `await next()` 后于 `downstream.kind !== 'allow'` 时返回 downstream（`index.ts:777-780`），因此即使 auto-review 先于白名单 listener 执行，下游 deny 仍能传播——v9 的“auto-review 先 await next() 兼容”成立（多 prepend 顺序仍待 G0-3）。
- **curator skipped 载体**：现有 `CuratorReport['llm']` 只有 `off|ran|unavailable`（`report.ts:100`），加 `'skipped'`+`code?/message?` 是最小扩展；`run().message`/`summaryOf`/`normalizeCuratorRun`/`normalizeCurator`/`Curator.tsx` 的落点与 v9 §2 描述一致（`service.ts:414` 固定完成句；`client/models/curator.ts:36-52` 丢 llm 属实）。
- **merge-aux 显式 route**：现有 `merge-aux.ts:27-31` 确无 route；改为显式 `readGovernanceRoute` 后传 `complete(..., route)` 可行，且 merge 不做白名单 gate 符合用户“merge 命令不管”。需保留“全键/治理路由坏时 merge aux 的既有失败/降级”归属（建议在 G0-11 前补一条：merge-aux 读路由抛错时的行为，别让显式 route 把 merge 路径变成新的未捕获异常）。
- **预算基线**：本次实测与 v9 §6.2 一致；shared 余 53 容纳 +19–31 可行；rows 余 8 紧张但计划迁出后可行；`createReviewPorts` 98/100、ReviewPage 85、buildRunChecks 90、fn.ge80 29/30 与描述一致；`SettingsPage` 目前 80，扩到 ≤100 仍在 100 上限内（但正文 ≤80 旧句需清，见 L2）。
- **G0-1..15 覆盖面**：关键路径基本覆盖（G0-12 真 rows/全键/选择性 settings/feedback；G0-11 五路径+skipped 报告/UI+condense dry-run/readDoc≤1/write 0；G0-3 prepend/attach-failed；G0-14 前台/子代理/job child）。缺口是 H1/M1/M2/M3 对应的断言：off legacy 与 on 缺 route 的协议测试、非布尔 mode 修复/恢复默认测试、feedback 降级归属测试、condense 全键故障顺序测试。

## 未验证（本次未跑/无法从设计判定）

- G0-1..G0-15 全部未真机/未实现；prepend 多监听器顺序、后注册 prepend ask、dispose 回收未实测。
- rc5 cordis `ctx.on` 的 `prepend` 实现细节本次未取证（node_modules 检索超时）；仅确认 auto-review 先例与调用形状。
- rows 插件运行期 `ctx.on` 是否存在、返回值是否 disposer、`RowContext` 扩展后的类型/结构门（verify-structure）影响未验。
- 共享 `ReviewViewPayload` 改判别联合（正常字段完整、降级缺字段）对 `normalizeReview`/`Review.tsx`/契约测试的编译影响；v9 在 §6.1 只给 `whitelist?` 可选，未说明联合类型改动量，需在实现前用 tsc 估算 shared 增量是否仍 ≤53（可能超出“6–10 行”估算）。
- 真实模型证据（名单内强轮触发 + 名单外弱轮跳过/写拒）、rc5 真机 UI/8 语/390/暗色/读屏、fresh profile 默认治理路由目录可见性、`remote.models`、G0-5/6/7/10/11/12/15 全未执行。
- `available()` 最终实现是否触 config（取决于 H1 修正）未定。
- 预算在新增 feedback 降级字段（若选 A 改 `ReviewViewData`）或 gate 判别联合（domain 行数）后的 AST 增量未实测；domain 余量足，shared 余量 53 需复测。

## 必须修清单（最小，按优先级）

1. **H1**：统一 gate 返回判别联合、`complete(input, route?)` / `createCuratorModelPort(config,llm)`、`available()` 仅探 llm；off=legacy 显式、on 允许必带 route、缺 route/缺 legacy 不放行；修正“端口内 try/catch”措辞；同步 L31/L32/L63/L168–170/L304/L352 与 §6.1；G0-11 加三条断言。
2. **M1**：`modeOn===null` 只隐开关、保留修复入口；写死保存与恢复默认语义（含空/坏/草稿）；L178/L274 补分支；补测试与 COPY 行。
3. **M2**：定 feedback 降级归属（推荐按域 `feedbackDegraded`，或并入 `safeReviewView` 统一 degraded）；同步 `shared/contract.ts`/`routes.ts`/`rows/review.ts`/client 文件清单与预算；G0-12 补 feedback 失败用例。
4. **M3**：condense 顺序显式加入 `#settings()` 于 `available()` 后、`readDoc`/gate 前；G0-12 加 condense 全键故障与 selective whitelist 故障断言。
5. **低项随同修**：`RowContext.on?`/cast + `rows/row-kit.ts` 入清单；清理 L180/L208/L246/L255/L362/L149/L310 旧句；明确 `exec.name/exec.arguments` 映射与 `skill_manage` action 归一；`refreshFailure/refreshing` 的 Section 状态写死；`review.ts` 迁出后 maxFile ≤590 硬检查。

> 说明：本报告只写本文件；未修改设计、COPY、源码或其它评审文件；未运行宿主/浏览器/安装/测试。
