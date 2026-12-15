# 03 · 独立红队复核（0.68.0 一次性迁移版：00/03/05/06/07）

> 复核对象（当前磁盘版本）：`00-执行摘要.md`、`01-平台接口全量变化.md`、`02-插件消费面与破坏点.md`、`03-迁移执行清单.md`、`04-验证记录.md`、`05-宏观重构设计-平台原生.md`、`06-功能与代码迁移矩阵.md`、`07-功能保持与行为不变量.md`
> 硬要求（本轮，覆盖旧口径）：**只发 0.68.0，一次性到位；不拆兼容版/重构版；token 充足，不考虑工作量/排期。**
> 方法：不预设 05/06/07 正确；只读源码（插件 `D:\dsh\dsh-evolution-mirror\packages`，19 个发布包 + umbrella；平台 0.3 源码 `_lab\audit3\...\deepseek-harness-dsh-v0.3.0-rc.1`），抽查 12 个设计决策对到 file:line。未做真机 E2E（04 §6 自己声明），本文判"文档 vs 代码事实 vs 硬要求"。

## 0. 判定

**需局部修订。** 单一发布骨架已经对齐硬要求（`00:9-11`、`03:3-5`、`05:3`、`06:5`），07 的行为合同（`07:1-6`）也把 review 六机制写清了，比上一版好一大截。但仍有 4 个 P0 会让 0.68.0 发布门（`03:52-62`）无法通过，或让验收必然返工：发布门与"允许未完成"自相矛盾、运行状态仍要求 jobs/ui-jobs 双事实、skill provider 的 rank shadow 在 0.3 web 不成立却仍是不变量、迁移/回滚仍只有表格没有实现。其余为 P1/P2。

## 1. P0（发布门之前必须改掉，否则 0.68.0 发不出去或发出即返工）

### P0-1 发布门与"允许 PTC 未完成"自相矛盾，且 PTC 伪 child 的终态在 05/06/07 三处三说

- 03 定义 0.68.0 只有一个发布门，"全部通过才 tag/publish"（`03:54`），任一项失败"修到全过再发，不降级"（`03:68`）；07 结尾同义（`07:119`）。但同一份 03 的 S3 又写 PTC-only 伪 child "改为可用的平台 PTC seam，或明确 0.68.0 未完成（不能静默降级）"（`03:38`）——在一次性发布里，"明确未完成"不是可接受终态，它与门禁直接冲突。
- 更糟的是三份文档对同一条路径给了三种终态：
  - 05：伪 child 只在 PTC 回退分支，"用 `ctx.ptcRuntime.run(...)` 替换"（`05:135`）；
  - 06：`review-ptc-channel` "删除伪 child，直接调 ptcRuntime + allowlist"（`06:80`）；
  - 07：把"仅 PTC-only 分支创建伪 child"写成**保持不变量**（`07:84`），同时 §1.1 不变量 4 又要求"不创建伪 Agent/Session"（`07:19`）。
- 这是实质设计缺口，不是措辞：`ptcRuntime.run` 的请求只有 program/bindings/cwd/timeout/signal，**没有 agent/session 字段**（`packages/ptc-runtime/ptc-runtime/src/types.ts:79-123`、`index.ts:181`），而伪 child 存在的目的正是让 PTC 的 `tool/ptc-dispatch*` 帧不写父 Session、并作为真实 scoped context 选 executor（`packages/evolution-platform/src/review-child.ts:4-12,82-124`）。删除伪 child 后 dispatch 归属/执行器选择必须另给设计，三份文档都没写。
- **要求**：先定唯一方案（保留伪 child？还是 ptcRuntime + 显式 dispatch 记录？），05/06/07/03 四处改成同一句话；03:38 的"或未完成"必须删掉，否则发布门是假的。

### P0-2 运行状态仍是双事实：03:74 禁止运行状态双路径，05:163 仍要求 ui-jobs

- 03 明确"不保留旧/新 Session/tools/传输/**运行状态**双路径"（`03:74`）；07 也要求 UI"无第二套运行状态"（`07:94`）。但 05 的 UI 目标仍写"运行中工作：用 `sessionPanelActivities` + `ui-jobs` 展示；不要自建第二套'运行中名单'"（`05:163`），§5.6 仍保留 jobs 镜像选项（`05:143-144`），验收仍留"jobs：若使用"（`05:254`），06 §8 也把 `sessionPanelActivities` 写成展示面（`06:90-91`）。
- 代码事实此前已核：jobs 的 owner 是 Session 且 live Agent 销毁时 cancel/await，unowned 无 fence，`start` 在无 attached controller 时拒绝（`packages/jobs/jobs/src/types.ts:189-196`、`jobs/src/index.ts:58-79`）；RunRegistry 的语义是**活过一次交互**、跨重启恢复（`packages/evolution-core/src/run-registry.ts:4-10,25-27`）。把 durable run 镜像成 job 会在会话销毁时被平台取消（owned）或无主可见/无唤醒（unowned）；且 `ui-jobs` 只渲染 `jobs.state` 的 JobView 行（`packages/client/ui-jobs/src/client/index.ts:76-93`），重启后 jobs 为空而 RunRegistry 有 foreign running 行，两套名单必然不一致。
- **要求**：删 `05:163` 的 `ui-jobs` 目标、删 `05:143-144` 的 jobs 镜像选项、删 `05:254` 的"若使用"；运行中展示改为 `sessionPanelActivities` + 家族 host 数据源的单一 activity（该服务就是通用中间件，`packages/client/ui-session-panel/src/client/activities.ts:1-4,64-120`），并在 06/07 写"RunRegistry 是唯一运行事实"的断言。

### P0-3 skill provider 的 rank shadow 仍是不变量，但它在 0.3 web 上不成立

- 07 把"SkillProvider：rank 390 shadow；`evolution/skill-mutated` 同步 invalidate；行级 include/exclude/invocation"列为不可变行为（`07:86`）；05 保留理由仍写"`rank 390` 的 shadow（平台 filesystem 是 400）"（`05:96`），验收要求"家族 provider rank shadow 生效"（`05:251`）；06 §1 同样（`06:12-16`）。
- 0.3 代码事实：skill registry 是**分层**的，"A read merges the global layer with the viewing scope's chain — the nearest layer's entry wins a duplicate name outright, and the rank order decides duplicates only within one layer."（`packages/skill/skill/src/index.ts:366-373`；注册进调用者 scope 的层，`:411-449`）。web-app 禁用了 host 面 `skill-filesystem`、由每个 preset 自挂（`packages/bundle/web-app/cordis.patch.yml:637-650`；`presets/cordis.patch.yml:123-127`、`presets/ptc.patch.yml:37-38`、`presets/standard.patch.yml:37-38`），且 preset 未关默认根（`includeDefaultRoots` 默认 `true`，`packages/skill/skill-filesystem/src/index.ts:109`）；家族 catalog row 挂在 PROFILE-ROOT（`packages/evolution-all/cordis.patch.yml:5,89-92`），进 global 层。
- 结论：0.3 web 上 preset 层的 filesystem 会无条件压过 global 层的家族 provider（同名技能），390 vs 400 的 rank 比较不发生；家族 provider 的"同步 invalidate"只对 preset filesystem 看不到的技能有效，watcher 延迟窗口在用户可见目录里重新出现。**07:86 这条不变量在 0.3 web 上无法通过，05:251 的验收必红。**
- **要求**（二选一，写进 05/06/07）：把家族 provider 也挂进 preset 层（家族 preset patch 行）；或承认平台 filesystem 为唯一目录源、删 rank shadow/同步 invalidate 的理由与验收。只改文档措辞不改装配，等于留一个假不变量。

### P0-4 数据迁移/回滚仍是表格 + 承诺，发布门第 5 条过不了

- 03 把数据门压给 05 §6.1（`03:49,60,67`），05 §6.1 承诺 unit-store 16 域"`SCHEMA_VERSION` bump + 逐域迁移函数；旧域保留只读窗口；`migrate state` 命令保留；迁移失败不切 head；回滚恢复 home 备份"（`05:211`），并立硬规则"删除旧域/侧车/迁移命令必须等迁移窗口结束"（`05:218`）。
- 代码事实：unit-store 只有全局 `SCHEMA_VERSION = 1`，head/commit 版本不符直接抛 `StoreCorruptError`（`packages/evolution-core/src/store/store-kernel.ts:37,107,147`），**没有逐域版本、没有迁移 runner、没有只读窗口**；16 域只是 `STORE_DOMAIN_IDS` 字符串表（`store/types.ts:13-30`）。现存唯一"state 迁移"是旧 storage-domain 三表 → 文件 StateStore 的单向迁移（`packages/evolution-core/src/state/migrate.ts:1-7`），不是 05 §6.1 描述的东西。家族没有通用 home 备份/回滚命令，`backup` 只在 merge 的 pre-1b/ops 流程（`packages/evolution-merge/src/domain/pre-1b-backup.ts:90`、`ops-backup.ts:174`）。
- 一次性大迁移 + 无迁移/回滚实现 = 发布门第 5 条"旧数据迁移/回滚实测"（`03:60`）不可能通过，且失败就是用户数据。**要求**：先在 05 §6.1 落成可执行设计（逐域版本位、每域迁移函数与顺序、失败不切 head 的写路径、备份/恢复命令、回滚演练），再谈门禁；不能把"必须先设计"（`05:205` 标题）当已经设计。

## 2. P1（必须补齐，否则功能受损或返工）

### P1-1 17 项矩阵仍不是"每个功能"的验收基线；authority 一行完全没有归属

- 06 仍是 17 个领域段落（`06:7-192`），而 bundle row（`capability.ts` entries，权威功能行）有 30+ 项。06 没有这些 row 的独立行：`evolution-authority`（`packages/evolution-core/capability.ts:5`）、`evolution-policy`（`:52`）、`evolution-core-runtime`（`:15`）、`evolution-state`/`-state-domain`/`-state-storage`/`-state-store`（`:63,73,83,93`，仅被 §16 笼统合并）、`evolution-threat`（`packages/evolution-activity/capability.ts:60`，只在 §9 三个词里）、`evolution-feedback`/`learning-graph`/`replay`（`capability.ts:18,31,47`，§9 一行合并五个功能）、`skill-usage`（`packages/evolution-skill-discovery/capability.ts:39`，仅 `06:103` 一笔带过）。
- 07:80-96 的行为表补了不少（threat/policy/skillUsage 有行），但同样是合并行、没有"0.3 接口/代码 owner/迁移动作/验收断言"四件套；`evolution-authority`（`evolutionMutationAuthority`：变更租约/fence/锁）在 06/07 没有独立行（grep 无命中，只有 HomeFence 的散见引用）。发布门 `03:58` 列了功能清单，但矩阵无法证明"每行都迁了什么、删了什么、怎么验"。
- **要求**：06 改为按 bundle row 的全集矩阵（补上列 row，尤其 authority）；每行四件套；07 行为表与 06 行一一对齐（谁是不变量、谁是迁移动作）。否则门禁"功能全链路"只能靠人肉记，无法审计。

### P1-2 review/PTC/回执三处未决：structured_output 用不用、主 review 用不用子 Agent

- 05 说 `structured_output` "可替代/补充自定义 `review_done`/`review_wait`；先 spike 再定"（`05:137`）；06 直接写"review 结果通道用 `structured_output` 或现有 control"（`06:80`）；07 写"`review_done/review_wait` 或 `structured_output` 语义等价"（`07:84`）。一次性方案里不能把"再定/或"留到发版前；并且改 review 结果通道会动 07 §3 的 notice/queue 未结窗口与 summary 身份（`07:65-72`、review-notice 的 summary PREFIX 判定 `packages/evolution-review/src/review-notice.ts:82-95`）。必须二选一并在 07 增加"result 通道/notice 身份不变"的断言。
- 同时 PTC dispatch 归属（见 P0-1）与 `spawn+preset`/`fork` 的取舍要写在同一处：平台在 provider `inheritsParentContext` 时拒绝 `agentPreset`（`packages/subagent/subagent/src/index.ts:659-663`），家族 readiness 也是"spawn + 无父上下文 + agentPreset 能力"三条件（`packages/evolution-core/src/subagent/readiness.ts:22-29`），kernel 实际用 `provider:'spawn'` + restricted preset（`packages/evolution-core/src/subagent/kernel.ts:106-112`）。"PTC 父历史 + dynamic restricted preset"不能同时宣称。

### P1-3 07 的行为契约基本对，但有两处会误导实现

- `07:101` 的对策建议"用新 `Session` 接口的 `deriveMessages/toolHistory/requestHeader/snapshotEvents` 或平台 `sessionData`"：这些方法确实存在（`packages/core/session/src/session.ts:189,203,223,90,107`），但 `snapshotEvents` 在 0.3 已标 deprecated，"new calls are prohibited"（家族 `packages/evolution-core/src/session-projection.ts:4-6` 直接引用该政策），01/02 也把它列为待改点。07 不应把 deprecated 面写成可选路径，删掉它。
- `07:19` 不变量 4"不创建伪 Agent/Session"与 `07:84`"PTC-only 分支创建伪 child"同文矛盾（见 P0-1）；要么把 4 改成"主 review 不创建；PTC-only 的伪 child 见 §4 决策"，要么等 PTC 方案定稿后统一。
- 其余抽查通过：`07:40` reviewSkillInterval/内存间隔默认 10（`packages/evolution-core/src/constants.ts:124-125`）、`07:42` substantive 3/200/500（`:134-136`；`signals.ts:220-223`）、`07:43` 活动加权 `max(1,toolCalls)`/信号 +1（`signals.ts:230,235`）、`07:44` 同 turn 去重（`signals.ts:218`）、`07:46` resetOnFire=false 消费点清零（`signals.ts:240-245`；消费侧清零 `packages/evolution-review/src/index.ts:881-882`）、`07:13` boundarySeq 是 next-event seq 且 `session.seq !== seq` 拒绝（`packages/evolution-review/src/review-executor.ts:28,65-72`）、`07:11`/`07:14` reviewMode 默认 aux 与 inject 是 cache≈0 回退（`review/index.ts:178,355,471`；`delivery.ts:12-19`）。

### P1-4 客户端传输终态仍未一次定死（"逐步替换"与"一次切换"并存）

- 03 说"不先删 exact fetch；只有 Remote spike 全绿并完成切换后，才在 0.68.0 删除旧传输，且一次切换，不并行两套"（`03:43`），05:242 同义；但 05:69 还写"Typert Remote 在 spike 通过后**逐步替换** exact routes"、05:164 "通过前继续使用 exact ... 不删 client-kit 传输层"、05:225 "**逐步替换**；二进制/流保留 exact fetch"，06:69 "UI 数据契约**逐步迁移**，不先删 transport"。一次性发布不能同时接受"逐步"和"一次切换"。要么本次全量迁 Remote 并删 client-kit `generated/route-client|fallbacks|states|routes|contracts`（39 文件/6.6k 行），要么明确 exact fetch 是终态并从 05/06 删掉 Remote 迁移项；"逐步"字样清零。

### P1-5 core 33k 拆包仍无映射，且没用仓库已有的层模型

- 05 仍只写"先按 170 文件拆成 `core-domain`/`core-store`/`core-composition` 的内部模块，再决定是否物理拆包"（`05:81`）。实际：`evolution-core/src` 是 125 个根文件 26,848 行 + 7 个子目录 6,148 行，最大单文件 `skill-store.ts` 4,983 行；仓库已有 4 层 `layers.json`（primitives/io/state/skill，`packages/evolution-core/layers.json`），方案完全没引用。一次性方案里这要么是"删除项"（明确不做物理拆包，只保留层约束），要么给逐文件归属表；否则是不可验收的口号。

### P1-6 `storageDomain` 单进程可见性 vs 两平面 pending 未决策

- 05 保留 pending 在平台 `storageDomain` 三表（`05:151,198`），03 也把 pending 当保留功能（`03:36`）。平台自述"Single-process change visibility — `domain/changed` is an in-process event; a second host process or a reconnecting GUI observes no changes until the cross-process revision pattern lands"（`packages/storage/storage-domain/README.md:88,146`）。家族是两平面共享一个 `DSH_HOME` 的产品（RunRegistry 专门用文件索引 + owner lease 解跨平面，`run-registry.ts:15-27`）。一次性方案要么给 pending 换跨进程介质（HomeFence 文件），要么明确接受并写两平面验收；不能只写"保留"。

## 3. P2（准确性/口径，改起来便宜）

1. **01 §3.3 的服务分类与计数是错的**：说"39 个探针；扣除 13 个家族服务后，26 个平台服务"（`01:41`），但探针表 family 实际 14 行（`packages/evolution-core/src/capability-services.generated.ts:24-37`），39−14=25；列出的名字也只有 25 个。其中 `skillUsage` 是家族 `evolution-skill-discovery` 提供（`packages/evolution-skill-discovery/src/usage/index.ts:88`），`memory` 是 `evolution-memory` 提供（`packages/evolution-memory/src/index.ts:95`）；C3 生成表却把两者标 `kind:'platform', required:true`（`capability-services.generated.ts:40,47`），会让 doctor/能力门禁把家族服务当平台必需项。02 §1.2"全部名字在 0.3 存在"因此是自证。
2. **`05:96` "平台 filesystem 是 400" 不准确**：平台按 source 发 rank 100/200/300/400/500/600（project-dsh/project-agents/custom/user-dsh/user-agents/bundled），400 只是 user-dsh 根（`packages/skill/skill-filesystem/src/index.ts:59-70`）。这是 P0-3 的引子：把单根 rank 当整个 provider 的 rank。
3. **`05:94` "平台 filesystem 没有同步 invalidate" 表述错误**：平台 provider 有 `invalidate()`、有 SkillWatchManager，由 `fs/observed` 等触发（`packages/skill/skill-filesystem/src/index.ts:203,290,417-465`）。真实差异是触发源与层级，不是"没有"。
4. **量与文件数漂移**：06 写 merge 113/10.9k（实际 120/11,127）、review 10/3.0k（13/3,178）、curator 6/2.6k（7/2,643）、commands 27/7.7k（28/7,738）、ui 53/7.0k（56/7,065）；05:81 写 170 文件（171）。按实测刷新或删数字。
5. **`03:22` 写"26 个 `evolution*` entry 可挂载"与"不写固定总数"（`05:249`）口径打架**：04 §5 自己说 bundle 声明 31 行（host 24 行）、dump 出现 26 个 id；门禁应写"命名行清单全 active"，不写 26。
6. **00:32 参数名与代码不一致**：`completionMinToolCalls` 实际参数 id 是 `skillReviewCompletionMinToolCalls`（`packages/evolution-core/src/params.ts:174`），默认 20（`constants.ts:133`）；文档用名要统一，避免迁移时改错键。

## 4. 抽查的 12 个设计决策（文档 vs 源码）

| # | 决策（文档位置） | 源码验证 | 判定 |
|---|---|---|---|
| 1 | 只发 0.68.0、一次性到位（00:9-11；03:3-5；05:3；06:5） | 文档已对齐；但 03:38 留"PTC 未完成"、05:69/225 留"逐步替换" | 骨架对，**P0-1/P1-4** 残留 |
| 2 | 运行中展示：sessionPanelActivities + ui-jobs（05:163；06:90-91） | jobs 是 Session owner 生命周期（jobs/types.ts:189-196；jobs/index.ts:58-79）；RunRegistry 要活过交互/重启（run-registry.ts:4-10）；ui-jobs 只渲染 JobView（ui-jobs/client/index.ts:76-93） | **P0-2** |
| 3 | 数据迁移/回滚按 05 §6.1（03:49,60,67；05:205-218） | store 只有全局 schemaVersion 严格拒绝（store-kernel.ts:37,107,147）；migrate 只旧三表→文件（state/migrate.ts:1-7）；无 home 备份 | **P0-4** |
| 4 | SkillProvider rank 390 shadow 保持不变（05:96,251；06:12-16；07:86） | 平台 skill 分层：nearest layer 无条件赢、rank 只在同层比（skill/src/index.ts:366-373,411-449）；web 由 preset 挂 filesystem（web-app/cordis.patch.yml:637-650；presets/cordis.patch.yml:123-127）；家族 row 在 profile-root（evolution-all/cordis.patch.yml:5,89-92） | **P0-3** |
| 5 | reviewMode:'aux' 父前缀冻结/缓存复用/无父 append（07:5-27；00:31） | 执行器冻结前缀、boundarySeq next-event、cacheMiss 读数（review-executor.ts:28,65-72,266-268,349-391）；delivery 的 inject 回退理由（delivery.ts:12-19） | 正确（真机读数门禁可执行） |
| 6 | 阈值/计数/清零/总结节点（07:34-78；00:32） | 默认 10/10/20/3/200/500（constants.ts:124-136）；活动加权、lastTurn 去重、resetOnFire（signals.ts:212-246）；消费点清零（review/index.ts:881-882） | 正确（07 抽查通过） |
| 7 | PTC 伪 child 用 ptcRuntime 替换（05:135；06:80；03:38） | ptcRuntime.run 无 agent/session（ptc-runtime/types.ts:79-123）；伪 child 为 dispatch 不写父会话+选 executor（review-child.ts:4-12,82-124）；07:84 又要求保留 | **P0-1/P1-2** |
| 8 | Typert Remote 与 exact fetch 的关系（03:43；05:69,164,225；06:69） | client-kit 五套生成物（39 文件/6.6k 行）；平台 $mount 需生成贡献（api/gateway/README.md:58） | **P1-4**（逐步 vs 一次切换） |
| 9 | 平台接管 sessionProjections / review 状态投影（05:12,120,193） | 五个 unit 已注册平台 sessionProjections（runtime/projections.ts:45-104）；review 状态是 state+lease 持久事实（review/index.ts:446-589），且 07 §2 要求计数跨重启/消费点清零 | 一半反了：投影已迁移，review 状态不可投影（P1） |
| 10 | pending 保留 storageDomain（05:151,198；03:36） | storageDomain 单进程可见（storage-domain/README.md:88,146） | **P1-6** |
| 11 | core 33k 拆 core-domain/store/composition（05:81） | 125 根文件 26,848 行 + 7 子目录 6,148 行；skill-store.ts 4,983 行；layers.json 4 层未引用 | **P1-5** |
| 12 | 平台事实：plugins.detail.section 仍存在 / React19 / Session type-only+异步 / tools 单参 / commands 扁平 / jobs in-process / subagents 默认 8 / storageDomain 无跨表事务 / RunRegistry 保留（00:13-20；05:22-37,161） | 全部核对通过：`ui-plugin-manager/src/client/index.ts:154-156`；`ui-react/package.json:46-47`、根 `package.json:293`；`session/src/index.ts:24`、`session.ts:99`；`tools/src/index.ts:168,273,583`；`commands/src/index.ts:285,315,328,361`；`subagent/src/index.ts:190-200`；`storage-domain/src/spec.ts:34-44`；`run-registry.ts:4-10` | 正确（仅 05:96/94 措辞需按 P2-2/3 修） |

## 5. Leader 应改的具体条目

1. **P0-1**：删 `03:38` 的"或明确 0.68.0 未完成"；在 05/06/07 统一 PTC 伪 child 终态（推荐：保留伪 child 只用于 PTC-only 且写明它不进父 Session；ptcRuntime 若替换必须补 dispatch 归属设计），并把 07:19/07:84 对齐。
2. **P0-2**：删 `05:163` 的 `ui-jobs`、`05:143-144` 的 jobs 镜像、`05:254` 的"若使用"；改 `sessionPanelActivities` + 家族 host 数据源的单一 activity；06/07 补"RunRegistry 唯一运行事实"断言。
3. **P0-3**：skill 方案二选一写死：家族 provider 挂 preset 层（改装配，并保留 rank/同步 invalidate 的论据只对同层成立），或删 rank shadow/同步 invalidate 的理由与 `07:86`/`05:251` 验收；同时修 `05:96`（rank 400）、`05:94`（invalidate）措辞。
4. **P0-4**：把 `05:205-218` 改成可执行设计（逐域版本位、每域迁移函数与顺序、失败不切 head、备份/恢复命令、回滚演练），或把数据门移出 0.68.0 门禁并明确本版不删除旧数据（两者只能选一个）。
5. **P1-1**：06 改按 bundle row 全集（补 evolution-authority/policy/threat/feedback/learning-graph/replay/skill-usage/core-runtime/state 子域/io-node/memory 两行/client seats），每行四件套；07 行为表与 06 行一一对齐。
6. **P1-2**：`structured_output` 与 review 结果通道二选一；在 07 增加"notice/summary 身份不变、未结窗口不变"断言；写出 spawn+preset vs fork 的取舍。
7. **P1-3**：删 `07:101` 的 `snapshotEvents` 选项；修 `07:19` 与 `07:84` 的矛盾。
8. **P1-4**：删 `05:69,225`、`06:69` 的"逐步"；明确本版终态是 Remote 全量切换还是 exact fetch 保留，并删掉另一条路径。
9. **P1-5**：基于 `packages/evolution-core/layers.json` 给 125 个根文件的归属映射与依赖方向，或明确"不做物理拆包、只保层约束"并删 `05:81` 的 170 文件说法。
10. **P1-6**：对 pending 的 storageDomain 单进程可见性给决策（换 HomeFence 文件或接受 + 两平面验收）。
11. **P2**：修 01:41 服务分类/计数与 C3 生成表 `skillUsage`/`memory` 的 `kind/required`（`capability-services.generated.ts:40,47`）；修 05:96/94 措辞；刷新 05/06 文件行数；`03:22` 不写"26"。
12. **发布门补充**：`03:54-62` 增加"每行功能 × 07 不变量"的映射检查，否则门禁 2/3 无法审计；同时保留 03:62/07:117 的独立复核 P0=P1=0。

## 6. 保留项（方向正确，无需重做）

- 单一发布与内部 S1–S6 顺序（`03:16-50`、`05:235-244`、`06:194-201`）；发布门与回滚边界（`03:52-68`）；07 的行为合同（`07:1-119`）——尤其是 aux 父前缀/缓存、阈值/清零、总结节点三节，代码核对通过，应按它做真机验收。
- 平台事实主干正确（见 §4 第 12 行）；`04` 的未验证声明（`04:112-121`）应继续约束方案，不得把"临时 patch 后宿主启动"当兼容证据。
