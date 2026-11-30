# 09 最优重构蓝图：单产品、单事务、单表面

> **2026-11-30 产品层面 Superseded**：新包替换旧 family 的路线已终止；见 `20-rollback-decision-and-new-plan.md`。本文只保留为架构目标/失败实验参考，不再作为执行依据。旧 family 继续生产。

本文件回答一个问题：如果**不把短期工程量作为约束**，允许大范围重写和重构，插件族与平台接缝应该长成什么样，才能同时得到鲁棒性、可维护性、可读性、可扩展性，并把 bug/屎山压到最少。

它不复述 7 份审计报告，也不逐条打补丁。它先给出目标形态，再证明这个形态为什么能让绝大多数 P1/P2 **在结构上消失**，最后给出数据迁移、平台改动、实施顺序和验收。

> **2026-11-30 修订（Supersedes 平台改动部分）**：本插件是**纯插件侧方案**，不得修改平台源码、不得要求新增平台公开 API、不得 fork 平台原语。本文中“要求平台增加 fsync/writeBytes/durable atomic”的条目（§4.3、§I2、§objects fsync 等）不再执行；纯插件侧替代设计见 `14-pure-plugin-side-architecture.md`：object 用文本信封经 `writeTextAtomic` 存取，skill 只支持 UTF-8 文本，durability 只承诺进程崩溃域，不承诺掉电。其余“单产品/单事务/单表面”目标继续有效。

## 0. 决策摘要

目标形态：

- **1 个产品包**：`@lmzhen/dsh-evolution`，同时提供 host 插件与 client 插件；内部 6 个模块。默认一个 host 插件入口；若产品保留 agent preset 分层，同一代码/同一 operation 表复用，不做第二套实现。
- **1 个引擎包**：`@lmzhen/dsh-evolution-engine`，只保留 vendored engine 与 subprocess 边界。
- **1 个安装描述包**（若平台仍要求独立 bundle）：5 行 patch，只插入一条 host 插件 row，不含业务代码。
- **1 个私有 testkit**：不发布。
- **1 个 StoreKernel / 1 套事务 API / 1 个 state provider / 1 个 IO 出口 / 1 个 runtime root / 1 张 operation 表 / 1 份 locale + fallback / 1 个 client 插件 / 1 套 invariant gate**。
- **1 个 append-only 事件日志**（不可变 segment，不做 MVCC）；其余所有持久状态都在同一个 store。
- **0 个 sidecar 文件、0 个私有 fence/锁、0 个第二套原子写、0 个 legacy 运行时 provider、0 个手写 fallback 表、0 个重复 selector**。

它对应审计的 **19 条 P1、44 条 P2、41 条 P3**；P1 在结构上消失，P2 大部分随删除消失，P3 只剩文档/命名级清理。

### 0.1 与 08 框架的关系

09 是 08 的**长期极限解**，在几个 08 留了 staged/可选的地方做明确选择：

- 08 允许 state provider 迁移期 2 套；09 运行时只保留 **1 个 store provider**，legacy 只作为一次性导入器，2 套仅存在于迁移窗口。
- 08 把 manifest 的“诊断/权威”作为待决；09 选择 **manifest 为权威，materialized 文件为投影**。
- 08 保留 `evolutionActivationReady` 启动屏障；09 通过 **一个 runtime root/一行插件** 从根上消除并行 row 的抢跑，因此不需要该屏障。
- 08 的“五域”仍是分析模型；09 的“kernel/shared/domains/surface/runtime/client”是落地模块，二者是同一组约束的不同粒度。

为什么这是整体最优：

1. **状态空间最小**：当前 3 套 state provider、2 个 IO provider、多套锁/租约、多个 sidecar、2 套 selector/fallback，组合数远大于代码量。每减少一个独立介质/权威，就减少一整类 P1/P2。
2. **正确性只在一个地方**：事务提交、head 发布、tree manifest、恢复收敛都只在 kernel 里实现一次；domain 不再各自处理原子性/锁/回滚。
3. **契约只在一个地方**：operation 表同时生成命令、工具、路由、UI action、fallback、locale key 和 parity test；不再有第二份表漂移。
4. **组合只在一个地方**：一个 runtime root 创建所有模块；不再依赖 loader 并行 row 的时序，不需要 `evolutionActivationReady` 这类启动屏障。
5. **平台边界只在一个地方**：IO/原子写/锁/凭据/路由/locale 只经 runtime 的平台适配层；插件内不再出现 `node:fs`、`withFileLock`、第二默认 provider。
6. **可读性来自删除**：一个包、六个模块、一个事务 API、一个 operation 表，比 20 个包、几十个 service、上百个 gate 更容易读懂。
7. **可扩展性来自约束**：新增领域=新增 schema + 事务脚本 + operation；不新增包、provider、锁、fallback 表。
8. **长期最优而非局部最优**：不保留“兼容层/旧 provider/第二套实现”来换短期交付；一次性迁移旧数据，然后删除旧路径。

非目标：

- 不做分布式存储/多主复制；本系统是单机 home。
- 不把 vendor engine 重写；它只作为受管子进程。
- 不做全量事件溯源；immutable commit + 当前状态快照更简单。
- 不做通用工作流/插件框架/ORM。
- 不为“以后可能”保留可选 provider；需要时再加，且必须有 ADR。

## 1. 从第一性原理到结构约束

08 的十条不变量直接推出目标形态，而不是先画架构再找理由：

| 不变量 | 结构约束 |
|---|---|
| I1 单写者全序 | 一个 `HomeFence`，一个 kernel 提交入口；domain 不得自己开锁 |
| I2 确认即可恢复（进程崩溃域） | 一个事务提交协议：文本信封对象→commit→head，依赖平台 atomic rename；无 fsync，掉电不承诺；domain 不得先写业务文件再“补提交” |
| I3 原子可见 | immutable commit + head 指针；读者只读 head |
| I4 收敛恢复 | 一个 `converge()`：head 是唯一真相，派生文件/缓存可重建；没有 undo/recover 两套 |
| I5 单一权威 | 一个 state provider、一个 IO 出口、一张 operation 表、一份 locale/fallback、一个 selector |
| I6 失败显式 | 一个 typed failure/read-state 模型；禁止 catch→空/legacy/success |
| I7 生命周期完整 | 一个 runtime root；消费者是内部模块，不是并行 Cordis row；没有 readiness service |
| I8 边界纪律 | 平台只提供 fs/atomic/lock/credentials/connection/locale/slots；插件内零第二套 |
| I9 证据同层 | 一套 invariant gate + fault injection + operation parity + 真实宿主；不用代理指标 |
| I10 复杂度付租 | 一个产品包、六个模块；每个兼容/迁移/旧 provider 都有到期删除 |

**最自然的实现不是“更多抽象”，而是“更少独立事实”。** 事务、权威、表面、生命周期、平台接缝各只有一个，是这套系统的最小充分结构。

## 2. 目标仓库与模块

### 2.1 包

```
packages/
  evolution/                    # 唯一产品包，host + client
    src/
      kernel/                   # 持久化基座：home/store/tx/tree/recovery/gc/io/errors
      shared/                   # 纯类型、ID、Result/错误码、无 IO
      domains/
        skills/                 # skill tree、history、health、materialize
        merge/                  # merge runs/decisions/reports、engine adapter
        curation/               # review/curator/approval/queue
        activity/               # event log、feedback、usage、learning graph
        discovery/              # session projections/snapshots
        memory/                 # memory documents/tools
      surface/                  # operation 表、commands/tools/routes/UI contracts、locale/fallback
      runtime/                  # 组合根、平台适配、diagnostics、config
      client/                   # 唯一 client plugin（panels/state/api）
      index.ts                  # host plugin entry
      client.ts                 # client plugin entry
    cordis.patch.yml            # 若平台要求，唯一 bundle descriptor
  evolution-engine/             # vendored engine + subprocess adapter boundary
  evolution-testkit/            # private：内存 kernel、fault harness、fixtures
```

发布物只有两个逻辑包（engine 是 vendor 边界），安装描述包若存在也只是元数据。**当前 20 个包全部合并/删除**，不是保留为“兼容包”。

### 2.2 内部依赖规则

```
shared        ← 不依赖任何模块（纯类型/Result/错误码）
kernel        ← 只依赖 shared，不依赖任何 domain/surface/runtime/client
domains/*     ← 只依赖 kernel + shared；domain 之间只通过显式接口
surface       ← 依赖 domain 的用例接口 + operation/shared 类型；不直接读写文件
runtime       ← 依赖 kernel/domains/surface/shared + 平台适配
client        ← 只依赖 surface 的 operation/contract + shared 类型；不依赖 host/fs
```

用 TypeScript project references + dependency-cruiser/oxlint 规则强制：

- `kernel/**` 不得 import `domains/**`、`surface/**`、`runtime/**`；
- `domains/**` 不得 import `node:fs`、`surface/**`、`client/**`；
- `surface/**` 不得 import `kernel` 的私有实现，只能 import domain 的用例接口；
- `client/**` 不得 import `kernel/domains/runtime`；
- 只允许一个公开入口 `index.ts` / `client.ts`；内部深 import 由 lint 拒绝。

### 2.3 公共面

- Host：`export default EvolutionPlugin`（一个 Cordis 插件），最多再 export `Config` 类型。
- Client：`export default EvolutionClientPlugin`。
- Engine：只 export `screen` / `selectCandidates` / `pairKeyOf` 等纯边界；不 export vendor 内部。
- 没有 1,480 个值导出；没有 `as unknown as {provide}` 的 service 形状；没有跨包重复类型。

### 2.4 代码级风格（用于“少 bug/易读”）

- **纯函数核心，命令式外壳**：decision/transition/query 尽量是纯函数；IO、时间、ID、事务在 runtime 注入。
- **显式依赖**：内部模块由 `createRuntime` 构造并传参；不用 service locator、不把 `ctx` 抓进 domain、不在构造函数冻结 IO/fence。
- **schema-first**：输入/durable record/operation 都有 schema；类型由 schema 推导；边界只校验一次。
- **typed failure**：结果用 `Result`/`Failure`；异常只用于 bug；禁止 catch→空/legacy/success；禁止用错误消息正则分类。
- **封闭状态**：tagged union + `assertNever`；禁止 boolean 组合表达状态。
- **无全局可变状态**：一个 runtime 对象；时间/ID/随机数走端口；测试可确定。
- **小文件/小函数**：目标单文件 ≤400 行、单函数 ≤80 行；超出即拆模块/事务脚本。
- **生成物隔离**：generated/ 只由生成器写；手写代码不 import 生成器内部。
- **注释讲约束**：为什么/不变量/失败语义；不复述代码。
- **无深 import**：只走包入口/模块公开接口；依赖规则由 lint 强制。

## 3. Kernel：一个事务，一个真相

### 3.1 Home 布局

```
<home>/evolution/
  store/
    head.json                 # { schema, generation, commit, parent, checksum }
    commits/<commitId>.json   # 不可变：domain roots、opId、actor、时间、checksum
    objects/<sha256>          # 不可变：文本/二进制/大报告/skill 文件 blob
    tmp/                      # 仅本次事务的临时文件；崩溃后可删
  log/
    segments/<seq>.jsonl      # 不可变事件段；按批写入，轮转/保留
    index.json                # 可选：段边界/最早可用 seq
  materialized/               # 派生文件树（skills 等），可从 store 重建
  migrations/
    <version>.json            # 一次性导入记录/校验和；成功后只读
```

`materialized/` 和 `log/` 是投影/日志，不是业务状态权威；没有 `state/domain`、`runs.json`、`feedback.json`、`reports/`、`domain-map.json`、`projection-journal.json`、`view-snapshots.json`、`.bak`、`.lock` 兄弟文件（跨进程锁由平台 `withFileLock` 在 home 级维护，不暴露为业务文件）。

### 3.2 事务 API

```ts
interface StoreKernel {
  /** 当前 head 的只读快照；无锁。 */
  read(): HeadSnapshot
  /** 查询一个 domain 根/对象。 */
  query<T>(view: View<T>): T
  /** 单事务：validate → write objects → commit → publish head。 */
  transact<T>(spec: TxSpec, run: (tx: Tx) => Promise<T>): Promise<T>
  /** 启动/手动收敛：head 是真相，派生文件/缓存按需重建。 */
  converge(): Promise<ConvergeReport>
  /** 后台 GC；不在写路径内联。 */
  gc(policy: GcPolicy): Promise<GcReport>
}

interface TxSpec {
  /** 需要读的 domain；用于冲突检测/根收集。 */
  reads: readonly DomainId[]
  /** 写后必须发布的新状态。 */
  writes: readonly DomainId[]
  /** 乐观并发：期望的 head；不匹配返回 typed conflict。 */
  expectedHead?: CommitId
  /** 幂等键：同一 operation 重试返回已提交结果。 */
  idempotencyKey: string
  actor: Actor
}

interface Tx {
  get<T>(domain: DomainId, key: string): T | undefined
  put<T>(domain: DomainId, key: string, value: T): void
  delete(domain: DomainId, key: string): void
  blob(bytes: Uint8Array): BlobRef
  /** 只有 commit 成功才可见。 */
  commit(): Promise<CommitId>
}
```

关键点：

- **domain 不直接写文件**；只操作内存事务视图。
- **所有 domain 一次提交**；run/report/skill/queue 不会出现“一半已写”的状态。
- **expectedHead 乐观并发**；长操作不持锁，冲突时重读/重算。
- **idempotencyKey** 让重试安全；commit 记录 opId，重复提交返回同一结果。
- **objects 先于 commit 写入并 fsync**；commit 引用对象；head 最后发布。
- 读只读 head；不需要共享读锁。

### 3.3 提交协议

```
1. validate spec（expectedHead 若给）
2. write objects to tmp (content-addressed, fsync)
3. rename tmp objects into objects/ (idempotent)
4. acquire HomeFence (platform withFileLock)
5. re-check head == expectedHead（若给）
6. write commit JSON (fsync)
7. write head.json atomic + fsync (platform durable atomic)
8. release fence; ack
```

崩溃语义：

- 2/3 崩溃：孤儿对象，GC 删除；无可见状态。
- 4/5 崩溃：未写 commit/head；旧 head 可见。
- 6 崩溃：commit 孤儿；GC 删除。
- 7 崩溃：head 指向旧或新；commit 已持久，要么可见要么旧；重试幂等。
- ack 前 head 未持久：调用者未收到成功，可安全重试。

这就是 I2/I3/I4 的实现，不需要 WAL/undo 两套。

### 3.4 Tree、manifest、materialization

Skill tree 不再用 unit journal/undo/recover 三套：

- 一次 skill 写 = 一组 blob（文件内容）+ 一个 `TreeManifest`（path→blob/mode/hash）+ metadata。
- manifest、metadata 与 queue/report 在**同一个事务**提交；commit 即发布。
- materialized 文件树是**派生投影**：`Materializer` 从 manifest 写文件，完成后写 `materializedAt` 标记；崩溃/失败后 `converge()` 重建。
- 所有内部 reader 读 manifest/blob；外部工具（平台 skill loader、用户文件浏览）读 materialized 文件；runtime 在 materialization 完成前不暴露“技能已可用”。
- undo = 从历史 manifest 生成一个新事务，提交旧内容为新 commit；没有单独的 undo 状态机，也没有“先 journal 后 snapshot”的顺序。
- 历史版本是 commit/domain 记录；不需要 `.unit-*` 文件、unit journal、snapshot 文件。

这直接删除 02-P1-1/2、02-P1-3、01-P2-5、05-P3-1 这类问题。

### 3.5 恢复与收敛

唯一恢复入口：

```ts
converge() {
  head = readHead()
  // 1. 校验 commit/objects；缺失则 fail closed
  // 2. 重建派生索引/缓存（tree materialization、query indexes）
  // 3. 扫描非终态 run/queue：按 operation 规则标记 failed/可 resume
  // 4. GC 孤儿对象/过期段（后台）
}
```

没有“recover 只认 prepared、undo 只认 journal”的分叉。任何写事务要么提交，要么未提交；已提交的由 head 发现。

### 3.6 GC 与保留

- 对象 GC：从 head 可达集做 mark-sweep；commit 保留最近 N 代/按 domain 策略。
- reports/run 保留：一个 `RetentionPolicy` 表，按 domain/prefix 定义 `keep/trigger`；生成 `STORE_LEDGER` 和清理逻辑同源。
- GC 只在后台/维护操作运行，不在写临界区内联；失败不破坏已发布 head。
- 日志段按大小/时间轮转，独立保留。

### 3.7 事件日志

- `log/segments/<seq>.jsonl` 是不可变段；一个批次一个段，不追加写。
- 单写者：runtime 的 EventLog 在 HomeFence 下分配 seq/写段；高吞吐可批量。
- 读取按 seq/offset；保留按段删除；损坏段可跳过并报告。
- activity/feedback/usage/audit 中“必须可靠”的记录进 store；纯遥测/高频事件进日志，best-effort 有明确边界。
- 一份日志实现，不再有各包私有 event 文件。

### 3.8 错误与读状态

```ts
type Failure = {
  code: ErrorCode            // 生成到 TS + locale
  kind: 'user'|'conflict'|'unavailable'|'corrupt'|'bug'
  retryable: boolean
  context: Record<string, string|number>
}
type ReadState<T> =
  | { kind:'ok'; value:T }
  | { kind:'not-initialized' }
  | { kind:'unavailable'; retryable:true; cause:Failure }
  | { kind:'corrupt'; cause:Failure }
```

- 失败在 kernel/domain 边界只映射一次；上层不得 catch→empty。
- UI/命令按 `code` 本地化；诊断包含 code/context/commit id。
- 没有“错误消息正则分类”。

## 4. Domain：事务脚本，不是文件 RMW

### 4.1 Schema 与 domain 注册

- 每个 domain 一个 Zod（或等价）schema + codec；`DomainId` 是封闭联合。
- 记录键是命名空间字符串：`skill/<name>`, `merge/run/<id>`, `merge/report/<id>`, `curation/<id>`, `discovery/<session>`, `memory/<id>`, `usage/<id>`。
- 状态变化必须通过 `tx`；domain 不 import `node:fs`、不持锁、不写临时文件。
- 迁移：schema version + `migrate(record)` 纯函数；store 加载时逐记录迁移或一次性迁移。

### 4.2 Skills

- `SkillService`：create/update/delete/merge/history/undo/health。
- 写 = 一个事务：tree manifest + metadata + history + queue + report（若有）。
- 读 = `query` 视图：list/get/history；无锁。
- materializer 只负责把 manifest 投影到文件；失败可重试，不改变权威。
- health 是派生查询/缓存，不是独立文件；缓存可重建。

### 4.3 Merge

- `MergeService` 拥有 run 状态机：
  `queued → screening → deciding → authoring → staged → verifying → committing → done | failed | cancelled`。
- 每个状态转换是事务；外部模型/engine 调用在事务外：
  1. 提交 run “in progress” + 输入快照引用；
  2. 调 engine/模型；
  3. 提交结果（expectedHead/run revision）；冲突 → stale/重试。
- scan 的候选/决策可以批量提交，避免 O(n²) 全量重读；查询用索引 view。
- 报告：body 作为 blob，metadata（totals、digest、runId、timings）在同一个终止事务；Markdown 按需派生。
- 一个 `MergeRuntime` 工厂构造全部 ports（scan/candidates/approve/resume 共享），不存在 `resume` 漏字段。
- 一个 `UnitTransaction` 实现；recovery 与生产共用同一工厂。
- 一个 selector：只在 `merge/engine` adapter 内实现；engine worker 只返回候选，host 不复制；测试直接测 adapter 的生产路径。
- engine worker 协议：有版本号的 envelope、timeout/cancel/stderr 尾收集；host 不把 engine 加载进主进程。

### 4.4 Curation / Review / Approval

- 一个 `CurationService`：pending/approve/reject/expire/apply；状态机记录在 store。
- 审批是事务；长模型调用不持锁；用 record revision/expectedHead CAS 做乐观并发。
- 不再有 review-state lease、file lock、per-package serial；HomeFence + CAS 已足够。
- 审计事件写 append log；决策记录写 store；两者不双写同一事实（store 是权威，日志是投影）。

### 4.5 Discovery / Activity / Memory / Usage

- Discovery：会话/视图快照是 store domain；typed `absent/ready/stale`；写失败不冻结会话，读取按状态降级；没有三个 sidecar 文件。
- Activity：事件日志 + 学习图投影（store domain）；高频遥测 best-effort；没有私有 fence。
- Memory：文本/大对象走 store blob + domain；query/context 从 store 读；没有 `.bak`/独立文件。
- Usage：计数器/质量分数是 store domain；聚合查询/缓存可重建；没有独立 `usage.json` 串行。

### 4.6 长操作模式（统一）

```
read snapshot (no lock)
  ↓
commit run "started" (expectedHead)
  ↓
external call (model/engine/user)
  ↓
commit result with expected revision/head
  ├─ conflict → reread/re-evaluate (idempotent op id)
  └─ success → done
```

任何需要外部 IO 的操作都不得持 HomeFence；写临界区只覆盖 commit 阶段。这样锁序、长耗时、HMR 取消都自然。

## 5. Surface：一张 operation 表

### 5.1 Operation 定义

```ts
defineOperation({
  id: 'merge.scan',
  input: ScanInput,
  output: ScanResult,
  kind: 'command+tool+route+ui',
  authorize: 'owner',
  confirm: false,
  command: { name: '/evolution merge scan', fallback: true },
  tool: { name: 'evolution_merge_scan' },
  route: { method: 'POST', path: '/merge/scan' },
  ui: { panel: 'merge', action: 'scan', label: 'merge.scan.label' },
  run: (rt, input) => rt.merge.scan(input),
})
```

- operation id 是唯一键；command/tool/route/UI action 从同一记录生成。
- 生成器产出：host command 表/help、tool schema、route 注册、client RPC 方法、UI action 注册、fallback、locale key、parity test。
- 没有手写第二份 fallback 表；没有 command 与 UI 各自拼接的 surface。

### 5.2 输出本地化

- handler 返回结构化 `{ messageId, values, data }`；不返回中文/英文拼好的字符串。
- surface 根据请求 locale 渲染；同一个 catalog 供命令、工具回执、UI 使用。
- request locale 来自平台请求上下文（见 §7）；无上下文时用设置，但**记录来源**，不另造语言状态。
- 静态扫描：domain/surface 源码中不得出现 CJK 字面量（catalog/generated 除外）。

### 5.3 Fallback

- 每个 operation 的 `command.fallback` 由表生成；命令/工具/route 若缺失，诊断/读取视图使用同一 fallback。
- 一个表、一个生成器、一个测试；删除 `merge-ui/fallbacks.ts`、手写 `command-fallback.ts` 和 host `view.commands` 的并集逻辑。

### 5.4 Client

- 一个 client plugin，一个 operation client，一个查询缓存。
- 通用状态机：`idle/loading/ok/empty/error/refreshing`；所有 panel 复用，不在每个 panel 手写竞态。
- merge/history/settings/pending 都从 operation/query 读；切换 tab 时按 revision/head 失效，不静默用旧缓存。
- locale 来自平台 client locale；不再自造 `bind`/fallback 层。
- UI 组件按 panel 分文件，单文件 ≤400 行；大 panel 懒加载。

## 6. Runtime：一个组合根

### 6.1 一个 host 插件

```ts
export const name = 'evolution'
export const inject = ['fs', 'connection', 'credentials', 'settings', 'tools', 'commands', 'uiSlots']
export const Config = EvolutionConfig

export async function apply(ctx, config) {
  const rt = await createRuntime(ctx, config)   // 1. platform ports
                                                 // 2. open store + migrate/converge
                                                 // 3. create domains
                                                 // 4. create surface
  ctx.effect(() => () => rt.dispose())
  rt.start()                                     // register operations/routes/tools/commands
}
```

- 内部模块由 `createRuntime` 构造并显式注入；不使用 Cordis service locator，不在构造函数抓 `ctx`。
- 一个 `Evolution` facade service（可选）仅供外部诊断/测试；内部不互相 `ctx.get`。
- **没有 `evolutionActivationReady` 服务**：没有并行 row，就没有启动屏障问题。
- 可选模块（memory/review/discovery）由 `config.modules` 开关；关闭时 operation 不注册，诊断显示 `disabled`，不出现 PENDING row。

### 6.2 HMR 与生命周期

- 一个插件 reload 整个 runtime：`dispose()` 先停止接收新 operation，取消/标记 in-flight run，关闭 kernel，最后注销 effects。
- 已提交状态在 store；未提交操作丢弃；run 记录保留为 `interrupted`，下次可 resume/重试。
- 一个 reload 不会出现“半套服务已重挂、半套旧服务还在”的状态。
- client plugin 同样一个 entry；dispose 撤销所有 slot/路由注册。

### 6.4 分层安装与 agent preset

当前家族有 all/host/预设层等多种安装形态，靠 YAML 行重复/互斥规则维持；这是 07-P2-4 和 bundle 复杂度的来源。目标默认：

- **一个安装入口、一行 host 插件**；`config.modules` 控制 memory/skills/merge/review/discovery 等能力的暴露；
- 不再有 all/host/preset 三套代码路径或三份 patch；
- 不再用“重复挂载失败”作为安全机制。

若产品上仍要求 agent preset 级隔离（只给某些预设暴露工具），那是平台 Layer 的产品能力，不是代码分叉：同一插件在同一 operation 表下按层挂载，启动时对 operation id 做**重复注册拒绝**；长期建议取消分层安装形态，把“要不要工具”变成配置而不是包选择。无论哪种，都不能退回“多套实现”。

### 6.5 诊断

- `diagnostics()` 返回一个 typed snapshot：store head/schema、materialization、modules、platform ports、pending migrations、engine version、log segments。
- doctor/commands/UI 从同一 snapshot 渲染；不各自手写 facts 表、不各自判服务可用性。
- 失败以 `Failure` 呈现，含 code/context/retryable。

## 7. 平台侧：只保留必要接缝

平台不是“另一个插件家族”，而是提供跨进程/跨平面原语的基座。目标平台接口由当前事实推出：

| 当前事实 | 目标 |
|---|---|
| `evolution-all/cordis.patch.yml:39-42` 同挂 node/platform 两个 IO provider | 删除家族 IO provider；kernel 只依赖平台 fs |
| `io-node.ts:41`、`io-platform.ts:206` 都声明 `default:true` | 只有一个默认文件后端 |
| `io.ts:634-742` 自带 `.bak` 原子写/重试 | 删除；只用平台 durable atomic |
| `@deepseek-ai/dsh-atomic-write` README：不 fsync | 纯插件侧：只承诺进程崩溃安全，不要求平台改动 |
| `connection.ts` 的 `tryRegister` 包装平台错误 | 平台 route 注册 fail loud + typed envelope |
| `host-locale.ts:16-20` 只读 settings 偏好 | 平台请求上下文提供 locale |
| `values-fs.ts` 只转出 `withFileLock` | 平台 fs/atomic 提供完整文件接缝 |
| `command-fallback.ts:27-44` 与 merge-ui 自写 fallback | operation 表生成唯一 fallback |

### 7.1 持久原子写（已被纯插件侧设计取代）

**本节不再执行。** 本插件不得要求平台新增 fsync/writeBytes/durable atomic；纯插件侧设计见 `14-pure-plugin-side-architecture.md`：

- object 用文本 JSON 信封经 `writeTextAtomic` 存取；
- skill 只支持 UTF-8 文本；
- 只承诺进程崩溃域；掉电不承诺，文档明示，不包装成“已解决”。

### 7.2 一个 fs，取消家族 IO provider

- 平台 `ctx.fs`（fs-local）是唯一文件接缝；family kernel 只依赖一个 `FsPort`（readText/writeTextAtomic/list/remove/exists；只读 readBytes 仅用于旧数据 UTF-8 校验）。
- 删除 `evolution-io-registry`、`io-node`、`io-platform` 两 provider 双默认：family 不再注册 IO provider，也不再自带 `.bak` 原子写。
- 平台 fs 不需要补齐任何新 API：object 写走文本信封；skill 只支持 UTF-8 文本；不要求平台 durable atomic。
- 这把 06-P1-1、01-P2-4/P2-10、05-P2-1 等 IO 尾部债一次性移除。

### 7.3 请求上下文（locale/requestId/actor）

当前 host command/route 没有统一请求上下文；命令输出只能读 settings，与浏览器 locale 分叉。目标平台提供：

```ts
interface RequestContext {
  locale: string          // 来自 UI/bootstrap/请求头，明确来源
  requestId: string
  actor: Actor
}
```

- connection route 和 command handler 都能拿到 `ctx.request`；
- family surface 用它渲染本地化结果；没有上下文时才读 settings，并在诊断中标明 fallback。
- 这解决 04-P1-1/P2-1，而不是再写一套 host locale 状态。

### 7.4 Connection/route 契约

- 平台 connection 注册路由时：重复路径/方法 **启动即 fail**；错误统一 typed envelope（code/message/context），不再由 family `tryRegister` 包一层。
- family 只声明 operation route，不自己实现 envelope/admission。
- 这解决 06-P2-1，并让 route parity 可生成。

### 7.5 Commands/tools 的结构化结果

- 平台 command/tool handler 接受 `RequestContext`，允许返回 `{ messageId, values, data }`；平台/客户端按 locale 渲染。
- 若平台暂不支持结构化结果，family surface 仍可在内部用 RequestContext 渲染；但目标应把“本地化输出”作为 command 契约的一部分。

### 7.6 Loader/UI/lifecycle

- 因为 family 只有一个 host row，不需要 loader 提供 row 排序/ready barrier；这是家族侧简化的关键。
- `ui-slots` 保持；一个 client plugin 注册所有面板/设置卡；dispose 必须可撤销。
- `credentials`/`settings` 保持；family 只存引用，不存 secret。

### 7.7 平台改动必须上游落地

原 goal 禁止 fork 平台。以上平台项应作为上游 ADR/PR：

1. durable atomic write；
2. binary/atomic fs port；
3. request context；
4. duplicate route fail + typed envelope；
5. structured command result/locale。

若平台短期不接受：family 可用现有公开 seam 实现降级（例如仅进程崩溃安全、settings locale fallback），但**不得在插件内复制平台原语**，也不得声称已满足 I2/I8。

### 7.8 安全与权限

- store/commit/object/log 文件统一 0600；home 目录 0700。
- secret 只经平台 `credentials`；store/log/report/diagnostics 不出现完整 Key；错误上下文不拼接 secret。
- route/command/tool 的授权与 actor 来自平台请求上下文；family 不自建权限系统、不读环境变量判断身份。
- 日志/报告写盘前做 secret 形态扫描（至少已知 key 名称/前缀）；诊断返回结构化字段，不回显请求体。

## 8. 19 条 P1 如何在结构上消失

| P1 | 目标结构中的处理 |
|---|---|
| 01-P1-1/2/3 legacy run | run 只存在于 store domain；无 `runs.json`；终态/取消都是事务；恢复按 head/run 状态收敛 |
| 02-P1-1/2 UnitKernel WAL/undo | 无 WAL/undo；tree manifest+blob 在同一事务提交；materialization 可重建；undo 是新事务 |
| 02-P1-3 manifest 非权威 | manifest 在提交中生成，读侧只读 head/manifest；派生文件是投影；若暂不切权威，明确 diagnostic-only |
| 03-P1-1 resume 漏 stageHooks | `MergeRuntime` 工厂唯一组装 ports；所有命令共用 |
| 03-P1-2 UnitTransaction 双源 | 一个 `UnitTransaction` 实例/工厂；recovery 与生产共用 |
| 03-P1-3 selector 双实现 | engine adapter 内一个 selector；host 不复制；测试测生产路径 |
| 04-P1-1 本地化半覆盖 | operation 返回 messageId；surface 统一渲染；catalog 一份 |
| 04-P1-2 fallback 双源 | operation 表生成 fallback；无手写第二表 |
| 05-P1-1 发现域冻结 | discovery 是 store domain；写失败是 typed unavailable，不冻结；无 sidecar |
| 06-P1-1 IO 双默认 | family 删除 IO provider；kernel 只依赖平台 `ctx.fs`/durable atomic |
| 07-P1-1 core 单包三层 | 一个产品包六模块；kernel/domains/surface/runtime/client 依赖规则强制；不再有 31k 行 core 三层 |
| 07-P1-2 3 providers | 只有一个 store provider；legacy 只作为迁移导入器，不是运行时 provider |
| 07-P1-3 ≥5 锁原语 | 一个 HomeFence + 一个 in-process serial kit；长操作乐观 CAS；无 lease/文件锁族 |
| 07-P1-4 门禁第二产品 | 一套 invariant gate（约 10 类），生成式检查；删除 69 个重复 verify 脚本 |
| 07-P1-5 vendored 测试 | engine 包自带测试，主 CI 一条 lane 调用；host 不复制 engine 逻辑 |
| 07-P1-6 client 复制 core | 纯函数在 `surface/shared`/kernel 公共纯模块；client 只 import contract；依赖规则 + 同名扫描 |

## 9. P2/P3 的处置

### 9.1 P2 大部分由结构删除

| 当前 P2 簇 | 目标处理 |
|---|---|
| sidecar/`.bak`/缓存/双 retention（01-P2、02-P2-1/2、05-P2-1/2/6） | 全部进 store domain；一个 retention policy；无 `.bak`/缓存文件 |
| 锁/租约/串行多份（01-P2-1/2/4/10、05-P2-5/6） | 一个 fence + 一个 serial kit；长操作 CAS；删除 lease/文件锁 |
| reports 双实现/单位（02-P2-1/2） | 一个 reports domain + blob；一个 retention 表；reachability 直接读 store |
| merge 性能/错误分类/假数据（03-P2-1..8） | 索引查询、批量提交、typed code、真实 timing；engine worker 协议 |
| locale/fallback/service 定义（04-P2、06-P2-1/2/3/4） | operation 表 + RequestContext + 一个 facade；无 env shim |
| YAML/未用导出/文档/scope/大文件（07-P2-1..7） | 一个包、一个 schema、生成文档、一个 scope、模块拆分 |
| P3 死代码/重复工具/注释 | 删除旧包即删除大部分；剩余随模块迁移清理 |

### 9.2 仍需保留的 P2（有 owner/expiry）

- 平台 durable atomic 未落地前的掉电边界；
- 迁移导入器的兼容窗口（一个 major 后删除）；
- client bundle 体积（若懒加载不足）；
- 旧 npm 包名的 deprecation 期；
- 引擎上游同步成本。

这些必须写入 80 风险登记册，带 owner/expiry/判据；不能变成“永久兼容层”。

## 10. 数据与发布迁移

### 10.1 旧 home 导入

1. 停 host；备份 `evolution/` 与所有 sidecar 到 `evolution.bak.<version>`。
2. 读取旧 `state/store-v2`（若已迁移）或 legacy JSON/domain/sidecar；逐 domain 转换。
3. 在一个/多个 target 事务中写入新 store；校验记录数、名称、hash、report 数、queue 状态。
4. 写 `migrations/<version>.json`（含源版本、校验和、时间）；启动新 runtime。
5. 失败：恢复备份；旧 host 仍可启动；**不双写**。
6. 成功一个 major 后删除导入器与旧格式文档。

### 10.2 仓库/发布迁移

- 新包与旧包不并行发布；分支完成重写后一次 major。
- 旧 20 个包标记 deprecated/不再发布；新安装只依赖 main + engine（+ bundle descriptor）。
- 一个版本线；engine 版本独立但 cohort 绑定。
- 发布 CI 从 20 tarball 矩阵改为 2+1；release evidence/cohort 相应简化。
- 旧包名保留一个过渡版本（仅重导出/提示），一个 major 后删除。

### 10.3 回退

- 数据：备份目录 + 旧安装包；回退=停新 host、恢复备份、装旧版本。
- 代码：新 major 的 migration 是单向门；回退窗口明确写在 release notes。
- 不提供“新 store 双写旧格式”；回退靠备份，不靠兼容运行。

## 11. 验证体系

### 11.1 测试金字塔

- **Kernel**：内存/文件两套实现；property tests；故障注入；并发读者/单写者；崩溃/重启；Windows rename。
- **Domain**：事务脚本测试；状态机；纯函数；schema/migration。
- **Surface**：operation parity（command/tool/route/UI/fallback/locale）；生成器 snapshot；无 CJK 扫描。
- **Runtime**：一个插件 boot；可选模块；HMR dispose/reload；诊断。
- **Real host**：fresh/old home、迁移、scan/merge/approve/undo、双 host、Key、非中文、UI 截图。

### 11.2 故障注入矩阵

对每个写事务，在以下点注入 crash/fail：

```
validate | objects-pre | objects-post | fence-pre | commit-pre
commit-post | head-pre | head-post | materialize-pre/mid/post
```

断言：重启后 head 可读；状态为 before/after；无半发布；无手工修复。

### 11.3 Invariant gates

一个 `invariants/` 清单，每个检查声明：

```ts
{ id:'I1', run: 'two-process-writer', mutation: 'remove-fence' }
{ id:'I2', run: 'ack-kill9', mutation: 'skip-fsync' }
{ id:'I5', run: 'duplicate-authority-scan', mutation: 'duplicate-selector' }
...
```

- `run-gates` 只执行声明；不再 103 个手写脚本。
- 每个 gate 有 mutation/负例证明它会红。
- claim→evidence 矩阵：每个不变量/用户可见 claim 指向 gate/测试/真机证据。

### 11.4 真实宿主验收

- fresh profile 安装 2 包；old home 导入；启动、诊断、scan、merge、approve/undo；
- 双进程读/写；崩溃重启；HMR；en/ja 命令/UI；Key 空/有/无效/清除；
- UI 截图与命令回执一致；无 P0/P1。

## 12. 度量与验收

结构验收：

- 发布逻辑包 = 2（main/engine）+ 可选 bundle descriptor；无 20 包矩阵。
- 1 store provider；0 family IO provider；1 runtime root；1 operation 表；1 locale/fallback；1 client plugin。
- 0 sidecar/`.bak`；0 第二套原子写/锁/secret/env shim；0 legacy runtime provider。
- 0 手写第二 selector/fallback/retention；0 重复 UnitTransaction。
- 0 硬编码 CJK 在 domain/surface（catalog 除外）。
- 0 未用导出（公共 API 白名单）。

行为验收：

- I1–I10 全部有 gate，且 gate 有 mutation 证明。
- 故障注入矩阵 100% 收敛。
- old home 迁移校验通过；回退流程演练。
- 双进程/崩溃/HMR/本地化/Key 场景通过。

长期指标：

- 产品包 LOC、最大文件/函数、模块依赖违规 = 0；
- gate/产品代码比、未用导出、过期债 = 0；
- P0/P1 复发率、平均恢复时间；
- 迁移窗口/旧包 deprecation 到期。

## 13. 风险、取舍、非目标

| 风险 | 影响 | 缓解 |
|---|---|---|
| 单包 blast radius | 一次改动影响全家 | 内部 project references + dependency rules；模块测试；可选模块隔离 |
| 单插件 HMR 重启全家 | 中断 in-flight | dispose 取消/标记 run；store 恢复；detached run 可 resume |
| 单 writer 吞吐 | 高频写排队 | 短事务、批量提交、append log、读无锁；benchmark |
| 旧数据迁移 | 丢失/不兼容 | 备份、校验和、dry run、回退演练 |
| 平台改动延期 | durable/request context 不达标 | 平台 ADR 优先；不 fork；明确边界；必要时临时只保证进程崩溃安全 |
| client bundle 变大 | 首屏变慢 | panel 懒加载/代码分割；measure |
| 大重写 | 长期不可用 | 按 kernel→domain→surface→runtime 顺序；旧包仅参考；不双写 |

非目标：微服务、分布式事务、全量事件溯源、通用工作流、ORM、插件内自建平台原语、为兼容而保留旧 provider。

## 14. 实施顺序

执行计划、当前差距矩阵、平台 ADR、Kernel 细节、workstreams 和里程碑见 [10-refactor-execution-plan](10-refactor-execution-plan.md)。本节只保留高层顺序；两者冲突时以 09 目标态为准，并由 10 记录执行偏差。

1. **平台 ADR**：durable atomic、fs bytes/atomic、request context、duplicate route/typed envelope、structured command result。先落平台，family 不 fork。
2. **Kernel 新包**：home/tx/tree/recovery/gc/log/errors + fault harness；用旧测试/新 property tests。
3. **数据导入器**：旧 store-v2/legacy/sidecar → 新 store；校验/回退。
4. **Domains**：skills → merge → curation → discovery/activity/memory/usage；每个 domain 带 schema/事务脚本/tests。
5. **Surface**：operation 表、生成器、commands/tools/routes/UI、locale/fallback；parity tests。
6. **Runtime/client**：一个 host plugin + 一个 client plugin；HMR/diagnostics；fresh/old home。
7. **Cutover**：一次 major；旧包 deprecate；删除旧代码/生成器/gates/docs；发布 2 包。
8. **收口**：invariant gates、claim-evidence、真机验收、metrics。

依赖：1 可并行 2；2→3/4/5；4+5→6；6→7→8。任何阶段不得双写/双 provider/双 runtime。

## 15. 明确删除清单

- 18 个包的包装层/重复实现（合并进 main 的 6 模块）；保留 engine/testkit/bundle descriptor。
- `state/domain`、`state/store` 两套运行时 provider 与迁移分支；只留 store-v2 + 导入器。
- `evolution-io-registry`/`io-node`/`io-platform` 双 provider；只留平台 fs 适配。
- 所有 sidecar 文件/`.bak`/缓存/私有 serial/lease/target lock 族；只留 kernel fence + serial kit。
- 两份 selector、两份 fallback、两份 retention、两份 locale、两份 UnitTransaction。
- `unit-journal`/`unit-snapshot`/`undo` 状态机；只留 manifest+blob+materializer。
- 103 个 gate/69 个 verify 脚本中的重复扫描；保留 invariant gate + 必要 fixture。
- 1,480 个导出中的未用面；只留一个 host + 一个 client + engine 公共 API。
- 旧 YAML 装配/多 bundle/多 row/多 scope；一个 bundle descriptor、一个 scope、一个版本线。

## 16. 文档与 ADR

建议同时写 10 个 ADR：

1. ADR-01 单产品包 + engine 包。
2. ADR-02 单 store/单 state provider，legacy 只做导入。
3. ADR-03 事务脚本 + 乐观并发，长操作不持 fence。
4. ADR-04 manifest 为 tree 权威，materialized 文件为投影。
5. ADR-05 operation 表为唯一 surface 源。
6. ADR-06 一个 runtime root/一个 host row。
7. ADR-07 平台原语唯一：durable atomic/fs/request context。
8. ADR-08 append log 用不可变 segment，不进 MVCC。
9. ADR-09 引擎 subprocess + 版本化协议，不复制 selector。
10. ADR-10 迁移单向门/备份/回退策略。

与现有文档：85 的 StoreKernel/HomeFence/无锁读保留；10/11 的五平面/目标架构更新为“kernel/domains/surface/runtime/client”；80 风险登记册承接本蓝图的 P2/P3；86/87 作为复核/真机证据；本文件是 09 目标态，不替代原始证据。

## 17. 结论

**实现最自然的方案不是给 19 条 P1 各写一个修复，而是把产生这些 P1 的 5 类多余结构删掉：**

1. 多余的状态介质 → 一个 store；
2. 多余的写路径 → 一个事务；
3. 多余的服务/生命周期 → 一个 runtime root；
4. 多余的事实源 → 一张 operation 表；
5. 多余的平台原语 → 只走平台 seam。

这样得到的系统更小、更慢变、更容易证明正确：P1 在结构上消失，P2 大部分随删除消失，P3 只剩文档/命名级清理。代价是一次大迁移和平台侧配合；但这是长期最优、整体最优的代价，而不是用补丁把债继续滚下去。

## 附录 A：全量编号覆盖

| 报告 | P1 | P2 | P3 |
|---|---|---|---|
| 01-core-store | 1,2,3 | 1–8 | 1–10 |
| 02-core-skill-platform | 1,2,3 | 1–4 | 1–4 |
| 03-merge | 1,2,3 | 1–8 | 1–11 |
| 04-commands-ui | 1,2 | 1–7 | 1–5 |
| 05-sidecars | 1 | 1–6 | 1–4 |
| 06-platform-seam | 1 | 1–4 | 1–3 |
| 07-architecture-debt | 1–6 | 1–7 | 1–4 |

合计：P1=19，P2=44，P3=41。P1 在 §8 逐条映射；P2/P3 的完整明细、证据和未覆盖项见 01–07 报告，本蓝图通过“删除对应结构”覆盖其处置，不重新逐条列 bug。
