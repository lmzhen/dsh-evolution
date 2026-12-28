# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。最后更新：2026-12-28（0.80.0 已发布到 npm `next`；发布后结果见 `audits/0.80.0/RELEASE-EVIDENCE.md`）。

## 0.80.0（DSH 0.4.0-rc.1；已发布 2026-12-28）

- **发布结果**：tag `v0.80.0`（annotated tag object `2f9998b12c33949474d58edbaba4d1bf47d1ebcc`）→ 发布提交 `db164f7b9a52d4138b2b17fd77a478df912f469d`；GitHub Actions run **52218946436** 整体 `success`（build job `161480069030`、publish job `161481253219`；`npm-publish` environment `20016144300` 按用户“允许发布”批准）。三包 `next=0.80.0`、`latest=0.77.0`；registry `npm pack` 与 CI artifact **3/3 字节一致**（runtime 877,124 B sha `6c468bfc…`；all 5,395 B sha `02c2b984…`；host 4,142 B sha `f358b035…`；SLSA provenance v1）。本地 Windows runtime 877,119 B 与 Linux CI 差 5 字节，发布哈希以 CI/registry 为准。详见 `audits/0.80.0/RELEASE-EVIDENCE.md`。
- **registry fresh 验收**：全新 `home-pub-080-all` + fresh pnpm store 直连 registry 安装 all@0.80.0 exit 0（profile 仅 all、installed runtime 0.80.0、dump 12 行/1 bare root、doctor 12 rows、params/refresh 正常、settings/describe 7 张家族卡存在）；Web 10 页逐项点击（9 页全量加载 + 合并建议聚焦 4s 加载，0 console error、无读取失败）；真实模型 deep（26.6s）/nominate（21.6s）/merge pair pub-a+pub-b→pub-c + approve（tx `1e340a7c…`）全部成功。全新 `home-pub-080-host` 安装 host@0.80.0 exit 0、dump 8 行/0 bare root、3198 boot、认证页无工作台；未宣称 host-only 深度任务可用。
- **发布后平台观察**：registry fresh 首次 deep 中，子代理 `send_message` 唤醒主 Agent 后，**父会话主 Agent** 调用 0.4 `pwsh` 导致宿主事件循环卡死/HTTP 超时（重启后恢复，后续 nominate/merge/UI 通过）。这是候选阶段同一平台 `pwsh` 风险在主 Agent 路径的复现；任务子代理的 `pwsh/bash/terminal` deny 不覆盖父会话。详见 RELEASE-EVIDENCE §2；旧功能 0.4 全链路、A-B、降级仍未验。

- 范围：DSH 平台线 `0.3.0-rc.5` → `0.4.0-rc.1`；三包版本 `0.80.0`（根/三包/`RELEASE_VERSION`/`FAMILY_VERSION`/expiry registry 同步）；内部执行层 `src/agency/` 取代旧 `src/jobs/`（旧文件/旧 `VaultRunStore`/旧测试全删；生命周期/账本算法为旧 JobManager/VaultRunStore 的行为保持等价搬迁，含两处旧缺陷修复）；无产品命令/配置/页面/工具动作的主动增删；三包 README 改为发布口径。证据总览：`audits/0.80.0/IMPLEMENTATION-EVIDENCE.md` 与 `audits/0.80.0/evidence/`。
- 完整测试：**655 tests / 655 pass / 0 fail / 0 skip**（247.8s；本机设 `DSH_EVOLUTION_PLATFORM_SOURCE` + `_NODE_MODULES`；`audits/0.80.0/evidence/full-tests.log`）；基线 0.79 在 0.4 依赖下 637/636 pass/1 skip（skip 为未设 env 的 anchor）。CI 只设 `DSH_EVOLUTION_PLATFORM_SOURCE`，没有 `dsh-jobs-local` 时平台 anchor 可能 skip 1 项（预期，不是 fake pass）。
- 门禁（G01–G08 `--only` + `--dist`，`DSH_EVOLUTION_PLATFORM=<0.4 source>/packages`）：**8/8 PASS**（G05 live 12 checks；G07 25/25；G08 3/3 tarballs，files 347/13/13，rows all=12/host=8；`audits/0.80.0/evidence/gates-G01-G08.log`）。`doc-links` 13 docs / 89 links / 0 broken（最近一次全量预发布日志见 `gates-all-pre-release.log`）。G09/G10/G12 `CANNOT-DECIDE`、G11 因历史 `evidence/release-evidence.json`（0.71.1）FAIL：均为既有历史夹具/发布后门禁；CI workflow 只跑 G01–G08，不把 G11 写成绿。
- 预算实测：`src.total=45,916/50,000`（`agency=1,258/1,500`、`rows=1,498/1,500`、`platform=4,000/4,000`、`shared=2,709/2,712`、maxFile 598/600）；`tests.lines=24,280/55,000`、139 specs；`scripts.lines=7,404/8,000`；`fn.ge80=30/30`；生成物 26 files/291 lines；全部 PASS（余量很紧）。
- 冻结台账：0.80.0 重基线 `check-freeze` **130/130**（changed/missing/approved 空）、`check-assets` exit 0（31 checked、11 retired 既有）；9 个变更文件的 before/after 见 `audits/0.80.0/evidence/freeze-rebaseline.json`（install-scope、merge/authoring、rows curator/memory/merge/review/row-kit/runtime/skill-authoring）；`allowedPaths`/`allowedAssets` 空，无新豁免；workflow 冻结标签同步为 0.80.0。
- 最终 tarball（09:03 local，`overlay-040\packages\evolution\dist`）：runtime **877,119 B**（sha `766cf965…`）/ all **5,395 B**（`02c2b984…`）/ host **4,142 B**（`f358b035…`）；`prepare-release` 0 audit violation；`engines.dsh`/平台依赖精确 `0.4.0-rc.1`；sha256 见 `audits/0.80.0/evidence/sha256.txt`。CI Linux 重打包字节可能不同，发布后以 CI artifact 与 registry `npm pack` 绑定。
- 真实 0.4 宿主（隔离 `home-080-real`，all 12 行 + 本地 tarball/overrides；环境注入真实 key，不落盘）：
  - **最终候选**（877,119 B）真实模型全部通过：标准 preset deep epsilon 12.96s / nominate epsilon 7.93s；PTC 父会话 deep delta 52.95s（delta 已归档，正确报告不可加载）/ nominate epsilon 5.91s；chat 父会话 deep epsilon 9.37s / nominate epsilon 7.68s；merge pair zeta+eta→theta 4.13s 生成 `prop_56fbf32d…` 并 approve 应用 `tx_afec00…`；标准 deep zeta 95.5s（run_98fc，probe 输出被工具超时打断但 Vault completed）。逐条 run/child/trace 见 `evidence/real-model-traces.txt` 与 `evidence/final-candidate-*.log`。
  - **PTC 父会话回归的发现与修复**：在仍继承父 preset 的中间构建（876,896 B）上，PTC deep 子代理 `run_code → tools.skill` 使宿主事件循环卡死（HTTP 无响应，强制停宿主；run_2add 最终 failed 825,123 ms；`evidence/intermediate-build-PTC-hang-probe.log`）。最终修复：spawn 子代理显式 `agentPreset:'standard'`（不接 PTC 的 `run_code`/chat 工具过滤）+ 子作用域 `tools.restrict({deny:['pwsh','bash','terminal']})` **fail-closed**（restrict 缺失/抛错 → `JOB_UNAVAILABLE submit-tool-unavailable`，不启动模型步骤）。最终候选上 standard/PTC/chat 全部通过，最终候选成功 child 无 pwsh/bash/terminal/run_code 调用。
  - **最终候选 UI**：headless Chrome 1440×1100 打开「能力进化」工作台，`.evo-workbench`、导航 总览/技能库/记忆/变更与质量/运行与诊断 显示，0 console error（截图 `workbench-0.4.png`）；加载/导航冒烟，非 10 页全量（发布后 registry fresh 补）。
  - **host 形态**：`home-080-host` 安装最终 host tarball（依赖仅 host@0.80.0），3191 可启动（HTTP 401 即需 token）；`session/create {agentPreset:'standard'}` 返回 `agentPreset:'standard'`（标准 preset 存在），`skills refresh` imported=1。**边界发现**：host 形态按设计 `skills.catalog.enabled=false`，deep 子代理的 `skill(zeta)` 返回 unknown，模型转 `cordis_inspect`/`glob` 探索导致 180s 未完成且宿主无响应（`evidence/hostonly-deep-timeout.log`）；这是 host-only 无技能目录的既有形态限制，未定位/未修；host 形态发布后只验证安装/启动/8 行与 API，不对 host-only 深度任务作通过宣称。
- **未验/已知边界**：旧功能 0.4 全链路（aux 写/inject/notice/wake、审批/TTL、白名单写入、迁移器、10 页全量交互、desktop）未跑；真实模型预注册 A/B（≥20/类）未做；整套降级回退未实测；`merge pair` 仅最终候选 zeta/eta→theta 及之前构建 delta/gamma→epsilon；任务子代理固定 `standard` preset（若 profile roster 无 standard 会失败）；shell deny 仅 `pwsh`/`bash`/`terminal`，真实 terminal 工具名 `terminal_open|…|terminal_close` 与第三方 `cua` 工具未 deny（standard 默认不挂，额外插件 profile 可能暴露）；`run_code` 不可 deny 但 standard 子代理没有；host-only 深度任务上述限制；任务子代理仍可读/探索（glob 重工作区超时）。
- 发布前独立复核：见 `audits/0.80.0/RELEASE-EVIDENCE.md`（post-tag 回填）；实现期两轮评审 PASS WITH FIXES、P0=0；发布复核 P1（PTC 卡死、证据/工件失配、npm README 自相矛盾）均已按本节修复/重验；用户已明确批准发布。

## 0.78.0 历史记录（rc.5，发布后 2026-12-25）

- 当前发布：**0.78.0 已发布到 npm `next`**（2026-12-25；原生适配 DSH `0.3.0-rc.5`；GitHub Actions [run 51708157351](https://github.com/lmzhen/dsh-evolution/actions/runs/51708157351) 整体 `success`，OIDC trusted publishing / provenance；SLSA v1 attestations）。npm `latest` 仍为 **0.77.0**（DSH `0.3.0-rc.4` 用户固定 `0.77.0`）；rc5 用户安装 `@0.78.0` / `@next`。
- 发布提交 `1f22e6a950aa754d9467e689a00e81c30a753fc1`；annotated tag `v0.78.0` → tag object `2fd928df0ba7ae352c5f45b996a05359790b10f9`，发布成功后未移动；post-tag 仅文档/证据回填。
- 发布后验证：
  - **registry 字节/dist-tags**：三包 `next=0.78.0`、`latest=0.77.0`；registry tarball 与 CI `evolution-dist` artifact 逐字节一致 3/3（runtime 837,849 B / all 5,308 B / host 4,153 B；sha256 见 `audits/0.78.0/evidence/registry-verify.json`）。
  - **registry fresh 无豁免安装**（全新 `home-pub-078-all`/`-host`；真实 rc5 CLI + registry.npmjs.org）：all/host exit 0；profile deps 仅 all 或 host；installed runtime/all(或 host) 0.78.0 + `dsh-atomic-write`/`dsh-error` 0.3.0-rc.5；all/host `--dump-config` 1452/1435 行与 rc.4 fresh **0 diff**（12/8 行）。
  - **registry fresh Web**：空 Vault 首开技能库显示空态（0 技能、无 `读取失败`、0 console error；冷启动首次 probe 为 `加载中…`，随后加载完成）；clean Vault（只复制 state.db/skills、删除 `-shm`/`-wal`）rc5 宿主 3155：**29/29 PASS**、0 console error、57 API 请求、真实 longtask `[71,77,58]` max 77ms。
  - **host 形态**：registry fresh `home-pub-078-host` 启动 rc5 宿主 3156（token 页 HTTP 200；host 不装载客户端 UI）。
  - **边界**：0.78.0 无业务逻辑改动；未在 rc5 重跑设置页/configForms、真实模型/工具链、PTC/aux-review、迁移、桌面端；Issue 37 reporter 的 rc5 Desktop 验证待确认。migrator `migrate-v1-e2` 续期至 0.79.0（显式债务；零 waiver，G04 PASS）。
- 候选与门禁（tag 前；rc5 tag `dsh-v0.3.0-rc.5` @ `42235f12` 干净源码重建；注释/README 修复后再次重建）：
  - 全量测试：**626 tests / 626 pass / 0 skip / 0 fail**（`DSH_EVOLUTION_PLATFORM_SOURCE=<rc5-source>/packages`；release.yml 已加该 env；默认不设时 WP0 rc5 source anchor 1 skip）。
  - G01–G08：**8/8 PASS**（G05 live 12 checks @ rc5；G06 259 implemented / 6 equivalent / 95 deleted；G07 25/25；G08 3/3 tarballs，files 329/13/13，rows all=12/host=8）。
  - 预算：`src.total` 44,288 / 50,000；`tests.lines` 23,398；`scripts.lines` 7,404 / 8,000；freeze 130/130、assets 31 checked；ledger 单行 31,092 B。
  - 候选干净安装（lab 本地 registry 代理 4874，无豁免，全新 `home-final2-078-all`/`-host`）：installed runtime 与最终本地 tarball README/lib/client.js/lib/index.js/package.json SHA-256 一致；dump-config 与 rc.4 fresh 0 diff；候选 rc5 宿主 3153 首轮 29/29 PASS、longtask max 114ms。更早一次 09:54 尝试的首读 `读取失败`（pnpm 旧缓存 leaf、复制种子 `-shm`/`-wal`）在最终 clean install 与发布后 registry fresh clean Vault 均未复现，根因未定位，证据保留在 `audits/0.78.0/evidence/prior-attempt-first-load/`。
  - 独立复核：R1 NO-GO → 修复 → R2 NO-GO（仅文档）→ 修复/自查 → **R3 GO（P0=0/P1=0）**；报告与裁决在 `audits/release-0.78.0/`。
- 完整记录：`audits/0.78.0/RELEASE-EVIDENCE.md`、`audits/0.78.0/evidence/`（CI 工件、`registry-verify.json`、registry fresh 安装/日志、空 Vault 首读、clean Vault 29/29 截图/结果、candidate 证据）、`audits/release-0.78.0/`；Issue 回复：[Issue #37 comment 8053578058](https://github.com/lmzhen/dsh-evolution/issues/37#issuecomment-8053578058)（正文存档 `audits/0.78.0/ISSUE-37-REPLY.md`）。

## 0.73.0 历史记录（rc.4，发布后 2026-12-21）

- 当时版本：**0.73.0 已发布**（2026-12-21；npm `latest=0.73.0`；GitHub Actions [run 50714597638](https://github.com/lmzhen/dsh-evolution/actions/runs/50714597638)，整体 `success`，OIDC trusted publishing / provenance）。## 0.73.0 历史记录（rc.4，发布后 2026-12-21）

- 当时版本：**0.73.0 已发布**（2026-12-21；npm `latest=0.73.0`；GitHub Actions [run 50714597638](https://github.com/lmzhen/dsh-evolution/actions/runs/50714597638)，整体 `success`，OIDC trusted publishing / provenance）。
- release commit `0d2e4b7807ea4ad2b0500c49184d533afa64de2b`；annotated tag `v0.73.0` → tag object `8c184f99bfa854b1f3d08c985485d3d2e6fa3cd3`。tag 发布后不可移动；发布后文档/证据提交在 tag 之后。
- 0.73.0 是 **DSH `0.3.0-rc.4` 平台线原生适配 + 清债**：`chat` 预设工具过滤完全交给平台 `tool-registry-native` allow-list（不恢复旧 0.69 的预设名 deny-list）；`review.sessionScoped` 与 usage 共用公开 `tools.get(name, agent)` 可见性探针；确认超时改用原生 `userQuestions.ask({ timeoutMs })` / `ASK_TIMED_OUT`，删除自建 timer/scheduler；删除 `MemoryService.inactivePreset` 死选项与 row 重复 helper；门禁锚点扩充到 11 个并支持 live 校验。上一正式版 0.72.2（run 50638175848）已归档，其 tag/证据未动。
- 0.73.0 不声明独立七轴 review receipt（G10–G12 未重签）；不把 0.71.0–0.72.2 历史 receipt 冒充本版本。

## 0.73.0 验证结果（历史记录）

- 全量测试：CI Linux/Node 26.13.1 unit tests **650 tests / 648 pass / 0 fail / 2 skipped**（2 项可选平台源码 lane 未设 `DSH_EVOLUTION_PLATFORM_SOURCE`/`DSH_EVOLUTION_PLATFORM_NODE_MODULES`，与历史同类）。本地 Windows/Node 26.13.1：**650 tests / 649 pass / 1 fail**；唯一失败为 `migrate entry executes when invoked through an installed-bin symlink`，原因是 Node 26.13.1 在 Windows 上 `fs.symlink` 返回 EPERM（同用例在系统 Node 26.4 下 3/3 pass；CI Linux 同步骤成功）。
- 预算（CI G01）：src.total **41,281** / 50,000；src.client **6,973** / 7,500；tests **23,522** lines / 650 declared / 135 specs；scripts **7,978** / 8,000；函数最大 160 行、无 >100 行函数；G01 PASS。
- G01–G08：**8/8 PASS**（CI `evolution-gates` artifact `17402101774`，zip 3,571 B，SHA-256 `34375d245346aa943d9a3b37a6171775b2f5146c98d02f5f6299b823ea8f8af5`；`evidence/0.73.0-gates-ci.json`）。要点：G05 live anchors 11 checks / expected `0.3.0-rc.4` / 11 项均核验上游源码；G06 360 requirements = 260 implemented / 6 equivalent / 94 deleted / 0 pending；G07 **24/24** anchors killed；G08 3/3 tarballs / files 274/13/13 / rows all=12 host=8。本地 G01–G08 同样全 PASS（含 G05 live anchors；`D:\dsh\_lab\evolution-1.0\r96-rc4-build\gates-1-8-final.log`）。
- freeze：**84 files / 31 assets**，allowedPaths/allowedAssets 清空，changed/missing/approved 全空；本地与 CI freeze 步骤通过（ledger 已按 0.73.0 release tree 重建）。
- 0.73.0 新增回归测试：`confirm.test.ts` 验证 timeout 模式把 `timeoutMs` 交给 Host、转发 caller signal、`ASK_TIMED_OUT` → `timeout` → `SKILL_CONFIRM_TIMED_OUT`、`BAD_TIMEOUT` → unavailable，且普通 ask 不传 `timeoutMs`；`tool-events.test.ts` 新增 `chat` allow-list 隐藏家族工具、`standard`/`PTC`/`cordis` 可见时探针为 true；`rows.test.ts` 新增 `review.sessionScoped`：chat 式过滤下不自动复核，工具可见后恢复。`config-schema.test.ts` 校验 `review.sessionScoped` 注入/默认；`PARAM_CATALOG` 将旧 `sessionScoped` 映射回 `review.sessionScoped`（`params.view` 实测 `owner=review, source=row, value=true`）。
- 平台接口差异事实（0.3.0-rc.4 vs rc.2，实际下载两棵 npm 树逐文件哈希 + 上游 tag `dsh-v0.3.0-rc.4` 源码）：`dsh-tool-registry-native` 新增 `Config.allow` 过滤；`web-app`/`sdk-preset` 的 `chat` 预设 `allow:[web_search, web_fetch]`；`dsh-user-questions` 新增 `timeoutMs`/`ASK_TIMED_OUT`/`watchTimeout`/`holdTimeout`；`dsh-client-ui-approval`/`ui-user-questions` 增加倒计时；`dsh-working-directory-context` 新增 `required`；`dsh-tool-bash` 执行层 `description` 可选；CUA/app-cast 为不相关新增。客户端模块协议、slots/locale/configForms、commands/skills/systemPrompt/tools.register、session 事件与 React/Cordis/schemastery 未变。
- 公共 npm 工件以 CI `evolution-dist` artifact `17401873180`（zip 946,838 B，SHA-256 `fb0c6ae23ceeabb481dd479bbdb8de0794661562735303fe8dd5a0e207869180`）为准：runtime `936151 B` / `410f88c6…9f52`；all `5192 B` / `7b509a5c…2679`；host `4004 B` / `ae78750c…cdc8`；三包 registry `dist.integrity`（sha512）与 CI tarball 逐字节一致（`evidence/0.73.0-publish.json`）。
- 公共 npm 新装真机：全新隔离 `home-public-0730` 从公共 registry 安装 `@lmzhen/dsh-evolution-all@0.73.0` → exit 0，`@lmzhen/dsh-evolution@0.73.0` + all 均 0.73.0；`--dump-config` all 12 行；独立 `home-public-host-0730` 安装 host@0.73.0 → exit 0。真实 DSH rc.4 Web host（隔离端口 3099，TMP 指向 lab 可写目录）：启动日志仅 token 行，无 warning/error；`pluginInventory/list` 251 行中 evolution 12 行、启用且 active 11 行（`skill-health` 出厂 disabled）；`overview` 等只读 API `ok:true`；`params.view` 的 `review.sessionScoped` 为 `owner=review/source=row/value=true`。真实 headless Chrome（1440×900）打开 token URL 并点击「能力进化」：工作台完整渲染、3 次 `/api/evolution/v1/query` 均 200、`Runtime.exceptionThrown=[]`、无插件 console error；唯一 platform warning 为 `[connection] generation is not yet ready`（冷启动）；截图 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\public-ui.png`。证据：[RELEASE-EVIDENCE.md](../../audits/0.73.0-platform-rc4/RELEASE-EVIDENCE.md)、`evidence/0.73.0-*.json`。
- 与 0.72.2 的差异：新增平台兼容改造与 `review.sessionScoped` 自动复核门；`inactivePreset` 死选项删除；`confirm.ts` 自建 timer/scheduler 删除；`PARAM_CATALOG` 的 `sessionScoped` 从“removed”改回有效 `review.sessionScoped`（G06 记录因此从 259 implemented/95 deleted 变为 260/94）。纸面工作台 UI 源码/样式/冻结面行为不变（版本字面量 0.73.0 与 freeze ledger 重基线除外）。

## 沿用的安全/迁移覆盖

- 真实 VaultHome 写路径保护矩阵：pinned/background_review、protectedSkillNames/subagent、bundled 新 support、background pin 均由集成测试覆盖，G07 保护锚点指向真实写路径测试。
- 迁移：`plan/stage/verify/switch/rollback` 生命周期、活跃 run-owner 阻断、备份 manifest / receipt 篡改拒绝、pending memory proposal 导入并审批生效、`evolve-migrate` bin smoke 保留；`expiry-registry` 中 migrator 由 0.73.0 续到 0.74.0 并注明为显式债务（退役需单独数据兼容决策）。
- provider `skipIfBusy`/`waitMs`、`syncExternal` fast/hash 范围与非法 mode 拒绝、1.0 home 离线迁移演练保留。
- 0.72.x 的 UI/状态修复回归全部保留（技能描述两行、设置未接入禁用与拒绝草稿、审批过期动作与提示、记忆单位/超限、整理与维护通知、合并空串归一化、纸面工作台基线哈希）；0.73.0 新增原生工具可见性/自动复核门与原生超时确认回归。

## 已知剩余项 / 未声称

- **未用真实模型对话验证 `chat` 预设的工具清单**：chat 预设把家族工具隐藏、usage/自动复核跳过，已由 rc.4 源码（`tool-registry-native` allow、`chat.patch.yml`、README）、新增单测和 live `tools.get` 参数显示（`review.sessionScoped=true`）共同证明；真实模型回合的 usage/复核跳过行为待后续真机模型会话补证。
- `minimal` 预设当前没有平台 allow-list，因此家族工具按平台默认仍可见；如果产品要求 minimal 也隐藏家族工具，走平台预设 allow-list（原生机制），不在插件侧恢复预设名 deny-list。
- 公共新装为干净空 home；长描述折叠/展开、记忆写入内容、审批决策行（含过期）与暗色/980px 窄屏的 0.72.2 seeded 证据仍可参考（`audits/0.72.2-ui-redesign/screenshots/`），0.73.0 未重拍这些非本轮变更面。
- 桌面端按 DCR-G6-1 waived（用户 2026-11-18 Web-only 范围）；本版未做桌面安装器真机验收，也未重启/升级用户当前 Web/桌面宿主。
- 本地 Windows/Node 26.13.1 的 migrate bin 文件 symlink 测试受 Node 26.13.1 Windows `fs.symlink` EPERM 限制；CI Linux 同步骤通过。若要在本地全绿，用 system Node 26.4 跑该测试或使用 Linux/24.22.3。
- freeze ledger 已按 0.73.0 release tree 重建；后续任何 user surface 改动须重新同步审阅，不得以旧 allowed 清单放行。

## 发布前门槛

P0/P1 清零 → 全量测试/预算/结构/契约门禁全绿 → 版本/生成物/freeze 同步 → 不可移正式 tag → GitHub CI OIDC provenance 发布 → registry 字节/CI 工件反查 → public npm fresh profile 真机验收并归档。
