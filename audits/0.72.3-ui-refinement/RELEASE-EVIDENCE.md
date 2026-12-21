# Evolution 0.74.0 候选发布证据（待 DCR-REQ-02 与 npm 发布批准）

- 日期：2026-12-21（Asia/Shanghai）
- 仓库：`D:\dsh\dsh-evolution-1.0`，分支 `evolution-1.0`，基线 `b0ebcd7be`（0.73.0）
- 状态：**实现/本地真机验收/独立复核完成；用户已于 2026-12-21 22:06 批准 DCR-REQ-02（760.22 kB raw / 210.53 kB gzip）与 npm-publish 0.74.0；正在走 tag v0.74.0 GitHub Actions 发布与 fresh-profile 验收（结果见文末更新）。**

## 1. 交付与实测

| 项 | 结果 | 证据 |
|---|---|---|
| 新 client 实现 | 76 文件 / 7,448 行；旧 client 实现与旧测试删除 | evidence/0.74.0-gates.json |
| 编译 | overlay `tsc -b` / build-lib exit 0 | 同上 |
| 单测 | **593/593 pass**，139 files，176.2s | evidence/0.74.0-tests.json；lab full-tests-074-final2.log |
| G01 budget | exit 0；client 7,448/10,000、shared 2,686/2,712、scripts 7,987/8,000、tests 22,274/55,000、ge80 27/30、over100 0 | evidence/0.74.0-gates.json |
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
