# 08 系统完整性框架（SIF）

本文件把 7 份审计报告中的全部 P1/P2/P3 收束到一个统一框架：先用第一性原理定义系统不可违反的规律，再用系统科学解释这些问题为什么会成群出现，最后用系统工程把修复、验证和治理排成可执行、可验收的路线。

它不是第 8 份问题清单，而是前面 7 份清单的**共同解释与决策框架**。目标形态与大规模重构方案见 [09-optimal-refactor-blueprint](09-optimal-refactor-blueprint.md)，执行计划/Kernel 设计见 [10-refactor-execution-plan](10-refactor-execution-plan.md)；具体证据、`file:line` 和未覆盖项仍以各报告为准。

## 0. 结论摘要

- 本轮审计口径：**P0=0，P1=19（12 条运行时缺陷 + 7 条架构性 P1），P2=44，P3=41**。
- **P0=0 表示“没有确认的数据损坏/安全越界”，不是“没有 P0 风险”。** 02-P1-1、01-P1-1、06-P1-1 都具有 P0 潜力：一旦在真实宿主上用“确认写入 → 立刻 kill -9”或双平面并发复现，就应升级 P0。发布前必须用故障注入把这三条钉死。
- 这些问题不是 19 个孤立 bug，而是 **4 条系统性失效链**：
  1. **权威分裂**：同一决策有第二份实现/第二个默认 provider/第二张表，漂移后无人负责。
  2. **恢复不闭合**：多步写入只保证“正常路径”，崩溃窗口没有统一收敛路径。
  3. **反馈失真**：失败被读成空/legacy/成功，测试/门禁验证的是死分支或代理指标。
  4. **复杂度只增不减**：provider、锁原语、兼容层、门禁、导出面持续累积，没有退休机制。
- 一句话框架：**五域（数据、契约、组合、反馈、演化）× 十律（I1–I10）× 三条闭环（写、投影、保障）**。

## 1. 第一性原理

### 1.1 系统目的

插件族的目的不是“提供若干命令/面板”，而是：

> 在单机、可崩溃、可并发、可升级的环境里，把用户/代理的意图安全地落成可恢复的技能与决策状态，并把同一事实一致地投影给命令、工具和 UI。

据此，系统的价值顺序是：

1. **不丢已确认的状态**；
2. **不产生互相矛盾的权威事实**；
3. **失败可见、可恢复**；
4. **用户可理解、可操作**；
5. **可演进、可删除**。

### 1.2 不可再分的事实

| 事实 | 推论 |
|---|---|
| 进程可在任意两条指令之间崩溃；内存写入不是持久证据 | 确认写入前必须有持久证据；恢复不能依赖 best-effort 日志 |
| 文件写可能失败、可能只写一半、可能被并发替换 | 需要原子发布/不可变对象/单写者；不能假设 `writeFile` 成功即持久 |
| 同一 home 可能有多个进程/多个平面 | 跨进程写必须只有一个总序；读者可无锁但必须看到完整代 |
| 外部 API/模型调用不可回滚 | 外部副作用必须幂等/可重试/有明确未决态，不能伪装成事务 |
| 任何代码事实都可能在另一处被复制 | 必须用结构和门禁保证“一个事实一个家”，不能靠注释 |
| 测试只能采样有限状态 | 关键不变量要用故障注入/组合矩阵/真实宿主覆盖，不能靠“全绿”证明 |

### 1.3 十条系统不变量

| ID | 不变量 | 被违反后的典型后果 | 验收方式 |
|---|---|---|---|
| I1 | **单写者、全序提交**：每个 home 的持久写只有一个跨进程临界区；锁顺序有唯一权威 | 跨平面并写、丢更新、ABBA | 双进程写压测；静态锁图；锁序断言 |
| I2 | **确认即可恢复**：返回成功前，恢复所需的证据已经持久化 | 确认后崩溃丢写；WAL 空转 | ack→kill -9；故障注入；恢复读 |
| I3 | **原子可见**：读者只能看到旧代或新代，不能看到半发布 | 半 head/半 tree；读到临时窗口 | 并发读者+head 切换；无 torn 断言 |
| I4 | **收敛恢复**：任意写步骤崩溃后，存在自动/一条命令可完成的收敛路径，终态必为 before 或 after | undo 死状态；永久 running；需手工修 | 每个写步骤前 kill；恢复后状态断言 |
| I5 | **单一权威**：一个能力/状态/决策只有一个定义、一个 owner、一个生产路径 | 两份 selector/fallback/provider 漂移 | 重复定义扫描；生产路径唯一性测试 |
| I6 | **失败显式**：读/写失败不得映射为“空/legacy/成功”，必须有 typed 状态和诊断 | 会话永久冻结；run 消失；假绿 | 失败注入；所有 catch 语义审计 |
| I7 | **生命周期完整**：注册是 effect；消费者在依赖就绪后构造；HMR/late-provide 有确定状态 | 并行 mount 抢跑；pending 无声；重挂泄漏 | 组合矩阵；dispose/重挂测试；ready 门禁 |
| I8 | **边界纪律**：跨进程锁、原子写、secret、平台能力只走平台公开 seam | 第二套原子写/默认 provider；环境相关行为 | seam allowlist；依赖图；配置矩阵 |
| I9 | **证据同层**：声称的保证必须由同一层的测试/门禁验证；不得用代理指标冒充 | 死分支测试通过；门禁只查 token；文档漂移 | claim→evidence 矩阵；mutation 测试；真实宿主 |
| I10 | **复杂度付租**：每个 provider/兼容层/重复实现/门禁都有 owner、到期日、删除判据 | 3 套 provider、5 套并发原语、门禁第二产品 | 债台账；到期告警；删除演练 |

## 2. 系统模型

### 2.1 五域

| 域 | 拥有的东西 | 系统边界 | 主要报告 |
|---|---|---|---|
| **D 数据基座** | Home 字节、head/commit/objects、tree/unit、run index、reports、sidecar、锁/恢复 | 文件系统、平台 IO/atomic-write、HomeFence | 01、02、05、06 |
| **I 契约界面** | service definition、ports、surface/command id、route、错误契约、locale/fallback | 平台 connection/ui-slots/credentials；客户端 | 02、04、06 |
| **C 组合装配** | plugin row、inject/provide、readiness、ports 组装、生命周期/HMR | Loader/DI、bundle、profile | 03、05、06 |
| **O 反馈保障** | tests、gates、fault injection、release evidence、docs、telemetry | CI、发布链、真实宿主 | 04、07 |
| **E 演化治理** | provider 模式、迁移、兼容层、死代码、导出面、依赖/包边界 | 版本线、旧数据、平台升级 | 07 |

### 2.2 三条闭环

**写闭环**：用户/代理 → 命令/工具 → domain service → 介质选择 → HomeFence → StoreKernel/UnitKernel → head/commit/object → 回执。

**投影闭环**：commit → query → view/adapter → route/tool/UI → 用户；读者无锁，但必须看到完整代。

**保障闭环**：变更 → 静态门禁/单测 → 组合/故障注入 → 真实宿主 → 发布证据 → 反馈到设计。

三条闭环共享一个控制点：**介质/权威选择**。只要这个选择不唯一，三条闭环都会以不同方式失真。

### 2.3 状态空间

当前部署组合不是“一个实现”，而是：

- 持久状态：`domain` / `store` / `store-v2` 三套 provider，两代迁移；
- 介质：legacy 文件 / v2 domain；
- 并发：HomeFence / state.lock / target locks / 进程内 serial / lease；
- 组合：host/all 两个 bundle、多种 profile、HMR/late-provide；
- 平台：rc.5 平台线、不同 fs/credentials 可选服务。

状态空间过大是 P1/P2 的结构性来源：每增加一个组合，恢复、测试、文档都要乘一次。**减少状态空间，比给每个组合补测试更根本。**

### 2.4 锁的两类（避免自相矛盾）

- **跨进程锁**：写临界区必须只有一个权威（HomeFence，底层平台 `withFileLock`），有唯一顺序。06 报告核过：审计未发现绕开 HomeFence 的第二套**写临界区**；但存在 target lock/lease 等次级锁族，其组合顺序仍是 07-P1-3 的架构债。
- **进程内/租约原语**：允许存在，但必须收敛到一个 kit，且不能伪装成跨进程保证。目前有 ≥5 套，是 07-P1-3 的架构债，不是当前的数据安全 P0。

同样，IO 的 P1 不是“多了一把锁”，而是**两个默认 provider + 家族自有原子写**，使跨进程语义可能绕过平台。

## 3. 全量问题映射

### 3.1 运行时缺陷 P1（12 条）

| ID | 缺陷 | 主违反 | 系统性类别 | 证据（代表） |
|---|---|---|---|---|
| 01-P1-1 | 无 HomeFence 时 legacy `runs.json` RMW 只有单进程串行，两平面可并写 | I1/I5 | 权威分裂 | `evolution-merge/src/index.ts:221`、`run-registry.ts:371/588` |
| 01-P1-2 | `settleOrphan()` 对外来行返回 true 不落盘；`settle()` 静默丢终态 | I4/I6 | 反馈失真 | `run-registry.ts:554-559,654` |
| 01-P1-3 | `begin()` 契约说“入索引才返回”，`persist()` 吞错 | I2/I6 | 恢复不闭合 | `run-registry.ts:124-129,447-478,602-606` |
| 02-P1-1 | UnitKernel prepared 快照/journal best-effort，崩溃后不可恢复 | I2/I4 | 恢复不闭合 | `unit-kernel.ts:423-430,447-448,463-466` |
| 02-P1-2 | undo 与 recover 顺序相反，中途崩溃进入不可收敛死态 | I4 | 恢复不闭合 | `unit-kernel.ts:622-637,582-583` |
| 03-P1-1 | resume 漏传 `stageHooks`，round2 子代理失去 `merge_stage` | I7 | 组合装配 | `runtime.ts:482-500` vs `:240-244` |
| 03-P1-2 | 生产 UnitTransaction 由 `unitFor()` 现场 new，丢 `isActive/resolveFence`，与 recovery 双源 | I5/I7 | 权威分裂 | `runtime.ts:136-140`、`index.ts:242,362-384` |
| 03-P1-3 | selector 两份实现，生产走 worker 复制品，测试只覆盖 host 死分支 | I5/I9 | 反馈失真 | `engine-screen-worker.mjs:12-42`、`select.ts:7-37` |
| 04-P1-1 | 命令输出只本地化一半；doctor facts/runtime 表无 locale | I6/I9 | 契约侵蚀 | `host-locale.ts:13-46`、`doctor-view.ts:82-125` |
| 04-P1-2 | fallback 双源漂移；skill-health 指向无输出命令 | I5 | 权威分裂 | `command-fallback.ts:27-44`、`merge-ui/fallbacks.ts:1-12` |
| 05-P1-1 | 发现域快照写失败只 warn，`isFrozen` 把“无快照”当冻结，整会话永久失去投影 | I4/I6 | 反馈失真 | `main-entry.ts:189-204`、`view-snapshot-store.ts:76-79` |
| 06-P1-1 | IO 两个 provider 同时 `default:true`，且家族自带第二套原子写 | I1/I8 | 边界失守 | `cordis.patch.yml:39-42`、`io-node.ts:41`、`io-platform.ts:206`、`io.ts:634-742` |

### 3.2 架构性 P1（7 条）

| ID | 问题 | 主违反 | 为什么是 P1 而不是 P2 |
|---|---|---|---|
| 02-P1-3 | tree manifest 不是读权威，却用全树读生成、发布延后且可失败 | I5/I9 | 一旦切读权威就会读到旧代；设计承诺与实现相反 |
| 07-P1-1 | core 单包三层、31k 行、73 条 barrel export、13/19 包依赖 | I5/I10 | 层边界不可执行，任何变更都可能跨层传播 |
| 07-P1-2 | 持久状态 3 套 provider + 两代迁移链 | I5/I10 | 每套介质都要恢复/测试/文档；已产生启动屏障 P1 |
| 07-P1-3 | 并发/租约原语 ≥5 套，无单一顺序权威 | I1/I5 | 锁顺序只能靠注释；新增路径会继续分叉 |
| 07-P1-4 | 门禁自成第二套产品（103 gate / 23k 行） | I9/I10 | 代理指标膨胀，语义覆盖未必增加；维护成本挤占产品 |
| 07-P1-5 | vendored 引擎 5,200 行测试不在门禁车道 | I9 | 引擎行为回归不可见，边界假设无证据 |
| 07-P1-6 | client 复制 core 纯函数 | I5/I10 | 跨边界漂移，已二次失效（guards 注释） |

### 3.3 P2 的四个簇（44 条）

| 簇 | 条目 | 共同机制 | 处理批次 |
|---|---|---|---|
| **D 数据/恢复** | 01-P2-1..8；02-P2-1..3；05-P2-1..6（17） | 锁序/缓存/备份/单位/多宿主/失败静默 | B0 恢复收敛、B2 数据基座 |
| **C 组合/merge** | 03-P2-1..8（8） | 重复组装、O(n²)、错误分类、报告假数据、worker 生命周期 | B0 merge 接线、B1 契约 |
| **I 契约/界面** | 02-P2-4；04-P2-1..7；06-P2-1..4（12） | 语言源分叉、fallback 语义、服务定义缺失、env shim、错误二次包装 | B1 契约收口 |
| **E 演化/架构** | 07-P2-1..7（7） | 双 YAML、未用导出、文档漂移、大文件、scope 分裂、多语言资产 | B2 架构退休、B3 文档 |

### 3.4 P3 的六个主题（41 条）

| 主题 | 条目 | 处置 |
|---|---|---|
| 注释/命名/文档漂移 | 01-P3-2/3/6；02-P3-3；04-P3-1；07-P3-2/4 | 随对应代码批一并清理，不做单独补丁 |
| 死代码/死字段 | 01-P3-1/4/7/9；02-P3-2；03-P3-1/4/6/7；04-P3-2；05-P3-1..3；06-P3-1；07-P3-4 | 引入 unused/dead-field 检查后批量删 |
| 重复小工具/字面量 | 03-P3-2/5/8/11；04-P3-4；06-P3-2/3；07-P3-1 | 收敛到 client-kit/core kit，加同名扫描 |
| 局部性能/IO | 01-P3-10；03-P3-3/9；04-P3-4；05-P3-4 | 随领域拆分处理，不做微优化 |
| 类型/契约 hygiene | 01-P3-5/8；02-P3-1/4；04-P3-3；06-P3-1/2/3 | 纳入契约收口批 |
| 测试/生成物/版本 | 02-P3-2；03-P3-6/7/10；04-P3-5；07-P3-3 | 生成链和测试车道统一处理 |

P3 主题允许重叠（同一条可能既是死代码也是类型问题），上表是处置归类，不追求互斥。

> 说明：P3 的很多条目本身就是“同一语义多处实现”的症状，单独修没有收益；它们应作为 B2 结构清理的副产物。

### 3.5 严重度校准

| 情形 | 当前级别 | 升级条件 |
|---|---|---|
| 02-P1-1 ack 后崩溃丢写 | P1 | 真实宿主故障注入复现 → P0 |
| 01-P1-1 双平面并写 legacy index | P1 | 双进程复现丢更新/双跑 → P0 |
| 06-P1-1 双默认 provider 导致介质切换 | P1 | 删平台 fs/HMR 后复现非预期后端 → P0 |
| 04-P1-1 非中文用户命令输出中文 | P1 | 真机英/日 UI 复核 → 仍 P1（体验） |
| 07-P1-2 provider 3→2 | 架构 P1 | 无 marker 证据删 v1 导致旧装机不可见 → P0 |
| 02-P1-3 manifest 切读权威 | 架构 P1 | 切权威且无事务/校验 → P0 |

**结论：P0=0 是审计结论，不是安全证明。** 发布门应要求上述“升级条件”全部有负向测试或真实宿主证据。

## 4. 根因与系统动力学

### 4.1 四条失效链

1. **权威分裂链**
   同一概念出现第二实现（selector/fallback/provider/UnitTransaction/状态 provider）→ 两边都能跑 → 测试只覆盖一边 → 漂移 → 生产走错边 → 用户可见故障。
   代表：03-P1-2/3、04-P1-2、06-P1-1、07-P1-2/6。

2. **恢复不闭合链**
   写路径只在正常路径保证顺序 → 崩溃落在中间 → 没有统一状态机 → 有的路径重试、有的回滚、有的永久挂起 → 需要手工修 → 数据/信任损失。
   代表：01-P1-1/2/3、02-P1-1/2、05-P1-1。

3. **反馈失真链**
   catch 后返回空/legacy/success → 用户看不到 → 测试看不到 → 债务存量上升 → 下一次故障概率上升。
   代表：05-P1-1、01-P1-2、03-P1-3、04-P1-1、02-P1-3。

4. **复杂度熵增链**
   新功能 → 新 provider/兼容层/门禁 → 组合数上升 → 维护成本上升 → 用豁免/旁路换交付 → 更多重复 → 更难删除。
   代表：07-P1-1..6、02-P2-1、03-P2-8。

### 4.2 因果回路

```
功能增加 ─→ provider/分支增加 ─→ 状态空间↑ ─→ 测试/门禁↑ ─→ 交付变慢
   ↑                                                           │
   └──────────── 用旁路/豁免/重复实现换速度 ←──────────────────┘
                              │
                              ↓
                        权威分裂/漂移 ↑ ─→ 故障 ↑ ─→ 再加门禁（R1 增强回路）
```

```
静默失败 ─→ 用户/测试看不见 ─→ 债务存量↑ ─→ 下次故障概率↑（R2 增强回路）
```

缺失的平衡回路：

- B1：**删除/退休**（provider、兼容层、门禁、导出面）——当前很弱；
- B2：**故障注入/真实宿主反馈**——当前主要靠单测与静态门禁；
- B3：**复杂度预算**——当前没有“新增必须删除”的规则。

### 4.3 系统科学判断

- ** requisite variety（必要多样性）**：系统状态空间（3 provider × 2 介质 × 迁移 × HMR × bundle）远大于测试矩阵的有效覆盖；增加 gate 数量不等于增加 variety。
- **稳态（homeostasis）**：系统靠错误反馈维持稳态；catch→空/legacy 等于切断传感器，稳态被破坏。
- **涌现（emergence）**：03-P1-1 不是某个人写错一行，而是 6 处重复 ports 组装的涌现结果；只修一行会再长出来。
- **路径依赖**：3 套 state provider 与 2 代迁移是历史路径锁定的典型；越晚退休成本越高。
- **熵**：门禁代码 23k 行（产品码 29%）、vendor 31%、542 个未用导出；维护能量被非产品复杂度吸收。
- **杠杆点**（从低到高）：参数（阈值/重试）→ 流程（review/checklist）→ 信息流（typed error/telemetry）→ 规则（single-source/锁序）→ 目标（退休 provider/减少状态空间）。当前应优先动**规则与目标**，不是继续调参数。

## 5. 目标架构（系统工程视图）

### 5.1 责任边界

```
平台（rc.5）
  fs / atomic-write / credentials / settings / connection / ui-slots
        │ 只通过公开 seam
        ▼
家族基座
  HomeFence → StoreKernel → 单一 state provider（当前 store-v2）
  UnitKernel → SkillLibrary
  EvolutionIo（唯一默认 provider）
        │
        ▼
领域服务
  Merge / Curation / Review / Approval / Reports / Discovery
        │
        ▼
交互面
  Commands / Tools / Routes / UI projections（同一 surface 表）
        │
        ▼
保障面
  Tests / Gates / Fault injection / Real-host / Release evidence
```

原则：

- 平台拥有跨进程原子性、锁、凭据、文件观察；家族不得自建第二套。
- 家族基座拥有“状态机 + 恢复 + 介质选择”；领域服务不得绕开基座直接写文件。
- 交互面只是投影；不得持有第二份 domain 状态或第二张 fallback 表。
- 保障面是系统的一部分；不是发布前的外挂。

### 5.2 接口控制（ICD）

每个接口必须有：owner、provider、consumer、就绪条件、失败契约、验证方式。

| 接口 | owner | 就绪条件 | 失败契约 |
|---|---|---|---|
| HomeFence | 平台 atomic-write + core authority | 构造后可用；锁序固定 | 超时 fail-closed；不得静默降级 |
| StoreKernel | core/store | head 可读/可初始化 | `not-initialized / unavailable / corrupt` 三态 |
| StateProvider | core/state | marker 判定后选择；`evolutionActivationReady` | 未就绪 PENDING，不半切换 |
| UnitKernel | core/skill | prepared 持久化后进入写 | 失败可 converge 到 before/after |
| MergePorts | merge/runtime | 一次工厂构造，字段完整 | 缺端口是类型/构造错误，不是运行时 undefined |
| SurfaceCommand | core/store + commands | 注册表校验 | 未知 id fail-closed |
| ServiceDefinition | platform contract | 编译期声明 | 缺失即类型错误，不靠 `as` |
| Readiness | 家族自有 | promote/provider 注册后 provide | 未 provide → 显式 pending + 诊断 |

### 5.3 生命周期状态机

```
unloaded → pending(readiness) → active → degraded → disposing → unloaded
```

规则：

- 消费者在 `active` 前不得做介质绑定；
- `pending` 必须有诊断（哪个服务缺失/哪个 apply 失败），不能无声；
- `degraded` 必须有 typed 原因与用户可见提示；
- dispose 必须撤销所有 effect；HMR 重挂后消费者重新绑定；
- 禁止在构造函数冻结 authority/fence/IO。

### 5.4 配置与迁移

配置项分类：

- **协议常量**（不可配）：锁序、head 格式、surface id、错误码；
- **部署配置**（Config）：路径、保留数、超时、模型根；
- **迁移开关**（marker）：介质选择，一次性、单向门；
- **平台版本**（platform line）：cohort 兼容。

迁移规则：

- 每个迁移有 stage → 一次重启激活 → revert 路径；
- marker 覆盖率在退休旧 provider 前必须实测；
- 兼容层必须登记 owner/expiry/判据；
- 禁止双写；禁止“读旧写新”隐式回退。

### 5.5 保障体系（V 模型）

| 层级 | 产物 | 验证 |
|---|---|---|
| 使命/不变量 | I1–I10、DCR | 架构评审、风险登记 |
| 需求/能力 | 用户故事、surface 矩阵 | 需求追溯 |
| 架构/接口 | 五域、ICD、状态机 | 接口评审、依赖门禁 |
| 详细设计 | 状态机、错误码、迁移 | 设计评审、静态检查 |
| 实现 | 代码 | 单测、lint、类型 |
| 集成 | plugin 组合、bundle | 组合矩阵、HMR/dispose |
| 系统 | 真实宿主、双进程、崩溃 | 真机验收、故障注入 |
| 运行 | 诊断、日志、metrics | 监控、事故复盘 |

**claim→evidence 规则**：任何“保证”必须能指向同层证据；单测不能证明组合，门禁不能证明语义，文档不能证明实现。

### 5.6 关键运行场景与系统门

| 场景 | 主域 | 关键不变量 | 当前风险 | 放行证据 |
|---|---|---|---|---|
| 首次安装/启动 | C/I | I7/I8 | 06-P1-1、06-P2-3、04-P1-1 | 组合矩阵：每个消费者 active 或 typed pending |
| scan / pair / resume | C/D | I1/I4/I7 | 03-P1-1/2/3 | resume 有 stageHooks；单 UnitTransaction；selector 唯一 |
| approve / skill 写 / undo | D | I2/I4 | 02-P1-2 | 每个写步骤故障注入收敛 |
| 崩溃/重启 | D | I2/I4 | 02-P1-1/2、01-P1-2/3 | ack→kill -9 后 before/after 可判 |
| 双 host/双平面 | D | I1/I5 | 01-P1-1/2 | 双进程写压测；无丢更新/双跑 |
| 迁移/回退/激活 | D/C | I5/I7 | 07-P1-2、06-P1-1 | 一次重启生效；marker 覆盖率；回退可读 |
| HMR/升级 | C | I7/I8 | 07-P1-3、06-P2-3 | dispose/重挂无泄漏；消费者重绑 |
| 非中文 UI/命令 | I | I5/I9 | 04-P1-1/2 | en/ja 真机截图与命令回执一致 |
| Key 空/有/无效/清除 | I | I6/I8 | 84 验收 | 降级可解释；secret 不进 store/report |

这张表把“系统完整性”落到可执行验收：**每个场景都必须有一条不变量级的门，而不是只有功能测试。**

## 6. 修复路线

### B0 正确性收敛（最高优先，先止血）

| 工作流 | 内容 | 依赖 | 退出标准 |
|---|---|---|---|
| W1 UnitKernel | prepared 快照硬前置；undo/recover 合成 `convergeUnit`；每个写步骤故障注入 | 无 | 所有崩溃点收敛到 before/after；02-P1-1/2 关闭 |
| W2 merge 接线 | ports 工厂单点；UnitTransaction 单例；selector 唯一 owner；resume 测试 | 无 | 03-P1-1/2/3 关闭；resume 有 merge_stage |
| W3 IO 接缝 | 单默认 provider；原子写委托平台；删家族 `.bak` | 平台 rc.5 | 删 fs/HMR 测试；06-P1-1 关闭 |
| W4 发现域 | 快照+journal 一次 store command；typed frozen 状态 | W1 | 05-P1-1 关闭；写失败可区分 |
| W5 legacy run | persist 终态；begin 失败可见；跨平面测试 | W1 | 01-P1-1/2/3 关闭 |
| W6 本地化/fallback | 命令输出统一出口；fallback 单源 | 无 | 04-P1-1/2 关闭；非中文真机复核 |

### B1 契约收口

- ServiceDefinition/readiness 诊断/错误契约/surface id 单一来源；
- 命令、工具、路由、UI 全部映射到同一 surface 表；
- locale 一个源（host/client 同源）；
- fallback 表由生成器产出，禁止手写第二份。

退出：claim→evidence 矩阵中所有交互面 100% 有同层证据；06-P2-2/3、04-P2-1..7 关闭。

### B2 架构退休

按 07 报告顺序：

1. 纯函数归位 client-kit + 同名小函数扫描（S）；
2. 删未用导出 + unused-export 门禁（S–M）；
3. SkillLibrary 拆模块，先切 `commitMerge`（M）；
4. state provider 3→2：先盘点已装 profile marker 覆盖率，再退休（M）；
5. 并发原语收敛 kit（M）；
6. 门禁同类脚本合并为声明式 scanner（M–L）；
7. vendored 引擎测试进车道（S）；
8. core 分层清单+gate；物理拆包最后（L）；
9. 文档/死 path/bundle schema（S–M）。

退出：07-P1-1..6 关闭或降级；M1–M10 指标达标。

### B3 文档与清理

- 统一 85/10/11/77/78/80/84/85 的“已落地/设计态/待决”口径；
- 删死代码/死字段/重复小工具；
- 把 P3 作为对应批次的副产物，不单独发补丁。

## 7. 系统度量

| 指标 | 目标 | 测量方法 |
|---|---|---|
| M1 不可恢复崩溃点 | 0 | 每个写步骤 kill -9/故障注入矩阵 |
| M2 确认后丢写 | 0 | ack→kill；恢复读 |
| M3 重复权威数 | 0 | 静态扫描：同名函数/默认 provider/fallback 表/UnitTransaction |
| M4 静默失败路径 | 0 | 所有 catch/错误映射审计；错误注入 |
| M5 消费者就绪违规 | 0 | loader 并行 mount 矩阵；pending 诊断 |
| M6 第二套平台 seam | 0 | 依赖/allowlist：锁、原子写、secret |
| M7 claim→evidence 覆盖 | 100% | 矩阵逐条签收 |
| M8 状态 provider 模式 | ≤2，且有 expiry | marker 覆盖率盘点 |
| M9 复杂度预算 | 不增长 | 产品 LOC、gate/产品比、未用导出、最大文件 |
| M10 债到期 | 0 overdue | 债台账 owner/expiry/判据 |

度量不是 KPI 游戏：M3/M4/M6/M7 是**门禁**，不达标不允许合入；M9 是**预算**，新增必须说明删除/退休什么。

## 8. 治理规则（变更控制）

1. **任何新能力先写不变量影响分析**：影响 I1–I10 哪些，如何验证。
2. **禁止新增**：第二跨进程锁、第二原子写、插件自有 secret、插件自有 env shim、第二个默认 provider、第二份 fallback/selector。
3. **单一事实源**：新概念必须有唯一注册表/生成器；重复定义由门禁红。
4. **失败必须 typed**：禁止 catch→空/legacy/success；降级必须是显式 `degraded` 状态。
5. **测试同层**：组合用组合测试，恢复用故障注入，用户可见用真机；门禁必须有 mutation/负例。
6. **迁移是单向门**：stage→一次重启→revert；旧 provider 退休前必须有 marker 覆盖率证据。
7. **债有到期**：每个 shim/兼容层/未用导出/门禁都有 owner、expiry、判据；到期未处理即门禁红。
8. **发布门**：P0=0、P1=0（或用户批准的 DEFERRED）、P2 修复/登记、claim→evidence 100%、真机验收；不满足不发布。

## 9. 与现有设计文档的关系

- **85（版本化快照）**：StoreKernel/HomeFence/单写者/无锁读仍然成立；本框架补的是“恢复收敛、权威唯一、证据同层”。85 的“manifest 未来权威”必须先做事务化，否则按 02-P1-3 处理。
- **10（八不变量/七平面）**：本框架把八不变量展开为可测量的 I1–I10，并把“七平面”落到五域责任边界。
- **11（目标架构）**：HomeFS/UnitKernel/StateStore/Projection/Assurance 的映射不变；新增“反馈保障”作为一等域。
- **80（P2 台账）**：升级为风险登记册，P0–P3 统一编号、owner/expiry/判据；本框架的 M1–M10 作为门禁指标。
- **86/87**：继续作为复核与真机证据；本框架引用其结论但不替代原始 `file:line`。

明确决策：

1. **tree manifest 在事务化之前只做诊断/对账，不得成为读权威。**
2. **state provider 目标 2 套（store-v2 + legacy 迁移期），legacy 有明确退休判据；不再新增第三套。** 长期极限见 09：运行时只留 1 个 store provider，legacy 只做一次性导入器。
3. **跨进程只允许 HomeFence；进程内原语收敛到一个 kit。**
4. **IO 只有一个默认 provider，原子写只走平台。**
5. **命令/UI/工具/route 的 surface 表是唯一来源，fallback 由生成器产出。**

## 10. 边界与未验证

- 本框架基于 2026-11-29 的静态/半动态审计（HEAD `4ad3fb3df`），没有跑全量测试、真机、长期压测或故障注入；P1 的触发频率与运行时表现需后续实测。
- P0=0 是审计口径，不是数学证明；02-P1-1、01-P1-1、06-P1-1 具有 P0 潜力，发布前必须用真实宿主故障注入钉死。
- 平台语义以 rc.5 源码为准；发布 bundle 可能与源码有构建差异。
- 07 的未用导出是符号级 grep 下界，公共 API 可能被仓外消费；退休前需真实引用分析。
- 01 未读平台 atomic-write 实现，锁文件格式/重入语义仍需复核；02/03/05 的部分结论是设计事实而非已复现故障。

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

P1 全部在上文逐条列出；P2 的 44 条按四个簇覆盖；P3 的 41 条按六个主题覆盖。原始证据和未覆盖项见各报告。
