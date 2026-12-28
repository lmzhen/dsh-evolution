# 0.80.0 发布后补充真机测试（chat / PTC / 关键事项）

- 日期：2026-12-28 下午（local）。对象：**已发布到 npm `next` 的 0.80.0**（公共 registry 全新安装；`home-pub-080-verify`，DSH `0.4.0-rc.1` CLI，fresh pnpm store）。证据：`evidence/supplementary/`。
- 目标：确认 chat 模式不自动审查的预期；排查 PTC 模式宿主卡死；补测关键发布事项。未改 tag（仍指 `db164f7b9`）；本文件与文档为 post-tag 提交。

## 1. 结论摘要

| 项 | 结果 |
|---|---|
| chat 父会话 deep / nominate | **成功**（10.1s / 7.6s）；chat 父会话普通 prompt “OK” 正常 |
| chat 父会话自动审查 | **无 `review.state` 条目**（sessionScoped 探针不审计 chat 父会话）→ 符合“chat 不应自动审查”预期；其任务子代理（standard）被审计（Issue 38 修复生效，`lastTurn:1`、计数增长） |
| PTC 父会话 deep / nominate | **成功**（4.4s / 18.7s）；PTC 父会话普通 prompt “OK” 正常；PTC 父会话也无 `review.state`（PTC 仅暴露 `run_code`，探针不命中家族工具） |
| PTC 主 Agent 调工具（`run_code`） | 在默认 **workspace-write + 大工作区**下 **卡死宿主**（`run_code` 调 `tools.pwsh` 或 `tools.skill` 都卡；tool/call 后无 `tool/ptc-dispatch-start`，HTTP 超时，CPU 持续上升） |
| 根因 | **不是 PTC 语言/嵌套工具/插件 bug**：是 **Windows `workspace-write` 沙箱的 ACL 授权在大工作区树上同步传播**阻塞宿主；PTC worker 启动与直接 `pwsh` 都走同一个 `sandbox.confine` → `materializeAclGrant` → `grant.add(workspaceRoot)`。同一工作区换 **danger-full-access** 或换 **小工作区** 后 PTC `run_code` 与直接 `pwsh` 都在 6–12s 内成功（见 §2） |
| memory 工具写入 | 成功（`MEMORY.md` 出现 XRAY-8031；`review.state` `lastTurn:1`） |
| 审批 staging + approve | 成功：开启 `evolution-approval.enabled` 后 memory 写入落 `prop_f6d0bc08afa94a98`（pending，文件未变）；`/evolution approve` 后应用到 `MEMORY.md`（YANKEE-9022）；pending 清空；设置已还原 |
| 白名单模式 | 成功：`modelWhitelistMode=true` + `[deepseek-official/deepseek-v4-pro]` 后 `review.view.whitelist state=on,count=1`；实际路由（deepseek-flash）memory 写入被拒，文件未变；设置已还原 |
| 迁移 CLI | 安装包内 `lib/migrate.js` / `evolve-migrate` 可运行；`--help` → typed `INVALID_INPUT` exit 1；`plan --source <missing>` → `MIGRATION_SOURCE_INVALID` exit 1。完整旧 home fixture 的 plan/stage/switch/rollback 本机无可用 fixture，未重跑 |
| 其他 | host-only registry fresh 安装/启动/8 行/无工作台已在 `RELEASE-EVIDENCE.md`；10 页 UI/真实模型三任务已在 `RELEASE-EVIDENCE.md` |

## 2. PTC 卡死定位（重点）

### 2.1 复现（workspace-write，大工作区）

- 环境：发布版 0.80.0，默认权限 `workspace-write` + `approval: ask`（`sandbox/mode {"mode":"workspace-write"}`、`approval/policy {"policy":"ask"}`），会话 cwd `D:\dsh\_lab\evolution-1.0`（含 overlay-040、pnpm store、Chrome profile 等大量文件）。
- 给 PTC 会话发 prompt，要求它用工具；模型第一步发出 `run_code`：
  - `run_code({code:'const r = await tools.pwsh({... Get-ChildItem ...})'})` → tool/call 后无任何结果；约 2s 内 HTTP 开始超时；进程 CPU 持续飙升（约 250s/70s+），只能停止宿主（日志 `verify-ptc-prompt.log`、会话 `session-a2a1d49b…`）。
  - 换一个**非 shell** 的 `run_code({code:'inspect(await tools.skill({ name: "alpha-verify" }))'})` → **同样卡死**（`verify-ptc-skill-nested.log`、会话 `session-8610df95…`）。事后 session log 只有 `tool/call run_code`，**没有 `tool/ptc-dispatch-start`/`tool/result`**，说明卡在 PTC worker 启动/环境准备阶段，不是 nested tool 调用本身。
- 对照：同一 host、同一大工作区、standard 父会话直接调 `pwsh`（prompt 要求列目录）→ 同样卡死（`verify-standard-pwsh-workspacewrite.log`，tool/call pwsh 后无结果、HTTP 超时、CPU 上升）。所以 PTC 不是唯一触发面，直接 confined shell 也一样。

### 2.2 隔离验证

- **小工作区 + workspace-write**：把会话 cwd 换到 `D:\dsh\_lab\evolution-1.0\release-080\verify-small-ws`（仅 2 个文件）：
  - PTC `run_code → tools.pwsh(Get-ChildItem ...)`：**12s 完成**，列出 alpha.txt/beta.txt，host 健康，回复说明 “sandbox noted file-enforcement is partial on this host”（`verify-ptc-pwsh-smallws.log`）。
  - standard 直接 `pwsh`：**8s 完成**，列出两个文件（`verify-standard-pwsh-smallws.log`）。
- **大工作区 + danger-full-access**（`--patch` 设 `permission.defaultPreset: danger-full-access`；`verify-fullaccess-dump.log`）：
  - PTC `run_code → tools.skill({name:'alpha-verify'})`：**6s 完成**，返回 `alpha-verify`，host 健康（`verify-ptc-skill-fullaccess.log`）。
  - PTC `run_code → tools.pwsh(Get-ChildItem ...)`：**6s 完成**，列出文件，host 健康（`verify-ptc-pwsh-fullaccess.log`）。
- 结论：PTC 的 TypeScript 程序、`tools.skill`、`tools.pwsh` 嵌套绑定本身都正常；卡死只在 **Windows `workspace-write` 沙箱限制 + 大工作区树** 组合下出现。

### 2.3 无插件洁净环境复现（平台功能域归属验证）

- 2026-12-28 16:3x 另起全新 `DSH_HOME=...\home-no-plugin`（profile `dependencies: {}`，`bundles` 只有 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`，未安装 `@lmzhen/*` 任何包），用同一 DSH 0.4.0-rc.1 CLI 启动 Web 宿主（3201），默认权限 `workspace-write`。
- 新建 **PTC** 会话，cwd 为大工作区 `D:\dsh\_lab\evolution-1.0`，发送要求 `run_code → tools.pwsh(Get-ChildItem ...)` 的 prompt：`tool/call run_code` 后立即卡死，2s 内 HTTP `TimeoutError`，进程 CPU 上升（`no-plugin-ptc-pwsh.log`、`no-plugin-host-3201.err.log`）。
- 结论：**不安装本插件、全新 profile 下同样复现**；触发链只用平台 PTC preset、平台 PTC worker 与平台 Windows 沙箱 ACL，不需要任何 `@lmzhen/dsh-evolution` 代码/配置/数据。该卡死属于上游平台功能域；插件只是可能在其上叠加 `run_code` 子代理/唤醒父会话等触发方式（已由 standard 子代理与 deny 隔离）。

### 2.4 平台源码依据（0.4.0-rc.1）

- `packages/sandbox/sandbox-local/src/index.ts`：`windowsAclRunnerArgv()` 在 workspace-write 且带 sessionId 时调用 `materializeAclGrant(sessionId, workspaceRoot)`；其内 `grant.add(workspaceRoot, true)`。
- `packages/sandbox/sandbox-windows-acl/src/acl.ts`（约 L341 注释）明确写到：`SetNamedSecurityInfoW apply ... would otherwise re-propagate the identical descriptor across the whole tree (eager inheritance; minutes on large workspaces)`。
- `packages/ptc-runtime/ptc-runtime-node/src/worker.ts:320-326`：PTC worker 启动前 `this.confined = policy.mode === 'danger-full-access' ? undefined : await this.ctx.sandbox.confine(argv, ...)`，即 workspace-write 下 PTC 调用 `run_code` 也会先执行同一 ACL 授权。
- 因此在大工作区上，`sandbox.confine` 同步执行 Windows ACL 传播、阻塞事件循环数分钟（表现为宿主卡死、HTTP 超时、CPU 升高）；PTC `run_code` 在 worker 启动前就停住，直接 `pwsh` 在 ACL 准备阶段停住；`danger-full-access` 完全跳过 confine，工作区小则 ACL 传播很快。
- 归属：**平台层 `sandbox-local`/`sandbox-windows-acl` 在 Windows 大工作区的行为**，不是本插件代码；插件侧任务子代理已固定 `standard` + 作用域 deny `pwsh/bash/terminal`，所以 `/evolution review --deep`、`curator nominate`、`merge pair` 的**任务子代理**不会触发（在 PTC/chat/standard 父会话下都成功）；但**父会话主 Agent**（standard 或 PTC）调用 confined 工具仍会触发平台的该问题。缓解需平台侧修（避免整树 eager ACL 传播/缩小 workspace 根）或用户避免大工作区 + workspace-write 下使用 PTC/shell（改小工作区或 `danger-full-access`，后者降低文件隔离强度），插件无法替平台修。

## 3. chat 不自动审查 / PTC 父会话审计状态

- `review.state` 键映射（`verify-review-runs.txt`）：
  - chat 父会话 `session-702b7058…`（deep）、`session-0143b26b…`（nominate）、`session-3e9f9c5a…`（prompt）**均无 `review.state`**；review.state 中对应条目 `a6c6f971…`、`4b8a5cbe…` 是它们的**任务子代理**（`runs.child_session_id` 对应），状态为 `lastTurn:1`、`turnsSinceMemory:2/turnsSinceSkill:1`、`completionToolCalls:2`（Issue 38 修复在发布版仍生效）。
  - PTC 父会话 `session-47617b45…`、`session-20cdba04…`、`session-2e23744d…` 等也**无 `review.state`**；其任务子代理 `0f99985d…`、`b2430e33…` 有 `review.state`（`lastTurn:1`，后者 8 次工具调用/`turnsSinceMemory:8`）。
  - standard 父会话 `session-d7d592b2…`（纯 OK prompt）有 `review.state`：`turnsSinceMemory:1,turnsSinceSkill:1,lastTurn:1,completionToolCalls:0`；`session-db82d349…`（memory tool）`completionToolCalls:1`；`session-67bbaab1…`（pwsh smallws）`completionToolCalls:1` → standard 父会话会被审计并推进（Issue 38 修复后 cadence 正常）。
- 说明：chat 预设隐藏家族工具，`sessionScoped` 探针不审计 chat 父会话（符合预期）；PTC 父会话当前也未被审计（PTC 只暴露 `run_code`，探针不命中家族工具）。任务子代理固定 standard 后作为独立子会话被审计，这是 Issue 38 场景的工作路径。

## 4. 其他关键事项（发布版 0.80.0）

- **memory 工具**：standard prompt 调 `memory({target:'memory',action:'add',facts:'Published 0.80.0 verification token XRAY-8031.'})` → 成功；`home-pub-080-verify/memories/MEMORY.md` 写入该行；`review.state` `completionToolCalls:1`。
- **写入审批**：`settings/mutate` `evolution-approval.enabled=true`（revision 0→1）；memory add `Approval staged token YANKEE-9022.` → 模型回复 pending，`MEMORY.md` 仍只有 XRAY-8031；`/evolution pending --detail` 显示 `prop_f6d0bc08afa94a98 memory.write pending ops=1`；`/evolution approve prop_f6d0bc08afa94a98` → `已批准并应用`，`MEMORY.md` 出现 `§` 分隔的 YANKEE-9022；pending 为空。随后 `enabled=false` 还原（revision 2）。
- **白名单模式**：`settings/mutate` `review` set `modelWhitelistMode=true`、`modelWhitelist=[{provider:'deepseek-official',model:'deepseek-v4-pro'}]`；`review.view.whitelist`：`state:'on',count:1,models:[deepseek-v4-pro],catalog:[deepseek-flash,deepseek-v4-pro]`；standard prompt 用实际路由 deepseek-flash 调 memory add `Whitelist blocked token ZULU-4410.` → 模型回复被拒（whitelist），`MEMORY.md` 未新增；该父会话无 `review.state`（投递被白名单拦）；还原 `modelWhitelistMode=false`、`modelWhitelist=[]`（revision 1→2）。
- **迁移 CLI**：`node .../@lmzhen/dsh-evolution/lib/migrate.js --help` → `{"ok":false,"error":{"code":"INVALID_INPUT","params":{"field":"command","value":"--help"}}}` exit 1；`plan --source <missing>` → `MIGRATION_SOURCE_INVALID`（含 `home.db` ENOENT）exit 1；bin `evolve-migrate`/`.cmd`/`.ps1` 存在。未做旧 home fixture 的完整迁移演练。
- **PTC/chat/standard 任务命令**：PTC deep 4.4s / nominate 18.7s；chat deep 10.1s / nominate 7.6s；均成功，无 shell 调用，host 正常；与 `RELEASE-EVIDENCE.md` 中 standard deep/nominate/merge pair 一起构成三父预设验证。

## 5. 未验/边界

- 本轮补充未做：旧功能 0.4 全链路（真实 auto aux review 运行/notice/wake、TTL 过期、更多审批/白名单组合）、完整旧 1.0 `home.db` 迁移 plan/stage/switch/rollback（本机无 fixture）、真实模型预注册 A/B、整套降级回退、desktop、host-only 深度任务。
- PTC 主 Agent 工具卡死仅定位于平台沙箱 ACL 路径（大工作区 + workspace-write）；未做平台侧修复；用户可在小工作区或 `danger-full-access` 下使用 PTC/shell（注意权限风险），或等待平台修复。
- 审查状态只验证到 `review.state` 的 cadence 推进/`pendingDebt`（Issue 38 面）；未等待实际 aux 审查运行完成（此前候选已观察到 `pendingDebt`）。
- 设置修改均已还原到默认；验证 host（3199）与相关 Chrome 已停止；本地验证 home `home-pub-080-verify` 保留。

## 6. 证据索引

`evidence/supplementary/`：`verify-chat-*.log`、`verify-ptc-*.log`（含 `verify-ptc-prompt.log` 卡死、`verify-ptc-skill-nested.log` 卡死、`verify-ptc-skill-fullaccess.log`、`verify-ptc-pwsh-fullaccess.log`、`verify-ptc-pwsh-smallws.log`）、`verify-standard-*.log`（plain/memory/approval/whitelist/pwsh 卡死与 smallws 成功）、`verify-approval-*`、`verify-whitelist-block.log`、`verify-migrate-*`、`verify-host*.log`、`verify-fullaccess-dump.log`、`full-access.patch.yml`、`verify-review-runs.txt`。

## 7. 上游反馈渠道核实（2026-12-28，未发帖）

- 上游仓库：`https://github.com/deepseek-ai/deepseek-harness`（npm `@deepseek-ai/dsh` 的 `repository.url` 指向它；`bugs.url` 虽写 `.../issues`，但实测 GitHub `hasIssuesEnabled=false`，不能直接开 Issue）。
- 开启的是 **GitHub Discussions**：`hasDiscussionsEnabled=true`，`totalCount=16518`，分类为 Announcements、General、Ideas、Polls、Q&A、Show Your Plugins!（无专用 Bug 分类）。
- `CONTRIBUTING.md` / `README.md` 的官方口径：通过 GitHub Discussions 提交问题/bug 反馈，或加入 Discord 社区；目前不接受外部 PR，小团队可能无法逐条回复。
- 仓库仍保留 `.github/ISSUE_TEMPLATE/bug.md` 等模板（`blank_issues_enabled: false`），但属内部/历史模板，外部无法通过 Issues 提交。
- 用户要求先不发 issue；本轮未在上游发帖或提交任何内容。
