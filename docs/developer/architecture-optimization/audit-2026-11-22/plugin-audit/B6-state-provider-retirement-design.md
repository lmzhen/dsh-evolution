# B6 设计：state provider 3→2 与 v1 退休

- 日期：2026-11-30
- 状态：v1 退休 guard + 启动时自动 v1→v2 迁移 + 迁移后不注册 v1 已实施；剩余收尾待续
- 范围：21 的 B6（P1-14）；85 的“一个 store provider、legacy 一次性导入”
- 不变量：一个可写 state 权威（store-v2）；domain 只作迁移源；v1 `store` 不再可写；迁移失败 load 失败；不双写、不双跳。

## 1. 现状

注册三个 provider：

- `domain`：storage-domain 表（迁移源）；
- `store`：JSON 镜像 + `state.lock`（生产 desktop 当前 v1）；
- `store-v2`：MVCC head（目标权威）。

`auto` 通过 marker 选择；`store-plugin.ts` 在 apply 时先 `activatePendingStateV2`，再注册三个 provider。`activatePendingStateV2`、staged pending marker、v1 的 JSON 写入构成双跳/重复启动路径。

生产 desktop 仍是 v1 `store`，且带 `.migrated-from-domain.json`（无 v2 marker）；在真实迁移完成前不能删 v1 读路径。

## 2. 目标

### 2.1 provider 解析（启动时 fail，不 warn）

```
pin 显式 = 'store-v2'      → 必须已注册，否则 load fail
pin 显式 = 'domain'        → 只读迁移源，写入必须被拒绝
pin 显式 = 'store'         → v2 marker 存在则拒绝（已退休）；否则只允许迁移读
pin = auto:
  .migrated-to-store-v2.json 存在 → store-v2
  .migrated-from-domain.json 存在 → store-v2（若可原地读 v1，先单次导入）
  否则 → domain（迁移源）
```

- `pin` 不匹配任何已注册 provider：启动 fail（不再 warn + 回退 auto）；
- 没有 marker 且无 domain：拒绝猜测，不再静默选 `store`。

### 2.2 v1 退休

- `PROVIDER_STORE` 从“可写 provider”降为“只读迁移源”；
- v1 写入入口在 B6 后关闭：`save*/transact*` 对 `store` pinned 调用返回 typed `state-provider-retired`；
- 迁移路径：读 v1 `state/store.json` → 一次 `StoreKernel` commit → 写 `.migrated-to-store-v2.json`；
- 迁移成功后删除/保留 v1 字节：保留只读，不双写；
- removal 版本：`0.62.0`；发布前确认 desktop 已迁移。

### 2.3 单次 staged migration

删除：

- `activatePendingStateV2` 的双跳/重复启动路径；
- store-plugin 在 apply 内再 activate 的第二次机会；
- pending marker 的重复消费。

改为：

```
host start
  → read activation marker
  → if pending: store-v2 bootstrap once (inside fence+state.lock)
  → verify head
  → write active marker
  → provide evolutionActivationReady
  → register providers
```

失败：整个 load 失败并暴露原因，不把消费者永久留在 PENDING；下一次启动可重试 pending。

### 2.4 读路径

- store-v2 读只读 head→commit→objects，不取 state.lock；
- domain/v1 迁移读可以在迁移锁内一次性完成；
- 迁移窗口外的普通读不允许取 `state.lock`（已有测试要求迁移读例外，保留）。

## 3. 影响文件

- `state/constants.ts`、`activation.ts`、`ready.ts`、`store-plugin.ts`；
- `state/store.ts`（v1 provider）、`state/v2-provider.ts`、`state/migrate.ts`；
- `state/activation.ts` 的 `StoreActivationMode`；
- tests: `state/v2-provider.spec.ts`、`state/store-provider.spec.ts`、`state/activation.spec.ts`、`state/store-migration.spec.ts`、`state/staged-promotion-first-start.spec.ts`、`commands/migrate-state.spec.ts`；
- `packages/INSTALL.md`、`docs/developer/architecture.md` 的 provider 段。

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| pin=store-v2 未注册 | load fail，不放宽为 auto |
| pin=store + v2 marker | 拒绝写，提示已退休 |
| v1→v2 迁移中断 | pending 保留，下次重试；head 未提交则旧字节可读 |
| 迁移后 v1 写 | typed retired，不双写 |
| domain 写 | 拒绝，domain 只读 |
| 无 marker 无 domain | 拒绝猜测，不静默 store |

## 5. 回退

- v1 字节保留只读；迁移失败不影响旧 host 启动（旧版本仍可读 v1）；
- 新版本发现 v1 无 marker 时只做一次性导入，不删数据；
- 回退旧版本：v2 marker/head 已存在时旧版本不识别，会按 v1 启动 → 必须在迁移前备份；回退边界写入 release notes。

## 6. 实施状态（2026-11-30）

### 6.1 真实 home 副本迁移演练

- 源：`D:\dsh-homes\desktop\evolution`（生产 desktop v1 store，359 MB）；
- 副本：`D:\dsh\_lab\b6-evolution`；
- 命令：`migrateStateToV2(ctx,{io,home:copy})`，通过 overlay 构建产物执行；
- 结果：
  - `reviewSessions: 3`、`pending: 1`、`curator: false`；
  - `.migrated-to-store-v2.json` 写入，`source/store-v2`、commitId 记录；
  - `store-v2/head.json`、`commits/`、`objects/` 生成；
  - v1 `state/store.json` SHA256 迁移前后一致：`EE53D782...DB3842`（未改写）。
- 限制：这是**副本上的迁移函数演练**，不是真实 host 启动；host 启动路径由 `store-plugin` 自动调用。

### 6.2 真实 host 启动自动迁移（2026-11-30）

- 复制生产 desktop evolution home 到 `D:\dsh-homes\lab-b6\evolution`（359 MB），复制 lab profile 为 `b6`；
- `DSH_HOME=D:\dsh-homes\lab-b6`，启动 DSH 0.2.2-rc.5 web host（端口 63862）；
- 启动成功，宿主输出 `dsh web: http://127.0.0.1:63862/?token=…`；
- 无人工命令，`store-plugin` 自动完成 v1→v2：
  - `.migrated-to-store-v2.json` 写入，mode=`store-v2`，source=`store`；
  - `store-v2/head.json` + `commits/` + `objects/` 生成；
  - v1 `state/store.json` SHA256 迁移前后一致：`16D21CAC…CF6FA2E`，字节未被改写；
- 说明：这是真实 host 启动路径的副本演练，不是生产 home；真实 desktop 尚未迁移。


已实施：

- pin `store` 且 v2 marker 存在时，启动直接报 `retired`，不再允许 v1 继续可写；
- `store-plugin` 启动时，若存在 v1 `.migrated-from-domain.json` + `state/store.json` 且无 activation，自动执行一次 `migrateStateToV2`；
- 迁移成功后不注册 v1 provider（2 providers：domain + store-v2）；
- pin `domain` 且 v2 active 时写方法拒绝（domain 只读迁移源）；
- 迁移失败 load fail，不留下半激活 head；
- 测试：
  - `state.spec.ts` 退休 guard（pre-tag 7/7）；
  - `store-migration.spec.ts` v1 自动迁移 + v1 不注册（10/10）；
  - `state-auto.spec.ts` 坏 v1 在 StorePlugin apply 时 fail（6/6）；
  - `staged-promotion-first-start` 3/3。
- fast 823/823；full 2589/2591（2 个 `installer.spec` 并发超时，单文件此前 32/32）。

待续：

- 真实 desktop/lab home 迁移演练与回退证据；
- 并发启动/中断恢复测试；
- 删除 v1 注册/代码的 removal 版本。

## 7. 验收

- 已装 v1 / v2 / domain profile 升级；
- v1 迁移后读一致；
- 迁移中断恢复；
- 并发启动只 promote 一次；
- 旧 home 导入；
- fresh profile 不出现 PENDING；
- fast/full lane 绿，独立复核 P0/P1=0。
