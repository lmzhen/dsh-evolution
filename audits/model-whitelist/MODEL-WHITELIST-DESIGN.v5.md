# 模型白名单模式（Model Whitelist）设计 v5（第三轮评审后修订；第四轮候选）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅在**前台会话**按轮次实际使用模型命中白名单时，自动复核（技能总结 / 记忆保存）才运行；名单外模型不能**通过插件写入工具**修改技能或记忆；白名单只允许「插件内辅助」；开关与多选模型白名单在设置页；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，设计基线 HEAD `0f1257a09`（v2 头部曾误写旧 `1f906523c`；v3 起更正）；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审：v1 三透镜（`reviews/round-1/`）→ v2 用户五条确认冻结（sha256 `749b8ae6…0965`）→ 第二轮 R4/R5/R6（`reviews/round-2/`、`REVIEW-ROUND-2.md`）→ v3（`2d490066…`）→ v4 长期最优修订（`61f9ac1f…`）→ 第三轮 R7/R8/R9（`reviews/round-3/`、`REVIEW-ROUND-3.md`）→ **本 v5**（第三轮全部高/中阻塞修复；第四轮全独立评审候选）。
- 状态：仅设计，无实现代码、未发布；配套 `COPY-DECK.md`（中文母稿 + 8 语清单，v5 同步）。实现前按 §8 过 G0。
- 长期标准（用户 2026-12-25）：所有取舍以**长期最优、项目不屎山化**为准；评审循环直到三位独立评审者均给出通过意见（§10）。

## 0. 修订史与用户确认

### 0.1 用户确认（硬约束）

1. 空列表阻止开启；模式关闭时可先配置名单。
2. 第一版不做搜索框（按提供方分组多选）；不做筛选/全选/清空全部/硬上限。
3. 运行位置采用「阻止 + 提示，不自动改写」：白名单只支持「插件内辅助」；关闭白名单不自动回滚 reviewMode；手工 inject+白名单如实显示实际值+警告+「改为插件内辅助」；不自动改写。
4. 白名单放「会话回顾」卡最下面独立子节；不新增第 8 卡/新 row/新模块；review 行缺失时功能随该模块关闭（标准 all/host 恒含该行）。
5. 允许名单外模型只读/搜索技能及读记忆视图，仍写 usage/read-evidence 统计；不算修改内容；白名单只阻止自动复核与 `memory`/`skill_manage` 写入。

### 0.2 v2→v3→v4 已采纳摘要

- v3（二轮）：aux 全量 ALS + UNKNOWN；aux 入口 live 复检 reviewEnabled/reviewMode/无 pinned/名单；curator 自动 LLM 提名门；写门挂 `rows/runtime.ts`；platform 只采集 + domain 单入口；卡级 `ModelWhitelistSection`；C2 冻结 + V1 桶（不改写旧 99）；`lastSkip` 砍；范围改「通过插件工具」+ 文件/shell/外部同步边界；completed-only、非 completed 原 turnEnd；配置读取异常 on+invalid；ReviewPage 优先级；COPY-DECK。
- v4（长期最优）：配置叶子宽松 schema + domain 单一校验权威；readError 优先/不 catch→off；恢复默认不依赖多 op 原子；模型可见路径双语；`settings-actions.ts`；reviewEnabled 严格 `=== false`；长期不变量。

### 0.3 第三轮（v5）修复清单（全部阻塞项）

1. **off 必须走 legacy（R7-H1）**：`evaluateDelivery` 第一分支 `snapshot.state==='off'` → `{kind:'legacy'}`：不看 reviewMode/foreground/routes/started/名单、不记白名单诊断；调现有 `review.turnEnd`；aux **不带 pinned**（旧 `agent.model.current()`）；off+inject/off+空或坏名单/off+轮中加载均与 0.78.0 完全一致。on+readError/非布尔不得 legacy。补全矩阵测试。
2. **单一快照权威（R8-H1/M3）**：domain `readWhitelist(reader)` 一次读/解析出封闭 `WhitelistSnapshot {state:'off'|'on-empty'|'on-invalid'|'on', models, count, invalidCount, readError?}`；`evaluateDelivery`/`evaluateToolGate`/`evaluateGovernanceRoute`/aux 入口/`whitelistView` 都只消费 snapshot；platform 不读白名单配置、不维护受管工具名单；client 不解析配置，只消费 `review.view.whitelist`（`{state,count,invalidCount,models,reviewMode}`）；受管工具与只读 action 集只在 domain。
3. **review.view.whitelist 状态完整（R8-H1）**：加 `state`（off/on-empty/on-invalid/on）、`invalidCount`、`models`（合法归一化路由）；`count=length(models)`；复核页/Section 只用 state，不再出现“非法但显示正常/空但显示正常”；旧宿主无 `whitelist` 字段 → 不渲染白名单 note/Section（同版发布保证字段存在；可选兼容）。
4. **rows 预算真实闭合（R8-M1）**：把 **completed-turn 自动交付编排整体**迁 `domain/review/auto-delivery.ts`（原 `deliver` 40 行 + 判定/清理/通知/队列交互），再迁 `recordOf`/`messageTextChars`/`emptyTurn`/`turn-route`；`rows/review.ts` 只留接线/订阅/转发（约省 50 行）；目标 rows **≤1470**（含 runtime +4~8、curator 接线 +2~4）；AST 实测，不再用“净增 10–12”凑账。
5. **curator 门进 domain `#nominate`（R7-M1/R8-M2/M5）**：放弃在 rows/curator 删/换 model 端口（自动 tick、手动 `curator run`、工作台 `curator.run`、`/evolution condense` 共用唯一 service/端口；缺端口会误导为 `NEEDS_LIVE_SESSION`）。在 domain `CuratorService` 的 `#nominate` 前加显式 `nominationGate`（deps 可注入）；命中返回 `llm.status='skipped'`、`code='MODEL_WHITELIST'` + 诊断 + 工作台/命令可见“因白名单跳过模型挑选”，**不调治理模型**；确定性规则照旧。**所有由治理模型挑选/改写的 curator 步骤（自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense`）都过治理路由白名单判定**（用户只明示豁免 merge 命令；用户动作如 `/graph edit`、skill undo/restore/pin/unpin 不经模型，不拦）；治理路由默认值只从 `platform/curator-model.ts` 一处取（不重写默认值）；G0-11 四判据+手动路径。
6. **四类配置场景定义（R8-M4）**：① review 行活跃+可读+mode 字面 false/undefined → `off`（放行/legacy）；② 活跃+mode true+合法非空 → `on`；③ 活跃+mode true+空 → `on-empty`，坏值/非布尔 → `on-invalid`；④ 读取抛错（config port 不可用/异常）→ `on-invalid`（fail-closed，拒绝写/跳过自动；即使 mode 未知）；⑤ review 行/模块未激活 → 读返回 undefined → `off`（功能随模块关闭，UI 不显示；外部边界，G0-9 留证）。写门跨行**只读** review 配置（runtime 行读），不复制、不双写；G0-9 分别断言。
7. **前台会话定义（R9-M6）**：自动复核白名单只在**前台会话**生效：`session.header?.origin !== 'subagent'` 且 `!isJobChildSession(sessionId)`；`side`/`rewind` 等用户可见顶层会话视为前台（写文档）；子代理/job child 在模式 on 时 completed 轮不自动复核（skip `not-foreground`）；写门仍对所有会话按各自真实模型/ALS 生效（job child 另有只读保护；子代理弱写被拒、强模型允许）。off 时保留现有行为；G0-8 验 origin/job 活跃窗口。
8. **前台/自动交付与 notice/债务边界**：非 completed 轮永远走现有 `turnEnd`；completed 轮 skip 不调 turnEnd（不结算既有 notice window、不合并 pending/aborted debt、不增 completion；留待下一次允许强轮或关闭后的原逻辑；重启状态不变）；`reviewEnabled===false` 在 foreground/inject/route 之前判（只调用现有 turnEnd，无 plan）；补充 `started=false`/轮中加载/子代理/混合/旧 aux 运行中开模式/模式下切 inject 等测试。
9. **aux 入口体检与 ack 语义（R7-L1/L2/L3）**：`deliverAuxReview` 读取 `review.settings()`/`readWhitelist` 抛错 → 不吞：`config-invalid` skip、`ackDelivery(false)`、诊断、不调 LLM/不通知；aux-queue 外层 catch 记录诊断而非静默；`ackDelivery(false)` 对 aux：cadence 债务保留（下次允许强轮再排）、completion one-shot 才回滚；矩阵/测试写明。
10. **写门装配失败必须显式（R7-L3）**：`attachModelPolicyGate` 不得在 `ctx.on` 缺失时静默返回空 disposer；需要 `ctx.on`（root）且注册成功，否则记录 `model-whitelist.attach-failed` 诊断并抛错/使 runtime apply 失败（runtime 是 memory/skill 行的依赖；失败→工具无 `evolution` 服务，不会出现“看似启用实际无门”）；挂门在 `ctx.provide('evolution', host)` 之前或失败回滚；`RowContext` 补可选 `on/effect` 结构；`createPorts` 4 参同步；G0-3/G0-9 断言监听器真实生效。
11. **ReviewPage 页头单一来源（R9-M2）**：`client/models/review-whitelist.ts` 的 `reviewHeadline({enabled, whitelist})` 返回 `{note, detail?}`，`ReviewPage` 的 `headNote` 与可选 detail **只用它**（删除独立 `ReviewWhitelistNote`/避免两处状态）；Section 状态句也用同一优先级纯函数（输入 state/reviewEnabled/reviewMode）；不再出现页头“已开启”与 note“已暂停”矛盾。
12. **承诺口径统一（R9-M1/M10）**：用户文案一律「名单外模型**尝试通过插件工具**改技能/记忆会被拒绝」；invalid 警告限定「白名单模式已开启」；模式关闭时坏名单只显示中性修复提示、不声称拒绝；复核页只显示静态状态（无“最近记录”）；诊断页聚合记录（带时间/白话/原文），不承诺“工作台可见最近拒绝”；模型收到工具错误，界面不保证模型会转述；`feedback/pin/unpin` 属写。
13. **诊断按 reason / tool 精确（R9-M3）**：`tool-denied` 白话按 detail.reason 分支（not-allowed/empty-list/config-invalid/model-unknown/read-error），不一律说“不在白名单”；`skill_manage` 写动作统一显示 `技能写操作（{action}）`（含 feedback/pin/unpin）；curator 白话不用“治理模型”，改「负责挑选的模型」；AREA_PLAIN 新增 `review`→`复核`、`model-whitelist`→`白名单`；动态 `t(var)` 的每个 key 列入 COPY-DECK，并用静态 key 清单测试覆盖 8 语（不再依赖 i18n 只扫字面量）。
14. **多选面板状态补齐（R9-M4）**：已选条目分三组（按目录代际/保存态）：①已保存且目录可见；②已保存但当前无法核对（provider 在 failures / 目录未加载 / 整体失败）或 ready 后找不到；③**本次草稿新增**但当前目录找不到（未保存，可能是刷新/部分失败导致）——不与“已保存”混显；“已选 N”=`draft` 总数；`dirty = invalidCount>0 || draft != saved 合法集`；坏条目不在草稿，`invalidCount>0` 时保存可用于规范化修复（即使勾选没变）；Provider failures 的已保存条目有专属分组/「暂时无法核对」标签且可取消勾选；`failures` 汇总底部。
15. **恢复默认/草稿/运行位置闭环（R9-M5/M8/R7-L4）**：重置任何非空名单都先内联确认（模式开：「关闭白名单模式并清空模型白名单？」；模式关：「清空模型白名单？」）；模式开时安全顺序：先 `set mode=false`（失败→中止、无变化、文案「关闭白名单模式失败，未清空模型白名单。请重试。」），成功后 `unset list`（失败→mode off+名单保留+「已关闭白名单模式，但清空模型白名单失败；请重试。」）；不依赖多 op 原子。`saveReviewModeAction` 被白名单拒绝时：**清除 reviewMode 草稿**、控件回到实际存储值、alert 说明并保留原值（不显示假 inject 草稿）；`reviewModeDraft` 提示专用「先保存或取消运行位置修改，再切换白名单模式。」；模式开+手工 inject 时「改为插件内辅助」成功/失败内联反馈文案。
16. **术语一次收敛（R9-M7）**：`reviewEnabled` 用户 label 从「启用自动检查」改为「启用自动复核」（8 语同步），hint 改为「启用后按检查间隔或完成条件自动复核；关闭后不会自动总结技能或保存记忆。」；全篇用户可见统一「自动复核」；`reviewMode` hint 去 inject 内部词；「自动整理」只指 curator；COPY-DECK/param-copy/pages 一次改齐。
17. **8 语与动态 key（R9-M9）**：COPY-DECK 精确统计（约 55–65 条中文 key，含 2 字段 label/hint、面板/状态/告警/复核页/诊断映射/动态 AREA_PLAIN 与 plainReason/toolText）；新增 catalog（`client/i18n/catalog/whitelist.ts` 或 pages 块）按 key 逐条 8 语；**新增测试**：所有 `t('…')` 字面量 + 所有动态映射值/AREA_PLAIN 值均在 8 语表中非空、非 zh/ja 不含中文、占位符一致；母语审校与 390 de/ru 截图列入验收；client 预算上调估计 700–1000。
18. **复核/Section 状态优先级与 inject 警告（R9-M11）**：优先级（页头、Section、诊断一致）：名单 invalid/empty（模式开）> `reviewEnabled=false` > inject（仅模式开且 enabled）> 正常/关闭；inject 警告明确「自动复核不会运行；名单外模型通过插件写技能/记忆仍会被拒绝」；disabled 状态明确仍拦写；正常状态含 N；模式关+坏名单：中性修复提示、不声称生效。
19. **文案与可发现性细则（R9 低项）**：更多说明去内部词/先总后例外（整理说明改写）；chips `前 3 个 + 还有 {m} 个`；恢复默认确认；非法修复 `dirty` 规则；dirty 二次确认默认焦点「继续编辑」、Esc 回面板、关闭后焦点回触发按钮；「改为插件内辅助」反馈；部分失败/草稿新增不可见/恢复失败文案；暗色/读屏/桌面列未验证；同版/同 tag host+UI 绑定与真实模型证据写入发布门；旧宿主无 `whitelist` 字段不渲染 note/Section。
20. **边界/文档**：diagnostics 内存 200 条不持久（auto skip 重启无痕）；route tracker 仅观测所有会话但 bounded TTL/cap、turn-end 必清理、`take` 同步快照（复用 TTL store）；`review` 模块未激活→off/功能随模块；文件/shell/外部同步旁路；G0-12/G0-13/G0-14；v4 残留旧标记清理。

## 1. 范围、不变量与边界

### 1.1 一句话机制

**自动复核**：仅前台会话的 completed 轮；统计该轮所有实际提交的 `assistant/message.source` 路由；全部在白名单才触发，由最后路由 P 执行 aux；名单外/未知/混合/子代理/job child 不触发、不记债务、不通知。**写入**：`memory`/`skill_manage` 写调用在 root `tools/pre-execute` 被拦；调用归属模型（aux 内 pinned/UNKNOWN，否则最新已记录请求模型）不允许→拒绝并给可行动错误。**curator**：所有让治理模型挑选/改写的 curator 步骤先核对治理路由；不在名单→跳过模型步骤（确定性规则照常；merge 命令不管）。**默认关闭**；关闭时与 0.78.0 完全一致。

### 1.2 不变量

- **I1 关闭无副作用**：`readWhitelist` 得 `off` → `evaluateDelivery` 第一分支 `legacy`：不看 routes/started/foreground/reviewMode/名单、不记白名单诊断、调现有 `turnEnd`、aux 不带 pinned；写门 allow；curator 不门控；全部原行为。`reviewEnabled=false` 与 off 不同（见 I2）。
- **I2 强轮次才自动复盘**：仅 completed 前台轮、snapshot.state='on'、所有 assistant 路由非空且在白名单内 → allow，pinned=last；否则不调 `turnEnd`、不增/耗债务、不改 completion、不通知，记诊断。非 completed 轮一律走现有 `turnEnd`。`reviewEnabled===false` 不触发（走现有 turnEnd，无白名单诊断）。
- **I3 谁执行谁受限**：aux 由 pinned P 或 `UNKNOWN` 执行；工具调用归属：aux 内 ALS（pinned/UNKNOWN），其他为投影 `lastUsed` → `requestHeader()`；不用 `current()`/pending。`UNKNOWN` 在模式 on 时 deny `model-unknown`、off 时忽略。
- **I4 写入失败不落盘**：pre-execute deny 早于 approval/confirm/body；被拒不产生 DB/file 写入；threat/budget/approval/保护顺序不变。
- **I5 fail-closed 定义（四场景）**：① 读成功且 mode 字面 false/undefined → `off`；② mode true+合法非空 → `on`；③ mode true+空 → `on-empty`，坏值/非布尔或 `readError` → `on-invalid`；④ 活跃但读取抛错 → `on-invalid`（拒绝写/跳过）；review 行/模块未激活 → 读返回 undefined → `off`（白名单 UI/配置/自动复核随模块关闭；G0-9 留证；发布说明写明）。仅前两类放行；不宣称“所有情况无条件 fail-closed”。
- **I6 边界**：工作台/路由/用户动作（`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete` 等不经模型的用户操作）、审批/拒绝、迁移、merge 命令不拦；curator 的**所有模型挑选/改写步骤**（自动 tick、手动 `curator run`、工作台 `curator.run`、`/evolution condense`）过治理路由白名单门（确定性规则照常）；`skill`/`skill_search`/`skill_manage inspect|list|review`/`memory` 视图/注入不拦，仍写 usage/read-evidence（不改内容）；`feedback`/`pin`/`unpin` 属写会被拒。手动 `/evolution review|learn` 由当前模型执行，弱模型写被拒；`--deep`/nominate job prompt 只读，job child 工具面 G0-8 确认。
- **I7 配置不丢**：目录/刷新/失败/只读/冲突/面板取消不自动改/清名单；只有显式保存移除或确认恢复默认才清；坏条目保留原值直到显式修复保存；目录失败仍可移除已保存项。
- **I8 不自动跨字段写、不新增 row/card/route/error code、不改平台；不双写/不跨行复制配置（写门跨行只读 review 配置）；client 不重写 domain 规则（只消费 view/state）。**

### 1.3 边界（写入 UI 更多说明、COPY-DECK、docs/发布记录）

- 白名单 = **自动复核 + 通过插件写入工具（memory/skill_manage）+ curator 的模型挑选/改写步骤**；**不拦** shell/文件编辑/run_code 直接改物化技能/记忆文件或 DB、外部编辑经 external sync 导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；不改平台文件/沙箱权限；文案只用「通过插件工具」限定，不写绝对句。
- 只读/搜索不拦；usage/read-evidence 仍记（`skills.usage.enabled` 开启时）；`feedback` 属写。
- 前台定义：`session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；`side`/`rewind` 视为用户可见前台（写文档）；子代理/job child 不触发白名单自动复核（off 时保留现有行为）；写门对所有会话按自身模型生效（job child 只读；子代理弱写拒/强允）。G0-8 验 job 活跃窗口/子代理 origin。
- curator：自动/手动模型挑选都过治理路由门；确定性规则照常；merge 命令不管；用户非模型动作不拦；`/evolution condense` 若被跳过，命令/工作台明确显示「因白名单跳过模型挑选」及诊断（不显示成模型不可用）；G0-11。
- review 模块未激活/配置不可读 → off/功能随模块关闭；标准 all/host 恒含；read 抛错 → on-invalid（与 absent 区分）；G0-9。
- `reviewEnabled=false`+白名单 on：自动复核停用，写门/curator 模型门仍按快照生效；复核页/Section 说明。
- diagnostics 为进程内 200 条环形（不持久）；重启后跳过/拒绝历史清空；文档写明；不做 `lastSkip` 展示。
- 真实模型/桌面/8 语母语/390/暗色/读屏未验；发布门槛见 §8。

## 2. 源码事实（v5 补充）

- 既有：`assistant/message.source` 每步工具批前（`agent.ts:548-575`、`message.ts:192-195`）；失败重试仅 attempt；`request/header` 仅变化时（`agent.ts:125,657-673`）；`sessionProjections.lastUsed`（`model-selection.ts:73-91`、`session-projection/index.ts:561-579`）；`requestHeader()`（`session.ts:189`）；`tools/pre-execute`/deny/info/顺序（`tools/src/events.ts:18`、`contracts.ts:249-330,473-485`、`pipeline.ts:312-340`）；`review.settings()` 已归一 reviewEnabled/reviewMode（`domain/review/service.ts:52-55,66-67`）；`ackDelivery(false)` 仅回滚 completion one-shot（`service.ts:310-324`；aux cadence 债务保留，`:467-473,516`）；`TurnAccumulatorStore`/TTL；`liveConfigPort` 行 entry 缺席返回 undefined、抛错才异常（`row-kit.ts:110-122`）；`ctx.on` 缺失 `attachToolEvents` 静默返回空 disposer（`tool-events.ts:363-366`），写门不得照抄；`RowContext` 未声明 on（`row-kit.ts:18-23`）。
- curator：`CuratorService` 单实例/单 model 端口被自动 tick、`/evolution curator run`、工作台 `curator.run`、`/evolution condense` 共用（`rows/curator.ts:38-44,66-75`、`commands.ts:304-306,402-406`、`routes.ts:499`、`service.ts:286-300,376-390`）；缺端口/抛错转 `llm.status='unavailable', code='NEEDS_LIVE_SESSION'`；治理路由默认值在 `platform/curator-model.ts:21-25`。
- 前台/来源：`SessionOrigin='subagent'|'side'|'rewind'`（`core/session/src/types.ts:133,154`）；`isJobChildSession` 进程内 active map（`jobs/active-children.ts:15`）；写工具用 `header.origin === 'subagent'` + `isJobChildSession` 判 origin（`rows/memory.ts:221-223`、`rows/skill-authoring.ts:142,218`）。
- 现有 ReviewPage：`Review.tsx:31-37` `headNote` 只读 `model.enabled`（必须换单一 `reviewHeadline`）；`diagnostics.ts:174,179` 动态 `t(AREA_PLAIN[...])`（需静态 key 测试）；诊断 `InMemoryDiagnostics` 200 条（`ports.ts:32-55`）；`ReviewPage` 85 行；`buildRunChecks` 90；`createReviewPorts` 98/100；`SettingsPage` 80；rows `review.ts` 227 非空行；实测 rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 29/30、tests.maxSpec 922/1000、scripts 7404/8000。
- 配置：`reviewConfig`/`runtimeConfig`；`liveConfigPort` 以 `<row>.<field>` 读；C2 99/44/360/14-39-44-2（`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661`）；对象数组/loose `.volatile()` 仍 G0-6。

## 3. 核心设计

### 3.1 配置与唯一快照（domain `model-whitelist/model.ts` + `policy.ts`）

- 字段追加 `reviewConfig` 末尾（volatile）：`review.modelWhitelistMode` 宽松叶子 `z.any().default(false).volatile()`；`review.modelWhitelist` 宽松数组 `z.array(z.unknown()).default([]).volatile()`（G0-6 验证投影；若平台要求类型化叶子则用覆盖合法 JSON 标量/数组的 union，仍不让坏值拒载 row）。
- **`readWhitelist(reader: {get(key:string):unknown})`**（唯一读取/解析入口，捕获异常）：
  - 成功读取：`mode = get('review.modelWhitelistMode')`，`list = get('review.modelWhitelist')`。
  - `readError`（任一 get 抛错）→ `{state:'on-invalid', models:[], count:0, invalidCount:1, readError:true}`。
  - `mode` 字面 `false|undefined` → `{state:'off', models: normalizeValid(list), count, invalidCount}`（off 时保留可解析合法项计数供 UI 修复提示；不因 list 坏而拒绝/拦截）。`mode` 字面 `true` → 继续；其他类型 → on-invalid。
  - `list`：undefined → []；数组 → 逐项校验 `{provider,model}` 均非空字符串（trim；忽略多余字段/未知字段），保序去重（`provider\0model`）；有任何非法条目 → `on-invalid`，`models`=合法子集，`invalidCount`=坏条目数；非数组 → on-invalid invalidCount=1。
  - mode true+合法非空 → `on`；mode true+空 → `on-empty`。
  - 返回类型 `WhitelistSnapshot { state; models: readonly ModelRoute[]; count: number; invalidCount: number; readError?: true }`。
- **所有规则只在这里**：`evaluateDelivery(snapshot, ctx)`、`evaluateToolGate(snapshot, call)`、`evaluateGovernanceRoute(snapshot, governanceRoute)`、`whitelistView(snapshot, reviewMode)`；aux 入口直接读 snapshot；无第二处 mode/list 解析；client 不解析配置。
- 配置在线生效；写入只经 review 行 configForms 用户层；默认不写 patch；关闭/恢复失败不删名单；`E3_DEFAULTS.review` 补两默认；两字段在 `reviewConfig` 末尾与 `PARAM_CARDS` 顺序一致（G0-6/G0-10）。

### 3.2 轮次捕获与自动交付（domain `model-whitelist/turn.ts` + `review/turn-accumulator.ts` + `review/auto-delivery.ts`；rows 只接线）

- **路由记录**：所有会话（含非 audited，避免轮中状态变化丢失；受 cap/TTL 限制；复用/同型 `TurnAccumulatorStore`）在 `attachToolEvents` listener `normalizeSessionFeedEvent` 之后、`sessionAudited` 早退前喂 `routeTracker.observe(sessionId, normalized)`：`turn-start` 建 `{started:true,routes:[],last}`；`assistant-message` 取 `data.message.source`（`kind==='model'`、provider/model 非空）保序去重、更新 last；无记录→`started:false` 并累计；`turn-end` 同步 `take` 并删除（无论是否 audited/turn 是否 completed）；TTL/cap 清理；不新增 raw 字面量；`tool-events` 不改。
- **前台判定**：`foreground = session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`（rows/auto-delivery 注入 `isForeground` 回调；`review` listener 有 session 对象；G0-8 验 job child 活跃窗口/子代理 origin；side/rewind 视为前台）。
- **`evaluateDelivery(snapshot, {started,routes,last,foreground,reviewEnabled,reviewMode})`** 顺序：
  1. `snapshot.state==='off'` → `{kind:'legacy'}`（不看任何其它字段、不记诊断）。
  2. `reviewEnabled === false`（`review.settings()` 归一值）→ `{kind:'off-by-switch'}`（现行为 turnEnd 无 plan；无白名单诊断）。
  3. `foreground !== true` → `{kind:'skip', reason:'not-foreground'}`。
  4. `reviewMode === 'inject'` → `{kind:'skip', reason:'requires-aux'}`。
  5. `started !== true || routes.length===0 || !last` → `model-unknown`。
  6. `snapshot.state==='on-invalid'` → `config-invalid`；`on-empty` → `empty-list`；任一 route 不在 snapshot.models → `not-allowed`；否则 `{kind:'allow', pinned:last}`。
  - 只有 snapshot.state==='on' 才可能 allow；on-invalid/on-empty 永不 allow。
- **`auto-delivery.ts`（domain）**：`deliverCompletedTurn(deps, {sessionId, session, reasonKind, messages, routes})`：
  - 只对 `reasonKind==='completed'` 调 `evaluateDelivery`；非 completed：直接调用既有 `review.turnEnd` 并返回（不改 notice/aborted/pending debt；不记白名单诊断）。
  - `legacy`：既有 `review.turnEnd`；aux plan → `auxQueue.push(..., model: undefined)`（无 pinned；旧 `agent.model.current()`）；不读名单、不记诊断；完全 0.78 行为。
  - `off-by-switch`：既有 `review.turnEnd`（无 plan）；无白名单诊断。
  - `skip`：记录 `review.model-whitelist-skip`（`{reason,models: snapshot.models or [], allowed: model routes}` 安全截断）；清理本轮消息 accumulator/route；**不调用 `review.turnEnd`**；return。语义：completed 弱轮/非前台轮跳过时不结算既有 inject notice window（留待下一次允许强轮或关闭后的原逻辑）、不合并 pending/aborted debt、不增 completion；重启保持；测试锁定（R4/R5 已接受边界；矩阵 §3.7）。
  - `allow`：`review.turnEnd`；plan aux → `auxQueue.push(..., model: pinned)`；plan inject 且快照仍非 off（turnEnd 前后被切 inject 的竞态）→ 不注入、`ackDelivery(sessionId, plan, false)`、记 `requires-aux`、return；若快照已 off（模式已关）→ 按现有逻辑（模式已关不拦）。
- **审阅/重构**：`rows/review.ts` 只保留：创建 store/queue、`attachToolEvents` listener（normalize→routeTracker.observe→sessionAudited 早退→消息 accumulator→turn-end 调 `deliverCompletedTurn`→清理）、`auxQueue` 创建（deps 加 `readWhitelist: () => readWhitelist(host.config)`）、`view` 包 `whitelist: whitelistView(readWhitelist(host.config), settings.reviewMode)`；`deliver`/纯判定/清理/通知决策全部进 domain；目标 rows ≤1470（§6.2）。
- **aux 执行与 ALS**：
  - `domain/model-whitelist/context.ts`：`AsyncLocalStorage<ModelRoute | UNKNOWN>`；`currentReviewModel()`；`ReviewService.run` 在 `runWithEditRound` 外层始终 `runWithReviewModel(modelRoute ?? UNKNOWN, ...)`（含旧队列无 pinned；pinned/UNKNOWN）。
  - `PendingAux` 增 `model?: ModelRoute`（唯一随队列携带的模型数据）；`createAuxQueue` deps 增 `readWhitelist: () => WhitelistSnapshot`、`isForeground`?（不需要）；`deliverAuxReview` 入参增 `model`、`readWhitelist`（函数，由 queue 传入，不放进 PendingAux）。
  - 入口（`agents.get`/`createPorts` 前）：先读 `settings = review.settings()` 与 `snapshot = readWhitelist()`；任一抛错→ `config-invalid` skip + `ackDelivery(false)` + 诊断 + return（不静默）；`snapshot.state==='off'` → 旧行为：有 pinned 用 pinned、无 pinned 传 undefined（`current()`）；否则（on/on-empty/on-invalid）：`reviewEnabled===false`→`review-disabled`；`reviewMode==='inject'`→`requires-aux`；`on-empty`→`empty-list`；`on-invalid`→`config-invalid`；`!model`→`no-pinned`；model 不在 snapshot.models→`not-allowed`；skip 均不调 LLM/不发通知/`ackDelivery(false)`/诊断/return；allow→`createPorts(llm,agent,tools,model)`→`review.run({modelRoute:model})`。
  - `ackDelivery(false)` 语义（aux）：cadence 债务保留、completion one-shot 回滚；下一允许强轮再排 aux；不产生 notice；矩阵/测试。
  - `platform/review-aux.ts` `createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? agent.model.current()`；保持 98–100 行。`review.run` 的 ALS 覆盖 pinned/UNKNOWN；运行中开模式旧 aux 的写被 UNKNOWN 拒；模式 off 时哨兵忽略。

### 3.3 写入门禁（runtime 挂载；platform 无白名单逻辑）

- **挂载**：`rows/runtime.ts` apply 内调用 `attachModelPolicyGate(ctx, deps)`；**必须在 `ctx.provide('evolution', host)` 成功前完成且失败则抛**（或失败回滚使 runtime apply 失败，工具行无 `evolution` 服务，不会出现“启用却无门”）；deps：
  - `get`（`safeGet(ctx)` 风格读 `sessionProjections`）；
  - `diagnostics`；
  - `currentReviewModel`（domain ALS 读取回调）；
  - `evaluateToolGate: (call: ToolGateCall) => ToolGateDecision`（rows/runtime 闭包：`(call) => evaluateToolGate(readWhitelist(config), call)`；domain 读取/解析/判定都在这里）；
  - 不传 config 给 platform（platform 不读白名单配置、不维护工具名单）。
- **platform/model-policy.ts**（~35–50 行；不 import domain）：
  - 注册 root `ctx.on('tools/pre-execute', handler)`（`ctx.effect` 清理）；若 `ctx.on`/`ctx.effect` 缺失或注册抛错：`diagnostics.record('model-whitelist',{code:'model-whitelist.attach-failed',...})` 并 throw（不静默返回空 disposer）；G0-3/G0-9 断言监听器真实存在。
  - handler 对**每个** tool call（不过滤工具名）：采集 `call = {tool: exec.name, args: exec.arguments, pinned: currentReviewModel(), lastUsed: readLastUsed(get, exec.agent?.session), requestHeader: readRequestHeader(exec.agent?.session)}`（结构校验/异常→null；不读 current/pending）；调用 `evaluateToolGate(call)`；
  - `allow` → `next()`；`deny` → `diagnostics.record('model-whitelist',{code:'model-whitelist.tool-denied',detail})` + 返回 `{kind:'deny', reason, info:{name:'EvolutionError', code:'PROTECTED', reason:'model-whitelist'}}`；绝不误调 next。
  - 开销：每个工具调用一次 `readWhitelist`（两次 config.get + 纯解析）；默认 off 仍执行（无 fast path 复制规则）；G0-10 实测可接受；如未来性能问题在 domain 加只读缓存，仍单一权威。
- **domain `evaluateToolGate(snapshot, call)`**（唯一受管工具/只读 action 规则；纯函数）：
  - `snapshot.state==='off'` → allow（不看工具/路由）。
  - 受管工具：仅 `memory`、`skill_manage`；其它→allow。
  - `skill_manage`：`args` 对象中 `action ∈ {'inspect','list','review'}` → allow（只读不要求模型/名单）；其余（含缺失/非字符串/未知/`feedback`/`pin`/`unpin`/`extract` 等）→ 写候选。
  - `memory` → 写候选。
  - 路由：`pinned === UNKNOWN` → route=undefined（reasonHint model-unknown）；`pinned` 为 route → 用之；否则 `lastUsed` → `requestHeader` → undefined；绝不 current/pending。
  - 判定：`snapshot.state==='on-invalid'`→deny `config-invalid`；`on-empty`→`empty-list`；route undefined→`model-unknown`；不在 snapshot.models→`not-allowed`；`on` 且命中→allow。
  - 返回 `{allow:true}` 或 `{allow:false, reasonCode, reason:<模型可见完整文本>, diagnostic:{tool,action?,model,reason}}`；deny 文本含 `[PROTECTED]`、route、`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`、tool/action、do not retry（COPY-DECK §5）。
  - 覆盖 native/PTC/aux（root pre-execute）；无 agent/无投影/无请求头/UNKNOWN/readError 均按上；只读/其它工具放行（§1.3 边界）；不改工具 description/schema/assets；无新 error code。
- **ALS 与归属**：aux 内 pinned/UNKNOWN 优先；foreground/PTC 直接用投影 lastUsed，缺失回退 requestHeader；`current()`/pending 永不参与。

### 3.4 仅 aux、curator、手动路径

- **仅 aux**：白名单 on 自动复核只接受 aux；`reviewMode` 有效值取 `review.settings()`（归一）；UI 阻止/提示/实际值显示/「改为插件内辅助」；关闭不自动回滚；手工 inject+白名单：自动复核不运行、写门/curator 门仍生效；页头/Section 按 §3.6 状态。
- **curator**：`CuratorService` deps 增 `nominationGate?: (route: ModelRoute) => {allowed:boolean; reason?:string}`（rows/curator 注入；domain 不读 config）；在 `#nominate` 调用治理模型前：若 `snapshot.state !== 'off'` 且 gate 不允许 → 不调模型，返回/标记 `llm = {enabled:true, status:'skipped', code:'MODEL_WHITELIST'}`（不改现有 `NEEDS_LIVE_SESSION`/unavailable 语义）、诊断 `curator.model-whitelist-skip`（含 route/reason）；确定性规则/输出不变；工作台/命令显示跳过原因（copy 文案）。治理路由由 `platform/curator-model.ts` 同一默认 helper 得出（不重写默认）；**自动 tick、`/evolution curator run`、工作台 `curator.run`、`/evolution condense` 均注入同一 gate**（全部模型挑选步骤）；`merge` 命令不走此路、不管；用户非模型动作不拦。G0-11 四判据：自动不调模型且报告为 skipped/MODEL_WHITELIST（非 NEEDS_LIVE_SESSION）、确定性规则一致、手动 run/condense 同门（治理模型不在名单时同样 skipped + 清晰文案）、治理路由默认同源。若拒绝则修改设计/停下，不静默。
- **手动 `/evolution review|learn`、`--deep`**：不自动触发白名单；手动 review 提示由当前模型执行，弱模型写被 pre-execute 拒；`--deep`/nominate prompt 只读；job child 工具面/只读保护 G0-8；未验前不写“无绕道”。
- **文件/外部同步旁路**：§1.3。

### 3.5 启用、空列表、非法与恢复默认

- 启用要求：`snapshot.state==='on'`（已保存合法非空）、生效 reviewMode=aux、无 dirty/busy/reviewModeDraft；否则阻止+提示，不改配置；空列表点开关回弹+alert+展开面板；inject 阻止+alert（COPY-DECK）。
- 非法名单：Section 显示 `on-invalid` 警告与修复动作；面板初始化 `draft=snapshot.models`（合法项）；`invalidCount>0` 时 `dirty` 为 true、保存可用以规范化修复（即使勾选不变）；取消/关闭不写；恢复默认确认；运行时 on-invalid deny-all/跳过；模式 off+坏名单：中性修复提示（不声称生效/拒绝）；G0-6/G0-12。
- 恢复默认：**任何非空名单**先内联确认（模式开：「关闭白名单模式并清空模型白名单？」；模式关：「清空模型白名单？」）；模式开安全顺序：先 `set mode=false`（失败→中止无变化，提示「关闭白名单模式失败，未清空模型白名单。请重试。」），成功后 `unset list`（失败→mode off+名单保留，提示「已关闭白名单模式，但清空模型白名单失败；请重试。」）；不依赖多 op 原子；取消不变。
- 模式关可预先配置/清空（清空仍确认非空）；恢复默认模式关直接 unset 仅在确认后。

### 3.6 诊断、状态与可解释性

- **快照→view**：`whitelistView(snapshot, reviewMode)` = `{state, count, invalidCount, models: snapshot.models, reviewMode}`（可序列化；不含用户内容；可选字段加到 `ReviewViewPayload`）；`reviewEnabled` 仍由现有 `enabled` 提供。`review` 行/旧宿主没有 `whitelist` 字段：新组件不渲染 note/Section（同版发布保证字段存在；R8 low）。
- **状态优先级（唯一纯函数 `reviewHeadline({enabled, whitelist})`；`ReviewPage` headNote/detail 与 Section 共用同序）**：
  1. `whitelist.state==='on-invalid'` → `白名单模式已开启 · 模型白名单配置无效：自动复核不会运行，模型通过插件写入也会被拒绝`（Section 同 + 修复动作）
  2. `state==='on-empty'` → `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件写入也会被拒绝`
  3. `enabled===false` 且 state on/on-empty/on-invalid → `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件写技能或记忆`
  4. `state==='on'` 且 `reviewMode==='inject'` → `白名单模式仅支持「插件内辅助」 · 自动复核不会运行；名单外模型通过插件写技能或记忆仍会被拒绝`
  5. `state==='on'` 正常 → `自动复核已开启 · 仅白名单模型（{n} 个）`
  6. `state==='off'` → 现有 `自动复核已开启/已停用`（不改）；Section 显示 `白名单模式已关闭`；坏名单时中性修复提示。
  - `enabled===false` 优先于 inject（不误导去改运行位置）；invalid/empty 优先于 enabled=false；与 Section/诊断一致；`reviewEnabled` 严格 `=== false`，缺失按默认 true（`review.settings()` 归一）。
- **诊断（host `InMemoryDiagnostics`，200 条环形，不持久；不新增路由/不写会话）**：
  - `review.model-whitelist-skip`：`{reason,models,allowed}`（截断）；reason ∈ `requires-aux|model-unknown|empty-list|config-invalid|not-allowed|no-pinned|review-disabled|not-foreground`；`off` 不记。
  - `model-whitelist.tool-denied`：`{tool,action?,model,reason}`。
  - `curator.model-whitelist-skip`：`{route,reason}`。
  - `model-whitelist.attach-failed`（诊断后抛出）。
  - mode off 不记白名单诊断；重启清空历史（文档边界）。
- **诊断白话（`AREA_PLAIN` + `plainWhitelistDiagnostic` 小函数；不扩 `buildRunChecks` 90 行）**：
  - `review.model-whitelist-skip` → `自动复核已跳过：{plainReason}（模型：{models|未知}）`；plainReason 含 not-foreground → `当前不是前台会话`、review-disabled → `自动复核已停用`、其余同前。
  - `model-whitelist.tool-denied` → `模型写入被拒绝：{toolText}；原因：{reasonText}`；reasonText 按 detail.reason：`not-allowed`→`模型 {model} 不在白名单`、`empty-list`→`模型白名单为空`、`config-invalid`→`模型白名单配置无效`、`model-unknown`→`无法确定本次调用的模型`；不一律说“不在白名单”。
  - `curator.model-whitelist-skip` → `自动整理用模型挑选候选已跳过：负责挑选的模型（{route}）不在白名单或名单无效`（不用“治理模型”内部词）。
  - `toolText`：`memory`→`保存/修改记忆`；`skill_manage` 写→`技能写操作（{action}）`（含 feedback/pin/unpin）；未知回退原文；AREA_PLAIN 加 `review`→`复核`、`model-whitelist`→`白名单`；`models` 只显示 provider/model，截断 ~80 字符；不显示用户内容。
- **工具被拒**：模型见 `Error: [PROTECTED] …`（COPY-DECK §5；双语入口）；durable `tool/result.error.info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}`；无用户弹窗/无会话注入；诊断页有聚合记录（带时间/白话/原文）；**不展示“最近跳过/被拒”于复核页**（已砍；客户端旧字段不消费）；界面不保证模型会向用户转述拒绝（只保证工具错误返回给模型）；`SettingsCard` 不显示当前会话模型。
- 只读/遥测/文件旁路在更多说明与 docs 写明。

### 3.7 失败/竞态矩阵（v5 规范，含新增）

| 场景 | 自动复核 | 直接模型写 / curator |
|---|---|---|
| off（默认） | legacy：原行为（含 inject/轮中加载/空坏名单）；无白名单诊断；aux 无 pinned/旧 current() | 全放行；curator 不门控 |
| off + 坏名单/空名单 | 原行为 | 原行为 |
| on；稳态同模型多轮（无 request/header） | assistant source 命中→触发；pinned=last | 命中 route→允许 |
| on；单模型弱轮/名单外 | 不触发；不调 turnEnd；诊断 not-allowed | pre-execute deny；无写入 |
| on；混合轮次（任一 assistant 路由不在名单） | 不触发；诊断列 routes | 每次按所属模型判定 |
| on；子代理/job child 前台之外 | 不触发 not-foreground；不调 turnEnd | 写门仍按自身模型；job child 只读；子代理弱拒/强允 |
| on；轮中加载 started=false/无 assistant 消息 | 不触发 model-unknown | 按投影/请求头；未知拒 |
| on；名单空/非法/readError | 不触发 empty-list/config-invalid；`on-invalid` 时写全拒 | 写门 config-invalid/empty-list |
| on；`reviewMode=inject` | skip requires-aux；不注入；turnEnd 后变 inject 也不注入（ack false） | 写门仍生效；curator 门仍生效 |
| on；旧 aux 开启前入队（无 pinned）flush | 不调 LLM/不通知/ack(false)；诊断 no-pinned；cadence 债务保留 | — |
| on；pinned 排队期间被移出名单 | 执行前 skip not-allowed；不调 LLM/不通知/ack(false) | — |
| on；旧 aux 已运行后模式才开 | ALS=UNKNOWN；其写工具 deny model-unknown；已启动不半途终止；通知/诊断按现有 | 旧 aux 调用拒；直接调用按投影 |
| on；强轮入队后切弱模型 | 仍 pinned P；通知按 P | 新弱模型直接拒；aux 内 pinned 允许 |
| on；aux 入口读 settings/readWhitelist 抛错 | config-invalid skip；ack(false)；诊断；不静默 | — |
| on；aux 运行中切 inject/reviewEnabled=false | 已启动不半途终止；后续写按 live 规则拒绝；文档边界 | — |
| on；aux 执行入口 live disabled/inject/empty/invalid/no-pinned/not-allowed | skip 对应 reason；不调 LLM/不通知/ack(false) | 写门仍按 live 快照 |
| on；completed 弱轮/非前台轮且存在 notice/pending debt | 不调 turnEnd；notice 不结算（留待允许强轮/off）；pending 不合并；completion 不增；重启不变 | — |
| on；非 completed（aborted/error）轮 | 照旧 turnEnd（原行为；不记白名单） | 按模型 |
| on；sessionScoped=true 隐藏家族工具 | sessionScoped skip；route 仍记录（bounded TTL）；工具不可见 | 强行调用按写门 |
| on；curator 自动 tick / 手动 curator run / 工作台 curator.run / `/evolution condense` | — | 治理模型不在名单→#nominate skipped(MODEL_WHITELIST)+诊断；确定性规则照常；手动 non-model 动作不拦 |
| on；手动 review/learn/--deep | 自动门控不拦；learn/inject prompt 当前模型处理；弱写仍拒；job prompt 只读（G0-8 工具面） | 按模型/curator 门 |
| on；feedback/pin/unpin | — | 属写拒绝（skill_manage 写） |
| on；bash/write/edit/run_code 改物化文件/外部同步 | 不在拦截范围（§1.3） | 不在范围 |
| on；只读 skill/skill_search/skill_manage inspect/list/review/memory 视图 | 不拦；仍写 usage/read-evidence | 允许 |
| on；review 行未激活/读返回 undefined | off（模块随关闭；文档边界；G0-9） | 读门 off；不称无条件 fail-closed |
| on；读写配置抛错 | on-invalid：skip/deny config-invalid | deny config-invalid |
| on→off / off→on | 后续按当前快照；旧 aux 哨兵在 off 下忽略；模式 on 旧 debt 由下一允许强轮处理 | 按当前快照 |

## 4. 用户可见状态与文案

- 中文母稿与 8 语清单唯一在 `COPY-DECK.md`（v5 更新；含 2 字段、Section/面板/告警/复核页/诊断动态映射/工具错误/恢复失败/运行位置反馈）。实现代码的每个 `t('中文')` 与动态 key 都必须有 COPY-DECK + catalog 8 语行；新增静态 key 测试（§6.4）。
- 主 Hint 短句；长规则/边界折叠「更多说明」；不出现 aux/inject/memory/skill_manage/review/治理模型/确定性规则等内部词；「自动复核」统一；「自动整理」仅指 curator。
- 复核页页头与 Section 共用 `reviewHeadline` 优先级；无“最近跳过”；诊断页白话+原文；设置卡不显示当前会话模型；工具错误给模型路由与双语入口。

## 5. UI 设计（卡级 Section；单状态机；无搜索）

### 5.1 位置与渲染

- review 卡现有 8 字段顺序不动；之后、兼容旧版脚注之前渲染 `ModelWhitelistSection`：`<section role="group" aria-labelledby>`、`<h4>只允许指定模型自动复核（白名单模式）</h4>`、子节说明、`<details>更多说明</details>`（去内部词、先总后例外）、开关行、白名单模型字段行、内联状态/警告/成功；目录面板内联。
- `PARAM_CARDS` review 卡 10 字段（8 C2 `f(...)` + 2 V1 `v1(...)`，追加末尾；`section:'model-whitelist'`/bucket V1）；`SettingsCard` 对 section 字段不交给 `SettingsField`，由 Section 渲染；`SettingsCard` 接收并传 `snapshot`/`whitelistView`/drafts/busy、`onDirty`；dirty 由 `SettingsPage` 持有（折叠拦截）；Section 只维护自身表单/面板状态；`SettingsPage` 保持 ≤100（动作进 `model-whitelist-actions.ts`；状态机 hook 进 controller）。
- `settings-actions.ts` 更名/收敛为 `model-whitelist-actions.ts`（~120–180 行，函数 <80）：`toggleWhitelistModeAction`、`saveReviewModeAction`（阻止/回滚草稿/反馈）、`saveRoutesAction`（带 revision/回读 view/snapshot）、`resetWhitelistModelsAction`（确认后安全顺序 + 失败文案）、共享 dispatch/guards；`SettingsPage` 只接线；`settings-ops.ts` 现有 `saveFieldAction` 不动；`model-whitelist-controller.ts` hook/状态机 `useModelWhitelistSettings` 自持 snapshot/view/draft/busy/notice/revision/目录代际；Section 只读其返回。
- 新文件：`client/platform/model-catalog.ts`（~60–90）；`client/workbench/settings/model-whitelist-controller.ts`（~280–380，多函数 <80）；`ModelWhitelistSection.tsx`（~180–260，函数 <80，必要时拆 `ModelWhitelistPanel`）；`model-whitelist-actions.ts`；`client/models/review-whitelist.ts`（`reviewHeadline`/`sectionHeadline` 纯函数 <80）；`client/i18n/catalog/whitelist.ts` 或 pages 块（~55–65 key ×8；按 target.ts 行式）；`params.ts`/`param-copy.ts`/`SettingsCard`/`SettingsPage`/`Review.tsx`/`diagnostics.ts`/`Diagnostics.tsx` 小改。
- 无搜索/全选/清空全部/硬上限/面板内 X/面板内恢复默认/当前会话模型；chips 只读（前 3 + `还有 {m} 个`）。

### 5.2 面板状态与草稿规则

1. 打开：`draft = whitelistView.models`（合法已保存集；顺序保存）；`invalidCount>0` 时 `dirty=true`（保存=规范化修复）；无改动且无坏条目时保存禁用。
2. 目录加载/刷新/失败只影响标签/候选/分组，不改 draft；刷新不重置勾选；加载/刷新保留草稿新增项。
3. 已选条目分三组（不混标“已保存”）：①已保存且当前可核对（provider 在 groups）；②已保存但当前无法核对（目录未加载/整体失败/无服务/provider 在 failures）或 ready 后找不到 → 标 `暂时无法核对` 或 `已保存但当前目录里找不到`，仍可取消勾选；③本次草稿新增但当前目录找不到（未保存；刷新/部分失败导致）→ 单独组 `草稿中新增但当前目录找不到（N）`，hint「未保存；目录恢复后可能显示；可取消勾选或先保留」；`已选 N`=draft 总数；`savedCount` 另计。
4. provider 在 failures：该 provider 下显示 `这个提供方的模型目录读取失败，暂时不能从这里新增；已保存的仍保留。`；其已保存项进②可取消；`failures` 汇总底部（可展开 message）。
5. 目录整体失败/无服务：已保存项仍显示可取消；保存可用（保存草稿已保存集；坏条目修复也允许）；绝不清空；加载中不标不可用；空 groups 非错误；无搜索所以无“搜索无结果”态。
6. 保存中全冻结（面板/开关/运行位置/折叠/恢复默认/取消/Esc）；`保存中…`；失败保留面板/草稿+内联 `role=alert`；保存后回读：配置 form snapshot + `review.view` 刷新；`matchesHost` 校验 `whitelist.models`（及 state）与草稿/预期一致；回读失败保留草稿并提示 `保存失败，请重试。`；generation 防陈旧。
7. revision：打开时捕获 `draftRevision`；保存/恢复带 revision；冲突显示 `设置已被其他改动更新，请查看最新值后再保存。`，保留草稿、刷新最新 snapshot/revision/whitelistView，允许用**最新 revision** 重试或取消；冲突后若 reviewMode 已变 inject/名单空，按 §3.5 提示，不覆盖。
8. 坏条目修复：`draft=valid models`；`invalidCount>0` 显示警告 + `打开选择模型`（可勾选/保存规范化为合法集）或恢复默认（确认）；无改动但坏条目存在时保存可用；不静默丢原值直到用户保存/重置；取消保持原值。
9. 折叠/卸载：dirty/busy 时阻止折叠/改开关/改运行位置（提示先保存或取消）；`SettingsPage` 持 dirty；Esc/取消 dirty → 内联二次确认 `放弃未保存的模型选择修改？`（默认焦点「继续编辑」；Esc 关闭确认回面板；确认放弃后焦点回触发按钮）；保存中不响应。
10. 目录文案/空态/加载/失败/未知/暂时无法核对/failures 以 COPY-DECK 为准。

### 5.3 交互守卫

- 开关：`dirty || busy || reviewModeDraft` 禁用/阻止+提示（`先保存或取消模型选择，再切换白名单模式。` / `先保存或取消运行位置修改，再切换白名单模式。`）；生效 reviewMode inject → alert 先改；`snapshot.state!=='on'`（空/非法）→ alert 先选/修复；否则 `mutate([set mode=true])`；成功内联；失败回弹。off→on 前重新读取 snapshot/whitelistView（非 stale）。
- 关闭：`mutate([set mode=false])`；不改运行位置/名单；内联「已保存的模型名单已保留；运行位置保持当前值。」。
- 运行位置：`saveReviewModeAction`：mode on 且目标 inject → 阻止、清 `drafts.reviewMode`（回显示存储值）、alert；mode on 且存储 inject 手工配置时选 aux → 允许并清草稿；关闭模式→原保存逻辑；`reviewModeDraft` 专用提示；「改为插件内辅助」按钮反馈成功/失败。
- 白名单开关/列表保存/重置/运行位置均通过 `model-whitelist-actions.ts`，不直接 `saveFieldAction`；其他字段不变。
- 只读/unavailable：Section 全禁用 + 既有说明；`whitelistView` 缺失（旧宿主）不渲染 Section/Note（同版发布保证有）。
- `reviewEnabled` 字段走现有路径；保存后刷新 view；模式 on 关闭后 Section/复核页状态更新。

## 6. 分层、预算、账（v5）

### 6.1 文件/依赖

```
domain/model-whitelist/
  model.ts       ModelRoute / UNKNOWN / WhitelistSnapshot / ToolGateCall / Decision / 常量
  policy.ts      readWhitelist(reader)（唯一读/解析）；evaluateDelivery(snapshot,...)；
                 evaluateToolGate(snapshot, call)（唯一受管工具/只读/路由/deny 文案）；
                 evaluateGovernanceRoute(snapshot, route)；whitelistView(snapshot, reviewMode)
  context.ts     AsyncLocalStorage<ModelRoute|UNKNOWN>；runWithReviewModel/currentReviewModel
  turn.ts        TurnRouteTracker（observe/take/TTL/cap；复用同型 TTL store）
domain/review/
  service.ts     run 增可选 modelRoute；runWithEditRound 外层始终 runWithReviewModel(modelRoute ?? UNKNOWN)（~4 行）
  auto-delivery.ts  新：completed 轮交付编排（legacy/off-by-switch/foreground/inject/routes/allow/skip/post-inject race/auxQueue push pinned/清理）；注入 deps
  aux-delivery.ts  入参 model/readWhitelist；入口 live 复检 snapshot/review.settings；skip 原因/ack(false)/诊断；抛错不吞；传 route 给 createPorts/run
  aux-queue.ts     PendingAux.model；deps.readWhitelist；push 透传；外层 catch 诊断
  turn-accumulator.ts  迁 messageTextChars/emptyTurn/recordOf + 复用 TTL store
domain/curator/service.ts   #nominate 前 nominationGate → llm.status='skipped', code='MODEL_WHITELIST' + 不调模型；deps 可注入；确定性规则不变（G0-11）
platform/model-policy.ts    新（~35–50）：attach root pre-execute（ctx.on 必需；失败诊断+throw）；采集 raw call/投影/ALS；调用 domain evaluateToolGate 回调；deny+info；不 import domain；不读白名单配置、不维护工具名单
platform/review-aux.ts      createReviewPorts(...selection?) 用 selection ?? current()；98–100 行
platform/curator-model.ts   导出单一治理路由默认 helper（供 gate 使用；不重写默认）
rows/runtime.ts             attachModelPolicyGate（挂门在 provide('evolution') 前/失败使 apply 失败；deps get/diagnostics/currentReviewModel/evaluateToolGate；+4~8 行）
rows/review.ts              只接线：stores/queue、attachToolEvents listener（normalize→routeTracker.observe→sessionAudited 早退→accumulator→turn-end 调 auto-delivery）、view 包 whitelistView、readWhitelist 闭包；**deliver/纯逻辑全部迁出**；目标净减（≤1470 rows）
rows/curator.ts             注入 nominationGate（调 domain evaluateGovernanceRoute(readWhitelist(config), governanceRoute)）；+2~4 行；不删/不换 model 端口
rows/memory.ts / skill-authoring.ts  不改
shared/contract.ts          ReviewViewPayload.whitelist 可选（state/count/invalidCount/models/reviewMode）；PARAM_CATALOG V1 2 行；注释 C2 99 + V1 2
client/...                   §5.1；无 domain/platform import；无 raw fetch
```
- 依赖：domain 不 import platform；platform 不 import domain（deps 回调）；rows 可 import 两者；client 只自身/shared/ui-primitives；无新服务/row/route/error code；配置单源（review 行）；写门跨行只读、不复制/不双写；client 无白名单 parser。

### 6.2 预算（实测基线；`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`，实现前/每 commit AST 实测）

| 桶 | 实测/上限 | 余 | v5 目标 |
|---|---|---|---|
| rows | 1492/1500 | 8 | 迁出 `deliver` 40 + helpers ~22 → 1430 左右；新增接线：listener/route/queue/view ~8–12、runtime +4~8、curator +2~4 → **目标 ≤1470**（留 ≥30 余量）；不靠“净+10–12”估算；超限停下走 DCR/再迁 |
| platform | 3891/4000 | 109 | model-policy ~35–50（比 v4 更小：不读 config/不筛工具）；review-aux 98→≤100；curator-model helper 小改 |
| domain | ~18928/30000 | ~11072 | model-whitelist ~150–200（snapshot/evaluate/turn/context）+ auto-delivery ~70–100 + 迁入 helper ~25 + curator 改动 ~15–25 + aux/queue/service ~20；充足 |
| shared | 2659/2712 | 53 | ReviewViewPayload.whitelist 3–6 行 + V1 catalog；够 |
| client | 8192/10000 | 1808 | 组件/controller/actions/catalog/8 语 ~700–1000（含 55–65 key ×8 行式、AREA_PLAIN/plain 映射）；函数 <80；不碰 maxFile |
| fn.ge80 | 29/30 | 1 | 新函数全部 <80；`ReviewPage` 85、`buildRunChecks` 90、`createReviewPorts` 98、`SettingsPage` 80 均不超 100 |
| row apply | 160/200 | 40 | rows/review 减负；runtime 108→≤116；curator apply 小改 |
| tests.maxSpec | 922/1000 | 78 | 新 spec 拆 domain snapshot/policy、auto-delivery、rows review、platform pre-execute、curator gate、client section/8 语、integration；每个 <1000 |
| scripts | 7404/8000 | 596 | verify-parity V1 改动、动态 i18n 测试/脚本若改，计数后 ≤8000 |

### 6.3 C2 冻结 + V1 桶（同 v4，明确 DCR）

- C2 99/44/tier 14-39-44-2/`C2.locale.e3` 44/`PARAM_CARDS` C2 `f(` 44 不动；新增 `V1_PARAMS='review.modelWhitelistMode:E3,review.modelWhitelist:E3'`，`PARAM_CATALOG` 101（99+2），`V1.params.*` 2 新 id → `EXPECTED_REQUIREMENTS` 362、sha 重算、G06 259→261/6/95；E3 copy 并集 46（C2 44 + V1 2）；`PARAM_CARDS` 10（8 C2 `f` + 2 `v1`）；volatile 46；`/evolution params` 101；commands/routes 101（注明 99+2）；`settings-save` 46 字段/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`i18n` 46；`config-schema` 46 + volatile 顺序 + E3_DEFAULTS；docs：configuration（C2 99+V1 2、E3 44+2=46、applies live 46、review 分组 11）、commands（101）、features/tools/errors/security-and-operations（边界/PROTECTED reason/只读遥测/feedback 写/文件旁路/回收默认）等；freeze 重基线/new 文件入 scope；assets 不变；一次显式 DCR 基线。

### 6.4 测试矩阵（新增重点）

- domain：`readWhitelist` 全状态（off/on/empty/invalid/readError/非布尔/坏条目/多合法+坏/去重/trim/未知字段）；`evaluateDelivery` off legacy（inject/started=false/空坏名单/无 route）、on+readError 非 legacy、foreground、requires-aux、model-unknown、empty/invalid/not-allowed、allow；`evaluateToolGate` off/on/readError、受管工具仅在 domain（memory 全写、skill_manage 3 读/其余写/unknown/缺 action）、UNKNOWN、pinned>lastUsed>requestHeader、非受管工具、deny 文本/诊断；curator snapshot；`whitelistView`。
- auto-delivery：legacy 保 aux 无 pinned/旧 current()；recheck；skip 不调 turnEnd/不增债务/completion/notice；completed 弱轮/非前台 + 既有 notice/pending debt/重启；非 completed 原 turnEnd；inject 竞态 ack false；allow pinned；front/子代理/job child（mock isForeground）；off→on/on→off；started=false。
- aux/ALS：旧 aux 运行中开模式 UNKNOWN deny；入口抛错不吞；skip reason 全；ack(false) cadence 保留/completion 回滚；并发/嵌套 ALS；mode off 哨兵忽略；`createPorts` 4 参。
- platform pre-execute：root 覆盖 native/PTC/aux/子代理；无 agent；`ctx.on` 缺失诊断+throw；注册后真触发；deny 文本/info/durable；managed 工具名单只在 domain（platform 不漏不过滤）；每个 tool 都调 domain 回调；性能 smoke。
- curator：nominationGate 命中→不调模型、llm skipped/MODEL_WHITELIST、诊断、确定性规则一致；手动 run/condense 同样 skipped 且文案清晰；治理模型在名单→正常提名；默认路由单一来源；merge 不管。
- UI/8 语：`reviewHeadline` 优先级（invalid/empty > disabled > inject > normal > off）；Section 状态；面板三组/部分失败/草稿新增不可见/坏条目修复/恢复安全顺序与失败文案/运行位置被拒清草稿/revision 最新重试/折叠 dirty/busy/Esc 二次确认焦点；`whitelistView` 旧宿主缺失不渲染；8 语静态 key 测试含动态 `AREA_PLAIN`/`plainReason`/`toolText`/tool 错误；390/长名/暗色/读屏真机验收。

## 7. 替代方案

C′（v5 采用）：单一 `readWhitelist` snapshot + assistant source 轮次 + pinned/UNKNOWN ALS + runtime root pre-execute + domain 单入口 + auto-delivery domain + curator #nominate gate + 卡级 Section/单状态机 + C2 冻结/V1 桶 + 无 lastSkip + 文件/沙箱边界。D 写层门禁/双轨、E 隐藏工具/包装、F current/request-header、G lastSkip 全局展示、H C2+2、I 写门挂 review、J 自动改 reviewMode/空列表 panic/手输目录/独立卡、K curator 不处理、L 文件工具也拦（需平台沙箱）均否；`review` 行未激活/文件旁路/旧 aux 运行中切换列为显式外部边界。

## 8. 阶段、G0 与发布门槛（本任务只到设计通过为止）

- G0-1 projection 可读性（root/PTC/aux/子代理/重启）；G0-2 assistant source/失败重试/混合/轮中加载；G0-3 pre-execute root 覆盖/时序/deny/info/durable/无 agent/监听器真实注册；G0-4 ALS pinned/UNKNOWN 并发/嵌套/旧 aux 运行中开模式；G0-5 fresh profile `remote.models` 来源（api/remotes；失败→加包 G05 或 host 路由设计，不降级手输）；G0-6 configForms 宽松 schema `.volatile()` 投影/mutate/顺序/默认/revision 初值/冲突/回读/坏值不拒载/`unset+set`；G0-7 rc5 设置页基线；G0-8 `--deep`/learn/nominate/merge/job child 工具面 + 前台判定（subagent origin/job child active 窗口/子代理写）；G0-9 四类配置场景（off 缺省/on/empty/invalid/readError/row absent）+ 写门挂载/失败语义 + 旧宿主 view；G0-10 AST 预算/函数/volatilePaths/`v1(...)`/动态 i18n；G0-11 curator #nominate gate 四判据（自动/手动 run/condense/确定性/默认路由）；G0-12 读取抛错/非布尔/坏列表/降级升回配置保留/view 回读失败；G0-13 notice/pending debt/aborted/重启；G0-14 前台/子代理/job child 自动复核与写门矩阵；G0-15 动态 8 语 key 测试与 COPY-DECK 对齐。
- **Slice 1（host/domain/platform/配置/账，测试全绿，不发布）**：domain snapshot/policy/context/turn/auto-delivery；service/aux/curator；platform model-policy；rows runtime/review/curator 接线；shared ReviewViewPayload；**config schema 字段 + PARAM_CATALOG V1 + verify-parity V1 基线 + 计数/测试/文档/freeze 同次落地**（不把计数拆到 UI 阶段导致红灯）；全量 tests + G01/G05/G06 + G0-1..G0-4/G0-9..G0-14；无 UI 发布。
- **Slice 2（UI，同版本内完成，不单独发布）**：Section/controller/actions/catalog/headline/diagnostics 白话/8 语/390；tests + rc5 真机设置页、切换/坏名单/失败/冲突/折叠/运行位置/复核页/诊断；G0-5/G0-6/G0-7/G0-10/G0-15。
- **Slice 3（发布级，后续版本）**：同版本/同 tag 必须同时包含 host+tools+UI（tag 内容断言）；独立发布复核；rc5 fresh profile 新装真机（全矩阵）；三层验收：fake 集成 / rc5 真机宿主 / **至少一次真实提供方**（名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒；拿不到则发布说明标“未验证真实模型”，不能用 mock 代替）；8 语母语/390 de/ru/暗色/读屏截图或明示未验；README/docs/errors/tools/security 更新；G0-8/G0-11 结果回写；不移动 v0.78.0。
- **评审通过标准**：三位全新上下文独立评审者均 `pass` 或 `pass-with-nits`（无高/中阻塞）才算通过；`changes-required` 则回查、修订升版、重新拉三位全新评审者，直到通过；不得以“可后置/不影响首版”放行架构债/静默失败/未验证硬声明；外部边界须显式文档化并获认可。

## 9. 仍需注意/未验证（v5）

- G0-1..G0-15 全部未真机；宽松 schema 的 `.volatile()` 兼容性、projection/PTC/ALS、`remote.models` fresh profile、curator skipped 新状态、G0 预算 AST 均需实测；本设计不声称已运行。
- 外部边界：文件/shell/外部同步旁路（需平台权限/沙箱另立）；review 模块未激活/读返回 undefined → off（模块随关闭；G0-9 留证）；旧 aux 运行中切 inject/disabled 不半途终止（后续写按 live 拒）；diagnostics 内存 200 不持久；手动 `--deep`/learn/job child 工具面待 G0-8；子代理/job child 不触发白名单自动复核（前台定义，G0-14）。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏/真实工具拒绝用户呈现未验；发布需真实模型层证据或明示未验；预算为估算需 AST 实测；v4 残留旧标记已清；`lastSkip` 已砍（如需另立归属设计）。
- 评审：第三轮 R7/R8/R9 报告已归档；本 v5 待第四轮全新独立评审；通过前不进入实现。

## 10. 评审归档

- 第一轮：`MODEL-WHITELIST-DESIGN.v1.md`、`reviews/round-1/`、`REVIEW-ROUND-1.md`。
- 第二轮：`MODEL-WHITELIST-DESIGN.v2.md`（`749b8ae6…`）、`reviews/round-2/`、`REVIEW-ROUND-2.md`。
- 第三轮：`MODEL-WHITELIST-DESIGN.v4.md`（`61f9ac1f…`；v3 冻结 `2d490066…`）、`reviews/round-3/R7-protocol.md`、`R8-architecture.md`、`R9-product.md`、`REVIEW-ROUND-3.md`。
- 本文件 v5 = 第三轮全部阻塞修复稿；配套 `COPY-DECK.md`；第四轮见 `REVIEW-ROUND-4.md`。仅设计，无实现/发布。
