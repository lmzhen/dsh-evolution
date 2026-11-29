# 03-merge：evolution-merge / evolution-merge-engine 审计

- 审计对象：`packages/evolution-merge/src`（96 文件）、`packages/evolution-merge-engine`（src/scripts/vendor 边界）、`packages/evolution-merge/scripts/engine-screen-worker.mjs`、相关 tests。
- 仓库 HEAD：`4ad3fb3df`；只读；未运行测试/引擎（时间盒 20 分钟）。
- 方法：通读实现 → 追调用方（`index.ts` 装配、runtime 的 6 处 ports 组装）→ 对照 tests 覆盖面。行号均为当前工作区行号。
- 严重级别沿用 README：P0 数据丢失/核心写路径不可用；P1 核心功能错误/恢复门禁失败；P2 技术债/性能/可维护性；P3 死代码/局部优化。

## 摘要

- merge 插件整体质量高于家族平均：报告先落盘再 settle、三态 probe、staging `.partial`+marker 原子化、unit journal 分阶段恢复、本地引擎 CPU 工作放子进程、vendor 引擎有 UPSTREAM 清单 + 指纹门禁 + 实质冻结测试，这些是真实防线，不是注释装饰。
- 未发现 P0。发现 3 条 P1：**resume 路径漏绑 stageHooks（合并子代理拿不到 `merge_stage` 工具）**、**生产实际使用的 UnitTransaction 由 runtime 自行 new 且丢了 `isActive`/`resolveFence`（与 recovery 用的实例不是同一个）**、**selector 有一份复制的实现只在 worker 里执行，而测试只覆盖 host 那份死代码**。
- P2 集中在：scan 每候选全量重读 state（O(n²) I/O）、recovery 每 journal 重读全部 receipts、`onSelection` 写 ledger 绕过 fence、commit 失败分类靠中文 message 匹配、report `timing` 恒为 0、worker 诊断信息被 `stdio: ignore` 吞掉。
- 引擎侧：`src/engine.js` 的 `VERSION = '0.29.0'` 是构建时被替换的占位常量（build.mjs:32-37），不是漂移；但仓库里 `lib/` 是 0.61.1 的旧构建（gitignored，本镜像无法验证发布构建链）。模型/阈值未发现漂移：tiers/floors/stage 顺序由 `tests/engine-substance.spec.ts` 冻结，registry 与 UPSTREAM sha 一致。
- 检索 Key 路径干净：`resolveRetrievalCredentials` 从平台 credentials 取两个固定 ref，作为 IPC 入参传给 worker 的引擎 state，不进 cfg/report/run.meta；`tests/engine-remote-key.spec.ts` 直接断言 Authorization 头。

## 发现

### P0

无。核心写路径（pairLedger 事务、unit commit 的 fence→claim→journal→evidence→receipt 顺序、report-before-settle）经代码走查没有找到可当场证明的数据损坏路径；需要运行时/故障注入证据才能再升级（见「未覆盖」）。

### P1

#### P1-1 resume 的 ports 漏传 `stageHooks`，resume 拉起的 round2 子代理失去 `merge_stage` 工具绑定

- 位置：`packages/evolution-merge/src/runtime.ts:482-500`（resume 的 `createChannelScanPorts` 与 `createNewChildRound2` 装配），对照 `runtime.ts:240-244`（pair）、`303-306`（scan）、`339-342`（candidates --retry）、`602-605`（approve）都带 `...stageHooks`。
- 证据：`stageHooks` 定义在 `runtime.ts:161-164`，内容是把 `onChild/onChildClosed` 绑到 `StageToolRegistry`；`index.ts:380-383` 生产装配传了 `stage`，`index.ts:403-408` 用它注册 `merge_stage` 工具。resume 的两处 ports 对象均以 `...(deps.isBlocked === undefined ? {} : { isBlocked: deps.isBlocked }),` 结尾，没有 `stageHooks`。
- 影响：`merge resume` 的 round2 authoring 子代理创建时 stage 注册表里没有它的 childId，`merge_stage` 工具解析失败（`stage.resolve(exec)` 拿不到 context）。同一路径的 approve/pair 正常，所以是特定恢复路径的功能缺口；现有 `tests/pair-resume.spec.ts` 用假 ports，不会暴露。
- 建议：把六处重复的 ports 组装收敛为一个 `portsForRun(runId, mode)` 工厂（见「更优实现空间」），stageHooks 成为工厂内固定项；加一条 resume 走真实 `createNewChildRound2` 的测试，断言 `onChild` 被调用。
- 置信度：高（静态可证；未跑真机）。

#### P1-2 生产写路径的 UnitTransaction 由 `unitFor()` 现场 new，丢掉 `isActive`/`resolveFence`，与 recovery 使用的实例不是同一配置

- 位置：`packages/evolution-merge/src/runtime.ts:136-140`（`unitFor`）与 `packages/evolution-merge/src/index.ts:242`（启动/recovery 用的 `unit`）对比；`index.ts:362-384` 的 `createMergeRuntime({...})` **没有传 `unit`**，而 `MergeRuntimeDeps.unit`（`runtime.ts:115-116`）注释写着 "G2 transitional: when set, authoring commits through core UnitTransaction"。
- 证据：
  - `index.ts:242` 构造：`new MergeUnitTransactions({ io, home, backend, claim, now, isActive: async runId => await runs.hasOwner(runId), serial: ..., resolveFence: () => homeFenceFrom(...) })`；
  - `runtime.ts:139` 构造：`new MergeUnitTransactions({ io, home, backend, claim, now, serial })` —— 没有 `isActive`、没有 `resolveFence`/`fence`、没有 `waitMs`；
  - 因此 `unit-protocol.ts:264-266` 的 `unit-run-inactive` 门在真正的 approve/scan/pair 提交里不会触发；`unit-protocol.ts:428-440` 的 tree fence 会走 `HomeAuthority` 兜底租约，而不是 `index.ts:212` 的 `liveHomeFence`。
- 影响：(a) 已取消/被判死的 run 在 commit 进行的窗口内没有 liveness 门（只剩 `signal` 一道，跨进程 kill 时不生效）；(b) 合并提交与 recovery/其他 authority 消费者用的不是同一份 fence 来源，`unit-protocol.ts:93-94` 注释承诺的「merge 和普通 store 写共享一个锁序」依赖调用方传对实例，实际未传；(c) `deps.unit` 在生产配置里是死参数，仅测试能覆盖到。
- 建议：删除 runtime 内的 new，改为 `index.ts` 构造唯一 unit 并作为 `deps.unit` 注入；`unitFor` 退化为 `deps.unit ?? throw`；或把 `isActive`/`resolveFence`/`waitMs` 也传给 `unitFor` 的构造（二选一，别双源）。加一条装配级测试断言 runtime 拿到的 unit 与 recovery 是同一引用/同配置。
- 置信度：高（代码路径确定；实际影响大小受 signal 取消覆盖度影响，属门禁级而非必然数据损坏）。

#### P1-3 生产路径真正执行的 selector 是 worker 内复制品，host `adapters/select.ts` 在 process 模式下永不执行，且测试只覆盖后者

- 位置：`packages/evolution-merge/scripts/engine-screen-worker.mjs:12-42`（worker 内 `selectWithErrors`）与 `packages/evolution-merge/src/adapters/select.ts:7-37`（host 版），两份逻辑逐行相同（error 对行路由、L2/verdict=1 过滤、非 L2 进 reportOnly、skipped 过滤）。
- 证据：`index.ts:294-298` 装配的是 `createProcessEngineScreen(...)`（`engine-screen.ts:97` 必定 fork worker），worker `engine-screen-worker.mjs:66-67` 自己算好 `selection` 放进 result；`engine-screen.ts:170` 是 `result.selection ?? deps.select(result.report)`，所以 `deps.select`（`select.ts`）在生产是死分支。`tests/select-host.spec.ts:3` 只 import host 版；`tests/engine-worker.spec.ts:19-29` 只断言 `direct` 未被调用、错误里不含 `ERR_UNSUPPORTED_ESM_URL_SCHEME`，**没有任何 selector 行为断言**。
- 影响：改 selector（例如新增 gate level、调整 reportOnly 归属）只改 `select.ts` 时，生产仍走 worker 旧逻辑，单测全绿；反向改 worker 则单测不覆盖。这是「测试保护的是死代码、生产代码无测试」的典型错位，属于会静默产错候选的路径。
- 建议：selector 只保留一份，放进 engine 包公共 API（`report-map.js` 已有 `selectCandidates`，把 error 路由逻辑并入并导出 `selectWithErrors`），worker 与 host 都 import 它；删除 `adapters/select.ts` 或改成 `export { selectWithErrors } from engine`；测试直接对 worker 子进程喂 fixture report 断言 candidates/skipped/reportOnly。
- 置信度：高（代码与测试均可证；唯一不确定是是否有未读到的外部代码走 in-process screen —— 全仓 grep 只有 `index.ts:297` 一处装配 `engine.screen`）。

### P2

#### P2-1 `runScan` 每处理一个候选就全量重读 merge state（O(n²) 磁盘 I/O + 行数线性放大）

- 位置：`packages/evolution-merge/src/scan-run.ts:152`（循环内 `await loadMergeState(...)` 再 `find`），循环起点 `scan-run.ts:134`；外层已有一份 `scan-run.ts:121` 的 `before`。
- 证据：`row.pairKey` 在 `151` 已算出，`152-156` 只是为了查同 pair 是否被别的 run 持有；每次 `loadMergeState` 会解析整个 state 文件（`state.ts`/`domain/row-v4`）。同文件 `157` 起又开一次 `pairLedger(...).transact`，多数情况下会再读一遍 ledger。
- 影响：技能库/队列越大扫描越慢，且长事务窗口内的重复读让「先查后写」的窗口拉长；对 detached scan 是 CPU/IO 放大，而不是正确性错误（真正的 CAS 在 `transact` 内）。
- 建议：循环外一次 `Map<pairKey,row>` 视图 + 一个进程内 `Set` 跟踪本 run 刚创建的 verify 行；只在 owner-active 判定处按需单条读 run-meta（`readRunMetas` 已是批量接口）。
- 置信度：高。

#### P2-2 `recoverCommitUnits` 在 journal 循环内为每条 journal 重读全部 commit receipts / undo receipt

- 位置：`packages/evolution-merge/src/recovery-coordinator.ts:62`（`readCommitReceipts` 在 `for` 内）与 `64`（`readUndoReceipt`）；循环起点 `51`。
- 证据：`receipt` 只用于 `unitId` 匹配和 `pairKey`/`parentRunId`，receipts 集合与 journal 无关，可以在循环外读一次建 `Map<unitId, receipt>`；`readUndoReceipt` 是每个 receipt 一次 IO，undo 数量与 journal 数相乘。
- 影响：启动恢复时间随「历史提交数 × 遗留 journal 数」增长；每次宿主启动都跑（`index.ts:254`），属启动延迟与 IO 放大。
- 建议：循环外 `const receipts = await readCommitReceipts(...)`；undo 判定改成一次 `probeList`/目录列举 + 需要时按 pairKey 读。若 undo 目录不可批量列举，至少只在 `receipt?.pairKey !== undefined` 时读（现在已经是，但前置的 receipts 重读仍可省）。
- 置信度：高。

#### P2-3 `onSelection` 写 skip 行时用 `pairLedger(io, home)` 没传 fence，越过装配层声明的 authority fence

- 位置：`packages/evolution-merge/src/index.ts:311`（`await pairLedger(io, home).transact(...)`），对照 `runtime.ts:128`（`pairLedger(io, home, fence)`）与 `runtime.ts:143`（`const ledger = () => pairLedger(deps.io, deps.home, deps.fence)`）。
- 证据：同一文件 `index.ts:212` 取到了 `homeFence`，`source`/`runtime` 都用它；`onSelection` 的闭包在 `index.ts:302-322`，只用 `io, home`。选中结果写的是 `state: 'skipped'` 行（`index.ts:311-315`），属于队列写。
- 影响：跳过行写入不受 authority fence 串行化，理论上可与其它 merge 写/普通 store 写交错；一旦 `pairLedger` 内部用 CAS 版本，冲突会抛错并走 `index.ts:317-321` 的 degraded 路径——即「宁可降级也不重试」，会把选择结果悄悄丢掉。
- 建议：`onSelection` 接收/使用 `homeFence`（或在装配处构造成 `ledger()` 注入），与 runtime 共用同一写入口；写失败已有 degraded 标记，保留。
- 置信度：中高（fence 语义要对照 core 的 `pairLedger` 实现才能定量；但同文件内两种写法并存是确定的）。

#### P2-4 commit 失败按中文 message 子串分类，跨语言/文案改动即失效

- 位置：`packages/evolution-merge/src/scan-ports.ts:13-18`（`classifyCommitFailure` 匹配「目标技能…被改过/不存在」「来源技能…被改过/不存在」），调用点 `scan-ports.ts:150`。
- 证据：`classifyCommitFailure` 只读 `authored.message`，返回 `target-changed/target-taken/source-changed/source-gone`；而 `commit-execute.ts:82` 已经从 unit 拿到 typed `code`（`target-changed/source-changed/support-changed`），`new-child-authoring.ts:146-148` 也已经用 `commit.code` 走 `STALE_CAUSES`。两条分类路径并存，后一条是类型化的，前一条是文案匹配。
- 影响：core 侧改一句中文错误文案，`runAuthoring` 失败就会被归到 `authoring-failed`（可重试），而不是不重试的 stale 原因，可能让 `target-changed` 被反复重试；反之也可能把可重试错误永久化。属「同一语义两套判定」。
- 建议：`runAuthoring` 返回 typed failure code（它内部已经拿到 commit 结果），删除 `classifyCommitFailure`；保留 message 只作展示。
- 置信度：高（代码事实）；是否已被文案变化触发未验证。

#### P2-5 `report.timing` 恒为 0，报告里的阶段耗时是假数据

- 位置：`packages/evolution-merge/src/scan-run.ts:395`（`timing: { screeningMs: 0, gateMs: 0, agentMs: Math.max(0, now - startedAt), commitMs: 0 }`）。
- 证据：同文件只计算总 `agentMs`，`screeningMs/gateMs/commitMs` 是字面量 0；`run-shell.ts:190-212` 原样写进 `MergeReport`；`report.ts` MD digest 不展示 timing，所以只有 JSON 消费者会看到 0。
- 影响：报告字段承诺了分阶段耗时，实际不可用；后续拿报告做性能分析会被误导。
- 建议：要么在 `runScan` 用 `stage()` 回调时间戳真实累计（`screening` 前后、`decide`/`author` 之间），要么把字段从 `MergeReport` 删除，别留假值。
- 置信度：高。

#### P2-6 engine worker 全量 ignore stdio、且父进程只在 exit 时给「code X」，引擎栈信息只靠 worker 自己 catch 回传

- 位置：`packages/evolution-merge/src/adapters/engine-screen.ts:97`（`stdio: ['ignore','ignore','ignore','ipc']`）、`116-119`（`exit` → `engine screen worker exited with code X`）。
- 证据：worker 只有顶层 `try/catch`（`engine-screen-worker.mjs:63-70`）会把 `stack` 放进 `WORKER_FAILED`；如果是 OOM、原生模块崩溃、`process.abort`，父进程拿不到任何 stderr，只有退出码；`fork` 也没有给子进程挂超时（scan 级 timeout 在 `run-shell` 用 `runController.abort()`，`engine-screen.ts:112-115` 收到 abort 才 `child.kill()`）。
- 影响：本地引擎失败时的可诊断性差（审计重点「失败恢复」）；若 worker 在正常 `send` 后没退出，父进程也不 `kill`，靠 `process.disconnect` 自灭，长跑宿主可能积累僵尸子进程（未实测）。
- 建议：`stdio: ['ignore','ignore','pipe','ipc']` 收集尾部 stderr 附到 error detail；result 后 `child.kill()`/`disconnect + unref`；fork 后加兜底定时器（例如 scan timeout + drain）保证子进程必死。
- 置信度：高（代码事实；僵尸进程部分为推断）。

#### P2-7 `createProcessEngineScreen` 的 `direct` 参数完全是死的，`index.ts` 仍把 in-process engine 传进来

- 位置：`packages/evolution-merge/src/adapters/engine-screen.ts:86`（`direct: EngineScreenPort['screen']`）、`96`（`void direct`）；调用方 `index.ts:7`（`import { screen as engineScreen }`）、`297`（`createProcessEngineScreen(engineScreen ...)`）。
- 证据：函数体内没有一处使用 `direct`；`tests/engine-worker.spec.ts:24-27` 用 `vi.fn` 显式断言 `direct` 不被调用——测试把「死参数」固化了。
- 影响：签名暗示「有 runner 时可走 in-process」，实际永远 fork；注释 `engine-screen.ts:73-77` 与实现矛盾（注释解释的是旧设计）。维护者会以为存在降级路径。
- 建议：删参数并从 `index.ts` 去掉 `engineScreen` import；或者真的实现 runner 存在时的 in-process 分支（但会重新把 CPU 工作放回宿主，不建议）。
- 置信度：高。

#### P2-8 配置里 `verify` 行的「10 分钟」magic window 硬编码在 runtime，且与 `canRetry` 语义混用

- 位置：`packages/evolution-merge/src/runtime.ts:266-268`：`row.queue === 'verify' && (row.runId !== undefined && deps.now() - Date.parse(row.updatedAt) < 10 * 60_000 || !canRetry(row))`。
- 证据：同文件 `held` 集合决定 scan 跳过哪些 pair；10 分钟没有任何常量命名/配置项（`params.ts` 没有对应项），`canRetry(row)` 本意是可重试性，这里当「是否仍算占用」用。
- 影响：宿主重启/长任务后，10 分钟内的 verify 行会被当作 occupied 跳过，无提示；超过 10 分钟又可能和一个真正在跑的 run 并发（owner 判定只有 `runId !== undefined`，不看进程/租约）。
- 建议：占用判定统一走 `isOwnerActive(runId)`（装配层已有），或命名常量 `VERIFY_HOLD_MS` 并进 Config；不要用 `updatedAt` 推断。
- 置信度：中高（行为可从代码推出；是否有真实误跳未复现）。

### P3

- **P3-1 `commit-execute.ts` 两处死代码**：`commit-execute.ts:72-73` 分支消息写着 "UnitTransaction or commitMerge required"，但 `commitMerge`（`CommitPort` 定义 `commit-execute.ts:18`）在全文件从未调用；`95-98` 的 `if (!result.ok)` 与 `result.unitId === undefined` 分支不可达（`result` 只在 `93` 赋值为 `{ ok: true, unitId, ... }`）。证据：全文搜索 `commitMerge` 仅类型/组装处出现。影响：误导接线方保留旧 commit port。建议：删 `commitMerge` 与死分支。
- **P3-2 `unitFor(deps)` 每个 ports 组装调用两次**：`runtime.ts:240,303,339,487,496,602` 都写成 `...(unitFor(deps) === undefined ? {} : { unit: unitFor(deps) })`，条件判一次、取值再 new 一次；若将来 `unitFor` 带状态（如 prepared 缓存）就会拿到两个实例。建议 `const unit = unitFor(deps)` 一次。
- **P3-3 `adoptLegacyProduction` 逐条 staging-index 读**：`domain/stage-aggregate.ts:86` 在 for 内 `readStagingIndex(...,0)`，`85-90` 每条一次 IO；启动迁移路径，条数=历史 staging 条数。建议一次列举目录。
- **P3-4 report.commit 只记录第一个 merged pair**：`scan-run.ts:393` 用 `pairs.find(...merged...)` 取第一条，approval=false 的 scan 可以一次合并多对，`commit` 字段只表达一个。建议要么 `commits: []` 数组，要么明确文档只说「首个」。
- **P3-5 `timing` 之外还有固定 7 天 TTL**：`scan-ports.ts:62,103`、`new-child-authoring.ts:85` 都写 `7 * 86_400_000`，而 `staging.ts:101` 用 `ttlDays` 参数；三处 TTL 字面量分散，改一处会漂移。建议统一常量或走 params。
- **P3-6 引擎源里的 `VERSION = '0.29.0'` 占位常量**：`packages/evolution-merge-engine/src/engine.js:22`。`scripts/build.mjs:32-37` 用正则把 bundle 里的 `VERSION` 覆盖成 package version；源码常量本身永远不是真值，`envelope()`（`engine.js:30`）在源码直跑时会写 0.29.0 到报告 envelope。建议改为从 package.json 读或删除该导出。
- **P3-7 仓库内 `lib/` 是旧版本构建产物**：`packages/evolution-merge-engine/lib/build-manifest.json` version `0.61.1`、`lib/index.js` `var VERSION = "0.61.1"`，而 `package.json` version `0.61.3`；`scripts/verify-package.mjs:23,29` 会因此 fail。`lib/` 被 `.gitignore` 忽略、本镜像也没有发布构建链（见未覆盖），所以这是「本地 workspace 通过 package main 解析到旧 lib」的风险：本仓 vitest 里 `import ... from '@deepseek-ai/dsh-evolution-merge-engine'` 实际跑 0.61.1 bundle。建议发布/测试前显式 `node packages/evolution-merge-engine/scripts/build.mjs`，或测试直接 import `src/index.js`。
- **P3-8 worker 与 host selector 的 `reportOnly` 元素形状不一致**：worker 版（`engine-screen-worker.mjs:29-40`）与 host 版（`select.ts:22-35`）都会 push 原始 row 和 candidate，`scan-run.ts:376-380` 只接受带 `a/b` 字符串的行、丢掉 `pairKey` 缺失时补；若上游 row 的字段改名（如 `a/b` → `pathA`），两处都静默漏行。属「无 schema」的输入边界。建议在 engine 公共 API 层对 row 做一次 shape 校验/归一。
- **P3-9 `run-shell.ts:175` 的 drain 文案硬编码 "30s"**，而实际窗口是 `options.drainMs ?? DETACHED_DRAIN_MS`（`run-shell.ts:20,169`）。建议用实际值拼消息。
- **P3-10 测试直接 import vendor 内部模块**：`tests/engine-remote-key.spec.ts:3`（`vendor/.../src/embed/remote.js`）、`tests/engine-substance.spec.ts:12`（vendor registry 路径）。vendor 升级时测试先碎，且绕开 engine 公共出口，违背本包「vendor 边界=lib/index.js」的设计。建议把需要的内部行为通过 engine 公共 API 暴露（例如 embedding provider 工厂）或打上 `@internal` 测试专用出口。
- **P3-11 `report-map.js` 的 `toCandidateFact` 写死 `source: 'lexical'`**（`packages/evolution-merge-engine/src/report-map.js:12`），而 `toEngineCandidate` 写 `source: 'engine'`；两个候选事实构造器并存，字段语义不一致。建议只保留一个。

## 更优实现空间

1. **ports 工厂收敛**（对应 P1-1、P1-2 的根因）：`runtime.ts` 里 6 处近似重复的 `createChannelScanPorts(...)`/`createNewChildRound2(...)` 组装，字段 95% 相同，差异只是 `screening/round1` 注入、`approval`、`stageHooks`。抽 `makeRunPorts(runId, { mode })` 一次构造 `{ channelPorts, round2 }`，把 `unit`、`stageHooks`、`limits`、`isBlocked`、`timeoutMs` 作为工厂固定参数；新命令只需传差异项，P1-1 这类漏传从结构上不可能发生。收益最大、风险最低。
2. **唯一 UnitTransaction**：`index.ts` 造一次（带 `isActive`/`resolveFence`/`serial`），经 `createMergeRuntime({ unit })` 注入；runtime 删除 `unitFor` 的 new。这样 `MergeRuntimeDeps.unit` 从死参数变成唯一写入口，`unit-protocol.ts` 的门禁注释与实现一致。
3. **selector 下沉到 engine 公共 API**：`report-map.js` 增加 `selectWithErrors(report)` 并归一 row shape；worker 用 ESM import、host 删除 `adapters/select.ts`。测试从「host 死代码」改为「worker 子进程 fixture 端到端」，同时覆盖 IPC 协议（result/selection 字段）。
4. **runtime 的 approve 预检抽模块**：`runtime.ts:507-588` 有 ~70 行 revision/support-digest/busy-target/target-protected 预检，直接读 `loadMergeState` 多次、每次 `transact` 记录 expired。抽成 `approve-preflight.ts`：输入 `(cards, row, now, deps)` 输出 `{ ok: true } | { ok: false, code, message, transition?: 'expired'|'superseded' }`，由一个写入点执行 transition。现在这段是 runtime 最长最密的分支，改动风险高且几乎不可能被单测直接命中（`tests/runtime-approve.spec.ts` 只覆盖部分）。
5. **失败分类 typed 化**（P2-4）：`runAuthoring` 已经把 `commit.code` 拿在手上，向上透传 `code`；`scan-ports`/`new-child-authoring` 用同一张 `STALE_CAUSES` 表判定 retryable，删除中文 message 匹配。
6. **引擎 worker 生命周期封装**：把「fork + IPC 协议 + runner 代理 + abort + stderr 尾收集 + kill + 超时」收进一个 `engineWorker.ts`，协议用有版本的 envelope（目前 `{type:'screen'|'result'|'runner-request'|'runner-response'}` 是隐式契约，无版本号；engine 升级时 host 与 worker 可能错配）。这也给 P1-3 的端到端测试提供单点。
7. **报告数据诚实化**（P2-5、P3-4）：`timing` 用 stage 时间戳真实计算；`commit` 改 `commits` 数组或删字段。报告是 `resultRef` 指向的机器源，假字段成本高于删字段。

## 架构判断

- **成立的设计**：报告先写盘再 settle（`run-shell.ts:190-233`）保证任何 settled run 的 resultRef 可读；staging 用 `.partial` + `.stage` marker + rename（`staging.ts:82-107`），半创建读成 unknown 而不是空；unit journal 的 `prepared→target-pending→…→committed` 与四个 recovery 分支（`recovery-coordinator.ts:27-33`）一一对应，rollForward/rollback 都以快照+checkpoint 校验证据，不猜；本地引擎 CPU 工作隔离到子进程（`engine-screen.ts:86-150`），模型调用代理回宿主（`engine-screen-worker.mjs:44-57`）——这条「CPU 走子进程、函数走 IPC」的切分是对的，且 `createProcessEngineScreen` 缺失 worker 时拒绝降级（`engine-screen.ts:95`）也是对的。
- **vendor 边界**：host 包对 engine 包只依赖公共出口（`@deepseek-ai/dsh-evolution-merge-engine` 的 `screen/selectCandidates/pairKeyOf`），engine 包对 vendor 的依赖集中在 `src/engine.js`/`src/index.js` 的 import 表；UPSTREAM.json 记录 324 文件 sha + 源码树 hash，`verify-upstream.mjs`（未读全文）/`scripts/verify-package.mjs` 用资产 sha 对齐 vendor。边界本身清楚，问题是**边界两侧各有一份 selector**（P1-3），以及测试越过边界 import vendor 内部（P3-10）。
- **主要架构债**：`runtime.ts` 641 行单函数 `execute` 承担 9 个动词、每动词重复 ports 组装与 preflight；`approve` 与 `resume` 的 revision 预检是同一族逻辑的两份手写；selector/commit 失败分类各有一套. 这些不是「可以等」的债——P1-1 就是从重复组装里长出来的漏项，说明重复已经产生了真实故障面。
- **引擎侧判断**：`lib/` 是「构建产物」而非源码（gitignored、`build.mjs` 可重建、`verify-bundle-fresh` 用 sourceSha256 锁 source→bundle 一致性），这个设计合理；风险在构建链是否在发布前强制执行 `build.mjs`——本镜像无法验证（release.yml 引用的 `packages/evolution/scripts/*` 在本镜像不存在，见未覆盖）。`probe()`/`ensureModels()`（`engine.js:95-107`）在当前 host 无调用方，且 `probe` 只看两个 `config.json` 是否存在就报 `models: 'ok'`，而发布包只带 `registry.json`+`pca64/proj.f32`、不带 int8 权重（`package.json files`），一旦未来 doctor 接上 probe 会给出假绿；建议 probe 按 registry 里实际需要的权重文件逐一检查，或直接删掉未用的导出。
- **模型/阈值漂移**：未发现。`tests/engine-substance.spec.ts:18-22` 冻结 stage 顺序、`:30-44` 冻结 `makeConfig({})` 关键默认值（seed/minhash_seed/floor_jitter/rank_local_chain/embed_remote_url/rank_api_model/judge=stub）、`:46-56` 冻结 registry 的 tier 顺序与 floors；`registry.json` sha 与 UPSTREAM 一致（`scripts/build.mjs:19-25` 与 `lib/build-manifest.json` assets 两条记录的 sha 相同）。`engine.js` 的构造只做 `wrapJudgeStage`（把 runner 注入 judge stage、auto→resolved mode、stub2 floors 从 semantic 透传），没有改 judge 提示词/模型名/阈值。真正的「阈值」在 vendor 内部（semantic/rerank/minhash），本审计未逐文件对照上游，见未覆盖。
- **检索 Key**：路径干净，无泄漏。`domain/retrieval-credentials.ts:46-55` 只取两个固定 ref 的值；`index.ts:300` 以 `credentials` 工厂传入 screening；`engine-screen.ts:157` 每次 scan 解析一次，`engine-screen.ts:144` 作为 IPC 字段发送；engine `runWithRunner`（`engine.js:60`）放进 `runPipeline` 的 `state.retrievalCredentials`，不进 `cfg`/report/meta。`tests/engine-remote-key.spec.ts` 断言 header 使用运行时 key。唯一冗余：即使 judge=stub、embedder 走本地，credentials 也会随 IPC 送进子进程（无害，但可只在需要时解析）。

## 未覆盖

- **发布/构建链**：`.github/workflows/release.yml` 引用的 `packages/evolution/scripts/*`（release-job-ledger、assemble-release-evidence、audit-release-tarballs、publish-scoped 等）在本镜像不存在；`scripts/build.mjs`、`verify-package.mjs`、`verify-upstream.mjs` 只静态读，未执行。因此「发布 tarball 里的 engine lib 是否一定由当前源码重建」没有实证，只能列为 P3-7 的边界提示。
- **真实运行**：未跑 `pnpm test`/vitest、未起宿主、未真实发 `merge scan/pair/approve/resume`，所有 P1 都是静态可证的代码路径缺口，不是故障复现；P2 中的性能/僵尸进程影响是推断量级。
- **failure injection**：unit journal 的崩溃恢复（`recovery-coordinator.ts`）只做了代码走查，没有按阶段 kill 的实测；`rollForward` 的 checkpoint 丢失路径（`unit-protocol.ts:550-563`）未验证。
- **vendor 阈值对照**：未逐文件 diff `vendor/skill-merge-pipeline/src` 与上游 tag `merge-engine-upstream-20261021`（只有 UPSTREAM.json 的 sha 清单与测试断言作为间接证据）；semantic/rerank/minhash 的具体阈值/种子只抽读了 registry 与 `engine.js`，未读 vendor 内部实现。
- **evolution-core 语义**：`pairLedger` 的 fence 语义、`readUnitEvidence`/`writeUnitJournal` 的原子性、`HomeAuthority` 与 `liveHomeFence` 的锁序只在调用侧读，没有对照 core 实现；P2-3 的级别依赖这一层。
- **UI/HTTP 面**：`merge-routes.ts`、`surface/merge-view.ts`、`pending-actions.ts`、`read-commands.ts` 只抽读，未系统审；`MERGE_PROMPT_VERSION`/prompt 内容与 round2 提示词质量未评。
- 时间盒 20 分钟，`unit-protocol.ts`（678 行）只精读 commit/rollback/finalize/rollForward，`prepare` 之外的并发窗口、`cancel` 的磁盘残留只做了初判。
