# 02 core / skill / platform 审计（2026-11-22）

只读审计。对象：`packages/evolution-core/src/{skill-store,unit-kernel,reports,params,http-routes,constants,store-ledger,reachability}.ts`、`packages/evolution-platform/src/{contract,values,ports}`，及其调用方与 tests。平台语义只读参考 `D:\dsh\harness-rc5`。

路径均相对仓库根；`file:line` 为当前工作树坐标。未运行代码，结论全部来自实现/调用方/测试的静态证据链。

## 摘要

- tree 写入的崩溃安全骨架是成立的：`prepared` 快照 → 文件 → `committed` 快照，只有最终快照写失败才回滚（`unit-kernel.ts:447-478`），`prepare` 阶段无持久写（tests `unit-kernel.spec.ts:98-110` 固化了这一点）。但 **WAL（prepared 快照/日志）是 best-effort**，与注释宣称的"快照是恢复权威"矛盾（P1-1）。
- undo 与 recover 是两条各自实现、顺序相反的收敛路径，`undo` 中途崩溃后无任何路径可把 unit 收敛（P1-2）。
- tree manifest **从未成为读权威**：唯一读者是 boot 对账（`skill-store.ts:5224-5243`），内容永远是"发布时全量树"；真正被读来决策的是 snapshot 的 `manifest.json`（`skill-store.ts:4798-4823, 5011-5055`）。tree manifest 只是可重建的诊断快照。
- reports 的"一个 sweep"只统一了文件介质；v2 store domain 路径另有一套淘汰实现，且两套排序键不同（P2-1）。`STORE_LEDGER` 的 reports 行漏记 3 个真实 bucket，其自我宣称的"列表即声明"不成立（P2-1）。
- maintenance 的 reachability 读数在调用点被喂空数组、单位标错，产不出它自己 baseline 宣称的数字（P2-2）。
- surface/command id 的**校验**是严的（`store/service.ts:85-104` 用注册表 fail-closed），弱的是**声明侧**：provider 默认 commandId 是一批与注册表重复的字面量（P3-1）。
- 平台 contract 的分层是合理的（contract 纯词汇 / ports 适配 / values 直出上游值），但 capability 表、contract 版本号与生成校验之间存在手工同步面（P3-3）。

## 发现分级

### P1-1 UnitKernel 的写前日志（prepared 快照 + journal）是 best-effort，崩溃后无法恢复

- 证据：`unit-kernel.ts:447` `await bestEffort(() => this.snapshots!.write({... state: 'prepared' ...}))`；`unit-kernel.ts:448` journal `prepared` 同样 `bestEffort`；`bestEffort` 只把 `isCommittedWarning` 错误降级为 warning，其它错误吞掉（`unit-kernel.ts:423-430`）；随后 `unit-kernel.ts:449-461` 直接写文件。`unit-kernel.ts:463-466` 的注释宣称"快照是恢复权威：只有快照写失败才回滚 unit"，但该保证只覆盖第 2 次（committed）写（`unit-kernel.ts:467`，非 bestEffort）。恢复侧只认 `listPrepared()`（`unit-kernel.ts:543-548`、`mutation-storage-adapter.ts:61-84` 仅收 `mutationState === 'prepared'`）。
- 崩溃窗口：prepared 快照写失败（磁盘满、快照域权限/只读、store v2 未就绪）→ 文件逐个写入中途进程崩溃 → 磁盘上既无 `prepared` 快照也无 prepared journal → 重启后 `recoverPrepared()` 空转，部分写入永久残留；而此时 `prepare()` 已通过 CAS、调用方认为 unit 未提交。
- 影响：与注释/对外承诺的"可恢复"直接冲突；merge 的多 op unit 与 skill 多文件写都可能落在该窗口。
- 建议：把 prepared 快照写从 bestEffort 提为硬步骤，失败即返回 `snapshot-unavailable` 并在任何 op 写入前终止；journal 保持诊断性 best-effort（它已不是权威）。若担心快照介质可用性，应在 `prepare()` 阶段探测（快照目录可写）而不是在 commit 里静默降级。
- 置信度：高（代码路径 + 测试仅断言 prepare 无持久写、commit 后只剩 committed 快照，未覆盖 prepared 写失败：`unit-kernel.spec.ts:98-110`）。

### P1-2 undo 不可续行，且崩溃后进入"journal=undone / snapshot=committed / 字节=before"的死状态

- 证据：`undo` 先做全量预检 `current !== op.after` 即拒绝（`unit-kernel.ts:622-627`），再逐个逆写（`628-634`），随后 **先写 journal `undone`**（`636`）**再写 snapshot state**（`637`）。`recover` 的顺序相反：先写 snapshot `undone`（`582`）再写 journal（`583`）。
- 窗口 A（循环中崩溃）：部分 target 已是 `before`、其余仍是 `after`；重试 undo 时预检对已回写者判定 `undo-preflight: target changed after the unit`（`624-625`），永久拒绝。窗口 B（636 与 637 之间崩溃）：journal 已 say undone，快照仍是 committed，字节已是 before；`recover()` 只处理 `state === 'prepared'`（`556-558`），`undo()` 又过不了预检 → 无收敛路径，且工单/审批侧会看到自相矛盾的诊断。
- 影响：undo 是 merge 回退与 skill 撤销的用户可见操作；崩溃窗口虽窄，但后果是不可自愈的"半撤销"树。
- 建议：把 undo 改成与 recover 同构的幂等收敛：逐 op 按 `current===after → 写 before`、`current===before → 跳过`、其它 → 在**任何写之前**先全量验证并拒绝；先落 snapshot 再写 journal；`recover` 与 `undo` 合并成一个 `converge(unitId, targetState)`，由 snapshot.state 决定目标态。同时让 boot 恢复扫描 `committed + 字节不匹配` 的 unit（当前只扫 prepared）。
- 置信度：高（两条路径顺序在源码中可见；测试无 undo 崩溃注入，`unit-kernel.spec.ts` 只覆盖正常路径）。

### P1-3 tree manifest 发布是延后 + 可失败 + 逐 unit 全树扫描；它不承担读权威

- 事实（回答"manifest 何时成为读权威"）：唯一读点是 `readTreeManifest`（`skill-store.ts:5228`，grep 全仓仅此一处）；`treeManifestFiles()` 每次发布都重新遍历+读全树（`skill-store.ts:1400-1422`），publisher 在 `skill-store.ts:5211-5223` 把"当时全树"写成 head 的 tree ref。除 boot 对账外无任何读取方用 manifest 做决策。
- 顺序：unit commit → `afterCommit` 只入队 `pendingTreeUnits`（`skill-store.ts:1144-1149`）→ 外层 mutation lock 释放后 `flushTreeUnits()` 才发布（`1079-1105`，调用点 `999/1074`）。因此"tree 已变、manifest 未变"是常态窗口，靠 boot recoverer 全树重扫 + canonical 比较补齐（`5224-5243`）。
- 三点技术债：(a) 每个 unit 发布一次全量 manifest，n 个 unit 的 merge 是 O(n × 树大小) 的重复扫描+哈希；(b) 失败重试集被 `failed.slice(-64)` 截断（`1104`），更老的失败 unit 直接丢弃（仅 console.warn）；(c) `treeManifestFiles()` 不区分"列不出"与"空树"，`io.list` 抛错会直接冒泡到 boot 恢复，而 `tool-skill-manage/src/index.ts:837` 只 `warn`，于是 boot 对账失败被静默为"已恢复"。
- 影响：manifest 目前只是诊断/对账产物，却用最贵的全树读来生成；读者若将来把它当权威会直接读到旧代。崩溃窗口本身可自愈（boot 全扫），故不升 P0。
- 建议：二选一。①**承认它是派生视图**：flush 时只合并本批 pending units 的 delta 追加，boot 才做全量校准；失败重试不设静默截断，超限即写一条显式 `manifest-degraded` 诊断。②**让它成为权威**：读侧只信 manifest 且校验 `sha256`，写侧就必须与 tree unit 同事务（store-kernel 已支持 `treeManifest` 与 commit 同事务，`store-kernel.ts:279-282`），那时才谈"读权威"。当前两头不靠是债。
- 置信度：高（发布/读取调用点全部定位；grep 证明唯一读者）。

### P2-1 reports retention 双实现 + STORE_LEDGER 声明缺项

- 证据：文件介质一套 `sweepReports`（`reports.ts:79-132`；排序键 `reportTime`=startedAt/at/mtime，`reports.ts:101-115`）。v2 domain 介质另一套 `pruneMaintainReportsDomain`（`evolution-commands/src/index.ts:242-254`；排序键 `endedAt`，且 `Math.max(1, keep)`；写入点 `275/281`）。同一 `reports` store 因此有两条淘汰规则和两种"新旧"定义。
- `STORE_LEDGER` 的 reports 行写"20/20/10 files across the three report buckets"（`store-ledger.ts:96-107`），但真实 bucket 是 5 个：`maintain-` 20（`evolution-commands/src/index.ts:290`）、`merge-` 20（`evolution-merge/src/index.ts:269-270`）、`curator-` 20 / `curator-error-` 10 / `extract-proposal-` 20（`evolution-curator/src/index.ts:2074-2080`）。`declare` 只登记了 `maintain-` 与 `errorKeep` 两处，`merge-`、`extract-proposal-` 没进 ledger；`trigger: 'run-end'` 也与 merge 的实际触发（启动时 `v4.ok` 分支内，`evolution-merge/src/index.ts:257-272`）不符。
- 影响：ledger 的初衷是"新增有界 store 不进表就被 gate 拒"（`store-ledger.ts:37`），缺项使它无法发现 merge-/extract- 两个 20 窗口的漂移；footprint/m 报表会把"20/20/10"当事实重复给用户。双实现里 `keep` 语义不同（`slice(keep)` vs `Math.max(1, keep)`）在 keep=0/1 时行为不一。
- 建议：把 bucket 表变成**数据**（`{owner, prefix, keep, trigger}` 一份），`sweepReports` 与 domain prune 都从它派生，`STORE_LEDGER.reports.declare` 直接引用该表；删除 `pruneMaintainReportsDomain` 里的排序/裁剪逻辑，改为对 domain 键应用同一 bucket 表的通用函数。
- 置信度：高（调用点与参数逐一核对）。

### P2-2 reachability 读数在调用点被喂空参数、单位标错，产出数字不可信

- 证据：`evolution-maintenance/src/footprint.ts:74-80`：`backupsReachability(io, join(skillRoot,'.backups'), [])`（第 76 行）传空 `skillsPerSnapshot`，于是空树计数恒 0、`reachable === total`（`reachability.ts:135-148`）；`reportsReachability(io, join(evolutionHome(),'reports'), [], [])`（第 79 行）传空 runIds/resultRefs，于是每个文件都算 orphan（`reachability.ts:109-112`），且它把 `.md` 与 `.json` 一视同仁，而该模块 baseline 是"52 orphan report .md"（`reachability.ts:39`）；`historyReachability` 声明 `unit: 'bytes'`（`reachability.ts:81`）却用 blob 个数填 total/reachable/unreachable（`78-85`），footprint 又把它当 `used` 输出（`footprint.ts:75`）。
- 另：baseline 字符串被 footprint 当作 `bound`（`footprint.ts:75-80` 的 `bound: history.baseline` 等），与 `STORE_LEDGER` 的真实 bound 形成两个"边界"权威。
- 影响：maintenance 报告里的三行容量读数结构性错误：回溯不到它自己引用的审计 baseline，用户拿不到"到底有多少不可达"。这些数字出现在维护报告/门禁材料中，错误会传播。
- 建议：要么让调用方传真实输入（runIds/resultRefs/skillsPerSnapshot），要么删掉这些参数改为在模块内部取（调用点已知 home/root）；`history` 要么按文件大小累加 bytes，要么把 unit 改成 `files`；baseline 只作对照字段（`baseline` 已是独立字段），不要把 baseline 当 bound 渲染。
- 置信度：高（参数与实现逐行对照）。

### P2-3 `readJsonObject` 的 64KiB 上限不约束内存，且用 Node 的 `Buffer`

- 证据：`http-routes.ts:32-33` 先 `await request.arrayBuffer()` 全量读入，再比较 `byteLength > maxBytes`；`http-routes.ts:36` 用 `Buffer.from(buffer)`。该模块自述"pure transport / platform-Request utilities"（`http-routes.ts:10`），且平台提供 `Request` 抽象。
- 影响：上限只影响"是否处理"，不影响已发生的缓冲；一个有 owner 权限的客户端发超大 body 会把整个 body 拉进内存（loopback owner-only，故不升 P1）。`Buffer` 把该模块钉在 Node 运行时，与"Fetch-shaped"自述不一致。
- 建议：先看 `content-length`（缺失则流式读并在超界时 `cancel`），用 `new TextDecoder().decode(buffer)` 代替 `Buffer`；`arrayBuffer()` 抛错（客户端断开）纳入 `try` 返回 null。
- 置信度：高。

### P2-4 平台 contract 的 capability/版本号是手工清单，与 ports 无机器校验

- 证据：`contract/index.ts:42-61` 的 `PlatformCapability` 18 项与 `ports.ts:8-39` 的 20 个 port 无生成关系；`CONTRACT = 1`（`contract/index.ts:36`）是手写字面量，全仓无断言其与 port 面的关系；唯一平台测试 `evolution-platform/tests/contract-ports.spec.ts:9-13` 只跑 `gen-contract-ports.mjs --check`（检查 `contract-ports.json` 是否滞后），不检查 capability 覆盖。
- 影响：新增/删除 port 时，`PlatformCapability`、`CONTRACT` 版本、以及 host 侧 `missing/present` 诊断会静默不同步；contract 号失去"端口面变了就变号"的意义（`contract/index.ts:7-10` 注释自称的规则无 gate）。
- 建议：从 `ports.ts` 单一来源生成 capability 表（或反向：capability 名即 port 名，去掉独立清单），并给 `CONTRACT` 加测试：port 集合的哈希变化即要求 bump。
- 置信度：中高（代码事实确定；影响程度取决于宿主诊断是否消费 `missing`）。

### P3-1 surface/command id：校验严、声明散

- 证据：`store/service.ts:85-104` 每次 query/command 都 `requireStoreSurfaceCommand`，未注册 id 直接抛；这点很好。但 provider 的默认 id 是与 `surface.ts:31-42` 重复的字面量：`store/scoped-text-io.ts:224 ('memory.rw')、244 ('usage.rw')、271 ('discovery.rw')`、`store/scoped-tree-io.ts:241 ('merge.rw')、249 ('reports.rw')`、`run-registry.ts:241 ('runs.rw')`、`evolution-commands/src/index.ts:278 ('reports.rw')`；`store/surface.ts:4-5` 的注释仍说"existing handlers are wired to it incrementally (R7)"，实际 provider 面已全接线，注释过期。
- 影响：拼错只在运行时（真写入时）才 fail，且 `params`/文档/门禁无法从注册表枚举真实 id；`reports.rw` 在 commands 里手写、又在 scoped-tree-io 里作为映射默认值，两处漂移会表现为"某条路径绕开 domain 校验"。
- 建议：`surface.ts` 导出 `as const` 的 provider id 对象（或从 `STORE_SURFACE_COMMANDS` 派生类型），调用点引用；把注销注释更新为现状。
- 置信度：高。

### P3-2 复用同一逻辑的双错误通道 / 测试后门留在生产路径

- 证据：`registerHostRoutes` 对 connection 同时兼容 `tryRegister`（typed `Result`）与 `register`（throw）：`http-routes.ts:168-184`；而平台实现把二者做成同一函数的两面（`evolution-platform/src/connection.ts:26-39`）。`connectionFor` 保留一条"fake contexts 不实现 get()"的回退（`http-routes.ts:111-117`），在生产中绕过 port 解析。
- 影响：新增 route 时必须同时理解两套失败语义；fallback 分支是测试假件的形状泄漏到生产分支，未来真实 host 变化时可能掩盖错误。
- 建议：端口只保留 `tryRegister`（或 `register`），测试用 fake Context 实现 `ctx.get`；删掉 raw 回退。
- 置信度：中高。

### P3-3 `transactGuard` 死开关与 unit-kernel 注释残留

- 证据：`unit-kernel.ts:244-245` 标注 `@deprecated` 但仍读入 `this.transactGuard = options.transactGuard !== false`（`330`），并用于 `guardBaseline`（`666`）；注释说"kernel always re-checks the baseline"。
- 影响：外部有两条路径（`guardBaseline` true/false）却无任何测试/调用区分语义，读者需要判断"有没有用"；这是典型半迁移残留。
- 建议：删字段与分支，或写明唯一调用方与保留原因。
- 置信度：高（grep `transactGuard` 仅在 unit-kernel 内）。

### P3-4 平台 values 层不设防，contract 名字空间与适配器混住一包

- 证据：`values.ts:8-33` 直接 `export { ... } from '@deepseek-ai/dsh-*'`，不包一层；`ports.ts:8-39` 的每个 port 都是"调用时 `ctx.get` 解析"的薄函数（如 `evolution-platform/src/connection.ts:22-40`），这是正确的做法。contract 目录 18 个 `export *`（`contract/index.ts:15-33`）与 `src/` 下同名实现文件（contract/connection.ts ↔ src/connection.ts 等）按层分工，但同包共仓，contract 的"唯一 host 值导入点在 adapter"只能靠约定与 tests 维持。
- 影响：上游 `@deepseek-ai/dsh-*` 重命名会同时命中 values 与所有 feature 包（无 shim），这是有意的类型级接缝；风险在 `src/` 与 `contract/` 同名文件容易误 import（`contract` 与 `ports` 两个入口都导出 `ConnectionPort` 等）。
- 建议：保留分层，但把入口收敛：feature 只准 `import ... from '@deepseek-ai/dsh-evolution-platform/contract'`（纯类型）或 `/ports`（值），加 lint 规则禁止 `/src/*` 深导；给 values 加一个显式白名单测试（当前依赖 `values.ts` 自身即白名单）。
- 置信度：中（设计判断，无功能缺陷）。

## 更优实现（按收益/成本排序）

1. **一个 `convergeUnit` 取代 recover/undo**（P1-2）：目标态由 `snapshot.state` 决定，逐 op 幂等（before→skip / after→写 before / 其它→先验证再拒绝），先 snapshot 后 journal；boot 扫描 prepared + 字节不匹配的 committed。收益：消掉 undo 死状态，并让 P1-1 的窗口有兜底读侧。
2. **prepared 快照硬前置**（P1-1）：`bestEffort` 只留 journal；commit 任何 op 写入前保证 prepared 快照落盘；失败返回结构化 `snapshot-unavailable`。成本约 10 行 + 一条 fail 注入测试。
3. **report bucket 表数据化**（P2-1）：`REPORT_BUCKETS = [{owner,prefix,keep,trigger}]` 一份；`sweepReports` 与 domain prune 共用比较器（`reportTime`/endedAt 二选一，建议统一为 `reportTime`）；`STORE_LEDGER.reports.declare` 引用该表。同时删掉 `pruneMaintainReportsDomain` 的私有实现，或把它改成对任意 prefix 的通用 `pruneReportsDomain`。
4. **manifest 二选一**（P1-3）：若继续做派生视图，flush 合并本批 delta、单次发布、失败显式诊断；若要权威，把 `treeManifest` 写放进与 tree unit 同事务（store-kernel 已具备能力），读侧只读 manifest 并校验 `sha256`。
5. **reachability 输入内聚**（P2-2）：把 `runIds/resultRefs/skillsPerSnapshot` 的取得移进 maintenance 的调用方，或让函数拒绝空输入并返回 `unmeasured`（比"全算 orphan"诚实）；`history` 改成字节统计。
6. **command id 常量派生 + lint**（P3-1/P3-4）：从 `STORE_SURFACE_COMMANDS` 派生 provider id 常量；lint 禁止 feature 深 import `evolution-platform/src/*`。

## 架构判断

- **unit 层**：设计意图清晰且方向正确——快照是权威、日志是诊断、内核是唯一写阶段、prepare 无持久写、CAS 在 prepare 阶段完成、锁/claim 生命周期由 `PreparedMutation.release` 统一在 finally 释放（`unit-kernel.ts:436-525`）。它的问题不是架构，而是"WAL best-effort"与"undo 无收敛"两处边界没贯彻同一套幂等收敛模型。
- **tree/manifest 层**：manifest 生成逻辑（`store/tree-manifest.ts` 纯函数 + store-kernel 事务内写对象）是干净的；债在发布时机与全树重扫的耦合。当前"tree 是权威、manifest 是派生物"的隐性事实应写进模块注释并给它一个明确用途（诊断/对账），否则下一个人很可能把它当读模型。
- **reports 层**：`sweepReports` 把三种安全行为（不可列出≠空、无时间戳则保留、全序）固化得不错；债在"介质切换只做了一半"——文件与 store domain 两套保留逻辑并存，且 ledger 未覆盖全部 bucket。
- **platform 层**：contract/ports/values 三分是正确的最小接缝；薄弱点是手工 capability/版本号与同名双入口。整套 family 依赖"调用时 `ctx.get`"而不是宿主注入对象，重建/重载语义友好，但要求每个 port 自带 fail-closed 错误文案（`connection.ts:19`、`unit-kernel.ts:316-318`、`skill-store.ts:1207-1213` 都做到了，是本仓库最值得保留的模式）。
- **整体**：没有发现 P0（无静默数据破坏、无第二准入路径——`http-routes.ts` 已明确删除旧 loopback fence，见 `http-routes.ts:4-8`）。两个 P1 都是"崩溃恰好在窄窗口"的恢复缺口，属于设计边界而非日常错误。

## 未覆盖

- 未审计 `skill-store.ts` 的业务写路径（create/update/patch/archive/commitMerge/consolidate/restructure，约 3000 行）与 `store/` 下 store-kernel/scoped-*-io 的完整实现，只在解释 manifest/reports 时读了必要片段；`store-kernel.ts` 的 GC/commit 链、`home-fence` 与 `fileMutationLock` 的跨进程交互未验证。
- 未运行任何测试；测试文件只做意图核对。`unit-kernel.spec.ts` 未通读全部用例。
- 未覆盖 `params.ts` 后半段（参数注册表/生成脚本/`params-command.ts`/client 生成视图）与 `evolution-platform/src/params.ts` 的契约一致性；仅确认了 `PARAM_ALIASES` 的迁移口径（`params.ts:22-29`）。
- 未对照 `D:\dsh\harness-rc5` 的实际平台实现做语义差集（平台语义仅按仓库注释转述核对），`connection.register`/`tryRegister` 的实际宿主行为、`Request` 载体是否 Node 限定未在 rc5 源码中验证。
- 未审计 `evolution-client-kit/src/generated/*` 与 `scripts/gen-*.mjs` 的生成链，因此 P3-1 的"迁移不完整"只按调用点判断，未验证生成器是否已覆盖。
