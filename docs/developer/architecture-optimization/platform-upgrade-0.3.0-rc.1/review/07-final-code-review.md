# 07 · 最终工作树独立代码复核（0.68.0 / DSH 0.3.0-rc.1）

复核对象：`D:\dsh\dsh-evolution-mirror` 最终工作树（`v0.67.0` 之上未提交改动 + 新增 `skill-root-migration.ts` / `migration-entry.ts` + 本方案 docs 目录）  
平台基线：`D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`（下文以 `[platform]/` 前缀引用）  
方式：只读产品代码；对两个纯函数模块在临时目录跑最小探针（已删除），未改动任何既有文件；仅新增本报告。`04-验证记录.md` 的测试/真机读数只作为对照，不当作已复核结论。  
结论：**不可发布前通过（blocked）**。发现 1 个 P0、8 个 P1、5 个 P2；其中 P0-1 使 PTC 异步 review 在真实 PTC 会话中嵌套工具全部不可用，直接违反 `07` §4 与 DCR-02 的验收项；另有硬性膨胀门和测试加载失败，按 `05` §4.1 / `08` G7.4 自身规则也不满足放行条件。

严重度口径（与 `codebase-defect-audit` 一致，结合本任务）：**P0** = 正常使用路径可复现的功能失效/静默空转；**P1** = 满足一个前置条件（并发、真实宿主、数据形态、门禁/构建）即产生数据/状态不一致、确定性功能失败或明确的发布门硬规则不达标；**P2** = 死代码、文档与代码不一致、注释错误、非阻断的残留/不一致。

---

## P0

### P0-1 PTC review 的嵌套工具在真实 PTC 会话中全部不可执行（只 `review_done`/`review_wait` 可用），review 可静默空转成 completed

- 位置：`packages/evolution-review/src/review-ptc-channel.ts:102-119`（尤其 `:109`）；`packages/evolution-review/src/index.ts:1202-1214`；`packages/evolution-review/tests/review-ptc-channel.spec.ts:36-50`。
- 证据：
  1. `PtcReviewChannelHost` 把 `tools` 绑定实现为 `host.tools.execute({ calls: [call], signal, agent: parentAgent as never })`（`review-ptc-channel.ts:109`）；`parentAgent` 是 `tryAuxReview` 传入的真实父 Agent（`index.ts:1211`），而 PTC 分支的触发条件正是该父会话的 `header.tools` 含 `run_code` 且不含任何 AUX 工具（`index.ts:1205`），即父 Agent 处于 PTC 模式。
  2. 平台 0.3 的 `ToolsService.execute` 以 `input.agent` 选根：`const root = this.selectRoot(input.agent)`，随后 `pipeline.get` 只查 `root.get(name, scope)`；当 `root.get` 未命中但该名字在工具层已注册时，`reject` 抛 `ToolNotFoundError`，可调用名只列 root 的条目（`[platform]/packages/core/tools/src/index.ts:556-575`）。
  3. PTC 根 `PtcToolRegistry.get()` 只返回 `run_code` 一个条目（`[platform]/packages/core/tool-registry-ptc/src/index.ts:103-109`），`getAll()` 也只返回 `[entry]`（`:107-109`）。平台自己的用例钉死了该行为：PTC 模式下直接调用原生工具名得到 `UNKNOWN_TOOL`，消息为 `unknown tool "write"; tools you can call directly: run_code`（`[platform]/packages/core/tool-registry-ptc/tests/ptc.spec.ts:2877-2896`）；在 preset 作用域挂 PTC 根、子 Agent 继承时同样拒绝（`:2959-2995`）。这正是 web-app 的 `ptc` preset 的装配方式（`[platform]/packages/bundle/web-app/presets/ptc.patch.yml:127-128` 在 preset 内挂 `tool-registry-ptc`；`PtcToolRegistry.mountRoot()` 在调用作用域 `setRoot`，`[platform]/packages/core/tool-registry-ptc/src/index.ts:174-194`）。
  4. 因此 PTC review 中 `tools.read` / `tools.skill_manage` / `tools.memory` / `tools.grep` 等每个绑定都会得到 `ToolNotFoundError`（被 `executeTool` 当作错误抛出，PTC runtime 转成程序异常或 binding rejection）；只有 `review_done` / `review_wait` 两个本地函数可用（`review-ptc-channel.ts:125-140`）。
  5. 现有测试没有暴露该问题：`review-ptc-channel.spec.ts:36-50` 的 `tools` 是永远成功的假端口；`review-ptc-channel.spec.ts:21-34` 也没有真实 `ToolsService`。`04-验证记录.md:313-320`、`:347-352`、`:456-457` 明确写 PTC 真机 review 未验证。
- 影响：真实 PTC 会话触发 aux review 时，review 程序无法读取/写入任何技能或记忆；若模型按指令直接调用 `review_done`，review 会以 `completed` 落账且 `plan-applied` 的 `memoryApplied/skillApplied` 为 0，形成“completed 的空转 review”；若模型先调工具，程序抛错并消耗轮次，最终只能 partial/failed。07 §4“PTC 程序仍能完成 review”与 DCR-02 §5“review_done 完成，actions 与 nested calls 对齐、skill/memory 写入 origin 为 background_review”均不成立。这是家族技能里“PTC review 工具桥静默空转”缺陷模式的复发。
- 建议：不要把 PTC review 的嵌套执行交给“父 Agent + `ctx.tools.execute`”这条 PTC 根会拒绝的路径。可行方向之一：由 channel 直接持有并调用 AUX 工具定义（从原生注册表/`tools.getAll` 的非 PTC 视图解析，或为 review 建立独立的原生执行根/作用域），同时保持 `agent: parentAgent` 的 approval/workingDirectory 语义；`review_done`/`review_wait` 保持本地函数。必须补一条真实组合用例：`ToolRuntime` + `PtcToolRegistry.mountRoot()`（preset 作用域）+ 真实 `ToolsService.execute`，断言嵌套 `read`/`skill_manage` 不返回 `UNKNOWN_TOOL`、写入 origin 为 `background_review`，再做真机 PTC 会话验收。

---

## P1

### P1-1 PTC review 的可见工具面与可调用面不一致：父会话全量 SDK 暴露给模型，bindings 只接受 AUX 白名单，且白名单未与父 catalog 取交集

- 位置：`packages/evolution-review/src/review-ptc-channel.ts:30-32`（`PTC_INSTRUCTION`）、`:121-124`；`packages/evolution-review/src/index.ts:1202-1203`、`:1211`；`packages/evolution-review/src/review-executor.ts:372-377`；平台 `[platform]/packages/core/tool-registry-ptc/src/index.ts:139-145`、`:187-191`。
- 证据：
  1. PTC 分支把 `visibleTools` 设为父 `header.tools`（`index.ts:1211`），`assembleReviewRequest` 在 PTC 模式只用 `boundary.messages` + `channel.visibleTools`（`review-executor.ts:372-377`）。`boundary.messages` 来自 `session.deriveMessages()`（`review-executor.ts:65-77`），其中包含父会话的 system 消息；该 system 消息由 `tools:sdk` section 渲染，内容是 PTC 根的全部 bindings（`[platform]/packages/core/tool-registry-ptc/src/index.ts:139-145`、`:187-191`），即父 preset/根可见的全部工具（bash、write、fs、web 等），并非 review 白名单。
  2. `PTC_INSTRUCTION` 只说“call the available review tools”，随后只列出 `review_done` / `review_wait` 两个签名；没有列出 7 个允许工具，也不再像旧实现那样对 SDK 做 `allowedTools` 过滤（旧实现见 `git show v0.67.0:packages/evolution-review/src/review-ptc-channel.ts` 的 `filterToolSet` + `ptcSdkInstruction`）。
  3. `index.ts:1211` 传给 channel 的 `allowedTools` 是 `new Set(AUX_TOOL_ALLOW)`，不是已按父 catalog 过滤的 `toolAllow`（`index.ts:1202-1203`）。因此即使父 preset 没有 `memory`/`skill_manage`，PTC bindings 仍会创建这些函数；这与 native 路径（`toolAllow = header.tools ∩ AUX_TOOL_ALLOW`，`review-tool-channel.ts:51-56`）不一致。
- 影响：模型看到 `tools.bash` / `tools.write` 等父工具声明，但调用会因 bindings 缺失而失败（当前还会先撞上 P0-1）；即使修好 P0-1，模型仍可能把非白名单工具当成可用工具，消耗轮次甚至误判无法完成 review。白名单的“代码过滤”只剩函数表层，父 catalog 约束被绕过。
- 建议：PTC review 应显式给出 review 自己的工具清单（在 instruction 中枚举 `AUX_TOOL_ALLOW ∩ header.tools` 对应名称，并只对交集建 bindings）；若继续沿用父 system 消息的 SDK，则必须把“SDK 中未被 review 允许的工具”在 instruction 中明确排除，或按旧实现过滤 SDK 文本，使模型可见面 = 可调用面。`allowedTools` 传 `toolAllow` 而非全集。

### P1-2 技能根迁移的 dry-run / 回滚没有可执行入口，`dryRun` 选项是陷阱；与 DCR-01/05 的验收项不符

- 位置：`packages/evolution-core/src/skill-root-migration.ts:56-60`（`dryRun` 声明）、`:198-208`（`migrateSkillRoot`）、`:236-260`（`rollbackSkillRootMigration`）；`packages/evolution-skill-discovery/src/migration-entry.ts:44-45`、`:59-61`；全仓调用检索。
- 证据：
  1. `rollbackSkillRootMigration` 在整个 `packages/` 产品代码中没有任何调用方；`evolution-commands` 也没有对应子命令（`grep -R rollbackSkillRootMigration|root-migration packages/evolution-*/src` 只命中 `skill-root-migration.ts` 自身与导出；`bundle-rows.json` 只有 bootstrap 行）。DCR-01 §4 第 7 步、§6“提供 `--rollback`”、§7“回滚逐项复原”、05 §5.8“提供 `--dry-run`、manifest、失败回退”、05 §9 发布门 4、08 G2.5 均以存在可执行的 dry-run/回滚为前提。
  2. `SkillRootMigrationOptions.dryRun` 的注释写“Dry-run only plans; it never writes”，但 `migrateSkillRoot` 把 options 交给 `planSkillRootMigration` 后仍无条件 `runExclusive(applySkillRootMigration)`；`planSkillRootMigration` 从不读取 `options.dryRun`。探针（`node --experimental-strip-types`，临时目录）直接调用 `migrateSkillRoot(io, old, new, lock, { dryRun: true })`：结果 `moved=fam,.history`、`oldStillHasFam=false`、`newHasFam=true`——声明 dry-run 却真实搬走了数据。
  3. `migration-entry.ts:59-61` 的 `planOnly` 在任何 plan 之前直接返回 `{ moved: 0, skipped: true }`，既不输出 plan 也不做 collision 检查；它是测试 seam 却暴露在生产入口选项上，任何调用方以为在做 dry-run 都会得到假的“成功”。
  4. 迁移前 home 备份（05 §5.8、DCR-01 §7.5）在迁移代码/行里也不存在（`migration-entry.ts:53-77` 只有 plan/apply/provide）。
- 影响：首次启动对用户真实 home 做不可逆的跨目录 rename，却没有 operator 可用的 dry-run 预览、冲突清单或回滚命令；一旦用户遇到 collision 导致 provider 行永久 pending、或迁移后发现问题，只能手工编辑目录或用内部 API；`dryRun:true` 反而会搬数据，属于危险 API。
- 建议：把 `dryRun` 做成真实语义（`migrateSkillRoot` 在 dryRun 下只 plan 并返回 plan，不调用 apply）；补 `/evolution` 子命令（`skill-root migrate --dry-run|--apply|--rollback` 或等价）或安装前脚本入口，输出 move/leave/collision 与 manifest 路径；迁移前提供可验证的 home 备份/快照步骤，并在 bootstrap 失败日志里给出恢复命令。删除/收窄 `planOnly`，不要以“跳过即成功”的返回值存在。

### P1-3 迁移 plan 在排他锁之外计算（TOCTOU）：并发/旧版本写入会漏迁，manifest 可被后到者覆盖

- 位置：`packages/evolution-core/src/skill-root-migration.ts:198-208`（`planSkillRootMigration` 在 `runExclusive` 之前）；`packages/evolution-skill-discovery/src/migration-entry.ts:62-63`；DCR-01 §4 步骤 1→2 要求先 `withFileLock(home)` 再算 plan。
- 证据：
  1. `migrateSkillRoot` 先 `const plan = await planSkillRootMigration(...)`，再 `runExclusive(async () => applySkillRootMigration(io, plan))`。plan 读取的 old root 列表、`.history`、`.archive`、`.usage.json` 都是锁外快照。
  2. 探针：在 `runExclusive` 的回调进入体之前（模拟等待 home 锁期间，旧 0.67 进程或第二个宿主写入）向旧根加入带 `.hermes-managed` 的 `fam-b`；结果 `moved=fam-a,.history`，`famBold=true`、`famBnew=false`，manifest `status=done`、entries 只有 `fam-a:move,.history:move`。即：一个可证明归属家族的技能被永久留在旧根，迁移标记完成，新根 provider 看不到它。
  3. 同类时序还会覆盖 manifest：进程 B 先读到“无 manifest”，随后 A 写入 pending 并搬走部分条目；B 再 list 旧根只看到剩余项，进入锁后把自己的 pending manifest 写到 A 的 done manifest 之上。最终 done manifest 的 `entries` 只剩 B 看到的子集，丢失已移动项的回滚记录（`applySkillRootMigration` 在 `:219`、`:231` 重写整个 manifest）。这一路径由代码结构直接推出，未单独跑双进程探针。
- 影响：DCR-01“归属迁移不丢、manifest 可回滚”的前提被打破；双宿主（web + desktop 共用 home）或升级窗口里旧进程继续写旧根时，家族技能/历史/usage 分裂，且 done 标记使后续启动不再重试。
- 建议：把 `planSkillRootMigration` 移入 `runExclusive` 内部（锁内读 manifest、锁内扫描归属、锁内 apply），plan 与 apply 之间不释放 home tree 锁；对 pending manifest 的 resume 也应在锁内重新核对 old root 是否出现新的家族条目（或明确拒绝并要求先回滚/手工处理），避免静默漏迁。

### P1-4 迁移把 IO 读失败当作“空”：静默写 done、skill 与 .history 被拆开、目标存在性判断可失效

- 位置：`packages/evolution-core/src/skill-root-migration.ts:83-105`（`listSafe`/`existsSafe`/`readTextSafe` 捕获一切错误）、`:165-187`、`:214-233`；对照 `packages/evolution-core/src/io.ts:550-562`。
- 证据：
  1. IO seam 明确规定三态：`list`/`exists` 只把 ENOENT/ENOTDIR 当空/不存在，其他失败（EACCES/EIO/EBUSY）必须抛出，注释写明“a caller never mistakes an unreadable tree for an empty one (rc.50 P2-4)”（`io.ts:550-562`；`exists` 同理 `:558-562`）。迁移模块用 `*Safe` 全部吞成 `[]`/`false`/`null`，与该约束相反。
  2. 探针：让 `list(oldRoot)` 抛 `EACCES`（其余正常）后执行 `migrateSkillRoot`。结果：`moved=.history`，`famOld=true`、`famNew=false`，manifest `status=done`、entries 仅 `.history:move`——旧根技能被留下来，而它的 `.history` 已搬到新根，manifest 宣告完成且以后启动走 `alreadyMigrated`（`:160-162`）不再重试。
  3. `existsSafe(target)` 在 `stat` 非 ENOENT 失败时同样返回 false：plan 阶段会把存在的目标误判为无冲突 `move`（`:173-175`、`:181-183`），apply 阶段再次误判后直接 `io.rename(source, target)`（`:228`；`io.ts:564-571` 为 `fs.rename` 重试包装）。在 POSIX 上文件型 sidecar（`.usage.json`/`.mutations.json`）会被覆盖；目录型目标会因 ENOTEMPTY 失败并留下 pending manifest。`readTextSafe(manifestPath)` 把 EACCES 当“无 manifest”，可能重新 plan 并覆盖不可读的 manifest（`:154-164`）。
- 影响：一次瞬时/权限类 IO 错误即可造成静默部分迁移 + done 标记，技能内容留在旧根、历史/归档/usage 移走，家族 provider 看不到旧根技能；比 collision fail-loud 更难恢复。与 DCR-01“失败不写新根、不删旧根、未知项留在旧根”的“保守”目标相反（写 done 不是保守）。
- 建议：改用三态 probe（`probeText`/`probePresent` 或让 `list`/`exists` 的异常直接向上抛）；`list`/`exists` 失败即让 plan/apply 抛错保持 pending，不写 done；`existsSafe` 只在“确认不存在”时返回 false；apply 的 rename 前对 target 再做严格存在检查（或使用不覆盖的 rename 语义），出错保留 pending 并让 row 失败。

### P1-5 归属判定缺 unit-store tree manifest：`knownNames` 从未传入，前景创建的家族技能可被判成 native `leave`

- 位置：`packages/evolution-core/src/skill-root-migration.ts:56-58`、`:112-142`、`:165`；`packages/evolution-skill-discovery/src/migration-entry.ts:63`；DCR-01 §4 第 40-46 行、08 G2.1 第 94 行。
- 证据：
  1. DCR-01 §4 与 08 G2.1 明确归属来源是并集：**unit-store 最新 tree manifest 中的 skill path**、`.history/skills/<name>/index.json`、`.archive` 标记、`.usage.json`；`skill-root-migration.ts:57-58` 的接口注释也写 `knownNames` 可传 unit-store tree，但 `migrateSkillRoot` 的唯一生产调用 `migration-entry.ts:63` 没有传任何 `options`，模块内也没有读取 unit-store。
  2. `discoverFamilySkillNames` 实际只读：`.history/skills` 子项、`.archive/*/.archive-name`（缺省用目录名）、技能目录内 `.hermes-managed`、旧根 `.usage.json` 的键。前景创建不写 marker：`skill-store.ts:4055-4058` 注释与 `:2170-2188` 只在非 foreground 时写 `.hermes-managed`；history 是 best-effort（`:1864-1871` 失败只 warn，不阻断写）；v2 state 下 usage 在 domain 而不在旧根文件（`04-验证记录.md:273-277` 自己记录了“file 不存在时由调用方 knownNames 兜底”）。三者同时缺失的前景技能（例如创建时 history 写失败、之后无 usage）只存在于 unit-store tree manifest。
- 影响：这类家族技能会被判 `leave`，留在旧根；新根家族 provider 看不到它（若平台 filesystem 在 web-app 挂载，它只会以 native 技能出现，失去家族管理/历史/撤销/整理）；而 `.history`/`.usage.json` 等 sidecar 仍按家族 sidecar 搬走，进一步拆散归属。属于“按归属迁移”这一核心承诺的缺口。
- 建议：在 migration row 里从 `evolutionState`/v2 store 读取最新 unit-store tree manifest 的技能名集合作为 `knownNames`（没有 v2 时读取旧域/usage 可读来源），锁内生成；把 `knownNames` 设为必传而非可选，并在 fixture 里加“无 marker、无 history、无 usage、仅在 tree manifest”的家族技能用例。

### P1-6 只有 4 个 skill 行等待 `evolutionSkillRootReady`；其余 skill 读写行在迁移进行中/失败后仍会激活并读写新根

- 位置：`packages/evolution-skill-discovery/capability.ts:15-46`、`packages/evolution-tool-skill-manage/capability.ts:6`（仅 skill-catalog / skill-discovery / skill-usage / tool-skill-manage 的 requires 含 ready）；`packages/evolution-curator/capability.ts:6`；`packages/evolution-merge/capability.ts:6`；`packages/evolution-merge/src/index.ts:237,245`；`packages/evolution-curator/src/index.ts:210`；`packages/evolution-activity/src/learning-graph/index.ts:545-557`；`packages/evolution-commands/src/index.ts:104`；平台 `[platform]/vendor/cordis/node_modules/@deepseek-ai/cordis-plugin-loader/src/config/group.ts:95`、`entry.ts:251-257`。
- 证据：
  1. 平台 Loader 对同一层 entries 用 `Promise.all(ids.map(... create ...))` 并发创建（`group.ts:95`）；`Entry.init()` 只等待模块 import 与 `_patchContext`，`ctx.registry.plugin(...)` 返回 fiber 后不等待其 `apply` 的 Promise（`entry.ts:251-257`、`:274`）。因此 bundle 中排在 migration 行之后的 `curator` / `merge` / `learning-graph` / `commands` 等行并不会等迁移结束，迁移行的异步 `apply` 与它们并行。
  2. 这些行没有 `evolutionSkillRootReady` 注入：`evolution-curator` 构造时 `this.skills = newSkillLibrary({ ..., config, ... })`（`curator/src/index.ts:210`），默认根即新根，且 `autoStart` 默认 true、启动后有 boot check；`evolution-merge` 在 `ctx.inject([...])` 回调里构造 `newSkillLibrary({io, ctx, authority: ...})`（`merge/src/index.ts:237`）并在启动收敛里 `readSkillCards(skills)`（`:245`）；`learning-graph` 的 `/graph` 命令在调用时 `withSkills()` 构造默认根 library（`learning-graph/index.ts:545-557`）；`evolution-commands` 的 `skillsRootValue` 默认 `''`（`commands/src/index.ts:104`，`resolveRootConfig` 返回空串，后续 `newSkillLibrary({config:{root:''}})` 落默认新根）。`evolution-review` 的 `root` 配置同属默认根（`review/src/index.ts:149-155`）。
  3. 迁移失败（collision / IO 错）时 migration 行抛错、4 个 provider/tool 行 pending，但上述行仍处于激活状态：curator 的 boot/hourly 检查、merge 的启动 `readSkillCards`/收敛、`/graph`、`/evolution` 维护/回退命令、review 的写路径都能读/写“半迁移或空的新根”。迁移进行中时，merge 的启动读取也会与新根搬迁并行。
- 影响：违反 05 §5.1“迁移完成前不启用家族 skill provider/读写行”、DCR-01 §8“宁可技能不可用，也不读半迁移树”。实际后果包括：迁移失败后 merge/curator/命令在空的新根上工作、与旧根真实数据分叉；启动时 merge 可能把空/半棵树当作 live 输入（`liveInputsOf` 对空列表会收回 source-gone 授权，降低误判风险，但仍会跳过/延迟收敛）。
- 建议：把所有会构造默认 skill root 或写技能的行（curator、merge、learning-graph、commands、review、maintenance-tools）都加上 `evolutionSkillRootReady` 依赖（或在能力层单独提供 ready 门控的“skill 读写区”）；迁移失败时这些行也保持 pending，只有明确不触碰 skill 根的行继续激活。需要同步 capability.ts、注入生成物、bundle 顺序与 `test-support/activation.ts`。

### P1-7 最终树 `awareness.spec.ts` 有重复 import，skill-discovery 测试文件无法加载（最终树与 04 记录/overlay 不一致）

- 位置：`packages/evolution-skill-discovery/tests/awareness.spec.ts:5-8`。
- 证据：
  1. 文件第 5-8 行为：
     `import SessionProjections from '@deepseek-ai/dsh-session-projection'`  
     `import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'`  
     `import SessionProjections from '@deepseek-ai/dsh-session-projection'`  
     `import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'`  
     同一本地绑定名被两次默认导入；Node ESM 链接/解析为 `SyntaxError: Identifier 'SessionProjections' has already been declared`（用同结构临时文件 `node --check` 验证 exit 1）。
  2. 实验 overlay（`D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1\packages\evolution`）中同名文件只有一组 import；对 mirror 与 overlay 做全量文件哈希比较，19 个 `evolution-*` 包的功能性差异只有该文件（其余 5 个差异为末尾空行）。也就是说 `04-验证记录.md:377` 的“33 files / 142 tests passed”对应的是复制前的 overlay，不是最终 mirror 树。
- 影响：`family full`/`local` 在任何包含该 spec 的运行中都会红（测试加载失败）；按 08 G8.3/G8.4“门禁全绿”与用户“发布前过代码质量”的要求，这是发布阻断项；也说明最终树没有在最后一次编辑后重跑 skill-discovery 套件。
- 建议：删除 `awareness.spec.ts:7-8` 两行重复 import；在 mirror 最终树上重跑至少 skill-discovery 与 review 的定向测试并把读数补进 `04`。

### P1-8 膨胀门硬规则未达标：`skill-store.ts` 4,985 行未拆分（单文件上限 4,000），且无 G7.4 指标报告

- 位置：`packages/evolution-core/src/skill-store.ts`（实测 4,985 行）；规则见 `05-宏观重构设计-平台原生.md:101`（“单文件上限 4,000 行，超过先拆；`skill-store.ts` 4,983 行必须在本次拆分”）、`08-分组分步优化计划.md:177`（“G7.4 … 单文件 <4,000；`skill-store` 拆分 … 不达标不发布”）、`:199`。
- 证据：实测 `packages/evolution-core/src/skill-store.ts` 4,985 行（基线 `git show v0.67.0:...` 为 4,983 行，反而 +2）；`evolution-core` 171 文件/33,249 行（基线 170/32,996），迁移模块接近 260 行未做内部拆分。其余硬指标：19 个包（未新增）、`src` 合计 566 文件/87,602 行（<92,250，达标）。“`src` 净行数不增加”达标，但单文件上限与 `skill-store` 拆分两项明确未做。`04-验证记录.md` 与 `CHANGELOG.md` 均没有 G7.4 的指标/结论记录，07/08 的发布门清单里该项无证据。
- 影响：按方案自身规则（05 §4.1“不满足不得发布”、08 G7.4“不达标不发布”），这是发布门硬失败；`skill-store.ts` 继续增长（本次 +2 行）也表明该文件仍是单点维护债，后续改动冲突/回归面最大。
- 建议：要么在发布前按 05 的承诺把 `skill-store.ts` 拆到 ≤4,000 行（至少拆出迁移/历史/归档等独立模块并保持 re-export），要么由用户显式修改 DCR/方案并记录豁免；无论哪条路，都需要把 G7.4 的实测指标（包数、src 行数、最大文件、生成物清单）补进验证记录。

---

## P2

### P2-1 无旧根的首次安装也会写 `.root-migration.json`（done），与 DCR-01 §8“不写数据”不符，并会卡住降级后新写的旧根技能

- 位置：`packages/evolution-core/src/skill-root-migration.ts:214-232`（`entries=[]` 仍写 pending→done）；`migration-entry.ts:74-77`；DCR-01 §8 第 93 行：“无旧根/已迁移：立即 ready，不写数据。”
- 证据：探针对一个不存在 `oldRoot` 的全新 home 调 `migrateSkillRoot`：`moved=0 left=0 manifestExists=true`，manifest 为 `{"status":"done","entries":[],"moved":[]}`，新根目录与 `.root-migration.json` 被创建。之后若用户降级回 0.67 在旧根写入新家族技能，再升 0.68：`planSkillRootMigration` 读到 done manifest 直接返回 `alreadyMigrated: true`（`:160-162`），这些新技能永不迁移。
- 影响：每台新装用户都得到“已完成迁移”的假记录；降级再升级路径（README/INSTALL 明确允许旧平台用户留在 0.67.x，存在来回切换）下，旧根新写的家族技能被当作 native/忽略。文档承诺“无旧根不写数据”也不成立。
- 建议：old root 不存在或没有可迁移条目时不写 manifest、直接 ready（`skipped: true`）；或把 done manifest 的“已迁移”判定与“旧根是否仍有家族归属项”结合（在锁内重新扫描，若有则允许增量迁移或明确报错）。降级路径需在文档/迁移命令中给出处理方式（例如删除 `.root-migration.json` 后重跑）。

### P2-2 脚本未收敛：`packages/scripts` 156 个 `.mjs` / 25,956 行（基线 25,938，+18 行），G7.3“只减不增”未达成

- 位置：`08-分组分步优化计划.md:176`（“脚本收敛（156 .mjs/25,938 行只减不增）”）；`05-宏观重构设计-平台原生.md:104`（“删除一次性/重复脚本；新增脚本必须替换旧脚本，不能叠加”）。
- 证据：实测 `packages/scripts` 共 156 个 `.mjs`、25,956 行；文件数与基线相同（未删任何脚本），行数 +18（改动为 `lib-platform-line.mjs`、`gen-platform-line.mjs` 等既有脚本的编辑）。没有新增脚本，但也没有任何删除/替换收敛。
- 影响：要求 3“控制代码膨胀”的脚本分项未达标；非运行时缺陷，属发布门证据缺口。
- 建议：至少删除一批已退役/一次性的脚本（或在验证记录里逐项列出“保留原因 + 无可删项”的证据），把行数压回 ≤25,938 并写入 G7.4 指标报告。

### P2-3 文档与最终代码不一致：两个包 README 与开发架构文档仍描述已删除的 review-child/PTC child 与旧技能根

- 位置与证据：
  - `packages/evolution-platform/README.md:17-19`：仍写“`@deepseek-ai/dsh-evolution-platform/review-child` exports `createReviewChildAgent(...)` … probes `@deepseek-ai/dsh-tool-executor-ptc` … PTC nested `tool/ptc-dispatch*` frames land on the child”。该模块与 package export 已在本次删除（`git status` 显示 `packages/evolution-platform/src/review-child.ts` 删除；`package.json` 移除 `./review-child`）。
  - `packages/evolution-review/README.md:11`：“Subagent-origin, background-visibility, and review-child sessions are excluded”；`:17`：“PTC runs against a detached review child Session”；`:43`：“PTC sessions: aux uses the detached review child channel … `review_done`/`review_wait` are registered only while that review task executes … PTC executor is an optional platform capability”。这些均与最终实现（`PtcReviewChannelHost`、无 child、无全局注册）相反。
  - `docs/developer/architecture.md:94`、`:109`：仍把家族技能写成 `skills/`（`.history/`、`.usage.json` 也挂在 `skills/` 下）；0.68 起家族技能根为 `$DSH_HOME/evolution/skills`（`skill-store.ts:386-394`）。
- 影响：用户/维护者按包 README 理解 PTC 行为会得到错误的机制与排障路径（尤其 PTC 当前已坏，旧文档会把人引向不存在的 child/executor）；开发架构文档的技能路径与运维文档/代码不一致。
- 建议：改写 `evolution-platform` README（删除 review-child 小节，或改为“已删除，见 DCR-02”）；改写 `evolution-review` README 的 aux/PTC/已知限制三处；把 `docs/developer/architecture.md` 的技能树路径与持久文件表更新为 `evolution/skills/`。`docs/UPGRADE-0.39.md` 属历史升级说明可不改，但若保留需明确“0.39 时行为，0.68 已变更”。

### P2-4 死代码/残留：PTC 通道的只写不读状态、无调用方的 PTC nested 读取器、被丢弃的 `result.value`、生产入口的 `planOnly` seam

- 位置：
  - `packages/evolution-review/src/review-ptc-channel.ts:75-76`（`controls`/`active`）、`:93-95`、`:187-190`：`controls` 只 `set`/`delete`/`clear`，`active` 只 `add`/`delete`/`clear`，全文件无任何读取；旧实现用它们做 `when` 守卫/按 child session 查控制记录，新实现已不需要。`PtcReviewControl` 本身通过返回值暴露，不需要 map。
  - `packages/evolution-core/src/tool-dispatch.ts:415-429`（`PtcNestedDispatch`、`readPtcNestedDispatch`）：旧 `onEvent('session/event')` 读取 `tool/ptc-dispatch` 的路径已被 `onNested` 回调替代，`readPtcNestedDispatch` 在 `packages/` 无任何调用方（仅经 core index 导出）；`PTC_DISPATCH_*` 常量仍被通用 dispatch 归一化/投影使用，不应一并删除。
  - `packages/evolution-review/src/review-ptc-channel.ts:60-68`：`resultContent` 只在“所有 output 都是空文本”时才附 `result.value`；`else if (result.value !== undefined && content.every(...))`。DCR-02 §3 约定“`PtcOutput` 文本按序拼接；…；value 非空时附 JSON 文本”。当前若程序既 `console.log/inspect` 又有返回值，模型看不到 value。
  - `packages/evolution-skill-discovery/src/migration-entry.ts:44-45`、`:59-61`：`planOnly` 生产入口测试 seam 返回“成功但未 plan”；`SkillRootMigrationOptions.dryRun` 无读取方（见 P1-2）。
- 影响：增加阅读/维护成本，误导后续改 PTC 的人；`result.value` 丢失是边界行为偏差；`planOnly`/`dryRun` 是危险半成品 API。
- 建议：删除 `controls`/`active`（若未来需要按 taskId 查控制，再加回并有测试）；删除无调用方的 `readPtcNestedDispatch` 及其类型/导出（保留事件常量）；`resultContent` 按 DCR 约定在 value 非 undefined 时追加 JSON 文本（并避免与 output 重复）；移除 `planOnly`，让 dry-run 走真实 plan 路径。

### P2-5 React 19 事件类型改动基于错误前提：`@types/react@19.3.2` 仍导出 `DragEvent`/`KeyboardEvent`/`MouseEvent`，本地别名可省；`04` 的对应记录与注释不实

- 位置：`packages/evolution-merge-ui/src/client/MergeRow.ts:5-11`、`packages/evolution-merge-ui/src/client/Panel.ts:5-7`；`04-验证记录.md:322-326`。
- 证据：注释称“React 19 removed its DOM event re-exports”；实测 overlay 的 `packages/evolution/evolution-merge-ui/node_modules/@types/react` 为 `19.3.2`，其 `index.d.ts` 在 `React` 命名空间导出 `DragEvent` / `KeyboardEvent` / `MouseEvent`（`export = React`）；用 `tsc --ignoreConfig --noEmit --strict --jsx react-jsx ...` 编译 `import { type DragEvent, type KeyboardEvent, type MouseEvent } from 'react'` + 对应 `onDragStart`/`onKeyDown`/`onClick` 参数类型，exit 0。当前本地 alias 也能通过 `tsc -p packages/evolution/evolution-merge-ui/tsconfig.json --noEmit`（exit 0），且 handler 只用 `key/shiftKey/clientX/clientY/dataTransfer/preventDefault/currentTarget`，运行时无碍。
- 影响：不必要的类型旁路（用原生 DOM 事件类型替代 React 合成事件类型，掩盖 `nativeEvent` 等差异），以及注释/验证记录中的错误事实陈述；非功能缺陷。
- 建议：恢复 `import type { DragEvent, KeyboardEvent, MouseEvent } from 'react'`（已实测可编译）；若坚持保留本地 alias，至少删除“React 19 移除导出”的错误注释并更正 `04` §29 的归因（此前类型错误更可能来自测试夹具/双 React 副本或错误路径，而非导出缺失）。4 个 client 包的 `peer/devDependencies` 升级到 `^19.0.0` 本身正确（`client-kit`/`merge-ui`/`skill-health`/`ui` 的 package.json 已核对）。

---

## 已验证/排除项（避免重复怀疑）

- **生成物与行契约一致**：在 mirror 上以 `CGR_PLATFORM_ROOT=<platform>` 运行 `gen-capability-graph.mjs --check` → `OK (19 packages, 32 rows, 218 providers)`；`verify-capability-graph.mjs . --check` → `OK (19 packages, 218 providers, acyclic)`；`gen-platform-services . --check` → `OK (40 services)`；`gen-capability-tests . --check` → `OK (339 cases)`；`gen-capability-report-facts . --check` → `OK (35 event edges, 0 dead provides, 0 dead seats)`；`gen-bundle-patches --check`、`verify-bundle-rows`、`gen-about`、`gen-client-seam` 均 OK。`row-contract.ts`、`capability-bundle-map.generated.json`、`capability-events.generated.json` 与 `evolution-all`/`evolution-host` patch 均含迁移行。
- **`evolution-commands` 根读取**：`ctx[Symbol.for('cordis.root')]` 与 0.3 平台一致（`[platform]/vendor/cordis/src/utils.ts:62`、`context.ts:18,43,77`）；`portal` 的 `root.loader` 仍是 loader 的挂载点，未发现残留 `ctx.root`。
- **`restricted-preset.ts` 的 `yaml` 迁移**：`schema: 'core'` + `!!js` 标量 resolve 为 `{ __jsExpr }`，与平台 include 的解析配置一致（`[platform]/vendor/include/src/index.ts:23-37`）；`yaml` 已在 `evolution-core/package.json:138` 声明，未残留 `js-yaml` 导入。
- **async `readEvents`**：`skill-reads.ts` 的两个读取函数与 `projection-runtime.ts` 的三个调用点全部 `await`；`tool-skill-manage` 的两处调用已改 `await`，无同步 Iterable 假设残留。
- **旧平台 API 扫描**：产品 `src` 中无 `ToolRegistrationOptions`、`tools.resolve`、`toolSet`、`Session.create`/`sessions.create`、`review-child`、`tool-executor-ptc`、`tool-executor-native`、`structured_output`、`js-yaml`、`cordis/src/...` 深导入的应用；`dsh-tool-executor-ptc` 仅存在于测试/文档/scripts 报告。
- **锁语义**：迁移的 `sharedHomeAuthority({home: evolutionHome()})` 与 `HomeFence` 使用同一 `SHARED_AUTHORITIES` 单例（`authority.ts:502-511`、`home-fence.ts:66-71`），`runExclusive('tree')` 与家族既有 tree 锁共享进程内队列与平台 `withFileLock`；问题在 plan 在锁外（P1-3），不在锁本身。
- **React 依赖**：4 个 client 包 peer/dev 均 `^19.0.0`；`react-dom`/`@types/react-dom` 仅在 merge-ui 的 devDependencies（其未 import `react-dom`），4 包源码无 `ReactDOM`/`findDOMNode`/`defaultProps` 等 React 19 移除 API 使用；`tsc -p evolution-merge-ui --noEmit` exit 0。
- **`04` 未声称通过的项**：真实 PTC review、真实浏览器 console、registry fresh install、merge authoring 真机等 `04` 已标“未验证”，本报告不把它们当作已发现缺陷，只在“未覆盖”中列出。

## 未覆盖 / 未复核

- 未在真实 0.3 宿主上重跑：PTC 真机 review、aux 前缀 cache 读数、父 Session 无 append、origin=background_review；本报告 P0-1/P1-1 是基于平台源码/平台自带用例与 review 代码路径的静态判定（P0-1 的平台拒绝行为有平台测试 `ptc.spec.ts:2877-2896` 佐证），尚未做真机复现。
- 未跑 UI 真实浏览器（React 19 运行时 console/交互）；只做了 `tsc` 与源码扫描。
- 未重跑 `family full/local/ci-static/ci-release/mutation/traceability` 全套；只运行了上面的生成物检查与单个 `tsc`。P1-7 说明最终 mirror 树的 skill-discovery 套件至少有一文件加载失败，实际 `04` 的“3857 tests passed”不能直接外推到当前 mirror。
- 未逐项读 `01/02/03` 方案文档与 `review/01-06` 历史审查；重点按任务给出的 00/05/06/07/08、DCR-01/02、04 对照。未对 merge authoring / pending 跨回合 / 双进程 home 语义做行为实测。
- 未验证真实 npm registry fresh install（04 §43 只做了本地 tarball/offline install）。
- 迁移的两个探针是临时目录里的最小 IO 实现（非 `nodeEvolutionIo` 真机 home）；探针只用于证明纯函数的控制流/错误处理语义（fresh 写 manifest、`{dryRun:true}` 仍移动、锁外 plan 漏迁、EACCES 被吞），不替代真机迁移演练。

## 放行判断

**不可发布前通过。** 阻断项按优先级：
1. **P0-1**：PTC review 嵌套工具在真实 PTC 根下必然被拒（`UNKNOWN_TOOL`），PTC 分支只能空转/失败；修好后必须有真实 `ToolsService` + `PtcToolRegistry` 组合用例与真机 PTC 会话通过。
2. **P1-2/3/4/5/6**：技能根迁移缺 dry-run/回滚入口、plan 在锁外、读失败当空、归属缺 unit-store、ready 门控不全——这是对用户 home 的一次性迁移，任一都可能造成技能/历史/归属静默分裂；需补齐后做真实 home 的 dry-run/正式/回滚演练（含 collision、EACCES、并发写入、降级再升级场景）。
3. **P1-7**：最终树测试文件语法错误；修复后在最终 mirror 树重跑定向套件并更新 04。
4. **P1-8 / P2-2**：膨胀硬规则（`skill-store` 拆分/单文件 <4,000、脚本只减不增、G7.4 指标）未达标，按方案自身“不达标不发布”需处理或显式豁免。
5. **P1-1 / P2-1/3/4/5**：PTC 可见/可调用面一致性与文档/残留清理，建议同批修复，不单独形成补丁版本。
