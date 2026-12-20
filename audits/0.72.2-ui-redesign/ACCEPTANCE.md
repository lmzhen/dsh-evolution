# 0.72.2 纸面工作台验收记录

状态：**候选本地验收与公共 npm 0.72.2 新装验收均通过**。公共 npm 结果见 §4；历史 0.72.1 证据与 tag 不动。

## 1. 候选构建与真机范围

- 代码基线：`8feedda02`（0.72.1）+ 本工作树 UI 重做/0.72.2 bump；目标设计 `DESIGN.md`、`mockups/screens/*.png`（用户确认）；实现见 `IMPLEMENTATION.md`。
- 候选运行：`D:\dsh\_lab\evolution-1.0\r92-candidate-0722`，隔离 `DSH_HOME`，本地 0.72.2 tarball 安装（runtime `935991 B` Windows 本地 pack，仅候选，不用于绑定公共发布），真实 DSH `0.3.0-rc.2`（Node `v26.4.0`）在 `3271` 启动；真实 Chrome `157.0.8103.81` CDP（1440×900 / 980×820 / 暗色模拟）。
- 数据：`r87-candidate/seed/state.db`（1 个长描述技能 `r20-demo`，3 条长期记忆 + 2 条用户画像；不含审批 fixture）。审批 fixture 另用同一 home 副本：克隆 2 条 pending proposal（1 条正常、1 条 `expires_at` 已过期），仅用于候选决策卡截图；fresh-install 验收不使用 seed/fixture。
- 脚本与日志：`r92-candidate-0722/{capture-ui.mjs,check-responsive.mjs,seed-approval.cjs,capture-final.log,responsive-final.log,gates-final.log,release-full-tests.log}`；归档：`evidence-candidate.json`、`gates-local.log`、`full-tests-local.log`、`screenshots/`。

## 2. 候选真机结果

- 10 个导航全部真实点击并渲染：总览 / 技能整理 / 记忆 / 复核 / 待我确认 / 合并建议 / 整理 / 维护 / 健康检查 / 诊断与参数；控制台 `console errors []`、`exceptions []`、`failed requests []`；Evolution API 错误 `0`（重装后首次登录时平台后台 `/api/credentials/describe`、`/api/models/catalog`、`/api/llm/*`、`/api/deviceHub/reportBrowserDetails` 返回 401，均非 Evolution 路由，记录在 `evidence-candidate.json.httpErrors`）。
- 设置：进入平台设置「能力进化」tab，真实渲染 7 个 `.evo-acc` 卡 / **44 字段**（写入审批 3 + 技能自动合并 3 + 技能写入规则 10 + 技能整理 12 + 维护扫描 1 + 会话回顾 8 + 长期记忆 7），版本行 `0.72.2`；默认全部收起；展开「技能自动合并」与「长期记忆」验证完整卡片 hint、旧设置节、未接入/默认状态、禁用输入、字段 help、单位与内嵌诊断卡。截图为真实点击/展开后的 Chrome 画面。
- 技能长描述：`scrollHeight 85 > clientHeight 43` 才显示「展开全部」；点击后展开完整 180 字，`收起` 可见；列表摘要仍两行截断。
- 记忆：`长期记忆`/`用户画像` pill tabs 在页头右侧，真实切换并加载；token 模式显示 `约 145 / 800 token`、字符数 199、文件路径、状态、进度 18%、三条条目、写入记录不可用说明、只读说明。
- 审批 fixture：导航 badge 显示 `1` 并自动落到待我确认；列表 2 条决策卡（1 条正常 + 1 条已过期），`全部 2 / 只看已过期 1`，正常行显示 批准(墨黑主按钮)/拒绝/取消这次写入/预览 + 原始摘要 disclosure；过期行淡化、无批准按钮、行内过期说明、拒绝/取消这次写入；截图 `screenshots/candidate-fixtures/05-approval.png`。
- 暗色（`prefers-color-scheme: dark` 模拟）：平台底 `rgb(21,21,23)`、正文 `rgb(249,250,251)`；Evo 背景 `#151517`、accent 解析为 `color-mix(in srgb,#22c55e 68%,#f9fafb)`；总览/待我确认/诊断截图可读，无白底硬编码块（`screenshots/responsive/r5..r7-dark.png`）。
- 窄屏 980×820：平台侧栏收成图标轨，Evo 导航仍完整可点；技能列表 280px + 详情双栏可用，无横向溢出；总览/技能/审批截图 `screenshots/responsive/r2..r4-980.png`。
- 截图清单：`screenshots/candidate/` 17 张（00 落地、01–10 十页、11/12 长描述折叠/展开、13 用户画像、20–22 设置收起/展开）；`screenshots/candidate-fixtures/` 3 张；`screenshots/responsive/` 7 张。

## 3. 本地门禁与独立复核

- 全量测试：**648/648 pass，0 fail，0 skipped，0 cancelled**（135 specs，最终树 `node --test "packages/evolution/tests/**/*.test.ts"`，147.7 s；`full-tests-local.log`）；客户端 100/100。
- 预算：`src.client 6973/7500`、`src.total 41309/50000`、`src.maxFile 598/600`（`vault.ts` 未动）、`tests.lines 23514/55000`、`tests.specs 135/450`、`scripts.lines 7981/8000`；G01 PASS。
- G01–G08：**8/8 PASS**（G07 24/24 anchors killed；G08 3/3 tarballs，files 274/13/13，rows all=12/host=8；`gates-local.log`）。
- freeze：**84 files / 31 assets**，allowedPaths/allowedAssets 清空，无豁免；`check-freeze` / `check-assets` 通过；G02 通过。
- 独立复核：`ui-review` 对 `8feedda02..候选` 逐页对照 0.72.1 源码进行信息/动作/状态/无障碍/布局/CSS 复核，结论 **PASS WITH P2 NOTES**；针对最终 delta（h1、focus-visible、≤600px 统计换行、reduced-motion、无操作类清理、hash）再次复验 **PASS**。发现并修复的 P1/实质问题：维护报告 `resultRef` 在无问题/不完整/有问题三种状态下的重复/丢失（改为头部始终显示一次）；8 张表增加 `.evo-table-wrap` 避免窄屏裁列；设置卡片展开后完整 hint 重新显示；工作台标题/副标题从左导航 tooltip 改为可见上下文（h1 + 副标题），并保留 tooltip/aria。
- 未关闭 P2（不阻断发布，如实记录）：`ui-redesign.test.ts` 为源码清单守卫，非 DOM 渲染测试（真实渲染由 Chrome 验收覆盖）；平台 `refresh-all` 仍无 busy/禁用反馈（0.72.1 既有）；设置页/工作台之外的平台外壳不在插件控制内；非中文长标签在 375px 未逐语种截图（≤600px 已允许统计标签/数值换行）。

## 4. 公共 npm 新装验收

- 发布：GitHub Actions [run 50638175848](https://github.com/lmzhen/dsh-evolution/actions/runs/50638175848)（run number 2134）overall success；build job `156252066140`、publish job `156253342070` 成功；release commit `2d44a99109e885712034b8390e626e31d174956f`，annotated tag `v0.72.2` → tag object `9b817842ed31752b754c374dd9095369af53e60a`。
- 新装：`r93-public-0722/home-all` 与 `home-host` 从公共 registry 新装 0.72.2，均 exit 0、reused 0 / downloaded 9 / added 9；runtime/all/host lockfile integrity 与公共 npm 元数据一致。
- 启动与 API：真实启动 3272/3273，启动日志无 warning/error；login 303、root 200；8/8 只读 API 两套均 200/ok；composed config all 12 rows/bareRoots 1/loadsClient true、host 8 rows/bareRoots 0/false（`evidence/0.72.2-fresh-profile.json`、`evidence/0.72.2-boot-api.json`）。
- 公共 all 实例 Chrome 157：10 个导航全部点击渲染；设置 7 张折叠卡 / 44 字段、版本 `0.72.2`、4 未接入 disabled；console errors / exceptions / failed requests / HTTP errors 均空；16 张真实截图与 capture JSON 在 `audits/0.72.2/screenshots/public-npm-fresh/`。
- 字节与 G09：registry 实下载三包与 CI `evolution-dist` artifact `17370509789`（zip 946409 B，SHA-256 `d3271775…d39c`）逐包字节/SHA-256 一致；`verify-published` exit 0、三包 `matches:true`、violations 0、cannotDecide 0、fresh `source:registry`/`freshHome:true`/`rehearsal:false`（`evidence/0.72.2-g09-public.json`）。
- CUA 真机补充：`r94-cua-public-0722/home-all` 从公共 registry 新装 0.72.2 后，用 `cua_run_code` 在真实前台 Chrome 157 窗口完成打开能力进化、十页切换、账号菜单→设置→能力进化、7 卡/44 字段/4 未接入禁用、展开完整 hint、开关保存与恢复默认；19 张 CUA 窗口截图在 `audits/0.72.2/screenshots/cua-public/`，记录 [CUA-REAL-MACHINE.md](../0.72.2/CUA-REAL-MACHINE.md)、`cua-public-evidence.json`。
- 限制：公共新装为空 home，seeded 长描述/记忆/审批 fixture 与暗色/窄屏证据来自候选；`pnpm add` 有 pnpm peer 检查警告（安装/启动/API 正常，未改依赖）；host 未另拍浏览器画面。完整记录：[../0.72.2/PUBLIC-NPM-FRESH-INSTALL.md](../0.72.2/PUBLIC-NPM-FRESH-INSTALL.md)、[../0.72.2/RELEASE-EVIDENCE.md](../0.72.2/RELEASE-EVIDENCE.md)。
