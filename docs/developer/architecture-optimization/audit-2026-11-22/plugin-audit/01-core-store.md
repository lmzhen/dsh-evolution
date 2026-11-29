# 01 Core Store/State 审计

只读审计。对象：`packages/evolution-core/src/` 的写内核（`state/`、`store/`、`state-store.ts`、`mutation-authority.ts`、`authority.ts`、`io.ts`、`run-registry.ts`），含调用方（`evolution-commands`、`evolution-merge`、`state/store-plugin.ts`）与平台侧语义对照。

平台对照结论（实测）：本仓库 8 个核心文件与 rc.5 已发布副本 **逐行相同**（`Compare-Object` diffLines=0；文件：`authority.ts` 491 行、`home-fence.ts` 101、`mutation-authority.ts` 141、`state/migrate.ts` 466、`store/store-kernel.ts` 550、`run-registry.ts` 742、`io.ts` 767、`lease-store.ts` 141）。即以下发现针对的是**已发布代码**，不是草稿。

审计方式：只读源码 + 调用方 + 交叉引用；未运行任何会改状态的命令，未执行测试（详见「未覆盖/存疑」）。置信度口径：**确定**=代码路径可直接推出；**推断**=代码成立但触发条件/外部格式依赖未取到运行证据；**实测**=本次实跑验证。

## 结论摘要（P0/P1/P2/P3 数量）

**P0 = 0；P1 = 3；P2 = 8；P3 = 10。**

最严重的三条：**P1-1** 无 authority 时 legacy `runs.json` 的 RMW 只有单进程串行（跨平面静默并写）；**P1-2** `settleOrphan()` 对非本进程行返回 `true` 却不落盘，`settle()` 对外来行静默丢失终态；**P1-3** `begin()` 的接口契约（"落盘后才返回启动"）在写失败时被 `persist()` 吞掉，与 0.19.1 修复目标自相矛盾。

---

## 发现

### P1-1 无 HomeFence 时 legacy run index 退化为单进程串行（跨平面并写）

- **file:line**：`packages/evolution-merge/src/index.ts:221`；`packages/evolution-core/src/run-registry.ts:371-375`、`455-474`、`588-599`
- **证据**：
  - `newRunRegistry({ io, home, ...(runStore === undefined ? {} : { store: runStore }), warn: ..., ...(homeFence === undefined ? {} : { fence: homeFence }) })` —— `fence` 是**可选展开**，`homeFence` 取不到时静默退化为无 fence。
  - 无 fence 时 `writeIndex` 只走 `transactIo(io, path, task)`（`run-registry.ts:371`）；`nodeEvolutionIo()` 的 `transact` 明确自述"writes to the SAME path inside THIS process are serialized"（`io.ts:417-427` 的 `inProcessWrite`，`processScope: 'single-process'` 见 `io.ts:478`）。
  - `begin(seed.exclusive)` 的跨平面单飞判据（`run-registry.ts:588-595`：在事务内读 `onDisk.records` 判断同 kind 的 `running` 活主）依赖的正是"事务=跨进程互斥"，无 fence 时该前提不成立。
- **影响**：两个平面（desktop + web，README 明示共享一个 DSH_HOME）在升级到 v2 之前同时触发 maintenance/merge 时，`persist()` 的读-改-写可互相覆盖：`owned` 行丢失或两边都通过 `exclusive` 检查，导致双跑非幂等扫描；被覆盖的行在下个 `load()` 从磁盘消失（内存仍有，磁盘没有）。
- **建议**：`newRunRegistry` 在 `store === undefined && fence === undefined && io.processScope !== 'cross-process'` 时**拒绝构造**（或在 `begin` 写路径上抛错），而不是静默降级；调用方 `evolution-merge` 与 `evolution-commands` 应把 fence 作为必填。
- **置信度**：代码路径**确定**；线上是否实际出现 `homeFence === undefined` 的组装取决于铺装组合，标注**推断**。

### P1-2 `settleOrphan()` 对非本进程行返回 true 却不落盘；`settle()` 静默丢弃外来行终态

- **file:line**：`packages/evolution-core/src/run-registry.ts:554-559`、`654-665`、`167`（`foreign` Map）、`378-380`
- **证据**：
  ```ts
  // 554-559
  async settleOrphan(id) {
    const run = this.find(id)                         // owned ?? foreign
    if (run?.state !== 'running') return false
    await this.settle(id, { state: 'failed', failure: 'orphan' })
    return true
  }
  // 654-658
  async settle(id, outcome) {
    const row = owned.get(id)                          // 只认 owned
    if (row === undefined || TERMINAL.has(row.state)) return
    ...
  }
  ```
  `find()` 走 `owned.get(id) ?? foreign.get(id)`（`711-713`）；对 `foreign` 行 `settle()` 立即 `return`（无日志、无返回值），`settleOrphan()` 仍返回 `true`。接口注释却写 "Settle a running run whose owner is gone as failed(orphan). @returns whether a run was running"（`157-158`）。
- **影响**：终态裁决被静默吞掉——调用方以为已收敛，磁盘与内存仍是 `running`；遗留的 `running` 行会让 `inFlight()`/`begin(exclusive)` 一直拒绝后续同类运行（"假在飞"），且无任何诊断。错误吞噬 + 单写者纪律的破口（非 owner 唯一允许写 orphan 裁决，而这里恰好没写）。
- **建议**：`settle()` 改为显式返回 `Promise<boolean>` 并在 `row === undefined` 时走 `writeIndex` 的受控 orphan 升级（复用 `settleRecovered` 的可恢复判据）；`settleOrphan` 直接复用 `settleRecovered`，返回值以磁盘为准。另：本仓库内 `settleOrphan` **零生产调用点**（全仓 grep 仅 `run-registry.ts:158/554`），属死接口，若保留必须修真。
- **置信度**：**确定**（返回值与落盘语义均可由代码直接判定）。

### P1-3 `begin()` 契约说"行入共享索引后才返回"，实现里写失败被 `persist()` 吞掉

- **file:line**：`packages/evolution-core/src/run-registry.ts:124-129`（契约）、`447-478`（`persist` catch→`warn`）、`601-607`（`begin` 写穿）
- **证据**：
  - 接口注释："Resolves only once the row is in the shared index (0.19.1, review P2): the detached lifetime starts when the caller answers 'started', so a plane that reads that answer must find the run."
  - 实现：`owned.set(id, record); await persist()`；`persist()` 整体 `try/catch`，任何错误只 `warn(...)`（`475-477`），**从不抛出**。紧接着的注释（`602-605`）自认 "`persist()` warns instead of throwing, so an unwritable home cannot withhold the handle."
  - `begin` 的 exclusive 分支反而会抛出（`589-599`），两条分支的错误语义不一致。
- **影响**：只读 HOME / EPERM / 磁盘满时，命令回答"已启动"，但另一个平面 `load()` 看不到该行——正是 0.19.0/0.19.1 修复的那类"跨平面看不见的 run"回归；且调用方无法区分"已启动"和"启动了但没记录"。
- **建议**：`begin` 的 non-exclusive 分支改为写穿失败即抛出（或返回带 `persisted:false` 的句柄并让命令层显式降级），注释与实现二者取一，不要保留相互矛盾的契约。
- **置信度**：**确定**（契约与实现直接矛盾）；触发仅需写失败，线上概率取决于 HOME 权限，影响面为**推断**。

### P2-1 迁移路径存在 ABBA 锁序（`state.lock → home.lock` 与 `home.lock → state.lock` 并存）

- **file:line**：`packages/evolution-core/src/state/migrate.ts:198-205` + `291`（state.lock 外层、`fence.run` 内层）；对照 `migrate.ts:367-374`、`448-465`（`fence.run` 外层、`state.lock` 内层）
- **证据**：
  - `migrateStateToV2`：`withFileLock(join(home,'state.lock'), () => migrateStateToV2Unlocked(...))`（204），后者在 `291` 处 `await fence.run(...)`（`.authority/home.lock`）→ **state.lock 先、home.lock 后**。
  - `activatePendingStateV2`：`fence.run(async () => withFileLock(state.lock, ...))`（374），注释还写 "Lock order matches the tree write path: HomeFence first, then state.lock." → **home.lock 先、state.lock 后**；`revertStateToLegacy`（457）同向。
  - `EvolutionState.withStateLock`（`state/index.ts:232-236`）在非 `internal` provider 上对所有状态操作持 `state.lock`，也是 state.lock 单边。
- **影响**：若任一宿主在 `migrateStateToV2` 的**非 stage 路径**（当前生产命令只传 `stage: true`，`evolution-commands/src/host-commands/migrate-state.ts:72-76`，因此此路径当前仅在测试/外部调用可达）与另一宿主的启动激活并发，两侧互等；平台锁有 waitMs 预算，结果是双方超时报 `AuthorityBusy` 类错误而非永久死锁，但迁移/启动可能失败。属"今天休眠、明天踩中"的结构债。
- **建议**：取消双锁域：v2 迁移也用 `HomeAuthority`/`TargetLockSet` 的 `state` 目标锁（`authority.ts:133-281` 已有 per-key 锁），使全族只有一个锁域、一个锁序；至少把 `migrateStateToV2` 的非 stage 入口改成 `fence.run(→ state.lock)` 与激活同向，并删掉 204 行的外层 state.lock。
- **置信度**：锁序事实**确定**；并发可达性**推断**（生产入口被 stage 短路）。

### P2-2 `holdsTree()` 用 AsyncLocalStorage 判"我持有锁"，detached 子任务会误判并绕过 home 锁

- **file:line**：`packages/evolution-core/src/authority.ts:363-367`（`holdsInContext`）、`397-408`（`runExclusive`）、`419`（`CONTEXT.run`）；`home-fence.ts:73-88`；`mutation-authority.ts:45-56`
- **证据**：`runExclusive` 在 `CONTEXT.run({owner, scopes}, body)` 内执行 body；`holdsInContext('tree')` 只看 ALS 当前上下文。ALS 上下文会传播到 body 内创建的所有异步子资源，即使父级不 await 它们、且 `runExclusive` 已返回并释放了平台锁。`HomeFence.run` 见上下文即 `runNested('tree', ...)`（83 行）不取锁；`MutationAuthority.rootMutationLock.acquire` 见 `fence.holdsTree()` 即返回 `{release: async()=>{}}`（51 行）。
- **影响**：任何"在 fence 内 fire-and-forget 的写"会在锁外执行且自认为持锁——两个进程的 RMW 交错 → 丢更新。本范围内未找到已确认的 detached 调用点（最接近的是 `run-registry.ts:730` 的 `void persist()`，但 `cancel()` 通常在 fence 外调用），属窄腰机制级风险。
- **建议**：锁所有权改为**显式传递**（`TreeLock` 参数 / `AsyncLocalStorage` 只存"允许嵌套"的布尔且由 `finally` 兜底清除并拒绝 detach），或在 `runExclusive` 结束时使该上下文失效（epoch + 检查 epoch）；不要用"上下文存在"作为"物理仍持锁"的证明。
- **置信度**：机制**确定**；是否存在真实 detach 调用点**推断**（未穷尽全族 fire-and-forget）。

### P2-3 `StoreKernel.query` 把 Windows 替换窗口内的瞬时 head 缺失升级为永久 `store-corrupt`

- **file:line**：`packages/evolution-core/src/store/store-kernel.ts:210-215`、`384-392`
- **证据**：`let head = await this.readHeadForQuery()`；`readHeadForQuery` 只重试 5 次、共约 20+40+60+80=200ms；返回 null 后**不再重试**，直接 `if (commits.length === 0) throw StoreNotInitialized; throw new StoreCorruptError('commits exist but head.json is missing')`（212-214）。而 `io.ts:216-227`（v22 LOCK-5）明确记载：Windows `MoveFileExW(REPLACE_EXISTING)` 会让目标短暂不可见，lockless reader 可观察到该窗口，"every lockless-read consumer treats the transient miss as self-healing state"——store kernel 正是**唯一的例外**：它把瞬态映射成"损毁"。
- **影响**：写突发（每个 commit 都替换 head.json）叠加杀软/索引器持有时，读侧返回 `store-corrupt`；v2 provider 会把它原样抛给 `/evolution pending`、`skill_search` 等读路径，用户看到"存储损坏"（实际自愈）。崩溃恢复语义被误报污染。
- **建议**：把 head 读纳入与 resolve 同一个重试循环（当前 `216-230` 的 3 次循环只覆盖"head 已前进"），对 `head === null && commits 非空` 也重试（有界，例如 1s 预算）；超时后区分 `StoreUnavailableError`（可重试）与真正的 `StoreCorruptError`。
- **置信度**：代码**确定**；实际触发概率**推断**（Windows + 读突发窗口，未能实测复现）。

### P2-4 `removeExitedLock` 以 `parseInt` 判活，非 pid 形态的锁记录会被当作"无主"删除活锁

- **file:line**：`packages/evolution-core/src/authority.ts:291-334`（关键 `299-300`、`318-319`、`321`）
- **证据**：`const pid = Number.parseInt(record.trim(), 10)`；`if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isProcessAlive(pid)) return false`。若平台 `withFileLock` 的锁文件内容不是"pid 开头"（JSON、随机 token、或 `hex:pid`），`parseInt` 得 `NaN` → 判为无主 → 走自造 takeover claim（`lockPath + '.takeover-' + sha256(record)`）并 `rm(lockPath)`。注释声称 "Remove a lock file only through the platform's takeover claim protocol"，但平台 `withFileLock` 的协议**不是**这里实现的这套 `.takeover-<hash>` 约定（本仓库自造）。
- **影响**：`repair()` 在 release 失败后可能删掉**另一个活进程**持有的平台锁（若记录形态不匹配），互斥被破坏；反之若平台锁本就带自己的 pid 记录，则这条只是重复实现。`authorityHolder()`（`37-47`）同样以整数 pid 假设解析 `home.lock`，doctor 行可能报错。
- **建议**：不要解析平台锁文件体；修复动作只调用平台 API（`withFileLock` 的 stale 处理），或至少把"记录不可解析"当作**不可修复**而非无主；`authorityHolder` 同理。
- **置信度**：代码路径**确定**；平台记录形态未读取（平台 `values-fs` 是转出，未追到 `atomic-write` 实现）→ 是否真的误删为**推断**。

### P2-5 `mutate` 先写 tree manifest 对象再校验 tree，空 `unitId` 留下孤儿对象并抛晚错误

- **file:line**：`packages/evolution-core/src/store/store-kernel.ts:278-283`、`536-545`
- **证据**：`if (request.treeManifest !== undefined) { tree = { unitId: request.tree?.unitId ?? '', manifest: await this.writeObject(request.treeManifest) } }`；随后 `buildCommit` → `normalizeTree` 才因 `unitId.trim()===''` 抛 `store-invalid-tree`（538-540）。也就是说**对象先落盘、校验后置**：`request.tree` 缺省 + `treeManifest` 存在时，每次调用都写一个不可达的 manifest 对象，再由 GC 回收。
- **影响**：无效请求产生孤儿对象（磁盘垃圾、GC 前一直存在）；错误信息指向"tree 非法"而不是"treeManifest 需要 tree.unitId"，调用方难定位。另：`writeObject` 成功而 `writeCommit/head` 失败时同样产生孤儿对象（可接受，但无 journal）。
- **建议**：把 `normalizeTree` 的校验提前到 `mutate` 入口（在锁内、任何写之前），并区分"带了 manifest 却没有 unitId"的专用错误。
- **置信度**：**确定**（纯代码顺序）。

### P2-6 `supersedeKind` 只改磁盘，不刷新本进程的 foreign 视图

- **file:line**：`packages/evolution-core/src/run-registry.ts:637-652`、`392`（`view()` 读 `foreign`）、`525-527`（`load()` 才重建 foreign）
- **证据**：`supersedeKind` 在 `writeIndex` 事务里 `merged` 了 `onDisk.records + owned` 并给行打 `supersededAt`，但**没有**更新 `this.foreign`；返回后也没有 `await this.load()`（对比 `settleRecovered` 在 `changed` 后显式 `await this.load()`，`694-696`）。
- **影响**：同一进程随后的 `runs()`/`find()` 对外来行仍报 `supersededAt === undefined`，UI/doctor 与磁盘不一致，直到下一次 `load()`；若期间有 `persist()`，内存视图与磁盘合并时不会回退（因只做终态回归保护），但读面已经错了。
- **建议**：写完 `await this.load()`（或就地更新 `foreign` 的对应行），与 `settleRecovered` 保持同一模式。
- **置信度**：**确定**。

### P2-7 `cancel()` 用 `void persist()` 丢弃完成信号，取消可能不落盘

- **file:line**：`packages/evolution-core/src/run-registry.ts:715-732`（`730`：`void persist()`）
- **证据**：`cancel()` 同步把内存行置 `cancelled` 并 `void persist()`；`persist()` 内部吞错（`475-477`）。接口 `cancel(id): boolean`（`160`）无法 await，也无 `flush`/`drained` 出口。
- **影响**：进程在写入落地前退出（desktop shell 断开是常态，模块头自述 305s 挂断）→ 磁盘仍是 `running`，下个平面/重启读到 orphan 并改写为 `failed(orphan)`，与操作员刚看到的"已取消"矛盾；`cancelAll()`（fiber dispose 路径）同样不等落盘，正是"排空后退出"最需要保证的时刻。
- **建议**：`cancel`/`cancelAll` 返回 `Promise<void>`（或新增 `flush()`），dispose 时 await；持久化失败至少要让 `cancel` 的返回值失真。
- **置信度**：**确定**。

### P2-8 v2 provider 用错误消息正则判定"未初始化"，会误分类无关错误

- **file:line**：`packages/evolution-core/src/state/v2-provider.ts:91-108`（`99`：`/not initialized/.test(error.message)`）
- **证据**：`catch` 里 `if (error instanceof Error && /not initialized/.test(error.message)) throw new StateV2NotInitializedError(...)`。`StoreNotInitializedError` 是**有类型**的（`store/types.ts:151-156`，`code='store-not-initialized'`），此处却做字符串嗅探；任何消息里恰好含 "not initialized" 的实现错误都会被改写成 `state-v2-not-initialized`，原始错误被替换（错误吞噬）。
- **影响**：诊断被误导（运维按"跑迁移"处理一个真实 IO/解析错误），栈信息丢失。
- **建议**：`import { StoreNotInitializedError }` 用 `instanceof`/`code` 判定（`stateCodec` 抛的是 `StoreCorruptError`，类型已足够区分）。
- **置信度**：**确定**（错误改写路径）；误命中场景**推断**。

### P3-1 `mutation-authority.ts` 残留重复/孤儿注释 + 每次取 getter 新建适配器

- **file:line**：`packages/evolution-core/src/mutation-authority.ts:66-67`（孤立注释紧贴 class doc）、`40-43`（`get mutationLock()` 每次 `new HybridMutationLock(new TargetMutationLock(...))`）
- **证据**：66 行注释 "Read the authority's fence adapter from a context; undefined means no authority is mounted." 悬空在 `TargetMutationLock` 文档之前，与上下文无关；`mutationLock` getter 每访问一次分配两个对象（`TargetMutationLock` 无状态，可缓存）。
- **影响**：注释漂移误导读者；热路径上无意义分配（量小）。**建议**：删孤儿注释，getter 结果缓存或类字段。**置信度**：确定。

### P3-2 `state-store.ts` 文件名与内容不符（自认命名债）

- **file:line**：`packages/evolution-core/src/state-store.ts:1-12`、`44-64`
- **证据**：文件只有 `evolutionRoot`/`evolutionHome` 两个纯路径函数，注释自述 "PATH HELPERS ONLY — despite the file name there is no store here … the audit records the mismatch as known naming debt"。
- **影响**：读者按名字找 store；import 面扩大命名债。**建议**：既然已到"架构优化"批次，改名为 `home-paths.ts` 并保留一个 re-export shim 一个版本后删。**置信度**：确定。

### P3-3 `state/storage.ts` 孤儿注释块（声明式文档未挂到任何符号）

- **file:line**：`packages/evolution-core/src/state/storage.ts:109-119`
- **证据**：`/** Claim lifecycle (S3.3): pending →… */` 之后紧跟两个空行和 `declare module`（122），没有函数/类型承载这段文档；真正实现已拆到 `document.ts`/`storage.ts` 顶部的纯函数。
- **影响**：文档与实现两处，易漂移。**建议**：并入 `canClaimPending` 组或删除。**置信度**：确定。

### P3-4 v1/v2 provider 的 review stamp 来源不一致

- **file:line**：`packages/evolution-core/src/state/store.ts:137-142`、`state/document.ts:150`；对照 `state/v2-provider.ts:153-155`
- **证据**：v2 `saveReviewState` 显式传 `options.now?.() ?? Date.now()`；v1 走 `saveReviewInDocument(document, sessionId, record)` 缺省 `Date.now()`，v1 provider 无 `now` 注入口。
- **影响**：仅测试/同进程可注入时钟的一侧可确定性复现淘汰顺序；跨介质行为在时钟边界上不可比对。**建议**：`StateStoreOptions` 增加 `now`，与 v2 对齐。**置信度**：确定。

### P3-5 `writeStateStoreSnapshot` 对无 `createTextIfAbsent` 后端是检查后写（TOCTOU）

- **file:line**：`packages/evolution-core/src/state/store.ts:61-74`
- **证据**：`exists -> throw`；`if (io.createTextIfAbsent) write; return`；再 `exists -> throw`；`writeText`。后端无 `createTextIfAbsent` 时最后一步不是原子 create-if-absent，两次检查之间可被另一写者插入并覆盖。
- **影响**：当前调用方（`migrateDomainToStore`/`activatePendingStateV2`）都在 `state.lock`（及 fence）内，风险被外层锁兜住；属"依赖调用方纪律"的隐性契约。**建议**：在 seam 层要求 `createTextIfAbsent`（或返回明确错误），不要静默降级。**置信度**：确定。

### P3-6 io 适配器注释与契约不符（"Never throws"）

- **file:line**：`packages/evolution-core/src/io.ts:173-177`、`191-194`
- **证据**：注释 "Never throws: a backend without a size probe means 'guard not applicable'"，实现 `io.size ? io.size(path) : Promise.resolve(null)`——只是"无探针时返回 null"，探针自身抛 EACCES 会照抛（契约 `io.ts:32-41` 明确要求"真实 stat 失败要外抛"）。
- **影响**：注释诱导调用方省略 try/catch。**建议**：改注释为"仅缺探针时降级，探针错误照抛"。**置信度**：确定。

### P3-7 run registry 对外返回内部可变行引用

- **file:line**：`packages/evolution-core/src/run-registry.ts:392`（`view()`）、`699-713`（`inFlight/find`）
- **证据**：`view()` 返回 `[...owned.values(), ...foreign.values()]` 的原对象引用；`find()` 直接返回 `owned.get ?? foreign.get`。`RunRecord` 字段可变，`owned` 的同一对象还被 `settle/stage` 原地修改。
- **影响**：任何调用方改返回值即改内存真值（跨平面裁决会以此为准），且可见撕裂读。**建议**：读面返回浅拷贝/冻结（`Object.freeze`），或在写入侧用不可变替换。**置信度**：确定。

### P3-8 `parseIndex` 不校验 `kind` 为本构建的 `RunKind`，保留上限按任意 kind 分组

- **file:line**：`packages/evolution-core/src/run-registry.ts:312-322`、`394-407`
- **证据**：只检查 `typeof record.kind === 'string'`（315），`ter`/未知 kind 行进入 `records`；`capped` 用 `perKind: Map<RunKind, RunRecord[]>` 分组，每 kind 各留 `maxRecords` 条。
- **影响**：手工/未来版本写入的任意 `kind` 行被当一类保留，历史文件可缓增（上限变成 `maxRecords × kind 数`）；`supersedeKind` 等按 `kind` 过滤的逻辑会漏判。**建议**：已知 kind 白名单校验，未知 kind 归入 `foreign` 原样保留（与未知 state 的处理一致）。**置信度**：推断（取决于是否存在非本构建写入）。

### P3-9 `LiveHomeFence` 基类构造了一个永不使用的 `HomeAuthority`

- **file:line**：`packages/evolution-core/src/mutation-authority.ts:123-136`；`home-fence.ts:59-64`
- **证据**：`class LiveHomeFence extends HomeFence { constructor(...) { super({ home: homePath }) } ... }`，所有四个可观测方法都被 override 走 `current()`；基类构造仍 `new HomeAuthority({home})`（`home-fence.ts:60`），该实例永远不参与加锁，只是被分配。
- **影响**：死对象 + 读者误以为有两级 authority。**建议**：改组合（持 `get current()`）而非继承，或让基类接受 `authority` 注入。**置信度**：确定。

### P3-10 写路径内联 GC 拉长写临界区；且 `state.lock` 与 `.authority/home.lock` 双锁域并存

- **file:line**：`packages/evolution-core/src/store/store-kernel.ts:290-302`（fence 内 GC）；`state/index.ts:223-236` + `migrate.ts:204`（state.lock 域）
- **证据**：每 `gcEveryWrites`（默认 256）次写，在**同一把 home 锁内**同步执行 `collectGarbage()` 的两次全目录 `list` + 逐个 `remove`（332-376）；GC 失败被吞（`299-301`）。同时全族存在两个互不相关的锁域（`state.lock` 与 `.authority/home.lock`），锁序只能靠注释约定（见 P2-1）。
- **影响**：写延迟毛刺（GC 期间跨进程写入者等锁）；双锁域是 ABBA 的结构温床。**建议**：GC 改为读侧 tail 触发/低水位后台任务（不占写临界区）；`state.lock` 域并入 `TargetLockSet` 的 `state` key（`authority.ts:133-281` 已具备能力）。**置信度**：GC 位置**确定**；毛刺量级**推断**。

---

## 更优实现空间

1. **一个锁域替代两个**：`TargetLockSet`（`authority.ts:133-281`）已经是"每目标一把平台锁 + 进程内 FIFO 尾链 + 死主 repair"，`state` 完全可以成为一个 target key；`state.lock`（`state/index.ts:235`、`migrate.ts:184/204/374/457`）整体退役。收益：ABBA 类问题从根上消失，lock order 不再靠注释。
2. **run index 单介质化**：v2 激活后 `runs.json` 的 `parseIndex/serializeIndex/persist` 全链路（`run-registry.ts:295-478`）与 `StoreKernel` 的 CAS 并存，等于两套 RMW、两套错误语义、两种上限规则。直接用 `kernel.mutate({domains:['runs'], expectedHead})` 作为唯一写路径（`expectedHead` 已实现 CAS，`store-kernel.ts:245-247`），把 `persist` 的"合并在途行"逻辑移入 `change` 回调；v1 文件保留只读迁移期。
3. **锁所有权显式化**：把 `holdsTree()`/`CONTEXT`（`authority.ts:19,62,363-367`）换成显式传 `TreeLock`/`NestedToken`；`MutationAuthority.mutationLock` 不再"探测上下文"，而是由调用链传入。收益：detach 写不再可能自认为持锁，可测性也高一个量级。
4. **错误分类替代字符串嗅探**：store 层已定义 `StoreNotInitialized/StoreCorrupt/StoreConflict` 类型（`store/types.ts:140-183`），但消费者仍在比字符串（`v2-provider.ts:99`、`run-registry.ts:488`、`authority.ts:116` 的 `isBusy` 正则、`state/index.ts:146` 的激活消息）。建议统一 `code` 判据；`isBusy` 依赖平台错误消息文本（`authority.ts:114-117`）是最脆的一处，应在平台契约中暴露 `code`。
5. **崩溃恢复的统一"裁决记录"**：run 终态、orphan 升级、cancel 落盘目前是三套写法（`settle`/`settleRecovered`/`cancel`+`void persist`）。可引入一条单调 `(epoch, verdict, pid)` 记录 + 读时收敛，一处写入、多处只读，替换三处近似逻辑。
6. **读侧可用性分级**：`query` 把"暂时读不到 head"与"内容哈希不符"混为 `store-corrupt`（P2-3）。建议三层：`not-initialized / unavailable(retryable) / corrupt(fail-closed)`，让 `/evolution` 读命令能区分"重试"与"报修"。

## 架构判断

写内核的**方向是对的**：单点 `HomeAuthority` + 平台 `withFileLock`、MVCC 内容寻址 + 单 head 原子替换、lock-free 读、`MutationLockPort`/`StoreWriterFence` 抽象，这些把"崩溃原子性"和"互斥"分离得很干净，且平台侧没有另起炉灶（`io.ts:386-416` 的自述与实现一致）。

问题集中在**三个收口没做完**：

1. **例外路径的收口**：`begin` 的"写穿"承诺被 `persist` 的吞错破掉；`settleOrphan` 的返回值不反映落盘；`cancel` 的持久化是 fire-and-forget。这四处都是"主路径正确、异常路径静默"，正是本族历史上跨平面 bug 的同一形态（0.19.0/0.19.1）。
2. **所有权判定的收口**：ALS 判"我持锁"把"上下文存在"当"物理持锁"，是窄腰级的可绕锁口；锁序又分成 `state.lock` 与 `.authority/home.lock` 两个域，靠注释约束。
3. **介质收口**：legacy 文件介质与 v2 MVCC 并存期，`runs.json`、`state/store.json`、`lease/*.json` 各自实现 RMW/上限/修复，同一纪律默认了 4 份实现；一旦 v2 激活，legacy 写路径应拒绝而不是"尽量正确"。

优先级建议：P1-1/P1-2/P1-3 一轮修完（都在 run-registry，且都有明确的"失败要可见"改法）；P2-1/P2-2 属结构性，建议与"单锁域 + 显式锁所有权"同一批做，避免只修表象。

## 未覆盖/存疑

- **未读平台 `withFileLock` 实现**：`harness-rc5/packages/evolution/evolution-platform/src/values-fs.ts` 只是转出，真正的 `@deepseek-ai/dsh-atomic-write` 包源码未定位/未读。因此以下几项**未证实**：锁文件记录体格式（关系 P2-4 是否会误删活锁）、`waitMs` 默认值、同进程重入语义（关系 `state.lock` 嵌套行为）、平台自身的死主清理协议。建议后续拿到 `atomic-write` 源码复核 P2-4。
- **未读**：`store/scoped-text-io.ts`、`store/scoped-tree-io.ts`、`store/tree-manifest.ts`、`store/activation-guard.ts` 之外的 `state/conformance.ts`、`state/domain/index.ts`、`state/record-contract.ts`、`state/migrate.ts` 1-170/330-355 行；这些文件是 store 的主要调用方/契约面，可能掩盖或放大本文的结论（尤其 scoped-* 是否在 fence 内调用 kernel.mutate、tree-manifest 是否触发 P2-5 的实际路径）。
- **未读测试内容**：只列了 `tests/store/*.spec.ts`、`tests/state/*.spec.ts`、`run-registry.spec.ts` 等文件名，未逐条读断言；本文的"确定性"来自实现与接口注释的交叉印证，没有测试断言作证。
- **未执行**：没有跑测试/复现脚本（约束禁止改状态）。P2-3 的 Windows 瞬态、P2-1 的 ABBA、P1-1 的跨平面并写均未实测。
- **部分推断**：`evolution-merge` 的 `homeFence` 在真实组装中是否可能为 `undefined`（P1-1 严重度依赖）；`settle()` 对 foreign 行的静默丢弃是否已有生产调用方（未做全仓调用图穷尽，只查了直接符号）；`LeaseStore`（`lease-store.ts:81-109`）跨进程 acquire 依赖 `io.transact` 的 `processScope`，而 `MutationAuthority` 构造时未校验 `io.processScope`（`mutation-authority.ts:61`）——本族 `io-node` 自述 `single-process`（`io.ts:478`），若共享 HOME 的两个平面都跑 merge，lease 可能双发，**此项列入存疑，未定级**。
- **平台对照范围**：仅比对了 8 个核心文件的镜像/rc.5 一致性；`evolution-platform` 的 `connection.ts`、`storageDomain.ts` 未读，`state/domain` 提供者的域存储语义未审计。
