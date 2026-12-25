# R38 架构 / 长期最优 / 反屎山独立评审（round-13，v14）

- 评审对象：`MODEL-WHITELIST-DESIGN.v14.md`（SHA-256 `d92c415b…5b94`，实测一致）、`COPY-DECK.md`（SHA-256 `db0bd496…9a5d`，实测一致）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（实测）；平台源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。只读审查，未改产品源码、未运行宿主/浏览器/安装；仅运行 `verify-budget`。
- 立场：不预设 v14 已修好；只采信我本次在源码中核对到的行。上一轮报告未作为论据引用。

## Verdict

**`changes-required`** —— 有 2 个高阻塞（其中 1 个直接击穿 I5 的“review 行未激活即 off”承诺）、3 个中阻塞。核心不是“还能再优化”，而是 v14 把两个关键接缝写成了尚未存在的平台能力，且预算/归属有可证实的自相矛盾。修掉后可再审；不建议以 G0“实现时再看”放行。

## 高（阻塞）

### H1. `isReviewActive` 探针在所有真正的调用点被丢掉；I5 的“保留配置但 review 行 inactive → off”当前不成立

- 设计 §3.1（v14:64）要求 `readWhitelist(reader: WhitelistReader)`，`WhitelistReader {get(key):unknown; isReviewActive?():boolean}`，并靠 `isReviewActive?.()===false` 直接返回 off。
- 但 §3.3（v14:99）写的是 `evaluateToolGate:(call)=>domainEvaluateToolGate(readWhitelist(config),call)`；§3.4（v14:111）写的是 `readWhitelist(host.config)`。`config`/`host.config` 是 `liveConfigPort` 的 `ConfigPort`（`rows/row-kit.ts:114-121`），只有 `get/snapshot`，**没有 `isReviewActive`**。因为该属性是可选的，TS 不会报错，运行期直接走“无探针”路径。
- 这不是理论风险：rc5 `ConfigEditor.entries()` 取自 `loader.entries()`（`rc5-source/packages/boot/config-editor/src/index.ts:67-68`），而 `EntryTree.entries()` 遍历整棵树、不筛 `disabled`（`vendor/loader/src/config/tree.ts:100-106`）。因此“review 行被禁用但 profile 保留配置”时，`liveConfigPort.get('review.modelWhitelistMode')` 仍能读到 `true`，`readWhitelist` 会得到 on；自动复核、写门、curator 门都以为模块仍在。这正是 I5 第⑤场景要排除的“隐形开启残留”。
- 设计 §3.2/§3.3 只说“rows/runtime 注入 active 探针”，没有定义探针的真实来源、reader 的构造位置、以及如何把同一个 reader 传给 auto/aux、工具写门、curator 门、merge 调用方。`row-kit +1` 只列了 `on?`，`RuntimeHost`（`rows/row-kit.ts:28-37`）没有 `rows` 字段；`host.rows?.isActive?.('review')` 是假想的宿主 API。G0-9 说“宿主无该信号则不通过并补 seam”，等于把安全不变量押在一个未验证的平台能力上。

**最小修正（必须落进设计，不是 G0 待办）**：
1. 定死一个 reader 工厂，例如 `createWhitelistReader(configEditor, isActive)`；`isReviewActive` 做成**必填**（去掉 `?`），从类型上杜绝“传 ConfigPort 也能编译”的静默降级。
2. 探针用现有可核事实实现，不再假设 `host.rows`：例如运行时在 `ctx` 上做惰性 `() => ctx.get('evolutionReview') !== undefined`，或基于 loader entry 的 `disabled` + fiber 已启动状态；二选一后写进设计并列入 G0-9 三探针（entries 不含 / 含但 disabled / 含但 apply 失败未 provide）。
3. 写清同一 reader 的传递路径：`rows/runtime` 持有 reader → 写门闭包、`rows/review` auto/aux、`rows/curator` gate、`rows/merge` 调用处全部用这个 reader，不得再出现 `readWhitelist(host.config)`。

### H2. `turn-pipeline.ts` 下沉 domain 没有合法的平台端口：按现设计只能 domain→platform 反向依赖，或根本减不下 rows 行数

- 设计 §3.2（v14:78-89）和 §4（v14:224）要求新 `domain/review/turn-pipeline.ts` 承接 `routeTracker/accumulator/listener`，包含 `normalize→observe→sessionAudited 早退→accumulate→auto-delivery→清理`，`rows/review` 只调 `attachReviewTurnPipeline(host,deps)`；deps 只列 `{review,auxQueue,diagnostics,now,isForeground,readWhitelist,injectNotice,ackDelivery}`（v14:81），没有 normalizer / attach / sessionAudited 端口。
- 现状：listener 在 `rows/review.ts:171-229`，它依赖平台函数 `normalizeSessionFeedEvent`、`createSessionAuditedProbe`、`attachToolEvents`（`rows/review.ts:23,85-94,230-232`），以及 `get('agents')` 的 sweep（`:180-181`）。`domain/` 当前**零** `platform/` import（本次 grep 全目录无匹配）。若把 listener 原样搬进 domain：
  - 要么 `turn-pipeline.ts` 反向 import `platform/tool-events.ts`，打破现有 domain/platform 分层（I8 只写了“platform 不 import domain”，但现状是双向隔离，这个先例不能默默开）；
  - 要么把 `normalize`/`attach` 留在 rows，那 rows 仍然持有 listener 与归一化，`rows/review` 不可能只剩“120–140 行”，§4 的 1410–1446 估算也失去依据。
- 另外 `attachReviewInboxEvents`（`rows/review.ts:233`）和 `runDeep`/`provide` 仍在 rows，但设计 §3.2 的“rows/review 只调 attachReviewTurnPipeline + view 一行 + stores/queue 装配”没有说明谁保留 inbox 与 runDeep；这是可数行数差异，不是措辞问题。

**最小修正**：把“传输/监听”与“轮次状态机”拆开，明确 port 方向：
- 方案 A（推荐）：新增 `platform/review-turn-feed.ts` 承接 `attachToolEvents`、`normalizeSessionFeedEvent`、`createSessionAuditedProbe`、`attachReviewInboxEvents`，向 domain 的纯 reducer/状态机发出 `{sessionId, normalizedEvent, audited}`；`domain/review/turn-pipeline.ts` 只依赖此事件结构与注入的 `deliver`/`readWhitelist`，不 import platform。rows/review 只做两行装配 + service 构造/runDeep/provide。
- 或在 domain 定义 `ReviewTurnFeedPort`（attach/normalize/sessionAudited/agentSweep），由 rows 注入实现，并把这些端口写进 deps 与 G0-1/2。
- 同步修正：`rows/review` 预算按“listener 是否仍留 rows”二选一精确重算；`get('agents')` 的 sweep 不能从 deps 中漏掉（现设计 deps 没有 `get`）。

## 中（阻塞，长期最优/预算/归属）

### M1. platform 预算仍偏乐观，且与 §3.3 自相矛盾；只余 8 行不是“已验证”

- 实测 `verify-budget`：platform `3891/4000`，余 109；设计 §4（v14:224）写“+57–101 → 3948–3992（高值余 8）”，同时 §3.3（v14:99）写 `platform/model-policy.ts (~35–50)`。同一文件在正文 35–50、预算表却按 +55–70 计，说明预算表自己也在补差。
- 按设计文字逐项估：
  - `curator-model.ts` 现为 50 非空行（含 stream 适配）；要加 `available()`、必填 route 的 `complete`、`completeLegacy`、`readGovernanceRoute`（可抛）及接口，只有 +15–25 明显偏紧，合理区间 +20–30。
  - `platform/view-safe.ts` 计 +15–25，但它要容纳 `feedbackViewOf` 12 行 + `curator.view report()` 三态（`reportRunId` undefined / null 或抛错 / 正常，含 types/imports）；同时 `routes.ts` 现有 `curator.view`（`:377-394`）完全不读 `reportRunId`，新增分支需要调用/拼装。`routes.ts` 仅凭删 11 行 `feedbackViewOf`（`:336-347`）再加 1 行 import，很难得到 −9；报表分支若不在 view-safe 里整段代劳，routes 还要 +5–10。整包 +57 是乐观下界，高值更可能 4020 上下。
- 硬上限 4000 是门禁，不是参考；G0-10 只能事后抓超限。`model-policy >70` 的兜底“把 reader 移 `rows/row-kit`”还会和 `row-kit +1` 的行预算冲突（reader 两段合计约 15–20 行），说明兜底路径没有做账。

**最小修正**：在 v15 写死 `view-safe.ts` 的导出签名与 `routes.ts` 的改动后行数（例如 `safeFeedbackViewOf(deps): {items, degraded}`、`curatorReportView(svc, base)`），按准确函数体重估；若仍无确定余量，先落空壳文件跑 AST（设计已允许“空壳跑 AST”，就把它提前到评审/开工前），或明确缩减（例如把 `readLastUsed/readRequestHeader` 直接放 `rows/row-kit` 并从 rows 预算抵扣），不能保留“8 行余量”的口头承诺。

### M2. 把 `/evolution condense` 塞进 `CuratorService` 是归属错误，且“薄壳不建端口”与传 `write` 自相矛盾

- 设计 §3.4（v14:117）定义 `CuratorService.condense({name,dryRun,signal,write})`，§4（v14:223）写 `commands.ts` 薄壳“不建端口/不调模型/不写”，但同一句里又传 `write`。`write` 就是 `CondenseWritePort`，commands 仍在构造/传递写端口；若要“不建端口”，应按设计从 rows/curator 注入，但 rows/curator 当前没有 `SkillWriteService`（`rows/curator.ts:33-44` 只建 skill/usage/archive；实际写服务在 runtime `deps.write`，`rows/runtime.ts:78,108-121`），设计没有补齐这个装配。
- 归属上，condense 是一次用户显式触发的“压缩一个 SKILL.md 并写回”技能写操作，不属于 curator 的生命周期扫描/归档/合并/报告；`CuratorService` 现有 468 非空行（`domain/curator/service.ts`），把模型门、读 doc、dry-run、写回和专用报告语义塞进去，会同时扩大该服务和 commands 的接口面，长期是“哪个服务都能写技能”的耦合。
- 设计的目标其实只是复用同一治理 gate 与模型端口；这不需要把命令搬进 curator。

**最小修正（推荐）**：新增独立的 `domain/skills/condense-service.ts`（或 `domain/skills/condense-run.ts`）承接 available→settings→readDoc→gate→complete→dry-run/write，构造时注入 `{skill, write, governanceGate, model}`；`commands.ts` 只做参数解析并调用它，`write` 由 rows/runtime 的同一 `SkillWriteService` 或 commands 的 `deps.write` 适配一次。`governanceGate` 由 `rows/curator` 或一个共享的 `rows/governance-gate.ts` 工厂构造，curator 与 condense 共用判定，不共用 service。否则必须明确 `write` 端口由谁提供、`CuratorService` 只为 gate 共用而接纳命令的理由，并把这个新增职责写进服务边界与预算。

### M3. 函数预算没有确定性落点：`createReviewPorts` 只剩 2 行、`fn.ge80` 只剩 1 槽，靠“必要时拆”不算设计

- 设计 §4（v14:224）称 `fn.ge80 29/30`，`createReviewPorts` 98→≤100（同槽）、`SettingsPage` 80→≤100（同槽）、`ReviewPage` 85→≤100（同槽），新 helper 全部 <80，且不新增 ≥80。问题：
  - `platform/review-aux.ts:45-142` 现为 98 行（设计自述），要加 `selection?` 参数并把 `current()` 改为 `selection ?? current()`（§3.1/§3.2），合理改动就会碰到 100；一旦 101 行，`fn.ge80` 无空槽且 `fn.max 100` 硬超，设计没有给出必拆点（如把 `assistantRequestText` 组装或 `tools` 适配提成 <80 helper）。
  - `ReviewPage` 85 行，新增 `feedbackDegraded`、`readError` 优先、`degraded`、`viewStatus=loading/error/ready` 与重试；`SettingsPage` 80 行，新增折叠 dirty 守卫、review 行 8 字段禁用/阻止保存与 reset 拦截、viewStatus、面板/开关协调。两者都写“≤100 同槽”，但只有“优先抽 SettingsLayout ≤90”一句，没有保证 `ReviewPage` 不越 100 的拆分边界。
  - 本次环境缺 TypeScript，`verify-budget` 对 `fn.scanner` 返回 `CANNOT-DECIDE`，所以这些函数行数我无法独立复测，只能以设计自述为准——这更要求设计给出可执行的拆分，而不是把 29/30 当作已知安全。
- 注：`rows` 目标 ≤1470 本身在当前 `1492/1500` 下也依赖 H2 的可实现性；H2 不解决，1410–1446 不成立。

**最小修正**：把 `SettingsLayout`（或等价的 review 字段组/开关组）和 `ReviewBody` 的拆分定为必做而非“优先”；给 `createReviewPorts` 指定必须抽出的 helper 与行数目标（如 ≤92）；在 G0-10 前先跑一次 AST（补 TS 依赖或给出可复现命令），把 fn.ge80/单函数结果写回设计而非留给实现阶段。

## 低（建议，不阻塞）

- L1. `domain/review/safe-view.ts` 与 `platform/view-safe.ts` 同名不同层，容易在后续维护中误用；建议命名为 `review-view-guard.ts` / `platform/view-safety.ts`，并在模块头一句话写清“domain 包 ReviewService.view 的降级 / platform 包反馈与 curator report 的降级”边界。
- L2. `readWhitelist` 的 off/on-invalid 规则本身清楚；修 H1 时顺手把 `rawMode/modeOn/readError` 的优先顺序写成表驱动纯函数测试，避免以后在 UI/auto 两处再各写一份 `rawMode===true` 分支。
- L3. G0-9 三探针之外补“review row apply 抛错/未 provide”的第四探针；loader `entries()` 含 disabled 行已证实，但“apply 失败未 provide”与“row 存在且 provide”是不同状态，不能只靠 disabled 位覆盖。
- L4. `attachReviewInboxEvents` 的归属在 §3.2/§4 中要显式写（留 platform feed 或 rows），否则 reviewers 无法核 rows/review 的 120–140 行目标。

## 实锤（本次源码核对）

- 两份文档 SHA-256 与任务给出一致；HEAD 为 `7befffaa3`；`verify-budget` 实测 platform 3891/4000、rows 1492/1500、domain 18928/30000、shared 2659/2712、maxFile 598/600（vault）；`fn.scanner` 因缺 TypeScript 为 `CANNOT-DECIDE`。
- `rows/review.ts` 共 234 行（非空 227）；listener 171–229、deliver 131–170；依赖平台 `normalizeSessionFeedEvent`/`createSessionAuditedProbe`/`attachToolEvents`（23、85-94、230-232）；`attachReviewInboxEvents` 233。
- `domain/` 无任何 `platform/` import（grep 实查）。
- `rows/row-kit.ts:28-37` `RuntimeHost` 无 rows/active 字段；`liveConfigPort` 114–121 只有 get/snapshot；`rows/runtime.ts:50,73,85-143` 无 active 探针。
- rc5 `config-editor/src/index.ts:67-68` 的 `entries()` 直接取 `loader.entries()`；`vendor/loader/src/config/tree.ts:100-106` 遍历全部条目；`vendor/loader/src/config/entry.ts:92-101` 的 `disabled` 是独立 getter。因此条目存在 ≠ 行活跃，H1 的“保留配置仍读 true”路径成立。
- `domain/curator/service.ts` 468 非空行；`rows/curator.ts` 33–44 无写服务、无 reader/gate；commands condense 402–428 直接 `createCuratorModelPort` 并调用 `deps.write.execute`。
- `routes.ts:336-347` 为 `feedbackViewOf` 12 行；`:376` review.view 当前直接 `{feedback, view}`；`:377-394` curator.view 不读 report/reportRunId；platform 现 590 非空/605 总行。

## 仍需验证（非“已修”）

- 所有 G0-1..15 真机/故障注入（设计自己也列了未验证）；尤其是 active 探针、prepare/prepend 顺序、ALS/UNKNOWN、feedback/curator.view/report 降级、真实模型与发布门。
- `fn.ge80` 29/30 与各函数准确行数：本次无法独立 AST 复核，需在有 TypeScript 的环境复跑 `verify-budget`。
- platform 预算的真实落码值（尤其 `model-policy`、`view-safe`、`curator-model`、`routes`），H1/H2 修正后的 rows 真实值。
- `isReviewActive` 的最终平台实现方式在 rc5 上是否可用（`ctx.get('evolutionReview')` 时机、loader disabled/fiber 状态）；在未验证前不能宣称 I5 已闭环。

## 仍成立（v14 值得保留）

- I1/I5 的方向正确：mode 读取失败 fail-closed、off 无副作用、空/坏名单拒绝开启；`readError` 优先于 `degraded`，`reportRunId` 三态与 `feedbackDegraded` 不伪造空态，都是好设计。
- 把轮次路由状态、auto 交付从 rows 的巨型 listener 中抽出的**方向**正确；问题只在端口/归属和预算账，不在拆分动机。
- 不新增 row/card/route/error code，不改平台文件，写门只读 review 配置，`ModelRoute` 放 shared，这些边界与现有结构一致。
- `reviewEnabled=false` 与白名单模式分离、off 不门控 curator/condense、merge 不管、只读/搜索放行并记 usage：边界清晰，保留。
- `viewStatus` 只信 fresh 成功、缓存旧 payload 不当实时、`refreshing` 禁控件：方向正确，避免“读失败时显示假开关”。

## 替代方案 / 推荐

1. **H1 推荐**：不要发明 `host.rows`。在 rows/runtime 组装一个 `WhitelistReader`（`get` 走 liveConfigPort，`isReviewActive` 走 `ctx.get('evolutionReview')` 的惰性探针，或 loader entry active 判定），把它作为唯一快照入口传给 review auto/aux、runtime 写门、curator gate、merge；`readWhitelist` 只接受这个 reader，`isReviewActive` 改必填。若必须等 rc5 真机确认探针，就在 G0-9 前完成 seam 验证再冻结 v15，而不是把“补 seam”留给实现。
2. **H2 推荐**：传输层留 platform，状态机进 domain。`platform/review-turn-feed.ts` 负责 attach/normalize/audited/inbox；`domain/review/turn-pipeline.ts` 只接收 `{sessionId, event, audited}` 并做路由/累积/交付决策；rows/review 只装配两者。这样既真减 rows，又不新增反向依赖；若选择把 listener 留 rows，则明确放弃“domain turn-pipeline”并从其他 helper 找行数，不要两头都想要。
3. **M2 推荐**：独立的 `CondenseService` + 共享 gate 工厂，而不是 `CuratorService.condense`；`write` 端口来源写成明确的一句（rows 注入还是 commands 适配），避免“薄壳不建端口”这种字面矛盾。
4. **M1/M3 推荐**：先把 `view-safe.ts`、`model-policy.ts`、`createReviewPorts` 抽出部分的空壳/函数签名落成最小 diff 并跑 AST，再冻结预算；固定必拆项，不留“超了再迁”的开放口子。

## 必须修清单（回到 v15 前）

1. **H1**：定义并落地 `isReviewActive` 的真实探针；`WhitelistReader.isReviewActive` 改必填；所有调用点传 reader 而非裸 `ConfigPort`；G0-9 增加“apply 失败未 provide”探针。
2. **H2**：定义 turn-feed 平台端口 / domain reducer 的边界；`turn-pipeline` 不得 import platform；deps 补齐 normalizer、sessionAudited、agent sweep、inbox 归属；按实际拆法重算 rows/review 与 rows 总行数。
3. **M1**：按实际导出签名重算 platform 各文件；解决 §3.3 35–50 与预算 +55–70 的矛盾；给出可执行的 ≤4000 兜底，不再以“高值余 8”作为结论。
4. **M2**：把 condense 从 CuratorService 移出或明确其边界与 `write` 端口来源，消除“不建端口”与传 `write` 的矛盾。
5. **M3**：固定 `SettingsLayout`/`ReviewBody`/`createReviewPorts` 必拆项与目标行数，并在 v15 前拿到一次真实 AST 结果（或写明无法复核）；补 G0-10 的 `fn.ge80` 余量验证。
