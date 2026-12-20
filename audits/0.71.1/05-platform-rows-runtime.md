# Evolution 0.71.1 独立代码审计：Rows / Platform / Runtime / 平台接口对齐

## 1. 范围与方法

- 审计对象：`D:/dsh/dsh-evolution-1.0`，工作区 HEAD `80da0a357cba7dc8115d506bdc048674e62f9c06`，`packages/evolution/package.json` 版本为 `0.71.1`。该 HEAD 是 `v0.71.1` 发布后的 docs/evidence 提交；tag `v0.71.1` 的提交对象为 `b7c1c51fb88cf3fdd978f7d174d1d3f29f4fd327`。没有修改、提交或格式化源码/配置，没有重启或触碰任何 DSH profile，没有运行构建、发布或测试；只写入了本报告。
- 全量阅读：`packages/evolution/src/rows/**`（全部 12 个文件，含 `row-kit.ts`、`runtime.ts`、`memory/review/curator/maintenance/merge/evolution-approval/skill-authoring/skill-search/skills/skill-health.ts`）；`packages/evolution/src/platform/**`（全部 16 个文件，含 `commands/routes/config-schema/home-paths/op-kit/confirm/skill-provider/skill-reads/tool-events/tool-evidence/revision-watcher/lock/io/node-io/curator-model/merge-aux.ts`）；并核对 `src/shared/contract.ts`、`shared/capabilities.ts` 与 `docs/{developer/architecture,features,tools,commands,security-and-operations,configuration}.md`。`src/contracts/` 目录不存在。
- 平台对照源：`D:/dsh/_lab/evolution-1.0/g4-build/overlay/packages` 与 `overlay/vendor` 下的实际源码（忽略 `overlay/packages/evolution` 副本）。重点核对了 Cordis fiber/effect/reflect/registry、Settings/configEditor、LLM StreamChunk/FinishReason、SkillRegistry、ToolRegistry/ToolRunContext、Session 事件和 fs `read` 输出。
- 结论：共 14 条发现（P0 0、P1 4、P2 8、P3 2）。最严重的是辅助模型调用的 `finish.reason` 仍按旧字符串协议判断，导致失败/截断/取消被当作成功，可能让 `/evolution condense` 用截断文本覆盖技能；其次是自动 aux 复核的完成触发与失败回滚链路断裂、未接线的 `runtime.commands.enabled` 开关。

## 2. 结论摘要

| 级别 | 数量 | 主题 |
|---|---:|---|
| P0 | 0 | 未发现可判为直接数据丢失/安全崩溃/完全不可用的独立项 |
| P1 | 4 | LLM finish 协议误用可截断覆盖技能；aux completion 触发被硬编码为 cadence；无端口不回收 completion one-shot；`commands.enabled=false` 无效 |
| P2 | 8 | aux 复核前缀仅当前回合文本；复核在飞时丢弃 turn-end；合成 user/message 计入用户字数；空支撑文件读证据死锁；refresh 忽略 busy 假成功；健康行契约不允许真实 partial；LLM 服务装配期快照；部分注册失败泄漏第一个注册 |
| P3 | 2 | 锁适配器与刷新钩子成为死代码；命令解析先折叠空白破坏引号参数 |

---

## 3. 已确认缺陷

### F01（P1）辅助模型调用把 `finish.reason` 当字符串判断：错误、取消、截断都被当成功，condense 可覆盖成半截技能

- **位置**：`packages/evolution/src/platform/curator-model.ts:11-15`、`packages/evolution/src/platform/curator-model.ts:48-63`；消费方 `packages/evolution/src/platform/commands.ts:396-421`，复用方 `packages/evolution/src/platform/merge-aux.ts:19-49`。
- **平台契约**（实际源码）：`overlay/packages/llm/llm/src/types.ts:163-169` 定义 `FinishReason = {kind:'stop'} | {kind:'tool-calls'} | {kind:'max-tokens'} | {kind:'aborted',failure} | {kind:'error',failure}`；`types.ts:496-508` 的 `finish` chunk 为 `{type:'finish', reason: FinishReason}` 对象；`overlay/packages/llm/llm/src/index.ts:1182-1190` 把适配器异常规范化为 `{kind:'error',failure}` 或 `{kind:'aborted',failure}` **chunk**，而不是抛给迭代方。`overlay/packages/llm/llm/tests` 中真实形态也是 `reason:{kind:'stop'}`。
- **机制/代码证据**：本地适配器把类型写成 `reason?: string`（11-15 行；`merge-aux.ts` 无类型），循环只在 `chunk.type === 'finish' && chunk.reason === 'error'` 时抛错（56-57 行）。对象与字符串永远不相等，因此所有 `finish` 都被忽略；函数无条件返回累积到的 `text`（63 行）。`aborted`（超时/调用方取消）、`error`、`max-tokens`、`tool-calls` 都不会失败。仓库测试 `tests/platform/curator-model.test.ts:12` 等也伪造了旧形态 `reason:'stop'`，因此测试未暴露。
- **影响**：
  - `/evolution condense <name>`（`commands.ts:408-418`）用默认 `maxTokens=2048` 调用它；只要模型在 `max-tokens` 前已经输出过非空文本，`content.trim()` 就非空，随后直接 `deps.write.execute({action:'update', ...})`。对较长 SKILL.md 这会把**截断的正文**通过 frontmatter 校验后写成新版本且返回成功，造成静默内容损坏（历史可 undo，但用户未预见到截断）。`error`/`aborted` 的部分输出同理。
  - curator LLM 提名、merge AuxModel 二次复核也会把模型错误/取消/截断当作正常输出；merge 多数会因 JSON 解析失败转成 `{ok:false}`，但错误原因被误报为格式错误；curator 的超时控制实际上不拒绝本次 `complete()`。
- **建议修复**：在 `curator-model.ts` 按平台真实 `StreamChunk` 定义类型；遇到任意 `finish` 分支检查 `reason.kind`：`error`/`aborted` 抛出带 `failure.code/message` 的错误；`max-tokens`/`tool-calls` 对“返回完整文本”的 `complete()` 必须拒绝（或至少 condense 明确拒绝，不能写回）；仅 `stop` 可返回文本。增加真实平台形态的定向测试：error finish、abort signal、max-tokens 后非空部分文本（condense 必须不落库），以及 finish 前的 text-delta。
- **置信度**：已确认。

### F02（P1）rows/review 把每次 aux 复核硬编码为 `trigger:'cadence'`，completion 复核失败后不会回滚 one-shot，报告也记错触发来源

- **位置**：`packages/evolution/src/rows/review.ts:133-138`；对照 `packages/evolution/src/domain/review/service.ts:135-148`、`:441-447`、`:499-527`，`packages/evolution/src/domain/review/model.ts:292-305`。
- **机制/代码证据**：`review.turnEnd()` 对 completion 计划在 service `:375-379` 执行 `this.#debt.markCompletion(sessionId)` 后返回 `plan.trigger === 'completion'`、`plan.oneShot === 'completion'`、`plan.kind === 'skill'`。但 rows 调用：
  ```ts
  const run = await review.run({
    sessionId,
    trigger: 'cadence',
    boundary: { ... },
    ports,
  })
  ```
  固定 `trigger:'cadence'` 且不传 `plan.kind`。`run()` 的 `trigger` 变成 `'cadence'`，`#persistRunOutcome` 只有在 `execution` 未完成且 `trigger === 'completion'`（`service.ts:443-447`）才调用 `rollbackCompletion`。因此在 `skillReviewTrigger:'completion'`（或仅 completion 命中、没有 cadence debt）时，任何 `failed`/`timeout`/`aborted`/`partial` 结果都不会清除 `completionFired`，后续 `turnEnd` 在 `service.ts:375` 永远被 `!book.completionFired` 挡住，不再重试。`review.last` 与 run 报告也永久把触发写成 cadence。
- **影响**：文档（`docs/features.md:155`）承诺“失败/超时回滚 completion one-shot，下一边界重试”，实际一次失败就让该会话的 completion 自动复核永久停摆，直到进程重启；运行记录和排障数据错误。`kind` 也未按计划传递，若并发边界改变 owed，可能执行与计划不同的领域。
- **建议修复**：调用 `review.run({ sessionId, trigger: plan.trigger, kind: plan.kind, boundary, ports })`；边界序号用当前事件/会话 seq，不再用 0。在 `ReviewService.run` 内部把 `plan` 而非 caller 重新猜测的 kind/trigger 作为一次交付身份，或在 rows 保留 `TurnEndResult.plan` 整体。加 completion-only 配置下的失败后续边界重试测试，以及报告 `trigger`/`kind` 断言。
- **置信度**：已确认。

### F03（P1）aux 复核在缺少模型/工具端口或抛出异常时既不回滚 completion one-shot，也无持久诊断，失败后永久不再复核

- **位置**：`packages/evolution/src/rows/review.ts:123-146`；对照 `packages/evolution/src/domain/review/service.ts:350-379`、`:283-295`。
- **机制/代码证据**：`review.turnEnd()` 已经为 completion 计划 `markCompletion`。`deliver` 在 `ports === undefined` 时只记录一条内存诊断然后 `return`（128-131 行）；它没有调用 `review.ackDelivery(sessionId, plan, false)`，而这是 `ReviewService` 唯一对外暴露的 completion 回滚入口（`ackDelivery` 284-288 行）。随后整个 aux 分支包在空 `catch {}`（145 行）；若 `ctx.get`、`createReviewPorts`、`review.run`（claim/persist 等）抛异常，也同样吞掉且无回滚。`completionFired` 只存在进程内 `DebtBookStore`，不会重启自愈。
- **影响**：在 `reviewMode:'aux'`、`skillReviewTrigger:'completion'` 且当时没有模型端口/模型选择（受支持的降级场景）时，第一次达到完成阈值会把 one-shot 永久置为已触发；此后即便会话恢复有模型，也不会再安排 completion 复核，诊断日志没有说明这个状态已卡死。cadence 路径则可能丢失当次诊断以外的失败信号。
- **建议修复**：对“计划已生成但无法执行”的所有路径统一做 `const ack = review.ackDelivery(sessionId, plan, false)`（至少对 completion one-shot 回滚，并考虑持久化 owed）；把外层 `catch` 改为记录 `aux-review-delivery-failed` 并回滚未交付 plan。最好由 `ReviewService` 提供 `rejectPlan(plan)`/`finishDelivery`，避免 rows 自行拼凑 ack 语义；加“无 llm/模型、下一次边界仍返回 completion 计划”的测试。
- **置信度**：已确认（控制流与回滚入口均核对）。

### F04（P1）`runtime.commands.enabled=false` 是文档承诺的命令面总开关，但 runtime 从未读取或导出 Config，25 个子命令仍注册

- **位置**：`packages/evolution/src/rows/runtime.ts:32-34`、`packages/evolution/src/rows/runtime.ts:146-147`；文档 `docs/commands.md:5`、`docs/configuration.md:9`、`:66`、`:296`；默认/清单见 `packages/evolution/src/shared/capabilities.ts:9`。
- **机制/代码证据**：runtime 只导出 `name`、`inject=['configEditor']`、`apply`，没有 `Config` schema，也没有任何 `commands.enabled` 读取；`apply` 无条件调用 `registerCommands(ctx,deps)`。对整个 `packages/evolution/src` 搜索 `commands.enabled` 无结果。生成能力清单还把 runtime 默认配置写成 `{commands:{enabled:true}}`，说明该键确实会出现在 profile patch 中但被丢弃。文档明确承诺“`commands.enabled=false` 时整组命令操作面关闭”“29 声明不再可用”。
- **影响**：运维想关闭会话命令面（保留路由/后台）时设置 `runtime.commands.enabled:false` 完全无效，`/evolution` 与 `/graph` 继续被注册并可写数据；属于配置安全开关/契约破坏。相关同类迹象：文档宣称 `ui.mergePanel.enabled` 隐藏合并视图，但本域静态 grep 在 client 源码同样没有该键的消费者（client 属其他审计域，建议确认）。
- **建议修复**：为 runtime 导出含 `commands: z.object({enabled: z.boolean().default(true)})` 的 Config（部署级非 volatile），在 `apply` 用 `liveConfigPort`/原始 config 判断，仅 false 时跳过 `registerCommands`；补 all/host 真实装载测试：false 时平台 commands 列表中无 family 命令、路由仍符合设计。若产品决定不再支持该开关，必须删除文档、能力清单默认值与相关测试承诺，而不是保留无效配置。
- **置信度**：已确认。

### F05（P2）自动 aux 复核的“冻结父前缀”实际只有当前回合的文本，且不含工具调用参数/结果

- **位置**：`packages/evolution/src/rows/review.ts:37-45`、`:136`、`:177-207`；下游 `packages/evolution/src/jobs/review-aux.ts:114-134`；文档 `docs/features.md:155`；边界契约见 `packages/evolution/src/domain/review/executor.ts:22-31`。
- **机制/代码证据**：`accumulators` 在每次 `turn/start` 用 `emptyTurn` 重置（177-179 行），`user/message` 与 `assistant/message` 才 push 到 `acc.messages`（188-197 行）；`tool/result` 不在 `normalizeSessionFeedEvent` 的五种 kind 中（`platform/tool-events.ts:468-478`），工具调用只被计数不保存参数。传给 `review.run` 的 `boundary.messages` 就是这份单回合数组，`boundarySeq` 还是硬编码 `0`。`createReviewPorts` 又只对所有消息做 `parentText()`（只抽取 text block）拼成一条 `[parent N]` 用户消息。因此上一轮及更早的对话、系统提示、本回合 tool call/tool result 的真实内容都不在复核上下文里。
- **影响**：开启默认 `reviewMode:'aux'` 时，后台自审基本只能看到一个回合的用户/助手文字，无法核对技能/记忆实际读写了什么；与“冻结父前缀、复用已完成回合的父会话证据”的架构/功能承诺不符，质量评估与 finding 可靠性下降。`boundarySeq:0` 还让报告无法定位真实前缀。
- **建议修复**：在 turn/end 边界通过平台公开 Session 快照/事件投影抓取不可变的父会话消息前缀（按预算裁剪并保留 user/assistant/tool-call/tool-result 结构），记录真实 `boundarySeq`（事件 seq）与 turn；不要每回合丢弃历史。若出于隐私/成本只允许当前回合，应明确改文档并把边界改名为 turn snapshot，不能称父前缀。
- **置信度**：已确认（行为）／文档契约偏差明确。

### F06（P2）aux 复核在飞时，后续 turn-end 在调用 `turnEnd` 之前被直接丢弃，cadence/计数永久漏记

- **位置**：`packages/evolution/src/rows/review.ts:108-110`、`:209-219`。
- **机制/代码证据**：`deliver()` 第一行 `if (review.isReviewRunActive(sessionId)) return`。监听器收到 `turn/end` 时已在 211 行 `accumulators.delete(sessionId)`，随后异步调用 `deliver`。aux 复核最长可运行 `reviewTimeoutMs=300000`（可更长配置）期间，用户继续正常对话产生的新回合，其工具调用/文本/完成信号都不会经过 `review.turnEnd`，不推进 `review.state:<session>`，不累积 completion 计数（`cumulativeToolCalls` 也在 turnEnd 才累加），也不会记债务。
- **影响**：一次较慢的后台复核会静默吞掉后续多个真实回合的自动复核需求；如果 completion-only，该次长回合的累计工具数丢失；sessionScoped/多会话负载下更明显。不是“延迟到下一完成边界”，而是永久丢事件。
- **建议修复**：turn-end 的**账务**与“是否立刻执行复核”分离：始终 `await review.turnEnd` 更新持久计数/债务，再根据活跃复核状态决定不启动新 run（债务保留待现有 run 结束后下一边界投递）。对同一 session 的 turnEnd 调用串行化（per-session promise chain）避免并发写丢更新。添加“run active 时完成下一回合，结束后 owed/累计仍正确”的测试。
- **置信度**：已确认。

### F07（P2）复核信号把任意合成 `user/message`（含 `/skill` 注入的长正文）算作“用户文本”

- **位置**：`packages/evolution/src/rows/review.ts:181-190`；平台依据 `overlay/packages/core/session/src/types.ts:304-310`（`user/message` 可是合成注入）、`overlay/packages/skill/tool-skill/src/index.ts:235-239`（skill-invocation 注入 `<skill_content>` 全文）。
- **机制/代码证据**：监听器只过滤 `source.kind==='evolution-review' && source.form==='notice'`；其余所有 `user/message` 都 `acc.userChars += messageTextChars(data)` 并加入 messages。平台明确把合成上下文、skill 正文、cron、goal continuation 等也放在 `user/message`，唯一区分是 `source.kind`。因此用户只输入 `/very-long-skill` 或一条注入快照，也会达到 `substantiveMinUserChars`（默认200）并被 `advanceReview` 判为实质回合（`domain/review/model.ts:244-249`）。
- **影响**：自动复核 cadence 被系统注入文本而非真实人类输入驱动，可能频繁触发会写记忆/技能的 aux 复核，消耗模型预算并产生不必要变更；与文档“用户文本 ≥200 字符”的判定不一致。
- **建议修复**：`userChars` 只统计 `source.kind === 'user'` 的消息；skill-invocation 可单独置 `skillSignal=true`（不按正文长度计用户输入）。用于 aux 上下文的 messages 可另存但不要参与 substantive 字数。补合成 source 不计数的单测。
- **置信度**：已确认（平台事件语义明确）。

### F08（P2）空支撑文件的平台 `read` 结果永远无法通过 hash 提取，导致已有空支撑文件永远拿不到读证据

- **位置**：`packages/evolution/src/platform/tool-evidence.ts:197-205`；平台真实输出 `overlay/packages/fs/tool-fs/src/read-render.ts:172-189`、`:140-158`（`meta` 始终由 read 的 `presentationMeta` 产生）。
- **机制/代码证据**：`supportReadCandidates` 对 `meta` 分支构造 `footer = "\n\n(End of file - total N lines)\n</content>"` 并要求 `resultText.replace(/\s+$/,'').endsWith(footer)`。非空文件确为 `<content>\n1: ...\n\n(End...)\n</content>`；但空文件 `formatReadOutput` 的 `body` 直接是 `(End of file - total 0 lines)`，整体是 `<content>\n(End of file - total 0 lines)\n</content>`，在 `(End` 前只有一个换行，不等于带两个换行的 `footer`。于是返回 `{path, candidates:[]}`（202-205 行），不会核对 hash、不会 `recordEvidence`/`bumpSupportRead`。没有 `meta` 的通用 envelope 分支（208-212）反而能处理空文件，说明是 meta 分支的前缀判断错误。真实平台 `read` 总是附带 `meta`（`read.ts:144-156`）。
- **影响**：模型用平台 `read` 读取已存在的空 `references/*.md` 等支撑文件时，不会写入 `support:<id>:<rel>` 证据；之后 `skill_manage write_file/patch/remove_file` 对该空文件的授权会一直报 `READ_REQUIRED`，形成无法通过正常读工具解除的写入死锁（须换非平台原始工具/清理重建文件）。同时 usage support 计数缺失。
- **建议修复**：footer 校验改成针对从 `<content>\n` 之后 body 的尾缀匹配（如 `/(?:^|\n\n)\(End of file - total (\d+) lines\)\n<\/content>$/`，允许空 body 直接以 footer 开始），并继续依赖 `readWindowCandidates` 的 offset/连续行校验。用真实 `formatReadOutput` 生成的空文件/单行/无尾换行/CRLF 结果 + `presentationMeta` 做表驱动测试。
- **置信度**：已确认。

### F09（P2）`/evolution skills refresh` 丢弃 `syncExternal().busy`，等待锁超时后仍打印“已刷新”成功和全 0 报告

- **位置**：`packages/evolution/src/rows/runtime.ts:133-140`；`packages/evolution/src/platform/commands.ts:468-470`；底层 `packages/evolution/src/change/vault-home.ts:156-165`、`:188-193`。
- **机制/代码证据**：`home.syncExternal({scope:'all',mode:'hash',waitMs:15000})` 在锁等待到 `HOME_BUSY` 时**捕获并返回** `{imported:[],deleted:[],repaired:[],issues:[],skipped:[],busy:true,rev}`（vault-home 188-193）。`refreshSkills` 的返回类型只有 `{imported,deleted,issues,rev}`，直接取数组长度，完全忽略 `busy`；命令无条件 `ok("已刷新：...")`。因此另写者持锁超过15s，或 `Vault` 的 `HOME_BUSY` 分支触发时，用户得到成功外观的“imported=0 deleted=0 issues=0”。（此外该函数里 135-137 的 `refresh/invalidate` 钩子见 F13，是死兼容分支。）
- **影响**：外部直接编辑技能/记忆后，运维执行显式 refresh 以为已导入，实际未同步；随后读取/provider 仍看到旧 DB、写操作可能报 STALE，且无任何 busy 提示，误导排障。
- **建议修复**：让 `ApiDeps.refreshSkills` 返回 `busy?: boolean`（以及 skipped/issues 详情），`runEvolutionCommand` 在 busy 时返回 typed `HOME_BUSY`/明确“同步被占用未完成，请重试”，而不是成功；`syncExternal` 的 issues 契约也应统一（当前 VaultHome 固定返回 `[]`，需要 vault owner 复核是否丢失 reconcile issue）。加锁占用/超时命令级测试。
- **置信度**：已确认（busy 字段路径）。

### F10（P2）`HealthRowsData.scan` 契约类型排除了真实返回的 `partial` 和字段，文档也与运行时/客户端互相矛盾

- **位置**：`packages/evolution/src/shared/contract.ts:77`；`packages/evolution/src/platform/routes.ts:311-334`；真实生成方 `packages/evolution/src/domain/skills/health/health.ts:305-312`；使用方 `packages/evolution/src/client/views/health.ts:230-231`；文档 `docs/features.md:85`、`docs/commands.md:122`。
- **机制/代码证据**：契约 `HealthRowsData` 声明 `scan: { status: 'complete' | 'unavailable' }`，无 `partial`、`unreadable/supportUnknown/supportIncomplete/truncated/reasons`。但 `querySkillHealthRows` 把 `health.assessHealth().scan` 原样 `toJsonValue` 返回，真实 `HealthService.assessHealth()` 在 unreadable、support 内容不可读、未知 support 列表、截断等任何不完整情况下返回 `status:'partial'` 并带上述字段。routes 用 `as HealthRowsData['scan']` 强转掩盖类型不匹配（334 行）；客户端自己用宽松局部类型处理 partial，并显示 warn 徽标。文档 `features.md:85` 写“scan.status 只报 complete”，`commands.md:122` 写 `{status:'complete'}`，均与代码/测试/客户端相反。
- **影响**：共享 DTO 对本仓/外部调用方错误，严格按契约编写的消费者只处理 complete/unavailable 时会把 partial 误判为 unavailable/else，丢失“不可读/截断”原因；API 文档无法据以正确集成，类型检查也抓不到。
- **建议修复**：在 shared contract 定义并导出完整的 `HealthScan` DTO（`status:'complete'|'partial'|'unavailable'`, `unreadable:string[]`, `supportUnknown:string[]`, `supportIncomplete:string[]`, `truncated:boolean`, `reasons:string[]`），routes 直接返回不再强转；更新两处文档与测试。fallback `{status:'unknown'}` 不应再通过强转伪装成契约允许值（建议用 `unavailable` 或扩联合）。
- **置信度**：已确认。

### F11（P2）curator/merge 在 row `apply` 时一次性快照可选 `llm` 服务，late provide 或 HMR 替换后永久使用 undefined/旧实例

- **位置**：`packages/evolution/src/rows/curator.ts:38-39`；`packages/evolution/src/rows/merge.ts:39-42`；适配器闭包 `packages/evolution/src/platform/curator-model.ts:27-31`、`:48-55`。同型装配期快照还见于 `rows/review.ts:80`、`rows/curator.ts:41`、`rows/merge.ts:21` 调用的 `createPlatformSubagentJobPort`（`jobs/subagent-jobs.ts:43-45` 在创建时读取 `agents/subagents`）。
- **机制/代码证据**：rows 的 `inject` 只有 `evolution`，`apply` 直接 `ctx.get('llm')` 一次并把值传给 `createCuratorModelPort`/`createMergeAuxModelPort`；返回的端口捕获 `service` 对象。若 row 启动时 `llm` 尚未 ACTIVE（Cordis `ctx.get` 只返回当前 ACTIVE impl，见 `overlay/vendor/cordis/src/reflect.ts:280-289`），适配器永久为 undefined，之后 `llm` 被提供也不会恢复；若 HMR 替换 `llm` 服务实例，旧闭包仍持旧实例，不随 Cordis 失效切换。同仓库已有正确的“每次调用晚解析”模式（`skill-authoring.ts:288-294` 的 userQuestions/agents、`review.ts:125-127` 每次 deliver `ctx.get('llm')`、`commands.ts:399` condense 每次取 llm），说明这里是不一致而非必要限制。
- **影响**：curator `llmReview` 与 merge AuxModel 二次复核在服务装配顺序变化/晚提供/热重载后一直报不可用或调用已卸载的旧适配器，直到重启对应 row；人工 `/evolution condense` 可能 meanwhile 正常，造成同一 LLM 能力入口行为不一致。可选 subagent 作业端口同理，会出现“平台已有 subagent 仍 JOB_UNAVAILABLE”。
- **建议修复**：可选依赖不要按值冻结：传 `() => ctx.get('llm')` 访问器（或使用 `ctx.inject(['llm'], scope => …)` 维护可替换端口），`complete()`/`next()` 调用时解析当前 ACTIVE 实例并在缺失时返回/抛出 typed 不可用；`createPlatformSubagentJobPort` 改为运行时 lookup。加晚提供/HMR 替换测试。
- **置信度**：高（代码事实确定；实际触发依赖装配/HMR 次序）。

### F12（P2）路由/命令把手动注册的清理函数困在 effect 回调局部变量：第二个注册失败时第一个泄漏，异步 disposer 也未等待

- **位置**：`packages/evolution/src/platform/routes.ts:599-611`（尤其 603-610）；`packages/evolution/src/platform/commands.ts:562-576`（尤其 565-575）；Cordis 语义 `overlay/vendor/cordis/src/fiber.ts:446-477`、`:549-565`。
- **机制/代码证据**：两侧都在 `scope.effect(() => { const disposers=[]; for (...) { const dispose=registry.register(...); if(fn) disposers.push(dispose); } ... return () => { for (const dispose of disposers) ... } })` 中手动收集 disposers。Cordis `effect(execute)` 只自动收集 `execute` 返回/生成器 yield 的 disposer；若循环中途某次 `register` 抛出（如已有同名 `/api/evolution/v1/command`，或 `/graph` 冲突），整个回调在 `return` 之前异常退出，之前已经成功的清理函数只存在局部数组里随栈丢失；`fiber.ts:551-565` 的失败清理只会跑 runner 已收集的 disposers（此时为空），所以已成功注册的 `/query` 或 `/evolution` 残留且不属当前 scope。另 `routes.ts:610` 的 `void dispose()` 把 platform 声明的 `() => Promise<void>` disposer 当 fire-and-forget 且 cleanup 返回 void，Cordis 不会等待异步移除完成；若被调 disposer reject 会成为未处理拒绝。
- **影响**：常见于 HMR/替换或另一个插件已占一个路径/命令的部分失败场景：row 加载报错，但一半路由/命令继续对外可用且从未被其 owner 释放，后续重试持续 duplicate；卸载/热重载存在与异步清理的竞态。与常驻文档“dispose 随行/热重载安全”不一致。
- **建议修复**：用 Cordis 生成器 effect 每注册一个就 `yield` 其 disposer（或对每次注册单独 `scope.effect(() => registry.register(...))`），确保立即进入 owner 的收集与失败回滚；不要手动 `void` 异步 disposer，cleanup 返回 `() => Promise.all(...)`/顺序 await。同步命令 disposer 也应由 effect 嵌套拥有。加“第一注册成功、第二注册抛错后第一已不存在”和异步 dispose 的测试。
- **置信度**：已确认（代码路径与 Cordis 实现核对）。

### F13（P3）已退役 `platform/lock.ts` 和 runtime 刷新钩子是死代码，只被测试或自身维持

- **位置**：`packages/evolution/src/platform/lock.ts:1-81`；`packages/evolution/src/rows/runtime.ts:131-140`。
- **机制/代码证据**：整个 `src` 中没有任何生产文件导入 `createPlatformLockPort`/`lockPathFor`，只有 `tests/platform/lock.test.ts` 引用；当前写锁直接走 `createNodeVaultIo().withLock` → `@deepseek-ai/dsh-atomic-write.withFileLock`（`rows/runtime.ts:58`、`platform/node-io.ts:109-121`），`kernel/lock.ts` 仅是接口说明。该 81 行模块还复制了一套 `LockContentionError`/`LockReleaseError`/own-PID stale repair 语义，与实际 Vault 锁路径不同，极易误导维护者以为运行时在使用它。另 `refreshSkills` 对 `evolutionSearch`/`evolutionSkills` 调用的 `refresh`/`invalidate` 方法在当前 `SkillSearchService`/`SkillService` 中都不存在（grep 两者均无定义），随后 `emit('evolution/skills-refresh')` 在整个 src 中无监听者；只有 best-effort 注释。提供者缓存失效当前依赖 `RevisionWatcher`/自身 contentRevision。
- **影响**：技术债/认知负担：删除旧锁或修锁边界时可能改错模块；测试维持已无生产消费者的安全关键逻辑；刷新代码看起来在做缓存失效但实际两处调用恒 no-op。无直接功能错误（F09 的 busy 除外）。
- **建议修复**：删除未引用的 `platform/lock.ts` 及对应旧审批/锁测试，或若确需该端口则让 Vault 真实复用唯一实现；删除 runtime 不存在的方法调用和无监听事件，直接依赖 home A 类提交订阅/RevisionWatcher，或在接口/测试中真正实现并断言失效效果。
- **置信度**：已确认。

### F14（P3）命令解析先把整行空白折叠成单空格，破坏引号内标题/多行文本

- **位置**：`packages/evolution/src/platform/commands.ts:270-275`、`:63-75`；相关解析说明 `docs/commands.md:36-40`。
- **机制/代码证据**：`runEvolutionCommand` 在执行 `parseEvolutionLine` 之前做 `rawInput.trim().replace(/\s+/g,' ')`。随后 tokenizer 虽支持双引号把一段文本合成一个 token，但输入到它的引号内连续空格/制表符/换行已被折叠。如技能有 `## A  B`（两个空格）时 `/evolution offload demo --heading "A  B"` 实际收到 heading `A  B` 变为 `A B`，restructure 无法匹配；`/evolution learn` 等自由文本丢失换行和排版。文档说双引号保留标题文本，仅不保留引号。
- **影响**：边界但可复现的命令行为错误，用户无法用 `/evolution offload` 处理含连续空白/换行的标题或保留 `/evolution learn` 请求原文；普通单空格标题不受影响。
- **建议修复**：只做 `rawInput.trim()`（或按 token 归一化未加引号空白），保留引号内字符；tokenizer 可返回带引号区间并自行 trim 首尾，增加 `--heading "A  B"`、换行 quoted request 测试。
- **置信度**：已确认。

---

## 4. 高概率/待验证风险

1. **runtime 卸载顺序可能在命令/路由仍注册时先关闭 home（待真机 HMR/组合测试验证）**。`rows/runtime.ts:146-148` 先调用 `registerCommands`/`registerEvolutionRoutes`（内部创建依赖 `commands`/`connection` 的子 fiber，父 fiber effect 先登记），最后才登记 `ctx.effect(() => () => { void home.close() })`；Cordis `_unload` 逆序执行 disposers，且 `provide('evolution')` 的 dependent 释放等待只覆盖明确 inject `evolution` 的 rows，不覆盖只 inject `commands/connection` 的子 fiber。静态顺序显示 close effect 更早执行、且 cleanup 没有 await `home.close()`。若命令/路由清理仍在途或平台仍派发请求，可能访问已关闭 Vault 得 `HOME_CLOSED`，或重载时新 runtime 注册路由与尚未移除的旧路由冲突（与 F12 叠加）。建议用一次真实 Cordis/Loader 卸载-重载测试验证，并让 runtime 在 effect 生成器最初 `yield` home close，确保最后清理。
2. **同一 session 的 `deliver` 并发没有串行化（待并发测试验证）**。`rows/review.ts:209-219` 每次 `turn/end` 启动 `void deliver(...)` 而不排队；在第一个 `review.turnEnd()` 的异步 `home.state` 写完成前，快速连续的下一回合可同时进入 `turnEnd`。`domain/review/service.ts:244-266` 的 `#persist` CAS 重试只更新 `expect` 不重算 `next`，可能用旧快照覆盖另一个边界的计数/债务。当前正常用户等待模型响应时重叠概率低，自动化/快速结束回合可放大；应按 session 串行化并加并发 turnEnd 测试（domain owner 可复核 #persist）。
3. **同型 LLM finish 协议误用还在 `packages/evolution/src/jobs/review-aux.ts:144`**：`if (chunk.type === 'finish' && chunk.reason === 'error')` 同样是字符串比较，真实真实对象永远不成立。自动 aux 复核的模型错误/取消/截断可能被当作空/部分模型轮次继续到预算耗尽，影响 review 结论与通知模式；该文件属 jobs 审计域，未计入本报告 findings，建议 lead 转交/合并修复（应与 F01 共用正确适配器）。

## 5. 技术债 / 重复实现 / 架构建议

- **结构化平台端口仍为手写“结构复制”，已多次漂移**：`curator-model.ts`/`jobs/review-aux.ts` 的 `StreamChunk.reason?: string`、`shared/contract.ts` 的 HealthRowsData、`rows/review.ts` 的 ReviewAgentLike 等都与真实源码不一致，而仓库 gate 禁止 value import 平台包时类型也可通过独立 contract/type-only 验证。建议为 `@deepseek-ai/dsh-llm` 的 `StreamChunk`/`FinishReason`、skill provider、session event、read result 等建立共享的窄端口类型或从平台 `.d.ts` 生成/断言的结构类型，并在测试中用真实字段（对象 reason、partial scan）而不是手写简化桩；或允许平台类型 import 的 type-only 白名单。
- **LLM 调用有三套重复实现**：`platform/curator-model.ts`、`jobs/review-aux.ts:101-147`、`platform/merge-aux.ts` 都自己遍历 `stream()`、抽 text/tool deltas、判断 finish；F01 与风险3同源。应抽取一个辅助调用核心（仅在 platform/jobs 边界，domain 用接口）：负责信号合并、超时、终止原因、部分输出拒绝、usage/错误规范化，然后 curator/merge/review 共用。
- **Review 的“事件采集/账务/执行/通知”耦合在 rows listener 中且是 fire-and-forget**：`rows/review.ts` 同时负责累积、turnEnd、构造 boundary、适配 agent/model、执行、通知；结果导致 F02/F03/F05/F06/F07 这些可独立测试的状态机缺陷。建议把 turn 账务移入 ReviewService/一个事件适配器：事件账务始终完成并串行；DeliveryPlan 原样回传 `{trigger,kind,boundarySeq}`；执行/通知作为可重试、可回滚的独立任务，失败统一走 ack/rollback。对无端口、模型失败、取消、新回合并发分别做单测和真实 Session 事件集成测试。
- **Config 承诺与 wiring 用单一 manifest 驱动**：`shared/capabilities.ts` 写了 defaults 但 runtime/UI 没有消费；建议生成或校验每个配置键的读取者/注册时机，尤其 boolean kill switch 与需要重注册的 `learningGraph.enabled`。文档测试可断言 docs 表格中的默认值/消费者。
- **生命周期注册统一用 Cordis 原生收集**：见 F12。新代码避免手写 `disposers[]` + `void dispose()`；可选服务统一“每次调用时 `ctx.get`/`ctx.inject` 订阅”模式（见 F11）。
- **清理过时兼容面**：F13 的 `platform/lock.ts`、runtime `refresh/invalidate` 死调用、`commands.ts:282` 还引用不存在的 `migrate.state` id、`rows/skill-authoring.ts:3` 仍写“13 actions”（实际14）等旧注释/分支应随 DCR-12 清理，避免后续修复投错位置。

## 6. 文档与行为矛盾补充（不另计 finding）

- `docs/features.md:142` 写 `review.analyze()`“经 `evolutionReview.analyze`，服务层”；实际 `rows/review.ts:96-103` 提供给 `evolutionReview` 的对象只有 `row/status/view/runDeep/isReviewSession`，无 `analyze`。`ReviewService.analyze()` 存在但未暴露到该服务名（本仓消费方也无调用，属于文档/API 面不一致，P3 级；若外部/诊断依赖该名字会 undefined）。
- `docs/configuration.md:296` 写“关闭整组命令操作面（29 声明）”，实际命令表为 25 项（`commands.ts:27-54`）；文档 stale 计数。`docs/features.md:85`/`commands.md:122` 的 health scan 仅 complete 与 F10 实际相反。
- `docs/configuration.md:289` 已明确 merge skipped/run/pair timeout 当前仅读取上报；`:308` 明确 `review.threat.enabled/maxScanChars` 未读取；`:312`/`:329` 明确 archiveRetention/skillVersionKeep 无 runtime 读取者；这些按既定限制未计为缺陷。

## 7. 明确核实未发现问题的清单

- **Cordis `provide/get/inject` 基本用法**：`ctx.provide(name,value)` 返回自动挂到当前 fiber effect 的 disposer（`overlay/vendor/cordis/src/reflect.ts:324-359`），rows 忽略返回值不会导致 service 不回收；`ctx.get(name)` 只读 ACTIVE impl 且缺服务返回 undefined（同文件 280-289），`safeGet` 的 try/catch 防御成立；`ctx.inject(deps, cb)` 确实创建 owner 绑定的子 plugin fiber（`registry.ts:300-302`），rows 中 `scope.inject` 的注册随 row 释放思路正确，问题仅在 F11 的快照、F12 的手动清理。
- **工具注册与调用**：`tools.register` 返回 disposer；`isConcurrencySafe` 可选，省略时工具调度按 exclusive（`core/tools/src/pipeline.ts:173-174` 及 tests），因此 `skill_search` 未声明不会误并行；`registerToolSafely` 用 `scope.effect(() => dispose)` 让 Cordis 收集返回 disposer 的写法正确；工具参数/输出 schema 字段与本地 handlers 基本一致，未发现新的平台字段大小写错配。
- **`platform/skill-provider.ts`**：`registerProvider(create(control))`、control.signal/invalidate、candidate 的 provider/source/rank/locator/path/resourceBase 与 `overlay/packages/skill/skill/src/index.ts:268-303`、`411-449`、`732-763` 对齐；rank 390 低于文件系统 user-dsh 400（ascending rank wins，`compareIndexedCandidates`），重复优先级正确；list 的 `{candidates,complete}` 合法；`syncExternal.maxItems` 超限时 VaultHome 将余项放入 `skipped`（`change/vault-home.ts:160-163`），provider 因 `skipped>0` 置 `complete:false`，未发现缓存不完整当完整的问题；事件/异常回退当前 DB 行且记诊断符合设计。
- **`platform/revision-watcher.ts`**：timer unref、clamp 250–2000ms、指数退避上限、连续失败 pause、`dispose` 清 timer 并调用 unsubscribe（`VaultHome.subscribe` 返回 unsubscribe，`change/vault-home.ts:145-148`），A 类事件才失效、首 tick 基线不误失效；未发现泄漏或错误失效。
- **`platform/confirm.ts`**：`userQuestions.ask` 的 questions/options/id/selected 返回形态、CALLER_NOT_LIVE 重试 live agent、ASK_ABORTED/CANCELLED/TIMED_OUT→declined、NO_PROVIDER/DELEGATED_CALLER/PROVIDER_ERROR→unavailable、自管 timeout race 并 abort 对应 signal 与 `overlay/packages/interaction/user-questions/src/index.ts:315-390` 基本一致；未发现伪造同意或 timer 泄漏（`finally` cancel，`possible unhandled rejection` 被 Promise.race 的 rejection handler 吸收）。
- **`platform/tool-events.ts`**：native `tool/call`/`tool/result`（`source.callId`/`toolCallId`）、PTC `ptc-dispatch-start`/`ptc-dispatch` 的 `subCallId/rootCallId/parentCallId/name/arguments/isError/content/meta`、`skill-invocation` 的 source.name/form/content envelope 与 overlay Session/ptc/types、tool-skill 实际字段一致；settled 重放只会返回一次，record/settled 表有界；`attachToolEvents` 先 effect 注册后有 fallback，正常挂载清理由 `ctx.on` 实现。
- **`platform/home-paths.ts`**：`profileContext.home`+`configEditor.entries()` 源正确，`configEditor` 自身 `static inject=['loader','profileContext']` 保证 runtime 只 inject configEditor 可取到 profileContext；realpath/lenient canonical 化、homeDir/reserved/保留根/stage/backup 祖先与重叠检查、Windows 大小写/设备名/尾点检查完整，未发现直接路径绕过；无效配置 fail-closed typed `HOME_ROOT_UNRESOLVED` 与文档一致。
- **`platform/node-io.ts`/`io.ts`**：SQLite WAL+synchronous=FULL+busy_timeout、原子写、rename/mkdir、symlink-aware listTree、`withLock` FILE_LOCK_TIMEOUT→HOME_BUSY 映射、VACUUM INTO 参数化及回退转义均与当前 Vault 用法匹配；`platform/lock.ts` 的问题是其为完全未用重复实现（F13），不是 node-io 失败。
- **`platform/routes.ts` 传输/provider 基础**：两条 exact POST、`requestBody:'streaming'`、64KiB content-length 预检+流累计+cancel、非POST/非法JSON/数组 params 的 400/413/405 路径、响应 content-type/no-store、owner-only 由平台承担，与 `client/connection/src/rpc.ts:146-173`、`rpc-host.ts:143-167` 对齐；`approval.pending --status all` 只返回 pending 且包含过期行是 `tests/platform/routes.test.ts:380-392` 明确的语义（expired 仅 UI 标记，不混终态历史），不算 bug；`approval.approve` 在真实 `VaultHome.decide` 下非成功路径是抛 typed PROPOSAL_EXPIRED/STALE，不返回假 applied。
- **Routes 的 skill 历史/审批/健康读取**：存活技能 `skills.detail` 强制 `state:'active'` 自愈 usage 镜像、archive detail/list、history diff 公共首尾裁剪、预览 50 文件/20k grapheme 限制与 contract 对齐；`queryHistoryDiff` 对 against 内容缺失用空串降级是可选边界（未计缺陷）；health fallback 一次 `assessHealth` 避免二次全扫与 `tests/platform/routes.test.ts:587-598` 一致，除 F10 类型外未发现返回结构问题。
- **配置 schema**：7 个导出 Config 的 row 与 `platform/config-schema.ts` 对齐，44 个 E3 字段均有 `.volatile()`（测试 `tests/rows/config-schema.test.ts` 交叉检查），`reviewNotice` 的 legacy boolean 联合与默认 `errors` 已按 0.71.1 修复，`liveConfigPort` 从 `configEditor.entries().options.config` 实时读取的取舍与 Settings 的 user 层写回配合成立；未发现 schema 校验拒绝合法 legacy 值或默认值明显不一致（除 F04 的 runtime 无 schema/无读取）。
