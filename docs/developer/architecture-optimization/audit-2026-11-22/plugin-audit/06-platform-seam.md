# 06 · 插件包 × 平台接缝审计

审计对象：`D:\dsh\dsh-evolution-mirror\packages`（`evolution-*`、`memory`、`tool-skill-manage`、`test-support` 等全量插件包）。
权威面：`D:\dsh\harness-rc5\packages`（平台源码）+ 其 `AGENTS.md`/`packages/AGENTS.md`/`packages/client/AGENTS.md`。
方式：只读。源码逐点核对 + 平台实现/测试对照；未改任何代码，未跑宿主（读数见「未覆盖」）。
注意：rc5 树内 `packages/evolution/**` 是 vendored 旧家族包，**不是**平台面，本文一律不当作平台依据。

## 摘要

接缝主路径是健康的：IO 注册表、mutation authority/fence、state provider、`connection.fetch` 路由、ui-slots、settings、credentials 都走平台公开面，且家族自带 `PLATFORM_SERVICE_PROBES`（`evolution-core/src/platform-services.ts:20-58`，实测 37 条）把 `ctx.get` 探测点集中登记，doctor 据此判断降级——这比多数第三方插件规范。

本轮 8 条：**P0 = 0**，**P1 = 1**，**P2 = 4**，**P3 = 3**。最严重的一条是 IO 接缝上「两个 provider 同时声明 `default: true`」+ 家族自有第二套原子写（`.bak`），使全家族持久 IO 的后端在无声中可被行序/HMR/平台 `fs` 缺失替换。

明确排除（核过、不成立）：未发现第二套跨进程锁（`withFileLock` 全部经 `evolution-platform/values/fs` 转发）；未发现插件自有 secret（检索 Key 走平台 credentials 端口，见「更优用法」）；未发现越界读平台内部实现；事件声明的 `@mode` 在本轮抽样内完整。

## 发现

### P1

#### P1-1 · IO 接缝：两个 provider 同挂并都声明 `default: true`，且家族自带第二套原子写

- **位置**：`packages/evolution-core/src/io-node.ts:41`、`packages/evolution-core/src/io-platform.ts:206`、`packages/evolution-all/cordis.patch.yml:36-42`、`packages/evolution-core/src/io.ts:8`、`packages/evolution-core/src/io.ts:634-742`。
- **平台依据**：平台 `dsh-atomic-write` 的 `writeFileAtomic` 是唯一原子写原语（同目录临时文件 + rename，读侧不取锁；`withFileLock` 只用于 RMW 循环）；平台 `AGENTS.md`「Registrations are effects」「Give shared state an owner」。`evolution-io` 是家族自有服务（`io-registry.ts`），其 provider 应只有一个默认 owner。
- **证据**：
  - `cordis.patch.yml:39-42` 同批挂载 `evolution-io-node` 与 `evolution-io-platform` 两行；
  - 两处注册均为默认：`io-node.ts:41 ctx.effect(() => ctx.evolutionIo.registerProvider(provider, { default: true }), …)`、`io-platform.ts:206` 同形；patch.yml:36 注释却写「IO seam: one registry, one node:fs provider」——注释与装配行自相矛盾；
  - node provider 用 raw `node:fs`（`io.ts:8` 直接 import `copyFileSync/existsSync/renameSync/rmSync/statSync/writeFileSync`），并自建 `.bak` 世代 + 崩溃恢复（`io.ts:634-742`：staged temps → rename → `.bak` 刷新）；这套语义与平台 `writeFileAtomic` 并列存在。
  - 平台 provider 走平台 `ctx.fs`（`io-platform.ts:197 export const inject = ['evolutionIo','fs']`，`io-platform.ts:206` 传入 `fs`）。
- **影响**：默认 provider 落在「行序 / HMR 卸载顺序 / `fs` 服务是否存在」上。任一变化会让全家族持久 IO（state、journal、snapshot、run-meta）**静默**从平台 `ctx.fs`（带 observation/version CAS 与平台原子写）切换到 raw `node:fs`，或在两者间来回；且 node 路径在 skill 目录旁持续产出 `.bak`，与平台「读侧不取锁、写侧原子替换」的模型并存两套崩溃恢复语义。触发条件：HMR 重挂任一 IO 行、或平台 `fs` 服务缺失的组装（headless/自定义 profile）。
- **建议**：`io-platform` 独占 `default: true`；`io-node` 去掉 default（或整行改为测试 double，不进发布 bundle）；`io.ts` 的 `atomicWriteFiles` 改为委托平台 `writeFileAtomic`，`.bak` 只保留给 v1→v2 迁移的**读**路径（恢复用），不再作为写路径的常驻世代。
- **置信度**：高（装配行与两处 `{default:true}` 是静态可读事实）。

### P2

#### P2-1 · 同一缺失前置两种策略：静默降级与 load 期抛错并存；平台错误被二次包装

- **位置**：`packages/evolution-core/src/http-routes.ts:120-125`（`hostSurface` → `{ available:false, code:'E-325' }`）对 `:144-167`（`registerHostRoutes` → `throw new Error('host routes require a context that owns inject()')` / `connection.fetch.register() is required…`）；`packages/evolution-platform/src/connection.ts:22-39`；`packages/evolution-core/src/http-routes.ts:173-179`。
- **平台依据**：平台 `AGENTS.md`「Misconfiguration fails loud at load when self-contained, otherwise at the earliest resolvable point; never silently skip a missing referent」；平台 `connection.fetch.register` 自身对非法路由抛错（rc5 `packages/client/connection/tests/fetch-routes.host.spec.ts:66-90`：非 `/api` 前缀、空 `methods`、重复 method 都 throw）。
- **证据**：`connection` 缺失时，`hostSurface()` 返回 `available:false`（可被 doctor/面板读成降级），同文件 `registerHostRoutes()` 直接 throw——同一前置两条路径两种契约。另 `evolution-platform/src/connection.ts:33-39` 用 `try/catch` 把平台 throw 转成家族 `Result`，`http-routes.ts:173-179` 再把 `outcome.error.message` 重新抛出：平台错误对象/结构被拆包-重包一次，只剩 message 字符串。`http-routes.ts:159` 还通过 `as unknown as { effect? }` 取 `effect` 再 `.call(scope, …)`。
- **影响**：装配期行为依赖调用方走哪条函数；平台路由非法时的错误按家族 `E-325` 或裸 `Error` 二选一，上游无法按平台错误码分流。触发条件：无 `connection` 服务的组装（headless 面）或路由字段不合法。
- **建议**：定一条策略（推荐 fail-loud，与平台一致），让 doctor 读同一事实而不是第二个返回值；删除 `tryRegister` 轮转，直接调用平台 `register` 并让平台错误原样冒泡；`effect`/`inject` 用公开 Context 类型，不 cast。
- **置信度**：高。

#### P2-2 · `evolutionMerge` 有 Provider/Consumer、无 Service Definition

- **位置**：provider `packages/evolution-merge/src/index.ts:189-191`（`ctx as unknown as {provide?}` + `.provide('evolutionMerge', mergeService)`）；consumers `packages/evolution-commands/src/index.ts:847`（`ctx.get('evolutionMerge') as undefined | { run(...) }`）与 `packages/evolution-commands/src/doctor.ts:888`（`ctx.get('evolutionMerge') as { doctorFact?: … }`）。
- **平台依据**：capability seam 由 Service Definition / Provider / Consumer 三角构成，缺一即不完整；平台 `AGENTS.md`「No new assertions to `unknown`」。同仓正例：`evolution-core/src/authority-plugin.ts:8-10`、`io-registry.ts:33-35`、`state/index.ts:44-46`、`state/ready.ts:27-29` 都写了 `declare module '@deepseek-ai/cordis' { interface Context { … } }`。
- **证据**：`evolutionMerge` 是唯一一个「被 provide 但没有 Context 声明」的家族服务；两个 consumer 各自手写两种不同形状（一个要 `run`，一个要 `doctorFact`），且都用 `as` 断言。
- **影响**：服务形状无编译期契约；provider 改字段只在运行时落成 `undefined`，doctor 会显示 `status:'unknown'`/未挂载而不是编译错误。触发条件：provider 或任一 consumer 单侧改形状。
- **建议**：在 `evolution-platform/src/contract/`（或 `evolution-core` 的 contract）定义 `MergeService { run(...); doctorFact(): Promise<MergeDoctorFact> }`，provider 用 `declare module` 声明 `Context.evolutionMerge`，两个 consumer 去掉 `as`；`mergeContext` 的 `as unknown as {provide}` 一并删除。
- **置信度**：高。

#### P2-3 · 必需 inject 链末端：`evolutionActivationReady` 未 provide 时三个包无声 pending

- **位置**：`packages/evolution-core/src/state/store-plugin.ts:25`（`inject = ['evolutionStateStorage','evolutionIo']`）、`:37`（`await activatePendingStateV2`）、`:65-72`（注释 + 最后才 `ctx.provide('evolutionActivationReady', settled)`）；必需消费者 `packages/evolution-skill-discovery/src/main-entry.ts:62`、`packages/memory/src/files/index.ts:21`、`packages/tool-skill-manage/src/index.ts:60`。
- **平台依据**：平台 `packages/AGENTS.md`「Optional services use `ctx.get(name)`. Reserve `ctx.<name>` for declared injections」；Cordis 必需 `inject` 缺一个 ⇒ fiber 停在 PENDING，不激活、不报错。家族自己的 gate-93（`dsh-evolution-platform-seams` 技能记录）也把「可选服务进必需 inject」判红。
- **证据**：store 行在迁移被阻断时**不 provide**（`store-plugin.ts:65-67` 注释明写「consumers stay pending and the load error is loud」），但 Cordis 的 pending 本身不产生 load 错误——「loud」缺少实现位置；三个必需消费者会一起变成未挂载，其中 `tool-skill-manage`/`memory files` 是模型可见工具。
- **影响**：迁移失败时用户看到的是「工具消失」而不是错误。触发条件：`activatePendingStateV2` 抛错/返回未完成（staged 迁移、崩溃残留、权限问题），或 store 行被单独禁用。
- **建议**：要么把 `evolutionActivationReady` 保持必需并在不 provide 的分支显式 fail loud（在 apply 里 rethrow 或 provide 一个 `{mode:'blocked', error}` 让消费者判错），要么把三个消费者改成 `ctx.inject([...])` 晚绑定 + 明确降级；不要同时依赖「必需 inject」与「永久延后 provide」。
- **置信度**：中（静态可读；Cordis pending 是否被 loader 报错未实测，见「未覆盖」）。

#### P2-4 · 自造进程环境变量作部署路径选择（env shim）

- **位置**：`packages/evolution-commands/src/preset-source.ts:119`（`root: process.env['DSH_AGENT_PRESET_ROOT']`），实现与提示在 `evolution-core/src/composition/composer.ts:437-485`（`AGENT_PRESET_ROOT_HINT`，set 但不存在即 throw）。
- **平台依据**：平台 `AGENTS.md`「No hardcoded tunables in plugins: deployment-varying choices are validated `Config` fields changeable from cordis.yml」；平台代码树对 `DSH_AGENT_PRESET_ROOT` **零命中**（`rg` 仅命中 `packages/evolution/**` 即家族自身与该家族测试）。
- **证据**：该名字只存在于家族；它是进程级单值，不可按 profile/row 配置，也不出现在任何 `Config` schema 里。
- **影响**：多 profile / 多 home 共用进程时该提示全局串（桌面面 + web 面两个宿主进程不共享，但同进程多 profile 可见）；排查时只能靠文档知道有这条隐藏通道。触发条件：用户按提示设置环境变量后忘了它存在。
- **建议**：升为 `evolution-commands`（或 preset 安装 row）的 `Config` 字段，env 只作 CI/测试注入；提示文案改为指向 `cordis.yml` 字段。
- **置信度**：中（env 命中范围已实测；「平台是否另有等价配置」未穷举）。

### P3

#### P3-1 · `systemPrompt.context` 可选成员用非空断言

- **位置**：`packages/memory/src/tools/index.ts:184-190`（`if (systemPrompt.context !== undefined) { ctx.effect(() => systemPrompt.context!({…})) }`）。
- **平台依据**：平台约定信任同一进程内的类型边界，不靠 `!` 收窄；`systemPrompt.context` 在定义处是可选项。
- **证据**：判决条件已写对，`!` 只是绕开闭包内的类型收窄。
- **影响**：无当前故障；若 `systemPrompt` 形状改为 getter/一次性，`!` 会掩盖真实的 `undefined` 调用。建议在判决里先取 `const context = systemPrompt.context` 再用。
- **置信度**：高。

#### P3-2 · 平台路由类型在家族侧重新声明

- **位置**：`packages/evolution-platform/src/contract/connection.ts:19`、`packages/evolution-platform/src/connection.ts:10-12`（`ConnectionFetchLike.register(route: ConnectionRoute)`）。
- **平台依据**：平台 `packages/AGENTS.md`「Explicit > implicit at package boundaries」+ 平台侧 `FetchRoute` 类型（`packages/client/connection`）。
- **证据**：家族用自己的 `ConnectionRoute` 直接喂 `connection.fetch.register.call(...)`（`connection.ts:28`），不与平台类型对齐；平台侧新增/改名字段不会被类型检查发现。
- **影响**：跨版本时路由字段漂移只在运行时表现为平台拒绝或忽略。建议在 adapter 的 `ports` 面 import 平台 `FetchRoute`（type-only），把「家族形状 → 平台形状」的映射收敛在一处。
- **置信度**：中（是否已在 `verify-platform-matrix` 覆盖未核）。

#### P3-3 · 用运行时 `typeof` 探测替代静态契约

- **位置**：`packages/evolution-core/src/http-routes.ts:144-145`（`typeof injecting.inject !== 'function'` throw）、`:159-160`（`typeof effect !== 'function'` throw）、`packages/evolution-merge/src/index.ts:189-192`（`typeof provide === 'function'` 分支）、`:222-224`（`typeof host.on !== 'function'` 返回空 disposer）。
- **平台依据**：平台 `AGENTS.md`「Trust TypeScript at typed same-process boundaries. Do not add runtime validation, fallback behavior… for values the static interface requires」。
- **证据**：`inject`/`effect`/`provide`/`on` 都是 Context 的静态成员；这些分支要么永真、要么把「类型不对」变成静默 no-op。
- **影响**：静默 no-op 会让路由/监听缺失而不报错（`:222-224` 尤其）。建议删分支，直接调用；真需要兼容旧 Context 就换成能力端口。
- **置信度**：高（代价是 P3 级）。

## 更优用法

1. **路由**：`connection.fetch.register` 直接用，错误让平台抛；不要再包 `tryRegister`→`Result`→`throw` 的往返。平台已对 `/api` 前缀、空 methods、重复 method 做校验，家族只需保证 `/api/dsh-evolution/` 命名空间前缀（`http-routes.ts:155` 已有）。
2. **服务定义**：所有 `ctx.provide`（`evolutionMerge`、`evolutionStore`、`evolutionActivationReady`、`evolutionMutationAuthority`、`evolutionIo`…）配一个 `declare module '@deepseek-ai/cordis'` 的 Contract；consumer 不写 `as`。家族已有 5 处正例，做成一条 arch guard 即可。
3. **IO**：一个默认 provider（平台 `ctx.fs`）+ 平台 `writeFileAtomic`；raw `node:fs` 只作测试 double。既有的 `EvolutionIoLike.list` 把 `FS_NOT_FOUND` 映射成 `[]`、`createIfAbsent` 的 `FS_NOT_OBSERVED`→`EEXIST`（`io-platform.ts`）是对的，继续保留。
4. **Secret**：检索 Key 已是正确姿势——`evolution-merge/src/domain/retrieval-credentials.ts:46` 经 `providerOf(host)` 走平台凭据端口 `RETRIEVAL_CREDENTIAL_REFS`，Key 不进 Config/report；UI 侧只写不读。不要再往 settings 加 secret 字段；`settings.describe({ redactSecrets:false })` 现只用于 locale/params/migration（`evolution-commands/src/host-locale.ts:17`、`params-command.ts:35`、`migration.ts:67,153`），保持这条边界。
5. **可选服务**：`ctx.get` 探测表（`platform-services.ts`）继续当唯一 list，doctor 全部收编；必需 inject 只放「缺了就不该激活」的服务。
6. **slots/命令/工具取消**：现有写法已符合平台（`slots.inject(...)` + `slots.register`、`ctx.effect(() => commands.register(...))`、`tools.register/guard/restrict` 全包在 effect 里），保持。

## 架构判断

- **定位**：A 类（已在目标架构上）为主。家族把「平台边界」收敛在 `evolution-platform`（ports/values/service 三分）并以 `ctx.get` 探测 + `PLATFORM_SERVICE_PROBES` 台账管理可选依赖，这个结构比逐包直连平台更优，属于应保留的资产。
- **主要债**：① IO 接缝的双默认 provider（P1-1）——这是本次唯一 P1，且修法收敛（删一行 + 一个 default 标记 + 换原子写原语）；② 服务定义缺位（P2-2）与 `as unknown` 泛滥——不是运行时故障，是契约层债务，会让下一轮平台接口变更以「静默 undefined」的方式出现；③ 缺前置时的两种策略（P2-1）与 env shim（P2-4）——都是「同一决定有两个入口」，属可用性/可维护性债。
- **不成立的怀疑**（本轮核过）：没有第二套跨进程锁（`state.lock`/`home.lock`/target `.lock` 全经平台 `withFileLock`，`evolution-core/src/authority.ts:23,411`）；没有插件自有 secret；没有越界访问平台内部实现；没有「可选平台服务当必选」（37 条平台服务探测全部经 `ctx.get`；三个必需 inject 的服务是家族自有且默认 bundle 必挂，风险在 P2-3 的 provide 时序而非「选错了模式」）。
- **HMR**：注册面（路由、工具、命令、slot、provider、guard、event）全部包在 `ctx.effect`/`ctx.on`/`slots.inject` 里，未发现漏拆；`store-plugin.ts:38-40`、`io-platform.ts:206` 有「每个 apply 新建 provider，effect cleanup 注销同一对象」的显式 HMR 处理，属正例。唯一需运行时确认的是 `ctx.provide` 在 fiber dispose 时的撤销（见「未覆盖」）。

## 未覆盖

1. **未跑宿主**：全部结论为静态核对；P2-3 的「pending 是否有 load 错误」、`ctx.provide` 的 HMR 撤销、平台 `fs` 缺失时 `io-platform` 行是否 pending，均未实测。验法：临时 profile 起 `dsh`（web 面），删 `evolution-io-platform` 行看默认 provider（`/evolution doctor` 或日志），再 HMR 重挂看是否回落 node provider。
2. **client 半**：只核了 slot 名（`sidebar.panellist`/`settings.section`/`settings.plugins.tab`/`plugins.detail.section`，均在 rc5 `ui-settings`/`ui-sidebar`/`ui-plugin-manager` 的 slot 表内存在）；`evolution-ui`/`evolution-merge-ui`/`evolution-skill-health` 的 client 注册细节与 `dsh.client` 依赖项未逐文件读。
3. **事件面**：只核了 `evolution-core/src/events.ts:91-126` 的 `@mode`/`@param` 完整性；`evolution-approval/src/index.ts:205 interface Events` 及其它包的 `Events` 声明未逐个核 `@mode`。
4. **commands/tools 命名冲突**：未做「家族注册名 ↔ 平台已注册名」的全量差集（本轮聚焦接口用法，不覆盖命名空间碰撞）。
5. **`ctx.remote`/`credentials.describe/set`**：家族 client 侧未见直接使用（`configForms`/`settingsScope` 路径为主），未逐包确认是否应改走 `ctx.remote.credentials`。
6. **`test-support/`**：`host-route-harness.ts:51` 用 `as unknown as {provide}` 伪造 `connection` 服务，属测试夹具，未按发布面判。
