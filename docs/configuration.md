# 配置

1.0 的配置分三层：**行配置**（Cordis row config / profile patch）、**平台 `configForms` 用户层**（E3 设置页写入）、**只读诊断视图**（`/evolution params`）。旧 `evolution-policy` 20 字段层已取消，字段分配到目标行；旧 namespace/key 的迁移见 [migration.md](migration.md#旧设置与-profile)。

## 行模型

12 个装载行 = 2 个装载行 + 10 个能力行：

- 装载行：`runtime`（始终挂载，内部配置 `commands.enabled` 默认 true）、`ui`（仅 all；`mergePanel.enabled` 默认 true，仅隐藏合并视图，不关合并能力）。
- 能力行：`memory`、`skills`、`review`、`evolution-approval`、`curator`、`merge`、`maintenance`（两种形态都挂；`evolution-approval` 是家族审批行，平台 base 另有 `approval` 行（`@deepseek-ai/dsh-user-approval`），两者不冲突，见 [migration.md](migration.md)）+ `skill-authoring`、`skill-search`、`skill-health`（仅 all；`skill-health` 出厂 `disabled:true`）。
- all = 12 行（runtime + 10 能力 + ui）；host = 8 行（runtime + memory、skills、review、approval、curator、merge、maintenance）。
- host 的 per-install 默认：`memory.modelTool=false`、`skills.catalog.enabled=false`，没有 UI 根行，因此不加载客户端；`skill-authoring`/`skill-search`/`skill-health`/`ui` 未挂载。
- 每个行的 patch 都带 `disabled: !!js "!ctx.get('profileContext')"` 守卫（`skill-health` 是 `disabled: true`），非 profile 启动时行不会悬挂。
- 行 id 即能力 id；平台 `configForms` 的 entry id 是 `<bundle 包名>#<rowId>`（如 `@lmzhen/dsh-evolution-all#review`）；家族内部与 `/evolution params` 用 `<row>.<key>`（如 `review.reviewSkillInterval`）。

`skills` 与 `memory` 的 `root` 是部署级配置：`runtime` 行启动时从 `configEditor.entries()` 读取 live 的 `entry.options.config.root`，并结合 `profileContext.home` 解析。缺失或非法时 fail-closed 返回 `HOME_ROOT_UNRESOLVED`，不静默回退默认值。

| 根 | 默认 | 说明 |
|---|---|---|
| homeDir | `<DSH_HOME>/evolution` | E2 Vault `state.db`（+wal/shm）、`home.lock`、`skills/` 的根；旧 1.0 `home.db` 仅供离线迁移器读取 |
| `skills.root` | `<evolutionHome>/skills` | 唯一技能根；旧 8 处 `root`/`skillsRoot` 统一到这里；显式默认在 `<evolutionHome>` 内允许 |
| `memory.root` | `<DSH_HOME>/memories` | 记忆物化根；默认保持旧位置（DB 权威）；不允许位于 `<evolutionHome>` 内 |
| `memory.root` 自定义 | — | profile/patch 显式指定；需存在且不与其他根重叠 |
| 备份根 | `<DSH_HOME>/evolution-migration-backup` | 迁移备份（不可作为数据根） |

保留根名（`.archive`、`.archive-name`、`.archive-reason`、`.hermes-managed`、`.bundled`、`.hub-installed`、`.pinned`、`home.db*`、`home.lock`）、内部临时前缀（`.evolution-tmp-`、`.evolution-trash-`、`.environment-`）以及 Windows 设备名/尾点空格都被拒绝。

## 配置来源与优先级

| 层 | 写入方式 | 生效 | 典型内容 |
|---|---|---|---|
| 部署/行配置 | profile `cordis.patch.yml`、`--patch`、Cordis 配置 | 重启后生效（`configEditor` live 组合值） | 行 `enabled`、`skills.root`、`memory.root`、`modelTool`、`catalog.enabled`、`mergeApproval`、分析器开关 |
| 用户设置层（E3） | 设置页 / `configForms`（`set`/`unset` 路径 op，带 revision） | 在线生效 | 44 个 E3 字段（审批开关、间隔、阈值、预算等） |
| 只读诊断 | `/evolution params` | 即时 | 99 条目录项的来源/值/tier/applies |

有效值优先级：用户层覆盖 > 行配置 > 行内默认。旧 `evolution-policy` 与 row 配置的冲突优先级不再存在；旧用户显式覆盖在迁移报告中记录。

注意：

- E3 字段写用户层；部署字段（E1/E2）不能通过设置页在线改，需改 profile patch 并重启。`/evolution params` 的 `applies` 列区分：`live`（可在线写）、`restart`（安装/重启级）、`none`（部署/只读，不能在线改）。
- 不要同时用 GUI 和文本编辑器写同一份配置。`/evolution params` 只读，不会写配置。
- 旧 `DSH_EVOLUTION_HOME` 环境变量在 1.0 运行时不读取；迁移器会兼容读取它并按报告处理（`env` 字段记录 set/unset）。`DSH_EVOLUTION_ALLOW_ROW_COLLISIONS`、`EVOLUTION_SCOPE` 已废弃。

### 键路径规则

运行时配置读取（`rows/row-kit.ts` 的 `liveConfigPort`）把带点的 key 拆成“行 id + 行内路径”：第一个 `.` 前是行 id（`runtime`、`memory`、`skills`、`skill-authoring`、`skill-search`、`review`、`evolution-approval`、`curator`、`merge`、`maintenance`、`ui`），其余段按嵌套对象读该行 live config。因此同一套 key 在 `/evolution params`、领域服务和 profile 行配置之间是一致的；平台 `configForms` 的 entry 是 `<bundle 包名>#<rowId>`，行内相对 key 就是去掉行 id 后的部分。

| key | 行配置里对应位置 |
|---|---|
| `memory.memoryTokens` / `memory.memoryChars` / `memory.entryPreviewChars` / `memory.addDatePrefix` / `memory.provider` / `memory.providerName` / `memory.root` / `memory.modelTool` | `memory` 行 config 下的同名扁平字段 |
| `memory.files.enabled` | `memory` 行 config 的 `files.enabled` |
| `skills.root` / `skills.protectedSkillNames` / `skills.includeSkillNames` / `skills.excludeSkillNames` / `skills.modelInvocable` / `skills.userInvocable` | `skills` 行 config 下的同名扁平字段 |
| `skills.usage.enabled` / `skills.usage.sessionScoped` | `skills` 行 config 的 `usage.*` |
| `skills.catalog.enabled` | `skills` 行 config 的 `catalog.enabled` |
| `review.reviewEnabled` / `review.reviewMode` / `review.reviewSkillInterval` / `review.reviewMemoryInterval` / `review.skillReviewTrigger` / `review.skillReviewCompletionMinToolCalls` / `review.reviewTimeoutMs` / `review.reviewMaxRounds` / `review.reviewMaxToolCalls` / `review.reviewWakeInject` / `review.reviewNotice` / `review.sessionScoped` / `review.substantiveMin*` | `review` 行 config 下的同名扁平字段；`review.sessionScoped` 0.73.0 起按平台公开 `tools.get` 探针实现（见下） |
| `review.analyzers.threat.enabled` / `.maxScanChars` / `.threatExemptLabels` | `review` 行 config 的 `analyzers.threat.*` |
| `review.analyzers.feedback.enabled` / `.qualityWarnThreshold` | `review` 行 config 的 `analyzers.feedback.*`（`.path` 1.0 无消费方，已从 schema/契约移除） |
| `review.analyzers.learningGraph.enabled` / `review.analyzers.replay.enabled` / `.maxPlans` / `.weights` | `review` 行 config 的 `analyzers.learningGraph.*` / `analyzers.replay.*` |
| `review.activity.enabled` / `.maxItems` | `review` 行 config 的 `activity.*` |
| `evolution-approval.enabled` / `evolution-approval.stageForeground` / `evolution-approval.pendingTtlMs` / `evolution-approval.approvalConfirm` | `evolution-approval` 行 config 下的同名扁平字段 |
| `curator.curatorIntervalHours` / `curator.staleAfterDays` / `curator.archiveAfterDays` / `curator.qualityWarnStaleAfterDays` / `curator.minIdleHours` / `curator.minIdleFailOpen` / `curator.llmReview` / `curator.curatorReviewMaxTokens` / `curator.curatorReviewTimeoutMs` / `curator.health*` / `curator.protectedSkillNames` / `curator.manageUnmanaged` / `curator.pruneBuiltins` / `curator.referencedSkillNames` / `curator.excludeSkillNames` / `curator.autoStart` / `curator.bootGraceSeconds` / `curator.curatorProvider` / `curator.curatorModel` / `curator.enabled` | `curator` 行 config 下的同名扁平字段（`enabled` 为行开关） |
| `skill-authoring.skillContentChars` / `maxSkillFileBytes` / `maxSkillNameLength` / `maxDescriptionLength` / `descriptionStrict` / `citationPolicy` / `supportFileCharPolicy` / `skillWriteConfirm` / `skillWriteConfirmTimeoutSeconds` / `skillWriteSummaryChars` / `skillVersionKeep` / `archiveRetention` / `referenceRewrite` / `strictCrossSource` | `skill-authoring` 行 config 下的同名扁平字段 |
| `skill-search.searchEnabled` / `mode` / `maxCards` / `tokenBudget` / `pinDomains` / `disableDomains` / `mapReferenceCwd` 等 | `skill-search` 行 config 下的同名扁平字段（多数 discovery 字段当前未接消费者） |
| `merge.mergeApproval` / `merge.mergeSkippedTtlDays` / `merge.mergeRunTimeoutMinutes` / `merge.mergePairTimeoutMinutes` | `merge` 行 config 下的同名扁平字段 |
| `maintenance.maintainCooldownMs` / `maintainTimeoutMs` / `maintainHandoffOnSettle` | `maintenance` 行 config 下的同名扁平字段 |
| `runtime.commands.enabled` | `runtime` 行 config 的 `commands.enabled` |
| `ui.mergePanel.enabled` | `ui` 行 config 的 `mergePanel.enabled` |

注意：`/evolution params` 中两条威胁 key 的目录目标名（`review.threat.enabled`/`review.threat.maxScanChars`）是旧 `evolution-threat.*` 的映射目标；运行时优先读 `review.analyzers.threat.*`，未设置时回退到 `review.threat.*`（两者均可生效，见 [安全相关配置](#安全相关配置) 与验收台账的“已知债”。

## 99 个参数目录（`PARAM_CATALOG`）

`/evolution params` 的唯一元数据源是 `shared/contract.ts` 的 `PARAM_CATALOG`，共 99 行、7 个分组：`review` 9、`write-caps` 14、`memory` 8、`curator` 18、`library` 11、`deployment` 35、`merge` 4。每行是 `[旧参数 id, 1.0 目标 key（空 = 已移除/安装器）, group, tier, applies]`。

- tier 分布：E3 44、E2 39、E1 14、E4 2；`applies` 分布：`live` 44、`none` 53、`restart` 2。其中 7 条的目标为空（`unregistered`；含 `owner=installer` 的 `install.mode`/`install.home`）；只有 `memory.provider` 的旧 id 与新 key 相同，其余 91 条的旧 id 经 `alias` 保留反查。
- 旧 id 到目标 key 的完整逐项映射见下表；`/evolution params --json` 可取 `{params:[{id,group,tier,applies,owner,source,value?,alias?}]}`。常见去向另见[旧 key 去向](#旧-key-去向)。
- `source`：`row`（行配置/用户层有显式值）、`default`（无显式值）、`unregistered`（目标为空）。`value` 只在非 `undefined` 时出现。
- 旧 `PARAM_EXPOSURE` 手写真值表和独立 namespace（`evolution-review.*` 等）已删除；旧 namespace 只留在迁移映射与设置卡提示里。

### 99 条逐项对照

表中“—（已移除）”表示旧参数没有 1.0 目标；“—（安装器）”是安装/升级字段，不是用户设置。`applies=live` 的项可由设置页在线写；`none` 是部署/重启前配置，不能在运行中在线改；`restart` 在安装/升级重启时生效。`review.threat.enabled`/`review.threat.maxScanChars` 作为旧参数映射目标由运行时回退读取（`review.analyzers.threat.*` 优先）见 [安全相关配置](#安全相关配置)。

#### review

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `reviewSkillInterval` | `review.reviewSkillInterval` | E3 | live |
| `reviewMemoryInterval` | `review.reviewMemoryInterval` | E3 | live |
| `skillReviewTrigger` | `review.skillReviewTrigger` | E3 | live |
| `skillReviewCompletionMinToolCalls` | `review.skillReviewCompletionMinToolCalls` | E3 | live |
| `reviewEnabled` | `review.reviewEnabled` | E3 | live |
| `reviewMode` | `review.reviewMode` | E3 | live |
| `reviewWakeInject` | `review.reviewWakeInject` | E3 | live |
| `reviewNotice` | `review.reviewNotice` | E3 | live |
| `reviewTimeoutMs` | `review.reviewTimeoutMs` | E2 | none |
| `sessionScoped` | `review.sessionScoped` | E2 | none |

`review.reviewNotice` 为三态：`errors`（默认，仅注入未完成结果，不注入 `completed`）、`all`（全注入，包含 `completed`）、`off`（关闭结果通知）；失败通知带失败码/原因的简短摘要（去换行，详情最多 160 字符）。只由复核结果通知打开的回合（无真实用户输入；平台注入的 `skill-catalog`/`time-context`/`runtime-context` 等上下文 user 消息不算真实输入）不触发也不推进自动复核。设置页与 `reviewMode`（运行位置）在同一张「审查」卡。

`review.sessionScoped`（非 E3 字段，默认 `false`；`all`/`host` 生成补丁设为 `true`）：仅当当前会话经平台公开 `tools.get(name, agent)` 能看到家族工具时才自动复核。DSH `0.4.0-rc.1` 的 `chat` 预设原生过滤家族工具后，该探针自然不通过，自动复核跳过并记 `review.scoped-probe-miss`；沿用旧的“预设名 deny-list”不属于 1.0。手动 `/evolution review` 与工作台不受此开关影响。`skills.usage.sessionScoped` 使用同一探针与同一规则（记 `usage.scoped-probe-miss`）。

`review.modelWhitelistMode`（开关，默认 `false`）与 `review.modelWhitelist`（模型路由数组，默认 `[]`）：模型白名单模式的 V1 设置，在设置页「能力进化」→「会话回顾」卡底部的「白名单模式」子节里通过同一 configForms 表单保存，实时生效。白名单开启后，自动 aux 复核、`curator` 模型提名、`condense` 技能改写只允许名单内路由；`memory` 与 `skill_manage` 写工具在模型路由不在名单内/未知/配置或读取失败时返回 `[PROTECTED]` 并拒绝写入。关闭时保持旧行为。名单按 provider/model 归一、去重；坏项计入 `invalidCount`，开启状态遇到坏名单按配置无效处理（fail-closed），关闭状态不拦截。详见 [features.md](features.md#模型白名单模式0790)。

#### write-caps

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `skillContentChars` | `skill-authoring.skillContentChars` | E3 | live |
| `maxSkillFileBytes` | `skill-authoring.maxSkillFileBytes` | E3 | live |
| `maxSkillNameLength` | `skill-authoring.maxSkillNameLength` | E3 | live |
| `maxDescriptionLength` | `skill-authoring.maxDescriptionLength` | E3 | live |
| `descriptionStrict` | `skill-authoring.descriptionStrict` | E3 | live |
| `strictCrossSource` | `skill-authoring.strictCrossSource` | E3 | none（无运行时消费者；设置页只读“未接入”，不提供强制安全模式） |
| `citationPolicy` | `skill-authoring.citationPolicy` | E3 | live |
| `referenceRewrite` | `skill-authoring.referenceRewrite` | E2 | none |
| `archiveRetention` | `skill-authoring.archiveRetention` | E2 | none |
| `skillVersionKeep` | `skill-authoring.skillVersionKeep` | E2 | none |
| `supportFileCharPolicy` | `skill-authoring.supportFileCharPolicy` | E3 | live |
| `skillWriteConfirm` | `skill-authoring.skillWriteConfirm` | E3 | live |
| `skillWriteConfirmTimeoutSeconds` | `skill-authoring.skillWriteConfirmTimeoutSeconds` | E3 | live |
| `approvalConfirm` | `evolution-approval.approvalConfirm` | E3 | live |

#### memory

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `memoryChars` | `memory.memoryChars` | E3 | live |
| `userChars` | `memory.userChars` | E3 | live |
| `memoryTokens` | `memory.memoryTokens` | E3 | live |
| `userTokens` | `memory.userTokens` | E3 | live |
| `memoryEnabled` | `memory.modelTool` | E2 | none |
| `entryPreviewChars` | `memory.entryPreviewChars` | E3 | live |
| `addDatePrefix` | `memory.addDatePrefix` | E3 | live |
| `maxConsolidationFailures` | `memory.maxConsolidationFailures` | E3 | none（无运行时消费者；设置页只读“未接入”） |

#### curator

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `curatorIntervalHours` | `curator.curatorIntervalHours` | E3 | live |
| `staleAfterDays` | `curator.staleAfterDays` | E3 | live |
| `archiveAfterDays` | `curator.archiveAfterDays` | E3 | live |
| `qualityWarnStaleAfterDays` | `curator.qualityWarnStaleAfterDays` | E2 | none |
| `minIdleHours` | `curator.minIdleHours` | E3 | live |
| `minIdleFailOpen` | `curator.minIdleFailOpen` | E3 | live |
| `llmReview` | `curator.llmReview` | E3 | live |
| `curatorReviewMaxTokens` | `curator.curatorReviewMaxTokens` | E3 | live |
| `curatorReviewTimeoutMs` | `curator.curatorReviewTimeoutMs` | E3 | live |
| `healthSoftBodyTokens` | `curator.healthSoftBodyTokens` | E3 | live |
| `healthSoftBodyChars` | `curator.healthSoftBodyChars` | E3 | live |
| `healthStampDensityPerKb` | `curator.healthStampDensityPerKb` | E3 | live |
| `healthChurnMinPatches` | `curator.healthChurnMinPatches` | E3 | live |
| `evolution-curator.enabled` | `curator.enabled` | E2 | none |
| `autoStart` | `curator.autoStart` | E2 | none |
| `bootGraceSeconds` | `curator.bootGraceSeconds` | E2 | none |
| `curatorProvider` | `curator.curatorProvider` | E2 | none |
| `curatorModel` | `curator.curatorModel` | E2 | none |

#### library

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `protectedSkillNames` | `skills.protectedSkillNames` | E2 | none |
| `manageUnmanaged` | `curator.manageUnmanaged` | E2 | none |
| `pruneBuiltins` | `curator.pruneBuiltins` | E2 | none |
| `referencedSkillNames` | `curator.referencedSkillNames` | E2 | none |
| `includeSkillNames` | `skills.includeSkillNames` | E2 | none |
| `skill-catalog.excludeSkillNames` | `skills.excludeSkillNames` | E2 | none |
| `modelInvocable` | `skills.modelInvocable` | E2 | none |
| `userInvocable` | `skills.userInvocable` | E2 | none |
| `skill-usage.sessionScoped` | `skills.usage.sessionScoped` | E2 | none |

#### deployment

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `evolution-review.root` | `skills.root` | E1 | none |
| `evolution-review.skillsRoot` | —（已移除） | E1 | none |
| `evolution-curator.root` | `skills.root` | E1 | none |
| `evolution-commands.root` | `skills.root` | E1 | none |
| `evolution-commands.skillsRoot` | —（已移除） | E1 | none |
| `evolution-maintenance.root` | `skills.root` | E1 | none |
| `evolution-maintenance.skillsRoot` | —（已移除） | E1 | none |
| `evolution-skill-catalog.root` | `skills.root` | E1 | none |
| `evolution-learning-graph.root` | `skills.root` | E1 | none |
| `skill-usage.root` | `skills.root` | E1 | none |
| `skill-usage.eventsHome` | —（已移除） | E1 | none |
| `memory-files.root` | `memory.root` | E1 | none |
| `evolution-state.provider` | —（已移除） | E2 | none |
| `memory.provider` | `memory.provider` | E2 | none |
| `memory-files.providerName` | `memory.providerName` | E2 | none |
| `substantiveMinToolCalls` | `review.substantiveMinToolCalls` | E2 | none |
| `substantiveMinUserChars` | `review.substantiveMinUserChars` | E2 | none |
| `substantiveMinAgentChars` | `review.substantiveMinAgentChars` | E2 | none |
| `threatExemptLabels` | `review.threat.threatExemptLabels` | E1 | none |
| `evolution-threat.enabled` | `review.threat.enabled` | E2 | none |
| `evolution-threat.maxScanChars` | `review.threat.maxScanChars` | E2 | none |
| `evolution-approval.enabled` | `evolution-approval.enabled` | E3 | live |
| `evolution-approval.stageForeground` | `evolution-approval.stageForeground` | E2 | none |
| `evolution-approval.pendingTtlMs` | `evolution-approval.pendingTtlMs` | E3 | live |
| `qualityWarnThreshold` | `review.analyzers.feedback.qualityWarnThreshold` | E2 | none |
| `replay.maxPlans` | `review.analyzers.replay.maxPlans` | E2 | none |
| `replay.weights` | `review.analyzers.replay.weights` | E2 | none |
| `evolution-commands.maintainCooldownMs` | `maintenance.maintainCooldownMs` | E2 | none |
| `evolution-commands.maintainHandoffOnSettle` | `maintenance.maintainHandoffOnSettle` | E3 | live |
| `evolution-commands.maintainTimeoutMs` | `maintenance.maintainTimeoutMs` | E2 | none |
| `evolution-maintenance.probeTimeoutMs` | 已退役（无 1.0 配置键；原 probe 模式已移除） | E2 | retired |
| `skill-usage.supportReadToolNames` | 已退役（读证据改为完整内容证明，不需要工具名配置） | E2 | retired |
| `install.mode` | —（安装器） | E4 | restart |
| `install.home` | —（安装器） | E4 | restart |

#### merge

| 旧 id | 1.0 key | tier | applies |
|---|---|---|---|
| `mergeApproval` | `merge.mergeApproval` | E3 | live |
| `mergeSkippedTtlDays` | `merge.mergeSkippedTtlDays` | E3 | none（仅 status/doctor 读取，不驱动保留策略；设置页只读“未接入”） |
| `mergeRunTimeoutMinutes` | `merge.mergeRunTimeoutMinutes` | E3 | none（仅 status/doctor 读取，不驱动超时；设置页只读“未接入”） |
| `mergePairTimeoutMinutes` | `merge.mergePairTimeoutMinutes` | E2 | none |

## 36 个 extras 与退役键

旧 row Config 中未进入 99 行的字段由 `EXTRA_CONFIG_META` 与 `RETIRED_CONFIG` 承载：

- `EXTRA_CONFIG_META` 当前声明 26 个 1.0 目标 key，覆盖 C2 的 36 个 extra 字段（多对一或改名）：`review.threat.threatExemptLabels`、`skills.root`、`skill-authoring.skillWriteSummaryChars`、`review.reviewMaxRounds`、`review.reviewMaxToolCalls`、`curator.excludeSkillNames`，以及 20 个 `skill-search.*` 键（`featureEpoch`、`mode`、`searchEnabled`、`mapReferenceCwd`、`mapReferenceScope`、`generationProvider`、`generationModel`、`generationTimeoutMs`、`generationMaxTokens`、`generationAttempts`、`maxCards`、`tokenBudget`、`pinDomains`、`disableDomains`、`staleAfterHours`、`descriptionStaleAfterHours`、`workspacePolicy`、`scopePolicy`、`workspacePolicyPath`、`scopePolicyPath`）。
- `RETIRED_CONFIG` 记录已退役键：`evolution-merge.mergeModelsRoot`（vendor 合并引擎移除，由确定性预筛 + golden 取代；旧 0.69 迁移管线已按 DCR-21 删除）。
- 现状口径（DCR-G5-2）：7 个 E3 行（`evolution-approval`、`merge`、`skill-authoring`、`curator`、`maintenance`、`review`、`memory`）在 `src/platform/config-schema.ts` 导出 Cordis `Config` schema：44 个 E3 字段 `.volatile()`（与设置页 7 卡逐项一致）+ 35 个顶层非 E3 键（含嵌套 `analyzers.*`/`activity.*`/`files.*`/`threat.*` 旧别名）；7 行前缀内代码读取键 100% 覆盖，未知键保留；其余 5 行（`runtime`/`skills`/`skill-search`/`skill-health`/`ui`）无 `Config` schema（不出现于 `settings/describe`，经 profile 行配置/`--patch` 设置）。extras 仍是元数据声明 + 部分领域的 `ConfigPort` 读取（如 `skill-search.mode`、`searchEnabled`、`mapReferenceCwd`、`threatExemptLabels`）；36 extras 未全部有消费者，未接线的 discovery 生成/卡片/裁剪字段按默认值不产生行为（G4/G5 待补）。不把“声明存在”写成“功能已生效”。

## 46 个 E3 字段与 7 张设置卡

设置页把旧 8 张命名空间卡合并为 7 张行卡（按任务分三组：write / organize / memory），共 46 个 E3 字段；每字段带 8 语 label/hint/单位/枚举/取值标签/分组（含 V1 白名单两字段），写用户层。旧卡与新行卡对应：

| 新卡（行 id） | 旧 namespace | E3 字段 |
|---|---|---|
| approval | `evolution-approval` | `enabled`、`pendingTtlMs`、`approvalConfirm`（3） |
| merge | `evolution-merge` | `mergeApproval`、`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes`（3） |
| skill-authoring | `tool-skill-manage`、`evolution-skills` | `skillContentChars`、`maxSkillFileBytes`、`maxSkillNameLength`、`maxDescriptionLength`、`descriptionStrict`、`strictCrossSource`、`citationPolicy`、`supportFileCharPolicy`、`skillWriteConfirm`、`skillWriteConfirmTimeoutSeconds`（10） |
| curator | `evolution-curator` | `curatorIntervalHours`、`staleAfterDays`、`archiveAfterDays`、`minIdleHours`、`minIdleFailOpen`、`llmReview`、`curatorReviewMaxTokens`、`curatorReviewTimeoutMs`、`healthSoftBodyTokens`、`healthSoftBodyChars`、`healthStampDensityPerKb`、`healthChurnMinPatches`（12） |
| maintenance | `evolution-commands` | `maintainHandoffOnSettle`（1，卡标题为“维护扫描”） |
| review | `evolution-review` | `reviewSkillInterval`、`reviewMemoryInterval`、`skillReviewTrigger`、`skillReviewCompletionMinToolCalls`、`reviewEnabled`、`reviewMode`、`reviewWakeInject`、`reviewNotice`（8），以及 V1 白名单字段 `modelWhitelistMode`、`modelWhitelist`（2；设置页由独立子节渲染，不出现通用字段行） |
| memory | `memory-files`、`tool-memory` | `memoryChars`、`userChars`、`memoryTokens`、`userTokens`、`addDatePrefix`、`maxConsolidationFailures`、`entryPreviewChars`（7） |

- 唯一跨字段约束：`curator.archiveAfterDays >= curator.staleAfterDays`（设置页在保存前校验；运行时读设置时若违反会纠正为 `staleAfterDays` 并告警）。
- 设置页另有诊断卡；旧“检索凭证（Retrieval）”卡随 vendor 合并引擎退役，不再默认提供。
- 8 种语言：`zh`、`en`、`ja`、`es`、`fr`、`de`、`ru`、`pt`。46 字段的 label/hint 与 3 包元数据、UI 文案都有 8 语；`verify-parity` 校验 3×8 locale、UI 文案与 46 E3 文案非空。当前常见设置标签/hint 已是中文，其余语种在 8 语文案目录中维护。

## 常用设置的默认值

以下是运行时读取的默认值（源码常量；未显式配置时生效）。

| 组 | 设置（1.0 key） | 默认 | 说明 |
|---|---|---|---|
| 审批 | `evolution-approval.enabled` | false | 开启后可暂存写入进入待批 |
| 审批 | `evolution-approval.stageForeground` | true | false 时只拦后台来源写入 |
| 审批 | `evolution-approval.pendingTtlMs` | 0 | 0=永不过期；超时按拒绝关闭且不执行 |
| 审批 | `evolution-approval.approvalConfirm` | auto | 工作台批准前是否二次确认；`ask` 才确认 |
| 写入确认 | `skill-authoring.skillWriteConfirm` | auto | `auto` 直接写；`ask` 等待；`timeout` 超时取消 |
| 写入确认 | `skill-authoring.skillWriteConfirmTimeoutSeconds` | 120 | 仅 timeout 模式 |
| 写入上限 | `skill-authoring.skillContentChars` | 100000 | 正文硬上限；只能调低 |
| 写入上限 | `skill-authoring.maxSkillFileBytes` | 1048576 | 单技能文件字节上限 |
| 写入上限 | `skill-authoring.maxSkillNameLength` / `maxDescriptionLength` | 64 / 1024 | 名称/描述上限 |
| 写入上限 | `skill-authoring.descriptionStrict` | false | 严格描述校验 |
| 写入上限 | `skill-authoring.supportFileCharPolicy` | report | `report` 只报告；`enforce` 强制 |
| 写入摘要 | `skill-authoring.skillWriteSummaryChars` | 50 | 变更摘要上限（模型 patch 必填） |
| 记忆 | `memory.memoryTokens` / `memory.userTokens` | 800 / 500 | 估算 token 预算；显式 `memoryChars`/`userChars` 后走字符口径（默认 2200/1375） |
| 记忆 | `memory.entryPreviewChars` | 200 | 工具返回条目预览长度 |
| 记忆 | `memory.addDatePrefix` | false | true 时新条目加 `## YYYY-MM-DD` 前缀并按去日期后的正文去重 |
| 记忆 | `memory.maxConsolidationFailures` | 声明存在，未读取 | 旧“合并失败重试”语义在 1.0 没有消费者；设置值不改变行为；设置页明确只读“未接入” |
| 复核 | `review.reviewEnabled` | true | 复核总开关；自动复核在 turnEnd 经 live agent 投递（inject 走 agent.inject，aux 走平台 model/tool 端口，缺端口 typed unavailable） |
| 复核 | `review.reviewMode` | aux | `inject` 将复核提示注入 live 父会话并发 notice；`aux` 在 completed 回合边界同步冻结父请求前缀（请求头 config/tools、deriveMessages、toolHistory），用平台 llm.stream 原样重放父消息与父 assistant（含 reasoning、replayState）及采样参数，只在末尾追加 review user 指令；不追加顶层 tools、不新增 developer tool-addition、不扩展 toolHistory；完成协议为最终 assistant 文本 JSON 报告（`{summary,memoryChanged,skillsChanged,unresolved}`），解析失败追加一次更正 user 消息，再失败 partial `invalid-report`；父消息不重建、不追加父会话；报告按父最后 assistant usage 的 cacheReadTokens 基线记录 cacheMiss 与首轮 cacheReuseRatio |
| 复核 | `review.reviewSkillInterval` / `reviewMemoryInterval` | 10 / 10 | 活动量间隔 |
| 白名单 | `review.modelWhitelistMode` / `review.modelWhitelist` | false / [] | 模型白名单开关与名单；开启时自动 aux 复核/curator 模型提名/condense 只允许名单内路由，memory/skill_manage 写工具拒绝名单外/未知路由；关闭时旧行为 |
| 复核 | `review.skillReviewTrigger` | cadence | `cadence|completion|both` |
| 复核 | `review.skillReviewCompletionMinToolCalls` | 20 | 完成通道阈值 |
| 复核 | `review.reviewTimeoutMs` / `reviewMaxRounds` / `reviewMaxToolCalls` | 300000 / 12 / 50 | 单次执行预算 |
| 复核 | `review.substantiveMinToolCalls` / `MinUserChars` / `MinAgentChars` | 3 / 200 / 500 | 实质回合判定阈值 |
| 威胁 | `review.analyzers.threat.enabled` / `maxScanChars` | true / 65536 | 扫描开关；`maxScanChars` 为兼容保留的历史提示，**不限制扫描范围/不截断**（威胁规则始终覆盖完整规范化文本） |
| 威胁 | `review.analyzers.threat.maxScanChars` | 65536 | 兼容保留的历史提示（主键；不再限制扫描范围；旧 `evolution-threat.maxScanChars` 映射目标 `review.threat.maxScanChars` 作为回退别名同样生效） |
| 威胁 | `review.analyzers.threat.threatExemptLabels` | `[]` | 豁免标签（旧 5 处合一；运行时读取 `review.analyzers.threat.threatExemptLabels`，回退别名 `review.threat.threatExemptLabels`；`/evolution params` 的目标 key 为后者） |
| 反馈 | `review.analyzers.feedback.enabled` | true | 关闭时 feedback 返回 `FEEDBACK_UNAVAILABLE` |
| 反馈 | `review.analyzers.feedback.qualityWarnThreshold` | -0.25 | `score < 阈值` 才 warn |
| 分析器 | `review.analyzers.{learningGraph,replay}.enabled`、`review.activity.enabled` | true | 关 learningGraph 不注册 `/graph`；关 replay 时 `/evolution replay` 报错 |
| 整理 | `curator.enabled` | true | 行总开关；60s 自动 tick 读取该开关并在关闭时跳过 |
| 整理 | `curator.curatorIntervalHours` | 168 | 自动整理最小间隔（门在服务层，60s tick 按该间隔/暂停/空闲门控） |
| 整理 | `curator.staleAfterDays` / `archiveAfterDays` | 30 / 90 | 生命周期阈值 |
| 整理 | `curator.minIdleHours` / `minIdleFailOpen` | 2 / true | 空闲门；`failOpen=true` 时探针缺失即放行 |
| 整理 | `curator.llmReview` | false | true 时需模型端口，当前报 `NEEDS_LIVE_SESSION` |
| 整理 | `curator.curatorReviewMaxTokens` / `curatorReviewTimeoutMs` | 2048 / 300000 | LLM 提名预算 |
| 整理 | `curator.healthSoftBodyTokens` / `healthSoftBodyChars` / `healthStampDensityPerKb` / `healthChurnMinPatches` | 约 7273 / — / — / — | 健康软上限与漂移阈值（软上限按 20k 字符 / 2.75 换算） |
| 合并 | `merge.mergeApproval` | false | true 时合并进入待批 |
| 合并 | `merge.mergeSkippedTtlDays` / `mergeRunTimeoutMinutes` / `mergePairTimeoutMinutes` | 0 / 0 / 15 | 前两项无运行时策略消费者，仅 status/doctor 读取并上报，设置页只读“未接入”；`mergePairTimeoutMinutes` 的生效状态见参数目录（applies=none） |
| 维护 | `maintenance.maintainCooldownMs` / `maintainTimeoutMs` | 30000 / 600000 | 冷却、运行超时；mode=probe 已移除，裸 maintain 为完整 run |
| 维护 | `maintenance.maintainHandoffOnSettle` | false | 扫描结束后自动 handoff（经 systemPrompt section 一次性注入，24h TTL） |
| 搜索 | `skill-search.searchEnabled` / `mode` | true / off | 搜索开关；发现域默认关 |
| 技能库 | `skills.usage.enabled` / `skills.usage.sessionScoped` | true / true | 使用统计开关与会话门 |
| 技能库 | `skills.catalog.enabled` | all=true / host=false | 平台 `skill` provider 与目录 |
| 记忆 | `memory.modelTool` | all=true / host=false | 是否注册 `memory` 工具 |
| 运行时 | `runtime.commands.enabled` | true | 关闭整组命令操作面（29 声明不再可用） |
| UI | `ui.mergePanel.enabled` | true | 仅隐藏合并视图 |

`/evolution params` 中未列出的默认值（如 `memory.addDatePrefix` 的源码默认）以领域常量为准；本表与源码冲突时以源码与 `/evolution params --json` 为准。

## 安全相关配置

| 面 | 设置 | 说明 |
|---|---|---|
| 审批 | `evolution-approval.enabled`、`stageForeground`、`pendingTtlMs`、`approvalConfirm` | 见上；待批与计划审批只走 `proposal` 表，不建立第二套队列 |
| 工具确认 | `skill-authoring.skillWriteConfirm`、`skillWriteConfirmTimeoutSeconds` | 仅前台 create 与裸 delete；无 prompt 可显示时放行 + `CONFIRM_UNAVAILABLE` 警告，不伪造确认 |
| 合并审批 | `merge.mergeApproval` | 独立于普通审批 |
| 威胁扫描 | `review.analyzers.threat.enabled`、`review.analyzers.threat.maxScanChars`、`review.analyzers.threat.threatExemptLabels`（别名 `review.threat.threatExemptLabels`） | 扫描写入参数/最终内容；命中 `THREAT_BLOCKED`。部署时这三项写 `review.analyzers.threat.*`；`/evolution params` 的 `evolution-threat.enabled`/`maxScanChars` 目标 key 写作 `review.threat.*`，当前运行时未读取，仅 exemptLabels 有别名回退 |
| 保护与固定 | `curator.protectedSkillNames`（生效源）、`skills.protectedSkillNames`（迁移别名）、`curator.referencedSkillNames`、`skill pin` | 内置 `plan` 受保护；bundled/hub/pinned 保护在提交事务内重校验；保护未知 fail-closed（`TARGET_PROTECTION_UNKNOWN`/`PROTECTED`）；pin 后拒绝删除与后台复核写入，`pin/unpin` 不在后台复核中开放 |
| 记忆预算 | `memory.memoryTokens`/`userTokens`/`memoryChars`/`userChars`、`memory.entryPreviewChars` | 预算超限拒写；不做静默截断 |
| 路径根 | `skills.root`、`memory.root`、`reserved` 名、内部前缀 | 启动 fail-closed；根不重叠；禁止 home 外写入与 symlink 逃逸 |
| 归档/版本 | `skillVersionKeep`、`archiveRetention` | 旧 GC 实现已删除；两个字段仅保留为旧配置/迁移映射，当前 runtime 无读取者（E2 Vault retention 待切） |
| HTTP/迁移 | — | body 64 KiB 上限（413）；备份/ACTIVATE 路径白名单（`PLAN_INVALID`/`MIGRATION_STAGING_INVALID`）；见 [security-and-operations.md](security-and-operations.md) |

## 旧 key 去向

完整逐项表就是 `PARAM_CATALOG`（99 行）与 `EXTRA_CONFIG_META`；常见去向：

| 旧 key / 来源 | 1.0 去向 |
|---|---|
| `memoryTokens`、`userTokens`、`memoryChars`、`userChars`、`addDatePrefix`、`entryPreviewChars`、`maxConsolidationFailures` | `memory.*` 同名 |
| `memoryEnabled`、`tool-memory` 行 | `memory.modelTool`（E2；all=true/host=false） |
| `evolution-review.root`、`evolution-curator.root`、`evolution-commands.root`、`evolution-maintenance.root`、`evolution-skill-catalog.root`、`evolution-learning-graph.root`、`skill-usage.root`（7 处） | `skills.root`（8 处技能根合一；`evolution-commands.skillsRoot` 等 3 个旧 `skillsRoot` 别名不再接受非空） |
| `memory-files.root` | `memory.root` |
| `memory-files.providerName`、`memory.provider` | `memory.providerName`、`memory.provider`（仅内置 `files`） |
| `memory-files.path` | 旧仅 `providerName=files`，无独立 key |
| `evolution-approval.enabled` / `.pendingTtlMs` / `.stageForeground`、`approvalConfirm` | `evolution-approval.enabled` / `evolution-approval.pendingTtlMs` / `evolution-approval.stageForeground` / `evolution-approval.approvalConfirm` |
| `skillContentChars`、`maxSkillFileBytes`、`maxSkillNameLength`、`maxDescriptionLength`、`descriptionStrict`、`strictCrossSource`、`citationPolicy`、`supportFileCharPolicy`、`skillWriteConfirm`、`skillWriteConfirmTimeoutSeconds` | `skill-authoring.*` 同名 |
| `referenceRewrite`、`archiveRetention`、`skillVersionKeep` | `skill-authoring.*`（E2；后两者当前无 runtime 读取者） |
| `curatorIntervalHours`、`staleAfterDays`、`archiveAfterDays`、`qualityWarnStaleAfterDays`、`minIdleHours`、`minIdleFailOpen`、`llmReview`、`curatorReviewMaxTokens`、`curatorReviewTimeoutMs`、`healthSoftBodyTokens`、`healthSoftBodyChars`、`healthStampDensityPerKb`、`healthChurnMinPatches` | `curator.*`/`curator.*`；`qualityWarnStaleAfterDays` 归 `curator` |
| `evolution-curator.enabled`、`autoStart`、`bootGraceSeconds`、`curatorProvider`、`curatorModel`、`manageUnmanaged`、`pruneBuiltins`、`referencedSkillNames` | `curator.*`（`autoStart` 控制已接的 60s tick；`bootGraceSeconds` 为已声明但当前无 runtime 读取的 E2 字段） |
| `protectedSkillNames` | `skills.protectedSkillNames`（`PARAM_CATALOG` 目标，迁移别名）；运行时生效源为 `curator.protectedSkillNames`，两者都读，前者兜底 |
| `includeSkillNames`、`skill-catalog.excludeSkillNames`、`modelInvocable`、`userInvocable` | `skills.includeSkillNames`、`skills.excludeSkillNames`、`skills.modelInvocable`、`skills.userInvocable` |
| `skill-usage.sessionScoped` | `skills.usage.sessionScoped` |
| `threatExemptLabels`（旧 5 处）、`evolution-threat.enabled`、`evolution-threat.maxScanChars` | `review.analyzers.threat.threatExemptLabels`（`/evolution params` 目标写 `review.threat.threatExemptLabels`，可作别名）、`review.analyzers.threat.enabled`、`review.analyzers.threat.maxScanChars`（`/evolution params` 目标写作 `review.threat.*`，运行时按 `review.analyzers.threat.*` 读取） |
| `qualityWarnThreshold` | `review.analyzers.feedback.qualityWarnThreshold` |
| `evolution-approval.*`（审批）、`evolution-commands.maintainCooldownMs`、`maintainHandoffOnSettle`、`maintainTimeoutMs` | `approval.*`、`maintenance.maintainCooldownMs`、`maintenance.maintainHandoffOnSettle`、`maintenance.maintainTimeoutMs`；旧 probeTimeoutMs 明确退役 |
| `mergeApproval`、`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes`、`mergePairTimeoutMinutes` | `merge.mergeApproval`、`merge.mergeSkippedTtlDays`、`merge.mergeRunTimeoutMinutes`、`merge.mergePairTimeoutMinutes` |
| `mergeModelsRoot`、检索凭证、RetrievalCard | 退役（`RETIRED_CONFIG`）；vendor 合并引擎与本地 potion 模型目录不再需要 |
| `evolution-state.provider`、`evolution-state.path`、`skill-usage.eventsHome`、`keyedSkillLocks`、`migration.dryRun/rollback` 等旧存储/路径字段 | 删除（`/evolution params` 标 `unregistered` 或不再列出）；旧数据迁移见 [migration.md](migration.md) |
| `install.mode`、`install.home` | 安装器字段（E4，`restart`）；不是用户 E3 设置 |
| `evolution-policy` 20 字段 | 层取消；字段分配到 `review.substantiveMin*`/`review.threat.*`、`curator.*`、`memory.*`、`skill-authoring.*`、`skills.*` |

设置写在哪里、旧 namespace 如何迁移、迁移后 `source` 为什么显示 `default`，见 [migration.md](migration.md#旧设置与-profile) 与 [commands.md](commands.md)。
