# 06 · 红队复核：0.68.0「一次性到位」是否真的到位

> 复核对象（2026-12-14 16:35 磁盘版，已冻结本次引用的行号）：
> `00-执行摘要.md` sha256:AD69B23B…；`03-迁移执行清单.md` 67E24BE5…；`05-宏观重构设计-平台原生.md` 3027B3E5…；`06-功能与代码迁移矩阵.md` 7F53D7B3…；`07-功能保持与行为不变量.md` 45156E5B…。
> 另读了 `01/02/04`（仍是 0.68 兼容版口径）作为事实源。
> 方法：只读源码（插件 `D:\dsh\dsh-evolution-mirror\packages` 19 个发布包；平台 `_lab\audit3\...\deepseek-harness-dsh-v0.3.0-rc.1`），不预设方案正确；抽查 15 个设计决策逐条对到 `file:line`。未跑真机/模型/浏览器（04 §6 自己声明的未验证项继续有效）。
> 本文件是本次唯一写入。

## 0. 判定

**需局部修订。**

一次性发布的骨架已经成立（`00:9-11`、`03:3-5`、`05:3`、`06:5`），`07` 的 review 行为合同基本与代码一致（抽查通过，见 §2）。但"一次性"目前只是**版本标签**，还不是**设计属性**：三处决定架构成败的分叉仍写成"spike 后定 / 逐步替换 / 若使用 / 明确未完成"，其中两处如果按字面实施，会得到用户明确禁止的双实现（P0-1/P0-2/P0-3）。此外矩阵仍不是功能全集（17 段 vs 31 个 bundle row），数据迁移/回滚仍是表格承诺（P1）。

不是"需重做"：删两版本骨架、保留 RunRegistry/HomeFence/unit-store/provider、07 的行为合同这些主判决都对，且大部分缺陷是"把分叉写成结论"即可关闭。

## 1. 用户点名的 8 个问题，逐条回答

| # | 问题 | 结论 | 证据 | 级别 |
|---|---|---|---|---|
| 1 | 一次性迁移是否真的一次到位，是否仍隐含双阶段/双真相 | **否**。版本已合一（只发 0.68.0），但设计层仍有 4 个未决分叉：PTC 终态、运行状态（RunRegistry/jobs）、review 回执（review_done/structured_output）、客户端传输（exact fetch/Remote）；`03:38` 还允许"明确 0.68.0 未完成"，与发布门 `03:54,68` 直接冲突 | 见 P0-1/P0-2/P0-3 | **P0** |
| 2 | skill 生成后台模式（reviewMode=aux）父前缀缓存、冻结边界、无 child Session、无 parent append 是否保持 | **07 写对了，代码支持**。默认 aux/`inject` 仅兼容、边界在状态事务内冻结、next-event seq 校验、工具体用真实父 Agent 且不传 `log`（平台只在传 `log` 时才写父 Session 事件） | `07:5-27`；`packages/evolution-review/src/index.ts:109-115,178,847-852,884`；`review-executor.ts:25-78`；`review-tool-channel.ts:24,51-56`；平台 `packages/core/tools/src/registry.ts:72-81`、`batch.ts:244,253` | 保持 |
| 3 | 阈值触发/清零/总结开始节点是否与现有代码一致 | **基本一致**（10/10/20、substantive 3/200/500、活动加权、`resetOnFire=false`、completed turn 才 deferred、不 mid-task、completion 每会话一次、notice 结清重启窗口），但 `07` 有两处顺序/措辞需按代码校准 | `07:34-78`；`packages/evolution-core/src/constants.ts:124-136`、`signals.ts:212-247`；`evolution-review/src/index.ts:838-940,1439-1441` | 基本保持（P2 精度） |
| 4 | 保留 RunRegistry 又引入 jobs/sessionPanelActivities 是否形成两套事实 | **是（若按 05 字面）**。jobs 不是只读视图：它把 `job/registered`/`job/settled` 写进 owner Session 日志，且要求 owner 是 live Agent；`ui-jobs` 只渲染 `ctx.jobs`。这同时制造第二份运行事实、给父 Session 加事件，并与"面板发起无 live Agent"（`06:71`）冲突 | 平台 `packages/jobs/jobs-local/src/index.ts:372-386,465-474`；`packages/client/ui-jobs/README.md:52`；`05:143-144,163,197,254`；`06:90-91` | **P0** |
| 5 | 保留 exact fetch 又计划 Remote 是否两套传输 | **是（文档层）**。0.3 的 host `connection` 服务仍在，exact fetch 不需迁移；Remote 是可选项，不是平台强制。方案同时写"一次切换"（`03:43`）和"逐步替换/暂留/若"（`05:69,164,216,225,242`、`06:68,69,113,134,135,199`），等于保留两条候选终态 | 平台 `packages/client/connection/src/rpc-host.ts:58,78,109`；插件 `packages/evolution-platform/src/connection.ts:9-27`；`05:69` vs `03:43` | **P0** |
| 6 | 17 项功能矩阵是否漏掉 threat/policy/skillUsage/migration/命令解析/活动反馈 | **漏的是粒度和归属，不是词**：policy 控制面、skillUsage、maintenance_probe、authority 没有独立行；activity/feedback/replay/learning-graph/threat 五合一；migration 只有"按 05 §6.1"；命令解析验收没有子命令/别名/i18n 断言。且 `01:41-45` 把家族服务 `memory`/`skillUsage` 误记为平台服务（平台树 0 命中） | `packages/scripts/bundle-rows.json`（31 行）；`06:95-104,110-115,117-126`；`01:43-45`；`04:49`；`packages/evolution-memory/src/index.ts:76,95`；`packages/evolution-skill-discovery/src/usage/index.ts:67,88` | **P1** |
| 7 | 数据迁移/回滚/测试/门禁是否只是口号 | **是**。`05:205-218` 承诺的逐域迁移、只读窗口、home 备份在代码里不存在；unit-store 只有全局 `SCHEMA_VERSION=1`，无逐域版本/迁移 runner/只读窗口；`03:60` 的"迁移/回滚实测"没有设计也没有夹具。而且本次平台 API 迁移未必改变数据归属，这一节可能整体多余 | `packages/evolution-core/src/store/store-kernel.ts:37,107,147`；`store/types.ts:13-30`；`state/migrate.ts:1-7`；`03:49,60,67`；`05:211,216,218,257` | **P1** |
| 8 | 是否有"用平台能力替代后更复杂"的决策 | **有，且都没给收益/成本判定**：Typert Remote 全量替换、`sessionPanelActivities`+`ui-jobs` 展示家族 run、`cordisInspect`+生成事实两套诊断源、configForms 部分接管 params（保留只读命令=双设置面）、core 内部拆三块再决定 | `05:69,74-81,129,163-164,176-178,203,225-227,242`；`06:46-47,123,134-135,167-168` | **P2** |

## 2. 抽查的设计决策（源码核对，15 条）

| # | 方案断言 | 源码 | 判定 |
|---|---|---|---|
| D1 | 只发 0.68.0，内部 S1–S6 不是多版本（`00:9-11`；`03:3-5`；`05:3`；`06:5`） | 文档已改；但 `03:38` 留"未完成"，`05:69` 留"逐步替换"，`06:79` 留"spike" | 骨架对，**残留未决** |
| D2 | reviewMode 默认 aux；aux=父前缀、无 child Session、无 parent append（`07:5-27`；`05:53,134`） | `evolution-review/src/index.ts:109-115,178,355`；`review-executor.ts:25-78`；`review-tool-channel.ts:24`；`delivery.ts:12-19`（inject 兼容理由）；平台 `tools` 仅在 `log` 存在时写 `tool/call|tool/result`（`core/tools/src/registry.ts:72-81`、`batch.ts:244,253`），家族原生 review 通道不传 `log`（`review-tool-channel.ts:54`） | **正确** |
| D3 | 冻结边界在捕获计数的同一事务内，`session.seq !== seq` 拒绝（`07:13`；`05:134`） | `review-executor.ts:28,65-78`；`evolution-review/src/index.ts:814-818,847-852,884,1256-1263` | **正确** |
| D4 | 阈值/加权/清零/总结节点（`07:34-78`） | `constants.ts:124-136`；`signals.ts:218,220-247`；`review/index.ts:838-940,1439-1441`；`debt-book.ts:38,132-138` | **正确**（两处精度见 P1-4） |
| D5 | `plugins.detail.section` 仍存在、React 19（`00:16,20`；`05:34,161`） | 平台 `packages/client/ui-plugin-manager/src/client/index.ts:156`；`ui-react/package.json:46-47`（react/react-dom ^19.3.1）；家族 4 个 client 包仍 `react ^18.2.0`/`@types/react ~18.3.1`（`evolution-ui/package.json:46,56` 等） | **正确** |
| D6 | Session type-only、`sessions.create` 删除、`readEvents` 异步；`requestHeader/deriveMessages/toolHistory` 仍在（`07:101` 引用） | 平台 `packages/core/session/src/index.ts:24`（export type）；`session.ts:99`（readEvents Promise）、`:189,203,222-223`（requestHeader/toolHistory/deriveMessages）；`session.ts:84-90` 的 `snapshotEvents` 已 deprecated；`session-store/src/index.ts:211,257`（private ctor） | **正确**，但 `07:101` 推荐 `snapshotEvents` 是 deprecated 面，应删 |
| D7 | tools 单参、`when`/`resolve` 删除、`restrict` 需 scoped、`guard` 只减少许可（`05:25`） | 平台 `core/tools/src/index.ts:168`（register 单参）、`:273-276`（restrict 需 scoped）、`:556`（execute）、`:583`（guard）；`review-ptc-channel.ts:34,77,174-179,209-212` 仍依赖 `resolve`/`when` | 平台事实正确；**PTC 通道必须重写** |
| D8 | 子代理 `startActivation` 不返回 child Agent/Context；spawn 可带 preset、fork 不可（`05:26,136,170`） | 平台 `packages/subagent/subagent/src/types.ts:37-74`（Activation 只有 childId/result/dispose 等）；`index.ts:260-281,659`（provider 能力校验） | **正确** |
| D9 | PTC 用 `ctx.ptcRuntime.run({program, bindings, ...})` 替换伪 child（`05:135`；`06:79-80`） | 服务存在（平台 `ptc-runtime/src/index.ts:44-47,95-181`；base bundle 已装 `ptc-runtime-node`、`tool-registry-ptc`：`packages/bundle/base/cordis.patch.yml:428-429,548-549`）；但 API 是 `resolve(request)`→`run(spec)`（`index.ts:174-181`，`types.ts:117-123`），`run` 不收 `program` 原始请求；且方案没写 review 工具如何变成 PTC bindings、失败 kind（`types.ts:149-181`）如何映射为 review 状态 | **可行但欠设计**；`03:38` 还允许"未完成"→**P0** |
| D10 | `structured_output` 可替代/补充 `review_done`/`review_wait`（`05:137`；`06:79-80`；`07:84`） | `structured_output` 是 **subagent child** 的工具：`packages/subagent/subagent/src/structured.ts:2,19-20,57-77`（child-scoped tool + activation `outputSchema` 能力，`types.ts:140-144`）。aux review 不经过 subagent，直接用 `llm.stream` + 自己的 `review_done/review_wait` 工具（`review-executor.ts:101-118`）；把 structured_output 写进 aux 回执是把不存在的通道当选项 | **错误**（对 aux 不适用）→**P0** |
| D11 | PTC review 的 allowlist 由 dynamic restricted preset 保证（`05:135`；`06:78`；`07:84,102`） | review PTC 用硬编码 `AUX_TOOL_ALLOW` + `filterToolSet`（`evolution-review/src/index.ts:1218-1219`；`review-ptc-channel.ts:40-53,211-213`），无 `agentPresets` 调用；dynamic restricted preset 在 subagent 通道（`evolution-core/src/subagent/kernel.ts:66-70,107-112`，maintenance/merge/governance） | **错误**（归属写反）→**P1** |
| D12 | 平台服务清单 26 个全部在 0.3 存在（`01:43-45`；`04:49`） | 平台 0.3 树 grep `skillUsage`、`memory` 均 **0 命中**；两者是家族服务（`evolution-skill-discovery/src/usage/index.ts:67,88` `super(ctx,'skillUsage')`；`evolution-memory/src/index.ts:76,95` `super(ctx,'memory')`）。C3 生成表把它们标 `kind:'platform', required:true`（`packages/evolution-core/src/capability-services.generated.ts:40,47`），生成器只按名字前缀分类（`packages/scripts/gen-doctor-capabilities.mjs:41`） | **错误**（事实源）→**P1** |
| D13 | SkillProvider rank 390 shadow 平台 filesystem 400；同步 invalidate（`05:96-98`；`06:12`；`07:86`；验收 `05:251`） | 平台 skill 注册表是分层的："nearest layer's entry wins a duplicate name outright, and the rank order decides duplicates only within one layer"（`packages/skill/skill/src/index.ts:366-374,411-449`）；web-app 禁 host `skill-filesystem`、由 preset 自挂（`packages/bundle/web-app/cordis.patch.yml:637-650`；`presets/cordis.patch.yml:123-127`）；家族 catalog 行在 profile root（global 层，`packages/evolution-all/cordis.patch.yml:79-92`，其注释已写明 include/exclude 对 preset 会话无效）。另：0.2.2-rc.5 的 skill 包已有同样的分层语义（old tree `packages/skill/skill/src/index.ts:351-352`），这不是 0.3 的新破坏 | **论据只在同层成立**；`05:251` 的"rank shadow 生效"在 preset 会话不成立→**P1** |
| D14 | unit-store 16 域、`SCHEMA_VERSION` bump、逐域迁移/只读窗口（`05:211`；`06:37,179`） | 16 域正确（`packages/evolution-core/src/store/types.ts:13-30`）；但只有全局 `SCHEMA_VERSION = 1`，head/commit 不符直接抛 `StoreCorruptError`（`store-kernel.ts:37,107,147`），没有逐域版本位、没有迁移 runner、没有只读窗口；现存迁移只有旧三表→文件/域（`state/migrate.ts:1-7`） | **域数对，机制不存在**→**P1** |
| D15 | `api-remotes` 是闭集，第三方不能改；exact fetch 暂留、Remote spike 后替换（`05:33,164`；`06:134`） | 平台 api-remotes 装配确是固定 import（`packages/api/remotes/src/index.ts:1-46`）；但客户端插件可 `ctx.remote.$mount()` 自挂自己的生成贡献（`packages/api/gateway/README.md:58`；生成链 `packages/typert/generator/README.md:32-44`）。0.3 的 host `connection` 服务仍在（`packages/client/connection/src/rpc-host.ts:58,78,109`），exact fetch 不需要迁移 | **闭集/自挂都成立；替换是选择不是强制**→**P0**（两条终态未定） |

## 3. P0（不关闭不能开工；发布门/一次性决定会被违反）

### P0-1 一次性发布仍允许"未完成"，且 PTC 终态三处三说

- `03` 定义唯一发布门："全部通过才 tag/publish"（`03:52-54`），任何一项失败"修到全过再发"（`03:68`）；`07:115-119` 同义。但同一份 `03` 的 S3 写 PTC-only 伪 child "改为可用的平台 PTC seam，**或明确 0.68.0 未完成**（不能静默降级）"（`03:38`）。一次性发布里"明确未完成"不是可接受终态。
- 三份文档对同一条路径给了三种终态：`05:135` 说删除伪 child、用 `ctx.ptcRuntime.run(...)` 替换；`06:80` 说 `review-ptc-channel` 删除伪 child 直接调 ptcRuntime；`07:84` 的"当前行为"列仍写"仅 PTC-only 分支创建伪 child"，与该文件 `07:19` 不变量 4"不创建伪 Agent/Session"直接冲突。
- 这是实质缺口，不是措辞：伪 child 存在的目的是让 PTC 的 `tool/ptc-dispatch*` 帧不写父 Session、并提供 scoped context 选 executor（`packages/evolution-platform/src/review-child.ts:4-12,82-124`）；平台 `ptcRuntime` 的请求只有 program/bindings/cwd/timeout/signal，**没有 agent/session**（`packages/ptc-runtime/ptc-runtime/src/types.ts:79-123`）。删除伪 child 后，review 工具必须变成 PTC binding 函数，并处理 `PtcRunResult.error` 的 `timeout/abort/sandbox-unavailable/exception/...` 分支（`types.ts:149-181`）——05/06 都没写。
- 同时 `03:11` 仍把"review 子路径"列为要重写的 Session 迁移项（暗含保留伪 child），与 `05:135` 的删除冲突；`06:77` 还把 `review-child.ts` 归到 `evolution-review`（实际在 `evolution-platform`）。
- **要求**：选唯一终态并四处同文——推荐"PTC-only 用 `ctx.ptcRuntime` + review 工具作为 bindings，不建 child Session；主 review 通道不变"；删 `03:38` 的"或未完成"；把 binding/错误映射/sandbox/cwd 写进 06；`07:19/84` 对齐。

### P0-2 客户端传输仍双轨：exact fetch 与 Typert Remote 同时被写成终态

- `03:43` 与 `05:242` 说"一次切换，不并行两套"；但 `05:69` 说"Remote 在 spike 通过后**逐步替换** exact routes"，`05:164` "通过前继续用 exact … 不删传输层"，`05:203` "Remote 可选"，`05:216` "保留旧路由直到 spike 通过"，`05:225` "**逐步替换**；二进制/流保留 exact fetch"；`06:68` "Typert Remote 仅在 spike 后；exact fetch 暂留"，`06:69` "UI 数据契约逐步迁移"，`06:113` "（若 Typert spike 通过再迁）"，`06:134-135,199` 同。
- 代码事实：0.3 的 host `connection` 服务仍在（`packages/client/connection/src/rpc-host.ts:58,78,109`，`get fetch()` 在 `:109`），家族 `connectionPort` 用的 `connection.fetch.register` 在 0.3 仍然存在（`packages/evolution-platform/src/connection.ts:9-27`）。所以 exact fetch 不需要迁移；Remote 是可选架构，且需要 typert 生成链、codecs、remote access、客户端 `$mount`（`packages/api/gateway/README.md:58`；`packages/typert/generator/README.md:32-44`）。
- 一次性方案必须二选一（推荐本版 exact fetch 为终态、删掉 Remote 迁移项及验收；若选 Remote，则客户端数据契约一次切完，含 `evolution-client-kit` 的 `generated/route-client|fallbacks|states|routes|contracts` 删除，而不是"逐步"）。所有"spike/逐步/暂留/若"要么写进"不做清单"，要么删。
- 附带：`05:44` "client-kit 传输层与 Typert/Connection 重复（但删除前要 spike）"同样是未决项。

### P0-3 运行状态双事实：保留 RunRegistry 又用 jobs/ui-jobs 展示，且 `ui-jobs` 不可作为家族 run 的视图

- `05:163` 要求"运行中工作用 `sessionPanelActivities` + `ui-jobs` 展示；不要自建第二套运行中名单"；`05:143-144` 保留"若引入 jobs 镜像"；`05:197,254` 保留"jobs 只做 live view（若用）"。但：
  - 平台 jobs 不是只读视图：有 live owner 的 job 会把 `job/registered`、`job/settled` 追加进 **owner Session 日志**（`packages/jobs/jobs-local/src/index.ts:465-474`），owner 必须是 live Agent（`:372-386`）；
  - `ui-jobs` 只渲染 `ctx.jobs` 的 JobView（`packages/client/ui-jobs/README.md:52`：All data arrives through `ctx.jobs`），看不到 RunRegistry 的 `runs.json` 行；
  - `06:71` 明确要求 merge "面板发起无 live Agent 场景"仍可用，这类 run 根本不满足 jobs 的 live-owner 前提；`07:88` 也把它写成不变量。
- 于是按 05 字面只有两种结局：要么给同一 run 造两份事实（runs.json + Session 里的 job 事件；后者还破坏"后台 review 不 append 父 Session"的同类边界），要么 `ui-jobs` 显示不出家族 run、被迫再写一套"运行中名单"（`03:74`/`07:94` 禁止）。
- **要求**：删 `05:163` 的 `ui-jobs`、删 `05:143-144` 的 jobs 镜像与 `05:254` 的"若使用"；在 05/06/07 写死"RunRegistry 是唯一运行事实"；运行中展示改为 `sessionPanelActivities` + 家族 host 数据源（该服务是通用中间件：`packages/client/ui-session-panel/src/client/activities.ts:164-...`、`client/index.ts:78` 提供，client plugin 用 `ctx.inject` 注册），或本版干脆保留现有面板作为唯一展示。

## 4. P1（同批补齐，否则功能受损或验收必红）

### P1-1 `01` 的平台服务事实错误：`memory`/`skillUsage` 是家族服务，`04` 的"26 个平台服务全部存在"随之失效

- `01:41-45` 说"39 探针，扣除 13 个家族服务后 26 个平台服务…这 26 个名字在 0.3 全部仍存在"；`04:49` 同义。实际：
  - 平台 0.3 全树 grep `skillUsage` 与 `memory` 均 0 命中；
  - 两者由家族提供：`evolution-skill-discovery/src/usage/index.ts:67,88`（`SkillUsageRegistry extends Service`，`super(ctx,'skillUsage')`）、`evolution-memory/src/index.ts:76,95`（`MemoryRegistry`，`super(ctx,'memory')`）；
  - C3 生成表把两者标 `kind:'platform', required:true`（`capability-services.generated.ts:40,47`），根因是生成器按名字前缀分类（`gen-doctor-capabilities.mjs:41`：`probe.service.startsWith('evolution') ? 'family' : 'platform'`）。
- 后果：`05:185`/`07:92` 虽然把 skillUsage 归给 skills/activity，但事实源、doctor、迁移矩阵仍可能把它当平台能力；`05` 的"平台接管"边界判断因此不可信。
- **要求**：修 `01:41-45`/`04:49`；修生成器分类与 C3 两行（memory/skillUsage 为 family）；S5 重新生成 capability-graph/服务表时把"平台/家族"作为一列显式校验，而不是名字前缀。

### P1-2 17 段矩阵不是功能全集：缺 policy 控制面、skillUsage、maintenance_probe、authority 等独立行

- `packages/scripts/bundle-rows.json` 声明 **31 个 bundle row**（`evolution-activity/approval/authority/commands/core-runtime/curator/feedback/io/io-node/learning-graph/maintenance-tools/merge/merge-ui/platform/policy/replay/review/skill-catalog/skill-discovery/skill-health/state/state-domain/state-storage/state-store/threat/ui/memory/memory-files/skill-usage/tool-memory/tool-skill-manage`），06 只有 17 段，且：
  - §9 一行合并 activity/feedback/replay/learning-graph/threat（`06:99-104`），只有"不删"列表，没有每项 owner/接口/验收；
  - §8 的 maintenance 行（`06:88-93`）没有 `maintenance_probe` 这个**模型可见工具**（`packages/evolution-maintenance/src/tools.ts:2,66-67`；bundle row `evolution-maintenance-tools`）；
  - policy 只出现在 `06:103` 的"不删"和 `06:112` 的 approval policy；家族 `evolutionPolicy` 控制面（`packages/evolution-core/src/policy.ts:137-153` 的 `tools.guard`；`review/index.ts:323-371` 的 user>policy>row 解析）没有矩阵行；`approval.overrideOf/setPolicy` 是平台**审批策略**（`packages/interaction/user-approval/src/index.ts:212,280`），不是家族 policy，方案把两个 policy 写在同一段（`05:150`；`06:112`）有混淆风险；
  - skillUsage 只在 `06:103` 一笔带过（家族服务见 P1-1）；authority（mutation lease/fence）在 06/07 无独立行，但它是 bundle row 且是并发语义的根。
- `06:71` 的合并验收（面板发起无 live Agent）与 P0-3 的 jobs 目标冲突，也需要在同一轮改掉。
- **要求**：06 改为按 31 个 bundle row 的全集（每行：0.3 接口/条件、代码 owner、迁移动作、保留或删除、验收断言）；07 的不变量行与 06 行一一对应；policy 行明确区分 `evolutionPolicy`（家族控制面）与平台 approval policy。

### P1-3 数据迁移/回滚仍是口号，且可能整体多余

- `05:205-218` 承诺"逐域迁移函数；旧域保留只读窗口；迁移失败不切 head；回滚恢复 home 备份"；`03:49,60,67` 把数据门挂到它。代码事实：unit-store 只有全局 `SCHEMA_VERSION=1`（`store-kernel.ts:37,107,147`），16 域只是字符串表（`store/types.ts:13-30`），没有逐域版本、迁移 runner、只读窗口；现存唯一迁移是旧三表→文件 StateStore（`state/migrate.ts:1-7`）；家族没有通用 home 备份/回滚命令。`05:257` 把"双进程 home 语义有结论"当验收项，但文档没有定义"结论"是什么。
- 更关键：本次是**平台 API 迁移**，不一定改数据归属。若 0.68.0 不新增/合并 store 域、不改 projection 归属，就不需要 05 §6.1 的整张迁移表；现在写成"全部迁移"会引入不必要的数据操作与发布门。
- **要求**：先明确 0.68.0 是否真的改数据介质/域/归属；若否，删 `05:205-218` 与 `03:49,60` 的数据门，只留"不删旧介质"；若是，逐域写清 version 位、读写窗口、失败路径、备份/恢复命令与夹具，并把 `05:257` 的"结论"改成可判定的断言。

### P1-4 Review/PTC 文档内部矛盾与精度

- `07:19`（不创建伪 Agent/Session）与 `07:84`（保留伪 child）同文矛盾；`06:77` 把 `review-child.ts` 归到 `evolution-review`（实际 `evolution-platform`）；`06:79` 写"`subagents` 只用于真实 child 的 **aux**/maintenance"——aux 是 reviewMode 名，若按字面就是用子 Agent 跑 aux，直接违反 `07:19` 与 `05:15`。这行必须改成"真实 child 只用于 maintenance/merge authoring，不用于 aux review"。
- `07:101` 把 `snapshotEvents` 列为可用路径，但它在 0.3 已标 deprecated（`packages/core/session/src/session.ts:84-90`）；一次性方案不应依赖 deprecated 面，删掉该选项，用 `readEvents` 异步或对应读模型。
- `07` 的代码顺序有两处精度问题：`07:59` 说"同一事务内 advance、OR 合并 pendingDebt、冻结 boundary"适用于所有 turn；实际只在 `completed && aux` 时合并/清零/冻结（`review/index.ts:878-889`）。`07:46` 说"计数在消费点（deferred review 交付/注入）同一事务里清零"；实际清零发生在捕获边界的同一事务（`review/index.ts:881-883`），debt 的消费在 review 结算（`index.ts:1396-1403`）。按现在的句子重写实现会把清零点挪错。
- `07:27` 的验收"父 Session 事件数在 review 前后不变"需要限定窗口：review 结果通知本身是父会话可见的 `notice` 消息（`review/index.ts:1045-1059`，`review-notice.ts:22-41`），默认 `reviewNotice=true`；把通知也算进"前后不变"会误判。
- `03:11` 与 `05:135` 的冲突见 P0-1。
- **PTC/review 的 allowlist 归属写反了**：`05:135` "PTC 的 allowlist 由现有 dynamic restricted preset（父 preset document + allow 克隆）保证"、`06:78` "dynamic restricted preset 已用于 allowlist"、`07:84` "dynamic restricted preset 管 allowlist"、`07:102` 同义。代码相反：review PTC 的允许集是硬编码 `AUX_TOOL_ALLOW`（`packages/evolution-review/src/index.ts:1218-1219`：skill_manage/memory/skill/skill_search/read/glob/grep）+ `filterToolSet`（`review-ptc-channel.ts:40-53,211-213`），**没有任何 agentPresets 调用**；dynamic restricted preset 的真实使用方是 subagent 通道（maintenance/merge/governance：`packages/evolution-core/src/subagent/kernel.ts:66-70,107-112`，`provider:'spawn'` + `agentPreset`）。按现文改会把 review 允许集接到一个不存在的 preset 链上，同时删掉真正有效的硬编码过滤。

### P1-5 发布门缺"契约对 0.3 编译"的常态门；04 的一次性 tsconfig 证据不能复用

- `03:61` 的门列表是"family full + local/ci-static/ci-release + mutation/traceability + 真实宿主 + registry fresh profile"，但没有把"用 0.3 发布包 `.d.ts` 编译全部 19 包"作为常态门。`04:53-69` 只是临时 tsconfig 的一次性编译证据（还依赖手工平台映射），不能防止后续提交重新引入旧形状。
- **要求**：把契约编译（平台 `.d.ts` 边、19 包）加进发布门/CI；`test-support` 的假平台 DTO 在 0.3 迁移后不允许继续充当契约测试（06 §17 已写方向，但门里没有对应项）。

## 5. P2（口径/复杂度；不改会误导实现或复核）

1. **`05:135` 的 `ctx.ptcRuntime.run({program, bindings, ...})` 形状错**：正确是 `resolve(request)` 后再 `run(spec)`，`run never supplies a missing directory or deadline`（`packages/ptc-runtime/ptc-runtime/src/index.ts:174-181`；`types.ts:117-123`）。
2. **`05:96` "平台 filesystem 是 400" 不准确**：平台按 source 发 100/200/300/400/500/600，400 只是 user-dsh 根（`packages/skill/skill-filesystem/src/index.ts:59-70`）；`05:94` "没有同步 invalidate"也应写成"平台是 watcher（默认 200ms stability 窗口）触发，不是 in-band 同步"（`skill-filesystem/src/index.ts:72,113-117`）。
3. **SkillProvider 的 rank shadow 验收**（`05:251`、`07:86`）应按层限定：preset 层比 global 层近，rank 不跨层；要么把家族 catalog 行也挂进 preset 层（装配改动），要么把验收改成"同一层内生效 + 同步 invalidate/写后刷新"（P1-1 的规则仍成立）。这不是 0.3 新增问题（0.2.2 同样分层），但方案把它写成无条件事实，且家族 bundle 注释已写明 preset 会话无效（`packages/evolution-all/cordis.patch.yml:79-88`）。
4. **"平台替代后更复杂"的决策没有收益/成本句**：Typert Remote 全量替换（生成链/codecs/access/双 face，`05:69,164,225,242`）、`sessionPanelActivities`+`ui-jobs`（P0-3）、`cordisInspect`+生成事实两套诊断源（`05:176-178`；`06:167-168`）、configForms 部分接管 params 但保留只读命令（`05:129,227`）、core 内部拆三块再决定（`05:81`，实际 core src 169 文件/32,648 行）。一次性方案里这些要么明确做、要么进"不做清单"，不能留"由 DCR 决定/逐步/窗口期"。
5. **`05:74,79,81` 把结构决策推给后续 DCR**：`evolution-platform` 是否改名 `evolution-runtime`（"不改变包名也可"）、client-kit 并入还是保留、core 是否物理拆包——一次性方案应直接给目标；否则验收无法判定结构是否完成。
6. **参数名/计数漂移**：`00:32` 写 `completionMinToolCalls`，实际 registry id 是 `skillReviewCompletionMinToolCalls`（`packages/evolution-core/src/params.ts:174`；`constants.ts:133`）；`03:22` 写"26 个 evolution* entry"与 `05:249` 的"不写固定总数"矛盾；`06:88` 的 maintenance 行数/包数需按实测刷。
7. **`07:1.2` 自称 inject"不再声称 debug-only"，`07:19` 又写"兼容/调试模式"**：同一文件两种口径，按 `delivery.ts:12-19` 统一为"兼容回退"。
8. **`01/04` 仍按旧口径写"0.68.0 可评估/兼容发布"**（`01:37`、`04` 的标题与结论），与 00/03 的一次性口径不一致；建议把 01/04 的版本词统一为"0.68.0 一次性迁移"。

## 6. Leader 应改的条目（按优先级，逐条可落笔）

1. **P0-1**：删 `03:38` 的"或明确 0.68.0 未完成"；`05:135`/`06:79-80`/`07:84`/`07:19` 四处统一 PTC 终态，并补 `ctx.ptcRuntime` 的 bindings/错误映射/sandbox/cwd 设计；`03:11` 的"review 子路径"改成与终态一致（若删伪 child 就删这条重写项）；修 `06:77` 的包路径。
2. **P0-2**：删 `05:44,69,164,203,216,225,242`、`06:68,69,113,134,135,199` 的"spike/逐步/暂留/若"；本版定终态（推荐 exact fetch 为终态 → 删 Remote 迁移与验收；或 Remote 全量 → 删 exact fetch 与"流保留例外"）。
3. **P0-3**：删 `05:163` 的 `ui-jobs`、`05:143-144` 的 jobs 镜像、`05:197,254` 的"若使用"；05/06/07 写死"RunRegistry 唯一运行事实"；`06:71` 的"无 live Agent"保留并在 06/07 增加对应断言；运行中 UI 用 `sessionPanelActivities` + 家族 host 数据源（或保留现有面板）。
4. **P0-3 连带**：把 `03:74`/`07:94`/"无第二套运行状态"落实为 06 的可审计条目（不能只写方向）。
5. **P1-1**：修 `01:41-45`、`04:49`；修 `gen-doctor-capabilities.mjs:41` 的分类与 `capability-services.generated.ts:40,47`；S5 重新生成并把 family/platform 作为显式列。
6. **P1-2**：06 按 `packages/scripts/bundle-rows.json` 的 31 行重写（每行四件套）；补 `evolution-policy`/`evolution-authority`/`evolution-threat`/`evolution-feedback`/`evolution-learning-graph`/`evolution-replay`/`skill-usage`/`evolution-maintenance-tools`/`evolution-state*`/`memory-files`；policy 行区分家族 control plane 与平台 approval policy。
7. **P1-3**：先回答"0.68.0 是否改数据归属"；不需要就删 `05:205-218`、`03:49,60` 的数据门；需要就逐域写 version/读写窗口/失败路径/备份恢复命令/夹具，并把 `05:257` 改成可判定断言。
8. **P1-4**：`06:79` 改成"真实 child 只用于 maintenance/merge authoring"；`05:135`/`06:78`/`07:84,102` 把 PTC allowlist 从 dynamic restricted preset 改为"硬编码 `AUX_TOOL_ALLOW` + 显式过滤（迁移后保留该语义）"；`07:101` 删 `snapshotEvents`；`07:59/46` 按 `review/index.ts:878-889,1396-1403` 校准顺序；`07:27` 限定验收窗口（结果通知另算）；`07:19/84` 对齐。
9. **P1-5**：把"平台 `.d.ts` 契约编译 19 包"加入 `03:61` 门与 CI；`test-support` 假平台 DTO 加删除/替换验收。
10. **P2**：`05:135` API 形状、`05:96/94` rank/invalidate 措辞、`05:251`/`07:86` 按层限定、`05:74-81` 结构终态或不做声明、`05:129/227` 双设置面、`00:32` 参数 id、`03:22` 不写固定数、`06:77/88` 路径与行数、`01/04` 版本词。

## 7. 覆盖与未验证

- **读全**：`00/01/02/03/04/05/06/07` 全文（16:35 版）；插件侧 `evolution-review`（index/executor/delivery/tool-channel/ptc-channel/debt-book）、`evolution-platform`（review-child/connection/tools/contract）、`evolution-core`（store/state/signals/constants/policy/run-registry）、`evolution-all` bundle patch、`evolution-memory`、`evolution-skill-discovery`（catalog/usage）、`evolution-maintenance`（probe/tools）、`evolution-scripts`（bundle-rows/gen-doctor-capabilities）。
- **平台侧**：`core/session`（index/session/store/session-store）、`core/tools`（index/registry/batch）、`core/agent`（create/AgentFactory）、`core/session-data`、`core/skill`（skill/skill-filesystem）、`jobs`（jobs/jobs-local/tool-jobs）、`subagent`（index/types/structured）、`ptc-runtime`、`api/gateway` 文档、`typert/generator` 文档、`client/connection`、`bundle/base|web-app|headless` 的 cordis patch、`client/ui-plugin-manager`、`client/ui-react`、`bundle-rows`/`bundle/web-app/presets`。
- **未验证/未做**：真实宿主安装/启动、真实模型 turn 序列与 cache 读数、浏览器 React19、PTC 真机、数据迁移演练。`04:112-121` 的未验证声明继续适用；本报告所有"应改"都以源码可判定的部分为准。
- **只读声明**：本次未修改任何既有方案文档、代码、配置或 tag；新增仅本文件 `review/06-red-team-one-shot.md`。
