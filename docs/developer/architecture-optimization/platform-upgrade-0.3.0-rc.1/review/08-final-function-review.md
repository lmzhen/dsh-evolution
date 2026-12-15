# 08 · 0.68.0 功能保持与需求独立复核（最终）

- 日期：2026-12-14（证据截止约 19:55）
- 复核对象：`D:\dsh\dsh-evolution-mirror` 未提交工作树（基线 `v0.67.0`）、`00/03/04/05/06/07/08`、`review/*`、`DCR-01/02`、`packages/*` 源码；平台源码 `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`；已落盘的 0.68.0 候选 tarball 与 lab 验证产物（只读）。
- 口径：只报告有代码/文档/落盘产物证据的问题；本轮**未新跑**构建、vitest、浏览器或真实模型回合，测试结论取自 `04` 与 lab 产物；未读/未验项在 §5 明确列出。
- **结论：阻塞。** P0=3、P1=6、P2=3。核心阻塞是 PTC review 在 0.3 上无法执行允许的原生工具、07 §1–§3 与发布门没有真机证据、以及“一次性到位/不按工作量裁剪”的硬规则与 05 设计基本未落地。即使不修 P0-1，07 §6/§119 也已决定不能发布。

## 1. 先确认：没有发现静默删除的主路径（代码层面）

以下主路径源码相对 `v0.67.0` 未被删改或只做了类型/平台适配；**“没有丢功能”仍需真机证明**（见 P0-2）：

- **skill 生成后台模式/aux 冻结前缀**：`packages/evolution-review/src/index.ts` 的 diff 只替换 PTC 分支；`reviewMode` 默认仍为 `'aux'`（`index.ts:177`）、`inject` 仍在（`index.ts:177,495-496`）；`captureReviewBoundary` 仍冻结 `header/messages/toolHistory`（`review-executor.ts:65-78`）；`advanceReview`、阈值默认 10/10/20、`resetOnFire:false`、completed deferred、completion、debt-book、notice 未改（`index.ts:854-939`；`signals.ts`/`constants.ts`/`debt-book.ts` 无 diff）。`runReview` 的 native 通道与 LLM 调用契约（`sessionId`、`messages`、`tools`、`toolHistory`）仍与 0.3 `GenerateOptions` 对齐（`llm/llm/src/types.ts:564-599`）。
- **审批/pending**：`packages/evolution-approval/src/*` 未改；平台 0.3 仍有 `approval.overrideOf(session)`（`interaction/user-approval/src/index.ts:280-286`），家族后台 pending/TTL/release 代码未删。
- **merge authoring**：`evolution-core/src/subagent/kernel.ts:106-118` 的 `provider:'spawn'`/`parent`/`prompt`/`agentPreset`/`outputSchema` 仍符合 0.3 `SubagentActivationSpec`（`subagent/subagent/src/types.ts:37-54,148-170`）；spawn provider 仍有 `agentPreset:true` 且 `inheritsParentContext:false`（`subagent-spawn-in-process/src/index.ts:35-42`）。
- **memory/activity/threat/policy/skillUsage**：源码无删除，只改了类型导入（`activity/feedback/index.ts`、`activity/threat/index.ts`、`core/policy.ts`、`merge/src/index.ts`）或未改。
- **技能根与旧根 native**：迁移后家族 provider 只服务新根；平台 `skill-filesystem` 仍扫 `<DSH_HOME>/skills`（平台 `packages/skill/skill-filesystem/src/index.ts:382`）；`skill_search` 走平台 `skills.snapshot`（`evolution-skill-discovery/src/main-entry.ts:65-70`），不是只读家族库。04 §41/§43 真机 `skills/list` 同时列出新根 `legacy-fam` 与旧根 `native-skill`；候选 tarball 含 `lib/migration-entry.js` 且 host/all 补丁都在 `evolution-authority` 后插入了迁移行。
- **单次 0.68.0/无多版本**：21 个 manifest 均为 `0.68.0`；`platform-line.json` 的 `version/floor/cohort` 均为 `0.3.0-rc.1`；19 个 tarball 均为 `0.68.0`；未发现 0.69/兼容版；`v0.67.0` 未移动（工作树 HEAD 仍为 `dbc6f3f4f`）。

## 2. P0（阻塞发布）

### P0-1 PTC review 在 0.3 上无法执行任何允许的原生工具（review 写入/读取被功能打断）

**证据链**

- 新通道把 PTC 程序中的 `skill_manage/memory/read/glob/grep/...` 绑定到 `host.tools.execute({calls:[call], signal, agent: parentAgent})`：`packages/evolution-review/src/review-ptc-channel.ts:102-110,121-124`。
- 该 `tools` 是 `toolsPort(ctx).execute`（`index.ts:1162-1163,1209`），即平台 `ctx.tools.execute`；而 0.3 的 `execute` **只调度所选 root 的 entry**，root 不提供的工具（PTC 的 binding）按 `UNKNOWN_TOOL` 拒绝：平台 `packages/core/tools/src/index.ts:556-575`（`root.get(...)` → `reject`，错误文案列出可直接调用的 entry）。
- PTC-only 父会话的 root 是 `tool-registry-ptc`；它的 `get/getAll` **只返回 `run_code`**，bindings 不是 entry：平台 `packages/core/tool-registry-ptc/src/index.ts:16,103-109`；web-app 的 PTC preset 只挂 `tool-registry-ptc`（`packages/bundle/web-app/presets/ptc.patch.yml:127-128`）。
- 进入 PTC 分支的条件正是 `toolAllow.size===0 && header.tools` 含 `run_code`（`evolution-review/src/index.ts:1202-1205`）。因此父 root 必然是 PTC root，`executeTool` 对 `read`/`skill_manage`/`memory` 的调用都会被 `ctx.tools.execute` 以 `UNKNOWN_TOOL` 拒绝；PTC review 只剩 `review_done/review_wait` 可调用，不能读写技能/记忆。
- 新测试没有覆盖真实 dispatch：`evolution-review/tests/review-ptc-channel.spec.ts:36-54` 的 `tools.execute` 是直接返回成功的假 port，因此“routes PTC tool bindings through the review tool port”在真实 0.3 root 下不成立。
- 同时，旧路径的“只暴露允许工具的 PTC SDK”也丢了：旧实现用 `filterToolSet` 后 `systemPrompt.assemble` 得到过滤 SDK（`v0.67.0:packages/evolution-review/src/review-ptc-channel.ts`），新实现只用 `PTC_INSTRUCTION` 补 `review_done/review_wait` 签名（`review-ptc-channel.ts:32,145`），而父前缀的系统消息里 `tools:sdk` 仍是父会话**全部绑定**（平台 `tool-registry-ptc/src/index.ts:139-145,187-192` 渲染 `bindings(agent)` 全集），bindings 却只放 `AUX_TOOL_ALLOW` + review 两工具。模型即使不触发上面的 dispatch 拒绝，也会按父 SDK 调用未绑定工具。

**影响**：07 §4/§6.4 的“PTC 程序仍能完成 review”和 DCR-02 §5 的“PTC 真机完成、嵌套写入 origin=`background_review`”均不成立；PTC-only 会话上的后台 review 无法做任何修正，最多只能空转 `review_done`。04 已承认真实 PTC review 未验证（04 §28、§41、§42、§43），而 CHANGELOG:5 仍写“PTC 直连…aux 行为保持”。

**建议**：不要用父 PTC root 的 `ctx.tools.execute` 执行 review 允许工具。可行方向：在 review 自己的 scope 内挂 native root / 经工具 pipeline 直接执行 allowlist（保留父 Agent 的 scope/approval）；或走平台 PTC 的 binding 执行入口（若可拿到）。同时恢复 allowlist 的 SDK/指令约束（只向模型声明 `AUX_TOOL_ALLOW` + `review_done`/`review_wait`，或明确列出可调用工具）。必须补真实 0.3 PTC-only 父会话的端到端测试（读取、`skill_manage` 写、`memory` 写、origin、无父 append、超时/中止）。

### P0-2 07 §1–§3 与发布门没有真机证据；README/CHANGELOG 却按“已验证/行为保持”对外呈现

**未过的门（均有明确证据）**

1. **07 §1/§6.1 父前缀 cache 复用、父 Session 无 append**：04 §6 明确“未接真实模型跑对话；tool 执行、审批、review 全链路未实测”；04 §28/§39/§42/§43 反复把“真实 PTC review/prefix cache”列为未验证；lab 无 `cacheReadTokens` 读数、无 review 前后父 `session.seq`/事件数对比。07:27 要求的 LLM 读数证据不存在。
2. **07 §2/§3 阈值/清零/总结节点真实 turn 序列**：04 未记录任何“10 个工具调用前不触发、非完成 turn 仅 debt+warning、完成 turn 恰一次 deferred、completion 20 次工具调用恰一次、未结 notice 不重复、settle 重启”的真实 turn 证据；04 §6 只做了接口/编译判定。单测（04 §33/§35/§40）不等于 07 §6 的“真实 turn 序列 + LLM cache”。
3. **PTC 真机**：04 §28/§41/§42/§43 全部标注未验证；P0-1 说明当前代码路径本身不成立。
4. **React 19 真实浏览器**：04 §6/§38/§39/§40/§42 均标注“真实浏览器 console/交互未验证”；04 §43 最终仍写“真实浏览器 console”待验。`README.md:95` 却列“Validated platform line”。
5. **pending 后台审批、merge authoring、memory 注入/预算、curator/maintenance、activity/replay/threat、重启一致性**：04 §36/§39/§40 明确“真实 0.3 宿主 merge authoring/approval、memory 注入/预算、重启一致性未验证；G4/G5 门未过”；04 §43 只做了 doctor + skills/list + session/create，没有工具执行/面板操作/模型回合。
6. **registry fresh profile**：04 §43 明确是本地 tarball/offline install，“不是 npm registry fresh install；发布前仍需 registry 新装验收”。
7. **全量门禁/膨胀门**：04 没有 family `full`/`local`/`ci-static`/`ci-release`/`mutation`/`traceability` 的运行记录；lab 只有 `postbump-tests.log` 的 3 files/71 tests（04 §42）。CHANGELOG:9 的“验证”是分包定向测试累计，不含 0.68 的 gate 套件。`evolution-all/tests/all.spec.ts`（ci-only）与 `packages/scripts/tests`（2 文件）未在 04 的累计中。
8. **行清单**：03 §3.1 要求“命名行全部 active（默认 disabled 除外）”；04 §5 记录的是修复前 24/26 active（review 导入失败）；修复后没有重新给出 32 行（host 25 / all 32）的 `pluginInventory/list` 清单，只有 doctor success 与“行未报 failed”（04 §31/§41/§43）。

**是否被当成已过**：`04`/`08` 多数地方如实写了“未验证/未过”（这是对的）；但 `README.md:13,95` 写 **Validated platform line**，`CHANGELOG.md:5` 写“aux 行为保持”，`CHANGELOG.md:9` 以“验证：…”呈现，`CHANGELOG.md:10` 的“未含”只列 registry fresh install 与独立复核，**没有披露 PTC 真机、prefix cache、阈值真实 turn、React 19 浏览器、pending/merge/memory 等未验项**。07:119 明确“任何一项不成立，0.68.0 不能发布”。

**建议**：按 §4 列表补齐真机与门禁证据后再谈发布；在证据齐前把 README/CHANGELOG 的“Validated/验证/aux 行为保持”降为“候选、待真机验收”，并把全部未验项逐条写入“未含/已知未验证”。发布记录中保留门禁原始输出、行清单、真实宿主读数。

### P0-3 “单次 0.68.0 一次性到位、不按工作量裁剪”未履行：实际是兼容适配补丁，05 的硬规则与删除清单基本未动

用户明确决定只发一个 0.68.0、一次性完成兼容+重构、不按工作量裁剪（`00:11`、`03:3-5`、`05:3`）。但工作树相对 `v0.67.0` 只有 109 个已跟踪文件、+904/−979 行，绝大部分是类型/接口适配；05/06/08 描述的目标架构与删除清单仍停在文档里：

| 05/06/08 要求 | 工作树事实 | 证据 |
|---|---|---|
| `src` 总行数 < 92,250，净行数不增 | 566 文件 / **92,398 行**（基线 565 / 92,250，**+148**；含新增迁移 2 文件 341 行） | 05 §4.1(4)、05 §9/03 §3.9；`Get-Content` 行数口径，与 05 §4.1 基线一致 |
| 单文件 < 4,000；`skill-store.ts` 必须在本次拆分 | `skill-store.ts` **5,182 行**，未拆 | 05 §4.1(4)；`evolution-core/src/skill-store.ts:1-5182` |
| 不新增生成层/影子类型；手写 `*Like`、inject 代理、route-client/fallbacks/states 只减不增 | 仍见 **68** 处 `*Like` 类型声明、**23** 个 `*.inject.generated.ts`、`client-kit/src/generated/{route-client,fallbacks,routes,states}.generated.ts` | 05 §4.1(2)、05 §3、05 §7；`grep` 统计 |
| doctor 用 inspect provider（web）+ fallback，不写第二套平台表 | 全仓无 `cordisInspect`/inspect provider 引用；仍用 `platform-services.generated.ts`/`doctor-view.ts` 生成表 | 05 §5.11、06 §15、08 G7.1；`grep` 0 命中 |
| `packages/scripts` 只减不增 | 156 个 `.mjs` / 25,956 行（同口径基线 25,938；6 个文件 +32/−14，**净 +18**），无脚本删除 | 05 §4.1(7)；`git diff --numstat v0.67.0 -- ':(glob)packages/scripts/**/*.mjs'` |
| 低风险包重组：`merge-engine` 并入 `merge`、`skill-health` UI 并 `ui` | 两包仍独立存在（19 包不变） | 05 §4；`packages/evolution-merge-engine`、`packages/evolution-skill-health` |

04 §11 自己写“未完成：`*Like`/inject generated 代理清理仍按各组迁移；G1 门未过”，04 §12 也写“G1.7 需用 family tsconfig 或补全映射后再判”；08 G7.4 的膨胀门没有任何执行结果。**影响**：这不是“一次性到位”，而是与 0.68 发布绑定的重构工作量被裁掉，且 05/06/08 仍按“已做”描述，导致复核/发布判断失真；也直接违反用户“无工作量裁剪”的要求。**建议**：按 05/06/08 完成剩余硬规则后再发；若确要改范围，必须由用户明确批准并同步改写 00/03/05/06/07/08 的版本目标与发布门，不能以“兼容版先发”静默替代（用户已否决）。

## 3. P1（发布前应修，或必须给出等价处理）

### P1-1 `migrate state` 默认仍读旧技能根，技能根迁移后会把 usage/suppressed 丢在迁移之外

- `state/migrate.ts:264-268`：`const skillsRoot = options.skillsRoot ?? join(evolutionRoot(), 'skills')`，默认仍是旧根 `<DSH_HOME>/skills`；然后从该根读 `.usage.json` 与 `.curator-suppressed.json` 写入 v2 store。
- 0.68 启动时 `evolution-skill-root-migration` 已把这两个 sidecar 移到 `<DSH_HOME>/evolution/skills`（`skill-root-migration.ts:23-30,178-184`；04 §30/§39/§43 真机 manifest）。
- `docs/commands.md:30` 只写 `/evolution migrate state [--dry-run]`，没有 `--skills-root` 指引；用户按文档执行时默认会读空旧根。v2 store 的 usage/suppressed 只从 store 域读（`usage.ts:770-818` `storeSkillSidecars`），`migrateStateToV2` 不传 usage/suppressed 时 v2 域为空。
- **影响**：使用 v1 数据、升级后再 `/evolution migrate state --to v2` 的家：技能 usage 计数、curator 压制名单（`.curator-suppressed.json`）不会进入 v2；旧 `.usage.json` 虽在新根但 v2 不读，表现为 usage/抑制“归零”。**建议**：默认改 `join(evolutionHome(), 'skills')`（或直接 `skillsRoot()`）；兼容显式 `--skills-root` 时仍按传入；补“迁移后旧根/新根 + v1→v2”的测试与真机读数。

### P1-2 技能根归属证明与 DCR-01/05/06 承诺不一致，存在家族技能被留在旧根 → 家族管理面丢失的边角

- DCR-01 §4、05 §5.1、06 §1 的归属来源写明“unit-store 最新 tree manifest + `.history/skills` + `.archive` + `.usage.json` 的并集，加 `.curator-suppressed` sidecar”。
- 实际 `skill-root-migration.ts:112-142` 只读 `.history/skills`、`.archive`、`.hermes-managed` 标记、`.usage.json`；`knownNames` 由调用方传入，但 `migration-entry.ts:63` 调用 `migrateSkillRoot(io, oldRoot, newRoot, runExclusive)` **没有传 `knownNames`**，迁移行也早于 state/unit-store，读不到 tree manifest。
- `store/tree-manifest.ts:7-9` 自述“publishing 到 UnitKernel commit 是 R6 follow-up”，即当前代码根本没有“最新 tree manifest”可用于归属。
- 前景创建不写 `.hermes-managed`（`skill-store.ts:2181` 仅在 `origin !== 'foreground' || managed` 时写；`applyMulti` 注释 `skill-store.ts:4055-4057` 也确认 foreground create 无 marker）；history 是 best-effort（`skill-store.ts:1865-1871`，失败只告警）。因此“前景创建 + history 写失败 + 从未被 usage/archive 记录”的家族技能不具备任何被迁移代码认可的归属证据，会留在旧根；而家族 provider 已只读新根（`catalog/index.ts` + `skillsRoot()` 新根），该技能将从家族历史/健康/curator/merge 视角消失，仅平台 filesystem 仍可加载为 native。
- **影响**：不是“旧技能文件丢失”（仍在旧根），而是家族管理/历史/健康/合并链路丢失该技能；同时 docs 对归属来源的描述与代码不符，运维无法按文档核对。**建议**：要么让所有家族创建（含 foreground）落一个持久归属标记（并补已有无标记历史的回填/识别）；要么把迁移行移到 state/unit-store 之后并由调用方传入 `knownNames`（或单独读 unit-store 最新 tree manifest 的实际存储）；同时把 DCR-01/05/06 的归属来源改成代码事实，并补“无 marker/无 history/无 usage、仅 tree manifest”的 fixture。

### P1-3 技能根迁移的 dry-run/rollback/home 备份没有产品入口；仓库内没有迁移测试

- 05 §5.8 承诺“迁移前备份 home，提供 `--dry-run`、manifest、失败回退；旧根文件只作只读回滚备份”；DCR-01 §4/§6/§7 承诺 `--rollback`、失败路径；03 §3.5 / 07 §6.7 把“dry-run/正式/回滚”列为发布门。
- 代码事实：`rollbackSkillRootMigration`（`skill-root-migration.ts:236-261`）与 `planSkillRootMigration` 只被导出，**全仓无产品调用方**；`migration-entry.ts` 的 `planOnly` 选项在生产路径没有被使用（`migration-entry.ts:40-45,59-61`）；没有命令/启动参数/脚本提供 dry-run/rollback；没有任何“迁移前备份 home”的代码。旧根不是移动后条目的只读备份——`io.rename` 后旧根已无该目录（`skill-root-migration.ts:228`）。
- 04 §30/§31/§39/§43 只做了真实 home 的**正式 apply**；04 §16/§24/§25 的 dry-run/collision/resume/rollback 证据来自 `D:\dsh\_lab\audit3\cgr\test-skill-root-migration.mjs`（仓库外脚本，非版本化测试）；仓库内没有 `migrateSkillRoot`/`planSkillRootMigration`/`rollbackSkillRootMigration` 的 spec（grep 仅源码命中）。该 lab 脚本也未覆盖“部分移动后 rollback”“迁移后新写入再回滚”“副作用 sidecar 回滚”的完整组合。
- **影响**：一次性不可逆移动（无备份、无产品回滚入口）；一旦错误移动/部分失败，用户只能手工改目录或写脚本调用导出函数；发布门第 4 条无法按产品路径验收。**建议**：增加显式命令或安装前脚本（dry-run 输出 move/leave/collision；rollback 按 manifest 逆序；迁移前备份 home 或至少备份被移动条目）；补仓库内测试（含 crash 在 rename 中、部分移动、rollback、迁移后新写入拒绝/备份、sidecar、collision）；真机演练 dry-run → apply → rollback。

### P1-4 0.3 的 discovery `mode: on` 在真实 Session 上会因解构 `readEvents` 丢 `this` 而抛错

- 0.3 `Session.readEvents` 是类原型方法，使用 `this.data`/`this.seq`：平台 `packages/core/session-store/src/index.ts:321-326`。
- `evolution-skill-discovery/src/projection-runtime.ts:97-101,124-126` 把 `readEvents` 从 `agent.session` 解构后单独调用：`const readEvents = (...).readEvents; ... await readEvents()`。真实 0.3 Session 上 `this` 变为 `undefined`，抛 `TypeError`；`sessionProjectionDigests` 每次 `project()` 都会走到（`projection-runtime.ts:283-285`），即使 `history` 存在也会继续读 log。
- 0.2 的 Session 没有 `readEvents`（测试注释也写“A platform Session has no readEvents”，`projection-runtime.spec.ts:291`），所以旧分支在真机上是 early return；0.3 新增该方法后，fallback 首次变成活路径。测试夹具用箭头函数/仅 `readEvents` 的 stub（`projection-runtime.spec.ts:147`），不会暴露 `this` 问题；04 的真机 doctor/skills-list 没跑 `mode:on` 的 discovery。
- 默认 `all` bundle 的 `evolution-skill-discovery` 配置是 `mode: off`（`evolution-all/cordis.patch.yml` 对应行），所以默认安装不触发；用户一旦开 `mode: on`（域卡/投影）就会在真实 0.3 Session 上报错。**建议**：改为 `await agent.session.readEvents?.()`（保持方法接收者），或传 `agent.session` 给 helper；补真实 0.3 Session 的 `mode:on` 测试/真机；同时清查其他“解构平台方法后调用”的位置（本轮 grep 只命中此文件，`skill-reads.ts`/`tool-skill-manage` 为绑定调用）。

### P1-5 PTC review 指令/可见 SDK 与 allowlist 不一致（即使修好 P0-1 的 dispatch，模型仍会被误导）

- 新 `PTC_INSTRUCTION` 只列 `tools.review_done`/`tools.review_wait` 签名，并说“call the available review tools”（`review-ptc-channel.ts:32`）；PTC 请求直接复用冻结父前缀（`review-executor.ts:372-377`），父系统消息里的 `tools:sdk` 是**父会话全部绑定**（`tool-registry-ptc/src/index.ts:139-145,187-192`）；而 bindings 只有 `AUX_TOOL_ALLOW` + 两个 review 协议函数（`review-ptc-channel.ts:121-140`）。旧实现把过滤后的 SDK（allowlist + run_code + review_done/wait）拼进指令（`v0.67.0:review-ptc-channel.ts` 的 `ptcSdkInstruction`/`filterToolSet`）。
- 结果：模型看到父 SDK 声明的 `tools.<非allowlist工具>`，调用时 bindings 里没有该函数（PTC 程序侧报错/抛错）；同时它没有在提示里看到 `AUX_TOOL_ALLOW` 列表，可能不知道 `skill_manage/memory/read` 可用。**建议**：在 PTC 指令里明确列出允许工具（或生成过滤后的 SDK/声明）；对非 allowlist 调用在 binding 层返回明确错误并记录；补测试断言“父 SDK 含 `bash`/`write` 等非允许工具时，review 指令/可见声明不诱导调用，且调用返回可恢复错误”。

### P1-6 对外说明与 05/06/DCR 的“已完成”口径不同步，存在过度声明

- `README.md:13,95` 写 **Validated platform line**；`README.md:88` 写“background review runs against the frozen parent prefix and does not copy session events into a child session”；在 PTC 真实路径未验且 P0-1 不成立时，这会被读成“已验证的 0.68 行为”。
- `CHANGELOG.md:5` 写“PTC 直连…父前缀冻结、无 parent append、aux 行为保持”；`CHANGELOG.md:9` 列出定向测试/真机 doctor/skills list 作为“验证”；`CHANGELOG.md:10`“未含”只列 registry + 独立复核，未列 04 §6/§28/§36/§39/§40/§42/§43 的 PTC/prefix cache/真实 turn/浏览器/pending/merge/memory/门禁。
- `INSTALL.md:16` 写“冲突则失败并保留原数据”——对 collision 在移动前 fail 成立；但 apply 中途失败/部分 rename 时数据会分裂在新旧两处，旧根不是移动条目的备份（P1-3），这句话会误导回滚预期。
- 05 §5.8/§7/§9、06 §1/§12/§15、DCR-01 §4/§6/§7、DCR-02 §5 中已经写成“0.68 代码/验收”的能力（tree manifest、inspect provider、删除 *Like/inject/route 生成物、dry-run/rollback/备份、PTC 真机）在代码/04 中并未成立；04 的最终小节（§42/§43）也没有把这些未完成项全部重列。
- **建议**：发布前统一做一次“文档→代码/证据”对账：README/CHANGELOG 改为候选口径并逐条列未验证项；INSTALL 修 Node 与“保留原数据”的失败语义；05/06/08 增加“当前实现状态/未完成”或把未做项移出 0.68 声明（若用户批准改范围）；DCR 状态按事实更新。

## 4. P2（应修/待收口，非单独阻塞但会影响发布质量）

### P2-1 `INSTALL.md` 的 Node 前置条件仍是旧平台值

- `INSTALL.md:8`：“Node.js `^22.19.0` 或 `>=24.0.0`”；`README.md:98`、`CHANGELOG.md:3`、根 `package.json` engines、平台 0.3 要求均为 `^24.22.3 || >=26.13.1`。
- **影响**：Node 22.x 或 24.0–24.22.2 用户按 INSTALL 准备环境会在安装/启动遇到 engines 拒绝；与平台线声明也不一致。**建议**：INSTALL 同步为 `^24.22.3 || >=26.13.1`，并补一句“Node 26.4 本机可跑但低于声明基线，发布验证用声明版本”。

### P2-2 迁移失败时“不读半迁移树”的隔离只覆盖了 4 个行，其他 root 消费者没有 ready 依赖

- DCR-01 §8/05 §5.8 要求“迁移失败：该行抛错，provider 行保持 pending/不激活；宁可技能不可用，也不读半迁移树”。
- 只有 `evolution-skill-catalog`、`evolution-skill-discovery`、`skill-usage`、`tool-skill-manage` 的 requires 加了 `evolutionSkillRootReady`（`evolution-skill-discovery/capability.ts:5-47`、`evolution-tool-skill-manage/capability.ts:6`）；`evolution-curator`、`evolution-merge`、`evolution-maintenance`、`evolution-activity/learning-graph`、`evolution-commands` 在 apply/使用时构造 `newSkillLibrary` 或直接读 `skillsRoot()`（`curator/src/index.ts:210`, `merge/src/index.ts:237`, `maintenance/src/tools.ts:97`, `activity/learning-graph/src/index.ts:553`, `commands/src/index.ts:104,461`），它们都没有 `evolutionSkillRootReady` 依赖。
- 若迁移 apply 在某个 rename 失败后 Cordis 仍让其他行激活，这些消费者可能在 split tree 上读/写；当前没有失败注入测试或真机失败路径证据，无法确认 Cordis 会整体阻断。**建议**：让所有 skills-root 消费者都依赖 ready，或让迁移失败直接阻断启动；补 collision 之外的中途失败测试（mock io.rename 在第 2 项失败）并观察 provider/curator/commands 状态。

### P2-3 残留的过期注释/文档会继续误导后续维护与复核

- `evolution-review/src/review-tool-channel.ts:5-8` 仍写“PTC supplies … from a detached review child”，DCR-02 已删 child；`review-executor.ts`/`review-ptc-channel.ts` 头注释虽改，但同目录仍有旧叙事。
- `DCR-01-skill-root.md:3` 状态仍写“真实 home 未迁移”，而 04 §30/§31/§39/§43 已有真实 apply；`DCR-02:3`“真机验收待 G3 门”是事实。
- `docs/commands.md:30` 没有技能根 dry-run/rollback/迁移失败处理；`docs/troubleshooting.md` 没写“迁移 collision/失败/回滚”的排查；`projection-runtime.spec.ts:291` 的“platform Session has no readEvents”在 0.3 已不成立（正是 P1-4 被漏过的原因之一）。
- **建议**：随 P0/P1 修复一并更新注释/DCR 状态/commands/troubleshooting；测试注释改为 0.3 Session 的事实，避免下一个迁移者再次按旧假设写代码。

## 5. 本轮未覆盖/未验证（如实标注）

- 未新跑任何构建/vitest/浏览器/真实模型回合；因此 P0-2 的“未验证”是以 04 的明文记录与 lab 产物为准，不代表我独立复现了这些缺口。
- 未逐条走查所有 100+ 个 diff 的测试改动和全部 19 包测试；未验证 UI 面板（技能/历史/合并/待批/设置）的 React 19 真实交互、i18n、`sessionPanelActivities`、`plugins.detail.section` 注册；未验证 `exact fetch` 唯一传输。
- 未验证旧 0.67 home 的真实迁移全链路（含 `.history` 撤销、`.archive` restore、`.backups` restore、`.usage.json`、merge undo/reconcile、`migrate state`）；04 只证明了 marker-only 家族技能 + native 的目录迁移。
- 未验证平台 0.3 真实 `tools.execute` 下的 native aux review 工具调用/审批/父前缀 cache；P0-1 的 PTC dispatch 结论来自平台源码控制流，不是真机日志（与 04 的“真机 PTC 未做”一致）。
- 未核对 `packages/scripts` 全部门禁、traceability、mutation 产物与 `evolution-all/tests/all.spec.ts`；未检查 `archive/` 旧包及其他非家族目录。
- 未对 `restricted-preset` 的 `js-yaml`→`yaml` 迁移做完整 platform preset 文档 fixture/真实组合；04 §26 只做了手测，真实 merge authoring/maintenance 的 preset 组合仍属 P0-2 待验。

## 6. 发布前必须补的真机/验证项（按优先级）

1. **修 P0-1 后**：真实 0.3 PTC-only 父会话跑一次 aux review：`run_code` 内 `read`/`skill_manage`/`memory`/`review_done`；断言写入 origin=`background_review`、父 `session.seq`/事件数不变、无 child、无 `tool/ptc-dispatch` 写父、review actions 与 nested 对齐、超时/中止/错误映射、并发隔离；同时验证 P1-5 的 allowlist 指令在父 SDK 含非允许工具时不会诱导失败。
2. **07 §1–§3 真实会话/模型**：一次后台 aux review 的 `cacheReadTokens`（相对父轮次）与父前缀一致性读数；review prompt/tool 前后父 Session 事件数不变，结果 notice 单独计数；真实 turn 序列覆盖 10/10/20、非完成 turn 仅 debt+warning、完成 turn 一次 deferred、completion 一次、未结 notice 不重复、settle 重启、计数跨重启；`reviewMode:'inject'` 仍可配置生效。
3. **技能根**：真实旧 0.67 home（含 `.hermes-managed` 家族技能、`.history`、`.archive`、`.usage.json`、`.curator-suppressed.json`、`.backups`、native 技能）走 dry-run → apply → rollback → 再 apply；验证 collision、中途失败、重启幂等、旧根 native 仍在；迁移后技能创建/更新/删除/改名/undo/restore/history/search/health；`migrate state` 默认路径的 usage/suppressed 不丢（P1-1）。
4. **其余领域真机**：merge 全链路含 authoring child（`startActivation` + restricted preset）与崩溃恢复；后台 pending 跨回合/批准/拒绝/TTL；memory 注入/预算拒绝/文件观察；curator/maintenance 定时/暂停/恢复/报告；activity/feedback/replay/threat/policy/skillUsage 重启一致；维护探针模型可见行。
5. **React 19 浏览器**：web（及 desktop，如发布范围含）真实浏览器 console 无 error；现有 `plugins.detail.section`、技能/历史/合并/待批/设置面板逐项点击；`sessionPanelActivities` 只做 live 展示；无第二套运行状态/传输。
6. **安装/行清单**：0.3 无豁免安装；`pluginInventory/list` 给出 32 行清单并确认除默认 disabled 外全部 active；`/evolution doctor` success；`skills/list` 新旧根；registry fresh profile 安装（或经批准的 registry 等价验收）；host/all 互斥与升级路径。
7. **门禁**：family `full` + `local`/`ci-static`/`ci-release` + `mutation`/`traceability` 全量结果；`evolution-all/tests/all.spec.ts` 与 `packages/scripts/tests` 纳入；膨胀门实测（`src` 行数/最大文件/包数/生成物清单/`scripts` 只减不增）并留产物；`v0.67.0` tag 不动。
8. **独立复核**：以上完成后重跑独立功能/需求复核，达到 P0=P1=0 再 tag/publish；发布仍按用户要求先获批准。

## 7. 结论

**阻塞，不可发布。** 当前工作树完成了大部分 0.3 API 适配，并保留了主 aux review/审批/merge/记忆等源码路径；但 PTC review 的原生工具执行路径在 0.3 上不成立（P0-1），07 §1–§3 与绝大多数发布门没有真机/真实模型/浏览器/门禁证据却被 README/CHANGELOG 以“Validated/行为保持”呈现（P0-2），且 05 的“一次性到位、无工作量裁剪”硬规则与删除清单基本未执行（P0-3）；数据侧还存在 `migrate state` 读旧根、归属证明缺口、无产品化 dry-run/rollback/备份、discovery `readEvents` 丢 `this` 等 P1。按 07:119 与 03/08 的发布门，0.68.0 不能发布；修复并按 §6 补齐证据后重新独立复核。

