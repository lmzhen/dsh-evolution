# R34 — 协议/可落地性独立评审（v13 冻结稿）

- 评审者：wl12-r34-protocol（全新独立；未读本轮 R35/R36，未引用作者或上一轮结论作为证据）
- 时间：2026-12-25
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f126`
- 冻结稿：`MODEL-WHITELIST-DESIGN.v13.md` sha256 `2f1ad857b5fc8ebf4e7b111fdae73dc721fc3b70922b0cb30bd57319d3d18810`（一致）；`COPY-DECK.md` sha256 `0f79775920c60572f911ad2e3dbf4a58664d6e685d53272d6f2cba1d3e62e01e`（一致）
- 方式：只读源码、只读预算门禁（`verify-budget.mjs --json`，TypeScript 6.0.3 取自 rc5）；未运行宿主/浏览器/安装，未改产品代码，仅写本文件。

## Verdict

**changes-required**（1 个中：类型契约不成立；1 个中：`report()` 空值语义混淆；1 个中：平台预算算术与硬门余量；另 1 个中：全键读错下自动 tick 的“既有忽略”不成立。无高严重度安全问题。）

## 实锤 / 需验证

| # | 严重度 | 类别 | 结论 | 证据（已亲自核对） | 最小修正 |
|---|---|---|---|---|---|
| M1 | 中 | 实锤（编译器实测） | **`normalizeReview(data)` 在短路后不会被 TS 收窄，v13 的类型签名与调用方式不能通过 tsc。** v13 第 72 行声称 `normalizeReview(data: ReviewViewData & {view: ReviewViewOk})` 可由“先判 `data.view.degraded===true` / `readError`，TS 在短路后窄化”成立；TS 只窄化 `data.view` 属性路径，不会把外层 `data` 收窄为 `ReviewViewData & {view: ReviewViewOk}`。 | v13:72；`client/models/review.ts:22`（当前签名 `normalizeReview(data: ReviewViewData)`）；`client/workbench/pages/Review.tsx:31`（当前调用点）。用 rc5 的 TS 6.0.3 对等价结构实测（strict，`if (data.view.degraded===true) return; normalize(data)`，签名 `Data & {view:Ok}`）：`error TS2345: Argument of type 'Data' is not assignable to parameter of type 'Data & { view: Ok; }' … Property 'x' is missing in type 'Deg' but required in type 'Ok'`。 | 不要依赖外层窄化。最小改法：短路后用 `const view = data.view`（此时为 `ReviewViewOk`），调用 `normalizeReview({ ...data, view })`；或签名改为 `normalizeReview(data: ReviewViewData, view: ReviewViewOk)` / 只传 `(view, data.feedback)`。G0-12 的 tsc 必须直接编译 `Review.tsx` 的实际调用形态，不能只 TypeScript 单元级检查 `ReviewViewPayload`。 |
| M2 | 中 | 实锤（源码语义） | **`report()` 用 `null` 同时表示“无报告”和“读取/解析失败”，v13 的 `null→reportDegraded:true` 方案分不清，必然在“无报告”或“损坏报告”之一误报。** 当前 `report()`：无 `reportRunId`/无 artifact/无 content/JSON 解析失败全部 `return null`；只有 `curator.view` 外层 `try/catch` 捕不到损坏 JSON（内部已吞掉）。v13 第 128 行明确“解析失败返回 null 的语义：`curator.view` 视为无 `llm` 且 `reportDegraded:true`”；若按此把任意 `null` 当降级，首次安装/从未运行（`report()` 也为 `null`）会在常驻“上次结果”统计上显示“上次整理结果读取失败，暂时无法显示。”；若只捕 throw 则损坏 JSON 永远不降级，G0-11 的“注入损坏 report”无法触发。 | v13:73、v13:128、v13:137；`domain/curator/report.ts:268-283`（`if (id===undefined\|\|id==='') return null`；artifact/content 缺失 return null；`catch { return null }`）；`client/workbench/pages/Curator.tsx:127-131`（“上次结果”始终渲染）；`domain/curator/report.ts:82-104`（报告 schema）。 | 把“是否应有报告”与“报告能否读出”分开：在 `platform/view-safe.ts` 用 `svc.status().reportRunId`/`reportArtifactId`（或新增 typed `reportResult(): {kind:'none'}\|{kind:'ok',report}\|{kind:'degraded'}`）判定；只有“存在报告引用但读/解析失败”才 `reportDegraded:true`，无引用则无 llm 且不降级。G0-11 至少覆盖：从未运行（无报告不报错）、损坏 JSON、artifact 缺失、report 抛错四格。 |
| M3 | 中 | 实锤（算术） | **平台预算的标题区间与自己的分项上限不一致，且逼近 4000 硬门只剩数行。** 以 3891 为基线，按 v13 第 224 行自己给的分项上限：`50+25+25+8+6+6−19=101`，平台应为 **3949–3992**（3949 下限正确，上限不是 3985）。其中 `commands` 的 `−19` 需把 `runCondenseCommand` 从当前 27 个非空行压到 ≤8 个非空行；`view-safe` 15–25 要容纳当前 12 非空的 `feedbackViewOf` 加上 curator report 安全包装/导入/类型，若实际 30–36 行且其他项取上限则到 3997–4003，越硬门。 | v13:55、v13:224；预算实测：`platform=3891/4000`（只读 `verify-budget --json`）；`platform/routes.ts` 590 非空；`commands.ts:402-428` 27 非空；`routes.ts:336-347` 12 非空。rows 侧算术成立：`1492−76=1416`、`1416+(43..65)=1459..1481`；76=40（131-170）+22（50-73）+14（35-48）逐段实测；只迁 54 的最坏 1503 结论正确。 | 按分项重新列账（至少把上限改为 3992），把 `view-safe` 与 `commands` 薄壳按实际目标行数固化；为 `view-safe` 设硬上限（如 ≤25 行，超限拆到既有 `review-aux`/`curator-model`）并在 G0-10 同时卡 `platform≤3985` 或留 ≥10 行余量；`view-safe` 15–25 的估算不能只列数字不列“包哪些函数、各几行”。 |
| M4 | 中（前提：全键 readError 按 G0-12 可达） | 实锤（控制流） | **“全键配置故障时自动 tick 既有忽略”不成立：`rows/curator.ts` 的 60s 定时器在 `.catch` 之外同步调用 `readCuratorSettings(host.config)`。** 若全键读取表现为 `liveConfigPort`→`entries()` 抛错（v13 第 50 行把全键读错作为前提），定时器回调会同步抛出未捕获异常，根本走不到 `service.run().catch(()=>{})`；而 v13 第 138 行把它写成“自动 tick 既有忽略；不调模型/不写”。 | v13:50、v13:138；`rows/curator.ts:66-71`（`const settings = readCuratorSettings(host.config)` 无 try/catch，随后才 `void service.run().catch(()=>{})`）；`rows/row-kit.ts:93-122`（`entriesOf` 调 `configEditor.entries()`；`liveConfigPort.get` 每次调用都走它）；`domain/curator/settings.ts:72-96`（每个字段直接 `config.get`）。 | 把自动 tick 的预检查包在 `try/catch` 内（失败即本次跳过，下一次再试），或删除预读、把 enabled/autoStart 判定交给 `service.run()` 自己的 `#settings()`（由现有 `.catch` 接住）；G0-11/G0-12 加“全键抛错下自动 tick 不逃逸”的断言。 |

### 低 / 需验证

| # | 严重度 | 类别 | 结论 | 证据 | 修正/说明 |
|---|---|---|---|---|---|
| L1 | 低（需验证） | 需验证 | **“仅白名单两键读错 / 选择性 curatorProvider 读错”通过当前真实 `liveConfigPort` 不可达，只能由测试替身按 key 注入。** `liveConfigPort.get(key)` 每次都调用 `entriesOf(configEditor)`→`configEditor.entries()`，没有按键抛错的分支；真实故障只能是 `entries()` 整体抛（全键）。因此 §3.3/§3.4 的选择性 readError 真值表可作为防御性契约，但不应写成生产可达矩阵；G0-12 要么用 wrapper 注入并注明“仅故障注入”，要么改成 typed reader。 | v13:50、v13:64、v13:138、v13:194-196；`rows/row-kit.ts:93-122`；`domain/review/service.ts:51-86` 同源读 config。 | 在文档/G0-12 明确“选择性读错为 ports 层故障注入，生产 liveConfigPort 只有全键抛错”；或为 whitelist 单独 typed reader 并把可达性写清。 |
| L2 | 低 | 文案/一致性（仅记录） | **`evaluateEnable` 用 `state==='on-invalid'` 覆盖 `modeOn===null` 且名单合法（`invalidCount=0`）的情形，UI 依赖 `modeOn` 三态分支可自洽；但 `invalidCount` 此时为 0，任何按 `invalidCount>0` 判断“坏名单”的路径都会漏掉非布尔 mode。** v13 已把恢复默认条件写成 `nonempty \|\| invalidCount>0 \|\| modeOn===null`，方向正确；实现时 `savedCount=count+invalidCount` 与“另有 invalidCount 个无效配置”在 `modeOn===null, list 合法` 时不能声称名单无效（invalidCount 为 0）。 | v13:64-70、v13:147、v13:150-151、v13:161；`readWhitelist` 对“其他类型 mode”的分支只计 list 坏数。 | G0-7 增加 `mode="yes"` + 合法非空名单一格：确认面板不显示“名单无效”、不据此禁用恢复默认，`savedCount` 只计名单项。 |

## 替代 / 更优解

1. **M1**：比“加强类型断言/`as`”更稳的是把 `ReviewViewOk` 作为 `normalizeReview` 的独立入参，或让 `normalizeReview` 接受 `ReviewViewPayload` 并在内部对 `degraded` 分支返回显式 `null`/`ReviewDegraded`。后者把“降级不读统计/空态”做成模型层不变量，ReviewPage 只需 `if (result.kind==='degraded')`，不必依赖 JSX 中的属性窄化；代价是改 `normalizeReview` 现有签名与调用点（当前仅 `Review.tsx:31` 一处）并新增小类型，收益是 G0-12 tsc 不再依赖调用点的控制流技巧。
2. **M2**：更干净是让 `report()` 返回判别联合（`none/ok/degraded`），或新增 `reportState()`；`curator.view` 只消费 `reportState()`，避免“null 双关”。若不想动既有 `report()` 调用方，就在 `view-safe` 里以 `status().reportRunId` 判定，且对“有 runId 但 artifact/content 缺失”返回 degraded；不要用 `report()===null` 单独判定。
3. **M3/M4**：平台预算与其在估算里留 15 行弹性，不如明确把 `view-safe` 中的 `feedbackViewOf` 保留在 routes？不——它要移出以腾 `routes≤600`；更优是把 `view-safe.ts` 拆成仅 `safeFeedbackView` 与 `safeCuratorReport` 两个小函数并限定总行数，同时把定时器预检查删除（由 `service.run` 的 `#settings()` 统一失败语义），既少一个读配置点，也消除 M4 的同步抛错路径。

## 仍成立（本次亲自核对、无异议）

- `safeReviewView` 的位置与包法：`review.view()` 当前确为同步整段（`settings()`→`analyze()`→`states()`→`home.read(review.last)`→`parseJsonObject`），`domain/review/safe-view.ts` 包整个 `view()` 能覆盖这些失败点；rows 只留一行包装 + whitelist 的方向正确。`degraded→overview findings null` 与现有 `Array.isArray(findings)?...:null` 等价（`routes.ts:233-234`），无需改 overview 语义。
- rows 预算算术与迁移对象：实测 `rows/review.ts` 227 非空，`deliver` 40 + helpers 22 + interfaces 14 = 76；`1492−76=1416`，只迁 54 会到 1503 的上界判断成立。
- aux pinned 链：`PendingAux` 加 `model?`、`push`/`deliverAuxReview` 透传、`createPorts(selection)` 使用 pinned、`createReviewPorts` 在 `current()` 缺失时若给了 selection 仍可构造，方向在源码上可落地（`aux-queue.ts:7-20,58-61`；`aux-delivery.ts:13-36`；`review-aux.ts:45-51`）。`ackDelivery(false)` 的 one-shot 回滚/cadence 保留与源码 `service.ts:310-324,467-473,516` 一致。
- 写门接缝：`ToolExecution` 字段确为 `name`/`arguments`（`packages/core/tools/src/contracts.ts:249-262`），`tools/pre-execute` 在 approval 之前（`pipeline.ts:314-320`），`prepend` 先例与 LIFO 事实与 rc5 `events.ts:318-326`、auto-review `index.ts:745-785` 一致；`ctx.effect` 接受返回 disposer（`vendor/cordis/src/fiber.ts:443-446`）。`RowContext` 当前确无 `on`，补可选类型并在 `runtime.ts` 于 `ctx.provide('evolution')` 前挂载的方向可落地；memory/skill 等 row 均 `inject=['evolution']`，attach 失败先于 provide 时不会出现无门运行。
- 14 个 `skill_manage` action 与只读三件套：源码 `SKILL_ACTIONS` 为 `review,list,inspect,create,update,patch,delete,write_file,remove_file,restructure,extract,feedback,pin,unpin`；memory 工具只有 add/replace/remove 写操作。按 `inspect/list/review` 放行、其余（含 feedback/pin/unpin/extract/未知/缺失）拒绝，与用户“只读/搜索仍可、feedback 属写”的边界一致。
- 空草稿三态：`modeOn===true` 且规范化空（含 invalid 子集清空）不调 mutate、保留“我的选择”同拦、`modeOn===false` 可存空、`modeOn===null` 隐藏开关且保留恢复默认出口——这些规则互不矛盾，且 `evaluateEnable` 对 `on-invalid`/`on-empty`/invalidCount 的优先级足以拦住开启。
- `off-by-switch` 独立分支、非前台静默、turnEnd 后重读（inject 仍非 off 则 ack false；已 off 则放行）与“旧带 pinned aux 关闭后仍用 pinned”的组合与现源码时序相容，无自相矛盾。
- `viewStatus` 的 error 定义（首载失败或 `refreshFailure`）与 `q.review` 快照字段对应：`query.ts:104-107` 在有缓存时写 `refreshFailure`、首载失败写 `failure`；缓存旧 payload 的 `readError/degraded` 不参与四格判定，方向正确。
- curator 五路径共用 `CuratorService`+gate 的落点与当前调用图一致：自动 tick、手动 run、`routes.ts:499` curator.run、condense 均落到 `CuratorService`；`merge-aux` 目前只读 model.complete，v13 明确不按白名单拦 merge、只显式传 route，符合“merge 命令不管”。
- `10 组 op×reason`、`tool-denied` 5 reason、`attach-failed`、`whitelistFailureReason` 四归因（read-error/config-invalid/route-unreadable/review-settings-error）在文本与分支上互斥；G0-1..15 编号覆盖了本轮要求的主要失败注入与真机矩阵（但均为未执行探针）。

## 未验证（本轮未执行）

- G0-1..15 全部未真机；`safeReviewView` 注入实测、`viewStatus` 四格 DOM/截图、8 语 key、390/暗色/读屏均未跑。
- `normalizeReview` 修法后的实际 tsc/构建未跑（仅用 TS 6.0.3 对等价结构做了内存编译验证）；M1 的实际类型在实现后须以 G0-12 tsc 为准。
- `report()` 四种状态（无报告/损坏 JSON/artifact 缺失/抛错）在真实 `curator.view` 的 DOM 行为未跑；M2 的修正方案未实现。
- 平台逐文件净增行数未逐行编账（本轮只核了基线 3891、routes 590、feedbackViewOf 12、commands 当前 condense 27）；M3 的分项上限是依据 v13 自报范围与源码函数体的估算，实现后须以 G0-10 AST 实测为准。
- 全键 config 故障的真实触发点（`configEditor.entries()` 是否会在生产中抛错）未验证；M4/L1 的可达性以此为前提。
- `COPY-DECK` 8 语与全部逐字模板未在真实 UI 对照；本轮只核了中文 §2.4/§5 与正文引用的一致性。
- 未评估平台 rc5 之外的旧宿主/rc4 真机；prepend 注册顺序、后注册 ask、dispose 行为仍属 G0-3 未验证项。

## 必须修清单（按严重度）

1. **M1（中）**：`Review.tsx` 短路后不要直接把 `data` 传给 `normalizeReview(data: ReviewViewData & {view: ReviewViewOk})`。改为构造带已窄化 `view` 的新对象，或调整 `normalizeReview` 签名；同步把 G0-12 tsc 改为编译真实 `ReviewPage` 调用（而非仅类型等价的构造样例）。涉及：v13:72、`client/models/review.ts:22`、`client/workbench/pages/Review.tsx:31`。
2. **M2（中）**：区分 `report()===null` 的“无报告”与“有报告但读/解析失败”。`view-safe` 需依据 `status.reportRunId/reportArtifactId`（或 typed report result）决定 `reportDegraded`；G0-11 覆盖无报告、损坏 JSON、artifact 缺失、抛错四格。涉及：v13:73、v13:128、v13:137、`domain/curator/report.ts:268-283`、`client/workbench/pages/Curator.tsx:127-131`。
3. **M3（中）**：重列平台账：把上限 3949–3985 改为与分项一致的 3949–3992，给 `view-safe` 与 `commands` 薄壳逐函数编行，并在 G0-10 设明确的最大行数/余量；若 `view-safe` 或 `commands` 实际超过预算，按 v13 声明停下 DCR，不得用“可后置”忽略。涉及：v13:55、v13:224、`platform/routes.ts:336-347`、`platform/commands.ts:402-428`。
4. **M4（中，以全键 readError 可达为前提）**：把 `rows/curator.ts:66-71` 的定时器预读 `readCuratorSettings(host.config)` 放进 try/catch，或删除预读交由 `service.run()` 的 `#settings()` + 现有 `.catch`；G0-11/12 增加“全键抛错下自动 tick 不逃逸”。涉及：v13:138、`rows/curator.ts:66-71`。
5. **L1/L2（低）**：文档/G0 明确选择性读错仅 ports 层注入，或改为 typed reader；G0-7 补 `mode="yes"`+合法非空名单一格，确认 `invalidCount=0` 时 UI 不误称名单无效、`savedCount=count`。

## 一句话结论

v13 在协议主链（整段 `safeReviewView`、aux pinned、写门接缝、空草稿、turnEnd 重读、viewStatus 四格、curator 四归因）上比前稿闭合，rows 预算与迁移对象也经源码实测成立；但冻结稿仍留下 4 个中等可落地性缺口（TS 调用不能编译、`report()` null 双关、平台预算算术/余量、自动 tick 同步抛错），按“无高/中阻塞才通过”的规则，本轮 **changes-required**，修正后需再拉全新独立评审。
