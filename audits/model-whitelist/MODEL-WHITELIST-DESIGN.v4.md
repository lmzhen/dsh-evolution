# 模型白名单模式（Model Whitelist）设计 v4（长期最优修订，第三轮评审候选）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅当会话轮次按实际使用模型命中白名单时，自动复核（技能总结 / 记忆保存）才运行；名单外模型不能通过插件的写入工具修改技能或记忆；白名单只允许「插件内辅助」（aux）；开关与多选模型白名单进入设置页 UI；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，设计基线 HEAD `0f1257a09`（v2 冻结时写 `1f906523c` 为旧基线；v2 评审实际源码树 `0f1257a09`，无产品源码差异）；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审：v1 三透镜（`reviews/round-1/`）→ v2（按用户五条确认冻结，sha256 `749b8ae6…0965`）→ 第二轮 R4/R5/R6（`reviews/round-2/`、`REVIEW-ROUND-2.md`）→ v3（sha256 `2d490066…`）→ 本 **v4 长期最优修订**（第三轮全独立评审候选；结果见 `REVIEW-ROUND-3.md`）。
- 状态：设计经两轮评审修订；**仅设计，无实现代码、未发布**；实现前按 §8 Phase 0 逐项过闸。
- 配套文案：[COPY-DECK.md](COPY-DECK.md)（中文母稿与 8 语计划，v3 同步修订）。

## 0. v2 → v3 关键修订（第二轮评审采纳）

### 0.1 用户确认（2026-12-25，硬约束，沿用）

1. 空列表阻止开启；模式关闭时可先配置名单。
2. 第一版不做搜索框（按提供方分组多选列表）；不做筛选/全选/清空全部/硬上限。
3. 运行位置采用「阻止 + 提示，不自动改写」：白名单只支持「插件内辅助」；关闭白名单不自动回滚 reviewMode；手工配置 inject+白名单如实显示实际值+警告+「改为插件内辅助」。
4. 白名单放「会话回顾」卡最下面独立子节；不新增第 8 卡/新 row/新模块；review 行缺失时功能随该模块关闭（标准 all/host 安装恒含该行）。
5. 允许名单外模型“看”技能/搜技能及读记忆视图，仍写 usage/read-evidence 统计；不算修改内容；白名单只阻止自动复核与 `memory`/`skill_manage` 写入。

### 0.2 第二轮高严重度采纳（全部实锤）

1. **aux 运行中开白名单的绕过（R4-H1）**：所有 aux 运行（含旧队列、无 pinned）在 `ReviewService.run` 一律绑定 domain ALS：有 pinned 用 pinned，无 pinned 用 `UNKNOWN` 哨兵。写门在模式开时读到 `UNKNOWN` → 拒绝 `model-unknown`；模式关时哨兵不生效（走投影/旧行为）。旧 aux 无 pinned、运行中才开模式时，弱模型写会被拒（此前 `lastUsed` 会误放行）。新增 G0-4/G0-9。
2. **aux 执行前漏查 live `reviewEnabled`/`reviewMode`（R4-H2）**：`deliverAuxReview` 入口读取 live `review.settings()` + `readWhitelist`；模式开且（`reviewEnabled=false` 或 `reviewMode==='inject'`）→ 不调 LLM、不发通知、`ackDelivery(false)`、诊断；`createAuxQueue` deps 增加 `readWhitelist` 透传（R5 M-2）。
3. **curator 自动 LLM 提名范围缺口（R4-H3）**：白名单 on 且自动整理配置的治理模型（`curator.curatorProvider/curatorModel`）不在名单 → **跳过自动 tick 的 LLM 提名**（确定性整理规则照常；`merge` 命令仍不管）；诊断 `curator.model-whitelist-skip`；手动 `/evolution condense`、用户操作不受限；G0-11 验证路径。UI/文档范围句不再写「不影响自动整理」，改为「确定性整理规则、合并命令、工作台与用户操作、待批确认不受影响；自动整理中用模型挑选候选时会先核对治理模型是否在名单」。
4. **写门挂 review 行 fail-open（R5 H-2）**：`attachModelPolicyGate` 改由 **`rows/runtime.ts`**（all+host 恒在、是 memory/skill 行的依赖）调用；review 行只保留自动复核门/轮次路由。行未激活/配置不可读时的边界见 I5/§3.7；G0-9 实测 row 失败粒度；文档/发布不写无条件 fail-closed。
5. **platform/domain 分层闭合（R5 H-1）**：platform `model-policy.ts` 不调用 domain helper；它只读原始配置（`config.get` 两个 key）、`currentReviewModel` 回调、`sessionProjections.lastUsed`、`session.requestHeader()`，把原始数据交给 rows 传入的 **单个 domain `evaluateToolGate(raw)` 回调**（domain 内做 normalize/分类/路由解析/deny 文案）；platform 仅按 decision `deny/allow` 组装 waterfall 结果；不 import domain。
6. **卡级 `ModelWhitelistSection`（R5 H-3 / R6 H1/H7）**：开关+列表+状态+草稿状态机做成卡级 Section（同平台 `ui-settings-subagent` 思路），不像普通字段逐字段走 `SettingsField`；`SettingsCard` 在现有 8 字段之后、兼容旧版脚注之前渲染 Section；`SettingsPage` 增加专门 dispatch/guards（开关、reviewMode、列表保存/重置、折叠 dirty 拦截、busy 冻结、冲突重试）。
7. **预算闭合（R5 H-4）**：rows 实际新增按 v2 会 27–38 行（1492-19+27~38=1500~1511），再加 runtime 挂门 +4~8 必爆；改为：轮次路由归约/交付判定/deny 格式化/view 状态组装放 domain helper，`recordOf`/`messageTextChars`/`emptyTurn` 等迁 domain，`rows/review.ts` 只转发（目标新增 ≤10–12 行），`rows/runtime.ts` +4~8；总 rows 目标 **≤1496**；实现前 AST/probe 实测，超限停下走 DCR，不偷改 LIMITS。
8. **G06 不篡改 C2 闭集（R5 M-1）**：不把 `C2_PARAMS` 从 99 改 101；改为 **C2 冻结 + V1 独立桶**：`PARAM_CATALOG` = 99 C2 + 2 V1（新 `V1_PARAMS`）；新增 `V1.params.review.modelWhitelistMode` / `V1.params.review.modelWhitelist` 两个 registry id → `EXPECTED_REQUIREMENTS` 360→362、sha 重算、G06 259→261；C2 的 99/44/tier 14/39/44/2 保持；E3 copy 并集 C2 44 + V1 2=46；`PARAM_CARDS` 用独立 `v1(...)` 或显式 bucket 以免 C2 `f(` 44 计数误伤；`/evolution params` = 101（99 C2 + 2 V1）；配置 schema/volatile 46（两字段**追加在 `reviewConfig` 末尾**）；仅此一次显式 DCR/基线记录。
9. **范围与绝对句修正（R4 H3/M4/M8、R6 P2/P3）**：白名单只拦**自动复核 + 插件写入工具 `memory`/`skill_manage`**；模型用 shell/文件编辑工具直接改物化技能/记忆文件、或外部编辑经 external sync 导入，**不在本拦截范围**（不改 DSH 对 shell/文件的权限）。用户文案改为「名单外模型尝试**通过插件工具**改技能或记忆会被拒绝」，删“弱模型绕不过/完全不能改”等全称句；`feedback`/`pin`/`unpin` 属写（会被拒）；只读/搜索仍计入 usage/read-evidence（`skills.usage.enabled` 开启时）；文档（含 `security-and-operations.md`）写明边界。
10. **`lastSkip`/`lastDenied` MVP 砍掉（R4 H4/L-2、R6 H6）**：`review.view` 只增静态 `whitelist:{mode,count,reviewMode}`；不展示“最近跳过/被拒”（跨会话归属/写入接缝不清，易误导）；跳过/拒绝原因看诊断页（白话映射 + 原文回退）与会话内工具错误；`ReviewPage` 只显示静态状态句；若后续要“最近记录”另立有归属的状态设计，不先做半成品。
11. **非 completed/弱轮边界写死（R4 M5、R5 M-3）**：只对 `completed` 轮做白名单预判；非 completed 轮照旧调用 `review.turnEnd`（不改变 notice/aborted/pending debt 行为）。completed 弱轮跳过时不调 `turnEnd`：不结算既有 inject notice window（留待下一次允许的强轮或关闭白名单后的原逻辑）、不合并 pending/aborted debt、不增 completion 计数；矩阵/测试锁定；`reviewEnabled` 判定提前于 inject/route 判定。
12. **配置读取异常 fail-closed 定义（R4 M6）**：`readWhitelistConfig` 只有字面 `undefined`/`false` 才判 off；`config.get` 抛错、mode 非布尔、列表非数组/含非法条目 → `on+invalid`（拒绝写/跳过自动复核）；`review` 行未激活/配置不可读的边界另列 I5（不宣称无条件 fail-closed）。列表 schema 用**宽松数组**（`z.array(z.unknown()).default([]).volatile()`，G0-6 验证；若 `.volatile()` 不支持再回退对象数组 union），单条坏数据不使 review 行整体拒载，由运行时 parser fail-closed + UI 修复流程处理；mode 仍布尔（非布尔手工值可能使 row schema 失败 → G0-9 边界）。
13. **UI 草稿联动/阻断层（R6 H4、R4 M7）**：`SettingsPage`/Section 专门 dispatch：开关、reviewMode、列表保存、原子重置；面板/字段 dirty 或 busy 时禁用开关、reviewMode、折叠、恢复默认（或提示先保存/取消）；reviewMode 草稿 inject 未保存时不允许开启白名单；冲突后用**最新 revision** 重试（不永久锁旧 revision），保留草稿；保存中全冻结。
14. **文案/术语/可发现性（R6 H1/H5/H9）**：子节名改「只允许指定模型自动复核（白名单模式）」；全篇白名单文案统一「自动复核」，不用「自动整理」（现有 curator 用语）；不做 `lastSkip`；ReviewPage 状态优先级：名单空/非法 > reviewEnabled=false > inject > 正常；`reviewEnabled=false`+白名单 on 显示「自动复核已停用；白名单模式仍会拒绝名单外模型写技能或记忆」；诊断 AREA_PLAIN 加 `review`/`model-whitelist` 白话映射（未知 detail 回退原文）；中文定稿看 `COPY-DECK.md`，实现前走 `catalog/pages.ts` 8 语行 + 母语审校/390 截图验收。
15. **G0 扩充（R4/R5/R6）**：G0-1..G0-8 保留并细化；新增 G0-9 row 失败粒度/runtime 挂门；G0-10 预算 AST/对象数组 schema 顺序与读取异常；G0-11 curator LLM 提名路径；G0-12 读取异常/降级升回配置保留；G0-13 notice/aborted/pending debt/重启边界；G0-5 必须在只装 family 的 fresh profile 验证 `remote.models` 来源（由 `api/remotes` 提供，若不在图里需加包触发 G05 或走 host 路由——不降级手输）；G0-8 先由源码确认 `--deep`/`curate.nominate` prompt 只读（`jobs/specs.ts:65-109`）、`learn` 为 inject，仍需验 job 子会话工具面；真实模型发布门槛、8 语母语、390 截图列入验收。

### 0.3 长期最优修订（v4，第三轮候选）

用户要求所有取舍以**长期最优、项目不屎山化**为准，并重复独立评审直到通过。v4 在此基础上把 v3 仍带“为了省事/为边界找补”的取舍收敛为单一权威、显式失败：

1. **单一校验权威 + 宽松配置叶子**：白名单两字段 schema 用宽松叶子（mode `z.any().default(false).volatile()`、list `z.array(z.unknown()).default([]).volatile()`；若 G0-6 证明平台 configForms 要求类型化叶子，则换为覆盖全部合法 JSON 标量/数组的 union，**仍不让坏值导致 review 行拒载**）。语义校验只在 domain `readWhitelistConfig` 一处；坏数据表现为显式 invalid → deny/跳过 + UI 修复，而不是 row 消失、保护静默失效。
2. **读取异常/非布尔值判定单一路径**：`readError` 优先（on+invalid）；否则字面 `undefined/false` → off、`true` → on、其他 → on+invalid；**catch 不判 off**。
3. **恢复默认不依赖多 op 原子**：先 `set modelWhitelistMode=false`（失败则中止、无变化）；成功后 `unset modelWhitelist`（失败则 mode off + 名单保留 + 提示重试；无半开保护）；不假定平台多 op 原子；G0-6 仍测原子性，实现不依赖。
4. **模型可见设置路径双语准确**：`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`；不写不存在的 “Settings → Evolution”；COPY-DECK 同步。
5. **Settings 动作/脏状态边界**：新增 `settings-actions.ts`（dispatch/guards/actions），`SettingsPage` 保持 ≤100；Section 只维护白名单表单/面板；折叠 dirty 由 page 持有；reviewMode 守卫在 action 层。
6. **reviewEnabled 显式口径**：只有 `reviewEnabled === false` 才 off；缺失按默认 true（与现有 settings 一致）；evaluate 顺序不变。
7. **长期不变量**：单一配置来源（review 行，不双写/不跨行）；单一校验权威（domain）；单一写门（runtime 的 pre-execute）；单一轮次来源（assistant source）；单一账口径（C2 冻结 + V1 桶）；失败显式（invalid/unknown/跳过/拒绝/诊断），不静默放行；不为省代码引入跨行配置或第二套规则。

### 0.4 底层保留（v1/v2 正确项）

按轮次实际模型（`assistant/message.message.source`；非 request/header、非 current）、精确 `{provider,model}` 对象身份、忽略 reasoningEffort、pinned aux、domain ALS（带 `UNKNOWN` 哨兵）、公开 `tools/pre-execute` 单点写门（memory 全写；skill_manage 只读 `inspect/list/review` 其余/未知/缺 action 写）、默认 off 零变化、空列表阻止开启、不自动改 reviewMode、无搜索、不做新 error code（`PROTECTED`+`reason=model-whitelist`）、不新增 row/路由/服务、merge 命令不管。

## 1. 范围、不变量与边界

### 1.1 一句话机制

**自动复核**：只统计每轮实际提交的模型响应路由；一轮里所有路由都在白名单才触发，由该轮最后一条模型响应的路由 P 执行 aux 复核；名单外/未知/混合轮次不触发、不记债务、不通知。
**写入**：所有 `memory` 与 `skill_manage` 写调用在平台 `tools/pre-execute` 被拦（早于审批/确认/执行）；当前调用所属模型（aux 内为 pinned P，否则为最新已记录请求模型）不在名单 → 拒绝并返回可行动错误；只读/搜索放行。
**白名单模式默认关闭**；开启时必须有至少一个模型、运行位置为「插件内辅助」；关闭时行为与 0.78.0 完全一致。

### 1.2 不变量

- **I1 关闭无副作用**：`modelWhitelistMode` 非 `true` → 自动复核、旧 aux、工具、诊断全部原行为；名单保留不生效。
- **I2 强轮次才自动复盘**：仅对 `completed` 轮、该轮所有 `assistant/message.source` 路由非空且在白名单内 → 触发；否则不调 `review.turnEnd`、不增/耗债务、不改 completion 计数、不通知；诊断记录。非 completed 轮走现有 `turnEnd`。
- **I3 谁执行谁受限**：aux 由 pinned P（该轮最后 assistant 路由）或 `UNKNOWN` 执行；工具调用所属模型：aux 内为 ALS（pinned 或 `UNKNOWN`），其他为平台投影 `lastUsed`（备选 `session.requestHeader()`）；不用 `current()`/pending。
- **I4 写入失败不落盘**：pre-execute deny 早于 approval/confirm/body；被拒调用不产生 DB/file 写入；threat/budget/approval/保护顺序不变。
- **I5 fail-closed（收窄且定义清楚）**：当 review 模块已激活、白名单配置可读且 mode 为 on 时，以下均判“不允许”：模型未知（含 ALS `UNKNOWN`、无投影/请求头）、名单空、配置非法/读取异常、aux 无 pinned、pinned 不在名单、执行时 reviewEnabled=false 或 reviewMode=inject（仅 aux 门）；自动复核不运行、写调用拒绝。**若整个 `会话回顾`（review）模块未安装/未激活/其配置不可读**：白名单 UI、自动复核与配置一起不存在（功能随模块关闭）；不在标准 all/host 安装中出现；release notes/docs 不声称“任何情况下 fail-closed”，G0-9 实测行失败粒度。
- **I6 非模型写者与边界**：工作台/路由/命令、用户审批/拒绝、`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete`、手动 `/evolution condense`、merge 命令、迁移不拦；`curator` 自动 tick 的 LLM 提名在治理模型不在名单时跳过（确定性规则仍跑，见 §3.5）；`skill`/`skill_search`/`skill_manage` 只读三动作/`memory` 读取视图/自动注入（只读）不拦，但读取仍可能写 usage/read-evidence 遥测（不改内容）。`feedback`/`pin`/`unpin` 是写，会被拦。
- **I7 配置不丢**：目录加载/刷新/失败/只读/冲突均不自动改/清名单；只有用户显式保存移除、或恢复默认（模式开时确认并原子关模式）才移除；面板草稿规则见 §5.3。
- **I8 不自动跨字段写、不新增 row/card/route/error code、不改平台**。

### 1.3 边界（写入 UI「更多说明」、COPY-DECK、docs 与发布记录）

- 白名单拦截范围 = **自动复核** + **通过插件写入工具 `memory`/`skill_manage` 的修改**。**不拦**模型用 shell/文件编辑/run_code 等其它工具直接改磁盘上的技能/记忆文件或 DB，也不拦外部编辑经 external sync 导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；不改 DSH 对 shell/文件工具的权限与沙箱。用户句写「尝试**通过插件**改技能或记忆会被拒绝」，不写「弱模型不会以任何方式修改」。
- 查看/搜索永不拦；仍记 usage/read-evidence（`skills.usage.enabled` 开启时）；`feedback` 计入写会被拒。
- 手动 `/evolution review|--deep|learn`：不自动触发；手动 review 由当前模型执行提示，弱模型写会被 pre-execute 拒；`--deep`/`curator.nominate` 的 job prompt 为只读（`jobs/specs.ts:65-109`），`learn` 是 inject；job 子会话工具面/只读保护待 G0-8 真机确认；G0-8 结果回写 UI/docs；未确认前不作“完全无绕道”承诺。
- `curator` 自动整理：确定性规则（不调用 LLM 的过期/归档/清理等）仍按现有配置/活跃门控运行；**自动 tick 的 LLM 提名**在治理模型不在名单时跳过（§3.5）；手动 condense 不受限；`merge` 命令不管。
- review 行未激活/配置不可读：白名单 UI/配置/门/自动复核一起关闭（模块未装）；标准 all/host 恒含 review；G0-9 记录行失败粒度；若后续要求“review 模块故障时写门仍在”，需把配置所有权迁到 runtime 行并加独立卡（架构变更，不在本版）。
- `reviewEnabled=false` + 白名单 on：自动复核停用（原有总开关），写门仍生效；复核页/设置明确说明。
- 子代理按自身会话模型判定；job 子会话已有只读保护（G0-8 确认）；桌面端、真实模型强弱效果未验证，不声称。

## 2. 源码事实（v3 修订后）

- `assistant/message` 在每步模型响应结算后、工具批次前追加；`message.source={kind:'model',provider,model,...}`（`core/agent-loop/src/agent.ts:548-575`；`core/llm/llm/src/message.ts:192-195`）；失败/重试未提交只写 `assistant/attempt`（`agent.ts:503-530`），不计入本轮路由。`request/header` 仅 initial/resume/change/series 追加（`agent.ts:125,657-673`；`tests/request-reconstruction.spec.ts:96-133`），**不能做轮次来源**；`rows/review.ts:198-203` 已消费 `assistant-message`，`normalizeSessionFeedEvent` 映射见 `tool-events.ts:400-420`。
- 投影 `modelSelection.lastUsed` = 最近 request/header 的模型（`model-selection.ts:73-91`），由 agent-loop 注册（`agent-loop/src/index.ts:218`）；`sessionProjections.getProjections(session,['modelSelection'])` 公开同步（`session-projection/src/index.ts:561-579`）；`Session.requestHeader()` 存在（`core/session/src/session.ts:189`）；`current()` 仍是 `pending ?? lastUsed ?? options`（`model-selection.ts:106-121`）。
- `tools/pre-execute` 公开 waterfall（`core/tools/src/events.ts:18`）；`exec` 带 name/parsed frozen args/agent/callId（`contracts.ts:249-330`）；`deny` `{kind:'deny',reason:string,info?:ToolErrorInfo}`（`:473-485`）；先于 ask/guards/body（`pipeline.ts:312-340`）；模型可见 `Error: <reason>`；`info` 进 durable `tool/result.error.info`；root 监听收 agent-scoped 调用、PTC/aux 均传 `agent`（R4/R5 引 `scope/src/index.ts:170-185`、`ptc.ts:568-579`、`review-aux.ts:115-119`、`interception.spec.ts`）；平台插件 root 监听先例 `experimental/auto-review/src/index.ts:745`。
- `ReviewService.run`：`#executeAux` 在 `runWithEditRound` 内（`domain/review/service.ts:565-568`；`aux-delivery.ts` → `review.run`）；`aux-delivery.ts:13-23` 入参无 config，`review.settings()` 只有 review 设置（`service.ts:223-226`）；`aux-queue.ts:7-11,20-24,45-60` 每会话仅最新 pending；`turnEnd` 语义：`reviewEnabled=false` 早退、`settlesHere`、aborted debt 合并、pendingDebt（`service.ts:334-410`）；`completion` 仅 completed（`model.ts:261`）；`ackDelivery(false)` 只回滚 completion one-shot（`service.ts:310-328`）。
- 结构/预算：platform 仅可 import platform/shared/kernel，domain 仅 domain/shared/kernel/diagnosis（`verify-structure.mjs:72-83`）；`node:async_hooks` 在 domain 允许（`verify-structure.mjs:112-115`；`domain/skills/edit-round.ts:10-21`）；`RAW_EVENTS` 禁止 normalizer 外 raw session 字面量（`verify-platform-contract.mjs:537,583`）。实测预算（rc5 TS）：rows 1492/1500、platform 3891/4000、shared 2659/2712、client 8192/10000、total 44288/50000、maxFile 598/600（vault）、fn.ge80 29/30、row apply 160/200、`createReviewPorts` 98/100、`SettingsPage` 80、`ReviewPage` 85、`buildRunChecks` 90、tests.maxSpec 922/1000、scripts 7404/8000。
- G06：C2 = 旧 99 映射、tier E1 14/E2 39/E3 44/E4 2、360 条冻结指纹（`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661`）；`PARAM_CARDS` 44 C2 字段（`params.ts:62-143`）；`config-schema.test.ts:156-200` 要求 volatile 顺序=card keys、默认值逐项；`settings-save.test.ts:10-15` 44/27 number/10 switch/7 select；`i18n.test.ts:41-68` 扫描中文 `t()` 8 语 + 44 字段。
- 模型目录：`remote.models.catalog()` 返回 `RemoteResult<ModelCatalog>`（`ui-model-selection/src/client/catalog.ts:57-69`；`types.ts:50-93`）；`ui-model-selection` inject `'remote','remote.models'`（`index.ts:109`）；`api/remotes` 提供；manifest `dsh.client.inject` 不含该服务（`verify-platform-contract.mjs:58,309-312,523`）。
- curator：`curator.llmReview` 开时用治理模型 `curatorProvider/curatorModel` 提名（`domain/curator/service.ts:379-386,318`、`run.ts:86-137`），审批默认关时 `home.apply`（`run.ts:69-77`、`config-schema.ts:27-30`）；`jobs/specs.ts:65-109` 中 review.deep/curator.nominate prompt 只读；`/evolution learn` 是 inject（`commands.ts:479-495`）；merge 用 session actor（`merge/service.ts:482`）。
- 文件旁路：skills/memories 物化目录可被外部编辑/同步导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；`skill_manage` 14 actions（3 只读/11 写；`skill-write-service.ts:51`）。
- 现有术语/UI：review 卡标题「会话回顾」、hint「自动复核的检查间隔与运行位置…」、`reviewEnabled` label「启用自动检查」、`reviewMode` values「插件内辅助 / 当前会话（调试）」、`ReviewPage` 标题「复核」；「自动整理」属于 curator（`param-copy.ts:15,18,59`）。ReviewPage 85 行、`buildRunChecks` 90 行接近 100 行上限；`SettingsCard.tsx:42-66` 顺序渲染字段+兼容脚注；`SettingsField` switch/select 直接 `onSave`；`SettingsPage.tsx:48-52,71` 折叠直接改 openCards。

## 3. 核心设计

### 3.1 模型身份与配置

- `ModelRoute={provider:string, model:string}`；忽略 `reasoningEffort`；展示名不参与匹配；对象数组持久化（不拼接）；保序去重（按 `provider\0model`）；trim。
- 两字段追加在 `reviewConfig` **末尾**（`volatile`，顺序必须与 `PARAM_CARDS` review 卡字段一致）：
  - `review.modelWhitelistMode`：宽松叶子 `z.any().default(false).volatile()`（语义上须布尔；非布尔由 domain 判 on+invalid；默认 false；G0-6 验证 `.volatile()` 投影，若平台要求类型化叶子则用覆盖合法 JSON 标量/数组的 union，仍不因坏值拒载 row）。
  - `review.modelWhitelist`：宽松数组 `z.array(z.unknown()).default([]).volatile()`（单条坏数据不让 row 拒载；domain 校验/UI 修复；同上 G0-6）。
- `readWhitelistConfig(raw, readError?)`（domain 纯函数，输入原始两个值；读取异常由调用方捕获后传 `readError:true`）：
  - 先判 `readError === true` → 整个配置 on+invalid（不判 off）。
  - `mode`：字面 `undefined|false` → off；字面 `true` → on；其它类型 → on+invalid。
  - `list`：`undefined` → `[]`；数组 → 逐项校验 `{provider:string nonempty, model:string nonempty}`（trim）；有任何非法条目 → invalid；非数组 → invalid。
  - 模式 off → 功能关闭（名单仍原样保留；不因坏数据拒绝写）。模式 on 且（invalid/空）→ deny-all/跳过 + 诊断 `config-invalid`/`empty-list`。
  - 线上读取异常：catch 视为 on+invalid（不是 off）；但 `review` 行未激活导致 config 值整体不可读（`undefined`）按 I5 边界（模块未装，功能随模块关闭；G0-9 记录）。
- 配置在线生效；写入只经 configForms 用户层（review row）；默认值不写 patch；关闭不删列表。

### 3.2 轮次路由与自动复核门控

- **无条件轮次路由记录（domain 纯 `TurnRouteTracker`；rows/review 仅转发）**：
  - 在 `rows/review.ts` 现有 `attachToolEvents` listener 的 `normalizeSessionFeedEvent` 之后、`sessionAudited(sessionId)` 早退之前调用 `routeTracker.observe(sessionId, normalized)`；`turn-start` 建 `{started:true,routes:[],last}`；`assistant-message` 取 `data.message.source`（`kind==='model'`、provider/model 非空字符串；不读 `assistant/attempt`）保序去重加入 `routes`、更新 `last`；记录不存在（轮中加载）建 `started:false` 并累计；`turn-end` 交出并删除；TTL/cap 与现有 accumulator 一致。`started=false` 时白名单 on → `model-unknown`；下一轮恢复。
  - 不改 `platform/tool-events.ts`（`assistant-message` 已归一化；无新 raw 字面量）；`normalizeSessionFeedEvent` 提前到 `sessionAudited` 前（纯函数无副作用）；消息 accumulator 仍只对 audited 会话维护；路由 tracker 对所有会话。
  - 为什么只看 assistant source：它代表实际提交并可能发起工具调用/产生记忆的模型步骤；未提交 retry 不产生写入，不计；`request/header` 稳态缺失；`lastUsed` 只给最后一次，不做轮次集合。
- **判定纯函数 `evaluateDelivery(rawCfg, {started, routes, last, reviewEnabled, reviewMode})`**（domain）：
  - `reviewEnabled !== true`（字面 false/未设？reviewEnabled 默认 true；用 `settings.reviewEnabled === false` 判；domain `review.settings()` 提供有效值）→ 返回 `{kind:'off-by-switch'}`；调用现有 `review.turnEnd`（不记白名单跳过）。
  - `reviewMode === 'inject'`（严格）→ `{kind:'skip', reason:'requires-aux'}`。
  - `started !== true || routes.length===0 || !last` → `model-unknown`。
  - cfg invalid → `config-invalid`；空 → `empty-list`；任一 route 不在名单 → `not-allowed`；else `{kind:'allow', pinned:last}`。
  - 顺序：reviewEnabled → inject → 路由/名单；避免 disabled 时误报 inject。
- **`deliver` 集成**：
  - 只有 `reasonKind === 'completed'` 轮做白名单预判；非 completed 轮照旧调用 `review.turnEnd`（不改变既有 notice/aborted/debt 行为）。
  - completed：
    - 若 `reviewEnabled === false` → 现有 `review.turnEnd`（返回无 plan；不记白名单）。
    - 否则 `evaluateDelivery`；skip → 记录诊断 `review.model-whitelist-skip`（结构化 detail：`{reason,models,allowed}` 安全截断）、清理本轮消息 accumulator、**不调用 `review.turnEnd`**、return；不增/耗债务/completion/notice。行为明确：既有 inject notice window 不在此弱轮结算（留待下一次允许的强轮或关闭白名单后的原逻辑）；pending/既有 debt 不在此弱轮合并；aborted 轮不走该分支；诊断只记 completed 跳过。
    - allow → `review.turnEnd`；若 plan 为 aux → `auxQueue.push(sessionId, plan, turn, acc.messages, pinned)`；若 plan 为 inject（模式在 turnEnd 前后被切为 inject 的竞态）且当前 live 配置 whitelist on → 不注入、`ackDelivery(sessionId, plan, false)`、记 `requires-aux`、return；若白名单已 off → 按现有逻辑。
  - 无 `lastSkip`；review.view 静态状态见 §4。
- **`ReviewService.run` 与 ALS**：
  - `domain/model-whitelist/context.ts`：`AsyncLocalStorage<ModelRoute | typeof UNKNOWN>`；`runWithReviewModel(routeOrUnknown, fn)`、`currentReviewModel()`（返回 route/UNKNOWN/undefined）。
  - **所有** aux 运行（含旧队列无 pinned）在 `ReviewService.run` 的 `runWithEditRound` 外层同时包 `runWithReviewModel(modelRoute ?? UNKNOWN, ...)`；有 pinned 用 P；无 pinned 用 `UNKNOWN`；确保运行中开白名单时写门不会回退到 `lastUsed` 放行。
  - `platform/review-aux.ts`：`createReviewPorts(llm, agent, tools, selection?)` 用 `selection ?? agent.model.current()`（98/100 行；若需净增则压缩 helper，不超 100）。
  - `RowContext`/`domain` 分层：`ReviewService.run` 可 import domain context；platform 不 import domain。
- **aux 队列/执行前 live 复检（`aux-queue.ts` + `aux-delivery.ts`）**：
  - `PendingAux` 增加 `model?: ModelRoute`、`readWhitelist: () => WhitelistConfig`（`createAuxQueue` deps 新增 `readWhitelist`，由 rows/review 传 `() => readWhitelistConfig(...)`；`deliverAuxReview` 入参新增 `readWhitelist`、沿用 `model`）。
  - `deliverAuxReview` 执行入口（`agents.get`/`createPorts` 前）：
    - 读 `cfg = readWhitelist()` 与 `review.settings()`（`reviewEnabled === false` 才判停用；缺失按默认 true；`reviewMode === 'inject'` 严格判 inject）。
    - **模式 on**：若 `reviewEnabled === false` → skip（reason `review-disabled`）；若 `reviewMode === 'inject'` → skip（`requires-aux`）；若无 pinned → skip（`no-pinned`）；若 pinned 不在名单/空/非法 → skip（对应 reason）；skip 均：不调 LLM、不发任何通知、`review.ackDelivery(sessionId, plan, false)`、诊断 `review.model-whitelist-skip`、return。
    - **模式 off**：保留旧行为：有 pinned（强轮次入队后关模式）用 pinned；无 pinned 传 undefined 由 `createReviewPorts` 回退 `agent.model.current()`；不重新门控/不记白名单。
  - 运行中把模式打开（旧 aux 已在跑）：ALS=UNKNOWN；写门按 I3 拒绝 → 弱模型写不了；若模式关闭，哨兵不拦（旧行为）。
  - 运行中切 inject/reviewEnabled=false：后续工具写门按 live `reviewEnabled`/`reviewMode`？pre-execute 只按白名单/模型；aux 已启动且模式 on，工具写仍按 pinned P 允许（R4 只要求执行前跳过；运行中切换边界写入诊断/文档；若需更严在每 tool 判定加 live reviewEnabled，暂不做以避免半途中断已批准复盘；记为边界/E2）。
- **为什么不用 turnEnd 回滚/双路径**：保持现有 service 语义；弱轮不调 turnEnd 的边界（notice/pending debt/aborted）在 §3.8 矩阵与测试中写死；不为此改 `turnEnd` 或双分支。

### 3.3 写入门禁：`tools/pre-execute` + domain 单入口

- **挂载位置**：`rows/runtime.ts`（all+host 恒在，是 memory/skill 行的依赖；有 config/diagnostics/get）在 `apply` 内调用 `attachModelPolicyGate(ctx, deps)`；review 行不再挂写门。若 runtime 行未激活，memory/skill 行也缺 `evolution` 服务无法工作；因此写门生命周期与写工具一致。deps：
  - `config: ConfigPort`（runtime 已有 `liveConfigPort`）；
  - `get: (name:string)=>unknown`（`safeGet(ctx)` 风格；读 `sessionProjections`）；
  - `diagnostics`（runtime 的 `InMemoryDiagnostics`）；
  - `currentReviewModel: () => ModelRoute | typeof UNKNOWN | undefined`（domain `currentReviewModel`，rows/runtime 作为回调传入）；
  - `evaluateToolGate: (raw: {mode: unknown; list: unknown; readError?: boolean; tool: 'memory'|'skill_manage'; action?: string; pinned: ModelRoute|typeof UNKNOWN|null; lastUsed: ModelRoute|null; requestHeader: ModelRoute|null}) => ToolGateDecision`（domain 单入口，rows/runtime 作为回调传入）。
- **platform `model-policy.ts`（不 import domain）**：
  - 通过 `ctx.effect` 注册 root `ctx.on('tools/pre-execute', async (exec,next)=>...)`；用结构类型 `{on?,effect?}`（参考 tool-events）；
  - handler 只做原始采集：`mode = config.get('review.modelWhitelistMode')`、`list = config.get('review.modelWhitelist')`（异常 → `readError:true`）；工具名仅 `memory`/`skill_manage`（其他 `next()`）；`skill_manage` 传 `rawArgs=exec.arguments`（原始 parsed object）；`pinned = currentReviewModel()`（可为 UNKNOWN/undefined）；`lastUsed` 从 `get('sessionProjections')` 的 `getProjections(exec.agent?.session,['modelSelection'])?.values?.modelSelection?.lastUsed` 取（结构校验；异常 → null）；`requestHeader` 从 `exec.agent?.session?.requestHeader?.()?.config` 取（结构校验；异常 → null）；把原始值交 `evaluateToolGate`；
  - decision：`allow` → `next()`；`deny` → `diagnostics.record('model-whitelist',{code:'model-whitelist.tool-denied',detail})` + 返回 `{kind:'deny', reason, info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}}`；**不调用 next()**。
- **domain `evaluateToolGate`（policy.ts，单入口）**：
  - 归一化/异常：`readError === true` → on+invalid；否则 mode 字面 `undefined/false` → off → allow（list 异常不影响 off）；mode 字面 `true` → on；其它类型 → on+invalid；list 校验。
  - 工具分类：`memory` 全写；`skill_manage`：取 `rawArgs.action`，`inspect|list|review` → allow（只读，不要求模型/名单）；其他/缺失/非字符串 → 写；未知工具（platform 已过滤）→ allow。
  - 路由：`pinned === UNKNOWN` → route=undefined + reasonHint=`model-unknown`；`pinned` 为 route → 用之（aux 内优先，即使 agent.current/pending 变了）；否则 `lastUsed` → 否则 `requestHeader` → 否则 undefined；**绝不读 current()/pending**。
  - 判定：mode off → allow；mode on：invalid → deny `config-invalid`（或 `readError` → `config-invalid`）；empty → `empty-list`；route undefined → `model-unknown`；不在名单 → `not-allowed`；else allow。
  - 返回 `{allow:true}` 或 `{allow:false, reasonCode, reason:<模型可见完整文本>, diagnostic:{tool,action?,model,reason}}`；deny reason 用 COPY-DECK §5（含 provider/model、实际设置路径 `能力进化 → 设置 → 会话回顾 → 白名单模式`、do not retry、tool/action）。
  - 模型可见文本由 platform `Error: <reason>` 呈现；`info.code PROTECTED/reason model-whitelist`；不写会话消息/不弹用户提示；不做新 error code。
- **覆盖**：native/PTC/aux 的 memory/skill_manage 写；独立/无 agent/无投影/未知 → 拒绝；只读三动作/`skill`/`skill_search`/`bash`/`run_code` 等其他工具放行（§1.3 边界）；`feedback`/`pin`/`unpin` 属写拒绝；不修改 tool descriptions/schemas（assets 不变）。
- 性能：mode 默认 off 时 handler 仅两次 config.get + 名字判断 → next；零诊断/零投影读取。

### 3.4 仅 aux：`reviewMode` 不自动改

- 运行时：自动复核只接受 aux；completed 轮 evaluate 先看 reviewEnabled 再看 `reviewMode==='inject'` → skip requires-aux；`turnEnd` 后 plan inject 竞态 → 不注入 + ack(false)；aux 执行入口再查 live reviewEnabled/reviewMode（§3.2）；模式 on 时写门不依赖 reviewMode。
- UI：
  - 白名单开启要求**生效** `reviewMode` 为 aux；为 inject 时阻止开启，内联 alert（COPY-DECK §2.4），不自动改 reviewMode。
  - 白名单开启中把运行位置保存为 inject → 阻止保存 + alert「先关闭白名单模式」；不写配置。
  - 手工配置 inject+白名单开：字段如实显示实际存储值 inject，显示警告 +「改为插件内辅助」按钮（单字段保存 aux）；复核页优先级见 §4；写门仍生效。
  - 关闭白名单不自动改 reviewMode；提示「运行位置保持当前值」。
  - `reviewMode` 现有 hint 含 `inject` 内部词：实现时替换为 COPY-DECK §2.5 白话（8 语）。
- 模型可见路径：`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`（COPY-DECK §5 同步）。
- UI 阻断/分派：`SettingsPage` 不再一律 `saveFieldAction`：对 `reviewMode` 调用 `saveReviewModeAction`（校验白名单模式/草稿状态）；对 `modelWhitelistMode`/`modelWhitelist` 由 Section 专属 actions；其他字段原路径。`SettingsCard` 把 reviewMode 的 onSave 交给 page 所传 dispatch；Section 不通过 `SettingsField`。

### 3.5 curator 自动 LLM 提名与手动/边界路径

- 白名单 on 时，curator 自动 tick 若 `curator.llmReview` 开启：取治理路由 `{provider: curatorProvider||'deepseek-official', model: curatorModel||'deepseek-v4-pro'}`；若治理路由不在名单（或配置非法/空）→ **跳过 LLM 提名**（不调用治理模型），确定性整理规则照常执行；记录 `curator.model-whitelist-skip` 诊断。若治理模型在名单 → 正常提名。实现落点：`rows/curator.ts` 自动 tick/run 路径调用 domain 纯 `evaluateGovernanceRoute(rawCfg, governanceRoute)` 并条件省略/禁用 LLM port（具体接线 G0-11；不改 `domain/curator` 核心服务，手动 `/evolution condense` 与用户操作不拦；merge 命令不管）。若 G0-11 证明接线会破坏确定性自动整理或预算不可行，停下升版设计/请用户确认，不静默降级。
- 手动 `/evolution review`、`--deep`、`learn`：自动门控不拦；`--deep`/`curator.nominate` job prompt 只读（源码）；`learn` 为 inject；若弱模型处理这些提示并写工具 → pre-execute 拒；job 子会话工具面/只读保护 G0-8 真机确认，结果回写 UI/docs；未确认前不写“绕不过”。
- job 子会话/子代理：子代理按自身会话 assistant 路由/投影判定；job child 只读保护 G0-8；工作台/命令/审批/迁移/merge 不受限；`/evolution skill undo|restore|pin|unpin` 是用户操作（不受限）；`feedback` 是模型写（受限）。
- 文件/外部同步旁路：§1.3；实现不改平台 shell/文件权限；文档/范围句写清。

### 3.6 空列表、非法与启用校验

- 开启要求已保存名单非空且合法、生效 reviewMode=aux、无 dirty/busy 冲突（§5.3）；否则阻止+提示，不改配置。
- 模式开中保存空草稿/非法 → 阻止保留草稿；字段级恢复默认模式开 → 内联确认后**安全顺序**：先 `set modelWhitelistMode=false`（失败则中止，无变化）；成功后 `unset modelWhitelist`（失败则 mode off + 名单保留 + 提示重试；不存在“模式开+空名单”半开保护）；G0-6 记录平台是否支持单 mutate 多 op 原子，但实现**不依赖**它；取消不变。
- 模式关时可自由编辑/清空/恢复默认；运行时开+空/非法仍 deny-all/跳过；非法条目 UI 修复流程见 §5.3；不在加载时静默丢弃坏条目。
- 配置值读取异常/非布尔 mode：详见 §3.1/§3.3；review 行未激活/配置不可读：I5 边界。

### 3.7 诊断与状态

- 诊断（host `InMemoryDiagnostics`，现有诊断页/doctor；不新增路由/不写会话）：
  - `review.model-whitelist-skip`：detail 结构化安全串 `{reason,models,allowed}`；reason ∈ `requires-aux|model-unknown|empty-list|config-invalid|not-allowed|no-pinned|review-disabled`。
  - `review` 行状态：白名单字段为宽松 schema，坏值不会使该行因白名单数据拒载；由此语义校验失败进入 `config-invalid` 显式路径（写门拒绝/自动复核跳过/UI 修复提示），而不是功能静默消失。
  - `model-whitelist.tool-denied`：`{tool,action?,model,reason}`。
  - `curator.model-whitelist-skip`：`{governanceModel:<route>,reason}`（审计模型路由，不含用户内容）。
  - mode off 不记任何白名单诊断。
- `review.view` 仅增 `whitelist: {mode: boolean; count: number; reviewMode: 'aux'|'inject'}`（静态；可选字段；由 rows/review 包装 view 时计算；不含 lastSkip/lastDenied）。`reviewEnabled` 继续由现有 `enabled` 提供。
- 复核页静态状态与 `reviewEnabled`/reviewMode 同源：`reviewEnabled === false` 才显示停用；缺失按默认 true。
- 复核页状态优先级（`ReviewWhitelistNote` 小组件 + `client/models/review-whitelist.ts` 纯函数，避免扩 `ReviewPage` 85 行/占用 fn 槽；`reviewEnabled === false` 才判停用）：
  1. 白名单 on + 名单空/非法 → `白名单模式已开启 · 模型白名单无效，自动复核与模型写入已暂停`
  2. 白名单 on + `reviewEnabled=false` → `自动复核已停用 · 白名单模式仍会拒绝名单外模型写技能或记忆`
  3. 白名单 on + inject → `白名单模式仅支持「插件内辅助」 · 自动复核不会运行`
  4. 白名单 on + 正常 → `自动复核已开启 · 仅白名单模型（N 个）`
  5. off → 现有状态不变。
- 诊断白话（`AREA_PLAIN` 加 `review`→`复核`、`model-whitelist`→`白名单`；独立 `plainDiagnostic` 小函数，不扩 `buildRunChecks` 90 行）：`review.model-whitelist-skip` → `自动复核已跳过：<plainReason>（模型：<models|未知>）`；`model-whitelist.tool-denied` → `模型写入被拒绝：<tool/action>；模型 <model|未识别> 不在白名单`；`curator.model-whitelist-skip` → `自动整理用模型挑选候选已跳过：治理模型 <route> 不在白名单`；未知 detail 回退原文（`Diagnostics.tsx:121` 行为保留）；不显示用户消息内容；`models` 过长截断 ~80 字符。
- 工具被拒：模型见 `Error: [PROTECTED] …`（COPY-DECK §5，实际路径 `能力进化 → 设置 → 会话回顾 → 白名单模式`，do not retry）；durable `tool/result.error.info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}`；用户无独立弹窗/不注入会话；诊断页可见记录；不会把某会话的“最近跳过”显示成全站状态（已砍 lastSkip）。

### 3.8 失败/竞态行为矩阵（v3 规范）

| 场景 | 自动复核 | 直接模型写（memory/skill_manage 写） |
|---|---|---|
| 白名单 off（默认） | 原行为，无诊断 | 原行为 |
| on；稳态同模型多轮（无 request/header） | 每轮 assistant source 命中 → 触发；aux pin P | 调用所属模型命中 → 允许 |
| on；单模型轮次=名单外 | 不触发；不调 turnEnd；诊断 not-allowed | pre-execute deny；无写入 |
| on；混合轮次（轮内任一 assistant 路由在名单外） | 不触发；诊断列全部 routes；pinned 不用 | 每次调用按各自所属模型（proj lastUsed/ALS）判定 |
| on；轮中插件加载（started=false）/无 assistant 消息/无模型 | 不触发 model-unknown | 直接工具按投影/requestHeader；未知→拒绝 |
| on；名单空/非法/读取异常 | 不触发 empty-list/config-invalid | 拒绝（对应 reason） |
| on；`reviewMode=inject` | 自动复核跳过 requires-aux；不注入；turnEnd 后变 inject 也不注入（ack false） | 写门仍生效（不因 inject 失效） |
| on；旧 aux 开启前入队（无 pinned）到期 flush | 不调 LLM/不发通知/ack(false)；诊断 no-pinned | — |
| on；pinned 排队期间被移出名单 | 执行前跳过 not-allowed；不调 LLM/不发通知/ack(false) | — |
| on；旧 aux 已开始运行后模式才开（旧 aux 无 pinned） | 已启动调用继续，但 ALS=UNKNOWN → 其写工具被拒 model-unknown；不发 completed？已启动运行完成后通知边界按现有；诊断记录 | 旧 aux 的预执行调用读 ALS UNKNOWN → 拒绝；直接调用按投影 |
| on；强轮次入队后切弱模型 | 仍用 pinned P 执行；通知按 P | 新弱模型直接调用被拒；aux 内 pinned P 通过 ALS 放行 |
| on；aux 运行中把 P 移出名单 | 已启动运行后续写门按 live 配置拒绝；不保证回滚已写；文档边界/E2 | 同左 |
| on；aux 执行入口 live `reviewEnabled=false` 或 `reviewMode=inject` | 跳过（review-disabled/requires-aux）；不调 LLM/不通知/ack(false) | 写门按 live 模式仍生效 |
| on；`reviewEnabled=false` + 正常 aux 已排队？ | 入口跳过（review-disabled） | 写门仍按模型 |
| on；completed 弱轮且存在 pending notice / pending debt / completion 计数 | 不调 turnEnd；notice window 不结算（留待下一次允许强轮或 off 后原逻辑）；pending debt 不合并；completion 不增；重启后状态不变（测试锁定） | — |
| on；非 completed（aborted/error）轮 | 照旧调 turnEnd（原行为；不记白名单 skip；aborted debt 原逻辑） | 按模型 |
| on；`sessionScoped=true` chat 隐藏家族工具 | sessionScoped skip；route 仍无条件累计（早退前） | 工具不可见；强行调用按写门 |
| on；手动 `/evolution review`/learn/--deep | 自动门控不拦；learn/inject prompt 由当前模型处理；弱模型写工具仍拒；--deep/nominate job只读（G0-8 验证工具面） | 按模型；job child 只读保护 G0-8 |
| on；curator 自动 tick（llmReview 开） | 治理模型不在名单 → 跳过 LLM 提名；确定性规则照常；诊断 curator.model-whitelist-skip；治理模型在名单 → 正常 | — |
| on；curator 手动 condense / merge 命令 / 工作台 / 审批 / 迁移 / 用户操作 | 不拦 | 不拦 |
| on；模型用 bash/write/edit/run_code 改物化技能/记忆文件，或外部编辑同步 | 不在拦截范围（§1.3 边界；docs/UI 说明） | 不在拦截范围 |
| on；只读 skill/skill_search/skill_manage inspect/list/review/memory 视图 | 不拦；仍写 usage/read-evidence（不视为修改内容） | 允许 |
| on；feedback/pin/unpin | — | 属写，拒绝 |
| on→off | 后续轮原逻辑；已入队有 pinned 用 pinned，无 pinned 走 current() 旧行为；旧 aux 中哨兵不再拦 | 下次调用即恢复 |
| off→on | 后续 completed 轮生效；旧 pending debt 由下一允许强轮按现有 turnEnd 处理（pinned=该轮最后 assistant 路由） | 下次调用生效 |
| review 行未激活/配置不可读 | UI/自动复核/配置一起关闭（标准安装恒含）；runtime 挂门但读不到 mode → off；G0-9 记录；不称无条件 fail-closed | 同左（边界；发布说明写明） |
| 模式开 + 手工 inject，再切 off | 恢复 inject 原行为 | 同左 |

## 4. 用户可见状态与可解释性

- 设置页状态（在 Section 内联，不用卡顶部 notice；COPY-DECK §2）：关闭 / 开启正常（N 个）/ reviewEnabled=false（仍拦写）/ inject 警告+改为插件内辅助 / 非法修复；dirty/busy 禁用与提示；内联成功提示。
- 复核页：`ReviewWhitelistNote` 静态状态按 §3.7 优先级；不显示“最近跳过/被拒”（已砍）；原有统计/发现/刷新不变。
- 诊断页：`AREA_PLAIN` + 白话映射（§3.7）；未知 detail 回退原文；保留时间/区域与原文技术细节（TechDetails）。
- 设置卡不显示“当前会话模型”（多会话会误导）；模型目录多选面板已显示 provider/model 名称与 ids；工具被拒错误给模型实际模型 route，用户可从模型选择器/诊断核对。
- 只读/遥测/边界：UI「更多说明」+docs 写明；不在主 Hint 堆长句。

## 5. UI 设计（v3：卡级 Section + 控制器）

### 5.1 位置与结构（用户确认：会话回顾卡最下面）

- 保留 7 卡；review 卡现有 8 字段顺序不动；在字段之后、`兼容旧版设置` 脚注之前渲染 **`ModelWhitelistSection`**：
  - `<section role="group" aria-labelledby={headingId}>`；`<h4 id={headingId}>只允许指定模型自动复核（白名单模式）</h4>`；子节说明；折叠「更多说明」；`白名单模式` 开关行、`白名单模型` 字段行（摘要+选择模型按钮+字段级恢复默认）、内联状态/警告/成功提示；目录面板内联在字段下。
  - `PARAM_CARDS` 仍含两字段（追加在 review 字段末尾；`ParamField.section: 'model-whitelist'` 或 bucket V1），供 `config-schema.test`/volatile 顺序/计数/`PARAM_CATALOG` 使用；`SettingsCard` 对 `section` 字段不交给 `SettingsField`，统一由 Section 渲染；Section 接收 `snapshot`（useConfigForm(review)）、configForm port/action、当前 `reviewEnabled`/`reviewMode` 有效值、busy/fieldError/draft 状态；`onDirty(boolean)` 上抛；`SettingsCard` 把 Section 的 dirty 传给 `SettingsPage` 用于折叠拦截；`SettingsPage` 分派/守卫（§3.4/§5.3，具体 actions 在 `settings-actions.ts`）；`SettingsCard` 保持 <80 行（若超则抽 `ReviewCardBody` 小组件，不占 fn.ge80 槽）。
- `param-copy.ts` 两字段 label/hint 8 语；reviewMode hint 改写；新组件固定文案进 `client/i18n/catalog/pages.ts`（逐字见 COPY-DECK；约 30–40 条 ×8；i18n 扫描测试锁）；不做搜索/筛选/全选/清空全部/硬上限/面板内 X/面板内恢复默认/当前模型显示。
- `ModelWhitelistSection` 的字段顺序/文案 key 按 COPY-DECK；Section 自己读/写 `modelWhitelistMode`、`modelWhitelist`（configForms `set` ops；bind `mutate`），不通过 `SettingsField`；`reviewMode` 仍由现有 select 字段渲染但保存经 page 守卫。

### 5.2 模型多选面板

- 打开方式：字段行按钮 `选择模型`（`aria-expanded`/`aria-controls`）；内联面板（非 modal/portal）`role=group aria-label=选择白名单模型`；标题行 `选择白名单模型` + `刷新模型目录`；`max-height: min(60vh, 360px)` 内滚、底部取消/保存固定；按 provider 分组（`groups` 顺序、组标题 sticky、原生 checkbox + label，整行≥44px、长名/id 可断行不截 id）；不搜索/不全选；未知已保存项单独分组在顶部；`已选 N` `aria-live=polite`；Esc（保存中不响应）关闭，关闭后焦点回按钮；无焦点陷阱；390px chips 换行/按钮触达。
- 字段摘要：已选名称 chips 最多前 3 个 + `等 N 个`；空 `未选择模型`；模式关 `已选 N 个 · 白名单模式关闭，暂不生效`；模式开状态行（COPY-DECK）；chips 只读不删（删除只在面板勾选+保存）；长列表不撑爆卡片。
- 草稿规则（同 v2 §5.2 + R4/R5/R6 补强，测试逐条锁）：
  1. 打开面板/初始化：`draft = 当前已保存合法 routes`（含未知/目录不认识的；坏条目不在草稿，UI 显示非法修复提示）；草稿保存 `dirty` 标记。
  2. 目录加载/刷新/失败只影响标签与可新增候选，**绝不改 draft**；刷新不重置用户勾选。
  3. 只有取消勾选已保存/未知条目并保存，或字段级恢复默认（模式开时确认）才移除；打开后不操作=幂等；无改动保存禁用。
  4. 目录失败已保存条目可见可取消；保存可用（保存草稿中的已保存集合）；绝不清空。
  5. 保存中：面板、Section 开关、reviewMode、折叠、恢复默认、取消/Esc 全部冻结；`保存中…`；失败保留面板/草稿 + 内联 `role=alert`；保存后回读 `matchesHost`；`saveGeneration`/`catalogGeneration` 防陈旧响应。
  6. **revision**：打开面板时捕获 `draftRevision = snapshot.revision`；保存/恢复默认带该 revision；revision 冲突（现有文案）→ 保留草稿、刷新最新 snapshot/revision、允许用户再次保存（用**最新 revision**）或取消；不永久卡旧 revision；若冲突后发现最新值与本草稿/模式冲突（例如最新 reviewMode=inject）按 §5.3 提示，不覆盖。
  7. 折叠/卸载：Section dirty 上报 `SettingsPage`；折叠卡/改开关/改 reviewMode 时若 dirty 或 busy → 阻止并提示先保存/取消（或禁用）；Esc/取消 dirty → 内联二次确认（COPY-DECK），保存中不响应；不静默丢草稿。
- 目录状态（同 COPY-DECK）：加载中/整体失败/无服务/provider failures/ready 找不到/空目录；`已保存但当前目录里找不到（N）` 不自动删；`failures` 底部汇总；刷新按钮重试；不因目录失败改草稿。
- 非法/部分损坏已保存值：Section 显示警告与修复动作（打开面板：合法条目预选、坏条目丢弃、保存规范化写回；或恢复默认确认）；运行时空/非法 deny-all；不静默清理。

### 5.3 交互与守卫（Section + SettingsPage）

- 状态机：`saved`（有效配置）/`draft`（面板未保存）/`busy`（保存/恢复中）/`catalog`（loading/ready/error）；派生 `dirty = draft !== saved`、`modeOn`、`reviewModeEffective`（实际存储值）、`reviewEnabled`、`reviewModeDraft`（现有 draft 记录是否有未保存 inject）。
- 开关开启：若 `dirty || busy || reviewModeDraft` → 禁用并提示先保存/取消（COPY-DECK）；若生效 `reviewMode === 'inject'` → alert 阻止；若已保存名单空/非法 → alert 阻止并展开面板；否则 `mutate([{op:'set',path:['modelWhitelistMode'],value:true}])`；成功内联提示；失败回弹+错误。
- 开关关闭：`mutate([set mode=false])`；不改 reviewMode/列表；内联提示（运行位置保持当前值）。
- 列表保存：空草稿且 mode on → 阻止；否则 `saveRoutesAction`（带 draftRevision）→ 成功关闭面板/清理 draft/notice；失败/冲突按 §5.2；保存中全冻结。
- 列表恢复默认：mode off → 直接 unset（现有语义）；mode on → 内联确认（COPY-DECK）→ 安全顺序：先 `set modelWhitelistMode=false`（失败中止、无变化），成功后 `unset modelWhitelist`（失败则 mode off+名单保留+提示重试，无半开）；不依赖多 op 原子；成功提示；取消不变。
- reviewMode 保存：若目标为 inject 且 mode on → 阻止 + alert（先关闭白名单）；若目标为 aux 且 mode on 且 reviewMode 当前 inject（手工配置）→ 允许（也可由「改为插件内辅助」按钮触发）并提示；模式关 → 原逻辑。运行位置禁用/阻止仅在 dirty/busy 或上述校验；不自动写。
- `reviewEnabled` 字段：保持现有保存路径；mode on 时保存成功/关闭后 Section/ReviewPage 状态更新（invalidate config/review）。
- 提醒：Section 内联提示（`role=status`/`role=alert`）替代卡顶部 notice；`onActivity` 清除旧 notice；`reset`/`save` 成功后 `invalidateConfig('review')`（沿用现有 `invalidateConfig`）。
- 只读/不可用：`snapshot.writable===false`/unavailable → Section 全部禁用并按现有文案说明；不显示假开关。

### 5.4 UI 组件/函数拆分（预算）

- `client/platform/model-catalog.ts`（~60–90 行）：opt-in `remote.models.catalog()`、`RemoteResult` 解包、generation/缓存/错误/重试；不 raw fetch；无平台包 import。
- `client/workbench/settings/model-whitelist-controller.ts`（~250–320 行，多个 <80 函数）：草稿/目录/保存/冲突/回读/冻结/清理；可重用现有 `useConfigForm`/hooks；不扩 `SettingsField` union。
- `client/workbench/settings/ModelWhitelistSection.tsx`（~180–250 行，函数 <80）：结构/状态/面板；拆分 `ModelWhitelistPanel`/`ModelWhitelistSummary` 若单文件大。
- `client/models/review-whitelist.ts`（<80 函数）+ `ReviewWhitelistNote` 小组件；`ReviewPage` 仅插入组件（+1–2 行，85→≤87）。
- `client/models/diagnostics.ts`/`Diagnostics.tsx`：独立 `plainWhitelistDiagnostic` 小函数/映射；`buildRunChecks` 90 行不动；`AREA_PLAIN` 加两项。
- 新增 `client/workbench/settings/settings-actions.ts`（~120–180 行，函数 <80）：集中 `saveRoutesAction`/`resetWhitelistModelsAction`/`saveReviewModeAction`/`toggleWhitelistModeAction`/共享 dispatch 与守卫（dirty/busy/reviewMode）；`SettingsPage` 只接线，保持 ≤100 行；`settings-ops.ts` 复用既有 mutate/selection helper（不改现有 `saveFieldAction` 签名）；`params.ts`：两字段 metadata（`section`/bucket）；`SettingsCard`/`SettingsPage` 接线；`ParamControl` 可加 `'modelList'` 或仅 metadata 标记；`settings-save` 计数更新。
- CSS：`extra.css.ts` 新类（Section/面板/组标题 sticky/checkbox 行/chips）少量行（client 预算内）；390 设计。
- 新函数全部 <80 行（`fn.ge80` 29/30 仅留 1 槽，目标 0 新槽）；`SettingsPage` ≤100（现 80）、`createReviewPorts` ≤100（98）、`row apply` ≤200（160→~175）、`SettingsCard` <80（或拆 body）；`ReviewPage` ≤100（85）、`buildRunChecks` ≤100（90）；tests.maxSpec <1000 拆 spec。

## 6. 分层、预算与账（v3，含第二轮修订）

### 6.1 分层与落点（推荐 C′）

```
domain/model-whitelist/
  model.ts        ModelRoute / UNKNOWN / WhitelistConfig / ToolGateRaw / Decision 类型
  policy.ts       readWhitelistConfig(raw, readError?) / normalize / evaluateDelivery /
                  evaluateToolGate(raw)（含 classifySkillAction/resolveRoute/deny 文案）/
                  evaluateGovernanceRoute；纯函数，无 platform/Node 依赖（除类型）
  context.ts      AsyncLocalStorage<ModelRoute | UNKNOWN>；runWithReviewModel / currentReviewModel
  turn.ts         TurnRouteTracker（observe/取/删/TTL；纯数据，不读 ctx）
domain/review/
  service.ts      run 增可选 modelRoute；runWithEditRound 处始终 runWithReviewModel(modelRoute ?? UNKNOWN)（~4 行）
  aux-delivery.ts 入参增 model/readWhitelist；执行前 live 复检 review.settings + readWhitelist；skip no-pinned/not-allowed/review-disabled/requires-aux→ack(false)+diag、不调 LLM/不发通知；传 route 给 createPorts/run
  aux-queue.ts    PendingAux.model；deps.readWhitelist；push 透传
  turn-accumulator.ts 新：迁 rows/review 的 messageTextChars/emptyTurn/recordOf
domain/curator/  （不改核心；rows/curator 自动 tick 调 domain evaluateGovernanceRoute 决定是否省略 LLM port；G0-11）
platform/model-policy.ts  新（~45–65 行）：attach root tools/pre-execute；只做原始 config 读取/投影/ALS 回调/组装 deny；不 import domain
platform/review-aux.ts   createReviewPorts(...selection?) 用 selection ?? current()；保持 98–100 行
rows/runtime.ts        调用 attachModelPolicyGate（+4–8 行；deps config/get/diagnostics/currentReviewModel/evaluateToolGate）
rows/review.ts          仅：建 route tracker、listener 早退前转发、normalize 提前、completed 判定/转发到 domain、auxQueue push 多一参、view whitelist 静态字段（由 domain helper 算）；迁出 helpers 后目标净 +≤10–12（rows ≤1496）
rows/curator.ts         自动 tick LLM 提名门（+few 行；budget plan 允许迁 helper；G0-11）
rows/memory.ts / skill-authoring.ts   不改
shared/contract.ts      ReviewViewPayload.whitelist 可选；PARAM_CATALOG 增加 V1 2 行或引用 V1_PARAMS；注释区分 C2 99 + V1 2
client/...              见 §5.4
```
- 依赖方向：domain 不 import platform；platform 不 import domain（deps 回调只接 domain 结果）；rows 可 import domain+platform；client 只 import 自身/shared/ui-primitives；无 raw fetch；无新服务/row/route/error code。写门挂 runtime（不是 review）；自动复核门/route 在 review。

### 6.2 预算账（实测基线；实现前/每 commit 跑 `verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`，当前默认 junction 缺失会 scanner=unavailable）

| 桶 | 实测/上限 | 余 | v3 目标 |
|---|---|---|---|
| rows | 1492/1500 | 8 | 迁 `messageTextChars`(16)+`emptyTurn`(3)+`recordOf`(3)+route/delivery/view helper 进 domain；rows/review 净 +≤10–12，runtime +4–8，curator +2~6；目标 **≤1496–1500**；AST 实测，超限停下走 DCR/再迁 `runDeep` 兜底（14 行） |
| platform | 3891/4000 | 109 | model-policy ~45–65（单入口回调后更小）；createReviewPorts 98→≤100；curator-model 若改 ≤余量 |
| domain | 18928/30000 | 11072 | model-whitelist ~120–170 + 迁入 helper ~25–35 + aux/queue/service 小改；充足 |
| shared | 2659/2712 | 53 | `ReviewViewPayload.whitelist` 2–4 行 + V1/C2 catalog 行；≤~10；够 |
| client | 8192/10000 | 1808 | Section+controller+catalog+params/card/page/ops+review note+diag+css+8 语预计 550–800；分文件/函数 <80；不碰 maxFile |
| fn.ge80 | 29/30 | 1 | 新函数全部 <80（目标 0 新 ≥80）；`ReviewPage` 85、`buildRunChecks` 90、`createReviewPorts` 98、`SettingsPage` 80 不增超 100 |
| row apply | 160/200 | 40 | rows/review ≤~185；runtime 108→≤116；curator 视 G0 |
| tests.maxSpec | 922/1000 | 78 | 新 spec 拆：domain policy / rows review / platform pre-execute / client section 等，每个 <1000 |
| maxFile | 598/600 | 2 | 不改 vault/routes 等大文件；新文件 ≤600 |
| scripts | 7404/8000 | 596 | 若改 verify-parity/verify-budget 需计数并 ≤8000；V1 基线改动计入脚本行数，实现前实测 |

### 6.3 C2 冻结 + V1 独立桶（G06/账，推荐 B2）

- **C2 不篡改**：`C2_PARAMS` 99 条、tier E1 14/E2 39/E3 44/E4 2、`C2.locale.e3` 44、`PARAM_CARDS` C2 `f(` 44、`C2.params` 组计数原值；`docs/configuration.md` 保持「C2 99 映射」；`verify-parity` 加 `V1_PARAMS = 'review.modelWhitelistMode:E3,review.modelWhitelist:E3'` 独立桶：
  - `PARAM_CATALOG` 总长 = 99 C2 + 2 V1 = 101（`/evolution params` = 101）；校验 C2 ids 恰为 99、V1 ids 恰为 2、无其他 extra；C2 tier split 仍按 C2 子集（14/39/44/2）；V1 tier = E3×2；总 E3 = 46；applies live = 44 C2 + 2 V1 = 46、none 53、restart 2；分组 review = 9 C2 + 2 V1 = 11；
  - E3 copy 并集 = C2 E3 44 ∪ V1 E3 2 = 46（`PARAM_COPY`/`PARAM_CARDS` 均 46；`i18n` 46；`config-schema` volatile 46）；
  - `PARAM_CARDS` C2 44 字段保持 `f(` 形式（`verify-parity` 的 C2 e3Count 仍 44）；新两字段用独立 `v1(...)`/显式 bucket 标记（不触发 C2 `f(` 计数），review 卡字段顺序追加在末尾，volatilePaths 顺序与 card keys 一致（`config-schema.test.ts:160`）；`E3_DEFAULTS.review` 补 `{modelWhitelistMode:false, modelWhitelist:[]}`；
  - registry：新增 `V1.params.review.modelWhitelistMode`、`V1.params.review.modelWhitelist` 两个 requirement id；`EXPECTED_REQUIREMENTS` 360→**362**；`EXPECTED_IDS_SHA256` 重算（必须与新增 id 同一次提交/同一 DCR）；G06 implemented 259→**261**/equivalent 6/deleted 95；`C2.locale.e3` 仍 44（V1 copy 由 i18n 46/新增 V1 copy 检查覆盖）；`C2.cards` 仍 7 卡/44 C2 字段；
  - `commands.test.ts:201,208,231`、`routes.test.ts:186-188` 改为 101（99 C2 + 2 V1）；`settings-save.test.ts:10-15` = 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`i18n.test.ts:68` 46；`config-schema.test.ts:156-200` 46；
  - docs：`configuration.md`（C2 99 + V1 2；E3 44 C2 + 2 V1=46；applies/分组分布；新字段行；94 语义不变）、`commands.md`（params 101，注明 99 C2+2 V1）、README/features/getting-started/architecture/development 计数（46/101/46）；`verify-parity` 头部注释更新；此即**显式 DCR/基线记录**（新增 2 个 V1 公共参数；不改写 C2 旧事实）。
- 备选 B1（新字段不进 PARAM_CATALOG，`/evolution params` 仍 99，C2/G06 不动）不采用：/evolution params 诊断看不到新字段；B2 多一次显式基线更新但语义诚实、可审计。
- 同步文档/测试/账：tests 断言上述；`docs/tools.md`/`errors.md`（PROTECTED reason=model-whitelist、可行动文本、写/只读/遥测/边界）；`docs/features.md`、`getting-started.md`、`architecture.md`、`development.md`、`security-and-operations.md`（文件/外部同步旁路）、`verification.md`、`release-runbook.md`、包 README 摘要；`COPY-DECK.md` 中文定稿 + 8 语。
- freeze/assets：新增/修改 frozen 文件重基线（`shared/contract.ts`、`platform/config-schema.ts`、`platform/review-aux.ts`、`rows/review.ts`、`rows/runtime.ts`、`rows/curator.ts`、`client/...`；新 domain/client 文件纳入 scope 规则）；`allowedPaths` 空；`check-assets` 31 个模型可见资产符号不改（不改工具描述/schema）。
- 版本：本设计不实现/不发布；实现后作为新版本（0.78.0 之后，如 0.79.0；平台线仍 rc5/next 沿用 npmTag）；不移动 v0.78.0。

## 7. 替代方案（含第二轮）

| 方案 | 机制 | 结论 |
|---|---|---|
| A. 只门控 auto review | — | 否（用户要求 all） |
| B. v1 tracker + per-execute + request/header | — | 否（轮次错/重复/预算） |
| **C′（采用）**：assistant.source 轮次 + pinned/UNKNOWN ALS + runtime 挂 pre-execute + domain 单入口 + 卡级 Section + helpers 迁 domain + C2 冻结/V1 桶 + lastSkip 砍 | §3/§6 | 推荐 |
| D. domain 写层门禁 | — | 否（易误伤非模型写者/merge/curator；二期可选） |
| E. per-tool execute/wrapper/隐藏工具 | — | 否（漏只读/时序/覆盖差） |
| F. current()/request-header 轮次 | — | 否 |
| G. `lastSkip` 展示 | 跨会话归因/写入接缝 | 否/砍（诊断页记录替代；后续另设计） |
| H. C2_PARAMS+2 | 改写旧 99 事实 | 否；采纳 V1 独立桶 B2 |
| I. 写门挂 review 行 | row 失败 fail-open | 否；挂 runtime（H-2）；配置所有权/未激活边界 G0-9 记录 |
| J. 自动改 reviewMode/空列表允许开启/手输目录/独立卡 | — | 否（用户确认 + R 轮结论） |
| K. curator LLM 提名不处理 | 范围缺口 | 否；治理模型不在名单时跳过 LLM 提名（确定性规则照常；merge 不管） |
| L. 文件/shell 工具也拦 | 需 FS 沙箱/平台权限 | 否（不改平台；边界写清，文案限定插件工具；如需绝对隔离另用平台权限/沙箱） |

## 8. 阶段、G0 探针与验收（本任务只到设计 + 两轮评审）

- **Phase 0 探针**（先做，只读/最小原型）：
  - G0-1 `sessionProjections` 在 root/rows ctx 可读、`getProjections(session,['modelSelection']).lastUsed` 稳态/刚切未发/aux 父/PTC 父/子代理/重启；fallback `requestHeader()`；不可用→拒绝。
  - G0-2 `assistant/message.source` 每步/工具步/失败重试/混合/子代理/PTC；listener 提前 normalize + 早退前 route tracker 不影响现有 accumulator；轮中加载 started=false。
  - G0-3 `tools/pre-execute` root 覆盖 native/PTC/aux、早于 family confirm/approval/threat、exec.arguments/deny 文本/info/durable、无 agent。
  - G0-4 ALS：`ReviewService.run` 绑定（pinned 与 UNKNOWN）→ pre-execute 读取；并发/嵌套/多会话不串；旧 aux 运行中开模式 UNKNOWN deny。
  - G0-5 **只装 family 的 fresh profile**：`remote.models` 服务是否在（由 `api/remotes` 提供）；`ctx.inject(['remote','remote.models'])`/`ctx.get`、`RemoteResult` 解包、groups/failures/default、刷新；若服务不在图里 → 加包（触发 G05 client 允许清单变更）或 host 路由备选设计；不降级手输。
  - G0-6 configForms：宽松叶子 `z.any()`/`z.array(z.unknown()).volatile()`（或覆盖标量/数组的 union）投影/顺序/默认/`mutate set`/revision 初值 undefined/冲突恢复/回读/重启/`unset+set` 多 op 原子性；确认坏条目**不会**使 review 行拒载（与 G0-9）。
  - G0-7 rc5 设置页基线：0.78.0 在 rc5 上的设置页/configForms/8 语/模型目录可用；再叠加 Section。
  - G0-8 `--deep`/learn/nominate/merge 写入工具面、job-child 只读、learn inject 后弱模型写被拒；源码已表明 deep/nominate prompt 只读，仍需验工具面；结果回写 UI/docs。
  - G0-9 review 行非白名单配置/模块未激活/配置不可读时的行激活粒度；宽松白名单 schema 下坏白名单数据不拒载 row（与 G0-6 互证）；runtime 挂门是否仍在/能否读 review 配置；写门与写工具生命周期；文档边界；不称无条件 fail-closed。
  - G0-10 AST 预算（rows/platform/client/函数/apply/ge80/maxFile）与函数上限；`volatilePaths` 顺序/`v1(...)` 计数；实现前实测。
  - G0-11 curator 自动 tick LLM 提名路径/治理路由来源；门控只影响 LLM 提名、确定性规则照常、手动 condense/merge 不受限；若不可行停下升版。
  - G0-12 配置读取抛错/非布尔 mode/坏列表/文件降级到旧版再升回配置保留（forward-compat）；运行时 fail-closed 与 `review` 行未激活边界。
  - G0-13 completed 弱轮跳过对 notice window/pending debt/aborted/重启语义；非 completed 原 turnEnd；`reviewEnabled` 顺序；测试锁定。
- **Slice 1（host/domain/platform，无发布）**：domain model-whitelist/turn；ReviewService.run ALS；aux-queue/delivery live 复检/readWhitelist；platform/model-policy（runtime 挂门，domain 单入口）；rows/runtime 挂门、rows/review 转发/门控、rows/curator 自动 LLM 门；诊断；只读/遥测/边界；全量单测/集成 + G01/G05/G06（V1 基线需 DCR；若 config schema/params 先不落地，Slice 1 读未声明 key 可用 ConfigPort 读取——G0 验证；计数测试放 Slice 2 前保持绿）。
- **Slice 2（UI/账）**：Section/controller/catalog port/ReviewWhitelistNote/诊断白话；PARAM_CARDS/param-copy/catalog 8 语；PARAM_CATALOG V1 2 行；config-schema 追加末尾；44→46/99→101 等计数与文档；G06 V1 基线/DCR；freeze 重基线；全量 tests+G01–G08 + rc5 真机设置页（保存/重启/目录/只读/失败/revision/390/8 语）。
- **评审通过标准（用户 2026-12-25 指示）**：在“长期最优、不屎山化”标准下，**三位全新上下文独立评审者均给出 `pass` 或 `pass-with-nits`（无高/中必须改）才算通过**；任何一位 `changes-required` 或存在高/中阻塞 → 主会话回查、修订升版，重新拉三位全新评审者，直到通过。不得以“可后置/不影响首版”放行架构债或静默失败；确属外部边界（如文件/沙箱、未装模块）须显式写在 UI/文档/发布记录并获评审认可。
- **Slice 3（发布级，后续版本）**：独立发布复核；rc5 fresh profile 新装真机（设置保存/重启、强/弱/混合轮次 auto review、旧 aux/运行中开模式、弱模型写拒且无落盘、PTC 嵌套、feedback/pin/unpin 拒、只读可看+usage、reviewMode/空列表/非法配置、review 行未激活边界、curator LLM 门、诊断/复核状态、目录失败）；验收三层：fake 集成 / rc5 真机宿主 / 真实模型；**发布门槛至少一次真实提供方：名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒**；拿不到真实模型则发布说明明确标“未验证真实模型”，不能以 mock 代替；8 语母语/390 截图、README/docs 更新、不移动 v0.78.0。

## 9. 仍需注意的边界/未验证（v3）

- `sessionProjections` 可读性（root/PTC/aux/子代理/重启）、`assistant/message.source` 真机形状、ALS 穿透/UNKNOWN、root `tools/pre-execute` 覆盖与 deny durable、对象数组/宽松数组 `volatileForm`、`remote.models` 在 fresh profile 是否存在、configForms revision/冲突/多 op 原子性、review 行失败粒度、curator 自动路径——全部列 G0，不声称已成立。
- 文件/shell/外部同步旁路：不在拦截范围；若模型可写 `<DSH_HOME>/evolution/skills`/`memories` 或 DB 并经外部同步导入，白名单不能阻止；需平台文件/沙箱权限或关闭外部同步另行保证；用户可见文案限定“通过插件工具”。
- `review` 模块未激活/配置不可读时白名单随模块关闭；若要求模块故障仍写门生效需迁移配置所有权/独立卡，另立设计。
- 手动 `--deep`/learn/job child 的工具面与只读保护待 G0-8；未确认前不承诺无绕道。
- 真实模型强/弱轮次行为、桌面端、8 语母语质量、390/800 布局、暗色、读屏、真实工具拒绝用户的呈现（对话内模型说明）未验证；发布前必须真实模型层证据（或明确标未验）。
- 第三轮评审（v4）待做/结果见 `REVIEW-ROUND-3.md`；通过前不进入实现。
- 预算估算（rows ≤1496–1500、platform ~45–65、client 550–800、fn 槽）需实现前 AST 实测；`review.view.whitelist` 对旧客户端为可选字段兼容（R5 L-4）；`lastSkip` 已砍，如业务需要“最近记录”另立归属设计。
- v2 头部基线 commit 写错（`1f906523c` vs 实际 `0f1257a09`；v3 已改；无源码差异）。

## 10. 评审归档

- 第一轮：`MODEL-WHITELIST-DESIGN.v1.md`、`reviews/round-1/`、`REVIEW-ROUND-1.md`。
- 第二轮：`MODEL-WHITELIST-DESIGN.v2.md`（冻结 sha256 `749b8ae6…0965`）、`reviews/round-2/R4-protocol.md`、`R5-architecture.md`、`R6-product.md`、`REVIEW-ROUND-2.md`。
- 本文件 v3 = 第二轮采纳后的修订稿；配套 `COPY-DECK.md`。本轮结束仍为设计，无实现代码/发布。
