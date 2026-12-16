# 开发

## 环境

| 项 | 版本/要求 |
|---|---|
| 平台源码 | 干净的 DSH `0.3.0-rc.2` 完整 checkout（`platform-line.json`：version/floor/cohort 都是 `0.3.0-rc.2`；`contract: 1`） |
| Node | `engines.node` 为 `^24.22.3 || >=26.4.0`。开发与测试实际使用桌面 Node 24.22.3 与当前 Web 宿主 Node 26.4.0；**26.4.0 不满足 `>=26.13.1`**，发布前必须对齐 engines 或换用满足范围的 Node（DCR-8 / G5） |
| 包管理 | pnpm（overlay 根 `pnpm install` 安装平台 cohort 与 `yaml`/`minisearch`） |
| TypeScript | `packages/evolution` 的 devDependency `typescript ^6.0.3`；G01 函数预算必须能解析 TS（否则 `CANNOT-DECIDE` exit 2） |
| 运行时存储 | `node:sqlite`（平台与 Node 自带；不引入第二套存储） |

仓库是平铺结构：`packages/{evolution,evolution-all,evolution-host,scripts}`。构建与类型检查不在平铺树上直接跑：先把 1.0 包复制进干净 rc.2 源码树形成 **overlay**（`<upstream>/packages/evolution/{evolution,evolution-all,evolution-host,scripts}`），在 overlay 根安装依赖并构建。`build-lib`/`build-client`/`prepare-release` 只在 overlay 运行；`gen`、`verify-*`、`run-gates` 在平铺树与 overlay 都可运行（`--root` 自动识别）。

## 测试

```powershell
# 全量（当前树下 73 specs / 506 tests；Node 26.4.0 实测约 181s，Node 24.22.3 见验收台账）
node --test "packages/evolution/tests/**/*.test.ts"
# 只跑内核
node --test packages/evolution/tests/kernel/*.test.ts
# 或
pnpm test
```

- 测试目录：`tests/{kernel,platform,domain,review,merge,curator,ops,rows,client,migrate}`。测试只使用隔离临时 `DSH_HOME`/home，不读真实 home；fixture 在 `tests/**/fixtures` 或 `tests/fixtures`，不依赖 `process.cwd()` 的平铺假设（overlay 下也跑）。
- 分类：不变量/内核（CAS、dirty/heal、外部编辑、symlink、单飞、锁残留、GC、备份/恢复/重建、崩溃点）、迁移（数据映射、备份/ACTIVATE/rollback、安全）、领域（codec、引用/改写、extract/restructure/consolidate、写策略、威胁、保护、记忆、反馈、健康、回放、学习图、搜索）、G3（review 执行器、merge golden/目标策略/撤销、curator 生命周期/consolidate、approval、maintenance）、行/工具（`skill_manage` 13 actions、`memory`、`skill_search`、`merge_stage`、`maintenance_probe`、确认、审批、事件/证据）、客户端（纯逻辑：store/落点/分页/错误本地化/文案）。
- **测试不锁文案**：断言 `code`/`params`/退出码/结构/性质；不锁中文/英文文案，不锁易变数据行数。
- 双 Node：改动后至少在当前 Node 跑全量；发布前需 Node 24.22.3 与 26.4.0 双绿并留日志（验收台账记录了两端结果；`35` 复核在 `636e04f3d` 上 497/497 双 Node；含 G8 修复的当前树 `6cb67a869` 已双 Node 518/518（Node26 ~104s，Node24 ~154s））。
- 已知耗时：全量约 150–180s（Node 26.4.0，本机；与门禁并行时 181s）；G07 mutation 单跑约 60–96s、与测试并行时 173s、`35` 独立复核 164s；`run-gates` 的 tests 步骤超时默认 300s。

## 构建（overlay）

```powershell
# 1) 造 overlay：复制 3 包 + scripts 到 <upstream>/packages/evolution/，注入 16 个 family 别名
node packages/scripts/ci-overlay.mjs --upstream <rc2-checkout>
# 2) 安装 overlay 依赖（平台 cohort + yaml + minisearch；否则严格 tsc 会缺模块）
pnpm install    # 在 <upstream>
# 3) 构建：gen → 清 lib → tsc -b（3 个项目）→ tsdown（按 exports 推导入口，跳过 ./client）→ client bundle
node <overlay>/packages/evolution/scripts/build-lib.mjs --root <overlay>
# 4) 单独重建客户端（build-lib 已包含；也可单跑）
node <overlay>/packages/evolution/scripts/build-client.mjs --root <overlay>
```

- `gen.mjs`：读 `src/shared/capabilities.ts`（erasable TS，运行时数据）生成 3×8 locale + all/host 两个 `cordis.patch.yml` + `scripts/gen-registry.json`；`gen --check` 重渲染并逐字节比较（不一致 exit 1）。不生成命令/工具/路由/DTO/文档/测试。改 `capabilities.ts` 后必须重跑 `gen`/`build-lib`；生成物已入树，不要手改。
- `build-lib`：`--force`/`EVOLUTION_BUILD_FORCE=1` 强制 `tsc -b`；tsdown 以 `package.json#exports` 为入口；`build-client` 把 `src/client/index.ts` 包成 `window.__ModuleLoader__.load({id, factory})` 写入 `lib/client.js`，外部化 react/`@deepseek-ai/*`/zod/tanstack。
- 类型：采用 rc.2 严格 base、不关开关；`packages/evolution/tsconfig.json` 通过 `packages/tsconfig.pkg.json` 继承并列出 16 条 platform references（`tsc -b` 真正构建，不用 `--noEmit`）。**新增平台 `@deepseek-ai/*` import 时必须同时补 tsconfig reference 与 overlay 可解析的依赖**，否则 overlay 严格 tsc 报 `TS6059`/`TS6307`/`TS2307`；`verify-platform-contract` 的白名单也要同步（`PLATFORM_PACKAGES`/`DOMAIN_KERNEL_PUBLIC_TYPES` 是审阅用的一行改动，不放宽层矩阵）。
- 已验证的本地构建事实（lab，非仓库内产物）：overlay `tsc -b --force` 0 错误；`lib/{index,runtime,migrate,client,rows/*}.js` 与 all/host `lib/index.js` 产出；`gen --check` 通过；`lib/client.js` 包络冒烟通过。

## 发布准备

```powershell
node <overlay>/packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 0.70.1 --root <overlay>
```

`prepare-release` 按各包 manifest `files` 暂存 payload（不打包 tests/src/node_modules/累赘），把 `@deepseek-ai/dsh-evolution*` 改写为 `@lmzhen/dsh-evolution*`、版本与 `workspace:^` 家族依赖改为精确版本、`engines.dsh` 对齐 `platform-line.json`、`repository.directory` 改为 `packages/<dir>`、patch 行名与 client wrapper id 同步改写；执行 payload/exports/client/rows/locale/scope 审计；对 3 个包 `npm pack` 到 `<family>/dist/`，写 `manifest.json` 与 `publish-order.json`（runtime 必须先于 all/host）。

本地隔离安装（已验证）：在隔离 `DSH_HOME`/profile 中 `dsh plugin --profile <p> add file:<tgz>` 三个 tarball，再 `--dump-config`：all 合成 12 行（含 1 个 bare 根 UI 行）、host 合成 8 行（0 个 bare 根）。这验证的是 rc.2 CLI 的插件安装/行合成路径；**不是**真实宿主启动、界面或 registry 安装。

### 发布流程（尚未执行）

发布是最后一步，按以下顺序，任何一步失败/未做都不得发布：

1. 全部门禁与独立复核通过：G01–G07 PASS（当前状态），G08–G12 在发布阶段实现并 PASS；`verify-expiry` 在 0.70.1 下零 waiver。
2. 预算/结构/parity/平台契约/迁移演练（dry-run/commit/rollback/verify）/双 Node 全量测试留档。
3. `prepare-release` 产出三 tarball 与审计；隔离 fresh profile 安装 all 12/host 8；真实宿主（桌面 + Web）启动、行加载、命令/工具/路由、工作台/设置页真机验证；旧 0.69.1 home 迁移演练。
4. 按 `publish-order.json` 发布三包到 registry：`@lmzhen/dsh-evolution` → `@lmzhen/dsh-evolution-all` → `@lmzhen/dsh-evolution-host`。**npm 发布需要明确人工批准**（2FA/approval），不能在自动化里默认执行。
5. 发布后：fresh registry profile 安装（旧 home/state 不参与，G09）；tag 与 measured-commit 证据链（G10）；release-evidence schema v2 汇总（G11）；非作者独立复核 7 轴（G12）；旧 19 包 deprecated/冻结，0.69.x 分支冻结。
6. 发布 0.70.0 同时更新活跃文档与验收台账。

**当前状态（2026-12-16）**：npm 发布版 **0.70.1**（0.70.0 首发 + 0.70.1 补丁；三包 live；0.70.1 经 GitHub Actions `release.yml` + `npm-publish` environment OIDC/provenance 发布，0.70.0 为 CLI 直发）；0.70.1 修复 D1/P1、D2/D3、QA-01..05/07/08/09、npm 元数据/README；经 CI run 49729886929 发布（provenance；三包 latest=0.70.1）；tests 527/527、G01–G08 PASS（本地/CI）、r15 UI 与 r14 模型侧回归 PASS；**r17 fresh registry 发布包验收 PASS（all 12/1、host 8/0、10/10 视图、QA 回归、D1 restore、migrate、host 3098）**；G09–G12 与全量 12/12 见 verification §14–§16；桌面端按 DCR-G6-1 waived；安装时 `@deepseek-ai/cordis` peer 警告为平台 profile `autoInstallPeers:false` 既有现象（不阻断，见 §15）。

## 门禁

单一登记 `packages/scripts/gates.json`，12 行 G01–G12；`packages/scripts/README.md` 是门禁实现与负例的完整说明。

| 行 | runner | 状态 | 作用 |
|---|---|---|---|
| G01 | `verify-budget` | implemented（需 TS AST） | 唯一计数权威：源码分桶/单文件/函数、测试、生成物、脚本、门禁行数、docs、包数 |
| G02 | `verify-structure` | implemented | 递归依赖矩阵/导入类型区分、平台与客户端边界、policy 纯叶子、生成物边界、动态访问禁令、exports 白名单、无 barrel、行计划（12/8） |
| G03 | `verify-generated` | implemented | 生成物登记、freshness、24 locale + 2 patch、上限、单生成器 |
| G04 | `verify-expiry` | implemented | 单一过期登记：1.0 零 waiver、迁移器 sunset 0.72.0、legacy 窗口 0.71.0、PTC 例外 0.72.0 |
| G05 | `verify-platform-contract` | implemented | 3 包 manifest/行/patch/client/exports/engines/cohort、公开 API 纪律、rc.2 冻结 anchors（默认 `verifiedAgainstSource:false`，只验冻结契约；G5 前用 `--platform <rc2 packages>` 对 live rc.2 重验并留档）、未接面报 DEFERRED |
| G06 | `verify-parity` | implemented | 360 项 C1/C2 需求：29 命令、`/graph`、`/skill-domain`、5 工具、13 actions、2 路由 + 20 旧路由、32 旧行、12 namespace、41 开关、99 参数、extras、26 旧错误、3×8 locale、8 语 UI、44 E3、7 卡、5 tab、12 行。registry 冻结：`EXPECTED_REQUIREMENTS=360` + 需求 id 排序 sha256 固定；删/改需求而不同步常量即 `PARITY_REGISTRY_DRIFT`（exit 1，G8-1） |
| G07 | `verify-mutations` | implemented | 29 个不变量变异锚（19 行为 + 10 门禁），在 OS 临时副本上运行、不改仓库；`--self-test` 验证坏锚/空操作会被判失败 |
| G08 | `verify-release-artifacts` | implemented（发布阶段） | 发布产物闭环：3 tarball + manifest/publish-order + scope/version/文件清单/exports/rows 12·8/bare 1·0/`lib/client.js`/locale/audit 0/sha；缺 dist → exit 2；旧 dist（pre-DCR）→ FAIL；lab rehearsal 正/负例 14 项 |
| G09 | `verify-published` | implemented（发布阶段） | registry 字节=打包字节；fresh profile 3 包 all 12/host 8、host 不加载 client；未发布/缺 fresh → exit 2；本地 npm-layout registry 正/负例 10 项 |
| G10 | `verify-tag-evidence` | implemented（发布阶段） | tag peel→commit、measured 是 tag 祖先、family diff 仅 evidence 白名单、receipt/readings 绑定；缺 tag/receipt → exit 2；git fixture 12 项；run-gates `--tag-receipt` 与 G12 区分 |
| G11 | `verify-release-evidence` | implemented（发布阶段） | release-evidence schema v2（12 行 ledger、parity 0 blocked、迁移/真机记录、engines `^24.22.3 || >=26.4.0`、tag、复核、dist 绑定）；缺 → exit 2；fixture 6 项 |
| G12 | `verify-review` | implemented（发布阶段） | 独立复核记录（reviewer∉authors、7 轴、逐项 criterion/verdict/evidence、非 md 报告）；缺 → exit 2；md 输入 → exit 3；fixture 7 项 |

```powershell
node packages/scripts/run-gates.mjs [--root <tree>] [--typescript <path>] [--json] [--json-out <file>]
  [--lane local|ci-static|ci-unit|ci-release] [--only G01,G02] [--allow-pending]
  [--skip-tests] [--skip-doc-links] [--list]
pnpm gates
pnpm verify:budget
pnpm verify:structure
```

退出契约（DCR-GATE-02）：`0` 通过；`1` 有 FAIL；`2` 无法判定/不完整（PENDING 行/步骤，或 G06 内仍有 PENDING 需求；`--allow-pending` 只放宽本地开发中 PENDING 的 exit 2，绝不放过 FAIL 或 CANNOT-DECIDE，且 verdict 仍是 `incomplete`）；`3` 登记/脚本/契约错误。

- 步骤（非门禁行）：`tests`（`node --test`，报告真实 pass/fail/specs）与 `doc-links`（`docs/**/*.md` 的相对 Markdown 链接；`docs` 或 `README.md` 不存在时 PENDING，断链 FAIL）。`--only`/`--lane` 会跳过步骤；`--skip-tests`/`--skip-doc-links` 单独跳过。
- G01 需要 TypeScript：解析顺序 `--typescript` → `DSH_EVOLUTION_TYPESCRIPT` → `packages/evolution/node_modules/typescript` → `<root>/node_modules/typescript` → overlay 位置；显式路径缺失 fail-closed；无 TS 时 G01 为 CANNOT-DECIDE、总退出 2（`--allow-pending` 不放宽）。
- G01 文档预算：活跃 `docs/**/*.md` ≤80 文件 / ≤10,000 非空物理行；当前 12 文件、约 2,800 行（以 `verify-budget --json` 的 `docs` 项为准）。超限为 `DOCS_FILES_OVER`/`DOCS_LINES_OVER`。
- 负例：G01/G02 的 53 个失败/对照 fixture（结构 34 + 预算 19；F1–F4 修复后 53/53）在 lab `gates2/`；G05–G07 的正/负例、坏锚、`--platform` 锚验证在 lab `g5-gates/`。仓库内不存这些 lab 资产；复跑方法见 `packages/scripts/README.md`。
- `verify-mutations`（G07）在 OS 临时目录复制 family 树、链接只读 `node_modules`、逐个注入变异并运行对应测试或门禁，结束恢复并校验文件 hash；仓库树不被修改。行超时 360s；本机实测约 60–165s（Round 8 独立复核 full 164s，本机文档轮 96s），`gate.f2-fn-over-100` 单锚可能占大头。
- 别把 `--allow-pending` 或局部 `--only` 当发布证据：发布要求默认全量运行的真实结果（G08–G12 到位后）。

### 车道与运行组合

| 车道 | 行 | 说明 |
|---|---|---|
| `local` | G01、G02、G03 | 本地快速静态自检；`pnpm gates` 默认跑全部已实现行 + steps |
| `ci-static` | G01、G02、G03、G04、G05、G06 | 静态/契约/parity 车道；CI 需装 TypeScript（G01） |
| `ci-unit` | G05、G07 | 平台契约 + 变异锚（G07 约 58–61s） |
| `ci-release` | G04、G06、G08、G09、G10、G11、G12 | 发布证据车道；当前仅 G04/G06 实现，其余 PENDING |

常用组合：

```powershell
node packages/scripts/run-gates.mjs --only G01            # 只验预算（改文档后）
node packages/scripts/run-gates.mjs --skip-tests           # G01–G07 + doc-links；G08–G12 PENDING → exit 2
node packages/scripts/run-gates.mjs --lane ci-unit         # G05 + G07
node packages/scripts/run-gates.mjs --typescript <ts路径>   # 无 node_modules 的归档树
node packages/scripts/run-gates.mjs --list                 # 查看 12 行与判定契约
```

发布证据链（G08–G12，0.70.0/0.70.1 发布后）：G08 校验 release 产物 = 下载消费方、三 tarball、平台 line/cohort/engines 一致；G09 校验 registry 字节 = 打包字节、fresh registry profile 能装出 all 12/host 8 行且 host 不加载 client；G10 校验 tag 绑定 measured commit（tag→commit peel、祖先关系、证据-only diff）；G11 组装 release-evidence schema v2（12 行 ledger、parity、迁移、fresh、真机、复核）；G12 校验独立复核 receipt（7 轴、12 items）。

## DCR 与文档改动规则

- 接口、错误码、事件类型、路由/命令表、参数/设置分组、表结构、预算常量等契约变化必须先记 DCR（决策、依据、影响、替代方案），再改源码、门禁与文档；`shared/errors.ts`、`shared/events.ts`、`shared/contract.ts`、`shared/capabilities.ts` 是单一声明源，改动会牵动 G02/G05/G06 与测试。
- 审计/设计文档是历史与依据，不是活跃手册；活跃文档只有 `docs/**/*.md`（用户手册 + 开发者文档 + 当前验收）。旧 19 包文档、旧 `UPGRADE-*`、审计长表不复制进 1.0 主树。
- 文档数字以 `verify-budget --json` 与门禁输出为准；不手写会漂移的计数，不在文档里贴完整命令/参数长表之外的第二份实现表。
- 文档改动后跑 `run-gates.mjs --only G01`（docs 预算）与 `run-gates.mjs --skip-tests`（doc-links）；完整 `run-gates`（带 tag/registry/fresh/evidence 参数）应为 12/12 PASS exit 0；缺少发布输入时 G09/G11 为 `CANNOT-DECIDE`，不应出现 FAIL。

## 兼容性改动检查单

| 改动 | 必须同步 | 验证 |
|---|---|---|
| 新错误码 | `shared/errors.ts`（或 `contract.ts` 的 API 码）；对应抛出点；测试断言 code/params；`docs/errors.md` 逐码表 | `run-gates --only G01,G02` + 相关测试；G06 若涉及旧错误映射 |
| 新事件类型 | `shared/events.ts`（22 类上限，新增需 DCR + schema 版本/迁移说明）；`event` 写入点 | G01/G02 + 事件测试 |
| 新参数/设置 | `PARAM_CATALOG`（或 `EXTRA_CONFIG_META`）、`client/settings/params.ts`（E3 卡/字段）、`param-copy.ts` 8 语、`capabilities.ts` 默认值、`docs/configuration.md` | G06（99/extras/E3/8 语/7 卡）、G03（locale/patch 重生成） |
| 新/改行或 config | `shared/capabilities.ts`（含 `allConfig`/`hostConfig`/工具）、运行 `gen`/`build-lib` 重生成 2 patch + 24 locale | G02（行计划 12/8）、G03（freshness）、G05（行名/默认/导出） |
| 新命令/工具/路由 | 实现表（`EVOLUTION_COMMANDS`/`SKILL_ACTIONS`/`contract.ts`）；`verify-parity.mjs` 需求 registry；`docs/commands.md`/`tools.md` | G06（parity 360 会因缺映射/不一致 FAIL）、G05（公开 API） |
| 新平台 API 使用 | 放 `platform/`；补 `tsconfig` reference、`PLATFORM_PACKAGES` 白名单（审阅确认）、`docs` 说明；不读私有字段/不合成 Agent | `verify-structure`（G02）、G05 静态规则 + overlay 严格 tsc |
| 新表/持久状态 | 需 ADR/DCR；schema 版本/迁移；保留与 GC 顺序；`verify-budget` 表预算（核心表 ≤15 属审计基线，1.0 当前 11 表） | kernel 矩阵测试 + G01/G02 |
| 迁移行为 | `src/migrate/**`（2,500 行预算，余 8）；`tests/migrate`（含 security）；报告字段/文档；fixture 断言 commit/resume/rollback | G01（migrate 预算）、迁移测试、dry-run 报告核对 |
| 预算常量 | 只改 `verify-budget.mjs` LIMITS + 文档 + DCR；不写 waiver（1.0 零 waiver） | G01、G04（不产生第二过期登记） |

通用要求：不新增第二状态文件/投影/生成器；不绕过 `TxPlan`/`WritePolicy`；不在客户端直连 `fetch`；不手改生成物与 `legacy-0.69`。

## 排查

| 症状 | 处理 |
|---|---|
| G01 退出 2 / `scanner=unavailable` | 未找到 TypeScript；在仓库根 `pnpm install` 或传 `--typescript <ts包目录>`；检查 `packages/evolution/node_modules/typescript` |
| G01 `FN_OVER_100` / `FILE_OVER_600` / `DOCS_*_OVER` | 超预算：拆函数/文件或调整文档；不要加 waiver（1.0 零 waiver） |
| G02 `IMPORT_EDGE`/`POLICY_LEAF_IMPORT`/`EXPORTS_*` | 违反层矩阵/白名单；按 `packages/scripts/README.md` 的规则修，不要放宽白名单 |
| G03/G04 FAIL | 改了 `capabilities.ts` 或过期登记后没重跑 `gen`/`gen --check`；或改动了过期登记；重新生成并检查 `gen-registry.json` |
| G05 FAIL / G05 DEFERRED 项 | 清单/manifest/行/patch/公开 API 纪律不符；DEFERRED 是未接面（不计通过，也不要求现在存在），不要把 DEFERRED 当 green |
| G06 exit 2 / FAIL | 有 PENDING 需求或表面存在但不完整；parity 需求表在 `verify-parity.mjs` 底部，按 authority 修实现或补等价映射（需 DCR）；`PARITY_REGISTRY_DRIFT` 表示需求总数/摘要与冻结常量不符，需刻意更新 `EXPECTED_REQUIREMENTS`/`EXPECTED_IDS_SHA256` 并说明 |
| G07 失败 | 某变异未被锚定测试/门禁杀死（测试变弱或实现已改）；按报告定位锚点；坏锚/空操作会失败 |
| overlay tsc 报 TS6059/6307/2307 | 新平台 import 未加 tsconfig reference，或 overlay 缺依赖/alias；补 `packages/evolution/tsconfig.json` references 与 `pnpm install` |
| overlay 构建找不到 `yaml`/`minisearch` | overlay 未安装依赖；在 overlay 根 `pnpm install` 或链接包 node_modules |
| `gen --check` 不一致 | 生成物被手改或注册表未更新；重跑 `build-lib`/`gen`，不要手改 locale/patch |
| 测试卡住或超时 | 测试使用隔离 home；检查是否指向真实 `DSH_HOME`；`run-gates` tests 步骤默认 300s，全量约 150–180s；G07 约 60–170s，负载高时接近行超时 360s |
| 文档链接 FAIL | `doc-links` 报告 `{file,line,target}`；相对链接必须指向存在的文件；锚点（`#...`）不检查存在性 |

### 发布（G6）

发布步骤、G08–G12 输入、证据 schema v2、tag/publish/fresh registry 顺序、GitHub CI 流程与已知 waiver 见 [release-runbook.md](release-runbook.md)。0.70.0 已发布（tag `v0.70.0`、G09–G12 PASS、`release-evidence.json` lab `r12/`、独立复核 receipt）；0.70.1 经 GitHub CI 发布（tag `v0.70.1`、`release-evidence.json` lab `r16/`、`41` 复核）；`realMachine.desktop` 按用户 2026-11-18 口径显式 `waived`（DCR-G6-1，Web-only）。
