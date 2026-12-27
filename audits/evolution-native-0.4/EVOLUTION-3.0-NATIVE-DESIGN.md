# DSH 0.4 最小必要迁移方案（v6 · 真子代理 + 子作用域提交工具；宏观功能不变）

- 状态：**v6**（2026-12-27）。按用户最新约束重出：**宏观用户可感功能不变；只做 0.4 必须要做的；有意选择只做“实现变化、用户可感功能不变”；非做不可的功能侧变动逐条详细汇报，不得隐瞒。**
- 目标平台：`dsh-v0.4.0-rc.1`（tag `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`，源码 `D:\dsh\_lab\dsh-040-rc1-source`）；本发布 platform line 精确 `0.4.0-rc.1`。
- 现状基线：插件 0.79.0（`@lmzhen/dsh-evolution*`，platform line `0.3.0-rc.5`；仓库 `D:\dsh\dsh-evolution-1.0`）。功能/行为基线 = 0.79.0 的 `docs/features.md`、`docs/tools.md`、`docs/configuration.md`、命令/查询/设置/页面/行/既有测试。
- 历史：v1–v5 原文件 `.v1.md`…`.v5.md`；Round 1/2 评审 `REVIEW-ROUND-1.md`/`REVIEW-ROUND-2.md`；Round 3（评审 v5）`REVIEW-ROUND-3.md`。**v6 只做设计，不含实现代码。**

---

## 0. 结论（直接回答）

1. **0.4 唯一确定、无法避免的接口删除是子代理结构化输出协议**（`SubagentStartRequest.outputSchema`、`SubagentCapabilities.outputSchema`、`SubagentResult.structured` 被删，`structured.ts` 删除）。本插件只有 3 个用户可感功能走该协议：**深度复核 `review.deep`、合并作者 `merge.author`、整理提名 `curator.nominate`**。除此之外，0.73–0.79 的既有用户可感功能在 0.4 上均不被强制改写（其余依赖面仍在；已豁免装载 0.79 的 0.4 真机探针 host/API/UI/设置/白名单/curator 正常；仍需按 §6 做全量旧功能 0.4 兼容前置门）。
2. **v6 只改这 3 个 Job 的“结果交付协议”，保留真实子代理本身**：
   - 仍然用平台 `ctx.subagents.startActivation({provider:'spawn', parent, prompt, signal, delivery:'caller', label:kind, ...})` 起**真实子代理**：子代理目录/descriptor/父子关系/子代理面板/运行徽标/可打开查看/continuable/配额(maxActiveSubagents)/深度/模型/effort/maxTokens/父 preset 组合/persona/system prompt/AGENTS.md/委派段/工具（`skill`/`read`/`fs`/`bash`/web 等）/compaction/读技能 usage+证据 全部照旧继承。
   - **不再传 `outputSchema`**（0.4 会忽略且平台不再做结构化捕获）；改为在子代理创建时只给它注入一个**子作用域提交工具 `evolution_job_submit`**（通过平台 `agent/created` 事件 + `agent.ctx.inject(['tools'], …)` 注册；父/主 Agent/其它子代理看不到；不 `restrict`、不改子代理原有工具/提示/preset）。子代理仍是原生多轮工具调用循环：可自由读、多轮推理；完成时调用 `evolution_job_submit`（参数 schema 即旧 output schema）提交结果；校验错误作为工具结果回给模型，可下一轮修正；成功后用平台 `exec.concludeTurn()` 收尾；最终 assistant 文本是自由摘要，**不解析**。
   - 提交工具内部调用**同一个 `validateJobOutput(kind, args, input, outputSchema)`**（旧 `jobs/output.ts`，含范围/路径/非空/256KiB 等语义），工具通过后把对象交给旧 `JobSubagentPort` 的 `handle.result`；`JobManager` 仍会 `validateJobOutput` 一次（双保险）；下游 `rows/review.ts`、`merge-author-port.ts`、`rows/curator.ts`、提案/AuxModel 二审/审批/undo/文本拼装全部零改动。
   - **v5 的“独立 Worker + 自有只读工具/分页/restrict/伪 subagent-origin”方案撤销**：Round 3 评审证实它确定丢失子代理目录/面板/可打开 trace、丢失父 preset/persona/system prompt/AGENTS.md/compaction/平台工具与读证据/usage、不占子代理配额、提示/证据基线都变；不是“可感功能不变”。v6 用真实子代理 + 子作用域提交工具，把这些全部保留。
3. **唯一有意选择（用户可感功能不变）**：结果从“平台结构化终稿”改为“子作用域工具提交 + 自由文本摘要”；子代理的任务提示增加提交工具说明（merge 作者 prompt 两处 “Do not call a model tool” 相应改为“通过 `evolution_job_submit` 提交”；否则自相矛盾）；工具参数 schema 与旧 output 字段完全相同。**其余零改动**：不改 UI/页面/设置/配置/行/命令/审批/白名单/上下文/自动维护/整理/合并二审/工具动作/读证据/迁移器/退休功能/存储；不新增 Worker 会话/回执/撤销/aux 模型配置/质量默认/自动直写 opt-in；不删任何用户可感功能。v4/v5 的其它“优化”全部撤回/延期（§5）。
4. **必须详细汇报的功能侧变动 = 3 个强制 Job 的交付方式变化 + 由此可能带来的可感差异**（§4）：行为/输出/错误/提案/子代理可见性目标全部保留；但需要如实汇报并实测：
   - 子代理 trace 里由平台结构化结果变为一次 `evolution_job_submit` 工具调用；prompt 增加提交说明（merge 作者 prompt 两处改写）；最终 assistant 文本不再承载结果、不被解析；
   - 模型可能不调用提交工具，或先校验失败再重试：无合法提交/非 completed 时 Job 失败，代码路径与旧“无 structured/非完成”一致（JobManager `JOB_FAILED`）；旧“对象交回后 `validateJobOutput` 失败→`JOB_OUTPUT_INVALID`”路径保留；**只有 turn/end 为 completed 且已有合法提交才成功**；提交成功后其它提交被拒（锁终稿）；
   - 工具校验提前到提交工具内（可自纠），与旧“终稿后一次性校验”相比是交付协议变化；字段/语义/校验器相同；
   - 子代理系统提示由“平台结构化输出说明/schema”改为“普通工具说明+提交工具 schema”；工具列表多一个 `evolution_job_submit`；其余父 preset/persona/上下文/工具/压缩完全不变；
   - 多轮调用/时延/模型输出质量可能变化（A/B 必测，预注册阈值；见 §6）；**没有其它功能侧改动**；若实施中出现新的必须改动，停下汇报用户，不自行扩围。
5. **回退**：不改 Vault schema/配置/数据格式/UI；仅 3 个 Job 的子代理运行记录（旧 runs 字段不变，`childSessionId` 仍是真实子代理 session）与子代理会话照旧格式；回退=整套降级（宿主 0.4→0.3.0-rc.5 + 插件 0.80→0.79），数据/配置兼容，需真机演练；不行则恢复备份（§7）。

---

## 1. 强制接口事实与保留事实

| 事实 | 证据 | 结论 |
|---|---|---|
| 0.4 删除子代理结构化输出：`outputSchema` 从 `SubagentStartRequest`/`SubagentCapabilities` 移除；`SubagentResult.structured` 移除；`structured.ts` 删除；`assertCapabilities` 不再检查；`result` 只剩 `{output:ContentBlock[], diagnostic?, stopReason}`。 | `[P]/subagent/subagent/src/types.ts:150-196,228-245`、`src/index.ts:249,631`；旧 tag `dsh-v0.3.0-rc.5` 同文件 `:144,191,248`；[REPORT.md](../dsh-0.4.0-compat/REPORT.md)。 | 旧 `jobs/subagent-jobs.ts:58-79` 传 `outputSchema` 并读 `structured` 的三个 Job（`review.deep`/`merge.author`/`curator.nominate`）失效，必须换交付协议；其它功能不因该删除失效。 |
| 旧三个 Job 的调用/消费/限制/错误全部在插件内：`JobManager` 建 run、active-children、120s 超时、取消、busy/maxConcurrent=1、`validateJobOutput`、`toProposalDraft`；rows/review、merge-author-port、rows/curator 只消费 result 对象；命令入口/文本/错误码不变。 | `[E]/jobs/specs.ts:8-100`、`jobs/manager.ts:188-319`、`jobs/session-job.ts`、`jobs/merge-author-port.ts:66-90`、`jobs/output.ts`、`rows/review.ts:69-90`、`rows/merge.ts:8-34`、`rows/curator.ts:22-45`。 | 只需替换 `JobSubagentPort` 实现的“激活/结果”部分；JobManager/rows/合并/提案/审批/undo/文本拼装/超时/错误码零改动。 |
| 真实子代理 `startActivation`（spawn）保留父组合与工具：`resolveChildAgentOptions(parent, requested)` 继承 `parent.model.current()` + `parent.options.maxTokens`（+ parent.options 其余字段）；`childSessionMeta` 设 cwd/parentSession/origin=subagent/delegationDepth/agentPreset；`applyChildComposition` 无独立 preset 时 `composeFrom(childCtx, parent.ctx)` 继承父 preset 的工具/persona/提示；`subagent/descriptor`+catalog+ActivationPool(默认 maxActiveSubagents=8) 由 manager 写；`job-child-read-only` 在 `skill_manage`/`memory` 上拦 Job 子代理（其读技能依赖继承的平台 `skill`/fs/read/bash/web）。 | `[P]/subagent/subagent/src/child-agent.ts:67-121,160-191`、`manager.ts:389-470,1062`、`src/index.ts:165-174`；`[E]/rows/skill-authoring.ts:217-219`、`rows/memory.ts:221`、`platform/tool-evidence.ts:135-146,240-248`、`docs/features.md`；Round 3 评审回查。 | **保留真实子代理**才能同时保留：子代理面板/目录/可打开 trace、父 preset/persona/AGENTS.md/委派段/compaction、平台工具与读技能/证据/usage、配额/深度/路由/cwd/策略继承。v5 独立 Worker 这些全部会变；v6 因此撤回 Worker，改为真实子代理+子作用域工具。 |
| `agent/created` 在 Agent 作用域 setup 完成之后、首个模型装配之前触发；平台 fixture 在 `agent/created` 上用 `agent.ctx.inject([...], runtimeCtx => apply(runtimeCtx, …))` 向**该 Agent 的作用域**装配工具；`agent/ctx` 的 scoped 工具注册不影响父/其它 Agent（`tools.register` 只进该 scope；`restrict` own 注册不受限）。 | `[P]/core/agent/src/runtime-types.ts:334`、`core/agent-loop/src/index.ts:360-395`、`tests/scope-lifecycle.spec.ts:349-369`、`subagent/subagent-dsh-sdk/tests/fixtures/loader/scoped-tool-subagent.ts:17-29`、`core/tools/src/index.ts:162-175`。 | 在 `agent/created` 上给**我们的 Job 子代理**注册子作用域 `evolution_job_submit` 工具：父/主 Agent/其它子代理不可见；子代理第一轮就能看到；不改继承工具/提示/preset；无需全局工具污染主模型。需 spike 验证首轮可见（§6 前置门）。 |
| `startActivation` 支持 `agentOptions?: AgentOptions`，由 provider 合并到父 route 上；`AgentOptions` 可扩展（`assertAgentOptions` 只校验 maxTokens），未知字段保留在 `agent.options`；`SubagentActivationSpec` 去掉 label/signal，仍含 parent/prompt/agentOptions 等。 | `[P]/subagent/subagent/src/types.ts:150-196`、`src/child-agent.ts:91-112`、`core/agent-loop/src/index.ts:122-127`、`core/agent/src/runtime-types.ts:226-235`。 | 用 `agentOptions:{evolutionJobToken: uniqueToken}` 作为内部关联标记（TypeScript 合并 `AgentOptions` 接口；运行时只是多一个未知字段），让 `agent/created` 监听器精确识别本次 Job 子代理；不改变模型/请求/持久化/用户配置；不依赖 label/parent 的碰撞匹配。 |
| 工具运行上下文有 `exec.concludeTurn(): void`（原生可调用，plan-mode 等在用）；`ToolDefinition` 支持 `parameters`/`output`/`execute`；`defineTool` 在 `@deepseek-ai/dsh-tools` 公开导出。 | `[P]/core/tools/src/contracts.ts:376`、`pipeline.ts:249`、`plan/plan-mode/src/index.ts:359`、`core/tools/src/schema.ts:559`、`boot/plugin-manager/src/tools.ts:9`。 | 提交成功后调用 `exec.concludeTurn()` 让子代理自然收尾（模型不必继续调工具）；若平台不结束/模型继续，仍以 turn/end completed + 合法提交为准。工具定义用公开工具契约或等价结构；不新增运行时依赖（或仅类型）。 |
| 旧 `merge.author` 的 instruction 文本含两处 “Do not call a model tool”（`domain/merge/authoring.ts:144,170`），与“必须调用提交工具”冲突；`review.deep`/`curator.nominate` prompt 只要求输出 schema、无调用工具禁令。 | `[E]/domain/merge/authoring.ts:134-172`、`jobs/specs.ts:68,81,99`。 | **必须**改 merge authoring prompt 两处：由“不要调用模型工具/直接返回”改为“用 `evolution_job_submit` 提交合并结果；runtime 将其作为 Proposal 暂存”；其余任务只由适配器在 prompt 追加提交工具说明；字段/内容规则不变。这是内部提示词改动，列入允许 diff 与 §4 汇报。 |
| 其余 0.79 依赖面在 0.4 仍在（`llm.stream`/`tools`/`userQuestions`/`approval`/`systemPrompt.section`/`configForms`/`configEditor`/`skill` provider/`connection.fetch`/client slots/primitives/locale/`agent.inject/followup` 等）；0.4 豁免装载 0.79 的 host/API/UI/设置/白名单/curator 探针通过；但**尚未**覆盖旧 auto review aux 写/inject/notice/wake、approval/TTL、mergeApproval、PTC、迁移器、全部页面、健康/维护/回放/图/参数/doctor 的真实全链路。 | [REPORT.md](../dsh-0.4.0-compat/REPORT.md) §3、§5；Round 3 评审；`[E]/platform/review-aux.ts:45-55,115-119`（`llm.stream`/`tools.getAll/execute` 仍在）。 | 这些旧实现**不改**；但必须作为**实施前置兼容门**在 0.4 真机跑通（§6）；若发现 0.4 平台导致的旧功能断裂，单列证据/最小修复/影响汇报，不混入“功能不动”承诺。 |

---

## 2. 方案：真实子代理 + 子作用域提交工具（只换交付协议）

### 2.1 文件与改动范围（最小 diff）

**新增/替换（约 250–450 行 src，另测试 ~200–300 行）**：
- `jobs/subagent-jobs.ts` 重写（保留文件名/工厂名 `createPlatformSubagentJobPort` 以免动 rows import；或新增 `jobs/submit-jobs.ts` 并更新 3 处 import；推荐新名 `createSubmitJobPort` + 新文件 `jobs/submit-jobs.ts`，删除旧文件）。
- `jobs/job-submit.ts`（或合入上文件）：`evolution_job_submit` 工具构造/执行、pending token 注册表、`agent/created` 监听器、提交记录/校验/锁定。
- **修改 3 行**：`rows/review.ts:69`、`rows/merge.ts:20`、`rows/curator.ts:22` port 工厂改为 `createSubmitJobPort((name)=>ctx.get(name), ctx)`（传递 ctx 供 `agent/created` 监听/生命周期；或工厂内部用全局调用上下文）。
- **修改 prompt 两处**：`domain/merge/authoring.ts:144,170` 的 “Do not call a model tool”/“Return…Do not call a model tool” → 改为通过 `evolution_job_submit` 提交（保留 target/sources/content/supportFiles 字段说明与全部规则）；相关测试断言同步。
- **测试更新**：`tests/platform/subagent-jobs.test.ts`、`tests/platform/platform-results.test.ts`、`tests/merge/row.test.ts`、`tests/ops/rows.test.ts`、`tests/_support/platform-fixtures.ts` 等旧 mock `subagents.startActivation` + `structured` 的用例，改为模拟真实 `startActivation`（无 outputSchema）+ `agent/created` 子工具注入/提交/无提交/非法提交/非 completed/取消/输出校验映射；保留旧输入校验/限制/结果格式/错误码断言；新增 `jobs/submit` 单测与 0.4 真机测试脚本。
- **平台线/声明/构建（非功能变化）**：`platform-line.json`→`0.4.0-rc.1`；三包 `engines.dsh` 精确 `0.4.0-rc.1`、按平台线更新发布依赖；`verify-platform-contract.mjs` `PLATFORM_VERSION` + 0.4 树 anchor 复验、`gates.json`/tests 版本名/`docs`/expiry/freeze/CI TS7.1/平台线生成物；`npmTag` 仍 `next`（0.4.0-rc.1 在 npm next，发布渠道不改变功能）。若实现需平台公开类型/`defineTool`，优先 structural 定义避免新增运行时依赖；如必须加 `@deepseek-ai/dsh-tools` 等公共包，列入依赖 diff 并汇报。
- **不改**（逐项审计）：`jobs/manager.ts`、`active-children.ts`、`session-job.ts`、`merge-author-port.ts`、`jobs/output.ts`、`jobs/types.ts`、`jobs/specs.ts`（prompt 由 adapter 追加；不改字段/限制）、`domain/**`（除 authoring prompt 两处）、`rows/{memory,skills,skill-authoring,skill-search,skill-health,maintenance,evolution-approval,runtime,row-kit}.ts`、`platform/**` 功能代码（除平台线/依赖/G05）、`vault/**`、`change/**`、`shared/**`、`client/**`、`all`/`host` patch（仍 12/8 行）、命令/查询/设置/配置 schema/i18n/迁移器/功能文档（只更新“平台 subagent Job”措辞为“Job 子代理+提交工具”的说明行，§4.3）。
- 预估净增 ~300–600 行（含测试/声明文档改动不计）；无新会话类型/无新配置/无新 UI/无数据 schema/无新行。

### 2.2 运行时流程（严格复用旧平台子代理）

```
createSubmitJobPort(get, ownerCtx):
  pending: Map<token, {kind,input,outputSchema,parentId,submission?,submitted?,registered?,error?}>
  ownerCtx.on('agent/created', async ({agent}) => {           // 或 effect 托管 disposer
      token = agent.options?.evolutionJobToken               // 仅我们 Job 子代理有
      if (typeof token !== 'string') return
      p = pending.get(token); if (!p) return
      if (agent.session.header.origin !== 'subagent') { p.error=…; return }
      p.childId = agent.id
      try {
        agent.ctx.inject(['tools'], (scope) => {
           scope.tools.register(defineTool({                // 子作用域注册；父/其它 Agent 不可见
             name: 'evolution_job_submit',
             description: 'Submit the final structured result of this Evolution job. …',
             parameters: p.outputSchema,                     // 与旧 output schema 相同
             output: { schema: …, render: … },               // {ok:true}
             execute: (args, exec) => {
                if (p.submitted) throw new Error('result already submitted')
                validateJobOutput(p.kind, args, p.input, p.outputSchema) // 旧完整校验器（含范围/路径/字节等）
                // 若校验失败抛错→工具错误回模型，可修正重试
                p.submission = args; p.submitted = true
                try { exec.concludeTurn?.() } catch {}
                return { ok: true }
             },
           }))
        })
        p.registered = true
      } catch (e) { p.error = e }
  })
  available(): agents.get + subagents.startActivation 两个函数存在（与旧 adapter 相同）
  async activate(request):
      // 与旧 adapter 相同的 live parent / availability 检查与错误（JOB_UNAVAILABLE reason no-subagent/no-live-session 等）
      token = randomUUID()
      p = {kind:request.kind,input:request.input,outputSchema:request.outputSchema,parentId:request.sessionId}
      pending.set(token,p)
      prompt = request.prompt + '\n\nInput JSON:\n' + canonicalJson(request.input)
             + '\n\nWhen finished, call the evolution_job_submit tool with the final result object. …'
      activation = await subagents.startActivation({
         provider:'spawn', parent,
         prompt:[{type:'text',text:prompt}],
         agentOptions:{ evolutionJobToken: token },      // 仅内部标记；parent route/maxTokens 由平台按旧逻辑继承
         signal: request.signal, delivery:'caller', label: request.kind,
         // 不传 outputSchema（0.4 已删；旧传了被忽略）
      })
      // startActivation 已完成 agent/created 监听（平台在发布前触发/等待），检查 p.registered
      if (p.error || !p.registered) { await activation.dispose?.(); pending.delete(token); throw new EvolutionError('JOB_UNAVAILABLE',{kind:request.kind,reason:'submit-tool-unavailable',...}) }
      const result = (async () => {
          try {
             const raw = await activation.result
             if (raw?.stopReason !== 'completed') throw new Error(`subagent stopped without completing (${String(raw?.stopReason ?? 'missing stopReason')})` + detail) // → JobManager JOB_FAILED（同旧）
             if (!p.submitted || p.submission === undefined) throw new Error('subagent returned no submitted Job result') // → JOB_FAILED（同旧无 structured）
             return p.submission   // JobManager 再 validateJobOutput → 若失败 JOB_OUTPUT_INVALID（同旧对象非法）
          } finally { pending.delete(token) }
      })()
      result.catch(()=>{}) // 防未处理拒绝；JobManager 仍 await 原 promise
      return { childSessionId: activation.childId, result, cancel: () => activation.dispose() } // 同旧 handle 形状
```

- **不改模型/预设/工具**：`startActivation` 只传 `agentOptions:{evolutionJobToken}`（未知字段保留、无模型/请求影响；`resolveChildAgentOptions` 仍继承父 `model.current()`/`maxTokens`/route）；不传 `agentPreset`/`cwd`（旧也不传）；old child 仍是父组合的 spawn 子代理。
- **不改子代理原有工具/提示**：不调用 `tools.restrict`，不替换系统提示/persona/AGENTS.md/委派上下文/compaction；只在子作用域**添加**一个 `evolution_job_submit` 工具（父/其它 Agent 不可见）。旧 child 的 `skill`/fs/read/bash/web 等照旧；`job-child-read-only` 继续拦 `skill_manage`/`memory`；读技能证据/usage 照旧由平台观察。
- **提交语义**：
  * 提交工具参数 = 旧 `request.outputSchema`（review.deep/merge.author/curator.nominate 同字段）；
  * 校验 = `validateJobOutput(kind, args, input, outputSchema)`（旧 `jobs/output.ts` 的完整语义/范围/路径/非空/上限；不能只做 JSON Schema）＋参数 schema；失败作为工具错误回模型（可修正）；
  * **首个完整合法提交被锁定**；后续提交返回工具错误（不覆盖终稿）；`exec.concludeTurn()` 结束本轮，模型给简短自由文本总结；
  * **成功条件**：`activation.result.stopReason === 'completed'` 且存在合法提交；否则 reject→`JobManager` `JOB_FAILED`（与旧 no structured/stopReason 非 completed 一致）；
  * JobManager 仍 `validateJobOutput`/`toProposalDraft`；若对象被 downstream 拒绝→`JOB_OUTPUT_INVALID`（同旧）；rows 文本/合并 proposal/AuxModel 二审/审批/撤销全同旧。
- **取消/超时/并发**：完全沿用旧：JobManager 120s 定时器 abort `controller.signal`；`startActivation(signal)` 取消子代理；`handle.cancel`→`activation.dispose()`；`active-children`/`childSessionId`/busy/maxConcurrent/store/lease 全不变；pending 在 settle/cancel/失败清理；监听器/工具随 ownerCtx/子 scope 释放。
- **无新增路径**：不改自动复核 aux/inject/ReviewExecutor、通知、审批、白名单、merge AuxModel、curator/condense/整理、记忆注入、UI、工具动作、读证据、存储、迁移器；无 Worker 会话/aux 槽位/回执/质量默认/headless 策略。

### 2.3 三个路径的对外契约保持

| 维度 | 0.79 旧 | v6 | 保持 |
|---|---|---|---|
| 入口/输入/限制 | `/evolution review --deep`、`merge pair`、`curator nominate`；skillIds/sources≤4、input 262144B、120s、maxConcurrent1 | 同命令/校验/限制/错误 | ✅ |
| 模型/路由/preset/工具 | spawn 子代理继承父 preset/route/maxTokens/工具/persona/AGENTS.md/委派段/compaction；可多轮用平台工具读技能/文件；`skill_manage`/`memory` 被 job-child-read-only 拦 | **完全同旧**（仍真实 spawn 子代理；只多一个子作用域提交工具） | ✅（新增 1 个提交工具） |
| 输出/下游 | 结构化 output（旧平台捕获）→ Job validate → rows 文本 / merge proposal+AuxModel 二审/审批/undo / curator 文本 | 提交工具同 schema → 同 Job validate → **同一**下游代码 | ✅ 对外同形同流程 |
| 失败语义 | stopReason 非 completed/无 structured→reject→`JOB_FAILED`；对象交回后校验失败→`JOB_OUTPUT_INVALID`；job unavailable/busy/timeout 同旧 | 无提交/非 completed→reject→`JOB_FAILED`；downstream 校验失败→`JOB_OUTPUT_INVALID`；JobManager 超时/取消/busy/错误码同旧；提交工具校验失败回模型自纠（不直接失败） | ✅ 目标一致；模型自纠是交付细节 |
| 子代理可见性/trace | 真实子代理：catalog/descriptor/子代理面板/运行徽标/可打开/continuable；trace 含工具调用；Job run.childSessionId 指向它 | **仍真实子代理**，catalog/面板/打开/配额/深度/父子关系/childSessionId 全同旧；trace 中结果提交表现为 `evolution_job_submit` 工具调用（而非平台结构化输出） | ✅ 可见性保留；trace 细节变化（§4） |
| 读证据/usage/配额 | 继承平台工具读技能/文件，经桥记证据/usage；占 ActivationPool/深度 | 完全同旧（真实子代理、同工具、同平台桥） | ✅ |
| 治理/审批/白名单 | 旧三 Job 本身不写库；merge proposal 下游审批；白名单/审批/写门不动 | 完全同旧；提交工具不写库、不触发审批/白名单；父/主工具面不变 | ✅ |
| UI/配置/数据/行 | 12/8 行、7 卡 46+2 字段、10 页、所有命令/查询/审批/白名单/上下文/自动维护/整理/merge 二审/迁移器 | **全部不动** | ✅ |

---

## 3. 有意选择（可感功能不变）

1. **保留真实子代理，只改结果交付协议（提交工具），而不是独立 Worker/文本 JSON/固定工作流**：
   - 真实子代理是旧行为、子代理面板/trace、父 preset/persona/工具/压缩/配额/证据的载体；Worker 方案确定丢失这些，不是“可感功能不变”。
   - 模型仍走平台原生多轮工具调用；读/推理/工具使用不变；仅最后一步用 `evolution_job_submit` 原生工具调用交结果（工具参数 schema = 旧 output schema）；最终自由文本不解析；符合“2026 直接多轮调工具、不做结构化终稿/固定工作流”的方向。
   - 备选“旧结构化输出原样搬文本 JSON 解析”不选（脆弱/无工具自纠/已知易失败）；“独立 Worker+自有只读工具”不选（丢真实子代理功能）；“固定两阶段”不选（过时且改变行为）。
2. **子作用域提交工具通过 `agent/created` + `agent.ctx.inject(['tools'],…)` 注入；用内部 `agentOptions.evolutionJobToken` 精确关联**：父/主/其它子代理看不到该工具；不改旧子代理工具/提示/preset；不依赖 label/parent 碰撞；工具随子 scope 释放；不新增主模型能力/配置/UI。
3. **提交工具复用旧 `validateJobOutput` 完整校验并允许工具错误自纠；首个合法提交锁终稿；`exec.concludeTurn()` 收尾**：保持旧字段/校验/下游契约，同时利用原生工具多轮自纠；成功只认 turn/end completed + 合法提交，与旧 stopReason 语义一致。
4. **唯一内部 prompt 变更**：merge authoring 两处 “Do not call a model tool” 改为“用 `evolution_job_submit` 提交”；adapter 给三 Job prompt 追加提交工具说明。输出字段/规则/输入不变；不改其它 prompt。
5. **其它一切不动**：v4/v5 的 UI/配置/行/aux/上下文/审批/白名单/自动维护/整理/合并二审/工具动作/读证据/退役/回执等全部不进本批（§5）。

---

## 4. 必须详细汇报的功能侧变动（不得隐瞒）

### 4.1 强制：3 个 Job 的交付协议变化

| # | 旧行为 | v6 | 用户可感影响 | 必须知悉/实测的差异 |
|---|---|---|---|---|
| F1 深度复核 | 真实 spawn 子代理；平台 `outputSchema` 结构化捕获 `{summary,findings[]}`；rows 拼文本；子代理面板可见 | 真实 spawn 子代理不变；不传 outputSchema；子代理多轮读后调 `evolution_job_submit` 提交同 schema；`concludeTurn` 收尾；rows 同文本 | 命令/输入/输出/错误/只读/子代理面板/run 全保留 | trace 显示提交工具调用而非平台结构化结果；prompt 追加提交说明；模型系统提示不再有平台结构化输出 schema 段；未提交/非 completed→`JOB_FAILED`；提交校验可自纠；时延/质量待 A/B |
| F2 合并作者 | 真实 spawn 子代理；平台结构化 `{target,content,sources,supportFiles?}`→proposal+AuxModel 二审/审批/undo | 真实 spawn 子代理不变；merge authoring prompt “Do not call a model tool” 两处改为提交工具；子代理读材料（prompt 已含全文；平台工具仍可用）→提交同 schema→**同一**下游 proposal/AuxModel 二审/审批/undo | 命令/提案/二审/审批/撤销/内容规则保留；仍不直接写库 | 同 F1；另加 prompt 两处必要改写（内部提示词，可能影响模型输出）；提交后由 `concludeTurn` 收尾；A/B 合并稿质量/提案接受率 |
| F3 整理提名 | 真实 spawn 子代理；平台结构化 `{summary,nominations[]}`→rows 拼文本；不写库 | 真实 spawn 子代理不变；提交同 schema；rows 同文本；不写库 | 命令/输出/错误/不写库/子代理面板/run 保留 | 同 F1；无自动归档/新提案/新 curator 行为；A/B 提名文本 |

**除这 3 项交付协议变化外，没有任何主动功能侧改动。** 其它全部保持 0.79 行为（§5）。若用户要求，可把“提交工具”替换为“文本 JSON 终稿解析”但那是另一方案（更脆弱，不推荐）；v6 选择工具提交以保留多轮工具自纠能力。

### 4.2 可能的可感/可诊断差异（必须汇报、实测后回填）

1. **子代理 trace 细节**：旧平台结构化终稿可能在子代理输出里呈现为结构化结果；v6 是 `evolution_job_submit` 工具调用+结果；子代理面板/会话/run.childSessionId/continuable 仍在；用户打开子代理 trace 会看到该工具调用。若平台用户把旧结构化输出展示当作功能，请知悉这是强制交付协议变化的必然结果。
2. **系统提示/工具面**：子代理保留父 preset/persona/AGENTS.md/委派段/全部继承工具/compaction；但平台不再注入结构化输出说明，改为工具 schema+prompt 说明（多一个 `evolution_job_submit` 工具，父/主 Agent 不可见）。模型输出行为/质量/轮数/时延可能变化；需真实 A/B。
3. **失败诊断文案**：无提交/未完成时 adapter error 文案由旧 `subagent returned no structured Job output` 类改为 submit 相关文案；Job 错误码保持 `JOB_FAILED`（无提交/非 completed）与 `JOB_OUTPUT_INVALID`（下游校验失败）；若模型忽略提交工具，失败率可能变化；A/B 必测，若提交率/质量不达预注册阈值，停下汇报，不擅自改产品行为。
4. **提交工具校验时机**：旧是平台结构化捕获/校验后交回；v6 在工具内做完整校验并允许模型修正后再提交；更早反馈、可自纠（正面/细节变化）。
5. **`concludeTurn()` 行为**：提交成功后工具结束本轮（如平台支持）；若 `concludeTurn` 在该子代理场景不结束/不产生 completed，spike 失败；退回“不调用 concludeTurn、模型自行收尾”需实测并汇报，不能用不完整实现伪装。
6. **无其它差异**：不改其它功能/配置/UI/命令/查询/审批/白名单/清理/迁移器；`startActivation` 仍占子代理配额/目录，仍继承 route/cwd/policies/工具/读证据/usage；`job-child-read-only` 仍拦 `skill_manage`/`memory`（旧行为即如此）；`available()`/live-session 条件与错误同旧。
7. **平台 0.4 自身行为**（非本插件改动，但可能影响旧功能）：pi-ai 1.11 模型目录增删/容量、compaction 阈值/输出 cap、PTC scoped-repl、新 auto-review 等；旧功能兼容前置门（§6）验证；如有 0.4 导致的旧功能断裂，单列证据/最小修复/影响汇报。

### 4.3 文档/说明需同步（非功能变化）

- `docs/features.md`、`docs/commands.md`、`docs/errors.md` 等凡写“平台 subagent Job/结构化输出”的说明行，更新为“真实子代理 Job + 子作用域提交工具（`evolution_job_submit`）”；不改变功能/命令/错误码/输入输出字段的文档描述；`docs/tools.md` 注明 `evolution_job_submit` 仅 Job 子代理内部工具、不对主 Agent/用户暴露。
- 升级说明列 §4.1 3 项交付协议变化、§4.2 可能差异、平台线/回退；不宣称“零差异”，只承诺“宏观功能/对外契约保持，执行 trace/提示/提交细节有上述变化”。

---

## 5. v4/v5 改动撤回清单（为什么不必要）

以下全部**不进 v6**；原因均为 0.4 未强制、会改用户可感功能/交互/配置/数据/行为或引入不必要风险。v4 原文 `.v4.md`、v5 `.v5.md` 供查阅。

| v4/v5 项 | 为什么不必要/撤回 | v6 处置 |
|---|---|---|
| 独立 Worker（自有只读工具/分页/restrict/伪 subagent-origin） | Round 3 证实确定丢失子代理目录/面板/打开 trace、父 preset/persona/系统提示/AGENTS.md/compaction/平台工具/读证据/usage、子代理配额/深度；提示/证据基线变 | 撤回；改真实子代理+子作用域提交工具（§2） |
| 单行/单配置、46+2 字段精简/默认变更、行合并（12/8→2/1） | 0.4 不强制；行/设置/默认均为用户可感管理/控制 | 撤回；保留 12/8 行、7 卡 46+2 字段、旧 key/默认/文案 |
| aux 槽位/Plugins 模型配置 | 0.79 无此配置；改变模型选择路径/行为；真实子代理已继承父 route | 撤回；不新增配置/依赖/行 |
| 原生 `systemPrompt.context`/事实模板/交付条件/lastDeliveredRunId | 旧 memory section/inject/notice/wake 在 0.4 仍可用；改变模型可见内容/提醒是功能/体验变化 | 撤回；保持旧上下文/通知/唤醒全链 |
| 自动维护 Worker/autoApply/autoEditExisting/既有技能改写默认提案/WorkerRun 回执/一键撤销/去 ReviewExecutor/debt | 旧 aux 已是多轮工具调用；旧默认/写入范围/投递/审批/无回执均为既有行为 | 撤回；旧 ReviewExecutor/aux/inject/写/通知全部保留 |
| 审批/确认通用提问+提案、去 TTL/审批页/mergeApproval、ask 不可用 fail-closed、模型白名单收窄/去 ALS | 旧确认/TTL/mergeApproval/审批页/白名单/ALS 0.4 可用；改变可能放宽/收紧用户策略 | 撤回；旧审批/确认/白名单/ALS/route 全保留 |
| 合并去 AuxModel 二审/永远提案/去 mergeApproval/去命令 | 旧二审/审批/命令是已发布行为；强制点只是作者执行协议 | 撤回；保留旧 merge 下游/AuxModel/审批/命令；只换 author 结果交付 |
| curator 整理 Worker/去 curate 模式/autoArchive 调度器/去 llmReview/run 账本/去 nominate JSON | 旧 curator 确定性/LLM/condense/autoArchive/命令均用户功能；强制点只有 nominate 输出交付 | 撤回；CuratorService/Condense/autoArchive/llmReview/命令/状态全保留；只换 nominate 提交工具 |
| `skill_manage` 14→12、删 review/list、extract 单步、inspect 分页/写后证据、remove_file/restructure 提案、主 Agent 工具改 | 旧动作/读证据/两步/授权/主 Agent 交互是功能；真实子代理保留旧工具与证据桥，无需新读工具 | 撤回；保留 14 actions/旧 inspect/旧 evidence/extract 两步/旧授权；Worker 读工具不实现 |
| UI 原生化/5 视图/报告自由文本+回执/删设计系统/安装范围行 | 旧 UI 在 0.4 豁免实测可加载渲染；改页面/信息/安装行是功能/体验变化 | 撤回；旧 10 页/7 卡/样式/tokens/组件/i18n/安装范围行保留（不顺手修版本显示 bug） |
| 退役 replay/学习图/健康/维护/诊断/参数/doctor/空转命令/0.69 迁移器；message feedback 信号 | 均为现有用户功能/入口；0.4 未要求删 | 撤回；全部保留 |
| 质量门/默认 autoApply/headless 自动禁用/旧审批迁移/整套回退等 | 多为 v4 功能改动配套；本批不改默认/审批/自动行为 | 撤回；仅保留 3 Job 回归 A/B/平台线/回退必要说明 |
| v4/v5 的“Worker 分页为 Worker-only”“回执/撤销”“策略矩阵/旧审批迁移”等 | 建立在 Worker/功能改动上；真实子代理+提交工具不需要 | 撤回 |

**保留的 v4/v5 正确认识（只作约束，不落地为功能变化）**：0.4 删结构化输出（强制）；真实子代理/提交工具可行性（`agent/created`、`agent.ctx.inject`、`exec.concludeTurn`、`agentOptions` 扩展、`validateJobOutput`、错误码/完成语义）；平台其他旧功能 0.4 全链路待实测；整套降级/备份回退；测试需改绑旧结构；不允许顺手改功能。

---

## 6. 实施前置门、验收与风险

### 6.1 实施前置门（先做，未过不动工）

1. **0.4 旧功能兼容前置门**：用现成 0.79.0（`allow-version` 豁免仅作测量）在 0.4.0-rc.1 fresh/隔离 home 跑旧功能全链路，确认除 3 Job 外全部按 0.79 行为工作：
   - 自动复核 aux 写（含真实模型/白名单/审批/TTL）、inject/notice/wake；审批/确认/待批页/TTL/mergeApproval；白名单/ALS/route；merge 二审/审批/undo；curator 确定性/llmReview/condense/autoArchive/命令；memory 注入/工具；`skill_manage` 全 14 动作/evidence/两步 extract；health/maintenance/replay/graph/params/doctor/diagnostics；10 页/7 卡/设置；PTC 下主 Agent 工具/审批；迁移器/迁移数据；回退 0.3+0.79。发现 0.4 导致的旧功能断裂→单列证据/最小修复/汇报用户，不夹带。
2. **子作用域工具注入 spike**：最小原型验证：`startActivation`（无 outputSchema）+ `agentOptions:{evolutionJobToken}` → `agent/created` 触发时 marker 在 `agent.options` 且在首个模型装配前完成 `agent.ctx.inject(['tools'], scope => scope.tools.register(...))`；子代理首轮工具列表含 `evolution_job_submit`；父/主/其它子代理不可见；提交工具执行能收到 args/exec.concludeTurn；`agent/created` 在 Web/base/headless × all/host 可用。**若不通，停下汇报用户**（可选：真实子代理+最终文本解析 或 用户接受的其它方案；**不静默改 Worker/不静默加全局工具**）。
3. **提交/完成语义 spike**：`exec.concludeTurn()` 后 turn/end.reason=completed；无提交/非 completed/拒绝场景映射由假子代理+真 JobManager 测试；`validateJobOutput` 与 256KiB 限额在工具内可用；取消/超时/并发/active-children 与旧一致；`startActivation` 无 outputSchema 时子代理工具/prompt/preset 继承与旧一致。

### 6.2 验收（真实模型/真机；预注册）

- **平台线/安装**：0.3.0-rc.5 拒绝 0.80；0.4.0-rc.1 fresh registry profile 安装 0.80、all 12 行/host 8 行加载无 register/attach 失败；旧 UI/设置/API/命令/迁移器 smoke 过（前置门 1）。
- **3 路径 A/B（预注册，不事后改口径）**：
  - 语料/基线：每路径固定 **≥20** 个真实任务/输入（深度复核技能集、合并 pair/target/mode、整理提名技能集；至少覆盖多/大 support、大正文、无 support、目标已存在/新建）；同一模型/provider/参数；旧基线=0.79.0 在 **0.3.0-rc.5 宿主**隔离 profile；新=0.80 在 **0.4.0-rc.1 宿主**；同输入、同模型、记录差异。
  - 通过门槛：`evolution_job_submit` 提交率 ≥95%（每路径）；最终 Job 成功率（completed+合法提交）≥95%；无超时新增（120s 超时率不高于旧+2pt）；无输出 schema/字段/范围/限额违规（0）；旧可复现的 findings/提案/提名不缺失；merge：提案生成+AuxModel 二审通过+审批/撤销全链路成功率 ≥95%；双人/单人盲评（若适用）不对旧显著变差（非劣界 -0.25/5 分）；p95 时延 ≤旧×2 或 ≤120s 上限（先测旧值再冻结具体值）；记录失败/重试/轮数/usage。
  - 未过门槛→停下汇报用户，不擅自改提示/默认/流程；可迭代提示/工具说明后重测并记录。
- **功能不变审计**：`git diff` 仅 §2.1 允许文件；UI/配置/命令/设置/行/工具动作/存储/迁移器/其它 rows 零 diff；旧全量测试通过（仅 §2.1 列出的旧 Job 测试按新交付协议重写，保留旧断言/错误码/结果形状；新增提交/注入/失败用例）；G01–G08/平台锚点/平台线/TS7.1 全绿；旧功能 0.4 前置门证据落盘。
- **子代理/trace**：真实子代理在 catalog/面板/运行徽标/可打开/continuable/配额/深度/路由/cwd/policy 与旧一致；`childSessionId` 同旧；trace 可见 `evolution_job_submit` 调用；父/主无该工具；读技能 usage/证据仍计（平台桥观察工具）。
- **回退演练**：升级→三路径运行（含提交/失败/取消）→整套降级 0.3.0-rc.5+0.79→旧版读技能/记忆/历史/审批/run/子代理会话正常、可再写；不行则恢复备份并写明。

### 6.3 风险表

| # | 风险 | 应对/验证 |
|---|---|---|
| S1 | `agent/created` 注入的工具首轮不可见/marker 被剥/工具对父可见/子代理无此工具/平台版本差异 | spike 前置门；fixture 证明 agent/created 在首装配前；marker 走 `agentOptions`（未知字段保留，`assertAgentOptions` 只查 maxTokens）；多形态实测；不通就停/汇报，不改 Worker/全局工具 |
| S2 | 模型不调用提交工具/提交校验反复失败/提交后不结束/`concludeTurn` 不产生 completed | prompt+工具 schema 明确；校验错误可读可自纠；提交率/成功率 A/B 门槛；不达标停下汇报；不默默改行为；保留 120s/取消 |
| S3 | 失败码/阶段映射与旧不一致（无提交/非 completed→JOB_FAILED；合法对象下游拒绝→JOB_OUTPUT_INVALID；setup 失败→JOB_UNAVAILABLE） | 工具内完整 `validateJobOutput`+JobManager 双校验；状态矩阵单测+真机；文案差异列入 §4；不把非法提交当成功（首个完整合法提交锁定；后续拒） |
| S4 | merge authoring prompt “Do not call a model tool” 与提交工具冲突；其它 prompt 是否冲突 | 改两处为 submit；adapter 追加提交说明；三 Job prompt 全文测试；A/B；列入允许 diff/§4 |
| S5 | 子代理系统提示/结构化 schema 段取消、工具多一个导致模型质量/行为/时延变化 | A/B 预注册门槛；真实模型多轮；记录差异；不达标停下汇报；不擅自改 prompt/产品行为 |
| S6 | 读技能/usage/证据/配额/深度/取消台账变化 | 真实子代理+平台继承+桥观察保留；前置门/trace 验收；不实现自有读工具/不 restrict；实测 usage/证据/配额与旧一致 |
| S7 | 旧功能在 0.4 隐性断裂（aux 写/inject/notice/wake/审批/TTL/mergeApproval/PTC/迁移器/全 UI 等） | §6.1 前置门全链路实测；发现断裂单列证据/最小修复/影响汇报；不夹带进本方案；不能证明前不宣称“其它不变” |
| S8 | 旧测试绑 structured/startActivation/outputSchema；改测试掩盖回归 | 保留旧断言/错误码/结果形状；只改 mock 注入方式与新增提交工具场景；列出修改文件；全量测试/门禁；评审 diff |
| S9 | 平台线/G05/锚点/TS7.1/依赖/发布脚本失效 | 按既有平台升级流程：platform-line/engines/deps/G05 版本+0.4 树 anchor 复验/生成物/freeze/CI TS7.1；全量旧测试/门禁 |
| S10 | 回退失败（0.79 只配 0.3.0-rc.5；新子代理/run 数据在 0.3/0.79 的可读性） | 整套降级演练；不改 schema/配置/数据格式；旧 run/子代理同格式；不行则只承诺恢复升级前备份；发布说明写明 |
| S11 | 实施中“顺手”改额外功能/UI/配置/默认 | 允许文件白名单+diff 审计（§2.1/§6.2）；W11 停门：出现新的必须功能变动，停下汇报用户，不自行扩围；不顺手修 0.78 版本显示等无关 bug（除非用户另批） |
| S12 | 大 support/大技能/长 prompt 在 0.4 下子代理读/提交超出上下文/120s；旧 child 也有限制 | 真实子代理保留旧工具/压缩/预算；A/B 包含大 support 样本；超时/失败统计；超 120s 与旧一致则汇报；不新增分页读（真实子代理可用旧平台工具） |
| S13 | 提交工具 schema 由旧 outputSchema 直接作工具 parameters 是否被平台接受（`additionalProperties:false`/嵌套 type 等） | spike 实测 `defineTool`/注册/模型调用/校验；若不兼容，适配工具 parameters 形状但保持字段/语义/校验一致，列入实现细节并汇报；不改变对外输出字段 |

---

## 7. 回退与交付

- **回退 = 整套降级**：0.79 只配 0.3.0-rc.5；回退需宿主 0.4.0-rc.1→0.3.0-rc.5 + 插件 0.80→0.79（配置不变，无需迁移）。本方案不改 schema/配置/数据/UI/其它功能；Job run 字段、子代理/descriptor/catalog/childSessionId 格式同旧；Worker 会话不存在；检查新版本产生的 run/提交 trace 在旧版可读/可忽略，Phase 3 真机演练（升级→三路径运行→整套降级→旧版读史/再写）；不行则“回退=恢复升级前备份”并写入发布说明。
- **交付物**：v6 设计（本文）、Round 3 评审记录 `REVIEW-ROUND-3.md`；实施时按 §2.1 文件白名单、§6 前置门/A-B/审计执行；任何额外功能变化先停下汇报用户。
- **版本记录**：v1→v2 见 Round 1；v2→v3（用户方向）→v4 见 Round 2；v5（最小 Worker）经 Round 3 评审后改为 **v6（真实子代理+子作用域提交工具）**；v1–v5 原文 `.v1.md`…`.v5.md`。
