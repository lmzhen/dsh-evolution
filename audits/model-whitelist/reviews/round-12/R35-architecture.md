# R35 · 架构 / 长期最优 / 反屎山 独立评审（v13）

- 评审对象：`MODEL-WHITELIST-DESIGN.v13.md` sha256 `2f1ad857b5fc8ebf4e7b111fdae73dc721fc3b70922b0cb30bd57319d3d18810`；配套 `COPY-DECK.md` sha256 `0f79775920c60572f911ad2e3dbf4a58664d6e685d53272d6f2cba1d3e62e01e`（均实测与来件一致）。
- 源码：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 方法：只读读码 + `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript --json`（exit 0，AST 可用）+ 用 rc5 的 TypeScript 6.0.3 API 在内存里对 `normalizeReview` 窄化调用做了类型探测。未跑宿主/浏览器/安装/实现，未引用任何他人结论（v12 旧报告只用于知道“上一轮提了什么”，所有结论均以本文件所引源码重核）。
- 透镜：架构 / 长期最优 / 反屎山；重点看 v13 是否真的闭合了 R32 的 M1–M3 以及预算、降级优先级、假状态。

## Verdict

**changes-required**（无高阻塞；5 项中阻塞，其中 M1/M2/M3 直接命中本轮架构与预算硬标准；另有 7 项低/小建议）。

方向仍然成立（单快照、domain gate、ALS 归属、局部降级、curator 治理路由拆分、aux pinned 进队列都是对的），v13 也确实补上了 `safeReviewView` 归属、aux pinned 契约、`RowContext` 只补 `on?`、rows 54-only 算术等 R32 点名的多项。但“预算闭合”和“降级优先级唯一”这两个 v13 自己当作已修好的硬声明，按源码与它自己的数字都还站不住；另有一个全新/遗留的假错误态（`report()===null`）与一个 R32 要求入 G0 却仍未入的外部边界（review 行禁用但 config 保留）。

## 高

无。

## 中（必须修）

### M1 `readError` 与 `degraded` 并存时优先级两说：Review.tsx 的短路顺序会输出假承诺文案

- 设计两说：
  - v13 L72：“`Review.tsx` **先判 `data.view.degraded===true`（渲染 0b）**或非降级但 `data.view.whitelist?.readError===true`（渲染优先级 0）→ 均短路只显示文案+重试”。即 degraded 分支在前，且只在“非降级”时才看 readError。
  - v13 L167：“复核页（唯一 `reviewHeadline({enabled, whitelist})`）… 0. `readError===true` → … 0b. `degraded===true`（**非 readError**）→ …”；L169 同写“0b（非 readError）”；L176 写“`readError/degraded` 时 ReviewPage 短路只显示上述 0/0b”；COPY-DECK L127–128 明写 0 为 `readError===true`、0b 为 `degraded===true` **且非 readError**。即优先级是 **0 > 0b**。
- 两者同时为真是真实场景，不是理论构造：`safeReviewView`（domain/review/safe-view.ts，包整个 `review.view()`，含 `settings()`/`analyze()`/`states()`/`home.read(getMeta)`/`parseJsonObject`）与 rows 的 `readWhitelist(host.config)` 都经同一个 `liveConfigPort.get`（`rows/row-kit.ts:114-122`）读配置；全键读失败 / config 服务不可用时，`review.view()` 抛错→`degraded:true`，同时 `readWhitelist` 任一 get 抛错→`readError:true`。rows 的拼装 `whitelistView(readWhitelist(host.config), data.view.degraded ? undefined : data.view.mode, data.view.degraded)` 会把 `readError:true` 与 `degraded:true` 一起放进 payload。
- 后果：按 L72 实现时，全键配置读失败会显示 0b `复核视图暂不可用：…模型通过插件工具写技能或记忆仍按白名单配置执行。`，但实际写门在 `readError` 下是 deny read-error（I5/§3.3），`review.settings()` 也读不到；0b 的“仍按白名单配置执行”是假承诺，且它明确以“非 readError”为条件。这正是 R32 L2 所肯定的“0/0b 归因互斥”被实现顺序破坏。
- 最小修正：删掉 L72 的“先判 degraded”分支，统一走 `reviewHeadline({enabled: degraded ? undefined : data.view.enabled, whitelist})` 或等价顺序——**先 `whitelist.readError===true`（优先级 0），再 `degraded===true`（0b）**；把 G0-7 的“缓存×refreshFailure 四格”之外再加一格“新鲜载荷 readError=true 且 degraded=true → 显示 0，不显示 0b”。

### M2 rows 预算没有闭合：只算了 rows/review 的 43–65，遗漏 runtime/curator/row-kit/merge 的新增；被迁出的 36 行 helpers/接口没有归属；两处总数还互不一致

- 基线实测（本轮 verify-budget，AST）：rows **1492/1500**（余 8）；非空行 `rows/review.ts` 227、`rows/runtime.ts` 147、`rows/curator.ts` 74、`rows/merge.ts` 38、`rows/row-kit.ts` 183。`rows/review.ts` 不是 maxFile（maxFile 是 `vault/vault.ts` 598/600），这点 v13 已写对。
- 设计对 rows 只给了一个总账：v13 L224“必须迁出 deliver 40+helpers 22+接口 14=**76**：1492−76=**1416**；加新接线 43–65=**1459–1481**”；L55 又写“迁出 deliver 40+helpers ~30→~1422；按源码逐项枚举新接线 ~43–65→**1465–1487**”。同一方案两套数（helpers 22+接口 14=36 vs helpers ~30；1459–1481 vs 1465–1487）。
- 76 行的构成按源码核过：`rows/review.ts:131-170` deliver=40 行；`:50-73`（recordOf 3 + messageTextChars 16 + emptyTurn 3）=22 行；`:35-48` 三个接口=14 行。**问题在于这 36 行并不是随 deliver 一起下沉的**：`recordOf`/`messageTextChars`/`emptyTurn` 仍被留在 rows 的 listener 使用（`:173,186,188,200,219`），`TurnAccumulator` 是 listener 的状态类型，`ReviewAgentLike`/`ReviewAgentsLike` 是 rows 注入 `injectNotice` 所需的类型（L81 明说“rows 注入 injectNotice/ackDelivery；domain 不 get('agents')”）。设计没有给这 36 行指定迁往哪个文件、由谁导出、rows 是否要 import 回来（import 也要计入 rows）。若留在 rows，则只迁 40 行：1492−40+43..65=**1495–1517**，多数区间已破硬限 1500；所以预算闭合完全依赖“把 listener 私有 helper 搬走凑数”，但没有落脚点。
- 43–65 也没有覆盖 rows 桶的其余必改文件（v13 L223 自己列了它们，但 L99/L111/L224 没进 rows 账）：
  - `rows/runtime.ts`：L99 要在 `ctx.provide('evolution',host)`（`:73`）前调 `attachModelPolicyGate(ctx,deps)`；需新增 import（`attachModelPolicyGate`、`evaluateToolGate`、`readWhitelist`、`currentReviewModel`，约 +4 行）+ 构造 deps/调用约 +5–8 行 → **+9–12 行**；
  - `rows/curator.ts`：L111/L223 要注入必填 `governanceGate` 并换 `available/complete/completeLegacy` 端口包装；现状 `:38-44` 的 model 包装仅 6 行、无 gate。gate 的“构造者/归属文件”全文未写（见 L5），若 rows 内联构造约 +10–16 行，端口包装约 +6–10 行，注入 +1 行 → **+15–25 行**（即使把 gate 工厂放 domain，rows 仍 +8–14）；
  - `rows/row-kit.ts`：`RowContext` 补 `on?`，**+1 行**（`:20-25` 现只有 `effect?`）；
  - `rows/merge.ts`：只读调用方，**+0–3 行**。
- 落点估算（均按非空行）：rows/review 自身 227−76+(imports ~4–5 + injectNotice ~18–22 + deliver 包装 ~8–12 + view 闭包净 +4 + readWhitelist 闭包 1 + tracker/observe 2 + listener 调整 4–6 + isForeground 2–3 + cleanup 1) ≈ 227−76+**44–57** = 195–208 行；加其他 rows 文件 **+25–41** → 全桶 **约 1485–1514**（乐观低值 1478，区间上界 1503–1514）。目标 ≤1490 只在最乐观下沿成立；硬限 1500 在区间中上段即被突破。现有兜底“>1490 再迁 runDeep 14 行”（`:102-115` 恰 14 行）在 1514 时只能到 1500，零余量，仍不构成“先证 ≤1490 再开工”的闭合。
- 这是 R32 M2 明确要求“逐文件增减表（含 rows 迁出去向与每处接线行数）并证明最坏值”的未完成项：v13 只改了总账，且总账自身两说、漏了 4 个 rows 文件。
- 最小修正：给出 rows 逐文件增减表（review/runtime/curator/row-kit/merge 各自行数）；给 helpers 22+接口 14 指定归属；推荐直接改架构切法（见“替代方案 1”）——把 turn 累加器/路由跟踪/listener 整段下沉 domain（而不是把 listener 私有 helper 搬到无关文件凑行数），rows 只留装配与平台适配，这样 rows 有充分余量且长期内聚正确；统一 L55/L224 的数字；最坏落点必须 ≤1490 或明确先迁 runDeep 后仍 ≤1500。

### M3 platform 预算算术不成立：本文列出的零件和是 +58–101，不是 +58–94；漏 `config-schema.ts`；`view-safe` 与 `routes` 两说；`model-policy` 的 35–50 明显未含 attach 与两个 reader

- 基线实测：platform **3891/4000**（余 109）；非空行 `platform/routes.ts` 590、`config-schema.ts` 227、`commands.ts` 564、`review-aux.ts` 137、`curator-model.ts` 50、`merge-aux.ts` 48。
- v13 L224 自列零件：model-policy +35–50、view-safe +15–25、curator-model +15–25、merge-aux +5–8、routes 净 +4–6、review-aux +3–6、commands −19。求和：低 35+15+15+5+4+3−19=**58**；高 50+25+25+8+6+6−19=**101** → 3891+58..101=**3949–3992**。正文却写“净 +58–94 → **3949–3985**”，高值少算 7 行。
- 漏账：L63/L225 明说要给 `reviewConfig` 追加两个字段（`platform/config-schema.ts:143-165` 所在文件），落在 **platform 桶**，至少 +2–4 行（两行 schema ± 注释），L224 的平台零件清单没有它。
- `view-safe` 两说且与 routes 的净增重复计算：L223 说新文件 `platform/view-safe.ts`“~30–45：`feedbackViewOf`/`curator.view report` 的 try/catch 安全包装”；L224 却记“view-safe（feedback/report 小包装）+15–25”。同时 `feedbackViewOf` 的 12 行现在就在 `routes.ts:336-347`（本轮核过），搬进 view-safe 是跨文件转移，不是平台净增；若 routes 仍记“净 +4–6”，view-safe 的 30–45 里就包含这 12 行被重复计入。按源码，合理的净账应是：routes ≈ 590−12（迁出）+2（新调用/展开）+1（import）≈ **581**（−9，不是 +4–6）；view-safe ≈ 12 + report 安全子集（~10–15）+ 结构类型/imports（~4–6）≈ **26–33**。两项合计净 +17–24，而不是 +19–31；但“routes 净 +4–6、view-safe 30–45”放在一起则高值多算。
- `model-policy.ts` 35–50 不可信：L99–L100 要求的全部职责是——`attachModelPolicyGate`（检查 `ctx.on`/`ctx.effect` 存在；缺失/注册失败记录 `model-whitelist.attach-failed` 并 throw；`ctx.effect(() => ctx.on('tools/pre-execute', handler, {prepend:true}))` 并返回 disposer）+ handler（对每个调用采集 `{tool,args,pinned,lastUsed,requestHeader}`，显式 `exec.name`→tool、`exec.arguments`→args；异常→null；调 `evaluateToolGate`；allow→next；deny→诊断+`{kind:'deny',reason,info}`）+ 两个 reader `readLastUsed`/`readRequestHeader`。按 rc5 的实际读法（`ctx.get('sessionProjections').getProjections(session).values.modelSelection.lastUsed` 投影，`session.requestHeader()?.config.{provider,model}`，见 rc5 `apps/web/tests/blank-preset-reuse.e2e.ts:73`、`feedback-release.e2e.ts:172`），handler ~20–25、attach ~15–20、两个 reader ~10–16、类型/import/注释 ~8–12，合计 **55–70 行**，不是 35–50。`review-aux` 的 selection 只需在 `:48` 把 `current?.()` 换成 `(selection ?? current)?.()` + import ModelRoute，实际 +1–2 行（v13 记 +3–6 偏保守，可接受）。
- 校准后落点：model-policy 55–70 + view-safe 30–45 + routes −11..−7 + curator-model +15–22 + merge-aux +2–3 + review-aux +1–3 + commands −13..−19 + config-schema +2–4 ≈ **+75–127 → 3966–4018**。高值破 4000、中上段贴近 4000；“超 4000 停下 DCR/把 view-safe 并入 review-aux”只是兜底，不是闭合证明（并入只省几行 import/头注释，救不了 10+ 行缺口）。
- 最小修正：把 platform 改成逐文件增减表并让和等于落点；补 `config-schema.ts`；统一 view-safe 30–45 与 routes 的真实净减（或以“view-safe 新增净额”口径写 +15–25 并同步 L223）；把 `model-policy` 按 attach+handler+readers 重估（或明确拆 `platform/model-policy-mount.ts` 并把行数计入）；在实现前用空壳文件跑一次 AST 实测冻结落点；若最坏仍 >4000，预先点名具体削减（例如把 `feedbackViewOf` 的 route 适配与 `report` 安全子集并入既有 `platform/review-aux.ts` 或另找真实净减，不靠“超了再说”）。

### M4 `report()===null` 一律 `reportDegraded:true`：全新 profile / 从未整理的“无上次结果”会显示“上次整理结果读取失败”，是假错误态

- 源码：`domain/curator/service.ts:268-282` 的 `report()` 在 **`state.reportRunId` 为 undefined/空**（`:270-271`）与 **artifact 缺失/类型不符/内容缺失/JSON 解析失败**（`:273-280`）时都返回 `null`，不抛；只有 `home.read`（`#stateRecord()` `:269`、`:272`、`:274`）抛错才失败。
- 设计：v13 L73“`curator.view` 的 `svc.report()` try/catch 失败→`reportDegraded:true` 且不返回 `llm`”；L128“**`report()` 解析失败返回 null 的语义：`curator.view` 视为无 `llm` 且 `reportDegraded:true`（不抛）**”；L137 唯一显示载体 `llm.message`，`normalizeCurator`/`Curator.tsx` 的“上次结果”优先 `data.llm.message`；`reportDegraded` 时显示 `上次整理结果读取失败，暂时无法显示。`（COPY L138）。
- 问题：`curator.view` 拿到 `null` 时无法区分“从未运行”（`state.reportRunId===undefined`，全新 profile、首次整理前、只有 first-run-deferred 基线时都是）与“报告损坏”。按 L128 实现，全新 profile 的“上次结果”（`Curator.tsx:128-132` 的 `lastResult`）会从现有 `—`/first-run 文案变成“上次整理结果读取失败，暂时无法显示。”——把无报告说成读取失败。R31 L3 已指出这两个 null 源必须二选一并明写；v13 选了“null→degraded”，却没有提供区分通道，等于把假错误态写进规范。
- 最小修正：在 `curator.view`/`platform/view-safe.ts` 只在“有报告引用却读不到/损坏/抛错”时置 `reportDegraded`——例如 `state.reportRunId`（`status()` 已带，`client/models/curator.ts:27`）存在但 `report()===null`，或 `report()` 抛错；无引用→`{llm:undefined, reportDegraded:undefined}`；或更干净地让 `report()` 返回 `{kind:'none'}|{kind:'ok',report}|{kind:'corrupt'}` 判别联合（唯一真源，`curator report`/`curator.view` 共用）。G0-11 增加“fresh profile 无报告→不 degraded、不显示失败句”与“注入损坏 report/抛错→degraded”两断言。

### M5 `review` 行禁用但 profile 中 config 保留：I5 ⑤ 只覆盖“读返回 undefined”，G0-9 仍未列；若 entries 保留 config，会出现“隐形开启”

- 源码：`rows/row-kit.ts:114-122` 的 `liveConfigPort.get` 从 `configEditor.entries()` 中找 `id==='review'` 的 entry 取 config；`:131-134` 的 `entriesOf` 对 entries 缺失/非数组返回 `[]`。读的是平台 `configEditor.entries()` 的实时结果，不是“review 行是否挂载”。
- 设计：I5 ⑤（L29）/L40/L216 只规定“review 行/模块未激活（**读返回 undefined**）→ off（UI/自动复核随模块关闭）”；L99 写门挂载在 `rows/runtime`（不依赖 review 行）；L111 curator gate 在 `rows/curator`（独立行）。若插件行被单独禁用/未启用但 profile 里保留了 `review.modelWhitelistMode`/`review.modelWhitelist` 且 `entries()` 仍返回该行 config（这正是 R32 列的“review 行禁用但 config 保留”待验证项），则：`readWhitelist`→on/on-empty/on-invalid；写门把非名单模型的 memory/skill_manage 写拒掉、curator 门可能跳过模型步骤，但 review 卡片/Section 不存在（用户看不到状态、关不掉），review 行没挂载所以自动复核 listener 也不在。结果是“白名单模式隐形生效/半生效”，与 L40/L216“随模块关闭”的承诺相反；若 `entries()` 返回 []/undefined 才是 off。两种外部行为设计都没写，G0-9（L230）也没有这个探针（R32 已把它列为需验证入 G0）。
- 最小修正：在 I5 ⑤ 与 G0-9 明写并断言 `configEditor.entries()` 在“review 行禁用但 config 保留”时的三种结果（含 config / 无该 entry / 抛错）及期望行为；建议判据不要只看 `get` 是否 undefined，而以“行已激活”（例如 rows/runtime 记录 review 行是否挂载，或 `get('evolutionReview') !== undefined` / entries 含 review）显式决定 off；或若决定“配置保留即生效”，则必须给出可见入口与说明，不能宣称“随模块关闭”。回写行为并纳入 G0-9/G0-12。

## 低严重度 / 小建议（不单独阻塞）

- **L1 `normalizeReview(data)` 的窄化断言不成立。** v13 L72 写“`normalizeReview(data: ReviewViewData & {view: ReviewViewOk}): ReviewModel`；**TS 在短路后窄化**”，并要求调用 `normalizeReview(data)`。用 rc5 的 TypeScript 6.0.3 实测：`if (data.view.degraded === true) return` 之后 `normalizeReview(data)` **报错**（`Argument of type 'Data' is not assignable to parameter of type 'Data & { view: Ok }'`），TS 只窄化 `data.view` 属性引用，不窄化 `data` 本身；`const view = data.view; normalizeReview({ ...data, view })` 才通过。最小修正：签名改为 `(view: ReviewViewOk, feedback: FeedbackView[])`，或调用处 `normalizeReview({ ...data, view: data.view })`；删掉“TS 在短路后窄化”的断言，避免实现按文档写必报 tsc（G0-12 会抓到，但设计不应写错）。
- **L2 L87 的 skip reason 列表混入 auto 不可达项。** L80/L86 明确 `reviewEnabled===false` 在 auto 走 `off-by-switch` 独立分支（既有 `turnEnd`、不记 skip）；`no-pinned`/`review-disabled` 只可能由 aux 入口产生（L93）。L87 把 `no-pinned`/`review-disabled` 列在 auto-delivery 的“其他 reason→写 skip”里，易让实现误把 disabled 写成 skip；L178 作为同一诊断 code 的 reason 全集没问题。建议 L87 改为“auto 可达 reason：requires-aux/model-unknown/empty-list/config-invalid/read-error/review-settings-error/not-allowed；no-pinned/review-disabled 见 aux”。
- **L3 `governanceGate` 的构造者/归属文件未写。** 只给了判别联合、真值表与“`rows/curator` 注入”；谁构造这个零参闭包（domain 工厂 `createGovernanceGate(config)` 还是 rows 内联 try/catch `readGovernanceRoute`）没有落文件、落行数。它同时影响 rows/curator 的 +15–25 预算（M2）与“唯一读路由”的去重。建议在 §3.4 点名文件/函数并进 §4 清单。
- **L4 `reviewHeadline({enabled, whitelist})` 在 degraded 时 `enabled` 从哪来没写。** `ReviewViewDegraded` 没有 `enabled`；应写 `reviewHeadline({enabled: degraded ? undefined : view.enabled, whitelist})` 且 0/0b 都先于 `enabled` 分支（与 M1 一并改），并给参数类型 `enabled?: boolean`。
- **L5 `viewStatus` 的“重试进行中”未定义。** `client/core/query.ts:86` 在 refresh 且有缓存时把 `refreshFailure` 清空、`status` 仍为 `ready`、`refreshing:true`；错误态点“重试”后到新载荷返回前，若控制器只按 `status==='loading' || refreshFailure` 判，就会短暂回到 ready 并用旧 payload（旧 readError/degraded）当实时——与“不把旧缓存当实时”有缝。建议把 `refreshing===true`（或保留错误闩锁直到新成功）归入 loading/error，并在 G0-7 四格旁补“重试中”一格。`refreshing` 期间旧 payload 的展示需明确。
- **L6 `ReviewPage` 85→≤100、`createReviewPorts` 98→≤100 余量很薄。** 按 v13 的改动（ReviewPage 加 whitelist headline/viewStatus/feedbackDegraded/短路约 +10；createReviewPorts 加 selection 0–3 行）分别只有 5 行与 2 行余量；`createReviewPorts` 若为 `selection ?? current()` 写成显式分支就 101 破 `fn.max 100`。v13 已写“超则拆/抽 helper”，但建议把目标写到“ReviewPage ≤98、createReviewPorts ≤99”的余量，或预先点名抽 `ReviewStatusLine`/`routeOf(selection, agent)`。
- **L7 `overview` 消费点已写但未进 G0-12 断言。** L72 承认 `routes.ts:233` 消费 `view()`、degraded→`findings` undefined→`reviewFindings:null`；G0-12（L230）列了 view 组装失败→safeReviewView/degraded，但没点名 overview 结果与 `reviewFindings`。加一行断言即可；源码核过 `routes.ts:231-235` 的 `Array.isArray(findings)` 确实把 undefined 变 null，与现 catch 等价。

## 实锤（本轮已读码/实测）

1. **预算基线**：verify-budget 实测 rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、fn.ge80 29/30、fn.max 100、ge100=2、maxFile 598（`vault/vault.ts`）、tests.maxSpec 922/1000、scripts 7404/8000、applyRowMax 160（`rows/review.ts` `apply` 160 行）、`ReviewPage` 85、`SettingsPage` 80、`createReviewPorts` 98、`buildRunChecks` 90、`CuratorPage` 90。v13 L55 的基线与这些全部一致。
2. **行数构成**：`rows/review.ts` 234 总/227 非空；`:131-170` deliver=40、`:50-73` helpers=22、`:35-48` 接口=14（合 76）；`rows/runtime.ts` 147 非空、`rows/curator.ts` 74、`rows/merge.ts` 38、`rows/row-kit.ts` 183；`platform/routes.ts` 590、`config-schema.ts` 227、`commands.ts` 564、`review-aux.ts` 137、`curator-model.ts` 50、`merge-aux.ts` 48；`domain/review/service.ts` 573。v13 对 commands 的 `runCondenseCommand`（`:402-428`）与 review-aux 的 `createReviewPorts`（`:45` 起 98 行）定位属实。
3. **M1**：`view()` 的完整步骤 `domain/review/service.ts:587-606`（settings/analyze/states/home.read/getMeta/parseJsonObject）与 `readWhitelist` 同走 `liveConfigPort.get`（`rows/row-kit.ts:114-122`），两者可同时失败；v13 L72 与 L167/L169/COPY:127-128 的优先级冲突是文本直接对读可得。
4. **M2**：v13 平台/rows 数字与自列零件的求和错误（+58–94 vs +58–101；1459–1481 vs 1465–1487）为纯算术实锤；helpers/接口被留在 rows 的 listener/inject 使用是源码实锤（`:173,186,188,200,219` 及 L81“rows 注入 injectNotice/ackDelivery”）；`rows/runtime.ts:73` 的 provide 位置、`rows/curator.ts:38-44` 的现有端口包装、`row-kit.ts:20-25` 只有 `effect?` 均为实锤。
5. **M3**：`platform/config-schema.ts:143-165` 是 platform 桶且新增两字段；`feedbackViewOf` 12 行在 `routes.ts:336-347`；`view-safe.ts` 30–45 与 +15–25 两说；`model-policy` 承担的 attach+handler+readers 全部在 L99–L100 有要求且无既成 helper（仓库里 `sessionProjections`/`lastUsed`/`requestHeader` 目前零引用，grep 过 `src`）。
6. **M4**：`domain/curator/service.ts:268-282` 的 null 双来源；`status().reportRunId` 在 `client/models/curator.ts:27` 已透传；`Curator.tsx:127-132` 的“上次结果”目前取 `plainCuratorSummary(data.lastSummary)`。
7. **M5**：`liveConfigPort` 从 `configEditor.entries()` 找 `id==='review'` 的 config；I5 ⑤/G0-9/§6 均未写“禁用但 config 保留”，grep 全文无该词。
8. **L1**：rc5 的 TypeScript 6.0.3 内存类型探测：`norm(data)` 失败（TS2322），`const view=data.view; norm({...data,view})` 通过。
9. **已核的 v13 修正项**：aux pinned 唯一化（`PendingAux.model?`、`push(..., model?)`、`deliverAuxReview` 入参、`readWhitelist` 闭包不进 PendingAux）与 `domain/review/aux-queue.ts:7-11,58-61`、`aux-delivery.ts:13-23`、`platform/review-aux.ts:45-48` 现状吻合，不再有两说；`RowContext` 只需补 `on?`（`row-kit.ts:20-25`）；`FeedbackView`/`ReviewViewData` 在 `shared/contract.ts:103-104` 与 v13 的内外层次一致；`curator.view` 现不读 report（`routes.ts:377-393`），`report()` 可抛可 null，`merge-aux.ts:19-31` 的 `try` 从 `:30` 起、`#nominate` 的 `model.complete` 在 `try/catch`（`domain/curator/service.ts:299-321`），`run()` 先 `#settings()`（`:365-370`）；`createCuratorModelPort` 在 `:14-22` 内联默认，`condense` 现于 `commands.ts:402-428` 直接建端口/complete/写——v13 去重方向正确。

## 需验证（未跑或本轮无法证实/证伪，不当作已过）

- `configEditor.entries()` 在“review 行禁用、profile config 保留”时的真实返回（M5 的分叉点）；`review.view()` 与 `readWhitelist` 是否真的共用同一 config 读取失败路径（源码同源，仍需 G0-12 注入验证）。
- `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 在现有 configForms/Zod 版本的保存/回读/坏值不拒载/revision 冲突（G0-6）。
- `ReviewViewPayload` 改判别后全量 tsc（预计只影响 `Review.tsx`/`normalizeReview`/`service.ts:122`/`routes.ts:233,376`，但 L1 已证 `normalizeReview(data)` 的写法本身不通过）；`safeReviewView` 在 `states()`/`home.read`/`parseJsonObject` 抛错时确能降级（G0-12）。
- rc5 `ctx.on(..., {prepend:true})` 多 listener/LIFO/后注册 prepend ask 与 `ctx.effect` 的返回/dispose 行为（G0-3、G0-9）；`attach-failed` 的 Loader/日志可观察性。
- `curator.view` 新 `llm/reportDegraded` 的 fresh profile 与损坏 report 两路径（G0-11）；`report()` 在 `state.reportRunId` 指向的 artifact 缺失/损坏时返回 null 的实际表现。
- 实际落码后的 AST 行数（rows/platform/`fn.ge80`/`ReviewPage`/`createReviewPorts`/`routes.ts`/`service.ts`）；本报告的行数估算以 v13 自列区间与源码签名为依据，实现方式会改变 ±5–10 行。
- fresh profile `remote.models` 可见性（G0-5）、`--deep`/learn/job child 工具面（G0-8）、8 语 key 实计、真实模型发布硬门——设计已列未验，本轮未跑，不重复宣称。

## 替代方案 / 推荐

1. **rows 的长期最优切法：把 turn 生命周期整体下沉 domain，而不是搬 36 行 helper 凑行数。** 现在 `rows/review.ts` 混了三种职责：服务装配、turn 累加/路由跟踪/事件监听、交付与 agent 注入。v13 只把 `deliver` 搬进 `domain/review/auto-delivery.ts`，却把被 listener 使用的 helpers/接口留在 rows 的预算里当“迁出项”，这是把行数从一个桶挪到另一个桶的补丁堆叠。更内聚的做法：由 domain 拥有纯 turn 状态机（routeTracker + TurnAccumulator/helpers + evaluateDelivery + 交付决策），导出 `createReviewTurnRouter(deps)`；rows 只注入平台适配（`get('agents')` 的 inject/noticeEvent、`isForeground`/`isJobChildSession`、`createPorts`、`now`、diagnostics）并注册 listener。这样 rows/review 至少净减 ~40–60 行（足够吸收 runtime/curator 的新增并落到 ≤1450），domain 余量 11k 行无压力，且 listener 的决策可单测、不再依赖 Cordis 事件。若不愿新增 domain 模块，则必须诚实把 helpers/接口留在 rows，并另找真实的 rows 减项（例如迁 `runDeep` 与 `ReviewAgentLike` 等），不能把它们计成 76。
2. **平台预算先量后冻**：先落空壳 `model-policy.ts`/`view-safe.ts`/`curator-model.ts` 改动跑 AST（或按逐函数上界写死），把 `config-schema` 两字段计入；`feedbackViewOf` 迁出后 routes 记净减；若最坏 >4000，优先真实削减（例如把 `feedbackViewOf` 与 report 安全子集并入既有 `platform/review-aux.ts`；把 `readLastUsed`/`readRequestHeader` 收成一个 `readRoute(get, session)`——但注意别为了省 5 行把两个不同来源合成一个假权威；或把 `model-policy` 的 mount 部分留在 rows/runtime 而 rows 已因下沉 turn 腾出余量，平台只剩 handler+readers ~35–45，总计可落到 3970 左右）。
3. **降级状态用“唯一判定函数 + 判别载荷”，不要在多处重排优先级。** `reviewHeadline({enabled, whitelist})` 作为 0/0b/1–6 的唯一实现；Review.tsx/ReviewPage/Section 全部调用它，短路条件只在“需要隐藏统计/字段”时使用，并让 0 永远先于 0b；`whitelist.degraded` 与 `view.degraded` 同源但只保留 `view.degraded` 服务端判别，`reviewHeadline` 从 `whitelist.readError`/`degraded` 推导，不再让 UI 各写一遍 if 顺序。
4. **`report()` 的“无 / 好 / 坏”三态显式化**：把“是否曾产出报告”与“报告是否可读”分开，`curator.view` 的 `reportDegraded` 只在有引用且坏时置位；`llm.message` 作为唯一显示载体、`reportDegraded` 只降“上次结果”，与 `feedbackDegraded` 同构。这比在 view-safe 里猜 null 语义更长期正确。
5. **不推荐**把 auto/aux/tool/curator 合成一个大状态机（数据来源不同，合成会回到过度抽象）；继续共享 `readWhitelist`/`evaluateEnable`/`whitelistFailureReason`/`evaluateToolGate`/`evaluateDelivery`/`governanceGate` 这些纯函数，但把 `governanceGate` 的构造者（工厂/归属文件）与 `whitelistFailureReason` 的收窄类型写死，避免不可达分支和无主函数。

## 仍成立 / 做得好的部分（本轮核过）

1. **`safeReviewView` 归属与覆盖范围这次真的闭合了**：`domain/review/safe-view.ts`（新，~15–25 行）包整个 `review.view()`；rows 只 `safeReviewView(() => review.view())` 再 `whitelistView(...)`；`overview` 的 `routes.ts:233` 经 `Array.isArray(findings)` 把 degraded 的 undefined 变 null，与现 catch 等价；domain 余量充足。R32 M1 的方向（放 domain、不碰 routes/platform/rows 预算）被采纳且合理；新文件不是过度拆分。
2. **aux pinned 契约唯一且与源码现状对齐**：`PendingAux.model?`、`push(sessionId, plan, turn, messages, model?)`、`deliverAuxReview({..., model, readWhitelist})`、`createAuxQueue` deps 闭包 `readWhitelist`、`createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? current()`；`aux-queue.ts:7-11,58-61`、`aux-delivery.ts:13-23`、`review-aux.ts:45-48` 逐一吻合；强轮入队后切弱模型仍 pinned P、旧 aux 无 pinned→UNKNOWN、旧 aux 运行中开模式→写拒，都自洽。
3. **写门挂载接缝干净**：runtime row 在 `provide('evolution')` 前挂；`attachModelPolicyGate` 先检查 `ctx.on`/`ctx.effect`，失败诊断+throw 使 runtime apply 失败（`rows/runtime.ts:43-73,145-149` 的 try/catch 会把失败冒泡并关 home），不会出现“无门运行”；deps 注入 `currentReviewModel`/`evaluateToolGate`，platform 不读 config、不维护工具名单、不 import domain；`RowContext` 只需补 `on?`。
4. **三态 `modeOn` 与 `evaluateEnable` 不是造状态**：`rawMode` 不进 `WhitelistView`；`modeOn` 区分 `true`（可点开关直接关，含坏名单）/`false`（点开走 enable 校验）/`null`（非布尔或 readError，隐藏开关、仅恢复默认可写 false）；`evaluateEnable` 只读 `readError/invalidCount/count`，off+合法非空可开、invalid/empty 拒，和 `liveConfigPort` 原样返回 raw 值的现状相容。
5. **降级分层与归因拆分方向对**：`feedbackDegraded` 只降反馈区（外层，不污染 `FeedbackView[]`）、`reportDegraded` 只降“上次结果”、`review.view` degraded 只降整页且由服务端判别；`route-unreadable` 与 `read-error` 分开（白名单可读、治理路由读不到不误报配置无效）；`review-settings-error` 是真实独立读错面（`resolveReviewSettings` `domain/review/service.ts:63-86` 与白名单键不相交）；`whitelistFailureReason` 虽仍有不可达的 `config-invalid` 兜底，但 L134 已明说其不可达，口径自洽。
6. **curator/condense 去重与薄壳化是对的方向**：`readGovernanceRoute` 唯一读 `curatorProvider/Model`（`platform/curator-model.ts:19-22` 现状）、`available()` 只探 llm、`complete(input,route)` 必填、`completeLegacy` 仅 off、`condense` 下沉 `CuratorService`（`commands.ts:402-428` 现 27 行→薄壳净减）、`merge-aux` 的 route 读放既有 try（`:30` 起）内复用失败路径；10 条 op×reason 与“仅 not-allowed 带 route、read-error 不含加入白名单”的划分清楚；`merge` 命令不拦。
7. **状态机多数闭环已写实**：空草稿拦截含 `保留我的选择` 与 `invalidCount>0` 但合法子集清空（L160）；开关写失败双向回弹、不乐观切换、刷新 snapshot/view（L142）；`viewStatus=error` 固定句且不把旧缓存 readError/degraded 当实时（L74/L176，四格）；冲突/回读不一致的差异只渲染非空段、`采用最新值` 按存在侧提示、`保留我的选择` 覆盖语义（L161）；`modeOn=null` 仅 `恢复默认` 能写 `false+unset` 且先关后清的安全顺序（L147/L151）；`reviewEnabled=false` 前台走 off-by-switch 既有 turnEnd、非前台静默（L86/L133）——这些和 R31/R33 上轮阻塞项逐条对得上，且未发现新的循环/死路（除 L5 的 retry-in-flight 缝隙）。
8. **`review` 行禁用但 config 保留以外，其余“旧宿主/缺字段”边界是显式的**：旧宿主无 `whitelist` 不渲染 Section；`review` 行缺失按 undefined→off（但见 M5 的条件）；`readError/degraded` 下 review 卡 8 字段禁用、保存与每字段 `恢复默认` 经 `settings-ops.resetFieldAction` 同步拦截；`SettingsField.tsx:54/64/71` 的 reset 入口核过存在。

## 未验证（本轮未做，不得写成已过）

- 未实现、未跑任何 G0-1..15、未启动宿主/浏览器/安装；所有“实现后是否通过”均未验证。
- 未做全量 tsc；只对 `normalizeReview` 的窄化调用做了 TS 6.0.3 隔离探测（L1）。
- 未核对 8 语 key 实计、COPY 与设计逐字全量比对（只抽查了 0/0b、read-error、reportDegraded、反馈/报告降级句）；未做 390/800/暗色/读屏/桌面。
- 真实模型、fresh profile 模型目录、`prepend` 多 listener 顺序、`z.any` 坏值、`configEditor.entries()` 禁用行为、`report()` 损坏/无报告行为均未真机验证；本轮仅源码与静态推理。

## 必须修清单（升 v14 的最小集）

1. **[M1]** 统一 readError>degraded 优先级：改 L72（Review.tsx 先 `whitelist.readError` 再 `degraded`，或统一调 `reviewHeadline`），与 L167/L169/COPY:127–128 一致；G0-7 增“readError=true 且 degraded=true→0”一格。
2. **[M2]** rows 逐文件增减表入账：`rows/review.ts`（含 imports/injectNotice/deliver 包装/whitelist 包装/readWhitelist 闭包/isForeground）、`rows/runtime.ts`（+9–12）、`rows/curator.ts`（+15–25 或 gate 下沉后 +8–14）、`rows/row-kit.ts`（+1）、`rows/merge.ts`（+0–3）；给 helpers 22+接口 14 明确归属（推荐与 listener/accumulator 整体下沉 domain）；统一 L55/L224 的 1459–1481 与 1465–1487；给出 ≤1490 且兜底后仍 ≤1500 的落点证明。
3. **[M3]** platform 逐文件增减表修正：和改为 +58–101（或正确上界）；补 `platform/config-schema.ts` +2–4；统一 `view-safe` 30–45 与 +15–25、routes 记净减（feedbackViewOf 12 行不是净增）；`model-policy` 按 attach+handler+readers 重估为 55–70；给最坏 ≤4000 的落点或预先具体削减；实现前空壳 AST 实测。
4. **[M4]** `report()===null` 语义拆开：无报告引用→无 llm、不 degraded；有引用却 null/损坏或抛错→`reportDegraded:true`（或改判别返回）；改 L73/L128/L137 与 G0-11（fresh + corrupt 两断言）。
5. **[M5]** I5 ⑤/G0-9 增“review 行禁用但 profile config 保留”：明写 `entries()` 三种结果对应行为与期望（建议以“行已激活”作 off 判据，或明确保留即生效并给可见入口）；回写行为与探针。
6. **[L1]** `normalizeReview` 改用 `normalizeReview({ ...data, view: data.view })` 或拆 `(view, feedback)` 签名，删“TS 在短路后窄化”的错误断言。
7. **[L2–L7 低项同轮清]** L87 reason 列表分清 auto/aux；`governanceGate` 构造者/文件入 §3.4 与 §4；`reviewHeadline` 的 `enabled?` 参数；`viewStatus` 的 refreshing/重试中一格；`ReviewPage`/`createReviewPorts` 余量收紧或预点名拆分 helper；G0-12 增 overview 断言。

（本报告只写此文件；未改设计/源码/其他评审文件；未跑宿主/浏览器/安装。）
