# 05-sidecars — sidecar 与外围插件审计

审计对象：`packages/evolution-activity`、`evolution-curator`、`evolution-review`、`evolution-approval`、`evolution-maintenance`、`evolution-skill-discovery`、`evolution-skill-health`、`memory`、`tool-skill-manage`、`evolution-agent`、`evolution-all`（`evolution-preset` 已不存在），以及它们的调用方（`evolution-commands` 的只读接线）与测试。

- 仓库 HEAD `4ad3fb3df`，审计开始时工作区干净；本次只写本文件。
- 平台语义对照：`D:\dsh\harness-rc5`（只读）。方法：读实现/调用方/测试 + 定向 grep；**未运行测试**（只读、限时 20 分钟），所有"实测"标注仅指代码路径可判定。
- 严重级别沿用本组 README：P0 数据丢失/损坏/核心写路径不可用；P1 核心功能错误或迁移/HMR/恢复门禁失败；P2 技术债/架构不合理/可维护性风险；P3 死代码、局部优化。
- 结论口径：**未发现 P0**；P1 1 条；P2 6 条；P3 4 条。

## 摘要

sidecar 各包的写路径总体是"平台锁优先、进程内串行补位"：activity 用 `homeFenceFrom` + `transactIo` 包住 RMW；memory 用 `liveHomeFence` + `MemoryStore` 自身 fence；curator/review/approval 都有**使用期解析**的 `evolutionMutationAuthority` lease（不是构造期快照），curator 还在 authority 缺失时退回 `HomeAuthority`。**没有发现绕开 HomeFence 的跨进程写**；活动包 W9/02-P1.3 的"两事件一个写助手"、文件头注释与实现一致。主要风险不在锁，而在三类"失败被读成正常状态"：

1. 发现域（skill-discovery）在 `agent/created` 写会话快照失败时只 warn，而 `isFrozen()` 把"无快照"一律当 legacy 冻结——一次瞬时写失败会让该会话整个生命周期静默失去投影能力（P1）。
2. DomainMap 的 `.bak` 是在**可重试的事务回调内**直接落到 base io 的第二个文件，`.bak` 与提交后的 `mapVersion` 可能不对应；唯一消费者 `rollback()` 在生产路径没有调用方（死代码 + 陷阱）。
3. 只读面板（skill-health）只对"非数组/未挂载"做了 unavailable 降级，`healthView()`/`readProposalReports()` 直接 reject 时整条路由抛出，没有任何 per-seam 降级；测试也只覆盖前两类。

架构判断：curator/review/approval/memory/activity 已属目标架构（A 类，只有局部债）；skill-discovery / skill-health 是较新、尚未收敛的 C 类包（contain/adapt）；`evolution-agent`、`evolution-all` 是纯装配包（无运行时代码），不是缺陷。

## 发现

### P1

**P1-1 会话快照一次写失败 = 该会话永久冻结，且与"legacy 会话"不可区分（fail-closed 伪装成 fail-open）**
- 位置：`packages/evolution-skill-discovery/src/main-entry.ts:189-204`（`ctx.on('agent/created')`，`snapshots.put(...)` 在 `:195`，失败只 `ctx.logger.warn` 于 `:201-203`）、`src/view-snapshot-store.ts:76-79`（`isFrozen`：`snapshot === undefined` 即返回 `true`）、`src/projection-runtime.ts:219-221`（`isFrozen` 为真直接原样返回 decision，不投影也不告警）。
- 证据：写快照的异常被 catch 吞掉后没有任何重试或标记；`isFrozen` 只有 `snapshot === undefined || featureEpoch !== current` 两种语义，**"从没写过"与"写失败过"同值**。生产装配里 `isFrozen` 接的是 `snapshots.isFrozen`（`main-entry.ts:187`），而 `projection-runtime.spec.ts:60` 用 `isFrozen: () => frozen` 桩替代，未覆盖这条接线；`view-snapshot-store.spec.ts:25` 反而把 `isFrozen('missing') === true` 钉成契约。
- 触发：会话创建时 `put` 抛错——authority 未就绪、fence 忙/超预算、store 域写失败、磁盘瞬时错误均可（`main-entry.ts:146` 的 fence 在 `mode:'off'` 时根本未创建，但 `on` 模式下 store 仍在启动早期）。一旦发生，本会话后续每个 pre-step 都被 `projection-runtime.ts:221` 短路。
- 影响：功能静默失效整个会话（发现投影、目录替换/去重、restore 全不走），用户只会在日志里看到一条 `initial view snapshot failed`；新会话才可能恢复。属于"state-outlives-artifact / 读失败当空"同类。
- 建议：把"写失败"与"legacy 无快照"分开：`put` 失败时在进程内记 `attempted` 集合（或写一个 `pending` 标记），`isFrozen` 对"本进程尝试过但未写成"返回 false 并在下一个 pre-step 重试 `put`；更彻底的做法是把 view snapshot 并入 projection journal（同一 `view identity` 事实只留一份，见"更优实现空间"）。补一条用例：`put` throw → 同会话 `project(...)` 仍投影（当前会红）。
- 置信度：确定（代码路径）；触发频率为推断（需在写失败注入下复现，判定法：mock `snapshots.put` reject 后跑一个 pre-step）。

### P2

**P2-1 DomainMap 的 `.bak` 是"可重试事务内的外部副作用"，且 `rollback()` 无生产调用方**
- 位置：`packages/evolution-skill-discovery/src/domain-map-store.ts:128-136`（`commitNow` 在 `:133` 先 `io.writeText(this.backupPath, current)`，随后才返回新内容）、`:138-158`（`commit` 在 `:140-145` 把 `commitNow` 作为 `io.transact` 的回调）、`:160-168`（`rollback()` 读 `.bak` 写回主文件）。
- 证据：`discoveryIoIfV2` 只映射 `domainMap/projectionJournal/viewSnapshots` 三个路径（`packages/evolution-core/src/store/scoped-text-io.ts:258-279`），`scopedTextIO` 对非映射路径一律 `base.writeText`（`scoped-text-io.ts:86-97`）——所以 `.bak` 是 v2 域之外的原生文件，不参与 MVCC/journal；而它是在 `transact` 回调里写的，回调可能因版本冲突被重跑，`current` 也随之变化，`.bak` 可能被覆盖成**不是当前已提交版本父提交**的内容。`rollback()` 全仓只有 `tests/domain-map-store.spec.ts:33` 调用（grep `\.rollback\(` 无生产命中），即死代码。
- 影响：若未来恢复路径启用 `rollback()`，可能把域图恢复到"从未是某个已提交版本"的字节（跨进程/冲突重试下），属于恢复语义陷阱；当前表现为"死代码 + 误导性文档"（`:89-92` 声称 "best-effort .bak for rollback"）。
- 建议：二选一——删掉 `rollback()`+`.bak`（无调用方，最短路径）；或把备份改成事务外的独立写（提交成功后基于**新快照**写 `.bak`，或迁进 store 的独立 domain），并加"提交失败时 `.bak` 不变"的用例。不要在 `transact` 回调里做第二文件写。
- 置信度：确定（代码结构与调用面）；"rollback 会恢复错误版本"为推断（取决于 transact 重试语义，判定法：让 kernel 首次提交抛 version-conflict、观察 `.bak` 与 `mapVersion` 关系）。

**P2-2 ProjectionJournal 的读缓存没有失效通道（无 `mtime` 的 backend），多宿主会互相覆盖日志**
- 位置：`packages/evolution-skill-discovery/src/projection-journal.ts:54-75`（`read()`：`cache !== undefined` 且 `io.mtime === undefined` 时直接返回缓存，永不重读；注释 `:55-58` 自述"Backends without mtime keep the one-read cache"）、`:78-85`（`put` 在缓存上合并后整文件覆写）、`:103-110`（`remove` 同）。
- 证据：整文件是"读缓存 → 合并 → `persist` 覆写"；跨进程可见性只靠 `persist` 里的 fence（`:44-47`），写是互斥的，但在无 mtime 时本进程的 `read` 永远看不到另一宿主的写，下一次 `put` 会把对方新增记录抹掉。该日志上限 512 条（`:40`），被抹的是"最近投影的 base"，影响 restore/去重质量而非技能字节。
- 影响：desktop/web 两个宿主共用一个 home 且走无 mtime 的 io（legacy/自定义 provider）时，journal 记录会静默丢失，重启后 restore 可能落到 `blocked`（`projection-runtime.ts:166-170`）——降级方向是安全的一侧，但记录丢失不可见。
- 建议：要么强制 `put/remove` 走 `io.transact`（不存在则声明不支持多宿主），要么在无 mtime backend 上禁用缓存（每次 `read` 落盘），并补一条双实例（两个 Store 对象模拟两宿主）覆盖用例。
- 置信度：确定（代码路径）；"legacy io 无 mtime"为推断，判定法：打印 `evolutionIoAdapter(...).mtime` 在 node/legacy provider 上是否为 undefined。

**P2-3 skill-health 只读路由对 reject 无降级，整表会随一个读取失败消失**
- 位置：`packages/evolution-skill-health/src/routes.ts:93-118`：`:96` `await curator.healthView()` 与 `:102` `await deps.getProposals?.()` 都没有 try/catch；路由的降级分支只处理"非数组"（`:100-104`）与"未挂载"。
- 证据：`:97-113` 的注释与设计明确说"读不到 ≠ 通过"并给了 `scan.status: 'unavailable'` / `proposalStatus: 'unavailable'` 两个字段，但抛异常时走不到这些字段；`tests/routes.spec.ts` 只有 `:63`（非数组 healthView）、`:72`/`:83`（proposals 为 undefined/未挂载）三个用例，**没有 rejected healthView / rejected readProposalReports 用例**。
- 影响：curator 的 healthView 单点抛错（状态文件损坏、模型/IO 失败）会让整条 `GET rows` 抛出而不是返回"不可判定"；客户端 `Panel.ts:250` 只能落到整面板失败，拿不到任何已算出的行。
- 建议：两个 seam 分别 try/catch，分别落到 `scan.status='unavailable'` / `proposalStatus='unavailable'`（rows 保留另一 seam 的结果），并补 rejection 用例；与 `routes.spec.ts:63` 的既有口径对齐。
- 置信度：确定。

**P2-4 memory 的 `snapshot()`/`renderContext()` 跨进程仍可能读到混合代（in-process 串行只挡本进程）**
- 位置：`packages/memory/src/files/index.ts:261-283`（`snapshot` 在 `serializedWrite` 里连读 memory/user；`:268-269` 注释自认 "The cross-process window is documented as accepted"）；`packages/evolution-core/src/memory-store.ts:439`（`add` 走进程内 `serial`，fence 只在写事务内 `:419`）。
- 证据：`MemoryStore.read` 逐 target 读，两次读之间没有 fence；另一宿主的一次 `applyBatch` 可落在两次读之间，`snapshot()` 的 sha256（`:275`）钉住一个"从未同时存在"的 (memory,user) 组合。
- 影响：review planner / 工具注入读到混合代上下文；不会损坏文件，但会让基于 sha 的判据与注入内容不一致（family 里已有 sha 契约）。
- 建议：v2 路径直接用 `evolutionStore` 对 `memoryFile`+`userFile` 两个 domain 的一次 `query`（`scoped-text-io.ts:211-229` 已把两者映射成独立 domain），得到原子快照；legacy 路径给"读对"包 `homeFence.run`（或接受并把它写进 doctor 的 processScope 判定）。比现在的"进程内队列 + 注释免责"更短。
- 置信度：确定（机制）；是否算可接受属产品口径，本次按"已知债"归档。

**P2-5 review 的 review-state 串行在跨进程 lease 忙时静默放弃串行**
- 位置：`packages/evolution-review/src/index.ts:526-560`：`:539-544` 最多 50×10ms 尝试 `lease.acquire('foreground','review-state:'+id)`，失败只 `logger.warn('...may be refreshed under contention')`，然后 `:546-552` 照常 `state.reload()` + `task()` 执行。
- 证据：注释（`:523-526`）声称 "per-session mutex over the persisted review-state RMW"，但真正的跨进程互斥依赖 lease；忙碌 500ms 后降级为**无 lease 执行**。好在 `evolutionState` 自身有 CAS/版本门（`:547` 的 `reload` 即是为此），所以不会写坏，只会出现"计数被并发刷新"的可观测偏差。
- 影响：两宿主同会话（web+desktop 同一 session id 极罕见）或同进程多 service 实例时，review 计数/节流状态可能多算；该降级只有一条 warn。
- 建议：失败时不执行并返回"下次再试"（review 计数不是必须当轮完成），或改成 `state` 的 CAS 重试；注释里的"mutex"改成"进程内串行 + lease 尽力"以免误导。
- 置信度：确定（代码路径）；触发前提为跨进程同 id，实际罕见。

**P2-6 同一语义的"进程内串行"在 sidecar 里出现 5 份，其中 2 份手写、1 份用 core 工厂**
- 位置：`evolution-activity/src/index.ts:441-449`（手写 `chain`）、`evolution-skill-discovery/src/view-snapshot-store.ts:22,53`（手写 `serial`）、`.../domain-map-store.ts:98,154-158`（手写 `queue`）、`.../projection-journal.ts:35`（`makeSerialQueue`）、`memory/src/files/index.ts:198`（`makeSerialQueue`）、`evolution-review/src/index.ts:526`（Map 链）、`evolution-curator/src/index.ts:1118-1145`（mutexDepth/mutexTail）。`packages/evolution-core/src/serial.ts:10` 已有 `makeSerialQueue`。
- 证据：`view-snapshot-store.ts:53` 的 `this.serial = this.serial.then(task, task)` 与 `domain-map-store.ts:154-155` 的 `queue.then(fenced,fenced); queue = pending.catch(...)` 是两套"吞错后继续"的等价实现；activity 的 `chain = run.then(()=>undefined, ()=>undefined)` 是第三套。语义细节（错误是否传播、是否 flush）各不相同。
- 影响：这是 sidecar 层真正的"重复实现"债：改一处串行语义（例如加超时/可取消）要改 5 处；新人容易在错误传播上写出不一致（`view-snapshot-store.ts:54` 会把 task 的 reject 抛给调用方，而 `domain-map-store.ts:155` 把 error 存进本地 `pending` 再抛，行为等价但代码不同）。
- 建议：`evolution-core/serial.ts` 增加一个 `makeSerialQueue({ swallow })` 的 keyed 版本，五个调用点统一；`curator` 的 mutex 是"可排队/可跳过"的控制面语义，可以保留但应复用同一原语并显式声明 `skipIfBusy`。
- 置信度：确定（结构）；属于架构/维护性，不涉及当前行为错误。

### P3

**P3-1 `ViewSnapshot.mapVersion` 恒写 `'0'` 且 `isFrozen` 从不读它（死字段 + 误导）**
- 位置：`evolution-skill-discovery/src/main-entry.ts:195`（`mapVersion: '0'` 硬编码）；`view-snapshot-store.ts:8`（字段声明）、`:76-79`（只比较 `featureEpoch`）。
- 证据：全包 grep `mapVersion` 在 snapshot 侧只有这三处；`get()` 的返回在 main-entry 只用于 `isFrozen`。字段宣称"视图身份"，实际没有任何消费者。
- 建议：删除字段；若要保留"域图版本冻结"，`isFrozen` 应同时比较 `mapVersion` 并在 `put` 时传真实 `snapshot.mapVersion`。
- 置信度：确定。

**P3-2 `evolution-skill-discovery` 的必需 `inject` 里带 `systemPrompt`，但本包从未使用**
- 位置：`evolution-skill-discovery/src/main-entry.ts:62`（`inject = [... 'systemPrompt' ...]`）；同文件 `:10` 的 "platform-declaration anchor" 注释把 systemPrompt 列为探测项。
- 证据：`apply()` 全文没有 `ctx.systemPrompt` / `ctx.get('systemPrompt')`（已通读 238 行）；grep 该包 `systemPrompt` 仅命中 `:62`。必需依赖会参与挂载顺序，并在"有无 systemPrompt"的宿主组合上制造不必要的不可挂载。
- 建议：从 `inject` 与注释里删除；若只是类型锚点，改用 type-only import。
- 置信度：确定。

**P3-3 `effectiveMode` 恒等包装是死抽象**
- 位置：`evolution-skill-discovery/src/projection-runtime.ts:62-64`：`function effectiveMode(mode: 'off'|'on'){ return mode }`，被调用两处（`:198`、`:252`）。
- 证据：函数体只返回入参，没有任何归一化；注释无说明。它暗示"未来会有第三种 mode"，但当前 `ProjectionRuntimePorts.mode` 类型就是 `'off'|'on'`。
- 建议：删掉，直接传 `this.ports.mode`；真出现第三态时再抽。
- 置信度：确定。

**P3-4 每个 pre-step 重读策略文件并新建 SkillIndex（每步固定 IO/分配）**
- 位置：`evolution-skill-discovery/src/main-entry.ts:161-175`（`readLayer` 每次 `io.readText` 读 workspace/scope policy 文件；`policyFor` 每次新建 `DomainPolicyStore`）、`projection-runtime.ts:184-185,193`（`readState` 每步 `new SkillIndex(...).read(...)` 且 `await this.ports.policyFor(cwd)`）、`main-entry.ts:205-211`（每个 `agent/pre-step` 都调 `runtime.project`）。
- 证据：`policyFor` 在 `project`/`inspect`/`search` 三条路径都会走到；`readLayer` 无缓存，策略文件 mtime 不作为 key。域图/索引本身有 `SkillIndex` 缓存对象，但这里**每步新建一个**再读。
- 影响：每轮对话开始多 2 次策略文件 IO + 每个 pre-step 一次索引对象构造；在"每步都跑"的钩子上属于稳定小额开销。
- 建议：把 `policyFor` 结果按 `(path, mtime)` 缓存（或把 workspace/scope policy 作为 `ProjectionRuntime` 的构造期输入 + `agent/created` 时刷新）；`SkillIndex` 复用 `main-entry` 里已经建好的 `index` 实例（`projection-runtime` 已通过 `skillIndexSource` 传入，完全可以在 runtime 内持有 `new SkillIndex(source)` 一次）。
- 置信度：确定（代码路径）；性能量级未实测（本次不测）。

## 更优实现空间

1. **发现域三文件收敛成一个 store domain。** 现在 `domain-map.json` / `projection-journal.json` / `view-snapshots.json` 三份 sidecar 由三个类各自串行、各自 fence、各自 `.bak`/缓存，共同回答的是同一件事："这个会话/视图的冻结身份与投影 base"。v2 已经把三者映射成三个 domain（`scoped-text-io.ts:251-279`），下一步应把 `ViewSnapshotStore` 的"写快照 + 冻结判定"与 `ProjectionJournal.put` 合成一次 `store.command({domains:[...]})`，用一次提交同时落快照与 base。收益：P1-1/P2-1/P2-2/P2-6 四类问题同时消失（写失败与无快照可区分、无 .bak、无跨宿主缓存、串行收敛到 kernel）；风险最低的落地顺序是先加"single command"接口，再把 snapshot 并进 journal。
2. **`core` 提供统一的 `makeSerialQueue({swallow})` + keyed 版。** 取代 sidecar 里 5 份进程内串行（P2-6），并在 API 上明确"这是同进程补位，跨进程靠 fence"——避免下一个包再手写一份。
3. **只读 seam 一律"逐 seam 降级"。** skill-health 的 routes（P2-3）与 `evolution-commands` 的 doctor 已有同类写法，可以抽一个 `settleSeam()` 小工具，保证"读不到 ≠ 空 ≠ 通过"在本组一致。
4. **sidecar 备份只走 store domain。** 若要保留 DomainMap 回滚，把 `.bak` 做成第 4 个 domain（或提交成功后的独立 fence.run 写），不要出现在事务回调里（P2-1）。

## 架构判断

- **A 类（目标架构上，只剩局部债）**：activity、curator、review、approval、memory。证据：activity 两事件共用一个 `foldActivity`（`evolution-activity/src/index.ts:407-437`），并在 `:455-458` 用 effect 做退出 flush；memory 用 `liveHomeFence`（`memory/src/files/index.ts:238`，`mutation-authority.ts:123-141` 是"每次使用重解析"的稳定对象）；curator 的 fence 同样使用期解析（`evolution-curator/src/index.ts:1121-1132`），authority 缺失时退回 `HomeAuthority`；review 的 authority 也是 `liveAuthority()`（`evolution-review/src/index.ts:530-536`）；approval 把 dedupe 放在 lease 外、lease 内二次校验 executed marker（`evolution-approval/src/index.ts:550-568`）。这几处的锁/fence 分层是对的，**没有"私有锁绕开 HomeFence"**。
- **B 类（跨包契约/状态所有者缺口）**：没有新的 B 类缺口；memory 的跨进程混合代（P2-4）属于"平台 v2 迁移期的已知边"，因为 v2 已把两份文档映射为独立 domain，补一次原子 query 即可，不需要新机制。
- **C 类（新包、需收敛）**：skill-discovery（三份 sidecar、三种串行、死字段/死包装）、skill-health（只读面，降级只在"未挂载/非数组"这一层）。
- **纯装配包**：`evolution-agent`（`src/index.ts` 8 行，`bases.json` 45 行）与 `evolution-all`（`src/index.ts:30` `export {}`，行集在 `cordis.patch.yml`）没有运行时代码，审计上只核对装配契约；`evolution-preset` 在 `packages/` 下不存在（docs 侧有 `64-preset-retired.md`），任务清单里的这个名字应从范围里剔除。
- **重复实现**集中在"串行"与"冻结/快照身份"两处，而不是业务逻辑；这两处收敛后 sidecar 层的"每包一套小机制"会明显变薄。

## 未覆盖

- **只读 + 时间盒**：未运行任何测试/构建，未做真实双宿主并发复现；P1-1、P2-1、P2-2 的触发频率与 P3-4 的开销量级均为推断（判定法已逐条给出）。
- **逐行未读完**：`tool-skill-manage/src/index.ts`（1887 行，仅 grep 依赖/写门禁/审批预检并抽读 `:400-490` 的 memory 侧同构代码）、`evolution-curator/src/index.ts`（2699 行，抽读 mutex/authority/fence 相关）、`evolution-approval/src/index.ts`（906 行，抽读 approve/reject/release/lease）、`evolution-review/src/review-executor.ts`（461 行，抽读 300-419）、`evolution-review/src/index.ts`（1462 行，抽读 500-579）。`evolution-maintenance/src/orchestrate.ts`/`validate-plan.ts` 只确认**无写路径**（grep `writeText|transact|remove|rename|copy` 无命中），其事实块/校验逻辑归 `07` 类报告。
- **测试面**：只核对了与本报告结论直接相关的 spec（`view-snapshot-store.spec.ts`、`projection-runtime.spec.ts`、`routes.spec.ts`、`domain-map-store.spec.ts`）；tool-skill-manage 的 2000+ 行测试、curator 的 2400 行测试未逐条比对覆盖。
- **平台对照**：只验证了本组依赖的三个 seam（`scoped-text-io`、`mutation-authority`/HomeFence、`memory-store`）的 rc.5 语义；未核对平台 `tools.execute`/review channel 的深层契约（属 `06-platform-seam`）。
- **UI 与客户端**：skill-health 的 `Panel.ts` 只核对了 loading/failed 状态机（有 catch/finally，未发现永久 loading）；client 渲染细节不在本报告范围。
