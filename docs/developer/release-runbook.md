# 发布 Runbook

## 0.81.0 发布记录（DSH 0.4.0-rc.1）

- 范围：回退/重构 review aux 请求路径，严格恢复完成回合边界的冻结父请求前缀复用（父消息/工具/采样参数原样、父 assistant reasoning+replayState 回放、review_wait/done 经 developer tool-addition + 扩展 toolHistory、不设 review system）；打断失败结果通知→唤醒回合→再复核循环（结果通知回合无真实用户输入时不触发/不推进；平台注入上下文 user 消息不算真实输入）；保留 analyzers/view/设置/三态通知/白名单（新增 pinned 与冻结请求头路由一致性与 `route-unavailable`）/deep review/agency/inject 回落；无 schema/配置 key 变更；版本/expiry/freeze 元数据升 0.81.0。
- 本地验证：全量 664/664 tests、G01–G08 8/8 PASS、冻结 130/130、assets clean、overlay tsc 0；最终 tarball runtime 881,556 B / all 5,582 B / host 4,222 B；证据 `audits/0.81.0/IMPLEMENTATION-EVIDENCE.md` 与 `audits/0.81.0/evidence/`。
- 隔离真机（lab home-v081b，本地 tarball + 真实 key 仅环境注入）：成功路径真实模型 aux `run_1c8b2fe54f5d4dce` completed，2 请求 cacheReadTokens 13,056/14,336，父会话无 review 追加、无 completed 通知；失败路径（lab `reviewTimeoutMs=1`、`both`）`run_2fec563a7d3f43c1` timeout，通知一次 `self-improvement review (combined): timeout.`，followup turn 2 不触发复审，20s 后仍仅 1 个 review run、pendingDebt 保留。
- 独立审查（只关注 P0/P1）：上下文独立子智能体首次 FAIL（P0：通知回合被平台注入 `skill-catalog`/`time-context`/`runtime-context` user 消息绕过早退）→ 按最小范围修复并补负例，复跑全量与门禁后**复审 PASS（上轮 P0 已关闭、未引入新 P0/P1）**，记录见 `audits/0.81.0/INDEPENDENT-PRINCIPLES-REVIEW.md`；P2 按用户“不要过度修正”保留并记录。用户已授权“审查通过后可直接发布新版本，无需询问开发者”。
- 发布结果（2026-12-29）：发布提交 `ada35329c72959ffde7f8eed45e4adf905aea24a`；annotated tag `v0.81.0`（发布后未移动）；GitHub Actions run **52346029493** 整体 `success`（build job `161901248094`、publish job `161903486128`；`npm-publish` environment `20016144300` / deployment `8909499755` 按用户授权批准）。npm `next=0.81.0`、`latest=0.77.0`（三包，SLSA provenance v1）；CI artifact 与 registry `npm pack` 3/3 字节一致（runtime 881,183 B sha `d1ffe34c…`；all 5,582 B `3f945923…`；host 4,222 B `0af462c5…`）。registry fresh：全新 `home-pub-081` 安装 all@0.81.0 exit 0、profile 仅 all、installed runtime 0.81.0、dump 12 行；真实模型标准 preset 单回合读文件触发 aux review `run_72969d5153814d2a` completed，2 请求 cacheReadTokens 13,056/14,464，父会话 1 turn 无 review 追加/无 completed 通知，artifact 2,258 B；详见 `audits/0.81.0/RELEASE-EVIDENCE.md`。**发布后 web 端真机补测**：生产 3080 web profile 升级 all@0.81.0 并恢复 review（bundle 默认；临时 lab 参数测完已恢复），`deepseek-account/deepseek-flash` 成功 `run_d86ed1b05bbc49a3` cacheRead 13,184/input 1,182；手动 `/compact` 7 items≈1284 tokens（摘要调用 cacheRead 13,184/input 170）后下一回合 aux `run_bbb8a6b8f2334bf2` cacheRead **13,440**/input 1,266；失败路径（临时 timeout=1）`run_86ac4e1365a84c82` timeout、1 次通知、20s 无二次 run、pendingDebt 保留；headless Chrome 工作台/复核页 0 console error；证据 `audits/0.81.0/evidence/web-081/`，源码级 compaction 兼容分析见 `audits/0.81.0/COMPACTION-COMPATIBILITY.md`。未验边界：registry fresh 未重跑 host-only/10 页 UI 全量逐项/桌面端、桌面 review 配置待恢复（桌面未触碰）、旧功能 0.4 全链路、真实模型 A/B；G09–G12 未签、G11 历史夹具 FAIL。

## 0.80.0 正式发布结果（DSH 0.4.0-rc.1）

**0.80.0 已发布并完成发布后 registry fresh 验收与补充真机测试（2026-12-28）。** GitHub Actions run **52218946436** 整体 `success`：build job `161480069030`（freeze/assets、upstream `dsh-v0.4.0-rc.1`、overlay、build-lib、prepare-release、655 tests、G01–G08）；publish job `161481253219`（`npm-publish` environment `20016144300` 按用户“允许发布”授权批准，OIDC trusted publishing）。发布提交 `db164f7b9a52d4138b2b17fd77a478df912f469d`；annotated tag `v0.80.0`（tag object `2f9998b12c33949474d58edbaba4d1bf47d1ebcc`），发布后未移动；以下为 post-tag 回填，tag 未变。

- **发布产物/registry**：三包 `next=0.80.0`、`latest=0.77.0`；CI artifact 与 registry `npm pack` **3/3 字节一致**：runtime **877,124 B**（sha256 `6c468bfc…`，Linux CI）、all **5,395 B**（`02c2b984…`）、host **4,142 B**（`f358b035…`）；三包均带 SLSA provenance v1。本地 Windows 候选 runtime 为 877,119 B（差 5 字节），不作为发布哈希。详见 `audits/0.80.0/RELEASE-EVIDENCE.md` 与 `audits/0.80.0/evidence/registry-fresh/ci-vs-registry-sha256.txt`。
- **发布后 registry fresh 验收**：全新 `home-pub-080-all` + fresh pnpm store 直连 registry 安装 all@0.80.0 exit 0（profile 仅 all、installed runtime 0.80.0、dump 12 行/1 bare root、doctor 12 rows declared、params/refresh 正常、settings/describe 7 张家族 configForms 行存在）；Web headless Chrome 1440×1100 打开工作台并逐项点击 10 页（9 页全量加载；`合并建议` 单独聚焦复测 4s 加载完成；无读取失败、0 console error；截图 `ui-pub-overview.png`、`ui-pub-last.png`）；registry 包上真实模型 deep pub-a 26.6s / nominate pub-a 21.6s / merge pair pub-a+pub-b→pub-c 10.8s + approve tx `1e340a7c…` 成功。全新 `home-pub-080-host` 安装 host@0.80.0 exit 0、dump 8 行/0 bare root、3198 boot、认证页无「能力进化」/工作台。
- **补充真机测试与平台观察（`audits/0.80.0/POSTPUBLISH-SUPPLEMENTARY.md`）**：chat 父会话 deep 10.1s/nominate 7.6s 成功、普通 prompt 正常，**chat 父会话无 `review.state`**（符合不自动审查预期；其 standard 任务子代理被审计、`lastTurn:1` 计数增长）；PTC 父会话 deep 4.4s/nominate 18.7s 成功、普通 prompt 正常，PTC 父会话也无 `review.state`（仅暴露 `run_code`，探针不命中）；standard 父会话有 `review.state` 且推进。memory 写入、审批 staging+approve、白名单拦截、迁移 CLI 错误路径均通过（设置已还原）。**PTC/宿主卡死根因**：默认 `workspace-write` + 大工作区 `D:\dsh\_lab\evolution-1.0` 下，PTC 主 Agent `run_code`（`tools.pwsh` 或 `tools.skill` 均一样）与 standard 直接 `pwsh` 都卡死且无 `tool/ptc-dispatch-start`；换小工作区后 PTC `run_code→tools.pwsh` 12s、直接 `pwsh` 8s 成功；大工作区改用 `danger-full-access` 后 PTC `run_code→skills/pwsh` 6s 成功。平台 `sandbox-local.materializeAclGrant`→`windows-acl` `SetNamedSecurityInfoW` 整树 eager ACL 传播在大工作区上阻塞宿主（平台注释“minutes on large workspaces”），PTC worker 启动同样走 `sandbox.confine`：是 Windows `workspace-write` 沙箱 ACL 的平台问题，不是 PTC 程序/嵌套工具/插件 bug；任务子代理已固定 standard + deny shell 不触发，但父会话 confined 工具仍会触发；需平台修复或缩小 workspace/`danger-full-access`（降低隔离）规避。旧功能 0.4 全链路、真实模型 A/B、整套降级回退仍未验；host-only 深度任务限制见 verification；G09–G12 未签（1.0 workflow 只跑 G01–G08），G11 历史夹具仍 FAIL。

- 范围：平台线 `0.3.0-rc.5` → `0.4.0-rc.1`；三包 `0.80.0`；`src/agency/` 取代旧 `src/jobs/`（真实子代理 + 子作用域 `evolution_job_submit` 提交工具；旧结构化输出协议不再使用）；保留全部用户可感命令/配置/页面/工具动作/审批/白名单/上下文/迁移器；修复 `FAMILY_VERSION` 历史漂移为 `0.80.0`。
- 变更文档：`audits/evolution-native-0.4/EVOLUTION-3.0-NATIVE-DESIGN.md`（v7）与 `audits/0.80.0/IMPLEMENTATION-EVIDENCE.md`。
- 候选构建/打包：`overlay-040`；最终 runtime 877,119 B / all 5,395 B / host 4,142 B（sha 见 `audits/0.80.0/evidence/sha256.txt`）；`prepare-release` 0 audit violation；`engines.dsh`/平台依赖精确 `0.4.0-rc.1`；三包 README 为 npm 发布口径；冻结台账 130/130、assets exit 0。
- 回归：全量 **655/655 tests pass**；G01–G08 **8/8 PASS**（G05 live 12 checks、G07 25/25、G08 3/3 tarballs，files 347/13/13，all 12/host 8）；`doc-links` PASS；预算 `src.total=45,916/50,000`、`agency=1,258/1,500`（platform/rows/shared/fn 余量极紧）。
- 真实宿主（最终候选）：隔离 0.4.0-rc.1 Web 宿主 `home-080-real`（all 12 行）真实模型：标准 preset deep/nominate + merge pair zeta/eta→theta 生成提案并 approve 应用；**PTC 与 chat 父会话的 deep/nominate 均成功**（修复：子代理固定 `agentPreset:'standard'` + 作用域 shell deny fail-closed；中间构建继承 PTC 父 preset 时发现 `run_code→tools.skill` 卡死，已记录并修复）；headless Chrome 打开工作台/导航/0 console error。host-only `home-080-host` 可启动、`agentPreset:'standard'` 存在、8 行；但 host 形态 `skills.catalog.enabled=false`，deep 子代理无法读技能、转 glob 探索导致 180s 无响应（既有形态限制，见 verification；发布后 host 只验安装/启动/8 行/API）。
- 必须带入发布说明的边界/观察：①任务子代理固定 `standard` preset（不继承 PTC/chat 父 preset）；prompt 取证指引 + 子作用域 deny `pwsh`/`bash`/`terminal` 且 fail-closed；真实模型 standard/PTC/chat 均通过，无 pwsh/run_code 调用；真实 terminal 工具名 `terminal_open…terminal_close` 与第三方 cua 未 deny、`standard` 默认为空但额外插件 profile 可能暴露；standard roster 缺失时任务失败。②旧功能 0.4 全链路前门未全跑（aux 写/inject/notice/wake、审批/TTL、白名单写入、迁移器、10 页全量交互、desktop）；仅三任务真实模型冒烟与 655 单测，不是 A/B。③回退整套降级（0.3.0-rc.5 + 0.79.0）未实测读 0.80 新数据；schema 未改。④G09–G12 未签、G11 既有夹具 FAIL；CI 只跑 G01–G08；发布后 registry fresh all/host 安装、UI、真实模型与字节绑定为必做。⑤host-only 深度任务限制见 verification。⑥实现/发布复核记录见 `audits/0.80.0/RELEASE-EVIDENCE.md`（post-tag）。
- 升级/回退口径：0.79.0 只配 DSH 0.3.0-rc.5，0.80.0 只配 0.4.0-rc.1；回退=整套降级或恢复升级前备份；不改 Vault schema/配置 key/默认值。发布后从 npm 安装 `@lmzhen/dsh-evolution-all@0.80.0`（DSH 0.4.0-rc.1，dist-tag `next`）；`latest` 仍为 0.77.0（rc.4），rc.5 用户用 0.79.0。

## 0.79.0 正式发布结果

**0.79.0 已发布并完成发布后验收（2026-12-26）**。GitHub Actions run [51827905048](https://github.com/lmzhen/dsh-evolution/actions/runs/51827905048) 整体 `success`：build job `160229690042`（freeze/assets、rc5 upstream、overlay、单元测试、G01–G08）、publish job `160231597497`（`npm-publish` 环境批准，OIDC trusted publishing）。

- 范围与平台线：实现 v31「模型白名单模式」（`review.modelWhitelistMode` / `review.modelWhitelist`；写门、投递门、治理门、curator/condense skip、设置页子节、Curator/Review 降级）；三包 `0.79.0`，平台线保持 DSH `0.3.0-rc.5`，`npmTag: next`；`latest` 保持 0.77.0，`v0.78.0` tag 未移动。
- 发布提交：`07b3f815cf097db5af8f5dec50a6fa3325b0f65a`（`evolution-1.0`）；annotated tag `v0.79.0`（tag object `b3e1b065254887a32eb810ccb4dd3ab8528e0c94`），发布成功后未移动；post-tag 仅文档/证据回填（本记录与 `audits/0.79.0/`）。
- 独立复核（只读子智能体）：架构/协议 P0=0（确认白名单开启时未发现 memory/skill_manage 写入绕过、两门 fail-closed、off/legacy 旧路径、TOCTOU/notice 归属）；产品/UI P0×1（开启且名单非空时「恢复默认」第二次 unset 复用旧 revision 必被栅栏拒绝且误报成功）→ 修复（第二次写入不传旧 revision；失败单独报错），并修收起/取消 dirty 确认、`modeOn=null` 修复入口、写工具拒绝边界说明、`feedbackDegraded`、刷新失败提示、readError 优先与 review 降级带 whitelist、notice 过滤统一为 `isReviewNotice`、pipeline TTL sweep。未修项与边界见 `audits/0.79.0/RELEASE-EVIDENCE.md` §5。
- 候选最终验证：全量 **637 tests / 636 pass / 1 skipped / 0 fail**（skip 为未设 `DSH_EVOLUTION_PLATFORM_SOURCE` 的 WP0 anchor；CI 设置）；G01–G08 **8/8 PASS**（G07 25/25 killed；G06 259/95/0）；freeze 130/130、assets exit 0。
- **公共 npm**：三包 `0.79.0` 在 `next`、带 provenance/attestations；`latest` 仍 `0.77.0`；CI `evolution-dist` artifact 与 registry `npm pack` 逐字节一致 **3/3**（runtime 870,497 B / all 5,345 B / host 4,194 B）。
- **真实宿主真机（候选 tarball）**：全新 `home-079-all4`（本地代理 4882、fresh store）安装 all；隔离 rc5 宿主 3166/3167/3168 + headless Chrome 1440×1100：设置→能力进化→会话回顾→白名单子节可操作，读取真实模型目录（DeepSeek 2 模型），勾选 `deepseek-official/deepseek-v4-pro` 保存并开启，`review.view` 返回 `state:on`、名单 1；真实 DeepSeek key：`curator.run` 在名单 `[v4-pro]` 时 `llm.status=ran`（真实调用成功），名单 `[flash]` 时 `llm.status=skipped` / `code=MODEL_WHITELIST` / `reason=not-allowed` / `route=deepseek-official/deepseek-v4-pro`，确定性流程照常。证据：`audits/0.79.0/evidence/`。
- **registry fresh 验收**：全新 `home-pub-079-all` + fresh pnpm store，`dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.79.0 --save-exact` exit 0（profile 仅 all；runtime+all 0.79.0）；隔离 rc5 宿主 3170 启动，`review.view.whitelist` 为 `state:off,count:0,modeOn:false,readError:false`，模型目录 2 项（`deepseek-flash`、`deepseek-v4-pro`）。证据：`evidence/registry-fresh-*`。
- **未逐项真机验证的边界**：真实模型发出 `memory`/`skill_manage` 调用时的写门放行/拒绝、aux 自动复核真实模型路径、readError/degraded 的真实配置注入、390/暗色/多语截图、host 形态 registry fresh、桌面端；写门/投递/治理门由单测+集成测试覆盖。完整记录：[0.79.0 发布证据](../../audits/0.79.0/RELEASE-EVIDENCE.md)。

## 0.78.0 正式发布结果

**0.78.0 已发布并完成发布后验收（2026-12-25）**。GitHub Actions run [51708157351](https://github.com/lmzhen/dsh-evolution/actions/runs/51708157351) 整体 `success`：build job `159845563587`（freeze/assets、rc.5 upstream、overlay、build-lib、pack、626 tests/626 pass/0 skip、G01–G08 8/8）；`npm-publish` environment（id `20016144300`，deployment `8834693462`）按用户“发新版本升级适配 rc5”指令批准后，OIDC trusted publishing 发布 runtime→all→host 成功（publish job `159846852933`）。

- 范围与平台线：DSH `0.3.0-rc.4`→`0.3.0-rc.5` 平台线适配（Issue #37）；三包 `0.78.0`、`engines.dsh:"0.3.0-rc.5"` 一致（meta-bundle 与 leaf `@lmzhen/dsh-evolution` 都声明 rc5；沿用项目“只声明已验证精确 cohort”策略，不用 caret）。无业务逻辑改动，仅版本常量/契约形状注释/测试名/声明/文档/ledger。rc4→rc5 diff 见 `audits/rc5-compat/REPORT.md`：450 个 package.json 仅版本行 + 22 个 tool-pwsh/ui-tool/webworker/测试/快照；插件消费面 12 anchors 无代码变化。
- **发布通道决策 B（rc4 用户不受影响）**：DSH npm `latest` 仍是 rc.4、rc.5 是 `next`；`platform-line.json` 的 `npmTag:"next"` 使 0.78.0 发布到 **npm `next`**，`latest` 保持 **0.77.0**（rc.4）。发布后实测三包 dist-tags：`next=0.78.0`、`latest=0.77.0`（all 另有历史 `boot=0.0.0`）。rc4 用户固定 `@0.77.0`；rc5 用户安装 `@0.78.0` / `@next`。待 DSH rc5 转 latest 后经审批 promote 0.78.0 到 latest 或发下一版；回滚可改 dist-tag（npm 不可 unpublish 0.78.0）。
- 发布提交：`1f22e6a950aa754d9467e689a00e81c30a753fc1`（`evolution-1.0`）；annotated tag `v0.78.0`（tag object `2fd928df0ba7ae352c5f45b996a05359790b10f9`），发布成功后未移动；post-tag 仅文档/证据回填（本记录）。
- 独立复核：R1 NO-GO（P0=0/P1=4）→修复→R2 NO-GO（仅 P1-2 文档未刷全）→修复/自查→R3 **GO（P0=0/P1=0）**；报告与裁决在 `audits/release-0.78.0/`。
- **公共 npm**：三包 `0.78.0` 在 `next`、带 SLSA provenance v1/attestations；registry tarball 与 CI `evolution-dist` artifact 逐字节一致 **3/3**（runtime 837,849 B / all 5,308 B / host 4,153 B；CI Linux pack；本机候选 pack runtime 837,845 B 差 4 B 为平台打包差异；候选干净安装用本机 pack，发布后验收用 registry/CI 字节）。证据：`audits/0.78.0/evidence/registry-verify.json`、`registry/`、`ci-dist/`、`ci-run.json`。
- **registry fresh 无豁免安装（真实 rc5 CLI + registry.npmjs.org）**：全新 `home-pub-078-all` / `-host`：`plugin add @lmzhen/dsh-evolution-all@0.78.0` / `host@0.78.0` exit 0；profile deps 仅 all 或 host `0.78.0`；installed runtime/all(或 host) 0.78.0 + `dsh-atomic-write`/`dsh-error` 0.3.0-rc.5；无 `allow-version`/豁免；`--dump-config` all 1452 行 / host 1435 行，与 rc.4 fresh dump **0 diff**（12/8 行）。证据：`evidence/registry-fresh/*-install.log`、`*-dump-config.log`。
- **registry fresh Web 真机**：`home-pub-078-all` 空 Vault 先打开工作台→技能库（干净 Vault 首读）：首次冷启动 probe 观察到 `加载中…`（未报错），随后加载完成——`技能库里还没有技能`、0 行、无 `读取失败`、0 console error（`evidence/registry-fresh/empty-vault/`）；随后使用隔离种子 Vault **只复制 state.db 与 skills 等、删除 `-shm`/`-wal`** 的干净 Vault 启动 rc5 宿主 3155，Chrome 1440×900 改动预览/技能详情验收：**29/29 PASS、0 console error、57 API 请求、真实 longtask `[71,77,58]` max 77ms**（`evidence/registry-fresh/web/acceptance.log`、`shots/`）。
- **host 形态**：`home-pub-078-host` registry fresh 安装 + 启动 rc5 宿主 3156（token 页 HTTP 200；host 不装载客户端 UI）；dump-config 8 行与 rc.4 fresh 0 diff。证据：`evidence/registry-fresh/host-start.log`。
- **候选阶段记录（tag 前，lab 本地 registry 代理 4874，无豁免）**：rc5 tag `dsh-v0.3.0-rc.5` @42235f12 干净源码重建最终产物 runtime 837,845 B / all 5,308 B / host 4,153 B；全新 `home-final2-078-all`/`-host` 干净安装，installed runtime 与本地最终 tarball README/lib/client.js/lib/index.js/package.json SHA-256 全一致；候选 rc5 宿主 3153 首轮 **29/29 PASS**、0 console error、57 API 请求、longtask `[114,55,68,78,59]` max 114ms。更早一次 09:54 尝试（首轮 clean 安装命中 pnpm 旧缓存、非最终 leaf；宿主 3152）曾首次加载技能库 `读取失败`，随后 probe 正常、重跑 29/29；在字节一致的最终 clean install 与发布后 registry fresh clean Vault 上均未复现，根因未定位（无 server/API/DB 错误日志）、未改代码；证据保留于 `evidence/prior-attempt-first-load/`。
- **边界**：0.78.0 无业务逻辑改动；发布后验收聚焦安装/兼容/改动预览与技能详情（29/29）；未在 rc5 上重跑设置页/configForms、真实模型/工具链、PTC/aux-review、迁移与桌面端；Issue 37 的 reporter 在 rc5 Desktop 上的升级与 aux-review live 验证待其确认。migrator `migrate-v1-e2` 续期至 0.79.0 为显式债务（零 waiver，G04 PASS）。
- 3080：保持 0.76.0（PID 232160），未动其 home；发布不自动升级。Issue 回复：[Issue #37 comment 8053578058](https://github.com/lmzhen/dsh-evolution/issues/37#issuecomment-8053578058)（正文存档 `audits/0.78.0/ISSUE-37-REPLY.md`）。
- 完整记录：[0.78.0 发布证据](../../audits/0.78.0/RELEASE-EVIDENCE.md)、`audits/0.78.0/evidence/`（CI 工件/registry/fresh install/clean-Vault 真机/空 Vault 首读）、`audits/release-0.78.0/`（独立复核与裁决）。

## 0.77.0 正式发布结果

**0.77.0 已发布并验收完成（2026-12-23）**。GitHub Actions run [51362831328](https://github.com/lmzhen/dsh-evolution/actions/runs/51362831328) 整体 `success`：build job 24/24 步（freeze/assets、rc.4 upstream、overlay、build-lib、pack、626 tests、G01–G08 含 G05 live / G07 25-25 / G08 3-3）；`npm-publish` environment 批准后 OIDC 发布 runtime→all→host 成功。

- 发布范围：0.76.0 之后首次发布——技能正文/历史正文 Markdown 阅读（`e90dc4f81`）、版本差异“改动预览”及默认 flip（`562fae32c`/`e7c7e59c9`）、独立审查后清理（`b04b7e0c8`）；平台线保持 DSH `0.3.0-rc.4`；无 schema/写路径变化。
- 发布提交：`b04b7e0c8bfc016c8471cc994d99b1dabd74ed91`（`evolution-1.0`）；annotated tag `v0.77.0` → tag object `281237051d06111e27ee3251639e0f53cd7eb4dc`，发布成功后未移动；post-tag 仅文档回填（`2a64b7fd6` 及后续）。
- 独立审查：三份新上下文独立报告（`audits/release-0.77.0/`：代码质量、正确性、发布就绪）P0=0；2 个 P1 性能悬崖与 focus/位置/解析边界等修复；Q-03 经 rc.4 oracle 复核为误报驳回；裁决见 `audits/release-0.77.0/CLEANUP-ADJUDICATION.md`。
- 本地最终候选：**626 tests / 625 pass / 1 skipped / 0 fail**；G01–G08 **8/8 PASS**（G05 live 12、G06 259/95/0、G07 25/25、G08 3/3）；budget PASS（domain 18928、client 8192、total 44288）；freeze 130 绿、assets exit 0；隔离 rc.4 候选真机 29/29（真实 PerformanceObserver，max 112ms）。
- **公共 npm**：三包 `latest=0.77.0`、带 provenance/attestations；registry tarball 与 CI 工件逐字节一致 3/3（runtime 837,735 B、all 5,186 B、host 3,998 B）。
- **fresh install**：全新隔离 home 从 registry 安装 all/host exit 0；all dump-config 12 行（10 rows+runtime+bare root）、host 8 行（7 rows+runtime）；profile deps 仅 all 或 host `0.77.0`。
- **Registry 新装 Web 真机**：全新 `home-web-077-accept` 装 registry all@0.77.0 + 复制隔离种子 Vault；rc.4 宿主 3127、headless Chrome 1440×900：**29/29 PASS**、0 console error、57 API 请求；真实 longtask `[56,94,76,59]` ms（max 94ms≤200ms）；关闭焦点复位、请求计数、首版/大块/截断/元数据/响应式均通过（平台首启「预览版说明」弹窗由验收脚本关闭，非产品缺陷）。验收后 3127 已停。
- 3080：保持 0.76.0（PID 232160），未动其 home；发布不自动升级。
- 完整记录：[0.77.0 发布证据](../../audits/0.77.0/RELEASE-EVIDENCE.md)、`audits/0.77.0/evidence/`（CI 工件/registry/fresh install/registry-web 截图与结果）、`audits/release-0.77.0/`（独立审查与裁决）。

## 0.76.0 正式发布结果

**0.76.0 已发布**（2026-12-23）。GitHub Actions [run 51247511171](https://github.com/lmzhen/dsh-evolution/actions/runs/51247511171) 整体 `success`：`build + verify release` job `158298597085` 成功，`publish to npm (OIDC trusted publishing)` job `158300981870` 成功；`npm-publish` environment id `20016144300`、deployment `8780788599` 按用户“根治完成后发布新版本”的指令批准。三包以 OIDC trusted publishing 发布，npm `0.76.0` 可见且带 SLSA provenance v1。

- 本版为**纯插件侧根治** Issue #34（替换文件工具/dsh-ops 的 support 读证据）、#35（citation 扫描把代码符号/尖括号文档误报 dangling）与 PR #36（aux review assistant prefix 缺 model source）；平台线保持 DSH `0.3.0-rc.4`，未依赖或修改上游。研究结论先存档于 [issue triage](../../audits/issue-triage/2026-12-23-ISSUES-34-35-PR-36.md)（`49f72aefc`），实现为 `61d13a726` + 复核后修正 `75c04933d`。
- 发布提交：`c71bc274eb3b44304d0128e183c7b477a9a620b7`（`evolution-1.0`）；annotated tag `v0.76.0` → tag object `6ef6205f69142fbc8448d229aa52a360a05c4437`；发布成功后未移动。`expiry-registry` 的 `migrate-v1-e2` 从 0.76.0 续期至 0.77.0（零 waiver）；freeze ledger 以 0.76.0 重基线 122 files。
- CI 工件：`evolution-dist` id `17627601858`（zip `812,946 B`，digest `sha256:48e5aff76cb298cbe96e04878170999eea4c8789b3ec94dc0210d28aed5fa812`）；`evolution-gates` id `17627910302`（zip `3,598 B`，digest `sha256:144c9d29b0f5205df1e3a9998018e9c0610a299a2c89a9f2fbb2348fac71e50d`）。
- 测试与门禁：本地 Windows **610/610 pass**；CI Linux/Node 26.13.1 **610 tests / 608 pass / 0 fail / 2 skipped**；G01–G08 **8/8 PASS**（G05 live anchors 11 @ `0.3.0-rc.4`；G06 259 implemented / 95 deleted；G07 25/25 anchors；G08 3/3 tarballs）。独立复核两轮：首轮 P1=3/P2=5 全部修复，第二轮 **P0=0 / P1=0 可发布**（见 [INDEPENDENT-REVIEW.md](../../audits/0.76.0/INDEPENDENT-REVIEW.md)）。
- **公共 npm fresh install（真实 rc.4 CLI）通过**：隔离 `DSH_HOME=home-public-076`，安装 `@lmzhen/dsh-evolution-all@0.76.0` 成功（resolved 9 / reused 7 / downloaded 2 / added 9）；runtime/all 均 0.76.0；`--dump-config` 退出 0。
- **Web 端真机安装验收通过（发布后补验，2026-12-23）**：克隆真实 0.75.0 seeded web home → 公共 npm 升级到 0.76.0 → rc.4 真实宿主隔离端口 3126 → headless Chrome 1440×900 渲染 **10/10 Workbench 页面**（总览/技能库/记忆/复核/待我确认/合并建议/自动整理/维护/健康检查/诊断与参数）；loading=0、读取失败=false、runtime exception 0、console error 0，`/api/evolution/v1/query` 14/14 为 200；种子库 2 技能与历史/审批/健康数据读取正常。验收后停止 3126 测试宿主并确认端口释放；3080/3081/3120/53925 未变。记录：[WEB-REAL-HOST-ACCEPTANCE.md](../../audits/0.76.0/WEB-REAL-HOST-ACCEPTANCE.md)。
- **GitHub 已致谢回复并处理**：Issue #34/#35 已回复并 `completed` 关闭；PR #36 已致谢说明等价修复已落地（assistant 带 id/model source、user 请求输入保持无 id/source）并关闭未合并原分支。
- **如实记录/未声称**：本机未安装真实 dsh-ops，格式对照 `T-Auto/dsh-ops@HEAD` 源码构造真实 fixture（含 inspect 可逆转义、compact `[Base]`+`N|text`、多文件/空文件/截断）；未做真实模型 live aux review E2E；Web 真机验收覆盖克隆 seeded home 上的安装/启动/10 页渲染，未做真实模型对话、交互式 CUA、真实 dsh-ops 工具调用或桌面安装器验收；未重启/改动默认 `D:\dsh-homes\desktop` 与运行中 host。残留两项 P2（混合 complete+partial compact 整批保守拒绝；`(empty file)` 结果级判定）记入下一批，不阻断发布。
- 完整记录：[0.76.0 发布证据](../../audits/0.76.0/RELEASE-EVIDENCE.md)、`audits/0.76.0/evidence/`（CI gates、registry、fresh 日志）。

## 0.75.0 正式发布结果

**0.75.0 已发布**（2026-12-22）。GitHub Actions [run 50955438200](https://github.com/lmzhen/dsh-evolution/actions/runs/50955438200) 整体 `success`：`build + verify release` job `157304850358` 成功，`publish to npm (OIDC trusted publishing)` job `157306743929` 成功；`npm-publish` environment id `20016144300`、deployment `8745735209` 由 `lmzhen` 按用户“上传到 git，并走 CI 发布新版本”的指令批准。三包按 runtime → all → host 发布，npm `latest=0.75.0`，OIDC provenance 成功。

- 本版为 **Skill 修改轮次 provenance（Phase 1）+ 最小同轮可见性**：只采集实际执行作用域（agent turn `(sessionId, turn)` / run 型复用 `tx.runId`；ALS 仅包 `#executeAux`；`legacy.tx.meta` 单条合并；proposal-mediated 永不成组只带标签）；客户端按不透明 groupKey + 同 label 连续 ≥2 行成组，组头「{来源} · 可见 N 个正文版本」，support 不参与；旧/缺失不猜。含 Round 1 独立代码复核修复（P1 段 key/DOM id 重复、同轮标签变化不合并、未知来源回退、窄屏换行、英文措辞、真实 `toolCallId` 清理、`rootCallId` 回退、tracker 空会话清理/上限、route 级 restage 测试）与 0.74 验收遗留 P2 修复；Skill 复核提示词重排（两轮盲评支持，删除悬空 `[oversize]`，仅等长保留 `troubleshooting` 泛化）。详见 [skill-history 复核记录](../../audits/skill-history-sessions/CODE-REVIEW-ROUND-1.md)。
- 发布提交：`12da00e649a087c39053f04b6c7b8951dc59acb7`（`evolution-1.0`）；annotated tag `v0.75.0` → tag object `e372a4a314c381407c2a773225434ca650698a1d`。tag 自成功发布起不可移动。平台线保持 DSH `0.3.0-rc.4`；`expiry-registry` 的 `migrate-v1-e2` 续期至 `0.76.0`（显式发布债，不退役）。
- CI 工件：`evolution-dist` artifact `17504910263`（zip `807757 B`，digest `sha256:88f1c8a2f3b6a2eee4d0f3ddd27d46eecd4e6ac46548422a6bf4664a894df257`）；`evolution-gates` artifact `17503453720`（zip `3571 B`，digest `sha256:5cfa6c6edbfd34990b4bde1fb2621233acd9de64602267510f366ba0c1e6715b`；`gates.json` verdict `pass`，G01–G08 全 PASS）。三包：runtime `796998 B` / `c9c18eb5b384489a04a25c59c719d35e37a59c6441ed85ac3eaaaf09feb1e486`；all `5284 B` / `45e33d8719bf37bb7c2c1597873f8ee48d5f3831f5fb63d6a62a4b911931657f`；host `4091 B` / `f12012ea85a2a6398c82ae2f1654dafb1c0c50de26768dc77a0b83d9ff20bcbe`；三包 registry `dist.integrity` 与 CI tarball sha512 逐字节一致。
- 测试与门禁：本地 Windows **606/606 pass**；CI Linux/Node 26.13.1 **606 tests / 604 pass / 0 fail / 2 skipped**（可选平台源码 lane）；G01–G08 **8/8 PASS**（G05 live anchors 11 @ `0.3.0-rc.4`；G06 360 = 260 implemented / 6 equivalent / 94 deleted；G07 25/25 killed；G08 3/3 tarballs / files 313/13/13 / rows all=12 host=8）；freeze **122 files / 31 assets** 无豁免；预算 src.total 42,234/50,000、shared 2,707/2,712、rows 1,499/1,500、client 7,557/10,000、scripts 7,393/8,000、tests 22,697 lines / 606 declared / 133 specs、over100 0。
- **公共 npm 新装真机 smoke 通过**：全新隔离 `home-public-075` 从 `https://registry.npmjs.org` 用真实 rc.4 CLI 安装 `@lmzhen/dsh-evolution-all@0.75.0` exit 0（resolved 9 / reused 7 / downloaded 2 / added 9），安装 runtime/all 均 0.75.0，`--dump-config` exit 0，安装的 `lib/client.js` sha256 与 CI tarball 一致（`2c25d0b1…`）；真实 rc.4 web host（隔离端口 3119）：启动日志仅 token URL、stderr 空；headless Chrome 1440×900 冷启动首拍 overview/skills 仍在加载，同 host warm 复拍 10 页全部 `loading=0`、无“读取失败”文本、runtime exception 0、console error 0、API 响应 12/12 200；截图 `audits/0.75.0/evidence/0.75.0-screens/public-fresh/`。
- 完整记录：[0.75.0 发布证据](../../audits/0.75.0/RELEASE-EVIDENCE.md)、`audits/0.75.0/evidence/0.75.0-gates-ci.json`、`audits/0.75.0/evidence/0.75.0-publish.json`。
- 如实记录/未声称：公共 npm fresh 验收为空 home（隔离新 home，非默认 `dsh web` home）；发布后用同一公共 npm 0.75.0 在 seeded fixture 副本 `home-provenance-075`（2 技能，8+3 版本）上补做真实 rc.4 host 验收：技能库 2 项，`prov-round-demo` 显示 8 个版本、`后台复核 可见 2 个正文版本`（v65/v64）与 `本轮对话 可见 2 个正文版本`（v62/v61）分组及独立标签 `手动操作`/`复核结果通知后`/`本轮对话（含复核提示）`/`本轮对话`，分组 `h4 id` 与 `aria-labelledby` 一致，6 次 query 全 200、0 异常/console error；截图 `audits/0.75.0/evidence/0.75.0-screens/seeded-provenance/`。默认 `dsh web` home 实有 59 个技能但当前装的是旧 0.69.0/DSH rc.2，未改动或重启。发布后进一步完成剩余验收（[RELEASE-EVIDENCE §7](../../audits/0.75.0/RELEASE-EVIDENCE.md)）：zh/en 真实 host 多状态（390px 窄屏无横向溢出、dark、错误注入保留旧内容+重试恢复、diff/正文/筛选交互）全部通过；CUA 独立可见 Edge 窗口交互（Capability evolution → Skills → prov-round-demo 详情、Compare v68/v67、View v67 body、收起）全部通过；截图与报告 `audits/0.75.0/evidence/0.75.0-screens/acceptance-075/`。默认 0.69 home 未升级（0.75 不再迁移 0.69 旧 home）；桌面安装器不在本 Web 线范围；其余 6 语言仅单测覆盖；本版不声明独立七轴 review receipt。

## 0.73.0 正式发布结果

**0.73.0 已发布**（2026-12-21）。GitHub Actions [run 50714597638](https://github.com/lmzhen/dsh-evolution/actions/runs/50714597638) 整体 `success`：`build + verify release` job `156492723751` 成功，`publish to npm (OIDC trusted publishing)` job `156494322951` 成功；`npm-publish` 环境 id `20016144300`、deployment `8715837574` 由 `lmzhen` 按用户“完成修改和发布”的指令批准。三包按 runtime → all → host 发布，npm `latest=0.73.0`，OIDC provenance 成功。

- 本版为 **DSH 0.3.0-rc.4 原生适配**：声明/依赖/Node engines 对齐 rc.4；`chat` 预设的工具过滤交给平台 `tool-registry-native` allow-list，移除旧 0.69 预设名 deny-list 的债务，`review.sessionScoped` 与 usage 共用公开 `tools.get` 可见性探针；确认超时改用原生 `userQuestions.ask({ timeoutMs })`/`ASK_TIMED_OUT`，删除插件侧 timer/scheduler；删除 `inactivePreset` 死选项、收敛 row 重复 helper；G05 扩充到 11 个源码锚点并支持 live 校验。
- 发布提交：`0d2e4b7807ea4ad2b0500c49184d533afa64de2b`（`evolution-1.0`）；annotated tag `v0.73.0` → tag object `8c184f99bfa854b1f3d08c985485d3d2e6fa3cd3`。tag 自成功发布起不可移动。
- CI 工件：`evolution-dist` artifact `17401873180`（zip `946838 B`，SHA-256 `fb0c6ae23ceeabb481dd479bbdb8de0794661562735303fe8dd5a0e207869180`）；`evolution-gates` artifact `17402101774`（zip `3571 B`，SHA-256 `34375d245346aa943d9a3b37a6171775b2f5146c98d02f5f6299b823ea8f8af5`；`gates.json` verdict `pass`，G01–G08 全 PASS）。三包：runtime `936151 B` / `410f88c636d37d2b9f27bab1850aeaf21a4c9f7748ef04a14746d20470ce9f52`；all `5192 B` / `7b509a5c381b91900be169c308331e70a33d1d4396efa32f321b31c80dfc2679`；host `4004 B` / `ae78750c3837c1928ba3cc451c9c3cc804f0efadf3abadf9c6d009bf9283cdc8`；三包 registry `dist.integrity` 与 CI tarball sha512 逐字节一致。
- 测试与门禁：CI unit tests **650 tests / 648 pass / 0 fail / 2 skipped**（可选平台源码 lane）；G01–G08 **8/8 PASS**（G05 live anchors 11 checks @ `0.3.0-rc.4`；G06 360 requirements = 260 implemented / 6 equivalent / 94 deleted / 0 pending；G07 24/24 killed；G08 3/3 tarballs / rows all=12 host=8）；freeze **84 files / 31 assets** 无豁免；预算 src.total 41,281/50,000、src.client 6,973/7,500、tests 23,522 lines / 650 declared、scripts 7,978/8,000。本地 Windows：649 pass / 1 fail，唯一失败为 Node 26.13.1 在 Windows 的 `fs.symlink` EPERM（同一 migrate bin 测试在 system Node 26.4 下 3/3 pass，CI Linux 通过）。
- **公共 npm 新装真机验收通过**：全新隔离 `home-public-0730` 从 `https://registry.npmjs.org` 安装 `@lmzhen/dsh-evolution-all@0.73.0` exit 0（`@lmzhen/dsh-evolution@0.73.0` + all，均 0.73.0）；`--dump-config` all = 12 行；独立 `home-public-host-0730` 安装 host@0.73.0 exit 0。真实 DSH `0.3.0-rc.4` Web host（隔离端口 3099）：启动日志仅 token URL，无 warning/error；`pluginInventory/list` 251 行中 evolution 12 行、启用且 active 11 行（`skill-health` 出厂 disabled）；`overview` 等只读 API `ok:true`；`params.view` 的 `review.sessionScoped = { owner:"review", source:"row", value:true }`；真实 headless Chrome（1440×900）打开「能力进化」工作台完整渲染、`/api/evolution/v1/query` 3×200、无插件异常/console error（平台冷启动 connection warning 与导航 aborted 属平台侧）。截图/日志在 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\public-ui.png`、`host-public.log`。
- 完整记录：[0.73.0 发布证据](../../audits/0.73.0-platform-rc4/RELEASE-EVIDENCE.md)、`evidence/0.73.0-gates-ci.json`、`evidence/0.73.0-publish.json`、`evidence/0.73.0-fresh-profile.json`。
- 如实记录/未声称：未做真实模型对话来观察 `chat` 预设工具清单（由 rc.4 源码 + 单测 + 平台 README 证明）；未做桌面端安装器真机验收（仍按 DCR-G6-1 waived）；未重启或升级用户当前 Web/桌面宿主；本版不声明独立七轴 review receipt。

## 0.72.2 正式发布结果

**0.72.2 已发布**（2026-12-20）。GitHub Actions [run 50638175848](https://github.com/lmzhen/dsh-evolution/actions/runs/50638175848)（run number 2134）整体 `success`：`build + verify release` job `156252066140` 成功，`publish to npm (OIDC trusted publishing)` job `156253342070` 成功；`npm-publish` 环境 id `20016144300` 由 deployment `8706158352` 批准。三包按 runtime → all → host 发布，npm `latest=0.72.2`，OIDC provenance（npm publish + SLSA v1）齐全。

- 本版为纸面工作台 UI 重做：保留左侧分组导航，吸收 v0.69.1 子界面形态，并保留 0.72.1 展示面全部信息/动作/状态。设计与验收：[DESIGN.md](../../audits/0.72.2-ui-redesign/DESIGN.md)、[IMPLEMENTATION.md](../../audits/0.72.2-ui-redesign/IMPLEMENTATION.md)、[ACCEPTANCE.md](../../audits/0.72.2-ui-redesign/ACCEPTANCE.md)。
- 发布提交：`2d44a99109e885712034b8390e626e31d174956f`（`evolution-1.0`）；annotated tag `v0.72.2` 的 tag object 为 `9b817842ed31752b754c374dd9095369af53e60a`。tag 自成功发布起不可移动。
- CI 工件：`evolution-dist` artifact `17370509789`（zip `946409 B`，SHA-256 `d3271775ad4c8dcf86ef9f70e635f9ff2adaffc3302a753e3ba435c73ee4d39c`）；`evolution-gates` artifact `17370464942`（zip `3572 B`，SHA-256 `1025b83c858c4770905df554c14ade8eb0001e8d080d931396db200ce69f69f5`；`gates.json` verdict `pass`，G01–G08 全 PASS）。三包：runtime `935997 B` / `52aef57f2b40b875d78eb4c25ed7d141a3c7d39b6987e3b69578f4b2bf82114a`；all `4984 B` / `ed2719a39e107f4aa68b2cb9153ab743f4065edfdd8246cfb0e8be45ca5d6bc8`；host `3929 B` / `8ec0c2e86402f43e0c50749fc6c29f88d2bf0c8198f48ee0678548ccc09396b1`。
- 本地 release commit 全量测试 **648/648 pass、0 fail、0 skipped**（135 specs，147.7 s）；CI unit tests 648 tests / 646 pass / 0 fail / 2 skipped（可选平台源码 lane：未设 `DSH_EVOLUTION_PLATFORM_SOURCE` / `DSH_EVOLUTION_PLATFORM_NODE_MODULES`，与 0.72.0 同类）。G01–G08 **8/8 PASS**（本地 G07 24/24；CI G07 24/24、G08 3/3 / 274/13/13 / all=12 host=8）；freeze **84 files / 31 assets** 无豁免、CI freeze 步骤成功；预算 src.client 6,973/7,500、maxFile 598/600、scripts.lines 7,981/8,000。
- 独立复核：`ui-review` **PASS WITH P2 NOTES**，最终 delta 复验 **PASS**；已修复维护 `resultRef` 三态显示、8 表横向滚动、设置展开完整 hint、可见工作台上下文 h1；P2 遗留见 `ACCEPTANCE.md` §3。
- **公共 npm 新装真机验收通过**：全新隔离 `r93-public-0722/home-all` 与 `home-host` 从 `https://registry.npmjs.org` 新装 `0.72.2`（均 exit 0、reused 0 / downloaded 9 / added 9；锁文件 runtime/all/host integrity 与公共 npm 一致）；真实启动 3272/3273，启动日志无 warning/error，8/8 只读 API HTTP 200 / ok；composed config all 12 rows（bareRoots 1 / loadsClient true）、host 8 rows（bareRoots 0 / loadsClient false）。Chrome 157 打开公共 all 实例：10 个导航全部渲染，设置页 **7 张折叠卡 / 44 字段**、版本 `0.72.2`、4 个未接入 disabled；console errors / exceptions / failed requests / HTTP errors 均为空。官方 G09 `verify-published` 以 `--version 0.72.2 --registry-url https://registry.npmjs.org --dist <CI evolution-dist> --fresh-evidence evidence/0.72.2-fresh-profile.json` **exit 0**，三包 `matches:true`、violations 0、cannotDecide 0、rehearsal false。
- 完整记录：[0.72.2 发布证据](../../audits/0.72.2/RELEASE-EVIDENCE.md)、[公共 npm 新装真机](../../audits/0.72.2/PUBLIC-NPM-FRESH-INSTALL.md)、`evidence/0.72.2-*.json`、`audits/0.72.2/screenshots/public-npm-fresh/`、候选/对照截图 `audits/0.72.2-ui-redesign/screenshots/`。
- CUA 真机补充：按用户要求，另用 `cua_run_code` 在真实前台 Chrome 157 窗口对公共新装 `r94-cua-public-0722/home-all`（宿主 3274）完成打开能力进化、十页切换、账号菜单→设置→能力进化（版本 0.72.2、7 卡/44 字段、4 未接入 disabled）、展开完整 hint、切换合并审批→已保存/已修改、恢复默认→已恢复默认值/默认/off；19 张 CUA 窗口截图在 `audits/0.72.2/screenshots/cua-public/`，记录 [CUA-REAL-MACHINE.md](../../audits/0.72.2/CUA-REAL-MACHINE.md)、`audits/0.72.2/cua-public-evidence.json`。
- 如实记录：`pnpm add` 输出含 pnpm peer 检查警告（安装/启动/API 正常，0.72.2 未改依赖）；公共新装为空 home，seeded/fixture 截图来自候选验收；host 未另拍浏览器画面；0.72.2 不声明独立七轴 receipt。

## 0.72.1 正式发布结果

**0.72.1 已发布**（2026-12-20）。GitHub Actions [run 50628715736](https://github.com/lmzhen/dsh-evolution/actions/runs/50628715736)（run number 2133）整体 `success`：`build + verify release` job `156222397297` 成功，`publish to npm (OIDC trusted publishing)` job `156223838612` 成功；`npm-publish` 环境（id `20016144300`）按用户明确授权批准。三包按 runtime → all → host 发布，npm `latest=0.72.1`，OIDC provenance（SLSA v1）齐全。

- 发布提交：`829a5748d286a4da28ebde23a4a41e2c29e2c286`（`evolution-1.0`）；annotated tag `v0.72.1` 的 tag object 为 `34452f89dda23334c9aef931653f921a357a07a4`。tag 自成功发布起不可移动。
- CI 工件：`evolution-dist` artifact `17367615725`（zip `941493 B`，SHA-256 `8bce087d60ecf0f483bc0a22d6e54ae7ab15882e947fec6607e9363041ae0c01`）；`evolution-gates` artifact `17367406710`（`gates.json` verdict `pass`，G01–G08 全 PASS）。三包：runtime `931085 B` / `d2b4eef6110d238ad3040d7c8d46fb3b50045bbbdd5e441468c59feb09f561ce`；all `4984 B` / `c1dd58cba05bcc017ca7408884a0cfc14d84e66ce3cc03a8ee91b37f83726059`；host `3929 B` / `e6a052b78667e016a0eae8ce10ab6db4ddd897ee212d114da3392d90ee664b74`。
- 本地 release commit 全量测试 **636/636 pass、0 fail、0 skipped**；G01–G08 **8/8 PASS**（G07 24/24 anchors killed）；freeze **84 files / 31 assets**、无豁免；CI Linux freeze、测试与 G01–G08 通过。
- **公共 npm 新装真机验收通过**：全新隔离 `r88-public-0721/home-all` 与 `home-host` 从 `https://registry.npmjs.org` 新装 `0.72.1`（两次 exit 0、reused 0 / downloaded 9 / added 9）；真实启动 3265/3266，8/8 只读 API HTTP 200 / ok；composed config all 12 rows（bareRoots 1 / loadsClient true）、host 8 rows（bareRoots 0 / loadsClient false）。Chrome 157 打开 all 实例：10 个左导航（0.72.1 的旧分组导航）全部渲染，设置页 8 卡 / 44 字段、版本 `0.72.1`、4 个未接入字段 disabled；console errors / exceptions / failed requests / HTTP errors 均为空。官方 G09 `verify-published` 以 `--version 0.72.1 --registry-url https://registry.npmjs.org --dist <CI evolution-dist> --fresh-evidence evidence/0.72.1-fresh-profile.json` **exit 0**，三包 `matches:true`、violations 0、cannotDecide 0、rehearsal false。
- 完整记录：[0.72.1 发布证据](../../audits/0.72.1/RELEASE-EVIDENCE.md)、[公共 npm 新装真机](../../audits/0.72.1/PUBLIC-NPM-FRESH-INSTALL.md)、`evidence/0.72.1-*.json`、`audits/0.72.1/screenshots/public-npm-fresh/`。
- **基线纠偏（发布后）**：用户指出其记忆中的原界面是更早期右上角选择子界面的模式；核对确认那是 `v0.69.1`，左导航自 `v0.70.0` 1.0 重写才引入。故 0.72.1 是“对齐 `v0.71.1` + 保留真实状态修复”的补丁，不是 `v0.69.1` 外观恢复；0.72.1 已发布不可撤回，新目标设计稿见 [audits/0.72.2-ui-redesign/DESIGN.md](../../audits/0.72.2-ui-redesign/DESIGN.md)（0.72.1 发布时仅设计；0.72.2 已实现，见同目录 `IMPLEMENTATION.md`）。
- 0.72.1 不沿用 0.71.1/0.72.0 的独立七轴 receipt，也不声明本版本新七轴 receipt。

## 0.72.0 正式发布结果

**0.72.0 已发布**（2026-12-20）。GitHub Actions [run 50616972734](https://github.com/lmzhen/dsh-evolution/actions/runs/50616972734)（run number 2132）整体 `success`：`build + verify release` job `156185835282` 成功，`publish to npm (OIDC trusted publishing)` job `156187251964` 成功。三包按 runtime → all → host 发布，均带 OIDC provenance（SLSA provenance v1）；npm `latest` 与 `0.72.0` 在 `@lmzhen/dsh-evolution`、`@lmzhen/dsh-evolution-all`、`@lmzhen/dsh-evolution-host` 均可见。

- 发布提交：`b895993f511578a8c042ecf4093cf6407d72dbc2`（`evolution-1.0`）；annotated tag `v0.72.0` 的 tag object 为 `ee03a6757cd121bb57c86e9b6f5c8862fde3a4d9`，绑定该提交。此 tag 自成功发布起不可移动。
- CI build 步骤实际结果：Node `v26.4.0` / npm `12.0.2`；freeze 83 files、assets 31 symbols 通过；unit tests 共 631，629 pass、2 skipped、0 fail；G01–G08 全部 PASS（`evolution-gates` artifact `17362970494`，`gates.json` verdict `pass` / exit 0）。两个 skip 均为可选 WP0 真平台适配 lane：CI 的 `platformSourceRoot` / `platformNodeModulesRoot` 没有从 upstream overlay 自动定位，分别提示需要 `DSH_EVOLUTION_PLATFORM_SOURCE` / `DSH_EVOLUTION_PLATFORM_NODE_MODULES`；不冒称它们在 CI 运行。
- 发布工件以 CI `evolution-dist` artifact `17362034978`（archive SHA-256 `055e3af3a8034f14183c6412cd1a3c1b3b026d1112804002fefdac8840374a6a`）为准：runtime `925321 B` SHA-256 `5ce1a235f8130d71e25b2ef8798c6fcdb2057c4e50828f01e98def31462653aa`；all `4982 B` SHA-256 `3c094fc0c7420ff4cf563a051eab8b5189539ae85e6472004d7e1c60043d54c9`；host `3928 B` SHA-256 `503db89d9f5505ed9ac35df28ea627bf8d1dbc345081a77fa54674b145b1323e`。三包 registry 实下载的 SHA-512 integrity 与 registry 元数据一致，SHA-256/字节数与 CI artifact 和其 manifest 逐包一致。Windows 本地 pack 的 runtime `925315 B` 与 Linux CI pack 不同，不用本地字节绑定公共发布。
- 发布历史：首次 tag push（提交 `048243080`，run 50615231152）在 unit tests 失败，原因是新 WP0 测试直接 import `@deepseek-ai/cordis` 而包 manifest 未声明，未进入 G01–G08、未上传 dist、未发布任何 npm 版本。提交 `b895993f5` 在 `packages/evolution/package.json` 声明 test-only `workspace:^` devDependency，并让 `prepare-release` 将 vendored workspace spec 重写为 release semver；重跑上述成功 run 后才产生首个 0.72.0 发布。失败 tag 在发布前被替换，正式绑定如上。
- **公共 npm 真机安装验收通过**（2026-12-20）：在全新隔离的 `home-all` / `home-host` 中，用真实 DSH `0.3.0-rc.2` CLI（pnpm `11.17.0`，独立新 store）从 `https://registry.npmjs.org` 安装 `@lmzhen/dsh-evolution-all@0.72.0` / `@lmzhen/dsh-evolution-host@0.72.0`；两次均 `exit 0`、`reused 0 / downloaded 9 / added 9`，锁文件中的 runtime/all/host integrity 与公共 npm 元数据逐项一致。两套分别真实 `dsh --profile web --port 3258|3259 --no-open` 启动成功，boot 日志无 warning/error，首页及登录均正常；各 8 条 Evolution 只读查询全部 HTTP 200 / `ok:true`。composed config：all 12 行（runtime + 10 能力行 + ui），bare roots 1，加载 client；host 8 行（runtime + 7 能力行），bare roots 0，不加载 client。另用真实 Chrome `157.0.8103.81` 打开 all 实例，侧栏出现“能力进化”，工作台总览、健康、诊断页实际渲染，10 个导航入口可切页，console errors / exceptions / failed requests 均 0；host 实例无“能力进化”入口、console 同样干净。官方 `verify-published` 以 `--registry-url https://registry.npmjs.org --dist <CI evolution-dist artifact> --fresh-evidence evidence/0.72.0-fresh-profile.json` 返回 **G09 exit 0，violations 0、cannotDecide 0、rehearsal false**，三包 registry 字节均与 CI 工件 `matches:true`。证据见 [公共 npm 真机安装报告](../../audits/0.72.0/PUBLIC-NPM-FRESH-INSTALL.md)、`evidence/0.72.0-fresh-profile.json`、`evidence/0.72.0-g09-public.json` 与 `audits/0.72.0/public-all-overview.png`。
- 本次发布不沿用旧 `evidence/release-evidence.json`（它是 0.71.1 的真实历史记录），也不将旧的 0.71.1 独立 receipt 冒充 0.72.0 候选。CI 与上述真机验收证明构建、测试、G01–G08、OIDC 发布、registry/工件字节一致、公共 registry fresh-profile 安装/启动和 Web 端渲染；0.72.0 新七轴独立 receipt 仍未在本记录声明通过。

---

以下为 0.72.2/0.72.1/0.72.0/0.71.1 及更早的历史记录与通用 Runbook（通用操作已更新到 0.80.0 / DSH 0.4.0-rc.1；0.80.0 候选状态与发布前剩余见文首 0.80.0 节）。

**0.71.1 已发布**（2026-12-19；GitHub Actions run `50352878765`，OIDC trusted publishing/provenance；npm latest=0.71.1；measured `8b32433b`，tag `v0.71.1` → tagCommit `b7c1c51fb`）；**0.71.0 为前一版**（2026-12-19；GitHub Actions run `50336774950`，OIDC trusted publishing/provenance；npm latest=0.71.0）；旧 `v0.70.1` 与 `v0.71.0` tag 均已发布、不可移动/复用。measured commit `874ab623`，tag `v0.71.0` → `9b54e758`，post-publish evidence commit `b0c1fd4a` 在 tag 后。当前状态见 [verification.md](verification.md) 和 43 文档的 Round 1199 根治方案。

## 0. 发布前必须关闭

> 以下为 0.71.0/0.71.1 时代的通用清单与教材；1.0（0.72+）workflow 只跑 G01–G08 + 全量测试，不签 G09–G12/七轴 receipt；0.80.0 的发布前门槛见文首 0.80.0 节与 `audits/0.80.0/RELEASE-EVIDENCE.md`，旧迁移演练不适用于 0.80.0。

- P0/P1 独立复核问题清零（保护矩阵/迁移安全/入口/release workflow/门禁不再放宽/文档与 freeze ledger 同步）；
- G01–G08 全绿（含当前 `scripts.lines=8,000` 预算边界与 clean checkout 演练）；G09–G12 需要真实发布输入；
- 全量测试通过（0.80.0：655 tests；设置 `DSH_EVOLUTION_PLATFORM_SOURCE=<0.4 source>/packages` 后 WP0 source anchor 执行；见 `audits/0.80.0/evidence/full-tests.log`），源码/测试不得因修复再明显膨胀，必要新增在 43 文档记录；
- 独立复核人签发新 7 轴 receipt（budget/structure/parity/platform-contract/migration/real-machine/release），附 host-readings；旧 0.70.1 证据不得复用；
- 真实 1.0 home 副本执行 `plan→stage→verify→switch→rollback`（含备份可回滚）并在发布说明留证据；
- 仓库所有最终变更（含当前未跟踪的源码/测试文件）经审阅后按切片 commit（仅在用户解除 commit 限制后）。

## 1. 构建与打包

```powershell
# 在 lab overlay（0.4.0-rc.1 upstream + 当前 family）执行
node packages/scripts/ci-overlay.mjs --upstream <overlay> --family packages --no-clean
Set-Location <overlay>
node packages/evolution/scripts/build-lib.mjs --root <overlay>
node packages/evolution/scripts/prepare-release.mjs --scope '@lmzhen' --version 0.80.0 --root <overlay>
```

产物在 `<overlay>/packages/evolution/dist/`：三个 0.80.0 tarball + `manifest.json` + `publish-order.json`。当前 lab 参考工件（README/代码仍可能随后续改动变化，须重新生成；0.80.0 候选实测，sha256 见 `audits/0.80.0/evidence/sha256.txt`）：

- expiry：migrator `migrate-v1-e2` 续期至 **0.81.0**（为 0.80.0 续期一版的显式债务；零 waiver、G04 PASS；退役需单独数据兼容决策）。
- runtime `lmzhen-dsh-evolution-0.80.0.tgz`（最终候选实测 877,119 B）
- all `lmzhen-dsh-evolution-all-0.80.0.tgz`（最终候选实测 5,395 B）
- host `lmzhen-dsh-evolution-host-0.80.0.tgz`（最终候选实测 4,142 B）
- G08：`node packages/scripts/run-gates.mjs --only G08 --dist <overlay>/packages/evolution/dist`

`evolve-migrate` bin 指向 `lib/migrate.js`（shebang + realpath 判断）；打包后必须实测安装包/符号链接 `.bin` 执行 smoke（POSIX symlink 与 Windows shim）。

## 2. 验证与证据

- G01–G08 实跑；`release.yml` 的 freeze/asset 检查位于 upstream 依赖安装之后并传入 `DSH_EVOLUTION_TYPESCRIPT`，干净 checkout 必须演练；
- 迁移负例：旧 home 活跃锁阻断、备份 manifest 篡改零写、receipt 篡改拒绝、pending memory proposal 审批生效、verify 只读；
- 真实 1.0 home：停旧宿主 → 复制/备份 → `plan` → `stage` → `verify` → `switch --receipt` → 验证新 Vault → 必要时 `rollback --receipt`，记录实际路径/哈希/headSeq；
- 独立复核 receipt 绑定最终 tree/commit；tag 内只允许 evidence-only 差异（`review-receipt.json`、`host-readings.json`）。

## 3. 发布（需用户明确批准后）

- commit 当前工作树（用户解除 commit 限制后；禁止混入未审阅文件）；
- 创建并 push 不可移动 tag `v0.80.0`（不得移动已发布的 v0.70.1/v0.71.0/v0.71.1/v0.77.0/v0.78.0/v0.79.0）；
- GitHub Actions `release.yml`：build 三包 → `npm-publish` environment 审批 → npm trusted publishing OIDC/provenance 发布（runtime → all → host）；发布 dist-tag 从 `platform-line.json` 的 `npmTag` 读取（0.80.0 候选为 `next`，缺省 `latest`）；
- 校验 registry 字节 = tarball 字节、dist.attestations、tag/commit/工件摘要反查、dist-tags（0.80.0 预期：`next=0.80.0`、`latest=0.77.0`）；G09–G12 如未执行则如实记录，不得写成全绿；
- registry 新装 fresh profile 真机验收（all 12 行 / host 8 行、启动/接口/UI smoke、迁移/审批/设置）；记录证据与升级指南，完成后回填文档。

## 4. 发布结果摘要

- 0.71.0 历史发布记录：独立复核 7 轴 receipt（final-review-071，post-publish-verified，13 items）已落盘 `evidence/review-receipt.json`；CI build 507/507 + G01–G08 PASS；publish job 三包 0.71.0 发布成功，registry 字节与 CI artifact 一致（G09 PASS）；G10/G11/G12 PASS；fresh registry profiles all 12/1、host 8/0、API/settings/browser 验收通过（25 张截图、console/net 0）。
- 后续版本必须使用新版本号与新 tag，不得移动已发布的 v0.70.1/v0.71.0；v0.71.1 发布后同样不可移动。post-tag evidence/docs 提交保持 tag 不变。
