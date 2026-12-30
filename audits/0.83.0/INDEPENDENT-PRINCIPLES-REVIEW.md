# 0.83.0 平台线升级独立审查

- 日期：2026-12-30
- 审查角色：上下文独立子智能体 reviewer-rc2（只读审查；唯一新建文件为本报告）
- 仓库/分支：`D:\dsh\dsh-evolution-1.0`，`evolution-1.0`，未提交工作树
- 审查对象：家族 `0.82.0` → `0.83.0`，平台线 DSH `0.4.0-rc.1` → `0.4.0-rc.2`
- 平台事实核对源：`D:\dsh\_lab\dsh-040-rc2-source\extract\deepseek-harness-dsh-v0.4.0-rc.2`（tag `dsh-v0.4.0-rc.2`，commit `29eacede0b60be1d4943f53ab40854d55a207ffd`）；对照 rc.1：`D:\dsh\_lab\dsh-040-rc1-source`
- 结论：**PASS — no P0/P1 found**（最终快照 P0=0、P1=0；审查期间发现并已修复的 P1 见 §4）

## 1. 审查范围

最终工作树 diff：28 个 tracked 文件，+101 / −79；另新增未跟踪 `audits/0.83.0/`（实现证据、日志、本报告）。业务逻辑未改，变更仅为平台线/版本/契约/元数据/测试断言/文档：

- 平台线与版本：`platform-line.json:3-9`（version/floor/cohort `0.4.0-rc.2`、previousAnchor `0.4.0-rc.1`、contract 1、npmTag `next`）；根 `package.json:3` 与三包 `package.json:4` 均 `0.83.0`；三包 `engines.dsh` `0.4.0-rc.2`（`packages/evolution/package.json:107`、`packages/evolution-all/package.json:40`、`packages/evolution-host/package.json:40`）；`packages/scripts/_lib/release-common.mjs:23`、`packages/evolution/src/client/workbench/settings/install-scope.ts:1`、`packages/scripts/gen-registry.json:4` 均 `0.83.0`；`packages/evolution/tests/client/contract.test.ts:16`；`packages/evolution/tests/_support/platform-fixtures.ts:4` 注释。
- 门禁与契约：`packages/scripts/verify-platform-contract.mjs:27,53`（`PLATFORM_VERSION=0.4.0-rc.2`）；`packages/scripts/expiry-registry.json:3-13`（target `0.83.0`、migrator `migrate-v1-e2` 显式续期至 `0.84.0`、零 waiver）；`packages/scripts/gates.json:62-63,75-76,113`（G04/G05/G08 描述）；`packages/scripts/freeze/ledgers.json:1`（scope version `0.83.0`、`install-scope.ts` 新哈希 `4e6ada46…`、`generatedAt 2026-12-30T13:49:26.598Z`）。
- 发布构建：`.github/workflows/release.yml:43-55` 从 `platform-line.json` 读取 version 并 checkout `dsh-v${{ steps.meta.outputs.platform }}`（无需改 workflow 即按 rc.2 取上游）；`:110-125` prepare-release/tests/G01–G08 走 overlay 的 rc.2 平台树。本地产物在 `D:\dsh\_lab\evolution-1.0\overlay-083-rc2\packages\evolution\dist`。
- 文档：`docs/README.md:27,60,82`、`docs/getting-started.md:24,27,67`、`docs/security-and-operations.md:3,54`、`docs/features.md:3,35`、`docs/configuration.md:102`、`docs/tools.md:17`、`docs/developer/architecture.md:3,86`、`docs/developer/development.md:3,7-8,51,56`、`docs/developer/verification.md:3,5-11`、`docs/developer/release-runbook.md:3-9`、三包 README 与 `packages/scripts/README.md`（rc.2/0.83.0 口径）。
- 新增证据：`audits/0.83.0/IMPLEMENTATION-EVIDENCE.md` 与 `audits/0.83.0/evidence/logs/`（构建、打包、测试、门禁、freeze/assets、上游变更/tarball 记录）。

## 2. 验证命令与结论

| 检查 | 命令/来源 | 读数与结论 |
|---|---|---|
| 冻结台账 | `node packages/scripts/freeze/check-freeze.mjs` | exit 0；`version=0.83.0`，130 checked，changed/missing/approved 均空（`install-scope.ts` 实际哈希与 ledger 一致） |
| 冻结资产 | `node packages/scripts/freeze/check-assets.mjs` | exit 0；31 checked，changed/missing/extra 空，11 retired 既有，approved 空 |
| G04 过期 | `node packages/scripts/verify-expiry.mjs --json` | exit 0；target/current `0.83.0`，entries 1（migrator），waiver 0，reminder `expires 0.84.0`，violations `[]` |
| G03 生成物 | `node packages/scripts/verify-generated.mjs` | PASS；26 files / 291 lines / 24 locale / 2 patches / generator 269 lines |
| G01 预算 | `node packages/scripts/verify-budget.mjs` | PASS；src.total 46,161/50,000、maxFile 598/600、shared 2,711/2,712、platform 3,901/4,000、rows 1,482/1,500、fn.ge80 30/30、tests 140 specs |
| G02 结构 | `node packages/scripts/verify-structure.mjs` | PASS；R01–R09 violations 0；all=12 / host=8 行；exports 17 keys |
| G05 平台契约（对 rc.2 精确源码） | `DSH_EVOLUTION_PLATFORM=<rc2>/packages node packages/scripts/verify-platform-contract.mjs --root . --json` | exit 0；platformLine 0.4.0-rc.2；anchors `source=platform-source`、`verifiedAgainstSource=true`、`checks=12`；12 个锚点包均 `@0.4.0-rc.2`；violations/cannotDecide 空 |
| G08 发布工件 | `node packages/scripts/verify-release-artifacts.mjs --root . --dist <overlay-083-rc2>/packages/evolution/dist --json` | exit 0；version 0.83.0；platformLine version/floor/cohort 0.4.0-rc.2；3 包版本 0.83.0；all rows=12 / host rows=8；violations/cannotDecide 空 |
| G01–G08 汇总 | 读取 `audits/0.83.0/evidence/logs/gates-G01-G08-083.log`（2026-12-30 21:51:24） | 8/8 PASS；G05 platform-source 12 live checks；G06 259 implemented/95 deleted/0 pending；G07 25/25 anchors killed（40.3s）；G08 3/3 tarballs files 348/13/13 all=12/host=8；overall PASS exit 0 |
| 全量测试 | 读取 `audits/0.83.0/evidence/logs/tests-full-083.log`（同 `D:\dsh\_lab\aux-probe\tests-full-083.log`） | **666 tests / 666 pass / 0 fail / 0 skipped / 0 cancelled**（40,673 ms）；`platform-source-contract.test.ts:7-9,39-41` 缺平台源时会 skip，0 skip 表明平台源用例已运行并通过 |
| 冻结/元数据一致性 | `git diff` / 人工逐行 | 28 tracked 文件 = 版本/平台元数据/测试断言/文档；无业务逻辑改动；平台版本常量、gen/expiry/gates/freeze 全部同步 |
| 文档链接 | 自写只读 walker 扫 `docs/`、`packages/`、`audits/0.83.0/` 的相对 Markdown 链接 | 报告落盘后 91 文件 / 105 链接 / **0 broken**；`IMPLEMENTATION-EVIDENCE.md:34` 指向本报告可解析 |
| npm 事实 | `npm view @deepseek-ai/dsh dist-tags --json`；`npm view @lmzhen/dsh-evolution dist-tags --json`；`npm view @lmzhen/dsh-evolution@0.83.0 version` | 平台 `latest/next=0.4.0-rc.2`（支持 npmTag `next`）；家族 `latest=0.77.0 / next=0.82.0`，`0.83.0` 为 E404（确认尚未发布，与当前“待发布”文档一致） |

发布产物逐项核对（`overlay-083-rc2/packages/evolution/dist`）：

- `manifest.json`：version `0.83.0`、scope `@lmzhen`、platformLine `0.4.0-rc.2/floor 0.4.0-rc.2/cohort [0.4.0-rc.2]`、publishOrder runtime→all→host、audit.violations 0；`publish-order.json` 同顺序。
- runtime `lmzhen-dsh-evolution-0.83.0.tgz`：**881,066 B**，sha256 `849126d4a03397b2e2b477e837a955b3f0bd100782370cd0fa1d8990a22f807b`；348 个 tar 条目。
- all `lmzhen-dsh-evolution-all-0.83.0.tgz`：**5,760 B**，sha256 `d95be8fa43a32545c60b8d8fee6d716307b6a3d20c54d03b0c924c1727977316`；13 个 tar 条目（目录项 + 12 文件）。
- host `lmzhen-dsh-evolution-host-0.83.0.tgz`：**4,382 B**，sha256 `2164b71781d77dc22c2c89415c49b161c0b9df66f45c7b09b532f547f09dced5`；13 个 tar 条目。
- 实读 tarball 内 `package/package.json`：三包 version 0.83.0、`engines.dsh` `0.4.0-rc.2`、`engines.node` `^24.22.3 || >=26.13.1`；runtime 依赖 `@deepseek-ai/dsh-atomic-write`/`@deepseek-ai/dsh-error` 精确 `0.4.0-rc.2`、`@deepseek-ai/schemastery ^3.21.0`；all/host 依赖 `@lmzhen/dsh-evolution` 精确 `0.83.0`；`lib/client.js` 内嵌 `FAMILY_VERSION='0.83.0'`（无 0.82.0/rc.1 残留）。

## 3. 平台接口兼容性核对（rc.1 → rc.2）

- 对两棵平台源码 `packages/` 做只读 `git diff --no-index --name-only`：491 条变更路径 = 448 个 `package.json`（版本号）+ 43 个非 manifest 文件。非 manifest 中平台源码 10 个 TS/TSX：`client/ui-chat/` 6 个、`client/ui-layout/src/client/AppFrame.tsx`、`client/ui-sidebar/src/client/SidebarRoot.tsx`、`client/ui-sidebar-right/src/client/shell/SidebarRight.tsx`、`util/file-operations/src/index.ts`；其余为 5 个 CSS、12 个测试、15 个 README/i18n、`packages/CLAUDE.md`。与 `upstream-rc2-changes.txt` 口径一致。
- 对 13 个直接依赖/契约锚点平台包逐个比对 `package.json` 全字段：除 `version`（rc.1→rc.2）外**所有字段均无变化**；vendor `schemastery` 3.21.0、`cordis` 4.3.0 未变；rc.2 根 `engines.node` 与家族/rc.1 相同。
- 改变源码的包中，`ui-layout`/`ui-sidebar` 属于 `dsh.client.inject` 的锚点包，但改动仅为内部组件/CSS（AppFrame 的 Windows caption/sidebar 宽度、SidebarRoot 的 `windowsTitlebar` class），未改导出服务/槽位/注入面；插件源码不直接 import 这两个内部组件（只通过 `dsh.client.inject` 注入包并在客户端 slot 挂载），且插件 `src/client` 未引用被改动的 `data-windows-titlebar`/sidebar CSS hook。`ui-chat`、`ui-sidebar-right`、`util/file-operations`、`ui-conversation`、`client/web/base.css` 等不在插件 import/依赖内（`src` 与三包 `package.json` grep 0 命中）。
- 插件直接 import 的平台面：`@deepseek-ai/schemastery`（版本未变）、`@deepseek-ai/dsh-atomic-write`（仅 package.json version 变，源签名未变）、`@deepseek-ai/dsh-client-ui-primitives/client`（源码未变，G05 marker 校验通过）。G05 针对 rc.2 精确源码的 12 锚点检查全部通过（含 `atomic-write.withFileLock/writeFileAtomic`、`app-boot dsh.bundle.patch`、`client-modules`、`skill.registerProvider`、`tool-registry-native allow`、`user-questions timeout`、6 个 client 包）。
- 全量测试 666/666 pass 0 skip、G01–G08 8/8 PASS、rc.2 overlay `build-lib` exit 0；**未发现隐藏接口错误或类型/契约破坏**。
- 说明：`audits/0.83.0/IMPLEMENTATION-EVIDENCE.md:10` 最终表述已精确区分“直接 import 的包源码未变”与“ui-layout/ui-sidebar 有内部 UI 源码变化、契约 marker/注入面未变”；该差异不改变原结论，但审查中已核实并修正了此前“12 锚点包源码未变”的不实说法。

## 4. 审查期间提出并已关闭的 P1（最终快照无残留）

最终快照前主会话已修复并复验通过，以下是审查过程记录（不作为最终缺陷）：

1. **用户文档先行宣称 0.83.0 已发布/已验收**：原 `docs/README.md:82` 写“当前 npm 发布线 next 为三包 0.83.0”、`docs/getting-started.md:24/:67` 写“发布到 npm next / 真实 rc.2 宿主验收…见 audits/0.83.0 与 verification.md”、`docs/security-and-operations.md:54` 指向当时不存在的 RELEASE-EVIDENCE 与 runbook 0.83.0 节；与 `IMPLEMENTATION-EVIDENCE.md:3,36-38` 的“候选、待验收”矛盾，npm 实测 next 仍为 0.82.0。→ 已于 21:56 改为“当前源码树版本 0.83.0（待发布）/next 当前 0.82.0，发布后替换”、真实 rc.2 宿主验收/发布结果“发布前后回填”、当前证据改指存在文件；已复验无“0.83.0 已发布/已通过”残留。
2. **developer docs 半更新/矛盾**：原 `docs/developer/development.md:3` 仍写“当前工作树是 0.82.0 已发布版本（0.4.0-rc.1）”；`verification.md`、`release-runbook.md` 顶部仍停留在 0.82.0 且无 0.83.0 节，security 文档却链接“0.83.0 节”。→ 已更新为 0.83.0 候选/发布准备记录，verification 增加本地测试/门禁/构建/打包通过及待回填边界；已复验章节存在且与当前证据一致。
3. **实现证据断链与锚点陈述不实**：原 `audits/0.83.0/IMPLEMENTATION-EVIDENCE.md:31/:32` 链接 `full-tests.log`/`gates-G01-G08.log`（实际为 `tests-full-083.log`/`gates-G01-G08-083.log`），:10 写“12 个平台契约锚点包源码未变”（与 rc.2 改动的 ui-layout/ui-sidebar 矛盾）。→ 已改为实际文件名并精确说明两个 UI 锚点包内部变化与兼容性核对；链接目标已逐一 `Test-Path` 为真。
4. **verification.md 证据链接相对路径错误**：新增 0.83.0 节（:9）及既有 0.82.0 节（:17）把 `../../audits/...` 写成 `../audits/...`，从 `docs/developer/` 解析到不存在的 `docs/audits/`，全量 `run-gates` 的 `doc-links` 步骤会失败。→ 已于 21:57 改为 `../../audits/...`；复跑只读链接检查：0 broken（本报告落盘后复验）。

## 5. P0/P1 列表

- **P0：无。**
- **P1：无。**
- **PASS — no P0/P1 found.**

说明：真实 rc.2 宿主验收（12 行装配、doctor/params、真实模型辅助复核/缓存/写入、父会话无污染）、CI tag 构建/发布、registry fresh 安装与生产 Web 升级按任务口径属于发布流程后续步骤，当前明确标注“待回填”，**不**计为本轮 P0/P1；`IMPLEMENTATION-EVIDENCE.md:3,36-38` 与 `docs/developer/verification.md:11`、`docs/developer/release-runbook.md:9` 已如实标注。

## 6. P2 观察（不阻塞）

1. `docs/developer/verification.md:10` 仍写独立审查“待最终记录”，`docs/developer/release-runbook.md:8` 仍写“待最终 PASS 记录写入”；本报告落盘后请顺手改为指向本报告/PASS 状态。
2. `docs/developer/development.md:24,33,44` 的基线数字陈旧（“0.81.0 候选 664 tests”、“当前 24 个” mutation anchors 而 G07 为 25/25、0.81.0 实测 46,216 行/664 tests，而当前 46,161/666）；不影响发布，下一批文档清理可更新。
3. `packages/scripts/verify-platform-contract.mjs:30` 与 `packages/scripts/README.md:289` 注释仍写“5 client inject packages”，实际 `CLIENT_INJECT`（`verify-platform-contract.mjs:58`）含 6 个（含 `ui-primitives`）；G05 检查本身按 6 个执行并通过，仅注释陈旧。
4. `.github/workflows/release.yml:80` 步骤名仍为“Verify frozen 0.81.0 user surface and embedded assets”；实际检查按当前 freeze ledger/版本 0.83.0 执行，仅标签陈旧，可顺手改名。
5. `docs/features.md:3`、`docs/developer/architecture.md:3`、`docs/security-and-operations.md:3` 仍是“当前版本 0.83.0 … npm next”，未加“候选/待发布”限定；核心 README、getting-started 与 security §54 已明确待发布，建议统一口径。
6. `packages/evolution/README.md:46` 仍有既有表述“任务子代理…保留父预设/工具/目录”，与 0.80 最终实现（子代理固定 `standard` preset + 作用域 shell deny，见 `docs/features.md:35`）不一致；非 0.83 引入，建议下一批修正。
7. `packages/evolution-all/README.md:41` 的“Web 端已通过 fresh registry 真机验收…10/10 视图…”未限定版本；0.83.0 的 fresh registry/真实宿主验收尚待发布后回填（`IMPLEMENTATION-EVIDENCE.md:36-38`），发布后请按实际验收范围核对措辞或补限定。
8. `packages/evolution/tests/contracts/platform-source-contract.test.ts:9` 用例名仍写“DSH 0.3.0-rc.5 platform source anchors”，`packages/evolution/tests/_support/platform-contract.ts:76` 错误文案仍提 0.3.0-rc.5；仅名称/提示陈旧，实际锚点通过。

## 7. 未独立核实 / 边界

- 真实 rc.2 宿主验收、发布 tag/CI、npm OIDC 发布、registry fresh 0.83.0 安装与生产 Web 升级未在本轮执行（按任务要求不等待、不据此判 FAIL）；当前证据文档已明确待回填。
- rc.2 源码来自 lead 提供的官方 tarball 解压树（无 `.git`）；tag/commit 核验采用任务提供值 + 解压树 `package.json` 版本 0.4.0-rc.2 + `audits/0.83.0/evidence/logs/upstream-rc2-tarball.txt` 记录（sha256 `030fb396…`），未独立重新下载 GitHub tag tree。
- 历史 `audits/0.80.0`、`0.81.0`、`0.82.0` 与旧文档中的 rc.1/0.82.0 引用保留为历史记录，仅核对当前文档没有把历史当现状。
- 测试日志未打印运行命令/环境变量；通过 `platform-source-contract.test.ts` 缺平台源会 skip 且日志 0 skip，判断 rc.2 平台源用例已执行；G01–G08 汇总日志由主会话在 21:51 生成，本次独立复跑 G03/G04/G05/G08、budget、structure、freeze/assets 与之一致。

## 8. 快照与只读性

- 最终快照（2026-12-30 21:58 +08）：tracked 28 文件 +101/−79；未跟踪仅 `audits/0.83.0/`（实现证据/日志/本报告）。
- 审查过程中主会话只更新了 `docs/` 与 `audits/0.83.0/` 文档；代码、脚本、清单、freeze ledger、构建产物与门禁日志在本次独立验证后未变。
- 本审查未修改任何产品源码/测试/当前文档；唯一新建文件为本报告。
