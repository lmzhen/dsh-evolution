# 0.80.0 候选实现与验证证据（DSH 0.4.0-rc.1）

- 日期：2026-12-28（发布前最终候选修订；发布后结果见同目录 `RELEASE-EVIDENCE.md`）。
- 状态：**0.80.0 已发布到 npm `next`（tag `v0.80.0`，CI run 52218946436 success）。** 本文件在 tag 提交内记录候选实现/验证；post-tag 的 registry fresh 安装、UI、真实模型与平台观察记录在 `RELEASE-EVIDENCE.md`，tag 未移动。
- 设计依据：[EVOLUTION-3.0-NATIVE-DESIGN.md](../evolution-native-0.4/EVOLUTION-3.0-NATIVE-DESIGN.md)（v7 + §11 实现回填）。构建 overlay：`D:\dsh\_lab\evolution-1.0\overlay-040`。

## 1. 改动摘要（代码与债务）

- 新建 `packages/evolution/src/agency/`（13 个源文件，最终 1,258 行）：`types.ts`、`definitions.ts`、`outcome.ts`、`outcome-tool.ts`、`executor.ts`、`coordinator.ts`、`run-ledger.ts`、`child-fence.ts`、`gateway.ts`、`merge-author.ts`、`row-bridge.ts`、`index.ts`、`vault-home.ts`。
- 删除旧 `packages/evolution/src/jobs/` 全部 9 文件（840 行）、`src/vault/run-store.ts`（84 行）及旧 `tests/jobs/` 6 个实现测试文件；替换为 `tests/agency/` 合同测试（`coordinator`/`recovery`/`outcome-tool`/`gateway`/`definitions`）、`platform/task-executor`、`vault-home-runs`、`runtime-runs` 等。
- 旧执行层全部移除，旧 `jobs/` 文件/旧类/旧接口/旧测试不再被引用。**诚实说明**：`TaskCoordinator` 的生命周期算法与 `VaultRunLedger` 持久读面是旧 `JobManager`/`VaultRunStore` 的**行为保持等价搬迁**（非算法从零重写；见 v7 §11）；新的是模块归属/类型/边界/依赖方向，另修复两处旧缺陷（coded 平台启动异常归一化为 `JOB_UNAVAILABLE`；`store.update` 单点失败时本地 waiter 落定不悬挂）。
- 接线改动仅限执行边界：`rows/review.ts`、`rows/curator.ts`、`rows/merge.ts`、`rows/runtime.ts`、`rows/row-kit.ts`、`rows/memory.ts`、`rows/skill-authoring.ts`、`change/vault-home.ts`、`domain/merge/authoring.ts`（prompt 改为经 `evolution_job_submit` 提交，规则/字段不变）、`client/workbench/settings/install-scope.ts`（`FAMILY_VERSION` 从旧漂移 `0.78.0` 修为 `0.80.0`）。
- 平台/发布声明：`platform-line.json` version/floor/cohort=`0.4.0-rc.1`、previousAnchor=`0.3.0-rc.5`、npmTag=`next`；根与三包 `0.80.0`、三包 `engines.dsh=0.4.0-rc.1`、平台依赖精确 `0.4.0-rc.1`；`RELEASE_VERSION`/`FAMILY_VERSION`/expiry registry=`0.80.0`；`verify-platform-contract` 锚点/`PLATFORM_VERSION=0.4.0-rc.1`；`verify-structure`/`verify-budget` 层 `jobs`→`agency`（≤1,500）；重新生成 3×8 locale + 2 patch + registry（patch 带上 schema 既有默认 `modelWhitelistMode:false`，默认值未改）；`FAMILY_VERSION` 纳入 0.80.0 冻结台账重基线。
- 三包 README 已改为发布口径（0.80.0 / DSH 0.4.0-rc.1 / npm next；旧线 0.79.0 给 rc.5、0.77.0 给 rc.4），不再写“未发布/只在本 tarball”，避免 npm 页面自相矛盾。
- 冻结台账：`packages/scripts/freeze/ledgers.json` 重基线到 `0.80.0`，`check-freeze` 130/130（changed/missing/approved 空）；9 个变更文件全部是本次有意改动（install-scope、merge/authoring、rows curator/memory/merge/review/row-kit/runtime/skill-authoring），before/after 见 `evidence/freeze-rebaseline.json`；`allowedPaths`/`allowedAssets` 保持空，assets 未放行（`check-assets` exit 0，31 checked，11 retired 既有，changed/missing/extra 空）；workflow 冻结标签更新为 0.80.0。

## 2. 最终工件

- 最终 tarball（`overlay-040\packages\evolution\dist`，2026-12-28 09:03 local 打包；manifest/sha256 见 `evidence/`）：
  - `lmzhen-dsh-evolution-0.80.0.tgz`：877,119 B，sha256 `766cf965f7f9ba24e493181893d94ff2a2080e5c8f52f827cd7891fd514fdff7`
  - `lmzhen-dsh-evolution-all-0.80.0.tgz`：5,395 B，sha256 `02c2b9840364a442971b9154a4bb76b4a2a1dc72ed27c6a9d1cf7d32c2511205`
  - `lmzhen-dsh-evolution-host-0.80.0.tgz`：4,142 B，sha256 `f358b035045fc88639800d5da37e1c9b9b73f03de19bfb3d8b444c3531e34a8b`
- 打包内容：`@lmzhen/*` 0.80.0；`dsh-atomic-write`/`dsh-error` 精确 `0.4.0-rc.1`；all/host 依赖 runtime 0.80.0；all 12 行 / host 8 行；`evolution_job_submit` 与 `agentPreset:'standard'`/shell deny 在最终 bundle 内（真实模型复验见 §4）。tarball 字节以 Windows 本地打包为准；**CI Linux 重打包字节可能不同**，发布后以 CI `evolution-dist` artifact 与 registry `npm pack` 做字节绑定，不把本地哈希冒充 CI 哈希。
- 本地 `.tgz` 只是候选证据；npm 发布后以 tag CI 产物为准。

## 3. 自动验证

- 最终候选全量测试：**655 tests / 655 pass / 0 fail / 0 skip**（247.8s；`DSH_EVOLUTION_PLATFORM_SOURCE` + `DSH_EVOLUTION_PLATFORM_NODE_MODULES` 指向 0.4 源码/安装树）；日志 [full-tests.log](evidence/full-tests.log)。基线 0.79 在 0.4 依赖下为 637/636 pass/1 skip（skip 为未设 env 的 anchor）；本树在 CI 未设 `DSH_EVOLUTION_PLATFORM_NODE_MODULES` 时 WP0 平台 anchor 可能 skip 1 项（预期行为，不伪造成 pass）。
- 最终候选门禁 G01–G08（`--only G01..G08 --typescript node_modules/typescript --dist <overlay dist>`，`DSH_EVOLUTION_PLATFORM=<0.4 source>/packages`）：**8/8 PASS**（G05 live 12 checks；G07 25/25；G08 3/3 tarballs，files 347/13/13，rows all=12/host=8）；日志 [gates-G01-G08.log](evidence/gates-G01-G08.log)。
- 预算实测：`src.total=45,916/50,000`（`agency=1,258/1,500`、`rows=1,498/1,500`、`platform=4,000/4,000`、`shared=2,709/2,712`、`maxFile=598/600`）；`tests.lines=24,280/55,000`、139 specs；`scripts.lines=7,404/8,000`；`fn.ge80=30/30`；生成物 26 files/291 lines；全部 PASS（余量极紧）。
- `run-gates --skip-tests --allow-pending` 的 `doc-links`：以最终日志为准（13 docs / 0 broken；见 `evidence/gates-all-pre-release.log`）。G09/G10/G12 为发布后/打 tag 门禁，`CANNOT-DECIDE`；G11 因仓库历史 `evidence/release-evidence.json`（0.71.1）默认发现而 FAIL（既有夹具，非 0.80 证据）。CI workflow 只跑 G01–G08；发布后另以真实证据补记，不称 G11 绿。
- G07 overlay 布局本地未能完整复跑（本地 overlay 缺 `vendor/cordis/lib`，host-libraries 本地构建 OOM；flat 25/25 与 G05 live 已过；0.78/0.79 同 workflow 曾过）；首轮 tag CI 是 overlay 布局的首次完整检验，若 CI 失败按失败日志修复后重新发版（未发布前允许删除/重推失败 tag，但当前尚未打 tag）。

## 4. 真实 0.4 宿主验证（隔离环境）

- 环境：DSH 0.4.0-rc.1 CLI（`D:\dsh\_lab\wl079-accept\dsh040\node_modules\@deepseek-ai\dsh\lib\bin.js`），隔离 `DSH_HOME=D:\dsh\_lab\evolution-1.0\home-080-real`（Web profile），本地 `file:` 0.80.0 tarball + profile overrides 指向本地 runtime tarball；环境注入真实 DeepSeek key（来自 lab 既有 key 文件，不落盘/不入库）。`home-080-host` 隔离安装最终 host tarball（见下 host-only 条）。
- 最终候选（877,119 B）已重装到 `home-080-real`，真实模型任务全部通过；**完整逐条映射见 [real-model-traces.txt](evidence/real-model-traces.txt)**，原始日志为 `evidence/final-candidate-*.log`：
  - **标准 preset**：`/evolution review --deep --skills epsilon` 12.96s（run_6f8e，child 275b1a9f）成功；`/evolution curator nominate epsilon` 7.93s（run_5b0d）成功；`/evolution merge pair zeta eta --target theta --mode create-umbrella` 4.13s（run_04e7，child 674df55f，`skill zeta`→`skill eta`→submit）生成 `prop_56fbf32d728c42b7`，`/evolution merge approve` 成功应用 `tx_afec00bc…`（见 `final-candidate-merge-*.log`）；另 `/evolution review --deep --skills zeta`（run_98fc，child a9338bdf）95.5s 成功（probe 进程被工具超时打断，Vault 记录 completed，trace 完整）。
  - **PTC 父会话**：`/evolution review --deep --skills delta` 52.95s 成功（run_4dd9，child 4d766903；delta 已归档，模型正确报告不可加载，无 run_code/pwsh，正常 submit）；`/evolution curator nominate epsilon` 5.91s 成功（run_cfa3，child f15f38e3）。
  - **chat 父会话**：`/evolution review --deep --skills epsilon` 9.37s 成功（run_1063，child 4c1c9f46）；`/evolution curator nominate epsilon` 7.68s 成功（run_e2d9，child 8afa3bce）。
  - 所有最终候选成功 child 的 tool/call 只有 `skill`/`skill_search`/`skill_manage`（旧写门拒绝）/`cordis_inspect`/`grep`/`read`/`glob`/`evolution_job_submit`；**无 pwsh/bash/terminal/run_code 调用，无宿主卡死**；每次任务最终都 `evolution_job_submit` accepted（见 traces）。
- **中间构建的真实 P1 与修复（必须如实记录）**：在仍是“子代理继承父 preset”的中间构建（876,896 B）上，以 `agentPreset:'ptc'` 创建父会话跑 `/evolution review --deep --skills delta`：PTC 子代理调用 `run_code({"code":"const s = await tools.skill({ name: \"delta\" }); inspect(s);"})` 后宿主事件循环卡死、HTTP 无响应，只能停止宿主；run_2add 在 825,123 ms 后标记 failed（child 6ae588d8；日志 `evidence/intermediate-build-PTC-hang-probe.log`）。**最终修复**：`createPlatformTaskExecutor` 给 spawn 子代理传 `agentPreset:'standard'`（平台 spawn 支持独立 preset；子代理不再承接 PTC 的 `run_code`/chat 的工具过滤，但仍保留子代理目录、persona、系统提示、AGENTS.md、委派段、压缩、route/cwd/策略、配额与读证据），并在 `agent/created` 对子代理作用域 `tools.restrict({deny:['pwsh','bash','terminal']})` **fail-closed**（`tools.restrict` 缺失或抛错 → `JOB_UNAVAILABLE submit-tool-unavailable`，不启动模型步骤）。最终构建上 standard/PTC/chat 三种父预设的 deep/nominate 全部通过（上）；merge pair 在最终构建上通过。
- **0.4 真实 UI 冒烟（最终候选）**：headless Chrome 1440×1100 打开隔离宿主「能力进化」工作台，`.evo-workbench` 存在，导航显示 总览/技能库/记忆/变更与质量（复核、待我确认、合并建议、自动整理）/运行与诊断（维护、健康检查、诊断与参数），0 console error；截图 [workbench-0.4.png](evidence/workbench-0.4.png)、[home-0.4.png](evidence/home-0.4.png)。这是加载/导航冒烟，不是 10 页逐页全量验收（发布后 registry fresh 再做）。
- **host-only 形态实测（最终 host tarball）**：`home-080-host` 干净安装后 3191 可启动（HTTP 401 即需 token）；`session/create {agentPreset:'standard'}` 返回 `agentPreset:'standard'`（standard preset 存在），`/evolution skills refresh` imported=1；但 host 形态按设计 `skills.catalog.enabled=false`，deep 子代理的 `skill(zeta)` 返回 unknown，随后 `cordis_inspect`/`glob` 探索导致 180s 未完成且宿主无响应（`evidence/hostonly-standard-session-refresh.log`、`evidence/hostonly-deep-timeout.log`，child 32494c02）。这是 host-only 无技能目录的既有形态限制，未定位/未修；host 形态发布后只验证安装/启动/8 行/API，不宣称 host-only 深度任务可用。
- 已知边界/未验（不得在发布说明省略）：
  - 任务子代理固定 `standard` preset，与旧 0.79“继承父 preset”不同（内部行为变化；为避免 PTC 卡死/chat 缺读工具）。若 profile 的 preset roster 没有 `standard`，任务启动会失败（错误经既有失败路径 `JOB_FAILED`/`JOB_UNAVAILABLE` 呈现）；host-only 的 standard 存在（上），但 host-only 深度任务因无技能目录无法读技能（既有形态限制）。
  - shell deny 名单只有 `pwsh`/`bash`/`terminal`；platform 真实的 terminal 工具名是 `terminal_open|read|send|list|signal|close`，第三方 `cua` 工具也未列出；`standard` 默认不挂这些工具，但额外安装 terminal/cua 插件的 profile 仍可能把其暴露给任务子代理。`run_code` 不可被 restrict（保留名），但 standard 子代理本身没有 `run_code`。
  - prompt 取证指引 + fail-closed restrict 在 standard/PTC/chat 均通过真实模型；旧功能 0.4 全链路（aux 自动复核写/inject/notice/wake、审批/TTL/mergeApproval、白名单写入、迁移器、10 页 UI、desktop）、真实模型预注册 A/B（≥20/类）、整套降级回退均未做；仅三任务真实模型冒烟（多次成功，非统计 A/B）与单测 655 全绿。
  - `merge pair` 在最终候选上用 zeta/eta→theta 及 approve 成功；此前 delta/gamma→epsilon 在候选构建 B 上通过；alpha/beta 早期因外部 fixture 未 managed 先 `PROTECTED`（旧保护规则预期）后种子 managed 通过。
  - 回退：未在 0.3.0-rc.5 + 0.79.0 上读取 0.80 的 run/子代理会话/Vault；schema 未改，但需整套降级实测或恢复升级前备份。
  - 发布：本记录为候选；npm 发布前需独立复核 P0/P1 清零与 tag CI 通过；G09–G12 未签，G11 旧夹具失败如实保留；不得以历史 receipt 冒充 0.80.
- 独立评审：实现期两轮只读评审均 PASS WITH FIXES、P0=0；发现并修复 coded 启动异常归一化、`host:'independent'`、store.update 单点失败落定、prompt 措辞、证据 trace/时长错标、PTC 父会话卡死（见上）、把任务子代理固定 standard + fail-closed deny、npm README 自相矛盾。发布前独立发布复核记录见 `RELEASE-EVIDENCE.md`（post-tag）。

## 5. 与 v7 设计的对应/偏差

- 已实现 Agency Runtime 分层、真实 spawn 子代理、子作用域 `evolution_job_submit`、无 `outputSchema`/structured 回退、首合法提交锁定、`concludeTurn`、completed+合法提交 gate、120s/并发 1/取消/超时/恢复/active-child/Vault 账本。
- 偏差（实现细节）：
  - `TaskCoordinator`/`VaultRunLedger` 是旧 `JobManager`/`VaultRunStore` 的行为保持等价搬迁（见 §1；v7 §11 已修正“不保留旧骨架”表述）。
  - `vault/run-ledger.ts` 与 `agency/run-ledger.ts` 分离（Vault 依赖方向）；`host.runStore`/`createRunLedger` 取代旧名；增加 `agency/row-bridge.ts`、`agency/vault-home.ts` 满足 G02 分层。
  - **任务子代理由继承父 preset 改为独立 `standard` preset**（§4 PTC 卡死驱动）；`evolution_job_submit` 声明 `host:'independent'`；子作用域 shell deny（pwsh/bash/terminal）fail-closed；prompt 取证指引/提交措辞统一；`domain/merge/authoring.ts` 两处 submit 文案。
  - `FAMILY_VERSION` 0.78→0.80 修复（用户可见安装范围文案）；生成 patch 带上既有 `modelWhitelistMode:false` 默认（默认未改）；`TaskProposalPort`/`toMergeProposalDraft`/`proposals` 仅测试/旧合同保留，产品提案仍由 MergeService 生成；`merge/service.ts` 注释更新。
  - 边界：非法 skillId/target 在提交工具内转为可自纠的 `JOB_OUTPUT_INVALID:` 工具错误；若模型始终不修正则最终 `JOB_FAILED`（旧直接交对象可能得 `PATH_INVALID` 的极边缘差异，P2，未改）。
- 发布前剩余：tag/CI 发布（需用户已批准；本文件写于发布前）；发布后 registry fresh all/host 安装/启动/10 页 UI/真实模型三任务/字节绑定证据；旧功能 0.4 全链路/A-B/降级仍为未验边界；G09–G12 未签、G11 历史夹具失败如实保留；terminal_*/cua 未 deny 的加固留待后续。

## 6. 复现命令（lab）

```powershell
# 全量测试（仓库根，平台依赖用 0.4 安装树/源码）
$env:DSH_EVOLUTION_PLATFORM_NODE_MODULES='D:\dsh\_lab\wl079-accept\dsh040\node_modules'
$env:DSH_EVOLUTION_PLATFORM_SOURCE='D:\dsh\_lab\dsh-040-rc1-source\packages'
node --test "packages/evolution/tests/**/*.test.ts"

# overlay 同步+构建+打包
node packages/scripts/ci-overlay.mjs --upstream D:\dsh\_lab\evolution-1.0\overlay-040 --family packages --no-clean
node D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\scripts\build-lib.mjs --root D:\dsh\_lab\evolution-1.0\overlay-040
node D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\scripts\prepare-release.mjs --scope '@lmzhen' --version 0.80.0 --root D:\dsh\_lab\evolution-1.0\overlay-040

# 门禁（G05 live 需 DSH_EVOLUTION_PLATFORM）
$env:DSH_EVOLUTION_PLATFORM='D:\dsh\_lab\dsh-040-rc1-source\packages'
node packages/scripts/run-gates.mjs --only G01,G02,G03,G04,G05,G06,G07,G08 --typescript node_modules/typescript --dist D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\dist
```
