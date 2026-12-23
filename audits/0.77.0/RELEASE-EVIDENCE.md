# 0.77.0 发布证据

状态：**发布候选（2026-12-23 Asia/Shanghai），待 tag `v0.77.0` 的 GitHub Actions OIDC 发布与发布后 registry 验收回填**。本文件在 tag 树中记录发布前候选事实；发布后的 CI/registry/新装真机结果以 post-tag docs commit 回填（不移动 tag）。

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

## 5. 发布后回填（待 CI/registry 后更新）

- GitHub Actions run：_待回填_；build job：_待回填_；publish job/审批：_待回填_。
- npm：三包版本/`latest`/`integrity`/provenance：_待回填_；VERSION 0.77.0 未发布前 npm 404（已核 old latest=0.76.0）。
- 公共 npm fresh install（all / host）：_待回填_；fresh profile Web 真机：_待回填_。
- tag 指向与不变性：_待回填_。

## 6. 未验证 / 边界

- 未声称：桌面端/其它浏览器、真实模型对话 E2E、真实账号登录、暗色/16px/键盘/390 触摸滚动专门截图、8 语母语审校/en/de/ru 截图、服务端 HTTP 层 200k/1000 段 P95（纯函数已测：大 gap 28ms、未闭合数学 22ms）、G09–G12（1.0 发布链只跑 G01–G08；G09 可发布后可选补跑；不声明七轴 receipt/旧 evidence）、完整 Q-09 解析器统一。
- 兼容边界：`history.diff` 无 `includeChanges` 响应与旧版一致（无 `changes` 键）；新客户端对旧宿主（无 `changes`）走 fallback 原文/两版正文（代码+单测推导，未真机旧宿主）；旧客户端对新宿主忽略未知字段。v0.77.0 数据/写路径无 schema 变化，用户侧可精确装回 `all@0.76.0` 回退；默认 flip 可 `git revert e7c7e59c9`；整功能回滚 `562fae32c`（未演练与 reading 叠加后的完整 revert）。
