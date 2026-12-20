# Evolution 0.71.1 独立代码审计：Curator / Merge / Maintenance / Policy / Approval

## 1. 范围与方法

- 审计对象：`D:\dsh\dsh-evolution-1.0`，实际 `HEAD=80da0a357cba7dc8115d506bdc048674e62f9c06`。`v0.71.1` 是 annotated tag（tag object `6a7253e7`，peel 后 `b7c1c51fb`）；tag commit 到 HEAD 之间 `packages/evolution/src` 与 `tests` 无差异，只有发布文档/证据变更。
- 平台参考：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`（以 `llm/llm/src/types.ts`、`index.ts` 与 `subagent/subagent/src/types.ts` 核对实际接口；不读取 overlay 的 evolution 副本）。
- 已读范围：`src/domain/curator/**`、`src/domain/merge/**`、`src/domain/ops/**`、`src/domain/policy/**`、`src/rows/{curator,merge,maintenance,evolution-approval}.ts`、`src/platform/{curator-model,merge-aux,confirm,revision-watcher}.ts`、相关 `src/jobs/**`。`src/domain/feedback/` 在 0.71.1 不存在，反馈实现实际位于 `src/domain/skills/feedback-service.ts`，一并审读。为证明审批、授权、proposal 与 run 生命周期，也追踪了 `change/vault-home.ts`、`change/authorizer.ts`、`vault/vault.ts`、`vault/run-service.ts`、`vault/run-store.ts`、`platform/routes.ts`、`domain/history.ts` 的直接调用点。
- 方法：逐文件静态审读 + 针对性测试语义核对 + 只读的内联 `node --input-type=module -` 定向复现（夹具只在系统临时目录落盘，随后关闭）。没有修改、格式化或提交源码/配置，没有启动/重启 DSH、触碰 profile、构建或发布，也没有运行全量测试套件。因此下面的“已确认”指代码路径/定向复现已确认，不等同于对完整产品环境做了端到端回归。

## 2. 结论摘要

共 **16** 条发现：**P0 0 条、P1 5 条、P2 8 条、P3 3 条**。

| ID | 级别 | 标题 | 置信度 |
|---|---|---|---|
| P1-01 | P1 | AuxModel 二次复核在 Job 自动暂存 Proposal 之后执行，复核拒绝的合并稿仍留在待批队列并可被执行 | 已确认（定向复现） |
| P1-02 | P1 | 平台 LLM 的 `finish.reason` 是对象却按字符串判断，模型错误/中止/截断被吞为成功文本 | 已确认（定向复现 + rc.2 源码） |
| P1-03 | P1 | 子代理适配器完全忽略 `stopReason`，失败/中止/超限的子 Job 可被当作 completed | 已确认（定向复现 + rc.2 类型） |
| P1-04 | P1 | 持久化 Job 的 `running` 状态没有崩溃恢复；重启后单并发额度永久被占，后续同类 Job 全部 busy | 已确认（静态状态机） |
| P1-05 | P1 | `VaultHome.decide` 的操作员守卫缺失且晚于 TTL 副作用；非 operator 可 reject/cancel 任意提案，任意 session 字符串可批准 merge | 已确认（静态） |
| P2-06 | P2 | Curator 运行结束写回旧状态快照，会把并发成功的 `pause(true)` 静默覆盖，也会丢最新 report 指针 | 已确认（定向复现） |
| P2-07 | P2 | Maintenance `cancel` 在报告持久化阶段已返回成功，但扫描仍提交报告并标记 succeeded；超时同样不能覆盖持久化 | 已确认（定向复现） |
| P2-08 | P2 | Curator/Maintenance 的 run lease 从不 heartbeat；租约等于/短于工作预算，过期后可被新 run 抢占而两个 pass 仍在并行 | 已确认（静态） |
| P2-09 | P2 | 审批 TTL 在暂存、列表、预览、普通审批、merge 审批五处取不同来源；热改 `pendingTtlMs` 后 UI 与真实结果相反 | 已确认（静态状态机） |
| P2-10 | P2 | Merge 事务从不保存 authoring runId，`merge undo --run <runId>` 对真实 run 必失败，history.sourceRunId 恒空 | 已确认（定向复现） |
| P2-11 | P2 | Merge 队列先截断 500 条再过滤；`merge cancel` 无 id 只取消前 200 条却报告全部成功 | 已确认（静态） |
| P2-12 | P2 | Maintenance reachability 用有界样本当完整引用集，报告数量增长后把有效报告误计为孤儿且仍宣称 allMeasured | 已确认（静态） |
| P2-13 | P2 | `skill.consolidate` 的 `allowBundled` 元数据被 E2 授权器忽略，pruneBuiltins/显式允许后合并 bundled 技能仍报 PROTECTED | 已确认（定向复现） |
| P3-14 | P3 | `maintenance.probeTimeoutMs` 与公开的 `CuratorRunOptions.timeoutMs` 是无效配置/选项 | 已确认（静态） |
| P3-15 | P3 | `merge doctor` 固定输出“AuxModel 复核未接线”，与已接线的真实状态相反 | 已确认（静态） |
| P3-16 | P3 | 两套独立 `EvolutionError` 类并用 `instanceof` 跨边界，失败阶段变化导致类型化错误被降级成通用 JOB_OUTPUT_INVALID | 已确认（静态） |

最优先修复顺序：P1-01（被拒绝的合并稿可执行）→ P1-02/P1-03（平台契约失配，失败被当成功）→ P1-04/P1-05（持久运行与审批授权）→ P2-06/P2-07/P2-09（用户已看到成功/暂停/取消但状态相反）。

---

## 3. 已确认缺陷

### P1-01 AuxModel 二次复核发生在自动暂存 Proposal 之后，被拒绝的合并稿仍待批且可执行

- **位置**：
  - `packages/evolution/src/jobs/manager.ts:161-171`（`#complete` 校验输出后立即 `void this.proposals.stageMergeDraft(draft)`）
  - `packages/evolution/src/rows/merge.ts:28-33`（该回调调用 `service.stageMergeJobDraft`）
  - `packages/evolution/src/domain/merge/service.ts:395-396`（`stageMergeJobDraft` 无条件 `this.propose(built.plan)`）
  - `packages/evolution/src/jobs/merge-author-port.ts:70-93`（`author()` 等 Job 完成；完成时已完成暂存）
  - `packages/evolution/src/domain/merge/service.ts:317-350`（`runAuthoring` 拿到完成结果后才在 330-337 调 AuxModel；337 拒绝后直接 return；350 才把已暂存 `proposalId` 返回）

- **机制/证据**：真实 Job 路径中，`JobManager.#complete` 先把合并稿经 `stageMergeJobDraft → home.propose` 写成 pending Proposal，然后把 run 标成 completed 并唤醒 `author()`。`runAuthoring` 的 AuxModel `review()` 在这之后才运行。若 AuxModel 返回 `{ok:false}`，它只返回 `AUX_REJECTED`，既不取消/撤销已暂存提案，也没有其他所有权清理；`rows/merge.ts:29-33` 暂存时甚至不检查该 run 是否仍为 running。定时器或 `cancel()` 若在异步暂存期间触发，也会先把 run 标失败/中止，而暂存 Promise 完成后仍会写出 pending Proposal（`manager.ts:167-170` 的 `void ...then`，随后 `#finish` 因非 running 静默 no-op）。
- **定向复现（只读内联脚本，使用真实 MergeService/fixture，author 模拟 Job 已暂存后返回 `proposalId`，AuxModel 拒绝）**：
  ```
  authoring= false AUX_REJECTED pending= 1
  ```
  现有 `tests/merge/pair-command.test.ts:64-95` 用不暂存的假 `author`，所以断言 pending=0 掩盖了真实 Job 的所有权顺序；`tests/merge/job-draft.test.ts` 则只测暂存与成功。
- **影响**：违反 `docs/features.md:194` “AuxModel 二次复核（在作者稿进入计划前复核）”。被二次复核明确拒绝的合并稿仍出现在 `/evolution pending`、审批页、merge pending 与 merge UI；操作员可批准后修改目标并归档两个来源。若审核较慢，操作员还能在 AuxModel 给结论前批准（审批服务不感知 review 状态）。
- **建议修复**：将“校验输出 → AuxModel 复核 → 建立 Proposal”放在同一个所有权/生命周期内。最小改法是 JobManager 完成 Job 时只交付候选，不自动 `stageMergeDraft`；由 `runAuthoring` 在 Aux 通过后同步调用唯一一次暂存（或为暂存加受 run 状态约束的 pre-stage review hook）。若保留自动暂存，必须在暂存事务内确认 run 仍为 running，并在 Aux 拒绝、超时或取消时仅当提案仍属于该 run 且仍 pending 时撤销；不要用“失败后尽力删”掩盖可分叉的中间态。增加真实 JobManager+proposal port+Aux 拒绝的测试，断言 pending=0；增加暂存阻塞时 cancel/timeout 的测试，断言最终无提案。
- **置信度**：已确认（代码路径 + 定向运行结果）。

### P1-02 平台 LLM `finish.reason` 契约错误：错误/中止/截断被吞为成功文本

- **位置**：
  - `packages/evolution/src/platform/curator-model.ts:47-63`（仅 `if (chunk.type === 'finish' && chunk.reason === 'error') throw ...`）
  - 平台事实：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages\llm\llm\src\types.ts:159-172`（`FinishReason` 是 `{kind:'stop'|'tool-calls'|'max-tokens'|'aborted'|'error', ...}` 对象）；`...\packages\llm\llm\src\index.ts:1153-1190`（provider 异常被归一化为终止 chunk `reason:{kind:'error'|'aborted',failure}`，不是抛给消费者）
  - 使用方：`src/domain/curator/service.ts:298-320`（把返回 text 当一次成功调用；坏 JSON 只记 warning 并标 `llm.status='ran'`）；`src/platform/merge-aux.ts:26-47`（依赖它把传输错误/超时变成 `ok:false`）
  - 测试假契约：`tests/platform/curator-model.test.ts:12`、`tests/platform/merge-aux.test.ts:10` 都用字符串 `'stop'`；rc.2 实际是 `{kind:'stop'}`

- **机制/证据**：`chunk.reason === 'error'` 对真实对象永远为 false。LLM Runtime 已把 adapter 抛出/网络失败/取消转成 `finish` chunk，因此循环正常结束并把已累计的部分文本作为成功返回。`max-tokens` 截断也一样。
- **定向复现（只读内联脚本，模拟 rc.2 实际 finish 对象）**：
  ```
  result= { text: '{"prunings":[]}' }
  ```
  输入 finish 为 `{kind:'error', failure:{code:'NETWORK', message:'transport failed'}}`，没有抛出。
- **影响**：Curator LLM 提名遇到网络错误/超时/取消时被记成 `ran`，只表现为“输出非 JSON”而不是 `unavailable`；若错误发生在完整 JSON 已输出之后，会把一次失败/中止的响应当真提名执行。Merge Aux 的错误和超时不能可靠 fail-closed，截断后碰巧可解析的 JSON 也可被接受。P1 是因为取消/超时/失败语义被系统性地当成功，而 Merge Aux 又是合并稿进入待批的质量门。
- **建议修复**：按 rc.2 类型判断 `const reason = chunk.reason as {kind?:unknown}`；`reason.kind !== 'stop'`（尤其 `error`/`aborted`/`max-tokens`）一律抛带 `failure` 的 typed error，保留完整文本仅用于诊断；JSON 调用只接受 `kind:'stop'`。为 Curator port、Merge Aux 增加真实 `{kind:'error'}`、`{kind:'aborted'}`、`{kind:'max-tokens'}` 测试，并对 timeout→abort→抛出做假时钟测试。
- **置信度**：已确认（rc.2 源码 + 定向运行结果；现有测试只证明旧假形状）。

### P1-03 子代理适配器忽略 `SubagentResult.stopReason`，失败子 Job 可被当作成功完成

- **位置**：`packages/evolution/src/jobs/subagent-jobs.ts:64-72`（`activation.result` resolve 后只看 `structured` 或解析 `output` 文本，完全不读 `stopReason`）
- **平台事实**：`overlay/packages/subagent/subagent/src/types.ts:213-248`（`SubagentResult` 含 `stopReason: 'completed'|'aborted'|'error'|'max-tokens'|'refusal'`；`structured` 可选；非 completed 时可有最后 assistant `output`）。`jobs/manager.ts:118-120` 直接接受该 Promise resolve，随即 `#complete` 校验并标 completed。
- **定向复现（只读内联脚本）**：让假的 `startActivation` 返回 `{stopReason:'error', output:[{type:'text',text:'{"target":"x"}'}]}`；`port.activate()` 返回的 `handle.result` 被解析为：
  ```
  accepted= { target: 'x' }
  ```
- **影响**：子代理在中止、模型/传输错误、token 超限或拒绝任务时，只要最后 assistant 文本可解析成 JSON（或存在 structured），就被当作成功输出。对 `merge.author` 这会进入输出校验、Job completed、自动暂存 Proposal（与 P1-01 叠加）；对 review.deep/curator.nominate 产生伪完成结果。现有 row/jobs 测试的假 `SubagentResult` 均省略真实必填的 `stopReason`，因此未覆盖。
- **建议修复**：在 `subagent-jobs.ts` resolve 前检查 `raw.stopReason === 'completed'`；非 completed 转为带 `stopReason` 和平台 `error` 详情的 typed rejection，且忽略其可能残留的 output/structured。测试覆盖五种 stopReason（completed 接受，其余均失败，即使 output 是合法 JSON）。
- **置信度**：已确认（平台类型 + 定向运行结果）。

### P1-04 持久化 Job 的 running 行没有恢复/过期清理，崩溃重启后单并发槽永久占用

- **位置**：
  - `packages/evolution/src/jobs/manager.ts:79-80`（`startJob` 以 `store.list(1000)` 中同 kind `status==='running'` 数量判断 `maxConcurrent`）
  - `packages/evolution/src/jobs/specs.ts:6`（所有 Job 默认 `maxConcurrent:1`）
  - `packages/evolution/src/vault/run-store.ts:9-25,61-68`（重启后把 DB 中 `running` 原样还原；没有过期判定）
  - `packages/evolution/src/jobs/manager.ts:112-117,151-198`（超时只靠进程内 `setTimeout`/`#active`；没有启动时把遗留 running 标 interrupted 的路径）
  - `packages/evolution/src/vault/run-service.ts:88-110` 的过期回收只在 `claim()`/`takeoverExpired()` 被调用时发生；JobManager 不调用它们，`takeoverExpired` 在 `src` 没有调用者。

- **机制/证据**：进程在 `merge.author`/`review.deep`/`curator.nominate` 运行中退出后，Vault 中该 JobRun 仍是 `running`，`timeoutAt` 过去后也没有定时器或读取路径把它终止。下一次 `startJob` 的容量计数包含这条陈旧行并抛 `JOB_UNAVAILABLE {reason:'busy'}`。Curator 自动 tick 在 interval/first-run 分支不会调用 `home.run.claim`，因此不能指望它清理；只有恰好发生一次 Maintenance run 等走 `LegacyVaultRun.claim → #expiredLocked` 才可能顺带清理全部过期 running 行。
- **影响**：宿主崩溃/被杀/升级重启后，受影响 kind 的所有新 Job 可无限期完全不可用；无自愈入口，只有手改 DB 或碰巧触发其他 claim。单并发判定也不是原子 reservation（先 list 再 insert），跨进程更无保障。
- **建议修复**：在 `JobManager` 初始化或 `startJob` 容量判定前，把 store 中 `timeoutAt < now` 的 running JobRun 原子标为 `interrupted`/`failed`（含 `run.finished` 事件）；或者让 Job 也走 `VaultRunService.claim` 的锁内过期+插入逻辑。容量检查与插入应在同一 DB 事务/锁完成。增加 reopen 后遗留 running 行可被回收、下一次 startJob 成功的测试。
- **置信度**：已确认（静态控制流；无自动回收调用点）。

### P1-05 `VaultHome.decide` 操作员守卫缺失且顺序错误：非 operator 可改终态，session 字符串即可批准 merge

- **位置**：
  - `packages/evolution/src/change/vault-home.ts:452-478`（先按状态幂等返回；approve 分支 467-471 先做 TTL 过期并把提案写成 rejected；到 477-478 才检查 actor；`mergeApproval = intent==='merge' && actor.type==='session'` 放行任意 session）
  - `packages/evolution/src/change/vault-home.ts:516-518`（reject/cancel 分支完全没有 actor 检查，任何类型均可调用 `setProposalOutcome`）
  - `packages/evolution/src/domain/merge/service.ts:436-445`（`{type:'session', id: query.sessionId}` 由调用方提供非空字符串）
  - `packages/evolution/src/platform/routes.ts:500-505`（HTTP `merge.decision` 直接接受请求体任意 `sessionId` 字符串，不校验其为 live 或 operator）
  - 文档承诺：`docs/features.md:249`（含 decide 只接受 user/system，守卫发生在 TTL 扫描/决定/证据记录之前）；`docs/security-and-operations.md:16`（只允许 user/system operator 批准）

- **机制/证据**：
  1. 非 operator（`session`/`agent`）对已 applied/rejected/cancelled 的提案执行对应动作，会在 457 行先得到成功/终态视图，而不是 `PROTECTED/PLAN_INVALID`。
  2. 非 operator 对恰好过期的提案执行 approve，会先在 470 行用该非 operator actor 写 `rejected/ttl_expired` 并记录，再在 478 行报错；权限门没有做到“在 TTL 扫描/决定之前”。
  3. reject/cancel 没有等价守卫；模型 actor 可以直接把任意普通提案置终态（拒绝服务/绕过仅 operation 能拒绝的规则）。
  4. 任意 `{type:'session',id:'随便写'}` 对 `intent==='merge'` 的 approve 都被视为合法操作员；若上层把 session id 当作普通请求参数（HTTP merge.decision 正是如此），就绕过了文档声明的 user/system 守卫。`autoExtract` 的同 actor 自动批准是另一条被显式列入 474-478 的窄例外，应单独识别，不能把任意 session 等同于 operator。
- **影响**：审批安全边界依赖调用方自觉，服务契约本身不正确。当前 `/evolution approve|reject` 路由固定 USER，因而普通 UI 审批不直接暴露；但 `home.decide` 是导出服务方法、`merge.decision` 是公开写 op，当前代码已允许任意 session 字符串批准合并稿，且任何后续或内部 model actor 调用都能拒绝/取消普通提案。按严重度定义为授权/契约破坏 P1，不声称已存在远端未鉴权利用。
- **建议修复**：在所有状态读取、幂等返回、TTL 副作用之前集中验证 actor：reject/cancel/普通 approve 仅 `{type:'user'}` 或 `{type:'system'}`；merge 的 session 批准如需保留，改为明确的 operator-session capability（验证 session 来自当前已认证操作员/ live root，不接受请求体自报字符串），不要以 `actor.type==='session'` 一刀切；autoExtract 单独封装并验证 actor 等于记录创建者且条件完整。补测试：session 对过期提案 approve 返回 PROTECTED 且 DB 仍 pending 无新事件；session reject 普通 proposal 被拒；已 applied 的提案非 operator approve 也返回 PROTECTED；无 liveness 的 sessionId 不可批准 merge。
- **置信度**：已确认（代码与文档直接矛盾；未做外部渗透验证）。

### P2-06 Curator 结束写回旧快照，静默覆盖并发 `pause(true)` 并丢失最新 report 指针

- **位置**：
  - `packages/evolution/src/domain/curator/service.ts:246-263`（`pause` 在循环外由旧 state 生成一次 `next`，STALE 重试仍写同一份旧快照）
  - `packages/evolution/src/domain/curator/service.ts:364-367`（run 开始时读取一次 `persisted`）
  - `packages/evolution/src/domain/curator/run.ts:160-165,236-242`（报告落盘时以初始 `persisted` 构造 `userState`，CAS 冲突后的重试只重读 `expect`，不重读/合并 state 字段）

- **机制/证据**：长 pass（尤其 `llmReview` 最长 5 分钟）运行期间，操作员 `pause(true)` 成功写入 `{paused:true}`。pass 随后用启动时 `paused:false` 的 `input.persisted` 生成 `userState`；第一次 CAS 失败后，`persistPassReport` 循环重读 `prev.state` 作为 expect，却仍写旧的 `userState`，于是把 paused 覆盖回 false。反向也一样：`pause` 若撞到报告落盘，其重试会用旧的 `lastRunAt/reportRunId` 覆盖新一轮运行的结果。
- **定向复现（只读内联脚本：包一层 `home.state`，在 curator.report 的 `state` 调用前设 gate；先 `run({ignoreGates:true})`，卡住后 `pause(true)`，再放行）**：
  ```
  pause-ok= true pause-return= true after-pass-paused= false run-ok= true
  ```
- **影响**：用户明确暂停并收到 `paused:true` 应答，但几秒后自动整理恢复；下一次 interval 到达后会继续归档/合并技能。报告指针与 `lastRunAt` 也可能被旧快照回退，状态视图与实际调度不一致。属于已被定向复现的状态一致性缺陷。
- **建议修复**：不要把整份 state 作为 CAS 覆盖对象。提供锁内 `mutateState(patchFn)`（在最新 state 上只改调用者拥有的字段）或字段级 patch：pause 只改 paused；pass 落盘只改 lastRunAt/runCount/lastSummary/reportRunId/reportArtifactId，且始终保留最新 paused。STALE 重试必须从最新值重新构建；超过重试次数宁可保留不可变 audit artifact/event 并诊断失败，也不要覆盖未知并发字段。增加 pause 与 pass 落盘双向竞态的确定性 gate 测试。
- **置信度**：已确认（定向运行结果）。

### P2-07 Maintenance `cancel` 在报告持久化阶段已返回成功，但扫描仍提交报告并 succeeded；超时同样不覆盖持久化

- **位置**：`packages/evolution/src/domain/ops/maintenance.ts:489-501`（aborted/timeout 只在同步 `#assess()` 返回后、构建报告前检查一次；`await #persistReport` 后无任何检查直接 `finish succeeded`）；`...maintenance.ts:557-565`（`cancel` 只 `controller.abort()` 就返回 `{ok:true}`，不等待/不确认终态）；`...maintenance.ts:437-452`（persist 内部有多次 await 和 3 次 CAS 重试）。

- **机制/证据**：`cancel()` 或超时发生在 `#persistReport()` 等待 DB 期间时，`AbortSignal` 没人再观察；报告 artifact、`maintenance.report` 事件、`maintenance.last` 已提交，随后 run 被写为 succeeded。`cancel()` 也不知道 commit 已开始，仍回答“已请求取消”。同步 `#assess()` 长时间阻塞时同进程 cancel 根本无法抢占，只能在返回后靠一次检查补救；`probeTimeoutMs` 未参与任何截止时间。
- **定向复现（只读内联脚本：只对带 `maintain.report` artifact 的 `home.state` 设 gate；进入持久化后调用 `svc.cancel()`，放行后等待 run）**：
  ```
  cancel= true run= true run status= succeeded reports= 1
  ```
- **影响**：用户看到取消成功但扫描仍完成落盘并触发 handoff（若开启），或者以为扫描无报告而事实上 `maintenance.last` 已更新、cooldown 被刷新。超时预算只约束“持久化之前”，不约束整个 run，和 `docs/features.md:129` “超时可取消”不一致。
- **建议修复**：建模明确的阶段状态（assessing/committing/finished），`cancel` 只有在尚未进入不可撤销 commit 时才能返回取消已接受，并等待/观察终态；一旦持久化开始，应返回 `ALREADY_COMMITTING` 而不是假成功。若允许取消刚落盘结果，必须通过补偿事务原子撤销 artifact/event/meta，不能只改 run 行。超时应覆盖 persist（每个 await 前检查 deadline、deadline 后不再开始 commit；必要时把 DB 操作改为可取消）。测试在 `home.state` 延迟期间 cancel/timeout，断言结果、报告、last、run 四者一致。
- **置信度**：已确认（定向运行结果）。

### P2-08 Curator/Maintenance 的 run lease 从不 heartbeat，租约过期后可并行两份且旧 run 仍会提交副作用

- **位置**：
  - `packages/evolution/src/domain/curator/service.ts:92,351-353`（固定 10 分钟 TTL 领 lease；之后没有任何 `heartbeat`）
  - `packages/evolution/src/domain/ops/maintenance.ts:479-483`（`ttlMs` 直接等于整个运行预算 `timeoutMs`）
  - `packages/evolution/src/vault/run-service.ts:88-110,125-133`（下一次 claim 时把 `timeoutAt < now` 的 running 行标 interrupted 并允许新 claim；已提供 heartbeat 但全 src 无调用）

- **机制/证据**：Curator 的 `curatorReviewTimeoutMs` 可配到 32 位上限，一次 LLM 调用加归档/合并已可超过固定 10 分钟；Maintenance 允许任务用满 `timeoutMs`，却把租约设成同一个 deadline。只要工作还在继续，另一个跨进程/同进程异步触发（Curator 每 60s tick）就可在 lease 过期后执行 `claim`：旧行先被改 interrupted，新 run 插入，两个 pass 同时运行。旧 pass 后续的 `home.state`/文件提交不检查 run 所有权；直到 `run.finish` 才可能因 RUN_NOT_ACTIVE 抛错。Curator LLM await 期间事件循环完全可运行，另一个 tick 确实能进入。
- **影响**：文档承诺的单飞（`docs/features.md:129`）和 Curator `already-running` 门在长任务上失效；两份 curator 可各自基于旧 scan 依次 apply/propose（虽然 E2 CAS 会挡住同路径直接冲突，但不同技能归档/合并可同时提交，报告/state 互相覆盖），Maintenance 也可重叠扫描写报告。旧 run 已经持久化部分副作用后才在 finish 报错。
- **建议修复**：领 lease 后启动 unref 的续租定时器（例如 TTL/3），每次成功一次 DB 操作也续租；finally 必须停止。租约为“单次失联容忍”，必须显著大于调用预算；Maintenance 不应把 lease 设成业务 timeout。`finish`/persist 前验证 owner+lease 仍属于自己，失去 lease 时立即中止且不得提交。为 Curator 注入可控时钟/模型延迟的测试：lease 过期前持续续租、第二个 run 被拒；失去 lease 后旧 pass 不写报告/不 apply。
- **置信度**：已确认（静态调用图；未等真实 10 分钟做长测）。

### P2-09 审批 TTL 的五个判断来源不一致，热改 `pendingTtlMs` 后列表/预览/审批结果相互矛盾

- **位置**：
  - 暂存时固化：`change/vault-home.ts:443-447` + `vault/vault.ts:244-259`（`expiresAt = now + ttl` 或 null 写入 ProposalRecord）
  - 原子批准只认固化值：`vault/vault.ts:285-297`（`proposal.expiresAt < now` → `expired/ttl_expired`）
  - 普通审批路径按“当前配置”比对 `createdAt`：`change/vault-home.ts:466-471`；HTTP 传当前配置：`platform/routes.ts:458-462`
  - 列表/预览/UI 也按当前配置重算：`platform/routes.ts:117-121,285-303`
  - Merge 面板/命令不传 ttl：`domain/merge/service.ts:436-445`；`domain/merge/view.ts:170,199` 又把 `expiresAt` 硬编码为 null（`client/views/merge.ts:92` 因此永远不显示到期时间）

- **机制/证据**：同一个 pending Proposal 的“是否过期”同时由暂存时 `expiresAt`、当前 `approvalTtlOf(deps)` 与 `createdAt`、以及 merge 路径省略 opts 三套算法决定：
  1. 以 TTL>0 暂存后把配置改为 0：审批页/预览立即显示可用且不再有到期时间，`approval.approve` 进入原子层仍按旧 `expiresAt` 抛 `PROPOSAL_EXPIRED`；用户无法从 UI 预知。
  2. 以 TTL=0 暂存（默认）后把配置改为 TTL>0 且提案已老：`approval.pending` 会把它过滤、`approval.preview` 返回过期；但 Merge UI/命令走 `MergeService.decision → home.decide(...,无 opts.ttl)`，`VaultHome.decide` 不做当前 TTL 检查，原子层看到 `expiresAt=null` 就批准成功——一个正在审批页显示“已过期”的合并稿可从 merge 面板/命令执行。
  3. 调大 TTL 后 UI 显示新的更晚过期时间，原子层仍按旧 deadline 拒绝。
- **影响**：审批安全窗口不确定、UI 与动作矛盾；默认 TTL=0 创建的长期 pending 合并稿在启用 TTL 后绕过新策略。`pendingTtlMs` 是标注 live 的 volatile 设置，热改完全在支持范围内。
- **建议修复**：把“过期判定”收敛为一个纯函数/一个字段。推荐 TTL 在 stage 时固化为 `expiresAt`（当前 DB 已有），ProposalView/MergeRow 暴露该值，所有列表、预览、approval、merge、restage 与原子审批只认它；若产品要求 live 改 TTL 重算旧提案，则配置变更时在同一锁事务中重算并持久化状态/`expiresAt`，不能在读路径各算各的。`MergeService.decision` 不得省略 expiry 校验。补测试：stage 后热改 TTL 为0/更大/更小，断言 pending 列表、preview、approve、merge decision 一致。
- **置信度**：已确认（静态状态机推导）。

### P2-10 Merge 事务不保存 authoring runId：`merge undo --run <runId>` 对真实 run 必失败，history.sourceRunId 恒空

- **位置**：
  - `domain/merge/service.ts:400-409`（`apply(plan)` 调 `this.#host.home.apply(plan)`，未传 `{runId}`）
  - `domain/merge/service.ts:413-415`（`propose(plan)` 不带 runId；plan 的 `meta` 只有 `merge`，没有 runId）
  - `domain/merge/service.ts:373-396`（Job draft 暂存只返回 proposalId，不把 `draft.runId` 带入 Proposal/Commit）
  - `change/vault-home.ts:413-415`（只有 `plan.meta.undoOf` 或 `opts.runId` 才写 `legacy.tx.meta.runId`）
  - `domain/history.ts:234-237`（按 runId 撤销依赖 `reader.listTx({runId})`）
  - `domain/merge/commands.ts:181-186` 与 `docs/features.md:177`（承诺 `--run <runId|txId>`）；`domain/merge/view.ts:365,371`（history `sourceRunId: tx.runId`）

- **机制/证据**：所有真实 merge 执行路径（直接 apply、审批后 `approveProposalAtomic`）都没有把创建稿件的 legacy merge runId 或 Job run id 写进 plan/commit；`merge undo` 只把输入字符串先拿去 `getTx(runId)`，查到才当 txId，否则交给 history 按 tx.runId 查。真实 runId 不是 txId，而 merge tx 的 runId 永远为 null，所以必得 `UNDO_UNAVAILABLE`。测试 `tests/merge/approval-undo.test.ts:306-309` 只把 txId 假称作 runId，注释也写“fallback”，掩盖了真实 runId 路径。
- **定向复现（只读内联脚本：现有 pair-command 夹具走 fake author，成功后取 `listRuns({kind:'merge'})[0].runId` 调 undo）**：
  ```
  pair= true run= run_353668b3fd6e42e9 succeeded
  undo-by-run= false UNDO_UNAVAILABLE UNDO_UNAVAILABLE
  ```
- **影响**：文档/帮助宣传的按 authoring run 撤销不可用，只剩内部 txId 变通；merge history 的 `sourceRunId` 永远 null；审计也无法从 tx 追到运行来源。真实 Job 路径甚至不产生 legacy `merge` run 行，user 更无从拿到 txId 之外的 run 关联。
- **建议修复**：在 plan 的 merge meta 或显式 `runId` 字段保存 authoring runId；`stageMergeJobDraft` 从 draft.runId 写入 Proposal meta；`VaultHome.propose/approveProposalAtomic` 保留并在 commit 时把 runId 传给 `legacy.tx.meta`；`MergeService.apply` 调用 `home.apply(plan,{runId})`。增加端到端测试：真实 `runAuthoring` 的 runId → 待批/直接 apply → `merge undo --run <该 runId>` 成功且 history.sourceRunId 等于它。若产品决定只支持 txId，则删除 `--run` 兼容承诺、改文档与命令错误提示，并不要保留误导字段。
- **置信度**：已确认（定向运行结果）。

### P2-11 Merge 队列先截断 500 条再过滤；`merge cancel` 无 id 只取消前 200 条却报告完成

- **位置**：`domain/merge/view.ts:208-221`（`listProposals({limit:500})` 不传 status/kind，之后才 `filter(kind==='merge')`）；`change/vault-home-reader.ts:368-371`（先 `vault.listProposals(undefined)` 取全库，再 filter kind，再按 createdAt 倒序 `.slice(0, limit)`）；`domain/merge/commands.ts:171-178`（cancel 无 id 只取 `rows({queue:'pending',limit:200})` 逐条取消，返回 `已取消 ${cancelled}/${rows.length}`）；`domain/merge/view.ts:120-121,248-260`（硬上限 200）。

- **机制/证据**：Proposal 表包含普通 skill/memory 写入、extract、curator consolidate、merge 等所有 pending/applied/rejected/cancelled 历史。只要全库有 500 条更新的 Proposal（大量普通写入即可），更早但仍 pending 的 merge 提案不在 `mergeProposals` 结果中：`merge view/rows/status/pending` 全部漏报，merge UI 无法发现/批准它。`approval.pending` 另有 `status:'pending',limit:500`，超过 500 条 pending 同样截断。`cancel` 无 id 只看前 200 条，取消后仍有 pending，却输出 200/200 的成功文案，不返回剩余数。
- **影响**：活队列静默丢失、计数偏小、批量取消不完整，属于重要容量边界/运维正确性缺陷；不是单纯性能问题。
- **建议修复**：把 `kind/status` 过滤、排序、cursor/limit 下推到 Proposal Store/SQL（或至少先用 `status:'pending',kind:'merge'` 过滤后分页，禁止先截断再过滤）；`merge.view` 计数用同一过滤的 COUNT，列表用显式 cursor。`merge cancel` 无 id 应循环分页直到无 pending（或一次原子批量取消），并报告实际剩余/总数；不要用展示页大小驱动破坏性批处理。补 >500 条非 merge 历史仍有 merge pending、>200 条 pending 批量取消的测试。
- **置信度**：已确认（静态数据流）。

### P2-12 Maintenance reachability 用有界样本充当完整引用集，把仍在引用的旧报告误计为孤儿且 `allMeasured=true`

- **位置**：`domain/ops/reachability.ts:47-68`（引用集只读 `listRuns({limit:500})`、`listProposals({limit:500})`、`listEvents({limit:1000})`）；`...:117-133`（每类报告 artifact 各取最多 500 个，不在 refs 中就计入 `unreachable/orphanSample`）；`...:214-221`（只按 catch 设置 `unmeasured`；截断不会影响 `allMeasured`）；`...:50-68` 的 `runIds` 收集后也未被使用。

- **机制/证据**：`referencedArtifacts` 返回的是 newest N 条记录中的引用，不是全量引用。Artifact 历史超过任一上限后，旧 `curator.report`/`maintain.report` 可能仍只被更老的第 501 条 run、第 501 条 proposal 或第 1001 条 event 引用，却不在 refs；`reportsReading` 会把它算作 `unreachable` 并列为 orphan。`allMeasured` 仍为 true，报告不提示 `truncated`，`docs/features.md:131` 却称“Real orphan count”。
- **影响**：维护报告给出错误的存储健康结论/孤儿样本，运维若据此清理会误删仍被运行记录引用的报告；随长期使用必然触发（500/1000 并非大数）。historyReading 同样只看最新 2000 tx 的 ops，旧 tx 引用会从 total 中静默漏掉（低估而非误报）。
- **建议修复**：在 HomeReader/Store 增加按 artifact 种类分页或 SQL `NOT EXISTS` 引用计数，流式遍历全量；若接口只允许有界读，必须把截断传递为 `unmeasured`/`partial` 并禁止给精确 orphan 数。删除未用的 runIds 逻辑。增加构造 >500 runs/events 且旧报告仍被引用的测试，断言不可达=0/有界读显式标记不完整。
- **置信度**：已确认（静态）。

### P2-13 `skill.consolidate` 的 `allowBundled` 被授权投影忽略：允许剪内置后合并 bundled 仍报 PROTECTED

- **位置**：
  - `domain/curator/run.ts:109-116`（系统 curator 在 `pruneBuiltins && bundledNames.includes(from)` 时给 consolidate 传 `allowBundled:true`）
  - `domain/curator/consolidate.ts:67-83`（放进 plan `meta.consolidate.allowBundled`）
  - `change/vault-home.ts:291-302`（`#legacyProtection` 仅当 `plan.kind==='skill.archive' && meta.archive.allowBundled===true` 才设置 `allowBundled`，完全不读 `meta.consolidate`）
  - `change/authorizer.ts:239-244`（archive bundled 必须 `ctx.allowBundled===true && actorType==='system'`）；`domain/skills/consolidate-policy.ts` 的 builder 不做保护判断

- **机制/证据**：计划确实携带 `allowBundled:true`，但兼容投影只从 `skill.archive` 的 meta 取值，E2 protection matrix 看到的 `allowBundled` 永远是 undefined，于是以 `origin:'system', actor:{type:'system'}` 执行仍抛 PROTECTED。内置 `skill.consolidate` 没有别的 handler 读取该字段。
- **定向复现（只读内联脚本：目标 base，来源 bundled-src 且写 `.bundled` marker，`CuratorService.consolidate(...,{actor:{type:'system'},origin:'system',allowBundled:true})`）**：
  ```
  direct allowBundled= { ok: false, code: 'PROTECTED', message: 'PROTECTED: bundled' }
  ```
- **影响**：`pruneBuiltins=true` 时 LLM 提名或显式 `allowBundled` 对 bundled 技能的 consolidation 永远失败，run 报告失败条目；归档 bundled 却能成功，行为不一致，配置/参数成为半失效承诺。现测试只覆盖 bundled 的单独 archive，未覆盖 consolidate。
- **建议修复**：在 `#legacyProtection` 对 `skill.consolidate` 同样从 `plan.meta.consolidate.allowBundled` 映射，但必须与归档一样仅在 actor 为 system 且当前受信计划（已通过 builder/authorization）时生效；最好由统一 `allowBundled` 字段抽象读取，避免每种 kind 分支遗漏。补系统 actor bundled consolidate 成功、用户/后台 actor 即使伪造 meta 仍 PROTECTED 的正反测试。
- **置信度**：已确认（定向运行结果）。

### P3-14 两个超时配置/选项无运行时效果

- **位置**：
  - `domain/ops/maintenance.ts:162-167` 读入 `probeTimeoutMs`，但 `probe()`（263-265）直接同步调用 health、不设 deadline；`run()`（480）只使用 `maintainTimeoutMs`；`platform/routes.ts:519-522` 把 `mode:'probe'` 也当普通 run 处理、不传 probe 超时。全 src 除配置声明/读取外无 `probeTimeoutMs` 使用点。
  - `domain/curator/service.ts:57` 公开 `CuratorRunOptions.timeoutMs`，但 `run()`（364-423）从不读取；只有 `#nominate` 用 settings 里的 `curatorReviewTimeoutMs`（299）。
  - 文档 `docs/features.md:129` 明确宣称 probe 超时 120s；`docs/configuration.md:290` 也把它列为生效的“probe 超时”。

- **机制/影响**：改变 `maintenance.probeTimeoutMs` 或调用 `curator.run({timeoutMs})` 不会改变任何截止时间或取消行为；调用方/运维误以为能限制一次 probe/整理预算。不是崩溃，但属于可观测配置契约缺口。
- **建议修复**：要么实现：Maintenance `probe` 接口接收 AbortSignal/deadline 并返回 typed timeout（health calculators 需可协作检查），`run` 按触发模式使用 probeTimeoutMs；Curator run 将 timeoutMs 传给模型并检查总预算。要么删除这些配置/选项并修正文档/类型，避免“看似可配但无效”。加配置改变会改变 deadline 的测试。
- **置信度**：已确认（静态搜索）。

### P3-15 `merge doctor` 固定输出“AuxModel 复核未接线”，与真实已接线状态相反

- **位置**：`domain/merge/commands.ts:211-218`（217 行字符串固定写 `AuxModel 复核未接线`），而 `domain/merge/service.ts:197-213` 的 `status().screening.auxModel.available` 在注入 `createMergeAuxModelPort` 时为 true；`rows/merge.ts:39-43` 在存在 `ctx.get('llm')` 时确实注入。
- **影响**：诊断命令/doctor 视图向运维谎报二次复核不可用，误导是否启用/排障；与 `docs/features.md:194` 的 doctor 行为描述不符。纯诊断文本缺陷。
- **建议修复**：用 `status.screening.auxModel.available ? 'available' : 'AUX_UNAVAILABLE'` 动态渲染，并保留确定性 prescreen 与 aux 的分层说明；加有/无 llm 两种 doctor 文本测试。
- **置信度**：已确认（静态）。

### P3-16 两套 `EvolutionError` 与跨边界 `instanceof`：失败阶段类型化错误被降级成通用 `JOB_OUTPUT_INVALID`

- **位置**：`src/shared/error.ts:1-16`（E2 层 `EvolutionError`）与 `src/shared/errors.ts:88-106`（旧域名层另一独立类，无继承关系）；`jobs/manager.ts:1,161-177` 只 import 前者并在 `catch` 用 `error instanceof EvolutionError`；`rows/merge.ts:10,29-33` 的 `stageMergeDraft` 调 `domain/merge/service.ts:373-396`，后者在 394 行抛 `shared/errors.ts` 的 `PLAN_INVALID`，`home.propose` 也可抛旧层 `PROTECTED/STALE` 等。
- **机制/影响**：同一个 `stageMergeDraft` 回调中，`service.stageMergeJobDraft` 抛出的 `PLAN_INVALID`/领域错误不是 JobManager 认得的类，于是 176-177 被统一改写成 `JOB_OUTPUT_INVALID {kind:'merge.author',reason:'exception'}`，原始 code/params 丢失；`session-job.ts:29-31` 也会将其归为 JOB_UNAVAILABLE。类似风险存在于任何从 domain 向 platform/routes 漏出的 E2 错误（`toErrorBody` 只认旧类）。当前暂存失败最终表现为通用错误而非安全漏洞，但错误映射不可靠、测试难定位根因。
- **建议修复**：明确单一错误基类（推荐 `shared/error.ts` 为底层，`shared/errors.ts` 只 re-export/继承并保留旧 code 类型），或至少跨层只走 `isEvolutionError` 结构判别(`name/code/params`)并统一 bridge；JobManager catch 应保留任意带字符串 code+params 的 typed error。补测试让 `stageMergeJobDraft` 抛 `PLAN_INVALID/PROTECTED/STALE`，断言 run.error.code 保留而不是 JOB_OUTPUT_INVALID。归为 P3 技术债/错误映射。
- **置信度**：已确认（静态类型边界）。

---

## 4. 高概率 / 待验证风险（不计入上面已确认条数）

1. **可选平台服务在 row apply 时一次性捕获**：`jobs/subagent-jobs.ts:36-45` 的 `createPlatformSubagentJobPort(get)` 在构造时调用 `lookup('agents')`/`lookup('subagents')`；`rows/merge.ts:21`、`rows/curator.ts:41` 也只在 apply 时调用一次。如果服务按 Cordis 生命周期晚于 evolution row 提供（或 HMR 重新提供），函数永久返回 undefined，`merge.author`/`curator.nominate` 一直 `NEEDS_LIVE_SESSION`，直到整行重载。对照 `platform/confirm.ts:280-285` 特意每次 ask 动态取服务。置信度：待验证（需要真实 Loader 启动/HMR 测试；现有测试都是预注入 services）。
2. **Curator 在 claim 后、try 之外的 `scan()` 可泄漏 run lease**：`domain/curator/service.ts:368-394` 先 `#enterRun` 领取 run（352），随后 371 `this.scan()`、375-386 nomination 都在 try 外；try 只包 `runCuratorPass`。`#nominate` 自己 catch 模型错误，但 `scan()` 读取 usage/markers/feedback 抛异常时不会 `run.finish(failed)`，run 保持 running 到 TTL 过期（且 P2-08 无 heartbeat/启动回收）。触发依赖 DB/存储异常，机制确定。建议 claim 后立刻进入一个大 try/finally，确保任何提前返回/异常都 finish 为非 running 状态。
3. **Merge 归档快照对不可读 support 不是 fail-closed**：`domain/merge/authoring.ts:95-105` 对 `skills/<id>/` 的 support 行，如果 `contentHash` 指向的 content 为 null 或 `body===null`，`if (body === null || body.text === null)` 内只有 `body !== null` 才加入 binarySupport，其余静默跳过；`archiveOpsFor` 因此既不归档也不删除该残留行。仅在内容对象缺失/损坏时触发，待验证实际损坏路径；更稳妥是 readSkillSnapshot 返 typed 错误并拒绝 merge。
4. **RevisionWatcher 的 invalidate 失败后不重试**：`platform/revision-watcher.ts:193-195,257-264` 在调用 `invalidate` 前已推进 `#lastRev=rev`，invalidate 抛错只记诊断；后续 revision 不变时不会再次 invalidate，provider 可长期读旧缓存。当前真实 `invalidate` 是平台 control 回调，抛错概率待验证；若失败可能，应在失败时保留旧 lastRev/重试下个 tick。

## 5. 技术债 / 重复实现 / 架构建议

- **两套运行系统与两套状态写回**：Curator/Maintenance 用 `home.run` + Vault runs 表，Job 用 `JobManager` + 同一张 runs 表但完全不同的生命周期/过期/容量规则；导致 P1-04、P2-08。建议统一 `RunCoordinator`：原子 claim、heartbeat、owner token、过期恢复、终态单写、取消/阶段状态（尤其不可撤销 commit 边界）。上层只消费 coordinator，不各自拼 CAS/abort/timer。
- **“结束总结”也应走字段级 CAS**：Curator state、Maintenance last meta、report artifact 都是 B 写，但旧快照覆盖是共性（P2-06）；建议统一 `home.state` 的“读取最新→只 patch 自有字段→重试”helper，测试并发暂停/设置/另一份报告。当前 `writeQualityScores` 已按 chunk 重新计算 ops 的模式可借鉴。
- **LLM/子代理端口应做 rc.2 契约测试而非手写旧形状**：P1-02/P1-03 都由假端口沿用已过时的字符串 finish reason / 缺 stopReason 测试掩盖。建议 platform 层提供或导入最小结构类型（若分层禁止值导入，可用类型-only 测试 fixtures），并在 CI 加“真实 `LlmRuntime.stream` 失败归一化 chunk”与“真实 SubagentResult shape”fixtures；所有消费端都按 union 穷尽。
- **Authoring→review→stage→commit 是一条状态机，不应四段各写一半**：P1-01、P2-10、P1-04 的根因是 Job 完成/暂存/复核/提交/runId 关联由 manager、row callback、service 三层各持一段；建议一份显式 `MergeAuthoringSession`（owner runId，状态 candidate→reviewed→staged→committed/rejected，取消和超时可撤销未提交阶段，Commit 携带 runId）。
- **有界“全量”读必须显式**：P2-11/P2-12 是同一模式（先 hard limit 再过滤或把样本当全量）。建议 Store 暴露 typed page `{items,nextCursor,truncated,total?}`，调用方无法把截断结果当完整；计数用 SQL，破坏性批处理不依赖 UI 分页上限。
- **配置仅“读取并上报”的字段集中标识**：`docs/configuration.md:289` 已承认 merge 三个字段仅上报，但 schema/ParamCatalog 仍像生效配置；维护 probeTimeout/curator timeout 又未实现（P3-14）。建议给未接线字段统一标 `applies:'none'/未生效`，或从设置页隐藏，避免运维错误假设。
- **文档声明与测试缺口**：现有 `tests/merge/approval-undo.test.ts` 只测同线程顺序幂等、`pair-command` Aux 用例用不暂存的假 author、平台端口测试用字符串 finishReason，均是“测试适配了实现旧形状”。建议补上本报告各条给出的负例/并发/容量/真实协议测试；尤其审批 actor、TTL 热改、Job 重启恢复和取消落盘竞态。

## 6. 平台接口使用核对

| 平台契约（overlay 源码） | 插件使用 | 结论 |
|---|---|---|
| `LlmRuntime.stream(): AsyncIterable<StreamChunk>`，`FinishReason` 为 `{kind,...}`，adapter 抛错归一化为 finish `error/aborted`（`llm/src/types.ts:159-172,496-508`；`llm/src/index.ts:1153-1190`） | `platform/curator-model.ts` 用字符串比较 `chunk.reason==='error'`，忽略 `aborted/max-tokens` | **误用，P1-02** |
| `SubagentActivation.result: Promise<SubagentResult>`，结果含必填 `stopReason`，非 completed 也可有 output/structured（`subagent/src/types.ts:57-73,213-248`） | `jobs/subagent-jobs.ts` 只 resolve structured/output，不 gate stopReason；取消调用 `dispose()` 映射正确 | **误用，P1-03** |
| `SubagentActivationSpec.provider='spawn', parent: Agent, prompt: ContentBlock[], signal, delivery:'caller', outputSchema, label`（同上 `types.ts:37-54,152-199`） | `createPlatformSubagentJobPort` 用 `agents.get(sessionId)` 为 parent、`prompt:[{type:'text',text}]`、`delivery:'caller'`、透传 signal | 基本正确；服务获取时机见待验证；未检查 provider capabilities/outputSchema 支持（启动报错会被映射 AUTHOR_FAILED） |
| `userQuestions.ask({questions,agent,signal})` 返回 answers（`platform/confirm.ts` 结构镜像） | `domain/policy/confirm.ts` 纯决策 + `platform/confirm.ts` 真实端口；timeout 自建 deadline+AbortSignal.any，只把确认 label 当同意 | 未发现已确认缺陷；timeout/abort 分类和 CALLER_NOT_LIVE 回退逻辑自洽 |
| `HomeKernel`/`Vault` home lock、CAS、proposal state、run claim | merge apply/undo 经 `home.apply`，plan handler 重校验；审批原子重授权/CAS 防双写有效；但 runId 未传、lease 不续租、TTL 多算法、actor 守卫缺失 | 并发原子提交核心可靠；生命周期/授权/TTL 见 P1-05、P2-08/09/10 |
| `ctx.get('llm')`/`ctx.get('subagents')` 可选服务约定 | rows 通过 `ctx.get` 取 llm；subagent port 缓存于构造时；curator model 的 provider/model 也在构造时固化（非 volatile 部署项，可接受） | 可选服务后提供/HMR 风险列待验证 |

## 7. 已核实未发现问题的清单（本领域）

- **Merge plan handler 的提交前重校验总体扎实**：`validateMergePlan` 重读当前 target policy/protection、sources managed、inputs/CAS、target hash、threat/frontmatter、support 路径/大小、derived archive ops、events 精确匹配；`compareDerivedOps` 校验全部 op 的 expectedBefore=当前 hash（`domain/merge/merge-policy.ts:255-318`；`domain/skills/write-shared.ts:404-428`）。目标被改动/来源增删 support/归档目录被占用均会 STALE；未发现可简单绕过这些校验提交计划外差异的路径。
- **target-only 内容保护与目标在 pair 内的情况**：`mergeMetaOf`/`decideMergeTarget` 对 1 或 2 个归档来源均一致；目标即来源之一时只归档另一个；`TARGET_CONTENT_LOST` 在 builder 与 handler 双算（`target-content.ts`、`plan-build.ts:126-139,294-303`）。对标题/空白的已知启发式取舍按文档/测试接受，不另当 bug。
- **Archive 目录分配/命名约束**：`archiveDirectoryFor` + `isArchiveDirFor` 校验来源名及时间戳后缀；source 已由 `isSkillName` 限制，正则插值无元字符风险（`archive-ops.ts:135-140`）。
- **Undo 主路径**：`buildUndoPlan`/`deriveUndoOps` 对目标二次编辑报 STALE、已完全撤回后 NOOP；merge undo 通过事务逆操作恢复 target/sources/support/markers 并删除归档（现有 `tests/merge/approval-undo.test.ts` 覆盖核心）；问题仅在 runId 关联（P2-10）。
- **Approval 原子性/防双写**：`approveProposalAtomic` 在 home lock 内重读 proposal、检查 state/expiresAt、原子 insertCommit+setHead+updateProposal；两个并发批准不会生成两个 commit。`setProposalOutcome` 条件更新 `WHERE state='pending'` 防覆盖终态。CAS/幂等/原子结构本身未发现双执行；发现的是 actor 门和 TTL/幂等语义边界。
- **Confirm（工具确认）**：`evaluateConfirm` 只在显式 ask/timeout、foreground、create 或裸 archive 时询问；`absorbed_into`/never/auto跳过；timeout 模式自建 timer+abort；`confirmed` 只认确认 label；declined/timeout 抛 typed error；port 缺失/不可用按文档放行并警告。未发现假同意/吞取消。
- **Feedback 主写入**：`FeedbackService.record` 校验 problem/note grapheme/source、拒绝已移除 rating、禁止正向伪造；B 事务对 usage 行带 `expectRev`，并发写不会静默覆盖计数；事件分页读完整；quality 阈值严格小于。其 CAS 冲突抛 STALE 属可接受并发语义，未发现丢更新。
- **Policy 基础投影**：`readProtection` 对 marker 读取失败 fail-closed；`protectionDecision` 对 write/archive/pin/unpin/extractTarget 的 foreground/background/bundled/hub/pinned/protected-name 主矩阵在 domain 与 authorizer 基本一致；`read-ledger` 对证据 hash/current/plan 三方校验与 inputs 冲突检查正确；`InMemoryDiagnostics` 有界且纯内存。例外是 P2-13 的 consolidate allowBundled 传递缺口。
- **Curator 生命周期规则**：`archiveAfterDays < staleAfterDays` 纠正并一次告警；先判 archive 再判 stale/reactivate；never-used defer 与 warn 短窗口；suppressed/exclude/referenced/pinned/bundled/builtin/manageUnmanaged 门在 scan 与 scope 共用 `lifecycleCandidate`；首次自动 pass 只种基线、手动 ignoreGates 可跑；默认间隔/冷却单位换算正确。pause 并发是 P2-06，不否定单线程顺序路径。
- **Maintenance 报告完整性门**：`noIssues` 仅在无 unreadable/supportUnknown/supportIncomplete/truncated/findings/failed 时为 true；报告 artifact/event/meta 在一个 B 事务带 CAS 重试；冷却、factsOnly 不写、基本顺序单飞、handoff prompt 不含文件路径 pointers 只含 run/report/resultRef、systemPrompt 一次性消费/TTL 清理已实现。问题集中在取消/超时竞态、租约与 reachability 有界误报。
- **RevisionWatcher 常规生命周期**：tick 首次只种基线、变化才 invalidate、A 类内进程事件快速路径、指数退避/失败上限暂停/诊断、dispose 清 timer+unsubscribe、interval clamp；未发现常规路径泄漏（invalidate 抛错重试风险列待验证）。
- **资源/依赖方向**：curator-model/merge-aux/confirm 不直接 import domain，端口结构拷贝符合分层声明；架构文档提到旧实现删除与本次目录一致（feedback 实际位置与文档措辞略异，但代码存在且审读）。未发现本次范围内需列 P0 的确定性数据丢失或直接远程可利用漏洞。

## 8. 给修复排期的建议

1. **先修 P1-01/P1-02/P1-03**：把失败/取消/截断变回失败，把二次复核放在暂存之前；这些改动集中且收益最大。
2. **再修 P1-04/P1-05**：给持久运行加启动回收/原子限额；把决定 actors 的校验提到所有状态副作用之前，并给 merge session 批准设计真实操作员凭据。
3. **并发状态机专项**：统一字段级 state CAS（P2-06）、带阶段状态的 cancel/timeout（P2-07）、heartbeat+owner loss 处理（P2-08）、单一 TTL 判定（P2-09）。
4. **数据/运维正确性**：runId 贯通（P2-10）、队列/引用查询下推与显式截断（P2-11/P2-12）、allowBundled 投影（P2-13）、配置接线/诊断/错误类清理（P3）。
5. 每条修复同时补本报告列出的负例/竞态/真实平台形状测试；避免继续用省略真实必填字段的假端口掩盖接口漂移。
