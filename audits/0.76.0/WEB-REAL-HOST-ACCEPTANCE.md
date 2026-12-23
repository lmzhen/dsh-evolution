# 0.76.0 Web 端真机安装验收

- 日期：2026-12-23（Asia/Shanghai）
- 目标：验证已发布到公共 npm 的 **0.76.0** 在真实 DSH `0.3.0-rc.4` Web 宿主上完成「真实 web profile 升级安装 → 宿主启动 → 真实浏览器渲染种子技能库 → 全部 Workbench 页面可用」。
- 方式：**隔离克隆**真实 0.75.0 seeded web home，升级安装 0.76.0；不触碰运行中的 3080 / 3081 / 3120 host、桌面端 53925、默认 `D:\dsh-homes\desktop`。验收后用精确 PID 停止测试宿主，3126 已释放。

## 1. 环境与边界

| 项 | 值 |
|---|---|
| CLI | `D:\dsh\_lab\dsh-compat-rc4\inst4\node_modules\@deepseek-ai\dsh\lib\bin.js`（实测 `0.3.0-rc.4`） |
| 源 home（只读克隆） | `D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-provenance-075`（0.75.0；2 技能；该 home 当时被 3120 使用，因此用 SQLite `VACUUM INTO` 做一致快照克隆，未修改源 home） |
| 验收 home | `D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-web-076-accept`（先恢复为干净的 0.75.0 基线再升级） |
| 宿主端口 | 隔离 `127.0.0.1:3126`；验收后已停止，端口确认 free |
| 浏览器 | 系统 Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe`，headless=new，1440×900，CDP 9337（driver-owned，无用户窗口干扰） |
| 种子数据 | 技能 2：`prov-round-demo`（8 版本）、`r20-demo`；另含审批/复核/记忆等既有状态 |

**没有做/未声称**：没有登录账号或添加 API Key；headless 页面显示过 “Get started / Sign in to your DeepSeek account or add an API Key” 弹窗，已关闭用于页面验收；**未做真实模型对话 turn、未做 dsh-ops 真机工具调用、未改默认/运行中 host**。

## 2. 安装（真实 web profile 升级）

1. 一致克隆 `evolution/state.db`（Node `node:sqlite` `VACUUM INTO`）+ 技能文件/凭据/配置；清空旧 `logs/`、`sessions/` 以便验收信号干净。
2. 克隆的 `profiles/web/node_modules` 带源 home 的 pnpm 虚拟存储指向；在**克隆内**删除 `node_modules/.plugin-manager/pnpm-lock.yaml` 后按公共 npm 重装 0.75.0 基线：
   `pnpm --dir <home>/profiles/web install --force --registry=https://registry.npmjs.org/` → 成功，`@lmzhen/dsh-evolution@0.75.0`、`@lmzhen/dsh-evolution-all@0.75.0`（这是克隆隔离处理，不是产品缺陷）。
3. 真实升级命令：
   `DSH_HOME=<home> node <rc4-cli> plugin --profile web add '@lmzhen/dsh-evolution-all@0.76.0' --save-exact --registry=https://registry.npmjs.org/`
   → exit 0（Packages +2；added 2；log 见 [upgrade-install.log](./evidence/web-real-host/upgrade-install.log)）。
4. 安装后核对：
   - `profiles/web/package.json` 依赖仅为 `"@lmzhen/dsh-evolution-all": "0.76.0"`（registry 语义版本，非 `file:`）
   - installed：`@lmzhen/dsh-evolution@0.76.0`、`@lmzhen/dsh-evolution-all@0.76.0`
   - `--profile web --dump-config` → exit 0，1512 行，配置展开完整（[dump-config.log](./evidence/web-real-host/dump-config.log)）

## 3. 真实宿主启动

- 以 rc.4 CLI 启动：`node --import <console-capture-preload> <rc4-cli> --profile web --port 3126 --no-open`；`DSH_HOME=<home>`；`NODE_EXTRA_CA_CERTS` 指向现有 CA。
- 启动约 45 秒后 `127.0.0.1:3126` `LISTEN`，owner PID `235216`；捕获到 `dsh web: http://127.0.0.1:3126/?token=...`（token 不落证据库；[host-redacted.log](./evidence/web-real-host/host-redacted.log)）。
- `<home>/logs/` 无新增 `startup-*.log`；日志无报错（非 token 行为空）；`--dump-config` 成功。
- 种子库经升级后自动迁移/读取正常：页面显示 `2` 个技能与既有版本/审批/健康数据，说明 **0.75.0 → 0.76.0 web profile 升级安装路径可用**。

## 4. 真实浏览器 Workbench 验收

导航路径：token URL → 关闭引导弹窗 → 侧边栏 `Capability evolution` → 依次点击 10 个 Workbench 页面；每页等待加载态消失后读 `main.innerText` 并截图（[capture.json](./evidence/web-real-host/capture.json)）。

| 页面（截图文件名） | 页面实际标题 | loading / failed | 关键读数 |
|---|---|---|---|
| 总览 `01-总览.png` | Overview | 0 / false | 需关注条：Approval 1、Review findings 3、Health warnings 1；卡片：Skills 2、Memory entries 5、Approval 1、Merge 0、Review findings 3、Health warnings 1；Recently updated 两技能可见 |
| 技能库 `02-技能库.png` | Skills | 0 / false | All 2 / Needs attention 0 / Pinned 0 / Archived 0；`prov-round-demo` 详情：8 版本、正文/Support files 区、v68 Current 等历史渲染正常 |
| 记忆 `03-记忆.png` | Memory | 0 / false | 长期记忆与用户画像页正常渲染 |
| 复核 `04-复核.png` | Review | 0 / false | 自动复核发现页正常渲染 |
| 待我确认 `05-待我确认.png` | Approval | 0 / false | 待确认条 1（Archive skill r20-demo，Waiting for your decision）；expired 条 1（4 operations） |
| 合并建议 `06-合并建议.png` | Merge | 0 / false | 合并队列页正常渲染 |
| 自动整理 `07-自动整理.png` | Automatic tidy-up | 0 / false | 整理计划/生命周期页正常渲染 |
| 维护 `08-维护.png` | Maintenance | 0 / false | 维护报告入口与健康信号区正常渲染 |
| 健康检查 `09-健康检查.png` | Health | 0 / false | Scan complete；2 All / 1 OK / 1 Needs attention / 0 Unreadable；`r20-demo` 仅 Description length 告警，`prov-round-demo` OK；13 signals 明细可见 |
| 诊断与参数 `10-诊断与参数.png` | Diagnostics & params | 0 / false | Runtime checks：Feature modules OK（12 modules；workbench UI available）、Quick commands OK、Data reads OK、Background services OK（9 available; 1 disabled: Skill health）、Issue log OK（No open issue records）；Pass 5 / Needs attention 0 / Error 0 / Unknown 1（仅平台版本/锁状态类 informational）；Home data：Skills 2、event records 231 |

- 浏览器运行期：**Runtime exceptions 0、console error 0**；`/api/evolution/v1/query` 响应 **14/14 均为 200**（[capture.json](./evidence/web-real-host/capture.json)）。
- 页面真实加载完成（无 `Loading...` / 读取失败）；截图 01–10 均为独立页面；种子技能与历史版本在真实宿主真实浏览器中可见。
- UI 语言为 **English**（`capture.json.lang="en"`；Chrome 以 zh-CN 启动但应用沿用该 home/en 设置）；上述中文文件名仅为证据归档编号。

## 5. 清理与未触碰项

- 验收结束：`job_kill` 后按精确 PID `235216` 停止 3126 测试宿主；再次探测 `127.0.0.1:3126` 无监听。
- 运行中 host 未变：`3080 → PID 22488`、`3081 → PID 200936`、`3120 → PID 44492`、桌面端 `53925 → PID 218516`；未重启、未修改默认 `D:\dsh-homes\desktop` 或 `home-provenance-075` 源 home。
- 证据目录：[evidence/web-real-host](./evidence/web-real-host/)（截图、capture.json、升级/基线安装日志、dump-config、脱敏宿主日志）。

## 6. 结论

**0.76.0 公共 npm 包在真实 rc.4 Web 宿主上安装（0.75.0 → 0.76.0 升级）成功，宿主启动、种子数据读取与 10 个 Workbench 页面真实浏览器渲染全部通过。** 这是「安装 + 页面可用性」真机验收；由于验收 home 未登录账号，真实模型对话与真实 dsh-ops 工具调用未在本轮执行，已在第 1 节明确边界。
