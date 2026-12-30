# 功能指南

dsh-evolution 把项目事实写入记忆，把可复用流程保存为技能，并提供复核分析、技能合并、生命周期整理、维护扫描、写入审批和诊断。当前版本 **0.83.0**（原生适配 DSH `0.4.0-rc.2`；npm `next`；DSH `0.4.0-rc.1` 线使用 0.82.0，DSH `0.3.0-rc.5` 线使用 0.79.0，`latest` 为 0.77.0 / rc.4）；本文以当前源码树为准，两类状态要分开看：

- **运行时可用的路径**：由 row 装配并由命令/工具/路由/查询直接触发的行为。本文标为“可用”。
- **受端口/配置约束或未接的边界**：缺少宿主事件、模型、子代理或会话端口时返回明确的 typed 错误或空结果，不会伪造成功。汇总见[能力边界与明确结果](#能力边界与明确结果)。

写操作都经过同一条 `TxPlan → apply` 写链；需要人审或延迟决策的写入落 `proposal` 表，等待 `/evolution approve` 或工作台。审批默认关闭，所以下文“默认直接写”指 `evolution-approval.enabled=false`。

### 预设与工具过滤（DSH 0.4.0-rc.2 原生语义）

插件不再自己维护“哪些预设要隐藏家族工具”的名单：工具可见性由 DSH 预设的原生 root 决定。`0.4.0-rc.2` 的 `chat` 预设用 `tool-registry-native` 的 `allow: [web_search, web_fetch]` 原生过滤掉家族工具；`standard` / `ptc` / `cordis` 仍可见，`minimal` 按平台默认可见。`skills.usage.sessionScoped` 与 `review.sessionScoped` 使用同一个公开 `tools.get(name, agent)` 探针，探测不通过就跳过 usage 计数与自动复核（分别记 `usage.scoped-probe-miss` / `review.scoped-probe-miss`）；手动命令与工作台不受影响。细节见 [tools.md](tools.md#预设工具可见性与原生过滤)。

### 能力状态总表

| 能力 | 当前可用的入口 | 边界 / 未接 |
|---|---|---|
| 记忆 | `memory` 工具、`memory.view`、预算/威胁/审批门、`skills refresh` 同步外部记忆、`evolution-memory` systemPrompt 自动注入 | — |
| 技能读写 | `skill_manage` 14 actions、平台 `skill` 工具/provider、`skill history/undo/restore/pin/unpin` | 自动触发复核写入 |
| 搜索 | `skill_search`、`/evolution skills refresh` | discovery 域卡片/裁剪投影/`skill-domain` 已按 DCR-12 退役（skill-search.mode/domain-map 无运行时消费者） |
| 健康 | `/evolution skills health`、`skillHealth.rows`、`review.view` findings/quality | 独立 `skill-health` 行（出厂禁用） |
| 维护 | `/evolution maintain`、`status/report/handoff/cancel`、handoff 在 run 结束时经 systemPrompt section 一次性注入（24h TTL，读取即清除） | 旧内核 GC/备份/重建接口已删除；E2 Vault retention/backup 待切 runtime；无自动 GC |
| 复核/反馈 | `skill_manage feedback`、`review.view` 分析器、`/evolution replay`、自动 turnEnd→inject/aux 投递、`/evolution review|learn` 注入、`/evolution review --deep --skills` Agency 子代理任务 | 深度复核通过真实子代理任务（结果经 `evolution_job_submit` 提交）；aux 工具执行仍限于三工具 allowlist |
| 合并 | 确定性 `merge scan/candidates` 读模型、`merge undo`（已有合并事务）、`merge pair --target --mode` 经 `merge.author` Agency 子代理任务 + AuxModel 二次复核生成待批 Proposal | 无平台 subagent 时 `NEEDS_LIVE_SESSION`；不创建旧 merge run lease |
| 整理 | `/evolution curator run|pause|resume|status|report|scope|restore|consolidate|nominate <skills...>`、`curator.*` ops、`mutations`、60s 自动 tick、平台 llm 提名、`curator.nominate` Agency 子代理任务 | 平台 llm 端口不可用时 typed unavailable |
| 审批 | `evolution-approval.enabled`、`pending/approve/reject`、`pending/view/preview`、工作台待批、restage 重暂存 | `release` 已按 DCR-12 退役；旧 lease 已删 |
| 学习图 | `/graph`、`detail`、`edit`、`delete` | 图数据无持久化（每次读 DB） |
| 诊断 | `/evolution doctor`、`params`、`diagnostics.view` | `lock`/`host` 事实为 `unknown` |
| 工作台/设置 | 工作台 10 页、技能库正文/历史 Markdown 预览、版本差异“改动预览 | 两版正文 | 原文”、设置页 7 张 configForms 行卡、8 语 | 审批预览/合并正文仍纯文本；工作台仅 Web 端真机验收（桌面端未验收）；部分运行面依赖外部模型/子会话/搜索 provider，缺失时返回 typed 错误或空结果 |

任务子会话写保护：运行中的 Agency 任务绑定 `childSessionId` 时，其 `skill_manage`/`memory` 工具写调用返回 `[PROTECTED] {reason:"job-child-read-only"}`（E2 授权层同义 `JOB_READ_ONLY`）；平台 `skill`/文件读工具仍可读取技能与技能资源。

### Agency 任务交付（0.80.0，DSH 0.4）

DSH `0.4`（`0.4.0-rc.1` 起）删除了子代理结构化输出协议（`outputSchema` / `result.structured`）。深度复核、合并作者、整理提名三个任务仍运行在**真实 spawn 子代理**中（保留子代理面板/目录、persona、系统提示、AGENTS.md、委派段、压缩、route/cwd/策略、配额与读证据）；子代理由平台 `spawn` 的独立 `agentPreset` 固定为 **`standard` preset**（不继承 PTC/chat 父预设：PTC 的 `run_code` 嵌套调用在 0.4 会卡住宿主，chat 预设缺少 `skill` 等读工具），结果交付改为：

- 运行时在 `agent/created` 时给该任务子代理的作用域注入一个 `evolution_job_submit` 工具（父/主 Agent/其它子代理不可见）；子代理用平台的 `skill` 工具读取被点名的技能及其资源，完成后调用一次提交工具，参数为与旧 output 完全相同的对象（`{summary,findings}` / `{target,content,sources,supportFiles?}` / `{summary,nominations}`）。
- 提交工具内执行完整的旧业务校验（范围、目标/来源匹配、support 路径、非空、256KiB 结果上限）；校验失败作为工具错误返回，模型可修正后再提交；首个合法提交被锁定；成功后调用平台 `exec.concludeTurn()` 收尾。最终 assistant 文本只是摘要，不解析、不用于结果。
- 成功条件仍是原生子代理 `stopReason=completed` 且存在合法提交；无提交或未完成 → `JOB_FAILED`（与旧 Job 失败路径一致）；对象交回后下游校验失败 → `JOB_OUTPUT_INVALID`；120s 超时、并发 1、busy、取消、active-child 与 `childSessionId` 绑定保持不变。合并提案/AuxModel 二次复核/审批/undo、复核/整理文本拼装与 run 记录字段不变。
- 任务提示要求子代理用 `skill` 工具取证，并明确不要在任务中调用 `skill_manage`/`memory` 或 shell 探索工作区；同时在任务子代理作用域调用 `tools.restrict({deny:['pwsh','bash','terminal']})` 并 **fail-closed**（无法建立作用域限制的任务不启动）。写工具按旧规则被 `job-child-read-only` 拒绝。`terminal_*` 系列工具与第三方 cua 工具未列入 deny；standard 预设默认不挂这些工具，但额外安装了 terminal/cua 插件的 profile 仍可能暴露它们。这是内部任务子代理工具面的收紧，不新增/删除用户命令、配置或页面；`evolution_job_submit` 不是主 Agent 的模型工具。标准、PTC、chat 三种父预设的真实模型冒烟（deep/nominate；合并作者为标准预设）均通过，无宿主卡死。
- `docs/tools.md` 只列主 Agent 面向的工具；`evolution_job_submit` 是任务子代理内部交付工具，不在主 Agent 工具目录中。

### 模型白名单模式（0.79.0）

**何时用**：只想让指定模型触发自动复核、执行技能整理/改写，或通过记忆/技能工具写入插件数据时开启。默认关闭，行为与旧版一致。

**配置**：设置页「能力进化」→「会话回顾」卡底部的「白名单模式」子节：打开选择模型（来自当前 provider 的模型目录，可多选）、保存选择、切换开关、恢复默认。底层两个字段是 `review.modelWhitelistMode`（默认 `false`）和 `review.modelWhitelist`（`{provider, model}` 数组，默认 `[]`，按 provider/model 归一、去重）；两个字段经同一 configForms 表单写入并实时生效（`applies: live`），不需要重启宿主。`/evolution params` 的 C2 参数目录仍为 99 项，白名单两字段是 1.0 新增的 V1 设置，不在旧 C2 目录内。

**白名单开启时**：
- **复核**：只有本次回合实际使用且全部在白名单内的模型（`assistant-message` 路由证据；未知路由不猜）才能触发 aux 自动复核；allow 时固定使用该回合最后路由执行，冻结父请求前缀的请求头模型路由必须与该固定路由一致（不一致跳过并记 `route-mismatch` 诊断）。名单外、空名单、配置无效、白名单读取失败都跳过并记诊断，不调用模型。`reviewMode=inject` 时不自动触发（aux 专属）；关闭白名单或 `reviewEnabled=false` 走旧行为。foreground 判定仍先于白名单；非 completed 回合仍原样 `turnEnd`。
- **写入门**：`tools/pre-execute` 前置拦截 `memory` 工具与 `skill_manage` 的写 action（只读 `inspect`/`review` 与 `skill_search` 等放行）；路由证据优先取工具调用所绑定的模型，其次平台 projection 的 `lastUsed`、`EpochHeader.config`。路由未知、名单外、空名单、配置无效或读取失败一律 fail-closed 返回 `[PROTECTED] … (reason:"model-whitelist")`，并记 `model-whitelist.tool-denied` 诊断；白名单关闭时不拦截。门挂载失败时运行时行抛错并记 `model-whitelist.attach-failed`，不会静默放行。
- **整理与技能改写**：`curator.run` 的模型提名（`llmReview`）与 `condense` 走同一治理 gate：allow 用指定路由、名单外/未知/读取失败跳过模型步骤并给出白话原因（确定性整理、归档、合并计划照常执行）；`off`/legacy 模式仍走原路径。
- **可观测与降级**：`review.view` 附带 `whitelist` 快照（含模型目录）与 `lastRunDegraded`/`degraded`；`curator.view` 附带 `llm` 报告与 `reportDegraded`。读取失败时 UI 显式报错/提示上次结果不可用，不显示成“没有记录”。`/evolution curator run|report` 在 skipped 时打印跳过原因 + 确定性计数。

**边界**：白名单只约束本插件的自动复核、整理/改写与 `memory`/`skill_manage` 写工具，不是全宿主模型权限系统；平台自带工具、其它插件与命令行写文件不在此门内。模型目录读取失败时仍可编辑已保存的名单。

## 记忆

**何时用**：保存跨会话稳定的项目事实、环境约定和用户偏好；不要把任务进度、临时 TODO、已完成工作日志写进记忆。

**入口**：

- 模型工具 `memory`（仅 all；host 不注册）：参数见 [tools.md](tools.md#memory)。
- 读模型：`memory.view` 查询（工作台记忆视图），`/evolution doctor` 的 home 计数；`/evolution params` 查看预算。
- 注入：每轮把预算内的 `MEMORY.md`/`USER.md` 快照经平台 systemPrompt normal section（`evolution-memory`，order 700）注入；无 systemPrompt 平台端口时不注册，渲染异常降级为空串。`memory.files.enabled=false` 时不注册该 section。

**文件与根**：项目记忆 `MEMORY.md`、用户画像 `USER.md`，默认物化在 `<DSH_HOME>/memories/`（`memory.root` 可改；DB 是权威，文件是物化视图）。`memory.provider` 只支持内置 `files`；设成其他值会在启动时记 `memory.provider-unavailable`，工具调用返回 `MEMORY_PROVIDER_UNAVAILABLE`。`memory.files.enabled=false` 时工具返回 `MEMORY_UNAVAILABLE`。

**预算**：默认 `memoryTokens=800`、`userTokens=500`，按估算 token 计（UTF-8 字节 ÷ 3 与码点 ÷ 4 取大值，不按语言调阈值，也不等于 provider 精确 usage）。显式设置 `memoryChars` / `userChars` 后该行走字符口径（默认上限 2200/1375）。写入前检查整批结果，超出返回 `BUDGET_EXCEEDED`，不静默截断；可在同一批里先删/改旧条目。调低预算后若已有单条超限，替换会被超限保护拒绝，删除是恢复通道。用量约 80% 后有存储提示。

**批与冲突**：一次调用可带 `operations[]`（1–64 项）原子执行；`add` 去重后为空时返回 `NOOP`（不写事务）；`replace`/`remove` 用 `old_text` 匹配唯一条目，找不到或不唯一是 `PLAN_INVALID`；`facts`/`content` 两者非空且不同直接拒绝。外部直接改 `MEMORY.md` 会在同步时导入为 external 版本或报冲突（`MEMORY_DRIFT`/`MEMORY_OVERSIZE` 等见 [errors.md](errors.md)）。

**审批**：`evolution-approval.enabled=true` 且 `stageForeground` 未关时，前台 memory 写入落待批，返回 `pending_id`；批准时才应用存储的计划。

## 技能与技能库

**何时用**：把可复用的流程、约束或检查清单做成技能，供模型通过平台 `skill` 工具按名称加载；把过长的 `SKILL.md` 拆到 `references/`。

**入口**：

- 写：`skill_manage` 工具 14 actions（all；见 [tools.md](tools.md#skill_manage)）；`/graph edit|delete` 的技能节点写入；`/evolution skill undo|restore|pin|unpin`。
- 读：平台 `skill` 工具（由 `skills` 行注册 `SkillProvider` 提供候选与正文）；`/evolution skill history`；`/evolution skills health`；查询 `skills.detail`、`history.*`。
- 同步：`/evolution skills refresh` 显式做 `scope:all` 的外部同步（hash 模式，15s 等待），刷新缓存并返回 imported/deleted/issues/rev；平台 `skill` 工具的 `list`/`get` 内部做短同步（list：fast/50ms；get：hash/150ms，`skipIfBusy`）。

**发布规则**：技能目录名即身份（`skillId`），必须匹配 `^[a-z0-9]+(?:-[a-z0-9]+)*$`；`SKILL.md` 的 frontmatter `name` 必须与目录名一致（`SKILL_NAME_MISMATCH`）。发布比旧版保守：名称合法、描述非空、frontmatter 可解析、正文非空才进入 provider 候选；不可发布项记 `provider.unpublishable`。`skills.catalog.enabled=false`（host 与显式关闭）时不注册 provider，平台 `skill` 看不到家族技能。

**provider 语义与限制**：`list` 返回 `{candidates, complete}`；同步忙、读失败、存在 issue/skipped、不可读行或同步 >200 项（`maxItemsPerSync=200`）时 `complete:false`，平台不会缓存该观察；`get` 只对通过过滤的技能返回正文，缺失/不可发布/不可读返回 `undefined`。provider 是全局注册，不能按会话裁剪；`includeSkillNames`/`excludeSkillNames`/`modelInvocable`/`userInvocable` 是行级配置，`skill_search` 另有家族侧筛选。平台缓存由 `contentRevision` 变化触发 `invalidate`，跨进程另有 `RevisionWatcher` 轮询（约 1s）。

**历史与恢复**：每次提交的 `create/update/patch/restructure/extract/delete/merge/consolidate/undo...` 在 `tx`/`tx_op` 与内容版本中留痕；版本号是 `tx.rev`。`skill undo` 默认恢复上一版本正文；`--to v<N>` 指定版本（恢复查找不受可见历史 500 窗口限制，可解析更早的既有事务）；`--unit <id>` 按事务单元恢复正文与支撑文件；`--to` 与 `--unit` 互斥。`skill restore` 从归档恢复且不要求审批（`skill.restoreFromArchive` 是免审批 kind）；归档技能由 `skill_manage delete`（带 `absorbed_into` 时豁免裸删确认）或 curator 归档产生。普通 undo 只回退正文；历史记录不是 best-effort：1.0 通过事务内 `tx_op`/`content` 记录，写入失败不会留下“已写但无历史”的成功回执；旧 GC/版本保留裁剪已删除，当前不会自动裁剪版本；内容缺失仍 `UNDO_UNAVAILABLE`。

**错误**：`SKILL_NOT_FOUND`、`SKILL_ALREADY_EXISTS`、`SKILL_NAME_MISMATCH`、`SKILL_EDIT_NOT_FOUND`、`SKILL_AMBIGUOUS_EDIT`、`SKILL_INVALID`、`BUDGET_EXCEEDED`、`READ_REQUIRED`、`STALE`、`PROTECTED`、`THREAT_BLOCKED`、`SKILL_CONFIRM_DECLINED` / `SKILL_CONFIRM_TIMED_OUT`、`SUPPORT_CHANGED`、`TARGET_*`（合并目标策略）。

## 搜索与发现域

**何时用**：技能数量多、不确定哪个技能覆盖当前任务时，先用 `skill_search` 找候选，再用平台 `skill` 按名称加载正文；搜索结果只是摘要，不是正文。

**入口**：`skill_search` 工具（all；`skill-search.searchEnabled=false` 不注册）。参数 `query`（必填）、`limit`（默认 3，钳到 1–20）。检索用 MiniSearch 索引名称/描述/`whenToUse`；CJK 与 ASCII 都支持。返回 `{results, truncated, fallback?, stale?, degraded?, hint?}`。

**约束**：没有会话/工作目录时返回 `degraded:true` 与提示（搜索需要 `workingDirectory.ensure` 解析 cwd）；服务异常降级为提示，不抛给模型。空结果不代表技能不存在，完整目录仍可用。`allowedSkillKeys` 是调用方服务选项，模型不可控。

**发现域（discovery）**：`skill-search.mode`、domain-map artifact、`/skill-domain` 命令、`/skill-domain generate` 及 map/generation/policy 配置已按 DCR-12 退役，不再注册或读取；搜索只保留 `skill-search.searchEnabled` 与显式 `allowedSkillKeys` 限制。

**错误**：`SEARCH_QUERY_TOO_LONG`、`PLAN_INVALID`（参数类型）；搜索失败以 `degraded` 结果呈现。

## 健康与维护

### 技能健康

**何时用**：观察技能库的结构问题（重复标题、超长行、缺失指针、引用不可解析、描述过长、使用证据不足等），决定是否需要整理或合并。

**入口**：`/evolution skills health`；查询 `skillHealth.rows`（`limit` 默认 200、最大 200）；`review.view` 的 findings/quality；工作台健康视图。`skill-health` 行出厂 `disabled:true`；查询在独立行缺席时回退到运行时 `HealthService`。

**判定**：健康结论是派生的，不持久化；正确性口径见 `health-model.ts`。verdict 分为 `healthy` / `warn` / `needs-restructure` / `error` / `unreadable`；`scan.status` 为 `complete` / `partial`（无健康服务 fallback 为 `unavailable`），并携带 `unreadable` / `supportUnknown` / `supportIncomplete` / `truncated` / `reasons` 字段说明扫描缺口；`HealthRowsData.scan` 契约与 `HealthService.assessHealth().scan` 一致。`usageObserved=false` 时不要用 `view_count=0` 推断“没人用”；健康的三态是 `unknown`（无行/禁用）、`unobserved`（有行无 view）、`observed`。阈值来自 `curator.healthSoftBodyTokens`（默认约 7273）、`healthSoftBodyChars`、`healthStampDensityPerKb`、`healthChurnMinPatches`；`skill-authoring.skillContentChars` 是硬上限（默认 100,000 字符），`skillContentChars` 只能调低。

| verdict | 含义 |
|---|---|
| `healthy` | 规则全部通过 |
| `warn` | 有软性/结构告警（如正文超软上限、stamp 密集、描述过长） |
| `needs-restructure` | 建议拆小 SKILL.md、把内容移到 references/（正文超软上限且结构指标触发） |
| `error` | 技能不可发布/解析失败/引用/文件错误 |
| `unreadable` | 读不到正文/文件（不伪造 healthy） |

**13 个 probe 信号**（Diagnosis/facts 共用同一组计算器，只读，不产生新证据 id；退役的 `maintenance_probe` 读能力由 `skill_manage inspect`/Diagnosis 承接）：

| 信号 | 说明 | 级别 |
|---|---|---|
| `dedup_group` | 近重复技能组 | 库级 |
| `prefix_cluster` | 同前缀技能聚类（可疑的伞化/拆分候选） | 库级 |
| `usage_observed` | 使用观察三态；`view_count=0` 不是健康证据 | 库级 |
| `stamp_density` | 正文中版本/日期/commit 戳密度（<2000 字符正文跳过） | 技能级 |
| `body_size` | 正文体量（对照软/硬上限） | 技能级 |
| `dup_heading` | 重复标题 | 技能级 |
| `overlong_line` | 物理行 ≥1500 字符 | 技能级 |
| `pointer_missing` | 正文引用的支撑路径缺失 | 技能级 |
| `citation_resolution` | 引用不可解析/悬空 | 技能级 |
| `demand` | 需求证据（使用/反馈） | 技能级 |
| `narrow_name` | 名称过窄（碎片化技能） | 技能级 |
| `description_chars` | 描述长度 | 技能级 |
| `quality_low` | 质量分低于规则阈值（`LOW_QUALITY_THRESHOLD=0.3`） | 技能级 |

健康/维护报告只观察与提示，不自动修复；修复靠 `skill_manage patch/restructure`、curator 或 merge 的显式计划。

### 维护扫描

**何时用**：需要一份技能库体检报告、drift 漂移信号或 handoff 提示时；维护不自动修复任何东西。

**入口**：

```text
/evolution maintain [--facts] [--timeout=<ms>]
/evolution maintain status [<id>]
/evolution maintain report [<id>]
/evolution maintain handoff [<id>]
/evolution maintain cancel [<id>]
```

`maintain` 不带参数走 `maintenance.run`（mode=`run`，完整审计并落报告）；`--facts` 只做零写入的事实预览（mode=`facts`）。旧 `probe` 模式没有独立实现，已从枚举/命令/文档/配置彻底移除（显式 `mode:'probe'` 返回 `BAD_REQUEST`）。默认冷却 30s（`maintenance.maintainCooldownMs`）、超时 600s（`maintainTimeoutMs`）。单飞由 `run` 唯一约束保证；重复触发返回明确状态而不是并发跑两份。报告存为 `artifact` + `maintenance.report` 事件 + `run` 记录；handoff 返回一段提示文本（经 systemPrompt section 一次性注入，24h TTL，读取即清除），并记录 `maintenance.handoff`。

**reachability**：只做 DB 内三读——历史内容、报告 artifact、归档包；不读文件系统备份树（旧备份树读取在 1.0 无对应物）。不可读技能显式列入 failure；只有审计完整时才给 `no_issues`，否则不伪造“无问题”。

**错误**：运行中/冷却期内会被拒绝或返回 skipped 状态；超时可取消；`service unavailable` 表示 maintenance 行未挂载。

## 复核与反馈

**何时用**：需要汇总技能质量、负反馈、威胁命中、引用/健康/学习图/回放发现时，读 `review.view`、健康结果和反馈聚合；要调整自动复核间隔时改 `review.*` 设置。

**当前接线**：`ReviewService` 的 cadence/completion 计划由 `rows/review.ts` 消费平台 `session/event` 的 `turn/end` 驱动；`reviewMode=inject` 经 live agent 注入旧提示并走 notice inserted/claimed 窗口，`reviewMode=aux` 在 completed 回合边界同步冻结父请求前缀（请求头 config/tools、`deriveMessages()`、`toolHistory()`），由 `platform/review-aux` 用平台 `llm.stream` 原样重放父消息：父 system/用户/assistant/tool 消息不重建，父 assistant 的 reasoning 与 `replayState` 原样回放，父采样参数（provider/model/reasoningEffort/temperature/maxTokens/stop）沿用请求头；复核指令作为唯一追加的 user 消息，不追加顶层 tools、不新增 developer tool-addition、不扩展 `toolHistory`，不设 review `system` 覆盖。工具目录向模型提供完整父工具目录（不新增 review 工具），实际执行仍只允许 `memory`/`skill_manage`/`skill_search`（执行前拦截）。完成协议为最终 assistant 文本 JSON 报告（`{summary,memoryChanged,skillsChanged,unresolved}`），解析失败追加一次更正 user 消息，再失败 partial `invalid-report`；报告以父最后 assistant usage 的 cacheReadTokens 为基线记录首轮 cacheMiss/cacheReuseRatio。缺模型/工具端口或冻结前缀时记录 `aux-review-unavailable` 诊断。`/evolution review` 与 `/evolution learn` 继续走 live-agent 注入；`/evolution review --deep --skills=<id,id>` 启动 `review.deep` live-session Agency 子代理任务（要求会话 id，最多 4 个技能），输出经完整校验的 findings 与运行记录。已可用的是只读分析与反馈写入：

- `review.view` 返回 `{feedback, view}`：`feedback` 是按技能聚合的正/负计数、score、warn、lastNote；`view` 含 enabled/mode/settings/state/lastRun/findings/quality/warnings/generatedAt。
- `review.analyze()`（经 `evolutionReview.analyze`，服务层）汇总 threat、feedback、quality、citations、health、learningGraph、replay、activity 分析器报告；分析器开关来自 `review.analyzers.*.enabled` 与 `review.activity.enabled`（默认全开）。
- 反馈写入：`skill_manage action=feedback`（只记录负反馈，`problem` 枚举 `wrong|outdated|incomplete|unsafe`，`note` ≤20 字符）。写为单条 B 状态事务（`feedback.recorded` 事件 + usage meta），不改变技能内容；`skill` 字节与 `contentRevision` 不变。关闭 `review.analyzers.feedback.enabled` 时返回 `FEEDBACK_UNAVAILABLE`。评分公式为 `score = (positive - negative) / (positive + negative)`（新写入只累计负向，正向计数来自迁移的旧反馈；纯负反馈时 score=-1）；`qualityWarnThreshold` 默认 -0.25，`warn` 在 score 严格小于阈值时为真。旧 `feedback.json` 中 `kind=skill` 的历史反馈在迁移后以 `legacy.record` 折叠进 aggregate/quality/health；`FeedbackService.list()` 只列新事件。事件读取按 `feedback.recorded` 与 `legacy.record{legacyType:'feedback'}` 分页到最早事件，legacy 活动/hard-cap 不再挤掉旧反馈；HealthService 同样按 `legacyType='feedback'`/`'hard-cap'` 分页，超过 5000 条也保持完整。
- 威胁扫描：`threat` 分析器与 E2 `change/authorizer`（由 `VaultMemoryHome` 调用）共用同一扫描器；默认开启，`maxScanChars=65536`，`threatExemptLabels` 唯一落在 `review.threat.threatExemptLabels`；写入命中返回 `THREAT_BLOCKED`，注入/读模型命中会过滤并形成 withheld，不记注入证据。
- 质量：六因子评分供 `quality_low`、`review.view.quality` 与 curator 写回使用；阈值 `LOW_QUALITY_THRESHOLD=0.3` 只用于健康标记，不代自动删除。

**复核触发规则（服务层与 `rows/review.ts` 的 `session/event` 适配器已接通）**：

| 规则 | 默认 | 说明 |
|---|---|---|
| 实质回合 | 工具调用 ≥3、用户文本 ≥200 字符或助手文本 ≥500 字符，满足其一 | 只有实质回合才计入 cadence；阈值来自 `review.substantiveMinToolCalls`/`MinUserChars`/`MinAgentChars` |
| 记忆/技能间隔 | 10 / 10（`reviewMemoryInterval`/`reviewSkillInterval`） | 回合带对应领域信号时该领域 +1；无信号时加 `max(1, 工具调用数)`；达到间隔记待复核债务，在完成边界投递 |
| 完成通道 | `skillReviewTrigger=completion` 或 `both`；阈值 20 次累计原生工具调用（`skillReviewCompletionMinToolCalls`） | 累计所有完成回合的工具调用；同一完成边界不重复投递；`cadence` 默认不启用完成通道 |
| 并发与债务 | 最多 8 个复盘在飞；超出保留债务到下一个完成边界 | 债务/计数持久化在 `review.state:<sessionId>` meta；重启可续 |
| 执行预算 | 超时 300s、最多 12 轮、50 次工具调用（`review.reviewTimeoutMs`/`reviewMaxRounds`/`reviewMaxToolCalls`） | `aux` 执行器 in-process、冻结父前缀严格复用（header config/tools、消息、toolHistory、采样参数，仅末尾追加 review user 指令）、不追加父会话；完成协议为最终 assistant 文本 JSON 报告，解析失败一次更正后再失败 partial `invalid-report`；报告以父最后 assistant usage 的 cacheReadTokens 为基线记录首轮 cacheMiss/cacheReuseRatio；失败/超时回滚 completion one-shot，下一边界重试 |
| 通知窗口 | 自动 review 的 notice 投递 | 经 live agent.inject/followup 投递 notice 并记录 inserted/claimed；无会话/无端口时不伪造投递。`reviewNotice` 控制 aux 结果通知：默认 `errors` 只注入未完成结果（partial/failed/aborted/timeout），`completed` 默认不注入；`all`（全注入）才注入 completed；`off` 完全关闭。`reviewWakeInject` 控制延后通知的投递方式。结果通知文本简短直接：失败时附失败码/原因（去换行，详情最多 160 字符）。只由结果通知打开的回合（无真实用户输入；平台注入的 `skill-catalog`/`time-context`/`runtime-context` 等上下文 user 消息不算真实输入）不触发也不推进自动复核，避免失败→通知→再复核循环 |

**分析器（只读）**：threat（写入与内容扫描）、feedback（负反馈聚合与质量阈值）、quality（六因子）、citations（引用解析）、health（结构健康）、learningGraph（`/graph` 数据源）、replay（计划比较）、activity（`review.activity.enabled`，记录/回填）。`review.view` 聚合 findings/quality/warnings；`review.analyze()` 返回完整报告。

**入口**：`/evolution replay`（见下）、`/evolution skills health`、`/evolution curator status|report`（质量写回）、`review.view`、`curator.view`、`skill_manage feedback`。

**限制**：自动 `review` 的 delivery 已接 live-session 端口：inject 经 `agent.inject`，aux 经 `platform/review-aux` 的冻结父请求前缀 + 平台 model/tool 端口（模型看到完整父工具目录，不新增 review 工具；执行时只允许 memory/skill_manage/skill_search）；无 live agent/model 端口或未捕获到冻结前缀时返回/记录 typed 不可用，不伪造投递；`reviewNotice`/`reviewWakeInject` 等既有 notice/wake 配置仍由 `ReviewService` 与 `auto-delivery` 读取。失败没有独立熔断配置：失败只保留债务，在下一个真实 completed 回合重试并最多产生一条简短通知；只由结果通知（可带平台注入上下文）打开且无真实用户输入的回合不触发复核，因此不会自激成环。

## 合并

**何时用**：两个技能内容重叠、需要合成一个伞技能或把窄技能并入已有目标时。合并是显式动作，不做后台默认扫描。

**入口**：`/evolution merge <verb>` 转发给 `MergeService`；子命令集合：`scan|candidates|pair|pending|approve|reject|cancel|discard|undo|status|report|doctor|runs|skipped|resume|reconcile`；合并视图走 `merge.view|rows|body|history` 查询与 `merge.decision` 写 op；`merge_stage` 模型工具已按 DCR-12 退役，合并作者改由 live-session `merge.author` Agency 子代理任务 + Proposal 承接。

| 子命令 | 当前行为 |
|---|---|
| `scan` / `candidates` | 确定性预筛；输出候选对、评分、理由、准入/排除计数 |
| `pair <a> <b>` | 需会话；经 live-session `merge.author` Agency 子代理任务 + AuxModel 生成待批 Proposal；无平台 subagent 时 `NEEDS_LIVE_SESSION`，不建旧暂存/行 |
| `approve <rowId>` / `reject <rowId>` | 需会话；对 pending merge Proposal 做 `home.decide` |
| `cancel [<rowId>]` | 取消指定或全部 pending merge 计划 |
| `discard <rowId>` | 取消指定待批行（必须给 id） |
| `undo --run <runId\|txId>` | 按事务撤销合并（恢复目标/来源/归档） |
| `status [<rowId>]` | 队列计数与 pending 行；无 id 时汇总 |
| `report [<rowId>]` | 说明合并结果记在 tx/`merge.applied`/history；有 id 时列待批行摘要 |
| `doctor` | 队列、screening、authoring、配置与恢复账本状态 |
| `runs` | 1.0 无 run 账本，说明文本 |
| `skipped` / `skipped --restore` | 1.0 无 skipped 账本，说明文本 |
| `resume` / `resume --clear <rowId>` | 无暂存树可恢复；`--clear` 等价取消该待批行 |
| `reconcile` | 无 pair 账本/暂存索引，说明文本 |

**当前行为（诚实口径）**：

- `merge scan` / `merge candidates`：运行确定性预筛（名称/描述/引用/usage/归档等可解释特征），输出候选对、评分与理由、准入/排除计数。不依赖本地模型目录；旧 `mergeModelsRoot` 与 vendor 引擎已退役（`RETIRED_CONFIG`）。
- `merge pair <a> <b> --target <name> --mode <merge-into-existing|create-umbrella>`：要求会话上下文；平台 subagent 可用时经 `merge.author` Agency 子代理任务生成合并稿并强制为待批 Proposal；无平台 subagent 返回 `NEEDS_LIVE_SESSION`。`merge_stage` 工具已按 DCR-12 退役，历史工具名不再注册。
- `merge approve|reject <rowId>`：需要会话上下文；对 `pending` 的 merge Proposal 做 `home.decide`。`mergeApproval=false`（默认）时正常路径不经待批；没有作者端口时不会产生新的待批行。
- `merge undo --run <runId|txId>`：按 `tx.undo_of` 撤销整次合并事务（恢复目标与来源、回滚归档），输出 undo tx 与 rev；没有可撤销内容时返回失败原因。
- `merge cancel [<rowId>]` / `discard <rowId>`：取消（或丢弃）待批 merge 计划；无 id 的 `cancel` 取消全部待批计划。
- `runs`/`skipped`/`reconcile`/`resume`：1.0 无 pair 账本、无 unit journal、无 skipped 队列；这些子命令返回说明性文本（不报错），`resume --clear <rowId>` 等价取消该待批行。
- `merge doctor`：报告队列计数、screening=deterministic、AuxModel 二次复核（platform llm，可用时在作者稿进入计划前复核）、authoring 可用性、merge 配置、无恢复账本。

**策略与质量**：合并计划由 `MergeTargetPolicy` 决定目标（新建伞/并入已有目标/拒绝），保留目标独有内容由作者输入、计划构建与 `TARGET_*` 校验共同保证；`TARGET_CONTENT_LOST` 等 6 个码见 [errors.md](errors.md)。golden 集覆盖 19 个技能 / 171 对，阈值 recall 1.0、precision ≥0.85、hard-FP ≤2、候选 ≤20、4/4 must-hit；当前测试报告候选 9、TP9/FN0/FP0、recall 1.0、precision 1.0、4/4。golden 是内部门禁证据，不是自动预筛对任意库的承诺。

**错误**：`TARGET_MISSING`、`TARGET_TAKEN`、`TARGET_NOT_MANAGED`、`TARGET_PROTECTED`、`TARGET_PROTECTION_UNKNOWN`、`TARGET_CONTENT_LOST`、`SESSION_REQUIRED`、`NEEDS_LIVE_SESSION`（文本/typed）、`PLAN_INVALID`、`STALE`。

## 整理器（curator）

**何时用**：定期把长期未用的技能标 stale/归档、按质量写回、生成 consolidation 计划、抑制某些技能不参与生命周期；或在整理前查看范围。

**入口**：

```text
/evolution curator run|pause|resume|status|report|scope|restore|consolidate
/evolution curator nominate <skill> [<skill>...]
```

查询 `curator.view`（`{status, suppressed}`）；写 op `curator.run|pause|suppress|unsuppress`；`/evolution mutations` 列出最近 5 条技能变更记录。抑制不删除技能，只是让整理器跳过该名称；`unsuppress` 恢复。

**行为（当前接线）**：`/evolution curator run` 带 `ignoreGates:true` 立即跑一次确定性生命周期；`/evolution curator pause|resume|status|report|scope|restore|consolidate` 读写暂停状态、报告与范围。默认配置：间隔 168 小时、stale 30 天、archive 90 天、`qualityWarnStaleAfterDays=7`、`minIdleHours=2`、`minIdleFailOpen=true`、`llmReview=false`。`archiveAfterDays < staleAfterDays` 时读设置会纠正为 `staleAfterDays` 并告警一次。候选受创建时间、使用记录、pin、保护名单、`manageUnmanaged`、`pruneBuiltins`、`referencedSkillNames` 与引用关系约束；`plan` 是归档/整理计划，删除一律走归档（`.archive`），可用 `/evolution skill restore` 恢复。

- 每次归档/consolidate 都经 `VaultMemoryHome` 转换并由 E2 `change/authorizer` 授权（旧 `WritePolicy` 注册处理器已删除）；consolidate 是单事务的多源归档+目标写入（`skill.consolidate`），失败不做半树回滚以外的补偿；`pin`/保护在提交事务内重新校验。
- `suppressed` 列表与 `curator.state` 存于 `meta`；报告以 `artifact`/`report` 返回；`curator scope` 给出 managed/watched/exempted/protected 等集合。
- `llmReview=true` 时使用 `platform/curator-model` 挂载的平台 LLM 端口；无 llm 端口时返回 `NEEDS_LIVE_SESSION`，确定性规则照常执行。`curator nominate <skills...>` 另行启动 `curator.nominate` live-session Agency 子代理任务（需会话 id，最多 4 个技能），结果经完整校验后进入运行记录。
- **自动定时器**：`rows/curator.ts` 每 60 秒检查 `curator.enabled`/`curator.autoStart`，满足时调用服务 `run()`；暂停、间隔、minIdle、首次基线与单飞仍由 `CuratorService` 自身的门判定。手动 `/evolution curator run` 继续使用 `ignoreGates:true`。

**已退役的入口**：`/evolution propose`、`/evolution restore`、`/evolution migrate state`、`/evolution release` 已按 DCR-12 从命令表移除；恢复改用逐事务 undo/restore 与 `/evolution skill restore`。

**错误**：`SERVICE_UNAVAILABLE`（curator 行未挂载）、`PLAN_INVALID`、`STALE`、`PROTECTED`、`PROTECTION_UNKNOWN`、`NOOP`、`NEEDS_LIVE_SESSION`（LLM 提名）。

## 审批与确认

**何时用**：希望把可暂存的 memory/skill 写入交给人工决定时；或者需要一个可审计的待批窗口（带过期）时。

**开关与通道**：

| 通道 | 配置 | 作用范围 |
|---|---|---|
| 普通写入审批 | `evolution-approval.enabled`（默认 false）、`evolution-approval.stageForeground`（默认 true）、`evolution-approval.pendingTtlMs`（默认 0） | 可暂存的 memory/skill 写入与 `/graph` 写入；`stageForeground=false` 时只拦后台写入 |
| 技能写入确认 | `skill-authoring.skillWriteConfirm`（`auto|ask|timeout`，默认 auto）、`skillWriteConfirmTimeoutSeconds`（默认 120） | 前台 create 与裸 delete 的即时确认；与待批队列独立 |
| 合并审批 | `merge.mergeApproval`（默认 false） | 合并记录是否进入待批 |
| 工作台二次确认 | `evolution-approval.approvalConfirm`（`auto|ask`，默认 auto） | UI 批准前是否再确认一次；命令与路由直接决定 |

**Proposal 模型**：待批不是独立队列，就是 kernel `proposal` 表（`home.propose`）。`approve` 只应用已经存储的计划并重新校验输入/策略，不接受调用方另传计划；过期（`pendingTtlMs>0` 且 `createdAt+ttl < now`）的待批按拒绝关闭、不执行；`applicable=false`（只读/owner-gap）只能 reject/cancel。状态为 `pending|applied|stale|rejected|cancelled`，没有持久 `approved`/`executing`。

| 当前状态 | 允许动作 | 结果 |
|---|---|---|
| `pending` 且 `applicable=true` 且未过期 | `approve`/`reject`/`cancel` | `approve` → 重校验 → 应用 → `applied`（失败则 `stale` 或返回 typed 错误）；`reject`/`cancel` → 清 plan 并关闭 |
| `pending` 且 `applicable=false` | `reject`/`cancel` | `approve` → `PLAN_NOT_APPLICABLE` |
| `pending` 且已过期（TTL>0） | 不可 `approve`；可用 `reject`/`cancel` | 视为 `rejected`（`ttl_expired`）；`approval.preview` 返回 `PROPOSAL_EXPIRED`/`available:false`；`approval.pending{status:'all'}` 列出该行且仅投影 `reject/cancel` |
| `stale` | 不可 `approve` | 需重新生成计划；`approval.preview` 返回 `PROPOSAL_STALE` |
| `applied`/`rejected`/`cancelled` | 无 | 终态；再次决定返回 `PROPOSAL_NOT_PENDING` |

**入口**：`/evolution pending [--detail]`、`/evolution approve <id>`、`/evolution reject <id>`；`approval.pending|preview|approve|reject|cancel` ops；工作台“待我确认”。`/evolution release <id>` 与旧 `approval.release` 已按 DCR-12 退役（命令/op 不再存在）；`approval.restage` 已重做为可执行 op（stale history.undo/restore 与 stale skill 写计划可重新提案，其他计划 `PLAN_NOT_APPLICABLE`）。

**操作员守卫**：`ApprovalService` 的 `approve/reject/cancel`（含 `decide`）只接受 `user` 或 `system` actor；模型 actor（`session`/`agent`）或其他非操作员会被拒绝为 `PLAN_INVALID{reason:'approval-actor-not-operator'}`，且发生在 TTL 扫描/决定/证据记录之前。路由与命令固定以 `{type:'user'}` 操作，因此模型工具面没有批准入口；批准后写入证据仍记计划原 actor（模型或用户），不是“操作员的读”。

**合并与整理不走普通审批**：curator 的归档/consolidate 直接用计划与保护校验；merge 的待批由 `mergeApproval` 控制。`/evolution pending` 只列 proposal 表里的待批行。

**确认（工具内）**：`skillWriteConfirm=ask` 走 `userQuestions.ask` 真实端口；`timeout` 超时取消；无人值守/无 prompt 可显示时按保留语义放行并记 `CONFIRM_UNAVAILABLE` 警告（不伪造确认）；被拒绝返回 `SKILL_CONFIRM_DECLINED`。`absorbed_into` 的归档豁免裸删确认。

**错误**：`PROPOSAL_NOT_FOUND`、`PROPOSAL_NOT_PENDING`、`PROPOSAL_STALE`、`PROPOSAL_EXPIRED`、`PLAN_NOT_APPLICABLE`、`PLAN_INVALID`、`APPROVAL_REQUIRED`、`NOT_SUPPORTED`。

## 学习图（`/graph`）

**何时用**：查看技能与记忆节点之间的关系，或直接修改/删除某个节点对应内容。

**入口**：`/graph`（目录）、`/graph detail <nodeId>`（只读）、`/graph edit <nodeId> <text>`、`/graph delete <nodeId>`。`/graph` 只在 `review.analyzers.learningGraph.enabled` 为真且图服务可用时注册（默认开）；禁用时命令不存在，写操作返回 `SERVICE_UNAVAILABLE`。

**节点 id**：技能节点用技能名；记忆节点使用目录给出的完整 `memory:<source>:<index>:<snapshot>`，快照片段用于发现索引漂移（对不上返回 `STALE`）。`edit/delete` 需要会话上下文（`SESSION_REQUIRED`），并走真实写链：技能 edit 是 `update` 计划、delete 是归档；记忆 edit/delete 是 memory replace/remove（受预算、威胁与审批门）。技能删除后可 `/evolution skill restore <name>`；记忆删除是直接移除条目，不是归档。图本身不持久化，读自 DB；`/graph` 命令输出由领域视图渲染，`detail` 对不可读节点返回 `SERVICE_UNAVAILABLE`。

## 回放

**何时用**：比较不同会话/重启之间的计划应用结果（policy、margin、winner），不重新执行计划。

**入口**：`/evolution replay`。`review.analyzers.replay.enabled` 控制回放开关（默认 true），`review.activity.enabled` 关闭时返回空比较；`replay` 关闭时返回 `SERVICE_UNAVAILABLE`。当前数据源是迁移导入的旧 activity 记录（`legacy.record` 的 activity.item/activity-item）、terminal Proposal 终态（applied/rejected/stale/cancelled）与带 `payload.activity` 记录的自动应用 A 事务；普通直接编辑（无 activity 记录）不计为计划。没有可比较计划时输出“没有可比较的计划。”；只有 1 个计划时 winner 为该计划、margin 为 null（沿用旧语义）；≥2 个时按 `replay.weights` 比较。`replay.maxPlans` 限制参与比较的计划数。

**当前限制**：旧 activity 记录只在迁移导入为对应 `legacy.record` 后才进入回放；若当前库既无这些迁移记录，也无 terminal Proposal 或带 `payload.activity` 的 A 事务，则仅显示“没有可比较的计划。”，不要据此推断“回放已完成”。服务层测试覆盖 0/1/多计划、关闭与禁用语义。

## 诊断、参数与 doctor

**doctor**：`/evolution doctor [--json]`，与 `doctor.view` 查询同源。输出：`view`（`schemaVersion:2`，`facts` 键为 `home/dirty/migration/lock/capabilities/services`，`runtime` 键为 `rows/commands/routes/services/diagnostics/host`）、`home`（homeDir/skillsRoot/memoryRoot/revision/contentRevision/skills/pendingProposals/runningRuns/dirty/events）、`services`（11 个服务名 → available/unavailable/absent）、`diagnostics`（最近诊断条目）。`lock` 与 `host` 诚实为 `unknown`（公开 API 不暴露）。`--json` 输出完整 `DoctorReport`。

**参数**：`/evolution params [--group <name>] [--json]`，读 `params.view`。输出 99 条 `PARAM_CATALOG` 行：`id`（1.0 目标 key 或已移除旧 id）、`group`、`tier`（E1–E4）、`applies`（live/restart/none）、`owner`、`source`（row/default/unregistered）、`value`（存在时）、`alias`（与旧 id 不同时）。分组：`review`、`write-caps`、`memory`、`curator`、`library`、`deployment`、`merge`；未知分组返回 `UNKNOWN_GROUP`。字段含义与 36 个 extras 见 [configuration.md](configuration.md)。

**诊断**：`diagnostics.view` 返回同一份 facts/runtime；诊断条目由各服务在内存中记录（provider.busy、search.*、watcher.*、usage.*、memory.provider-unavailable 等），重启即清。

## 工作台与设置（all）

- 工作台为“技能整理”入口，视图覆盖技能、数据/记忆、待我确认、合并、整理、维护、复核、健康、诊断与设置；旧 5 个 tab → 1.0 10 个视图按“等价”记录，不逐字对齐旧 tab 名。
- 技能阅读：当前正文与“查看这一版正文”默认用平台 `MarkdownText`（`body` 排版）预览，可切“原文”；预览只读服务端 `display`（正常正文已去 frontmatter、限 20,000 字素，截断提示置于预览上方，写明“后面的内容这里看不到”）；空正文、frontmatter-only、未截断未闭合/前导空白的疑似 YAML 不进渲染器，显示“没有可预览的正文；请查看原文”等提示；HTML 按字面显示不执行；`原文` 是现有 `display` 纯文本（截断时同样只到上限），不是 raw `SKILL.md`。
- 版本差异：**正常版本默认“改动预览”**（`history.diff` 带 `includeChanges: true`，返回 `changes`；旧调用/旧响应不变）：服务端按空行/受保护块切成自包含 Markdown 片段，做 LCS 锚定 + 全局位置移动抵消 + 相似度配对，客户端默认显示 `改动预览 | 两版正文 | 原文`。每张卡有 `新增/修改/删除`、`位置：章节 › 子节` 或 `位置：开头`、`改动处` 纯文本摘录（最多 3 段、每侧 240 码点、溢出处注明只摘录了一部分）；`改前/改后` 片段交给平台 `MarkdownText` 渲染；长修改卡（>800 码点或 >15 行）默认只展开改后全文，改前收进“查看改前全文”。摘要列出正文项数与分类计数、涉及章节（跳过标题）、技能信息更新、其他设置、只换顺序、只改空行/格式等；正文 25 处时显示前 20 项并提示其余看原文/两版正文。含引用/脚注/方括号写法或无法安全判定的项退为 `plain` 原样显示（提示看“两版正文”的排版、“原文”的原始写法）；代码/数学/HTML 标签等按保守规则掩码；<details> 等 HTML 卡出“按原样显示”提示但仍给出改前/改后片段。单侧 >6000 码点、原文 >20 万字符、>8000 行、>1000 片段时退 `omitted`/fallback（默认原文或两版正文，不自动切），提示语如实说明长文可能只显示前一部分；`missing`（上一版内容缺失）仅“原文”并按整篇新增显示。首版：有可渲染正文时默认“整篇新增”（单侧 `PreviewSingle`，1 diff+1 body），frontmatter-only/空等不可渲染时默认“原文”，可手动切；空 raw 无 tabs。“两版正文”仍用 `history.body` 上下堆叠两版（每版至多 20,000 字素，不标改动行，`same-static`/`same-partial` 只提示不重复渲染）；“原文”仍逐行 `+`/`−`（单段最多 40 行/20,000 字符，纯增删不输出空侧行）。改动预览区限高 `min(70vh,720px)` 内滚；工具条常驻顶部；打开后滚动到可见、关闭后焦点回触发按钮；请求：正常默认 1 diff + 0 body，切两版正文才 +2 body（缓存后 0），切回/原文 0。旧版两版正文/旧标签证据见 `audits/skill-history-markdown/`（旧版未发布）；本轮设计与评审见 `audits/skill-changes-preview/`。
- 阅读功能非目标/已知限制：审批预览（仍 `<pre>`）、合并/合并建议正文（纯文本）、support 版本、逐行高亮/并排/词级 diff、引用/脚注定义上下文渲染（切片 2 后置）、SQL/全量 Markdown 往返、相对图片/链接加载、WYSIWYG 不在本轮；改动预览是保守片段而非完整 Markdown 语义保证（引用/脚注/方括号写法整项 plain；HTML/脚注/列表/type7 按启发式保护；无标题第二段起不标位置；`[...]`/`$`/`\[` 未闭合按普通文本处理；多行摘录只含改动行、不带额外公共上下文行；表格表头截断 80 码点；已知残余边界为 type7 容器归属、脚注+数学、链接定义跨片段等，详见 `audits/release-0.77.0/`）；长文原文/两版正文/改动预览各有限额，均不声称完整；`metaUnavailable` 仅当 strict YAML 失败或平台字符串字段类型不符；未知/未初始化 `<P>`/`<Promise<P>>` 等不提示 HTML；平台亮色链接与 Shiki 语法色对比度低于 4.5（正文主色与 evo chrome 通过）；外链 http(s) 图片会自动加载；平台脚注重复 `id` 为已知限制；8 语人工母语审校、en/de/ru 截图、>400 行 focus 真机、20 卡 longtask 实测与服务端 1000 段/200k P95 压测仍属发布前待补，详见 `audits/skill-changes-preview/IMPLEMENTATION-AND-ACCEPTANCE.md`。
- 客户端只通过两条 exact 路由取数/写入；单 store 按 `rev` 缓存；列表失败有重试，不显示为空态；预览按 `FileDiff` 统一形状并分页/截断（最多 50 文件、单段 20,000 字素、diff 最多 40 行/20,000 字符）。
- 传输：客户端不直接调用 `globalThis.fetch`；唯一浏览器适配器 `client/transport-browser.ts` 在调用时优先读平台 page hook `window.__DSH_TRANSPORT__.fetch`，回退到 `globalThis.fetch`，由 `client/index.ts` 提供 `evolutionClientTransport` seat；没有 fetch 载体时不提供 seat，请求返回 typed `TRANSPORT_UNAVAILABLE`（已本地化、可重试），不显示空态。**这不是数据为空，也不是路由返回的 HTTP 错误。**（真实宿主/浏览器 UI 验收状态见下方工作台/设置条目。）
- 设置页 7 张行卡 + 诊断；写走平台 `configForms` 的 `mutate/set/unset`。**当前未在真实浏览器/宿主中验证**：DOM 布局、交互、`configForms` 实写与 8 语注册仍需 G5 真机证据。

## 写入门禁与确认矩阵

所有技能/记忆写入按固定顺序过门，任一失败都不落 DB、不写文件：

| 门禁 | 何时检查 | 失败码/表现 | 涉及入口 |
|---|---|---|---|
| 参数与形状 | 工具/命令入口 | `PLAN_INVALID`/`UNKNOWN_ACTION` | `skill_manage`、`memory`、`/graph`、路由 |
| 路径与大小 | 计划构建/校验 | `PATH_*`、`PLAN_TOO_LARGE`、`BUDGET_EXCEEDED` | 全部写入 |
| 读证据 | E2 `authorizer` / `VaultMemoryHome`（覆盖/patch/删除/支撑文件写；新建除外） | `READ_REQUIRED` | 模型来源的 `skill_manage`、`/graph edit/delete` |
| 基线 CAS | 校验与提交事务内 | `STALE`；待批则标 stale | 全部写入；待批批准时重校验 |
| 保护/pin | 事务内按当前标记重读 | `PROTECTED`/`TARGET_*` | `skill_manage`、curator、merge、`/graph delete` |
| 威胁扫描 | 参数预扫 + 最终内容 | `THREAT_BLOCKED` | 技能/记忆/图写入 |
| 预算与限长 | 内容/描述/名称/支撑/记忆 | `BUDGET_EXCEEDED`/`MEMORY_LIMIT`/`MEMORY_OVERSIZE` | 技能与记忆写入 |
| 引用/闭包 | `restructure`/`extract`/merge/consolidate、支撑文件 | `SUPPORT_CHANGED`/`EXTRACT_*`/`TARGET_CONTENT_LOST` | 结构变更类写入 |
| 目标策略 | merge 计划 | `TARGET_MISSING`/`TARGET_TAKEN`/`TARGET_*` | merge |
| 工具确认 | 前台 `create` 与裸 `delete` | `SKILL_CONFIRM_DECLINED`/`TIMED_OUT`；不可用则放行 + 警告 | `skill_manage` |
| 审批 | `evolution-approval.enabled` 且来源/`stageForeground` 命中 | 落待批（`pending`/`pending_id`），非错误 | memory/skill/图写入；`extract` 两步 |
| 提交与物化 | `apply` 事务 + 物化 | 物化失败为警告 + dirty/heal；不推翻 DB | 全部写入 |

补充规则：

- 技能名称即目录名（`^[a-z0-9]+(?:-[a-z0-9]+)*$`），`SKILL.md` frontmatter `name` 必须一致；正文超硬上限直接拒绝并提示拆到 `references/`；软上限只是健康告警。
- 支撑文件只允许受管相对路径（如 `references/...`、`scripts/...`）；`restructure` 只能把章节移到 `references/<file>`，正文用指针块替换并改写引用；`merge`/`consolidate` 重写引用后重算 hash。
- no-op 不写事务（如重复 add 去重后为空、patch 前后相同）；部分入口以成功文本返回“无需/无变化”，`NOOP` 码用于需要明确信号的服务路径。
- 待批只存计划；批准时重跑同一门禁。因此“批准的是旧计划”会被 `STALE`/保护/预算变化挡住，不会应用计划外的差异。

## 恢复与回滚入口对照

| 想恢复什么 | 入口 | 边界 |
|---|---|---|
| 单个归档技能 | `/evolution skill restore <name>` | 直接应用、免审批；归档不存在 `ARCHIVE_MISSING` |
| 技能正文上一版/指定版本 | `/evolution skill undo <name> [--to v<N>]` | 只回退正文，不动支撑文件；可回退可见 500 版本窗口之外的既有事务；内容缺失 `UNDO_UNAVAILABLE` |
| 技能正文 + 支撑文件的一次事务单元 | `/evolution skill undo <name> --unit <id>` | 与 `--to` 互斥；预检拒绝零写；执行期失败不做补偿回滚，可能部分路径已恢复 |
| 一次合并 | `/evolution merge undo --run <txId\|runId>` | 按合并事务整体撤销（目标/来源/归档）；无回执 `TX_NOT_FOUND` |
| 最近一次技能变更 | `/evolution mutations` | 只读列最近 5 条；不是恢复动作 |
| 旧技能版本/历史 | `/evolution skill history <name>`（`history.diff`/`body`） | 旧 0.69.1 `.history` 只归档进 artifact，不能按 1.0 undo 恢复 |
| 整棵树/任意时间点 | 备份（停宿主后复制 `evolution/` 或迁移备份） | 1.0 **没有**整树快照恢复入口（`/evolution restore` 已按 DCR-12 退役）；不要用删文件回滚 DB |
| 待批误操作 | `/evolution approve/reject` 之后不可逆；已被拒/过期的不会执行 | 需要重做时让模型重新生成计划 |

## 常见场景：该走哪个入口

| 场景 | 入口 | 注意 |
|---|---|---|
| “把这条项目约定记住” | `memory` 工具（模型自动调用）或直接对 Agent 说 | 写前看 budget；超限先删/压缩旧条目；不要把临时进度写进去 |
| “把这个流程做成技能” | `skill_manage create`（模型经 `skill` 读后写） | 先查是否已有伞技能（`skill_search`/`skill_manage review`），优先 patch 已有技能 |
| “技能太长，帮着拆一下” | `skill_manage restructure`（移到 `references/`） | 章节/子块精确匹配；摘要必填；正文超硬上限直接拒写（`BUDGET_EXCEEDED`） |
| “这个技能写错了/过时了” | 让 Agent `patch`/`update`；或 `/evolution skill undo` | 未读就改会 `READ_REQUIRED`；外部改动后 `STALE` |
| “这个技能我一直在用、别动它” | `skill_manage pin` 或 `/evolution skill pin` | 固定后拒绝删除/后台复核/生命周期；保护名单 `curator.protectedSkillNames` |
| “这个技能误删了” | `/evolution skill restore <name>` | 仅归档可恢复；先 `skill history`/`skills health` 确认名称 |
| “这两个技能该合了” | `/evolution merge scan` 看候选；`pair` 经 live-session `merge.author` Agency 子代理任务生成待批 Proposal | 无平台 subagent/会话时返回 `NEEDS_LIVE_SESSION`；候选仍由确定性预筛产生 |
| “库该体检了” | `/evolution maintain`、`/evolution skills health`、`/evolution curator run` | 报告不修复；修复走 patch/restructure/curator/merge 的显式计划 |
| “帮我看看为什么模型变差/技能没用” | `skill_manage feedback`、`review.view`、健康 `quality_low` | 反馈只记负向；score 阈值 `< -0.25`；自动复核按 `review.reviewMode=inject|aux` 投递 |
| “查一下这个参数现在是多少” | `/evolution params [--group g] [--json]` | 只读；`source=row/default/unregistered`；`applies` 判断能否在线改 |
| “安装是不是坏了” | `/evolution doctor [--json]` | `lock`/`host` 为 `unknown` 属正常；服务状态看 `services` |

## 能力边界与明确结果

下表列出受限能力、已退役入口或仍缺宿主接线的边界项；可用范围以每行首列为准：

| 入口/能力 | 当前结果 | 缺什么 |
|---|---|---|
| `/evolution learn`、`/evolution review [target]` | 已接 live-agent `inject` 投递旧提示；无会话返回 `SESSION_REQUIRED`；`review --deep --skills` 启动 `review.deep` Agency 子代理任务 | 深度复核输出等待任务完成；不持久化旧 run lease |
| `/evolution offload` / `/evolution condense` | offload 已接确定性 restructure（下放小节到 references）；condense 已接平台 llm 生成压缩稿（--dry-run 不写）| 治理子代理执行与取消、condense 模型路由配置 |
| `/evolution propose`、`/evolution restore` | 命令已按 DCR-12 退役（不再声明；调用返回 BAD_REQUEST/unknown-subcommand） | 已被逐事务 undo/restore 取代，不恢复旧机制 |
| `/evolution migrate state` | 命令已按 DCR-12 退役（不再声明）；使用独立 `evolve-migrate` CLI | 已由独立 CLI 取代 |
| `/evolution release`、`approval.restage` | `/evolution release`/`approval.release` 已按 DCR-12 退役；`approval.restage` 已重做为可执行 op（stale skill 写与 history.undo/restore 计划重新提案；旧 lease 状态机已删除） | 其他 plan kind 返回 `PLAN_NOT_APPLICABLE` |
| 自动复盘（turnEnd 投递、inject 写入父会话、reviewWakeInject/notice） | inject 模式已接 turnEnd→agent.inject 与 notice/ack；aux 模式在 completed 边界同步冻结父请求前缀（请求头 config/tools、deriveMessages、toolHistory），用平台 llm 原样重放父消息（父 assistant 含 reasoning+replayState），只在末尾追加 review user 指令，不追加顶层 tools/developer tool-addition/toolHistory；完成协议为最终 assistant 文本 JSON 报告（失败一次更正后再失败 partial `invalid-report`），报告按父最后 assistant usage 的 cacheReadTokens 基线记录首轮 cacheMiss/cacheReuseRatio；结果通知仅错误默认、文本简短带失败原因，通知回合不触发复核；无 llm/端口/冻结前缀时 typed unavailable 或诊断 | review aux 模型侧看到完整父工具目录（平台 tools.getAll/execute；不新增 review 工具）；执行时仍只允许 memory/skill_manage/skill_search（执行前拦截） |
| curator 自动定时器与 LLM 提名 | 60s 自动 tick（受 enabled/autoStart/间隔/暂停门控）；确定性运行的 LLM 提名经 platform/curator-model 接平台 llm，无端口时 `NEEDS_LIVE_SESSION`；`curator nominate` 另走 `curator.nominate` live-session Agency 子代理任务 | 平台 llm provider/model 路由配置 |
| merge 作者 | `merge pair --target <name> --mode ...` 在平台 subagent 可用时经 live-session `merge.author` Agency 子代理任务生成候选并暂存待批 Proposal；AuxModel 二次复核 | 无平台 subagent 或会话时 `NEEDS_LIVE_SESSION`；无同步 llm 回退作者 |
| `maintenance_probe` / handoff | `maintenance_probe` 已退役（读能力由 `skill_manage inspect`/Diagnosis 承接）；handoff 在 run 结束时经 systemPrompt section 注入 | 旧内核 GC/备份/重建接口已删除；E2 Vault retention/backup 待切 runtime；无自动 GC |
| `/skill-domain generate` | 已按 DCR-12 退役，不再注册 | — |
| 记忆自动注入（systemPrompt） | 已注册 evolution-memory systemPrompt section（order 700）并写 memory.inject evidence | preset 隔离细化 |
| 技能搜索发现域卡片/目录裁剪 | 搜索基础可用；域裁剪与卡片投影未启用 | 域生成与 projection 接线 |
| 工作台/设置页真实渲染 | DSH 0.3.0-rc.5：0.78.0 在 registry fresh + clean Vault 的隔离 rc.5 宿主完成改动预览/技能详情 29/29 Chrome 验收（`audits/0.78.0/`）；0.72.2–0.77.0 的设置页/configForms/locale 验收在 rc.4；0.80.0 在隔离 0.4.0-rc.1 宿主完成 API/命令、工作台加载冒烟与真实模型 standard/PTC/chat 任务验证（`audits/0.80.0/`）；发布后 registry fresh 验收见 `audits/0.80.0/RELEASE-EVIDENCE.md` | 0.80.0 的 10 页逐页全量点击、暗色/多语/390 与桌面端未在候选阶段重跑；旧 0.78.0 未重跑项仍如实保留 |

其余已确认的边界：host 无 UI/模型写工具；`skill-health` 行出厂禁用；`history.stats` 的旧 usage/feedback 全量聚合未含（旧路由映射到 `overview`，见 [commands.md](commands.md#旧路由映射)）。

## 错误速查

所有命令错误渲染为 `[CODE] {json params}`；路由错误为 `{ok:false,error:{code,params}}`；工具失败抛 typed 错误对象并带 `code`。完整分组、旧码映射与 Stale/Confirm 语义见 [errors.md](errors.md)。
