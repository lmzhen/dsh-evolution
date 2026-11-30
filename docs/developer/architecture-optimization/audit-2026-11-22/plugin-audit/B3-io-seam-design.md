# B3 设计：IO / 平台接缝收敛

- 日期：2026-11-30
- 状态：P1 部分已实施；contract/body 待续
- 范围：21 的 B3；审计 P1-6（双默认 IO provider + 家族第二套原子写）
- 不变量：一个默认 IO provider（平台 `ctx.fs`）；一个原子写原语（平台 `writeFileAtomic`）；平台错误原样冒泡；`.bak` 只作迁移读。

## 1. 现状

- `evolution-io-node` 与 `evolution-io-platform` 都注册 `{ default: true }`：
  - `io-node.ts:41`、`io-platform.ts:206`；
  - 默认 provider 落在 `cordis.patch.yml` 行序 / HMR 顺序 / `fs` 是否存在。
- `io-node` 用 raw `node:fs`，并自建 staged temp + `.bak` 世代（`io.ts:634-742`）；
- `atomicWriteFiles` 没有生产调用方，只被 `evolution-commands` re-export + `atomic-write.spec.ts` 测试；
- 平台已有唯一原子写 `@deepseek-ai/dsh-atomic-write` 的 `writeFileAtomic(filename, content, {mode})`，读侧无锁、写侧原子 rename、Windows 有界重试；
- `connection.fetch.register` 已做路由校验，家族 `tryRegister` 把错误包成 Result 再 throw，属于二次包装。

## 2. 目标

### 2.1 唯一默认 IO provider

- 发布 bundle 只挂 `evolution-io-platform`；删除 `evolution-io-node` 行（package 保留为测试 double/显式非默认 provider）。
- `io-platform` 独占 `{ default: true }`；`io-node` 的 `registerProvider` 去掉 default（显式指定名称时可用）。
- `io-platform` 缺 `fs` 时 load 期 fail loud，不静默回落 node。
- `io-node` 不再出现在 `bundle-rows.json`/`cordis.patch.yml` 的 all/host 行；测试矩阵仍可直接 import/构造。

### 2.2 删除家族原子写

- 删除 `io.ts` 的 `FsOps`、`defaultFs`、`atomicWriteFiles`（约 150 行）；
- 删除 `evolution-commands` 的 `atomicWriteFiles` re-export；
- 删除 `atomic-write.spec.ts`；
- 删除 gate 的 `atomicWriteFiles` 合成 tripwire（`verify-lock-usage.mjs` 对 preset-installer 的旧形态检查）；gate 数量随之下降；
- 更新 `family-facts.json` 中对应 mutation probe。

注意：`memory-store.ts` 的 `.bak` 是 memory 文件漂移备份，`pre-1b-backup` 的 `merge-state.v2.bak.json` 是迁移备份；二者不是 `atomicWriteFiles` 的写世代，**不在 B3 删除范围**。

### 2.3 文件写入

- 需要原子替换的调用点统一用平台 `writeFileAtomic`；
- 多文件 composition 不再有跨文件事务语义；如果仍有调用方，改成逐个原子写、失败显式传播；
- 读路径继续无锁；写路径经由现有 HomeFence/目标锁，不新增锁。

### 2.4 connection 路由

- `registerHostRoutes` 直接调用 `connection.fetch.register`，错误原样冒泡；
- 删除 `tryRegister`/Result 往返；
- 保留 `/api/dsh-evolution/` 前缀断言；缺 `connection` 时 `hostSurface` 的 E-325 仍用于 doctor 的只读事实，但注册失败不得被吞。
- `inject`/`effect` 用公开 Context 类型，不 `as unknown as`。

### 2.5 contract capability

- 从 ports 派生 capability 列表；
- `CONTRACT` 用 port 集哈希校验，避免手写清单漂移；
- 不新增平台 API；只用公开 seam。

### 2.6 HTTP body

- 读 body 前先看 `content-length`；流式上限；
- 用 `TextDecoder` 解码，不用 Node `Buffer` 直接拼；
- 超限/解码失败返回 typed 4xx，不静默空 body。

## 3. 影响文件

- `packages/evolution-core/src/io.ts`（删 atomic writer）
- `packages/evolution-core/src/io-node.ts`（去 default）
- `packages/evolution-core/src/io-platform.ts`（唯一 default）
- `packages/evolution-core/src/http-routes.ts`
- `packages/evolution-platform/src/connection.ts`
- `packages/evolution-platform/src/contract.ts`（capability 派生）
- `packages/evolution-commands/src/index.ts`（删 re-export）
- `packages/evolution-commands/tests/atomic-write.spec.ts`（删除）
- `packages/scripts/bundle-rows.json`、`cordis.patch.yml`（去 io-node 行）
- `packages/scripts/verify-lock-usage.mjs`、`family-facts.json`、gate manifest（删 tripwire）
- tests: `io-platform.spec.ts`、`io-node.spec.ts`、`http-routes.spec.ts`、`verify-*`、bundle rows matrix

## 4. 失败负例

| 场景 | 期望 |
|---|---|
| `fs` 缺失 | `io-platform` load 失败，不回落 node |
| 两个 default provider | 启动 fail loud（registry 已有同名/默认冲突规则） |
| 原子写 rename 失败 | 平台错误原样返回，目标不残留半文件 |
| connection.register 非法路由 | 平台错误冒泡，不包装 |
| body 超 content-length/超限 | typed 4xx，不空 body |
| `.bak` 写入 | 生产路径不再创建 |

## 5. 回退

- 保留 `io-node` package 与 `nodeEvolutionIo()` 测试入口；回退时可把行加回 bundle，但不得同时声明 default。
- 删除 atomic writer 前先确认没有生产调用方（当前 grep 只有 tests/re-export/gate mutation）；回退用 git revert。
- gate tripwire 删除需同步 gate manifest/family-facts；回退一起回。

## 6. 实施状态（2026-11-30）

已实施：

- `io-node` 去掉 `{default:true}`，bundle-rows 删除 `evolution-io-node` 行，两份 cordis.patch.yml 重新生成；
- `io-platform` 保留唯一 default；
- 删除 `io.ts` 的 `FsOps/defaultFs/atomicWriteFiles`、commands re-export、`atomic-write.spec.ts`；
- connection 删除 `tryRegister`，`registerHostRoutes` 直接 `register`，平台错误冒泡；
- 旧合成 tripwire 替换为 `verify-io-single-default.mjs`（gate-36），检查 io-node default、bundle 行、atomic writer 回归；
- 更新 `family-facts.json`/gate manifest；
- `gen-bundle-patches --check`、`verify-gate-manifest`、`verify-io-single-default` 通过。

结果：fast 817 tests（一次 816/817，`store-provider.spec.ts` 并发 flake，单文件重跑 5/5）；full 2583/2583。

偏差记录：

- gate 总数仍为 103，没有下降：gate ID 必须连续，删 gate-36 会迫使 37..95 全部重编号；本批先把合成 tripwire 换成真实 IO 门，门禁数量下降留 B9 合并批次。

待续：

- contract capability 从 ports 派生：deferred 到 B8（与 service definition/consumer 契约一起做）；
- `.bak` 迁移读路径复核。

已补：HTTP body 先看 content-length，再 arrayBuffer，TextDecoder 解码（不再 `Buffer.from`）。

## 6.1 2026-11-30 修订：io-node 恢复唯一 default

fresh web profile 实测（DSH 0.2.2-rc.5，lab-b9）：平台 `ctx.fs` 默认是 workspace-write sandbox，family home 在 `$DSH_HOME/evolution`，写 `merge-state.json` 被拒：`file access denied under workspace-write mode`。原 B3 把 io-platform 设为 default 在生产 desktop 的宽权限下可用，但在 fresh web 默认权限下会让 `/evolution merge scan` 直接失败。

决定：

- **io-node 是唯一 default provider**（family home 的 Node IO 不受 workspace sandbox 限制）；
- io-platform 保留为**显式可选 provider**，不再 default；
- bundle rows 恢复 `evolution-io-node`；
- gate 反向：io-node 必须有 `{default:true}` 且在 bundle；io-platform 不得有第二个 default。

这是对 B3 “平台 fs 为默认”的 supersede；理由是平台沙箱语义与 family home 的跨 workspace 位置冲突，不是实现偏好。

## 7. 验收

- bundle rows 矩阵：io-node 唯一 default；io-platform 可选（2026-11-30 supersede）；
- `fs` 缺失/双 default 负例；
- 无 `atomicWriteFiles`/`.bak` 生产写；
- connection 错误冒泡；
- body 限制；
- fast/full lane 绿，独立复核 P0/P1=0。
