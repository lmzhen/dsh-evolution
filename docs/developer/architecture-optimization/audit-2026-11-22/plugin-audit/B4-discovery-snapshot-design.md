# B4 设计：发现域快照与投影

- 日期：2026-11-30
- 状态：P1/P2-1/P2-2 部分已实施；单 store command/reachability 待续
- 范围：21 的 B4（P1-12）；审计 05 P1-1/P2-1/P2-2/P2-6
- 不变量：快照写失败必须有 typed 状态，不得伪装成 legacy 冻结；view snapshot 与 projection journal 对同一 view identity 只留一个事实；读按 absent/ready/stale/failed 降级；诊断可见。

## 1. 现状

- `main-entry.ts:189-204` 在 `agent/created` 调 `snapshots.put`，失败只 warn；
- `ViewSnapshotStore.isFrozen`（`view-snapshot-store.ts:76-79`）把 `snapshot === undefined` 与 featureEpoch 旧都返回 true；
- `projection-runtime.ts:219-221` 对 frozen 直接原样返回 decision，不再投影也不告警；
- 结果：一次 put 失败 → 该会话整个生命周期静默失去投影，无法与 legacy 会话区分。
- `ViewSnapshotStore` 手写 serial（`view-snapshot-store.ts:22,53`），`ProjectionJournal` 有读缓存（无 mtime 时永不失效，P2-2），`DomainMapStore` 有 `.bak` + 死 `rollback`（P2-1）。

## 2. 目标状态

### 2.1 快照状态

`ViewSnapshotStore` 增加显式状态：

```
ready(snapshot) | absent | stale(epoch) | failed(reason)
```

- `put` 失败不再吞：写一个进程内 `failed` 标记（含 reason），并返回 typed `snapshot-unavailable`；下一次 pre-step 可重试。
- `isFrozen` 改为 `snapshotState()`：
  - `ready` 且 epoch 匹配 → `ready`；
  - `absent` → `absent`（legacy，可投影）；
  - `failed` → `failed`（不冻结，下一次重试）；
  - epoch 不匹配 → `stale`（冻结）。
- `ProjectionRuntime` 在 `project` 前调用 `ensureSnapshot(agent)`：
  - `ready` 直接继续；
  - `absent`/`failed` → 用当前 view 生成并 `put`；失败返回 `failed`，但仍执行“无冻结投影”或按可投影状态降级，不得静默短路。
- 诊断：`snapshotState` 暴露到 health/doctor 的 discovery 行（failed/absent/ready）。

### 2.2 一次 store command

- 新增 `DiscoveryStateStore`（或 `ViewSnapshotStore` 扩展）把“session snapshot + projection journal record”合成一个 store command：
  - `commit({snapshot, journalRecord?})` 一次 `evolutionStore.command('discovery.state.rw')`；
  - 读 `query('discovery.state')`；
  - v2 路径用同一事务；legacy 路径仍可用两个文件，但通过一个 `transact` 包住；
- 同一 view identity（sessionId+viewKey）只允许一份 snapshot；journal 只保留最近 projection 记录；
- 删除 `ProjectionJournal` 的读缓存/私有 serial；统一用 core `makeSerialQueue`；
- 删除 `DomainMapStore.rollback()`/`.bak`（无生产调用方）。

### 2.3 读降级

- `readState()` 返回 `{kind:'ready'|'absent'|'stale'|'failed', reason?}`；
- `projection-runtime` 对 failed 不冻结，但把 `warn`/`degraded` 放进结果；
- 无快照时恢复路径走 `journal` 的 base，而不是默认 blocked。

### 2.4 reachability

- `runIds`/`resultRefs` 由调用方传入真实值；
- 空输入返回 `unmeasured`，不得写空集合当作 measured；
- `history` 字段改为 bytes 或 unit 计数，避免无界字符串。

## 3. 影响文件

- `packages/evolution-skill-discovery/src/main-entry.ts`
- `view-snapshot-store.ts`
- `projection-journal.ts`
- `projection-runtime.ts`
- `domain-map-store.ts`（删 rollback/.bak）
- `evolution-core/src/store/scoped-text-io.ts`（新 domain 映射）
- tests: `view-snapshot-store.spec.ts`、`projection-journal.spec.ts`、`projection-runtime.spec.ts`、`domain-map-store.spec.ts`、`main-entry.spec.ts`

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| put 失败 | 返回 typed failed，`isFrozen` 不为 true；下一 pre-step 重试 |
| 并发两个 hosted | 一个 store command 串行，不互相覆盖 journal |
| 无 mtime backend | journal 每次读盘或明确单宿主限制，不返回旧缓存 |
| `.bak` 写 | 不再创建 |
| reachability 空输入 | `unmeasured` |

## 5. 回退

- 保留旧 snapshot/journal 文件格式；新 store command 失败可回退旧两个文件路径。
- 删除 `.bak` 前确认无生产调用方（当前只有测试 rollback）。
- 快照状态是进程内/可重建派生，不引入新的持久权威。

## 6. 实施状态（2026-11-30）

已实施：

- `ViewSnapshotStore.put` 失败记录本进程 `failed` 并抛 typed `snapshot-unavailable`；
- `isFrozen` 只对“已存在且 epoch 旧”的快照冻结；missing/failed 都可投影，成功后清除 failed；
- `snapshotFailure()` 诊断入口；
- `ProjectionJournal` 删除读缓存；put/remove/removeView 的 read+write 全部在 `fence.run` 内，顺序 fence→serial；
- 删除 `DomainMapStore.rollback()` 与 transact 内 `.bak` 写；
- `footprint` 将 reading.unmeasured 转成 `skipped`，不再伪造 measured 0；
- state 迁移入口改为 `withWrite({fence, fileLock})`，锁序 HomeFence→state.lock；
- 测试：failed put 不冻结/可重试、journal RMW 双实例、domain-map 不再 rollback、reachability unmeasured。

结果：

- 定向 ci-only：view-snapshot 3/3、domain-map 2/2；
- journal 6/6；
- fast/full lane 待最终重跑。

待续：

- view snapshot + projection journal 合并为一次 store command；
- reachability `unmeasured` 已实施：缺 run/resultRef/manifest 输入返回 unmeasured，history 单位改 `blobs`；
- ~~删除 ViewSnapshotStore 私有 serial~~：已改用 core `makeSerialQueue`；DomainMapStore 的私有 queue 一并替换。

## 7. 验收

- put throw → 同会话仍投影/下一轮重试；
- absent vs failed 可区分；
- 双实例 journal 不丢记录；
- 无 `.bak`/cache/serial 私有实现；
- fast/full lane 绿，独立复核 P0/P1=0。
