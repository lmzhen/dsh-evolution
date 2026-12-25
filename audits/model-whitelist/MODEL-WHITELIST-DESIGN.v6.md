# 模型白名单模式（Model Whitelist）设计 v6（第四轮评审后修订；第五轮候选）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅**前台会话**按轮次实际使用模型命中白名单时，自动复核（技能总结/记忆保存）才运行；名单外模型不能**通过插件写入工具**修改技能或记忆；白名单只允许「插件内辅助」；开关与多选白名单在设置页；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，设计基线 HEAD `0f1257a09`；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审：v1 三透镜 → v2 用户五条确认冻结（`749b8ae6…`）→ 二轮 R4/R5/R6 → v3（`2d490066…`）→ v4（`61f9ac1f…`）→ 三轮 R7/R8/R9 → v5（`d6999830…`）→ 四轮 R10/R11/R12（`reviews/round-4/`、`REVIEW-ROUND-4.md`）→ **本 v6**（第四轮全部高/中阻塞修复；第五轮全新独立评审候选）。
- 状态：仅设计，无实现代码、未发布；配套 `COPY-DECK.md` v6。实现前按 §8 过 G0。
- 长期标准：所有取舍**长期最优、不屎山化**；评审循环直到三位全新独立评审均 `pass`/`pass-with-nits`（§10）。

## 0. 修订史与用户确认

### 0.1 用户确认（硬约束）

1. 空列表阻止开启；模式关闭时可先配置名单。
2. 第一版不做搜索框（按提供方分组多选）；不做筛选/全选/清空全部/硬上限。
3. 运行位置「阻止 + 提示，不自动改写」：只支持「插件内辅助」；关闭不自动回滚 reviewMode；手工 inject+白名单如实显示实际值+警告+「改为插件内辅助」；不自动改写。
4. 白名单放「会话回顾」卡最下面独立子节；不新增第 8 卡/新 row/新模块；review 行缺失时功能随模块关闭（标准 all/host 恒含）。
5. 允许名单外模型只读/搜索技能及读记忆视图，仍写 usage/read-evidence 统计；不算修改内容；白名单只阻止自动复核与 `memory`/`skill_manage` 写入。

### 0.2 v3–v5 已采纳摘要（不重复细节）

- v3：aux 全量 ALS+UNKNOWN、入口 live 复检；写门挂 runtime；platform 只采集+domain 单入口；卡级 Section；C2 冻结+V1 桶；`lastSkip` 砍；范围改「通过插件工具」+ 文件/shell/外部同步边界；completed-only；ReviewPage 优先级；COPY-DECK。
- v4：宽松 schema+domain 单一校验；readError 优先；恢复默认不依赖多 op 原子；双语路径；`settings-actions`；reviewEnabled 严格 `=== false`。
- v5：off→legacy 首分支；`readWhitelist` 唯一快照（state/models/count/invalidCount/readError）贯穿全部 evaluate/aux/view；`auto-delivery` 整体迁 domain（rows 减负）；curator 门进 `#nominate`（v5 误以为覆盖 condense，见 v6）；`reviewHeadline` 单一纯函数；前台定义；三组面板；诊断按 reason；8 语动态 key 测试；G0 1–15。

### 0.3 第四轮（v6）修复清单（全部阻塞项）

1. **condense 旁路修复（R10-H1/R11-H1）**：`/evolution condense` 原直接 `createCuratorModelPort`→`model.complete`→`write.execute`，不经 `CuratorService`/gate。v6：**condense 整体迁入 domain `CuratorService.condense`**；`commands.ts` 只取 `evolutionCurator` 调 `condense`（薄壳，不建端口/不调模型/不写）；domain 内先判 model 存在（保持 `NOT_IMPLEMENTED` 优先）→ **同一零参 `governanceGate`** → 拒绝则 `llm.status='skipped'`/`code='MODEL_WHITELIST'`、不调模型、不写、返回白话 message；允许才用 gate 返回的 route 调 `model.complete(input, route)` 并写回；platform 不 import domain；G0-11 增 condense 真实命令路径（名单外/空/非法/readError：模型调用 0、无写入、输出跳过文案）。
2. **开启主流程修复（R12-H1）**：原要求 `snapshot.state==='on'` 才能开启，但 off 时 state 永远是 off，永远开不了。v6：domain **`evaluateEnable(snapshot): {ok:true} | {ok:false, reason:'read-error'|'invalid'|'empty'}`**：readError→read-error；invalidCount>0→invalid；count===0→empty；否则 ok（不看 state；模式关+合法非空可开启）。`whitelistView` 暴露 `enable`；Section 只用 `enable` 分派 alert/展开面板；补 off+合法非空开启成功、off+空/坏条目/readError 阻止测试。
3. **prepend 保障 deny 早于 ask（R10-M3）**：rc5 `tools/pre-execute` 是 waterfall，先注册 listener 可返回 `ask` 且不调 `next()`；默认注册顺序不保证 evolution deny 先执行。v6：`ctx.on('tools/pre-execute', handler, { prepend: true })`（auto-review 先例）；必须 prepend 成功，平台不支持/注册失败→`attach-failed` 诊断+throw、runtime apply 失败（不降级为“晚于 ask”）；G0-3 加“前置 ask listener”回归：evolution 仍先 deny，ask/approval/body 均不执行；I4 表述限 prepend 生效。
4. **curator skipped 类型/可见（R10-M1/R11-M1）**：`domain/curator/report.ts:100` `llm.status` 联合加 `'skipped'`；`service.ts` `run()/status()/CuratorRunResult` 保留 `llm`；`normalizeCuratorRun` 不丢 `llm`；`Curator.tsx ResultCard`/命令显示白话跳过 message；COPY-DECK 增 key（`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效。` 等）+8 语+静态 key 测试；G0-11 自动 tick/手动 curator run/工作台 curator.run/condense 四路径断言报告与文案；`report.ts`/`run.ts`/`client/models/curator.ts`/`Curator.tsx`/`commands.ts` 入文件清单。
5. **治理路由单次解析（R11-M2/R10-M2）**：`platform/curator-model.ts` 导出唯一 **`readGovernanceRoute(config): ModelRoute`**（唯一默认字面值）；`createCuratorModelPort(config, llm, route?)` 用传入 route 或 helper；gate 改**零参** `governanceGate(): {allowed:boolean; route: ModelRoute; reason?: string}`（rows 注入；内部 `evaluateGovernanceRoute(readWhitelist(config), route)`）；`#nominate`/`condense` 先判 `model===undefined`→现有 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED`；再 `gate()`；允许则把**同一次解析的 route** 传 `model.complete(input, route)`（port 不二次读 config）；拒绝用 gate.route/reason；缺省无 gate→allow 兼容旧测试（port 内 helper 解析）；G0-11 断言默认字面量只在一处、判定 route===调用 route、无 gate 兼容。
6. **off 先判、settings 抛错（R10-M4）**：auto-delivery：先 `readWhitelist`（自捕获）→ `state==='off'` → **直接 legacy**（既有 turnEnd；aux 无 pinned；**不读 `review.settings()`**）；非 off → 再 `try review.settings()`，抛错→`config-invalid` skip+诊断（auto 不调 turnEnd；aux 加 `ackDelivery(false)`、不调 LLM/不通知）。aux 入口同序：snapshot off→旧行为（有 pinned 用 pinned/无 pinned current()；不读 settings）；非 off→try settings+snapshot，抛错→skip config-invalid+ack(false)+诊断。矩阵/测试补 off+settings 抛错（仍旧行为）、on+settings 抛错（skip）、aux 两分支。
7. **readError 状态/文案（R12-M1）**：`whitelistView` 增 **`readError: boolean`**、**`enable`**；`readWhitelist` readError→state on-invalid+readError:true；ReviewPage/Section 优先级 **0 readError**：`无法读取模型白名单配置：自动复核不会运行，模型通过插件写入也会被拒绝。请重试或检查配置服务。`（不断言“已开启”、不建议修名单）；开启阻止 alert `无法读取模型白名单配置，暂时不能开启；请重试或检查配置服务。`；模式关+坏条目=state off+invalidCount>0→中性 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`；条件表/测试改对。
8. **运行位置草稿闭环（R12-M2）**：`reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== 实际已保存值`；`onDraft` 等值时清 draft；`saveReviewModeAction` 被拒时清 draft；Section 有 `reviewModeDraft` 时提供「恢复已保存值」按钮（清草稿）；面板 dirty 时改运行位置提示改 `先保存或取消模型选择，再修改运行位置。`；busy 专用 `正在保存，请稍候。`；测试“改回等值→draft/阻止消失”。
9. **诊断 detail 契约（R12-M3）**：所有白名单诊断 `detail = JSON.stringify(紧凑对象)`（`record` 仍只收 string）；**序列化前**结构化截断 `models`（≤80 字符）与字段，保持 JSON 可解析；client `plainWhitelistDiagnostic(area, code, detail)` `try JSON.parse`（失败回退 raw）→`{plain, raw}`；`Diagnostics.tsx` 表格：识别成功显示白话主行+原文 detail 折叠/次行（raw 始终保留），未知 code 原样；不新增 DTO 字段（若 G0 证明需扩类型再升版）；诊断页显式提示“仅本次运行期间保留，重启清空”；聚合口径不变；单测坏 JSON/超长/缺字段。
10. **模型可见拒绝错误完整定稿（R12-M4）**：COPY-DECK §5 逐字英文模板覆盖 5 reason（`not-allowed`/`model-unknown`/`empty-list`/`config-invalid`/`read-error`）×（memory、skill_manage 带 action），全部含 `[PROTECTED]`、双语设置路径、tool/action、模型（或 unknown）、`do not retry`；无 `...`；快照测试每 reason×tool；diagnostic/plain 同步；`read-error` 独立 reason/文案。
11. **auto-delivery 注入面/视图同源（R11-L1/L3）**：明列 deps `{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`；rows 注入 `injectNotice`（内部用 `agent.inject`/noticeEvent，domain 不 `get('agents')`）；`whitelistView` 在 rows/review 的 `view()` 内用**同一次 review view 的 `mode`**（不单读 settings）；配置场景统一为**五类**（off / on / on-empty / on-invalid+readError / absent→off）并测试同名；`routeKey=trim(provider)+'\0'+trim(model)`（大小写敏感、展示名不参与）；治理路由 trim/空串回退与 `readGovernanceRoute` 一致。
12. **文案/低项（R12 低项、R10 低）**：统一「通过插件工具」；更多说明补 `通过命令行或文件工具直接改磁盘文件、改数据库，或者外部同步导入，不在本拦截范围`；8 语约 70–80 条、以 COPY-DECK 逐条 key 为准；统一「配置无效」、修错字；三组分组与加载态一致；有 failures 时先显示 failures 并说 `暂时没有可新增的模型；已保存的仍保留`（不显示“没有可选模型”误诊）；busy/被挡提示；on-empty+空保存+草稿恢复默认规则；重置确认默认焦点 `取消`；前台文案 `正在和你对话的这层会话，不含子代理和后台任务`（区别于运行位置「当前会话（调试）」）；发布补 registry 新装+新版本号+不与 0.78 混装+真实模型可判定断言；390 chips `min-width:0/overflow-wrap:anywhere/最多前3`；诊断页显示“本次运行期间保留，重启清空”；attach-failed 文案 `白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看诊断。`；`not-foreground` **不记诊断**（例行不适用；reason 枚举/plain 删除；矩阵/测试断言无诊断）；G0-3 穷举真实 `SKILL_ACTIONS` 14 个（3 读/11 写）；`toolText` 缺 action→`技能写操作（未指定动作）`；源码引用更新为 condense domain 化/commands 薄壳。
13. **预算/实现细节（R11-L2/L6/L7/L8）**：rows 目标 **≤1450**（实测可达 ~1438–1448）；`SettingsPage` 保持 **≤80**（逻辑进 controller/actions）；`createReviewPorts` 98/100 保持；常量/算术自洽；G0-10 AST 实测；`attachModelPolicyGate` prepend 失败即诊断+throw；`RowContext` 补 `on?/effect?` 类型。

## 1. 范围、不变量与边界

### 1.1 一句话机制

**自动复核**：仅前台会话 completed 轮、该轮所有实际提交的 `assistant/message.source` 路由全在白名单才触发，由最后路由 P 执行 aux；否则不触发、不记债务、不通知（`not-foreground` 例行跳过不记诊断）。**写入**：`memory`/`skill_manage` 写调用在 root `tools/pre-execute`（prepend）被拦；调用归属模型（aux 内 pinned/UNKNOWN，否则 `lastUsed`→`requestHeader()`）不允许→拒绝并给可行动错误。**curator**：自动 tick、手动 curator run、工作台 curator.run、`/evolution condense` 的模型挑选/改写步骤都经同一 domain gate；治理模型不在名单→skip 模型步骤（确定性规则照常；merge 命令不管）。**默认关闭**与 0.78.0 完全一致。

### 1.2 不变量

- **I1 关闭无副作用**：`readWhitelist`→off → `evaluateDelivery` 首分支 `legacy`：不看 routes/started/foreground/reviewMode/名单、**不读 settings**、不记诊断、调现有 turnEnd、aux 无 pinned（旧 current()）；写门 allow；curator 不门控；全部原行为（含 settings 读取抛错仍按旧行为）。
- **I2 强轮次才自动复盘**：仅 completed 前台轮、state='on'、所有 assistant 路由非空且在白名单→allow，pinned=last；否则不调 turnEnd、不增/耗债务、不改 completion、不通知；`reviewEnabled=false` 走现有 turnEnd 无白名单诊断；非 completed 一律现有 turnEnd；`not-foreground` 不记诊断。
- **I3 谁执行谁受限**：aux 由 pinned P 或 UNKNOWN 执行；工具调用归属：aux 内 ALS（pinned/UNKNOWN），其他投影 `lastUsed`→`requestHeader()`；不用 current/pending；UNKNOWN 在 on 时 deny model-unknown、off 忽略。
- **I4 写入被拒早于审批/确认/执行**：`tools/pre-execute` 以 `prepend:true` 注册；prepend 生效时 deny 早于其它 ask/approval/confirm/body；被拒无 DB/file 写入；threat/budget/approval/保护顺序不变；prepend 失败则 attach 失败、runtime apply 失败（不静默降级）。
- **I5 fail-closed 五场景**：① 读成功且 mode 字面 false/undefined → off；② mode true+合法非空 → on；③ mode true+空 → on-empty；④ mode true+坏值/非布尔或读取抛错 → on-invalid（readError 单独标记）；⑤ review 行/模块未激活（读返回 undefined）→ off（UI/自动复核随模块关闭；G0-9 留证；发布说明写明）。仅 ①② 放行；readError/on-invalid/on-empty 拒绝写/跳过自动；不宣称无条件 fail-closed。
- **I6 边界**：不经模型的用户动作（`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete` 等）、审批/拒绝、迁移、merge 命令不拦；curator 所有模型挑选/改写（自动 tick、手动 curator run、工作台 curator.run、`/evolution condense`）过治理路由门；确定性规则照常；`skill`/`skill_search`/`skill_manage inspect|list|review`/`memory` 视图/注入不拦，仍记 usage/read-evidence；`feedback`/`pin`/`unpin` 属写；手动 `/evolution review|learn` 弱写仍拒；`--deep`/nominate job prompt 只读，job child 工具面 G0-8。
- **I7 配置不丢**：目录/刷新/失败/只读/冲突/取消不自动改/清名单；仅显式保存移除或确认恢复默认才清；坏条目保留原值直到显式修复；目录失败仍可移除已保存项。
- **I8 不自动跨字段写、不新增 row/card/route/error code、不改平台；不双写/不跨行复制配置（写门跨行只读 review 配置）；client 不重写 domain 规则（只消费 view）；单一读取/解析/快照权威；单次治理路由解析；受管工具/只读 action 只在 domain。**

### 1.3 边界（写入 UI 更多说明、COPY-DECK、docs/发布记录）

- 白名单 = **自动复核 + 通过插件写入工具（memory/skill_manage）+ curator 的模型挑选/改写步骤**；**不拦** shell/文件编辑/run_code 直接改物化技能/记忆文件/DB、外部编辑经 external sync 导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；不改平台文件/沙箱权限；文案只用「通过插件工具」。
- 只读/搜索不拦；usage/read-evidence 仍记（`skills.usage.enabled` 开启时）；`feedback` 属写。
- 前台：`header.origin !== 'subagent' && !isJobChildSession`；side/rewind 视为用户可见前台（文档写明）；子代理/job child 在 on 时 completed 轮不自动复核（不记诊断）；写门对所有会话按自身模型（job child 只读；子代理弱拒/强允）；off 保留现有行为；G0-8/G0-14 验 origin/job 活跃窗口。
- curator：模型步骤门控覆盖自动/手动 run/工作台/condense；确定性规则照常；merge 不管；用户非模型动作不拦；被跳过时命令/工作台显示白话“因白名单跳过模型挑选”，不显示成模型不可用；G0-11 五场景。
- review 模块未激活/读返回 undefined→off（随模块关闭）；读取抛错→on-invalid（readError 文案）；标准 all/host 恒含；G0-9。
- `reviewEnabled=false`+白名单 on：自动复核停用；写门/curator 模型门仍按快照；复核页/Section 明确。
- diagnostics 200 条进程内环形不持久；`not-foreground` 不记；不展示 `lastSkip`；文档/诊断页提示“本次运行期间保留，重启清空”。
- 真实模型/桌面/8 语母语/390/暗色/读屏未验；发布门槛 §8。

## 2. 源码事实（v6 补充）

- 既有：`assistant/message.source`（`agent.ts:548-575`、`message.ts:192-195`）；失败重试仅 attempt；`request/header` 仅变化时（`agent.ts:657-673`）；`sessionProjections.lastUsed`（`model-selection.ts:73-91`、`session-projection/index.ts:561-579`）；`requestHeader()`（`session.ts:189`）；`tools/pre-execute`/deny/info（`tools/src/events.ts:18`、`contracts.ts:249-330,473-485`、`pipeline.ts:312-340`）；`review.settings()` 归一（`service.ts:52-55,66-67`）；`ackDelivery(false)` 仅回滚 completion one-shot（`:310-324`；aux cadence 保留 `:467-473,516`）；`liveConfigPort` entry 缺席 undefined、抛错才异常（`row-kit.ts:110-122`）；`attachToolEvents` ctx.on 缺失静默（`tool-events.ts:363-366`）；`RowContext` 无 on（`row-kit.ts:18-23`）。
- **prepend 必要性**：`pipeline.ts:312-320` waterfall 先注册先跑；前序 listener 可返回 `ask` 不调 `next()`（`hooks-claude-code/src/index.ts:247-252`）；平台插件 `experimental/auto-review/src/index.ts:745-785` 用 `ctx.on('tools/pre-execute', ..., {prepend:true})`。
- **condense 旁路**：`platform/commands.ts:402-428` 直接 `createCuratorModelPort(deps.config, llm)`（405）→`model.complete`（414）→`write.execute({action:'update', actor:user, origin:'command'})`（423），不经 `CuratorService`/`#nominate`/工具门；`#nominate` 仅 `service.ts:379-390` run 调用；`platform/curator-model.ts:14-25` 在 `complete` 内读配置并内联默认；`rows/curator.ts:38-44` 与 `commands.ts:405` 各建端口。
- curator 状态：`domain/curator/report.ts:100` `llm.status` 联合仅 `'off'|'ran'|'unavailable'`；`service.ts:412` 写 `llm: llm.status`；`client/models/curator.ts:36-50` `normalizeCuratorRun` 丢弃 llm；`Curator.tsx:45-72` ResultCard 不显示 message；`commands.ts:142-153` 只打 message；v6 需全链路。
- 诊断：`domain/policy/ports.ts:26-33` `detail: string`（聚合 key）；`routes.ts:80` string；`Diagnostics.tsx:116` 只显示原始 detail；`diagnostics.ts:173` 无 plain 字段；`InMemoryDiagnostics` 200 条（`:32-55`）；`diagnostics.ts:174,179` 动态 `t(AREA_PLAIN[var])`。
- 运行位置：`SettingsField.tsx:58-63` 改回已保存值时隐藏 Save 但 `drafts` 保留；`settings-ops.ts` 仅保存/恢复清 draft。
- 前台/来源：`SessionOrigin='subagent'|'side'|'rewind'`（`session/src/types.ts:133,154`）；`isJobChildSession` active map（`jobs/active-children.ts:15`）；写工具 origin 判定（`memory.ts:221-223`、`skill-authoring.ts:142,218`）。
- 预算实测：rows 1492/1500、platform 3891/4000、shared 2659/2712、domain 18928/30000、client 8192/10000、maxFile 598/600、fn.ge80 29/30、row apply 160/200、`createReviewPorts` 98/100、`SettingsPage` 80、ReviewPage 85、buildRunChecks 90、tests.maxSpec 922/1000、scripts 7404/8000；`review.ts` 227 非空行，迁出 deliver 40+helpers ~30 后约 1422，加接线/runtime/curator 约 1438–1448。
- C2：99/44/360/14-39-44-2（`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661`）；`param-copy` reviewEnabled 现 label「启用自动检查」/hint 待统一；机制全文件 G0 实测。

## 3. 核心设计

### 3.1 配置与唯一快照（domain `model-whitelist/model.ts` + `policy.ts`）

- 字段追加 `reviewConfig` 末尾（volatile）：`review.modelWhitelistMode` 宽松叶子 `z.any().default(false).volatile()`；`review.modelWhitelist` 宽松数组 `z.array(z.unknown()).default([]).volatile()`（G0-6 验证；若平台要求类型化叶子用覆盖合法 JSON 标量/数组的 union，仍不让坏值拒载 row）。
- **`readWhitelist(reader)`**（唯一读取/解析，捕获异常）→ `WhitelistSnapshot {state:'off'|'on-empty'|'on-invalid'|'on', models, count, invalidCount, readError?:true}`：
  - 任一 `get` 抛错 → `on-invalid`、models=[]、count=0、invalidCount=1、readError:true。
  - 成功：mode 字面 false/undefined → 继续解析 list 得到合法子集/坏数，state=`off`（off 不因坏条目拒绝/拦截；供 UI 修复提示）；mode 字面 true → 继续；其他类型 → on-invalid（models=合法 list 子集、invalidCount计数）。
  - list：undefined→[]；数组→逐项校验 `{provider,model}` 非空字符串（trim、忽略多余字段），保序去重（`routeKey`）；有任何坏条目→on-invalid、models=合法子集、invalidCount=坏条目数；非数组→on-invalid、models=[]、invalidCount=1；mode true+合法非空→on；true+空→on-empty。
  - `routeKey(provider,model) = trim(provider)+'\0'+trim(model)`；大小写敏感；展示名不参与。
- **`evaluateEnable(snapshot)`**：`readError`→`{ok:false,reason:'read-error'}`；`invalidCount>0`→`{ok:false,reason:'invalid'}`；`count===0`→`{ok:false,reason:'empty'}`；否则 `{ok:true}`（不看 state；off+合法非空可开）。开启只以它为准；ReviewPage/Section 用 view 的 `enable`。
- 所有规则只在此：`evaluateDelivery`/`evaluateToolGate`/`evaluateGovernanceRoute`/`whitelistView` 只吃 snapshot；aux 入口只读 snapshot；无第二处解析；client 不解析配置。
- 配置在线生效；只经 review 行 configForms 写；默认不写 patch；关闭/恢复失败不删名单；`E3_DEFAULTS.review` 两默认；两字段在 `reviewConfig` 末尾且与 `PARAM_CARDS` 顺序一致。

### 3.2 轮次捕获与自动交付（domain `turn.ts` + `turn-accumulator.ts` + `auto-delivery.ts`）

- **路由记录**：所有会话（含非 audited；bounded TTL/cap；同型/复用 TTL store）在 `attachToolEvents` listener `normalizeSessionFeedEvent` 之后、`sessionAudited` 早退前喂 `routeTracker.observe(sessionId, normalized)`：turn-start→`{started:true,routes:[],last}`；assistant-message→取 `data.message.source`（kind model、provider/model 非空）保序去重、更新 last；无记录→`started:false` 累计；turn-end→同步 `take`+删除（无论 audited/completed）；TTL/cap 清理；不新增 raw 字面量；不改 tool-events。
- **前台**：`foreground = session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；rows 注入 `isForeground(sessionId, session)`；side/rewind 视为前台；G0-8/G0-14。
- **`evaluateDelivery(snapshot, {started,routes,last,foreground,reviewEnabled,reviewMode})`** 顺序：
  1. snapshot.state==='off' → `legacy`。
  2. reviewEnabled===false → `off-by-switch`。
  3. foreground!==true → `{kind:'skip', reason:'not-foreground'}`（**不记诊断**）。
  4. reviewMode==='inject' → `requires-aux`。
  5. started!==true || routes空 || !last → `model-unknown`。
  6. state on-invalid：readError→`read-error`，否则→`config-invalid`；on-empty→`empty-list`；任一 route 不在 models→`not-allowed`；否则 `{kind:'allow', pinned:last}`。
- **`auto-delivery.ts` deps**：`{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`（rows 注入 `injectNotice`；domain 不 `get('agents')`）。`deliverCompletedTurn(deps,{sessionId,session,reasonKind,messages,routes})`：
  - 非 completed：直接既有 `review.turnEnd` 返回（不记白名单诊断；原 notice/aborted/pending debt 行为）。
  - 先 `snapshot=readWhitelist()`（自捕获）；`off`→直接 legacy：既有 `review.turnEnd`；aux plan→`auxQueue.push(..., model: undefined)`；**不读 settings**；不记诊断。
  - 非 off：`try review.settings()`；抛错→记 `config-invalid` skip + 清理 route/messages accumulator + return（**不调 turnEnd**；write gate 独立 fail-closed）；成功→`evaluateDelivery`。
  - `off-by-switch`：既有 turnEnd（无 plan）；无白名单诊断。
  - `skip`：`not-foreground` **不写诊断**；其他 reason 写 `review.model-whitelist-skip`（`{reason,models,allowed}` 截断）；清理 accumulators；**不调 turnEnd**；return。completed 弱/非前台跳过：不结算既有 inject notice window（留待允许强轮/off 后原逻辑）、不合并 pending/aborted debt、不增 completion；重启不变；测试锁定。
  - `allow`：`review.turnEnd`；aux plan→`auxQueue.push(..., model:pinned)`；inject plan 且快照仍非 off→不注入、`ackDelivery(sessionId,plan,false)`、记 requires-aux、return；快照已 off→现有逻辑。
- **rows/review 只接线**：stores/queue、listener（normalize→routeTracker.observe→sessionAudited 早退→消息 accumulator→turn-end 调 auto-delivery→清理）、queue（deps 加 readWhitelist）、view 包 `whitelistView(snapshot, v.mode)`（**用同一次 review view 的 mode**）；`deliver`/判定/清理/通知决策全部 domain；目标 rows ≤1450。
- **aux/ALS**：
  - `context.ts`：`AsyncLocalStorage<ModelRoute|UNKNOWN>`；`ReviewService.run` 外层始终 `runWithReviewModel(modelRoute ?? UNKNOWN, ...)`。
  - `PendingAux.model?`（唯一随队列携带模型）；`createAuxQueue` deps 增 `readWhitelist`；`deliverAuxReview` 入参 `model`/`readWhitelist`（queue 传入，不进 PendingAux）。
  - 入口：先 `snapshot=readWhitelist()`；**off→旧行为**（有 pinned 用 pinned；无 pinned 传 undefined→current()；**不读 settings**）；非 off→`try review.settings()`，抛错→`config-invalid` skip+`ackDelivery(false)`+诊断+return；再检 `reviewEnabled===false`→review-disabled；`reviewMode==='inject'`→requires-aux；on-empty→empty-list；on-invalid→config-invalid；`!model`→no-pinned；不在 models→not-allowed；skip 均不调 LLM/不通知/ack(false)/诊断；allow→`createPorts(llm,agent,tools,model)`→`review.run({modelRoute:model})`。
  - `ackDelivery(false)`（aux）：cadence 债务保留、completion one-shot 回滚；下一允许强轮再排；不产生 notice。
  - `review-aux` `createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? current()`；98–100 行。运行中开模式旧 aux 写被 UNKNOWN 拒；off 哨兵忽略。

### 3.3 写入门禁（runtime 挂载；prepend；platform 无白名单逻辑）

- **挂载**：`rows/runtime.ts` apply 内在 `ctx.provide('evolution', host)` **之前**调用 `attachModelPolicyGate(ctx, deps)`；失败必须抛/回滚，runtime apply 失败（memory/skill 行无 `evolution` 服务；不出现“启用却无门”）。deps：`get`（读 `sessionProjections`）、`diagnostics`、`currentReviewModel`、`evaluateToolGate: (call)=>domainEvaluateToolGate(readWhitelist(config), call)`；platform 不传/不读 config、不维护工具名单。
- **platform/model-policy.ts**（~35–50；不 import domain）：
  - `ctx.effect(() => { if (typeof ctx.on !== 'function' || typeof ctx.effect !== 'function') { diag attach-failed; throw }; ctx.on('tools/pre-execute', handler, { prepend: true }) })`；**必须 prepend 成功**；缺失/抛错→`model-whitelist.attach-failed` 诊断+throw。
  - handler 对**每个** tool call：采 `{tool:exec.name,args:exec.arguments,pinned:currentReviewModel(),lastUsed:readLastUsed(get,exec.agent?.session),requestHeader:readRequestHeader(exec.agent?.session)}`（校验/异常→null；不读 current/pending）→`evaluateToolGate(call)`；allow→`next()`；deny→diagnostics 记录（detail=JSON string）+返回 `{kind:'deny',reason,info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}}`；不误调 next。
  - 每 tool 一次 `readWhitelist`（两次 get+纯解析）；off 仍执行（无 fast path 复制规则）；G0-10 实测；如需性能优化在 domain 加只读缓存，仍单一权威。
- **domain `evaluateToolGate(snapshot, call)`**：
  - off→allow；受管工具仅 `memory`、`skill_manage`，其它 allow；`skill_manage`：args.action∈{inspect,list,review}→allow（只读不要求模型/名单），其余（缺失/非字符串/未知/feedback/pin/unpin/extract 等）→写；`memory`→写。
  - 路由：pinned===UNKNOWN→undefined（model-unknown）；pinned route→用；否则 lastUsed→requestHeader→undefined；绝不 current/pending。
  - 判定：on-invalid→`config-invalid`（readError 时 `read-error`；snapshot.readError 区分）；on-empty→`empty-list`；route undefined→`model-unknown`；不在 models→`not-allowed`；on 且命中→allow。
  - 返回 `{allow:true}` 或 `{allow:false, reasonCode, reason:<完整模型可见英文>, diagnostic:{tool,action?,model,reason}}`；reasonCode ∈ `not-allowed|model-unknown|empty-list|config-invalid|read-error`；模板见 COPY-DECK §5（全部含 [PROTECTED]、双语设置路径、tool/action、model 或 unknown、do not retry；无省略号）；G0 快照测试。
  - 覆盖 native/PTC/aux/无 agent；readError/坏名单/未知→拒；只读/其它工具放行（§1.3）；不改工具描述/schema/assets；无新 error code。
- **ALS 归属**：aux 内 pinned/UNKNOWN 优先；foreground/PTC 投影 lastUsed→requestHeader；current()/pending 永不参与；UNKNOWN 仅 aux 运行（含旧 aux）。

### 3.4 仅 aux、curator（含 condense）、手动路径

- **仅 aux**：白名单 on 自动复核只接受 aux；`reviewMode` 取 `review.settings()` 归一；UI 阻止/提示/实际值显示/「改为插件内辅助」/恢复已保存值；关闭不自动回滚；手工 inject+白名单：自动复核不运行、写门/curator 门仍生效；页头/Section 按 §3.6。
- **curator 统一门**：
  - `platform/curator-model.ts` 导出唯一 `readGovernanceRoute(config): ModelRoute`；`createCuratorModelPort(config, llm, route?)` 使用传入 route 或 helper；`complete(input, route?)` 用给定 route（否则 helper）；默认字面量只在此 helper。
  - `CuratorService` deps 增 `governanceGate?: () => {allowed:boolean; route:ModelRoute; reason?:string}`（rows 注入；内部 `evaluateGovernanceRoute(readWhitelist(host.config), readGovernanceRoute(host.config))`）；**零参**，一次解析同时决定判定与调用 route。
  - `#nominate`：先判 `model===undefined`→现有 `NEEDS_LIVE_SESSION`/unavailable（优先，不调 gate）；再 `gate()`；拒绝→不调模型、返回/标记 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST'}`+诊断 `curator.model-whitelist-skip`（route/reason）；允许→`model.complete(input, gate.route)`；确定性规则/输出照常；缺省无 gate→allow（兼容旧测试，port helper 解析）。
  - **`condense` 收进 domain `CuratorService.condense`**：`commands.ts` 只取 `evolutionCurator` 调 `condense({name, dryRun, signal, write})`（薄壳，不建端口/不调模型/不写）；domain 先判 model 存在（`NOT_IMPLEMENTED` 优先）→同一 `governanceGate`→拒绝则 skipped/MODEL_WHITELIST、不调模型、不写、返回白话 message（dry-run 同样不调）；允许则用 gate.route 调 `model.complete({prompt,...}, gate.route)`→空输出/写回沿用现有逻辑（`write.execute` 端口由 commands 传入，domain 只依赖结构接口）；诊断记录。
  - 覆盖：自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense` 全部经同一 `CuratorService`+gate；merge 命令不走；用户非模型动作不拦。
  - 状态/展示：`report.ts` `llm.status` 联合加 `'skipped'`；`service.run()/status()/CuratorRunResult` 保留 `llm`；`normalizeCuratorRun` 保留；`ResultCard`/命令显示 message（跳过文案见 COPY-DECK）；G0-11 五场景：自动 tick（不在名单→不调模型、skipped/MODEL_WHITELIST、确定性规则一致、诊断）、手动 curator run、工作台 curator.run、condense（名单外/空/非法/readError：model 调用 0、无写入、输出跳过）、治理模型在名单→正常；断言默认字面量只一处、判定 route==调用 route、缺省无 gate 兼容、`model===undefined` 优先。
- **手动 review/learn/--deep**：自动门控不拦；手动 review 当前模型执行、弱写被拒；`--deep`/nominate job prompt 只读；job child 工具面 G0-8；不提前写“无绕道”。
- **文件/外部同步**：§1.3。

### 3.5 启用、空列表、非法与恢复默认

- 开启：`evaluateEnable(snapshot).ok` 必须 true；否则按 `enable.reason`：read-error→alert `无法读取模型白名单配置，暂时不能开启；请重试或检查配置服务。`；invalid→`模型白名单配置无效，请先打开选择模型重新保存，再开启。`（展开面板）；empty→`先选择至少一个模型，再开启白名单模式。`（展开面板）；ok 时若生效 reviewMode=inject→`白名单模式只支持「插件内辅助」。请先把运行位置改为「插件内辅助」。`；ok 且无 dirty/busy/reviewModeDraft→`mutate(set mode=true)`（不看 state；off+合法非空可开）。开关回弹+alert。
- 非法名单：Section 按 state/readError/invalidCount 显示警告与修复动作；面板初始化 `draft=enableView.models`（合法项）；`invalidCount>0` 时 `dirty=true`、保存可用于规范化（即使勾选不变）；取消/关闭不写；恢复默认确认；运行时 deny-all/跳过；模式关+坏条目=off+invalidCount>0 中性提示。
- 恢复默认：**任何非空名单**先内联确认（模式开 `关闭白名单模式并清空模型白名单？`；模式关非空 `清空模型白名单？`；on-empty+空保存+草稿：有草稿 dirty 先按面板 dirty 规则；无草稿且 mode on→`关闭白名单模式？` 仅关模式；mode off+空保存且无草稿→按钮禁用并说明“没有可清空的模型”）；确认按钮默认焦点 `取消`；模式开安全顺序：先 `set mode=false`（失败→中止、无变化、`关闭白名单模式失败，未清空模型白名单。请重试。`），成功后 `unset list`（失败→mode off+名单保留、`已关闭白名单模式，但清空模型白名单失败；请重试。`）；不依赖多 op 原子；取消不变。
- 模式关可预先配置/清空（清空确认）；不改运行位置。

### 3.6 诊断、状态与可解释性

- **view**：`whitelistView(snapshot, reviewMode)` = `{state, count, invalidCount, models, reviewMode, readError, enable}`；`reviewMode` 取同一次 review view 的 `v.mode`；`reviewEnabled` 由现有 `enabled`；`ReviewViewPayload.whitelist` 可选；旧宿主无该字段→不渲染 note/Section（同版发布保证存在）。
- **状态优先级（唯一 `reviewHeadline({enabled, whitelist})`：ReviewPage headNote/detail 与 Section 共用同序）**：
  0. `whitelist.readError===true` → `无法读取模型白名单配置：自动复核不会运行，模型通过插件写入也会被拒绝。请重试或检查配置服务。`
  1. `state==='on-invalid'`（非 readError）→ `白名单模式已开启 · 模型白名单配置无效：自动复核不会运行，模型通过插件写入也会被拒绝`
  2. `state==='on-empty'` → `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件写入也会被拒绝`
  3. `enabled===false` 且 state on/on-empty/on-invalid（非 readError）→ `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件写技能或记忆`
  4. `state==='on'` 且 reviewMode inject → `白名单模式仅支持「插件内辅助」 · 自动复核不会运行；名单外模型通过插件写技能或记忆仍会被拒绝`
  5. `state==='on'` 正常 → `自动复核已开启 · 仅白名单模型（{n} 个）`
  6. `state==='off'` → 现有 `自动复核已开启/已停用`；Section `白名单模式已关闭`；invalidCount>0 时中性修复提示（不声称拒绝/生效）。
  - readError 优先于一切（不断言已开启/不显示停用，先解决读取）；enabled=false 优先于 inject；invalid/empty 优先于 disabled；Section 同序。
- **诊断（detail 仍为 string）**：所有白名单诊断 `detail=JSON.stringify(对象)`，序列化前截断（models 每项 provider/model 总长≤80；字段短）；record area/code 不变：
  - `review.model-whitelist-skip`：`{reason,models,allowed}`；reason ∈ `requires-aux|model-unknown|empty-list|config-invalid|read-error|not-allowed|no-pinned|review-disabled`（**not-foreground 不记**）；off 不记。
  - `model-whitelist.tool-denied`：`{tool,action?,model,reason}`；reason ∈ `not-allowed|model-unknown|empty-list|config-invalid|read-error`。
  - `curator.model-whitelist-skip`：`{route,reason}`。
  - `model-whitelist.attach-failed`：`{reason}`（诊断后 throw）。
  - 重启清空；200 条环形；文档/诊断页提示“本次运行期间保留，重启清空”。
- **诊断白话**：`AREA_PLAIN` 加 `review`→`复核`、`model-whitelist`→`白名单`；client `plainWhitelistDiagnostic(area,code,detail)`：`try JSON.parse`（失败→raw only）；返回 `{plain, raw}`；`Diagnostics.tsx` 对识别成功显示白话主行+raw 折叠/次行，未知 code 原样；不扩 `buildRunChecks` 90 行；`t(AREA_PLAIN[var])`/动态 key 由静态测试覆盖。
  - skip：`自动复核已跳过：{plainReason}（模型：{models|未知}）`；plainReason：not-allowed→`本轮使用了名单外的模型（{models}）`、model-unknown→`无法确定本轮使用的模型`、empty-list→`模型白名单为空`、config-invalid→`模型白名单配置无效`、read-error→`模型白名单配置无法读取`、requires-aux→`白名单模式只支持「插件内辅助」`、no-pinned→`排队中的复核没有固定的执行模型`、review-disabled→`自动复核已停用`。
  - tool-denied：`模型通过插件写入被拒绝：{toolText}；原因：{reasonText}`；reasonText 分支：not-allowed→`模型 {model} 不在白名单`、empty-list→`模型白名单为空`、config-invalid→`模型白名单配置无效`、read-error→`模型白名单配置无法读取`、model-unknown→`无法确定本次调用的模型`；toolText：memory→`保存/修改记忆`；skill_manage 写→`技能写操作（{action}）`（缺 action→`技能写操作（未指定动作）`）；未知回退 raw。
  - curator：`自动整理用模型挑选候选已跳过：负责挑选的模型（{route}）不在白名单或名单无效`；attach-failed：`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看诊断。`
- **工具被拒**：模型见 `Error: [PROTECTED] …`（COPY-DECK §5 完整逐字模板，5 reason × 2 tool；含双语路径/tool/action/model/do not retry）；durable `info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}`；无用户弹窗/无会话注入；诊断页有聚合记录；复核页无“最近跳过/被拒”（已砍）；界面不保证模型向用户转述；不显示当前会话模型。
- 只读/遥测/文件旁路/不持久在更多说明与 docs 写明。

### 3.7 失败/竞态矩阵（v6 增补）

| 场景 | 自动复核 | 直接模型写 / curator |
|---|---|---|
| off（默认），含 inject/轮中加载/空坏名单/`settings()` 抛错 | legacy：不读 settings、不记诊断、原 turnEnd、aux 无 pinned 旧 current() | 全放行；curator 不门控（含 condense） |
| on；稳态同模型多轮 | assistant source 命中→触发；pinned=last | 命中→允许 |
| on；单模型弱轮/名单外 | 不触发；不调 turnEnd；诊断 not-allowed | deny；无写入 |
| on；混合轮（任一 assistant 不在名单） | 不触发；诊断列 routes | 每次按所属模型判定 |
| on；子代理/job child | 不触发 not-foreground；**不记诊断**；不调 turnEnd | 写门按自身模型；job child 只读；子代理弱拒/强允 |
| on；轮中加载 started=false/无 assistant | model-unknown（诊断） | 投影/请求头；未知拒 |
| on；空/非法/readError | skip empty-list/config-invalid/read-error；写全拒 | deny empty-list/config-invalid/read-error；readError 文案专用 |
| on；`reviewMode=inject` | requires-aux；不注入；turnEnd 后变 inject 也不注入（ack false） | 写门仍生效；curator 门仍生效 |
| on；completed 弱/非前台 + notice/pending debt | 不调 turnEnd；notice 不结算（留待允许强轮/off）；pending 不合并；completion 不增；重启不变 | — |
| on；非 completed（aborted/error） | 原 turnEnd（不记白名单）；含 settings 抛错亦原行为（不读 settings） | 按模型 |
| on；`review.settings()` 抛错（completed） | config-invalid skip；不调 turnEnd；诊断 | — |
| on；旧 aux 队列无 pinned/pinned 越权/入口 disabled/inject/empty/invalid | skip 对应 reason；不调 LLM/不通知/ack(false)（cadence 保留、completion 回滚）；诊断 | — |
| on；旧 aux 已运行后模式才开 | ALS=UNKNOWN；写工具 deny model-unknown；不半途终止 | 旧 aux 调用拒；直接调用按投影 |
| on；强轮入队后切弱模型 | pinned P；通知按 P | 新弱模型直接拒；aux 内 pinned 允许 |
| on；aux 入口 settings/readWhitelist 抛错 | snapshot off→旧行为不读 settings；非 off+抛错→config-invalid skip+ack(false)+诊断；不静默 | — |
| on；aux 运行中切 inject/disabled | 已启动不半途终止；后续写按 live 拒；边界文档 | — |
| on；curator 自动 tick/手动 run/工作台 curator.run | — | gate 拒绝→skipped/MODEL_WHITELIST+诊断；不调模型；确定性规则照常；报告/UI 可见；治理模型在名单→正常 |
| on；`/evolution condense` | — | 同上；不调模型、不写、输出跳过文案；dry-run 也不调；model 不可用先 NOT_IMPLEMENTED |
| on；feedback/pin/unpin | — | 写拒绝（skill_manage 写） |
| on；手动 review/learn/--deep | 自动门控不拦；弱写仍拒；job 工具面 G0-8 | 按模型/curator 门 |
| on；bash/write/edit/run_code 改物化文件/DB/外部同步 | 不在范围（§1.3） | 不在范围 |
| on；只读 skill/skill_search/skill_manage inspect/list/review/memory | 不拦；仍记 usage/read-evidence | 允许 |
| on；review 模块未激活/读返回 undefined | off（随模块关闭；G0-9；不称无条件 fail-closed） | off；不称无条件 |
| on；读取抛错 | on-invalid+readError；skip/deny；ReviewPage/Section 专用文案 | deny read-error |
| on→off / off→on | 按当前快照；off 旧 aux 忽略哨兵；模式 on 旧 debt 由下一允许强轮处理 | 按当前快照；condense 随 mode |

## 4. 用户可见状态与文案

- `COPY-DECK.md` v6 为唯一中文母稿与 8 语清单（约 70–80 条新增 key，含 2 字段、Section/面板/告警/复核页/诊断动态映射/工具错误 5 reason×2 tool/curator skipped 文案/恢复失败/运行位置反馈/attach-failed）。
- 主 Hint 短；长规则/边界折叠；不出现内部词；「自动复核」统一，reviewEnabled label「启用自动复核」；「自动整理」仅 curator；「通过插件工具」统一。
- 复核页头/Section 共用 `reviewHeadline` 优先级（readError > invalid > empty > disabled > inject > normal > off）；无“最近记录”；诊断白话+原文；设置卡不显示当前会话模型；前台解释与运行位置区分。

## 5. UI 设计（卡级 Section；单状态机；无搜索）

### 5.1 位置与渲染

- review 卡 8 字段不动；之后、兼容脚注之前 `ModelWhitelistSection`：`<section role="group" aria-labelledby>`、`<h4>只允许指定模型自动复核（白名单模式）</h4>`、说明、`<details>更多说明</details>`、开关、白名单模型字段、内联状态/警告/成功；目录面板内联。
- `PARAM_CARDS` review 10 字段（8 C2 `f` + 2 V1 `v1`，追加末尾，`section:'model-whitelist'`/bucket V1）；`SettingsCard` 对 section 字段不交 `SettingsField`，由 Section 渲染；`SettingsCard` 传 snapshot/whitelistView/drafts/busy/onDirty；dirty 由 `SettingsPage` 持有（折叠拦截）；Section 只维护自身表单/面板状态；`SettingsPage` **≤80**（逻辑进 controller/actions）；`SettingsCard` <80。
- 新文件：`client/platform/model-catalog.ts`（~60–90）；`client/workbench/settings/model-whitelist-controller.ts`（hook `useModelWhitelistSettings`：snapshot/view/draft/busy/notice/revision/目录代际/`reviewModeDraft` 等值清理；~280–380，函数 <80）；`ModelWhitelistSection.tsx`（~180–260，函数 <80）；`model-whitelist-actions.ts`（~140–200，函数 <80：toggle/saveReviewMode/saveRoutes/reset，含 `evaluateEnable` 分派、被拒清 draft、安全顺序、revision 重试）；`client/models/review-whitelist.ts`（`reviewHeadline`/`sectionHeadline`/`plainWhitelistDiagnostic`/`reviewModeDraft` 纯辅助，函数 <80）；`client/i18n/catalog/whitelist.ts` 或 pages 块（~70–80 key ×8）；`params.ts`/`param-copy.ts`/`SettingsCard`/`SettingsPage`/`Review.tsx`/`diagnostics.ts`/`Diagnostics.tsx`/`client/models/curator.ts`/`Curator.tsx` 小改。
- 无搜索/全选/清空全部/硬上限/面板内 X/面板内恢复默认/当前会话模型；chips 只读（前 3 + `还有 {m} 个`，`min-width:0;overflow-wrap:anywhere`；390 不溢出）。

### 5.2 面板状态与草稿

1. 打开：`draft=whitelistView.models`（合法已保存集）；`invalidCount>0`→`dirty=true`（保存=规范化修复）；无改动无坏条目保存禁用；`on-empty`+空保存且无草稿：保存禁用/恢复默认按 §3.5。
2. 目录加载/刷新/失败只影响标签/候选/分组，不改 draft；刷新不重置勾选、保留草稿新增项。
3. 已选三组：①已保存且目录可见；②已保存但暂时无法核对（加载中/整体失败/无服务/provider failures）或 ready 找不到（`已保存但当前目录里找不到`）；③本次草稿新增但当前目录找不到（`草稿中新增但当前目录里找不到`，未保存，可取消/保留）；`已选 N`=draft 总数；`savedCount` 另计；不混标“已保存”。
4. provider failures：专属可取消项 + `这个提供方的模型目录读取失败，暂时不能从这里新增；已保存的仍保留。`；failures 汇总底部；有 failures 且 groups 空→先显示 failures，并说 `暂时没有可新增的模型；已保存的仍保留。`，不显示“没有可选模型”误诊；无 failures 且空 groups→`当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。`
5. 整体失败/无服务：已保存项仍可取消；保存可用（含坏条目修复）；绝不清空；加载中不标不可用。
6. 保存中全冻结（面板/开关/运行位置/折叠/恢复默认/取消/Esc）；`保存中…`；失败留面板/草稿+`role=alert`；保存后回读：config form snapshot + `review.view` 刷新；`matchesHost` 校验 `whitelist.models`/state/enable 与预期；回读失败保留草稿+`保存失败，请重试。`；generation 防陈旧。
7. revision：打开捕获 `draftRevision`；保存/恢复带 revision；冲突 `设置已被其他改动更新，请查看最新值后再保存。`，保草稿、刷新最新 snapshot/revision/whitelistView，可**最新 revision** 重试/取消；冲突后若 reviewMode 已变 inject/名单空/readError，按 §3.5 提示不覆盖。
8. 坏条目修复：`draft=valid models`；`invalidCount>0` 警告 + `打开选择模型`（保存规范化）或确认恢复默认；无勾选变化也可保存修复；取消保持原值；不静默丢弃。
9. 折叠/卸载：dirty/busy 阻止折叠/改开关/改运行位置；`SettingsPage` 持 dirty；Esc/取消 dirty→`放弃未保存的模型选择修改？`（默认焦点「继续编辑」；Esc 关确认回面板；放弃后焦点回触发按钮）；保存中不响应。
10. 目录文案/空态/加载/失败/未知/failures/三组以 COPY-DECK 为准。

### 5.3 交互守卫

- **`reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== 实际已保存值`**；`onDraft` 等值清 draft；`saveReviewModeAction` 被拒清 draft；Section 提供 `恢复已保存值`（清草稿、回显示实际值）；面板 dirty 改运行位置提示 `先保存或取消模型选择，再修改运行位置。`；busy `正在保存，请稍候。`。
- 开关：`dirty || busy || reviewModeDraft` 禁用/阻止+提示（`先保存或取消模型选择，再切换白名单模式。` / `先保存或取消运行位置修改，再切换白名单模式。`）；否则先取最新 `whitelistView`：`enable.ok===false` → 按 `enable.reason` alert/展开面板（read-error/invalid/empty，见 COPY-DECK）；`reviewModeEffective==='inject'` → alert 先改；否则 `mutate(set mode=true)`；成功内联；失败回弹。
- 关闭：`mutate(set mode=false)`；不改运行位置/名单；提示 `已保存的模型名单已保留；运行位置保持当前值。`。
- 运行位置：mode on 且目标 inject→阻止、清 draft、回显示存储值、alert；mode on 且存储 inject 手工+选 aux→允许并清 draft；关闭模式→原逻辑；`改为插件内辅助` 成功/失败反馈。
- 白名单开关/列表保存/重置/运行位置均经 `model-whitelist-actions.ts`，不直接 `saveFieldAction`；其他字段不变；`reviewEnabled` 保存后刷新 view。
- 只读/unavailable：Section 全禁用 + 既有说明；`whitelistView` 缺失（旧宿主）不渲染 Section/Note；`review.view` 经 controller 加载/刷新（复用现有 workbench 请求/失效机制；保存/切换/重置后刷新；G0-7 真机验证）。

## 6. 分层、预算、账（v6）

### 6.1 文件/依赖

```
domain/model-whitelist/
  model.ts       ModelRoute / UNKNOWN / WhitelistSnapshot / ToolGateCall / Decision / routeKey
  policy.ts      readWhitelist(reader)（唯一读/解析）；evaluateEnable(snapshot)；
                 evaluateDelivery(snapshot,ctx)；evaluateToolGate(snapshot,call)（唯一受管工具/只读/路由/5 reason 文案）；
                 evaluateGovernanceRoute(snapshot,route)；whitelistView(snapshot,reviewMode)
  context.ts     AsyncLocalStorage<ModelRoute|UNKNOWN>；runWithReviewModel/currentReviewModel
  turn.ts        TurnRouteTracker（observe/take/TTL/cap）
domain/review/
  service.ts     run 可选 modelRoute；runWithEditRound 外层始终 runWithReviewModel(modelRoute ?? UNKNOWN)（~4 行）
  auto-delivery.ts  新：completed 轮交付编排（off legacy 先判/不读 settings；settings 抛错 skip；foreground；inject；routes；allow；skip 诊断；post-inject；auxQueue pinned；injectNotice/ackDelivery 注入）
  aux-delivery.ts  model/readWhitelist；snapshot off→旧行为不读 settings；非 off try settings；skip/ack/diag；不吞错
  aux-queue.ts     PendingAux.model；deps.readWhitelist；push 透传；外层 catch 诊断
  turn-accumulator.ts  迁 messageTextChars/emptyTurn/recordOf + 复用 TTL store
domain/curator/
  service.ts       #nominate/新增 condense 共用 `governanceGate`（零参→{allowed,route,reason?}）；model 缺失先于 gate；skipped/MODEL_WHITELIST；condense 收进 domain（model.complete(input, route) + write 端口）
  report.ts        llm.status 联合加 'skipped'（G0/类型）
  run.ts           保留 llm/消息（渲染所需）
platform/curator-model.ts   唯一 readGovernanceRoute(config)；createCuratorModelPort(config,llm,route?)；complete(input,route?)；默认字面量仅 helper
platform/model-policy.ts    新（~35–50）：ctx.on('tools/pre-execute',handler,{prepend:true})，必须 prepend 成功否则 attach-failed+throw；采集 raw call/投影/ALS；调 domain evaluateToolGate 回调；diagny+info；不 import domain、不读白名单配置/不筛工具
platform/review-aux.ts      createReviewPorts(...selection?) 用 selection ?? current()；98–100 行
platform/commands.ts        condense 薄壳：serviceOf('evolutionCurator').condense({name,dryRun,signal,write})；不建端口/不调模型/不写；其他不变
rows/runtime.ts             attachModelPolicyGate（在 provide('evolution') 前；失败抛/apply 失败；deps get/diagnostics/currentReviewModel/evaluateToolGate；+4~8 行）
rows/review.ts              只接线：stores/queue/listener(normalize→routeTracker.observe→sessionAudited 早退→accumulator→auto-delivery→清理)/view 包 whitelistView(v.mode)/readWhitelist 闭包/injectNotice；目标 ≤1450
rows/curator.ts             注入 governanceGate（readGovernanceRoute+readWhitelist+evaluateGovernanceRoute）；+2~4 行；不删/不换 model 端口
rows/memory.ts / skill-authoring.ts  不改
shared/contract.ts          ReviewViewPayload.whitelist 可选（state/count/invalidCount/models/reviewMode/readError/enable）；PARAM_CATALOG V1 2 行；注释 C2 99+V1 2
client/...                   §5.1（含 client/models/curator.ts、Curator.tsx 对 skipped/llm/message 的处理）；无 domain/platform import/无 raw fetch
```
- 依赖：domain 不 import platform；platform 不 import domain（deps 回调）；rows 可 import 两者；client 只自身/shared/ui-primitives；无新服务/row/route/error code；配置单源 review 行；写门跨行只读、不复制/不双写；client 无白名单 parser；治理路由单次解析。

### 6.2 预算（AST 实测；`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）

| 桶 | 实测/上限 | 余 | v6 目标 |
|---|---|---|---|
| rows | 1492/1500 | 8 | 迁出 deliver 40+helpers ~30 → ~1422；接线/runtime/curator ~+16–26 → **≤1450**（R11 实测可达 ~1438–1448）；AST 实测；超限停下 DCR |
| platform | 3891/4000 | 109 | model-policy ~35–50；review-aux 98→≤100；commands condense 薄壳净减/持平；curator-model helper 小改 |
| domain | 18928/30000 | 11072 | model-whitelist ~170–220（snapshot/evaluateEnable/turn/context）+ auto-delivery ~80–110 + 迁入 helper ~30 + curator #nominate/condense/状态 ~35–50 + aux/queue/service ~25；充足 |
| shared | 2659/2712 | 53 | whitelist view 类型 4–8 行 + V1 catalog；够 |
| client | 8192/10000 | 1808 | 组件/controller/actions/catalog/8 语（~70–80 key）/curator skipped 显示 ~750–1050；函数 <80；不碰 maxFile |
| fn.ge80 | 29/30 | 1 | 新函数全部 <80；`SettingsPage` 保持 ≤80；`SettingsCard` <80；ReviewPage 85/buildRunChecks 90/createReviewPorts 98 不超 100 |
| row apply | 160/200 | 40 | rows/review 减负；runtime 108→≤116；curator apply 小改（gate + condense 不增 rows apply） |
| tests.maxSpec | 922/1000 | 78 | 新 spec 拆 domain snapshot/auto-delivery/curator gate+condense/rows review/platform prepend/client section+8 语；每个 <1000 |
| scripts | 7404/8000 | 596 | verify-parity V1、动态 i18n 测试若改，计数 ≤8000 |

### 6.3 C2 冻结 + V1 桶（不变，显式 DCR）

- C2 99/44/tier 14-39-44-2/`C2.locale.e3` 44/`PARAM_CARDS` C2 `f(` 44 不动；新增 `V1_PARAMS='review.modelWhitelistMode:E3,review.modelWhitelist:E3'`，`PARAM_CATALOG` 101（99+2），`V1.params.*` 2 新 id → `EXPECTED_REQUIREMENTS` 362、sha 重算、G06 259→261/6/95；E3 copy 并集 46；`PARAM_CARDS` 10（8 C2 `f`+2 `v1`）；volatile 46；`/evolution params` 101；commands/routes 101（99+2）；`settings-save` 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`i18n` 46；`config-schema` 46+顺序+E3_DEFAULTS；docs configuration/commands/features/tools/errors/security-and-operations/developer/README；freeze 重基线+新文件入 scope；assets 不变；一次显式 DCR。

### 6.4 测试矩阵（重点）

- domain：`readWhitelist` 五场景/坏条目/非布尔/readError/去重/trim/routeKey；`evaluateEnable`（off+合法非空 ok、off+空、off+坏条目、readError、on 坏空）；`evaluateDelivery` off legacy（settings 不读/抛错仍旧行为）、on+settings 抛错、foreground/not-foreground（无诊断）、inject、model-unknown、empty/invalid/read-error/not-allowed、allow；`evaluateToolGate` off/on/readError/坏、5 reason×2 tool 完整文案快照、受管工具仅 domain、SKILL_ACTIONS 14 穷举、UNKNOWN、pinned>lastUsed>requestHeader、非受管；`whitelistView` 同次 mode/readError/enable；curator snapshot。
- auto-delivery：off 不读 settings/aux 无 pinned；settings 抛错；skip 无 turnEnd/债务/completion/notice/诊断（not-foreground 无）；completed 弱/非前台+notice/pending/重启；非 completed 原 turnEnd；inject 竞态 ack false；allow pinned；injectNotice 注入；rows 预算 AST。
- aux/ALS：off 不读 settings、旧行为；非 off settings/read 抛错 skip+ack+diag；skip 全 reason；ack(false) cadence 保留/completion 回滚；UNKNOWN 运行中开模式；并发/嵌套；createPorts 4 参。
- platform pre-execute：**prepend** 在 ask listener 前执行（ask/approval/body 0 次）；`ctx.on` 缺失/不支持 prepend→attach-failed+throw（runtime apply 失败→无 evolution 服务）；root 覆盖 native/PTC/aux/子代理/无 agent；deny 文本/info/durable；platform 不读白名单配置/不筛工具/每 tool 调 domain；性能 smoke。
- curator：`governanceGate` 零参/单次 route；model 缺失先 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED；gate 拒绝→不调模型、skipped/MODEL_WHITELIST、诊断、确定性规则一致；治理模型在名单→正常；自动 tick/手动 run/工作台 curator.run/condense（含 dry-run/空输出/写回失败）；condense 被拒 model 0 次/无写/输出文案；`report.ts` 类型/normalizeCuratorRun 保留 llm/ResultCard/命令显示；默认字面量仅 helper、判定 route==调用 route；缺省无 gate 兼容；merge 不管。
- UI/8 语：`reviewHeadline` 优先级（readError > invalid > empty > disabled > inject > normal > off）；`evaluateEnable` 分派（off+合法开、readError/invalid/empty 阻断与 alert）；`reviewModeDraft` 等值清 draft/被拒清/恢复已保存值/提示；面板三组/部分失败/failures+空 groups/坏条目修复/恢复安全顺序/确认焦点/Esc 二次确认/折叠/busy/回读失败/revision 最新重试；诊断 JSON parse 失败/超长/缺字段→raw；工具错误模板快照；8 语静态 key 测试覆盖全部 `t()` 字面量+动态 key（AREA_PLAIN/plainReason/toolText/工具错误/curator skipped/面板状态）；390 长名/chips；旧宿主无 whitelist 不渲染；curator skipped UI 可见。

## 7. 替代方案

C′（采用）：单一 `readWhitelist` snapshot + `evaluateEnable` + assistant source 轮次 + pinned/UNKNOWN ALS + runtime prepend root pre-execute + domain 单入口 + auto-delivery domain + curator `#nominate`/`condense` 同 gate + `readGovernanceRoute` 单次解析 + 卡级 Section/单状态机 + C2 冻结/V1 桶 + 无 lastSkip + 文件/sandbox 边界。D 写层门禁/双轨、E 隐藏工具、F current/request-header、G lastSkip、H C2+2、I 写门挂 review、J 自动改 reviewMode/空列表 panic/手输/独立卡、K curator 不处理、L 文件工具也拦（需平台沙箱）均否；不可删/不可换端口省事；condense 不留在 platform 旁路；prepend 失败不降级。

## 8. 阶段、G0 与发布门槛

- G0-1 projection（root/PTC/aux/子代理/重启）；G0-2 assistant source/重试/混合/轮中加载；G0-3 **prepend** 前置 ask listener 回归 + root 覆盖/时序/deny/info/durable/无 agent/监听器真注册/SKILL_ACTIONS 穷举；G0-4 ALS pinned/UNKNOWN 并发/嵌套/旧 aux 运行中开模式；G0-5 fresh profile `remote.models`（api/remotes；失败→加包 G05 或 host 路由，不手输）；G0-6 configForms 宽松 schema `.volatile()`/mutate/顺序/默认/revision/回读/坏值不拒载/`unset+set`；G0-7 rc5 设置页基线 + `review.view` 刷新/失败链路；G0-8 `--deep`/learn/nominate/merge/job child 工具面 + 前台 origin/job 活跃窗口/子代理写；G0-9 五场景（off/on/empty/invalid/readError/absent）+ 写门挂载/prepend 失败语义 + 旧宿主 view；G0-10 AST 预算/函数/volatilePaths/`v1(...)`/动态 i18n；G0-11 curator 五路径（自动/手动 run/工作台/condense/dry-run）四判据 + skipped 类型/报告/UI + 默认 route 单一/同 route；G0-12 读取抛错/非布尔/坏列表/降级升回/view 回读失败/诊断坏 JSON；G0-13 notice/pending debt/aborted/重启；G0-14 前台/子代理/job child 自动复核（无诊断）与写门矩阵；G0-15 动态 8 语 key/静态测试/COPY-DECK 对齐。
- **Slice 1（host/domain/platform/配置/账，测试全绿，不发布）**：domain snapshot/policy/context/turn/auto-delivery；review service/aux/curator（#nominate+condense/skipped）；platform model-policy（prepend）/curator-model/commands 薄壳/review-aux；rows runtime/review/curator；shared ReviewViewPayload；config schema + PARAM_CATALOG V1 + verify-parity V1 基线 + 计数/测试/文档/freeze 同次落地；全量 tests+G01/G05/G06+G0-1..4/G0-9..14；无 UI 发布。
- **Slice 2（UI，同版本内，不单独发布）**：Section/controller/actions/catalog/headline/curator skipped UI/diagnostics 白话+原文/8 语/390；tests + rc5 真机设置页/切换/坏名单/readError/失败/冲突/折叠/运行位置/复核页/诊断/curator；G0-5/6/7/10/15。
- **Slice 3（发布级，后续版本）**：同版本/同 tag 同时含 host+tools+UI（tag 内容断言）；独立发布复核；**registry 新装 fresh profile**（新版本号，不与 0.78.0 混装）；rc5 fresh 真机全矩阵；三层验收：fake 集成 / rc5 真机宿主 / **至少一次真实提供方**（名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒；可判定断言；拿不到则发布说明标“未验证真实模型”，不能用 mock 代替）；8 语母语/390 de/ru/暗色/读屏截图或明示未验；README/docs/errors/tools/security 更新；G0-8/G0-11 回写；不移动 v0.78.0。
- **评审通过标准**：三位全新上下文独立评审者均 `pass` 或 `pass-with-nits`（无高/中阻塞）才通过；`changes-required` → 回查、修订升版、重拉三位全新评审者，直到通过；不得以“可后置/不影响首版”放行架构债/静默失败/未验证硬声明；外部边界须显式文档化并获认可。

## 9. 仍需注意/未验证（v6）

- G0-1..G0-15 全部未真机；prepend 第三参支持、condense domain 化、`llm.status='skipped'` 状态机/UI、`complete(input,route)`、宽松 schema、ALS/projection、`remote.models` fresh profile、预算 AST 均需实测；不声称已运行。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发自动复核且不记诊断。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；发布需真实模型证据或明示未验；预算为估算需 AST；`lastSkip` 已砍；条件/文案以 COPY-DECK v6 为准。
- 评审：第四轮 R10/R11/R12 已归档；v6 待第五轮全新独立评审；通过前不进入实现。

## 10. 评审归档

- 第一轮：`MODEL-WHITELIST-DESIGN.v1.md`、`reviews/round-1/`、`REVIEW-ROUND-1.md`。
- 第二轮：`MODEL-WHITELIST-DESIGN.v2.md`（`749b8ae6…`）、`reviews/round-2/`、`REVIEW-ROUND-2.md`。
- 第三轮：`MODEL-WHITELIST-DESIGN.v4.md`（`61f9ac1f…`；v3 `2d490066…`）、`reviews/round-3/`、`REVIEW-ROUND-3.md`。
- 第四轮：`MODEL-WHITELIST-DESIGN.v5.md`（`d6999830…`）、`reviews/round-4/R10-protocol.md`、`R11-architecture.md`、`R12-product.md`、`REVIEW-ROUND-4.md`。
- 本文件 v6 = 第四轮全部高/中阻塞修复稿；配套 `COPY-DECK.md`；第五轮见 `REVIEW-ROUND-5.md`。仅设计，无实现/发布。
