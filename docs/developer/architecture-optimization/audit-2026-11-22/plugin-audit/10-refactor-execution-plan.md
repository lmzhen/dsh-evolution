# 10 重构执行计划与 Kernel 设计

> **2026-11-30 执行终止**：新包替换路线已回退；旧 family 继续生产。见 `20-rollback-decision-and-new-plan.md`。本文件保留为失败实验记录，不再作为执行基线。

本文件把 [09-optimal-refactor-blueprint](09-optimal-refactor-blueprint.md) 从目标蓝图落成可执行的工程计划：当前→目标差距、平台 ADR、Kernel 详细设计、workstreams/里程碑、迁移/验收/回退。它是重构期间的**执行基线**；09 是目标基线，08 是约束基线。

> 发布就绪与缺口见 `15-release-readiness.md`；GitHub all 形态调研见 `17-github-all-bundle-research.md`；能力面分组设计见 `18-surface-capability-grouping.md`；20 tool（22 operation）职责/重叠/退出审查见 `19-tool-inventory-review.md`。
- 能力面模式已实现：默认 `core`（7 tool）、`full`（22）、`read-only`（10）、`off`（0）、`custom`（四组开关）；tool 元数据带 `group` 与 `access`，只过滤 host 注册面，command/route/operation 不变。


> **2026-11-30 纯插件侧修订**：P-ADR-01（平台 fsync/durable atomic）与 P-ADR-02（平台 writeBytesAtomic）**作废**，本插件不得要求平台改动。§2 的 P-ADR-01/02 只保留历史证据；实际设计见 §11.5 与 `14-pure-plugin-side-architecture.md`。文中其他“等平台/上游”表述以 §11.5 为准。


任何偏离本文件/09 的决定，先更新本文件并写 ADR，再改代码。

## 0. 当前事实（只作为差距基线）

- 仓库 20 个 family 包，约 521 个 `src` 文件 / 8.1 万行；548 个 spec；103 个 gate、~69 个 verify 脚本；约 1,480 个导出。
- 持久状态：`domain` / `store` / `store-v2` 三套 provider + 两代迁移；sidecar 文件分散在 state/runs/reports/feedback/usage/discovery/memory/projection。
- IO：`io-node` 与 `io-platform` 同时挂载且都声明 default；family `io.ts` 自带 `.bak` 原子写。
- 跨进程锁：HomeFence 是唯一写临界区，但进程内还有 `TargetLockSet`/`LeaseStore`/`HomeAuthority`/skill 私有串行等多套原语。
- tree：UnitKernel 有 prepared snapshot/journal、undo/recover 两套；manifest 不是读权威。
- merge：runtime 多处手工组装 ports；生产 `UnitTransaction` 与 recovery 双源；selector 有两份实现。
- surface：命令/工具/route/UI/fallback 各有手写来源；locale 命令面只覆盖一半。
- release：20 个 tarball 的矩阵；bundle 有 all/host/preset 多形态。

这些事实的代码证据在 01–07 报告；本文件不重复。

## 1. 当前→目标差距矩阵

| 维度 | 当前 | 目标 | 删除/替换动作 |
|---|---|---|---|
| 包 | 20 | 1 产品包 + 1 engine + 私有 testkit（+ 可选 bundle 描述） | 包合并/删除，内部 6 模块 |
| 持久介质 | 3 provider + sidecars | 1 store provider + 1 append log | 删 legacy runtime provider、全部 sidecar |
| tree | unit journal/snapshot + undo/recover | manifest+blob 同事务；materialized 投影；converge | 删 unit-kernel WAL/undo |
| 写路径 | 各 domain 自写文件/RMW | 单事务 API；object→commit→head | 删 per-domain 文件写 |
| 并发 | fence + target/lease/serial 多套 | 1 fence + 1 in-process serial kit；长操作用 CAS | 删 target lock/lease 族 |
| IO | 2 provider + family atomic | 平台 fs/durable atomic 唯一出口 | 删 io-registry/io-node/io-platform |
| 组合 | 多 Cordis row + readiness | 1 runtime root/1 host row | 删 readiness、行序依赖 |
| surface | 命令/工具/route/UI/fallback 五套手写 | 1 operation 表生成 | 删手写表/重复 locale |
| 客户端 | 多个 client 包 | 1 client plugin/1 operation client | 合并、删重复状态 |
| 测试/门禁 | 103 gate/69 verify | invariant 清单 + fault/parity/real-host | 删重复扫描，保留证据链 |
| 发布 | 20 tarball | 2+ 包 | 简化 cohort/release evidence |

## 2. 平台 ADR（必须先落上游，不在插件内 fork）

平台改动以公开 seam 为限；以下都是**上游 ADR/PR**，不是 family 内部补丁。

### P-ADR-01 Durable atomic write

**问题**：`@deepseek-ai/dsh-atomic-write` 的 `writeFileAtomic` 不 fsync；只保证替换原子性，不保证掉电持久性。当前 family 又自带 `.bak`/重试，形成第二套写原语。

**目标 API**：

```ts
writeFileAtomic(path, data, { mode, durable?: boolean, signal? })
writeBytesAtomic(path, bytes, { mode, durable?: boolean, signal? })
```

- `durable`：写临时文件 → fsync 文件 → rename → fsync 父目录（POSIX）；Windows 至少 `FlushFileBuffers` 文件，目录语义按平台能力记录并有测试。
- family kernel 的 object/commit/head 全部用 durable；ack 只在 head durable 后返回。
- 若上游暂不做：family 只能声明“进程崩溃安全”，不能声明掉电持久；此边界写入 09/80，不伪装成已解决。

**验收**：fsync 调用注入测试；kill -9 前后 head/commit 可读；Windows 替换重试仍通过；family 删除 `.bak` 后无功能回归。

### P-ADR-02 单一 fs/二进制/原子端口

**问题**：family 有两个 IO provider，平台 `ctx.fs` 只暴露文本接口；对象/报告 blob 需要二进制。

**目标**：平台 `ctx.fs` 提供唯一文件接缝：

```ts
resolve(path): Promise<FsTarget>
stat(target): Promise<FsInfo | undefined>
readText(target): Promise<string>
readBytes(target, max?): Promise<Uint8Array>
listDir(target): Promise<FsDirEntry[]>
writeTextAtomic(target, content, opts): Promise<FsWriteOutcome>
writeBytesAtomic(target, bytes, opts): Promise<FsWriteOutcome>
deleteFile(target, expected?): Promise<void>
```

family kernel 只依赖 `FsPort` 适配层；删除 `evolution-io-registry`/`io-node`/`io-platform` 与 `EvolutionIoLike` 的两套实现。

**验收**：family 代码零 `node:fs`（kernel/platform 适配除外）；删除一个 provider 后启动/读写/迁移全绿；Windows rename 重试由平台统一。

### P-ADR-03 请求上下文（locale/requestId/actor）

**问题**：host command/route 没有统一请求上下文；命令输出只读 settings，和浏览器 locale 分叉。

**目标**：

```ts
interface RequestContext {
  locale: string       // 来自 UI/bootstrap/请求头，带来源
  requestId: string
  actor?: Actor
}
```

- connection route 与 command/tool handler 都能拿到 `ctx.request`；
- family surface 用它渲染本地化结果；只有无上下文时才读 settings，并在 diagnostics 标明 fallback。

**验收**：en/ja 浏览器（无 settings 偏好）下命令/工具/UI 同语言；requestId 贯穿诊断/错误；无 locale 时 fail-safe 到设置。

### P-ADR-04 Connection route 契约

**目标**：

- 重复 path/method 注册启动即 fail loud；
- 统一 typed envelope（code/message/context），family 不自己 `tryRegister`/二次包装；
- route 注册是 effect，dispose 可撤销。

**验收**：重复 route 启动红；错误码/上下文可被客户端结构化消费；family 删除 `tryRegister` 后测试全绿。

### P-ADR-05 结构化 command/tool 结果

**目标**：command/tool 允许返回 `{ messageId, values, data }`；平台/客户端按 locale 渲染。若平台暂不支持，family 在 surface 内部用 RequestContext 渲染，但契约目标是结构化。

**验收**：命令回执与 UI 文案来自同一 catalog；无 CJK 硬编码扫描通过；工具结果可被模型/UI 分别消费。

## 3. Workstreams 与依赖

```
W0 平台 ADR/上游（P-ADR-01..05）
  │
W1 Kernel 新包（store/tx/tree/recovery/gc/log/errors）
  │        │
  │        └── W2 数据导入器（旧 home→新 store）
  │
W3 Domains（skills → merge → curation → discovery/activity/memory/usage）
  │
W4 Surface（operation 表/commands/tools/routes/UI/locale/fallback）
  │
W5 Runtime（1 host row/1 client row/HMR/diagnostics）
  │
W6 Cutover（一次 major；旧包删除；发布 2+ 包）
  │
W7 验收（故障注入/双进程/迁移回退/HMR/真机/独立复核）
```

依赖规则：W1 不依赖 W0 全部完成即可用测试 fs double 开发；P-ADR-01/02 已由纯插件侧设计取代，不再要求平台改动；W3 依赖 W1 的 domain/transaction API；W4 依赖 W3 的用例接口；W5 依赖 W4；W6 不能在 W7 前。

## 4. Kernel 详细设计

### 4.1 模块文件

`packages/evolution/src/kernel/`：

```
home.ts        # 路径/初始化/home 锁/版本
store.ts       # head/commit/objects 读写与校验
tx.ts          # Tx/TxSpec/Domain/事务提交
fence.ts       # 一个 HomeFence（平台 withFileLock）
tree.ts        # TreeManifest/blob/materialize/reconcile
recovery.ts    # converge()
gc.ts          # mark-sweep/retention
log.ts         # 不可变 segment append log
errors.ts      # Failure/ReadState/ErrorCode
platform.ts    # FsPort/Clock/Ids/Actor 适配
```

### 4.2 核心类型

```ts
type CommitId = Brand<string,'CommitId'>
type BlobRef = { sha256: string; bytes: number }
type DomainId = 'skills'|'merge'|'curation'|'discovery'|'activity'|'memory'|'usage'|'meta'

interface DomainCodec<T> {
  readonly id: DomainId
  encode(value: T): unknown
  decode(raw: unknown): T
  /** 可选：读取时迁移旧 schema；迁移必须纯函数。 */
  migrate?(raw: unknown, fromVersion: number): T
}

interface Tx {
  get<T>(codec: DomainCodec<T>, key: string): T | undefined
  put<T>(codec: DomainCodec<T>, key: string, value: T): void
  delete(codec: DomainCodec, key: string): void
  blob(bytes: Uint8Array): BlobRef
  commit(): Promise<CommitId>
}

interface TxSpec {
  reads: readonly DomainId[]
  writes: readonly DomainId[]
  expectedHead?: CommitId
  idempotencyKey: string
  actor: Actor
}

interface Snapshot {
  readonly head: CommitId
  query<T>(codec: DomainCodec<T>, key: string): T | undefined
  keys(codec: DomainCodec): readonly string[]
  blob(ref: BlobRef): Uint8Array
}
```

### 4.3 提交协议

```
transact(spec, run):
  1. snapshot = readHead(); if expectedHead && snapshot.head != expectedHead -> conflict
  2. tx = in-memory view over snapshot
  3. result = run(tx)
  4. collect writes; encode; blobs content-addressed
  5. write blobs to tmp; fsync; rename into objects/ (idempotent)
  6. fence.run:
       re-read head; if expectedHead && changed -> conflict
       commit = { parent, domains, tree, opId, idempotencyKey, actor, createdAt }
       write commit tmp; fsync; rename into commits/
       write head tmp; fsync; rename head.json
  7. return commitId; any failure before head -> no visibility
```

- `idempotencyKey` 索引：commit 内保存；重复 transact 先查 `meta/idempotency/<hash>` 或扫描最近 commit；返回已有结果。索引本身可在 commit 内。
- `expectedHead` 是乐观并发；没有长锁。
- object 写在 fence 外，允许失败/孤儿；只有 commit/head 在 fence 内。
- head 读：open+read+close；瞬时缺失重试；区分 not-initialized/unavailable/corrupt。
- **`commit.domains` 是完整根映射，不是增量**：新 commit 继承 parent 的全部 domain 根，再用本事务写入的 domain 覆盖。只写 changed domain 会让后续 commit 丢失未触碰的 domain；已由 cross-domain carry 测试固定。
- **幂等语义**：kernel 的 in-process idempotency map 只是快路径；持久去重由 operation 层用 `opId` 记录结果（commit 内写 `meta/op/<opId>`）。因为任意 `T` 不能从 commit 反推；`after-head` 崩溃属于“结果未知”，调用者必须用同一 opId 重读/重试，由 operation 层保证只应用一次。文件 kernel 不得把内存 map 当作跨重启幂等。
- **codec registry**：kernel 初始化时注册全部 `DomainCodec`；GC 用 `codec.referencedBlobs(record)` 标记可达 blob，不能只扫 commit 根，否则会删掉 report/tree blob。

### 4.4 Tree / materialize

- `TreeManifest = { version, files: { path, blob, mode, sha256 }[], hash }`。
- skill 写事务提交 manifest + metadata + history + queue/report；manifest/hash 是权威。
- `materialize(commitId)`：读 manifest，逐文件写 platform durable atomic；写 `materialized/<commit>.json` 标记；失败可重试。
- `converge()`：若 materialized marker != head，重建；删除旧文件按 manifest；失败进入 `degraded` 诊断。
- 内部 reader 读 manifest；platform skill loader/外部工具读 materialized；runtime 在 materialize 完成前不暴露 skills。
- undo：从历史 manifest 生成新事务；不维护 unit journal。

### 4.5 恢复/GC/日志

- `converge()`：校验 head/commit/objects；重建 projection/materialized；扫描非终态 runs 按规则标 interrupted/可 resume；GC 孤儿对象。
- GC：head 可达 mark-sweep；commit 保留策略；reports/run retention 统一表；后台/维护运行，不在写路径内联。
- 日志：`log/segments/<seq>.jsonl` 不可变；EventLog 批量写 segment；读取按 seq/offset；保留按段删除；损坏可跳过并报诊断。
- 事件不是 MVCC 权威；必须持久的状态进 store。

### 4.6 故障注入矩阵

每个写事务至少覆盖：

```
before-tx | after-open | before-object-write | after-object-write
before-commit | after-commit | before-head | after-head
before-materialize | mid-materialize | after-materialize
```

断言：

- 重启后 head 可读；
- 状态为 before 或 after，无半发布；
- materialize 可从 head 重建；
- 重试幂等；
- 无手工修复。

### 4.7 Kernel 验收

- in-memory 与 file 两套实现共享 contract tests；
- property tests：随机事务序列 + 并发读者；
- 双进程：一 writer + N readers，读不阻塞、无 torn；
- kill -9 每个故障点；
- Windows rename/read 窗口；
- GC 不破坏已发布 head；
- 无关对象/坏对象 fail closed。

## 5. Domain 设计要点

| Domain | 状态 | 事务脚本 | 恢复 |
|---|---|---|---|
| skills | tree manifest、metadata、history、health | create/update/merge/delete/undo | materialize reconcile |
| merge | run 状态机、queue、report metadata | start/scan/pair/resume/approve/cancel | 非终态 run 标 interrupted/resume |
| curation | pending/approval/review 状态 | enqueue/approve/reject/expire/apply | 按状态 CAS 重试 |
| discovery | session/view snapshot | snapshot/update/evict | typed absent/ready/stale |
| activity | event log + learning projection | append batch/project | 日志 best-effort；投影重建 |
| memory | memory docs/tools | write/patch/delete/read | 从 store 读 |
| usage | counters/quality | inc/set/query | 重建/保留 |

长操作模式：读快照 → 提交 run started → 外部调用 → 带 expectedHead/revision 提交结果；冲突重读/重算，不持 fence。所有 model/engine 调用在事务外。

## 6. Surface / Operation 设计

- 一个 `defineOperation` 表；operation id 是唯一键。
- 生成：command 表/help、tool schema、route、client RPC、UI action、fallback、locale key、parity test。
- 首批 operation 家族：
  - diagnostics/doctor/help
  - merge view/scan/pair/resume/approve/cancel/report
  - curation pending/approve/reject/release
  - skills list/get/history/undo/health
  - settings params/retrieval key status
  - activity/usage views
- result：`{ messageId, values, data }`；surface 按 RequestContext.locale 渲染。
- fallback：生成表；删除手写第二份。
- 静态门禁：domain/surface 无 CJK 字面量（catalog/generated 除外）；operation parity。

## 7. Runtime / Client

- 一个 host plugin `apply`：`createRuntime` → `ctx.effect(dispose)` → `start()`。
- 一个 `Evolution` facade（可选外部消费）；内部模块显式依赖，不用 service locator。
- 可选 modules：memory/review/discovery 由 config 开关；关闭时 operation 不注册，diagnostics 显示 disabled。
- 无 `evolutionActivationReady`：没有并行 row。
- HMR：dispose 停止新操作、取消/标记 in-flight run、关闭 kernel、撤销 effects；已提交状态保留。
- 一个 client plugin：一个 operation client、一个查询缓存/状态机；panel 分文件；locale 来自平台。
- diagnostics：一个 typed snapshot，doctor/UI/命令同源。

## 8. 数据/仓库/发布迁移

### 8.1 旧 home 导入

1. 停 host；备份 `evolution/` 与 sidecar 到 `evolution.bak.<version>`；
2. 读旧 store-v2（或 legacy domain/sidecar）→ domain records；
3. 写入新 store（可分批事务）；校验记录数/名称/hash/report/queue；
4. 写 migration marker + checksum；
5. 新 runtime 启动；失败恢复备份/旧版本；
6. 一个 major 后删除导入器/旧格式文档。

### 8.2 仓库/发布

- 新包 `@lmzhen/dsh-evolution`（host+client）+ `@lmzhen/dsh-evolution-engine`；可选 5 行 bundle patch；私有 testkit。
- 旧 20 包标记 deprecated/停止发布；旧包名保留一个过渡版本的转发/提示（如平台需要），一个 major 后删除。
- 发布 CI 从 20 tarball 改为 2+；cohort/release evidence 同步。
- 一个安装入口；一个 scope；一个版本线。

### 8.3 回退

- 数据：备份 + 旧安装包；回退=停新 host、恢复备份、装旧版本。
- 迁移单向；release notes 明确回退窗口。
- 不提供运行时双写/旧格式兼容。

## 9. 验证与里程碑

### 里程碑

| 里程碑 | 产出 | 退出标准 |
|---|---|---|
| M0 设计与 ADR | 本文、平台 ADR、09 修订 | 独立评审通过；平台改动确认路径 |
| M1 Kernel | 新包 kernel + contract/property/fault tests | 故障矩阵全绿；双进程读；GC |
| M2 导入器 | 旧 home→新 store + fixtures | 0.61.3 旧 home 校验通过；回退演练 |
| M3 Domains | skills/merge/curation/discovery/activity/memory/usage | 事务脚本/状态机/失败路径测试 |
| M4 Surface/Runtime | operation 表生成 + 1 host/1 client | parity/无 CJK/诊断/HMR |
| M5 Cutover | 旧包删除、发布候选 | fresh/old home/真机全过 |
| M6 Release | 唯一最终版本 | 独立复核 P0/P1=0；用户确认 |

### 每阶段门

- 设计门：读文档/代码/调用方/测试，写影响面/回退/失败负例，评审后才写代码。
- 实现门：代码/测试/生成器/schema/UI/locale/文档同批；diff + 回退审查。
- 验收门：claim→evidence 同层；未截图/未真机不宣称。

## 10. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 平台 durable/request context 延期 | 先落上游 ADR；family 用测试 double 开发；明确边界，不 fork |
| 大重写长期不可用 | 按 W1→W3→W4→W5 垂直切片；每阶段有可运行 fixture/验收 |
| 旧数据迁移丢失 | 备份、校验和、dry run、回退演练；一次 major |
| 单 writer 吞吐 | 短事务/批量/append log/读无锁；benchmark 门 |
| 单插件 HMR blast radius | dispose 取消/标记 run；store 恢复；detached run resume |
| client bundle 变大 | panel 懒加载/代码分割；measure |
| 旧包/scope 混乱 | 一个 scope、deprecated 期、一个 major 后删 |

## 11. 下一步（本轮之后的第一个实现切片）

1. 在 overlay 建 `packages/evolution` 新包骨架（host/client/engine 分包/测试入口），不改旧包。
2. 用 in-memory FsPort 实现 kernel store/tx 的 contract tests（不依赖平台 fs）。
3. 实现 file FsPort + 平台 fs 适配；打通“head+commit+object+单 domain”最小垂直切片。
4. 用 fault harness 覆盖 before-head/after-head 两个点。
5. 同步 09/10/85/11 文档；把平台 ADR 交给上游确认。

### 11.1 本轮已落地的 Kernel 原型（2026-11-29）

已在 `packages/evolution` 建立最小可运行骨架：

- `src/kernel/errors.ts`：typed Failure/ReadState/错误码；
- `src/kernel/types.ts`：Commit/Head/DomainCodec/Tx/Snapshot；
- `src/kernel/canonical.ts`：canonical JSON + sha256 + deepFreeze；
- `src/kernel/commit.ts`：commit/head/domain-root 的解析、封存、校验；
- `src/kernel/fs.ts`：FsPort + MemoryFs（生产平台适配待接）；
- `src/kernel/storage.ts`：MemoryStorage/FileStorage（head/commits/objects 布局）；
- `src/kernel/tree.ts`：TreeManifest、路径安全校验、materialize（逐文件原子写、stale 清理、marker 最后写）、treeIsMaterialized、递归 listFiles；
- `src/kernel/memory.ts`：backend-independent Kernel + MemoryKernel/FileKernel（object→commit→head、expectedHead、并发事务冲突、fault hooks、GC、codec blob 可达性、converge 校验）；
- `src/domains/skills/index.ts`：SkillService——create/update/delete/list/get/history/undo/materialize，manifest+history 同一事务，blob 内容寻址，路径/名称校验；
- `src/domains/merge/index.ts`：MergeService——run 状态机/进度/终止态/report metadata+blob 同一事务；queue/decision/failure 同一 domain；无 runs.json、无独立 report 文件、无 per-run 锁；
- `src/domains/curation/index.ts`：CurationService——pending → approved/rejected/expired → applied 状态机，同一 domain 事务；
- `src/domains/activity/index.ts`：ActivityService——append/list 持久事件，最新优先，kind/limit 过滤；
- `src/domains/memory/index.ts`：MemoryService——文档 metadata + body blob 同一事务，create/update/get/list/tag/delete；
- `src/domains/usage/index.ts`：UsageService——计数/质量分数，非负校验，score 保留；
- `src/domains/discovery/index.ts`：DiscoveryService——scan session/candidate/terminal state，同一 domain；
- `src/kernel/platform.ts`：结构化 PlatformFsPort（文本/list/stat/readBytes 可选，writeBytes 缺失时 fail loud，绝不 base64 兜底）、PlatformFence（注入平台 withFileLock）；
- `src/surface/registry.ts`：OperationRegistry——operation id 唯一；命令/工具/route/UI/fallback/locale key 从一张表投影；重复/无 surface/非法命名 fail loud；
- `src/surface/command-router.ts`：平台 command group + `rawInput` 路由；按最长 subcommand 前缀匹配 operation；`parseCommand` 解析位置参数；无 parser 时多余参数 fail loud；
- `src/surface/route-router.ts`：平台 method/path 精确路由；`parseRoute` 解析 query/body；无 parser 时 query/body 非空 fail loud；
- `src/index.ts` + `package.json` main/types/exports + `tsconfig.json`：新包单入口；`tsconfig.json` 只 extends `../tsconfig.pkg.json`，mirror 与 overlay 均可用 `tsc -p packages/evolution` 完整编译；仍缺 release/build 注册与真实平台 adapter。
- `src/migrate/legacy-skills.ts`：只读导入旧 `<home>/skills/<name>` 目录为 skill tree；文本与二进制文件都进 tree blob（UTF-8 fatal decode 失败则按 bytes 导入，SKILL.md 必须是 UTF-8 文本）；解析 frontmatter description/whenToUse；已存在跳过；缺 SKILL.md 进 failed；重复导入幂等（skip）。
- `src/migrate/legacy-merge.ts`：只读导入旧 `<home>/evolution/runs.json` 及匹配 reports；running 映射 failed + stopReason；缺 report 的 run 不伪造 report；重复导入 skip；另提供 `importLegacyMergeQueue` 导入 `merge-state.json` rows（decision/failure 映射 queue 状态）。
- `src/migrate/legacy-curation.ts`：只读导入旧 `<home>/evolution/pending-state.json` keyed review 记录；status 映射 curation 状态；保留 createdAt/updatedAt、origin/sessionId payload；重复导入 skip。
- `src/migrate/legacy-home.ts`：一个只读入口串联 skills/merge runs/queue/curation；汇总计数；重复执行幂等。
- `src/host/commands.ts`：注册单个平台命令 `evolution`，handler 把 rawInput 交给 CommandRouter；成功/失败转 CommandResult；成功文本经 `render.ts` 输出人类可读摘要，未知 operation 回退 JSON。
- `src/host/render.ts`：skills/merge/curation/activity/memory/usage/discovery 的 command 文本渲染；`src/host/locale.ts` 提供 en/zh 字典与 fallback；command invocation 的 `locale` 优先于注册默认，`zh*` 映射 zh。
- `src/host/tools.ts`：operation 表里的每个 tool 注册成一个平台 tool；execute 走同一 operation；render 输出 JSON text；全部 operation tool 均有正式 parameters 与顶层 output JSON Schema（host-tools 测试逐个断言）。
- `src/host/routes.ts`：operation 表里的每条 route 注册成平台 connection route；handler 走 RouteRouter；返回 operation 结果，传输信封/状态码仍归平台适配器。
- `src/host/start.ts`：`startEvolutionHost({fs,fence,commands,tools,routes}, root)` 组合 file runtime + 三类 surface 注册；单一 dispose 链按注册逆序卸载并关闭 kernel。
- `src/client/view-model.ts`：从 operation UI 描述投影出可序列化的 panel/action 表（无 React/transport 依赖），作为后续唯一 client plugin 的数据契约。
- **不导 activity/discovery 的迁移决策**：旧 `activity.json` 是 usage telemetry（45 items，不是事件日志）；旧 `discovery-sessions.json` 是 per-session mode/digest 标志（15 个），不是目标 scan session。选择不伪造转换，目标 activity/discovery 从新写入开始，旧文件保留只读。这是明确决定，不是遗漏。
- 真机只读导入（2026-11-29，`D:\dsh-homes\web`）：combine 入口 imported=102（skills 46 + merge runs 38 + queue 1 + curation 17）、skipped=0、failed=0；第二次 imported=0/skipped=102/failed=0；未修改旧 home。当前只导当前版本，不导 `.history`/`.archive`/二进制。
- 真机只读导入（2026-11-29，`D:\dsh-homes\web`，NodeFsPort + MemoryKernel）：源 `skills` 目录 46 个，imported=46、skipped=0、failed=0，store list=46；未修改旧 home。当前只导当前版本树，不导 `.history`/`.archive`；文本与二进制 asset 都导入。
- `src/surface/skill-operations.ts` + `src/surface/merge-operations.ts` + `src/surface/curation-operations.ts` + `src/surface/data-operations.ts` + `src/runtime/runtime.ts`：skills/merge/curation/activity/discovery/memory/usage operations、一个 runtime root、bootstrap/converge、dispatch；operation 表与七个 domain 已打通；activity.append/discovery.start/discovery.finish/memory.create/usage.increment 也走同一表。
- `createFileEvolutionRuntime(fs, root, fence)`：FileKernel + fence + 全部 domain 的单一 file-backed composition root；MemoryFs 测试覆盖创建、写、dispose、重开读取。
- **GC codec 修复（审计 K4）**：codec registry 从单 codec 改为每 domain 多 codec 列表；merge run/report/queue 同时注册，GC 收集所有 codec 的 referencedBlobs；新增 merge report+G C 测试。
- **幂等修复（审计 K1/K2，2026-11-29 二次复核后加强）**：`meta` domain 记录 `op/<key>` 持久化 idempotency 结果，GC 保留当前 meta root，因此原 commit 被 GC 后重试仍返回原结果；commit 仍保留 `idempotencyResult` 作为旧链 fallback。每个写操作使用独立 action 命名空间（skills.*、merge.*、curation.*、memory.*、usage.*、discovery.*），同 domain 同 opId 的不同操作不再串结果。新增 GC 后重试、跨操作同 opId、void 结果测试。
- **head 缺失 fail-closed（审计 K6）**：head 缺失但 commits 存在时 `readHead` 抛 StoreCorrupt，`bootstrap`/GC 拒绝重根/清库；新增测试。
- **对象完整性（审计 K3/K9）**：domain root 读入校验 sha256；blob 读入校验 sha256+size；transact 前校验 head.commitSha256 与 commit 实际 hash；新增同长度篡改测试。
- **POST route 修复（审计 X1）**：无 `parseRoute` 的 POST 路由把 JSON object body 作为输入；GET query 仍拒绝；host-routes 测试真实 POST `/skills/create` 并读回。
- **skill 名称校验（审计 S1 部分）**：`requireName` 改为 kebab-case；仍待补 SKILL.md frontmatter 校验。
- **tool authority（审计 X3 部分）**：host tools `execute` 改为 `runtime.dispatch(operation,args)`，不再直接调用 operation.run。
- `tests/kernel.spec.ts`：23 个内存/FileKernel 测试；`tests/faults.spec.ts`：7 个 file-level 故障注入测试；`tests/skills.spec.ts`：7 个 skill domain 测试；`tests/merge.spec.ts`：4 个 merge run/report/queue/GC 测试；`tests/curation.spec.ts`：3 个 curation 状态机测试；`tests/activity.spec.ts`：1 个 activity 事件测试；`tests/memory.spec.ts`：2 个 memory 文档测试；`tests/usage.spec.ts`：1 个 usage 计数测试；`tests/discovery.spec.ts`：2 个 discovery session 测试；`tests/legacy-skills.spec.ts`：2 个旧技能目录导入测试；`tests/legacy-merge.spec.ts`：5 个旧 merge runs/reports/queue 导入测试；`tests/legacy-curation.spec.ts`：1 个旧 curation 导入测试；`tests/legacy-home.spec.ts`：1 个合并导入入口测试；`tests/host-commands.spec.ts`：2 个平台命令注册/分发/本地化测试；`tests/host-tools.spec.ts`：1 个平台 tool 注册/执行测试；`tests/host-routes.spec.ts`：1 个平台 route 注册/分发测试；`tests/host-render.spec.ts`：1 个 en/zh command 文本测试；`tests/host-start.spec.ts`：1 个 host 组合/dispose 测试；`tests/host-platform-plugin.spec.ts`：2 个真实平台服务结构挂载/缺失服务测试；`tests/file-runtime.spec.ts`：4 个 FileKernel+fence 组合 runtime 重开/GC/converge 测试；`tests/client-view-model.spec.ts`：1 个 client panel 投影测试；`tests/platform.spec.ts`：5 个平台适配器测试；`tests/object.spec.ts`：5 个文本信封测试；`tests/surface.spec.ts`：3 个 operation 表测试；`tests/command-router.spec.ts`：2 个 command group 路由测试；`tests/route-router.spec.ts`：2 个 route 路由测试；`tests/runtime.spec.ts`：13 个 runtime/operation dispatch/command/route 测试；`tests/node-fs.spec.ts` + `tests/support/node-fs-port.ts`：真实临时目录验收。
- 合计 104 个测试；以 overlay 的 vitest 运行：104/104 通过；用独立 `tsc --strict` 对 kernel/domain/platform/surface/runtime/migrate/host/client 文件类型检查通过。
- 这是**参考内核 + MemoryFs/FileStorage + tree projection + skills/merge/curation/activity/memory/usage/discovery domain + platform adapters + operation registry + runtime root + converge 校验 + NodeFs 验收**，尚未接真实 `ctx.fs`（缺二进制写）、HomeFence 实例、真实 command/tool/route 注册和 package 构建注册；下一轮接真实平台 adapter 与 command/tool/route 注册。
- FsPort 合约补充：`list(non-directory)` 必须返回 `[]`（不是抛错），否则 tree stale 扫描会把文件当目录；平台适配器需显式处理 `FS_NOT_DIRECTORY`。
- 平台 fs 历史核对（已 supersede）：`@deepseek-ai/dsh-fs` 有 `readBytes`，公开写面只有文本。纯插件侧设计不再要求 `writeBytes`：object 用文本信封经 `writeTextAtomic` 存取；只读 `readBytes` 仅用于旧数据 UTF-8 校验。
- 平台 command 现状核对：`CommandDefinition.name` 是单个 lowercase token，剩余文本在 `CommandInvocation.rawInput`。当前 operation 表里的 `/evolution skills list` 是**逻辑命令文本**；`CommandRouter` 已按 group=`evolution` + rawInput=`skills list` 做路由，真实注册适配器仍必须使用平台单 token name，不得把含空格的字符串直接注册为命令名。

### 11.2 独立审计结果（2026-11-29，`kernel-review`，只读）

结论：**无确认 P0**；11 个 P1，集中在内核事务/GC/读完整性与 surface route。

本轮已修复：

- K1 崩溃后重试重复应用；GC 剪掉原 commit 后仍重复 → meta domain `op/<key>` 持久化结果，GC 保留当前 meta root；void 结果也记录；
- K2 跨操作同 opId 串结果/跳过写入 → 所有 domain 的每个写操作使用独立 action 命名空间；同 domain 不同 action 不再复用结果；
- K3 只校验大小不校验内容 → domain root/blob 校验 sha256；
- K4 GC 只保留最后注册 codec → 每 domain 多 codec；
- K6 head 缺失被当成未初始化并重建 → commits 存在时 fail closed；
- K9 head.commitSha256 不校验 → transact 前比对；
- X1 所有 POST route 无输入 → JSON body 作为输入；
- S1 部分：skill 名称改 kebab-case；
- X3 部分：host tools 改为 `runtime.dispatch`。

- K5 GC 不在 fence 内 → collectGarbage 现在 serializeCommit + fence 内执行；
- K7 平台读写重试（部分）→ PlatformFsPort 写文本/字节对 EPERM/EACCES/EBUSY 做 20×10ms 重试；读 ENOENT 做 3×5ms 重试；fsync/durability 仍未解决；
- K8 blob ref 未校验 → readBlob 先校验 sha256 格式与 size，再校验内容 hash；
- K10 close 非 quiescent → close 标记 closed 后等待 commitChain；in-flight transact 在 commit 阶段失败，不再发布；
- K11 fence 可缺省 → FileKernel 构造器现在强制要求 FencePort；所有调用点显式传 fence/noFence；
- K12 无冲突重试 → `EvolutionRuntime.dispatch` 对带 actual/expected 的 head conflict 自动重试一次；
- C1 converge 恢复（部分）→ `EvolutionRuntime.converge()` 校验 store 后把所有 running merge run 标 failed + interrupted；interrupt 每次用新 opId，连续重启仍能处理新 run；孤儿 GC 仍未自动做；
- S1 frontmatter → `ensureFrontmatter` 用 JSON 引号写 description，避免 `:` 破坏 YAML；空 description 原位替换，不产生重复 key；BOM 先剥离；name 不匹配 fail；
- S2 删除后重建清空旧 history；M1 `decide` 与 `failQueueEntry` 都拒绝覆盖 merge/keep 终态；
- X4 错误码丢失 → command error 文本输出 `[code] message`（StoreFailure）。

- X2 mutation command 输入 → 恢复 skills.create/update/undo、merge.start/report、curation.create/decide/apply 命令；除 merge.report 用位置参数外，其余从 rawInput 的第一个 `{` 起解析完整 JSON，避免 token 重组压缩字符串空白；
- X1 GET 输入 → merge.report、merge.queue、curation.list、memory.list、activity.list、discovery.list 增加 parseRoute；GET query 不再一律拒绝；
- M1 queue 终态、S2 历史复活、S1 frontmatter 已修复（见上）。

### 11.3 二次独立复核（2026-11-29，`p1-verify`）

结论：**无 P0**；五个此前声称修复的 P1 被复核证伪，本轮已修：

1. **K1**：GC 删除原 commit 后重试重复应用 → meta domain 持久化 idempotency 记录，GC 保留当前 meta root；新增 GC 后重试测试。
2. **K2**：同 domain 同 opId 的不同操作串结果 → 每个写操作独立 action 命名空间；新增 curation.create/decide 同 opId 测试。
3. **C1**：converge 使用固定 opId，第二次重启不再中断新 run → 每次 interrupt 用新 opId；测试覆盖三次启动。
4. **M1**：`failQueueEntry` 覆盖终态 → 终态 guard；测试覆盖 fail-after-keep。
5. **S1**：自动注入 frontmatter 产生非法 YAML/重复 key → JSON 引号 + 原位替换 + BOM 剥离；测试覆盖冒号 description 与空 description。

二次复核同时确认的 P2 已修：GC 在 head commit 缺失时不再清库（fail closed）；GC 缺 codec 时 fail closed；K9 幂等快路径先校验 head hash；X2 JSON 空白保留；X1 GET query 路由。

后续补：K6 首次 bootstrap head 丢失时，若只有一条 genesis commit 则恢复 head；多条 commit 仍 fail closed。S1 的 record description 改为以 SKILL.md frontmatter 为唯一来源，输入 description 仅在无 frontmatter 时用于注入。X1 的 POST/command/tool 输入统一经 operation tool JSON Schema 校验，缺字段/多字段/类型错误在进入 domain 前拒绝。迁移导入支持二进制 asset；legacy report 的 runId 必须匹配 run；legacy run id 必须 path-safe。`importLegacyHome` 在成功导入后向 activity append `legacy.import` marker（checksum + imported count），重复导入不发新 marker。

### 11.4 终审（2026-11-30，`final-audit`）与修复

终审确认 **P0=0**，但发现两条包内 P1，均已修复：

1. **P1-1 GC 与写事务 object 窗口**：object 写入原先在 fence/serialize 之外，GC 可在 object 写与 commit 之间删掉“不可达”的 in-flight object，导致已发布 head 指向缺失对象。现在 object 写入、commit、head 全部在同一个 `serializeCommit` + fence 内；新增 after-objects 并发 GC 测试。
2. **P1-2 genesis 恢复竞态**：恢复 head 前不重读，迟到的恢复可能把 head 回退到 gen1。现在恢复在 `serializeCommit` + fence 内先重读 head，存在即返回，只有仍缺失才写 gen1。

终审 P2 已修：

- **P2-1 meta 无界增长**：meta 记录增加 `createdAt`，超过 4096 条按最旧裁剪；进程内 map 同样封顶；`idempotencyCodec` 增加 `referencedBlobs`，幂等结果引用的 blob 由 GC 保留；非 JSON 结果改为事务失败，不再静默跳过。
- **P2-2 update 丢 whenToUse**：update 以 `frontmatter whenToUse ?? 入参 ?? 当前值` 保留；create 也读取 frontmatter。
- **P2-3 迁移 replay 被当成 imported**：迁移 opId 使用 `randomUUID()`；删除后重跑会真正重新创建。
- **P2 并发空库初始化**：bootstrap 事务遇到“head 缺失但 commits 存在”时恢复 genesis head 并返回，不再把健康库误报 corrupt。
- **幂等保留窗口**：meta 只保留最近 4096 条 op 记录，更早的重试可能重新执行；这是有界内存的明确语义，不是无限期 durable。
- **P2-4 单条畸形 legacy 记录中止整族**：null/非 object 记录进 `failed`，不中断批次。
- **P2-5 同 action 同 opId 不同参数重放**：operation run 入口把输入指纹追加到 opId，同 opId 不同参数成为独立操作，不再静默回放首结果；语义是“不串结果”，不是“拒绝复用”。
- **P2-6 description 解析器**：已支持 `>`/`|` block scalar 与行尾注释；剩余嵌套 YAML/多文档属 P2。
- 另修 P3：close 后 `readBlob` 拒绝；legacy report JSON 解析失败进 failed，不再静默当无 report。

### 11.5 纯插件侧设计（2026-11-30，Supersedes P-ADR-02）

用户约束：本插件不得修改平台源码、不得要求新增平台公开 API、不得 fork 平台原语；需要平台改动的需求按设计缺陷处理，改纯插件侧设计。

- `13-platform-seam-adr.md` 标记 Superseded，不再请求 `writeBytesAtomic`/fsync；
- 新设计：`14-pure-plugin-side-architecture.md`；
- object 改为文本 JSON 信封，经 `writeTextAtomic` 存取；
- `FsPort` 收敛为文本写：删除 `writeBytesAtomic`；保留只读 `readBytes` 仅用于旧数据 UTF-8 校验；
- skill 只支持 UTF-8 文本，含二进制 asset 的旧 skill 整条 `failed`；
- **已实现**：ObjectCodec 文本信封（base64 JSON、8 MiB 上限、hash/size/编码严格校验）、MemoryStorage/FileStorage 只走文本、materialize 严格 UTF-8、迁移二进制整条 failed；新增 `tests/object.spec.ts`；97/97 通过；
- durability 只承诺进程崩溃域，不承诺掉电；K7/K13 不再作为平台阻塞项；
- 平台 host 插件：`src/host/platform-plugin.ts` 通过公开 `commands/tools/connection/profileContext` 服务挂载；store 用插件自有 `NodeFsPort` 写 `<profileContext.home>/dsh-evolution`（平台 ctx.fs 默认 read-only sandbox，storageDomain 快照内存不满足跨进程），继续用 `withFileLock` 串行；connection route 映射到 `/api/dsh-evolution/*`；`cordis.patch.yml` 单行挂载；
- host 复核 P0 修复：`ctx.effect` 改为返回异步 disposer；tool output 的 type array 改为 `oneOf`；store 改走插件自有 `NodeFsPort`，规避平台 ctx.fs read-only sandbox；storageDomain 因跨进程快照问题被否决；
- 打包验证：`tsc -p` + `npm pack` 产出 92 文件源包 tarball（release build-lib 会额外产 `lib/index.js`，release 包为 94 文件），包含 `lib/types/index.js`、`lib/types/index.d.ts`、`cordis.patch.yml`；在 `dsh plugin --profile evo-lab add <tgz>` 下依赖解析成功；
- 真机 host 启动（2026-11-30）：从 web profile 复制 evo-test profile，移除旧 family bundle，安装新包，启动 `dsh --profile evo-test --port 64001 --no-open`；进程启动并写出 `<home>/dsh-evolution/head.json` + commits/objects，证明 host plugin 实际 apply、store bootstrap、command/tool/route 注册链路未抛错；
- 真机 API 验收（2026-11-30）：token 登录后 `GET /api/dsh-evolution/skills` 返回 `{skills:[]}`；`POST /api/dsh-evolution/skills/create` 创建 `live-skill` 并返回完整 record；再次 GET 返回该 skill。证明 connection route、operation dispatch、domain、store 全链路在真实 host 上工作。随后停止进程、删除测试 profile 与 `dsh-evolution` store，未改旧 family 状态。
- 真机 client 验收（2026-11-30）：同一 web profile 启动后，设置页出现 `Evolution` section；点击后通过 `/api/dsh-evolution/skills` 列出真实创建的 `alpha-ui · r1`，含刷新动作。截图：`evidence/dcr85-evolution-settings.png`。client bundle 由 `scripts/build-client.mjs` + tsdown 生成 loader artifact `lib/client.js`，随源包 tarball 92 文件发布（release 包 94 文件）。
- 包兼容与披露：`engines.dsh >=0.2.2-rc.5 <0.3.0`；`@deepseek-ai/dsh-atomic-write` 精确 `0.2.2-rc.5`；README/设置页披露 20 tool（activity.append / usage.increment 已退出模型面）、写入目录、旧新不可并行。GitHub all 形态调研见 `17-github-all-bundle-research.md`。
- 未做：模型发起 tool 调用、fresh registry 安装、旧包 cutover、release 链/CI。
- host 结构测试已调用真实 command handler（`skills list` success）与真实 tool `evolution_skills_list.execute({})`，返回 `{skills:[]}`；未做的是模型发起 tool 调用、web UI 截图、client plugin、fresh registry 安装。
- 包内最终审计 P2 修复：自定义 root 的 lock 父目录创建/绝对路径校验；surface 分组注册失败回滚；route 错误按 unavailable=503/corrupt=500/conflict=409/invalid=400 映射；head conflict initial + 3 retries；重复 mount 显式拒绝；tool 缺 parameters/output fail fast；README locale 声明改为“平台 invocation 不提供 locale”。
- 真实 web profile 尚未安装（新 profile 缺 web-app bundle，平台版本不匹配，未强装）。

因此当前 P1 不是“等待平台”，而是“待按 14 重写 FsPort/ObjectStore/materialize/迁移并复验”。P2：G1 迁移时间戳、参数指纹、嵌套 YAML 等。
