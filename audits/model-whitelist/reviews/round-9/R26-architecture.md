# R26 — 架构 / 长期最优 / 反屎山透镜（第九轮，v10）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v10.md`，本轮实算 sha256 `1943b153fa949343d01eff2b08f53c1a9f3159ac9dfab6004b6c6df81f08527d`；配套 `COPY-DECK.md`，实算 sha256 `ab89a6762ddc0c066c5e3d3ad951d0bebe63441c418ebe1bd67757dee74f0623`；均与任务给定一致（240 / 203 行）。
- 源码基线：仓库 `D:\dsh\dsh-evolution-1.0` 实际 HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` 实际 HEAD `42235f12`。设计头注的仓库基线 `0f1257a09` 不是当前 HEAD，但本轮所引文件均直接读自实际 HEAD。
- 方法：只读源码；重跑 `node packages/scripts/verify-budget.mjs --json --typescript=D:\dsh\_lab\rc5-source\node_modules\typescript`（注意必须用 `--typescript=` 等号形式，空格形式会让 AST scanner 退化为 cannot-decide）；读 v9 仅用于确认被 v10 删除的旧句，不作为“已修好”的证据。未运行宿主/浏览器/单测/安装/真机，未改其它文件，未引用任何未亲自核过的他人结论。
- **裁决：`changes-required`（0 高 / 3 中 / 8 低）。** v10 的主体收敛是真实进展：gate/port 判别联合与三方法端口、off 不解析 route、condense 归域与顺序、非布尔 mode 的 `modeOn` 三态与恢复默认出口、8 条 op×reason 文案、degraded 从“整页唯一标记”拆成局部降级、保存/回读/刷新二分、V1 显式 DCR——方向都成立。但冻结正文里仍有 **三处中阻塞**：重写时丢掉的 `off-by-switch` 交付分支、`feedback.degraded` 一个无法按现有类型落地的载体、以及把“复核设置/治理路由读取失败”继续归因成“白名单配置无效/无法读取”的两处原因误标。都不是推倒架构，是可在 v11 用局部改写闭合的合同洞；但按“无高/中阻塞”标准不能放行实现。

## 一、中（阻塞）

### M1 `off-by-switch` 在 v10 重写中被丢掉：`evaluateDelivery` 返回它，交付编排既没有对应分支，又被“skip 其他 reason 写诊断”覆盖，与 I2 直接冲突

**位置**：v10 `:26`（I2）、`:80`（evaluateDelivery 第 3 步）、`:83-87`（deliver 编排）、`:167`（诊断 reason 白名单）；被删的旧句见 v9 `:146`；源码 `rows/review.ts:131-170,215-225`、`domain/review/service.ts:334-341`。

**事实/推导**：

1. v10 `:80` 的纯函数顺序仍是 `off → foreground → reviewEnabled===false → inject → …`，第 3 步明确产出 `off-by-switch`；同段没有把它标成 `legacy` 或说明其 kind。v9 `:146` 曾有一句独立的处理：`off-by-switch：既有 turnEnd（无 plan）；无白名单诊断。` **v10 的“单一规范正文重写”没有把这句带回来**（v9 全文只有这一处给出 off-by-switch 的交付语义）。
2. v10 `:83-87` 的 deliver 只写了 `legacy`（off）、`skip`、`allow` 三类：`off → legacy`；非 off 前台且 settings 可读 → `evaluateDelivery`；`skip：not-foreground 不写诊断；其他 reason 写 review.model-whitelist-skip …；清理 accumulators；不调 turnEnd`；`allow → turnEnd…`。**没有 `off-by-switch` 分支**。若实现者按 `evaluateDelivery` 的返回值直接当 skip 处理，会：①给 `review.model-whitelist-skip` 写一个不在 `:167` 清单里的 reason；②不调 turnEnd，违反 I2“`reviewEnabled===false` 走现有 turnEnd 无 plan/无白名单诊断”（`:26`）。若实现者按自己的理解特判，则冻结正文没有规范，测试只能锁实现者的猜测。
3. 同一条件在 aux 入口叫 `review-disabled`（`:92`），在纯函数叫 `off-by-switch`（`:80`），诊断 reason 清单只有 `review-disabled`（`:167`）。两个名字、两套消费规则，正是 R23 关掉的“同一事实两套说法”的同类。
4. 源码核对：`review.turnEnd` 入口第一句就是 `this.settings()`（`domain/review/service.ts:335`），`reviewEnabled===false` 时返回 `plan:null`（`:339-341`）；既有 deliver 对 null plan 不注入 aux、不 ack（`rows/review.ts:144-149`），但 `turnEnd` 内部仍会 `settleNotice`/推进债务（`:346-374`）——也就是“走既有 turnEnd”与“直接不调 turnEnd”不只是诊断差异，**会不会结算已有 notice/pending debt 是行为差异**。I2 与 `:86` 的“不结算既有 inject notice window（留待允许强轮/off）”要求的是后者只对弱轮/非前台成立；停用则必须回到既有结算。分支缺失不能靠“两者都无 plan”糊过去。

**最小修正**：

- `:80` 把 `off-by-switch` 明确为与 `skip` 不同的返回（例如 `{kind:'legacy', reason:'off-by-switch'}`），或保留名字但在 `:83-87` 显式列分支：**`off-by-switch → 既有 review.turnEnd（原样、无 plan/不注入/不写白名单诊断）`**；`skip` 的“其他 reason”改成枚举而非全称，明确排除 `off-by-switch`。
- `:167` 的 reason 清单与纯函数/aux 入口做一张对照表：`off-by-switch`（自动交付，不写诊断）vs `review-disabled`（aux 入口，写诊断）明确二者是不同路径不同契约；或者统一成一个名字但在 `:167` 注明“仅 aux 入口记录”。
- 测试锁定：`reviewEnabled=false`+白名单 on×（强轮/弱轮/非前台），断言 turnEnd 调用次数、notice/debt 结算、无 `model-whitelist-skip` 诊断；`foreground=false && reviewEnabled=false` 仍静默（`:84` 先判前台），纯函数对应分支与 deliver 测试互锁。G0-13 纳入此组。

### M2 客户端 degraded 契约仍未闭合：`feedback.degraded` 按现有类型无法落地，且 `ReviewViewPayload` 判别式对 `normalizeReview` 的收窄/文件清单缺失

**位置**：v10 `:72-74`、`:165`、`:212`、`:226`；COPY `:45-47`、`:134`；源码 `shared/contract.ts:96,103-104`、`client/models/review.ts:22-28`、`client/workbench/pages/Review.tsx:31,37,47,67`、`platform/routes.ts:336-347,376`。

**事实/推导**：

1. **反馈局部降级的载体不成立**：v10 `:73` 写“`feedbackViewOf(deps)` 失败→空 feedback + `feedback.degraded:true`（`review.view` 响应局部字段）”，`:212` 文件清单却同时写“`FeedbackView.degraded`”与“`ReviewData feedback.degraded`”。源码 `FeedbackView` 是一条反馈行 `{target,positive,negative,score,warn,note?}`（`contract.ts:96`），`ReviewViewData.feedback` 是 `FeedbackView[]`（`:104`）。**空数组不可能携带 `.degraded`；给每一项加 `degraded` 又会在“空 feedback”这个最关键场景里丢标记**。实现者若照 `FeedbackView.degraded` 字面做，失败时得到 `feedback: []` 且无任何降级信号 → `Review.tsx:67` 显示“还没有反馈记录。”，正好是 R23-M1 要禁的“假空/静默失败”。若照 `feedback.degraded` 做，则要改 `feedback` 字段的容器类型（`{items,degraded}`），`normalizeReview`（`client/models/review.ts:28`）与 `Review.tsx` 的 `model.feedback` 消费者全要改，v10 未声明。
2. **`ReviewViewPayload` 判别式与 `normalizeReview`**：v10 `:72` 的降级载荷是 `{degraded:true, whitelist?:...}`，**不含 `enabled/mode/lastRun/findings/quality/warnings`**；而 `Review.tsx:31` 无条件 `normalizeReview(review.snapshot.data)`，`normalizeReview` 的签名是 `ReviewViewData` 并直接读 `view.enabled/view.mode/view.lastRun/view.findings`（`client/models/review.ts:22-28`）。v10 `:165` 只说“ReviewPage 短路只显示 0/0b + 重试”，但没有写：**先判 `degraded` 再 `normalizeReview`；`normalizeReview` 的参数收窄为正常载荷（或改签名为 `NormalReviewView`）；`view.whitelist` 从哪个字段读**。`client/models/review.ts` 也**不在 `:212` 的改动文件清单里**（清单只有 `Review.tsx`）。`:226` 把“`ReviewViewPayload` 判别式对 normalizeReview/tsc”列为“需实测”，但这是类型合同的必改点，不是实现期才知道的测量项——冻结稿应写死，否则 `Review.tsx` 先 normalize 再判 degraded 的实现会直接 tsc 失败或在降级载荷上读 `undefined` 崩溃。
3. **`whitelist` 字段的归属**：`:72` 的正常载荷只说“既有字段完整”，没写 `whitelist?: WhitelistView` 挂在 `ReviewViewPayload` 上；`:212` 的 shared 清单也没有 `WhitelistView`/`WhitelistEnable` 类型。旧宿主“无 whitelist 字段→不渲染 Section/Note”（`:152`、COPY `:111`）要求它可选，正常/降级两种载荷都要带，需在 contract 写清。
4. 验收未闭合：G0-12（`:219`）列了 `feedbackViewOf 抛错` 与“view 组装失败”，但只写“各归其位”，没有断言：`feedback` 失败时 **DOM 不出现“还没有反馈记录。”**、出现“部分反馈数据读取失败…”；`feedback` 失败时 `view.degraded` 不为 true、Section 仍可操作；`view` 降级时 `ReviewPage` 在 `normalizeReview` 之前短路。

**最小修正**（推荐 A）：

- A：在 `ReviewViewData` 上定义明确的局部标记，例如 `feedbackDegraded?: true`（或 `feedback: { items: FeedbackView[]; degraded?: true }`，二选一写死），删除 `FeedbackView.degraded` 与 `feedback.degraded` 两种写法；`normalizeReview` 接收正常载荷并把 `feedbackDegraded` 透传到 `ReviewModel`；`Review.tsx` 在 `degraded===true || whitelist?.readError===true` 时先短路、绝不调 `normalizeReview`，反馈区按 `feedbackDegraded` 显示失败句而不是空态；把 `client/models/review.ts` 加进 `:212` 文件清单。
- 在 `:72` 明确：`ReviewViewPayload = NormalReviewView | {degraded:true; whitelist?:WhitelistView}`；`NormalReviewView` 含 `whitelist?: WhitelistView` 与 `degraded?: false`；`WhitelistView`/`WhitelistEnable` 放 shared（计入 shared 预算）。
- G0-12 增上述 DOM/类型断言；`:226` 把“normalizeReview/tsc”从“未验证”移到“合同已定、G0-10 实测行数”。

### M3 非白名单配置读取失败仍被归因成白名单失败：`whitelistFailureReason` 的两处复用把“复核设置/治理路由读不到”说成“白名单配置无效/无法读取”，同一故障在视图与诊断里两套说法

**位置**：v10 `:69`、`:80`、`:85`、`:92`、`:114`、`:118-126`、`:129`、`:167-172`、`:183-185`；COPY `:44`、`:45`、`:143-148`、`:175-182`；源码 `domain/review/service.ts:63-85`（`resolveReviewSettings` 逐键 `config.get`）、`:334-335`（turnEnd 再读）、`domain/curator/service.ts:286-322,365-370`、`platform/curator-model.ts:14-22`、`rows/row-kit.ts:114-122`、`rows/curator.ts:68-70`。

**事实/推导**：

1. **自动交付/aux 的 settings 读失败**：`:85` 与 `:92` 都写“非 off 时 `try review.settings()`，抛错→按 `whitelistFailureReason(snapshot)` skip+诊断”。`:69` 把这个 helper 定义为 `snapshot.readError ? 'read-error' : 'config-invalid'`。当白名单两键可读且 `state='on'`（合法名单），但 `review.*` 的其他键读取抛错（`resolveReviewSettings` 先读 `review.skillReviewTrigger`、`review.reviewMode` 等，`service.ts:63-85`；G0-12 明确列了“选择性 settings 错”），`whitelistFailureReason` 返回 `config-invalid` → 诊断白话“模型白名单配置无效”。**白名单配置其实是有效的**；同一故障在视图侧 `safeReviewView` 被归为 `degraded`，ReviewPage/Section 显示 0b“复核配置读取失败：无法确认自动复核状态”。同一故障，视图说“复核配置读取失败”，诊断说“白名单配置无效”，用户/排查者会得到两个不同结论；按文案去“打开会话回顾设置修复白名单”也修不到真正的坏键。
2. **curator gate 的 route 读失败**：`:114` 真值表写 `on→try readGovernanceRoute(config)，抛错→deny read-error`；`:118-126` 的 8 条 read-error 文案是“无法读取**模型白名单配置**。请检查配置服务后重试。”。但 `readGovernanceRoute` 读的是 `curator.curatorProvider/curatorModel`（`curator-model.ts:19-22`；`#settings()` 并不读这两个键，`readCuratorSettings` 读的是 `curator.staleAfterDays/...`，所以选择性 provider/model 读错能穿过 `#settings()` 到 gate）。白名单两键可读且 on 时，route 抛错被标成“白名单配置无法读取”，与事实不符。v10 `:183-185` 的矩阵也把“选择性 curatorProvider/Model 读错 + on”直接写成 `read-error`，等于把误标制度化。
3. 根因不是文案小疵，而是 **reason 词表把三个不同故障域压成两个白名单词**：白名单快照读错（真 read-error）、复核设置读错（不能确定 `reviewEnabled/reviewMode`）、治理路由读错（不能确定执行模型）。三者的恢复动作不同（检查白名单配置 / 检查复核设置 / 检查 `curatorProvider/curatorModel`），现在后两者借用了白名单的 `config-invalid/read-error`。这会在故障注入与真实配置故障里稳定复现，属于“同一事实两套权威”的残余，列中。

**最小修正**（推荐区分 reason，不与现有 5 个写门 reason 混用）：

- 在自动交付/aux 的 skip 词表加 `settings-read-error`（或 `review-config-unreadable`），文案如“无法读取复核设置，本次自动复核已跳过；白名单写入保护仍按白名单配置执行。请检查配置服务后重试。”；`whitelistFailureReason` 只保留给白名单快照自身（on-invalid 分支），不再用于 `review.settings()` 抛错。
- 在 curator gate 的 deny 词表加 `route-unreadable`（或 `route-invalid`），8 条 op×reason 增加到 op×reason 的 read-error 之外单独两条 route 文案：“无法读取治理模型配置（curatorProvider/curatorModel）…请检查配置后重试”，不出现“白名单”字样；诊断 plain 同源。`read-error` 只保留给 `snapshot.readError`（白名单两键读错/全键读错经 readWhitelist 已是 readError）。
- 若不想扩 reason：至少让 `read-error` 的白话/英文不指认“白名单配置”，改成“无法读取模型配置”，并在 `:69` 把 helper 改名为 `whitelistSnapshotFailureReason`、注明只处理快照；但这样仍无法区分恢复动作，长期不如扩两项。
- 测试：G0-12 选择性 `review.*` 键错 + 白名单 on → 诊断/文案**不含**“白名单配置无效”、视图 0b；G0-11/12 选择性 `curatorProvider` 键错 + 白名单 on → 8 条之外的 route 文案**不含**“不在白名单/加入白名单/白名单配置”；`read-error` 仅在全键或白名单两键抛错时出现。

## 二、低（不阻塞，建议同轮清掉）

- **L1 rows 预算估算与“已闭合”的口径对不上（R23-M3 的残余风险）**：实测 `rows=1492/1500`（余 8）、`rows/review.ts=227`、`rows/runtime.ts=147`、`rows/curator.ts=74`、`rows/merge.ts=38`、`row-kit=183`。v10 `:213` 估算“迁出 deliver 40+helpers ~30 后 ~1422，接线/runtime/curator ~1443–1453”，即 assumed 全部增量只有 **+21–31**。按当前源码逐项枚举：`rows/review.ts` 必加接线至少 ~26–34 行（imports、`readWhitelist` 闭包、`isForeground`、routeTracker 创建/observe/take、auto-delivery deps 对象与调用、view wrapper、injectNotice 适配、ackDelivery、auxQueue 新增 deps）；`rows/runtime.ts` 挂门+import ~8–13；`rows/curator.ts` gate+port wrapper ~8–12；`rows/merge.ts` 0–4；`row-kit.ts` `on?` 1–2；即 **W+O 更可能是 ~43–65**，rows 落在 ~1465–1487，**大概率超 ≤1460 自设目标**（但仍可能在 1500 硬门内）。设计给了“超 1460 再迁 helper/停下 DCR”的兜底，方向对；但兜底未点名迁什么。建议冻结前先落最小编译骨架跑一次 AST，并在正文写死兜底：若 >1460，先迁 listener+accumulator（~60 行）到 domain `auto-delivery.ts`/新 `turn-listener.ts`（或 `runDeep`），不要靠压注释/一行挤多句；G0-10 实测再签。
- **L2 `whitelistFailureReason` 的“所有调用点使用（不内联三元）”被同稿违反**：`:69` 禁止内联，`:80` 仍写 `(readError?'read-error':'config-invalid')`，`:100` 仍写 `on-invalid→(readError?'read-error':'config-invalid')`，`:114` 也内联。统一改为调用 helper（若按 M3 扩 reason，则 helper 只服务快照分支）。
- **L3 `ReviewPage`/`createReviewPorts` 的 100 行顶格没有拆分兜底**：`ReviewPage` 现 85 行，要加 degraded/readError 短路、readError/headline、反馈局部降级、重试/refresh 处理，约 +12–17 行 → 97–102，有触 `fn.max=100` 风险；`createReviewPorts` 现 98 行，加 `selection?`/`selection ?? current()`/import 约 +1–3 → 99–101。v10 只说“不超 100”，没有“超了抽 `ReviewFallback`/`ReviewFeedback`”的兜底。建议先写死可抽的两个子块，G0-10 实测；`fn.ge80 29/30` 仅 1 空位，`rows/curator.apply`（现 45 行）加 gate/port wrapper 仍 <80，但任何新函数（含 Section/controller/actions）一旦 ≥80 就用满最后 1 槽，不能再有第二个。
- **L4 COPY §2.4 表内方向冲突**：COPY `:99` 明确 `modeOn===true` 点开关关闭“仅 busy 阻止；dirty 面板也不阻止关闭”，但 `:109` 的通用行又写“面板 dirty / reviewModeDraft / busy → 禁用或阻止开关/运行位置/折叠”，`:66` 的“先保存或取消模型选择，再切换白名单模式。”也未限定方向。v10 `:133/:149` 已写“dirty 可关（on→off）”，COPY 需把 `:109` 改为“off→on 与运行位置/折叠受 dirty 阻止；on→off 仅 busy 阻止”，否则实现者按 COPY 通用行做会把“dirty 可关”做丢。
- **L5 恢复默认在 `modeOn===false` 时仍先写 `set mode=false`**：`:142` 的无条件“先 `set mode=false` 再 `unset list`”对已关模式是冗余写；若这次无关写失败，会报“关闭白名单模式失败，未清空模型白名单”而模式本来就是关的，且阻塞本可直接成功的清空。建议 `modeOn===false` 只走 `unset list`（成功文案 `已清空模型白名单。`），仅 `modeOn true/null` 先关后清。另：`on-empty + 无草稿 + modeOn true` 的“清空”确认句 `关闭白名单模式并清空模型白名单？` 在名单为空时仍说“清空”，可接受但可改成“关闭白名单模式？”；`modeOn===null` + 空名单的恢复默认同样说“清空”却无物可清，属文案小瑕。
- **L6 `completeLegacy` 的“唯一解析点”未写成委托关系；`createCuratorModelPort` 返回形状改变对 merge-aux 的 `undefined` 约定需同步**：`:105-109` 说 `readGovernanceRoute` 是唯一解析点，但 `completeLegacy(input)` 只写“按 0.78 旧路径解析 curatorProvider/curatorModel（可抛）”。应写死 `completeLegacy(input) = complete(input, readGovernanceRoute(config))`，避免文件内再抄一份默认值/非空判断（`curator-model.ts:21-22` 现内联 `'deepseek-official'/'deepseek-v4-pro'`）。另现工厂 no-llm 返回 `undefined`（`curator-model.ts:16-18`；`merge-aux.ts:20-21` 依赖它），新三方法对象若不再返回 undefined，`createMergeAuxModelPort` 必须改成 `if (!model.available()) return undefined`，`platform/commands.ts` 的旧 import/构造也要随薄壳删；`:109` 只说“merge-aux 显式 route/rows 为调用方”，建议把这句“可用性从 undefined 改判 available()”写进 G0-11，否则 merge 二次复核会在无 llm 时永不短路。
- **L7 condense 的 `#settings()` 读全量 curator 设置且放在 `readDoc` 之前**：`:116` 顺序 `available → #settings() → readDoc → gate`。现 `#settings()`= `readCuratorSettings` 读 `staleAfterDays/archiveAfterDays/minIdle...` 等全量键（`service.ts:135-146`、`settings.ts`），而 condense 只需要 `curatorReviewMaxTokens/MaxTimeoutMs`（现 `commands.ts:409-412` 只读两键）。两后果：①选择性坏键（如 `curator.staleAfterDays`）会拦住原本可用的 condense；②全键故障下 `#settings()` 先抛，`SKILL_NOT_FOUND` 不再优先于配置错误（现顺序是先 `readDoc` 后读两键）。若 gate 前只需“确保全键故障走既有失败”，可只读 condense 所需两键，或注明“#settings 用窄读 helper”；并把“技能不存在先 SKILL_NOT_FOUND”限定在配置可读时。
- **L8 `#nominate`/condense 的“allowed route 模型调用失败”未写明与 legacy 同在既有 try/catch**：`:115` 只给 `completeLegacy` 标了“在既有 try/catch 内；失败降级 NEEDS_LIVE_SESSION、确定性规则照常”，`allowed route→model.complete(input,gate.route)` 没标；`:116` 同样。源码 `#nominate` 的 try/catch 包整段模型调用+解析（`service.ts:299-321`），condense 的 try/catch 包 complete+写回（`commands.ts:413-427`）。实现时若只把 legacy 放进 catch、允许路径放外面，LLM 超时/解析失败会从 `#nominate` 抛出，破坏“确定性规则照常”；condense 也会从薄壳逃逸。请把两分支都明确为“在既有 try/catch 内”，并在 G0-11 加 allowed-route 的 LLM 抛错/空输出断言。

## 三、实锤 / 需验证 / 未验证

**实锤（本轮亲读源码/实算）**：

- 两文件 sha256 与给定一致；仓库 HEAD `7befffaa3`、rc5 HEAD `42235f12`；v10 240 行、COPY 203 行。
- M1：v10 `:26/:80/:83-87/:167` 字面；v9 `:146` 确有 `off-by-switch：既有 turnEnd（无 plan）；无白名单诊断`，v10 无此句；`service.ts:334-341` 的 turnEnd 行为；`rows/review.ts:131-170` 旧 deliver。
- M2：`contract.ts:96`（`FeedbackView` 行类型）、`:103-104`（`ReviewViewPayload`/`ReviewViewData{feedback:FeedbackView[];view}`）；`client/models/review.ts:22-28` 的 `normalizeReview` 直接读 `view.enabled/mode/lastRun`；`Review.tsx:31,37,47,67`；`routes.ts:336-347,376` 的 `feedbackViewOf` 在 `service.view()` 外；v10 `:73/:212/:226` 字面。
- M3：`service.ts:63-85` 逐键读、`:334-335` turnEnd 再读；`curator-model.ts:14-22` 构造时读 `curator.curatorProvider/curatorModel` 且内联默认；`rows/row-kit.ts:114-122` 每键 `nested`；`rows/curator.ts:38-44` 每调用建端口、`:66-74` timer 先 `readCuratorSettings`；v10 `:69/:80/:85/:92/:114/:118-126/:183-185` 字面。
- 预算实跑（`--typescript=` 等号）：`rows 1492/1500`、`shared 2659/2712`、`platform 3891/4000`、`domain 18928/30000`、`client 8192/10000`、`fn.ge80 29/30`、`fn.max 100`（`rows/review.ts apply=160`、`rows/runtime.ts apply=108`、`createReviewPorts=98`、`ReviewPage=85`、`SettingsPage=80`、`buildRunChecks=90`、`CuratorPage=90`）、`tests.maxSpec 922/1000`、`scripts 7404/8000`；rows 12 文件逐项求和=1492；`settings-ops.ts` 的 `form.mutate` 支持 `expectedRevision` 且冲突返回 false（`client/platform/context.ts:39-43`、`settings-ops.ts:14-25`）；`invalidateConfig('review')=['params','review','overview']`（`params.ts:311`）。
- V1/G06：`verify-parity.mjs:152-153` 的 `EXPECTED_REQUIREMENTS=360` + sha、`:536-540` 的 99/extra/tier 检查、`:626-640` 的 E3 44、`:659-661` 的 `f(` 计数 44/7 卡；`gates.json` G06 的 259/6/95 文案——v10 `:214` 的 V1 DCR 清单与这些硬编码对应，**未发现漏项**（V1 用 `v1(` 不进 `f(` 计数，设计已写；C2 子集 99/44/tier 不动与脚本常量修改是“C2 子集 vs 脚本总数”两件事，v10 `:214` 已并列写清）。

**需验证（实现前/实现时钉死，不能当通过）**：

- M1：`off-by-switch` 定稿后的纯函数/deliver 对照测试；`reviewEnabled=false`+on 的 turnEnd/notice/debt 行为；G0-13。
- M2：`ReviewViewData` 新标记字段的 tsc 收窄；`normalizeReview` 只在正常载荷调用；degraded 下 ReviewPage 不渲染空态；`feedbackDegraded` 在空反馈时仍显示失败句；shared 实际行数（`WhitelistView/WhitelistEnable` 是否被漏计）。
- M3：选择性 `review.*` 错、选择性 `curatorProvider/Model` 错、仅白名单两键错、全键错四组在真实 rows/ConfigPort 下的诊断与视图文案；G0-11/12 断言；新增 reason 是否进入 8 语/静态 key/诊断 plain（若扩）。
- L1：最小编译骨架后 `verify-budget` 的 rows 实测；`fn.ge80` 最终计数；`ReviewPage`/`createReviewPorts` 是否 ≤100；`SettingsPage` 是否 ≤100。
- L6：merge-aux 在无 llm/route 抛错/名单 on 下的行为（不改道、不写）；`completeLegacy` 是否仍只一处读 `curatorProvider/Model`；`rows/merge` 与 `platform/commands` 的旧工厂调用全部迁走。
- 其余 G0-1..15 全部未真机：`remote.models` fresh profile、prepend 两注册顺序/后注册 ask、root 覆盖、无 agent、durable info、routeTracker 真实 feed 事件/顺序/清理/轮中加载、`isForeground` 真实 origin/job child、ALS 并发/旧 aux 运行中开模式、自动 tick 真实 timer、`curator.view.llm/reportDegraded`、`review.view` 局部降级 DOM、保存/回读/刷新/冲突、非布尔 mode 修复、8 语 key 实计、verify-parity V1 重算 sha。

**未验证（本轮工作边界）**：未运行宿主/浏览器/安装/单测/构建/真机；未改实现、配置、插件；仅写本文件。所有“应然”是 v10/COPY 字面 + 源码推演 + AST 实测；未把上一轮“已修”当证据。

## 四、仍成立 / R23 中项与低项闭合表

| 上轮项 | 本轮核对 | 状态 |
|---|---|---|
| R23-M1 degraded 双权威/feedback 误归因 | `view.degraded` 与 `whitelist.degraded` 同源同值、feedback 不再设整页 degraded、G0-12 增 feedbackViewOf/report 注入——方向闭合；但反馈标记载体不可落地、normalizeReview/Review 收窄未写 | **部分闭合**（M2） |
| R23-M2 gate/port/off-legacy route | 判别联合 `{legacy:true}`/`{route}`/`{deny,route?}`、`complete(input,route)` 必填、`completeLegacy` 独立、condense 归域且 `#settings()` 在 gate 前、merge-aux 显式 route、rows/merge 入清单——契约自洽，无 `route?` 双约定/fail-open；余 route 读失败误标（M3 子项②）与 `completeLegacy` 委托未写死（L6） | **主体闭合** |
| R23-M3 预算两说 | rows 统一 ≤1460（删 ≤1450）、SettingsPage 统一 ≤100（删 ≤80）、给 >1460 兜底；shared 逐项 +20–32、client 850–1200、scripts、tests 均已列；但 rows 增量估算偏低（L1），100 行顶格无拆兜底（L3） | **闭合（口径）/ 估算留风险** |
| R23-M4 非布尔 mode 修复 | `modeOn` 三态；`modeOn===true→set false`、`null→隐藏开关但保留打开选择模型+恢复默认`（唯一写 false 出口）、`false→enable 校验`；恢复默认对 null 走“关闭并清空”确认、安全顺序+失败分支；保存名单后提示仍需恢复默认；旧 `state!=='off'→set false` 已删；`mode="yes"`×名单/面板/恢复默认入测试 | **闭合**（余 L5 冗余写/空名单文案） |
| R23-M5 op×reason 两轨/read-error 误句 | 8 条完整句写死在 v10 `:118-126` 与 COPY `§6`；read-error 无“不在白名单/加入白名单”；诊断 plain 同源；`llm.message` 唯一载体、`run().message` 并入、`summaryOf` 不承担、report/ResultCard/上次结果/`curator report` 链路齐；G0-11 8 组断言 | **闭合**（余 M3 的 route 读失败归因） |
| R23-L1 纯函数/编排对齐 | 纯函数 `foreground` 调到 `reviewEnabled` 前、与 deliver 先判前台一致；非前台静默无诊断；但 `off-by-switch` 分支被重写丢掉 | **回归为 M1** |
| R23-L2 helper 统一 | `:69` 要求不内联，`:80/:100/:114` 仍内联 | **未闭合（低）** |
| R23-L3 attach 先检查 | `:98` 先检查 `ctx.on/ctx.effect` 存在再 `effect(() => on(...,{prepend}))`，缺失/失败→诊断+抛 Error、runtime 不 provide、memory/skill 不挂载；`RowContext` 已有 `effect?`，只需补 `on?` | **闭合** |
| R23-L4 readError 面板重试 | `:134` 与 COPY `:46-47` 统一“只关闭/取消（不写）或重试；重试成功→关面板、丢草稿、`已重新读取配置；未保存的修改已丢弃。`”；重试仍失败的提示未单独给（沿用当前 readError 文案可接受） | **基本闭合** |
| R23-L5 busy/dirty 句 | `:140` busy→`正在保存，请稍候。`、dirty→`先保存或取消模型选择，再恢复默认。` 分开；COPY `:53/:68` 一致 | **闭合**（但 COPY `:109` 通用行与 `:99` 冲突，见 L4） |
| R23-L6 key 数/版本引用 | COPY 头 v10、100–130 key、正文无旧版号/重复轮次残留 | **闭合** |
| R23-L7 fn.ge80/ReviewPage/createReviewPorts 余量 | 声明“新函数全部 <80”“三函数不超 100”“G0-10 实测”；未给超 100 的拆分兜底（L3） | **部分闭合** |
| R23-L8 merge-aux 归属 | `:109` 显式 route+rows/merge 入文件清单；余 `available()` 语义迁移（L6） | **闭合（余 L6）** |
| R23-L9 curator.view report 失败静默 | `reportDegraded`+“上次整理结果读取失败，暂时无法显示。”+不返回 llm；G0-11 注入 | **闭合** |
| R23-L10 verify-parity 改动点 | `:214` 显式列 360→362、sha、G06 259→261/6/95、E3 46、PARAM_CATALOG 101、360/99/44 硬编码修改；与 `verify-parity.mjs` 实际检查点对应 | **闭合** |
| R23-L11 refreshFailure 边界 | Section 视 `viewStatus='error'` 走 0b/重试、不把旧缓存当实时；`degraded` 优先；ReviewPage 保留旧内容+banner（非 readError/degraded）——`refreshFailure` 下 ReviewPage 仍显示旧白名单标题属“有 banner 的旧读数”，与“Section 冻结、ReviewPage 只读旧值”边界基本写清；建议 G0-7 顺带断言 ReviewPage 的旧 headline 带 banner 可见 | **基本闭合** |
| 单一 snapshot/readWhitelist/evaluateEnable/modeOn | 五态、坏条目保留、off 不因名单坏拒绝、helper 方向成立；`evaluateEnable` 对非布尔 mode 经 `state on-invalid`→invalid 正确 | **成立** |
| 写门/ALS/pinned/UNKNOWN | 仅 memory/skill_manage、只读三动作、extract/feedback/pin/unpin 属写、pinned>lastUsed>requestHeader、current/pending 不参与、off 哨兵忽略、旧 aux 后开模式 ALS=UNKNOWN→model-unknown；无 fail-open 发现 | **成立** |
| curator/condense 顺序与显式路由 | available 先于 gate、gate 强制、deny 不调模型/不写、condense 薄壳；`#settings()` 全键失败不宣称 skip；确定性规则照常；merge 不管 | **成立**（余 M3/L6/L7/L8） |
| 长期边界/发布 | 文件/shell/外部同步旁路、review 行缺失→off（G0-9 待验）、side/rewind 前台、子代理/job child 静默、not-foreground 无 lastSkip、diagnostics 200 条不持久、C2 冻结/V1 显式 DCR、真实模型发布硬门（不可 mock）、同 tag/registry fresh 新装、G0-5 默认治理路由不可见则停下升版——均显式且未发现“可后置”软化 | **成立**（G0-9 的“行未激活=配置读 undefined”需真机确认：若禁用 review 行后配置条目仍存留，写门会按旧值 on 且无 UI 可关；G0-9 必须覆盖“禁用行但保留配置”的实际 host 行为） |

## 五、替代方案 / 推荐

1. **交付层不要再靠同名 reason 隐式表达分支**：`evaluateDelivery` 返回 `{kind:'legacy'|'off-by-switch'|'skip'|'allow'}`，其中 `off-by-switch` 与 `legacy` 共用“既有 turnEnd”执行器、但保留原因字段供测试；`skip` 的 reason 用封闭 union，且 `:86` 的“其他 reason”写成对 `SkipReason` 的穷举。这样 `reviewEnabled=false` 与弱轮/非前台在类型层就不可能走错分支。
2. **故障域与 reason 一一对应**：白名单快照（readWhitelist）、复核设置（review.settings）、治理路由（readGovernanceRoute）是三个独立读取权威，各自失败用各自 reason+文案+恢复动作；视图只暴露 `whitelist.readError/degraded`（服务端判别式），诊断只按产生它的读取点归类。不要用一个 `config-invalid/read-error` 覆盖多个故障域。
3. **局部降级用“外层容器字段”而非数组元素**：`feedbackDegraded?: true` 或 `feedback: {items, degraded}`，二选一；不选 `FeedbackView.degraded`。ReviewPage 的降级短路做成 `ReviewDegradedView` 小组件（挂 `reviewHeadline` + `重试`），既闭合 M2 又给 ReviewPage ≤100 留出拆分余地；`normalizeReview` 只接受正常载荷，`ReviewViewData` 用 `degraded` 判别收窄。
4. **先量后签 rows**：Slice 1 最先落 `shared/model-whitelist.ts` + contract 类型 + rows 最小编译骨架（空壳 gate/auto-delivery/routeTracker + view wrapper）跑 AST；若 rows >1460 立即执行“迁 listener/accumulator 或 runDeep”的兜底，而不是把注释压掉。预算表把 `W+O` 逐文件列出（review.ts/runtime.ts/curator.ts/merge.ts/row-kit.ts 各给行数），比一个总区间更可验收。
5. **不推荐**：给 `FeedbackView` 每项加 `degraded` 然后靠“有元素才有标记”碰运气；把 `reviewEnabled=false` 当 skip 处理；让 `read-error` 既指白名单又指 route 再靠文案含糊；把 `completeLegacy` 写成第二份 `curatorProvider/Model` 解析；在 `modeOn===false` 的恢复默认里先写 `mode=false` 再清名单；把 `#settings()` 全量读取塞进只读两键的 condense 却不写后果。

## 六、必须修清单（阻塞项）

1. **M1**：v10 `:80` 的 `off-by-switch` 必须与 `skip` 分开并在 `:83-87` 给出显式分支：**既有 `review.turnEnd` 原样、无白名单诊断、不清理为 skip、不写 `model-whitelist-skip`**；`skip` 的“其他 reason”改为枚举；`off-by-switch` vs `review-disabled` 二名/两路径写进 `:167` 对照；测试覆盖停用×（强/弱/非前台）的 turnEnd/notice/debt/诊断。G0-13 加组。
2. **M2**：定义可落地的局部反馈降级字段（`feedbackDegraded?: true` 或 `feedback:{items,degraded}`，二选一，删 `FeedbackView.degraded`/`feedback.degraded` 歧义）；`ReviewViewPayload` 明写正常载荷含 `whitelist?:WhitelistView`、降级载荷不含既有字段，`WhitelistView/WhitelistEnable` 入 shared；`client/models/review.ts` 入 `:212` 文件清单，`normalizeReview` 只接正常载荷，ReviewPage 先判 `degraded/readError` 再 normalize、反馈降级不显示空态；G0-12 加 DOM/tsc 断言。
3. **M3**：拆开三类读失败 reason/文案：白名单快照 `read-error/config-invalid`、复核设置 `settings-read-error`、治理路由 `route-unreadable`（或等价）；自动/aux 的 `review.settings()` 抛错不再经 `whitelistFailureReason` 报“白名单配置无效”；curator gate 的 `readGovernanceRoute` 抛错不再报“无法读取白名单配置”，8 条 op×reason 之外补 route 两条（nominate/condense），诊断 plain 同源；`read-error` 仅保留给 `snapshot.readError`；G0-11/12 四组故障注入断言文案/诊断不含错误归因。

（L1–L8 建议随 v11 一并清掉；其中 L1/L3 的 AST 实测是 Slice 1 第一件事，L4 的 COPY 冲突需在文案定稿层改，L6/L7/L8 是契约措辞补全。M1–M3 清掉后本透镜才可转 `pass`/`pass-with-nits`；当前不能放行实现。）
