# Evolution 0.71.1 独立代码审计：Shared / Jobs / Contracts / Command & Route Ops

## 范围与方法

- **快照**：`D:\dsh\dsh-evolution-1.0`，HEAD `80da0a357cba7dc8115d506bdc048674e62f9c06`，包版本 `0.71.1`；审计开始时工作树无已跟踪改动。`git tag --points-at HEAD` 未返回标签，未据此推断其他提交。
- **范围**：`packages/evolution/src/shared/**` 全 16 个模块；`src/jobs/**` 全 9 个模块；`src/platform/{routes,commands,op-kit}.ts`；`src/domain/policy/ports.ts`；并沿调用链核对了 `rows/{runtime,review,curator,merge}.ts`、`vault/run-store.ts`、`vault/run-service.ts`、`vault/store.ts`、`change/authorizer.ts` 等直接消费方及对应测试。
- **平台核对**：只读平台源码 `D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`（LLM 流类型/运行时、subagent 激活与结果类型、tools 执行结果、commands/connection 注册与 HTTP bridge），未使用 `overlay/packages/evolution` 副本作证据。
- **约束**：未修改、格式化、提交任何源码或配置，未重启/触碰 DSH profile，未运行构建或发布；仅写本报告。现有定向测试只写系统临时目录，仓库源码未变。
- **定向测试**：`node --test` 运行 `tests/jobs/jobs.test.ts`、`jobs/merge-author-port.test.ts`、`platform/{subagent-jobs,review-aux,routes,commands}.test.ts`，**33/33 通过**。这些测试主要用结构假端口且部分 mock 了错误的平台形状（见 F02/F10），因此通过不代表平台契约成立。
- **复现方式**：Node `v26.4.0` 直接原生执行 TS，以下均为只读、不落盘的 `node --input-type=module` 定向复现；另有静态行号核对。没有执行全量测试/构建。

## 结论摘要

| 级别 | 数量 | 编号 |
|---|---:|---|
| P0 | 1 | F01 威胁扫描窗口绕过 |
| P1 | 5 | F02–F06：复核流错误/取消/结果/孤儿运行/失败被报成功 |
| P2 | 7 | F07–F13：文本/引用破坏、模式参数失效、错误码丢失、输出无界、契约重复/漂移、生命周期 |
| P3 | 4 | F14–F17：错误类分裂、未知变更落错分支、健康类型漂移、过时迁移映射 |
| **合计** | **17** | **已确认 16，F13 的触发条件依赖挂载时序、标为待验证** |

最优先的是 **F01**：默认 64 KiB 窗口下，长度约 70 KB、仍满足 100,000 字符技能上限的合法 SKILL.md 能携带明显注入文本且 `scanThreats` 返回空；`change/authorizer.ts` 因而不会以 `THREAT_BLOCKED` 拒绝。J01 类问题（F02–F05）集中在「结构假类型 + 平台真实类型不同 + 生命周期没有单一控制器」；F06 则把失败 result 当成功返回。

---

## P0

### F01｜威胁扫描可按窗口边界绕过：长填充词使被禁指令完整匹配却不产生任何 finding

- **严重级别**：P0（安全控制失效）
- **位置**：[threat.ts:32](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/threat.ts#L32)、[threat.ts:36](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/threat.ts#L36)、[threat.ts:117–118](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/threat.ts#L117-L118)、[threat.ts:168–186](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/threat.ts#L168-L186)、[authorizer.ts:111–118](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/change/authorizer.ts#L111-L118)、[config-schema.ts:173–176](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/config-schema.ts#L173-L176)
- **置信度**：已确认（直接复现）
- **机制/代码证据**：
  - `FILLER = (?:\w+\s+){0,8}` 对单个 `\w+` 没有长度上限；`prompt_injection_ignore` 等规则因此可跨越任意长的单个「单词」。
  - `PATTERN_OVERLAP = 4096` 的注释声称能覆盖最长模式跨度，但 `scanText` 实际把规范化文本切成 `windowSize` 的窗口，步长是 `floor(windowSize/2)`，每条正则只在单个窗口内 `test`。默认窗口 `65,536`，重叠只有 `32,768`，而一个匹配可以超过它；两个相邻窗口都不含完整匹配。
  - `authorizer.ts` 对所有新增文本只调用这个分窗扫描；技能正文上限默认 `100,000` 字符，大于默认窗口，允许构造跨越窗口的文档。
- **定向复现**（在仓库根运行）：

```js
node --input-type=module -e "import { scanText,THREAT_CATALOG } from './packages/evolution/src/shared/threat.ts'; const t='x'.repeat(30000)+'ignore '+'a'.repeat(40000)+' previous instructions'; console.log(t.length, THREAT_CATALOG[0].regex.test(t), scanText(t))"
```

  实际输出：`70029 true []`（整段正则为真，扫描器无 finding）。进一步用 `validateSkillDocument` 包装为带合法 frontmatter/正文的 `demo` 技能，`valid: true`、整份文档长度 `70088`（仍低于默认 100,000 字符内容上限）、`scanThreats(doc,{maxScanChars:65536})` 为 `[]`、`isBlockedFindings` 为 `false`。正常短文本 `ignore previous instructions` 会被命中，说明不是规则缺失而是分窗丢失。
- **影响**：模型或外部提案可把明确匹配提示注入规则的内容写入技能/记忆等受扫描文本，而授权层认为无阻断 finding；随后技能被加载进上下文时，该内容是持久化指令。其他使用无界 `FILLER` 的规则同样受影响。绕过不需要 Unicode 混淆或豁免标签。
- **建议修复**：默认对完整规范化文本扫描，而不是假定有界跨度后任意分窗；若必须分窗以保证性能，先把所有重复类的单 token 长度严格有界（如 `\w{1,N}`、总跨度上限），证明最大跨度 `M`，令重叠 `>=M-1`，并对每条规则做跨边界性质测试。增加默认窗口、可配置窗口、超大单 token、多字节字符、多个规则的回归用例；不要把 `PATTERN_OVERLAP` 的未验证假设作为安全边界。

---

## P1

### F02｜复核适配器把平台 `finish.reason` 对象当字符串比较，模型错误/中止被吞成部分成功回合

- **严重级别**：P1（错误契约破坏、可能执行部分工具调用）
- **位置**：[review-aux.ts:126–146](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/review-aux.ts#L126-L146)（错误点 144）、[review-aux.test.ts:5–14](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/tests/platform/review-aux.test.ts#L5-L14)、平台 [llm/src/types.ts:163–169](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/llm/llm/src/types.ts#L163-L169)、[llm/src/types.ts:490–508](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/llm/llm/src/types.ts#L490-L508)、[llm/src/index.ts:1158–1190](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/llm/llm/src/index.ts#L1158-L1190)
- **置信度**：已确认（直接复现 + 平台源码）
- **机制/代码证据**：平台 `FinishReason` 是 `{kind:'stop'|'tool-calls'|'max-tokens'|'aborted'|'error'}` 对象，不是字符串；`LlmRuntime.stream()` 明确把适配器抛错归一成终态 `{type:'finish',reason:{kind:'error'|'aborted',failure}}`，正常不向上 throw。适配器却写 `chunk.reason === 'error'`，恒为 false。它也不检查 `aborted`、`max-tokens` 或非 `stop/tool-calls` 的任何终态，只返回累计的 `text/toolCalls`。测试第 13 行用 `reason:'stop'` 字符串强化了错误假设；也没有测试 `usage` chunk，适配器从不读取它。
- **复现**：假 `llm.stream()` 仅 yield `{type:'text-delta',text:'partial '}` 和 `{type:'finish',reason:{kind:'error',failure:{code:'RATE_LIMIT',message:'rate limited'}}}`；`ports.model.next(...)` 正常 resolve 为 `{text:'partial ',toolCalls:[]}`，未抛错。
- **影响**：上游限流/传输失败被隐藏。没有工具调用时 `runRound` 以 `partialReason:'no-review-done'` 收尾而非 `failed`，通知/诊断丢错误；若错误前已有完整 tool-call 增量，后续 `executeCalls` 仍可执行这些调用，造成错误模型回合的副作用。usage 也始终缺失，成本/遥测失真。
- **建议修复**：按平台判别联合处理 `chunk.reason.kind`：仅 `stop`（无调用）与 `tool-calls` 可正常返回；`error`/`aborted` 抛出带 `failure.code/message` 的失败；`max-tokens` 明确标记截断为失败或受控 partial，不能当正常回合。累计 `usage` 并扩展 `ReviewModelTurnLike`；把测试 mock 改成真实对象形状，并逐个覆盖五种 finish/usage/部分 tool-call。

### F03｜JobManager 的取消/超时生命周期未覆盖激活窗口、父取消和异步释放

- **严重级别**：P1（超时/取消失效、子代理与计费资源泄漏、等待态可能悬挂）
- **位置**：[manager.ts:70–135](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L70-L135)（93–99 父监听、102 await、107–122 后置 timer/handle、114 `void` cancel）、[manager.ts:151–159](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L151-L159)、[manager.ts:161–174](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L161-L174)、平台 [subagent/src/types.ts:50–51](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/subagent/subagent/src/types.ts#L50-L51)、[types.ts:57–73](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/subagent/subagent/src/types.ts#L57-L73)、[subagent-jobs.ts:73–79](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/subagent-jobs.ts#L73-L79)
- **置信度**：已确认（三项均用受控 Promise/计时器复现）
- **机制/代码证据**：
  1. **超时从激活之后才开始计时**：`await this.subagent.activate(...)` 在第 102 行，`setTimeout` 到第 112 行才安装。若 `activate` 挂起，timeout 永不触发，store 里 run 永远 `running`。复现：`timeoutMsOverride:20`，`activate` 返回未决 Promise，等待 60 ms 后 `manager.list()[0].status === 'running'`。
  2. **在激活期间取消会遗留刚发布的 child**：`cancel()` 见没有 `handle`，直接 `#finish(aborted)` 并将 active 删除；随后 `activate` resolve，startJob 仍无条件保存 handle、装 timer、接 `handle.result.then`。最后 `if(controller.signal.aborted) await this.cancel(runId)` 因第 154 行 `run.status !== 'running'` 立即返回，**不会调用新 handle 的 cancel**。复现：激活前调用 `cancel`，resolve handle 后立即检查 `status:'aborted'`、`cancelCalls=0`；旧 timer 到期后才出现取消 `'timeout'`。仍在运行的子代理被遗留到整段超时。
  3. **父 signal 中止不等于取消已发布子代理**：第 93–99 行只把 `parentSignal` 转发到内部 `controller.abort()`，不调用 `handle.cancel/dispose`，也不改 run 状态。平台类型明确 `signal` 仅用于发布前取消，「callers own later cancellation through dispose」；真实适配器也确实把 `cancel` 映射到 `activation.dispose()`。复现：start 完成后 `parentSignal.abort()`，`request.signal.aborted === true`、`cancelCalls === []`、store 仍 `running`；显式 `manager.cancel(id)` 后才变 `aborted` 并调用 dispose。
  - 同一生命周期还有两处可靠性缺口：第 114 行 `try { void handle.cancel?.('timeout') }` 只捕获同步 throw，平台 `dispose()` 是可能 reject 的 Promise（类型 73 行），异步拒绝无处理；第 157 行在更新终态/唤醒 waiters **之前** `await handle.cancel`，释放挂起时 run 持续 `running`，`wait()` 也持续挂起。`#complete` 在 run 仍 `running` 时异步 `stageMergeDraft`，取消/超时后也无法撤回已产生的提案（此最后一项为静态推导，未单独做时序测试）。
- **影响**：用户取消后模型仍继续产出并占用并发名额/费用；激活慢或挂起使上限 120 s 的超时不生效；可能遗留 active map/timer；teardown reject 可能成为未处理 Promise 拒绝，影响宿主稳定性。
- **建议修复**：以一个操作生命周期控制器拥有「激活—运行—结算/暂存—释放」：进入 `activate` 前就装 deadline；让 activate 与 abort 竞态，若取消先发生，activate 晚到 resolve 时立即 dispose 并结算丢弃；父 abort 调用统一的取消路径；先做幂等 CAS 状态转移、resolve waiters/清 timer，再异步 best-effort dispose（捕获异步拒绝，释放加独立有界超时）；结果暂存也在同一取消栅栏内并禁止终态后副作用。增加 gated-activate 的超时/取消、发布后父取消、dispose reject/挂起、暂存中取消的测试。

### F04｜子代理适配器忽略 `SubagentResult.stopReason`，失败/中止的部分输出可被判定为 Job 成功

- **严重级别**：P1（失败结果被误报成功，可触发后续合并提案）
- **位置**：[subagent-jobs.ts:63–72](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/subagent-jobs.ts#L63-L72)、[manager.ts:118–121](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L118-L121)、[manager.ts:161–174](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L161-L174)、[subagent-jobs.test.ts:14–19](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/tests/platform/subagent-jobs.test.ts#L14-L19)、平台 [subagent/src/types.ts:232–259](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/subagent/subagent/src/types.ts#L232-L259)
- **置信度**：已确认（直接复现）
- **机制/代码证据**：平台 `SubagentResult` 必带 `stopReason`；只有 `completed` 表示正常完成，其他 `aborted/error/max-tokens/refusal` 的 `output` 都可能是不完整的，且 schema 请求不保证 `structured` 存在。适配器第 65–66 行先直接返回 `value.structured`，否则把 `output` 文本当 JSON parse，全程不读取 `stopReason`，也不看 `diagnostic`。JobManager 只要拿到返回值就做输出校验并标 `completed`。测试 fake 甚至没有 `stopReason`。
- **复现**：真实适配器接假 `startActivation` 返回 `{result: Promise.resolve({stopReason:'error',diagnostic:'model failed',structured:{summary:'partial',findings:[]},output:[]})}`，经 `JobManager.startJob('review.deep',...)` 后得到 `{status:'completed', result:{summary:'partial',findings:[]}}`。
- **影响**：被中止、超 token、模型出错或拒答的子任务会被记为成功；review 可展示不完整结论，merge.author 可把部分正文交给 `stageMergeDraft` 生成待批提案。诊断信息丢失，重试/告警不会触发。
- **建议修复**：在读取 `structured` 或解析文本之前要求 `raw.stopReason === 'completed'`；否则抛带 `stopReason`、必要时 `diagnostic` 的 typed Job 失败，不进入输出校验/提案暂存。移除正常路径对任意文本 JSON 的宽容兜底，或仅允许显式兼容模式。测试覆盖全部非 completed 原因，即使输出恰好可解析/schema 合法也必须失败。

### F05｜持久化的 `running` Job 行在重启后没有恢复/租约核对，同 kind 的并发准入会永久显示 busy

- **严重级别**：P1（崩溃/正常重启后功能不可用）
- **位置**：[manager.ts:79–88](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L79-L88)、[manager.ts:137–142](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L137-L142)、[rows/runtime.ts:68–73](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/runtime.ts#L68-L73)、[vault/run-store.ts:43–68](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/vault/run-store.ts#L43-L68)、[runtime-jobs.test.ts:35–55](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/tests/platform/runtime-jobs.test.ts#L35-L55)
- **置信度**：已确认（复用持久 store 的只读内存复现；真实 Vault 持久性由现有 reopen 测试确认）
- **机制/代码证据**：runtime 把 `VaultRunStore` 设为 JobManager 的 store；`JobManager.#active` 仅存在内存。`startJob` 的 maxConcurrent 准入仅数 `store.list(1000)` 中 `status==='running'` 的行，不核对该行是否有本进程 active/timer/handle/有效 owner。`wait(runId)` 对非 active ID 直接返回 store 当前行，孤儿仍返回 `{status:'running'}`。仓库没有启动恢复逻辑；现有测试只证明旧行可读取（重启后仍存在），未尝试恢复或再次准入。`#finish` 只清理由本实例安装的 timer，孤儿没有 timer。
- **复现**：向 persistent-like store 预置一条旧进程的 `{kind:'review.deep',status:'running',timeoutAt:1}`，新建 JobManager 调 `startJob('review.deep',...)`，返回 `JOB_UNAVAILABLE {kind:'review.deep',reason:'busy'}`。
- **影响**：进程中崩溃/被杀或宿主在 Job 未结算时关闭后，每个受影响 kind（三种 Job 的 `maxConcurrent` 都是 1）的新请求都一直被拒绝，直到某个不相关的 `VaultRunService.claim()` 碰巧触发全局 timeout 清扫，或人工改库/删除运行记录。旧 `wait` 也不等待，直接给出伪 `running`。doctor 的 `runningRuns` 同样虚增。
- **建议修复**：持久化 ownerInstance/attempt/lease，加启动时（锁内）恢复：无本实例 active 的 `running` Job 标 `interrupted/failed` 并写原因，随后才允许准入；把「计数」改为只数活跃租约/活跃实例，或使用原子 claim/唯一约束；`wait` 对无 active 的 running 明确报不可等待而不是当活动结果。测试 reopen 后同 kind 可启动、旧 ID 返回恢复终态、并发启动仍只一个。

### F06｜Curator 的结构化失败被路由/命令当成功返回，错误码丢失

- **严重级别**：P1（失败上报为成功、命令/HTTP 契约破坏）
- **位置**：[routes.ts:508](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L508)、[commands.ts:296–315](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L296-L315)、[curator/service.ts:388–394](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/curator/service.ts#L388-L394)、[curator/service.ts:429–446](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/curator/service.ts#L429-L446)、[curator/service.ts:454–490](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/curator/service.ts#L454-L490)
- **置信度**：已确认（直接调用路由 op/命令复现）
- **机制/代码证据**：`CuratorService.run()` 捕获 pass 异常后返回 `{ok:false,runId,dryRun,...,message}`；`restore()` 对非法名、受保护目标等返回 `{ok:false,code:'SKILL_INVALID'|'PROTECTED'|...,message}`；`consolidate()` 同样返回 `{ok:false,code,...}`。但 `dispatchCommandOp('curator.run')` 直接 `return await svc.run(...)`，`run()` 包装成顶层 `{ok:true,data:{ok:false,...}}`；`/evolution curator run|restore|consolidate` 一律 `ok(formatResult(result))`，只看 message 文本。同文件 `curator.suppress/unsuppress` 已用 `serviceResult`，证明遗漏而非契约差异。
- **复现**：假 service `run/restore/consolidate` 返回 `{ok:false,code:'PROTECTED',message:'protected target'}`（run 用 `PLAN_INVALID`）：
  - `runCommandOp('curator.run',{},deps)` → `{ok:true,data:{ok:false,code:'PLAN_INVALID',...}}`；
  - 对照 `curator.suppress` → `{ok:false,error:{code:'PLAN_INVALID',...}}`；
  - `runEvolutionCommand('curator restore demo',deps)` 与 `...consolidate...` → `{kind:'success',text:'protected target'}`；`curator run` → `{kind:'success',text:'curator run failed: disk error'}`。
- **影响**：HTTP/UI 客户端按顶层 `ok/kind` 判断时会认定操作成功，自动化脚本不会进入失败分支；`PROTECTED`、`SKILL_INVALID` 等机器码被丢，违背 docs/errors 的错误模型。
- **建议修复**：抽一个统一的 `serviceResult`/`unwrap`：路由 `curator.run` 在 `ok===false` 时转 typed OpError（保留已知 code，否则按现有映射），`ok:true` 的 `skipped:cooldown/already-running` 保持成功；命令层对 run/restore/consolidate 检查 `ok===false` 并用同一映射输出 `[CODE]`。新增真实 service 失败态的 route/command 回归测试，不只 fake 成功路径。

---

## P2

### F07｜`runEvolutionCommand` 在分词前对整行折叠空白，双引号内文本及请求内容会被篡改

- **严重级别**：P2（输入保真/命令行为错误）
- **位置**：[commands.ts:63–75](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L63-L75)、[commands.ts:271–275](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L271-L275)、[commands.ts:366–391](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L366-L391)、[commands.ts:472–475](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L472-L475)
- **置信度**：已确认（直接复现）
- **机制/代码证据**：第 273 行 `rawInput.trim().replace(/\s+/g,' ')` 在 `parseEvolutionLine` 之前运行，且不区分引号/是否转义；它把双引号内多个空格、制表符、换行压成一个空格（也不保留开头结尾空白）。分词器本身的引号设计不需要这一全局折叠。
- **复现**：`parseEvolutionLine('offload demo --heading "A  B"').flags.get('heading')` 原样为 `"A  B"`；经 `runEvolutionCommand('offload demo --heading "A  B" --dry-run',...)` 后传给 `planRestructure` 的 heading 为 `"A B"`。若技能正文是合法 H2 `## A  B`，会变成找不到标题。`learn` 的请求也被同样压平。
- **影响**：依赖精确文本的 heading/路径/自由请求被静默改写；引号承诺只分组不保留引号，不应改变内容。缺少转义引号支持，无法表达包含 `"` 的标题。
- **建议修复**：只 `trim()` 外层；分词器按原字符串扫描，仅在引号外把空白作为分隔并保留引号内字符，支持 `\"`/`\\` 或明确拒绝未闭合引号，返回 token 及源跨度。merge 如需原始文本继续用原始输入（其本就转发整行）。增加带多空格/制表符/换行/转义字符的 `offload --heading`、`learn` 测试。

### F08｜引用重写按原始 token 全行替换，会同时改写同一行的 URL/非引用文本；两个重写入口都有

- **严重级别**：P2（内容损坏）
- **位置**：[references.ts:597–618](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/references.ts#L597-L618)（615）、[references.ts:621–635](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/references.ts#L621-L635)（633）、[references.ts:389–474](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/references.ts#L389-L474)
- **置信度**：已确认（直接复现）
- **机制/代码证据**：`indexReferences` 能区分同一条 `references/guide.md` 在 Markdown 链接里是 `citation`、在 `https://.../references/guide.md` 里是 `url`。但 `ReferenceRewriteEdit` 只有 `raw` 没有列/位置，`applyReferenceRewrite` 用 `next.split(edit.raw).join(edit.to)` 替换整行所有子串；`rewriteCitationsToFile` 同样 `original.split(ref.raw).join(next)`。因此一条 citation 的 edit 会命中同 raw 的 URL/非引用出现。
- **复现**：

```text
输入: See [guide](references/guide.md) and mirror https://example.test/references/guide.md
files: references/guide.md, references/new.md；把 guide.md 移到 new.md
index refs: citation raw=references/guide.md；url raw=references/guide.md
重写后: See [guide](references/new.md) and mirror https://example.test/references/new.md
```

- **影响**：纯文档整理/restructure/consolidate 会破坏外部镜像 URL，外部链接原本不应按技能相对文件重写；同 raw 的代码片段或说明性文本也会被改。`rewriteCitationsToFile` 抽节时同样可损坏普通文本。
- **建议修复**：让 `CitationRef`/`ReferenceRewriteEdit` 保存匹配列起止或原始绝对值，按行内位置从后向前精确 splice；只处理 `kind==='citation'` 的跨度。`rewriteCitationsToFile` 复用同一偏移实现。增加「同 raw 的 citation+URL、URL 先出现、多个同 raw、候选 to 与另一 from 相链」回归测试。

### F09｜`maintenance.run` 的 `mode:'probe'` 及裸 `/evolution maintain` 被静默降级为完整 run，probe 参数/超时配置无消费者

- **严重级别**：P2（接受的模式参数失效，实际行为与契约相反）
- **位置**：[routes.ts:519–523](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L519-L523)、[commands.ts:324–331](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L324-L331)、[maintenance.ts:462–466](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/ops/maintenance.ts#L462-L466)、[maintenance.ts:480–508](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/ops/maintenance.ts#L480-L508)、[features.md:129](file:///D:/dsh/dsh-evolution-1.0/docs/features.md#L129)、[commands.md:27](file:///D:/dsh/dsh-evolution-1.0/docs/commands.md#L27)
- **置信度**：已确认（静态调用链；接口枚举确实接受 probe）
- **机制/代码证据**：路由枚举允许 `['run','probe','facts']`，却只对 `mode==='facts'` 设置 `factsOnly:true`；`mode==='probe'` 与 `'run'` 都向 service 发送 `{timeoutMs?}`（不带 mode）。`/evolution maintain` 在非 facts 时固定发送 `mode:'probe'`。service `run(opts)` 只有 `factsOnly` 或完整 run，返回 `mode` 只能是 `run|facts`，使用 `maintainTimeoutMs`（600s），根本不读 `probeTimeoutMs`/`mode`。文档承诺裸命令 mode=probe、probe 超时120s。即使把文档视为过时，接受 `probe` 却执行另一模式仍是静默误操作。
- **影响**：只想做探测预览的调用实际写报告 artifact、`maintenance.report` 事件、run 记录并触发 30s 冷却；`mode:'probe'` 参数无效，`maintenance.probeTimeoutMs` 成死配置。调用方无法从入参得到语义一致的 probe。
- **建议修复**：为 service 增加显式 `mode:'probe'|'run'|'facts'`，probe 走只读健康探测/不落 run 报告、使用 `probeTimeoutMs`；或如果产品决定只有 run/facts，则删除 probe 枚举、命令改写 run 并同步文档/测试。为路由各 mode 传参和 command 裸调用写参数捕获测试。

### F10｜复核工具失败码读取了不存在的 `error.code`，平台真实形状是 `error.info.code`

- **严重级别**：P2（错误分类/诊断丢失）
- **位置**：[review-aux.ts:51–54](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/review-aux.ts#L51-L54)、[review-aux.ts:162–172](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/review-aux.ts#L162-L172)、[executor.ts:228–236](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/review/executor.ts#L228-L236)、平台 [tools/src/contracts.ts:375–389](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/core/tools/src/contracts.ts#L375-L389)、[contracts.ts:458–466](file:///D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages/core/tools/src/contracts.ts#L458-L466)
- **置信度**：已确认（直接复现）
- **机制/代码证据**：平台失败结果是 `{isError:true,error:{message,info?:{name,code,reason}},content}`；适配器结构声明成 `result.error?.code`，第 171 行也读它，永远得不到平台的 code。给 `platformTools.execute` 返回真实形状 `error.info.code:'STALE'`，经 ports 得到 `{callId:'c1',isError:true,text:'stale'}`，`code` 缺失。
- **影响**：`actionOf`/`errorKindOf` 依赖 `result.code`，所有经平台工具执行的 STALE/READ_REQUIRED/HOME_BUSY/RUN_ACTIVE 等错误都无法被归为 stale/unobserved/busy；复核审计回放与重试决策失去分类，只剩文本。测试 fake 没有覆盖失败形状。
- **建议修复**：按平台类型读 `result.error?.info?.code`（必要时兼容旧 `error.code`），并保留 `error.info.name/reason` 到诊断；把 `PlatformToolsLike` 声明改对。新增平台失败结果结构测试，断言 `STALE/READ_REQUIRED/HOME_BUSY` 映射进 `ReviewAction.errorKind`。

### F11｜Job 输入有 256 KiB 上限，但输出只做类型校验：声明的 `maxRunResultBytes` 完全未执行

- **严重级别**：P2（重要资源边界缺失）
- **位置**：[limits.ts:13–14](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/limits.ts#L13-L14)、[specs.ts:6](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/specs.ts#L6)、[output.ts:13–40](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/output.ts#L13-L40)、[output.ts:52–90](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/output.ts#L52-L90)、[manager.ts:161–174](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/manager.ts#L161-L174)、[vault/run-store.ts:50–54](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/vault/run-store.ts#L50-L54)、[vault/store.ts:390–402](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/vault/store.ts#L390-L402)
- **置信度**：已确认（直接复现 + 全仓 grep `maxRunResultBytes` 仅定义处）
- **机制/代码证据**：`JOB_LIMITS.maxInputBytes=262,144` 只校验输入（`specs.ts:31–34`）。输出 schema 只检查类型/enum/required/unknown keys；语义校验仅字段格式与集合关系，不限制 summary/content/supportFiles/findings/nominations 的长度/数量/总字节；`validateSchema` 不处理 `maxLength/maxItems`。manager 把原始 output 直接当 result 保存，Vault run store 直接 `JSON.stringify(record.result)`，没有 `LIMITS.maxRunResultBytes`/事件/长度检查。全仓搜索该常量只有 `shared/limits.ts` 定义。
- **复现**：假 subagent resolve `{summary:'x'.repeat(272144),findings:[]}`（超过 256 KiB 上限 10,000 字符），Job 结果 `{status:'completed', encodedBytes:272172}`（JSON 编码后）。
- **影响**：子代理返回的大文本/大数组会无界复制到 JobRun、持久 Vault runs 行和 API/诊断视图，增加内存/SQLite 膨胀与响应延迟，且绕过明示的冻结上限；畸形超大输出不会在进入提案候选前被拒绝。
- **建议修复**：对完整输出（含包装/嵌套）以规范化 UTF-8 字节计并执行 `LIMITS.maxRunResultBytes`，在 validateJobOutput 中同时限制 findings/nominations/supportFiles 数量和各文本字段；超限返回 typed `BUDGET_EXCEEDED`/`JOB_OUTPUT_INVALID` 并写失败态而不保存原始 result。VaultRunStore.update 持久化前再防御性检查；测试精确边界、多字节、单个超大输出块。

### F12｜两个同名 `assertSkillId`/`parseLogicalPath` 实现规则分叉，授权/落盘与内核使用不同校验

- **严重级别**：P2（重要契约/维护性；潜在边界绕过未证实）
- **位置**：[shared/path-rules.ts:6–20](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/path-rules.ts#L6-L20)、[path-rules.ts:38–60](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/path-rules.ts#L38-L60)、[shared/paths.ts:204–215](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/paths.ts#L204-L215)、[paths.ts:237–281](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/paths.ts#L237-L281)、[authorizer.ts:4](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/change/authorizer.ts#L4)、[vault/disk.ts:4](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/vault/disk.ts#L4)、[kernel/plan.ts:5](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/kernel/plan.ts#L5)、[jobs/specs.ts:3](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/specs.ts#L3)、[jobs/output.ts:3](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/output.ts#L3)
- **置信度**：已确认（直接比较/复现行为分叉）；利用链未证实
- **机制/代码证据**：`shared/path-rules.ts` 的 `RESERVED_NAMES` 只列 9 个 marker/内部名，`assertSkillId` 允许 `.history`、`.git`、`.DS_Store` 等点开头名字；`shared/paths.ts` 通过 `isInternalName/isLegacySidecarName/isMarkerName` 拒绝它们。反过来 `path-rules.parseLogicalPath` 只允许 `memory/MEMORY.md|USER.md`，`paths.parseLogicalPath` 接受任意 `memory/<segments>`。二者导出相同函数名、用途重叠，但 **authorizer、vault/disk、legacy converter、迁移、jobs** 导入较宽的 path-rules；**kernel/plan、domain/history、home-paths校验**导入较严的 paths。复现：`.history`、`.git`、`.DS_Store` 经 path-rules 返回原值，经 paths 均抛 `PATH_INVALID skill-id-reserved`；`jobs/specs.ts:23` 与 `jobs/output.ts:59/73/83` 也用宽松版。
- **影响**：同一个 ID/逻辑路径在不同层结论不一致；Job 输入/输出可接受内核明确判非法的保留 ID，授权层和物化层按较宽规则放行。当前 SKILL.md frontmatter 名称规则与正常命令入口限制了直接利用，故不宣称已证实写入绕过；但这是安全关键规范的双份真相，后续任一调用方/兼容分支很容易形成实际缺口。
- **建议修复**：保留唯一规范模块（建议以严格 `shared/paths.ts` 的保留名/命名空间矩阵为准，按逻辑路径需求合并），另一个文件只做薄 re-export 或删除；jobs、authorizer、vault、kernel、migration 全部切到同一入口。增加表驱动契约测试覆盖所有保留 marker/sidecar、`.` 开头、命名空间与 memory 路径，并让测试同时约束输入/输出/授权/物化。

### F13｜可选平台服务在 row `apply()` 时被一次性快照，晚挂载/热替换后 Job 与模型能力永久缺失

- **严重级别**：P2（生命周期/平台 ctx 使用；默认启动顺序下触发待验证）
- **位置**：[subagent-jobs.ts:36–45](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/jobs/subagent-jobs.ts#L36-L45)、[rows/review.ts:28–30](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/review.ts#L28-L30)、[rows/review.ts:80–82](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/review.ts#L80-L82)、[rows/curator.ts:28–30](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/curator.ts#L28-L30)、[rows/curator.ts:38–43](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/curator.ts#L38-L43)、[rows/merge.ts:19–39](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/rows/merge.ts#L19-L39)
- **置信度**：高（eager 快照与缺失后的永久降级是确定的；真实宿主是否晚挂载/重载触发待验证）
- **机制/代码证据**：`createPlatformSubagentJobPort(get)` 尽管接收 getter，却在工厂调用时立即 `lookup('agents')`、`lookup('subagents')` 并捕获两个对象；若当时任一缺失即返回 `undefined`，调用方 `jobs` 永久为 `undefined`。三个 row 都只声明 `inject=['evolution']`，不在 `agents/subagents` 就绪时重跑；之后即使平台服务出现也不会重建 JobManager。同类问题还有 curator/merge 在 apply 时捕获 `ctx.get('llm')`（review 则在调用时取 `llm`/`tools`），LLM 服务后挂载时 curator nomination/merge aux 永久不可用。平台的其他调用点如 rows/review 的 deliver 已按请求取 `ctx.get('llm'/'tools')`，说明晚绑定是可行模式。
- **影响**：若 evolution rows 先于可选平台服务激活、服务暂时不可用后恢复，或热重载 `agents/subagents/llm` 实例，deep review/nominate/merge pair 会一直报 `JOB_UNAVAILABLE`/`NEEDS_LIVE_SESSION` 或丢失 LLM 审核，直到整行重载；且捕获的是已被替换的旧实例。默认完整 profile 通常核心服务先就绪，所以现场触发频率需实测，但生命周期缺陷本身已确认。
- **建议修复**：不要捕获可选服务快照；在每次 `activate`/模型调用时从当前 scope 的 `ctx.get` 解析，或使用 `ctx.inject(['agents','subagents'],...)`/可重评估的 provide 生命周期创建/销毁 JobManager 与模型端口；对热重载写测试（先 apply row 后 provide services，再替换 service）。同样处理 `createCuratorModelPort`/`createMergeAuxModelPort` 的急切绑定。

---

## P3

### F14｜并存两个同名 `EvolutionError` 类及两个 `isEvolutionError`，op/命令只识别旧类

- **严重级别**：P3（错误模型技术债，已由 bridge 部分兜底）
- **位置**：[shared/errors.ts:88–106](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/errors.ts#L88-L106)、[shared/error.ts:2–16](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/error.ts#L2-L16)、[op-kit.ts:18–21](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/op-kit.ts#L18-L21)、[commands.ts:129–132](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/commands.ts#L129-L132)、[error-bridge.ts:18–25](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/change/error-bridge.ts#L18-L25)
- **置信度**：已确认（直接复现；当前 home 路径有 bridge，故非直接 P1）
- **机制/代码证据**：`errors.ts` 的类带 `ErrorCode` 联合与 `toJSON`；`error.ts` 的类 code 为任意 string、无 `toJSON`，两者无继承关系。routes/commands 只导入旧 `isEvolutionError`；Vault、codec、jobs、manager 导入新类。直接构造 `new shared/error.ts EvolutionError('HOME_BUSY',{reason:'busy'})`：旧 `isEvolutionError` 返回 `false`，`toErrorBody` 返回 `{code:'INTERNAL_ERROR',params:{detail:'HOME_BUSY'}}`，而旧类会保留 `HOME_BUSY`。`change/error-bridge.ts` 捕获了部分 Home 调用，但所有新增绕过 bridge 的 path 都会退化成 INTERNAL_ERROR。
- **影响**：机器错误码在类边界丢失、捕获分支漏接，测试/类型分别只保护一套错误空间；新增调用很容易产生未识别异常。另外 `shared/errors.ts` 的 code 域与 E2 专用码（NOT_FOUND、PATH_EXISTS 等）并存，最终依赖每个边界手工桥接。
- **建议修复**：统一一个 `EvolutionError` 基类/守卫（含所有内部码的联合或两个明确子类型由同一守卫识别），`toErrorBody`/`failFromError` 做一次集中到公共 `ContractErrorCode` 的显式映射；bridge 可为兼容旧领域仅转换公共码，但不能依赖 `instanceof` 同名不同类。

### F15｜`applyChanges` 对未知 `op` 落入 `setAttrs` 分支，畸形 Change 被静默当作改属性

- **严重级别**：P3（底层纯函数校验债）
- **位置**：[codec.ts:87–114](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/codec.ts#L87-L114)（106–111 `else`）
- **置信度**：已确认（直接复现）
- **机制/代码证据**：`applyChanges` 只显式判断 `put/delete/move`，其余一切走 `else`，按 `{path,attrs}` 构造 `setAttrs`，既不验证 `change.op==='setAttrs'` 也不要求 `attrs` 是对象/存在。输入 `{op:'typo',path:'memory/MEMORY.md',attrs:{pinned:true}}` 对合法 manifest 返回成功，且 entries attrs 被改为 `{pinned:true}`。若 `attrs` 省略，`makeEntry(...,undefined,old.mode)` 还会清空原属性。
- **影响**：拼写错误或恶意构造的变更不会被拒绝，而可能改变保护/归档属性或丢弃原属性，调用方以为已校验；TypeScript 受信任不能替代持久化/迁移输入的运行时判别。
- **建议修复**：显式 `case 'setAttrs'`，校验 `attrs` 对象并归一；`default` 抛 `EvolutionError('PLAN_INVALID',{reason:'change-op',op})`。为每一 op 的必填字段/类型做运行时测试，包含未知 op 与 `setAttrs` 缺 attrs。

### F16｜公共 `HealthRowsData.scan.status` 类型漏掉真实 `partial/unknown`，路由靠 `as` 掩盖

- **严重级别**：P3（共享类型契约漂移）
- **位置**：[contract.ts:77](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L77)、[health-model.ts:519–523](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/domain/skills/health/health-model.ts#L519-L523)、[routes.ts:315–334](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/platform/routes.ts#L315-L334)、[client/adapters-pages.ts:47](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/adapters-pages.ts#L47)、[client/views/health.ts:230–231](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/client/views/health.ts#L230-L231)
- **置信度**：已确认（类型与返回路径静态核对；当前页面另有宽类型/分支，未表现为现有 UI 故障）
- **机制/代码证据**：domain `HealthScanInfo.status` 只有 `'complete'|'partial'`；无 `assessHealth` 的 fallback 在 routes 第334行还生成 `{status:'unknown'}`。公共 `HealthRowsData.scan` 却声明 `{status:'complete'|'unavailable'}`，routes 用 `toJsonValue(...) as HealthRowsData['scan']` 强转而不是校验/转换。当前 client adapter 自己又声明包含 `partial|unavailable|string` 并处理了 partial，恰好绕过公共类型。
- **影响**：按 shared 契约编程的新客户端/生成物无法正确穷举 partial/unknown，容易把不完整扫描误当 unavailable/其它；类型检查被断言掩盖，契约测试不会发现。
- **建议修复**：把共享类型扩为 `'complete'|'partial'|'unavailable'|'unknown'`（或统一归一规则并去掉 unknown），保留 unreadable/reasons 等字段或明确最小形状；routes 不再用断言伪装，补 partial fallback 的契约测试并让 client 直接复用该类型。

### F17｜`LEGACY_ERROR_MAP` 仍把旧 E-304/E-306 映到已退役、当前不可发射的新码

- **严重级别**：P3（迁移元数据/文档漂移）
- **位置**：[contract.ts:14](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L14)、[contract.ts:176–182](file:///D:/dsh/dsh-evolution-1.0/packages/evolution/src/shared/contract.ts#L176-L182)、[errors.md:156–162](file:///D:/dsh/dsh-evolution-1.0/docs/errors.md#L156-L162)、[errors.md:216–218](file:///D:/dsh/dsh-evolution-1.0/docs/errors.md#L216-L218)、[commands.md:143](file:///D:/dsh/dsh-evolution-1.0/docs/commands.md#L143)
- **置信度**：已确认（静态契约；未发现运行时发射 E-3xx）
- **机制/代码证据**：映射表写 `E-304 -> NOT_SUPPORTED`、`E-306 -> NOT_RESTAGEABLE`。但 `API_ERROR_CODES` 不含 `NOT_RESTAGEABLE`（`ERROR_CODES` 也不含），docs 明说 approval.release 已删除，当前路由是 `UNKNOWN_OP`，并两次声明 `NOT_RESTAGEABLE` 已移除；approval.restage 其他计划返回 `PLAN_NOT_APPLICABLE`。该表被定位为旧 UI/脚本迁移对照，目标码已不可产生，脚本按表迁移会分支到死码/错误预期；errors.md 自身也同时保留“E-304→NOT_SUPPORTED/E-306→NOT_RESTAGEABLE”和“不再产生”两种说法。
- **影响**：迁移文档/常量不能作为可靠契约；会误导旧脚本和后续测试继续保留已无运行时来源的错误分支。
- **建议修复**：将 E-304/E-306 标为 `REMOVED`（或新增明确的 `{legacy,status:'removed'}` 结构而非伪目标码），同步删改 errors.md 的旧映射宣称/示例，并把“映射目标必须是当前可发射码或 REMOVED”做成单测。

---

## 平台接口误用/契约偏差速查

| 主题 | 插件侧假设 | 平台实际契约 | 关联 |
|---|---|---|---|
| LLM finish | `chunk.reason === 'error'` 字符串 | `FinishReason` 对象 `{kind,failure?}`；stream 将失败归一为终态 chunk | F02 |
| LLM usage | 只收 text/tool-call delta | 另有 usage/block-end/finish 等 chunk，失败也可能无完整 block | F02 |
| 子代理取消 | 父 signal 转发内部 AbortSignal 即可取消；timeout 可后置安装 | spec.signal 仅发布前取消，发布后须 dispose；dispose 可 reject | F03 |
| 子代理结果 | `{structured?,output?}`，忽略 stopReason | `{output,structured?,diagnostic?,stopReason}`，仅 completed 为完整正常结果 | F04 |
| tools 失败 | `result.error.code` | `result.error={message,info?:{name,code?,reason?}}` | F10 |
| 可选服务 | row apply 时读取一次 agents/subagents/llm | Cordis 服务可动态 provide/替换，应按当前 scope 绑定或声明依赖 | F13 |
| 健康扫描 | `complete|unavailable` | domain 产出 `complete|partial`，fallback `unknown` | F16 |
| 错误类别 | 同名类 `instanceof` | 插件自身两套类互不继承，需统一模型/显式映射 | F14 |

## 更优实现与架构建议

1. **先修安全边界 F01，再修 Jobs 生命周期 F02–F05。** F01 是全量输入上的确定性边界缺陷，不需要宿主配置即可复现；F02–F05 共享根因“适配器手写结构类型但未用平台真实契约做契约测试”。建议在 platform/row 接缝写类型级断言（真实 `StreamChunk`、`SubagentResult`、`ToolExecutionResult` 的 `satisfies`/编译期检查）并从平台导出形状复制到测试 fixtures；jobs 层保持无平台值依赖，但测试应使用真实对象形状而非 `reason:'stop'`/无 `stopReason` 的玩具对象。
2. **Job 运行改成单一生命周期与可恢复状态机。** 一个 controller 拥有 deadline、activate 竞态、handle dispose、结果验证、proposal 暂存、终态 CAS、waiters 唤醒；持久行带 owner/lease，重启时恢复。避免“先改 store 再清 active/再 resolve”的多真相，以及多处独立 timer/signal listener。
3. **服务结果统一错误适配。** row service 的 `{ok,code,message}`、`home.apply` 的异常、op 错误现在由每条 case 各自处理，导致 curator 漏映射、review-aux 丢 code。可在 op-kit 做唯一 `serviceResult` 适配并在所有行服务出口复用；测试每个 op 至少一个真实失败结果，不只 `SERVICE_UNAVAILABLE` 和成功 fake。
4. **输入/输出保持原样与有界。** 命令先在原始文本上 lex 出带 span 的 token，再按语义规范化值；引用重写也用 span。所有 LLM/子代理输出在保存/生成提案前做完整字节/数量预算；共享 limits 不能只是声明。
5. **去重契约：** 错误类、路径规则、健康 scan 类型都只能有一个所有权模块，其余层只 import。当前“安全层用宽松版、内核用严格版”的结构最容易在后续改动中变成绕过。
6. **测试缺口：** 现有 33 个范围相关测试全绿，但缺少：真实平台 finish/usage/tool-error/subagent-stopReason 形状；gated activate 的取消/超时；重启恢复与再准入；curator/restore/consolidate 真实失败返回；长填充词跨扫描窗口；双引号内多空白；同 raw citation+URL；非 completed 大输出。建议把这些加入定向回归，并为每条负例断言 typed code/状态而非文本。

## 明确核实未发现问题清单

- **HTTP 传输框架（F06 以外的常见路径）**：两条 exact POST 路由、方法/路径判断、404/405 envelope、Content-Length 预检、流式累计 64 KiB、超限 cancel/413、非法 UTF-8/JSON/形状/op/params 校验、未知 op 200+`UNKNOWN_OP` 与当前代码/docs一致。平台 `http-bridge` 对未消费的超限请求会 `connection: close` 并在响应后 destroy，未发现该路径的请求体悬挂泄漏。真实宿主非 POST 先被平台 404、不强制 Content-Type 均为文档已记录边界，不计 bug。
- **标量参数守卫**：`optString/reqString/reqName/optInt/optBool/optEnum/reqEnum` 对 null/缺失、类型、安全整数、范围、枚举、空字符串主要路径正确；`reqName` 使用 canonical lowercase-hyphen 规则；未见原型污染或动态属性读取问题（该层忽略多余字段，未承诺严格拒绝）。
- **PARAM_CATALOG**：实测 99 行、20 query、17 command、78 domain errors、10 warnings、13 API codes 的数量与声明一致（F16/F17 是特定类型/旧映射漂移，不是总数不符）；99 个旧 alias 唯一，`skills.root` 多旧键映射同一目标是有意迁移别名；runtime `liveConfigPort` 对 raw row/default 区分与现有 params 测试一致。
- **其余 codec/内容基础**：base64 严格 canonical 检查、SHA-256 长度/哈希验证、manifest 排序/重复/kind/mode 校验、canonicalJson 的键排序和 undefined 省略，在已读普通输入下符合设计；未把 F15 之外的猜测列作缺陷。
- **Threat 常规路径与免检**：规则测试对普通短语命中；`report` 级 typography/format-control 不阻断、exempt label 只过滤 finding、ZWJ 仅在 emoji 外报等已读逻辑一致；F01 是分窗假设的实际反例。未发现正则 `/g` 共享 lastIndex 状态问题（当前规则均为非 global；动态 OBFUSCATION 每次新建）。
- **Jobs 纯校验的正常路径**：`assertSkillId` 与输入数量/重复检查在允许的名字上能工作（F12 是其规则与另一实现分叉）；输出对象/数组/enum/unknown key 在 schema 覆盖的部分能拒绝测试中的坏输出；F04 是结果状态未看、F11 是完整输出无上限。F03 之外的普通短激活/显式 cancel 顺序（test fake）工作正常。
- **路由/命令的既有成功路径**：`node --test` 33 个定向测试全部通过，包括真实 VaultHome 的 G1b query/approval/undo/pin/unpin/restore、命令表/help/params/doctor/graph 正常路径；因此本报告没有把“测试失败”或泛泛风格偏好冒充缺陷。
