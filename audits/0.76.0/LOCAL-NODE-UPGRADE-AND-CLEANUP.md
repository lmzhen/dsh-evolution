# 本机 Node 升级、旧测试端口清理与存储整理（2026-12-23）

- 请求：升级本机 Node 版本；删除测试端口里老的、没用的宿主；清理存储空间；3080 继续运行。
- 结果：**默认 `node` 已升级到 `v26.15.1`**（用户态、无需管理员，PATH 优先）；**3080 已在 Node v26.15.1 + DSH rc.4 + evolution 0.76.0 上重启并通过 API/UI 验证**；旧测试宿主 3081/3120 与一批孤儿测试进程已停止，旧测试 home / Chrome profile / 旧 lab 构建目录已清理，**D: 可用空间约 52.16 GB → 62.66 GB（约 +10.5 GB）**。

## 1. Node 升级（v26.4.0 → v26.15.1）

### 1.1 限制与选型

- 当前 Windows 用户 `laptop-jej9o92f\limengzhen` 不是提升态管理员；`C:\Program Files\nodejs` 仅 `Authenticated Users` 读执行；Windows `sudo` 已禁用。因此无法无交互替换 `C:\Program Files\nodejs`。
- 采用**官方 Node 用户态安装**（不改系统目录、无需 UAC/管理员）：
  - 官方最新稳定/LTS：`v26.15.1`（2026-12-17，Lithium；未选 `v27.0.0-alpha`）。
  - 下载 `node-v26.15.1-win-x64.zip` 至 `D:\dsh\_lab\node-v26.15.1\`，SHA-256 与官方 `SHASUMS256.txt` 一致：`d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e`。
  - 解压到 `D:\nodejs\node-v26.15.1-win-x64\`（`node.exe` sha256 `b1ace379...`，100,523,336 B）。
- 暴露方式：`D:\nodejs\node_global\node_modules` 已在**机器 PATH 中排在 `C:\Program Files\nodejs` 之前**（用户态可写，原本存放旧 npm 全局包）：
  - `node.exe`：指向新 Node 的硬链接（不重复占空间）；
  - `npm.cmd` / `npm.ps1` / `npx.cmd` / `npx.ps1`：调用新 Node + **保留现有 npm 12.0.2 CLI**（`C:\Users\limengzhen\AppData\Roaming\npm\node_modules\npm\bin\`）；`npm config get prefix` 仍为 `C:\Users\limengzhen\AppData\Roaming\npm`，全局包行为不变。
- 验证（全新 cmd / 全新 pwsh）：
  - `node --version` → **v26.15.1**；`where node` 第一项 `D:\nodejs\node_global\node_modules\node.exe`（第二项仍是旧 `C:\Program Files\nodejs\node.exe`）；
  - `npm --version` → 12.0.2；`npm config get prefix` → `C:\Users\limengzhen\AppData\Roaming\npm`；`npx --version` → 12.0.2；`dsh --version` → `0.3.0-rc.4`。
  - 新 Node 满足 rc.4 `engines`（`^24.22.3 || >=26.13.1`），安装时不再属于声明外版本。

### 1.2 3080 在升级后的 Node 上重启

- 停止 3080 原 PID `241544`（Node v26.4.0）；用 `D:\nodejs\node-v26.15.1-win-x64\node.exe` + global dsh rc.4 + 原 home 启动，**新 PID `232160`**（`2026-12-23 15:04:03`），端口 `3080` LISTEN；stderr 0 字节。
- 新进程 API 探针：`overview`、`history.skills`、`memory.view`×2、`review.view`、`curator.view`、`maintenance.view`、`skillHealth.rows`、`approval.pending`、`merge.view`、`merge.history`、`diagnostics.view`、`doctor.view`、`params.view` **14/14 全部 `ok`**（3–299ms）。
- 真实浏览器（headless Chrome 1440×900，zh-CN）：首次采集时正在清理磁盘（I/O 负载高），出现短暂 “重新连接中...”/加载中；重试后 **loading=0、failed=false、runtime exceptions=0、console errors=0**，截图为总览空库正常态与诊断页；`overview`/诊断页真实渲染。记录见 [node2615 证据](./evidence/live-3080-upgrade/node2615/)。
- 3080 当前仍运行：PID `232160`，`127.0.0.1:3080`。

### 1.3 限制/未声称

- **`C:\Program Files\nodejs\node.exe` 仍是旧 v26.4.0**（未替换；无管理员权限）。对所有新开的 cmd / PowerShell / `dsh` / npm 调用，`node` 已优先解析为 v26.15.1；只有硬编码 `C:\Program Files\nodejs\node.exe` 的程序仍用旧版。若要让系统路径本身也替换，需要用户批准 UAC/管理员执行官方 MSI（未做）。
- 旧全局 npm 包与配置未迁移位置；`npm`/`npx` 仍用原有 npm 12.0.2 与全局前缀。

## 2. 旧测试端口与孤儿测试进程

| 目标 | 处理 |
|---|---|
| 3081（PID `200936`，home `D:\dsh-homes\web-0711`，插件 0.71.1） | 停止；端口释放；旧 home 已删除 |
| 3120（PID `44492`，home `…\r96-rc4-build\home-provenance-01`，插件 0.74.0） | 停止；端口释放；旧 home 已删除 |
| 3119 | 本就空闲 |
| 孤儿测试进程 `202156`（mock LLM）、`207168`、`205816`、`207304`、`208776`（12-19/20 起遗留的 `node --test` 及子进程） | 按精确 PID 停止，无残留 |
| 3080（PID `232160`） | **保留运行**（新 Node + rc.4 + 0.76.0） |
| `12306-mcp` 相关进程 | 父进程仍存活，非本轮测试端口，保留未动 |
| 桌面端/桌面 home | 未由本轮脚本停止或修改；桌面进程仍在（最终探测 53925 当前未监听，不予归因） |

## 3. 存储清理

- 可用空间：**D: 52.16 GB → 62.66 GB（约 +10.5 GB）**；C: 13.75 GB → 13.69 GB（基本持平，Node 用户态安装新增约 100 MB，zip 与临时 Chrome profile 已删除）。
- 已删除：
  - **旧测试 home**：`D:\dsh-homes` 下除 `desktop` 外全部旧测试 home（`lab-030/067/067b/067c/g6`、`registry-067`、`web-0711`、`web-0711-host`、`web-clean-069`、`web `）；
  - **r96 旧测试产物**：全部 `chrome-*` 浏览器 profile（约 1.4 GB）、`edge-cua-075`、全部 `home-*` 测试 home、`tmp`、`captures-*`、`cua-075`、`final-*`、`fresh-public-*`、`node26`（~191 MB）、`pnpm-store-074`、`npm-cache`、`web-acceptance-074`、`acceptance-075` 等；
  - **旧 lab 构建/实验目录**：`D:\dsh\_lab\evolution-1.0` 下约 94 个旧目录（`r10`–`r95`、`g*`、旧 audit/实验/快照目录）。
- 保留：
  - `D:\dsh-homes\desktop`（活动桌面 home）、`D:\dsh\_lab\audit3\web-registry-0691`（3080 的 home）；
  - `D:\dsh\_lab\evolution-1.0\r96-rc4-build`（含 `upstream-rc4`、`ci-*`、`dsh-ops-ref`；当前发布构建环境）；
  - `D:\dsh\_lab\evolution-1.0\frozen-0.70.1`（git worktree 注册）；
  - `D:\dsh\_lab\upgrade-3080-20261223`（3080 回滚备份 18.5 MB home + 676.7 MB global rc.2 + 日志；含凭据，不入库）。
- **已知遗留**：`D:\dsh\_lab\evolution-1.0\review-g1a` 是一个 186 层、路径长度 >2500 字符的病态嵌套 `node_modules` 目录；`fs.rmSync`、extended-path `rmdir`、robocopy 空镜像等尝试均长时间卡住，已停止删除尝试并保留该目录，避免无界后台 I/O 与误删。其余旧目录已清理完。
- 证据：[cleanup-summary.json](./evidence/live-3080-upgrade/cleanup-summary.json)、[node-upgrade-manifest.json](./evidence/live-3080-upgrade/node2615/node-upgrade-manifest.json)、`D:\dsh\_lab\upgrade-3080-20261223\logs\cleanup.log`（清理过程日志）；旧 `cleanup-manifest.json` 是一次中途中断前的旧版本，以 summary 为准。

## 4. 当前运行清单

- `3080` → PID `232160`（`D:\nodejs\node-v26.15.1-win-x64\node.exe`，DSH rc.4，evolution 0.76.0；保持运行）
- `3081` / `3119` / `3120` → 空闲
- 默认 `node` → v26.15.1；`npm` → 12.0.2（prefix 不变）；`dsh` → 0.3.0-rc.4
- 文档/证据提交见 git 历史；`v0.76.0` tag 未移动。
