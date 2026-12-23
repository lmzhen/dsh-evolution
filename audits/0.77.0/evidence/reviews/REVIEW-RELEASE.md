# 0.77.0 发布就绪审查 — 流程、门禁、文档/证据诚实性与回归风险

- 审查时间：2026-12-23 22:20–22:45（Asia/Shanghai）；只读审查，未修改仓库/overlay/3080，未运行 ci-overlay / build / pack / publish / 升级 / 重启。
- 审查对象：`D:\dsh\dsh-evolution-1.0`，HEAD `e67b3da1daefa7f3b754be82a110344062286e3a`（`evolution-1.0`，与 `origin/evolution-1.0` 一致，`git status` 干净）；overlay `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`。
- 透镜：发布流程、门禁可复现性与树绑定、文档/证据诚实性、兼容/回滚；代码质量与 bug 由另两位审查者负责（本报告只记录发布面发现）。
- 结论：**当前树不能直接打 `v0.77.0`；按 0.76.0 同构做完整 release-prep（版本/门禁常量/expiry/gen/ledger/README/docs 同步）并在最终树重出测试与 G01–G08 证据后可以发布；0.77.0 尚未发布（npm 三包 E404），3080 仍为 0.76.0/PID 232160 未动。**

## 1. 发布阻塞（P0：不修则 CI 必红或发布物错误）

### P0-1 全量版本 bump 尚未发生，且不是只改 4 个 `package.json`

当前所有锁仍为 0.76.0：根 `package.json:3`、三包 manifest、`packages/evolution/src/client/workbench/settings/install-scope.ts:1`（`FAMILY_VERSION`）、`packages/evolution/tests/client/contract.test.ts:16`、`packages/scripts/_lib/release-common.mjs:23`（`RELEASE_VERSION`）、`packages/scripts/expiry-registry.json:3`、`packages/scripts/gen-registry.json:4`、`packages/scripts/freeze/ledgers.json`（`scope.version`）、`.github/workflows/release.yml:77` 步骤名。

- **只打 tag 不改版本**：`prepare-release --version 0.77.0` 会把 tarball/manifest 重写成 0.77.0（`prepare-release.mjs:162,244`），而 G08 用 `RELEASE_VERSION=0.76.0` 校验（`verify-release-artifacts.mjs:94,184,205`）→ **G08 必 FAIL**。`release.yml:118-120` 在 G08 失败后不会上传 dist / 不会进入 publish。
- **bump 了 manifest 却没 bump `RELEASE_VERSION`**：G05 以 `FAMILY_VERSION_RE` 校验三包源码 manifest 必须等于 `RELEASE_VERSION`（`verify-platform-contract.mjs:55,291`）→ **G05 FAIL**；G08 同样 FAIL；`verify-published --version 0.77.0` 直接 `CONTRACT ERROR` exit 3（`verify-published.mjs:113-116`，本次实跑确认）。
- **只 bump 包版本却漏 `FAMILY_VERSION`**：设置页显示 `版本 0.76.0 · …`（`SettingsPage.tsx:62`、`InstallScopeRow.tsx:13`），且 `contract.test.ts:16` 仍断言旧值；这是用户可见错误。必须同时改 `install-scope.ts` 与该测试。
- **漏 `gen-registry`**：`gen.mjs` 从 `evolution/package.json` 取版本写入 `gen-registry.json.familyVersion`（`gen.mjs:204,246`），`verify-generated` 的 freshness 会因 registry 不符失败（`verify-generated.mjs:183-184`）→ **G03 FAIL**。bump 后必须在 flat 树重跑 `node packages/scripts/gen.mjs`（locale/patch 字节不变，仅 registry 版本变）。
- **漏 freeze ledger**：`install-scope.ts` 在冻结账本的 `ui-i18n` 类（ledger 内 sha256 `a0a3e7ef…`）；`release.yml:77-82` 在 build 之前跑 `check-freeze`。改 `FAMILY_VERSION` 而不更新 ledger → **CI 第一步 freeze 失败**。需同时把 `scope.version` 改 0.77.0（`generatedAt` 可更新；`commit: "working-tree"` 是 0.76.0 的既有形态，gate 不检查该字段）。130 条不是 122 条（见 §4）。
- 0.76.0 的 release-prep 提交 `9cb395960` 实际改了 12 个文件（root + 3 manifests + install-scope + contract.test + release-common + expiry + freeze ledger + gen-registry + workflow label + RELEASE-EVIDENCE）；0.77.0 应以此为最小清单，另加文档同步（§3）。

### P0-2 expiry 在 0.77.0 必红（已实跑）

`expiry-registry.json`：`targetVersion: "0.76.0"`、`migrate-v1-e2.expires: "0.77.0"`、`sunset: "0.72.0"`。`verify-expiry` 用 `expires <= current` 判 `EXPIRED`（`verify-expiry.mjs:108-111,129-131`）。

- 实跑 `node packages/scripts/verify-expiry.mjs --version 0.77.0 --json` → **exit 1**，`EXPIRED: migrate-v1-e2: expires 0.77.0 <= current 0.77.0`。
- 正确修法（DCR-READING-01 §4 也已写明）：`targetVersion: "0.77.0"`，`expires: "0.78.0"`，保留 `sunset: "0.72.0"`，并更新 note/reason（“through 0.77.x / renewed for 0.77.0”）。这样在 0.77.0 只产生 next-minor REMINDER，exit 0。
- **不能简单删掉 migrator 条目**：`verify-expiry.mjs:153` 要求 `byKind.migrator === 1`，删除会 `MIGRATOR_MISSING`；退役需单独的数据兼容决策并改 gate，不是本次发布范围。
- 只改 `expires` 不改 `targetVersion` 会让 G04 继续按 0.76.0 评估（`run-gates` 不向 G04 传 `--version`），属于掩盖；两者必须一起改。

### P0-3 门禁版本锁的完整清单（一次改齐）

| 文件 | 现值 | 0.77.0 要求 |
|---|---|---|
| `package.json`、`packages/evolution{,-all,-host}/package.json` | 0.76.0 | 0.77.0 |
| `src/client/workbench/settings/install-scope.ts` | 0.76.0 | 0.77.0 |
| `tests/client/contract.test.ts` | 0.76.0 | 0.77.0 |
| `scripts/_lib/release-common.mjs` `RELEASE_VERSION` | 0.76.0 | 0.77.0（驱动 G05/G08/G09/G10/G11） |
| `scripts/expiry-registry.json` | target 0.76.0 / expires 0.77.0 | target 0.77.0 / expires 0.78.0 |
| `scripts/gen-registry.json` | familyVersion 0.76.0 | `gen.mjs` 重生成后 0.77.0 |
| `scripts/freeze/ledgers.json` | scope.version 0.76.0；install-scope 旧 hash | scope.version 0.77.0；新 install-scope hash；仍 130 条 |
| `.github/workflows/release.yml` | label “0.76.0” | label “0.77.0”（非功能） |
| `docs/developer/release-runbook.md` | 顶部 0.76.0 记录 | 新增 0.77.0 顶部记录；0.76.0 保留为历史 |

`platform-line.json` 保持 `0.3.0-rc.4`；`engines.dsh`、`peersRange`、Node engines 不变。`platform-line` 未变，因此不需要平台线升级验收。

## 2. 当前门禁/证据核对：哪些可信、哪些不可作为最终树证据（P1）

### 2.1 独立复跑结果（只读；最终 overlay 树）

overlay 源码与当前 repo 工作树一致：`evolution`/`evolution-all`/`evolution-host`/`scripts` 共 **588/588 文件 sha256 相同，diff/onlyRepo/onlyOv 为空**；overlay `lib` 于 22:06:24–27 构建（在 flip commit 22:05:10 之后），`lib/client.js` 实含 `{normal:'changes',first:'new'}`、`includeChanges:!0`、`改动预览`，`lib/history-*.js` 含 `buildHistoryChanges`/`changePreview`，`lib/types/domain/history-changes/build.d.ts` 存在。

实际运行（当前树，命令与原始 JSON 在 `D:\dsh\_lab\review-0.77.0\release\`）：

| 检查 | 结果 | 说明 |
|---|---|---|
| `check-freeze.mjs`（flat） | exit 0，checked 130，changed/missing/approved 空 | 仅当前 0.76.0 ledger/树；bump 后需重验 |
| `check-assets.mjs`（overlay TS） | exit 0，checked 31，changed/missing/extra/approved 空，retired 11 | 无新增资产变更 |
| G01（flat，overlay TS） | exit 0：src.total 44,206/50,000、files 275/380、maxFile 598/600、fn.ge80 29/30、over100 0、tests 23,247 行/136 specs/624 declared、scripts 29/7,404、0 violations | 与 `evidence/budget-G01.txt` 一致；`domain 18852`（DCR/IMPLEMENTATION 写 18846 是笔误，见 §4） |
| G01（overlay） | exit 0，**pending 1**：active docs not written（docs 预算仅在 flat 评估）；CI 的 G01 同样带该 PENDING 节 | “G01 PASS”不等于 docs 预算在 CI 被评估；flat 实测 docs 13/80、1,617/10,000 |
| G02 | exit 0：275 files/1,207 edges，0 violations | flat |
| G03 | exit 0：24 locale + 2 patches + registry，freshness exit 0 | flat |
| G04（当前 0.76.0） | exit 0，reminder `migrate-v1-e2 expires 0.77.0` | — |
| G04 `--version 0.77.0` | **exit 1 EXPIRED** | 见 P0-2 |
| G05 live（`DSH_EVOLUTION_PLATFORM=…\upstream-rc4\packages`） | exit 0：platform-source，**12 live checks**，manifests 0.76.0，rows 12/8，inject 6，envelope true，0 violations | 当前树；CI 也设该 env |
| G06 | exit 0：360 = 259 implemented / 6 equivalent / 95 deleted / 0 pending / 0 violations，drift=false | 新功能未改 360 项登记面 |
| G07（`--work` 指到审查 lab，最终 overlay 树） | exit 0：**25/25 killed**（14 behaviour + 11 gate），85.4 s | 独立重跑，非旧日志 |
| 新测试（最终 overlay 源码） | `history-changes.test.ts` 7 + `changes.test.ts` 3 + `reading.test.ts` 4 = **14 pass**；`routes.test.ts` + `contract.test.ts` = **11 pass** | 覆盖 includeChanges、旧形状、8 语动态键/占位符 |
| G08（默认发现 repo 的 ignored `dist/`） | exit 1，26 violations（dist 是 0.72.0，`MANIFEST_VERSION 0.72.0 != 0.76.0`、platformLine rc.2 vs rc.4 等） | 本地 `run-gates` 陷阱，见 §5 |
| G10 默认（旧 evidence + `v0.76.0`） | exit 1：receipt/readings tag 0.71.1 ≠ v0.76.0；diff 1090 文件/1088 非证据文件 | 0.71.1 证据不可复用 |
| G11（旧 `evidence/release-evidence.json`） | exit 1：0.71.1 vs 0.76.0、engines、字节全不匹配 | 同上 |
| G12 默认 | exit 2：无 `review-record.json` | 本版无新七轴 receipt |
| `verify-published --version 0.77.0` | exit 3 CONTRACT ERROR（只认证 `RELEASE_VERSION`） | bump 后才能用 |

### 2.2 提交的 evidence 与最终树不绑定（P1，必须重出）

`audits/skill-changes-preview/evidence/` 的时间线与提交关系：

- `changes-acceptance-results.json` 21:59:11、`freeze-check.json` 21:59:34、`full-tests.log` 22:02:10、`gates-G01-G07.json/.log` 22:03:17、`gates-G05-live.json` 22:03:28。
- `packages/evolution/src/client/ui/markdown/changes.ts` mtime **22:05:04**（flip 编辑），`freeze/ledgers.json` **22:05:08**；flip commit `e7c7e59c9` 22:05:10；overlay 最终构建 22:06:24–27。
- 证据全部随实现提交 **`562fae32c`（22:05:01，未 flip 状态）** 入库；`e7c7e59c9` 只改了 `changes.ts`、`ledgers.json`、DCR 三行，未更新任何 evidence；`0b084a63a`、`e67b3da1d` 只改文档。
- 结论：`IMPLEMENTATION-AND-ACCEPTANCE.md:6` 的“本文件与验收结果对应最终树 `e7c7e59c9`”、:55 的“G01–G07（overlay 最终树）”和 :5 的“G01–G07 全 PASS”**不是最终树证据**。提交的 `full-tests.log`（624/623 pass/1 skip）和 G01–G07 日志是 flip 编辑前产物；G05 主跑是 frozen 模式（0 live checks），12 live checks 是 22:03:28 的另一次单跑；二者都早于 flip 与最终 build。仓库内**没有** flip 后的全量测试/门禁日志。必须在新 release-prep commit 上重跑全量测试与 G01–G08（CI tag run 是最终权威）。
- `28/28` 含一个空检查：`changes-acceptance.log` 记录 `PASS longtasks {"ok":true,"tasks":[],"over200":0}`；`IMPLEMENTATION…:86` 自己承认“未注入 PerformanceObserver 的 longTask，只记录到空数组，不算实测”。因此应为 **27 项实测 + 1 项空 PASS**；“28/28”不能作为 20 卡 longtask/性能证据。`longtasks` 的 PASS 行与总 28 计数本身是验收脚本的口径缺陷（自证）。
- 验收是 pre-release 候选级：`IMPLEMENTATION…:64` 写明是在克隆 home（`reading-accept-20261223\home`）里替换 **0.76.0 本地 runtime tarball**，不是 0.77.0 registry 新装；`DCR` 也写“未发布 0.77.0、3080 仍 0.76.0”。这可以证明功能在 rc.4 宿主上跑过，**不能替代**发布后的 registry fresh-profile 真机验收；fresh 验收必须是新 home，且要有技能历史数据才能观察到“改动预览/整篇新增”。
- 证据文件本身无环境头（无 cwd/commit/命令/时间），`full-tests.log` 仅测试输出；只有 mtime 与目录路径可追溯，无法自证来自哪棵树。
- 文档已诚实列出的未真机项（不得在发布说明中升级为“已验证”）：`missing`/`parse-failed`/`error` fallback 仅单测/代码路径；暗色、16px、真实键盘、>400 行 focus、20 卡 longtask、CRLF-only `noBody`、非 hidden `metaTruncated` 未真机；8 语仅结构/占位词/无汉字/标签长度断言，**未做母语审校/en/de/ru 截图**；390 仅 smoke；1000 段/200k P95 未压测；切片 2（引用/脚注定义上下文渲染）未实施。这些是已披露边界；发布前应明确“接受为 0.77.0 已知限制”，或在时间允许时补 longtask/母语审校等。

### 2.3 其他“绿但不可信/易误读”点

- G01 的 overlay/CI PASS 带 1 个 PENDING 节（docs），不是全预算都评估。
- G05 的“12 live checks”是独立 G05 重跑，不在 `gates-G01-G07.json` 主报告中；引用时应写清两段证据，不能把主报告的 G05 当 live。
- local 624/623/1 skip 非 CI 数；CI 预计 2 skip（`WP0 fixtures… real platform source unavailable` 为本地 skip；CI 是平台源码 + 可选 node_modules 两条）。0.76.0 CI 实测 610/608/2 skip；0.77.0 的 CI 数只能以 tag run 为准。
- 机器上 `full-tests.log` 的 1 个 skip 是可选平台源码 lane，不是失败；但别把“624/623”写成 CI 结果。
- 本地 repo `node_modules` 的 `@deepseek-ai`/`minisearch`/`typescript`/`yaml` 四个 junction 指向已被清理的 `D:\dsh\_lab\evolution-1.0\build-env2\...`、`v1-v2\...`（`Test-Path` 均 False）。因此 flat 下 `pnpm test`、默认 G01（`scanner: unavailable` exit 2）、无 env 的 `check-assets`（模块找不到）都会失败；本次用 `--typescript <overlay>/node_modules/typescript` 与 `DSH_EVOLUTION_TYPESCRIPT=<overlay>/lib/typescript.js` 才跑通。这是本机开发环境债（P2），不影响 CI/发布物，但 `docs/developer/development.md` 的本地命令已不可直接复现。
- repo 根 `dist/` 是被 `.gitignore` 的 0.72.0 旧包（4 个文件）；`run-gates` 默认 discovery 会选中它，G08 直接 26 violations；clean checkout 则 G08 CANNOT-DECIDE。本地门禁必须显式 `--dist <overlay>/packages/evolution/dist` 并 `--root <overlay>`；不要用 flat 默认运行。

## 3. 文档与 DCR 诚实性（P1/P2）

0.76.0 已发布且 0.77.0 将发布，但“当前状态”文档大面积停留在旧版；其中三份包 README 会**随 tarball 发布**，属于用户可见错误：

| 位置 | 现状 | 处理 |
|---|---|---|
| `packages/evolution/README.md:5` | “当前包版本：0.73.0 … run 50714597638”；:11 写“当前实现未发布，3080 仍为旧版” | 改 0.77.0/新 run 或改为“见 npm”；发布后去掉“未发布” |
| `packages/evolution-all/README.md:5`、`packages/evolution-host/README.md`（同位置） | “当前包版本：0.73.0” | 改 0.77.0（会进 tarball） |
| `docs/README.md:27,60,82` | “当前发布版为 0.71.1”；0.71.1 run/版本/8 卡 44 字段；文首称当前源码状态 | 更新为 0.77.0 当前事实；0.69→1.0 对比表保留 |
| `docs/getting-started.md:34,44-45,49,53` | 构建/安装命令写死 0.71.1，称 npm 当前 0.71.1 | 更新 0.77.0 命令与当前版本 |
| `docs/developer/verification.md:3,7-10,12-27` | 整页是 0.73.0（650 tests、G05 11 checks、G07 24/24、freeze 84、run 50714597638） | 重写为 0.77.0 当前台账（或标明历史并新增 0.77.0 页） |
| `docs/developer/development.md:3,20,37-40,44,51,56` | 0.73.0；510 tests/103 specs；G07 24；40,273/19,813；构建写 0.71.1 | 更新当前版本/测试数/命令/预算 |
| `docs/developer/architecture.md:3,69,73-76,83-88` | 0.71.0/0.71.1；40,273；510 tests；称 expiry 还有 PTC 例外（实际只有 migrator） | 更新当前数字/expiry 事实 |
| `docs/security-and-operations.md:3,54` | 0.71.1 当前工作树 | 更新 0.77.0 |
| `docs/features.md:3,29,293,368` | “正在从服务已实现过渡”；“工作台/设置 真实浏览器/宿主渲染/ configForms 实写 / locale 注册未接”“当前未在真实浏览器/宿主中验证”“仅构建冒烟与逻辑测试” | 与 0.72.2/0.73.0/0.75.0/0.76.0 的真机验收证据矛盾；改为已验收事实并保留真实边界 |
| `docs/features.md:65` | “历史记录是 best-effort 吗——1.0 通过…”病句/残留 | 修文 |
| `docs/features.md:289-290` | 新功能描述与代码基本一致（includeChanges 旧调用不变；默认改动预览；已知限制） | 保留，发布后去掉“未发布”类措辞（若有） |
| `audits/skill-changes-preview/IMPLEMENTATION-AND-ACCEPTANCE.md:5-6,55,58` | “对应最终树 e7c7e59c9”“overlay 最终树”“domain 18846” | 改为“候选工作树（flip 前）证据；发布前在 release-prep/tag CI 重出”；18846→18852 |
| `audits/skill-changes-preview/DCR-CHANGES-01.md:4,39` | 状态“未发布 0.77.0…版本锁/expiry/gen-registry/tag 均未动”；domain 18846 | 发布准备后更新状态与 release 记录；18846→18852 |
| `audits/skill-history-markdown/DCR-READING-01.md:25,39` | 127 条 / “保留 127 条”；发布步骤缺 changes-preview 的 3 个新文件/130 条与 0.77.0 文档 | 保留为历史 DCR；加注“被 DCR-CHANGES-01 更新为 130 条，0.77.0 release-prep 以 130 条为准”；或最小改 127→130 说明 |
| `packages/scripts/README.md:142,337,356` 等 | G07“29 anchors/24 anchors”、G06“337 implemented”、G05/G08–G12 仍 0.70.1/0.71.1 文案 | 开发文档债，P2/P3；发布前至少标历史/更新与现码不符的数字 |
| `docs/developer/release-runbook.md` | 顶部 0.76.0 当前，其下 0.71.1 通用 Runbook 仍写 0.73.0 示例、G09–G12 全绿、510 tests、7 轴 receipt | 加 0.77.0 顶部记录；通用段标历史，不要把旧“G10–G12 全绿”当 0.77.0 要求 |
| `evidence/review-receipt.json`、`host-readings.json`、`release-evidence.json` | 0.71.1 历史证据（receipt tag v0.71.1，commit 8b32433） | **不要**用于 0.77.0；不要覆盖成新证据除非有新的独立复核/七轴 receipt；保留历史并在新审计目录放 0.77.0 证据 |

DCR/账本一致性（已验证，好的部分）：`DCR-CHANGES-01` 表中 14 项（11 更新 + 3 新增）的新 hash 与当前 ledger/实际文件 **14/14 一致**；旧 hash 与 `4c868a737` 的 ledger 一致；ledger 从 127→130（新增 `catalog/changes.ts`、`ui/markdown/changes.ts`、`SkillDetailChanges.tsx`；无删除）。`shared/skilldoc.ts` 不在 130 条账本内是既有账本范围（账本只冻结 130 个选定 surface，src 共 275 文件），且 DCR 明确披露了其 `strictRoot` 改动；**不算隐藏改动/无需为此阻塞**，可作为后续把该共享解析模块纳入账本的建议（P3）。

`freeze 130` 已验证：130 = ui-i18n 85 + rows 12 + platform 9 + locale 8 + prompts 7 + contracts 6 + entry 3；31 assets；allowedPaths.paths=[]、allowedAssets=[]、retiredAssets=11。

## 4. G08–G12：哪些适用、哪些不跑（P1 说明）

1. **`release.yml` 实际只跑 G01–G08**（`:118-120`）：`--only G01,G02,G03,G04,G05,G06,G07,G08 --dist packages/evolution/dist`，`DSH_EVOLUTION_PLATFORM=<upstream>/packages`（G05 live）。这是 0.76.0 CI 的实际形态（`audits/0.76.0/evidence/0.76.0-gates-ci.json` 只有 G01–G08，8/8 PASS），0.75/0.76 也**不声明七轴 review receipt**（runbook 0.75/0.76 未声称；0.72.2 起明确不声明）。
2. **G09 `verify-published`**：不在 release.yml 中，是发布后 runner；`--version` 必须等于 `RELEASE_VERSION`（`verify-published.mjs:113-116`），所以 bump 到 0.77.0 后才能运行。需同时给 `--dist <CI evolution-dist>`、`--registry-url https://registry.npmjs.org`、`--fresh-evidence <json>`；fresh evidence 必须是 `{source:'registry', freshHome:true, version:'0.77.0', packages:[runtime,all,host 顺序], all:{boot:'pass',rows:12,bareRoots:1,loadsClient:true}, host:{boot:'pass',rows:8,bareRoots:0,loadsClient:false}}`（`verify-published.mjs:52-80`），即 **all 与 host 都要有各自 fresh registry 安装证据**；0.76.0 只做了 all 的 fresh install，所以没有 G09 PASS。0.77.0 建议发布后补两套 fresh 并跑 G09（不阻塞 publish，但作为发布完成证据）。
3. **G10–G12 当前不可用/不适用**：G10 需要 tag 指向“measured commit + 仅 evidence 文件的后续 commit”，且 receipt/readings 绑定 measured commit/tree（`verify-tag-evidence.mjs:117-150`）；G11 需要新 schema v2 evidence 与 dist 字节绑定、12 行 ledger、迁移/真机/七轴 review 字段；G12 需要 `review-record.json`（独立 reviewer、7 轴、逐项证据），不是 `review-receipt.json`。本仓库 `evidence/` 只有 0.71.1 历史件；实跑 G10 exit 1（tag 0.71.1 不匹配、1090 文件/1088 非证据 diff）、G11 exit 1（0.71.1 vs 0.76.0）、G12 exit 2（无 review-record）。**0.77.0 的发布定义应明确为：G01–G08（CI，含 G05 live 12）+ 发布后 G09/fresh/registry 字节与真机；G10–G12 不声称通过**。若用户/流程要求 G10–G12 全绿，则需另立“measured commit → evidence-only tag commit + 独立七轴 receipt + schema v2 evidence”的工作流，当前 0.77.0 完全不具备，不能靠旧件或 `--allow-pending`。
4. 0.77.0 bump 后 **G04 需重证**（expires/targetVersion 变了）；G03（gen-registry）、G05（manifest 版本/RELEASE_VERSION）、G08（dist 版本/RELEASE_VERSION）、G09（RELEASE_VERSION）都需在新版本上重跑；G01/G02/G06/G07 的合同不随版本变，但必须作为最终树证据重出（G07 已独立重跑 25/25，bump 后仍应随最终包/最终提交再跑或确认无锚点受影响；bump 只动 `install-scope.ts`/manifests/scripts 版本常量，不触 25 个 anchor 的 file/find，但以 tag CI 为准）。`requirements` / `family-facts` / `gate-manifest` / `expiry`（G04 已有）/`taxonomy` / `ledger` / `line-manifest` / `tsconfig references` / 根 `CHANGELOG` / `CONTRIBUTING` / `requirements/evidence.json` 这些是 **0.69 mirror 线**的产物，本 1.0 树不存在（无 CHANGELOG/CONTRIBUTING/gate-manifest/requirements）；不要按 mirror 清单去改不存在的文件。1.0 的对应物就是 §1 表中这些。

## 5. 0.77.0 精确发布步骤（建议）

前提：用户明确批准“发布 0.77.0”；`v0.77.0` 当前不存在；`v0.76.0` 已发布不可移动。所有改动在 `evolution-1.0`；**不要合并 `origin/main`**（`main` 是旧 0.69 线，`origin/evolution-1.0` 才是 1.0 发布分支）。操作前 `git fetch origin` 核 HEAD；GitHub TLS 偶发重置，重试即可。

1. **release-prep（单一提交，建议 commit message `chore(release): prepare evolution 0.77.0`）**
   - 按 §1 表改 8 个版本/门禁文件 + workflow label；`expiry` 按 P0-2；
   - 改文档：3 个包 README 的当前版本/未发布措辞、`docs/README.md`、`getting-started.md`、`developer/verification.md`、`developer/development.md`、`developer/architecture.md`、`security-and-operations.md`、`features.md`（§3 表）；`docs/developer/release-runbook.md` 顶部加 0.77.0 记录（发布后补结果）；新增 `audits/0.77.0/RELEASE-EVIDENCE.md`（初始“待 CI/待发布”，发布后补全）；更新 `audits/skill-changes-preview/IMPLEMENTATION-AND-ACCEPTANCE.md`、`DCR-CHANGES-01.md` 的状态/最终树证据说明、18846→18852；`DCR-READING-01` 加 127→130 注记；`audits/skill-history-markdown` 历史说明无需重写。
   - `node packages/scripts/gen.mjs`（flat；生成 gen-registry familyVersion 0.77.0；`gen.mjs --check` 应 OK；locale/patch 字节不变）。
   - 重算 freeze：只改 `install-scope.ts` 的 sha256 与 `scope.version` 0.77.0（+generatedAt），保留 130 条；或运行 lab 只读重基线脚本。`node packages/scripts/freeze/check-freeze.mjs` → exit 0，checked 130，changed/missing/approved=[]。`check-assets` 用 overlay TS → exit 0。
   - 提交并 `git status` 干净（`dist/` 忽略、无 `.tsconfig.verify-types.tmp.json`/临时物）。`git show --stat` 复核落码。
2. **本地最终树验证（在 release-prep commit 上；overlay）**
   - `node packages/scripts/ci-overlay.mjs --upstream <overlay> --family packages --no-clean`（或确保 overlay 与 repo 源一致）；`node packages/evolution/scripts/build-lib.mjs --root <overlay>`。
   - 全量测试：overlay 下 `node --test "packages/evolution/evolution/tests/**/*.test.ts"`（本地预期 624 tests / 623 pass / 1 skip / 0 fail；CI 预期 622 pass / 2 skip，以 CI 为准），保存带时间/树/命令的日志。
   - 打包：`node packages/evolution/scripts/prepare-release.mjs --scope '@lmzhen' --version 0.77.0 --root <overlay>`；确认 3 tarball + manifest/publish-order，manifest version=0.77.0；`audit.violations=0`。
   - G01–G08 一次跑（overlay，live G05）：`DSH_EVOLUTION_PLATFORM=<overlay>/packages node packages/scripts/run-gates.mjs --root <overlay> --typescript <overlay>/node_modules/typescript --dist <overlay>/packages/evolution/dist --only G01,G02,G03,G04,G05,G06,G07,G08 --json-out <evidence>`；确认 G05 `platform-source/12 checks`、G08 3/3 tarballs、G06 259/6/95、G07 25/25、G04 target 0.77.0 且 expiry 0.78.0 仅 REMINDER。此时在 flat 再跑 `check-freeze`/`check-assets` 并保存输出；把最终证据（tests/gates/freeze/assets/budget）落到 `audits/0.77.0/evidence/` 并 amend 进 release-prep commit（或单独 evidence 提交，再在其后 tag——tag 必须包含版本+生成物+ledger+证据）。注意 Windows 本地 pack 字节 ≠ Linux CI pack 字节（0.72.0 实测差异），本地包只作候选，不用于 registry 字节绑定。
3. **Tag 与推送（需用户明确批准）**
   - `git tag -a v0.77.0 -m "v0.77.0: ..." <release commit>`；`git push origin evolution-1.0`；`git push origin v0.77.0`。不要用 GitHub Git Data API 造 tag/commit。若 CI 失败且**尚未发布任何 npm 版本**：修复→提交→删除/强制移动 tag 重推（`git tag -f` + `git push --force origin v0.77.0`）；一旦发布，tag 永久不可动。
4. **GitHub Actions `release.yml`**
   - build job：freeze/assets → upstream lockfile install → upstream host-libs → overlay → lockfile → build-lib → prepare-release → unit tests → G01–G08（G05 live 12）→ 上传 `evolution-dist`、`evolution-gates`。成功后立即下载/归档这两个 artifact 并记录 run id/job id/zip digest/每包 sha256+bytes+file count（artifact 仅留 14 天）。
   - `npm-publish` environment（id `20016144300`，required reviewers）：由用户/`lmzhen` 在 GitHub 审批（或 `gh api -X POST repos/lmzhen/dsh-evolution/actions/runs/<id>/pending_deployments --input -`，`{"environment_ids":[20016144300],"state":"approved","comment":"..."}`；`environment_ids` 必须是整数数组，state/comment 必填）。**OIDC trusted publishing 不需要 npm OTP/2FA**；npm 2FA/指纹仅用于直接 CLI 发布（不推荐，且直接 CLI 为 202 异步）。
   - publish job：按 manifest `publish-order.json`（runtime→all→host）`npm publish "$DIST/$tarball" --provenance --access public --registry https://registry.npmjs.org/`（绝对路径，避免 npm 12 把相对路径当 github shorthand）；等待三包 `npm view pkg@0.77.0 version` 可见（最长 25 min）。不发布 `-rc`；`v0.77.0` 是稳定版，默认进 `latest`。
   - 若部分发布失败：**不要 unpublish / 不要复用已发布版本**（npm 永久墓碑）；可从同一 CI artifact 补发缺失包，或另发 0.77.1；不要移动 tag。
5. **发布后验收（必须；写入 `audits/0.77.0/RELEASE-EVIDENCE.md` + runbook 顶部，post-tag docs commit，不动 tag）**
   - Registry：三包 `npm view <pkg>@0.77.0 version`；三包 `dist-tags.latest == 0.77.0`（`next` 历史残留 `0.1.0-rc.3`/`0.43.2-rc.1` 不是本次失败，别声称已清）；SLSA provenance v1（`dist.attestations`）；从 registry 下载/`npm pack` 三包，sha256/bytes 与 CI `evolution-dist` manifest 逐字节一致（不要用 Windows 本地 pack 作为绑定）；`dist.integrity`/`shasum` 校验。
   - G09（推荐）：bump 后 `RELEASE_VERSION=0.77.0`，以 CI dist + `--fresh-evidence evidence/0.77.0-fresh-profile.json` 实跑 `verify-published`，要求 exit 0、三包 `matches:true`、fresh all 12/1/loadsClient true、host 8/0/loadsClient false；该 evidence 必须来自**全新 `DSH_HOME`**（不是 3080 的 `audit3/web-registry-0691`、不是 `reading-accept-20261223\home`、不是任何 0.76 旧 home）。
   - 真机：真实 rc.4 CLI 从公共 registry 新装 `@lmzhen/dsh-evolution-all@0.77.0` 到全新 home → `--dump-config` all 12 行/1 bare；另全新 home 装 `host@0.77.0` → 8 行/0 bare/不加载 client；各起隔离端口宿主（非 3080），API rows/diagnostics/params 检查。功能验收需在**新 home 内用 Vault 原生写入种子**（或仅复制种子技能内容，非旧 state）造出多版本技能，真实浏览器验证：默认“改动预览”、两版正文、原文、首版整篇新增、长文/截断、meta、8 语至少 zh/en 截图；`changePreview` fallback（missing/parse-failed/error）若未真机，继续如实列边界；若要声称性能，用真实 PerformanceObserver 重测 20 卡 longtask（不要用空数组 PASS）。
   - 3080：**保持不动**直到用户明确要求升级；发布本身不重启/不改 3080。若后续升级，先备份其 home、记录 PID/版本、用 pnpm `add @lmzhen/dsh-evolution-all@0.77.0 --save-exact` + `install --force`，重启后确认 401/页面/10 页；它当前是 0.76.0（`@lmzhen/dsh-evolution-all: ^0.76.0`，runtime/all 0.76.0，PID 232160，401），可作为 0.77.0 的“旧版保留”对照。
   - 更新 DCR/IMPLEMENTATION/release-runbook 状态为已发布；`audits/0.77.0/RELEASE-EVIDENCE.md` 记录真实 run id/artifact/registry/哈希/fresh/真机边界与未验证项；不复用 0.71.1 `evidence/*`。

## 6. 兼容、回归与回滚（核对结论）

- **`history.diff` 旧调用（无 `includeChanges`）形状零变化**：新代码 `base` 与旧返回字段/顺序相同（`v, against, linesAdded, linesRemoved, hunks, truncated`），`oldRaw` 空值路径与旧 `''` 等价；`includeChanges` 非 true（缺省/false/null）时直接 `return base`，不带 `changes` 键（`routes.ts:245-264`；`routes.test.ts:299-304` 断言 `hasOwn`）。`includeChanges:true` 但首版（无 against）仍 `return base`，无 `changes`（测试覆盖）。非布尔 → `BAD_REQUEST field=includeChanges`（测试 4 种）。
- **旧客户端 → 新宿主**：0.76.0 客户端不发送 `includeChanges`，新宿主返回旧形状；`history.body` 在 v0.75.0/v0.76.0 已存在；旧 UI 路径不被破坏。实跑 `routes.test.ts`（10）与 `contract.test.ts`（1）在最终 overlay 源码通过。
- **新客户端 → 旧宿主（0.76.0）**：旧宿主 `queryHistoryDiff` 只读 `name/v/against`，**忽略未知 `includeChanges`**，不会 BAD_REQUEST；`changes` 缺省时新客户端 `resolveDiffModes` 回退 `{available:['compare','source'],default:'source'}`，首版有可渲染正文时 `default:'new'`；`history.body` 在 0.76.0 已支持。因此正常差异退化为旧的“两版正文/原文”，首版“整篇新增”仍可用；安全。更老（<0.75）宿主不支持 `history.body` 不在本次升级对（同一包同时升级客户端与宿主；engines 要求 rc.4），未声称。
- **`HistoryPort.changePreview` required**：`HistoryPort` 仅定义于内部 `platform/routes.ts:38`，不在 package `exports`、不在根 barrel；生产唯一实现 `HistoryService`（`domain/history.ts:573`）；无其它实现/mock 需要改（`git grep HistoryPort` 仅 routes.ts）。overlay 构建产物 `lib/history-*.js`/`lib/runtime.js` 含 `changePreview`，server 构建通过；不构成外部 breaking。
- **rows/runtime 0 改动、路由/op 面不变**：`git diff --name-only v0.76.0..HEAD -- src/rows src/runtime.ts` 为空；`API_ROUTES`/`API_LIMITS`/`API_ERROR_CODES`/`QUERY_OPS` 相对 v0.76.0 未变（`history.body` 早已在）；G05 rows 12/8、G06 360 不变；`check-assets` 31/31 通过。`G05 live` 12 checks（比 0.76.0 的 11 多 `dsh-client-ui-primitives` 的 source anchor），`dsh.client.inject` 从 5 增到 6（新增 `@deepseek-ai/dsh-client-ui-primitives`，裸包名；客户端 import 其 `./client` 公共子路径，`verify-structure` 放行精确 `pkg/client`，`verify-platform-contract` 归一化 allowlist；platform rc.4 源码/构建/验收均支持）。这是 reading 功能 `e90dc4f81` 引入的平台契约变更，DCR-READING-01 已记录，G05 live/构建已证；不属 changes-preview 新引入。
- **新文件进包**：未新增 package `exports`（仍 16/4 keys）或 `files` 模式；新 domain 被 tsdown 拆为 `lib/*.js` chunk + `lib/types/**/*.d.ts`，新 client 打进 `lib/client.js`；`files` 的 `lib/*.js`/`lib/types/**/*.d.ts` 覆盖。overlay lib 实有 chunk/type；**未实际 pack**（审查约束），最终以 CI `prepare-release` + G08 的 3/3 tarball/文件计数为准。8 语在 `lib/client.js` 内（实查含 `改动预览` 等 8 语表）；测试断言 changes 38 键 × 8 语与 reading 键 × 8 语、占位符、非 zh/ja 无汉字；`requests`/`i18n` 测试通过。
- **回滚**：
  - 仅回滚默认 flip：`git revert e7c7e59c9` 可干净回旧默认（`changes` tab 仍可选；`changes.ts`+ledger+DCR 同一提交）——**仅发布前可改版本；发布后不可改 0.77.0**，只能 0.77.1 或用户降级。
  - 整功能（changes preview）：revert `562fae32c`+`e7c7e59c9` 回到 `e90dc4f81`（阅读功能）；DCR 所称“revert 实现提交”需注意 `SkillDetail.tsx`/`SkillDetailReading.tsx`/`i18n/index.ts` 等是叠加在 reading 之上的修改，整组回退有冲突风险，且需重算 ledger（130→127）、G01/G05/G06/G07 重跑；未实际演练，不能当已验证回滚。若要回到 0.76.0 整功能，还需同时 revert reading（e90dc4f81）并处理 `dsh.client.inject`/tsconfig/G05/G02/ledger；工作量大，未验证。
  - 发布后用户侧回滚：因无 DB/schema 写入变化（只读计算 + 旧形状保留），把 profile 精确装回 `@lmzhen/dsh-evolution-all@0.76.0` 并重启即可；0.77.0 的 `changes` 字段旧客户端忽略；无需数据迁移。不可 unpublish 0.77.0；坏版本用 0.77.1 修复。
- **兼容/风险未验证**：未在真实 0.76.0 宿主上跑新客户端产物（仅代码/测试推导）；未做新客户端→旧宿主的网络/浏览器实测；未在 0.77.0 npm 包上做最终真机（见 §7）。

## 7. 未验证/不可作为发布证据的声明（截至本次审查）

1. 0.77.0 未构建/未打包/未发布；不存在 `v0.77.0` tag（`git ls-remote --tags origin 'v0.77.0*'` 空；npm 三包 `@0.77.0` E404）；无 0.77.0 CI run/artifact/registry 数据。任何“624 tests / G01–G07 / G07 25/25 / budget PASS / freeze 130 / 28/28 / 3080 未动”都不能写成 0.77.0 已发布验收；它们是 0.76.0 候选/flip 前证据或本次只读复查。
2. 提交的 624/623/1 skip、G01–G07、G05 live、28/28 都是 flip 前/候选工作树的记录，不是 `e7c7e59c9` 或 0.77.0 release commit 的最终证据；`full-tests.log` 无环境头；`longtasks` 是空数组伪 PASS；G05 主报告是 frozen，live 是另跑。
3. 本次未重跑全量 624 tests、未重跑 tsc/build/pack（只读约束；overlay 现有 22:06 构建经 hash 对应最终源）、未重跑 G08 真实 0.77.0 包；只跑了纯新测试 14、routes/contract 11、G01–G06 静态、G07 25/25、freeze/assets、G10/G11/G12 旧证据对照等（见 §2.1）。
4. 0.76.0 的 CI run 51247511171/工件 digest/10 页真机/issue 回复等**未独立复核**（只核了本地/远端 tag、npm latest=0.76.0、0.77.0 absent、3080 PID 232160 监听 401、3080 home 依赖 `^0.76.0` 且 runtime/all=0.76.0）；0.76.0 历史记录保留为历史。
5. 新功能未真机项（§2.2）仍未被本次审查关闭；`missing`/`parse-failed`/`error` fallback、暗色/16px/键盘、>400 行 focus、20 卡 longtask 实测、非 hidden `metaTruncated`、CRLF-only、8 语母语审校/en/de/ru 截图、390 触摸滚动、1000 段/200k P95 压测、切片 2 均未验证（DCR/IMPLEMENTATION 已披露）。发布说明须继续列为已知限制；若团队要求发布前关闭其中某项，需另排工作，不影响“能发布”的 P0 结论，但影响“彻底完成/无保留”的口径。
6. `history.diff` 新客户端对 0.76.0 真实宿主的浏览器行为、旧客户端对新宿主的真实宿主行为仅由代码+单测推导，未真机复验；`changePreview` required 对树外第三方 HistoryPort 实现（如存在）无法证明，但该类型不在公共 exports。
7. 本地开发环境 `node_modules` 断链 + `dist/` 0.72.0 旧产物使 flat 默认命令不可复现；本次绕过得到的结果已在 §2.1 记录，但 `docs/developer/development.md` 的本地命令如不改仍需读者自行用 overlay/显式参数。

## 8. 结论摘要

- **发布阻塞（P0，必须先做）**：P0-1 全量 0.77.0 版本同步（含 `FAMILY_VERSION`/`contract.test`/`RELEASE_VERSION`/`gen-registry`/freeze ledger/workflow label；否则 G03/G05/G08/freeze 必红或 UI 版本错）；P0-2 expiry 续期到 0.78.0 + target 0.77.0（否则 G04 `EXPIRED`，已实跑）；P0-3 对应 G08–G10 的版本锁（`RELEASE_VERSION`；G09 当前拒 0.77.0）。这些是发布准备的既定工作，不是代码逻辑 bug；按 §5 一次做完即可。
- **发布前必须重出/说明（P1）**：最终 release-prep/tag 树的全量测试 + G01–G08（含 live G05）证据；不得引用 flip 前证据或把 longtasks 空数组算进 28/28；文档当前版本/旧验收（尤其三份 shipped README、docs/README、verification、development、architecture、security、features 的“未在真实浏览器验证”）必须刷到 0.77.0；G09–G12 不声称（G09 可选发布后补；G10–G12 需新 measured/七轴 receipt，旧 0.71.1 件已实跑失败）；明确 0.77.0 已知限制与“28/28=27 实测+1 空 PASS”。
- **P2/P3**：18846→18852 笔误；DCR 状态/127→130 注记；scripts README/gates 描述旧计数；`shared/skilldoc.ts` 未入账本（已披露，建议后续）；本地 node_modules 断链与 ignored `dist/` 陷阱；`next` 旧 dist-tag 残留；整功能回滚未演练。
- **发布后必须**：CI artifact 归档与 registry 字节/哈希/`latest`/provenance 校验；全新 home 的 registry fresh 安装 all 12/1 + host 8/0（G09 证据）；新 home 种子（非旧 home）上的 0.77.0 真机“改动预览”验收；3080 经用户另行批准再升级（当前仍 0.76.0/PID 232160 未动）。

**审查执行者**：独立上下文审查子智能体 `review-release-readiness`；本文件为本次唯一新增文件，未修改任何既有仓库/overlay/3080 文件。
