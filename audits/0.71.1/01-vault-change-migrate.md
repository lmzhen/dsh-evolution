# Evolution 0.71.1 独立代码审计报告：Vault / Change / Migrate / Kernel / Diagnosis

审计对象：`D:\dsh\dsh-evolution-1.0`，HEAD `80da0a357cba7dc8115d506bdc048674e62f9c06`（`v0.71.1` 标签解引用到 `b7c1c51fb`，两者差异仅在 docs/evidence/freeze 台账，源码一致）。

## 范围与方法

- 全量阅读 `packages/evolution/src/vault/**`、`src/change/**`、`src/migrate/**`、`src/kernel/**`、`src/diagnosis/**`、`src/platform/{lock,io,node-io,home-paths}.ts`，并对照 `tests/{vault,change,migrate,platform}` 及 `docs/{developer/architecture,security-and-operations,migration,features}.md`。
- 对照平台实现：`overlay/packages/util/atomic-write/src/index.ts` 的 `withFileLock`/`writeFileAtomic`，以及 `shared/{model,path-rules,codec,references}` 的校验/应用语义（Vault/Change 直接依赖这些边界）。
- 只读静态审计 + 在系统临时目录运行定向探针；未修改仓库源码/配置，未启动或触碰 DSH profile。既有定向测试 57/57 通过（vault、change、migrate、home-paths、lock），下列缺陷均有额外定向探针或明确代码路径支撑。

## 结论摘要

| 级别 | 数量 | 代表问题 |
|---|---:|---|
| P0 | 0 | 本次未确认可直接定级 P0 的问题 |
| P1 | 6 | 迁移拒绝“活动技能 + 同名归档”、switch 漏掉 stage 后新数据、memory 在锁外被覆盖且失败不回滚、超限外部文件触发已跟踪技能被删除、事件投影 5000 上限丢状态、Run 过期清理破坏运行中 Job |
| P2 | 11 | 修订号体系不一致、读证据持久化断裂、Windows 非法逻辑路径未拒绝、提交后物化失败语义、mode 丢失、SyncReport 不报告 issues、迁移历史元数据错误、危险 retention API、三处性能热点 |
| P3 | 3 | requestId 幂等校验不足、死代码/重复实现、proposal expired/rejected 状态不一致 |

最优先修复建议：先修迁移的 3 个 P1（数据导入阻断/静默漏数/锁外污染 memory），再修 reconcile 超限文件被当成删除（P1）与状态投影 5000 上限（P1），最后拆分 VaultRunService 与 Jobs 的 `runs` 表所有权（P1）。

---

## 已确认缺陷

### P1-1 迁移拒绝“活动技能与同名归档并存”的 1.0 home，整次导入失败

- **严重级别**：P1
- **标题**：活动技能与同 `skill_id` 归档共存时 `importV1Home`/`stage` 抛 `ALREADY_ARCHIVED`
- **位置**：`packages/evolution/src/migrate/v1-source.ts:176-181`、`v1-source.ts:248-257`（另见 `v1-source.ts:84-103`）
- **机制/代码证据**：
  - `readV1Home` 把归档组目录 `archive/<group>/...` 无条件改名为 `archive/<archiveName>/...`（`sourcePath = ['archive', skillId, ...parts.slice(2)]`），多个归档组都被折叠到同一个 `archive/<skillId>/`。
  - `importV1Home` 随后用 `seenActive` / `seenArchive` 检查同一顶层 id：已有 `skills/demo/...` 再遇到 `archive/demo/...` 直接 `throw new EvolutionError('ALREADY_ARCHIVED', { skillId: id })`（`:252-256`）。
  - 1.0/E2 兼容层允许先归档再重建同名技能：`VaultMemoryHome.#authorizeLegacy` 始终传 `allowArchivedReuse: true`（`change/vault-home.ts:323,340`），`SkillPlanBuilders.planCreate`（`domain/skills/skill-plan-builders.ts:133-163`）只对新写入给 `expectedBefore: null`，`VaultMemoryHome.#convert` 的“已存在”检查只匹配 `kind === 'skill-doc'` 的活动条目（`vault-home.ts:350-356`），归档条目 `archive-doc` 不会阻止重建。
  - 临时目录复现：旧 `home.db` 同时含 `skills/demo/SKILL.md`（kind=skill, skill_id=demo）和 `archive/demo-20250101/SKILL.md`（kind=archive, skill_id=demo）；`importV1Home` 与 `stageV1Migration` 均返回 `ALREADY_ARCHIVED { skillId: 'demo' }`。
- **影响**：任何曾经归档过技能、之后又以同名重建（再归档与否均可）的合法 1.0 home 无法完成迁移，`stage` 清理 staging 并失败，升级被阻断；而且该错误没有列为“跳过并报告”，操作者只能回退旧版或手工改库。
- **建议修复/改进**：不要把归档目录按 `skillId` 规范化覆盖原目录名。保留原归档目录作为逻辑 `archiveId`（E2 `parseLogicalPath` 的 archiveId 与 `attrs.archiveName` 已支持目录名≠技能名，`vault-home-reader.ts:93,152` 也按 `archiveName` 显示）；仅在 `archiveName` 属性里记录原技能 id。为“同名归档多版本+活动技能”补迁移回归测试；若确需折叠旧归档组，也应显式进入 `skipped` 报告而不是抛错中止整次导入。
- **置信度**：已确认（临时库复现 + 代码路径）

### P1-2 `switch` 不校验 source 自 `stage` 后是否变化，后续写入被静默漏在新 Vault 之外

- **严重级别**：P1
- **标题**：stage 后旧 home 继续写入仍可 switch，新 active 只含旧快照
- **位置**：`packages/evolution/src/migrate/v1-migration.ts:302-312`（另见 `v1-migration.ts:205-208` 写备份清单）
- **机制/代码证据**：
  - `stageV1Migration` 把 `sourceHome` 复制到 `backupRoot/evolution` 并写 `backup-manifest.json`（`:205-208`）。
  - `switchV1Migration` 只做 `assertSourceIdle(options.sourceHome)`（`:310`）、`verifyBackupManifest(options.backupRoot)`（`:311`，校验的是备份副本自身）、`verifyV1Vault(options.stagingRoot)`（`:312`，校验 staging），从未比较 **当前 sourceHome 与备份清单**。`assertSourceIdle` 只检查活跃锁/lease/heartbeat，不检查内容是否改变。
  - 临时目录复现：`stage` 后向旧 `home.db` 插入新技能 `skills/two/SKILL.md`，再 `switch` 成功；active Vault 仅 `skills/one/SKILL.md`，新技能只留在 `legacyRoot/home.db`。
- **影响**：用户按常见流程“先 stage → 重开旧版继续用一会 → 再 switch”时，stage 之后的所有技能/记忆/历史/提案变更不会进入新 Vault，升级后像被回滚；数据虽可能在 legacy 备份中，但 active 已改变且无任何告警/错误码。文档“stage 后 switch”“迁移后核对”的承诺被破坏。
- **建议修复/改进**：在 `switch` 的迁移锁内、重命名前，对当前 `sourceHome` 重新计算逐文件 `(path,size,sha256)` 清单并与 `backupRoot/evolution/backup-manifest.json` 精确比较（忽略易变的锁文件，或先要求停宿主再快照），不一致返回 typed `MIGRATION_SOURCE_CHANGED`/`STALE`，提示重新 `stage`；比较与后续 rename 必须在同一 `migration-lock` 临界区。若采用重新快照，需重新 import+verify 并保留旧 staging。
- **置信度**：已确认（临时目录复现）

### P1-3 `switch` 在加锁和进入回滚 try 之前改写 live `memoryRoot`，部分失败与并发切换都会留下不一致状态

- **严重级别**：P1
- **标题**：memoryRoot 的备份/覆盖在 migration-lock 之外、try 之外；失败不自动恢复，两个 switch 还会互相覆盖
- **位置**：`packages/evolution/src/migrate/v1-migration.ts:302-310`（锁外预检）、`317-326`（锁外/ try 外复制 memory）、`327-358`（try 从加锁才开始，catch 才恢复 memory）、`305`（legacyRoot 检查在锁外）
- **机制/代码证据**：
  - `assertSourceIdle`、`verifyBackupManifest`、`verifyV1Vault`、`legacyRoot` 存在性检查都在 `withLock` 之前（`:303-312`）。随后 `:317-326` 还在锁外：备份 `memoryRoot`、`mkdir(memoryRoot)`、`cp(stagingRoot/memory, memoryRoot, { recursive: true, force: true })`。`try` 从 `:327` 才开始，`catch` 的 memory 恢复只在 `withLock` 开始之后抛错才执行。
  - 临时目录复现：目标 `memoryRoot` 原有 `MEMORY.md=old user memory`，staging memory 有 `MEMORY.md=new memory` 以及一个与目标已有目录同名的文件 `zzz.txt`。`cp` 先覆盖了 `MEMORY.md`，随后因 `ERR_FS_CP_NON_DIR_TO_DIR` 失败；此时 `sourceHome/home.db` 还是旧 1.0、`legacyRoot` 未创建，但 `memoryRoot/MEMORY.md` 已被改成新版内容；`backupRoot/memories` 里才有旧内容，需人工恢复。
  - `cp(...,{force:true})` 是合并复制，不删除 `memoryRoot` 中 staging 没有的旧文件；若旧 memory 根含额外文件，它们会留在目标，E2 下次 reconcile 可能把合法 `memory/*.md` 当作 external commit 采纳、把非法名字文件移入 held。
  - 并发：两个 `switch` 可同时通过 `legacyRoot` 不存在检查并都在锁外 copy memory。A 成功切换后，B 进入锁内执行 `rename(sourceHome, legacyRoot)` 失败（legacyRoot 已存在），B 的 catch 会用 B 之前在锁外备份的旧 memory 覆盖 `memoryRoot`，把已切换 E2 的 memory 回退成旧版；整个过程没有 re-check 锁内前置条件。
- **影响**：违反“失败自动回滚/任一步失败回滚”的迁移承诺：失败后旧宿主仍 active 但读取到来自 staging 的记忆内容；并发/重试可污染成功迁移的 memory。旧数据有备份但自动恢复缺失。
- **建议修复/改进**：所有前置条件检查（legacyRoot 不存在、source 未变、staging/backup 有效）在取得 `migration-lock` 后重做；memory 的备份与写入放进同一锁、同一 try 的最前面；先复制到 `<memoryRoot>` 同卷的临时目录/重命名交换，只有根目录 rename+verify 全部成功后才提交 memory 交换，任何异常统一回滚根和 memory；使用备份清单校验备份已有内容与当前 memoryRoot 的预期关系；对合并策略明确选择“先清空目标再恢复”或校验多余文件。
- **置信度**：已确认（临时目录复现；并发路径为代码直接推导，高）

### P1-4 reconcile 将超限/非法 support 的已跟踪外部文件移入 held 后，又把该路径当作“磁盘缺失”提交删除

- **严重级别**：P1
- **标题**：已跟踪 SKILL.md/support 一旦外部编辑超 1 MiB 或 support 路径非法，reconcile 会把技能从 Vault head 删除并在报告中伪装成 `deleted`
- **位置**：`packages/evolution/src/vault/disk.ts:151-183`（尤其 `:167-170`、`:171-177`、`:178-179`）；`packages/evolution/src/vault/vault.ts:585-600`、`:613-630`
- **机制/代码证据**：
  - `readReconcileDisk` 对 `item.size > maxFileBytes`（默认 1 MiB）直接 `holdDiskPath(item.path, true); continue`，不放入 `disk` Map；对 `support`/`archive-support` 路径 `validateSupportPath(...) !== null` 同样直接 hold+continue；`readFile` 返回 null 也直接 continue。
  - 但 `:151-165` 对非文件/无效逻辑路径的分支会先查 `headMap` 的 tracked 路径，发现已跟踪就 hold 外部冲突文件并把 DB 原内容写回磁盘/放入 `disk`。超限分支和非法 support 分支缺少这段 tracked 恢复逻辑。
  - `#reconcileLocked` 随后遍历 `headMap`，对 `skills/demo/SKILL.md` 得到 `actual === undefined`，执行 `changes.push({ op: 'delete', path })`（`vault.ts:599`），提交 `intent: 'external'` 的删除 commit（`:613-630`）。
  - 临时目录复现：创建正常 `skills/demo/SKILL.md`（head=1）并再直接 commit 一次更新（head=2）后，把磁盘上的 SKILL.md 改成 1,048,577 字节 `'x'`；`home.syncExternal({ mode: 'hash' })` 返回 `{ imported: [], deleted: ['skills/demo/SKILL.md'], repaired: [], issues: [], skipped: [], rev: 3 }`，`heldRoot/<ts>/skills/demo/SKILL.md` 存在，Vault 中该技能条目已消失；provider list 之后会把该技能当已删除、不报 issue。
  - 受保护（`bundled`/`hubInstalled`）条目因 `:588-597` 的 protected 分支会重写 DB 内容而幸免；普通技能、受保护名配置中的普通技能、所有超限 support 都会走删除。
- **影响**：一个过大的正常外部编辑不是“冲突保护”，而是让技能/支持文件从权威 manifest 消失：工具列表、搜索、健康检查都看不到该技能，后续 commit 需重建；磁盘文件被移到 held 但用户与 provider 都未得到 issue，`syncExternal` 甚至报告为删除。虽可通过 held 恢复文件，但属于 Vault 数据丢失/一致性问题。
- **建议修复/改进**：将超限/非法 support/读取失败分支统一成“已跟踪则隔离外部副本、按 DB 重写原条目并记录 repaired/issue（或返回 blocked 不改 manifest）”；未跟踪才仅 hold 并记录 issue。`readReconcileDisk` 应返回 `issues/repaired` 给 `#reconcileLocked`/`syncExternal`。补测试：tracked 文件超限、tracked support 非法路径、读取瞬态缺失均不得生成 delete commit。
- **置信度**：已确认（临时目录复现）

### P1-5 状态投影只扫描最近 5000 条同类事件，超出后 meta/usage/artifact/state-tx 静默丢失并被重置

- **严重级别**：P1
- **标题**：`VaultHomeReader.getUsage/getMeta/listMeta/getArtifact` 与 `legacy.state.tx` 投影固定 `limit: 5000`，事件上限导致旧状态不可见
- **位置**：`packages/evolution/src/change/vault-home-reader.ts:205-219`（getUsage `queryEvents({ kinds:['usage.recorded'], limit:5000 })`）、`:220-235`（getMeta/listMeta `meta.recorded`）、`:236-247`（artifact.recorded）、`:278-286`（state tx records）；`change/vault-home.ts:140`、`vault-home-reader.ts:88`（revision 只数最近 5000 个 `legacy.state.tx`）；`change/vault-state.ts:181-192`、`:225`（dedupeKey 依赖被截断的 `getMeta`）
- **机制/代码证据**：
  - `VaultDb.queryEvents` 的实现是 `ORDER BY seq DESC LIMIT ?` 后反转（`vault/store.ts:273-296`），因此 `limit:5000` 是**最近的** 5000 条匹配事件，不是全部或最旧。`getUsage` 以最近 5000 条 `usage.recorded` 事件构造最新一行映射；超过 5000 条后，较早 key/window 的行完全消失。`getMeta`/`listMeta` 同理只回放最近 5000 条 `meta.recorded`，旧键返回 null/被删；artifact 同理。
  - 复现（临时库）：`home.state({kind:'meta.set', meta:[{key:'k.old',value:'v1'}]})` 后，再向 Vault 追加 5000 条 `meta.recorded` 噪声事件；`home.read(r => r.getMeta('k.old'))` 变成 `null`。再执行带同一 `dedupeKey` 的 state，`deduped` 为 `false`、生成新 tx 并覆盖值（`:183-192` 查不到旧 dedupe meta，随后 `:225` 写新记录）。
  - 实际业务影响路径：每次 `usage.bump` 都写 `usage.recorded`（`vault-state.ts:202-209`、`:226-228`）；view/support/patch/created/archived 等累计 5000 次后，最早活跃技能的 usage 行消失，`UsageService.usageOf` 回到 0，下一次 bump 从 0 重新计数并用新 `created_at` 覆盖 meta（`domain/skills/usage-service.ts`、`usage-model` 消费 `getUsage`）；`getMeta('curator.state'/'curator.suppressed'/'review.state:*'/'maintenance.last')` 影响调度/抑制/状态；artifact 影响到维护与可达性报告。
  - 另有 5000 条 `legacy.state.tx` 后 `revision()` 计数饱和不再递增（探针：revision=5000 再做一次 state 仍为 5000），使 `revision()` 失去单调计数语义；若将来接入 `pruneEvents`，旧投影事件被物理删除后上述状态永久丢失。
- **影响**：长期运行后用量统计/技能质量/反馈聚合/curator 调度状态/评审会话状态/报告 artifact 静默丢失，而且下一次写入会以错误基线覆盖（计数器重置），不是单纯 UI 截断。
- **建议修复/改进**：不要用固定窗口回放作为权威读模型。为 `meta`、`usage`、`artifact`、B-tx 索引建立持久化投影表（或定期快照 + tail 事件），在 `applyLegacyState` 的同一事务内对当前值做 upsert（meta 键值、usage 按 key+window、artifact 记录），读路径直接查投影表；`revision` 用 `meta` 中单独单调递增的计数器并随每次 A/B 写入递增；在投影表落地前，至少让这些读取分页遍历完整 kind 历史且测试 >5000 场景。给 `dedupeKey` 的查重也走同一持久键值索引。
- **置信度**：已确认（临时库探针 + 代码路径）

### P1-6 `VaultRunService` 的全局过期清理会把运行中的 Job 行改成 `interrupted`，JobManager 随即失明/挂死

- **严重级别**：P1
- **标题**：domain run 的过期清扫覆盖所有 `runs` 行；`VaultRunStore.fromRecord` 丢弃 `interrupted`，导致活动 Job 无法取消、`wait` 永不 resolve、并发计数错误
- **位置**：`packages/evolution/src/vault/run-service.ts:88-101`、`:103-122`、`:151-153`；`packages/evolution/src/vault/run-store.ts:6-25`、`:50-63`；`packages/evolution/src/jobs/manager.ts:65-68`、`:137-143`、`:151-158`、`:185-197`
- **机制/代码证据**：
  - `VaultRunService.#expiredLocked` 调 `vault.db.listRuns(1_000_000)`，过滤条件只有 `status === 'running' && timeoutAt !== undefined && timeoutAt < at`，不区分 kind/owner，然后把它们全部 `updateRun(..., {status:'interrupted'})`。`claim()` 每次都会先调它，`takeoverExpired()` 同样。
  - 同一个 `runs` 表也存 Jobs：`VaultRunStore` 的 `JOB_NAMES` 为 `review.deep`/`merge.author`/`curator.nominate`。`fromRecord` 的 `RUN_STATUSES` 只有 `running/completed/failed/aborted`，遇到 `interrupted` 返回 `null`，于是 `store.get(id)=null`、`store.list()` 过滤掉、`update()` 首先 `get(id)` 失败抛 `NOT_FOUND`。
  - 临时库探针：先用 `VaultRunStore.insert` 插入 `status:'running'` 的 `review.deep`（timeoutAt=now-1），调用 `new VaultRunService(vault).claim({kind:'maintain',...})` 后：原始行 status 变 `interrupted`，`store.get('job-1')===null`，`store.update('job-1',{status:'completed'})` 抛 `NOT_FOUND {runId:'job-1'}`。
  - 用真实 `JobManager` + `VaultRunStore` + 假 subagent 的活动 Job 再探针：Job 的 `timeoutAt` 过期后调用无关的 `svc.claim({kind:'maintain',...})` 清扫，`mgr.cancel(runId)` 抛 `NOT_FOUND`（未 abort 控制器），`resolveResult(...)` 后 `mgr.wait(runId)` 在 150ms 竞速中 `TIMEOUT`（`#complete`/`#finish` 因 `store.get===null` 提前 return，`ActiveJob.done` 永不 resolve）。实际运行中需清扫发生在 Job timer 回调之前/Job 跨进程或 timer 延迟时触发；机制确定。
  - 另：`VaultRunStore.list(limit)` 先 `vault.db.listRuns(limit)`（跨全部 kind 取最新 limit）再 `map(fromRecord).filter(non-null)`，并非先筛 Job 后截断。探针在 5 个较新的 domain run 后插 Job，`store.list(1)===[]`，`store.list(10)` 才见 Job；`JobManager.startJob:79` 的 `maxConcurrent` 计数因此可能漏算运行中 Job。
  - `VaultRunStore.insert/update` 不走 `vault.withHomeLock`（`:48-54`），与 `VaultRunService` 的锁内 read-modify-write 交叉进程也无锁保护，可丢字段更新/绕过 single-flight 计数。
- **影响**：任何 curator/maintain/review/merge 的 claim 或主动 takeoverExpired 都可能让仍在执行的 `review.deep`/`merge.author`/`curator.nominate` Job 从 store 消失：无法取消/读取；`JobManager.wait` 在 subagent 已完成后仍永久 pending，占住 active 记录与进程资源；并发上限计数偏低；重启后遗留 running Job 的清理与恢复也互相踩踏。
- **建议修复/改进**：给 `runs` 明确命名空间/owner 列或把 domain run 与 Jobs 分开表；`VaultRunService.#expiredLocked` 只处理自己 kind 集合（排除 `JOB_NAMES`），`VaultRunStore` 应允许/映射 `interrupted` 或至少不静默返回 null；`list()` 先按 kind/owner 过滤再 LIMIT；所有 RunStore 写也经 home 锁或统一由 `VaultRunService` 管理；对已完成 subagent 但行丢失的情况，`#finish` 仍应 resolve `done`/清理 timer，而不是提前 return。
- **置信度**：已确认（临时库复现）

---

### P2-1 `state()` 返回的 receipt.rev 不是新 revision；混合 A/B 事务的 rev 使用两套编号，碰撞且 listTx 顺序错误

- **严重级别**：P2
- **标题**：B 事务 receipt.rev 恒为 headSeq，历史里 A 用 `2*seq-1`、B 用 `eventSeq+1` 导致 rev 重复/倒序
- **位置**：`packages/evolution/src/change/vault-state.ts:194-195`、`:228`、`:230`；`change/vault-home.ts:140`；`change/vault-home-reader.ts:88`、`:266-271`、`:278-286`、`:287-296`；`vault/store.ts:257-262`
- **机制/代码证据**：
  - `applyLegacyState` 算 `rev = vault.eventSeq() + 1`，把 `rev` 写入 `legacy.state.tx` payload（`:228`），但函数最后返回 `{ txId, rev: vault.headSeq(), class:'B', ... }`（`:230`）。`home.revision()` 定义为 `headSeq + 最近 legacy.state.tx 数量`（`vault-home.ts:140`），所以新 B 事务后 `home.revision()` 增加但 receipt.rev 仍不变。
  - 探针：空 Vault `home.state(meta.set k=v)` → `receipt.rev=0`，`home.revision()=1`，`headSeq=0`，`eventSeq=2`；第二次 state → `receipt.rev=0`，`home.revision()=2`。`UsageService.apply`/`FeedbackService.record`/`SkillWriteService` 都把 `receipt.rev` 返回给调用方（如 `usage-service.ts:236-237`、`feedback-service.ts:226-230`），调用方拿到的是内容 head 而非新的 home revision。
  - `VaultHomeReader.#txRecord` 给 A commit 生成 `rev = commit.seq*2-1`、`baseRevision = parentSeq*2`；B 记录用 payload 的 `p.rev`（`eventSeq+1`）直接比较/排序（`listTx:287-296`）。两套编号不同源：A 只依赖 commit seq，B 依赖整个事件流（每次 commit 追加 1 个 commit event，每次 state 追加 ≥2 个事件，用户事件/反馈/usage 还会额外增加 eventSeq）。
  - 探针 A1→B1→A2→B2→A3→B3→A4：`home.revision()` 依次 1..7，而 `listTx()` 返回顺序为 `B:meta.set:rev=8, A:skill.update:rev=7, A:skill.update:rev=5, B:meta.set:rev=5, A:skill.update:rev=3, B:meta.set:rev=2, A:skill.update:rev=1`；B2 与 A3 都是 rev=5，B3（发生在 A4 之前）rev=8 大于 A4 的 7，排序把历史顺序颠倒。`listTx({beforeRev})` 对 A 用 `floor((rev+1)/2) < beforeRev` 又要求调用者传 commit seq，对 B 却拿 eventSeq 与 beforeRev 比，语义混用。
  - `listTx` 的 `kind/runId` 等过滤对 A 也依赖 `#txRecord`；`getTx(txId)` 可查到，但 `listTx` 的 `beforeRev` 结果无法同时正确对应两类。
- **影响**：revision/rev 是客户端缓存失效、CAS 基线、历史游标与版本标签（`HistoryService` 的 `version: tx.rev`）的公共契约。receipt.rev 不带 B 变更会让调用方误以为未推进；混合历史排序/过滤错误会让审计、回放与 UI 版本号错乱，后续修复 retention/prune 也依赖错误编号。
- **建议修复/改进**：在 `meta` 增加唯一单调 `revision` 计数器（每个 A/B 事务在事务内 +1），commit/state tx 都持久化该 revision；`revision()`、receipt.rev、`TxRecord.rev/baseRevision`、`listTx.beforeRev` 全部使用它，A/B 不再各算一套。迁移历史时按新编号重建或保留 legacy_rev 独立字段。对当前数据可提供一次性回填/兼容层，但读取 API 不应再混用 `2*seq-1` 与 `eventSeq+1`。
- **置信度**：已确认（临时库探针）

### P2-2 `VaultMemoryHome.evidence` 只把记录写进 DB，`get/list/clear` 只看内存 Map，重启后读证据“消失”且 clear 无法撤销授权

- **严重级别**：P2
- **标题**：读证据持久化只覆盖写入侧；extract/legacy handler 校验与 clear 与新 Vault 的 read_evidence 表不一致
- **位置**：`packages/evolution/src/change/vault-home.ts:103-136`（`#byActor` Map）、`:210`（handler 校验注入 `this.evidence`）、`:336`（`skill.extract` 直接 `this.evidence.get`）
- **机制/代码证据**：
  - `evidence.record` 同时 `map.set(...)` 和 `vault.recordRead(...)`（`:124-132`）；但 `evidence.get/list` 只读 `#byActor`（`:133-134`），`clear` 只 `#byActor.delete`（`:135`），没有读 `vault.listReadEvidence(actorKey(toE2Actor(actor)))`，也没有删除 `read_evidence` 表行。
  - 探针：同一 `home` 实例 `evidence.record(MODEL,'skill:demo',blob,...)` 后 `evidence.get` 命中；`home.close()` 后重新 `openVault` + new `VaultMemoryHome`，`evidence.get` 返回 null，但 `vault.hasRead('session:s1', blob)===true`、`vault.listReadEvidence` 有 1 条；调用 `home.evidence.clear(MODEL)` 后 `vault.hasRead` 仍 true。
  - `authorizeChange` 的模型普通写入走 `vault.hasRead`（持久），所以 memory/skill update 重启后可用；但 `skill.extract` 的模型分支在 `vault-home.ts:332-338` 用 `this.evidence.get(plan.actor, 'skill:<source>')` 判定，重启后即使 DB 有证据也返回 `READ_REQUIRED`；`#legacyValidate` 把同一内存对象传给 merge/undo/restore 的 `evidenceCheck`（`domain/skills/write-shared.ts:255-258`），重启/另一进程批准 merge 提案时模型读证据同样丢失；`clear` 后 E2 授权仍认为已读，撤销无效。
- **影响**：读证据的“持久化”承诺只对 authorizer 的部分路径成立，模型提取技能与 legacy handler 出现重启后假阴性；安全侧 `clear` 不能真正收回授权，内存/DB 状态分叉。
- **建议修复/改进**：让 `VaultMemoryHome.evidence` 成为 `read_evidence` 表的视图：`get/list` 合并或直接从 `vault.listReadEvidence(actorKey)` 读取（保留内存字段兼容路径/at/source），`clear` 删除 DB 对应 actor 的行（或明确改为纯兼容 no-op 并移除生产调用）；extract 与 handler 校验改用同一持久读取接口，补 reopen/clear 回归测试。
- **置信度**：已确认（临时库探针 + 代码路径）

### P2-3 逻辑路径校验未覆盖 Windows 设备名/尾点尾空格/冒号，违反安全文档边界；冒号路径甚至出现“提交已持久化但物化抛 EINVAL”

- **严重级别**：P2
- **标题**：`parseLogicalPath` 接受 `CON`、`demo.`、`a:b` 等段，Vault.commit 后 Windows 物化失败且 DB head 已推进
- **位置**：`packages/evolution/src/shared/path-rules.ts:15-29`（`assertSkillId`/`assertSegment`）、`:38-61`（`parseLogicalPath`）；消费方 `vault/disk.ts:56-67,69-72`、`vault/vault.ts:397-408,461-513`、`platform/node-io.ts:77-85`
- **机制/代码证据**：
  - `assertSkillId` 只拒 `.`/`..`、`/`、`\`、`\0`、`:`、保留 marker 名、控制字符；`assertSegment` 只拒空、点段、长度、反斜杠/NUL/控制字符、保留 marker 名。两者都不检查 Windows 设备名（`CON`/`PRN`/`AUX`/`NUL`/`COM1`/`LPT1`），不检查尾点/尾空格，`assertSegment` 还允许 `:`（ADS）。
  - 探针（Windows 本机）：`parseLogicalPath` 对 `skills/CON/SKILL.md`、`skills/demo./SKILL.md`、`skills/demo /SKILL.md`、`skills/demo/references/a:b`、`.../CON`、`.../trail.` 全部接受；`vault.commit` 提交 `skills/demo/references/a:b` 时 database commit 已成功（返回异常前 `headSeq` 从 1 变 2），随后 `writeFileAtomic` 的 `rename` 抛原始 `EINVAL`（非 `EvolutionError`/`IO_ERROR`），`materializedSeq` 仍为 1。`skills/CON/SKILL.md` 和 `skills/demo/references/trail.` 在该环境被 Node 长路径前缀创建成功，显示规则取决于 OS/路径前缀，不能依赖“碰巧可用”。
  - 安全文档明确写“拒绝 `..`、绝对路径、Windows 保留名/设备名、尾点/空格段、保留根”；实际规则与承诺矛盾。迁移 `normalizeLogicalPath`、reconcile `parseLogicalPath`、authorizer `assertNewContent` 都复用同一弱校验。
- **影响**：恶意/误生成模型计划可提交在 Windows 上不可物化或映射到 ADS/设备名的路径；`Vault.commit` 先落库后物化导致半提交（见 P2-4）。尾点/空格在 Windows 上可能被 Win32 归一化造成不同逻辑路径落到同一物理文件（本次 Node 长路径前缀未复现碰撞，但规则本身未防护，属高概率边界风险）。
- **建议修复/改进**：在 `path-rules.ts` 提供唯一跨平台校验：每段拒绝 `:`（含 ADS）、控制字符、Windows 设备名（大小写不敏感、含带扩展名/尾点形式）、尾点/尾空格，保留名大小写不敏感；`parseLogicalPath`/`normalizeLogicalPath`/`validateSupportPath` 全走它，并加 Windows 专项单测（`CON`、`com1.txt`、`foo.`、`foo `、`a:b`、`skills/x/aux `）。对历史库中已存在非法路径提供打开时诊断/只读隔离而非崩溃。
- **置信度**：已确认（临时库/Windows 探针；Windows 归一化碰撞的具体触发条件标“高”）

### P2-4 `Vault.commit` 先提交 DB 再物化，物化失败向调用方报错但提交已永久 accepted，重试得到 STALE

- **严重级别**：P2
- **标题**：commit 的持久化与文件物化不是失败原子的，异常语义误导调用方
- **位置**：`packages/evolution/src/vault/vault.ts:174-189`（`#insertCommit` 内部 `runTransaction` 完成 DB commit 后才 `await #materializeLocked()`）、`:434-445`、`:449-533`
- **机制/代码证据**：
  - `commit` 在 home 锁内执行 `#insertCommit`，其 `db.runTransaction` 已 `COMMIT` 了 commit 行、`head_seq`、事件和 proposal 状态（`:434-445`）；随后 `await this.#materializeLocked()`（`:187`）逐个写文件。物化任何一步抛错（非法路径、磁盘满、权限、chmod 失败等）都会让 `commit()`/`VaultMemoryHome.apply()` 抛错，但 head 已新、`materializedSeq` 仍旧，调用方认为未提交；按同一 base 重试只会得到 `STALE`，实际变更已存在。
  - 已在 P2-3 的冒号路径探针中直接观察到：`headSeq = 2`、`materializedSeq = 1`，错误为 `EINVAL`；文件 `references/a:b` 未物化。即使合法路径也可能在磁盘异常时发生。后续 reconcile/open 会尝试重放物化（materializedSeq<head 时），但调用方/上游收据/事件通知已经出错；部分文件写入后进程崩溃会留下磁盘半新半旧直到下一次同步。
  - `VaultMemoryHome.#notify` 只在 commit 成功返回后调用（`vault-home.ts:417`）；物化失败时 DB 已更新但不通知，UI/缓存看到的状态与 DB 脱节。
- **影响**：写命令可能“报失败但已生效”，重试/用户补偿造成混乱；部分物化后异常使 `dirty` 状态持续，所有依赖 `materialized: 'done'` 回执的调用方失约。
- **建议修复/改进**：对可预见错误（路径/预算/权限）在 `#insertCommit` 前先验证/预写临时文件；若坚持 DB 权威的最终一致物化，应在物化失败时返回成功提交 + `materialized:'partial'/dirty` 和错误告警（而非抛出使调用方误判未提交），并保证事件/通知已发布；更严格可做“DB 事务 pending → 物化完成 → 标记 committed” 的两阶段，启动时恢复未完成提交，避免异常暴露半状态。
- **置信度**：已确认（临时库探针 + 代码路径）

### P2-5 旧 TxPlan 转换与历史读投影丢弃 `mode`：legacy plan 指定的可执行位不生效，History/TxOp 总报告 0644

- **严重级别**：P2
- **标题**：`convertLegacyPlan` 忽略 `op.mode`/`content.mode`；`VaultHomeReader` 模式硬编码 0644，支持文件的 mode 变更/撤销丢失
- **位置**：`packages/evolution/src/change/legacy-plan-convert.ts:193-198`；`packages/evolution/src/change/vault-home-reader.ts:90-100`、`:298-335`（`:305`、`:323-324`）
- **机制/代码证据**：
  - `convertLegacyPlan` 写目标条目固定 `makeEntry(mapped, blob, attrs, previous?.mode)`，既不读 `raw.mode`/`raw.content.mode`（`LegacyPlanOp` 明明有这两个字段），也不保留新增文件的 0o755；所有通过 `VaultMemoryHome.apply/propose/decide` 的 legacy 写（包括 `SkillWriteService.write_file`、History undo/restore、merge）只能继承旧 mode，无法设置/恢复 mode。
  - `VaultHomeReader.#pathRecord` 对每个路径返回 `mode: 0o644`（`:100`）；`listTxOps` 为每对 op 硬编码 `beforeMode: 0o644, afterMode: 0o644`（`:305`、`:323-324`），不读 manifest 的 `entry.mode`。`HistoryService.deriveUndoOps` 用 `op.beforeMode` 构造 undo 写入（`domain/history.ts:283-301`），对执行权限位变更给出错误的计划；即使计划正确，转换层也会忽略。
  - 已有测试只验证直接 `Vault.commit` 与迁移保留 mode（`tests/vault/mode.test.ts`），未覆盖 legacy 转换/History。
- **影响**：带可执行脚本的 skill support 文件经工具重写/撤销/恢复后执行位可能丢失（安全/功能回归）；历史 API 对外报告错误 mode，迁移保留的 0755 在历史版本中不可见且无法还原。
- **建议修复/改进**：`convertLegacyPlan` 用校验后的 `raw.mode ?? raw.content.mode`（需与 `kernel/plan.ts:validateMode` 同校验）覆盖已有非默认 mode，并保留未指定时继承逻辑；reader 返回 `entry.mode ?? 0o644`，`listTxOps` 用 before/after manifest 的真实 mode（move/put/delete/marker 分别处理）；补 mode 变更→History undo→再次 commit 的端到端测试。
- **置信度**：已确认（静态代码；未单独跑 mode undo 探针）

### P2-6 `syncExternal` 的 `repaired`/`issues` 永远为空，held/隔离/修复事件对 provider 与调用方不可见

- **严重级别**：P2
- **标题**：SyncReport 不报告 issue/repaired，外部文件被隔离或重写时 provider 仍 `complete:true`
- **位置**：`packages/evolution/src/change/vault-home.ts:175-188`；`packages/evolution/src/vault/disk.ts:151-183`；`packages/evolution/src/platform/skill-provider.ts:233-235,291-310`
- **机制/代码证据**：
  - `syncExternal` 在 reconcile 后仅从 `commit.changes` 填 `imported/deleted`，返回 `repaired: [], issues: []` 字面量（`:188`）。`VaultDisk.readReconcileDisk` 会把未跟踪的超限/非法 support/无效路径 hold 到 heldRoot（`disk.ts:163,167-177,181`），也会对被文件/符号链接阻断的父路径 hold 并回写（`vault.ts:469-475` 等），但没有任何信息传回 `syncExternal`。
  - `SkillProviderSyncPort` 的 `list` 以 `sync.busy || sync.failed || sync.issueCount > 0 || sync.skipped > 0` 决定 `complete:false`（`skill-provider.ts:234`），issues 永远 0 导致“有隔离/未导入文件”的观察仍被平台当完整缓存；架构文档 `architecture.md:59` 明确列 `syncExternal` 支持 `issues/repaired/skipped`。
  - P1-4 的探针已显示超限 tracked 文件更严重被报告为 `deleted`，issues 也为空；对未跟踪超限文件只 hold 时则 imported/deleted/issues 都空。
- **影响**：外部编辑被隔离、放错位置、超限或父路径修复时，调用方无法知道同步不完整，provider 发布/缓存过期或错误缺失的可见技能集合，运维也无法从 `refresh` 报告定位 held 文件。
- **建议修复/改进**：让 `readReconcileDisk`/`#reconcileLocked` 返回/累积结构化 `held`、`repaired`、`issues`（path/reason），`syncExternal` 映射到现有 `repaired/issues/skipped`；对受保护路径外部修改的 held 也记 issue/repaired（当前只发 `external.protected` 事件，facade 不返回）。provider 已有逻辑会自动降级 complete。
- **置信度**：高（代码明确；顶层 return 字段静态确认）

### P2-7 V1 迁移历史重建把最终 attrs/mode 套到所有历史版本，并把多个归档目录折叠到同一 skillId，历史内容/元数据失真

- **严重级别**：P2
- **标题**：`importV1History` 逆推历史状态时 attrs/mode 取 finalMap、归档目录统一按 skill_id 映射，旧版本可能串内容
- **位置**：`packages/evolution/src/migrate/v1-history.ts:57-69`、`:113-137`、`:168-173`、`:175-177`、`:195-204`
- **机制/代码证据**：
  - `reverseStates` 从最终 manifest 逆推：恢复被覆盖/删除的旧内容时 `const base = finalMap.get(mapped); makeEntry(mapped, op.before_hash, base?.attrs, base?.mode)`（`:126-131`）。旧版本的 attrs（pinned/managed/archiveName/archivedAt 等）和 mode 一律用最终版本的值；历史中后来才添加的 `.pinned`、归档属性会显示在所有早期版本上，早期 0755 后来改 0644 的历史也只剩 0644（反之亦然）。对 history 中已不存在的路径 base 为 undefined，mode/attrs 丢失。
  - `archiveSkills` 从 `path` 表读取所有 `kind='archive'` 行的 `path.split('/')[1] -> skill_id`（`:168-173`），并未只取 `chooseArchiveGroups` 选中的组。多个归档组（如 `archive/demo-20250101` 与 `archive/demo-20260101`）都映射到 `archive/demo/...`；逆推历史 tx 时两个不同归档组的操作写到同一 canonical 路径，较早组的快照会覆盖/混入较新组内容，历史版本内容错误。`importV1Home` 最终 manifest 只保留选中组，但历史链里的中间 states 仍可能包含混合内容。
  - `opStatement ... ORDER BY seq DESC`（`:175`）取出的 ops 在 `reverseStates` 里又 `[...ops].reverse()`（`:120`），变回 seq 升序；若要撤销一个 tx 的多步写入应逆序应用（同一路径多次写时；旧 1.0 若已禁止重复路径则影响小，标待验证）。
- **影响**：迁移后的历史审计/版本恢复显示错误的 marker、归档时间/原因和 mode；同名多归档或历史归档恢复场景可能恢复到错误内容。最终 active manifest 本身不受此条影响（属 P2 历史保真度，不是再次 P1 数据迁移失败）。
- **建议修复/改进**：逆推历史时不要用 finalMap 的 attrs/mode；为每个 path 维护随时间变化的 attrs/mode 版本（从 tx_op 扩展列或旧 marker/meta 表还原），至少对已不存在的历史路径不要套最终属性；archive 映射仅对选中组使用 `archiveName`，对未选组跳过其历史 op 或保留原始 archiveId；按 seq 逆序撤销每个 tx；必要时降级为“只导入最终状态的单条 migration.import”并明确报告历史未逐 tx 重建，而不是生成错误历史。
- **置信度**：已确认（静态代码路径；复杂归档历史串内容为高概率，未构造专门数据探针）

### P2-8 未接线的 retention API 具破坏性：`pruneEvents` 删除投影状态来源，`pruneRuns` 会删运行中 Run；`pruneHistory` 非事务

- **严重级别**：P2（当前 runtime 未接线，潜在高风险 API）
- **标题**：`Vault.pruneEventLog/pruneRuns` 一旦启用会丢 meta/usage/artifact 状态和活动 runs
- **位置**：`packages/evolution/src/vault/store.ts:455-472`、`:475-488`、`:410-453`；`packages/evolution/src/vault/vault.ts:373-389`
- **机制/代码证据**：
  - `pruneEvents` 按 age/count 直接 `DELETE FROM events`，只把按 kind 的计数写入 `event_snapshot`（`:466-471`）。但 meta/usage/artifact/legacy.state.tx 的当前值全部是这些事件回放出来的（见 P1-5），删除后旧值永久丢失（且 getMeta 等还被 5000 窗口限制）。没有把当前值快照到持久投影表再删。
  - `pruneRuns` 只按 `created_at` 保留最新 keep 个，不检查 `status`/`timeout_at`（`:475-488`）：仍在运行的 Job/domain run 若排在被删区间会被删行，导致 P1-6 的 run 消失、JobManager 挂死。
  - `pruneHistory` 多步 DELETE（commits/objects）未包 `runTransaction`，中途失败可能部分完成（对象只删 unreferenced 暂不损完整性，但留下半清理状态）；只保护 `pending` proposals 引用的 blob，未考虑 `read_evidence`/历史重建/`changes` 内瞬时 blob（若清理逻辑变化易误删）。`Vault.prune*` 在 `src` 中没有任何生产调用（grep 仅定义），docs 也写“retention/backup 未接 runtime”，属预留 API 的死代码风险。
  - 另有 `Vault.backup()` 未接线且默认目标 `${root}/../evolution-backups` 未规范化、同毫秒文件名冲突时会因 VACUUM INTO 目标存在失败；`VACUUM INTO` 失败回退未先清目标。
- **影响**：当前用户暂不触发；但任何维护行/未来接线直接调用这些“看似正式”的 Vault 方法会永久丢 usage/meta/artifact 状态、让运行中任务消失，违反“DB 唯一权威”的恢复承诺。
- **建议修复/改进**：在投影表/快照表落地前把这些方法标为 internal/实验并移除公开导出或拒绝执行；`pruneEvents` 先事务内固化各 key 的最新状态再删原始事件；`pruneRuns` 排除 `status='running'` 且未过期/有 active lease 的 runs，或按 owner 通知后再删；`pruneHistory` 单事务执行并补引用分析（pending proposals、changes、artifacts/read_evidence 的 blob 需求）；backup 默认路径用规范化绝对路径并先用唯一临时文件名/拒绝覆盖已有目标。
- **置信度**：已确认（静态代码；未调用 retention）

### P2-9 `VaultHomeReader` 历史读路径 $O(C\times P)$ 且每次解码 10 万 commits 全量 manifest，易卡死读请求

- **严重级别**：P2
- **标题**：`listTx/getTx` 每 commit 调 `listProposals().find`，`#pathInfo` 全量扫描 100000 commits 解码 manifest
- **位置**：`packages/evolution/src/change/vault-home-reader.ts:102-115`、`:258-263`、`:287-296`、`:170-192`
- **机制/代码证据**：
  - `#txRecord(commit)` 每次都执行 `this.#vault.listProposals().find(p => p.commitId === commit.id)`（`:259`），而 `listTx` 对 `this.#vault.history(100_000)` 的每个 commit 调 `#txRecord`（`:289`）→ 若库有 C 个 commit、P 个 proposal，单次 `listTx()` 是 O(C×P) 且每次 `listProposals` 都反序列化全部 proposal `changes/policy/actor`；`getTx` 同样每次扫全部 proposals。`history(100000)` 自身还把每个 commit 的完整 manifest/changes/actor JSON 解码进内存。
  - `#pathInfo`（`:102-115`）首次调用时 `listCommits(100000)` 并遍历所有 commit.changes；`#pathRecord` 对每个 archive 文件都调用它；`listPaths()` 每次为所有 archive entries 走一遍（且还会调 `#markerRecords/#archiveMetaRecords` 反复构建），大库时单次读放大极大。
  - `listPaths` 的 `includeDeleted` 分支再次 `listCommits(100000)`（`:178-185`）；`#stateTxRecords`/`#artifactProjection`/getUsage 每次查询都重建 Map，无缓存（每实例）。
- **影响**：历史页/设置轮询/健康诊断在长期使用（数千 commits、数十 proposals、数百支持文件）后阻塞 Node 主线程，拖慢整个 DSH；同时结果固定截断 100000 条，超过后静默漏历史。
- **建议修复/改进**：SQL 侧对 `proposals.commit_id` 建索引，`#txRecord` 用 `SELECT id FROM proposals WHERE commit_id=? LIMIT 1` 或预建 `commitId→proposalId` Map 一次；`listTx` 一次批量加载所需 proposal/meta 映射，限制/分页查询 commits 而非 N+1；`#pathInfo` 用 SQL 查询每个 path 的最近 commit（或单独投影表）并按快照 seq 过滤 `commit.seq <= snapshot.seq`；避免每次读重建大 Map，可把只读投影放在 `Vault.read`/reader 生命周期缓存或 SQL 视图。
- **置信度**：已确认（静态复杂度与无缓存路径；未做大库基准）

### P2-10 每次 `commit` 默认触发全量 reconcile：全库文件读取+hash，且 #reconcileLocked 又重复 hash+putObject

- **严重级别**：P2
- **标题**：写路径在全局 home 锁内 O(受管文件总字节) 重扫并双次 SHA-256
- **位置**：`packages/evolution/src/vault/vault.ts:182`（`if (#reconcileOnCommit) await #reconcileLocked()`）、`:573-604`（尤其 `:601-604`）、`vault/disk.ts:122-186`（每次 listTree + 对每个文件 readFile + hash）
- **机制/代码证据**：
  - 运行时默认 `reconcileOnCommit=true`（`vault.ts:50`, `:72-82`），`Vault.commit` 每次先在 home 锁内 `#reconcileLocked()`：`readReconcileDisk` 列整棵 `skills/`、`archive/`、`memory/` 树并把每个受管文件完整读入内存并 `io.hash(bytes)`（`disk.ts:178-184`），即使文件未变化。
  - 随后 `#reconcileLocked` 的 headMap 循环对所有 `actual !== undefined` 的文件再次 `io.hash(actual.bytes)` 并 `this.db.putObject(blob, bytes,...)`（`vault.ts:600-604`）；未变化文件也重复 hash 和 SQLite `INSERT OR IGNORE` 一次/文件/commit。所有工作都在 `withHomeLock` 内串行，桌面/Web 两进程写互相等待；`fast` 模式只在 `syncExternal` 显式传入，commit 不走。
  - 大库（数百技能、数千支持文件、二进制模板/脚本）时每个小写入都要线性读全库；`maxFileBytes` 让单文件最大 1MiB。没有 mtime/size 缓存或按变更路径范围 reconcile。
- **影响**：写入延迟与 CPU/IO 随库体积线性增长，且锁持有时间拖长放大 `HOME_BUSY`；在 DSH 主线程同步 SQLite+异步文件读期间造成可感知卡顿。
- **建议修复/改进**：为 reconcile 增加增量索引（按路径记录 last seen size/mtime/ino/hash，mtime+size 未变则跳过读取；谨慎处理回拨/精度）；`#reconcileLocked` 只在 `actual.hash !== entry.blob` 时 `putObject`，不要在未变分支重复 hash（直接使用 disk Map 已算的 hash）；`commit` 只对变更路径及其父目录做 reconcile（变更集来自计划，可用 scope），全量 hash 仅留给显式 refresh/启动自检；将全量扫描移出每次写锁或改为后台对账。
- **置信度**：已确认（静态代码；性能量级为线性推导）

### P2-11 诊断 `scanMergeCandidates` 无预算全量 O(n²) 两两构图，大技能库阻塞诊断

- **严重级别**：P2
- **标题**：merge-scan 为所有非归档技能对构建完整特征并对每对重复计数/tokenize，缺 pair 预算与截断标记
- **位置**：`packages/evolution/src/diagnosis/merge-scan.ts:177-198`、`:276-318`（对比 `skill-measure.ts:92-166` 的 `maxPairComparisons` 预算）
- **机制/代码证据**：
  - `buildPairFeatures` 用双层循环把 `index.skills` 的全部 `n(n-1)/2` 对推入 `raw` 数组，即使大多数远低于阈值；每对 `rawPair` 做 `sharedRefs` 的 `filter(...includes)`、多次 `weightedCosine`（每次重新 `counts(tokens)` 并遍历所有 token 求 IDF 权重）、Jaccard（每次新建两个 Set）和两次 `mentionsName` 新建 RegExp 并 `toLowerCase()` 整个可搜索文本。`mentionsName` 对每对 `searchableText` 重复 lower-case/构建 regex，`weightedCosine` 对同一技能 token 计数未缓存。
  - `n=1000` 时约 499,500 对，每对都跑完整特征；`raw` 数组同时保留全部 pair 对象（每个含 `sharedRefs/nameOverlap` 数组和 usage/feedback），内存与 GC 压力巨大。`scanMergeCandidates` 在诊断/merge 视图路径被调用（health/merge prescreen），无取消/时间预算/truncated 输出，只有 `maxCandidates` 在全部计算完后截断（`candidates.slice`）。
  - 重复实现：`diagnosis/merge-scan.ts` 与 `domain/merge/prescreen.ts` 之间存在同类 tokenize/相似度/扫描逻辑（本审计范围外也可见多份重复），修复需同步避免语义漂移。
- **影响**：技能库规模增大时一次诊断/合并列表扫描可占用主线程数秒至数十秒并吃大量内存，影响同进程所有 API/UI；没有截断信号让上层误以为扫描完整。
- **建议修复/改进**：预计算每技能 token counts/权重范数（cosine 只做一次），用倒排索引按共享 token/共享 ref/名称前缀/显式 mention 生成候选对，只对候选做完整特征与 Jaccard；保留 `maxPairComparisons`/时间预算并返回 `truncated`；`mentionsName` 预生成每技能小写文本和 RegExp 或使用 `indexOf` 分词判断；抽取 diagnosis 与 domain prescreen 共享的纯函数实现。
- **置信度**：高（静态复杂度；未做大 n 基准）

---

### P3-1 `requestId` 幂等只比对 action/存在性，不校验请求载荷；跨操作复用还会同时写 commit 与旧 request 行

- **严重级别**：P3（当前生产调用未见传 requestId，属潜在 API 契约问题）
- **位置**：`packages/evolution/src/vault/vault.ts:174-181`、`:226-238`、`:360-367`、`:439`；`vault/store.ts:230-233`
- **机制/代码证据**：`commit` 在 requestId 命中 `getCommitByRequest` 时无论本次 changeSet 内容/actor/intent 是否相同都直接返回旧 commit（`replayed:true`）；`stageProposal` 只检查 `prior.action !== changeSet.intent`，同 intent 不同 changes 也返回旧 proposal；`#insertCommit` 的 `setRequest` 是 `INSERT OR IGNORE`，若 requestId 先前被 `appendEvents` 或 `stageProposal` 写过 `requests`，再以同一 id `commit` 不会检查 `requests.action`，`commits.request_id` 唯一索引仍插入成功，造成同一 requestId 在两个表指向不同结果/动作。`getCommitByRequest` 只查 commits。
- **影响**：客户端重试若生成重复 id 但载荷不同（或 id 碰撞/跨操作复用）会静默得到旧结果而丢弃新请求，或 DB 中幂等记录分叉；当前生产未用 requestId 所以未触发。
- **建议修复/改进**：在 `requests` 表保存请求指纹（action + hash(canonical changeSet/events payload)），所有带 requestId 的操作入口先统一查 `requests`：不存在才执行，存在且 action/fingerprint 一致返回原结果，不一致抛 `request-conflict`；`commit` 内也用同一 `requests` 行事务写入，不依赖仅 commits 查询；补不同载荷复用/跨操作复用测试。
- **置信度**：已确认（静态代码；生产未用）

### P3-2 死代码/重复实现：VaultDisk.listTree、held_paths、Platform LockPort、Kernel Home 旧接口与 backup/prune

- **严重级别**：P3
- **标题**：多层兼容遗留物无调用或只写不读，增加锁/路径规则分叉
- **位置/证据**：
  - `packages/evolution/src/vault/disk.ts:189-208` `VaultDisk.listTree()` 无任何调用（grep 仅定义）；`vault/disk.ts:93` 与 `vault/store.ts:202-203` 的 `held_paths`/`heldPaths` 只有写入/自身读写，无读取投影或 API（`held` 路径对用户不可见，且 `holdDiskPath(..., false)` 对受保护路径/父目录隔离根本不记，记录本身也不完整）。
  - `packages/evolution/src/platform/lock.ts` 整套 `createPlatformLockPort`/`tryRepairOwnStaleLock` 未被 Vault 使用：`Vault.withHomeLock` 直接经 `node-io.ts:109-121` 调 `withFileLock`，两者错误映射不同（`node-io` 仅转 `HOME_BUSY`；`lock.ts` 有 `LockReleaseError` 包装），`kernel/lock.ts` 的 LockPort 契约与运行时实际锁路径分叉，`tryRepairOwnStaleLock` 实测平台语义可能无生产调用。
  - `packages/evolution/src/kernel/home.ts` 的 `HomeKernel`/`InMemoryReadLedger` 旧契约（注释还写“never persisted”，与现行 Vault read_evidence 持久化矛盾）与新 `VaultMemoryHome` 双轨；`kernel/plan.ts` 的结构校验/旧 Actor 类型与 E2 `shared/model.ts` 并存，旧 `ActorType` 含 `migration` 而 E2 无。`Vault.backup`/`prune*` 无生产调用（见 P2-8）。
  - `diagnosis/merge-scan.ts` 与 `domain/merge/prescreen.ts` 重复实现 tokenize/相似度/扫描（本领域仅审到 merge-scan 一处，另一处供架构复核）。
- **影响**：维护者需同时维护两套锁/读证据/路径模型，真实行为由未标记为权威的旧接口文档误导；held 文件不可通过 API 观察；死代码膨胀预算/审计面。
- **建议修复/改进**：删除未用 `VaultDisk.listTree`；把 held 记录做成可查询投影（或删除 meta 写入）；Vault 统一用经测试的 `withFileLock` 适配器并移除未用的 Platform LockPort 或让 node-io 复用之；收缩 `kernel/*` 仅保留实际被 domain/tests 消费的类型，删除 InMemory 账本/旧 HomeKernel 契约；合并 prescreen 与 diagnosis 的扫描实现。
- **置信度**：已确认（grep + 代码）

### P3-3 proposal 过期状态按入口分叉，`listProposals({status:'rejected'})` 漏掉 TTL 过期提案

- **严重级别**：P3
- **标题**：TTL 过期在 `approveProposalAtomic` 落 `expired`，`decide` 的 `opts.ttlMs` 落 `rejected`，查询/文档不一致
- **位置**：`packages/evolution/src/vault/vault.ts:291-297`；`packages/evolution/src/change/vault-home.ts:466-471`；`packages/evolution/src/change/vault-home-reader.ts:368-371`；`change/vault-proposal-view.ts:184-194`；`docs/security-and-operations.md:29`
- **机制/代码证据**：policy `expiresAt` 到期时 `approveProposalAtomic` 把 state 更新为 `'expired'`、`decidedReason:'ttl_expired'`；而 `VaultMemoryHome.decide` 对 `opts.ttlMs` 显式 TTL 检查走 `setProposalOutcome(...,'rejected',..., 'ttl_expired')`。`proposalViewFor` 把 `expired` 映射为 legacy `rejected`，但 `listProposals({status:'rejected'})` 只按 DB `state='rejected'` 过滤（`:369`），会漏掉 `state='expired'` 的记录；安全文档也称“TTL 过期进入 rejected”，与实际存储分叉。
- **影响**：提案列表按 rejected 筛选/计数不一致（同一 TTL 过期可能不出现），API 调用者需同时了解两种状态；历史/通知类型 `proposal.expired` 与 `proposal.rejected` 也不同。
- **建议修复/改进**：统一过期状态（落 `rejected` + reason `ttl_expired`，或把 `expired` 作为正式查询/投影状态并在 listProposals 里将 rejected 查询包含 expired）；`decide` 两条 TTL 路径复用同一 helper；更新文档与测试覆盖两种入口。
- **置信度**：已确认（静态代码）

---

## 高概率 / 待验证风险（未单列 P 级缺陷）

1. **迁移 `assertSourceIdle` 比平台锁协议宽松**（`migrate/v1-migration.ts:62-68`）：读取 `home.lock/state.lock` 的 `readFile` 异常被 `catch { /* absent or unreadable */ }` 吞掉，空文件/无 PID/被锁进程刚 `wx` 创建尚未写 PID 的瞬间均视为空闲；平台 `withFileLock`（overlay `atomic-write/src/index.ts:113-128,151-179`）对不可读/不完整记录会一直等待而不是接管。`stage`/`switch` 的检查都在锁外，存在“检查后被旧宿主写入/抢占”的 TOCTOU；本次未构造多进程时序复现，建议迁移与旧宿主使用同一 `<home>/home.lock` 协议并保守判忙。
2. **`VaultDisk.ensureSafeParents` 的父路径竞争**：检查与 `writeFileAtomic` 创建之间没有 OS 级防符号链接替换（TOCTOU），本机恶意进程可在窗口内将父目录换成 junction 指向根外；常规并发编辑器不会这样做，属本机安全加固项，待按威胁模型确认。
3. **home-paths backupRoot 未 canonicalize**（`platform/home-paths.ts:236-245` 与 `assertRootProtections:188-208`）：`backupRoot=join(dshHome,'evolution-migration-backup')` 未像 home/stage/legacy/migration 那样走 `canonicalizeLenient`，若该路径是指向 skills.root 的 junction，保护比较可能被绕过（`migrationRoot/stageRoot` 等已 canonical）。旧迁移备份路径当前 runtime 使用少，实际风险待确认。
4. **`Vault.commit` 请求/对象操作与 pruneHistory 的锁边界**：`Vault.putBlob/recordRead` 不在 home 锁内（`vault.ts:113-125`），若未来启用 `pruneHistory`，与 `putBlob` 后的 >60s 停顿/并发可能 GC 正在准备提交的 blob（当前 prune 未接线，故未定级）。

## 已核实未发现明显问题的点

- `VaultDb.open` 对非空库校验 `application_id`/`user_version`/必需表，空只读库不建 schema；`Vault.verifyV1Vault` 以 `readOnly:true, autoReconcile:false, reconcileOnCommit:false` 打开，现有测试确认不写 `state.db`/不创建缺失文件。
- `Vault.commit`/`approveProposalAtomic`/`appendEvents` 的 SQLite 事务包裹、唯一索引、CAS `base===head` 在 home 锁内复核有效；`withFileLock` 的坏锁接管/超时→`HOME_BUSY` 映射经平台测试验证；WAL 快照并发读测试通过。
- `VaultDisk.ensureSafeParents` 对已存在的中间祖先为文件/符号链接时会 hold 后再写；`diskPath` 使用已校验逻辑路径，未发现普通 `..`/绝对路径穿越（Windows 特殊名缺口见 P2-3）。
- `authorizer.checkProbeChanges` 对模型/job 的旧 blob 读证据、bundled/hubInstalled 保护、路径/size/文档/threat/内存预算与保护矩阵主路径覆盖较完整（例外：`skipEvidence` 在 legacy handler/批准路径按设计放宽；持久证据问题见 P2-2）。
- 迁移 `verifyDirManifest` 对 manifest 路径穿越/重复/额外文件/篡改 sha 的校验、`rollback` 的 receipt 与 `switch-receipt.json` 逐字段比较及 memory manifest 校验按现有负例测试通过。
- `parseLogicalPath` 的常规命名空间/保留 marker/长度/控制字符/反斜杠检查、`applyChanges` 的 move 目标已存在拒绝与 `mode` 范围校验正常；`VaultRunService` 正常路径的 single-flight/heartbeat/finish 状态机测试通过（跨 Job kind 交互缺口见 P1-6）。
- `diagnosis/quality.ts` 六因子/反馈公式、`skill-measure.ts` 的 citation/orphan/stale 探测与 `merge-scan.ts` 的阈值/排序/排除语义（archived 不入发现、protected/pinned 在 admission 排除）与文档/现有测试一致；未发现除 O(n²) 性能外的确定功能错误。
- 现有定向测试 `tests/{vault,change,migrate,platform/home-paths,platform/lock}` 57/57 通过；本报告的 P1/P2 探针均在临时目录独立运行，未改源码。
