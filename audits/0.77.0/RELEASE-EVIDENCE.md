# 0.77.0 发布证据

状态：**已发布并完成发布后验收（2026-12-23 Asia/Shanghai）**。0.77.0 经 tag `v0.77.0` 的 GitHub Actions run [51362831328](https://github.com/lmzhen/dsh-evolution/actions/runs/51362831328) 构建、门禁、OIDC trusted publishing 发布到公共 npm；三包 `latest=0.77.0`，registry tarball 与 CI 工件逐字节一致；全新隔离 home 从 registry 新装 all/host 通过；registry 新装 + 种子数据的 rc.4 Web 真机 **29/29** 通过。本文件先随 tag 树提交候选证据，发布后事实在 post-tag docs commit 回填（**tag 未移动**）。

## 1. 范围

- **版本**：0.77.0（root + 3 包 manifest、`FAMILY_VERSION`、`RELEASE_VERSION`、`gen-registry.familyVersion`、workflow 标签一致；无新增依赖/路由/op；平台线保持 DSH `0.3.0-rc.4`）。
- **功能**（均在 0.76.0 之后、本版本首次发布）：
  - 技能阅读（`e90dc4f81`）：主正文/历史正文默认平台 `MarkdownText` 渲染 + 原文；历史差异 `原文 | 两版正文`；首版 `查看整篇新增`。
  - 改动预览（`562fae32c` + 独立默认 flip `e7c7e59c9`）：正常版本差异默认“改动预览”（自包含 Markdown 片段 + 位置/改动处/摘要/元数据；A″-refs 引用/脚注/方括号整项 plain）；两版正文/原文次级；首版可渲染默认“整篇新增”，否则原文；fallback/长卡折叠/预算/8 语。
  - 独立审查后清理（本提交）：详见 [CLEANUP-ADJUDICATION.md](../release-0.77.0/CLEANUP-ADJUDICATION.md) 与 `evidence/reviews/`。
- **未发布**：本文件写入 tag 树时尚无 0.77.0 registry 版本；发布后回填。3080 保持 0.76.0（PID 232160），本版本发布不自动升级用户正在运行的 3080。

## 2. 独立审查 → 清理

- 三份新上下文独立审查（`audits/release-0.77.0/`）：代码质量（P0=0/P1=2/P2=7/P3=8）、正确性（P0/P1=0；P2=2/B3；P3 若干）、发布就绪（阻塞=版本/expiry/证据树/文档）。
- 已修：Q-01 大 gap DP（1000×1000 不允许配对 gap 28ms，原 1865ms/builder 3.6s）、Q-02 未闭合数学 O(n²)（7990 行 scan+positions 22ms，原 1.6s）、Q-04 setext、Q-05/B1/B2 focus 截断与 clipped、B3 type7 段内不建栈、B4/B5/B6/B7 解析边界、B8 尖括号链接、B9 空标题、B10 定义/脚注下划线、B11 表头、Q-06 字面默认断言、Q-07 关键回归（成本/截断/split/阈值/路由 missing+error+校验顺序）、Q-08 证据口径（真实 longtask、脚本入库、meta 断言）、Q-10/Q-11/Q-12/Q-14 等清理。
- **Q-03 驳回**：rc.4 `parseGfmWithMath` 实测脚注定义后的 `## Fake heading` 是真实 heading（`footnoteDefinition | heading | paragraph`）；原行为正确，临时抑制已回退并加平台一致回归。
- 仍记债（不阻塞，写入 `docs/features.md` 与裁决表）：三处 Markdown 识别器未完全统一（Q-09 部分）、多行 focus 无公共上下文行（Q-13/B12）、scanSegments≥80/routes 590 行（Q-15）、摘要逐字锁/手工 key 清单（Q-16）、Normal/First 重复与无组件级单测（Q-17）、fuzz 残余启发式边界（type7 容器归属/脚注+数学/链接定义跨片段等）。

## 3. 本地验证（0.77.0 最终候选树）

- **构建**：overlay `ci-overlay --no-clean` + `build-lib` exit 0（tsc -b + client tsdown；`evidence/build.log`）。
- **打包**：`prepare-release --scope @lmzhen --version 0.77.0` exit 0（`evidence/pack.log`；仅本地候选，不发布此本地包）：
  - `lmzhen-dsh-evolution-0.77.0.tgz` 837,813 B，sha256 `24b55e888c9ad74685cc08ec573dc1331323835a874294b93335ebbda3a96d6d`
  - `lmzhen-dsh-evolution-all-0.77.0.tgz` 5,284 B，sha256 `3d6ad1b3ba6ef8e7f60c2f71140c28e0e0029210e8e0fe287eb6a1229afa2d`
  - `lmzhen-dsh-evolution-host-0.77.0.tgz` 4,092 B，sha256 `d52b38240263361ffc0b07f2e72e812c91b264fd8585305b987a495357f92375`
  - 候选清单/顺序：`evidence/candidate-dist-manifest.json`、`candidate-publish-order.json`；CI 发布产物以 tag run 工件为准（不拿本地 Windows pack 绑定 registry 字节）。
- **全量测试**：`node --test "packages/evolution/evolution/tests/**/*.test.ts"` → **626 tests / 625 pass / 1 skipped / 0 fail**（`evidence/full-tests.log`；1 skip 为既有可选平台 lane）。
- **G01–G08**（`DSH_EVOLUTION_PLATFORM=<overlay>/packages`，`--dist packages/evolution/dist`，全部 **8/8 PASS**，`evidence/gates-G01-G08.log`/`.json`）：
  - G01 budget PASS：shared 2659/2712、platform 3891/4000、domain 18928/30000、client 8192/10000、total 44288/50000、rows 0 改动、maxFile 598/600、fn.ge80 29/30、fn.over100 0/0、tests 626 declared/23,398 行/136 specs、scripts 29/30。
  - G02 structure / G03 generated / G04 expiry（target 0.77.0，migrator expires 0.78.0，零 waiver）PASS。
  - G05 platform-contract PASS：platform-source **12 live checks**、rows 12/8、envelope true、0 violations。
  - G06 parity PASS：259 implemented / 95 deleted / 0 pending；G07 mutations PASS：**25/25** killed（57.9s）。
  - G08 release-artifacts PASS：3/3 tarballs，文件 329/13/13，rows all=12 / host=8。
- **freeze/assets**：`check-freeze` 130/130（`version:0.77.0`、changed/missing/approved 空）；`check-assets` exit 0、31 项、退休 11 项既有（`evidence/freeze-check.json`、`assets-check.json`、`freeze-rebaseline.json`、`budget-G01.txt`）。
- **隔离 rc.4 候选真机**（本地 0.77 runtime 包装入已有 seeded clone home，新宿主 3127，Chrome headless 1440×900；脚本 `evidence/scripts/cdp-accept-changes.mjs`）：**29/29 PASS、accept-exit=0、0 console/runtime error、57 evolution API 请求**（`evidence/candidate-acceptance.log`、`candidate-acceptance-results.json`、`screenshots/01…15`）：
  - 默认改动预览/两版正文/原文、缓存与请求计数（默认 1 diff+0 body；切两版正文 +2 body；切回/原文 0）、关闭焦点回位、打开后工具栏可见（top 84 / bottom 114 / vh 802）；
  - 位置/题头/无标题/空标题/表头/长卡折叠/refs plain/HTML 提示/inline code/行内数学/尖括号链接/单列表格；元数据（简介/仅 allowed-tools/strictFailed/hidden/边界）与摘要；纯重排；标题+正文；large/omitted；too-large fallback（1100 段）；25 处截断；首版 51 行 frontmatter 默认整篇新增、原文 0 新请求、frontmatter-only 空正文；800/390 无横向溢出。
  - **真实 longtask 采样**：`PerformanceObserver({entryTypes:['longtask']})` + 70ms 校准 busy loop；观测 `[60,79,100,112,100]` ms，**max 112ms ≤ 200ms**、>200ms=0、`observer:true`（不是旧空样本）。`meta.otherOnly` 断言已修正（summary 含“其他设置也有更新”，不含正文，0 卡、默认改动预览）。
- **独立 oracle/fuzz（只读复算）**：rc.4 `parseGfmWithMath` 对 22 组设计反例（脚注标题/列表+`---`/setext/type7 段内/引号属性/`</pre >`/脚注+math/type6 html/空标题/定义/列表围栏/脚注列表等）与实现一致；独立 fuzz 残余（旧 28 → 新 13，2995 样本 7 条）均为 type7 容器归属/脚注+数学/定义跨片段类启发式边界，记入已知限制，不作为新阻断项。

## 4. 发布步骤（1.0 实际机制）

1. 提交本发布准备树（版本/文档/DCR/账本/证据/审查报告）并推 `evolution-1.0`。
2. 本地 annotated tag `v0.77.0` → 发布提交；`git push origin v0.77.0`；`.github/workflows/release.yml` 在 tag 上运行：freeze/assets → upstream rc.4 构建 → overlay → build-lib → pack 0.77.0 → 626 tests → G01–G08 → 上传 `evolution-dist`/`evolution-gates` → `npm-publish` environment 审批 → OIDC trusted publishing（runtime→all→host）。
3. 审批（`npm-publish` environment，required reviewers）；用户已明确要求“清理之后进行版本发布”，发布范围为 0.77.0 stable。不使用直接 CLI npm publish（无 OTP/2FA 需求；OIDC 无需 npm OTP）。
4. 发布后：核对 run `success`、三包 `npm view ...@0.77.0`、`dist-tags.latest === 0.77.0`、provenance/attestations、下载 tarball sha/bytes 与 CI manifest 一致；在**全新 `DSH_HOME`** 从 registry 新装 all/host，验证 12/8 行与启动/API；在新 home 种子技能后做 registry 版 Web 真机（默认改动预览/两版正文/原文/首版/长卡/首版 51 行等）；回填本文与 `docs/developer/release-runbook.md`（post-tag docs commit，不移动 tag）。
5. 3080 不自动升级：保持用户当前 0.76.0；用户另行要求再升级。

## 5. 发布后回填（已验证）

- **GitHub Actions**：run [51362831328](https://github.com/lmzhen/dsh-evolution/actions/runs/51362831328) 整体 **success**（build job 15:00:12–15:04:07 UTC；publish job 15:04:39–15:09:40 UTC）。build job `158687352218`：24/24 步成功（freeze/assets、upstream rc.4 构建、overlay、build-lib、pack 0.77.0、626 tests、G01–G08、上传工件）。publish job `158690363999`：`npm-publish` environment 已批准（deployment `8794658963`，`environment_ids:[20016144300]`），OIDC 发布三包成功。运行 JSON/工件：`evidence/ci/run.json`、`evidence/ci/gates.json`、`evidence/ci/lmzhen-*.tgz`、`evidence/ci/dist-manifest.json`。
- **CI 门禁工件**：`evolution-gates/gates.json`（20,545 B）随 run 工件归档于 `evidence/ci/gates.json`；build job 全绿（G01–G08，含 G05 live、G07 25/25、G08 3/3；以工件/运行结果为准）。
- **Tag**：annotated `v0.77.0` → tag object `281237051d06111e27ee3251639e0f53cd7eb4dc` → commit `b04b7e0c8bfc016c8471cc994d99b1dabd74ed91`（`evolution-1.0`）；发布成功后**未移动**（post-tag docs commit 只追加在分支上；tag 仍指向发布提交）。
- **公共 npm registry**（`evidence/registry/`）：三包 `0.77.0`、`dist-tags.latest=0.77.0`、带 SLSA provenance/attestations：
  - `@lmzhen/dsh-evolution@0.77.0`：837,735 B；sha256 `b526394b5a0e97147d26d6e641050db1fe19ebd677796be93e285e1141883f39`；shasum `276635e33fea357c5cdc8ce45461ad445534632e`；integrity `sha512-n48BmnYElCTImnfE42ZIp4NiwhvKtnXB/jh692cKyQ7P4qVth3o/tecgEPWXEgOOVO3Kp6pEO0Eaa83Kyob5Eg==`。
  - `@lmzhen/dsh-evolution-all@0.77.0`：5,186 B；sha256 `890a2ba912b6f48d55f422c82b80c10154ffe667d9c49c7e879733210fbd4136`；shasum `f07faf33b399afe7fe5491b8af4e72a136e8e62c`；integrity `sha512-PCBrWudRZoAqXxetY9ZeHpyELBPvPz1j5UeGRfu3YsKxZ5z08qraoxW99GSvvWKEF7t+KSxWz3AvcBUIQkYlVQ==`。
  - `@lmzhen/dsh-evolution-host@0.77.0`：3,998 B；sha256 `6d0913bf63b788141c7c62518fdb97b30e7154a89c117ea8dac63b72a540994e`；shasum `2e38aa109b3a0ca1d63257b978b341b9d39292e9`；integrity `sha512-y/LVwNZDVwveJKVNP2aBGPSBFgsT3OlKwRyc0pmEELCSdpb5/oPXwMYEkfxQUDdvMRp235kmBIyIzLc8H4hn0w==`。
  - **Registry vs CI 工件逐字节一致（3/3）**：上列 837,735/5,186/3,998 B 的 registry tarball 与 `evidence/ci/lmzhen-*.tgz`（CI Linux pack）sha256 全等。**本地 Windows 候选包（837,813/5,284/4,092 B）与 CI 包大小不同**（预期：Windows 本地 pack vs Linux CI；registry 校验只认 CI 工件，不以本地 pack 绑定）。本地候选仅作 pre-tag 真机证据；发布版真机另见下条。
- **公共 npm fresh install（真实 rc.4 CLI，`D:\dsh\_lab\dsh-compat-rc4\inst4\...\bin.js`）**：
  - all：隔离全新 `DSH_HOME=home-public-077-all`；`plugin --profile web add '@lmzhen/dsh-evolution-all@0.77.0' --save-exact --registry=https://registry.npmjs.org/` exit 0；profile deps 仅 `"@lmzhen/dsh-evolution-all":"0.77.0"`；installed runtime/all=0.77.0；`--dump-config` exit 0（1452 行）：rows=10 + runtime=1 + bare root=1 = **12 行**（`evidence/fresh/fresh-all-*`）。
  - host：全新 `DSH_HOME=home-public-077-host`；`add '@lmzhen/dsh-evolution-host@0.77.0'` exit 0；deps 仅 host 0.77.0；installed runtime/host=0.77.0；`--dump-config` exit 0（1435 行）：rows=7 + runtime=1 + bare=0 = **8 行**（`evidence/fresh/fresh-host-*`）。
- **Registry 新装 + 种子数据的 Web 真机验收**：全新 `DSH_HOME=home-web-077-accept` 从 registry 新装 `all@0.77.0`（exit 0，installed runtime/all=0.77.0），把隔离种子 Vault（`reading-accept-20261223/home/evolution`，15 个技能/历史版本）复制进全新 home；rc.4 宿主 3127 启动；Chrome headless 1440×900 驱动入库脚本：**29/29 PASS、accept-exit=0、0 console/runtime error、57 evolution API 请求**（`evidence/registry-web/acceptance.log`、`acceptance-results.json`、`shots/01…15`）。覆盖默认改动预览/两版正文/原文、请求计数（默认 1 diff + 0 body；切两版正文 +2 body；切回/原文 0）、关闭焦点回位（`active="与上一版比较"`）、打开后工具栏可见（top 84 / bottom 114 / vh 802）、位置/表头/长卡/refs plain/HTML/行内数学/大块/too-large/25 处截断/首版 51 行 frontmatter/800/390 等；**真实 longtask**：`[56,94,76,59]` ms、max 94ms ≤200ms、>200ms=0、`observer:true`（70ms 校准）；`meta.otherOnly` 断言修正后通过。
  - 说明：全新浏览器 profile 首次进入平台会弹平台自带 onboarding「预览版说明（继续）」对话框，会抢焦点并干扰焦点回位断言；验收脚本已循环关闭平台 onboarding（不改产品代码；与 0.76.0 Web 验收同样关闭登录弹窗的既有做法）。这不是本插件缺陷；在种子 clone 浏览器 profile（无该弹窗）与关闭弹窗后的全新 profile 上，关闭比较后焦点均回到“与上一版比较”。验收后 3127 已停、端口释放。
- **3080**：保持用户运行中的 0.76.0（PID 232160、127.0.0.1:3080、HTTP 401），未重启/未改其 home；0.77.0 发布不自动升级 3080，由用户另行决定。
- **回滚/恢复**：数据/写路径无 schema 变化；用户侧回退可精确安装 `@lmzhen/dsh-evolution-all@0.76.0`；代码回滚见 §6。

## 6. 未验证 / 边界

- 未声称：桌面端/其它浏览器、真实模型对话 E2E、真实账号登录、暗色/16px/键盘/390 触摸滚动专门截图、8 语母语审校/en/de/ru 截图、服务端 HTTP 层 200k/1000 段 P95（纯函数已测：大 gap 28ms、未闭合数学 22ms）、G09–G12（1.0 发布链只跑 G01–G08；G09 可发布后可选补跑；不声明七轴 receipt/旧 evidence）、完整 Q-09 解析器统一。
- 兼容边界：`history.diff` 无 `includeChanges` 响应与旧版一致（无 `changes` 键）；新客户端对旧宿主（无 `changes`）走 fallback 原文/两版正文（代码+单测推导，未真机旧宿主）；旧客户端对新宿主忽略未知字段。v0.77.0 数据/写路径无 schema 变化，用户侧可精确装回 `all@0.76.0` 回退；默认 flip 可 `git revert e7c7e59c9`；整功能回滚 `562fae32c`（未演练与 reading 叠加后的完整 revert）。
