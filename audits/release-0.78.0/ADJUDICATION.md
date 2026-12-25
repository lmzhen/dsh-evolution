# 0.78.0 独立复核裁决（R1 → R2）

对象：`D:\dsh\dsh-evolution-1.0` 的 0.78.0（DSH 0.3.0-rc.5 平台线升级）发布候选。
R1 报告：`REVIEW-RELEASE-078-R1.md`（独立上下文，2026-12-25 09:38，P0=0 / P1=4 / P2=4，NO-GO）。
R2 报告：`REVIEW-RELEASE-078-R2.md`（修复后复核：P0=0 / P1=1（P1-2 文档未刷全）/ P2 若干，NO-GO）。
R3 报告：`REVIEW-RELEASE-078-R3.md`（最终签发：**GO；P0=0 / P1=0，无剩余阻断**；R2 的 P1-2 与 P2 已核关闭；clean install 缓存自查修正已独立验证）。

## 逐条处置

### P1-1（公共文档提前宣称已发布/复用旧证据）— 已修复（候选表述；发布后回填）

- tag 前所有当前文档改为 **“0.78.0 发布候选（未发布/未打 tag）；npm latest=0.77.0（rc4）；0.78 发 next（rc5）”**：`docs/README.md:27,60`、`docs/getting-started.md:24,49,53`、`docs/features.md:3,368`、`docs/developer/development.md:3`、三包 README:5。
- 删除把 r19/0.71.1 当 0.78 G09 的表述；明确候选 29/29 只覆盖改动预览/技能详情，不含设置页/configForms、真实模型、PTC、迁移、桌面端。
- tag 树包含 `audits/0.78.0/evidence/`（候选证据）与 `audits/release-0.78.0/`（独立复核+裁决）；registry fresh/CI/发布结果按 0.77 惯例在 **post-tag 文档提交**回填，不写入 tag。
- 裁决：有效。R2 复核文档表述与 tag 快照一致性。

### P1-2（Runbook/验收台账停在 0.73/0.71.1/rc.4）— 已修复

- `docs/developer/release-runbook.md` 顶部新增 `0.78.0 发布候选` 状态/证据/通道决策；通用 Runbook 的构建/打包/tag/发布校验指令更新到 0.78.0 / rc.5 / 626 tests / v0.78.0（保留 0.72.2 之前历史记录）。
- `docs/developer/verification.md` 顶部“当前版本与状态”改为 0.78.0 候选 + 当前证据；旧 0.73 内容明确标为历史。
- `docs/getting-started.md` 的 rc.4 overlay/host 句子更新为 rc.5；`docs/features.md` 锚点、`architecture.md` 当前统计/G05 12/G07 25、`scripts/README.md` G07 25、`gates.json` G04/G06/G07/G08/G09/G10 旧数字与 0.71.1 文案更新；保留历史 0.77/rc.4 记录与 `previousAnchor`。
- 裁决：有效。

### P1-3（npm 通道错位）— 已决策 **B：0.78.0 发 `next`，latest 保持 0.77.0**

- 理由：DSH npm `latest` 仍是 `0.3.0-rc.4`、rc.5 是 `next`；0.78.0 只支持 rc5。若直接发 latest，rc4 默认安装/更新会拿到不兼容版本（npm 不可 unpublish）。Issue 37 作者明确接受 `next` 预发布以测试 rc5。
- 机制：`platform-line.json` 增加 `"npmTag":"next"`（缺省 `latest`，随平台线切换改回）；`release.yml` 读取并输出 `npm_tag`，publish 使用 `--tag "$NPM_TAG"`，wait 步骤同时校验 `@next` 解析到 0.78.0；`verify-platform-contract`/G08 对 platform-line 新增字段兼容（G05/G08 已 PASS）。
- 文档：README/getting-started/features/development/包 README/runbook 均写明 **rc4 固定 `@0.77.0`（latest）、rc5 安装 `@0.78.0` / `@next`**；runbook 写明 promote（DSH rc5 转 latest 后经审批 `npm dist-tag add ...@0.78.0 latest`）与回滚（next 指回 0.77.0；不可 unpublish）。Issue 回复同口径，不称采用 caret/range。
- 裁决：有效；属于显式发布通道决策，非默认 latest。R2 复核 workflow 语法/逻辑。

### P1-4（候选不是干净安装、host 未验）— 已修复（本机干净安装 + 本地 registry 代理；真实 registry fresh 待发布后验）

- 本地 registry 代理 `audits/0.78.0/evidence/scripts/local-registry.mjs`：只提供尚未发布的 `@lmzhen/dsh-evolution@0.78.0` tarball 的 packument/tarball（其余请求转发 npmjs）；在 **全新 rc5 home**（仅预置 `.npmrc` 指向 lab 代理）用真实 rc5 CLI `plugin add file:<tarball> --save-exact --registry=http://127.0.0.1:4873/` 安装，**无 `allow-version`/无豁免、无手换目录**：
  - 缓存修正（自查）：首轮 clean install 复用 pnpm 旧 leaf 缓存（旧 runtime 837,738 B）；换全新代理 URL `127.0.0.1:4874` 重做于 `home-final2-078-all`/`-host`，代理日志记录 837,845 B tarball；installed runtime 的 README/lib/client.js/lib/index.js/package.json SHA-256 与最终 tarball 一致（见 `clean-install-env.txt`、`scripts/local-registry-requests.log`）。
  - all：`clean-all-install.log` exit 0；profile deps 仅 `@lmzhen/dsh-evolution-all` (file tarball)；installed runtime/all = 0.78.0，`engines.dsh=0.3.0-rc.5`；`dsh-atomic-write`/`dsh-error` = 0.3.0-rc.5；`--dump-config` 1452 行，与 rc.4 fresh all dump **0 diff**（12 行）。
  - host：`clean-host-install.log` exit 0；profile deps 仅 `@lmzhen/dsh-evolution-host`；runtime/host 0.78.0；平台依赖 rc5；`--dump-config` 1435 行，与 rc.4 fresh host dump **0 diff**（8 行）。
  - 证据：`clean-*-install.log`、`clean-*-dump-config.log`、`clean-install-env.txt`。
- 候选真机在**字节一致的最终干净安装 all home** + 隔离种子 Vault 上、rc5 宿主 3153 运行：**首轮即 29/29 PASS、0 console error、57 API 请求、longtask [114,55,68,78,59] max 114ms**（`final2-web/acceptance.log`）。更早一次尝试（09:54，首轮 clean 安装命中 pnpm 旧缓存、非最终 leaf；宿主 3152）曾首次加载技能库 `读取失败`（`prior-attempt-first-load/` 已如实归档），随后 probe 正常、重跑 29/29；最终 clean install 未复现，根因尚未定位（无 server/API/DB 错误日志）、未改代码；post-publish registry fresh 用全新 home + 干净 Vault（不复制 `-shm`/`-wal`）复验，若复现按 P1/回滚处理。
- 真实 registry fresh all/host 与发布后 Web 验收仍需在发布后完成（不能预发布完成），已在文档/证据中明确标为“待发布后回填”。
- 裁决：候选阶段 P1-4 已关闭到可实现的最大边界；发布后必须补 registry fresh 证据后 Issue 回复才引用“registry fresh 通过”。

### P2-1（旧计数/锚点/注释）— 已修复

- 9 个源码文件 25 处 `0.3.0-rc.4` 契约形状/注释→`0.3.0-rc.5`（仅注释，无逻辑改动）；重建后 626/626 pass、G01–G08 8/8、干净安装/候选真机通过。
- `docs/features.md` 锚点→rc5；`architecture.md` 44,288/23,398/7,404、G05 12、G07 25、G06 259/6/95；`packages/scripts/README.md` G07 25；`gates.json` G04/G06/G07/G08/G09/G10 旧数字/0.71.1 文案更新。
- 历史 0.77/rc.4 发布记录、`audits/`、`previousAnchor` 保留。

### P2-2（WP0 rc5 source anchor 被 skip）— 已修复

- `release.yml` 的 unit tests 步骤增加 `DSH_EVOLUTION_PLATFORM_SOURCE=${{ github.workspace }}/upstream/packages`；本地最终重跑 **626 tests / 626 pass / 0 skip / 0 fail**（`audits/0.78.0/evidence/full-tests.log`）。

### P2-3（expiry 续期到 0.79.0）— 保留为显式债务

- `expiry-registry.json` 的 migrator `migrate-v1-e2` 续期至 0.79.0（零 waiver，G04 PASS）；release notes/runbook 与 Issue 回复说明这是为 0.78.0 续期一版的显式债务，不称“无承诺变化”。

### P2-4（证据留痕/覆盖边界）— 已补

- `clean-install-env.txt` 记录 rc5 CLI 版本、Node、安装 home/profile deps、installed @lmzhen/平台依赖版本、无豁免、本地代理说明；`host-start.log` 归档宿主启动输出（token 脱敏）；`final-web/acceptance-first-fail.log` 保留首轮失败；`final-web/acceptance.log` 最终 29/29；范围明确仅改动预览/技能详情。
- freeze ledger 保持单行 compact（31,092 B，130 files）；变更 10 文件（install-scope + 9 注释文件）记录于 `audits/0.78.0/evidence/freeze-rebaseline.json`。更新脚本已改为 compact 写回（`D:\dsh\_lab\rc5-audit\update-freeze-ledger2.mjs` 不随仓库发布，但记录于 lab 审计）。

## 最终产物与验证汇总（R3 签发基线）

- 平台线：`platform-line.json` version=floor=cohort=`0.3.0-rc.5`，previousAnchor=`0.3.0-rc.4`，npmTag=`next`；三包 `0.78.0`、`engines.dsh="0.3.0-rc.5"`；`release-common`/`install-scope`/`gen-registry`/`expiry-registry`/`verify-platform-contract`/`gates`/`contract test`/docs 同步。
- 构建：rc5 tag `dsh-v0.3.0-rc.5`（42235f12）干净 `D:\dsh\_lab\rc5-source`；`build-lib` exit 0；`prepare-release` 产出 runtime **837,845 B**、all **5,308 B**、host **4,153 B**。
- 门禁：**626 tests / 626 pass / 0 skip / 0 fail**；G01–G08 **8/8 PASS**（G01 budget 0 violations；G05 live 12 checks；G06 259 implemented/6 equivalent/95 deleted；G07 25/25；G08 3/3 tarballs，files 329/13/13，rows all=12/host=8）；freeze 130/130、assets 31 checked；`gen --check`、`verify-generated`、`verify-expiry` PASS。
- 干净安装（lab 本地 registry 代理 4874、无豁免、全新 rc5 home `home-final2-078-all`/`-host`）：all/host exit 0；profile deps 仅 all/host；installed runtime 的 README/lib/client.js/lib/index.js/package.json SHA-256 与最终 tarball 一致；平台依赖 `dsh-atomic-write`/`dsh-error@0.3.0-rc.5`；dump 1452/1435 行与 rc4 fresh **0 diff**（12/8 行）；代理日志记录 packument + 837,845 B tarball。（此前首轮 clean install 命中 pnpm 旧缓存的问题已自查并以新代理端口重做修正；旧记录保留于 `prior-attempt-first-load/`。）
- 候选真机：最终干净安装 all home + 隔离种子 Vault、rc5 宿主 3153、Chrome 1440×900：**首轮 29/29 PASS、0 console error、57 API 请求、longtask [114,55,68,78,59] max 114ms**（`final2-web/`）。更早一次（09:54、首轮旧缓存 clean 安装）曾首次加载 `读取失败`，最终 clean install 未复现、根因未定位，证据保留；发布后 registry fresh 用全新 home + 干净 Vault（不复制 `-shm`/`-wal`）首开技能库复验。
- 独立复核：R1（NO-GO）→ 修复 → R2（NO-GO，仅 P1-2 文档未刷全 + P2）→ 修复/自查修正 → **R3 GO（P0=0 / P1=0）**。
- **发布后必做（未完成前不得称已通过）**：tag/CI build+publish、审批 `npm-publish`、确认 `next=0.78.0` 且 `latest=0.77.0`、registry tarball 字节=CI dist、真实 registry fresh all/host 无豁免安装 + clean Vault 首开技能库 + host 启动/Web 验收、post-tag 文档与 `audits/0.78.0/RELEASE-EVIDENCE.md` 回填、回复 Issue 37（精确 pin 非 caret；rc4 固定 0.77.0；不称桌面/全工具链已验证）。


## 发布后回填（2026-12-25 完成）

- tag/CI：`v0.78.0` → tag object `2fd928df0ba7ae352c5f45b996a05359790b10f9` → commit `1f22e6a950aa754d9467e689a00e81c30a753fc1`；GitHub Actions run [51708157351](https://github.com/lmzhen/dsh-evolution/actions/runs/51708157351) 整体 success（build `159845563587`、publish `159846852933`）；`npm-publish` environment id `20016144300` / deployment `8834693462` 按用户指令批准；OIDC/provenance（SLSA v1）。
- dist-tags / 字节：三包 `next=0.78.0`、`latest=0.77.0`；registry = CI dist 字节一致 3/3（runtime 837,849 B / all 5,308 B / host 4,153 B）；证据 `audits/0.78.0/evidence/registry-verify.json`、`registry/`、`ci-dist/`、`ci-run.json`。
- registry fresh 无豁免：`home-pub-078-all` / `-host` 从 registry.npmjs.org 安装 exit 0；installed runtime/all(或 host) 0.78.0 + 平台依赖 rc5；profile deps 仅 all/host；dump-config 1452/1435 行与 rc4 fresh 0 diff（12/8 行）。
- registry fresh Web：空 Vault 首开技能库显示空态无读取错误（冷启动首次 probe 为加载中，随后加载完成）；clean Vault（仅复制 state.db/skills、删除 `-shm`/`-wal`）29/29 PASS、0 console error、57 请求、longtask max 77ms；host 形态启动 token 页 200。
- Issue 37 已回复 comment `8053578058`，请 reporter 在 rc5 Desktop 确认，issue 保持 open；3080 未动；实验宿主/代理已停。
- 发布记录：`audits/0.78.0/RELEASE-EVIDENCE.md` §7–§9、runbook/verification 已更新；tag 未移动（post-tag 仅文档/证据提交）。
