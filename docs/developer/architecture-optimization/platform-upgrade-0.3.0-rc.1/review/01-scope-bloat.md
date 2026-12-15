# 01 · 05/06 评审：宏观功能不变与代码膨胀控制（用户要求 1、3 + 一次性到位）

评审人：plan-scope（独立评审，只读）。日期：2026-12-14。
评审对象（对应 16:35 更新后的版本，行号以该版本为准）：

- `05-宏观重构设计-平台原生.md`：268 行 / 27,189 B / sha256 `3027B3E5…`
- `06-功能与代码迁移矩阵.md`：201 行 / 14,952 B / sha256 `7F53D7B3…`
- 对照：`00-执行摘要.md`、`03-迁移执行清单.md`、`07-功能保持与行为不变量.md`、`01/02`；插件源码 `D:\dsh\dsh-evolution-mirror`（HEAD `dbc6f3f4f`，2026-12-11）；平台源码 `_lab/audit3/platform-upgrade-0.3.0-rc.1/new/deepseek-harness-dsh-v0.3.0-rc.1`（0.3.0-rc.1，非 git 目录）。

方法：只读核对 05/06 的每一条可执行断言 → 对照真实源码；全部体量数字现场重算（命令见附录 B）；所有结论附 `file:line`。本次未修改 05/06/00/03/07、代码、配置、tag。

---

## 0. 判定摘要

| 要求 | 判定 | 最重的一条理由 |
|---|---|---|
| 1) 宏观功能不变与优化，不微观过拟合 | **部分符合** | 保留清单基本正确（provider/HomeFence/RunRegistry/pending/命令解析器/React19/`plugins.detail.section` 等经代码核对成立，见 §11），但最高风险的**技能生成 aux 行为合同、PTC review 等价实现、policy 控制面、v2 MVCC store 与 5 个投影 unit、feedback/replay/learning-graph** 在 17 行矩阵中无行或无验收（P0-1/P0-2、P1-1/2/3）；PTC 现状表述与代码相反。 |
| 3) 控制代码无序膨胀，不产生屎山 | **部分符合（偏低）** | 有"只删已证明等价"的正确原则，但全文没有一个膨胀基线、删除目标或门禁；当前最大膨胀（`packages/scripts` 元层 27,351 行 + 624 KB 生成 JSON、`skill-store.ts` 4,983 行、`evolution-core` 31 个 exports、20 包）一项未处理，同时新增 typed helper / inspect provider / jobs 镜像 / Remote 生成链等层（P0-3、P1-6/7）；"不合并 UI / 懒加载 / 失败面隔离"与代码事实及 05 §4.2 自身相反。 |
| 新硬要求：方案不分版本、一次性到位 | **部分符合** | 标题/05:3/05 §8/06 §18/03 已改为一次发布（正确），但 05 仍保留 3 处"后续 DCR"（05:74、05:79、05:88）、2 处"先 spike 再定"（05:137、05:164）、1 个可选 jobs 镜像（05:143），最终架构不是唯一态；03:38 还给 PTC 留了"或明确 0.68.0 未完成"的逃生口，与 03 §3/07 §6 的发布门自相矛盾（P1-5、P0-2）。 |

**总体：部分符合。** 不能直接作为 0.68.0 的实施依据；先改 §1 的 P0-1～P0-3 与 §2 的 P1-1～P1-9，再按 §10 的条目落文档。

---

## 1. P0（必须先改；否则 0.68.0 会丢宏观功能或违反要求 3）

### P0-1 技能生成后台模式（`reviewMode:'aux'`）的行为合同没有进入 05/06 的矩阵与验收

05/06 的对应内容只有三层，都不到行为层：

- `05:53`：`review-executor` 的 frozen-prefix 执行器——"review 是冻结边界上的一次受限工具循环，不是普通子 Agent 回合"；
- `05:134`：保留执行器、single-flight/lease/timeout/usage/trace 账本；
- `06:77-82`（row 7）：`当前实现 frozen-prefix 执行器；single-flight/lease/timeout/账本；PTC 回退时伪造 child…`，`新代码 … 主 review 循环不变`，`验收 冻结边界、并发、取消、PTC 真机、review 完成唯一通知；子 Agent 上限/唤醒行为`。

而用户点名的行为只在 16:35 才新增的 07（`07:7-27`、`07:34-51`、`07:53-78`）与 03:27-28 里；05/06 只有 05:240、06:197 各一句"按 07 验证"。

代码事实（最高风险项，全部在 `packages/evolution-review/src/`）：

- 默认 `aux`，`inject` 只是兼容/调试：`index.ts:111-115`（"`'aux'` (default) is the plugin-owned manual loop: parent prefix, no child Session, no parent append"）、`index.ts:176-178`（`reviewMode … .default('aux')`）、`index.ts:355`（`reviewMode: unwrapLive(...) ?? 'aux'`）。
- 冻结父前缀 + 启动守卫：`review-executor.ts:26-72`（`boundarySeq` = next-event seq；`session.seq !== seq` 即拒绝）；`index.ts:1175-1180`（boundary 已带冻结 header/messages/toolHistory，"nothing below re-reads the live Session"）、`index.ts:1256-1260`（启动前复核 Session 仍在冻结前缀，否则 debt 保留）。
- 父前缀缓存复用是产品级成本行为：`review-executor.ts:349-391`（native 保留父 message 前缀、只追加工具声明和指令）、`review-executor.ts:232-268`、`:511`（`cacheMiss` = 首轮无 cacheRead 却有 uncached input）。
- 阈值/计数（`packages/evolution-core/src/constants.ts:124-136`）：`DEFAULT_REVIEW_MEMORY_INTERVAL=10`、`DEFAULT_REVIEW_SKILL_INTERVAL=10`、`DEFAULT_SKILL_REVIEW_COMPLETION_MIN_TOOL_CALLS=20`、substantive 3 tool calls / 200 user chars / 500 agent chars。
- `turn/end` completed 才执行的 deferred cadence、completion 每会话一次、计数消费点清零：`index.ts:877-878`（"counters reset in the SAME transaction that captured the boundary"）、`:890-900`（累计 tool calls 每 turn 更新）、`:902-912`（"the default trigger='cadence' runs exactly ONE end-of-conversation review"；阈值命中只置 debt、不 mid-task 执行）、`:929-939`（completion：`reason.kind==='completed'` 且累计 ≥ min，`completionFired` 一次）。
- notice 未结窗口、wake、总结开始节点：`index.ts:957-988`（未结 notice 与队列双向校验、settle 后窗口重启）、`index.ts:1008-1065`（`reviewWakeInject` 用 `agent.followup` 唤醒，false 时 `agent.inject`；`reviewNotice` 只抑制结果通知）、`index.ts:1439-1441`（`shouldCompletionReview`）。

**风险**：06 是"每行回答保留什么/删什么/怎样验收"的实施清单；按 row 7 执行，把执行器内部换成平台 LLM/Agent 调用、甚至把 aux 改成子 Agent 回合，仍可宣称"主 review 循环不变"，而上述用户可观察行为（默认 aux、不 append 父 Session、前缀缓存复用、阈值 10/10/20、completed 才复盘、一次/会话、计数清零、notice 未结不重投、wakeup 默认）全部可能漂移。这是典型"保留实现名 ≠ 保留用户行为"。

**leader 应改**：06 row 7 拆成 7a（技能生成行为合同，验收直接用 07 §1/§2/§3 的真实 turn 序列与 `cacheReadTokens`/父 Session 事件数读数）与 7b（review 执行/PTC/账本）；05 §5.5 第一段补"默认 `aux`、父前缀冻结且复用、不向父 Session append"三句并显式引 07。

### P0-2 PTC review：0.3 已移除其依赖的包与 `tools.resolve`，05/06 只用一句 `ctx.ptcRuntime` 带过，按现文无法落地

- 现状与 0.3 断点（分析文档已经证明，但设计/矩阵没接）：
  - 家族 PTC 回退的真实机制是"**PTC-only 分支**给 review 建一个**真实 detached Session**"：`packages/evolution-review/src/index.ts:1218-1238`（`ptcOnly = toolAllow.size === 0 && header.tools 含 run_code` → `createReviewChildAgent(..., {ptc:true})` → `PtcReviewToolHost.channel`）；`packages/evolution-platform/src/review-child.ts:1-19`（PTC 的 `run_code` 会把嵌套 `tool/ptc-dispatch*` 帧 append 到 `exec.agent.session`，所以要 detached child）。它不是"伪造 child"，是真实 Session（`review-child.ts:82-124` 走 `scope.ctx.plugin` + `sessions.create`）。
  - 该 child 的 PTC executor 通过**动态探测** `@deepseek-ai/dsh-tool-executor-ptc` 挂载（`review-child.ts:60-75`）；该包在 0.3 已移除（`01-平台接口全量变化.md:57`）；0.3 自带 `ptc` preset 改挂 `tool-registry-ptc`（`packages/bundle/web-app/presets/ptc.patch.yml:127-128`）。`ctx.ptcRuntime` 在 base bundle 里有（`packages/bundle/base/cordis.patch.yml:428-429`），但它是"只跑 program、由 consumer 提供 bindings"的 Service Definition（`packages/ptc-runtime/ptc-runtime/src/index.ts:2-4`："Runtimes know nothing about tools or sessions; consumers own those concerns"）。
  - `tools.resolve` 在 0.3 删除（`01:94`、`02:154-158`），家族 PTC channel 当前硬依赖它构造 program SDK 工具集（`review-ptc-channel.ts:74-86`、`:210-211`）；`tools.execute` 的 `ToolBatchInput` 在 0.3 **没有 `toolSet` 参数**（`packages/core/tools/src/registry.ts:52-82`），而家族当前正是用 `toolSet` 收窄 allowlist（`review-ptc-channel.ts:211-212`）；`tools.register` 也不再接受 `{when}`（`packages/core/tools/src/index.ts:168`；家族 `review-ptc-channel.ts:174`）。
- 05/06 的写法：05:135 "伪 child 只在 PTC 回退分支；用 `ctx.ptcRuntime.run({program, bindings, ...})` 替换…`review-tool-channel` 继续用 `tools.execute` 的调用形状并显式过滤，不再依赖 `tools.resolve`"；06:79-80 "PTC 用 `ctx.ptcRuntime.run`；`review-ptc-channel` 删除伪 child，直接调 ptcRuntime + allowlist"。
- 缺口（按现文无法实现，也无法通过 07 的验收）：
  1. `ptcRuntime.run({program, bindings})` 的 **bindings 怎么实现 review 工具**（`review_done`/`review_wait`/allowlist 内的 `skill_manage`、`memory`…）没有定义；文档自己也只说"`tools.execute` 的调用形状"，但 0.3 没有 `toolSet`，allowlist 只能靠 scoped `tools.restrict`（且只作用于继承工具，`packages/core/tools/src/index.ts:273-295`）或调用前显式过滤 + `pre-execute` 守卫，二者各改变权限语义，必须选一个并验收。
  2. **父 Session 归因**：`tools.execute` 的 `agent` 决定 scope/日志/审批归属（`registry.ts:61-81`）。用父 agent 执行则 PTC 嵌套帧可能落到父 Session（违反 07 §1.3"不得 append 父 Session"）；不传 agent 则失去 scope/approval 上下文。要么保留 detached Session（但 05:135/06:80 明确要"删除伪 child"），要么接受行为变化。现文未决策。
  3. **逃生口自相矛盾**：03:38 允许"PTC-only 伪 child 改为可用的平台 PTC seam，**或明确 0.68.0 未完成**（不能静默降级）"，而 03 §3/07 §6.4 的发布门又要求 PTC review 通过；05/06 没有把这条决策锁死，实施时必然出现"未完成但发布"或"静默降级"。
- 结论：这不是可选优化项——0.3 自带 `ptc` preset，使用该 preset 的会话后台 review 在当前代码下会因 `PtcExecutorUnavailableError` 直接 setup 失败（`index.ts:1221-1252` 的 setup catch 只记日志、debt 保留），是宏观功能丢失。

**leader 应改**：06 row 7 重写"当前实现"（真实 detached Session，不是伪 child；说明 detach 的原因是 PTC 嵌套帧写 `exec.agent.session`），"新接口/新代码"给出唯一方案（保留 detached Session + 用 0.3 `SessionStore.prepare/enter/announce` 重建，PTC 程序执行走 `ctx.ptcRuntime.run`，review 工具通过 bindings → 显式过滤后的 `tools.execute`；allowlist 的执行点写死为"调用前过滤 + scoped restrict 二选一并验收"），并从 03:38 删除逃生口或改为验收失败的处置。

### P0-3 要求 3：膨胀控制没有基线/目标/门禁，且 UI 拓扑结论与代码事实相反

05/06 对"控制膨胀"只有原则（05:13、05:224-233、05:265），没有可执行目标：

- 真实基线（本次实测，见附录 A）：
  - 19 个 `evolution-*` 包 + `test-support`；`src` 609 文件 **92,762 行**；
  - 测试 627 文件 **65,331 行**；
  - `packages/scripts` **144 个 .mjs / 24,182 行**（全仓 176 个 .mjs / 27,351 行）+ **26 个 JSON / 624,013 B**；单文件：`verify-arch-guards.mjs` 189,904 B、`lint-waivers.json` 116,342 B、`family-facts.json` 115,706 B、`gate-manifest.json` 73,333 B；
  - `evolution-core` 170 文件 / **32,996 行**，单文件 `src/skill-store.ts` **4,983 行**，`package.json` **31 个 exports** 条目；
  - 生成物：`evolution-commands/src/generated/host-commands.ts` 2,736 行；`evolution-client-kit` 4 个生成 i18n 字典共 5,104 行（另有 5,099 行生成 `.d.ts`）；`evolution-ui/src/panels/settings/generated-param-i18n.ts` 1,302 行；`evolution-core/src/capability-tests.generated.ts` 348 行；23 个 `.inject.generated.ts`（69 行）。
- 05/06 的"删除清单"相对这个基线几乎不动：唯一的生成物删除是 05:87"生成器只校验而不生成运行时代理"（=23 个 inject 代理，69 行）；唯一真正减少包数的是 05:76 `evolution-merge-engine` 并入 `evolution-merge`（该包 src 仅 1 文件 / 50 行，`packages/evolution-merge-engine/src/index.ts`）；其余是"改名/搬家/待 DCR"（见 §6）。
- 同时新增层/生成物：typed runtime helper+facade（05:85、05:224）、`evolution` inspect provider（05:178）、projection unit（05:120、05:193）、jobs 镜像（05:143，可选）、Typert 双 face 生成链（05:164、05:225）、契约测试从 `.d.ts` 编译（06:190）、迁移代码/表（05:209-218）。
- UI 结论与事实冲突：05:267 "不合并 UI 成一个大包；client 按域懒加载，失败面隔离"，但 05:78 又要"`evolution-skill-health` 的 UI 并入 `evolution-ui`"；而代码事实是 `evolution-ui` **已经是**一个静态单 bundle：`packages/evolution-ui/src/client/index.ts:6-14` 顶层 `import applySettings` + `applyHistory`，没有任何 `React.lazy`/`Suspense`/error boundary（`evolution-client-kit/src/` 20 个文件里也没有）；`evolution-skill-health` 是默认 disabled 的独立 row（`packages/evolution-all/cordis.patch.yml:137-139`），其 client 代码 704 行（`client/Panel.ts` 303 行），并入常驻的 `evolution-ui` 等于让默认禁用的功能代码进入始终加载的客户端 bundle。
- 结论：按现文执行，0.68.0 结束后总代码量大概率**不降反升**，且没有任何门禁能发现；这不满足要求 3。需要的是"基线快照 + 删除目标 + 每轮汇报差异"，而不是"只删已证明等价的层"这一原则。

**leader 应改**：05 新增 §4.4「膨胀基线与门禁」：记基线（行数/文件数/生成物/导出数/包数），给"允许新增/必须减少"的清单；06 新增一行「生成物与门禁元层收敛」，落具体删除项（并说明哪些生成器只校验不生成）；05:267 与 05:78 二选一并给出可验证的懒加载/错误边界验收（或删除"懒加载/失败面隔离"表述）。

---

## 2. P1（会造成功能丢失、落地不可执行或新增复杂度）

### P1-1 policy 控制面无矩阵行，且 06 row 10 把两个不同的 policy 混为一谈

- 代码事实：`evolutionPolicy` 是**独立控制面服务**，承载记忆预算（`memoryChars/userChars/memoryTokens/userTokens`）、复盘间隔、substantive 阈值、curator 阈值、写行为 stage（citation/referenceRewrite/archiveRetention/supportFileCharPolicy）、保护技能名单，并注册 `tools.guard` 禁止模型工具改控制键：`packages/evolution-core/src/policy.ts:52-99`、`:137-153`、`:218-249`；row 挂载见 `packages/evolution-all/cordis.patch.yml:33-34`。
- 用户可见行为：记忆预算按 token/字符门控（`docs/features.md:11`）、复盘间隔 10（`features.md:45-51`）、curator 阈值 168h/30d/90d（`features.md:57-59`）、`threatStrictness`/参数 dial（`packages/README.md:91`）。
- 05/06 的问题：17 行没有 policy 行；05:150 "session policy 用平台 `approval.overrideOf/setPolicy` 读取/设置；家族只保留自己的策略字段，不再复制一整套 policy"、06:112 "policy 用 `approval.overrideOf/setPolicy` 读取，不再复制 policy"——这里的 policy 是**审批会话策略**（`ask|never`，`packages/evolution-approval/src/index.ts:243-332`），与 `evolutionPolicy` 不是同一对象。实施者按字面读很容易把 `evolutionPolicy` 当重复删掉/合并，直接丢预算、间隔、阈值、stage、保护名单。
- 建议：06 新增 row「Policy/控制面」：当前入口 `evolution-core/src/policy.ts` + row `evolution-policy`；不删 policy snapshot 与 guard；验收=每次配置变更（内存预算拒绝、review 间隔、curator 阈值、protectedSkillNames、4 个 stage）在真机生效，且模型工具改控制键被拒。06:112 改写为"session approval policy（ask/never）用 `approval.overrideOf`，与 `evolutionPolicy` 控制面无关"。

### P1-2 v2 MVCC store（`evolutionStore`）与既有 5 个投影 unit 无行/无迁移验收

- 代码事实：`evolutionStore` 是 16 域 MVCC query/command 服务（`packages/evolution-core/src/store/types.ts:13-30`；`store/service.ts:1-18`、`:60-134`），由 `state/store-plugin.ts:66` 提供；`state/migrate.ts` 401 行、`migrate state --to v2/--revert` 是用户命令（`evolution-commands/src/host-command-defs.ts:19`）；`provider: auto` 默认在迁移标记后切 v2（`evolution-all/cordis.patch.yml:52-60`）。
- 已存在的 5 个投影 unit 与 reader：`packages/evolution-core/src/runtime/projections.ts:1-31`、`:45-103`（activity/evidence/reads/history/signals），`session-projection.ts:1-30`（说明 per-session 折叠）。
- 05/06 的问题：05:56、05:211、06:37/177 用"unit-store 16 域 MVCC"这个**代码里不存在的名字**（代码是 `store/` 内核 + `evolutionStore` 服务 + `state/` 域），没有一处点名 `evolutionStore`/`state/store-plugin`/`state/migrate`/`migrate state --to v2/--revert`；05 §6.1 迁移表只写 storageDomain 三表与旧侧车，没有"v2 激活/回退、双进程 home、旧 store 只读窗口"的验收；05:120 把投影当新方案，没提这 5 个 unit 已存在、迁移时要逐个验证。
- 建议：06 row 16 点名上述文件/服务，把 `migrate state --to v2/--revert` 与 5 个 projection unit 的列表写进"当前入口"和"验收"；05:56/211 改称 `evolutionStore`（或"v2 MVCC store"）。

### P1-3 row 9 五行合一：feedback/replay/learning-graph 不在"不删"，memory 注入侧 threat 过滤无归属

- 代码事实（`packages/evolution-activity/src/`）：`feedback/index.ts` 1,010 行（按 skill/session 的滚动评分，产出 `feedback_score/feedback_warn` 喂 curator）、`learning-graph/index.ts` 714 行、`replay/index.ts` 496 行、`threat/index.ts` 128 行、activity 主 537 行；`evolutionFeedback`/`evolutionReplay` 是独立服务（`evolution-core/src/capability-services.generated.ts:26`、`:35`）。
- 06 row 9（06:95-104）把五件事压成一行，且"不删"只写"跨会话账本、threat、policy、skillUsage"——**feedback、replay、learning-graph 没有出现在保留清单**；"新接口"又说"平台 `messageFeedback` 仅用于消息反馈"。0.3 的 feedback 实际是 session 级留言（`packages/feedback/command-feedback/src/index.ts:1-4`、`:59-61`；`packages/feedback/message-feedback/`），不能替代按技能评分的 feedback 聚合。
- threat 的另一半被漏掉：memory 注入时按条过滤威胁命中项（`packages/evolution-core/src/memory-store.ts:834`，注释"threat-matched entries filtered"），`features.md:9` 也写明；而 05:182、06:100 只写"threat 写时扫描"。
- 建议：06 row 9 拆为 9a activity 账本、9b feedback、9c replay、9d learning-graph、9e threat（写时扫描 + 注入侧过滤 + 豁免）；"不删"逐项写全；验收分别给可观察项（重启一致、按技能评分/聚合、replay 消费 `evolution/plan-applied`、`/graph` 编辑/删除、注入被过滤的条数）。

### P1-4 preset install/变体安装是 0.66 已退役能力，05/06 三处仍作为"保留/迁移"项

- 代码/文档事实：0.66 只保留 all/host 两种安装形态，one-click preset、分层预设、安装器 composer、preset 基表均已删除（`INSTALL.md:45`、`packages/INSTALL.md:22`）；`install-layered.mjs` 头注释"legacy modes, preset rows and the installer-side composer are gone"（`packages/scripts/install-layered.mjs:9-10`）；`/evolution preset install` 已是"retired host command"（`packages/evolution-commands/src/preset-source.ts:81`），`HOST_COMMAND_DEFS` 里没有它（`packages/evolution-commands/src/host-command-defs.ts:11-37`）；命令 i18n 里还留着死串（`packages/evolution-commands/src/generated/host-commands.ts:276-284`）。
- 05/06 的问题：05:171 "变体安装（`/evolution preset install` 写 profile patch）迁移到平台 `pluginManager` bundle 安装；必须同时清理旧 profile 行"；05:182 "`migrate state`/`preset install` 都是独立功能"；05:218 "`preset install` 旧迁移路径保留"；06:125 "不删 … `preset install`"；06:144-147 "变体安装写 profile patch … 变体安装迁移并清理旧 profile 行"。这会把一个已删的复杂度重新写回方案。
- 应改成：安装 row 只写 all/host 两 bundle + 平台 `pluginManager`；把"变体安装"改成"**legacy 安装形态识别与提示**"：doctor 的 `InstallFormId = 'full'|'human-gated'|'preset'|'host'|'layered'|'preset-only'|'none'` 分类与修复提示（`packages/evolution-commands/src/doctor-view.ts:40-60`、`:541-560`）是仍存在的用户行为，要保留并验收（0.67 用户升级时会看到）。

### P1-5 "一次性到位"仍有条件终态：DCR、spike、可选 jobs 让最终架构不唯一

- 已好的部分：05:3、05:235-237、06:5、06:194-201、03:3-5、03:72-75 已明确只发 0.68.0、不保留旧路径、不按工作量裁剪。
- 仍不唯一的终态：
  1. 05:74 "物理合并是后续 DCR，不作为 0.68.0 的发布阻断项"；05:79 "或并入 `evolution-ui`，由 DCR 决定"；05:88 "除非 DCR 并接受 profile 条件"——三个架构归属被推迟到"以后"。
  2. 05:137 "`structured_output` 可替代/补充自定义 `review_done`/`review_wait`；先 spike 再定"；05:164 "Typert … 通过前继续使用 exact 路由，不删 client-kit 传输层"——最终是否有 Remote、是否有 review_done 取决于 spike 结果。
  3. 05:143、05:230、05:254 "若引入 jobs 镜像…若使用"——可选的第二套展示同步面。
- 这对"一次性到位"的含义：一次发布可以分内部步骤，但不能留"发布后还要靠 DCR 改架构/两套传输并存"的尾巴；且"spike 决定是否替换"必须在方案里写死判定标准和两种结果的验收，而不是留给实施中自由裁量。

### P1-6 typed runtime 目标态不确定：删除 20 个 ports/contract 文件，还是新增 typed helper 层？

- 代码事实：`evolution-platform` 是唯一平台 import 面，48 个 src 文件 / 1,638 行；`src/ports.ts` 导出 20 组 port 成员；`src/contract/` 20 个文件定义 `*Like` 形状。除它之外，src 里直接 import 平台包的只有 `evolution-tool-skill-manage/src` 1 处 type import（`@deepseek-ai/dsh-fs`）和 review 的 2 处内联 `import('@deepseek-ai/dsh-agent').Agent`。
- 05/06 的问题：05:85 "Domain 包通过 runtime 的 typed helper 或平台 service definition 类型访问平台，不 import 具体 provider"；05:224 "改 typed helper/平台类型；保留 typed facade"；06:168 "typed runtime helper（不手写 Like）"。三种说法并存：可能 (a) 删 contract/ports 改直连平台类型（层数最少、import 面变大），也可能 (b) runtime 再包一层 typed helper + facade（层数不减、新增一层）。05/06 没有给出 20 个 ports/contract 文件的去留清单，也没有验收门禁（如 import 白名单）。
- 建议：二选一定稿：推荐 (a) 删除 `contract/*` 的 `*Like` 与 `ports.ts` 的形状层，能直连平台类型的直连，只保留真正需要适配的（HomeFence/NodeFs/可选服务探测）；若选 (b)，必须给"删掉了哪些文件/多少行"的清单，否则 typed helper 就是纯新增层。无论哪种，把依赖方向做成 `verify-imports` 类门禁（现有 `verify-dependency-closure.mjs` 可扩展）。

### P1-7 包与 UI 拓扑没有目标；依赖方向规则只覆盖平台 import

- 现状：19 个 `evolution-*` 包 + `test-support`；`evolution-core` 31 个 exports（`packages/evolution-core/package.json`）、170 文件/32,996 行、最大文件 4,983 行；`evolution-merge`（src 113 文件/10,928 行）反向依赖 `evolution-commands`（`packages/evolution-merge/src/command-surface.ts:3`、`commands.ts:2`）——域包依赖命令包，方向倒挂但无环；UI 4 个 client 包（ui 53/6,983、client-kit 38/6,578、merge-ui 19/1,481、skill-health 12/704，均按 src 计）。
- 05/06 的缺口：05:81 只说 core "先按 170 文件拆成 core-domain/core-store/core-composition 的内部模块"——这是目录重排，不减少文件/行/公共面，且最大单文件 `skill-store.ts` 4,983 行没有拆分目标；05 §4.3 只规定"Host 侧只有 runtime import 平台包"，没有家族内 DAG 规则（merge→commands 这种倒挂会保留）；06 没有任何行处理包体积/导出面。
- 建议：05 §4.2 给可验收目标：core 的单文件上限与 `skill-store.ts` 的拆分清单、31 exports 收敛到 N（按真实消费者清单）；家族内 DAG 规则写死并进门禁（如 domain 不得 import command 包，把 command catalog 类型下沉到 core/contract 或 runtime）；UI 4 包的客户端入口边界（见 P0-3）。

### P1-8 验收不可执行：无命名命令/文件/断言；已有门禁未被引用；"4 个 client 包"、"P0=P1=0" 不可复现

05 §9（05:246-258）逐条：

| 条目 | 可执行性 | 问题 |
|---|---|---|
| 9.1 0.68 兼容"核心命令/技能/记忆/审查可用" | 差 | 未列命令名/期望输出 |
| 9.2 fresh profile 命名行清单 | 中 | 思路对，但没写清单来源（实际是 `packages/evolution-all/cordis.patch.yml` 31 行 + `packages/evolution-host/cordis.patch.yml` 24 行 + `packages/evolution-host/tests/bundle-mutual-exclusion.spec.ts`） |
| 9.3 沙箱/文件 | 中 | 应点名 `skill_manage` 写 `$DSH_HOME` 的具体路径与断言语义 |
| 9.4 技能 provider rank | 差 | 未给可观察量；仓库里有 `packages/evolution-skill-discovery/tests/catalog/rank-contract.spec.ts` 可引用 |
| 9.5 projection/跨会话/重启一致 | 差 | 未给数据文件/记录 |
| 9.6 review/PTC | 差 | 未给 `cacheReadTokens`/父 Session 事件数（07 §6.1 已给，05/06 未继承） |
| 9.7 jobs | 条件项 | "若使用" |
| 9.8 审批 | 差 | 未给命令序列 |
| 9.9 UI/React19 | 差 | "4 个 client 包"是写死计数（且 05:78 的合并可能变 3 包；两处需一致） |
| 9.10 迁移/回滚 | 差 | "有结论"不可判 |
| 9.11 独立复核 | 不可复现 | "P0=P1=0" 未定义评审范围/口径 |

- 仓库已有大量可复用了的机械门禁，05/06 一条未引用：`packages/scripts/verify-command-table.mjs`、`verify-bundle-rows.mjs`、`verify-store-kernel.mjs`、`verify-store-manifest.mjs`、`verify-dependency-closure.mjs`、`verify-arch-guards.mjs`、`smoke-packed-install.mjs`、`run-gates.mjs`，以及 07:74-78 的真实 turn 序列样例。
- 06 各行"验收"列也是定性（"生效/一致/可用/真机"），且 `06:187` 写死"610+ spec"（实际 627 个测试文件，见附录 A）。
- 建议：05 §9 与 06 每行验收改成"命令 + 期望输出/断言"三列（命令、期望、证据落盘路径），并把 `P0=P1=0` 改成"独立复核在 `<report>` 中逐条覆盖 §1/§2 列表且无 open P0/P1"。

### P1-9 参数模型→平台 Config 迁移无字段覆盖清单，存在双回退路径

- 代码事实：参数模型是 395 行 `params.ts` + 生成 144 行 `generated-params.ts` + 1,302 行 `generated-param-i18n.ts` + 8 语言 `generated/host-commands.ts`；参数分 E1/E2/E3 权限档（`params.ts` 每条带 `tier/authority/applies`，如 `evolution-approval.enabled` E3、`threatExemptLabels` E1），并有 `configEditor` 继承/覆盖列。
- 05/06 的写法：05:129 "平台 `settings`/`configForms` 能覆盖的表单就删自建 params 卡片；不能覆盖的聚合视图保留一个只读/迁移期命令，不双写"；06:123-124 "每行 `Config` + `settings/configForms` 逐步替代参数卡"。
- 缺口：没有"哪些字段能迁、哪些不能"的清单；没有处理 `.volatile()`（可编辑字段）与 E1/E2（模型不可写、只能 cordis.yml）的映射；`/evolution params` 命令是只读，但与平台设置页并行窗口的风险没有验收（"参数读写单路径"在 06:126 是口号）。
- 建议：06 row 11 加一张字段映射表（参数 id → 目标 Config 行 → 可编辑性 → 迁移期命令），并验收"同一字段只有一条写路径"（用现有 `verify-declared-config.mjs`/`verify-param-channel-parity.mjs` 扩展）。

---

## 3. P2（表述精度、条件项、验收细节；不阻断但应改）

- **P2-1 06 的数字是 src-only 快照，且与 05 §9"不写死行数"口径不一致**：本次复核 06 的 `113/10.9k`、`10/3.0k`、`6/2.6k`、`10/1.6k`、`5/2.9k`、`27/7.7k`、`53/7.0k`、`19/1.5k`、`38/6.6k`、`5/2,491` 全部与实际 src 计数一致（附录 A），但会被读作验收口径。建议在 06 头部注明"快照，用于定位，不作验收"。
- **P2-2 代码名精度**：`unit-store`（无此模块，应为 `store/` + `evolutionStore`）、`evolution-agent`（不在 20 包内，`preset-source.ts:63` 的注释是旧引用）、`review-tool-channel`（PTC 路径实际是 `review-ptc-channel.ts`，05:135 写错文件）、06:33 的 `evolution-core/src/{store,state,write,units}` 中 `units` 目录不存在（unit 文件是平铺的 `unit-kernel.ts`/`unit-journal.ts` 等）。
- **P2-3 生成事实自身有错，06 row 15 的"无第二套平台事实"过不了**：`capability-services.generated.ts` 把 `memory` 与 `skillUsage` 标成 `kind:'platform', required:true`（`packages/evolution-core/src/capability-services.generated.ts:40`、`:47`），而这两个是家族服务（`packages/README.md:77`：仅有的两个非 evolution 前缀家族服务例外；skillUsage 由 `evolution-skill-discovery/src/usage/index.ts:67-88` 提供）。生成器按名字前缀分类（`packages/scripts/gen-doctor-capabilities.mjs`：`probe.service.startsWith('evolution') ? 'family' : 'platform'`）。05:177 要"保留生成事实到可读性验证"之前，应先修这个分类，否则 doctor/C3 事实就是错的。
- **P2-4 skillUsage 归属表述与包图不符**：05:185 "skillUsage 由 skills/activity 共同拥有"；实际提供者是 `evolution-skill-discovery/usage`（`usage/index.ts:67-88`、`evolution-all/cordis.patch.yml:73-76`），`evolution-activity` 只是依赖它（`packages/evolution-activity/package.json` deps 含 skill-discovery）。
- **P2-5 jobs 镜像应直接写"不做"或写触发条件**：05:143/230/254 的"若引入/若使用"是可选终态；既然 RunRegistry 是唯一事实（05:142-144），额外镜像只增加同步面，建议写"0.68.0 不引入 jobs 镜像；若后续要，另立 DCR 并给出 RunRegistry→jobs 的单向只读投影验收"。
- **P2-6 rank 说明缺层语义**：05:96 说 rank 390 shadow 400 正确（`packages/evolution-skill-discovery/src/catalog/index.ts:52-69`；平台 filesystem rank 400 见 `packages/skill/skill-filesystem/src/index.ts:59-69`），但缺"层内 rank、层间最近层优先"（`packages/skill/skill/src/index.ts:373`；`evolution-all/cordis.patch.yml:79-88` 注释）。不补的话，preset 会话的行级 include/exclude 会被误以为在 profile 行生效。
- **P2-7 row 8 未点名 `maintenance_probe`**：06:88/92 只写 maintenance 独立行；`maintenance_probe` 是独立模型可见工具（`packages/evolution-maintenance/src/enrichment.ts:3`、`evolution-all/cordis.patch.yml:120-121`），应写进"不删/验收"。
- **P2-8 06:187 "610+ spec" 写死数字；06:189-190 引入"契约测试从 `.d.ts` 编译"是新的生成物**：应写"以基线测试集全绿为准 + 新增 X 类契约测试"，并说明 `.d.ts` 来源（安装物 vs `src/` 深导入）与失效检查。
- **P2-9 05 §4.1/§5.10 的"agent-preset 行"和"bundle 只含 YAML/preset"是 0.65 残留**：0.66 起 family 不提供 preset 包/行（`INSTALL.md:45`），bundle 里只有 row；应删掉"preset"或注明"平台 side 的 agent-preset，不是 family bundle"。
- **P2-10 05:177 与 §3 自相矛盾**：§3 说"自建 `PLATFORM_SERVICE_PROBES` 与平台 API catalog 重复"可收敛，§5.11/06:169 又说"API catalog 可读前保留生成事实"；需要一个 owner 与删除条件（否则两边都留）。
- **P2-11 05:5 "本文经两轮独立评审修正"、05:262 "平台有包不等于默认装配" 等表述不可验证/无需改**；但 05:9 "0.3 的运行时骨架比 0.67.0 更完整"属评价，建议删除或给证据。

---

## 4. 证据审计 A：17 行矩阵 vs 真实产品能力

### 4.1 bundle 行（all 31 行 / host 24 行，全部 host 行是 all 子集）

| # | all bundle row（`evolution-all/cordis.patch.yml`） | 06 归属 | 判定 |
|---|---|---|---|
| 1 | evolution-platform | 15 | 覆盖 |
| 2 | evolution-core-runtime | 3/15/16 | 部分（projection unit 未点名） |
| 3 | **evolution-policy** | **无** | **缺**（见 P1-1） |
| 4-6 | evolution-io / io-node / authority | 16 | 覆盖 |
| 7-10 | evolution-state-storage / state-domain / state-store / state | 16 | 部分（`evolutionStore`/v2 未点名，见 P1-2） |
| 11-13 | memory / memory-files / tool-memory | 5 | 覆盖（threat 注入过滤未点名，见 P1-3） |
| 14 | skill-usage | 1/9 | 部分（归属描述错，见 P2-4） |
| 15 | tool-skill-manage | 2 | 覆盖 |
| 16 | evolution-skill-catalog | 1 | 覆盖 |
| 17 | evolution-skill-discovery | 4 | 覆盖 |
| 18 | evolution-approval | 10 | 覆盖（policy 混淆见 P1-1） |
| 19 | evolution-threat | 9 | 部分（只写写时扫描） |
| 20 | evolution-review | 7 | 部分（aux 行为缺，见 P0-1） |
| 21 | evolution-curator | 8 | 覆盖 |
| 22 | evolution-commands | 11 | 覆盖（preset install 过覆盖，见 P1-4） |
| 23 | evolution-maintenance-tools | 8 | 部分（`maintenance_probe` 未点名） |
| 24 | evolution-activity | 9 | 部分（行合一） |
| 25 | evolution-feedback | 9 | **弱/缺**（不在"不删"） |
| 26 | evolution-learning-graph | 9 | **弱/缺** |
| 27 | evolution-replay | 9 | **弱/缺** |
| 28 | evolution-skill-health（disabled） | 4/12 | 覆盖但和 05:78 合并 UI 冲突 |
| 29 | evolution-ui | 12 | 覆盖（懒加载声明无事实） |
| 30 | evolution-merge | 6 | 覆盖 |
| 31 | evolution-merge-ui | 12/6 | 覆盖 |

### 4.2 其他权威面

| 能力面 | 权威来源 | 06 归属 | 判定 |
|---|---|---|---|
| 模型工具 5 个：`memory`/`skill_manage`/`skill_search`/`maintenance_probe`/`merge_stage` | `packages/README.md:59` | 5/2/4/8/6 | maintenance_probe 未点名 |
| 命令表 60+ 子命令（含 `learn`/`offload`/`condense`/`graph`/`skill-domain`/`mutations`/`release`） | `docs/commands.md`、`host-command-defs.ts` | 11（一 row） | 部分：解析器保留写了对，但 `learn`（写 `evolution/events` 时间线，`host-commands/handlers.ts:228-273`）、`offload/condense`（治理子 Agent，`host-commands/governance-commands.ts:2`）没有独立归属 |
| 5 个 host route 面（approval 6、skill-history 7、skill-health 1、merge 5、diagnostics 1） | `evolution-client-kit/src/generated/routes.generated.ts:1-32` | 10/15/12 | 覆盖（Typert 条件化） |
| 5 个投影 unit（activity/evidence/reads/history/signals） | `evolution-core/src/runtime/projections.ts:45-103` | 无 | **缺** |
| 服务面 39 项（含 `evolutionPolicy`/`evolutionLlm`/`evolutionStore`/`evolutionProjections`） | `evolution-core/src/platform-services.generated.ts:7-47` | 15（一行） | 部分：`evolutionLlm`（`runtime/llm.ts:25-88`，模型调用失败分类）无任何 row |
| 后台生命周期：curator / review cadence / discovery 投影 / skill-health | 各包入口 | 8/7/4 | 基本覆盖 |
| 安装形态：all/host 两 bundle | `INSTALL.md:45`、bundle yml | 14 | 覆盖；preset install 多写（P1-4） |
| 参数 dial 40+（E1/E2/E3） | `params.ts`、`packages/PARAMETERS.md` | 11 | 部分（无字段清单） |
| 生成物面（bundle YAML、client routes/contracts/states/fallbacks、gate manifest、i18n） | `packages/README.md:65-69`、`packages/scripts/` | 17（部分） | **缺**（无收敛行，见 P0-3） |

**结论**：17 行覆盖了主功能面，但至少 6 类能力没有可靠归属：**policy 控制面、evolutionStore v2 + 5 个投影 unit、review aux 行为合同、feedback/replay/learning-graph、PTC review 等价实现、生成物/门禁元层**。此外 `preset install` 是"被合并/删除吞掉"的反向错误（已删功能被写回）。

---

## 5. 证据审计 B："宏观功能不变"是否偷换概念（保留行为 vs 保留实现）

| # | 05/06 表述 | 实际保留的是 | 风险/建议 |
|---|---|---|---|
| 1 | 05:134 "Review 保留 frozen-prefix 执行器…single-flight/lease/timeout/账本" | 实现名；没有用户可观察量（默认 aux、不 append、缓存复用、阈值、一次/会话） | **典型"保实现不保行为"**；按 P0-1 补行为合同与验收 |
| 2 | 06:80 "主 review 循环不变" | 实现名 | 同上；refactor 内部平台调用即可"循环不变"而行为漂移 |
| 3 | 05:150 / 06:112 "policy 用平台 approval…不再复制 policy" | 把 `approval` 会话策略（ask/never）与 `evolutionPolicy` 控制面混为一谈 | 见 P1-1；改写后两者分列 |
| 4 | 06:101 "平台 `messageFeedback` 仅用于消息反馈" | 暗示反馈被平台覆盖；家族 feedback 不在"不删" | 见 P1-3；明确保留 `evolutionFeedback` 及 `skill_manage feedback` 生产链 |
| 5 | 05:267 "不合并 UI 成一个大包；client 按域懒加载，失败面隔离" | 与 05:78 合并 skill-health UI、与现状静态单 bundle 相反 | 见 P0-3；二选一并给验收 |
| 6 | 06:136 "UI 懒加载" 列为"不删" | 现状不存在（无 lazy/Suspense/error boundary） | 同上；改为"新增并验收"或删除 |
| 7 | 05:171/182/218、06:125/144-147 "preset install/变体安装" | 已退役功能 | 见 P1-4 |
| 8 | 05:143 "ctx.jobs 只能作为运行中实时视图的补充（若需要）" | 可选新增同步面 | 建议写"不做" |

---

## 6. 证据审计 C：删除 / 搬家 / 新增（哪些真减少复杂度）

| 类别 | 条目 | 证据 | 判断 |
|---|---|---|---|
| 真减少 | 生成 inject 代理（23 文件 / 69 行） | `*.inject.generated.ts` 计数 | 真删，但量小（05:87） |
| 真减少（条件） | 手写 `*Like`/20 个 contract 文件 | `evolution-platform/src/contract/` 20 文件；`src/ports.ts` 20 组 | 只有选 P1-6 的 (a) 才真减少；否则换名+新增 helper |
| 真减少（条件） | route-client/fallbacks/states/传输层 | `evolution-client-kit/src/generated/*`、`src/seam.ts` | 只有 Typert 全量通过并一次切换才真减少；05:164 仍是条件态 |
| 真减少（条件） | 自建 params UI / doctor 平台视图 / skill catalog codec/journal | `generated-param*`、`doctor-view.ts`、`catalog-codec.ts` 等 | 需逐项等价证明（05:227-231 已写前置条件，可保留） |
| 真减少 | `evolution-merge-engine` 并入 merge | 该包 src 1 文件 / 50 行 | 包数 -1，但 vendored pipeline 仍在（`evolution-merge-engine/vendor/`），复杂度减少有限 |
| 搬家/换名 | `evolution-platform` → `evolution-runtime` | 05:77 | 名字变化；若同时保留 facade 则无净减少 |
| 搬家/换名 | core 拆 3 个内部模块 | 05:81 | 目录重排；170 文件/33k 行/31 exports 不变（P1-7） |
| 搬家/换名 | skill-health UI 并入 `evolution-ui` | 05:78 | 代码迁移，且把 disabled 功能并入常驻 bundle（P0-3） |
| 新增层 | typed helper/facade | 05:85/224、06:168 | 取决于 P1-6 决策；默认是新增 |
| 新增面 | `evolution` inspect provider | 05:178、06:168 | 新服务/新 fallback 面，需说明旧 doctor 视图删多少 |
| 新增同步面 | jobs 镜像（可选） | 05:143 | 建议不做（P2-5） |
| 新增生成物 | Typert 双 face 生成链、契约测试从 `.d.ts` 编译 | 05:164、06:190 | 条件态/新增生成物；与要求 3 相反，需给"用生成换掉了哪些手写"的账 |
| 新增代码 | 迁移表/版本门禁 | 05:209-218 | 必要（数据安全），但要计入基线 |

**净账**：按 05 现有文字，0.68.0 的删除额约等于 69 行 + 条件项，而新增是 1 个 typed helper 层 + 1 个 inspect provider + 可能的 Remote 生成链 + jobs 镜像 + 迁移代码；对"不产生屎山"没有说服力。

---

## 7. 证据审计 D：包与 UI 拓扑

- 包数量与体量：19 个 `evolution-*` + `test-support`；src 609 文件/92,762 行；`evolution-core` 170/32,996（`skill-store.ts` 4,983）；`evolution-merge` 113/10,928；`evolution-ui` 53/6,983；`evolution-client-kit` 38/6,578；`evolution-commands` 27/7,708；`evolution-skill-discovery` 38/3,510；`evolution-review` 10/3,050。
- 依赖方向：`evolution-merge` → `evolution-commands`（`src/command-surface.ts:3`、`src/commands.ts:2`）是域包依赖命令包；`evolution-activity` → `evolution-skill-discovery`（usage）也跨域；无环，但 05 §4.3 没有家族内 DAG 规则，core 拆分后新增环的风险无门禁（现有 `packages/scripts/verify-dependency-closure.mjs` 可扩展）。
- UI：`evolution-ui/src/client/index.ts:6-14` 静态 import settings+history，单 bundle；无 `React.lazy`/`Suspense`/error boundary（client-kit 20 文件亦无）；`evolution-skill-health` 默认 disabled（`evolution-all/cordis.patch.yml:137-139`）但其 client 面板 303 行；`evolution-merge-ui` 是独立 workbench view（`src/client/index.ts`），05:81 "不合并 merge-ui"正确。
- 结论：05:74-81 的拓扑结论（"不强行 9 包/不合并 UI"）方向对，但 (1) 没有给出 20 包/31 exports/单文件上限的收敛目标；(2) 其自身合并建议与"不合并 UI/懒加载"冲突；(3) UI 懒加载/错误隔离是"现在没有、方案也没落地"的能力，不能写成"不删"。

---

## 8. 证据审计 E：验收可执行性（结论见 P1-8）

补充两个正面样例，建议统一采用：

- 07:74-78：真实 turn 序列 + 计数/review 次数/父 Session 事件数的断言方式（可执行）。
- 仓库机械门禁：`packages/scripts/verify-command-table.mjs`、`verify-bundle-rows.mjs`、`verify-store-kernel.mjs`、`verify-store-manifest.mjs`、`verify-dependency-closure.mjs`、`verify-arch-guards.mjs`、`smoke-packed-install.mjs`、`run-gates.mjs`（均在 packages/scripts 下，已存在）；以及 `packages/evolution-skill-discovery/tests/catalog/rank-contract.spec.ts`、`packages/evolution-host/tests/bundle-mutual-exclusion.spec.ts`。

---

## 9. 一次性到位检查（新硬要求）

| 检查项 | 现状 | 判定 |
|---|---|---|
| 只发一个版本、不拆兼容/重构 | 05:1/3、05:235-237、06:5/194、03:3-5 | 通过 |
| 不保留旧/新双路径 | 05:237/268、03:72-75 | 通过（原则） |
| 不以工作量/排期裁剪 | 05:3、03:75 | 通过 |
| 最终架构唯一 | 05:74/79/88（DCR）、05:137/164（spike 决定）、05:143（可选 jobs） | **不通过**（P1-5） |
| 无"未完成也可发布"逃生口 | 03:38 PTC 例外 | **不通过**（P0-2） |
| 交付物一次切换 | 05:164/06:135 仍是"spike 前继续 exact fetch"（过渡态） | **部分**（可接受但需写死判定条件与失败处置） |

---

## 10. leader 应改 05/06 的具体条目（可直接引原文改）

| # | 位置 | 原文（引） | 改成 |
|---|---|---|---|
| 1 | 06 row 7（06:77-82） | `当前入口 … review-child.ts（仅 PTC fallback）`；`当前实现 … PTC 回退时伪造 child`；`新代码 … review-ptc-channel 删除伪 child，直接调 ptcRuntime + allowlist；… 主 review 循环不变`；`验收 冻结边界、并发、取消、PTC 真机、review 完成唯一通知` | 拆 7a/7b；7a 写 aux 行为合同与 07 的真实 turn 序列验收（默认 aux、冻结父前缀、无父 Session append、cacheReadTokens>0、10/10/20、substantive 3/200/500、completed deferred、completion 一次、消费点清零、notice 未结窗口、reviewWakeInject/reviewNotice、总结开始节点）；7b 写 PTC：detached Session 是真实 Session（原因=嵌套帧写 `exec.agent.session`），0.3 用 `SessionStore.prepare/enter/announce` 重建 + `ctx.ptcRuntime.run` + bindings→显式过滤后的 `tools.execute`（0.3 无 `toolSet`）；allowlist 执行点二选一（调用前过滤 vs scoped `tools.restrict`）并验收 |
| 2 | 05 §5.5（05:132-138） | `Review 保留 frozen-prefix 执行器…`；`伪 child 只在 PTC 回退分支…` | 第一段补三句 aux 行为与 07 引用；第二段按上表重写；文件名改为 `review-ptc-channel.ts` |
| 3 | 03:38 | `PTC-only 伪 child 改为可用的平台 PTC seam，或明确 0.68.0 未完成（不能静默降级）` | 删除"或未完成"：PTC review 是 0.3 自带 ptc preset 的必需能力（`web-app/presets/ptc.patch.yml:127-128`），必须在 0.68.0 通过；给失败处置 |
| 4 | 05 §4.2（05:74-81） | `物理合并是后续 DCR，不作为 0.68.0 的发布阻断项`；`…由 DCR 决定`；`evolution-skill-health 的 UI 并入 evolution-ui（若确实只是只读面板）` | 去掉 DCR 延后：写明 0.68.0 的最终包拓扑与每个包的去留；skill-health UI 不并入（或给出懒加载/错误隔离与验证）；补 `skill-store.ts` 拆分与 31 exports 收敛目标 |
| 5 | 05 §4.3（05:85）、05:224、06:168 | `通过 runtime 的 typed helper 或平台 service definition 类型访问平台`；`改 typed helper/平台类型；保留 typed facade`；`typed runtime helper（不手写 Like）` | 二选一定稿：删 contract/ports 层改直连平台类型（列 20 文件删除清单）或保留 facade 并列出删掉的实现；补 import 方向门禁 |
| 6 | 05:267、06:136 | `不合并 UI 成一个大包；client 按域懒加载，失败面隔离`；`不删 现有 plugins.detail.section 注册…UI 懒加载` | 改为可验证项：UI 拆分/懒加载/错误边界作为 0.68.0 交付（给组件边界与验收）或删除该声明；两类表述二选一 |
| 7 | 06 row 9（06:95-104） | `## 9. Activity/Feedback/Replay/Learning graph/Threat`；`不删 跨会话账本、threat、policy、skillUsage` | 拆 9a-9e；"不删"补 feedback/replay/learning-graph；threat 写"写时扫描 + 注入侧过滤 + 豁免"；明确平台 messageFeedback 不替代家族 feedback |
| 8 | 06 row 10（06:106-115） | `policy 用 approval.overrideOf/setPolicy 读取，不再复制 policy`；`验收 … policy 不双写` | 改写为 session approval policy（ask/never）与 `evolutionPolicy` 控制面两个对象；后者新增 row（见 #9） |
| 9 | 06 新增 row（建议 18） | — | 「Policy/控制面」：`evolution-core/src/policy.ts` + `evolution-policy` row；不删 snapshot/guard；验收=内存预算拒绝、review 间隔、curator 阈值、protectedSkillNames、4 个 stage 生效，模型工具改控制键被拒 |
| 10 | 06 row 16（06:172-181） | `当前入口 … {io,io-registry,io-node,state,store}…`；`当前实现 NodeFs/HomeFence；unit-store 16 域…` | 点名 `evolutionStore`/`state/store-plugin.ts`/`state/migrate.ts`/`store/types.ts:13-30`/5 个 projection unit；验收加 `migrate state --to v2`/`--revert`、双进程 home、5 个 unit 的重启一致 |
| 11 | 06 row 11（06:117-126）、14、13 | `不删 … 迁移命令（migrate state/preset install）`；`变体安装迁 pluginManager`；`变体安装迁移并清理旧 profile 行` | 删除 preset install/变体安装（0.66 已退役）；改为 legacy 安装形态识别（doctor `InstallFormId`）并验收；保留 `migrate state` |
| 12 | 05:171、05:182、05:218 | `变体安装（/evolution preset install 写 profile patch）迁移到…`；`migrate state/preset install 都是独立功能`；`migrate state、preset install 旧迁移路径保留` | 删 preset install；只留 `migrate state` 与 doctor 安装形态识别 |
| 13 | 05 §9（05:246-258） | `4. 技能：…`；`9. UI/React19：4 个 client 包…`；`11. 独立复核：P0=P1=0` | 每条改"命令+期望输出"；"4 个 client 包"改为"全部 client 包（当前 4 个，以 manifest 为准）"；`P0=P1=0` 改为"独立复核报告逐条覆盖 P0/P1 清单且无 open 项" |
| 14 | 06 各行"验收" | 定性短语（`生效/一致/可用/实测`） | 统一三列：命令、期望输出/断言、证据落盘；引用既有 verify-*/spec（P1-8） |
| 15 | 06 头部（06:3-5） | `本矩阵是 0.68.0 的目标实现` | 补一句"行内文件/行数为 2026-12-14 src-only 快照，仅用于定位，不作验收口径"，避免与 05:246"不写死行数"冲突 |
| 16 | 06 新增 row（建议 19） | — | 「生成物与门禁元层收敛」：给当前基线（见 §P0-3）、删除清单（inject 代理 23/69 行、陈旧 i18n 死串如 `host-commands.ts:276-284`、重复 i18n 生成、可合并的 verify 入口）、每轮汇报差异的门禁 |
| 17 | 05 §4 新增 §4.4 | — | 「膨胀基线与门禁」：基线快照 + 允许新增/必须减少的清单 + 复算命令（附录 B） |

---

## 11. 已核对成立、无需改的方案断言（公平性清单）

| 05/06 断言 | 证据 |
|---|---|
| 0.3 `tools.register` 单参、`when`/`resolve` 删除，`restrict` 只作用于继承工具且必须 scoped，`guard` 只能减少许可 | `packages/core/tools/src/index.ts:168`、`:273-295`、`:583-595`；`src/events.ts`（tools/pre-execute 存在）；`01:92-94`、`02:154-158` |
| `subagents.spawn` 支持 `agentPreset`、`fork` 拒绝 | `packages/subagent/subagent/src/index.ts:659`（`agentPreset` 与 `inheritsParentContext` 冲突即拒） |
| `plugins.detail.section` 在 0.3 仍存在；客户端硬变更是 React 19.3 | `packages/client/ui-plugin-manager/src/client/index.ts:156`、`PluginManagerPage.tsx:711`；`apps/web/package.json`（`react ^19.3.1`） |
| `sessionPanelActivities` 存在且由 client plugin `ctx.inject` 注册 | `packages/client/ui-agent-team/src/client/mount.ts:72-73`、`ui-jobs/src/client/index.ts:50` |
| `ctx.remote.$mount` 存在；`api-remotes` 是平台闭集 | `packages/api/remotes/src/client/index.ts:221`；`packages/typert/protocol/src/types.ts:626` |
| `ctx.jobs` 进程内、owner=Session、unowned 无 fence | `packages/jobs/jobs/src/index.ts:58-78` |
| web-app 在 host 面禁用 skill-filesystem/tool-skill，preset 自持 | `packages/bundle/web-app/cordis.patch.yml:646-650`；`presets/*.patch.yml` |
| 平台 commands 是扁平注册 | `packages/interaction/commands/src/index.ts:285`、`:328` |
| 家族 provider rank 390 shadow 400、同步 invalidate、行级 include/exclude/invocation | `packages/evolution-skill-discovery/src/catalog/index.ts:28-69`、`:90-100`、`:118`、`:221-303`、`:390`；`packages/skill/skill-filesystem/src/index.ts:59-69` |
| RunRegistry 是 durable run 索引、平台 jobs 不能替代 | `packages/evolution-core/src/run-registry.ts`（780 行）；`evolution-platform/src/contract` 中 run 形状 | 
| 后台 pending 跨回合、storageDomain 三表 | `packages/evolution-approval/src/index.ts:243-332`；`evolution-all/cordis.patch.yml:97-107` |
| 动态 restricted preset 已实现（父 document + allow） | `packages/evolution-core/src/composition/ensure.ts:1-15`、`packages/evolution-core/src/subagent/kernel.ts:1`、`:106-112`（spawn+agentPreset）；`06:143-148` |
| PTC runtime 在 base bundle、ptc preset 用 tool-registry-ptc | `packages/bundle/base/cordis.patch.yml:428-429`、`:548-550`；`packages/bundle/web-app/presets/ptc.patch.yml:127-128` |
| 05 的 19 项"不能删"判断（NodeFs/HomeFence、unit 16 域、pending、命令解析、活动账本、threat/policy） | 见附录 C 对应文件；其中 policy/evolutionStore 需按 P1-1/P1-2 补 row，但"不能删"的结论正确 |
| 06 行内文件/行数（src-only） | 本次重算逐项一致（附录 A） |

---

## 附录 A：代码基线数字（2026-12-14 实测）

| 指标 | 数值 |
|---|---|
| `evolution-*` 包 | 19（+ `test-support` = README 的 20 包） |
| `src` 文件 / 行 | 609 / 92,762 |
| 测试文件 / 行 | 627 / 65,331 |
| `packages/scripts` .mjs / JSON | 144 个 / 24,182 行；26 个 JSON / 624,013 B |
| 全仓 .mjs（不含 node_modules） | 176 / 27,351 行 |
| 单文件最大脚本 | `verify-arch-guards.mjs` 189,904 B；`lint-waivers.json` 116,342 B；`family-facts.json` 115,706 B；`gate-manifest.json` 73,333 B |
| `evolution-core` | 170 文件 / 32,996 行；`package.json` 31 个 exports；最大 `skill-store.ts` 4,983 行 |
| 各包 src（文件/行） | core 170/32,996；merge 113/10,928；ui 53/6,983；client-kit 38/6,578；commands 27/7,708；skill-discovery 38/3,510；review 10/3,050；activity 5/2,885；curator 6/2,620；tool-skill-manage 5/2,491（index.ts 1,802）；platform 48/1,638；maintenance 10/1,629；merge-ui 19/1,481；memory 5/920；skill-health 12/704；merge-engine 1/50 |
| 生成物 | `host-commands.ts` 2,736 行；client-kit 生成 i18n 4 文件共 5,104 行（另有 5,099 行 `.d.ts`）；`generated-param-i18n.ts` 1,302 行；`generated-params.ts` 144 行；`capability-tests.generated.ts` 348 行；23 个 `.inject.generated.ts`（69 行） |
| bundle 行 | all 31 / host 24（host ⊂ all） |

## 附录 B：复现命令（PowerShell，只读）

```powershell
# 包/文件/行数（src-only，排除 test/spec 与 dist/node_modules）
cd D:\dsh\dsh-evolution-mirror\packages
foreach ($d in Get-ChildItem -Directory | Where-Object { $_.Name -like 'evolution-*' }) {
  $f = Get-ChildItem (Join-Path $d.FullName 'src') -Recurse -File -Include *.ts,*.tsx -ErrorAction SilentlyContinue |
       Where-Object { $_.Name -notmatch '\.(test|spec)\.' }
  '{0,-28} files={1,4} lines={2,7}' -f $d.Name, @($f).Count, (($f | Get-Content | Measure-Object -Line).Lines)
}
# 测试总量
(Get-ChildItem -Recurse -File -Include *.spec.ts,*.test.ts,*.spec.tsx |
  Where-Object { $_.FullName -notmatch 'node_modules|dist' }).Count
# 脚本元层
(Get-ChildItem packages\scripts -File -Filter *.mjs | Measure-Object).Count
((Get-ChildItem packages\scripts -File -Filter *.mjs | Get-Content | Measure-Object -Line).Lines)
((Get-ChildItem packages\scripts -File -Filter *.json).Count)
((Get-ChildItem packages\scripts -File -Filter *.json | Measure-Object Length -Sum).Sum)
# core exports
(Get-Content packages\evolution-core\package.json -Raw | ConvertFrom-Json).exports.PSObject.Properties.Name.Count
# bundle 行
Select-String -Path packages\evolution-all\cordis.patch.yml -Pattern '^\s+-\s+id:\s*(\S+)'
Select-String -Path packages\evolution-host\cordis.patch.yml -Pattern '^\s+-\s+id:\s*(\S+)'
# 生成物
Get-ChildItem -Recurse -File -Filter '*.inject.generated.ts' | Where-Object { $_.FullName -notmatch 'node_modules|dist' }
```

## 附录 C：本次引用的代码/文档索引（按主题）

- review/aux：`packages/evolution-review/src/index.ts:111-115,176-178,355,877-940,957-988,1008-1065,1175-1260,1439-1441`；`review-executor.ts:26-72,121,232-268,349-391,511`；`packages/evolution-core/src/constants.ts:124-136`；`delivery.ts`、`review-notice.ts`。
- PTC：`packages/evolution-review/src/index.ts:1218-1238`；`packages/evolution-platform/src/review-child.ts:1-19,60-124`；`packages/evolution-review/src/review-ptc-channel.ts:74-86,174,191-212`；0.3 `packages/ptc-runtime/ptc-runtime/src/index.ts:2-4,95-182`；`packages/core/tools/src/registry.ts:52-82`、`src/index.ts:168,273-295,556`；`packages/bundle/web-app/presets/ptc.patch.yml:127-128`；`packages/bundle/base/cordis.patch.yml:428-429,548-550`；`01:57,94`、`02:150-158`。
- policy：`packages/evolution-core/src/policy.ts:52-99,137-153,218-249`；`packages/evolution-all/cordis.patch.yml:33-34`；`packages/evolution-approval/src/index.ts:243-332`。
- store/投影：`packages/evolution-core/src/store/types.ts:13-30`、`store/service.ts:1-18,60-134`、`state/store-plugin.ts:66`、`state/migrate.ts`、`runtime/projections.ts:45-103`、`session-projection.ts:1-30`；`packages/evolution-commands/src/host-command-defs.ts:9`；`evolution-all/cordis.patch.yml:52-60`。
- activity/feedback/replay/graph/threat：`packages/evolution-activity/src/{index,feedback/index,learning-graph/index,replay/index,threat/index}.ts`（行数见附录 A）；`packages/evolution-core/src/memory-store.ts:834`；`packages/evolution-core/src/capability-services.generated.ts:26,35,40,47`；`packages/README.md:77`；`packages/evolution-skill-discovery/src/usage/index.ts:67-88`。
- 安装/preset：`INSTALL.md:45`；`packages/INSTALL.md:22`；`packages/scripts/install-layered.mjs:8-12`；`packages/evolution-commands/src/preset-source.ts:81`；`packages/evolution-commands/src/host-command-defs.ts:7-37`；`packages/evolution-commands/src/generated/host-commands.ts:276-284`；`packages/evolution-commands/src/doctor-view.ts:40-60,541-560`。
- UI/客户端：`packages/evolution-ui/src/client/index.ts:6-14`；`packages/evolution-skill-health/src/client/*`（Panel 303 行）；`packages/evolution-all/cordis.patch.yml:137-139`；0.3 `packages/client/ui-plugin-manager/src/client/index.ts:156`、`packages/client/ui-agent-team/src/client/mount.ts:72`、`packages/api/remotes/src/client/index.ts:221`、`apps/web/package.json`。
- 命令/参数：`packages/evolution-commands/src/command-catalog.ts`、`registry.ts`、`host-locale.ts`、`generated/host-commands.ts`；`packages/evolution-core/src/params.ts`、`evolution-ui/src/panels/settings/generated-param*`。
- 脚本/门禁：`packages/scripts/verify-*.mjs`、`run-gates.mjs`、`bundle-rows.json`、`gen-*.mjs`（清单与体量见附录 A）。
- 方案文档：`00:9-11`、`03:3-5,27-28,38,72-75`、`07:7-27,34-51,53-78,84,102,108-119`、`01:57,94`、`02:150-158`。
