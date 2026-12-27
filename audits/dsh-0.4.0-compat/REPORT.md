# DSH 0.4.0-rc.1 对外接口变化与本插件兼容性评估

> 状态：分析完成（2026-12-27）。对象：`@lmzhen/dsh-evolution` 0.79.0（platform line `0.3.0-rc.5`）→ DSH **0.4.0-rc.1**。
> 结论：**不能通过“仅修改声明”无缝兼容**。声明升级只够通过安装门；运行期至少有一处已确认的接口移除（子代理结构化输出协议）会让本插件 3 个 Job 功能失效或不可靠，必须改代码。

## 1. “最新版本”口径

| 来源 | 读数（2026-12-27 实测） |
|---|---|
| `npm view @deepseek-ai/dsh dist-tags` | `latest = 0.3.0-rc.5`（本插件 0.79.0 当前目标）；**`next = 0.4.0-rc.1`**；`alpha = 0.4.0-alpha.3` |
| GitHub Releases | 最新为 `dsh-v0.4.0-rc.1`（prerelease），published `2026-12-26T16:14:27Z`，tag commit `a27af8b2726eccfcbdbffc1c79b5100248bb81bc` |
| 下载 | `git clone --depth 1 --branch dsh-v0.4.0-rc.1` 到 `D:\dsh\_lab\dsh-040-rc1-source`；并 fetch `dsh-v0.3.0-rc.5` 做同树 diff。安装态：`D:\dsh\_lab\wl079-accept\dsh040`（`@deepseek-ai/dsh@0.4.0-rc.1`，本地非全局安装） |

因此：
- 若“最新”指 **npm 默认通道 `latest`**：即 `0.3.0-rc.5`，本插件 0.79.0 已在该线，无需兼容改造。
- 若“最新”指 **全量最新已发布版本**（下文口径）：是 `0.4.0-rc.1`，与 0.79.0 的 `0.3.0-rc.5` 之间是 0.4.0 大版本重构；以下结论针对这一口径。

## 2. 变化规模与依据

- `git diff --stat dsh-v0.3.0-rc.5 dsh-v0.4.0-rc.1`：**6825 files changed, +208330 / −130783**；其中非测试 `src/**` 文件 **1539** 个（`tests/` 1581、locale 482、README/md 1276、package.json 477）。
- 0.4.0 升级指南：`docs/upgrade-guide/v0.4.0-alpha.{1,2,3}` 共 28 份（alpha.1 12、alpha.2 15、alpha.3 1；rc.1 无新增指南目录）；另有 GitHub Release Notes（中英）。
- 本文所有结论以 **实际源码/标签 diff** 为准；Release Notes 只作索引。行号中 `rc5:` 指 `dsh-v0.3.0-rc.5`，未标前缀指 `dsh-v0.4.0-rc.1` 工作树。

## 3. 对外接口变动清单

### 3.1 已确认会破坏本插件运行期语义的变化（必须改代码）

| 接口 | rc.5 → 0.4.0-rc.1 实际变化 | 本插件使用点 | 判定 |
|---|---|---|---|
| **子代理结构化输出** | 删除 `packages/subagent/subagent/src/structured.ts`（159 行）；`SubagentStartRequest.outputSchema?: ObjectJsonSchema`（rc5 `types.ts:191`）与 `SubagentCapabilities.outputSchema`（rc5 `types.ts:144`）移除；`SubagentResult.structured?: unknown`（rc5 `types.ts:248`）移除；新 `SubagentStartRequest` 只有 `cwd/agentPreset/label/prompt/parent/signal/agentOptions/maxDepth`（新 `packages/subagent/subagent/src/types.ts:150-196`），`SubagentResult` 只有 `output/diagnostic?/stopReason`（同文件 `:228-245`）。`startActivation()`（`packages/subagent/subagent/src/index.ts:249`）与 `assertCapabilities()`（`:631`）不再检查 `outputSchema`，多余字段被静默忽略。升级指南/Release Notes：“移除子代理结构化输出协议，调用方改为读取最终回复”。 | `packages/evolution/src/jobs/subagent-jobs.ts:58-79`：向 `startActivation` 传 `outputSchema`，读取 `activation.result.structured`，否则把 `output` 文本 `JSON.parse`；`jobs/manager.ts:228/304` 把 `spec.outputSchema` 透传并在返回后 `validateJobOutput`；`jobs/specs.ts:69/82/100` 为 `review.deep`/`merge.author`/`curator.nominate` 定义 `outputSchema`，prompt（`:68`、`:81`、`:99`）要求“Output must match the schema”；`domain/merge/authoring.ts:170-172` 还写“Return the merged result in the merge.author Job output schema”。 | **破坏（P0）**：三个 Job 的 schema 不再下发给子代理、结果不再有 `structured`；`review.deep` 的 prompt 未描述任何字段，模型只可能回散文文本 → `JSON.parse` 失败 → `subagent returned no structured Job output`；`curator.nominate` 同理；`merge.author` 依赖模型恰好输出纯 JSON，不可靠。`JobManager` 三条路径（`/evolution review --deep`、merge 配对作者、`/evolution curator nominate`）均受影响。 |
| 同上：完成判定依据 | 新结果终态 `stopReason` 词表仍为 `completed/aborted/error/max-tokens/refusal`；`output` 定义为最后一条非空 assistant 消息内容（或累计文本流） | `jobs/subagent-jobs.ts:68-80` 已按 `stopReason==='completed'` 判定并读 `output` | 除 `structured` 外兼容；需改为“自由文本/JSON 文本协议 + 解析校验/重试”。 |

### 3.2 大改动但本插件未使用（无需为兼容改代码）

| 接口/机制 | 实际变化 | 插件证据 |
|---|---|---|
| Agent 创建 | `AgentLoop.create()` 移除 → `ctx.agents.create({sessionId,agentOptions,meta})` 返回 `AgentHandle`（`docs/upgrade-guide/v0.4.0-alpha.2/agent-loop-create`）；`AgentFactory.start`；`AgentRegistry.get/list` 仍保留（`packages/core/agent/src/index.ts:544`） | 插件只用 `agents.get(sessionId)`（`platform/confirm.ts:205`、`jobs/subagent-jobs.ts:53`、`platform/tool-events.ts:322`），不调用 `create`/`agentLoop` |
| Agent 导出清理 | `@deepseek-ai/dsh-agent` 移除 `agentCarrier`（alpha.1 guide）；`@deepseek-ai/dsh-subagent` 移除 `parentAgentOptionsForDelegation`（alpha.1 guide），改用 `parent.model.current()`/`resolveChildAgentOptions` | 无这些 import；`parent.model.current()` 仍在（`core/agent/src/model-selection.ts:106`）且插件已按此读取（`platform/review-aux.ts:48`） |
| 请求结束事件 | `agent/request-error` 移除，改 `agent/request-finish`（新 `core/agent/src/runtime-types.ts:459`；旧 rc5 `:390`） | 不监听该事件 |
| Session fork/持久化 | fork 接口重构（不继承崩溃轮次）；`SessionPersistence` 新增 `capabilities`/`reserveDeletion`；`workspace/session-stop` 参数调整 | 不调用 fork / persistence / session-stop |
| Workflow / Ralph | 删除 `workflow-ptc`、`tool-workflow`、`tool-ralph`、`workflow-*`、`ralph-bundle` 等包/行（base/web-app patch 同步删除）；`system-prompt` 移除 `TOOL_WORKFLOW`/`TOOL_RALPH`/`STRUCTURED_OUTPUT` 顺序位（`packages/core/system-prompt/src/index.ts:214-229`） | 不使用 workflow/ralph/structured-output；仅中文文案里出现“workflow”字样 |
| `agent-tool-presentation` | 包删除；自定义预设/插件改为直接声明原生或 PTC 工具注册表 | 无依赖/引用 |
| Forge | `ctx.forge` 拆为 `forge:status/actions/code/review/discussion/viewer` 六个子服务，`ForgeProvider` 成员分组、`findByHead` 改返回失败值 | 不使用 Forge |
| Cordis 关联服务键 | `.`→`:`（`remote:settings`、`connection:authentication`、`uiSession:sessionStatus`）；运行时仍兼容旧 `.` | 插件 `inject`/`ctx.get` 全部是单词键（`slots/locale/configForms/layout/sessions/workspaces/uiWorkspace/tools/agents/subagents/llm/systemPrompt/userQuestions/approval/commands/skills/workingDirectory/configEditor/profileContext`），无点号关联键 |
| Cordis 事件选项 | `ctx.on/once` 第三参只接受 `EventOptions`；布尔值不再当 `prepend`（alpha.1 guide） | 唯一三参调用 `platform/model-policy.ts:61` 已是 `{ prepend: true }`；其余 `ctx.on` 均两参（`platform/tool-events.ts:376`、`platform/review-inbox.ts:37`） |
| PTC 运行时 | `ptc-runtime-node` 仅 `scoped-repl`，移除 `executionMode/scriptPersistence/replScoped` 与 `./configuration`；`CuaAccess.ptcConfiguration()` 仅 `{persistent}`；`tools:sdk` 提示词结构改按工具分节；`run_code` 提权沿用 | 插件不配置 PTC runtime、不读 `/configuration`、不读 `CuaAccess`；PTC 事件载荷（`tool/ptc-dispatch-start`/`tool/ptc-dispatch`）逐字段未变（新 `core/tool-registry-ptc/src/types.ts:14-42` 对 rc5 同文件一致），`tool-events.ts` 正常消费 |
| `MessageSourceMap` 合并目标 | `declare module '@deepseek-ai/dsh-llm'` → `@deepseek-ai/dsh-llm/types`；仅类型检查，运行时导出/内容不变（alpha.3 guide） | 插件没有 `declare module '@deepseek-ai/dsh-llm'` 或 `@deepseek-ai/dsh-llm/types`；消息 source 为结构值，不依赖合并类型 |
| 辅助模型 / 自动审查 | 新 `packages/llm/auxiliary-model`（`ctx.auxiliaryModel`、`auxiliary-model`/4 个 slot 行，base 默认挂载）、新 `packages/experimental/auto-review`（Auto 权限预设的逐工具授权；未在 base/web-app 默认挂载）；`ModelCatalog` 增 `auxiliarySlots/auxiliaryAutomatic` | 插件自有 review/curator 不读 `ctx.auxiliaryModel`，显式传 `provider/model` 调 `ctx.llm.stream`；`agent.model.current()`/`modelSelection.lastUsed` 仍保留（`core/agent/src/model-selection.ts:73/106`）；不冲突 |
| 模型目录（pi-ai 1.11） | 内置目录删除 57 个聊天模型、调整 30 个容量/档位；默认模型行为调整 | 运行时从 `ctx.llm.listProviders/listModels` 现读，不硬编码模型 id；白名单保存的已下架模型仍显示（插件合并 saved+draft+catalog） |
| 上下文压缩 | 压力阈值改为不扣输出上限，默认 `0.9/32768`；摘要上限跟随 `headroomTokens` | 插件不读压缩配置；只消费 `session/event` 已发生事件 |
| 工作区多目录 / v3 | `Workspace.path`/`status()` 移除，改 `defaultEnvironmentId` + `environments`；`workspace/follow`/`WorkspaceView`/`IWorkspaces`/`WorkspaceFollowSink` 增环境字段与方法；`UiWorkspace.renameWorkspace` 移除，改 `editProject`；`startSession` 签名不变 | 插件只用 `ctx.get('workspaces').list.getSnapshot()` 的 `{phase,items}`（`client/platform/chat.ts:15-22`）与 `ctx.get('uiWorkspace').startSession(undefined,{prompt,whenDraftExists})`（`:27-39`）；新 `WorkspaceSnapshot` 仍含 `phase/items`（`api/workspace-controller/src/client/model.ts:40-49`），`UiWorkspace.startSession(workspaceId?, options?)` 仍在（`client/ui-workspace/src/client/navigation.ts:98`） |
| Forge 之外客户端壳重构 | `client/modules` 拆 `boot-graph.ts`/`protocol.ts`、新增 module graph 排序与 `external` 排序字段；`dsh.client.inject` 仍是包名数组，`__ModuleLoader__.load({id,factory})` 注册格式不变（`client/modules/src/client/manifest.ts:62`、`system.ts:209-211`） | 插件 `package.json` 的 `dsh.client.platform/inject` 六个包在新树均存在；`lib/client.js` 头部仍是 `window.__ModuleLoader__.load({id,factory})`；0.4 真机 UI 实测正常加载（见 §5） |

### 3.3 逐项核对为“契约保持”的接口（插件实际依赖）

以下均对比 rc.5 与 0.4.0-rc.1 源码/声明，并在可行处用 0.4 真机验证：

| 契约 | 0.4.0-rc.1 证据 | 插件使用点 |
|---|---|---|
| `ctx.tools.register/get/getAll/execute`、`ToolDefinition{name,description,parameters,output.schema,execute}`、`PreToolDecision{kind:'allow'\|'deny'\|'cancel',reason?,info?}`、`ToolErrorInfo{name,code,reason?}`、`ToolBatchInput{calls,signal,agent?}` | `core/tools/src/index.ts:162/370/384/553`；`contracts.ts:57/386/491`；`registry.ts:52`（`ToolBatchInput` 未改） | `platform/review-aux.ts:55/115`（getAll/execute）、`platform/tool-events.ts:328`（get）、`rows/memory.ts:284-286`/`skill-authoring.ts:309-311`/`skill-search.ts`（register）、`platform/model-policy.ts:61`（pre-execute） |
| `tools/pre-execute` 事件签名 `(exec, next)` 与 `exec.name/arguments/agent?.session` | `core/tools/src/events.ts:18`；`ToolExecutionInput` 的 `name/arguments/agent` 保持（`contracts.ts:252-286`）；变动仅为 `token` 注释/沙箱提权语义 | `platform/model-policy.ts:38-58`；0.4 宿主启动时 `attachModelPolicyGate` 成功（未抛 attach-failed） |
| `ctx.agents.get(id)`、`agent.session/.id/.inject/.followup/.model.current()`、`agent.session.header.origin` | `core/agent/src/index.ts:544`；`core/agent-loop/src/agent.ts:177/185`；`runtime-types.ts`；`Session.header/id` 与 rc5 同（`core/session/src/session.ts:41/47`） | `rows/review.ts:119-120`（inject）、`domain/review/aux-delivery.ts:88`（followup）、`platform/review-aux.ts:48`（model.current）、`rows/memory.ts:165/223` 等 |
| `session/event` 监听 `(session,event)`；`assistant/message` 的 `message.source{kind:'model',provider,model}`；`tool/call`、`tool/result{message,error,meta}`、`tool/ptc-dispatch*`、`turn/start|end`、`user/message` 载荷 | `core/session/src/index.ts:75`；`types.ts:242/299/311/342/362/376`；PTC `types.ts:11-42` | `platform/tool-events.ts:180-345`、`domain/review/turn-pipeline.ts:140-162` |
| `agent/inbox/claimed|discarded` 载荷 `{agent,message,turn?}` | `core/agent/src/runtime-types.ts:394/402`；`agent-loop/src/inbox.ts:205/311` | `platform/review-inbox.ts:37-47` |
| `sessionProjections.getProjections(session,['modelSelection']).values.modelSelection.lastUsed`；`session.requestHeader().config{provider,model}` | `session/session-projection/src/index.ts:540`；`core/session/src/session.ts:189`；`EpochHeader.config: LlmCallConfig{provider,model,...}`（`core/session/src/types.ts:242-246`、`llm/llm/src/call-config.ts:30-33`） | `domain/review/tool-context.ts:17-18/24-27`（model-scale 白名单写门取证） |
| `ctx.llm.stream({provider,model,system,messages,tools,signal})`、`listProviders()/listModels(provider)`、chunk 类型、`finish.reason.kind` | `llm/llm/src/index.ts:473/708/1184`；`types.ts:505-525/581-623`；新增仅 `traceId`、`max-tokens.maxTokens`、`output-cap` | `platform/llm-stream.ts`、`platform/review-aux.ts:54-99`、`platform/curator-model.ts`、`rows/review.ts:35-52`（catalog） |
| `ctx.commands.register(CommandDefinition)`（含 `name/description/input{hint}/handler(invocation)` 返回 disposer）；`CommandInvocation{agent,rawInput,signal}` | `interaction/commands/src/index.ts:41-78/285`（与 rc5 同） | `platform/commands.ts:551-570` |
| `ctx.systemPrompt.section(PromptSection{name,order,text,interpolate?,...})` | `core/system-prompt/src/index.ts:66/581`（`PromptSection` 与 rc5 同；新增的 volatile 仅配置字段） | `rows/memory.ts:253-263`、`rows/maintenance.ts:38-44` |
| `ctx.userQuestions.ask({questions,agent,signal,timeoutMs})`、错误码 `ASK_TIMED_OUT` 等；`ctx.approval.overrideOf(session)`/`config.policy` | `interaction/user-questions/src/index.ts:365`；`interaction/user-approval/src/index.ts:272/280`；新增 `agent/paused/resumed` 仅可观测事件 | `platform/confirm.ts:203-288`、`rows/memory.ts:172-176`、`rows/skill-authoring.ts:149-153` |
| `ctx.skills.registerProvider(create)` 与 `SkillProvider` 结构；新增 `hostIsOnlyMachine` 可选字段 | `skill/skill/src/index.ts:278-290/418`；仅 lookup options 追加可选字段 | `platform/skill-provider.ts`、`rows/skills.ts:20-49` |
| `ctx.workingDirectory.ensure(agent,signal)` | `session/working-directory/src/index.ts:204`（与 rc5 `:187` 同签名） | `rows/skill-search.ts:47/83-86` |
| `ctx.connection.fetch.register({path,methods,requestBody,fetch})` | `client/connection/src/rpc-host.ts` 仅改 `connection.authentication` 内部键；`fetch` 注册未变 | `platform/routes.ts:579-595`；0.4 真机 `/api/evolution/v1/query|command` 200 |
| `configEditor.entries()`（`entry.options.id/config`）、`profileContext.home`、`configForms.get(id).getSnapshot()/subscribe()/mutate(ops, expectedRevision)` | `boot/config-editor/src/index.ts:67`、`boot/app-boot/src/profile-context.ts:25`、`client/ui-settings/src/client/config-form.ts`（仅注释/注入键改名，API 未变） | `rows/row-kit.ts:109-146`、`platform/home-paths.ts`、`client/platform/config-forms.ts`；0.4 真机 `review.view` 读回白名单 `on` 配置并驱动 `curator.run` |
| 客户端 seat：`slots`（`sidebar.panellist`/`main`/`settings.section`/`settings.section.icon`/`plugins.detail.section`）、`locale.register(ns,dicts)/getLocale()/subscribe()`、`layout.selectPanel(id)`、`sessions.list.getSnapshot().byId[].retainedBy.mainView`（由 `ui-session` 合并声明）、`workspaces.list.getSnapshot()`、`uiWorkspace.startSession` | `client/ui-sidebar/src/client/contract/slots.ts:53`、`client/ui-layout/src/client/index.ts:72`、`client/ui-layout/src/client/service.ts:31`、`client/ui-settings/src/client/contract/slots.ts:21`、`client/ui-plugin-manager/src/client/slot-contract.ts:365`、`client/locale/src/client/index.ts:403`、`api/session-controller/src/client/sessions/service.ts:67`、`client/ui-workspace/src/client/navigation.ts:98`、`ui-session/src/client/index.ts:173` | `client/index.ts:74-90`、`client/platform/{seats,layout,chat,config-forms}.ts` |
| 静态客户端导入 `@deepseek-ai/dsh-client-ui-primitives/client`（`MarkdownText`/`MarkdownLabels`） | `client/ui-primitives/src/client/index.ts:133-134`（新增其他导出，这两个仍在） | `client/ui/markdown/MarkdownDocument.tsx:2`、`reading.ts:8` |
| `@deepseek-ai/dsh-atomic-write`（`withFileLock`、`writeFileAtomic`）；`@deepseek-ai/schemastery` 默认导出 | `util/atomic-write/src/index.ts:75/252`；`vendor/schemastery` 与 rc5 相比仅 package.json 版本 | `platform/node-io.ts:5/80`、`platform/config-schema.ts:19` |
| `dsh.bundle.patch`、profile patch `insert/disabled:!!js`、`dsh.client.platform/inject`、`__ModuleLoader__.load({id,factory})` | `boot/app-boot/src/profile.ts:41-56`、`client/modules/src/protocol.ts:198-218`、`manifest.ts:62` | 插件 `package.json`、`cordis.patch.yml`、`build-client.mjs`；0.4 真机加载成功 |
| 节点引擎 | `npm view @deepseek-ai/dsh@0.4.0-rc.1 engines` = `^24.22.3 || >=26.13.1`（与 rc5 相同） | `engines.node` 无需改 |

### 3.4 “只改声明”需要动到的声明/契约面（仅列清单，未实施）

即便忽略 §3.1 的代码破坏，把 0.4.0-rc.1 当新平台线至少需要：

1. `platform-line.json`：`version`/`floor`/`cohort` → `0.4.0-rc.1`、`previousAnchor` → `0.3.0-rc.5`；`npmTag` 仍为 `next`（npm `latest` 仍是 rc.5）；`contract` 仍 1。
2. 三份 `packages/{evolution,evolution-all,evolution-host}/package.json`：`engines.dsh` → `0.4.0-rc.1`；`@deepseek-ai/dsh-*` 依赖源里保持 `workspace:^`（发布时由 `prepare-release` 按新平台版本钉死；当前发布包 0.79.0 已钉成 `0.3.0-rc.5`）。`@deepseek-ai/dsh-error` 在源码中无 import（可顺手删除）；`@deepseek-ai/schemastery` 范围 `^3.20.1` 覆盖新平台 `~3.21.0`，但发布时应按新 overlay 的 vendored 版本重新生成。
3. 契约门/测试锚点：`packages/scripts/verify-platform-contract.mjs:53` 硬编码 `PLATFORM_VERSION = '0.3.0-rc.5'`（`ANCHORS` 的版本检查、依赖 spec 校验、G05 说明都依赖它）；`gates.json:75-76` 描述；`tests/_support/platform-contract.ts:76`、`tests/contracts/platform-source-contract.test.ts:9` 的 0.3.0-rc.5 命名/错误文案。`ANCHORS` 的源码标记在 0.4 树逐项仍在（`parseDshClient`/`exactPackageSpecifier`/`__ModuleLoader__`/`allow?: string[]`/`allowed.has(name)`/`timeoutMs: number`/`dsh?.bundle`/`registerProvider(` 等），但需用 `--platform <0.4树>/packages` 实跑重证，而不是只改版本号。
4. 构建/工具链：0.4 默认 TypeScript 编译器调到 7.1（Release Notes）；本插件 `devDependencies.typescript: ^6.0.3`、`tsconfig` 与 `verify-budget --typescript` 的路径/行为需在新 overlay 重跑验证；CI `release.yml` 的 TS 路径取 upstream 的 typescript，会随新平台切换。
5. 文档/版本/冻结台账：`docs/*` 中 rc.5→rc.4 版本线和 `audits`、`release.yml` 声明等。**注意**：这些是“声明/元数据”，但都只是安装准入，不能弥补 §3.1 的运行期协议缺失。

## 4. 为什么“只改声明”不行（核心论证）

1. **平台删的是运行期协议，不是类型名**：`structured.ts`、`SubagentResult.structured`、`outputSchema` 全部从新平台代码中消失；`startActivation` 不再校验或传递 schema，子代理也不再走结构化捕获/校验。声明升到 `0.4.0-rc.1` 只让安装器放行，**不会让平台重新支持 `outputSchema`**。
2. **插件代码把该协议当硬依赖**：`jobs/subagent-jobs.ts` 的 `activate()` 既传 `outputSchema` 又只认 `result.structured` 或纯 JSON 文本；`jobs/manager.ts` 再用 `outputSchema` 校验。平台侧静默忽略 `outputSchema` 后，正常模型回复是自然语言（`review.deep` 的 prompt 甚至没写输出字段），`JSON.parse` 失败即抛错；若偶尔成功也是碰巧，不能称兼容。
3. **其它“大改”恰好都在插件未用面上**：Agent 创建/清理导出、Cordis 事件选项（插件已用对象写法）、关联服务键、workspace v3、PTC scoped-repl、Forge、workflow/Ralph、`agent-tool-presentation`、`MessageSourceMap` 类型合并位置等均不构成代码阻塞；这也是为什么“真机加载 + 所有查询 API + 设置页白名单 + 真实 LLM 直连”能在 0.4 上跑通，但**不能据此说“无缝兼容”**——Job 路径仍坏。
4. **TS 类型不会替你发现**：插件对平台几乎全是 `structural` 手写接口（`platform/*Like`、`rows/row-kit.ts`），除 `dsh-atomic-write`、`schemastery`、`ui-primitives` 类型外不 import 平台声明。即使 `tsc` 全绿，`outputSchema` 已经被 `SubagentActivationSpec` 拒绝的事实只在运行期/平台源码里体现；所以“声明改了、编译过了”不构成兼容证明。

## 5. 实测证据（0.4.0-rc.1 安装态 + 0.79.0 未改代码）

环境：Windows；Node `v26.15.1`；DSH 0.4.0-rc.1 本地安装（666 packages）；全新 `DSH_HOME=D:\dsh\_lab\rc5-audit\home-040-all`；真实 DeepSeek key 仅以环境变量注入，不落盘。

1. **声明不匹配被拒（预期）**：
   `node .../dsh040/.../bin.js plugin --profile web add @lmzhen/dsh-evolution-all@0.79.0 --save-exact` → exit 1：
   `installation rejected: Plugin @lmzhen/dsh-evolution-all@0.79.0 is incompatible with dsh 0.4.0-rc.1: requirements {"engines.dsh":"0.3.0-rc.5"}`；日志 `_lab/wl079-accept/040-install-079.log`。
2. **显式豁免后安装/启动**：`allow-version @lmzhen/dsh-evolution-all@0.79.0 --dsh-version 0.4.0-rc.1 --accept-risk` 与 `@lmzhen/dsh-evolution@0.79.0` 同；`plugin add` exit 0；profile 安装 runtime/all 0.79.0。宿主 `--profile web --port 3180` 启动（token 页正常）。
3. **后端查询 API**（带登录 cookie）：`review.view` 200 → `view.enabled:true, mode:"aux", whitelist:{state:"off",count:0,modeOn:false,readError:false,catalog:[deepseek-official/deepseek-flash, deepseek-official/deepseek-v4-pro]}`；`curator.view`、`diagnostics.view`、`overview`、`params.view`、`doctor.view` 均 200；`diagnostics.view` 列出 12 行及 `evolutionReview/evolutionCurator/evolutionMerge/...=available`，无 `register-failed`/`attach-failed`。
4. **客户端真机**（headless Chrome 1440×1100，0.4 宿主 3180）：页面加载无 console error/异常；侧栏 `能力进化` → 工作台页面正常；设置（Ctrl+Alt+,）→ 能力进化 → 会话回顾展开，`.evo-wl-section` 存在；打开选择模型列出 `deepseek-official/deepseek-flash`、`deepseek-official/deepseek-v4-pro`（截图 `_lab/wl079-accept/wl40-settings.png`、`wl40-panel.png`）。
5. **配置生效/真实 LLM 通路**：把 `review.modelWhitelistMode:true`、名单 `[deepseek-official/deepseek-v4-pro]` 与 `curator.llmReview:true` 写入 0.4 profile patch，重启宿主 3181；`POST /api/evolution/v1/command {"op":"curator.run","params":{"ignoreGates":true}}` → 200、`llm:{enabled:true,status:"ran"}`、message 完成（该 fresh home 无技能，**未验证有候选时的真实模型调用内容**）。
6. **未验证**：0.4 上未跑 `review.deep`/`merge.author`/`curator.nominate` 三个 Job 的端到端（静态证据已确定其结构化输出失效）；未跑全量测试/G01–G08（本插件仍按 rc.5 声明，门禁会按 rc.5 校验）；未验证 PTC 真机复核、写门真实工具调用、390/暗色、桌面端；未把 0.79.0 声明改到 0.4 后重编译（TS 7.1）。

## 6. 若要做 0.4 兼容，最小必要改动（供下一批立项）

1. **改 Job 子代理协议（必须）**：删除对 `outputSchema`/`structured` 的运行期依赖；三个 Job 的 prompt 显式下发字段/纯 JSON 要求；`subagent-jobs.ts` 从 `result.output` 提取文本并做稳健解析（去代码围栏/首尾说明/校验/必要时重试或报明确错误）；`jobs/manager.ts` 的 `validateJobOutput` 保留在插件侧；更新 `tests/platform/subagent-jobs.test.ts`、`platform-results.test.ts`、`merge/**`、`ops/rows.test.ts` 等对 `outputSchema`/`structured` 的 fixture/期望。没有平台替代协议，这是纯插件侧代码改动。
2. **声明/平台线迁移**：§3.4 的 `platform-line.json`、三份 manifest `engines.dsh`、`verify-platform-contract`/测试锚点/G05 说明随平台线同步；用 0.4 精确 tag 源码重跑 `--platform` 锚点与 G01–G08；升 `prepare-release`/`freeze`/文档/版本；不要复用 rc.5 的冻结锚点。
3. **回归重点**：`review.deep`/`merge.author`/`curator.nominate` 三个 Job 真机（真实模型）；PTC 模式复核/工具事件（`tool/ptc-dispatch*`、`run_code` scoped-repl）；`tools/pre-execute` 写门真实拦截；设置页白名单（configForms/volatile）；`review.view`/`curator.view` 白名单与降级字段；`workspace`/`uiWorkspace` 客户端路径。
4. 是否同时接入平台新 `auxiliary-model`/`experimental/auto-review` 是产品决策，不是本插件兼容 0.4 的必要条件；现有 `review`/`curator` 直连 `llm.stream` 在 0.4 仍可用。

## 7. 附带发现（与 0.4 兼容问题无关，但存在于 0.79.0）

- 0.79.0 的客户端安装范围文案仍显示 **0.78.0**：`packages/evolution/src/client/workbench/settings/install-scope.ts:1` `FAMILY_VERSION = '0.78.0'`；`tests/client/contract.test.ts:16` 也断言 `'0.78.0'`，所以 0.79.0 的版本 bump 与测试都漏了它。0.4 真机设置页实测显示“版本 0.78.0 · 能力进化设置与技能历史”。这不是 0.4 兼容问题，但应在下一批修正常量与测试期望（并重打产物）。
- 0.79.0 已发布（next=0.79.0）不因本报告改变；本报告不修改任何产品代码/已发布产物。
