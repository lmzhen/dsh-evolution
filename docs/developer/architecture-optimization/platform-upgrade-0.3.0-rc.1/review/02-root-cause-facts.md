# 02 · 方案断言 × 代码事实核对（根治性 / 一次性到位专项）

> 评审对象（工作副本当前版本，均按磁盘实际内容复核）：
> `00-执行摘要.md`（16:34）、`03-迁移执行清单.md`（16:35）、`05-宏观重构设计-平台原生.md`（16:35，sha 前 12 位 `3027B3E5ABD3`）、`06-功能与代码迁移矩阵.md`（16:35，sha 前 12 位 `7F53D7B38540`）、`07-功能保持与行为不变量.md`（16:35）。
>
> 证据：家族源码 `D:\dsh\dsh-evolution-mirror\packages\**`（0.67.0 工作树）；平台源码 `_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1\**`（简称 0.3）；对照旧平台 `old\deepseek-harness-dsh-v0.2.2-rc.5\**`（简称 0.2.2）。只读评审；未改任何方案/代码/tag，未跑宿主。
>
> 判定口径：**正确** = 代码可证且表述一致；**部分正确** = 主方向对但条件/机制/命名与代码不符；**错误** = 与代码相反；**未证实** = 源码未找到支持。P0 = 照做会做错机制或丢行为；P1 = 必须改写才能开工；P2 = 措辞/命名/证据等级。

## 0. 总结论

- 用户要求 2（根治、长期最优、能重构就重构、非必要不补丁）：**部分符合**。
- 用户要求 4（从具体代码逻辑而非文档介绍出发、符合插件与升级后平台代码事实）：**部分符合**。
- 一次性到位：03/00/05/06/07 已删掉“0.68 兼容 + 0.69 重构”两版叙事（05 §8、06 §18 已改为同一版本内 S1–S6），但**仍有 3 处条件性旧路径/延期项**（Typert 条件切换、数据兼容窗口、PTC“未完成”例外），与“一次性到位、不留双实现”自相矛盾（见 P0-3/P1-2/P1-5）。
- P0 共 3 条（照做会做错机制/丢行为/违背一次性）：
  1. **rank 390 shadow 在 0.3 的分层 skill 注册表下按当前装配不成立**（跨层“最近层优先”，rank 只在层内比较）；
  2. **review PTC 的 allowlist 归属写错**（不是 dynamic restricted preset；0.3 的 `tools.execute` 也没有 `toolSet`，`tools.resolve` 已删除，所以“显式过滤后走 tools.execute”对 PTC 不可实现）；
  3. **一次性到位仍有条件性旧路径/延期项**（Typert“spike 后才切/否则保留 exact fetch”、数据“双读窗口后删”、PTC“或明确未完成”），与“不留双实现/不拆版本”冲突。
- P1 共 5 条，其中 **`NodeFsPort` 这个符号在活代码里不存在**（只剩归档包）是命名/落点级错误（P1-1），不是 P0。
- 其余大量平台事实被逐条证实（Session 类型化/无 create、tools 单参、jobs 语义、storageDomain 能力边界、subagent spawn/fork、preset、React 19、`plugins.detail.section`、approval/userQuestions、commands 扁平、bundle patch 类型、19 端口/规模数字等）。

## 1. 逐条核对表

缩写：`F:` = 家族包 `packages/…`；`P:` = 0.3 平台 `packages/…`；`O:` = 0.2.2 旧平台。

| # | 方案断言（出处） | 代码事实 | 判定 |
|---|---|---|---|
| 1 | 家族 SkillProvider 的 `rank 390` shadow 平台 filesystem（400），“让家族技能按自己的优先级合并”（05 §5.1、05 §3、06 §1、07 §4） | 0.3 注册表是**分层**的：`collectFresh` 先 global、再 scope 链，`merged.set` 让**最近层同名直接覆盖**；`rank` 只在**同一层内**排序去重（`P:skill/skill/src/index.ts:346-352,576-590,592-606,821-836`）。家族 catalog 行在 PROFILE-ROOT/全局层（`F:evolution-all/cordis.patch.yml:5,89`、`F:evolution-all/src/index.ts:8`）；web-app 把 `skill-filesystem` 从 host 禁用后由 **preset** 装配（`P:bundle/web-app/cordis.patch.yml:637-650`、`P:bundle/web-app/presets/cordis.patch.yml:123-131`），preset 层在 agent scope 链内。=> web-app 里同名（同一 `$DSH_HOME/skills`）由 **preset 层 filesystem 直接胜出**，390 与 400 根本不在同一层比较。 | **错误**（P0-1） |
| 2 | 家族 provider 同步 `evolution/skill-mutated` → `invalidate()`，避免 Chokidar stability 窗口（05 §5.1/§3） | `onEvent(...,'emit')` 同步回调 → `dropSummariesCache()` → `control.invalidate()`（`F:evolution-skill-discovery/src/catalog/index.ts:299-304,394-399`）；`control.invalidate()` 递增**全局** revision 并清空 collectCache、发 `skills/change`（`P:skill/skill/src/index.ts:415-421,646-650`）。tool-skill 在每次 `agent/pre-step` 重新 `snapshot` 并比对摘要重建目录（`P:skill/tool-skill/src/index.ts:248-284`）。 | **正确**；补充：该失效是**全目录级**刷新，即使某个同名候选由 filesystem 胜出，同步刷新仍然生效——但“家族 provider 的发布策略（legacy frontmatter 容忍、名称/描述过滤）生效”并不因此成立。 |
| 3 | 平台 filesystem provider 没有行级 include/exclude/invocation 默认值，只有 frontmatter 两个开关（05 §2/§5.1、06 §1） | filesystem `Config` 无这些字段（`P:skill/skill-filesystem/src/index.ts:80-120`），只解析 `disable-model-invocation`/`user-invocable`（`:1121-1125`）；家族 provider 有 `includeSkillNames/excludeSkillNames` + 行默认 invocation（`F:evolution-skill-discovery/src/catalog/index.ts:38-48,98-100,309-312`）。 | **正确**（限定为 **provider/ctx.skills 层**）。注意消费侧 `tool-skill` 有 `excludedSkills`（仅 exclude、精确名，`P:skill/tool-skill/src/index.ts:71-78`），不能写成“平台完全没有行级过滤”。 |
| 4 | `fs/observed` 同步失效只认平台 `write|edit` 工具（05 §2） | filesystem 订阅 `fs/observed` 后仅当 `mutationToolName(actor)` 是 `edit|write`（且非远端 host）才 `observeHostMutation`（`P:skill/skill-filesystem/src/index.ts:170-173,461-466,831-836`）；另有 Chokidar 默认 `watch:true`、stability 200ms（`:72,113-118`）。 | **正确**。 |
| 5 | web-app 在 host 面禁用 `skill-filesystem`/`tool-skill`，改由 preset 自持（05 §2） | `P:bundle/web-app/cordis.patch.yml:637-650`（两行 disabled:true，注释明确 preset 自持）；preset 装配文件 `P:bundle/web-app/presets/cordis.patch.yml:123-131`。 | **正确**。 |
| 6 | 家族 `SkillProvider`/`catalog` 的过滤、同步失效、rank 是“不可替代能力”，保留正确（05 §3、07 §4） | 过滤与同步失效属实；但 **rank shadow 的有效性依赖同层装配**（见 #1）。按当前行位置（PROFILE-ROOT）在 web-app 不成立；在 headless/SDK 等仍由 base 的全局 `skill-filesystem` 装配的 profile 里，两者同层，390 才胜出。 | **部分正确**（P0-1 的表述面）。 |
| 7 | 保留 `NodeFsPort` + `HomeFence`/`withFileLock`（05 §1/§3/§5.2/§7/§8-S3、06 §2/§16、07 §4） | **活代码没有 `NodeFsPort`**：唯一实现位于归档 `F:archive/dcr85-evolution/src/kernel/node-fs.ts:36`。生产文件抽象是 `evolutionIo` 注册表 + `nodeEvolutionIo()`（`F:evolution-core/src/io.ts:384-400`、`F:evolution-core/src/io-node.ts:31`）；跨进程互斥是 `HomeAuthority` 用平台 `withFileLock`（`F:evolution-core/src/authority.ts:1-16,24,411-437`；`F:evolution-platform/src/values-fs.ts:5` → `@deepseek-ai/dsh-atomic-write`）；`HomeFence` 只是 authority 的 lease 适配器（`F:evolution-core/src/home-fence.ts:1-10,56-100`）。 | **错误（命名）**：语义对，符号错（P1-1）。 |
| 8 | “家族已经在用平台 `withFileLock`，不是自建锁”（05 §3） | 同上；`authority.ts:24` 直接 import；`O/P` 的 `withFileLock` 是 `P:util/atomic-write/src/index.ts:6,258`。 | **正确**；但“不能替代 HomeFence 的跨进程 RMW”表述不精确：**跨进程锁就是平台锁**，家族不可替代的是 `HomeAuthority` 的锁序/重入/lease/target-lock 语义（`F:evolution-core/src/authority.ts:1-16,120-282`）。 |
| 9 | `ctx.fs` 提供 `resolve/read/write/edit/observe`（05 §2） | 0.3 fs 服务方法：`resolve`（`P:fs/fs/src/index.ts:160`）、`readText:233`、`writeText:294`、`editText:345`、`watch:121-132`；**没有 `observe` 方法**；观察是 `fs/observed` 事件（`:104`）由写路径/工具发出。 | **部分正确**（P2-1：`observe` 应写成 `watch` + `fs/observed`）。 |
| 10 | shipped `fs-sandbox` 默认 `workspace-write`，写 `<DSH_HOME>` 会 `FS_SANDBOX_DENIED`，除非显式加可写根（05 §2/§9） | base 把 sandbox-policy `mode` 设为 `DSH_PERMISSION_MODE ?? 'workspace-write'`、`workspaceRoot=process.cwd()`（`P:bundle/base/cordis.patch.yml:256-266`）；sandbox 实现按 `writableRoots(policy)` 判 containment，否则抛 `FS_SANDBOX_DENIED`（`P:fs/fs-sandbox/src/index.ts:20-24,177-198`）。独立 sandbox-policy 的 Config 默认是 `read-only`（`P:sandbox/sandbox-policy/src/index.ts:141`）。 | **正确**（按 shipped profile 口径）；补一句“standalone 默认更严（read-only）”。 |
| 11 | `storageDomain`：zod、同步读、durable write、`domain/changed`；单进程内存权威、无跨表事务/二级索引/迁移 runner、跨进程不可见、未知状态 close/reopen（05 §2） | 单域运行期内存权威、写入先落 backend 再改内存、`domain/changed`（`P:storage/storage-domain/src/domain.ts:1-9`；`events.ts:46`）；域内 version/compatibleVersions、坏记录备份隔离（`spec.ts:34-70`、`index.ts:120-142`）；json backend 整文件原子发布、写入不排队（`P:storage/storage-json/src/single-unit.ts:1-10`）。无多表/多域事务 API、无索引、无版本间转换 runner。 | **正确**；补充：有版本门禁与坏记录隔离，“无迁移 runner”应限定为“无版本间数据转换/回滚 runner”。 |
| 12 | `unit-store` 16 域 MVCC、跨表事务、树清单；`storageDomain` 没有这些（05 §3/§6、06 §3/§16） | 16 域常量精确：`state/merge/mergeMeta/runs/usage/suppressed/feedback/memory/memoryFile/userFile/discovery/domainMap/projectionJournal/viewSnapshots/reports/jobDebts`（`F:evolution-core/src/store/types.ts:13-30`）；一次 commit 一个 head 指针统一发布多域（`types.ts:1-9,60-90`），tree manifest 字段与实现（`types.ts:52-57,113-116`、`F:evolution-core/src/store/tree-manifest.ts`）。 | **正确**。 |
| 13 | `RunRegistry` 是 durable run 索引：跨交互/重启、owner/orphan、恢复；jobs 只是 in-process view（05 §2/§3/§5.6/§6、06 §6/§8、07 §4） | owned/foreign 双视图、orphan 读时收敛、`transactIo` 持久索引（`F:evolution-core/src/run-registry.ts:1-38,120-165,178-214`）；`ctx.jobs` 由 base 装 `jobs-local`（`P:bundle/base/cordis.patch.yml:96-97`），store 是内存 Map（`P:jobs/jobs-local/src/index.ts:172`），owner 必须是 live Agent（`:372-386`），未拥有 job 无 fence（`:421-433`），完成默认唤醒 owner（`P:jobs/tool-jobs/src/index.ts:72`）。 | **正确**。 |
| 14 | 子代理：`startActivation` 返回 `{childId,result,dispose,…}`、不返回 child Agent；spawn 支持 `agentPreset`、fork 拒绝；并发默认 8（05 §2/§5.5/§5.10、06 §13、07 §5） | `P:subagent/subagent/src/index.ts:260-275,1362-1365`；spawn caps `agentPreset:true, outputSchema:true`（`P:subagent/subagent-spawn-in-process/src/index.ts:37-38`）；fork caps `agentPreset:false, outputSchema:true`（`P:subagent/subagent-fork-in-process/src/index.ts:37-38`）；`maxActiveSubagents` 默认 8、`maxDepth` 默认 1（`P:subagent/subagent/src/index.ts:199-200`）。 | **正确**。 |
| 15 | Maintenance/merge authoring 已用真实 subagent + dynamic restricted preset；用 `startActivation({agentPreset})`（05 §5.5/§5.10、06 §8/§13、07 §4） | 单一执行路径 `createSubagentKernel`：capability probe → `ensureRestrictedPreset(parent,allow)` → `subagents.start({provider:'spawn',agentPreset:ensured.presetId,…})`（`F:evolution-core/src/subagent/kernel.ts:1,52-75,106-118`）；maintenance 调 `runtime.channel.run`（`F:evolution-maintenance/src/orchestrate.ts:343`）；0.3 API 名为 `startActivation`，需迁移。 | **正确**（注意 kernel 现在调 `subagents.start` 是 0.2.2 API，方案已写要换）。 |
| 16 | **PTC review 的 allowlist 由现有 dynamic restricted preset 保证**（05 §5.5、05 §8-S2、06 §7、07 §4/§5、03 §1.4） | review 的 PTC allowlist 是**代码常量** `AUX_TOOL_ALLOW`（`F:evolution-review/src/index.ts:1218-1219,1238`）+ `filterToolSet`（`F:evolution-review/src/review-ptc-channel.ts:39-53,191-212`）。dynamic restricted preset 只服务 subagent kernel 的 spawn 路径（`F:evolution-core/src/subagent/kernel.ts:1,70,112`）。review 没有用 restricted preset。 | **错误**（P0-2）。 |
| 17 | `review-tool-channel` 继续用 `tools.execute` 的调用形状并显式过滤，不再依赖 `tools.resolve`（05 §5.5、07 §5） | 0.3 `tools.execute` 入参是 `ToolBatchInput={calls,maxParallelToolCalls?,agent?,modelStep?,log?}`（`P:core/tools/src/registry.ts:52-78`），**没有 `toolSet` 字段**；`ToolStep` 构造私有、`ToolStep.capture` 只能从 agent 全量目录捕获（`P:core/tools/src/step.ts:15-47`）；`resolve` 已无。旧平台确实有 `resolve(context):ResolvedToolSet`（`O:packages/core/tools/src/index.ts:264`）和 execute 的 `toolSet`（`O:…/batch.ts:55,69`）。=> native review 的“过滤 calls + 父 agent execute”可行（`F:evolution-review/src/review-tool-channel.ts:30-58`），**PTC 程序调用不可行**。 | **部分正确**（native 对，PTC 错）（P0-2）。 |
| 18 | 伪 child 只在 PTC 回退分支；用 `ctx.ptcRuntime.run({program,bindings,…})` 替换（05 §5.5/§7、03 §S2/S3、06 §7） | `ptcOnly` 条件属实（`F:evolution-review/src/index.ts:1221-1238`）；`createReviewChildAgent` 使用 `parentCtx.sessions.create` / `Session.create`（`F:evolution-platform/src/review-child.ts:86-109`），而 0.3 **没有** `sessions.create`/`Session.create`（`Session` 是 interface，`P:core/session/src/session.ts:31`；`SessionStore.prepare/enter/announce`，`P:core/session-store/src/index.ts:656-711`）。`ctx.ptcRuntime` 真实存在，`run(spec)` 接受 program/bindings/stateOwner/sandboxPolicy 等（`P:ptc-runtime/ptc-runtime/src/index.ts:95-181`）。=> 替换是**强制项**（旧 child 在 0.3 根本起不来），不是可选项；03 §S3 的“或明确 0.68.0 未完成”例外与一次性要求冲突。 | **部分正确**（P1-2）。 |
| 19 | `structured_output` 可作 review/maintenance 完成回执，替代/补充 `review_done/review_wait`（05 §5.5/§5.10、06 §7、07 §4） | 0.3 `outputSchema` 是 **activation** 的请求/结果契约（`P:subagent/subagent/src/types.ts:143-144,157-191,241-248`；spawn/fork caps 均为 true）。review 是执行器自驱的 frozen-prefix 工具循环，不是 activation（`F:evolution-review/src/review-executor.ts:1-11,412-422`）。 | **部分正确**：只能用于 maintenance/merge activation；对 review 必须保留 `review_done/review_wait`（P1-3）。 |
| 20 | Review 保留 frozen-prefix 执行器；`boundarySeq`、lease、single-flight、timeout、账本（05 §3/§5.5、06 §7、07 §1/§3） | `ReviewBoundary` 冻结 sessionId/boundarySeq/turn/header/messages/toolHistory（`F:evolution-review/src/review-executor.ts:25-40`）；`captureReviewBoundary` 在 seq 已前进时返回 undefined（`:53-78`）；在**同一 state 事务**内 advanceReview 之后冻结（`F:evolution-review/src/index.ts:847-889`）；启动时再校验 `session.seq !== boundary.boundarySeq` 放弃并留债（`:1257-1260`）；single-flight/lease/timeout 见 `:1078-1234`。 | **正确**。 |
| 21 | `reviewMode:'aux'` 默认；冻结父前缀、父前缀缓存复用、无 parent append；`inject` 只是兼容模式（00 §关键不变量、07 §1） | `Config.reviewMode` 默认 `'aux'`（`F:evolution-review/src/index.ts:178`），`reviewWakeInject` 默认 true（`:192`）；delivery 注释：`inject` 是不复用 branch/background prefix（`cacheReadTokens≈0`）的兼容路径（`F:evolution-review/src/delivery.ts:12-19`）；请求由冻结 boundary 组装、native 仅追加 developer tool-addition + instruction（`F:evolution-review/src/review-executor.ts:349-391`），不 append 父 Session（`F:evolution-review/src/review-tool-channel.ts:24`）；工具执行用 REAL parent Agent（`review-executor.ts:80-84`、`review-tool-channel.ts:54`）。 | **正确**；小矛盾：07 §1.2 说“不再声称 debug-only”，而运行时告警仍写 `(debug-only)`（`F:evolution-review/src/index.ts:496-497`）——P2-4。另 07 §1.1 不变量 #4“不创建伪 Agent/Session”与 07 §4 的 PTC 伪装 child 例外需写清。 |
| 22 | 阈值 10/10/20、substantive 3/200/500、活动加权、resetOnFire=false、消费点清零、完成 turn 才 deferred、completion 一次/会话、未结 notice settle 后窗口重启（07 §2/§3、00 §关键不变量） | 常量：`DEFAULT_REVIEW_MEMORY_INTERVAL=10`、`DEFAULT_REVIEW_SKILL_INTERVAL=10`、`DEFAULT_SKILL_REVIEW_COMPLETION_MIN_TOOL_CALLS=20`、`DEFAULT_SUBSTANTIVE_MIN_TOOL_CALLS=3`、`…USER_CHARS=200`、`…AGENT_CHARS=500`（`F:evolution-core/src/constants.ts:124-136`）；advanceReview 的 lastTurn 去重、活动加权、resetOnFire=false 把清零交给消费点（`F:evolution-core/src/signals.ts:212-247`）；review index 用 `resetOnFire:false` 并在完成 turn 的同一事务清零 + 冻结 boundary（`F:evolution-review/src/index.ts:868-889`）；非完成 turn 只 `mergeDue`+一次告警（`:917-923`）；完成 turn 先走 cadence（`:896-910`，`return` 阻断 completion 同 turn 双跑）；completion 一次（`:929-940`）；notice settle 分支不计数（`:855-857`，`settleNotice` `:657-661`）。 | **正确**。 |
| 23 | `Session`（type-only）、`SessionStore.prepare/enter/announce`、`readEvents` 异步；0.3 无 `sessions.create`/`Session.create`（05 §2、00 §硬阻断 3） | `P:core/session/src/session.ts:31`（interface）+ `:99`（readEvents Promise）+ `:117/:189/:203/:223`（seq/requestHeader/toolHistory/deriveMessages）；`P:core/session-store/src/index.ts:656,664,704,711`；全 0.3 包 grep 无 `sessions.create`/`Session.create`。 | **正确**；补：`deriveMessages/toolHistory/requestHeader/seq` 仍在，07 §5 的边界迁移路线可行。 |
| 24 | 投影只 fold 已提交 Session 事件；自定义事件只有实验性 `appendPluginRecord`（05 §2/§5.3、07 §5） | `register/getProjections`（`P:session/session-projection/src/index.ts:5-6,60-70,100-104`；注册用法 `P:preset/agent-preset-registry/src/index.ts:74-75`）；`appendPluginRecord` 文档写明 experimental、且仓库门禁只允许 `packages/experimental/` 生产代码调用（`P:core/session-store/src/index.ts:150-180`；`P:docs/subsystems/session.md:1066-1068`）。 | **正确**（而且比“实验性辅助”更强：非 experimental 包不允许调用）。 |
| 25 | `sessionQuery` 搜索依赖 SQLite；**平台 web 默认查询后端可能禁用全文检索**（05 §2） | base 与 web-app 都把 `session-query-sqlite` 配成 `openAt: never`：精确读/标题/谱系可用，搜索返回 `SESSION_QUERY_SEARCH_DISABLED`，Web 侧栏只匹配标题/工作区（`P:bundle/base/cordis.patch.yml:158-167`、`P:bundle/web-app/cordis.patch.yml:22-27`）。 | **部分正确**：不是“可能禁用”，是**默认禁用**（P2-2）。 |
| 26 | 平台 `api-remotes` 是编译期闭集、第三方不能改；`session 事件/大流不走 Remote`（05 §2/§5.9/§10） | `@deepseek-ai/dsh-api-remotes` 的转发事件是**静态白名单** `API_REMOTE_FORWARDED_EVENTS`（`P:api/remotes/src/remote-events.ts:36-66`，含 `api-session/activity|added|removed|status` 等），Host 侧经 `typertGateway.registerRemoteEvents` 转发（`P:api/remotes/src/index.ts:15-33,41-46`）；客户端 `ctx.remote.$on` 接收（`P:typert/protocol/src/types.ts:619-637`）；大流另有 Gateway mux（`P:api/gateway/src/stream-server.ts:57`）。第三方自挂载入口 `ctx.remote.$mount(contribution)` 真实（同上 types.ts:626）。 | **部分正确/部分错误**：转发事件白名单是闭集、第三方不能改该包为真；但“session 事件不走 Remote”与白名单相反，“编译期闭集”也不能泛指整个 Remote 方法面（P1-4）。 |
| 27 | `cordisInspect`/host runner 主要在 web-app 装配；headless/SDK/ACP 可能没有（05 §2/§5.11） | cordis-host-runner 在 **web-app**（`P:bundle/web-app/cordis.patch.yml:184-187`）与 **sdk-app**（`P:bundle/sdk-app/cordis.patch.yml:115-120`）装配；headless/acp-app 未装配。`ctx.cordisInspect` 是真实服务，且有公开 `register()`（`P:extensions/cordis-host-runner/src/inspect-registry.ts:77-82,85,110`）；但内置 provider 是固定首方集合（`inspect-providers.ts:44-100`）。 | **部分正确**：SDK 也有（P2-3）；“目标：一个 evolution inspect provider”可行，但只限装配了 host runner 的 profile。 |
| 28 | 工具：`register` 单参、`when`/`resolve` 删除、`restrict` 仅 scoped/继承、`guard` 只拒绝、presentation `output/guidance/presentCall/presentResult`（05 §2/§5.4） | `P:core/tools/src/index.ts:168`（register(tool)）、`:273-295`（restrict 必须 scoped、不能命名 PTC 入口、只能命名 known inherited）、`:583-600`（guard 返回 denial）；`contracts.ts:107,164,172`（guidance/presentCall/presentResult）；全 tools src 无 `when`/`resolve`。 | **正确**。 |
| 29 | jobs：进程内、owner=Session 且有 live Agent、settle 默认唤醒、unowned 无 fence、不能跨重启；`start/list/read/wait/kill/remove`（05 §2/§5.6） | `P:jobs/jobs-local/src/index.ts:172,372-386,421-433`；`P:jobs/tool-jobs/src/index.ts:72`；`P:jobs/jobs/src/index.ts:117-190`（方法齐全，另有 `get`）；base 装 `jobs-local`（`P:bundle/base/cordis.patch.yml:96-97`）。 | **正确**。 |
| 30 | Preset：`readDocument/register/resolve/mount`；已发布 preset 只能被 bundle patch 覆盖（05 §2/§5.10、06 §13） | `P:preset/agent-preset-registry/src/index.ts:123,247,261,324`；README 明确“新 preset 或覆盖随 package 发布者都只能通过 bundle patch 安装”（`P:preset/agent-preset-registry/README.md:48`）。 | **正确**。 |
| 31 | 审批：平台 approval 要求 open turn；userQuestions 拒绝 subagent；后台 staged 不能靠它们（05 §2/§5.7、06 §10、07 §4） | `turnOpen` 由 `turn/start|end` 折叠（`P:interaction/user-approval/src/index.ts:87-105`），`request()` 在非 open turn 抛 `approval.request() outside an open turn`（`:243-247`），服务名 `'approval'`（`:178`）；userQuestions 对 `origin==='subagent'` 抛 `DELEGATED_CALLER`（`P:interaction/user-questions/src/index.ts:135-150`）。 | **正确**。 |
| 32 | 平台 commands 扁平注册/无子命令/help/别名，家族解析器保留（05 §2/§5.4、06 §11、07 §4） | `CommandDefinition` 只有 definitionId/name/description/input/recordInput/handler（`P:interaction/commands/src/index.ts:61-84`）；`register/find/execute`（`:285,328,361`）；别名只存在于内建命令表（`builtin.ts:32-48`）。 | **正确**。 |
| 33 | 客户端运行时 React 19；家族 4 个 client 包仍是 React 18.2/@types 18.3；`plugins.detail.section` 仍存在（声明+渲染）（05 §2/§5.9、06 §12、00 硬阻断 5/6） | 0.3：root `@types/react ~19.3.2`（`P:package.json:293`）、`ui-react`/`ui-primitives` `react ^19.3.1`（`P:packages/client/ui-react/package.json:46-47`）；0.2.2：`@types/react ~18.3.1`（`O:package.json:259`）、client 包 `react ^18.2.0`；家族 4 包 `react ^18.2.0` + `@types/react ~18.3.1`（evolution-ui/merge-ui/skill-health/client-kit 的 package.json）。`plugins.detail.section` 在 ui-plugin-manager 声明为 slot（`P:client/ui-plugin-manager/src/client/index.ts:148-156`），详情页渲染（`PluginManagerPage.tsx:58,711,761,916`；`slot-contract.ts:198`）。 | **正确**；“0.3 不再支持 React 18”是**推断**（peer 声明 ^19.3.1，未找到装载期硬拒证据）——P2-5 措辞。 |
| 34 | `settings` + `configForms` + 行 `Config`；可编辑字段需要 `.volatile()`；`configForms` 是 client 服务（05 §2/§5.4） | 0.3 `.volatile()` 存在并使用（如 `P:boot/plugin-market/src/index.ts:114`）；`ConfigForms` 定义在 client `ui-settings`（`P:client/ui-settings/src/client/config-form.ts:29-89`），client 插件以 `inject:['…','configForms']` 使用。 | **正确**（`configForms` client-only 已证）；“平台表单自动生成不是所有部署默认开启”**未证实**（P3，可删或降格）。 |
| 35 | `dsh.bundle.patch` 是 `string|string[]`，不能表达备选（06 §14） | `P:boot/app-boot/src/profile.ts:55-58`：`typeof bundle.patch === 'string' ? [bundle.patch] : bundle.patch`，否则抛错。 | **正确**。 |
| 36 | 测试基座包名 `dsh-agent-loop-testkit`、`dsh-tool-testkit`、`dsh-client-test-runtime`、`dsh-session-snapshot`、`dsh-loader-smoke`（06 §17） | 0.3 存在 `packages/test-support/agent-loop-testkit`、`tool-testkit`、`session-snapshot`、`loader-smoke`；`@deepseek-ai/dsh-client-test-runtime` 作为依赖名被引用。 | **正确**。 |
| 37 | 06 §15 “手写 19 端口/Like 形状”；05 §7 的 `HOST_ROUTES`/`PLATFORM_SERVICE_PROBES`/`gen-platform-*`/`mountGraph` 符号真实（05 §7、06 §15/§17） | 家族 `ports.ts` 恰有 19 个 `*Port` 类型；`HOST_ROUTES`（`F:evolution-approval/src/routes.ts:21`）、`PLATFORM_SERVICE_PROBES`（`F:evolution-commands/src/doctor-view.ts:400`）、`gen-platform-*` 生成物（`F:evolution-core/src/platform-services.generated.ts`）、`mountGraph` 拓扑 oracle（`F:evolution-core/tests/mount-graph-oracle.spec.ts:3`）、client-kit `generated/{route-client,fallbacks,states}.generated.ts` 均存在。 | **正确**。 |
| 38 | 规模数字：merge 113 文件/10.9k；core 170；ui 53/7.0k；merge-ui 19/1.5k；client-kit 38/6.6k；commands 27/7.7k；review 10/3.0k；curator 6/2.6k；maintenance 10/1.6k；activity 5/2.9k；tool-skill-manage 主文件 ~1.8k/总 2.5k（06 各节） | 实测：merge 113/10928；core 170/32996；ui 53/6983；merge-ui 19/1481；client-kit 38/6578；commands 27/7708；review 10/3050；curator 6/2620；maintenance 10/1629；activity 5/2885；tool-skill-manage 主文件 1802、总 2491。 | **正确**。 |
| 39 | 19 个包 `engines.dsh=0.2.2-rc.5`、`platform-line.json` 需升到 0.3.0-rc.1（00 硬阻断 1、03 §1.1） | 家族可发布 `evolution-*` 包恰 19 个；`platform-line.json` 当前 `version/floor=0.2.2-rc.5`；`engines.dsh` 由发布脚本按 `platformLine.enginesRange` 写入已发布 manifest（`F:packages/scripts/prepare-release.mjs:215-216`；校验 `verify-platform-envelope.mjs:69`）。 | **正确**。 |
| 40 | `ctx.root.loader` 是启动 fatal（00 硬阻断 2） | `F:evolution-commands/src/index.ts:393`：`(ctx.root as { loader?: … }).loader`；0.3 Cordis 根为 `Symbol.for('cordis.root')`（`P:vendor/cordis/src/utils.ts:62`）。 | **正确**。 |

## 2. P0（开工前必须改，否则机制做错/行为丢失）

### P0-1 SkillProvider 的 rank shadow 在 0.3 分层注册表下不成立（跨层“最近层优先”）

- 事实链：
  1. 0.3 `SkillRegistry` 读取时把 global 层 + agent scope 链逐层合并，`merged.set(name, entry)` 让**后合并的最近层同名直接覆盖**；只有层内 `collectLayer` 才按 `rank` 排序去重（`P:skill/skill/src/index.ts:576-606,821-836`）。
  2. tool-skill 以 `scope: agent` 读取（`P:skill/tool-skill/src/index.ts:98-102`），因此 preset 层在该 agent 的链内。
  3. 家族 `evolution-skill-catalog` 行挂在 PROFILE-ROOT（`F:evolution-all/cordis.patch.yml:5,89`、`src/index.ts:8`）→ 全局层。
  4. web-app 把 `skill-filesystem` 从 host 迁进 preset（`P:bundle/web-app/cordis.patch.yml:637-650`、`presets/cordis.patch.yml:123-131`），preset filesystem 默认仍扫描 `$DSH_HOME/skills`（`includeDefaultRoots` 默认 true、user 根 rank 400，`P:skill/skill-filesystem/src/index.ts:62,107-120,379-387`）。
- 后果：0.3 web-app 下，同一 `$DSH_HOME/skills/<name>` 由 preset 层 filesystem 候选直接胜出（且跨层覆盖不触发“同名被忽略”的告警——告警只在层内产生）；家族 provider 的发布策略（legacy frontmatter 保守回退、名称/描述可发布性过滤）对同名技能**不生效**。方案把“rank 390 shadow”写成无条件保留理由（05 §5.1 第 1 条、05 §3、06 §1/§15、07 §4）会误导实现与验收（验收 05 §9-4 只测“rank shadow 生效”，在 web-app 会假绿/漏测）。
- 修正建议：
  1. **同层装配**：把家族 skill-catalog 行同时放进**每个 preset 的 patch**（preset 层注册，`scopeOf(ctx)` 为 preset scope）——需验证 provider 依赖的 `evolutionIo`/NodeFs 在 preset scope 可用；或
  2. **让 filesystem 不发布家族根**：preset `skill-filesystem` 配 `includeDefaultRoots:false` + 显式 `customSkillDirs`（只留 agent-preset 技能目录），家族 provider 独占 `$DSH_HOME/skills`；或
  3. 明确接受 filesystem 胜出，删除“rank shadow/优先级合并”理由，只保留“同步失效 + 行级过滤（同层时）”，并改写 05/06/07 与验收（web-app 真机测两种装配）。
- 不能只改文档措辞：这是行为保持（07 §4 SkillProvider 行）与验收口径问题，必须有**真机型谱**：web-app fresh profile + 同名技能同时被两 provider 发现时，验证最终 provider/过滤/legacy frontmatter 行为。

### P0-2 review PTC 的 allowlist 归属与替换机制写错（dynamic restricted preset 无关；0.3 execute 无 toolSet）

- 事实链：
  1. review 的 PTC allowlist = `AUX_TOOL_ALLOW` 常量 + `filterToolSet`（`F:evolution-review/src/index.ts:1218-1239`；`F:evolution-review/src/review-ptc-channel.ts:39-53,191-212`）。
  2. dynamic restricted preset 只被 subagent kernel 用于 spawn（`F:evolution-core/src/subagent/kernel.ts:1,52-75,106-118`），与 review 无关。
  3. 0.3 `tools.execute` 无 `tools.resolve`、无 `toolSet` 入参；`ToolStep` 构造私有且只能全量 capture（`P:core/tools/src/registry.ts:52-78`、`P:core/tools/src/step.ts:15-47`、`P:core/tools/src/index.ts:556-576`）。旧平台的 `resolve`/`toolSet` 是 review PTC 现在能“过滤后 execute”的前提（`O:packages/core/tools/src/index.ts:264`、`O:…/batch.ts:55,69`），0.3 已删。
- 后果：按 05 §5.5/§7、06 §7、07 §4/§5 的实现指引写，会得到“用 restricted preset 管 allowlist + tools.execute 显式过滤”的不可编译/不可达路径；真实可行的替换是 `ctx.ptcRuntime.run({program, bindings,…})`（`P:ptc-runtime/ptc-runtime/src/index.ts:95-181`），allowlist 由**传给程序的 bindings**决定（只绑 allowlist 工具函数），父 Agent 权限/审批由 review 执行器自身（native 路径）或显式绑定语义保证。
- 修正建议：
  1. 05 §5.5 第 2 条改为：“PTC-only 伪 child 删除；改用 `ctx.ptcRuntime.run`，bindings 只构造 `AUX_TOOL_ALLOW`（+`review_done`/`review_wait` 作为绑定的完成函数或保留 control），不再经过 `tools.execute` 的 `toolSet`/`tools.resolve`；dynamic restricted preset 只用于 maintenance/merge authoring”。
  2. 06 §7 “新接口/新代码”与 07 §4 PTC 行、07 §5 tools 行、03 §1.4 同步改写；03 §1.4 的 “review PTC/allowlist 改用 … dynamic restricted preset/ctx.ptcRuntime” 直接删掉 restricted preset 部分。
  3. 保留 frozen-prefix 执行器与 `review_done/review_wait`；PTC 程序内完成回执先按现有 control 实现，`structured_output` 仅作 maintenance/merge 的 spike 项（见 P1-3）。

### P0-3 一次性到位仍有条件性旧路径/延期项（与“不留双实现、不拆版本”冲突）

- 事实（文档自身矛盾）：
  - 05 §7 “`HOST_ROUTES`… | Typert 自挂载 spike + 真机 UI 全绿 | **逐步替换**；二进制/流保留 exact fetch”；05 §5.9 “通过前继续使用 exact `connection.fetch` 路由，**不删 client-kit 传输层**”；05 §8-S4 “Typert 只有在 spike 全绿并完成一次切换后才替换 exact fetch，**否则保留 exact fetch**”；05 §10 “不在同一发布里保留旧/新两条运行路径”。
  - 06 §6 “Typert Remote 仅在 spike 后；**exact fetch 暂留**”；06 §12 “Typert Remote 仅 spike 后”。
  - 03 §S4 “**不先删 exact fetch**；只有 Remote spike 全绿并完成切换后，才在 0.68.0 删除旧传输”——把切换条件化。
  - 05 §6.1 “旧域保留只读窗口 / 双读窗口后删 / 保留旧路由直到 Remote spike 通过”，与 03 §S5 “一次删旧接口/旧路径/旧生成物；不留兼容分支”、03 §1.4 “不保留旧路径”矛盾。
- 判定：这不是“spike 内部顺序”，而是**发布物可能带旧传输/旧数据路径**的延期决策；按用户“一次性到位、不考虑工作量”要求，应二选一并写死：
  - A. 把 Typert 自挂载/双 face 构建放进 0.68.0 发布门（spike 只是同一版本内先做，失败则修到通过；exact fetch 在切换后删除，二进制/流明确保留哪些 API）；
  - B. 明确 0.68.0 **不做** Typert 传输替换（删除“spike 后可换/保留 exact fetch”的条件表述），只保留 exact fetch 单一实现。
- 另：05 §9 验收第 1 项仍叫“0.68 兼容”、第 2 项叫“0.68.0”（05:248-249），是旧两版叙事残留，需合并为一条发布验收。

## 3. P1（必须改写）

### P1-1 `NodeFsPort` 名称与“HomeFence 不可替代性”表述纠偏

- 文档：05 §1/§3/§5.2/§7/§8-S3、06 §2/§16、07 §4 均把 `NodeFsPort` 当活代码抽象保留；05 §3 还说“不能替代 HomeFence 的跨进程 RMW”。
- 代码：活代码无 `NodeFsPort`（仅归档 `F:archive/dcr85-evolution/src/kernel/node-fs.ts:36`）；实际是 `evolutionIo` 注册表 + `nodeEvolutionIo()`（`F:evolution-core/src/io.ts:384-400`、`io-node.ts:31`，provider 行 `io-node.ts:42`）+ `HomeAuthority/HomeFence`（`F:evolution-core/src/authority.ts:1-16,24,411-437`；`home-fence.ts:1-10`）。跨进程互斥**就是**平台 `withFileLock`（`P:util/atomic-write/src/index.ts:6,258`）；家族不可替代的是 authority 的锁序/重入/lease/target-lock/失败记录语义（`authority.ts:120-282,337-480`）。
- 改法：全量替换 `NodeFsPort` → “`evolutionIo`/`nodeEvolutionIo`（Node fs 原子写）”；把“不能替代 HomeFence 的跨进程 RMW”改成“平台 `withFileLock` 只提供回调作用域锁；`HomeAuthority` 的锁序/重入/lease/target 锁与失败恢复语义才是家族不可替代部分”；06 §16 “不删 HomeFence/withFileLock”保留。

### P1-2 PTC 伪 child 在 0.3 已不可用：删除必须作为强制项，不允许“未完成例外”

- 文档：03 §S3 “PTC-only 伪 child 改为可用的平台 PTC seam，**或明确 0.68.0 未完成**（不能静默降级）”；05 §7 把 `review-child.ts` 替换写成有前置证明的条件项。
- 代码：`F:evolution-platform/src/review-child.ts:86-109` 使用 `ctx.sessions.create`/`Session.create`；0.3 两者都已移除（`P:core/session/src/session.ts:31` interface；`P:core/session-store/src/index.ts:656-711` 新 API）。旧伪 child 在 0.3 无法运行，所以“保留或不完成”不是选项；替换是必须的（现有 frozen-prefix 主 review 不受影响）。
- 改法：03 §S3/05 §7/06 §7 统一为“0.68.0 必须完成 PTC review 的 `ctx.ptcRuntime` 替换（真机验证）；无法完成即视为发布门未过”，删除“明确未完成”的逃生口。

### P1-3 `structured_output` 的适用面写错（review 不是 activation）

- 文档：05 §5.5 “`structured_output` 可作 review/maintenance 的完成回执（每 activation 单独附加），替代/补充 `review_done`/`review_wait`”；06 §7 同。
- 代码：`outputSchema` 是 activation 请求/结果字段（`P:subagent/subagent/src/types.ts:143-144,157-191,241-248`），review 是执行器自驱循环（`F:evolution-review/src/review-executor.ts:1-11,412-422`），不经过 `startActivation`。若把 review 改成 activation，等于接受 05/07 明确拒绝的“把 review 改成子 Agent 回合”。
- 改法：05 §5.5/06 §7 写清：`structured_output` 只用于 maintenance/merge 的 activation；review 保留 `review_done/review_wait`（PTC 用绑定函数或 control，native 用工具），不作为“替代 review 完成通道”的候选。

### P1-4 Typert/Remote 的能力面表述纠偏（避免按错误前提做传输设计）

- 文档：05 §2 “`api-remotes` 是编译期闭集，第三方不能改；session 事件/大流不走 Remote”。
- 代码：`api-remotes` 是转发事件**白名单**（`P:api/remotes/src/remote-events.ts:36-66`），第三方不能改这个包为真；但白名单里明确包含 `api-session/activity|added|removed|status` 等 session 事件，客户端通过 `ctx.remote.$on` 接收（`P:typert/protocol/src/types.ts:619-637`）；大流另有 Gateway mux（`P:api/gateway/src/stream-server.ts:57`）。方法面是包级 `@Remote` + typert 产物 + `$mount` 扩展（`P:typert/protocol/src/types.ts:626`），并非全平台编译期闭集。
- 改法：改为“平台自带 `api-remotes` 的**转发事件白名单**是静态闭集，第三方不能改；Remote 方法由各包 `@Remote` + typert 产物注册，第三方只能通过自挂载 `$mount` 接入自己的 contribution，并承担双 face 构建”；把“session 事件不走 Remote”改为“大 payload 走 Gateway 流式 mux，不经 unary Remote 调用；白名单内的 session 生命周期/活动事件走 `$on`”。

### P1-5 数据迁移窗口与“一次删旧路径”的口径统一

- 文档：05 §6.1 保留“只读窗口/双读窗口后删/保留旧路由直到 Remote spike 通过”；03 §S5/§1.4 要求“一次删旧接口/旧路径/旧生成物；不留兼容分支”。
- 改法：定义清楚 0.68.0 的边界：**代码路径只保留新实现**；旧数据在首启一次性迁移，旧文件/旧 head 仅作只读备份（不是代码双读），迁移失败不切 head、不静默重置。把“双读窗口”“保留旧路由”从 0.68.0 目标里删掉（或明确标注为“仅备份保留，代码不读”），否则与一次性到位直接冲突。

## 4. P2（措辞/证据等级/小错）

- P2-1 `ctx.fs` 的 `observe`：0.3 无此方法，应为 `watch()` + `fs/observed` 事件（`P:fs/fs/src/index.ts:104,121-132`）；05 §2、§5.8 改写。
- P2-2 sessionQuery 全文检索：base 与 web-app **默认禁用**（`openAt: never`，`SESSION_QUERY_SEARCH_DISABLED`），不是“可能禁用”；05 §2/06 §4/§9/§11 的降级验收按“默认禁用”写。
- P2-3 `cordisInspect` 装配面：web-app 与 **sdk-app** 有，headless/acp-app 没有；05 §2/§5.11 改“SDK 也可能没有”。同时注明内置 provider 是固定首方集合，家族 inspect provider 是 `ctx.cordisInspect.register` 的新增（`P:extensions/cordis-host-runner/src/inspect-registry.ts:110`），只在该 profile 可用。
- P2-4 `inject` 当前行为描述：07 §1.2 说“不再声称 debug-only”，但运行时告警仍是 `(debug-only)`（`F:evolution-review/src/index.ts:496-497`）；delivery 注释只说“兼容路径”（`F:evolution-review/src/delivery.ts:12-19`）。改写为“代码中 delivery 视为兼容行，运行时告警仍是旧文案；0.68.0 保留配置/行为，不改文案或同步改文案（二选一写明）”。
- P2-5 “0.3 不再支持 React 18”：peer/依赖声明是 ^19.3.1（`P:packages/client/ui-react/package.json:46-47`、root `@types/react ~19.3.2`），未找到装载期硬拒证据；改成“0.3 客户端运行时/类型面是 React 19.3，家族 18.2 manifest 必须整体升级”，删除“不再支持”的绝对化。
- P2-6 07 §1.1 不变量 #4“不创建伪 Agent/Session”与 07 §4 PTC 例外：明确“该条只约束 aux 主 review；PTC fallback 的伪 child 在 0.68.0 删除，替换为 ptcRuntime（见 P0-2）”。
- P2-7 `tools.execute` 的 `signal`：0.3 `ToolBatchInput` 无 `signal` 字段（`P:core/tools/src/registry.ts:52-78`），现有 review/native 端口签名带 `signal`（`F:evolution-review/src/review-executor.ts:92-99`）；迁移时需确认取消语义走哪里（agent/executor 还是 wrapper）。05/06 未提，建议在 06 §7 验收中加“取消仍能及时终止工具批”。
- P2-8 05 §2 “平台表单自动生成不是所有部署/客户端都默认开启”：未在 0.3 源码找到“关闭生成”的开关；`configForms` 是 client 服务、Host 只出 schema（`P:client/ui-settings/src/client/config-form.ts`）。删掉该括注或给部署证据。
- P2-9 `storageDomain` 的“无迁移 runner”：有域版本门禁、`compatibleVersions`、坏记录备份/隔离（`P:storage/storage-domain/src/spec.ts:34-70`、`src/index.ts:120-142`），只是没有版本间转换 runner；写成“无版本间数据转换 runner（只有版本门禁与坏记录隔离）”。
- P2-10 “家族 SkillProvider 的 rank shadow/过滤”验收：05 §9-4 只要求“rank shadow 生效”，需要加 web-app/headless 两种装配矩阵（见 P0-1），否则验收无法覆盖跨层覆盖。

## 5. 07 `reviewMode:'aux'` 专项核对（lead 指定）

结论：**07 §1/§2/§3 的核心事实全部成立**；仅 P2-4/P2-6 两处措辞需修。

| 07 断言 | 代码证据 | 判定 |
|---|---|---|
| 默认 `reviewMode='aux'`；`inject` 是兼容/调试模式 | 默认值 `F:evolution-review/src/index.ts:178`；`reviewWakeInject` 默认 true `:192`；delivery 注释 inject 不复用前缀、`cacheReadTokens≈0` `F:evolution-review/src/delivery.ts:12-19`；运行时告警仍写 debug-only `index.ts:496-497` | 正确（文案矛盾见 P2-4） |
| 冻结父前缀：captureReviewBoundary 冻结 sessionId/boundarySeq/turn/header/messages/toolHistory；`boundarySeq` 为 next-event seq；`session.seq !== seq` 拒绝 | `F:evolution-review/src/review-executor.ts:25-40,53-78`；`F:evolution-review/src/index.ts:814-818,884` | 正确 |
| 边界在 completed-turn 的同一 state 事务中冻结；执行器不重读 live Session | `F:evolution-review/src/index.ts:847-889`（注释 `:847-851`）；`F:evolution-review/src/review-executor.ts:4-5` | 正确 |
| 父前缀缓存复用：请求由冻结 messages/tools/toolHistory 组装，native 只在尾部追加 review tools 的 tool-addition 与 instruction；不 append 父 Session | `F:evolution-review/src/review-executor.ts:349-391`；`F:evolution-review/src/review-tool-channel.ts:24,44-58` | 正确（真实 cacheReadTokens 需真机读数，验收要求合理） |
| review 工具用 REAL parent Agent，权限/审批正确 | `F:evolution-review/src/review-executor.ts:80-84`；`review-tool-channel.ts:54` | 正确（aux；PTC fallback 有伪 child 例外） |
| 阈值/加权：10/10、substantive 3 工具或 200 用户字符或 500 agent 字符、每次完成 turn 活动加权+至少 1、signal 命中 +1、lastTurn 去重 | `F:evolution-core/src/constants.ts:124-136`；`F:evolution-core/src/signals.ts:212-247` | 正确 |
| 触发只置 debt，不 mid-task；完成 turn 才 deferred cadence；completion 通道 20 累计工具 + 完成 turn，每会话一次；同一完成 turn 不会双通道 | `F:evolution-review/src/index.ts:896-940`（`:904-910` 的 return 阻断 completion；`:917-923` 非完成只告警；`:929-940` completion 一次性） | 正确 |
| 计数清零在消费点（注入/deferred 交付的同一状态事务）；未结 notice settle 重启窗口 | `:868-889`（`resetOnFire:false` + 完成 turn 在同一事务清零）；`:855-857`、`:657-661`（settleNotice） | 正确 |
| 未结 notice 的回合不计数、不重复投递；`reviewWakeInject=true` 用唤醒 followup | `:838-857`、`:1057`；`reviewWakeInject` 默认 true `:192` | 正确 |
| 只对带家族模型行的会话生效（`sessionAudited`/`sessionScoped`） | `F:evolution-review/src/index.ts:810-813`（subagent/background 跳过、无 agent 跳过）+ sessionScoped 逻辑在 review 行；07 语义不变要求成立 | 正确 |
| `inject` 会 append 父 Session、`cacheReadTokens≈0` | `delivery.ts:12-19`（注释“does not reuse a branch/background prefix”）；`index.ts:496-497`（inject runs in parent session） | 正确（作为兼容模式事实） |

## 6. 一次性到位专项检查

| 检查项 | 现状 | 判定 |
|---|---|---|
| 是否还有 0.68/0.69 两版叙事 | 00/03/05 §8/06 §18 已改为“只发 0.68.0、内部 S1–S6”；未发现“先发兼容版再重构”的正文 | **通过** |
| 是否还有条件性旧路径/延期项 | Typert（“spike 后才切/否则保留 exact fetch”）、数据窗口（“双读窗口后删”）、PTC（“或明确未完成”）、4 条 route（“若 Typert spike 通过再迁”） | **未通过**（P0-3/P1-2/P1-5） |
| 是否还有双实现/双写 | 文档层面明确禁止“RunRegistry 与 jobs 双写”“pending 双写”“projection 与账本双写”；但 Typert 条件项允许 0.68.0 保留旧传输（单实现但等于推迟重构） | **部分** |
| `06 §17` 测试/门禁是否真实平台基座 | 平台 testkit 包存在（`P:test-support/{agent-loop-testkit,tool-testkit,session-snapshot,loader-smoke}`、`dsh-client-test-runtime` 依赖名）；家族 mountGraph 存在 | **通过** |
| 阶段是否只作为同版本内部顺序 | 05 §8/06 §18/03 §2 均声明“不是发布版本”；但 05 §9 验收仍留“0.68 兼容”项 | **部分**（P0-3 末条） |
| 工作量/排期是否仍被当裁剪理由 | 03 §5 明确“不把工作量/排期作为裁剪功能的理由”；05 §3 头注释已删“10–14 周”措辞 | **通过** |

## 7. 判定与 leader 应改条目

### 7.1 对用户四条要求中第 2 条的判定：**部分符合**

符合的部分：
- 已按“一次性到位”重排为同版本 S1–S6，明确不拆兼容版/重构版、不保留旧/新双路径（00:11、03:3-5、05:3、06:5）。
- 事实所有权划分（家族保留跨会话/durable/审计事实；平台接管派生读模型/公共机制；“只删已证明等价的重复”）符合根治方向（05:9-15、§3、§7）。
- 明确拒绝伪根治（jobs 换 RunRegistry、approval 换后台 pending、ctx.fs 写 home、删家族 provider），并用真机/证据门控删除（05 §7、§9、§10）。
- 行为不变量有了独立合同（07），且核对为真（§5 表）。

不符合的部分（根治性缺口）：
1. P0-1：rank shadow 的跨层失效意味着“保留 SkillProvider”的理由不成立，方案没有给出**同层装配/配置**的根治方案；照当前装配会悄悄丢家族发布策略。
2. P0-2：PTC review 的 allowlist 机制写错轴（把 subagent 的 restricted preset 套到自驱 review），会让 PTC review 迁移方案不可实现。
3. P0-3/P1-5：Typert 与数据窗口仍以“条件/窗口”形式留在发布目标里，属于把重构推迟/留兼容尾巴，不是“一次到位”。
4. P1-1：`NodeFsPort` 是归档符号，说明部分设计仍从旧文档/旧命名出发，不是从当前代码结构出发。

### 7.2 对用户第 4 条的判定：**部分符合**

已核对为真的关键平台事实（择要）：Session type-only/无 create/readEvents 异步（且 deriveMessages/toolHistory/requestHeader/seq 仍在，07 边界方案可行）；tools 单参/无 when/resolve/restrict scoped/guard 只拒绝/presentation 四件套；jobs 进程内/owner-live/wakeup/unowned；storageDomain 内存权威/无跨表事务/无索引/版本门禁；subagent startActivation 无 child Agent/spawn-preset/fork-no-preset/并发 8；preset readDocument/register/resolve/mount + bundle patch 覆盖；approval open-turn/userQuestions 拒 subagent；commands 扁平；React 19 + `plugins.detail.section` 仍存在；bundle patch string\|string[]；`ctx.cordisInspect` 真实且有 register；sessionQuery 默认禁用全文；19 端口/规模数字/19 包/platform-line/ctx.root.loader 阻断均一致。

不符/需修正的断言：P0-1（rank/层）、P0-2（PTC allowlist）、P1-4（api-remotes/session 事件）、P2-1（fs.observe）、P2-2（sessionQuery 默认）、P2-3（inspect SDK）、P2-5（React 18 支持）、P2-4（inject 文案）、P2-9（迁移 runner）。

### 7.3 leader 应改条目（按文档定位）

- **05**
  - §5.1 第 1–3 条（05:94-99）、§3 “不能删”第 3 条（05:54）：按 P0-1 改写“rank shadow”为条件化说明 + 同层装配方案；§5.1 末条（05:109）“低优先级/降级”改成“同层低 rank 或不同根”的条件。
  - §5.5 第 2 条（05:135）：按 P0-2 改写（删除 restricted preset 管 allowlist；ptcRuntime + bindings）；第 4 条（05:137）：按 P1-3 限定 structured_output。
  - §5.8/§5.2/§1/§3/§7 的 `NodeFsPort`（05:11,55,66,113,156,233）：按 P1-1 全部替换。
  - §2 行 30/32/33（05:30,32,33）：fs observe、inspect SDK、api-remotes/session 事件按 P2-1/P2-3/P1-4 修改。
  - §8 S2/S4（05:240,242）、§7 Typert 行（05:225）、§5.9（05:164）、§10（05:266）：按 P0-3 收敛为“同一发布内完成或明确不做”。
  - §6.1（05:206-218）：按 P1-5 统一迁移窗口口径；§9 第 1/2 项（05:248-249）合并。
  - §7 `review-child.ts` 行（05:229）、03 对应项：按 P1-2 删除“未完成”逃生口。
- **06**
  - §1（06:13-15）与 §15（06:167-169）：同步 P0-1/P1-1。
  - §7（06:78-81）：同步 P0-2/P1-3；§6（06:68）/§12（06:134）Typert 条件项按 P0-3 收敛；§10（06:113）“若 Typert spike 通过再迁”同步。
  - §2/§16（06:25-26,176-180）：NodeFsPort 名称。
- **03**
  - §1.4（03:12）PTC allowlist 表述；§2 S3（03:38）删除“或明确未完成”；§2 S4（03:43）Typert 条件；§2 S5（03:49-50）与 05 §6.1 统一；§3 发布门（03:56-62）补 web-app/headless 两种 skill 装配矩阵与 PTC 真机项。
- **07**
  - §1.1 不变量 #4（07:23）加 aux 限定；§1.2（07:31-32）inject 文案（P2-4）；§4 PTC/SkillProvider 行（07:84,86）（P0-2/P0-1）；§5 tools 行（07:102）与 NodeFs 行（07:87）同步。
- **00**
  - 硬阻断/迁移原则中的 “NodeFs+HomeFence”“rank/filter”“0.3 不再支持 React 18”（00:19,26,33）按 P1-1/P0-1/P2-5 措辞修正；其余一次性到位的表述保留。

## 8. 复核边界

- 本报告是**静态源码核对**，未跑 0.3 宿主、未跑 family full/真机；P0-1 的最终判定建议用真机矩阵证明（web-app fresh profile vs headless：同名技能、legacy frontmatter、行级 include/exclude、写后同步刷新四项各测一次）。
- 平台-家族版本对照：0.3.0-rc.1（new）与 0.2.2-rc.5（old）已分别读取；家族工作树为 0.67.0（与已发布基线一致）。
- 本文件是唯一新增文件；未改 00/03/04/05/06/07、未改代码/配置/tag。
