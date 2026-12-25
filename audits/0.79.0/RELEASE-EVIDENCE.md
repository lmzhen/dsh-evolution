# 0.79.0 发布证据（模型白名单模式）

> 状态：**已发布并完成发布后验收（2026-12-26）**。tag 树（`07b3f815c`）保存的是 tag 前的候选记录；以下 §6–§8 为本 post-tag 文档提交回填的发布后证据（tag 未移动）。

## 1. 范围

- 请求：按已通过 30 轮独立评审、终审 3/3 pass-with-nits 的 v31 设计（`audits/model-whitelist/MODEL-WHITELIST-DESIGN.md`）实现 Evolution 1.0「模型白名单模式」并发布新版本。
- 版本：三包与 root `0.79.0`；平台线保持 DSH `0.3.0-rc.5`（`platform-line.json` 未动，`npmTag: next`）；不移动 `v0.78.0` tag。
- 发布门：发布前独立复核（只读子智能体：架构/协议、产品/UI）→ 主会话逐条回查与修复；全量测试 + G01–G08 + freeze/assets；本地 tarball 全新 home 真机（真实 DeepSeek key）验证；CI tag 发布后 registry 新装 fresh profile 验收。

## 2. 实现摘要

- **共享**：`shared/model-whitelist.ts`（路由归一/集合相等）、`shared/curator-summary.ts`（旧 `run:`/`dry-run:` 摘要解析、计数与文案）、`contract.ts` 白名单视图/降级字段。
- **领域**：`domain/model-whitelist/{snapshot,policy,gate}.ts`（快照六态、顺序 A 投递策略、写工具门、治理 gate + 10 条 op×reason 原因）；`domain/review/{context,tool-context,turn-pipeline,auto-delivery}.ts`（单一 ALS 路由上下文、唯一 turn pipeline 与 notice 过滤、投递与注入通知结算）；`domain/condense/service.ts`（`/evolution condense` 独立服务与 gate）；`curator/service.ts` 模型端口路由化 + skip 报告 + `viewPayload()`。
- **平台**：`platform/model-policy.ts`（`tools/pre-execute` prepend 写门，fail-closed、诊断、挂载失败抛错）；`platform/review-view.ts`（反馈与白名单视图装配/降级）；`curator-model.ts`（治理路由读取、`complete(input, route)` 与 legacy 回退）；`review-aux.ts`、`merge-aux.ts`、`commands.ts`（curator skip 两行、condense 走服务）、`routes.ts`（`review.view` 降级/白名单、`curator.view` 报告降级）。
- **rows**：`runtime.ts` 挂写门；`review.ts` 改用唯一 pipeline + auto-delivery + whitelist view + 模型目录；`curator-wiring.ts` 与 `curator.ts`；`row-kit.ts` 单一白名单 reader。
- **客户端**：设置页「会话回顾」卡内「白名单模式」子节（自包含组件 + `SettingsCard.extra`）；8 语白名单/错误/边界文案；参数 copy 与 E3 卡片元数据（46 字段：44 C2 + 2 V1 白名单，`PARAM_CATALOG` 仍 99）；Curator skip 句与结果降级；Review 的 readError/degraded/lastRunDegraded/feedbackDegraded 处理；白名单/跳过反馈样式。
- **版本/发布**：`release-common.mjs`、四份 package.json、`expiry-registry.json`（target 0.79.0，migrator 续期至 0.80.0，零 waiver）、`freeze/ledgers.json` 重新基线（130 项，changed/missing 空）、`verify-parity.mjs` E3 卡字段数 44→46。

## 3. 验证（候选最终构建）

- 全量测试：见 `evidence/full-tests-summary.txt`（637 tests / 636 pass / 1 skipped / 0 fail；skip 为未设 `DSH_EVOLUTION_PLATFORM_SOURCE` 的 WP0 rc5 source anchor，CI 设置该 env 后为 pass）。
- 门禁 G01–G08：`evidence/gates-G01-G08.log`（G01 budget PASS：platform 4000/4000、shared 2709/2712、rows 1494/1500、client 8514/10000、maxFile 598/600、fn.ge80 30/30；G02 structure PASS；G03 generated PASS；G04 expiry PASS；G05 platform-contract PASS；G06 parity PASS 259/95/0；G07 mutations 25/25 killed；G08 release artifacts 3/3）。
- freeze：130/130，changed/missing/approved 空；assets exit 0。

## 4. 真实宿主与真实模型（候选 tarball，本地 registry 代理 4882，非 npm 发布）

- 全新 `DSH_HOME=D:\dsh\_lab\rc5-audit\home-079-all4`：`@lmzhen/dsh-evolution-all@0.79.0` 从本地代理安装（`@lmzhen` scope 指向 4882，fresh pnpm store；runtime 0.79.0 + all 0.79.0；proxy 日志见 `evidence/local-registry.log`）。
- 隔离 rc5 宿主 `--profile web --port 3166/3167/3168`，`DEEPSEEK_API_KEY` 来自本机 lab key 文件（未落盘、未打印）。
- **真实界面**（headless Chrome 1440×1100，截图 `evidence/wl20-styled.png` … `wl23-on.png`）：设置 → 能力进化 → 会话回顾展开 → 白名单子节渲染；打开选择模型读取到真实 provider 目录（DeepSeek 模型列表；key 存在时 `catalogLen=2`；`evidence/review-view3163.json` 为空环境目录样例）；勾选 `deepseek-official/deepseek-v4-pro`、保存选择、切换开关开启；`review.view` 返回 `modeOn:true, models:[deepseek-v4-pro], state:"on"`。
- **真实模型**（`curator.run ignoreGates`，`evolution-curator` 行 `llmReview:true`，种子 Vault）：
  - 白名单 `[deepseek-v4-pro]`：`llm.status="ran"`、`enabled:true`（真实模型调用成功；`evidence/curator-allow-3167.json`）。
  - 白名单 `[deepseek-flash]`（排除实际治理路由 `deepseek-official/deepseek-v4-pro`）：`llm.status="skipped"`、`code:"MODEL_WHITELIST"`、`reason:"not-allowed"`、`route:"deepseek-official/deepseek-v4-pro"`，报告同构；确定性流程照常（`evidence/curator-skip-3168.json`）。
- 边界（未在真实宿主逐项跑，仅单测/集成测试）：真实模型触发的 `memory`/`skill_manage` 工具调用被写门拦截/放行、aux 自动复核真实模型路径、白名单读取失败的真实配置注入、host 形态启动、桌面端、390/暗色/多语言截图。

## 5. 独立复核与处置

- **review-product（只读，产品/UI）**：P0×1（白名单开启且名单非空时「恢复默认」第二次 `unset` 复用旧 revision 必被栅栏拒绝、且误报成功）→ 已修：第二次写入不带旧 revision；失败时单独报错且不静默关闭。另修：收起/取消 dirty 确认、`modeOn=null` 时仍给出修复入口、边界说明（写工具拒绝范围）、`feedbackDegraded`、刷新失败提示、隐藏白名单加载/刷新状态部分问题。未修（记录为已知边界）：`inject` 运行位置与白名单冲突的显式阻断/复核页提示、readError/degraded 的完整设计级专用文案与 8 语、loading 首次不显示占位、目录读取失败与“无模型”区分、坏条目明细、并发 revision 冲突回读流程、390/暗色截图验证。
- **review-arch（只读，协议/架构/安全）**：P0=0；确认白名单开启时未发现未列模型经 memory/skill_manage 写入绕过、两门 readError/坏配置 fail-closed、off/legacy 旧行为、TOCTOU、ALS 归属与 inbox notice 所有权。处置 P1：白名单 `readError` 时 `review.view` 抛错不再丢 whitelist（`rows/review.ts` 先读快照并构造带 whitelist 的 degraded payload；Review 页 readError 优先句）；turn pipeline notice 过滤改用唯一 `isReviewNotice`（恢复 legacy kind 与 result notice 计数语义）；`pipeline.sweep()` 在 turn-start 调用。未修/记录：`PARAM_CATALOG` 仍 99（两白名单字段为 V1 外挂，未进 `/evolution params` 与 doctor 服务名单）、客户端仍从 configForms 快照本地解析名单（服务端视图同源但客户端未直接消费 `wl.models/count`）、`CondenseService.gate?`/`complete(route?)` 可选 API 形态、SettingsCard 既有 8 字段未在 readError 时整体冻结。上述未修项不影响默认关闭行为与已开启时写门/治理门的 fail-closed。

## 6. CI 发布

- 发布提交：`07b3f815cf097db5af8f5dec50a6fa3325b0f65a`；annotated tag `v0.79.0`（tag object `b3e1b065254887a32eb810ccb4dd3ab8528e0c94`），发布后未移动。
- GitHub Actions run：**51827905048**，整体 `success`（build job `160229690042` success：freeze/assets、rc5 upstream、overlay、family unit tests、G01–G08、上传工件；publish job `160231597497` success：`npm-publish` 环境已批准，OIDC trusted publishing）。

## 7. registry 发布后验收

- npm dist-tags（三包实测）：`next=0.79.0`、`latest=0.77.0`（未发布到 latest）。
- CI `evolution-dist` artifact 与 registry `npm pack` sha256 逐字节一致 **3/3**：runtime 870,497 B / all 5,345 B / host 4,194 B（`evidence/ci-vs-registry-sha256.txt`、`evidence/ci-dist-manifest.json`）；本机 Windows pack 候选为 870,493 B（Linux CI 打包差 4 B，属已知平台差异，发布以 CI 工件为准）。
- 全新 `DSH_HOME=D:\dsh\_lab\rc5-audit\home-pub-079-all` + fresh pnpm store：`dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.79.0 --save-exact` exit 0；profile deps 仅 `@lmzhen/dsh-evolution-all@0.79.0`；已安装 runtime 0.79.0 + all 0.79.0（`evidence/registry-fresh-install-all.log`）。
- 隔离 rc5 宿主 3170（真实 key env）启动；`review.view` 返回 `ok:true`、`whitelist={state:"off",count:0,modeOn:false,readError:false}`、`catalog` 为真实 DeepSeek 2 模型（`evidence/registry-fresh-review-view.json`、`registry-fresh-host-start.log`）。未在 registry fresh home 上重做设置页交互与真实模型调用（已在候选 tarball home-079-all4 完成；run 工件与候选为同一提交且字节一致）。host 形态 registry fresh 安装未在本轮重跑；all 形态覆盖。

## 8. 证据说明与保留边界

- `wl20–wl23` 截图为复核修复前候选（真实 tarball + 真机操作）；修复后的最终 tarball 由 CI 重打包并通过 G01–G08，边界提示/readError 文案/收起取消确认等改动为代码级新增，未重拍截图。
- 本轮未做的真机项：真实模型指向 `memory`/`skill_manage` 工具调用时的写门拦截/放行（写门逻辑由 `tests/platform/model-policy.test.ts`、`tests/review/model-whitelist.test.ts` 与行级测试覆盖）；aux 自动复核真实模型 allow/skip 路径；真实配置注入的 readError/degraded 界面；390px/暗色/多语言/桌面端；host 形态 registry fresh。上述已在 §5 与 `docs/developer/release-runbook.md` 标为未验边界，不声称通过。
