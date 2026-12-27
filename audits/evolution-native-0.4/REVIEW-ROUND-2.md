# 设计评审记录 · Round 2（Agentic Worker 复核）

- 日期：2026-12-27。
- 评审对象：`EVOLUTION-3.0-NATIVE-DESIGN.md` v3（存档 `EVOLUTION-3.0-NATIVE-DESIGN.v3.md`，127,003 bytes）。该版按用户方向“2026 年大模型直接多轮调用工具最好；结构化输出/固定工作流已过时”把 v2 的一次性结构化任务/固定两阶段整体替换为原生 Agent Worker。
- 冻结基线：插件 0.79.0，HEAD `0ccd9ee8c`（v2 设计提交之后无产品代码改动）；平台 `dsh-v0.4.0-rc.1` @ `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`。
- 评审方式：3 个新开的独立子智能体（未 fork、未给作者结论），透镜同 Round 1；主会话逐条回查源码后修订为 **v4**。**未写实现代码**。
- 结果：三透镜均 **REVISE**；方向（原生多轮工具 Worker）被认可，但需修以下高/中项后冻结。

## 1. 三位评审结论

| 透镜 | 评审者 | 结论 | 摘要 |
|---|---|---|---|
| 协议/可落地性 | r2-protocol | REVISE | Worker 方向成立；但 Web 顶层无 tool-skill/compaction，`agents.create` 不挂 preset，`allow:['skill']` 会抛 unknown；Worker 无 origin 会被当主会话；headless 只等自身 agent 即退出，自动 Worker 跑不完；extract/curator_archive 与“只提案”矛盾；aux effort/AgentOptions、标题/归档、平台 skill 无 hash/`/name` 需修正。 |
| 架构/长期最优 | r2-architecture | REVISE（不换架构） | 原生 Worker 比 v2 优；但主会话误判、curator_archive 越权直归档、提案无草稿实体导致多文件写多次即 stale、大技能 spill 读不全 + 无 read/grep；读证据写后失效、策略矩阵矛盾、标题/归档悬空、收尾文本选取。 |
| 产品/语义/发布 | r2-product | REVISE | 方向可接受；但 Worker 无标记 root 会自触发；回退 0.79 不可原地（需整套降级）；旧 approval.enabled=true 迁移会放宽后台写入；既有技能自动直写/仅工作台可见/无 run 级撤销/报告原文进上下文有信任与注入风险；质量门不可判（无样本/阈值/评估者/基线）。 |

## 2. 漏洞表与主会话回查

### 2.1 高严重度（全部采纳）

| # | 来源 | 问题 | 回查证据 | 处置 / v4 |
|---|---|---|---|---|
| H1 | 架构+协议+产品 | **Worker 是无标记 root**：`SessionOrigin` 只有 subagent/side/rewind，Worker 不是 subagent，按原生 header 会被当主会话；Coordinator 会把 Worker 自身工具轮再当用户会话触发（递归）；review/handoff 投进 Worker，其回复会误标已交付。 | `[P]/core/session/src/types.ts:155`（`SessionOrigin='subagent'\|'side'\|'rewind'`）；`[P]/core/agent/src/index.ts:79-84`（create 的 meta 仅 cwd/parentSession/origin/delegationDepth/agentPreset，无 Worker 标记）；v3 L266/306/262。 | **采纳**：新增 `WorkerRegistry`（live）+ Vault `runs` 持久登记 `workerSessionId`；`isMainSession` 统一排除 Worker registry + `origin` 非主会话；ReviewCoordinator/review/handoff provider 共用；Worker 工具轮不统计、不向其投提醒、不标主会话已交付。v4 §2.2、§3.2、§5.5、R3。 |
| H2 | 协议 | **Web 顶层禁用 `tool-skill`/`compaction-basic`/`skill-filesystem`，只在 preset 挂载；`agents.create` 不自动挂 preset**；`allow:['skill']` 因 inherited 无 `skill` 抛 unknown（`tools.restrict` 校验 allow 必须 inherited 存在）；PTC 仅 `run_code`。 | `[P]/bundle/web-app/cordis.patch.yml:651-680`（tool-skill/compaction 等 disabled）；`[P]/api/session-controller/src/agent.ts:263-275`（仅当 `agentPresets` 存在才 mount）；`[P]/core/tools/src/index.ts:257-289`（allow unknown 抛错；`allow:[]` 合法使 inherited 为空、own scoped 工具不受限）；`[P]/bundle/base/cordis.patch.yml:355,397,573`。 | **采纳**：Worker 不挂 preset、不用平台 `skill`/PTC；`restrict({allow: []})` 隐藏全部 inherited；Worker 工具全部自有 scoped（inspect 分页/搜索/history/skill_propose/merge_propose/curator_archive/memory）；Web Worker 无 compaction，靠分页/有界窗口/超时约束（R1/R3）。v4 §1、§3.2、§3.3。 |
| H3 | 协议 | **headless 只等自身 agent 即 `io.exit`**（不等 detached Worker）；自动复核/维护/整理 tick 的 Worker 在 headless 可能跑不完即进程退出。 | `[P]/bundle/headless/src/index.ts:368,428`；`[P]/core/agent-loop/src/index.ts:77-89`（树释放取消 live agents）。 | **采纳**：自动后台 Worker 只在长生命周期宿主（web/desktop 等）启用；**headless/one-shot 默认禁用自动后台 Worker**；手动 `/evolution …` 命令在命令调用内 await Worker 完成后再返回（headless 手动可用）；Worker 创建/超时失败 typed；R1/§3.2/§8。 |
| H4 | 架构+协议 | **curator_archive 越权**：v3 让整理 Worker（curate 模式、autoArchive）直接归档，且维护 Worker 也拿到全部 6 工具，违反“破坏性一律提案”；`extract` 第二步模型应用与“仅 user actor 可打开提案”矛盾。 | v3 L138/145/233/291/339；`[E]/vault/vault.ts:248`（proposal 状态机）；`[P]/core/tools/src/index.ts`；旧 `extract` 两步在 `[E]/docs/tools.md:39`。 | **采纳**：模式收敛为 **auto（仅自动维护 Worker）/ proposal（其余全部）**，删 curate 模式；`curator_archive` **永提案**；确定性 `autoArchive` 改由 `CuratorScheduler` 按低风险规则执行（system actor，不经 Worker/模型）；工具按角色注册（维护 Worker 无 merge/archive）；auto 白名单收起（见 H9）；`extract` 只产提案、无第二步模型应用；用户批准才应用。v4 §2.3、§3.3、§5.6、§5.7、§5.9、附录 A/B。 |
| H5 | 架构 | **提案无草稿实体**：proposal 模式每次写都新建 base=head 的提案，批一个其余 stale；精简/深度复核多文件必坏。 | v3 L139/143/245；`[E]/vault/vault.ts:248`（提案 base 校验）；`[E]/platform/home-paths` 无 draft 概念。 | **采纳**：不建 draft 表；proposal 模式用 **`skill_propose` 一次提交完整目标**（content+files/removeFiles）；`merge_propose` 一次完整计划；memory/archive/extract 按目标；同 `(workerSessionId, kind, target)` 重提**supersede 旧 pending**；批准时重验；不同目标独立提案。v4 §2.3、§3.3、§5.3、§5.5、§5.7。 |
| H6 | 架构 | **大技能读不全**：base 默认 `spill-policy`（`maxInlineTokens:12500`）把大工具结果换成预览并提示用 read/grep；Worker 无 read/grep，`inspect` 一次回正文+全部 support 会 spill → 预览不能作完整证据。 | `[P]/bundle/base/cordis.patch.yml:453-460`（spill-policy maxInlineTokens 12500）；`[P]/spill/spill-policy/src/index.ts`（格式化预览/提示）；`[P]/skill/tool-skill/src/index.ts:142-181`（skill 工具无 hash、不列 support）；v3 L230/235。 | **采纳**：`skill_manage inspect` 支持 manifest/文件页分页（页预算远低于 12500，实测）；**只有完整覆盖文件所有页+sha 匹配才记完整读证据**；spill 预览/半页不算；`skill_propose update/delete`、`merge_propose`、`curator_archive` 需完整读证据；超大全文改写显式 `CONTENT_TOO_LARGE`，support 由确定性规则派生；R4/R18。v4 §1、§3.3、§5.3、§6。 |
| H7 | 产品 | **回退 0.79 不可原地**：0.79 只配 0.3.0-rc.5、0.80 只配 0.4.0-rc.1；回退需整套降级宿主+插件+配置，新 Worker 会话/数据在 0.3 宿主 0.79 可读性未验。 | `[E]/packages/evolution/package.json` engines/平台线（0.3.0-rc.5 精确）；v3 L5/171/429/495；`[E]/docs/developer/architecture.md`。 | **采纳**：§2.5/§8/附录 B 明确回退=**整套降级**（宿主 0.4→0.3.0-rc.5 + 插件 0.80→0.79 + 配置恢复 + Worker 会话处理）；Phase 3 真机整套降级演练（0.4+0.80 写→0.3+0.79 读史/再写）；不通过则只承诺恢复升级前备份；R10。 |
| H8 | 产品 | **旧审批迁移放宽**：旧 `evolution-approval.enabled=true` 会拦后台写入进入待批；v3 只映射前台 confirm，且 autoApply 默认 true 时后台仍直写 → 安全回退。 | `[E]/docs/configuration.md:254-258`（enabled=true 暂存写入/待批；默认 false）；v3 L470-471/337/138/157。 | **采纳**：旧 `enabled=true` → **`skills.confirm='ask'` + `review.autoApply=false` + `autoEditExisting=false`**（后台只提案/不直写）；`enabled=false`→confirm 按 `skillWriteConfirm`、autoApply 按新默认；前台确认与自动维护配置/文案分离（不写“每次写入都问”）；安全模式兜底；§2.4/§2.5/§5.9/附录 A/B/R9。 |
| H9 | 产品 | **信任面**：auto 直写白名单含既有技能 update/patch/remove_file/restructure；全部成功且无提案只在工作台可见；部分提交仅逐条 undo、无 run 级回执/一键撤销；deliver 把“无提交”当“建议未落盘”，no-op 也进主上下文；`reviewNotice` 三态收成布尔；报告自由文本进主上下文有注入/噪声风险。 | v3 L138/309/215/447/262/309；`[E]/docs/configuration.md:270-276`（旧 reviewNotice 三态）；旧 `review-prompts`/delivery。 | **采纳**：auto 直写默认白名单仅 **memory add/replace/remove + 新建技能 create + feedback**；既有技能 update/patch/write_file 需显式 `autoEditExisting=true`（默认 false，首启说明）；remove_file/restructure/delete/pin/unpin/extract/merge/archive 一律提案/用户操作；新增 **WorkerRun 回执**（Vault runs：outcome/route/commits/proposals/report/workerSessionId）+ **一键撤销整 run**（逐笔、冲突部分撤销说明）；`deliver` 只投**固定事实模板**（runId/outcome/计数/id），no-op 静默、auto 全成功无提案不投、全文留工作台；`reviewNotice` 三态→deliver 布尔记入破坏清单；报告原文不进主上下文；§0/§2.3/§3.2/§4/§5.5/§5.9/附录 B/R6/R17。 |

### 2.2 中/低严重度（逐条回查）

| # | 来源 | 问题 | 回查证据 | 处置 / v4 |
|---|---|---|---|---|
| M1 | 架构 | auto 读→写→再写：首写后哈希变，二次写必 `STALE`；旧实现有 write-observed。 | `[E]/domain/skills/skill-write-service.ts:9` 旧写后观察；当前读证据按 blob 哈希。 | **采纳**：写成功回 `rev+sha256`，记同 actor 会话 write-observed；后续写可凭它（其他 actor 改 base 仍 STALE）；半页/spill 不算；§2.3/§5.3/R4。 |
| M2 | 架构+协议+产品 | 策略矩阵矛盾：自动路由不命中既写“跳过”又写“转 proposal”；手动 curate run+autoArchive 可直归档；autoApply=false 自动触发是否查未定。 | v3 L160/220/242/251/340/476；旧白名单 `[E]/docs/configuration.md:273` 只限名单内自动 aux/condense/写工具。 | **采纳（按触发方式统一）**：自动触发 Worker（auto/proposal、含 autoApply=false）路由不命中→**整次跳过**（不建 Worker、不产提案、不换模型），总览/设置显示跳过原因；手动用户命令/工作台 Worker 允许（只读+提案）；任何 auto 直写 authorizer 再按实际 route 复验；确定性 autoArchive 是用户规则非模型发起，不查模型名单；手动 run 只提案；§2.4/§3.2/§5.9/R7。**拒绝**架构评审“autoApply=false 不查”，保留 0.79 白名单“自动触发即受控”语义。 |
| M3 | 架构+协议 | 标题/归档悬空：meta 无 title；rename 仅 live；冷会话列表仅 cwd；archive 仅 web/desktop、active 默认拒；Worker 无 cwd 不入列表。 | `[P]/session/session-title/src/index.ts:457-480`；`[P]/workspace/workspace/src/index.ts:589-611`（active 默认抛 `WorkspaceActiveSessionError`，需 `stopActivity` 或已空闲）；`[P]/api/session-controller/src/list.ts:104-108`；`[P]/core/agent/src/index.ts:83`。 | **采纳**：Worker `meta.cwd` 取目标会话 `header.cwd`；live 时 `sessionTitle.rename('能力进化 · <role>')`；auto Worker 完成、`dispose()` 后若 `workspaceRegistry` 可用则 `archiveSession`（trace 留档）；手动 Worker 保留可见/回执链接；无 workspace/无 cwd 不入列表或接受可见并说明；R2。 |
| M4 | 协议 | aux：`resolve` 只有 `{route,requestedEffort,configure}`；`configure` 才按 provider 校验/选 effort；`primary` 无 effort；`inherit` 仅 source=auxiliary；`AgentOptions` 无 configure，`maxTokens` 是每请求上限。 | `[P]/llm/auxiliary-model/src/index.ts:46-90,220-245`；`[P]/core/agent/src/runtime-types.ts:31-45`。 | **采纳**：Worker 用 `route.provider/model` + `requestedEffort`→`reasoningEffort`；三槽 `defaultEffort:'inherit'`、行省略 effort；显式不支持的 effort 由请求准备报错（Worker outcome error，不静默换）；`maxTokens` 每请求，总资源靠超时/并发；实际 route/effort 从 `agent/request-finish`/`request/header` 记审计；§1/§2.4/§3.2/R8。 |
| M5 | 产品 | 质量门不可判：无样本量/阈值/评估者；旧 0.79 不能在 0.4 宿主跑；Worker vs 主会话续跑无决策规则。 | v3 L425；`[E]/packages/evolution/package.json` engines（0.79→0.3.0-rc.5）。 | **采纳**：§8 预注册：每类固定任务≥30（整理可按 10–20）；基线=0.79 在 0.3.0-rc.5 宿主隔离 profile 同模型/参数/样本（差异记录）；指标：规则/越权/读证据违规=0、误改率≤5% 且不高于旧、自纠率≥80%、提案/完成率≥90%、双人盲评非劣界（≥旧−0.25，95% CI 下界≥旧−0.5）、p50/p95 时延/成本上限；Worker vs 主会话续跑：E 有用性显著高≥0.5 且提案/成本不劣→会话绑定切 E，否则 Worker；发布前产品+技术签字冻结；未过→autoApply 默认 false 并记录；通过→默认 true（既有技能改写仍 `autoEditExisting=false`）；结论落盘。 |
| M6 | 协议 | 收尾文本可能取到工具调用前旁白；`create` signal 仅获取/装配，运行取消靠 dispose。 | `[P]/core/agent-loop/src/agent.ts:390-415`；`[P]/core/agent/src/index.ts:74-76`。 | **采纳**：报告取该 turn 收尾 assistant（最后工具结果后的最终 assistant 文本）；`turn/end.reason` 判 outcome；无终稿文本则空/失败；运行超时自持 AbortController+std:timer→dispose；§3.2/R。 |
| M7 | 产品 | `engines` 写“0.4.0-rc.1+”与精确平台线冲突；白名单跳过仅诊断，应上总览。 | 平台线精确匹配/G05 机制（`[E]/packages/scripts/verify-platform-contract.mjs`）；v3 L436/220。 | **采纳**：发布 platform line 精确 `0.4.0-rc.1`（后续 0.4.x 按平台线升级）；跳过原因显示总览/设置/诊断；§header/§5.9/§5.10/§5.11/R7/R16。 |
| M8 | 协议 | 平台 `skill` 工具无 hash、`/name` 为 `skill-invocation`；读证据不能依赖平台 skill 结果自动算完整哈希。 | `[P]/skill/tool-skill/src/index.ts:142-181,237-241`；`[P]/core/session/src/types.ts:362-388`。 | **采纳**：Worker 读证据仅来自自有 `skill_manage inspect` 分页完整重建/整文件读取；主 Agent 若凭原生 `skill`/文件读取，证据观察器需按完整结果内容/哈希校验，否则要求 inspect；不假定平台 skill 带 hash；§1/§5.2/§5.3/R4。 |
| M9 | 协议/架构 | 工具按角色注册（v3 维护 Worker 也拿到全部 6 工具）；提取/归档/写提案语义。 | v3 L144/230/233；`[P]/core/tools/src/index.ts` scoped registration。 | **采纳**：角色工具矩阵（§3.3）；维护 Worker 无 merge/archive；合并 Worker 无 skill_propose；整理 Worker 有 curator_archive/merge_propose/skill_propose；`extract` 只在前台主 Agent 工具、只产提案；Worker 内容写 proposal 用 `skill_propose`；auto 用 skill_manage 白名单/提案回退；§3.3/§5.3。 |
| M10 | 架构 | Worker 会话可见性/归档/回退；WorkerRun 回执与旧 `runs` 表。 | 平台 `runs` 表/旧 [E] `vault/schema.ts`；[P] archive/list 证据同上。 | **采纳**：复用 Vault `runs` 存 WorkerRun 回执（新格式按 runId/kind 区分；旧 runs 只读保留/迁移）；auto 归档、手动可见；回退整套降级/备份；R2/R10/R11。 |
| M11 | 产品/协议 | 旧 `reviewNotice` 三态→布尔；旧 inject 模式退役；报告由结构化变自由文本；Worker 会话/trace；既有技能改写默认提案、autoApply 默认 false/opt-in；回退整套降级；`reviewRole` 文案。 | `[E]/docs/configuration.md:270-276`；v3 附录 B；旧 `review-prompts`。 | **采纳**：附录 A/B 逐项列破坏性变化与替代（含 `reviewNotice`、inject、报告、Worker 会话、旧 approval、autoApply/autoEditExisting、回退=整套降级）；发布说明置顶；R17。 |
| M12 | 协议 | `restrict({allow:['skill']})` 在 Web 抛 unknown；是否应 mount standard preset 再 restrict。 | 同 H2；协议建议“先 mount standard 再 restrict；无 skill 用 allow:[]；PTC 不用于 Worker”。 | **采纳后半（allow:[] 全自有工具、不挂 preset、PTC 不用）**；不采纳“mount standard”：base/headless preset 注册不可用，且会带入额外工具/编排；Web Worker 无 compaction 的风险单列 R1/R3（工具结果分页/有界窗口+超时）；若长循环实测上下文不足，再单独评估挂载压缩能力，不作为默认双线。 |
| M13 | 架构 | 目标预算紧（21.6k 可行但须把 WorkerRegistry/回执/分页/supersede 入账）。 | v3 §6/评审。 | **采纳**：分域预算重排（application+worker ≤4,800、domain ≤4,300、client ≤4,800、总 ≤21,500）；v4 增量由删 tasks/旧 executor/应用层精简抵消；§6。 |
| M14 | 产品 | 旧 `curator.llmReview` default false/NEEDS_LIVE_SESSION、autoArchive 默认；新默认更严格；手动 run 语义。 | `[E]/docs/configuration.md:284-289`；v3 附录 A。 | **采纳**：`curator.llm` 默认 false 但原生可用；`autoArchive` 默认 false；确定性 autoArchive 仅调度器；手动 `curate run` 只提案；旧自动归档用户需显式重开；附录 A/B。 |

### 2.3 主会话补充发现 / 决策

- **Worker 工具面最终改为“全自有 scoped 工具 + `restrict({allow:[]})`”**：H2 修法比“先 mount standard 再 restrict”更统一：不挂 preset、不依赖平台 `skill`（Web 顶层无）、不受 `tool-skill`/PTC/compaction 组合差异影响；base/headless 顶层有 tool-skill 也用 allow:[] 隐藏。代价：Web Worker 无自动压缩 → 分页/窗口/超时约束（R1/R3），并在实现前测长循环上下文。
- **提案模式统一 `skill_propose` 完整目标 + 同 Worker+target supersede**：不再尝试用多个原子工具调用拼一份提案；auto 模式仍用 `skill_manage` 原语直写白名单/提案回退（完整读证据 + write-observed + 回执/撤销）。
- **策略口径统一**：自动触发即受 `modelPolicy`（无论 auto/proposal、无论 autoApply）；手动 Worker 只读+提案不受门；直写 authorizer 复验；确定性 autoArchive 非模型；旧 approval.enabled=true 强制收紧。
- **`extract` 单步化**：旧两步模型应用（第一步暂存、第二步按 proposal_id 应用）改为一次提案、用户批准；Worker/前台主 Agent 都没有第二步应用工具；减少越权/actor 歧义。
- **回执/撤销**是产品信任面的必要补充，不是新状态机：只是 Vault `runs` 的终态事实+报告引用+commits/proposals 列表；撤销复用历史 undo；不做 running 租约/持久任务队列。

## 3. 仍然成立 / 做得好（评审共识）

- 原生多轮工具 Worker 取代一次性结构化任务/固定两阶段/自写 Agent loop 的方向正确且比 v2 更优；0.4 删结构化输出不再是破口。
- `ctx.agents.create` + setup scoped 工具 + `restrict` + `followup`/`turn/end`/`dispose` 是正确原生底座；不采用 subagent（需 live parent/无 per-start 工具收窄/base preset 关闭）、jobs（非持久/需 owner）或主会话续跑（污染对话、不能收窄）；主会话续跑可作为质量门对照。
- Worker 全部自有工具 + no inherited（bash/fs/web/PTC/ask/run_code）安全边界清晰；`tools.restrict({allow:[]})` 的 empty allow 合法且 own registrations 豁免（需实测）。
- Vault 唯一权威/单写管线/单提案/回执；读证据以完整原生工具结果为本+Vault 可重建索引+write-observed；WorkerRegistry 排除 Worker；策略矩阵/旧审批迁移/回执撤销/事实模板投递（不投模型原文）均被认可。
- 确定性健康 13 信号/覆盖缺口/不完整不 healthy；整理确定性扫描+autoArchive 规则；合并 Worker 自纠+确定性校验+用户批准（无固定审稿）可接受；auto 部分提交/回执/撤销可接受。
- 升级安全模式/旧 pending 标失效/桌面必测/整套降级演练/质量门预注册/Worker 会话生命周期/附录 A/B 等方向正确。

## 4. v3 → v4 变更清单

1. **Worker 身份**：`WorkerRegistry`+Vault `runs` 登记 `workerSessionId`；`isMainSession` 共用排除 Worker/subagent/side/rewind；Coordinator 不统计 Worker 工具轮、不向其投提醒、不误标交付。
2. **工具面/模式**：`restrict({allow:[]})`、全自有 scoped 工具、不挂 preset/不用平台 `skill`/PTC；两模式 auto/proposal（删 curate）；角色工具矩阵；维护 Worker 无 merge/archive；`curator_archive` 永提案；确定性 autoArchive 由 scheduler（非 Worker/模型）；手动 run 只提案；auto 白名单收窄（memory+create+opt-in update/patch/write_file+feedback）；remove_file/restructure/delete/pin/unpin/extract/merge/archive 提案；`extract` 只提案无第二步；`skill_propose` 完整目标提案+同 Worker+target supersede（无 draft 表）；合并/精简/整理 Worker proposal。
3. **读证据/大文件**：`skill_manage inspect` manifest+分页（低于 spill 12500 阈值），完整重建+sha 才记证据；spill/半页不算；写回 rev+sha 记 write-observed；`skill_propose update/delete`/`merge_propose`/`curator_archive` 需完整读证据；大内容 `CONTENT_TOO_LARGE`；support 由确定性规则派生；平台 skill 无 hash 不依赖。
4. **回执/交付/撤销**：Vault `runs` WorkerRun 回执（outcome/route/commits/proposals/report/workerSessionId）；工作台回执列表/详情+一键撤销整 run（逆序 undo、冲突部分撤销说明）；auto 全成功也留回执/总览（不投主上下文）；`deliver` 只投固定事实模板（runId/outcome/计数/id），no-op 静默、全成功无提案不投；`reviewNotice` 三态→deliver 布尔入破坏清单；报告全文留工作台/原生 trace。
5. **安全默认/迁移**：`review.autoApply` 默认 false（质量门后发布默认可 true，以证据为准）；`autoEditExisting` 默认 false（既有技能改写 opt-in）；旧 `evolution-approval.enabled=true`→confirm ask+autoApply=false+autoEditExisting=false；前台 confirm 与自动维护文案/范围分开；旧 `enabled=false` 映射；安全模式兜底。
6. **策略矩阵**：自动触发 Worker（auto/proposal，含 autoApply=false）路由不命中→整次跳过并显示；手动 Worker 允许（只读+提案）；auto 直写 authorizer 再验；确定性 autoArchive 非模型、不查名单；用户显式/人工批准不受限。
7. **Worker 生命周期/宿主**：Web 顶层无 compaction/tool-skill→Worker 无自动压缩，分页/窗口/超时兜底；headless/one-shot 自动 Worker 禁用、手动命令 await；`meta.cwd` 取目标会话 cwd；live `sessionTitle.rename`；auto 完成 dispose 后 `workspaceRegistry.archiveSession`（web/desktop，trace 留档）；手动可见；回退整套降级/备份；aux requestedEffort/configure/AgentOptions 每请求 maxTokens 说明；收尾 assistant 文本；create signal 仅装配、超时自持 timer→dispose。
8. **质量门/发布**：预注册样本量/指标/阈值/双人盲评/跨宿主基线/Worker vs 主会话续跑决策规则；通过后默认 autoApply 才可 true；未过默认 false 并落盘；platform line 精确 0.4.0-rc.1；总览显示策略跳过；回退整套降级演练；附录/风险/预算/版本记录同步。
9. **历史**：v1→v2 见 REVIEW-ROUND-1；v2→v3 见 `.v3.md` 附录 C/用户方向；v3→v4 见本记录；v4 待实现前验证（R1–R18）。

## 5. 未验证 / 需实测

- R1：Web/base/headless × all/host 的 Worker 创建、`restrict({allow:[]})`、自有 scoped 工具、无 compaction 长循环、headless 自动禁用/手动 await、`allow:[]` 在所有形态合法。
- R2：Worker 标题/cwd/归档/列表/回执跳转/dispose 后 trace；0.3 宿主 0.79 读 0.80 Vault/Worker 会话（整套降级演练）。
- R3/R6/R4/R5：WorkerRegistry/isMainSession 负例；部分提交/回执/撤销；分页读证据/write-observed/大文件；真实模型多轮自纠/质量/成本/Worker vs 主会话续跑（§8 质量门）。
- R7/R8/R9/R10/R11：策略矩阵、aux/effort/Plugins、旧审批/配置迁移、整套降级、Vault upcast。
- R12–R18：`systemPrompt.context` 事实模板/required/压缩；单行/重载；VaultHome 重写回归；UI；依赖/G05；破坏清单；大内容。

## 6. 结论

v4 吸收 Round 2 全部高项与可采纳中项；主要方向不变（原生多轮工具 Worker），但把“会话身份、工具面/模式、提案同步、读证据分页、安全默认、回执撤销、事实模板投递、整套降级、质量门预注册”补成可落地、可验证、可回退的设计。Round 2 **不换架构**（架构评审结论），但 v4 仍需 Phase 2 可行性/安全实测与质量门后才可发布；**未写实现代码**。
