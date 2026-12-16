# 当前验收台账

本文是 1.0 源码树的当前验收快照：**npm 当前发布版为 0.70.1（2026-12-16 发布）** —— 0.70.0 首次发布（measured `07e4d4c7a`；tag `v0.70.0`），0.70.1 修复发布后真机 QA 发现的缺陷（D1/P1、D2/D3、QA-01..05/07/08/09）+ npm 元数据/README，**经 GitHub Actions `release.yml` + `npm-publish` environment（OIDC/provenance）发布**（run `49729886929`；三包 `latest=0.70.1`；见 §16）；当前 measured `74f06bf6`、tag `v0.70.1`→`ca0f7adbf`（已 push）、fresh registry r17 验收 PASS、**G01–G12 全绿 12/12**（`r17/gates-full.json`）；证据以 §16 与 `evidence/review-receipt.json` 为准。历史各轮快照见 §8–§15（§9/§10/§11 为早期规划期记录；§12–§13 为 0.70.0 版本准备；§14 为 0.70.0 发布记录；§15 为 0.70.1 修复与本地回归；§16 为 0.70.1 CI 发布记录）；桌面端按用户 2026-11-18 口径 waived（DCR-G6-1），模型工具直调在 1.0.0 build 验证（0.70.x 仅版本常量差异），merge authoring/curator 破坏性写留首模型会话。

口径：

- “本轮实测”= 在 1.0 当前树（`<repo>`）、当前 Node 上重新运行并留了输出；其余数字注明来自哪一轮验收记录或审计报告。
- 审计/设计文档（`10`、`12`、`13`、`14`、`15`、`17`、`18`、`19`、`28`、`29`、`31`、`34`、`35`）与 lab 证据不在 1.0 主树；本文只给编号与 lab 相对位置，不复制长表。
- 机器可复算的数字以 `node packages/scripts/verify-budget.mjs --json` 为准；本文数字与当前源码同快照。
- 并发提醒：`35` 修复仍在工作树中（未提交/待独立复验），后续提交或再改动可能使预算/测试数字微调；以最后一次 `verify-budget --json`、`run-gates`、`node --test` 为准。

## 1. 测试与类型

| 项 | 结果 | 来源 |
|---|---|---|
| 全量测试（Node 26.4.0，当前 Web 宿主版本，含 `35` 修复的当前树） | **518/518 pass**，0 fail；约 181s（与门禁并行时） | 本轮实测（`node --test "packages/evolution/tests/**/*.test.ts"`） |
| 全量测试（Node 24.22.3，当前树） | **518/518 pass**，0 fail；约 170.7s | `37` 独立复核（Node24 170.7s；`35` 基线 497/497） |
| 测试规模 | 73 specs、518 声明的测试、22,032 非空行、最大 spec 986 行 | `verify-budget --json`（当前树） |
| 测试目录 | `tests/{client,curator,domain,kernel,merge,migrate,ops,platform,review,rows}` | 目录清单 |
| overlay 严格 `tsc -b --force` | exit 0、0 错误、约 48–54s（当前树，`37` 独立 54.3s） | `37` §1；Round 9/10 已重跑 |
| 构建 | `build-lib`（gen → tsc 3 项目 → tsdown → client）、`lib/client.js` 包络冒烟通过（Round 7/8 记录） | lab `g4-build`；`35` 未独立重跑 `prepare-release`/tarball |
| 发布 tarball | `prepare-release --scope @lmzhen --version 0.70.0` 审计 0 违例；隔离 profile 安装后 `--dump-config` 合成 all 12 行 / host 8 行（Round 7/8 记录） | lab `g4-build`；**非**真实宿主/registry；`35` 列为覆盖缺口 |

说明：`engines.node` 已按 DCR-BUILD-10 对齐为 `^24.22.3 || >=26.4.0`；桌面 24.22.3 与当前 Web 宿主 26.4.0 均在范围内（真机仍按 G5 验证）。

## 2. 预算（G01，`verify-budget --json`）

当前树（含 `35` 修复）实测：

| 项 | 实际 | 上限 | 余量 | 状态 |
|---|---:|---:|---:|---|
| kernel | 3,889 | 4,000 | 111 | ok |
| shared | 1,198 | 1,250 | 52 | ok |
| domain | 21,800 | 30,000 | 8,204 | ok |
| platform | 3,424 | 4,000 | 803 | ok |
| rows | 1,211 | 1,500 | 296 | ok |
| client | 6,911 | 7,500 | 667 | ok |
| migrate | 2,492 | 2,500 | **8** | ok |
| root（`index.ts`/`runtime.ts`） | 22 | — | — | info |
| runtime（kernel+platform+domain+rows+shared+root） | 31,306 | 43,000 | 11,694 | ok |
| 手写总计 / 文件 | 40,947 / 188 | 50,000 / 380 | 9,369 / 192 | ok |
| 单文件最大 | 580 | 600 | 20 | ok |
| 函数（≥80 行 / ≥200 行） | 17 / 0 | ≤30 / 0 | — | ok |
| 最长函数 / apply 类 | 131（apply 行） | ≤100 一般 / ≤200 apply、rows | — | ok |
| 测试行/文件/最大 spec | 22,032 / 73 specs / 986 | 55,000 / 450 / 1,000 | — | ok |
| generated | 26 文件 / 290 行 / 最大 82 行 | 30 / 3,000 / 1,000 | — | ok |
| scripts | 26 文件 / 7,260 行 | 30 / 8,000 | — | ok |
| gates | 12 行 | 12 | 0 | ok |
| docs | 13 文件 / 2,144 行 | 80 / 10,000 | 7,955 | `docs.status=present`，无 violation（以本次输出为准） |
| packages | 3 | 3 | 0 | ok |
| violations / cannotDecide / pending | 0 / 0 / 无 | — | — | exit 0 |

相对 `35` 复核的 `636e04f3d` 数字：domain 21,727→21,800、client 6,639→6,911、maxFile 599→580、tests 497→518 声明、tests 行 21,034→22,032、scripts 5,754→7,260、total 40,368→40,947；kernel/shared/platform/rows/migrate 不变。`35` 的 G8-5 余量告警部分缓解：maxFile 从 1 行余量到 20 行（`curator` 拆 `scan.ts` + client 拆 `transport.ts`），maxSpec 986/1,000（余 14）；**仍紧**：migrate 2,492/2,500（余 8）、maxSpec（余 14）、shared（余 52）。

预算裁决：`DCR-G4-1`（shared 1,000→1,250）、`DCR-G4-3`（platform 2,500→4,000）、`DCR-G4-4`（rows 1,200→1,500）由 `35` 接受（条件：余量告警）；总预算 50,000 不变、1.0 零 waiver。`35` 复核后没有新增预算 DCR；`verify-budget` 常量仍是唯一权威。

## 3. 门禁（G01–G12）

`packages/scripts/gates.json` 为唯一登记。Round 9 实测：`run-gates --only G01..G07` **7/7 PASS**；`run-gates --skip-tests` → G01–G07 PASS + doc-links PASS + G08–G12 **CANNOT-DECIDE**（implemented，缺 release 输入）→ verdict `incomplete`，exit 2；`run-gates --only G08..G12` 无参 → 5×CANNOT-DECIDE，exit 2（`--allow-pending` 仍 exit 2）。

| 行 | 状态 | 本轮实测/证据 |
|---|---|---|
| G01 `verify-budget` | implemented | PASS（5.1s；`--only G01` 2.4s）：0 violation、0 pending section；docs present；数字见 §2 |
| G02 `verify-structure` | implemented | PASS（2.2s）：递归依赖矩阵/边界/导出/行计划 0 violation |
| G03 `verify-generated` | implemented | PASS（0.5s）：24 locale + 2 patch；freshness/`gen --check` |
| G04 `verify-expiry` | implemented | PASS（0.4s）：0.70.0 零 waiver；migrator sunset 0.72.0；legacy 窗口 0.71.0；PTC 例外 0.72.0 |
| G05 `verify-platform-contract` | implemented | PASS（1.1s）：manifest/行/patch/client/exports/engines/cohort 与冻结 rc.2 anchors；**默认 `verifiedAgainstSource:false`、6 项 deferred**；`--platform <rc2 packages>` 的 live 重验未跑（G8-6） |
| G06 `verify-parity` | implemented | PASS（1.0s）：360 项 = 337 implemented + 7 equivalent + 16 deleted + 0 pending + 0 violations；冻结 `EXPECTED_REQUIREMENTS=360` + id 摘要（G8-1 修复后，删需求会触发 `PARITY_REGISTRY_DRIFT` exit 1） |
| G07 `verify-mutations` | implemented | PASS（173.2s；与全量测试并行时；`35` 独立复核 full 164s、`--self-test` exit 0）：29 锚 = 19 行为 + 10 门禁；`--self-test` 证明坏锚/空操作失败 |
| G08 `verify-release-artifacts` | implemented（发布阶段） | 当前无 tag CI 产物 → exit 2 CANNOT-DECIDE；对 d648 旧 dist（pre-DCR）→ FAIL 3（行/exports 不再匹配）；lab rehearsal 正/负例 14 项通过；真实 post-DCR dist 待 tag/release |
| G09 `verify-published` | implemented（发布阶段） | 未发布 → exit 2 CANNOT-DECIDE；本地 registry/fresh fixture 正/负例 10 项通过 |
| G10 `verify-tag-evidence` | implemented（发布阶段） | 无 tag/receipt → exit 2；git fixture 正/负例 12 项通过 |
| G11 `verify-release-evidence` | implemented（发布阶段） | 无 evidence/dist 绑定 → exit 2；schema v2 fixture 正/负例 6 项通过 |
| G12 `verify-review` | implemented（发布阶段） | 无 receipt → exit 2；md 报告输入 → exit 3（绝不 PASS）；fixture 正/负例 7 项通过 |

步骤：`tests`（`--skip-tests` 时 SKIPPED；本轮单独跑 518/518）；`doc-links` PASS（`gates-final` 记录 12 文档、68 相对链接、0 断链；之后文档再编辑，按同一规则等价复核为 72 链接/0 断链）。`--skip-tests` 汇总：implemented 7/7 PASS、pending 5、fail 0、cannot-decide 0、contract 0、stepsPass 1、stepsSkipped 1；verdict `incomplete`，exit 2。全量 `run-gates`（含 tests 步骤）的预期同样是 exit 2 且**仅**因 G08–G12 PENDING；若出现 FAIL/CANNOT-DECIDE 或 exit 1/3，是回归。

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
| G8-5 | P2 | 预算余量（maxFile 599/600 等） | 部分缓解：`curator` 拆 `scan.ts`、client 拆 `transport.ts` → maxFile 580/600、client 6,911/7,500、domain 21,800/30,000、total 40,947/50,000、maxSpec 986/1,000、scripts 7,222/8,000；仍紧：migrate 2,492/2,500（余 8）、maxSpec（余 14）、shared（余 52）；migrate 已签字不再改 |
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
| 发布链 | npm registry 发布（需人工批准）、v0.70.0 tag CI、G08–G12 runner、fresh registry profile 安装（旧 home/state 不参与）、tarball 与 registry 字节一致性、旧 19 包 deprecated/冻结 |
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
| `node --test "packages/evolution/tests/**/*.test.ts"` | exit 0；`tests 506 / pass 506 / fail 0`；73 specs；约 181s（与门禁并行） |
| `node packages/scripts/verify-budget.mjs --json` | exit 0；docs 12 文件 / 2,062 行（present）；0 violations、0 pending、0 cannotDecide |
| `node packages/scripts/run-gates.mjs --only G01` | G01 PASS（2.4s）；steps SKIPPED；overall PASS；exit 0（在树稳定前一次运行；最终 `--skip-tests` 中 G01 亦 PASS 5.1s） |
| `node packages/scripts/run-gates.mjs --skip-tests --json --json-out <lab>/gates-final.json` | G01–G07 PASS（G07 173.2s，与测试并行）、G08–G12 PENDING；tests SKIPPED、doc-links PASS（12 文档/68 链接；随后等价复核 72 链接/0 断链）；implemented 7/7；verdict `incomplete`；exit 2 |

说明：`35` 修复后未重跑 overlay 严格 `tsc -b`、未重跑 Node 24.22.3、未跑 G05 `--platform`、未跑默认全量 `run-gates`（含 tests）；这些已列在 §5/§6，发布前必须补齐。G07 在本机与测试并行时 173s，`35` 独立复核 full 164s、Round 8 记录过的单跑约 58–96s；行超时 360s 足够。

## 9. 结论（当前口径）

- 当前树：**518/518 测试通过（本轮 Node 26.4.0，73 specs）**；预算 G01 PASS（0 violation、0 pending；docs 13 文件/2,144 行）；`run-gates --skip-tests`：G01–G07 PASS + doc-links PASS，G08–G12 CANNOT-DECIDE → verdict `incomplete`、exit 2；1.0 未发布。
- 复核：`34`（Round 7）P0=0/P1=0；`35`（Round 8）P0=0/P1=0、P2=5、P3=8，可继续 G5；G8-1/G8-2/G8-3/G8-5/G8-7 在工作树有修复（未提交、未独立复验），G8-4 由本轮 docs 补齐解除，G8-6/G8-8/G8-9/G8-10 未关闭，G8-11/G8-12/G8-13 接受/记录。
- 可对外说“已实现/已测”的：写链与内核不变量、领域规则、迁移器、工具/命令/路由契约与 parity、门禁 G01–G07、回归测试、构建与本地 tarball 行合成。
- 不可说“已发布/全绿/真机通过”的：registry 安装、真实宿主与界面、真机迁移演练、自动后台流程、Aux/PTC/live-parent、双平面并发、`--platform` 平台契约重验。发布前必须补齐 §5 与 §6，并完成 `35` 的提交与独立复验。

## 9. Round 9（G5 真机验收 + G08–G12；`afb91e868`）

**结论：G5 隔离真机验收 PASS（唯一 NOT-RUN：`maintenance_probe`/`skill_manage`/`memory` 模型工具直调、`curator.run`/`merge scan|pair|decision` 真写，因无模型 key/合并模型根/会话；已有间接核与单测）。未发布；G08–G12 待 G6 输入。**

- **真实宿主（g5-realhost，隔离 `D:\dsh\_lab\evolution-1.0\g5-realhost`，3097/3098，Edge headless CDP；未动 3080/64078/真实 home）**：`afb91e868` overlay 构建 exit 0（audit 0）：runtime tgz 930,480 B（sha `8315bf3a…397ff0`）、all 2,745 B（`18c4a5aa…5b78`）、host 2,686 B（`00b2ca4c…b063`）；client.js 663,676 B（安装/tarball 663,661 B）；deps `@deepseek-ai/schemastery ^3.20.0`（fresh 安装自动装入）；all patch 12（1 bare）/host 8（0 bare）；exports 含 `./rows/evolution-approval`、无 `./rows/approval`。
- **安装/启动**：fresh home-all/home-host rc.2 CLI init/add/dump=0/0/0；12/8 行；启动日志两形态仅 token 行，**无** `entry did not activate`/`permission pending`；dump 唯一 `approval`(base)+`evolution-approval`(family)。
- **命令/路由**：29 声明、doctor/--json、params 99/7 组、pending、typed 错误（unknown-subcommand/flag/missing-value/UNKNOWN_GROUP/NOT_SUPPORTED/NOT_IMPLEMENTED/SKILL_NOT_FOUND/UNDO_UNAVAILABLE/SESSION_REQUIRED）；20 query+18 command 分派；400/401/404（平台 plain）/413（`PAYLOAD_TOO_LARGE{limit:65536}`，curl 实测）/UNKNOWN_OP/`text/plain` 受理/legacy 404；`/evolution approve` 缺 id 实测 `unknown-subcommand`（docs 已改）。
- **数据/迁移**：home.db 11 应用表（schema_version 1）、doctor↔diagnostics 一致；最小 0.69.1 fixture 真实 CLI 8 步 exit 0：dry-run→commit（16 checks、backup 12 files/533 B）→verify→rollback（restored 3/removed 6）→re-commit→verify→`already-migrated`→purge-legacy；限制：fresh npm profile 直接跑 installed `migrate` 缺平台 peer（`@deepseek-ai/dsh-error`，`autoInstallPeers:false`；补 cordis/dsh-error junction 或 overlay 可跑），`rollback` 需 `--dsh-home`/`DSH_HOME`（否则 fail-closed `PLAN_INVALID`）；fixture 不含 store-v2/merge/approval 旧态（G2 单测覆盖）。
- **设置/configForms（DCR-G5-2）**：`settings/describe` 39 ns，家族 **7/7**（`evolution-approval/merge/skill-authoring/curator/maintenance/review/memory`），声明 **44 volatile 字段**（3/3/10/12/1/8/7；`curator.healthSoftBodyChars` 无默认，现值 43）；`settings/mutate memory.memoryChars=1800` → `params.view` `{value:1800,source:'row',tier:E3,applies:'live'}`、`memory.view.limit` 2200→1800、profile patch 落盘；重置 2200 生效。
- **审批真写**：`settings/mutate evolution-approval.enabled=true`（rev1）→ `/graph edit` 待批 `prop_…` → pending 行/preview diff → reject 正文不变 → 再 edit → approve applied tx `tx_…` 正文 v16 → 开启态 undo 落 pending，approve 报 `PROPOSAL_STALE{reason:'restore-already-current'}` 并清队列 → 关闭后直写+undo 恢复；pin/unpin、graph edit/history/mutations、undo --to v2、graph delete(archive)、skill restore、skills health 全过。
- **UI**：10/10 视图 PASS（总览/技能/记忆/复核/审批/合并/整理/维护/健康/诊断与参数；**整理不再 React #310**，consoleErrors=0，无 `TRANSPORT_UNAVAILABLE`）；设置页 7 卡+诊断=8 card、44 字段、unavailable=false、真实输入控件；8 语 zh/en/ja/es/fr/de/ru/pt entry+标题+副标题+10 导航 mismatches=none；1440/1024/390 截图 18 张（`shots/final/`）；served web `__DSH_TRANSPORT__` absent → 同源 fetch+cookie，seat `evolutionClientTransport` 生效。
- **host 形态（3098）**：8 行/29 声明/doctor 8 服务（skill-authoring/search/health absent）；无工作台 UI（`hasWorkbench=false`）；settings 6 ns/34 字段（无 skill-authoring）。
- **维护**：`maintain --timeout`、status/report/handoff/--facts 全过（report 含 13 信号/3 可达性/健康行）；`maintenance_probe` 工具直调 NOT-RUN。
- **本轮修复的真实缺陷**：P1 `approval` 行 id 与平台 base 冲突 → **DCR-G5-1**（`ff0239776`：行/键/模块 `evolution-approval`；12/8/99/44 不变；parity 冻结 ids sha 更新）；P1 configForms 无家族行 → **DCR-G5-2**（`2e69e9ceb`+`fe7468b5d`：7 行 `Config` schema，44 E3 volatile，`platform/config-schema.ts`，`@deepseek-ai/schemastery` 依赖）；P0 整理 React #310（`e094ecf8d` hooks 提前）；P2 空 suppressed 幽灵 `names` 行（`afb91e868`）；G4-5 client 注入 seat（`82ee3f108`）；G8-14 memory threat alias；G05 行名/transport 白名单（`d95cf67fb`）。
- **G08–G12**：5 个 runner 实现（`_lib/release-common` 181 + release-artifacts 314 / published 250 / tag-evidence 163 / release-evidence 280（Round 10 DCR-G6-1）/ review 112；scripts 26/7,260）；`gates.json` G08–G12 `implemented`；统一 0 pass/1 violation/2 cannot-decide/3 contract；`run-gates` 增加 `--dist/--evidence/--receipt/--tag-receipt/--readings/--tag/--repo/--registry-url|--registry-dir/--fresh-evidence/--version/--authors` 与 env；lab **52/52** fixtures 通过（rehearsal 标注；pre-release 永不 PASS；G12 传 md → exit 3）；pre-release 无参 → exit 2；对 d648 旧 dist（pre-DCR）G08 正确 FAIL 3；真实 post-DCR dist/tag/registry/fresh/receipt/evidence 待 G6。
- **测试/门禁**：双 Node **518/518**（73 specs；Node26 约 108–170s/Node24 114–178s；22,032 行；maxSpec 986）；overlay 严格 `tsc -b --force` **exit 0**；G01–G07 **7/7 PASS**（G07 29/29）；`verify-budget` exit 0：kernel 3,889/shared 1,198/domain 21,800/platform 3,424/rows 1,211/client 6,911/migrate 2,492/root 22/total **40,947/190**；maxFile 580；tests 22,032；generated 26/290；scripts 26/7,222；docs 12/2,062；`verify-structure`/`generated`/`platform-contract`/`parity`（337/7/16/0/0）0 违规。
- **仍待/G5 前**：独立复核（G5 终树 + 35 §Round 9；`36`）；G11 release-evidence 组装、G09 registry 发布、G10 tag、G12 review receipt（均 G6，用户批准后）；`maintenance_probe`/模型工具直调真机、`curator.run`/`merge scan|pair|decision`（需模型 key/合并模型根/会话）；设置卡片 8 语仅 zh 断言；8 语仅 entry/title/subtitle/10 导航；真实桌面宿主（desktop）未验（用户口径 Web 为主，桌面不要求迁移/重启验收）；G5 全量验收/删旧归档/最终文档同步；G6 发布（最后一步，需批准）。

## 10. Round 10（G5 收尾 / R9-1 修复 / G6 准备；`ec262235a`+docs）

**未发布；G6 发布步骤待用户批准。**

- **R9-1 [P2] 已关闭**：`@lmzhen/dsh-evolution` dependencies 增 `@deepseek-ai/dsh-error: workspace:^`（打包 `0.3.0-rc.2`）；`@deepseek-ai/dsh-atomic-write` 运行时导入的 `dsh-error` 在 fresh npm profile 自动安装（`autoInstallPeers:false` 下不再缺 peer）。实测（`D:\dsh\_lab\evolution-1.0\r10`）：新 dist（runtime **930,484 B**，+4 B；all 2,745/host 2,686）fresh all/host 安装 0/0/0（12/8 行）；`node_modules/@deepseek-ai/` 自动含 `dsh-error`、`schemastery`、`cosmokit`、`dsh-atomic-write`；**installed `lib/migrate.js` 直接运行无需 junction**：`--help`、最小旧 home `home --dsh-home … --dry-run`（skills=1/paths=3）→ `--commit`（skills=1/events=1/home.db）→ `verify`（materialized/legacy PASS）均 exit 0。docs/migration 已改为已解决口径。
- **G05 live 留档**：`verify-platform-contract --platform D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.2\new\exact-rc2\packages` → exit 0，`verifiedAgainstSource:true`，`checks:9`（atomic-write/app-boot/client-modules/skill/4 client pkgs/api-session-controller 均 0.3.0-rc.2）；默认冻结契约不变。
- **旧 0.69.1 冻结核对**：`D:\dsh\dsh-evolution-mirror` HEAD `9801ee2de`（`docs(0.69.1): release record, tag CI, registry-fresh and desktop acceptance`）；`git status` 仅未跟踪审计目录（无 tracked 改动）；1.0 主树 `packages/` 仅 `evolution`、`evolution-all`、`evolution-host`、`scripts`（旧 19 包/旧名 0 个）。
- **DCR-G6-1**：G11 `realMachine.desktop` 按用户 2026-11-18 验收口径接受显式 `{result:'waived', reason, scope:'user-2026-11-18-web-only'}`（`reason` 非空且 `scope`/`reason` 指向 Web-only；缺/不符 → `REAL_MACHINE_WAIVER` FAIL）；Web 仍强制 `pass`+Node 版本+artifacts+engines；desktop `fail`/缺失仍 FAIL（不伪造 pass）；g8-gates 已改 runner（280 行）+ README + 5 个新 G11 fixtures；lab **57/57**（G11 11/11）；`release-runbook.md` 记录。
- **G6 准备**：scripts 26/7,260（+38）；docs 13/2,144；total 40,947/190 不变；新增 [release-runbook.md](release-runbook.md)（测量 commit→dist→G08→tag/G10→publish/G09→G11 schema v2 字段→G12 receipt→全量 run-gates→发布后验收；含 R9-2 waiver 与已知限制）；G12 pre-release receipt 保留（`g5-realhost/review-receipt.json`）。
- **仍待**：G09 registry 发布、G10 真实 tag/receipt/readings、G11 真实 evidence、G12 发布后复核更新、全量 12/12 绿灯、用户批准；**未发布/未打 tag**。

## 11. 历史快照（Round 10–11，版本 1.0.0 规划期）：本地 tag 旧证据（已由 Round 12 `v0.70.0` 取代，勿作当前 tag 证据）

- 用户决定：**只打 tag、不 publish**（发布留待下一轮明确批准）。已执行：
  - `measuredCommit` = `e1e4c254ef7f7c2ab0b514231359d98f1c86684f`；measured tree = `f5e1183d7af5d3bf0a8720271873e589e79a0688`。
  - evidence commit `d0d5916fe48faa51eed2484496de1df34eda65a6`：仅新增 `evidence/review-receipt.json`（独立复核 g1a-review、12 items、7 轴、tree=f5e1183d、commit=e1e4c254e、tag=v0.70.0、pre-release）与 `evidence/host-readings.json`（G5 afb 读数 + r10 fresh install/installed-migrate；明确 R10-6/R9-2 限制）。
  - annotated tag `v0.70.0` → `d0d5916fe`（local only，**未 push、未发布、未改 registry**）；`git diff --name-only e1e4c254e..v0.70.0^{commit}` 仅上述 2 个 evidence 文件。
  - 门禁（`run-gates --root . --typescript rc2-ts --skip-tests --dist <e1e4 dist> --tag v0.70.0 --repo . --tag-receipt evidence/review-receipt.json --receipt evidence/review-receipt.json --readings evidence/host-readings.json --version 0.70.0`）：**G01–G08 PASS、G10 PASS、G12 PASS、doc-links PASS（13 docs/77 links/0 broken）**；**G09/G11 CANNOT-DECIDE**（未 publish，无 registry/fresh-release evidence）→ verdict `INCOMPLETE`、exit 2；`--allow-pending` 不放宽 cannot-decide。G08 用最终 dist（runtime 930,484 B `649c8aee…`/all 2,745/host 2,686）PASS；G10 PASS（tag→`d0d5916fe`、measured `e1e4c254e`、evidence-only diff 2 files）；G12 PASS（reviewer=g1a-review、axes 7/7、items 12）。
  - 发布前仍待（下一轮，需用户批准）：push tag / npm publish 3 包（publish-order）→ fresh registry all/host 安装 + boot/Web 真机读数（R10-6 必做）+ installed migrate + fresh-evidence → G09 → `release-evidence.json`（schema v2；web pass；desktop waived `{result:'waived',reason,scope:'user-2026-11-18-web-only'}`；review=g1a-review）→ G11 → G12 release 轴更新 → 全量 `run-gates` 12/12 PASS → 发布后验收。**0.70.0 未发布**。

## 12. Round 11：G5 模型工具真机（P1 修复）+ R10-6 关闭 + 最终 dist

**发现的真实 P1（g5-mockmodel，mock provider 驱动真实宿主）**：`skill_manage`/`memory`/`skill_search` 的输出 schema 使用属性级 `required: true`，被 rc.2 `assertSupportedJsonSchema` 拒绝 → `tools.register` 抛错且被 `scope.effect` 吞掉，工具**静默不在工具目录**（真实宿主仅 34 工具，缺这 3 个；G5 未覆盖模型工具故漏过）。

- **修复 `e64d21f0d`**：3 个输出 schema 改对象级 `required:[...]`（`skill-authoring` `['ok','message','skills']`、`memory` `['ok','message','entries','chars','limit']`、`skill-search` 含 `results.items` 嵌套对象级 `required:['name','description']` + 顶层 `['results','truncated']`）；新增 `tests/rows/tool-schemas.test.ts`（平台等价 walker 校验真实 factory schema + 源码扫描 `required: true`）；G05 新增静态守卫 `TOOL_SCHEMA_REQUIRED`（`rows/*.ts`+`stage-tool.ts`）；`maintenance_probe`/`merge_stage` 原本合法未改。
- **根因补强 `816790d2d`**：`rows/row-kit.ts` 新增 `registerToolSafely`（直接 `tools.register`，失败记 `tool.register-failed` diagnostics，不再被 effect 吞掉）；5 个工具 row 使用；新增测试；G05/structure/budget 0。
- **真机复验（最终 dist `930,988 B` `03b1a00c…`，fresh `r11b`）**：boot 仅 token 行/无 warning；工具目录 **34→37**（`memory`/`skill_manage`/`skill_search`/`maintenance_probe`/`merge_stage` 均在）；`skill_manage create`（物化 191 B、skills.detail rev/v1/tx/event、usage.bump）、`memory add`（`mock model probe fact`、MEMORY.md、memory.view chars21/tokens7/limit2200、event/tx）、`maintenance_probe`（body=191 与物化/--facts 一致）、`skill_search`（真实命中）全部 PASS；`g5-mockmodel/recheck-final`。`curator.run` 确定性运行、`merge doctor/scan/candidates/pair` 真实返回（`NEEDS_LIVE_SESSION`）已在 recheck 前验；**仍留 first-model-run**：curator 破坏性写、merge decision/authoring 真写；`/evolution review|learn` NOT_IMPLEMENTED。
- **R10-6 关闭**：`r10/final-dist-report.md` 在最终 dist（`930,484 B` ec262）重做 boot/设置 7ns·44/UI 10/10/审批真写/维护/curator run 全 PASS（25 截图、api 证据、`host-readings-final.json`）；`r11b` 上最终 dist boot 再次仅 token 行。**fresh registry 安装后仍须重做 Web 读数**（G6）。
- **dist/预算**：最终 dist runtime **930,988 B** `03b1a00c28905aa81e7325e04d73b4fce97c0faa730f3ca2f24fbe37299fa421`、all 2,745、host 2,686；`r11b` fresh all/host 12/8 行、`@deepseek-ai/` 自动含 dsh-error/schemastery；tests **74 specs / 22,132 行**（+3 tool-schema tests；全量计数以最终门禁为准）；budget 0：total 40,957/190、rows 1,221/1,500、scripts 26/7,271、docs 13/2,159、maxFile 580；G05/structure 0。
- **R11 delta 复核（38；P0=0/P1=0/P2=1/P3=6）**：R11-1（`tool-schemas.test.ts` 用 `process.cwd()` 在 overlay 布局 ENOENT）已修：改 `fileURLToPath(new URL('../../src', import.meta.url))`，flat/overlay 均 3/3；R11-2 G05 守卫/扫描正则收紧为 `['"]?required['"]?\s*:\s*(?:true|!0)`（覆盖带引号/`!0`；注释不误报）；R11-3 `maintenance_probe` schema 由复核者真实 rc.2 `assertSupportedJsonSchema` 5/5 独立验证 + 真机 37 工具覆盖（测试 walker 覆盖 4 个工厂 + 源码扫描；不导出内部 schema 常量以保持已验证 dist 字节 `03b1a00c`）；R11-4 docs=13/2,159 已对齐；R11-5/6/7 记录。复核独立实测：扁平 521/521（Node26 101s）、overlay 521/521、overlay tsc 0、G01–G07 7/7、G08 PASS、G05 live 9 checks、receipt tree 更新；`38-round11-model-tools-p1-review.md`。\n- **measured/tag/evidence**：Round 11 收尾以最终 docs 为准重新冻结 measured（含 P1+helper+R11 修复+docs）、更新 receipt tree、evidence commit 重绑 dist sha 并重打本地 tag（见 §13/台账）；**未 push、未 publish**；版本仍 0.70.0（用户询问 major 理由，待确认保留或改号）。

## 13. Round 12：版本号改为 0.70.0（DCR-BUILD-11）

- 用户 2026-12-16 决定：架构代称仍为 **1.0**，npm 包/tag 的首个发布版本改为 **0.70.0**（原 1.0.0）；旧 0.69.1 线冻结。理由：留在 0.x 线内发布（0.69.1 → 0.70.0），同时保留 1.0 重写/迁移的全部语义；0.x 的 minor 在 semver 允许破坏性变更，迁移器/三包/新 home.db 等破坏点不变。
- 同步改动：4 个 `package.json` version；`client/views/settings.ts FAMILY_VERSION`；`migrate/build.ts TOOL_VERSION` + `migrate/stage.ts toolVersion`；`scripts/_lib/release-common.mjs RELEASE_VERSION`；`expiry-registry.json`（targetVersion 0.70.0；migrator sunset **0.72.0**；legacy-0.69 窗口 **0.71.0**；PTC 例外 0.72.0）；`verify-expiry` 常量/默认/消息；`verify-platform-contract` 版本正则；`verify-tag-evidence`/`verify-release-evidence`/`verify-published`/`verify-release-artifacts` 默认 tag/version（v0.70.0/0.70.0）；`prepare-release`/`verify-mutations`/`gates.json`/`scripts/README`/docs 全量；`gen-registry.json` familyVersion 0.70.0。
- 验证：tests 521/521；G01–G06 PASS；版本构建产物 `lmzhen-dsh-evolution-0.70.0.tgz` 等（dist/manifest/audit 见下）；G04 窗口：`0.70.0 < 0.71.0 < 0.72.0`（legacy 下一 minor 提醒、migrator 未到期）。
- **DCR-BUILD-11**：发布版本/标签 0.70.0；架构代号 "1.0" 仅在文档/设计名保留；旧 0.69.1 冻结；旧 19 包→3 包、数据/migration/schema 不变；tag `v0.70.0` 本地（未 push/未 publish）；证据/门禁常量全量 0.70.0；后续发布按 release-runbook 0.70.0。

## 14. Round 13：0.70.0 发布与发布后验收

- **发布**：2026-12-16 用户 `npm login`（web/2FA）后 CLI 直发三包 `@lmzhen/dsh-evolution@0.70.0` → `-all@0.70.0` → `-host@0.70.0`（PUT 202 异步；09:40–09:44 全部可见；无 provenance）。registry 字节与 dist 一致：runtime 930,997 B `f109b20d…`、all 2,746 B `8853102d…`、host 2,688 B `3a930eec…`。`npm trust list`：三包已绑 GitHub `lmzhen/dsh-evolution` `release.yml` + `npm-publish` env（旧 CI）；1.0 平铺树无 `.github/workflows` 且分支未 push → 本次未走 CI；无占位需求（三包已存在：all/host 0.69.1、core 0.1.0-rc.*）。**R12-8**：后续补 1.0 release workflow 走 OIDC/provenance。
- **G09 PASS**（`r12/g09.json`）：`verify-published --registry-url https://registry.npmjs.org --fresh-evidence r12/fresh-evidence.json` exit 0；三包 published、bytes/sha 匹配；fresh registry all 12 行 / host 8 行、`hostLoadsClient=false`。
- **发布后 fresh registry 真机验收 PASS**（`r12/registry/REPORT.md`、`host-readings-registry.json`、`fresh-evidence.json`；22 截图）：registry fresh 安装 all/host → boot 各 83 B token-only/无 warning；settings 7 ns/44 字段（UI 显示版本 0.70.0）、E3 写/重置；UI 10/10（整理不崩）、8 语、console 干净；审批真写/stale/undo 21/21；维护/curator run/merge doctor·candidates 真实返回；host 3098；installed migrate 无 junction（dry-run/commit 16 checks/verify）；rollback（restored 2 targets）/re-commit（16/16）/verify 在 registry 构建上补跑 exit 0。**R10-6 在发布包上关闭**。
- **G11 PASS**（`r12/g11.json`；evidence `r12/release-evidence.json`）：12 行 ledger 全 pass、parity 360=337+7+16、migration 6 布尔真、freshProfile registry、realMachine web pass（26.4.0/18 artifacts）+ desktop waived `{result:'waived',reason,scope:'user-2026-11-18-web-only'}`、review=g1a-review/independent/7 轴、packages 与 dist 绑定、`publish.provenance=false`。
- **G12 PASS**（receipt 更新：tree=45071135、commit=07e4d4c7a、code=119f8d6b6、tag=v0.70.0、12 items/7 轴、release 轴 post-publish pass；`40-round12-release-record.md`）。
- **终态**：measured `07e4d4c7a4bd4f335d2aa8f088c8aa3b30890898`（tree `45071135d475845f1e87a4fbf923164e71543932`）；本地 annotated tag `v0.70.0` 指向 evidence-only commit（receipt+readings；**未 push**）；全量 `run-gates`（`--tag v0.70.0 --tag-receipt … --receipt … --readings … --registry-url https://registry.npmjs.org --fresh-evidence r12/fresh-evidence.json --evidence r12/release-evidence.json --version 0.70.0 --dist …`）**12/12 PASS exit 0**（`r12/gates-release.json`）。
- **残余**：R9-2（模型工具直调在 1.0.0 build `03b1a00c` 真机 PASS；0.70.0 仅版本常量差异；curator 破坏性写/merge authoring·decision 留首模型会话）；desktop waived；tag 未 push；直发无 provenance（R12-8）；R12-9 tagCommit 绑定；R12-10/11/12 记录于 `40`/台账。
## 15. Round 14：0.70.1 补丁（修复 + 本地回归 PASS；发布见 §16）

**QA 来源（0.70.0 发布后 fresh registry 真机）**：`r13/qa-model/REPORT.md`（mock 模型真机，27 回合/55 请求）发现 **D1 P1** + D2/D3 P2；`r13/qa/REPORT.md`（全新 registry home + Edge 真机，54 截图）发现 **QA-01..06 P2** + QA-07..11 P3；P0=0、P1=1（已修）。

**修复（本补丁）**：
- **D1（P1）模型删除→恢复后状态不一致**：根因 `usage.state` 镜像只在模型工具 delete 写 `markArchived`，restore 不更新；`skills.detail` 直接读该镜像。修：`usage-service` 对 **live 技能**以活树为准（读时 `active/null`，非 live 保持 stored 语义）；`skills.detail` 对 live 技能返回 `active/null`；`skills.restore` 落 `usage.markRestored`（`runtime.ts` 接线）；新增 usage live-tree 与 routes delete→restore→detail 回归测试。
- **D2（P2）模型工具 typed error 丢 params**：`rows/row-kit.ts` `registerToolSafely` 包装 `execute`，把 `EvolutionError` 渲染为 `[CODE] 人类文案/（params）`（平台 `toolErrorResult` 只读 message）；`[PLAN_INVALID] (reason=summary-required)`、`[SKILL_INVALID] SKILL.md… (field=frontmatter)` 等；+测试。
- **D3（P2）`maintenance_probe dedup_group` 空输出**：`health-probe` 无重复组时返回 `no duplicate groups in library`；`maintenance.ts` render 空 detail 兜底 `no detail for signal …`；+测试。
- **QA-01 技能空态假命令**：`skills.emptyHint` 8 语改为 `/evolution skills health` / 详情入口（不再提示不存在的 `/evolution skills`）。
- **QA-02 复核空态显示当前时间**：`views/review.ts` 只用 `state.lastAt`；无记录显示「还没有运行过复核」。
- **QA-03 维护交接丢弃 prompt**：`views/maintenance.ts` 读取 `maintenance.handoff` 返回的 `prompt` 并展示（`maintenance.handoff.prompt` 8 语）。
- **QA-04 可选数字字段空值误报**：`settings/params.ts` 空数字=unset（`saveOps` → `unset` op），`invalidReason` 空串合法；`curator.healthSoftBodyChars` 不再常驻「需要一个数字」；测试更新。
- **QA-05 zh 英文残留**：新增 `client/localize-server.ts`；诊断 facts/runtime（`server.diagEntries/hostVersionUnknown/lockHeld/rowsDeclared/dirtyPaths`）、健康/维护探针 `usage window status missing`、记忆 `empty`/`canonical`、整理 `lastSummary run: …` 均 8 语本地化；+测试。
- **QA-07/08/09**：整理「运行次数」label 不再重复（`curator.runCountLabel`）；run 成功提示改为「结果见下方本次整理结果与运行记录」；健康 `health.complete` 仅在无筛选/搜索时显示（去掉双句）。
- **QA-06 peer 警告（非回归）**：`pnpm peers check` 缺 `@deepseek-ai/cordis ~4.2.0`（由 `dsh-atomic-write`/`dsh-error` 声明），DSH profile `autoInstallPeers:false` 所致；**1.0.0 与旧 0.69.1 安装日志同样出现**（`g5-realhost/logs/all-add.log`），不影响 boot/运行/迁移；已在 `-all` README 说明，不新增 cordis 依赖（避免与宿主双份）。
- **npm 元数据/README 修复（0.70.0 npm 页问题）**：`prepare-release` 给 scoped 包写 `repository=git+https://github.com/lmzhen/dsh-evolution.git`、`homepage`、`bugs`（0.70.0 误留 `deepseek-ai/deepseek-harness`）；`audit` 与 G08 `verify-release-artifacts` 新增 URL/homepage/bugs 校验；三包各加 `README.md` 并纳入 `files`（0.70.0 npm 页无 README）。
- **版本**：0.70.1（4 个 package.json、`FAMILY_VERSION`、`TOOL_VERSION`、`toolVersion`、`RELEASE_VERSION`、expiry target 0.70.1、验证默认 tag `v0.70.1`、G05 版本正则、docs/scripts 示例）；expiry 窗口保持 0.70.1 < 0.71.0 < 0.72.0。
- **QA-10/11（平台侧观察）**：新 home 首次 `401 /api/models/catalog`（未登录/无模型，平台侧）；引导弹窗约 10s 后弹出可盖工作台（平台侧）——不属家族缺陷，记录。
- **测试/重建/发布**：tests 见 §15 末（新增 D1/D2/D3/QA 回归）；重建 dist `lmzhen-dsh-evolution-0.70.1.tgz` 等（新 sha/bytes 见 `r14/` 与 `release-evidence`）；fresh registry 0.70.1 安装+Web 复验（QA 缺陷回归 + 既有 10 视图/设置/审批/迁移）；measured/tag `v0.70.1`（本地）、G09/G11/G12、全量 `run-gates` 12/12；`40` 报告记 0.70.0 首发，`41` 报告记 0.70.1 补丁。


**Round 14 验证结果（0.70.1，本地构建/回归；发布见 §16）**：tests **527/527**（75 specs）；G01–G08 全 PASS（G07 29/29；G08 3/3 tarballs，files 237/13/13，all 12/host 8）；budget 0（total 41,129/191、client 6,996、tests 22,274/75 specs、docs 13/2,189、scripts 26/7,282、maxFile 593）；dist **0.70.1**：runtime `lmzhen-dsh-evolution-0.70.1.tgz` **943,664 B** `2f363c878a4cc8293d757537d8b92f8a34c80cfb12cc97f003a6f2abf4b96b8d`（README 入包；`237` 文件）、all 4,862 B `fa0a136253316b32174c6b3b8784dd55794f008c1a349acb989ec9071fa56ed8`、host 3,757 B `328f60b6089fed4ff7da1c8e5a5f4253e85b57113257f56952320e33f981a2e0`；manifest audit 0；包元数据 repository=`git+https://github.com/lmzhen/dsh-evolution.git`、homepage/bugs=lmzhen 镜像；fresh 本地安装 r15 12/1、8/0、installed 0.70.1。**QA 回归（r14 → 发现 QA-02 适配器仍把 generatedAt 当 lastAt、QA-05 记忆 stateLabel 白名单漏 empty/canonical；已修于 M10 `3125ca668` 并重打包为上述 943,664 B；`client/adapters.ts` 仅用 lastRun.at/lastAt、`memory.ts` 走目录、`localizeCuratorRunMessage` 本地化整理完成语；r15 复验报告见 `r15/qa/REPORT.md`）**。发布/证据：见下（measured/tag `v0.70.1`、G09/G11/G12、全量 12/12；`41` 复核报告）。

**后续状态**：用户 2026-12-16 选择暂不发布后改批「按 CI 方案发布」→ 0.70.1 经 GitHub Actions `release.yml`（OIDC trusted publishing）发布，见 §16；本节的本地回归结果与 r15/r14 QA 证据仍是发布包的数据基础。

**0.70.1 工件说明**：§15 的 943,664 B 是 README 更正前的候选；正式 0.70.1 由 CI tag 构建（包 README 已为发布口径），canonical dist 见 §16。
## 16. Round 15：0.70.1 经 GitHub CI 发布（trusted publishing / provenance）—— 已发布

- **Workflow** `.github/workflows/release.yml`（与既有 npm trusted publisher 绑定一致：repo `lmzhen/dsh-evolution` / file `release.yml` / environment `npm-publish`）：
  - 触发：`push: tags: ['v*']`。
  - `build` job：checkout family tag → checkout `deepseek-ai/deepseek-harness@dsh-v<platform-line.version>`（0.3.0-rc.2）到 `upstream` → **先在未 overlay 的 upstream 上** pnpm 11.28.5 `--frozen-lockfile` + `compile-referenced-projects.ts host-libraries`（构建 vendor/util/platform JS）→ `ci-overlay.mjs --upstream upstream` → `--lockfile-only --no-frozen-lockfile` / `--frozen-lockfile` → `build-lib` → `prepare-release --scope @lmzhen --version <tag>` → tests 527 → G01–G08（绝对 `--typescript "$PWD/node_modules/typescript"`）→ 上传 `evolution-dist` / `evolution-gates` artifact。
  - `publish` job：`needs: build`、`environment: npm-publish`（required reviewers）、`permissions: {contents: read, id-token: write}`；下载 build artifact（**不重建**）；npm 12.0.2；按 `publish-order.json` 依次 `npm publish --provenance --access public`（runtime → all → host）；轮询 registry 直到三版本可见（npm 202 异步）。
- **CI 顺序修正（首次 CI run 失败）**：首版 workflow 在 overlay **之后**才跑 upstream `compile-referenced-projects.ts host-libraries`；upstream host bundle 会扫描 workspace 包，尝试打包已 overlay 的家族 `@deepseek-ai/dsh-evolution` 并因入口布局（`lib/types/{index,startup}.js`）失败。修正：**先**在未 overlay 的 upstream 上完成 frozen install + `host-libraries`，再 `ci-overlay` + lockfile/frozen install + `build-lib` + `prepare-release`。本机按新顺序 clean 演练（fresh tag 树 + pnpm 11.28.5 + Node 26.4.0/npm 12.0.2）：upstream install 142 s、`host-libraries` 262 s、overlay+install 45 s、tests **527/527**、G01–G06/G08 PASS（G07 在 Windows 本机临时目录出现准备/预算锚点抖动，r16 同树通过 29/29；CI 用绝对 `--typescript` 路径并在 Linux 临时目录运行）。新顺序 dist：runtime **943,725 B** `f452de3432cfc84a2e9d381df5d97f514837eca48dde00ea2691cae8d7d1859e`、all **4,922 B** `20f7bff70d8f221bcd365935d26b09f6307cf7e145ba6b0957b45910f785c181`、host **3,821 B** `5e82f9138b7256eedb2a84e0ea3886420e8d0e54f02e0d0bc4392e2c57537318`；audit 0；files 237/13/13。**最终 canonical dist 以 CI build artifact 下载归档为准**（两次 clean build 有 ±几字节差异，非确定性打包细节；发布后回填实际 sha/bytes）。
- **G07 Linux 修复（第二次 CI run）**：第二次 run（49714204126）build 成功到 G07 前，G07 4 个 structure 锚点报 `ANCHOR_BASELINE_UNREADABLE: gate produced no JSON report (exit=0)`。根因：`verify-structure.mjs` 的 `--json` 报告约 461 KB，被 G07 `spawnSync` 经管道捕获；脚本末尾 `process.exit(code)` 在 Linux 上于管道异步写未刷完时立即退出，stdout 被截断（实测仅 146,176 B，JSON 中断），Windows 上管道写为同步所以本地 29/29。修：`verify-structure.mjs` 改为 `process.exitCode = code`（让 Node 排空 stdout 后退出），不再 `process.exit()`；本地 G02/G07 复验 29/29 PASS。
- **第 3 次 CI run（49717944460）**：build **全绿** —— tests 527/527、G01–G08 PASS、**G07 29/29（Linux）**；artifact dist = runtime **943,725 B** `f452de34…` / all **4,922 B** `20f7bff7…` / host **3,821 B** `5e82f913…`，与 clean 构建一致（已下载归档 `r16/ci-artifact/`；gates 见 `r16/ci-artifact/gates/`）。`publish` job 经 `npm-publish` environment 批准后执行，但 `npm publish "dist/lmzhen-…tgz"` 被 npm 12 解析为 `github:dist/...` 简写 → **EALLOWGIT**（0.70.1 未发布）。修：publish 步骤用绝对路径 `DIST="$PWD/dist"`（注释说明）；重推 tag 触发第 4 次 run。
- **第 4 次 CI run（49729886929）= 发布成功**：`publish` 步骤修正为绝对路径 `DIST="$PWD/dist"` 后，tag `v0.70.1`（tagCommit `ca0f7adbf5d445802919afbe7c04d0156c650ab9`，已 push 到 origin）触发 build（`153193227411`）**success**（tests 527/527、G01–G08 PASS、G07 29/29、artifact dist 943,725 `f452de34…` / 4,922 `20f7bff7…` / 3,821 `5e82f913…`，与 clean 构建一致；归档 `r17/ci-artifact/`）；`npm-publish` environment 批准后 publish（`153195063066`）**success**：runtime→all→host `npm publish --provenance --access public`（log `r17/ci-job-publish.log`：3× “Signed provenance statement”，sigstore logIndex 4431801374/4431801810/4431802001；PUT 05:56:31/37/41Z；轮询至 **06:01:59Z** “all three versions visible: 0.70.1”）。
- **registry 终态（2026-12-16 14:02 本地）**：三包 `latest=0.70.1`；`npm view` 0.70.1 的 integrity/shasum 与 CI artifact 一致；`dist.attestations` = npm publish v0.1 + **SLSA provenance v1**（`r16/provenance-evolution.json`）；`npm pack` 字节 = CI artifact（g5-realhost r17 独立 sha256：943,725/4,922/3,821）。
- **发布后 fresh registry 验收 r17（PASS）**：`r17/registry/REPORT.md`、`r17/fresh-evidence.json`、`r17/registry/host-readings-registry.json`、`r17/registry/api/verify.json`、26 截图：全新 DSH_HOME 安装 all 12/1、host 8/0、installed 0.70.1、client.js 674,977 B；boot 各 83 B token-only；Web 10/10 视图、设置 8 卡 44 字段、审批空态/pending 0、交接 prompt 1120 字符、curator 真跑、**QA-01..05/07/08/09 全 PASS**、**D1 可见路径 delete→restore→skills.detail active PASS**、console/net 0；migrate help/dry-run/commit(16/16 checks, backup 3 files/161 B)/verify/rollback（带 `--dsh-home`）exit 0；host 3098 无 workbench。NOT-RUN：D1/D2/D3 模型侧 mock（r14 同代码覆盖）、merge authoring、审批 UI approve、desktop waived。P3：rollback `--help` 未标 `--dsh-home`；empty 诊断计数 30 累计。
- **证据链终态**：`release-evidence.json`（lab `r17/`；schemaVersion 2、rehearsal=false、measured `74f06bf6`、tagCommit `ca0f7adbf`、12 行 ledger 全 pass、parity 360、migration 6 布尔、freshProfile r17、web pass 26.4.0/20 artifacts、desktop waived、review=g1a-review、publish run 49729886929 + provenance + attestations + npmTrust）；**G09 PASS**（`r17/g09.json`，3/3 registry bytes match、fresh all=12/host=8）；**G10 PASS**（tag v0.70.1→ca0f7adbf；measured=74f06bf6；evidence-only diff 2 文件）；**G11 PASS**（`r17/g11.json`）；**G12 PASS**（post-publish receipt：tree=bf259559、commit=74f06bf6、tag=v0.70.1、12 items/7 轴、release 轴 post-publish；`41` 追加）；**全量 `run-gates` 12/12 PASS、exit 0**（`r17/gates-full.json`：tests 527/527、doc-links 13 docs/77 links、G07 29/29、G09–G12 真实输入）。
- **tag/提交终态**：measured `74f06bf6b40a2e304ba8d9fb062ab522d4c2ff68`（tree `bf2595592270577be8b92a27c8490b45db8d0ce3`）；annotated tag `v0.70.1` → evidence-only commit `ca0f7adbf5d445802919afbe7c04d0156c650ab9`（已 push；**不可再移动**，否则重触发 CI 并重复发布）；post-publish evidence（receipt post-publish + readings published/r17）与 docs 回填在 **tag 之后的普通提交**（`959cfa2fc` 起）；分支 `evolution-1.0` 已 push。
- **残余/R15 记录**：R15-1 docs 时态已回填为已发布；R15-2 r17 发布包验收已做；R15-3 trusted publisher OIDC 已实证（provenance）；R15-5 G07 Linux 已修并 CI 29/29；R15-7 artifact 已归档（`r17/ci-artifact/`，不依赖 14 天保留）；R15-8 tag 不可移动；R15-9 sigstore 三条 logIndex 已补；QA-06 peer 警告（既有非回归）保留说明；`rollback --help` P3 留待后续；desktop waived；R9-2 未跑项同上；`npm trust list` 当前需 OTP 复核（R13 时已实测三包绑定 release.yml + npm-publish）。

