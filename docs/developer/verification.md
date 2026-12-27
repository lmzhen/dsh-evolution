# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。最后更新：2026-12-28（0.80.0 候选，DSH 0.4.0-rc.1，未发布）。

## 0.80.0 候选（当前工作树，未发布）

- 范围：DSH 平台线 `0.3.0-rc.5` → `0.4.0-rc.1`；三包版本 `0.80.0`（根/三包/`RELEASE_VERSION`/`FAMILY_VERSION`/expiry registry 同步）；内部执行层由 `src/agency/` 取代旧 `src/jobs/`，旧 `jobs/` 文件/旧 `VaultRunStore` 路径/旧测试全部删除，生命周期算法为旧 JobManager 的行为保持等价搬迁（含两处旧缺陷修复）；无产品命令/配置/页面/工具动作的主动增删。证据总览：`audits/0.80.0/IMPLEMENTATION-EVIDENCE.md` 与 `audits/0.80.0/evidence/`。
- 完整测试：**653 tests / 653 pass / 0 fail / 0 skip**（`D:\dsh\_lab\evolution-1.0\final-tests.log` → `audits/0.80.0/evidence/full-tests.log`）；基线 0.79 在 0.4 依赖下 637 pass。
- 门禁（G01–G08，`--only` + `--dist`）：**8/8 PASS**（G01 预算、G02 结构、G03 生成物、G04 过期登记、G05 0.4 平台契约/锚点、G06 parity、G07 mutation 25/25、G08 release artifacts 3/3 tarballs；`audits/0.80.0/evidence/gates-G01-G08.log`）。`run-gates --skip-tests --allow-pending` 的 `doc-links` 步骤 **PASS**（13 docs / 92 links / 0 broken）。G09–G12 为发布后/打 tag 后的发布期门禁，候选阶段未执行：G09/G10/G12 `CANNOT-DECIDE`；G11 因仓库内历史 `evidence/release-evidence.json`（0.71.1）被默认发现而 FAIL，属于既有历史证据夹具，不代表 0.80.0 发布证据已签。不要用 G11 的旧文件冒充 0.80.0 证据或发布。
- 预算实测：`src.total=45,904/50,000`（`agency=1,246/1,500`、`rows=1,498/1,500`、`platform=4,000/4,000`、`shared=2,709/2,712`、maxFile 598/600）；`tests.lines=24,255/55,000`、139 specs；`scripts.lines=7,404/8,000`；`fn.ge80=30/30`；生成物 26 files/291 lines；全部 PASS（余量很紧：新增源码前先看 G01）。
- 构建/打包：在 `D:\dsh\_lab\evolution-1.0\overlay-040`（upstream `dsh-v0.4.0-rc.1` 精确树 + 已安装依赖）执行 `ci-overlay --no-clean` → `build-lib` → `prepare-release --version 0.80.0`（0 audit violation）；最终 tarball：runtime 876,965 B / all 5,512 B / host 4,217 B；sha256 见 `audits/0.80.0/evidence/sha256.txt`；`prepare-release` 将 `engines.dsh` 写成 `0.4.0-rc.1`、平台依赖写成精确 `0.4.0-rc.1`。最终 hardened artifact 已重装到 `home-080-real`：对 delta 活跃技能重跑 deep review（14.8s）/curator nominate（17.4s）成功；merge pair/approve 在最终打包前的候选构建上通过（最终构建再改错误归一化/工具 host/旧缺陷/提示词/shell deny 加固，未重跑 merge pair）。
- 隔离真机（0.4.0-rc.1 CLI，全新 `home-080-real`，all tarball + profile overrides 指向本地 runtime tarball）：安装 exit 0、installed runtime/all 0.80.0；`/evolution doctor`、`params`、`review.view`/`curator.view`/`diagnostics.view`/`overview` 等 200；`/evolution merge scan`、`/evolution curator run` 正常；`all` 12 行（doctor 列出 12 行）。`home-080-host` 全新安装 host tarball exit 0，依赖仅 host@0.80.0，dump-config 仅 8 行 runtime/能力行、无 UI。
- 真实模型三任务（隔离宿主 3190，`DEEPSEEK_API_KEY` 由环境注入，不落盘；真实 `deepseek-official` 默认模型）：
  - `/evolution review --deep --skills alpha`：**成功**（两次；5.5s / 10.9s；`深度复核完成（run_run_…）` + findings；run_db42 子会话 9ea54e8e trace 为 `skill` → `skill_manage inspect` 被旧规则拒 → `evolution_job_submit` accepted；run_261 子会话 1c43b57e trace 为 `skill` → `submit` accepted）。日志 `evidence/real-model-deep-review.log`，逐条 trace 见 `evidence/real-model-traces.txt`。
  - `/evolution curator nominate alpha`：**成功**（8.6s；`整理提名完成（run_run_…）` + nomination；run_9ed 子会话 bfc57e94 trace 为 `skill` → `submit` accepted）。日志 `evidence/real-model-curator-nominate.log`。
  - `/evolution merge pair alpha beta --target gamma --mode create-umbrella`：**成功**（11.5s；`merge pair：已生成待批合并 Proposal（prop_51fe6cf9926b48cd）`；run_20b5 子会话 fbc45f3d trace 为 `skill alpha` → `skill beta` → `submit` accepted；proposal 落库；随后 `/evolution merge approve prop_51fe…` 输出 `合并计划已应用（tx …）`）；日志 `evidence/real-model-merge-pair.log`、`evidence/real-model-merge-approve.log`。说明：首次合并冒烟因手写外部技能未带 managed 标记返回 `PROTECTED`（旧保护规则预期行为），用测试种子把 alpha/beta 标为 managed 后通过。
  - 最终 artifact（alpha 已归档后新建 delta 活跃技能）重跑：refresh imported=1 → `/evolution review --deep --skills delta` 成功（加 shell deny 前 12.7s，最终 hardened artifact 14.8s）→ `/evolution curator nominate delta` 成功（6.2s / 最终 hardened 17.4s）；日志 `evidence/real-model-deep-hardened.log`、`evidence/real-model-nominate-hardened.log`、`evidence/real-model-deep-final-artifact.log`、`evidence/real-model-nominate-final-artifact.log`、`evidence/real-model-refresh-final.log`。此前最终 artifact 上对已归档 alpha 的 deep/nominate 也均成功提交（模型正确报告不可加载；日志 `evidence/real-model-deep-alpha-archived.log`、`evidence/real-model-nominate-alpha-archived.log`）。
- 真实 0.4 Web UI 冒烟（headless Chrome，all 形态）：登录/token 成功，打开「能力进化」工作台，DOM `.evo-workbench` 存在，导航显示 总览/技能库/记忆/变更与质量（复核、待我确认、合并建议、自动整理）/运行与诊断（维护、健康检查、诊断与参数），0 console error；截图 `evidence/workbench-0.4.png`、`evidence/home-0.4.png`。
- **已知观察/未验证边界（不得在发布说明中省略）**：
  - 首次在真实模型上跑 `curator nominate` 时（run_08c9，子会话 f7694805），模型先调用被旧规则拦截的 `skill_manage inspect/review/list`，随后并行调用 `pwsh` + `glob` 探索工作区；该调用在隔离宿主上导致事件循环卡住（宿主进程高 CPU、子会话停在 `pwsh` tool/call，无 tool/result），只能强制停宿主。未定位是平台 0.4 `pwsh`/沙箱/审批还是该命令/工作区所致；旧 0.79 子代理同样继承父工具面，不能断言这是 0.80 新引入；独立复核认为不归因 agency 代码。已加两层缓解：①任务 prompt 要求用平台 `skill` 工具取证、不要用 `skill_manage`/shell 工具探索；②`OutcomeInjector` 在任务子代理作用域调用 `tools.restrict({deny:['pwsh','bash','terminal']})`（内部安全收紧，best-effort 失败静默回退 prompt）。最终 hardened artifact 在标准 preset 下真实模型 deep/nominate 成功（14.8s/17.4s）；**仍未验证**：chat/PTC 预设下 `run_code` 或其它壳工具是否能绕过 deny、restrict 是否可能被平台静默忽略未知名称、PTC 中提交工具可见性；独立复核列为发布前 P1，已缓解但未全关。
  - 仅完成三任务的真实模型冒烟（deep/curator 各 2 次、merge pair 1 次成功；另有若干失败/前置失败）；未做旧 0.79/0.3.0-rc.5 与新 0.80/0.4.0-rc.1 的预注册 A/B、未做多轮重复统计。
  - 旧功能全链路 0.4 前置门未全跑：自动复核 aux 写/inject/notice/wake、审批/TTL/mergeApproval、白名单开启写入、PTC、迁移 CLI、10 页全量 UI 交互、host 形态启动（仅安装/dump-config）、desktop 均未在 0.4 真机验证；已有单测 653 全绿 + 部分真机命令/API/UI 冒烟，但不能据此声称“旧功能 0.4 全链路皆已证明”。
  - 回退：未在 0.3.0-rc.5 + 0.79 上实测读取 0.80 产生的 run/子代理会话/Vault；schema 未改，按设计应兼容，但需实测；整套降级/恢复备份仍是回退口径。
  - 发布：**未发布到 npm、未打 tag、未签独立发布复核/七轴 receipt、未做 registry fresh（0.80.0 不存在于 registry）**；发布前需要用户批准与上述剩余验证。
  - 实现阶段独立只读复核（2 个评审：正确性/保持与债务）：均 **PASS WITH FIXES**、无 P0；已修：平台编码非 EvolutionError 启动异常归一化 `JOB_UNAVAILABLE`（run 行与抛出错误一致）、`evolution_job_submit` 声明 `host:'independent'`、run-store 更新单点失败本地 waiter 落定（旧 JobManager 同病，顺手修复）、prompt “exactly once/再调”措辞统一、证据 trace 与文档数字校准；仍未关：任务子代理 shell 卡死（P1，需收窄工具或用户书面接受并测预设）、v7“去旧骨架”表述已在 §11 修正为“行为保持等价搬迁”、旧功能 0.4/A-B/回退/merge 最终 pair 未验。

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
