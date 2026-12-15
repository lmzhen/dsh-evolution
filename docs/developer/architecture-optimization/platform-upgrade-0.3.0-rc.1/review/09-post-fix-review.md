# 09 · 修复后独立复核（第二轮：PTC review / 技能根迁移 / 规模 / ready 门控）

- 日期：2026-12-14（证据截止约 20:35）
- 复核对象：`D:\dsh\dsh-evolution-mirror` 当前工作树（`v0.67.0` 之上未提交改动 + 新增 `skill-root-migration.ts` / `skill-store-contract.ts` / `skill-snapshot.ts` / `migration-entry.ts`）；平台基线 `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`（`[platform]/`）；lab 证据 `D:\dsh\_lab\audit3\cgr\*.log`、`host-run6` 只作对照，不当作已复核结论。
- 方式：只读 mirror 产品代码；只读 lab 证据；在 mirror 重跑生成物校验与 `tsc` 子集，在 overlay 重跑 PTC 定向 spec 与迁移旧 fixture；用 4 个临时探针（`$TMP` 下，已清理）验证迁移纯函数语义。仅新增本报告，未改任何既有文件。
- **结论：仍阻塞（可继续下一步整改，不可发布）。** 原 P0-1 的代码机制已修复并由真实组合测试证明；原 P0-2 的“已验证”过度声明已改为候选口径；原 P1-7 / P1-8 关闭；迁移的严格 IO / 锁内 plan / dryRun / 空 manifest / rollback 配置按代码与探针成立；ready 门控闭环。但发布仍被 P0=2 项（发布门未过、05 §4.1 未全满足）和 P1=4 项阻断；`04` §46 的 scripts 读数不实且与 §45 自相矛盾。

严重度口径沿用 `codebase-defect-audit`：**P0** = 发布门硬阻断/正常路径功能失效；**P1** = 满足一个前置条件即确定性失败或硬规则不达标；**P2** = 死代码、文档/记录不一致、窄边界残留。

---

## 一、已关闭 / 已核实（先给结论）

### 1. 原 P0-1（PTC review 嵌套工具）— 已修复，机制成立（实测 + 源码）

- 修复机制：`packages/evolution-review/src/review-ptc-channel.ts:110-121` 为 review 建独立 scope（`createScope(this.ctx, scopedAgent, { parent: parentAgent })`，`scopedAgent = Object.create(parentAgent)`），`scope.ctx.plugin(NativeToolRegistry)` 在该 scope 装原生 root；`executeTool`（`:123-141`）以 `reviewAgent = scopedAgent` 调 `host.tools.execute`。平台 `ToolsService.execute` 以 `input.agent` 选根（`[platform]/packages/core/tools/src/index.ts:556-575`），`selectBaseRoot` 沿 scope 链取最近 root（`:482-489`），review scope 的 native root 覆盖父 PTC root；`registered()` 沿 `chainLayers(scopedAgent)` = `[scopedAgent → parentAgent → presetKey]` + global 继承父/预设注册，`read/glob/grep/skill` 与家族全局工具都可解析。
- 不建 child Session：`Object.create(parentAgent)` 共享 `session`，仅以 own `ctx` 指向 `scope.ctx`（`:111-113`）；`createScope` 只建 Cordis scope/fiber，不产生 Session。`channel.dispose` await `scope.dispose()`（`:209-213`），`index.ts:1390,1398` 在 teardown 中 `await channel?.dispose?.()` 并 `ptcChannelHost?.dispose()`。
- 写入 origin：`execute()` 捕获 `currentReviewContext()`，每次 binding 调用用 `withReviewContext` 重新包裹（`:175-178` 与 `:130`）；`resolveExecOrigins` 首判 review context（`skill-store-contract.ts:400`）→ approval/library 均为 `background_review`。
- 测试：`packages/evolution-review/tests/review-ptc-channel.spec.ts:75-103` 是真实 `ToolRuntime` + 父 scope `PtcToolRegistry` + 真实 `ctx.tools.execute`，断言 `read` 可执行；我在 overlay 重跑该 spec：**4/4 passed**（20:31）。`review-after-ready.log`：16 files / 86 tests passed（20:07，晚于 20:04 的 native-scope 改动；overlay 与 mirror 的 `review-ptc-channel.ts`/`index.ts` 仅差末尾空行）。
- 可见面/可调用面：`:167` 的 instruction 动态列出绑定 allowlist，并声明继承 SDK 中其他工具未绑定、不可调用；旧 P1-1 的“完全不说明”已消除。**残留见 P1-2。**
- 仍未证：真实 PTC 会话的端到端（见 P0-1、P1-4）。

### 2. 原 P0-2 的“对外过度声明”— 已改为候选口径（确定）

- `README.md:11-15` 改为 `Target platform line: ... (0.68.0 candidate)`，并明列 registry fresh / real PTC / browser / independent review 未完成；`README.zh.md` 无 “Validated”；`CHANGELOG.md:1,10` 标 `(planned)`/“未发布候选”“未完成”。但 `CHANGELOG.md:5` 仍写“父前缀冻结、无 parent append、aux 行为保持”且未标未验证（见 P2-4）。门本身仍未过 → P0-1。

### 3. P1-7 重复 import — 已修（确定）

`packages/evolution-skill-discovery/tests/awareness.spec.ts` 现仅一组 import；skill-discovery 33 files / 142 tests 的记录与后续日志未再报加载失败。

### 4. P1-8 / P0-3 的规模项 — skill-store 拆分与行数/最大文件达标（实测）

- 实测（mirror，`packages/evolution-*/src/**/*.ts`）：**567 文件 / 92,208 行**（总行口径；基线 92,250，−42）；最大文件 `skill-store.ts` **3,912** 行（<4,000）；19 包不变。`04:541` 的“565 个”与实测 567 不符（`04:523` 的 92,103/565 为拆分前旧值）。
- 拆分：`skill-store-contract.ts`（667 行，顶层类型/根/来源/路径 helper，`skill-store.ts:137-138` re-export）；`skill-snapshot.ts`（711 行，`SkillSnapshotPublic` + `skillSnapshotMethods`），`Object.assign(SkillLibrary.prototype, skillSnapshotMethods)` 挂回（`skill-store.ts:3790-3791`）。`SkillSnapshotHost` 列出的状态（root/io/limits/rootGate/sidecars/dirOf/lockPort/...）仍是同一个 `SkillLibrary` 实例，无第二份存储；snapshot/restore/archive 方法体相对 `v0.67.0` 为搬移。
- 等价性：`core-after-split.log` **196 files / 1718 tests passed**（20:15，晚于 20:15:38 的拆分写入，含 snapshot/archive/undo）；我在 mirror 上重跑 `compile-family-host`（platform/core/review/commands 4 包对 0.3 `.d.ts`）**exit 0 / 0 error**，证明 prototype merge 的 strict tsc 可通过。19 包全量 tsc 未跑。
- 生成物：`capability-tests.generated.ts` 已移到 `tests/`；mirror 上实测 `gen-capability-graph --check` OK（19/32/218）、`verify-capability-graph . --check` OK（19/218/acyclic）、`gen-capability-tests . --check` OK（339 cases）、`gen-platform-services . --check` OK（40）、`gen-capability-report-facts . --check` OK（35/0/0）、`gen-bundle-patches --check` OK、`verify-bundle-rows` OK、`verify-skill-roots packages --strict` OK。`guard-after-split.log` 的 1 个失败（review declared inject `["agents"]`）现已不复现：mirror `capability.ts:6` 与 `src/index.inject.generated.ts` 均为 `['agents','evolutionSkillRootReady']`，overlay 当前 `gen-capability-graph --check` OK（但修复后无重跑记录）。

### 5. 迁移 P1-2/3/4 的代码修复 — 按代码与探针成立（实测）

- 严格 IO：`skill-root-migration.ts:83-96` 的 `listSafe/existsSafe/readTextSafe` 不再吞异常（直接 `io.list`/`io.exists`；`readTextSafe` 先 exists 再 read；缺失由 IO seam 的 ENOENT→空/不存在三态负责）。探针 3：`list(oldRoot)` 抛 EACCES → `migrateSkillRoot` 抛错、无 manifest、`fam` 留旧根。
- plan 在锁内：`:186-207` 把 `planSkillRootMigration` 与 `applySkillRootMigration` 放进同一 `runExclusive` 回调；`:199-202` dryRun 只返回 plan；`:217-222` 无 move 项直接返回、不写空 manifest。探针 1：dryRun → moved=0、fam 留旧根、新根无 fam、无 manifest；探针 2：fresh home → 无 manifest、不建新根。
- 配置：`migration-entry.ts:41-52` 新增 `Config { dryRun, rollback }`；`:84-100` apply 先 `whenReady`；rollback 走 `rollbackSkillRootMigration` 后 return（不 provide ready）；dryRun 走锁内 plan 并 log move/leave/collision 后 return（不 provide ready）；正常路径才 `ctx.provide('evolutionSkillRootReady', ready)`；`planOnly` 已删除。
- 旧 fixture 重跑（镜像当前模块，20:31）：`node --experimental-strip-types test-skill-root-migration.mjs` exit 0，moved/restored/collision/resume OK。该 fixture 的 IO 仍吞错，**不覆盖** strict IO / dryRun / 空 manifest / 锁内 plan；这四项只有我的临时探针与 host-run6 实机 apply 佐证，仓库内无 spec（见 P1-3）。
- ready 门控：catalog/discovery/usage/tool-skill-manage（原有）与 review/merge/curator/skill-health/commands/maintenance/learning-graph 的 `capability.ts` 均为 `requires: evolutionSkillRootReady`；host/all bundle 都含 migration 行（authority 之后、state 之前）；`test-support/activation.ts:34-41` 幂等提供 ready。`review-after-ready`、`merge-after-gating`、`gating-other-tests`、`post-split-other` 记录通过（但都跑在 overlay，见 P2-4）。

### 6. DCR-01 归属修订 — 作为设计边界可接受，但文档未同步（见 P2-4）

- 修订理由成立：迁移行在 state/unit-store 之前，启动期读不到 tree manifest；`knownNames` 从未被传入；foreground 创建不写 `.hermes-managed`（`skill-store.ts:1570-1577`），`managed` 即 marker（`:794`）。这类技能留在旧根、由平台 filesystem 原生 provider 提供，文件不丢，只是不进家族 catalog/health/merge。作为“不猜、不双写、未归属留给平台”的边界可接受；前提是 DCR/03/06/08 的旧归属描述同步改掉——目前未做到（P2-4）。

---

## 二、P0（发布阻断；非本轮修复代码的新缺陷）

### P0-1 发布门证据未齐（原 08 P0-2 的剩余项；对外声明已降级，但门仍未过）

- 位置/证据：
  - `05-宏观重构设计-平台原生.md:243-252`（§9 发布门 1–8）与 `08-分组分步优化计划.md:168-185`（G6/G7/G8）逐条对照，当前仅“正式 apply”有 host-run5/6 实机记录；`04:543-553`（§43/§45/§46/§47）明确仍有未验证项。
  - 门 1 行清单：只有 doctor success 与“行未报 failed”，没有重启后的 32 行 `pluginInventory/list` 清单（04 未给）。
  - 门 2：真实 PTC/aux 模型回合、父前缀 `cacheReadTokens`、父 `session.seq`/事件数对比、10/10/20 阈值与一次 completion 的真实 turn 序列均无读数（04 自述未验证）。
  - 门 3：真实 PTC review 未跑；P0-1 的修复只有组合单测（且见 P1-2 host 形态缺口、P1-4 证明范围）。
  - 门 4：迁移只做了正式 apply（host-run5/6），**dry-run/回滚未真机**；无 collision/EACCES/并发双进程真机。
  - 门 5/6/7：merge authoring、pending、memory 注入/预算、activity/replay/threat、React 19 真实浏览器 console/交互、exact fetch 唯一传输均无 0.3 真机证据；G6 门未过。
  - 门 8：registry fresh install 未做（host-run5/6 是本地 tarball/offline）、全量 `full/local/ci-static/ci-release/mutation/traceability` 未跑、独立复核 P0=P1=0 不成立（本报告）。
- 影响：按 05 §9 与用户“真机验收才算过 / 发布前过代码质量（独立复核＋逐条复验）”的硬要求，当前不能发布。
- 建议：按 P0-1 列表逐项补实机读数（保留原始日志/JSON 路径），再做一轮完整独立复核；README/CHANGELOG 的未验证清单与 04 对齐。

### P0-2 05 §4.1 “一次性到位、全部满足”仍未满足（原 08 P0-3 部分关闭）

- 已达标：4.1(1) 不新增包（19）；4.1(4) 净行数 92,208 < 92,250、最大文件 3,912 < 4,000、`skill-store` 已拆；4.1(6) UI 两包仍在。
- 未达标/无新证据：
  - 4.1(2) 影子层/生成层“只减不增”未动：`src` 仍有 23 个 `*.inject.generated.ts`、35 个 `*.generated.ts`；`evolution-client-kit/src/generated/` 仍含 `route-client`/`fallbacks`/`routes`/`states`；`*Like` 影子类型未清（`src` 内 `type/interface *Like` 命中 122 处）。
  - 4.1(7) 脚本未收敛（P1-1）。
  - 4.1(3)(5) 无新增证据；G7.4 的“指标报告”只有 04 §46 数行且含错误读数（P1-1、P2-4）。
- 影响：用户“只发一个 0.68.0、一次性到位、不按工作量裁剪”的硬要求目前只完成 skill-store 一项；05 §4.1(8)“全部满足…不满足不得发布”仍触发。
- 建议：4.1(2)(7) 纳入同一批整改，或由用户显式改范围并同步改写 00/03/05/06/07/08；补可复现的 G7.4 指标报告（命令 + 输出）。**不要以“兼容版先发”静默替代（用户已否决）。**

---

## 三、P1

### P1-1 scripts 未收敛，且 `04` §46 的读数不实、与 §45 自相矛盾

- 位置：`04-验证记录.md:541`（“packages/scripts 144 个 .mjs / 25,362 行（基线 156 / 25,938，数量与行数均下降）”）；`04:527`（“scripts 未收敛”）；`08:176`（G7.3“156 .mjs/25,938 行只减不增”）；`05:104`（4.1(7)）。
- 证据（实测 mirror）：
  - 递归 `packages/scripts/**/*.mjs`：**156 个 / 25,956 非空行**（总行 27,285）；基线 156 / 25,938 → 文件数不变、**+18 行**；`git diff --name-status v0.67.0 -- packages/scripts` 只有 7 个 `M`，**无 `D`**（未删任何脚本）。
  - 顶层 `packages/scripts/*.mjs`：144 个 / 24,200 非空行。
  - 144 只是顶层文件数；25,362 与两种口径（顶层 24,200、递归 25,956）都对不上，无法复现；`04:541` 的“数量与行数均下降”为假。
- 影响：G7.3 / 05 §4.1(7) 硬规则仍未过（P0-2 的一部分）；发布记录含不可复现读数，独立复核无法按记录复算。
- 建议：真删/替换一次性脚本，把递归行数压回 ≤25,938，或由用户显式豁免并写入 05/08；修正 04 §45/§46 冲突，写明测量命令与口径；更新 08 G7.3/G7.4 状态。

### P1-2 PTC review 的“绑定面/指令面”仍是固定全集，不是父 catalog 交集；host bundle 下确定性失败（新残留）

- 位置：`packages/evolution-review/src/index.ts:1202`（`AUX_TOOL_ALLOW` 7 个名字）、`:1205`（`ptcOnly` 判定）、`:1211`（把 `new Set(AUX_TOOL_ALLOW)` 全集交给 channel）；`packages/evolution-review/src/review-ptc-channel.ts:143-146`（为每个 name 建 binding）、`:167`（instruction 写 “Bound for this review: <全集>”）；`packages/evolution-host/README.md:5`、`:9`；`packages/evolution-host/cordis.patch.yml`（host 行含 `evolution-review`，无 `tool-memory`/`tool-skill-manage`/`evolution-skill-discovery`）。
- 证据：
  1. `ptcOnly` 成立时 `header.tools` 只有 `run_code`，`toolAllow` 为空；channel 收到的 `allowedTools` 是固定 7 个 name 的集合，**未与父 scope 实际注册/可见的工具取交集**（native 路径 `toolAllow = header.tools ∩ AUX_TOOL_ALLOW` 是交过的，`index.ts:1203`）。
  2. host bundle 明确“mounts review … but not `memory`, `skill_manage`, or the evolution skill catalog”（`evolution-host/README.md:5`），patch 行里也无这三行。此时父 PTC 会话中 `memory`/`skill_manage`/`skill_search` 未注册：binding 调 `tools.execute` → review native root 的 `root.get(name, scopedAgent)` 为 undefined，`registered(name, ...)` 也为 undefined（`[platform]/packages/core/tools/src/index.ts:556-575` 的解析链）→ pipeline 在 dispatch 抛 `ToolNotFoundError` → `executeTool` 抛错、PTC 程序得到 binding rejection。
  3. 但 `:167` 仍把这三个名字列进 “Bound for this review”，`:143-146` 也建了函数。模型按指令调用必然报错、消耗轮次，可能以 no-op `review_done` 结束。
- 影响：原 P0-1 的“工具可执行”在 host 形态只对 4 个平台工具成立；PTC review 的 skill/memory 动作确定性失败。属于原 P1-1（可见面=可调用面）的未闭环残留；任何精简 preset 同理。`all` + `ptc` preset 下 7 个工具齐全，默认路径不触发。
- 建议：在 `channel()` 或 `index.ts` 用 `ctx.tools.get(name, parentAgent)`（原生 root 的 `registered` 同源）或 `toolsService.getAll(agent)` 过滤 allowlist，只对真实可见的名字建 binding 并列进 instruction；host 形态明确标出不可用工具（或评估 host 是否应调度 review）；补 host bundle + PTC preset 的真实组合用例。
- 补充（真机面）：`index.ts` 的真实 PTC 分支没有被组合测试覆盖——测试是手工 `new PtcReviewChannelHost(..., { execute: async input => await ctx.tools.execute(input) }, ...)`，不是 `toolsPort(ctx).execute` + review plugin ctx + 真实 preset 链（见 P1-4）。

### P1-3 迁移修复缺可复现验证与运维入口；commands 被 ready 门控放大了失败态

- 位置：`packages/evolution-skill-discovery/src/migration-entry.ts:41-52,84-100`；`packages/evolution-commands/src/index.ts:39`、`packages/evolution-commands/capability.ts:6`；`docs/commands.md`、`docs/troubleshooting.md`、`docs/operations.md`（grep `dryRun|rollback|root-migration|skill-root-migration` 0 命中）；`INSTALL.md:16-17`；`04:513`。
- 证据：
  1. 仓库内没有 `migrateSkillRoot` / `planSkillRootMigration` / `rollbackSkillRootMigration` / `runSkillRootMigration` 的 spec（全仓 grep 仅命中源码/导出/`skills.ts` re-export）。`04:513` 的“迁移 fixture：moved/restored/collision/resume 通过”来自 `_lab/audit3/cgr/test-skill-root-migration.mjs`（mtime 18:27，早于 20:03 的修复），且该 fixture 的 IO 吞错，不覆盖 strict IO / dryRun / 空 manifest / 锁内 plan；20:03 之后没有重跑记录（我重跑只证明 moved/restored/collision/resume 仍过）。
  2. `dryRun` / `rollback` 只是启动配置（`migration-entry.ts:41-52`），没有命令或安装前脚本入口；`docs/commands.md`/`troubleshooting.md`/`operations.md` 没有 dryRun/rollback/迁移失败恢复说明；`INSTALL.md:16-17` 只说冲突失败、技能行 pending。DCR-01 追加的“改配置重启”只存在于 DCR，最终用户看不到。
  3. 新副作用：`evolution-commands` 现在 `requires: evolutionSkillRootReady`（`capability.ts:6`）。迁移 collision/IO 失败、或 dryRun/rollback 模式下，`/evolution doctor` 及所有 `/evolution` 命令都 pending → 用户无法通过命令查看 collision/plan 或做恢复，只能手改 profile 配置。
- 影响：一次性 home 迁移的 dry-run/rollback 只有“读 DCR 改配置”这一条非产品路径；05 §9.4 的“dry-run/正式/回滚”真机验收未做（P0-1）；迁移失败时诊断面缺失。
- 建议：仓库内补迁移 spec（strict IO 失败、dryRun 不写、无 move 不写 manifest、锁内 plan、pending resume、rollback 幂等、EACCES）；`troubleshooting.md`/`commands.md` 写明 dryRun/rollback 配置、日志中的 plan 与恢复步骤；保留一个不依赖 ready 的最小命令/诊断面（或 migration 失败时把 collision/plan 摘要写进状态供医生读取）；在临时 home 做 dry-run → apply → rollback 真机演练并把原始输出写入 04。

### P1-4 review 86 / core 1718 的证明范围不足以覆盖 P0-1 的真实链路

- 已证：native root 机制（`review-ptc-channel.spec.ts` 4/4，真实 ToolRuntime + 父 scope PTC root + 真实 ToolsService.execute）；拆分等价（core 196/1718）；4 包 strict tsc 0。
- 未证：
  1. `index.ts` 的真实 PTC 分支：测试手工注入 `{execute: ctx.tools.execute}` 并直接 `parentScope.ctx.plugin(PtcToolRegistry)`，未走 `toolsPort(ctx).execute`、review 插件 ctx、真实 preset 绑定链（`agent` scope 的 parent 是 preset generation key，`agent-preset-registry/src/index.ts:309-317`）与真实 `ReactLoopAgent`（`Object.create` view 的 `ctx` 指向 scope，`workingDirectory.ensure` 会 `agent.ctx.fiber.assertActive()`，`user-approval.request` 会 `agent.session.append`）。
  2. origin=`background_review`、父 Session 无 append、审批（平台/家族）语义：仅静态推断；组合测试未断言 origin/无 append。
  3. prefix cache/turn 序列/真实 PTC 会话（P0-1、P1-2 的真机面）。
  4. 证据树：`review-after-ready`（16/86）与 `core-after-split`（196/1718）都跑在 overlay；overlay 的 `skill-root-migration.ts`/`migration-entry.ts` 仍是**旧迁移模块**（见 P2-4），与 mirror 当前代码不同；`post-split-other`（62/477）之后没有全量重跑；`guard-after-split` 曾红 1 项，修复后无重跑记录。
- 建议：真机 PTC 会话（至少 `all` + `ptc` preset；有条件再 host）+ `cacheReadTokens`/父 `seq` 读数 + origin 断言；在 mirror 与 overlay 同步后重跑受影响套件并把日志路径写进 04；把 `review-ptc-channel` 组合测试接到真实 `PtcReviewChannelHost` 构造路径（`toolsPort`）上。

---

## 四、P2

### P2-1 skill-store 拆分残留：重复的 merge 块/注释（本轮新引入）

- `packages/evolution-core/src/skill-store.ts:3789-3797`：`export interface SkillLibrary extends SkillSnapshotPublic {}` 与 `Object.assign(SkillLibrary.prototype, skillSnapshotMethods)` 各出现两次；`:3794-3795` 的注释与 `:3799-3800` 重复（真正的 `SkillMutationSink` 在 `:3801`）。运行时幂等、tsc 0，但属明显编辑残留。
- `packages/evolution-core/src/skill-store-contract.ts:106-132`：`anchorRefusal` 的 JSDoc 后紧跟 `anchorUnverifiable` 的注释，`anchorRefusalFile` 反而无注释，块顺序错位（搬移造成）。
- 建议：删一份 merge/重复注释；按实现顺序整理 anchor 注释。

### P2-2 PTC channel 残留

- `packages/evolution-review/src/review-ptc-channel.ts:77-78`：`controls`/`active` 仍只写不读（`set/delete/clear/add`，全文件无读取），原 P2-4 未清。
- `:62-70` `resultContent`：只有“所有 output 文本都为空”时才追加 `result.value`；DCR-02 §3 约定“value 非空时附 JSON 文本”。程序既 `inspect` 又有返回值时 value 被丢。
- `:99-100` `cwd` 取 `parent.session.header.cwd`，否则 `process.cwd()`；平台 run_code 用 `workingDirectory.ensure(agent)`（`[platform]/packages/core/tool-registry-ptc/src/ptc.ts:195-201` → `working-directory/src/index.ts:187-203`），会跟随 `workspace-root/change` 并在 header 缺失时回退 `defaultDirectory`。会话切换 workspace 后 review 程序 cwd 是旧值；header 无 cwd 时是宿主进程 cwd。
- 建议：删死 map；按 DCR 约定附 value（去重）；`await ctx.get('workingDirectory')?.ensure(reviewAgent, signal)` 取 cwd。另 `readPtcNestedDispatch` 在 `src` 已无调用方（仅 core 导出），建议同批清理或注明保留理由。

### P2-3 迁移残留（探针实证）

- pending resume 不再重扫旧根：`packages/evolution-core/src/skill-root-migration.ts:146-153` 对 pending manifest 直接以 `manifest.entries` 为 entries；探针 4：pending manifest 写入后旧根新增带 `.hermes-managed` 的 `fam2` → 迁移只 moved `fam`，`fam2` 留旧根，manifest 变 `done`；之后一律 `alreadyMigrated`。双宿主/旧 0.67 进程在 crash 窗口写入时，新增家族技能永久留旧根。
- done manifest 阻断降级再升级：`:148-150` 见 done 即 `alreadyMigrated: true`；README 允许“旧平台留 0.67.x”再升回，期间旧根新增的家族技能（带 marker）不会被迁、无提示。空 manifest 修复只覆盖“从未迁移过”的 fresh home。
- rollback 不做“迁移后新写入”的备份/检测（DCR-01 §6）“迁移后若已产生新写入，回滚前先备份”未实现）；`:241-270` 只按 source/target 存在性对账；迁移后改过的技能会被整体搬回旧根（新内容回旧根，新根新技能留在新根），无提示。
- 建议：pending/done 分支在锁内重扫旧根家族项，发现新增则拒绝或增量迁移（done 时明确报错并提示删除 `.root-migration.json` 重跑）；rollback 前对新根新写入做快照或至少检测并提示；文档写明降级再升级需删除 `.root-migration.json`。严重度保持 P2（文件不丢；家族管理/历史视角丢失，需特定时序）。

### P2-4 文档/记录与代码不一致（DCR 修订未同步 + 旧叙事残留 + 04 内部矛盾）

- 归属来源：`review/DCR-01-skill-root.md:42` 仍把 tree manifest 列为首项（修订追加在 `:118-127`，状态行 `:3` 仍写“真实 home 未迁移”）；`03-迁移执行清单.md:33`、`06-功能与代码迁移矩阵.md:14`、`08-分组分步优化计划.md:94`、`08:114` 仍写 unit-store/tree manifest；`04:161`、`04:528` 仍写“缺 unit-store”；只有 `05:176` 同步。`08:177` G7.4 仍写“脚本收敛待做”，与 `04:541` 相矛盾。
- `docs/developer/architecture.md:94,109` 仍把家族技能树写成 `skills/`（应为 `evolution/skills`），与 05/DCR-01 不一致。
- `packages/evolution-review/README.md:11,17,43` 仍写 “review-child sessions”“PTC runs against a detached review child Session”“PTC executor is an optional platform capability”；`review-tool-channel.ts:5-8` 同类旧注释（round-1 P2-3 未修）。
- `04` 自相矛盾/不实：`04:513,527`（§45：skill-store 4,985 未拆、scripts 未收敛）vs `04:537,541`（§46：已拆、脚本下降）；`04:541` src 写 565（实测 567）；`04:546` 称“lab compile-family-host 0 error”，但 `compile-family-host.out` 仍是 15:17 的旧输出（tsbuildinfo 20:15），没有命令/日志绑定（我重跑的是 4 包子集 tsc 0，不能外推到 19 包）。
- `CHANGELOG.md:5` “父前缀冻结、无 parent append、aux 行为保持”未标未验证；`CHANGELOG.md:9` review 仍写 16/85（现 86）。
- 建议：一次性文档对账（DCR-01 状态与 §4、03/06/08、architecture、review README、04 冲突段与真实读数、CHANGELOG 计数/未验证标注）；发布前对摘要数字做机械核对。

---

## 五、未覆盖 / 未验证

- 未做真实 0.3 宿主 PTC 模型回合、prefix cache 读数、父 `session.seq` 对比、真实 turn 序列；未做真实浏览器（console/交互）。
- 未做 registry fresh install（仅 host-run6 本地 tarball/offline）；未跑 family `full`/`local`/`ci-static`/`ci-release`/`mutation`/`traceability`；未跑 merge authoring/pending/memory 真机。
- 未做迁移 dry-run/rollback 真机、collision/EACCES/并发双进程真机（仅纯函数探针）；未对 19 包全量 tsc（仅 4 包）。
- P1-2 的 host 形态 PTC 失败为源码/清单推断，未在真机复现；未验证 `all` + `ptc` 默认路径的完整模型回合。
- 未重跑全量 ~3857 测试；未重跑 guard 全套（只重跑生成物/图检查）；overlay 与 mirror 在 `skill-root-migration.ts`、`migration-entry.ts` 上不一致（overlay 为旧迁移模块），04 §45/46 的迁移与测试读数对应的不是 mirror 当前迁移代码。
- 未复核 UI 面板/React 19 交互、i18n、`sessionPanelActivities`、`plugins.detail.section` 注册、exact fetch 唯一传输。

## 六、放行判断

**仍阻塞；可继续下一步（整改 P0/P1），不可发布。**

1. **P1-2 + 真机 PTC**：先让 PTC 绑定/指令面 = 真实可用工具集（host 与精简 preset 场景），再跑真实 PTC 会话/prefix cache/origin/父 seq（对应 P0-1、P1-4）。
2. **P1-1 与 P0-2**：scripts 真收敛（或用户显式豁免）并修正 04 §46；补齐 05 §4.1(2)(3)(5)(6) 与 G7.4 指标报告。
3. **P1-3**：迁移 spec + dry-run/rollback 真机 + troubleshooting/恢复入口；处理 commands 被 ready 门控后的诊断盲区。
4. **P0-1 其余发布门**：真实浏览器、registry fresh、全量 gates、行清单、真实 turn 序列、独立复核 P0=P1=0。
5. **P2 清理**：重复 merge/注释、死 map、value/cwd、迁移 resume/done 边界、文档对账（含 DCR-01 与 03/04/06/08、architecture、review README、04 冲突段）。
