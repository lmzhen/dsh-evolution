# AUX 复核与平台上下文压缩（compaction）兼容性与前缀缓存分析

- 平台：DSH `0.4.0-rc.1` 源码 `D:\dsh\_lab\dsh-040-rc1-source`；插件：`@lmzhen/dsh-evolution@0.81.0`（aux 模式冻结父请求前缀实现，见 `IMPLEMENTATION-EVIDENCE.md`）。
- 结论：**兼容**。平台压缩通过 `user/message` 的 `surfaceOp: {op:'replace', startSeq, endSeq}` 把旧历史替换成 checkpoint，并在下一次请求前由 agent-loop 写入新的 `request/header` `reason:'series'`（重置 toolHistory 系列）与重建后的 system prompt；若在回合内发生压缩，父回合的最后一次成功请求就是压缩后的新前缀，aux 在 `turn/end` 同步冻结的正是同一 `requestHeader()/deriveMessages()/toolHistory()`，因此 aux 请求是父最后请求前缀 + 父最后 assistant 输出的真实延续，前缀缓存可命中；唯一冷启动是平台压缩本身造成的新前缀首请求（从第一个被 shadow 的 token 起失效，父请求自己承担一次），aux 不额外制造冷 miss。已在 web 端真实模型上实测手动 `/compact` 后下一回合 aux review `cacheReadTokens=13,440 / inputTokens=1,266`，且压缩摘要调用本身 `cacheReadTokens=13,184 / inputTokens=170`（deepseek-account/deepseek-flash）。

## 1. 平台压缩的落盘方式与模型可见面

1. 成功压缩在一个日志事务里写 `compaction/start` → `compaction/summary` → 替换 `user/message`（checkpoint）→ `compaction/end`。替换消息：
   - `compaction-basic/src/region.ts:727-782` `commitCompactionBody`：`session.append('user/message', checkpointMessage, { surfaceOp: { op:'replace', startSeq:start, endSeq:end }, sourceEventSeqs:[startEvent.seq, summaryEvent.seq, ...shadowedSeqs] })`（L766-769）。
   - checkpoint source 为 `compactCheckpointSource(compactionId, ...)`（`region.ts:636`），消息角色 `user`，带提示帧 `<compacted-summary>` 等。
2. `Session.deriveMessages()`（`core/session/src/session.ts:205-223`）按 `surfaceOp` 折叠：append 事件进入、compaction 的 `replace` 删除被 shadow 的节点，只返回 checkpoint + 未被替换的节点（初始 system 节点不在被替换范围内：`region.ts:204` 的 `firstIdx` 跳过 surface node 0 的 system）。原始事件仍在日志中，模型可见面是折叠后的新快照。
3. 平台自身说明：`compaction/compaction/README.md:148-150,233-235` 明确 “A successful backend replacement invalidates reuse from the first shadowed history token”，且 checkpoint 之后下一个模型尝试还会重建 system head；若 system 指令变化也会在选中范围之前使缓存失效。
4. 压缩摘要调用自身也刻意复用前缀：`compaction-basic/src/summarizer.ts:177-255` 把父最后一个路由请求的 system/工具/被替换区消息原样作为 `messages`（L210-216）、`toolHistory: session.toolHistory()`（L229）、同路由时携带 `reasoningEffort`（L217-224），仅末尾追加 compaction 指令；`compaction-basic/README.md:144,265-267` 说明这是真实前缀扩展，只有尾部指令与摘要输出未缓存。

## 2. 压缩后下一次父请求的重新定系列

- `core/agent-loop/src/agent.ts:669-711`（`buildRequest`）：读取 `surfaceGeneration = session.surface.contentGeneration`（替换或消息投影会递增），若 `requestSurfaceGeneration !== surfaceGeneration` 或 step 指定了 `startsRequestSeries`，则 `startsSeries=true`；即使 header config/tools 没变，也在 L693-695 append `request/header { header, reason:'series' }`（`headerSeq` 保持 undefined，不追加工具增删 developer 消息）。随后 `boundaryMessages = session.deriveMessages()`（L732）、`toolHistory: session.toolHistory()`（L742），请求体 `{...header.config, messages, toolHistory, tools, sessionId, signal}`（L739-746）。
- 压缩发生在回合内时，agent-loop 在同一个 step 循环里重试/继续：
  - pre-step 压力压缩：`compaction-basic/src/index.ts:192-225` 的 `agent/pre-step` 监听器在请求派生之前调用 `compactIfNeeded(agent,'pressure',signal)`；随后 `agent.ts:437-466` 组装/写入 system 更新（system prompt 可能以 `replace` 重建）并 `buildRequest`。
  - overflow / max-tokens 重试压缩：`compaction-basic/src/index.ts:241-...` 的 `agent/request-finish` 监听器完成压缩后返回 `retry`；`agent.ts:555-565` 记 `assistant/attempt`、`beforeResend`，`continue` 重新走循环：`firstAttempt=false` 时 `assembly.systemUpdates(true)`（`agent.ts:446-449`）写重建 system 消息，然后再次 `buildRequest`。新回合的 `buildRequest` 能看到 `contentGeneration` 变化而写 `reason:'series'`。
- `request/header` 的 `reason:'series'`/`startsSeries` 会在 `core/session-store/src/tool-history.ts:195-214` 重置 tool 系列：`history = { tools: 当前 header 工具, updates: [] }`（L209-214）。因此压缩 shadow 掉的历史 developer tool-addition/removal 不会再以悬空 `messageId` 留在 `toolHistory.updates` 中；后续 `projectToolUpdates` 的完整性检查（`llm/llm/src/content.ts:390-394`）正常通过，review 工具通过新的 developer `tool-addition` + 扩展 `toolHistory` 追加（与无压缩时相同，见 `IMPLEMENTATION-EVIDENCE.md` §1）。
- 平台测试已覆盖该行为：`core/agent-loop/tests/request-reconstruction.spec.ts:692-721`（compaction 替换后下一请求出现 `request/header reason:'series'`，node 0 system 在替换区外保留并按新内容重建/追加）；`tests/request-reconstruction.spec.ts:607-641`（system-prompt 变化在 in-history 路由保持缓存前缀）；`compaction-image-offload/tests/image-offload.spec.ts:302`（替换后紧跟 `request/header reason:'series'`）。

## 3. 与 aux 冻结前缀实现的逐点对齐

- 冻结时机：`rows/review.ts:92` 在 `turn/end` 监听器同步调用 `captureReviewPrefix(session)`（`platform/review-aux.ts:45-73`），同一 `session.requestHeader()`、`session.deriveMessages()`、`session.toolHistory()`；`requestHeader()` 是日志最后一个 header（`core/session/src/session.ts:181-189`），`deriveMessages()` 是同一 surface 折叠结果（`session.ts:205-223`），`toolHistory()` 是同一日志折叠（`session-store/src/index.ts:564-573`）。没有延迟到下一次请求后再读、也没有重建父消息。
- 请求构造：`platform/review-request.ts:93-124` 把冻结 `prefix.messages` 原样作前缀，追加 developer tool-addition（review_wait/review_done）与 user 复核指令；`tools = 父 header.tools + review additions`；`toolHistory = 父 toolHistory + { messageId: 新 developer id, additions }`；所有轮次原样回放父 assistant（reasoning/tool-call + `source.replayState`）与配对 tool results；最终 `options = { ...header.config, sessionId, messages, tools, toolHistory, signal }`，**不设 system**（与父 `agent.ts:739-746` 同形）。`platform/review-aux.ts:88-111` 使用冻结头 `auxRouteOf(prefix)` 的 provider/model/reasoningEffort/temperature/maxTokens/stop 调 `llm.stream`。
- 压缩发生在回合内（含 pre-step/overflow/重建 system prompt）时：`turn/end` 之前父最后一次成功请求已经是压缩后的 surface；`captureReviewPrefix` 看到的 `deriveMessages()` 含 checkpoint + 重建后的 system + 未替换节点，`toolHistory()` 已是 `reason:'series'` 重置后的系列，`requestHeader()` 是新 header；aux 请求 = 该请求前缀 + 父最终 assistant 输出 + review 追加，与无压缩时同样构成前缀扩展。
- 压缩在 idle 时由 `/compact` 触发（`command-compact` → `compactNow`，只在无 open turn 的 idle agent 上运行，`region.ts:260-280` 检查 open turn；`command-compact/src/index.ts` 的 `/compact` 在 agent idle 时执行）：aux 复核在上一回合 `turn/end` 已同步冻结旧前缀，异步执行不受之后 idle 压缩影响，继续复用父上一请求的暖前缀；此后父下一回合请求会走压缩后的新前缀并在该回合结束后触发下一次 aux，届时冻结的是新前缀。
- 压缩失败/取消：`compaction-basic` 只有成功提交才写替换 `user/message`；失败只写 `compaction/end{error}` 并保留原 surface（`region.ts:318-350` 及 README “Summarization failure preserves the latest durable surface”）。父与 aux 仍共享原前缀。overflow 场景若可选的 tool-result pruner 先落地了持久替换但摘要失败，`compaction-basic/src/index.ts:263-...` 仍因 `replaceGeneration` 前进而重试，父请求与随后的 aux 都读取替换后 surface，仍一致。
- 缓存命中结论（正常路径）：
  1. 回合内压缩 → 父重试/继续请求以压缩后前缀完成并暖化该新前缀；回合结束 aux 冻结该前缀，aux 请求只多出 review developer/user 尾部（以及父最后 assistant 输出，若 provider 缓存包含上一轮输出，则连这部分也可复用），可命中父刚暖化的前缀缓存。
  2. 上一回合已完成 → idle `/compact` → aux 若已排队/正在跑仍用旧暖前缀；父下一回合用压缩后新前缀暖化新缓存；下一回合结束的 aux 复用新前缀。压缩 replacement 导致的“从第一个 shadow token 失效”只由父的压缩后首请求承担一次，不是 aux 额外造成的。
  3. 平台提供的压缩摘要调用自身也复用父前缀（同路由时包括 reasoningEffort）；若部署把 summarizer 配到不同模型/路由，则该摘要调用不共享父缓存（平台 README 已注明），但不改变父请求/aux 请求使用同一路由前缀的关系。

## 4. 真实 web 端实测（deepseek-account/deepseek-flash，0.81.0 registry fresh）

- 环境：web 平面 3080（`DSH_HOME=D:\dsh-homes\web`，profile `web`，`@lmzhen/dsh-evolution-all@0.81.0` 由 npm `0.81.0` 安装；`agent-default-model` = `deepseek-account/deepseek-flash reasoningEffort:high`，review 临时 lab 参数 intervals=1/cadence/errors/wakeInject，真实账号模型，未注入合成 key）。
- 第一回合（压缩前）标准 preset 读 `D:\dsh-web\hello-081.txt` → 会话 `session-3f133e42-7167-4429-92af-db07b7ab2f4c`，aux `run_d86ed1b05bbc49a3` completed，1 请求 `inputTokens=1182` / **`cacheReadTokens=13184`**；父会话 1 turn，无 review 追加/无 completed 通知（`evidence/web-081/success-review-report.json`）。
- 手动 `/compact`（web RPC `commands/execute` line `/compact`）：返回 `Compacted 7 history items (~1284 tokens)`；会话日志：
  - `seq29 command/run`、`seq30 compaction/start`、`seq32 compaction/summary`（`shadowedRange 8-25`、`shadowedSeqs 7`、`shadowedTokenCount 1284`，usage `{inputTokens:170, outputTokens:455, cacheReadTokens:13184, totalTokens:13809}`，provider/model `deepseek-account/deepseek-flash`）、`seq33 user/message surfaceOp:{op:'replace',startSeq:8,endSeq:25} sourceKind:'compact-checkpoint'`、`seq34 compaction/end`、`seq35 command/done`。
  - 下一回合（turn 2）：`seq40 system/message surfaceOp:{op:'replace',startSeq:7,endSeq:7}`（重建 system head）、`seq41 user/message append` 新提示、`seq42/43` 新 runtime-context/skill-catalog、`seq44 request/header reason:'series'`（header config 同 `deepseek-account/deepseek-flash/high/maxTokens:256000`，`headerTools=37`），随后 assistant/tool/assistant 完成并 `turn/end completed`。
  - 该回合结束后的 aux `run_bbb8a6b8f2334bf2` **completed**，1 请求 `inputTokens=1266` / **`cacheReadTokens=13440`**（`evidence/web-081/post-compaction-review-report.json`）；说明冻结的压缩后前缀真实命中缓存（约 91% 的 prompt 来自缓存读取，且 `cacheReadTokens` 大于 `inputTokens` 是本平台 usage 字段口径下的高命中）。
  - 证据文件：`evidence/web-081/compaction-session-events.txt`、`compaction-summary-event.json`、`post-compaction-snapshot.json`、`post-compaction-review-report.json`、`real-model-session-summary.txt`。父会话 post-compaction 仍只有 2 个 turn（无 review 消息追加、无 completed 通知）；`review.state` `lastTurn=2,pendingDebt` 清空。
- 同一 web 端失败路径（临时 `reviewTimeoutMs=1`，`cadence`）也验证过一次：新会话 `session-0692efd6-b3fc-4109-8f25-0a62954a97ce` review `run_86ac4e1365a84c82` timeout，只投递一次 `self-improvement review (combined): timeout.`，20s 后仍仅 1 个新增 review run，`pendingDebt` 保留、`lastTurn=1`（`evidence/web-081/failure-snapshot.json`、`failure-session-summary.txt`）；随后已把 web profile 恢复为稳定配置（移除临时 intervals/timeout 覆盖，review 按 bundle 默认：`reviewEnabled=true`/`aux`/`sessionScoped=true`/默认 10 次间隔/`errors`/`wakeInject=true`），并重启 3080 web 宿主（PID 218916），headless Chrome 打开「能力进化」工作台/复核页 0 console error（`evidence/web-081/ui-check.json`、`workbench-081.png`、`stable-dump-config.log`）。临时探测文件 `D:\dsh-web\hello-081.txt` 已删除；桌面端与桌面 profile 未触碰。

## 5. 已知边界（不夸大为全平台保证）

- 本结论基于 DSH 0.4.0-rc.1 当前官方 `compaction`/`compaction-basic`/`command-compact` 实现与真实 `deepseek-account` 实测；其他 provider 的 prompt-cache 计费/命中规则由各适配器与供应商决定，平台层只保证请求前缀字节一致（本插件已保证），不保证任何供应商在所有情况下的缓存命中率。
- 平台压缩从第一个被替换 token 起使旧前缀缓存失效；父在压缩后的第一次模型请求无法避免一次冷前缀重算（除非平台另配跨请求缓存策略），aux 只能复用父已经暖化的压缩后前缀，不能消除这次平台固有冷启动。
- 压缩期间若发生进程重启，且历史中存在被压缩 shadow 掉的 `developer/message` tool-update：`requestSurfaceGeneration` 初始化为恢复时的 `contentGeneration`（`agent.ts:127,144`），`toolHistory` 折叠忽略 surface 替换（`tool-history.ts:195-238,309-314`），因此下一次父请求可能不会追加 `reason:'series'`，而是让 `projectToolUpdates` 走 `history.updates.some(missing)` 回退（`content.ts:390-394`，去掉 developer 消息、使用顶层 tools）。此时 aux 也走同一回退：消息前缀仍与父一致，但 review 工具会以顶层 tools 形式追加（类似探针 D 的缓存命中下降，非功能失败）；正常进程内压缩及压缩后同回合/下一回合内的 series 重置不受此影响，属平台恢复边界的已知窄边。
- 如果父会话使用与当前请求头不同的模型路由，平台会触发 model-switch 压缩（`compaction-basic/src/index.ts:192-216`）；若压缩失败请求被拒（`MODEL_SWITCH_COMPACTION_FAILED`）则不会有 completed 父回合，aux 不触发；若成功，则同上，冻结新路由/新前缀。
- 没有修改上游平台任何代码；本分析未新增插件代码，仅落盘分析与 web 真机证据。
