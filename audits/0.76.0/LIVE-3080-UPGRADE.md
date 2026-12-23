# 3080 实时 Web 宿主在线升级记录（平台 rc.2 → rc.4，插件 0.69.1 → 0.76.0）

- 日期：2026-12-23（Asia/Shanghai）
- 目标：按用户指令，把运行在 **127.0.0.1:3080** 的 DSH Web 平台与其上**全部插件**升级到最新版本。
- 结果：**升级成功，3080 已在新平台上运行并通过真实浏览器/API 验收**；原进程 `22488` 已停止，新宿主留在 3080 运行。运行中的 3081、3120、桌面端 53925 在本轮升级期间未重启、未修改。

> **后续更新（2026-12-23 15:04）**：按用户后续指令升级本机 Node 到 `v26.15.1` 后，3080 已用新 Node 重启为 **PID `232160`**（仍在 3080），API 14/14 通过；同时清理了旧测试端口 3081/3120 与旧测试数据。详见 [LOCAL-NODE-UPGRADE-AND-CLEANUP.md](./LOCAL-NODE-UPGRADE-AND-CLEANUP.md)。本文第 1–7 节保留当时（Node v26.4.0 / PID 241544）的原始记录。

## 1. 升级前盘点

通过读取 PID `22488` 进程环境确认其真实 home（不是桌面 home，也不是默认 `D:\dsh-homes\desktop`）：

| 项 | 升级前 |
|---|---|
| 3080 进程 | PID `22488`，启动于 `2026-12-15 16:36:27`，命令 `dsh.cmd --profile web --port 3080 --no-open`（global dsh CLI） |
| 真实 home | `D:\dsh\_lab\audit3\web-registry-0691`（`DSH_HOME`） |
| 平台 | global `@deepseek-ai/dsh@0.3.0-rc.2`（`C:\Users\limengzhen\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh`） |
| 3080 profile | `profiles/web`，bundles：`@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app`、`@lmzhen/dsh-evolution-all` |
| 全部插件 | **仅一个插件 bundle：`@lmzhen/dsh-evolution-all`**；profile 依赖 `^0.69.1`，实装 0.69.1 旧 19 包家族；无其他第三方插件（`cordis.patch.yml` 只有平台 `ui-settings-general`/`ui-cua`/`agent-preset-registry` 配置，无第三方行） |
| 旧数据 | 0 个技能；1 个会话文件 `sessions/--D-dsh--/session-b794d568-7b32-4cea-85a4-ed2f49c3d1d7/session.v4.jsonl.zstd`（4401 B，2026-12-15）；旧 `evolution/{merge,leases,reports}` 遗留文件，无 1.0 `state.db` |
| 其他宿主 | 3081 PID `200936`（home `D:\dsh-homes\web-0711`，插件 0.71.1）、3120 PID `44492`（home `D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-provenance-01`，插件 0.74.0）、桌面端 53925 PID `218516` |

完整升级前快照：[pre-state.json](./evidence/live-3080-upgrade/pre-state.json)。

## 2. 备份（升级前）

备份目录：`D:\dsh\_lab\upgrade-3080-20261223\`（**仅本机 lab，不入库；含 home 凭据与旧平台文件**）

- `home-backup/`：3080 home 全量复制，2609 files / 18,509,082 B
- `global-dsh-0.3.0-rc.2/`：旧 global dsh 包全量复制，43,317 files / 676,729,938 B
- 关键 profile 文件（`package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`、`cordis.patch.yml`）均在 home 备份内
- 升级前 `pre-state.json` 与各步骤日志在 `logs/`（含 token 的宿主日志未复制进仓库；仓库证据为脱敏版）

## 3. 执行步骤

1. **停止旧 3080**：停止精确 PID `22488`；确认 3080 端口释放；其子进程 CUA driver（`110756`）已随父进程退出或按精确 PID 清理；3081/3120/53925 未动。
2. **升级全局平台**：
   `npm install -g '@deepseek-ai/dsh@0.3.0-rc.4' --registry=https://registry.npmjs.org/ --no-audit --no-fund`
   → exit 0（`changed 663 packages in 6m`）；`dsh` / `dsh.cmd` / `dsh.ps1` 更新；`bin.js --version` = `0.3.0-rc.4`，global `package.json` = `0.3.0-rc.4`。
   - npm 产生 `EBADENGINE` 警告：rc.4 声明 `node: ^24.22.3 || >=26.13.1`，当前系统 Node 为 `v26.4.0`（见第 6 节）；安装与运行均成功，但 Node 版本低于官方声明范围。
   - npm 残留 `@deepseek-ai/.dsh-MLt6tUEp` 临时目录（一个被旧宿主锁定的 `koffi.node`，约 1 MB）；不影响新平台加载，未强行删除以免触碰运行中的旧宿主。
3. **升级 3080 全部插件**（仅 `@lmzhen/dsh-evolution-all`）：
   `DSH_HOME=<3080 home> node <global rc.4 bin.js> plugin --profile web add '@lmzhen/dsh-evolution-all@0.76.0' --save-exact --registry=https://registry.npmjs.org/`
   → exit 0（`Packages: +6 -19`；Done 14.3s）。
   - profile 依赖：`"@lmzhen/dsh-evolution-all": "^0.76.0"`（pnpm 保留 `^` 前缀；当前解析并实装 0.76.0）
   - installed：`@lmzhen/dsh-evolution@0.76.0`、`@lmzhen/dsh-evolution-all@0.76.0`；旧 0.69.1 的 19 个包全部移除
   - `pnpm-lock.yaml` 中 `0.69.1` 残留计数 = **0**
   - bundles 保持 `base + web-app + evolution-all`；`cordis.patch.yml` 哈希不变
4. **以新平台启动 3080**：使用新的 global rc.4 `bin.js` + 原 home，`--profile web --port 3080 --no-open`；附 `--import <console-capture-preload>` 仅用于把 token/日志同时落盘到 lab 日志（`logs/host-3080.log`，token 不进入仓库证据）。启动后 `127.0.0.1:3080` 由 PID `241544` LISTEN，stderr 0 字节，无新增 `startup-*.log`。
5. **验证**（见第 4 节）；3080 保持运行，3081/3120/53925 未重启。

## 4. 升级后验证

### 4.1 版本与数据

| 检查 | 结果 |
|---|---|
| global dsh | `0.3.0-rc.4`（`bin.js --version` 与 package.json 一致） |
| 3080 进程 | PID `241544`，启动 `2026-12-23 14:28:13`，监听 `127.0.0.1:3080` |
| 3080 插件 | profile 依赖 `^0.76.0`；实装 `@lmzhen/dsh-evolution@0.76.0` + `@lmzhen/dsh-evolution-all@0.76.0` |
| 新状态 | `evolution/state.db` 由 0.76.0 新建；`evolution/state.db-wal` 活跃；旧 `evolution/{leases,merge,reports}` 保留可见 |
| 迁移 gate | 未触发 `HOME_NOT_MIGRATED`（旧 home 无 1.0 legacy `home.db`/skills/memory 数据）；诊断页「迁移状态：正常，没有待执行的迁移」 |
| 会话保留 | 旧会话 `session.v4.jsonl.zstd` 升级前后 SHA-256 完全一致；无技能/记忆数据丢失（原本 0） |
| 配置保留 | `profiles/web/cordis.patch.yml`、`storages/workspace.json`、旧 `evolution/leases/curator-state.json` 升级前后哈希一致 |
| 凭据 | `.credentials.yaml` 在宿主启动后由平台重写（认证/浏览器会话存储），哈希变化；备份保留，未把凭据内容写入仓库 |

### 4.2 真实浏览器 Workbench（headless Chrome 1440×900，zh-CN）

- 第一次冷启动后立即采集：部分页面仍在「加载中…」、待我确认/合并建议显示「读取失败」；同时直接 API 探针显示全部 14 个 query 均 `ok: true`（6–30ms）。判断为宿主刚启动时服务尚未就绪的瞬时状态；**未在此时下结论**。
- 服务稳定后（同宿主、同口径）重新采集：**10/10 Workbench 页面**加载成功 — 总览、技能库、记忆、复核、待我确认、合并建议、自动整理、维护、健康检查、诊断与参数；`loading=0`、`failed=false`；runtime exceptions **0**、console errors **0**；`/api/evolution/v1/query` **12/12 为 200**。
- 页面数据：总览为 0 技能空状态（技能 0、记忆条目 0、待我确认 0、合并待批 0、复核发现 0、健康提醒 0）；技能库 0 个技能；待我确认无待处理；合并建议无建议；健康检查「扫描完成 · 还没有技能可检查」；诊断与参数 **通过 5 / 警告 0 / 失败 0 / 未知 1**（平台版本类提示），数据读取/功能模块/后台服务正常，本地数据：技能 0 个、事件记录 2 条，迁移状态正常。
- 最终再次直接 API 探针：`overview`、`history.skills`、`memory.view`×2、`review.view`、`curator.view`、`maintenance.view`、`skillHealth.rows`、`approval.pending`、`merge.view`、`merge.history`、`diagnostics.view`、`doctor.view`、`params.view` **14/14 全部 ok**（3–235ms）。
- 截图与抓取报告：[evidence/live-3080-upgrade](./evidence/live-3080-upgrade/)；API 探针日志 [api-probe-cold.log](./evidence/live-3080-upgrade/api-probe-cold.log) / [api-probe-final.log](./evidence/live-3080-upgrade/api-probe-final.log)。

## 5. 当前运行状态与回滚

- **3080 保持运行**：PID `241544`，监听 3080；`3081 → 200936`、`3120 → 44492`、`53925 → 218516` 均未变。
- **回滚方案（未执行）**：停止 PID `241544` → 将 `D:\dsh\_lab\upgrade-3080-20261223\global-dsh-0.3.0-rc.2\` 恢复到 global npm 的 `@deepseek-ai/dsh` 目录 → 将 `home-backup\` 恢复到 `D:\dsh\_lab\audit3\web-registry-0691` → 用 rc.2 的 `bin.js` 重新启动 3080。备份与 `pre-state.json` 保留。
- **共享 global CLI 提示**：3081（`web-0711`，插件 0.71.1）与 3120（`home-provenance-01`，插件 0.74.0）当前运行进程仍是已加载的 rc.2 代码，不受影响；但 global `dsh` 已是 rc.4，**它们下次重启会使用 rc.4**。其中 3081 的 0.71.1 早于 0.73.0 的 rc.4 适配，重启前建议先升级；3120 的 0.74.0 是否兼容 rc.4 未在本轮验证。本轮未触碰这两个宿主。

## 6. 注意事项 / 未声称

1. **Node 引擎不匹配**：系统 `C:\Program Files\nodejs\node.exe` 为 `v26.4.0`，rc.4 声明 `^24.22.3 || >=26.13.1`；npm 安装时给出 `EBADENGINE`。3080 在 v26.4.0 上实际启动并完成 10 页验收与 14 个 API 探针，但属于官方声明范围之外的 Node 版本；建议把系统 Node 升到 26.13.1（或 24.22.3+）后再长期运行，本轮未擅自升级系统 Node（会影响机器上所有 Node 应用与 3081/3120/桌面端）。
2. **3080 是旧 0.69 registry 测试 home**：旧 home 没有 1.0 技能/记忆数据可迁移；0.76.0 新建了空 `state.db`，旧 `evolution/{merge,leases,reports}` 文件原地保留但不会作为 1.0 状态加载。若用户期望保留旧 0.69 merge/lease 历史语义，需要另行离线迁移，不在本轮范围。
3. 未做真实模型对话/实际技能写入验收（该 home 当前为空库；平台与插件已加载并由 HTTP/UI 验证）；未重启/升级 3081、3120、桌面端；未升级系统 Node。
4. 3080 启动命令包含 lab 的 console-capture preload（只做 console 落盘，不改变业务行为）；token 日志留在 `D:\dsh\_lab\upgrade-3080-20261223\logs\host-3080.log`，不进入仓库。

## 7. 证据清单

- [evidence/live-3080-upgrade](./evidence/live-3080-upgrade/)：`pre-state.json`、`post-state.json`、`global-dsh-install.log`、`profile-plugin-add.log`、`api-probe-cold.log`、`api-probe-final.log`、`browser-accept-rerun.log`、`capture.json`、`host-redacted.log`、10 页截图（`01-总览.png` … `10-诊断与参数.png`）。
- 备份（仅本机 lab，含凭据，不入库）：`D:\dsh\_lab\upgrade-3080-20261223\`。
