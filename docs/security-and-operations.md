# 安全与运维

本文覆盖 1.0 的写入互斥、路径边界、保护与审批、备份/恢复/保留、诊断与迁移安全。运行时的权威只有 `<DSH_HOME>/evolution/home.db` 与一条写链；技能/记忆文件是物化视图，外部编辑会被导入或报冲突，不会被静默覆盖。

## 锁、单写者与双平面

- **一把 home 锁**：写事务通过平台 `withFileLock(<home>/home, fn, { waitMs: 15000, signal })` 串行，锁文件是 `<home>/home.lock`。进程内先经 `HomeRegistry` 单例与写队列；嵌套 `transact` 返回 `NESTED_TX`；不同进程/实例之间由平台文件锁互斥。读不取 home 锁，走 SQLite WAL 快照。
- **等待与超时**：拿锁超时映射 `HOME_BUSY`（可重试，不伪装成业务失败）；请求取消经 `AbortSignal` 透传。
- **自有 PID 残留**：只有“锁文件内容恰为本进程 PID、且进程内无活跃写者”时，做一次有界修复（重读确认 → unlink → 重试一次）；绝不删除其他进程的锁；他人锁/活 PID 需等其退出或人工处理。
- **提交后释放失败**：DB 已提交、物化已完成但锁释放失败时，不推翻已提交事务，返回成功 + `LOCK_RELEASE_FAILED` 警告/诊断；若同时有操作错误，以操作错误为主并附释放失败信息。不重跑、不重复应用。
- **锁内只做短事**：heal、校验、DB 事务、短物化、清 dirty；不在锁内调用模型/子代理/网络/长读。长任务（复核、合并作者、整理）用 `run` 表声明所有权与单飞，不持有 home 锁等模型。
- **双平面（桌面 + Web 共享同一 `DSH_HOME`）**：两个平面写同一个 `home.db` 时由 `home.lock` 串行；跨进程内容变化由 `RevisionWatcher`（约 1s 轮询 `contentRevision`）失效平台技能缓存；外部文件改动通过 hash/stat 比对在同步或写前被检测。双平面的真实宿主并发、崩溃、锁残留尚未真机验证（见 [developer/verification.md](developer/verification.md)）。

## 路径、根与大小边界

- **根**：`homeDir`、`stage/`、`legacy-0.69/`、`migration/` 是保留根；`skills.root`、`memory.root` 必须规范化（realpath）、不存在重叠、不落入保留根；`memory.root` 不能在 `<evolutionHome>` 内；路径包含控制字符、Windows 设备名、尾点/尾空格、`.evolution-tmp-`/`.evolution-trash-`/`.environment-` 等前缀都被拒绝（`HOME_ROOT_UNRESOLVED`）。
- **home 内约束**：逻辑路径必须是规范相对路径，拒绝 `..`、绝对路径、盘符、反斜杠与空段（`PATH_INVALID`/`PATH_OUTSIDE_HOME`）；物化/重建/GC 前对每一段做 lstat，任何符号链接/junction 逃逸被拒绝（`PATH_OUTSIDE_HOME`），不跟随链接删除或写入 home 外。
- **外部编辑**：`path` 记录 `content_hash`（期望值）与 `materialized_hash`（最后已知磁盘值）。同步按矩阵处理：文件被外部修改且无 dirty → 导入为 `external.import` 新版本；外部删除 → `external.delete`；无法归类 → `external.issue`，保留磁盘文件；与 dirty 冲突时**保留外部文件**、记 `conflict` 事件并清 dirty，不覆盖。文件系统没有原子 CAS：校验→rename/unlink 窗口是 best-effort（delete 用 rename 到 `.evolution-trash-*` + hash 校验），不声称绝不覆盖并发外部写。
- **写入失败不回滚 DB**：DB 提交即权威；物化失败保留 dirty 并返回 `MATERIALIZE_PENDING` 警告，下次 open/写前 heal 重试；只有“文件与 before/after 都不匹配”才进冲突保留分支。
- **大小/配额上限**（`shared/limits.ts`）：单内容 8 MiB；单个 TxPlan 16 MiB（含 base64 膨胀）；单事件 payload 64 KiB；每事务最多 64 事件；单 meta 值 256 KiB；run 结果 256 KiB；单次同步最多 200 项；待批分页默认 50。超限返回 `PLAN_TOO_LARGE`/`BUDGET_EXCEEDED`/`META_TOO_LARGE` 等 typed 错误。HTTP 请求体 64 KiB（`PAYLOAD_TOO_LARGE`/413）。
- **技能内容限制**：`skillContentChars` 默认 100,000 字符（只能调低）；`maxSkillFileBytes` 1 MiB；名称 ≤64；描述 ≤1024；硬上限超限拒写（`BUDGET_EXCEEDED`），软上限只是健康标记。支撑文件受管目录 + 引用策略（`citationPolicy`、`supportFileCharPolicy`）。
- **威胁**：`review.analyzers.threat.enabled` 默认开；写入参数预扫与最终内容扫描共用同一 validator，超 `maxScanChars` 截断后扫描；命中 `THREAT_BLOCKED`。注入/读模型命中按条目过滤并形成 withheld，且不记注入证据；`threatExemptLabels` 豁免标签唯一落在 `review.threat.threatExemptLabels`（运行时读 `review.analyzers.threat.threatExemptLabels` 并回退该别名）。配置 key 的当前不一致见 [configuration.md](configuration.md#安全相关配置)。

## 审批、保护、pin 与内置技能

- **审批**：`evolution-approval.enabled=false` 默认直接写；开启后，可暂存写入（memory/skill，含 `/graph` 写入）在 `evolution-approval.stageForeground=true` 时进入 `proposal` 待批（后台来源始终受拦），`stageForeground=false` 时只拦后台来源。待批就是 kernel `proposal` 表，没有第二队列/lease/executing；批准只应用存储计划并重新校验 CAS/读证据/保护/预算/威胁；过期关闭为拒绝且不执行；`applicable=false` 只可 reject/cancel。
- **操作员守卫**：`ApprovalService` 的 `approve/reject/cancel/decide` 只接受 `user`/`system` actor；模型 actor（`session`/`agent`）或其他非操作员返回 `PLAN_INVALID{reason:'approval-actor-not-operator'}`，且在任何 TTL/决定/证据动作之前拒绝（G8-2）；只读视图/列表与系统 TTL `expire` 不受限。路由/命令固定以 `user` 操作；`observeTxWrites` 记计划原 actor（模型/用户）。
- **工具内确认**：`skillWriteConfirm` 只影响前台 create 与裸 delete；`ask`/`timeout` 走真实 `userQuestions.ask`；无 prompt/无人值守按保留语义放行并记录 `CONFIRM_UNAVAILABLE`，不伪造确认；拒绝/超时分别 `SKILL_CONFIRM_DECLINED`/`SKILL_CONFIRM_TIMED_OUT`。
- **独立开关**：`merge.mergeApproval`（合并待批）与 `evolution-approval.approvalConfirm`（工作台二次确认）不替代普通审批；curator 的归档/consolidate 不走普通审批，但每次都经过 `WritePolicy` 与保护校验。
- **保护矩阵**：内置 `plan` 永远受保护；`bundled`/`hub-installed` 标记的技能按旧语义拒绝写入/删除/后台复核；`pin` 拒绝删除与后台复核写入（`pin/unpin` 本身不允许来自后台复核）；`curator.protectedSkillNames` 是生效保护名单（`skills.protectedSkillNames` 为迁移别名）；`curator.referencedSkillNames` 阻止被引用技能被生命周期处理。保护状态读不到或未知时 fail-closed：`TARGET_PROTECTION_UNKNOWN`/`PROTECTED`，不跳过。
- **权限边界**：写只经 `skill_manage` 工具、`memory` 工具、`/evolution` 命令、`/graph` 写入、两条 exact 路由与迁移器；客户端不直接调用 `globalThis.fetch`，经注入 transport seat（`evolutionClientTransport`/`evolutionTransport`）打两条 exact 路由；无 seat 时返回 typed `TRANSPORT_UNAVAILABLE`（不伪造空态）；工具/路由不读平台私有字段，不合成 Agent/scope（PTC 复核例外由 `verify-expiry` 登记的 platform-exception 管理）。host 无 UI 与客户端加载。

## 备份、恢复、GC 与保留

**备份**：

- 迁移前备份是当前唯一带 CLI 的备份入口：`<DSH_HOME>/evolution-migration-backup/<stamp>/`，含 `manifest.json`、`BACKUP_COMPLETE` 与 `evolution/`、`memories/`、旧技能根、`units/skill`、`merge` 旧单元、`storages/evolution.json` 副本、profile 文件的副本；备份不修改旧 home；`session-query.db*` 不备份。
- 内核提供 `backupTo`（SQLite 备份）与 `rebuildMaterialized` 能力，用于测试/服务层恢复物化树；**1.0 当前没有用户可见的“备份/恢复 home”命令或路由**，也没有在设置页暴露。需要整库备份时先停宿主，再复制 `evolution/`（含 `home.db` 及 `-wal`/`-shm`）或使用迁移器备份；不要在运行中只拷 `home.db` 单文件。仅复制物化树不能替代 DB 备份（DB 是权威）。
- **恢复物化树**：删掉/改坏技能文件可在重启或写前由 heal/同步导入/重建恢复；冲突文件保留在磁盘，不覆盖。外部编辑想撤销时用 `history`/`undo`；已提交的 DB 状态不能靠删文件“回滚”，只能撤销事务或从备份恢复。

**保留与 GC**（`kernel/retention.ts` 默认值）：

| 项 | 默认 |
|---|---|
| `skillVersionKeep`（每技能版本单元） | 20 |
| `txOpRetentionDays` / `eventRetentionDays` / `artifactRetentionDays` | 90 / 90 / 90（artifact 窗口自动 ≥ event+1） |
| `contentGraceDays`（未引用内容宽限） | 7 |
| `proposalRetentionDays` / `runRetentionDays` / `txRetentionDays` | 90 / 90 / 90 |
| `tombstoneRetentionDays` | 30 |
| `archiveRetention` / `archiveRetentionDays` | `report` / 365 |

- GC 只清窗口外且未被引用的内容/tx/tx_op/事件/artifact/tombstone/terminal proposal/run/归档路径；被当前 path、pending proposal、undo 链、事件 payload 引用的内容保留；archive 过期默认 `report`（只报告候选），`prune` 才删除归档路径；GC 后做 `PRAGMA foreign_key_check`。marker 不消耗 `skillVersionKeep` 单元。
- **当前接线**：`home.gc` 是内核 API，服务层/测试覆盖；1.0 当前**没有用户可见的定时 GC 或手动 GC 命令/配置项**（`/evolution` 无 gc 子命令，`/evolution params` 也无保留窗口参数）。因此不要把“保留窗口已配置”理解为后台会自动清理；在真机/运维接线前，库会按写入增长，长期运行需关注 DB 体积。
- **dirty/heal**：启动、每次写前与需要时 heal；touched 路径仍有 dirty 阻断写入（`HOME_DIRTY_UNRESOLVED`）；外部文件 hash 与 before/after 都不匹配时保留外部文件并记冲突；`delete` 用 rename-trash 后校验再 unlink；stale 临时/trash 在 heal/finalize/rebuild 中清理。

## 诊断、参数与运维观察

- `/evolution doctor [--json]`：home 计数与路径、服务状态、诊断条目、facts/runtime；`lock` 与 `host` 当前诚实 `unknown`（公开 API 不暴露锁诊断与宿主版本）。`dirty>0`、`migration.state!=active` 是 warn；服务可用数 <2 为 warn；`commands`/`routes` 为空为 warn。
- `/evolution params [--group] [--json]`：核对实际配置 key、来源（`row`/`default`/`unregistered`）与 `applies`；旧 key 名与新 key 不一致时这里能看出。它只读，不触发写。
- `/evolution curator status|report`、`/evolution maintain report`、`/evolution skill history`、`/evolution pending --detail`：核对整理、维护、版本与待批状态。
- 诊断条目是内存 sink，重启即清；需要留证时把 `--json` 输出落文件。
- 观察数值口径：`doctor.home.revision` 是 home revision，`contentRevision` 是内容修订（用于 provider 缓存失效）；`dirty` 是未物化路径数；`events` 是事件数。

## 迁移安全

- **备份校验**：`verifyBackup(backupDir, roots)` 核对 `BACKUP_COMPLETE` ↔ `manifest.json` 的 sha、逐文件 bytes/sha、所有 `targets[].original`/`backup`、`files[].path` 必须在允许根（`evolution` 数据根、memories、旧技能根、`units/skill`、`merge` 旧单元、`storages/evolution.json`、profile 文件）与备份目录内，且无 `..`/绝对路径/symlink；篡改 → `PLAN_INVALID`，回滚零写。
- **ACTIVATE 校验**：`validateActivate` 校验字段、staging sha/state/rev、manifest 必须是本 home 的合法 source→legacy 移动/复制白名单且恰好覆盖当前计划；越界/重复/缺失/`..`/symlink → `MIGRATION_STAGING_INVALID{... failClosed:true}`，`--resume` 不清理、不移动。
- **旧宿主存活检查**：run-owner 90s 心跳、活跃 lease、`state.lock`/`.authority/home.lock` 活 PID → `HOME_BUSY`；`.tree-lock` 只报告不阻塞（已退役）。
- **平台原生文件**：`session-query.db*` 不迁移、不移动、不备份、不进 legacy；`storages/` 下除 `evolution.json` 外的平台文件不碰。
- **迁移不读秘密**：报告 `source.env` 只记变量是否设置；不读取 `.credentials.yaml`/`.deepseek-key` 等凭据文件；备份/报告/legacy 中不含密钥。
- **回滚**：先停 1.0 宿主；`rollback --backup <dir>` 校验失败零写；回滚会丢弃迁移后新写入的 1.0 数据（备份是迁移前快照）。步骤与限制见 [migration.md](migration.md#7-回滚)。

## 运维手册

**日常检查**（只读，不取写锁）：

1. `/evolution doctor --json`：关注 `dirty`（应为 0）、`migration.state`（迁移后为 `active`）、`services` 里应有服务是否 `available`、`diagnostics` 是否持续增长。
2. `/evolution skills health` 与 `/evolution curator status|report`：看结构问题与上次整理结果；健康告警不自动修复。
3. `home.db` 与 `evolution/` 目录体积；若长期运行且没有自动 GC（当前未接），关注 `tx`/`event`/`artifact`/`content` 增长。
4. 备份：停宿主后复制整个 `<DSH_HOME>/evolution/`（含 `home.db-wal`/`-shm`）与 `<DSH_HOME>/memories/`；仅复制物化树不能替代 DB。

**升级到 1.0**：

1. 停旧宿主，记录旧 bundle 版本与 profile。
2. `migrate home --dry-run` → 检查 conflicts/unresolved/unmapped → `--commit` → `verify`。
3. 安装 1.0 三包到 profile（发布后走 registry；当前为本地 tarball），按迁移报告重设部署配置与 E3 设置。
4. 启动后执行 [getting-started.md](getting-started.md#5-首次使用验证清单)；保留备份与 `legacy-0.69`。

**回滚到 0.69.1**：停 1.0 宿主 → `migrate rollback --backup <dir>` → 重新安装/启动旧 bundle。见 [migration.md](migration.md#7-回滚)。

**故障处置**：

| 症状 | 原因 | 处置 |
|---|---|---|
| `HOME_BUSY` | 另一进程持锁/旧宿主未退 | 查宿主进程与锁文件内容；等其退出后重试；不要删他人锁 |
| `HOME_DIRTY_UNRESOLVED` | touched 路径物化失败/冲突未解 | `doctor` 看 dirty；修复磁盘权限/占用；重开宿主触发 heal；必要时先修好磁盘再写 |
| 写成功但文件没更新（`MATERIALIZE_PENDING`/`MATERIALIZE_CONFLICT`） | 物化失败/外部改动被保留 | 读 `doctor` 与诊断；修权限后重试；冲突文件保留在磁盘，用 `history`/`undo` 或手工合并，不要删 DB 行 |
| 外部改了技能/记忆文件 | 同步检测到 external | 读模型按 external 版本呈现；需要回收旧版用 `history`/`undo`；不要同时手改与写工具 |
| 待批批准报 `PROPOSAL_STALE`/`PROPOSAL_EXPIRED`/`PLAN_NOT_APPLICABLE` | 基线变/超时/只读 | 重新生成计划或取消；过期已自动关闭为拒绝，不会执行 |
| 技能写 `PROTECTED` | 内置/pin/bundled/hub/保护名单 | 核对该技能来源；`unpin` 仅对 pin 有效；内置与 bundled/hub 不可改 |
| `HOME_DB_CORRUPT` | DB 损坏/非本应用文件 | 停宿主，保留现场与备份；从备份恢复；不要用 `sqlite3` 手工改表；`HOME_DB_FOREIGN` 说明文件不是本应用库 |
| `HOME_ROOT_UNRESOLVED` | 根缺失/重叠/保留名/在禁区内 | 看 `reason`/`detail`；修 profile 的 `skills.root`/`memory.root` 后重启；`memory.root` 不能放 `<evolutionHome>` 内 |
| 迁移 `--commit` 报 `MIGRATION_REQUIRED` | 上次激活中断（`state=ready`） | 停旧宿主后 `--resume`；不要删 `migration/` |
| 迁移 `HOME_BUSY` | 旧 run-owner/lease/lock 活跃 | 停旧宿主等 lease 过期/心跳超时；`reasons` 列出线索 |
| 迁移后 `partial` | 激活后校验失败 | 保留备份与 legacy；按 `migrate verify` 逐项排查或回滚；不要启动宿主继续写 |
| 磁盘满/权限错误 | 物化/备份失败 | 释放空间/修 ACL；重试或 heal；迁移备份失败不会开始写旧 home |

**恢复演练**：用迁移备份在隔离 `<DSH_HOME>` 上跑 `rollback --backup <dir>` 验证清单/哈希校验；不要在真实 home 上以回滚做日常恢复。

## 数据边界与隐私

- **本地落盘**：记忆、技能、历史、待批、运行记录、报告与诊断都在 `<DSH_HOME>` 下的 `home.db`/物化树/`legacy-0.69`/备份目录；插件不向外部上传。轮到的模型调用由宿主经其模型提供方发出。
- **可能离开本机的内容（模型通道）**：对话上下文里已含的正文与工具结果本来就会发给模型提供方；1.0 设计上还有这些家族通道会发送数据，但当前大多未接线——复核（把会话前缀/提示词交给当前模型）、curator LLM 提名（候选技能与整理提示词）、discovery 域生成（名称/描述/触发信息）、merge 作者/Aux 复核（A/B/目标技能与合并提示词）。**自动复核、AuxModel、curator 提名、`/skill-domain generate` 当前均未接**（调用返回 typed 不可用），所以当前不会由这些后台路径额外外发。
- **不读取的秘密**：迁移器不读 `.credentials.yaml`/`.deepseek-key` 等凭据；报告 `env` 只记变量是否设置；诊断/报告不写入 API key 或 token。
- **记忆威胁过滤**：注入渲染会过滤命中威胁规则的条目，并跳过超大文件；过滤/超限/external 漂移时不记注入证据。当前注入未接 runtime，因此这一层只在服务层生效。
- **模型提供方边界**：使用外部提供方时，上述内容受提供方条款约束；不要把密钥或敏感个人数据写进记忆/技能，除非接受它随上下文发送给模型。威胁扫描不能替代人工审查。
- **日志**：插件诊断是内存 sink，不落日志文件；宿主日志由平台负责。迁移/回滚/报告文件可能含旧路径与旧内容（归档/备份），按数据敏感度保护目录权限（备份 0700，Windows 按 ACL）。

### 根解析失败原因（`HOME_ROOT_UNRESOLVED.params.reason`）

| reason | 触发 |
|---|---|
| `missing` / `not-a-directory` / `stat-failed` | 根路径不存在、不是目录或不可 stat |
| `reserved-name` | 根 basename 是保留名（`.archive`、`home.db`、`home.lock` 等）、Windows 设备名或尾点/空格段 |
| `control-char` / `internal-prefix` | 路径含控制字符或 `.evolution-tmp-`/`.evolution-trash-`/`.environment-` |
| `overlap` / `memory-inside-home` | 根互相重叠、与 home/stage/legacy/migration/备份重叠，或 `memory.root` 位于 `<evolutionHome>` 内 |
| `missing-parent` / `root-outside-home` | 自定义根父级不存在（`<EH>` 外不允许隐式建链）或越出允许范围 |
| `unreadable` / `not-real` | realpath 不可读或链接解析失败 |

修法：改 profile/patch 的 `skills.root`/`memory.root` 后重启；不要用创建假目录绕过（`memory.root` 在 `<evolutionHome>` 内永远不会被接受）。

### 迁移备份内容与核对

`migrate home --commit` 的备份目录包含（按实际存在）：`manifest.json`、`BACKUP_COMPLETE`、`evolution/`（跳过 `migration/`、`legacy-0.69/`、`stage/`、`home.db*`、`home.lock`、`session-query.db*`、临时/trash 项）、`memories/`、旧 `skills/`（若与 `skillsRoot` 不同）、`units/skill`、`merge` 旧单元布局、`storages/evolution.json`、`profile/`（`cordis.patch.yml`、`settings.yaml*`、`package.json`、`.evolution-install.json`）。

核对：`BACKUP_COMPLETE` 的 `manifestSha256` 应等于 `manifest.json` 的 sha256；`files`/`bytes` 与目录统计一致；`rollback --backup` 会逐文件校验字节/sha 并在任何写入前拒绝篡改。备份目录权限按 0700 设计（Windows 由 ACL/用户目录隔离）；不要放进受管根或公开共享目录。备份不替代 `legacy-0.69`（一个是迁移前快照，一个是旧数据只读归档）。

## 已知边界（未验证/未接线）

1. **真机未验**：真实宿主加载、桌面/Web 双平面并发与崩溃、Windows 锁/句柄行为、`userQuestions` 真机确认、平台 `skill` 工具/缓存失效、真实浏览器 UI、`configForms` 实写与 locale 注册、客户端 transport seat 的宿主适配（当前无 seat 时为 `TRANSPORT_UNAVAILABLE`）均未完成真机验证（G5）；G05 默认只验冻结契约，`--platform` 对 live rc.2 的重验未跑。
2. **自动流程未接**：定时 GC、备份自动化、复核/整理自动触发、维护 handoff 注入、记忆自动注入均无平台适配器；不要依赖后台自动维护。
3. **无加密/无多用户隔离**：`home.db` 与物化文件是本地明文；HTTP 路由不做跨用户作用域，依赖平台 Host/Origin/凭据/owner 准入。
4. **并发外部写 best-effort**：文件系统无原子 CAS；外部进程在“校验→rename/unlink”窗口并发改同一文件时可能产生冲突/覆盖，1.0 以保留冲突与导入检测降低风险，不承诺强一致。
5. **旧组件安全边界未变**：威胁扫描是模式/规则扫描，不是沙箱；启用模型通道后数据会发送到提供方（见 [features.md](features.md#复核与反馈)）。
6. **保留窗口无自动执行**：见上；手工清理 DB/文件会破坏权威，不要直接删 `home.db` 内记录。
7. **engines 与当前宿主**：清单 `^24.22.3 || >=26.4.0`，当前 Web 宿主 26.4.0 低于该范围；发布前必须对齐（DCR-8/G5）。
