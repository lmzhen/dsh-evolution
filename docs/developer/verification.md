# 当前验收台账

本文是 1.0 源码树的当前验收快照：HEAD `636e04f3d`，加上编写期间由其他成员并发落地的 Round 8 复核（`35`）修复（工作树未提交改动，见 §4.3）。它记录**已实测**的结论、证据位置、复核结论与明确未验证的项；不是发布声明：1.0.0 尚未发布，G08–G12 仍为 PENDING，`35` 的条件（G5 真机、`--platform`、提交/独立复验）尚未全部完成。

口径：

- “本轮实测”= 在 1.0 当前树（`<repo>`）、当前 Node 上重新运行并留了输出；其余数字注明来自哪一轮验收记录或审计报告。
- 审计/设计文档（`10`、`12`、`13`、`14`、`15`、`17`、`18`、`19`、`28`、`29`、`31`、`34`、`35`）与 lab 证据不在 1.0 主树；本文只给编号与 lab 相对位置，不复制长表。
- 机器可复算的数字以 `node packages/scripts/verify-budget.mjs --json` 为准；本文数字与当前源码同快照。
- 并发提醒：`35` 修复仍在工作树中（未提交/待独立复验），后续提交或再改动可能使预算/测试数字微调；以最后一次 `verify-budget --json`、`run-gates`、`node --test` 为准。

## 1. 测试与类型

| 项 | 结果 | 来源 |
|---|---|---|
| 全量测试（Node 26.4.0，当前 Web 宿主版本，含 `35` 修复的当前树） | **506/506 pass**，0 fail；约 181s（与门禁并行时） | 本轮实测（`node --test "packages/evolution/tests/**/*.test.ts"`） |
| 全量测试（Node 24.22.3，`636e04f3d`） | 497/497（71 specs 之前的 69 specs） | `35` 独立复核（双 Node 各 165.8s）；**当前含修复的树未重跑 Node 24.22.3** |
| 测试规模 | 71 specs、506 声明的测试、21,300 非空行、最大 spec 986 行 | `verify-budget --json`（当前树） |
| 测试目录 | `tests/{client,curator,domain,kernel,merge,migrate,ops,platform,review,rows}` | 目录清单 |
| overlay 严格 `tsc -b --force` | exit 0、0 错误、53.1s（`636e04f3d`，`35` 独立确认） | `35` §0；**含 `35` 修复的当前树未重跑 overlay tsc**（client/domain/scripts 有改动；提交前必须重跑） |
| 构建 | `build-lib`（gen → tsc 3 项目 → tsdown → client）、`lib/client.js` 包络冒烟通过（Round 7/8 记录） | lab `g4-build`；`35` 未独立重跑 `prepare-release`/tarball |
| 发布 tarball | `prepare-release --scope @lmzhen --version 1.0.0` 审计 0 违例；隔离 profile 安装后 `--dump-config` 合成 all 12 行 / host 8 行（Round 7/8 记录） | lab `g4-build`；**非**真实宿主/registry；`35` 列为覆盖缺口 |

说明：`engines.node` 已按 DCR-BUILD-10 对齐为 `^24.22.3 || >=26.4.0`；桌面 24.22.3 与当前 Web 宿主 26.4.0 均在范围内（真机仍按 G5 验证）。

## 2. 预算（G01，`verify-budget --json`）

当前树（含 `35` 修复）实测：

| 项 | 实际 | 上限 | 余量 | 状态 |
|---|---:|---:|---:|---|
| kernel | 3,889 | 4,000 | 111 | ok |
| shared | 1,198 | 1,250 | 52 | ok |
| domain | 21,798 | 30,000 | 8,204 | ok |
| platform | 3,197 | 4,000 | 803 | ok |
| rows | 1,204 | 1,500 | 296 | ok |
| client | 6,833 | 7,500 | 667 | ok |
| migrate | 2,492 | 2,500 | **8** | ok |
| root（`index.ts`/`runtime.ts`） | 22 | — | — | info |
| runtime（kernel+platform+domain+rows+shared+root） | 31,306 | 43,000 | 11,694 | ok |
| 手写总计 / 文件 | 40,633 / 188 | 50,000 / 380 | 9,369 / 192 | ok |
| 单文件最大 | 580 | 600 | 20 | ok |
| 函数（≥80 行 / ≥200 行） | 17 / 0 | ≤30 / 0 | — | ok |
| 最长函数 / apply 类 | 131（apply 行） | ≤100 一般 / ≤200 apply、rows | — | ok |
| 测试行/文件/最大 spec | 21,300 / 71 specs / 986 | 55,000 / 450 / 1,000 | — | ok |
| generated | 26 文件 / 290 行 / 最大 82 行 | 30 / 3,000 / 1,000 | — | ok |
| scripts | 20 文件 / 5,860 行 | 30 / 8,000 | — | ok |
| gates | 12 行 | 12 | 0 | ok |
| docs | 12 文件 / 2,045 行 | 80 / 10,000 | 7,955 | `docs.status=present`，无 violation（以本次输出为准） |
| packages | 3 | 3 | 0 | ok |
| violations / cannotDecide / pending | 0 / 0 / 无 | — | — | exit 0 |

相对 `35` 复核的 `636e04f3d` 数字：domain 21,727→21,798、client 6,639→6,833、maxFile 599→580、tests 497→506 声明、tests 行 21,034→21,300、scripts 5,754→5,860、total 40,368→40,633；kernel/shared/platform/rows/migrate 不变。`35` 的 G8-5 余量告警部分缓解：maxFile 从 1 行余量到 20 行（`curator` 拆 `scan.ts` + client 拆 `transport.ts`），maxSpec 986/1,000（余 14）；**仍紧**：migrate 2,492/2,500（余 8）、maxSpec（余 14）、shared（余 52）。

预算裁决：`DCR-G4-1`（shared 1,000→1,250）、`DCR-G4-3`（platform 2,500→4,000）、`DCR-G4-4`（rows 1,200→1,500）由 `35` 接受（条件：余量告警）；总预算 50,000 不变、1.0 零 waiver。`35` 复核后没有新增预算 DCR；`verify-budget` 常量仍是唯一权威。

## 3. 门禁（G01–G12）

`packages/scripts/gates.json` 为唯一登记。本轮最终实测：`run-gates --only G01`（PASS）与 `run-gates --skip-tests`（G01–G07 PASS + doc-links PASS；G08–G12 PENDING；verdict `incomplete`，exit 2）。

| 行 | 状态 | 本轮实测/证据 |
|---|---|---|
| G01 `verify-budget` | implemented | PASS（5.1s；`--only G01` 2.4s）：0 violation、0 pending section；docs present；数字见 §2 |
| G02 `verify-structure` | implemented | PASS（2.2s）：递归依赖矩阵/边界/导出/行计划 0 violation |
| G03 `verify-generated` | implemented | PASS（0.5s）：24 locale + 2 patch；freshness/`gen --check` |
| G04 `verify-expiry` | implemented | PASS（0.4s）：1.0.0 零 waiver；migrator sunset 1.2.0；legacy 窗口 1.1.0；PTC 例外 1.2.0 |
| G05 `verify-platform-contract` | implemented | PASS（1.1s）：manifest/行/patch/client/exports/engines/cohort 与冻结 rc.2 anchors；**默认 `verifiedAgainstSource:false`、6 项 deferred**；`--platform <rc2 packages>` 的 live 重验未跑（G8-6） |
| G06 `verify-parity` | implemented | PASS（1.0s）：360 项 = 337 implemented + 7 equivalent + 16 deleted + 0 pending + 0 violations；冻结 `EXPECTED_REQUIREMENTS=360` + id 摘要（G8-1 修复后，删需求会触发 `PARITY_REGISTRY_DRIFT` exit 1） |
| G07 `verify-mutations` | implemented | PASS（173.2s；与全量测试并行时；`35` 独立复核 full 164s、`--self-test` exit 0）：29 锚 = 19 行为 + 10 门禁；`--self-test` 证明坏锚/空操作失败 |
| G08 `verify-release-artifacts` | PENDING | 无 1.0.0 tag CI/三 tarball/cohort 产物；runner 未建 |
| G09 `verify-published` | PENDING | 未发布；无 registry 字节=fresh profile 证据；runner 未建 |
| G10 `verify-tag-evidence` | PENDING | 无 v1.0.0 tag/measured-commit 证据链；runner 未建 |
| G11 `verify-release-evidence` | PENDING | release-evidence schema v2 未组装；runner 未建 |
| G12 `verify-review` | PENDING | 非作者 7 轴复核记录未产；runner 未建 |

步骤：`tests`（`--skip-tests` 时 SKIPPED；本轮单独跑 506/506）；`doc-links` PASS（`gates-final` 记录 12 文档、68 相对链接、0 断链；之后文档再编辑，按同一规则等价复核为 72 链接/0 断链）。`--skip-tests` 汇总：implemented 7/7 PASS、pending 5、fail 0、cannot-decide 0、contract 0、stepsPass 1、stepsSkipped 1；verdict `incomplete`，exit 2。全量 `run-gates`（含 tests 步骤）的预期同样是 exit 2 且**仅**因 G08–G12 PENDING；若出现 FAIL/CANNOT-DECIDE 或 exit 1/3，是回归。

`35` 时的状态（`636e04f3d`）：G01–G07 行 PASS、G08–G12 PENDING，但 `run-gates` 因 `doc-links` FAIL（docs 未写齐、并发写入）整体 fail/exit 1，即 G8-4；本轮写齐 docs 后已回到 expected exit 2。`35` 的 G05/G06/G07 独立 runner/篡改负例与 G07 `--self-test` 均 exit 0；负例证据在 lab：G01/G02 的 53 个 fixture（`gates2/`）、G05–G07 正负例与 `--platform`（`g5-gates/`）、Round 8 的 p20/p21/G06 篡改（`35` 证据索引 `out/*-r8.*`、`gate-g6/`、`probes/p20-r8.mts`、`p21-r8-routes.mts`）。

## 4. 独立复核台账

### 4.1 Round 7 复核（`34`，基于 `4a4ead39c` → 复验 `f480abf4e`）

结论：**P0=0、P1=0**；P2=3、P3=6。

- **已关闭**：G2-1（备份 manifest 越界 → `PLAN_INVALID` 零写）、G2-2（`session-query.db*` 原位保留）、G2-3（ACTIVATE 篡改/缺项/越界 → fail-closed）、G2-4（旧 feedback 折入 `FeedbackService`/reviewText）、G2-4b（health 折入 legacy feedback）；R26 矩阵（`kernel/matrix-r26.test.ts`）关闭。
- **P2**：G1b-17 预算余量（shared/migrate/maxFile/maxSpec）——shared 经 DCR-G4-1 放宽并拆 `usage-model.ts`，maxFile 现 580/600，migrate/maxSpec 仍紧（见 §2）；R26 schema 缺口由 **G1a-20** 硬化并加 `schema-hardening.test.ts` 关闭（`35` p20 SQL 5/5 拒）；G4-1 构建独立留档——`35` 未独立重跑 `prepare-release`/tarball，仍是覆盖缺口。
- **P3 遗留**：G2-5（报告 `legacy.moved`/`mappings.data` 保真）、G1b-18（纯负向 feedback score 恒 -1，旧正向数据经 legacy 折叠后恢复区分度）、G1b-19（usage/search/provider/watcher/health/replay/graph 未独立探针）、G2-4c（`FeedbackService.list()` 只列新事件；G8-10 延续）、G4-2（`verify-expiry` baseline `entries` 口径）。

### 4.2 Round 8 复核（`35`，基于 `636e04f3d`）

结论：**P0=0、P1=0**；**P2=5（G8-1..G8-5）**、**P3=8（G8-6..G8-13）**；可继续 G5/G4-UI 真机收尾，但发布前必须满足其 §5 条件（docs 写齐并 `git add`、G06 冻结、G8-2/G8-3、预算、G05 `--platform`、真机）。

独立实测（`35` §0/§1）：overlay `tsc -b --force` exit 0/0 行/53.1s；全量 497/497 双 Node（69 specs）；`verify-budget` exit 0（数字见 §2 的 `636e04f3d` 列）；`verify-structure`/G05/G06/G07 独立 runner 全部 exit 0（G06 360=337+7+16；G07 29/29 killed，full 164s，`--self-test` exit 0）；`run-gates` 当时因 doc-links FAIL（G8-4）；p20（merge 8 类伪造全拒、ApprovalService actor、schema 5 负例）、p21（routes 10 负例 + 29 声明）、G05/G06 篡改（源篡改抓、删 registry 条目漏→G8-1、删 export 抓）。

发现与工作树处置（`35` §2；本轮相关改动由其他成员并发落在工作树，**未提交、未独立复验**）：

| ID | 等级 | 内容 | 当前状态（工作树/文档） |
|---|---|---|---|
| G8-1 | P2 | `verify-parity` registry 内嵌可被删条目减需求绕过 | 工作树已加 `EXPECTED_REQUIREMENTS=360` + `EXPECTED_IDS_SHA256` + `PARITY_REGISTRY_DRIFT`；待提交与独立复验/负例 |
| G8-2 | P2 | `ApprovalService` 不校验 actor 类别，模型 actor 可批准 | 工作树已加操作员守卫：`approve/reject/cancel/decide` 只接受 `user`/`system`，模型/其他 actor → `PLAN_INVALID{reason:'approval-actor-not-operator'}`（在任何 TTL/decide/证据前）；`approval.test.ts` 增用例；文档已写（features/errors/architecture/security） |
| G8-3 | P2 | 客户端直接 `globalThis.fetch`，非 route-client | 工作树已加 `src/client/transport.ts` 注入 transport seat（`evolutionClientTransport`/`evolutionTransport`），`api.ts` 不再读全局 fetch；无 seat → typed `TRANSPORT_UNAVAILABLE`（本地化/可重试）；新增 `tests/client/transport.test.ts`；宿主适配器仍待 G5；文档已写（architecture/features/getting-started/security） |
| G8-4 | P2 | docs 未写齐导致 `run-gates` fail（doc-links broken） | 本轮已写齐 12 个 docs、`doc-links` PASS（68 链接/0 断链）、`run-gates --skip-tests` 回到 exit 2（仅 G08–G12 PENDING）；`git add docs/` 由收尾处理；待独立复验 |
| G8-5 | P2 | 预算余量（maxFile 599/600 等） | 部分缓解：`curator` 拆 `scan.ts`、client 拆 `transport.ts` → maxFile 580/600、client 6,833/7,500、domain 21,798/30,000、total 40,633/50,000、maxSpec 986/1,000、scripts 5,860/8,000；仍紧：migrate 2,492/2,500（余 8）、maxSpec（余 14）、shared（余 52）；migrate 已签字不再改 |
| G8-6 | P3 | G05 默认 `verifiedAgainstSource:false`/`checks:0`；`--platform` 未跑 | 未修；G5 前须跑 `verify-platform-contract --platform <rc2 packages>` 并留档；G05 PASS 仅作冻结契约证据（文档已注明） |
| G8-7 | P3 | `matrix-r26.test.ts` 头注仍写 schema 缺口；补 CHECK 负例 | matrix 头注已更新（指向 `schema-hardening.test.ts`）；是否新增矩阵断言以最终树为准 |
| G8-8 | P3 | health legacy feedback 缺联测 | 工作树未见 `health-service.test` 改动；仍为测试缺口（static-only），G5 前补或记录 |
| G8-9 | P3 | `routes.ts` 不校验 `Content-Type: application/json` | 未改；已作为契约事实写进 [commands.md](../commands.md) 与 [errors.md](../errors.md)（`text/plain`+JSON body 仍进 op 分发；非 JSON 才 400 `json-invalid`）；需 DCR 决定是否 415 |
| G8-10 | P3 | `FeedbackService.list()` 只列新事件，legacy 只进 aggregate/quality | 接受“仅文档”方案：文档已注明（[features.md](../features.md#复核与反馈)、[errors.md](../errors.md)） |
| G8-11 | P3 | G07 自保/全量 164s 成本；G06/G07 脚本内嵌局限 | 记录；G07 行超时 360s；本机与测试并行时 173s；不把 G07 当唯一门禁 |
| G8-12 | P3 | rows 真服务接线、无假占位；merge 无 live-parent → `NEEDS_LIVE_SESSION` | 接受；`merge pair` 未接作者端口如实记录 |
| G8-13 | P3 | D12 stats→overview 缺口、`learn/review/propose` NOT_IMPLEMENTED、`migrate.state` shim | 作为 G5 前技术债/waiver 记录；文档 `尚未接通的功能` 已逐项列出；UI 需避免可点假功能（G5） |

`35` §5 的文档要求：`12`/`10` 加 Round 8 条目（由 Lead 统一改，属其他成员）；`docs/` 自身按 G8-4 补齐；`developer/verification.md` 更新（本文件）。`35` 的覆盖声明：review executor/service、curator lifecycle/consolidate、ops maintenance/reachability、tool-events/tool-evidence/confirm 运行时、health legacy feedback、client 渲染/XSS/设置页 configForms/i18n 逐键、build-client 实际加载、`prepare-release`/tarball 安装、G07 逐锚篡改等为**静态+测试/未独立探针**；真实浏览器/宿主未验。

## 5. 尚未验证（明确缺口）

以下项**没有**证据，不得写成“已通过/已发布/真机可用”：

| 类别 | 未验证项 |
|---|---|
| 发布链 | npm registry 发布（需人工批准）、v1.0.0 tag CI、G08–G12 runner、fresh registry profile 安装（旧 home/state 不参与）、tarball 与 registry 字节一致性、旧 19 包 deprecated/冻结 |
| 真实宿主 | 真实 host 启动并加载 1.0 行、Host/Origin/凭据/owner 准入、真实 `connection.fetch` 路由、平台 `skill` 工具与缓存失效、provider `complete:false` 真机行为、`configEditor.entries()` 在真实 bundle/profile/`--patch` 下的根解析（V4 真机）、客户端 transport seat 的宿主注入（`evolutionClientTransport`/`evolutionTransport` 适配器） |
| 桌面/Web 双平面 | 共享 home 并发写、崩溃点、锁残留/PID 复用、Windows 句柄/ACL、`RevisionWatcher` 跨进程 1s 可见性 |
| 界面 | 真实浏览器 DOM/布局/交互、工作台 10 视图、设置页 7 卡 + `configForms` 实写、locale 注册、`forwardRef` 菜单/弹层、8 语切换；当前只有严格 TS、纯逻辑测试、transport 注入测试与构建产物冒烟 |
| 平台模型端口 | 自动复核（native/PTC/inject 投递、`reviewWakeInject`/notice）、AuxModel、live-parent 子代理与 `merge_stage` 作者、PTC sanctioned review 视图、`/evolution learn|review` 注入、`/evolution offload|condense`、`/skill-domain generate`、maintenance handoff 注入、记忆 systemPrompt 注入 |
| 用户确认 | `userQuestions.ask` 真机确认与无人值守路径（`CONFIRM_UNAVAILABLE`）、工作台 `approvalConfirm` |
| 迁移 | 真实 0.69.1 home 样本的 dry-run/commit/rollback 端到端（当前有合成 fixture 与安全用例；真实样本只做过只读盘点）、多场景旧 home 写入型演练、旧 profile 重新配置后真实启动 |
| 数据 | 36 extras 的 row Config schema/消费点完整接线、`history.stats` 旧 usage/feedback 全量聚合、保留/GC 自动执行（当前无用户入口）、自动 curator 定时器 |
| 门禁/环境 | G05 `--platform` 对 live rc.2 的重验；`35` 修复后的 overlay 严格 tsc 重跑；Node 24.22.3 在当前树重跑；默认全量 `run-gates`（含 tests）完整 exit 记录 |

## 6. 已知债与可疑项

| 项 | 现状/影响 | 处置 |
|---|---|---|
| 威胁配置 key 不一致 | 运行时读 `review.analyzers.threat.enabled`/`.maxScanChars`/`.threatExemptLabels`（exemptLabels 有别名回退）；`PARAM_CATALOG` 里旧 `evolution-threat.enabled`/`maxScanChars` 的目标写作 `review.threat.*`，这两个 key 运行时未读取 | 部署写 `review.analyzers.threat.*`（生成 patch 即此形）；是否统一 key 或补别名待 G5/DCR；文档已注明 |
| `memory.maxConsolidationFailures` | 在 `PARAM_CATALOG` 与 E3 设置卡声明，1.0 运行时无读取点 | 设置不改变行为；旧“合并失败重试”语义未实现；G5 前决定接线或标退役 |
| `curator.protectedSkillNames` vs `skills.protectedSkillNames` | 生效源是 `curator.protectedSkillNames`；目录目标为 `skills.protectedSkillNames`（迁移别名，兜底读取） | 用户写 `curator.protectedSkillNames`；统一键名待 DCR |
| `evolution-approval.approvalConfirm` | 由 `ApprovalService.settings()` 读取并供工作台二次确认；命令/路由批准不二次确认；服务层另有操作员守卫（G8-2） | 文档已写明；如需命令也确认，新增通道需 DCR |
| 36 extras | 26 个目标 key 已声明（覆盖 36 个旧 extra 字段），但无完整 row Config schema 与消费者清单；discovery 生成/卡片/裁剪字段大多未接线 | G4/G5 待补；不伪造行为（G8-13 技术债） |
| `history.stats` | 旧 D12 映射到 `overview`；旧 usage/feedback 全量聚合字段未含 | DCR-G3-4/`35` G8-13 记录；G4/G5 评估是否补 op |
| `skill-health` 行 | 出厂 `disabled:true`；`/evolution skills health`/`skillHealth.rows` 走运行时 `HealthService` 兜底 | 不把该行当必需；启用行才会挂独立服务/workbench health 入口 |
| 预算紧余量 | migrate 2,492/2,500（余 8）、maxSpec 986/1,000（余 14）、shared 1,198/1,250（余 52）、maxFile 580/600（余 20） | 改动前先跑 G01；优先拆分；migrate 已签字不再改 |
| engines | 声明 `^24.22.3 \|\| >=26.4.0`；当前 Web 宿主 26.4.0 不满足 | DCR-8/G5 发布前对齐或换 Node |
| 复核覆盖 | G1b-19 服务未独立探针；G2-4c/G2-5/G4-2 P3；`35` §6 列出的静态+测试项（review executor/curator/ops/tool-events/confirm/health legacy/UI 运行期等）；G8-6/G8-8/G8-9/G8-10 未关闭 | 以 `35` 与后续复验为准；G5 前补定向探针/真机或列 waiver |
| 构建独立留档 | G4-1：overlay build/prepare-release 已实跑但 `35` 未独立复跑；`35` 修复后未重跑 overlay tsc | 提交/G5 前补独立留档与重跑 |
| `35` 修复未提交 | G8-1/G8-2/G8-3/G8-5/G8-7 等改动在工作树，未提交、未独立复验；`docs/` 新增未跟踪 | 收尾：`git add`、提交、独立复验、回写 `35` 后续/`12` |

## 7. 证据位置

- 仓库内可复算：`packages/scripts/gates.json`、`packages/scripts/README.md`、`packages/evolution/tests/**`、`packages/scripts/gen-registry.json`、`packages/scripts/expiry-registry.json`；命令 `node packages/scripts/verify-budget.mjs --json`、`node packages/scripts/run-gates.mjs --skip-tests`、`node --test "packages/evolution/tests/**/*.test.ts"`。
- 本轮输出（lab）：`<lab>/evolution-1.0/docs-one/{budget-final.json,gates-final.json}`；`budget*.json` 中间快照为编写过程留档（不入仓库）。
- 前序轮次 lab 证据（不在主树）：`<lab>/evolution-1.0/gates2/`（G01/G02 正负例 53 项、`notes.md`、`current-evidence.json`）、`<lab>/evolution-1.0/g5-gates/`（G05–G07 正负例、`--platform`、`notes.md`）、`<lab>/evolution-1.0/g4-build/`（overlay 构建、prepare-release、tarball 安装）、`<lab>/evolution-1.0/build-env2/`（rc.2 overlay、tsc/测试日志）。
- Round 8 复核证据：`35` 的 `out/p20-r8.log`、`out/p21-r8-routes.log`、`out/g6-*.json`、`out/g5-export-tamper.json`、`out/g7-selftest.json`、`out/g8-verify-*.json`、`out/g8-budget-now.json`、`out/run-gates-r8-skiptests.json`、`out/tsc-r8-force.log`、`out/node-test-{26,24}-r8.log`；快照 `review-g1a/src-r8`、副本 `review-g1a/gate-g6`、探针 `probes/p20-r8.mts`、`p21-r8-routes.mts`。
- 审计/设计文档：`10`（目标架构与 DCR）、`12`（工作台与发布门槛）、`13`/`14`/`15`（C1/C2/C3 inventory）、`17`（oracle/golden）、`18`（门禁骨架）、`19`/`29`（构建/overlay）、`28`/`31`（G1b 设计/DCR 与未接线清单）、`34`（Round 7 复核）、`35`（Round 8 复核）。

## 8. 本轮运行记录

命令与结果（2026-12-16，HEAD `636e04f3d` + 工作树 `35` 修复，Node 26.4.0，`<repo>`）：

| 命令 | 结果 |
|---|---|
| `node --test "packages/evolution/tests/**/*.test.ts"` | exit 0；`tests 506 / pass 506 / fail 0`；71 specs；约 181s（与门禁并行） |
| `node packages/scripts/verify-budget.mjs --json` | exit 0；docs 12 文件 / 2,045 行（present）；0 violations、0 pending、0 cannotDecide |
| `node packages/scripts/run-gates.mjs --only G01` | G01 PASS（2.4s）；steps SKIPPED；overall PASS；exit 0（在树稳定前一次运行；最终 `--skip-tests` 中 G01 亦 PASS 5.1s） |
| `node packages/scripts/run-gates.mjs --skip-tests --json --json-out <lab>/gates-final.json` | G01–G07 PASS（G07 173.2s，与测试并行）、G08–G12 PENDING；tests SKIPPED、doc-links PASS（12 文档/68 链接；随后等价复核 72 链接/0 断链）；implemented 7/7；verdict `incomplete`；exit 2 |

说明：`35` 修复后未重跑 overlay 严格 `tsc -b`、未重跑 Node 24.22.3、未跑 G05 `--platform`、未跑默认全量 `run-gates`（含 tests）；这些已列在 §5/§6，发布前必须补齐。G07 在本机与测试并行时 173s，`35` 独立复核 full 164s、Round 8 记录过的单跑约 58–96s；行超时 360s 足够。

## 9. 结论（当前口径）

- 当前树：**506/506 测试通过（本轮 Node 26.4.0，71 specs）**；预算 G01 PASS（0 violation、0 pending；docs 12 文件/2,045 行）；`run-gates --skip-tests`：G01–G07 PASS + doc-links PASS，G08–G12 PENDING → verdict `incomplete`、exit 2；1.0 未发布。
- 复核：`34`（Round 7）P0=0/P1=0；`35`（Round 8）P0=0/P1=0、P2=5、P3=8，可继续 G5；G8-1/G8-2/G8-3/G8-5/G8-7 在工作树有修复（未提交、未独立复验），G8-4 由本轮 docs 补齐解除，G8-6/G8-8/G8-9/G8-10 未关闭，G8-11/G8-12/G8-13 接受/记录。
- 可对外说“已实现/已测”的：写链与内核不变量、领域规则、迁移器、工具/命令/路由契约与 parity、门禁 G01–G07、回归测试、构建与本地 tarball 行合成。
- 不可说“已发布/全绿/真机通过”的：registry 安装、真实宿主与界面、真机迁移演练、自动后台流程、Aux/PTC/live-parent、双平面并发、`--platform` 平台契约重验。发布前必须补齐 §5 与 §6，并完成 `35` 的提交与独立复验。
