# B2 设计：merge 生产接线收敛

- 日期：2026-11-30
- 状态：核心接线+ports factory 已提交并本地复核；两条 fixture 测试延后 B9
- 范围：21 的 B2；审计 P1-7（resume 漏 stageHooks）、P1-8（unitFor 双实例）、P1-9（selector 双实现）
- 不变量：一次 run 只有一个 UnitTransaction、一个 ports 工厂、一个 selector 实现；生产路径与测试路径必须是同一对象。

## 1. 现状

- `runtime.ts` 有 6 处近似重复的 ports 组装：
  - pair（`:233`）、scan（`:278`）、candidates --retry（`:328`）、resume（`:482`）、approve（`:597`）；
  - 每处都手写 `commitPort`、`unit`、`limits`、`isBlocked`、`stageHooks`，resume 两处漏 `stageHooks`。
- `unitFor(deps)`（`:136`）在 `deps.unit` 缺失时现场 `new MergeUnitTransactions`，没有 `isActive`/`resolveFence`/`waitMs`；
  - `index.ts` 启动/recovery 的 unit（`:242`）带这些字段，但 `createMergeRuntime` 没有注入；
  - `unit-run-inactive` 门和 HomeFence 锁序在生产 approve/scan/pair 路径实际不生效。
- selector：
  - worker `scripts/engine-screen-worker.mjs:12-42` 复制 `selectWithErrors`；
  - host `src/adapters/select.ts:7-37` 是死实现，测试只测 host 版；
  - 生产 `process` 模式 worker 自己算 selection，修改 host 不生效。

## 2. 目标结构

### 2.1 唯一 UnitTransaction

- `index.ts` 在创建 runtime 前只构造一次 `MergeUnitTransactions`，带：
  - `isActive: async runId => await runs.hasOwner(runId)`；
  - `resolveFence: () => homeFenceFrom(ioCtx)`；
  - `serial`、`claim`、`backend`、`now`。
- `createMergeRuntime({ ..., unit })` 注入。
- `MergeRuntimeDeps.unit` 从 optional 改为 required（或显式 `unitFor` 抛错），删除 runtime 内 `new` 与 `skillLibraryUnitBackend` 兜底。
- `unitFor(deps)` 删除；所有提交点直接用 `deps.unit`。
- 测试：装配级断言 runtime.unit 与 recovery 是同一引用；approve/scan/pair 提交前 `isActive=false` 时返回 `unit-run-inactive`。

### 2.2 ports 工厂

在 `runtime.ts` 新增：

```ts
type RunMode = 'pair' | 'scan' | 'retry' | 'resume' | 'approve'
function makeRunPorts(runId: string, mode: RunMode, options: {...}): {
  channel: ChannelScanPorts
  round2?: NewChildRound2
}
```

固定字段：

- `io/home/runId/cards/channel/parent/allow/timeoutMs/approval/commitPort/unit/limits/isBlocked/stageHooks`；
- `stageHooks` 无条件进入 channel 与 round2，resume/approve 不会漏；
- 差异只通过 options：
  - `screening` / `resolve` / `forcedDecision` / `round1Override`；
  - `approval`、`agentless`、`parentRunId`。
- 六个调用点改为 `makeRunPorts(runId, mode, {...})`，禁止再手写字段。
- 测试：6 种 mode 的 ports 矩阵，断言 channel/round2 都带 `onChild/onChildClosed`；resume 用真实 `createNewChildRound2`，断言 `onChild` 被调用。

### 2.3 selector 单实现

- engine `report-map.js` 增加 `selectWithErrors(report)`，把 error 对行路由、L2/verdict=1、reportOnly、skipped 逻辑并进去；
- 对 row 做一次 shape 归一（`a/b` 字符串，缺 pairKey 补）；
- worker `engine-screen-worker.mjs` 直接 import engine 公共 API；
- 删除 `src/adapters/select.ts`；`engine-screen.ts` 删除 `deps.select` 死分支，只接受 worker result.selection，缺失即 `selection-missing` typed failure；
- 测试：worker 子进程 fixture report 端到端，断言 candidates/skipped/reportOnly；host 不再有 selector 测试。

## 3. 影响文件

- `packages/evolution-merge/src/runtime.ts`（ports factory、删除 unitFor）
- `packages/evolution-merge/src/index.ts`（构造唯一 unit、注入）
- `packages/evolution-merge/src/engine-screen.ts`（删 deps.select）
- `packages/evolution-merge/src/adapters/select.ts`（删除）
- `packages/evolution-merge/scripts/engine-screen-worker.mjs`
- `packages/evolution-merge-engine/src/report-map.js`（selectWithErrors）
- tests: `runtime-ports-matrix.spec.ts`（新）、`pair-resume.spec.ts`、`runtime-approve.spec.ts`、`engine-worker.spec.ts`、`select-host.spec.ts`（删/改）

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| resume round2 创建 | stageHooks 已绑定，`merge_stage` 可解析 |
| unit 未注入 | `createMergeRuntime` 构造失败，不静默 new |
| run 已取消后 commit | `unit-run-inactive` 拒绝 |
| worker 未返回 selection | `selection-missing` typed failure，不偷偷用 host 死实现 |
| selector drift | worker 与 host 用同一函数，单测直接测 worker |

## 5. 回退

- 工厂是纯装配重构，不改 merge 状态/协议；回退恢复旧 runtime 文件即可。
- 唯一 unit 注入需要 index 与 tests 同步；若出问题，临时保留 `unitFor` 的旧构造一个批次，但不得长期双源。
- selector 删除 host dead code 前先保留 worker 端到端测试；若 engine 导出不便，host `select.ts` 改为 `export { selectWithErrors } from engine` 一版，再删。

## 6. 实施状态（2026-11-30）

已实施：

- `index.ts` 构造唯一 `MergeUnitTransactions`（带 `isActive`/`resolveFence`/`serial`），经 `createMergeRuntime({ unit })` 注入；runtime 用一次 `resolvedUnit`，不再每个调用点 new；
- resume channel ports 补 `stageHooks`；round2 原有；
- selector 下沉到 engine `report-map.js` 的 `selectWithErrors`，worker 直接用；host `adapters/select.ts` 删除，engine-screen 缺 selection 即 fail；测试改 import engine。

结果：fast 817/817、full 2589/2589（overlay 从改动后源码；engine lib 在 overlay 重建，未入库）。

已实施补充：

- channel 调用全部改为 `channelBase(runId, cards)`，round2 调用改为 `round2Base(cards)`；common 字段（含 stageHooks、unit、limits、isBlocked）只在一处；
- `unitFor` 保留一个 per-runtime fallback 实例，并新增 injected-unit 测试。

结果：fast 817/817、full 2589/2589。

复核后修复：

- gate-86：重新生成并提交 `index.bundle.js` + manifest（verify-bundle-fresh OK）；
- `index.d.ts` 补 `selectWithErrors`；
- fallback unit 带上 `isActive`；
- engine-screen 的 selection 缺失改为 typed `selection-missing`。

待完成（测试债，不阻塞本地运动）：

- 真实 resume round2 stageHooks 装配测试（channel stageHooks 已由 `runtime-unit-scan` 覆盖）；
- unit-run-inactive 已有 `library-adapter.spec.ts` 行为测试；
- worker selector fixture 端到端。

## 6.1 验收口径修订（2026-11-30）

- `runtime-ports-matrix.spec.ts`、resume round2 stageHooks 装配、worker selector fixture E2E **尚未实现**；不要把这三项当作已完成验收。
- 当前可复算的验收是既有 merge/undo/v2-bridge 套件与 B6 fresh bootstrap；上述三项登记为 B9 前测试债。

## 7. 验收

- 6 处 ports 矩阵测试；
- resume 真实 child round2 + stageHooks 测试；
- unit-run-inactive 装配测试；
- worker selector fixture 测试；
- fast/full lane 绿；独立复核 P0/P1=0。
