# R31 · 第十一轮独立评审 · 协议/可落地性透镜

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v12.md`（sha256 `de321645…b3d9b`，已复算一致；245 行/64193 B）+ `COPY-DECK.md`（sha256 `445b8b93…55b8`，已复算一致；208 行/35925 B）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`（工作区仅审计文档改动）；平台 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（均自行 `git rev-parse` 核对）。
- 方式：只读核对设计、COPY、仓库与 rc5 源码；运行 `node packages/scripts/verify-budget.mjs --json`；未实现、未跑宿主/浏览器/安装；未引用任何未自核的他人结论（round-10 报告只用于对照修订项，不作为事实依据）。
- 立场：不预设 v12 已修好；以下每条给出 `path:line` 与级别。

## Verdict

**`changes-required`**（2 个中严重度阻塞：①「白名单开启中保存空草稿」的阻止规则只存在于 COPY，设计正文缺失且与「保留我的选择 → 保存启用」字面冲突；② rows/platform 预算目标与算术自相矛盾，足以让硬门判定失真。另有若干低项/需验证项）。

说明：v11→v12 的核心修订（route-unreadable 归因、currentReviewModel 三态、allow 重读点、review 字段 reset 拦截、0b/viewStatus 文案、每次 mutate 刷新）在源码上成立，未见第二处协议/架构级高阻塞；但上述两处均落在「唯一规范」内部/与 COPY 的行为真值上，按严格口径不能以 `pass-with-nits` 放行。

## 高严重度

无。

## 中严重度（必须修）

### M1. 「白名单开启中保存空草稿」的阻止规则只在 COPY，设计正文缺失，且与「保留我的选择 → 保存启用」冲突

- **规范 A（行为缺失）**：`MODEL-WHITELIST-DESIGN.v12.md:135-154` 定义了开关、保存、冲突/回读/刷新、恢复默认，但**没有**「`modeOn===true` 时保存后名单为空要阻止」这一条。`:153` 只说「无改动无坏条目保存禁用」「`保留我的选择`（…保 draft、用最新 revision，保存启用）」；`:135` 只规定空列表阻止**开启**。按设计正文，用户可在模式开启时取消全部勾选并保存，写入 `review.modelWhitelist=[]`，得到 `state='on-empty'`、`modeOn=true` 的合法组合（`:29,80` 本就承认该状态），并无任何阻止/提示。
- **规范 B（行为存在且是用户可见文案）**：`COPY-DECK.md:109` 明列「白名单开启中保存空草稿 → **阻止**；alert `至少保留一个模型；或先关闭白名单模式。`；保草稿/面板」。`:90` 的「保留我的选择…保存启用」未加「最新 `modeOn===true` 且 draft 为空则不可保存」的例外。
- **为什么是协议问题而非纯文案**：这不是措辞差异，而是**保存校验/状态迁移规则**只写在一侧；两侧会导出不同的合法状态（设计允许 `on-empty` 由保存产生，COPY 要求只能先关模式再清空），并直接决定：① 写调用是否发出；② `保留我的选择` 后保存按钮的 enabled；③ 冲突/回读刷新后的复检；④ 错误提示与 G0 断言。`G0-7/G0-12` 与 `:222` 均未列该场景断言，无法靠既有测试口径自动收敛。
- **源码事实**：`client/workbench/settings/SettingsField.tsx:34-41` 的 `disabled/saveDisabled` 只由 `writable/busy/invalid/differs` 决定，不感知 `modeOn`；保存是否发出完全由 controller/actions 决定，因此「设计未写」就会默认放行写入。`client/platform/config-forms.ts` 的 `mutate` 原样提交 `set` 空数组。
- **最小修正（改文档，不改架构/范围）**：
  1. 在 §3.5/§3.6 明写：`modeOn===true` 且**规范化后的 draft 为空**（含 `invalidCount>0` 但合法子集被清空）时，`保存`/冲突后的保存均不调用 `mutate`，alert `至少保留一个模型；或先关闭白名单模式。`，保草稿/面板；`modeOn===false` 仍允许保存（或清空）空列表；`modeOn===true` 想清空必须先关模式（或走恢复默认）。
  2. `保留我的选择` 改为「保存启用，但若最新 `modeOn===true` 且 draft 为空则按上句阻止并保持禁用」；`采用最新值` 若最新 `on-empty` 且 `modeOn===true` 也按 §3.5 复检提示（不得静默保存空名单）。
  3. `G0-7/G0-12` 增断言：`modeOn=true × 清空全部 × 保存` 不发写、无 `[]` 落盘、保草稿/面板；冲突块/回读不一致块中的「保留我的选择」同断言；`modeOn=false × 清空 × 保存` 正常落 `[]`。
- **替代/更优解**：把保存校验统一成一个纯函数（如 `validateWhitelistDraft(view, draft)` → `{ok:true}|{ok:false,kind:'empty-on',messageKey}`），保存按钮、保存动作、冲突动作、回读复检四处只调它；这是根治重复分支的最小做法，也与 §3.1 的 `evaluateEnable` 同型。

### M2. rows/platform 预算目标与算术自相矛盾（硬门会被错误解读）

- **实锤文字冲突**：
  - `MODEL-WHITELIST-DESIGN.v12.md:89`：「目标 **rows ≤1460**、`review.ts` ≤590（maxFile 硬检查）」。
  - 同文件 `:55`：「rows 1492/1500 … 迁出 deliver 40+helpers ~30→~1422；新接线 ~43–65→**1465–1487**，目标 rows **≤1490**」；`:216`：「rows 目标 **≤1490**，硬上限 1500」；`:222` G0-10：「rows≤1490」；`:55`/`:216` 明确「`rows/review.ts` 仅 227 非空行，不是 maxFile」。
  - 即 §3.2 的 rows ≤1460 与本设计自己的估算下限 1465 直接冲突；`review.ts ≤590（maxFile 硬检查）` 也把 227 行的 `rows/review.ts` 误当成 maxFile（真正 590 的是 `platform/routes.ts`，且 maxFile 是 `vault/vault.ts:598/600`）。
  - `:229` 仍写「预算 AST、`review.ts` maxFile…均需实测」，与 `:55/:216` 的「不是 maxFile」残留矛盾。
- **算术实锤**：`:216`「若只迁 54 → 加接线 43–65 可到 **1472–1499**」不成立：1492−54=1438；+43=**1481**，+65=**1503**（不是 1472–1499；1438+34=1472、+61=1499 才对应，但与 43–65 不符）。「1492 −迁出 helpers 22/deliver 40/接口 14 ≈76 才到 **~1422–1438**」也不成立：1492−76=**1416**（1422=1492−70，1438=1492−54）。这些数字正是决定「是否触发 runDeep 14 行兜底 / 是否停下 DCR」的输入。
- **platform 台账同样不闭合（需验证，但写法有误）**：`:216` 组件和 `model-policy ~35–50 + view-safe ~30–45 + curator-model +15–25 + merge-aux +5–8 + routes +4–6` = **+89–134**，即使按 `:215` 把 `commands.ts` 的 condense 薄壳化（现 `platform/commands.ts:402-428` 27 行 → 约 8 行，约 −19）扣掉，仍为 **+70–115 → 3961–4006**，与同句「≈+60–100 → 3951–3991」不符，最坏可越过 4000 硬门。实际 `routes.ts` 会因迁出 `feedbackViewOf`（12 行）与 `curator.view` 代码块而**净减**，所以真实值可能仍成立，但台账必须按文件列净增减，不能用互相不勾稽的区间。
- **源码实测（本机 `verify-budget`，可复现）**：`src.rows 1492/1500`、`src.platform 3891/4000`、`src.shared 2659/2712`、`src.client 8192/10000`、`src.domain 18928/30000`、`src.maxFile 598`（`vault/vault.ts`）、`platform/routes.ts` 非空 590、`domain/review/service.ts` 573、`rows/review.ts` 非空 227、`platform/commands.ts` 564、`platform/curator-model.ts` 50、`platform/merge-aux.ts` 48、`platform/review-aux.ts` 137 非空（`createReviewPorts` 行 45–142=98 行）。与 `:55/:216` 的基线数字一致。
- **最小修正**：
  1. `:89` 改为「目标 rows ≤1490（硬 1500）、`platform/routes.ts` ≤600（maxFile 硬检查）、`rows/review.ts` 227 非空不是 maxFile」。
  2. `:216` 重算三组式子并写明：迁出 76 → 1416 起算；只迁 54 → 1438 起算，+43–65 = 1481–1503；硬上限 1500，因此只迁 54 时**必须**先迁 `runDeep`（14 行）或更多 helper 才允许接线，不得把 1503 当可接受；`:229` 的 `review.ts maxFile` 改为 `platform/routes.ts`/maxFile 实测。
  3. platform 台账按文件列净增减（含 `commands.ts` 负项、`routes.ts` 净减或净增、`view-safe.ts` 中迁入代码的归属），给出可核对的上下界；明确超过 4000 的兜底删减项与优先级（先砍哪个 wrapper/合并哪段），并让 G0-10 输出 `src.rows/src.platform/src.maxFile` 实际值。
- **替代/更优解**：实现第一步先单 commit 做纯迁出（deliver/helpers/runDeep + feedbackViewOf/curator.view 迁出 + condense 薄壳）并跑 AST 记录基线，再接线；这样 rows/platform 的真实余量是实测值而非估算，也避免「一边加一边拆」的返工。

## 低严重度 / 可选优化（不单独阻塞）

- **L1. `Review.tsx` 的 readError 短路未写进算法句**：`:72` 只写「先判 `data.view.degraded===true` → 短路 0b+重试；否则 `normalizeReview(data)`」，但 `readError===true` 且 `view` 非降级（仅白名单两键读错）时，`view` 是正常载荷；`:74/:168` 与 `COPY:126` 才要求 ReviewPage 对 readError 也短路只显示 0 + 重试。建议 `:72` 明写先判 `whitelist?.readError===true || data.view.degraded===true` 再短路（0/0b），否则才 `normalizeReview(data)`；并把「readError + 非降级 view」纳入 G0-12 DOM 用例，避免实现者只按 `:72` 写成先 normalize 再渲染统计。
- **L2. COPY op×reason 计数残留**：`COPY-DECK.md:177` 仍写「**8 条** op×reason 完整句」，实际下列 10 条；`:150/:188/:190` 与 DESIGN `:118/:222` 已是 10 条/10 组。改 8→10。
- **L3. `report()` 返回 `null` 的语义未写**：`domain/curator/service.ts:268-282` 的 `report()` 在无报告或 JSON 解析失败时返回 `null`（不抛）；`:130`/`:73` 只规定 try/catch 抛错→`reportDegraded:true`。建议明写「`report()===null` → 无 `llm`、不置 `reportDegraded`（按既有“无上次结果”展示）」或反之以损坏状态置 degraded；否则「上次整理结果读取失败」只覆盖抛错，JSON 损坏会被静默当无结果。
- **L4. auto/aux reason 优先级不对称未进矩阵**：auto `evaluateDelivery`（`:80`）在 empty/config-invalid 之前先判 model-unknown；aux 入口（`:93`）在 `!model→no-pinned` 之前先判 empty/invalid。同一会话「轮中加载 + on-empty + 旧队列无 pinned」下 auto 记 `model-unknown`、aux 记 `empty-list`。R28 L6 已提，v12 矩阵仍未注；建议补一行（不要求改代码）。
- **L5. `PendingAux.model?` 与括号措辞**：`:92`「`PendingAux.model?`…`deliverAuxReview` 入参 `model`/`readWhitelist`（queue 传；不进 PendingAux）」读起来仍像 `model` 不进 PendingAux（实际应只指 `readWhitelist`）。建议改「`readWhitelist` 由 queue deps 传入，不进 `PendingAux`；`model` 存于 `PendingAux` 并在 `deliverAuxReview` 传给 `createPorts`」。
- **L6. `RowContext`「补可选 on/effect」**：`rows/row-kit.ts:20-25` 已有 `effect?`，仅缺 `on?`；改为「补 `on?`，沿用现有 `effect?`」。
- **L7. G0-11 route-unreadable 场景未逐项列明**：`:131` 有「G0-12/G0-11 分别断言（nominate/condense × on/off）」，`:222` 有「10 组 op×reason + `completeLegacy` 选择性 provider 错」。建议把「选择性 `curator.curatorProvider/curatorModel` 抛错 × on（nominate 与 condense）→ skipped/MODEL_WHITELIST/`route-unreadable`/第 9、10 句；× off → `completeLegacy` 既有降级」写成一句显式断言，避免被「10 组」当作仅纯文本快照。
- **L8. 诊断 `action` 字段与 `action=unknown` 的边界**：`:101` 说「skill_manage `<action>` 缺失/非法写 `action=unknown`」；`:171` diagnostic 为 `{tool,action?,model,reason}`，`:175` plain 缺 action→「未指定动作」；COPY `:172` 说缺失/非法时错误模板写 `action=unknown`。建议明确：diagnostic 的 `action` 仅在合法字符串时出现（非法/缺失省略）；错误模板/plain 的 `action` 一律按「合法值 / `unknown`（模板）/ `未指定动作`（plain）」规则，快照测试锁定。
- **L9. COPY `:39` 的 Section 停用态 vs 复核页优先级 3 重复条件**：优先级 3 写「`enabled===false` 且 state ∈ on/on-empty/on-invalid」但 1/2 已先截走 on-invalid/on-empty，实际只对 `state==='on'` 生效；不改变输出，可把 3 的条件收窄为 `state==='on'`（或注明 1/2 优先），避免读者以为 on-empty+disabled 应显示「自动复核已停用」而另写特判。
- **L10. 启动失败行号**：`:222` G0-12「启动期 `rows/runtime.ts:51` 失败单列」；当前 `rows/runtime.ts:51` 是 `commandsEnabled`，新增挂门在 `:73` `provide` 前，实际行号会变。改为「挂门处（`provide('evolution')` 前）」。

## 实锤（本轮自核成立）

1. **基线与预算数字**：`node packages/scripts/verify-budget.mjs --json`（本机 Node 22）输出：`src.rows 1492/1500`、`src.platform 3891/4000`、`src.shared 2659/2712`、`src.domain 18928/30000`、`src.client 8192/10000`、`src.maxFile 598`（`vault/vault.ts`）、`tests.maxSpec 922/1000`、`scripts.lines 7404/8000`；文件非空行：`platform/routes.ts` 590、`platform/commands.ts` 564、`platform/curator-model.ts` 50、`platform/merge-aux.ts` 48、`domain/review/service.ts` 573、`rows/review.ts` 227、`rows/curator.ts` 74、`rows/merge.ts` 38、`rows/runtime.ts` 147、`platform/review-aux.ts` 137；与设计 `:55/:216` 的基线均可复现。`createReviewPorts` 函数体为 45–142 行=98 行，加 `selection ??` 仅需改 1 行/签名同行，保持 ≤100 可行。`rows/review.ts:102-115` 的 `runDeep` 确为 14 行，迁移兜底存在。
2. **wire/客户端类型可行**：现有 `shared/contract.ts:103-104` 为 `ReviewViewPayload`（正常字段）+ `ReviewViewData {feedback, view}`；改为内层判别式 + 外层 `feedbackDegraded?` 与现有 `q.review` 类型（`client/core/api.ts:130`）兼容。`normalizeReview`（`client/models/review.ts:22-29`）仅访问 `view.*`，可收窄为 `ReviewViewData & {view: ReviewViewOk}` 并在 `Review.tsx` 先判 `degraded===true` 后调用；`Review.tsx:28-31` 当前直接对 `snapshot.data` 调 `normalizeReview`，改造点真实存在。`feedbackViewOf` 在 `routes.ts:336-347` 抛错会整条 query 失败，迁到 `view-safe.ts` 包成 `feedbackDegraded` 可行；`review.view` 当前在 `routes.ts:376` 先取 feedback 再取 view，拆开包装即可。
3. **`review.settings()` 与 `view` 读错面**：`domain/review/service.ts:51-86` 的 `resolveReviewSettings` 逐键 `config.get`，`view()`（`:587-590`）先 `settings()` 后 `analyze()`；`liveConfigPort.get`（`rows/row-kit.ts:114-122`）正常不抛、异常来自 `entries()`/属性访问，故 `readError` 主要靠故障注入（`G0-12`）在 rows harness 达成——与设计「全键 config 抛错→readError」的注入口径一致，但生产可达性有限，需 G0-12 实证。`review.settings()` 只读 `review.*`（`REVIEW_CONFIG` 在 `service.ts:34-49` 全为 `review.*`），不读 `curator.*`、不读 `review.modelWhitelist*`，故「auto 只读 review.*、curator 路由错不影响 auto」在源码上成立。
4. **curator 归因/真值表/文案**：`readCuratorSettings` 只读 `curator.*` 设置，不读 `curatorProvider/curatorModel`；`platform/curator-model.ts:19-22` 是唯一读这两键的地方。`#nominate` 的 `model.complete` 在 `try/catch`（`domain/curator/service.ts:299-321`），`run()` 先 `#settings()`（`:365-370`）；`report()` 返回 null 于 JSON 解析失败（`:276-282`）。v12 `:114-115` 真值表、`:127-128` 10 条、`:131` 全键/选择性段落、`:185-188` 矩阵、`:174` plain、`:176` 诊断 plain、COPY `:145-152/:177-190` 均以 `route-unreadable` 指治理路由、`read-error` 指白名单配置本身，v11 的两处旧归因已清除；仅 COPY `:177` 的「8 条」残留（L2）。
5. **写门/ALS 关键面**：rc5 `core/tools/src/events.ts` 公开 waterfall、`contracts.ts:249-262` 的 `ToolExecutionInput` 有 `name/arguments/agent?`、`pipeline.ts:312-340` 先 waterfall 后 approval/guards、deny→`Error: <reason>`+`error.info`、`ToolErrorInfo` 形状相容；`Agent.session`（`agent-loop/src/agent.ts:139`）、`session.requestHeader()`（`session.ts:189`）、`sessionProjections.getProjections`（`session-projection/src/index.ts:561`）及 `modelSelection` 投影均存在。`ReviewService.run` 内 `ports.tools.execute` 仍走平台 `ctx.tools.execute`→pipeline（`core/tools/src/index.ts:556-575`），ALS 在 async 链上传播需 G0-4 真测。`SKILL_ACTIONS`（`domain/skills/skill-write-service.ts:51`）恰为 14 个：`review/list/inspect` 只读，其余 11 写（含 `feedback/pin/unpin/extract`），与设计只读白名单一致。`currentReviewModel()` 无 ALS 返回 `undefined`、UNKNOWN 只由 aux 无 pinned 设置，逻辑自洽，可区分普通前台写与旧 aux 越权。
6. **off-by-switch / 竞态 / ack 语义**：`turnEnd`（`service.ts:334-341`）在 `!reviewEnabled` 时先 `mergeDue` 再返回 `{plan:null}`，不产出 plan；非 completed 不会走 completion 分支（`:342-343,379`）；`ackDelivery(false)`（`:310-324`）只回滚 completion one-shot，cadence 债务保留，与设计「skip 不调 turnEnd、ack(false) 保留 cadence/回滚 completion」相容。allow 后重读 `readWhitelist` 的 TOCTOU 路径、inject 不注入并 ack(false)+记 requires-aux，以及「已 off 则按旧逻辑不拦」在源码上可实现（`turnEnd` 可返回 inject plan；`deliver` 现有 `plan.mode==='inject'` 注入/ack 在 `rows/review.ts:149-169`）。
7. **UI 动作/回读能力**：`client/platform/context.ts:29-44` 的 `ConfigFormSnapshotLike` 含 `value/base/revision`，`mutate(ops, expectedRevision?)` 返回 boolean；rc5 `client/ui-settings/src/client/config-form.ts:129-155` 失败时 `recover()` 重新 `mirror.load()` 后才返回 false，成功时 `mirror.acceptView(response.value)`，故冲突/成功后 `form.getSnapshot()` 可取最新名单与 revision；`settings-ops.ts:22,34` 现有 mutate 调用可加 `draftRevision` 与拦截。`q.review`（`client/core/queries.ts:29`）有 `refresh()`，`QuerySnapshot` 含 `refreshFailure`（`core/query.ts:10-17,104-108`），`viewStatus` loading/error/ready 可由快照状态实现。`SettingsField/SettingsCard/SettingsPage` 结构（`SettingsField.tsx:34-41`、`SettingsCard.tsx:47-63`、`SettingsPage.tsx:48-52,63-83`）支持 controller 上提、dirty 折叠拦截与 review 行字段禁用/重置拦截，但需要新增 prop/hook（设计文件清单已含 `SettingsField.tsx`/`settings-ops.ts`/`SettingsCard`/`SettingsPage`）。
8. **curator 五路径与 merge 不变**：`commands.ts:486-497` 的 review/condense、`routes.ts:499` 的 `curator.run`、`rows/curator.ts:66-75` 自动 timer、`commands.ts:304-306` 手动 run 均汇入 `CuratorService.run`；`merge-aux.ts:19-31` 调 `createCuratorModelPort` 后 `complete`，需改显式 route 并在既有 try 内；`curator.view`（`routes.ts:377-394`）从 `svc.report()` 取安全子集可行。`report.llm` 由 `run.ts:243-244` 写入报告、`report()` 读回；跳过的 `llm.message` 经 `curator.view.llm`/`normalizeCurator`/`Curator.tsx:127` 的「上次结果」展示，现有 `lastResult = plainCuratorSummary(t, data.lastSummary)` 需改为优先 `data.llm.message`，与设计一致。
9. **G0 覆盖**：`:222` 列 G0-1..G0-15；G0-11 已改 10 组；G0-12 含四组注入（全键 config 抛、选择性 settings 错、仅 whitelist 键错、analyze 抛）及 feedbackViewOf/report/view 组装失败；G0-13 TOCTOU/notice/debt/重启；G0-14 前台/子代理/job child；G0-15 动态 key。缺 M1 的空草稿保存断言与（建议）L1 的 readError 非降级 DOM 断言。

## 需验证（本轮未能独立证实/证伪，不构成单独阻塞）

- **函数级预算**：本机 `verify-budget` 报 `scanner: "unavailable"`（`node_modules/typescript` 为悬空 junction，目标不存在；未找到可用 TS），故 `fn.ge80 29/30`、`fn.max 100`、`ReviewPage 85`、`SettingsPage 80`、`buildRunChecks 90`、`deliverCompletedTurn` 现状、`createReviewPorts 98`（98 由源码行数反推，AST 未跑）均需实现机复测。设计已预置拆分（`ReviewPageBody/ReviewStatusLine`、`SettingsLayout`、snapshot/effect 两 helper），但 `SettingsPage` 上提 controller 后是否 ≤100、新增 Section 是否全部 <80 仍属实测项。
- **`fn.ge80 仅余 1 槽`**：现有 `ReviewPage`(85)/`SettingsPage`(80)/`createReviewPorts`(98) 占 3 个 ≥80 槽；若三者均 ≤100 且不新增其他 ≥80 函数，总槽维持 29。需 AST 实测确认没有遗漏的 ≥80 现有函数。
- **platform 真实净增**：见 M2；需按 `view-safe.ts` 实际承载行数、`routes.ts` 净减、`commands.ts` condense 净减实测；`platform` 当前余 109，任何把 `view-safe` 写到 60+ 的拆分都可能越过 4000。
- **ALS 在 aux/PTC 工具链上的传播**：`ReviewService.run` 的 `runWithReviewModel` 能否穿过 `review-aux.ts:115-119` 的 `platformTools.execute`→`executeToolBatch` 调度到达 `tools/pre-execute`；若丢失，aux 写入会回退到 `lastUsed`（可能把强模型 aux 误拒/把弱模型放行），必须 G0-4 真机/集成验证，不以源码推断代替。
- **`prepend` 多 listener/LIFO/后注册 ask/root 覆盖**：仅核到 rc5 `EventOptions.prepend` 与 pipeline 顺序；`G0-3` 需真测。`attach-failed` 诊断在 runtime apply 失败后不可读，仅能靠 Loader 错误/日志观察，G0-3 按设计接受此边界。
- **`sessionProjections`/`requestHeader` 在 `tools/pre-execute` 内同步可用性**（root/PTC/子代理/重启）：API 存在，未跑 rc5。
- **`readWhitelist` 的生产 readError 可达性**：`liveConfigPort.get` 正常不抛，`readError` 依赖故障注入（G0-12）或 `entries()` 异常；G0-12 必须真断言「注入只对某键抛」的 harness 能同时让 `review.settings()` 成功、`readWhitelist` 抛错，否则 `review-settings-error` 与 `read-error` 的分离只是纸面。
- **G0-1..15 全部真机/集成未跑**；真实模型发布硬门、桌面、8 语母语、390/800、暗色/读屏未验；`--deep`/learn/nominate/merge/job child 工具面未验。
- **COPY 新增 key 110–140 实际计数**、8 语翻译/母语审校未验；`client` 行数与 `~850–1200` 估算未实测（当前余 1808，风险低但需实跑）。

## 替代 / 更优解

- **M1 根治**：单一 `validateModelWhitelistDraft(view, draft)` 纯函数（空名单/modeOn/readError/degraded/inject/坏条目），保存、冲突「保留我的选择」、回读不一致、开关开启五处共用；测试直接表驱动 `modeOn(t/f/null) × count(0/1/坏) × draft(空/同/异)`，比在 6 处手写条件更符合「不屎山化」。
- **M2 根治**：先落「纯迁出 + 薄壳化」commit（deliver/helpers/runDeep、`feedbackViewOf`/`curator.view`→view-safe、condense→domain），AST 记录真实 rows/platform/routes，再接线；预算台账按「文件×净增减」一行一数，并在 G0-10 输出实际值，杜绝估算漂移。
- **L1 根治**：`normalizeReview` 的入参类型直接要求 `view: ReviewViewOk`；把 `degraded/readError` 的短路判断集中成一个 `reviewViewState(data)`（`read-error | degraded | ok`）供 ReviewPage/Section 共用，Review.tsx 先调它再决定是否 normalize，类型系统会强制先收窄。

## 仍成立（v12 本轮核对正确的部分）

- v11 的 M1（route-unreadable 旧归因）已清除：真值表 `:115`、10 条 `:118-128`、`:131`、矩阵 `:188`、plain `:174-176`、COPY `:150,176-190` 一致；`read-error` 只指白名单键、`route-unreadable` 只指治理路由、`review-settings-error` 只指 settings 读错、`config-invalid` 只指白名单坏值，四者互斥。
- `whitelistFailureReason(snapshot, settingsError?)` 的优先级（readError→read-error；settingsError→review-settings-error；否则 config-invalid）与 auto/aux 入口顺序一致（auto `:85` 先 readError 再 try settings；aux `:93` 同）；两处 settings 抛错均归 `review-settings-error`，不再误报 config-invalid/read-error。
- 无 ALS 的 `currentReviewModel` 返回 `undefined`、UNKNOWN 仅 aux 无 pinned 的契约已写死（`:102`），并列入 G0-4；普通前台写不会被误判 model-unknown，旧 aux 运行中开模式由 UNKNOWN 拒写有明确落点。
- allow 后重读 `readWhitelist` 的 TOCTOU 已写清重读点与「已 off 不拦」语义（`:88`），不再不可达；G0-13 覆盖。
- `readError/degraded/modeOn=null` 的 Section 隐藏/ReviewPage 短路、既有 8 字段「禁用/阻止保存与每字段 reset」双拦截（`:136`、COPY `:49`）、每次 mutate 后刷新再决策（`:146`）已补齐；`SettingsField` reset 走 `settings-ops.resetFieldAction`（`settings-ops.ts:27-38`）的事实核对无误。
- `modeOn` 三态（`raw=true`+坏名单→true；`raw="yes"`+合法名单→null；readError→null）与 `evaluateEnable` 顺序（readError→invalid→empty→ok，不看 state）自洽，能覆盖 off+坏名单、off+空、on-empty、on-invalid 四种开启场景。
- `off-by-switch` 独立分支、非前台静默先于 readError/settings、skip 不调 turnEnd 不结算 notice/debt/completion、aux skip ack(false)/不调 LLM/不通知，与 `turnEnd`/`ackDelivery`/`aux-delivery` 源码语义一致。
- `feedbackDegraded`/`reportDegraded` 局部降级不扩大为整页 degraded，`ReviewViewPayload` 判别式 + `normalizeReview` 只接正常 view + `Review.tsx` 先判 degraded，方向正确（L1 仅补 readError 分支）。
- 写门 prepend/attach 失败抛 Error、`RowContext.on?`、`exec.name/arguments` 映射、`SKILL_ACTIONS` 14 穷举、`{tool,action?,model,reason}` 五种 reason、`action=unknown`、只读/搜索放行且仍记 usage/read-evidence，均与现有工具面/源码相容；`attachModelPolicyGate` 放在 `ctx.provide('evolution')` 前（`rows/runtime.ts:73`）可阻止无门运行。
- 恢复默认安全顺序（true/null 先 `set mode=false` 再 `unset list`；false 只 unset；部分失败文案与重试路径）、冲突「最新已保存 names+diff+counts」、采用最新值/保留我的选择/取消、写成功回读失败三结果、`draftRevision` 透传，与 `ConfigForm.mutate` 的 revision/recover/acceptView 行为及 snapshot 的 `value/base/revision` 相容。
- curator `available()` 只探 llm、`complete(input,route)` 必填、`completeLegacy` 仅 off、`merge-aux` 显式 route 且失败不暂存、condense 迁入 domain 薄壳化，与 `curator-model.ts`/`merge-aux.ts`/`commands.ts:402-428` 现状吻合；`report.llm` 加 `skipped` 及 `llm.message` 唯一显示载体的口径与 `report()`/`run.ts`/`Curator.tsx` 可对接。
- 预算基线数字与设计一致（除 M2 的增减算术/目标句）；shared +20–32（余 53）、client ~110–140 key（余 1808）、domain 余 11072、tests.maxSpec 922/1000、scripts 7404/8000 的容量均成立；`rows/review.ts` 227 非空、`routes.ts` 590、`service.ts` 573 的数字均可复现。

## 未验证（本轮未做，应按 G0/发布门处理）

- 全部 G0-1..G0-15 真机/集成（含 G0-3 prepend 顺序、G0-4 ALS/旧 aux、G0-7 rc5 设置页/q.review、G0-11 真实 timer/五路径、G0-12 四组注入、G0-13 TOCTOU、G0-14 前台矩阵）。
- 函数级 AST 预算（本机无可用 TypeScript）、platform 实际净增、COPY 新增 key 实际计数与 8 语逐字对齐。
- 真实模型发布硬门、桌面、8 语母语、390/800、暗色、读屏；`--deep`/learn/nominate/merge/job child 工具面；文件/shell/run_code/外部同步旁路边界。

## 必须修清单（进入实现前）

1. **M1**：把「`modeOn===true` 且规范化后 draft 为空 → 阻止保存/不写 `[]`，alert `至少保留一个模型；或先关闭白名单模式。`，保草稿/面板」写入 §3.5/§3.6；修正「保留我的选择 → 保存启用」在该组合下的例外；G0-7/G0-12 增断言（含冲突/回读块与 `invalidCount>0` 时合法子集清空）。
2. **M2**：修正 `:89` 的「rows ≤1460 / `review.ts` ≤590（maxFile）」为「rows ≤1490（硬 1500）/ `platform/routes.ts` ≤600（maxFile）」；重算 `:216` 的 76/54/43–65 三组式子并明确只迁 54 时必须先迁 `runDeep` 14 行或更多；按文件列 platform 净增减（含 commands.ts 负项与 routes.ts 净变化）并给出可勾稽上下界；修 `:229` 的 `review.ts maxFile` 残留；G0-10 输出实际 rows/platform/maxFile。
3. **同批建议（低/不阻塞，但改动小）**：L1（Review.tsx 先判 `whitelist.readError || degraded` 再 normalize，并加 DOM 断言）、L2（COPY `:177` 8→10）、L3（`report()===null` 语义）、L4（矩阵补 auto/aux 优先级不对称行）、L5–L10 的措辞/行号/断言明确化。

## 附：本轮判定与上轮关系

- 未使用 round-10 报告作为事实依据；R28 的 M1（route-unreadable）与 L2/L3 已由本人在 v12 源码/文本上复核为已修；R28 的 L1（计数）只在 COPY `:177` 残留（L2）；R28 L4/L5 的预算问题在 v12 改写后仍未闭合且引入新的目标冲突（M2）。
- M1 是本轮新发现（前轮未见），属真实行为规范缺口而非文案口味；M2 是硬门算术/目标冲突，二者均满足「至少一个中严重度阻塞」的 `changes-required` 条件。
