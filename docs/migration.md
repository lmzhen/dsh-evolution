# 从 0.69.1 迁移

`migrate home` 把 0.69.1 的旧 home 一次性导入 1.0 的 `home.db` + 物化树。迁移器是独立 CLI（`src/migrate.ts` → `lib/migrate.js`，不被 rows/runtime 入口导入），不依赖宿主启动顺序，也不修改旧 home 的原始数据：所有写入先落到 `migration/` 的 staging 与备份，校验通过后才在 ACTIVATE 阶段移动旧目录。旧文件迁入 `<DSH_HOME>/evolution/legacy-0.69/` 后只读归档，运行时没有任何读取者。

**日落期**：迁移器在 `scripts/expiry-registry.json` 登记 sunset **0.72.0**；`legacy-0.69` 只读窗口在 0.71.0 给下一 minor 提醒；当前零 waiver。到期由 `verify-expiry` 判红（`EXPIRED`/`MIGRATOR_SUNSET`）。

## 1. 前置条件与旧 home 冻结

1. **停掉旧宿主**。`--dry-run` 可以只读地跑在运行中的 home 上；`--commit`/`--resume` 检测旧运行痕迹（`merge/run-owners/*.json` 90s 心跳、`leases/*.json` 活跃租约、`state.lock`/`.authority/home.lock` 活 PID），命中返回 `HOME_BUSY{reasons}`，不写任何东西。
2. **旧 home 以只读方式对待**。备份是复制；ACTIVATE 前旧目录只在 `migration/` 内变化；`legacy-0.69` 移动只在 ACTIVATE 之后发生。迁移器不执行旧脚本、不加载旧代码，只用纯解析（JSON/YAML/`SkillDoc`/状态文档）。
3. **数据根**：默认 `DSH_HOME` 取自 `--dsh-home`、`DSH_HOME` 或 `~/.dsh`；`evolutionHome` 取自 `--evolution-home`、`DSH_EVOLUTION_HOME`（1.0 运行时不读，迁移器兼容读取）或 `<DSH_HOME>/evolution`；技能根优先 `--skills-root`，其次旧 profile 的 `root` 提示，默认 `<evolutionHome>/skills`；记忆根优先 `--memory-root`，其次旧 profile，默认 `<DSH_HOME>/memories`；profile 目录取 `--profile-dir` 或自动解析。
4. **备份根**：默认 `<DSH_HOME>/evolution-migration-backup/<utc时间戳>-<migrationId 后 6 位>/`，可用 `--backup-dir` 指定。备份目录不得位于受管根内。

## 2. 命令行

```text
dsh-evolution migrate: home [--dsh-home <dir>] [--evolution-home <dir>] [--skills-root <dir>] [--memory-root <dir>]
  [--profile-dir <dir>] [--dry-run|--commit|--resume] [--backup-dir <dir>] [--report <file>] [--json]
  | verify | rollback --backup <dir> | purge-legacy
```

键值 flag 支持 `--x value` 或 `--x=value`；无值 flag 为开关。`--help`/`-h` 打印用法。`home` 默认模式是 `dry-run`（不写）。`--json` 使 stdout 输出完整报告对象而不是摘要。

退出码：`0` 成功/空/已迁移/只读校验通过；`1` 失败/校验失败/回滚失败；`2` 用法错误（未知命令、`rollback` 缺 `--backup`）。报告同时写文件：`<evolutionHome>/migration-report.json`（激活后）、`migration/migration-report.json`（staging 期）、备份目录内 `migration-report.json`（激活后）、或 `--report` 指定路径。

其他命令：

| 命令 | 作用 |
|---|---|
| `migrate verify` | 只读校验已激活 home：quick_check/FK、dirty=0、state=active、rev 与 path/content 引用、物化 hash、迁移残留；`--report` 可落报告；`--json` 输出 `{verification, counts, state, fingerprint, residue, legacyExists}` |
| `migrate rollback --backup <dir>` | 校验备份后回滚到备份时的旧 home；要求新运行时已停；报告 `rollback-report.json` |
| `migrate purge-legacy` | 显式删除 `legacy-0.69/`；报告 `{removed, path}`；不删备份 |
| `rollback-preactive` | CLI 可识别的内部命令：激活前残留清理/回滚（未列入 usage）；正常流程用不到，不要替代 `rollback --backup` |

## 3. 生命周期

```text
PLAN(dry-run) → BACKUP → STAGE(staging DB+物化) → VERIFY → ACTIVATE → FINALIZE(report)
```

**dry-run**：只读构建完整计划并输出报告：`source`（代际、源指纹、根与环境摘要）、`counts`、`checks`、`hashes.source`、`mappings.rows/settings/data`、`divergences`、`unresolved`、`conflicts`、`unmapped`、`migrationNotes`、`legacy.plan`、`profile`、`warnings`。不写 DB、不备份、不移动。旧宿主仍存活时 `warnings` 会提示；staging 残留时提示先 `--resume`。

**commit**：

1. 旧宿主存活检查；若已有 staging/ACTIVATE 残留，直接拒绝并提示 `--resume`（`MIGRATION_STAGING_INVALID`）。
2. **备份**：把 `evolution/` 数据根、`memories/`、旧 `$DSH_HOME/skills/`、`units/skill`、`$DSH_HOME/merge` 的旧单元布局、`storages/evolution.json` 副本与 profile 文件（`cordis.patch.yml`、`settings.yaml*`、`package.json`、`.evolution-install.json`）复制到备份目录；写 `manifest.json` 与 `BACKUP_COMPLETE`（含 `manifestSha256`、文件数、字节数、源指纹）。`session-query.db*` 与平台其他缓存不备份、不迁移、不移动。备份目录已存在但没有 `BACKUP_COMPLETE` 时拒绝覆盖。
3. **staging**：构建 `migration/home.db`（自建 `migration.batch` 事务写入 content/path/tx/tx_op/run/artifact/proposal/usage/event/meta；不产生 dirty），并校验 quick_check、FK、dirty=0、state=ready、path/content 引用与事件类型；任一不过 → `MIGRATION_STAGING_INVALID`，不激活。
4. **ACTIVATE**：checkpoint staging → 写 `migration/ACTIVATE`（含 migrationId、staging sha、rev、legacy manifest）→ 执行 legacy 移动/复制 → 重命名 staging DB 为 `home.db`、物化树就位 → rebuild 并写 stat → 写 `state=active` 的 B 事务 → 清理迁移残留。任何一步崩溃，重新运行 `--resume` 可幂等续跑（已完成的步骤不重算，旧移动在 rename 后不重复）。
5. **校验与报告**：激活后 `verifyMigratedHome` 校验；通过则 `status=success`，否则 `partial` 且退出 1（提示保留备份与 legacy、不要当作成功）。

**resume**：`home.db` 不存在但存在 staging/ACTIVATE 时续跑；`home.db` 已 active 时清理残留并报 `already-migrated`；`home.db` 为 `ready`（激活中断）时必须 `--resume`。ACTIVATE 被篡改（越界/未知/缺项/`..`/symlink）时 `validateActivate` 失败并 `failClosed:true`：拒绝、不移动、不清 staging；恢复 marker 后再 `--resume`。

**幂等**：同一源指纹（关键文件清单 + size/sha + store-v2 head + 介质代际）重跑为 `already-migrated`；`--resume` 复用匹配指纹的已有备份。没有旧数据且无残留时 `status=empty`，不备份不写。

## 4. 旧数据映射

旧 home 形态比旧清单更宽：四代状态介质（`state-v2`、store-v2 域、v1、≤0.44 `review-state.json`/`storages/evolution.json`）可能并存。权威顺序：store-v2 域优先并与磁盘副本比对；旧文件补缺、差异进 `divergences`/`conflicts`；不静默丢。

| 数据 | 导入方式 | 限制/说明 |
|---|---|---|
| 技能正文、支撑文件、`SKILL.md` | 导入为 `content` + `path`，物化到 `skills/`；预 0.67 `$DSH_HOME/skills` 中带 `.hermes-managed` 或家族 sidecar 的条目也导入 | 名称非法/冲突进 `conflicts`/`unmapped` 并保留原件；BOM/EOL 按字节保留 |
| 归档 `.archive/` | 保留归档身份与原名（`.archive-name`/`.archive-reason` 语义）；归档 marker 进 `.archive-markers`；可 `skill restore` | 归档是版本单元，受 `archiveRetention` 窗口 |
| 4 种 marker（`.hermes-managed`/`.bundled`/`.hub-installed`/`.pinned`） | 保留为 marker 行（保护/归属语义）；pin 保留 | 迁移后保护/固定行为与旧一致 |
| 记忆 `MEMORY.md`/`USER.md` | store-v2 `memoryFile`/`userFile` 优先于磁盘；原文逐字节导入（含 BOM/EOL） | `.bak`/`.tmp`/未知文件只留在 legacy；旧 memory 根若不在默认位置按配置根处理 |
| usage / suppressed | store-v2 域优先，旧 `.usage.json`/`.curator-suppressed.json` 补缺；`window` 规范化；`count=use_count`；`meta_json` 保留旧记录原文 | 旧 v1→v2 迁移少读 `<evolutionHome>/skills` 的历史 usage 由本迁移合并补齐（旧副本可能多出 57 个技能）；`legacy` 行只读保留 |
| 历史 `.history` | blob 导入 `content(kind=history)`，索引/映射进 `artifact` 与 `legacyMap.historyBlobs` | 不合成 `tx`/`tx_op`，旧历史不能按 1.0 `skill undo` 逐版本回滚；原件留在 legacy |
| `.mutations.json`、`.backups`、`.root-migration.json`、`.DS_Store`/`Thumbs.db` | 归档/报告；`.root-migration.json` 只归档不导入（DCR-MIG-10） | `.backups` 不展开进 1.0 状态 |
| 三种旧单元布局：`$DSH_HOME/units/skill`、`$DSH_HOME/merge/{unit-journals,unit-snapshots}`、`SR/.unit-*` | 只计数、归档到 `legacy-0.69`；未终态单元记 `unresolved` + note，不逐条入 DB | 1.0 无 unit journal；崩溃恢复靠事务与 dirty/heal |
| feedback `feedback.json` | 缓存/反馈事件折入 `legacy.record(legacyType='feedback')` + `feedback-cache` artifact；`FeedbackService`/health 聚合旧 `kind=skill` 反馈 | `FeedbackService.list()` 只列迁移后的新事件；旧反馈在 aggregate/quality/notes/health 中可见 |
| approval 待批 | 仅当旧条目能重建为 add-only `memory.write` 计划时导入为 pending proposal；否则 cancelled + artifact + note（不伪造可执行计划） | 旧同意/已执行记录不重放；样本 `p1` 不可重放 → 取消 + Note |
| approval/executed | 归并为摘要/清单 artifact + 计数/单条 `legacy.record`，不逐条生成 3268 个事件 | DCR-MIG-7；`migrations.data` 记录计数 |
| review 状态/在飞/debt | 权威状态进 `meta`；在飞 review 取消 + Note；`pendingDebt`/cadence 保留；`review-state.json` 等旧代按代际归档 | 不恢复旧 in-process 运行 |
| curator 暂停与抑制 | `curator.state`（含 paused）、`suppressed` 导入为 meta；继续生效 | 报告/历史进 artifact/legacy |
| merge 家族（`merge-state.json` V4 行、fuse staging、run-meta、reconcile、staging-index、runs、receipts、undo-journal、claims、backups） | 行 → cancelled proposal + artifact + note（**从不重放旧 vendor 流水线**）；`skipped` → meta；run-meta/其他 → artifacts/events；receipts/undo 归档；fuse staging 留在 legacy | DCR-C3-10/MIG-1；新预筛不继承旧 skipped；旧 pair 账本不保留 |
| runs / jobDebts | `runs` 导入（running 不保持为活跃）；`jobDebts` 进 meta/run + Note；孤儿 run 记 `run-orphaned` | 迁移前不自动续跑旧任务 |
| extract proposals（`reports/extract-proposal-*.json`） | 转 pending proposal + artifact（或按状态记录 note）；owner-gap 标 `applicable=0` | 样本 20 个 `proposed` 是真实未决工作，不静默丢 |
| reports / activity / events | 有界 `legacy.record` 事件 + artifact；报告逐文件 hash→artifact；activity 计数/摘要；不伪造事件 | 旧事件计数与类型分布进报告；`event` 保留窗口受 GC 影响 |
| 发现域文件 `domain-map.json`、`projection-journal.json`、`view-snapshots.json` | **只归档不导入**（DCR-MIG-10） | `mappings.data` 标 `legacy-0.69(archived; not imported)`；`/skill-domain generate` 需重新生成 |
| 平台原生 `session-query.db*` | 原位保留：不迁移、不移动、不备份、不进 legacy（`platform-foreign-skipped`；`kept(platform-native)`） | 旧 `storages/*` 中除 `evolution.json` 外的平台文件标记 dropped；`storages/evolution.json` 只复制进 legacy/备份 |
| `$DSH_HOME/evolution/skills` 旧根 | 若与配置 `skillsRoot` 不同，旧技能按规则复制/归档；报告 `skill-root-legacy-entries` | 自定义根在 `<DSH_HOME>` 外的只读复制并报告 `custom-root-outside-home` |
| 环境变量 | `env` 记录 `DSH_EVOLUTION_HOME` 是否设置、`DSH_EVOLUTION_ALLOW_ROW_COLLISIONS`、`EVOLUTION_SCOPE` 是否设置；**不记录秘密值** | 1.0 runtime 不读这些变量；旧值不作为 1.0 配置 |
| 旧 profile：`cordis.patch.yml`、`settings.yaml*`、`package.json`、`.evolution-install.json` | 只读解析并备份；旧 row id、旧 namespace/key、根提示写入 `mappings.rows/settings` 与 `migration.profile` artifact；**迁移器不重写 `cordis.patch.yml`** | G2 只做映射+备份；1.0 安装后需重新安装 bundle、按报告重新填部署配置；E3 设置经设置页写用户层（旧 `settings.yaml` 的 volatile 值不自动导入） |

`mappings.data` 的每项是 `{legacyPath, target, action, count}`；`action` 取 `imported|archived|converted|dropped|kept`。`unresolved` 记录未决工作类型/ID/去向，`conflicts` 记录冲突原因，`unmapped` 记录未知格式的处置，`migrationNotes` 记录可读说明（如 `pending-approval-unreplayable`、`merge-row-not-replayable`、`legacy-file-archived`、`platform-foreign-skipped`、`custom-root-outside-home`）。

### 报告字段导读

| 字段 | 内容 | 怎么用 |
|---|---|---|
| `status` | `dry-run`/`empty`/`success`/`partial`/`failed`/`already-migrated` | 只有 `success`（激活且校验通过）才可启动 1.0；`partial` 需先 `verify`/回滚 |
| `dryRun`/`resume` | 本次模式 | 区分预检与写入；`resume` 表示续跑半完成激活 |
| `source` | `dshHome`、`evolutionHome`、`skillsRoot`、`memoryRoot`、`profileDir`、`generation`（`store-v2|v1|domain|legacy-0.44|empty`）、`generationReasons`、`storeV2Head`、`sourceFingerprint`、`oldVersion`、`bundle`、`env` | 核对解析出的根与代际；`env` 只记变量是否设置，不含值 |
| `counts` | skills/archivedSkills/paths/events/artifacts/proposals/runs/usageRows/metaRows/contentRows 等 | 与 `verify`/`doctor` 对照；`unresolved`/`conflicts` 非空不代表失败，但要看条目 |
| `mappings` | `rows`（旧行→目标行）、`settings`（旧 namespace→目标行/字段）、`data`（旧路径→去向/动作/计数） | 升级后重配部署项与核对数据去向的依据 |
| `divergences` | store 域 vs 磁盘差异及处置 | 说明为什么某个旧技能只有部分历史被导入 |
| `unresolved` | 未决工作（pending/merge/extract/review/curator/runs/debt）类型、ID、处置/note | 核对迁移后 `/evolution pending`、报告与历史中是否都能找到对应物 |
| `conflicts` | 技能 ID 冲突、单元状态冲突、usage 分歧、损坏等 | 原件保留在 legacy；需要人工合并或重新创建 |
| `unmapped` | 未知格式的路径与处置（归档/报告） | 不静默丢：都在 `legacy-0.69` 或报告里 |
| `migrationNotes` | 代码化说明（如 `pending-approval-unreplayable`、`merge-row-not-replayable`、`legacy-file-archived`、`platform-foreign-skipped`） | 搜索特定 note 代码即可知道某类旧数据为何未导入/被取消 |
| `legacy` | `dir`、`plan`（dry-run）或 `moved`/`copied`/`skipped`/`conflicts`（成功） | 确认旧数据去向；`legacy-0.69` 零运行时读取者 |
| `backup` | `dir`、`complete`、`files`、`bytes`、`manifestSha256` | 回滚时传给 `rollback --backup`；与备份目录内 `BACKUP_COMPLETE` 对照 |
| `checks` | 计划/校验项（`staging.*`、`verify.*`）逐项 ok/detail | 失败时定位是 staging 还是激活后校验 |
| `verification` | `{ok, checks}` | `--commit`/`verify` 的最终判定 |
| `rollback` | `backupDir`、`command`、`verified` | 报告里给出回滚命令；迁移器不自动回滚已激活 home |
| `error` | `{code, message, params?}` | 失败原因；见 [errors.md](errors.md#迁移相关错误) |
| `hashes` | `source`（源文件哈希）、`content`（pathsDigest）、`materialized`（物化文件数） | 审计/复核用；不用于日常操作 |

`--commit` 成功的控制台摘要形如：`migration: success (dryRun=false, resume=false)`、`source: generation=... skills=... memory=...`、`counts: skills=... archived=... paths=... events=... artifacts=... proposals=... runs=...`、`notes=... conflicts=... unresolved=... unmapped=...`、`report: <path>`；`--json` 输出完整报告（含 `mappings`/`unresolved` 等）。

### 未决状态对照

| 旧状态 | 1.0 处置 | 报告/去向 |
|---|---|---|
| pending approval（可重建 add-only memory.write） | 导入为 pending proposal（`created_by=migration`） | `proposal` 表 + `unresolved` 记录；可在 1.0 `pending/approve/reject` |
| pending approval（args 不可重放，如空 args） | 取消 + artifact + note（`pending-approval-unreplayable`） | `unresolved`；不伪造可执行计划 |
| approval/executed 记录 | 摘要/清单 artifact + 计数/单条 `legacy.record` | 不逐条事件；`migrations.data` 计数 |
| merge `verify/pending/approved` 行 | cancelled proposal + artifact + note（不重放旧引擎） | `merge-row-not-replayable` 等；旧报告/回执进 artifact/legacy |
| merge `fuse`（有 staging） | artifact + note；`fuse.stagingRef` 留在 legacy（不自动续跑） | `merge-fuse-converted`/`merge-staging-archived` |
| merge `skipped` | `meta('merge.legacySkipped')`；新预筛不继承 | 报告记录；不会静默改变新候选 |
| extract proposals（`reports/extract-proposal-*`） | pending proposal + artifact（owner-gap 标 `applicable=0`） | `unresolved`；样本 20 个 `proposed` 不丢 |
| review in-flight / pendingDebt | 在飞取消 + note；`pendingDebt` 保留；状态进 `meta` | `review-in-flight-cancelled`/`review-debt-preserved` |
| curator `paused` / suppressed | `curator.state` meta / suppressed 导入 | `/evolution curator status` 可见；暂停状态保留 |
| `runs.running` / 孤儿 run | 导入 run 记录但不保持活跃；标失败/中断 + note | `run-orphaned`；不自动续跑 |
| `jobDebts` | meta/run + note（`job-debt-carried`/`job-debt-unreplayable`） | `unresolved`；不重放 |
| 旧 unit journal / 未终态单元 | 只计数归档；`unresolved` + note（`unsettled-unit-archived`） | `units/skill`、`merge` 旧单元进 legacy |
| 发现域/投影/视图快照 | 只归档不导入（DCR-MIG-10） | `legacy-file-archived`；`mappings.data` 标 archived |
| `session-query.db*`（平台原生） | 原位保留，不迁移/不移动/不备份 | `platform-foreign-skipped`；`kept(platform-native)` |

## 5. 旧 row、namespace、根与设置映射

- **行**：旧 32 行（all）/25 行（host）→ 目标行映射在 `migrate/profile.ts` 的 `ROW_TARGETS`；旧 `evolution-*` 行 id 与行级开关映射为 `mappings.rows`。旧 41 个行/配置开关 → 目标 config key 与默认值见 [configuration.md](configuration.md#旧-key-去向) 与 G06 parity 登记。
- **namespace**：旧 12 个设置 namespace（含 3 个历史迁移别名）→ 目标行/字段映射在 `NAMESPACE_TARGETS`；7 张设置卡覆盖的旧 namespace 见 [configuration.md](configuration.md#44-个-e3-字段与-7-张设置卡)。迁移器只记录映射，不替用户写 1.0 用户层。
- **根**：8 处旧 `root` 统一 `skills.root`；`memory.root` 保持 `<DSH_HOME>/memories` 默认；旧 `skillsRoot`/`memory.root` 自定义值进入解析器；旧 `eventsHome` 废弃。`skills.root` 在 `<evolutionHome>` 内允许，`memory.root` 不允许位于 `<evolutionHome>` 内。
- **旧策略层**：`evolution-policy` 20 字段不保留为独立层；逐字段分配到行配置（`review.substantiveMin*`、`curator.*`、`memory.*`、`skill-authoring.*` 等）。旧 `policy > row` 优先级不再存在；旧用户显式覆盖以迁移报告为准。
- **旧路由/命令/错误码**：路由映射见 [commands.md](commands.md#旧路由映射)；`/evolution migrate state` 为 `NOT_SUPPORTED` shim 指向本 CLI；旧 E-3xx 映射见 [errors.md](errors.md#旧-e-3xx-映射legacy_error_map26-条)。
- **旧环境变量**：`DSH_EVOLUTION_HOME` 迁移器兼容读取、1.0 运行时忽略；`DSH_EVOLUTION_ALLOW_ROW_COLLISIONS`/`EVOLUTION_SCOPE` 废弃。

### 旧设置与 profile

以下事项需用户手动重做：迁移器不重写 1.0 profile，也不把旧 `settings.yaml` 的用户值写进 1.0 用户层。升级后按报告处理：

1. **bundle**：卸载旧 `@lmzhen/dsh-evolution-all`（0.69.1），在 profile 安装 1.0 的 `@lmzhen/dsh-evolution-all` 或 `-host`（同一 profile 只能选一种形态）；重启宿主。
2. **行配置**：按 `mappings.rows` 把旧行开关映射到 1.0 行配置（`memory.modelTool`、`skills.catalog.enabled`、`skills.usage.enabled`、`review.analyzers.*.enabled`、`review.activity.enabled`、`ui.mergePanel.enabled`、`curator.enabled` 等）；`evolution-*` 旧行 id 不再存在。
3. **根**：旧 `root` 自定义值按 `mappings.settings` 落到 `skills.root` 或 `memory.root`；`skillsRoot` 旧别名不再接受；`eventsHome` 废弃。
4. **E3 用户值**：旧 `evolution-*`/`memory-files`/`tool-memory`/`tool-skill-manage` 等 namespace 的值不自动迁移；用设置页按新卡重填（或部署层显式写行配置并重启）。`/evolution params` 可核对 `source`/`value`。
5. **policy 字段**：旧 `evolution-policy` 的 20 字段按 [configuration.md](configuration.md#旧-key-去向) 分配到行（`review.substantiveMin*`、`review.threat.*`、`curator.*`、`memory.*`、`skill-authoring.*` 等）。
6. **退役项**：`mergeModelsRoot`、检索凭证/RetrievalCard、`evolution-state.provider`、`eventsHome`、旧 lease/lock 配置不再需要；`install.mode`/`install.home` 由安装器/升级流程处理，不是用户设置。
7. **不备份的东西**：旧 `settings.yaml` 会被备份，但其值不会自动生效；`.evolution-install.json` 过期内容只归档并报告。

## 6. DCR-MIG 决定与未实现/收缩项

| 编号 | 决定 | 对用户的影响 |
|---|---|---|
| MIG-1 | 无安全可执行 `TxPlan` 的旧项（extract/merge staging 等）→ `applicable=0` pending + artifact，或 cancelled + artifact + note | 不会自动执行旧未决；可在 1.0 里重做或人工处理 |
| MIG-2 | `.history` blobs → `content(kind=history)` + hash 映射 + artifact 索引，不合成 `tx`/`tx_op` | 旧版本可查原件，但不能用 1.0 undo 逐版本回滚 |
| MIG-3 | profile 只映射+备份+artifact，不改写 `cordis.patch.yml`、不猜 C2 未冻结 row config | 安装 1.0 后按报告手动设置部署项；用户层 E3 需重填或通过 configForms 写入 |
| MIG-4 | 内核无专用 MigrationTx：迁移用 `openHomeDb` + kernel store helpers 直写 `migration.batch` 事务，并自校验（dirty/FK/quick_check/stat） | 迁移 DB 状态为 `ready` 后再激活；无额外外部工具 |
| MIG-5 | `open` 只查 staging/ACTIVATE 存在性；ACTIVATE 内容/sha/路径由迁移侧 `validateActivate` 校验（fail-closed） | 篡改/半写 marker 会被拒绝；`--resume` 不清 staging |
| MIG-6 | usage 行与 `UsageService` 对齐（`skill:<id>`/`all|legacy`/`count=use_count`/suppressed 形状）；旧 feedback 以 `legacy.record` 折入 | 旧 usage 与新 usage 合并；旧 feedback 在 aggregate/quality/health 可见 |
| MIG-7 | `approval/executed` 用摘要/清单 artifact + 单条 `legacy.record`，不逐条事件 | 旧执行审计保留在 artifact，不在 event 流逐条可查 |
| MIG-9 | `mergeModelsRoot`/检索凭证随 vendor 引擎退役并说明；replay 配置按 C2 字段 | 不再需要本地模型目录；RetrievalCard 不再默认提供 |
| MIG-10 | `domain-map.json`、`projection-journal.json`、`view-snapshots.json`、`.root-migration.json` 降为 archived-only | 只留在 `legacy-0.69`；报告明示不导入 |
| MIG-11 | 备份违规复用 `PLAN_INVALID`；ACTIVATE 篡改/缺项/越界用 `MIGRATION_STAGING_INVALID{... failClosed:true}`；`verifyBackup` 必须传 roots；targets/files 白名单 | 篡改备份/ACTIVATE 零写拒绝 |

未实现/收缩项（如实）：

- **不重写 1.0 profile**：旧 `cordis.patch.yml` 的 row config/disabled 不会自动变成 1.0 行配置；E3 用户层设置不自动写入，需重新配置（可用 `/evolution params` 核对）。
- **旧历史不可 undo**：只归档，不支持按旧版本恢复。
- **旧 merge 未决不重放**：旧 `verify/pending/approved/fuse` 行不会继续跑；成为 cancelled proposal/artifact/note。
- **旧 review in-flight 不续跑**：取消并记 note；`pendingDebt` 保留。
- **旧发现域/投影缓存不导入**：需重新生成。
- **平台原生文件不动**：`session-query.db*` 等原位保留，不进备份。
- **旧 `approval/review` lease 不迁移**：1.0 无 lease 文件/单飞租约。
- **旧 in-flight 任务不续跑**：runs 导入但不活跃；`jobDebts` 只留记录。

## 7. 回滚

适用：迁移激活后决定回到 0.69.1，或激活后校验失败需要回到迁移前状态。

步骤：

```powershell
# 1) 停掉 1.0 宿主（不要在有写入时回滚）
# 2) 校验并回滚到备份
node packages/evolution/src/migrate.ts rollback --backup <backupDir>
# 3) 核对：旧 home 与 profile 文件按备份清单恢复，旧 0.69.1 数据可读
# 4) 重新安装/启动 0.69.1（旧 bundle 版本与 profile）
```

回滚做什么：校验 `BACKUP_COMPLETE` 与 `manifest.json` 的 sha、逐文件字节/sha、所有 target/文件路径必须在允许根内且无 symlink（越界/篡改 → `PLAN_INVALID`，零写）；删除迁移产生的 `home.db*`、`skills/`、`memory` 物化、`stage/`、`legacy-0.69/`、`migration-report.json` 等；从备份恢复 `evolution/`、`memories/`、profile 文件、`units/skill`、`merge` 旧单元、`storages/evolution.json`（若在备份内）；写 `rollback-report.json`。

限制与边界：

- 回滚要求备份完整且未被改动；迁移后若继续产生 1.0 数据，回滚会丢弃这些新数据（备份是迁移前快照），因此回滚前先确认没有需要保留的 1.0 写入。
- 备份晚于旧 runtime 停止才是一致快照；旧 runtime 未停就跑 commit 会被拒（`HOME_BUSY`），但 dry-run 允许。
- `session-query.db*` 等平台原生文件从头到尾在原位，不参与回滚。
- 回滚后 `legacy-0.69` 与备份不自动删除；`purge-legacy` 只清 legacy，不删备份。
- 备份与 `legacy-0.69` 互不替代；保留至少 1 个 minor 或显式清理。

### 迁移演练矩阵（发布前需真机补做）

当前测试与 lab fixture 覆盖了安全/失败路径（备份篡改零写、ACTIVATE 越界/缺项、崩溃点 resume、`session-query.db` 原位、feedback 折叠），但**真实 0.69.1 home 的写入型迁移未做端到端演练**。发布前至少覆盖：

| 场景 | 关注点 |
|---|---|
| 全新空 home | `status=empty`，不备份不写；1.0 直接启动 |
| store-v2 活跃 + 磁盘分歧 | usage/suppressed 合并；memory/feedback 域优先；`divergences` 记录 |
| store-v1 / domain / ≤0.44 旧代 | 代际判定与归档；旧 `review-state.json`/`storages/evolution.json` 只归档 |
| 归档 + 历史 + marker + pin | 归档可 `skill restore`；marker 保护/固定保留；旧历史只归档 |
| 未决：pending approval / extract proposals / merge rows / in-flight review / curator paused | 各自去向符合 §4 表；不丢用户可见工作 |
| 多技能根/自定义 `memory.root`/`DSH_EVOLUTION_HOME` | 根解析与报告；外部根 copy-only |
| 崩溃注入：after-backup、各 activate 阶段、commit 前 | `--resume` 幂等续跑或安全失败；无半迁移 home 被启动 |
| 篡改备份/ACTIVATE | 零写拒绝（`PLAN_INVALID`/`MIGRATION_STAGING_INVALID`） |
| 回滚 | 停 1.0 后恢复旧 home/profile，0.69.1 可读；`session-query.db*` 原位 |
| 迁移后 1.0 读写/重启/双平面 | doctor/params/待批/历史/健康可用；无残留 `migration/` |

## 8. 迁移后检查清单

1. `migrate home --commit` 退出 0，报告 `status=success`、`verification.ok=true`；`partial` 时按 `verify` 逐项修复/回滚，不要启动宿主。
2. `migrate verify` 全部 PASS；`residue=false`。
3. 启动 1.0 宿主后 `/evolution doctor`：`migration.state=active`、`dirty=0`、skills 计数与报告一致；`/evolution skills health` 与 `/evolution skill history <name>` 抽查；`/evolution pending` 与旧未决对照。
4. 重新安装 1.0 bundle（`@lmzhen/dsh-evolution-all` 或 `-host`）；按报告重新配置 profile/行配置与 E3 设置。
5. 抽查旧归档技能 `skill restore`、旧反馈在 `review.view`/健康中的呈现、旧记忆在 `memory.view` 的内容。
6. 保留备份与 `legacy-0.69` 直到确认无需回滚；`legacy-0.69` 到期前由 `verify-expiry` 提醒，0.72.0 删除迁移器。

排查：`--dry-run --json` 看 `conflicts`/`unresolved`/`unmapped`/`migrationNotes`；`MIGRATION_REQUIRED (state=ready)` → `--resume`；`MIGRATION_STAGING_INVALID` → 不要手删 staging，检查 ACTIVATE/备份后按错误原因处理；`HOME_BUSY` → 确认旧进程退出。

### 已安装 CLI 的运行前提（R9-1）

`@lmzhen/dsh-evolution` 的 `lib/migrate.js` 是独立 CLI；`@deepseek-ai/dsh-atomic-write` 运行时导入 `@deepseek-ai/dsh-error`，而 DSH profile 的 `autoInstallPeers: false` 不自动装 peer。**1.0 在 `@lmzhen/dsh-evolution` 的 dependencies 中声明 `@deepseek-ai/dsh-error`**（打包为 `0.3.0-rc.2`），fresh npm profile 安装时自动装入，`node_modules/@deepseek-ai/` 含 `dsh-error`、`schemastery` 等；installed `lib/migrate.js` 可直接运行（Round 10 实测：fresh all profile 上 `--help`、`home --dsh-home <old> --dry-run`、`--commit`、`verify` 均 exit 0，无需手工 junction；tarball runtime 930,484 B）。若部署环境用 `--no-optional`/裁剪安装/改名依赖，仍可在 profile 补平台 peer 或改用 overlay/源码树运行；G09 fresh profile 证据记录 installed-CLI 迁移实测。
