# 安全与运维

当前版本 **0.83.0**（平台线 DSH `0.4.0-rc.2`；npm `next`；DSH `0.4.0-rc.1` 线使用 0.82.0，DSH 0.3.0-rc.5 线使用 0.79.0，`latest` 为 0.77.0 / rc.4），以 **E2 Vault** 为唯一持久权威：`<DSH_HOME>/evolution/state.db`（SQLite，WAL + synchronous=FULL；8 表 `meta/objects/commits/events/proposals/runs/read_evidence/requests`）+ 物化 `skills/`、`<DSH_HOME>/memories/` 投影。旧 `home.db` 只由离线迁移器读取；旧 HomeKernel/旧 WritePolicy 处理器/旧 0.69 迁移已删除（DCR-21）。架构见 [developer/architecture.md](developer/architecture.md)。

## 并发与锁

- 两个平面（桌面/Web）共享同一 `DSH_HOME` 时，通过 Vault home 锁串行：平台 `withFileLock` 锚点 `<homeDir>/home`，锁文件 `<homeDir>/home.lock`（记录 `<pid>\n`）；`HOME_BUSY` 表示其他进程持有锁或旧 runtime 仍存活，不要手工删除他人的锁。
- Vault 写事务/提交、材料化、reconcile、proposal 决定在 home 锁内执行；`syncExternal` 短同步走 `skipIfBusy`/`waitMs`（provider 持锁时不阻塞默认 15s）。
- 跨进程外部编辑由 reconcile 导入并提交 `external` commit；受保护路径外部变化会被隔离到 held，不覆盖磁盘。

## 写路径与授权

- 唯一提交授权点为 `change/authorizer.ts`：base CAS、actor/origin/job deny、读证据、路径规范化/逃逸检查、内容/大小预算、threat 扫描、保护矩阵、archive/active 策略。
- 威胁扫描覆盖完整规范化文本（无有损窗口/截断）；不因内容含 NUL 等字节跳过扫描，命中阻断规则统一为 `THREAT_BLOCKED`；`maxScanChars` 仅为兼容保留的历史提示，不改变判定。
- 保护矩阵读取 skill entry attrs：pinned/protectedSkillNames/background_review/bundled/hub-installed；覆盖普通写、新 support 文件、markers/`setAttrs`、pin/unpin、archive、extract target。
- 旧业务服务/命令通过 `VaultMemoryHome` 兼容层构造旧 `TxPlan`/Proposal；`VaultHome` 转成 E2 ChangeSet 并执行 `authorizeChange`。HistoryService 的 undo/restore 与 MergeService 的 merge 仍以 legacy handler 校验，但 handler 之后同样执行 E2 威胁/预算/保护授权（仅跳过旧 skill-doc content/evidence 兼容例外）。
- 模型 actor 的覆盖/patch/删除/支持文件写必须有精确读证据（新建除外）；未读/读后改动返回 `READ_REQUIRED`/`STALE`。pending proposal 批准时重做 CAS（包括 `setAttrs` 的 base/attrs 冲突）与授权；只允许 `user`/`system` operator 批准。
- `apply(plan,{runId})` 写 `legacy.tx.meta` 以保留 run 关联；`setAttrs` proposal 投影 marker ops/preview，并对 base 变化返回 `PROPOSAL_STALE`。

## 路径、保护与访问边界

- 逻辑路径必须规范化：拒绝 `..`、绝对路径、Windows 保留名/设备名、尾点/空格段、保留根（`.archive`、markers 等）；symlink/junction 逃逸拒绝，外部编辑导入前校验归属。
- `skills.root`、`memory.root` 不与 homeDir/保留根重叠；需要显式配置时在 profile 行配置（`applies=none`）修改并重启。
- 平台准入：HTTP 只注册两条 exact 路由，依赖宿主 Host/Origin/凭据/owner 准入；1.0 路由自带 64 KiB 请求上限，不实现跨用户隔离。
- 本地数据为明文；无加密、无多用户隔离；桌面端按用户口径未做真机验收（DCR-G6-1）。

## 审批

- `evolution-approval.enabled` 控制普通写入是否先落 pending Proposal；`approval.release` 已删除（不在 COMMAND_OPS），`approval.restage` 对保留的 stale history.undo 计划重新提案；merge 审批与工作台二次确认是独立开关。
- pending proposal 存内容/计划元数据；终态清理；TTL 过期进入 rejected（`reason=ttl_expired`）；批准/拒绝/取消幂等按状态返回 typed 结果；模型等非 operator 批准被拒为 `PROTECTED`/`PLAN_INVALID`。
- Curator 归档/consolidate、merge 等内部写仍过 E2 授权；审批关闭时普通写直接提交，但仍执行全部安全校验。

## 迁移安全

- 唯一迁移 CLI：`evolve-migrate plan|stage|verify|switch|rollback`（`lib/migrate.js`，shebang + realpath guard；`./migrate`/`./migrate-e2` 导出）。
- `plan` 只读检查旧 1.0 `home.db`（SQLite application_id/user_version/schema）；不创建 staging/backup。
- `stage`：检查 source/staging/backup 均为绝对路径且互不重叠；检查旧 home 活跃 run-owner/lease/home.lock/state.lock/.authority/home.lock（活跃即 `HOME_BUSY`）；备份 source 到根外 backupRoot 并写 `backup-manifest.json`（逐文件 bytes/sha256）；创建 staging Vault，导入内容/历史/usage/meta/pending proposals/runs/artifacts。
- `verify`：先检查 `state.db` 存在非空，以 SQLite **readOnly** 打开（不创建 schema/WAL/目录），校验 head/entries/objects 与物化文件 hash。
- `switch`：无条件校验 `backupRoot` 的备份 manifest 与 staging Vault；保留根外 backup/legacy；通过统一 `migration-lock` 串行，写 `switch-receipt.json` 与 CLI receipt；失败自动回滚。
- `rollback --receipt`：校验路径绝对且互不重叠、receipt 与 `backupRoot/switch-receipt.json` 完全一致、备份 manifest 完整、source 无活跃锁；在同一 `migration-lock` 内检查并恢复旧 root/memory；任何校验失败都不移动根目录。
- 旧 `migrate home`/`legacy-0.69` 迁移管线已按 DCR-21 删除；旧数据不得由运行时读取，只通过上述迁移器离线处理。

## 备份、恢复与保留

- 停宿主后备份 `<DSH_HOME>/evolution/state.db`（含 `-wal`/`-shm`，如存在）与 `skills/`、`<DSH_HOME>/memories/`；仅复制物化树不能替代权威 `state.db`。优先使用迁移器的 `backupRoot`+manifest 或停机整目录复制。
- 不要在宿主运行时直接编辑 `state.db`；文件树编辑经 reconcile 导入，冲突/保护路径进入 held。恢复时停宿主、完整还原 `state.db` 与物化树并校验 Vault；保留迁移 `backupRoot` 与 receipt 直到确认无需回滚。
- 归档技能/历史版本由 Vault manifest/objects 保存；`.archive` 名称与 marker sidecar 读取为旧投影；旧 `kernel/maintenance.ts`/`retention.ts`/`home.state` 旧 API 已删除，E2 Vault retention/backup 未接 runtime 前不要手工删 DB 行。
- 日志/诊断：`/evolution doctor`、诊断卡片与本地日志；诊断条目只在内存，需要留现场用 `--json` 落文件；不要手工改 DB。

## 明确边界

- 无加密、无多用户隔离、无跨宿主网络鉴权；依赖平台宿主准入。
- 尚无自动 GC/归档保留执行器；`archiveRetention`/`skillVersionKeep` 仅为配置与读模型语义，不要依赖自动清理。
- 0.77.0（rc.4，npm `latest`）已发布并完成独立复核、CI OIDC/provenance 与 registry fresh profile 真机验收（真实 1.0 home 演练沿用 0.71.0 结论）；0.79.0（rc.5）已完成复核与 registry fresh 验收，见 `audits/0.79.0/`；0.80.0（DSH 0.4.0-rc.1）历史见 `audits/0.80.0/`；0.82.0（DSH 0.4.0-rc.1）的 review 修复与验收见 `audits/0.82.0/`；**0.83.0（DSH 0.4.0-rc.2，npm `next`）** 的发布与验收见 `audits/0.83.0/RELEASE-EVIDENCE.md`、`IMPLEMENTATION-EVIDENCE.md` 与 [developer/release-runbook.md](developer/release-runbook.md) 0.83.0 节；0.78.0（rc.5）历史记录见 `audits/0.78.0/`。
