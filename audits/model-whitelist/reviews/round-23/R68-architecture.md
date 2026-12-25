# R68 · 架构 / 长期最优 / 反屎山独立评审（v24）

## 0. 基线与方式

- 待审 v24 `MODEL-WHITELIST-DESIGN.v24.md`：实测 sha256 `9193b38996a738f414586ed321f1cf85cdf943a21d39f319f4766b169454e601`，与委托值一致；`COPY-DECK.md` 实测 sha256 `bb29b4e80b5cff013455acb15c180ee6d2b2a2163c153e48ab5d76a269ffcb9e`，一致。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；平台 rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。仅只读核对源码与本报告落盘，未改产品/设计/其它审计文件，未跑宿主/浏览器/安装。
- 基线实测：`node packages/scripts/verify-budget.mjs`（未传 `--typescript`）得 rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598/600、fn.scanner `CANNOT-DECIDE`（需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）。与 v24 §2 基线一致。
- 结论：**changes-required**（0 高 / 4 中 / 5 低）。方向正确、大部分旧债确已收口，但 M1–M4 是规范级矛盾/预算未闭合，不能以“实现时注意”放行。

## 1. Verdict

**`changes-required`**（存在中阻塞，须修订升版后重拉独立评审）。

没有发现高严重度架构缺陷；v24 的“单一快照权威 / domain 拥有 turn-pipeline / runner 注入 / shared 本地结构 summary / readGovernanceRoute 保留旧回落 / 显式 C2+V1 DCR”这些主干选择成立。但 feed 的 kind 规范写错、COPY 与正文对工作台 `llm.message` 直接打架、`first-run-deferred` 回归未覆盖、平台超 4000 的减面预案未算 shared 账，均须在冻结前修掉。

## 2. 高严重度

无。

## 3. 中严重度（阻塞）

### M1 · `feed` 的 raw kind 规范与 `normalizeSessionFeedEvent` 实际词表不一致（且 `turn-end` 丢了 `acc.turn` 回落）

- 证据：v24:78 写明“raw 映射：`user`→raw=`data`；`assistant-message`→raw=`data.message`；…”；同段与 v24:89 又要求 rows 在 `normalizeSessionFeedEvent` 后把 `{kind,data}` 传给 `feed(sessionId, raw: TurnFeedRaw)`。实际 `platform/tool-events.ts:406-422` 的 `SessionFeedKind` 是 `'turn-start'|'user-message'|'assistant-message'|'tool-call'|'tool-result'|'turn-end'`，没有 `'user'`；现网 `rows/review.ts:185` 按 `kind === 'user-message'` 累加，`:186-192` 构造并 claim notice。
- 后果：若实现按 v24:78 的 `'user'` 分支写 `feed`，`user-message` 全部落空：`userChars` 少算、`messages` 缺 user、notice 永不 claim、pending/notice window 不结算；`TurnState` 深等测试若 fixture 只含 `memory/skill_manage/skill` 事件也可能漏掉（v24:231 只点名技能信号，未点 user）。这是“唯一规范”写了不存在的 kind，不是实现者可自由发挥的细节。
- 最小修正：在 v24:78/89 写死 `TurnFeedRaw {kind: SessionFeedKind 同构 union; data: Record<string,unknown>}`，映射表改 `'user-message'→raw=data`（并显式列 `turn-start`）；`turn-end` 的 turn 改为 `data.turn ?? state.turn`（无态才 `data.turn ?? 0`），保留现网 `rows/review.ts:218` 的回落。G0-13 深等 fixture 必须含普通 user 消息、review notice 两种 user 消息、`turn-end` 无 `data.turn` 一格。

### M2 · COPY-DECK 与正文对工作台是否直出 `llm.message` 直接矛盾

- 证据：v24:137 明确“**工作台不直出中文 `llm.message`**：`Curator.tsx` 用 `llm.op/reason/route` 走与诊断同一张 10 条 `t(key,{route})` 表本地化；‘上次结果’单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`”，且设计 §3.4 要求 `normalizeCurator` 透传 `llm`。但 COPY-DECK.md:197 写“`plainCuratorSummary` 遇 skip message 原样保留，`lastResult` 优先 llm.message”；:198 写“工作台 ResultCard/‘上次结果’显示上述 message（不二选一）”。COPY 开篇自称“唯一中文母稿”“文案以 COPY-DECK v24 为准”。现网 `Curator.tsx:127` 的 `lastResult` 就是 `plainCuratorSummary(t, data.lastSummary)`。
- 后果：按 COPY 实现，`lastResult`/“上次结果”在 7 个非中文 locale 直出中文 `llm.message`（或至少把 CLI 中文句塞进计数行），与 v24:137 的 8 语本地化、10-key 表、ResultCard 不显 message 互斥；G0-11 同时断言两套行为不可能同时绿。
- 最小修正：以 v24:137 为准改写 COPY:197-198：`lastSummary` 保持旧机器串（`summaryOf` 不承担 skip）；skip 文案只存 `llm.message` 供 CLI/report；工作台由 `llm.op/reason/route` + 10 条 `t` key 本地化，`lastResult` 不消费 `llm.message`；`Curator.tsx` 非 skip 不显 message。两边逐字对齐后再进 G0-11。

### M3 · `plainCuratorSummary` 重写后遗漏 `first-run-deferred`（首次运行的正常持久态）

- 证据：v24:137 只规定 `countsOfSummary(summary)` 解析旧 `run:`/`dry-run:` 串、client `plainCuratorSummary` 用 `countsOfSummary`+既有 t；全文（含 COPY）没有 `first-run-deferred`。现网 `domain/curator/service.ts:344` 会把 `lastSummary:'first-run-deferred'` 写入 `curator.state`（首次运行基线），`client/models/curator.ts:78-86` 专门映射为本地化句并保留 `summary` 原样回退。`Curator.tsx:122` 还以它判定 `firstRun`。
- 后果：首次运行/仅记录基线的用户在工作台“上次结果”看到裸 token `first-run-deferred`（8 语皆然），或 `countsOfSummary` 被写成“非 run: 即空”导致文案消失；属于实打实的行为回归，不是文案小瑕疵。
- 最小修正：定义 `countsOfSummary` 对非 `run:`/`dry-run:` 返回 `null`；`plainCuratorSummary` 保留 `first-run-deferred` 分支与 raw 回退（以及 `—`/空值）；G0-11“旧值”明确加 `first-run-deferred` + 旧 `dry-run:` + 未知串三例。

### M4 · 平台 >4000 的减面预案未闭合：把行数搬到 shared，但 shared 子账没有这 5–8 行

- 证据：基线 `verify-budget`：platform 3891/4000（余 109）、shared 2659/2712（余 53）、rows 1492/1500（余 8）。v24:225 自算平台净增 +68–116 → **3959–4007**；>4000 时“先执行已批准减面——`merge-aux` 展示/格式化移 shared（−5–8）+ `view-degrade` 压头/import（−2–4）”。但同段 shared 子账是 `model-whitelist 10–14 + curator-summary 10–14 + contract 10–18 + V1 2–4 = 32–50 ≤53`，**未计**移入的 5–8 行：子账取中上界 47+8=55、50+8=58，均超 53。平台最坏 4007 需要减面（最坏只减 7 行 → 恰 4000），此时 shared 很可能破 53，预案变成“平台压线、shared 爆表”。
- 另：平台目标 ≤3985，但触发条件只写 “>4000”；若实际落在 3986–4000，目标已破却无减面/DCR 动作（仅硬门 4000 恰好过）。rows 上界 1492=当前基线，距目标 1495 仅 3 行、距硬门 8 行，只有“>1495 停下 DCR”兜底，预测本身没有余量。
- 最小修正（二选一）：(a) 把减面前置：现在就明确 `merge-aux` 展示/格式化归 shared，并把其 5–8 行计入 shared 子账（重新压到 ≤53，否则 DCR），同时把平台毛增预测下修 5–8（即 ≤3999，硬门有余量）；(b) 不做跨桶搬迁：删掉新增 `view-degrade.ts`（17–20 行），把 `feedbackViewOf` 的 try/catch 内联回 `routes.ts`（现 590 非空，+8–10 仍 ≤600），平台净降 7–10 行、shared 不受影响；再按 ≤3985 目标设停点。G0-10 同时断言 platform≤3985 目标/≤4000 硬门与 shared≤2712（含子账），超目标即停 DCR，而不是只 >4000 才停。rows 保留 “>1495 停下 DCR/减面” 并在 Slice 1 首提交实跑回写。

## 4. 低严重度（建议修，不单独阻塞）

- **L1 · `lastRaw` 判据/“六例”计数不一致**：v24:224/231 实际列出 7 种（`[]`/`"x"`/空串/`{}`/坏 JSON/有效/无 raw），正文称“六例”。请把生产者判据写成类型化谓词（`raw: string | null`；`raw !== null` 且 `parseJsonObject(raw)` 无 `number` 型 `at` → `lastRun:null + lastRunDegraded:true`；`raw===null` → 无标记），避免 `undefined` 被 `!== null` 误判为 degraded；六/七例统一，G0-12 逐例命名。
- **L2 · `shared/model-whitelist.ts` 范围/行数两处不一致**：v24:62 写 ~8–12 行且只 `ModelRoute`；v24:224 写 ~10–14 行且“唯一定义 `ModelRoute`、`UNKNOWN`、`ReviewModel`”。请统一为一份精确导出清单（`ModelRoute`/`UNKNOWN`/`ReviewModel` 是否同文件、是否含运行时值），否则 shared 子账与 R01 import 断言会各按一版实现。
- **L3 · `available()` 与 `createCuratorModelPort` 空值语义未钉死**：v24:106-109 说 `available()` 只探测 llm、rows 包装只看 `ctx.get('llm')!==undefined`；现网 `platform/curator-model.ts:17-18` 在 `streamOf(llm)` 不可用时返回 `undefined`。若宿主挂了一个非流式 `llm` 对象，`available()` 会 true，随后 `complete`/`completeLegacy` 必须在不读 config 的前提下拒绝，并落在 `#nominate` 既有 try/catch 里降级 `NEEDS_LIVE_SESSION`，不能把 `undefined.complete` 抛出 try 外。请写明“每次调用惰性 `createCuratorModelPort`，无 port 时 reject（或 available 同时探测 stream）”的契约。
- **L4 · `curator report <runId>` 的 llm 归属**：v24:137 只写 `curator report`/`curator run` 两行；现网 `commands.ts:310` 的 `curator report` 可带显式 `args[1]`（`domain/curator/service.ts:268-282` 返回该 run 的 envelope），`curator run`（`:306`）返回顶层 `llm`。请明确两命令无论有无显式 runId，都从被展示 report 自身读 `report.llm?.status==='skipped'` 并输出两行；非 skip 的 `curator report <runId>` JSON 输出不回归。
- **L5 · 平台减面的“已批准”状态需有出处**：v24:225 称 `merge-aux` 展示移 shared 与 `view-degrade` 压头为“已批准减面”，但 §4 账里没有对应的 DCR 记录/新文件归属；若保留该预案，请把 shared 归属、文件路径与 DCR 编号补进账（否则与 M4 一起构成未授权搬迁）。

## 5. 实锤 / 需验证

**实锤（本报告已直接核对源码/实测）**

- sha256 两文件与委托一致；`verify-budget` 基线 rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598/600；无 `--typescript` 时 fn.scanner 为 `CANNOT-DECIDE`。
- `normalizeSessionFeedEvent` 词表只有 `turn-start/user-message/assistant-message/tool-call/tool-result/turn-end`（`tool-events.ts:406-422`）；现网 `rows/review.ts:185` 用 `user-message`，`:218` 有 `acc.turn` 回落；`noticeEvent` 签名 `service.ts:299` 与 `ackDelivery(false)` `:310-324` 确如 v24 所述。
- `summaryOf` 现串（`run.ts:139-141`）与 `lastSummary` 仅非 dry-run 写入（`:251`）；`first-run-deferred` 种子（`service.ts:344`）；`client/models/curator.ts:78-86` 显式处理 `first-run-deferred` 与未知串回退；`Curator.tsx:127` 当前 `lastResult` 来自 `lastSummary`。
- `readGovernanceRoute` 的旧默认回落实为 `deepseek-official`/`deepseek-v4-pro`（`curator-model.ts:19-22`），v24 保留回落、仅 `config.get` 抛错→`route-unreadable` 的方向正确。
- `modelSelection` projection `wire` 为 `{lastUsed,next}`（rc5 `core/agent/src/model-selection.ts:73-90`），`getProjections` 取 `values`（`session/session-projection/src/index.ts:561-579`）；`EpochHeader.config`（`core/session/src/types.ts`）与 `Session.requestHeader()`（`core/session/src/session.ts:189`）支持 `tool-context.ts` 结构归一；不引入 platform import 可行。
- `runDeep` 现依赖 `jobs/manager.ts`、`jobs/session-job.ts`（`rows/review.ts:26-28`）且 `rows/review.ts:102-115` 做编排；R01 import matrix 禁止 domain→jobs（`verify-structure.mjs:78-80`），v24 的 runner 注入 + `domain/review/deep-run.ts` 是正确解法。
- `SERVICE_NAMES` 现只列 10 个主服务（`routes.ts:180`），不含 `evolutionCuratorJobs`；`commands.ts:242` 直接 `services.get('evolutionCuratorJobs')`。v24 只加 `evolutionCondense` 与现网一致。
- 现网 `review.view` 由 `rows/review.ts:116-123` 的 `view: () => review.view()` 提供、`routes.ts:376` 直接转发；`service.view()` 返回内层（`service.ts:587-606`）；`parseJsonObject` 已把 `[]`/非对象/坏 JSON 归 null 但不区分无 raw；v24 把 `lastRunDegraded` 放内层、`normalizeReview` 分解参数、`Review.tsx` 两态渲染，与现网消费点一致。
- `curator.view` 现仅 `{status,suppressed}`（`routes.ts:377-393`），无 `llm`/`reportDegraded`；`report()` 已按 `runId ?? state.reportRunId` 读取（`service.ts:268-282`），v24 用 `base.reportRunId` 判空报告可落地。

**需验证（未在本轮实测）**

- 带 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 的 fn.ge80 29/30、fn.max、applyRowMax、volatilePaths、G0-10 AST 预算与 R01 结构检查（本轮未跑）。
- G0-1..15 全部未真机/未故障注入；v24 的 rows/platform/shared/client 增量预测在实现后是否落在区间内（尤其 rows 1492 上界、platform 4007 上界、shared 53 子账）。
- COPY 8 语 key 实计、390/暗色/读屏/真实模型；真实 host 的 `session/event` 数据形状（`user/message` 的 `data` 是否总带 `id/source`、`turn/end` 的 `data.turn` 是否总存在、`turn-start` 的 `data.turn`）；`tools/pre-execute` 两 prepend 加载顺序与后注册 ask 的真实行为；`tools` 服务可选性、`exec.agent?.session` 在 PTC/子代理/aux 路径真实值；`ctx.effect`/`ctx.on` 在 rc5 host 的真实挂载与 attach-failed 可观察性。

## 6. 替代方案 / 推荐

1. **保留 v24 主干，不另起炉灶**：`TurnPipeline` 单一状态机 + `safeReviewView` + 内层 `lastRunDegraded` + `shared/curator-summary` 本地结构 + runner 注入 + `readGovernanceRoute` 保留回落，均是删旧债而不是叠新层，方向应保留。M1–M3 是规范文字与覆盖缺口，不是架构推翻。
2. **预算选 (b) 更稳**：把 `feedbackViewOf` 的 try/catch 内联回 `routes.ts`（现 590 非空 + ~8–10 ≤ 600），不新增 `view-degrade.ts`；平台立即少 17–20 行新增，直接避开“跨桶搬 5–8 行到已满的 shared”的结构性尴尬；`merge-aux` 留在 platform，shared 子账保持 32–50。若坚持新增 `view-degrade.ts`，则把 `merge-aux` 展示/格式化的 shared 归属与行数纳入 shared 子账并在 Slice 1 前重算到 ≤53（否则 DCR），平台目标停点改 ≤3985。
3. **若只做最小修订**：改 v24:78 的 `user`→`user-message` 并写死 union；改 COPY:197-198 对齐 v24:137；在 v24:137/G0-11 补 `first-run-deferred`；在 v24:225 补 shared 账并设 ≤3985 停点；补 L1–L4 的文字钉死。无需新增模块、无需改 C2 既有常量（V1 仍走显式 DCR 的 362/101/46 账）。

## 7. 仍成立（独立核对后认可）

- 单一快照权威与 I5 五场景（off 可读；on；on-empty；on-invalid；review 行未激活→off）方向正确；`readWhitelist(reader)` 直接包已构造 `ConfigPort`（`row-kit.ts:114-132` 的 `get` 读 live entries、缺行/缺键返回 undefined 不抛，`entries()` 才抛）与现网 `rows/runtime.ts:50` 的 `liveConfigPort` 事实一致；`review` 行未激活时用 `safeGet(ctx)('evolutionReview')` 惰性判活，避免 stale loader 配置（I5⑤）是正确边界。
- `off` 不预读 settings、`audited=false` 先于一切、非 completed 直接原 `turnEnd`、非前台 completed 静默、readError 只 completed 前台 skip、`reviewEnabled=false` 走原 `turnEnd`（非 skip）——这组顺序与现网 `rows/review.ts:175` 早退、`service.ts` turnEnd/notice/debt 语义一致，避免了“off 也改行为”的双轨债。
- 写门放在 root `tools/pre-execute` prepend，平台 `model-policy.ts` 只接 deps、domain `evaluateToolGate` 纯判定、`tool-context.ts` 结构归一，平台不 import domain/rows、不读 config、不维护工具名——符合 `verify-structure.mjs` 的 R01/R02/R03 分层，且避免在 `rows/runtime` 里做策略。
- `curator` 模型步骤统一 gate（自动 tick、手动 run、工作台 curator.run、condense）与 `merge` 不门控的边界，和现网 `rows/curator.ts:66-75`（auto tick 预读需包 try/catch）、`commands.ts:402-428`（condense 直连 model/complete）的现状对得上；把 `CondenseService` 从 `CuratorService` 拆出、commands 只走 `CondenseLike` 结构接口（R01）是净改善。
- `summaryOf` 旧机器串保留 + `countsOfSummary` 兼容 0.78 旧值 + `curatorSummaryText` 本地化，避免 lastSummary 断链；`report.llm.status` 增 `'skipped'`、`run().message` 覆盖固定计数、`only llm skipped` 两行 CLI，均建立在现网 `report()`/`run()` 返回形状上，可落地。
- `lastRunDegraded` 由 `service.view()` 唯一产出、放内层 `ReviewViewOk`、`normalizeReview` 拆参避免 TS 外层窄化、`Review.tsx` 两态（findings=0 替换空态、findings>0 role=status）——修复的是上一轮“外层标记内层看不到”的实锤，位置正确，不引入双轨。
- `runDeep` 的 runner 注入、`readLastUsed`/`readRequestHeader` 归 domain `tool-context`（零 platform import）、`row-kit` 仅 +5–8、attach 放 `rows/runtime.ts:62` 既有 try 内、provide 前——工程上可落地且把 R01/依赖倒置处理对了。
- C2/V1 显式 DCR（C2 99/44/tier 14-39-44-2 不动；V1 2 项；360→362、sha 重算、G06 259→261/6/95、E3 46、PARAM_CATALOG 101、PARAM_CARDS 10、config-schema/settings-save/i18n/docs/freeze/verify-parity 计数与硬编码同次修改）路线诚实；现网 `verify-parity.mjs:152-153,513-540,623-661` 确实硬编码这些常量，必须 DCR，v24 已列。
- 发布硬门（rc5 fresh 真机全矩阵 + 至少一次真实提供方 + 8 语母语/390/暗色/读屏或明示未验 + 不移动 v0.78.0 + 只差 1px 类微调不做）与 I6 外部边界（shell/文件/run_code/脚本/外部同步旁路；review 行未激活→off；旧 aux 运行中不半途终止；诊断不持久）明确且获用户确认口径；不构成架构债。

## 8. 未验证（本轮限制）

- 未运行任何宿主/浏览器/安装/真实模型/真机 UI；未跑 G0-1..15；未跑带 TypeScript 的 AST 预算与 `verify-structure`；未实计 8 语 key；未验证 `rows/review` 新 138–170 行、`rows` 其他 35–57、platform +68–116、shared 32–50 的逐文件可实现性（目前只做了基线计数与手算一致性检查）。
- 未读取/依赖任何上一轮评审报告或他人结论作为证据；上文所有 path:line 均在本轮直接打开源码核对。

## 9. 必须修清单（按优先级）

1. **M1**：v24:78/89 `TurnFeedRaw` 写死 `'user-message'` 等真实 union；`turn-end` 回落 `data.turn ?? state.turn`；G0-13 增 user + notice + 无 `turn` 的 `turn/end` 深等。
2. **M2**：COPY:197-198 与 v24:137 统一：工作台按 `llm.op/reason/route` 本地化，不直出 `llm.message`；`lastResult` 不消费 `llm.message`；CLI 两行仅 `report.llm?.status==='skipped'`。
3. **M3**：`countsOfSummary` 对非 run 串返回空；`plainCuratorSummary` 保留 `first-run-deferred`/raw 回退；G0-11 覆盖首运行旧值。
4. **M4**：修正平台/共享预算：减面前置或删 `view-degrade.ts` 内联 routes，把 shared 迁入行计入子账（≤53）；平台设 ≤3985 停点与 ≤4000 硬门；rows 保留 >1495 停点；Slice 1 首提交实跑回写。
5. 低项 L1–L5 建议同版修（尤其 L3 防 `available()` 假阳性与 L4 两命令 llm 归属），不单独构成阻塞。

---
*报告：R68-architecture；仅写本文件。*
