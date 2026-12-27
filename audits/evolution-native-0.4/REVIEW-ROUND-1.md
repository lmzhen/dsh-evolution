# 设计评审记录 · Round 1（协议 / 架构 / 产品三透镜）

- 日期：2026-12-27。
- 评审对象：`EVOLUTION-3.0-NATIVE-DESIGN.md` v1（原文存档为 `EVOLUTION-3.0-NATIVE-DESIGN.v1.md`）。
- 冻结基线：设计 v1（85,020 bytes）；插件源码 0.79.0，HEAD `2a5bd793a`（0.4 兼容分析报告提交之后，无产品代码改动）；平台源码 `dsh-v0.4.0-rc.1` @ `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`（`D:\dsh\_lab\dsh-040-rc1-source`）。
- 评审方式：3 个新开的独立子智能体（未 fork、不含作者结论），分别按协议/可落地性、架构/替代方案、产品/语义/发布透镜只读评审；首轮因子智能体额度中断后，主会话向三者发消息恢复并取得完整报告。主会话对每条发现回查源码后才写入下表；评审原文与回查结论分开记录。
- 结果：三透镜均 **REVISE**；主会话采纳/修正/拒绝见下；设计升到 **v2**。**未写实现代码**。

## 1. 三位评审结论（一句话）

| 透镜 | 评审者 | 结论 | 摘要 |
|---|---|---|---|
| 协议/可落地性 | neutral-protocol | **REVISE** | 原生 aux 槽位+一次性严格 JSON+动态上下文方向在 rc.1 成立；但工具 `timeoutMs` 与“一直等待”确认冲突、approval intent 无固定原生卡、`prepared.stream` 必须带 `prepared.config`、aux 任务只在 Plugins 页、`snapshotEvents` 已禁新调用、迁移入口自相矛盾、SkillProvider 字段归属需更正。 |
| 架构/替代方案 | neutral-architecture | **REVISE** | 方向成立；但旧 aux 复核是写者而新设计退成只读（自动维护降级）、读证据双权威、Vault 库文件名错误、删自定义根丢外部编辑、单行代价未定价、复核状态可再简化；备选 A（Vault+删 VaultHome）/B（复核二阶段）/C（confirm+提案）推荐。 |
| 产品/语义/发布 | neutral-product | **REVISE** | 升级会静默放宽安全项且迁移器自相矛盾；确认契约按字面不成立；自动维护/反馈归属/合并二审质量承诺过度；删 inspect/review 与健康覆盖信息无等价；验收可绕真机/回退、缺破坏清单。 |

## 2. 漏洞表与主会话回查

### 2.1 高严重度（全部采纳）

| # | 来源 | 问题（评审） | 回查证据 | 处置 / v2 位置 |
|---|---|---|---|---|
| H1 | 协议 | 写工具声明 `timeoutMs` 会经 base 的 `tool-call-timeout-policy` 把 `exec.signal` 换成 deadline；确认若用 `exec.signal` 调 `ask`，“一直等”到点会被 `ASK_ABORTED` 打断。 | `[P]/bundle/base/cordis.patch.yml:452` 挂 `dsh-tool-call-timeout-policy`；`[P]/guard/timeout-policy/src/index.ts:1-21` 说明按 `timeoutMs` 武装 deadline；`[P]/interaction/user-questions/src/index.ts:365-369` 的 `ask` 将 `request.signal` 传入并参与取消/超时。 | **采纳**：会进入 ask/timeout 确认的写工具**不声明 `timeoutMs`**；确认等待只受外部 `exec.signal` 与自身 `timeoutMs` 控制。v2 §1 tools/审批行、§5.3、§5.9。 |
| H2 | 协议 | 第三方 approval intent 得不到“原生审批卡”：唯一识别 `kind:'approval'` 的客户端是 CUA 自己的渲染器，只匹配 `cua-app-access`/`cua-system-input`；通用路由只特判 `plan-review`，其余落普通 QuestionFlow；固定 allow/reject 文案、subject/display/remember 不生效。 | `[P]/computer-use/cua/src/client/ApplicationApproval.tsx:15` 只匹配 `cua-app-access`/`cua-system-input`；`[P]/client/ui-user-questions/src/client/QuestionComposer.tsx:239-255` 只走 QuestionFlow/plan 分支；`[P]/interaction/user-questions/src/index.ts:397-439` 校验 detail/单题/options 与标签一一对应。 | **采纳**：前台确认改为**原生通用提问**（普通单题+两 options+detail，不用 intent），原生渲染+原生 timeout 倒计时；不承诺固定审批卡/remember。v2 §1 审批行、§5.9。 |
| H3 | 架构 | 旧 `reviewMode=aux` 的自动复核是**写者**（允许 `memory/skill_manage/skill_search` 工具、prompt 要求更新技能库），v1 新设计只出 findings+提醒，自动维护降级。 | `[E]/shared/review-prompts.ts:19` “Review the conversation above and update the skill library.”；`[E]/domain/review/aux-delivery.ts:64` allow set `memory,skill_manage,skill_search`；旧 `review-prompts` 全文要求写。 | **采纳**：增加两阶段自动维护 `review(只读) → maintenance.author(具体变更) → 确定性校验/策略/授权 → autoApply 写或提案`；保留并强化原自动维护价值；质量门控制默认 autoApply。v2 §3.3、§5.5、§8、附录 A/B。 |
| H4 | 架构 | 读证据双权威：v1 一处说 Vault 权威，一处说来自 Session 原生事件/统一证据账本可重建。 | `[E]/vault/schema.ts:122-130` 当前有 `read_evidence` 表；但证“模型看过什么”的原始事实在原生工具结果/事件里，表是插件索引。 | **采纳**：明确事实源=原生会话工具结果或 author 任务证据包；Vault `read_evidence` 仅可重建索引/缓存；明确 actor=会话绑定、reviewer 证据不得转借给 author。v2 §2.2、§5.3。 |
| H5 | 产品 | 升级把安全项静默复位为更宽松默认，迁移器自相矛盾：v1 一处要 `evolve-migrate config`，另处删除 `migrate/**`/bin；旧白名单/确认/保护名单可能失保护。 | `[E]/docs/configuration.md:254-312` 默认与安全项；`[E]/package.json:93-94` 当前 migrate bins；v1 L153/L108/L373 自相矛盾。 | **采纳**：新增§2.5：Vault 打开幂等 upcast；旧配置检测→**受限安全模式**（禁模型写/自动任务，不默认为更宽松）；保留独立一次性 `evolve-migrate-config`（0.80 窗口）；旧 0.69 数据迁移器退役；回退演练。v2 §2.5、§8、附录 B。 |
| H6 | 产品 | 确认契约按字面不成立：v1 写 `approve:true,reject:true` 自存 remember；平台要求 detail、单题、options 与标签对应、标签互异，且固定审批卡仅 CUA。 | 同 H2 的 validation/types 证据；`AskUserQuestionIntent` 的 approval 需要 `approve/reject` 字符串标签（非布尔）、`remember?` 等，detail 必填、单题、选项数=标签数。 | **采纳**：统一普通提问，不写 intent；仅选中“允许本次写入”算通过；无 remember/永拒。v2 §5.9、附录 B。 |
| H7 | 产品 | 自动维护放弃旧写入能力；质量承诺/A/B 无门；合并二审被删；原生 message feedback 被并入技能质量过度归因（可改/删评、整体评价、加载≠使用）。 | 同 H3；`[E]/domain/merge/authoring.ts` + 旧 AuxModel 二审（`docs/features.md:24,212`）；`[P]/feedback/message-feedback/src/types.ts:16-58` 定义按消息、可版本化改/删，语义是回复整体评价。 | **采纳**：H3 两阶段；merge `author→critique→revise→proposal`；原生 feedback **只作独立可撤销、按最新版本/删除同步的观察信号，仅关联该回合实际 skill 调用，不入质量/健康/整理分数**；A/B 质量门写入 §8。v2 §3.3、§5.5、§5.7、§8。 |

### 2.2 中/低严重度（逐条回查）

| # | 来源 | 问题 | 回查证据 | 处置 / v2 位置 |
|---|---|---|---|---|
| M1 | 协议 | `prepared.stream` 必须回传 `prepared.config`，否则 `INVALID_PREPARED_CALL`；v1 只传 `{system,messages,maxTokens}`。 | 评审引 `[P]/llm/llm/src/index.ts:1002-1011`、`call-config.ts:66-76`、`[P]/experimental/auto-review/src/index.ts:685-698`（实测 auto-review 用 `{...prepared.config,system,messages,sessionId,purpose,signal}`）。 | **采纳**：展开 `prepared.config`；purpose 若用需 `LlmRequestPurposeMap` 合并；v2 §1、§3.2。 |
| M2 | 协议 | 第三方 aux 任务不在 Settings→Models，只在 Plugins；`rowId` 必须等于声明行 entry id；`builtin` 才独立 Plugins 条目。 | `[P]/client/ui-settings-models/src/client/PluginModels.tsx:25-51,81-106`（按 rowId 归属 bundle；builtin 为 rowId undefined）；`ModelsSection.tsx:765` 的 `<AuxiliaryModels>` 不接 tasks；`[P]/llm/auxiliary-model/src/index.ts:132-135` `rowId=owner`。 | **采纳**：入口改为 Plugins→能力进化→设置；运行时行 id `evolution`、page=`'bundle'`；偏好行 id 精确 `auxiliary-model-evolution-*`；`label`=`LocalizedText`；依赖加 `@deepseek-ai/dsh-auxiliary-model`。v2 §1、§2.4、§5.10、R1。 |
| M3 | 协议 | v1 恢复扫描照抄 `snapshotEvents`，0.4 已标 deprecated 且禁止新调用；同 step overflow 重试不重跑 pre-step。 | `[P]/core/session/src/session.ts:78,90,99,107`（`snapshotEvents/ownEvents` 等 deprecated，`readEvents` 为异步新 API）；`[P]/core/agent-loop/src/agent.ts:441-463`（`while(true)` 重试时 refreshContext+project；只对 runtime-context 重建）。 | **采纳且进一步升级**：不再手写 pre-step 上下文/扫描 surface；改用原生 `systemPrompt.context`+平台 runtime-context，平台处理压缩重试；历史/回填用 `readEvents`/`sessionQuery`。v2 §1 Session 动态上下文行、§4。 |
| M4 | 协议 | 迁移入口自相矛盾（要 CLI vs 删 migrate；旧 pending stale 无 owner）。 | v1 L153/L108/L373 自相矛盾；当前 `[E]/package.json:93-94`；Vault 打开入口 `[E]/rows/runtime.ts:58-63`。 | **采纳**：Vault 打开幂等 upcast（旧 pending→superseded）；配置迁移 bin 保留；旧 0.69 migrator 删除；v2 §2.5、§6。 |
| M5 | 协议 | SkillProvider 0.4 形状/`contentRevision` 归属。 | `[P]/skill/skill/src/index.ts:265-303`：provider 只有 name/list/get；source/rank/invocation/resourceBase 在 candidate；complete 在 observation；invalidate 在 control；`[E]/platform/skill-provider.ts:13-14,134-137` `contentRevision` 是插件自有。 | **采纳**：v2 §1、§5.2 改写。 |
| M6 | 协议 | 无 agent 的 `ask` 绕过 root 校验。 | `[P]/interaction/user-questions/src/index.ts:365-369`：`agent===undefined` 直接 `executeAsk`。 | **采纳**：确认适配器强制 `agent: exec.agent`，缺失→`CONFIRM_UNAVAILABLE`；v2 §5.9。 |
| M7 | 架构 | Vault 文件名错误：v1 写 `home.db`；真实 Vault 打开 `<root>/state.db`。 | `[E]/vault/vault.ts:46-50` `openVault` 打开 `${root}/state.db`；`[E]/rows/runtime.ts:58-59` root=`roots.paths.homeDir`；`[E]/platform/home-paths.ts:271` `dbFile: home.db` 字段无调用（stale；旧 0.69 导入在 `change/vault-home-open.ts:14` 用 migrationRoot/home.db）。 | **采纳并纠正细节**：Vault=`<DSH_HOME>/evolution/state.db`；v2 指出 `home-paths.ts:271` 陈旧字段需修正/删除；`home.db` 仅旧 0.69 staging。 |
| M8 | 架构 | 固定 root 丢外部编辑：v1 删 `skills.root`/`memory.root`，旧用户自定义根不再 reconcile。 | `[E]/platform/home-paths.ts:248-270` 从旧 `skills`/`memory` 行读取 `root` 并解析；`shared/paths.ts:165`。 | **采纳**：单行配置保留 `skills.root`/`memory.root` 并映射；`skills.protectedNames` 也保留；v2 §2.4、附录 A。 |
| M9 | 架构 | 单行代价未定价（配置/单 surface 异常波及全 runtime）；预算 2.5 万 > 2.3 万。 | 旧 12 行 `evolution-all/cordis.patch.yml`；v1 L374 预算区间与合计不一致。 | **采纳**：surface 独立 child scope+诊断；配置实时/volatile 或重载幂等；分域预算合计 ≤22,100、硬上限 2.3 万；v2 §2.4、§6、R9。 |
| M10 | 架构 | 复核状态/debt 可再简化。 | 旧 `domain/review/debt.ts:25` `DebtBookStore`；新设计无需持久计数账本。 | **采纳**：`lastReviewedSeq`+`lastDeliveredArtifactId`（+可选 pending artifact）；重启用原生日志回填；v2 §5.5。 |
| M11 | 产品 | 删 `inspect/review/list` 无等价读 support；提醒叫模型“忽略”却无动作；缺发现区/ack；健康 13 信号/旧 46+2 设置未盘点；扫描完整性/安装范围信息丢失。 | `[P]/skill/tool-skill/README.md:55-56` 加载器只正文+资源目录不列 support；`[E]/docs/features.md:101-129` 健康契约与 13 信号；`[E]/docs/configuration.md:230-302` 46+2 字段。 | **部分采纳**：保留 `skill_manage inspect`（删 review/list）；提醒文案不要求“调用 ignore”，findings 入 Insights 并加“知道了/忽略”工作台状态；13 probe 全保留+覆盖缺口展示；安装形态用 `plugins.detail.badge`；新增附录 A 映射全部设置组/动作；v2 §5.3、§5.5、§5.8、§5.10、附录 A。 |
| M12 | 产品 | 发布验收可绕真机（桌面“按环境”）；回退只假设重装；缺破坏性清单；deliver/autoArchive/旧 pending 变化未披露。 | v1 §8 桌面措辞、§9 回退；旧默认见 `configuration.md:270-287`；v2 已改。 | **采纳**：桌面必测或书面用户豁免；升级→写→回退 0.79→读史/再写/恢复配置演练；新增附录 B 破坏性对照（含 deliver、autoArchive 默认 false、autoApply 质量门、旧 pending 标失效、inject 模式退役）；v2 §2.5、§8、附录 B。 |
| M13 | 协议 | `ctx.inject([...])` 多服务是否等全部到位未验证（本树无 Cordis 包）。 | 不能在本树核实 Cordis 包内部；属实现边界。 | **保守处置**：设计不依赖多服务数组等待，改为逐服务 `ctx.inject(['x'], child => …)` 可选绑定，缺服务只关相应 surface；真机/集成测试验证。v2 §2.4。 |
| M14 | 架构 | `modelPolicy` 是第三概念，可删。 | 用户可感安全功能（0.79 新增），旧配置/测试存在；删会改变产品安全承诺。 | **拒绝删除**：保留并收窄为“仅模型发起的写入/自动任务”的 allowlist；说明用户显式命令/人工批准不受限、extract 第二步模型工具应用受门；风险 R5；v2 §5.9。 |

### 2.3 主会话补充发现（非评审要求）

- **`systemPrompt.context()` 原生动态上下文**：v1 与三位评审都围绕手写 `agent/pre-step` / `MessageSourceMap` / surface 恢复；主会话在回查平台源码时发现 0.4 已有 `PromptContext`/`systemPrompt.context` 原生入口，并由内置 `runtime-context` 统一投影为 durable `user/message`、自动处理 supersession、fork、同 step overflow 重试重建（`[P]/core/system-prompt/src/index.ts:113-125,378-412,626-635,686-714`、`[P]/core/agent-loop/src/agent.ts:438-463`、`[P]/core/agent-loop/src/runtime-context.ts:65-110`）。这同时解决评审 M3/压缩重试/自定义 source 风险，故 v2 §4 整体改用该原生接口，**不再使用 pre-step/自定义 source/surface 扫描**；原 R2（自定义 MessageSourceMap）相应替换为 runtime-context 行为实测风险。
- **`primary` 无会话解析**：`AuxiliaryModel` 选 `primary` 需调用者提供 route；新增 `ctx.agentDefaultModel.currentSelection()`（`[P]/core/agent-default-model/src/index.ts:49-75`）作为全局任务的 primary 来源，缺失则 typed `MODEL_ROUTE_UNAVAILABLE`；v2 §1、§3.2。
- **`Slot.Config.model` 无 per-task automatic**：槽位偏好只允许 `'auxiliary'|'primary'|{provider,model}`（`[P]/llm/auxiliary-model/src/slot.ts:24-36`）；v2 修正为 `auxiliary` 跟随共享默认；移除 v1 的“curator 若选 automatic”表述。
- **子代理/工具超时/上下文 API 的行号与 v1 描述多处按源码校正**；v2 全部以回查后的路径/行号为准。

## 3. 仍然成立 / 做得好的方面（评审共识）

- 方向成立：删除自建审批/Job/子代理执行器，统一原生辅助模型槽位 + 一次性严格 JSON + 原生工具/动态上下文/UI 组件，是比接口级迁移更简单、更可验证的架构。
- Vault 唯一权威、保留自定义 SkillProvider/`skill_manage`/`skill_search`/写管线与历史恢复，正确；`systemPrompt.context` 与原 `systemPrompt.section`/inbox 方案相比进一步减少状态。
- 保留原生 `skill` 目录/加载所有权、不重复注入 catalog；`presentCall/presentResult`、`host:'independent'`、`isConcurrencySafe`、`prepareCall` 严格读取等契约引用准确。
- 5 视图/原生组件/设置壳/8 语/插件详情、`plugins.detail.badge` 方向正确；`ui` 原生 Modal portal 不继承 scoped token 的硬理由成立。
- 旧 pending 标 stale 不做静默应用、升级需迁移/回退演练、破坏性清单等产品诉求已进入 v2。

## 4. v1 → v2 变更清单

1. **上下文层整体替换**：§4 改为 `systemPrompt.context` 三个 `PromptContext`（`evolution-memory`/`evolution-review`/`evolution-handoff`，`required:true`，`interpolate:false`），平台 runtime-context 负责投影/supersession/压缩重试；交付状态=`lastDeliveredArtifactId`，以“快照后出现 assistant/message”为实际使用；删除自造 pre-step/source/surface 恢复；R2 替换；决策表与不变量同步。
2. **自动维护两阶段**：新增 `maintenance.author` 任务与 `review.autoApply`；review 只读 findings；author 产具体变更；确定性校验+策略+授权；autoApply 写/否则提案；`review.deliver` 只投未自动应用/需注意项；保留旧 aux 自动写入能力；质量门决定默认 autoApply；附录 B 披露。
3. **合并质量阶段**：`merge.author → 确定性校验 → merge.critique（evolution-review 槽位）→ 最多一次修订 → 提案`；旧 AuxModel 二审由显式阶段承接；critique 失败不产提案。
4. **审批修正**：前台为原生通用提问（普通单题/两 options/detail，无 approval intent/remember/固定卡）；`ask` 无 timeoutMs、`timeout` 原生 timeoutMs；`agent: exec.agent` 必填；子代理/无 answerer/缺失→不可用不写；确认型写工具不声明 `timeoutMs`；模型策略走 pre-execute/authorizer，不走 guard；`guard` 仅硬限制。
5. **任务层平台细节**：`prepared.stream({...prepared.config,...})`；`purpose` 合并声明；primary via session/`agentDefaultModel.currentSelection()`；槽位 `label`/`defaultModel`/`defaultEffort`/`page:'bundle'`/`rowId` 精确；Plugins 入口；依赖加 `@deepseek-ai/dsh-auxiliary-model`；per-task 无 automatic。
6. **数据/存储更正与简化**：Vault=`<home>/evolution/state.db`（`home.db` 只是陈旧字段/0.69 staging）；保留 `skills.root`/`memory.root`/`protectedNames`；读证据事实源=原生工具结果或 author 任务证据包，Vault 表仅索引；复核状态=`lastReviewedSeq`+`lastDeliveredArtifactId`，无 debt/notice 账本。
7. **迁移与安全**：§2.5 安全模式+配置迁移 bin+Vault 幂等 upcast+回退演练；旧 0.69 migrator 退役；附录 B 全量破坏性对照（含 deliver/autoArchive/autoApply/pending/inject 退役）。
8. **保留/映射与验收**：`skill_manage inspect` 保留；findings 工作台 ack/ignore；13 probe 全保留+覆盖缺口；用户评价独立不入质量分；附录 A 46+2 字段/功能 keep-map-retire；分域预算 ≤22,100/硬上限 2.3 万；surface child scope/volatile/重载测试；桌面必测/书面豁免；质量门 A/B 明确；回退演练；R1–R15 重写。

## 5. 未验证 / 需实测（v2 §9 汇总）

- R1 aux 行在 all/host × web/desktop 的 Plugins 设置可见性/label/无会话 primary；
- R2 `systemPrompt.context` 的 required/抑制/complete prompt/fork/压缩重试/归属/求值异常；
- R3 真实模型一次性任务/两阶段/merge critique 质量、延迟、成本、上下文上限与质量门样本；
- R4 `userQuestions` 通用提问在四端/子代理/无 UI/取消/超时/自定义答案；工具无 timeoutMs 与 timeout-policy；
- R5 模型策略实际 route/extract 第二步 actor；
- R6 双进程后台/提案竞态；
- R7 0.79 profile 配置读取/安全模式/迁移映射完整性；
- R8 Vault upcast 与回退 0.79 读取新数据；
- R9 单行配置/重载/surface 隔离/aux 行/插件详情；
- R10 VaultHome/旧 domain 重写回归（读证据/保护/抽取/合并/预算/reconcile/回滚）；
- R11 原生 UI 组件/5 视图/13 信号覆盖展示/窄屏暗色 8 语键盘；
- R12 新依赖/发布/G05/契约锚点/生成物；
- R13 退役功能沟通；R14 autoApply 默认与 inject 退役影响；R15 证据包/读证据/CAS/转借。

## 6. 结论

v2 已吸收全部高严重度发现与可采纳的中/低发现；唯一明确拒绝的是“删除 modelPolicy”（保留为收窄的模型发起操作白名单，理由见 M14）。v2 把上下文与自动维护两个核心接缝换成了平台原生能力（`systemPrompt.context`/runtime-context；review→author→write/proposal），比 v1 更简单、更完整、更可验证。**下一步是 v2 的实测/实现前验证（§8 Phase 0/1 门槛与 §9 风险项），不是直接发布。**
