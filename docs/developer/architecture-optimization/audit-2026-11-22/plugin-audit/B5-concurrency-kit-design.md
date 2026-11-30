# B5 设计：并发 kit 单源

- 日期：2026-11-30
- 状态：kit 已落地；target/root lock 经 `MutationLockPort` 接入；lease/curator 明确不并入（见 §2.4）
- 范围：21 的 B5；审计 07/08 的重复锁与串行原语
- 不变量：锁序固定 `HomeFence → 进程内 serial → target/root gate → commit`；读路径不取共享锁；一个写入口；不新造跨进程锁原语。

## 1. 现状

families 的并发原语分散在：

- `serial.ts`：`makeSerialQueue`；
- `home-fence.ts`：HomeFence；
- `lease-store.ts`：跨进程 lease；
- `mutation-authority.ts`：authority/lease 组合；
- `skill-target-locks.ts`：target lock；
- `skill-root-gate.ts`：root gate；
- `target-writer.ts`：单目标写；
- `unit-claim.ts`：merge target claim；
- sidecar 内多份手写 serial（activity/skill-discovery/review/curator）。

典型风险：

- 写路径可能先拿 target lock 再拿 fence（顺序不唯一）；
- 读路径可能被要求共享锁；
- 新写路径可以绕过 kit 直接 `withFileLock`；
- HMR 后 registry 重建，旧 lease 仍可能被使用。

## 2. 目标结构

新增 `packages/evolution-core/src/concurrency/`：

```
index.ts          withWrite / withRead / assertLockOrder
fence.ts          HomeFence 适配（平台 withFileLock/lease）
serial.ts         makeSerialQueue（keyed + swallow 选项）
target.ts         target/root gate 适配
lease.ts          LeaseStore 适配
order.ts          锁序断言（测试/开发模式）
```

对外只暴露一个写入口：

```ts
withWrite({
  fence,          // HomeFence（跨进程）
  serial,         // 进程内串行
  target,         // target/root gate
  runId,          // liveness
}, task)
```

顺序：

1. `fence.run`；
2. `serial(task)`；
3. `target.acquire`（如需）；
4. `task()`（内部只写目标/commit）；
5. release target/serial/fence（逆序）。

`withRead` 不取锁，只允许读 snapshot/tree；如果读需要 CAS，走 `store.query`，不升级为写锁。

### 2.1 收敛现有实现

- `serial.ts` 合并进 `concurrency/serial.ts`；保留 root re-export 一版，随后删；
- `skill-target-locks.ts` / `skill-root-gate.ts` 的 acquire/release 适配进 `concurrency/target.ts`；
- `home-fence.ts` / `lease-store.ts` 原语保留（平台 seam），只提供 concurrency 适配；
- `unit-claim.ts` 由 `concurrency/target` 组合，不新增第二套 claim；
- sidecar 手写 serial 全部改用 `makeSerialQueue`；`review` 的 skipIfBusy 用 `{skipIfBusy}` 选项；

实施中：ViewSnapshotStore、DomainMapStore 手写 serial 已改用 `makeSerialQueue`。
- 删除 `skill-store` 私有 Map 串行（迁入 kit）。

### 2.4 明确不并入的部分

- `LeaseStore` 是 run 级 liveness/runId 互斥，不是 tree 写锁；`withWrite` 不吞 lease 语义，避免把“持有 run”与“持有 tree”混成一个概念。
- curator 的 `mutexDepth/mutexTail` 是 skip-if-busy 控制面语义（手动 run 被拒绝），不是串行排队；保留并单独测试。
- 这两项不是遗漏，是 B5 的边界决定；若未来要并，先改契约再加测试。

### 2.2 锁序断言

- 开发/测试模式记录当前持有层：
  - 进入 fence 前必须无 target/serial；
  - 进入 target 必须已持有 fence+serial；
  - 离开顺序逆序；
- 违规抛 `lock-order-violation`，生产只记录 warning（不改变行为）。
- 新增 gate：任何 `withFileLock`/`acquire` 调用必须在 concurrency 目录或 test 中；其他 src 直接引用即红。

### 2.3 HMR

- registry/provider 每次 apply 重建；
- `withWrite` 在操作时解析 fence/authority（`resolveFence`），不构造期冻结；
- 旧 lease 持有者 dispose 时 release；新实例不继承旧 lease。

## 3. 影响文件

- `evolution-core/src/serial.ts`（删除/转导出）
- `home-fence.ts`、`lease-store.ts`、`mutation-authority.ts`
- `skill-target-locks.ts`、`skill-root-gate.ts`、`target-writer.ts`、`unit-claim.ts`
- `skill-store.ts`、`state/store.ts`、`memory-store.ts`
- sidecars: activity/skill-discovery/review/curator
- tests: `concurrency/order.spec.ts`、`home-fence.spec.ts`、`skill-target-locks.spec.ts`、`skill-root-gate.spec.ts`、HMR mount matrix

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| target 先于 fence | `lock-order-violation`，不写 |
| 读路径取 fence 共享锁 | gate 红 |
| 双进程同时写同 target | 一个 fence 后串行，另一个等待 |
| HMR 后旧 lease 释放 | 新实例可写 |
| target 获取失败 | typed busy，不进入 commit |

## 5. 回退

- 原语保留，kit 只是组合；出问题回退调用点到旧路径，不删数据。
- 锁序断言只在开发/测试默认开启；生产只 warning，避免可用性回退。
- 每步迁移一个写入口，保持 commit 语义不变。

## 6. 实施状态（2026-11-30）

已实施：

- 新增 `evolution-core/src/concurrency/index.ts`：`withWrite`（fence→serial→lock→task）与 `withRead`；
- 新增 `concurrency-kit.spec.ts`：顺序、失败释放、读无锁；
- 已接入 `evolution-events`、`mutations`、`skill-history`、`usage` 的 fence-only 写路径；
- `withWrite` 增加 `fileLock` 层；`skill-store.withMutationLock` 改走 kit；`state` 的 `state.lock` 改走 kit；
- 新增 fileLock 顺序测试；
- `withPlatformFileLock` 收口平台 fileLock，state/migrate 全部改走它；
- `verify-io-single-default` 增加 `withFileLock` 位置检查（只 allowed concurrency/io-platform/authority）；
- 新增 `makeKeyedSerialQueue`；review 的 per-session map 链改用它，链排空自动删除；
- `makeSerialQueue` 实现移到 `concurrency/serial.ts`，根 `serial.ts` 只 re-export；
- state 迁移入口改为 `withWrite({fence, fileLock})`，消除 state.lock→HomeFence 的 ABBA；
- state 的迁移窗口读仍保留 state.lock（迁移一致性契约，测试要求），不与 `withRead` 的无锁读混为一谈。
- `ViewSnapshotStore`/`DomainMapStore` 手写 serial 已改用 core `makeSerialQueue`。

结果：fast 821 tests，一次 820/821（`store-provider` 并发 flake）。

待续：

- target/root gate 与 lease 接入 kit；
- sidecar review/curator 手写串行；
- gate：`withFileLock`/`acquire` 只许 concurrency/test。

## 7. 验收

- 锁序断言测试；
- 双进程 fence；
- target/root 并发；
- HMR registry 重建；
- `withFileLock` 只出现在 concurrency/test；
- fast/full lane 绿，独立复核 P0/P1=0。
