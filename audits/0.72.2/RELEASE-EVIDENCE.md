# Evolution 0.72.2 发布证据

## 目标与范围

0.72.2 是用户确认目标设计后的 UI 重做补丁：**保留左侧分组导航，吸收 v0.69.1 子界面形态**，按纸面工作台重写共享样式/原语与十页呈现；硬约束为 **0.72.1 UI 展示面的已有信息、字段、计数、状态、通知、动作、详情/差异/历史/预览及空/错/部分/过期/超限/截断态不得丢失**。设计/实现/取舍/候选验收见 [audits/0.72.2-ui-redesign/DESIGN.md](../0.72.2-ui-redesign/DESIGN.md)、[IMPLEMENTATION.md](../0.72.2-ui-redesign/IMPLEMENTATION.md)、[ACCEPTANCE.md](../0.72.2-ui-redesign/ACCEPTANCE.md)。未改后端 API/契约/行为。

## 正式版本与 CI

- 正式 annotated tag：`v0.72.2`，tag object `9b817842ed31752b754c374dd9095369af53e60a`，绑定 release commit `2d44a99109e885712034b8390e626e31d174956f`（`evolution-1.0`）。发布后 tag 不可移动。
- GitHub Actions release run：[50638175848](https://github.com/lmzhen/dsh-evolution/actions/runs/50638175848)，run number `2134`，event `push`，ref `v0.72.2`，overall `completed/success`。
  - build job `156252066140`（build + verify release）：`success`，`2026-12-20T14:34:49Z` → `14:38:34Z`。
  - publish job `156253342070`（publish to npm (OIDC trusted publishing)）：`success`，`14:39:14Z` → `14:42:28Z`；`npm-publish` 环境（id `20016144300`）由 deployment `8706158352` 批准；三包按 runtime → all → host 通过 OIDC/provenance 发布。
- CI 工件（GitHub artifact；已下载核对）：
  - `evolution-dist` id `17370509789`，zip `946409` bytes，SHA-256 `d3271775ad4c8dcf86ef9f70e635f9ff2adaffc3302a753e3ba435c73ee4d39c`。
  - `evolution-gates` id `17370464942`，zip `3572` bytes，SHA-256 `1025b83c858c4770905df554c14ade8eb0001e8d080d931396db200ce69f69f5`；`gates.json` verdict `pass`，G01–G08 全 PASS。存档 `evidence/0.72.2-gates-ci.json`。
  - 存档：`audits/0.72.2/{run.json,jobs.json,artifacts.json,ci-build-summary.log}`。

## CI 构建、测试与门禁

- GitHub Actions build job 全步骤成功（freeze、overlay、build-lib、prepare-release、family unit tests、G01–G08、artifact upload）。
- CI unit tests：`648 tests / 646 pass / 0 fail / 2 skipped`；两个 skip 为可选平台源码 lane（`WP0 fixtures match the real DSH 0.3.0-rc.2 platform source anchors`：未设 `DSH_EVOLUTION_PLATFORM_SOURCE`；`WP0 real platform LocalJobRegistry...`：未设 `DSH_EVOLUTION_PLATFORM_NODE_MODULES`），与 0.72.0 同类，不冒称它们在 CI 运行。CI 日志：`audits/0.72.2/ci-build-summary.log`。
- 本地 release commit 全量家族测试：**648/648 pass，0 fail，0 skipped，0 cancelled**（135 specs，`node --test "packages/evolution/tests/**/*.test.ts"`，147.7 s；`audits/0.72.2-ui-redesign/full-tests-local.log`）。
- 本地 G01–G08（同一 release tree + overlay dist）：**8/8 PASS**；G07 mutations **24/24 anchors killed**；G08 files 274/13/13，rows all=12/host=8（`audits/0.72.2-ui-redesign/gates-local.log`）。
- freeze：84 files / 31 assets（allowedPaths/allowedAssets 清空，无豁免）；本地 `check-freeze` / `check-assets` 通过，CI `Verify frozen 0.72.2 user surface and embedded assets` 步骤成功。
- 预算：src.client 6,973/7,500；src.maxFile 598/600（`vault.ts` 未动）；tests.lines 23,514/55,000；tests.specs 135/450；scripts.lines 7,981/8,000；G01 PASS。
- 独立复核：`ui-review` 对照 0.72.1 源码逐页复核信息/动作/状态/无障碍/布局/CSS/测试，**PASS WITH P2 NOTES**，最终 delta 复验 **PASS**；已修复维护 `resultRef` 三态显示、8 表横向滚动、设置展开完整 hint、可见工作台上下文 h1；P2 遗留见 `ACCEPTANCE.md` §3。

## 公共 npm 工件字节

以 CI `evolution-dist` 为准（本地 Windows pack runtime 935991 B 与 CI Linux 935997 B 不同，不用于绑定公共发布）：

| 包 | 版本 | 字节 | SHA-256 | npm `dist.integrity` | attestations |
|---|---|---:|---|---|---|
| `@lmzhen/dsh-evolution` | 0.72.2 | 935997 | `52aef57f2b40b875d78eb4c25ed7d141a3c7d39b6987e3b69578f4b2bf82114a` | `sha512-0LxsPmfo1+G+wJ3lkkUzWz5RP8u5C1Rdo5LQDL98yWX/LDm7ELYVuv+Q5hhIptY1HdWC2X/WqrUC5So1MGyuRg==` | npm publish + SLSA provenance v1 |
| `@lmzhen/dsh-evolution-all` | 0.72.2 | 4984 | `ed2719a39e107f4aa68b2cb9153ab743f4065edfdd8246cfb0e8be45ca5d6bc8` | `sha512-lujGK9jPkTFtXo7hg/1BD3ZYpG7dVXBGsVIxGHzyPBgZxfugvkpME+2G5E7PwJ36yeo+NZz6wrLLxH6tdc2P6A==` | npm publish + SLSA provenance v1 |
| `@lmzhen/dsh-evolution-host` | 0.72.2 | 3929 | `8ec0c2e86402f43e0c50749fc6c29f88d2bf0c8198f48ee0678548ccc09396b1` | `sha512-ZGHRyklGabn28+FGW8pcx5IK6uRE/5uQXcjULraHt4YBSEWg0+SioE9KsxuZCAZM2wpxsnqAuVmudHw6QqR4xQ==` | npm publish + SLSA provenance v1 |

- 三包 registry `latest` 与 `0.72.2` 均为 `0.72.2`；从公共 registry 实下载的 tarball 字节/SHA-256 与 CI 工件逐包一致；attestations 含 `https://github.com/npm/attestation/tree/main/specs/publish/v0.1` 与 `https://slsa.dev/provenance/v1`。
- 官方 G09 `verify-published.mjs --root . --dist <CI evolution-dist> --version 0.72.2 --registry-url https://registry.npmjs.org --fresh-evidence evidence/0.72.2-fresh-profile.json`：**exit 0**，registry mode `http`，三包 `matches:true`，`dist.integrity`/`dist.shasum` 均 ok，violations 0、cannotDecide 0、fresh `found:true`/`rehearsal:false`/`source:registry`/`freshHome:true`。报告存档 `evidence/0.72.2-g09-public.json`、`audits/0.72.2/g09-public.log`。

## 公共 npm 新装真机验收（摘要）

完整记录见 [PUBLIC-NPM-FRESH-INSTALL.md](PUBLIC-NPM-FRESH-INSTALL.md)；截图在 [screenshots/public-npm-fresh](screenshots/public-npm-fresh)。

- 全新隔离 `r93-public-0722/home-all` 与 `home-host`，Node `v26.4.0`、DSH `0.3.0-rc.2`、pnpm `11.17.0`、独立 store，从 `https://registry.npmjs.org` 新装 0.72.2：两次 exit 0、reused 0 / downloaded 9 / added 9；runtime/all/host lockfile integrity 与公共 npm 元数据一致；安装 runtime 版本 0.72.2。
- 两套宿主真实启动（3272/3273）：启动日志各 1 行无 warning/error；`loginStatus 303`、root `200`；8/8 只读 API 查询两套均 HTTP 200 / ok true（`evidence/0.72.2-boot-api.json`）。
- composed config：all 12 rows（runtime + 10 能力行 + ui），bareRoots 1，loadsClient true；host 8 rows，bareRoots 0，loadsClient false（`evidence/0.72.2-fresh-profile.json`）。
- Chrome `157.0.8103.81` CDP 打开公共 all 实例：10 个左侧导航全部可点击并渲染（总览/技能整理/记忆/复核/待我确认/合并建议/整理/维护/健康检查/诊断与参数）；设置弹窗进入「能力进化」tab，真实渲染 7 张折叠卡 / **44 字段**（3/3/10/12/1/8/7），版本行显示 `0.72.2`，4 个未接入字段 disabled=true；console errors `[]`、exceptions `[]`、failed requests `[]`、HTTP 错误 `[]`（`audits/0.72.2/screenshots/public-npm-fresh/public-npm-fresh-capture.json`、`browser-all.log`）。
- **CUA 真机补充（用户点名要求）**：全新 `r94-cua-public-0722/home-all` 从公共 registry 安装 0.72.2，真实宿主 3274，真实前台 Chrome 157 窗口内用 `cua_run_code` 的截图/可信点击/Escape 操作：打开能力进化、十页切换、账号菜单→设置→能力进化（版本 0.72.2、7 卡/44 字段、4 未接入禁用）、展开完整 hint、切换「合并审批」→已保存/已修改、恢复默认→已恢复默认值/默认/off。19 张 CUA 窗口截图在 `audits/0.72.2/screenshots/cua-public/`；记录 [CUA-REAL-MACHINE.md](CUA-REAL-MACHINE.md)、`cua-public-evidence.json`。边界：空 home；用户画像 pill 点击遇 `WINDOW_OBSCURED` 未重试（既有公共新装截图覆盖）；本轮未另挂控制台监听。
- 公共新装是空 home，因此截图覆盖真实空态/安静态/设置三态；长描述折叠/展开、记忆写入内容、审批决策行与暗色/980px 窄屏由候选 seeded 证据覆盖（`audits/0.72.2-ui-redesign/screenshots/`），不在公共空 home 上冒充。
- 限制（如实记录）：
  - `pnpm add` 输出含 `[WARN] Issues with peer dependencies found`（上游 pnpm peer 检查提示，安装 exit 0、启动日志无 warning/error、8/8 query 正常）；未把该警告隐去。
  - 0.72.2 不声明独立七轴 review receipt（G10–G12 未重签）；不把旧版 receipt 冒充本版本。
  - host 形态本轮验证启动、8 行/0 bare/0 client 与只读 API；未另拍 host 浏览器空白页截图（all 形态承担浏览器验收）。

## 资产路径

- 目标设计/实现/候选验收：`audits/0.72.2-ui-redesign/{DESIGN.md,IMPLEMENTATION.md,ACCEPTANCE.md}`、`screenshots/{candidate,candidate-fixtures,responsive}/`
- 发布后公共新装：`audits/0.72.2/{PUBLIC-NPM-FRESH-INSTALL.md,RELEASE-EVIDENCE.md,run.json,jobs.json,artifacts.json,ci-build-summary.log,g09-public.log,browser-all.log}`、`screenshots/public-npm-fresh/`
- 机器可读证据：`evidence/0.72.2-{fresh-profile,g09-public,boot-api,gates-ci}.json`
