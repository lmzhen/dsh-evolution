# 错误

1.0 用类型化错误代替文案判断：错误由 `code` 与机器可读 `params` 组成，`message` 只是提示，命令、HTTP、工具与迁移报告共用这套错误码空间。旧 `E-3xx` 码不再发射，映射表保留给迁移对照。

## 错误模型与信封

```ts
class EvolutionError extends Error {
  readonly code: ErrorCode
  readonly params: Record<string, unknown>
}
```

- 领域/内核错误：`{code, params}`；`params` 可含 `reason`、`field`、`skillId`、`id`、`group` 等定位信息。调用方按 `code`/`params` 分支，不按文案。
- 警告：`WARNING_CODES`（10 个）与 `Warning {code, params?, message?}`，用于“操作成功但有降级/残留”，不等于失败（如 `LOCK_RELEASE_FAILED`、`MATERIALIZE_PENDING`、`CONFIRM_UNAVAILABLE`）。
- 未知异常归一：`asEvolutionError` 保留原因；路由层把非已知错误归为 `INTERNAL_ERROR{detail}`。

各入口的呈现：

| 入口 | 失败形态 |
|---|---|
| `/evolution` 命令 | 成功/失败文本；失败为 `[CODE] {json params}`（如 `[NOT_IMPLEMENTED] {"command":"learn","reason":"..."}`），可附帮助提示 |
| HTTP 路由 | 传输层错误用 404/405/413/400 + `{ok:false,error:{code,params}}`（真实宿主非 POST exact route 由平台层返回 404 plain，见 §HTTP 状态）；op 级错误 HTTP 200 + `{ok:false,error}`；`error.code` 是 `ERROR_CODES ∪ API_ERROR_CODES` |
| 模型工具 | 抛 typed 错误对象（`code`/`params`）；`error.message` 仅供阅读；没有伪造的“成功但说明失败”结果（`search` 降级与 `memory` noop 是用成功形状明确标 `degraded`/`noop` 的例外） |
| 迁移器 | `migration-report.json` 的 `error:{code,message,params?}` + 进程退出码；`status` 为 `failed`/`partial`/`dry-run`/`empty`/`already-migrated`/`success` |
| `/evolution params --json`、`doctor --json` | 结构化报告，不含中文协议字段；错误仍走 `[CODE]` 文本 |

## 领域错误码（`ERROR_CODES`，78 个）

单一声明在 `shared/errors.ts`；`ERROR_CODES` 是唯一权威（旧 `E-3xx` 不在其中）。按面分组：

### 家目录、锁与迁移（14）

`HOME_NOT_MIGRATED`、`MIGRATION_REQUIRED`、`MIGRATION_STAGING_INVALID`、`HOME_DB_FOREIGN`、`HOME_DB_CORRUPT`、`HOME_SCHEMA_NEWER`、`HOME_SCHEMA_MIGRATION_FAILED`、`HOME_ROOT_UNRESOLVED`、`HOME_ALREADY_OPEN`、`HOME_CLOSED`、`HOME_BUSY`、`HOME_LOCK_FAILED`、`HOME_DIRTY_UNRESOLVED`、`HOME_DIRTY_CORRUPT`。

- `HOME_NOT_MIGRATED` / `MIGRATION_REQUIRED`：旧 home 未迁移，或迁移停在 `ready` 需要 `--resume`；`MIGRATION_STAGING_INVALID` 也用于 ACTIVATE 被篡改/缺项/越界（带 `failClosed:true`）。
- 旧 `HOME_DB_*` 错误保留为迁移/旧表面映射；当前 E2 Vault 对应 `VAULT_FOREIGN`（application_id 不匹配）、`VAULT_SCHEMA_NEWER`（user_version 更高）、`VAULT_CORRUPT`（打开/完整性/schema/对象失败）。
- `HOME_BUSY`：拿锁超时（另一进程持锁/旧进程未退）；可重试。`HOME_LOCK_FAILED`：锁获取/释放失败；提交后释放失败不推翻已提交事务，改报 `LOCK_RELEASE_FAILED` 警告。
- `HOME_ROOT_UNRESOLVED`：根缺失/非法/重叠/保留名等，启动 fail-closed；`params.reason` 给细因（`missing`/`reserved-name`/`overlap`/`memory-inside-home` 等）。
- `HOME_DIRTY_UNRESOLVED` / `HOME_DIRTY_CORRUPT`：heal 后仍有 dirty，或 dirty 记录本身损坏；写前检查拒绝继续。

### 事务、计划、证据与运行（34）

- 事务：`NESTED_TX`、`READ_TX_ACTIVE`、`TX_NOT_FOUND`、`UNDO_UNAVAILABLE`、`BACKUP_DIRTY`。
- 计划：`PLAN_INVALID`、`PLAN_TOO_LARGE`、`PLAN_HANDLER_MISSING`、`PLAN_NOT_APPLICABLE`、`PLAN_KIND_DISABLED`、`PLAN_KIND_UNKNOWN`。
- 路径/外部：`PATH_INVALID`、`PATH_OUTSIDE_HOME`、`EXTERNAL_UNRESOLVED`、`CONTENT_HASH_MISMATCH`、`CONTENT_MISSING`。
- 证据/策略：`READ_REQUIRED`、`STALE`、`PROTECTED`、`THREAT_BLOCKED`、`BUDGET_EXCEEDED`。
- 待批/审批：`PROPOSAL_NOT_FOUND`、`PROPOSAL_NOT_PENDING`、`PROPOSAL_STALE`、`PROPOSAL_EXPIRED`、`APPROVAL_REQUIRED`。
- 运行：`RUN_ACTIVE`、`RUN_NOT_FOUND`、`RUN_NOT_OWNER`、`RUN_NOT_ACTIVE`、`RUN_EXPIRED`。
- 状态/事件/元数据：`EVENT_INVALID`、`STATE_KIND_UNKNOWN`、`META_TOO_LARGE`。

要点：`READ_REQUIRED` 是“未读当前版本就覆盖/修改/删除”；`STALE` 是“读后版本已变（CAS/基线变化）”；`PROTECTED` 是保护/pin/内置/保护未知；`APPROVAL_REQUIRED` 出现在需要人审但绕过审批的路径；`PLAN_TOO_LARGE` 对应计划 16 MiB 上限；单内容 8 MiB 上限在 `BUDGET_EXCEEDED`/`PLAN_INVALID` 语义中；`META_TOO_LARGE` 为单值 256 KiB。

### 技能、提取、记忆与反馈（19）

`SKILL_NOT_FOUND`、`SKILL_ALREADY_EXISTS`、`SKILL_NAME_MISMATCH`、`SKILL_EDIT_NOT_FOUND`、`SKILL_AMBIGUOUS_EDIT`、`SKILL_INVALID`、`SKILL_CONFIRM_DECLINED`、`SKILL_CONFIRM_TIMED_OUT`、`EXTRACT_OWNER_GAP`、`EXTRACT_TARGET_MISSING`、`SUPPORT_CHANGED`、`ARCHIVE_MISSING`、`MEMORY_DRIFT`、`MEMORY_OVERSIZE`、`MEMORY_LIMIT`、`MEMORY_NOTE_TOO_LONG`、`MEMORY_UNAVAILABLE`、`MEMORY_PROVIDER_UNAVAILABLE`、`FEEDBACK_UNAVAILABLE`。

- `SUPPORT_CHANGED`：支撑文件基线变化/不可读；`ARCHIVE_MISSING`：要恢复的归档不存在；`MEMORY_DRIFT`：记忆文件与 DB 权威不一致且无法自动归并；`MEMORY_OVERSIZE`：单条/文件超限；`MEMORY_LIMIT`：预算/长度限制；`MEMORY_NOTE_TOO_LONG`：反馈 note 超过 20 字符。
- `EXTRACT_*`：owner 覆盖不足、目标技能缺失/不可写（外部引用仅产生 `external-support-not-copied:` warning，不复制）。

### 合并目标策略（6）

`TARGET_MISSING`、`TARGET_TAKEN`、`TARGET_NOT_MANAGED`、`TARGET_PROTECTED`、`TARGET_PROTECTION_UNKNOWN`、`TARGET_CONTENT_LOST`。

- 目标不存在/名字被占/目标不受管/目标受保护或保护状态未知（fail-closed）/合并计划会丢失目标独有内容。

### 其他（4）

`UNKNOWN_ACTION`、`SEARCH_QUERY_TOO_LONG`、`CONFIG_INVALID`、`NOOP`。

### 逐码速查（78）

| 码 | 含义/触发 |
|---|---|
| `HOME_NOT_MIGRATED` | 旧 home 数据存在但未迁移到 E2 Vault；先运行 `evolve-migrate plan` |
| `MIGRATION_REQUIRED` | 需要迁移或迁移未完成（如 `state=ready` 需 `--resume`） |
| `MIGRATION_STAGING_INVALID` | staging/ACTIVATE 校验失败（篡改、缺项、越界、sha/rev 不符）；`failClosed:true` |
| `HOME_DB_FOREIGN` | `home.db` 的 `application_id` 不是本应用 |
| `HOME_DB_CORRUPT` | `home.db` 打开/完整性/quick_check 失败 |
| `HOME_SCHEMA_NEWER` | `home.db` 的 `user_version` 高于本代码支持的 schema |
| `HOME_SCHEMA_MIGRATION_FAILED` | schema 迁移或迁移流程失败（报告 `error.code` 常用） |
| `HOME_ROOT_UNRESOLVED` | `skills.root`/`memory.root` 无法解析或非法；启动 fail-closed |
| `HOME_ALREADY_OPEN` | 同一进程/实例重复打开 home（HomeRegistry 单例） |
| `HOME_CLOSED` | home 已关闭后继续读写 |
| `HOME_BUSY` | 拿 `home.lock` 超时；另一进程持锁或旧 runtime 仍存活 |
| `HOME_LOCK_FAILED` | 锁获取/释放失败（非超时类）；提交后释放失败改报 `LOCK_RELEASE_FAILED` 警告 |
| `HOME_DIRTY_UNRESOLVED` | heal 后 touched 路径仍有 dirty，写前阻断 |
| `HOME_DIRTY_CORRUPT` | dirty 记录本身损坏/不可信 |
| `NESTED_TX` | 事务内再次开启事务（锁/事务不可重入） |
| `READ_TX_ACTIVE` | 读事务期间尝试写（同一连接） |
| `PLAN_INVALID` | 计划/参数/路径/形状非法；具体看 `reason`（也用于被篡改的备份 manifest） |
| `PLAN_TOO_LARGE` | 计划序列化超过 16 MiB |
| `PLAN_HANDLER_MISSING` | 计划 kind 未注册 handler |
| `PLAN_NOT_APPLICABLE` | 待批只读/owner-gap（`applicable=false`）不可批准 |
| `PLAN_KIND_DISABLED` | 该计划 kind 在当前配置下被禁用 |
| `PLAN_KIND_UNKNOWN` | 计划 kind 不在允许集合 |
| `PATH_INVALID` | 逻辑/物理路径非法（`..`、绝对路径、保留名、越界段等） |
| `PATH_OUTSIDE_HOME` | 解析后的真实路径逃出 home/受管根（含 symlink/junction） |
| `EXTERNAL_UNRESOLVED` | 外部路径状态无法归类（读失败/类型冲突等） |
| `STALE` | 读后版本已变，CAS 失败；不覆盖 |
| `READ_REQUIRED` | 覆盖/修改/删除前缺少当前版本的精确读证据 |
| `PROTECTED` | 目标受保护（内置/pin/bundled/hub/保护名单/保护未知） |
| `THREAT_BLOCKED` | 写入参数或最终内容命中威胁扫描 |
| `BUDGET_EXCEEDED` | 记忆预算/技能内容/支撑文件/描述/名称等超限 |
| `CONTENT_HASH_MISMATCH` | 内容 hash 与内联字节不符/校验失败 |
| `CONTENT_MISSING` | 引用的内容版本不存在或正文缺失 |
| `PROPOSAL_NOT_FOUND` | 待批 id 不存在 |
| `PROPOSAL_NOT_PENDING` | 待批已 applied/rejected/cancelled/stale，不能再次决定 |
| `PROPOSAL_STALE` | 待批基线已变化，批准被拒 |
| `PROPOSAL_EXPIRED` | 待批超过 TTL，已按拒绝关闭 |
| `APPROVAL_REQUIRED` | 策略要求审批但路径未走 propose |
| `RUN_ACTIVE` | 同名/同 key 运行仍在进行（单飞冲突） |
| `RUN_NOT_FOUND` | run id 不存在 |
| `RUN_NOT_OWNER` | 当前进程不是该 run 的 owner（不能取消/接管） |
| `RUN_NOT_ACTIVE` | run 不在 running 状态 |
| `RUN_EXPIRED` | run 租约/有效期已过 |
| `TX_NOT_FOUND` | 按 tx/run 撤销时找不到事务 |
| `UNDO_UNAVAILABLE` | 版本/事务超出了保留窗口或不可撤销（含 no-op/防伪 handler 拒绝） |
| `EVENT_INVALID` | 事件类型/形状非法（不在 22 类或 payload 超限/字段坏） |
| `STATE_KIND_UNKNOWN` | `home.state` 的 B 状态 kind 未登记 |
| `META_TOO_LARGE` | 单个 meta 值超过 256 KiB |
| `BACKUP_DIRTY` | 有 dirty 时请求备份（需先 heal/物化完成） |
| `SKILL_NOT_FOUND` | 技能不存在（或不在可读集合） |
| `SKILL_ALREADY_EXISTS` | 创建时名称已存在（含归档占用） |
| `SKILL_NAME_MISMATCH` | frontmatter `name` 与目录/参数名不一致 |
| `SKILL_EDIT_NOT_FOUND` | patch 的 `old_string` 在目标中找不到 |
| `SKILL_AMBIGUOUS_EDIT` | patch 匹配多处且未 `replace_all`/未给更精确上下文 |
| `SKILL_INVALID` | SKILL.md 解析/校验失败（frontmatter/结构） |
| `SKILL_CONFIRM_DECLINED` | 前台 create/裸删确认被用户拒绝 |
| `SKILL_CONFIRM_TIMED_OUT` | `skillWriteConfirm=timeout` 等确认超时 |
| `EXTRACT_OWNER_GAP` | extract 目标 owner 未覆盖被移动章节（可用 `owner_covers` 覆盖） |
| `EXTRACT_TARGET_MISSING` | extract 的目标 owner 不存在/不可写 |
| `SUPPORT_CHANGED` | 支撑文件基线变化/不可读/越界 |
| `ARCHIVE_MISSING` | 要恢复的归档不存在 |
| `MEMORY_DRIFT` | 记忆文件与 DB 权威不一致且无法自动归并 |
| `MEMORY_OVERSIZE` | 单条或文件超过预算/上限 |
| `MEMORY_LIMIT` | 记忆写入长度/数量限制 |
| `MEMORY_NOTE_TOO_LONG` | feedback `note` 超过 20 字符 |
| `MEMORY_UNAVAILABLE` | `memory.files.enabled=false`，记忆不可用 |
| `MEMORY_PROVIDER_UNAVAILABLE` | `memory.provider` 非内置 `files`，provider 不可用 |
| `FEEDBACK_UNAVAILABLE` | 反馈能力关闭/不可用（`review.analyzers.feedback.enabled=false`） |
| `TARGET_MISSING` | 合并目标不存在（按策略应存在时） |
| `TARGET_TAKEN` | 目标名字被占用，不能按该策略使用 |
| `TARGET_NOT_MANAGED` | 目标不在受管技能集 |
| `TARGET_PROTECTED` | 目标受保护（内置/pin/保护名单等） |
| `TARGET_PROTECTION_UNKNOWN` | 目标保护状态未知，fail-closed |
| `TARGET_CONTENT_LOST` | 合并计划会丢失目标独有内容 |
| `UNKNOWN_ACTION` | `skill_manage` action 不在 13 个合法值内 |
| `SEARCH_QUERY_TOO_LONG` | 搜索查询超过长度上限 |
| `CONFIG_INVALID` | 读取到的配置值类型/形状非法（服务层回退/报错） |
| `NOOP` | 操作语义上无变化；部分入口以成功文本返回“无需/无变化”，不写事务 |

常见处置：`READ_REQUIRED`/`STALE` → 先读当前内容再写（`/evolution skills refresh` 可同步外部改动）；`HOME_BUSY` → 确认旧进程退出后重试，不要删他人锁；`PROTECTED` → 检查 pin/保护名单/bundled 标记；`THREAT_BLOCKED` → 改内容或检查豁免标签（`review.analyzers.threat.threatExemptLabels`）；`PROPOSAL_STALE` → 让模型/命令重新生成待批；`UNDO_UNAVAILABLE` → 版本已超窗口，改用备份；`MEMORY_PROVIDER_UNAVAILABLE` → 只支持 `files`；`NOT_IMPLEMENTED`/`NOT_SUPPORTED` → 见 [features.md](features.md#能力边界与明确结果)。

## API 错误码（`API_ERROR_CODES`，13 个）

`BAD_REQUEST`、`UNKNOWN_OP`、`UNKNOWN_GROUP`、`NOT_FOUND`、`METHOD_NOT_ALLOWED`、`PAYLOAD_TOO_LARGE`、`SERVICE_UNAVAILABLE`、`NOT_IMPLEMENTED`、`NOT_SUPPORTED`、`SESSION_REQUIRED`、`NO_LIVE_SESSION`、`VALIDATION_FAILED`、`INTERNAL_ERROR` 由 op/路由层直接产生（`NOT_RESTAGEABLE` 已按 DCR-12 移除）。

- `NOT_IMPLEMENTED`：入口存在但依赖端口/机制未实现（`learn`、`review`、`offload`、`condense`、`propose`、`restore`、keep/整树恢复）。
- `NOT_SUPPORTED`：旧机制被删除且不做等价实现；`approval.release`/旧 `migrate.state` 当前按 `UNKNOWN_OP`/`BAD_REQUEST` 处理，不再产生 `NOT_SUPPORTED`。
- `NOT_RESTAGEABLE`：已按 DCR-12 移除；当前 `approval.restage` 对 stale history.undo/restore 与 stale skill 写计划真实重新提案（其他计划 `PLAN_NOT_APPLICABLE`）。
- `SESSION_REQUIRED`：命令需要会话上下文（`/graph edit|delete`、`merge approve/reject/pair`）；`NO_LIVE_SESSION`：模型/子代理任务缺 live parent（typed 结果里也以 `NEEDS_LIVE_SESSION` 文本/服务码出现，路由层未知服务码归 `VALIDATION_FAILED`）。0.4 的深度复核/整理提名/合并作者任务在缺少 live 子代理或提交工具注入失败时返回 `JOB_UNAVAILABLE`/`JOB_FAILED` 的现有错误形状，输出对象校验失败仍是 `JOB_OUTPUT_INVALID`。
- `SERVICE_UNAVAILABLE`：行/服务未挂载或已关闭（如 `/evolution replay` 关闭、`/graph` 关闭、snapshot 缺失）。
- `UNKNOWN_GROUP`：`/evolution params --group` 或 `params.view` 传了不存在的分组；`params.groups` 给出合法列表。
- `UNKNOWN_OP`：路由收到未声明的 op；`BAD_REQUEST` 覆盖形状/参数/枚举/互斥（`field`、`reason`）。
- `UNSUPPORTED`/`REMOVED` 只出现在旧错误映射的说明里，不是 1.0 运行时错误码。

## 警告码（`WARNING_CODES`，10 个）

`LOCK_RELEASE_FAILED`、`MATERIALIZE_PENDING`、`MATERIALIZE_CONFLICT`、`EXTERNAL_SKIPPED`、`SYNC_BUSY`、`EXTERNAL_ISSUES`、`REBUILD_LEFT_UNKNOWN`、`BACKUP_VERIFY_WARN`、`MIGRATION_RESIDUE`、`CONFIRM_UNAVAILABLE`。

语义：提交/物化成功但锁释放失败（`LOCK_RELEASE_FAILED`，不推翻提交）；DB 已提交但文件物化未完成（`MATERIALIZE_PENDING`，保留 dirty 待重试）；物化遇到外部改动并保留（`MATERIALIZE_CONFLICT`，记 `conflict` 事件）；同步跳过/忙/有 issue；重建留下未知项；备份校验告警；迁移残留；确认端口不可用按放行处理。警告随回执/诊断上报，不当作失败。

## HTTP 状态与错误码对照

| HTTP | 何时 | `error.code` |
|---|---|---|
| 200 | op 成功 | —（`ok:true, rev, data`） |
| 200 | op 失败（业务/参数/权限/NotFound 等） | `ERROR_CODES` 或 `API_ERROR_CODES`；如 `NOT_FOUND`、`BAD_REQUEST`、`SERVICE_UNAVAILABLE`、`NOT_IMPLEMENTED`、`PROPOSAL_*` |
| 400 | body 缺失/读取失败/JSON 非法/形状错/`op` 缺失/`params` 非对象 | `BAD_REQUEST`（`params.reason`/`params.field`） |
| 404 | 路径不是两条 exact 路由之一 | `NOT_FOUND{path}` |
| 405 | 方法不是 POST（`routes.ts` 内分支；真实宿主平台 exact-fetch 只挂 POST，非 POST 先被平台返回 404 plain `not found`） | `METHOD_NOT_ALLOWED{method}`（响应头 `allow: POST`） |
| 413 | 请求体超过 64 KiB（`content-length` 预检或流式累计） | `PAYLOAD_TOO_LARGE{limit}` |

平台层（Host/Origin/凭据/owner）在 handler 前拒绝的 403/404 不经过家族错误 envelope。客户端对 `ok:false` 按 `error.code` 做 8 语本地化；未知码回退通用文案。

请求的 `Content-Type` **不作强制校验**（同源信任，G8-9 记录）：`text/plain` + JSON body 仍会进入 op 分发；body 不是合法 JSON 时才返回 `400 BAD_REQUEST{reason:'json-invalid'}`。不要把 415 当作契约；如需媒体类型校验属后续 DCR/加固。

客户端自身还有传输层失败码 `TRANSPORT_UNAVAILABLE`：当宿主没有向客户端 seat 注入 transport（`evolutionClientTransport`/`evolutionTransport`）时，客户端调用返回 typed、可重试、已本地化的失败，而不是空态/假网络错误；它不在 HTTP/API 错误 envelope 中，见 [developer/architecture.md](developer/architecture.md#读路径与客户端)。

## 警告码逐项

| 警告 | 触发 | 对调用方的含义 |
|---|---|---|
| `LOCK_RELEASE_FAILED` | 提交/物化成功但释放 `home.lock` 失败 | 操作已成功；诊断/回执带警告；后续写可能短暂 `HOME_BUSY` |
| `MATERIALIZE_PENDING` | DB 已提交、磁盘物化失败 | 数据在 DB 中；文件待 heal；不要当作文件已更新 |
| `MATERIALIZE_CONFLICT` | 物化时磁盘文件与 before/after 都不匹配 | 外部文件被保留；`conflict` 事件；后续按 external 导入 |
| `EXTERNAL_SKIPPED` | 同步跳过某些路径（类型/大小/不可读等） | 见同步报告与诊断 |
| `SYNC_BUSY` | 同步等待超时（短同步 `skipIfBusy`） | provider/搜索短暂用 DB 当前值；`complete:false` |
| `EXTERNAL_ISSUES` | 同步发现外部 issue（越界/类型异常等） | 读同步报告；不覆盖磁盘 |
| `REBUILD_LEFT_UNKNOWN` | 重建后仍有未识别文件/目录 | 需人工查看；重建报告列出 |
| `BACKUP_VERIFY_WARN` | 备份校验告警（非阻断） | 复核备份目录/权限 |
| `MIGRATION_RESIDUE` | 激活后仍有迁移残留文件 | `migrate verify` 查 `residue`；必要时重跑/回滚 |
| `CONFIRM_UNAVAILABLE` | 确认端口不可用/无人值守 | 按保留语义放行；不伪造用户确认；审计记录 |

## 旧 `E-3xx` 映射（`LEGACY_ERROR_MAP`，26 条）

定义在 `shared/contract.ts` 的 `LEGACY_ERROR_MAP`：`[旧码, 1.0 目标, 说明]`。1.0 命令/HTTP 层**不再发射** `E-3xx`；旧 UI/脚本分支按表迁移。

| 旧码 | 1.0 去向 | 说明 |
|---|---|---|
| E-301 | `SERVICE_UNAVAILABLE` | approval 服务/行不可用 |
| E-302 | `SERVICE_UNAVAILABLE` | curator 服务/行不可用 |
| E-303 | `SERVICE_UNAVAILABLE` | replay/分析器不可用 |
| E-304 | `REMOVED` | 旧 approval release/restage lease 已删除；`approval.release` 退役，`approval.restage` 已重做为 history/skill-write 重新提案 op（旧 lease 错误不再产生，1.0 不再发射 NOT_SUPPORTED） |
| E-305 | `SESSION_REQUIRED` | 无 live session/agent（模型任务也见 `NO_LIVE_SESSION`） |
| E-306 | `REMOVED` | 旧 restage 重放语义已按 DCR-12 退役；用 proposal decide/restage 替代，1.0 不再发射 NOT_RESTAGEABLE |
| E-307 | `SERVICE_UNAVAILABLE` | 设置/configForms 不可用 |
| E-308 | `UNKNOWN_GROUP` | 未知 `/evolution params` 分组 |
| E-309、E-310、E-313、E-314、E-317、E-318、E-319、E-320、E-321、E-322、E-326 | `REMOVED` | 旧命令面错误，1.0 无对应 |
| E-311、E-312 | `REMOVED` | 旧设置写入路径，由 configForms 取代 |
| E-315、E-316 | `REMOVED` | 旧参数写入错误，configForms 拥有写入 |
| E-323 | `SERVICE_UNAVAILABLE` | host 数据面/通道探针不可用（typed `SERVICE_UNAVAILABLE`） |
| E-324 | `SERVICE_UNAVAILABLE` | restricted preset 不可用 |
| E-325 | `SERVICE_UNAVAILABLE` | host 数据面载体缺失 |

迁移说明：旧脚本若按 `E-3xx` 字符串判断，应改为按上述 1.0 码判断；`REMOVED` 仅表示旧分支没有等价实现，不表示对应功能不可用——例如旧 E-304 的“释放执行中记录”在 1.0 没有 executing 状态，直接用 `approval.reject`/`cancel`。

## Stale、CAS 与待批过期

| 情形 | 结果 |
|---|---|
| 写时未读当前版本 | `READ_REQUIRED`（`params.resource` 指出资源） |
| 读取后当前版本变化（覆盖/局部 patch/删除/换支撑文件） | `STALE`（CAS 失败，不覆盖） |
| 待批创建后基线变化 | 批准时重校验失败，提案标 `stale`；`approval.preview` 返回 `PROPOSAL_STALE`；不会静默应用旧计划 |
| 待批过期（`pendingTtlMs>0` 且超时） | 视为拒绝并关闭（`reason=ttl_expired`）；`expireProposals` 或批准前门处理；`PROPOSAL_EXPIRED` |
| 待批已是终态 | `PROPOSAL_NOT_PENDING`（已拒绝/已取消/已应用）；`PROPOSAL_NOT_FOUND` 不存在 |
| 只读/owner-gap 待批（`applicable=false`） | 批准 `PLAN_NOT_APPLICABLE`；只能 reject/cancel |
| 读取的 `/graph` 记忆节点快照与当前索引不一致 | `STALE{reason:'memory-index'}`，不写 |
| 计划超大小/未知 kind/缺 handler | `PLAN_TOO_LARGE` / `PLAN_KIND_UNKNOWN` / `PLAN_HANDLER_MISSING` / `PLAN_KIND_DISABLED` |
| 版本被保留策略裁掉 | `UNDO_UNAVAILABLE`（版本不在窗口，不是静默 noop） |

待批状态机：`pending → applied | rejected | cancelled | stale`。没有 `approved`/`executing` 中间态；`/evolution release`/`approval.release` 已按 DCR-12 退役（命令/op 不再存在）；`approval.restage` 保留为可执行 op（stale history.undo/restore 与 stale skill 写计划重新提案；旧 `NOT_RESTAGEABLE` lease 错误码不再产生）。`approval.preview` 在待批 `available:false` 时给 `reason` 与可选 `code`（`PROPOSAL_STALE`/`PROPOSAL_EXPIRED`/`PLAN_NOT_APPLICABLE`）。

## Confirm 与审批的错误边界

- `SKILL_CONFIRM_DECLINED`：用户在 `skillWriteConfirm` 提示中拒绝；不写、不改。
- `SKILL_CONFIRM_TIMED_OUT`：`timeout` 模式等待超时；不写。
- `CONFIRM_UNAVAILABLE` 不是错误是警告：提示端口不可用/无人值守时按 0.69.1 保留语义放行，并在回执/诊断里记录；不伪造“用户已确认”。
- `APPROVAL_REQUIRED`：写策略要求审批但绕过了审批通道（如直接 apply 一个 `requiresApproval` 计划）；正常工具/命令路径会落 Proposal 而不是报错。
- **操作员守卫**：`ApprovalService` 的 `approve`/`reject`/`cancel`（含 `decide`）只接受 `actor.type` 为 `user` 或 `system`；模型 actor（`session`/`agent`）或其他非操作员在 TTL 扫描/决定/证据观察之前就被拒绝，返回 `PLAN_INVALID{reason:'approval-actor-not-operator', action, actorType}`（G8-2；不新增错误码）。只读视图/列表与系统 TTL `expire` 不受此守卫限制；路由/命令固定传 `{type:'user'}`。`observeTxWrites` 仍记计划原 actor。
- `THREAT_BLOCKED`：写入/计划内容命中威胁扫描；读模型/注入命中是过滤 + withheld，不抛给模型。
- `PROTECTED` / `TARGET_PROTECTED` / `TARGET_PROTECTION_UNKNOWN`：保护名、pin、bundled/hub、内置技能；保护状态读不到时 fail-closed。
- `REQUIRES_APPROVAL` 仅在服务结果码映射中出现（`mapServiceCode`：已知码透传，未知归 `VALIDATION_FAILED`）。

## 迁移相关错误

- 备份/回滚：被篡改或越界的备份 manifest → `PLAN_INVALID`（`verifyBackup` 返回 `ok:false`；`rollbackFromBackup` 零写）；
- ACTIVATE：越界/缺项/`..` 条目 → `MIGRATION_STAGING_INVALID` + `failClosed:true`，resume 不清 staging、不移动文件；
- 旧宿主仍活：`HOME_BUSY`（`params.reasons` 列出 run-owner/lease/lock 线索）；
- 迁移失败：报告 `error.code` 可为 `HOME_SCHEMA_MIGRATION_FAILED`/`MIGRATION_STAGING_INVALID`/`HOME_DB_CORRUPT`/`HOME_BUSY`，`status=failed`；激活后校验失败为 `partial` 并提示保留备份与 legacy；
- 未激活前发生异常：报告带 `rollback.preActive` 与备份目录；已激活后校验失败不自动回滚，按 [migration.md](migration.md) 人工回滚。

## 排障入口

1. `/evolution doctor --json`：看 facts（home/dirty/migration/lock/capabilities/services）与 runtime（rows/commands/routes/services/diagnostics/host）；`lock`/`host` 为 `unknown` 是诚实输出，不是故障。
2. `/evolution params`：核对实际 key 与来源（`row`/`default`/`unregistered`）；配置键名不匹配时这里最容易看出。
3. `/evolution pending --detail` 与 `approval.preview`：确认待批是否过期/不可应用/基线已变。
4. 迁移：`evolve-migrate plan` 查看源报告；`evolve-migrate verify --root <vault-root>` 核对 staging/active Vault。
5. 诊断条目只存在内存；需要保留现场时用 `--json` 落文件（`--report` 或重定向），不要手工改 Vault `state.db` 或旧 `home.db`。
