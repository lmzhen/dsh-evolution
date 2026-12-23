# 0.76.0 发布证据

状态：**已发布并验收完成**（2026-12-23）。0.76.0 经 tag `v0.76.0` 的 GitHub Actions 发布到公共 npm；CI 构建/门禁、发布、公共 registry 元数据、隔离 fresh install 与 `--dump-config` 已验证，Issue #34/#35 与 PR #36 已致谢回复并处理关闭。

## 范围

纯插件侧根治 GitHub Issue #34、#35 与 PR #36 修复的问题；不依赖、不修改上游平台（平台线保持 DSH `0.3.0-rc.4`）。

- **Issue #35 citation 扫描误报**：citation 扫描从 `shared/references.ts` 拆到 `diagnosis/reference-citations.ts`；按文件类型分派（Markdown：真实链接/图片/引用定义 destination + 显式 support 路径；非 Markdown：只认显式 support 根路径或 `./`/`../` 相对路径）。删除 `isLinkDestination` 字符相邻启发式与代码文件上的裸 `name.ext` token 扫描；保留相对所在文件目录解析、fence/inline-code、URL/prose 语义与 pass-through rewrite。`reference-rewrite.ts` 归位到 `domain/skills/reference-rewrite.ts`，消除 shared 旧实现。回归见 `tests/domain/references.test.ts` 的 issue #35 用例。
- **Issue #34 support 读证据**：新增 `shared/support-read.ts` 的完整内容证明观察器 `observeSupportRead`：路径来自参数（解析 JSON 字符串）/meta/banner（含 dsh-ops compact `[Base: "..."]`+`=== FILE: "basename"`），内容来自官方 `read` 信封/meta、raw 文本或通用完整行号视图（`N | text`、`N|text`、banner + 1..N 行号及 dsh-ops 可逆转义解码），要求逐字节与 DB 当前内容及 hash 相等；一个结果可同时为多个各自匹配的 support 文件记证据，只有同 hash 多 target 才判歧义并拒绝；截断/片段/越界/空标记不足均拒绝。`platform/tool-evidence.ts` 不再有工具名白名单并逐个落账；`platform/tool-events.ts` 删除 `DEFAULT_SUPPORT_READ_TOOL_NAMES`/`pathArgumentOf`；`usage-model.ts`/`usage-service.ts`/`rows/skill-authoring.ts` 删除 `supportReadToolNames` 双 owner；`PARAM_CATALOG` 保留 99 行但将 `skill-usage.supportReadToolNames` 标为 retired（`verify-parity.mjs` 的 `PARAM_RETIRED`），文档 `docs/configuration.md`/`docs/tools.md` 同步。回归见 `tests/platform/tool-events.test.ts`（真实 dsh-ops inspect/compact/多文件/可逆转义/空文件/截断/snippet/同内容歧义/PTC 负例）。
- **PR #36 aux review message source**：新增 `platform/llm-messages.ts` 统一构造请求消息：assistant 前缀 `{id, role:'assistant', content, source:{kind:'model', provider, model}}`（新 id、无 replayState），user 前缀/history/fallback 保持 request-only `{role:'user', content}`（无 id/source），provider/model 与 stream 同源；`curator-model.ts` 的用户输入复用同一构造器。回归见 `tests/platform/review-aux.test.ts` 的 rc.4 `forAdapter` 契约测试（含 user 无 id/source 与 assistant 无 replayState 断言）。

## 本地验证（0.76.0 工作树）

- 研究结论先行存档：[issue triage 报告](../issue-triage/2026-12-23-ISSUES-34-35-PR-36.md)（提交 `49f72aefc`，先于代码修复提交）。
- 根治实现提交：`61d13a726`（三项根治）+ `75c04933d`（独立复核后补真实 dsh-ops 格式与 Markdown 边界）；发布提交 `c71bc274eb3b44304d0128e183c7b477a9a620b7`。
- 单元测试：`node --test "packages/evolution/tests/**/*.test.ts"` → **610/610 pass，0 fail**（0.76.0 版本 bump + 复核修复后的完整套件；首轮 608/608 后新增真实 dsh-ops 格式与 Markdown 边界回归）。
- 静态/契约/发布门禁（隔离 overlay `upstream-rc4`，`prepare-release --version 0.76.0` 后）：**G01–G08 8/8 PASS**
  - G01 budget：0 violation（1 pending section，为预期）
  - G02 structure：0 violation；G03 generated：0 violation
  - G04 expiry：0 violation（`targetVersion=0.76.0`，`migrate-v1-e2` 续期至 `0.77.0`，零 waiver）
  - G05 platform-contract：11 live anchors @ `0.3.0-rc.4`，rows 12/8，client envelope=true
  - G06 parity：259 implemented / 95 deleted / 0 pending / 0 violation（`supportReadToolNames` 退役）
  - G07 mutations：25/25 anchors killed
  - G08 release-artifacts：3/3 tarballs；`evolution` 802104 B、`evolution-all` 5284 B、`evolution-host` 4092 B；文件数 316/13/13
- Freeze/assets（0.76.0）：`check-freeze` 122/122 checked，changed/missing/approved 为空；`check-assets` approved 为空（退休资产仅既有列表，无新增资产变更）。
- 发布准备：版本 0.76.0（root + 3 package manifests + `FAMILY_VERSION` + `release-common` + `gen-registry.familyVersion` + workflow label）；`expiry-registry` 续期至 0.77.0；freeze ledger 以 0.76.0 工作树重基线（122 files）。
- 独立复核：第 1 轮发现 #34 的 3 个 P1（dsh-ops 可逆转义、多文件整体判歧义、compact 缩进/`[Base]` 路径）与 5 个 P2；已全部修复并加入真实格式回归。第 2 轮独立复验（`75c04933d`）结论 **P0=0，P1=0，可发布**；P1-1..3 与 P2-1..5 全部关闭。详见 [INDEPENDENT-REVIEW.md](./INDEPENDENT-REVIEW.md)。

## CI / npm / fresh 验收

- **GitHub Actions**：run [51247511171](https://github.com/lmzhen/dsh-evolution/actions/runs/51247511171) `success`；`build + verify release` job `158298597085`（04:30:27Z–04:35:00Z）成功；`publish to npm (OIDC trusted publishing)` job `158300981870`（04:38:11Z–04:45:53Z，经 npm-publish environment 批准）成功，日志显示 `all three versions visible: 0.76.0`。
- **CI 单元测试**：`610 tests / 608 pass / 0 fail / 2 skipped`（Linux 跳过可选平台源码 lane）。
- **CI 门禁 G01–G08**：8/8 PASS（[0.76.0-gates-ci.json](./evidence/0.76.0-gates-ci.json)，G01 1 pending 为预期；G07 25/25 anchors；G08 dist 校验）。工件：`evolution-gates` id `17627910302`（3,598 B，`sha256:144c9d29b0f5205df1e3a9998018e9c0610a299a2c89a9f2fbb2348fac71e50d`）；`evolution-dist` id `17627601858`（812,946 B，`sha256:48e5aff76cb298cbe96e04878170999eea4c8789b3ec94dc0210d28aed5fa812`）。
- **Tag**：annotated `v0.76.0` → tag object `6ef6205f69142fbc8448d229aa52a360a05c4437` → commit `c71bc274eb3b44304d0128e183c7b477a9a620b7`；发布成功后未移动。
- **公共 npm registry**（[0.76.0-registry.json](./evidence/0.76.0-registry.json)）：三包均 `0.76.0`、带 SLSA provenance v1；`@lmzhen/dsh-evolution` integrity `sha512-3zfvusF0exv0UVP6cHFTjveglunYwMLkJ3MjG8oevQvsnOgpk+Dgvl+ECI5SuoqxKTa4U1apDUga5bNwtHLLmQ==`；`-all` `sha512-+QVyMFC7xZ9PRkFU0x84hlBJSx0LtM5r3Vs/QwJ50DGk2dOYgkZy51OVu7692gXTXIqieAOSbiqkfg/w7c7c2g==`；`-host` `sha512-5Wee6VahTxLSEhWPnGyYfzaD6Ybbs51d4eMdQlaz+ZSJn+m6yKfCuE3peowJygiv5B/QBo7T+XIm276wjD1R2A==`。
- **公共 npm fresh install（真实 rc.4 CLI）**：隔离 `DSH_HOME=D:\dsh\_lab\evolution-1.0\r96-rc4-build\home-public-076`，CLI `D:\dsh\_lab\dsh-compat-rc4\inst4\node_modules\@deepseek-ai\dsh\lib\bin.js`；`plugin --profile web add '@lmzhen/dsh-evolution-all@0.76.0' --save-exact --registry=https://registry.npmjs.org/` 成功（resolved 9 / reused 7 / downloaded 2 / added 9；日志 [0.76.0-fresh-install.log](./evidence/0.76.0-fresh-install.log)）；安装得到 `@lmzhen/dsh-evolution@0.76.0` 与 `@lmzhen/dsh-evolution-all@0.76.0`；`--profile web --dump-config` 退出 0（日志 [0.76.0-fresh-dump-config.log](./evidence/0.76.0-fresh-dump-config.log)）。
- **Web 端真机安装验收（发布后补验，2026-12-23）**：隔离克隆真实 0.75.0 seeded web home（SQLite `VACUUM INTO` 一致性快照，源 home 未修改）→ 公共 npm 升级安装 `@lmzhen/dsh-evolution-all@0.76.0`（profile spec `0.76.0`、runtime/all 均 0.76.0）→ rc.4 真实宿主隔离端口 `3126` 启动（LISTEN；无新增 `startup-*.log`；`--dump-config` 1512 行 exit 0）→ 真实 Chrome headless（1440×900）渲染种子库 **10/10 Workbench 页面**（总览/技能库/记忆/复核/待我确认/合并建议/自动整理/维护/健康检查/诊断与参数），loading=0、读取失败=false、runtime exceptions=0、console errors=0，`/api/evolution/v1/query` 14/14 为 200；概览显示 2 技能/1 approval/3 review findings/1 health warning，健康检查 Scan complete、诊断 Pass 5。验收后按精确 PID 停止 3126 宿主并确认端口释放；3080/3081/3120/53925 PID 均未变。详见 [WEB-REAL-HOST-ACCEPTANCE.md](./WEB-REAL-HOST-ACCEPTANCE.md) 与 [evidence/web-real-host](./evidence/web-real-host/)。验收 home 未登录账号，未做真实模型 turn/dsh-ops 真机工具调用；测试宿主已停止，未留在后台。
- **GitHub 回复与处理**（均先致谢再说明已处理）：
  - Issue #34：已回复并 `completed` 关闭 — https://github.com/lmzhen/dsh-evolution/issues/34#issuecomment-7979847693
  - Issue #35：已回复并 `completed` 关闭 — https://github.com/lmzhen/dsh-evolution/issues/35#issuecomment-7979850394
  - PR #36：已致谢说明已落地等价修复与 user 请求消息契约修正，并关闭（未合并原分支）— https://github.com/lmzhen/dsh-evolution/pull/36#issuecomment-7979853283
- **发布后运维（2026-12-23）**：按用户指令将运行中的 3080 在线升级到 global DSH `0.3.0-rc.4` + `@lmzhen/dsh-evolution-all@0.76.0`（真实 home `D:\dsh\_lab\audit3\web-registry-0691`；旧平台 rc.2 / 插件 0.69.1；已备份、停止/重启 3080，升级后 10/10 Workbench 页面与 14/14 API 探针通过，3081/3120/桌面端未动）。记录见 [LIVE-3080-UPGRADE.md](./LIVE-3080-UPGRADE.md)。
- **本机 Node 升级与清理（2026-12-23 后续）**：默认 `node` 升级到 `v26.15.1`（用户态，保留 npm 12.0.2/prefix；`C:\Program Files\nodejs` 旧 v26.4.0 未动，需管理员才能替换）；3080 已在 Node v26.15.1 上重启为 PID `232160`（API 14/14、UI 重试通过）；旧测试宿主 3081/3120 与孤儿测试进程已停止并删除旧测试 home；旧 Chrome profile / 旧 lab 构建目录已清理，D: 可用空间约 +10.5 GB（52.16→62.66 GB）。记录见 [LOCAL-NODE-UPGRADE-AND-CLEANUP.md](./LOCAL-NODE-UPGRADE-AND-CLEANUP.md)。

## 未验证 / 边界

- 本机未安装/未运行真实 dsh-ops；#34 回归对照 `T-Auto/dsh-ops@HEAD` 的 `src/projections/native/{render,line-encoding,ranges}.ts` 真实输出格式构造 fixture（inspect `N | text` + reversible escapes notice、compact `N|text` + `[Base]` + `=== FILE: "basename"`、complete/notice、空文件），采用完整行号解析 + DB 内容/hash 精确匹配。真实 dsh-ops 其他格式若无法完整证明会被拒绝（不会误记）。
- 已知残留 P2（下一批，不阻断）：同一 compact 结果混合完整+部分文件时保守地整批不记证据；`(empty file)` 标记按整份结果判定（内容为空、风险低）。均无假阳或安全放开。
- 未做真实模型 live aux review E2E；PR #36 的 rc.4 `forAdapter` 契约由真实上游源码路径分析 + mock 边界单测证明。
- 未重启/修改用户当前运行的 host / 默认 `D:\dsh-homes\desktop`；fresh 验收使用隔离 empty home；Web 真机验收使用**克隆的 seeded home** 与 headless Chrome，只覆盖安装/启动/10 页渲染与种子数据读取；未做真实模型对话 E2E、交互式 CUA、真实 dsh-ops 工具调用或桌面安装器验收。验收 home 未登录账号（页面出现过登录弹窗，已关闭用于页面验收）。
