# Evolution 0.75.0 发布证据

- 日期：2026-12-22（Asia/Shanghai）
- 仓库：`D:\dsh\dsh-evolution-1.0`，分支 `evolution-1.0`；上一发布 `v0.74.0`（`aa8f3042d`）
- 平台线：DSH `0.3.0-rc.4`（未变；`platform-line.json` version/floor/cohort 不变）
- 状态：**已发布并验收完成。** 0.75.0 由用户指令经 tag `v0.75.0` GitHub Actions 发布到公共 npm，并通过公共 registry fresh-install 与 rc.4 real-host smoke；发布后另以公共 npm 0.75.0 在 seeded home 上补做真实宿主 provenance/同轮分组 UI 截图验收（§6；tag 未移动）。

## 1. 本版内容（`v0.74.0..` 未发布提交）

- **Skill 修改轮次 provenance（Phase 1）与最小同轮可见性**（`e1ccd5b3a`）：只采集实际执行作用域——agent turn `(sessionId, turn)` / run 型复用 `tx.runId`；als 仅包 `#executeAux`；`legacy.tx.meta` 单条合并；proposal-mediated 永不成组只带标签；旧/缺失不猜。客户端按不透明 groupKey + 同 label 连续 ≥2 行成组，组头「{来源} · 可见 N 个正文版本」，support 不参与；段 key/组头 id 用稳定 `group:<first.v>`。
- **Round 1 代码复核修复**（`0806a50f4`）：修复 P1 段 key/DOM id 重复与 `aria-labelledby` 错指、同轮标签变化不合并、未知来源标签回退「来源未记录」、窄屏来源标签换行、英文 `批准后生效` → `Applied after approval`；tracker 用真实 `message.toolCallId` 清理映射、`rootCallId` 未命中回退 `callId`、`turn/end` 清空后删除空会话并加 4096 异常会话上限；新增 route 级 `approval.restage` 来源测试。见 `CODE-REVIEW-ROUND-1.md`。
- **Skill 复核提示词整理**（`d605d6732`、`971a6f900`、`b8157e427`）：按执行顺序把范围/信号/排除/先读后写提前，内容放置与安全边界后置；删除无生产者的 `[oversize]` 悬空指引；两轮盲评均支持新顺序（位置标签互换）；撤回了损失 coding 精确性的泛化，只保留等长 `debugging`→`troubleshooting` 一处。
- **包含前批未发布 UI P2 修复**（`8be4c3c51`）：0.74 验收发现的 9 项 P2 根因修复进入本版。
- 文档：`audits/skill-history-sessions/` 设计/评审/复核归档；`docs/developer/release-runbook.md` 待发布后更新 0.75.0 记录。

## 2. 版本与发布面同步

- 版本 `0.75.0`：根与三包 `package.json`、`release-common.mjs` `RELEASE_VERSION`、`install-scope.ts` `FAMILY_VERSION`、client contract test、`gen-registry.json` `familyVersion`、`expiry-registry.json` `targetVersion`、`.github/workflows/release.yml` freeze 步骤标签。
- G04 到期债：`migrate-v1-e2` 续期 `expires 0.75.0 → 0.76.0`（显式记录为 0.75.0 发布债；保留 0.69–0.72 home 离线迁移路径，不做 data-compat 退役决定）；`targetVersion=0.75.0`。
- freeze ledger 按 0.75.0 发布树重建：122 files（locale 8 / ui-i18n 77 / prompts 7 / entry 3 / platform 9 / rows 12 / contracts 6），assets 31，`allowedPaths=[]`、`allowedAssets=[]`。

## 3. 本地预检（2026-12-22，Windows，rc.4 lab overlay）

- overlay：`ci-overlay.mjs --upstream …\r96-rc4-build\upstream-rc4` 成功（17 family aliases，platform line rc.4）。
- 构建：`build-lib` exit 0（`evolution:32.js evolution-all:1.js evolution-host:1.js`；client body 768,596 B）。
- 打包：`prepare-release --scope @lmzhen --version 0.75.0` OK；本地候选 tarball：runtime 796,995 B / all 5,284 B / host 4,091 B（最终以 CI artifact 为准）。
- 全量单测：**606 tests / 606 pass / 0 fail / 0 skipped**（147.9 s，`packages/evolution/evolution/tests/**/*.test.ts`）。
- 门禁 G01–G08：**8/8 PASS**（`075-gates.json`）
  - G01 budget exit 0：src total 42,234 / 50,000；shared 2,707 / 2,712；rows 1,499 / 1,500；client 7,557 / 10,000；scripts 7,393 / 8,000；tests 22,697 lines / 606 declared / 133 specs；over100 0；ge80 27 / 30；overlay 无 docs 目录，docs-budget 为既有 pending 信息项（不影响 PASS）。
  - G02 structure exit 0；G03 generated exit 0；G04 expiry exit 0（migrator 续至 0.76.0）。
  - G05 platform-contract exit 0：11 live checks @ `0.3.0-rc.4`，rows 12/8，client envelope true。
  - G06 parity exit 0：260 implemented / 94 deleted / 0 pending / 0 violations。
  - G07 mutations exit 0：25/25 anchors killed（85.3 s）。
  - G08 release-artifacts exit 0：3/3 tarballs；files 313/13/13；rows all=12 / host=8。
- freeze：repo 根 `check-freeze` 122 checked / 0 changed / 0 missing / 0 approved；`check-assets` 31 checked / 0 changed / 0 missing / 0 approved。
- 说明：上述本地预检在 rc.4 overlay 上执行；freeze/assets 在 repo 根执行（CI 同样在 overlay 前对 repo 根执行）。

## 4. 发布前边界/未声称

- 真实宿主中对新增 Skill 历史 provenance / 同轮分组 UI 的验收：**发布后已用公共 npm 0.75.0 在 seeded home 上补做截图验收（§6）**；此前发布准备阶段仅有单测/构建/API route 级测试，没有 seeded 界面截图。仍未做交互式 CUA 真机验收。
- 桌面端安装器真机验收沿用 web-only 口径；未重启或升级用户当前 Web/桌面宿主。
- 0.75.0 不声明独立七轴 review receipt；独立子智能体审查为 Round 1 后端/UI 两个新上下文只读复核 + 提示词两盲评，均在归档记录中。
- `evidence/` 下 0.71–0.74 旧版 artifact 保留为历史，不改写。

## 5. CI 发布与 registry 验收（2026-12-22）

- **发布身份**：发布提交 `12da00e649a087c39053f04b6c7b8951dc59acb7`（`evolution-1.0`）；annotated tag `v0.75.0` → tag object `e372a4a314c381407c2a773225434ca650698a1d`，绑定该提交；tag 自成功发布起不可移动。
- **CI**：GitHub Actions [run 50955438200](https://github.com/lmzhen/dsh-evolution/actions/runs/50955438200) 整体 `success`（event push tag `v0.75.0`，created `2026-12-22T02:35:57Z`，updated `02:46:05Z`）。
  - `build + verify release` job `157304850358`（`02:36:04Z–02:39:45Z`）：success。
  - `publish to npm (OIDC trusted publishing)` job `157306743929`（`02:40:23Z–02:46:04Z`）：success；`npm-publish` environment id `20016144300`，deployment `8745735209`，由 `lmzhen` 按用户“上传到 git，并走 CI 发布新版本”的指令批准；OIDC trusted publishing + SLSA provenance。
- **CI 单测**：**606 tests / 604 pass / 0 fail / 2 skipped / 0 cancelled**（2 skipped 为未设平台源码 env 的可选 lane，与历史发布一致）。
- **CI 门禁 G01–G08**：**8/8 PASS**，`verdict=pass`、`exit=0`（`evidence/0.75.0-gates-ci.json`）：
  - G01 budget：src total 42,234 / 50,000；shared 2,707 / 2,712；rows 1,499 / 1,500；client 7,557 / 10,000；scripts 7,393 / 8,000；tests 22,697 lines / 606 declared / 133 specs；over100 0；ge80 27 / 30；docs-budget 在 overlay 为既有 pending 信息项，不影响 PASS。
  - G02 structure、G03 generated、G04 expiry：exit 0（G04 migrator 续至 0.76.0）。
  - G05 platform-contract：11 live anchors @ `0.3.0-rc.4`，family 0.75.0 / packages 3，rows all=12 host=8 capability=10，client envelope true。
  - G06 parity：360 requirements = 260 implemented / 6 equivalent / 94 deleted / 0 pending / 0 violations。
  - G07 mutations：25/25 anchors killed（0 failed）。
  - G08 release-artifacts：3/3 tarballs；files 313/13/13；rows all=12 / host=8；`rehearsal=false`。
- **CI 工件**（GitHub artifact API）：
  - `evolution-dist` id `17504910263`，zip `807,757 B`，digest `sha256:88f1c8a2f3b6a2eee4d0f3ddd27d46eecd4e6ac46548422a6bf4664a894df257`；解包三包：

| 包 | 大小 | SHA-256 | registry `dist.integrity` |
|---|---|---|---|
| `@lmzhen/dsh-evolution@0.75.0` | 796,998 B | `c9c18eb5b384489a04a25c59c719d35e37a59c6441ed85ac3eaaaf09feb1e486` | `sha512-Qtavk2JAa8e5EKWgRuCrccQEUAmGr8Awr8QNLCgNGWyKeTS0RZ2SkxPZ36/QyAYgLfcnc3p1G5HrBlpCtoQnhA==` |
| `@lmzhen/dsh-evolution-all@0.75.0` | 5,284 B | `45e33d8719bf37bb7c2c1597873f8ee48d5f3831f5fb63d6a62a4b911931657f` | `sha512-NmIEYEr0QoPRXFW/teMHVIDzeYaqj/GWp1HF0DqCMqXqC7+k7yVwKU9X8Zb+1CKfDWSXljdg/93kLauqbZc5uQ==` |
| `@lmzhen/dsh-evolution-host@0.75.0` | 4,091 B | `f12012ea85a2a6398c82ae2f1654dafb1c0c50de26768dc77a0b83d9ff20bcbe` | `sha512-Q8p/fHm5xdLOuG+ToQp++WHHg5JSv/1+KNUKoN3sw48k7yq7BRNF837RteETCYmbGN/mjXYNqFy1w9uSsdmfTA==` |

  - `evolution-gates` id `17503453720`，zip `3,571 B`，digest `sha256:5cfa6c6edbfd34990b4bde1fb2621233acd9de64602267510f366ba0c1e6715b`。
- **公共 npm registry**（查询于 `2026-12-22T02:47:09.839Z`，`npm-registry-075.json`）：`@lmzhen/dsh-evolution`、`@lmzhen/dsh-evolution-all`、`@lmzhen/dsh-evolution-host` 均 `latest=0.75.0`、`versionPresent=true`、`dist.integrityMatch=true`、`dist.shasumMatch=true`，均带 SLSA provenance v1 attestation；三包 `dist.integrity` 与 CI 工件 tarball 的 sha512 逐字节一致。
- **公共 npm fresh install（真实 rc.4 CLI）**：全新隔离 `DSH_HOME=D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-public-075`；CLI `D:\dsh\_lab\dsh-compat-rc4\inst4\node_modules\@deepseek-ai\dsh\lib\bin.js`（DSH `0.3.0-rc.4`）；执行 `plugin --profile web add '@lmzhen/dsh-evolution-all@0.75.0' --save-exact --registry=https://registry.npmjs.org/` → exit 0（resolved 9 / reused 7 / downloaded 2 / added 9；`fresh-install-075.log`）；profile 依赖仅 `@lmzhen/dsh-evolution-all: 0.75.0`；安装 `@lmzhen/dsh-evolution@0.75.0` 与 all@0.75.0；`--profile web --dump-config` exit 0；安装的 `lib/client.js` sha256 `2c25d0b19c297b9ad086bc464c3b87b69e9b05a15b2ae32eb87c76acbe97fb0e` 与 CI tarball 内文件一致。
- **fresh rc.4 real-host smoke**：隔离端口 3119，`DSH_HOME=home-public-075`；启动日志仅 token URL，stderr 为空；headless Chrome（CDP 9283，1440×900）冷启动首次采集时 `overview`/`skills` 仍在加载，同一 host warm 复拍 10 个页面 `总览/技能库/记忆/复核/待我确认/合并建议/自动整理/维护/健康检查/诊断与参数` 全部 `loading=0`、无“读取失败”文本、runtime exception 0、console error 0、`/api/evolution` 响应 12/12 为 200；截图与 `capture.json` 归档于 `evidence/0.75.0-screens/public-fresh/`；结构化摘要 `evidence/0.75.0-publish.json`。
- **未声称/边界（§5 发布时点）**：fresh 公共 npm 验收是空 home；真实种子数据中的新增 provenance/同轮分组 UI 截图验收已在发布后补做（§6）；未做交互式 CUA 真机验收；未做桌面安装器真机验收；未重启或升级用户当前宿主；本版不声明独立七轴 review receipt。

## 6. 发布后补验：公共 npm 0.75.0 seeded home 真实宿主 UI 截图验收（2026-12-22）

- **为什么空 home 不是 `dsh web` 的真实技能库**：默认 `dsh web` home 为 `D:\dsh-homes\desktop`；其 `evolution\skills` 当前有 **59 个技能**，`profiles\web` 安装的是旧 `0.69.0`（global `dsh` 0.3.0-rc.2）。公共 npm 0.75.0 面向 DSH `0.3.0-rc.4` 与 1.0 home；§5 的 `home-public-075` 是隔离全新 home，因此技能库为空是构造结果，不代表默认 `dsh web` 为空。未改动/重启默认 home 与运行中的 3080 host。
- **seeded 验收环境**：复制 lab 里由 `seed-provenance-ui.ts` 播种的 `home-provenance-01` 到 `home-provenance-075`（2 个技能：`prov-round-demo` 8 个版本、`r20-demo` 3 个版本）；在副本 profile 中删除旧 `node_modules` 后用真实 rc.4 CLI 安装公共 npm 包：
  `plugin --profile web add '@lmzhen/dsh-evolution-all@0.75.0' --save-exact --registry=https://registry.npmjs.org/` → exit 0；安装 `@lmzhen/dsh-evolution@0.75.0` + all@0.75.0（pnpm 复用本地 store 缓存，downloaded 0）。
- **真实宿主**：rc.4 CLI + `DSH_HOME=home-provenance-075`，隔离端口 3121；`host-provenance-075.log` 仅 token URL，`host-provenance-075.err` 为空。
- **真实 Chrome（headless，CDP 9285）实测**（关闭平台「开始使用」弹层后的干净截图）：
  - 技能库列出 2 个技能：`prov-round-demo`（历史 8 条）、`r20-demo`（历史 3 条）；
  - 打开 `prov-round-demo` 详情：v68 当前 / 手动操作、v67 复核结果通知后、v66 本轮对话（含复核提示）；
  - 分组头「**后台复核 · 可见 2 个正文版本**」包住 v65、v64；`h4 id = evo-version-group-prov-round-demo-group:65`，`aria-labelledby` 同值；
  - v63 单独显示「本轮对话」标签；分组头「**本轮对话 · 可见 2 个正文版本**」包住 v62、v61；`h4 id = evo-version-group-prov-round-demo-group:62`，`aria-labelledby` 同值；
  - 6 次 `/api/evolution/v1/query` 全部 200；runtime exception 0、console error 0、failed request 0；`dialogAfterCleanup=[]`。
- **归档**：`evidence/0.75.0-screens/seeded-provenance/`（`02-skill-detail.png`、`03-skill-history-top.png`、`04-skill-history-scroll.png`、`report.json`、`report-clean.json`）；`evidence/0.75.0-publish.json` 的 `postReleaseSeededUiAcceptance` 已记录完整发现。
- **边界**：这是公共 npm 0.75.0 包 + 真实 rc.4 host + 真实 Chrome 在**lab seeded fixture 副本**上的截图验收，不是对默认 `dsh web` home（旧 0.69/rc.2、59 技能）的升级或现场访问；未做交互式 CUA 操作；未改 tag `v0.75.0`，本记录由发布后文档提交归档。
