# DSH 0.4 最小必要迁移方案（v5 · 用户可感功能不变）

- 状态：**v5**（2026-12-27）。v1–v4 的宏观重构方案归档在同目录 `.v1.md`…`.v4.md`；本文件按用户最新约束重出方案：**宏观用户可感功能不变；只做 0.4 必须要做的；有意选择只允许“实现方式变化但用户可感功能不变”；任何非做不可的功能侧变动逐条详细汇报、不得隐瞒。**
- 目标平台：`dsh-v0.4.0-rc.1`（tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码 `D:\dsh\_lab\dsh-040-rc1-source`）。本发布 platform line 精确 `0.4.0-rc.1`；后续 0.4.x 按平台线升级流程再升。
- 现状基线：插件 0.79.0（`@lmzhen/dsh-evolution*`，platform line `0.3.0-rc.5`；仓库 `D:\dsh\dsh-evolution-1.0`）。**功能/行为基线以 0.79.0 的 `docs/features.md`、`docs/tools.md`、`docs/configuration.md`、命令/查询/设置/页面/行装配为准。**
- 证据记号：`[P]`=0.4.0-rc.1 源码（相对 `[P]/packages`）；`[E]`=插件源码（相对 `[E]/packages/evolution/src`）；`[A]`=插件 `audits/`；旧接口结论见 [REPORT.md](../dsh-0.4.0-compat/REPORT.md)。
- 本文件只做设计，不含实现代码；不改变 v4 已归档历史。

---

## 0. 结论（先回答约束）

1. **只有 3 个用户可感功能因 0.4 删接口而不得不改实现**：深度复核（`review.deep`）、合并作者（`merge.author`）、整理提名（`curator.nominate`）。三者旧实现都依赖 0.4 已删除的“子代理 + 结构化终稿”协议（`outputSchema/structured`，`structured.ts` 删除；旧插件 `[E]/jobs/subagent-jobs.ts:58-79` 读取 `result.structured`/`JSON.parse`，`[E]/jobs/specs.ts:68-100` 定义三个 schema）。其余任何用户可感功能都不被 0.4 强制改写。
2. **v5 只替换这 3 个 Job 的执行端口**：用**原生多轮工具调用 Agent Worker** 替代旧子代理执行（符合用户“2026 年大模型直接多轮调工具效果最好；结构化输出/固定工作流过时”的方向），并保持原有输入、输出、JobManager/RunStore、合并提案/AuxModel 二审、command 结果文本、错误码、超时/并发/取消、白名单/审批/治理门、历史/回滚等**所有契约不变**。Worker 通过工具读技能/证据、通过**提交工具**交回与原 output 同形的结果（是工具调用参数，不是终稿 JSON；最终回复是自由文本摘要，不被解析）；模型可多轮读、遇到工具校验错误自行修正。旧的 JobManager/active-children/output 校验/各调用方代码保留，只换 `JobSubagentPort` 实现。
3. **v4 的所有宏观功能改动撤回/延期**：不改 UI/页面、不并配置、不删字段/命令/功能、不换上下文注入方式、不改审批/确认语义、不改模型白名单语义、不改自动复核/自动维护/整理/合并的行为与默认、不新增 aux 模型设置/收据/质量默认/自动直写 opt-in、不退役 replay/学习图/params/doctor/健康/维护/诊断/迁移器、不合并行/单配置、不重写 Vault/领域/客户端。完整撤回清单见 §5；v4 只作为“未来可选重构储备”，**不进本发布**。
4. **唯一有意选择但用户可感功能不变的改动**：3 个强制路径改用原生 Agent Worker 多轮工具执行；以及 Worker 读取大技能时的**内部分页**（仅 Worker 内部读工具；主 Agent 的 `skill_manage inspect` 与用户行为不变；分页在 0.4 spill 12500 阈值内保证能读全，属实现细节）。除此之外没有第二类主动改动。
5. **必须汇报的功能侧差异**（§4）：3 个路径均从“真实子代理 child + 终稿结构化结果”改为“独立 Worker Agent（带 subagent-origin 标记）+ 工具提交结果”。对外输入/输出/提案/文本/错误目标逐项不变，但以下实现差异可能被感知/需实测并如实汇报：子代理目录/子代理面板里的执行 trace 可能不再以平台 subagent 条目出现（Worker 仍是原生 Session，回执/run 记录有 `childSessionId`）；工具面收窄为 Evolution 只读工具 + 提交工具（旧 child 继承平台工具，但三任务 prompt 本身禁止写/直接改；新 Worker 物理上无写/无 bash/fs/web/PTC）；模型改为通过提交工具交结果（prompt 增加工具说明，旧的“Output must match schema”由工具 schema 承载）；多轮调用时延/模型行为可能不同；旧 0.79 在 0.3 宿主的对照回归与真实 0.4 输出 A/B 必测。**没有其他主动功能侧变动**；实现中若发现新的必须功能变动，先停下汇报用户，不自行扩围。
6. **回退**：因本方案不改 schema、不改配置 key/默认、不改数据格式、不新增外部功能，回退仍较简单但需诚实说明：0.79 只配 0.3.0-rc.5、0.80 只配 0.4.0-rc.1，回退需**整套降级**（宿主 0.4→0.3.0-rc.5 + 插件 0.80→0.79），数据/配置保持兼容（Runner 产生的 Worker Session 为增量原生会话；实测 0.79/0.3 可忽略且不影响技能/记忆/历史），否则恢复升级前备份。§7 演练。

### 本方案只做 / 不做

| 做（必须） | 不做（v4 撤回/延期） |
|---|---|
| 平台线/engines/依赖/构建/锚点/发布声明升 0.4.0-rc.1 | UI/设计系统/5 视图/页面合并/报告回执/安装范围行/版本显示修复（除平台必须外不动） |
| 3 个旧 subagent Job 换原生 Agent Worker（多轮工具 + 提交工具），保留原 Job/Run/输出/错误/提案/command 契约 | 单行/单配置、46+2 字段精简、默认值、审批/确认/TTL/模型白名单语义、自动维护直写/提案 opt-in、autoArchive 改调度器 |
| Worker 内部只读工具的分页（大文件 0.4 spill 兼容） | 原生 `systemPrompt.context`/review 事实模板/交付语义、WorkerRun 回执/一键撤销、aux 槽位/Plugins 模型配置 |
| 平台 G05/锚点/测试/文档随新平台线更新；TS7.1 构建验证 | 退役 replay、学习图、params、doctor、独立健康/维护/诊断页、空转命令、旧 0.69 迁移器；`skill_manage` 动作增减；extract 单步化 |
| 只读真实模型回归/对照（3 个强制路径） | 自动维护/整理/合并流程重做；quality gate/新默认；headless 自动策略改动；Worker 会话归档/标题策略改动 |

---

## 1. 平台事实（只列决定 v5 的事实）

| 事实 | 证据 | 结论 |
|---|---|---|
| 0.4 删除子代理结构化输出：`SubagentStartRequest.outputSchema`、`SubagentCapabilities.outputSchema`、`SubagentResult.structured` 移除；`structured.ts` 删除；`assertCapabilities` 不再校验 outputSchema；`SubagentResult` 只剩 `{output, diagnostic?, stopReason}`。 | `[P]/subagent/subagent/src/types.ts:150-196,228-245`、`src/index.ts:249,631`；旧 `dsh-v0.3.0-rc.5` 同文件 `:144,191,248`；[REPORT.md](../dsh-0.4.0-compat/REPORT.md)。 | 仅旧 `review.deep`/`merge.author`/`curator.nominate` 的旧执行器直接失效；其余旧实现不走此协议。 |
| 其余 0.79 依赖面在 0.4 仍可用：`ctx.llm.stream/listProviders/listModels`、`tools.register/get/getAll/execute`、`pre/post-execute` 形状、`userQuestions.ask`、`approval.overrideOf`、`systemPrompt.section`、`configForms`/`configEditor`、`skill` provider、`connection.fetch.register`、客户端 slots/primitives/locale、`agent.inject/followup`、`ctx.agents.get` 等。 | 逐项见 [REPORT.md](../dsh-0.4.0-compat/REPORT.md) §3；0.4 豁免装载 0.79 真机探针：host 3180/3181、API、UI、设置、白名单、真实 key curator 路径正常。 | 不需要为这些功能改写或换原生方案；保留 0.79 实现即宏观不变。 |
| 原生多轮 Agent：`ctx.agents.create({agentOptions,setup,meta,signal})` 返回 `{agent,dispose}`；`setup(agentCtx)` 可注册 scoped 工具、调用 `tools.restrict`、注册作用域提示；`agent.followup(UserMessage)` 驱动原生循环；`turn/end{turn,reason}`、`assistant/message` 事件；`dispose()` 取消/等待落定/释放。 | `[P]/core/agent/src/index.ts:79-142,374-392`、`[P]/core/agent-loop/src/index.ts:248-310,360-395`、`[P]/core/session/src/types.ts:290-300,342-350`；平台用例 `[P]/acp/acp/src/session.ts:123-150`、`[P]/experimental/im/src/hosting.ts:94-98`、`experimental/im/src/tools.ts:184-200,268`、`experimental/webhook/src/session.ts:152-185`。 | Worker 用此公开 API；不写自建 Agent loop。 |
| `ctx.agents.create` 的 `meta` 支持 `{cwd,parentSession,origin,delegationDepth,agentPreset}`；`origin` 可 `'subagent'`。`AgentOptions{provider,model,reasoningEffort?,maxTokens?}`（maxTokens 每请求）。`agents.create` 的 `signal` 只取消获取/装配；运行取消靠 `dispose()`。 | `[P]/core/session/src/types.ts:155-170`、`[P]/core/agent/src/index.ts:79-84,74-76`、`[P]/core/agent/src/runtime-types.ts:31-45`。 | Worker 用 `meta:{origin:'subagent', parentSession: parentId, delegationDepth: parentDepth+1, cwd?}` 让既有 `origin==='subagent'`/`isJobChildSession` 判定继续排除它（不误当主会话/不被自动复核）；`childSessionId`=Worker session id；不挂 preset。 |
| 工具作用域：`tools.restrict({allow,deny})` 只作用于调用 scope；own scoped regs 不受限；allow 为空数组使 inherited 为空（合法）；allow 名字必须 inherited 存在；不能含 run_code。Web 顶层禁用 `tool-skill`/`compaction-basic`，preset 才挂；`agents.create` 不自动挂 preset；base 有 agent-loop/tool-skill/compaction 顶层。 | `[P]/core/tools/src/index.ts:255-290,312`；`[P]/bundle/web-app/cordis.patch.yml:651-680`；`[P]/api/session-controller/src/agent.ts:263-275`；`[P]/bundle/base/cordis.patch.yml:355,397,573`。 | Worker 不挂 preset、不用平台 `skill`/PTC；在 agentCtx 注册自有 scoped 工具 + `tools.restrict({allow: []})` 隐藏全部 inherited（Web/base/headless 统一）；读技能用自有只读工具（含分页）；不依赖平台 skill catalog。 |
| base 默认 `spill-policy` `maxInlineTokens: 12500`：超过的大工具结果被替换为预览并提示 read/grep；Web Worker 无顶层 compaction（不挂 preset）。 | `[P]/bundle/base/cordis.patch.yml:453-460`、`[P]/spill/spill-policy/src/index.ts`。 | Worker 自有只读工具对技能正文/support 分页/有界输出（单页远低于 12500），模型可多轮读全；`evolution_job_submit` 错误/摘要也有界；不依赖 read/grep；Worker 上下文靠工具有界输出+沿用旧 Job 的 120s 超时/无固定轮数。 |
| 旧 Job 契约：`JOB_LIMITS{maxSources:4,maxInputBytes:262144,timeoutMs:120000,maxConcurrent:1}`；`JobManager.startJob` 建 run、active-children、超时/取消、`validateJobOutput`、`toProposalDraft`；三个 Job 的 output schema：`REVIEW_OUTPUT{summary,findings[{skillId,severity,message}]}`、`MERGE_OUTPUT{target,content,sources,supportFiles?}`、`CURATOR_OUTPUT{summary,nominations[{skillId,reason,action}]}`。 | `[E]/jobs/specs.ts:8-100`、`jobs/manager.ts:188-307`、`jobs/output.ts`、`jobs/types.ts`、`jobs/active-children.ts`。 | **不改** JobManager/RunStore/输出校验/proposal 草稿/各调用方；只把 `JobSubagentPort.activate(request)` 的实现从平台 `subagents.startActivation` 换成 Worker 执行；`handle.result` 返回与原 output 同形的对象；`childSessionId`/`cancel` 保留。 |
| 旧三个 Job 的调用与结果消费：`rows/review.ts runDeep` 用 `outcome.result.{summary,findings}` 拼文本；`jobs/merge-author-port.ts` 用 `output.content` 等建 proposal（AuxModel 二审在 MergeService 保留）；`rows/curator.ts runNominate` 用 `{summary,nominations}` 拼文本；命令 `/evolution review --deep...`、`/evolution merge pair...`、`/evolution curator nominate...` 与所有错误码（`JOB_UNAVAILABLE`/`JOB_OUTPUT_INVALID`/`NEEDS_LIVE_SESSION` 等）不变。 | `[E]/rows/review.ts:69-90`、`rows/curator.ts:22-45`、`rows/merge.ts:8-34`、`jobs/merge-author-port.ts:66-90`、`jobs/session-job.ts`、`platform/commands.ts`。 | 适配器只需继续返回同形 result；rows/merge/curator 代码不变（仅换 port 构造）；用户可感结果/错误/提案流程不变。 |
| 9 个旧 Job 相关行/服务：`rows/review.ts`、`rows/merge.ts`、`rows/curator.ts` 各 `new JobManager({subagent, ...})`；`subagents` 只在此 adapter 用；`ctx.agents.get` 用于取 live parent。 | 同上 + `[E]/rows/*.ts` import。 | 仅替换这三处 port 工厂 + 删除/停用 `jobs/subagent-jobs.ts`；其它代码零改动。 |

---

## 2. 目标方案：只替换 3 个 Job 的执行端口

### 2.1 范围与文件圈定（最小 diff）

**新增**（约 700–1200 行，视复用旧只读逻辑情况）：
- `worker/runner.ts`：`EvolutionWorkerRunner`——创建 Worker（`ctx.agents.create`+`setup`+`meta`）、注册 scoped 工具、`followup`、监听 `turn/end`/`assistant/message`、超时/取消→`dispose`、收 Outcome、清理；返回 `{outcome, report, sessionId}`。
- `worker/tools.ts`：Worker-only scoped 工具：
  - 只读：`evolution_skill_read`（封装/复用现有 `skill_manage inspect` 只读逻辑：库摘要、单技能正文+support 清单、按文件分页；可复用 `rows/skill-authoring`/`domain/skills` 的 inspect 读模型，不复制规则；页大小按 0.4 spill 12500 留余量；单页结果有界）；`evolution_skill_search`（复用现有 skill-search 查询）；如需可选 `evolution_history` 不引出（这三个 Job 旧输入只给技能名/IDs，不读会话；保持旧行为不新增）。
  - 提交：`evolution_job_submit`（按当前 Worker 的 job kind 使用对应 schema：`REVIEW_OUTPUT`/`MERGE_OUTPUT`/`CURATOR_OUTPUT`；校验同旧 schema；成功记录提交并返回 `{ok:true}`；失败返回 `{ok:false,errors}` 供模型修正重试；不直接写技能/记忆/提案）。
  - **无写工具**：不注册 `skill_manage`/`memory` 写、`merge_propose`、`curator_archive`、bash/fs/web/PTC/ask/subagent；`tools.restrict({allow: []})` 隐藏全部 inherited；Worker 不能改变任何仓库内容，只能读+提交结果。
- `jobs/worker-jobs.ts`：实现现有 `JobSubagentPortLike`（`activate(request) -> handle{childSessionId,result,cancel?}`）：
  1. 保留旧前置检查：`agents.get(request.sessionId)` 必须 live（旧 `JOB_UNAVAILABLE reason:'no-live-session'` 等错误原样）；取父 Agent 当前模型路由（`parent.model.current()` / 会话 `requestHeader().config` 的 provider/model/reasoningEffort/maxTokens，能取到哪些就沿用旧 spawn 的继承语义；可用字段映射 `AgentOptions`；取不到必需 provider/model → 与旧不可用同路径报错，不新增配置）。
  2. 创建 Worker：`meta:{origin:'subagent', parentSession: parent.id, delegationDepth:(parent.session.header.delegationDepth ?? 0)+1, ...(parent.session.header.cwd ? {cwd: parent.session.header.cwd} : {})}`（让既有 `origin==='subagent'`/`isForeground`/`isJobChildSession` 继续把它当子任务，不误触主会话复核/通知；Worker 无父 Agent 依赖可独立运行）；`setup(agentCtx)` 注册本次 Job 的只读工具+提交工具+角色提示；`agentOptions` 继承父 route；不挂 preset、不用 aux 槽位。
  3. 任务 prompt：原 `request.prompt`（旧 `JOB_SPECS[kind].prompt`）+ 旧 `Input JSON`（`canonicalJson(request.input)`，行为同旧 adapter）+ 工具说明：“可多轮调用只读工具查看当前技能/证据；用 `evolution_job_submit` 提交最终结果；工具校验错误可在后续轮修正；最后给简短自然语言总结。” 原 prompt 的“Output must match the schema; runtime will validate”改由工具 schema/校验承担（同一份 schema，字段不增不减）。
  4. `agent.followup(createUserMessage({content:[{type:'text',text:prompt}], source:{kind:'evolution-job', form:'instructions'}}))`（声明 `MessageSourceMap`），监听该 Worker session 的 `turn/end`（或 `signal` abort→`dispose`→outcome cancelled/aborted，同旧 cancellation 语义）；取 turn 内收尾 assistant 文本仅作诊断/日志，**不解析**；`handle.result` = 提交工具记录的合法提交对象；若未提交/提交不合法 → reject（旧 `JOB_OUTPUT_INVALID`/JobManager `#failed` 路径同旧；旧 adapter 的 `subagent returned no structured Job output` 语义由“未提交/非法提交”错误承接，最终 rows 层看到 `JOB_OUTPUT_INVALID` 或 Job 失败，与旧一致）；`JobManager` 仍会执行 `validateJobOutput(spec.name, output, input, spec.outputSchema)`，双保险。
  5. `childSessionId` = Worker session id（Worker 的实际原生 session id；JobManager 的 active-children/run 记录/取消链照旧）；`cancel` = `handle.dispose()`（或 AbortSignal；确保 loop 落定）；`timeoutMs` 沿用旧 JobManager 的 120s 定时器（signal abort → dispose）；`maxConcurrent:1`/active-children/存储/取消/错误码全部沿用。
  6. `outputSchema` 取值：`request.outputSchema` 是旧 `JOB_SPECS` 的 schema；Worker 提交工具用**同一 schema**（由 `request.kind` 选择对应构造；或直接使用传入 schema 生成/校验）。`validateJobOutput`/`toProposalDraft` 等 downstream 不改。
- **修改 3 行**：`rows/review.ts:69`、`rows/merge.ts:20`、`rows/curator.ts:22`：`createPlatformSubagentJobPort(...)` → `createJobWorkerPort({ get, ...})`（或保留工厂名但内部换实现；建议新名清晰）；`jobs/subagent-jobs.ts` 删除（或如其它模块引用则保留导出但转调 Worker？当前仅三处引用，删除）。
- **可能微调**：`jobs/specs.ts` prompt 文本（加提交工具说明；如果 adapter 在 request.prompt 后追加，则 `specs.ts` 不动）；`jobs/output.ts` 的 schema 导出供 Worker 工具使用（若无导出，加导出，不改语义）；`platform/config-schema` 不动。
- **不动**：`jobs/manager.ts`、`active-children.ts`、`session-job.ts`、`merge-author-port.ts`、`types.ts`、`domain/**`、`rows/{memory,skills,skill-authoring,skill-search,skill-health,maintenance,evolution-approval,runtime,row-kit}.ts`、`vault/**`、`change/**`、`shared/**`、`client/**`、`platform/**`（除平台版本/依赖/G05/锚点/测试所需的声明与构建文件）、`all`/`host` 的 patch 行（仍 12/8 行）、`package.json` 的 `dsh.bundle`/`dsh.client`/exports/rows、命令、查询、设置、文案、i18n、迁移器、文档功能页。
- **平台强制声明/构建**（非功能）：`platform-line.json`→0.4.0-rc.1；3 个 `packages/*/package.json` `engines.dsh` 精确 `0.4.0-rc.1`、依赖/发布版本按 0.4.0-rc.1（加 Worker 所需公共包，如 `@deepseek-ai/dsh-llm` 的 `createUserMessage`/type 若采用；能用结构 adapter 则不加新依赖）；`verify-platform-contract.mjs` `PLATFORM_VERSION=0.4.0-rc.1` 与 anchors 用 0.4 树重新验证；`gates.json`/测试版本名/文档/expiry/freeze/发布脚本/CI 的 TS7.1；`npm` 依赖钉新平台线；`platform-line.json` 的 `npmTag` 仍 `next`（0.4.0-rc.1 在 npm next），不改变发布渠道语义。**不升级/不修改产品功能声明（行数/配置/命令/页面/工具 schema 不改）。**

### 2.2 Worker 运行时设计（严格沿用旧 Job 行为，不引入新策略/新功能）

- **Agent loop**：原生 `ctx.agents.create` 创建独立 root Agent；`setup(agentCtx)` 里 `agentCtx.tools.register` 注册自有只读/提交工具（own scoped 工具不受 inherited 限制），`agentCtx.tools.restrict({ allow: [] })` 隐藏全部 inherited（Web/base/headless统一；不依赖平台 `skill`/PTC/preset）；`agentCtx.systemPrompt.section({name:'evolution-job-worker', order:…, text: …})` 注册 Worker 角色说明（只读、用工具核实、提交后收尾、简洁总结；不影响主会话/其他子代理）；`agent.followup` 自然语言任务；模型自由多轮工具调用；工具校验错误回模型自纠；`turn/end` 完成/失败/取消。
- **只读工具（替代旧 child 继承的工具能力）**：
  * `evolution_skill_read`：参数 `{name?, file_path?, offset?, limit?, view?:'inspect'|'review'|'list'}` 或相近简化面；输出复用现有 `skill_manage inspect/list/review` 的只读结果（库摘要、技能正文+support 清单、指定文件分页；support 文件可枚举/分页）；单页/单次结果远低于 base spill 12500；大技能/多 support 可多轮读全；无写、无证据副作用（不改变旧读证据语义；旧 Job 不写所以不需要写证据）。
  * `evolution_skill_search`：复用现有 skill-search；无 cwd 时按旧逻辑输出（旧 Job 模型可能没有 cwd；若旧 search 依赖 cwd，则 Worker 可仅用 skill_read 按名/技能清单；不新增行为）。可选：若旧 `skill_manage` 只读能力有 `list`/`review` 等，直接复用其输出，保证 deep review/curator 可看到与旧相同的库/技能/健康/质量/反馈摘要信息（`skill_manage review` 返回库复核文本；`inspect` 返回正文+support；`list` 返回技能名列表）。**不改变这些读模型输出**。
- **提交工具**：`evolution_job_submit`：参数即旧 output schema（`review.deep`: `{summary,findings:[{skillId,severity:'info'|'warn'|'error',message}]}`；`merge.author`: `{target,content,sources,supportFiles?:[{path,content}]}`；`curator.nominate`: `{summary,nominations:[{skillId,reason,action:'archive'|'merge'|'consolidate'}]}`，与 `[E]/jobs/specs.ts:37-63` 一致）。Worker 工具 schema 内置这些字段/校验；调用成功存储 submission；失败返回可读校验错误（字段/枚举/缺项），模型可修正后重试；最终以最后一次合法提交为准（同旧“最终终稿”）。不写任何内容；提交成功仅意味着 Job 返回结果，之后由旧 JobManager/downstream 决定 proposal/文本。
- **Prompt**：`request.prompt` + Input JSON（旧行为）+ 工具约束；旧 prompt 的 `Output must match the schema; the runtime will validate it. Return …` 由提交工具 schema 承接；**不改任务语义/输出字段/技能范围**（maxSources 4 等仍由 `validateInput` 限制）。旧 prompt 中的“do not request or perform writes / never modify skills directly”继续有效且由工具面物理保证（无写工具）。
- **模型/路由**：旧 `startActivation` spawn child 继承父 Agent 的模型/预设/选项；新 Worker 用父 live Agent 的当前 route（provider/model/reasoningEffort/maxTokens 可用者）填 `agentOptions`；不新增 aux 槽位、不改用户模型配置；若父 route 无法解析，同旧无可用模型路径报 Job 失败（不静默换模型）；Worker 实际 route 写 Job run/诊断（若旧 run 记录无 route 字段则不新增用户可见输出；放日志/诊断即可）。
- **超时/取消/并发**：沿用 `JOB_LIMITS`：`timeoutMs:120_000`（JobManager 定时器 abort signal）、`maxConcurrent:1`、`maxSources:4`、input 字节上限；Worker `signal` abort→`handle.dispose()`→等待 loop 落定；取消/超时后不提交/不落新结果（若已成功提交但 Job 已被 cancel，JobManager 旧逻辑决定结果；本方案不改）；`active-children` 注册 Worker session id，Job 结束注销；Worker `dispose()` 清理 live agent。
- **Worker session/trace**：Worker 是原生 Session（`meta.origin='subagent'` + parentSession + delegationDepth；是否出现在平台 subagent 目录/面板取决于平台是否按 header 还是 subagent registry 列表——见 §4 待实测）；旧 child 是真实 subagent 记录；新 Worker 是普通原生 Session、带子任务 header，原生 session log 保留多轮工具 trace（是否持久化/显示按平台 sessionPersistence/会话列表；旧 Job run 记录 `childSessionId` 仍指向该 session id）。**这是必须向用户汇报的可能可感差异**（§4）。
- **不改变**：自动复核 `reviewMode=aux` 的旧 `ReviewExecutor` 自定义多轮工具循环（它本来就多轮调 memory/skill_manage/skill_search；0.4 相关接口仍在；不改）、`inject` 模式、通知/唤醒/notice、审批、白名单/ALS、记忆注入/系统提示、curator 的确定性/LLM 条件/condense、merge 的 AuxModel 二审、所有命令/设置/页面/查询/HTTP/存储/迁移。

### 2.3 行为保持契约（3 个路径逐项）

| 维度 | 0.79 旧行为 | v5 新实现 | 保持不变？ |
|---|---|---|---|
| 入口/参数 | `/evolution review --deep`（选定 skills ≤4）、`merge pair`（target/sources≤4/mode/instruction）、`curator nominate <skills>` | 同命令/参数/校验/输入上限/错误码 | ✅ 不变 |
| 会话前置 | 三 Job 要求 live session（`agents.get(sessionId)`）；无 → `NEEDS_LIVE_SESSION`/`JOB_UNAVAILABLE` | Worker port 同样先检查 live parent（且用父 route）；无 → 同错误 | ✅ 不变 |
| 模型/读取 | 旧 child 继承父工具/模型，多轮读技能/证据；prompt 禁写 | Worker 同父模型 route；自有只读工具读技能/库/搜索；物理无写工具；多轮原生 loop | ⚠ 实现差异（trace/tool 面），输出目标不变 |
| 结果交付 | 子代理最终结构化 output（`structured` 或 JSON text）→ Job 校验→ rows/merge/curator 消费 | Worker 调用 `evolution_job_submit` 交同 schema 对象 → JobManager 仍 `validateJobOutput` → 同一消费代码 | ✅ 对外同形；内部从终稿改工具提交 |
| 深度复核结果 | `summary`+`findings[]` 由 `rows/review.ts` 拼 `深度复核完成（runId）` 文本 | 同 schema/同拼法/同文本 | ✅ 不变 |
| 合并作者 | `target/content/sources/supportFiles` → `toProposalDraft`/merge proposal → AuxModel 二审 → 待批/批准/undo | 同对象/同下游/同 AuxModel 二审/同提案/批准/undo | ✅ 不变 |
| 整理提名 | `summary`+`nominations[]` → `rows/curator.ts` 拼文本（不写库） | 同对象/同拼法/同文本；不写库 | ✅ 不变 |
| 错误/失败 | Job 超时/取消/stopReason 非完成/无 structured/输出不合 schema → `JOB_*`/`JOB_OUTPUT_INVALID`/失败 run | 同错误路径/同码；Worker 未提交/非法提交/异常/超时→同失败；提交工具校验错误回模型自纠不直接失败 | ✅ 目标不变（细粒度诊断文案可能不同，需以旧错误码为准） |
| `childSessionId`/run/active children | Job run 记录 childSessionId；active-children 排除/取消链 | Worker session id 作为 childSessionId；同 JobManager 注册/注销/取消 | ✅ 记录语义保留；trace 类型差异见 §4 |
| 超时/并发/取消 | 120s、maxConcurrent 1、signal/active children/取消 | 同常量/同 JobManager；Worker abort→dispose；提交后行为同旧 | ✅ 不变 |
| 安全/治理 | 白名单/审批/写门均不作用于旧只读/提交型 Job？旧三 Job 本身不写库；merge proposal 受既有审批/撤销；其他治理不变 | Worker 只读+提交；不写库/不调审批；下游同旧；模型策略/审批/白名单/写门代码完全不动 | ✅ 不变 |
| 追踪/可观测 | 旧子代理 child 在平台 subagent 体系/会话中可能可见；Job run 记录 childSessionId；诊断 `job.*` | Worker 是带 subagent-origin 的原生 Session，不被旧 `isForeground`/active-children 当主会话；可能不出现在平台 subagent 面板（取决于平台）；run/diagnostic 记录同旧 + Worker session id；trace 在 Worker 原生会话 | ⚠ 唯一可能可感差异，见 §4，实测确认并汇报 |

---

## 3. 有意选择（可感功能不变的实现选择）

1. **用原生多轮工具 Worker 执行 3 个强制 Job，而不是把旧结构化终稿协议原样搬成“文本 JSON + 解析”或固定两阶段工作流**：
   - 这是对 0.4 删除结构化输出协议的直接替代，也符合 2026 模型直接多轮调工具更优的方向；模型自行决定读哪些技能/support、读多少、是否重试提交；工具校验错误作为反馈；最终自然语言总结不解析。
   - 用户可感输出/行为与旧一致（同 schema/同提案/同文本/同错误/同治理）；差别仅内部执行体/工具面/trace（§4 汇报）。
   - 备选“文本 JSON 解析”不选：易 fence/格式失败、无多轮自纠、已知在 0.4 上旧实现正因此失效；固定两阶段不选：过时且改变行为；native restricted subagent preset 不选：base/headless preset 不可用、无 per-start 工具收窄、需 live parent；`ctx.jobs` 不选：非持久/需 owner/输出环，JobManager 已有 run 语义，无需换。
2. **Worker 工具全部自有 scoped + `tools.restrict({allow: []})`**：不依赖 Web 顶层 `tool-skill`（已禁用）、不让模型误拿写/命令工具；读技能通过自有只读工具（复用旧 inspect/list/review/search 读结果 + 分页）；既符合旧 prompt 禁止写，也确保 0.4 Web/base/headless 一致可用。
3. **Worker 内部只读分页（大技能/support）**：只为规避 0.4 base spill（>12500 inline 换预览）导致模型读不全、无法保持旧 Job 质量；主 Agent/旧工具/用户行为不变；小技能单页即完整；属内部实现选择，非功能改动。若实测 0.3 旧环境已有同样 spill 行为，则连分页也仅为 Worker 适配，不改变任何既有行为。
4. **Worker 用自己的提交工具收集旧 output，而不解析最终回复**：保留旧 output schema 与 downstream 校验/提案/文本；工具提交是原生工具调用的一部分，模型可以多轮读+提交+改错；不是一次性终稿 JSON。
5. **Worker session 带 `origin:'subagent'`/parentSession/delegationDepth 且 `childSessionId` 复用 run 记录**：尽量沿用旧 `isForeground`/active-children 逻辑，避免新 Worker 被自动复核/主会话通知误当用户会话；不改旧判定代码。
6. **其余旧实现全部保留**（不重写）：旧 `ReviewExecutor`/aux/inject、审批、白名单、merge AuxModel 二审、curator 确定性/LLM、condense、memory 注入、UI、设置、命令行/查询/页面/迁移器。即使它们在 v4 被认为可优化，本批不动；后续若要做，单独立项、单独验收、单独评估“功能不变”边界。

---

## 4. 必须详细汇报的功能侧变动（不得隐瞒）

### 4.1 强制：3 个旧 Job 路径的实现替换（唯一强制功能侧变动）

| # | 旧（0.79） | 新（v5） | 对用户功能的影响判断 | 必须知悉/待实测的差异 |
|---|---|---|---|---|
| F1 | 深度复核（`review.deep`，`/evolution review --deep`）：真实子代理 child 继承父工具/模型，子代理最终结构化输出 findings（0.4 协议已删，旧实现无法运行） | 独立 Worker Agent（subagent-origin header）+ 父模型 route；自有只读工具（技能 inspect/list/review/search，分页）+ `evolution_job_submit(REVIEW_OUTPUT)`；原生多轮 loop；输出同 `summary+findings` → 同 `runDeep` 文本 | **功能/命令/输出/错误保持**：仍只读复核、不改库；仍返回 `深度复核完成（runId）` + findings 行；输入上限/超时/错误码/run 记录不变 | ①执行 trace 可能不在平台 subagent 面板（Worker 原生 session；run.childSessionId 仍记录）；②工具面窄于旧 child（无 bash/fs/web/平台 skill/写；旧 prompt 本禁写）；③模型改为调提交工具，prompt 多工具说明（输出字段不变）；④多轮时延/调用次数/模型表现可能变化；⑤若旧环境靠子代理面板/审计看 deep review 执行细节，此处可见性可能不同（需实测平台是否按 header 列出子代理会话/是否可跳转） |
| F2 | 合并作者（`merge.author`，`merge pair`）：真实子代理 child 继承父工具/模型，最终结构化输出 `{target,content,sources,supportFiles?}` → proposal → AuxModel 二审 → 待批/批准/undo（0.4 协议已删，旧实现无法运行） | 同上 Worker + `evolution_job_submit(MERGE_OUTPUT)`；输出同对象 → 同 `toProposalDraft`/proposal/AuxModel 二审/审批/undo | **功能/命令/提案/二审/审批/撤销保持**；合并稿内容由 Worker 多轮读材料后提交；不直接写库；仍为提案候选；mergeApproval/merge 审批设置不变 | 同上 ①–⑤；另合并作者 prompt/读取材料方式从“子代理继承工具/模型”变“Worker 自有只读+提交工具”，对合并稿质量/工具轮数/时延需真实模型 A/B；无论文/已发布行为变更；旧 AuxModel 二审保留，不删 |
| F3 | 整理提名（`curator.nominate`，`/evolution curator nominate <skills...>`）：真实子代理 child 继承父工具/模型，最终结构化输出 `{summary,nominations}` → 文本（不写库）（0.4 协议已删，旧实现无法运行） | 同上 Worker + `evolution_job_submit(CURATOR_OUTPUT)`；输出同对象 → 同 `runNominate` 文本；不写库 | **功能/命令/输出/错误保持**；仍只提名、不直接改 skill；`curator.llmReview`/CuratorService/condense 等其它 curator 路径未改 | 同上 ①–⑤；无新自动归档/提案；`curator.run` 行为不变 |

**其它功能侧变动：无。** 具体说，以下 v4 曾改动的项目在 v5 **全部不做**（保持 0.79 行为）：自动复核/自动维护的写与通知、reviewMode/Notice/Wake、深度复核之外的 review 触发/交付、审批/确认/TTL/mergeApproval/待批页、模型白名单语义/ALS、自动维护直写/提案、autoApply/autoEditExisting、curator autoArchive/整理 Worker、合并审稿阶段、extract 两步/动作集、skill_manage 动作/读证据、记忆注入、UI/页面/设置/行/配置/命令/退役功能/迁移器/WorkerRun 回执/一键撤销/质量默认/headless 策略/aux 模型槽位——**一概不改**（§5 表）。

### 4.2 非功能但发布相关（必须说明，不算功能改动）

- **安装兼容**：`engines.dsh`/platform line 升 0.4.0-rc.1；0.3.0-rc.5 宿主拒绝安装新版本（与所有平台线升级一致）。`npm latest` 仍 0.3.0-rc.5、0.4.0-rc.1 在 `next` 渠道（发布渠道按项目既有流程；不改变用户可见功能）。
- **构建/声明**：TS7.1、依赖/锚点/G05/冻结台账/发布脚本/docs/expiry 随平台线更新；不改功能/配置/UI/命令 schema。
- **回退**：必须整套降级（宿主 4→0.3.0-rc.5 + 插件 0.80→0.79）；本方案不改 schema/配置/数据格式，因此回退不丢数据（Worker 原生会话为增量，实测旧版可忽略/不影响技能/记忆/历史）；若旧版对 Worker session 有兼容问题，则回退=恢复升级前备份。需真机演练（§7），不隐瞒。
- **平台自身 0.4 行为**（非本插件改动，但用户可能感到）：pi-ai 1.11 模型目录增删/容量调整、compaction 阈值/输出 cap、PTC scoped-repl、新 auto-review 等；本插件按既有接口现读模型目录/不配置 PTC/不使用 auto-review；这些属于平台升级影响，另行在升级说明列出（非本方案功能侧改动）。

### 4.3 待实测后如出现差异必须回填的清单

- 平台是否按 `origin:'subagent'`/`parentSession` 在子代理 UI/会话列表展示 Worker 原生 Session；若旧“子代理面板可见”被用户视为功能，评估能否保留（或明确列为不可避免差异并获用户确认）。
- 三 Job 的真实模型 A/B：旧 0.79/0.3.0-rc.5 vs 新 0.80/0.4.0-rc.1 同模型同输入：deep review findings 文本质量、merge 稿/提案接受、curator 提名文本；差异超阈值则停下汇报，不擅自改产品行为。
- Worker 工具/分页/提交自纠/120s 超时/模型路由继承/Web/base/headless 适配；大技能 spill；不写库；无 inherited 工具。
- 旧 UI/设置/API/命令/白名单/审批/迁移器在 0.4 豁免实测（既有探测）与新包 fresh registry 验收；旧测试全绿。

---

## 5. v4 变更逐项处置（撤回/延期；为什么不必要）

> 用户指出“目前改动的功能太多了……只做必须要做的，有意选择只做可感功能不变”。以下 v4 项**全部不纳入 v5**；原因均为“0.4 未强制、会改宏观用户可感功能/交互/配置/数据语义或引入新风险”，以后若要单独立项评审。

| v4 项 | v4 想改什么 | 为什么不必要/为什么撤回 | v5 处置 |
|---|---|---|---|
| 单运行时行/单 UI 行、删除 `./rows/*`、去掉 12/8 行 | 12/8 行→2/1 行 | 0.4 仍支持多行；行是插件管理/能力开关/配置单元，改行数改变用户可管理的安装/配置粒度 | 撤回；保留 12/8 行/全部 row 导出 |
| 单 `evolution` 配置~20 字段、46+2 字段精简/删除/默认变更 | 设置页瘦身、旧字段退役 | 每个设置都是用户可感控制/默认；很多字段可能被用户/运维使用；0.4 配置接口兼容（旧配置在 0.4 探针生效） | 撤回；保留 7 卡 46+2 字段、行配置、旧 key/默认/文案 |
| aux 槽位 3 行 + Plugins 模型配置 | 用原生 auxiliary-model 选模型 | 0.79 无此配置项；加/移模型选择改变用户配置/行为；三 Job 可继承父模型即可 | 撤回；不新增配置/依赖 `@deepseek-ai/dsh-auxiliary-model`（若 Worker 需类型则按平台公共依赖只作运行时类型，不加配置行/设置项） |
| 原生 `systemPrompt.context` 记忆/review/handoff、事实模板、交付条件、lastDeliveredRunId 等 | 换上下文/交付机制 | 旧 systemPrompt section/inject/notice/wake 在 0.4 仍可用；改变模型可见内容/提醒行为是功能/体验变化 | 撤回；保持旧 memory section、旧 inject/aux/notice/wake 全链 |
| 自动复核/自动维护改维护 Worker、autoApply/autoEditExisting、既有技能改写默认提案、WorkerRun 回执/一键撤销、清理 review executor | 以原生 Worker 重构自动维护 | 旧 aux 已是“多轮工具调用”（自写 loop）；0.4 的 `llm/tools/inject/followup` 仍在；改默认/直写范围/投递/回执均是功能变化；旧既有行为已验证 | 撤回；保留旧 ReviewExecutor/aux/inject/默认写入/通知/无回执；不删 debt/notice/state 机制 |
| 审批/确认统一为通用提问+提案、去 TTL/审批页/mergeApproval、ask 不可用 fail-closed | 简化审批、更严格 | 旧确认/TTL/mergeApproval/审批页/待批语义是用户可感功能；0.4 `userQuestions`/approval 兼容 | 撤回；保留 `evolution-approval`/`skillWriteConfirm`(ask 不可用旧行为)/`approvalConfirm`/mergeApproval/待批页/TTL/旧 confirm 映射 |
| 模型白名单收窄为“仅模型发起/自动触发”、用户命令/人工批准不受限、自动 route 不命中跳过 | 收窄语义/简化 ALS | 旧白名单 gating 行为（aux review/curator/condense/写工具、ALS/route）0.4 可运行，改变可能放宽/收紧用户既有策略 | 撤回；保留旧 `domain/model-whitelist`/ALS/tool-context/gating/配置语义 |
| 合并固定审稿删除、永远提案、去 mergeApproval、去旧 AuxModel 二审 | 合并流程精简/Worker 自纠 | 旧 AuxModel 二审/mergeApproval/提案流程是已发布行为；deep/merge 强制点仅作者执行，不应顺手改下游 | 撤回；保留 AuxModel 二审、mergeApproval、merge 下游/命令/空转命令/doctor 等；只换 merge.author 执行端口 |
| curator 整理 Worker/去 curate 模式/autoArchive 调度器/去 llmReview/去 run 账本/去 nominate JSON | 整理重构 | 旧 curator 确定性/LLM/condense/autoArchive/命令语义是用户功能；强制点只有 nominate 执行 | 撤回；保留 CuratorService/Condense/autoArchive/llmReview/命令/状态/报告；仅 nominate Job 换 Worker |
| `skill_manage` 14→12、删 review/list、extract 单步、动作语义改、主 Agent inspect 分页/写后证据、remove_file/restructure 提案 | 工具面与读证据重构 | 旧动作/读证据/授权/提案/主 Agent 交互是用户功能；无强制（仅 Worker 读取需适配 spill） | 撤回；保留 14 actions/旧 evidence/旧 extract 两步/旧 inspect；只在 Worker 内部只读工具做分页；主 Agent 工具/DTO 不变 |
| UI 原生化/5 视图/报告自由文本+回执+trace 链接/删旧设计系统/安装范围行 | 视觉/信息架构/组件重写 | UI 在 0.4 豁免实测可加载渲染；改页面/信息/安装行是功能/体验变化；旧设计系统与组件仍是既有体验 | 撤回；保留旧 10 页/7 卡/旧样式/tokens/组件/i18n/安装范围行（仅版本号等非功能 bug 不在本批，不顺手改） |
| 退役 replay/学习图/健康/维护/独立诊断/参数/doctor/空转命令/旧 0.69 迁移器 | 产品裁剪 | 都是现有用户可感功能/入口；用户明确不能大范围改功能；0.4 未要求删 | 撤回；全部保留 |
| WorkerRun 回执/一键撤销/自动归档调度/部分提交语义等 | 新信任面 | 建立在自动维护/Worker 重构上；本批三 Job 只读/提交，不写库，无需新回执/撤销；旧 run 记录/undo 保留 | 撤回；不新增回执/撤销 UI/数据；沿用旧 runs/proposals/undo |
| 质量门/默认 autoApply/headless 自动禁用/整套降级/旧审批迁移等 | 新默认/新策略 | 多数因 v4 功能改动才需要；本批不改默认/审批/自动行为 | 撤回；仅保留 3 Job 回归 A/B 与平台/回退必要说明（§4.2/§7） |

**保留的 v4 正确认识（只作为约束/不落地为功能变更）**：平台 0.4 删 subagent structured（强制）；Worker 技术可行性/坑（Web 顶层无 tool-skill/compaction、agents.create 不挂 preset、restrict allow:[]、spill 12500、headless/归档等）用于 v5 Worker 实现与验证；`state.db` 真实路径/读证据/回退整套降级等作为事实记录，不据此改现有功能。

---

## 6. 代码范围与风险

### 6.1 预计改动面（严格可控）

- 新增：`worker/runner.ts`、`worker/tools.ts`（或合并 `jobs/worker-jobs.ts` + `worker/*`），约 700–1,200 行；测试约 300–500 行（Worker port mock + 真机/真实模型脚本）。
- 修改：`rows/review.ts`、`rows/merge.ts`、`rows/curator.ts` 各 1 处 import/port 构造；`jobs/specs.ts` 若需导出 schema 或追加 prompt（不改字段/输入/限制）；`jobs/output.ts` 导出 schema（如未导出）；删除/停用 `jobs/subagent-jobs.ts`；`package.json`/平台线/G05/锚点/测试/文档/脚本随平台线更新。
- **不改**：`rows` 其余、`domain/**`、`vault/**`、`change/**`、`shared/**`、`client/**`（除版本声明? 无）、`platform/**`（除平台线/依赖/G05需要的版本/锚点/测试；功能代码不动）、`all`/`host` patch、config schema、命令、路由、i18n、迁移器、功能文档（除升级/兼容说明）。
- 预估净增 ~800–1,500 行（含测试）；不删旧功能代码；不引入新功能 UI/配置/依赖行；diff 可逐文件审计（防止“顺手改功能”）。

### 6.2 风险与验证重点

| # | 风险 | 应对/验证 |
|---|---|---|
| W1 | 独立 Worker 代替真实 subagent 后，平台 subagent 面板/trace 可见性变化（可能可感） | 实测 0.4 Web/desktop：Worker session（origin=subagent,parentSession）是否出现在子代理目录/父子会话 UI；记录结果并如实汇报；若用户要求必须保留旧面板可见，停下评估替代（不擅自改功能） |
| W2 | Worker 工具面收窄后，三 Job 能否读到旧子代理能读的全部证据（技能正文/support/库复核文本/搜索） | 自有只读工具复用旧 inspect/list/review/search 输出；大文件分页低于 spill；真实大技能/多 support 样本验证；若旧 child 用了其它平台只读工具（文件/命令）且确属必要，停下汇报再评估 |
| W3 | 模型不调用提交工具/提交多次/提交校验失败/超时 120s/取消 | 提交工具 schema 与旧 output 相同；错误回模型可修正；最终以最后合法提交为准；无合法提交→Job 同旧失败/`JOB_OUTPUT_INVALID`；保留旧 120s/取消/并发；真实模型多次运行统计提交率/超时率，低于预期停下汇报，不默认改行为 |
| W4 | 父模型 route/AgentOptions 继承不精确（旧 spawn 继承父选项；新 Worker 用 `model.current`/request header） | 真机对比父/子实际模型；AgentOptions 映射 provider/model/reasoningEffort/maxTokens（可得的）；取不到同旧不可用路径；不引入 aux 配置 |
| W5 | Web/base/headless 无 tool-skill/preset/compaction；`allow:[]` 与自有 scoped 工具；Worker 无自动压缩导致长循环 | 用 `allow:[]` + 全自有工具；Worker 工具输出分页/有界；120s 超时；真机 all/host × web/headless（desktop按环境）；长技能/多轮样本观察上下文；不作为功能变更 |
| W6 | 旧测试/契约/门禁按 0.3.0-rc.5 写死（G05 锚点/版本/平台线/文档/expiry/freeze、TS7.1 构建） | 平台线升级按既定流程：platform-line/engines/deps/G05 `PLATFORM_VERSION` + 锚点用 0.4 树复验/测试/文档/生成物/freeze；不借机改功能断言；全量旧测试/门禁回归 |
| W7 | 旧 0.79 功能在 0.4 的兼容性回归（既有探测覆盖 host/API/UI/设置/白名单/curator；尚未真实跑 auto aux 写、PTC、迁移器、全部 UI 页面） | 0.4 fresh profile 真机全链路回归：12/8 行加载、全部页面/设置/命令/查询、approval/whitelist/auto review aux/inject/deep/merge/curate/迁移器/健康维护等 smoke；真实模型抽测；发现问题只做 0.4 兼容修复并汇报，不扩围 |
| W8 | 大技能在 0.4 spill 下主 Agent `skill_manage inspect` 可能被预览（旧 0.3 是否存在同行为未知） | 先测 0.3/0.4 同大技能 `inspect` 输出差异；Worker 自有分页已解决三 Job；主 Agent 若旧行为受损，作为独立兼容修复列出证据/影响/最小方案再实施（不改动作语义；汇报用户） |
| W9 | 回退失败/旧版不识别 Worker session | 本批不改 schema/配置/数据格式；0.4+0.80 写→整套降级 0.3.0-rc.5+0.79 实测读技能/记忆/历史/再写，Worker 原生会话是否被旧版忽略；不行则回退=恢复备份；发布说明写明 |
| W10 | 模型行为/质量/时延在独立 Worker 与旧子代理间差异；用户可能把质量变化当功能回归 | 真实模型 A/B（旧 0.79 在 0.3.0-rc.5 vs 新在 0.4.0-rc.1，同模型/输入/样本）；比较 deep findings、merge 稿/提案、curator 提名；差异超预期停下汇报；不靠单测替代 |
| W11 | 实施时出现“看似必要”的额外功能改动（如顺手改 UI/配置/审批/自动维护） | 代码范围白名单+diff 审计：只允许 `worker/**`、`jobs/worker-jobs.ts`、3 个 rows 的 port import、`jobs/specs|output` 最小导出、平台线/声明/G05/测试/文档；`git diff --stat` 逐文件复核；任何新功能侧变动停下请示用户 |

### 6.3 验收（最小必要，但真机/真实模型）

1. **平台线/安装**：0.3.0-rc.5 拒绝 0.80 安装（预期）；0.4.0-rc.1 fresh profile 安装 0.80 成功，all 12 行/host 8 行加载，无 `register-failed`/`attach-failed`；原 0.79 功能/页面/设置/查询/命令 smoke 回归（沿用既有探针+补全未跑项）。
2. **强制 3 路径**：真实 0.4 宿主 + 真实模型 + live session：
   - `review --deep --skills ...`：Worker 多轮读（含大技能分页）→ 提交 findings → 与旧同形文本/run 记录/错误码；只读无写；不提交/非法提交→失败同旧；超时/取消/并发/childSessionId 验证。
   - `merge pair`：Worker 读材料→提交 merge output→旧 proposal/AuxModel 二审/审批/拒绝/undo；与旧流程/产物一致；不直接写库。
   - `curator nominate <skills>`：Worker→提交 nominations→同文本；不写库。
   - 真实模型多次（各 ≥3–5 次或按预注册样本 ≥20/类）A/B vs 旧 0.79/0.3 宿主导出：输出质量/合并提案接受/文本；记录轮数/耗时/失败；差异超预期停下汇报。
   - Worker tool 权限：无 bash/fs/web/skill/PTC/ask/run_code；`restrict allow:[]` 在 web/base/headless × all/host 成立；Worker 无写副作用（库 hash/状态前后对比）。
3. **不变性审计**：`git diff` 仅允许文件；UI/配置/命令/设置 schema 无 diff；旧全量测试（637/636+1skip）通过；G01–G08/平台锚点在 0.4 线重跑通过；旧功能 smoke（auto review aux/inject、notice/wake、approval/TTL、mergeApproval、白名单、curator/condense、replay/graph/params/doctor/health/maintenance、迁移器）在 0.4 真机按旧行为通过（如发现 0.4 平台导致的既有功能回归，单列证据/修复方案汇报）。
4. **回退演练**：升级→三路径写 run/proposal/Worker session→整套降级 0.3.0-rc.5+0.79→读技能/记忆/历史/审批/run 正常、可再写；不行则恢复备份并写明。
5. **文档/发布**：升级说明列出平台线变化、唯一功能侧差异（3 路径执行体/trace/工具面，§4）、回退整套降级、已知待实测项；不宣称未验证的“无缝”。

---

## 7. 回退说明（诚实口径）

- 本方案不改 Vault schema（仍 v5）、不改既有配置 key/默认/行、不改命令/API/UI、不删功能；仅新增 Worker 执行产生的原生 Session（带 subagent-origin header）与沿用旧 runs/proposals（旧字段语义不变；Worker childSessionId 仍写 run）。
- 0.79 只配 0.3.0-rc.5；回退需**整套降级**：宿主 DSH 0.4.0-rc.1 → 0.3.0-rc.5 + 插件 0.80 → 0.79（恢复/保留旧 profile 配置）；因 schema/配置不变，预计数据无需迁移；但 Worker 新原生 Session/其子任务 header 在 0.3/0.79 中是否被忽略/可读必须实测（Phase 3 演练）；若旧版对新增会话/数据有兼容问题，发布说明明确“回退请先恢复升级前备份”。不假设 0.4 宿主上直接装 0.79 可用。

---

## 8. 版本记录与评审

- **v5**（2026-12-27）：按用户最新约束重出——宏观功能不变、只做强制项、有意选择仅做可感功能不变的实现替换；v4 全部产品/UI/配置/流程改动撤回/延期（§5）；唯一强制功能侧变动为 3 个 subagent Job → 原生多轮工具 Worker（§2/§4）；无其他功能改动。
- 历史：v1→v2 见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)；v2→v3 用户方向纠正、v3→v4 见 [REVIEW-ROUND-2.md](REVIEW-ROUND-2.md)；v1–v4 原文见 `.v1.md`…`.v4.md`。v5 待独立复核/用户确认；未写实现代码。
