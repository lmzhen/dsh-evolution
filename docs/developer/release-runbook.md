# 0.70.0 发布 Runbook（G6 门槛与操作顺序）

本页是 **G6 发布阶段**的作业单：把已经通过 G01–G07 与 G5 真机验收的 1.0 树，按顺序推进到 tag、npm 发布、fresh registry 安装与 G08–G12 全绿。**当前状态（2026-12-16）**：npm 发布版 **0.70.1**（0.70.0 为首发 CLI 直发；**0.70.1 经 GitHub Actions run 49729886929 以 npm trusted publishing OIDC/provenance 发布成功**——tag `v0.70.1`→`ca0f7adbf`（已 push，证据-only commit；**不可再移动**）触发 build（全绿）→`npm-publish` environment 批准→publish 三包 runtime→all→host（provenance；三包 `latest=0.70.1`）；**第 4 次 run 成功**，前 3 次失败原因与修复见 §8 坑①-③）；fresh registry r17 发布包验收 PASS；**G01–G12 12/12 PASS**（`r17/gates-full.json`）；发布后证据/文档回填在 tag 之后普通提交。**后续版本从 `v*` tag 自动走本 workflow，不再本地直发。**

当前基线（Round 11）：代码 `816790d2d`（= `ec262235a` + P1 工具 schema 修复 `e64d21f0d` + `registerToolSafely` 补强；**measured commit 以 `review-receipt.json` 的 `tree` 与 tag 测量记录为准**）；测试 518/518（Node 24.22.3 与 26.4.0）；G01–G07 PASS；G08 对 post-DCR dist PASS；独立复核 `36`（P0=0/P1=0）；G5 真机验收 PASS（`g5-realhost/REPORT.md`）；旧 0.69.1 线冻结在 `9801ee2de`（只读，未改）。

## 0. 先决条件

| 项 | 状态 | 说明 |
|---|---|---|
| 用户批准 | **已批并已发布：0.70.0 首发（直发）+ 0.70.1 修复（CI）** | 用户 2026-12-16 批准 0.70.0（登录后 CLI 直发）；QA 缺陷修复后批准 0.70.1 走 GitHub CI（`release.yml` + `npm-publish` environment 审批；OIDC/provenance；无 npm OTP）；0.70.1 run 49729886929 发布成功 |
| 最终树 | **0.70.1：measured `74f06bf6b40a2e304ba8d9fb062ab522d4c2ff68`（tree `bf2595592270577be8b92a27c8490b45db8d0ce3`）；tag `v0.70.1`→`ca0f7adbf5d445802919afbe7c04d0156c650ab9`（已 push；不可移动）；0.70.0：measured `07e4d4c7a`、tag `v0.70.0`→`b4a63d31e`（本地未 push）** | tag commit 仅多出 `evidence/review-receipt.json` + `evidence/host-readings.json`；release-evidence 在 lab `r17/` 不进 tag；`v0.70.1` tag 已 push 到 origin 用于触发 CI（远端 tag 不可移动；post-publish receipt/readings/docs 在 tag 之后普通提交 `959cfa2fc` 起） |
| 测试/门禁 | 绿 | 0.70.1：`node --test` **527/527**（75 specs，本地与 CI）；CI G01–G08 PASS（G07 29/29；G08 237/13/13）；**全量 `run-gates` 12/12 PASS exit 0**（`r17/gates-full.json`；G09 registry bytes、G10 tag、G11 release-evidence、G12 receipt 真实输入）；0.70.0：521/521、G01–G12 12/12 |
| 独立复核 | 0.70.1：`41` 报告 + receipt（post-publish release 轴）；0.70.0：`36`–`40` | `review-receipt.json`（tree=bf259559、commit=74f06bf6、tag=v0.70.1、7 轴 12 items、release 轴 post-publish，reviewer=g1a-review 独立非作者）；`release-evidence.json`（lab `r17/`）；CI run 49729886929 记录在 §16 |
| 平台线 | 0.3.0-rc.2 | `platform-line.json`；`engines.node ^24.22.3 || >=26.4.0`（DCR-BUILD-10）、`engines.dsh 0.3.0-rc.2` |
| 旧 0.69.1 | 冻结只读 | `D:\dsh\dsh-evolution-mirror` @ `9801ee2de`；不 commit/push；1.0 主树仅 3 包（`evolution`/`-all`/`-host`）+ `scripts` |

## 1. 构建发布 dist（G08 输入）

在 lab overlay（rc.2 基座 + 当前 family）执行，不要用 flat 树直接打包：

```powershell
# 例：D:\dsh\_lab\evolution-1.0\gates2\g4-1\refresh-overlay.mjs <measuredCommit>
node packages/evolution/scripts/build-lib.mjs --root <overlay> --force
node packages/evolution/scripts/prepare-release.mjs --scope '@lmzhen' --version 0.70.1 --root <overlay>
```

产物在 `<overlay>/packages/evolution/dist/`：3 个 tarball + `manifest.json` + `publish-order.json`；`audit.violations` 必须为 0。当前 Round 11 参考产物（`816790d2d`）：runtime **930,988 B**（sha `03b1a00c28905aa81e7325e04d73b4fce97c0faa730f3ca2f24fbe37299fa421`）、all **2,745 B**、host **2,686 B**；`@deepseek-ai/dsh-error 0.3.0-rc.2` 与 `@deepseek-ai/schemastery ^3.20.0` 已写入依赖，`@lmzhen/dsh-evolution` 的 `lib/client.js` 约 663 KB，patch 行数 all 12（1 bare）/host 8（0 bare）。发布前以最终 `measuredCommit` 重新构建并记录实际 sha256/bytes。

```powershell
node packages/scripts/run-gates.mjs --only G08 --dist <overlay>/packages/evolution/dist --json
# 期望 PASS exit 0（3 tarball、manifest/publish-order、exports ./rows/evolution-approval、12/8 行、bare 1/0、audit 0）
```

旧 dist（pre-DCR `d64823c82`）会被 G08 正确判 FAIL（`TARBALL_EXPORTS` + `TARBALL_PATCH_ROWS`），不要拿旧 dist 当发布输入。

## 2. 证据文件与 tag（G10）

`G10 verify-tag-evidence` 校验：`tag` peel 到 `tagCommit`；`measuredCommit` 是 tag 祖先；`measuredCommit..tagCommit` 的 family 路径 diff **只允许** evidence 文件（`review-receipt.json`、`host-readings.json`、`release-evidence-rehearsal.json`）；receipt `.tree`/readings `.commit` 绑定 measured；`--dist` 绑定产物。当前 `review-receipt.json` 位于 `D:\dsh\_lab\evolution-1.0\g5-realhost\review-receipt.json`。**tag 的 measured..tag 允许的文件**仅 `review-receipt.json`、`host-readings.json`、`release-evidence-rehearsal.json`（放仓库根或 `dist/`、`evidence/`、`release-evidence/` 等允许目录；见 `release-common.mjs EVIDENCE_ONLY_FILES`）；`release-evidence.json` **不在**白名单内，不要放进 tag diff（放 `dist/`/`evidence/`/lab，通过 `--evidence` 传入）。`host-readings.json` 至少要有 `commit`（或 `measuredCommit`）= 40-hex measured commit，可选 `tree`/`tag` 须与 receipt/tag 一致，并附真实 Web 读数（nodeVersion、all/host 行、设置 7 ns/44、视图、8 语、审批/维护等）。打 annotated tag（例 `v0.70.0`）：

```powershell
node packages/scripts/verify-tag-evidence.mjs --root <tree> --tag v0.70.1 --repo <tree> `
  --receipt <tree>/review-receipt.json --readings <tree>/host-readings.json --dist <dist>
```

`run-gates` 中 G10 的 receipt 参数是 `--tag-receipt`（与 G12 的 `--receipt` 区分）；`verify-tag-evidence` 独立运行时用 `--receipt`。没有真实 tag/receipt/readings 时 G10 保持 `CANNOT-DECIDE`（exit 2），不伪造。

## 3. 发布 3 包（G09 输入；需用户批准 + npm 审批）

按 `publish-order.json`：`@lmzhen/dsh-evolution` → `@lmzhen/dsh-evolution-all` → `@lmzhen/dsh-evolution-host`，version `0.70.1`（0.70.0 首发 + 0.70.1 补丁）。发布使用 npm 批准流程（Trusted Publisher/`npm-publish` 环境 + 2FA）；不要手改 registry。发布后：

```powershell
# 逐包 npm view / npm pack 与本地 dist 字节比对；G09 同时核对 fresh profile 记录
node packages/scripts/verify-published.mjs --root <tree> --version 0.70.1 --dist <dist> `
  --registry-url <registry> --fresh-evidence <fresh-profile-evidence.json>
```

`freshProfile` 记录需 `source:'registry'`、`freshHome:true`、`packages` 为 3 个发布包、`allBoot:'pass'`、`hostBoot:'pass'`、`hostLoadsClient:false`、`allRows:12`、`hostRows:8`、`allBareRoots:1`、`hostBareRoots:0`。fresh profile 还应包含一次 **installed-CLI 迁移**实测（`node .../@lmzhen/dsh-evolution/lib/migrate.js home --dsh-home <old> --dry-run|--commit` 与 `verify`；R9-1 已修：`@deepseek-ai/dsh-error` 作为依赖自动安装；Round 10 实测在 fresh all profile 上 exit 0）。

## 4. G11 证据包（schema v2；`--dist` 绑定）

`verify-release-evidence` 要求一个 JSON（放 `dist/`/`evidence/`/lab，用 `--evidence` 传入；不要放进 tag diff，见 §2）：

- `schemaVersion:2`、`version:"0.70.0"`、`tag:"v0.70.0"`、`measuredCommit`/`tagCommit`（40-hex，tag 在 measured 之后）、`evidenceOnlyDiff:true`、`engines:"^24.22.3 || >=26.4.0"`、`authors:[…]`；
- `packages`: 3 个 `{name, version, tarballSha256, tarballBytes}`，必须与 dist tarball 实测、`manifest.json` 逐一相符（`--dist` 重算；缺 dist → `CANNOT-DECIDE`）；
- `gateLedger`: **12 行**（G01–G12），每行 `{verdict:"pass", exit:0, evidence:"<非空引用>"}`；`cannot-decide` 永不绿；回填顺序：先组装 G01–G10 行与 G11/G12 的引用（G11 行 evidence 可指向最终 `release-evidence.json` 自身、G12 指向 `review-receipt.json`），运行 G11 校验（runner 只判形状/绑定，不递归自证），最后 G12 receipt 与全量 `run-gates`；
- `parity`: `{assertionsSha, total, passed:total, blocked:0, deletionsUnmapped:0, implemented, equivalent, deleted}`（当前 360 = 337+7+16）；
- `migration`: `{dryRun:true, commit:true, rollback:true, countsMatch:true, hashMatch:true, unresolvedExplicit:true, reportPath:"…"}`（G5 的 8 步迁移/回滚实测证据；installed-CLI 证据）；
- `freshProfile`: 如上（registry 来源 fresh home、all/host boot、12/8 行、host 不加载 client）；
- `realMachine`: `web` 必须 `{result:"pass", nodeVersion:"26.4.0", artifacts:[…]}` 且 Node 满足 engines；`desktop` 可 `{result:"pass", …}`（若验）或 **`{result:"waived", reason:"…", scope:"user-2026-11-18-web-only"}`**（DCR-G6-1：用户 2026-11-18 验收口径只要求 npm Web 真实升级/验证，不要求 desktop 迁移/重启；`reason` 必须非空且 `scope`/`reason` 明确指向 Web-only 口径；缺 reason 或未指向 Web-only → `REAL_MACHINE_WAIVER` FAIL；`desktop.result:"fail"` 或缺失 → FAIL；不允许伪造 pass）；
- `review`: `{reviewer, independent:true, verdict:"pass", covers:[7 轴]}`（与 G12 receipt 同一独立复核人）。

```powershell
node packages/scripts/verify-release-evidence.mjs --root <tree> --evidence <release-evidence.json> `
  --dist <dist> --tag v0.70.1 --json
```

## 5. G12 独立复核（`verify-review`）

Receipt 形状：`{reviewer, authors[], independent:true, date, verdict:"pass", covers:[budget,structure,parity,platform-contract,migration,real-machine,release], items:[{axis,criterion,verdict:"pass",evidence}]}`；reviewer 不得在 authors 中；7 轴各至少一项；`date` 合法。现有 pre-release receipt（`g1a-review`；7 轴 **12 items**；`verify-review --receipt` exit 0）可作为发布记录基础；若 G6 前代码/证据变化，由独立复核人更新并重新签名。`verify-review` 对 md 报告/缺轴/作者复核/无证据一律 FAIL，不自动把报告当 PASS。

## 6. 全量门禁收口与发布后验收

```powershell
node packages/scripts/run-gates.mjs --root <tree> --typescript <rc2-typescript> `
  --dist <dist> --evidence <release-evidence.json> --tag v0.70.1 --receipt <review-receipt.json> `
  --tag-receipt <review-receipt.json> --readings <host-readings.json> --repo <tree> `
  --registry-url <registry> --fresh-evidence <fresh-evidence.json> --version 0.70.1 --json
# 期望：12/12 implemented PASS，exit 0；tests 518/518；doc-links PASS；G08–G12 全部真实输入（非 rehearsal）
```

发布后验收（对用户负责的最后一步）：fresh registry profile 安装 `@lmzhen/dsh-evolution-all@0.70.0`（或 host）→ 真实宿主启动 → 记录 `host-readings.json`（all 12/host 8 行、设置 7 ns/44 字段、10 视图、8 语、审批/维护/工作区写与 undo、迁移/回滚）→ 把 Web 真机读数写入 `realMachine.web` 与 G11；更新 `review-receipt.json` 的 release 轴为发布后实测（或由独立复核人另签）；重新跑 G08–G12 与全量 `run-gates`；归档 ledger/证据；npm 包保持 0.70.0 不改写（若需修，bump patch，不复用/移动已发布版本/tag）。

## 7. 已知限制 / waiver（发布证据必须如实携带）

- **R9-2（Round 11 更新）**：mock provider 真机（`g5-mockmodel/recheck-final`，最终 dist `03b1a00c`）已关闭 `maintenance_probe`、`skill_manage`、`memory` 直调与 `skill_search`（注册/调用/真实命中；工具目录 37 含 5 个 family 工具）；`curator.run` 确定性运行、`merge scan/candidates/pair` 真实返回（`NEEDS_LIVE_SESSION`/确定性预筛）已验。**仍留 first-model-run**：curator 破坏性写（archive/consolidate）、`merge decision`/authoring 真写（设计边界 `NEEDS_LIVE_SESSION`）；`/evolution review|learn` 仍 NOT_IMPLEMENTED。
- **DCR-G6-1**：desktop 真机按用户 2026-11-18 口径 waived（Web 必验）。
- **G5 覆盖边界**：迁移 fixture 是最小旧 home（store-v2/merge/approval 旧态由 G2 单测覆盖）；8 语断言为入口/标题/副标题/10 导航（设置卡文案仅 zh 断言）；host 形态无 UI/写路径；`/graph edit` 需完整 SKILL.md（frontmatter）；`history.skills` 不列已归档技能；`ui-final.json.consoleErrors` 含 2 条 3098 平台 gateway 401（视图 `crashed:false`/`failures:[]` 为真）。
- **R10-6（Round 11 关闭）**：`r10/final-dist-report.md` 已在最终 dist（`930,484 B` `649c8aee…`/ec262）上重做 boot（仅 token 行/无 warning）、settings 7 ns/44 字段、UI 10/10 视图（整理不崩）、审批真写/undo、维护与 curator run，全部 PASS；`r11b` 上 `g5-mockmodel/recheck-final` 又验证最终 dist（`930,988 B` `03b1a00c…`，含 P1 工具 schema 修复 + `registerToolSafely`）boot 仅 token 行、工具目录 37、4 个模型工具真实调用 PASS。**G6 fresh registry 安装后仍须重做 Web 读数/审批/UI 并写入 `host-readings.json`/`realMachine.web`**（本地 tarball fresh 不由 registry fresh 替代）。\n- **G05**：默认冻结契约（`verifiedAgainstSource:false`）；`--platform <rc2 packages>` 的 live 复核已在 Round 10 留档（9 checks，`verifiedAgainstSource:true`）。
- **贴顶余量**：migrate 2,492/2,500、maxSpec 986/1,000、maxFile 580/600、shared 1,198/1,250、generated 26/30、scripts 26/30 文件；G6 前避免再堆。
- **旧 0.69.1 线**：冻结在 `9801ee2de`，只读；1.0 发布不修改旧包/旧 home；旧用户迁移走 `migrate home`（sunset 0.72.0）。


## 8. GitHub CI 发布（0.70.1 起；推荐）

`0.70.1` 起改为 **tag 触发 + GitHub Actions OIDC 发布**（文件 `.github/workflows/release.yml`；与既有 npm trusted publisher 绑定的 repo/workflow/environment 完全一致：`lmzhen/dsh-evolution` / `release.yml` / `npm-publish`）：

1. **本地准备（tag 前）**：完成修复/文档/独立复核 receipt + `evidence/host-readings.json`；提交 measured commit；evidence-only commit 后打 annotated tag `v0.70.1`；本地 `verify-tag-evidence`/`verify-review` PASS。
2. **push**：`git push origin evolution-1.0` 与 `git push origin v0.70.1`（本机需清失效代理：`git -c http.proxy= -c https.proxy= push ...`；不要 push 旧 0.69.1 tags/main）。tag push 自动触发 `release` workflow。
3. **build job**（ubuntu、Node 26.4.0、npm 12.0.2、pnpm 11.28.5）：checkout family tag → checkout `deepseek-ai/deepseek-harness@dsh-v<platform-line.version>` 到 `upstream` → **先**在未 overlay 的 upstream 上 `pnpm install --frozen-lockfile` 并 `compile-referenced-projects.ts host-libraries`（构建 vendor/util/platform JS，~4–5 分钟；**必须在 overlay 之前**，否则 upstream host bundle 会尝试打包家族包并因入口布局不同失败）→ `ci-overlay.mjs --upstream upstream` → pnpm lockfile-only + 冻结安装 → `build-lib` → `prepare-release --scope @lmzhen --version <tag>` → tests 527 → G01–G08 → 上传 `evolution-dist` / `evolution-gates` artifact（≈11–16 分钟）。
4. **publish job**（`environment: npm-publish`，required reviewers；`id-token: write`）：下载 build 的 `evolution-dist`（不重建）→ 按 `publish-order.json` 依次 `npm publish "$PWD/dist/<tarball>" --provenance --access public`（runtime → all → host）→ 轮询 registry 直到三版本可见（npm 202 异步，≤25 分钟）；**无 npm token/OTP**。**tarball 必须用绝对路径**：npm 12 会把裸相对 `dist/foo.tgz` 当作 `github:dist/foo` 简写并报 `EALLOWGIT`（第 3 次 CI run 实测）。
5. **批准**：build 绿后，在 GitHub Actions run 页面 Approve `npm-publish` environment（required reviewer = 账号本人）；未批准时不会发布。
6. **发布后**：下载 CI artifact 作为 canonical dist（与本地 clean-build 对照 sha）；`verify-published --registry-url https://registry.npmjs.org --fresh-evidence <fresh>`（G09）；fresh registry 安装 all/host + Web 真机读数（R10-6）；更新 `host-readings.json`（post-tag evidence commit）；独立复核更新 receipt（post-publish release 轴）；组装 `release-evidence.json`（lab；`publish.mode=trusted-publishing`/`provenance=true`/CI run URL）→ G11；G12；全量 `run-gates` 12/12；文档刷发布后状态。

**已踩过的坑**：①overlay 必须在 upstream `host-libraries` 之后（否则 upstream host bundle 尝试打包家族包而失败）；②`verify-structure.mjs --json` 约 461 KB，不能 `process.exit()`（Linux 管道写截断会让 G07 structure 锚点报 `ANCHOR_BASELINE_UNREADABLE`）——已改 `process.exitCode`；③`npm publish` 传裸相对 `dist/x.tgz` 会被 npm 12 当 `github:` 简写（`EALLOWGIT`）——用绝对路径。

**实际发布记录（R15）**：第 4 次 run `49729886929`（tag `v0.70.1`→`ca0f7adbf`）build `153193227411` success → `npm-publish` 批准 → publish `153195063066` success（3× “Signed provenance statement”，sigstore logIndex 4431801374/4431801810/4431802001；PUT 05:56:31/37/41Z；06:01:59Z 三版本可见）；registry 三包 `latest=0.70.1`；r17 fresh registry 验收 PASS；全量 12/12 PASS。**tag 已 push 且不可移动**（移动会重触发 CI 并因 0.70.1 已存在而失败）；post-publish receipt/readings/docs 走 tag 之后普通提交。

**注意**：GitHub `npm-publish` environment 当前只有 required reviewers、无 deployment branch policy；建议在仓库设置里限制到 `v*` tag。旧 `main` 上的 0.69.1 `release.yml` 不受影响（tag 触发的是 tag 树的 workflow）。
