# 发布 Runbook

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

以下为 0.71.1 及更早的历史记录与通用 Runbook。

本页是 0.71.1 的发布记录与后续 Runbook。**0.71.1 已发布**（2026-12-19；GitHub Actions run `50352878765`，OIDC trusted publishing/provenance；npm latest=0.71.1；measured `8b32433b`，tag `v0.71.1` → tagCommit `b7c1c51fb`）；**0.71.0 为前一版**（2026-12-19；GitHub Actions run `50336774950`，OIDC trusted publishing/provenance；npm latest=0.71.0）；旧 `v0.70.1` 与 `v0.71.0` tag 均已发布、不可移动/复用。measured commit `874ab623`，tag `v0.71.0` → `9b54e758`，post-publish evidence commit `b0c1fd4a` 在 tag 后。当前状态见 [verification.md](verification.md) 和 43 文档的 Round 1199 根治方案。

## 0. 发布前必须关闭

- P0/P1 独立复核问题清零（保护矩阵/迁移安全/入口/release workflow/门禁不再放宽/文档与 freeze ledger 同步）；
- G01–G08 全绿（含当前 `scripts.lines=8,000` 预算边界与 clean checkout 演练）；G09–G12 需要真实发布输入；
- 全量测试通过（当前 510/510），源码/测试不得因修复再明显膨胀，必要新增在 43 文档记录；
- 独立复核人签发新 7 轴 receipt（budget/structure/parity/platform-contract/migration/real-machine/release），附 host-readings；旧 0.70.1 证据不得复用；
- 真实 1.0 home 副本执行 `plan→stage→verify→switch→rollback`（含备份可回滚）并在发布说明留证据；
- 仓库所有最终变更（含当前未跟踪的源码/测试文件）经审阅后按切片 commit（仅在用户解除 commit 限制后）。

## 1. 构建与打包

```powershell
# 在 lab overlay（rc.2 upstream + 当前 family）执行
node packages/scripts/ci-overlay.mjs --upstream <overlay> --family packages --no-clean
Set-Location <overlay>
node packages/evolution/scripts/build-lib.mjs --root <overlay>
node packages/evolution/scripts/prepare-release.mjs --scope '@lmzhen' --version 0.71.1 --root <overlay>
```

产物在 `<overlay>/packages/evolution/dist/`：三个 0.71.1 tarball + `manifest.json` + `publish-order.json`。当前 lab 参考工件（README/代码仍可能随后续改动变化，须重新生成）：

- runtime `lmzhen-dsh-evolution-0.71.1.tgz`（本地候选实测 904,272 B）
- all `lmzhen-dsh-evolution-all-0.71.1.tgz`（本地候选实测 5,002 B）
- host `lmzhen-dsh-evolution-host-0.71.1.tgz`（本地候选实测 3,950 B）
- G08：`node packages/scripts/run-gates.mjs --only G08 --dist <overlay>/packages/evolution/dist`

`evolve-migrate` bin 指向 `lib/migrate.js`（shebang + realpath 判断）；打包后必须实测安装包/符号链接 `.bin` 执行 smoke（POSIX symlink 与 Windows shim）。

## 2. 验证与证据

- G01–G08 实跑；`release.yml` 的 freeze/asset 检查位于 upstream 依赖安装之后并传入 `DSH_EVOLUTION_TYPESCRIPT`，干净 checkout 必须演练；
- 迁移负例：旧 home 活跃锁阻断、备份 manifest 篡改零写、receipt 篡改拒绝、pending memory proposal 审批生效、verify 只读；
- 真实 1.0 home：停旧宿主 → 复制/备份 → `plan` → `stage` → `verify` → `switch --receipt` → 验证新 Vault → 必要时 `rollback --receipt`，记录实际路径/哈希/headSeq；
- 独立复核 receipt 绑定最终 tree/commit；tag 内只允许 evidence-only 差异（`review-receipt.json`、`host-readings.json`）。

## 3. 发布（需用户明确批准后）

- commit 当前工作树（用户解除 commit 限制后；禁止混入未审阅文件）；
- 创建并 push 不可移动 tag `v0.71.1`（不得移动已发布的 v0.70.1/v0.71.0）；
- GitHub Actions `release.yml`：build 三包 → `npm-publish` environment 审批 → npm trusted publishing OIDC/provenance 发布（runtime → all → host）；
- 校验 registry 字节 = tarball 字节、dist.attestations、tag/commit/工件摘要反查；G09/G10/G11/G12 全绿；
- registry 新装 fresh profile 真机验收（all 12 行 / host 8 行、启动/接口/UI smoke、迁移/审批/设置）；记录证据与升级指南，完成后回填文档。

## 4. 发布结果摘要

- 0.71.0 历史发布记录：独立复核 7 轴 receipt（final-review-071，post-publish-verified，13 items）已落盘 `evidence/review-receipt.json`；CI build 507/507 + G01–G08 PASS；publish job 三包 0.71.0 发布成功，registry 字节与 CI artifact 一致（G09 PASS）；G10/G11/G12 PASS；fresh registry profiles all 12/1、host 8/0、API/settings/browser 验收通过（25 张截图、console/net 0）。
- 后续版本必须使用新版本号与新 tag，不得移动已发布的 v0.70.1/v0.71.0；v0.71.1 发布后同样不可移动。post-tag evidence/docs 提交保持 tag 不变。
