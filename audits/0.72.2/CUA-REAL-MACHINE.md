# CUA 真机安装测试（公共 npm 0.72.2）

日期：2026-12-20。目标：按用户要求，**使用 CUA 工具**在真实桌面 Chrome 窗口中操作从公共 npm 新装的 Web 端，完成真机安装测试；与先前 `PUBLIC-NPM-FRESH-INSTALL.md` 的 CLI/无头 CDP 验收互补，不替代它。

## 1. 真实安装与宿主

- 实验目录：`D:\dsh\_lab\evolution-1.0\r94-cua-public-0722`（`lab`），全新隔离 `lab/home-all`，独立 `pnpm-store`。
- 安装：`DSH_HOME=lab/home-all node <dsh> --profile web --dump-config` 初始化；`node <dsh> plugin --profile web add @lmzhen/dsh-evolution-all@0.72.2 --save-exact --store-dir lab/pnpm-store` → **exit 0**，`reused 0 / downloaded 9 / added 9`，runtime `0.72.2`；锁文件 integrity 与公共 npm 一致（runtime `sha512-0LxsPmfo…MGyuRg==`，all `sha512-lujGK9jP…c2P6A==`）。日志 `lab/logs/add.log`。
- 宿主：真实 `dsh --profile web --port 3274 --no-open` 启动，boot 日志 1 行、无 warning/error（`lab/logs/host-boot.log`，token 已在归档中脱敏）。
- 浏览器：真实非无头 Chrome `157.0.8103.81`，专用 profile `lab/chrome-profile`（`--user-data-dir`），真实窗口 `2142×1341 @ (24,15)`（DPR 1.5；CUA 截图预览 `1610×1008`），打开 `http://127.0.0.1:3274/?token=…`。CUA 识别为 app id `Chrome.chromeprofile.Default`、windowId `28117514`。

## 2. CUA 操作方式与限制

- 使用 `cua_run_code`：`cua.getCapabilities()` → `cua.getApp('Chrome.chromeprofile.Default')` → `getWindows()` → `getWindow('28117514')` → `getScreenshot()` / `click([x,y], {useSystemInput:true})` / `pressKey('Escape', [], {useSystemInput:true})`。
- 窗口须在前台才真实绘制：WM 方式在后台启动的 Chrome 页面 `document.visibilityState=hidden`，截图白屏；经 `app.activate()` 置前后正常渲染。CUA 的默认后台点击对页面按钮无效（点「继续」只出现 hover），改用 `useSystemInput:true` 的可信输入后生效。符合“后台优先；前台必要才激活”的原则：本次为真实页面绘制与可信点击，激活专用 Chrome 窗口。
- 未关闭页面：`screenshots/cua-public/*.webp` 为 CUA `win.getScreenshot()` 返回的原始窗口截图（webp，1610×1008 预览）；不是 CDP `Page.captureScreenshot`。DOM 数值断言用同窗口只读 probe（`lab/cua-probe.mjs`，CDP 9274 仅作读取，不代替 CUA 操作）。
- 如实记录：尝试点击「用户画像」pill（坐标被判定被其他窗口覆盖，`WINDOW_OBSCURED`）后未重试；CUA 路径验证了「长期记忆」tab 与页面切换；「用户画像」tab 仍由既有公共新装无头截图 `screenshots/public-npm-fresh/13-memory-user.png` 覆盖。CUA 本次未挂控制台监听；控制台/网络零错误见既有 `public-npm-fresh-capture.json`。

## 3. CUA 逐步测试结果

| 步骤 | CUA 操作 | 观察/证据 |
|---|---|---|
| 预览版说明 | 可信点击「继续」 | 弹窗关闭，落到平台首页；`00-landing.webp` |
| 打开工作台 | 点击平台侧栏「能力进化」 | 左导航三组十项 + 页头「总览」，安静条「现在没有需要你处理的事。」，六项计数 0（技能/记忆条目/待你确认/合并待批/复核发现/健康提醒），hint 与「打开 →」保留；`01-overview.webp` |
| 十页切换 | 依次可信点击：技能整理、记忆、复核、待我确认、合并建议、整理、维护、健康检查、诊断与参数 | 每次页面与左导航高亮对应；`02`–`10` 截图。技能空库空态 + 四筛选计数；记忆 token 预算 `约 0 / 800 token` + 文件 `memory/MEMORY.md`；复核「自动复核已开启」0/0/0 + 运行提示；待我确认空态 + 刷新/查看技能历史；合并四队列下划线 tab 空态；整理 `已运行 0 次` + `first-run-deferred` + 计划/生命周期/不再整理空态；维护「还没有维护报告。」+ 交接未开启 + 可达性三行 + 探针；健康扫描完成 0 技能 + 13 信号（部分未知/未运行）；诊断 `5 项通过，0 项警告，0 项失败，1 项未知` + 环境事实 `rev=1 skills=0 events=2` |
| 设置入口 | 点击左下「更多」（账号菜单）→ 可信点击「设置」→ 在设置弹窗点击「能力进化」tab | 账号菜单含设置/意见反馈/登录；`11-account-menu.webp`、`12-settings-dialog.webp`、`13-settings-evolution.webp` |
| 设置核对 | 读取页面 + 统计 | 版本行 `版本 0.72.2 · 能力进化设置与技能历史`；**7 张折叠卡 / 44 字段**：写入审批 3、技能自动合并 3、技能写入规则 10、技能整理 12、维护扫描 1、会话回顾 8、长期记忆 7；**4 个未接入字段 disabled**；`13-settings-evolution.webp` |
| 展开卡片 | 可信点击「技能自动合并」卡头 | 卡片展开；正文重新显示完整 hint「两个技能被判重复后，第一轮结束先停下，等你批准再合并；也控制无需合并的保留天数与运行上限。」、旧设置节 `evolution-merge`、合并审批开关、两个「未接入」禁用字段（无需合并保留天数/单次运行上限）；`14-settings-merge-expanded.webp` |
| 写入/恢复 | 可信点击「合并审批」开关 → 等待 → 点击「恢复默认」→ 等待 | 开：开关变绿/✓，字段头 `已修改`，出现「恢复默认」，绿色通知「已保存。」；`15b-settings-toggle-saved.webp`。恢复：开关回灰/—，字段头回 `默认`，通知「已恢复默认值。」；`16b-settings-reset-done.webp`。只读 probe 确认 `mergeApprovalChecked:false`、`fieldHead=合并审批 默认`、`notice=已恢复默认值。`。中间态 `15-settings-toggle-on.webp`、`16-settings-reset.webp` 亦保留 |
| 关闭/返回 | CUA `Escape` 关闭设置 → 点击「记忆」 | 设置关闭，回到工作台「记忆」；最终 probe：`activeNav=记忆`、`activeTitle=记忆`、`memoryKind=长期记忆`、预算 `约 0 / 800 token`、字符数 0、文件 `memory/MEMORY.md` |

CUA 截图清单（`audits/0.72.2/screenshots/cua-public/`，19 张，webp）：`00-landing`、`01-overview`、`02-skills`、`03-memory`、`04-review`、`05-approval`、`06-merge`、`07-curator`、`08-maintenance`、`09-health`、`10-diagnostics`、`11-account-menu`、`12-settings-dialog`、`13-settings-evolution`、`14-settings-merge-expanded`、`15-settings-toggle-on`、`15b-settings-toggle-saved`、`16-settings-reset`、`16b-settings-reset-done`。哈希/字节见 `audits/0.72.2/cua-public-evidence.json`。

## 4. 结论

CUA 真实窗口从公共 npm `0.72.2` 新装启动的 Web 端完成：打开工作台、十页切换、账号菜单→设置→能力进化、7 卡/44 字段/4 未接入禁用、卡片展开完整 hint、开关保存（已保存/已修改）与恢复默认（已恢复默认值/默认/off）全部在真实 Chrome 前台窗口中通过可信 CUA 输入完成并截图。**通过。**

边界：全新空 home（无 seed/fixture），只验证空态与默认设置；长描述/记忆内容/审批决策行/暗色/窄屏证据仍在候选 seeded 截图；用户画像 tab 的 CUA 点击因窗口覆盖提示未重试，见既有公共新装截图；本次不声明独立七轴 receipt。
