# 0.71.1 分组分步骤优化计划（依赖顺序、全量覆盖）

本文把 `TARGET-ARCHITECTURE.md` 落成可执行的优化计划。原则是：**组内紧耦合（同组任务共同修改同一批不变量/文件/状态机）、组间松耦合（只通过明确接口与验收物交接）、组间与组内顺序由依赖关系决定**。计划覆盖 `audits/0.71.1` 的 140 条编号 finding，以及报告中的未编号风险/技术债；无遗留。

## 1. 执行模型与分区

- 每个工作包（WP）内部的任务共享同一组数据/规则/状态机，按“**契约与测试 → 核心模型 → 适配/调用点 → 删除旧路径 → 验证**”递进。
- 工作包之间只依赖**接口契约或完成门**，不依赖对方内部文件。禁止两个 WP 同时改同一核心文件的不同部分；共享文件必须先由上游 WP 定义接口。
- 单点问题保持为独立批次 `S1`（后端/CLI/解析）与 `S2`（UI/配置显示），不被强行塞入核心 WP；但每个单点都有明确 WP 归属与完成门。
- 总目标不变：净复杂度下降；优先替换/删除旧实现，而不是叠加兼容层或按调用点加 if。

### 1.1 工作包总览与依赖

| WP | 名称 | 交付边界（供下游仅依赖此契约） | 直接依赖 |
|---|---|---|---|
| **WP0** | 契约与验证基线 | 真实平台类型 fixtures、Cordis/Loader 最小组合 harness、性质/回归测试矩阵、CI lane | 无 |
| **WP1** | 持久化内核与投影（Store v2） | 当前态表 + 单调 revision + 事务/CAS + 快照查询 + outbox/投影 + typed page 的 Store API | WP0 |
| **WP2** | 安全扫描边界（ThreatScanner） | 唯一的完整文本威胁扫描/规范化/二进制策略纯函数 | WP0 |
| **WP3** | 规则内核与写管线 | 唯一 PolicyEngine、路径/ID/根校验、EvidenceKey、MemoryBudget、WritePipeline API | WP0、WP1、WP2 |
| **WP4** | 迁移引擎 | 复用 Store/Domain 的 migrate CLI（plan/stage/verify/switch/rollback） | WP1、WP2、WP3 |
| **WP5** | 平台执行网关与任务生命周期 | 平台 ACL：LLM/Subagent/Jobs/Session projection/生命周期；typed Gateway | WP0、WP1 |
| **WP6** | 配置/服务生命周期与共享契约 | SettingsRegistry 单一源、生成 schema/client/i18n/DTO、真实结果类型与配置消费者清单 | WP0、WP1、WP3、WP5、WP7、WP8（部分内部步骤可提前设计，完成门在后） |
| **WP7** | Review 状态机 | Review reducer/Coordinator、plan trigger/one-shot/notice/executor deadline 一体化接口 | WP1、WP2、WP5 |
| **WP8** | 审批/Merge/Curator/Maintenance 状态机 | 统一 Proposal/decision 边界、业务 reducer、run 结果/队列/审批语义 | WP1、WP2、WP3、WP5 |
| **WP9** | Client/UI | 只消费 WP6/WP7/WP8 的 typed DTO 与平台 ConfigForms 真实返回值；资源 store/动作状态/超时 | WP6、WP7、WP8 |
| **WP10** | 发布门禁/生成器/真实集成验证 | 门禁修正、rehearsal/断言/预算修复、生成物复现、真实浏览器/CUA/registry 验收矩阵 | WP0（修复可先做；最终真机验收依赖 WP1–WP9、WP11） |
| **WP11** | 收敛删除与架构收尾 | 删除重复实现、死代码、旧兼容面；最终依赖规则/预算/独立复核 | WP1–WP10（删除项以各 WP 新实现就位为前提） |
| **S1 / S2** | 22 条单点批次 | 各自局部修复 + 边界测试，不引入共享抽象 | S1：WP0；S2：WP0、WP6、WP9 |

### 1.2 波次拓扑

```
Wave 0:  WP0
Wave 1:  WP1、WP2、WP10(门禁修正/基线)、S1(后端/CLI 单点)
Wave 2:  WP3 (WP1+WP2)、WP5 (WP1)
Wave 3:  WP4 (WP1+WP2+WP3)、WP7 (WP1+WP2+WP5)、WP8 (WP1+WP2+WP3+WP5)
Wave 4:  WP6 (WP0+WP1+WP3+WP5+WP7+WP8)
Wave 5:  WP9 (WP6+WP7+WP8)、S2 (UI 单点，依赖 WP6/WP9)
Wave 6:  WP11 (WP1..WP10)、WP10 最终真机/门禁收口
```

这张图是**强制顺序**：`WP4` 不能在 Store/WritePipeline 契约冻结前改迁移；`WP7/WP8` 不能自建 LLM/Job 适配（必须用 WP5 Gateway）；`WP9` 不能绕过 WP6 的 typed DTO 做启发式适配；`WP11` 只能在替代实现到位后删除旧代码。

## 2. 工作包内部步骤（组内紧耦合）

### WP0 契约与验证基线（无产品行为改动）

1. **0.1** 建立平台真实类型 fixtures：`FinishReason` 五类 kind、usage chunk、`SubagentResult.stopReason`、`JobRegistry` 生命周期/owner/cancel、`ConfigForm.mutate(): Promise<boolean>`、skill provider 与 session inbox 事件形状。
2. **0.2** 建立最小真实组合 harness：真实 Cordis/Loader 装配 row + 真实临时 Vault + 真实 HTTP/commands 路由；FakeCtx 只保留单测，不再作为平台契约证据。
3. **0.3** 把审计报告中的定向复现转为红/绿回归：P0 的 5000 事件与长填充扫描、NUL、迁移/回滚、Job 取消/重启、review 通知三态、reconcile held/delete、审批 TTL/actor、配置 false 回执。
4. **0.4** 定义不变量测试接口（I1–I8）与属性/并发/失败注入测试工具；CI 增加真实组合 lane。
5. **0.5** 定义各 WP 的验收门与删除清单模板；记录基线指标（源行数、文件数、重复实现清单）。

### WP1 持久化内核与投影（Store v2）

1. **1.1** 定义并实现当前态表/索引/历史表/审计事件表/outbox 表；`meta/usage/artifact/state-tx` 不再作为当前态来源。
2. **1.2** 实现单一 write-chain + SQLite 事务 + 单调 `revision` + `baseRevision` CAS + 单快照读；typed page `{items,nextCursor,truncated,total?}`。
3. **1.3** 编写一次性升级/导入（当前 0.71 vault → 新表）；迁移期间旧读投影下线，禁止双读/双写。
4. **1.4** 切换所有领域读取/写入到新 Store API：删除 5000 条事件重放、双 revision、伪 requestId、危险 `prune*` API；稳定证据/usage/当前状态。
5. **1.5** 投影 outbox：DB 提交权威、文件物化幂等重试；reconcile 输出 `{imported,deleted,held,issues}`，held/quarantine 永不生成 delete；投影失败可观察且不伪成功。
6. **1.6** 性能收敛：索引覆盖读/历史分页、快照图/健康读取、合并候选预算、避免每次 commit 全量 reconcile；监控/基线回归。
7. **1.7** 完成 `WP1` 验收并发布 Store 接口给 WP3–WP9；旧 `VaultHomeReader/VaultHome/Change` 仅作为接口实现内部细节存在或直接被替换为应用层适配（按 TARGET 架构合并）。

### WP2 安全扫描边界（ThreatScanner）

1. **2.1** 删除分窗假设与 `bytes.includes(0) continue`；实现完整规范化文本扫描或数学上有界的扫描；NUL/控制字符/二进制显式拒绝或分类。
2. **2.2** 暴露唯一纯函数 API（含文本/资源类型/结果码），供 WP3 WritePipeline 与所有安全测试调用。
3. **2.3** 补长填充跨窗口、NUL、Unicode 规范化、二进制/控制字符、超长输入等对抗测试与性质测试；验证所有写入口最终调用同一函数。
4. **2.4** 输出安全验收报告（无调用点绕过、无空 catch）。

### WP3 规则内核与写管线（Policy / Evidence / Memory / Skill）

1. **3.1** 在 Domain Core 实现唯一 canonical primitives：`resolveRoots/canonicalizePath/assertSkillId/parseLogicalPath`、预算计算、保护矩阵、审批/TTL、错误模型；删除/弃用第二套实现。
2. **3.2** 实现 `EvidenceKey=(resourceId,relPath,blobHash)` 证据 ledger；空文件可计算 hash；真实展示才记证据；具备撤销/过期生命周期；同字节不同路径不可互借。
3. **3.3** 实现 `PolicyEngine` 与唯一 `WritePipeline`：`validate → scan(WP2) → buildPlan → authorize → commit(WP1) → project`；预检只读不写 blob；审批在提交时重验当前策略/预算/TTL。
4. **3.4** 迁移所有写入口到 WritePipeline：skill_manage 14 actions、memory、/graph、commands、routes、approval approve/undo/restore、merge/curator 写入、external sync/reconcile；不再有绕过 PolicyEngine 的“用户/系统捷径”。
5. **3.5** 收敛 memory/skill/health/graph 语义：单一 token/char 预算口径（含 UI 消费字段）；`owner_covers`/`outcome` 按契约；replace 不重复；健康/图单快照；UTC/本地日期统一；删除死接口/旧兼容层。
6. **3.6** 删除重复 parser/error/root 校验和旧 `SkillBodyMap` 等死代码（与 WP11 交接剩余删除项），补安全矩阵与真实 Vault 回归。

### WP4 迁移引擎

1. **4.1** 迁移实现改为消费 WP1 Store schema + WP3 Domain Core，不维护第二套历史重建/路径/校验实现。
2. **4.2** 修复 stage 输入：活动技能与同名归档合法共存（保留原 archiveId，不按 skillId 折叠）；stage 生成 source 指纹/manifest；`assertSourceIdle` 与旧宿主使用同一锁协议并保守判忙。
3. **4.3** 修复 switch/rollback：同一 migration lock 内完成 source 指纹校验、memoryRoot 复制、原子交换；自动回滚错误不得吞掉，失败保留现场与可执行回滚；history attrs/mode 保真。
4. **4.4** 失败注入与真实 1.0 home fixture 回归：同名活动+归档、stage 后 source 变化、锁竞争、回滚中断、部分切换、迁移取消。
5. **4.5** 删除旧迁移兼容读取/重建路径，保留唯一 `evolve-migrate plan→stage→verify→switch→rollback` 入口；与 WP10 真机演练联动。

### WP5 平台执行网关与任务生命周期

1. **5.1** 建立唯一 `PlatformGateway`：LLM 流消费按 `FinishReason` 判别联合穷尽分支（error/aborted 返回 typed failure；max-tokens 对完整文本写入拒绝；正确处理 usage）；删除四处重复流实现/字符串判断。
2. **5.2** 子代理适配检查 `SubagentResult.stopReason`，失败/中止/超时返回 typed outcome；取消/dispose 覆盖激活窗口与发布后；完成前释放资源。
3. **5.3** 用平台 `ctx.jobs` 取代插件自建通用 JobManager/租约：`start/kill/wait`、owner、AbortSignal 全链路；插件只保存业务 run 记录/reportRef；启动/重启对账把无活 job 的旧 running 标为 interrupted；删除自建 running 行清扫/心跳双写。
4. **5.4** 单一 session event/inbox projection：订阅真实 inserted/claimed/discarded/rejected 事件，供 WP7/WP3 消费；监听器/路由/命令/工具注册统一由 Cordis effect 管理，按逆序安全释放，修复异步 disposer/重复注册/卸载关闭顺序。
5. **5.5** 可选服务与生命周期：不再 apply 时快照 agents/subagents/llm，按 Cordis scope 绑定/动态获取；HMR/late provide 后可恢复；真实 Cordis/Loader 组合测试覆盖。
6. **5.6** 删除 `jobs/review-aux.ts`、`curator-model.ts`、`merge-aux.ts` 重复 finish/error 适配与旧类型声明；输出 Gateway contract 给 WP7/WP8。

### WP6 配置/服务生命周期与共享契约

1. **6.1** 建 SettingsRegistry 单一注册表：字段 key/type/default/values/control/unit/owner/consumer/i18n/约束/迁移；生成平台 schema、客户端设置字段、八语文案、文档表、契约测试。
2. **6.2** 逐项清理配置：`commands.enabled`、`strictCrossSource`、review 配置、merge 只读字段、maintenance probe/timeout、result bytes 等——要么接入真实消费者，要么从 schema/UI/文案删除并标 `applies:'none'`；不得保留假开关。
3. **6.3** 共享 DTO/错误模型统一：服务真实返回类型为唯一权威；删除 `asArray`/启发式适配器/宽泛 `as`；HealthRowsData/MergeView/MemoryView/Review/Curator/Maintenance DTO 使用判别类型并加 sender↔receiver 的编译/运行时测试。
4. **6.4** 平台 ConfigForms 适配：mutate 返回 false 视为失败；读取 resolved/effective value 与 domain clamp 结果一致；恢复默认的 override 展示语义与平台确认（必要时修平台/单一边界适配）；`unset` 不产生幽灵 override。
5. **6.5** 服务组合根：一个 `EvolutionRuntime` 每 home 创建一次，持有 Store/Service/Coordinator/配置解析器；rows 通过注入拿到同一实例，删除 runtime 与各 row 各自 new domain service 的重复装配。

### WP7 Review 状态机

1. **7.1** 定义 `ReviewReducer` + 持久化 ReviewState（counters、pendingDebt、completionFired、completionCumulative、notice window、run 状态），所有转移单事务/单 CAS；删除分散标志位与过期快照重试。
2. **7.2** 重写 `rows/review` 为薄适配器：事件进 `ReviewSessionQueue`（每 session 串行，始终处理每个 turn-end）；`ReviewCoordinator` 调 reducer/executor；`plan.trigger/kind/tasks` 原样消费；无端口、失败、partial、timeout、aborted 显式 rollback/retry；通知投递/审计在提交后。
3. **7.3** Executor deadline：`AbortController` + timer 贯穿 model/tool/stream；真实 `FinishReason` 错误/截断/usage 通过 WP5 Gateway；`#persistRunOutcome` 原子写 artifact/event/meta/run finish，不得先改内存债务再部分落盘。
4. **7.4** Notice window 使用平台真实 inbox 事件（含 discarded/rejected），提示/结果通知身份分离；`reviewNotice` 三态与旧布尔兼容集中在 Settings/Resolver，UI 不猜；配置 live 消费者全部接线。
5. **7.5** 上下文保真：aux boundary 保留角色/工具调用/结果的关键信息（裁剪有界但可解释），不要全压成一条 user；只读分析器只给 live 技能评分，citations 失败显式传播；并发上限/取消/会话清理落地。
6. **7.6** 回归：默认 errors 不注入 completed、all/off/异常、旧布尔、同 session 连续 turn-end 并发、取消/超时/重启、真实平台错误 stream、通知窗口 discarded、UI 三态一致。

### WP8 审批/Merge/Curator/Maintenance 状态机

1. **8.1** 统一 Proposal/decision 边界：`VaultHome.decide` 先做操作员身份/状态/TTL 守卫；审批 actor 只能是 user/system；session 字符串不能替代操作员；TTL 由单一函数计算，列表/预览/apply 一致。
2. **8.2** 实现显式业务状态机：ApprovalReducer、MergeAuthoringSession（owner runId、candidate→review→staged→committed/rejected、取消/超时）、Curator/Maintenance RunReducer；AuxModel 复核在自动 stage Proposal **之前**，拒绝/失败不能留下可执行稿件。
3. **8.3** Merge：保存 authoring runId（undo --run 可用）；队列先过滤后分页、typed page/cursor；cancel 无 id 语义明确且不完全依赖 UI 上限；归档快照对不可读 support fail-closed。
4. **8.4** Curator/Maintenance：claim 后立即进入无逃逸 try/finally；取消/超时在持久化前检查；结束写回用字段级 CAS（不覆盖并发 pause/最新 report）；reachability 用真实全量/显式 `allMeasured:false`；不泄漏 lease/报告状态。
5. **8.5** 统一错误适配（serviceResult→typed code），失败不能被路由/命令当成功；所有写路径复用 WP3 授权/证据/提交；删除第二套 lease/status/cleanup 路径。
6. **8.6** 真实宿主回归：审批批准/拒绝/取消/TTL/热改/非操作员；merge queue/分页/runId/拒绝稿不可执行；curator pause/suppress/并发写回；maintenance run/cancel/handoff/并发与超时。

### WP9 Client/UI

1. **9.1** 客户端接入 WP6 SettingsRegistry/DTO 与 WP5 平台 mutate 语义：所有保存/动作检查真实 boolean/`Result`；失败保留草稿、显示服务端错误，不显示假成功。
2. **9.2** API/资源层：请求超时覆盖响应头与响应体读取；typed decode/Result；按 rev/key 的 selector 订阅；卸载清理监听/定时器；分页 cursor/刷新/rejection 状态明确。
3. **9.3** 将 WP7/WP8 状态机可视化：review 三态、approval stale/expired、merge 队列、memory 预算/状态、maintenance noIssues 等只消费后端 domain 字段，不做客户端重算/别名猜测。
4. **9.4** 可访问性与文案：生成式 i18n key 全量、Tabs 键盘/aria、详情样式、React key、窄屏/暗色/多语验证；删除手写重复文案/参数描述。
5. **9.5** 真实浏览器 + 桌面 CUA 验收矩阵：设置保存失败/恢复默认、审核通知三态、批准/拒绝流、维护不完整显示、记忆预算、分页/动作并发、键盘可达性；console/network 无异常。

### WP10 发布门禁/生成器/真实集成验证

1. **10.1** 门禁脚本收紧：G08/G09/G11/G12 对 `rehearsal:true` 不得 PASS（显式非发布/exit 2 或严格模式）；G12 收据绑定 commit/tree/dist；G09 fresh evidence 由受控 CI job 生成/签名或绑定产物，不接受任意自证 JSON。
2. **10.2** G01 计算真实 AST 复杂度/结构指标，删除过宽豁免；G07 仅把断言/目标测试失败算 kill，语法/导入崩溃不得算杀死；UI/参数生成器纳入可复现流程（含 8 语 locale）。
3. **10.3** 把 WP0 的真实 Cordis/Loader/Vault/浏览器测试纳入发布门禁；保留单测，但平台契约/真实生命周期证据不能由 FakeCtx 提供。
4. **10.4** 证据/文档绑定：G12 receipt/readings/发布证据与 measured commit、tag、dist sha 绑定；文档中的配置/验收口径由生成/测试校验。
5. **10.5** 真机总验收：npm registry fresh profile（all/host）安装启动、API/settings/UI、reviewNotice/CLI/CUA、registry 字节/provenance、桌面 0.71.1 重启后设置/CUA；所有结果落盘（最终验收可在 WP11 后收口）。

### WP11 收敛删除与架构收尾

1. **11.1** 删除旧 `platform/lock.ts`/runtime 刷新钩子、`SkillBodyMap`/死路径、旧 `LEGACY_ERROR_MAP`/死错误码、`rows/runtime` 旧接口、未接线 prune API/旧兼容别名。
2. **11.2** 合并重复实现：只留一个错误类/根解析/路径校验/配置解析/流适配/Job 状态 owner；删除第二个 domain service 实例构造点，统一 runtime 组合根。
3. **11.3** 删除已由 WP1–WP9 替代的旧文件/分支/兼容层，核对删除清单与 G02 依赖方向；更新架构/开发/配置/验收文档，使其由单一事实源生成或校验。
4. **11.4** 净减指标：源文件/非空行/重复函数/无效配置数量下降；预算按真实结构评估（不靠拆文件/放宽预算）；执行最终独立复核（全量问题闭环检查）。

## 3. 单点问题清单与批次

### S1（后端/CLI/解析，10 条；依赖 WP0）

| 报告 | finding | 问题 |
|---|---|---|
| 02 | P2-7 | quality 分析器归档/删除技能 usage 计入评分 |
| 02 | P3-2 | health 分析失败时 citations 静默零发现 |
| 03 | P-01 | RevisionWatcher 首轮只建基线漏首次失效 |
| 03 | R-01 | skill_search allowedSkillKeys 过滤顺序错误 |
| 04 | P2-12 | maintenance reachability 有界样本冒完整引用集 |
| 04 | P3-15 | merge doctor 文案与 AuxModel 状态相反 |
| 05 | F14 | 命令解析折叠引号内空白（与 07 F07 同一处） |
| 07 | F07 | runEvolutionCommand 折叠空白破坏双引号文本 |
| 07 | F08 | 引用重写按 token 全行替换改坏 URL/非引用文本 |
| 07 | F15 | applyChanges 未知 op 落入 setAttrs |

### S2（UI/配置显示，12 条；依赖 WP0、WP6、WP9）

| 报告 | finding | 问题 |
|---|---|---|
| 02 | P3-1 | 旧布尔 reviewNotice 设置页显示异常 |
| 06 | UI-05 | 跨字段校验仅单方向/边界不镜像 schema |
| 06 | UI-06 | select 缺 schema 历史值（timeout、legacy bool） |
| 06 | UI-07 | 53 个参数/枚举缺本地化键 |
| 06 | UI-08 | merge 分页末页游标回退/刷新状态错 |
| 06 | UI-11 | 总览把技能/记忆总量当告警 |
| 06 | UI-13 | useResource 订阅整张 store 全视图重渲染 |
| 06 | UI-14 | useAction 无 in-flight 代际/串行 |
| 06 | UI-16 | 侧栏/首屏计数只在挂载读取 |
| 06 | UI-17 | 技能详情复用列表截断样式 |
| 06 | UI-18 | 参数表 React key 重复 |
| 06 | UI-19 | Tabs 缺 roving tabIndex/方向键/aria |

## 4. 未编号风险与技术债覆盖表

### 4.1 高概率/待验证风险（R 项）

| ID | 来源 | 风险 | 归属 WP |
|---|---|---|---|
| R-01 | 01 风险1 | 迁移 `assertSourceIdle` 比平台锁宽松、TOCTOU | WP4 |
| R-02 | 01 风险2 | `VaultDisk.ensureSafeParents` 父路径 TOCTOU | WP1（安全写入契约，WP0 测试） |
| R-03 | 01 风险3 | `home-paths.backupRoot` 未 canonicalize | WP3 |
| R-04 | 01 风险4 | `Vault.commit` putBlob/recordRead 与 prune 锁边界 | WP1（危险 prune 直接删除/重设计） |
| R-05 | 04 风险1 | 可选平台服务 apply 时快照 | WP5 |
| R-06 | 04 风险2 | Curator claim 后、try 外 scan 泄漏 lease | WP8 |
| R-07 | 04 风险3 | Merge 快照不可读 support 非 fail-closed | WP3 |
| R-08 | 04 风险4 | RevisionWatcher invalidate 失败不重试 | WP5 |
| R-09 | 05 风险1 | runtime 卸载顺序可能先关 home | WP5 + WP0 真实 Cordis 测试 |
| R-10 | 05 风险2 | 同 session `deliver` 并发无串行化 | WP7 |
| R-11 | 05 风险3 | `review-aux.ts` finish 字符串比较 | WP5 |
| R-12 | 06 风险1 | 恢复默认后 override 标记不消失 | WP6 + WP9（与平台确认） |
| R-13 | 06 风险2 | 真实浏览器/worker/窄屏尚未验证 | WP10 + WP0 |
| R-14 | 06 风险3 | token 模式与 configForms effective value 边界 | WP6 + WP9 |
| R-15 | 08 high-prob 1 | 平台路由异步 cleanup/重复 effect | WP5 + WP0 |
| R-16 | 08 high-prob 2 | `Vault#commit` requestId 重放/唯一索引 | WP1（同 A-15） |
| R-17 | 08 high-prob 3 | G09 fresh profile 自证 JSON | WP10 |

### 4.2 技术债/架构建议（D 项：全部转化为对应 WP 内工作项）

| ID | 来源 | 主题 | 归属 WP |
|---|---|---|---|
| D-01 | 03 建议 1–6 | 单一预算/授权源、资源级证据、NUL fail-closed、预检无写、同步可观测、死代码清理 | WP3、WP1、WP2、WP5、WP11 |
| D-02 | 02 建议 1–7 | ReviewState 合并、turn/execution 解耦、统一取消/租约、贴平台类型、上下文保真、配置单一源、只读分析器快照 | WP7、WP5、WP6、WP1、WP11 |
| D-03 | 04 技术债 1–7 | 统一 RunCoordinator、字段级 CAS、LLM/子代理真实契约测试、MergeAuthoringSession、有界读 typed page、只读配置标识、文档/测试缺口 | WP5、WP7、WP8、WP1、WP6、WP0、WP10、WP11 |
| D-04 | 05 技术债 1–6 | 平台端口真实类型、统一 LLM stream、Review 事件解耦、Config manifest、Cordis 原生生命周期、清理旧兼容 | WP0、WP5、WP7、WP6、WP11 |
| D-05 | 06 文档偏差 1–2 | 配置 entry id 文档、验收口径/文档与实现状态同步 | WP6、WP11 |
| D-06 | 07 建议 1–6 | 先安全后 Jobs、单一生命周期/恢复、统一错误适配、输入输出原样有界、去重契约、真实平台测试 | WP0、WP2、WP5、WP6、WP10、WP11 |
| D-07 | 08 技术债 1–5 | 双引擎/双世界收敛、预算门禁反噬、事件状态拆分、宽泛 catch 可观测、测试基建与默认值单一源 | WP1、WP3、WP10、WP11 |
| D-08 | 各报告“已核实未发现问题” | 不是缺陷；作为验收回归保留（授权/正确不再验证） | WP0、WP10 |

## 5. 全量编号 finding 覆盖索引（140/140）

映射格式：`WPx: 报告 finding 列表`。每条编号恰属于一个主 WP（`S1/S2` 为单点批次；重复编号跨报告各自保留）。

| 报告 | 覆盖映射 |
|---|---|
| **01** | **WP1**: P1-4,P1-5,P2-1,P2-4,P2-6,P2-8,P2-9,P2-10,P2-11,P3-1；**WP3**: P2-2,P2-3；**WP4**: P1-1,P1-2,P1-3,P2-5,P2-7；**WP5**: P1-6；**WP8**: P3-3；**WP11**: P3-2 |
| **02** | **WP7**: P1-1,P1-2,P1-3,P1-4,P2-1,P2-2,P2-3,P2-4,P2-9,P2-10,P2-11,P2-12；**WP5**: P2-5,P2-6；**WP6**: P2-8；**WP11**: P3-3；**S1**: P2-7,P3-2；**S2**: P3-1 |
| **03** | **WP3**: M-01,M-02,S-01,S-02,S-03,M-03,S-05,G-01,D-03,M-04,H-01,G-02；**WP2**: S-04；**WP1**: P-02；**WP6**: D-02；**WP11**: D-01；**S1**: P-01,R-01 |
| **04** | **WP8**: P1-01,P1-05,P2-09,P2-10,P2-11；**WP5**: P1-02,P1-03,P1-04,P2-06,P2-07,P2-08,P3-16；**WP3**: P2-13；**WP6**: P3-14；**S1**: P2-12,P3-15 |
| **05** | **WP5**: F01,F11,F12；**WP7**: F02,F03,F05,F06,F07；**WP6**: F04,F10；**WP3**: F08；**WP1**: F09；**WP11**: F13；**S1**: F14 |
| **06** | **WP9**: UI-01,UI-02,UI-09,UI-12；**WP3**: UI-03；**WP6**: UI-04,UI-15；**WP8**: UI-10；**WP10**: UI-20；**S2**: UI-05,UI-06,UI-07,UI-08,UI-11,UI-13,UI-14,UI-16,UI-17,UI-18,UI-19 |
| **07** | **WP2**: F01；**WP5**: F02,F03,F04,F05,F10,F14；**WP6**: F06,F09,F11,F16；**WP3**: F08,F12；**WP11**: F13,F17；**S1**: F07,F15 |
| **08** | **WP1**: A-01,A-04,A-12,A-13,A-15；**WP10**: A-02,A-08,A-09,A-16；**WP2**: A-03；**WP4**: A-05；**WP5**: A-06；**WP9**: A-07；**WP0**: A-10；**WP11**: A-11；**WP3**: A-14 |

核对：报告 01=20、02=19、03=18、04=16、05=14、06=20、07=17、08=16，共 **140/140**；无 finding 不在本表。R-01..R-17、D-01..D-08 在上一节全部有归属。P0 两条（A-01、07 F01）分别由 WP1、WP2 首 wave 处理；所有 WP1/WP2 先后承接阻断性修复。

## 6. 每个 WP 的完成门（Definition of Done）

- **WP0**：真实平台 fixtures/Cordis harness 可复现至少一个旧 P1（finish/stopReason/job 取消），CI lane 可见；无产品代码行为修改。
- **WP1**：>5000 状态写入旧 key/usage/revision 仍正确；并发 CAS 可见/可重试；提交/投影故障可恢复且无伪成功；旧投影窗口/prune/双 revision 代码删除；性能基线通过。
- **WP2**：长填充跨窗口与 NUL 均被扫描拒绝；所有入口统一调用同一扫描器；无 skip 分支。
- **WP3**：所有写入口同一违反场景返回相同 typed code；证据资源身份/空文件/预算/保护矩阵通过；预检零写；重复校验实现删除。
- **WP4**：stale source、活动+归档同名、锁竞争、回滚失败注入与真实 fixture 全部通过；旧迁移历史重建/双读删除。
- **WP5**：真实对象型 FinishReason/stopReason 失败测试、Job 取消/父取消/重启/HMR 与 late provide 通过；自建 JobManager/租约/重复适配删除。
- **WP6**：SettingsRegistry 生成物与消费者清单一致；无假开关/无消费者配置；DTO sender/receiver 契约测试通过；mutate false/unset 语义正确。
- **WP7**：review 三态/旧布尔、完成 one-shot 失败重试、同 session 连续 turn-end 并发、取消/超时/重启、notice discarded/rejected、上下文保真全部通过。
- **WP8**：审批 actor/TTL/批准拒绝取消、AuxModel 先复核后暂存、merge runId/队列/undo、curator/maintenance 并发/取消/失败映射全部通过。
- **WP9**：真实浏览器+CUA 页面验证；保存/动作失败不伪成功；设置/记忆/维护/审批/分页/键盘/多语无 console/network 异常。
- **WP10**：rehearsal 不可能 PASS；G07 崩溃不算 kill；G01 真实复杂度；真机 installed registry 全链路与证据绑定 commit/dist 通过。
- **WP11**：删除清单逐项勾销；重复实现/死代码/无效配置净减少；最终全量回归+独立复核通过。
- **S1/S2**：22 条逐条边界回归通过；不新增共享抽象/不回退到其它 WP 负担。

## 7. 顺序约束与不可违背规则

1. 禁止 WP 间在核心文件上并行写：WP3 开始前 Store/Scanner 接口冻结；WP5 开始前 Gateway 类型冻结；WP7/WP8 不得自行改平台适配；WP9 开始前 typed DTO 冻结。
2. 每个 WP 完成必须包含“旧实现删除/交接清单”，不能只加新代码；WP11 只做最终核销，不承担新功能。
3. 测试红灯只能由对应 WP 修复，不能改预算、跳过门禁或加测试豁免；R/D 项不得遗漏到“以后再说”。
4. 任何未编号风险在实现前必须先转成明确测试用例（WP0 模板），验证后再改；不允许用新兼容分支掩盖旧问题。
