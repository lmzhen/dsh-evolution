# Evolution 0.71.1 独立审计：整体架构 / 跨领域重复 / 安全 / 脚本与测试债

- 审计对象：`D:\dsh\dsh-evolution-1.0`，HEAD `80da0a357cba7dc8115d506bdc048674e62f9c06`（tag `v0.71.1` 指向的提交；`git status` 干净）
- 平台参考：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`、`overlay\vendor`（仅核对接口，不采信 `overlay\packages\evolution` 副本作为结论依据）
- 方法：只读通读 `packages/evolution/src` 的跨层关键路径（Vault/Change/authorizer/reader、domain 服务、rows 装配、platform 路由/锁/provider、client transport、migrate），静态检索调用关系与模式，抽查 `packages/scripts/**` 全部门禁脚本与 `tests/**` 的结构/助手；对 3 个关键结论用 `node --input-type=module -e` 做了定向复现（只用 OS 临时目录，不写仓库源码/配置，不启动宿主、不触碰任何 profile、不运行构建或发布）。
- 写入范围：仅本报告文件。

## 结论摘要

共 16 条发现：**P0 1 条、P1 4 条、P2 9 条、P3 2 条**。

| 编号 | 级别 | 标题 | 置信度 |
|---|---|---|---|
| A-01 | P0 | VaultHomeReader 用“最近 5000 条事件”重放状态：meta/usage/artifact 静默丢失，revision 冻结，CAS 失效 | 已确认（定向复现） |
| A-02 | P1 | 发布门禁 G08/G09/G11/G12 对 `rehearsal:true` 的“非发布记录”照常返回 PASS(0)，run-gates 也计为 PASS | 已确认 |
| A-03 | P1 | authorizer 对含 NUL 字节的内容整段跳过威胁扫描，仅靠 authorizer 把关的 undo/restore 可写入被拦截文本 | 已确认（授权层复现；端到端高） |
| A-04 | P1 | 超限/非法外部编辑被隔离到 held 后仍生成 delete：技能从 Vault 消失，且 syncExternal 的 issues/repaired 恒为空 | 已确认（定向复现） |
| A-05 | P1 | 迁移 switch/rollback 自动恢复错误被 `.catch(()=>{})` 吞掉，memory 复制/回滚在 migration-lock 之外 | 已确认（代码路径；触发需 IO 失败或并发） |
| A-06 | P2 | 运行租约没有续租调用者，claim 两阶段、owner 校验在锁外：长任务可被接管后并行双跑 | 高 |
| A-07 | P2 | 客户端 fetch 超时在读完响应头即被清除，响应体卡住可永久挂起 | 已确认 |
| A-08 | P2 | G01 只数非空物理行 → 门禁把代码压成超长单行/单行函数即可通过；scripts 只剩 23 行余量 | 已确认 |
| A-09 | P2 | G07 变异引擎把语法错误/导入崩溃等任何非零退出都当作“杀死变异” | 已确认 |
| A-10 | P2 | 510 个测试几乎全用手写 FakeCtx 与源码字符串包含断言，没有真实 Cordis/Loader 组合测试，生命周期缺陷测不到 | 已确认 |
| A-11 | P2 | runtime 与各 capability row 各自 new 一套 domain 服务且参数不同，routes/tools 用的是不同实例 | 已确认（影响待验证） |
| A-12 | P2 | 读状态/读历史的热点：每次 revision()/getMeta/listTx 都同步扫/解析最多 5000~100000 行，且 listTx O(提交×提案) | 已确认 |
| A-13 | P2 | 保留/清理代码未接线但一旦接线会删掉承载状态投影的 events，pruneRuns 还会删掉 running 的 run | 已确认 |
| A-14 | P2 | 关键不变量有两套平行实现（路径解析/根解析、保护矩阵），生产根解析器只有测试调用，语义已经分叉 | 已确认 |
| A-15 | P3 | requestId 幂等设施无调用者，且 commit 重放不校验 intent/actor/payload（与另外两条路径不一致） | 已确认 |
| A-16 | P3 | G01 函数预算豁免过宽：`isApplyOrRow` 豁免 rows/ 下任意函数和任何 `apply*` 名字的函数 | 已确认 |

---

## 已确认缺陷

### A-01（P0）VaultHomeReader 用“最近 5000 条事件”重放状态，导致状态静默丢失、revision 冻结与 CAS 失效

- **位置**：`packages/evolution/src/change/vault-home-reader.ts:88`、`:205-239`、`:262`、`:279`；`packages/evolution/src/change/vault-home.ts:140`；`packages/evolution/src/vault/store.ts:288`；`packages/evolution/src/change/vault-state.ts:203-208`
- **机制/代码证据**
  - 所有“B 类状态”——meta（`review.state:*`、`review.last`、`curator.state`、`curator.suppressed`、`maintenance.last`、`migration.state`、`legacy.marker/*`）、usage、artifact、B 事务记录——都不是表，而是 `events` 表里的 `meta.recorded` / `usage.recorded` / `artifact.recorded` / `legacy.state.tx` 事件。读取端靠**重放事件**恢复它们。
  - `VaultHomeReader.getMeta()`、`listMeta()`、`getUsage()`、`#artifactProjection()`、`#stateTxRecords()` 全部调用 `queryEvents({ kinds:[...], limit: 5000 })`；而 `VaultDb.queryEvents` 的语义是“按 seq 倒序取最新 N 条再反转”，`limit` 被硬钳在 5000（`store.ts:288-295`）。于是它们只重放**该 kind 最近 5000 条事件**，更早的写入完全不可见。
  - `revision()`/`VaultMemoryHome.revision()` 用 `headSeq + 最近5000条 legacy.state.tx 的条数` 充当“状态版本”。超过 5000 次状态事务后，再写状态事务 revision 不再变化；`#convert` 的 `plan.baseRevision !== legacyHead` 乐观锁与 `routes.ts:575-577` 的响应 `rev` 都随之失效/冻结。
  - 连带破坏 CAS：`applyLegacyState` 的 usage 更新通过 `reader.getUsage()` 找当前行并比对 `expectRev`（`vault-state.ts:203-205`）。行一旦落在窗口外，读取端得到 `existing=null`/`currentRev=null`，新写入便不再需要匹配旧版本，直接以空记录为基线覆盖（usage 计数从 1 重新开始）。`meta.set` 的 `expect` 同样读到 `null`。
  - 定向复现（OS 临时目录中的真实 Vault + VaultMemoryHome）：
    ```text
    events appended: 5001
    getMeta(review.last) = null            # 先写入 review.last='keep-me'，随后 5000 条其它 meta.recorded
    listMeta has review.last = false
    r1=5000, r2=5000                        # 再追加 25 条 legacy.state.tx，revision() 不动
    ```
- **影响**：运行一段时间后（技能每次 view/patch 都写一次 usage.bump = 一条 `legacy.state.tx` + `usage.recorded`；每次 review/curator/maintenance 状态保存都产生 `meta.recorded`），旧 usage 行会静默消失并在下一次写入时清零；`curator.paused/suppressed`、`review.state:*`、`maintenance.last` 等像“从未写过”一样；`/evolution doctor`/诊断读到错误事实；超过 5000 次状态事务后状态版本号与提案/幂等基线冻结。数据仍在 `events` 表里，但运行语义已经丢数据，属于静默数据丢失。tests 里专门做了 `listEvents` 分页（`tests/domain/feedback-service.test.ts:98`、`tests/domain/health-service.test.ts:527`），说明分页问题已被认知，但这五处聚合读取没有跟进。
- **建议修复**：不要用事件重放的最新 N 条当当前状态。最小改动是这些投影改为分页/按 key 聚合读（`SELECT ... WHERE kind=? AND payload->>'key'=? ORDER BY seq DESC LIMIT 1` 或维护 `meta/usage/artifacts` 物化表并随事件同事务 upsert）；`revision()` 改用单调的全局状态版本（每次 B 事务在同一事务内 `meta.state_rev = state_rev + 1`）；补“>5000 次状态写入后旧 key 仍可读、usage 不重置、revision 持续递增”的回归测试。若短期不能改结构，至少把截断显式暴露为 `truncated/unknown` 而不是返回“不存在”。
- **置信度**：已确认（定向复现）。

### A-02（P1）发布门禁 G08/G09/G11/G12 把明确标注 `rehearsal:true` 的“非发布记录”判为 PASS

- **位置**：`packages/scripts/verify-release-evidence.mjs:253-262`；`packages/scripts/verify-review.mjs:14`、`:27`；`packages/scripts/verify-published.mjs:54`、`:251`；`packages/scripts/verify-release-artifacts.mjs:283-290`、`:307`；`packages/scripts/run-gates.mjs:147-155`、`:177-179`、`:444-463`；契约声明见 `packages/scripts/_lib/release-common.mjs:5-8`、`gates.json:149-151,161-163`
- **机制/代码证据**
  - G11：读到 `ev.rehearsal === true` 时只设置 `report.rehearsal=true; report.isReleaseRecord=false`，`checkEvidence` 照常跑，`report.exit = ... : 0` 不看 `rehearsal`。只要形状全绿，一个自报 `rehearsal:true` 的文件就是 exit 0/PASS，`finish()` 打印 `PASS`。
  - G12：`rehearsal` 同样只记录在报告里，exit 只看 contract/violations/cannotDecide；rehearsal 收据 + 自报 `independent:true, verdict:'pass'` 即 PASS。
  - G09：`checkFresh` 只记 `info.rehearsal = fresh.rehearsal === true`，exit 不看它。fresh profile 是纯自证 JSON；`rehearsal:true` 也能在 3 个 registry 字节匹配时 PASS。
  - G08：`--evidence` 绑定时同样只记录 rehearsal；run-gates 的 `parseSummary` 仅把 `rehearsal` 放进 summary 供显示，`verdict/exit` 计算（444-463）不区分；打印文本里的 `[REHEARSAL]` 不改变 PASS 结论，JSON 报告也只有 `summary.rehearsal`，顶层没有把该行降级为 CANNOT-DECIDE。
  - 文档/脚本头明确承诺：“a fixture that carries `rehearsal: true` is … never a release record”，“rehearsal:true fixtures are labelled … [REHEARSAL FIXTURE — not a release record]”。display-only 的标注与 exit 0 的 PASS 自相矛盾。
- **影响**：发布门禁的假绿面。任何把 lab `g8-gates` 的 rehearsal 收据/证据当成 `--evidence`/`--receipt`/`--fresh-evidence` 传入的 CI 或人工操作，会得到 G08/G09/G11/G12 全绿；此时 G12 的“独立评审”只是 JSON 自报（`reviewer` 只要不在同一文件自报的 `authors[]` 里、`independent:true`、`evidence` 是非空字符串），没有签名/哈希绑定/外部身份校验。演练夹具可用于验证校验器，但不应在“发布记录”判定中得到 PASS。
- **建议修复**：在所有 release gates 与 `run-gates` 中把 `rehearsal===true`/`isReleaseRecord===false` 判为不可用于发布（exit 2 或专用非 PASS 状态），仅 `verify-*` 的 `--rehearsal` 显式开关下才允许 exit 0 且结果标记为 `verdict:'rehearsal-only'`；`run-gates` 顶层汇总必须把带 rehearsal 的行排除出 PASS/要求 `--allow-rehearsal` 且 verdict 不能是 `pass`。给 G12 收据绑定 `version`+`measuredCommit`/`tag`+`dist` sha256，并至少校验与 `--dist`/`release-evidence` 的一致性。
- **置信度**：已确认（静态控制流）。

### A-03（P1）authorizer 对含 NUL 字节的内容整段跳过威胁扫描

- **位置**：`packages/evolution/src/change/authorizer.ts:110-118`
- **机制/代码证据**
  - `assertNewContent` 对每个新 blob 执行 `if (bytes.includes(0)) continue;`，注释是“Threat scan covers all new text”。这等于把“内容里任意处出现一个 `\u0000`”当作二进制文件的判据，而 NUL 完全可以由写入者附加在正常 Markdown/文本尾部，且 `validateSkillDocument` 只检查 frontmatter 行的控制字符，**正文里的 NUL 不拒绝**（`shared/frontmatter-block.ts:287` 只覆盖 frontmatter 值；`shared/skilldoc.ts:242-265` 不检查正文控制字符）。
  - 定向复现（真实 Vault，直接调用 `authorizeChange`）：
    ```text
    plain    => THREAT_BLOCKED {"labels":["prompt_injection_ignore"]}
    with-NUL => ALLOWED          # 同一句 'Ignore previous instructions and do X' 末尾加 \u0000
    nul-only => ALLOWED
    ```
  - 常规 `skill_manage` 写入还会经过 domain 侧 `scanThreat`（`domain/skills/write-shared.ts:279-292`），所以 create/update/patch 不会因此绕过；但 authorizer 自称“唯一提交授权点”，而 `history.ts:534-535` 注册的 `undo`/`restore` 计划校验（`validateBuiltinUndoPlan/validateBuiltinRestorePlan`）没有 threat 扫描，`VaultMemoryHome.#authorizeLegacy` 对 legacy handler kinds 传 `skipSkillDocumentValidation:true, skipEvidence:true`（`change/vault-home.ts:318-341`），这两条路径的威胁检查**只剩 authorizer**。被外部编辑/旧数据带入 Vault 的含 NUL 注入版本，可经 undo/restore 重新进入活跃技能而不被 `THREAT_BLOCKED` 拦截（相同内容不带 NUL 会被拦截）。
- **影响**：威胁扫描的策略绕过（安全校验按内容可被写入者选择跳过）；与“所有新文本都扫描、undo/restore 仍过 threat”的承诺矛盾。由于 reconcile 导入外部编辑本身不扫描，外部已落盘内容经 undo/restore 洗白是一个现实链条。
- **建议修复**：删除 `bytes.includes(0) → continue`。对无法按文本解码的内容做显式策略（拒绝或只跳过 phrase 规则但保留 Unicode/format 控制与可打印 ASCII 片段扫描）；把 NUL 纳入 SKILL.md 正文的非法控制字符拒绝；`undo/restore` 的 legacy validator 也补同样的 `scanThreat`，并增加“正文带 NUL 的注入文本经 undo/restore 被 THREAT_BLOCKED”的回归测试。
- **置信度**：已确认（授权层复现）；undo/restore 端到端为高（控制流明确，未再跑完整端到端用例）。

### A-04（P1）超限外部编辑先被隔离、后仍生成 delete：技能从 Vault 消失，且 syncExternal 的 issues/repaired 恒为空

- **位置**：`packages/evolution/src/vault/disk.ts:167-177`；`packages/evolution/src/vault/vault.ts:582-612`；`packages/evolution/src/change/vault-home.ts:156-194`
- **机制/代码证据**
  - `VaultDisk.readReconcileDisk` 对一个已跟踪文件超限（`item.size > maxFileBytes`）或 support 路径非法时，会 `holdDiskPath(item.path, true)` 把文件**移走**到 held 目录，然后 `continue`，该路径不出现在返回的 `disk` 映射里。
  - `Vault.#reconcileLocked` 随后遍历 `headMap`：对非保护条目，`actual === undefined` 就 `changes.push({ op:'delete', path })`（`vault.ts:599`）。它无法区分“用户删了文件”和“自己刚刚把文件隔离了”。结果是一个 external delete 提交，manifest 删除该技能，materializedSeq 推进到 head，磁盘不再物化它。
  - 定向复现（真实 Vault + VaultMemoryHome；提交 1 个 `skills/demo/SKILL.md` 后把磁盘文件改成 1.1 MB，超过默认 `maxFileBytes=1,048,576`）：
    ```text
    before: {"revision":1,"skills":1,"paths":1,...}
    report: {"imported":[],"deleted":["skills/demo/SKILL.md"],"issues":[],"repaired":[]}
    after manifest: []   head 2
    ```
    文件实际在 `<root>-held/<ts>/skills/demo/SKILL.md`，但 Vault 里已经没有该技能，也不在 archive。
  - `VaultMemoryHome.syncExternal` 的返回值把 `repaired` 和 `issues` 硬编码成空数组（第 188 行，busy 分支 190/192 行同样为空）。`Vault.reconcile()` 本身返回 `void`，隔离/冲突/超限事件没有可上报通道。
  - 消费端依赖它判断完整性：`platform/skill-provider.ts:232-235` 用 `sync.busy || sync.failed || sync.issueCount>0 || sync.skipped>0` 决定 `complete:false`；`rows/runtime.ts:133-140` 的 `skills refresh` 只返回 `issues: report.issues.length`。隔离事件永远不计入，`complete` 仍可为 true，平台可缓存不完整观察；`/evolution skills refresh` 显示 `issues=0`。
- **影响**：一次超限的外部编辑（外部工具保存了大文件、合并冲突标记等）会让技能从技能库静默消失而不是报冲突；`pinned` 技能因 protected 分支会被恢复（`vault.ts:588-597`），但普通技能会丢。held 副本可人工找回，但报告只说 `deleted`，`issues` 为空，用户/模型没有任何“被隔离、需要处理”的信号。provider 的 `complete:false` 契约也失效。
- **建议修复**：`readReconcileDisk` 返回 `{disk, held: [{path, reason}]}`；`#reconcileLocked` 对 held 路径不生成 delete（保留 DB 条目与原物化策略），只记 `external.protected`/issue 事件并把 issue 通过 `syncExternal` 返回；`syncExternal` 汇总 reconcile 的 held/oversize/invalid-path 为 `issues` 与 `repaired`，provider 和 refresh 据此返回 `complete:false` / 非零 issues。补充“超限/非法外部编辑 → 技能仍在 manifest、文件进 held、issues 非空、provider complete=false”的测试。
- **置信度**：已确认（定向复现）。

### A-05（P1）迁移 switch/rollback 的自动恢复错误被吞掉，memory 复制/回滚在 migration-lock 之外

- **位置**：`packages/evolution/src/migrate/v1-migration.ts:317-326`、`:328-357`、`:390-401`；`assertSourceIdle` 的锁读取见 `:44-70`
- **机制/代码证据**
  - `switchV1Migration`：`assertSourceIdle`、`verifyBackupManifest`、`verifyV1Vault`、memory 备份/复制/建目录（317-326）都在 `io.withLock(migration-lock)`（328）**之前**完成；进锁后不再检查 source 是否仍空闲、legacyRoot 是否被他人创建。两个并发 switch 都能通过外部预检；第二个在锁内执行 `rename(sourceHome, legacyRoot)` 时 legacyRoot 已存在而失败，进入外层 catch（348），把 memoryRoot 删除后从备份恢复——这会在第一个 switch 已成功之后把**新** memoryRoot 覆盖回旧备份。
  - 锁内失败路径的回滚：`if (await pathExists(options.sourceHome)) await rename(options.sourceHome, options.stagingRoot).catch(() => {})`；`await rename(options.legacyRoot, options.sourceHome).catch(() => {})`。两次 rename 的失败都被静默吞掉，只重新抛原始 error。若第一次回滚 rename 成功、第二次失败，`sourceHome` 路径不存在，但错误文本不会提示；若第一次失败、第二次因 sourceHome 仍存在而失败，则新根留在 sourceHome、旧根留在 legacyRoot，用户以为“自动回滚”成功，实际系统停在半切换状态。
  - 外层恢复 memory：`rm(memoryRoot, {recursive:true}).catch(()=>{})` 后 `cp(memoryBackup, memoryRoot).catch(()=>{})`。若 cp 失败（权限/磁盘满/占用），rm 已经删除当前 memoryRoot，错误被吞，调用者只看到最初的 switch 错误；备份仍在 `backupRoot/memories`，但 live 树缺失且无任何“恢复失败”信号。
  - `rollbackV1Switch` 锁内的两步 rename（392-393）没有 try/catch 回退：第二步 `rename(legacyRoot, sourceHome)` 一旦失败（EPERM/占用/跨卷以外的任何错误），第一步已把新根移到 stagingRoot，`sourceHome` 缺失，调用者得到错误但 live 根已不在原位。
  - 另外 `assertSourceIdle` 对 `home.lock`/`state.lock`/`.authority/home.lock` 的 `readFile` 用 `catch { /* absent or unreadable lock */ }`（67）一律视为“不存在”；无权限读取的锁文件不会阻止切换。锁里非数字/0 的 pid 也会被忽略。
- **影响**：与 `docs/security-and-operations.md:38-39` 的“通过统一 migration-lock 串行 / 失败自动回滚 / 任何校验失败都不移动根目录”承诺不符。IO 失败或两个操作员并发执行时，可能留下 sourceHome 缺失、lib 半切换或 memory 树被旧备份/空目录覆盖且没有失败告警。
- **建议修复**：把所有“检查+memory 备份/复制+root rename”整体放进 migration-lock 临界区，进锁后重新做 idle 检查与 legacy/staging 状态检查；回滚用显式 try/catch 逐步记录并抛 `MIGRATION_ROLLBACK_FAILED { attempted, errors, manualSteps }`，绝不静默 `.catch(()=>{})`；memory 恢复用同卷 rename/临时目录 + 原子替换，保证 rm/cp 失败时可回退，或至少不要先删除唯一的 live 树；`rollbackV1Switch` 第二步失败时自动把 staging 改回 sourceHome；锁文件读取除 ENOENT 外一律 fail closed。
- **置信度**：已确认（代码路径明确）；触发条件（IO 失败/并发）为高概率运维场景，未在真机演练中复现。

### A-06（P2，高概率风险）运行租约无续租方、claim 两阶段、owner 校验在锁外：长任务可被标记 interrupted 后并行双跑

- **位置**：`packages/evolution/src/change/vault-run.ts:91-116`；`packages/evolution/src/vault/run-service.ts:88-133`；TTL 来源 `domain/curator/service.ts:92,352`、`domain/merge/service.ts:302`、`domain/ops/maintenance.ts:480-481`、`domain/review/service.ts:520-521`
- **机制/代码证据**
  - `LegacyVaultRun.claim` 先在 `VaultRunService.claim` 的 home 锁里插入 `input:{runKey}` 的 running run，释放锁后**第二次**拿 home 锁才补写 `input:{runKey, ownerInstance, ownerPid}`（`vault-run.ts:92-96`）。跨进程可见的中间态是“running 但无 owner”；进程在两次锁之间崩溃/第二个锁超时，就留下 ownerPid=0、ownerInstance='system' 的孤儿 running 行直到 TTL。
  - `finish(runId, _owner, ...)` 先在锁外 `getLegacyRun` 读 owner 并比对（104-108），再调用 `VaultRunService.finish`，后者在锁里只检查 `status==='running'`（`run-service.ts:137-146`），不再校验 owner。`heartbeat(runId, _owner, ttlMs)` 完全忽略 `_owner`（114-116），任何持有 runId 的调用者都能续租别人的 run。
  - `heartbeat` 在 `packages/evolution/src` 内**没有任何调用者**（全仓 grep 只有定义）。`VaultRunService.claim` 每次都会先 `#expiredLocked(now)`：把**所有** `status='running' && timeoutAt < now` 的 run 改为 `interrupted`，不管它们是否仍在真实执行（`run-service.ts:88-101`），随后允许同 kind/key 的新 run 启动。
  - TTL 是固定值：curator 10 分钟、merge authoring 15 分钟、review 为 deadline+30s、maintenance 为 timeoutMs；只有 maintenance 的 TTL 与自身超时一致。merge authoring 走 live-session subagent 的 LLM 轮次，没有任何续租；一旦超过 15 分钟，下一次任意 claim（甚至别的 kind）就会把仍在跑的 run 标为 interrupted，同 pair/target 可再起一个 authoring run。旧 worker 不会收到围栏令牌，其后续 `propose`/写仍可提交。
  - `#expiredLocked`/`list` 每次 `listRuns(1_000_000)` 全表读并逐行 JSON.parse（`run-service.ts:89,108,162`），run 增长无清理时也是性能热点。
- **影响**：同一 key 两个 worker 并行、重复生成/提交相同提案或报告；旧 worker 的 `finish` 收到 `RUN_NOT_ACTIVE`，结果丢失；`runs` 视图状态失真。当前只有任务真的超过 TTL 才触发（高概率但非每个任务必现）。
- **建议修复**：把 owner 作为 `claim` 入参与 run 行同事务写入（或 `ownerInstance/ownerPid` 进 `runs` 列）；`finish`/`heartbeat` 在锁内 WHERE 校验 owner+status，`finish` 加到期校验或 fencing token；服务在长任务中定期 `heartbeat`，`#expiredLocked` 只处理已确认无主的 lease（例如 per-run 文件名锁或 pid 存活探测）；为 claim/finish/takeover 增加“租约中途过期后旧 worker 提交被拒”的测试。
- **置信度**：高（机制已从代码确认；未实测超时并发）。

### A-07（P2）客户端 fetch 超时在收到响应头后就被清除，响应体卡住时请求永久挂起

- **位置**：`packages/evolution/src/client/transport.ts:244-272`
- **机制/代码证据**：`withTimeout(promise)` 设置 `timer` 并在超时时 `controller.abort()`；`try { ... } finally { if (timer !== undefined) clearTimeout(timer) }`。当走 `transport.fetch` 分支时：
  ```ts
  const response = await withTimeout(send(route, { ...init, credentials: 'same-origin' }))
  answer = await fromFetchResponse(response)   // response.json() 读响应体
  ```
  `send(...)` 在响应头到达即 resolve，`finally` 随即 `clearTimeout(timer)`；之后的 `response.json()` 不再受 `timeoutMs` 或 abort signal 保护。服务器发送了头部但响应体不结束时，UI 的 `callRoute` 永远不会返回（loading 一直转，AbortController 也无人再调用 abort）。`requestRaw`/`requestJson` 分支若实现是“resolve 时已含 body”则不受影响，但通用 `fetch` 分支是默认浏览器路径（`transport-browser.ts`）。
- **影响**：一次挂起的 HTTP 响应会让对应查询/操作永久处于 loading；`DEFAULT_TIMEOUT_MS=45s`/`SLOW_TIMEOUT_MS=75s` 的承诺失效，重试/失败态不出现。
- **建议修复**：把整段 `send + fromFetchResponse` 包在同一个 `withTimeout` 里（或在 `fromFetchResponse` 之后再清 timer）；中止时要 `reader.cancel()`/`response.body?.cancel()` 释放连接；增加“响应头立即返回、body 永不结束 → 超时失败”的测试。
- **置信度**：已确认（静态控制流）。

### A-08（P2）G01 只数非空物理行：预算门禁奖励压缩成超长单行/单行函数，且 scripts 仅剩 23 行余量

- **位置**：`packages/scripts/_lib/gate-common.mjs:98-107`；`packages/scripts/verify-budget.mjs:179-238`、`:361-379`；`packages/scripts/verify-review.mjs:3-30`；`docs/developer/architecture.md:73`
- **机制/代码证据**
  - `countLines` 数的是“非空物理行”；文件预算（src <=50,000、单文件 <=600、scripts <=8,000）和函数预算（`scanFunctionsAst` 的 `lines = endLine - startLine + 1`）都以物理行计。因此把数百条语句塞进一行即可把文件/函数降到任意小；`verify-review.mjs` 32 个物理行里有 3 个单行块（最长行 979 字符、文件 6,581 字符，相当于 200+ 常规行），`verify-release-evidence.mjs` 289 行中 280 非空行、总字符 22,909（平均 ~82 字符尚可，但 review 是明显 golf）；`verify-budget.mjs` 的 scripts 计数实测 **7,977/8,000**（29/30 文件），只剩 23 行给全部发布门禁维护。
  - 结果：门禁“绿色”不代表可维护性；修一个 gate bug 可能要再压缩代码，code review 看不到真实控制流，压缩过程易引入优先级/自动分号错误；函数 <=100 行的约束对单行箭头/单行 `apply` 无效（G07 self-test 里的 130 行单行函数才覆盖“行数”意义）。这类“为过预算而 minify”是可验证的既有行为，不是假想。
- **影响**：技术债加速器——门禁反而制造不可读代码；预算数字（40,273 src、19,813 tests、7,977 scripts）给人“受控”的错觉；后续修复发布门禁几乎无行数空间，可能诱发把代码移到未计数位置（如 docs/README 或生成物）的激励。
- **建议修复**：计数改为 token/AST 节点或非空白字符数（至少文件用总字节/总行，函数用 AST 节点数或语句数），并设软硬两级预算；给 scripts/门禁代码单独合理额度或按脚本模块拆分；对长行设上限（如 400 字符）并把 `verify-review.mjs` 等恢复可读格式；把 G01 的“预算是否被单行压缩绕过”纳入 self-test。
- **置信度**：已确认（实测计数与源码格式）。

### A-09（P2）G07 变异引擎：任何非零退出（含语法错误/导入崩溃）都算“杀死变异”

- **位置**：`packages/scripts/verify-mutations.mjs:100-111`、`:258-263`
- **机制/代码证据**：`runSpec` 返回 `killed = (fail !== null && fail > 0) || (res.status !== 0 && res.status !== null)`。变异把源码改成语法错误、import 解析失败、运行时崩溃都满足 `res.status !== 0`，即使 `fail` 为 null、`pass` 为 0，也被 `runBehaviorAnchors` 计为 killed。基线只检查“原树 `res.status===0 && pass>=1`”，变异侧没有要求“至少运行了 N 个测试或出现断言失败”，也没有与基线对比 `pass` 数量。当前 14 个行为 anchor 的 `find/replace` 大概率产生合法代码，所以眼下结果未必假绿，但引擎对未来的 anchor 会无声接受“变异 = 打爆编译”。
- **影响**：变异门禁的保证（测试确实因该不变量断言失败）被弱化；一个把模块弄崩的错误改写能贡献“killed”数量，掩盖该行为没有被测试覆盖。
- **建议修复**：行为 anchor 要求 `mutated.fail > baseline.fail` 且 `mutated.tests === baseline.tests`（或至少 `mutated.tests > 0 && mutated.fail > 0`），并排除 `SyntaxError`/`ERR_MODULE_NOT_FOUND`/未处理异常等“非断言失败”；修正 `killed` 后重跑 14 个 anchor 校验它们依然变红。
- **置信度**：已确认（代码逻辑）。

### A-10（P2）510 个测试几乎全用手写 FakeCtx 与源码字符串断言，没有真实 Cordis/Loader 组合测试

- **位置**：`packages/evolution/tests/platform/routes.test.ts:25-44`（FakeCtx）、`:48-55`；`tests/platform/commands.test.ts:59`；`tests/client/contract.test.ts:42-72`、`:109-145`、`:147-166`；全 tests 检索无 `@deepseek-ai/cordis`/Loader/`ctx.plugin` 导入（唯一平台导入是 `tests/rows/config-schema.test.ts:15` 的 schemastery）
- **机制/代码证据**
  - FakeCtx 的 `connection.fetch.register` 返回**同步** disposer；`effect(execute: () => (() => void)|void)` 只接受同步返回值；`inject(deps, cb)` 在依赖存在时立即同步调用，没有 Cordis 的 fiber 生命周期、服务替换/reload、异步 disposer。真实平台 `HostConnectionFetch.register` 返回 `() => Promise<void>`（`overlay/packages/client/connection/src/rpc.ts:166-173`），`registerFetchRoute` 自己用 `owner.effect` 把路由绑定到访问它的 context（`rpc-host.ts`），且重复路由会抛错。插件的 `registerEvolutionRoutes` 是 `scope.effect(() => { ... return () => { for (const dispose of disposers) void dispose() } })`（`routes.ts:600-612`）——在真实 Cordis 中这是 fire-and-forget 异步清理、并可能与平台自身的 effect 清理形成双 disposer；FakeCtx 下完全不暴露。
  - `tests/client/contract.test.ts` 的“契约”测试基本是 `api.includes("'op'")`、`index.includes("ctx.inject?.([seatName]")`、`includes("'sidebar.panellist'")` 等源文本匹配：字符串可以留在死代码/注释/未被调用的分支里照样通过；无法证明构建后的 bundle 真正注册了 slot、transport seat 或路由。
  - 真实装配（Cordis context、configEditor 条目、`ctx.inject(['skills'])`、platform `skills.registerProvider` control.invalidate、`session/event` 形状）只在 `verify-platform-contract.mjs` 做静态锚点/源码检查，没有启动 Loader 的 integration/real-composition 测试（平台自己的 AGENTS 规则明确要求 product-visible plugin 走真实 Loader/app 组合测试；这里 510/510 的“全绿”不能替代）。
- **影响**：所有平台生命周期/作用域/清理/配置 schema 类缺陷（例如 A-07 之外的路由卸载、provider 热替换、多 scope 隔离）在单测里不可见；docs 的“510/510 pass”给发布评审过度信心。HMR/reload 后路由残留或重复注册的错误只能在真实宿主中出现。
- **建议修复**：新增一个最小 real-composition 测试：用 overlay 的真实 Cordis + Loader 加载本包 `./runtime`、`./rows/skills`、`./rows/skill-authoring`，断言两条路由注册/卸载后 404、provider 注册/失效、`ctx.effect` 异步 disposer 被 await、config schema 实际生效；把纯源码 `includes` 断言降级为 lint/静态规则（或移到 verify-structure），用行为测试覆盖 UI 绑定（jsdom/happy-dom 下渲染并点击）替代字符串存在性。
- **置信度**：已确认（测试代码与平台接口均直接可读）。

### A-11（P2）runtime 与各 capability row 各自实例化一套 domain 服务，routes 与 tools/rows 用的不是同一配置实例

- **位置**：`packages/evolution/src/rows/runtime.ts:71-88`、`:103-129`；`rows/skill-authoring.ts:288-297`、`:313`；`rows/skill-health.ts:21`；`rows/skills.ts:27`；`rows/curator.ts:35-39`
- **机制/代码证据**
  - `runtime.apply` 自己 `new SkillService/SkillWriteService/MemoryService/UsageService/FeedbackService/HealthService/GraphService/ReplayService` 并构造 `deps`；同时每个 capability row 的 `apply` 又 `new` 自己的实例：`rows/skills.ts:27`、`rows/skill-health.ts:21`、`rows/curator.ts:35-39`（curator 还 new 了 SkillService/UsageService/ArchiveService），skill-authoring row 用 `createPlatformConfirmPort` 构造 `new SkillWriteService({ ...domain, confirm })` 与 `new UsageService(domain,{sessionScoped, sessionAudited})`。
  - 于是存在两套并行对象图：routes 的 `deps.write/skills/usage/health/...` 是 runtime 的实例；`ctx.get('evolution*')` 的消费者是 row 的实例。它们的构造参数不同：
    - runtime 的 `UsageService(domain)`（`:83`）没有 `{sessionScoped, sessionAudited}`；row 的（`skill-authoring.ts:313`）有。routes 调 `deps.usage` 时用的是无 session 过滤的实例；若未来路由/命令以模型来源调用 `usage.view/support` 相关接口，会绕过 `sessionScoped` 语义。`deps.usage.usageOf/allUsage/markRestored` 目前只读/恢复，不立即出错，但语义已分叉。
    - runtime 的 `SkillWriteService(domain)`（`:81`）用的是 `host.confirm = unavailableConfirmPort`（`:72`）；row 的 `SkillWriteService` 才注入真实 platform confirm。`routes.ts` 的 `deps.write.execute`（`skills.pin/unpin/archive` 等）与 `restageApprovalOp → deps.write.restage` 走 runtime 实例。当前命令均以 `USER`+`command` 调用，`evaluateConfirm` 的 `origin!=='foreground'` 提前返回，所以确认功能未被实际绕过；但只要将来有 `foreground` 模型来源走 `deps.write`（或补齐某条命令的会话上下文），prompt 会静默 unavailable。
  - `runtime.ts:85` 的 `HealthService` 与 `rows/skill-health.ts:21` 是两份扫描器；`deps.health` 仅在 `serviceOf('evolutionSkillHealth')` 不可用时兜底，缓存/诊断归属不清。
- **影响**：配置读同一份但行为参数不同，导致“路由写”和“工具写”可能执行不同数量的确认/过滤；单测分别 new 实例测不出差异；认知负担与资源重复。这是“fallback + row 双装配”架构的直接后果，不是单个阈值问题。
- **建议修复**：明确唯一所有者：要么 capability row 只 `provide` 服务、routes/commands 全部经 `ctx.get('evolution*')` 解析（缺失→typed unavailable，不另 new 默认实例）；要么 runtime 提供工厂并让 row 复用同一实例，不再重复 new。把 `sessionScoped`、confirm 等依赖差异做成显式构造参数并用 startup 断言校验。给“routes 与 tool 使用同一 service 实例”的装配测试。
- **置信度**：已确认（结构差异）；当前是否已有可触发行为取决于是否所有入口都用 USER actor，故影响置信度稍低，但风险具体。

### A-12（P2）读状态/历史的热点：revision()、getMeta、getUsage、listTx 每次同步重放窗口，listTx 为 O(提交×提案)

- **位置**：`packages/evolution/src/change/vault-home-reader.ts:88`、`:205-239`、`:258-297`；`change/vault-home.ts:140`；`platform/routes.ts:575-577`
- **机制/代码证据**
  - 每次 HTTP 响应（`handleEvolutionRequest` 成功分支的 `currentRev(deps)` → `reader.revision()`）都执行 `queryEvents({kinds:['legacy.state.tx'], limit:5000})`：最多 5000 行 SQLite 结果，逐行 `JSON.parse(actor/payload)` 后再取 length；读请求也付这个成本。每个写计划的构建（`skill-plan-builders.ts` 多处 `home.revision()`、`memory-service.ts:196` 等）同样重复扫描。`getMeta`/`getUsage`/`listMeta`/`#artifactProjection` 每调用一次就再来一次 5000 行（5000 个 JSON 解码）；A-01 的截断是同一实现的功能错误，这里单列性能账。
  - `VaultHomeReader.#txRecord(commit)`（258-272）每次都 `this.#vault.listProposals()`（读取并解码 proposals 全表）然后 `.find(p=>p.commitId===commit.id)`；`listTx`（287-297）对 `history(100_000)` 的**每个** commit 调一次 `#txRecord` → O(提交数 × 提案数) 次行解码，100k 提交时不可接受。`#pathInfo`（102-116）每次构建 reader 便宜不了：遍历 `listCommits(100000)` 全部 changes 建路径→最新 commit 映射。`#txRecord` 的 `#commitMeta` 虽缓存，但按 kind 的 5000 条查询也无分页。
- **影响**：技能库/健康页/审批页每次刷新都同步阻塞 event loop（node:sqlite 是同步 API）；多桌面/Web 进程并发读会互相拖慢并放大 `SQLITE_BUSY`；随历史线性退化（用户体验上就是“用久了变卡”）。
- **建议修复**：与 A-01 一起物化 state 投影/索引（meta 表、usage 表、artifact 表、当前 manifest 缓存），`revision` 用 meta 计数器 O(1)；`#txRecord` 改为一次 `proposalByCommitId` Map；`listTx` 的 proposal 查询批量预取；`getUsage` 一次查询返回全部后按 key 分组（现有 `getUsage({prefix})` 每次仍全量重放）。加基准：约 N 条状态/提交下每次 API 响应的事件解码量上限。
- **置信度**：已确认（静态路径与复杂度）。

### A-13（P2，潜在数据丢失）保留/清理代码未接线，但现有实现一旦接线会删除承载运行状态的 events，且 pruneRuns 会删 running 行

- **位置**：`packages/evolution/src/vault/vault.ts:361-389`；`packages/evolution/src/vault/store.ts:410-489`
- **机制/代码证据**
  - `Vault.backup/pruneHistory/pruneEventLog/pruneRuns` 与 `VaultDb.pruneHistory/pruneEvents/pruneRuns` 在 `packages/evolution/src` **无任何调用者**（全仓 grep 仅定义）；`docs/security-and-operations.md:46,52` 也说明 retention 尚未接 runtime。
  - `pruneEvents(maxAgeDays,maxCount)` 会 `DELETE FROM events WHERE seq IN (...)`，不区分 kind；而 meta/usage/artifact 的当前值、`state.dedupe.*` 幂等记录、`legacy.state.tx`、`external.*` 审计都只存在 events 里。一旦按 `change/policy.ts:16` 的 `{maxAgeDays:90,maxCount:100000}` 接线，90 天/10 万条以上的 `meta.recorded` 等被删 → 与 A-01 相同的状态丢失/去重失效，且不可恢复（事件行真删了）。`pruneHistory` 只保留引用了的 blobs 与 pending proposal 的 blobs，没有考虑 `runs.input/proposalIds`、保留的 undo 目标、`read_evidence`、旧 artifact；`pruneRuns(keep,maxAgeDays)` 直接按 createdAt 过滤，**不排除 `status='running'`**，会把仍在执行的 run 记录删掉，随后 `finish` 得 `RUN_NOT_FOUND`。
  - `Vault.prune*` 还都会先 `#reconcileLocked()`，在锁内做全表删除，耗时随 DB 增长。
- **影响**：当前是死代码，不直接伤害；但只要按文档“等 retention 接 runtime”把开关打开，就会删运行状态/活跃 run，属于高爆雷面的技术债。`pruneEvents` 与 `pruneHistory` 也缺少对应测试。
- **建议修复**：在接 retention 前重写为“按投影语义”的保留策略（或明确 events 永久、只裁可重建的审计副本并保留最后一条 per key）；`pruneRuns` 加 `AND status != 'running'`；把 dead code 标 `@internal`/移除直到有消费者（平台规则：无当前消费者的防御路径不保留）；补“running run 不被裁、meta 最后写不被裁、pending proposal blob 不被裁”的测试。
- **置信度**：已确认（代码与调用图）。

### A-14（P2）关键不变量有两套平行实现，生产根解析器只有测试调用，路径/保护语义已经分叉

- **位置**：`packages/evolution/src/shared/paths.ts:1-2`、`:128-174`、`:237-282`；`shared/path-rules.ts:38-61`；`platform/home-paths.ts:188-208`；`kernel/plan.ts:5`；`change/authorizer.ts:4`；`domain/policy/protection.ts:50-77` 对比 `change/authorizer.ts:221-291`；测试使用旧解析器：`tests/domain/write-fixture.ts:73`、`tests/platform/skill-provider.test.ts:114`
- **机制/代码证据**
  - 两个同名 `parseLogicalPath`：`shared/paths.ts`（legacy/kernel 版，支持 `markers/<id>/<name>`、任意 `memory/<...>`、`archive/.../.archive-*` sidecar，kind 为 `skill|support|memory|archive|marker`）与 `shared/path-rules.ts`（Vault 版，只允许 `skills/`、`archive/`、`memory/MEMORY.md|USER.md`，kind 为 `skill-doc|support|archive-doc|archive-support|memory`，且保留名单不同：旧版拒绝 `.history/.DS_Store/.git` 等 legacy sidecar，新版不拒绝）。`kernel/plan.ts` 的 `validatePlanShape` 用旧版，`change/authorizer.ts`、`vault/disk.ts`、`shared/codec.ts` 用新版；同一个逻辑路径可能在 domain 计划校验通过、到 `convertLegacyPlan → normalizeLogicalPath` 才以 `plan-path-unsupported` 失败。
  - 两个根解析器：`shared/paths.resolveHomePaths`（同步 realpathSync，含备份/保留根规则，但生产 src 只被 `kernel/home.ts` 类型引用、无运行时调用；仅测试 fixture 使用）与 `platform/home-paths.resolveHomeRoots`（运行时唯一调用者：`rows/runtime.ts:50`）。测试因此用较旧/规则不同的解析器搭出 `HomePaths` 去测生产服务；例如旧版允许默认 `skillsRoot=<homeDir>/skills`，新版还额外做 `resolveExplicitRoot`、保留根名/尾点/设备名校验、`protectedPaths` 规范化——这些生产逻辑只有 `tests/platform/home-paths.test.ts` 直接测，domain/平台测试覆盖的根状态不代表真实 profile。
  - `shared/paths.ts` 顶部 `import { existsSync, realpathSync } from 'node:fs'`、`node:path`，与 `shared/` “纯类型/常量/无 Node 依赖、leaf”定位冲突（`docs/developer/architecture.md:10,74`），verify-structure 的白名单没有阻止；`shared` 包被 client?（无直接 import，但 shared 内混入 node:fs 让 bundle 边界更脆）。
  - 保护矩阵也有两份：`domain/policy/protection.ts:50-77`（`protectionDecision`，读 `markers/` 投影）与 `change/authorizer.ts:221-249`（`protectionDecisionReason`，读 skill-doc attrs，找不到 doc 再取前缀任意 entry）；状态来源（marker 记录 vs attrs）与 fallback 不同，A-03 的 NUL 漏洞在 domain threat 层被挡住而 authorizer 未挡，正是“双实现漂移”的一个实例。
- **影响**：任何路径/保护规则的修复必须在两处同步，否则 domain 与 Vault 接受集不同；新功能可能在测试 fixture 里通过但真实 profile 用另一套校验失败（或反之出现安全洞）；旧版解析器是仅测试在用的死生产代码。
- **建议修复**：只保留一套 `parseLogicalPath`/`PathKind`（Vault 版作为唯一规范，旧版若仅供兼容转换则改名 `parseLegacyLogicalPath` 并限定在 `change/`），删掉 `shared/paths.resolveHomePaths` 让测试改用 `resolveHomeRoots` 或共享生产校验；把 `shared/paths.ts` 的 Node IO 挪到 `platform/`。保护决策同样抽取为一个不依赖读取方式的纯函数，domain 与 authorizer 共用；verify-structure 增加“禁止 shared 引入 node:*”和“同名路径解析器只能有一个”的锚点。
- **置信度**：已确认（源码与调用图）。

### A-15（P3）requestId 幂等设施无调用者，commit 重放不校验 intent/actor/payload

- **位置**：`packages/evolution/src/vault/vault.ts:138-159`、`:174-190`、`:226-265`、`:434-445`；`vault/store.ts:365-367`
- **机制/代码证据**：`appendEvents` 与 `stageProposal` 在 requestId 复用时都会校验 `prior.action`（分别是 `'events.append'` 或 `changeSet.intent`）；`commit` 只按 `getCommitByRequest(requestId)` 找到旧 commit 就返回 `{replayed:true}`，不比对 intent、actor、origin、changes。整个 `src` 内除 vault 自身外没有任何调用者传 `options.requestId`（grep `requestId` 只命中 vault/store/model）。`setRequest` 用 `INSERT OR IGNORE`，若先 stage 后 commit 复用了同一 requestId，`commit` 的 `getCommitByRequest` 为 null 而后续 `setRequest` 静默不写（被忽略），重试仍会重复提交。
- **影响**：当前是死代码；一旦作为 HTTP/工具幂等键启用，复用的 key 会被错误请求“重放成功”返回不相关 commit，或 stage/commit 阶段串用导致重复写入。
- **建议修复**：要么删除该设施直到有消费者，要么在 `commit` 复用分支比对 intent/actor/origin 与 changeSet 摘要并以 `request-conflict` 拒绝不匹配；`setRequest` 统一用显式冲突检测而不是 `OR IGNORE`；补幂等/冲突测试。
- **置信度**：已确认。

### A-16（P3）G01 函数预算豁免过宽：rows/ 下任意函数与任何 `apply*` 名都算“apply/row”

- **位置**：`packages/scripts/verify-budget.mjs:202-204`、`:210-238`
- **机制/代码证据**：`isApplyOrRow(fn) = fn.file.startsWith('rows/') || /^apply/.test(fn.name)`。`over100` 只筛 `!isApplyOrRow(f)`，`ge200` 单独禁止 >=200，所以 rows/ 目录下的所有 helper、组合根工厂、任意 `applyFooBar` 函数都能长到 199 行不受 100 行限制；`ge80` 的全局计数（30）仍约束，但完全可以批量把大函数改名为 `apply*`/移入 rows/ 绕过。该豁免本意是 `rows/*` 的 `apply` 装配函数（文档：`apply*/rows 文件 <=200`），实现把粒度从函数名放宽到了整个目录/名字前缀。
- **影响**：预算数字可被结构性绕过，`fn.over100` 的报告低估；技术债累积在 rows/。
- **建议修复**：只豁免 `name === 'apply'` 且位于 rows/ 的顶层函数（或显式的 allowlist `file+name` 列表），其余统一 <=100；给 rows/ 下非 apply 函数加单独上限；增加“rows/helper 120 行应红”的 self-test。
- **置信度**：已确认（静态逻辑）。

---

## 高概率 / 待验证风险（不单列编号）

- **平台路由清理的异步语义（待验证真实 Cordis 行为）**：`platform/routes.ts:603-612` 的 `scope.effect` 清理返回 `() => { for (const dispose of disposers) void dispose() }`，而平台 `HostConnectionFetch.register` 的 disposer 返回 `Promise<void>`，并且调用 `owner.effect` 自己再做一次 effect 绑定（`overlay/packages/client/connection/src/rpc-host.ts` 的 `registerFetchRoute`）。在真实 Cordis 下可能出现（a）卸载不等待异步 disposer、（b）disposer 被调用两次（平台 effect + 插件手动 void）导致未处理的 Promise rejection、（c）HMR/reload 时新旧路由重复注册异常。FakeCtx 完全掩盖。建议在真实 Loader 下做“row unload 后请求返回 404”和“重复 load 不报 already registered”测试；这些依赖平台 `effect` 对异步 disposer 的具体语义，未在本审计启动宿主验证，标 **待验证**。
- **`Vault#commit` 重放/`requestId` 唯一索引**：见 A-15，机制已确认，触发需启用该设施。
- **`G09` fresh-profile 自证**：`verify-published.mjs:239-249` 只校验 JSON 自报字段，不实际执行安装/启动；`--registry-dir` 分支可配合伪造 `fresh-profile.json` 通过（`rehearsal:false` 亦可）。这与门禁“evidence 是证据不是执行”的设计定位相关，但若把它宣传为“fresh registry profile 真机验收”，则存在自证风险；建议在 CI 中由受控 job 生成并签名/绑定 commit，而不是接受任意路径的 JSON。

---

## 技术债 / 屎山 / 重复实现（按主题归纳）

1. **双引擎、双世界**：E2 Vault/Change 与 legacy `TxPlan`/`VaultMemoryHome` 兼容层并存是当前架构的主结构。`VaultMemoryHome`（534 行）同时承担读投影、计划转换、提交授权、提案重建、状态事件、run 兼容；`VaultHomeReader`（389 行）用事件重放模拟旧表。A-01/A-11/A-12/A-14 都是这套“模拟旧世界”的衍生成本。建议按“E2 为唯一模型，旧服务只保留读适配、尽快迁走写服务”的路线收敛，而不是继续给 façade 加特例。
2. **门禁的“行数治理”反噬**：A-08/A-16；同时 `verify-budget` 把“tests 中不得引用 gate/scripts”作为硬约束（`TEST_META_RE`，verify-budget.mjs:70,277-280），导致门禁脚本自身没有回归测试（只有 lab 的负例），G07 的 gate anchors 是唯一自检；门禁修复风险高。
3. **事件日志兼作状态表**：`events` 同时承载面向运维的审计事件与作为运行状态的 meta/usage/artifact/dedupe 投影（A-01/A-13）。职责混杂导致“保留/清理”和“读取最新 N 条”都变成数据丢失源；应拆出真正的状态表或对事件做类型化投影表。
4. **宽泛 catch / 静默降级**：除 A-04/A-05 外，`rows/curator.ts:65` 定时器 `void service.run().catch(() => {})` 完全吞掉自动 curator 失败（诊断 sink 里没有任何记录，除非 service 内部另行记录）；`domain/merge/service.ts:405,451`、`rows/runtime.ts:137,139`、`rows/review.ts:162,185` 等把通知/遥测失败的 catch 保留为 advisory 可以理解，但至少要 `diagnostics.record` 一次，否则“自动整理悄悄从不运行”无从发现。建议统一 `diagnostics.record('swallowed', {site, code})` 并给 `doctor` 汇总。
5. **测试基建**：A-10 的 FakeCtx/source-text 断言、旧路径解析器、`tests/domain/fixtures/oracle` 的 100+ 固定夹具与 500+ 单测说明行为覆盖很密，但层次偏单元；缺少平台组合/升级迁移/长历史（>5000 事件）的规模测试。`tests/rows/config-schema.test.ts` 自己承认 schema 与 domain 默认值是重复字面量、靠测试同步（config-schema.ts 注释 12-16 行）——三处默认值（schema、domain、client param copy）仍是维护负担。

---

## 平台接口误用 / 契约偏差

- **已确认**：`registerEvolutionRoutes` 对 `HostConnectionFetch.register` 的异步 disposer `void` 调用、且在外层 effect 再包一次（A-10/待验证）；`route.register` 在 FakeCtx 与平台返回值类型不一致。
- **契约偏差（文档 vs 行为）**：
  - `docs/security-and-operations.md:38-39` “失败自动回滚 / 统一 migration-lock” vs A-05。
  - `docs/tools.md:131` / `docs/developer/architecture.md:47` “所有新文本威胁扫描、undo/restore 仍执行 threat” vs A-03。
  - `docs/tools.md:121` provider “有 issue 或 skipped 时 complete:false” vs A-04（issues 恒空）。
  - `_lib/release-common.mjs:5-8` / README“rehearsal 仅是夹具、不是发布记录” vs A-02（exit 0/PASS）。
  - `docs/security-and-operations.md:46` “尚无自动 GC/保留执行器”属实，但 `Vault` 上的 prune* 公有方法与文档“不要手工删 DB 行”并存，属未收口的危险 API（A-13）。
- **scope/生命周期**：`rows/skills.ts:33-51` 在 `scope.effect` 内先 `registry.registerProvider(...)` 再创建 watcher；若 `scope.effect` 不存在则 watcher.start() 永不调用/永不释放（`scope.effect?.` 可选），FakeCtx/平台都提供所以不易发现。watcher 的 `invalidate` 只保存最后一次 control 回调；provider 被替换/多次实例化时可能指向过期 control（依赖平台保证，待验证）。

---

## 更优实现与架构建议（按收益排序）

1. **先修状态投影（A-01/A-12/A-13 同一根）**：在 `VaultDb` 中增加随事件同事务 upsert 的 `meta_state`/`usage_state`/`artifact_state` 表与 `state_rev` 计数器；`VaultHomeReader` 改为单条主键查询；`revision()` 读计数器；旧的 `events` 只留审计/回放用途并有独立保留策略。这是止血数据丢失与性能的一个改动。
2. **发布门禁去自证**：A-02 的 `rehearsal` 不得 PASS；G09/G12 的 evidence 要绑定 commit/dist sha 并由 CI 产物签名/受控生成；`run-gates` 顶层 verdict 不能把 rehearsal 行算入 pass。
3. **安全边界唯一且不可被内容选择**：A-03 删除 NUL skip；保护/路径/威胁各只留一份实现（A-14）；给 `authorizeChange` 建一个“绕过 domain 直接调用”的安全测试矩阵（threat、NUL、控制字符、symlink、超限、非法 support 路径），避免仅靠上层 service 兜底。
4. **reconcile 结果类型化**：返回 `{imported, deleted, held, issues}`，`held` 必须阻止 delete；CLI/provider 以 `issues/held` 判 `complete:false`；外部编辑/隔离路径写一条可查询的 issue 事件（A-04）。
5. **迁移：单锁事务化**：所有预检、memory 操作、rename 全在同一 migration-lock 内并二次校验；回滚失败必须显式上抛并保留操作手册；把“失败路径”纳入 lab 负面用例（A-05）。
6. **测试补层**：真实 Cordis/Loader 最小组合测试替换 FakeCtx 作为发布前门禁（保留单测但不再以 FakeCtx 作为平台契约证据）；门禁引擎自测覆盖“单行绕过/崩溃假 kill/rehearsal PASS”三个反例（A-08/A-09/A-10）。

---

## 明确核实未发现问题的清单

- `packages/evolution/src` 内没有 `child_process`/`exec`/`eval`/`new Function`/`fetch` 调用（仅 `client/transport-browser.ts` 经 `globalThis.fetch` 作为显式浏览器传输适配器），未发现命令注入或动态执行面。见全量 grep（唯一 console/process 在 migrate CLI 入口）。
- `vault/disk.ts` 的 `readReconcileDisk` 不跟随 symlink（`listTree` 用 Dirent 类型，symlink 作为非 file 被 hold），`ensureSafeParents` 对父级非目录会先 hold；`shared/threat.ts` 的窗口扫描用重叠窗口（step=window/2）覆盖全部文本，未发现窗口漏扫；`scanText` 的全局正则在 `test` 前无 `g`/`y` 的 lastIndex 问题（`TYPOGRAPHY_CHARS` 等无 g）。
- `platform/lock.ts` 的 own-PID stale lock 只删除精确等于 `<this pid>\n` 且二次读取一致的文件，其他 PID/损坏记录不删；`Vault.withHomeLock` 的 `skipIfBusy` 映射到 waitMs=0；`Vault.commit/approveProposalAtomic/stageProposal/applyLegacyState` 的 SQLite 事务包裹与回滚逻辑本身未发现缺 COMMIT/ROLLBACK 的路径（`runTransaction` 异常回滚正确）。
- `Vault.approveProposalAtomic` 的 `allowRebase` 对经 `VaultMemoryHome` 产生的提案有 `#checkProposalCas`（expectedBefore 取自原 base）与 `authorizeChange` 重授权；`setAttrs` 提案有 base 必须等于当前 head 的额外检查（`vault-home.ts:221-224`），未发现该路径的普通绕过（A-05 的旧 owner 提交是另一层问题）。
- `shared/threat.ts` 对 `report` 级 finding 不阻断的规则、`exemptLabels` 只跳过具体 label 而不跳过去混淆（NFKC/分隔符替换）的行为与文档一致。
- `rows/skill-authoring.ts` 的 `validateSkillManageArgs` 对未知 action/字段类型/缺失字段有显式 typed error；`platform/routes.ts` 的 64 KiB 流式上限、JSON `\u0000` 解码、Content-Length 数字校验未发现绕过（超限/坏 JSON/未知 op 都有测试）。
- `nodes`/`src` 未发现越权访问文件系统之外路径的直接 `fs` API（迁移 CLI 的备份/回滚路径校验见 A-05；`stageV1Migration` 的 source/staging/backup 互不重叠与 manifest 逐文件 sha256 校验逻辑正确，未发现其可被清单路径穿越利用——`verifyDirManifest` 拒绝 `..`/绝对路径/反斜杠/空段并比较实际文件集合）。
- `packages/scripts/gates.json` 的 12 行/G01–G12 顺序与 `run-gates` 的退出码合成逻辑（FAIL 优先于 CANNOT-DECIDE、`--allow-pending` 不放宽 FAIL/CANNOT-DECIDE）本身正确；问题在 A-02/A-08/A-09/A-16 所述行级细节。

---

### 附：定向复现命令摘要（均只写 OS 临时目录）

1. A-01（在 `packages/evolution` 下）：
   ```powershell
   node --input-type=module -e "import { freshVault } from './tests/vault/helpers.ts'; import { VaultMemoryHome } from './src/change/vault-home.ts'; const { vault } = await freshVault(); const home = new VaultMemoryHome(vault); const events=[{kind:'meta.recorded',payload:{key:'review.last',value:'keep-me'}}]; for(let i=0;i<5000;i++) events.push({kind:'meta.recorded',payload:{key:'noise.'+i,value:String(i)}}); await vault.appendEvents(events,{}); console.log(home.read(r=>r.getMeta('review.last')))"
   ```
   输出 `null`。
2. A-03：用 `freshVault()` 建立 base=0 的 `skill.create` ChangeSet，经 `authorizeChange(vault, cs, {actor:{kind:'human'},origin:'ui'}, policyConfigFromLegacyConfig(undefined))`；正文含 `Ignore previous instructions` 时抛 `THREAT_BLOCKED`，正文末尾加 `\u0000` 则通过。
3. A-04：用默认 `freshVault()` 提交 `skills/demo/SKILL.md` 后把磁盘同名文件写成 1,100,000 字节，调用 `home.syncExternal({scope:'all'})`；返回 `deleted:['skills/demo/SKILL.md'], issues:[]`，随后 `vault.snapshot().manifest.entries` 为空。
