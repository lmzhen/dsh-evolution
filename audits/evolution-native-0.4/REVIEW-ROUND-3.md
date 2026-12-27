# 设计评审记录 · Round 3（v5 最小 Worker 方案 → v6 真子代理+提交工具）

- 日期：2026-12-27。
- 评审对象：`EVOLUTION-3.0-NATIVE-DESIGN.md` v5（存档 `.v5.md`，50,415 bytes）：只把 3 个旧 subagent Job 改成独立 Agent Worker（自有只读/提交工具、restrict allow:[]、伪 subagent-origin），其余 0.79 功能保持。
- 冻结基线：插件 0.79.0，HEAD `58acadd09`（v4 设计提交后无产品代码改动）；平台 `dsh-v0.4.0-rc.1` @ `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`。
- 评审方式：3 个新开独立子智能体（未 fork）：r3-protocol（协议）、r3-preservation（产品/保留审计）、r3-architecture（最小架构）；主会话逐条回查源码后修订为 **v6**。**未写实现代码**。
- 结果：r3-protocol **PASS WITH FIXES**、r3-architecture **PASS WITH FIXES**、r3-preservation **REVISE**。三者一致指出 v5 独立 Worker 方案不能称“可感功能不变”；r3-architecture 与 r3-preservation 均建议**保留真实子代理、只改结果交付协议**，r3-architecture 给出可落地路径（真子代理 + `agent/created` 子作用域注入提交工具）。**v6 采纳该路线**，撤回独立 Worker。

## 1. 三位评审结论

| 透镜 | 评审者 | 结论 | 摘要 |
|---|---|---|---|
| 协议/可落地性 | r3-protocol | PASS WITH FIXES | `allow:[]`+自有工具可行；但伪 `origin:'subagent'` Worker 无 descriptor/catalog → 普通 Session 地址被拒、child 地址缺 descriptor 报错、子代理面板无条目、trace 仅原始日志；提交只校验 schema 漏 `validateJobOutput`；路由取 header 不等价；事件/dispose 时序；无 preset 丢父提示/persona/委派段；120s/分页/spill 未测；旧 child 工具分布未采样。 |
| 保留/产品审计 | r3-preservation | REVISE | 撤回范围对，0.4 硬破坏只 1 处；但“Worker=可感不变的端口替换”不成立：子代理目录/面板/打开 trace **确定**丢失；旧 child 实际靠父 preset 的 `skill`/fs/bash/web 读（`skill_manage`/`memory` 被 job-child-read-only 拦），且继承父 system prompt/persona/AGENTS.md/委派段/compaction；Worker 无这些、无配额/usage/evidence；错误码/完成语义、测试绑定、文档措辞均需改；建议保留真实子代理仅改交付协议，交用户确认。 |
| 架构/最小性 | r3-architecture | PASS WITH FIXES | Worker+提交工具方向可作基线，但伪 subagent 半登记高风险；merge authoring prompt 有 “Do not call a model tool” 冲突；提交须调完整 `validateJobOutput`+仅 completed 认成功；读工具/继承漂移；测试/预算/阈值需补。**首选 spike：真 subagent + `agent/created` 注 scoped 只读+submit 工具**；不通再考虑 Worker。 |

## 2. 关键发现回查与处置

### 2.1 高严重度（全部采纳；v6 改路线）

| # | 来源 | 问题 | 回查证据 | v6 处置 |
|---|---|---|---|---|
| H1 | 协议+保留+架构 | **伪子代理不成立**：`agents.create(origin:'subagent')` 没有 `startActivation` 才创建的 `subagent/descriptor`/catalog/ActivationPool；平台按 header origin 路由：普通 Session API 拒 subagent-origin，子代理历史/DTO 需 descriptor，UI 子代理面板只读 catalog；Worker **确定**无子代理面板条目、标准会话 API 打不开、trace 仅原始日志；旧 child 是真实子代理，有 catalog/descriptor/continuable/面板/运行徽标/配额/深度/父子关系。 | `[P]/subagent/subagent/src/manager.ts:389-470,1062,1142`、`[P]/api/session-controller/src/history.ts:72-99`、`[P]/client/ui-subagent/src/client/index.ts:127-146`、`[P]/client/ui-workspace/src/client/tree.ts:245-251,393-415`、`[P]/subagent/subagent/src/types.ts:102-121`；v5 §4 低估。 | **采纳并改路线**：v6 **保留真实 `startActivation` 子代理**（完整 catalog/descriptor/面板/continuable/配额/深度/父子/childSessionId）；不再造伪 subagent Worker。 |
| H2 | 保留+协议 | **证据/提示基线不同**：旧 Job child 被 `job-child-read-only` 拦 `skill_manage`/`memory`；它靠父 preset 的 `skill`/fs/bash/web 读，并继承父 system prompt/persona/AGENTS.md+委派段+compaction；新 Worker 无 preset/fs/web，自有 inspect 是新读模型（含 review 文本/support 分页），证据/提示/usage 全变；旧读技能经平台桥计 view/evidence。 | `[E]/rows/skill-authoring.ts:217-219`、`rows/memory.ts:221`、`platform/tool-evidence.ts:135-146,240-248`、`rows/skill-write-service.ts:236-248`；`[P]/subagent/subagent/src/child-agent.ts:67-121,160-191`、`manager.ts:1062`；v5 §2.2/4 不成立。 | **采纳**：真实子代理保留继承工具/提示/preset/读证据/usage；**不实现自有只读工具/分页/restrict**；不在 v6 改任何读模型或证据语义。 |
| H3 | 架构 | **提交校验/完成语义**：v5 submit 只校验 schema，漏 `validateJobOutput` 完整语义（范围/路径/非空/256KiB 等）；成功须 `turn/end.reason.kind==='completed'`；旧无 structured/非 completed→reject→`JOB_FAILED`；仅对象交回后 `validateJobOutput` 失败→`JOB_OUTPUT_INVALID`。 | `[E]/jobs/output.ts:52-90`、`shared/limits.ts:14`、`jobs/manager.ts:243-246,299-319`、`jobs/subagent-jobs.ts:68-79`；`[P]/core/session/src/types.ts:202-233,299`。 | **采纳**：提交工具内**完整调用 `validateJobOutput(kind,args,input,outputSchema)`**；首个完整合法提交锁定；仅 turn/end completed 且合法提交成功；无提交/非 completed→reject→`JOB_FAILED`；下游拒绝→`JOB_OUTPUT_INVALID`；`exec.concludeTurn()` 收尾；错误矩阵写入 §2.2/§2.3/§4/§6。 |
| H4 | 架构+保留 | **merge authoring prompt 冲突**：`domain/merge/authoring.ts:144,170` 两处 “Do not call a model tool” 经 instruction 进入子代理 prompt，与必须调用提交工具矛盾；`jobs/specs.ts:81,99` 仍写旧 schema 终稿。 | `[E]/domain/merge/authoring.ts:134-172`、`jobs/merge-author-port.ts:72-80`、`jobs/specs.ts:68,81,99`。 | **采纳**：改 `authoring.ts` 两处为通过 `evolution_job_submit` 提交合并结果（字段/规则/内容要求不变）；adapter 给三 Job prompt 追加提交工具说明；`jobs/specs.ts` 输入/输出/限制不动；列入允许 diff/§4.3/§6.2。 |
| H5 | 保留 | **测试绑定旧结构**：`tests/platform/subagent-jobs.test.ts`、`platform-results.test.ts`、`merge/row.test.ts`、`ops/rows.test.ts`、`_support/platform-fixtures.ts` 注入 `subagents.startActivation` + structured；删旧文件/改协议不能声称“旧 637 全绿不改测试”。 | Round 3 评审引用；`[T]` 文件。 | **采纳**：§2.1/§6.2 列出须改测试；保留旧断言/错误码/结果形状，仅改 mock 注入方式+新增提交/错误矩阵/注入时序用例；全量旧测试仍须过（除显式列出改动用例）。 |

### 2.2 中/低严重度（采纳）

| # | 来源 | 问题 | 回查证据 | v6 处置 |
|---|---|---|---|---|
| M1 | 协议 | 路由取 header 不等价：旧 child=`resolveChildAgentOptions(parent,undefined,depth)`（`parent.model.current()`+`parent.options.maxTokens`；header.config 的 effort 可含适配器默认值）；v5 用 header/requestHeader 会改 effort/cap 或让旧应失败时跑起来。 | `[P]/subagent/subagent/src/child-agent.ts:75-112`、`core/agent/src/model-selection.ts:59-60`。 | **采纳**：真实子代理走平台 `resolveChildAgentOptions`；v6 不自定义 route/cwd/options（只加内部 marker `agentOptions.evolutionJobToken`，不碰父 route/maxTokens/effort）；不改 header。 |
| M2 | 协议 | 监听/返回时序：`turn/end` 是 Session 事件须监听 Worker/子代理 id；若 activate 等跑完才返回，JobManager 超时/取消拿不到 handle；首条 turn/end 前 dispose 时 result 须落定防 unhandled。 | `[P]/core/session/src/types.ts:299`、`[E]/jobs/manager.ts:225-247`。 | **采纳**：v6 仍用旧 `startActivation`（返回 activation 后立刻返回 handle）；`result` 由 activation.result+submission 组成；取消走 `activation.dispose()`；pending/监听在 finally/settle 清理；result 挂 noop catch；无自建 Worker 生命周期。 |
| M3 | 协议 | 旧 child 实际工具/提示/preset 与 v5 Worker 不同（见 H2）；v5 分页基于 12500 硬编码不安全（spill 阈值可配、除 read 外全工具生效；Web Worker 无 compaction；120s 从 activate 前计）。 | `[P]/bundle/base/cordis.patch.yml:453-460`、`spill/spill-policy/src/index.ts:134-141`、`[E]/jobs/manager.ts:225-227`。 | **采纳**：v6 不需要自有读工具/分页；子代理继承父压缩/读工具；120s 与旧一致；spill 对子代理工具的影响同旧平台行为（前置门/A-B 实测，不新增分页模型）。 |
| M4 | 协议+保留 | 绕过子代理配额/条件：旧 child 占 ActivationPool（默认 8）/深度；Worker 不占；`available()` 由需 subagents 变需 agents.create；旧 Jobs `JOB_UNAVAILABLE no-subagent`/`NEEDS_LIVE_SESSION` 条件变。 | `[P]/subagent/subagent/src/index.ts:165-174`、`[E]/jobs/subagent-jobs.ts:43-56`、`jobs/merge-author-port.ts:70`。 | **采纳**：v6 仍真实子代理，占配额/深度；`available()` 保持旧定义（agents.get+subagents.startActivation）；live/无服务错误原样；无新可用条件。 |
| M5 | 保留 | 旧读技能 usage/证据经平台桥；v5 新读工具不入桥；旧证据/用量口径会变。 | `[E]/platform/tool-evidence.ts:135-146,240-248`、`tool-events.ts:24-26`。 | **采纳**：真实子代理+继承平台工具，usage/证据桥完全同旧；无新读工具；不宣称“无证据副作用”（旧 child 读计证据/usage）。 |
| M6 | 协议+架构+保留 | `available()`/错误码/完成语义/校验器映射需明确（v5 写反）：旧无提交/非 completed→`JOB_FAILED`；仅 downstream 校验失败→`JOB_OUTPUT_INVALID`。 | 同 H3、M4。 | **采纳**：见 H3；§4.1/§4.2/§6.3 逐项写明并测试。 |
| M7 | 协议 | 提交工具 `parameters` 直接使用旧 JSON outputSchema 可能不被平台工具 schema 接受；参数校验/`defineTool`/`output` 形状需验证。 | `[P]/core/tools/src/contracts.ts:57-175`、`schema.ts:559`。 | **采纳为 spike**：§6.1/§6.3 S13；若需适配 parameters 形状，保持字段/语义/校验不变并汇报；不改对外输出。 |
| M8 | 保留 | 文档多处写“平台 subagent Job/结构化输出”；route 不在 JobRun 字段；v5 “route 写 run/诊断”是新可见项；v4 附录 B 的 message feedback 信号/Worker trace 项漏列。 | `[E]/docs/features.md:23-25,157,191,207,235,377`、`docs/commands.md:48`、`docs/errors.md:162`；旧 JobRun 无 route。 | **采纳**：§4.3 更新这些说明行（仅措辞，不改功能/字段/错误码）；v6 不新增 route 字段/诊断码（内部仅日志）；v6 无 Worker trace/message feedback 新功能（撤回项已列 §5）。 |
| M9 | 保留+架构 | 验收阈值未预注册、旧功能 0.4 前置门未列、预算偏低、修改测试/文档未列。 | v5 §6/§7；Round 3。 | **采纳**：§6.1 新增 0.4 旧功能全链路前置门 + 注入/完成 spike；§6.2 预注册每路径 ≥20、提交率/成功率 ≥95%、超时率+2pt 内、违规 0、非劣界 -0.25、时延上限；预算 300–600 src+200–300 tests；§2.1 列改动文件/测试/文档；§6.3 S1–S13。 |
| M10 | 保留 | v5 “无写/无证据副作用”措辞不准确：旧 child 有 fs/bash 写面（prompt 禁写，非物理只读）；`skill_manage`/`memory` 仅被 job-child-read-only 拦；merge prompt 非禁写；v4 撤回项缺 message feedback/Worker trace 两行。 | 同 H2、M8。 | **采纳**：v6 §0/§4 明确旧 child 继承写/工具面、靠 prompt+job-child-read-only；v6 完全保留旧工具面（不称物理只读）；§5 补“message feedback 信号/Worker trace”撤回（无新增）。 |
| M11 | 协议 | 旧 child 被自动复核默认 legacyDeliver 处理（`isForeground` 只在白名单非 off 分支）；v5 “origin 不误触自动复核”不成立；旧 child 同样。 | `[E]/domain/review/auto-delivery.ts:51-56`、platform/config-schema.ts:145。 | **采纳**：v6 不新增/不声称自动复核排除；真实子代理与旧 child 同级，旧行为原样；不为此改 review 逻辑（若用户要改另立项汇报）。 |

### 2.3 备选与最终选择

Round 3 评审给出两条路：
- **路 A（v6 采用）**：保留真实子代理，只在 `agent/created` 按内部 marker 给 Job 子代理注入子作用域 `evolution_job_submit` 工具；结果交付从平台结构化 output 改为工具提交；其它全同旧。保留子代理目录/面板/trace/配额/preset/persona/上下文/平台工具/读证据/usage/压缩/route/cwd/policies；只有“终稿交付协议 + 提交工具/prompt”变化。r3-architecture 首选（fixture 证明 `agent/created` 在首装配前；`agentOptions` 可扩展；`exec.concludeTurn` 可用）。r3-preservation 建议；r3-protocol 的“真实 descriptor/catalog 或如实声明”由此满足。
- **路 B（v5，撤回）**：独立 Worker + 自有只读工具/分页/restrict/伪 subagent-origin。确定丢失子代理面板/trace/preset/提示/工具/配额/usage/证据；不是“可感功能不变”，撤回。
- **路 C（文本 JSON 终稿解析）**：不采用（脆弱、无工具自纠、已知在 0.4 上旧实现正因此失效；不符合 2026 直接多轮工具方向）。
- **必须先 spike**：`agent/created` 注工具首轮可见、marker 不丢、父/主不可见、`concludeTurn` 后 completed、提交工具 schema 可注册；不通则**停下汇报用户**，不静默切 Worker/全局工具/文本 JSON。

## 3. 仍然成立 / 做得好

- 撤回 v4/v5 产品改动、只处理 0.4 强制 3 个 Job、保留 12/8 行/7 卡 46+2 字段/旧 UI/审批/白名单/上下文/自动维护/整理/merge 二审/工具动作/迁移器/回退等——方向正确，v6 保留。
- 只换 `JobSubagentPort`、JobManager/rows/merge/curator 消费端零改（除 prompt 两处与 port 构造/测试）正确；旧输出校验/错误码/提案/AuxModel 二审/审批/undo 保留。
- 不复用 v5 自有读工具/分页/restrict/伪 subagent；真实子代理继承父工具/preset/persona/compaction/usage/evidence/配额/深度。
- 提交工具复用 `validateJobOutput` + 全 schema、首合法提交锁定、completed 门、`concludeTurn`、错误映射清晰；不解析终稿。
- 0.4 旧功能全链路前置门、注入/完成 spike、预注册 A/B 阈值、允许文件白名单、停门“新功能变动先汇报用户”、整套降级回退——全部纳入 v6。

## 4. v5 → v6 变更清单

1. **执行载体**：独立 Worker（`ctx.agents.create`+自有只读/分页/restrict+伪 subagent-origin）→ **真实 `ctx.subagents.startActivation({provider:'spawn'})` 子代理**；保留 catalog/descriptor/面板/continuable/运行徽标/配额/深度/路线/preset/persona/AGENTS.md/委派段/compaction/继承工具/读证据/usage/childSessionId。
2. **结果交付**：平台 `outputSchema` → **子作用域 `evolution_job_submit` 工具**（`agent/created` + `agent.ctx.inject(['tools'],…)` 注入；内部 marker `agentOptions.evolutionJobToken` 精确关联；父/主/其它子代理不可见；不 `restrict`、不替换工具/提示）；首合法提交锁定；`exec.concludeTurn()`；最终自由文本不解析。
3. **校验/完成/错误**：提交工具内调完整 `validateJobOutput(kind,args,input,outputSchema)`（范围/路径/非空/256KiB）；只有 turn/end `completed`+合法提交才成功；无提交/非 completed→reject→`JOB_FAILED`；downstream 拒绝→`JOB_OUTPUT_INVALID`；取消/超时/并发/active-children/120s/available 与旧一致。
4. **Prompt**：`domain/merge/authoring.ts:144,170` 两处 “Do not call a model tool” → 通过 `evolution_job_submit` 提交；adapter 给三 Job prompt 追加提交工具说明；输入/输出字段/限制不变；不替代真实子代理继承提示。
5. **文件/预算**：删 `jobs/subagent-jobs.ts`→`jobs/submit-jobs.ts`+`jobs/job-submit.ts`（~250–450 行）+3 rows port import+authoring prompt 2 行+测试（~200–300）+平台线/G05/文档；无 Worker/读工具/分页/新配置/新 UI/新行/新数据；预算净增 ~300–600 行（不含声明/文档）。
6. **测试/文档**：列须改旧 Job 测试并保留旧断言；更新 `docs/features|commands|errors` 的“平台 subagent Job/结构化输出”说明行；`docs/tools` 注明 `evolution_job_submit` 仅 Job 子代理内部工具；升级说明列 §4 差异。
7. **验收/门**：新增 0.4 旧功能全链路前置门；注入/完成/提交 schema spike；预注册 A/B（每路径≥20、提交/成功率≥95%、超时+2pt 内、违规0、非劣界-0.25/5、p95上限、记录轮数/usage）；回退整套降级演练；停门（新功能变动先汇报用户）。
8. **撤回清单**：v4/v5 所有产品/UI/配置/审批/白名单/上下文/自动维护/整理/merge 二审/工具/退役/回执/Worker 改动全部不进 v6；补列 message feedback/Worker trace 撤回项；仅保留 3 Job 交付协议变化。

## 5. 未验证 / 需实测

- 子作用域工具注入：`agent/created` 在真子代理（Web/base/headless/desktop × all/host）首装配前、marker 保留在 `agent.options`、父/主不可见、工具可注册/可调用、`exec.concludeTurn()` 后 turn/end=completed、工具 schema 参数形状可接受。
- 真实模型 A/B：3 路径提交率/成功率/字段质量/时延/轮数/合并提案接受/二审；阈值预注册；未达标停下汇报。
- 0.4 旧功能全链路：aux 写/inject/notice/wake、审批/TTL/mergeApproval、白名单/ALS、merge 二审/undo、curator/condense/autoArchive、memory、14 actions/evidence/extract、health/maintenance/replay/graph/params/doctor、10 页/7 卡、PTC、迁移器、整套降级；如前所述既有探针未全覆盖，必须前置实测。
- 旧 Job 测试重写/新增错误矩阵/取消/超时/并发/active-children/pending 清理；G01–G08/锚点/TS7.1/发布。
- 回退 0.3+0.79 读新 run/子代理 trace/数据；大 support/大技能/120s；旧模型目录/compaction 平台变化对旧功能影响。
