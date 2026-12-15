# 05 · 根因事实核对（方案 vs 代码）

评审员：Agent Team 评审员（plan-root2）  
日期：2026-12-14  
性质：只读核对。唯一写入为本文件；未改任何方案文档、代码、配置、tag。  
用户新决定（本轮的判据）：**方案不分多个版本，一次性到位；不考虑工作量/排期**。凡“先 A 后 B”“先降级后替换”“spike 后再定”“保留窗口期”均按不符合处理。

## 0. 阅读基准与判定口径

| 记号 | 绝对路径 |
|---|---|
| [插件] | `D:\dsh\dsh-evolution-mirror`（0.67.0，平台线 0.2.2-rc.5） |
| [平台] | `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`（0.3.0-rc.1） |
| 方案 | 同目录 `00-执行摘要.md`、`03-适配方案与工作量.md`、`05-宏观重构设计-平台原生.md`、`06-功能与代码迁移矩阵.md` |

行号均为当前文件实际行号。判定三态：

- **正确**：断言与代码一致（含“条件已写明”）。
- **错误**：断言与代码相反，或按该断言实施会得到与描述不同的行为。
- **未证实**：代码里没有对应事实，或方案自己标了“待 spike/待验证”，不能作为已成立前提。

级别：**P0** = 直接阻断“一次性迁移”或按此实施会产出错误发布；**P1** = 方向/机制错误，实施会走错位置或漏掉已支持能力；**P2** = 表述、命名、条件未写全，需同批修正。

方法：`read`/`grep` 逐文件读源码；`pwsh` 只做只读列举与 `Select-String`（无构建、无启动、无写盘）。因此本报告的“代码事实”是**源码级证据**；运行时证据引用现有 [插件] `docs/.../04-验证记录.md` 的读数（该文件已记录 0.3 未打补丁时 `evolution-review` 导入失败：`04-验证记录.md:100`）。

---

## 1. 结论

1. **对用户新决定：不符合。** 00/03/05/06 仍以“0.68.0 兼容发布 + 0.69+ 宏观重构”为骨架（`00:21-22`、`03:1-3`、`03:11`、`03:33`、`05:1-3`、`05:235-248`、`06:5`、`06:194-202`），并按版本切分验收与回滚（`05:239`“每个阶段独立验收”、`05:248`“0.68.0 已先恢复…0.69 按阶段发布/回滚”、`05:267`“不做大爆炸”）。这不是措辞问题，是方案骨架与用户决定相反。
2. **存在隐含双实现（时间维度）**：`03:66` 明确写“0.68 保留现有 dynamic restricted preset + 父 Agent tools.execute allowlist 过滤的路径…0.69 再用 `ctx.ptcRuntime` 正式替换伪 child”；`03:70` 又把同一能力拆成“追加 2–4 人日”。同一 review PTC 通道要先后存在两套实现，与“一次迁移”直接冲突。
3. **代码事实层面，review/provider/存储/jobs/subagent/React19 的多数断言成立**，但有 5 处会误导实施：
   - `03:66` 的“0.68 保留现有 PTC 回退路径”在 0.3 **不成立**（平台已删 `tools.resolve`、`tools.register(…, { when })`、`Session.create`/`sessions.create`），且“降级为非 PTC review”对 ptcOnly 父**不可执行**（允许工具集为空，native 通道直接判失败）。**P0**
   - `05:135`/`06:78` 把 review PTC 的 allowlist 归因给 **dynamic restricted preset**，实际是 `filterToolSet` + 固定允许名单；restricted preset 用于**另一条** subagent 通道（maintenance/merge/governance）。**P1**
   - `05:135`/`06:79` 的 `ctx.ptcRuntime.run({program, bindings, ...})` **形状错误**：平台 API 是 `resolve(request) → run(spec)`，`run` 只收已解析 spec（必需 `cwd`/`timeoutMs`）。**P1**
   - `05/06` 通篇**没有提 `reviewMode: 'inject'`**，而该模式是插件 `delivery.ts` 记的 2026-12-08 产品决定（保留的兼容投递行），一次迁移若只按 `05:5.5` 重写 PTC/aux 侧，会把它当成可删分支。**P1**
   - `05:32`/`05:176` 说 `cordisInspect` 在 “headless/SDK/ACP 可能没有”；0.3 的 **sdk-app bundle 装配了 cordis-host-runner**（`[平台] packages/bundle/sdk-app/cordis.patch.yml:119`），把 SDK 列进“可能没有”与代码相反。**P2**
4. 文档还留有大量**延后决策/保留窗口**（`05:74`、`05:79`、`05:227`、`05:241`、`06:1`“逐项验证”、`06:113`“若 Typert spike 通过再迁”、`05:13`“spike 通过后删”），这些在“一次到位”判据下不合格，应改为本次发布内的**唯一决策 + 单次切换**。

---

## 2. 用户新决定核对：双阶段与隐含双实现

| # | 方案断言 | 位置 | 代码/事实 | 判定 | 级别 |
|---|---|---|---|---|---|
| D1 | “0.68.0 应是约 2 周的兼容发布…0.69+ 才是宏观重构” | `00:21-22` | 方案骨架本身就是两版本两方案；`03` 是 0.68 保底，`05/06` 是 0.69 目标 | **错误**（与本次决定冲突） | P0 |
| D2 | “本文是最小可发布迁移的保底方案（约 2 周）… 两套方案不能混成‘先打补丁、以后再重构’的双实现” | `03:3` | 同一句承认两套方案，但文件分工就是“补丁版 + 重构版”；且 `03:66-70` 明确“0.68 保留旧路径，0.69 替换” | **错误**（自相矛盾） | P0 |
| D3 | “0.68 保留现有 dynamic restricted preset + 父 Agent `tools.execute` allowlist 过滤的路径；若 ptcOnly 分支无法在新 Session API 下重建，显式降级为非 PTC review 并给出诊断，0.69 再用 `ctx.ptcRuntime` 正式替换伪 child” | `03:66` | 0.3 已删 `tools.resolve`（`[平台] packages/core/tools/src/index.ts:556` 只剩 `execute`；`resolve` 无声明）、`register` 单参（`:168`，无 `when` 选项）、`Session.create`/`sessions.create` 均不存在（`[平台] packages/core/session/src/store.ts:16-89`；`packages/core/session-store/src/index.ts:211,257` 私有构造）。插件 PTC 通道三处全依赖这些（`[插件] packages/evolution-review/src/review-ptc-channel.ts:34,77,174-179,209-212`；`packages/evolution-platform/src/review-child.ts:103,109`）。ptcOnly 定义 = 允许工具集为空（`packages/evolution-review/src/index.ts:1221`），native 通道路径会直接判失败（`index.ts:1318`），**没有“非 PTC review”可降级** | **错误**（旧路径不可保留；降级不可执行） | P0 |
| D4 | “0.69 阶段（每个阶段独立验收；不把 10–14 周压成一次发布）”“0.68.0 已先恢复 0.3 可用，0.69 按阶段发布/回滚” | `05:239,248` | 同一方案同时要求“一次到位”与“按阶段发布”，不能同时成立 | **错误**（与决定冲突） | P0 |
| D5 | “不做大爆炸：0.68 先兼容；0.69 分阶段发布，每阶段可回滚” | `05:267` | 与 `00:21-22`、`03` 同构；按本次决定应当反过来表述为目标 | **错误** | P0 |
| D6 | 推荐顺序“1. 0.68 兼容发布（03）…2. S0 spike…7. S5” | `06:194-202` | 推荐顺序即两版本实施顺序 | **错误** | P0 |
| D7 | “0.68.0 未发布前，0.67.0 仍是 0.2.2-rc.5 的可用版本…适配分支单独 worktree/分支；每个 W 完成后跑对应定向测试，失败只回滚该 W” | `03:108-109` | 这是发布节奏而非代码事实；但“只回滚该 W”与一次性切换的验收/回滚单元冲突 | **未证实/不符合决定** | P0 |
| D8 | “S0 spike（1–2 周，可丢弃）”“S1…S5 阶段” | `05:241-246` | 一次性迁移允许做验证性 spike，但不允许把结果留到下一版本；现文写“可丢弃”“每阶段发布” | **部分正确**（spike 本身可留，阶段发布不可留） | P1 |
| D9 | “物理合并是后续 DCR，不作为 0.69 的硬目标”“由 DCR 决定” | `05:74,79` | 把本次必须定的结构决策延后 | **不符合决定** | P1 |
| D10 | “平台 settings/configForms 能覆盖的表单就删自建 params 卡片；不能覆盖的…保留一个只读/迁移期命令”“自建 params UI…保留命令窗口期” | `05:129,227` | 明确“迁移期/窗口期”双实现 | **不符合决定** | P1 |
| D11 | “手写 HTTP 路由在 Typert spike 通过后删”“Typert Remote 先做最小 spike；通过前继续使用 exact connection.fetch 路由” | `05:13,164,270`；`06:68,113,134` | 保留“spike 前旧路由 + spike 后新路由”的两条运行路径 | **未证实 + 双实现** | P1 |
| D12 | 数据迁移硬规则“旧域保留只读窗口”“双读窗口后删”“保留旧路由直到 Remote spike 通过” | `05:211-218` | 读旧写新的双读窗口是数据语义需要可保留；但“保留旧路由/双实现”不是数据窗口，应单列 | **部分正确** | P2 |
| D13 | “0.68 兼容：…核心命令/技能/记忆/审查可用”作为独立验收条目 | `05:252` | 若只发一个版本，无“0.68 兼容”这个中间验收物 | **错误**（条目结构需重写） | P0 |

**小结**：删除“0.68/0.69 两版本”骨架不是改几句措辞：`03` 与 `05/06` 的文件分工、验收条目、回滚单元、spike 结论都按两阶段写。leader 需要把 03 并入目标版本的单次迁移执行清单，05/06 改成同一版本的**单次切换**，并把所有“窗口期/双读/双路由”限制在数据迁移可回滚所需的范围内（且明确不是运行时代码双路径）。

---

## 3. 逐项代码事实核对

判定列同时给证据行号；引用格式 `[插件]`/`[平台]` + 包内路径。

### 3.1 Review 编排（用户点名项）

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| R1 | review 在冻结边界上执行，按 `boundarySeq` 审冻结前缀（`05:53,134`；`06:78`） | `[插件] packages/evolution-review/src/review-executor.ts:32-40`（ReviewBoundary 含 boundarySeq/turn/header/messages/toolHistory）、`:65-78`（`captureReviewBoundary` 要求 `session.seq === seq` 才冻结）、`:362-391`（请求前缀由 boundary 装配，不回读 live Session）；`packages/evolution-review/src/index.ts:847-852`（边界在消费计数的同一事务内冻结）、`:1256-1263`（启动前再校验 `session.seq !== boundary.boundarySeq` 则放弃并保留债务） | **正确** | — |
| R2 | review 带 single-flight、lease、timeout、usage/trace 账本（`05:134`；`06:78,81`） | `[插件] .../evolution-review/src/index.ts:1085-1116`（kind 单飞 + 准入槽）、`:1201-1216`（`inFlightReview` 持久标记 + `evolutionMutationAuthority.lease.acquire/renew` + timeout 由 `config.reviewTimeoutMs` 定 deadline）、`:1264-1305`（runReview 结果 usage/trace/actions 全量回填）、`:1339-1392`（`evolution/review-completed` 与 `plan-applied` 账本）；执行器侧 `review-executor.ts:236-269`（outcome/actions/usage/trace/cacheMiss）、`:487-513`（finish 必返回累计账本） | **正确** | — |
| R3 | reviewMode `aux` 是默认，且在插件自有辅助循环内跑（`05:5.5` 隐含；参数面见插件） | `[插件] packages/evolution-review/src/index.ts:178`（`reviewMode` 默认 `'aux'`）、`:315-320`（设置接口注释“Run the review in the parent session (inject) or on a subagent”）、`:471-490`（row 值被 policy 覆盖的告示）；`packages/evolution-core/src/policy.ts:116`（policy 默认 aux） | **正确** | — |
| R4 | aux 模式“不写父 Session”（工具帧/审查请求不进父会话） | 原生通道把 `tools.execute({calls, signal, agent})` 用真实父 Agent 执行，但**不传 `log`**，平台 `ToolBatchInput` 的日志由 `log` 触发（`[平台] packages/core/tools/src/registry.ts:52-65`）；PTC 嵌套帧写到 detach 的 child Session（`[插件] packages/evolution-platform/src/review-child.ts:1-13`；`packages/evolution-review/src/review-ptc-channel.ts:1-7`）；`review-tool-channel.ts:24` 明确“must not append to the parent Session” | **正确**（限定为“审查请求/工具帧”；但见 R5） | — |
| R5 | aux 结果只进审计，不进对话（`05:5.5` 未写；插件参数面 `reviewNotice` 注释“aux results are audit-only”） | **与代码不一致**：aux 结束时在 `finally` 里按 `reviewNotice` 投递一条结果通知到父会话（`[插件] .../evolution-review/src/index.ts:1330-1337`；`review-notice.ts:41` 的 `REVIEW_RESULT_SUMMARY = 'self-improvement review'` 是区分提示/通知的唯一字段，`:82-95`）。默认 `reviewNotice=true`（`index.ts:193`） | **错误**（若照参数注释/文档口径实施会丢通知） | P1 |
| R6 | `reviewMode: inject` 兼容（本次点名核对项；`05/06` 未提） | **代码支持且是产品决定**：`[插件] packages/evolution-review/src/delivery.ts:5-20`（“Product decision (SYS-G11-DELIVERY, 2026-12-08): inject STAYS…supported second row of the same plan table”）、`:66-123`（mode×trigger 四行投递表）；`index.ts:1021-1071`（inject 走 `followup`→`inject` 投递父会话并打 review-channel 标记）、`:496-497`（旧“debug-only”警告仍保留）。0.3 仍提供 `Agent.followup/inject`（`[平台] packages/core/agent/src/runtime-types.ts:252,271`）与 `form:'notice'+summary` 的 user 消息（`packages/llm/llm/src/message.ts:121-124`），`MessageSourceMap` 仍可扩展（`:135`）→ **机制兼容** | **未证实/漏项**（方案未记录该兼容面） | P1 |
| R7 | 节奏常量 `reviewSkillInterval=10`、`reviewMemoryInterval=10`、`completionMinToolCalls=20`、substantive 3/200/500（本次点名核对项） | `[插件] packages/evolution-core/src/constants.ts:124-125,133-136`（10/10/20/3/200/500）；`packages/evolution-core/src/policy.ts:102-106`（zod 默认同值）；`packages/evolution-review/src/index.ts:178-195`（Config 默认与 volatile）；`:865-867`（未 mount policy 时用同一常量兜底，注释 V27 G2.4） | **正确** | — |
| R8 | turn 结束才结算审查；`completed` 才走完成通道 | `[插件] .../evolution-review/src/index.ts:840`（`completed = reason.kind === 'completed'`）、`:896-911`（completed 且 aux 才在事务内捕获边界并立即计划节奏投递）、`:1439-1441`（`shouldCompletionReview` 要求 `completed` 且累计工具调用 ≥ 阈值） | **正确** | — |
| R9 | deferred cadence：阈值到期**不在任务中途执行**，债务 latched，会话结束时只 flush 一次 | `[插件] .../evolution-review/src/index.ts:912-924`（`advanced.debt !== null && !completed` → 只记债务 + 一次告警，直接 return）、`:902-910`（completed 分支 `planDelivery(...trigger:'cadence')`，且“same-turn mutual exclusion”注释）、`:781-801`（后台投递成功才消费债务，失败保留） | **正确** | — |
| R10 | 计数清零：在捕获边界的同一事务里清零（不单独重置） | `[插件] .../evolution-review/src/index.ts:868-888`（`resetOnFire:false`；`completed && aux` 时把 `turnsSinceMemory/turnsSinceSkill` 清零、合并 `pendingDebt`、同一回调里 `captureReviewBoundary`）、`:1396-1403`（review 结算后再 `debtBooks.consume` + 持久镜像） | **正确** | — |
| R11 | summary/通知节点：审查结果只有一条唯一通知，且是父会话可见的 `notice` 节点 | `[插件] packages/evolution-review/src/review-notice.ts:22-41`（唯一 producer kind `'evolution-review'` + 结果 summary 判别）、`:109-126`（inserted/claimed/discarded 状态机）、`index.ts:1036-1044`（已有未结通知时不再排第二条）、`:1045-1051`（`createUserMessage` + `source:{kind:'evolution-review',form:'notice',summary}`） | **正确**（“summary 节点”= 这条通知；05/06 未写） | P2（文档漏项） |
| R12 | `reviewWakeInject`/`reviewNotice` 只是开关，不改变审查语义 | `[插件] .../evolution-review/src/index.ts:192-193`（默认 true）、`:1027-1030`（`reviewNotice` 只抑制结果通知，不影响 prompt）、`:1057-1059`（`reviewWakeInject` 决定 followup 还是 inject） | **正确** | — |
| R13 | review 的 PTC allowlist 由“现有 dynamic restricted preset（父 preset + allow 克隆）”保证（`05:135`）；“PTC 回退时伪造 child；dynamic restricted preset 已用于 allowlist”（`06:78`） | **与代码相反**：review PTC 的允许集是硬编码 `AUX_TOOL_ALLOW` + `filterToolSet`（`[插件] packages/evolution-review/src/index.ts:1218-1219`、`review-ptc-channel.ts:40-53,211-213`），**没有** `agentPresets` 调用；`review-child.ts` 用 `createScope` + 子 Session，不 mount preset（`review-child.ts:82-134`）。dynamic restricted preset 在**另一条** subagent 通道：`[插件] packages/evolution-core/src/subagent/kernel.ts:66-70,106-118`（`ensured.presetId` 传给 `startActivation`），使用方是 maintenance/merge/governance（`packages/evolution-maintenance/src/orchestrate.ts:343-347`；`packages/evolution-merge/src/new-child-authoring.ts:91`、`packages/evolution-commands/src/host-commands/governance-commands.ts:49,88`） | **错误** | P1 |
| R14 | `review-child.ts` 属于 `evolution-review`（`06:77` 当前入口列） | 实际路径 `[插件] packages/evolution-platform/src/review-child.ts`（`@module .../evolution-platform/review-child`，见文件头 `:19`）；`evolution-review/src` 无该文件 | **错误**（位置误挂） | P2 |
| R15 | PTC 回退分支的 child Session 是“真实、live、public Session store 创建”（`review-child.ts` 注释）在 0.3 仍成立 | `[插件] packages/evolution-platform/src/review-child.ts:86,103,109` 依赖 `ctx.sessions.create` / `Session.create`；0.3 无这两个 API（见 D3）。`createScope` 仍在（`[平台] packages/core/scope/src/index.ts:137`），但 `sessions` 服务创建路径已改为 `sessionData.create` + `sessions.prepare/enter/announce`（`[平台] packages/core/session-data/src/data.ts:524-535`；`packages/core/session-store/src/index.ts:656-711`；接口 `packages/core/session/src/store.ts:16-89`；`prepare` 由 `packages/core/session-data/src/augment.ts:11-24` 声明，使用需加载该包） | **错误**（0.3 下 PTC 回退不可直接移植） | P0（与 D3 同一根因） |
| R16 | `ctx.ptcRuntime` 可作为 review PTC 的替换点（`05:135`；`06:79`“PTC 用 `ctx.ptcRuntime.run`”） | 服务真实存在：`[平台] packages/ptc-runtime/ptc-runtime/src/index.ts:95-181`（`PtcRuntime` 注册 `ctx.ptcRuntime`，`abstract resolve(request)` + `abstract run(spec)`）；`packages/extensions/cordis-host-runner/src/api-catalog.ts:3929-3931` 也有该服务条目。但 **API 形状**是 `run(resolve(request))`：`PtcRunRequest` 可省 `cwd/timeoutMs`（`types.ts:79-115`），`PtcRunSpec = PtcRunRequest + 必填 cwd/timeoutMs`（`:117-123`），`run` 只收 spec、不替调用方补默认（`index.ts:176-181` 注释“run never supplies a missing directory or deadline”）。`run({program, bindings})` 直接调用属于契约误用 | **部分正确/形状错误** | P1 |

### 3.2 技能目录/SkillProvider

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| S1 | 家族 `SkillProvider` rank 390 shadow 平台 filesystem 的 400（`05:96`；`06:12`；`05:194`） | `[插件] packages/evolution-skill-discovery/src/catalog/index.ts:52-69`（`EVOLUTION_SKILL_RANK = 390`，注释点名 upstream `USER_DSH_RANK = 400` 与“lower rank wins within a layer”，要求每次平台升版复核）；`[平台] packages/skill/skill-filesystem/src/index.ts:59-63`（USER_DSH_RANK=400）；`[平台] packages/skill/skill/src/index.ts:86`（“Lower ranks win duplicate skill names”）、`:833`（rank 升序比较） | **正确**（仅同层重复名；`[平台] packages/skill/skill/src/index.ts:373,453-456` 分层语义） | — |
| S2 | `evolution/skill-mutated` 后同步 `invalidate()`，绕开 watcher 窗口（`05:97,104`；`06:12,15`） | `[插件] packages/evolution-skill-discovery/src/catalog/index.ts:110-119`（“in-band writes invalidate synchronously; out-of-band additions need `/evolution skills refresh`（decision C keeps no filesystem watcher）”）、`:272` 与 `:302-303`（`control?.invalidate()` 在事件/刷新路径同步调用）；平台 provider 控制面 `[平台] packages/skill/skill/src/index.ts:291-295`（`invalidate` 是唯一失效入口）、`:411-420`（`registerProvider` 注册时提供 control） | **正确** | — |
| S3 | 平台 filesystem provider 没有行级 include/exclude/invocation 默认值（`05:35,98`；`06:12,15`） | 平台 `skill-filesystem` 的 `Config` 只有 roots/watch/bundled 等，无 include/exclude 名单（`[平台] packages/skill/skill-filesystem/src/index.ts:79-125`）；invocation 只从 frontmatter 解析（`:1120-1129`）；家族行级过滤是自身 Config（`[插件] catalog/index.ts:38-48,98-100`） | **正确** | — |
| S4 | 平台 `skill-filesystem` 可作为低优先级 provider / 没有家族 provider 时降级（`05:109`） | 0.3 的 **web-app 默认禁用 host `skill-filesystem` 与 `tool-skill` 行**，由 preset 自持（`[平台] packages/bundle/web-app/cordis.patch.yml:639-649` 注释与两次 `- id:` 禁用）。即“可用作低优先级 provider”只在某个 preset 自己 mount 时成立，默认 web 装配不成立；同文档 `05:35` 已写 preset 自持，`05:109` 未写条件 | **部分正确/条件缺失** | P2 |
| S5 | 技能目录/加载仍是“家族 provider + 平台 `ctx.skills`”，不交给平台 skill-filesystem 删 provider（`05:92-109`；`06:13-16`） | `[插件] packages/evolution-skill-discovery/src/catalog/index.ts:89-100`（register 家族 provider）；平台注册表按层/rank 选 winner（`[平台] packages/skill/skill/src/index.ts:411-420,833`）；`fs/observed` 是平台 fs 工具写事件（`[平台] packages/fs/fs/src/index.ts:104`，发射方 `packages/fs/tool-fs/src/mutation-result.ts:21`、`packages/fs/tool-str-replace-editor/src/index.ts:237` 等），platform skill-filesystem 消费它（`packages/skill/skill-filesystem/src/index.ts:170`）；“同步失效只认平台 write/edit 工具”与发射面一致 | **正确** | — |

### 3.3 文件介质 / 沙箱

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| F1 | 家族 home 写入用 `NodeFsPort` + `HomeFence`，不改成 `ctx.fs` 写 `<DSH_HOME>`（`05:55,113,156,200,233`；`06:24-26,178-180`） | 现行实现名是 `nodeEvolutionIo()`（`[插件] packages/evolution-core/src/io.ts:400`）而不是 `NodeFsPort`（该名只在 `packages/archive/dcr85-evolution/src/kernel/node-fs.ts:36` 的归档代码里）；跨进程锁是 `HomeFence`（`packages/evolution-core/src/home-fence.ts:56`）；平台 `withFileLock` 经平台值面转出（`[平台] packages/util/atomic-write/src/index.ts:258`；`[插件] packages/evolution-platform/src/values.ts:14`、`packages/evolution-core/src/authority.ts:24`）；`authority.ts:4-5` 注释明确“跨进程排除是平台 `withFileLock`” | **正确（语义）/P2（命名）** | P2 |
| F2 | `ctx.fs` 受沙箱限制，shipped `fs-sandbox` 默认 `workspace-write`，写 `<DSH_HOME>` 会 `FS_SANDBOX_DENIED`，除非部署加可写根（`05:30,156`；`06:24`） | 拒绝码与模式：`[平台] packages/fs/fs/src/types.ts:209`；`packages/fs/fs-sandbox/src/index.ts:20-24,169-196`（workspace-write 只允许 workspace root/显式 extra root/平台 temp，违反抛 `FS_SANDBOX_DENIED`）；**库默认是 `read-only`**（`packages/sandbox/sandbox-policy/src/index.ts:141`），shipped web/sdk bundle 才把默认覆盖成 `workspace-write`（`[平台] packages/bundle/web-app/cordis.patch.yml:262-265`；`packages/bundle/sdk-app/cordis.patch.yml:32-35`）；可写根是 `additionalWritableRoots`（`sandbox-policy/src/index.ts:107,253`） | **正确（对 shipped profile）/P2（默认值表述不完整）** | P2 |
| F3 | “不删除 `HomeAuthority`/`withFileLock`（它已经是平台锁）” | `withFileLock` 是平台锁（见 F1）；`HomeAuthority` 是**家族实现**（`[插件] packages/evolution-core/src/authority.ts`），不是平台锁。原文把两个名字并称“它已经是平台锁”，读者会误以为 `HomeAuthority` 也是平台能力 | **部分错误（措辞）** | P2 |
| F4 | 平台 `withFileLock` 只有独占锁、平台读取方从不取锁（`05:55` 隐含；`skills` 技能正文有该结论，方案未重复） | 平台 `atomic-write` 注释写“`withFileLock` serializes cross-process”（`[平台] packages/util/atomic-write/src/index.ts:6`），`withFileLock` 是独占文件锁；本报告只核对方案是否把家族锁说成自建 → 方案已纠正（`05:157`），但同句有 F3 措辞问题 | **正确（方向）** | — |

### 3.4 存储 / 运行索引 / jobs

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| T1 | `unit-store` 16 域 MVCC，`storageDomain` 没有跨表事务/树清单（`05:56`；`06:37`） | `[插件] packages/evolution-core/src/store/types.ts:13-30`（恰好 16 个：state/merge/mergeMeta/runs/usage/suppressed/feedback/memory/memoryFile/userFile/discovery/domainMap/projectionJournal/viewSnapshots/reports/jobDebts）；同文件 `:1-10` 注释“readers resolve one commit…without taking a writer lock”（MVCC 语义）；平台 `storageDomain` 的 Known Limitations：单进程可见、无跨表事务/二级索引、无迁移 runner（`[平台] packages/storage/storage-domain/README.md` 的 Known Limitations 节） | **正确** | — |
| T2 | pending/review/curator 已在平台 `storageDomain` 三表，保留不退回 JSON（`05:151,198`；`06:110-114`） | `[插件] packages/evolution-core/src/state/constants.ts:31-32`（`REVIEW_STATE_TABLE='review_state'`、`CURATOR_STATE_TABLE='curator_state'`）、`state/record-contract.ts:20`（`PENDING_TABLE`，三表联合）；实际经 `storageDomainPort` 打开域读写：`state/migrate.ts:96-108`；`[插件] packages/evolution-platform/src/storageDomain.ts:14-17` | **正确**（已有实现，不是新写） | — |
| T3 | `RunRegistry` 是 durable run index（跨交互/重启、owner/orphan/恢复），不能用 jobs 换（`05:52,142-144`；`06:70`） | `[插件] packages/evolution-core/src/run-registry.ts:117-218`（接口/选项）、`:243`（`RUNS_SCHEMA_VERSION = 2`）、`:335`（`newRunRegistry`）；owner TTL/heartbeat 见测试 `tests/run-registry.spec.ts:445-457`；注释与实现都在文件面 | **正确** | — |
| T4 | `ctx.jobs` 是进程内、owner 是 Session 且有 live Agent、settle 默认唤醒模型、unowned 无 fence、不能跨重启（`05:28,142-144`；`06:143`） | `[平台] packages/jobs/jobs/src/index.ts:1-10`（“process-local registry lives in jobs-local”）、`:58-79`（注册生命周期/owner session fencing/start 拒绝无 controller 的 owner）、`:63-64`（“authorization, not secrecy, is the boundary”）；owner 访问按 caller session 校验（`:121-130`）；完成投递默认 `wakeup`（`packages/jobs/tool-jobs/src/index.ts:37-49,72`）；注册表实现是 `jobs-local`（进程内） | **正确** | — |
| T5 | 子代理并发上限默认 8（`05:26`） | `[平台] packages/subagent/subagent/src/index.ts:199-200`（`maxActiveSubagents` 默认 8、volatile；`maxDepth` 默认 1） | **正确** | — |

### 3.5 PTC / preset / 子代理

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| P1 | `subagents.startActivation` 返回 `{childId,result,dispose,...}`，**不返回** child Agent/Context（`05:26`；`06:145`） | `[平台] packages/subagent/subagent/src/types.ts:57-74`（`childId/name/messageId?/result/dispose`，无 Agent/Context 字段）；`:37-54`（ActivationSpec 必填 `provider/label/delivery/signal` 与 `prompt`）；`packages/subagent/subagent/src/index.ts:260-275`（重载/实现）；`:659`（`agentPreset` 能力校验） | **正确（结论）/P2（方案简写丢了必填参数）** | P2 |
| P2 | `spawn` 支持 `agentPreset`，`fork` 拒绝（`05:136,170`；`06:145`） | `[平台] packages/subagent/subagent-spawn-in-process/src/index.ts:35-37`（capabilities `agentPreset: true`）；`packages/subagent/subagent-fork-in-process/src/index.ts:37`（`agentPreset: false`）；服务在 `activation` 前按能力拒绝（`packages/subagent/subagent/src/index.ts:659`，且 `inheritsParentContext` 的 provider 也拒绝 preset） | **正确（需写 provider/能力条件）** | — |
| P3 | 动态 restricted preset 的现有实现（父 document + allow 克隆 + register）可保留（`05:27,169`；`06:144-147`） | `[插件] packages/evolution-core/src/composition/restricted-preset.ts:25-75`（`composedPresetDefinition`：`readDocument(parent)` + 解析 rows + 追加 restrictor 行 + `allow` 非空校验）；`composition/ensure.ts:102-105`（`agentPresets.readDocument` → `restrictedPresetId` → register）；`[平台] packages/preset/agent-preset-registry` 提供 `readDocument/register/resolve/mount/composedPreset`（插件 port 侧 `packages/evolution-platform/src/presets.ts:9-43`） | **正确**（但归属见 R13） | — |
| P4 | 静态 bundle preset 无法预知用户父 preset，不能替代 reviewer/maintainer 的“父+allowlist”（`05:169`） | 与 P3 同源；`preset-ids.ts` 里 reviewer/maintainer/governance 是内部 restricted id（`[插件] packages/evolution-core/src/composition/preset-ids.ts:22-27`），内核按父 composed preset 生成本次 id（`kernel.ts:66-70`） | **正确** | — |
| P5 | 将 fake child 换成 `ctx.ptcRuntime.run`（`05:135`；`06:79-80`；`05:229`） | 服务存在（R16），但 review 要执行“模型写的程序 + review 工具绑定”，需要自己提供 `run_code` 工具定义/绑定并处理 `PtcRunResult.error` 字段（`[平台] packages/ptc-runtime/ptc-runtime/src/types.ts:149-181`：失败是 result 的 `error` 字段，不是 reject；`sandbox-unavailable/abort/timeout` 是并列 kind）。方案把 `structured_output` 作为回执也需按 subagent activation 的 `outputSchema` 能力使用（`[平台] packages/subagent/subagent/src/structured.ts:20`；capabilities `outputSchema` 在 `types.ts:140-146`） | **部分正确（缺少程序/绑定/错误面设计）** | P1 |

### 3.6 客户端 / 传输 / 诊断

| # | 方案断言 | 代码事实 | 判定 | 级别 |
|---|---|---|---|---|
| C1 | 4 个 client 包仍声明 React 18.2/`@types/react` 18.3，平台已切 React 19（`00:15`；`03:72-77`；`05:34,162`；`06:133-135`） | `[插件]` `evolution-client-kit/evolution-merge-ui/evolution-skill-health/evolution-ui` 的 `peerDependencies.react = ^18.2.0`、dev `react ^18.2.0`、`@types/react ~18.3.1`（四包 package.json 实测）；`[平台]` 全部 client 包 `react/react-dom = ^19.3.1`（如 `packages/client/ui-plugin-manager/package.json`） | **正确** | — |
| C2 | `plugins.detail.section` 在 0.3 仍存在，不是破坏项（`00:16,27`；`01:99`；`02:44,173`；`05:34,161,165,172,232`；`06:134-136,158`） | `[平台] packages/client/ui-plugin-manager/src/client/index.ts:156`（slot 声明）、`packages/client/ui-plugin-manager/src/client/slot-contract.ts:198`（slot 契约声明） | **正确** | — |
| C3 | 平台 `api-remotes` 是编译期闭集，第三方不能改；需要自己的 client bundle 调 `ctx.remote.$mount` + 双 face 生成链（`05:33,164`；`06:134`） | `[平台] packages/api/remotes/src/client/index.ts:1-42` 是固定 import 清单（`dsh-client-*` 与平台 remote 包），即闭集装配；`$mount` 在 api-gateway client 暴露（`packages/api/gateway/src/client/index.ts:216`），平台自身客户端插件就是 `ctx.remote.$mount(contribution)`（`packages/api/remote-access/src/client/mount.ts:130`）；生成链在 `packages/typert/*`。**“自挂载第三方 Remote 在 0.3 真实可用”未验证**（方案自己也标 spike：`05:164,241`） | **正确（闭集/入口）/未证实（自挂载可行性）** | P1（一次性迁移必须先给结论，不能留 spike） |
| C4 | `cordisInspect` 主要 web-app 装配；headless/SDK/ACP 可能没有（`00:29`；`05:32,176`；`06:167`） | `[平台] packages/extensions/cordis-host-runner/src/index.ts:24-25,50,157-168`（inspect registry + host providers；服务类 `inspect-registry.ts:80-85` 以 `cordisInspect` 注册）；装配点在 bundle patch：`packages/bundle/web-app/cordis.patch.yml:186-187` **与 `packages/bundle/sdk-app/cordis.patch.yml:119-120` 都装**；`packages/bundle` 下 headless/acp-app/sdk-minimal 无该行 | **部分错误**（SDK 实际有；headless/ACP 没有） | P2 |
| C5 | API catalog 是 `src/` 深导入或安装 `.d.ts`，不是稳定包入口（`05:32,177`；`06:167`） | `[平台] packages/extensions/cordis-host-runner/src/api-catalog.ts:3929-3931`（服务条目）；包 `package.json` exports 为 `.`/`./types`/`./typert`/`./remote`/`./src*`，`src/index.ts` 不导出 api-catalog → “`src` 深导入”成立；**“安装 `.d.ts` 等价可读”未证实**（方案自己写“在证明可读之前保留生成事实”） | **部分正确/未证实** | P1（一次性迁移需定论：生成事实保留还是删） |
| C6 | `sessionPanelActivities` 是 client 服务，注册在 client plugin 的 `ctx.inject`（`05:163`） | 本次未逐行核实该 client 服务（非用户点名项）；方案对该服务的用法均为“展示层”声明 | **未证实** | P2 |

### 3.7 其余平台面断言（快速核对）

| # | 方案断言 | 代码事实 | 判定 |
|---|---|---|---|
| M1 | `Session` 是 type-only；`Session.create`/`sessions.create` 已移除；`readEvents` 改异步（`00:13`；`03:48-54`；`05:22,26`） | `[平台] packages/core/session/src/index.ts` 以 `export type { Session }` 导出；`packages/core/session/src/session.ts:99` `readEvents(...): Promise<...>`；`packages/core/session/src/store.ts:16-89` 无 `create`；运行时类 `Session` 在 `packages/core/session-store/src/index.ts:211`（private constructor，`:257`）。补充：`sessions.prepare` 由 `packages/core/session-data/src/augment.ts:11-24` 声明，调用方必须加载 `@deepseek-ai/dsh-session-data`（`:2-4`），方案未写此前置 | **正确/条件缺失** |
| M2 | `tools.register` 单参，`ToolRegistrationOptions`/`when`/`resolve` 删除；`restrict` 必须 scoped 且只作用继承工具；`guard` 只减少许可（`00:14`；`03:59-68`；`05:25`） | `[平台] packages/core/tools/src/index.ts:163-197`（`register(tool: ToolDefinition): () => void`）、`:271-295`（`restrict` 必须在 scoped ctx、拒绝空 filter、只允许继承工具）、`:556`（`execute(ToolBatchInput)`）、`:583`（`guard`）；`packages/core/tools/src/registry.ts:23`；`ToolDefinition` 字段见 `contracts.ts:57-172`（`output`/`guidance`/`presentCall`/`presentResult`） | **正确** |
| M3 | 平台 commands 是扁平注册/无子命令/help/别名体系，家族 `/evolution` 子命令解析要保留（`05:37,128`；`06:123,125`） | `[平台] packages/interaction/commands/src/index.ts:285,315,328,361`（`register/list/find/execute`）；`packages/interaction/commands/src/types.ts:70-80`（`CommandDescriptor` 仅 name/description/input；`CommandInputDescriptor` 注释明确“handler owns every further grammar decision, including sub-commands”） | **正确** |
| M4 | `approval` 要求 open turn；`userQuestions` 拒绝 subagent 来源（`05:36,148-149`；`06:112,115`） | `[平台] packages/interaction/user-approval/src/index.ts:228-239`（“The request requires an open turn…”）；`packages/interaction/user-questions/src/index.ts:144`（`header.origin === 'subagent'` 拒绝）、`:301-311`（只接受 ordinary Session 的 live agent） | **正确** |
| M5 | `sessionQuery` 搜索依赖 SQLite，平台 web 默认可能禁用全文检索（`05:24`；`06:46-47`） | `[平台] packages/session-query/session-query/src/index.ts:102-203`（`searchSessions/searchEvents/listSessions/readSession`）；web-app 默认 `session-query-sqlite: { path: ':memory:', openAt: never }`（`packages/bundle/web-app/cordis.patch.yml:18-29`，注释“Full-text session search is opt-in”） | **正确** |
| M6 | `signature` 类断言：`tool-fs` 等不在本评审范围 | — | 不评 |

---

## 4. 05/06 的“保留/删除”自相矛盾、已有实现当新写、条件能力当默认

### 4.1 自相矛盾

| # | 矛盾点 | 位置 | 事实/说明 | 级别 |
|---|---|---|---|---|
| X1 | 声明“两套方案不能混成先补丁后重构”，实际就是两版本分工 + `03:66` 的“先保留旧 PTC、0.69 再替换” | `03:3` vs `03:66-70` | 见 D2/D3 | P0 |
| X2 | 声明“不接受的方案：把 review 冻结执行器改成子 Agent 回合”，同时又把 review 的伪 child 换成 `ctx.ptcRuntime.run` | `05:15` vs `05:135` | 二者不真正冲突（ptcRuntime 不是子 Agent 回合），但方案没有写清“执行器保留、只换 PTC 工具通道”，读者会以为要重写执行器 | P2 |
| X3 | 声明“把目录交给 `skill-filesystem` 后删掉家族 provider”不接受，同时写“平台 `skill-filesystem` 可作为低优先级 provider 或作为没有家族 provider 的降级” | `05:15` vs `05:109` | 后者在默认 web 装配不成立（S4）；且与“保留 provider”并列时没有写死唯一组合 | P2 |
| X4 | “保留 `plugins.detail.section`（存在），可设计选择迁移 actions/badge” | `05:161,165,232`；`06:134-136` | “可设计选择”是延后决策；一次性方案应给出保留或迁移的单一结论（平台事实只支持“保留可用”） | P2 |
| X5 | “不删除 `HomeAuthority`/`withFileLock`（它已经是平台锁）” | `05:157` | `withFileLock` 是平台锁，`HomeAuthority` 是家族实现（F3）；两者不能并称 | P2 |
| X6 | “review 结果通道用 `structured_output` 或现有 control”“先 spike 再定” | `05:137`；`06:80` | `structured_output` 只在 subagent activation 的 `outputSchema` 能力下存在（P5）；aux 的 in-process 执行器没有 activation 上下文，不能直接“替代”现有 `review_done` control；方案留了“或/再定”=双实现风险 | P1 |

### 4.2 把已有实现说成新写 / 未区分现状与目标

| # | 位置 | 现状（已有实现） | 问题 | 级别 |
|---|---|---|---|---|
| Y1 | `05:64-70` 四平面目标架构把 `NodeFs/HomeFence、RunRegistry、unit-store、session projections、settings/inspect 的接线` 写成目标 Runtime 面 | 前四者已存在（F1/T3/T1；projections 见 `[插件] packages/evolution-platform/src/projections.ts`），迁移实际是“已经使用/补齐类型”，不是新建 | 文档会让实施者重写已存在层，属于“把已有实现说成新写”的反向误读 | P2 |
| Y2 | `05:151` “pending 记录已在平台 storageDomain 三张表…保留该实现” | 属实（T2） | 不是错误；全文中此类“保留已有实现”的条目应统一标注“已落地/沿用”，避免与“新代码”列混淆 | — |
| Y3 | `06:12` “另有一套 catalog codec/journal/view snapshot” | 属实（[插件] `evolution-skill-discovery/src/{catalog-codec,projection-journal,view-snapshot-store}.ts` 存在） | “删除仅被覆盖部分，逐项验证”是未定决策；一次性方案必须给出删除清单或保留清单，不能“逐项验证”后再定 | P1 |
| Y4 | `05:53,134` 的 frozen-prefix 执行器 | 已存在（R1/R2） | 正确；应明确“保留执行器、只改 PTC 通道与 Session 创建方式”，否则与 D3/R15 的改写范围混淆 | — |
| Y5 | `06:16` 验收“平台原生 `skill` 加载” | 平台 `tool-skill` 在 web-app **host 面禁用**、由 preset 自持（`[平台] web-app/cordis.patch.yml:639-649`） | 若验收隐含“平台默认提供 skill 加载”，条件写错 | P2 |

### 4.3 把平台条件能力当默认

| # | 位置 | 被当默认的能力 | 代码里的真实条件 | 级别 |
|---|---|---|---|---|
| Z1 | `05:32,176`；`06:167` | `cordisInspect` 在 web/headless/SDK 的可用性 | web-app 与 sdk-app 装配，headless/acp-app 未装配（C4） | P2 |
| Z2 | `05:109` | 平台 `skill-filesystem` 可作为降级 provider | web-app 默认禁用 host 行，preset 自持（S4） | P2 |
| Z3 | `05:24`；`06:47` | `sessionQuery` 全文检索 | web-app 默认 `openAt: never`（M5 正确写出了条件；下游矩阵 `06:47` 写“不可用时降级”正确） | — |
| Z4 | `05:25` | `restrict` 可当通用工具收窄 | 必须 scoped 且只作用继承工具（M2）；方案已写对 | — |
| Z5 | `05:26`；`06:79` | `subagents` 可用于 PTC/伪造 child | `startActivation` 需要 provider 能力、`delivery/prompt/signal`；PTC 父历史要可用的 provider 组合（P1/P2）；方案已部分写对（`05:170`） | P2 |
| Z6 | `05:30` | `ctx.fs` 默认 workspace-write | 库默认 read-only，shipped profile 覆盖（F2） | P2 |
| Z7 | `05:35` | 平台 provider “没有行级 invocation 默认值” | 平台 candidate 有 per-skill `invocation`（`[平台] packages/skill/skill/src/index.ts:75,470`），缺的是**行级过滤配置**；措辞需精确 | P2 |
| Z8 | `00:29` | “`skill-filesystem`/`tool-skill` 在 web 由 preset 自持” | 属实（S4） | — |

---

## 5. P0/P1/P2 汇总

### P0（一次性迁移的阻断项；必须先改方案再实施）

1. **`00:21-22`、`03`、`05:235-248`、`06:194-202`**：删除 0.68/0.69 双版本骨架，合成一个目标版本的**单次迁移**；`03` 的 W1–W6 并入同一执行清单，`05 §8` 的 S0–S5 改成同一发布内的**阶段化内部步骤**（不产生版本）。
2. **`03:66-70`**：删除“0.68 保留旧 PTC 路径 + 0.69 替换伪 child”的时序。0.3 已删 `tools.resolve`、`register(when)`、`Session.create`/`sessions.create`（`[平台] packages/core/tools/src/index.ts:556,168`；`[平台] packages/core/session/src/store.ts:16-89`；`[平台] packages/core/session-store/src/index.ts:211,257`），旧路径**不可能保留**；一次性方案必须直接定“review PTC = `ctx.ptcRuntime` + 自建 run_code 绑定/工具”，不再写“降级为非 PTC review”（ptcOnly 父的 native 允许集为空，`[插件] packages/evolution-review/src/index.ts:1221,1318`，无 review 可跑）。
3. **`00:11-16`/`05:252`**：去掉“0.68 兼容可用”中间验收，改成单版本验收：安装无豁免、启动、review aux+inject、PTC、React19、fresh profile 全绿。

### P1（方向/机制错误；同批修正）

1. `05:135`、`06:78`：PTC allowlist 归因错误（R13）。改为“`filterToolSet` + `AUX_TOOL_ALLOW`（`[插件] packages/evolution-review/src/index.ts:1218-1219`、`packages/evolution-review/src/review-ptc-channel.ts:40-53`）；dynamic restricted preset 只属于 subagent 通道（`[插件] packages/evolution-core/src/subagent/kernel.ts:70,112`；使用方 maintenance/merge/governance）”。
2. `05:135`、`06:79`：`ctx.ptcRuntime` 调用形状错误（R16）。改为 `resolve(request) → run(spec)`（`[平台] packages/ptc-runtime/ptc-runtime/src/index.ts:174-181`、`packages/ptc-runtime/ptc-runtime/src/types.ts:117-123`），并补“程序来源、绑定映射、失败 taxonomy（`PtcRunResult.error`）”。
3. `05/06` 缺 `reviewMode: 'inject'` 兼容面（R6）。补一条：inject 是 2026-12-08 产品决定保留的兼容投递行（`[插件] packages/evolution-review/src/delivery.ts:5-20,66-123`），一次迁移必须同时保留 aux 与 inject 两条投递，不得只按 aux 重写。
4. `05:129,227`；`06:1,113`；`05:74,79,241`：清除“迁移期/窗口期/后续 DCR/逐项验证/spike 后再定”作为**运行时双路径**的表述；数据迁移可读旧窗口（`05:211-218`）保留，但运行时代码只允许一条路径。
5. `05:164,270`；`06:113,134`（Typert/Remote）：一次性方案必须先给结论——本次发布是否迁 Remote。若迁，给自挂载最小证明与双 face 构建；若不迁，删掉“spike 后替换”的表述，保留 exact fetch 为终态并写明。
6. `05:137`；`06:80`（`structured_output`）：明确它是 subagent activation 的 `outputSchema` 能力（`[平台] packages/subagent/subagent/src/structured.ts:20`、`packages/subagent/subagent/src/types.ts:140-146`），不能替代 in-process aux 的 `review_done`；一次迁移就定“aux 保留 review_done、subagent review/maintenance 用 outputSchema”，不并行。
7. `05:32,177`（API catalog）：一次迁移需定论“保留 `gen-platform-*` 生成事实”或“改用 API catalog”，不能留“先验证再删”。

### P2（表述/条件/命名；与 P0/P1 同批改文）

1. `06:77`：`review-child.ts` 实际在 `[插件] packages/evolution-platform/src/review-child.ts`，不在 `evolution-review`。
2. `05:55`、`06:16`：`NodeFsPort` 是归档代码旧名；现行实现 `nodeEvolutionIo()`（`[插件] packages/evolution-core/src/io.ts:400`）+ `HomeFence`（`packages/evolution-core/src/home-fence.ts:56`）+ 平台 `withFileLock`。
3. `05:157`：`HomeAuthority` 是家族实现，只有 `withFileLock` 是平台锁。
4. `05:30`：`ctx.fs` 库默认 read-only（`[平台] packages/sandbox/sandbox-policy/src/index.ts:141`），shipped web/sdk 才覆盖 workspace-write（`packages/bundle/web-app/cordis.patch.yml:262-265`、`packages/bundle/sdk-app/cordis.patch.yml:32-35`）；写 home 被 `FS_SANDBOX_DENIED` 的结论仍成立（`packages/fs/fs-sandbox/src/index.ts:169-196`）。
5. `05:32,176`：`cordisInspect` 在 sdk-app 也装配（`[平台] packages/bundle/sdk-app/cordis.patch.yml:119-120`）。
6. `05:109`：平台 `skill-filesystem` “低优先级 provider/降级”需加条件（web-app host 行禁用，`packages/bundle/web-app/cordis.patch.yml:639-649`）。
7. `05:35`：平台 provider 有 per-skill `invocation`（`[平台] packages/skill/skill/src/index.ts:75,470`），缺的是行级过滤配置；改写“没有行级 include/exclude（invocation 由 frontmatter 提供）”。
8. `05:170`、`06:145`：`startActivation` 简写丢必填 `provider/label/delivery/prompt/signal`（`[平台] packages/subagent/subagent/src/types.ts:37-54`）。
9. `05:22,26`：`Session` type-only 指 `@deepseek-ai/dsh-session` 的导出；运行时类在 `[平台] packages/core/session-store/src/index.ts:211`；`sessions.prepare` 需加载 `@deepseek-ai/dsh-session-data`（`packages/core/session-data/src/augment.ts:11-24`）。
10. `00:13`：补“`readEvents` 异步”的具体面（`[平台] packages/core/session/src/session.ts:99`）与 `Session.create` 不存在（`session-store/src/index.ts:257` private constructor）。
11. `06:1` 与 `05:100-109`：“逐项验证后再删”的项（catalog codec/journal/view snapshot）改成具体清单。
12. `05:161,165,232`；`06:134-136`：`plugins.detail.section` 保留为终态或明确迁移；不要“可设计选择”。

---

## 6. 最终判定

**判定：不符合。**

理由（按新决定口径）：

1. 方案骨架仍是“0.68 兼容（03）+ 0.69+ 重构（05/06）”两版本两方案（`00:21-22`、`03:1-3`、`05:1-3,235-248`、`06:5,194-202`），且明写“每阶段独立/按阶段发布/可丢弃”（`05:239-248`）。
2. 存在**时间维度的双实现**：review PTC 先“保留旧路径/降级”（`03:66`），下一版本再“`ctx.ptcRuntime` 替换伪 child”（`05:135,229`）；Typert/params/doctor 等多处同样“先旧后新”（`05:13,129,164,227`；`06:113`）。
3. 即使忽略版本分期，事实层面也有会直接误导实施的错误：旧 PTC 路径在 0.3 不可保留（D3/R15）、PTC allowlist 归因错误（R13）、`ptcRuntime` 调用形状错误（R16）、inject 兼容面漏项（R6）、`cordisInspect` 条件误写（C4）、`startActivation` 形状不全（P1）。这些不是“表述优化”，是会让实施者改错位置或写出跑不起来的 review 通道。

**对已核对项中判为正确的部分**：frozen boundary/父前缀/无 child Session（R1/R4）、常量 10/10/20/3/200/500（R7）、turn/end completed/deferred cadence/计数同事务清零/单飞+lease+timeout+账本（R8-R10）、SkillProvider rank 390/同步 invalidate/行级过滤（S1-S3）、NodeFs+HomeFence+平台 withFileLock 与 `ctx.fs` 沙箱（F1-F2）、unit-store 16 域 vs storageDomain 限制（T1/T2）、RunRegistry vs jobs（T3/T4）、`startActivation` 返回形状与 spawn/fork 的 agentPreset 约束（P1/P2）、React19/`plugins.detail.section`（C1/C2）、Typert `api-remotes` 闭集与 `$mount` 入口（C3）、`tools.register` 单参/`restrict`/`guard`（M2）、commands 扁平（M3）、approval open-turn/userQuestions subagent（M4）、sessionQuery SQLite 条件（M5）。这些不需要推翻，只需按 P2 清单校准措辞与条件，并按 P0/P1 重写方案骨架。

**leader 应改条目（按实施顺序）**：

1. 把 `03`（W1–W6）与 `05 §8`（S0–S5）、`06 §18` 合并为**同一目标版本的一次迁移执行清单**；删除 `00:21-22`、`03:11,33`、`05:1-3,235-248,267`、`06:5,194-202` 中的两版本/双验收表述（P0-1）。
2. 重写 review 方案段（`03:57-70`；`05:132-137`；`06:73-82`）：一次性切到 `resolve→run` 的 `ctx.ptcRuntime`，同时保留 frozen-prefix 执行器、`review_done/review_wait` 语义、`reviewMode` aux+inject 两条投递、单飞/lease/timeout/账本；删除“先降级后替换”（P0-2、P1-1/2/3）。
3. 补齐 Session 创建路径决策（`03:44-55`；`05:22`；`06:7`）：`sessionData.create` + `sessions.prepare/enter/announce`（需加载 `@deepseek-ai/dsh-session-data`）或 `agents.create`，写死一条；PTC 的 detach child Session 是否仍需存在（若改用 ptcRuntime 直接执行，可去掉 child Session）必须给结论（R15/P0-2）。
4. 把“spike/窗口/DCR/逐项验证”改为本次结论：Typert/Remote 迁或不迁（P1-5）、params/doctor 迁移清单（P1-4、P2-11）、API catalog 用或不用（P1-7）。
5. 按 P2 清单逐条修 `file:line` 所述事实（尤其 `06:77` 路径、`05:55/157` 介质与锁命名、`05:30` 沙箱默认、`05:32/176` 的 SDK 条件、`05:35` 的 invocation 措辞、`05:170/06:145` 的 activation 参数、`05:22` 的 type-only 说明）。
6. 交付前重跑 04 的 0.3 无豁免安装/启动/`pluginInventory` 读数，并把“review 行在 0.3 的导入失败已消除”作为 P0-3 验收证据（现有 `04:100` 仍是失败读数，不能作为完成证据）。

---

## 附：本报告引用的关键证据索引（便于复核）

- [插件] review：`packages/evolution-review/src/{index.ts,review-executor.ts,review-ptc-channel.ts,review-tool-channel.ts,delivery.ts,review-notice.ts,debt-book.ts}`；`packages/evolution-platform/src/{tools.ts,contract/tools.ts,review-child.ts,presets.ts,subagents.ts,storageDomain.ts,values.ts}`；`packages/evolution-core/src/{constants.ts,policy.ts,authority.ts,home-fence.ts,io.ts,run-registry.ts,store/types.ts,state/{constants.ts,migrate.ts,record-contract.ts},composition/{restricted-preset.ts,ensure.ts,preset-ids.ts},subagent/kernel.ts}`；`packages/evolution-skill-discovery/src/catalog/index.ts`；四客户端 `package.json`。
- [平台] tools/session/subagent/ptc：`packages/core/tools/src/{index.ts,registry.ts,contracts.ts}`；`packages/core/session/src/{index.ts,store.ts,session.ts}`；`packages/core/session-store/src/index.ts`；`packages/core/session-data/src/{data.ts,augment.ts}`；`packages/core/agent/src/runtime-types.ts`；`packages/core/scope/src/index.ts`；`packages/subagent/subagent/src/{index.ts,types.ts,structured.ts}`；`packages/subagent/subagent-{spawn,fork}-in-process/src/index.ts`；`packages/ptc-runtime/ptc-runtime/src/{index.ts,types.ts}`；`packages/llm/llm/src/message.ts`。
- [平台] skill/fs/storage/jobs：`packages/skill/skill/src/index.ts`；`packages/skill/skill-filesystem/src/index.ts`；`packages/fs/fs/src/{index.ts,types.ts}`；`packages/fs/fs-sandbox/src/index.ts`；`packages/sandbox/sandbox-policy/src/index.ts`；`packages/util/atomic-write/src/index.ts`；`packages/storage/storage-domain/README.md`（Known Limitations）；`packages/jobs/{jobs,tool-jobs,jobs-local}/src/index.ts`。
- [平台] client/诊断/bundle：`packages/client/ui-plugin-manager/src/client/{index.ts,slot-contract.ts}`；`packages/api/remotes/src/client/index.ts`；`packages/api/gateway/src/client/index.ts`；`packages/api/remote-access/src/client/mount.ts`；`packages/extensions/cordis-host-runner/src/{index.ts,api-catalog.ts,inspect-registry.ts}`；`packages/bundle/{web-app,sdk-app}/cordis.patch.yml`；`packages/interaction/{commands,user-approval,user-questions}/src/*.ts`。
- 方案侧：`00-执行摘要.md`、`03-适配方案与工作量.md`、`05-宏观重构设计-平台原生.md`、`06-功能与代码迁移矩阵.md`、`04-验证记录.md:100`。
