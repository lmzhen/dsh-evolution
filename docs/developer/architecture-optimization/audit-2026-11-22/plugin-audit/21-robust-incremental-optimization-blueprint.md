# 21 旧 family 增量收敛蓝图（DCR-85 失败后的重启方案）

- 日期：2026-11-30
- 状态：**已发布 0.62.0（2026-11-30）**
- 基线：旧 family 0.61.3（20 包，79,944 行产品代码 / 548 条 spec）+ 平台 DSH 0.2.2-rc.5
- 前提：`20-rollback-decision-and-new-plan.md`；新包 `packages/archive/dcr85-evolution` 只作失败证据，不复用、不发布
- 原则：不做整包替换；以旧 family 为唯一生产基线，按真实问题增量收敛；先功能等价，再谈架构

## 0. 决策摘要

不再追求“先造新架构、再补功能”。目标是在旧 family 内部收敛出一套**可执行边界 + 单一事实源 + 单一运行路径**：

- **一个主安装入口**：`evolution-all` 是用户主入口；`host`/`agent`/`preset` 是同一产品的装配形态，20 个包继续存在；
- **一个状态权威**：store-v2 唯一可写；domain 只做迁移源；v1 store 按 marker 证据退休；
- **一个 IO 出口**：平台 `ctx.fs` + `dsh-atomic-write`；家族不再维护第二套原子写；
- **一个锁秩序**：HomeFence → 进程内串行 → target/root lock → commit；
- **一个失败语义**：缺失/写失败是 typed unavailable 或 load 失败，不得读成 empty/legacy/frozen；
- **一个命令/UI 事实源**：fallback、locale、纯函数从同一处派生；
- **一套门禁**：合并重复 scanner，不新增第二套治理产品。

最终不是“更漂亮的新包”，而是**旧 family 在相同功能下更少 bug、更少重复、更容易改**。

## 1. 为什么走这条路

### 1.1 新包失败的事实

- 旧 family：20 包、503 个 `src` 文件 / 8.1 万行、548 spec；
- 新包：44 个 `src` 文件 / 5,288 行、28 spec / 104 tests；
- 新包只覆盖最小 7 domain、20 tool、一个 settings section；
- 旧 family 的 skill-discovery/domain cards/`skill_search`、usage/quality/feedback、merge engine、review/approval/maintenance/health、完整 UI、学习图、迁移覆盖面均未等价。

用新包替换旧 family 是功能倒退，不是重构。

### 1.2 旧 family 的问题是真实的，但不需要整包重写

审计结论：

- P0 = 0；
- P1 = 19（恢复/接线/契约/用户可见缺口）；
- P2 = 44；
- P3 = 41；
- 包依赖方向本身是干净的：`platform ← core ← 19 包` 单向 DAG。

真正的问题是四类：

1. 失败被读成正常（快照失败→冻结、persist 失败→启动、undo 崩溃→无收敛）；
2. “单一事实源”只在注释里成立（selector、fallback、reports retention、并发原语、client 纯函数、manifest）；
3. 同一能力多套活实现（3 套 state provider、5+ 套并发原语、2 套 IO/原子写）；
4. 门禁自成第二套产品（103 gate / 23k 行脚本）。

这些都可以在旧 family 内逐项删除/收敛，不需要推倒 8 万行。

## 2. 目标架构

### 2.1 包拓扑：保留 20 包，约束层边界

不按文件拆微包，也不把 20 包压成一个新包。保留现有物理包，因为它们已经是发布/构建/测试单元：

| 层 | 包 | 职责 |
|---|---|---|
| 平台适配 | `evolution-platform` | 唯一 host 值/端口/contract 适配层 |
| 核心 | `evolution-core` | state/store/unit/io/concurrency/skill 原语 |
| 领域 | `evolution-merge`、`merge-engine`、`curator`、`review`、`approval`、`maintenance`、`activity`、`skill-discovery`、`skill-health`、`memory`、`tool-skill-manage` | 各自领域行为 |
| 表面 | `evolution-commands`、`evolution-host`、`evolution-all`、`evolution-agent` | 命令、host/all/preset 装配 |
| 客户端 | `evolution-ui`、`merge-ui`、`client-kit` | 浏览器面 |

执行约束：

- `platform ← core ← 其余` 单向；
- feature 包只准从 `evolution-platform/ports`、`/values`、`/contract` 取 host 能力，禁止深导 `evolution-platform/src/*`；
- `client-kit` 只放浏览器安全纯函数/展示件，core 与 client 都从它导入同一实现；
- 用 `layers.json` + 一个 gate 把“注释里的层”变成可执行约束（P1-1/P1-6 的入口）。

### 2.2 运行事实源

| 能力 | 唯一权威 | 不再允许 |
|---|---|---|
| 持久状态 | store-v2（唯一可写）；domain 只读迁移源 | 三套 provider 同时可写；pin 错 provider 只 warn |
| 文件 IO | 平台 `ctx.fs` + `dsh-atomic-write` | 家族 `node:fs` 默认 provider；家族第二套 `.bak` 原子写 |
| 锁 | 一个 concurrency kit：fence/serial/lease/target-lock | 包内私有 Map、裸 serial、临时 lock |
| tree 读 | snapshot + tree unit；manifest 只做派生诊断 | 把延后发布、可失败的 manifest 当读权威 |
| merge 选择 | 一份 selector 实现 | host `select.ts` 与 worker 复制品并存 |
| 命令 fallback | command registry 派生 | 面板/health 自写第二张表 |
| locale | i18n catalog 生成 | 命令里硬编码中文、`zh/en/ja` 手写三语言 |
| 客户端纯函数 | `client-kit` | core/ui 各一份 `isRecord/sortValue/needsAttention/renderMarkdown/EmptyState` |
| 工具面 | 旧 family 现有工具清单 + 去重后的权威 | 为架构新造第二套工具/包 |

### 2.3 锁序与失败模型

锁序固定：

```
HomeFence
  → 进程内 serial queue
    → target/root lock
      → unit/commit
```

不允许：

- 读路径取共享锁；
- 构造期冻结 authority/fence/IO；
- 在锁内重新解析另一个 provider；
- 新增第二套跨进程锁/原子写/secret/env shim。

失败语义：

- 写失败 → typed unavailable/conflict，且不返回“成功”；
- 读失败 → typed unavailable，不得读成 absent/empty/legacy；
- 迁移失败 → load 失败（loud），不得让必需消费者永久 PENDING；
- 恢复失败 → 保留诊断并拒绝继续写入，不得静默重建。

### 2.4 平台侧契约（插件只用公开面）

- 分发：`dsh.bundle.patch` + `cordis.patch.yml`，profile 通过 `dsh.profile.bundles` 分层；`host`/`all`/`agent` 仍是安装形态，不新造安装器；
- 生命周期：Cordis `apply(ctx)` / `ctx.effect` / `inject`；所有注册是可逆副作用；
- 宿主服务：`fs`/`dsh-atomic-write`（持久 IO、原子替换、HomeFence）、`commands`/`tools`/`connection`（表面）、`skills`（catalog/provider）、`storage-domain`（KV 迁移源）、`settings`/`credentials`（配置/Key）、`ui-slots`（client 面板）；
- 平台只读权威：`D:\dsh\harness-rc5` + `platform-line.json`；不修改平台源码，不 fork 原语，不要求新平台 API；
- 如果确实发现平台缺口：先写 ADR/上游 issue，走平台公开 seam；本 family 内只做兼容的插件侧实现，不复制平台实现；
- 删除旧 family 的两个越界：第二套默认 IO provider、家族自建 `.bak` 写路径；平台已有 `writeFileAtomic`/`withFileLock`，family 只消费。

### 2.5 现状与目标的代码距离

- `evolution-platform` 已有正确雏形：`ports`（调用时 `ctx.get`）、`values`（host 值白名单）、`contract`（纯类型）；后续把 capability 表从 ports 生成，禁止 feature 深导。
- `evolution-core` 的 state/io/unit/skill 是主要债区（12,849 行）；B1/B3/B5/B6/B7 都在这里收敛。
- `evolution-merge`/`merge-engine`：不改 vendor 算法，只修 host 接线、selector 单源和 ports factory。
- `evolution-skill-discovery`：保留 domain cards/`skill_search`/catalog provider；把快照失败语义修成 typed unavailable（B4）。
- `evolution-commands`/`ui`/`client-kit`：保留 8 语言生成链，删双 fallback/硬编码/重复纯函数（B8）。
- `evolution-host`/`all`/`agent`：产品是 patch 行；行由 `bundle-rows.json` 生成，B9 给行 schema，不手写第二份。

## 3. 全量问题集与批次映射

### 3.1 P1（19 条）

| # | P1 | 批次 |
|---:|---|---|
| 1 | UnitKernel prepared 快照/WAL best-effort | B1 |
| 2 | undo 不可续行、recover/undo 顺序相反 | B1 |
| 3 | legacy run index 无 HomeFence 退化 | B1 |
| 4 | settleOrphan/settle 丢外来行终态 | B1 |
| 5 | begin 契约被 persist 吞错 | B1 |
| 6 | IO 双默认 provider + 家族第二套原子写 | B3 |
| 7 | merge resume 漏 stageHooks | B2 |
| 8 | 生产 UnitTransaction 双源 | B2 |
| 9 | selector 双实现、测试打错对象 | B2 |
| 10 | 命令输出只本地化一半 | B8 |
| 11 | 命令 fallback 双源漂移 | B8 |
| 12 | 发现域快照写失败=永久冻结 | B4 |
| 13 | core 单包三层、层边界不可执行 | B7 |
| 14 | 持久状态 3 provider + 两代迁移 | B6 |
| 15 | 并发/锁原语 5 套、无顺序权威 | B5 |
| 16 | 门禁自成第二套产品 | B9 |
| 17 | vendored 引擎测试不在门禁车道 | B9 |
| 18 | client 复制 core 纯函数 | B8 |
| 19 | tree manifest 不是读权威 | B7 |

### 3.2 P2/P3

不逐条列 44+41，按“同一根因合并”处理：

- reports retention 双实现 + ledger 缺项 → B1/B9（数据化 bucket 表）；
- reachability 读数不可信 → B4/B9（输入内聚/units 诚实）；
- HTTP body 64KiB 上限不约束内存、Node Buffer → B3；
- platform contract capability/version 手工同步 → B3（生成/哈希校验）；
- YAML 两套解析器、Loader 方言复制 → B7（迁到 evolution-platform 单一入口）；
- 未用导出 542 个、根 barrel 73 条 → B7（allowlist 只减不增）；
- 文档/包结构漂移、死 path → B9；
- 安装形态 YAML 无 schema、23k 行测试 → B9（bundle-rows schema）；
- 超大文件 `SkillLibrary` 5,072 行、`commitMerge` 359 行 → B7（按用例拆模块，不改语义）；
- scope 分裂、locale 三套形态 → B8/B9；
- P3 重复小工具/注释/生成物 → 随对应批次清理。

## 4. 批次设计

### B0. 基线冻结与等价矩阵（前置）

目标：

- 冻结旧 family 0.61.3 为基线；
- 建立 **feature parity matrix**：20 包每个公开能力 → 入口（command/tool/route/UI）→ 测试 → 数据/介质 → 迁移；
- 盘点已装 profile 的 state provider marker 覆盖率、bundle 行形态、旧 home 数据；
- 记录当前全量 gates/spec 通过状态；不再以“审计静态”代替。

产物：

- `docs/.../family-capability-matrix.md`（机器可读 JSON + 人读表）；
- `layers.json` 初版；
- 基线报告（测试/门禁/真机安装）：`B0-baseline-report.md`；能力矩阵：`family-capability-matrix.md` / `.json`；入口清单：`B0-entrypoints.md`。

验收：

- 矩阵覆盖 `bundle-rows.json` 全部行；
- 每个“删除/合并”候选都有功能等价证据；
- 未覆盖项显式标“不迁移/替代/接受”。

### B1. 恢复与 run 终态（P1-1..5）

设计：`B1-recovery-design.md`。

状态：2026-11-30 已实施；fast 817/817、full 2589/2589；fence 强制化留 B3，target-claim EPERM flake 留 B9；native/CI 绿是 B2 前置。

改动：

- UnitKernel：
  - prepared 快照从 `bestEffort` 提为硬前置，失败在任何 op 写入前返回 `snapshot-unavailable`；
  - journal 保持诊断性；
  - `recover` 与 `undo` 合并成 `convergeUnit(unitId, targetState)`：由 snapshot.state 决定目标，逐 op 幂等，先 snapshot 后 journal；
  - boot 扫描 `prepared` + `committed 但字节不匹配`。
- legacy run index：
  - 无 HomeFence 时不得退化为单进程串行；必须有跨进程 fence 或显式 fail；
  - `settleOrphan/settle` 不丢外来行终态；
  - `begin` 写失败不得返回启动成功。

测试：

- prepared 写失败注入、两次崩溃窗口、undo 半程崩溃、committed 字节不匹配；
- 双进程 run index 可见性；
- persist 失败契约。

回退：

- 保留旧快照格式；converge 读旧 format；失败可回到旧代码（不删数据）。

### B2. merge 生产接线（P1-7..9）

设计：`B2-merge-wiring-design.md`。

状态：核心接线+ports factory 已实施（唯一 unit、resume stageHooks、selector 下沉）；两条 fixture 测试延后 B9。

改动：

- ports 组装收敛为一个 factory，字段缺失是类型错误（`stageHooks` 不再靠 review）；
- 生产 `unitFor()` 使用单一 UnitTransaction 实例，带 `isActive/resolveFence`；
- selector 只留一份实现：host 侧改为 thin adapter/直接调用 engine，删 dead `select.ts` 与复制逻辑；测试打生产路径。

测试：

- resume round2 子代理拿到 merge_stage；
- unit-run-inactive 门生效；
- selector 生产/测试同一对象；
- 6 处 ports 组装矩阵。

### B3. IO/平台接缝（P1-6）

设计：`B3-io-seam-design.md`。

状态：IO 单默认（io-node，2026-11-30 修订）/原子写删除/connection 直连/body 已实施；contract capability deferred B8。

改动：

- `io-platform` 独占 `{default:true}`；`io-node` 退出发布 bundle（测试 double）；
- 删除家族 `atomicWriteFiles` 写路径与常驻 `.bak`；委托平台 `writeFileAtomic`；
- `.bak` 只保留 v1→v2 迁移读恢复；
- `connection` 路由直接用平台 `register`，错误原样冒泡；删 `tryRegister` 往返；
- contract capability 从 ports 派生，`CONTRACT` 用 port 集哈希校验；
- HTTP body 先看 content-length/流式，TextDecoder 代替 Buffer。

测试：

- HMR/行序/无 fs 服务下默认 provider 不变；
- 原子写由平台验证；`/api` 前缀/重复 method 错误；
- 大 body 内存上限；
- contract 变更强制 bump。

### B4. 发现域与快照（P1-12）

设计：`B4-discovery-snapshot-design.md`。

状态：快照失败语义/journal 缓存/domain `.bak` 已实施；单 store command/reachability 待续。

改动：

- 会话快照 put 与 projection journal 合并为**一次 store command**，同一事务；
- 写失败是 typed unavailable，不冻结会话；`isFrozen` 不再把“无快照”当 legacy；
- 读按 absent/ready/stale 降级，诊断可见；
- 删 `.bak`、缓存、私有串行队列；
- reachability 的 runIds/resultRefs 从调用方真实取得，空输入返回 `unmeasured`，history 改为 bytes 或改 unit。

测试：

- 快照写失败后下一会话可恢复；
- 并发 projection；
- 无快照/legacy 状态区分；
- reachability 与 baseline 可复现。

### B5. 并发 kit（P1-15）

设计：`B5-concurrency-kit-design.md`。

状态：kit/锁序/fileLock 门禁/serial 单源已落地；lease/curator 明确不并入。

改动：

- 把 `serial`、`lease`、`home-fence`、`target-lock`、`root-gate` 收进 `evolution-core/src/concurrency`；
- `skill-store` 的私有 Map 全部下沉；
- 一个 `withWrite` 入口按固定顺序组合；
- 顺序断言/测试：任何写路径只能在 fence 后进入 serial，target/root 在 serial 内；
- 新增写路径只能通过 kit。

测试：

- 锁顺序断言；
- 双进程 fence；
- target/root 并发；
- HMR 后 registry 重建。

### B6. 状态 provider 退休（P1-14）

设计：`B6-state-provider-retirement-design.md`。

状态：v1 退休 guard + 自动 v1→v2 迁移 + 迁移后不注册 v1 已实施；剩 domain 写拒绝/真实 home 演练。

前置：B0 marker 覆盖率证据。

改动：

- pin 不匹配 provider 从 warn 升级为启动 fail；
- v1 `store` 定 removal 版本：marker 已 store-v2 或可原地读 v1 后一次性升级；
- 目标 2 个 provider：domain 只读迁移源 + store-v2 唯一可写；
- 删除 `activatePendingStateV2` 的双跳/重复启动路径，改成单次 staged migration；
- 迁移失败 load 失败，不让消费者永久 PENDING。

测试：

- 已装 v1/v2/domain profile 升级；
- 回退：读旧介质 + 不写坏；
- 并发启动、迁移中断恢复。

### B7. core 层边界、manifest、skill 真源（P1-13/19 + P2）

设计：`B7-core-layers-manifest-design.md`。

状态：P1 收口（layers/barrel/YAML/manifest）；服务类型与 skill 拆分 P2 留 B9。

改动：

- `layers.json` + gate：core 内目录分层（primitives/state/skill/io）禁止反向 import；
- 根 barrel 只减不增；unused-export allowlist 只减；
- tree manifest 明确为**派生诊断**：flush 合并本批 delta，失败显式 `manifest-degraded`，不再每 unit 全树扫描；读决策只信 snapshot/tree；
- `SkillLibrary` 按用例拆模块（restructure/snapshot/merge-commit 先抽），`commitMerge` 切四段私有函数；
- 两套 YAML 解析器收敛到 `evolution-platform` 单一 Loader 方言；
- `evolutionMerge` 等服务定义补 `declare module`，删 `as unknown as`。

测试：

- layer gate；
- manifest delta/降级；
- skill 语义不变量（548 spec 中的 skill 子集）；
- Loader 方言 round-trip。

### B8. 命令/UI/i18n/client（P1-10/11/18 + P2）

设计：`B8-command-ui-i18n-design.md`。

状态：P1-1/P1-2 已关闭（命令输出 catalog + fallback 单源）；UI 截图/8 语快照待续。

改动：

- 一个 command fallback 表，从 command registry 派生；删面板/health 自写表；
- 人类输出统一走 locale 出口，删中文硬编码；doctor/learn/review/offload 全部覆盖；
- `client-kit` 收编 core 纯函数与 `EmptyState/renderMarkdown`，core 与 UI 同源；
- `zh/en/ja` 快捷常量删除，从生成字典按 locale 取；
- 保留 8 语言 catalog→生成器，不重做 i18n。

测试：

- fallback 单一来源对拍；
- 8 语言命令输出快照；
- 同名小函数扫描规则；
- UI 真机截图（主面板 + 设置 + merge）。

### B9. 门禁、文档、发布（P1-16/17 + P2/P3）

设计：`B9-gates-docs-release-design.md`。

改动：

- 10 个 `verify-*-single-source` 合并为一个声明式 scanner（规则表：glob + 禁止/必需正则 + 豁免）；
- 删除只断言“函数存在”的无行为 gate；保留运行器/变异/发布字节 gate；
- vendored engine `node --test` 进入 pre-tag 车道；
- `bundle-rows.json` 用 zod/JSON-Schema，23k 行 host/all spec 收敛为 schema + 闭包/互斥两条；
- 文档：architecture.md 拆“当前/历史”，生成包/层/path 图，删死 path；
- 发布：旧 family 小版本；不发布新包；fresh profile 验收、回退演练。

测试：

- 全量 gates；
- vendor test；
- bundle schema；
- release evidence 与 claim 同层。

## 5. 批次依赖与顺序

```
B0
 ├─ B1 恢复/run
 ├─ B2 merge 接线
 ├─ B3 IO/平台
 └─ B4 discovery/快照
      ├─ B5 并发 kit
      └─ B6 state provider 退休（依赖 B0 marker + B1/B4）
           ├─ B7 core/manifest/skill
           ├─ B8 命令/UI/client
           └─ B9 门禁/文档/发布
```

可并行：

- B1/B2/B3 改动面相对独立，可并行开发但按 B1→B2→B3 顺序合并；
- B4 与 B5 可并行；
- B7/B8 在 B5/B6 后并行；
- B9 最后，但 vendor test 行可提前。

| 批次 | 成本 | 风险 | 回退边界 |
|---|---|---|---|
| B0 | S | 低 | 只产矩阵/清单，不改行为 |
| B1 | M | 高（崩溃/恢复） | 保留旧快照格式，converge 兼容旧数据 |
| B2 | S–M | 中（merge 接线） | 旧 ports/单例可回退，数据不变 |
| B3 | S | 中（HMR/无 fs） | 保留 io-node 测试 double，平台 provider 可切回 |
| B4 | M | 中（发现域） | 旧快照/journal 只读保留，新路径失败不冻结 |
| B5 | M | 中（锁语义） | 纯搬移 + 顺序断言，旧入口可临时保留 |
| B6 | M–L | 高（旧 profile 状态） | 先 marker 盘点；v1 只读，删除在退休版本 |
| B7 | M–L | 中（core/skill 大文件） | 按模块抽离，每步 spec 兜底 |
| B8 | M | 低–中（UI/i18n） | 新增生成链，旧文案可回退 |
| B9 | M–L | 中（门禁自身失效） | 每合并一个 gate 跑全量；保留发布字节 gate |

每个批次必须：

1. 先写设计/影响面；
2. 先加失败注入测试，再改代码；
3. 全量 spec + 相关 gate；
4. 独立复核；
5. 回退演练；
6. 再进入下一批。

## 6. 功能等价矩阵

在 B0 建立，后续每批更新。字段：

```json
{
  "package": "evolution-merge",
  "capability": "merge run/queue/report/undo",
  "surfaces": ["command:/evolution merge", "tool:merge", "route:/api/..."],
  "tests": ["tests/..."],
  "state": ["runs", "reports", "merge"],
  "migration": "v1-v4",
  "status": "keep|replace|retire",
  "evidence": "..."
}
```

硬规则：

- 矩阵未覆盖的能力不得删除/替换；
- “架构更优”不是删除理由；
- 删除必须写“功能去了哪里/用户如何迁移”；
- 新功能/工具先登记矩阵，再写代码。

## 7. 验收指标

### 每个批次

- P0/P1 清零（按该批范围）；
- 新增失败注入测试，且能复现修复前失败；
- 全量 548 spec + 相关 gate 通过；
- 无新增第二套 provider/lock/IO/fallback；
- 回退路径可执行。

### 全部完成

- 独立审计 P0=0、P1=0；
- `state provider` 3→2，pin 错误 fail loud；
- 只有一个 IO 默认 provider，家族原子写删除；
- 只有一个 concurrency kit，锁序断言；
- tree manifest 不再被误用为读权威；
- command fallback/locale/client 纯函数各一个源；
- vendor test 进门禁；
- 门禁脚本数量下降（合并而非新增）；
- 全量测试/门禁/安装/升级/回退/双进程/故障注入通过；
- 旧 family 用户可感功能无回退；
- release evidence 与 claim 同层。

## 8. 明确不做

1. 不再做新包替换旧 family；
2. 不按文件拆微包；
3. 不改 vendored merge engine 算法；
4. 无 marker 证据不删 v1 store；
5. 不把四代 merge schema 压成单代；
6. 不重做 8 语言 i18n；
7. 不用新增门禁替代删除重复；
8. 不为“架构好看”删除用户功能；
9. 不修改平台源码/不 fork 平台原语；
10. 不在没有功能等价矩阵时 cutover。

## 9. 发布与回退

- 基线：旧 family 0.61.3；
- B1–B9 以小版本发布（每批可独立回退）；
- 不发布 DCR-85 新包/归档包；
- 每个版本：
  - fresh profile 安装；
  - 旧 profile 升级；
  - 旧 home 迁移/读；
  - 回退到上一版；
  - client/真机；
- 数据迁移只增不删；删除只发生在退休版本窗口，且有备份/回退。

## 10. 一句话总结

**保留旧 family 的功能与包边界，删除重复权威、把失败变成 typed/loud、把锁/IO/状态/命令/客户端各收敛到一个源；每批小步、可回退、有等价证据；不再用新架构换功能。**

## 11. 历史讨论的保留与作废

DCR-85 新包已归档，但之前的 all 形态调研和 tool 审查**方法**仍然有效，具体结论不能直接搬。

### 保留（方法/发布纪律）

- 固定版本安装，不用 rolling `latest`；GitHub 安装锁 commit；
- `engines.dsh` / platform-line / peer 范围必须真实校验；
- 旧 family 的 `all` / `host` / `agent preset` 安装形态互斥，不能重复挂载；
- all 形态的权限是并集，必须按安装形态披露模型工具/写入面；
- 数据/API 用自己的命名空间；迁移只读旧目录；
- 预构建 tarball、无 postinstall 下载、校验和/资产完整性；
- tool 审查判据：是否模型需要、是否本插件域、是否与平台官方重叠、名称是否真实、副作用是否只落在本插件。

这些应落到 B9（bundle schema/互斥/文档）和 B0（能力矩阵）里，而不是停留在新包文档。

### 不直接迁移（新包特化结论）

- 不把旧 family 压成一个新包；20 包边界保留；
- 不采用新包的 `off/read-only/core/full/custom` tool 分组作为旧 family 的产品结构；旧 family 的能力开关是 `all`/`host`/preset + 各包 `Config`；
- 新包 20 tool（22 operation）的审计结论不直接对应旧 family 的模型工具；旧 family 的模型工具名称是 7 个：`memory`、`skill_manage`、`skill_search`、`maintenance_probe`、`merge_stage`（merge child）以及 `review_done`/`review_wait`（active review），需在 B0/B7 按同一判据重新盘点；
- 新包 `activity.append` / `usage.increment` 已退出，但旧 family 本来就不把这两个当模型工具；这是“旧路径已经正确”的证据，不是待迁移代码；
- 新包 `skills.list/get` 与旧 family 的 platform skill catalog/provider/`skill_search` 不是同一实现；旧路径不存在同款重复，不能据此删旧能力；
- 新包 discovery 三件是未完成状态记录器，旧 family 的 skill-discovery 是 catalog/domain cards/usage，二者不是同一功能；不能把新包的暂停结论套到旧 family。

### 真正要延续到旧 family 的 tool 问题

- 核对旧 family 7 个模型工具名称是否与平台官方 `skill` loader、memory/session 能力重叠；
- 核对 `all` 形态是否一次性暴露全部工具，是否需要在安装形态/参数层做披露或分组；
- 核对工具名称是否与实际行为一致（尤其 `maintenance_probe`、`merge_stage` 的适用范围）。

这些进入 B0 能力矩阵的“入口/工具”列，不另立新机制。
