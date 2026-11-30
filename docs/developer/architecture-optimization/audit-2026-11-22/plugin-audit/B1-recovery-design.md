# B1 设计：恢复与 run 终态

- 日期：2026-11-30
- 状态：设计，待 B0 冻结后实施
- 范围：21 的 B1；覆盖审计 P1-1..P1-5（UnitKernel WAL/undo、legacy run index、settle、begin）
- 不变量：快照是恢复权威；journal 只诊断；任何 op 写入前 prepared/undoing 快照必须已持久；恢复/撤销都是幂等 converge，不是两条反向路径。

## 1. 现状与风险

- `commit()` 里 prepared snapshot 与 journal 都走 `bestEffort`（`unit-kernel.ts:447-448`），失败不阻止后续文件写入。
- `recover` 只认 `state:'prepared'`；`undo` 先 journal undone 再 snapshot（`unit-kernel.ts:636-637`），崩溃可留 `journal=undone / snapshot=committed / bytes=before` 死状态。
- `recoverPrepared()` 只扫 `listPrepared()`；undo 半程无恢复入口。
- legacy run index：`begin()` 的 `persist()` 只 warn（`run-registry.ts:603-606`），写失败仍返回 handle；`settle()` 有 terminal-once 逻辑但外来行可能被丢终态；无 HomeFence 时退化为单进程。
- 这些是恢复语义缺陷，不是“错误处理不够”；修复必须把目标态写进快照并让一个 converge 引擎驱动。

## 2. UnitKernel 目标状态机

快照 `state` 扩展：

```
prepared → committed → undone
prepared → reverting → undone
committed → reverting → undone
```

- `prepared`：op 写入前已落盘；崩溃后目标态是 `before`。
- `committed`：全部 op 已写；正常读。
- `reverting`：undo 已决定并已落盘；崩溃后继续 revert 到 `before`。
- `undone`：全部 revert 完成；终态。

`journal` 只记录 phase/诊断，不参与“目标态”判定。旧 snapshot 没有 `reverting`，仍可读。

### 2.1 prepare/commit

- `prepare` 保持“不做持久写”。
- `commit`：
  1. 写 prepared snapshot **硬前置**；失败立即返回 `snapshot-unavailable`，任何 op 前终止；
  2. journal prepared 仍可 best-effort；
  3. 逐 op 写；
  4. 写 committed snapshot 硬；
  5. journal committed best-effort；
  6. afterCommit/hooks 只在 committed snapshot 后执行。
- 旧 `bestEffort` 保留给 journal，不给 snapshot。

### 2.2 undo/converge

新增一个内部 `converge(unitId, kind: 'rollback')`：

1. 读 snapshot（prepared/reverting/committed）；
2. 若 `undone` → no-op ok；
3. 若 `committed` → **先写 reverting**（硬）；若已 `reverting` 跳过；
4. 预检全部 op target：`current === after` 或 `current === before` 或 `current` 与操作不匹配时：
   - 只有“可识别为 before/after”才继续；
   - 任何第三种字节状态在**任何写之前**返回 `unit-drift`，不写；
5. 逐 target 幂等：
   - `before` → skip；
   - `after` → 写 `before`；
   - 写后重新验证；失败保留 `reverting` 供下次 converge；
6. 全部完成后写 `undone` snapshot 硬；
7. journal undone 诊断；
8. `undone` hook 只在首次进入 undone 时执行一次。

`recoverPrepared()` → `recoverUnsettled()`：
- listUnsettled 返回 `prepared` + `reverting`；
- prepared → converge rollback；
- reverting → 继续 rollback；
- committed 不自动 rollback（没有 undo 意图）。
- boot 只调用一个入口；不再有 recover/undo 两套顺序。

### 2.3 Snapshot port

扩展 `MutationSnapshot`：
```
state: 'prepared' | 'committed' | 'reverting' | 'undone'
```
Port：
- `listUnsettled?(): Promise<readonly MutationSnapshot[]>`；
- 兼容旧 `listPrepared`：默认实现可由 `listUnsettled` 过滤 prepared；旧 backend 仍可启动（但 B1 目标 backend 必须实现 listUnsettled）。
- 迁移：旧快照 `undoing` 不存在；读到 committed 不自动动。

### 2.4 失败负例

| 场景 | 期望 |
|---|---|
| prepared snapshot 写失败 | 不写任何 op，`snapshot-unavailable` |
| prepared 后进程崩溃 | 重启 converge 回 before，最终 undone |
| commit 写到一半崩溃 | prepared 快照存在，converge 回 before |
| committed 后写 journal 失败 | committed 保持，journal warning |
| undo 写 reverting 后崩溃 | 重启续 rollback |
| undo 中途某 target drift | 预检阶段拒绝，零写 |
| undo 写某个 target 失败 | 保留 reverting，下次续 |
| 重复 recover/undo | 幂等，undone 后 no-op |

## 3. legacy run index

### 3.1 begin 持久化

- `begin()` 与 `settle()` 的持久写失败必须 **throw**（typed `run-index-persist-failed`），不能返回 handle / 不能静默丢终态。
- `persist()` 保留“读失败合并”的降级用于诊断；`stage`/`supersede` 仍走 diagnostic（进度不是终态），不宣称全部写路径 required。
- `begin` 的 `owned` 行在 persist 失败时回滚（不留在内存）。
- exclusive 检查与 persist 在同一 fence/写序列内。

### 3.2 fence（B1 实际范围）

- 所有写路径已经优先使用 `resolveFence?.() ?? fence`；生产 commands/merge 调用方已传 fence/resolveFence。
- 本批**不**把“无 fence 即构造失败”硬性化：UI 只读面板与部分测试用无 fence registry；强制化会波及读路径，留 B3 与 state authority 一起做，避免在 B1 造第二套门。
- B1 只保证：有 fence 时所有 index RMW 走它；无 fence 的写路径在 B3 前仍记录为已知债，不宣称已解决。

### 3.3 settle/orphan

- `settle()` 只允许 running/orphan → terminal；terminal-once 保持。
- `load()` 合并外来行时保留**已 terminal** 的终态，不做回退。
- `settleOrphan()` 只升级带 explicit orphan stamp 的 running 行；无 stamp / live owner 拒绝。
- `settleRecovered()` 同理，保留“committed unit 证明成功”的升级路径，但只从 orphan stamp。

### 3.4 测试

- persist 失败注入：begin 不返回 handle；owned 不残留。
- 双进程：A 写 running，B 读/合并；A terminal 后 B 不回退。
- settleOrphan 在 owner 活着时拒绝。
- terminal 终态重复 settle 不覆盖。
- 无 fence 的写路径在 B1 记录为债；强制化留 B3（与 state authority 一起），避免把只读面板也逼成 writer。

## 4. 影响文件

- `packages/evolution-core/src/unit-kernel.ts`
- `packages/evolution-core/src/mutation-storage-adapter.ts`（listUnsettled）
- `packages/evolution-core/src/run-registry.ts`
- `packages/evolution-core/src/store/*`（snapshot port implementations）
- tests:
  - `unit-kernel.spec.ts`
  - `run-registry*.spec.ts`
  - `home-fence.spec.ts`
  - new `unit-converge.spec.ts`
  - fault injection fixtures

## 5. 回退

- 旧 snapshot 格式保持可读；`reverting` 是新增状态，旧代码读到会拒绝——回退时需保留 B1 代码或先回滚未完成 unit；这是数据格式升级的硬边界。
- 发布前先做“升级→产生 reverting→回退旧版”演练；若不通过，B1 不能合并。
- 不改旧 journal 格式；journal 只增诊断。
- run index 字段不变；persistRequired 只改错误传播。

## 6. 验收

- 8 个失败负例测试全绿；
- crash injection 覆盖 prepared/commit/undo 三窗口；
- 旧 profile 有 v1 store、无 v2 marker 的迁移不影响 B1；
- 全量 `unit-*` + run-registry spec、相关 gates；
- 独立复核 P0/P1=0。

## 7. 实施状态（2026-11-30）

已实现：

- snapshot state 增加 `reverting`；`MutationSnapshotPort.listUnsettled`，adapter 实现并保留 listPrepared 过滤；prune 不回收 reverting。
- commit 的 prepared snapshot 改为硬前置；写失败返回 `snapshot-unavailable` 且不跑 rollback/hook；journal 仍是 diagnostic（失败只 warning）。
- `recover`/`undo` 收敛到 `convergeSnapshot`：**先 preflight 全 target，再写 reverting**；在锁内重读 snapshot（避免等待期间 commit 被误回滚）；prepared/committed → reverting（硬）→ undone；失败留在 reverting 可续；undo drift 保留 `undo-preflight`，undo 失败码保留 `undo-failed`。
- `unit-journal` 允许 `committed → rolled-back`（显式 undo），仍拒绝其他 committed 回退。
- `run-registry` 引入 `persistRequired`；`begin` 失败删除 owned/controller 并抛 `run-index-persist-failed`；`settle` 用 required，失败恢复 running 行以便重试；`settleOrphan` 拒绝有 live owner 的外来行。
- 测试：`unit-converge.spec.ts` 10 个（snapshot 失败零写、recover prepared/reverting、preflight drift、锁内重读、undo reverting/undone、undo 续跑、recoverPrepared）；`mutation-storage-adapter.spec.ts` 覆盖 listUnsettled 与 reverting 不 prune；`run-registry-v2.spec.ts` 覆盖 begin 失败不留 phantom handle、settle 失败可重试。

结果：

- 定向单元：49/49（含新 6）。
- fast lane：817/817（修掉 `skill-observations` mtime flake：测试改用不同长度内容；B1 新增 13 个测试）。
- full lane：2589/2589 通过（从提交 8c92b2d3a 重跑；此前一次 2588/2589 为 curator 并发 flake，单文件重跑 75/75）。

未完成/明确 defer：

- fence 强制化（B3，与 state authority 一起）；
- legacy run index 的 foreign terminal merge 已有测试，并新增 foreign-live settleOrphan 拒绝；未新增双进程进程杀故障注入；
- `skill-observations` flake 已修；target-claim 并发 EPERM 未修，登记为 B9；
- native/CI fast lane 仍受 B0 ADR 约束：B1 本地已提交，但 native/CI 绿是 B2 前置硬门；B1 只算本地验收。
