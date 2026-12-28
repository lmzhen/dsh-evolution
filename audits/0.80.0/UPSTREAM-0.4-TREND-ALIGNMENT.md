# 0.80.0 与 DSH 0.4 方向和趋势对照（2026-12-28）

- 参考文章：[《崔添翼单月提交152次代码，DSH新版砍掉Claude Code同款功能！》](https://mp.weixin.qq.com/s/qSibWUmxfnUo-fj3UadsfQ)（智猩猩AI整理，2026-12-27/28）。文章是媒体整理，本对照用它给方向，用本仓库设计/代码校准“我们实际做了什么”。
- 范围：刚发布的 **0.80.0**（`v0.79.0..v0.80.0` 的 Agency Runtime 执行层改动）为主；0.78/0.79 的 review 修复作为旁证。
- 性质：post-tag 文档留档，不改代码/不改发布包；tag `v0.80.0` 保持指向 `db164f7b9`。

## 1. 文章所述的上游方向

1. **移除 Workflow 与 Ralph**：平台不再提供对标 Claude Code Dynamic Workflows 的模型写 JS 脚本编排，也不再内置 Ralph 式反复 fresh-agent 迭代；保留子智能体、PTC 等基础能力。文章明确说：需要复杂任务编排的插件开发者，可以**通过调用子智能体自行实现**。
2. **移除子代理结构化输出协议**（`outputSchema`/`structured`），调用方改为读取最终回复；同时重构 Agent/SubAgent 接口（`agents.create` 代替 `AgentLoop.create`、`AgentFactory.start`、移除 `agentCarrier`/`parentAgentOptionsForDelegation` 等），修复 fork 子代理当前轮上下文。
3. **“一切皆插件”与插件 API 趋稳**：平台提供原语，插件承载领域能力；官方希望尽量减少破坏性更新。
4. **平台收编通用能力**：辅助模型配置（标题/翻译/时间线/自动权限审查）、实验性 **Auto Review**（工具调用前的权限审查，默认关闭）、会话全文搜索与 `tool-session-query`、上下文压缩优化（推迟触发、生成摘要、保留工具结果、检查点）、CUA 技能按需加载。

## 2. 我们 0.80.0 实际改了什么

- 删除旧 `packages/evolution/src/jobs/`（9 文件 840 行）与 `src/vault/run-store.ts`，新建 `packages/evolution/src/agency/`（13 文件 1,258 行）：真实子代理承载深度复核、合并作者、整理提名三个领域任务；完成后由 `evolution_job_submit` 提交结构化结果。见 `IMPLEMENTATION-EVIDENCE.md` §1。
- **不再使用平台子代理结构化输出协议**：`startActivation` 不传 `outputSchema`；完成条件是子代理 `stopReason==='completed'` 且已提交通过校验的结果。设计文档 §4 的候选 E（解析终稿文本 JSON）被明确否决。见 `../evolution-native-0.4/EVOLUTION-3.0-NATIVE-DESIGN.md` L81–L85、L108–L113。
- **子作用域原生工具**：`OutcomeInjector` 监听 `agent/created`，只在子代理作用域注册 `evolution_job_submit`；父/其它 Agent 工具面不变（设计文档 L108、L196、L222）。见 `packages/evolution/src/agency/outcome-tool.ts`、`executor.ts`。
- **真实平台子代理**：`ctx.subagents.startActivation({provider:'spawn', parent, agentPreset:'standard', ...})`，保留平台子代理 catalog/面板/trace/continuable/压缩/usage/配额/深度。见 `packages/evolution/src/agency/executor.ts`。
- 用户可感命令/配置/页面/审批/白名单/上下文/迁移器保持 0.79 契约；0.80 相对 0.79 共 22 文件、+1420/-43（主要 13 个新 agency 文件 + 旧 jobs 删除 + 接线；不是新功能）。非强制模型引擎（ReviewExecutor aux/inject、merge AuxModel 二审、curator LLM/condense）按设计文档 L162 **留在冻结应用层，未迁入 Agency Runtime**。
- 0.78/0.79 的 review 修复：0.78 曾把任何带 id 的 `user/message` 伪造为 `evolution-review/notice`，导致子代理 `lastTurn` 永远 -1；0.79 起只读取真实 `source` 才认通知；0.80 保持。见 `POSTPUBLISH-SUPPLEMENTARY.md`、Issue 38 回复。

## 3. 逐项对照

| 上游方向 | 我们 0.80 的做法 | 判定 |
|---|---|---|
| 砍掉 Workflow/Ralph，把编排下放给插件 | 不用 Workflow/Ralph；旧 `jobs/` 的通用执行层删除，替换为只服务三个领域任务的 `agency/`；通过真实子代理自行编排 | **顺应**（领域编排在插件、平台只出原语） |
| 移除子代理结构化输出，原生工具优先 | 不传平台 `outputSchema`；子作用域原生工具 `evolution_job_submit` 提交；拒绝终稿文本 JSON 解析；模型可通过工具报错自纠 | **顺应**（原生工具协议；`executor.ts` 中的 `outputSchema` 只是插件自己的提交工具参数 schema，不是平台协议） |
| 保留并增强真实子代理、PTC、压缩、可观测性 | 使用当前公开 `ctx.subagents.startActivation`（平台自己的 `tool-subagent` 也用同一入口；`subagent/manager.ts` 内部走 `agents.create`）；保留子代理 catalog/面板/trace/compaction/usage | **顺应**（走平台公开高层接缝，不自建 Worker） |
| Agent/SubAgent 接口重构 | 不碰 `AgentLoop.create`、`agentCarrier`、`parentAgentOptionsForDelegation`；只依赖 `agents.get` + `subagents.startActivation` + `agent/created` | **顺应**（与平台保留的公开子代理 API 对齐） |
| 插件 API 趋稳、一切皆插件 | 用户可感契约保持；仅替换内部执行层；继续是三包插件形态；不要求平台恢复 Workflow/Ralph | **顺应** |
| 平台收编会话搜索、压缩、CUA 技能加载 | 不覆盖平台 `session-query-sqlite`；不重复造搜索/压缩；子代理使用平台 compaction；不抢 CUA 技能 | **中立/顺应**（公共能力留给平台） |
| 子代理继承上下文/preset、团队开关 | **任务子代理固定 `agentPreset:'standard'`**，不继承父会话的 PTC/chat preset 与工具面；仍用 `parent` 启动真实子代理 | **局部逆流/有意隔离**：为避开 PTC 父会话继承 PTC 子代理触发平台 `run_code`/沙箱卡死，以及 chat 父会话受限工具面；代价是失去父自定义 persona/工具继承，需在平台修复 PTC 后重新评估 |
| 辅助模型配置、Auto Review 集中化 | 0.80 **未接入**平台辅助模型配置；`evolution` 复核/审批（内容质量 + 写入审批）与平台 Auto Review（工具权限审查）是不同域，仍各有模型/配置入口 | **未跟进（灰区）**：不是功能冲突，但长期有两套配置/命名混淆与重复维护风险 |

## 4. 结论与后续建议

- **主线顺应**：0.4 的两个强制破坏点（移除子代理结构化输出、Agent/SubAgent 重构）我们正面接住；Workflow/Ralph 被砍后，我们把领域编排收在插件 `agency/`、用真实子代理实现，这正是文章给出的插件路线；不是逆流。
- **需要诚实标注的三点**：
  1. **固定 `standard` 子代理**是对平台“子代理继承上下文/工具面”趋势的局部背离，根因是平台 PTC worker/沙箱卡死（见 `POSTPUBLISH-SUPPLEMENTARY.md` §2；上游社区讨论 #3434/#9818/#11545/#11664）和 chat 工具面限制；保留为兼容性/隔离选择，不包装成趋势本身。
  2. **`evolution_job_submit` vs 读取最终回复**：不是恢复已删 `outputSchema`，但属于插件自有的结构化提交协议；若上游进一步收紧子作用域工具或结果协议，需要迁移。当前 0.4.0-rc.1 实测/655 tests 通过，是可辩护的原生工具实现选择。
3. **辅助模型/Auto Review 尚未对齐**：后续若平台提供面向插件的辅助模型配置/服务，优先接入并统一命名（平台“自动审查”=权限审查；evolution“复核”=内容质量复核）；不要重复实现平台权限审查。

## 0.81.0 补充（2026-12-29）

- 0.81.0 不涉及平台线升级；回退/重构 review aux 请求路径以恢复严格父请求前缀缓存复用（父消息/工具/采样参数原样、父 assistant reasoning+replayState 回放、review 工具经 developer tool-addition + 扩展 toolHistory 追加），并打断失败结果通知→通知回合→再复核的确定性自激；保留 analyzers/view/设置/白名单/deep review/agency/inject 等 AUX 功能。证据见 `audits/0.81.0/IMPLEMENTATION-EVIDENCE.md`。此项不是平台 0.4 方向变更所迫（v0.69.1 冻结前缀实现在同平台线即可用），属插件自身 v0.71.0 回归的纠正。
- **不建议**：为追“全插件”叙事而把领域编排进一步抽象成通用 Workflow/Ralph；那正是上游刚删掉的层。保留“领域任务 + 真实子代理 + 原生工具提交”的分工即可。
- 机器升级过程（0.4.0-rc.1 安装、pnpm 硬链接 store 事故、web 工作区重叠修复）见工作区留档 `D:\dsh\_upgrade-0.4.0-rc1\HANDOFF-2026-12-28.md`（不进仓库）。
