# 模型工具与读证据

1.0 向模型暴露 3 个家族工具，另通过平台 `skill` 工具间接暴露技能目录；`maintenance_probe` 与 `merge_stage` 已按 DCR-12 退役：

| 工具 | 行 | all | host | 说明 |
|---|---|---|---|---|
| `memory` | `memory` | ✓ | — | 记忆读写；`memory.modelTool=false` 时注册但不启用 |
| `skill_manage` | `skill-authoring` | ✓ | — | 14 个技能写/读/反馈动作 |
| `skill_search` | `skill-search` | ✓ | — | 本地技能摘要检索 |
| 平台 `skill` | `skills` | ✓（`catalog.enabled`） | — | 平台工具，由家族 `SkillProvider` 供候选与正文，不是家族注册的工具 |
| `evolution_job_submit` | 任务子代理作用域（内部） | 仅深度复核/合并作者/整理提名的子代理 | 仅同左 | 不是主 Agent 工具；由 Agency Runtime 在 `agent/created` 时注入任务子代理作用域，用于提交与旧 output schema 同形的结果；详见 [features.md](features.md#agency-任务交付0800dsh-04) |

## 预设、工具可见性与原生过滤

- 家族三个模型工具由 profile 根行通过 `ctx.tools.register(tool)` 注册；家族**不维护按预设名的工具过滤表**（旧 0.69 的 `minimal-preset` deny-list 未进入 1.0 重写），也不在 `agent/pre-step` 裁剪工具或技能目录。
- 平台决定会话能看到哪些工具：DSH `0.4.0-rc.2` 的 `chat` 预设挂载 `tool-registry-native` 且 `allow: [web_search, web_fetch]`，按“最近 root”规则把家族工具和其他 profile 插件工具一起过滤掉；`standard` / `ptc` / `cordis` 使用 profile 根的 root，家族工具可见；`minimal` 当前没有 allow-list，按平台默认仍可见。这是平台预设语义，不是插件特判。
- 会话级能力跟随平台可见性：`skills.usage.sessionScoped` 与 `review.sessionScoped` 都通过公开的 `ctx.tools.get(name, agent)` 探测家族工具（`memory` / `skill_manage` / `skill_search` / `skill`）；探测不通过时，usage 不计数并记 `usage.scoped-probe-miss`，自动复核跳过该会话并记 `review.scoped-probe-miss`。手动命令与工作台不受影响。
- 记忆的 systemPrompt 注入没有插件侧 `inactivePreset` 开关：`chat` / `minimal` 由平台的 `persona complete:true` 抑制普通 prompt 段，`standard` 正常注入。
- 需要让家族工具在某个预设可见时，改平台预设的 `tool-registry-native.allow`（原生机制），不要恢复插件侧按预设名硬编码的 deny-list。

所有工具的参数 schema 与输出 schema 都内联声明；`skill_manage`/`memory`/`skill_search` 的 `isConcurrencySafe` 为 false。工具失败时抛出 typed 错误对象（`EvolutionError` 或阶段错误），带 `code` 与 `params`；当前没有把工具错误改写成平台 `HarnessError`，平台侧 `info.code` 的 allowlist 属于待定 DCR（见 [developer/verification.md](developer/verification.md)）。成功结果只含 `ok/message` 与少量结构化字段，面向模型的渲染文本是 `OK: <message>` / `Error: <message>`。

下文“来源”指工具调用来源（`origin`）：前台会话 `foreground`、子代理 `subagent`、复核通道 `background_review`。它影响读证据、审批、确认与 usage。

## `skill_manage`

14 个 action、18 个参数。`summary` 对模型来源的 patch/restructure/extract/delete 必填（默认上限 50 字符，`skill-authoring.skillWriteSummaryChars`）；其余动作可选。`file_path` 必须是技能内相对路径（如 `references/topic.md`），支撑文件只允许放在 `references/`、`scripts/` 等受管目录；越界或非法路径是 `PLAN_INVALID`。

| action | 必填 | 作用 | 关键约束与错误 |
|---|---|---|---|
| `review` | — | 返回技能库复核文本（每个技能的状态/使用/质量/告警） | 只读；无证据记录 |
| `list` | — | 只返回技能名列表 | 只读 |
| `inspect` | 可选 `name` | 无 name 返回库摘要；有 name 返回文档与 support 文件（JSON message） | 只读；缺技能 `SKILL_NOT_FOUND` |
| `create` | `name`, `content` | 新建技能；`content` 是完整 `SKILL.md`（含 frontmatter） | 名称合法且不与 live 现有技能冲突（`SKILL_ALREADY_EXISTS`）；归档同名可同名重建（归档复用；之后 restore 才按 live 冲突拒绝）；frontmatter `name` 必须等于目录名（`SKILL_NAME_MISMATCH`）；正文/描述超限 `BUDGET_EXCEEDED`/`SKILL_INVALID`；前台 `skillWriteConfirm=ask` 会弹确认；无需读证据 |
| `update` | `name`, `content` | 整文件替换 `SKILL.md` | 模型来源需已读当前正文（`READ_REQUIRED`/`STALE`）；frontmatter 名必须一致；超限同上 |
| `patch` | `name` + 以下之一：`old_string`+`new_string`（可 `replace_all`）；或 `section:{heading,start?,end?,content}` | 替换正文中的精确文本，或只替换一个 H2 章节内容/精确子块（整节替换保留标题行） | 默认改 `SKILL.md`；给 `file_path` 时改支撑文件。多处精确匹配默认只替换第一处（并在消息提示；`replace_all:true` 才全换），不返回 `SKILL_AMBIGUOUS_EDIT`；找不到 `SKILL_EDIT_NOT_FOUND`；需读证据；`old_string` 必须非空，`new_string` 允许空串（删除匹配文本），新旧相同按 noop；`section` 的 `heading` 可不带 `## `；模型来源必须给 `summary`；`replace_all` 与 `section` 不能混用 |
| `write_file` | `name`, `file_path`, `file_content` | 新建或整写一个支撑文件 | 路径受管；目标已变化/读基线变化 `SUPPORT_CHANGED`/`STALE`；需要支撑文件读证据（新建除外）；占用 `content` 预算 |
| `remove_file` | `name`, `file_path` | 删除一个支撑文件 | 需读证据；仍被正文引用时按引用策略报告/拒绝（`citationPolicy`）；`SUPPORT_CHANGED` |
| `restructure` | `name`, `restructure:[{heading,start?,end?,to_file}]` | 把正文整节/子块移到 `references/<file>`，正文替换为指针块并改写引用 | 技能名/目录不变；`to_file` 必须落在 `references/`；引用重写与 hash 同步；`summary` 必填（模型）；`BUDGET_EXCEEDED`/`STALE` |
| `extract` | 第一步 `name` + `extract:[...]` + **`owner_covers:true`**（显式声明现有类级 owner 已覆盖被移动内容）+ 可选 `outcome:'extract'|'mixed'`（仅记录于暂存计划）；第二步 **仅** `proposal_id` | 把可复用章节移入已有类级 owner。第一步只返回 `proposal_id` 不写任何内容；第二步应用暂存计划 | 两步必须同 actor/kind；第一步缺/假 `owner_covers` 一律 `EXTRACT_OWNER_GAP`（不自动推断覆盖/不自动创建 owner）；owner 不存在/不可写先报 `EXTRACT_TARGET_MISSING`（即使带 owner_covers）；external 引用不复制并产生 `external-support-not-copied:` warning；审批开启时第一步计划需经人工批准，第二步不会自动代批；`outcome` 非法/缺 `proposal_id` 或第二步带 `outcome`/`owner_covers`（`args-mutex`）为 `PLAN_INVALID`；模型没有通用 decide |
| `feedback` | `name`, `problem`（`wrong\|outdated\|incomplete\|unsafe`） | 对 skillId 记录负反馈（遥测；可接受未注册/不存在的合法 id）；可选 `note`（≤20 字符） | 单条 B 状态写入（`feedback.recorded` 事件 + usage meta），不改技能字节；只校验名称格式，不查技能表，不存在的技能不返回 `SKILL_NOT_FOUND`；`note` 超长 `MEMORY_NOTE_TOO_LONG`；`rating` 字段已移除（`PLAN_INVALID reason=args-rating-removed`）；`review.analyzers.feedback.enabled=false` → `FEEDBACK_UNAVAILABLE` |
| `pin` | `name` | 固定技能：拒绝删除、后台复核写入与生命周期动作 | 后台复核来源不允许（`PLAN_INVALID`/`PROTECTED`）；`SKILL_NOT_FOUND` |
| `unpin` | `name` | 取消固定 | 同上 |

**输出**：`{ok:true, message, skills:[...], pending?, pending_id?, proposal_id?}`。落待批时 `pending:true`，`pending_id`/`proposal_id` 为提案 id；`pending_id` 仅 staged 时出现。`skills` 是本次涉及的技能名（create/update 等）；成功但语义无变化（如 patch 新旧相同、remove_file 目标不存在等按 noop 处理）返回 `ok:true` 且不写事务。

**确认**：仅前台 `create` 与没有 `absorbed_into` 的 `delete` 走 `skillWriteConfirm`：

- `auto`：不弹确认，直接写。
- `ask`：通过 `userQuestions.ask` 向当前会话提问；用户拒绝返回 `SKILL_CONFIRM_DECLINED`；无人值守/没有可显示的 prompt 时按保留语义放行并在结果里记 `CONFIRM_UNAVAILABLE` 警告（不伪造“用户确认”）。
- `timeout`：等待 `skillWriteConfirmTimeoutSeconds`（默认 120）后未答，取消并返回 `SKILL_CONFIRM_TIMED_OUT`。
- `sessionPolicy='never'` 或 `approvalConfirm`/`skillWriteConfirm:auto` 明确放行时跳过；`absorbed_into` 的归档豁免裸删确认。提示服务缺失只会降级为放行 + 警告，不会阻塞后台任务。

**审批**：`evolution-approval.enabled=true` 且（来源是后台复核，或 `evolution-approval.stageForeground` 未关）时，写计划落 `proposal`（`pending:true`，内容内联在计划里）。批准后只应用存储的计划并重新校验 CAS/读证据/保护；`evolution-approval.stageForeground=false` 时前台写不进入待批。`extract` 的两步在审批开启时受 `requiresApprovalForExtract` 约束。

**读证据（模型来源）**：覆盖、局部 patch、删除与改支撑文件前，模型 actor 必须持有该资源当前版本的精确读证据（`skill:<id>` / `support:<id>:<rel>`），由 `skill`/`/name` 或任意能完整返回当前内容的文件工具结果（完整重建并逐字节/hash 对齐，不按工具名白名单）写入内存账本；否则 `READ_REQUIRED`，版本已变 `STALE`。写入成功后会记录 write-observed 证据，供后续写与审计使用。新建不需要读证据。模型 actor 不能读私有的 `registrations` 或伪造证据；证据只存在内存账本与计划 `inputs`，不落独立表。

**错误汇总**：`UNKNOWN_ACTION`、`PLAN_INVALID`（`args-shape`/`args-missing`/`args-type`/`args-missing` 等）、`SKILL_NOT_FOUND`、`SKILL_ALREADY_EXISTS`、`SKILL_NAME_MISMATCH`、`SKILL_EDIT_NOT_FOUND`、`SKILL_INVALID`、`BUDGET_EXCEEDED`、`READ_REQUIRED`、`STALE`、`SUPPORT_CHANGED`、`PROTECTED`、`PROTECTION_UNKNOWN`、`THREAT_BLOCKED`、`EXTRACT_OWNER_GAP`、`EXTRACT_TARGET_MISSING`、`SKILL_CONFIRM_DECLINED`、`SKILL_CONFIRM_TIMED_OUT`、`FEEDBACK_UNAVAILABLE`、`MEMORY_NOTE_TOO_LONG`、`NOOP`（部分 noop 以成功文本返回，不抛错）。

**写后遥测**：提交成功后 create → `markCreated`（来源非前台记为 agent-authored，不计 patch 数）、delete → `markArchived`、其余内容变更（update/patch/write_file/remove_file/restructure/extract）→ `bumpPatch`。noop/待批/仅提案不计数；遥测失败只记诊断，不影响已提交写入。

## `memory`

参数：`target` 必填（`memory` 或 `user`）；单个操作（`action` 默认 `add`，`facts`/`content` 同义，`old_text` 用于 replace/remove）或 `operations[]`（1–64 项，原子批）。

| 字段 | 说明 |
|---|---|
| `action` | `add`（默认）/`replace`/`remove` |
| `facts` 或 `content` | add/replace 的新条目文本；两者同时非空且不同 → `PLAN_INVALID reason=memory-facts-content-conflict` |
| `old_text` | replace/remove 定位已有条目的子串；为空或匹配不到/不唯一 → `PLAN_INVALID` |
| `operations` | 批量操作数组；每项 `{action, facts?, content?, old_text?}`；整批在最终结果上检查预算 |

输出：`{ok, message, entries, chars, limit, tokens?, tokenLimit?, pending_id?}`；`entries` 按 `memory.entryPreviewChars`（默认 200 字符）截断；token 模式下带 `tokens/tokenLimit`，字符模式带 `chars/limit`；待批时带 `pending_id`（`proposal_id` 在工具输出里统一为 `pending_id`）。渲染文本会显示预算用量。

错误：`MEMORY_UNAVAILABLE`（`memory.files.enabled=false`）、`MEMORY_PROVIDER_UNAVAILABLE`（`memory.provider` 非内置 `files`，并记诊断）、`PLAN_INVALID`（`memory-args-*`/`memory-target`/`memory-operations`/`memory-facts-content-conflict`）、`BUDGET_EXCEEDED`、`MEMORY_DRIFT`、`MEMORY_OVERSIZE`、`MEMORY_LIMIT`、`STALE`（待批批准时基线变化）、`NOOP`（重复 add 去重后无变化，返回成功文本）。

审批与预算语义见 [features.md](features.md#记忆) 与 [configuration.md](configuration.md#常用设置的默认值)。

## `skill_search`

参数：`query`（必填字符串）、`limit`（可选整数，默认 3，钳到 1–20；非整数 `PLAN_INVALID`）；多余字段忽略，`allowedSkillKeys` 不是模型输入。`workingDirectory.ensure` 解析会话 cwd；无会话/cwd 解析失败/服务异常时返回 `{results:[], truncated:false, degraded:true, hint}`（不抛错）。输出 `{results:[{name,description,whenToUse?,matchedBy?}], truncated, fallback?, stale?, degraded?, hint?}`。搜索只读，不写证据与 usage；索引缓存由 `/evolution skills refresh` 或服务 `refresh()`/`invalidate()` 触发。

## 已退役工具（DCR-12）

`merge_stage` 与 `maintenance_probe` 不再注册为模型工具。合并作者改由 live-session `merge.author` Agency 子代理任务 + Proposal 承接（当前未挂接时返回 `NEEDS_LIVE_SESSION`）；维护的确定性读能力由 `skill_manage inspect`/Diagnosis 承接，13 项健康信号仍在诊断视图与维护 facts 中提供。历史工具名调用不再作为模型工具存在。`evolution_job_submit` 是任务子代理内部交付工具，只在任务子代理作用域注册，主 Agent 不暴露；它的参数 schema 与旧任务 output 字段相同（见上表与 features）。

## 调用示例与错误对照

`skill_manage` 典型调用：

```json
{ "action": "create", "name": "release-gate", "content": "---\nname: release-gate\ndescription: Run local gates before release.\nwhenToUse: Before publishing a package.\n---\n\n# Release gate\n\n- Run `pnpm gates`.\n" }
{ "action": "patch", "name": "release-gate", "old_string": "- Run `pnpm gates`.", "new_string": "- Run `pnpm gates` and `pnpm test`.", "summary": "add test step" }
{ "action": "patch", "name": "release-gate", "section": { "heading": "Release gate", "content": "- Run `pnpm gates`." }, "summary": "shrink steps" }
{ "action": "restructure", "name": "release-gate", "restructure": [{ "heading": "Details", "to_file": "references/details.md" }], "summary": "move details" }
{ "action": "extract", "name": "release-gate", "extract": [{ "heading": "Checklist", "to_skill": "release-checklist" }] }
{ "action": "extract", "name": "release-gate", "proposal_id": "<id>", "outcome": "extract" }
{ "action": "feedback", "name": "release-gate", "problem": "outdated", "note": "gate list old" }
```

`memory` 典型调用：

```json
{ "target": "memory", "operations": [ { "action": "remove", "old_text": "use yarn" }, { "action": "add", "facts": "this repo uses pnpm; tests via pnpm test" } ] }
```

常见错误与处理：

| 错误 | 触发 | 处理 |
|---|---|---|
| `READ_REQUIRED` | 模型没读当前正文/支撑文件就 update/patch/delete/write_file | 先用 `skill`/`/name` 加载技能，或读支撑文件；`/evolution skills refresh` 同步外部改动 |
| `STALE` | 读到之后资源又被改（外部编辑/其他写者） | 重新读取后再提交；待批场景重新生成计划 |
| `SKILL_EDIT_NOT_FOUND` / `SKILL_AMBIGUOUS_EDIT` | `old_string` 不匹配/多处匹配 | 用更精确上下文或 `replace_all`；或用 `section`/整文件 update |
| `SUPPORT_CHANGED` | 支撑文件基线变化/不可读 | 重新读取支撑文件；检查是否被外部改动 |
| `PROTECTED` / `TARGET_PROTECTION_UNKNOWN` | 内置 `plan`/pin/bundled/hub/保护名单/保护未知 | `/evolution skill unpin`（受保护来源不允许）；联系维护者；不要绕过 |
| `THREAT_BLOCKED` | 写入内容命中威胁规则 | 移除可疑指令/凭据；必要时调整 `review.analyzers.threat.threatExemptLabels`（仅对合法标签） |
| `BUDGET_EXCEEDED` | 正文/支撑/描述/名称/记忆超限 | 拆小 SKILL.md、内容移 `references/`；记忆先删旧条目再写 |
| `MEMORY_PROVIDER_UNAVAILABLE` | `memory.provider` 非 `files` | 改回 `files`（1.0 只内置文件 provider） |
| `FEEDBACK_UNAVAILABLE` | `review.analyzers.feedback.enabled=false` | 打开开关；或检查反馈服务是否挂载 |
| `EXTRACT_OWNER_GAP` / `EXTRACT_TARGET_MISSING` | 第一步未显式断言 `owner_covers:true` / 目标 owner 不存在或不可写 | 先创建/确认已有类级 owner，再在 extract 第一步显式传 `owner_covers:true`（它只是显式断言，不会自动创建或补齐目标） |
| `SKILL_CONFIRM_DECLINED` / `TIMED_OUT` | 确认拒绝/超时 | 重新发起或改 `skillWriteConfirm=auto`（仅前台 create/裸删受影响） |
| `pending:true`（非错误） | 审批开启，写入已暂存 | 用 `/evolution pending` 查看并 approve/reject；批准前资源不得再变 |
| `degraded:true`（search，非错误） | 无会话 cwd 或服务异常 | 在会话内调用；结果为空时用完整目录按名加载 |

## 平台 `skill` provider

`skills` 行（all 且 `skills.catalog.enabled !== false`）通过 `ctx.inject(['skills'])` 注册 `SkillProviderAdapter`：

- provider 名 `dsh-evolution`，`source: 'user-dsh'`，`rank: 390`（低于平台文件系统的 `user-dsh` rank 400，使家族技能在重名时优先）；候选带 `locator:{name}`、`path`、`resourceBase:{kind:'directory', path}`、`invocation`（`modelInvocable`/`userInvocable`）。
- `list`：先对已知 `SKILL.md` 路径做短同步（fast 模式，等待 50ms，`skipIfBusy`），再读 DB 行；返回 `{candidates, complete}`。同步忙/失败、有 issue 或 skipped、不可读行、或单次同步触达 `maxItemsPerSync=200` 上限时 `complete:false`（平台不会缓存该观察），并记录 `provider.busy`/`provider.sync-issue`/`provider.scan-failed`。`list` 从不因同步失败抛给平台，回退当前 DB 行。
- `get`：对 `skills/<name>/SKILL.md` 做 hash 短同步（等待 150ms），读 DB 行与正文；缺失、被排除、不可读或不可发布返回 `undefined`；同步失败回退 DB 当前内容并记诊断。
- 缓存失效：每次 `list`/`get` 前比较 `contentRevision()`，变化即调用平台 `control.invalidate()`；`RevisionWatcher` 约 1s 轮询并在跨进程变化时失效（失败指数退避，连续失败暂停并记 `watcher.paused`）。
- 限制：provider 全局，不能按会话裁剪；`include/exclude/modelInvocable/userInvocable` 是行级配置。host 的 `skills.catalog.enabled=false` 不注册 provider，平台 `skill` 工具看不到家族技能。

## 工具事件与读证据规则

平台 `session/event` 由 `rows/skill-authoring` 挂的单一监听器消费（`platform/tool-events.ts` + `platform/tool-evidence.ts`），唯一归一化：

- native：`tool/call` + `tool/result`（`message.content`/`isError`/`meta`）；PTC：`tool/ptc-dispatch-start` + `tool/ptc-dispatch`（`subCallId`/`rootCallId`）；`/name` 显式调用：`user/message` 且 `source.kind === 'skill-invocation'`（正文是渲染后的 `<skill_content>` 信封）。一次 dispatch 只结算一个信号；start/settle 成对与重放结算不重复计数；跟踪表有界（默认 4096，最旧优先淘汰）；监听器失败不影响宿主。
- 技能读证据：仅当 `skill` 工具结果或 `/name` 调用里的 `<skill_instructions>`/`<skill_content>` 正文与当前 provider 正文（或 DB 发布正文）**hash 相等**时，才记 `skill:<id>` 证据与 `view` 计数；失败、截断、无信封、hash 不等一律不记。支撑文件读证据不依赖工具名：任意成功工具结果的参数/meta/banner 路径映射到 `skills/<id>/<rel>` 后，结果必须完整重建出 DB 当前支撑内容（原始文本、平台 `read` 信封/meta、完整行号视图及其可逆转义/compact `[Base]`+`=== FILE`+`N|text` 等 dsh-ops 视图）并逐字节/hash 相等才记 `support:<id>:<rel>` 证据与 `support` 计数；一个结果可同时为多个各自匹配的 support 文件记证据；片段、截断、同内容多路径歧义、二进制、失败、越界、不等均不记。
- 写证据：模型 actor 的提交写记为 write-observed；人工批准后为计划原 actor 记 write-observed（命令与合并审批同理）；外部编辑导入记 `external.import`/`external.delete`；记忆注入证据只在渲染结果等于 canonical DB 内容且无过滤/超限/external 漂移时记（evolution-memory systemPrompt section 自动注入时写 `memory.inject`）。
- usage 与证据分离：usage 通过 `home.state` 的单条 B 事务写 `usage` 表，review 通道不算用户需求；`sessionScoped` 探针（家族工具：`memory`、`skill_manage`、`skill_search`、`skill`）不通过时跳过 usage 并记 `usage.scoped-probe-miss`；`review.sessionScoped=true` 时同一探针不通过也会跳过该会话的自动复核并记 `review.scoped-probe-miss`（手动命令/工作台不受影响）。读不写 DB、不取 home 锁；证据只在内存账本，需要时随待批计划写入 `inputs`。
- 不伪造：任何 hash 不匹配、服务失败、缺端口路径都不记证据、不记 usage、不返回“已完成”；诊断只进内存 sink，重启即清。

### 一次技能读 + 修改的证据流（模型来源）

1. 模型调用平台 `skill({name: "release-gate"})`（或用户 `/release-gate` 触发），平台把渲染后的 `<skill_instructions>`/`<skill_content>` 正文交给模型；`session/event` 监听器归一化该 dispatch，取 `skill:<id>` 当前正文 hash 比对——一致才写 `skill:release-gate` 读证据并 `view+1`，同时把读证据记入该会话 actor 的内存账本。
2. 模型调用 `skill_manage({action:"patch", name:"release-gate", old_string:"...", new_string:"...", summary:"..."})`：工具层校验参数与必填字段 → `SkillWriteService` 构建 `TxPlan`（`inputs` 带读证据 hash、`baseRevision`、`preview`）→ `VaultMemoryHome` 转成 E2 ChangeSet，`change/authorizer` 在 `home` 锁内重读当前版本，比对 hash 与保护/威胁/预算 → 无需审批则提交 Vault Commit；需要审批则 `propose` 并把计划和 proposal meta 存入 Vault proposal。
3. 提交成功后，Vault 写入 commit/objects/events（`skill.changed`），物化文件并更新 materialized seq，记录 write-observed 证据；`skill_manage` 返回 `{ok, message, skills}`，`usage` 记 `patch+1`（不因待批/待审/无变化而计数）。
4. 若模型没先读：授权层找不到 `skill:release-gate` 的当前 hash 证据 → `READ_REQUIRED`；若读后被外部改动或另一写者先提交 → `STALE`，不覆盖。
5. 待批被批准时，`approval.approve` 走 `home.decide`：只应用存储的 ChangeSet，重跑同一授权/CAS，成功后为计划原 actor 记 write-observed；随后 `/evolution pending` 不再列出该行。

支撑文件同理：`read` 工具读到的内容若匹配 DB 当前 `skills/<id>/<rel>` 内容的 hash，记 `support:<id>:<rel>` 证据与 `support` 计数；`patch` 带 `file_path`、`write_file`、`remove_file` 依赖该证据与支撑文件 CAS。

写入审批、确认与计划校验的完整错误见 [errors.md](errors.md)；内核侧证据/写策略实现见 [developer/architecture.md](developer/architecture.md)。
