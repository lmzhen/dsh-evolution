# 0.73.0 发布证据：原生适配 DSH 0.3.0-rc.4

- 发布提交：`0d2e4b7807ea4ad2b0500c49184d533afa64de2b`（`evolution-1.0`）
- annotated tag：`v0.73.0` → tag object `8c184f99bfa854b1f3d08c985485d3d2e6fa3cd3`，绑定上述提交；发布后不可移动
- GitHub Actions：run [50714597638](https://github.com/lmzhen/dsh-evolution/actions/runs/50714597638)，整体 `success`
  - `build + verify release` job `156492723751`：成功
  - `publish to npm (OIDC trusted publishing)` job `156494322951`：成功
  - `npm-publish` environment id `20016144300`；deployment `8715837574`（由 `lmzhen` 按用户发布指令批准）；OIDC trusted publishing + provenance
- npm 公共 registry：`@lmzhen/dsh-evolution` / `@lmzhen/dsh-evolution-all` / `@lmzhen/dsh-evolution-host` 均 `latest=0.73.0`

## 1. 平台线变更（实际下载的 0.3.0-rc.4 vs 0.3.0-rc.2）

完整安装两棵 npm 树（各 388 个 `@deepseek-ai/*` 包）并逐文件哈希比对；同时检出上游 tag `dsh-v0.3.0-rc.4` 源码（commit `22a53e17f6b4c38096bfa655da76c46f2f9887b3`）用于构建与 live anchor 校验。

- `dsh-tool-registry-native`：新增 `Config.allow`，对 `get/getAll` 同时过滤；`web-app`/`sdk-preset` 的 `chat` 预设设为 `allow: [web_search, web_fetch]`，`standard`/`ptc`/`cordis` 不受影响；`chat` README 明确“limits model calls to web_search and web_fetch”。
- `dsh-user-questions`：`ask()` 新增可选 `timeoutMs`（Host 计时、`ASK_TIMED_OUT`/`BAD_TIMEOUT`、`watchTimeout`/`holdTimeout`）；不带 `timeoutMs` 的旧调用仍走原 `dispatch`。`dsh-client-ui-approval`/`dsh-client-ui-user-questions` 增加倒计时展示；`api-remotes` 重新生成；`liveshare` 新增 owner-only 端点分类。
- `dsh-working-directory-context` 新增 `Config.required`（默认 true；chat 预设 required:false）；`dsh-tool-bash` 执行层 `description` 变为可选（schema 仍 required）；`dsh-cua`/`app-cast` 等为不相关新增。
- 客户端模块协议、`slots`/`locale`/`configForms` 实现、`commands`/`skills`/`systemPrompt`/`tools.register`、`session/event`/`agent/inbox/*` 未变；React/Cordis/schemastery 版本未变；`dsh` CLI 本体代码未变；Node engines 收紧到 `^24.22.3 || >=26.13.1`。

## 2. 插件侧改造（0.73.0）

- 声明：`platform-line.json`（version/floor/cohort `0.3.0-rc.4`，previousAnchor `0.3.0-rc.2`）；3 个包 `engines.dsh`/`engines.node` 与版本 `0.73.0`；`platform/contract` 门禁 `PLATFORM_VERSION`/`NODE_RANGE`/11 个锚点（新增 `tool-registry-native`、`user-questions` 源码锚点），G05 live 校验通过。
- **预设工具过滤归平台原生**：不恢复旧 0.69 的 `PRESET_ISOLATION_DENY_TOOLS`/`minimal-preset` 预设名 deny-list。`review.sessionScoped` 与 `skills.usage.sessionScoped` 统一通过公开 `ctx.tools.get(name, agent)` 探针判断家族工具是否可见；rc.4 `chat` 预设原生过滤后，usage 与自动复核自然跳过并记 `usage.scoped-probe-miss`/`review.scoped-probe-miss`；`standard`/`ptc`/`cordis` 可见时正常工作。`minimal` 目前按平台默认可见（无插件特判）。
- 清理：删除 `MemoryService` 死选项 `inactivePreset` 及其测试；删除插件侧 `userQuestions` 自建 timer/race（`ConfirmTimer`/`ConfirmScheduler`/`schedule`），`confirm.ts` 直接把 `timeoutMs` 交给 Host，映射原生 `ASK_TIMED_OUT` → `timeout` → `SKILL_CONFIRM_TIMED_OUT`；`confirm.ts` 由约 330 行降到约 277 行。`safeGet`/`reviewSessionProbe` 从 3 处 row 重复实现收敛到 `row/row-kit.ts`；`skill-authoring` 删除重复的 `probeTools` 列表改用共享 `FAMILY_MODEL_TOOL_NAMES`。
- 契约/发布：`review.sessionScoped` 回到 schema 与 `PARAM_CATALOG`（默认 false；all/host 补丁 true），`params.view` 实测 `owner=review source=row value=true`；`expiry-registry` 升 0.73.0，删除未落地的 ptc-review 例外条目，migrator 明确续到 0.74.0；`release-common`/`verify-*` 版本常量集中到 `RELEASE_VERSION=0.73.0`；workflow Node 升 26.13.1 并在 CI 中设 `DSH_EVOLUTION_PLATFORM` 做 live anchor 核验；freeze ledger 0.73.0 重基线（84 files / 31 assets，无豁免）。

## 3. 验证结果

- 全量单测：CI Linux/Node 26.13.1 **650 tests / 648 pass / 0 fail / 2 skipped**（2 项可选平台源码 lane 未设 env，与历史一致）；本地 Windows/Node 26.13.1 为 649 pass / 1 fail（`migrate` bin symlink 用例因 Node 26.13.1 在 Windows 上 `fs.symlink` 返回 EPERM，属环境限制；同一用例在系统 Node 26.4 下 3/3 pass）。
- G01–G08：**8/8 PASS**（CI `evolution-gates` artifact `17402101774`，zip 3,571 B，SHA-256 `34375d245346aa943d9a3b37a6171775b2f5146c98d02f5f6299b823ea8f8af5`）。要点：G05 live anchors 11 checks / `expectedVersion=0.3.0-rc.4`；G06 360 requirements = 260 implemented / 6 equivalent / 94 deleted / 0 pending；G07 24/24 anchors killed；G08 3/3 tarballs / files 274/13/13 / rows all=12 host=8。本地 G01–G08 同样全 PASS（`D:\dsh\_lab\evolution-1.0\r96-rc4-build\gates-1-8-final.log`）。
- 预算（CI G01）：src.total **41,281**/50,000；src.client 6,973/7,500；tests 23,522 lines / 650 declared / 135 specs；scripts 7,978/8,000；函数 max 160（无 >100 行函数）。
- freeze：84 files / 31 assets，changed/missing/approved 全空；allow-lists 为空。

## 4. 发布工件与字节反查

CI `evolution-dist` artifact `17401873180`（zip 946,838 B，SHA-256 `fb0c6ae23ceeabb481dd479bbdb8de0794661562735303fe8dd5a0e207869180`）解包三包，registry `dist.integrity` 与 CI tarball sha512 **逐字节一致**：

| 包 | 大小 | SHA-256 | registry sha512 |
|---|---|---|---|
| `@lmzhen/dsh-evolution@0.73.0` | 936,151 B | `410f88c636d37d2b9f27bab1850aeaf21a4c9f7748ef04a14746d20470ce9f52` | `sha512-6Cilgr0pRVaqEuVnoyfI36YWkyoPUvac1uwUS/BKuBcuihf3kiSAy7Dri1VZddBtSt/DObGzFh+bqIS1SCo5Nw==` |
| `@lmzhen/dsh-evolution-all@0.73.0` | 5,192 B | `7b509a5c381b91900be169c308331e70a33d1d4396efa32f321b31c80dfc2679` | `sha512-6/djKYIqBKSpSdAryajHHo4jTllXbap9XEsDpAln+bZTVUIwf1dURfcQikZ1KGXhl9tW243COIpUwZSP8DAKUg==` |
| `@lmzhen/dsh-evolution-host@0.73.0` | 4,004 B | `ae78750c3837c1928ba3cc451c9c3cc804f0efadf3abadf9c6d009bf9283cdc8` | `sha512-sN4mEPy6TZv7aHBMZp3kRe9cdlyDVyyDy9pvD2tUCoG1YqwrSOaaGdk8QnExnbyNKd8lFW1xpt16iNnbduLOCQ==` |

## 5. 公共 registry fresh-profile 真机验收（DSH 0.3.0-rc.4）

- 全新隔离 `DSH_HOME=D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-public-0730`；真实 rc.4 CLI：`dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.73.0` → exit 0；`@lmzhen/dsh-evolution@0.73.0` 与 `all@0.73.0` 均由公共 npm 安装；`--dump-config` 合成 12 行（runtime + 10 rows + bare UI）。
- 独立 host bundle：`home-public-host-0730` 安装 `@lmzhen/dsh-evolution-host@0.73.0` exit 0；`--dump-config` 合成 host 行（无 UI bare root）。
- 启动真实 DSH rc.4 web host（port 3099，`TMP/TEMP` 指向 lab 可写目录）：启动日志仅 1 行 token URL，无 warning/error；`pluginInventory/list` 共 251 行，其中 evolution 12 行、启用且 active 11 行（`skill-health` 出厂 disabled）。
- HTTP API：`overview` → `{"ok":true,"rev":0,...}`；`diagnostics.view`/`review.view`/`maintenance.view`/`skillHealth.rows`/`curator.view`/`merge.view` 等均 `ok:true`；`params.view` → `review.sessionScoped = {owner:"review", source:"row", value:true, alias:"sessionScoped"}`。
- 真实 Chrome（headless，1440×900，CDP）：打开 token URL → 点击侧栏「能力进化」→ 工作台完整渲染（总览六项 0、无“读取中”）、`/api/evolution/v1/query` 3×HTTP 200；`Runtime.exceptionThrown=[]`，插件无 console error；唯一 warning 为平台 `[connection] generation is not yet ready`（冷启动，与插件无关），`net::ERR_ABORTED` 为导航/重载附带项。截图与探针输出：`D:\dsh\_lab\evolution-1.0\r96-rc4-build\public-ui.png`、`probe-public.mjs`、`host-public.log`。
- 未声称：没有执行真实模型对话回合来观察 chat 预设工具列表；该行为由 rc.4 源码（`tool-registry-native` allow + `chat.patch.yml` + README）+ 新增单测（`session audit probe`/`rows/review sessionScoped`）与 `tools.get` 探针共同证明；长对话用量/复核跳过行为需后续真机模型会话补证。

## 6. 备注

- 本版没有桌面端真机验收（桌面端仍按 DCR-G6-1 waived；此前桌面安装器为 0.72.x 线）。用户当前 Web/桌面宿主未重启/未升级；验收使用隔离 profile 与独立端口。
- 证据原始文件保存于本机 lab：`D:\dsh\_lab\evolution-1.0\r96-rc4-build\`（host/CI 日志、CI artifacts、gates JSON、探针脚本与截图）；`evidence/0.73.0-*.json` 为结构化摘要与 CI gates 副本。
