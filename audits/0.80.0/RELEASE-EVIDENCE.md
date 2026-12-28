# 0.80.0 发布与发布后验收证据（DSH 0.4.0-rc.1）

- 状态：**已发布并完成发布后 registry fresh 验收与补充真机测试**（2026-12-28；补充测试见 `POSTPUBLISH-SUPPLEMENTARY.md`）。本文件为 post-tag 回填记录；tag `v0.80.0` 指向发布提交 `db164f7b9a52d4138b2b17fd77a478df912f469d`，发布后未移动。
- 用户授权：用户明确“允许发布”；`npm-publish` environment 审批按该授权执行。
- 设计/候选证据：`IMPLEMENTATION-EVIDENCE.md`、`evidence/`（本文件新增 `evidence/registry-fresh/` 与 CI 工件）。tag 树里的 `IMPLEMENTATION-EVIDENCE.md` 记录的是 tag 前候选；本文件与之后文档提交为 post-tag。

## 1. CI 发布与 registry 字节绑定

- GitHub Actions run **52218946436**（https://github.com/lmzhen/dsh-evolution/actions/runs/52218946436）：整体 `success`。
  - `build + verify release`（job `161480069030`）：`success`，03:43:35–03:46:35 UTC。tag 树 `db164f7b9`；通过 freeze/assets、upstream `dsh-v0.4.0-rc.1`、overlay、build-lib、prepare-release、family unit tests、G01–G08，上传 `evolution-dist` / `evolution-gates`。CI 日志见 `evidence/registry-fresh/ci-run-52218946436.json`、`ci-gates.json`、`ci-dist-manifest.json`。
  - `publish to npm (OIDC trusted publishing)`（job `161481253219`）：`success`，06:02:25–06:07:12 UTC。`npm-publish` environment 审批：environment id `20016144300`，deployment `8894044489`（06:02:36 UTC 批准，按用户“允许发布”授权）。
- npm dist-tags（三包实测，2026-12-28 14:22 local）：`next=0.80.0`、`latest=0.77.0`；三包 `0.80.0` 均带 `dist.attestations.provenance.predicateType=https://slsa.dev/provenance/v1`。
- **CI artifact 与 registry `npm pack` 逐字节一致 3/3**（`evidence/registry-fresh/ci-vs-registry-sha256.txt`）：
  - `lmzhen-dsh-evolution-0.80.0.tgz`：CI/registry **877,124 B**，sha256 `6c468bfc79cbed6cf4c0db86a6b642599f07abe52e7b0b416be8be9aa7181102`。
  - `lmzhen-dsh-evolution-all-0.80.0.tgz`：**5,395 B**，sha256 `02c2b9840364a442971b9154a4bb76b4a2a1dc72ed27c6a9d1cf7d32c2511205`。
  - `lmzhen-dsh-evolution-host-0.80.0.tgz`：**4,142 B**，sha256 `f358b035045fc88639800d5da37e1c9b9b73f03de19bfb3d8b444c3531e34a8b`。
  - 说明：本地 Windows 候选 runtime 为 877,119 B（sha `766cf965…`），与 Linux CI 重打包差 5 字节；all/host 字节相同。**发布哈希以 CI/registry 为准**，不使用本地候选哈希冒充 CI。

## 2. registry fresh — all 形态（真实 0.4.0-rc.1 CLI + 公共 registry.npmjs.org）

- 隔离环境：全新 `DSH_HOME=D:\dsh\_lab\evolution-1.0\release-080\home-pub-080-all`，全新 pnpm store（`pnpm-store-pub-all`），直连公共 registry，无本地 tarball/override。
- 安装：`node <dsh040 bin> plugin --profile web add @lmzhen/dsh-evolution-all@0.80.0 --save-exact` → **exit 0**；profile `package.json` dependencies 仅 `@lmzhen/dsh-evolution-all: 0.80.0`；installed runtime `@lmzhen/dsh-evolution` **0.80.0**；`engines.dsh=0.4.0-rc.1`；平台依赖 `dsh-atomic-write`/`dsh-error` 0.4.0-rc.1。`--dump-config`：**12 个家族行**（runtime + 10 能力行 + UI 根行，1 bare root；日志 `pub-all-dump.log`）。
- 启动与 API（3197）：token 页可认证；`/evolution doctor` → `home rev=2 skills=2`、`capabilities: 12 rows declared`、services available（`pub-all-doctor.log`）；`/evolution params --json` 正常（`pub-all-params.log`）；`/evolution skills refresh` imported=2（`pub-all-refresh.log`）；`settings/describe` 返回 47 个 namespaces，其中 7 张家族 configForms 行全部存在：`evolution-approval`、`merge`、`skill-authoring`、`curator`、`maintenance`、`review`、`memory`（`pub-all-settings-describe.json`）。
- Web UI（headless Chrome 1440×1100）：打开「能力进化」工作台，逐项点击 10 页：总览、技能库、记忆、复核、待我确认、合并建议、自动整理、维护、健康检查、诊断与参数。全量巡检中 9 页在加载完成后有内容、无 `加载失败`/`读取失败`、**0 console error**；`合并建议` 页单独聚焦复测 **4s 内加载完成**（显示 0 待复核/0 待合并/空态说明）、0 console error。截图 `evidence/registry-fresh/ui-pub-overview.png`、`ui-pub-last.png`；日志 `ui-pub.log`、`ui-merge.log`。
- **真实模型三任务（registry fresh 安装的 0.80.0）**：
  - `/evolution review --deep --skills pub-a`：**成功** 26.6s，`深度复核完成（run_run_f600363456bc466c）` + findings（child `13be939b…`：`skill(pub-a)` → `send_message` → `evolution_job_submit` accepted；`pub-deep.log`）。
  - `/evolution curator nominate pub-a`：**成功** 21.6s，`整理提名完成（run_run_087b4707f0bb48d4）`（`pub-nominate.log`）。
  - `/evolution merge pair pub-a pub-b --target pub-c --mode create-umbrella`：**成功** 10.8s → `prop_accc0c43debf4377`；`/evolution merge approve prop_accc0c43debf4377` → `合并计划已应用（tx tx_1e340a7c9ede20871cfceed95d963f55eaa68ad419ba57f41daf39d9ad3f0c95）`（`pub-merge-pair.log`、`pub-merge-approve.log`）。
- **发布后观察（平台层，非 Issue 38；根因已在补充测试定位）**：第一次 registry fresh deep 运行中，子代理调用 `send_message` 唤醒主 Agent；主 Agent（父会话）随后调用平台 `pwsh`（`Get-ChildItem -Force ...`），0.4 宿主事件循环卡死、HTTP 超时（进程 CPU 持续上升）；停止宿主并重启后（新 PID）恢复，后续 nominate/merge/UI 全部通过。child 本身只用了 `skill`/`send_message`/`evolution_job_submit`，没有 pwsh。**补充真机测试（registry 发布版 0.80.0）进一步定位**：PTC 主 Agent 在默认 `workspace-write` + 大工作区 `D:\dsh\_lab\evolution-1.0` 下调用 `run_code`（`tools.pwsh` 或 `tools.skill` 均一样）也会卡死，且 session log 只有 `tool/call run_code`、无 `tool/ptc-dispatch-start`；同一环境把会话 cwd 换到只有 2 个文件的小工作区后，PTC `run_code→tools.pwsh` 12s 成功、standard 直接 `pwsh` 8s 成功；大工作区改用 `danger-full-access` 后 PTC `run_code→tools.skill` 6s、`run_code→tools.pwsh` 6s 都成功。平台源码 `sandbox-local` 的 `materializeAclGrant` → `windows-acl` `grant.add(workspaceRoot)` 使用 `SetNamedSecurityInfoW` 触发整树 eager ACL 传播（平台注释写明 “minutes on large workspaces”），且 PTC worker 启动前同样走 `sandbox.confine`；即根因是 **Windows workspace-write 沙箱 ACL 在大工作区上的同步传播阻塞宿主**，不是 PTC 程序/嵌套工具或插件 bug（PTC worker 与直接 pwsh 共用这条 confine 路径）。任务子代理已固定 standard + 作用域 deny `pwsh/bash/terminal`，所以三个任务子代理不触发；父会话（standard/PTC）调用 confined 工具仍会触发。详见 `POSTPUBLISH-SUPPLEMENTARY.md` §2（小工作区/全访问/源码证据与日志 `evidence/supplementary/`）。
- **补充真机测试（registry 0.80.0，`POSTPUBLISH-SUPPLEMENTARY.md`）**：chat 父会话 deep 10.1s / nominate 7.6s 成功、普通 prompt 正常，且 **chat 父会话无 `review.state`**（符合不自动审查预期；其 standard 任务子代理被审计，`lastTurn:1`、计数增长，Issue 38 修复在发布版生效）；PTC 父会话 deep 4.4s / nominate 18.7s 成功、普通 prompt 正常，PTC 父会话也无 `review.state`（仅暴露 `run_code`，探针不命中）；standard 父会话有 `review.state` 且推进。memory 工具写入成功；开启 `evolution-approval.enabled` 后 memory 写入落 pending（`prop_f6d0bc08afa94a98`），`/evolution approve` 后应用；白名单 `modelWhitelistMode=true` + `[deepseek-v4-pro]` 后实际路由 deepseek-flash 的 memory 写入被拒；迁移 CLI 可运行且错误为 typed（完整旧 home fixture 未重跑）；设置已还原。

## 3. registry fresh — host 形态

- 隔离环境：全新 `DSH_HOME=...\home-pub-080-host`、fresh pnpm store；`plugin --profile web add @lmzhen/dsh-evolution-host@0.80.0 --save-exact` → **exit 0**；profile deps 仅 host@0.80.0；installed runtime 0.80.0；`--dump-config` **8 个家族行**（runtime、memory、skills、review、evolution-approval、curator、merge、maintenance；0 bare root）。
- 启动（3198）：token 页 HTTP 200（需认证；未认证 401）；认证后的页面不含「能力进化」/工作台（host 不加载客户端）；`/evolution doctor` 可执行（`pub-host-doctor.log`）。未宣称 host-only 深度任务可用（见 `IMPLEMENTATION-EVIDENCE.md` host-only 限制）。

## 4. 发布后仍未验/已知边界

- 旧功能 0.4 全链路未全跑：aux 自动复核实际运行/notice/wake、TTL 过期、更多审批/白名单组合、完整旧 1.0 `home.db` 迁移 plan/stage/switch/rollback（本机无 fixture）、desktop 未跑；真实模型预注册 A/B 未做；整套降级回退未实测。补充测试已覆盖 memory 写入、审批 staging+approve、白名单拦截、chat/PTC 任务、迁移 CLI 错误路径（见 `POSTPUBLISH-SUPPLEMENTARY.md`）。
- host-only 深度任务因 `skills.catalog.enabled=false` 无技能目录，未宣称可用；`terminal_*`/第三方 `cua` 未在任务子代理 deny；standard roster 缺失时任务失败；任务子代理仍可 glob/read 重工作区。
- 平台 0.4 Windows `workspace-write` 沙箱 ACL 在大工作区上的同步传播会阻塞宿主（PTC `run_code` 与直接 `pwsh` 都受影响；见 §2 与补充测试）；任务子代理已固定 standard + 作用域 shell deny fail-closed，但父会话 confined 工具仍触发；需平台侧修复/缩小 workspace/或 `danger-full-access`（降低隔离强度）规避。
- 1.0 workflow 只跑 G01–G08，不签 G09–G12；G11 历史 `evidence/release-evidence.json`（0.71.1）仍 FAIL（既有夹具）；G10/G12 无 receipt。不得把这些写成已签/全绿。
- 候选阶段 655/655 tests（本机设平台 node_modules/source env）；CI 只设 `DSH_EVOLUTION_PLATFORM_SOURCE`，JSON 平台 anchor 可能 skip 1 项（非红）。

## 5. 证据索引

- `evidence/registry-fresh/`：install/list/dump/doctor/params/settings/UI/真实模型/merge approve/host 日志与截图、CI run/gates/dist manifest、`ci-vs-registry-sha256.txt`。
- `evidence/full-tests.log`、`gates-G01-G08.log`、`gates-all-pre-release.log`、`freeze-check.json`、`assets-check.json`、`freeze-rebaseline.json`、`real-model-traces.txt`、`real-model-runs.txt`。
- `IMPLEMENTATION-EVIDENCE.md`（候选实现/偏差/未验）；`docs/developer/verification.md` 与 `docs/developer/release-runbook.md`（发布后状态回填）。
- `UPSTREAM-0.4-TREND-ALIGNMENT.md`（2026-12-28 对照上游 0.4 方向：移除 Workflow/Ralph、去子代理结构化输出、辅助模型/Auto Review 等；记录 0.80 的顺应项与局部逆流/未跟进项）。
