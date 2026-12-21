# Evolution 0.74.0 候选发布证据（待 DCR-REQ-02 与 npm 发布批准）

- 日期：2026-12-21（Asia/Shanghai）
- 仓库：`D:\dsh\dsh-evolution-1.0`，分支 `evolution-1.0`，基线 `b0ebcd7be`（0.73.0）
- 状态：**已发布并验收完成。** 0.74.0 已由用户批准 DCR-REQ-02 与 npm-publish，经 tag `v0.74.0` GitHub Actions 发布到公共 npm，并通过公共 registry fresh-profile + rc.4 真机验收（见 §5）。

## 1. 交付与实测

| 项 | 结果 | 证据 |
|---|---|---|
| 新 client 实现 | 76 文件 / 7,448 行；旧 client 实现与旧测试删除 | evidence/0.74.0-gates.json |
| 编译 | overlay `tsc -b` / build-lib exit 0 | 同上 |
| 单测 | **593/593 pass**，139 files，176.2s | evidence/0.74.0-tests.json；lab full-tests-074-final2.log |
| G01 budget | exit 0；client 7,448/10,000、shared 2,686/2,712、scripts 7,393/8,000、tests 22,274/55,000、ge80 27/30、over100 0 | evidence/0.74.0-gates.json |
| parity | 360 requirements / 0 pending / 0 violations（C1.ui 5/5，C1.locale 26/26） | 同上 |
| platform-contract / structure / expiry / generated | 全 exit 0 / PASS | 同上 |
| mutations | 25/25 anchors killed，exit 0 | 同上 |
| i18n | pages 826 key ×8（238 复用旧译 + 588 新译）；param-copy 44×8；8 语种非空/占位符/非 ja 无汉字单测通过 | evidence/0.74.0-gates.json；tests/client/i18n.test.ts |
| 真机 rc.4（seeded + empty） | 固定构建 fresh Chrome：zh/en 各 10 页 loading 0/errors 0（EN UI 无中文残留）；stale 预览白话+raw 折叠；390 导航 10 标签、参数表内部滚动无文档溢出；空态 10 页 loading 0；设置真实保存/打开诊断/预览 diff 已走查 | evidence/0.74.0-realhost.json；evidence/0.74.0-screens/（46 张 + capture json；EN doctor/params 重复图已移除） |
| bundle | **760.22 kB raw / 210.53 kB gzip** vs 基线 673.57/183.48 → **超 +86.65 kB raw / +27.05 kB gzip** | evidence/0.74.0-bundle.json；final-bundle-size.log |

## 2. 待用户显式决定（发布门）

1. **DCR-REQ-02（bundle 双硬门）**：请求批准 0.74.0 以 760.22 kB raw / 210.53 kB gzip 发布（完整 8 语种 826 条新文案；已做 minify 与列主序无损优化；代码本体 411.35/111.79 低于旧包）。若坚持原基线，需用户选择砍/降级约 200 个边缘文案 key（与 8 语种完整冲突）——主会话不自行放行。
2. **npm-publish 0.74.0**：需用户批准 + 2FA（指纹），随后才进行 tag/CI/registry 发布与公共 npm fresh-profile + rc.4 真机复验。

## 3. 已知未完成/未声称

- 未发布、未提交 commit、未打 tag、未跑发布后 fresh-profile 安装；无 registry/tag/CI 证据。
- ja/es/fr/de/ru/pt 未逐语种真机截图；8 语种由单测 + 中文/英文真机覆盖。
- mockup 版本行已改 0.74.0；静态 mockup settings 3 图未重拍（用真机 settings 截图）。
- 平台“预览版说明”/“开始使用”弹层属平台壳；捕获时关闭，未改平台。
- 独立代码复核与多模态 UI 复核进行中；结果另记。

## 4. 发布前修订记录（独立复核）

- **Artifact P0**：首版构建因 artifact() 对 body 加缩进，在 minify 后把多行模板字符串的续行加上 \t\t，导致发布包内 825/826 个 page key 查找失败；已改为原样嵌入 body，重建并从全新 Chrome（禁缓存、新导航）复验：英文 10 页 UI 无中文残留（仅真实数据中文）、15 次 Evolution query 200、errors 0。此 P0 由独立 code reviewer 发现；旧 i18n 单测只验源码，已补强为扫描全部 726 个字面量 t() key + 占位符 + 非 ja 汉字。
- **其它修复**：approvalConfirm 默认/ask armed；review 仅描述信号才说描述偏长；预览 stale 白话 + raw 仅技术详情；去重复收起预览；Memory 1 起；390 导航显示页面名；表格/诊断列/英文胶囊与 stat 布局；EN override 复数与空格；16 个新 catalog 行；平铺 manifest/release-common/gen-registry 0.74.0。
- **最终验证**：单测 593/593、budget/parity/platform/structure/expiry/generated/mutations 25/25 全 exit 0，verify-release-artifacts exit 0（dist 三包 0.74.0）；bundle 760.22 kB raw / 210.53 kB gzip（DCR-REQ-02 待用户批准）。
- **独立复核终轮（均 PASS）**：
  - review-code（只读代码/产物复核）：首轮 FAIL（1 P0 构建缩进 + 2 P1）→ 修复后复评 **PASS**：P0/P1 全关闭、无新 P0/P1；确认新 Chrome 产物英文 10 页、15/15 HTTP 200、0 error；overrides 无环、941 行、release bump 一致、593/593。
  - review-ui（多模态美学/体验复核）：首轮 NOT PASS（3 P0 + 6 P1）→ 修复后复评 **PASS**：无剩余 P0/P1；390 导航 10 label、参数表内部滚动、中文/英文/空态/窄屏截图、stale 白话与去重、Memory 1 起、EN 复数/空格均实测通过。
  - 证据：evidence/0.74.0-review.json。遗留 P2/证据缺口（不阻断本次复核）：G-HEALTH-DIMS 300/43 为 DTO 语义差异已记录；EN 个别长词换行；无 arm 双点真机截图（代码+单测）；非空 merge 卡/维护告警/curator 计划/Dark/字号/6 语种未逐项截图（未声称）。

## 5. 发布与公共 npm fresh-profile 验收（2026-12-21 22:06–22:27 Asia/Shanghai）

- **批准**：用户 22:06 明确批准 DCR-REQ-02（760.22 kB raw / 210.53 kB gzip）与 npm-publish 0.74.0；GitHub `npm-publish` environment 已按用户批准审批（deployment 8729114715）。
- **发布**：commit `aa8f3042d61ac98a08e3c85faf78acc47d03d5be`，annotated tag `v0.74.0` 推送；GitHub Actions run **50819565831**（release.yml）：build **success**（593 单测 + G01–G08 全 PASS：`evidence/0.74.0-ci-gates.json`），publish **success**（OIDC trusted publishing + provenance；npm-publish environment 审批后运行）。
- **registry**：`@lmzhen/dsh-evolution`、`@lmzhen/dsh-evolution-all`、`@lmzhen/dsh-evolution-host` 均 **latest=0.74.0**，均带 SLSA provenance attestation；三个 CI 工件 tarball 的 sha512 与 registry `dist.integrity` 逐字节一致（`evidence/0.74.0-publish.json`、lab `ci-artifact-integrity-074.json`）。
- **公共 npm fresh install（rc.4 真机）**：全新隔离 `DSH_HOME=…\home-public-074` + 新 pnpm store；真实 rc.4 CLI `plugin --profile web add '@lmzhen/dsh-evolution-all@0.74.0' --save-exact --registry=https://registry.npmjs.org/` → exit 0（resolved 9 / reused 0 / downloaded 9）；profile 依赖仅 `@lmzhen/dsh-evolution-all: 0.74.0`，安装 runtime/all 0.74.0；`--dump-config` exit 0；安装的 `lib/client.js` sha256 与 CI tarball 内文件一致（`3d49fe90…`）。
- **fresh 真机验收**：真实 rc.4 host port 3115；10 个页面全部加载完成（loading 0）、errors 0、console error 0、12 次 `/api/evolution/v1/query` 全部 200；空态/首装态正确（平台“预览版说明”弹层关闭后截图）；截图 `evidence/0.74.0-screens/public-fresh/`（10 张 + capture.json）；平台导航中文、概览/技能库/健康/诊断等全部渲染。详见 `evidence/0.74.0-publish.json`。
- **范围说明/未声称**：fresh 公共 npm 安装验收为空态；seeded 富状态验收在 lab 中安装同一 0.74.0 构建字节的 fixture home 上完成（非公共 npm 重新安装 seeded）；`@lmzhen/dsh-evolution-host@0.74.0` 仅验证 registry/attestation/CI 工件，不单独 fresh boot host；未跑桌面安装器/升级（沿用 web-only 口径）。
- **收尾**：tag 不再移动；本记录作为 tag 后文档提交；工作树最终提交见 git log。
## 6. Web 真机安装复验与逐界面多模态美学评估（2026-12-21 22:30–22:55）

- 从公共 npm 全新安装的 `home-public-074`（rc.4 web host 3115）重启复验：空态 10 界面全部加载完成、errors 0、console 0、12 次 query 200；截图 `evidence/0.74.0-screens/web-acceptance-2026-12-21/public-empty/`。
- 同安装字节 + r92 原始种子数据的 `home-public-074-seeded`（rc.4 web host 3116）：10 界面 + 诊断 doctor/params + 审批 diff 预览 + 设置概览/展开卡，全部 loading 0、errors 0、console 0、16 次 query 200；截图 `.../public-seeded/`。审批预览真实 2 文件 diff。
- 两位新上下文独立多模态评审（`web-aesthetic-review`、`web-aesthetic-review-b`）逐张实看实际图与 `mockups/screens/` 目标图：总体结论「具备目标设计（纸面工作台 2.0）美学；无 P0/P1 阻断；存在 P2 轻微偏差与部分目标状态未在真实种子数据中覆盖」。逐界面表、P2 清单、未覆盖状态与原始证据见 [WEB-ACCEPTANCE-0.74.0.md](WEB-ACCEPTANCE-0.74.0.md) 与 `evidence/0.74.0-web-acceptance.json`。
- 主要 P2：复核「上次复核」指标折行；curator 首装说明条孤字折行；health 空态图标/底部摘要条；skills 空态图标与计数行间距；空态说明硬折行；maintenance 空态重复「生成报告」主按钮；settings 摘要截断/诊断卡裁切（rc.4 平台弹窗宽度）；merge 空态多「查看历史」；导航星芒 vs 目标推子；params 长标识符折行。按用户「小瑕疵攒下一批」偏好未为 P2 重发版本。

## 7. 未发布工作树修复（P2 轻微偏差，不改变 0.74.0 发布字节）

- 2026-12-21 晚按 Web 多模态验收的 P2 清单完成根因修复，仅存在于 `evolution-1.0` 工作树/分支；**未发布、未移动 v0.74.0 tag、未更新 registry**。修复 9 项：复核日期指标折行、整理首装说明条孤字、健康/技能空态图标与软条/间距、复核/记忆空态 CJK 拆词孤字、维护空态重复主按钮、设置折叠摘要截断、合并空态多余历史按钮、导航三横线图标、参数长标识符断行。根因/改动/截图见 [P2-FIXES-0.74.0.md](P2-FIXES-0.74.0.md) 与 `evidence/0.74.0-p2-fixes.json`。
- 验证：593/593 单测；budget（client 7,457、over100 0）、parity 360/0/0、mutations 25/25、platform/generated/structure/expiry/freeze(122)/assets 全 exit 0；真实 rc.4 lab 候选复验 seeded 10 页+doctor/params+preview+settings、empty 10 页，全部 loading 0/errors 0/console 0（16/12 次 query 200）；390 窄屏 10 标签、文档无溢出。
- 候选构建 client body **759.58 kB raw / 210.78 kB gzip**；raw 低于 DCR-REQ-02 批准的 760.22，但 gzip 比批准的 210.53 高 0.25 kB——下一批发布前须压回或刷新 DCR，当前不发布。
