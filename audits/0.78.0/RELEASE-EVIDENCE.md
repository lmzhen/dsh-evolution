# 0.78.0 发布证据（DSH 0.3.0-rc.5 适配）

> 状态：**候选（tag 前）**。CI / npm 发布 / registry fresh 验收结果将在发布后回填本文件（post-tag 文档提交，不移动 tag）。tag 树中的本文件只声称已经发生的候选事实；未发生的结果明确标为“待发布后回填”。

## 1. 任务与平台线决策

- 请求：用户“发新版本升级适配 rc5，并在完成后回复 Issue37”；Issue 37（xiongjian123）报告 DSH Desktop 0.3.0-rc.5 拒绝 0.77.0（`engines.dsh:"0.3.0-rc.4"`），要求声明并测试兼容 rc5 的版本。
- 前置分析：`audits/rc5-compat/REPORT.md`（commit `1c1341825`）：rc4→rc5 472 文件 = 450 个仅版本行 package.json + 22 个 tool-pwsh/ui-tool/webworker/测试/快照；插件消费面 12 anchors 无代码变化；原样 0.77.0 被 rc5 门禁拒绝；豁免后 29/29 通过。
- 本版：三包 `0.78.0`，`engines.dsh:"0.3.0-rc.5"`（meta-bundle + leaf 一致，精确 pin，沿用项目“只声明已验证精确 cohort”策略；不采用 caret，避免放行未验证 rc.6/0.3.0 final）。
- **发布通道（显式决策 B）**：DSH npm `latest` 仍是 `0.3.0-rc.4`、rc.5 是 `next`；0.78.0 仅支持 rc5，为避免 rc4 默认安装/更新拿到不兼容版本，`platform-line.json` 设 `"npmTag":"next"`，`release.yml` 以 `--tag next` 发布并校验 `@next`→0.78.0；**npm `latest` 保持 0.77.0（rc4）**。rc4 用户固定 `@0.77.0`；rc5 用户安装 `@0.78.0` / `@next`。DSH rc5 转 latest 后经审批 promote 或发下一版；回滚仅能改 dist-tag（npm 不可 unpublish 0.78.0）。
- 版本/平台声明：root package.json、三包 package.json、`release-common.RELEASE_VERSION`、`install-scope.FAMILY_VERSION`、`gen-registry.familyVersion`、`expiry-registry`（target 0.78.0，migrator 续期至 0.79.0 显式债务）、`verify-platform-contract.PLATFORM_VERSION`、`gates.json`、contract tests、docs/READMEs、freeze ledger。
- 无业务逻辑改动：仅版本常量、契约形状注释（25 处 rc4→rc5）、测试名、声明/文档/ledger；rc4→rc5 平台消费面无代码变化。

## 2. 本地候选构建（rc5 精确 tag 源码）

- 平台源码：`dsh-v0.3.0-rc.5` = commit `42235f1263a2e7bd2e07617d27f498dcbb77a261`（`D:\dsh\_lab\rc5-source`，干净 worktree）；Node `v26.15.1`、pnpm `11.28.5`（CI 用 Node 26.13.1）。
- `pnpm install --frozen-lockfile` exit 0；`pnpm exec tsx scripts/compile-referenced-projects.ts host-libraries` exit 0；`ci-overlay --upstream rc5-source --family packages`；overlay 依赖安装 exit 0；`node packages/evolution/scripts/build-lib.mjs` exit 0；`prepare-release --scope @lmzhen --version 0.78.0` exit 0。
- 最终产物（注释/README 修复后重建）：runtime `lmzhen-dsh-evolution-0.78.0.tgz` **837,845 B**；all `lmzhen-dsh-evolution-all-0.78.0.tgz` **5,308 B**；host `lmzhen-dsh-evolution-host-0.78.0.tgz` **4,153 B**；日志 `evidence/build.log`、`evidence/pack.log`。

## 3. 候选门禁与测试（最终产物）

- 全量测试：**626 tests / 626 pass / 0 skip / 0 fail**（`DSH_EVOLUTION_PLATFORM_SOURCE=D:\dsh\_lab\rc5-source\packages`；release.yml 已加该 env；不设时 WP0 rc5 source anchor 1 skip）——`evidence/full-tests.log`。
- G01–G08：**8/8 PASS**（`evidence/gates-G01-G08.log` / `.json`）：
  - G01 budget PASS（0 violations；`src.total` 44,288/50,000、`tests.lines` 23,398、`scripts.lines` 7,404/8,000；1 pending section 为非阻断输入项）；
  - G02 structure PASS；G03 generated PASS；G04 expiry PASS（target 0.78.0，migrator 0.79.0，零 waiver）；
  - G05 platform contract PASS：**platform anchors platform-source (12 live checks) @ 0.3.0-rc.5**；rows all=12/host=8；client envelope=true；
  - G06 parity PASS：259 implemented / 6 equivalent / 95 deleted / 0 pending / 0 violations；
  - G07 mutations PASS：**25/25 anchors killed**；
  - G08 release artifacts PASS：3/3 tarballs；files 329/13/13；rows all=12/host=8。
- `freeze`：130/130（version 0.78.0，changed/missing/approved 空；10 个变更文件均为 install-scope + 9 注释文件，`evidence/freeze-rebaseline.json`）；`assets` 31 checked，exit 0（`evidence/freeze-check.json`、`assets-check.json`）；`gen --check`、`verify-generated`、`verify-expiry` PASS。
- 冻结 ledger 保持单行 compact（31,092 B；scripts 预算 7,404/8,000）。

## 4. 候选干净安装（全新 rc5 home，无豁免；本地 tarball + lab 本地 registry 代理）

- 目的：0.78.0 依赖尚未发布的 leaf `@lmzhen/dsh-evolution@0.78.0`；用 `evidence/scripts/local-registry.mjs` 本地代理只提供该 leaf tarball/metadata，其余请求全部转发 `registry.npmjs.org`；`.npmrc` 仅指向该 lab 代理；**无 `allow-version`、无豁免、无手换目录**。真实 registry fresh 安装将在发布后验证。
- 缓存修正：首次 clean 安装使用的代理 URL 曾被 pnpm 复用旧 leaf 缓存（旧 runtime 837,738 B）；改为全新代理 URL `127.0.0.1:4874` 重做（`home-final2-078-all`/`-host`），代理日志记录 packument + **837,845 B** tarball 请求（`evidence/scripts/local-registry-requests.log`），installed runtime 的 README/lib/client.js/lib/index.js/package.json SHA-256 与最终 tarball 全部一致。以下为修正后的最终证据。
- all（`home-final2-078-all`，全新；`evidence/clean-all-install.log`）：`dsh plugin --profile web add file:.../lmzhen-dsh-evolution-all-0.78.0.tgz --save-exact` **exit 0**；profile deps 仅 all；installed runtime/all 0.78.0、`engines.dsh=0.3.0-rc.5`；`dsh-atomic-write`、`dsh-error` = 0.3.0-rc.5；`schemastery` 3.20.1；`--dump-config` exit 0、**1452 行**，与 rc.4 fresh all dump **0 diff**（12 行）。
- host（`home-final2-078-host`，全新；`evidence/clean-host-install.log`）：exit 0；profile deps 仅 host；runtime/host 0.78.0；平台依赖 rc5；`--dump-config` exit 0、**1435 行**，与 rc.4 fresh host dump **0 diff**（8 行）。
- 环境与版本留痕：`evidence/clean-install-env.txt`；代理脚本/请求日志/leaf packument 源：`evidence/scripts/local-registry.mjs`、`local-registry-requests.log`、`runtime-078-pkg.json`；安装日志/配置 dump：`clean-all-install.log`、`clean-host-install.log`、`clean-all-dump-config.log`、`clean-host-dump-config.log`。

## 5. 候选 rc5 宿主真机（干净安装后的 all home + 隔离种子 Vault）

- 环境：`DSH_HOME=home-final2-078-all`（上述字节一致的最终干净安装）+ 复制隔离种子 Vault `reading-accept-20261223/home/evolution`；rc5 宿主 `--profile web --port 3153`；Chrome headless 1440×900；同一份 `cdp-accept-changes.mjs`（29 项改动预览/技能详情验收）。
- **最终干净安装首轮即通过**：**29/29 PASS、0 FAIL、57 个 evolution API 请求、0 console error、exit 0**；真实 PerformanceObserver longtasks `[114,55,68,78,59]` ms，max 114ms≤200ms；`edit.closeFocus`、`meta.otherOnly` 等通过。证据：`evidence/final2-web/acceptance.log`、`acceptance-results.json`、`shots/`。
- 更早一次尝试（09:54，首轮 clean 安装命中 pnpm 旧缓存、installed leaf 非最终 tarball；宿主 3152）首次加载技能库出现 `读取失败`，随后 probe 正常、重跑 29/29 通过；证据保留在 `evidence/prior-attempt-first-load/`（`acceptance-first-fail.log`、`failure-select.png`、重跑日志）。在字节一致的最终 clean install 上未复现；根因尚未定位（无 server/API/DB 错误日志），未改代码。发布后 registry fresh 用全新 home + 干净 Vault（不复制 `-shm`/`-wal`）先打开技能库复验，若复现按 P1/回滚处理。
- 边界：29/29 只覆盖改动预览/技能详情，不含设置页/configForms、真实模型/工具链、PTC/aux-review、迁移、桌面端。
- 端口 3152/3153 宿主均已停；3080（0.76.0，PID 232160）全程未动。

## 6. 独立复核与裁决

- R1：`audits/release-0.78.0/REVIEW-RELEASE-078-R1.md`（P0=0 / P1=4 / P2=4，NO-GO）。
- 修复与裁决：`audits/release-0.78.0/ADJUDICATION.md`；R2：`audits/release-0.78.0/REVIEW-RELEASE-078-R2.md`（见最终签发）。

## 7. 发布执行（待发布后回填）

- 待回填：release commit/tag、GitHub Actions run/build/publish job、`npm-publish` environment 审批、dist-tags（`next=0.78.0`、`latest=0.77.0`）、registry tarball 字节=CI dist、真实 registry fresh all/host 安装 + dump 12/8 行 + 启动/Web 验收、Issue 37 回复链接。
